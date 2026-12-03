/**
 * Gemini on Google Cloud Vertex AI, behind the same ModelClient interface as Claude on Bedrock.
 *
 * Credentials:
 *   - On AWS Lambda: Workload Identity Federation. GOOGLE_EXTERNAL_ACCOUNT holds the external-account
 *     config (not a secret: it only says "trust this AWS role"); google-auth-library signs an AWS
 *     request with the Lambda role and swaps it for a short-lived Google token. No key file anywhere.
 *   - Locally: Application Default Credentials (`gcloud auth application-default login`).
 */
import { ModelRefusedError, type ModelClient, type ModelRequest, type ModelResponse } from "./model.js";

export const DEFAULT_VERTEX_MODEL = "gemini-3.1-pro-preview";

/** The slice of @google/genai we use, so tests can pass a fake. */
export interface GenaiModels {
  generateContentStream(params: {
    model: string;
    contents: { role: string; parts: { text: string }[] }[];
    config: Record<string, unknown>;
  }): Promise<AsyncIterable<GenaiChunk>>;
}

export interface GenaiChunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

export interface VertexOptions {
  project?: string;
  location?: string;
  modelId?: string;
  thinking?: "LOW" | "MEDIUM" | "HIGH";
  /** external-account (WIF) or other credentials JSON; omitted = Application Default Credentials */
  credentials?: Record<string, unknown>;
  /** test seam */
  models?: GenaiModels;
}

const REFUSALS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY"]);

export class VertexModel implements ModelClient {
  private models: Promise<GenaiModels>;
  constructor(private readonly opts: VertexOptions = {}) {
    if (opts.models) {
      this.models = Promise.resolve(opts.models);
    } else {
      const project = opts.project ?? process.env.GOOGLE_CLOUD_PROJECT;
      if (!project) throw new Error("GOOGLE_CLOUD_PROJECT is not set");
      const location = opts.location ?? process.env.GOOGLE_CLOUD_LOCATION ?? "global";
      // literal specifier so the Lambda bundler includes it; lazy, so tests never load it
      this.models = import("@google/genai").then(
        (m) =>
          new m.GoogleGenAI({
            vertexai: true,
            project,
            location,
            ...(opts.credentials ? { googleAuthOptions: { credentials: opts.credentials as any, scopes: ["https://www.googleapis.com/auth/cloud-platform"] } } : {}),
          }).models as unknown as GenaiModels,
      );
    }
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    const models = await this.models;
    const answer = req.maxTokens ?? 16000;
    // Gemini counts thinking inside maxOutputTokens, so leave room for it on top of the answer
    const stream = await models.generateContentStream({
      model: this.opts.modelId ?? DEFAULT_VERTEX_MODEL,
      contents: [{ role: "user", parts: [{ text: req.prompt }] }],
      config: {
        systemInstruction: req.system,
        maxOutputTokens: Math.min(65536, answer + 24000),
        thinkingConfig: { thinkingLevel: this.opts.thinking ?? "HIGH" },
      },
    });
    let text = "";
    let finish: string | undefined;
    let usage: GenaiChunk["usageMetadata"] = {};
    for await (const chunk of stream) {
      if (chunk.promptFeedback?.blockReason) throw new ModelRefusedError(chunk.promptFeedback.blockReason);
      const c = chunk.candidates?.[0];
      for (const p of c?.content?.parts ?? []) if (p.text && !p.thought) text += p.text;
      if (c?.finishReason) finish = c.finishReason;
      if (chunk.usageMetadata) usage = chunk.usageMetadata;
    }
    if (finish && REFUSALS.has(finish)) throw new ModelRefusedError(finish);
    return {
      text,
      inputTokens: usage.promptTokenCount ?? 0,
      outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      stopReason: finish === "MAX_TOKENS" ? "max_tokens" : finish && finish !== "STOP" ? finish.toLowerCase() : "end_turn",
    };
  }
}
