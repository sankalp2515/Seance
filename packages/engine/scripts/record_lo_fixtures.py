"""Record golden fixtures from LibreOffice's VBA mode for the engine tests.

Run with LibreOffice's bundled Python (from the repo root):
  "C:/Program Files/LibreOffice/program/python.exe" packages/engine/scripts/record_lo_fixtures.py

Writes test/fixtures/vba-helpers.lo.json and test/fixtures/order-pricing.traces.json.
Reads test/fixtures/order-pricing.inputs.json (made by `pnpm --filter @testament/engine gen:inputs`).
Uses the same mechanics as spikes/lo_vba_spike.py: named pipe, private profile, injected module.
"""
import json
import os
import random
import subprocess
import sys
import time

import uno
from com.sun.star.beans import PropertyValue

SOFFICE = os.environ.get("SOFFICE", r"C:\Program Files\LibreOffice\program\soffice.exe")
HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, "..", "test", "fixtures")
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
PROFILE = os.path.join(REPO, "spikes", "out", "lo-profile-fixtures")
PIPE = "testament_fixtures"

HELPERS = """Option VBASupport 1
Option Explicit

Function TRound(x As Double, n As Integer) As Variant
    On Error GoTo E
    TRound = Round(x, n)
    Exit Function
E:  TRound = "ERR:" & Err.Number
End Function

Function TInt(x As Double) As Variant
    TInt = Int(x)
End Function

Function TFix(x As Double) As Variant
    TFix = Fix(x)
End Function

Function TMod(a As Double, b As Double) As Variant
    On Error GoTo E
    TMod = a Mod b
    Exit Function
E:  TMod = "ERR:" & Err.Number
End Function

Function TIntDiv(a As Double, b As Double) As Variant
    On Error GoTo E
    TIntDiv = a \\ b
    Exit Function
E:  TIntDiv = "ERR:" & Err.Number
End Function

Function TCLng(x As Double) As Variant
    On Error GoTo E
    TCLng = CLng(x)
    Exit Function
E:  TCLng = "ERR:" & Err.Number
End Function

Function TCCur(x As Double) As Variant
    On Error GoTo E
    TCCur = CDbl(CCur(x))
    Exit Function
E:  TCCur = "ERR:" & Err.Number
End Function

Function TCDblS(s As String) As Variant
    On Error GoTo E
    TCDblS = CDbl(s)
    Exit Function
E:  TCDblS = "ERR:" & Err.Number
End Function
"""


def prop(name, value):
    p = PropertyValue()
    p.Name, p.Value = name, value
    return p


def connect():
    url = "file:///" + PROFILE.replace(os.sep, "/").replace(" ", "%20")
    proc = subprocess.Popen([SOFFICE, "--headless", "--norestore", "--nologo",
                             f"--accept=pipe,name={PIPE};urp;", f"-env:UserInstallation={url}"])
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
    for _ in range(120):
        try:
            return proc, resolver.resolve(f"uno:pipe,name={PIPE};urp;StarOffice.ComponentContext")
        except Exception:
            time.sleep(0.5)
    proc.kill()
    raise RuntimeError("could not connect to soffice")


def module_doc(desktop, name, source):
    doc = desktop.loadComponentFromURL("private:factory/scalc", "_blank", 0, (prop("Hidden", True),))
    libs = doc.BasicLibraries
    if not libs.hasByName("Standard"):
        libs.createLibrary("Standard")
    libs.getByName("Standard").insertByName(name, source)
    return doc


def caller(doc, module):
    sp = doc.getScriptProvider()
    cache = {}

    def call(fn, *args):
        if fn not in cache:
            cache[fn] = sp.getScript(f"vnd.sun.star.script:Standard.{module}.{fn}?language=Basic&location=document")
        try:
            res, _, _ = cache[fn].invoke(args, (), ())
            return res
        except Exception as e:  # Basic runtime error not caught by On Error
            return "ERR:" + type(e).__name__
    return call


