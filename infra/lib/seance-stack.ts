/**
 * Testament on AWS, one stack per stage (platform R4.1):
 *
 *   web --HTTPS--> HTTP API --> api Lambda --+--> DynamoDB (projects, steps, events, rate limits; TTL)
 *                                            +--> S3 (uploads/ deleted after 24 h; projects/)
 *                                            +--> SQS start queue (+ DLQ) --> starter Lambda --> Step Functions
 *
 *   Step Functions: markExtracting -> extractor (container) -> propose -> [wait: confirm contract]
 *                   -> prepareTrace -> runner (container, isolated VPC, no internet) -> confess
 *                   -> [wait: lock requirements] -> resurrect -> prove;  any error -> failStep
 *
 * Gates use .waitForTaskToken: the run is parked (no compute) until the user acts in the web app.
 */
import { fileURLToPath } from "node:url";
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwactions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subs from "aws-cdk-lib/aws-sns-subscriptions";
import * as cforigins from "aws-cdk-lib/aws-cloudfront-origins";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as tasks from "aws-cdk-lib/aws-stepfunctions-tasks";
import type { Construct } from "constructs";

const repo = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

export const stepRoleName = (stage: string) => `seance-${stage}-step`;

/**
 * Google external-account config for an AWS workload. Not a secret: it names the pool to ask and
 * says to sign with the Lambda's own AWS credentials (from its environment).
 */
export function externalAccount(audience: string) {
  return {
    type: "external_account",
    audience,
    subject_token_type: "urn:ietf:params:aws:token-type:aws4_request",
    token_url: "https://sts.googleapis.com/v1/token",
    credential_source: {
      environment_id: "aws1",
      region_url: "http://169.254.169.254/latest/meta-data/placement/availability-zone",
      url: "http://169.254.169.254/latest/meta-data/iam/security-credentials",
      regional_cred_verification_url: "https://sts.{region}.amazonaws.com?Action=GetCallerIdentity&Version=2011-06-15",
    },
  };
}

export interface SeanceStackProps extends StackProps {
  stage: "dev" | "prod";
  /** Origins allowed to call the API and post uploads (the web app). */
  webOrigins: string[];
  /** The static web app (apps/web); its assets/js/app/config.js is written at deploy time. */
  siteCodePath?: string;
  /** Bundled TypeScript Lambdas (infra/scripts/bundle.mjs). */
  pipelineCodePath?: string;
  /** Which model service the two AI steps use. Default vertex (Gemini on Google Cloud). */
  provider?: "vertex" | "bedrock";
  /** Model id for that provider; each provider has its own default. */
  modelId?: string;
  /**
   * Vertex AI over Workload Identity Federation (no Google key stored anywhere). `audience` is the
   * pool provider: //iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>
   */
  google?: { project: string; location?: string; audience: string };
  /** Golden traces per run. */
  traceCount?: number;
  /** Ping the runner every 5 minutes so demos never hit a cold LibreOffice start. */
  warmRunner?: boolean;
  /** Where alarms are emailed (optional; the alarms exist either way). */
  alertEmail?: string;
}

