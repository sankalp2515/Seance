/**
 * Model access. The pipeline talks to a small interface so tests can script responses;
 * production uses Claude on Amazon Bedrock through Anthropic's Bedrock SDK (Mantle client).
 * Token use is charged to a per-project budget (R4.1).
 */
export interface ModelRequest {
  system: string;
  prompt: string;
  maxTokens?: number;
}

export interface ModelResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
  stopReason: string;
}

export interface ModelClient {
  complete(req: ModelRequest): Promise<ModelResponse>;
}

export class BudgetExceededError extends Error {
  constructor(readonly used: number, readonly limit: number) {
    super(`This project has used its model budget (${used.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")} tokens). Raise the budget or stop here; nothing more was sent.`);
    this.name = "BudgetExceededError";
  }
}

export class ModelRefusedError extends Error {
  constructor(readonly category: string | null) {
    super(`The model declined this request${category ? ` (${category})` : ""}.`);
    this.name = "ModelRefusedError";
  }
}

export class TokenBudget {
  constructor(readonly limit: number, public used = 0) {}
  get remaining(): number {
    return Math.max(0, this.limit - this.used);
  }
  ensure(): void {
    if (this.used >= this.limit) throw new BudgetExceededError(this.used, this.limit);
  }
  charge(r: Pick<ModelResponse, "inputTokens" | "outputTokens">): void {
    this.used += r.inputTokens + r.outputTokens;
  }
}

/** Wrap a client so every call checks and charges the budget. */
export function budgeted(model: ModelClient, budget: TokenBudget): ModelClient {
  return {
    async complete(req) {
      budget.ensure();
      const res = await model.complete(req);
      budget.charge(res);
      return res;
    },
  };
}

export const DEFAULT_MODEL_ID = process.env.SEANCE_MODEL_ID ?? "anthropic.claude-opus-5-5";

/**
 * Claude on Amazon Bedrock. Requires `@anthropic-ai/bedrock-sdk` (loaded lazily so tests and the
 * engine never need it) and AWS credentials with Bedrock model access in the region.
 */
export class BedrockModel implements ModelClient {
  private client: Promise<any>;
  constructor(
    private readonly opts: { region?: string; modelId?: string; effort?: "low" | "medium" | "high" | "xhigh" | "max" } = {},
  ) {
    const region = opts.region ?? process.env.AWS_REGION ?? "us-east-1";
    // literal specifier so the Lambda bundler includes it; still lazy, so tests never load it
    this.client = import("@anthropic-ai/bedrock-sdk").then((m: any) => new m.AnthropicBedrockMantle({ awsRegion: region }));
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    const client = await this.client;
    // streamed so long outputs never hit the HTTP timeout; finalMessage() collects the whole reply
    const response = await client.messages.stream({
      model: this.opts.modelId ?? DEFAULT_MODEL_ID,
      max_tokens: req.maxTokens ?? 16000,
      system: req.system,
      thinking: { type: "adaptive" },
      output_config: { effort: this.opts.effort ?? "medium" },
      messages: [{ role: "user", content: req.prompt }],
    }).finalMessage();
    if (response.stop_reason === "refusal") throw new ModelRefusedError(response.stop_details?.category ?? null);
    const text = (response.content as { type: string; text?: string }[])
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("");
    return {
      text,
      inputTokens: response.usage?.input_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
      stopReason: response.stop_reason ?? "end_turn",
    };
  }
}

/** Test double: answers each call with the next scripted function's output. */
export class ScriptedModel implements ModelClient {
  readonly calls: ModelRequest[] = [];
  constructor(private readonly script: ((req: ModelRequest, call: number) => string)[], private readonly tokensPerCall = 1000) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    const i = this.calls.length;
    this.calls.push(req);
    const fn = this.script[Math.min(i, this.script.length - 1)];
    if (!fn) throw new Error("ScriptedModel has no responses");
    return { text: fn(req, i), inputTokens: this.tokensPerCall / 2, outputTokens: this.tokensPerCall / 2, stopReason: "end_turn" };
  }
}

/** First fenced block of the given language (or any fence), else the whole text. */
export function extractFenced(text: string, lang?: string): string {
  const re = lang ? new RegExp("```(?:" + lang + ")\\s*\\n([\\s\\S]*?)```", "i") : /```[a-z]*\s*\n([\s\S]*?)```/i;
  const m = text.match(re) ?? text.match(/```[a-z]*\s*\n([\s\S]*?)```/i);
  return (m ? m[1]! : text).trim();
}

export function extractJson<T = unknown>(text: string): T {
  const body = extractFenced(text, "json");
  try {
    return JSON.parse(body) as T;
  } catch {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(body.slice(start, end + 1)) as T;
    throw new Error("the model did not return JSON");
  }
}
