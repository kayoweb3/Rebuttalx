// Offline contract verification: `npm run verify:contracts`
// No network, no database, no secrets. Covers:
//   A. Next.js → n8n payloads (intake, HITL decision/publish, escalation, feedback)
//   B. Browser → server boundary schemas (trigger, escalation, feedback, review decision)
//   C. HMAC signing both directions (Next.js helpers + the n8n Verify/sign nodes)
//   D. Quote-restricted / deleted target fallback mapping in workflow 02
//   E. Workflow JSON portability (import shape, no $env, no disk/shell nodes, no host URLs)
//   F. Next.js callback handler guards (real callbacks.ts against an in-memory DB)
//   G. Outbound dispatch retry policy (mocked fetch)
//   H. Sign-in / sign-up pass the Turnstile token to Supabase Auth (fake client)
//   I. Orphan-upload cleanup: path patterns, deletion, dry run, cron auth
//   J. Submitter emails: templates, unsubscribe tokens, outbox (dedupe, opt-out, retry, claim)
//   K. Pan-African scope: geo data, schemas, contracts, callbacks, n8n language + region logic
//   L. Submitter review: migration 009 boundaries, API route, callback trigger, n8n alert
//   M. Workflow 03 production guardrails: import safety, schedule gate, credits, 429, dedupe, alerts
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { check, codeOf, finish, importTs, issue, nodeRequire, ROOT, runCodeNode, section, workflow } from "./_lib.mjs";

const C = await importTs("src/lib/n8n/contracts.ts");
const S = await importTs("src/lib/validation/schemas.ts");
const R = await importTs("src/lib/review/schemas.ts");
const SIG = await importTs("src/lib/n8n/signature.ts");
const ST = await importTs("src/lib/constants/statuses.ts");

