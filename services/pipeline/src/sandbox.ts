/**
 * The sandbox for model-written code (ports and requirement properties).
 *
 * Threat: a workbook can carry text that steers the model into writing code that escapes the sandbox
 * and reaches the host process (and the Lambda's AWS credentials). node:vm is only safe when NO host
 * object ever enters the context: any host object leads back to the host's Function constructor
 * (`hostObject.constructor.constructor("return process")()`).
 *
 * So, in this realm:
 *  - nothing from the host is ever put in the context except primitive strings;
 *  - the VBA helpers are evaluated inside the realm from a prebuilt bundle (sandbox-engine.generated.ts);
 *  - `module`, `exports` and `require` are realm objects;
 *  - arguments go in and results come out as JSON strings, encoded and decoded inside the realm;
 *  - every line of model code (loading, export lookup, getters on thrown errors, calls) runs under a timeout;
 *  - code generation from strings and WebAssembly are disabled in the realm.
 */
import vm from "node:vm";
import { SANDBOX_ENGINE_JS } from "./sandbox-engine.generated.js";

const BOOT = `${SANDBOX_ENGINE_JS}
var module = { exports: {} };
var exports = module.exports;
function require(name) {
  if (name === "@testament/engine") return __engine;
  throw new Error('imports "' + name + '"; only "@testament/engine" is allowed');
}
function __enc(v) {
  return JSON.stringify(v, function (k, x) { return typeof x === "number" && !isFinite(x) ? { __num: String(x) } : x; });
}
function __dec(s) {
  return JSON.parse(s, function (k, x) {
    return x && typeof x === "object" && typeof x.__num === "string" && Object.keys(x).length === 1 ? Number(x.__num) : x;
  });
}
function __call(f, args) {
  try { return __enc({ ok: f.apply(null, args) }); }
  catch (e) { return __enc({ err: e && e.message !== undefined ? String(e.message) : String(e) }); }
}`;

/** Host-side twins of __enc / __dec (non-finite numbers survive the trip). */
export const encode = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? { __num: String(x) } : x));
export const decode = (s: string): unknown =>
  JSON.parse(s, (_k, x) => (x && typeof x === "object" && typeof x.__num === "string" && Object.keys(x).length === 1 ? Number(x.__num) : x));

export interface Realm {
  /** Run a CommonJS module (already transpiled) in the realm. */
  load(js: string, filename: string, timeoutMs?: number): void;
  /** Compile an expression once; each run returns its value, which must be a string. */
  compile(expression: string): (timeoutMs: number) => string;
  /** The only way host data enters the realm: a primitive string global. */
  setString(name: string, value: string): void;
}

export function createRealm(): Realm {
  const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  new vm.Script(BOOT, { filename: "sandbox-boot.js" }).runInContext(ctx, { timeout: 2000 });
  return {
    load(js, filename, timeoutMs = 1000) {
      new vm.Script(js, { filename }).runInContext(ctx, { timeout: timeoutMs });
    },
    compile(expression) {
      const script = new vm.Script(expression);
      return (timeoutMs) => {
        const r: unknown = script.runInContext(ctx, { timeout: timeoutMs });
        if (typeof r !== "string") throw new Error("sandbox returned a non-string value");
        return r;
      };
    },
    setString(name, value) {
      if (typeof value !== "string") throw new Error("only strings may enter the sandbox");
      (ctx as Record<string, unknown>)[name] = value;
    },
  };
}

/** Names of the functions a loaded module exports (looked up inside the realm, under the timeout). */
export function exportedFunctions(realm: Realm, path = "module.exports"): string[] {
  const list = realm.compile(
    `(function(){ var o = ${path}; if (!o || typeof o !== "object" && typeof o !== "function") return "[]"; return __enc(Object.keys(o).filter(function (k) { return typeof o[k] === "function"; })); })()`,
  )(1000);
  const names = decode(list);
  return Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
