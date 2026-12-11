#!/usr/bin/env python3
"""Focused structure and FLA preservation regressions for issue 438."""
import io
import struct
import unittest
import zipfile
import zlib
import tempfile
from pathlib import Path
from unittest.mock import patch

import asset_inventory as inventory
import fla_zip
import retire_assets


def symbol(name, body="", kind="movie clip", extra=""):
    return ('<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/" name="' + name +
            '" symbolType="' + kind + '" ' + extra + '><timeline><DOMTimeline><layers>' +
            '<DOMLayer name="交互"><frames><DOMFrame index="7" duration="12"><elements>' +
            body + '</elements></DOMFrame></frames></DOMLayer></layers></DOMTimeline>' +
            '</timeline></DOMSymbolItem>').encode()


def instance(reference, script="", explicit=""):
    return ('<DOMSymbolInstance libraryItemName="' + reference + '" ' + explicit + '>' +
            '<Actionscript><script><![CDATA[' + script + ']]></script></Actionscript>' +
            '</DOMSymbolInstance>')


class InventoryTests(unittest.TestCase):
    def scan(self, body, project="flashswf/arts/fixture"):
        return inventory.inspect_project(project, "XFL", {
            "LIBRARY/unit.xml": symbol("unit", body, extra='linkageExportForAS="true" linkageIdentifier="unit"'),
            "LIBRARY/button.xml": symbol("button", kind="button"),
            "LIBRARY/area.xml": symbol("area"),
        })

    def test_implicit_button_resolved_from_definition(self):
        _, buttons, _ = self.scan(instance("button", "on(press){_root.全鼠标控制=true;}"))
        self.assertEqual(len(buttons), 1)
        self.assertIsNone(buttons[0]["explicit_symbol_type"])
        self.assertEqual(buttons[0]["definition_symbol_type"], "button")
        self.assertEqual(buttons[0]["frame_index"], 7)
        self.assertEqual(buttons[0]["frame_duration"], 12)
        self.assertEqual(buttons[0]["exported_consumers"], ["unit"])

    def test_collision_area_is_not_button(self):
        summary, buttons, _ = self.scan(instance("area", explicit='name="area"'))
        self.assertEqual(summary["instances"], 1)
        self.assertEqual(buttons, [])

    def test_effective_interaction_retained(self):
        for source in ("on(release){_root.NPC功能菜单._visible=true;}",
                       "on(press){_root.雇佣佣兵(this);}",
                       "on(press){_root.战宠招募(this);}",
                       "on(press){_root.场景门进入(this);}",
                       "on(press){_root.资源箱交互(this);}"):
            with self.subTest(source=source):
                _, buttons, _ = self.scan(instance("button", source))
                self.assertEqual(buttons[0]["category"], "C")

    def test_mixed_does_not_auto_delete(self):
        _, buttons, _ = self.scan(instance("button", "on(press){if(_root.全鼠标控制){attack();}else{selfHit();}}"))
        self.assertEqual(buttons[0]["category"], "D")
        self.assertIn("adjudication", buttons[0]["reason"])

    def test_fixture_is_not_production(self):
        _, buttons, _ = self.scan(instance("button", "on(press){_root.全鼠标控制=true;}"),
                                 "tools/old-experiment")
        self.assertEqual(buttons[0]["category"], "E")

    def test_upstream_production_source_not_excluded(self):
        _, buttons, _ = self.scan(instance("button", "on(press){_root.全鼠标控制=true;}"),
                                 "tools/cf6-scene-completion/interactive-art/pod")
        self.assertEqual(buttons[0]["category"], "D")

    def test_root_main_is_production(self):
        self.assertEqual(inventory.source_scope("CRAZYFLASHER7MercenaryEmpire")[0], "production_candidate")

    def test_nested_consumers(self):
        summary, buttons, _ = inventory.inspect_project("flashswf/arts/test", "XFL", {
            "LIBRARY/unit.xml": symbol("unit", instance("inner"), extra='linkageExportForAS="true" linkageIdentifier="enemy"'),
            "LIBRARY/inner.xml": symbol("inner", instance("button", "on(press){run();}")),
            "LIBRARY/button.xml": symbol("button", kind="button"),
        })
        self.assertEqual(buttons[0]["exported_consumers"], ["enemy"])
        self.assertEqual(summary["missing_references"], [])


