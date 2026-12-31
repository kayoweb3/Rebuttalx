# RebuttalX · n8n workflows (self-hosted on Railway)

RebuttalX runs its automation on a **self-hosted n8n instance on Railway** (`https://<railway-domain>`, e.g. `https://n8n-production-xxxx.up.railway.app` or your custom domain).
These four importable workflows sit between Next.js and OpenAI / the X API. They contain no host-specific URLs, file paths or shell steps, so the same JSON also imports into n8n Cloud or another self-host.
Contracts: `src/lib/n8n/contracts.ts` (source of truth) and `CLAUDE.md` §5.

| File | Trigger | What it does |
|---|---|---|
| `workflows/01-intake-media-factcheck.json` | `POST …/webhook/tg247/case-intake` (`case.intake`) | Responds 202 immediately, then runs OpenAI vision OCR on captures and transcribes videos. Resolves the target X post (no X read when the submitter gave the URL/ID), reads **verified** Fact Bank entries, runs a structured fact-check and drafts a neutral, cited quote post. Every result goes back to Next.js. |
| `workflows/02-hitl-publish-x-rebuttal.json` | `POST …/webhook/tg247/rebuttal-decision` (`rebuttal.decision`) | Re-checks the HITL decision and only publishes `approved` / `edited_and_approved`. Uploads images and publishes the quote post (`quote_tweet_id`) plus any thread. If quoting is restricted or the post is gone, runs **only** the reviewer-approved fallback. Reports `publication.updated` and logs. |
| `workflows/03-scheduled-x-monitor-and-alerts.json` | Schedule (every 6 h) + `POST …/webhook/tg247/escalation` + `POST …/webhook/tg247/feedback` + `POST …/webhook/tg247/submitter-review` | Runs budgeted recent search with `since_id`, then **dedupes against stored `x_posts`** (signed lookup, no X credits) and its own memory. Clusters and scores claims, opens cases via `x_monitor.discovered` (`trigger_source = x_monitor`), and alerts staff on high/critical narratives, escalations and actionable feedback. Also alerts staff when a submitter confirms or requests changes (advisory, never approves). |
| `workflows/04-error-handler.json` | Error Trigger (set as *Error workflow* of 01–03) | Any execution that fails outright (a thrown node, expired credential, timeout) is logged to `audit_workflow_logs` and raises an urgent alert. |

The JSON is **generated**. Edit `scripts/*.mjs`, then run `node n8n/scripts/build-workflows.mjs`.
The generator checks every connection and that every Code node parses.

---

## 1. How the two sides talk

```
Next.js (Vercel) ──signed with N8N_OUTBOUND_SECRET──► n8n on Railway: webhooks  (case.intake, rebuttal.decision, escalation.created, feedback.created)
n8n on Railway ────signed with N8N_CALLBACK_SECRET──► Next.js  POST /api/webhooks/n8n/callback  (all events)
                                                               POST /api/webhooks/n8n/budget    (X budget check)
                                                               POST /api/webhooks/n8n/lookup    (monitor: which X post IDs are already stored)
```

- **Signature:** every request in both directions uses `X-TG-Timestamp: <unix seconds>` and `X-TG-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`. Receivers reject a clock skew over 300 s.
- **Raw body:** the workflows verify Next.js requests against the **raw body**. Each Webhook node has *Raw Body* enabled, so don't turn it off.
- **No Supabase secrets in n8n:**
  - Media arrives as short-lived **signed URLs**.
  - Facts are read through Supabase's public REST API with the **publishable** key. RLS exposes only `status='verified'` facts.
  - Every write goes through the signed callback. n8n can never set *Approved for Quote-Post*; only `/review` can.
- **Reachability:** n8n on Railway must be able to reach `TG_SITE_URL` over the public internet. `http://localhost:3000` will **not** work. Use your Vercel URL, or a tunnel (`cloudflared tunnel --url http://localhost:3000`, `ngrok http 3000`) for local development.

**Why HMAC instead of a static `x-webhook-secret` header:**
- A static header is a password replayed on every request. Anyone who sees one request can forge any other.
- The HMAC signs each body with a timestamp, so a captured request can't be altered and expires after 5 minutes.
- There are two secrets, one per direction, so leaking one doesn't let an attacker impersonate both sides.