export class SeanceStack extends Stack {
  constructor(scope: Construct, id: string, props: SeanceStackProps) {
    super(scope, id, props);
    const prod = props.stage === "prod";
    const removal = prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    // ---------- web app: private bucket behind CloudFront (HTTPS only, security headers) ----------
    const site = new s3.Bucket(this, "Site", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    // "/app/" -> "/app/index.html": the app is one page with hash routes
    const dirIndex = new cloudfront.Function(this, "DirIndex", {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(
        "function handler(event){var r=event.request;if(r.uri.endsWith('/')){r.uri+='index.html';}else if(r.uri.lastIndexOf('.')<r.uri.lastIndexOf('/')){r.uri+='/index.html';}return r;}",
      ),
    });
    // strict CSP: scripts only from this origin; network only to AWS endpoints (API, Cognito, S3 uploads)
    const headers = new cloudfront.ResponseHeadersPolicy(this, "SiteHeaders", {
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          override: true,
          contentSecurityPolicy: [
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' https://fonts.gstatic.com",
            "img-src 'self' data: blob:",
            "connect-src 'self' https://*.amazonaws.com",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
          ].join("; "),
        },
        strictTransportSecurity: { override: true, accessControlMaxAge: Duration.days(365), includeSubdomains: true },
        contentTypeOptions: { override: true },
        frameOptions: { override: true, frameOption: cloudfront.HeadersFrameOption.DENY },
        referrerPolicy: { override: true, referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN },
      },
    });
    const cdn = new cloudfront.Distribution(this, "Cdn", {
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: cforigins.S3BucketOrigin.withOriginAccessControl(site),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: headers,
        functionAssociations: [{ function: dirIndex, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
    });
    const siteUrl = `https://${cdn.distributionDomainName}`;
    const webOrigins = [...props.webOrigins, siteUrl];

    // ---------- storage ----------
    const bucket = new s3.Bucket(this, "Data", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: removal,
      autoDeleteObjects: !prod,
      lifecycleRules: [
        // R3.2: source workbooks are gone within 24 h
        { id: "delete-uploads", prefix: "uploads/", expiration: Duration.days(1) },
        { id: "abort-multipart", abortIncompleteMultipartUploadAfter: Duration.days(1) },
      ],
      cors: [{ allowedMethods: [s3.HttpMethods.POST], allowedOrigins: webOrigins, allowedHeaders: ["*"], maxAge: 3000 }],
    });

    const table = new dynamodb.TableV2(this, "Table", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      timeToLiveAttribute: "ttl",
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: prod },
      removalPolicy: removal,
    });

    const dlq = new sqs.Queue(this, "StartDlq", { retentionPeriod: Duration.days(14), enforceSSL: true });
    const queue = new sqs.Queue(this, "StartQueue", {
      visibilityTimeout: Duration.seconds(180),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 3 },
      enforceSSL: true,
    });

    // ---------- auth (R1.1) ----------
    const userPool = new cognito.UserPool(this, "Users", {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      passwordPolicy: { minLength: 10, requireLowercase: true, requireUppercase: false, requireDigits: true, requireSymbols: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: removal,
    });
    const client = userPool.addClient("Web", {
      // userPassword: the web app signs in with one HTTPS call to Cognito (TLS, no client library).
      // adminUserPassword: the end-to-end check and judge-account setup sign in from a terminal.
      authFlows: { userSrp: true, userPassword: true, adminUserPassword: true },
      generateSecret: false,
      preventUserExistenceErrors: true,
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
    });

    // ---------- functions ----------
    const logGroup = (name: string) =>
      new logs.LogGroup(this, `${name}Logs`, { retention: prod ? logs.RetentionDays.THREE_MONTHS : logs.RetentionDays.TWO_WEEKS, removalPolicy: RemovalPolicy.DESTROY });

    const code = lambda.Code.fromAsset(props.pipelineCodePath ?? repo("infra/dist/pipeline"));
    const common = {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.X86_64,
      code,
      environment: {
        TABLE_NAME: table.tableName,
        BUCKET: bucket.bucketName,
        NODE_OPTIONS: "--enable-source-maps",
      },
    };

    const provider = props.provider ?? "vertex";
    if (provider === "vertex" && !props.google) throw new Error("provider vertex needs google { project, audience }");
    // Fixed role name: Google's Workload Identity pool trusts exactly this AWS role.
    const stepRole = new iam.Role(this, "StepRole", {
      roleName: stepRoleName(props.stage),
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("service-role/AWSLambdaBasicExecutionRole")],
    });
    const step = new lambda.Function(this, "Step", {
      ...common,
      handler: "index.step",
      role: stepRole,
      memorySize: 2048,
      timeout: Duration.minutes(15),
      logGroup: logGroup("Step"),
      environment: {
        ...common.environment,
        TRACE_COUNT: String(props.traceCount ?? 1000),
        SEANCE_PROVIDER: provider,
        ...(props.modelId ? { SEANCE_MODEL_ID: props.modelId } : {}),
        ...(provider === "vertex" && props.google
          ? {
              GOOGLE_CLOUD_PROJECT: props.google.project,
              GOOGLE_CLOUD_LOCATION: props.google.location ?? "global",
              GOOGLE_EXTERNAL_ACCOUNT: JSON.stringify(externalAccount(props.google.audience)),
            }
          : {}),
      },
    });
    table.grantReadWriteData(step);
    bucket.grantReadWrite(step, "projects/*");
    bucket.grantRead(step, "uploads/*");
    if (provider === "bedrock") {
      step.addToRolePolicy(
        new iam.PolicyStatement({
          sid: "ClaudeOnBedrock",
          actions: ["bedrock-mantle:CreateInference", "bedrock-mantle:Get*", "bedrock-mantle:List*", "bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
          resources: ["*"],
        }),
      );
    }

    const extractor = new lambda.DockerImageFunction(this, "Extractor", {
      code: lambda.DockerImageCode.fromImageAsset(repo("services/extractor")),
      architecture: lambda.Architecture.X86_64,
      memorySize: 1024,
      timeout: Duration.minutes(2),
      logGroup: logGroup("Extractor"),
    });
    bucket.grantRead(extractor, "uploads/*");
    bucket.grantPut(extractor, "projects/*");

    // R2.1 (runner): no internet. Isolated subnets have no route out; S3 is reached through a gateway endpoint.
    const vpc = new ec2.Vpc(this, "RunnerVpc", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [{ name: "isolated", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 }],
      gatewayEndpoints: { S3: { service: ec2.GatewayVpcEndpointAwsService.S3 } },
    });
    const runner = new lambda.DockerImageFunction(this, "Runner", {
      code: lambda.DockerImageCode.fromImageAsset(repo("services/runner")),
      architecture: lambda.Architecture.X86_64,
      memorySize: 2048, // R2.1: 2 GB per batch
      timeout: Duration.seconds(120), // 60 s batch cap + LibreOffice start
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      logGroup: logGroup("Runner"),
      environment: { HOME: "/tmp" },
    });
    bucket.grantRead(runner, "projects/*");
    bucket.grantRead(runner, "uploads/*");
    bucket.grantPut(runner, "projects/*");

    if (props.warmRunner) {
      new events.Rule(this, "WarmRunner", {
        schedule: events.Schedule.rate(Duration.minutes(5)),
        targets: [new targets.LambdaFunction(runner, { event: events.RuleTargetInput.fromObject({ ping: true }) })],
      });
    }

    // ---------- state machine (R2.1) ----------
    const J = sfn.JsonPath;
    const ids = { userId: J.stringAt("$.userId"), projectId: J.stringAt("$.projectId") };
    const task = (id: string, name: string, input: Record<string, unknown>, opts: Partial<tasks.LambdaInvokeProps> = {}) =>
      new tasks.LambdaInvoke(this, id, {
        lambdaFunction: step,
        payload: sfn.TaskInput.fromObject({ task: name, input }),
        payloadResponseOnly: true,
        ...opts,
      });
    const gate = (id: string, kind: "confirm" | "lock", resultPath: string) =>
      new tasks.LambdaInvoke(this, id, {
        lambdaFunction: step,
        integrationPattern: sfn.IntegrationPattern.WAIT_FOR_TASK_TOKEN,
        payload: sfn.TaskInput.fromObject({ task: "awaitGate", input: { ...ids, gate: kind, taskToken: J.taskToken } }),
        taskTimeout: sfn.Timeout.duration(Duration.days(7)),
        resultPath,
      });

    const fail = task("MarkFailed", "failStep", { ...ids, error: J.objectAt("$.error") }).next(new sfn.Fail(this, "Failed", { error: "PipelineFailed" }));

    const markExtracting = task("MarkExtracting", "markExtracting", { ...ids, uploadKey: J.stringAt("$.uploadKey") }, { resultPath: "$.job" });
    const extract = new tasks.LambdaInvoke(this, "Extract", {
      lambdaFunction: extractor,
      // inputPath, not TaskInput.fromJsonPathAt: with payloadResponseOnly the latter is sent as the
      // literal string "$.job" (caught by the first live run)
      inputPath: "$.job",
      payloadResponseOnly: true,
      resultPath: "$.extract",
    });
    const propose = task("Propose", "propose", { ...ids, extract: J.objectAt("$.extract") });
    const awaitConfirm = gate("AwaitConfirm", "confirm", "$.confirmed");
    const prepareTrace = task("PrepareTrace", "prepareTrace", {
      ...ids,
      contractKey: J.stringAt("$.confirmed.contractKey"),
      extractionKey: J.stringAt("$.extractionKey"),
    });
    const trace = new tasks.LambdaInvoke(this, "Trace", {
      lambdaFunction: runner,
      payload: sfn.TaskInput.fromObject({ bucket: J.stringAt("$.bucket"), ...ids, jobKey: J.stringAt("$.jobKey") }),
      payloadResponseOnly: true,
      resultPath: "$.runner",
    });
    const confess = task("Confess", "confessStep", {
      ...ids,
      contractKey: J.stringAt("$.contractKey"),
      extractionKey: J.stringAt("$.extractionKey"),
      seed: J.numberAt("$.seed"),
      runner: J.objectAt("$.runner"),
    });
    const awaitLock = gate("AwaitLock", "lock", "$.locked");
    const keys = {
      ...ids,
      contractKey: J.stringAt("$.contractKey"),
      extractionKey: J.stringAt("$.extractionKey"),
      tracesKey: J.stringAt("$.tracesKey"),
      seed: J.numberAt("$.seed"),
    };
    const resurrect = task("Resurrect", "resurrectStep", { ...keys, requirementsKey: J.stringAt("$.locked.requirementsKey") });
    const prove = task("Prove", "proveStep", { ...keys, requirementsKey: J.stringAt("$.requirementsKey") });

    const chain = [markExtracting, extract, propose, awaitConfirm, prepareTrace, trace, confess, awaitLock, resurrect, prove];
    // every failure keeps userId/projectId at the top level and adds $.error for failStep
    for (const t of chain) t.addCatch(fail, { resultPath: "$.error" });
    trace.addRetry({ errors: ["Lambda.TooManyRequestsException", "Lambda.ServiceException"], maxAttempts: 2, interval: Duration.seconds(5) });

    let definition = sfn.Chain.start(chain[0]!);
    for (const t of chain.slice(1)) definition = definition.next(t);
    definition = definition.next(new sfn.Succeed(this, "Proven"));

    const machine = new sfn.StateMachine(this, "Pipeline", {
      definitionBody: sfn.DefinitionBody.fromChainable(definition),
      timeout: Duration.days(15),
      tracingEnabled: true,
      logs: { destination: logGroup("Pipeline"), level: sfn.LogLevel.ERROR, includeExecutionData: false },
    });

    // ---------- intake ----------
    const starter = new lambda.Function(this, "Starter", {
      ...common,
      handler: "index.starter",
      memorySize: 256,
      timeout: Duration.seconds(30),
      logGroup: logGroup("Starter"),
      environment: { ...common.environment, STATE_MACHINE_ARN: machine.stateMachineArn },
    });
    starter.addEventSource(new SqsEventSource(queue, { batchSize: 5, reportBatchItemFailures: true }));
    machine.grantStartExecution(starter);
    table.grantReadWriteData(starter);

    // ---------- API ----------
    const api = new lambda.Function(this, "Api", {
      ...common,
      handler: "index.api",
      memorySize: 1024,
      timeout: Duration.seconds(29),
      logGroup: logGroup("Api"),
      environment: {
        ...common.environment,
        QUEUE_URL: queue.queueUrl,
        USER_POOL_ID: userPool.userPoolId,
        USER_POOL_CLIENT_ID: client.userPoolClientId,
        // HMAC key for guest rate limiting: client IPs are stored only as HMACs (unique per stack)
        GUEST_SALT: this.stackId,
      },
    });
    table.grantReadWriteData(api);
    // guest access: create and sign in isolated guest users in this pool only
    api.addToRolePolicy(
      new iam.PolicyStatement({
        sid: "GuestUsers",
        actions: ["cognito-idp:AdminCreateUser", "cognito-idp:AdminSetUserPassword", "cognito-idp:AdminInitiateAuth"],
        resources: [userPool.userPoolArn],
      }),
    );
    bucket.grantReadWrite(api, "projects/*");
    bucket.grantPut(api, "uploads/*"); // presigned POST is signed with the API's role
    bucket.grantDelete(api, "uploads/*");
    bucket.grantDelete(api, "projects/*");
    api.addToRolePolicy(new iam.PolicyStatement({ actions: ["s3:ListBucket"], resources: [bucket.bucketArn], conditions: { StringLike: { "s3:prefix": ["uploads/*", "projects/*"] } } }));
    queue.grantSendMessages(api);
    machine.grantTaskResponse(api);
    machine.grantExecution(api, "states:StopExecution");

    const http = new apigw.HttpApi(this, "Http", {
      corsPreflight: {
        allowOrigins: webOrigins,
        allowHeaders: ["authorization", "content-type"],
        allowMethods: [apigw.CorsHttpMethod.GET, apigw.CorsHttpMethod.POST, apigw.CorsHttpMethod.PATCH, apigw.CorsHttpMethod.DELETE],
        maxAge: Duration.hours(1),
      },
    });
    const integration = new HttpLambdaIntegration("ApiIntegration", api);
    http.addRoutes({ path: "/health", methods: [apigw.HttpMethod.GET], integration });
    http.addRoutes({ path: "/guest", methods: [apigw.HttpMethod.POST], integration });
    http.addRoutes({ path: "/me", methods: [apigw.HttpMethod.GET], integration });
    http.addRoutes({ path: "/projects", methods: [apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration });
    http.addRoutes({ path: "/projects/{proxy+}", methods: [apigw.HttpMethod.GET, apigw.HttpMethod.POST, apigw.HttpMethod.PATCH, apigw.HttpMethod.DELETE], integration });
    const stage = http.defaultStage!.node.defaultChild as apigw.CfnStage;
    stage.defaultRouteSettings = { throttlingBurstLimit: 50, throttlingRateLimit: 20 };

    // ---------- alarms: failures nobody would otherwise see ----------
    const alerts = new sns.Topic(this, "Alerts", { enforceSSL: true });
    if (props.alertEmail) alerts.addSubscription(new subs.EmailSubscription(props.alertEmail));
    const alarm = (id: string, metric: cloudwatch.IMetric, threshold: number, description: string) =>
      new cloudwatch.Alarm(this, id, {
        metric,
        threshold,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: description,
      }).addAlarmAction(new cwactions.SnsAction(alerts));
    alarm("StartsDeadLettered", dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }), 1, "A run request failed to start three times and is in the dead-letter queue.");
    alarm("RunsFailed", machine.metricFailed({ period: Duration.minutes(15) }), 3, "Several pipeline runs failed in 15 minutes.");
    alarm("RunsTimedOut", machine.metricTimedOut({ period: Duration.minutes(15) }), 1, "A pipeline run timed out.");
    alarm("ApiErrors", api.metricErrors({ period: Duration.minutes(5) }), 5, "The API Lambda is throwing errors.");
    alarm("StepErrors", step.metricErrors({ period: Duration.minutes(5) }), 3, "Pipeline steps are throwing errors (model, storage or port loading).");
    alarm("Api5xx", new cloudwatch.Metric({ namespace: "AWS/ApiGateway", metricName: "5xx", dimensionsMap: { ApiId: http.apiId }, statistic: "Sum", period: Duration.minutes(5) }), 5, "The HTTP API is returning server errors.");

    new CfnOutput(this, "ApiUrl", { value: http.apiEndpoint });
    new CfnOutput(this, "SiteUrl", { value: siteUrl });

    // the app's runtime config is written next to the site at deploy time (identifiers, not secrets)
    new s3deploy.BucketDeployment(this, "SiteDeploy", {
      destinationBucket: site,
      distribution: cdn,
      distributionPaths: ["/*"],
      sources: [
        s3deploy.Source.asset(props.siteCodePath ?? repo("apps/web"), { exclude: ["prototype/**", "assets/js/app/config.js"] }),
        s3deploy.Source.data(
          "assets/js/app/config.js",
          `export const CONFIG = { apiUrl: "${http.apiEndpoint}", region: "${this.region}", userPoolId: "${userPool.userPoolId}", clientId: "${client.userPoolClientId}" };
`,
        ),
      ],
      memoryLimit: 512,
    });
    new CfnOutput(this, "UserPoolId", { value: userPool.userPoolId });
    new CfnOutput(this, "UserPoolClientId", { value: client.userPoolClientId });
    new CfnOutput(this, "BucketName", { value: bucket.bucketName });
    new CfnOutput(this, "StateMachineArn", { value: machine.stateMachineArn });
    new CfnOutput(this, "RunnerFunction", { value: runner.functionName });
  }
}
