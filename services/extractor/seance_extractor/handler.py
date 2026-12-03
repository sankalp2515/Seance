"""Lambda handler: extract an uploaded workbook from S3 and store the result.

Event: {"bucket", "key", "userId", "projectId", "filename"}
Writes s3://bucket/projects/{userId}/{projectId}/extraction.json.
Logs ids and counts only, never workbook content (steering/security.md).
"""
from __future__ import annotations

import json
import os
import tempfile

from .extract import extract
from .upload import UploadError


def handler(event, _context=None):
    import boto3  # provided by the Lambda runtime

    s3 = boto3.client("s3")
    bucket, key = event["bucket"], event["key"]
    user, project = event["userId"], event["projectId"]
    filename = event.get("filename") or os.path.basename(key)
    if not key.startswith(f"uploads/{user}/{project}/"):
        raise PermissionError("key outside the caller's project")

    with tempfile.TemporaryDirectory(dir="/tmp" if os.path.isdir("/tmp") else None) as tmp:
        local = os.path.join(tmp, "upload" + os.path.splitext(filename)[1].lower())
        s3.download_file(bucket, key, local)
        try:
            doc = extract(local, filename)
        except UploadError as e:
            print(json.dumps({"event": "extract.rejected", "projectId": project, "code": e.code}))
            return {"ok": False, "error": e.code, "message": str(e)}

    out_key = f"projects/{user}/{project}/extraction.json"
    s3.put_object(Bucket=bucket, Key=out_key, Body=json.dumps(doc).encode(), ContentType="application/json",
                  ServerSideEncryption="AES256")
    cov = doc["coverage"]
    print(json.dumps({"event": "extract.done", "projectId": project, "modules": len(doc["modules"]),
                      "procedures": cov["procedures"], "flagged": cov["flagged"]}))
    return {"ok": True, "extractionKey": out_key, "coverage": cov}
