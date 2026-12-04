/**
 * The landing page's "remove one line" demo, computed on a real run: load its port, delete the cap line,
 * check against the run's recorded traces, and name the requirement the change breaks.
 *   npx vite-node scripts/mutation-demo.ts <dir with port.ts, traces.json, contract.json, requirements.json, properties.ts>
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkEquivalence, explainMismatch, parseContract, type GoldenTrace } from "@testament/engine";
import { loadPort, loadProperties } from "../src/index.js";

const dir = process.argv[2]!;
const read = (f: string) => readFileSync(join(dir, f), "utf8");
const base = JSON.parse(read("contract.json"));
const reqs = JSON.parse(read("requirements.json")).items.map((i: { req: unknown }) => i.req);
const contract = parseContract({ ...(base.contract ?? base), requirements: reqs });
const traces = (JSON.parse(read("traces.json")) as { traces: GoldenTrace[] }).traces;
const port = read("port.ts").replace(/from\s+["'][^"']*engine[^"']*["']/, 'from "@testament/engine"');
const lines = port.replace(/\r/g, "").split("\n");
const at = lines.findIndex((l) => l.includes("if (disc > 0.15)"));
const cut = at < 0 ? port : [...lines.slice(0, at), ...lines.slice(at + 3)].join("\n");
if (cut === port) throw new Error("cap line not found");
const ok = checkEquivalence(contract, traces, loadPort(port, contract).candidate);
const bad = checkEquivalence(contract, traces, loadPort(cut, contract).candidate);
const props = loadProperties(read("properties.ts"));
const source = { Pricing: JSON.parse(read("requirements.json")).source.Pricing };
const m = bad.mismatches[0]!;
const ex = explainMismatch(contract, m, { source, properties: props });
console.log(JSON.stringify({ faithful: `${ok.matched}/${ok.total}`, mutated: `${bad.matched}/${bad.total}`, differ: bad.total - bad.matched, first: m, suspects: ex.suspects.slice(0, 2) }, null, 1));
