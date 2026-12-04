/**
 * Live check of the two model steps on the order-pricing sample, against its 1,000 LibreOffice traces.
 * Uses whatever provider the environment selects (provider.ts). Spends real tokens.
 *
 *   GOOGLE_CLOUD_PROJECT=<id> npx vite-node scripts/live-model-check.ts
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseContract, type GoldenTrace } from "@testament/engine";
import { budgeted, confess, modelFromEnv, providerFromEnv, resurrect, TokenBudget, type Extraction } from "../src/index.js";

const at = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const ex = JSON.parse(readFileSync(at("test/fixtures/pricing.extraction.json"), "utf8")) as Extraction;
const contract = parseContract(JSON.parse(readFileSync(at("../../samples/order-pricing/contract.json"), "utf8")));
const traces = (JSON.parse(readFileSync(at("../../packages/engine/test/fixtures/order-pricing.traces.json"), "utf8")) as { traces: GoldenTrace[] }).traces;

const budget = new TokenBudget(1_500_000);
const model = budgeted(modelFromEnv(), budget);
const t0 = Date.now();
console.log(`provider=${providerFromEnv()} model=${process.env.SEANCE_MODEL_ID ?? "default"} traces=${traces.length}`);

const c = await confess(ex, contract, model);
console.log(`\nConfession: ${c.items.length} requirements accepted, ${c.rejected.length} rejected, ${c.attempts} attempt(s), ${((Date.now() - t0) / 1000).toFixed(0)}s`);
for (const it of c.items) console.log(`  ${it.req.id}: ${(it.req as { text?: string }).text ?? JSON.stringify(it.req)}`);
for (const r of c.rejected) console.log(`  REJECTED ${JSON.stringify(r.req).slice(0, 120)} -> ${r.errors.join("; ")}`);

const t1 = Date.now();
const r = await resurrect(ex, contract, c.items.map((i) => i.req), traces, model, {
  onRound: (x) => console.log(`  round ${x.round}: ${x.matched}/${x.total} (${x.matchPct}%)${x.loadError ? ` load error: ${x.loadError}` : ""}`),
});
console.log(`\nResurrection: ${r.equivalent ? "EQUIVALENT" : "NOT equivalent"} after ${r.rounds.length} round(s), best ${r.best.matchPct}%, ${((Date.now() - t1) / 1000).toFixed(0)}s`);
console.log(`tokens used: ${budget.used.toLocaleString("en-US")}`);
process.exit(r.equivalent ? 0 : 1);
