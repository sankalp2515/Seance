/**
 * Single-table storage (DynamoDB in production, memory in tests).
 * Keys are always built from the caller's user id, so one user's queries can never reach
 * another user's items (platform R1.2).
 */
export interface Item {
  pk: string;
  sk: string;
  ttl?: number; // epoch seconds; DynamoDB TTL attribute
  [k: string]: unknown;
}

export interface Table {
  get(pk: string, sk: string): Promise<Item | null>;
  put(item: Item): Promise<void>;
  /** Items under one partition whose sort key starts with `prefix`. */
  query(pk: string, prefix: string): Promise<Item[]>;
  delete(pk: string, sk: string): Promise<void>;
  /** Atomically add `by` to a numeric field (creating the item) and return the new value. */
  increment(pk: string, sk: string, field: string, by: number, ttl?: number): Promise<number>;
}

export class MemoryTable implements Table {
  readonly items = new Map<string, Item>();
  constructor(private readonly now: () => number = () => Date.now()) {}
  private key(pk: string, sk: string) {
    return `${pk}\u0000${sk}`;
  }
  private live(i: Item | undefined): Item | null {
    if (!i) return null;
    if (i.ttl !== undefined && i.ttl * 1000 <= this.now()) return null;
    return structuredClone(i);
  }
  async get(pk: string, sk: string) {
    return this.live(this.items.get(this.key(pk, sk)));
  }
  async put(item: Item) {
    this.items.set(this.key(item.pk, item.sk), structuredClone(item));
  }
  async query(pk: string, prefix: string) {
    return [...this.items.values()]
      .filter((i) => i.pk === pk && i.sk.startsWith(prefix))
      .map((i) => this.live(i))
      .filter((i): i is Item => i !== null)
      .sort((a, b) => a.sk.localeCompare(b.sk));
  }
  async delete(pk: string, sk: string) {
    this.items.delete(this.key(pk, sk));
  }
  async increment(pk: string, sk: string, field: string, by: number, ttl?: number) {
    const cur = (await this.get(pk, sk)) ?? { pk, sk, ...(ttl ? { ttl } : {}) };
    const next = Number(cur[field] ?? 0) + by;
    await this.put({ ...cur, [field]: next });
    return next;
  }
}

/** Blob storage (S3 in production). Keys are built from user and project ids by the callers. */
export interface Blobs {
  put(key: string, body: string | Uint8Array, contentType?: string): Promise<void>;
  get(key: string): Promise<string | null>;
  getBytes(key: string): Promise<Uint8Array | null>;
  deletePrefix(prefix: string): Promise<number>;
  /** A presigned PUT URL that only accepts this key, at most `maxBytes`, for `expiresSec`. */
  presignPut(key: string, opts: { maxBytes: number; expiresSec: number; contentType?: string }): Promise<{ url: string; fields?: Record<string, string> }>;
}

export class MemoryBlobs implements Blobs {
  readonly objects = new Map<string, string | Uint8Array>();
  readonly presigned: { key: string; maxBytes: number; expiresSec: number }[] = [];
  async put(key: string, body: string | Uint8Array) {
    this.objects.set(key, body);
  }
  async get(key: string) {
    const v = this.objects.get(key);
    return v === undefined ? null : typeof v === "string" ? v : new TextDecoder().decode(v);
  }
  async getBytes(key: string) {
    const v = this.objects.get(key);
    return v === undefined ? null : typeof v === "string" ? new TextEncoder().encode(v) : v;
  }
  async deletePrefix(prefix: string) {
    let n = 0;
    for (const k of [...this.objects.keys()]) if (k.startsWith(prefix)) (this.objects.delete(k), n++);
    return n;
  }
  async presignPut(key: string, opts: { maxBytes: number; expiresSec: number }) {
    this.presigned.push({ key, ...opts });
    return { url: `memory://upload/${encodeURIComponent(key)}?expires=${opts.expiresSec}` };
  }
}

/** Job intake (SQS in production). */
export interface Queue {
  send(message: unknown): Promise<void>;
}

export class MemoryQueue implements Queue {
  readonly messages: unknown[] = [];
  async send(m: unknown) {
    this.messages.push(structuredClone(m));
  }
}

/** Step Functions callbacks for the two human gates (confirm contract, lock requirements). */
export interface Workflow {
  resume(taskToken: string, output: unknown): Promise<void>;
  stop(executionArn: string, reason: string): Promise<void>;
}

export class MemoryWorkflow implements Workflow {
  readonly resumed: { taskToken: string; output: unknown }[] = [];
  readonly stopped: string[] = [];
  async resume(taskToken: string, output: unknown) {
    this.resumed.push({ taskToken, output });
  }
  async stop(arn: string) {
    this.stopped.push(arn);
  }
}
