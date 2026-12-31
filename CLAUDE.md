# RebuttalX — Project Guide for Claude

@AGENTS.md

RebuttalX is a **pan-African** false-narrative rebuttal and public-defense platform. Signed-in users submit a
capture (screenshot / image / video) of a false X post plus a counterproof fact. n8n + OpenAI
analyze the media, resolve the target X post, fact-check against the Verified Fact Bank and draft a
rebuttal. A human reviewer approves it in `/review`, and n8n publishes it as an **X quote post**.
Full product spec: `docs/TRUTHGUARD247 - Full-Service False Narrative Rebuttal Platform.pdf`.

**Naming (RebuttalX, formerly TRUTHGUARD247).** The product is **RebuttalX** in all copy, metadata, emails, alerts, docs and n8n display names. Technical identifiers from the old name are kept on purpose; renaming them would break deployed integrations or applied data:

| Kept identifier | Why |
|---|---|
| Supabase tables, enums and buckets `evidence-media` / `fact-bank-assets`; migration files `001_truthguard247_init.sql`…`009` | Applied migrations are never edited, and buckets hold existing files. RebuttalX uses them as-is. |
| Case refs `TG-YYMMDD-#####` (DB default from migration 001) | Already printed in emails, tracker links and X posts |
| Webhook paths `…/webhook/tg247/*` and env vars `N8N_WEBHOOK_*_URL` | Configured in Vercel and n8n; changing them breaks the link between Next.js and n8n |
| Headers `X-TG-Timestamp` / `X-TG-Signature`; n8n settings `TG_SITE_URL`, `TG_ALERT_*`, `TG_MAX_VIDEO_BYTES` | HMAC protocol and existing Railway variables |
| `n8n_workflow` log IDs `tg247-intake` / `-publish` / `-monitor` / `-error-handler` | Keeps audit-log and report continuity |
| Email idempotency key `tg247-notification-<id>`; unsubscribe token purpose `tg247:unsubscribe:v1` | Changing them would allow duplicate sends during a deploy and invalidate unsubscribe links already sent |
| `docs/TRUTHGUARD247 - Full-Service False Narrative Rebuttal Platform.pdf` | The original product spec, kept as a historical document |
**Limitations, smoke-test matrix and operations runbook:** `docs/LIMITATIONS_AND_RUNBOOK.md` (read it before a release or when debugging production).

---

## 1. Architecture

```
Browser ──► Next.js 16 (App Router, Vercel) ──► Supabase (Postgres + Auth + Storage)
               │   ▲                                   ▲
   signed JSON │   │ signed JSON callbacks             │ (no direct n8n DB access)
               ▼   │                                   │
              n8n workflows ── OpenAI (vision/OCR, transcription, fact-check, drafting)
                   └──────── X API v2 (lookup, media upload, quote-post publish)
```

| Layer | Choice | Notes |
|---|---|---|
| Frontend / API | Next.js 16 App Router + TypeScript + Tailwind v4 | `src/` layout, alias `@/*` |
| Session refresh | `src/proxy.ts` → `src/lib/supabase/middleware.ts` | Next 16 renamed `middleware.ts` → `proxy.ts` |
| DB | Supabase Postgres, RLS on every table | `supabase/migrations/*.sql` |
| Files | Supabase Storage (`evidence-media`, `fact-bank-assets`), both **private** | Never store binaries in Postgres |
| Auth | Supabase Auth via `@supabase/ssr`; roles in `profiles.role` | `user` / `reviewer` / `admin` |
| Automation | **n8n self-hosted on Railway** (`https://<railway-domain>`) with Railway Postgres: webhooks in, signed callbacks out | OpenAI + X keys live in n8n **Credentials** (encrypted with `N8N_ENCRYPTION_KEY`); settings and the two HMAC secrets are Railway service variables read via `$env`. See `n8n/README.md` |
| Validation | zod v4 | contracts in `src/lib/n8n/contracts.ts` |

### Key files
- `src/lib/supabase/client.ts`: browser client (publishable key, RLS).
- `src/lib/supabase/server.ts`: server client bound to the request's cookies (RLS).
- `src/lib/supabase/admin.ts`: **secret-key client that bypasses RLS**. Server only, used after authorization.
- `src/lib/supabase/middleware.ts`: `updateSession()`. Refreshes the session and guards `/submit`, `/escalate`, `/feedback`, `/account`, `/review`, `/admin` (redirects to `/login?next=<path+query>`).
- `src/lib/supabase/public.ts`: cookie-less **anon** client for public pages (home, tracker), so they show exactly what RLS exposes publicly.
- `src/lib/auth.ts`: `getAuthContext()`, `requireRole()`, `hasRole()`.
- `src/lib/env.ts`: typed env access (`publicEnv`, `serverEnv()`).
- `src/lib/constants/{categories,statuses}.ts`: canonical slugs → labels and allowed status transitions.
- `src/lib/constants/geo.ts`: pan-African reference data (§2a). `AFRICAN_REGIONS`, `AFRICAN_COUNTRIES` (55 AU states with region and timezone), `CONTENT_LANGUAGES`, and `resolveGeo()`, the only way geo fields are written. UI: `src/components/geo-fields.tsx`.
- `src/lib/n8n/contracts.ts`: zod schemas for every webhook payload (**source of truth**).
- `src/lib/n8n/signature.ts`: HMAC sign/verify helpers.
- `src/lib/validation/schemas.ts`: zod schemas for every form and `POST /api/rebuttals/trigger` (shared client + server), `safeNextPath()`.
- `src/lib/media/client-upload.ts` (browser: validate → SHA-256 → direct Storage upload) and `src/lib/media/server.ts` (re-verify uploads via Storage `info()`, build signed n8n media refs).
- `src/lib/n8n/dispatch.ts`: validate + sign + POST to n8n; returns `sent | skipped | failed`, never throws. 8 s timeout. One retry only when n8n was provably not reached (connection error, 502/504); timeouts are never retried because n8n doesn't dedupe `event_id`.
- `src/lib/n8n/outbound.ts`: `sendCaseIntake()` / `sendDecision()`, the only builders for `case.intake` and `rebuttal.decision`. Used by the trigger route, `decideDraft()` and the staff **Re-send to n8n** action (`resendToN8n` in `src/app/admin/triage/actions.ts`, guarded by status, age and an unset `publication_status`).
- `scripts/verify/`: `npm run verify` (lint + types + offline contracts), `verify:contracts`, `verify:http`, `verify:bundle`. See the runbook §1.
- `src/lib/n8n/receive.ts` (verify HMAC on the raw body → zod → `event_id` dedupe), `src/lib/n8n/callbacks.ts` (per-event handlers with guarded status writes, plus the receipt row), `src/lib/n8n/route-handler.ts`.
- `n8n/`: importable workflows `01`–`04`, where 04 is the error handler (`workflows/*.json`, **generated** by `node n8n/scripts/build-workflows.mjs`), setup guide `n8n/README.md`, and `scripts/send-test-callback.mjs` for checking the secret end to end.
- `src/lib/audit.ts`: `writeAuditLog()` (admin client, never throws).
- `src/lib/cases/public.ts`: tracker/home queries (public columns only, signed preview URLs, current assessment, quoted post).
- `src/lib/auth.ts` staff guards: `requireStaffPage(next, min)` for pages (redirects to `/login?next=` or `/account?error=forbidden`) and `authorizeStaff(min)` for actions and API routes (returns `{ok:false,status:401|403}`, so routes answer with JSON).
- `src/lib/time.ts`: `requestNow()` awaits `connection()` and then returns `new Date()`. Use it for any clock read in Server Components or route handlers. Never call `Date.now()` there directly.
- `src/lib/review/{queries,schemas}.ts`: HITL queue and approval packet queries; the decision zod schema.
- `src/app/review/actions.ts`: `decideDraft()`, the only code path that approves drafts. It runs state-guarded writes, versions edits, writes the audit log, then dispatches `rebuttal.decision`.
- `src/lib/reports/{types,compute}.ts`: the six reports, computed live with the staff RLS client, plus `reportToCsv`. Served by `/admin/reports` and `GET /api/admin/reports/{type}?from&to&format=csv|json`.
- `src/lib/admin/schemas.ts`: zod schemas for the Fact Bank, triage and role forms.
- `src/lib/billing/`: subscriptions. `plans.ts` (`PLANS`, the single source of limits and display prices; client-safe), `entitlements.ts` (`getUserEntitlements`, `effectiveTier`, `checkAndIncrementQuota`, `releaseQuota`), `providers/` (adapter interface; Lemon Squeezy live, Stripe registered but disabled), `lemonsqueezy-webhook.ts`, `schemas.ts`. Routes: `/pricing`, `POST /api/billing/{checkout,manage,webhook}`, `/admin/billing`.
- `src/lib/security/`: submission bot protection. `guard.ts` (`guardSubmission`: CAPTCHA then burst limit), `turnstile.ts` (server verify), `rate-limit.ts` (`checkRateLimit`, `clientIp`), `limits.ts` (`SUBMISSION_LIMITS`). Client widget: `src/components/turnstile.tsx`.
- `src/lib/storage/orphans.ts`: `cleanupOrphanUploads()` (dry run or delete) for unreferenced uploads. Served by `GET /api/cron/orphan-uploads` (Vercel Cron, `CRON_SECRET`; schedule in `vercel.json`) and the admin-only **Storage hygiene** card on `/admin`.
- `src/lib/notifications/`: submitter emails. `outbox.ts` (`queueSubmitterEmail`, `deliverNotification`, `retryNotifications`), `templates.ts`, `provider.ts` (Resend), `unsubscribe.ts` (signed one-click tokens). Routes: `GET|POST /api/notifications/unsubscribe`, `GET /api/cron/notifications`.
- `src/lib/cases/submitter-review.ts` and `src/app/api/cases/[id]/submitter-review/route.ts`: the advisory submitter check (§3, Two-tier review). UI: the "Check your case" card on `/account` (`src/app/account/submitter-review-form.tsx`).
- `src/types/database.ts`: DB types. Hand-written for now; regenerate with `npx supabase gen types typescript --project-id $SUPABASE_PROJECT_REF`.

