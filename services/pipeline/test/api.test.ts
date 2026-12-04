import { beforeEach, describe, expect, it } from "vitest";
import { handle, type ApiDeps, type ApiRequest } from "../src/platform/api.js";
import { GUEST_LIMITS, GuestIssuer, LIMITS, MemoryBlobs, MemoryQueue, MemoryTable, MemoryWorkflow, Platform, testVerifier, type GuestDirectory } from "../src/platform/index.js";

let d: ApiDeps & { blobs: MemoryBlobs; queue: MemoryQueue };
let logs: Record<string, unknown>[];
let n = 0;
beforeEach(() => {
  logs = [];
  const blobs = new MemoryBlobs();
  const queue = new MemoryQueue();
  const platform = new Platform({ table: new MemoryTable(), blobs, queue, workflow: new MemoryWorkflow(), newId: () => `p${++n}` });
  d = { platform, blobs, queue, verifier: testVerifier, log: (e) => logs.push(e) };
});

const call = (method: string, path: string, user?: string, body?: unknown, query?: Record<string, string>) =>
  handle(
    { method, path, headers: user ? { authorization: `Bearer test:${user}` } : {}, ...(query ? { query } : {}), body: body === undefined ? null : JSON.stringify(body) } as ApiRequest,
    d,
  );
const data = (r: { body: string }) => JSON.parse(r.body);

describe("HTTP API", () => {
  it("health is public; everything else needs a token", async () => {
    expect((await call("GET", "/health")).status).toBe(200);
    const r = await call("GET", "/projects");
    expect(r.status).toBe(401);
    expect(data(r).error).toMatch(/Sign in/);
  });

  it("upload -> start -> poll, and the user id only comes from the token", async () => {
    const up = await call("POST", "/projects", "alice", { filename: "Pricing.bas", size: 997, name: "Pricing" });
    expect(up.status).toBe(201);
    const { projectId, upload } = data(up);
    expect(upload.url).toContain(encodeURIComponent(`uploads/alice/${projectId}/`));

    expect((await call("POST", `/projects/${projectId}/start`, "alice")).status).toBe(202);
    expect(d.queue.messages).toEqual([{ type: "start", userId: "alice", projectId, uploadKey: `uploads/alice/${projectId}/Pricing.bas` }]);

    const got = data(await call("GET", `/projects/${projectId}`, "alice"));
    expect(got.project.state).toBe("queued");
    expect(got.steps.map((s: { step: string }) => s.step)).toEqual(["extract", "confirm", "trace", "confess", "lock", "resurrect", "prove"]);
    const cursor = got.events.at(-1).cursor;
    expect(data(await call("GET", `/projects/${projectId}`, "alice", undefined, { since: cursor })).events).toEqual([]);

    // bob cannot see it, start it, read its files or delete it
    expect((await call("GET", `/projects/${projectId}`, "bob")).status).toBe(404);
    expect((await call("POST", `/projects/${projectId}/start`, "bob")).status).toBe(404);
    expect((await call("GET", `/projects/${projectId}/export.zip`, "bob")).status).toBe(404);
    expect((await call("DELETE", `/projects/${projectId}`, "bob")).status).toBe(404);
    expect(data(await call("GET", "/projects", "bob")).projects).toEqual([]);
  });

  it("GET /me shows this user's own usage against the limits, and needs a token", async () => {
    expect((await call("GET", "/me")).status).toBe(401);
    const empty = data(await call("GET", "/me", "alice")).usage;
    expect(empty).toMatchObject({ runsToday: 0, runsPerDay: LIMITS.runsPerDay, uploadsThisHour: 0, uploadsPerHour: LIMITS.uploadsPerHour, projects: 0 });
    expect(Date.parse(empty.runsResetAt)).toBeGreaterThan(Date.now());

    const { projectId } = data(await call("POST", "/projects", "alice", { filename: "Pricing.bas", size: 997 }));
    await call("POST", `/projects/${projectId}/start`, "alice");
    expect(data(await call("GET", "/me", "alice")).usage).toMatchObject({ runsToday: 1, uploadsThisHour: 1, projects: 1 });
    // another user's counters are separate
    expect(data(await call("GET", "/me", "bob")).usage).toMatchObject({ runsToday: 0, uploadsThisHour: 0, projects: 0 });
    expect((await call("POST", "/me", "alice")).status).toBe(404);
  });

  it("rejects bad uploads with the reason", async () => {
    const r = await call("POST", "/projects", "alice", { filename: "Book.xlsx", size: 10 });
    expect(r.status).toBe(400);
    expect(data(r).error).toMatch(/cannot contain macros/);
    expect((await call("POST", "/projects", "alice", "nope")).status).toBe(400);
  });

  it("serves artifacts and the zip, refuses path tricks", async () => {
    const { projectId } = data(await call("POST", "/projects", "alice", { filename: "Pricing.bas", size: 997 }));
    const pre = Platform.prefixes("alice", projectId).data;
    await d.blobs.put(`${pre}proof.json`, '{"verdict":"equivalent"}');
    await d.blobs.put(`${pre}export.zip`, new Uint8Array([80, 75, 3, 4]));
    const a = await call("GET", `/projects/${projectId}/artifacts/proof.json`, "alice");
    expect(a.headers["content-type"]).toBe("application/json");
    expect(data(a).verdict).toBe("equivalent");
    expect((await call("GET", `/projects/${projectId}/artifacts/..%2Fsecret`, "alice")).status).toBe(404);
    const z = await call("GET", `/projects/${projectId}/export.zip`, "alice");
    expect(z.isBase64Encoded).toBe(true);
    expect(Buffer.from(z.body, "base64")).toEqual(Buffer.from([80, 75, 3, 4]));
  });

  it("gate actions return 409 when the run is not waiting", async () => {
    const { projectId } = data(await call("POST", "/projects", "alice", { filename: "Pricing.bas", size: 997 }));
    expect((await call("POST", `/projects/${projectId}/lock`, "alice")).status).toBe(409);
    expect((await call("GET", `/projects/${projectId}/export.zip`, "alice")).status).toBe(409);
    expect((await call("POST", `/projects/${projectId}/github`, "alice", { token: "t", name: "repo" })).status).toBe(409);
  });

  it("pushes to GitHub without logging the token, and hides it in errors", async () => {
    const { projectId } = data(await call("POST", "/projects", "alice", { filename: "Pricing.bas", size: 997 }));
    await d.blobs.put(`${Platform.prefixes("alice", projectId).data}export.files.json`, JSON.stringify({ "README.md": "# hi" }));
    const seen: string[] = [];
    d.fetch = (async (url: string) => {
      seen.push(String(url));
      return new Response("bad credentials for ghp_SECRET", { status: 401 });
    }) as unknown as typeof fetch;
    const r = await call("POST", `/projects/${projectId}/github`, "alice", { token: "ghp_SECRET", name: "order-pricing" });
    expect(r.status).toBe(502);
    expect(r.body).not.toContain("ghp_SECRET");
    expect(JSON.stringify(logs)).not.toContain("ghp_SECRET");
    expect(seen[0]).toBe("https://api.github.com/user/repos");
    expect((await call("POST", `/projects/${projectId}/github`, "alice", { token: "x", name: "bad name!" })).status).toBe(400);
  });

  it("unexpected errors become a generic 500", async () => {
    d.platform.listProjects = async () => {
      throw new Error("dynamo exploded");
    };
    const r = await call("GET", "/projects", "alice");
    expect(r.status).toBe(500);
    expect(r.body).not.toContain("dynamo");
    expect(logs.at(-1)?.event).toBe("api.error");
  });
});

