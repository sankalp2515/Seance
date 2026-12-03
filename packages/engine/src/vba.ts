/**
 * VBA-faithful helpers for generated ports. Every helper is checked against values recorded
 * from LibreOffice's VBA mode (our oracle runner). Where Excel's behaviour is not yet confirmed
 * to match, docs/vba-divergences.md says so.
 */
import { VbaError, type Value } from "./values.js";

export const LONG_MIN = -2147483648;
export const LONG_MAX = 2147483647;
export const INTEGER_MIN = -32768;
export const INTEGER_MAX = 32767;
const CURRENCY_MAX = 922337203685477.5807;
const CURRENCY_MIN = -922337203685477.5808;

/** Half-to-even on the exact double, with no decimal "snapping". */
function halfEven(s: number): number {
  if (!Number.isFinite(s) || Math.abs(s) >= 2 ** 52) return s;
  const f = Math.floor(s);
  const diff = s - f; // exact for |s| < 2^52
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/**
 * Round |x| * 10^n in binary floating point, half to even, then divide back. This is what VBA
 * does, and it is neither "decimal banker's rounding" nor Math.round:
 *   Round(2.345, 2) = 2.35  (2.345 * 100 = 234.50000000000003, above the tie)
 *   Round(12.345, 2) = 12.34 (12.345 * 100 = 1234.5, an exact tie, goes to even)
 *   Round(0.285, 2) = 0.28  (0.285 * 100 = 28.499999999999996)
 * Verified against LibreOffice's VBA mode in test/fixtures/vba-helpers.lo.json.
 */
function roundScaled(x: number, decimals: number): number {
  if (x === 0) return 0;
  const factor = 10 ** decimals;
  const r = halfEven(Math.abs(x) * factor) / factor;
  const out = x < 0 ? -r : r;
  return out === 0 ? 0 : out; // VBA has no visible -0
}

/**
 * Half-to-even on the exact binary value of x (no scaling step). CCur works this way in
 * LibreOffice: CCur(0.00005) = 0.0001 because the double 0.00005 lies just above the tie.
 * toFixed rounds the exact value; only true binary ties (e.g. 0.03125 at 4 dp) need the even rule.
 */
function roundExact(x: number, decimals: number): number {
  const a = Math.abs(x);
  const long = a.toFixed(decimals + 40);
  const tail = long.slice(long.length - 40);
  let r: number;
  if (tail === "5".padEnd(40, "0")) {
    const down = Number(long.slice(0, long.length - 40));
    const lastDigit = Number(long[long.length - 41] === "." ? long[long.length - 42] : long[long.length - 41]);
    r = lastDigit % 2 === 0 ? down : Number((down + 10 ** -decimals).toFixed(decimals));
  } else {
    r = Number(a.toFixed(decimals));
  }
  return x < 0 ? -r : r;
}

/** VBA `Round(x, n)` (see roundScaled). Negative n raises error 5. */
export function vbaRound(x: number, decimals = 0): number {
  if (!Number.isInteger(decimals) || decimals < 0) throw new VbaError(5, "Invalid procedure call or argument");
  if (!Number.isFinite(x)) throw new VbaError(6, "Overflow");
  return roundScaled(x, decimals);
}

/** VBA `Int`: largest integer <= x (Int(-2.5) = -3). */
export function vbaInt(x: number): number {
  const r = Math.floor(x);
  return r === 0 ? 0 : r;
}

/** VBA `Fix`: truncate toward zero (Fix(-2.5) = -2). */
export function vbaFix(x: number): number {
  const r = Math.trunc(x);
  return r === 0 ? 0 : r;
}

/** VBA `CLng`: banker's rounding to an integer, then Long range check. */
export function vbaCLng(v: Value): number {
  const r = roundScaled(vbaCDbl(v), 0);
  if (!Number.isFinite(r) || r < LONG_MIN || r > LONG_MAX) throw new VbaError(6, "Overflow");
  return r;
}

/** VBA `CInt`: like CLng but Integer range. */
export function vbaCInt(v: Value): number {
  const r = vbaCLng(v);
  if (r < INTEGER_MIN || r > INTEGER_MAX) throw new VbaError(6, "Overflow");
  return r;
}

/** Check a Long result (VBA raises Overflow instead of wrapping). */
export function checkLong(x: number): number {
  if (!Number.isInteger(x) || x < LONG_MIN || x > LONG_MAX) throw new VbaError(6, "Overflow");
  return x;
}

/** VBA `a Mod b`: operands are rounded to Long first; the result takes the dividend's sign. */
export function vbaMod(a: Value, b: Value): number {
  const x = vbaCLng(a);
  const y = vbaCLng(b);
  if (y === 0) throw new VbaError(11, "Division by zero");
  const r = x % y;
  return r === 0 ? 0 : r;
}

/** VBA `a \ b`: operands rounded to Long, quotient truncated toward zero. */
export function vbaIntDiv(a: Value, b: Value): number {
  const x = vbaCLng(a);
  const y = vbaCLng(b);
  if (y === 0) throw new VbaError(11, "Division by zero");
  const r = Math.trunc(x / y);
  return r === 0 ? 0 : r;
}

const NUMERIC = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** VBA `CDbl` / implicit numeric coercion of a Variant. Empty -> 0, True -> -1. */
export function vbaCDbl(v: Value): number {
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? -1 : 0;
  const s = v.trim();
  if (/^&H[0-9A-F]+$/i.test(s)) {
    // LibreOffice reads hex text unsigned ("&HFFFF" -> 65535). Excel not yet verified: see docs/vba-divergences.md.
    const n = parseInt(s.slice(2), 16);
    if (n > 0xffffffff) throw new VbaError(6, "Overflow");
    return n;
  }
  if (!NUMERIC.test(s)) throw new VbaError(13, "Type mismatch");
  return Number(s);
}

/** VBA `CBool`. Numbers: non-zero is True. Strings: "True"/"False" or numeric text. */
export function vbaCBool(v: Value): boolean {
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  const s = v.trim().toLowerCase();
  if (s === "true") return true;
  if (s === "false") return false;
  return vbaCDbl(v) !== 0;
}

/** VBA `CStr` for the invariant (en-US) locale: up to 15 significant digits. */
export function vbaCStr(v: Value): string {
  if (v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "True" : "False";
  if (!Number.isFinite(v)) throw new VbaError(6, "Overflow");
  if (v === 0) return "0";
  const p = Number(v.toPrecision(15));
  const abs = Math.abs(p);
  if (abs >= 1e15 || abs < 1e-4) {
    const [mant, exp] = p.toExponential().split("e");
    const e = Number(exp);
    const sign = e < 0 ? "-" : "+";
    const digits = String(Math.abs(e)).padStart(2, "0");
    return `${mant!.toUpperCase()}E${sign}${digits}`;
  }
  return String(p);
}

/** VBA `CCur`: fixed point, 4 decimals, banker's rounding, Currency range. */
export function vbaCCur(v: Value): number {
  const x = vbaCDbl(v);
  if (!Number.isFinite(x) || x > CURRENCY_MAX || x < CURRENCY_MIN) throw new VbaError(6, "Overflow");
  const r = roundExact(x, 4);
  return r === 0 ? 0 : r;
}

const EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

/**
 * VBA Date as a serial double: day 0 = 1899-12-30. For negative serials VBA keeps the time
 * fraction positive (-1.25 is 1899-12-29 06:00), so date and time are split before converting.
 */
export function dateToSerial(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(iso);
  if (!m) throw new VbaError(13, "Type mismatch");
  const [, y, mo, d, hh = "0", mi = "0", ss = "0"] = m;
  const dayMs = Date.UTC(Number(y), Number(mo) - 1, Number(d));
  const check = new Date(dayMs);
  if (check.getUTCMonth() !== Number(mo) - 1 || check.getUTCDate() !== Number(d)) throw new VbaError(13, "Type mismatch");
  const days = Math.round((dayMs - EPOCH_MS) / DAY_MS);
  const frac = (Number(hh) * 3600 + Number(mi) * 60 + Number(ss)) / 86400;
  return days < 0 && frac > 0 ? days - frac : days + frac;
}

export function serialToDate(serial: number): string {
  if (!Number.isFinite(serial)) throw new VbaError(6, "Overflow");
  const days = Math.trunc(serial);
  const secs = Math.round(Math.abs(serial - days) * 86400);
  const date = new Date(EPOCH_MS + days * DAY_MS).toISOString().slice(0, 10);
  if (secs === 0) return date;
  const hh = String(Math.floor(secs / 3600)).padStart(2, "0");
  const mi = String(Math.floor((secs % 3600) / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  return `${date}T${hh}:${mi}:${ss}`;
}