### Auth rules (non-negotiable)
- Server-side auth checks use `supabase.auth.getUser()`. **Never `getSession()`.**
- **Every submission requires login.** Cases, escalations, feedback, enquiries and evidence uploads all need a signed-in user. There is no anonymous intake. (`/contact` is public, but its form asks you to sign in.)
- Public (anon) users can only **read** published or verified content.
- Roles are changed only by admins or the service role. The `profiles_protect_role` trigger enforces this. Signup always creates `role = 'user'`, and role is never read from user metadata.
- Bootstrap the first admin by running `update public.profiles set role='admin' where id='<uuid>';` in the SQL editor.
- Use `createAdminClient()` only after authorizing the caller. Allowed uses: an HMAC-verified n8n callback, a passed `requireRole(...)` check, creating a signed URL for media the caller may see, writing `audit_workflow_logs` after `getUser()` succeeds, setting `cases.last_n8n_execution_id`, listing auth emails on `/admin/users` after the admin check, rolling back a just-created row of the caller's own when its media insert fails, calling `consume_quota`/`release_quota` or `rate_limit_hit` for the user returned by `getUser()`, applying a Lemon Squeezy webhook after its signature is verified, listing/deleting orphaned uploads from the `CRON_SECRET` route or after an admin check, queuing/sending submitter emails (reads the address from `auth.users` at send time) after the triggering action was authorized, and clearing `notify_opt_in` after an unsubscribe token's HMAC is verified.

---

## 2a. Pan-African scope (migration 008)

**Scope.** RebuttalX covers the whole African continent. The 6 category slugs (§2) are unchanged and apply everywhere.

**Metadata on `cases`, `escalations` and `fact_bank_items`.** All of it is optional, and an unspecified value never blocks a submission.

| Column | Values |
|---|---|
| `region` | enum `african_region`: the African Union's five regions `west-africa`, `east-africa`, `southern-africa`, `north-africa`, `central-africa`, plus `pan-african` for narratives spanning regions. NULL means unspecified. |
| `country_code` | ISO 3166-1 alpha-2 (DB checks the format). The UI offers the 55 AU member states. |
| `language_code` | enum `content_language`: `en`, `fr`, `ar`, `pt`, `sw`, `ha`, `yo`, `ig`, `am`, `zu`, `other`. |
| `location_label` | Free-text city or area, ≤ 120 characters. A place, **never a person's address**. Public on published cases. |
| `timezone` | IANA zone, derived from the country. |

- **Writes:** always go through `resolveGeo()`. A chosen country decides `region` and `timezone`, so stored combinations are always consistent.
- **Escalations:** keep their free-text `city` / `location_region`. Their `location_label` is the readable combination of the two.
- **Drafts:** `rebuttal_drafts` also gets `language_code` and `translation_note`. The translation note is an English gloss for reviewers, never published. A human edit keeps the language and clears the now-stale gloss.

**Multilingual drafting rules** (workflow 01 prompts; reviewers enforce them):
1. **Same language as the false post.** The submitter's language comes first. If unset, the language detected from the media is used; English is the last resort.
2. **English gloss for non-English drafts.** Any draft not in English carries an English translation for the reviewer. With no gloss, a reviewer who reads that language must check the wording; `/review` shows a warning.
3. **Facts don't cross borders automatically.** Fact Bank entries are ranked same country, then same region, then pan-African or unscoped. Drafts say so when they rely on a regional or continental source.
4. **Detection never overrides a choice.** Detected language fills only an unset `cases.language_code`. Country hints are logged, never applied.
5. **The usual rebuttal rules still hold.** Calm and factual, no @mentions, no identity, ethnicity or religion guesses. Character limits are unchanged (`X_POST_MAX_CHARS`).

**X credit and rate-limit scoping** (workflow 03):
- **Query tags:** `X_MONITOR_QUERIES` entries may carry `[region=…;country=…;lang=…]` tags.
- **`lang:` filter:** added only for languages X detects reliably (`en`, `fr`, `ar`, `pt`, `am`). Other languages rely on keywords.
- **Fair share:** queries are picked round-robin across regions within `X_MONITOR_MAX_QUERIES`, so one region can't consume the shared daily read budget.
- **Cross-border dedupe:** clusters whose canonical English claim matches are merged, and `cluster_key` is derived from that claim. The same narrative in different countries and languages becomes one case and is never re-opened.
- **Scope:** a merged cross-region cluster is `pan-african` with no country.
- **Not used:** `place_country:` (geotagged posts are rare, so it would drop most results).
- **Workflow 03 guardrails:**
  - **Interval gate:** the trigger ticks hourly, but real searches run at most every `X_MONITOR_INTERVAL_HOURS` (4–24, default 6).
  - **Result size:** `max_results` is 10–25 (default 10). Author expansion is off by default (user objects are billed about 2× a post), and queries over 512 characters are skipped.
  - **Rate limits:** a 429 or `x-rate-limit-remaining: 0` sets a cooldown until `x-rate-limit-reset`. There are no retries.
  - **Alerts:** only when the callback reports `case_created: true`, and once per cluster.
  - **Default queries:** the built-in pan-African set is opt-in (`X_MONITOR_USE_DEFAULT_QUERIES=true`).
  - **Publishing:** the workflow imports inactive. Use the checklist in `n8n/README.md` §4a.

