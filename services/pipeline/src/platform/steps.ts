/**
 * Step Functions task handlers written in TypeScript (the extractor and runner are Python Lambdas
 * between them). Each handler reads and writes the project's S3 prefix and reports its own status,
 * so the UI can stream progress. Wiring to AWS lives in lambda.ts; this file is pure logic.
 */
import { buildReport, type Contract, type GoldenTrace } from "@testament/engine";
import { codeSlices, confess } from "../confess.js";
import { sourceMap, type Extraction } from "../extraction.js";
import { exportFiles, zip } from "../export.js";
import { inferContract, type CellMap } from "../infer.js";
import { budgeted, TokenBudget, type ModelClient, type ModelResponse } from "../model.js";
import { generateProperties, loadProperties } from "../properties.js";
import type { RequirementItem } from "../requirements.js";
import { resurrect } from "../resurrect.js";
import { traceJob } from "../trace.js";
import { Platform, type StepName } from "./projects.js";
import type { Blobs } from "./table.js";

export interface StepDeps {
  platform: Platform;
  blobs: Blobs;
  bucket: string;
  model: () => ModelClient;
  traceCount?: number;
}

export interface Ids {
  userId: string;
  projectId: string;
}

export function seedFor(projectId: string): number {
  let h = 0x811c9dc5;
  for (const ch of projectId) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h % 2_147_483_647;
}

const keyOf = (ids: Ids, name: string) => `${Platform.prefixes(ids.userId, ids.projectId).data}${name}`;

async function readJson<T>(d: StepDeps, key: string): Promise<T> {
  const raw = await d.blobs.get(key);
  if (raw === null) throw new Error(`missing ${key.split("/").pop()}`);
  return JSON.parse(raw) as T;
}

async function writeJson(d: StepDeps, key: string, v: unknown) {
  await d.blobs.put(key, JSON.stringify(v), "application/json");
}

/** A model client that checks and charges the project's token budget (confess-resurrect R4). */
async function projectModel(d: StepDeps, ids: Ids): Promise<ModelClient> {
  const { project } = await d.platform.getProject(ids.userId, ids.projectId);
  const budget = new TokenBudget(project.tokenBudget, project.tokensUsed);
  const inner = budgeted(d.model(), budget);
  return {
    async complete(req): Promise<ModelResponse> {
      const res = await inner.complete(req);
      await d.platform.chargeTokens(ids.userId, ids.projectId, res.inputTokens + res.outputTokens);
      return res;
    },
  };
}

// 1. before the Python extractor
export async function markExtracting(d: StepDeps, input: Ids & { uploadKey: string }) {
  await d.platform.setStep(input.userId, input.projectId, "extract", "running", "Reading the workbook and its VBA");
  return { bucket: d.bucket, key: input.uploadKey, userId: input.userId, projectId: input.projectId, filename: input.uploadKey.split("/").pop() };
}

// 2. after the extractor: coverage + proposed contract, then wait for the user
export async function propose(d: StepDeps, input: Ids & { extract: { ok: boolean; error?: string; message?: string; extractionKey?: string }; entry?: { module: string; procedure: string } }) {
  const ids = { userId: input.userId, projectId: input.projectId };
  if (!input.extract.ok) {
    await d.platform.setStep(ids.userId, ids.projectId, "extract", "failed", input.extract.message ?? "The file could not be read.");
    throw new Error(`extract rejected: ${input.extract.error}`);
  }
  const ex = await readJson<Extraction>(d, input.extract.extractionKey!);
  await d.platform.setStep(ids.userId, ids.projectId, "extract", "done", `${ex.coverage.portable} of ${ex.coverage.procedures} procedures can be proven`, { coverage: ex.coverage });

  const entry =
    input.entry ??
    (() => {
      const fn = ex.procedures.find((p) => p.portable && p.kind === "function") ?? ex.procedures.find((p) => p.portable && p.kind === "sub" && p.params.length === 0);
      return fn ? { module: fn.module, procedure: fn.name } : null;
    })();
  if (!entry) {
    const msg = "No procedure in this file can be proven: every one is flagged in the coverage report.";
    await d.platform.setStep(ids.userId, ids.projectId, "confirm", "failed", msg);
    throw new Error(msg);
  }
  const proposal = inferContract(ex, entry.module, entry.procedure, `${ids.projectId}/${entry.procedure}`);
  await writeJson(d, keyOf(ids, "proposal.json"), proposal);
  return { ...ids, proposalKey: keyOf(ids, "proposal.json"), extractionKey: input.extract.extractionKey! };
}

