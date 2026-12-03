// Port of Pricing.OrderTotal (samples/order-pricing/Pricing.bas). Each line cites the requirement it implements.
import { vbaRound } from "../../../packages/engine/src/vba.js";

const TIER_DISCOUNT: Record<string, number> = { A: 0.05, B: 0.1, C: 0.12 }; // REQ-2
const REGION_TAX: Record<string, number> = { EU: 0.2, US: 0.07 }; // REQ-5

export function OrderTotal(qty: number, unitPrice: number, tier: string, region: string): number {
  const subtotal = qty * unitPrice; // REQ-1
  let disc = TIER_DISCOUNT[tier] ?? 0; // REQ-2 (Case Else -> 0)
  if (qty >= 100) disc = disc + 0.05; // REQ-3
  if (disc > 0.15) disc = 0.15; // REQ-4
  const tax = REGION_TAX[region] ?? 0; // REQ-5 (Case Else -> 0)
  return vbaRound(subtotal * (1 - disc) * (1 + tax), 2); // REQ-6: banker's rounding, as VBA Round does
}