## 2. Canonical categories

Use these exact slugs in the DB enum `narrative_category`, UI filters, n8n payloads and reports.

| Slug | Label |
|---|---|
| `public-safety-unrest` | Public Safety & Civil Unrest |
| `politics-governance` | Politics, Elections & Governance |
| `economy-cost-of-living` | Economy, Cost of Living & Subsidies |
| `health-public-services` | Health, Science & Public Alerts |
| `manipulated-media` | Manipulated & Out-of-Context Media |
| `viral-rumors-community` | Viral Rumors & Community Clashes |

## 3. Statuses (slug ↔ label)

Enum values are snake_case slugs. Display labels live only in `src/lib/constants/statuses.ts`.

### Case / workflow — `case_status`
| # | Slug | Label | Set by |
|---|---|---|---|
| 1 | `new_triggered` | New / Triggered | Next.js on intake |
| 2 | `media_claim_analyzed` | Media & Claim Analyzed | n8n `case.analysis_completed` |
| 3 | `target_resolved_pending_verification` | Target Post Resolved / Pending Verification | n8n `case.target_resolved` |
| 4 | `fact_checking_in_progress` | Fact-Checking in Progress | n8n `case.status_updated` |
| 5 | `awaiting_human_approval` | Awaiting Human Approval | n8n `case.assessment_ready` (with draft) |
| 6 | `approved_for_quote_post` | Approved for Quote-Post Publishing | Next.js on HITL approve |
| 7 | `quote_post_published` | Quote-Post Rebuttal Published | n8n `publication.updated` (posted) |
| 8 | `rejected_no_rebuttal` | Rejected / No Rebuttal Needed | Reviewer, or n8n when `draft = null` |

Transitions are listed in `CASE_STATUS_TRANSITIONS`. `needs_more_evidence` sends a case from 5 back to 4. A publish failure sends it from 6 back to 5.

### HITL — `hitl_status` (on `rebuttal_drafts`)
`pending_review` (Pending Review) · `approved` (Approved) · `edited_and_approved` (Edited & Approved) · `rejected` (Rejected) · `needs_more_evidence` (Needs More Evidence)

### Publication — `publication_status` (on `rebuttal_drafts`)
`queued` (Queued) · `uploading_media` (Uploading Media) · `posted_quote_post` (Posted (Quote Post)) · `partially_posted_thread` (Partially Posted (Thread)) · `failed_quote_restricted` (Failed / Quote Restricted)

### Two-tier review (migration 009)

| Tier | Who | What it can do | What it can never do |
|---|---|---|---|
| **1. Submitter check (advisory)** | The case owner (`cases.submitted_by`) | Confirm the extracted claim, target post and draft, or request changes with a note, on `/account` | Approve, reject, publish, change `cases.status`, `hitl_status` or `publication_status`, or call the HITL decision/publish webhook |
| **2. HITL approval (mandatory, final)** | `reviewer` / `admin` only, via `decideDraft()` in `/review` | Everything in §3: approve, edit, reject, needs-more-evidence, fallback | Be skipped: publishing always requires it, whatever the submitter did |

- **Flow:** when `case.assessment_ready` creates a draft for a website case, `cases.submitter_review_status` becomes `pending_submitter`, and an opted-in submitter gets a "please check your case" email.
  - The submitter answers via `POST /api/cases/[id]/submitter-review` with `{decision: confirmed|changes_requested, note}`. A note is required for `changes_requested`.
  - The route calls the DB function `submit_case_review()` with the user's own session. The database enforces ownership (`submitted_by = auth.uid()`), state (case `awaiting_human_approval` and latest draft `pending_review`) and the allowed decisions, and writes only `submitter_review_status`, `submitter_notes`, `submitter_reviewed_at` and `submitter_reviewed_draft_id`.
  - The submitter can change their answer until staff decide. A newer draft version marks the previous check as stale.
- **Never a gate:** reviewers decide with or without the submitter's answer, so an unresponsive submitter can't stall a case. `/review` shows the answer, the note and staleness as context.
- **Reads:** submitters read drafts only through `submitter_draft_preview()`: the latest draft's text, thread, language and translation, for their own case. `rebuttal_drafts` keeps staff-only RLS, because it holds reviewer IDs, n8n IDs and publish errors. Owners can now also read every `media_assets` row on their own case (`media_select_own_case`).
- **Side effects:** an `audit_workflow_logs` row (`case.submitter_review.<status>`), plus an optional staff alert (`case.submitter_reviewed` → `N8N_WEBHOOK_SUBMITTER_REVIEW_URL`, workflow 03) sent after the response. The HITL decision URL is never used. The route is rate-limited (10 per hour per user).

### HITL gate (enforced in 3 places)
1. **DB:** the `rebuttal_drafts_hitl_gate` trigger rejects any non-null `publication_status` unless `hitl_status ∈ {approved, edited_and_approved}`. A non-`none` `fallback_mode` requires `reviewer_id`.
2. **Next.js:** the `rebuttal.decision` payload carries a `publish` block only for approved decisions. The zod `refine` enforces this.
3. **n8n:** the publish branch re-checks `decision` before calling X.

**Edits create versions.** When a reviewer edits a draft, insert a new `rebuttal_drafts` row with `version + 1`, `parent_draft_id`, `author_kind='human'` and status `edited_and_approved`. Never overwrite the AI draft.

---

## 4. Data model (migrations `001_truthguard247_init.sql`, `002_inquiries.sql`, `003_case_assignment.sql`, `004_subscriptions.sql`, `005_rate_limits.sql`, `006_orphan_uploads.sql`, `007_notifications.sql`, `008_pan_african_scope.sql`, `009_submitter_review.sql`)

| Table | Purpose | Public (anon) read | Owner | Staff (reviewer/admin) |
|---|---|---|---|---|
| `profiles` | role, display name, notify opt-in | — | read/update own (not role) | read all; admin updates role |
| `cases` | rebuttal triggers + denormalized publish summary + advisory `submitter_review_*` (009) | `quote_post_published` or `public_visible` (not rejected) | insert (constrained) + read own | all |
| `x_posts` | target/discovered posts, replies | `rebuttal_published` | — | all |
| `media_assets` | file metadata, OCR/transcript, hashes | via `media_is_public()` | insert into own folder + read own | all |
| `fact_check_assessments` | versioned verdicts (`is_current`) | current, on public cases | current, own cases | all |
| `rebuttal_drafts` | versioned drafts + X publication record | **none** (public reads published IDs on `cases`) | — | all |
| `fact_bank_items` | Verified Fact Bank | `status='verified'` | — | insert/update; admin deletes |
| `escalations` | priority requests (**PII**) | — | insert + read own | all |
| `public_feedback` | corrections/feedback (**PII**) | — | insert + read own | all |
| `inquiries` | contact / partnership / case questions (**PII**, migration 002) | — | insert + read own | all |
| `audit_workflow_logs` | append-only n8n/X/HITL log, `event_id` idempotency | — | — | read; insert own actions |
| `subscriptions` | one current plan per profile (tier, status, provider ids, period) | — | read own | read all; **admin** insert/update (manual overrides) |
| `usage_counters` | per profile per UTC month (`period_ym`): submissions, video uploads, escalations | — | read own | read all; writes only via `consume_quota` (service role) |
| `billing_events` | provider webhook receipts; idempotency on `(provider, event_key)` | — | — | read |
| `notifications` | submitter email outbox: kind, status, dedupe key, attempts, **no email address** | — | read own | read all; writes service role only |
| `rate_limit_counters` | fixed-window submission counters per `(bucket, subject, window_start)` | — | — | — (service role only, via `rate_limit_hit`) |

