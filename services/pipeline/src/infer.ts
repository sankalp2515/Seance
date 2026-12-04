/**
 * Contract inference (confess-resurrect R1): propose inputs and outputs for an entry
 * procedure from its signature, its code and the workbook structure. Deterministic, no LLM.
 * Every field carries the evidence it came from, and `assumed` marks guesses the user must check.
 * Nothing runs until the user confirms (R1.2); see `confirmContract`.
 */
import { parseContract, type Contract, type InputSpec, type OutputSpec } from "@testament/engine";
import { findProcedure, procBody, type Extraction, type ExtractedProcedure, type SheetInfo } from "./extraction.js";

export interface FieldNote {
  field: string;
  evidence: string[];
  assumed: boolean;
}

export interface CellMap {
  sheet?: string;
  inputs: string[];
  outputs: string[];
}

export interface ContractProposal {
  status: "proposed";
  contract: Contract;
  cells?: CellMap;
  notes: FieldNote[];
}

const OTHER = "OTHER";
const LONG_MAX = 2147483647;

function strip(line: string): string {
  return line.replace(/"(?:[^"]|"")*"/g, (s) => s).replace(/'.*$/, "");
}

/** String literals the code compares a variable against: Select Case blocks and `x = "A"` tests. */
export function literalsFor(body: string[], name: string): string[] {
  const out = new Set<string>();
  const nameRe = new RegExp(`^\\s*Select\\s+Case\\s+(?:UCase\\$?\\(|LCase\\$?\\(|Trim\\$?\\()?\\s*${name}\\b`, "i");
  let depth = 0;
  let inBlock = false;
  for (const raw of body) {
    const line = raw.replace(/'(?=(?:[^"]*"[^"]*")*[^"]*$).*$/, "");
    if (!inBlock && nameRe.test(line)) {
      inBlock = true;
      depth = 1;
      continue;
    }
    if (inBlock) {
      if (/^\s*Select\s+Case\b/i.test(line)) depth++;
      if (/^\s*End\s+Select\b/i.test(line)) {
        depth--;
        if (depth === 0) inBlock = false;
        continue;
      }
      if (depth === 1) {
        const m = line.match(/^\s*Case\s+(.*?)(?::|$)/i);
        if (m && !/^Else\b/i.test(m[1]!.trim())) {
          for (const lit of m[1]!.matchAll(/"((?:[^"]|"")*)"/g)) out.add(lit[1]!.replace(/""/g, '"'));
        }
      }
    }
    const cmp = new RegExp(`\\b${name}\\s*(?:=|<>)\\s*"((?:[^"]|"")*)"|"((?:[^"]|"")*)"\\s*(?:=|<>)\\s*${name}\\b`, "gi");
    if (/^\s*(If|ElseIf|Do|Loop|While)\b|\bAnd\b|\bOr\b/i.test(line)) {
      for (const m of line.matchAll(cmp)) out.add((m[1] ?? m[2] ?? "").replace(/""/g, '"'));
    }
  }
  return [...out];
}

/** Numeric literals the code compares a variable against (`qty >= 100` gives 100). */
export function thresholdsIn(body: string[], name: string): number[] {
  const out = new Set<number>();
  const re = new RegExp(
    `\\b${name}\\s*(?:>=|<=|<>|>|<|=)\\s*(-?\\d+(?:\\.\\d+)?)|(-?\\d+(?:\\.\\d+)?)\\s*(?:>=|<=|<>|>|<|=)\\s*${name}\\b`,
    "gi",
  );
  for (const raw of body) {
    const line = strip(raw);
    if (!/^\s*(If|ElseIf|Case|Do|Loop|While)\b|\bAnd\b|\bOr\b/i.test(line)) continue;
    for (const m of line.matchAll(re)) out.add(Number(m[1] ?? m[2]));
    const cs = line.match(/^\s*Case\s+(Is\s*[<>=]+\s*)?(-?\d+(?:\.\d+)?)(?:\s+To\s+(-?\d+(?:\.\d+)?))?/i);
    if (cs) {
      out.add(Number(cs[2]));
      if (cs[3]) out.add(Number(cs[3]));
    }
  }
  return [...out].sort((a, b) => a - b);
}

