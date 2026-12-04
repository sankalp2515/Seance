// Bundles the TypeScript Lambdas (api, starter, step) into one ESM file: infra/dist/pipeline/index.mjs.
// esbuild 0.21.5 is the same version vitest already uses, so no new toolchain is downloaded.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

const result = await build({
  entryPoints: [here("../../services/pipeline/src/lambda.ts")],
  outfile: here("../dist/pipeline/index.mjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: "linked",
  minify: false,
  legalComments: "none",
  metafile: true,
  alias: { "@testament/engine": here("../../packages/engine/src/index.ts") },
  // CommonJS dependencies (typescript, used to load ports) also read __filename/__dirname.
  banner: {
    js: [
      "import { createRequire as __cr } from 'node:module';",
      "import { fileURLToPath as __fu } from 'node:url';",
      "import { dirname as __dn } from 'node:path';",
      "const require = __cr(import.meta.url);",
      "const __filename = __fu(import.meta.url);",
      "const __dirname = __dn(__filename);",
    ].join(" "),
  },
  logLevel: "warning",
});

const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);
console.log(`bundled pipeline lambdas: ${(bytes / 1048576).toFixed(1)} MB`);
