import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { changedRequirements, checkManifest, manifestForModule, normaliseEngineImports, runCheck } from "../src/check.js";
import { parseContract } from "@testament/engine";
import { upsertComment, prFromEvent } from "../src/github.js";
import { COMMENT_MARKER, markdown, terminal } from "../src/report.js";

const sample = fileURLToPath(new URL("../../../samples/order-pricing/", import.meta.url));
const manifest = join(sample, "testament.json");
const port = readFileSync(join(sample, "port/OrderTotal.ts"), "utf8");
const CAP_LINE = "  if (disc > 0.15) disc = 0.15; // REQ-4\n";

describe("testament-contract check", () => {
  it("passes for the faithful port", () => {
    const r = checkManifest(manifest);
    expect(r.loadError).toBeUndefined();
    expect(r).toMatchObject({ ok: true, total: 1000, matched: 1000, propertyViolations: 0 });
    expect(terminal(r)).toMatch(/✓ order-pricing: 1000\/1000/);
  });

  it("acceptance: a PR that removes the 15% discount cap fails and names the cap requirement", () => {
    expect(port).toContain(CAP_LINE);
    const r = checkManifest(manifest, port.replace(CAP_LINE, ""));
    expect(r.ok).toBe(false);
    expect(r.byRequirement[0]!.id).toBe("REQ-4");
    expect(r.failures[0]!.requirementId).toBe("REQ-4");
    const md = markdown([r]);
    expect(md).toContain(COMMENT_MARKER);
    expect(md).toMatch(/\| REQ-4 \| \d+ \| IF the discount exceeds 0\.15 THEN THE SYSTEM SHALL cap it at 0\.15\. \|/);
    expect(md).toMatch(/original: [\d.]+\nnew:      [\d.]+/);
  });

  it("names the rounding requirement when Math.round replaces VBA Round", () => {
    const r = checkManifest(manifest, port.replace("vbaRound(subtotal * (1 - disc) * (1 + tax), 2)", "Math.round(subtotal * (1 - disc) * (1 + tax) * 100) / 100"));
    expect(r.ok).toBe(false);
    expect(r.total - r.matched).toBe(7);
    expect(r.byRequirement[0]!.id).toBe("REQ-6");
  });

  it("reports a module that no longer loads instead of crashing", () => {
    const r = checkManifest(manifest, 'import x from "left-pad";\n' + port);
    expect(r.ok).toBe(false);
    expect(r.loadError).toMatch(/left-pad/);
    expect(markdown([r])).toMatch(/could not load/);
  });

  it("finds the manifest that owns a module (Kiro on-save hook) and ignores other files", () => {
    expect(manifestForModule(join(sample, "port/OrderTotal.ts"), sample)).toBe(manifest);
    expect(manifestForModule(join(sample, "Pricing.bas"), sample)).toBeNull();
  });

  it("rewrites monorepo-relative engine imports only", () => {
    expect(normaliseEngineImports('import { vbaRound } from "../../../packages/engine/src/vba.js";')).toBe('import { vbaRound } from "@testament/engine";');
    expect(normaliseEngineImports('import x from "../lib/other.js";')).toBe('import x from "../lib/other.js";');
  });
});

describe("naming the rule a change touched", () => {
  it("lists the requirements whose tagged lines were removed or edited", () => {
    expect(changedRequirements(port, port.replace(CAP_LINE, ""))).toEqual(["REQ-4"]);
    expect(changedRequirements(port, port.replace("disc = disc + 0.05; // REQ-3", "disc = disc + 0.06; // REQ-3"))).toEqual(["REQ-3"]);
    expect(changedRequirements(port, port)).toEqual([]);
    expect(changedRequirements(undefined, port)).toEqual([]);
  });

  it("an edited volume bonus is reported as REQ-3 when the proven port is known", () => {
    const read = (f: string) => readFileSync(join(sample, f), "utf8");
    const changed = port.replace("disc = disc + 0.05; // REQ-3", "disc = disc + 0.06; // REQ-3");
    const r = runCheck({
      name: "order-pricing",
      contract: parseContract(JSON.parse(read("contract.json"))),
      traces: (JSON.parse(read("traces.json")) as { traces: never[] }).traces,
      moduleCode: normaliseEngineImports(changed),
      propertiesCode: read("properties.ts"),
      provenModuleCode: normaliseEngineImports(port),
    });
    expect(r.ok).toBe(false);
    expect(r.failures.filter((f) => f.kind === "trace").every((f) => f.requirementId === "REQ-3")).toBe(true);
  });
});

describe("GitHub integration", () => {
  it("reads the PR from the event and keeps one sticky comment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "testament-"));
    const ev = join(dir, "event.json");
    writeFileSync(ev, JSON.stringify({ pull_request: { number: 7 } }));
    const pr = prFromEvent({ GITHUB_EVENT_PATH: ev, GITHUB_REPOSITORY: "acme/pricing" });
    expect(pr).toEqual({ owner: "acme", repo: "pricing", number: 7 });

    const calls: [string, RequestInit | undefined][] = [];
    const mk = (existing: object[]) =>
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push([url, init]);
        return new Response(JSON.stringify(init?.method ? {} : existing), { status: 200 });
      }) as unknown as typeof fetch;
    expect(await upsertComment(pr!, "body", "t", mk([]), "https://api.test")).toBe("created");
    expect(calls.at(-1)![0]).toBe("https://api.test/repos/acme/pricing/issues/7/comments");
    expect(await upsertComment(pr!, "body", "t", mk([{ id: 99, body: `x ${COMMENT_MARKER}` }]), "https://api.test")).toBe("updated");
    expect(calls.at(-1)![0]).toBe("https://api.test/repos/acme/pricing/issues/comments/99");
    expect(calls.at(-1)![1]!.method).toBe("PATCH");
  });
});
