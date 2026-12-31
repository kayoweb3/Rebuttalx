# RebuttalX · Limitations, operations and release runbook

Last verified: 2026-12-31. Architecture and contracts: `CLAUDE.md`. n8n deployment: `n8n/README.md`.
Use **sample, non-sensitive test data** for every check below. Never test against real people's posts or private accounts.

---

## 1. Automated verification

| Command | Needs | What it proves |
|---|---|---|
| `npm run verify` | nothing | Lint, type check, and all offline contract checks below. Run it before every deploy. |
| `npm run verify:contracts` | nothing (offline) | **A.** Next.js → n8n payloads: intake, HITL decision/publish, escalation, feedback. Valid examples pass, and malformed ones are rejected, including the HITL rules (no publish block unless approved; null target only with the standalone fallback, which needs archive media). **B.** Browser → server schemas: MIME allowlist, path traversal, SHA-256 format, file caps, review-form fallback rules. **C.** HMAC in both directions, checked against the real n8n Verify and sign nodes: tampered body, forged or stale signature, separate secrets per direction. **D.** Workflow 02 quote-restricted/deleted mapping: X error classification, only the approved fallback (`none` / `reply` / `standalone_with_archive`), `failed_quote_restricted` callbacks. **E.** Workflow JSON portability. **F.** The real `callbacks.ts` against an in-memory DB: reserved statuses refused, no backwards moves, the HITL gate on publication, restricted → 6→5 plus a cloned pending draft, deleted → `is_deleted`, posted → `/tracker` fields. **G.** Dispatch retry policy: one retry only when n8n wasn't reached; timeouts and 5xx are never retried. **H.** Sign-in and sign-up pass the Turnstile token to Supabase Auth and handle `captcha_failed`. **I.** Orphan cleanup: migration 006 path patterns and the 6 h floor, dry run vs delete, batching, failure logging, cron route auth. **J.** Submitter emails: escaping, unsubscribe tokens, dedupe, opt-out, retry and permanent failure, one-email-under-concurrency, prefetch-safe unsubscribe. **K.** Pan-African scope: the 55 countries, regions and timezones; `resolveGeo`; schemas; language fill without override; draft language and gloss stored; monitor scope; workflow 01 detection, same-language prompt and regional fact ranking; workflow 03 tags, region round-robin, cross-border merge and stable keys. **L.** Submitter review: migration 009 boundaries (owner-only, writes only submitter columns, no staff columns exposed); the route's error mapping and audit row; staff alert only to the submitter-review webhook, never the publish URL; review requested only for website cases. **M.** Workflow 03 guardrails: inactive import, sticky note, no dangling connections or hardcoded tokens; the interval gate and its clamp; cooldown; the 512-character limit; `max_results` clamp; no billed user expansion by default; the 429 and remaining-0 cooldown; alerts only on `case_created` and never twice; Telegram wired on every router; site-URL aliases. |
| `npm run verify:http -- [url] [--write]` | a running site (`npm run dev`, `npm start` or a deployed URL); `.env.local` for signed checks | Webhooks reject unsigned, forged, stale and tampered requests (401) and invalid payloads (422). Signed-out users get 401 from APIs and are redirected from `/review`, `/admin` and the forms. `/`, `/tracker` and `/pricing` stay public. With `--write`: replaying the same `event_id` returns `duplicate`, which writes one harmless audit row. With `VERIFY_USER_COOKIE` (a signed-in non-staff test user): 403 on the reports API and `?error=forbidden` on staff pages. |
| `npm run build && npm run verify:bundle` | a build; `.env.local` | No server secret **value** (Supabase secret, both HMAC secrets, Turnstile, Lemon Squeezy, OpenAI, X) and no secret-shaped string appears in `.next/static`, the code shipped to browsers. Server-only modules aren't bundled for the client. |

**Windows note:** stopping `npm start` from a tool or task runner can leave the `next start` child process holding port 3000. A later run then tests that old server. Check with `netstat -ano | findstr :3000` before testing.

To get `VERIFY_USER_COOKIE`: sign in as a test user in a browser, open DevTools → Network, select any request, and copy its `Cookie` request header. Never use an admin's cookie, and never commit it.

Results on 2026-12-31: `verify:contracts` 248/248, `verify:http` 26/26 (local production build, signed checks and `--write` replay on; billing-webhook and cookie checks skipped), `verify:bundle` 12/12, `next build` clean.