Rules:
- **No PII on publicly readable tables.** Contact details live only in `profiles`, `escalations`, `public_feedback` and `inquiries`. `cases` has no contact columns: a case links to its submitter via `submitted_by`, and notifications use `profiles.notify_opt_in`.
- RLS helpers (`is_staff`, `is_admin`, `case_is_public`, `owns_case`, `media_is_public`, `storage_object_is_public`) are `SECURITY DEFINER` with `search_path=''` to avoid policy recursion.
- `003` adds `cases.assigned_to` (staff triage). The owner insert policy requires it to be null.
- Schema changes go in a **new numbered migration** (`004_...sql`). Never edit an applied migration. Update `src/types/database.ts` in the same change.

### 4a. Subscriptions and quotas (migration 004)
- **Civic access is never metered.** Anon reads of `/tracker`, verified rebuttals and the archive are unchanged. Plans only limit signed-in intake.
- Enums: `subscription_tier` (`free` / `pro` / `organization`), `subscription_status` (`active` / `trialing` / `past_due` / `canceled` / `incomplete`), `billing_provider` (`lemonsqueezy` / `stripe` / `manual`), `billing_interval` (`monthly` / `annual`).
- Every profile has a `subscriptions` row: a trigger on `profiles` insert, plus a backfill in 004. Users never write billing rows.
- **Limits** come only from `PLANS` in `src/lib/billing/plans.ts`. Prices (USD, the store currency) are placeholders and must match the Lemon Squeezy variant prices.

  | Tier | Triggers / month | Videos / month | Escalations / month | Exports | API |
  |---|---|---|---|---|---|
  | free | 3 | 0 | 2 | — | — |
  | pro | 30 | 20 | 10 | ✓ | — |
  | organization | 200 | 100 | unlimited | ✓ | ✓ |

- **Effective tier** (`effectiveTier`): a paid tier applies while `active`/`trialing`/`past_due` until `current_period_end` + 3 days of grace (open-ended when the end is null). After `canceled` it applies until `current_period_end`. Otherwise the user is on `free`.
- **Enforcement is server-side and atomic.** `consume_quota(...)` checks and increments in one `UPDATE` and is `service_role` only, because the limits are arguments. `release_quota` gives usage back when the request fails afterwards.
  - `POST /api/rebuttals/trigger` counts 1 submission plus each video (`media_assets.kind = 'video'`). A missing feature returns 402, an exhausted allowance 429. If the check itself errors, the trigger fails closed with 500.
  - `createEscalation` counts 1 escalation. It **fails open** if the quota check errors, so a safety report is never lost.
  - Reviewers and admins are counted but never limited. `/submit` shows the remaining allowance and blocks videos client-side as a convenience only.
  - The `exports`/`api` permissions are reserved: no subscriber export or API exists yet. Staff report exports stay role-gated, not plan-gated.
- **Payments (Lemon Squeezy, merchant of record):**
  - `POST /api/billing/checkout` calls `POST https://api.lemonsqueezy.com/v1/checkouts` with the store, the variant id from env, `checkout_data.email`, and `checkout_data.custom.user_id = profiles.id`. It sets `product_options.redirect_url` to `/account?billing=success` and returns the hosted checkout URL. It refuses a second live provider subscription.
  - **Only the signed webhook changes a plan.** The browser returning to `/account?billing=success` changes nothing.
  - The tier always comes from our variant-id mapping, never from custom data.
- **Webhook `POST /api/billing/webhook`** (excluded from the proxy matcher):
  - Signature: `X-Signature` = hex HMAC-SHA256(`LEMONSQUEEZY_WEBHOOK_SECRET`, raw body), compared timing-safe, else 401.
  - Idempotency: `event_key` = sha256(raw body). There is no unique event ID, and a replay returns 200 `duplicate`.
  - Linking: a `subscriptions` row is found by `provider_subscription_id`, or else by `meta.custom_data.user_id`. A new subscription never takes over a profile whose current Lemon Squeezy subscription is still live.
  - Ordering: a snapshot whose `updated_at` is older than `provider_updated_at` is ignored.
  - Events:
    - Every `subscription_*` event whose data type is `subscriptions` is synced in full: tier from `variant_id`, status, `renews_at`/`ends_at` into `current_period_end`, and `cancelled` into `cancel_at_period_end`. This covers `created`, `updated`, `cancelled`, `resumed` and `expired`.
    - Status map: `on_trial` → trialing, `active` → active, `past_due` → past_due, `unpaid`/`paused` → incomplete (no access), `cancelled`/`expired` → canceled.
    - `subscription_payment_success` sets `current_period_start` from the invoice and clears past_due. `subscription_payment_failed` sets `past_due`.
- **`POST /api/billing/manage`** fetches the subscription from the Lemon Squeezy API for a fresh signed `urls.customer_portal` link, which expires after 24 h. It falls back to `LEMONSQUEEZY_PORTAL_URL`. Manual (complimentary) plans are changed only by admins in `/admin/billing`. An override refuses to overwrite a live provider-billed plan.
- **PII:** Lemon Squeezy receives the subscriber's email, prefilled at checkout for receipts and tax. Card data never touches RebuttalX. Billing rows hold no contact details.
- **Stripe:** the adapter is registered behind `BILLING_PROVIDER=stripe` but refuses checkout until a Stripe webhook handler (Stripe-Signature, v1) exists.

