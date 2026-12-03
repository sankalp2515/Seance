import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkEquivalence, valuesMatch, VbaError, type GoldenTrace } from "../src/index.js";
import { OrderTotal } from "../../../samples/order-pricing/port/OrderTotal.js";
import { naiveRoundPort } from "./fixtures/mutant-ports.js";
import { pricingContract, pricingTraces } from "./helpers.js";

const traces = pricingTraces.traces;

describe("R3 equivalence oracle", () => {
  it("golden traces were recorded from the real macro in LibreOffice (1,000 traces)", () => {
    expect(traces).toHaveLength(1000);
  });

  it("R3.1 the faithful port matches the original macro on every trace", () => {
    const r = checkEquivalence(pricingContract, traces, OrderTotal as never);
    expect(r.mismatches).toEqual([]);
    expect(r).toMatchObject({ total: 1000, matched: 1000 });
  });

  it("R3.1/R3.3 a Math.round port is caught, with input, old, new and difference for each mismatch", () => {
    const r = checkEquivalence(pricingContract, traces, naiveRoundPort as never);
    expect(r.total).toBe(1000);
    expect(r.matched).toBeLessThan(1000);
    expect(r.matched + r.mismatches.length).toBe(1000);
    for (const m of r.mismatches) {
      expect(Object.keys(m.inputs)).toEqual(["qty", "unitPrice", "tier", "region"]);
      expect(typeof m.expected).toBe("number");
      expect(typeof m.actual).toBe("number");
      expect(m.absDiff).toBeCloseTo(Math.abs((m.expected as number) - (m.actual as number)), 12);
      expect(m.absDiff).toBeCloseTo(0.01, 9);
    }
  });

  it("R3.2 numbers compare exactly at the declared decimals unless a tolerance is given", () => {
    const out2 = { name: "x", type: "number" as const, decimals: 2 };
    expect(valuesMatch(out2, 10, 10.004)).toBe(true);
    expect(valuesMatch(out2, 10, 0.1 + 9.9)).toBe(true);
    expect(valuesMatch(out2, 10, 10.01)).toBe(false);
    expect(valuesMatch(out2, 10, 10.005)).toBe(false);
    expect(valuesMatch({ ...out2, tolerance: 0.01 }, 10, 10.01)).toBe(true);
    expect(valuesMatch({ name: "s", type: "string" }, "a", "A")).toBe(false);
    expect(valuesMatch({ name: "x", type: "number" }, 1, 1)).toBe(true);
    expect(valuesMatch({ name: "x", type: "number" }, 1, 1 + Number.EPSILON)).toBe(false);
    expect(valuesMatch(out2, 1, "1")).toBe(false);
    fc.assert(fc.property(fc.double({ noNaN: true, min: -1e6, max: 1e6 }), (x) => { expect(valuesMatch(out2, x, x)).toBe(true); }));
  });

  it("R3.3 a port that raises where the macro returned is a mismatch; both raising is a match", () => {
    const c = { ...pricingContract };
    const t: GoldenTrace[] = [
      { inputs: [1, 1, "A", "EU"], outputs: [1.14] },
      { inputs: [1, 1, "A", "EU"], error: "ERR:11" },
    ];
    const raises = () => { throw new VbaError(11, "Division by zero"); };
    const r = checkEquivalence(c, t, raises);
    expect(r.matched).toBe(1);
    expect(r.mismatches[0]).toMatchObject({ index: 0, expected: 1.14, actual: { error: "VBA error 11: Division by zero" }, absDiff: null });
  });

  it("R3.4 runs 1,000 traces in under 1 second", () => {
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) checkEquivalence(pricingContract, traces, OrderTotal as never);
    expect((performance.now() - t0) / 5).toBeLessThan(1000);
  });
});
