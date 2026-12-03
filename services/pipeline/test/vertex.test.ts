import { describe, expect, it } from "vitest";
import { ModelRefusedError } from "../src/model.js";
import { modelFromEnv, providerFromEnv } from "../src/provider.js";
import { VertexModel, type GenaiChunk, type GenaiModels } from "../src/vertex.js";

function fake(chunks: GenaiChunk[]) {
  const seen: Parameters<GenaiModels["generateContentStream"]>[0][] = [];
  const models: GenaiModels = {
    async generateContentStream(p) {
      seen.push(p);
      return (async function* () {
        yield* chunks;
      })();
    },
  };
  return { models, seen };
}

describe("VertexModel", () => {
  it("joins streamed text, skips thoughts, and counts thinking as output", async () => {
    const { models, seen } = fake([
      { candidates: [{ content: { parts: [{ text: "planning…", thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: "```json\n{" }] } }] },
      { candidates: [{ content: { parts: [{ text: '"a":1}\n```' }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 50 } },
    ]);
    const r = await new VertexModel({ models, modelId: "gemini-x" }).complete({ system: "be exact", prompt: "go" });
    expect(r).toEqual({ text: '```json\n{"a":1}\n```', inputTokens: 120, outputTokens: 80, stopReason: "end_turn" });
    expect(seen[0]!.model).toBe("gemini-x");
    expect(seen[0]!.config.systemInstruction).toBe("be exact");
    expect(seen[0]!.contents).toEqual([{ role: "user", parts: [{ text: "go" }] }]);
    // room for thinking on top of the answer, capped at the model limit
    expect(seen[0]!.config.maxOutputTokens).toBe(40000);
  });

  it("reports truncation as max_tokens", async () => {
    const { models } = fake([{ candidates: [{ content: { parts: [{ text: "half" }] }, finishReason: "MAX_TOKENS" }] }]);
    expect((await new VertexModel({ models }).complete({ system: "", prompt: "" })).stopReason).toBe("max_tokens");
  });

  it("turns safety blocks into ModelRefusedError", async () => {
    const blocked = fake([{ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }]);
    await expect(new VertexModel({ models: blocked.models }).complete({ system: "", prompt: "" })).rejects.toBeInstanceOf(ModelRefusedError);
    const stopped = fake([{ candidates: [{ finishReason: "SAFETY" }] }]);
    await expect(new VertexModel({ models: stopped.models }).complete({ system: "", prompt: "" })).rejects.toThrow(/SAFETY/);
  });

  it("needs a project when it builds its own client", () => {
    const old = process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    try {
      expect(() => new VertexModel()).toThrow(/GOOGLE_CLOUD_PROJECT/);
    } finally {
      if (old !== undefined) process.env.GOOGLE_CLOUD_PROJECT = old;
    }
  });
});

describe("provider switch", () => {
  it("defaults to vertex and validates the value", () => {
    expect(providerFromEnv({})).toBe("vertex");
    expect(providerFromEnv({ SEANCE_PROVIDER: "Bedrock" })).toBe("bedrock");
    expect(() => providerFromEnv({ SEANCE_PROVIDER: "openai" })).toThrow(/vertex or bedrock/);
  });

  it("rejects a malformed WIF config with a clear message", () => {
    expect(() => modelFromEnv({ GOOGLE_CLOUD_PROJECT: "p", GOOGLE_EXTERNAL_ACCOUNT: "{nope" })).toThrow(/not valid JSON/);
    expect(modelFromEnv({ GOOGLE_CLOUD_PROJECT: "p" })).toBeInstanceOf(VertexModel);
  });
});