describe("guest access (no sign-up)", () => {
  function guests() {
    const table = new MemoryTable();
    const created: string[] = [];
    const directory: GuestDirectory = {
      async createUser(email, password) {
        expect(password.length).toBeGreaterThanOrEqual(10);
        created.push(email);
      },
      async signIn(email) {
        // Cognito subs are UUIDs; reuse the one in the generated address
        return { accessToken: `test:${email.slice("guest-".length, "guest-".length + 36)}`, refreshToken: "r", expiresIn: 3600 };
      },
    };
    return { table, created, issuer: new GuestIssuer({ table, directory, salt: "s", now: () => new Date("2026-12-04T10:00:00Z") }) };
  }
  const post = (deps: Partial<ApiDeps>, ip: string) =>
    handle({ method: "POST", path: "/guest", headers: {}, body: null, sourceIp: ip } as ApiRequest, { ...d, ...deps });

  it("gives each visitor a separate account without any credentials", async () => {
    const g = guests();
    const a = await post({ guests: g.issuer }, "198.51.100.7");
    expect(a.status).toBe(201);
    const s1 = data(a);
    expect(s1.accessToken).toMatch(/^test:[0-9a-f-]{36}$/);
    expect(g.created[0]).toMatch(/^guest-[0-9a-f-]{36}@guest\.testament\.invalid$/);
    const s2 = data(await post({ guests: g.issuer }, "198.51.100.8"));
    expect(s2.accessToken).not.toBe(s1.accessToken);
    expect(new Set(g.created).size).toBe(2);
    // the guest token works like any account's, and sees only its own projects
    const list = await handle({ method: "GET", path: "/projects", headers: { authorization: `Bearer ${s1.accessToken}` }, body: null } as ApiRequest, d);
    expect(list.status, list.body).toBe(200);
    expect(data(list).projects).toEqual([]);
  });

  it("caps guests per client per day and never stores the raw address", async () => {
    const g = guests();
    for (let i = 0; i < GUEST_LIMITS.perIpPerDay; i++) expect((await post({ guests: g.issuer }, "203.0.113.9")).status).toBe(201);
    const over = await post({ guests: g.issuer }, "203.0.113.9");
    expect(over.status).toBe(429);
    expect(data(over).error).toMatch(/Create a free account/);
    expect(JSON.stringify(await g.table.query("GUEST", ""))).not.toContain("203.0.113.9");
    expect((await post({ guests: g.issuer }, "203.0.113.10")).status).toBe(201);
  });

  it("is off when no issuer is configured", async () => {
    expect((await post({}, "192.0.2.1")).status).toBe(404);
  });

  it("a global daily run cap protects the model budget across all accounts", async () => {
    const table = new MemoryTable();
    const p = new Platform({ table, blobs: new MemoryBlobs(), queue: new MemoryQueue(), workflow: new MemoryWorkflow(), newId: () => `g${++n}` });
    await table.increment("GLOBAL", `RATE#runs#${Math.floor(Date.now() / 86_400_000)}`, "count", LIMITS.runsPerDayGlobal);
    const { projectId } = await p.createUpload("carol", { filename: "Pricing.bas", size: 997 });
    await expect(p.startPipeline("carol", projectId)).rejects.toThrow(/run limit for everyone/);
  });
});
