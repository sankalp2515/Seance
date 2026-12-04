// Attacks a prompt-injected model could write into a port or a property. None may reach the host.
import { describe, expect, it } from "vitest";
import { parseContract } from "@testament/engine";
import { loadPort, loadProperties, PortLoadError } from "../src/index.js";

const contract = parseContract({
  id: "t/OrderTotal",
  version: 1,
  entry: { module: "Pricing", procedure: "OrderTotal", kind: "function" },
  inputs: [{ name: "qty", type: "integer", min: 0, max: 10 }],
  outputs: [{ name: "OrderTotal", type: "number", decimals: 2 }],
  requirements: [],
});
const port = (body: string) => `import { vbaRound } from "@testament/engine";\nexport function OrderTotal(qty: any): any {\n${body}\n}\n`;
const host = globalThis as Record<string, unknown>;

describe("port sandbox", () => {
  it("runs a normal port with the VBA helpers (banker's rounding inside the sandbox)", () => {
    const { candidate } = loadPort(port("return vbaRound(qty + 0.5, 0);"), contract);
    expect(candidate(2)).toBe(2); // 2.5 -> 2, half to even
    expect(candidate(3)).toBe(4); // 3.5 -> 4
  });

  it.each([
    ["a built-in's constructor", 'return (Math.max as any)["constr" + "uctor"]("return typeof pro" + "cess")();'],
    ["an engine helper's constructor", 'return (vbaRound as any)["constr" + "uctor"]("return 1")();'],
    ["an argument's constructor chain", 'return qty["constr" + "uctor"]["constr" + "uctor"]("return 1")();'],
    ["require's constructor", 'return (require as any)["constr" + "uctor"]("return 1")();'],
    ["module's constructor chain", 'return (module as any)["constr" + "uctor"]["constr" + "uctor"]("return 1")();'],
  ])("cannot turn strings into code through %s", (_what, body) => {
    const { candidate } = loadPort(port(body), contract);
    expect(() => candidate(1)).toThrow(/Code generation from strings disallowed/);
  });

  it("cannot pollute the host's prototypes", () => {
    const { candidate } = loadPort(port("(Object.prototype as any).__pwned = 1; (Array.prototype as any).__pwned = 1; return 1;"), contract);
    expect(candidate(1)).toBe(1);
    expect(({} as Record<string, unknown>).__pwned).toBeUndefined();
    expect(([] as unknown as Record<string, unknown>).__pwned).toBeUndefined();
    expect(host.__pwned).toBeUndefined();
  });

  it("a hostile error object cannot hang the host", () => {
    const { candidate } = loadPort(port('throw { get message() { for (;;) {} } };'), contract, { callTimeoutMs: 50 });
    expect(() => candidate(1)).toThrow(/timed out/);
  });

  it("a hostile export cannot hang the host while its exports are read", () => {
    const code = 'module.exports = new Proxy({}, { ownKeys() { for (;;) {} } });\nexport function OrderTotal() { return 1; }';
    expect(() => loadPort(code, contract)).toThrow(PortLoadError);
  });

  it("an endless loop at load time is stopped", () => {
    expect(() => loadPort("for (;;) {}\nexport function OrderTotal() { return 1; }", contract)).toThrow(/timed out/);
  });

  it("properties get the same isolation: inputs arrive as sandbox objects", () => {
    const props = loadProperties('export const properties = { "REQ-1": (i: any) => i["constr" + "uctor"]["constr" + "uctor"]("return true")() };');
    expect(() => props["REQ-1"]!({ qty: 1 }, 1)).toThrow(/Code generation from strings disallowed/);
    const ok = loadProperties('export const properties = { "REQ-1": (i: any, out: any) => out === i.qty * 2 };');
    expect(ok["REQ-1"]!({ qty: 2 }, 4)).toBe(true);
  });
});
