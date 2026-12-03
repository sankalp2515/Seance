import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  VbaError, dateToSerial, serialToDate, vbaCBool, vbaCCur, vbaCDbl, vbaCInt, vbaCLng, vbaCStr, vbaFix, vbaInt, vbaIntDiv, vbaMod, vbaRound,
} from "../src/index.js";
import { loHelpers } from "./helpers.js";

/** Run a helper and express its result the way the LibreOffice fixtures do ("ERR:<code>"). */
function asLo(f: () => number): number | string {
  try {
    return f();
  } catch (e) {
    if (e instanceof VbaError) return `ERR:${e.code}`;
    throw e;
  }
}

describe("R5.2 helpers agree with recorded LibreOffice outputs", () => {
  const cases: [string, (row: unknown[]) => number | string, number][] = [
    ["round", ([x, n]) => asLo(() => vbaRound(x as number, n as number)), 2],
    ["int", ([x]) => asLo(() => vbaInt(x as number)), 1],
    ["fix", ([x]) => asLo(() => vbaFix(x as number)), 1],
    ["clng", ([x]) => asLo(() => vbaCLng(x as number)), 1],
    ["ccur", ([x]) => asLo(() => vbaCCur(x as number)), 1],
    ["mod", ([a, b]) => asLo(() => vbaMod(a as number, b as number)), 2],
    ["intdiv", ([a, b]) => asLo(() => vbaIntDiv(a as number, b as number)), 2],
    ["cdbl_str", ([s]) => asLo(() => vbaCDbl(s as string)), 1],
  ];
  for (const [name, run, arity] of cases) {
    it(`${name}: every recorded case`, () => {
      const rows = loHelpers[name]!;
      expect(rows.length).toBeGreaterThan(5);
      const wrong = rows.filter((r) => run(r) !== r[arity]).map((r) => ({ in: r.slice(0, arity), lo: r[arity], ours: run(r) }));
      expect(wrong).toEqual([]);
    });
  }
});

describe("R5.1 VBA semantics (properties)", () => {
  const finite = fc.double({ min: -1e9, max: 1e9, noNaN: true });

  it("Round is idempotent and stays within half a unit", () => {
    fc.assert(
      fc.property(finite, fc.integer({ min: 0, max: 6 }), (x, n) => {
        const r = vbaRound(x, n);
        expect(vbaRound(r, n)).toBe(r);
        expect(Math.abs(r - x)).toBeLessThanOrEqual(0.5 * 10 ** -n + Math.abs(x) * 1e-15);
      }),
    );
  });

  it("Round sends exact ties to the even neighbour", () => {
    fc.assert(fc.property(fc.integer({ min: -1e6, max: 1e6 }), (k) => {
      const r = vbaRound(k + 0.5, 0);
      expect(Math.abs(r % 2)).toBe(0);
    }));
  });

  it("Round rejects negative decimals with error 5", () => {
    expect(() => vbaRound(1.5, -1)).toThrowError(/VBA error 5/);
  });

  it("Int floors and Fix truncates", () => {
    fc.assert(fc.property(finite, (x) => {
      const i = vbaInt(x);
      expect(i <= x && x < i + 1).toBe(true);
      const f = vbaFix(x);
      expect(Math.abs(f) <= Math.abs(x) && Math.abs(x) < Math.abs(f) + 1).toBe(true);
      expect(Math.sign(f) === 0 || Math.sign(f) === Math.sign(x)).toBe(true);
    }));
  });

  it("a = b * (a \\ b) + (a Mod b), with Mod taking the dividend's sign", () => {
    const long = fc.integer({ min: -1_000_000, max: 1_000_000 });
    fc.assert(fc.property(long, long.filter((b) => b !== 0), (a, b) => {
      const q = vbaIntDiv(a, b);
      const m = vbaMod(a, b);
      expect(b * q + m).toBe(a);
      expect(Math.abs(m)).toBeLessThan(Math.abs(b));
      expect(m === 0 || Math.sign(m) === Math.sign(a)).toBe(true);
    }));
  });

  it("Mod and \\ by a divisor that rounds to 0 raise error 11", () => {
    expect(() => vbaMod(7, 0.4)).toThrowError(/VBA error 11/);
    expect(() => vbaIntDiv(7, 0)).toThrowError(/VBA error 11/);
  });

  it("CLng overflows outside Long, CInt outside Integer", () => {
    expect(() => vbaCLng(2147483647.6)).toThrowError(/VBA error 6/);
    expect(vbaCLng(-2147483648.4)).toBe(-2147483648);
    expect(() => vbaCInt(32767.5)).toThrowError(/VBA error 6/);
    expect(vbaCInt(-32768)).toBe(-32768);
  });

  it("Variant coercion: Empty is 0, True is -1, empty text is a type mismatch", () => {
    expect(vbaCDbl(null)).toBe(0);
    expect(vbaCDbl(true)).toBe(-1);
    expect(vbaCDbl(" 12 ")).toBe(12);
    expect(() => vbaCDbl("")).toThrowError(/VBA error 13/);
    expect(vbaCBool("False")).toBe(false);
    expect(vbaCBool("0.5")).toBe(true);
    expect(() => vbaCBool("maybe")).toThrowError(/VBA error 13/);
  });

  it("CStr uses 15 significant digits", () => {
    expect(vbaCStr(0.1 + 0.2)).toBe("0.3");
    expect(vbaCStr(1e20)).toBe("1E+20");
    expect(vbaCStr(-2.5)).toBe("-2.5");
    expect(vbaCStr(true)).toBe("True");
    expect(vbaCStr(null)).toBe("");
  });

  it("Currency keeps 4 decimals", () => {
    fc.assert(fc.property(fc.double({ min: -1e9, max: 1e9, noNaN: true }), (x) => {
      const c = vbaCCur(x);
      expect(Math.abs(c * 10000 - Math.round(c * 10000))).toBeLessThan(1e-3);
    }));
  });

  it("Dates: serial day 0 is 1899-12-30, and ISO dates round-trip", () => {
    expect(dateToSerial("1899-12-30")).toBe(0);
    expect(dateToSerial("1900-01-01")).toBe(2);
    expect(dateToSerial("2026-12-04")).toBe(46360);
    expect(serialToDate(-1.25)).toBe("1899-12-29T06:00:00");
    const day = fc.integer({ min: -600_000, max: 2_900_000 });
    fc.assert(fc.property(day, (d) => { expect(dateToSerial(serialToDate(d))).toBe(d); }));
    expect(() => dateToSerial("2026-02-30")).toThrowError(/VBA error 13/);
  });
});
