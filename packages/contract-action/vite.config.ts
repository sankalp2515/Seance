// Used by `pnpm check` (vite-node) so the CLI resolves workspace sources directly.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  resolve: { alias: { "@testament/engine": at("../engine/src/index.ts"), "@testament/pipeline": at("../../services/pipeline/src/index.ts") } },
});
