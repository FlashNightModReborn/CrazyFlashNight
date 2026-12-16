import argparse
import importlib
import json
import os
import struct
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import dressup_bake_guard as guard


class DressupGuardTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.stage = self.root / "stage"
        self.out = self.root / "output"
        for folder in (self.stage, self.out):
            (folder / "skins").mkdir(parents=True)
            for name in ("manifest.json", "report.json"):
                (folder / name).write_bytes((folder.name + name).encode())
        (self.stage / "skins/new.png").write_bytes(b"new-encoded-frame")
        (self.out / "skins/old.png").write_bytes(b"previous-encoded-frame")

    def test_legacy_drift_and_unrelated_selection(self):
        def tag(kind, data):
            return struct.pack("<H", (kind << 6) + len(data)) + data
        symbols = struct.pack("<HH", 1, 7) + b"skin\0"
        body = b"\x08\0\0\x18\x01\0" + tag(56, symbols) + tag(0, b"")
        (self.root / "skin.swf").write_bytes(b"FWS\x08" + struct.pack("<I", len(body) + 8) + body)
        entry = {"asset": {"swf": "skin.swf"},
                 "export": {"nestedAnimation": {"layers": [{"path": [4, 9]}]}}}
        manifest = {"skinKeys": {"skin": entry}}
        records = guard.source_audit(self.root, manifest, manifest, {"skin"})
        self.assertEqual([(r["previousRoots"], r["resolvedRoot"], r["reason"]) for r in records],
                         [([4], 7, "rootMismatch")])
        self.assertEqual(guard.source_audit(self.root, manifest, manifest, {"other"}), [])
        static = {"asset": entry["asset"], "export": {"uri": "a.png"}, "bakeProvenance": {"rootId": 4}}
        records = guard.source_audit(self.root, {"skinKeys": {"skin": static}}, manifest, {"skin"}, include_proven=True)
        self.assertEqual(records[0]["reason"], "rootMismatch")

    def test_metadata_only_preserves_unknown_but_rejects_rebinding(self):
        source = self.root / "source.swf"
        source.write_bytes(b"swf")
        entry = {"asset": {"swf": "source.swf"}, "export": {"uri": "old.png"}}
        existing = {"skinKeys": {"skin": entry}}
        guard.verify_retained_sources(self.root, existing, existing, {})
        with self.assertRaises(guard.Quarantined):
            guard.verify_retained_sources(self.root, existing, {"skinKeys": {}}, {})
        entry["bakeProvenance"] = {"source": "source.swf", "sourceSha256": guard.digest(source)}
        source.write_bytes(b"changed at same path")
        with self.assertRaises(guard.Quarantined):
            guard.verify_retained_sources(self.root, existing, existing, {})

    def test_source_helper_and_previous_image_changes_reject_publication(self):
        for filename in ("source.swf", "helper.py", "output/skins/old.png"):
            path = self.root / filename
            path.write_bytes(b"original")
            before = guard.snapshot([path])
            checks = []
            def verify():
                if checks:
                    path.write_bytes(b"edited while building")
                checks.append(True)
                guard.verify_snapshot(before)
            with self.assertRaisesRegex(ValueError, "inputs changed"):
                guard.promote(self.stage, self.out, "skins", verify)
            self.assertEqual((self.out / "manifest.json").read_bytes(), b"outputmanifest.json")
            self.assertFalse((self.out / "skins/new.png").exists())
            (self.stage / "skins/new.png").write_bytes(b"new-encoded-frame")

    def test_item_parser_enrolls_its_contents_and_glob_membership_before_read(self):
        baker = importlib.import_module("bake-dressup-offline")
        items = self.root / "data/items"
        items.mkdir(parents=True)
        consumed = items / "items.xml"
        content = '<items><item><name>Sample</name><use>刀</use><data><dressup>刀-Sample</dressup></data></item></items>'
        consumed.write_text(content, encoding="utf8")
        for change in ("edit", "create", "remove", "ignored"):
            with self.subTest(change=change):
                tracked = guard.BakeInputs([])
                with tracked.tracking():
                    parsed, _ = baker.load_items(self.root, ("男", "女"))
                self.assertIn("Sample", parsed)
                other = items / ("list.xml" if change == "ignored" else "new.xml")
                if change == "edit":
                    consumed.write_text(content + "\n", encoding="utf8")
                elif change == "remove":
                    consumed.unlink()
                else:
                    other.write_text("<items/>", encoding="utf8")
                if change == "ignored":
                    guard.verify_snapshot(tracked)
                else:
                    with self.assertRaisesRegex(ValueError, "input"):
                        guard.promote(self.stage, self.out, "skins", lambda: guard.verify_snapshot(tracked))
                    self.assertEqual((self.out / "manifest.json").read_bytes(), b"outputmanifest.json")
                consumed.write_text(content, encoding="utf8")
                other.unlink(missing_ok=True)

    def test_failure_at_manifest_restores_previous_release(self):
        old = self.out / "skins/old.png"
        retire = {"skins/old.png": guard.digest(old)}
        replace = os.replace
        def fail(source, target):
            if target == self.out / "manifest.json":
                raise OSError("injected manifest failure")
            return replace(source, target)
        with patch.object(guard.os, "replace", side_effect=fail), self.assertRaises(OSError):
            guard.promote(self.stage, self.out, "skins", lambda: None, retire)
        self.assertEqual((self.out / "report.json").read_bytes(), b"outputreport.json")
        self.assertEqual((self.out / "manifest.json").read_bytes(), b"outputmanifest.json")
        self.assertFalse((self.out / "skins/new.png").exists())
        self.assertFalse((self.out / ".dressup-publication.json").exists())
        self.assertEqual(old.read_bytes(), b"previous-encoded-frame")

    def test_bulk_selector_cannot_discard_conflicted_unselected_legacy_asset(self):
        old = {"covered": True, "asset": {"swf": "s.swf", "conflict": False}, "export": {"uri": "x.png"}}
        previous = {"skinKeys": {"legacy": old}}
        current = {"skinKeys": {"legacy": dict(old, asset={"swf": "s.swf", "conflict": True})}}
        with self.assertRaises(guard.Quarantined):
            guard.verify_retained_sources(self.root, previous, current, {}, rebuilding={"other"})
        # A named update retains the entire unrelated original entry.
        guard.verify_retained_sources(self.root, previous, current, {}, rebuilding={"other"}, scoped=True)

    def test_missing_asset_mode_rebuilds_after_helper_changes(self):
        baker = importlib.import_module("bake-dressup-offline")
        ffdec = self.root / "tools/ffdec/ffdec.jar"
        tool_files = guard.tool_files(self.root, ffdec)
        renderer = self.root / "launcher/web/modules/dressup-doll-renderer.js"
        for path in {*tool_files.values(), renderer}:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"initial tool")
        source = self.root / "s.swf"
        symbols = struct.pack("<HH", 1, 7) + b"skin\0"
        body = b"\x08\0\0\x18\x01\0" + struct.pack("<H", (56 << 6) + len(symbols)) + symbols + b"\0\0"
        source.write_bytes(b"FWS\x08" + struct.pack("<I", len(body) + 8) + body)
        tool_identity = {name: guard.digest(path) for name, path in tool_files.items()}
        tool_identity.update(Pillow=getattr(baker.Image, "__version__", None), webRenderer=guard.digest(renderer))
        metadata = {"covered": True, "asset": {"swf": "s.swf", "symbolName": "skin", "conflict": False}}
        proof = {"source": "s.swf", "sourceSha256": guard.digest(source), "rootId": 7,
                 "zoom": 2, "fps": 24, "staticStopPolicy": "auto", "toolSha256": guard.evidence_digest(tool_identity)}
        existing = {"skinKeys": {"skin": dict(metadata, export={"uri": "skins/old.png"},
                                                frames=[{"uri": "skins/old.png"}], bakeProvenance=proof)}}
        (self.out / "manifest.json").write_text(json.dumps(existing), encoding="utf8")
        args = argparse.Namespace(genders="both", tmp_dir="tmp/test", ffdec=str(ffdec), audit_nested_sources=False,
                                  expressions_only=False, basic_assets_only=False, export_assets=True, export_missing_assets=True,
                                  name=[], skip_basic_assets=True, expression_map=None, limit=0, no_write=True,
                                  zoom=2, fps=24, static_stop_policy="auto", ffdec_timeout_seconds=10, asset_dir="skins")
        for expected in (set(), {"skin"}):
            if expected:
                tool_files["asset_timeline_export.py"].write_bytes(b"new helper semantics")
            fresh = {"skinKeys": {"skin": dict(metadata)}, "items": {}}
            inputs = guard.snapshot({*tool_files.values(), renderer})
            with patch.object(baker, "build_manifest", return_value=(fresh, {"counts": {}})), \
                 patch.object(baker, "export_skin_assets", side_effect=RuntimeError("stop before FFDec")) as exporter, \
                 self.assertRaisesRegex(RuntimeError, "stop before FFDec"):
                baker.build_candidate(args, self.root, self.out, self.stage, inputs)
            self.assertEqual(exporter.call_args.args[8], expected)

    def test_postcommit_cleanup_only_retires_matching_exclusive_images(self):
        old = self.out / "skins/old.png"
        edited = self.out / "skins/edited.png"
        edited.write_bytes(b"modified by another writer")
        retire = {"skins/old.png": guard.digest(old), "skins/edited.png": "stale digest"}
        guard.promote(self.stage, self.out, "skins", lambda: None, retire)
        self.assertFalse(old.exists())
        self.assertEqual(edited.read_bytes(), b"modified by another writer")

    def test_interruption_after_manifest_keeps_new_referenced_bytes(self):
        replace = os.replace
        def interrupt(source, target):
            replace(source, target)
            if target == self.out / "manifest.json":
                raise KeyboardInterrupt
        with patch.object(guard.os, "replace", side_effect=interrupt), self.assertRaises(KeyboardInterrupt):
            guard.promote(self.stage, self.out, "skins", lambda: None)
        self.assertEqual((self.out / "manifest.json").read_bytes(), b"stagemanifest.json")
        self.assertEqual((self.out / "skins/new.png").read_bytes(), b"new-encoded-frame")
        self.assertEqual((self.out / "report.json").read_bytes(), b"stagereport.json")

    def test_changed_image_under_an_existing_uri_is_refused(self):
        (self.stage / "skins/old.png").write_bytes(b"different")
        with self.assertRaisesRegex(ValueError, "URI collision"):
            guard.promote(self.stage, self.out, "skins", lambda: None)
        self.assertEqual((self.out / "skins/old.png").read_bytes(), b"previous-encoded-frame")


if __name__ == "__main__":
    unittest.main()
