import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export const alias = {
  "@testament/engine": at("../engine/src/index.ts"),
  "@testament/pipeline": at("../../services/pipeline/src/index.ts"),
};
export default defineConfig({ resolve: { alias }, test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 } });
