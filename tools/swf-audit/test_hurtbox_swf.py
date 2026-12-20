"""Synthetic parser fixtures. These bytes are not CS6/native execution evidence."""
from pathlib import Path
import struct
import tempfile
import unittest
import zlib
import lzma

from hurtbox_swf import _clip_actions, action_semantics, scan_swf
from swfscan import avm1_container, avm1_unpacked


def tag(code, body=b""):
    return (struct.pack("<H", code << 6 | len(body)) if len(body) < 63 else
            struct.pack("<HI", code << 6 | 63, len(body))) + body


class BitWriter:
    def __init__(self):
        self.bits = []

    def put(self, value, width):
        self.bits.extend(int(c) for c in format(value & ((1 << width) - 1), f"0{width}b"))

    def bytes(self):
        bits = self.bits + [0] * (-len(self.bits) % 8)
        return bytes(sum(bit << (7 - i) for i, bit in enumerate(bits[p:p + 8])) for p in range(0, len(bits), 8))


def signed_width(values):
    return max(max(abs(v).bit_length() + 1 for v in values), 1)


def matrix(a=1, b=0, c=0, d=1, tx=0, ty=0):
    w = BitWriter()
    w.put(int((a, d) != (1, 1)), 1)
    if (a, d) != (1, 1):
        values = [int(a * 65536), int(d * 65536)]
        n = signed_width(values)
        w.put(n, 5)
        for v in values:
            w.put(v, n)
    w.put(int((b, c) != (0, 0)), 1)
    if (b, c) != (0, 0):
        values = [int(b * 65536), int(c * 65536)]
        n = signed_width(values)
        w.put(n, 5)
        for v in values:
            w.put(v, n)
    values = [int(tx * 20), int(ty * 20)]
    n = signed_width(values)
    w.put(n, 5)
    for v in values:
        w.put(v, n)
    return w.bytes()


def action(op, body=b""):
    return bytes([op]) + (struct.pack("<H", len(body)) if op >= 128 else b"") + body


def push(*values):
    data = b""
    for value in values:
        data += b"\0" + value.encode() + b"\0" if isinstance(value, str) else b"\x07" + struct.pack("<i", value)
    return action(0x96, data)


def sync():
    return (push("this") + b"\x1c" + push("_rotation", "_parent") + b"\x1c" + push("man") +
            b"\x4e" + push("_rotation") + b"\x4e\x4f\0")


def clipactions(body=None, flags=2):
    body = sync() if body is None else body
    return b"\0\0" + struct.pack("<II", flags, flags) + struct.pack("<I", len(body)) + body + b"\0" * 4


def place(depth, *, char=None, name=None, mat=None, actions=None, move=False, code=26, class_name=None):
    flags = int(move) | (2 if char is not None else 0) | (4 if mat is not None else 0) | (32 if name is not None else 0) | (128 if actions is not None else 0)
    body = bytes([flags])
    if code == 70:
        body += bytes([8 if class_name is not None else 0])
    body += struct.pack("<H", depth)
    if class_name is not None:
        body += class_name.encode() + b"\0"
    if char is not None:
        body += struct.pack("<H", char)
    if mat is not None:
        body += mat
    if name is not None:
        body += name.encode() + b"\0"
    if actions is not None:
        body += actions
    return tag(code, body)


def sprite(cid, frames, body):
    return tag(39, struct.pack("<HH", cid, frames) + body + tag(0))


def movie(body, frames=1, compressed=False):
    # RECT [0,0,0,0], 30 fps. Parent timeline must include ShowFrame.
    content = b"\x08\x00" + struct.pack("<HH", 30 * 256, frames) + body + tag(0)
    return (b"CWS" if compressed else b"FWS") + bytes([15]) + struct.pack("<I", len(content) + 8) + (zlib.compress(content) if compressed else content)


def unit(body, frames=1):
    export = tag(56, struct.pack("<HH", 1, 1) + "敌人-测试".encode() + b"\0")
    return movie(sprite(1, frames, body) + export + tag(1))


