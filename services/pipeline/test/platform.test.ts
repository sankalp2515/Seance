import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { parseContract, type GoldenTrace, type Value } from "@testament/engine";
import { loadPort, ScriptedModel, type Extraction } from "../src/index.js";
import {
  awaitGate,
  confessStep,
  failStep,
  LimitError,
  markExtracting,
  MemoryBlobs,
  MemoryQueue,
  MemoryTable,
  MemoryWorkflow,
  NotFoundError,
  InvalidError,
  ConflictError,
  Platform,
  prepareTrace,
  propose,
  proveStep,
  requireUser,
  resurrectStep,
  testVerifier,
  UnauthorizedError,
  type StepDeps,
} from "../src/platform/index.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const extraction = readFileSync(fileURLToPath(new URL("./fixtures/pricing.extraction.json", import.meta.url)), "utf8");
const sample = parseContract(JSON.parse(readFileSync(root("samples/order-pricing/contract.json"), "utf8")));
const faithful = readFileSync(root("samples/order-pricing/port/OrderTotal.ts"), "utf8").replace(/from ".*engine\/src\/vba\.js"/, 'from "@testament/engine"');
const props = readFileSync(root("samples/order-pricing/properties.ts"), "utf8");

let clock: number;
let table: MemoryTable, blobs: MemoryBlobs, queue: MemoryQueue, workflow: MemoryWorkflow, platform: Platform;
let ids = 0;
beforeEach(() => {
  clock = Date.UTC(2026, 11, 3, 12);
  table = new MemoryTable(() => clock);
  blobs = new MemoryBlobs();
  queue = new MemoryQueue();
  workflow = new MemoryWorkflow();
  platform = new Platform({ table, blobs, queue, workflow, now: () => new Date(clock), newId: () => `id${++ids}` });
});

async function uploaded(user: string) {
  const { projectId } = await platform.createUpload(user, { filename: "Pricing.bas", size: 997 });
  return projectId;
}

describe("R1 auth and isolation", () => {
  it("requires a signed-in user", async () => {
    await expect(requireUser(undefined, testVerifier)).rejects.toThrow(UnauthorizedError);
    await expect(requireUser("Bearer nope", testVerifier)).rejects.toThrow(/expired/);
    await expect(requireUser("Bearer test:alice", testVerifier)).resolves.toEqual({ userId: "alice" });
  });

  it("user B cannot read, change or delete user A's project", async () => {
    const a = await uploaded("alice");
    await blobs.put(`projects/alice/${a}/proof.json`, "{}");
    await expect(platform.getProject("bob", a)).rejects.toThrow(NotFoundError);
    await expect(platform.readArtifact("bob", a, "proof.json")).rejects.toThrow(NotFoundError);
    await expect(platform.startPipeline("bob", a)).rejects.toThrow(NotFoundError);
    await expect(platform.confirmContract("bob", a, sample)).rejects.toThrow();
    await expect(platform.deleteProject("bob", a)).rejects.toThrow(NotFoundError);
    expect(await platform.listProjects("bob")).toEqual([]);
    expect((await platform.listProjects("alice")).map((p) => p.projectId)).toEqual([a]);
    expect(await platform.readArtifact("alice", a, "proof.json")).toBe("{}");
    await expect(platform.readArtifact("alice", a, "../../bob/x")).rejects.toThrow(NotFoundError);
  });

  it("deleting a project removes its files, its records and stops its run", async () => {
    const a = await uploaded("alice");
    await blobs.put(`uploads/alice/${a}/Pricing.bas`, "x");
    await blobs.put(`projects/alice/${a}/proof.json`, "{}");
    await blobs.put(`projects/alice/other/proof.json`, "{}");
    await platform.startPipeline("alice", a);
    await platform.attachExecution("alice", a, "arn:exec:1");
    const res = await platform.deleteProject("alice", a);
    expect(res.objects).toBe(2);
    expect(workflow.stopped).toEqual(["arn:exec:1"]);
    expect([...blobs.objects.keys()]).toEqual(["projects/alice/other/proof.json"]);
    expect(await table.query("USER#alice", `PROJECT#${a}`)).toEqual([]);
  });
});

