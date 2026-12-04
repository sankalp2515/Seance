/**
 * Projects, jobs and limits (platform R1-R3). Framework-agnostic: the web app's route handlers
 * and the Step Functions task Lambdas both call this with the authenticated user id.
 *
 * Pipeline: extract → scan → (await confirm) → trace → confess → (await lock) → resurrect → prove.
 */
import { randomUUID } from "node:crypto";
import type { Contract } from "@testament/engine";
import { confirmContract, type CellMap } from "../infer.js";
import { applyEdit, lockedRequirements, type RequirementEdit, type RequirementItem, type Span } from "../requirements.js";
import type { Blobs, Item, Queue, Table, Workflow } from "./table.js";

export const STEPS = ["extract", "confirm", "trace", "confess", "lock", "resurrect", "prove"] as const;
export type StepName = (typeof STEPS)[number];
export type StepStatus = "pending" | "queued" | "running" | "waiting" | "done" | "failed";
export type Gate = "confirm" | "lock";

export const LIMITS = {
  uploadsPerHour: 10,
  runsPerDay: 20,
  /** all users together: bounds the daily model spend whatever happens to the per-user limits */
  runsPerDayGlobal: 200,
  maxUploadBytes: 20 * 1024 * 1024,
  presignSeconds: 300,
  defaultTokenBudget: 400_000,
};

export class NotFoundError extends Error {
  readonly status = 404;
}
export class ConflictError extends Error {
  readonly status = 409;
}
export class LimitError extends Error {
  readonly status = 429;
}
export class InvalidError extends Error {
  readonly status = 400;
}

export interface Project {
  projectId: string;
  name: string;
  filename: string;
  uploadKey: string;
  createdAt: string;
  state: "awaiting-upload" | "queued" | "running" | "waiting" | "done" | "failed";
  gate?: { kind: Gate; taskToken: string };
  executionArn?: string;
  tokenBudget: number;
  tokensUsed: number;
  message?: string;
}

export interface StepRecord {
  step: StepName;
  status: StepStatus;
  at: string;
  message?: string;
  detail?: Record<string, unknown>;
}

export interface Deps {
  table: Table;
  blobs: Blobs;
  queue: Queue;
  workflow: Workflow;
  now?: () => Date;
  newId?: () => string;
}

const ALLOWED = [".xlsm", ".xls", ".bas"];

/** Same rules as the extractor's check, applied before the upload so users hear "no" early. */
export function checkUploadRequest(filename: string, size: number): string {
  const ext = (filename.match(/\.[^.]+$/)?.[0] ?? "").toLowerCase();
  const help = "In Excel choose File > Save As > Excel Macro-Enabled Workbook (*.xlsm), or export the module as a .bas file.";
  if (ext === ".xlsb") throw new InvalidError(`Binary workbooks (.xlsb) are not supported yet. ${help}`);
  if (ext === ".xlsx") throw new InvalidError(`.xlsx files cannot contain macros. ${help}`);
  if (!ALLOWED.includes(ext)) throw new InvalidError(`"${ext || filename}" is not supported. Upload .xlsm, .xls or .bas. ${help}`);
  if (!Number.isFinite(size) || size <= 0) throw new InvalidError("The file is empty.");
  if (size > LIMITS.maxUploadBytes) throw new InvalidError(`The file is ${(size / 1048576).toFixed(1)} MB; the limit is 20 MB.`);
  return ext;
}

const userPk = (u: string) => {
  if (!/^[\w-]{1,128}$/.test(u)) throw new InvalidError("bad user id");
  return `USER#${u}`;
};
const projSk = (p: string) => {
  if (!/^[\w-]{1,64}$/.test(p)) throw new NotFoundError("no such project");
  return `PROJECT#${p}`;
};

export class Platform {
  private readonly now: () => Date;
  private readonly newId: () => string;
  constructor(private readonly d: Deps) {
    this.now = d.now ?? (() => new Date());
    this.newId = d.newId ?? (() => randomUUID().replace(/-/g, "").slice(0, 20));
  }

  /** Prefixes owned by one project; deleting the project deletes both. */
  static prefixes(userId: string, projectId: string) {
    return { uploads: `uploads/${userId}/${projectId}/`, data: `projects/${userId}/${projectId}/` };
  }

  private async limit(userId: string, kind: "uploads" | "runs") {
    const t = this.now().getTime();
    const [bucket, window, max] =
      kind === "uploads" ? [Math.floor(t / 3_600_000), 3600, LIMITS.uploadsPerHour] : [Math.floor(t / 86_400_000), 86_400, LIMITS.runsPerDay];
    const n = await this.d.table.increment(userPk(userId), `RATE#${kind}#${bucket}`, "count", 1, Math.floor(t / 1000) + window * 2);
    if (n > max) {
      throw new LimitError(kind === "uploads" ? `You can upload ${max} files per hour. Try again later.` : `You can run the pipeline ${max} times per day. Try again tomorrow.`);
    }
    if (kind === "runs") {
      const all = await this.d.table.increment("GLOBAL", `RATE#runs#${bucket}`, "count", 1, Math.floor(t / 1000) + window * 2);
      if (all > LIMITS.runsPerDayGlobal) throw new LimitError("Testament has reached today's run limit for everyone. Try again tomorrow.");
    }
  }

