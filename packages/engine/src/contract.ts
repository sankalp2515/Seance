import { z } from "zod";

const identifier = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "must be a VBA identifier");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

export const INPUT_TYPES = ["number", "integer", "enum", "string", "boolean", "date"] as const;
export const OUTPUT_TYPES = ["number", "integer", "string", "boolean", "date"] as const;

const NumberInput = z
  .object({
    name: identifier,
    type: z.literal("number"),
    min: z.number(),
    max: z.number(),
    decimals: z.number().int().min(0).max(10),
  })
  .strict();
const IntegerInput = z
  .object({ name: identifier, type: z.literal("integer"), min: z.number().int(), max: z.number().int() })
  .strict();
const EnumInput = z
  .object({ name: identifier, type: z.literal("enum"), values: z.array(z.string()).min(1) })
  .strict();
const StringInput = z
  .object({
    name: identifier,
    type: z.literal("string"),
    pattern: z.string(),
    maxLength: z.number().int().positive().optional(),
  })
  .strict();
const BooleanInput = z.object({ name: identifier, type: z.literal("boolean") }).strict();
const DateInput = z.object({ name: identifier, type: z.literal("date"), from: isoDate, to: isoDate }).strict();

export const InputSpecSchema = z.discriminatedUnion("type", [
  NumberInput,
  IntegerInput,
  EnumInput,
  StringInput,
  BooleanInput,
  DateInput,
]);

export const OutputSpecSchema = z
  .object({
    name: identifier,
    type: z.enum(OUTPUT_TYPES),
    decimals: z.number().int().min(0).max(10).optional(),
    tolerance: z.number().nonnegative().optional(),
  })
  .strict();

export const RequirementSchema = z
  .object({
    id: z.string().regex(/^REQ-[A-Za-z0-9-]+$/, "must look like REQ-1"),
    text: z.string().min(1),
    citation: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*:\d+-\d+$/, "must be Module:start-end"),
  })
  .strict();

export const ContractSchema = z
  .object({
    id: z.string().min(1),
    version: z.literal(1),
    entry: z
      .object({ module: identifier, procedure: identifier, kind: z.enum(["function", "sub"]) })
      .strict(),
    inputs: z.array(InputSpecSchema).min(1),
    outputs: z.array(OutputSpecSchema).min(1),
    requirements: z.array(RequirementSchema),
  })
  .strict()
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    c.inputs.forEach((i, idx) => {
      const k = i.name.toLowerCase(); // VBA names are case-insensitive
      if (seen.has(k)) ctx.addIssue({ code: "custom", path: ["inputs", idx, "name"], message: `duplicate input "${i.name}"` });
      seen.add(k);
    });
    const ids = new Set<string>();
    c.requirements.forEach((r, idx) => {
      if (ids.has(r.id)) ctx.addIssue({ code: "custom", path: ["requirements", idx, "id"], message: `duplicate requirement "${r.id}"` });
      ids.add(r.id);
      const [, range] = r.citation.split(":");
      const [a, b] = range!.split("-").map(Number);
      if (a! > b!) ctx.addIssue({ code: "custom", path: ["requirements", idx, "citation"], message: `citation range ${range} is reversed` });
    });
  });

export type InputSpec = z.infer<typeof InputSpecSchema>;
export type OutputSpec = z.infer<typeof OutputSpecSchema>;
export type Requirement = z.infer<typeof RequirementSchema>;
export type Contract = z.infer<typeof ContractSchema>;

export class ContractError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid contract:\n- ${issues.join("\n- ")}`);
    this.name = "ContractError";
  }
}

function fieldPath(path: (string | number)[], raw: unknown): string {
  let out = "";
  let node: unknown = raw;
  for (const p of path) {
    out += typeof p === "number" ? `[${p}]` : out ? `.${p}` : p;
    node = node && typeof node === "object" ? (node as Record<string | number, unknown>)[p] : undefined;
    // Name the input/output by its declared name so the message is readable.
    if (typeof p === "number" && node && typeof node === "object" && "name" in node) {
      out += `(${String((node as { name: unknown }).name)})`;
    }
  }
  return out || "(root)";
}

/** Validate an unknown value as a Contract. Throws ContractError naming each bad field. */
export function parseContract(raw: unknown): Contract {
  const res = ContractSchema.safeParse(raw);
  if (res.success) return res.data;
  const issues = res.error.issues.map((iss) => {
    const where = fieldPath(iss.path, raw);
    if (iss.code === "invalid_union_discriminator") {
      const got = iss.path.reduce<unknown>(
        (n, p) => (n && typeof n === "object" ? (n as Record<string | number, unknown>)[p] : undefined),
        raw,
      );
      return `${where}: unknown type ${JSON.stringify(got)}; expected one of ${INPUT_TYPES.join(", ")}`;
    }
    return `${where}: ${iss.message}`;
  });
  throw new ContractError(issues);
}

/** Canonical JSON (stable key order) so contracts diff cleanly in git. */
export function serializeContract(c: Contract): string {
  return JSON.stringify(sortKeys(c), null, 2);
}

export function contractFromJson(json: string): Contract {
  return parseContract(JSON.parse(json));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}
