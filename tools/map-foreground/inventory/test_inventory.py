"""Self-contained adversarial source/identity tests; no game assets, Git or network."""
import hashlib
import io
import json
from pathlib import Path
import struct
import sys
import unittest
import warnings
import zipfile
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit import (AuditError, Inventory, WARLORD, digest, json_bytes, matrix, parse_xml,
                   read_zip_local, strip_comments, swf_inventory)
from source_sweep import sweep


class MemoryRepo:
    def __init__(self, files):
        self.files = {k: v.encode() if isinstance(v, str) else v for k, v in files.items()}
        self.paths = sorted(files)
        self.entries = {p: {"blob": hashlib.sha1(v or b"missing").hexdigest(), "mode": "100644"} for p, v in self.files.items()}
        self.reads = {}
        self.commit = "fixture-commit"
        self.tree = "fixture-tree"

    def read(self, path):
        value = self.files.get(path)
        self.reads[path] = {"path": path, "gitBlob": self.entries.get(path, {}).get("blob"),
                            "status": "read" if value is not None else "unavailable-git-object" if path in self.files else "not-in-tree"}
        if value is not None:
            self.reads[path].update(bytes=len(value), sha256=digest(value))
        return value


def zip_data(entries):
    stream = io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as z:
            for name, value in entries:
                z.writestr(name, value)
    return stream.getvalue()


def local_archive(entries, descriptor=False):
    out = bytearray()
    for name, value in entries:
        name = name.encode()
        raw = value.encode() if isinstance(value, str) else value
        compressed = zlib.compress(raw)[2:-4]
        crc = zlib.crc32(raw) & 0xffffffff
        flags = 0x800 | (8 if descriptor else 0)
        out += struct.pack("<IHHHHHIIIHH", 0x04034b50, 20, flags, 8, 0, 0, crc, len(compressed), len(raw), len(name), 0)
        out += name + compressed
        if descriptor:
            out += struct.pack("<IIII", 0x08074b50, crc, len(compressed), len(raw))
    out += b"PK\x01\x02broken-central-directory"
    return bytes(out)


def tag(code, payload=b""):
    n = len(payload)
    return struct.pack("<H", (code << 6) | (n if n < 63 else 63)) + (struct.pack("<I", n) if n >= 63 else b"") + payload


def swf(metadata=b"one", content=b"A", compressed=False, nested_bitmap=False):
    body = b"\x08\x00\x00\x1e\x01\x00"  # small RECT, rate, one frame
    body += tag(77, metadata) + tag(9, content)
    if nested_bitmap:
        body += tag(39, b"\x01\x00\x01\x00" + tag(20, b"bitmap") + tag(0))
    body += tag(1) + tag(0)
    return (b"CWS" if compressed else b"FWS") + b"\x08" + struct.pack("<I", len(body) + 8) + (zlib.compress(body) if compressed else body)


def symbol(name, body="<DOMShape/>", script="", imported=False):
    attrs = ' linkageImportForRS="true" linkageURL="external.swf"' if imported else ""
    return '<DOMSymbolItem name="' + name + '"' + attrs + '><timeline><DOMTimeline><layers><DOMLayer><frames><DOMFrame index="0"><elements>' + body + '</elements><Actionscript><script><![CDATA[' + script + ']]></script></Actionscript></DOMFrame></frames></DOMLayer></layers></DOMTimeline></timeline></DOMSymbolItem>'


def project_files(bitmap=False, unused_bitmap=False, missing=False, imported=False, escaped=False):
    stem = "flashswf/backgrounds/sample"
    library = "child&#038" if escaped else "child"
    escaped_xml = library.replace("&", "&amp;")
    files = {stem + ".swf": swf(), stem + "/sample.xfl": "PROXY-CS6",
             stem + "/DOMDocument.xml": '<DOMDocument><timelines><DOMTimeline><layers><DOMLayer><frames><DOMFrame index="0"><elements><DOMSymbolInstance libraryItemName="' + escaped_xml + '"/></elements></DOMFrame></frames></DOMLayer></layers></DOMTimeline></timelines></DOMDocument>'}
    if not missing:
        filename = "child&#038&#035038" if escaped else "child"
        files[stem + "/LIBRARY/" + filename + ".xml"] = symbol(escaped_xml, '<DOMShape><fills><BitmapFill bitmapPath="texture.png"/></fills></DOMShape>' if bitmap else "<DOMShape/>", imported=imported)
    if unused_bitmap:
        files[stem + "/LIBRARY/unused.xml"] = symbol("unused", '<DOMBitmapInstance libraryItemName="not-reachable.png"/>')
    return files


