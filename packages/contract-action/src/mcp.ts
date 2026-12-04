#!/usr/bin/env node
/**
 * testament-mcp: an MCP server (stdio) for the Kiro agent working inside an exported repository.
 * It lets the agent ask what the macro does and check its own edits against the recorded runs of the
 * original before it reports a change as done.
 *
 *   list_requirements          every rule the port must keep, with the VBA lines it came from
 *   show_requirement {id}      one rule: its text, the cited VBA lines, and the port lines that implement it
 *   check_contract             re-run the proof over every recorded run; names the rule a change breaks
 *
 * Registered by .kiro/settings/mcp.json in the export. Reads only files under the repository.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseContract } from "@testament/engine";
import { checkManifest, loadManifest } from "./check.js";
import { terminal } from "./report.js";

const VERSION = "0.1.0";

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

interface Rule {
  id: string;
  text: string;
  citation: string;
  vba: string;
}

function rules(root: string): { manifest: string; rules: Rule[]; port: string }[] {
  return findManifests(root).map((m) => {
    const { dir, manifest } = loadManifest(m);
    const read = (p: string) => readFileSync(resolve(dir, p), "utf8");
    const contract = parseContract(JSON.parse(read(manifest.contract)));
    const sources = Object.fromEntries(Object.entries(manifest.source ?? {}).map(([k, p]) => [k, read(p).replace(/\r/g, "").split("\n")]));
    return {
      manifest: m,
      port: read(manifest.module),
      rules: contract.requirements.map((r) => {
        const [mod, span] = r.citation.split(":");
        const [a, b] = (span ?? "").split("-").map(Number);
        const lines = sources[mod ?? ""] ?? [];
        const vba = a ? lines.slice(a - 1, b || a).map((l, i) => `${a + i}: ${l}`).join("\n") : "";
        return { id: r.id, text: r.text, citation: r.citation, vba };
      }),
    };
  });
}

export const TOOLS = [
  {
    name: "list_requirements",
    description: "List every rule the ported module must keep, each with the original VBA lines it was written from. Call this before changing the module.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "show_requirement",
    description: "Show one rule: its text, the original VBA lines it cites, and the lines of the port tagged with it.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Requirement id, e.g. REQ-4" } }, required: ["id"], additionalProperties: false },
  },
  {
    name: "check_contract",
    description: "Re-run the proof: every recorded run of the original macro goes through the current module. Returns pass, or the rule a change breaks with a failing input and both answers. Call this after every change to the module, before saying the work is done.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
] as const;

const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

export function callTool(root: string, name: string, args: Record<string, unknown>) {
  const all = rules(root);
  if (!all.length) return text("No testament.json was found in this repository, so there is no contract to check.", true);
  if (name === "list_requirements") {
    return text(all.map((x) => x.rules.map((r) => `${r.id} (${r.citation}): ${r.text}`).join("\n")).join("\n\n"));
  }
  if (name === "show_requirement") {
    const id = String(args.id ?? "").trim().toUpperCase();
    for (const x of all) {
      const r = x.rules.find((y) => y.id === id);
      if (!r) continue;
      const tagged = x.port.replace(/\r/g, "").split("\n").map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => new RegExp(`\\b${id}\\b`).test(l));
      return text(`${r.id}: ${r.text}\n\nOriginal VBA (${r.citation}):\n${r.vba}\n\nPort lines tagged ${r.id}:\n${tagged.map(({ l, n }) => `${n}: ${l.trim()}`).join("\n") || "(none)"}`);
    }
    return text(`There is no requirement ${id}. Call list_requirements to see them.`, true);
  }
  if (name === "check_contract") {
    const results = all.map((x) => checkManifest(x.manifest));
    const ok = results.every((r) => r.ok);
    const detail = results.flatMap((r) =>
      r.failures.slice(0, 3).map((f) => `- ${f.requirementId ?? "unexplained"}${f.requirementText ? ` (${f.requirementText})` : ""}: inputs ${JSON.stringify(f.inputs)}, original ${JSON.stringify(f.expected)}, now ${JSON.stringify(f.actual)}`),
    );
    const advice = ok ? "" : "\n\nFix the module so it matches the original again. Do not edit testament/traces.json or testament/contract.json: they are the record of what the original macro does.";
    return text(results.map(terminal).join("\n") + (detail.length ? `\n\nFirst failures:\n${detail.join("\n")}` : "") + advice, !ok);
  }
  return text(`Unknown tool ${name}.`, true);
}

type Msg = { jsonrpc: "2.0"; id?: number | string; method?: string; params?: Record<string, unknown> };

export function handle(root: string, msg: Msg): Record<string, unknown> | null {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id, error: { code, message } });
  if (msg.id === undefined) return null; // notifications need no answer
  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "testament-contract", version: VERSION },
        instructions: "This repository's module is a port of an Excel VBA macro, held to the recorded behaviour of the original. Use check_contract after every change.",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      try {
        return reply(callTool(root, name, (msg.params?.arguments as Record<string, unknown>) ?? {}));
      } catch (e) {
        return reply(text(`The check could not run: ${e instanceof Error ? e.message : String(e)}`, true));
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

/** stdio transport: one JSON-RPC message per line. */
export function serve(root = process.cwd()) {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buffer += chunk;
    let i: number;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      let msg: Msg;
      try {
        msg = JSON.parse(line) as Msg;
      } catch {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
        continue;
      }
      const out = handle(root, msg);
      if (out) process.stdout.write(JSON.stringify(out) + "\n");
    }
  });
}

if (process.argv[1] && /testament-mcp|mcp\.(js|ts)$/.test(process.argv[1])) serve();
