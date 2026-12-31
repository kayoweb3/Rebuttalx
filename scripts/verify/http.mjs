// Live HTTP verification against a running site: `npm run verify:http -- [base-url] [--write]`
//   base-url  default http://localhost:3000 (or VERIFY_BASE_URL)
//   --write   also send one harmless signed workflow.log twice (writes 1 audit row)
// Optional env (loaded from .env.local by the npm script):
//   N8N_CALLBACK_SECRET  enables signed checks (stale timestamp, schema 422, replay)
//   VERIFY_USER_COOKIE   Cookie header of a signed-in NON-staff test user → checks 403s
// Never prints secret values.
import { createHmac, randomUUID } from "node:crypto";

import { check, finish, section, skip } from "./_lib.mjs";

const args = process.argv.slice(2);
const BASE = (args.find((a) => /^https?:\/\//.test(a)) ?? process.env.VERIFY_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const WRITE = args.includes("--write");
const SECRET = process.env.N8N_CALLBACK_SECRET || "";
const USER_COOKIE = process.env.VERIFY_USER_COOKIE || "";
console.log(`Target: ${BASE}${WRITE ? " (write checks on)" : ""}`);

async function req(path, { method = "GET", body, headers = {}, cookie } = {}) {
  try {
    const res = await fetch(BASE + path, {
      method,
      body,
      redirect: "manual",
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text().catch(() => "");
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, location: res.headers.get("location") ?? "", json };
  } catch (err) {
    return { status: 0, location: "", json: null, error: err instanceof Error ? err.message : String(err) };
  }
}
const sign = (secret, raw, ts = Math.floor(Date.now() / 1000)) => ({
  "x-tg-timestamp": String(ts),
  "x-tg-signature": "sha256=" + createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex"),
});
const envelope = (event, data) => JSON.stringify({ event, contract_version: "2026-12-01", event_id: randomUUID(), occurred_at: new Date().toISOString(), data });

const probe = await req("/");
if (probe.status === 0) {
  console.log(`\nCannot reach ${BASE}: ${probe.error}. Start the app (npm run dev / npm start) or pass a deployed URL.`);
  process.exit(1);
}

// ---- 1. Signed n8n callbacks reject bad signatures ---------------------------------
section("1. n8n → Next.js webhooks reject unsigned / forged requests");
const sample = envelope("workflow.log", { entries: [] });
for (const path of ["callback", "status", "report", "budget", "lookup"]) {
  const r = await req(`/api/webhooks/n8n/${path}`, { method: "POST", body: sample });
  if (r.status === 503) check(false, `/api/webhooks/n8n/${path}: unsigned → 401`, "got 503: N8N_CALLBACK_SECRET is not set on the server");
  else check(r.status === 401, `/api/webhooks/n8n/${path}: unsigned → 401`, `got ${r.status}`);
}
const forged = await req("/api/webhooks/n8n/callback", { method: "POST", body: sample, headers: sign("not-the-secret", sample) });
check(forged.status === 401 || forged.status === 503, "callback: wrong-secret signature → 401", `got ${forged.status}`);

if (SECRET) {
  const stale = await req("/api/webhooks/n8n/callback", { method: "POST", body: sample, headers: sign(SECRET, sample, Math.floor(Date.now() / 1000) - 400) });
  check(stale.status === 401, "callback: correct secret but timestamp 400 s old → 401", `got ${stale.status}`);
  const tamperedHeaders = sign(SECRET, sample);
  const tampered = await req("/api/webhooks/n8n/callback", { method: "POST", body: sample.replace("[]", "[ ]"), headers: tamperedHeaders });
  check(tampered.status === 401, "callback: body changed after signing → 401", `got ${tampered.status}`);
  const bad = envelope("case.status_updated", { case_id: "not-a-uuid" });
  const schema = await req("/api/webhooks/n8n/callback", { method: "POST", body: bad, headers: sign(SECRET, bad) });
  check(schema.status === 422, "callback: valid signature, invalid payload → 422", `got ${schema.status}`);
  const reserved = envelope("case.status_updated", { case_id: randomUUID(), n8n_execution_id: "verify", n8n_workflow: "verify", status: "quote_post_published", step: "verify", note: null });
  const res = await req("/api/webhooks/n8n/callback", { method: "POST", body: reserved, headers: sign(SECRET, reserved) });
  // Unknown case → 404 here; the reserved-status guard itself is covered by verify:contracts §F.
  check([404, 409].includes(res.status), "callback: reserved status for an unknown case → refused, nothing written", `got ${res.status}`);
  if (WRITE) {
    const log = envelope("workflow.log", { entries: [{ case_id: null, entity_type: null, entity_id: null, n8n_execution_id: "verify-http", n8n_workflow: "verify-http", workflow_step: "verify", action: "verify.http.replay", status: "skipped", x_api_endpoint: null, x_api_calls: 0, x_api_cost_usd: null, details: { note: "harmless verification row" }, error_message: null }] });
    const h = sign(SECRET, log);
    const a = await req("/api/webhooks/n8n/callback", { method: "POST", body: log, headers: h });
    const b = await req("/api/webhooks/n8n/callback", { method: "POST", body: log, headers: h });
    check(a.status === 200 && a.json?.ok === true, "callback: signed workflow.log → 200", `got ${a.status}`);
    check(b.status === 200 && b.json?.duplicate === true, "callback: same event_id replayed → 200 duplicate (no side effects)", `got ${b.status} ${JSON.stringify(b.json)}`);
  } else skip("replay / idempotency", "pass --write to send one harmless audit row twice");
} else skip("signed callback checks (stale, tampered, 422, reserved status, replay)", "N8N_CALLBACK_SECRET not in env");

const bill = await req("/api/billing/webhook", { method: "POST", body: "{}", headers: { "x-signature": "0".repeat(64) } });
if (bill.status === 503) skip("billing webhook: forged X-Signature → 401", "LEMONSQUEEZY_WEBHOOK_SECRET not set on the server");
else check(bill.status === 401, "billing webhook: forged X-Signature → 401", `got ${bill.status}`);

const cron = await req("/api/cron/orphan-uploads?dry_run=1", { headers: { authorization: "Bearer not-the-cron-secret" } });
if (cron.status === 503) skip("cron route: wrong secret → 401", "CRON_SECRET not set on the server");
else check(cron.status === 401, "cron route: wrong CRON_SECRET → 401 (no cleanup triggered)", `got ${cron.status}`);

const cronN = await req("/api/cron/notifications", { headers: { authorization: "Bearer not-the-cron-secret" } });
if (cronN.status === 503) skip("notification cron: wrong secret → 401", "CRON_SECRET not set on the server");
else check(cronN.status === 401, "notification cron: wrong CRON_SECRET → 401", `got ${cronN.status}`);
const unsub = await req("/api/notifications/unsubscribe?token=00000000-0000-4000-a000-000000000005.forged", { method: "POST" });
check(unsub.status === 400, "unsubscribe: forged token → 400 (no opt-out changed)", `got ${unsub.status}`);

// ---- 2. Role enforcement ---------------------------------------------------------
section("2. Role enforcement (signed out)");
for (const [path, method] of [["/api/admin/reports/daily_rebuttal_trend?format=json", "GET"], ["/api/rebuttals/trigger", "POST"], ["/api/billing/checkout", "POST"], ["/api/billing/manage", "POST"]]) {
  const r = await req(path, { method, body: method === "POST" ? "{}" : undefined });
  check(r.status === 401, `${method} ${path.split("?")[0]} → 401`, `got ${r.status}`);
}
for (const path of ["/review", "/admin", "/admin/billing", "/admin/users", "/submit", "/escalate", "/account"]) {
  const r = await req(path);
  check([302, 303, 307, 308].includes(r.status) && r.location.includes("/login"), `${path} → redirect to /login`, `got ${r.status} ${r.location}`);
}
section("3. Civic access stays public");
for (const path of ["/", "/tracker", "/pricing"]) {
  const r = await req(path);
  check(r.status === 200, `${path} → 200 without an account`, `got ${r.status}`);
}

if (USER_COOKIE) {
  section("4. Role enforcement (signed-in non-staff user)");
  const api = await req("/api/admin/reports/daily_rebuttal_trend?format=json", { cookie: USER_COOKIE });
  check(api.status === 403, "reports API → 403 for a normal user", `got ${api.status} (401 means the cookie is missing or expired)`);
  for (const path of ["/review", "/admin", "/admin/users"]) {
    const r = await req(path, { cookie: USER_COOKIE });
    check([302, 303, 307, 308].includes(r.status) && r.location.includes("error=forbidden"), `${path} → /account?error=forbidden`, `got ${r.status} ${r.location}`);
  }
} else skip("signed-in non-staff 403 checks", "set VERIFY_USER_COOKIE to a test user's Cookie header");

finish("verify:http");
