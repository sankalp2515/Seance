#!/usr/bin/env node
/**
 * testament-contract [--root dir] [--manifest testament.json ...] [--module path/to/Port.ts]
 *
 * With --module (the Kiro on-save hook), checks the manifest that owns that module.
 * Otherwise checks every manifest given, or every testament.json under the current directory.
 * In GitHub Actions it writes a step summary and a sticky PR comment, and exits 1 on any failure.
 */
import { appendFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkManifest, manifestForModule, type CheckResult } from "./check.js";
import { prFromEvent, upsertComment } from "./github.js";
import { markdown, terminal } from "./report.js";

function findManifests(dir: string, out: string[] = [], depth = 0): string[] {
  if (depth > 6) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".") || name === "dist") continue;
    const p = join(dir, name);
    if (name === "testament.json") out.push(p);
    else if (statSync(p).isDirectory()) findManifests(p, out, depth + 1);
  }
  return out;
}

export async function main(argv: string[]): Promise<number> {
  const manifests: string[] = [];
  let module: string | undefined;
  // pnpm runs scripts inside the package; INIT_CWD is where the user (or hook) ran the command.
  let root = process.env.INIT_CWD ?? process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--manifest") manifests.push(argv[++i]!);
    else if (argv[i] === "--module") module = argv[++i];
    else if (argv[i] === "--root") root = argv[++i]!;
  }
  for (let i = 0; i < manifests.length; i++) manifests[i] = resolve(root, manifests[i]!);
  if (module) {
    const m = manifestForModule(resolve(root, module), root);
    if (!m) {
      console.log(`testament-contract: ${module} is not under a Testament contract; nothing to check.`);
      return 0;
    }
    manifests.push(m);
  }
  if (!manifests.length) manifests.push(...findManifests(root));
  if (!manifests.length) {
    console.error("testament-contract: no testament.json found.");
    return 2;
  }

  const results: CheckResult[] = manifests.map((m) => checkManifest(m));
  for (const r of results) console.log(terminal(r));
  const failed = results.some((r) => !r.ok);

  if (process.env.GITHUB_ACTIONS === "true") {
    const md = markdown(results);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
    const pr = prFromEvent();
    const token = process.env.GITHUB_TOKEN;
    if (pr && token && (failed || process.env.TESTAMENT_COMMENT_ON_PASS === "true")) {
      try {
        await upsertComment(pr, md, token);
      } catch (e) {
        console.error(`testament-contract: could not comment on the PR: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return failed ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(2);
  },
);