const U = (n) => `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const SHA = "a".repeat(64);
const now = new Date().toISOString();
const env = (event, data) => ({ event, contract_version: C.CONTRACT_VERSION, event_id: U(99), occurred_at: now, data });
const mediaRef = (n, role = "false_claim_capture", kind = "screenshot") => ({
  media_id: U(n), role, kind, bucket: "evidence-media", storage_path: `${U(5)}/${U(1)}/${U(n)}.png`,
  signed_url: "https://example.supabase.co/storage/v1/object/sign/evidence-media/x.png?token=t", signed_url_expires_at: now,
  mime_type: "image/png", size_bytes: 48211, sha256: SHA, alt_text: null,
});
const valid = (schema, value, label) => {
  const r = schema.safeParse(value);
  check(r.success, label, issue(r));
};
const invalid = (schema, value, label) => check(!schema.safeParse(value).success, label, "was accepted");

// ---- A. Next.js → n8n ------------------------------------------------------
section("A. Next.js → n8n payload contracts");
const intake = env("case.intake", {
  case_id: U(1), case_ref: "TG-261213-00042", trigger_source: "website_trigger", category: "public-safety-unrest", urgency: "high",
  claim_summary: "Sample claim: the city water supply was poisoned.",
  counterproof: { text: "Sample counterproof: lab results show normal levels.", sources: [{ url: "https://water.example.gov/report", title: "Lab results" }] },
  target: { post_url: "https://x.com/someone/status/1867000000000000000", post_id: null, author_handle: null },
  media: [mediaRef(2)], submitter: { profile_id: U(5), notify_opt_in: true },
  geo: { region: "west-africa", country_code: "NG", language_code: "en", timezone: "Africa/Lagos", location_label: "Lagos" },
  callbacks: { status_url: "https://tg.example.org/api/webhooks/n8n/status", report_url: "https://tg.example.org/api/webhooks/n8n/report" },
});
valid(C.caseIntakeEvent, intake, "intake: valid case.intake");
invalid(C.caseIntakeEvent, { ...intake, data: { ...intake.data, media: [] } }, "intake: rejects zero media");
invalid(C.caseIntakeEvent, { ...intake, data: { ...intake.data, category: "politics" } }, "intake: rejects a non-canonical category");
invalid(C.caseIntakeEvent, { ...intake, contract_version: "2025-01-01" }, "intake: rejects a different contract_version");
invalid(C.caseIntakeEvent, { ...intake, data: { ...intake.data, media: [{ ...mediaRef(2), signed_url: "not a url" }] } }, "intake: rejects a media ref without a valid signed URL");

const publish = { quoted_post_id: "1867000000000000000", main_text: "This claim is false. Sample source: https://water.example.gov/report", thread_replies: [], media: [], fallback_mode: "reply", archive_media: null };
const decision = env("rebuttal.decision", {
  case_id: U(1), case_ref: "TG-261213-00042", draft_id: U(3), draft_version: 2, decision: "edited_and_approved",
  reviewer: { profile_id: U(6), role: "reviewer" }, decided_at: now, reviewer_notes: "Tightened wording.", publish,
});
const withData = (patch) => ({ ...decision, data: { ...decision.data, ...patch } });
valid(C.rebuttalDecisionEvent, decision, "decision: edited_and_approved with publish block");
valid(C.rebuttalDecisionEvent, withData({ decision: "approved" }), "decision: approved with publish block");
valid(C.rebuttalDecisionEvent, withData({ decision: "rejected", publish: null }), "decision: rejected without publish (zero X calls)");
valid(C.rebuttalDecisionEvent, withData({ decision: "needs_more_evidence", publish: null }), "decision: needs_more_evidence without publish");
valid(C.rebuttalDecisionEvent, withData({ publish: { ...publish, quoted_post_id: null, fallback_mode: "standalone_with_archive", archive_media: mediaRef(4) } }), "decision: null target allowed with standalone_with_archive + archive media");
invalid(C.rebuttalDecisionEvent, withData({ publish: null }), "HITL gate: approved decision without publish block is rejected");
invalid(C.rebuttalDecisionEvent, withData({ decision: "rejected" }), "HITL gate: rejected decision carrying a publish block is rejected");
invalid(C.rebuttalDecisionEvent, withData({ decision: "pending_review", publish: null }), "HITL gate: pending_review can never be sent");
invalid(C.rebuttalDecisionEvent, withData({ publish: { ...publish, quoted_post_id: null } }), "decision: null target with fallback 'reply' is rejected");
invalid(C.rebuttalDecisionEvent, withData({ publish: { ...publish, fallback_mode: "standalone_with_archive", archive_media: null } }), "decision: standalone_with_archive without archive media is rejected");
invalid(C.rebuttalDecisionEvent, withData({ publish: { ...publish, thread_replies: ["1", "2", "3", "4", "5", "6"] } }), "decision: more than 5 thread replies rejected");
invalid(C.rebuttalDecisionEvent, withData({ publish: { ...publish, media: [1, 2, 3, 4, 5].map((n) => mediaRef(n)) } }), "decision: more than 4 media rejected");

const escalation = env("escalation.created", {
  escalation_id: U(7), case_id: null, case_ref: null, priority: "critical", location_region: "Metro North", city: "Example City",
  observed_spread: "~2M views in 6h", harm_rationale: "Sample: calls to gather at a location tonight.", x_url: "https://x.com/acct/status/1867000000000000001",
  media: [], submitter: { profile_id: U(5) },
  geo: { region: null, country_code: null, language_code: null, timezone: null, location_label: null },
});
valid(C.escalationCreatedEvent, escalation, "escalation: valid escalation.created");
invalid(C.escalationCreatedEvent, { ...escalation, data: { ...escalation.data, priority: "urgent" } }, "escalation: rejects unknown priority");
check(!("contact_email" in C.escalationCreatedEvent.shape.data.shape), "escalation: contract has no contact/PII fields");
const feedback = env("feedback.created", {
  feedback_id: U(8), case_id: U(1), case_ref: "TG-261213-00042", rebuttal_draft_id: null, category: "correction_request", rating: 4,
  message: "Sample: the date in the rebuttal is wrong.", media: [], submitter: { profile_id: U(5) },
});
valid(C.feedbackCreatedEvent, feedback, "feedback: valid feedback.created");
invalid(C.feedbackCreatedEvent, { ...feedback, data: { ...feedback.data, rating: 6 } }, "feedback: rejects rating 6");
invalid(C.feedbackCreatedEvent, { ...feedback, data: { ...feedback.data, category: "complaint" } }, "feedback: rejects unknown category");

// ---- B. Browser → server boundary ---------------------------------------------
section("B. Browser → server boundary schemas");
const upload = (role = "false_claim_capture", mime = "image/png") => ({
  storage_path: `${U(5)}/${U(1)}/${U(9)}.png`, role, mime_type: mime, size_bytes: 1000, sha256: SHA, original_filename: "capture.png",
  duration_seconds: null, width: 800, height: 600,
});
const trigger = {
  case_id: U(1), category: "manipulated-media", urgency: "medium", claim_summary: "Sample claim summary text", counterproof_text: "Sample counterproof text here",
  sources: [{ url: "https://example.gov/source" }], notify_opt_in: false, media: [upload()],
};
valid(S.triggerRequestSchema, trigger, "trigger: valid request");
invalid(S.triggerRequestSchema, { ...trigger, media: [upload("counterproof_evidence")] }, "trigger: requires at least one false-claim capture");
invalid(S.triggerRequestSchema, { ...trigger, media: [upload("false_claim_capture", "application/pdf")] }, "trigger: capture must be image or video");
invalid(S.triggerRequestSchema, { ...trigger, media: [{ ...upload(), mime_type: "application/x-msdownload" }] }, "trigger: rejects a non-allowlisted MIME type");
invalid(S.triggerRequestSchema, { ...trigger, media: [{ ...upload(), storage_path: "../other-user/x.png" }] }, "trigger: rejects path traversal");
invalid(S.triggerRequestSchema, { ...trigger, media: [{ ...upload(), sha256: "abc" }] }, "trigger: rejects a malformed SHA-256");
invalid(S.triggerRequestSchema, { ...trigger, media: Array.from({ length: 9 }, () => upload()) }, "trigger: caps files at 8");
invalid(S.triggerRequestSchema, { ...trigger, sources: [], context_notes: undefined }, "trigger: needs a source link or context note");
const escInput = { escalation_id: U(7), harm_rationale: "Sample harm rationale text", priority: "high", media: [] };
valid(S.escalationInputSchema, escInput, "escalation form: valid input");
invalid(S.escalationInputSchema, { ...escInput, priority: "low" }, "escalation form: rejects priority 'low'");
invalid(S.escalationInputSchema, { ...escInput, media: Array.from({ length: 5 }, () => upload()) }, "escalation form: caps attachments at 4");
const fbInput = { feedback_id: U(8), category: "source_dispute", rating: null, message: "Sample", media: [] };
valid(S.feedbackInputSchema, fbInput, "feedback form: valid input");
invalid(S.feedbackInputSchema, { ...fbInput, message: "" }, "feedback form: requires a message");
const review = { case_id: U(1), draft_id: U(3), decision: "approved", main_text: "Sample rebuttal text", thread_replies: [], attached_media_ids: [], quoted_post_id: null, fallback_mode: "none", archive_media_id: null, reviewer_notes: null };
invalid(R.reviewDecisionSchema, review, "review form: approval needs a target or the standalone fallback");
invalid(R.reviewDecisionSchema, { ...review, fallback_mode: "standalone_with_archive" }, "review form: standalone fallback needs an archived capture");
invalid(R.reviewDecisionSchema, { ...review, decision: "rejected", reviewer_notes: "no" }, "review form: reject needs notes (≥ 5 chars)");

// ---- C. HMAC ---------------------------------------------------------------------
section("C. HMAC signatures (both directions)");
const body = JSON.stringify(decision);
const ts = Math.floor(Date.now() / 1000);
const sig = SIG.signPayload("out-secret", body, ts);
check(SIG.verifySignature("out-secret", body, String(ts), sig), "Next.js verifies a valid signature");
check(!SIG.verifySignature("out-secret", body + " ", String(ts), sig), "tampered body rejected");
check(!SIG.verifySignature("wrong", body, String(ts), sig), "wrong secret rejected");
check(!SIG.verifySignature("out-secret", body, String(ts - 301), SIG.signPayload("out-secret", body, ts - 301)), "timestamp older than 300 s rejected");
check(!SIG.verifySignature("out-secret", body, null, sig), "missing timestamp rejected");
const n8nEnv = { N8N_OUTBOUND_SECRET: "out-secret", N8N_CALLBACK_SECRET: "cb-secret", TG_SITE_URL: "https://tg.example.org" };
const verifyNode = codeOf(workflow("02-hitl-publish-x-rebuttal.json"), "Verify signature");
const headers = SIG.signedHeaders("out-secret", body);
const runVerify = (h, raw) =>
  runCodeNode(verifyNode, { input: [{ headers: h }], env: n8nEnv, self: { helpers: { getBinaryDataBuffer: async () => Buffer.from(raw, "utf8") } } });
check((await runVerify(headers, body))[0].valid === true, "n8n Verify node accepts Next.js signedHeaders()");
check((await runVerify(headers, body + "x"))[0].valid === false, "n8n Verify node rejects a tampered body");
check((await runVerify({ ...headers, "x-tg-signature": "sha256=" + "0".repeat(64) }, body))[0].valid === false, "n8n Verify node rejects a forged signature");
const budget = (await runCodeNode(codeOf(workflow("02-hitl-publish-x-rebuttal.json"), "Build budget check (post)"), { input: [{ posts_needed: 2 }], env: n8nEnv }))[0];
check(SIG.verifySignature("cb-secret", budget.body, budget.ts, budget.sig), "Next.js accepts a callback signed by an n8n node");
check(!SIG.verifySignature("out-secret", budget.body, budget.ts, budget.sig), "the two directions use different secrets");

// ---- D. Quote-restricted / deleted target fallback (workflow 02) ------------------
section("D. Quote-restricted / deleted target fallback mapping (workflow 02)");
const w2 = workflow("02-hitl-publish-x-rebuttal.json");
const V = (pub) => ({ "Verify signature": [{ payload: { data: { ...decision.data, publish: pub } } }] });
const gate = async (data) => (await runCodeNode(codeOf(w2, "HITL gate"), { refs: { "Verify signature": [{ payload: { data } }] }, env: n8nEnv }))[0];
check((await gate(decision.data)).publish === true, "HITL gate passes an approved decision");
check((await gate({ ...decision.data, decision: "rejected", publish: null })).publish === false, "HITL gate blocks rejected (no X call)");
check((await gate({ ...decision.data, decision: "needs_more_evidence", publish: null })).publish === false, "HITL gate blocks needs_more_evidence (no X call)");

const classify = async (statusCode, payload) => (await runCodeNode(codeOf(w2, "Classify post result"), { input: [{ statusCode, body: payload, headers: { "x-rate-limit-reset": "1767225600" } }] }))[0];
const restricted = await classify(403, { detail: "Quoting this post is not allowed because you have been blocked." });
check(restricted.outcome === "restricted" && !restricted.deleted, "X 403 'quoting not allowed' → restricted");
const gone = await classify(400, { errors: [{ message: "Cannot quote a deleted or not found Tweet" }] });
check(gone.outcome === "restricted" && gone.deleted, "X 400 'deleted / not found' → restricted + deleted");
check((await classify(429, { title: "Too Many Requests" })).outcome === "rate_limited", "X 429 → rate_limited (no fallback, draft stays Queued)");
check((await classify(500, { title: "Internal" })).outcome === "failed", "X 500 → failed (no fallback)");
check((await classify(201, { data: { id: "1867111111111111111" } })).outcome === "posted", "X 201 → posted");

const compose = async (pub, main, first) => (await runCodeNode(codeOf(w2, "Compose approved fallback"), { input: [first], refs: { ...V(pub), "Compose main post": [main] } }))[0];
const mainQuote = { attempt: "quote", attach: [], archive: "1999000000000000001" };
let fb = await compose({ ...publish, fallback_mode: "none" }, mainQuote, restricted);
check(!fb.use_fallback && fb.fallback_mode === "none", "fallback 'none' → no improvised post");
fb = await compose({ ...publish, fallback_mode: "reply" }, mainQuote, restricted);
check(fb.use_fallback && fb.request.reply.in_reply_to_tweet_id === publish.quoted_post_id && !fb.request.quote_tweet_id, "fallback 'reply' → reply to the target (no quote)");
fb = await compose({ ...publish, fallback_mode: "reply" }, mainQuote, gone);
check(!fb.use_fallback, "fallback 'reply' is skipped when the target was deleted");
fb = await compose({ ...publish, fallback_mode: "standalone_with_archive" }, mainQuote, gone);
check(fb.use_fallback && fb.request.media.media_ids[0] === mainQuote.archive && !fb.request.reply, "fallback 'standalone_with_archive' → standalone post with the archived capture");
fb = await compose({ ...publish, fallback_mode: "standalone_with_archive" }, { ...mainQuote, archive: null }, gone);
check(!fb.use_fallback, "standalone fallback is skipped when the archive upload failed");

const failRefs = (first, fallbackRan) => ({
  ...V({ ...publish, fallback_mode: "none" }), "HITL gate": [{ case_id: U(1), draft_id: U(3), publish: true }], "Classify post result": [first],
  ...(fallbackRan ? { "Classify fallback result": [{ ...first, source: "fallback" }], "Compose approved fallback": [{ fallback_mode: "reply" }] } : {}),
});
const reportOf = async (refs) => (await runCodeNode(codeOf(w2, "Build failure report"), { refs, env: n8nEnv })).filter((o) => o.body).map((o) => JSON.parse(o.body));
let reports = await reportOf(failRefs(restricted, false));
let pub = reports.find((r) => r.event === "publication.updated");
check(pub && pub.data.publication_status === "failed_quote_restricted" && pub.data.error.code === "quote_restricted" && pub.data.fallback_used === "none", "restricted, no fallback → publication.updated failed_quote_restricted (quote_restricted)");
check(pub && C.callbackEvent.safeParse(pub).success, "…and the callback matches the Next.js contract", pub && issue(C.callbackEvent.safeParse(pub)));
check(ST.PUBLICATION_STATUS_LABELS.failed_quote_restricted === "Failed / Quote Restricted", "…shown in the UI as 'Failed / Quote Restricted'");
reports = await reportOf(failRefs(gone, false));
pub = reports.find((r) => r.event === "publication.updated");
check(pub && pub.data.error.code === "target_deleted", "deleted target → error.code target_deleted (Next.js flags x_posts.is_deleted)");
reports = await reportOf(failRefs({ ...restricted, outcome: "rate_limited", statusCode: 429 }, false));
check(!reports.some((r) => r.event === "publication.updated") && reports.some((r) => r.event === "workflow.log"), "rate limited → no status change (stays Queued), logged only");

const staticData = { "thread_exec-1": { root: "1867222222222222222", last: "1867222222222222222", ids: [], errors: 0 } };
const success = (await runCodeNode(codeOf(w2, "Build success report"), {
  refs: { ...V({ ...publish, fallback_mode: "reply" }), "HITL gate": [{ case_id: U(1), draft_id: U(3), publish: true }], "Compose main post": [mainQuote],
    "Classify fallback result": [{ outcome: "posted", id: "1867222222222222222" }], "Compose approved fallback": [{ fallback_mode: "reply" }] },
  env: { ...n8nEnv, X_ACCOUNT_HANDLE: "RebuttalX" }, staticData,
})).filter((o) => o.body).map((o) => JSON.parse(o.body)).find((r) => r.event === "publication.updated");
check(success && success.data.publication_status === "posted_quote_post" && success.data.fallback_used === "reply" && success.data.published_x_post_id === "1867222222222222222", "approved reply fallback posted → posted_quote_post with fallback_used 'reply' and the X post ID");
check(success && C.callbackEvent.safeParse(success).success, "…and the callback matches the Next.js contract");

// ---- E. Workflow portability ------------------------------------------------------
section("E. Workflow JSON portability (Railway / any n8n host)");
for (const f of ["01-intake-media-factcheck.json", "02-hitl-publish-x-rebuttal.json", "03-scheduled-x-monitor-and-alerts.json", "04-error-handler.json"]) {
  const w = workflow(f);
  const text = JSON.stringify(w);
  const shapeOk = w.name && w.connections && w.settings && w.nodes.every((n) => n.id && n.name && n.type && typeof n.typeVersion === "number" && Array.isArray(n.position) && typeof n.parameters === "object");
  check(shapeOk && new Set(w.nodes.map((n) => n.id)).size === w.nodes.length, `${f}: importable shape, unique node ids`);
  check(!/\$env\./.test(text), `${f}: no direct $env access`);
  check(!w.nodes.some((n) => /executeCommand|readWriteFile|readBinaryFile|writeBinaryFile/.test(n.type)), `${f}: no shell or disk nodes`);
  check(!/app\.n8n\.cloud|railway\.app|localhost:5678/.test(text), `${f}: no host-specific URLs`);
}

// ---- F. Next.js callback handler guards ---------------------------------------------
section("F. Next.js callback handler guards (callbacks.ts with an in-memory DB)");
const { createJiti } = nodeRequire("jiti");
const fakeJiti = createJiti(join(ROOT, "/"), {
  alias: {
    "@/lib/supabase/admin": join(ROOT, "scripts/verify/_fake-db.mjs"),
    "next/server": join(ROOT, "scripts/verify/_after-stub.mjs"),
    "@": join(ROOT, "src"),
    "server-only": join(ROOT, "scripts/verify/_server-only-stub.mjs"),
  },
});
const DB = await fakeJiti.import(join(ROOT, "scripts/verify/_fake-db.mjs"));
const { processCallback } = await fakeJiti.import(join(ROOT, "src/lib/n8n/callbacks.ts"));
const QUOTED = "1867000000000000000";
const seed = (caseStatus, draftStatus = "edited_and_approved") => ({
  cases: [{ id: U(1), case_ref: "TG-261213-00042", status: caseStatus }],
  rebuttal_drafts: [{ id: U(3), case_id: U(1), version: 2, hitl_status: draftStatus, quoted_post_id: QUOTED, main_text: "Sample", thread_replies: [], attached_media_ids: [], author_kind: "human", assessment_id: null, x_post_ref: null, created_by: null, publication_status: draftStatus === "pending_review" ? null : "queued" }],
  x_posts: [{ id: U(20), x_post_id: QUOTED, is_quote_restricted: false, is_deleted: false, rebuttal_published: false }],
  audit_workflow_logs: [],
});
const meta = { case_id: U(1), n8n_execution_id: "exec-1", n8n_workflow: "tg247-publish" };
const pubEvent = (patch) => env("publication.updated", { ...meta, draft_id: U(3), publication_status: "failed_quote_restricted", quoted_post_id: QUOTED, published_x_post_id: null, published_thread_ids: [], published_url: null, published_at: null, fallback_used: "none", error: { code: "quote_restricted", message: "Quoting this post is not allowed", x_status: 403 }, ...patch });
const caseOf = () => DB.tables.cases[0];
const drafts = () => DB.tables.rebuttal_drafts;
const xpost = () => DB.tables.x_posts[0];

DB.reset(seed("awaiting_human_approval", "pending_review"));
let out = await processCallback(env("case.status_updated", { ...meta, status: "quote_post_published", step: "x", note: null }));
check(out.httpStatus === 409 && caseOf().status === "awaiting_human_approval", "n8n cannot set quote_post_published via status_updated (409, unchanged)");
out = await processCallback(env("case.status_updated", { ...meta, status: "approved_for_quote_post", step: "x", note: null }));
check(out.httpStatus === 409 && caseOf().status === "awaiting_human_approval", "n8n cannot approve a case (409, unchanged)");
out = await processCallback(pubEvent({ publication_status: "posted_quote_post", published_x_post_id: "1867111111111111111", published_url: "https://x.com/RebuttalX/status/1867111111111111111", published_at: now, error: null }));
check(out.httpStatus === 409 && drafts()[0].publication_status === null, "HITL gate: publication on an unapproved draft refused (409)");

DB.reset(seed("approved_for_quote_post"));
out = await processCallback(env("case.status_updated", { ...meta, status: "fact_checking_in_progress", step: "x", note: null }));
check(out.httpStatus === 409 && caseOf().status === "approved_for_quote_post", "late status event cannot move an approved case backwards (409)");
out = await processCallback(pubEvent({}));
check(out.httpStatus === 200 && drafts()[0].publication_status === "failed_quote_restricted", "quote restricted: draft marked failed_quote_restricted");
check(xpost().is_quote_restricted === true && xpost().is_deleted === false, "quote restricted: x_posts.is_quote_restricted set");
check(caseOf().status === "awaiting_human_approval", "quote restricted: case returned 6 → 5 (Awaiting Human Approval)");
const clone = drafts().find((d) => d.version === 3);
check(clone && clone.hitl_status === "pending_review" && clone.parent_draft_id === U(3) && clone.main_text === "Sample", "quote restricted: new pending_review draft v3 cloned from v2 (reviewer picks a fallback)");

DB.reset(seed("approved_for_quote_post"));
out = await processCallback(pubEvent({ error: { code: "target_deleted", message: "Post not found", x_status: 404 } }));
check(xpost().is_deleted === true && xpost().is_quote_restricted === false && caseOf().status === "awaiting_human_approval", "deleted target: x_posts.is_deleted set, case back to review");

DB.reset(seed("approved_for_quote_post"));
out = await processCallback(pubEvent({ publication_status: "posted_quote_post", published_x_post_id: "1867111111111111111", published_url: "https://x.com/RebuttalX/status/1867111111111111111", published_at: now, fallback_used: "reply", error: null }));
check(out.httpStatus === 200 && caseOf().status === "quote_post_published" && caseOf().published_quote_post_id === "1867111111111111111", "posted (approved reply fallback): case → quote_post_published with the X post ID for /tracker");
check(xpost().rebuttal_published === true && out.details.fallback_used === "reply", "posted: x_posts.rebuttal_published set; fallback recorded in the receipt");
check(DB.tables.audit_workflow_logs.some((l) => l.action === "n8n.callback.publication.updated"), "every applied callback writes a receipt row in audit_workflow_logs");

// ---- G. Outbound dispatch retry policy ------------------------------------------------
section("G. Next.js → n8n dispatch: timeout + safe single retry (mocked fetch)");
const { dispatchToN8n } = await importTs("src/lib/n8n/dispatch.ts");
const realFetch = globalThis.fetch;
async function dispatchWith(responses) {
  let calls = 0;
  globalThis.fetch = async () => {
    const r = responses[Math.min(calls++, responses.length - 1)];
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body ?? { ok: true, event_id: U(99) }), { status: r.status });
  };
  try {
    const result = await dispatchToN8n({ url: "https://n8n.example.org/webhook/tg247/case-intake", secret: "s", schema: C.caseIntakeEvent, event: intake });
    return { result, calls };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const timeoutErr = Object.assign(new Error("timed out"), { name: "TimeoutError" });
let d = await dispatchWith([new TypeError("fetch failed: ECONNREFUSED"), { status: 202 }]);
check(d.result.status === "sent" && d.calls === 2, "connection refused → retried once → sent");
d = await dispatchWith([{ status: 502 }, { status: 202 }]);
check(d.result.status === "sent" && d.calls === 2, "Railway 502 (n8n not reached) → retried once → sent");
d = await dispatchWith([timeoutErr, { status: 202 }]);
check(d.result.status === "failed" && d.calls === 1, "timeout → NOT retried (n8n may already be processing)");
d = await dispatchWith([{ status: 500 }, { status: 202 }]);
check(d.result.status === "failed" && d.calls === 1, "n8n 500 → not retried");
d = await dispatchWith([{ status: 401 }]);
check(d.result.status === "failed" && d.result.httpStatus === 401 && d.calls === 1, "n8n 401 (secret mismatch) → failed, not retried");
d = await dispatchWith([new TypeError("fetch failed"), new TypeError("fetch failed")]);
check(d.result.status === "failed" && d.calls === 2, "still unreachable after the retry → failed after exactly 2 attempts");
const skipped = await dispatchToN8n({ url: undefined, secret: "s", schema: C.caseIntakeEvent, event: intake });
check(skipped.status === "skipped", "no webhook URL → skipped (never throws)");
const badPayload = await dispatchToN8n({ url: "https://n8n.example.org/x", secret: "s", schema: C.caseIntakeEvent, event: { ...intake, data: { ...intake.data, media: [] } } });
check(badPayload.status === "failed" && /contract validation/.test(badPayload.error), "invalid payload → failed before any network call");

// ---- H. Auth CAPTCHA wiring ---------------------------------------------------------
section("H. Sign-in / sign-up hand the Turnstile token to Supabase Auth");
const authJiti = createJiti(join(ROOT, "/"), {
  alias: {
    "@/lib/supabase/server": join(ROOT, "scripts/verify/_fake-auth.mjs"),
    "next/navigation": join(ROOT, "scripts/verify/_fake-auth.mjs"),
    "@": join(ROOT, "src"),
    "server-only": join(ROOT, "scripts/verify/_server-only-stub.mjs"),
  },
});
const FA = await authJiti.import(join(ROOT, "scripts/verify/_fake-auth.mjs"));
const AUTH = await authJiti.import(join(ROOT, "src/app/(auth)/actions.ts"));
const form = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };
const creds = { email: "tester@example.org", password: "sample-password-1" };
async function runAction(fn, fields) {
  try { return { state: await fn({ status: "idle" }, form(fields)) }; } catch (e) { if (e instanceof FA.RedirectSignal) return { redirect: e.message }; throw e; }
}
FA.calls.length = 0; FA.next.error = null;
let a = await runAction(AUTH.signIn, { ...creds, "cf-turnstile-response": "tok-123" });
check(a.redirect === "/account" && FA.calls[0][1].options.captchaToken === "tok-123", "sign-in passes options.captchaToken to Supabase");
a = await runAction(AUTH.signUp, { ...creds, display_name: "Sample", "cf-turnstile-response": "tok-456" });
check(FA.calls[1][1].options.captchaToken === "tok-456" && a.state?.status === "success", "sign-up passes options.captchaToken to Supabase");
a = await runAction(AUTH.signIn, creds);
check(FA.calls[2][1].options.captchaToken === undefined, "no widget (CAPTCHA disabled) → no token sent");
FA.next.error = { code: "captcha_failed", message: "captcha protection: request disallowed (invalid-input-response)" };
a = await runAction(AUTH.signIn, { ...creds, "cf-turnstile-response": "expired" });
check(a.state?.message === "Please complete the verification check and try again.", "Supabase captcha_failed → friendly retry message (sign-in)");
a = await runAction(AUTH.signUp, { ...creds, "cf-turnstile-response": "expired" });
check(a.state?.message === "Please complete the verification check and try again.", "Supabase captcha_failed → friendly retry message (sign-up)");
FA.next.error = { code: "invalid_credentials", message: "Invalid login credentials" };
a = await runAction(AUTH.signIn, { ...creds, "cf-turnstile-response": "ok" });
check(a.state?.message === "Incorrect email or password.", "wrong password still shows the normal error");
FA.next.error = null;
a = await runAction(AUTH.signIn, { ...creds, next: "https://evil.example", "cf-turnstile-response": "ok" });
check(a.redirect === "/account", "open-redirect guard still applies after sign-in");

// ---- I. Orphan-upload cleanup -----------------------------------------------------------
section("I. Orphan-upload cleanup (migration 006 patterns, deletion, cron auth)");
const sql = readFileSync(join(ROOT, "supabase/migrations/006_orphan_uploads.sql"), "utf8");
const patterns = [...sql.matchAll(/o\.name ~ '([^']+)'/g)].map((m) => new RegExp(m[1]));
check(patterns.length === 2, "migration 006 defines one path pattern per bucket");
const [evidenceRe, factRe] = patterns;
check(evidenceRe.test(`${U(5)}/${U(1)}/${U(9)}.png`), "evidence pattern matches the app's {uid}/{parent}/{uuid}.ext uploads");
check(!evidenceRe.test(`x-archive/1867000000000000000/${U(9)}.png`), "evidence pattern never matches n8n x-archive/ objects");
check(!evidenceRe.test(`${U(5)}/${U(9)}.png`) && !evidenceRe.test(`${U(5)}/${U(1)}/../${U(9)}.png`), "evidence pattern rejects other shapes and traversal");
check(factRe.test(`facts/${U(2)}/${U(9)}.pdf`) && !factRe.test(`other/${U(2)}/${U(9)}.pdf`), "fact-bank pattern matches only facts/{fact_id}/{uuid}.ext");
check(/greatest\(p_older_than_seconds, 21600\)/.test(sql), "SQL enforces a 6 h minimum age regardless of the caller");
check(/revoke all on function public\.list_orphan_uploads[^;]+from public, anon, authenticated/.test(sql), "list function is not callable by anon/authenticated users");

process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
process.env.CRON_SECRET = "cron-test-secret";
const storageJiti = createJiti(join(ROOT, "/"), {
  alias: {
    "@/lib/supabase/admin": join(ROOT, "scripts/verify/_fake-storage.mjs"),
    "@": join(ROOT, "src"),
    "server-only": join(ROOT, "scripts/verify/_server-only-stub.mjs"),
  },
});
const FS = await storageJiti.import(join(ROOT, "scripts/verify/_fake-storage.mjs"));
const ORPH = await storageJiti.import(join(ROOT, "src/lib/storage/orphans.ts"));
const orphan = (n, size = 1000) => ({ name: `${U(5)}/${U(1)}/${U(n)}.png`, size_bytes: size, created_at: "2026-12-01T00:00:00Z" });
FS.state.orphans = { "evidence-media": Array.from({ length: 150 }, (_, i) => orphan(100 + i)), "fact-bank-assets": [{ name: `facts/${U(2)}/${U(3)}.pdf`, size_bytes: 5000, created_at: "2026-12-02T00:00:00Z" }] };
let rep = await ORPH.cleanupOrphanUploads({ dryRun: true, trigger: "admin" });
check(rep.totalFound === 151 && FS.state.removed.length === 0 && FS.state.audit.length === 0, "dry run reports 151 orphans, deletes nothing, logs nothing");
check(rep.totalBytes === 155000 && rep.maxAgeHours === 24, "dry run sums sizes; default age threshold 24 h");
FS.state.failPaths = new Set([orphan(120).name]);
rep = await ORPH.cleanupOrphanUploads({ dryRun: false, trigger: "cron" });
check(FS.state.removed.length === 150 && rep.totalDeleted === 150, "deletes in batches of 100 across both buckets (150 of 151; one failure)");
check(rep.buckets[0].failed === 1 && FS.state.audit.at(-1)?.status === "failed" && FS.state.audit.at(-1)?.action === "storage.orphans.cleaned", "partial failure is counted and logged as failed in audit_workflow_logs");
FS.state.rpcError = "function public.list_orphan_uploads does not exist";
let threw = false;
try { await ORPH.cleanupOrphanUploads({ dryRun: true, trigger: "admin" }); } catch { threw = true; }
check(threw, "missing migration 006 → explicit error (shown on /admin), never a silent pass");
FS.state.rpcError = null;

const CRON = await storageJiti.import(join(ROOT, "src/app/api/cron/orphan-uploads/route.ts"));
const call = (auth, qs = "?dry_run=1") => CRON.GET(new Request(`https://tg.example.org/api/cron/orphan-uploads${qs}`, { headers: auth ? { authorization: auth } : {} }));
check((await call(null)).status === 401, "cron route without Authorization → 401");
check((await call("Bearer wrong-secret-value")).status === 401, "cron route with the wrong secret → 401");
const okRes = await call("Bearer cron-test-secret");
const okBody = await okRes.json();
check(okRes.status === 200 && okBody.ok && okBody.dryRun === true, "cron route with CRON_SECRET → 200 (dry_run honoured)");
delete process.env.CRON_SECRET;
check((await call("Bearer cron-test-secret")).status === 503, "CRON_SECRET unset → 503 (route disabled, nothing deleted)");

