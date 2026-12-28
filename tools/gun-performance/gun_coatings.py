"""Build independent S records for registered, same-geometry weapon coatings."""
import copy
import hashlib
import re

from gun_source import read_json


def variants(root):
    specs = read_json(root / "tools/gun-performance/coating-variants.json")
    if not isinstance(specs, dict) or len(specs) != 19:
        raise ValueError("expected 19 coating pairs")
    for key, spec in specs.items():
        if (not key.startswith(("枪-手枪-", "枪-长枪-")) or not key.endswith("圣骸")
                or not isinstance(spec, dict) or spec.keys() != {"source", "symbolName", "sha256"}
                or spec["source"] != key[:-2] + "黑爪"
                or not isinstance(spec["symbolName"], str)
                or not re.fullmatch("Codex/圣骸系列/c[0-9]{2}/" + re.escape(key), spec["symbolName"])
                or not isinstance(spec["sha256"], str) or not re.fullmatch("[0-9a-f]{64}", spec["sha256"])):
            raise ValueError(f"{key}: invalid coating pair")
    return specs


def base_atlas(root, atlas):
    """Validate inherited placements before the base geometry and rule compilers run."""
    specs = variants(root)
    if specs.keys() != {key for key in atlas if key.endswith("圣骸")}:
        raise ValueError("coatings and atlas do not cover the same IDs")
    base = {key: art for key, art in atlas.items() if key not in specs}
    if len(base) != 398 or {s["source"] for s in specs.values()} != {
            key for key in base if key.endswith("黑爪")}:
        raise ValueError("unexpected base atlas or missing coating source")
    for key, spec in specs.items():
        name = spec["source"]
        src, dst = base[name], atlas[key]
        old, new = src["identity"], dst["identity"]
        if (src["dressupId"] != name or dst["dressupId"] != key
                or old["variantKey"] != "data_claw" or new["variantKey"] != "data_relic"
                or any(old[k] != new[k] for k in ("primaryItem", "items", "slotUse", "weaponType",
                                                  "inheritsFrom", "variantRole"))):
            raise ValueError(f"{key}: coating owner or slot changed")
        # Paths were traced on a 2x image. The placement and all first-frame
        # markers must coincide before reusing any of its local coordinates.
        a, b = src["provenance"], dst["provenance"]
        if (b["frameCount"] != 1 or b["zoom"] != 2 or b["sourceConflict"]
                or b["symbolName"] != spec["symbolName"]
                or any(a[k] != b[k] for k in ("swf", "swfSha256", "frameCount", "zoom", "originX",
                                              "originY", "contentBboxFlash", "existingMarkers"))):
            raise ValueError(f"{key}: coating registration changed, review moving contours")
        # Prototype descriptions may include the skin name. MP5 and UMP
        # came from a separate pilot folder, hence the target symbol pin.
        classification = dict(src["classification"])
        prototype = classification["realWorldPrototype"]
        classification["realWorldPrototype"] = prototype.replace("Black Claw", "Relic").replace("黑爪", "圣骸")
        if (dst["classification"] != classification
                or any(src[k] != dst[k] for k in ("anchors", "reloadEvents"))
                or any(src["gameplayFlags"][k] != dst["gameplayFlags"][k]
                       for k in ("reloadType", "capacity", "clipname", "bullet"))):
            raise ValueError(f"{key}: incompatible mechanism or case policy")
        # compile_series pins the source SWF and donor PNG. Pin the painted
        # image separately, so a future rebake cannot silently replace it.
        data = (root / b["pngUri"]).read_bytes()
        if a["pngUri"] == b["pngUri"] or hashlib.sha256(data).hexdigest() != spec["sha256"]:
            raise ValueError(f"{key}: coated first-frame PNG mismatch")
    return base


def expand(root, records, *, profiles=False):
    """Include variant previews for geometry, pixel fixtures and summary counts."""
    result = dict(records)
    for key, spec in variants(root).items():
        if key in records:
            raise ValueError(f"{key}: coating already defined")
        if spec["source"] in records:
            result[key] = copy.deepcopy(records[spec["source"]])
            if profiles:
                result[key].update(tier="圣骸", sha256=spec["sha256"])
    return result


def append_coatings(root, image):
    """Merge sorted IDs. Preserve every base row byte and each path's layer order."""
    lines = image.decode("utf-8").split("\n")
    if lines[0] != "CF7GUN1\t398" or lines[-1] or len(lines) != 400 or b"\r" in image:
        raise ValueError("expected the complete base gun table")
    records = {}
    previous = ""
    for row in lines[1:-1]:
        key, _, fields = row.partition("\t")
        if key <= previous or row.count("\t") != 5:
            raise ValueError(f"{key}: invalid base row order or shape")
        previous = key
        records[key] = fields
    for key, spec in variants(root).items():
        fields = records.get(spec["source"], "")
        if key in records or not fields.startswith("S\t"):
            raise ValueError(f"{key}: expected a unique target and a compact S source")
        # The S decoder creates a fresh profile and caches it on its own row.
        # Its ID comes from column one. Body, mounts, cases and tuning are local.
        records[key] = fields
    result = [f"CF7GUN1\t{len(records)}"]
    result.extend(key + "\t" + records[key] for key in sorted(records))
    return ("\n".join(result) + "\n").encode("utf-8")
