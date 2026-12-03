"""Upload checks (ingest R1). Messages are shown to the user as-is."""
from __future__ import annotations

import os

MAX_BYTES = 20 * 1024 * 1024
ALLOWED = (".xlsm", ".xls", ".bas")

EXPORT_HELP = (
    "In Excel, choose File > Save As and pick 'Excel Macro-Enabled Workbook (*.xlsm)'. "
    "Or open the VBA editor (Alt+F11), right-click the module and choose Export File to get a .bas file."
)


class UploadError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


_OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_ZIP = b"PK\x03\x04"


def check_upload(filename: str, size: int, head: bytes = b"") -> str:
    """Return the normalised extension or raise UploadError naming the problem."""
    ext = os.path.splitext(filename)[1].lower()
    if ext == ".xlsb":
        raise UploadError("xlsb", "Binary workbooks (.xlsb) are not supported yet. " + EXPORT_HELP)
    if ext == ".xlsx":
        raise UploadError("no-vba", ".xlsx files cannot contain macros. " + EXPORT_HELP)
    if ext not in ALLOWED:
        raise UploadError("type", f"'{ext or filename}' is not a supported file type. Upload .xlsm, .xls or .bas. " + EXPORT_HELP)
    if size <= 0:
        raise UploadError("empty", "The file is empty.")
    if size > MAX_BYTES:
        raise UploadError("size", f"The file is {size / 1048576:.1f} MB; the limit is 20 MB.")
    if head:
        if ext == ".xlsm" and not head.startswith(_ZIP):
            raise UploadError("type", "This file is named .xlsm but is not an Excel workbook. " + EXPORT_HELP)
        if ext == ".xls" and not head.startswith(_OLE):
            raise UploadError("type", "This file is named .xls but is not an Excel 97-2003 workbook. " + EXPORT_HELP)
        if ext == ".bas" and (head.startswith(_ZIP) or head.startswith(_OLE) or b"\x00" in head[:512]):
            raise UploadError("type", "This .bas file is not VBA source text. " + EXPORT_HELP)
    return ext
