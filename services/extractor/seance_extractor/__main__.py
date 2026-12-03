"""CLI: python -m seance_extractor <file> [--out extraction.json]"""
import argparse
import json
import sys

from .extract import extract
from .upload import UploadError


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="seance_extractor")
    ap.add_argument("file")
    ap.add_argument("--out")
    args = ap.parse_args(argv)
    try:
        doc = extract(args.file)
    except UploadError as e:
        print(json.dumps({"error": e.code, "message": str(e)}), file=sys.stderr)
        return 2
    text = json.dumps(doc, indent=2, ensure_ascii=False)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
