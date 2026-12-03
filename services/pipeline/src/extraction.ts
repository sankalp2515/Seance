/** Shape of services/extractor output (schema seance.extraction/v1). */
export interface ExtractedModule {
  name: string;
  type: "standard" | "class" | "document" | "form";
  source: string;
  lines: number;
}

export interface ExtractedParam {
  name: string;
  type: string;
  optional: boolean;
  by_val: boolean;
  is_array: boolean;
  default: string | null;
}

export interface ExtractedProcedure {
  module: string;
  name: string;
  kind: string;
  scope: string;
  params: ExtractedParam[];
  returns: string | null;
  start_line: number;
  end_line: number;
  flags: string[];
  portable: boolean;
  citation: string;
}

export interface DataValidation {
  range: string;
  type: string | null;
  operator: string | null;
  formula1: string | null;
  formula2: string | null;
  allowBlank: boolean;
}

export interface SheetInfo {
  name: string;
  usedRange: string;
  maxRow: number;
  maxColumn: number;
  dataValidations: DataValidation[];
  sample: (string | number | boolean | null)[][];
  sampleTruncated: boolean;
}

export interface Extraction {
  schema: "seance.extraction/v1";
  file: { name: string; type: string; bytes: number };
  modules: ExtractedModule[];
  procedures: ExtractedProcedure[];
  coverage: {
    procedures: number;
    portable: number;
    flagged: number;
    portableNames: string[];
    flaggedNames: Record<string, string[]>;
  };
  workbook: { available: boolean; reason?: string; sheets: SheetInfo[]; namedRanges: { name: string; refersTo: string; scope: string }[] };
}

export function sourceMap(ex: Pick<Extraction, "modules">): Record<string, string> {
  return Object.fromEntries(ex.modules.map((m) => [m.name, m.source]));
}

export function findProcedure(ex: Extraction, module: string, name: string): ExtractedProcedure {
  const p = ex.procedures.find((q) => q.module.toLowerCase() === module.toLowerCase() && q.name.toLowerCase() === name.toLowerCase());
  if (!p) throw new Error(`procedure ${module}.${name} was not found in the extraction`);
  return p;
}

/** Lines start..end (1-based, inclusive) of a module's source. */
export function procBody(ex: Extraction, p: ExtractedProcedure): string[] {
  const src = ex.modules.find((m) => m.name === p.module)?.source ?? "";
  return src.split("\n").slice(p.start_line - 1, p.end_line);
}

/** The entry procedure plus every procedure it calls, transitively (by name). */
export function callTree(ex: Extraction, entry: ExtractedProcedure): ExtractedProcedure[] {
  const byName = new Map(ex.procedures.map((p) => [p.name.toLowerCase(), p]));
  const seen = new Map<string, ExtractedProcedure>([[entry.name.toLowerCase(), entry]]);
  const queue = [entry];
  while (queue.length) {
    const p = queue.shift()!;
    for (const line of procBody(ex, p).slice(1)) {
      const code = line.replace(/"[^"]*"/g, '""').replace(/'.*$/, "");
      for (const w of code.match(/[A-Za-z_]\w*/g) ?? []) {
        const callee = byName.get(w.toLowerCase());
        if (callee && !seen.has(callee.name.toLowerCase())) {
          seen.set(callee.name.toLowerCase(), callee);
          queue.push(callee);
        }
      }
    }
  }
  return [...seen.values()];
}