def warlord_files():
    prefix = "flashswf/levels/地图-军阀基地/"
    script = 'function 登记门旁沙袋深度(摆件:MovieClip, 策略:String):Void {摆件.__worldDepthDeclaration = {policy:策略, offset:偏移, priority:1}; _root.地图元件.登记深度(摆件, 策略, 偏移, 1);}\n'
    nodes = []
    for side in ("左", "右"):
        for i in (1, 2, 3):
            name = "门" + side + "沙袋" + str(i)
            policy = "WorldY" if i == 1 else "Foreground"
            script += '登记门旁沙袋深度(this.' + name + ', "' + policy + '");\n'
            nodes.append('<DOMSymbolInstance name="' + name + '" libraryItemName="素材/沙袋堆"><matrix><Matrix a="0.766891479492188" d="0.766891479492188" tx="5" ty="8"/></matrix></DOMSymbolInstance>')
    return {WARLORD: symbol("地图-军阀基地", "".join(nodes), script), prefix + "DOMDocument.xml": "<DOMDocument/>",
            prefix + "地图-军阀基地.xfl": "PROXY-CS6", prefix + "LIBRARY/素材/沙袋堆.xml": symbol("素材/沙袋堆"),
            "flashswf/levels/地图-军阀基地.swf": swf()}


class ArchiveTests(unittest.TestCase):
    def test_valid_zip_and_adobe_local_records_agree(self):
        entries = [("DOMDocument.xml", b"<DOMDocument/>"), ("LIBRARY/元件.xml", b"<DOMSymbolItem/>")]
        self.assertEqual(read_zip_local(zip_data(entries)), read_zip_local(local_archive(entries)))

    def test_identical_adobe_mimetype_duplicate_allowed(self):
        self.assertEqual(read_zip_local(local_archive([("mimetype", "a"), ("mimetype", "a")])), {"mimetype": b"a"})

    def test_conflicting_duplicate_denied(self):
        for factory in (zip_data, local_archive):
            with self.subTest(factory=factory.__name__), self.assertRaises(AuditError):
                read_zip_local(factory([("one", b"a"), ("one", b"b")]))

    def test_crc_and_descriptor_corruption_denied(self):
        raw = bytearray(local_archive([("one", b"hello")]))
        raw[14] ^= 1
        with self.assertRaises(AuditError):
            read_zip_local(bytes(raw))
        raw = local_archive([("one", b"hello")], descriptor=True)
        self.assertEqual(read_zip_local(raw)["one"], b"hello")
        raw = bytearray(raw)
        pos = raw.index(b"PK\x07\x08")
        raw[pos + 4] ^= 1
        with self.assertRaises(AuditError):
            read_zip_local(bytes(raw))

    def test_path_traversal_and_resource_bomb_denied(self):
        for path in ("../file", "..\\file", "C:\\file", "/file"):
            with self.subTest(path=path), self.assertRaises(AuditError):
                read_zip_local(zip_data([(path, "a")]))
        raw = bytearray(local_archive([("one", b"hello")]))
        struct.pack_into("<I", raw, 22, 1024 * 1024 * 1024)
        with self.assertRaises(AuditError):
            read_zip_local(bytes(raw))

    def test_adobe_windows_separator_normalized_without_extracting(self):
        for factory in (zip_data, local_archive):
            self.assertEqual(read_zip_local(factory([("LIBRARY/texture\\bitmap.png", b"png")])), {"LIBRARY/texture/bitmap.png": b"png"})
            with self.assertRaises(AuditError):
                read_zip_local(factory([("LIBRARY/a\\b", b"one"), ("LIBRARY/a/b", b"two")]))

    def test_xml_external_entities_are_not_loaded(self):
        with self.assertRaises(AuditError):
            parse_xml(b'<!DOCTYPE x [<!ENTITY p SYSTEM "file:///etc/passwd">]><x>&p;</x>')


