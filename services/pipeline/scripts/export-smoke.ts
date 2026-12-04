/**
 * Writes the order-pricing export to a folder, so it can be installed and checked like a user's repo:
 *   npx vite-node scripts/export-smoke.ts <outDir>   then in <outDir>: npm install && npm test && npm run contract
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseContract, type GoldenTrace } from "@testament/engine";
import { exportFiles } from "../src/index.js";

const at = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const out = process.argv[2];
if (!out) throw new Error("usage: export-smoke.ts <outDir>");
const files = exportFiles({
  contract: parseContract(JSON.parse(readFileSync(at("samples/order-pricing/contract.json"), "utf8"))),
  portCode: readFileSync(at("samples/order-pricing/port/OrderTotal.ts"), "utf8"),
  propertiesCode: readFileSync(at("samples/order-pricing/properties.ts"), "utf8"),
  traces: (JSON.parse(readFileSync(at("samples/order-pricing/traces.json"), "utf8")) as { traces: GoldenTrace[] }).traces,
  seed: 20261204,
  source: { Pricing: readFileSync(at("samples/order-pricing/Pricing.bas"), "utf8") },
  owner: "Testament sample",
});
for (const [p, text] of Object.entries(files)) {
  mkdirSync(dirname(join(out, p)), { recursive: true });
  writeFileSync(join(out, p), text);
}
console.log(`wrote ${Object.keys(files).length} files to ${out}`);
