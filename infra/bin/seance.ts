/**
 * CDK app. One stack per stage (platform R4.1):
 *   pnpm --filter @testament/infra deploy -- -c stage=dev
 *   pnpm --filter @testament/infra deploy -- -c stage=prod -c webOrigin=https://testament.example
 * Context: region, stage (dev|prod), webOrigin (comma-separated), provider (vertex|bedrock), modelId,
 *          gcpProject, gcpLocation, gcpAudience (Workload Identity pool provider), traceCount, warmRunner (true|false).
 */
import { App } from "aws-cdk-lib";
import { SeanceStack } from "../lib/seance-stack.js";

const app = new App();
const stage = (app.node.tryGetContext("stage") ?? "dev") as string;
if (stage !== "dev" && stage !== "prod") throw new Error(`stage must be dev or prod, got ${stage}`);
const ctx = (k: string) => app.node.tryGetContext(k) as string | undefined;

new SeanceStack(app, `Seance-${stage}`, {
  stage,
  // region: the AWS project region (new-experience accounts allow exactly one); cdk.json sets ap-southeast-2
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: ctx("region") ?? process.env.CDK_DEFAULT_REGION ?? "us-east-1" },
  webOrigins: (ctx("webOrigin") ?? (stage === "dev" ? "http://localhost:5173" : "")).split(",").map((s) => s.trim()).filter(Boolean),
  provider: (ctx("provider") ?? "vertex") as "vertex" | "bedrock",
  ...(ctx("modelId") ? { modelId: ctx("modelId")! } : {}),
  ...(ctx("gcpProject") && ctx("gcpAudience")
    ? { google: { project: ctx("gcpProject")!, location: ctx("gcpLocation") ?? "global", audience: ctx("gcpAudience")! } }
    : {}),
  ...(ctx("traceCount") ? { traceCount: Number(ctx("traceCount")) } : {}),
  ...(ctx("alertEmail") ? { alertEmail: ctx("alertEmail")! } : {}),
  warmRunner: String(ctx("warmRunner") ?? (stage === "prod")) === "true",
  tags: { project: "seance", stage },
});
