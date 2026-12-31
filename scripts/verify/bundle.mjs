// Client-bundle secret scan: `npm run build && npm run verify:bundle`
// Scans everything shipped to browsers (.next/static) for:
//   - the VALUES of server-only secrets present in the environment (.env.local)
//   - secret-shaped patterns (Supabase secret / service_role keys, OpenAI keys)
//   - server-only module markers that should never be bundled for the client
// Prints variable NAMES and file names only, never secret values.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { check, finish, ROOT, section, skip } from "./_lib.mjs";

const STATIC = join(ROOT, ".next", "static");
if (!existsSync(STATIC)) {
  console.log("No .next/static found. Run `npm run build` first.");
  process.exit(1);
}

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|mjs|css|html|json|txt|map)$/.test(name)) files.push(p);
  }
})(STATIC);
const contents = files.map((f) => ({ f: relative(ROOT, f), text: readFileSync(f, "utf8") }));
console.log(`Scanned ${files.length} client files under .next/static`);

section("1. Server-only secret values are absent from client code");
const SECRET_VARS = [
  "SUPABASE_SECRET_KEY", "N8N_OUTBOUND_SECRET", "N8N_CALLBACK_SECRET", "TURNSTILE_SECRET_KEY",
  "LEMONSQUEEZY_API_KEY", "LEMONSQUEEZY_WEBHOOK_SECRET", "OPENAI_API_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
  "X_API_SECRET", "X_ACCESS_TOKEN_SECRET", "X_BEARER_TOKEN", "X_CLIENT_SECRET",
];
let checked = 0;
for (const name of SECRET_VARS) {
  const value = process.env[name];
  if (!value || value.length < 8) continue;
  checked++;
  const hits = contents.filter((c) => c.text.includes(value)).map((c) => c.f);
  check(hits.length === 0, `${name} value not in client bundle`, `found in ${hits.slice(0, 3).join(", ")}`);
}
if (!checked) skip("secret value scan", "no server secrets in env; run via `npm run verify:bundle` so .env.local is loaded");

section("2. Secret-shaped patterns");
const PATTERNS = [
  ["Supabase secret key (sb_secret_…)", /sb_secret_[A-Za-z0-9_-]{16,}/],
  ["service_role JWT payload", /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*c2VydmljZV9yb2xl[A-Za-z0-9_-]*\./],
  ["OpenAI key (sk-…)", /\bsk-(proj-)?[A-Za-z0-9_-]{32,}/],
  ["Lemon Squeezy API key (JWT with lemonsqueezy issuer)", /eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9\.[A-Za-z0-9_-]{100,}/],
];
for (const [label, re] of PATTERNS) {
  const hits = contents.filter((c) => re.test(c.text)).map((c) => c.f);
  check(hits.length === 0, `no ${label}`, `found in ${hits.slice(0, 3).join(", ")}`);
}

section("3. Server-only modules are not bundled for the browser");
for (const marker of ["SUPABASE_SECRET_KEY", "N8N_CALLBACK_SECRET", "rate_limit_hit", "consume_quota", "createAdminClient"]) {
  const hits = contents.filter((c) => c.text.includes(marker)).map((c) => c.f);
  check(hits.length === 0, `"${marker}" not referenced in client code`, `found in ${hits.slice(0, 3).join(", ")}`);
}

finish("verify:bundle");
