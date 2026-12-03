/**
 * Load a generated TypeScript port as an oracle candidate.
 * The code comes from a model, so it runs in a separate VM context that only sees the engine
 * helpers, with a time limit on load and on every call.
 */
import vm from "node:vm";
import ts from "typescript";
import * as engine from "@seance/engine";
import type { Candidate, Contract, Value } from "@seance/engine";

export class PortLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortLoadError";
  }
}

const FORBIDDEN: [RegExp, string][] = [
  [/\brequire\s*\(/, "require()"],
  [/\bimport\s*\(/, "dynamic import()"],
  [/\bprocess\b/, "process"],
  [/\bglobalThis\b/, "globalThis"],
  [/\beval\s*\(/, "eval()"],
  [/\bnew\s+Function\b|\bFunction\s*\(/, "Function()"],
  [/\bfetch\s*\(/, "fetch()"],
];

export function checkPortSource(code: string): void {
  for (const m of code.matchAll(/^\s*import\b[^;]*?from\s*["']([^"']+)["']/gm)) {
    if (m[1] !== "@seance/engine") throw new PortLoadError(`imports "${m[1]}"; only "@seance/engine" is allowed`);
  }
  const withoutComments = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (const [re, what] of FORBIDDEN) if (re.test(withoutComments)) throw new PortLoadError(`uses ${what}, which ports may not use`);
}

export interface LoadedPort {
  candidate: Candidate;
  fn: (...args: Value[]) => unknown;
}

export function loadPort(code: string, contract: Contract, opts: { callTimeoutMs?: number } = {}): LoadedPort {
  checkPortSource(code);
  const out = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, strict: false },
    reportDiagnostics: true,
  });
  const syntax = out.diagnostics?.filter((d) => d.category === ts.DiagnosticCategory.Error) ?? [];
  if (syntax.length) throw new PortLoadError(`does not compile: ${ts.flattenDiagnosticMessageText(syntax[0]!.messageText, " ")}`);

  const module = { exports: {} as Record<string, unknown> };
  const sandbox: Record<string, unknown> = {
    module,
    exports: module.exports,
    require: (name: string) => {
      if (name === "@seance/engine") return engine;
      throw new PortLoadError(`imports "${name}"`);
    },
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    RangeError,
    TypeError,
    JSON,
    isNaN,
    isFinite,
  };
  const ctx = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  try {
    new vm.Script(out.outputText, { filename: `${contract.entry.procedure}.port.js` }).runInContext(ctx, { timeout: 1000 });
  } catch (e) {
    throw new PortLoadError(`failed while loading: ${e instanceof Error ? e.message : String(e)}`);
  }
  const exports = (module.exports as Record<string, unknown>) ?? {};
  const key = Object.keys(exports).find((k) => k.toLowerCase() === contract.entry.procedure.toLowerCase());
  const fn = key ? exports[key] : undefined;
  if (typeof fn !== "function") throw new PortLoadError(`does not export a function named ${contract.entry.procedure}`);

  ctx.__fn = fn;
  const call = new vm.Script("__fn(...__args)");
  const timeout = opts.callTimeoutMs ?? 100;
  const candidate: Candidate = (...args: Value[]) => {
    ctx.__args = args;
    const r = call.runInContext(ctx, { timeout });
    if (Array.isArray(r)) return r as Value[];
    return r as Value;
  };
  return { candidate, fn: fn as (...a: Value[]) => unknown };
}