describe("R3 limits", () => {
  it("validates uploads and presigns for 5 minutes, 20 MB", async () => {
    await expect(platform.createUpload("u", { filename: "a.xlsb", size: 10 })).rejects.toThrow(/xlsb/);
    await expect(platform.createUpload("u", { filename: "a.xlsm", size: 30e6 })).rejects.toThrow(InvalidError);
    await uploaded("u");
    expect(blobs.presigned[0]).toMatchObject({ maxBytes: 20 * 1024 * 1024, expiresSec: 300 });
    expect(blobs.presigned[0]!.key).toMatch(/^uploads\/u\/id\d+\/Pricing\.bas$/);
  });

  it("allows 10 uploads per hour, then resets the next hour", async () => {
    for (let i = 0; i < 10; i++) await uploaded("u");
    await expect(uploaded("u")).rejects.toThrow(LimitError);
    await expect(uploaded("someone-else")).resolves.toBeTruthy();
    clock += 3_600_000;
    await expect(uploaded("u")).resolves.toBeTruthy();
  });

  it("allows 20 pipeline runs per day and one at a time per project", async () => {
    const p = await uploaded("u");
    await platform.startPipeline("u", p);
    await expect(platform.startPipeline("u", p)).rejects.toThrow(ConflictError);
    for (let i = 0; i < 19; i++) {
      await platform.setStep("u", p, "extract", "failed", "x");
      await platform.startPipeline("u", p);
    }
    await platform.setStep("u", p, "extract", "failed", "x");
    await expect(platform.startPipeline("u", p)).rejects.toThrow(/20 times per day/);
  });
});