class SwfTests(unittest.TestCase):
    def test_metadata_and_compression_not_content_drift(self):
        a = swf_inventory(swf(metadata=b"old"))
        b = swf_inventory(swf(metadata=b"new metadata", compressed=True))
        self.assertEqual(a["contentSha256WithoutTopMetadata"], b["contentSha256WithoutTopMetadata"])
        c = swf_inventory(swf(content=b"B"))
        self.assertNotEqual(a["contentSha256WithoutTopMetadata"], c["contentSha256WithoutTopMetadata"])

    def test_nested_bitmap_definitions_visible(self):
        self.assertEqual(swf_inventory(swf(nested_bitmap=True))["bitmapDefinitions"], 1)

    def test_truncation_and_trailing_data_rejected(self):
        raw = swf()
        for bad in (raw[:-1], raw + b"trailing"):
            with self.subTest(bad=bad[-5:]), self.assertRaises(AuditError):
                swf_inventory(bad)


class SourceClosureTests(unittest.TestCase):
    def test_unreachable_library_bitmap_not_called_reachable(self):
        inv = Inventory(MemoryRepo(project_files(unused_bitmap=True)))
        key = inv.source_closure("flashswf/backgrounds/sample.swf")
        self.assertTrue(inv.sources[key]["closed"])
        self.assertEqual(inv.sources[key]["bitmapDependencies"], [])
        self.assertEqual(len(inv.sources[key]["files"]), 2)

    def test_reachable_bitmap_is_mixed(self):
        inv = Inventory(MemoryRepo(project_files(bitmap=True)))
        source = inv.sources[inv.source_closure("flashswf/backgrounds/sample.swf")]
        self.assertEqual(source["vectorStatus"], "historical-mixed")
        self.assertEqual(source["bitmapDependencies"], ["texture.png"])

    def test_missing_reference_and_external_import_not_pure(self):
        for options in ({"missing": True}, {"imported": True}):
            inv = Inventory(MemoryRepo(project_files(**options)))
            source = inv.sources[inv.source_closure("flashswf/backgrounds/sample.swf")]
            self.assertFalse(source["closed"])
            self.assertEqual(source["vectorStatus"], "unknown")

    def test_adobe_filename_encoding_resolves_by_symbol_identity(self):
        inv = Inventory(MemoryRepo(project_files(escaped=True)))
        source = inv.sources[inv.source_closure("flashswf/backgrounds/sample.swf")]
        self.assertTrue(source["closed"])
        self.assertEqual(len(source["files"]), 2)

    def test_no_edit_source_is_explicit_unknown(self):
        inv = Inventory(MemoryRepo({"flashswf/backgrounds/no-source.swf": swf()}))
        source = inv.sources[inv.source_closure("flashswf/backgrounds/no-source.swf")]
        self.assertFalse(source["closed"])
        self.assertEqual(source["sourceKind"], "unknown")


