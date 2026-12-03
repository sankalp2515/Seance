/**
 * AWS Lambda entry points (bundled by infra/scripts/bundle.mjs). Environment, set by the CDK stack:
 *   TABLE_NAME, BUCKET, QUEUE_URL, STATE_MACHINE_ARN, USER_POOL_ID, USER_POOL_CLIENT_ID,
 *   SEANCE_PROVIDER (vertex|bedrock), SEANCE_MODEL_ID, GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION,
 *   GOOGLE_EXTERNAL_ACCOUNT (see provider.ts), TRACE_COUNT (optional), ALLOWED_ORIGIN (optional)
 *
 *   api      API Gateway HTTP API (payload v2) -> platform/api.ts
 *   starter  SQS "start" messages -> Step Functions StartExecution
 *   step     one function for every TypeScript task in the state machine; `task` picks the handler
 */
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { modelFromEnv } from "./provider.js";
import { handle } from "./platform/api.js";
import type { Verifier } from "./platform/auth.js";
import { CognitoGuestDirectory, cognitoVerifier, DynamoTable, S3Blobs, SfnWorkflow, SqsQueue } from "./platform/aws.js";
import { GuestIssuer } from "./platform/guest.js";
import { Platform } from "./platform/projects.js";
import * as steps from "./platform/steps.js";

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing environment variable ${name}`);
  return v;
}

let cached: { platform: Platform; blobs: S3Blobs } | undefined;
function deps() {
  if (!cached) {
    const blobs = new S3Blobs(env("BUCKET"));
    const platform = new Platform({
      table: new DynamoTable(env("TABLE_NAME")),
      blobs,
      queue: new SqsQueue(process.env.QUEUE_URL ?? "unused"),
      workflow: new SfnWorkflow(),
    });
    cached = { platform, blobs };
  }
  return cached;
}

let verifier: Promise<Verifier> | undefined;
let guests: GuestIssuer | undefined;

// ---------- api ----------
interface HttpEvent {
  requestContext: { http: { method: string; path: string; sourceIp?: string } };
  rawPath?: string;
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
}

export async function api(event: HttpEvent) {
  verifier ??= cognitoVerifier(env("USER_POOL_ID"), env("USER_POOL_CLIENT_ID"));
  const { platform, blobs } = deps();
  guests ??= new GuestIssuer({
    table: new DynamoTable(env("TABLE_NAME")),
    directory: new CognitoGuestDirectory(env("USER_POOL_ID"), env("USER_POOL_CLIENT_ID")),
    salt: env("GUEST_SALT"),
  });
  const body = event.body && event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  const res = await handle(
    {
      method: event.requestContext.http.method,
      path: event.rawPath ?? event.requestContext.http.path,
      headers: event.headers ?? {},
      query: event.queryStringParameters ?? {},
      body: body ?? null,
      ...(event.requestContext.http.sourceIp ? { sourceIp: event.requestContext.http.sourceIp } : {}),
    },
    { platform, blobs, verifier: await verifier, guests },
  );
  return { statusCode: res.status, headers: res.headers, body: res.body, isBase64Encoded: res.isBase64Encoded ?? false };
}

// ---------- starter ----------
const sfn = new SFNClient({});

export async function starter(event: { Records: { messageId: string; body: string }[] }) {
  const { platform } = deps();
  const failures: { itemIdentifier: string }[] = [];
  for (const r of event.Records) {
    try {
      const m = JSON.parse(r.body) as { type: string; userId: string; projectId: string; uploadKey: string };
      if (m.type !== "start") continue;
      const out = await sfn.send(
        new StartExecutionCommand({
          stateMachineArn: env("STATE_MACHINE_ARN"),
          // unique per run; SQS redelivery of the same message reuses it, so a run starts once
          name: `${m.projectId}-${r.messageId}`.slice(0, 80),
          input: JSON.stringify({ userId: m.userId, projectId: m.projectId, uploadKey: m.uploadKey }),
        }),
      );
      await platform.attachExecution(m.userId, m.projectId, out.executionArn!);
      console.log(JSON.stringify({ event: "starter.started", projectId: m.projectId }));
    } catch (e) {
      if ((e as { name?: string }).name === "ExecutionAlreadyExists") continue;
      console.log(JSON.stringify({ event: "starter.error", messageId: r.messageId, error: (e as Error).name }));
      failures.push({ itemIdentifier: r.messageId });
    }
  }
  return { batchItemFailures: failures };
}

// ---------- step ----------
type Task = "markExtracting" | "propose" | "awaitGate" | "prepareTrace" | "confessStep" | "resurrectStep" | "proveStep" | "failStep";

export async function step(event: { task: Task; input: any }) {
  const { platform, blobs } = deps();
  const d: steps.StepDeps = {
    platform,
    blobs,
    bucket: env("BUCKET"),
    model: () => modelFromEnv(),
    traceCount: Number(process.env.TRACE_COUNT ?? 1000),
  };
  const fn = (steps as unknown as Record<Task, (d: steps.StepDeps, i: unknown) => Promise<unknown>>)[event.task];
  if (typeof fn !== "function") throw new Error(`unknown task ${event.task}`);
  const t0 = Date.now();
  const out = await fn(d, event.input);
  console.log(JSON.stringify({ event: "step.done", task: event.task, projectId: event.input?.projectId, ms: Date.now() - t0 }));
  return out ?? {};
}
