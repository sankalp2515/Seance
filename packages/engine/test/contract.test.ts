import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ContractError, contractFromJson, parseContract, serializeContract, type Contract, type InputSpec } from "../src/index.js";
import { pricingContract } from "./helpers.js";

const ident = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,10}$/);
const input: fc.Arbitrary<Omit<InputSpec, "name">> = fc.oneof(
  fc.record({ type: fc.constant("number" as const), min: fc.integer({ min: -1000, max: 0 }), max: fc.integer({ min: 1, max: 1000 }), decimals: fc.integer({ min: 0, max: 4 }) }),
  fc.record({ type: fc.constant("integer" as const), min: fc.integer({ min: -1000, max: 0 }), max: fc.integer({ min: 0, max: 1000 }) }),
  fc.record({ type: fc.constant("enum" as const), values: fc.array(fc.string(), { minLength: 1, maxLength: 4 }) }),
  fc.record({ type: fc.constant("string" as const), pattern: fc.constantFrom("^[A-Z]{2}$", "\\d+") }, { requiredKeys: ["type", "pattern"] }),
  fc.record({ type: fc.constant("boolean" as const) }),
  fc.record({ type: fc.constant("date" as const), from: fc.constant("2000-01-01"), to: fc.constant("2030-12-31") }),
);
export const contractArb: fc.Arbitrary<Contract> = fc
  .record({
    id: fc.string({ minLength: 1 }),
    inputs: fc.uniqueArray(fc.tuple(ident, input), { minLength: 1, maxLength: 5, selector: ([n]) => n.toLowerCase() }),
    outputs: fc.array(fc.record({ name: ident, type: fc.constantFrom("number" as const, "string" as const), decimals: fc.integer({ min: 0, max: 4 }) }), { minLength: 1, maxLength: 2 }),
    reqs: fc.uniqueArray(fc.tuple(fc.nat(99), fc.string({ minLength: 1 }), fc.nat(50), fc.nat(10)), { maxLength: 4, selector: ([id]) => id }),
  })
  .map(({ id, inputs, outputs, reqs }) => ({
    id,
    version: 1 as const,
    entry: { module: "M", procedure: "P", kind: "function" as const },
    inputs: inputs.map(([name, spec]) => ({ name, ...spec }) as InputSpec),
    outputs,
    requirements: reqs.map(([n, text, start, len]) => ({ id: `REQ-${n}`, text, citation: `M:${start + 1}-${start + 1 + len}` })),
  }));

describe("R1 contract model", () => {
  it("R1.1 accepts the sample contract with every input kind it uses", () => {
    expect(pricingContract.inputs.map((i) => i.type)).toEqual(["integer", "number", "enum", "enum"]);
    expect(pricingContract.requirements).toHaveLength(6);
  });

  it("R1.2 rejects an unknown input type and names the field", () => {
    const bad = structuredClone(pricingContract) as unknown as { inputs: { type: string }[] };
    bad.inputs[1]!.type = "money";
    expect(() => parseContract(bad)).toThrowError(ContractError);
    expect(() => parseContract(bad)).toThrowError(/inputs\[1\]\(unitPrice\)\.type: unknown type "money"/);
  });

  it("R1.2 rejects unknown keys, bad citations and duplicate names, naming each field", () => {
    const bad = structuredClone(pricingContract) as unknown as Record<string, unknown> & { requirements: { citation: string }[]; inputs: { name: string }[] };
    bad.requirements[0]!.citation = "Pricing:9";
    bad.inputs[3]!.name = "QTY";
    bad.extra = true;
    try {
      parseContract(bad);
      expect.unreachable();
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/requirements\[0\]\.citation: must be Module:start-end/);
      expect(msg).toMatch(/inputs\[3\]\(QTY\)\.name: duplicate input "QTY"/);
      expect(msg).toMatch(/Unrecognized key\(s\) in object: 'extra'/);
    }
  });

  it("R1.3 parse(serialise(c)) equals c for any valid contract", () => {
    fc.assert(
      fc.property(contractArb, (c) => {
        const parsed = parseContract(c);
        expect(contractFromJson(serializeContract(parsed))).toEqual(parsed);
        expect(serializeContract(contractFromJson(serializeContract(parsed)))).toBe(serializeContract(parsed));
      }),
      { numRuns: 300 },
    );
  });
});