class ConsumerTests(unittest.TestCase):
    def test_shared_sandbag_art_does_not_share_migration_authority(self):
        inv = Inventory(MemoryRepo(warlord_files()))
        inv.scan_warlord()
        decisions = [c["decision"] for c in inv.consumers.values()]
        self.assertEqual(decisions.count("candidate-unverified"), 4)
        self.assertEqual(decisions.count("retain"), 2)
        self.assertEqual(len({c["editableSource"] for c in inv.consumers.values()}), 1)
        self.assertTrue(all(c["takeover"] == "not-taken-over" for c in inv.consumers.values()))

    def test_missing_depth_contract_never_grants_candidate(self):
        files = warlord_files()
        files[WARLORD] = files[WARLORD].replace("priority:1", "priority:9")
        inv = Inventory(MemoryRepo(files))
        inv.scan_warlord()
        self.assertFalse(any(c["decision"] == "candidate-unverified" for c in inv.consumers.values()))
        self.assertIn("WARLORD_DEPTH_CONTRACT_DRIFT", [e["code"] for e in inv.issues])

    def test_duplicate_instance_is_reported(self):
        files = warlord_files()
        files[WARLORD] = files[WARLORD].replace('</elements>', '<DOMSymbolInstance name="门右沙袋2" libraryItemName="素材/沙袋堆"/></elements>', 1)
        inv = Inventory(MemoryRepo(files))
        inv.scan_warlord()
        self.assertIn("DUPLICATE_SCENE_INSTANCE", [e["code"] for e in inv.issues])

    def test_bitmap_source_blocks_same_layer_candidate(self):
        files = warlord_files()
        path = "flashswf/levels/地图-军阀基地/LIBRARY/素材/沙袋堆.xml"
        files[path] = symbol("素材/沙袋堆", '<DOMBitmapInstance libraryItemName="old.png"/>')
        inv = Inventory(MemoryRepo(files))
        inv.scan_warlord()
        self.assertTrue(all(c["decision"] == "retain" for c in inv.consumers.values()))

    def test_environment_default_worldy_not_y_threshold(self):
        inv = Inventory(MemoryRepo({}))
        inv.instance("guardrail", {"url": "fence.swf", "x": 0, "y": 99999}, "env.xml", ["room"], "env")
        self.assertEqual(inv.consumers["guardrail"]["depth"]["policy"], "WorldY")
        self.assertEqual(inv.consumers["guardrail"]["decision"], "retain")

    def test_explicit_parameters_override_translation_and_empty_parameters_safe(self):
        inv = Inventory(MemoryRepo({}))
        inv.instance("one", {"x": 2, "y": 3, "Parameters": {"_x": 8, "_y": 9}}, "x", [], "x")
        inv.instance("two", {"x": 2, "y": 3, "Parameters": ""}, "x", [], "x")
        self.assertEqual(inv.consumers["one"]["matrix"][-2:], [8, 9])
        self.assertEqual(inv.consumers["two"]["matrix"][-2:], [2, 3])

    def test_environment_override_replaces_actual_consumers(self):
        inv = Inventory(MemoryRepo({}))
        inv.environments["env"] = {"id": "env", "key": "map.swf", "source": "stage_environment.xml", "instances": [{"url": "old.swf"}],
                                   "skyboxes": [{"url": "old.swf", "SpeedRate": 4}], "doors": [], "lights": []}
        inv.room("r", source="stage.xml", background="flashswf/backgrounds/map.swf", environmentOverride={
            "Instances": {"Instance": {"url": "new.swf"}}, "Skybox": {"url": "new.swf", "SpeedRate": 8}})
        inv.link_environments()
        self.assertEqual(inv.consumers["env:instance:0"]["reachableRooms"], [])
        self.assertEqual(inv.consumers["env:skybox:0"]["reachableRooms"], [])
        self.assertEqual(inv.consumers["r:environment:instance:0"]["reachableRooms"], ["r"])
        self.assertEqual(inv.consumers["r:environment:skybox:0"]["resource"], "flashswf/skybox/new.swf")

    def test_base_scene_prefix_is_a_loader_binding_not_foreground_authority(self):
        inv = Inventory(MemoryRepo({}))
        inv.environments["env"] = {"id": "env", "key": "房间", "source": "scene_environment.xml", "instances": [{"Identifier": "clip"}],
                                   "skyboxes": [], "doors": [], "lights": []}
        inv.room("r", source="map.json", scene="基地场景-房间")
        inv.link_environments()
        self.assertEqual(inv.consumers["env:instance:0"]["reachableRooms"], ["r"])
        self.assertEqual(inv.consumers["env:instance:0"]["decision"], "retain")

    def test_unavailable_catalogue_is_reportable_without_admission(self):
        source = "data/environment/foreground/source.json"
        for value in (None, "{", "null", "{}", "[]", '{"assets":[],"profiles":[],"retained":false}'):
            with self.subTest(value=value):
                inv = Inventory(MemoryRepo({} if value is None else {source: value}))
                inv.consumer("old", kind="cf6-layer", decision="candidate-unverified", reachableRooms=["r"])
                inv.scan_optional()
                self.assertEqual(inv.optional_sources, [])
                self.assertEqual(inv.consumers["old"]["decision"], "retain")
                self.assertIn("FOREGROUND_CONFIG_UNAVAILABLE", [e["code"] for e in inv.issues if e["severity"] == "error"])

    def test_four_native_profiles_and_92style_isolation(self):
        config = {"profiles": [{"id": p, "template": "static"} for p in ("campus", "concert", "riot", "overpass")], "assets": [], "retained": []}
        inv = Inventory(MemoryRepo({"data/environment/foreground/source.json": json.dumps(config)}))
        for index, name in enumerate(("campus", "concert", "riot", "overpass", None, None)):
            inv.room(str(index), source="fixture.xml", optionalProfile=name, background="same-name-gk24.swf")
        inv.scan_optional()
        self.assertEqual(len(inv.consumers), 4)
        self.assertTrue(all(c["takeover"] == "not-a-legacy-takeover" for c in inv.consumers.values()))

    def test_optional_profile_cannot_adopt_retained_art(self):
        config = {"profiles": [{"id": "wrong", "items": [{"asset": "fixed"}]}], "assets": [{"id": "fixed", "semantics": "retained-flash"}], "retained": []}
        inv = Inventory(MemoryRepo({"data/environment/foreground/source.json": json.dumps(config)}))
        inv.room("r", source="fixture", optionalProfile="wrong")
        inv.scan_optional()
        self.assertIn("OPTIONAL_OWNERSHIP_VIOLATION", [e["code"] for e in inv.issues])

    def test_retained_content_drift_rejects_candidate(self):
        config = {"profiles": [], "assets": [{"id": "art", "contentSha256": "a" * 64}], "retained": [{"asset": "art", "consumers": [{"route": "historical", "map": "A03", "url": "old.swf", "x": 0, "y": 0, "scale": 1}]}]}
        inv = Inventory(MemoryRepo({"data/environment/foreground/source.json": json.dumps(config)}))
        inv.consumer("c", kind="cf6-layer", route="historical", map="A03", resource="old.swf", semantic="fixed-occlusion", placement={"x": 0, "y": 0}, matrix=[1, 0, 0, 1, 0, 0], decision="candidate-unverified")
        inv.assets["old.swf"] = {"swf": {"contentSha256WithoutTopMetadata": "b" * 64}}
        inv.scan_optional()
        self.assertEqual(inv.consumers["c"]["decision"], "retain")
        self.assertIn("RETAINED_CONTENT_DRIFT", [e["code"] for e in inv.issues])


