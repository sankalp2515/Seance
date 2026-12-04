/**
 * HTTP API for the web app. A plain router over the Platform, so the same code runs behind
 * API Gateway (lambda.ts) and in tests with in-memory storage.
 *
 * Every route but /health needs `Authorization: Bearer <Cognito access token>`; the user id
 * comes only from the verified token, never from the path or body (platform R1.1-R1.2).
 *
 *   GET    /health
 *   POST   /guest                             no auth: a fresh isolated guest account's tokens (rate limited)
 *   GET    /projects                          list my projects
 *   POST   /projects                          {filename, size, name?} -> {projectId, upload}
 *   GET    /projects/{id}?since=<cursor>      project, steps, events after the cursor
 *   POST   /projects/{id}/start               run the pipeline (after the upload)
 *   GET    /projects/{id}/artifacts/{name}    proposal.json, requirements.json, proof.json, port.ts, ...
 *   POST   /projects/{id}/contract            {contract, cells?}  confirm gate
 *   PATCH  /projects/{id}/requirements        RequirementEdit
 *   POST   /projects/{id}/lock                lock gate
 *   GET    /projects/{id}/export.zip          the generated repo as a zip
 *   POST   /projects/{id}/github              {token, name, private?} push the repo; token is used once, never stored
 *   DELETE /projects/{id}                     delete the project, its files and its records
 */
import { pushToGitHub, type FileMap } from "../export.js";
import type { RequirementEdit } from "../requirements.js";
import { requireUser, type Verifier } from "./auth.js";
import { ConflictError, InvalidError, NotFoundError, Platform } from "./projects.js";
import type { GuestIssuer } from "./guest.js";
import type { Blobs } from "./table.js";

export interface ApiRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  query?: Record<string, string | undefined>;
  body?: string | null;
  /** client address from the gateway, used only (hashed) to rate-limit guest sessions */
  sourceIp?: string;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded?: boolean;
}

export interface ApiDeps {
  platform: Platform;
  blobs: Blobs;
  verifier: Verifier;
  guests?: GuestIssuer;
  fetch?: typeof fetch;
  log?: (entry: Record<string, unknown>) => void;
}

const json = (status: number, v: unknown): ApiResponse => ({
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(v),
});

function parseBody(req: ApiRequest): Record<string, unknown> {
  if (!req.body) return {};
  if (req.body.length > 1_000_000) throw new InvalidError("Request body too large.");
  try {
    const v = JSON.parse(req.body);
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new InvalidError("The request body must be a JSON object.");
  }
}

const TEXT_TYPES: Record<string, string> = { ".json": "application/json", ".ts": "text/plain; charset=utf-8" };

export async function handle(req: ApiRequest, d: ApiDeps): Promise<ApiResponse> {
  const log = d.log ?? ((e) => console.log(JSON.stringify(e)));
  const method = req.method.toUpperCase();
  const parts = req.path.replace(/\/+$/, "").split("/").filter(Boolean);
  try {
    if (method === "GET" && parts.length === 1 && parts[0] === "health") return json(200, { ok: true });
    if (method === "POST" && parts.length === 1 && parts[0] === "guest") {
      if (!d.guests) throw new NotFoundError("Not found.");
      const session = await d.guests.issue(req.sourceIp);
      log({ event: "api.guest" });
      return json(201, session);
    }
    if (parts[0] !== "projects" && !(parts[0] === "me" && parts.length === 1)) throw new NotFoundError("Not found.");

    const header = req.headers.authorization ?? req.headers.Authorization;
    const { userId } = await requireUser(header, d.verifier);
    const p = d.platform;
    if (parts[0] === "me") {
      if (method !== "GET") throw new NotFoundError("Not found.");
      return json(200, { usage: await p.usage(userId) });
    }
    const [, id, sub, extra] = parts;

    if (!id) {
      if (method === "GET") return json(200, { projects: await p.listProjects(userId) });
      if (method === "POST") {
        const b = parseBody(req);
        if (typeof b.filename !== "string" || typeof b.size !== "number") throw new InvalidError("Send {filename, size}.");
        const res = await p.createUpload(userId, { filename: b.filename, size: b.size, ...(typeof b.name === "string" ? { name: b.name } : {}) });
        log({ event: "api.upload", projectId: res.projectId });
        return json(201, res);
      }
    } else if (!sub) {
      if (method === "GET") return json(200, await p.getProject(userId, id, req.query?.since));
      if (method === "DELETE") {
        const res = await p.deleteProject(userId, id);
        log({ event: "api.delete", projectId: id, ...res });
        return json(200, { deleted: true, ...res });
      }
    } else if (sub === "start" && method === "POST") {
      await p.startPipeline(userId, id);
      return json(202, { started: true });
    } else if (sub === "artifacts" && extra && method === "GET") {
      const body = await p.readArtifact(userId, id, extra);
      const ext = extra.match(/\.[^.]+$/)?.[0] ?? "";
      return { status: 200, headers: { "content-type": TEXT_TYPES[ext] ?? "text/plain; charset=utf-8", "cache-control": "no-store" }, body };
    } else if (sub === "contract" && method === "POST") {
      const b = parseBody(req);
      await p.confirmContract(userId, id, b.contract, b.cells as never);
      return json(200, { confirmed: true });
    } else if (sub === "requirements" && method === "PATCH") {
      const items = await p.editRequirements(userId, id, parseBody(req) as unknown as RequirementEdit);
      return json(200, { items });
    } else if (sub === "lock" && method === "POST") {
      await p.lockRequirements(userId, id);
      return json(200, { locked: true });
    } else if (sub === "export.zip" && method === "GET") {
      await p.getProject(userId, id); // ownership check
      const bytes = await d.blobs.getBytes(`${Platform.prefixes(userId, id).data}export.zip`);
      if (!bytes) throw new ConflictError("The export is ready when the proof step finishes.");
      return {
        status: 200,
        headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${id}.zip"`, "cache-control": "no-store" },
        body: Buffer.from(bytes).toString("base64"),
        isBase64Encoded: true,
      };
    } else if (sub === "github" && method === "POST") {
      const b = parseBody(req);
      if (typeof b.token !== "string" || !b.token) throw new InvalidError("Send a GitHub token with permission to create repositories.");
      if (typeof b.name !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(b.name)) throw new InvalidError("Repository names use letters, digits, '.', '_' and '-'.");
      let files: FileMap;
      try {
        files = JSON.parse(await p.readArtifact(userId, id, "export.files.json")) as FileMap;
      } catch (e) {
        if (e instanceof NotFoundError) throw new ConflictError("The export is ready when the proof step finishes.");
        throw e;
      }
      let res: { url: string; commit: string };
      try {
        res = await pushToGitHub(files, { token: b.token, name: b.name, private: b.private !== false, ...(d.fetch ? { fetch: d.fetch } : {}) });
      } catch (e) {
        log({ event: "api.github.failed", projectId: id });
        return json(502, { error: (e as Error).message.replace(b.token, "***") });
      }
      log({ event: "api.github", projectId: id }); // never the token or repo contents
      return json(201, res);
    }
    throw new NotFoundError("Not found.");
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (typeof status === "number" && status >= 400 && status < 500) return json(status, { error: (e as Error).message });
    log({ event: "api.error", method, path: parts.slice(0, 1).concat(parts.slice(2)).join("/"), error: (e as Error).name, message: (e as Error).message?.slice(0, 300) });
    return json(500, { error: "Something went wrong on our side. Try again in a minute." });
  }
}
