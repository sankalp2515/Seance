/**
 * The contract check (living-contract R2): re-run the stored golden traces and the requirement
 * properties against the current port, and name the requirement each failure breaks.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { checkEquivalence, explainMismatch, parseContract, type Contract, type GoldenTrace, type RequirementProperty, type Value } from "@testament/engine";
import { loadPort, loadProperties, named, PortLoadError } from "@testament/pipeline";

export interface Manifest {
  name: string;
  contract: string;
  traces: string;
  module: string;
  properties?: string;
  source?: Record<string, string>;
  /** the last proven version of the module; lines it tagged REQ-n that a change removed or edited name the rule first */
  proven?: string;
}

export interface Failure {
  kind: "trace" | "property";
  requirementId: string | null;
  requirementText: string | null;
  inputs: Record<string, Value>;
  expected: unknown;
  actual: unknown;
}

export interface CheckResult {
  name: string;
  ok: boolean;
  loadError?: string;
  total: number;
  matched: number;
  propertyViolations: number;
  failures: Failure[];
  /** Failures grouped by the requirement they break, most failures first. */
  byRequirement: { id: string | null; text: string | null; count: number }[];
}

/** Monorepo convenience: relative imports of the engine sources mean "@testament/engine". */
export function normaliseEngineImports(code: string): string {
  return code.replace(/from\s+["'](?:\.\.?\/)+(?:[\w-]+\/)*engine\/src\/[\w-]+\.js["']/g, 'from "@testament/engine"');
}

export interface CheckInput {
  name: string;
  contract: Contract;
  traces: GoldenTrace[];
  moduleCode: string;
  propertiesCode?: string;
  source?: Record<string, string>;
  provenModuleCode?: string;
}

/**
 * Requirements whose tagged lines (`// REQ-n`) a change removed or edited, in the order they appear in the
 * proven module. When a run breaks, these are the most likely culprits: the change touched exactly them.
 */
export function changedRequirements(proven: string | undefined, current: string): string[] {
  if (!proven) return [];
  const norm = (l: string) => l.replace(/\s+/g, " ").trim();
  const lines = (code: string) => code.replace(/\r/g, "").split("\n");
  const now = new Set(lines(current).map(norm));
  const out: string[] = [];
  for (const line of lines(proven)) {
    if (now.has(norm(line))) continue;
    for (const m of line.matchAll(/\bREQ-\d+\b/g)) if (!out.includes(m[0])) out.push(m[0]);
  }
  return out;
}

export function runCheck(input: CheckInput): CheckResult {
  const { contract } = input;
  const reqText = (id: string | null) => contract.requirements.find((r) => r.id === id)?.text ?? null;
  const base = { name: input.name, total: input.traces.length, matched: 0, propertyViolations: 0, failures: [] as Failure[], byRequirement: [] as CheckResult["byRequirement"] };

  let properties: Record<string, RequirementProperty> = {};
  try {
    if (input.propertiesCode) properties = loadProperties(normaliseEngineImports(input.propertiesCode));
  } catch (e) {
    return { ...base, ok: false, loadError: e instanceof Error ? e.message : String(e) };
  }
  let port;
  try {
    port = loadPort(normaliseEngineImports(input.moduleCode), contract);
  } catch (e) {
    if (e instanceof PortLoadError) return { ...base, ok: false, loadError: `The module ${e.message}` };
    throw e;
  }

  const result = checkEquivalence(contract, input.traces, port.candidate);
  const touched = changedRequirements(input.provenModuleCode, input.moduleCode);
  const failures: Failure[] = result.mismatches.map((m) => {
    const why = explainMismatch(contract, m, { ...(input.source ? { source: input.source } : {}), properties });
    const suspects = why.suspects.map((s) => s.requirementId);
    // a rule whose own line the change touched beats a rule that merely mentions the inputs
    const id = touched.find((t) => suspects.includes(t)) ?? touched[0] ?? (why.unexplained ? null : (suspects[0] ?? null));
    return { kind: "trace", requirementId: id, requirementText: reqText(id), inputs: m.inputs, expected: m.expected, actual: m.actual };
  });

  // Properties are checked on the new outputs too: they catch breaks between recorded inputs' expectations.
  let propertyViolations = 0;
  const failedIdx = new Set(result.mismatches.map((m) => m.index));
  input.traces.forEach((t, i) => {
    if (failedIdx.has(i) || t.outputs === undefined) return;
    let out: unknown;
    try {
      out = port.candidate(...t.inputs);
    } catch {
      return;
    }
    for (const [id, p] of Object.entries(properties)) {
      let ok = true;
      try {
        ok = p(named(contract, t.inputs), out as Value);
      } catch {
        ok = false;
      }
      if (!ok) {
        propertyViolations++;
        failures.push({ kind: "property", requirementId: id, requirementText: reqText(id), inputs: named(contract, t.inputs), expected: "property holds", actual: out });
      }
    }
  });

  const counts = new Map<string | null, number>();
  for (const f of failures) counts.set(f.requirementId, (counts.get(f.requirementId) ?? 0) + 1);
  const byRequirement = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id, count]) => ({ id, text: reqText(id), count }));
  return { ...base, ok: failures.length === 0, matched: result.matched, propertyViolations, failures, byRequirement };
}

// ---------- manifests on disk ----------

export function loadManifest(path: string): { dir: string; manifest: Manifest } {
  const manifest = JSON.parse(readFileSync(path, "utf8")) as Manifest;
  for (const k of ["name", "contract", "traces", "module"] as const) {
    if (!manifest[k]) throw new Error(`${path}: "${k}" is missing`);
  }
  return { dir: dirname(resolve(path)), manifest };
}

/** Find the testament.json whose `module` is this file, searching upward from it. */
export function manifestForModule(modulePath: string, stopAt = process.cwd()): string | null {
  const abs = resolve(modulePath);
  let dir = dirname(abs);
  const stop = resolve(stopAt);
  for (;;) {
    const m = join(dir, "testament.json");
    if (existsSync(m)) {
      const { manifest } = loadManifest(m);
      if (resolve(dir, manifest.module) === abs) return m;
    }
    const up = dirname(dir);
    if (up === dir || relative(stop, dir).startsWith("..")) return null;
    dir = up;
  }
}

export function checkManifest(path: string, overrideModuleCode?: string): CheckResult {
  const { dir, manifest } = loadManifest(path);
  const read = (p: string) => readFileSync(resolve(dir, p), "utf8");
  const tracesDoc = JSON.parse(read(manifest.traces)) as { traces: GoldenTrace[] } | GoldenTrace[];
  return runCheck({
    name: manifest.name,
    contract: parseContract(JSON.parse(read(manifest.contract))),
    traces: Array.isArray(tracesDoc) ? tracesDoc : tracesDoc.traces,
    moduleCode: overrideModuleCode ?? read(manifest.module),
    ...(manifest.properties ? { propertiesCode: read(manifest.properties) } : {}),
    ...(manifest.source ? { source: Object.fromEntries(Object.entries(manifest.source).map(([m, p]) => [m, read(p)])) } : {}),
    ...(manifest.proven && existsSync(resolve(dir, manifest.proven)) ? { provenModuleCode: read(manifest.proven) } : {}),
  });
}