class Unseekable(io.BytesIO):
    def seekable(self):
        return False
    def seek(self, *args):
        raise io.UnsupportedOperation("not seekable")


class FlaTests(unittest.TestCase):
    def archive(self, descriptor=False):
        out = Unseekable() if descriptor else io.BytesIO()
        with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("DOMDocument.xml", b"<root/>")
            archive.writestr("LIBRARY/测试.xml", b"<a>old</a>")
            archive.writestr("bin/opaque.dat", bytes(range(256)))
        return out.getvalue()

    def test_crc_and_raw_member_preservation(self):
        for descriptor in (False, True):
            with self.subTest(descriptor=descriptor):
                raw = self.archive(descriptor)
                changed, report = fla_zip.patch_members(raw, {"LIBRARY/测试.xml": b"<a>new longer script</a>"})
                members, _ = inventory.local_zip_members(changed)
                self.assertEqual(members["LIBRARY/测试.xml"], b"<a>new longer script</a>")
                self.assertEqual(report["unchanged_local_records_byte_identical"], 2)
                before_rows, _, _ = fla_zip.records(raw)
                after_rows, _, _ = fla_zip.records(changed)
                for old, new in zip(before_rows, after_rows):
                    self.assertEqual(old["name"], new["name"])
                    self.assertEqual(old["local"][6:10], new["local"][6:10])
                    if old["name"] != "LIBRARY/测试.xml":
                        self.assertEqual(old["local"], new["local"])

    def test_adobe_utf8_name_without_utf8_flag(self):
        raw = bytearray(self.archive())
        rows, _, _ = fla_zip.records(raw)
        end = raw.rfind(b"PK\x05\x06")
        central = struct.unpack_from("<I", raw, end + 16)[0]
        for row in rows:
            struct.pack_into("<H", raw, row["offset"] + 6, 0)
            struct.pack_into("<H", raw, central + 8, 0)
            central += len(row["central"])
        candidate, _ = fla_zip.patch_members(bytes(raw), {"LIBRARY/测试.xml": b"<changed/>"})
        members, _ = inventory.local_zip_members(candidate)
        self.assertIn("LIBRARY/测试.xml", members)

    def test_unknown_member_rejected(self):
        with self.assertRaises(ValueError):
            fla_zip.patch_members(self.archive(), {"missing.xml": b"x"})

    def test_legacy_adobe_directory_size_bias_preserved(self):
        raw = bytearray(self.archive())
        end = raw.rfind(b"PK\x05\x06")
        original_size = struct.unpack_from("<I", raw, end + 12)[0]
        struct.pack_into("<I", raw, end + 12, original_size + 54)
        candidate, report = fla_zip.patch_members(bytes(raw), {"LIBRARY/测试.xml": b"<different/>"})
        rows, _, ending = fla_zip.records(candidate)
        self.assertEqual(struct.unpack_from("<I", ending, 12)[0] - sum(len(r["central"]) for r in rows), 54)
        self.assertEqual(report["preserved_directory_size_bias"], 54)

    def test_corrupt_payload_rejected(self):
        raw = bytearray(self.archive())
        raw[14] ^= 1  # Corrupt the stored CRC, never a filename/header spare byte.
        with self.assertRaises((ValueError, zlib.error)):
            inventory.local_zip_members(bytes(raw))


