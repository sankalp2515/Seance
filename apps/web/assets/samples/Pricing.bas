Attribute VB_Name = "Pricing"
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
