/**
 * Load a generated TypeScript port as an oracle candidate.
 * The code comes from a model, so it runs in an isolated realm (sandbox.ts) that only sees the engine
 * helpers, with a time limit on load and on every call. The keyword check below is a first filter,
 * not the boundary: the realm is.
 */
import ts from "typescript";
import type { Candidate, Contract, Value } from "@testament/engine";
import { createRealm, decode, encode, exportedFunctions, message } from "./sandbox.js";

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
    if (m[1] !== "@testament/engine") throw new PortLoadError(`imports "${m[1]}"; only "@testament/engine" is allowed`);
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

  // model-written code runs in an isolated realm that never sees a host object (sandbox.ts)
  const realm = createRealm();
  try {
    realm.load(out.outputText, `${contract.entry.procedure}.port.js`);
  } catch (e) {
    throw new PortLoadError(`failed while loading: ${message(e)}`);
  }
  let names: string[];
  try {
    names = exportedFunctions(realm);
  } catch (e) {
    throw new PortLoadError(`failed while reading its exports: ${message(e)}`);
  }
  const key = names.find((k) => k.toLowerCase() === contract.entry.procedure.toLowerCase());
  if (!key) throw new PortLoadError(`does not export a function named ${contract.entry.procedure}`);

  realm.setString("__key", key);
  const call = realm.compile("__call(module.exports[__key], __dec(__args))");
  const timeout = opts.callTimeoutMs ?? 200;
  const candidate: Candidate = (...args: Value[]) => {
    realm.setString("__args", encode(args));
    const r = decode(call(timeout)) as { ok?: unknown; err?: string };
    if (r.err !== undefined) throw new Error(r.err);
    if (Array.isArray(r.ok)) return r.ok as Value[];
    return r.ok as Value;
  };
  return { candidate, fn: candidate as (...a: Value[]) => unknown };
}
