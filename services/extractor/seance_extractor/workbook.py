"""Workbook structure (ingest R2.2) via openpyxl.

openpyxl reads .xlsm/.xlsx only. Legacy .xls structure is reported as
unavailable rather than guessed.
"""
from __future__ import annotations

import datetime as _dt
from typing import Any

MAX_SAMPLE_ROWS = 50
MAX_SAMPLE_COLS = 30


def _cell_value(v: Any) -> Any:
    if isinstance(v, (_dt.datetime, _dt.date, _dt.time)):
        return v.isoformat()
    if isinstance(v, (int, float, str, bool)) or v is None:
        return v
    return str(v)


def _defined_names(wb) -> list[dict]:
    out = []
    dn = wb.defined_names
    items = dn.items() if hasattr(dn, "items") else [(d.name, d) for d in getattr(dn, "definedName", [])]
    for name, d in items:
        out.append({"name": name, "refersTo": d.attr_text, "scope": "workbook"})
    for ws in wb.worksheets:
        local = getattr(ws, "defined_names", None)
        if local and hasattr(local, "items"):
            for name, d in local.items():
                out.append({"name": name, "refersTo": d.attr_text, "scope": ws.title})
    return out


def _validations(ws) -> list[dict]:
    out = []
    for dv in ws.data_validations.dataValidation:
        out.append({
            "range": str(dv.sqref),
            "type": dv.type,
            "operator": dv.operator,
            "formula1": dv.formula1,
            "formula2": dv.formula2,
            "allowBlank": bool(dv.allow_blank),
        })
    return out


def read_structure(path: str) -> dict:
    from openpyxl import load_workbook

    wb = load_workbook(path, data_only=True, keep_vba=False, read_only=False)
    sheets = []
    for ws in wb.worksheets:
        rows = []
        max_row = min(ws.max_row or 0, MAX_SAMPLE_ROWS)
        max_col = min(ws.max_column or 0, MAX_SAMPLE_COLS)
        for row in ws.iter_rows(min_row=1, max_row=max_row, max_col=max_col, values_only=True):
            rows.append([_cell_value(v) for v in row])
        sheets.append({
            "name": ws.title,
            "usedRange": ws.dimensions,
            "maxRow": ws.max_row,
            "maxColumn": ws.max_column,
            "dataValidations": _validations(ws),
            "sample": rows,
            "sampleTruncated": (ws.max_row or 0) > MAX_SAMPLE_ROWS or (ws.max_column or 0) > MAX_SAMPLE_COLS,
        })
    return {"available": True, "sheets": sheets, "namedRanges": _defined_names(wb)}


def unavailable(reason: str) -> dict:
    return {"available": False, "reason": reason, "sheets": [], "namedRanges": []}
