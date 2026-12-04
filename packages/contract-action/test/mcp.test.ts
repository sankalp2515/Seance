import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { callTool, handle, TOOLS } from "../src/mcp.js";

const root = fileURLToPath(new URL("../../../samples/order-pricing/", import.meta.url));
const textOf = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

describe("testament-mcp (the Kiro agent's view of the contract)", () => {
  it("speaks MCP: initialize, tools/list, unknown methods", () => {
    const init = handle(root, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) as { result: { capabilities: unknown; serverInfo: { name: string } } };
    expect(init.result.capabilities).toEqual({ tools: {} });
    expect(init.result.serverInfo.name).toBe("testament-contract");
    const list = handle(root, { jsonrpc: "2.0", id: 2, method: "tools/list" }) as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    expect(handle(root, { jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect((handle(root, { jsonrpc: "2.0", id: 3, method: "nope" }) as { error: { code: number } }).error.code).toBe(-32601);
  });

  it("lists the rules with their citations, and shows one with its VBA and port lines", () => {
    expect(textOf(callTool(root, "list_requirements", {}))).toContain("REQ-4 (Pricing:16-16)");
    const one = textOf(callTool(root, "show_requirement", { id: "req-4" }));
    expect(one).toContain("16:     If disc > 0.15 Then disc = 0.15");
    expect(one).toMatch(/\d+: if \(disc > 0\.15\) disc = 0\.15; \/\/ REQ-4/);
    expect((callTool(root, "show_requirement", { id: "REQ-99" }) as { isError?: boolean }).isError).toBe(true);
  });

  it("check_contract passes on the proven port", () => {
    const r = callTool(root, "check_contract", {}) as { isError?: boolean };
    expect(r.isError).toBeUndefined();
    expect(textOf(r)).toMatch(/1000\/1000 recorded inputs match/);
  });
});
