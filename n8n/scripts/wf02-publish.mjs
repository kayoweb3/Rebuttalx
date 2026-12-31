import {
  BUDGET, BUDGET_OK, CFG, CREDS, RESPOND_202, RESPOND_401, SIGN, VERIFY, Workflow,
  alertPost, telegramSend, emailSend, ROUTE_EXPR, ROUTE_VALUES, code, downloadFile, ifTrue, jsonPost, loop, respond, signedPost, switchOn, webhook,
} from "./lib.mjs";

const WF = "tg247-publish";

const X_TWEETS = "https://api.x.com/2/tweets";

export function buildPublish() {
  const wf = new Workflow("RebuttalX 02 · HITL decision → X quote-post publish", "wf02");

  webhook(wf, "Decision webhook", "tg247/rebuttal-decision", [0, 300]);
  code(wf, "Verify signature", VERIFY("rebuttal.decision"), [220, 300]);
  ifTrue(wf, "Signature valid?", "={{ $json.valid }}", [440, 300]);
  respond(wf, "Respond 202 Accepted", 202, RESPOND_202, [660, 200]);
  respond(wf, "Respond 401", 401, RESPOND_401, [660, 420]);
  wf.connect("Decision webhook", "Verify signature");
  wf.connect("Verify signature", "Signature valid?");
  wf.connect("Signature valid?", "Respond 202 Accepted", 0);
  wf.connect("Signature valid?", "Respond 401", 1);

  // ---- HITL gate (third enforcement point after the DB trigger and zod) -------
  code(
    wf,
    "HITL gate",
    CFG() +
      String.raw`
const d = $('Verify signature').first().json.payload.data;
const p = d.publish;
const MAX = parseInt(cfg('X_POST_MAX_CHARS', '280'), 10);
function xLen(s) { return String(s).replace(/https?:\/\/\S+/g, '01234567890123456789012').length; }
let reason = null;
if (d.decision !== 'approved' && d.decision !== 'edited_and_approved') reason = 'Decision "' + d.decision + '" never publishes';
else if (!p || typeof p.main_text !== 'string' || !p.main_text.trim()) reason = 'Approved decision without a publish block';
else if (!p.quoted_post_id && p.fallback_mode !== 'standalone_with_archive') reason = 'No quoted_post_id and no approved standalone fallback';
else if (!p.quoted_post_id && !p.archive_media) reason = 'Standalone fallback approved without archive media';
else if ([p.main_text].concat(p.thread_replies).some(function (t) { return xLen(t) > MAX; })) reason = 'Text exceeds X_POST_MAX_CHARS (' + MAX + ')';
const uploads = [];
if (!reason) {
  const imgs = (p.media || []).filter(function (m) { return /^image\/(png|jpeg|webp|gif)$/.test(m.mime_type) && m.size_bytes <= 5 * 1024 * 1024; });
  imgs.slice(0, 4).forEach(function (m) { uploads.push({ purpose: 'attach', media_id: m.media_id, url: m.signed_url, mime: m.mime_type }); });
  // Archived capture is only used by the standalone fallback (never quoted/republished otherwise).
  if (p.fallback_mode === 'standalone_with_archive' && p.archive_media && /^image\//.test(p.archive_media.mime_type)) {
    uploads.push({ purpose: 'archive', media_id: p.archive_media.media_id, url: p.archive_media.signed_url, mime: p.archive_media.mime_type });
  }
}
return [{ json: { publish: !reason, reason: reason, decision: d.decision, case_id: d.case_id, draft_id: d.draft_id,
  uploads: uploads, skipped_media: p ? (p.media || []).length - uploads.filter(function (u) { return u.purpose === 'attach'; }).length : 0,
  posts_needed: p ? 1 + p.thread_replies.length + 1 : 0 } }];
`,
    [880, 200],
  );
  wf.connect("Respond 202 Accepted", "HITL gate");
  ifTrue(wf, "Publish?", "={{ $json.publish }}", [1100, 200]);
  wf.connect("HITL gate", "Publish?");

  // Non-publishing decisions (rejected / needs_more_evidence) or blocked approvals.
  code(
    wf,
    "Log non-publishing decision",
    CFG() + SIGN(WF) +
      String.raw`
const g = $input.first().json;
const d = $('Verify signature').first().json.payload.data;
const blocked = g.decision === 'approved' || g.decision === 'edited_and_approved';
const out = [{ json: signed(envelope('workflow.log', { entries: [logEntry(g.case_id, 'hitl', blocked ? 'publish.blocked' : 'hitl.decision.received', blocked ? 'failed' : 'success', {
  entity_type: 'rebuttal_draft', entity_id: g.draft_id, error_message: blocked ? g.reason : null, details: { decision: g.decision, reason: g.reason } })] })) }];
alertItems((blocked ? '⚠️ Publish blocked for ' : 'ℹ️ HITL decision for ') + d.case_ref + ': ' + g.decision + (blocked ? ' (' + g.reason + ')' : '') + (d.reviewer_notes ? ' · Notes: ' + d.reviewer_notes.slice(0, 300) : ''), blocked).forEach(function (a) { out.push({ json: a }); });
return out;
`,
    [1320, 420],
  );
  wf.connect("Publish?", "Log non-publishing decision", 1);
  switchOn(wf, "Route outbound (decision)", ROUTE_EXPR, ROUTE_VALUES, [1540, 420]);
  signedPost(wf, "POST decision log", [1760, 360], { onError: "continueRegularOutput" });
  alertPost(wf, "Send staff alert (decision)", [1760, 500]);
  wf.connect("Log non-publishing decision", "Route outbound (decision)");
  wf.connect("Route outbound (decision)", "POST decision log", 0);
  wf.connect("Route outbound (decision)", "Send staff alert (decision)", 1);
  emailSend(wf, "Send alert email (decision)", [1760, 640]);
  wf.connect("Route outbound (decision)", "Send alert email (decision)", 2);
  telegramSend(wf, "Send Telegram alert (decision)", [1760, 780]);
  wf.connect("Route outbound (decision)", "Send Telegram alert (decision)", 3);

  // ---- Post budget ---------------------------------------------------------------
  code(wf, "Build budget check (post)", BUDGET(WF, "post", "$input.first().json.posts_needed"), [1320, 100]);
  signedPost(wf, "POST budget check", [1540, 100], { onError: "continueRegularOutput" });
  ifTrue(wf, "Post budget OK?", BUDGET_OK, [1760, 100]);
  wf.connect("Publish?", "Build budget check (post)", 0);
  wf.connect("Build budget check (post)", "POST budget check");
  wf.connect("POST budget check", "Post budget OK?");

  code(
    wf,
    "Budget exhausted",
    CFG() + SIGN(WF) +
      String.raw`
const g = $('HITL gate').first().json;
const d = $('Verify signature').first().json.payload.data;
const b = $input.first().json.body || {};
const out = [{ json: signed(envelope('workflow.log', { entries: [logEntry(g.case_id, 'publish', 'x.publish.budget_exhausted', 'failed', {
  entity_type: 'rebuttal_draft', entity_id: g.draft_id, error_message: 'Daily X post budget exhausted (' + (b.used || '?') + '/' + (b.limit || '?') + '). Draft stays Queued; re-run this execution after ' + (b.resets_at || 'the UTC day resets') + '.',
  details: { budget: b } })] })) }];
alertItems('⛔ X post budget exhausted. ' + d.case_ref + ' is approved but NOT published (stays Queued). Resets ' + (b.resets_at || 'at 00:00 UTC') + '.', true).forEach(function (a) { out.push({ json: a }); });
return out;
`,
    [1980, 260],
  );
  wf.connect("Post budget OK?", "Budget exhausted", 1);
  wf.connect("Budget exhausted", "Route outbound (decision)");

  // ---- Media upload (images only; X v2 one-shot upload) ------------------------
  ifTrue(wf, "Has media to upload?", "={{ $('HITL gate').first().json.uploads.length > 0 }}", [1980, 0]);
  wf.connect("Post budget OK?", "Has media to upload?", 0);
  code(
    wf,
    "Mark uploading_media",
    CFG() + SIGN(WF) +
      String.raw`
const g = $('HITL gate').first().json;
const p = $('Verify signature').first().json.payload.data.publish;
return [{ json: signed(envelope('publication.updated', { case_id: g.case_id, n8n_execution_id: String($execution.id), n8n_workflow: WF, draft_id: g.draft_id,
  publication_status: 'uploading_media', quoted_post_id: p.quoted_post_id, published_x_post_id: null, published_thread_ids: [], published_url: null,
  published_at: null, fallback_used: 'none', error: null })) }];
`,
    [2200, -100],
  );
  signedPost(wf, "POST uploading status", [2420, -100], { onError: "continueRegularOutput" });
  code(wf, "Media upload items", String.raw`return $('HITL gate').first().json.uploads.map(function (u) { return { json: u }; });`, [2640, -100], { executeOnce: true });
  loop(wf, "Loop over uploads", [2860, -100]);
  downloadFile(wf, "Download media", "={{ $json.url }}", [3080, -200]);
  wf.add(
    "X media upload",
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method: "POST",
      url: "https://api.x.com/2/media/upload",
      authentication: "genericCredentialType",
      genericAuthType: "oAuth2Api",
      sendBody: true,
      contentType: "multipart-form-data",
      bodyParameters: {
        parameters: [
          { parameterType: "formBinaryData", name: "media", inputDataFieldName: "data" },
          { name: "media_category", value: "tweet_image" },
        ],
      },
      options: { response: { response: { fullResponse: true, neverError: true } }, timeout: 120000 },
    },
    [3300, -200],
    { credentials: CREDS.xUser, onError: "continueRegularOutput" },
  );
  code(
    wf,
    "Record media id",
    String.raw`
const u = $('Loop over uploads').first().json;
const r = $input.first().json || {};
const b = r.body || {};
const id = (b.data && (b.data.id || b.data.media_id)) || b.media_id_string || null;
return [{ json: { _upload: true, purpose: u.purpose, source_media_id: u.media_id, ok: r.statusCode >= 200 && r.statusCode < 300 && !!id, media_id: id ? String(id) : null, statusCode: r.statusCode || null } }];
`,
    [3520, -200],
  );
  wf.connect("Has media to upload?", "Mark uploading_media", 0);
  wf.connect("Mark uploading_media", "POST uploading status");
  wf.connect("POST uploading status", "Media upload items");
  wf.connect("Media upload items", "Loop over uploads");
  wf.connect("Loop over uploads", "Download media", 1);
  wf.connect("Download media", "X media upload");
  wf.connect("X media upload", "Record media id");
  wf.connect("Record media id", "Loop over uploads");

  // ---- Main post -------------------------------------------------------------------
  code(
    wf,
    "Compose main post",
    String.raw`
const p = $('Verify signature').first().json.payload.data.publish;
const recs = $input.all().map(function (i) { return i.json; }).filter(function (j) { return j._upload; });
const attach = recs.filter(function (r) { return r.ok && r.purpose === 'attach'; }).map(function (r) { return r.media_id; }).slice(0, 4);
const archive = (recs.filter(function (r) { return r.ok && r.purpose === 'archive'; })[0] || {}).media_id || null;
const body = { text: p.main_text };
let attempt;
if (p.quoted_post_id) {
  // X: media and quote_tweet_id are mutually exclusive, so media go on the first thread reply.
  body.quote_tweet_id = p.quoted_post_id;
  attempt = 'quote';
} else {
  attempt = 'standalone_with_archive';
  const ids = (archive ? [archive] : []).concat(attach).slice(0, 4);
  if (ids.length) body.media = { media_ids: ids };
}
return [{ json: { request: body, attempt: attempt, attach: attach, archive: archive, upload_calls: recs.length, upload_failures: recs.filter(function (r) { return !r.ok; }).length } }];
`,
    [3080, 100],
  );
  wf.connect("Has media to upload?", "Compose main post", 1);
  wf.connect("Loop over uploads", "Compose main post", 0);
  jsonPost(wf, "Post to X", X_TWEETS, CREDS.xUser, [3300, 100]);
  wf.connect("Compose main post", "Post to X");

  const CLASSIFY = (source) => String.raw`
const r = $input.first().json || {};
const s = r.statusCode || 0;
const b = r.body || {};
const id = b.data && b.data.id ? String(b.data.id) : null;
const msg = JSON.stringify(b.errors || b.detail || b.title || b).slice(0, 600);
let outcome;
if (s >= 200 && s < 300 && id) outcome = 'posted';
else if (s === 429) outcome = 'rate_limited';
else if ((s === 400 || s === 403 || s === 404) && /quot|not allowed|deleted|not found|unavailable|suspended|protected|cannot reply|reply_settings/i.test(msg)) outcome = 'restricted';
else outcome = 'failed';
const deleted = /deleted|not found|unavailable|suspended/i.test(msg);
return [{ json: { outcome: outcome, statusCode: s, id: id, msg: msg, deleted: deleted, source: '${source}',
  rate_limit_reset: r.headers ? (r.headers['x-rate-limit-reset'] || null) : null } }];
`;
  code(wf, "Classify post result", CLASSIFY("main"), [3520, 100]);
  wf.connect("Post to X", "Classify post result");
  switchOn(wf, "Route post outcome", "={{ $json.outcome }}", ["posted", "restricted"], [3740, 100]);
  wf.connect("Classify post result", "Route post outcome");

  // ---- Approved fallback only (never improvised) --------------------------------
  code(
    wf,
    "Compose approved fallback",
    String.raw`
const p = $('Verify signature').first().json.payload.data.publish;
const main = $('Compose main post').first().json;
const c = $input.first().json;
let request = null, mode = p.fallback_mode;
if (main.attempt === 'quote' && mode === 'reply' && !c.deleted) {
  request = { text: p.main_text, reply: { in_reply_to_tweet_id: p.quoted_post_id } };
} else if (main.attempt === 'quote' && mode === 'standalone_with_archive' && main.archive) {
  request = { text: p.main_text, media: { media_ids: [main.archive].concat(main.attach).slice(0, 4) } };
}
return [{ json: { use_fallback: !!request, fallback_mode: request ? mode : 'none', request: request, first: c } }];
`,
    [3960, 160],
  );
  wf.connect("Route post outcome", "Compose approved fallback", 1);
  ifTrue(wf, "Fallback approved?", "={{ $json.use_fallback }}", [4180, 160]);
  wf.connect("Compose approved fallback", "Fallback approved?");
  jsonPost(wf, "Post fallback to X", X_TWEETS, CREDS.xUser, [4400, 100]);
  wf.connect("Fallback approved?", "Post fallback to X", 0);
  code(wf, "Classify fallback result", CLASSIFY("fallback"), [4620, 100]);
  wf.connect("Post fallback to X", "Classify fallback result");
  ifTrue(wf, "Fallback posted?", "={{ $json.outcome === 'posted' }}", [4840, 100]);
  wf.connect("Classify fallback result", "Fallback posted?");

  // ---- Thread replies (each replies to the previous post) ----------------------
  code(
    wf,
    "Plan thread",
    String.raw`
const p = $('Verify signature').first().json.payload.data.publish;
const main = $('Compose main post').first().json;
const fb = $('Classify fallback result').isExecuted && $('Classify fallback result').first().json.outcome === 'posted';
const root = fb ? $('Classify fallback result').first().json.id : $('Classify post result').first().json.id;
const s = $getWorkflowStaticData('global');
s['thread_' + $execution.id] = { root: root, last: root, ids: [], errors: 0 };
const replies = p.thread_replies.map(function (t) { return { text: t, media_ids: [] }; });
// Quote posts cannot carry media: put approved media on the first reply (or a media-only reply).
if (main.attempt === 'quote' && !fb && main.attach.length) {
  if (replies.length) replies[0].media_ids = main.attach;
  else replies.push({ text: null, media_ids: main.attach });
}
if (!replies.length) return [{ json: { none: true, root: root } }];
return replies.map(function (r, i) { return { json: { idx: i, text: r.text, media_ids: r.media_ids, root: root } }; });
`,
    [5060, -40],
  );
  wf.connect("Route post outcome", "Plan thread", 0);
  wf.connect("Fallback posted?", "Plan thread", 0);
  ifTrue(wf, "Has thread replies?", "={{ !$json.none }}", [5280, -40]);
  wf.connect("Plan thread", "Has thread replies?");
  loop(wf, "Loop over replies", [5500, -140]);
  wf.connect("Has thread replies?", "Loop over replies", 0);
  code(
    wf,
    "Reply target",
    String.raw`
const it = $input.first().json;
const st = $getWorkflowStaticData('global')['thread_' + $execution.id];
const request = { reply: { in_reply_to_tweet_id: st.last } };
if (it.text) request.text = it.text;
if (it.media_ids && it.media_ids.length) request.media = { media_ids: it.media_ids };
return [{ json: { request: request, idx: it.idx } }];
`,
    [5720, -240],
  );
  jsonPost(wf, "Post reply to X", X_TWEETS, CREDS.xUser, [5940, -240]);
  code(
    wf,
    "Record reply",
    String.raw`
const st = $getWorkflowStaticData('global')['thread_' + $execution.id];
const r = $input.first().json || {};
const id = r.body && r.body.data && r.body.data.id ? String(r.body.data.id) : null;
if (r.statusCode >= 200 && r.statusCode < 300 && id) { st.last = id; st.ids.push(id); } else { st.errors += 1; }
return [{ json: { ok: !!id, id: id, statusCode: r.statusCode || null } }];
`,
    [6160, -240],
  );
  wf.connect("Loop over replies", "Reply target", 1);
  wf.connect("Reply target", "Post reply to X");
  wf.connect("Post reply to X", "Record reply");
  wf.connect("Record reply", "Loop over replies");

  // ---- Reports back to Next.js -------------------------------------------------------
  code(
    wf,
    "Build success report",
    CFG() + SIGN(WF) +
      String.raw`
const g = $('HITL gate').first().json;
const d = $('Verify signature').first().json.payload.data;
const p = d.publish;
const main = $('Compose main post').first().json;
const key = 'thread_' + $execution.id;
const s = $getWorkflowStaticData('global');
const st = s[key] || { root: null, ids: [], errors: 0 };
delete s[key];
const fbRan = $('Classify fallback result').isExecuted;
const fbPosted = fbRan && $('Classify fallback result').first().json.outcome === 'posted';
const fallbackUsed = fbPosted ? $('Compose approved fallback').first().json.fallback_mode : (main.attempt === 'standalone_with_archive' ? 'standalone_with_archive' : 'none');
const handle = cfg('X_ACCOUNT_HANDLE', 'i').replace(/^@/, '');
const status = st.errors > 0 ? 'partially_posted_thread' : 'posted_quote_post';
const postCalls = 1 + (fbRan ? 1 : 0) + st.ids.length + st.errors;
const execId = String($execution.id);
const out = [
  signed(envelope('publication.updated', { case_id: g.case_id, n8n_execution_id: execId, n8n_workflow: WF, draft_id: g.draft_id,
    publication_status: status, quoted_post_id: p.quoted_post_id, published_x_post_id: st.root, published_thread_ids: st.ids,
    published_url: 'https://x.com/' + handle + '/status/' + st.root, published_at: new Date().toISOString(), fallback_used: fallbackUsed,
    error: st.errors > 0 ? { code: 'thread_partial', message: st.errors + ' thread reply(ies) failed', x_status: null } : null })),
  signed(envelope('workflow.log', { entries: [
    logEntry(g.case_id, 'publish', 'x.publish', 'success', { entity_type: 'rebuttal_draft', entity_id: g.draft_id, x_api_endpoint: 'POST /2/tweets', x_api_calls: postCalls,
      x_api_cost_usd: xCost('post', postCalls), details: { root: st.root, thread: st.ids.length, thread_errors: st.errors, fallback_used: fallbackUsed, skipped_media: g.skipped_media } })
  ].concat(main.upload_calls ? [logEntry(g.case_id, 'publish', 'x.media.upload', main.upload_failures ? 'failed' : 'success', { entity_type: 'rebuttal_draft', entity_id: g.draft_id,
      x_api_endpoint: 'POST /2/media/upload', x_api_calls: main.upload_calls, details: { failures: main.upload_failures } })] : []) }))
].map(function (o) { return { json: o }; });
alertItems('✅ Published rebuttal for ' + d.case_ref + ': https://x.com/' + handle + '/status/' + st.root + (fallbackUsed !== 'none' ? ' (fallback: ' + fallbackUsed + ')' : '') + (st.errors ? ' · ' + st.errors + ' thread reply(ies) failed' : ''), false).forEach(function (a) { out.push({ json: a }); });
return out;
`,
    [6380, 40],
  );
  wf.connect("Loop over replies", "Build success report", 0);
  wf.connect("Has thread replies?", "Build success report", 1);

  code(
    wf,
    "Build failure report",
    CFG() + SIGN(WF) +
      String.raw`
const g = $('HITL gate').first().json;
const d = $('Verify signature').first().json.payload.data;
const p = d.publish;
const first = $('Classify post result').first().json;
const fbRan = $('Classify fallback result').isExecuted;
const last = fbRan ? $('Classify fallback result').first().json : first;
const restricted = first.outcome === 'restricted';
const execId = String($execution.id);
const calls = 1 + (fbRan ? 1 : 0);
const out = [];
if (restricted) {
  // Quote restricted / target deleted and no approved fallback succeeded: Next.js returns the case to review.
  out.push(signed(envelope('publication.updated', { case_id: g.case_id, n8n_execution_id: execId, n8n_workflow: WF, draft_id: g.draft_id,
    publication_status: 'failed_quote_restricted', quoted_post_id: p.quoted_post_id, published_x_post_id: null, published_thread_ids: [], published_url: null,
    published_at: null, fallback_used: fbRan ? $('Compose approved fallback').first().json.fallback_mode : 'none',
    error: { code: first.deleted ? 'target_deleted' : 'quote_restricted', message: last.msg.slice(0, 500), x_status: last.statusCode || null } })));
}
// Rate limits / auth / server errors: the draft stays Queued; staff re-run the execution later.
out.push(signed(envelope('workflow.log', { entries: [logEntry(g.case_id, 'publish', 'x.publish', 'failed', { entity_type: 'rebuttal_draft', entity_id: g.draft_id,
  x_api_endpoint: 'POST /2/tweets', x_api_calls: calls, x_api_cost_usd: xCost('post', calls),
  error_message: (restricted ? 'Quote restricted/unavailable' : last.outcome === 'rate_limited' ? 'Rate limited (429), reset ' + last.rate_limit_reset : 'X error') + ': ' + last.msg,
  details: { first: first.outcome, fallback_attempted: fbRan, status: last.statusCode } })] })));
alertItems('❌ Publish failed for ' + d.case_ref + ' (' + last.outcome + ', HTTP ' + last.statusCode + '). ' + (restricted ? 'Returned to /review.' : 'Draft stays Queued; re-run when X recovers.'), true).forEach(function (a) { out.push(a); });
return out.map(function (o) { return { json: o }; });
`,
    [4400, 360],
  );
  wf.connect("Route post outcome", "Build failure report", 2);
  wf.connect("Fallback approved?", "Build failure report", 1);
  wf.connect("Fallback posted?", "Build failure report", 1);

  switchOn(wf, "Route outbound (result)", ROUTE_EXPR, ROUTE_VALUES, [6600, 200]);
  signedPost(wf, "POST publication callbacks", [6820, 140], { onError: "continueRegularOutput" });
  alertPost(wf, "Send staff alert (result)", [6820, 280]);
  wf.connect("Build success report", "Route outbound (result)");
  wf.connect("Build failure report", "Route outbound (result)");
  wf.connect("Route outbound (result)", "POST publication callbacks", 0);
  wf.connect("Route outbound (result)", "Send staff alert (result)", 1);
  emailSend(wf, "Send alert email (result)", [6820, 420]);
  wf.connect("Route outbound (result)", "Send alert email (result)", 2);
  telegramSend(wf, "Send Telegram alert (result)", [6820, 560]);
  wf.connect("Route outbound (result)", "Send Telegram alert (result)", 3);

  return wf;
}
