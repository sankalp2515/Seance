/** Human output for the check: a PR comment / step summary in Markdown, and a terminal line. */
import type { CheckResult } from "./check.js";

const fmt = (v: unknown) => (typeof v === "object" && v !== null && "error" in (v as object) ? `error: ${(v as { error: string }).error}` : JSON.stringify(v));

export const COMMENT_MARKER = "<!-- testament-contract -->";

export function markdown(results: CheckResult[]): string {
  const lines = [COMMENT_MARKER, "## Testament contract"];
  for (const r of results) {
    if (r.loadError) {
      lines.push(`### ❌ ${r.name}: could not load the module`, "", r.loadError);
      continue;
    }
    if (r.ok) {
      lines.push(`### ✅ ${r.name}: matches the original macro on all ${r.total.toLocaleString("en-US")} recorded inputs`);
      continue;
    }
    const failingTraces = r.total - r.matched;
    lines.push(
      `### ❌ ${r.name}: breaks the contract`,
      "",
      `Differs from the original macro on **${failingTraces.toLocaleString("en-US")} of ${r.total.toLocaleString("en-US")}** recorded inputs` +
        (r.propertyViolations ? `, and breaks requirement properties ${r.propertyViolations} times` : "") +
        ".",
      "",
      "| Requirement | Failures | What it says |",
      "|---|---|---|",
      ...r.byRequirement.map((b) => `| ${b.id ?? "unexplained"} | ${b.count} | ${(b.text ?? "No requirement explains this difference.").replace(/\|/g, "\\|")} |`),
    );
    const first = r.failures[0]!;
    lines.push(
      "",
      `**First failure** (${first.requirementId ?? "unexplained"}):`,
      "",
      "```",
      `inputs:   ${JSON.stringify(first.inputs)}`,
      `original: ${fmt(first.expected)}`,
      `new:      ${fmt(first.actual)}`,
      "```",
    );
  }
  lines.push("", "<sub>Golden traces were recorded from the original VBA. Re-run locally with `pnpm testament-contract`.</sub>");
  return lines.join("\n");
}

export function terminal(r: CheckResult): string {
  if (r.loadError) return `✗ ${r.name}: ${r.loadError}`;
  if (r.ok) return `✓ ${r.name}: ${r.matched}/${r.total} recorded inputs match the original`;
  const f = r.failures[0]!;
  return `✗ ${r.name}: ${r.total - r.matched}/${r.total} inputs differ; breaks ${r.byRequirement.map((b) => b.id ?? "unexplained").join(", ")}. First: ${JSON.stringify(f.inputs)} original ${fmt(f.expected)}, new ${fmt(f.actual)}`;
}