---

## 2. Release checklist

1. **Supabase:** apply migrations in order in the SQL editor: `001` → `002` → `003` → `004_subscriptions` → `005_rate_limits` → `006_orphan_uploads` → `007_notifications` → `008_pan_african_scope` → `009_submitter_review`. Then promote the first admin: `update public.profiles set role='admin' where id='<uuid>';`.
2. **Vercel env:** everything in `.env.example`, including `CRON_SECRET`, plus `RESEND_API_KEY` / `EMAIL_FROM` once your sending domain is verified in Resend (SPF/DKIM). Vercel Cron reads both daily jobs from `vercel.json`; confirm it under Project → Settings → Cron Jobs after deploying. Generate production secrets in your own terminal, never in a chat, with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. `N8N_OUTBOUND_SECRET` and `N8N_CALLBACK_SECRET` must be different values.
3. **n8n on Railway:** after deploying a version that changes workflows (S6 did), **re-import 01 and 03**. Follow `n8n/README.md` §2–4: proxy variables, Postgres, `N8N_ENCRYPTION_KEY`, `NODE_FUNCTION_ALLOW_BUILTIN=crypto`, credentials, import 01–04, set 04 as the error workflow, activate 01–03, copy the production webhook URLs into Vercel.
4. **Turnstile:** create one widget for the production domain and set both keys in Vercel. Deploy, then confirm the widget appears on `/login` and `/signup`. **Only then** enable Supabase → Authentication → Bot and Abuse Protection → CAPTCHA (Turnstile, same secret key). Enabling it before the widget is live locks every user out. **Lemon Squeezy:** variants and webhook (`CLAUDE.md` §4a).
5. **Verify:**
   - Run `npm run verify` locally.
   - After deploying, run `npm run verify:http -- https://<site>` and `npm run verify:bundle` on the build you shipped.
   - Run `node --env-file=.env.local n8n/scripts/send-test-callback.mjs https://<site>`.
   - Run the smoke-test matrix (§4).
6. **Redeploy test:** redeploy the n8n service once. Workflows, credentials and the active toggles must survive.

---

## 3. Limitations and mitigations

### 3.1 Supabase free tier, storage and signed URLs

Limits change, so check the Supabase pricing page before launch. At the time of writing: 500 MB database, 1 GB Storage, 5 GB egress, a 50 MB file cap, and **projects pause after a week without activity**.