  private async load(userId: string, projectId: string): Promise<Project & Item> {
    const item = await this.d.table.get(userPk(userId), projSk(projectId));
    if (!item) throw new NotFoundError("no such project");
    return item as Project & Item;
  }

  private async save(userId: string, p: Project) {
    await this.d.table.put({ ...p, pk: userPk(userId), sk: projSk(p.projectId) });
  }

  // ---------- R1/R3: upload ----------
  async createUpload(userId: string, req: { filename: string; size: number; name?: string }) {
    checkUploadRequest(req.filename, req.size);
    await this.limit(userId, "uploads");
    const projectId = this.newId();
    const safe = req.filename.replace(/[^\w.\- ]/g, "_").slice(-100);
    const uploadKey = `${Platform.prefixes(userId, projectId).uploads}${safe}`;
    const p: Project = {
      projectId,
      name: req.name?.trim() || safe.replace(/\.[^.]+$/, ""),
      filename: safe,
      uploadKey,
      createdAt: this.now().toISOString(),
      state: "awaiting-upload",
      tokenBudget: LIMITS.defaultTokenBudget,
      tokensUsed: 0,
    };
    await this.save(userId, p);
    const upload = await this.d.blobs.presignPut(uploadKey, { maxBytes: LIMITS.maxUploadBytes, expiresSec: LIMITS.presignSeconds });
    return { projectId, upload };
  }

  // ---------- R2: jobs ----------
  async startPipeline(userId: string, projectId: string) {
    const p = await this.load(userId, projectId);
    if (["queued", "running", "waiting"].includes(p.state)) throw new ConflictError("This project is already running.");
    await this.limit(userId, "runs");
    p.state = "queued";
    delete p.message;
    await this.save(userId, p);
    for (const s of STEPS) await this.setStep(userId, projectId, s, s === "extract" ? "queued" : "pending");
    await this.d.queue.send({ type: "start", userId, projectId, uploadKey: p.uploadKey });
  }

  async setStep(userId: string, projectId: string, step: StepName, status: StepStatus, message?: string, detail?: Record<string, unknown>) {
    const at = this.now().toISOString();
    const rec: StepRecord = { step, status, at, ...(message ? { message } : {}), ...(detail ? { detail } : {}) };
    const base = `${projSk(projectId)}#`;
    await this.d.table.put({ pk: userPk(userId), sk: `${base}STEP#${STEPS.indexOf(step)}-${step}`, ...rec });
    await this.d.table.put({ pk: userPk(userId), sk: `${base}EVENT#${at}#${this.newId()}`, ...rec });
    if (status === "failed" || (step === "prove" && status === "done")) {
      const p = await this.load(userId, projectId);
      p.state = status === "failed" ? "failed" : "done";
      if (message) p.message = message;
      delete p.gate;
      await this.save(userId, p);
    } else if (status === "running") {
      const p = await this.load(userId, projectId);
      if (p.state !== "running") {
        p.state = "running";
        await this.save(userId, p);
      }
    }
  }

  async attachExecution(userId: string, projectId: string, executionArn: string) {
    const p = await this.load(userId, projectId);
    p.executionArn = executionArn;
    p.state = "running";
    await this.save(userId, p);
  }

  /** Step Functions `.waitForTaskToken`: park the run until the user acts. */
  async awaitGate(userId: string, projectId: string, kind: Gate, taskToken: string, detail?: Record<string, unknown>) {
    const p = await this.load(userId, projectId);
    p.gate = { kind, taskToken };
    p.state = "waiting";
    await this.save(userId, p);
    await this.setStep(userId, projectId, kind, "waiting", kind === "confirm" ? "Check the proposed contract and confirm it." : "Review the requirements and lock them.", detail);
  }

  private async passGate(userId: string, projectId: string, kind: Gate, output: Record<string, unknown>) {
    const p = await this.load(userId, projectId);
    if (p.gate?.kind !== kind) throw new ConflictError(kind === "confirm" ? "The contract is not waiting for confirmation." : "The requirements are not waiting to be locked.");
    const token = p.gate.taskToken;
    delete p.gate;
    p.state = "running";
    await this.save(userId, p);
    await this.setStep(userId, projectId, kind, "done");
    await this.d.workflow.resume(token, { userId, projectId, ...output });
  }

  // ---------- user actions at the gates ----------
  async confirmContract(userId: string, projectId: string, edited: unknown, cells?: CellMap) {
    let contract: Contract;
    try {
      contract = confirmContract(edited).contract;
    } catch (e) {
      throw new InvalidError(e instanceof Error ? e.message : String(e));
    }
    const key = `${Platform.prefixes(userId, projectId).data}contract.json`;
    await this.d.blobs.put(key, JSON.stringify({ contract, ...(cells ? { cells } : {}) }), "application/json");
    await this.passGate(userId, projectId, "confirm", { contractKey: key });
  }

