import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseContract, type Contract, type GoldenTrace } from "@testament/engine";
import {
  applyEdit,
  BudgetExceededError,
  budgeted,
  confess,
  formSchema,
  inferContract,
  lineDiff,
  loadPort,
  lockedRequirements,
  PortLoadError,
  requirementErrors,
  resurrect,
  ScriptedModel,
  sourceMap,
  TokenBudget,
  traceJob,
  RequirementEditError,
  type Extraction,
  type RequirementItem,
} from "../src/index.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const ex = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/pricing.extraction.json", import.meta.url)), "utf8")) as Extraction;
const sample: Contract = parseContract(JSON.parse(readFileSync(root("samples/order-pricing/contract.json"), "utf8")));
const traces = (JSON.parse(readFileSync(root("packages/engine/test/fixtures/order-pricing.traces.json"), "utf8")) as { traces: GoldenTrace[] }).traces;
const faithful = readFileSync(root("samples/order-pricing/port/OrderTotal.ts"), "utf8").replace(/from ".*engine\/src\/vba\.js"/, 'from "@testament/engine"');
const naive = faithful.replace("vbaRound(subtotal * (1 - disc) * (1 + tax), 2)", "Math.round(subtotal * (1 - disc) * (1 + tax) * 100) / 100");
const fence = (code: string) => "Here it is:\n```ts\n" + code + "\n```";
const source = sourceMap(ex);
const spans = [{ module: "Pricing", start: 6, end: 23 }];

describe("R1 contract inference", () => {
  it("proposes typed inputs from the signature and the code, with evidence", () => {
    const p = inferContract(ex, "Pricing", "OrderTotal");
    expect(p.status).toBe("proposed");
    const byName = Object.fromEntries(p.contract.inputs.map((i) => [i.name, i]));
    expect(byName.qty).toMatchObject({ type: "integer", min: 0 });
    expect((byName.qty as { max: number }).max).toBeGreaterThanOrEqual(200);
    expect(byName.unitPrice).toMatchObject({ type: "number", decimals: 2 });
    expect(byName.tier).toEqual({ name: "tier", type: "enum", values: ["A", "B", "C", "OTHER"] });
    expect(byName.region).toEqual({ name: "region", type: "enum", values: ["EU", "US", "OTHER"] });
    expect(p.contract.outputs).toEqual([{ name: "OrderTotal", type: "number", decimals: 2 }]);
    expect(p.notes.find((n) => n.field === "qty")?.evidence.join(" ")).toMatch(/compared with 100/);
    expect(p.notes.find((n) => n.field === "qty")?.assumed).toBe(true);
  });

  it("maps a Sub's cell reads and writes", () => {
    const p = inferContract(ex, "Pricing", "RecalcSheet");
    expect(p.cells).toMatchObject({ inputs: ["A2", "B2", "C2", "D2"], outputs: ["E2"] });
    expect(p.contract.entry.kind).toBe("sub");
  });

  it("refuses flagged procedures", () => {
    const flagged = structuredClone(ex);
    flagged.procedures[0]!.portable = false;
    flagged.procedures[0]!.flags = ["file I/O (Kill/MkDir/RmDir/FileCopy/Name)"];
    expect(() => inferContract(flagged, "Pricing", "OrderTotal")).toThrow(/flagged/);
  });

  it("builds the runner job with generated inputs", () => {
    const job = traceJob(ex, sample, { seed: 20261204, n: 1000 });
    expect(job.inputs).toHaveLength(1000);
    expect(job.entry).toEqual(sample.entry);
    expect(job.modules[0]!.name).toBe("Pricing");
  });
});