describe("R2 jobs: the whole pipeline with in-memory AWS", () => {
  it("extract → confirm → trace → confess → lock → resurrect → prove, streaming status", async () => {
    const user = "alice";
    const p = await uploaded(user);
    await platform.startPipeline(user, p);
    const start = queue.messages[0] as { userId: string; projectId: string; uploadKey: string };
    expect(start).toMatchObject({ type: "start", userId: user, projectId: p });

    const model = new ScriptedModel([
      () => JSON.stringify({ requirements: sample.requirements }), // confession
      () => "```ts\n" + props + "\n```", // properties
      () => "```ts\n" + faithful.replace("vbaRound(subtotal * (1 - disc) * (1 + tax), 2)", "Math.round(subtotal * (1 - disc) * (1 + tax) * 100) / 100") + "\n```", // port round 1
      () => "```ts\n" + faithful + "\n```", // repair
    ]);
    const d: StepDeps = { platform, blobs, bucket: "b", model: () => model, traceCount: 400 };

    // extract (the Python Lambda's work is simulated with its real output for Pricing.bas)
    const ex1 = await markExtracting(d, start);
    expect(ex1).toMatchObject({ bucket: "b", key: start.uploadKey });
    await blobs.put(`projects/${user}/${p}/extraction.json`, extraction);
    const prop = await propose(d, { userId: user, projectId: p, extract: { ok: true, extractionKey: `projects/${user}/${p}/extraction.json` } });
    const proposal = JSON.parse((await blobs.get(prop.proposalKey))!);
    expect(proposal.contract.entry.procedure).toBe("OrderTotal");

    await awaitGate(d, { userId: user, projectId: p, gate: "confirm", taskToken: "tok-1" });
    expect((await platform.getProject(user, p)).project.waitingFor).toBe("confirm");
    await expect(platform.lockRequirements(user, p)).rejects.toThrow(ConflictError);
    await expect(platform.confirmContract(user, p, { ...sample, inputs: [] })).rejects.toThrow(InvalidError);
    // the user narrows the proposed domain to the real one before confirming
    await platform.confirmContract(user, p, { ...sample, id: `${p}/OrderTotal`, requirements: [] });
    expect(workflow.resumed[0]).toMatchObject({ taskToken: "tok-1", output: { contractKey: `projects/${user}/${p}/contract.json` } });

    const tr = await prepareTrace(d, { userId: user, projectId: p, contractKey: `projects/${user}/${p}/contract.json`, extractionKey: prop.extractionKey });
    const job = JSON.parse((await blobs.get(tr.jobKey))!) as { inputs: Value[][] };
    expect(job.inputs).toHaveLength(400);
    // traces keep synthetic inputs only (R3.2): every input comes from the generator, none from the workbook
    // the runner (LibreOffice) is simulated by the reference port, which matches it on 1,000/1,000 recorded runs
    const reference = loadPort(faithful, sample).candidate;
    const traces: GoldenTrace[] = job.inputs.map((inputs) => ({ inputs, outputs: [reference(...inputs) as Value] }));
    await blobs.put(`projects/${user}/${p}/traces.json`, JSON.stringify({ traces }));

    const cf = await confessStep(d, { ...tr, runner: { ok: true, tracesKey: `projects/${user}/${p}/traces.json`, traces: 400, errors: 0 } });
    await awaitGate(d, { userId: user, projectId: p, gate: "lock", taskToken: "tok-2" });
    await platform.editRequirements(user, p, { op: "update", id: "REQ-1", text: "THE SYSTEM SHALL compute the subtotal as qty multiplied by unitPrice." });
    await expect(platform.lockRequirements(user, p)).rejects.toThrow(/lock every requirement/);
    await platform.editRequirements(user, p, { op: "lockAll" });
    await platform.lockRequirements(user, p);
    expect(workflow.resumed[1]!.taskToken).toBe("tok-2");

    const rs = await resurrectStep(d, { ...cf, requirementsKey: `projects/${user}/${p}/requirements.json` });
    const rounds = JSON.parse((await blobs.get(`projects/${user}/${p}/rounds.json`))!);
    expect(rounds.map((r: { matched: number }) => r.matched)).toEqual([expect.any(Number), 400]);
    expect(rounds[0].matched).toBeLessThan(400);

    const pv = await proveStep(d, rs);
    expect(pv.verdict).toBe("equivalent");
    const proof = JSON.parse(await platform.readArtifact(user, p, "proof.json"));
    expect(proof).toMatchObject({ verdict: "equivalent", n: 400, matched: 400 });
    expect((await blobs.get(`projects/${user}/${p}/export.zip`))!.length).toBeGreaterThan(1000);

    const view = await platform.getProject(user, p);
    expect(view.project.state).toBe("done");
    expect(view.project.tokensUsed).toBe(4000);
    expect(view.steps.map((s) => `${s.step}:${s.status}`)).toEqual([
      "extract:done",
      "confirm:done",
      "trace:done",
      "confess:done",
      "lock:done",
      "resurrect:done",
      "prove:done",
    ]);
    expect(view.events.some((e) => e.message?.startsWith("Round 2: 100% match"))).toBe(true);
    const later = await platform.getProject(user, p, view.events.at(-1)!.cursor);
    expect(later.events).toEqual([]);
  });

  it("a rejected file or a failed step is reported on the step that failed", async () => {
    const p = await uploaded("u");
    await platform.startPipeline("u", p);
    const d: StepDeps = { platform, blobs, bucket: "b", model: () => new ScriptedModel([() => "{}"]) };
    await expect(propose(d, { userId: "u", projectId: p, extract: { ok: false, error: "no-vba", message: "No VBA macros were found in this file." } })).rejects.toThrow();
    let v = await platform.getProject("u", p);
    expect(v.steps[0]).toMatchObject({ step: "extract", status: "failed", message: "No VBA macros were found in this file." });
    expect(v.project.state).toBe("failed");

    await platform.startPipeline("u", p);
    await platform.setStep("u", p, "trace", "running");
    await failStep(d, { userId: "u", projectId: p, error: { Error: "Lambda.Unknown", Cause: JSON.stringify({ errorMessage: "Task timed out after 90 seconds" }) } });
    v = await platform.getProject("u", p);
    expect(v.steps.find((s) => s.step === "trace")).toMatchObject({ status: "failed", message: "Task timed out after 90 seconds" });
  });

  it("stops at the project's token budget with a clear message", async () => {
    const p = await uploaded("u");
    await table.put({ ...(await table.get("USER#u", `PROJECT#${p}`))!, tokenBudget: 1500 });
    await blobs.put(`projects/u/${p}/extraction.json`, extraction);
    await blobs.put(`projects/u/${p}/contract.json`, JSON.stringify({ contract: sample }));
    const d: StepDeps = { platform, blobs, bucket: "b", model: () => new ScriptedModel([() => "not json"], 2000) };
    const input = { userId: "u", projectId: p, contractKey: `projects/u/${p}/contract.json`, extractionKey: `projects/u/${p}/extraction.json`, seed: 1, runner: { ok: true, tracesKey: "x", traces: 1 } };
    await expect(confessStep(d, input)).rejects.toThrow(/JSON/); // first call spends 2,000 of 1,500
    await expect(confessStep(d, input)).rejects.toThrow(/model budget/);
  });
});

void (null as unknown as Extraction);
