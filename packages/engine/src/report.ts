import type { Contract } from "./contract.js";
import { explainMismatch, type ExplainOptions, type Explanation } from "./explain.js";
import { domainSummary } from "./generate.js";
import type { Mismatch, OracleResult } from "./oracle.js";

export const MIN_TRACES_FOR_EQUIVALENCE = 100;
export const MAX_MISMATCHES_IN_REPORT = 50;

export type Verdict = "equivalent" | "diverges" | "insufficient-evidence";

export interface ProofReport {
  contractId: string;
  entry: string;
  seed: number;
  n: number;
  domain: Record<string, string>;
  matched: number;
  matchPct: number;
  verdict: Verdict;
  summary: string;
  mismatchCount: number;
  mismatches: (Mismatch & { explanation: Explanation })[];
  coverage: { flaggedProcedures: string[]; note: string };
  timestamp: string;
}

export interface ReportInput {
  contract: Contract;
  seed: number;
  result: OracleResult;
  /** Procedures the coverage scan flagged as not exercised by this proof. */
  flaggedProcedures?: string[];
  explain?: ExplainOptions;
  now?: Date;
}

export function verdictOf(n: number, mismatchCount: number): Verdict {
  if (mismatchCount > 0) return "diverges";
  if (n < MIN_TRACES_FOR_EQUIVALENCE) return "insufficient-evidence";
  return "equivalent";
}

const fmt = (x: number) => x.toLocaleString("en-US");

export function buildReport({ contract, seed, result, flaggedProcedures = [], explain, now = new Date() }: ReportInput): ProofReport {
  const n = result.total;
  const mismatchCount = result.mismatches.length;
  const verdict = verdictOf(n, mismatchCount);
  const failing = n - result.matched;
  const summary =
    verdict === "equivalent"
      ? `Matched the original on all ${fmt(n)} inputs.`
      : verdict === "diverges"
        ? `Differs from the original on ${fmt(failing)} of ${fmt(n)} inputs.`
        : `Only ${fmt(n)} inputs checked; a proof needs at least ${MIN_TRACES_FOR_EQUIVALENCE}.`;
  const entry = `${contract.entry.module}.${contract.entry.procedure}`;
  return {
    contractId: contract.id,
    entry,
    seed,
    n,
    domain: domainSummary(contract),
    matched: result.matched,
    matchPct: n === 0 ? 0 : Math.floor((result.matched / n) * 10000) / 100,
    verdict,
    summary,
    mismatchCount,
    mismatches: result.mismatches
      .slice(0, MAX_MISMATCHES_IN_REPORT)
      .map((m) => ({ ...m, explanation: explainMismatch(contract, m, explain) })),
    coverage: {
      flaggedProcedures,
      note:
        flaggedProcedures.length === 0
          ? `This proof covers ${entry}. No other procedures were flagged.`
          : `This proof covers ${entry} only. Not covered: ${flaggedProcedures.join(", ")}.`,
    },
    timestamp: now.toISOString(),
  };
}
