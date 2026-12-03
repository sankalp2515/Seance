"""Extraction entry point: file in, one JSON document out (ingest R2 + R3)."""
from __future__ import annotations

import os
import re

from . import coverage
from .source import parse_procedures
from .upload import EXPORT_HELP, UploadError, check_upload
from .workbook import read_structure, unavailable

_VB_NAME = re.compile(r'^Attribute\s+VB_Name\s*=\s*"([^"]+)"', re.I | re.M)


def _module_type(stream_path: str, vba_filename: str, code: str) -> str:
    """standard | class | document | form, from olevba's stream info and module attributes."""
    ext = os.path.splitext(vba_filename)[1].lower()
    if ext == ".frm":
        return "form"
    if ext == ".cls":
        if re.search(r'Attribute\s+VB_Base\s*=\s*"0\{', code):
            return "form"
        if re.search(r"Attribute\s+VB_PredeclaredId\s*=\s*True", code, re.I) and re.search(r"Attribute\s+VB_Exposed\s*=\s*True", code, re.I):
            return "document"
        return "class"
    return "standard"


def _module_from_bas(filename: str, text: str) -> dict:
    m = _VB_NAME.search(text)
    name = m.group(1) if m else os.path.splitext(os.path.basename(filename))[0]
    mtype = "class" if filename.lower().endswith(".cls") else "standard"
    return {"name": name, "type": mtype, "source": text, "lines": len(text.splitlines())}


def read_modules(path: str, ext: str) -> list[dict]:
    if ext == ".bas":
        with open(path, "rb") as f:
            raw = f.read()
        for enc in ("utf-8-sig", "cp1252", "latin-1"):
            try:
                text = raw.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        return [_module_from_bas(path, text.replace("\r\n", "\n"))]

    from oletools.olevba import VBA_Parser

    parser = VBA_Parser(path)
    try:
        if not parser.detect_vba_macros():
            return []
        modules = []
        seen = set()
        for _f, stream_path, vba_filename, code in parser.extract_macros():
            if code is None:
                continue
            if isinstance(code, bytes):
                code = code.decode("utf-8", errors="replace")
            code = code.replace("\r\n", "\n")
            m = _VB_NAME.search(code)
            name = m.group(1) if m else os.path.splitext(vba_filename)[0]
            if name in seen:
                continue
            seen.add(name)
            mtype = _module_type(stream_path or "", vba_filename or "", code)
            # Document modules (ThisWorkbook, Sheet1) that only hold attributes are noise.
            meaningful = [l for l in code.splitlines() if l.strip() and not l.lstrip().lower().startswith("attribute ")]
            if mtype == "document" and not meaningful:
                continue
            modules.append({"name": name, "type": mtype, "source": code, "lines": len(code.splitlines())})
        return modules
    finally:
        parser.close()


def extract(path: str, filename: str | None = None) -> dict:
    filename = filename or os.path.basename(path)
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        head = f.read(1024)
    ext = check_upload(filename, size, head)

    modules = read_modules(path, ext)
    if not modules:
        raise UploadError("no-vba", "No VBA macros were found in this file. " + EXPORT_HELP)

    procedures = []
    for m in modules:
        procedures.extend(parse_procedures(m["name"], m["source"]))
    coverage.scan(modules, procedures)

    if ext == ".xlsm":
        try:
            structure = read_structure(path)
        except Exception as exc:  # corrupt or unusual workbook: keep the VBA, report why
            structure = unavailable(f"Could not read workbook structure: {type(exc).__name__}")
    elif ext == ".xls":
        structure = unavailable("Sheet structure is not read for .xls files; save as .xlsm to include it.")
    else:
        structure = unavailable("A .bas file has no workbook.")

    return {
        "schema": "seance.extraction/v1",
        "file": {"name": filename, "type": ext.lstrip("."), "bytes": size},
        "modules": modules,
        "procedures": [p.to_json() for p in procedures],
        "coverage": coverage.summary(procedures),
        "workbook": structure,
    }