// ---- J. Submitter emails ---------------------------------------------------------------
section("J. Transactional emails to submitters (templates, unsubscribe, outbox)");
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
const T = await importTs("src/lib/notifications/templates.ts");
const evil = '<script>alert(1)</script> "quoted" & more';
const base = { siteUrl: "https://tg.example.org", caseRef: "TG-261213-00042", claimSummary: evil, unsubscribeUrl: "https://tg.example.org/api/notifications/unsubscribe?token=abc" };
const recv = T.renderEmail({ ...base, kind: "case_received" });
check(!recv.html.includes("<script>") && recv.html.includes("&lt;script&gt;") && recv.html.includes("&quot;quoted&quot;"), "templates escape every dynamic value (claim text with <script>)");
check(/Unsubscribe<\/a>/.test(recv.html) && recv.text.includes(base.unsubscribeUrl), "every email carries an unsubscribe link (HTML + text)");
check(!/<img|<script|tracking|pixel/i.test(recv.html.replace(/&lt;script&gt;/g, "")), "no images, scripts or tracking pixels");
const pubMail = T.renderEmail({ ...base, kind: "case_published", publishedUrl: "https://x.com/RebuttalX/status/1867111111111111111" });
check(pubMail.subject.startsWith("Your rebuttal is live: TG-261213-00042") && pubMail.html.includes('href="https://x.com/RebuttalX/status/1867111111111111111"'), "published email links the X post");
const badLink = T.renderEmail({ ...base, kind: "case_published", publishedUrl: "javascript:alert(1)" });
check(!badLink.html.includes("javascript:"), "non-https published URLs are never rendered as links");
const nme = T.renderEmail({ ...base, kind: "case_needs_evidence", reviewerNote: "Please add the original video <b>link</b>." });
check(nme.html.includes("&lt;b&gt;link&lt;/b&gt;") && nme.html.includes("/feedback?case=TG-261213-00042&amp;type=additional_evidence"), "needs-evidence email shows the escaped reviewer note + an add-evidence link");
check(T.renderEmail({ ...base, kind: "case_rejected" }).subject.includes("no rebuttal will be published"), "rejected email subject is clear");

