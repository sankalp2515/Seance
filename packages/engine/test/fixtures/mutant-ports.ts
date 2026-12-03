// Plausible wrong ports of Pricing.OrderTotal, used to prove the oracle catches and explains them.
const TIER: Record<string, number> = { A: 0.05, B: 0.1, C: 0.12 };
const TAX: Record<string, number> = { EU: 0.2, US: 0.07 };

function core(qty: number, unitPrice: number, tier: string, region: string, bulkFrom = 100): number {
  let disc = TIER[tier] ?? 0;
  if (qty >= bulkFrom) disc += 0.05;
  if (disc > 0.15) disc = 0.15;
  return qty * unitPrice * (1 - disc) * (1 + (TAX[region] ?? 0));
}

/** The usual hand port: Math.round rounds ties up, VBA rounds them to even. */
export function naiveRoundPort(qty: number, unitPrice: number, tier: string, region: string): number {
  return Math.round(core(qty, unitPrice, tier, region) * 100) / 100;
}

/** Off-by-one on the bulk threshold: `>` where the macro says `>=`. */
export function bulkThresholdPort(qty: number, unitPrice: number, tier: string, region: string): number {
  return vbaLike(core(qty, unitPrice, tier, region, 101));
}

/** Correct VBA-style rounding, so this mutant differs only in the threshold. */
function vbaLike(x: number): number {
  const s = x * 100;
  const f = Math.floor(s);
  const d = s - f;
  return (d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1) / 100;
}
