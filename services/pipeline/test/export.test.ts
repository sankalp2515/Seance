import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { parseContract, type GoldenTrace } from "@testament/engine";
import { exportFiles, generateProperties, loadProperties, pushToGitHub, ScriptedModel, validateProperties, zip } from "../src/index.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const contract = parseContract(JSON.parse(readFileSync(root("samples/order-pricing/contract.json"), "utf8")));
const traces = (JSON.parse(readFileSync(root("samples/order-pricing/traces.json"), "utf8")) as { traces: GoldenTrace[] }).traces;
const props = readFileSync(root("samples/order-pricing/properties.ts"), "utf8");
const port = readFileSync(root("samples/order-pricing/port/OrderTotal.ts"), "utf8");
const pricing = readFileSync(root("samples/order-pricing/Pricing.bas"), "utf8");

describe("requirement properties", () => {
  it("each loaded property runs its own code", () => {
    const p = loadProperties(props);
    const i = { qty: 220, unitPrice: 0.58, tier: "C", region: "IN" };
    expect(p["REQ-4"]!(i, 105.91)).toBe(false); // 17% discount: breaks the cap
    expect(p["REQ-4"]!(i, 108.46)).toBe(true);
    expect(p["REQ-6"]!(i, 105.91)).toBe(true);
    expect(p["REQ-6"]!(i, 105.913)).toBe(false);
  });

  it("keeps properties the original satisfies and drops the ones it breaks", async () => {
    const wrong = props.replace('"REQ-6": (_i, out) =>', '"REQ-5": (i, out) => out < 50000,\n  "REQ-6": (_i, out) =>').replace("out < 50000", "out < 100");
    const { kept, dropped } = validateProperties(contract, loadProperties(wrong), traces);
    expect(Object.keys(kept).sort()).toEqual(["REQ-1", "REQ-3", "REQ-4", "REQ-6"]);
    expect(dropped[0]!.id).toBe("REQ-5");
    expect(dropped[0]!.reason).toMatch(/original macro breaks it/);

    const model = new ScriptedModel([() => "```ts\n" + wrong + "\n```"]);
    const gen = await generateProperties(contract, contract.requirements, [{ module: "Pricing", source: pricing, start: 6, end: 23 }], traces, model);
    expect(gen.kept).not.toContain("REQ-5");
    expect(gen.code).toMatch(/Dropped by Testament/);
    expect(Object.keys(loadProperties(gen.code))).not.toContain("REQ-5");
  });
});