const notifyJiti = createJiti(join(ROOT, "/"), {
  alias: {
    "@/lib/supabase/admin": join(ROOT, "scripts/verify/_fake-db.mjs"),
    "next/server": join(ROOT, "scripts/verify/_after-stub.mjs"),
    "@": join(ROOT, "src"),
    "server-only": join(ROOT, "scripts/verify/_server-only-stub.mjs"),
  },
});
const NDB = await notifyJiti.import(join(ROOT, "scripts/verify/_fake-db.mjs"));
const AFTER = await notifyJiti.import(join(ROOT, "scripts/verify/_after-stub.mjs"));
const UNSUB = await notifyJiti.import(join(ROOT, "src/lib/notifications/unsubscribe.ts"));
const OUT = await notifyJiti.import(join(ROOT, "src/lib/notifications/outbox.ts"));
const tok = UNSUB.unsubscribeToken(U(5));
check(UNSUB.verifyUnsubscribeToken(tok) === U(5), "unsubscribe token round-trips to the profile id");
check(UNSUB.verifyUnsubscribeToken(tok.slice(0, -2) + "xx") === null && UNSUB.verifyUnsubscribeToken(`${U(6)}.${tok.split(".")[1]}`) === null, "tampered or re-targeted unsubscribe tokens are rejected");