class SemanticsTests(unittest.TestCase):
    def test_observed_cs6_clip_event_bytes_crosschecked_by_ffdec(self):
        # Frozen things5.swf tiger ClipActionRecord, independently exported by
        # FFDec 21.1.1 as onClipEvent(enterFrame). This is parser evidence only.
        data = bytes.fromhex(
            "000002000000020000003c000000881d00040074686973005f726f746174696f6e00"
            "5f706172656e74006d616e0096020008001c960400080108021c96020008034e9602"
            "0008014e4f0000000000")
        record = _clip_actions(data, 0, len(data), 15)[0]
        self.assertEqual(["enterFrame"], record["events"])
        self.assertTrue(record["analysis"]["assignments"][0]["syncSelfFromSiblingMan"])

    def test_actual_getmember_setmember(self):
        info = action_semantics(sync())
        self.assertEqual("complete", info["status"])
        self.assertTrue(info["assignments"][0]["syncSelfFromSiblingMan"])

    def test_constant_pool_cooccurrence_is_not_assignment(self):
        data = action(0x88, struct.pack("<H", 3) + b"area\0man\0_rotation\0") + b"\0"
        self.assertFalse(action_semantics(data)["assignments"])

    def test_constant_pool_and_register_alias(self):
        constants = ["this", "_rotation", "_parent", "man"]
        cp = action(0x88, struct.pack("<H", 4) + b"".join(s.encode() + b"\0" for s in constants))
        p = lambda *idx: action(0x96, b"".join(b"\x08" + bytes([i]) for i in idx))
        code = cp + p(2) + b"\x1c" + p(3) + b"\x4e" + action(0x87, b"\x01") + b"\x17"
        code += p(0) + b"\x1c" + p(1) + action(0x96, b"\x04\x01") + p(1) + b"\x4e\x4f\0"
        self.assertTrue(action_semantics(code)["assignments"][0]["syncSelfFromSiblingMan"])

    def test_branch_cannot_prove_unconditional_sync(self):
        info = action_semantics(action(0x99, b"\0\0") + sync())
        self.assertEqual("partial", info["status"])

    def test_other_receiver_not_same_instance(self):
        code = sync().replace(b"this\0", b"other\0")
        # Replacement changes action length; form the sequence explicitly.
        code = push("other") + b"\x1c" + push("_rotation", "_parent") + b"\x1c" + push("man") + b"\x4e" + push("_rotation") + b"\x4e\x4f\0"
        self.assertFalse(action_semantics(code)["assignments"][0]["syncSelfFromSiblingMan"])

    def test_bad_action_lengths_raise(self):
        with self.assertRaises(ValueError):
            action_semantics(b"\x96\xff\xff")

    def test_function_body_is_not_executed_at_definition(self):
        body = sync()
        header = b"callback\0" + struct.pack("<HH", 0, len(body))
        info = action_semantics(action(0x9B, header) + body + b"\0")
        self.assertEqual("partial", info["status"])
        self.assertFalse(info["assignments"])
        self.assertTrue(info["relevantLiteralHint"])

    def test_truncated_function_body_is_error(self):
        header = b"callback\0" + struct.pack("<HH", 0, 500)
        with self.assertRaises(ValueError):
            action_semantics(action(0x9B, header) + b"\0")

    def test_with_scope_is_explicitly_unknown(self):
        info = action_semantics(action(0x94, struct.pack("<H", len(sync()))) + sync() + b"\0")
        self.assertEqual("partial", info["status"])
        self.assertFalse(info["assignments"])

    def test_local_rotation_variable_is_not_clip_property(self):
        code = push("_rotation", "_parent") + b"\x1c" + push("man") + b"\x4e" + push("_rotation") + b"\x4e\x3c\0"
        self.assertFalse(action_semantics(code)["assignments"])


