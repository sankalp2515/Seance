// Per-requirement properties for Pricing.OrderTotal. Each holds on every recorded run of the
// original macro (checked by the pipeline and the contract tests).
import { vbaRound } from "@testament/engine";

const TAX: Record<string, number> = { EU: 0.2, US: 0.07 };
const CENT = 0.0100001;

/** The total for a given discount, rounded as the macro does. */
const totalAt = (i: Record<string, any>, disc: number) => vbaRound(i.qty * i.unitPrice * (1 - disc) * (1 + (TAX[i.region] ?? 0)), 2);

export const properties: Record<string, (inputs: Record<string, any>, output: any) => boolean> = {
  // REQ-1: the total scales with qty * unitPrice; never negative for positive inputs.
  "REQ-1": (i, out) => typeof out === "number" && out >= 0 && out <= totalAt(i, 0) + CENT,
  // REQ-3: from qty 100 the discount is at least 0.05.
  "REQ-3": (i, out) => i.qty < 100 || out <= totalAt(i, 0.05) + CENT,
  // REQ-4: the discount never exceeds 0.15.
  "REQ-4": (i, out) => out >= totalAt(i, 0.15) - CENT,
  // REQ-6: the result carries at most 2 decimals.
  "REQ-6": (_i, out) => Math.abs(out * 100 - Math.round(out * 100)) < 1e-6,
};
