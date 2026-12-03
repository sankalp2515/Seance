import json
import os
import random
from pathlib import Path

import pytest

from seance_extractor import UploadError, check_upload, extract
from seance_extractor.source import logical_lines, parse_procedures, strip_code

HERE = Path(__file__).parent
ROOT = HERE.parents[2]
PRICING = ROOT / "samples" / "order-pricing" / "Pricing.bas"
MIXED = HERE / "fixtures" / "Mixed.bas"


# ---------- R1 upload ----------

@pytest.mark.parametrize("name,size,code", [
    ("book.xlsb", 10, "xlsb"),
    ("book.xlsx", 10, "no-vba"),
    ("book.csv", 10, "type"),
    ("book.xlsm", 21 * 1024 * 1024, "size"),
    ("book.xlsm", 0, "empty"),
])
def test_upload_rejections_name_the_problem(name, size, code):
    with pytest.raises(UploadError) as e:
        check_upload(name, size)
    assert e.value.code == code
    assert "xlsm" in str(e.value).lower() or code in ("size", "empty")


def test_upload_accepts_allowed_types_and_checks_magic_bytes():
    assert check_upload("A.XLSM", 100, b"PK\x03\x04rest") == ".xlsm"
    assert check_upload("a.xls", 100, b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") == ".xls"
    assert check_upload("a.bas", 100, b'Attribute VB_Name = "X"') == ".bas"
    with pytest.raises(UploadError):
        check_upload("fake.xlsm", 100, b"MZ\x90\x00")
    with pytest.raises(UploadError):
        check_upload("fake.bas", 100, b"PK\x03\x04")


def test_xlsm_without_vba_says_so(tmp_path):
    from openpyxl import Workbook
    p = tmp_path / "novba.xlsm"
    Workbook().save(p)
    with pytest.raises(UploadError) as e:
        extract(str(p))
    assert e.value.code == "no-vba"
    assert "Macro-Enabled" in str(e.value)


# ---------- R2 extraction ----------

def test_pricing_module_and_procedures():
    doc = extract(str(PRICING))
    assert doc["schema"] == "seance.extraction/v1"
    [mod] = doc["modules"]
    assert mod["name"] == "Pricing" and mod["lines"] == 29
    procs = {p["name"]: p for p in doc["procedures"]}
    ot = procs["OrderTotal"]
    assert ot["kind"] == "function" and ot["returns"] == "Double"
    assert [(a["name"], a["type"]) for a in ot["params"]] == [
        ("qty", "Long"), ("unitPrice", "Double"), ("tier", "String"), ("region", "String")]
    # Citation lines match the contract's (REQ-1 cites Pricing:8, inside 6-23).
    assert ot["citation"] == "Pricing:6-23"
    assert ot["portable"] is True
    assert procs["RecalcSheet"]["kind"] == "sub"
    assert json.loads(json.dumps(doc)) == doc  # JSON-safe


def test_params_continuations_suffixes_optional_defaults():
    src = MIXED.read_text()
    procs = {p.name: p for p in parse_procedures("Mixed", src)}
    c = procs["Commission"]
    assert c.params[0].by_val and c.params[0].type == "Double"
    assert c.params[1].optional and c.params[1].default == "0.05"
    b = procs["Bonus"]
    assert [(p.name, p.type) for p in b.params] == [("sales", "Double"), ("months", "Integer"), ("tier", "String")]
    assert b.returns == "Currency"
    assert b.start_line == 15 and b.end_line == 18
    assert [p.type for p in procs["Untyped"].params] == ["Variant", "Variant"]
    assert "GetTickCount" not in procs  # Declare is not a procedure


def test_strip_code_removes_comments_and_strings():
    assert strip_code('x = "it\'s ""Kill"" time" \' Kill it') == 'x = ""'
    assert strip_code("Rem Kill everything") == ""
    assert logical_lines("a = 1 + _\n    2\nb = 3") == [(1, "a = 1 +      2"), (3, "b = 3")]


# ---------- R3 coverage ----------

def test_coverage_flags_each_category_with_reasons():
    doc = extract(str(MIXED))
    flags = {p["name"]: p["flags"] for p in doc["procedures"]}
    assert flags["Commission"] == []  # strings/comments mentioning Kill/Shell don't count
    assert flags["Bonus"] == []
    assert any("file I/O" in r for r in flags["ExportReport"])
    assert flags["RunAll"] == ["calls flagged procedure ExportReport"]
    assert any("CreateObject" in r for r in flags["Fetch"])
    assert any("Win32 API" in r for r in flags["Timer"])
    assert any("event handler" in r for r in flags["Workbook_Open"])
    assert any("UserForm" in r for r in flags["Workbook_Open"])
    assert any("InputBox" in r for r in flags["Ask"])
    assert any("Shell" in r for r in flags["Launch"])
    cov = doc["coverage"]
    assert cov["portable"] == 3 and cov["flagged"] == cov["procedures"] - 3
    assert set(cov["portableNames"]) == {"Mixed.Commission", "Mixed.Bonus", "Mixed.Untyped"}


def test_flagged_propagates_transitively():
    src = "Sub A()\n  B\nEnd Sub\nSub B()\n  C\nEnd Sub\nSub C()\n  Kill \"x\"\nEnd Sub\n"
    from seance_extractor import coverage
    procs = parse_procedures("M", src)
    coverage.scan([{"name": "M", "type": "standard", "source": src}], procs)
    assert {p.name: p.portable for p in procs} == {"A": False, "B": False, "C": False}


def test_property_random_modules_never_crash_and_spans_nest():
    """Property: for random well-formed modules, every generated procedure is found with exact spans."""
    rng = random.Random(20261204)
    kinds = [("Sub", "End Sub"), ("Function", "End Function"), ("Property Get", "End Property")]
    for _ in range(200):
        lines, expected = ['Attribute VB_Name = "R"'], []
        for i in range(rng.randint(1, 8)):
            k, end = rng.choice(kinds)
            name = f"P{i}"
            start = len(lines) + 1
            lines.append(f"{rng.choice(['', 'Public ', 'Private '])}{k} {name}(a As Long, Optional b = 2)")
            for _ in range(rng.randint(0, 5)):
                lines.append(rng.choice(["  x = 1 ' End Sub", '  s = "End Function"', "  If a Then b = 1", ""]))
            lines.append(end)
            expected.append((name, start, len(lines)))
            lines.append("")
        got = [(p.name, p.start_line, p.end_line) for p in parse_procedures("R", "\n".join(lines))]
        assert got == expected


# ---------- workbook structure ----------

def test_workbook_structure_names_validation_and_sample_cap(tmp_path):
    from openpyxl import Workbook
    from openpyxl.workbook.defined_name import DefinedName
    from openpyxl.worksheet.datavalidation import DataValidation
    from seance_extractor.workbook import read_structure

    wb = Workbook()
    ws = wb.active
    ws.title = "Orders"
    for r in range(1, 81):
        ws.append([r, r * 1.5, "A"])
    dv = DataValidation(type="list", formula1='"A,B,C,D"')
    ws.add_data_validation(dv)
    dv.add("C2:C80")
    wb.defined_names["TaxRate"] = DefinedName("TaxRate", attr_text="Orders!$B$1")
    p = tmp_path / "s.xlsx"
    wb.save(p)

    s = read_structure(str(p))
    [sheet] = s["sheets"]
    assert sheet["name"] == "Orders" and sheet["usedRange"] == "A1:C80"
    assert len(sheet["sample"]) == 50 and sheet["sampleTruncated"]
    assert sheet["dataValidations"][0]["formula1"] == '"A,B,C,D"'
    assert sheet["dataValidations"][0]["range"] == "C2:C80"
    assert {"name": "TaxRate", "refersTo": "Orders!$B$1", "scope": "workbook"} in s["namedRanges"]


def test_cli_writes_json(tmp_path):
    from seance_extractor.__main__ import main
    out = tmp_path / "x.json"
    assert main([str(PRICING), "--out", str(out)]) == 0
    assert json.loads(out.read_text())["coverage"]["portable"] == 2
