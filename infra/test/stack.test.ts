import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { SeanceStack } from "../lib/seance-stack.js";

let dev: Template;
let prod: Template;
let bedrock: Template;
const AUD = "//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/seance/providers/aws";
beforeAll(() => {
  const code = mkdtempSync(join(tmpdir(), "testament-code-"));
  writeFileSync(join(code, "index.mjs"), "export const api = () => ({});");
  const make = (stage: "dev" | "prod", provider: "vertex" | "bedrock" = "vertex") =>
    Template.fromStack(
      new SeanceStack(new App(), `T-${stage}-${provider}`, {
        stage,
        provider,
        google: { project: "gcp-proj", audience: AUD },
        webOrigins: ["http://localhost:5173"],
        pipelineCodePath: code,
        env: { region: "us-east-1" },
      }),
    );
  dev = make("dev");
  prod = make("prod");
  bedrock = make("dev", "bedrock");
}, 120_000);

describe("platform infra (CDK)", () => {
  it("R3.2: uploads expire after 1 day; bucket is private, encrypted, TLS-only", () => {
    dev.hasResourceProperties("AWS::S3::Bucket", {
      LifecycleConfiguration: { Rules: Match.arrayWith([Match.objectLike({ Prefix: "uploads/", ExpirationInDays: 1, Status: "Enabled" })]) },
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
      BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }] },
    });
    dev.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Effect: "Deny", Condition: { Bool: { "aws:SecureTransport": "false" } } })]) },
    });
  });

  it("R2.2/R3.1: one table with TTL for rate-limit buckets", () => {
    dev.hasResourceProperties("AWS::DynamoDB::GlobalTable", {
      KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
      TimeToLiveSpecification: { AttributeName: "ttl", Enabled: true },
    });
  });

  it("R2.1: SQS intake with a dead-letter queue feeds Step Functions", () => {
    dev.hasResourceProperties("AWS::SQS::Queue", { RedrivePolicy: Match.objectLike({ maxReceiveCount: 3 }) });
    dev.hasResourceProperties("AWS::Lambda::EventSourceMapping", { FunctionResponseTypes: ["ReportBatchItemFailures"] });
  });

  it("R2.1: the state machine runs every step in order with two human gates", () => {
    const machines = dev.findResources("AWS::StepFunctions::StateMachine");
    const def = JSON.stringify(Object.values(machines)[0]!.Properties.DefinitionString);
    const order = ["MarkExtracting", "Extract", "Propose", "AwaitConfirm", "PrepareTrace", "Trace", "Confess", "AwaitLock", "Resurrect", "Prove"];
    for (const s of order) expect(def).toContain(`\\"${s}\\"`);
    expect(def.match(/waitForTaskToken/g)?.length).toBe(2);
    expect(def.match(/MarkFailed/g)!.length).toBeGreaterThanOrEqual(order.length);
  });

  it("every Lambda task receives a JSON object, never a literal path string", () => {
    const machines = dev.findResources("AWS::StepFunctions::StateMachine");
    const raw = Object.values(machines)[0]!.Properties.DefinitionString;
    // join the Fn::Join parts back into the definition JSON, with placeholders for ARNs
    const text = (raw["Fn::Join"]?.[1] ?? [raw]).map((p: unknown) => (typeof p === "string" ? p : "ARN")).join("");
    const states = JSON.parse(text).States as Record<string, { Type: string; Parameters?: unknown; InputPath?: string }>;
    for (const [name, s] of Object.entries(states)) {
      if (s.Type !== "Task") continue;
      expect(typeof s.Parameters === "string", `${name} sends a string payload`).toBe(false);
    }
    expect(states.Extract!.InputPath).toBe("$.job");
  });

  it("runner R2.1: isolated VPC, no NAT, S3 gateway endpoint, 2 GB", () => {
    dev.resourceCountIs("AWS::EC2::NatGateway", 0);
    dev.resourceCountIs("AWS::EC2::InternetGateway", 0);
    dev.hasResourceProperties("AWS::EC2::VPCEndpoint", { VpcEndpointType: "Gateway" });
    dev.hasResourceProperties("AWS::Lambda::Function", { PackageType: "Image", MemorySize: 2048, VpcConfig: Match.anyValue() });
  });

  it("R1.1: Cognito email sign-in; the API is CORS-limited to the web origin and throttled", () => {
    dev.hasResourceProperties("AWS::Cognito::UserPool", { UsernameAttributes: ["email"], AutoVerifiedAttributes: ["email"] });
    dev.hasResourceProperties("AWS::Cognito::UserPoolClient", { GenerateSecret: false, PreventUserExistenceErrors: "ENABLED" });
    dev.hasResourceProperties("AWS::ApiGatewayV2::Api", { CorsConfiguration: Match.objectLike({ AllowOrigins: Match.arrayWith(["http://localhost:5173"]) }) });
    dev.hasResourceProperties("AWS::ApiGatewayV2::Stage", { DefaultRouteSettings: { ThrottlingBurstLimit: 50, ThrottlingRateLimit: 20 } });
  });

  it("vertex (default): the step role has a fixed name for Google's trust, keyless config, no Bedrock rights", () => {
    dev.hasResourceProperties("AWS::IAM::Role", { RoleName: "seance-dev-step" });
    const step = Object.values(dev.findResources("AWS::Lambda::Function")).find((f) => f.Properties.Handler === "index.step")!;
    const env = step.Properties.Environment.Variables;
    expect(env).toMatchObject({ SEANCE_PROVIDER: "vertex", GOOGLE_CLOUD_PROJECT: "gcp-proj", GOOGLE_CLOUD_LOCATION: "global" });
    const ext = JSON.parse(env.GOOGLE_EXTERNAL_ACCOUNT);
    expect(ext).toMatchObject({ type: "external_account", audience: AUD, credential_source: { environment_id: "aws1" } });
    expect(JSON.stringify(ext)).not.toMatch(/private_key|client_secret/);
    expect(JSON.stringify(dev.findResources("AWS::IAM::Policy"))).not.toContain("bedrock");
  });

  it("bedrock switch: only the step function may call Claude", () => {
    const policies = bedrock.findResources("AWS::IAM::Policy");
    const withBedrock = Object.entries(policies).filter(([, p]) => JSON.stringify(p).includes("bedrock-mantle:CreateInference"));
    expect(withBedrock).toHaveLength(1);
    expect(withBedrock[0]![0]).toMatch(/^Step/);
  });

  it("web app: private bucket behind HTTPS-only CloudFront, its origin allowed by the API, config written at deploy", () => {
    dev.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({ DefaultRootObject: "index.html", DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: "redirect-to-https" }) }),
    });
    dev.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
    const csp = JSON.stringify(dev.findResources("AWS::CloudFront::ResponseHeadersPolicy"));
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("script-src 'self' 'unsafe");
    expect(csp).toContain("frame-ancestors 'none'");
    const api = Object.values(dev.findResources("AWS::ApiGatewayV2::Api"))[0]!;
    expect(api.Properties.CorsConfiguration.AllowOrigins).toHaveLength(2);
    expect(JSON.stringify(api.Properties.CorsConfiguration.AllowOrigins[1])).toContain("DomainName");
    dev.hasResourceProperties("Custom::CDKBucketDeployment", { DistributionPaths: ["/*"] });
    dev.hasResourceProperties("AWS::Cognito::UserPoolClient", { ExplicitAuthFlows: Match.arrayWith(["ALLOW_USER_PASSWORD_AUTH", "ALLOW_USER_SRP_AUTH"]) });
  });

  it("guest access: a public POST /guest route, and only the Api may create users, in this pool only", () => {
    dev.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "POST /guest" });
    dev.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "GET /me" });
    const policies = Object.entries(dev.findResources("AWS::IAM::Policy")).filter(([, p]) => JSON.stringify(p).includes("cognito-idp:AdminCreateUser"));
    expect(policies).toHaveLength(1);
    expect(policies[0]![0]).toMatch(/^Api/);
    const stmt = policies[0]![1].Properties.PolicyDocument.Statement.find((x: { Sid?: string }) => x.Sid === "GuestUsers");
    expect(JSON.stringify(stmt.Resource)).toContain("Users");
  });

  it("alarms cover dead-lettered starts, failed and timed-out runs, and API and step errors", () => {
    dev.resourceCountIs("AWS::CloudWatch::Alarm", 6);
    dev.resourceCountIs("AWS::SNS::Topic", 1);
    const alarms = Object.values(dev.findResources("AWS::CloudWatch::Alarm"));
    expect(alarms.every((a) => JSON.stringify(a.Properties.AlarmActions).includes("Alerts"))).toBe(true);
  });

  it("R4.1: prod keeps data (retain, point-in-time recovery); dev cleans up", () => {
    prod.hasResource("AWS::S3::Bucket", { DeletionPolicy: "Retain" });
    prod.hasResourceProperties("AWS::DynamoDB::GlobalTable", { Replicas: [Match.objectLike({ PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true } })] });
    dev.hasResource("AWS::S3::Bucket", { DeletionPolicy: "Delete" });
  });
});
