"""Oracle runner: execute the original VBA in headless LibreOffice and record golden traces.

Must run under a Python that can `import uno` (LibreOffice's bundled Python on
Windows, python3-uno in the container).

Job (dict):
  modules:  [{name, source}]            VBA source as extracted (Attribute lines kept)
  entry:    {module, procedure, kind}   kind = "function" | "sub"
  inputs:   [[v1, v2, ...], ...]        one tuple per call
  cells:    {sheet?, inputs: ["A2", ...], outputs: ["E2", ...]}   required for kind = "sub"
  workbook: optional path to the uploaded .xlsm (sub-style macros read its sheets)
  timeoutSec: wall-clock cap for the whole batch (default 60)

Result: {traces: [{inputs, outputs} | {inputs, error}], timedOut, lastInput, elapsedMs, callsPerSec}
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import uuid

import uno
from com.sun.star.beans import PropertyValue

DEFAULT_SOFFICE = os.environ.get(
    "SOFFICE",
    r"C:\Program Files\LibreOffice\program\soffice.exe" if sys.platform == "win32" else "/usr/bin/soffice",
)
MEMORY_BYTES = int(os.environ.get("SEANCE_RUNNER_MEMORY", str(2 * 1024 ** 3)))


class RunnerError(RuntimeError):
    pass


class _VbaRuntime(Exception):
    pass


def _prop(name, value):
    p = PropertyValue()
    p.Name, p.Value = name, value
    return p


def basic_source(vba: str) -> str:
    """VBA module text -> LibreOffice Basic module in VBA mode, keeping line numbers.

    Attribute lines become comments (same count of lines), and `Option VBASupport 1`
    goes on the first line, replacing a comment slot rather than shifting the code.
    """
    lines = vba.replace("\r\n", "\n").split("\n")
    out = ["' " + l if re.match(r"^\s*Attribute\s+VB_", l, re.I) else l for l in lines]
    out = [l for l in out]
    has_support = any(re.match(r"^\s*Option\s+VBASupport\b", l, re.I) for l in out)
    if not has_support:
        if out and out[0].startswith("' "):
            out[0] = "Option VBASupport 1 " + out[0]
        else:
            out.insert(0, "Option VBASupport 1")  # shifts lines by one; only for sources without Attribute header
    return "\n".join(out)


def _to_uno(v):
    if isinstance(v, bool):
        return v
    if isinstance(v, int):
        return float(v) if abs(v) > 2 ** 31 - 1 else v
    return v


def _from_uno(v):
    if hasattr(v, "Year") and hasattr(v, "Month"):  # com.sun.star.util.DateTime/Date
        return f"{v.Year:04d}-{v.Month:02d}-{v.Day:02d}"
    if isinstance(v, (int, float, str, bool)) or v is None:
        return v
    return str(v)


def _error_text(exc: Exception) -> str:
    if isinstance(exc, _VbaRuntime):
        return str(exc)
    msg = getattr(exc, "Message", None) or str(exc)
    msg = " ".join(msg.split())
    return msg[:300] or type(exc).__name__


class Runner:
    """One soffice process, reused across batches. Not thread-safe."""

    def __init__(self, soffice: str = DEFAULT_SOFFICE, workdir: str | None = None):
        self.soffice = soffice
        self.workdir = workdir or tempfile.mkdtemp(prefix="seance-runner-", dir="/tmp" if os.path.isdir("/tmp") else None)
        self.pipe = "seance_" + uuid.uuid4().hex[:12]
        self.proc: subprocess.Popen | None = None
        self.desktop = None
        self.startup_ms: float | None = None

    # ---------- process lifecycle ----------
    def start(self) -> float:
        if self.proc and self.proc.poll() is None and self.desktop is not None:
            return 0.0
        t0 = time.time()
        profile = os.path.join(self.workdir, "profile")
        url = uno.systemPathToFileUrl(profile)
        args = [self.soffice, "--headless", "--invisible", "--norestore", "--nologo", "--nodefault",
                "--nolockcheck", f"--accept=pipe,name={self.pipe};urp;", f"-env:UserInstallation={url}"]
        kwargs = {}
        if sys.platform != "win32":
            def limit():  # pragma: no cover - Linux only
                import resource
                resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
                os.setsid()
            kwargs["preexec_fn"] = limit
        env = dict(os.environ, HOME=self.workdir)
        self.proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, **kwargs)
        local = uno.getComponentContext()
        resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
        ctx = None
        for _ in range(240):
            if self.proc.poll() is not None:
                raise RunnerError(f"soffice exited during start (code {self.proc.returncode})")
            try:
                ctx = resolver.resolve(f"uno:pipe,name={self.pipe};urp;StarOffice.ComponentContext")
                break
            except Exception:
                time.sleep(0.25)
        if ctx is None:
            self.kill()
            raise RunnerError("could not connect to soffice")
        self.ctx = ctx
        self.desktop = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
        self._harden()
        self.startup_ms = (time.time() - t0) * 1000
        return self.startup_ms

    def _harden(self):
        """Never import or run the workbook's own VBA: we inject the extracted source ourselves."""
        smgr = self.ctx.ServiceManager
        cp = smgr.createInstanceWithContext("com.sun.star.configuration.ConfigurationProvider", self.ctx)
        for node, values in [
            ("/org.openoffice.Office.Calc/Filter/Import/VBA", {"Load": False, "Executable": False, "Save": False}),
        ]:
            try:
                upd = cp.createInstanceWithArguments(
                    "com.sun.star.configuration.ConfigurationUpdateAccess", (_prop("nodepath", node),))
                for k, v in values.items():
                    upd.setPropertyValue(k, v)
                upd.commitChanges()
            except Exception:
                pass

    def kill(self):
        self.desktop = None
        if self.proc and self.proc.poll() is None:
            try:
                if sys.platform != "win32":
                    import signal
                    os.killpg(self.proc.pid, signal.SIGKILL)
                else:
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.proc.pid)],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception:
                self.proc.kill()
            try:
                self.proc.wait(timeout=10)
            except Exception:
                pass
        self.proc = None

    def stop(self):
        try:
            if self.desktop is not None:
                self.desktop.terminate()
        except Exception:
            pass
        if self.proc:
            try:
                self.proc.wait(timeout=15)
            except Exception:
                pass
        self.kill()

    # ---------- batches ----------
    def _open(self, workbook: str | None):
        props = (_prop("Hidden", True), _prop("MacroExecutionMode", 4), _prop("ReadOnly", False))
        url = uno.systemPathToFileUrl(os.path.abspath(workbook)) if workbook else "private:factory/scalc"
        return self.desktop.loadComponentFromURL(url, "_blank", 0, props)

    @staticmethod
    def harness_source(procedure: str, kind: str, arity: int) -> str:
        """A wrapper that turns any runtime error (raised anywhere down the call stack) into a value.

        Headless LibreOffice otherwise swallows unhandled Basic errors and returns the
        function's default value (1/0 -> 0), which would hide real VBA errors from the proof.
        Arguments are passed in parentheses so typed ByRef parameters receive a coerced copy.
        """
        params = ", ".join(f"a{i}" for i in range(arity))
        args = ", ".join(f"(a{i})" for i in range(arity))
        call = f"SeanceCall = Array(0, {procedure}({args}))" if kind == "function" else \
            f"{procedure}{' ' + args if arity else ''}\n    SeanceCall = Array(0, Empty)"
        return (
            "Option VBASupport 1\n"
            f"Function SeanceCall({params}) As Variant\n"
            "    On Error GoTo Failed\n"
            f"    {call}\n"
            "    Exit Function\n"
            "Failed:\n"
            "    SeanceCall = Array(Err.Number, Err.Description)\n"
            "End Function\n"
        )

    @staticmethod
    def _inject(doc, modules: list[dict]):
        libs = doc.BasicLibraries
        if not libs.hasByName("Standard"):
            libs.createLibrary("Standard")
        std = libs.getByName("Standard")
        for m in modules:
            name = re.sub(r"\W", "_", m["name"])
            if std.hasByName(name):
                std.removeByName(name)
            std.insertByName(name, basic_source(m["source"]))

    def run(self, job: dict) -> dict:
        entry = job["entry"]
        kind = entry.get("kind", "function")
        inputs = job["inputs"]
        cap = float(job.get("timeoutSec", 60))
        if kind == "sub" and not job.get("cells"):
            raise RunnerError("sub-style entry needs a cells map (inputs and outputs)")

        self.start()
        t0 = time.time()
        state = {"index": -1, "timedOut": False}
        done = threading.Event()

        def watchdog():
            if not done.wait(cap):
                state["timedOut"] = True
                self.kill()

        threading.Thread(target=watchdog, daemon=True).start()
        traces: list[dict] = []
        doc = None
        try:
            doc = self._open(job.get("workbook"))
            self._inject(doc, job["modules"])
            arity = len(inputs[0]) if (kind == "function" and inputs) else 0
            self._inject(doc, [{"name": "SeanceHarness", "source": self.harness_source(entry["procedure"], kind, arity)}])
            script = doc.getScriptProvider().getScript(
                "vnd.sun.star.script:Standard.SeanceHarness.SeanceCall?language=Basic&location=document")

            def call(args):
                res, _, _ = script.invoke(args, (), ())
                code, value = res[0], res[1]
                if code:
                    raise _VbaRuntime(f"VBA error {int(code)}: {value}")
                return value
            if kind == "function":
                for i, tup in enumerate(inputs):
                    state["index"] = i
                    try:
                        res = call(tuple(_to_uno(v) for v in tup))
                        traces.append({"inputs": tup, "outputs": [_from_uno(res)]})
                    except Exception as e:
                        if state["timedOut"]:
                            break
                        traces.append({"inputs": tup, "error": _error_text(e)})
            else:
                cells = job["cells"]
                sheets = doc.Sheets
                sheet = sheets.getByName(cells["sheet"]) if cells.get("sheet") else sheets.getByIndex(0)
                in_cells = [sheet.getCellRangeByName(a) for a in cells["inputs"]]
                out_cells = [sheet.getCellRangeByName(a) for a in cells["outputs"]]
                for i, tup in enumerate(inputs):
                    state["index"] = i
                    try:
                        for c, v in zip(in_cells, tup):
                            if isinstance(v, str):
                                c.setString(v)
                            elif v is None:
                                c.setString("")
                            else:
                                c.setValue(float(v))
                        call(())
                        outs = []
                        for c in out_cells:
                            t = c.getType().value
                            outs.append(c.getString() if t == "TEXT" else (None if t == "EMPTY" else c.getValue()))
                        traces.append({"inputs": tup, "outputs": outs})
                    except Exception as e:
                        if state["timedOut"]:
                            break
                        traces.append({"inputs": tup, "error": _error_text(e)})
        except Exception as e:
            if not state["timedOut"]:
                raise RunnerError(f"batch failed before completion: {_error_text(e)}") from e
        finally:
            done.set()
            if doc is not None and not state["timedOut"]:
                try:
                    doc.close(True)
                except Exception:
                    pass

        elapsed = (time.time() - t0) * 1000
        result = {
            "traces": traces,
            "timedOut": state["timedOut"],
            "elapsedMs": round(elapsed, 1),
            "callsPerSec": round(len(traces) / (elapsed / 1000), 1) if elapsed > 0 else None,
        }
        if state["timedOut"]:
            idx = max(state["index"], 0)
            result["lastInput"] = inputs[idx] if inputs else None
            result["message"] = f"Stopped after {cap:g} s at input #{idx + 1} of {len(inputs)}; the macro may loop forever on it."
        return result
