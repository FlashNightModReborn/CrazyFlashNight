"""Build or verify the complete CF7GUN1 table from the reviewed gun art sources."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import tempfile

import build_pilot
from gun_coatings import append_coatings, base_atlas, expand
from gun_source import HERE, ROOT, field, read_json
from gun_tuning import load_tuning
from gun_motion import apply_motions
from subweapon_cases import load_subweapon_cases


TARGET = Path("data/weapon-animations/gun-performance.txt")
series = runpy.run_path(str(HERE / "build-series.py"))
mounts = runpy.run_path(str(HERE / "build-mod-sockets.py"))
cases = runpy.run_path(str(HERE / "build-case-policy.py"))


def compact(value):
    # Match the original Number serialization, including negative fractions.
    # Integral values alone lose the redundant .0 suffix.
    def plain(item):
        if isinstance(item, float) and item.is_integer():
            return int(item)
        if isinstance(item, str):
            return field(item)
        if isinstance(item, list):
            return [plain(v) for v in item]
        if isinstance(item, dict):
            return {field(k): plain(v) for k, v in item.items()}
        return item

    return json.dumps(plain(value), ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def encode(legacy, rows, sockets, policy, tuning):
    ids = legacy.keys() | rows.keys()
    if len(legacy) != 39 or len(rows) != 347 or len(ids) != 386:
        raise ValueError("expected 39 legacy and 347 distinct series profiles")
    for label, rules in (("mount", sockets), ("cases", policy), ("tuning", tuning)):
        if not isinstance(rules, dict) or rules.keys() - ids:
            raise ValueError(f"invalid {label} map or unknown skin")
        if label != "cases":
            for key, obj in rules.items():
                if not isinstance(obj, dict) or not obj:
                    raise ValueError(f"{key}: expected a nonempty {label} object")

    # Sort only the outer IDs. In particular, cuts retain their authored layer order.
    lines = [f"CF7GUN1\t{len(ids)}"]
    for key in sorted(ids):
        if not key.startswith("枪-") or len(key) <= 2 or "|" in key:
            raise ValueError(f"invalid dressup ID {key!r}")
        if key in legacy:
            if legacy[key]["dressupId"] != key:
                raise ValueError(f"{key}: mismatched legacy profile")
            kind, body = "L", compact(legacy[key])
        else:
            kind, body = "S", rows[key]
        fields = (key, kind, body, compact(sockets[key]) if key in sockets else "-",
                  policy.get(key, "-"), compact(tuning[key]) if key in tuning else "-")
        lines.append("\t".join(map(field, fields)))
    return ("\n".join(lines) + "\n").encode("utf-8")


def write_table(target, image, check):
    if target.is_file() and target.read_bytes() == image:
        return
    if check:
        raise SystemExit(f"Stale or missing {target}. Run python tools/gun-performance/build-gun-data.py")
    target.parent.mkdir(parents=True, exist_ok=True)
    output = tempfile.NamedTemporaryFile(dir=target.parent, delete=False)
    temp = Path(output.name)
    try:
        with output:
            output.write(image)
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--root", type=Path, default=ROOT)
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="require byte-for-byte agreement, including LF")
    mode.add_argument("--stdout", action="store_true", help="print only the compiled mount overrides as JSON")
    cli.add_argument("--export-equipment", nargs="?", type=Path, const=ROOT / "tmp/gun-performance",
                     help="verify the four pinned equipment sprites via FFDec in a new temporary directory")
    cli.add_argument("--java", type=Path, help="Java executable for headless export (tested with 17)")
    args = cli.parse_args()
    root = args.root.resolve()
    catalog = read_json(root / "data/gun-atlas/atlas.v1.json")
    atlas = base_atlas(root, catalog["dressups"])
    source = read_json(root / "tools/gun-performance/series.json")
    if source["schema"] != 1:
        raise ValueError("unexpected gun series schema")
    profiles = source["profiles"]
    sockets = mounts["build"](root, atlas, profiles)
    if args.stdout:
        print(compact(expand(root, sockets)))
        return
    if args.export_equipment:
        series["verify_equipment"](root, profiles, args.export_equipment, args.java)
    legacy = build_pilot.generate(root, atlas)
    if (legacy.keys() | profiles.keys()) != atlas.keys():
        raise ValueError("gun profiles must cover the exact atlas ID set")
    rows = series["compile_series"](root, atlas, profiles)
    policy = cases["collect"](root, atlas)
    tuning = load_tuning(root)
    apply_motions(root, catalog, legacy, profiles, tuning)
    image = append_coatings(root, encode(legacy, rows, sockets, policy, tuning))
    header, rows_bytes = image.split(b"\n", 1)
    meta = field(compact({"sub": load_subweapon_cases(root)})).encode("utf-8")
    image = header + b"\t" + meta + b"\n" + rows_bytes
    write_table(root / TARGET, image, args.check)
    profiles = expand(root, profiles, profiles=True)
    sockets, policy, tuning = (expand(root, mapping) for mapping in (sockets, policy, tuning))
    cuts = sum(len(p["cuts"]) for p in legacy.values()) + sum(len(r["paths"]) for r in profiles.values())
    print(f"CF7GUN1 {len(legacy)} legacy + {len(profiles)} series, {cuts} cuts, {len(sockets)} mounts, "
          f"{len(policy)} case rules ({sum(v == '!' for v in policy.values())} silent), "
          f"{len(tuning)} tuned, {len(image)} bytes, SHA256 {hashlib.sha256(image).hexdigest()}")


if __name__ == "__main__":
    main()