// 3. waitForTaskToken (confirm) and 6. (lock)
export async function awaitGate(d: StepDeps, input: Ids & { gate: "confirm" | "lock"; taskToken: string }) {
  await d.platform.awaitGate(input.userId, input.projectId, input.gate, input.taskToken);
}

// 4. after confirm: build the runner job
export async function prepareTrace(d: StepDeps, input: Ids & { contractKey: string; extractionKey: string }) {
  const ids = { userId: input.userId, projectId: input.projectId };
  const ex = await readJson<Extraction>(d, input.extractionKey);
  const { contract, cells } = await readJson<{ contract: Contract; cells?: CellMap }>(d, input.contractKey);
  const { project } = await d.platform.getProject(ids.userId, ids.projectId);
  const seed = seedFor(ids.projectId);
  const job = traceJob(ex, contract, {
    seed,
    n: d.traceCount ?? 1000,
    ...(cells ? { cells } : {}),
    ...(cells && ex.file.type === "xlsm" ? { workbookKey: project.uploadKey } : {}),
  });
  await writeJson(d, keyOf(ids, "job.json"), job);
  await d.platform.setStep(ids.userId, ids.projectId, "trace", "running", `Running the original macro on ${job.inputs.length.toLocaleString("en-US")} generated inputs`);
  return { ...ids, bucket: d.bucket, jobKey: keyOf(ids, "job.json"), contractKey: input.contractKey, extractionKey: input.extractionKey, seed };
}

// 5. after the runner: record traces, then write the Confession
export async function confessStep(d: StepDeps, input: Ids & { contractKey: string; extractionKey: string; seed: number; runner: { ok: boolean; tracesKey?: string; traces?: number; errors?: number; timedOut?: boolean; message?: string } }) {
  const ids = { userId: input.userId, projectId: input.projectId };
  if (!input.runner.ok) {
    await d.platform.setStep(ids.userId, ids.projectId, "trace", "failed", input.runner.message ?? "The original macro could not be run.");
    throw new Error("runner failed");
  }
  await d.platform.setStep(ids.userId, ids.projectId, "trace", "done", `Recorded ${input.runner.traces} runs of the original (${input.runner.errors ?? 0} raised errors)`, {
    traces: input.runner.traces,
    errors: input.runner.errors,
  });
  await d.platform.setStep(ids.userId, ids.projectId, "confess", "running", "Writing the requirements the code implements");
  const ex = await readJson<Extraction>(d, input.extractionKey);
  const { contract } = await readJson<{ contract: Contract }>(d, input.contractKey);
  const res = await confess(ex, contract, await projectModel(d, ids));
  const { spans } = codeSlices(ex, contract);
  await writeJson(d, keyOf(ids, "requirements.json"), { items: res.items, source: sourceMap(ex), spans, rejected: res.rejected });
  await d.platform.setStep(ids.userId, ids.projectId, "confess", "done", `${res.items.length} requirements, each citing the VBA lines it comes from`, {
    count: res.items.length,
    rejected: res.rejected.length,
  });
  return { ...ids, contractKey: input.contractKey, extractionKey: input.extractionKey, seed: input.seed, tracesKey: input.runner.tracesKey! };
}

