"""Lambda handler for the oracle runner container.

Events:
  {"ping": true}                       warm-up: starts soffice, returns startup time
  {"bucket", "userId", "projectId", "jobKey"}
      reads the job JSON from S3 (and the workbook it names), runs it, writes
      projects/{userId}/{projectId}/traces.json, returns counts only.

The function runs in an isolated VPC subnet (no internet); S3 is reached through a
gateway endpoint. soffice keeps running between warm invocations.
"""
from __future__ import annotations

import json
import os
import time

from .runner import Runner, RunnerError

_runner: Runner | None = None


def _get_runner() -> tuple[Runner, float]:
    global _runner
    if _runner is None or _runner.proc is None or _runner.proc.poll() is not None:
        _runner = Runner()
    t = _runner.start()
    return _runner, t


def handler(event, _context=None):
    t0 = time.time()
    runner, startup = _get_runner()
    if event.get("ping"):
        print(json.dumps({"event": "runner.ping", "startupMs": round(startup, 1)}))
        return {"ok": True, "startupMs": round(startup, 1), "cold": startup > 0}

    import boto3

    s3 = boto3.client("s3")
    bucket, user, project = event["bucket"], event["userId"], event["projectId"]
    prefix = f"projects/{user}/{project}/"
    job_key = event["jobKey"]
    if not job_key.startswith(prefix):
        raise PermissionError("job outside the caller's project")
    job = json.loads(s3.get_object(Bucket=bucket, Key=job_key)["Body"].read())
    if job.get("workbookKey"):
        if not job["workbookKey"].startswith(f"uploads/{user}/{project}/"):
            raise PermissionError("workbook outside the caller's project")
        local = os.path.join(runner.workdir, "workbook.xlsm")
        s3.download_file(bucket, job["workbookKey"], local)
        job["workbook"] = local
    job["timeoutSec"] = min(float(job.get("timeoutSec", 60)), 60.0)

    try:
        res = runner.run(job)
    except RunnerError as e:
        return {"ok": False, "error": "runner", "message": str(e)}
    res["startupMs"] = round(startup, 1)
    out_key = prefix + "traces.json"
    s3.put_object(Bucket=bucket, Key=out_key, Body=json.dumps(res).encode(),
                  ContentType="application/json", ServerSideEncryption="AES256")
    errors = sum(1 for t in res["traces"] if "error" in t)
    print(json.dumps({"event": "runner.done", "projectId": project, "traces": len(res["traces"]),
                      "errors": errors, "timedOut": res["timedOut"], "ms": round((time.time() - t0) * 1000)}))
    return {"ok": not res["timedOut"], "tracesKey": out_key, "traces": len(res["traces"]), "errors": errors,
            "timedOut": res["timedOut"], "message": res.get("message"), "startupMs": res["startupMs"]}
