// Shared helpers for the RebuttalX verification scripts (no test framework).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(join(ROOT, "package.json"));
const { createJiti } = require("jiti");

/** Imports repo TypeScript (with the @/ alias; server-only stubbed out). */
const jiti = createJiti(join(ROOT, "/"), {
  alias: { "@": join(ROOT, "src"), "server-only": join(ROOT, "scripts/verify/_server-only-stub.mjs") },
});
export const importTs = (rel) => jiti.import(join(ROOT, rel));
export const nodeRequire = require;

export const workflow = (file) => JSON.parse(readFileSync(join(ROOT, "n8n/workflows", file), "utf8"));
export const codeOf = (wf, name) => {
  const n = wf.nodes.find((x) => x.name === name);
  if (!n) throw new Error(`node "${name}" not found in ${wf.name}`);
  return n.parameters.jsCode;
};

/**
 * Runs an n8n Code node's JavaScript with stubbed n8n globals.
 * refs: { "Node name": [json, ...] } for $('Node name'); input: [json, ...] for $input.
 */
export async function runCodeNode(src, { input = [], refs = {}, env = {}, staticData = {}, self = {}, execution = { id: "exec-1", mode: "trigger" } } = {}) {
  const $ = (name) => {
    const r = refs[name];
    return { isExecuted: !!r, first: () => ({ json: (r || [])[0] }), all: () => (r || []).map((json) => ({ json })) };
  };
  const $input = { first: () => ({ json: input[0], binary: {} }), all: () => input.map((json) => ({ json })) };
  const fn = new Function("$input", "$", "$env", "$vars", "$execution", "$getWorkflowStaticData", "require", `return (async function(){${src}\n}).call(this)`);
  const out = await fn.call(self, $input, $, env, undefined, execution, () => staticData, require);
  return out.map((i) => i.json);
}

// ---- Reporter -------------------------------------------------------------
let failures = 0;
let passes = 0;
export function section(title) {
  console.log(`\n${title}`);
}
export function check(condition, label, detail) {
  if (condition) passes++;
  else failures++;
  console.log(`  ${condition ? "PASS" : "FAIL"}  ${label}${!condition && detail ? `\n        ${detail}` : ""}`);
}
export function skip(label, why) {
  console.log(`  SKIP  ${label} (${why})`);
}
export function finish(name) {
  console.log(`\n${name}: ${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

/** First zod issue, for readable failures. */
export const issue = (r) => (r.success ? "" : r.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