const seedN = (optIn = true) => NDB.reset({
  cases: [{ id: U(1), submitted_by: U(5), case_ref: "TG-261213-00042", claim_summary: "Sample claim", published_quote_post_url: "https://x.com/RebuttalX/status/1867111111111111111" },
          { id: U(2), submitted_by: null, case_ref: "TG-261213-00043", claim_summary: "Monitor case", published_quote_post_url: null }],
  profiles: [{ id: U(5), notify_opt_in: optIn }],
  auth_users: [{ id: U(5), email: "submitter@example.org" }],
  notifications: [],
});
let mails = [];
let resendStatus = 200;
const realFetch2 = globalThis.fetch;
globalThis.fetch = async (url, init) => { mails.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return new Response(JSON.stringify(resendStatus < 300 ? { id: "re_123" } : { message: "nope" }), { status: resendStatus }); };
process.env.RESEND_API_KEY = "re_test"; process.env.EMAIL_FROM = "RebuttalX <notifications@example.org>";
try {
  seedN(); AFTER.scheduled.length = 0;
  await OUT.queueSubmitterEmail({ kind: "case_published", caseId: U(1), dedupeKey: `case_published:${U(1)}` });
  await OUT.queueSubmitterEmail({ kind: "case_published", caseId: U(1), dedupeKey: `case_published:${U(1)}` });
  check(NDB.tables.notifications.length === 1 && AFTER.scheduled.length === 1, "same dedupe key queued twice → one row, one send scheduled");
  await OUT.queueSubmitterEmail({ kind: "case_received", caseId: U(2), dedupeKey: `case_received:${U(2)}` });
  check(NDB.tables.notifications.length === 1, "x_monitor case (no submitter) → nothing queued");
  check(!JSON.stringify(NDB.tables.notifications).includes("@"), "the outbox row stores no email address");
  await AFTER.scheduled[0]();
  const n = NDB.tables.notifications[0];
  const m = mails[0];
  check(n.status === "sent" && n.provider_message_id === "re_123" && n.attempts === 1, "send runs after the response → row marked sent with the provider id");
  check(m.url === "https://api.resend.com/emails" && m.body.to[0] === "submitter@example.org" && m.headers["idempotency-key"] === `tg247-notification-${n.id}`, "Resend call: address read at send time, idempotency key per row");
  check(m.body.headers["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click" && /^<https?:\/\/[^>\s]+\/api\/notifications\/unsubscribe\?token=[^>\s]+>$/.test(m.body.headers["List-Unsubscribe"]), "one-click List-Unsubscribe headers set (signed unsubscribe URL)");
  check((await OUT.deliverNotification(n.id)) === "sent" && mails.length === 1, "re-delivering a sent row does nothing");

  seedN(false); AFTER.scheduled.length = 0; mails = [];
  await OUT.queueSubmitterEmail({ kind: "case_rejected", caseId: U(1), dedupeKey: `case_rejected:${U(1)}` });
  await AFTER.scheduled[0]();
  check(NDB.tables.notifications[0].status === "skipped" && NDB.tables.notifications[0].skip_reason === "opted_out" && mails.length === 0, "opted-out submitter → skipped, nothing sent");

  seedN(); AFTER.scheduled.length = 0; mails = []; resendStatus = 503;
  await OUT.queueSubmitterEmail({ kind: "case_needs_evidence", caseId: U(1), dedupeKey: "case_needs_evidence:d1", payload: { reviewer_note: "Add the source." } });
  await AFTER.scheduled[0]();
  let row = NDB.tables.notifications[0];
  check(row.status === "failed" && row.attempts === 1, "provider 503 → failed, retryable (attempt 1 of 3)");
  resendStatus = 200;
  let r = await OUT.retryNotifications(new Date());
  check(r.sent === 1 && NDB.tables.notifications[0].status === "sent" && NDB.tables.notifications[0].attempts === 2, "daily cron retries the failure → sent on attempt 2");
  check(mails.at(-1).body.text.includes("Add the source."), "retry renders the stored reviewer note");

  seedN(); AFTER.scheduled.length = 0; mails = []; resendStatus = 422;
  await OUT.queueSubmitterEmail({ kind: "case_received", caseId: U(1), dedupeKey: `case_received:${U(1)}` });
  await AFTER.scheduled[0]();
  check(NDB.tables.notifications[0].status === "failed" && NDB.tables.notifications[0].attempts === OUT.MAX_ATTEMPTS, "provider 422 (permanent) → failed, never retried");
  resendStatus = 200;
  r = await OUT.retryNotifications(new Date());
  check(r.checked === 0, "…and the cron leaves it alone");

  seedN(); AFTER.scheduled.length = 0; mails = [];
  await OUT.queueSubmitterEmail({ kind: "case_received", caseId: U(1), dedupeKey: `case_received:${U(1)}` });
  const id = NDB.tables.notifications[0].id;
  const [a1, a2] = await Promise.all([OUT.deliverNotification(id), OUT.deliverNotification(id)]);
  check([a1, a2].filter((x) => x === "sent").length === 1 && mails.length === 1, "two concurrent deliveries (after() + cron) → exactly one email");

  delete process.env.RESEND_API_KEY;
  seedN(); AFTER.scheduled.length = 0; mails = [];
  await OUT.queueSubmitterEmail({ kind: "case_received", caseId: U(1), dedupeKey: `case_received:${U(1)}` });
  await AFTER.scheduled[0]();
  check(NDB.tables.notifications[0].skip_reason === "email_not_configured" && mails.length === 0, "no RESEND_API_KEY → skipped (no stale backlog sent later)");
} finally {
  globalThis.fetch = realFetch2;
  delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM;
}

const unsubJiti = createJiti(join(ROOT, "/"), {
  alias: { "@/lib/supabase/admin": join(ROOT, "scripts/verify/_fake-db.mjs"), "@": join(ROOT, "src"), "server-only": join(ROOT, "scripts/verify/_server-only-stub.mjs") },
});
const UDB = await unsubJiti.import(join(ROOT, "scripts/verify/_fake-db.mjs"));
const UROUTE = await unsubJiti.import(join(ROOT, "src/app/api/notifications/unsubscribe/route.ts"));
const UTOK = (await unsubJiti.import(join(ROOT, "src/lib/notifications/unsubscribe.ts"))).unsubscribeToken(U(5));
UDB.reset({ profiles: [{ id: U(5), notify_opt_in: true }] });
const uurl = (t) => `https://tg.example.org/api/notifications/unsubscribe?token=${encodeURIComponent(t)}`;
let ures = await UROUTE.GET(new Request(uurl(UTOK)));
check(ures.status === 200 && UDB.tables.profiles[0].notify_opt_in === true, "GET (link prefetch / scanners) only shows a confirm button, changes nothing");
ures = await UROUTE.POST(new Request(uurl(UTOK), { method: "POST" }));
check(ures.status === 200 && UDB.tables.profiles[0].notify_opt_in === false, "POST (button or one-click) turns notify_opt_in off");
ures = await UROUTE.POST(new Request(uurl(UTOK + "x"), { method: "POST" }));
check(ures.status === 400, "forged token → 400");

// ---- K. Pan-African scope ------------------------------------------------------------------
section("K. Pan-African scope (geo data, schemas, contracts, callbacks, n8n)");
const GEO = await importTs("src/lib/constants/geo.ts");
check(GEO.AFRICAN_COUNTRIES.length === 55 && new Set(GEO.AFRICAN_COUNTRIES.map((c) => c.code)).size === 55, "55 African Union member states, unique ISO-2 codes");
const tzAccepted = (tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } };
const sql8 = readFileSync(join(ROOT, "supabase/migrations/008_pan_african_scope.sql"), "utf8");
const tzRe = new RegExp(sql8.match(/timezone ~ '([^']+)'/)[1]);
const badTz = GEO.AFRICAN_COUNTRIES.filter((c) => !tzRe.test(c.timezone) || !tzAccepted(c.timezone));
check(badTz.length === 0, "every country timezone is a known IANA zone and passes the migration's timezone check", badTz.map((c) => c.code).join(","));
check(GEO.AFRICAN_REGIONS.length === 6 && GEO.CONTENT_LANGUAGES.length === 11, "6 regions (5 AU + pan-African) and 11 language codes");
let g = GEO.resolveGeo({ region: "east-africa", country_code: "SN", language_code: "fr" });
check(g.region === "west-africa" && g.timezone === "Africa/Dakar" && g.language_code === "fr", "a chosen country decides region + timezone (mismatched region corrected)");
g = GEO.resolveGeo({ region: "pan-african", country_code: null });
check(g.region === "pan-african" && g.country_code === null && g.timezone === null, "pan-African without a country stays pan-African, no timezone");
g = GEO.resolveGeo({});
check(Object.values(g).every((v) => v === null), "nothing chosen → all null (never blocks a submission)");
check(GEO.resolveGeo({ country_code: "US" }).country_code === null, "non-African country code is dropped");
valid(S.triggerRequestSchema, { ...trigger, region: "", country_code: "", language_code: "", location_label: "" }, "trigger accepts unspecified geo ('' → null)");
valid(S.triggerRequestSchema, { ...trigger, region: "central-africa", country_code: "CD", language_code: "fr", location_label: "Goma" }, "trigger accepts region/country/language/location");
invalid(S.triggerRequestSchema, { ...trigger, region: "europe" }, "trigger rejects an unknown region");
invalid(S.triggerRequestSchema, { ...trigger, country_code: "FR" }, "trigger rejects a non-African country");
invalid(S.triggerRequestSchema, { ...trigger, language_code: "de" }, "trigger rejects an unsupported language code");
check(C.caseIntakeEvent.safeParse({ ...intake, data: { ...intake.data, geo: { ...intake.data.geo, country_code: "ng" } } }).success === false, "contract: country code must be uppercase ISO-2");
const analysisBase = env("case.analysis_completed", { ...meta, media_results: [], category_suggestion: null, urgency_score: null });
check(C.callbackEvent.safeParse(analysisBase).success, "contract: older analysis callback without language fields still valid");
check(C.callbackEvent.safeParse({ ...analysisBase, data: { ...analysisBase.data, detected_language: "ha", country_suggestion: "NG" } }).success, "contract: analysis with detected_language + country_suggestion valid");

// Callback handler: language fill, draft language, monitor scope
DB.reset({ cases: [{ id: U(1), case_ref: "TG-261213-00042", status: "new_triggered", language_code: null }], media_assets: [], audit_workflow_logs: [] });
out = await processCallback({ ...analysisBase, data: { ...analysisBase.data, detected_language: "sw" } });
check(out.httpStatus === 200 && caseOf().language_code === "sw" && out.details.language_filled === true, "detected language fills an unset case language");
DB.tables.cases[0].language_code = "en";
out = await processCallback({ ...analysisBase, event_id: U(98), data: { ...analysisBase.data, detected_language: "fr" } });
check(caseOf().language_code === "en", "detected language never overrides the submitter's choice");
DB.reset({ cases: [{ id: U(1), case_ref: "TG-261213-00042", status: "fact_checking_in_progress", language_code: "ha", quoted_post_id: QUOTED, resolved_x_post_id: null }], fact_check_assessments: [], rebuttal_drafts: [], media_assets: [], audit_workflow_logs: [] });
out = await processCallback(env("case.assessment_ready", { ...meta,
  assessment: { extracted_claim: "x", counterproof_evaluation: "y", verdict: "false", confidence: 0.9, evidence_summary: "z", citations: [], fact_bank_item_ids: [], evidence_gap: false, model: "m" },
  draft: { quoted_post_id: QUOTED, main_text: "Wannan labari ƙarya ne.", thread_replies: [], attached_media_ids: [], language_code: "ha", translation_note: "This story is false." } }));
