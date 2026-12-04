/** Typed form schema for the ported procedure (R3.1), rendered by the web app and exported repo. */
import type { Contract } from "@testament/engine";

export type FormField =
  | { name: string; label: string; control: "number"; min: number; max: number; step: number }
  | { name: string; label: string; control: "select"; options: string[] }
  | { name: string; label: string; control: "checkbox" }
  | { name: string; label: string; control: "date"; min: string; max: string }
  | { name: string; label: string; control: "text"; pattern: string; maxLength?: number };

export interface FormSchema {
  title: string;
  fields: FormField[];
  outputs: { name: string; label: string; decimals?: number }[];
}

export function labelOf(name: string): string {
  if (/^[A-Z]{1,3}\d+$/.test(name)) return `Cell ${name}`;
  return name
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

export function formSchema(c: Contract): FormSchema {
  const fields: FormField[] = c.inputs.map((i) => {
    const label = labelOf(i.name);
    switch (i.type) {
      case "number":
        return { name: i.name, label, control: "number", min: i.min, max: i.max, step: 10 ** -i.decimals };
      case "integer":
        return { name: i.name, label, control: "number", min: i.min, max: i.max, step: 1 };
      case "enum":
        return { name: i.name, label, control: "select", options: i.values };
      case "boolean":
        return { name: i.name, label, control: "checkbox" };
      case "date":
        return { name: i.name, label, control: "date", min: i.from, max: i.to };
      case "string":
        return { name: i.name, label, control: "text", pattern: i.pattern, ...(i.maxLength ? { maxLength: i.maxLength } : {}) };
    }
  });
  return {
    title: labelOf(c.entry.procedure),
    fields,
    outputs: c.outputs.map((o) => ({ name: o.name, label: labelOf(o.name), ...(o.decimals !== undefined ? { decimals: o.decimals } : {}) })),
  };
}
