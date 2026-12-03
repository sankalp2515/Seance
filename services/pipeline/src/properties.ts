/**
 * Per-requirement properties: small predicates `(inputs, output) => boolean` that say what each
 * requirement guarantees. They let a mismatch be traced to the requirement it breaks, and they are
 * re-checked in the living contract.
 *
 * A property is only kept if it holds on every golden trace of the original macro; a property the
 * original itself violates describes the model's belief, not the macro, and is dropped.
 */
import vm from "node:vm";
import ts from "typescript";
import * as engine from "@seance/engine";
import type { Contract, GoldenTrace, Requirement, RequirementProperty, Value } from "@seance/engine";
import { extractFenced, type ModelClient } from "./model.js";
import { checkPortSource, PortLoadError } from "./port.js";
import { HELPERS, SYSTEM, numbered, type SourceSlice } from "./prompts.js";

export function propertiesPrompt(c: Contract, reqs: Requirement[], code: SourceSlice[]): string {
  return `For each requirement, write a property: a predicate that is true for every input and the correct output, and false when the output breaks that requirement.

Inputs: ${c.inputs.map((i) => i.name).join(", ")}. Output: ${c.outputs.map((o) => o.name).join(", ")}${c.outputs.length > 1 ? " (an array in this order)" : ""}.

Requirements:
${reqs.map((r) => `${r.id}: ${r.text}`).join("\n")}

VBA:
${code.map((s) => numbered(s.source, s.start, s.end)).join("\n")}

Write a TypeScript module:
  export const properties: Record<string, (inputs: Record<string, any>, output: any) => boolean> = { "REQ-1": (i, out) => ..., ... };
Rules:
- Each property must hold for the original macro on every input. Allow for the final rounding: compare with a tolerance of one unit in the last decimal where the output is rounded.
- Check only what its requirement states; do not recompute the whole result unless the requirement is about the whole result.
- Import only from "@seance/engine" (${HELPERS.split("\n").map((l) => l.split(" — ")[0]).join("; ")}). No I/O.
Return only the module in a \`\`\`ts block.`;
}

export function loadProperties(code: string): Record<string, RequirementProperty> {
  checkPortSource(code);
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  const ctx = vm.createContext(
    { module, exports: module.exports, require: (n: string) => (n === "@seance/engine" ? engine : undefined), Math, Number, String, Boolean, Array, Object, JSON },
    { codeGeneration: { strings: false, wasm: false } },
  );
  try {
    new vm.Script(js).runInContext(ctx, { timeout: 1000 });
  } catch (e) {
    throw new PortLoadError(`properties failed to load: ${e instanceof Error ? e.message : String(e)}`);
  }
  const props = (module.exports as { properties?: Record<string, unknown> }).properties;
  if (!props || typeof props !== "object") throw new PortLoadError("properties module does not export `properties`");
  const out: Record<string, RequirementProperty> = {};
  for (const [id, fn] of Object.entries(props)) {
    if (typeof fn !== "function") continue;
    const call = new vm.Script("__p(__i, __o)");
    out[id] = (inputs, output) => {
      ctx.__p = fn;
      ctx.__i = inputs;
      ctx.__o = output;
      return call.runInContext(ctx, { timeout: 50 }) === true;
    };
  }
  return out;
}

export function named(c: Contract, tuple: Value[]): Record<string, Value> {
  return Object.fromEntries(c.inputs.map((s, i) => [s.name, tuple[i] ?? null]));
}

/** Keep only properties that hold on every golden trace that returned a value. */
export function validateProperties(c: Contract, props: Record<string, RequirementProperty>, traces: GoldenTrace[]): { kept: Record<string, RequirementProperty>; dropped: { id: string; reason: string }[] } {
  const kept: Record<string, RequirementProperty> = {};
  const dropped: { id: string; reason: string }[] = [];
  const known = new Set(c.requirements.map((r) => r.id));
  for (const [id, p] of Object.entries(props)) {
    if (known.size && !known.has(id)) {
      dropped.push({ id, reason: "no such requirement" });
      continue;
    }
    let bad: string | null = null;
    for (const t of traces) {
      if (t.outputs === undefined) continue;
      const out = c.outputs.length === 1 ? t.outputs[0]! : t.outputs;
      let ok = false;
      try {
        ok = p(named(c, t.inputs), out as Value);
      } catch (e) {
        bad = `throws on ${JSON.stringify(t.inputs)}: ${e instanceof Error ? e.message : String(e)}`;
        break;
      }
      if (!ok) {
        bad = `the original macro breaks it on ${JSON.stringify(t.inputs)} -> ${JSON.stringify(out)}`;
        break;
      }
    }
    if (bad) dropped.push({ id, reason: bad });
    else kept[id] = p;
  }
  return { kept, dropped };
}

export async function generateProperties(
  c: Contract,
  reqs: Requirement[],
  code: SourceSlice[],
  traces: GoldenTrace[],
  model: ModelClient,
): Promise<{ code: string; kept: string[]; dropped: { id: string; reason: string }[] }> {
  const res = await model.complete({ system: SYSTEM, prompt: propertiesPrompt(c, reqs, code) });
  let src = extractFenced(res.text, "ts|typescript");
  const withReqs = { ...c, requirements: reqs };
  const { kept, dropped } = validateProperties(withReqs, loadProperties(src), traces);
  if (dropped.length) {
    // Keep the file honest: comment out properties the original macro does not satisfy.
    src += `\n\n// Dropped by Séance (the original macro does not satisfy them):\n${dropped.map((d) => `//   ${d.id}: ${d.reason}`).join("\n")}\nfor (const id of ${JSON.stringify(dropped.map((d) => d.id))}) delete (properties as Record<string, unknown>)[id];\n`;
  }
  return { code: src, kept: Object.keys(kept), dropped };
}
