import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/mcp.js";

const rel = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const power = (p: string) => readFileSync(rel(`kiro-power/${p}`), "utf8");
const skill = power("skills/change-a-proven-port/SKILL.md");
const instructions = power("dev.kiro/INSTRUCTIONS.md");
const steering = power("dev.kiro/steering/contract.md");
const vbaSource = readFileSync(rel("packages/engine/src/vba.ts"), "utf8");
const mcpSource = readFileSync(rel("packages/contract-action/src/mcp.ts"), "utf8");

const backticked = (s: string) => [...s.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!);

describe("Kiro Power docs match what the MCP server and engine really do", () => {
  it("mentions only tool names the server exposes", () => {
    const real = new Set<string>(TOOLS.map((t) => t.name));
    const named = new Set(
      backticked(instructions + skill + steering).filter((t) => /^(list|show|check)_[a-z_]+$/.test(t)),
    );
    expect(named.size).toBeGreaterThan(0);
    for (const n of named) expect(real.has(n), n).toBe(true);
  });

  it("the skill calls the tools in order: list, show, check before the edit, check after", () => {
    const calls = [...skill.matchAll(/`(list_requirements|show_requirement|check_contract)`/g)].map((m) => m[1]);
    expect(calls[0]).toBe("list_requirements");
    expect(calls.indexOf("show_requirement")).toBeGreaterThan(0);
    expect(calls.filter((c) => c === "check_contract").length).toBeGreaterThanOrEqual(2);
    expect(skill.indexOf("Make the change")).toBeGreaterThan(skill.indexOf("Check the starting point"));
    expect(skill.lastIndexOf("`check_contract`")).toBeGreaterThan(skill.indexOf("Make the change"));
  });

  it("only recommends vba helpers that the engine exports", () => {
    const helpers = backticked(skill + steering).filter((t) => /^vba[A-Z]\w*$/.test(t));
    expect(helpers).toEqual(expect.arrayContaining(["vbaRound"]));
    for (const h of helpers) expect(vbaSource, h).toMatch(new RegExp(`export function ${h}\\b`));
  });

  it("describes show_requirement as returning the tagged port lines, as the server does", () => {
    expect(mcpSource).toContain("Port lines tagged");
    expect(instructions).toMatch(/show_requirement[^\n]*tagged/);
  });

  it("states the same failure cap as the server (three failures per manifest)", () => {
    expect(mcpSource).toContain("r.failures.slice(0, 3)");
    expect(instructions).toMatch(/up to three failing runs/);
  });

  it("forbids hand-editing both record files the server's advice protects", () => {
    expect(mcpSource).toContain("Do not edit testament/traces.json or testament/contract.json");
    for (const doc of [steering, skill]) {
      expect(doc).toContain("testament/traces.json");
      expect(doc).toContain("testament/contract.json");
    }
  });

  it("steering file is a Kiro steering file that is always included", () => {
    expect(steering).toMatch(/^---\ninclusion: always\n---\n/);
  });

  it("does not hard-code a run count the exported contract may not have", () => {
    expect(JSON.parse(power("plugin.json")).description).not.toMatch(/\b1,?000\b/);
    expect(instructions + steering + skill).not.toMatch(/\b1,?000 recorded runs\b/);
  });
});
