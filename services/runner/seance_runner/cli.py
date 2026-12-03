"""Local runner CLI (identical behaviour to the Lambda handler).

  <lo-python> -m seance_runner.cli job.json [--out traces.json]
"""
import argparse
import json
import sys

from .runner import Runner


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="seance-runner")
    ap.add_argument("job")
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    with open(a.job, encoding="utf-8") as f:
        job = json.load(f)
    r = Runner()
    try:
        startup = r.start()
        res = r.run(job)
        res["startupMs"] = round(startup, 1)
    finally:
        r.stop()
    text = json.dumps(res)
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        print(text)
    print(f"{len(res['traces'])} traces, {res['callsPerSec']} calls/s, timedOut={res['timedOut']}", file=sys.stderr)
    return 3 if res["timedOut"] else 0


if __name__ == "__main__":
    sys.exit(main())
