"""Binary fixtures stay in memory. Run with python -B -m unittest tools.skill_catalog.test_swf."""

import re
import struct
import sys
import unittest
import zlib
from hashlib import sha256
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
if not __package__:
    sys.path.insert(0, str(ROOT))

from tools.skill_catalog.swf import _inventory, read_swf
from tools.skill_catalog.xfl import discover
from tools.things0.layout import MODULES


def u16(n):
    return struct.pack("<H", n)


def u32(n):
    return struct.pack("<I", n)


def tag(kind, data=b""):
    size = len(data)
    return u16(kind << 6 | min(size, 63)) + (u32(size) if size >= 63 else b"") + data


def movie(*records, compressed=False, version=15):
    body = b"\x08\0\0\x1e" + u16(1) + b"".join(records) + tag(1) + tag(0)
    return ((b"CWS" if compressed else b"FWS") + bytes([version]) + u32(len(body) + 8)
            + (zlib.compress(body) if compressed else body))


def sprite(sid, *frames):
    return tag(39, u16(sid) + u16(len(frames)) + b"".join(f + tag(1) for f in frames) + tag(0))


def export(sid=1, name="skill"):
    return tag(56, u16(1) + u16(sid) + name.encode() + b"\0")


def op(kind, data):
    return bytes([kind]) + u16(len(data)) + data


def call(name):
    return op(0x96, b"\0" + name.encode() + b"\0") + b"\x3d\0"


def placement(sid, depth, clips):
    return tag(26, b"\x82" + u16(depth) + u16(sid) + clips)


def clip_actions(action, event=1, width=u32):
    return u16(0) + width(event) * 2 + u32(len(action)) + action + width(0)


class TimelineTests(unittest.TestCase):
    def test_frame_one_multiple_actions_empty_frames_and_unrelated_assets(self):
        action = call("start")
        first = tag(43, "开始".encode() + b"\0") + tag(12, action) + tag(12, call("other"))
        raw = movie(sprite(1, first, tag(12, b"\0"), tag(12, call("end"))), export(),
                    tag(14, u16(9) + bytes(5)), export(9, "sound"), compressed=True)
        result = _inventory(raw)
        self.assertEqual(list(result), ["skill"])
        skill = result["skill"]
        self.assertEqual(skill["labels"], {"开始": 1})
        self.assertEqual(skill["frames"], 3)
        self.assertEqual(skill["scriptFrames"], [1, 3])
        self.assertEqual([a["frame"] for a in skill["actions"]], [1, 1, 3])
        self.assertEqual(skill["actions"][0]["sha256"], sha256(action).hexdigest())

    def test_push_pool_uses_only_referenced_entries(self):
        # The unused constant, GetURL string and function name are not Push operands.
        pool = op(0x88, u16(4) + b"unused\0used8\0used16\0nested\0")
        body = op(0x96, b"\x08\x03") + b"\x3d"
        method = op(0x8E, b"declared\0" + bytes(5) + u16(len(body))) + body
        pushes = op(0x96, b"\0plain\0\x08\x01\x07" + u32(35) + b"\x09\x02\0")
        data = (pool + op(0x83, b"ignored\0target\0") + method + pushes + b"\x52\0")
        skill = _inventory(movie(sprite(1, tag(12, data)), export()))["skill"]
        action = skill["actions"][0]
        self.assertEqual(action["symbols"], ["nested", "plain", "used16", "used8"])
        self.assertEqual(action["directCalls"], ["used16"])

    def test_clip_flags_on_place_object_2_and_3(self):
        # Identity MATRIX + CXFORMWITHALPHA, ratio, name, clipDepth, one blur
        # filter, blend, cache, visibility and background before ClipActions.
        flags = 0x20001
        payload = (b"\xfe\x67" + u16(7) + u16(2) + b"\0\0" + u16(1) + b"effect\0"
                   + u16(10) + b"\x01\x01" + bytes(9) + bytes(7)
                   + clip_actions(b"\x41" + call("hotkey"), event=flags))
        first = placement(2, 3, clip_actions(call("load")))
        raw = movie(sprite(2, b""), sprite(1, first, tag(70, payload)), export())
        result = _inventory(raw)["skill"]
        self.assertEqual(result["scriptFrames"], [])
        a, b = result["actions"]
        self.assertEqual((a["frame"], a["kind"], a["depth"], a["events"]), (1, "clip", 3, ["load"]))
        self.assertEqual((b["frame"], b["depth"], b["events"]), (2, 7, ["load", "keyPress"]))
        self.assertEqual((b["keyCode"], b["directCalls"]), (65, ["hotkey"]))
        old = placement(2, 3, clip_actions(call("tick"), event=2, width=u16))
        old_skill = _inventory(movie(sprite(2, b""), sprite(1, old), export(), version=5))["skill"]
        self.assertEqual(old_skill["actions"][0]["events"], ["enterFrame"])

    def test_behavior_follows_descendants_but_not_character_ids(self):
        def fingerprint(base=1, *, child="hit", depth=3, event=1, other="other", delayed=False):
            placement_tag = placement(base + 1, depth, clip_actions(call("load"), event))
            frames = (b"", placement_tag) if delayed else (placement_tag, b"")
            data = movie(sprite(base + 3, tag(12, call(other))),
                         sprite(base + 2, tag(12, call(child))),
                         sprite(base + 1, tag(26, b"\x02" + u16(1) + u16(base + 2))),
                         sprite(base, *frames), export(base))
            return _inventory(data)["skill"]["behaviorHash"]

        known = fingerprint()
        self.assertEqual(known, fingerprint(100, other="unrelated change"))
        for change in [dict(child="changed"), dict(depth=4), dict(event=2), dict(delayed=True)]:
            self.assertNotEqual(known, fingerprint(**change), change)

    def test_malformed_inputs_fail_closed(self):
        valid = movie(sprite(1, b""), export())
        cases = [
            (valid[:-1], "length mismatch"),
            (movie(compressed=True) + b"?", "trailing CWS"),
            (movie(tag(39, u16(1) + u16(1) + tag(0))), "ShowFrame"),
            (movie(tag(39, u16(1) + u16(1) + tag(1))), "missing SWF End"),
            (movie(export(999)), "unknown character"),
            (movie(export(1), export(2)), "ambiguous export"),
            (movie(sprite(1, tag(12, b"\x96\x12\0\0"))), "truncated record"),
            (movie(sprite(1, tag(12, b"\x96\x02\0\x08\0\0"))), "constant pool index"),
            (movie(sprite(1, tag(12, b"\x07"))), "terminator"),
            (movie(sprite(1, placement(1, 3, clip_actions(call("load"))))), "cyclic"),
            (movie(sprite(1, placement(1, 3, clip_actions(call("load"))[:-1]))), "truncated"),
            (movie(sprite(1, placement(1, 3, u16(0) + u32(1) + u32(0)))), "aggregate"),
        ]
        for raw, error in cases:
            with self.subTest(error=error), self.assertRaisesRegex(ValueError, error):
                _inventory(raw)