function roundedDecimals(body: string[], fnName: string): number | undefined {
  const re = new RegExp(`^\\s*${fnName}\\s*=\\s*(?:Application\\.|WorksheetFunction\\.)?Round\\s*\\(.*,\\s*(\\d+)\\s*\\)\\s*$`, "i");
  for (const raw of body) {
    const m = strip(raw).match(re);
    if (m) return Number(m[1]);
  }
  return undefined;
}

function upperBound(thresholds: number[], floor: number): number {
  const top = thresholds.length ? Math.max(...thresholds) : 0;
  return Math.max(floor, Math.ceil(top * 2));
}

function inputFromParam(name: string, vbaType: string, body: string[]): { spec: InputSpec; note: FieldNote } {
  const t = vbaType.toLowerCase();
  const thresholds = thresholdsIn(body, name);
  const ev: string[] = [`declared ${vbaType}`];
  if (thresholds.length) ev.push(`compared with ${thresholds.join(", ")}`);
  switch (t) {
    case "byte":
      return { spec: { name, type: "integer", min: 0, max: 255 }, note: { field: name, evidence: ev, assumed: false } };
    case "integer":
    case "long":
    case "longlong": {
      const max = Math.min(upperBound(thresholds, 1000), t === "integer" ? 32767 : LONG_MAX);
      const min = thresholds.some((x) => x < 0) ? Math.min(...thresholds) * 2 : 0;
      ev.push(`range ${min}..${max} assumed`);
      return { spec: { name, type: "integer", min, max }, note: { field: name, evidence: ev, assumed: true } };
    }
    case "double":
    case "single":
    case "currency":
    case "decimal":
    case "variant": {
      const max = upperBound(thresholds, 1000);
      const min = thresholds.some((x) => x < 0) ? Math.min(...thresholds) * 2 : 0;
      const decimals = t === "currency" ? 4 : 2;
      ev.push(`range ${min}..${max} with ${decimals} decimals assumed`);
      if (t === "variant") ev.push("Variant treated as a number");
      return { spec: { name, type: "number", min, max, decimals }, note: { field: name, evidence: ev, assumed: true } };
    }
    case "boolean":
      return { spec: { name, type: "boolean" }, note: { field: name, evidence: ev, assumed: false } };
    case "date":
      ev.push("range 2000-01-01..2030-12-31 assumed");
      return { spec: { name, type: "date", from: "2000-01-01", to: "2030-12-31" }, note: { field: name, evidence: ev, assumed: true } };
    case "string": {
      const lits = literalsFor(body, name);
      if (lits.length) {
        const values = lits.includes(OTHER) ? lits : [...lits, OTHER];
        ev.push(`code tests for ${lits.map((l) => JSON.stringify(l)).join(", ")}; "${OTHER}" added to exercise the fall-through`);
        return { spec: { name, type: "enum", values }, note: { field: name, evidence: ev, assumed: false } };
      }
      ev.push("free text up to 20 characters assumed");
      return { spec: { name, type: "string", pattern: "[A-Za-z0-9 ]{0,20}", maxLength: 20 }, note: { field: name, evidence: ev, assumed: true } };
    }
    default:
      throw new Error(`parameter ${name} has type ${vbaType}, which cannot be generated; edit the contract by hand`);
  }
}