class SweepAndDeterminismTests(unittest.TestCase):
    def test_full_sweep_counts_unused_source_without_granting_ownership(self):
        inv = Inventory(MemoryRepo(project_files(unused_bitmap=True)))
        result = sweep(inv)
        self.assertEqual(result["summary"]["backgroundSourceCount"], 1)
        self.assertEqual(result["summary"]["allAuthoredXmlRead"], 3)
        self.assertEqual(result["projects"][0]["bitmapInstancesAuthored"], 1)
        self.assertEqual(result["sceneObjects"], [])

    def test_unavailable_object_retains_denominator(self):
        files = project_files()
        files["flashswf/backgrounds/sample/LIBRARY/child.xml"] = None
        inv = Inventory(MemoryRepo(files))
        result = sweep(inv)
        self.assertEqual(result["summary"]["allAuthoredXmlExpected"], 2)
        self.assertEqual(result["summary"]["allAuthoredXmlRead"], 1)
        self.assertEqual(result["projects"][0]["inspection"], "read-partial")

    def test_stable_source_sweep_bytes_on_repeated_and_reordered_inputs(self):
        files = project_files(unused_bitmap=True)
        a = sweep(Inventory(MemoryRepo(files)))
        b = sweep(Inventory(MemoryRepo(dict(reversed(list(files.items()))))))
        self.assertEqual(json_bytes(a), json_bytes(b))

    def test_comment_stripping_keeps_lines_and_strings(self):
        source = 'var path="https://x"; // attachMovie("bad")\n/*a\nb*/ loadClip(path);'
        clean = strip_comments(source)
        self.assertEqual(source.count("\n"), clean.count("\n"))
        self.assertNotIn("attachMovie", clean)
        self.assertIn('"https://x"', clean)
        self.assertIn("loadClip", clean)


if __name__ == "__main__":
    unittest.main()
