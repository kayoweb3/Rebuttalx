// Regenerates the importable n8n workflows:  node n8n/scripts/build-workflows.mjs
// Edit the generator modules (not the JSON) so the three workflows keep sharing
// one signing / verification implementation that matches src/lib/n8n/signature.ts.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { setBakedConfig } from "./lib.mjs";
import { buildIntake } from "./wf01-intake.mjs";
import { buildPublish } from "./wf02-publish.mjs";
import { buildMonitor } from "./wf03-monitor.mjs";
import { buildErrorHandler } from "./wf04-error.mjs";

// Optional: `--config n8n/config.local.json` bakes settings (incl. secrets) into a
// PRIVATE copy under n8n/workflows/local/ (gitignored) for instances that can
// use neither Variables nor $env. Never commit or share that output.
const argIdx = process.argv.indexOf("--config");
const configPath = argIdx > 0 ? process.argv[argIdx + 1] : null;
if (configPath) {
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  for (const [k, v] of Object.entries(config)) if (typeof v !== "string") throw new Error(`${configPath}: "${k}" must be a string`);
  setBakedConfig(config);
}
const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "workflows", ...(configPath ? ["local"] : []));
mkdirSync(outDir, { recursive: true });

const files = {
  "01-intake-media-factcheck.json": buildIntake(),
  "02-hitl-publish-x-rebuttal.json": buildPublish(),
  "03-scheduled-x-monitor-and-alerts.json": buildMonitor(),
  "04-error-handler.json": buildErrorHandler(),
};

for (const [file, wf] of Object.entries(files)) {
  const json = wf.toJSON();
  // Sanity checks: every connection targets a real node; every Code node parses.
  const names = new Set(json.nodes.map((n) => n.name));
  for (const [from, c] of Object.entries(json.connections)) {
    for (const out of c.main) for (const link of out) if (!names.has(link.node)) throw new Error(`${file}: ${from} → missing ${link.node}`);
  }
  for (const n of json.nodes) {
    if (n.type !== "n8n-nodes-base.code") continue;
    try {
      // Code nodes run inside an async function body.
      new Function("$input", "$", "$env", "$vars", "$execution", "$getWorkflowStaticData", "require", `return (async () => {${n.parameters.jsCode}\n})`);
    } catch (err) {
      throw new Error(`${file}: Code node "${n.name}" does not parse: ${err.message}`);
    }
  }
  writeFileSync(join(outDir, file), JSON.stringify(json, null, 2) + "\n");
  console.log(`${configPath ? "local/" : ""}${file}: ${json.nodes.length} nodes`);
}
