"""Runner tests. Run with LibreOffice's Python (needs `uno`):
  services/runner/test.ps1   (or see README for the command)
"""
import json
import os
import time
from pathlib import Path

import pytest

from seance_runner.runner import Runner, basic_source

ROOT = Path(__file__).resolve().parents[3]
PRICING = (ROOT / "samples/order-pricing/Pricing.bas").read_text(encoding="utf-8")
FIX = ROOT / "packages/engine/test/fixtures"


@pytest.fixture(scope="module")
def runner():
    r = Runner()
    r.start()
    yield r
    r.stop()


def test_basic_source_keeps_line_numbers():
    src = 'Attribute VB_Name = "M"\nFunction F()\n  F = 1\nEnd Function'
    out = basic_source(src)
    assert out.splitlines()[0].startswith("Option VBASupport 1")
    assert len(out.splitlines()) == len(src.splitlines())
    assert out.splitlines()[2] == "  F = 1"


def test_function_batch_matches_recorded_golden_traces(runner):
    """R1.1: same macro, same inputs -> identical outputs to the engine's golden fixtures."""
    inputs = json.loads((FIX / "order-pricing.inputs.json").read_text())["inputs"]
    golden = json.loads((FIX / "order-pricing.traces.json").read_text())["traces"]
    job = {"modules": [{"name": "Pricing", "source": PRICING}],
           "entry": {"module": "Pricing", "procedure": "OrderTotal", "kind": "function"},
           "inputs": inputs}
    res = runner.run(job)
    assert not res["timedOut"]
    assert len(res["traces"]) == len(inputs) == 1000
    assert [t["outputs"] for t in res["traces"]] == [g["outputs"] for g in golden]
    assert res["callsPerSec"] > 100


def test_errors_are_recorded_per_input_and_batch_continues(runner):
    src = 'Attribute VB_Name = "Calc"\nFunction Ratio(a As Double, b As Double) As Double\n    Ratio = a / b\nEnd Function\n'
    job = {"modules": [{"name": "Calc", "source": src}],
           "entry": {"module": "Calc", "procedure": "Ratio", "kind": "function"},
           "inputs": [[6, 3], [1, 0], [9, 3]]}
    res = runner.run(job)
    t = res["traces"]
    assert t[0]["outputs"] == [2] and t[2]["outputs"] == [3]
    assert t[1]["error"].startswith("VBA error 11")


def test_sub_style_reads_and_writes_mapped_cells(runner):
    job = {"modules": [{"name": "Pricing", "source": PRICING}],
           "entry": {"module": "Pricing", "procedure": "RecalcSheet", "kind": "sub"},
           "cells": {"inputs": ["A2", "B2", "C2", "D2"], "outputs": ["E2"]},
           "inputs": [[150, 10.0, "C", "EU"], [1, 0.5, "A", "IN"], [100, 2.5, "B", "US"]]}
    res = runner.run(job)
    assert [t["outputs"] for t in res["traces"]] == [[1530.0], [0.48], [227.38]]


def test_infinite_loop_is_killed_at_the_cap():
    """R2.2/R2.3: the batch stops at the wall-clock cap and names the input it was on."""
    src = ('Attribute VB_Name = "Loop"\nFunction Spin(n As Long) As Long\n'
           '    Do While n > 0\n        n = n + 0\n    Loop\n    Spin = n\nEnd Function\n')
    r = Runner()
    try:
        r.start()
        t0 = time.time()
        res = r.run({"modules": [{"name": "Loop", "source": src}],
                     "entry": {"module": "Loop", "procedure": "Spin", "kind": "function"},
                     "inputs": [[0], [-1], [5], [0]], "timeoutSec": 4})
        took = time.time() - t0
    finally:
        r.stop()
    assert res["timedOut"] is True
    assert res["lastInput"] == [5]
    assert "input #3" in res["message"]
    assert [t["outputs"] for t in res["traces"]] == [[0], [-1]]
    assert took < 15


@pytest.mark.skipif(os.environ.get("SEANCE_SANDBOX") != "1", reason="needs the --network none container")
def test_network_call_fails_inside_sandbox(runner):
    src = ('Attribute VB_Name = "Net"\nFunction Get1() As String\n  Dim h As Object\n'
           '  Set h = CreateObject("MSXML2.XMLHTTP")\n  h.Open "GET", "http://example.com", False\n  h.Send\n'
           '  Get1 = h.responseText\nEnd Function\n')
    res = runner.run({"modules": [{"name": "Net", "source": src}],
                      "entry": {"module": "Net", "procedure": "Get1", "kind": "function"}, "inputs": [[]]})
    assert "error" in res["traces"][0]
