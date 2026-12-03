/**
 * AWS implementations of the platform interfaces (Table, Blobs, Queue, Workflow, Verifier).
 * Kept apart from the pure logic so tests and the engine never load the AWS SDK.
 *
 * - DynamoTable: one table, pk/sk strings, `ttl` epoch seconds (TTL attribute).
 * - S3Blobs: SSE-S3 on every put; uploads use a presigned POST so S3 itself enforces the
 *   20 MB cap (content-length-range) and the exact key.
 * - SqsQueue, SfnWorkflow: thin wrappers.
 * - cognitoVerifier: Cognito access tokens for one user pool and app client.
 */
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { SendTaskSuccessCommand, SFNClient, StopExecutionCommand } from "@aws-sdk/client-sfn";
import { AdminCreateUserCommand, AdminInitiateAuthCommand, AdminSetUserPasswordCommand, CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import type { GuestDirectory, GuestSession } from "./guest.js";
import type { Blobs, Item, Queue, Table, Workflow } from "./table.js";
import type { Verifier } from "./auth.js";

export class DynamoTable implements Table {
  private readonly doc: DynamoDBDocumentClient;
  constructor(
    private readonly tableName: string,
    client: DynamoDBClient = new DynamoDBClient({}),
    private readonly now: () => number = () => Date.now(),
  ) {
    this.doc = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  }

  /** DynamoDB deletes expired items lazily (up to days later), so reads filter them too. */
  private live(i: Record<string, unknown> | undefined): Item | null {
    if (!i) return null;
    const ttl = i.ttl as number | undefined;
    if (ttl !== undefined && ttl * 1000 <= this.now()) return null;
    return i as Item;
  }

  async get(pk: string, sk: string) {
    const r = await this.doc.send(new GetCommand({ TableName: this.tableName, Key: { pk, sk }, ConsistentRead: true }));
    return this.live(r.Item);
  }

  async put(item: Item) {
    await this.doc.send(new PutCommand({ TableName: this.tableName, Item: item }));
  }

  async query(pk: string, prefix: string) {
    const out: Item[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const r = await this.doc.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
          ExpressionAttributeValues: { ":pk": pk, ":p": prefix },
          ConsistentRead: true,
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
      );
      for (const i of r.Items ?? []) {
        const l = this.live(i);
        if (l) out.push(l);
      }
      start = r.LastEvaluatedKey;
    } while (start);
    return out; // DynamoDB returns sort-key order
  }

  async delete(pk: string, sk: string) {
    await this.doc.send(new DeleteCommand({ TableName: this.tableName, Key: { pk, sk } }));
  }

  async increment(pk: string, sk: string, field: string, by: number, ttl?: number) {
    const r = await this.doc.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { pk, sk },
        UpdateExpression: `ADD #f :by${ttl ? " SET #ttl = if_not_exists(#ttl, :ttl)" : ""}`,
        ExpressionAttributeNames: { "#f": field, ...(ttl ? { "#ttl": "ttl" } : {}) },
        ExpressionAttributeValues: { ":by": by, ...(ttl ? { ":ttl": ttl } : {}) },
        ReturnValues: "UPDATED_NEW",
      }),
    );
    return Number(r.Attributes?.[field] ?? by);
  }
}

export class S3Blobs implements Blobs {
  constructor(
    private readonly bucket: string,
    private readonly s3: S3Client = new S3Client({}),
  ) {}

