"""Check the #364 direct-world edits against the frozen audit and repository bytes."""

import argparse
import collections
from contextlib import ExitStack
import io
import json
from pathlib import Path
import re
import struct
import subprocess
import zipfile


def read_fla(data):
    # Some Adobe ZIP FLAs misstate the directory length. Only the private
    # reader copy is normalized; callers never rewrite the source container.
    raw = bytearray(data)
    end = raw.rfind(b"PK\x05\x06")
    if end < 0:
        raise ValueError("Missing FLA central directory")
    start = struct.unpack_from("<I", raw, end + 16)[0]
    if raw[start:start + 4] != b"PK\x01\x02":
        raise ValueError("Invalid FLA central directory")
    struct.pack_into("<I", raw, end + 12, end - start)
    return zipfile.ZipFile(io.BytesIO(raw))


def inside(repo, name):
    path = (repo / name).resolve()
    if not path.is_relative_to(repo):
        raise ValueError(f"Audit path lies outside checkout: {name}")
    return path


def expected_calls(audit):
    rows = collections.defaultdict(collections.Counter)

    def load(filename):
        return json.loads((audit / filename).read_text(encoding="utf-8"))

    for item in load("assets_map_edit_plan.json"):
        rows[item["source"]]["swapDepths"] += len(item["remove_calls"])
    for item in load("assets_authored_depth_plan.json"):
        if item["resolved_scope"] == "gameworld_direct_child":
            rows[item["path"]][item["operation"]] += 1
    for item in load("assets_additional_consumer_plan.json"):
        if item["edit_category"] == "depth_consumer":
            for call in item["source_calls"]:
                rows[item["authoritative_source"]][call["operation"]] += 1
    for item in load("cowboy_lifecycle_edit_plan.json")["callbacks"]:
        if item["raw_remove_line"] is not None:
            rows[item["authoritative_source"]]["removeMovieClip"] += 1
        else:
            rows[item["authoritative_source"]]["attachMovie"] += len(item["attach_lines"])
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audit-data", required=True, type=Path, help="The data directory of the verified issue audit")
    parser.add_argument("--baseline", default="9a135febba4d0ab312f7a50af19f20134778e404")
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[2])
    args = parser.parse_args()
    repo = args.repo.resolve()
    rows = expected_calls(args.audit_data)
    failures = []
    with ExitStack() as resources:
        archives = {}
        for key, expected in rows.items():
            name, separator, member = key.partition("!")
            candidate = inside(repo, name)
            if separator:
                if name not in archives:
                    baseline = subprocess.check_output(["git", "-C", str(repo), "show", f"{args.baseline}:{name}"])
                    before = resources.enter_context(read_fla(baseline))
                    after = resources.enter_context(read_fla(candidate.read_bytes()))
                    archives[name] = (before, after)
                before, after = (archive.read(member).decode("utf-8-sig") for archive in archives[name])
            else:
                before = subprocess.check_output(["git", "-C", str(repo), "show", f"{args.baseline}:{name}"]).decode("utf-8-sig")
                after = candidate.read_text(encoding="utf-8-sig")
            for operation, removal_count in expected.items():
                native_call = re.compile(rf"(?<![\w]){re.escape(operation)}\s*\(")
                removed = len(native_call.findall(before)) - len(native_call.findall(after))
                if removed != removal_count:
                    failures.append({"source": key, "operation": operation, "expected": removal_count, "actual": removed})
    print(json.dumps({"sources": len(rows), "failures": failures}, ensure_ascii=False, indent=2))
    raise SystemExit(bool(failures))


if __name__ == "__main__":
    main()
