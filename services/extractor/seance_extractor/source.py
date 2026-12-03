"""Turn VBA source into analysable text and a list of procedures.

Line numbers are 1-based and count every line of the module as stored,
including `Attribute` lines, so citations such as `Pricing:8-8` match what
a user sees in an exported .bas file.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field, asdict

_PROC_START = re.compile(
    r"^\s*(?:(?P<scope>Public|Private|Friend)\s+)?(?:Static\s+)?"
    r"(?P<kind>Sub|Function|Property\s+(?:Get|Let|Set))\s+"
    r"(?P<name>[A-Za-z_][A-Za-z0-9_]*)\s*(?P<rest>.*)$",
    re.IGNORECASE,
)
_PROC_END = re.compile(r"^\s*End\s+(Sub|Function|Property)\b", re.IGNORECASE)
_PARAM = re.compile(
    r"^(?P<optional>Optional\s+)?(?:(?P<pass>ByVal|ByRef)\s+)?(?P<paramarray>ParamArray\s+)?"
    r"(?P<name>[A-Za-z_][A-Za-z0-9_]*[%&!#@$]?)(?P<array>\s*\(\s*\))?"
    r"(?:\s+As\s+(?P<type>[A-Za-z_][A-Za-z0-9_.]*))?(?:\s*=\s*(?P<default>.+))?$",
    re.IGNORECASE,
)
_SUFFIX_TYPES = {"%": "Integer", "&": "Long", "!": "Single", "#": "Double", "@": "Currency", "$": "String"}


@dataclass
class Param:
    name: str
    type: str
    optional: bool = False
    by_val: bool = False
    is_array: bool = False
    default: str | None = None


@dataclass
class Procedure:
    module: str
    name: str
    kind: str  # "sub" | "function" | "property-get" | ...
    scope: str  # "public" | "private"
    params: list[Param]
    returns: str | None
    start_line: int
    end_line: int
    flags: list[str] = field(default_factory=list)

    @property
    def portable(self) -> bool:
        return not self.flags

    def to_json(self) -> dict:
        d = asdict(self)
        d["portable"] = self.portable
        d["citation"] = f"{self.module}:{self.start_line}-{self.end_line}"
        return d


def strip_code(line: str) -> str:
    """Remove string literals and comments, keeping the code that runs.

    Literals become "" so that `Kill "x"` still reads as `Kill ""`.
    """
    out = []
    i, n = 0, len(line)
    while i < n:
        c = line[i]
        if c == '"':
            j = i + 1
            while j < n:
                if line[j] == '"':
                    if j + 1 < n and line[j + 1] == '"':
                        j += 2
                        continue
                    break
                j += 1
            out.append('""')
            i = j + 1
            continue
        if c == "'":
            break
        if line[i:i + 4].lower() == "rem " and "".join(out).strip() in ("", ":"):
            break
        out.append(c)
        i += 1
    return "".join(out).rstrip()


def logical_lines(source: str) -> list[tuple[int, str]]:
    """Join `_` continuations. Returns (first physical line number, code) pairs, comments removed."""
    lines = source.splitlines()
    result: list[tuple[int, str]] = []
    buf, start = "", 0
    for idx, raw in enumerate(lines, start=1):
        code = strip_code(raw)
        if not buf:
            start = idx
        if code.endswith(" _") or code == "_":
            buf += code[:-1] + " "
            continue
        result.append((start, buf + code))
        buf = ""
    if buf:
        result.append((start, buf))
    return result


def _split_params(text: str) -> list[str]:
    parts, depth, cur = [], 0, ""
    for ch in text:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append(cur)
            cur = ""
        else:
            cur += ch
    if cur.strip():
        parts.append(cur)
    return [p.strip() for p in parts]


def parse_params(text: str) -> list[Param]:
    params = []
    for part in _split_params(text):
        m = _PARAM.match(part)
        if not m:
            params.append(Param(name=part, type="Variant"))
            continue
        name = m["name"]
        ptype = m["type"]
        if not ptype and name[-1:] in _SUFFIX_TYPES:
            ptype = _SUFFIX_TYPES[name[-1]]
            name = name[:-1]
        params.append(Param(
            name=name,
            type=ptype or "Variant",
            optional=bool(m["optional"]),
            by_val=(m["pass"] or "").lower() == "byval",
            is_array=bool(m["array"]) or bool(m["paramarray"]),
            default=(m["default"] or None) and m["default"].strip(),
        ))
    return params


def _header(rest: str) -> tuple[str, str | None]:
    """Split '(a As Long, b) As Double' into the param text and the return type."""
    rest = rest.strip()
    if not rest.startswith("("):
        return "", None
    depth = 0
    for i, ch in enumerate(rest):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                tail = rest[i + 1:].strip()
                m = re.match(r"As\s+([A-Za-z_][A-Za-z0-9_.]*)", tail, re.IGNORECASE)
                return rest[1:i], m.group(1) if m else None
    return rest[1:], None


def parse_procedures(module: str, source: str) -> list[Procedure]:
    procs: list[Procedure] = []
    current: Procedure | None = None
    for line_no, code in logical_lines(source):
        if current is None:
            m = _PROC_START.match(code)
            if m and not re.match(r"^\s*(Public|Private)?\s*Declare\b", code, re.IGNORECASE):
                kind = re.sub(r"\s+", "-", m["kind"].strip().lower())
                ptext, returns = _header(m["rest"])
                if kind == "function" and returns is None:
                    returns = "Variant"
                current = Procedure(
                    module=module,
                    name=m["name"],
                    kind=kind,
                    scope="private" if (m["scope"] or "").lower() == "private" else "public",
                    params=parse_params(ptext),
                    returns=returns,
                    start_line=line_no,
                    end_line=line_no,
                )
        elif _PROC_END.match(code):
            current.end_line = line_no
            procs.append(current)
            current = None
    if current is not None:  # unterminated: keep it, flag it
        current.end_line = len(source.splitlines())
        current.flags.append("unterminated procedure (no End statement)")
        procs.append(current)
    return procs


def body_lines(source: str, proc: Procedure) -> list[tuple[int, str]]:
    return [(n, c) for n, c in logical_lines(source) if proc.start_line <= n <= proc.end_line]
