// Shared building blocks for the RebuttalX n8n workflow generator.
// Run `node n8n/scripts/build-workflows.mjs` to regenerate n8n/workflows/*.json.

import { createHash } from "node:crypto";

/** Deterministic UUID-shaped id, so regenerating does not churn node ids. */
export function stableId(seed) {
  const h = createHash("sha1").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Placeholder credentials: n8n asks you to pick the real ones after import. */
export const CREDS = {
  openai: { httpHeaderAuth: { id: "rebuttalx-openai", name: "RebuttalX OpenAI (Bearer)" } },
  xBearer: { httpHeaderAuth: { id: "rebuttalx-x-bearer", name: "RebuttalX X App Bearer (reads)" } },
  xUser: { oAuth2Api: { id: "rebuttalx-x-oauth2", name: "RebuttalX X OAuth2 User (posts)" } },
};

export class Workflow {
  constructor(name, slug) {
    this.name = name;
    this.slug = slug;
    this.nodes = [];
    this.connections = {};
  }

  add(name, type, typeVersion, parameters, position, extra = {}) {
    if (this.nodes.some((n) => n.name === name)) throw new Error(`Duplicate node name: ${name}`);
    this.nodes.push({ id: stableId(`${this.slug}:${name}`), name, type, typeVersion, position, parameters, ...extra });
    return name;
  }

  connect(from, to, output = 0, input = 0) {
    if (!this.nodes.some((n) => n.name === from)) throw new Error(`Unknown source node: ${from}`);
    if (!this.nodes.some((n) => n.name === to)) throw new Error(`Unknown target node: ${to}`);
    const c = (this.connections[from] ??= { main: [] });
    while (c.main.length <= output) c.main.push([]);
    c.main[output].push({ node: to, type: "main", index: input });
  }

  toJSON() {
    return {
      name: this.name,
      nodes: this.nodes,
      connections: this.connections,
      active: false,
      settings: { executionOrder: "v1", saveManualExecutions: true, callerPolicy: "workflowsFromSameOwner" },
      pinData: {},
      meta: { templateCredsSetupCompleted: false },
      tags: [],
    };
  }
}

// ---------------------------------------------------------------------------
// Node helpers
// ---------------------------------------------------------------------------

export const webhook = (wf, name, path, pos) =>
  wf.add(name, "n8n-nodes-base.webhook", 2, { httpMethod: "POST", path, responseMode: "responseNode", options: { rawBody: true } }, pos, {
    webhookId: stableId(`${wf.slug}:webhook:${path}`),
  });

export const code = (wf, name, jsCode, pos, extra = {}) => wf.add(name, "n8n-nodes-base.code", 2, { jsCode }, pos, extra);

export const respond = (wf, name, status, bodyExpr, pos) =>
  wf.add(name, "n8n-nodes-base.respondToWebhook", 1.1, { respondWith: "json", responseBody: bodyExpr, options: { responseCode: status } }, pos);

/** IF on a boolean expression (strict). */
export const ifTrue = (wf, name, expr, pos) =>
  wf.add(
    name,
    "n8n-nodes-base.if",
    2,
    {
      conditions: {
        options: { caseSensitive: true, leftValue: "", typeValidation: "loose" },
        conditions: [{ id: stableId(`${wf.slug}:${name}:c`), leftValue: expr, rightValue: true, operator: { type: "boolean", operation: "true", singleValue: true } }],
        combinator: "and",
      },
      options: {},
    },
    pos,
  );

/** Switch on a string expression; outputs in the order of `values`, plus a fallback output. */
export const switchOn = (wf, name, expr, values, pos) =>
  wf.add(
    name,
    "n8n-nodes-base.switch",
    3,
    {
      rules: {
        values: values.map((v) => ({
          conditions: {
            options: { caseSensitive: true, leftValue: "", typeValidation: "strict" },
            conditions: [{ id: stableId(`${wf.slug}:${name}:${v}`), leftValue: expr, rightValue: v, operator: { type: "string", operation: "equals" } }],
            combinator: "and",
          },
          renameOutput: true,
          outputKey: v,
        })),
      },
      options: { fallbackOutput: "extra" },
    },
    pos,
  );

export const loop = (wf, name, pos) => wf.add(name, "n8n-nodes-base.splitInBatches", 3, { batchSize: 1, options: {} }, pos);

const FULL_RESPONSE = { response: { response: { fullResponse: true, neverError: true } } };

/**
 * Signed POST to Next.js. Input items carry {url, body, ts, sig} built by
 * signed() in a Code node; the raw body is sent byte-for-byte as signed.
 * Sequential (batch size 1) so status events arrive in order.
 */
export const signedPost = (wf, name, pos, extra = {}) =>
  wf.add(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method: "POST",
      url: "={{ $json.url }}",
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: "X-TG-Timestamp", value: "={{ $json.ts }}" },
          { name: "X-TG-Signature", value: "={{ $json.sig }}" },
        ],
      },
      sendBody: true,
      contentType: "raw",
      rawContentType: "application/json",
      body: "={{ $json.body }}",
      options: { ...FULL_RESPONSE, timeout: 20000, batching: { batch: { batchSize: 1, batchInterval: 250 } } },
    },
    pos,
    { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, ...extra },
  );

