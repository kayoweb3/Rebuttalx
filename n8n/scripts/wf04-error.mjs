import { telegramSend, CFG, ROUTE_EXPR, ROUTE_VALUES, SIGN, Workflow, alertPost, code, emailSend, signedPost, switchOn } from "./lib.mjs";

const WF = "tg247-error-handler";

/**
 * Error workflow: set it as "Error workflow" in the settings of 01, 02 and 03.
 * Any execution that fails outright (a thrown Code node, an expired credential,
 * a timeout) is logged to audit_workflow_logs via workflow.log and raises an
 * urgent staff alert. Expected failures (X 403/429, OpenAI errors) are already
 * handled and logged inside the workflows and do not reach this handler.
 */
export function buildErrorHandler() {
  const wf = new Workflow("RebuttalX 04 · Error handler (log failures to Next.js + alert)", "wf04");

  wf.add("Error Trigger", "n8n-nodes-base.errorTrigger", 1, {}, [0, 300]);
  code(
    wf,
    "Build failure log + alert",
    CFG() +
      SIGN(WF) +
      String.raw`
const e = $input.first().json || {};
const ex = e.execution || {};
const tr = e.trigger || {};
const wfInfo = e.workflow || {};
const err = ex.error || tr.error || {};
const message = String(err.message || err.description || 'Unknown error').slice(0, 1500);
const out = [];
try {
  out.push(signed(envelope('workflow.log', { entries: [{
    case_id: null, entity_type: null, entity_id: null,
    n8n_execution_id: String(ex.id || 'trigger-' + Date.now()),
    n8n_workflow: String(wfInfo.name || 'unknown').slice(0, 200),
    workflow_step: 'error_handler', action: 'n8n.workflow.error', status: 'failed',
    x_api_endpoint: null, x_api_calls: 0, x_api_cost_usd: null,
    details: { workflow_id: wfInfo.id || null, last_node: ex.lastNodeExecuted || (tr.error && tr.error.node && tr.error.node.name) || null,
      mode: ex.mode || tr.mode || null, retry_of: ex.retryOf || null, execution_url: ex.url || null, in_trigger: !e.execution },
    error_message: message
  }] })));
} catch (cbErr) {
  // TG_SITE_URL / N8N_CALLBACK_SECRET missing: still alert staff below.
}
alertItems('🛑 n8n workflow failed: ' + (wfInfo.name || 'unknown') + ' · node: ' + (ex.lastNodeExecuted || 'trigger') + '\n' + message +
  (ex.url ? '\nExecution: ' + ex.url : ''), true).forEach(function (a) { out.push(a); });
return out.map(function (o) { return { json: o }; });
`,
    [220, 300],
  );
  wf.connect("Error Trigger", "Build failure log + alert");
  switchOn(wf, "Route outbound", ROUTE_EXPR, ROUTE_VALUES, [440, 300]);
  wf.connect("Build failure log + alert", "Route outbound");
  signedPost(wf, "POST failure log", [660, 160], { onError: "continueRegularOutput" });
  alertPost(wf, "Send staff alert", [660, 300]);
  emailSend(wf, "Send alert email", [660, 440]);
  wf.connect("Route outbound", "POST failure log", 0);
  wf.connect("Route outbound", "Send staff alert", 1);
  wf.connect("Route outbound", "Send alert email", 2);
  telegramSend(wf, "Send Telegram alert", [660, 580]);
  wf.connect("Route outbound", "Send Telegram alert", 3);
  return wf;
}
