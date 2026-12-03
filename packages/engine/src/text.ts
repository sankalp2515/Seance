/** Small, dependency-free readers over EARS requirement text and VBA source lines. */

export function mentions(text: string, name: string): boolean {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_])${esc}([^A-Za-z0-9_]|$)`, "i").test(text);
}

/** Numeric literals in the text, e.g. "qty >= 100" -> [100]. Ignores digits inside identifiers like REQ-3. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  const re = /(^|[^A-Za-z0-9_.-])(-?\d+(?:\.\d+)?)(?![A-Za-z0-9_])/g;
  for (const m of text.matchAll(re)) out.push(Number(m[2]));
  return out;
}

/** Quoted literals, e.g. `tier is "C"` -> ["C"]. */
export function quotedIn(text: string): string[] {
  return [...text.matchAll(/["“']([^"”']*)["”']/g)].map((m) => m[1]!);
}

export function parseCitation(citation: string): { module: string; start: number; end: number } {
  const [module, range] = citation.split(":");
  const [start, end] = range!.split("-").map(Number);
  return { module: module!, start: start!, end: end! };
}

export function citedLines(source: string, citation: string): string {
  const { start, end } = parseCitation(citation);
  return source.split(/\r?\n/).slice(start - 1, end).join("\n");
}