/** JSON POST with a credential; request body taken from $json.request. */
export const jsonPost = (wf, name, url, cred, pos, extra = {}) =>
  wf.add(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method: "POST",
      url,
      authentication: "genericCredentialType",
      genericAuthType: Object.keys(cred)[0],
      sendBody: true,
      specifyBody: "json",
      jsonBody: "={{ JSON.stringify($json.request) }}",
      options: { ...FULL_RESPONSE, timeout: 120000 },
    },
    pos,
    { credentials: cred, ...extra },
  );

export const getWithCred = (wf, name, urlExpr, cred, pos, extra = {}) =>
  wf.add(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    { method: "GET", url: urlExpr, authentication: "genericCredentialType", genericAuthType: Object.keys(cred)[0], options: { ...FULL_RESPONSE, timeout: 30000 } },
    pos,
    { credentials: cred, ...extra },
  );

export const downloadFile = (wf, name, urlExpr, pos) =>
  wf.add(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    { method: "GET", url: urlExpr, options: { response: { response: { responseFormat: "file", outputPropertyName: "data" } }, timeout: 120000 } },
    pos,
    { onError: "continueRegularOutput" },
  );

/** Urgent alert email via an SMTP credential (no mailer is assumed on the instance). */
export const emailSend = (wf, name, pos) =>
  wf.add(
    name,
    "n8n-nodes-base.emailSend",
    2.1,
    { fromEmail: "={{ $json.email_from }}", toEmail: "={{ $json.email_to }}", subject: "={{ $json.subject }}", emailFormat: "text", text: "={{ $json.text }}", options: {} },
    pos,
    { credentials: { smtp: { id: "rebuttalx-smtp", name: "RebuttalX SMTP (alerts)" } }, onError: "continueRegularOutput" },
  );

/** Routes Code-node output: signed callbacks → Next.js, chat alerts → webhook, urgent → email. */
export const ROUTE_EXPR = "={{ $json.kind || 'callback' }}";
export const ROUTE_VALUES = ["callback", "chat", "email", "telegram"];

/**
 * Optional Telegram alert (n8n Telegram node + encrypted "telegramApi"
 * credential). Items only arrive here when TG_ALERT_TELEGRAM_CHAT_ID is set.
 */
export const telegramSend = (wf, name, pos) =>
  wf.add(
    name,
    "n8n-nodes-base.telegram",
    1.2,
    { chatId: "={{ $json.chat_id }}", text: "={{ $json.text }}", additionalFields: { disable_web_page_preview: true, appendAttribution: false } },
    pos,
    { credentials: { telegramApi: { id: "rebuttalx-telegram", name: "RebuttalX Telegram bot (alerts)" } }, onError: "continueRegularOutput" },
  );

