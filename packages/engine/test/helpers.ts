import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseContract, type Contract, type GoldenTrace } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, "../../..");
export const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;

export const pricingContract: Contract = parseContract(readJson(resolve(repoRoot, "samples/order-pricing/contract.json")));
export const pricingSource = readFileSync(resolve(repoRoot, "samples/order-pricing/Pricing.bas"), "utf8");
export const pricingTraces = readJson<{ seed: number; traces: GoldenTrace[] }>(resolve(here, "fixtures/order-pricing.traces.json"));
export const loHelpers = readJson<Record<string, unknown[][]>>(resolve(here, "fixtures/vba-helpers.lo.json"));