class RetirementTests(unittest.TestCase):
    def asset(self, alpha="0", longest=False, mixed=False):
        rules = retire_assets.reviewed_rules()
        rule = next(r for r in rules.values() if r["action"] == ("retain_self_hit" if mixed else "remove_instance"))
        raw = symbol("unit", instance("button", rule["before_script"]),
                     extra='linkageExportForAS="true" linkageIdentifier="unit"')
        if not longest:
            raw = raw.replace(b"</layers>", b'<DOMLayer name="area"><frames><DOMFrame index="0" duration="40"><elements><DOMSymbolInstance libraryItemName="area" name="area"/></elements></DOMFrame></frames></DOMLayer></layers>')
        paint = ('<DOMShape><fills><FillStyle index="1"><SolidColor color="#ff0000" alpha="'+alpha+'"/></FillStyle></fills><edges><Edge fillStyle1="1" edges="!0 0|0 50|50 50|50 0|0 0"/></edges></DOMShape>')
        members = {"LIBRARY/unit.xml": raw, "LIBRARY/button.xml": symbol("button", paint, kind="button"),
                   "LIBRARY/area.xml": symbol("area")}
        _, rows, _ = inventory.inspect_project("flashswf/arts/test", "XFL", members)
        definitions = {inventory.parse(value).get("name"): inventory.parse(value) for value in members.values()}
        return raw, rows, definitions, rules

    def test_pure_legacy_is_physically_removed_but_area_unchanged(self):
        raw, rows, definitions, rules = self.asset()
        after, changes = retire_assets.mutate_xml(raw, rows, definitions, rules)
        root = inventory.parse(after)
        self.assertEqual(len(list(root.iter(inventory.Q + "DOMSymbolInstance"))), 1)
        self.assertEqual(next(root.iter(inventory.Q + "DOMSymbolInstance")).get("name"), "area")
        self.assertTrue(changes[0]["exclusive_layer_removed"])
        self.assertEqual(retire_assets.timeline_contract(inventory.parse(raw)), retire_assets.timeline_contract(root))

    def test_longest_empty_span_preserves_animation_length(self):
        raw, rows, definitions, rules = self.asset(longest=True)
        after, changes = retire_assets.mutate_xml(raw, rows, definitions, rules)
        self.assertEqual(len(list(inventory.parse(after).iter(inventory.Q + "DOMSymbolInstance"))), 0)
        self.assertFalse(changes[0]["exclusive_layer_removed"])
        self.assertEqual(retire_assets.timeline_contract(inventory.parse(raw)), retire_assets.timeline_contract(inventory.parse(after)))

    def test_visible_button_cannot_be_deleted(self):
        raw, rows, definitions, rules = self.asset(alpha="1")
        with self.assertRaisesRegex(ValueError, "Nontransparent paint"):
            retire_assets.mutate_xml(raw, rows, definitions, rules)

    def test_mixed_retains_native_button_and_self_hit(self):
        raw, rows, definitions, rules = self.asset(mixed=True)
        after, changes = retire_assets.mutate_xml(raw, rows, definitions, rules)
        root = inventory.parse(after)
        self.assertEqual(len(list(root.iter(inventory.Q + "DOMSymbolInstance"))), 2)
        script = next(root.iter(inventory.Q + "script")).text
        self.assertIn('gotoAndStop("被击")', script)
        self.assertNotIn("全鼠标控制", script)
        self.assertEqual(changes[0]["action"], "retain_self_hit")

    def test_unknown_mixed_script_is_not_touched(self):
        raw, rows, definitions, rules = self.asset(mixed=True)
        raw = raw.replace(b"gotoAndStop", b"customBehavior")
        _, rows, _ = inventory.inspect_project("flashswf/arts/test", "XFL", {
            "LIBRARY/unit.xml": raw, "LIBRARY/button.xml": symbol("button", kind="button")})
        after, changes = retire_assets.mutate_xml(raw, rows, definitions, rules)
        self.assertEqual(after, raw)
        self.assertEqual(changes, [])

    def test_archived_same_script_is_never_written(self):
        rule = next(iter(retire_assets.reviewed_rules().values()))
        row = {"project": "flashswf/unused/old.fla", "script": rule["before_script"],
               "legacy_markers": ["全鼠标控制"]}
        with tempfile.TemporaryDirectory() as directory, patch.object(inventory, "tracked", return_value=[]):
            result = retire_assets.execute(Path(directory), {"buttons": [row], "legacy_nonbutton_scripts": []},
                                            retire_assets.reviewed_rules(), apply=True)
            self.assertEqual(result["files"], [])
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_unreviewed_production_legacy_script_blocks_before_writes(self):
        source = 'on(press){if(_root.全鼠标控制){unexpectedBusiness();}}'
        row = {"project": "flashswf/arts/unreviewed", "member": "LIBRARY/unit.xml", "instance_index": 0,
               "script": source, "script_sha256": inventory.sha(source.encode()), "legacy_markers": ["全鼠标控制"]}
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "Unreviewed legacy Button"):
                retire_assets.execute(Path(directory), {"buttons": [row], "legacy_nonbutton_scripts": []},
                                        retire_assets.reviewed_rules(), apply=True)
            self.assertEqual(list(Path(directory).iterdir()), [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