class SwfTests(unittest.TestCase):
    def scan(self, data):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "synthetic.swf"
            path.write_bytes(data)
            return scan_swf(path, source_path="synthetic.swf")

    def controls(self, actions=None, reflected=True):
        return place(1, char=2, name="area", actions=clipactions() if actions is None else actions) + place(2, char=3, name="man", mat=matrix(a=-1 if reflected else 1))

    def test_tiger_minimal_positive(self):
        report = self.scan(unit(self.controls() + tag(1)))
        self.assertFalse(report["errors"])
        self.assertEqual(["A"], [f["category"] for f in report["findings"]])
        self.assertFalse(report["findings"][0]["nativeConfirmed"])
        self.assertEqual([0, 1], [report["findings"][0][k] for k in ("start", "end")])

    def test_reports_and_fingerprints_are_relocatable(self):
        raw = unit(self.controls() + tag(1))
        self.assertEqual(self.scan(raw), self.scan(raw))
        self.assertEqual(64, len(self.scan(raw)["findings"][0]["fingerprint"]))

    def test_move_without_instance_remains_explicit_unknown(self):
        report = self.scan(unit(place(9, move=True, mat=matrix(a=-1)) + tag(1)))
        self.assertEqual("INCONCLUSIVE", report["status"])
        self.assertIn("move_without_live_instance", [u["reason"] for u in report["unknowns"]])

    def test_later_rotation_overwrite_is_review_not_static_A(self):
        code = sync()[:-1] + push("this") + b"\x1c" + push("_rotation", 0) + b"\x4f\0"
        report = self.scan(unit(self.controls(actions=clipactions(code)) + tag(1)))
        self.assertEqual("D", report["findings"][0]["category"])
        self.assertEqual("additional_area_transform_write", report["findings"][0]["reason"])

    def test_move_update_inherits_name_actions_and_character(self):
        body = self.controls(reflected=False) + tag(1) + place(2, mat=matrix(a=-1), move=True) + tag(1)
        report = self.scan(unit(body, 2))
        self.assertEqual(["B", "A"], [f["category"] for f in report["findings"]])
        self.assertEqual(3, report["findings"][1]["manCharacterId"])

    def test_move_with_new_clipactions_replaces_old(self):
        body = self.controls() + tag(1) + place(1, move=True, actions=b"\0" * 10) + tag(1)
        report = self.scan(unit(body, 2))
        self.assertEqual(1, len(report["findings"]))
        self.assertEqual(1, report["findings"][0]["end"])

    def test_remove_and_replacement_do_not_inherit_scripts(self):
        body = self.controls() + tag(1) + tag(28, struct.pack("<H", 1)) + place(1, char=4, name="area") + tag(1)
        report = self.scan(unit(body, 2))
        self.assertEqual(1, len(report["findings"]))

    def test_legal_throw_and_nonoverlap(self):
        body = place(1, char=2, name="area") + place(2, char=3, name="man", mat=matrix(a=-1)) + tag(43, "近战".encode() + b"\0") + tag(1)
        body += tag(43, "被投".encode() + b"\0") + place(1, move=True, actions=clipactions()) + place(2, move=True, mat=matrix()) + tag(1)
        report = self.scan(unit(body, 2))
        self.assertEqual(["C"], [f["category"] for f in report["findings"]])

    def test_labels_split_unchanged_placements_into_throw_scope(self):
        body = self.controls(reflected=False) + tag(43, "倒地".encode() + b"\0") + tag(1)
        body += tag(43, "被投".encode() + b"\0") + tag(1)
        report = self.scan(unit(body, 2))
        self.assertEqual([("B", 0, 1), ("C", 1, 2)],
                         [(f["category"], f["start"], f["end"]) for f in report["findings"]])

    def test_nested_same_names_do_not_mix_timelines(self):
        body = place(1, char=2, name="area", actions=clipactions()) + sprite(4, 1, place(1, char=3, name="man", mat=matrix(a=-1)) + tag(1)) + tag(1)
        report = self.scan(unit(body))
        self.assertEqual(["D"], [f["category"] for f in report["findings"]])

    def test_non_horizontal_reflection_and_nonuniform(self):
        body = place(1, char=2, name="area", actions=clipactions()) + place(2, char=3, name="man", mat=matrix(a=0, b=2, c=3, d=0)) + tag(1)
        report = self.scan(unit(body))
        self.assertEqual(-6, report["findings"][0]["determinant"])
        self.assertEqual("A", report["findings"][0]["category"])

    def test_degenerate_matrix_review(self):
        body = place(1, char=2, name="area", actions=clipactions()) + place(2, char=3, name="man", mat=matrix(a=0)) + tag(1)
        self.assertEqual("D", self.scan(unit(body))["findings"][0]["category"])

    def test_ambiguous_siblings_review(self):
        body = self.controls() + place(3, char=4, name="man", mat=matrix()) + tag(1)
        self.assertEqual("D", self.scan(unit(body))["findings"][0]["category"])

    def test_load_only_is_not_enterframe(self):
        body = self.controls(actions=clipactions(flags=1)) + tag(1)
        self.assertEqual("D", self.scan(unit(body))["findings"][0]["category"])

    def test_place3_classname_offset(self):
        body = place(1, char=2, name="area", actions=clipactions(), code=70, class_name="X") + place(2, char=3, name="man", mat=matrix(a=-1), code=70) + tag(1)
        self.assertEqual("A", self.scan(unit(body))["findings"][0]["category"])

    def test_import_export_identity(self):
        imp = tag(71, b"library.swf\0\x01\0" + struct.pack("<HH", 1, 25) + b"anchor\0")
        report = self.scan(movie(imp + tag(1)))
        self.assertEqual([dict(url="library.swf", name="anchor", characterId=25)], report["imports"])

    def test_bad_archive_not_clean(self):
        for data in (b"not swf", movie(tag(1))[:-1], b"CWS\x0f\x10\0\0\0bad"):
            report = self.scan(data)
            self.assertEqual("ERROR", report["status"])
            self.assertTrue(report["errors"])

    def test_missing_file_not_clean(self):
        report = scan_swf(Path("/path-does-not-exist/asset.swf"))
        self.assertEqual("ERROR", report["status"])

    def test_shared_unpack_preserves_existing_container_contract(self):
        for signature in ("FWS", "CWS", "ZWS"):
            raw = unit(self.controls() + tag(1))
            if signature == "CWS":
                raw = raw[:0] + b"CWS" + raw[3:8] + zlib.compress(raw[8:])
            elif signature == "ZWS":
                packed = lzma.compress(raw[8:], format=lzma.FORMAT_ALONE)
                raw = b"ZWS" + raw[3:8] + struct.pack("<I", len(packed) - 13) + packed[:5] + packed[13:]
            sig, version, declared, body = avm1_unpacked(raw)
            container = avm1_container(raw)
            self.assertEqual(container["version"], version)
            self.assertEqual(container["declaredBytes"], declared)
            self.assertEqual(1, container["actionBlocks"])
            self.assertEqual(len(body) + 8, declared)
            if signature == "ZWS":
                for bad in (raw[:-8], raw + b"trailing", raw[:4] + struct.pack("<I", declared - 1) + raw[8:]):
                    with self.assertRaises(ValueError):
                        avm1_unpacked(bad)


if __name__ == "__main__":
    unittest.main()