/** Slack/Mattermost/Discord-compatible incoming webhook: {text, content}. */
export const alertPost = (wf, name, pos) =>
  wf.add(
    name,
    "n8n-nodes-base.httpRequest",
    4.2,
    {
      method: "POST",
      url: "={{ $json.alert_url }}",
      sendBody: true,
      specifyBody: "json",
      jsonBody: "={{ JSON.stringify({ text: $json.text, content: $json.text }) }}",
      options: { timeout: 15000 },
    },
    pos,
    { onError: "continueRegularOutput" },
  );

// ---------------------------------------------------------------------------
// Code-node JavaScript snippets (plain strings: no template literals inside)
// ---------------------------------------------------------------------------

/**
 * Values baked into every Code node by `build-workflows.mjs --config <file>`
 * (fallback when neither Variables nor $env can be used). Empty in the committed JSON.
 */
let BAKED = {};
export function setBakedConfig(obj) {
  BAKED = obj;
}

/**
 * Config reader. Order: n8n Variables ($vars; licensed feature) → instance
 * environment ($env; on Railway set N8N_BLOCK_ENV_ACCESS_IN_NODE=false) →
 * baked config → default. Works unchanged on Railway, other self-hosts and n8n Cloud.
 */
export const CFG = () =>
  String.raw`
const TG_BAKED = ${JSON.stringify(BAKED)};
function cfg(k, d) {
  try { if (typeof $vars !== 'undefined' && $vars && $vars[k] !== undefined && $vars[k] !== '') return String($vars[k]); } catch (e) {}
  try { const v = $env[k]; if (v !== undefined && v !== null && v !== '') return String(v); } catch (e) {}
  if (TG_BAKED[k] !== undefined && TG_BAKED[k] !== '') return String(TG_BAKED[k]);
  return d;
}
`;

/** Envelope + HMAC signing for n8n -> Next.js (N8N_CALLBACK_SECRET). */
export const SIGN = (workflowName) => String.raw`
const crypto = require('crypto');
const WF = '${workflowName}';
const CONTRACT = '2026-12-01';
// Next.js base URL. TG_SITE_URL is canonical; RebuttalX aliases accepted.
function siteBase() {
  const direct = cfg('TG_SITE_URL', '') || cfg('REBUTTALX_SITE_URL', '') || cfg('NEXT_PUBLIC_SITE_URL', '');
  if (direct) return direct.replace(/\/+$/, '');
  const cb = cfg('REBUTTALX_CALLBACK_URL', '');
  if (cb) { try { return new URL(cb).origin; } catch (e) {} }
  return '';
}
const SITE = siteBase();
function envelope(event, data) {
  return { event: event, contract_version: CONTRACT, event_id: crypto.randomUUID(), occurred_at: new Date().toISOString(), data: data };
}
function signed(obj, path) {
  if (!SITE) throw new Error('TG_SITE_URL is not configured');
  const secret = cfg('N8N_CALLBACK_SECRET', '');
  if (!secret) throw new Error('N8N_CALLBACK_SECRET is not configured');
  const body = JSON.stringify(obj);
  const ts = Math.floor(Date.now() / 1000);
  const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(ts + '.' + body).digest('hex');
  return { url: SITE + (path || '/api/webhooks/n8n/callback'), body: body, ts: String(ts), sig: sig, event: obj.event, event_id: obj.event_id };
}
function logEntry(caseId, step, action, status, extra) {
  extra = extra || {};
  return {
    case_id: caseId || null,
    entity_type: extra.entity_type || null,
    entity_id: extra.entity_id || null,
    n8n_execution_id: String($execution.id),
    n8n_workflow: WF,
    workflow_step: step,
    action: action,
    status: status,
    x_api_endpoint: extra.x_api_endpoint || null,
    x_api_calls: extra.x_api_calls || 0,
    x_api_cost_usd: extra.x_api_cost_usd === undefined ? null : extra.x_api_cost_usd,
    details: extra.details || {},
    error_message: extra.error_message ? String(extra.error_message).slice(0, 2000) : null
  };
}
function xCost(kind, n) {
  const v = parseFloat(cfg(kind === 'post' ? 'X_COST_PER_POST_USD' : 'X_COST_PER_READ_USD', ''));
  return Number.isFinite(v) ? Math.round(v * n * 10000) / 10000 : null;
}
// Staff alerts: chat webhook for every alert, email only for urgent ones.
// Contact data never appears here (payloads carry profile IDs only).
function alertItems(text, urgent) {
  const out = [];
  const t = String(text).slice(0, 3500);
  const url = cfg('TG_ALERT_WEBHOOK_URL', '');
  if (url) out.push({ kind: 'chat', alert_url: url, text: t });
  const to = cfg('TG_ALERT_EMAIL_TO', '');
  if (urgent && to) out.push({ kind: 'email', email_to: to, email_from: cfg('TG_ALERT_EMAIL_FROM', to), subject: '[RebuttalX] ' + t.split('\n')[0].slice(0, 120), text: t });
  // Optional Telegram (bot token lives in the "RebuttalX Telegram bot" credential).
  const tg = cfg('TG_ALERT_TELEGRAM_CHAT_ID', '');
  if (tg) out.push({ kind: 'telegram', chat_id: tg, text: t.slice(0, 4000) });
  return out;
}
`;