| Limitation | Mitigation in place | Operator action |
|---|---|---|
| 1 GB Storage fills with videos | 50 MB per file (bucket `file_size_limit`, the `media_assets.size_bytes` check and a server re-check from Storage metadata); videos ≤ 180 s; plan quotas (Free: no video) | Watch the *Media Archive & Storage* report. Move to Supabase Pro before ~80 % usage. |
| DB size | Only metadata in Postgres; binaries never stored there | Prune `audit_workflow_logs` and `rate_limit_counters` (self-pruning) if the DB grows. |
| Project pauses when idle | – | A paused project means the whole site fails. Keep traffic or a scheduled ping, or use the paid tier for production. |
| Uploads bypass Next.js | The browser uploads straight to private Storage (Vercel's ~4.5 MB body limit never applies). The server re-checks size and MIME from Storage, not the client. | – |
| **Video duration is checked only in the browser** | Size and MIME are enforced server-side; n8n analyses at most one video ≤ 25 MB | A modified client could store a long video under 50 MB. Reviewers see the real file. |
| **SHA-256 is browser-computed** | Format-checked only; nothing re-hashes the object | Treat it as a dedupe hint, not proof of integrity. Skipping re-analysis by SHA-256 is **not implemented**. |
| Orphan uploads | Turnstile and validation run before upload. A daily cleanup (03:30 UTC) deletes unreferenced app uploads older than 24 h, at most 500 per bucket per run (`CLAUDE.md` §4c). | Check the **Storage hygiene** card on `/admin`. Between runs, orphans still use quota for up to about a day. |
| Signed URLs | n8n and the public get **short-lived signed URLs** only (`SIGNED_URL_TTL_SECONDS`, default 1 h); buckets stay private; public media only when `media_is_public()` is true | If n8n runs later than the TTL (a long queue), the media fetch fails. Re-send from triage (§5.2) to get fresh URLs. |

### 3.2 n8n on Railway

| Limitation | Mitigation | Operator action |
|---|---|---|
| TLS terminates at Railway's proxy | `WEBHOOK_URL`, `N8N_PROTOCOL=https`, `N8N_PROXY_HOPS=1`, `N8N_HOST`, `N8N_EDITOR_BASE_URL` | If the editor shows `http://localhost:5678` URLs, these are missing. |
| **Ephemeral container disk** | Workflows use no disk, shell or FFmpeg; Postgres plus a fixed `N8N_ENCRYPTION_KEY` persist state; binary data stays in memory mode | Without Postgres, a redeploy loses credentials and the monitor's `since_id` (re-reads cost X credits). |
| Memory and video size | ≤ 1 video per case, ≤ `TG_MAX_VIDEO_BYTES` (default and maximum 25 MB, OpenAI's limit); `EXECUTIONS_DATA_SAVE_ON_SUCCESS=none`; `N8N_CONCURRENCY_PRODUCTION_LIMIT=5` | On 512 MB services, set `TG_MAX_VIDEO_BYTES≈10485760`. OOM restarts show up as failed executions in workflow 04 alerts. |
| Timeouts and workers | Webhooks answer 202 first; `EXECUTIONS_TIMEOUT=600`; a single main process (no queue mode) | For sustained load, use n8n queue mode (Redis plus workers) or raise memory. Lower `MAX_IMG` if 01 hits the timeout. |
| Next.js → n8n delivery | 8 s timeout; **one retry** only when n8n was provably not reached (connection error, 502/504); every attempt is logged as `n8n.*.dispatch` | n8n does **not** dedupe `event_id`, so timeouts aren't retried automatically. Use **Re-send to n8n** in `/admin/triage` (§5.2). |
| `$env` exposure | Settings are read through `cfg()` | With `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, every editor can read all service variables. Keep n8n editor access to admins, or use baked config (`n8n/README.md` Option B). |

### 3.3 X API (pay-per-use)

Prices and rate limits change; check the X Developer Console for current credit costs and per-endpoint limits.

| Limitation | Mitigation |
|---|---|
| Every read and write costs credits | Daily caps `X_MAX_READS_PER_DAY` / `X_MAX_POSTS_PER_DAY` are checked via `/api/webhooks/n8n/budget` before every X batch. A user-supplied post URL means no lookup. Capture IDs are looked up in one batched call. The monitor runs every 6 h with ≤ 3 searches × 25 results, deduped against stored `x_posts` (`/lookup`, no credits) and its own memory. Every call is logged with an estimated cost (*X Quote-Post Publication & Outreach* report). |
| Rate limits (429) | Publishing is **not** retried automatically. It's logged with `x-rate-limit-reset`, the draft stays *Queued*, and staff re-run the n8n execution after the reset. |
| Media | Only images ≤ 5 MB, ≤ 4 per post, via the one-shot upload; videos are never uploaded to X. X allows no media on a quote post, so media go on the first thread reply. |
| **Quote restricted / target deleted** | Workflow 02 uses **only** the reviewer-approved `fallback_mode`. `reply` (skipped if the target is deleted) or `standalone_with_archive` (posts with the archived capture; skipped if the archive upload failed). With `none`, or when the fallback fails: `failed_quote_restricted` → Next.js flags `x_posts.is_quote_restricted` / `is_deleted`, moves the case 6 → 5 and clones the draft as a new *Pending Review* version. The contract rejects a null target unless the fallback is standalone with archive media. Verified by `verify:contracts` §D and §F. |
| Deleted posts | The text of a deleted post is never republished; only the archived capture, through an approved fallback. |

### 3.4 OpenAI accuracy and the mandatory HITL gate

- **Vision/OCR** can misread handles, numbers, dates and non-Latin scripts, and can be fooled by edited screenshots. `manipulation_flags` are heuristics, not forensics.
- **Transcription** degrades with music, crosstalk and accents. Videos over the cap are skipped, and there is no frame-by-frame analysis (`frame_notes` is empty).
- **Fact-check and drafting** can over-state confidence or cite the wrong source. It only sees **verified** Fact Bank entries plus the submitter's sources.
- Prompts treat all case material as untrusted data. No submitter identity is sent, and drafts rebut claims, never people, with no @mentions.
- **Nothing reaches X without a human.** The HITL gate is enforced in three places:
  1. The DB trigger `rebuttal_drafts_hitl_gate` refuses `publication_status` unless the draft is approved.
  2. The Next.js `rebuttal.decision` contract carries `publish` only for approved decisions, and `decideDraft()` is the only approval path.
  3. Workflow 02's *HITL gate* node re-checks before any X call.

  `verify:contracts` §A, §D and §F cover layers 2 and 3. Layer 1 is covered by the database trigger itself, which smoke test 4 confirms end to end.
- Reviewers must open the original capture and sources, not just the AI summary. A low `confidence` or `evidence_gap = true` means *Needs More Evidence*.

### 3.5 Pan-African operations

**Regional source verification**
- **Prefer local primary sources.** Use sources from the case's own country: national statistics offices, health ministries and public-health institutes, electoral commissions, central banks, official gazettes, police or army press offices. Then regional bodies (Africa CDC, AU, ECOWAS, EAC, SADC, IGAD, ECCAS, AMU). Then continental or international ones.
- **Fact Bank scope:** give every entry its `region` / `country_code`. Unscoped facts rank below country and regional matches.
- **Official ≠ true.** In contested or conflict settings, government statements can themselves be disputed. Mark such facts `needs_review` until a second independent source exists, and say who said what in the rebuttal.
- **Dates and numbers:** check the local calendar and format. Hijri and Ethiopian calendars, and comma vs point decimals, appear in screenshots.
- **Language review:** AI translation and drafting are weakest in Hausa, Yoruba, Igbo, Amharic and Zulu, and in code-switched posts (e.g. Sheng, Nouchi, Pidgin, Darija), as well as idioms and satire. Route these to reviewers who read the language, and treat the English gloss as a guide, not a guarantee. Detection may label mixed-language posts `other`; set the language manually in that case.

**Cross-border privacy and consent**
- **Same minimum-PII design everywhere:** contact details stay in `profiles` / `escalations` / `feedback` / `inquiries`, and n8n, OpenAI and X never receive them. Assess against local law before launch in each country, for example Nigeria (NDPA), Kenya (DPA 2019), South Africa (POPIA), Ghana, Senegal and Morocco data-protection laws, and the AU Malabo Convention where ratified. Some require registration with the data-protection authority or a local representative.
- **Cross-border transfers:** data is processed by Supabase, Vercel, Railway, OpenAI, Resend and Lemon Squeezy outside most African countries. Disclose this in the privacy notice and keep the data inventory current.
- **Captures of private individuals:** blur or crop them before publishing, and never publish the identity of someone who isn't a public figure. Rebut the claim, not the person.
- **Escalations about unrest** can expose reporters to retaliation. Keep reporter identity in `/admin` only, never in public rebuttals, and use `location_label` for districts, not exact addresses.
- **Election and blackout periods:** some countries restrict publication about elections or security operations. Check the local rules before quote-posting in those windows.

**Multi-timezone reporting**
- **Reports use UTC periods.** Every report notes this. Africa spans UTC−1 (Cabo Verde) to UTC+4 (Mauritius, Seychelles), so a "day" in a report can split a local evening across two rows.
- **Timezone per case:** each case stores its country's IANA `timezone`, and the approval packet shows it. Use it when reading time-sensitive claims ("tonight", "from Monday"). For a multi-zone country (DR Congo), the capital's zone is stored.
- **Reviewer rotas:** schedule cover for the regions you monitor. Peak posting hours differ by about 5 hours between Dakar and Port Louis.
- **Daily jobs:** the X budget day, the cron jobs (03:30 and 04:00 UTC) and the 6-hourly monitor all run on UTC.

### 3.6 Application-level limits

- **Bot protection:** Turnstile plus per-user/per-IP burst limits on all four submission types. Sign-up and sign-in use Supabase Auth's CAPTCHA (same Turnstile widget) plus Supabase's own auth rate limits (`CLAUDE.md` §4b).
- **Billing:** only the signed Lemon Squeezy webhook changes a plan; quotas are atomic and server-side (`CLAUDE.md` §4a). The submission quota fails closed if its check errors; escalations fail open.
- **Submitter emails** (`CLAUDE.md` §4d): received, published, rejected and needs-more-evidence, only for opted-in submitters.
  - Sending is after-response plus a daily retry, so an email can arrive up to about a day late if the first attempt failed. After 72 h or 3 attempts it's dropped.
  - Bounces and spam complaints aren't processed yet. Watch the Resend dashboard, and turn off `notify_opt_in` for addresses that hard-bounce.
  - Staff alerts still go through n8n (chat, plus email for urgent ones).
- **No PII to n8n, OpenAI or X:** contracts carry `profile_id` only. `verify:contracts` asserts the escalation contract has no contact fields.

---

## 4. End-to-end smoke-test matrix

Run on staging or production with a dedicated test X account target, sample content and a reviewer account. "Audit" means `audit_workflow_logs`, visible in `/admin` → overview failures, or the Supabase table editor.

| # | Path | Steps | Expected result | Check |
|---|---|---|---|---|
| 1 | **Trigger → analysis → awaiting approval** (+ "received" email if opted in) | As a normal user, `/submit` one screenshot (and on Pro, one short video) of a sample false post, plus a counterproof and one source link. Pass Turnstile. | 201 with a `TG-…` ref. The case moves *New → Media & Claim Analyzed → Target Resolved → Fact-Checking → Awaiting Human Approval* within a few minutes. A draft v1 appears in `/review`. | n8n → Executions: 01 succeeded. Audit: `case.intake.created`, `n8n.intake.dispatch` success, `n8n.callback.*` receipts. `/account` usage meter +1. |
| 1b | **Submitter check (advisory)** | After row 1, the submitter opens `/account` and sees "Check your case before review" with the extracted claim, the text read from the capture, the target post link and the draft. They choose **Request changes** with a note. | `/review` shows "Submitter requested changes" in the queue and the note in the packet. The reviewer can still approve or reject: the submitter can't block or approve. Answering again after a staff decision gives 409. | Audit: `case.submitter_review.changes_requested`. Optional staff alert from n8n 03. No `rebuttal.decision` dispatch. |
| 2 | **Edit & Approve → quote post → tracker** | Reviewer opens the case in `/review`, edits the text, confirms the target, fallback `none`, **Edit & Approve**. | Draft v2 *Edited & Approved*; case *Approved for Quote-Post*, then *Quote-Post Rebuttal Published*. The X post quotes the target. | n8n 02 succeeded. Audit: `n8n.callback.publication.updated`, `x.publish` with `x_api_calls`. `/tracker` shows the case with the published X post link. |
| 3 | **Quote-restricted / deleted target** | Use a target that forbids quoting, or delete the test target after step 1. Approve once with fallback `none`, then again on the cloned draft with `reply` or `standalone_with_archive` (pick the archived capture). | First run: *Failed / Quote Restricted*, case back to *Awaiting Human Approval*, new draft v+1 *Pending Review*, `x_posts.is_quote_restricted` or `is_deleted` set. Second run: published via the chosen fallback; `fallback_used` recorded. | Audit `publication.updated` details: `target_flag`, `returned_to_review`, `fallback_used`. No post was improvised with `none`. |
| 4 | **Reject / Needs More Evidence** | On a fresh case, **Reject** with notes; on another, **Needs More Evidence**. | Reject → *Rejected / No Rebuttal*. Needs More Evidence → back to *Fact-Checking in Progress*. **Zero X calls.** | n8n 02 executions end at *HITL gate* / *Log non-publishing decision*. No `POST /2/tweets` in audit for those cases. Budget usage unchanged. |
| 5 | **Escalation, feedback, reports** | Submit an `/escalate` (priority *critical*), then `/feedback` (*correction request*), then a `/contact` enquiry. In `/admin/reports`, open all six reports and export each as CSV and JSON. | Each submission is acknowledged. The staff chat alert (and email for urgent) arrives from n8n 03. Items appear in `/admin/triage`. Every report renders and exports without error. | Audit: `escalation.created`, `n8n.escalation.dispatch`, `feedback` dispatch. Reports: Daily Rebuttal & Trend, Weekly Narrative & Category, Media Archive & Storage, HITL Approval & Turnaround, X Quote-Post Publication & Outreach, Public Feedback & Escalation. |

Negative checks to add to the same session:
- An 11th feedback within an hour is refused (rate limit).
- Pan-African checks:
  - Submit one case in French with country `SN` and confirm that `/tracker?region=west-africa&language=fr` lists it.
  - Submit one case with language unset and a Hausa capture, then confirm the case language becomes `ha` after analysis and the draft is in Hausa with an English gloss in `/review`.
  - The region and language breakdowns appear in `/admin` and the Daily and Weekly reports.
- With email configured: the test submitter gets "received" (row 1), "live" with the X link (row 2), and "no rebuttal" / "more evidence needed" (row 4). The unsubscribe link turns `notify_opt_in` off, and the next email shows `skipped: opted_out`.
- With Supabase Auth CAPTCHA on, signing in without solving the widget is refused, and signing in after solving it works.
- Submitting without completing Turnstile is refused.
- A Free user's video upload is blocked.
- `/review` as a normal user redirects to `/account?error=forbidden`.

---

## 5. Operations playbook

### 5.1 Where to look
- **n8n:** Executions, filtered by workflow. Failures also reach staff through workflow 04 (chat, plus email for urgent).
- **App:** `/admin` overview (recent failures), `/admin/triage` (stuck cases), `/admin/billing` (billing events), `audit_workflow_logs` (everything, by `case_id`).

### 5.2 Common incidents

| Symptom | Likely cause | Fix |
|---|---|---|
| Case stuck at **New / Triggered** | n8n down or unreachable, or the URL/secret is wrong (audit `n8n.intake.dispatch` failed or skipped) | Fix n8n (`curl -i -X POST https://<railway-domain>/webhook/tg247/feedback -d '{}'` should give 401). Then `/admin/triage` → **Re-send to n8n**, offered after 2 minutes. |
| Case stuck at **Approved** and never queued | The decision dispatch failed (audit `n8n.decision.dispatch`) | `/admin/triage` → **Re-send to n8n**: only while the draft has no publication status, and ≥ 10 minutes after approval, so it can't double-publish. |
| Draft **Queued** for long | X 429, X budget exhausted, or an expired OAuth token | Check the n8n 02 execution and the staff alert. After the reset or a fixed credential, re-run the failed execution in n8n. |
| Every n8n webhook returns 5xx mentioning `crypto` | `NODE_FUNCTION_ALLOW_BUILTIN` is missing | Set it to `crypto` on Railway and redeploy. |
| Callbacks return 401 | The secrets differ between Vercel and n8n, or a clock skew > 300 s | Re-set both sides to the same values; check the server clock (NTP). |
| Credentials broken after redeploy | `N8N_ENCRYPTION_KEY` changed or there's no persistent DB | Restore the original key. Otherwise re-create the credentials. |
| Site errors everywhere | Supabase project paused or over quota | Restore the project in the Supabase dashboard; upgrade the plan. |
| "Verification check unavailable" | Cloudflare Turnstile outage | Triggers, feedback and contact pause (fail closed); escalations still go through. To lift the CAPTCHA temporarily, unset `TURNSTILE_SECRET_KEY` and redeploy, then restore it afterwards. |
| **Nobody can sign in or sign up** ("Please complete the verification check" every time) | Supabase Auth CAPTCHA is on but the app has no `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, the secret in Supabase doesn't match the widget, or the domain isn't listed on the widget | Fastest fix: turn off CAPTCHA in Supabase → Authentication → Bot and Abuse Protection. Then fix the keys or domain and turn it back on. |
| Submitters say they get **no emails** | `RESEND_API_KEY`/`EMAIL_FROM` unset (rows `skipped: email_not_configured`), unverified domain (Resend 403 → `failed`), the user opted out, or migration 007 is missing | Check `notifications` for the case: `status`, `skip_reason`, `last_error`. Fix the config; retryable failures go out with the next daily cron. |
| Storage keeps growing; **Storage hygiene** shows many orphans | Cron not running (`CRON_SECRET` unset, cron disabled on the Vercel project) or migration 006 missing | Check Vercel → Cron Jobs and the latest `storage.orphans.cleaned` audit row. Run **Delete now** on `/admin`, or call `curl -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/cron/orphan-uploads?dry_run=1`. |
| Submissions all refused with 500 "plan allowance" | Migration 004 is missing (quota function) | Apply `004_subscriptions.sql`. |

### 5.3 Secret rotation
- **HMAC secrets:** set the new value in n8n (Railway variable or baked config) **and** in Vercel within a short window. Callbacks sent during the gap fail with 401, and n8n retries callbacks 3×.
- **Supabase secret key:** rotate it in Supabase, update Vercel, and redeploy. Hashed-IP rate-limit buckets reset as a side effect.
- **Lemon Squeezy webhook secret:** update it in both places; Lemon Squeezy retries failed deliveries.