Naming map for older notes:

| Older name | Name used here |
|---|---|
| `NEXT_PUBLIC_APP_URL` | `TG_SITE_URL` (n8n) / `NEXT_PUBLIC_SITE_URL` (Next.js) |
| `N8N_WEBHOOK_SECRET` | `N8N_OUTBOUND_SECRET` (Next.js → n8n) + `N8N_CALLBACK_SECRET` (n8n → Next.js) |
| `truthguard-intake`, `truthguard-publish` | `tg247/case-intake`, `tg247/rebuttal-decision` |

Payload fields and status values are the contract slugs in `contracts.ts`, e.g. `awaiting_human_approval` and `x_monitor`. Display labels ("Awaiting Human Approval") exist only in the UI, and callbacks carrying them are rejected with 422.

### Production vs. test webhook URLs

n8n builds the URLs it shows from `WEBHOOK_URL` (§2). Without it, Railway's TLS proxy makes n8n display `http://localhost:5678/webhook/…`, which nothing outside the container can call.

| | URL | Works when |
|---|---|---|
| **Production** | `https://<railway-domain>/webhook/tg247/case-intake` | The workflow is **active**. |
| **Test** | `https://<railway-domain>/webhook-test/tg247/case-intake` | You clicked **Listen for test event** / **Execute workflow** in the editor. Each listen accepts one call, and you watch it live. |

Next.js should point at the **production** URLs. For a one-off debug run:
1. Temporarily set the matching `N8N_WEBHOOK_*_URL` to the `/webhook-test/…` URL.
2. Click *Listen for test event*.
3. Trigger the action in the app.
4. Switch the URL back.

## 2. Railway deployment

### Service variables (Railway → n8n service → Variables)

**Reverse proxy and URLs.** Railway terminates TLS at its edge and forwards plain HTTP to the container through one proxy hop.

