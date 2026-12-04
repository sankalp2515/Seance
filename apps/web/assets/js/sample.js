// The sample project shown on the landing page. Every value here comes from samples/order-pricing in the
// repository and from the runs we recorded: the VBA, its 6 cited requirements, the TypeScript port, the
// 1,000 LibreOffice runs, and the result of deleting the cap line (packages/contract-action acceptance test).
export const PRICING_BAS = `Attribute VB_Name = "Pricing"
Option VBASupport 1
Option Explicit

' Legacy order pricing: tiered discount, capped, plus regional tax.
Function OrderTotal(qty As Long, unitPrice As Double, tier As String, region As String) As Double
    Dim subtotal As Double, disc As Double, tax As Double
    subtotal = qty * unitPrice
    Select Case tier
        Case "A": disc = 0.05
        Case "B": disc = 0.1
        Case "C": disc = 0.12
        Case Else: disc = 0
    End Select
    If qty >= 100 Then disc = disc + 0.05
    If disc > 0.15 Then disc = 0.15
    Select Case region
        Case "EU": tax = 0.2
        Case "US": tax = 0.07
        Case Else: tax = 0
    End Select
    OrderTotal = Round(subtotal * (1 - disc) * (1 + tax), 2)
End Function

Sub RecalcSheet()
    Dim ws As Worksheet
    Set ws = ThisWorkbook.Worksheets(1)
    ws.Range("E2").Value = OrderTotal(ws.Range("A2").Value, ws.Range("B2").Value, ws.Range("C2").Value, ws.Range("D2").Value)
End Sub
`;

export const REQUIREMENTS = [
  { id: "REQ-1", from: 8, to: 8, text: "THE SYSTEM SHALL compute the subtotal as qty times unitPrice." },
  { id: "REQ-2", from: 9, to: 14, text: 'WHEN tier is "A" THE SYSTEM SHALL apply a 0.05 discount; WHEN tier is "B" 0.10; WHEN tier is "C" 0.12; for any other tier no discount.' },
  { id: "REQ-3", from: 15, to: 15, text: "WHEN qty >= 100 THE SYSTEM SHALL add 0.05 to the discount." },
  { id: "REQ-4", from: 16, to: 16, text: "IF the discount exceeds 0.15 THEN THE SYSTEM SHALL cap it at 0.15." },
  { id: "REQ-5", from: 17, to: 21, text: 'WHEN region is "EU" THE SYSTEM SHALL add 0.2 tax; WHEN region is "US" 0.07; for any other region no tax.' },
  { id: "REQ-6", from: 22, to: 22, text: "THE SYSTEM SHALL return OrderTotal as subtotal times (1 - discount) times (1 + tax), rounded to 2 decimals with banker's rounding (half to even)." },
];

export const PORT_TS = `import { vbaRound } from "@testament/engine";

const TIER_DISCOUNT: Record<string, number> = { A: 0.05, B: 0.1, C: 0.12 }; // REQ-2
const REGION_TAX: Record<string, number> = { EU: 0.2, US: 0.07 }; // REQ-5

export function OrderTotal(qty: number, unitPrice: number, tier: string, region: string): number {
  const subtotal = qty * unitPrice; // REQ-1
  let disc = TIER_DISCOUNT[tier] ?? 0; // REQ-2
  if (qty >= 100) disc = disc + 0.05; // REQ-3
  if (disc > 0.15) disc = 0.15; // REQ-4
  const tax = REGION_TAX[region] ?? 0; // REQ-5
  return vbaRound(subtotal * (1 - disc) * (1 + tax), 2); // REQ-6
}
`;

/** The port line that implements the cap (1-based, in PORT_TS). */
export const CAP_LINE = 10;

export const DOMAIN = [
  ["qty", "integer 0 to 1,000"],
  ["unitPrice", "number 0 to 1,000, 2 decimals"],
  ["tier", '"A", "B", "C" or anything else'],
  ["region", '"EU", "US" or anything else'],
];

/** Deleting the cap line, checked against the 1,000 recorded runs. */
export const BROKEN = {
  differ: 153,
  total: 1000,
  requirement: "REQ-4",
  input: { qty: 220, unitPrice: 0.58, tier: "C", region: "IN" },
  original: "108.46",
  changed: "105.91",
};
