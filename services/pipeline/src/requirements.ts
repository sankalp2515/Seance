/**
 * Requirement checks (confess-resurrect R2.2) and user edits (R2.3).
 * A requirement is valid when it is EARS-shaped and cites real, non-blank lines of a module,
 * inside the entry procedure or a procedure it calls.
 */
import { RequirementSchema, type Requirement } from "@testament/engine";

export interface Span {
  module: string;
  start: number;
  end: number;
}

const EARS = [
  /^THE SYSTEM SHALL\b/,
  /^WHEN\b.+\bTHE SYSTEM SHALL\b/s,
  /^IF\b.+\bTHEN THE SYSTEM SHALL\b/s,
  /^WHILE\b.+\bTHE SYSTEM SHALL\b/s,
  /^WHERE\b.+\bTHE SYSTEM SHALL\b/s,
];

export function isEars(text: string): boolean {
  return EARS.some((re) => re.test(text.trim()));
}

export function requirementErrors(req: unknown, source: Record<string, string>, allowed?: Span[]): string[] {
  const parsed = RequirementSchema.safeParse(req);
  if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".") || "requirement"}: ${i.message}`);
  const r = parsed.data;
  const errors: string[] = [];
  if (!isEars(r.text)) errors.push("text is not EARS (start with THE SYSTEM SHALL, WHEN … THE SYSTEM SHALL, IF … THEN THE SYSTEM SHALL, WHILE …, or WHERE …)");
  const [module, range] = r.citation.split(":") as [string, string];
  const [start, end] = range.split("-").map(Number) as [number, number];
  const src = Object.entries(source).find(([k]) => k.toLowerCase() === module.toLowerCase())?.[1];
  if (src === undefined) {
    errors.push(`citation names module "${module}", which does not exist (modules: ${Object.keys(source).join(", ")})`);
    return errors;
  }
  const lines = src.split("\n");
  if (start < 1 || end > lines.length || start > end) {
    errors.push(`citation ${r.citation} is outside ${module} (lines 1-${lines.length})`);
    return errors;
  }
  const cited = lines.slice(start - 1, end);
  if (cited.every((l) => !l.trim() || /^\s*'/.test(l) || /^\s*Attribute\s/i.test(l))) {
    errors.push(`citation ${r.citation} points only at blank lines or comments`);
  }
  if (allowed && !allowed.some((s) => s.module.toLowerCase() === module.toLowerCase() && start >= s.start && end <= s.end)) {
    errors.push(`citation ${r.citation} is outside the entry procedure and the procedures it calls`);
  }
  return errors;
}

// ---------- user edits (R2.3) ----------

export interface RequirementItem {
  req: Requirement;
  locked: boolean;
  /** Who last wrote it: the model or the user. */
  author: "model" | "user";
}

export class RequirementEditError extends Error {}

export type RequirementEdit =
  | { op: "add"; text: string; citation: string }
  | { op: "update"; id: string; text?: string; citation?: string }
  | { op: "delete"; id: string }
  | { op: "lock"; id: string }
  | { op: "unlock"; id: string }
  | { op: "lockAll" };

function nextId(items: RequirementItem[]): string {
  const n = items.map((i) => Number(i.req.id.match(/^REQ-(\d+)$/)?.[1] ?? 0)).reduce((a, b) => Math.max(a, b), 0);
  return `REQ-${n + 1}`;
}

/** Apply one edit. Returns a new list; throws RequirementEditError with a user-facing reason. */
export function applyEdit(items: RequirementItem[], edit: RequirementEdit, source: Record<string, string>, allowed?: Span[]): RequirementItem[] {
  const find = (id: string) => {
    const i = items.findIndex((x) => x.req.id === id);
    if (i < 0) throw new RequirementEditError(`no requirement ${id}`);
    return i;
  };
  const check = (req: Requirement) => {
    const errs = requirementErrors(req, source, allowed);
    if (errs.length) throw new RequirementEditError(errs.join("; "));
  };
  switch (edit.op) {
    case "add": {
      const req = { id: nextId(items), text: edit.text.trim(), citation: edit.citation.trim() };
      check(req);
      return [...items, { req, locked: false, author: "user" }];
    }
    case "update": {
      const i = find(edit.id);
      const cur = items[i]!;
      if (cur.locked) throw new RequirementEditError(`${edit.id} is locked; unlock it first`);
      const req = { ...cur.req, ...(edit.text !== undefined ? { text: edit.text.trim() } : {}), ...(edit.citation !== undefined ? { citation: edit.citation.trim() } : {}) };
      check(req);
      return items.map((x, j) => (j === i ? { req, locked: false, author: "user" } : x));
    }
    case "delete": {
      const i = find(edit.id);
      if (items[i]!.locked) throw new RequirementEditError(`${edit.id} is locked; unlock it first`);
      return items.filter((_, j) => j !== i);
    }
    case "lock":
    case "unlock": {
      const i = find(edit.id);
      return items.map((x, j) => (j === i ? { ...x, locked: edit.op === "lock" } : x));
    }
    case "lockAll":
      return items.map((x) => ({ ...x, locked: true }));
  }
}

/** R3.1: porting starts only when every requirement is locked. */
export function lockedRequirements(items: RequirementItem[]): Requirement[] {
  if (!items.length) throw new RequirementEditError("there are no requirements to port from");
  const open = items.filter((i) => !i.locked).map((i) => i.req.id);
  if (open.length) throw new RequirementEditError(`lock every requirement before porting (open: ${open.join(", ")})`);
  return items.map((i) => i.req);
}