describe("R2 confession", () => {
  it("accepts the sample requirements and rejects bad citations and non-EARS text", () => {
    for (const r of sample.requirements) expect(requirementErrors(r, source, spans)).toEqual([]);
    expect(requirementErrors({ id: "REQ-9", text: "THE SYSTEM SHALL x", citation: "Pricing:90-91" }, source)[0]).toMatch(/outside Pricing/);
    expect(requirementErrors({ id: "REQ-9", text: "THE SYSTEM SHALL x", citation: "Nope:1-1" }, source)[0]).toMatch(/does not exist/);
    expect(requirementErrors({ id: "REQ-9", text: "Computes stuff", citation: "Pricing:8-8" }, source)[0]).toMatch(/EARS/);
    expect(requirementErrors({ id: "REQ-9", text: "THE SYSTEM SHALL x", citation: "Pricing:4-5" }, source)[0]).toMatch(/blank lines or comments/);
    expect(requirementErrors({ id: "REQ-9", text: "THE SYSTEM SHALL x", citation: "Pricing:27-27" }, source, spans)[0]).toMatch(/outside the entry/);
  });

  it("regenerates invalid requirements, then numbers them in code order", async () => {
    const bad = { id: "REQ-2", text: "THE SYSTEM SHALL cap the discount at 0.15.", citation: "Pricing:99-99" };
    const model = new ScriptedModel([
      () => JSON.stringify({ requirements: [sample.requirements[5], bad, sample.requirements[0]] }),
      (req) => {
        expect(req.prompt).toMatch(/outside Pricing/);
        return "```json\n" + JSON.stringify({ requirements: [{ ...bad, citation: "Pricing:16-16" }] }) + "\n```";
      },
    ]);
    const res = await confess(ex, sample, model);
    expect(res.attempts).toBe(2);
    expect(res.rejected).toEqual([]);
    expect(res.items.map((i) => [i.req.id, i.req.citation])).toEqual([
      ["REQ-1", "Pricing:8-8"],
      ["REQ-2", "Pricing:16-16"],
      ["REQ-3", "Pricing:22-22"],
    ]);
    expect(model.calls[0]!.prompt).toContain("  15| ");
    expect(model.calls[0]!.prompt).not.toMatch(/sample|cell value/i);
  });

  it("lets users edit, delete and lock; porting needs every requirement locked", () => {
    let items: RequirementItem[] = sample.requirements.map((req) => ({ req, locked: false, author: "model" }));
    items = applyEdit(items, { op: "update", id: "REQ-1", text: "THE SYSTEM SHALL multiply qty by unitPrice." }, source, spans);
    expect(items[0]!.author).toBe("user");
    items = applyEdit(items, { op: "add", text: "WHEN qty >= 100 THE SYSTEM SHALL add 0.05.", citation: "Pricing:15-15" }, source, spans);
    expect(items.at(-1)!.req.id).toBe("REQ-7");
    items = applyEdit(items, { op: "delete", id: "REQ-7" }, source, spans);
    expect(() => applyEdit(items, { op: "add", text: "nope", citation: "Pricing:15-15" }, source, spans)).toThrow(RequirementEditError);
    items = applyEdit(items, { op: "lock", id: "REQ-1" }, source);
    expect(() => applyEdit(items, { op: "delete", id: "REQ-1" }, source)).toThrow(/locked/);
    expect(() => lockedRequirements(items)).toThrow(/REQ-2/);
    items = applyEdit(items, { op: "lockAll" }, source);
    expect(lockedRequirements(items)).toHaveLength(6);
  });
});

describe("R3 resurrection", () => {
  it("loads a port in a sandbox and rejects unsafe code", () => {
    const { candidate } = loadPort(faithful, sample);
    expect(candidate(150, 10, "C", "EU")).toBe(1530);
    expect(() => loadPort('import fs from "fs";\nexport function OrderTotal(){return 1}', sample)).toThrow(PortLoadError);
    expect(() => loadPort("export function OrderTotal(){ return process.env.X }", sample)).toThrow(/process/);
    expect(() => loadPort("export function Other(){ return 1 }", sample)).toThrow(/named OrderTotal/);
    const loop = loadPort("export function OrderTotal(q: number){ while (q > 0) {} return q }", sample, { callTimeoutMs: 20 });
    expect(() => loop.candidate(1, 1, "A", "EU")).toThrow(/timed out/);
  });

  it("repairs from mismatches until the port matches every golden trace, recording each round", async () => {
    const model = new ScriptedModel([
      () => fence('import fs from "fs";\n' + naive),
      (req) => {
        expect(req.prompt).toMatch(/failed to load/);
        return fence(naive);
      },
      (req) => {
        expect(req.prompt).toMatch(/matched the original macro on 993 of 1000/);
        expect(req.prompt).toMatch(/REQ-6/);
        return fence(faithful);
      },
    ]);
    const seen: number[] = [];
    const res = await resurrect(ex, sample, sample.requirements, traces, model, { onRound: (r) => void seen.push(r.matched) });
    expect(seen).toEqual([0, 993, 1000]);
    expect(res.equivalent).toBe(true);
    expect(res.best.round).toBe(3);
    expect(res.rounds[1]!.loadError).toBeUndefined();
    expect(res.rounds[0]!.loadError).toMatch(/fs/);
    expect(res.rounds[2]!.diff.some((l) => l.startsWith("+ ") && l.includes("vbaRound"))).toBe(true);
  });

  it("stops at 5 rounds and returns the best version with its mismatches", async () => {
    const model = new ScriptedModel([() => fence(naive)]);
    const res = await resurrect(ex, sample, sample.requirements, traces, model, { maxRounds: 9 });
    expect(res.rounds).toHaveLength(5);
    expect(res.equivalent).toBe(false);
    expect(res.bestResult!.mismatches).toHaveLength(7);
  });

  it("form schema follows the contract", () => {
    const f = formSchema(sample);
    expect(f.title).toBe("Order Total");
    expect(f.fields[0]).toEqual({ name: "qty", label: "Qty", control: "number", min: 1, max: 500, step: 1 });
    expect(f.fields[1]).toMatchObject({ control: "number", step: 0.01 });
    expect(f.fields[2]).toEqual({ name: "tier", label: "Tier", control: "select", options: ["A", "B", "C", "D"] });
  });

  it("diffs lines", () => {
    expect(lineDiff("a\nb\nc", "a\nx\nc")).toEqual(["- b", "+ x"]);
  });
});

describe("R4 cost control", () => {
  it("stops with a clear message once the token budget is spent", async () => {
    const budget = new TokenBudget(2500);
    const model = budgeted(new ScriptedModel([() => "{}"], 1000), budget);
    await model.complete({ system: "", prompt: "" });
    await model.complete({ system: "", prompt: "" });
    await model.complete({ system: "", prompt: "" });
    expect(budget.used).toBe(3000);
    await expect(model.complete({ system: "", prompt: "" })).rejects.toThrow(BudgetExceededError);
    await expect(model.complete({ system: "", prompt: "" })).rejects.toThrow(/model budget/);
  });
});