function outputFromReturn(name: string, vbaType: string, body: string[]): { spec: OutputSpec; note: FieldNote } {
  const t = vbaType.toLowerCase();
  const ev = [`returns ${vbaType}`];
  if (["integer", "long", "longlong", "byte"].includes(t)) return { spec: { name, type: "integer" }, note: { field: name, evidence: ev, assumed: false } };
  if (t === "boolean") return { spec: { name, type: "boolean" }, note: { field: name, evidence: ev, assumed: false } };
  if (t === "string") return { spec: { name, type: "string" }, note: { field: name, evidence: ev, assumed: false } };
  if (t === "date") return { spec: { name, type: "date" }, note: { field: name, evidence: ev, assumed: false } };
  const decimals = roundedDecimals(body, name);
  if (decimals !== undefined) {
    ev.push(`result is rounded to ${decimals} decimals`);
    return { spec: { name, type: "number", decimals }, note: { field: name, evidence: ev, assumed: false } };
  }
  if (t === "currency") return { spec: { name, type: "number", decimals: 4 }, note: { field: name, evidence: [...ev, "Currency keeps 4 decimals"], assumed: false } };
  ev.push("no rounding found: compared with tolerance 1e-9");
  return { spec: { name, type: "number", tolerance: 1e-9 }, note: { field: name, evidence: ev, assumed: true } };
}

// ---------- Sub-style: cells read and written ----------

const CELL = /(?:Range\s*\(\s*"([A-Z]{1,3}\d+)"\s*\)|\[([A-Z]{1,3}\d+)\])(?:\.Value2?)?/gi;

export function cellsOf(body: string[]): { reads: string[]; writes: string[] } {
  const reads: string[] = [];
  const writes: string[] = [];
  for (const raw of body.slice(1)) {
    const line = strip(raw);
    const assign = line.match(/^\s*(?:Let\s+)?(.+?)\s*=\s*(.+)$/i);
    const lhs = assign && !/^\s*(If|ElseIf|Do|While|For|Set|Dim)\b/i.test(line) ? assign[1]! : "";
    const rhs = assign && lhs ? assign[2]! : line;
    for (const m of lhs.matchAll(CELL)) {
      const c = (m[1] ?? m[2])!.toUpperCase();
      if (!writes.includes(c)) writes.push(c);
    }
    for (const m of rhs.matchAll(CELL)) {
      const c = (m[1] ?? m[2])!.toUpperCase();
      if (!reads.includes(c) && !writes.includes(c)) reads.push(c);
    }
  }
  return { reads, writes };
}

function colRow(addr: string): [number, number] {
  const m = addr.match(/^([A-Z]+)(\d+)$/)!;
  let col = 0;
  for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
  return [col, Number(m[2])];
}

function inRange(addr: string, range: string): boolean {
  const [c, r] = colRow(addr);
  return range.split(/\s+/).some((part) => {
    const [a, b] = part.replace(/\$/g, "").split(":");
    if (!a) return false;
    const [c1, r1] = colRow(a);
    const [c2, r2] = colRow(b ?? a);
    return c >= c1 && c <= c2 && r >= r1 && r <= r2;
  });
}

