/**
 * End-to-end check against a deployed stack: sign in, upload the sample, pass both human gates,
 * wait for the proof, download the export. Spends real (small) AWS and model usage.
 *
 *   npx vite-node scripts/e2e-live.ts [stage] [projectId]   (default dev; reads infra/cdk-outputs-<stage>.json)
 *   With a projectId it resumes that run from whichever gate it is waiting at.
 *
 * The test login lives in infra/.e2e-user.json (gitignored). It is created on first run with a random
 * password through the Cognito admin API, which needs the deployer's AWS credentials.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const stage = process.argv[2] ?? "dev";
const outputs = Object.values(JSON.parse(readFileSync(at(`infra/cdk-outputs-${stage}.json`), "utf8")))[0] as Record<string, string>;
const region = outputs.UserPoolId!.split("_")[0]!;
const api = outputs.ApiUrl!.replace(/\/$/, "");
const aws = (...args: string[]) => JSON.parse(execFileSync("aws", [...args, "--region", region, "--output", "json"], { encoding: "utf8" }) || "{}");
const t0 = Date.now();
const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

// ---------- test login ----------
const userFile = at("infra/.e2e-user.json");
let user: { email: string; password: string };
if (existsSync(userFile)) user = JSON.parse(readFileSync(userFile, "utf8"));
else {
  user = { email: `e2e+${stage}@testament.test`, password: `Se${randomBytes(12).toString("base64url")}9a` };
  aws("cognito-idp", "admin-create-user", "--user-pool-id", outputs.UserPoolId!, "--username", user.email, "--message-action", "SUPPRESS", "--user-attributes", `Name=email,Value=${user.email}`, "Name=email_verified,Value=true");
  aws("cognito-idp", "admin-set-user-password", "--user-pool-id", outputs.UserPoolId!, "--username", user.email, "--password", user.password, "--permanent");
  writeFileSync(userFile, JSON.stringify(user, null, 2));
  console.log(`created test user ${user.email} (password in infra/.e2e-user.json)`);
}
const auth = aws("cognito-idp", "admin-initiate-auth", "--user-pool-id", outputs.UserPoolId!, "--client-id", outputs.UserPoolClientId!, "--auth-flow", "ADMIN_USER_PASSWORD_AUTH", "--auth-parameters", `USERNAME=${user.email},PASSWORD=${user.password}`);
const token = auth.AuthenticationResult.AccessToken as string;

const asJson = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${text.slice(0, 300)}`);
  return r.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
}

// ---------- run ----------
console.log(`api ${api} (${region})`);
console.log("health:", JSON.stringify(await (await fetch(`${api}/health`)).json()));

let projectId = process.argv[3] ?? "";
if (!projectId) {
  const bas = readFileSync(at("samples/order-pricing/Pricing.bas"));
  const created = await call("POST", "/projects", { filename: "Pricing.bas", size: bas.length, name: `e2e ${new Date().toISOString()}` });
  projectId = created.projectId as string;
  const form = new FormData();
  for (const [k, v] of Object.entries(created.upload.fields as Record<string, string>)) form.append(k, v);
  form.append("file", new Blob([bas]), "Pricing.bas");
  const up = await fetch(created.upload.url, { method: "POST", body: form });
  if (!up.ok) throw new Error(`S3 upload ${up.status} ${await up.text()}`);
  console.log(`project ${projectId}: uploaded ${bas.length} bytes`);
  await call("POST", `/projects/${projectId}/start`);
} else console.log(`resuming project ${projectId}`);

let cursor: string | undefined;
async function waitFor(done: (p: { state: string; waitingFor?: string }) => boolean, limitSec: number) {
  const until = Date.now() + limitSec * 1000;
  for (;;) {
    const got = await call("GET", `/projects/${projectId}${cursor ? `?since=${encodeURIComponent(cursor)}` : ""}`);
    for (const e of got.events) {
      console.log(`  [${elapsed()}] ${e.step} ${e.status}${e.message ? `: ${e.message}` : ""}`);
      cursor = e.cursor;
    }
    if (got.project.state === "failed") throw new Error("the run failed (see the events above)");
    if (done(got.project)) return got;
    if (Date.now() > until) throw new Error(`timed out waiting (state ${got.project.state})`);
    await new Promise((r) => setTimeout(r, 3000));
  }
}

const first = await waitFor((p) => p.waitingFor === "confirm" || p.waitingFor === "lock", 300);
if (first.project.waitingFor === "confirm") {
const proposal = asJson(await call("GET", `/projects/${projectId}/artifacts/proposal.json`));
console.log(`gate 1: confirming contract for ${proposal.contract.entry.procedure} (${proposal.contract.inputs.length} inputs)`);
await call("POST", `/projects/${projectId}/contract`, { contract: proposal.contract, ...(proposal.cells ? { cells: proposal.cells } : {}) });
}

await waitFor((p) => p.waitingFor === "lock", 900);
const reqs = asJson(await call("GET", `/projects/${projectId}/artifacts/requirements.json`));
console.log(`gate 2: locking ${(reqs.items ?? reqs).length} requirements`);
await call("PATCH", `/projects/${projectId}/requirements`, { op: "lockAll" });
await call("POST", `/projects/${projectId}/lock`);

await waitFor((p) => p.state === "done", 900);
const proof = asJson(await call("GET", `/projects/${projectId}/artifacts/proof.json`));
console.log(`proof: ${proof.verdict} — ${proof.summary ?? ""}`);
const zip = await fetch(`${api}/projects/${projectId}/export.zip`, { headers: { authorization: `Bearer ${token}` } });
const bytes = Buffer.from(await zip.arrayBuffer());
console.log(`export.zip: ${zip.status}, ${bytes.length} bytes, starts with PK: ${bytes[0] === 0x50 && bytes[1] === 0x4b}`);
console.log(`total ${elapsed()}`);
process.exit(proof.verdict === "equivalent" ? 0 : 1);
