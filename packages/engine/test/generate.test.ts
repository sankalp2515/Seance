import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { InputDomainError, boundaryValues, generateInputs, parseContract, thresholdsFor, type Contract } from "../src/index.js";
import { pricingContract } from "./helpers.js";

function inDomain(c: Contract, tuple: unknown[]): boolean {
  return c.inputs.every((s, i) => {
    const v = tuple[i];
    switch (s.type) {
      case "number": return typeof v === "number" && v >= s.min && v <= s.max && Number(v.toFixed(s.decimals)) === v;
      case "integer": return Number.isInteger(v) && (v as number) >= s.min && (v as number) <= s.max;
      case "enum": return s.values.includes(v as string);
      case "string": return typeof v === "string" && new RegExp(`^(?:${s.pattern})$`).test(v);
      case "boolean": return typeof v === "boolean";
      case "date": return typeof v === "string" && v >= s.from && v <= s.to;
    }
  });
}

describe("R2 input generation", () => {
  it("R2.1 is deterministic for the same seed and differs across seeds", () => {
    fc.assert(fc.property(fc.integer(), fc.integer({ min: 20, max: 300 }), (seed, n) => {
      const a = generateInputs(pricingContract, { seed, n });
      expect(generateInputs(pricingContract, { seed, n })).toEqual(a);
      expect(a).toHaveLength(n);
      expect(a.every((t) => inDomain(pricingContract, t))).toBe(true);
    }), { numRuns: 25 });
    expect(generateInputs(pricingContract, { seed: 1, n: 200 })).not.toEqual(generateInputs(pricingContract, { seed: 2, n: 200 }));
  });

  it("R2.1 covers every input kind and stays in the declared domain", () => {
    const c = parseContract({
      id: "kinds", version: 1, entry: { module: "M", procedure: "P", kind: "function" },
      inputs: [
        { name: "amount", type: "number", min: -5, max: 5, decimals: 3 },
        { name: "code", type: "string", pattern: "[A-Z]{2}\\d" },
        { name: "flag", type: "boolean" },
        { name: "due", type: "date", from: "2024-02-27", to: "2024-03-02" },
      ],
      outputs: [{ name: "r", type: "number" }],
      requirements: [],
    });
    fc.assert(fc.property(fc.integer(), (seed) => {
      expect(generateInputs(c, { seed, n: 50 }).every((t) => inDomain(c, t))).toBe(true);
    }), { numRuns: 30 });
  });

  it("R2.2 every batch carries min, max and +-1 around the thresholds the requirements state", () => {
    expect(thresholdsFor(pricingContract, pricingContract.inputs[0]!)).toContain(100);
    const qtys = boundaryValues(pricingContract, pricingContract.inputs[0]!);
    expect(qtys).toEqual(expect.arrayContaining([1, 500, 99, 100, 101]));
    expect(boundaryValues(pricingContract, pricingContract.inputs[2]!)).toEqual(["A", "B", "C", "D"]);
    fc.assert(fc.property(fc.integer(), (seed) => {
      const batch = generateInputs(pricingContract, { seed, n: 100 });
      for (const q of [1, 500, 99, 100, 101]) expect(batch.some((t) => t[0] === q)).toBe(true);
      for (const p of [0.5, 999]) expect(batch.some((t) => t[1] === p)).toBe(true);
      for (const tier of ["A", "B", "C", "D"]) expect(batch.some((t) => t[2] === tier)).toBe(true);
    }), { numRuns: 20 });
  });

  it("R2.3 fails before generating, naming the input, when a range is empty or invalid", () => {
    const withInput = (input: object) =>
      parseContract({ ...pricingContract, inputs: [pricingContract.inputs[0], input] });
    const cases: [object, RegExp][] = [
      [{ name: "price", type: "number", min: 10, max: 5, decimals: 2 }, /input "price": min 10 > max 5/],
      [{ name: "rate", type: "number", min: 0.001, max: 0.004, decimals: 2 }, /input "rate": no 2-decimal value/],
      [{ name: "n", type: "integer", min: 3, max: 2 }, /input "n": min 3 > max 2/],
      [{ name: "code", type: "string", pattern: "([A-Z" }, /input "code": invalid pattern/],
      [{ name: "due", type: "date", from: "2025-01-02", to: "2025-01-01" }, /input "due": from 2025-01-02 is after/],
    ];
    for (const [input, msg] of cases) {
      const c = withInput(input);
      expect(() => generateInputs(c, { seed: 1, n: 10 })).toThrowError(InputDomainError);
      expect(() => generateInputs(c, { seed: 1, n: 10 })).toThrowError(msg);
    }
  });
});
