import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/mcp.js";

const power = (p: string) => readFileSync(fileURLToPath(new URL(`../../../kiro-power/${p}`, import.meta.url)), "utf8");
// The bin comes from the vendored checker every export carries (built by infra/scripts/build-vendor.mjs).
const vendor = readFileSync(fileURLToPath(new URL("../../../infra/scripts/build-vendor.mjs", import.meta.url)), "utf8");

describe("Kiro Power (kiro-power/)", () => {
  it("has a valid Agent Plugins manifest", () => {
    const m = JSON.parse(power("plugin.json"));
    expect(m.$schema).toBe("https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
    expect(m.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(m.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(m.author.name).toBeTruthy();
    expect(m.keywords).toEqual(expect.arrayContaining(["vba", "macro", "excel"]));
  });

  it("registers the MCP server this package ships, by its bin name", () => {
    const s = JSON.parse(power("mcp.json")).mcpServers.testament;
    expect(s.type).toBe("stdio");
    expect(s.args).toContain("testament-mcp");
    expect(vendor).toContain('"testament-mcp": "./mcp.js"');
  });

  it("documents exactly the tools the server exposes", () => {
    const docs = power("dev.kiro/INSTRUCTIONS.md") + power("skills/change-a-proven-port/SKILL.md");
    for (const t of TOOLS) expect(docs, t.name).toContain(`\`${t.name}\``);
    expect(power("skills/change-a-proven-port/SKILL.md")).toMatch(/^---\nname: change-a-proven-port\ndescription: .+\n---/);
  });
});