// 7. after lock: port, properties, repair loop
export async function resurrectStep(d: StepDeps, input: Ids & { contractKey: string; extractionKey: string; tracesKey: string; seed: number; requirementsKey: string }) {
  const ids = { userId: input.userId, projectId: input.projectId };
  await d.platform.setStep(ids.userId, ids.projectId, "resurrect", "running", "Writing the TypeScript port");
  const ex = await readJson<Extraction>(d, input.extractionKey);
  const { contract } = await readJson<{ contract: Contract }>(d, input.contractKey);
  const reqs = (await readJson<{ items: RequirementItem[] }>(d, input.requirementsKey)).items.map((i) => i.req);
  const traces = (await readJson<{ traces: GoldenTrace[] }>(d, input.tracesKey)).traces;
  const model = await projectModel(d, ids);
  const { slices } = codeSlices(ex, contract);
  const props = await generateProperties({ ...contract, requirements: reqs }, reqs, slices, traces, model);
  await d.blobs.put(keyOf(ids, "properties.ts"), props.code, "text/plain");
  const rounds: unknown[] = [];
  const result = await resurrect(ex, contract, reqs, traces, model, {
    properties: loadProperties(props.code),
    onRound: async (r) => {
      rounds.push(r);
      await writeJson(d, keyOf(ids, "rounds.json"), rounds);
      await d.platform.setStep(ids.userId, ids.projectId, "resurrect", "running", `Round ${r.round}: ${r.loadError ? "did not load" : `${r.matchPct}% match`}`, { round: r.round, matched: r.matched, total: r.total });
    },
  });
  await d.blobs.put(keyOf(ids, "port.ts"), result.best.code, "text/plain");
  await d.platform.setStep(
    ids.userId,
    ids.projectId,
    "resurrect",
    "done",
    result.equivalent ? `Matched every recorded run in ${result.rounds.length} round(s)` : `Best version matches ${result.best.matchPct}% after ${result.rounds.length} rounds`,
    { rounds: result.rounds.length, equivalent: result.equivalent, propertiesKept: props.kept.length, propertiesDropped: props.dropped.length },
  );
  return { ...ids, contractKey: input.contractKey, extractionKey: input.extractionKey, tracesKey: input.tracesKey, seed: input.seed, requirementsKey: input.requirementsKey };
}

// 8. the proof report and the export bundle
export async function proveStep(d: StepDeps, input: Ids & { contractKey: string; extractionKey: string; tracesKey: string; seed: number; requirementsKey: string }) {
  const ids = { userId: input.userId, projectId: input.projectId };
  await d.platform.setStep(ids.userId, ids.projectId, "prove", "running", "Checking the port against every recorded run");
  const ex = await readJson<Extraction>(d, input.extractionKey);
  const { contract: base } = await readJson<{ contract: Contract }>(d, input.contractKey);
  const reqs = (await readJson<{ items: RequirementItem[] }>(d, input.requirementsKey)).items.map((i) => i.req);
  const contract = { ...base, requirements: reqs };
  const traces = (await readJson<{ traces: GoldenTrace[] }>(d, input.tracesKey)).traces;
  const portCode = (await d.blobs.get(keyOf(ids, "port.ts")))!;
  const propertiesCode = (await d.blobs.get(keyOf(ids, "properties.ts"))) ?? undefined;
  const { loadPort } = await import("../port.js");
  const { checkEquivalence } = await import("@testament/engine");
  const result = checkEquivalence(contract, traces, loadPort(portCode, contract).candidate);
  const report = buildReport({
    contract,
    seed: input.seed,
    result,
    flaggedProcedures: Object.keys(ex.coverage.flaggedNames),
    explain: { source: sourceMap(ex), ...(propertiesCode ? { properties: loadProperties(propertiesCode) } : {}) },
  });
  await writeJson(d, keyOf(ids, "proof.json"), report);
  const files = exportFiles({ contract, portCode, ...(propertiesCode ? { propertiesCode } : {}), traces, seed: input.seed, source: sourceMap(ex), report, owner: "the project owner" });
  await d.blobs.put(keyOf(ids, "export.zip"), zip(files, contract.entry.procedure), "application/zip");
  await writeJson(d, keyOf(ids, "export.files.json"), files); // for "push to GitHub"
  await d.platform.setStep(ids.userId, ids.projectId, "prove", "done", report.summary, { verdict: report.verdict, n: report.n, matchPct: report.matchPct });
  return { ...ids, verdict: report.verdict };
}

// any failure: mark the step that was running
export async function failStep(d: StepDeps, input: Ids & { step?: StepName; error?: { Error?: string; Cause?: string } }) {
  const { steps } = await d.platform.getProject(input.userId, input.projectId);
  const running = input.step ?? steps.find((s) => s.status === "running")?.step ?? steps.find((s) => s.status === "queued")?.step ?? "extract";
  if (steps.find((s) => s.step === running)?.status === "failed") return;
  let cause = input.error?.Cause ?? input.error?.Error ?? "Unknown error";
  try {
    cause = (JSON.parse(cause) as { errorMessage?: string }).errorMessage ?? cause;
  } catch {
    /* plain text */
  }
  await d.platform.setStep(input.userId, input.projectId, running, "failed", cause.slice(0, 400));
}