describe("export", () => {
  const files = exportFiles({ contract, portCode: port, propertiesCode: props, traces, seed: 20261204, source: { Pricing: pricing }, owner: "Acme Ltd", year: 2026 });

  it("contains the port, spec, traces, contract, properties, tests, workflow, hook, README and LICENSE", () => {
    for (const f of [
      "src/OrderTotal.ts",
      "src/form.json",
      "testament.json",
      "testament/contract.json",
      "testament/traces.json",
      "testament/properties.ts",
      "testament/source/Pricing.bas",
      ".kiro/specs/order-total/requirements.md",
      ".kiro/steering/testament-contract.md",
      ".kiro/hooks/testament-contract.json",
      "test/contract.test.ts",
      ".github/workflows/testament-contract.yml",
      "package.json",
      "README.md",
      "LICENSE",
    ])
      expect(files, f).toHaveProperty([f]);
    expect(files["src/OrderTotal.ts"]).toContain('from "@testament/engine"');
    expect(files["src/OrderTotal.ts"]).not.toContain("packages/engine");
    expect(files[".kiro/specs/order-total/requirements.md"]).toContain("(REQ-4, Pricing:16-16)");
    expect(files["LICENSE"]).toContain("Copyright (c) 2026 Acme Ltd");
    expect(JSON.parse(files["testament.json"]!).module).toBe("src/OrderTotal.ts");
  });

  it("carries its own engine and checker, so it installs from the public npm registry alone", () => {
    const pkg = JSON.parse(files["package.json"]!);
    expect(pkg.dependencies["@testament/engine"]).toBe("file:testament/vendor/engine");
    expect(pkg.devDependencies["@testament/contract-action"]).toBe("file:testament/vendor/contract-action");
    // every other dependency is a pinned public package
    for (const [name, v] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }) as [string, string][])
      if (!name.startsWith("@testament/")) expect(v, name).toMatch(/^\d+\.\d+\.\d+$/);
    expect(files["testament/vendor/engine/index.js"]).toContain("function vbaRound");
    expect(files["testament/vendor/engine/index.d.ts"]).toBeDefined();
    expect(JSON.parse(files["testament/vendor/contract-action/package.json"]!).bin["testament-contract"]).toBe("./cli.js");
    // the vendored checker never drags in cloud or model SDKs
    expect(files["testament/vendor/contract-action/cli.js"]).not.toMatch(/@aws-sdk|bedrock-sdk|@google\/genai/);
    expect(JSON.parse(files["testament/vendor/contract-action/package.json"]!).bin["testament-mcp"]).toBe("./mcp.js");
  });

  it("puts the contract in Kiro: MCP server, steering, a stop hook and the proven port", () => {
    expect(JSON.parse(files[".kiro/settings/mcp.json"]!).mcpServers.testament.args).toContain("testament-mcp");
    expect(files[".kiro/steering/testament-contract.md"]).toContain("check_contract");
    expect(JSON.parse(files[".kiro/hooks/testament-contract.json"]!).hooks.map((h: { trigger: string }) => h.trigger)).toEqual(["PostFileSave", "Stop"]);
    expect(files["testament/proven/OrderTotal.ts"]).toBe(files["src/OrderTotal.ts"]);
    expect(JSON.parse(files["testament.json"]!).proven).toBe("testament/proven/OrderTotal.ts");
  });

  it("zips into an archive that standard tools can read", () => {
    const dir = mkdtempSync(join(tmpdir(), "testament-zip-"));
    const z = join(dir, "export.zip");
    writeFileSync(z, zip(files, "order-total"));
    // Python's zipfile checks every CRC and header (a stricter reader than most unzip tools).
    const script = join(dir, "check.py");
    writeFileSync(script, ["import zipfile, sys", "z = zipfile.ZipFile(sys.argv[1])", "assert z.testzip() is None", "for n in z.namelist(): print(n)", "open(sys.argv[2], 'wb').write(z.read('order-total/LICENSE'))"].join(String.fromCharCode(10)));
    const lic = join(dir, "LICENSE.out");
    const out = execFileSync("python", ["-I", script, z, lic], { encoding: "utf8" });
    expect(out).toContain("order-total/.kiro/specs/order-total/requirements.md");
    expect(readFileSync(lic, "utf8")).toBe(files["LICENSE"]);
  });

  it("pushes to a new GitHub repository with one commit", async () => {
    const calls: { method: string; url: string; body?: any }[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      const res: Record<string, unknown> =
        url.endsWith("/user/repos") ? { full_name: "acme/order-total", html_url: "https://github.com/acme/order-total", default_branch: "main" }
        : url.includes("/git/ref/") ? { object: { sha: "base" } }
        : url.endsWith("/git/trees") ? { sha: "tree1" }
        : url.endsWith("/git/commits") ? { sha: "c1" }
        : {};
      return new Response(JSON.stringify(res), { status: 201 });
    }) as unknown as typeof fetch;
    const out = await pushToGitHub(files, { token: "t", name: "order-total", fetch: f, api: "https://api.test" });
    expect(out).toEqual({ url: "https://github.com/acme/order-total", commit: "c1" });
    expect(calls.map((c) => `${c.method} ${c.url.replace("https://api.test", "")}`)).toEqual([
      "POST /user/repos",
      "GET /repos/acme/order-total/git/ref/heads/main",
      "POST /repos/acme/order-total/git/trees",
      "POST /repos/acme/order-total/git/commits",
      "PATCH /repos/acme/order-total/git/refs/heads/main",
    ]);
    expect(calls[0]!.body.private).toBe(true);
    expect(calls[2]!.body.tree).toHaveLength(Object.keys(files).length);
    expect(calls[3]!.body.parents).toEqual(["base"]);
  });
});
