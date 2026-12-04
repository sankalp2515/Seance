// Writes deterministic input batches for the LibreOffice fixture recorder.
//   pnpm --filter @testament/engine gen:inputs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateInputs, parseContract } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, "../test/fixtures");
const contract = parseContract(JSON.parse(readFileSync(resolve(here, "../../../samples/order-pricing/contract.json"), "utf8")));

const SEED = 20261204;
const N = 1000;
const inputs = generateInputs(contract, { seed: SEED, n: N });
writeFileSync(
  resolve(fixtures, "order-pricing.inputs.json"),
  JSON.stringify({ contractId: contract.id, seed: SEED, n: N, inputs }, null, 0),
);
console.log(`wrote ${inputs.length} input tuples (seed ${SEED})`);
