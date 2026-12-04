"""Spike: can headless LibreOffice (1) save an .xlsm that carries VBA,
(2) run that VBA macro on many inputs, fast enough to record golden traces?

Run with LibreOffice's bundled Python:
  "C:/Program Files/LibreOffice/program/python.exe" spikes/lo_vba_spike.py
"""
import os
import random
import subprocess
import sys
import time

import uno
from com.sun.star.beans import PropertyValue

SOFFICE = r"C:\Program Files\LibreOffice\program\soffice.exe"
OUT = os.path.abspath(os.path.join(os.path.dirname(__file__), "out"))
XLSM = os.path.join(OUT, "pricing_spike.xlsm")

VBA = """Option VBASupport 1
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
"""


def prop(name, value):
    p = PropertyValue()
    p.Name, p.Value = name, value
    return p


def connect():
    proc = subprocess.Popen([SOFFICE, "--headless", "--norestore", "--nologo",
                             "--accept=pipe,name=testament_lo;urp;", "-env:UserInstallation=file:///" + os.path.join(OUT, "lo-profile").replace(os.sep, "/").replace(" ", "%20")])
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
    for _ in range(120):
        try:
            ctx = resolver.resolve("uno:pipe,name=testament_lo;urp;StarOffice.ComponentContext")
            return proc, ctx
        except Exception:
            time.sleep(0.5)
    raise RuntimeError("could not connect to soffice")


def main():
    os.makedirs(OUT, exist_ok=True)
    proc, ctx = connect()
    smgr = ctx.ServiceManager
    desktop = smgr.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
    try:
        # 1. create workbook with a VBA module and save as .xlsm
        doc = desktop.loadComponentFromURL("private:factory/scalc", "_blank", 0, (prop("Hidden", True),))
        libs = doc.BasicLibraries
        if not libs.hasByName("Standard"):
            libs.createLibrary("Standard")
        std = libs.getByName("Standard")
        if std.hasByName("Pricing"):
            std.removeByName("Pricing")
        std.insertByName("Pricing", VBA)
        sh = doc.Sheets.getByIndex(0)
        for col, h in enumerate(["qty", "unitPrice", "tier", "region", "total"]):
            sh.getCellByPosition(col, 0).String = h
        doc.storeToURL(uno.systemPathToFileUrl(XLSM), (prop("FilterName", "Calc MS Excel 2007 VBA XML"),))
        doc.close(True)
        print("saved", XLSM, os.path.getsize(XLSM), "bytes")

        # 2. reload the .xlsm (as a user upload would be) and run the macro on many inputs
        doc = desktop.loadComponentFromURL(uno.systemPathToFileUrl(XLSM), "_blank", 0,
                                           (prop("Hidden", True), prop("MacroExecutionMode", 4)))
        # LibreOffice cannot write vbaProject.bin, and we should not rely on its VBA import anyway:
        # the runner injects the VBA source (extracted by olevba) into the loaded workbook.
        libs = doc.BasicLibraries
        if not libs.hasByName("Standard"):
            libs.createLibrary("Standard")
        std = libs.getByName("Standard")
        if not std.hasByName("Pricing"):
            std.insertByName("Pricing", VBA)
        sp = doc.getScriptProvider()
        fn = sp.getScript("vnd.sun.star.script:Standard.Pricing.OrderTotal?language=Basic&location=document")
        rnd = random.Random(42)
        n = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
        t0 = time.time()
        rows = []
        for _ in range(n):
            args = (rnd.randint(1, 500), round(rnd.uniform(0.5, 999), 2), rnd.choice("ABCD"), rnd.choice(["EU", "US", "IN"]))
            res, _, _ = fn.invoke(args, (), ())
            rows.append((*args, res))
        dt = time.time() - t0
        print(f"ran {n} invocations in {dt:.2f}s ({n / dt:.0f}/s)")
        for r in rows[:5]:
            print("  ", r)
        # sanity: independent Python reimplementation must agree
        def py(q, p, t, r):
            d = {"A": .05, "B": .10, "C": .12}.get(t, 0)
            if q >= 100: d += .05
            d = min(d, .15)
            tax = {"EU": .2, "US": .07}.get(r, 0)
            return round(q * p * (1 - d) * (1 + tax), 2)
        mism = [r for r in rows if abs(py(*r[:4]) - r[4]) > 0.005]
        print("python reimplementation mismatches:", len(mism), mism[:3])
        doc.close(True)
    finally:
        try:
            desktop.terminate()
        except Exception:
            pass
        proc.wait(timeout=20)


if __name__ == "__main__":
    main()