  async editRequirements(userId: string, projectId: string, edit: RequirementEdit) {
    await this.load(userId, projectId);
    const key = `${Platform.prefixes(userId, projectId).data}requirements.json`;
    const raw = await this.d.blobs.get(key);
    if (!raw) throw new ConflictError("There are no requirements yet.");
    const doc = JSON.parse(raw) as { items: RequirementItem[]; source: Record<string, string>; spans: Span[] };
    try {
      doc.items = applyEdit(doc.items, edit, doc.source, doc.spans);
    } catch (e) {
      throw new InvalidError(e instanceof Error ? e.message : String(e));
    }
    await this.d.blobs.put(key, JSON.stringify(doc), "application/json");
    return doc.items;
  }

  async lockRequirements(userId: string, projectId: string) {
    const key = `${Platform.prefixes(userId, projectId).data}requirements.json`;
    const raw = await this.d.blobs.get(key);
    if (!raw) throw new ConflictError("There are no requirements yet.");
    const doc = JSON.parse(raw) as { items: RequirementItem[] };
    try {
      lockedRequirements(doc.items);
    } catch (e) {
      throw new InvalidError(e instanceof Error ? e.message : String(e));
    }
    await this.passGate(userId, projectId, "lock", { requirementsKey: key });
  }

  // ---------- reads ----------
  async getProject(userId: string, projectId: string, sinceEvent?: string) {
    const p = await this.load(userId, projectId);
    const base = `${projSk(projectId)}#`;
    const strip = ({ pk: _pk, sk: _sk, ...rest }: Item) => rest;
    const steps = (await this.d.table.query(userPk(userId), `${base}STEP#`)).map((i) => strip(i) as unknown as StepRecord);
    const events = (await this.d.table.query(userPk(userId), `${base}EVENT#`))
      .filter((i) => !sinceEvent || i.sk > `${base}EVENT#${sinceEvent}`)
      .map((i) => ({ cursor: i.sk.slice(`${base}EVENT#`.length), ...(strip(i) as unknown as StepRecord) }));
    const { pk: _pk, sk: _sk, gate, ...project } = p;
    return { project: { ...project, ...(gate ? { waitingFor: gate.kind } : {}) }, steps, events };
  }

  /** What the account page shows: today's runs and this hour's uploads against their limits, and the project count. */
  async usage(userId: string) {
    const t = this.now().getTime();
    const day = Math.floor(t / 86_400_000), hour = Math.floor(t / 3_600_000);
    const count = async (sk: string) => Number((await this.d.table.get(userPk(userId), sk))?.count ?? 0);
    const [runsToday, uploadsThisHour, projects] = await Promise.all([
      count(`RATE#runs#${day}`),
      count(`RATE#uploads#${hour}`),
      this.listProjects(userId).then((p) => p.length),
    ]);
    return {
      runsToday: Math.min(runsToday, LIMITS.runsPerDay), runsPerDay: LIMITS.runsPerDay,
      uploadsThisHour: Math.min(uploadsThisHour, LIMITS.uploadsPerHour), uploadsPerHour: LIMITS.uploadsPerHour,
      projects,
      runsResetAt: new Date((day + 1) * 86_400_000).toISOString(),
    };
  }

  async listProjects(userId: string) {
    const items = await this.d.table.query(userPk(userId), "PROJECT#");
    return items
      .filter((i) => !i.sk.includes("#", "PROJECT#".length))
      .map(({ pk: _pk, sk: _sk, gate, ...p }) => ({ ...(p as unknown as Project), ...(gate ? { waitingFor: (gate as { kind: Gate }).kind } : {}) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async readArtifact(userId: string, projectId: string, name: string) {
    await this.load(userId, projectId);
    if (!/^[\w.-]+$/.test(name)) throw new NotFoundError("no such artifact");
    const v = await this.d.blobs.get(`${Platform.prefixes(userId, projectId).data}${name}`);
    if (v === null) throw new NotFoundError("no such artifact");
    return v;
  }

  // ---------- R1.3: delete ----------
  async deleteProject(userId: string, projectId: string) {
    const p = await this.load(userId, projectId);
    if (p.executionArn && ["queued", "running", "waiting"].includes(p.state)) await this.d.workflow.stop(p.executionArn, "project deleted by its owner");
    const pre = Platform.prefixes(userId, projectId);
    const objects = (await this.d.blobs.deletePrefix(pre.uploads)) + (await this.d.blobs.deletePrefix(pre.data));
    const items = await this.d.table.query(userPk(userId), projSk(projectId));
    for (const i of items) await this.d.table.delete(i.pk, i.sk);
    return { objects, items: items.length };
  }

  // ---------- R4 (confess-resurrect): token budget per project ----------
  async chargeTokens(userId: string, projectId: string, tokens: number) {
    const used = await this.d.table.increment(userPk(userId), projSk(projectId), "tokensUsed", tokens);
    return used;
  }
}