class PublishedSkillTests(unittest.TestCase):
    def test_things0_scripts_and_nested_load_match_source(self):
        # Read the live XML for timing, so intentional retiming and republishing
        # does not require copying new first-attack numbers into this test.
        library = ROOT / MODULES["skills"]["path"]
        inventory = read_swf(library.with_suffix(".swf"))
        sources = discover(library)
        for name, hook, kind in [("凶斩", "凶斩攻击", "script"), ("虎拳", "子弹区域shoot传递", "clip")]:
            path = sources["技能容器-" + name]
            symbol = ET.parse(path).getroot()
            skill = inventory[symbol.attrib["linkageIdentifier"]]
            frames = symbol.findall("./{*}timeline/{*}DOMTimeline/{*}layers/{*}DOMLayer/{*}frames/{*}DOMFrame")
            labels, expected = {}, []
            for fr in frames:
                frame = int(fr.attrib["index"]) + 1
                if fr.get("name"):
                    labels[fr.get("name")] = frame
                prefix = "./{*}elements/{*}DOMSymbolInstance/" if kind == "clip" else "./"
                for script in fr.findall(prefix + "{*}Actionscript/{*}script"):
                    body = re.sub(r"//[^\n]*|/\*.*?\*/", "", script.text or "", flags=re.S)
                    if re.search(rf"\b{hook}\s*\(", body):
                        if kind == "clip":
                            self.assertRegex(body, r"onClipEvent\s*\(\s*load\s*\)")
                        expected.append(frame)
            self.assertTrue(expected)
            self.assertEqual(skill["labels"], labels)
            self.assertEqual(skill["frames"], max(int(f.get("index")) + int(f.get("duration", 1)) for f in frames))
            hits = [a for a in skill["actions"] if a["kind"] == kind and hook in a["directCalls"]]
            self.assertEqual([a["frame"] for a in hits], sorted(expected))
            if kind == "clip":
                self.assertTrue(all("load" in a["events"] for a in hits))


if __name__ == "__main__":
    unittest.main()
