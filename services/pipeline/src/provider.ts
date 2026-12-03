/**
 * Picks the model provider from the environment (one switch, same interface):
 *   SEANCE_PROVIDER=vertex (default)  Gemini on Vertex AI; GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION,
 *                                     GOOGLE_EXTERNAL_ACCOUNT (WIF config JSON, optional locally)
 *   SEANCE_PROVIDER=bedrock           Claude on Amazon Bedrock
 *   SEANCE_MODEL_ID                   overrides the provider's default model
 */
import { BedrockModel, type ModelClient } from "./model.js";
import { VertexModel } from "./vertex.js";

export type Provider = "vertex" | "bedrock";

export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): Provider {
  const p = (env.SEANCE_PROVIDER ?? "vertex").toLowerCase();
  if (p !== "vertex" && p !== "bedrock") throw new Error(`SEANCE_PROVIDER must be vertex or bedrock, got ${p}`);
  return p;
}

export function modelFromEnv(env: NodeJS.ProcessEnv = process.env): ModelClient {
  const modelId = env.SEANCE_MODEL_ID ? { modelId: env.SEANCE_MODEL_ID } : {};
  if (providerFromEnv(env) === "bedrock") return new BedrockModel(modelId);
  let credentials: Record<string, unknown> | undefined;
  if (env.GOOGLE_EXTERNAL_ACCOUNT) {
    try {
      credentials = JSON.parse(env.GOOGLE_EXTERNAL_ACCOUNT);
    } catch {
      throw new Error("GOOGLE_EXTERNAL_ACCOUNT is not valid JSON");
    }
  }
  return new VertexModel({
    ...modelId,
    ...(env.GOOGLE_CLOUD_PROJECT ? { project: env.GOOGLE_CLOUD_PROJECT } : {}),
    ...(env.GOOGLE_CLOUD_LOCATION ? { location: env.GOOGLE_CLOUD_LOCATION } : {}),
    ...(credentials ? { credentials } : {}),
  });
}