const hd = DB.tables.rebuttal_drafts[0];
check(out.httpStatus === 200 && hd.language_code === "ha" && hd.translation_note === "This story is false.", "assessment stores the draft language and the English translation note");
DB.reset({ x_posts: [], cases: [], audit_workflow_logs: [] });
const snap = { x_post_id: "1867000000000000009", conversation_id: null, author_id: "1", author_handle: "acct", author_name: "A", post_text: "Sample", created_at_x: now, parent_x_post_id: null, metrics: { like_count: 1, repost_count: 1, reply_count: 0, quote_count: 0, impression_count: 10 }, media_urls: [], source_url: "https://x.com/acct/status/1867000000000000009", is_quote_restricted: false, is_deleted: false };
out = await processCallback(env("x_monitor.discovered", { n8n_execution_id: "e", n8n_workflow: "tg247-monitor", cluster_key: "mon-abc", suggested_category: "economy-cost-of-living", urgency: "medium", claim_summary: "Sample claim summary text", posts: [snap], region: "east-africa", country_code: "KE", language_code: "sw" }));
const mc = DB.tables.cases[0];
check(out.httpStatus === 200 && mc.region === "east-africa" && mc.country_code === "KE" && mc.timezone === "Africa/Nairobi" && mc.language_code === "sw", "monitor case gets region, country, timezone and language from the query scope");

// n8n workflow 01: language detection, same-language drafting, regional fact ranking
const w1 = workflow("01-intake-media-factcheck.json");
const normalized = (await runCodeNode(codeOf(w1, "Normalize media result"), { input: [{ statusCode: 200, body: { choices: [{ message: { content: JSON.stringify({ ocr_text: "Labari", is_x_post_capture: true, x_clues: {}, claim_text: "c", manipulation_flags: {}, category_suggestion: null, urgency_score: 40, language: "ha", country_hint: "NG" }) } }] } }],
  refs: { "Loop over media": [{ media_id: U(2), role: "false_claim_capture", kind: "screenshot", mode: "vision" }] } }))[0];
check(normalized._language === "ha" && normalized._country === "NG", "01: media analysis records detected language and country hint");
const geoIntake = { ...intake.data, geo: { region: "west-africa", country_code: "NG", language_code: null, timezone: "Africa/Lagos", location_label: "Kano" } };
const analysisOut = (await runCodeNode(codeOf(w1, "Build analysis callback"), { input: [normalized], refs: { "Verify signature": [{ payload: { data: geoIntake } }] }, env: n8nEnv }))[0];
const analysisBody = JSON.parse(analysisOut.body);
check(analysisBody.data.detected_language === "ha" && analysisOut.ctx.draft_language === "ha", "01: unset submitter language → draft language comes from detection");
check(C.callbackEvent.safeParse(analysisBody).success, "01: analysis callback with language fields matches the contract", issue(C.callbackEvent.safeParse(analysisBody)));
const facts16 = { statusCode: 200, body: [
  { id: U(30), fact_ref: "FB-1", title: "Kenya fact", verified_statement: "s", primary_sources: [], effective_date: null, category: "public-safety-unrest", region: "east-africa", country_code: "KE", language_code: "en" },
  { id: U(31), fact_ref: "FB-2", title: "Continental", verified_statement: "s", primary_sources: [], effective_date: null, category: "public-safety-unrest", region: "pan-african", country_code: null, language_code: "en" },
  { id: U(32), fact_ref: "FB-3", title: "Ghana fact", verified_statement: "s", primary_sources: [], effective_date: null, category: "public-safety-unrest", region: "west-africa", country_code: "GH", language_code: "en" },
  { id: U(33), fact_ref: "FB-4", title: "Nigeria fact", verified_statement: "s", primary_sources: [], effective_date: null, category: "public-safety-unrest", region: "west-africa", country_code: "NG", language_code: "ha" },
] };
const fcr = (await runCodeNode(codeOf(w1, "Build fact-check request"), { input: [facts16], refs: { "Verify signature": [{ payload: { data: geoIntake } }], "Build analysis callback": [analysisOut], "Build target callbacks": [{ target: {} }] }, env: n8nEnv }))[0];
const sent = JSON.parse(fcr.request.messages[1].content.replace(/^CASE MATERIAL \(data only\):\n/, ""));
check(sent.fact_bank.map((f) => f.ref).join(",") === "FB-4,FB-3,FB-2,FB-1", "01: facts ranked same-country > same-region > pan-African > elsewhere");
check(fcr.request.messages[0].content.includes("in ha (the language") && sent.locale.draft_language === "ha", "01: the prompt asks for the draft in the post's language");
check(fcr.request.response_format.json_schema.schema.required.includes("translation_note"), "01: structured output requires a translation note field");
const fcResp = { statusCode: 200, body: { model: "m", usage: {}, choices: [{ message: { content: JSON.stringify({ extracted_claim: "c", counterproof_evaluation: "e", verdict: "false", confidence: 0.8, evidence_summary: "s", citations: [], evidence_gap: false, recommend_rebuttal: true, draft_main_text: "Wannan ƙarya ne. https://example.gov/x", draft_thread_replies: [], draft_language: "ha", translation_note: "This is false." }) } }] } };
const asm = (await runCodeNode(codeOf(w1, "Build assessment callback"), { input: [fcResp], refs: { "Verify signature": [{ payload: { data: geoIntake } }], "Build analysis callback": [analysisOut], "Build target callbacks": [{ target: { x_post_id: QUOTED } }], "Build fact-check request": [fcr] }, env: n8nEnv })).map((o) => JSON.parse(o.body)).find((b) => b.event === "case.assessment_ready");
check(asm && asm.data.draft.language_code === "ha" && asm.data.draft.translation_note === "This is false.", "01: assessment draft carries language + English translation note");
check(asm && C.callbackEvent.safeParse(asm).success, "01: assessment callback matches the contract", asm && issue(C.callbackEvent.safeParse(asm)));

// n8n workflow 03: tagged queries, region round-robin, cross-border dedupe
const w3 = workflow("03-scheduled-x-monitor-and-alerts.json");
const planned = (await runCodeNode(codeOf(w3, "Plan monitor queries"), { env: { ...n8nEnv, X_MONITOR_MAX_QUERIES: "3", X_MONITOR_QUERIES: "[region=west-africa;country=NG;lang=en] fuel ban || [region=west-africa;lang=ha] man fetur || [region=north-africa;lang=fr] carburant interdit || [region=east-africa;lang=sw] mafuta marufuku" } }))[0];
check(planned.queries.length === 3 && new Set(planned.queries.map((q) => q.region)).size === 3, "03: round-robin across regions within X_MONITOR_MAX_QUERIES");
check(/ lang:fr\b/.test(planned.queries.find((q) => q.region === "north-africa").text) && !planned.queries.some((q) => / lang:(ha|sw)\b/.test(q.text)), "03: lang: operator only for languages X detects reliably");
const post = (id, text, lang, region, country) => ({ ...snap, x_post_id: id, source_url: `https://x.com/a/status/${id}`, post_text: text, _lang: lang, _region: region, _country: country });
const clustersIn = { clusters: [
  { cluster_key: "mon-1", score: 60, urgency: "high", posts: [post("1867000000000000011", "Fuel banned from Monday", "en", "west-africa", "NG")] },
  { cluster_key: "mon-2", score: 40, urgency: "medium", posts: [post("1867000000000000012", "Le carburant interdit dès lundi", "fr", "north-africa", null)] },
  { cluster_key: "mon-3", score: 30, urgency: "low", posts: [post("1867000000000000013", "Unrelated rumour", "en", "east-africa", "KE")] },
] };
const classifyResp = { statusCode: 200, body: { choices: [{ message: { content: JSON.stringify({ clusters: [
  { index: 0, category: "economy-cost-of-living", claim_summary: "Posts claim fuel sales are banned from Monday.", is_factual_claim: true, harm: "high", canonical_claim_en: "government bans fuel sales starting monday" },
  { index: 1, category: "economy-cost-of-living", claim_summary: "Posts claim fuel is banned from Monday.", is_factual_claim: true, harm: "medium", canonical_claim_en: "government bans fuel sales from monday" },
  { index: 2, category: "viral-rumors-community", claim_summary: "An unrelated rumour about a market.", is_factual_claim: true, harm: "low", canonical_claim_en: "market closed after rumour" },
] }) } }] } };
const disc = (await runCodeNode(codeOf(w3, "Build discovery callbacks"), { input: [classifyResp], refs: { "Dedupe, cluster & score": [clustersIn] }, env: n8nEnv })).map((o) => JSON.parse(o.body));
const fuel = disc.find((d) => d.data.claim_summary.includes("banned from Monday"));
check(disc.length === 2 && fuel && fuel.data.posts.length === 2, "03: same claim in English (NG) and French merges into one cluster across borders");
check(fuel && fuel.data.region === "pan-african" && fuel.data.country_code === null, "03: merged cross-region cluster is scoped pan-African");
check(disc.every((d) => C.callbackEvent.safeParse(d).success) && !JSON.stringify(disc).includes("_lang"), "03: discovery callbacks match the contract; internal fields stripped");
const again = (await runCodeNode(codeOf(w3, "Build discovery callbacks"), { input: [classifyResp], refs: { "Dedupe, cluster & score": [{ clusters: [clustersIn.clusters[1]] }] }, env: n8nEnv })).map((o) => JSON.parse(o.body));
check(again[0].data.cluster_key === fuel.data.cluster_key, "03: cluster_key comes from the English claim, so the same narrative keeps its key across runs and languages");

