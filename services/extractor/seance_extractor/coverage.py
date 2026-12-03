"""Coverage scan: which procedures can be ported and proven, and why not.

A procedure is flagged when its own code does something the oracle cannot
replay safely (UI, events, files, network, COM, shell), or when it calls a
flagged procedure. Flagged procedures are excluded from contracts.
"""
from __future__ import annotations

import re

from .source import Procedure, body_lines, logical_lines

# (reason, pattern) pairs, matched against code with comments and string literals removed.
RULES: list[tuple[str, re.Pattern[str]]] = [
    ("file I/O (Open ... For)", re.compile(r"\bOpen\b.+\bFor\s+(Input|Output|Append|Binary|Random)\b", re.I)),
    ("file I/O (Kill/MkDir/RmDir/FileCopy/Name)", re.compile(r"(^|:)\s*(Kill|MkDir|RmDir|ChDir|FileCopy)\b|\bName\b.+\bAs\b\s*\"", re.I)),
    ("file I/O (Dir)", re.compile(r"\bDir\$?\s*\(", re.I)),
    ("file I/O (FileSystemObject)", re.compile(r"FileSystemObject|Scripting\.", re.I)),
    ("file I/O (Workbooks.Open/SaveAs)", re.compile(r"\bWorkbooks\.(Open|Add)\b|\.SaveAs\b|\.SaveCopyAs\b|\bGetOpenFilename\b|\bGetSaveAsFilename\b", re.I)),
    ("network/COM (CreateObject/GetObject)", re.compile(r"\b(CreateObject|GetObject)\s*\(", re.I)),
    ("network (HTTP/XML request)", re.compile(r"MSXML2|WinHttp|XMLHTTP|ServerXMLHTTP|\bQueryTables\.Add\b", re.I)),
    ("Shell/SendKeys", re.compile(r"(^|[\s:=(])(Shell|SendKeys)\b", re.I)),
    ("UserForm", re.compile(r"\.Show\b|\bUnload\b|\bLoad\s+[A-Za-z_]\w*\s*$", re.I)),
    ("ActiveX control", re.compile(r"\bOLEObjects\b|\.Object\.", re.I)),
    ("user prompt (MsgBox/InputBox)", re.compile(r"(^|[\s:=(])(MsgBox|InputBox)\b|Application\.InputBox", re.I)),
    ("Application.Run/OnTime", re.compile(r"Application\.(Run|OnTime|OnKey)\b", re.I)),
]

_EVENT_NAMES = re.compile(r"^(Workbook|Worksheet|Chart|App)_[A-Za-z]+$|^Auto_(Open|Close)$|^Class_(Initialize|Terminate)$", re.I)
_CONTROL_EVENT = re.compile(r"^[A-Za-z]\w*_(Click|Change|Initialize|Activate|Deactivate|QueryClose|Terminate|KeyPress|KeyDown|KeyUp|DblClick|AfterUpdate|BeforeUpdate|Enter|Exit)$", re.I)
_DECLARE = re.compile(r"\bDeclare\s+(?:PtrSafe\s+)?(?:Sub|Function)\s+([A-Za-z_]\w*)", re.I)


def declared_api(source: str) -> set[str]:
    return {m.group(1) for _, code in logical_lines(source) for m in [_DECLARE.search(code)] if m}


def scan(modules: list[dict], procedures: list[Procedure]) -> list[Procedure]:
    """Set `flags` on each procedure in place and return the list.

    `modules` are extraction dicts with at least name, type and source.
    """
    by_module = {m["name"]: m for m in modules}
    api_names: set[str] = set()
    for m in modules:
        api_names |= declared_api(m["source"])

    for p in procedures:
        mod = by_module.get(p.module, {})
        mtype = (mod.get("type") or "standard").lower()
        reasons: list[str] = list(p.flags)
        if mtype == "form":
            reasons.append("UserForm code module")
        if mtype in ("document", "class", "form") and (_EVENT_NAMES.match(p.name) or _CONTROL_EVENT.match(p.name)):
            reasons.append(f"event handler ({p.name})")
        elif _EVENT_NAMES.match(p.name):
            reasons.append(f"event handler ({p.name})")
        if mtype == "class" and not reasons:
            reasons.append("class module (object state; port as a class later)")
        for line_no, code in body_lines(mod.get("source", ""), p):
            for reason, pattern in RULES:
                if pattern.search(code) and reason not in reasons:
                    reasons.append(f"{reason}")
            for api in api_names:
                if re.search(rf"\b{re.escape(api)}\b", code) and line_no != p.start_line:
                    r = f"Win32 API call ({api})"
                    if r not in reasons:
                        reasons.append(r)
        p.flags = reasons

    # Propagate: calling a flagged procedure makes the caller unprovable too.
    names = {p.name.lower(): p for p in procedures}
    changed = True
    while changed:
        changed = False
        for p in procedures:
            mod = by_module.get(p.module, {})
            for _, code in body_lines(mod.get("source", ""), p)[1:]:
                for word in set(re.findall(r"[A-Za-z_]\w*", code)):
                    callee = names.get(word.lower())
                    if callee is None or callee is p or callee.portable:
                        continue
                    reason = f"calls flagged procedure {callee.name}"
                    if reason not in p.flags:
                        p.flags.append(reason)
                        changed = True
    return procedures


def summary(procedures: list[Procedure]) -> dict:
    portable = [p for p in procedures if p.portable]
    return {
        "procedures": len(procedures),
        "portable": len(portable),
        "flagged": len(procedures) - len(portable),
        "portableNames": [f"{p.module}.{p.name}" for p in portable],
        "flaggedNames": {f"{p.module}.{p.name}": p.flags for p in procedures if not p.portable},
    }
