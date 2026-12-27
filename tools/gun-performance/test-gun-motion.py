"""Check the equipment authoring surface without writing to any game data."""
from copy import deepcopy
import json
import xml.etree.ElementTree as ET
from unittest.mock import patch

import build_pilot
from gun_coatings import base_atlas, expand
from gun_motion import apply_motions
from gun_source import HERE, ROOT, read_json
from gun_tuning import load_tuning


def main():
    catalog = read_json(ROOT / "data/gun-atlas/atlas.v1.json")
    legacy = build_pilot.generate(ROOT, base_atlas(ROOT, catalog["dressups"]))
    profiles = read_json(HERE / "series.json")["profiles"]
    base = load_tuning(ROOT)
    parse = ET.parse

    def compile_rows(change=None):
        def patched(path):
            tree = parse(path)
            if change and path.name == "武器_长枪_突击步枪.xml":
                node = tree.find(".//item[name='M4A1']/gunMotion")
                assert node is not None
                node.attrib.update(change)
            return tree

        rows = deepcopy(base)
        with patch.object(ET, "parse", patched):
            apply_motions(ROOT, catalog, legacy, profiles, rows)
        return expand(ROOT, rows)

    rows = compile_rows()
    table = (ROOT / "data/weapon-animations/gun-performance.txt").read_text("utf-8").splitlines()
    runtime = {key: json.loads(config) for key, _, _, _, _, config in (s.split("\t") for s in table[1:])}
    assert len(runtime) == 405 and rows == runtime
    assert all(r.get("motionRef") and r.get("motionLabel") for r in rows.values())
    m4 = "枪-长枪-M4A1"
    assert rows[m4]["motionLabel"] == "直插弹匣"
    assert rows["枪-手枪-WaltherP99C"]["motionLabel"] == "握把弹匣"
    changed = compile_rows({"travel": "7.35"})
    family = {k for k, v in changed.items() if v != rows[k]}
    assert m4 in family and "枪-长枪-AK47" not in family
    assert changed["枪-长枪-Codex-M4A1圣骸"] == changed["枪-长枪-Codex-M4A1黑爪"]
    assert all(changed[key] == {**rows[key], "travel": 7.35} for key in family)
    for bad in ({"ref": "unknown"}, {"ref": "grip"}, {"travel": "nan"}, {"decay": "1.1"},
                {"unknown": "2"}, {"rest": "-257"}, {"lift": "193"}, {"climb": "21"}):
        try:
            compile_rows(bad)
        except ValueError:
            continue
        raise AssertionError(bad)
    print("PASS gunMotion", len(runtime), "skins,", len(family), "M4A1 profiles, 8 invalid edits rejected")


if __name__ == "__main__":
    main()