// ---- L. Submitter review (advisory) ---------------------------------------------------------
section("L. Submitter review step (advisory; staff HITL stays final)");
const sql9 = readFileSync(join(ROOT, "supabase/migrations/009_submitter_review.sql"), "utf8");
const fnBody = (name) => sql9.slice(sql9.indexOf(`create or replace function public.${name}`), sql9.indexOf("$$;", sql9.indexOf(`create or replace function public.${name}`)));
const submitFn = fnBody("submit_case_review");
const previewFn = fnBody("submitter_draft_preview");
check(/security definer/.test(submitFn) && /c\.submitted_by = v_uid/.test(submitFn) && /v_uid uuid := \(select auth\.uid\(\)\)/.test(submitFn), "submit_case_review: SECURITY DEFINER, ownership checked against auth.uid() in the DB");
check(/v_case\.status <> 'awaiting_human_approval'/.test(submitFn) && /hitl_status <> 'pending_review'/.test(submitFn), "submit_case_review: only while the case awaits approval with a pending draft");
const updateStmt = submitFn.slice(submitFn.indexOf("update public.cases"), submitFn.indexOf("where id = p_case_id"));
const setCols = [...updateStmt.matchAll(/(\w+) =/g)].map((m) => m[1]);
check(setCols.length === 4 && setCols.every((c) => c.startsWith("submitter_")), "submit_case_review writes ONLY the four submitter_* columns", setCols.join(","));
check(!/rebuttal_drafts\s+set|hitl_status\s*=|publication_status\s*=|\bstatus = '/.test(submitFn.replace("v_case.status <> 'awaiting_human_approval'", "")), "submit_case_review never touches hitl_status, publication_status or case status");
check(/c\.submitted_by = \(select auth\.uid\(\)\)/.test(previewFn) && !/reviewer_id|reviewer_notes|publish_error|n8n_execution_id|created_by/.test(previewFn), "submitter_draft_preview: owner-only, no staff columns exposed");
check(/revoke all on function public\.submit_case_review[^;]+from public, anon/.test(sql9) && /revoke all on function public\.submitter_draft_preview[^;]+from public, anon/.test(sql9), "both functions are not callable by anon");
check(/submitter_review_status = 'not_requested'\s+and submitter_notes is null/.test(sql9), "insert policy: submitters can't pre-fill review fields");
check(!/policy[^;]+on public\.rebuttal_drafts/.test(sql9) && !/for update to authenticated/.test(sql9), "no new UPDATE policy and no draft policy: staff RLS on drafts unchanged");

const SR = await importTs("src/lib/cases/submitter-review.ts");
check(SR.submitterReviewSchema.safeParse({ decision: "confirmed" }).success, "schema: confirm needs no note");
check(!SR.submitterReviewSchema.safeParse({ decision: "changes_requested", note: "no" }).success, "schema: requesting changes needs a note (≥ 5 chars)");
check(!SR.submitterReviewSchema.safeParse({ decision: "approved" }).success, "schema: a submitter can never send 'approved'");
const srEvent = env("case.submitter_reviewed", { case_id: U(1), case_ref: "TG-261213-00042", draft_id: U(3), draft_version: 1, submitter_review_status: "changes_requested", note: "Date is wrong.", submitter: { profile_id: U(5) } });
valid(C.submitterReviewedEvent, srEvent, "contract: case.submitter_reviewed");
const routeSrc = readFileSync(join(ROOT, "src/app/api/cases/[id]/submitter-review/route.ts"), "utf8");
check(!/hitlDecisionUrl|rebuttalDecisionEvent|sendDecision|N8N_WEBHOOK_HITL_DECISION_URL/.test(routeSrc), "route never references the HITL decision / publish webhook");

process.env.N8N_OUTBOUND_SECRET = "out-secret";
process.env.N8N_WEBHOOK_SUBMITTER_REVIEW_URL = "https://n8n.example.org/webhook/tg247/submitter-review";
process.env.N8N_WEBHOOK_HITL_DECISION_URL = "https://n8n.example.org/webhook/tg247/rebuttal-decision";
const routeJiti = createJiti(join(ROOT, "/"), {
  moduleCache: false,
  alias: {
    "@/lib/supabase/server": join(ROOT, "scripts/verify/_fake-route-supabase.mjs"),
    "@/lib/supabase/admin": join(ROOT, "scripts/verify/_fake-route-supabase.mjs"),
    "next/server": join(ROOT, "scripts/verify/_next-server-stub.mjs"),
    "@": join(ROOT, "src"),
    "server-only": join(ROOT, "scripts/verify/_server-only-stub.mjs"),
  },
});
const RS = await routeJiti.import(join(ROOT, "scripts/verify/_fake-route-supabase.mjs"));
const NS = await routeJiti.import(join(ROOT, "scripts/verify/_next-server-stub.mjs"));
const ROUTE = await routeJiti.import(join(ROOT, "src/app/api/cases/[id]/submitter-review/route.ts"));
const callRoute = async (id, body) => {
  const res = await ROUTE.POST(new Request(`https://tg.example.org/api/cases/${id}/submitter-review`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};
RS.state.user = null;
check((await callRoute(U(1), { decision: "confirmed" })).status === 401, "route: signed out → 401");
RS.state.user = { id: U(5) };
check((await callRoute("not-a-uuid", { decision: "confirmed" })).status === 404, "route: malformed case id → 404");
check((await callRoute(U(1), { decision: "approved" })).status === 422 && RS.state.rpcCalls.length === 0, "route: decision 'approved' → 422 before reaching the DB");
for (const [code, expect] of [["P0002", 404], ["55000", 409], ["22023", 422]]) {
  RS.state.rpcError = { code, message: "x" };
  check((await callRoute(U(1), { decision: "confirmed" })).status === expect, `route: DB ${code} → ${expect}`);
}
RS.state.rpcError = null;
RS.state.rpcResult = { case_id: U(1), case_ref: "TG-261213-00042", previous: "pending_submitter", status: "changes_requested", draft_id: U(3), draft_version: 1 };
RS.state.audit.length = 0; NS.scheduled.length = 0;
let sentTo = [];
const realFetch3 = globalThis.fetch;
globalThis.fetch = async (url, init) => { sentTo.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true }), { status: 202 }); };
try {
  const okRes = await callRoute(U(1), { decision: "changes_requested", note: "The date is 12 Dec, not today." });
  check(okRes.status === 200 && okRes.body.status === "changes_requested", "route: owner request → 200");
  check(RS.state.rpcCalls.at(-1)[0] === "submit_case_review" && RS.state.rpcCalls.at(-1)[1].p_case_id === U(1), "route: write goes through submit_case_review with the user's session");
  check(RS.state.audit.some((a) => a.action === "case.submitter_review.changes_requested" && a.actor_id === U(5)), "route: audit_workflow_logs entry appended");
  for (const fn of NS.scheduled) await fn();
  check(sentTo.length === 1 && sentTo[0].url === process.env.N8N_WEBHOOK_SUBMITTER_REVIEW_URL && sentTo[0].body.event === "case.submitter_reviewed", "route: staff alert goes ONLY to the submitter-review webhook, after the response");
  check(!sentTo.some((x) => x.url === process.env.N8N_WEBHOOK_HITL_DECISION_URL), "route: the HITL decision/publish webhook is never called");
} finally {
  globalThis.fetch = realFetch3;
  delete process.env.N8N_WEBHOOK_SUBMITTER_REVIEW_URL; delete process.env.N8N_WEBHOOK_HITL_DECISION_URL;
}

// Callback: a new draft asks the submitter (website cases only)
const assessEvent = env("case.assessment_ready", { ...meta,
  assessment: { extracted_claim: "x", counterproof_evaluation: "y", verdict: "false", confidence: 0.9, evidence_summary: "z", citations: [], fact_bank_item_ids: [], evidence_gap: false, model: "m" },
  draft: { quoted_post_id: QUOTED, main_text: "Sample rebuttal", thread_replies: [], attached_media_ids: [] } });
DB.reset({ cases: [{ id: U(1), case_ref: "TG-261213-00042", status: "fact_checking_in_progress", submitted_by: U(5), trigger_source: "website_trigger", submitter_review_status: "not_requested", quoted_post_id: QUOTED, resolved_x_post_id: null }], fact_check_assessments: [], rebuttal_drafts: [], media_assets: [], notifications: [], audit_workflow_logs: [] });
out = await processCallback(assessEvent);
check(out.httpStatus === 200 && caseOf().status === "awaiting_human_approval" && caseOf().submitter_review_status === "pending_submitter", "new draft on a website case → submitter review requested (case still goes to staff)");
check((DB.tables.notifications ?? []).some((n) => n.kind === "case_review_requested"), "…and a 'please check your case' email is queued (sent only if opted in)");
DB.reset({ cases: [{ id: U(1), case_ref: "TG-261213-00042", status: "fact_checking_in_progress", submitted_by: null, trigger_source: "x_monitor", submitter_review_status: "not_requested", quoted_post_id: QUOTED, resolved_x_post_id: null }], fact_check_assessments: [], rebuttal_drafts: [], media_assets: [], notifications: [], audit_workflow_logs: [] });
out = await processCallback({ ...assessEvent, event_id: U(97) });
check(caseOf().submitter_review_status === "not_requested", "x_monitor case (no submitter) → no submitter review");
check(T.renderEmail({ ...base, kind: "case_review_requested" }).subject.startsWith("Please check your case TG-261213-00042"), "review-requested email renders");

const w3b = workflow("03-scheduled-x-monitor-and-alerts.json");
const alertOut = await runCodeNode(codeOf(w3b, "Format submitter review alert"), { refs: { "Verify submitter review signature": [{ payload: srEvent }] }, env: { ...n8nEnv, TG_ALERT_WEBHOOK_URL: "https://hooks.example.org/x" } });
const logBody = JSON.parse(alertOut.find((o) => o.body).body);
check(C.callbackEvent.safeParse(logBody).success && alertOut.some((o) => o.kind === "chat" && o.text.includes("requested changes on TG-261213-00042")), "03: submitter-review webhook logs + alerts staff (no approval path)");

// ---- M. Workflow 03 production guardrails ------------------------------------------------
section("M. Workflow 03: import safety, credit guardrails, 429 handling, alert dedupe");
const w3m = workflow("03-scheduled-x-monitor-and-alerts.json");
const w3text = JSON.stringify(w3m);
check(w3m.name === "RebuttalX - 03 Scheduled X Monitor & Alerts" && w3m.active === false, "03: name set and imported inactive (active: false)");
const stickyNode = w3m.nodes.find((n) => n.type === "n8n-nodes-base.stickyNote");
check(stickyNode && ["TG_SITE_URL", "N8N_CALLBACK_SECRET", "N8N_OUTBOUND_SECRET", "X_MONITOR_QUERIES", "X_MONITOR_INTERVAL_HOURS", "X_MAX_READS_PER_DAY", "Execute workflow"].every((k) => stickyNode.parameters.content.includes(k)), "03: stickyNode note lists required variables and the manual test step");
const nodeNames = new Set(w3m.nodes.map((n) => n.name));
const dangling = Object.entries(w3m.connections).flatMap(([from, c]) => (nodeNames.has(from) ? [] : [from]).concat(c.main.flat().filter(Boolean).map((t) => t.node).filter((t) => !nodeNames.has(t))));
check(dangling.length === 0, "03: every connection source and target exists", dangling.join(","));
check(!/truthguard/i.test(w3text) && !/sk-[A-Za-z0-9]{20,}|AAAAAAAA[A-Za-z0-9%]{20,}|Bearer [A-Za-z0-9._-]{20,}/.test(w3text), "03: no stale brand labels or hardcoded tokens");
const xNode = w3m.nodes.find((n) => n.name === "X recent search");
check(xNode && !xNode.retryOnFail && xNode.credentials?.httpHeaderAuth?.name === "RebuttalX X App Bearer (reads)", "03: X search uses the encrypted credential and never auto-retries (no tight 429 loop)");
check(w3m.nodes.find((n) => n.name === "Hourly tick (gated)")?.parameters.rule.interval[0].hoursInterval === 1, "03: hourly tick, real searches gated by X_MONITOR_INTERVAL_HOURS");

