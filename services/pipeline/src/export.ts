/**
 * Export (living-contract R1): everything a team needs to own the resurrected macro, as a repo.
 * Files: the port, form schema, golden traces, contract, requirement properties, the Kiro spec,
 * contract tests, the testament-contract workflow, a Kiro hook, README and LICENSE.
 * Delivered as a zip, or pushed to a new GitHub repository the user owns (R1.2).
 */
import { crc32 } from "node:zlib";
import type { Contract, GoldenTrace, ProofReport } from "@testament/engine";
import { formSchema } from "./form.js";
import { VENDOR_FILES, VENDOR_VERSION } from "./vendor.generated.js";

export interface ExportInput {
  contract: Contract;
  portCode: string;
  propertiesCode?: string;
  traces: GoldenTrace[];
  seed: number;
  source: Record<string, string>;
  report?: ProofReport;
  owner: string;
  year?: number;
  /** Vendored runtime (engine + checker); defaults to the one built with this pipeline. */
  vendor?: FileMap;
}

export type FileMap = Record<string, string>;

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase();

export function exportFiles(x: ExportInput): FileMap {
  const c = x.contract;
  const proc = c.entry.procedure;
  const slug = kebab(proc);
  const year = x.year ?? new Date().getUTCFullYear();
  const port = x.portCode.replace(/from\s+["'][^"']*engine[^"']*["']/g, 'from "@testament/engine"');
  // the repo carries its own engine and checker, so it installs from the public npm registry alone
  const files: FileMap = { ...(x.vendor ?? VENDOR_FILES) };

  files[`src/${proc}.ts`] = port;
  // the version that was proven: when a later change breaks a run, the rule whose line it touched is named first
  files[`testament/proven/${proc}.ts`] = port;
  files["src/form.json"] = JSON.stringify(formSchema(c), null, 2) + "\n";
  files["testament/contract.json"] = JSON.stringify(c, null, 2) + "\n";
  files["testament/traces.json"] = JSON.stringify({ contractId: c.id, seed: x.seed, recordedWith: "LibreOffice VBA mode (Option VBASupport 1)", traces: x.traces }) + "\n";
  for (const [m, s] of Object.entries(x.source)) files[`testament/source/${m}.bas`] = s;
  if (x.propertiesCode) files["testament/properties.ts"] = x.propertiesCode.replace(/from\s+["'][^"']*engine[^"']*["']/g, 'from "@testament/engine"');
  if (x.report) files["testament/proof.json"] = JSON.stringify(x.report, null, 2) + "\n";
  files["testament.json"] =
    JSON.stringify(
      {
        name: slug,
        contract: "testament/contract.json",
        traces: "testament/traces.json",
        module: `src/${proc}.ts`,
        proven: `testament/proven/${proc}.ts`,
        ...(x.propertiesCode ? { properties: "testament/properties.ts" } : {}),
        source: Object.fromEntries(Object.keys(x.source).map((m) => [m, `testament/source/${m}.bas`])),
      },
      null,
      2,
    ) + "\n";

  files[`.kiro/specs/${slug}/requirements.md`] = [
    `# Requirements: ${c.entry.module}.${proc}`,
    `Recovered from the original VBA by Testament. Each requirement cites the VBA lines it comes from (testament/source/).`,
    `The contract (testament/contract.json) and golden traces (testament/traces.json) prove the port in src/${proc}.ts matches the original on ${x.traces.length.toLocaleString("en-US")} inputs.`,
    "",
    `## R1 ${proc}`,
    ...c.requirements.map((r, i) => `${i + 1}. ${r.text} (${r.id}, ${r.citation})`),
    "",
  ].join("\n");

  files[".kiro/steering/testament-contract.md"] = [
    "---",
    "inclusion: always",
    "---",
    "# Testament contract",
    `src/${proc}.ts is under a behavioural contract recorded from the original VBA macro.`,
    "- Never change its results for any input in testament/traces.json unless the user explicitly changes a requirement in .kiro/specs.",
    "- Use the VBA helpers from @testament/engine (vbaRound, vbaInt, …) for rounding and conversion; never Math.round or toFixed.",
    "- After every change to the module, call the `check_contract` tool of the `testament` MCP server (or run `npm run contract`). It names the requirement a change breaks, with a failing input and both answers.",
    "- If the check fails, fix the module. Never edit testament/traces.json or testament/contract.json: they record what the original macro does.",
    "- Use `list_requirements` and `show_requirement` to see each rule and the VBA lines it came from before changing behaviour.",
    "",
  ].join("\n");

  // Kiro's agent gets the contract as tools (stdio MCP server from the vendored package)
  files[".kiro/settings/mcp.json"] =
    JSON.stringify({ mcpServers: { testament: { command: "npx", args: ["--no-install", "testament-mcp"], disabled: false, autoApprove: ["list_requirements", "show_requirement", "check_contract"] } } }, null, 2) + "\n";

  files[".kiro/hooks/testament-contract.json"] =
    JSON.stringify(
      {
        version: "v1",
        hooks: [
          {
            name: "testament-contract-on-save",
            trigger: "PostFileSave",
            matcher: "src/.*\\.ts$",
            action: { type: "command", command: "npm run contract" },
            timeout: 120,
            enabled: true,
          },
          {
            name: "testament-contract-before-done",
            trigger: "Stop",
            action: {
              type: "agent",
              prompt: "Before you finish: if you changed anything under src/, call the testament check_contract tool. If it fails, fix the module and check again; do not report the work as done while the contract fails.",
            },
            enabled: true,
          },
        ],
      },
      null,
      2,
    ) + "\n";

  files[`test/contract.test.ts`] = `import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkEquivalence, parseContract, type GoldenTrace } from "@testament/engine";
import { ${proc} } from "../src/${proc}.js";${x.propertiesCode ? `\nimport { properties } from "../testament/properties.js";` : ""}

const contract = parseContract(JSON.parse(readFileSync("testament/contract.json", "utf8")));
const { traces } = JSON.parse(readFileSync("testament/traces.json", "utf8")) as { traces: GoldenTrace[] };
const named = (t: unknown[]) => Object.fromEntries(contract.inputs.map((s, i) => [s.name, t[i]]));

describe("${proc} keeps the original macro's behaviour", () => {
  it("matches every recorded run of the original VBA", () => {
    const r = checkEquivalence(contract, traces, ${proc} as never);
    expect(r.mismatches.slice(0, 3)).toEqual([]);
    expect(r.matched).toBe(traces.length);
  });${
    x.propertiesCode
      ? `
  for (const [id, holds] of Object.entries(properties)) {
    it(\`\${id} holds on every recorded input\`, () => {
      for (const t of traces) expect(holds(named(t.inputs), (${proc} as (...a: unknown[]) => unknown)(...t.inputs)), JSON.stringify(t.inputs)).toBe(true);
    });
  }`
      : ""
  }
});
`;

  files[".github/workflows/testament-contract.yml"] = `name: testament-contract
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
  pull-requests: write
jobs:
  contract:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npm run contract
        env:
          GITHUB_TOKEN: \${{ github.token }}
`;

  files["package.json"] =
    JSON.stringify(
      {
        name: slug,
        version: "1.0.0",
        private: true,
        type: "module",
        scripts: { test: "vitest run", contract: "testament-contract" },
        dependencies: { "@testament/engine": "file:testament/vendor/engine", "fast-check": "3.23.2", zod: "3.24.1" },
        devDependencies: { "@testament/contract-action": "file:testament/vendor/contract-action", typescript: "5.7.2", vitest: "2.1.8" },
      },
      null,
      2,
    ) + "\n";
  files["tsconfig.json"] =
    JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, skipLibCheck: true, noEmit: true }, include: ["src", "test", "testament"] }, null, 2) + "\n";
  files[".gitignore"] = "node_modules/\ndist/\n";

  const verdict = x.report ? `${x.report.summary} (seed ${x.report.seed}, ${x.report.n.toLocaleString("en-US")} inputs)` : `Proven against ${x.traces.length.toLocaleString("en-US")} recorded runs of the original.`;
  files["README.md"] = `# ${proc}

A TypeScript port of the Excel VBA procedure \`${c.entry.module}.${proc}\`, resurrected with Testament.

**Proof:** ${verdict}

## What is here
- \`src/${proc}.ts\`: the port. Every line cites the requirement it implements.
- \`.kiro/specs/${slug}/requirements.md\`: what the macro does, in EARS, with citations into \`testament/source/\`.
- \`testament/traces.json\`: inputs and outputs recorded from the original VBA. This is the contract.
- \`testament/contract.json\`: input domain, outputs, tolerances and requirements.${x.propertiesCode ? "\n- `testament/properties.ts`: one property per requirement, so a failure names the requirement it breaks." : ""}
- \`src/form.json\`: a typed form schema for the inputs.
- \`testament/vendor/\`: the Testament engine and checker (v${VENDOR_VERSION}, MIT), so this repo needs nothing but npm.

## Keeping it honest
- \`npm test\` re-runs the proof.
- \`npm run contract\` does the same and names the broken requirement. The GitHub workflow runs it on every pull request and comments on failures.
- In Kiro, the hook in \`.kiro/hooks\` runs it whenever you save a file in \`src/\`, so AI edits are caught before you commit.

## Limits
The proof covers the inputs in \`testament/traces.json\`, generated from the domain in \`testament/contract.json\`. Behaviour outside that domain is not claimed.
`;
  files["LICENSE"] = `MIT License

Copyright (c) ${year} ${x.owner}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
  return files;
}

// ---------- zip (stored, no compression; small text repos) ----------

export function zip(files: FileMap, root = ""): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
  for (const [path, content] of entries) {
    const name = Buffer.from((root ? `${root}/` : "") + path, "utf8");
    const data = Buffer.from(content, "utf8");
    const crc = crc32(data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 names
    lh.writeUInt16LE(0, 8); // stored
    lh.writeUInt32LE(0x00210000, 10); // 1980-01-01 00:00
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    local.push(lh, name, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt32LE(0x00210000, 12);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

// ---------- push to a new GitHub repository (Git Data API) ----------

export interface PushOptions {
  token: string;
  name: string;
  description?: string;
  private?: boolean;
  fetch?: typeof fetch;
  api?: string;
}

export async function pushToGitHub(files: FileMap, opts: PushOptions): Promise<{ url: string; commit: string }> {
  const f = opts.fetch ?? fetch;
  const api = opts.api ?? "https://api.github.com";
  const headers = { authorization: `Bearer ${opts.token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "testament-export" };
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await f(`${api}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!res.ok) throw new Error(`GitHub ${method} ${path} failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  };
  // auto_init gives the repo a first commit so the Git Data API can build on it.
  const repo = await call<{ full_name: string; html_url: string; default_branch: string }>("POST", "/user/repos", {
    name: opts.name,
    description: opts.description ?? "Resurrected from Excel VBA with Testament",
    private: opts.private ?? true,
    auto_init: true,
  });
  const r = `/repos/${repo.full_name}`;
  const ref = await call<{ object: { sha: string } }>("GET", `${r}/git/ref/heads/${repo.default_branch}`);
  const tree = await call<{ sha: string }>("POST", `${r}/git/trees`, {
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
  });
  const commit = await call<{ sha: string }>("POST", `${r}/git/commits`, {
    message: "Resurrect from VBA with Testament\n\nPort, EARS spec, golden traces and the living contract.",
    tree: tree.sha,
    parents: [ref.object.sha],
  });
  await call("PATCH", `${r}/git/refs/heads/${repo.default_branch}`, { sha: commit.sha, force: false });
  return { url: repo.html_url, commit: commit.sha };
}
