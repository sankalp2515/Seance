import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_MISMATCHES_IN_REPORT, buildReport, checkEquivalence, verdictOf, type Mismatch, type OracleResult } from "../src/index.js";
import { OrderTotal } from "../../../samples/order-pricing/port/OrderTotal.js";
import { naiveRoundPort } from "./fixtures/mutant-ports.js";
import { pricingContract, pricingSource, pricingTraces } from "./helpers.js";

const seed = pricingTraces.seed;
const now = new Date("2026-12-03T12:00:00Z");

describe("R6 proof report", () => {
  it("R6.1 carries id, seed, N, domain, match %, coverage note and timestamp", () => {
    const result = checkEquivalence(pricingContract, pricingTraces.traces, OrderTotal as never);
    const r = buildReport({ contract: pricingContract, seed, result, flaggedProcedures: ["Pricing.RecalcSheet"], now });
    expect(r).toMatchObject({
      contractId: "order-pricing/OrderTotal",
      entry: "Pricing.OrderTotal",
      seed,
      n: 1000,
      matched: 1000,
      matchPct: 100,
      verdict: "equivalent",
      summary: "Matched the original on all 1,000 inputs.",
      mismatchCount: 0,
      timestamp: "2026-12-03T12:00:00.000Z",
    });
    expect(r.domain).toEqual({
      qty: "integer [1, 500]",
      unitPrice: "number [0.5, 999], 2 dp",
      tier: 'one of "A", "B", "C", "D"',
      region: 'one of "EU", "US", "IN"',
    });
    expect(r.coverage.note).toBe("This proof covers Pricing.OrderTotal only. Not covered: Pricing.RecalcSheet.");
  });

  it("R6.1 caps listed mismatches at 50 but reports the full count, each with its explanation", () => {
    const result = checkEquivalence(pricingContract, pricingTraces.traces, naiveRoundPort as never);
    const fake: OracleResult = { ...result, matched: 900, mismatches: Array.from({ length: 100 }, (_, i) => ({ ...result.mismatches[0]!, index: i })) };
    const r = buildReport({ contract: pricingContract, seed, result: fake, explain: { source: { Pricing: pricingSource } }, now });
    expect(r.mismatchCount).toBe(100);
    expect(r.mismatches).toHaveLength(MAX_MISMATCHES_IN_REPORT);
    expect(r.mismatches[0]!.explanation.suspects[0]!.requirementId).toBe("REQ-6");
    expect(r.summary).toBe("Differs from the original on 100 of 1,000 inputs.");
  });

  it("R6.2 never says 'equivalent' with fewer than 100 traces or any mismatch", () => {
    const mm: Mismatch = { index: 0, inputs: {}, output: "OrderTotal", expected: 1, actual: 2, absDiff: 1 };
    fc.assert(fc.property(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 60 }), (n, k) => {
      const mismatches = Array.from({ length: Math.min(k, n) }, () => mm);
      const result: OracleResult = { total: n, matched: n - mismatches.length, mismatches, elapsedMs: 0 };
      const r = buildReport({ contract: pricingContract, seed: 1, result, now });
      const equivalent = r.verdict === "equivalent";
      expect(equivalent).toBe(n >= 100 && mismatches.length === 0);
      expect(verdictOf(n, mismatches.length)).toBe(r.verdict);
      if (!equivalent) expect(r.summary).not.toMatch(/\bequivalent\b/);
    }));
  });
});