def helper_cases():
    rnd = random.Random(7)
    ties = [0.5, 1.5, 2.5, 3.5, -0.5, -1.5, -2.5, 0.125, 0.375, 0.625, 2.675, 1.005, 0.285, 1.115,
            12.345, -12.345, 2.345, 8.345, 0.045, 1234.5675, 99.995, 0.0]
    xs = ties + [round(rnd.uniform(-1000, 1000), rnd.choice([1, 2, 3, 4])) for _ in range(300)]
    ints = [x for x in xs] + [2147483647.4, 2147483647.6, -2147483648.4, -2147483648.6, 1e10]
    pairs = [(a, b) for a in [7, -7, 7.5, -7.5, 8.5, 6.5, 2.5, 3.5, 0, 10.4, -10.6] for b in [2, -2, 3, 2.5, 1.5, 0, 0.4, 4]]
    pairs += [(round(rnd.uniform(-500, 500), 2), round(rnd.uniform(-20, 20), 2)) for _ in range(200)]
    strs = ["12", " 12 ", "-3.5", "1e3", "1E-2", "&H10", "&HFFFF", "", "abc", "12abc", ".5", "5.", "+7"]
    return xs, ints, pairs, strs


def main():
    os.makedirs(os.path.dirname(PROFILE), exist_ok=True)
    with open(os.path.join(FIX, "order-pricing.inputs.json"), encoding="utf8") as f:
        batch = json.load(f)
    with open(os.path.join(REPO, "samples", "order-pricing", "Pricing.bas"), encoding="utf8") as f:
        pricing = "\n".join(l for l in f.read().splitlines() if not l.startswith("Attribute "))

    proc, ctx = connect()
    desktop = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
    try:
        doc = module_doc(desktop, "Helpers", HELPERS)
        call = caller(doc, "Helpers")
        xs, ints, pairs, strs = helper_cases()
        t0 = time.time()
        out = {
            "source": "LibreOffice VBA mode (Option VBASupport 1)",
            "round": [[x, n, call("TRound", x, n)] for x in xs for n in (0, 1, 2, 3)],
            "int": [[x, call("TInt", x)] for x in xs],
            "fix": [[x, call("TFix", x)] for x in xs],
            "clng": [[x, call("TCLng", x)] for x in ints],
            "ccur": [[x, call("TCCur", x)] for x in xs + [0.00005, 0.00015, 0.00025, -0.00025, 1.23455]],
            "mod": [[a, b, call("TMod", a, b)] for a, b in pairs],
            "intdiv": [[a, b, call("TIntDiv", a, b)] for a, b in pairs],
            "cdbl_str": [[s, call("TCDblS", s)] for s in strs],
        }
        doc.close(True)
        print(f"helpers: {sum(len(v) for v in out.values() if isinstance(v, list))} calls in {time.time() - t0:.2f}s")
        with open(os.path.join(FIX, "vba-helpers.lo.json"), "w", encoding="utf8") as f:
            json.dump(out, f, indent=0)

        doc = module_doc(desktop, "Pricing", pricing)
        call = caller(doc, "Pricing")
        t0 = time.time()
        traces = []
        for inp in batch["inputs"]:
            res = call("OrderTotal", *inp)
            traces.append({"inputs": inp, "error": res} if isinstance(res, str) and res.startswith("ERR:")
                          else {"inputs": inp, "outputs": [res]})
        doc.close(True)
        dt = time.time() - t0
        print(f"OrderTotal: {len(traces)} traces in {dt:.2f}s ({len(traces) / dt:.0f}/s)")
        with open(os.path.join(FIX, "order-pricing.traces.json"), "w", encoding="utf8") as f:
            json.dump({"contractId": batch["contractId"], "seed": batch["seed"], "recordedWith": out["source"],
                       "traces": traces}, f)
    finally:
        try:
            desktop.terminate()
        except Exception:
            pass
        try:
            proc.wait(timeout=20)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    main()