/**
 * Verifies a Next.js -> n8n webhook (N8N_OUTBOUND_SECRET) against the RAW body
 * (Webhook node option "Raw Body" puts it in binary property "data").
 */
export const VERIFY = (expectedEvent) =>
  CFG() +
  String.raw`
const crypto = require('crypto');
const EXPECTED = '${expectedEvent}';
const item = $input.first();
let raw = null;
try { raw = (await this.helpers.getBinaryDataBuffer(0, 'data')).toString('utf8'); } catch (e) {
  if (item.binary && item.binary.data && item.binary.data.data) raw = Buffer.from(item.binary.data.data, 'base64').toString('utf8');
}
const headers = item.json.headers || {};
const ts = parseInt(headers['x-tg-timestamp'] || '', 10);
const sig = String(headers['x-tg-signature'] || '');
const secret = cfg('N8N_OUTBOUND_SECRET', '');
let valid = false;
let reason = 'ok';
if (!secret) reason = 'N8N_OUTBOUND_SECRET is not configured in n8n';
else if (raw === null) reason = 'raw body unavailable (enable Raw Body on the Webhook node)';
else if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) reason = 'missing or stale X-TG-Timestamp';
else {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(ts + '.' + raw).digest('hex');
  valid = expected.length === sig.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
  if (!valid) reason = 'bad X-TG-Signature';
}
let payload = null;
if (valid) {
  try { payload = JSON.parse(raw); } catch (e) { valid = false; reason = 'body is not JSON'; }
}
if (valid && (payload.event !== EXPECTED || payload.contract_version !== '2026-12-01')) {
  valid = false;
  reason = 'unexpected event or contract_version';
}
return [{ json: { valid: valid, reason: reason, event_id: payload && payload.event_id ? payload.event_id : null, payload: valid ? payload : null } }];
`;

export const RESPOND_202 = "={{ JSON.stringify({ ok: true, event_id: $json.event_id, execution_id: String($execution.id) }) }}";
export const RESPOND_401 = "={{ JSON.stringify({ ok: false, error: $json.reason }) }}";

/** Builds a signed x_budget.check for POST /api/webhooks/n8n/budget. */
export const BUDGET = (workflowName, kind, requestedExpr) =>
  CFG() +
  SIGN(workflowName) +
  String.raw`
const requested = Math.max(1, Math.min(100, Number(${requestedExpr}) || 1));
return [{ json: signed(envelope('x_budget.check', { n8n_workflow: WF, kind: '${kind}', requested: requested }), '/api/webhooks/n8n/budget') }];
`;

export const BUDGET_OK = "={{ $json.statusCode === 200 && $json.body && $json.body.allowed === true }}";