  async put(key: string, body: string | Uint8Array, contentType?: string) {
    await this.s3.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ServerSideEncryption: "AES256", ...(contentType ? { ContentType: contentType } : {}) }),
    );
  }

  async get(key: string) {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return (await r.Body?.transformToString("utf-8")) ?? null;
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey") return null;
      throw e;
    }
  }

  /** Raw bytes, for the export zip download. */
  async getBytes(key: string): Promise<Uint8Array | null> {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return (await r.Body?.transformToByteArray()) ?? null;
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey") return null;
      throw e;
    }
  }

  async deletePrefix(prefix: string) {
    if (!prefix.endsWith("/") || prefix.split("/").length < 4) throw new Error(`refusing to delete broad prefix ${prefix}`);
    let n = 0;
    let token: string | undefined;
    do {
      const r = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }));
      const keys = (r.Contents ?? []).map((o) => ({ Key: o.Key! }));
      if (keys.length) {
        await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: keys, Quiet: true } }));
        n += keys.length;
      }
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return n;
  }

  async presignPut(key: string, opts: { maxBytes: number; expiresSec: number; contentType?: string }) {
    const { url, fields } = await createPresignedPost(this.s3, {
      Bucket: this.bucket,
      Key: key,
      Conditions: [
        ["content-length-range", 1, opts.maxBytes],
        ["eq", "$key", key],
        ["eq", "$x-amz-server-side-encryption", "AES256"],
      ],
      Fields: { "x-amz-server-side-encryption": "AES256" },
      Expires: opts.expiresSec,
    });
    return { url, fields };
  }
}

export class SqsQueue implements Queue {
  constructor(
    private readonly queueUrl: string,
    private readonly sqs: SQSClient = new SQSClient({}),
  ) {}
  async send(message: unknown) {
    await this.sqs.send(new SendMessageCommand({ QueueUrl: this.queueUrl, MessageBody: JSON.stringify(message) }));
  }
}

export class SfnWorkflow implements Workflow {
  constructor(private readonly sfn: SFNClient = new SFNClient({})) {}
  async resume(taskToken: string, output: unknown) {
    await this.sfn.send(new SendTaskSuccessCommand({ taskToken, output: JSON.stringify(output) }));
  }
  async stop(executionArn: string, reason: string) {
    try {
      await this.sfn.send(new StopExecutionCommand({ executionArn, cause: reason.slice(0, 256) }));
    } catch (e) {
      // already finished: deleting the project should still succeed
      if ((e as { name?: string }).name !== "ExecutionDoesNotExist") throw e;
    }
  }
}

/** Cognito access-token verifier (aws-jwt-verify caches the pool's JWKS between invocations). */
export async function cognitoVerifier(userPoolId: string, clientId: string): Promise<Verifier> {
  const { CognitoJwtVerifier } = await import("aws-jwt-verify");
  const v = CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: "access" });
  return {
    async verify(token) {
      const p = await v.verify(token);
      return { sub: p.sub, ...(typeof p.username === "string" ? { username: p.username } : {}) };
    },
  };
}

/** Guest users in the Cognito pool: created with a suppressed invite, a permanent random password and a verified placeholder email. */
export class CognitoGuestDirectory implements GuestDirectory {
  constructor(
    private readonly userPoolId: string,
    private readonly clientId: string,
    private readonly cognito: CognitoIdentityProviderClient = new CognitoIdentityProviderClient({}),
  ) {}
  async createUser(email: string, password: string) {
    await this.cognito.send(
      new AdminCreateUserCommand({
        UserPoolId: this.userPoolId,
        Username: email,
        MessageAction: "SUPPRESS",
        UserAttributes: [{ Name: "email", Value: email }, { Name: "email_verified", Value: "true" }],
      }),
    );
    await this.cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: this.userPoolId, Username: email, Password: password, Permanent: true }));
  }
  async signIn(email: string, password: string): Promise<GuestSession> {
    const r = await this.cognito.send(
      new AdminInitiateAuthCommand({ UserPoolId: this.userPoolId, ClientId: this.clientId, AuthFlow: "ADMIN_USER_PASSWORD_AUTH", AuthParameters: { USERNAME: email, PASSWORD: password } }),
    );
    const a = r.AuthenticationResult;
    if (!a?.AccessToken || !a.RefreshToken) throw new Error("guest sign-in returned no tokens");
    return { accessToken: a.AccessToken, refreshToken: a.RefreshToken, expiresIn: a.ExpiresIn ?? 3600 };
  }
}
