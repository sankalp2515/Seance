import fc from "fast-check";
import type { Contract, InputSpec } from "./contract.js";
import { mentions, numbersIn } from "./text.js";
import { dateToSerial, serialToDate } from "./vba.js";
import type { Value } from "./values.js";

export class InputDomainError extends Error {
  constructor(
    readonly input: string,
    reason: string,
  ) {
    super(`input "${input}": ${reason}`);
    this.name = "InputDomainError";
  }
}

export type InputTuple = Value[];

export interface GenerateOptions {
  seed: number;
  n: number;
}

/** Throws InputDomainError, naming the input, for any domain that cannot produce a value. */
export function validateDomain(spec: InputSpec): void {
  switch (spec.type) {
    case "number": {
      if (!(spec.min <= spec.max)) throw new InputDomainError(spec.name, `min ${spec.min} > max ${spec.max}`);
      const s = 10 ** spec.decimals;
      const lo = Math.ceil(spec.min * s - 1e-9);
      const hi = Math.floor(spec.max * s + 1e-9);
      if (lo > hi) throw new InputDomainError(spec.name, `no ${spec.decimals}-decimal value lies in [${spec.min}, ${spec.max}]`);
      if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi)) throw new InputDomainError(spec.name, "range too large for its decimals");
      return;
    }
    case "integer":
      if (!(spec.min <= spec.max)) throw new InputDomainError(spec.name, `min ${spec.min} > max ${spec.max}`);
      return;
    case "enum":
      if (spec.values.length === 0) throw new InputDomainError(spec.name, "enum has no values");
      return;
    case "string":
      try {
        new RegExp(spec.pattern);
      } catch {
        throw new InputDomainError(spec.name, `invalid pattern ${JSON.stringify(spec.pattern)}`);
      }
      return;
    case "boolean":
      return;
    case "date":
      if (dateToSerial(spec.from) > dateToSerial(spec.to)) throw new InputDomainError(spec.name, `from ${spec.from} is after to ${spec.to}`);
      return;
  }
}

export function inputArbitrary(spec: InputSpec): fc.Arbitrary<Value> {
  validateDomain(spec);
  switch (spec.type) {
    case "number": {
      const s = 10 ** spec.decimals;
      const lo = Math.ceil(spec.min * s - 1e-9);
      const hi = Math.floor(spec.max * s + 1e-9);
      // Integer-then-scale keeps every value an exact short decimal (12.35, never 12.349999).
      return fc.integer({ min: lo, max: hi }).map((k) => Number((k / s).toFixed(spec.decimals)));
    }
    case "integer":
      return fc.integer({ min: spec.min, max: spec.max });
    case "enum":
      return fc.constantFrom(...spec.values);
    case "string": {
      const anchored = `^(?:${spec.pattern.replace(/^\^/, "").replace(/\$$/, "")})$`;
      const arb = fc.stringMatching(new RegExp(anchored));
      return spec.maxLength ? arb.filter((x) => x.length <= spec.maxLength!) : arb;
    }
    case "boolean":
      return fc.boolean();
    case "date": {
      const lo = dateToSerial(spec.from);
      const hi = dateToSerial(spec.to);
      return fc.integer({ min: lo, max: hi }).map(serialToDate);
    }
  }
}

/** Numeric thresholds a requirement states for this input ("WHEN qty >= 100" -> 100). */
export function thresholdsFor(contract: Contract, spec: InputSpec): number[] {
  const out = new Set<number>();
  for (const r of contract.requirements) {
    if (!mentions(r.text, spec.name)) continue;
    for (const n of numbersIn(r.text)) out.add(n);
  }
  return [...out];
}

/** Boundary values for one input: min, max, 0, and +-1 step around stated thresholds, all inside the domain. */
export function boundaryValues(contract: Contract, spec: InputSpec): Value[] {
  validateDomain(spec);
  const vals: Value[] = [];
  const pushNum = (x: number, min: number, max: number, decimals: number) => {
    const v = Number(x.toFixed(decimals));
    if (v >= min && v <= max && !vals.includes(v)) vals.push(v);
  };
  switch (spec.type) {
    case "number":
    case "integer": {
      const dec = spec.type === "number" ? spec.decimals : 0;
      const step = 10 ** -dec;
      for (const v of [spec.min, spec.max, 0]) pushNum(v, spec.min, spec.max, dec);
      for (const t of thresholdsFor(contract, spec)) {
        if (spec.type === "integer" && !Number.isInteger(t)) continue;
        for (const v of [t - step, t, t + step]) pushNum(v, spec.min, spec.max, dec);
      }
      return vals;
    }
    case "enum":
      return [...spec.values];
    case "boolean":
      return [true, false];
    case "date":
      return [...new Set([spec.from, spec.to])];
    case "string":
      return new RegExp(`^(?:${spec.pattern.replace(/^\^/, "").replace(/\$$/, "")})$`).test("") ? [""] : [];
  }
}

/**
 * N input tuples, deterministic for (contract, seed, n). Boundary tuples come first (each one
 * changes a single input of a random base tuple), random tuples fill the rest. If the boundary
 * set alone is larger than n, every boundary tuple is still returned.
 */
export function generateInputs(contract: Contract, { seed, n }: GenerateOptions): InputTuple[] {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`n must be a positive integer, got ${n}`);
  const arbs = contract.inputs.map(inputArbitrary);
  const tupleArb = fc.tuple(...arbs) as fc.Arbitrary<Value[]>;
  // Over-sample so that dropping duplicates of boundary tuples still leaves n tuples.
  const random = fc.sample(tupleArb, { seed, numRuns: n + 64 });
  const base = random[0]!;

  const boundary: InputTuple[] = [];
  const seen = new Set<string>();
  contract.inputs.forEach((spec, i) => {
    for (const v of boundaryValues(contract, spec)) {
      const t = [...base];
      t[i] = v;
      const key = JSON.stringify(t);
      if (!seen.has(key)) {
        seen.add(key);
        boundary.push(t);
      }
    }
  });
  // Random tuples that repeat a boundary tuple add no evidence; skip them.
  const fill = random.filter((t) => !seen.has(JSON.stringify(t)));
  return [...boundary, ...fill.slice(0, Math.max(0, n - boundary.length))];
}

export function domainSummary(contract: Contract): Record<string, string> {
  return Object.fromEntries(
    contract.inputs.map((s) => {
      switch (s.type) {
        case "number":
          return [s.name, `number [${s.min}, ${s.max}], ${s.decimals} dp`];
        case "integer":
          return [s.name, `integer [${s.min}, ${s.max}]`];
        case "enum":
          return [s.name, `one of ${s.values.map((v) => JSON.stringify(v)).join(", ")}`];
        case "string":
          return [s.name, `string /${s.pattern}/`];
        case "boolean":
          return [s.name, "boolean"];
        case "date":
          return [s.name, `date ${s.from} to ${s.to}`];
      }
    }),
  );
}
