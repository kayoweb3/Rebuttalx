// Sends one signed, harmless `workflow.log` callback to Next.js, twice, to
// verify the shared secret, the HMAC and event_id idempotency end to end.
//
//   node --env-file=.env.local n8n/scripts/send-test-callback.mjs [site-url]
//
// Uses N8N_CALLBACK_SECRET from the environment (never printed). The first
// response should be 200 {"ok":true}, the second 200 {"duplicate":true}.

import { createHmac, randomUUID } from "node:crypto";

const site = (process.argv[2] || process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
const secret = process.env.N8N_CALLBACK_SECRET;
if (!secret) {
  console.error("N8N_CALLBACK_SECRET is not set (add it to .env.local and restart `npm run dev`).");
  process.exit(1);
}

const event = {
  event: "workflow.log",
  contract_version: "2026-12-01",
  event_id: randomUUID(),
  occurred_at: new Date().toISOString(),
  data: {
    entries: [
      {
        case_id: null, entity_type: null, entity_id: null,
        n8n_execution_id: "manual-test", n8n_workflow: "tg247-setup-check",
        workflow_step: "setup", action: "n8n.setup.test_callback", status: "success",
        x_api_endpoint: null, x_api_calls: 0, x_api_cost_usd: null,
        details: { note: "Sent by n8n/scripts/send-test-callback.mjs" }, error_message: null,
      },
    ],
  },
};

const body = JSON.stringify(event);
for (const attempt of [1, 2]) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = "sha256=" + createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  const res = await fetch(`${site}/api/webhooks/n8n/callback`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-tg-timestamp": String(ts), "x-tg-signature": sig },
    body,
  });
  console.log(`attempt ${attempt}: HTTP ${res.status}`, await res.text());
}
