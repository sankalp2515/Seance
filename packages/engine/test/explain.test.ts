import { describe, expect, it } from "vitest";
import { checkEquivalence, explainMismatch, type Mismatch } from "../src/index.js";
import { bulkThresholdPort, naiveRoundPort } from "./fixtures/mutant-ports.js";
import { pricingContract, pricingSource, pricingTraces } from "./helpers.js";

const traces = pricingTraces.traces;
const opts = { source: { Pricing: pricingSource } };

describe("R4 mismatch -> requirement tracing", () => {
  it("R4.1 a rounding bug is traced to the rounding requirement first", () => {
    const r = checkEquivalence(pricingContract, traces, naiveRoundPort as never);
    expect(r.mismatches.length).toBeGreaterThan(0);
    for (const m of r.mismatches) {
      const e = explainMismatch(pricingContract, m, opts);
      expect(e.lastDigit).toBe(true);
      expect(e.suspects[0]!.requirementId).toBe("REQ-6");
      expect(e.suspects[0]!.reasons.join(" ")).toMatch(/one unit in the last decimal place and Pricing:22-22 rounds/);
    }
  });

  it("R4.1 an off-by-one on the bulk threshold is traced to REQ-3, using the input near 100", () => {
    const r = checkEquivalence(pricingContract, traces, bulkThresholdPort as never);
    expect(r.mismatches.length).toBeGreaterThan(0);
    for (const m of r.mismatches) {
      expect(m.inputs.qty).toBe(100);
      const e = explainMismatch(pricingContract, m, opts);
      expect(e.suspects[0]!.requirementId).toBe("REQ-3");
      expect(e.suspects[0]!.reasons[0]).toMatch(/qty=100 is at the threshold 100/);
    }
  });

  it("R4.1 a per-requirement property that the new output breaks outranks text heuristics", () => {
    const m: Mismatch = { index: 0, inputs: { qty: 10, unitPrice: 2, tier: "D", region: "IN" }, output: "OrderTotal", expected: 20, actual: 18, absDiff: 2 };
    const e = explainMismatch(pricingContract, m, {
      ...opts,
      properties: { "REQ-2": (i, out) => i.tier !== "D" || out === (i.qty as number) * (i.unitPrice as number) },
    });
    expect(e.suspects[0]).toMatchObject({ requirementId: "REQ-2" });
    expect(e.suspects[0]!.reasons).toContain("the new output breaks this requirement's property");
  });

  it("R4.2 says 'unexplained' instead of guessing when nothing points to a requirement", () => {
    const bare = { ...pricingContract, requirements: [{ id: "REQ-9", text: "THE SYSTEM SHALL log the call.", citation: "Pricing:25-29" }] };
    const m: Mismatch = { index: 3, inputs: { qty: 7, unitPrice: 3.5, tier: "A", region: "US" }, output: "OrderTotal", expected: 24.89, actual: 31, absDiff: 6.11 };
    const e = explainMismatch(bare, m);
    expect(e).toEqual({ mismatchIndex: 3, suspects: [], unexplained: true, lastDigit: false });
  });

  it("R4.2 every mismatch names at least one requirement or is marked unexplained", () => {
    for (const port of [naiveRoundPort, bulkThresholdPort]) {
      for (const m of checkEquivalence(pricingContract, traces, port as never).mismatches) {
        const e = explainMismatch(pricingContract, m, opts);
        expect(e.unexplained || e.suspects.length > 0).toBe(true);
      }
    }
  });
});