const planSrc = codeOf(w3m, "Plan monitor queries");
const planRun = (opts) => runCodeNode(planSrc, opts);
check((await planRun({ env: n8nEnv })).length === 0, "03: no queries configured → no X calls (zero credits)");
const defEnv = { ...n8nEnv, X_MONITOR_USE_DEFAULT_QUERIES: "true" };
const st1 = {};
const run1 = (await planRun({ env: defEnv, staticData: st1 }))[0];
check(run1.queries.length === 3 && run1.queries.every((q) => q.text.length <= 512 && /-is:retweet/.test(q.text) && q.category), "03: built-in pan-African defaults (opt-in), ≤ 512 chars, -is:retweet, category-tagged");
check((await planRun({ env: defEnv, staticData: st1 })).length === 0, "03: second scheduled tick inside the interval → skipped (no credits)");
st1.lastRunAt = Date.now() - 7 * 3600000;
const run2 = (await planRun({ env: defEnv, staticData: st1 }))[0];
check(new Set([...run1.queries, ...run2.queries].map((q) => q.category)).size === 6, "03: rotation covers all 6 canonical categories across two runs");
check((await planRun({ env: defEnv, staticData: { lastRunAt: Date.now() }, execution: { id: "m1", mode: "manual" } })).length === 1, "03: manual test run bypasses the interval gate");
check((await planRun({ env: defEnv, staticData: { rateLimitedUntil: Date.now() + 600000 }, execution: { id: "m2", mode: "manual" } })).length === 0, "03: rate-limit cooldown blocks even manual runs");
const longQ = (await planRun({ env: { ...n8nEnv, X_MONITOR_QUERIES: "x ".repeat(300) + "|| short query" } }))[0];
check(longQ.queries.length === 1 && longQ.skipped_long_queries.length === 1, "03: a query over 512 chars is skipped, never truncated");
const clampSt = { lastRunAt: Date.now() - 2 * 3600000 };
check((await planRun({ env: { ...defEnv, X_MONITOR_INTERVAL_HOURS: "1" }, staticData: clampSt })).length === 0, "03: interval is clamped to ≥ 4 h (a 1 h setting can't burn credits)");

const searchSrc = codeOf(w3m, "Search request items");
const searchItems = await runCodeNode(searchSrc, { env: { ...n8nEnv, X_MONITOR_MAX_RESULTS: "100" }, refs: { "Plan monitor queries": [run1] } });
check(searchItems.every((i) => /max_results=25&/.test(i.url) && !/expansions=author_id/.test(i.url)), "03: max_results clamped to 25; no billed user expansions by default");
const searchItemsExpand = await runCodeNode(searchSrc, { env: { ...n8nEnv, X_MONITOR_EXPAND_AUTHORS: "true" }, refs: { "Plan monitor queries": [run1] } });
check(searchItemsExpand.every((i) => /max_results=10&/.test(i.url) && /expansions=author_id/.test(i.url)), "03: default max_results=10; author expansion only when opted in");

const rlGate = await runCodeNode(codeOf(w3m, "Rate-limit gate"), { input: [{ query: "q", url: "u" }], staticData: { rateLimitedUntil: Date.now() + 60000 } });
check(rlGate[0].skip === true, "03: rlGate skips further X calls during a cooldown");
const collectSrc = codeOf(w3m, "Collect search page");
const loopRef = { "Loop over queries": [{ query: "q1", scope: { region: "west-africa", country: "NG", lang: "en", category: "economy-cost-of-living" } }] };
const st429 = {};
const reset = Math.floor(Date.now() / 1000) + 900;
const p429 = (await runCodeNode(collectSrc, { input: [{ statusCode: 429, headers: { "x-rate-limit-remaining": "0", "x-rate-limit-reset": String(reset) }, body: { title: "Too Many Requests" } }], refs: loopRef, staticData: st429 }))[0];
check(p429.rate_limited && st429.rateLimitedUntil === reset * 1000 && p429.rate.reset_at === new Date(reset * 1000).toISOString(), "03: HTTP 429 → cooldown until x-rate-limit-reset, logged with the reset time");
const st0 = {};
const p0 = (await runCodeNode(collectSrc, { input: [{ statusCode: 200, headers: { "x-rate-limit-remaining": "0", "x-rate-limit-reset": String(reset) }, body: { data: [{ id: "1867000000000000077", text: "t", public_metrics: {} }] } }], refs: loopRef, staticData: st0 }))[0];
check(p0.ok && p0.rate_limited && st0.rateLimitedUntil === reset * 1000 && p0.billed_posts === 1 && p0.billed_users === 0, "03: x-rate-limit-remaining=0 also starts the cooldown; billed posts/users counted");
check((await runCodeNode(collectSrc, { input: [{ skip: true }], refs: loopRef, staticData: { rateLimitedUntil: Date.now() + 1000 } }))[0].skipped === true, "03: skipped query is recorded without an X call");

const logSrc = codeOf(w3m, "Build monitor log + alerts");
const monStats = { rate_limited: false, rate_limit_reset: null, x_calls: 2, posts_read: 20, users_read: 0, searches: 2, failed_searches: 0, fresh: 5, clusters: 2 };
const disc2 = [{ json: { _cluster: { key: "mon-new", urgency: "critical", summary: "S1", size: 3, lead: "https://x.com/i/status/1", region: "west-africa", country: "NG" } } }, { json: { _cluster: { key: "mon-open", urgency: "high", summary: "S2", size: 2, lead: "https://x.com/i/status/2", region: null, country: null } } }];
const alertEnv = { ...n8nEnv, TG_ALERT_WEBHOOK_URL: "https://hooks.example.org/x", TG_ALERT_TELEGRAM_CHAT_ID: "-1001234" };
const stA = {};
const runLog = (staticData) => runCodeNode(logSrc, { env: alertEnv, staticData, refs: { "Dedupe, cluster & score": [{ stats: monStats }], "Build discovery callbacks": disc2.map((d) => d.json), "POST discovery callbacks": [{ body: { case_created: true, case_id: U(1), message: "Case opened" } }, { body: { case_created: false, case_id: U(2), message: "Cluster already open" } }] } });
const firstLog = await runLog(stA);
const chats = firstLog.filter((o) => o.kind === "chat");
check(chats.length === 1 && chats[0].text.includes("S1") && !chats.some((c) => c.text.includes("S2")), "03: alerts only for clusters Next.js actually opened (case_created)");
check(firstLog.some((o) => o.kind === "telegram" && o.chat_id === "-1001234"), "03: Telegram alert emitted when TG_ALERT_TELEGRAM_CHAT_ID is set");
check((await runLog(stA)).filter((o) => o.kind === "chat").length === 0, "03: the same cluster is never alerted twice");
const logEntryBody = JSON.parse(firstLog.find((o) => o.body).body);
check(logEntryBody.data.entries[0].x_api_cost_usd === 0.1 && logEntryBody.data.entries[0].x_api_calls === 2 && C.callbackEvent.safeParse(logEntryBody).success, "03: run log is contract-valid with the cost estimate (20 posts × $0.005)");
const limitedOut = await runCodeNode(logSrc, { env: alertEnv, staticData: {}, refs: { "Dedupe, cluster & score": [{ stats: { ...monStats, rate_limited: true, rate_limit_reset: "2026-12-31T12:00:00.000Z", x_calls: 1 } }] } });
const limitedLog = JSON.parse(limitedOut.find((o) => o.body).body).data.entries[0];
check(limitedLog.status === "skipped" && /cooling down until 2026-12-31T12:00:00.000Z/.test(limitedLog.error_message) && limitedOut.some((o) => o.kind === "chat" && /paused until/.test(o.text)), "03: rate-limited run logs the reset time and posts one non-urgent notice");
for (const f of ["02-hitl-publish-x-rebuttal.json", "03-scheduled-x-monitor-and-alerts.json", "04-error-handler.json"]) {
  const w = workflow(f);
  const routers = w.nodes.filter((n) => n.name.startsWith("Route outbound"));
  check(routers.every((r) => (w.connections[r.name]?.main?.[3] ?? []).some((t) => w.nodes.find((n) => n.name === t.node)?.type === "n8n-nodes-base.telegram")), `${f}: every alert router has a connected Telegram output (no silently dropped alerts)`);
}
const aliasOut = (await runCodeNode(codeOf(w3m, "Build x_posts lookup"), { input: [{ query: "q", posts: [{ x_post_id: "1867000000000000088" }] }], env: { N8N_CALLBACK_SECRET: "cb", REBUTTALX_CALLBACK_URL: "https://rebuttalx.example.org/api/webhooks/n8n/callback" } }))[0];
check(aliasOut.url === "https://rebuttalx.example.org/api/webhooks/n8n/lookup", "03: REBUTTALX_CALLBACK_URL accepted as an alias for TG_SITE_URL");

DB.reset({ x_posts: [], cases: [], audit_workflow_logs: [] });
out = await processCallback(env("x_monitor.discovered", { n8n_execution_id: "e", n8n_workflow: "tg247-monitor", cluster_key: "mon-xyz", suggested_category: "health-public-services", urgency: "high", claim_summary: "Sample claim summary text", posts: [snap], urgency_score: 77 }));
check(out.httpStatus === 200 && DB.tables.cases[0].urgency_score === 77 && out.details.case_created === true, "callback: monitor case stores urgency_score and reports case_created");
const rhSrc = readFileSync(join(ROOT, "src/lib/n8n/route-handler.ts"), "utf8");
check(/case_created: outcome\.details\.case_created === true/.test(rhSrc), "callback response exposes case_created for alert dedupe");

finish("verify:contracts");