| Variable | Value | Why |
|---|---|---|
| `WEBHOOK_URL` | `https://<railway-domain>/` | Public base for webhook URLs shown in the editor and for OAuth callbacks. |
| `N8N_PROTOCOL` | `https` | The public scheme, so generated links use https. |
| `N8N_PROXY_HOPS` | `1` | Trust one `X-Forwarded-*` hop (Railway's proxy), so n8n sees the real client and scheme. |
| `N8N_HOST` | `<railway-domain>` | Public host name, without scheme. |
| `N8N_EDITOR_BASE_URL` | `https://<railway-domain>/` | Links in the editor and emails. |
| `N8N_PORT` | `5678` | Set the Railway service's public networking target port to the same value. |
| `GENERIC_TIMEZONE` / `TZ` | `UTC` | Keeps the 6-hour schedule and logs aligned with the UTC budget day in Next.js. |

**Persistence: the container disk is ephemeral.** Every redeploy or restart wipes the container filesystem, including `/home/node/.n8n`. Use both of the following:

| Variable | Value | Why |
|---|---|---|
| `N8N_ENCRYPTION_KEY` | 32+ random characters, generated once and kept in a password manager | Credentials are encrypted with this key. If it changes or is lost, every stored credential becomes unreadable. |
| `DB_TYPE` | `postgresdb` | Store workflows, credentials, executions and static data in Railway **Postgres**, not the default SQLite file on the ephemeral disk. |
| `DB_POSTGRESDB_HOST` / `_PORT` / `_DATABASE` / `_USER` / `_PASSWORD` | Railway references, e.g. `${{Postgres.PGHOST}}` | Connection to the Postgres service. |

A Railway volume mounted at `/home/node/.n8n` is a fallback if you stay on SQLite. Without Postgres or a volume, each redeploy loses:
- the workflows and credentials;
- the monitor's `since_id` and seen-ID memory, so the next run re-reads posts and spends X credits.

**Code node and settings.**

| Variable | Value | Why |
|---|---|---|
| `NODE_FUNCTION_ALLOW_BUILTIN` | `crypto` | The Code nodes use `require('crypto')` for HMAC and UUIDs. Self-hosted n8n blocks built-in modules unless they're listed here. Without it, every signature check fails. |
| `N8N_BLOCK_ENV_ACCESS_IN_NODE` | `false` | Lets `cfg()` read the RebuttalX settings below from `$env`. Keep it `true` only if you use Option B (baked config). |

**Executions and memory.**

| Variable | Value | Why |
|---|---|---|
| `EXECUTIONS_DATA_SAVE_ON_SUCCESS` | `none` | Successful runs aren't stored. In the default binary mode a downloaded video is saved inside the execution record, so keeping successes would put up to 25 MB per case into Postgres. Failures are still kept for debugging. |
| `EXECUTIONS_DATA_PRUNE` / `EXECUTIONS_DATA_MAX_AGE` | `true` / `168` | Delete execution history older than 7 days. |
| `N8N_CONCURRENCY_PRODUCTION_LIMIT` | `5` | Caps parallel production runs, so several video cases can't exhaust memory at once. |
| `EXECUTIONS_TIMEOUT` | `600` | Stops a stuck run after 10 minutes. Workflow 04 then logs it and alerts staff. |

Leave `N8N_DEFAULT_BINARY_DATA_MODE` at its default (memory). Filesystem mode writes to the ephemeral disk, which fills up and is wiped on redeploy.

### Media steps on Railway: ephemeral disk and video size

- **No disk is used.** No node reads or writes local paths, and there are no *Execute Command* / *Read/Write Files* nodes and no FFmpeg. Media is always fetched over HTTPS from short-lived signed URLs.
- **Images** go to OpenAI **by URL** and are never downloaded.
- **Videos:** at most one mp4/webm per case is downloaded **in memory** and sent to OpenAI transcription.
  - The default cap is 25 MB, which is also OpenAI's transcription limit. Videos above the cap are skipped, and reviewers see them in the app.
  - Peak memory is roughly 2–3× the file size per run, multiplied by the number of concurrent runs.
  - On a 512 MB service, set `TG_MAX_VIDEO_BYTES` to about `10485760` (10 MB), or give the service more memory. Values above 25 MB are clamped.
- **No frame analysis:** `frame_notes` stays empty and the transcript is analyzed instead. If you need frames, call an external HTTP service that returns frame URLs or base64 frames. Don't add FFmpeg to the container: anything written to disk vanishes on redeploy.
- **X uploads** are images only, ≤ 5 MB each and at most 4, also held in memory.
- **Uploads stay off Railway:** user uploads never pass through n8n or Vercel. They go straight from the browser to Supabase Storage (up to 50 MB).

### Other limits the workflows respect

- Webhooks reply `202` immediately, and the heavy work runs after the response, so Vercel never waits on OpenAI.
- The monitor runs every 6 h with at most 3 searches × 25 results and 5 clusters per run.
- Workflow static data (`since_id`, seen IDs) only updates on **active** schedule runs and only survives if the database persists (see above).
- If workflow 01 hits `EXECUTIONS_TIMEOUT`, lower `MAX_IMG` in `scripts/wf01-intake.mjs` or use a faster `OPENAI_MODEL_*`.

## 2a. Pan-African behaviour (re-import after updating)

Workflows 01 and 03 were updated for the pan-African scope (`CLAUDE.md` §2a). **Re-import both JSON files** after deploying the matching Next.js version. The new callback fields are optional, so older imports keep working until you do.

**Workflow 01 (intake):**
- The media analysis also returns the claim's `language` and a `country_hint`. A country hint is only given when the media clearly shows one: place names, currency, official logos. It's never inferred from a person.
- `case.analysis_completed` sends `detected_language` (it fills an unset case language) and `country_suggestion` (logged only).
- The draft language comes from the submitter's choice first, then detection, then `en`.
- The fact-check writes the rebuttal in that language. For a non-English draft it adds an English `translation_note`, which `/review` shows to the reviewer and which is never published.
- Fact Bank: up to 16 verified facts are fetched, then the best 8 are kept, ranked same country, then same region, then pan-African or unscoped, then elsewhere.

**Workflow 03 (monitor):**
- **Query syntax:** `X_MONITOR_QUERIES` entries may carry `[region=…;country=…;lang=…]`. Example:
  ```
  [region=west-africa;country=NG;lang=en] (fuel OR petrol) (ban OR scarcity) -is:retweet ||
  [region=north-africa;lang=ar] (تسمم OR ملوثة) مياه ||
  [region=east-africa;country=KE;lang=sw] (mafuta OR bei) marufuku ||
  [region=pan-african] (AU OR ECOWAS OR SADC) (sanctions OR suspension)
  ```
- **`lang:` operator:** added only for `en`, `fr`, `ar`, `pt` and `am`, which X detects reliably. Hausa, Yoruba, Igbo, Swahili and Zulu queries rely on their keywords.
- **Budget fairness:** queries are taken round-robin per region up to `X_MONITOR_MAX_QUERIES`. Keep the total small (each query is one paid read per run).
- **Cross-border dedupe:** the classifier also returns `canonical_claim_en`, a 12-word English restatement of the claim. Clusters whose canonical claims match are merged, and `cluster_key` is a hash of that claim. The same narrative in Lagos (English) and Dakar (French) becomes one case, and later runs recognise it.
- **Scope:** a merged cluster spanning regions is sent as `pan-african` with no country. Otherwise the region and country come from the query tag, and the language from the posts' X `lang`.

## 3. Credentials and settings

### Credentials (n8n editor → Overview → Credentials → Create)

API keys and X tokens live **only** in n8n Credentials, encrypted with `N8N_ENCRYPTION_KEY` and stored in Postgres. They are never Railway variables or workflow JSON.

| Placeholder name in the JSON | Credential type | Setup |
|---|---|---|
| `RebuttalX OpenAI (Bearer)` | **Header Auth** | Name `Authorization`, value `Bearer sk-…` (OpenAI API key). |
| `RebuttalX X App Bearer (reads)` | **Header Auth** | Name `Authorization`, value `Bearer <Bearer Token>` from the X Developer Console (Projects & Apps → Keys and tokens). |
| `RebuttalX Telegram bot (alerts)` | **Telegram API** | Optional. The bot token from @BotFather. Alerts go to `TG_ALERT_TELEGRAM_CHAT_ID`; without that setting, nothing is sent to Telegram. |
| `RebuttalX SMTP (alerts)` | **SMTP** | Optional. Your mail provider's SMTP host, port, user and password, used for **urgent** alert emails. With no `TG_ALERT_EMAIL_TO` setting, no email is sent. |
| `RebuttalX X OAuth2 User (posts)` | **OAuth2 API** | See below. |

Setting up `RebuttalX X OAuth2 User (posts)`:
1. Grant type **PKCE**. Authorization URL `https://x.com/i/oauth2/authorize`, access token URL `https://api.x.com/2/oauth2/token`.
2. Client ID and Secret come from the X Developer Console (User authentication settings: *Read and write*, type *Web App*).
3. Scope: `tweet.read tweet.write users.read media.write offline.access`.
4. Add n8n's **OAuth Redirect URL** as a Callback URI in the X app: `https://<railway-domain>/rest/oauth2-credential/callback`. If the credential shows `localhost`, `WEBHOOK_URL` / `N8N_EDITOR_BASE_URL` are missing.
5. Click *Connect* while logged in as the **RebuttalX** X account.

### Settings: Option A, Railway service variables read via `$env` (recommended)

Add these next to the n8n variables in §2, with `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`. n8n Variables (`$vars`) also work and take precedence, but they're a licensed feature on self-hosted n8n.

| Variable | Required | Notes |
|---|---|---|
| `TG_SITE_URL` | ✅ | Public base URL of the Next.js app, e.g. `https://rebuttalx.vercel.app`. No trailing slash. |
| `N8N_OUTBOUND_SECRET` | ✅ | **Same value** as Next.js `N8N_OUTBOUND_SECRET`. Verifies requests from Next.js. |
| `N8N_CALLBACK_SECRET` | ✅ | **Same value** as Next.js `N8N_CALLBACK_SECRET`. Signs callbacks. Use a different value from the outbound secret. |
| `SUPABASE_URL` | ✅ (01) | `https://<project-ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | ✅ (01) | The **publishable** key only. Never the secret key. |
| `TG_MAX_VIDEO_BYTES` | – | In-memory video cap. Default and maximum `26214400` (25 MB). See §2. |
| `OPENAI_MODEL_VISION` / `OPENAI_MODEL_TEXT` / `OPENAI_MODEL_TRANSCRIBE` | – | Default `gpt-4.1-mini` / `gpt-4.1-mini` / `gpt-4o-mini-transcribe`. |
| `X_POST_MAX_CHARS` | – | Default `280`. Keep it equal to the Next.js value. |
| `X_ACCOUNT_HANDLE` | – | Used to build published URLs, e.g. `RebuttalX`. |
| `X_LOOKUP_USER_TARGETS` | – | `false` (default) skips the X read when the submitter gave the post URL/ID. |
| `X_MONITOR_QUERIES` | (03) | X search queries separated by `||`. When empty, the monitor does nothing and spends no credits. Each query may start with a scope tag, `[region=west-africa;country=NG;lang=en]`, which sets the region, country and language of the resulting case (see §2a below). |
| `X_MONITOR_MAX_QUERIES` / `X_MONITOR_MAX_RESULTS` | – | Default `3` / `10`. Results are clamped to 10–25 per search: every returned post is billed. |
| `X_MONITOR_INTERVAL_HOURS` | – | Real searches at most every N hours. Default `6`, clamped to 4–24. The trigger ticks hourly; ticks in between cost nothing. |
| `X_MONITOR_USE_DEFAULT_QUERIES` | – | `true` uses the built-in pan-African query set: one query per canonical category, each ≤ 512 chars with `-is:retweet`. It's used only when `X_MONITOR_QUERIES` is empty. Default `false`, so the monitor does nothing. |
| `X_MONITOR_EXPAND_AUTHORS` | – | `true` also fetches author handles. Pay-per-use bills each user object (about 2× a post), so the default is `false`; links then use `x.com/i/status/<id>`. |
| `X_COST_PER_POST_READ_USD` / `X_COST_PER_USER_READ_USD` | – | Cost estimate used by workflow 03's run log. Defaults `0.005` / `0.010`; update them when X's prices change. |
| `TG_ALERT_TELEGRAM_CHAT_ID` | – | Telegram chat or channel ID for staff alerts. Needs the Telegram credential. |
| `REBUTTALX_SITE_URL` / `NEXT_PUBLIC_SITE_URL` / `REBUTTALX_CALLBACK_URL` | – | Aliases for `TG_SITE_URL`. For `REBUTTALX_CALLBACK_URL` only the origin is used. |
| `X_MONITOR_MIN_CLUSTER` / `X_MONITOR_MAX_CLUSTERS` | – | Default `2` / `5`. |
| `X_COST_PER_READ_USD` / `X_COST_PER_POST_USD` | – | Optional per-request cost estimates (workflows 01/02) for `audit_workflow_logs.x_api_cost_usd`. |
| `TG_ALERT_WEBHOOK_URL` | – | Slack / Mattermost / Discord incoming webhook for **all** staff alerts. The workflows send `{text, content}`. |
| `TG_ALERT_EMAIL_TO` / `TG_ALERT_EMAIL_FROM` | – | Address(es) for **urgent** alerts only: critical/high narratives and escalations, publish failures, budget exhaustion, workflow errors. Needs the SMTP credential. |

**Who can see these:** with env access unblocked, anyone who can edit workflows can read **every** service variable through `$env`. That includes `N8N_ENCRYPTION_KEY` and the database password, not just the settings above. Keep n8n editor accounts to trusted admins. If that's not acceptable, use Option B and set `N8N_BLOCK_ENV_ACCESS_IN_NODE=true`.

### Settings: Option B, baked private copy (env access blocked)

1. Copy `n8n/config.example.json` to `n8n/config.local.json` and fill in the values. That file is gitignored.
2. Run `node n8n/scripts/build-workflows.mjs --config n8n/config.local.json`. It writes a **private** copy to `n8n/workflows/local/` (gitignored), with the settings embedded in each Code node.
3. Import those files instead of the committed ones.

Treat that copy like a password: don't commit it, share it or post it. Rotate the secrets if it leaks. Workflow JSON isn't encrypted the way Credentials are. Re-run the command whenever a setting changes, and re-import.

The daily X caps `X_MAX_READS_PER_DAY` / `X_MAX_POSTS_PER_DAY` are set in **Next.js** (Vercel / `.env.local`), not in n8n. See §5.

## 4. Import and activate (n8n editor on Railway)

1. Deploy n8n on Railway with a Postgres service and the §2 variables. Open `https://<railway-domain>/` and create the owner account.
   **Workflows → Add workflow → ⋯ → Import from File**, once for each of the **four** JSON files: the committed ones with Option A, or the `local/` ones with Option B.
2. Open each HTTP node with a ⚠️ credential badge and select the matching credential from §3.
3. Open **04 Error handler** and save it; it doesn't need activating. In each of 01, 02 and 03, go to **⋯ → Settings → Error workflow** and select *RebuttalX 04 · Error handler*, then save.
4. Activate workflows 01–03 (toggle top right). Open each Webhook node → **Production URL** and copy it into the Next.js environment (Vercel → Settings → Environment Variables, and `.env.local` for development):
   ```bash
   N8N_WEBHOOK_INTAKE_URL=https://<railway-domain>/webhook/tg247/case-intake
   N8N_WEBHOOK_HITL_DECISION_URL=https://<railway-domain>/webhook/tg247/rebuttal-decision
   N8N_WEBHOOK_ESCALATION_URL=https://<railway-domain>/webhook/tg247/escalation
   N8N_WEBHOOK_FEEDBACK_URL=https://<railway-domain>/webhook/tg247/feedback
   N8N_WEBHOOK_SUBMITTER_REVIEW_URL=https://<railway-domain>/webhook/tg247/submitter-review   # optional
   N8N_OUTBOUND_SECRET=<same as n8n>
   N8N_CALLBACK_SECRET=<same as n8n>
   ```
   Redeploy on Vercel, or restart `npm run dev`.
5. Check the callback path (Next.js side):
   ```bash
   node --env-file=.env.local n8n/scripts/send-test-callback.mjs https://<site>
   ```
   Expect `200 {"ok":true…}`, then `200 {"duplicate":true…}`.
   Check the n8n side with an unsigned request: `curl -i -X POST https://<railway-domain>/webhook/tg247/feedback -d '{}'` should answer `401`. A `404` means the workflow isn't active or the path differs; a 5xx mentioning `crypto` means `NODE_FUNCTION_ALLOW_BUILTIN` is missing.
6. **Redeploy test:** redeploy the Railway service once. Workflows, credentials and the active toggles should all survive. If they don't, Postgres or `N8N_ENCRYPTION_KEY` isn't configured.
7. End to end: submit a test case on `/submit` using **sample, non-sensitive data**. In n8n → **Executions**, watch workflow 01. In the app, the case moves through Analyzed → Target Resolved → Fact-Checking → Awaiting Human Approval, and the draft appears in `/review`. Approve it to trigger 02.

Generate each secret (and `N8N_ENCRYPTION_KEY`) in your own terminal, never in a shared chat:
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

## 4a. Publish checklist: workflow 03 (Scheduled X Monitor & Alerts)

`RebuttalX - 03 Scheduled X Monitor & Alerts` imports **inactive** (`active: false`), so nothing calls X until you publish it. The setup sticky note on the canvas repeats this list.

**Why some of the requested settings are different:**
- **No `X_BEARER_TOKEN` variable:** the X token lives in the encrypted credential *RebuttalX X App Bearer (reads)*, not in a Railway variable. With env access on, every editor can read all variables, while Credentials are encrypted.
- **No `N8N_WEBHOOK_SECRET`:** callbacks are signed exactly as `/api/webhooks/n8n/callback` verifies them, with `X-TG-Timestamp` plus `X-TG-Signature: sha256=<hex HMAC-SHA256(N8N_CALLBACK_SECRET, "<ts>.<raw body>")>`.

**Steps:**
1. **Credentials:** *RebuttalX X App Bearer (reads)* and *RebuttalX OpenAI (Bearer)*. Optional: SMTP and Telegram.
2. **Railway variables:**
   - `TG_SITE_URL` (or an alias).
   - `N8N_OUTBOUND_SECRET` and `N8N_CALLBACK_SECRET`, the same values as in Vercel.
   - `X_MONITOR_QUERIES`, **or** `X_MONITOR_USE_DEFAULT_QUERIES=true`.
   - Instance settings: `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` and `NODE_FUNCTION_ALLOW_BUILTIN=crypto`.
   - Optional alerts: `TG_ALERT_WEBHOOK_URL`, `TG_ALERT_TELEGRAM_CHAT_ID`, `TG_ALERT_EMAIL_TO`.
3. **Vercel:** set `X_MAX_READS_PER_DAY`. Workflow 03 asks `/api/webhooks/n8n/budget` before every search batch.
4. **Dry run:** temporarily set `X_MONITOR_MAX_QUERIES=1`, then open the workflow and click **Execute workflow** once. A manual run skips the interval gate, but not a rate-limit cooldown. Check under **Executions** that:
   - `X recent search` ran once, with `max_results` ≤ 25 in the URL;
   - `POST callback` answered **200** (the `workflow.log` run entry);
   - `Build monitor log + alerts` shows `x_api_calls: 1` and a cost estimate.
5. **Restore** `X_MONITOR_MAX_QUERIES` (default 3), then **Activate**. Real searches start at the next hourly tick after the interval (default 6 h).

**Credit guardrails:**
- At most `X_MONITOR_MAX_QUERIES` × `X_MONITOR_MAX_RESULTS` posts per run, with the default 3 × 10 = 30 posts. That's about $0.15 per run and $0.60 per day at $0.005 per post read, before the `X_MAX_READS_PER_DAY` cap.
- Queries over 512 characters are skipped.
- `-is:retweet` is always added.
- `since_id` per query means only new posts are paid for.
- Posts already stored or seen (Supabase lookup plus 5,000 remembered IDs) are never re-processed.

**Rate limits:**
- An HTTP 429, or `x-rate-limit-remaining: 0`, stops further X calls in that run and sets a cooldown until `x-rate-limit-reset` (15 minutes if the header is missing).
- The run is logged with the reset time, and one non-urgent notice is posted.
- The HTTP node never retries, so there's no tight loop.

**Alert dedupe:** high or critical alerts are sent only when Next.js actually **opened a new case** (`case_created: true` in the callback response). Each cluster alerts at most once (500 cluster keys are remembered).

## 5. X API credit and rate-limit safeguards

- **Shared daily budget.** Before any X read or post batch, the workflows call `POST /api/webhooks/n8n/budget`.
  - Next.js totals today's (UTC) `x_api_calls` from `audit_workflow_logs`: `POST /2/tweets` counts as posts, other X endpoints as reads, and media uploads are excluded.
  - It compares them with `X_MAX_READS_PER_DAY` / `X_MAX_POSTS_PER_DAY`.
  - When exhausted:
    - target resolution falls back to reviewer confirmation;
    - publishing leaves the draft **Queued** and alerts staff;
    - the monitor skips the run.
- **Monitor dedupe before scoring:** fetched IDs are checked against `x_posts` via `POST /api/webhooks/n8n/lookup` (a database read, no X credits). Posts already stored or rebutted are skipped, then the workflow's own memory of 5,000 seen IDs is applied.
- **Reads avoided:**
  - A user-supplied post URL/ID means no lookup.
  - Capture IDs are looked up in **one** batched `GET /2/tweets?ids=…` call.
  - Search only runs with a handle plus a snippet.
  - The monitor uses `since_id` and remembers up to 5,000 seen IDs.
- **Every X call is logged** via `workflow.log` (`x_api_endpoint`, `x_api_calls`, optional cost). The *X Quote-Post Publication & Outreach* report sums them.
- **429:** publishing is **not** retried automatically. It's logged with `x-rate-limit-reset`, the draft stays Queued, and staff re-run the execution from n8n → Executions after the reset. Callback POSTs to Next.js retry 3× with a 5 s wait.
- **Quote restrictions:**
  - Only the reviewer-approved `fallback_mode` is used: `reply`, or `standalone_with_archive` with the archived capture image.
  - With `none`, the workflow reports `failed_quote_restricted`. Next.js flags the post, moves the case back to *Awaiting Human Approval* and opens a new pending draft version.

## 6. Known limits (by design, free-tier first)

- **Media on X:** only images (≤ 5 MB) are uploaded, through the one-shot `POST /2/media/upload`. X doesn't allow media on a quote post, so approved media go on the first thread reply, or a media-only reply.
- **Submitter notifications:** n8n receives no contact PII by contract. Staff alerts go to `TG_ALERT_WEBHOOK_URL`. Submitter emails (`notify_opt_in`) belong to Next.js (roadmap S5).
- **No submitter identity reaches OpenAI.** Prompts treat all case material as untrusted data, and drafts rebut claims, never people, with no @mentions.