function inputFromCell(addr: string, sheet: SheetInfo | undefined): { spec: InputSpec; note: FieldNote } {
  const ev: string[] = [`cell ${addr} is read by the macro`];
  const dv = sheet?.dataValidations.find((d) => inRange(addr, d.range));
  if (dv?.type === "list" && dv.formula1?.startsWith('"')) {
    const values = dv.formula1.replace(/^"|"$/g, "").split(",").map((s) => s.trim());
    ev.push(`data validation list on ${dv.range}`);
    return { spec: { name: addr, type: "enum", values }, note: { field: addr, evidence: ev, assumed: false } };
  }
  if ((dv?.type === "whole" || dv?.type === "decimal") && dv.operator === "between" && dv.formula1 && dv.formula2) {
    const min = Number(dv.formula1);
    const max = Number(dv.formula2);
    if (Number.isFinite(min) && Number.isFinite(max)) {
      ev.push(`data validation ${dv.type} between ${min} and ${max}`);
      const spec: InputSpec = dv.type === "whole" ? { name: addr, type: "integer", min, max } : { name: addr, type: "number", min, max, decimals: 2 };
      return { spec, note: { field: addr, evidence: ev, assumed: false } };
    }
  }
  // Fall back to the values seen in the same column of the sample.
  const [col] = colRow(addr);
  const seen = (sheet?.sample ?? []).slice(1).map((row) => row[col - 1]).filter((v) => v !== null && v !== undefined && v !== "");
  if (seen.length && seen.every((v) => typeof v === "number")) {
    const nums = seen as number[];
    const ints = nums.every((n) => Number.isInteger(n));
    const min = Math.min(0, ...nums);
    const max = Math.max(...nums) * 2 || 1000;
    ev.push(`sample values in column are ${ints ? "whole" : "decimal"} numbers up to ${Math.max(...nums)}; range doubled`);
    const spec: InputSpec = ints ? { name: addr, type: "integer", min, max: Math.ceil(max) } : { name: addr, type: "number", min, max, decimals: 2 };
    return { spec, note: { field: addr, evidence: ev, assumed: true } };
  }
  if (seen.length && seen.every((v) => typeof v === "string")) {
    const values = [...new Set(seen as string[])].slice(0, 30);
    ev.push(`sample values in column: ${values.length} distinct strings`);
    return { spec: { name: addr, type: "enum", values }, note: { field: addr, evidence: ev, assumed: true } };
  }
  ev.push("no validation or sample values: number 0..1000 assumed");
  return { spec: { name: addr, type: "number", min: 0, max: 1000, decimals: 2 }, note: { field: addr, evidence: ev, assumed: true } };
}

export function inferContract(ex: Extraction, module: string, procedure: string, id?: string): ContractProposal {
  const p: ExtractedProcedure = findProcedure(ex, module, procedure);
  if (!p.portable) throw new Error(`${p.module}.${p.name} is flagged (${p.flags.join("; ")}) and cannot be put under contract`);
  const body = procBody(ex, p);
  const notes: FieldNote[] = [];
  const inputs: InputSpec[] = [];
  const outputs: OutputSpec[] = [];
  let cells: CellMap | undefined;

  if (p.kind === "function" || p.kind === "property-get") {
    for (const prm of p.params) {
      if (prm.is_array) throw new Error(`parameter ${prm.name} is an array; array inputs are not supported yet`);
      const r = inputFromParam(prm.name, prm.type, body);
      inputs.push(r.spec);
      notes.push(r.note);
    }
    const r = outputFromReturn(p.name, p.returns ?? "Variant", body);
    outputs.push(r.spec);
    notes.push(r.note);
  } else {
    if (p.params.length) throw new Error(`Sub ${p.name} takes parameters; call it from a Function or a parameterless Sub`);
    const { reads, writes } = cellsOf(body);
    if (!writes.length) throw new Error(`Sub ${p.name} writes no cells we can see (Range("A1").Value = ...); nothing to compare`);
    const sheet = ex.workbook.sheets[0];
    for (const addr of reads) {
      const r = inputFromCell(addr, sheet);
      inputs.push(r.spec);
      notes.push(r.note);
    }
    for (const addr of writes) {
      outputs.push({ name: addr, type: "number", tolerance: 1e-9 });
      notes.push({ field: addr, evidence: [`cell ${addr} is written by the macro`, "number with tolerance 1e-9 assumed"], assumed: true });
    }
    cells = { inputs: reads, outputs: writes, ...(sheet ? { sheet: sheet.name } : {}) };
  }
  if (!inputs.length) throw new Error(`${p.name} has no inputs; a constant procedure needs no proof`);

  const contract = parseContract({
    id: id ?? `${p.module}/${p.name}`,
    version: 1,
    entry: { module: p.module, procedure: p.name, kind: p.kind === "sub" ? "sub" : "function" },
    inputs,
    outputs,
    requirements: [],
  });
  return { status: "proposed", contract, notes, ...(cells ? { cells } : {}) };
}

/** R1.2: the user's (possibly edited) contract becomes confirmed only after validation. */
export function confirmContract(edited: unknown): { status: "confirmed"; contract: Contract } {
  return { status: "confirmed", contract: parseContract(edited) };
}