### 4b. Bot protection on submissions (migration 005)
- **Order in every submission path:** `getUser()` → zod → `guardSubmission()` (CAPTCHA, then burst limit) → plan quota → writes. The four paths are `POST /api/rebuttals/trigger`, `createEscalation`, `createFeedback` and `createInquiry`.
- **CAPTCHA (Cloudflare Turnstile):**
  - The widget adds a `cf-turnstile-response` field to the form. The forms check for a token **before uploading** to Storage, so a failed check leaves no orphan files.
  - The trigger route reads `captcha_token` from the JSON body (it isn't part of the zod schema). The escalation and feedback actions take it as a second argument. The contact form posts the hidden field.
  - The server verifies at `challenges.cloudflare.com/turnstile/v0/siteverify` with a 5 s timeout. Tokens are single-use, so forms reset the widget after every attempt.
  - Without `TURNSTILE_SECRET_KEY`, verification is skipped and a warning is logged once in production. Without `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, the widget is hidden.
  - When Cloudflare is unreachable, triggers, feedback and enquiries fail closed (503). **Escalations fail open**, because they're a safety channel. An invalid token is always rejected.
- **Burst limits** (`SUBMISSION_LIMITS`), counted per user and per client IP:

  | Kind | Per user | Per IP |
  |---|---|---|
  | `rebuttal_trigger` | 5 / 10 min | 15 / h |
  | `escalation` | 5 / 10 min | 20 / h |
  | `feedback` | 10 / h | 30 / h |
  | `inquiry` | 5 / h | 15 / h |

  - `rate_limit_hit()` is an atomic fixed-window counter, `service_role` only. Denied attempts count too, and old windows are pruned occasionally.
  - The IP comes from the first `x-forwarded-for` entry (set by Vercel) and is stored only as an HMAC (keyed with `SUPABASE_SECRET_KEY`).
  - Over the limit, the trigger route returns `429` with `Retry-After`, and the actions return an error message.
  - Limits **fail open** if the store errors (for example, before migration 005 is applied). They're burst protection, and the monthly plan quota still applies behind them.
- **Sign-up and sign-in** use **Supabase Auth's own CAPTCHA**:
  - The login and signup forms render the same Turnstile widget. `signIn`/`signUp` pass its token as `options.captchaToken`, and Supabase verifies it.
  - The app must **not** verify that token itself: tokens are single-use, so a second check would make Supabase's fail.
  - Supabase's `captcha_failed` error becomes a friendly retry message, and the widget resets after every attempt.
  - Enable it in Supabase → Authentication → Bot and Abuse Protection (provider Turnstile, the same secret as `TURNSTILE_SECRET_KEY`). Do this **only after** the app is deployed with `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, or every sign-in is refused.
  - Burst limits for auth are Supabase Auth's own rate limits (dashboard → Rate Limits).
- **Not covered yet:**
  - Uploads to Storage happen before the server call. A signed-in bot could still upload to its own folder without a token, which needs orphan-upload cleanup (S5).


### 4c. Orphan-upload cleanup (migration 006)
- **Definition:** an orphan is a Storage object with no `media_assets` row, older than `ORPHAN_UPLOAD_MAX_AGE_HOURS` (default 24). The SQL enforces a 6 h minimum regardless of the caller.
- **Scope:** only the app's own upload paths qualify: `evidence-media/{uuid}/{uuid}/{uuid}.ext` and `fact-bank-assets/facts/{uuid}/{uuid}.ext`. `x-archive/…` and anything else are never touched.
- **Listing:** `list_orphan_uploads(bucket, older_than_seconds, limit)` is `SECURITY DEFINER` and `service_role` only.
- **Deleting:** always through the Storage API (`remove()`, batches of 100, ≤ 500 per bucket per run), because Supabase blocks direct deletes from `storage.objects`. A full page means "run again", and the next daily run continues.
- **Runs:**
  - Vercel Cron calls `GET /api/cron/orphan-uploads` daily at 03:30 UTC. Vercel sends `Authorization: Bearer $CRON_SECRET`; the route returns 401 otherwise, and 503 when `CRON_SECRET` is unset. `?dry_run=1` reports without deleting.
  - Admins see a dry run and a **Delete now** button on `/admin`.
  - Every real run writes `storage.orphans.cleaned` to `audit_workflow_logs`, including failures.

### 4d. Submitter emails (migration 007)
- **Four emails, own cases only, and only when `profiles.notify_opt_in` is true** (checked again at send time):

  | Kind | Sent from |
  |---|---|
  | `case_received` | Trigger route (only if the form's opt-in was ticked) |
  | `case_published` | `publication.updated` callback, when the case first reaches `quote_post_published`; links the X post |
  | `case_rejected` | `/review` reject, or triage → `rejected_no_rebuttal`; same dedupe key, so one email |
  | `case_needs_evidence` | `/review` Needs More Evidence; per draft; links `/feedback?type=additional_evidence` |

  The reviewer's note is included because the review form asks for it "for the submitter". `x_monitor` cases have no submitter, so nothing is sent.
- **Outbox:** `queueSubmitterEmail()` inserts a `notifications` row inside the request (durable, deduped on `dedupe_key`). `after()` sends it once the response is out, so nothing waits on the mail provider.
  - `after()` is best-effort, so the daily cron `GET /api/cron/notifications` (`CRON_SECRET`) delivers rows still pending after 10 min and retries retryable failures (429/5xx): at most 3 attempts within 72 h.
  - Permanent failures (4xx) are not retried. Concurrent deliveries are made safe by an optimistic claim on `attempts`, plus the Resend `Idempotency-Key`.
- **No PII stored:** the address is read from `auth.users` (admin API) at send time; rows hold only kind, status and small template data.
  - Templates escape every value, render only `https:` links, and carry no images or trackers.
  - With no `RESEND_API_KEY`/`EMAIL_FROM`, rows are marked `skipped` (`email_not_configured`) and never sent later.
- **Unsubscribe:** every email has a signed link (HMAC of the profile id, keyed with `SUPABASE_SECRET_KEY`, purpose-bound) plus the `List-Unsubscribe` / `List-Unsubscribe-Post` one-click headers.
  - `GET` shows a confirm button and changes nothing, because mail scanners prefetch links.
  - `POST` sets `notify_opt_in = false`. It's the same switch as on `/account`.
- **Not handled yet:** bounce and complaint webhooks from the provider.

### Storage
| Bucket | Visibility | Path convention | Limits |
|---|---|---|---|
| `evidence-media` | private | `{uploader_uid}/{case_or_escalation_or_feedback_id}/{uuid}.{ext}`; n8n archives use `x-archive/{x_post_id}/{uuid}.{ext}` | 50 MB; png/jpeg/webp/gif, mp4/mov/webm, pdf, txt |
| `fact-bank-assets` | private | `facts/{fact_bank_item_id}/{uuid}.{ext}` | 50 MB; png/jpeg/webp, mp4/webm, pdf, txt |

- **Upload flow:** the browser uploads directly to Storage. The user's own-folder RLS allows this; a server-issued signed upload URL also works. Then a `media_assets` row is inserted with `sha256`. **Do not stream uploads through Next.js route handlers or the proxy.** Vercel limits request bodies to about 4.5 MB, and the proxy buffers bodies.
- **Implemented flow (S2):** the form generates the parent id (`case_id` / `escalation_id` / `feedback_id`) client-side, uploads to `{uid}/{parent_id}/{uuid}.{ext}`, then sends descriptors. The server checks the path prefix and takes size/MIME from Storage metadata (the client `sha256` is stored as given and only format-checked; nothing re-hashes the object, so it is a dedupe hint, not an integrity proof). Abandoned or rolled-back uploads leave orphan objects. They are cleaned daily (§4c).
- n8n never gets bucket credentials. It receives **signed URLs** (TTL `SIGNED_URL_TTL_SECONDS`) in webhook payloads.
- Public viewers get media through signed URLs created server-side, and only for rows where `media_is_public()` is true.

---

## 5. Webhook contracts (Next.js ↔ n8n)

The zod schemas in `src/lib/n8n/contracts.ts` are authoritative. The JSON below shows them for reference. **Change both in the same commit.**

### Transport and security (every direction)
- `POST` with a JSON body.
- Headers: `Content-Type: application/json`, `X-TG-Timestamp: <unix seconds>`, `X-TG-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`.
- Next.js → n8n requests are signed with `N8N_OUTBOUND_SECRET`. n8n → Next.js requests are signed with `N8N_CALLBACK_SECRET`.
- Receivers verify the signature against the **raw body** and reject a clock skew over 300 s with `401`.
- Envelope: `{ "event", "contract_version": "2026-12-01", "event_id": uuid, "occurred_at": ISO-8601, "data": {...} }`.
- **Idempotency:** `event_id` is stored in `audit_workflow_logs.event_id` (unique). A replay returns `200 {"ok":true,"duplicate":true}` and has no side effects.
- Responses:
  - `200`/`202` → `{ "ok": true, "event_id", "execution_id"? }`
  - `401` → bad signature
  - `422` → schema invalid (body `{ "ok": false, "error" }`)
  - `5xx` → retryable. n8n retries with backoff: 3 attempts.
- Never put PII (email, phone) in payloads. Send `profile_id`. Submitter emails are sent by Next.js itself (§4d), and staff read PII in `/admin`.

### 5.1 Intake trigger — Next.js → `N8N_WEBHOOK_INTAKE_URL`
Sent after a case and its media rows are committed (status `new_triggered`).
```json
{
  "event": "case.intake",
  "contract_version": "2026-12-01",
  "event_id": "6f1c2b9e-1d1e-4a52-9a43-2f8f8c0f7a10",
  "occurred_at": "2026-12-13T10:00:00Z",
  "data": {
    "case_id": "0b6c...uuid",
    "case_ref": "TG-261213-00042",
    "trigger_source": "website_trigger",
    "category": "public-safety-unrest",
    "urgency": "high",
    "claim_summary": "Viral post claims the city water supply was poisoned.",
    "counterproof": {
      "text": "The water authority's lab results dated 12 Dec show normal levels.",
      "sources": [{ "url": "https://water.example.gov/report", "title": "Lab results", "note": "p.2" }]
    },
    "target": { "post_url": "https://x.com/someone/status/1867000000000000000", "post_id": null, "author_handle": null },
    "media": [{
      "media_id": "a1b2...uuid", "role": "false_claim_capture", "kind": "screenshot",
      "bucket": "evidence-media", "storage_path": "<uid>/<case_id>/<uuid>.png",
      "signed_url": "https://<ref>.supabase.co/storage/v1/object/sign/...", "signed_url_expires_at": "2026-12-13T11:00:00Z",
      "mime_type": "image/png", "size_bytes": 482113, "sha256": "<64 hex>", "alt_text": null
    }],
    "submitter": { "profile_id": "u-uuid", "notify_opt_in": true },
    "geo": { "region": "west-africa", "country_code": "NG", "language_code": "en", "timezone": "Africa/Lagos", "location_label": "Lagos" },
    "callbacks": {
      "status_url": "https://<site>/api/webhooks/n8n/status",
      "report_url": "https://<site>/api/webhooks/n8n/report"
    }
  }
}
```
Response: `202 { "ok": true, "event_id": "...", "execution_id": "n8n-exec-id" }`

### 5.2 HITL decision / publish trigger — Next.js → `N8N_WEBHOOK_HITL_DECISION_URL`
Sent when a reviewer decides. `publish` is **required** for `approved`/`edited_and_approved` and must be `null` otherwise. For other decisions n8n only sends notifications.
```json
{
  "event": "rebuttal.decision",
  "contract_version": "2026-12-01",
  "event_id": "uuid",
  "occurred_at": "2026-12-13T12:30:00Z",
  "data": {
    "case_id": "uuid", "case_ref": "TG-261213-00042",
    "draft_id": "uuid", "draft_version": 2,
    "decision": "edited_and_approved",
    "reviewer": { "profile_id": "uuid", "role": "reviewer" },
    "decided_at": "2026-12-13T12:30:00Z",
    "reviewer_notes": "Tightened wording; added lab link.",
    "publish": {
      "quoted_post_id": "1867000000000000000",
      "main_text": "This claim is false. Official lab results (12 Dec) show normal water quality: https://water.example.gov/report",
      "thread_replies": [],
      "media": [],
      "fallback_mode": "standalone_with_archive",
      "archive_media": null
    }
  }
}
```
`decision` can be `approved | edited_and_approved | rejected | needs_more_evidence`. `fallback_mode` can be `none | reply | standalone_with_archive`. It applies only if the quote is restricted or the post was deleted, and n8n must not improvise a fallback. `thread_replies` holds at most 5 items and `media` at most 4. `quoted_post_id` may be `null` only when `fallback_mode = "standalone_with_archive"`, and that fallback requires a non-null `archive_media`. Both rules are zod refines on `rebuttalDecisionEvent`.

### 5.3 Escalations and feedback — Next.js → n8n
`escalation.created` → `N8N_WEBHOOK_ESCALATION_URL` (n8n alerts the lead reviewer and response team). It carries the same `geo` block as `case.intake` (see §5.1):
```json
{ "event": "escalation.created", "contract_version": "2026-12-01", "event_id": "uuid", "occurred_at": "...",
  "data": { "escalation_id": "uuid", "case_id": "uuid|null", "case_ref": "TG-...|null", "priority": "critical",
            "location_region": "Metro North", "city": "Example City", "observed_spread": "~2M views in 6h",
            "harm_rationale": "Calls to gather at a specific location tonight.", "x_url": "https://x.com/.../status/...",
            "media": [ /* mediaRef[] */ ], "submitter": { "profile_id": "uuid" } } }
```
`case.submitter_reviewed` → `N8N_WEBHOOK_SUBMITTER_REVIEW_URL` (optional staff alert; advisory, never approves or publishes):
```json
{ "event": "case.submitter_reviewed", "contract_version": "2026-12-01", "event_id": "uuid", "occurred_at": "...",
  "data": { "case_id": "uuid", "case_ref": "TG-...", "draft_id": "uuid", "draft_version": 1,
            "submitter_review_status": "changes_requested", "note": "The post is from 12 Dec, not today.",
            "submitter": { "profile_id": "uuid" } } }
```

`feedback.created` → `N8N_WEBHOOK_FEEDBACK_URL` (acknowledgement + triage):
```json
{ "event": "feedback.created", "contract_version": "2026-12-01", "event_id": "uuid", "occurred_at": "...",
  "data": { "feedback_id": "uuid", "case_id": "uuid|null", "case_ref": "TG-...|null", "rebuttal_draft_id": "uuid|null",
            "category": "correction_request", "rating": 4, "message": "The date in the rebuttal is wrong.",
            "media": [], "submitter": { "profile_id": "uuid" } } }
```
Feedback `category` can be `false_narrative_tip | correction_request | additional_evidence | source_dispute | harassment_report | platform_feedback | general_feedback | other`.

### 5.4 Status callbacks — n8n → `POST /api/webhooks/n8n/callback` (or `/status`)
`/callback` accepts every n8n → Next.js event, including `report.generated`. `/status` and `/report` are narrower aliases (the URLs sent in `case.intake`). All three share one handler and answer as follows:
- `200` for applied events and duplicates.
- `401` for a bad signature, and `503` when `N8N_CALLBACK_SECRET` is unset.
- `422` when the payload fails the schema.
- `404`/`409` for an unknown row or a refused transition. These are permanent, and n8n must not retry them.
- `500` for retryable errors. Nothing is recorded, so a retry is processed again.

Each applied event writes one receipt row in `audit_workflow_logs`: `action = n8n.callback.<event>`, carrying the `event_id`.

Handler rules (beyond the table below):
- **Guarded writes.** Status moves are guarded on the current status, so a late or replayed event never moves a case backwards.
- **Reserved statuses.** n8n may never set `approved_for_quote_post` or `quote_post_published` via `case.status_updated`.
- **`case.analysis_completed`** only updates media rows of that case. When any manipulation flag is true, it sets `verification_status='suspected_manipulated'`. `category_suggestion` is logged and never auto-applied.
- **`case.assessment_ready` with `draft=null`** moves the case to `awaiting_human_approval` with no draft. A reviewer confirms *Rejected / No Rebuttal* in `/admin/triage`.
- **`publication.updated` = `failed_quote_restricted`** sets `x_posts.is_quote_restricted`, or `is_deleted` when the error mentions deletion. It moves the case 6 → 5 and clones the draft as a new `pending_review` version (approved drafts can't be re-decided).
- **`x_monitor.discovered`** opens a case only when no x_post in the cluster is rebutted and no open case references one.

### 5.4a X budget check — n8n → `POST /api/webhooks/n8n/budget`
Signed `x_budget.check` envelope `{ n8n_workflow, kind: "read"|"post", requested }`. The response is `{ ok, kind, allowed, used, limit, remaining, resets_at }`.
- Usage is today's (UTC) sum of `audit_workflow_logs.x_api_calls`. Logs with `x_api_endpoint` starting `POST /2/tweets` count as posts; other endpoints except `/media/upload` count as reads.
- Limits come from `X_MAX_READS_PER_DAY` and `X_MAX_POSTS_PER_DAY`.
- This check is not deduplicated.

### 5.4c X posts lookup — n8n → `POST /api/webhooks/n8n/lookup`
Signed `x_posts.lookup` envelope `{ n8n_workflow, x_post_ids[≤500] }` → `{ ok, known[], rebutted[] }`. The X monitor calls it to skip already-stored posts before scoring. It's read-only, not deduplicated, and returns only IDs the caller sent.

### 5.4b Event reference
Discriminated on `event`. All events share `data.case_id`, `data.n8n_execution_id` and `data.n8n_workflow`, except `x_monitor.discovered` and `workflow.log`, which have no single case.

| `event` | Key `data` fields | Next.js effect |
|---|---|---|
| `case.status_updated` | `status`, `step`, `note` | validated transition → `cases.status` |
| `case.analysis_completed` | optional `detected_language`, `country_suggestion` (§2a), `media_results[]` (`media_id`, `extraction_status`, `ocr_text`, `transcript`, `frame_notes[{t_seconds,note}]`, `extracted_x_clues{handle,snippet,posted_at,post_id_candidates[]}`, `manipulation_flags`, `phash`, `width`, `height`, `duration_seconds`), `category_suggestion`, `urgency_score` | update `media_assets`; status → `media_claim_analyzed` |
| `case.target_resolved` | `resolution_method`, `x_post` (snapshot or `null`), `candidates[{x_post_id,score,reason}]` | upsert `x_posts`; set `resolved_x_post_id`; status → `target_resolved_pending_verification` |
| `case.assessment_ready` | `assessment{extracted_claim, counterproof_evaluation, verdict, confidence, evidence_summary, citations[], fact_bank_item_ids[], evidence_gap, model}`, `draft{quoted_post_id, main_text, thread_replies[], attached_media_ids[], language_code?, translation_note?}` or `null` | new assessment version (`is_current`); new draft v1 `pending_review`; status → `awaiting_human_approval` (or `rejected_no_rebuttal` if `draft=null`, which still requires reviewer confirmation) |
| `publication.updated` | `draft_id`, `publication_status`, `quoted_post_id`, `published_x_post_id`, `published_thread_ids[]`, `published_url`, `published_at`, `fallback_used`, `error{code,message,x_status}` | update the draft; on posted: denormalize onto `cases`, set `x_posts.rebuttal_published`, status → `quote_post_published` |
| `x_monitor.discovered` | `cluster_key`, `suggested_category`, `urgency`, `claim_summary`, `posts[]` (≤ 50 snapshots), optional `region`, `country_code`, `language_code` | upsert `x_posts` (dedupe on `x_post_id`); create a case with `trigger_source='x_monitor'` unless the cluster is already open or rebutted |
| `workflow.log` | `entries[]` (≤ 100) of audit rows incl. `x_api_endpoint`, `x_api_calls`, `x_api_cost_usd` | insert into `audit_workflow_logs` |

Example:
```json
{ "event": "publication.updated", "contract_version": "2026-12-01", "event_id": "uuid", "occurred_at": "2026-12-13T12:31:10Z",
  "data": { "case_id": "uuid", "n8n_execution_id": "812", "n8n_workflow": "tg247-publish",
            "draft_id": "uuid", "publication_status": "posted_quote_post",
            "quoted_post_id": "1867000000000000000", "published_x_post_id": "1867111111111111111",
            "published_thread_ids": [], "published_url": "https://x.com/RebuttalX/status/1867111111111111111",
            "published_at": "2026-12-13T12:31:09Z", "fallback_used": "none", "error": null } }
```

### 5.5 Report callback — n8n → `POST /api/webhooks/n8n/report` (or `/callback`)
```json
{ "event": "report.generated", "contract_version": "2026-12-01", "event_id": "uuid", "occurred_at": "...",
  "data": { "n8n_execution_id": "900", "report_type": "daily_rebuttal_trend",
            "period": { "start": "2026-12-12T00:00:00Z", "end": "2026-12-13T00:00:00Z" },
            "metrics": { "triggers_received": 14, "targets_resolved": 11, "published": 6, "rejected": 3 },
            "summary_markdown": "## Daily summary ...", "storage_path": null } }
```
`report_type` can be `daily_rebuttal_trend | weekly_narrative_category | media_archive_storage | hitl_approval_turnaround | x_publication_outreach | feedback_escalation`. Until a `reports` table exists, reports are stored as `audit_workflow_logs` rows with `action='report.generated'` and the payload in `details`.

---

## 6. Limits, costs and how the architecture handles them

### n8n on Railway (hosting decision)
- **Webhook URLs:** n8n is self-hosted on **Railway**. Next.js calls the **production** webhook URLs, `https://<railway-domain>/webhook/tg247/...`, which require the workflow to be active. `/webhook-test/...` only works while *Listen for test event* is open, so use it for one-off debugging only.
- **Reverse proxy:** Railway terminates TLS. The n8n service needs `WEBHOOK_URL=https://<railway-domain>/`, `N8N_PROTOCOL=https`, `N8N_PROXY_HOPS=1` (plus `N8N_HOST`, `N8N_EDITOR_BASE_URL`). Without them n8n shows `http://localhost:5678` webhook and OAuth callback URLs.
- **Ephemeral disk:** the container filesystem is wiped on every redeploy.
  - Persist with Railway Postgres (`DB_TYPE=postgresdb`) and a fixed `N8N_ENCRYPTION_KEY`. Otherwise workflows, credentials and the monitor's `since_id`/seen IDs are lost.
  - Never add *Execute Command* or *Read/Write Files* nodes or FFmpeg, and keep binary data in memory mode.
- **Media:** fetched only over HTTPS from signed URLs. Images go to OpenAI by URL. At most one video per case (≤ `TG_MAX_VIDEO_BYTES`, default and maximum 25 MB, OpenAI's transcription limit) is downloaded in memory.
  - Lower the cap on small instances.
  - Set `EXECUTIONS_DATA_SAVE_ON_SUCCESS=none`, so videos aren't stored in execution records, and `N8N_CONCURRENCY_PRODUCTION_LIMIT` to bound memory.
- **Code nodes:** `NODE_FUNCTION_ALLOW_BUILTIN=crypto` is required (HMAC). Settings are read through `cfg()`: `$vars` first, then `$env` (needs `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`), then baked config. Never use `$env` directly in expressions, so the JSON stays portable to any n8n host.
- **Load:** respond `202` first, cap media per case, batch X reads and schedule the monitor every 6 h.
- **Reachability:** n8n must reach `TG_SITE_URL` publicly. Use Vercel, or a tunnel for local development; never `localhost`.

### Free tiers (verify current limits before relying on them)
- **Supabase Free:** 500 MB database, 1 GB Storage, 50 MB max file size, 5 GB egress, and projects pause after a week without activity.
  - The DB holds metadata only.
  - Uploads are capped at 50 MB by the bucket `file_size_limit` and the `media_assets.size_bytes` check.
  - Videos are capped at **180 s** (`NEXT_PUBLIC_MAX_VIDEO_SECONDS`). Compress client-side when possible.
  - Dedupe by `sha256` before storing.
  - Track storage usage in the Media Archive report.
- **Vercel Hobby:** about 4.5 MB request bodies and function time limits. That's why uploads go directly to Storage and long AI work runs in n8n, never in route handlers.
- **n8n:** execution and concurrency limits depend on the plan. Keep workflows event-driven, batch monitor runs (e.g. hourly or daily, not per minute) and cap items per run.
- **OpenAI:** paid per token. Send downscaled frames (e.g. 1 frame every few seconds, max N frames) rather than whole videos. Cache results on `media_assets` and never re-analyze the same `sha256`.

### X API (pay-per-use credits; no general free tier)
- Every read (search, lookup, thread fetch) and every write (post, media upload) consumes credits. **Budget guards:** `X_MAX_READS_PER_DAY` and `X_MAX_POSTS_PER_DAY` are enforced in n8n before each call. When the budget is exhausted, queue the work and alert an admin.
- Log every X call in `audit_workflow_logs` with `x_api_endpoint`, `x_api_calls` and `x_api_cost_usd` (estimate).
- **Avoid reads:** take `post_id` from the user's URL when possible (no lookup needed). Look up each target post at most once and cache it in `x_posts`. Refresh metrics at most once a day for published rebuttals only. Use batch lookup endpoints (multiple IDs per call).
- **Rate limits:** on `429`, honor `x-rate-limit-reset`, back off and retry. Never hammer.
- **Quote restrictions:** if the target forbids quoting or was deleted, set `publication_status='failed_quote_restricted'`, mark `x_posts.is_quote_restricted`/`is_deleted`, and use **only** the `fallback_mode` the reviewer approved (`reply`, or `standalone_with_archive` referencing the archived capture). If `fallback_mode='none'`, return the draft to review.
- Publishing uses `POST /2/tweets` with `quote_tweet_id`. Upload media first, and keep `publication_status='uploading_media'` while that runs. Threads reply to the previous post, and a mid-thread failure gives `partially_posted_thread`.
- Keep rebuttals ≤ `X_POST_MAX_CHARS`, calm, factual, sourced and non-abusive. Never @-mention private individuals in rebuttal copy.

### Privacy, compliance and scraping
- **No scraping behind logins and no bypassing access controls.** All X data comes through the official X API with the RebuttalX account's credentials. Do not use headless-browser scraping of x.com.
- Collect the minimum PII: contact data is optional and stays only in `escalations`, `public_feedback` and `profiles`. Never send it to OpenAI or X, and never expose it on public pages.
- Before sending media to OpenAI, do not include submitter identity. Captures of private individuals' posts must be reviewed before publishing (rebut claims, not people).
- Honor deletions. If an X post is deleted, do not republish its text; reference the archived capture only through a reviewer-approved fallback.
- Use **sample / non-sensitive test data** in development. Never commit `.env*` (except `.env.example`).

---

## 7. Session-by-session build conventions

1. **One scoped session per slice.** Each session states its goal and touches only what that slice needs. Don't build ahead.
2. **Contracts first.** Change DB, types and payloads before UI: write the migration, then `src/types/database.ts`, then `src/lib/n8n/contracts.ts`, then this file.
3. **Canonical values only.** Never hard-code category or status strings in components. Import them from `src/lib/constants`.
4. **Server-first data access.** Use Server Components and Server Actions with `createClient()` from `server.ts`. Use the admin client only where §1's auth rules allow it.
5. **Validate every boundary with zod:** form input, webhook bodies and env.
6. **Cache Components is on** (`next.config.ts`). Any read of `cookies()`, `searchParams` or uncached data must sit inside `<Suspense>`. Public data helpers call `await connection()`. Pattern: static page shell + an async `*Gate` / `*Results` component inside `<Suspense>`.
7. **Webhook routes** live under `src/app/api/webhooks/n8n/*`. They are excluded from the proxy matcher. Each one verifies the HMAC, then validates with zod, then dedupes on `event_id`, then writes with the admin client, then logs.
8. **Before finishing a session**, run `npm run verify` (lint + `tsc --noEmit` + offline contract checks) and get it clean (run `npx next typegen` first if route types are missing). When contracts, callbacks or workflows change, extend `scripts/verify/contracts.mjs` in the same change. Summarize what changed and what the next session should do.
9. Keep modules small and typed: no `any`, and named exports for lib code.

### Roadmap (suggested order)
- [x] **S1:** project scaffold, Supabase helpers, proxy, env, CLAUDE.md, initial migration, n8n contracts.
- [x] **S2:** auth (`/login`, `/signup`, `/auth/callback`, `/auth/signout`, `/account`), homepage, `/submit` + `POST /api/rebuttals/trigger` (direct-to-Storage upload, sha256, intake dispatch), `/tracker`, `/escalate`, `/feedback`, `/contact` (+ `inquiries` table).
- [x] **S3:** `/review` HITL dashboard (queue filters, approval packet, target confirm/override, Approve / Edit & Approve → new version / Reject / Needs More Evidence, `rebuttal.decision` dispatch). `/admin`: overview, Verified Fact Bank (CRUD, archive/supersede, primary sources, `fact-bank-assets` uploads), triage (escalations, feedback, enquiries, cases: status, assignment, visibility), six reports with CSV/JSON export, users/roles (admin only). Migration `003`.
- [x] **S4:** (n8n, now on Railway) callback routes `/api/webhooks/n8n/{callback,status,report,budget}` (HMAC, zod, `event_id` idempotency, guarded transitions, receipt logs), plus n8n workflows `01` intake/analysis/target/fact-check, `02` HITL publish with approved fallbacks, and `03` scheduled X monitor with escalation/feedback alerts, and `n8n/README.md`.
- [x] **S5a:** subscriptions foundation (migration 004, `PLANS`, atomic quotas on trigger + escalation, `/pricing`, Lemon Squeezy checkout/manage/webhook, `/account` plan card, `/admin/billing`).
- [x] **S5b:** Turnstile CAPTCHA + per-user/per-IP burst rate limits on trigger, escalation, feedback and enquiry (migration 005, `src/lib/security/`).
- [x] **S5c:** hardening: `scripts/verify/*` (contracts, HTTP/roles, client-bundle secrets), dispatch retry, shared outbound builders + staff re-send, stricter `rebuttal.decision` fallback refines, `docs/LIMITATIONS_AND_RUNBOOK.md`.
- [x] **S5d:** CAPTCHA on sign-up/sign-in (Turnstile token → Supabase Auth `captchaToken`).
- [x] **S5e:** orphan-upload cleanup (migration 006, daily Vercel Cron, admin dry run / delete).
- [x] **S5f:** submitter emails (migration 007 outbox, Resend, after() + daily retry cron, signed one-click unsubscribe).
- [x] **S6:** pan-African scope (migration 008; geo selectors/filters on `/submit`, `/escalate`, `/tracker`, `/review`, Fact Bank; regional and language reports; same-language drafting with English gloss; regional fact ranking; region-scoped monitor queries and cross-border dedupe).
- [x] **S7:** advisory submitter review (migration 009; `/account` check card; `POST /api/cases/[id]/submitter-review` via DB-enforced `submit_case_review()`; context in `/review`; optional staff alert in workflow 03). Staff HITL stays the only approval path.
- [ ] **S5:** transactional emails (notify_opt_in), case detail page, `reports` table.

## 8. Commands
```bash
npm run dev          # local dev (Turbopack)
npm run build        # production build
npm run lint         # ESLint
npx tsc --noEmit     # type check (run `npx next typegen` first if route types are missing)
npx supabase db push # apply migrations (after `supabase link`), or paste the SQL into the dashboard SQL editor
```
