"""Offline tests of source/receipt tools. Synthetic traces are NOT native evidence."""
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import http.client
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def module(name):
    spec = importlib.util.spec_from_file_location("cfn514_" + name, HERE / "hurtbox_native" / (name + ".py"))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


prepare = module("prepare")
parser = module("parse_trace")
collector = module("collect")
e03 = module("prepare_e03")
live = module("parse_live")
RUN = "synthetic-parser-test-only"
SOURCE_COMMIT = subprocess.check_output(["git", "-C", str(REPO), "rev-parse", "HEAD"], text=True).strip()


def serialize(rows):
    return "\n".join("CFN514\t" + "\t".join(str(key) + "=" + str(value) for key, value in
        {"run": RUN, "seq": i + 1, **row}.items()) for i, row in enumerate(rows)) + "\n"


def synthetic_rows():
    rows = [{"kind": "start", "tick": 0, "suite": "CFN-514-E01-E02", "playerVersion": "WIN 20,0,0,1",
             "isDebugger": "false", "movieUrl": "file:///synthetic/not-native.swf"}]
    for case in sorted(parser.E01_CASES):
        a, d = parser.E01_DIAGONALS[case]
        sample = {"kind": "sample", "tick": 0, "experiment": "E01", "case": case, "phase": "after-placement",
                  "manExists": "true", "manRotation": 180, "manXScale": 100, "manYScale": -100,
                  "manA": a, "manB": 0, "manC": 0, "manD": d, "manTx": 0, "manTy": 0,
                  "manXMin": -12.5, "manXMax": 12.5, "manYMin": -23.4, "manYMax": 1.6}
        rows += [sample, {"kind": "assert", "tick": 0, "test": "matrix-diagonal", "case": case, "status": "PASS"}]
    for tick in range(1, 33):
        state_id = (tick - 1) // 4
        state = parser.STATES[state_id]
        for variant in parser.VARIANTS:
            for face in (0, 1):
                case = variant + "-" + str(face)
                unit_id = parser.VARIANTS.index(variant) * 2 + face + 1
                sample = {"kind": "sample", "tick": tick, "experiment": "E02", "case": case,
                    "variant": variant, "state": state, "unitFrame": state_id + 1, "unitId": unit_id,
                    "unitX": 0, "unitY": 0, "areaExists": "true", "areaId": unit_id + 100,
                    "areaRotation": 30 if state == "thrown" and variant == "scoped" else 0,
                    "areaA": 1, "areaB": 0, "areaC": 0, "areaD": 1, "areaXMin": -25, "areaXMax": 25,
                    "areaYMin": -128, "areaYMax": 9, "cacheLeft": -25, "cacheRight": 25, "cacheTop": -128, "cacheBottom": 9,
                    "manExists": "false" if state == "missingMan" else "true",
                    "manId": unit_id + 200, "manFrame": 1, "manRotation": 0, "manXScale": 100, "manYScale": 100,
                    "manA": 1, "manB": 0, "manC": 0, "manD": 1, "manTx": 88.6, "manTy": -170.1,
                    "manXMin": 76.1, "manXMax": 101.1, "manYMin": -193.5, "manYMax": -168.5}
                sample.update(direction=-100 if face else 100)
                if state in ("mirror", "replacement"):
                    sample.update(manA=-1, manXScale=-100)
                if state == "replacement":
                    sample.update(manId=unit_id + 300)
                if state == "thrown":
                    sample.update(manA=0.8660254, manD=0.8660254, manB=0.5, manC=-0.5, manRotation=30)
                for phase in ("root-before-cache", "root-after-cache"):
                    rows.append({**sample, "phase": phase})
                if variant in ("legacy", "zeroDiagnostic") or variant == "scoped" and state == "thrown":
                    for phase in ("clip-before", "clip-after"):
                        rows.append({**sample, "phase": phase})
                if state != "missingMan":
                    rows.append({"kind": "assert", "tick": tick, "test": "production-cache-exact", "case": case, "status": "PASS"})
    rows.append({"kind": "complete", "tick": 32, "status": "PASS", "assertions": 240, "failures": 0, "gameplayStatus": "NOT_RUN"})
    return rows


class NativeSourceTests(unittest.TestCase):
    def test_published_tiger_and_throw_control_keep_only_throw_sync(self):
        from hurtbox_source import parse_xml
        from hurtbox_swf import scan_swf
        owner = "flashswf/arts/things5"
        swf = scan_swf(REPO / (owner + ".swf"))
        self.assertFalse(swf["errors"])
        for linkage in ("敌人-方舟兽王虎", "敌人-方舟兽王"):
            path = owner + "/LIBRARY/" + linkage + ".xml"
            item = parse_xml((REPO / path).read_bytes(), path, owner)
            findings = [f for u in item["units"] for f in u["findings"]]
            self.assertEqual([(f["category"], list(f["interval"])) for f in findings], [("C", [95, 104])])
            bound = [f for f in swf["findings"] if linkage in f["linkages"]]
            self.assertEqual([(f["category"], f["start"], f["end"], f["events"]) for f in bound],
                             [("C", 95, 104, ["enterFrame"])])

    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.output = Path(cls.temp.name) / "run"
        cls.files = prepare.build(REPO, cls.output, RUN, 25140)

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_exact_transparent_chain_and_outer_area_scale(self):
        ns = {"x": prepare.NS}
        shape = ET.fromstring(self.files["movie/LIBRARY/HurtShape.xml"])
        self.assertEqual(shape.get("symbolType"), "graphic")
        self.assertEqual(shape.find(".//x:SolidColor", ns).get("alpha"), "0")
        source = ET.parse(REPO / "flashswf/arts/things5/LIBRARY/Symbol 22.xml").getroot()
        self.assertEqual(shape.find(".//x:Edge", ns).attrib, source.find(".//x:Edge", ns).attrib)
        area = ET.fromstring(self.files["movie/LIBRARY/HurtArea.xml"])
        child = area.find(".//x:DOMSymbolInstance", ns)
        self.assertEqual(child.get("symbolType"), "graphic")
        self.assertEqual(child.get("libraryItemName"), "HurtShape")
        unit = ET.fromstring(self.files["movie/LIBRARY/Unit_legacy.xml"])
        outer = next(x for x in unit.iter("{" + prepare.NS + "}DOMSymbolInstance") if x.get("name") == "area")
        self.assertEqual(outer.find("x:matrix/x:Matrix", ns).attrib,
                         {"a": "2.11715698242188", "d": "5.48651123046875"})

    def test_scoped_throw_interval_and_blank_man_negative_control(self):
        q = lambda n: "{" + prepare.NS + "}" + n
        unit = ET.fromstring(self.files["movie/LIBRARY/Unit_scoped.xml"])
        layers = {x.get("name"): x for x in unit.iter(q("DOMLayer"))}
        frames = list(layers["area"].iter(q("DOMFrame")))
        self.assertEqual([(int(f.get("index")), int(f.get("duration"))) for f in frames], [(0, 3), (3, 1), (4, 4)])
        self.assertFalse(any("enterFrame" in (s.text or "") for s in frames[0].iter(q("script"))))
        self.assertTrue(any("_parent.man._rotation" in (s.text or "") for s in frames[1].iter(q("script"))))
        self.assertFalse(any("enterFrame" in (s.text or "") for s in frames[2].iter(q("script"))))
        man_frames = list(layers["man"].iter(q("DOMFrame")))
        self.assertEqual(len(list(man_frames[5].iter(q("DOMSymbolInstance")))), 0)
        self.assertEqual(next(man_frames[6].iter(q("DOMSymbolInstance"))).get("libraryItemName"), "ManReplacement")

    def test_bom_macro_closure_and_no_swf(self):
        self.assertFalse(any(name.lower().endswith(".swf") for name in self.files))
        self.assertIn("macros/FLAG_PIERCE.as", self.files)
        for name in ("Probe.as", "LiveProbe.as", "E03Adapter.as"):
            data = (HERE / "hurtbox_native" / name).read_bytes()
            self.assertEqual(data[:3], b"\xef\xbb\xbf")
            self.assertNotEqual(data[3:6], b"\xef\xbb\xbf")
        manifest = json.loads(self.files["source-manifest.json"])
        self.assertEqual(manifest["native_status"], "NOT_RUN")
        self.assertFalse(manifest["swf_written"])
        self.assertIn("scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Collider/AABBCollider.as", manifest["input_sha256"])

    def test_deterministic_and_portable_materialization(self):
        self.assertEqual(self.files, prepare.build(REPO, self.output, RUN, 25140))
        other = prepare.build(REPO, Path(self.temp.name) / "other" / "deep", RUN, 25140)
        for name in self.files:
            if name not in ("movie/PublishSettings.xml", "source-manifest.json"):
                self.assertEqual(self.files[name], other[name], name)

    def test_invalid_run_identifier_rejected(self):
        with self.assertRaises(ValueError):
            prepare.build(REPO, self.output, "path/escape", 25140)


class NativeReceiptTests(unittest.TestCase):
    def test_complete_synthetic_parser_positive_control_only(self):
        result = parser.analyze(serialize(synthetic_rows()), RUN)
        self.assertEqual(result["status"], "PASS", result["errors"])
        self.assertEqual(result["gameplay_status"], "NOT_RUN")
        self.assertEqual(result["gemini_timeline_decomposition"]["status"], "SUPPORTED")

    def test_gemini_refutation_is_valid_observation(self):
        rows = synthetic_rows()
        mirror = next(r for r in rows if r.get("experiment") == "E01" and r.get("case") == "timeline-1")
        mirror.update(manRotation=0, manXScale=-100, manYScale=100)
        result = parser.analyze(serialize(rows), RUN)
        self.assertEqual(result["status"], "PASS", result["errors"])
        self.assertEqual(result["gemini_timeline_decomposition"]["status"], "REFUTED")

    def test_invalid_E01_input_cannot_claim_gemini_refutation(self):
        for field, value in (("manRotation", "undefined"), ("manA", 99)):
            rows = synthetic_rows()
            next(r for r in rows if r.get("case") == "timeline-1" and r.get("kind") == "sample")[field] = value
            result = parser.analyze(serialize(rows), RUN)
            self.assertNotEqual(result["status"], "PASS")
            self.assertEqual(result["gemini_timeline_decomposition"]["status"], "INCONCLUSIVE")


    def test_incomplete_duplicate_foreign_and_malformed_traces(self):
        text = serialize(synthetic_rows())
        cases = ["", text.rsplit("\n", 2)[0], text + text.splitlines()[-1], text.replace("run=" + RUN, "run=foreign", 1),
                 text.replace("\ttick=0", "\ttick=bad", 1)]
        for value in cases:
            with self.subTest(value=value[:80]):
                self.assertEqual(parser.analyze(value, RUN)["status"], "INCONCLUSIVE")

    def test_missing_case_or_clip_event_does_not_pass(self):
        rows = synthetic_rows()
        for dropped in ("clip-before", "root-after-cache", "after-placement"):
            values = [r for r in rows if r.get("phase") != dropped]
            self.assertEqual(parser.analyze(serialize(values), RUN)["status"], "INCONCLUSIVE")

    def test_wrong_player_and_missing_getter_do_not_pass(self):
        rows = synthetic_rows()
        rows[0]["playerVersion"] = "WIN 11,3,0,0"
        self.assertEqual(parser.analyze(serialize(rows), RUN)["status"], "INCONCLUSIVE")
        rows = synthetic_rows()
        del next(r for r in rows if r.get("experiment") == "E01")["manRotation"]
        self.assertEqual(parser.analyze(serialize(rows), RUN)["status"], "INCONCLUSIVE")

    def test_native_positive_scales_do_not_hide_half_turn(self):
        rows = synthetic_rows()
        next(r for r in rows if r.get("case") == "timeline-1")["manYScale"] = 100
        report = parser.analyze(serialize(rows), RUN)
        self.assertEqual(report["timeline_half_turn"], "OBSERVED")
        self.assertEqual(report["gemini_timeline_decomposition"]["status"], "REFUTED")

    def test_raw_cache_mismatch_overrides_claimed_pass(self):
        rows = synthetic_rows()
        row = next(r for r in rows if r.get("phase") == "root-after-cache")
        row["cacheTop"] = 1000
        result = parser.analyze(serialize(rows), RUN)
        self.assertEqual(result["status"], "FAIL")
        self.assertTrue(any(r.get("test") == "raw-cache-getRect-agreement" for r in result["assertions"]["failures"]))

    def test_E02_missing_identity_getter_or_case_identity_collision_does_not_pass(self):
        for field in ("manId", "areaId", "manRotation", "manA", "manYMin"):
            rows = synthetic_rows()
            del next(r for r in rows if r.get("experiment") == "E02" and r.get("tick") == 4
                     and r.get("phase") == "root-after-cache")[field]
            self.assertEqual(parser.analyze(serialize(rows), RUN)["status"], "INCONCLUSIVE", field)
        rows = synthetic_rows()
        for row in rows:
            if row.get("experiment") == "E02":
                row["unitId"] = 1
        self.assertEqual(parser.analyze(serialize(rows), RUN)["status"], "INCONCLUSIVE")

    def test_early_child_identity_initialization_order_is_not_assumed(self):
        rows = synthetic_rows()
        for row in rows:
            if row.get("experiment") == "E02" and row.get("tick") == 1:
                row["areaId"] = "undefined"
                row["manId"] = "undefined"
        result = parser.analyze(serialize(rows), RUN)
        self.assertEqual(result["status"], "PASS", result["errors"])

    def test_wrong_settled_input_is_not_a_valid_observation(self):
        for state, field, bad in (("mirror", "manA", 1), ("normal", "direction", 100),
                                  ("missingMan", "manExists", "true"), ("replacement", "manId", 202),
                                  ("thrown", "manC", 0), ("restoreReplacement", "manTx", 0)):
            rows = synthetic_rows()
            row = next(r for r in rows if r.get("phase") == "root-after-cache" and r["case"] == "legacy-1"
                       and r["state"] == state and r["tick"] % 4 == 0)
            row[field] = bad
            self.assertEqual(parser.analyze(serialize(rows), RUN)["status"], "INCONCLUSIVE", (state, field))

    def test_raw_E01_matrix_mismatch_overrides_claimed_pass(self):
        rows = synthetic_rows()
        next(r for r in rows if r.get("experiment") == "E01")["manA"] = 99
        result = parser.analyze(serialize(rows), RUN)
        self.assertEqual(result["status"], "FAIL")
        self.assertTrue(any(r.get("test") == "raw-E01-input-matrix" for r in result["assertions"]["failures"]))

    def test_missing_trace_cli_emits_inconclusive_receipt(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "report.json"
            result = subprocess.run([sys.executable, "-B", str(HERE / "hurtbox_native/parse_trace.py"),
                "--trace", str(Path(temp) / "missing.txt"), "--run-id", RUN, "--out", str(output)],
                capture_output=True, text=True, check=False)
            report = json.loads(output.read_text())
        self.assertEqual(result.returncode, 3, result.stderr)
        self.assertEqual(report["status"], "INCONCLUSIVE")
        self.assertTrue(any("trace unreadable" in error for error in report["errors"]))

    def test_lost_legal_rotation_and_exit_reset_fail(self):
        for state in ("thrown", "exitThrown"):
            rows = synthetic_rows()
            for row in rows:
                if row.get("case") == "scoped-0" and row.get("state") == state:
                    row["areaRotation"] = 0 if state == "thrown" else 30
            self.assertEqual(parser.analyze(serialize(rows), RUN)["status"], "FAIL")

    def test_missing_native_identity_downgrades_result(self):
        result = parser.analyze(serialize(synthetic_rows()), RUN)
        with tempfile.TemporaryDirectory() as temp:
            parser.validate_identity(Path(temp), result)
        self.assertEqual(result["status"], "INCONCLUSIVE")


class E03OverlayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Exercise the clean-baseline gate even while the real XFL candidate is uncommitted.
        cls.source = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.source.cleanup)
        cls.repo = Path(cls.source.name)
        probe = e03.build(REPO, RUN, "cf7_agent_514_test", "candidate", "tiger-a1-discharge", SOURCE_COMMIT, 25141)
        inputs = json.loads(probe["overlay-manifest.json"])["original_sha256"]
        for relative in inputs:
            target = cls.repo / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((REPO / relative).read_bytes())
        def git(*args):
            return subprocess.check_output(["git", "-c", "core.autocrlf=false", *args], cwd=cls.repo)
        git("init", "-q")
        git("add", ".")
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "E03 fixture")
        cls.commit = git("rev-parse", "HEAD").decode().strip()

    def test_dirty_baseline_rejected_even_for_parseable_assets(self):
        path = self.repo / "flashswf/arts/things5/LIBRARY/敌人-方舟兽王虎.xml"
        original = path.read_bytes()
        try:
            path.write_bytes(original + b"\n")
            with self.assertRaisesRegex(ValueError, "tracked changes"):
                e03.build(self.repo, RUN, "cf7_agent_514_test", "baseline", "tiger-a1-discharge", self.commit, 25141)
        finally:
            path.write_bytes(original)

    def test_exact_disposable_hooks_geometry_and_production_bytes_unchanged(self):
        files = e03.build(self.repo, RUN, "cf7_agent_514_test", "baseline", "tiger-a1-discharge",
                          self.commit, 25141)
        manifest = json.loads(files["overlay-manifest.json"])
        self.assertEqual(manifest["status"], "NOT_INTEGRATED_NOT_RUN")
        self.assertFalse(manifest["compiled"])
        self.assertEqual(len(manifest["windows"]), 8)
        self.assertEqual(len({window["run_id"] for window in manifest["windows"]}), 8)
        self.assertFalse(any(name.endswith(".swf") for name in files))
        import hashlib
        for relative, digest in manifest["original_sha256"].items():
            self.assertEqual(hashlib.sha256((REPO / relative).read_bytes()).hexdigest(), digest)
        self.assertEqual(sum(h["hook"] == "refresh-owner" for h in manifest["hooks"]), 13)
        asset = "flashswf/arts/things5/LIBRARY/敌人-方舟兽王虎.xml"
        q = lambda n: "{" + prepare.NS + "}" + n
        before = ET.fromstring((REPO / asset).read_bytes())
        after = ET.fromstring(files["overlay/" + asset])
        self.assertEqual([node.attrib for node in before.iter(q("Matrix"))], [node.attrib for node in after.iter(q("Matrix"))])
        self.assertEqual([node.attrib for node in before.iter(q("DOMFrame"))], [node.attrib for node in after.iter(q("DOMFrame"))])
        for name, raw in files.items():
            if name.endswith(".as"):
                self.assertTrue(raw.startswith(b"\xef\xbb\xbf"), name)
                self.assertFalse(raw.startswith(b"\xef\xbb\xbf\xef\xbb\xbf"), name)
        queue = next(raw.decode("utf-8-sig") for name, raw in files.items() if name.endswith("BulletQueueProcessor.as"))
        self.assertIn('"after-hit-and-damage", bullet, shooter, cfn514HpBefore, actualHit, damageResult, dodgeState', queue)
        self.assertIn('"before-hit-test"', queue)
        for label in ("projectile-scan", "reject-window", "reject-marker", "reject-lifecycle",
                      "reject-z", "reject-aabb", "reject-polygon"):
            self.assertEqual(queue.count('"' + label + '"'), 1)
        boss = files["overlay/flashswf/arts/things5/LIBRARY/敌人-方舟兽王.xml"].decode()
        self.assertLess(boss.index('"state-exit"'), boss.index("this.gotoAndStop(新状态名);"))
        self.assertLess(boss.index("this.gotoAndStop(新状态名);"), boss.index('"state-enter-requested"'))

    def test_player_slot_or_undeclared_case_is_rejected(self):
        for slot, case in (("my_player", "tiger-a1-discharge"), ("cf7_agent_514_test", "invented-case")):
            with self.assertRaises(ValueError):
                e03.build(REPO, RUN, slot, "baseline", case, SOURCE_COMMIT, 25141)

    def test_external_candidate_retirement_and_source_identity_fail_closed(self):
        files = e03.build(self.repo, RUN, "cf7_agent_514_test", "baseline", "tiger-a1-discharge", self.commit, 25141)
        manifest = json.loads(files["overlay-manifest.json"])
        self.assertEqual(manifest["source_identity"]["status"], "HEAD_MATCH")
        with self.assertRaises(ValueError):
            e03.build(REPO, RUN, "cf7_agent_514_test", "baseline", "tiger-a1-discharge", "0" * 40, 25141)
        with tempfile.TemporaryDirectory() as temp:
            copied = Path(temp)
            for relative in manifest["original_sha256"]:
                destination = copied / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes((REPO / relative).read_bytes())
            asset = copied / "flashswf/arts/things5/LIBRARY/敌人-方舟兽王虎.xml"
            asset.write_bytes(asset.read_bytes().replace(b"this._rotation = _parent.man._rotation;", b""))
            candidate = e03.build(copied, RUN, "cf7_agent_514_test", "candidate", "tiger-a1-discharge", SOURCE_COMMIT, 25141)
            receipt = json.loads(candidate["overlay-manifest.json"])
            self.assertEqual(receipt["source_identity"]["status"], "UNVERIFIED_NO_GIT")
            self.assertTrue(any(hook["hook"] == "candidate-has-no-original-sync-to-observe" for hook in receipt["hooks"]))
            self.assertNotIn(b"this._rotation = _parent.man._rotation;", candidate["overlay/flashswf/arts/things5/LIBRARY/敌人-方舟兽王虎.xml"])
            with self.assertRaises(ValueError):
                e03.build(copied, RUN, "cf7_agent_514_test", "baseline", "tiger-a1-discharge", SOURCE_COMMIT, 25141)

    def test_legal_rotation_controls_keep_their_real_source_owner(self):
        for unit, owner in (("敌人-方舟兽王", "things5"), ("敌人-军阀将军", "things3")):
            files = e03.build(REPO, RUN, "cf7_agent_514_test", "baseline", "legal-thrown-negative-control",
                              SOURCE_COMMIT, 25141, unit)
            manifest = json.loads(files["overlay-manifest.json"])
            self.assertIn("overlay/flashswf/arts/" + owner + "/LIBRARY/" + unit + ".xml", files)
            self.assertEqual(manifest["asset_targets"], [{"xfl":"flashswf/arts/" + owner + "/" + owner + ".xfl", "swf":"flashswf/arts/" + owner + ".swf"}])



class LiveReceiptTests(unittest.TestCase):
    def fixture(self):
        manifest = {"schema":"cfn514-e03-overlay.v1", "variant":"baseline", "source_commit":SOURCE_COMMIT,
                    "windows":[{"run_id":RUN, "case_id":"tiger-a1-discharge", "unit_type":"敌人-方舟兽王虎"}],
                    "hooks":[{"path":"/敌人-方舟兽王虎.xml", "hook":"original-rotation-sync-before-after", "matches":1}]}
        common = {"case":"tiger-a1-discharge", "variant":"baseline", "tick":1}
        rows = [{**common, "kind":"live-start", "playerVersion":"WIN 20,0,0,1",
                 "sourceCommit":SOURCE_COMMIT, "movieUrl":"file:///synthetic/not-native.swf"}]
        for phase in ("observer-frame", "state-exit", "before-cache-update", "after-cache-update",
                      "before-area-enterFrame", "after-area-enterFrame", "queue-cache-ready", "before-hit-test", "after-hit-and-damage"):
            row = {**common, "kind":"live-sample", "phase":phase, "unitId":1, "worldId":2,
                "unitType":"敌人-方舟兽王虎", "unitHeight":185, "unitLevel":40, "unitXScale":100,
                "unitYScale":100, "unitRotation":0, "unitFrame":39, "unitX":100, "unitY":200, "unitZ":200,
                "state":"a1", "direction":"左", "manPresent":"false", "areaPresent":"true",
                "cacheLeft":10, "cacheRight":20, "cacheTop":30, "cacheBottom":40,
                "projectileId":3, "projectileName":"undefined", "attackKind":"透明子弹", "sourceZ":200,
                "muzzleWorldY":140, "hpBefore":1000, "hpAfter":990, "observedDamage":10,
                "observedHit":"true", "damageDodgeStatus":"HIT", "damageResultNull":"false"}
            row.update({"area" + key:value for key, value in {"Id":4, "Rotation":0, "XScale":100, "YScale":100,
                        "A":1, "B":0, "C":0, "D":1, "Tx":0, "Ty":0, "XMin":10, "XMax":20, "YMin":30, "YMax":40}.items()})
            rows.append(row)
        rows.append({**common, "kind":"live-complete", "samples":9, "status":"INCONCLUSIVE",
                     "reason":"bounded-window-complete-review-required"})
        return manifest, rows

    def test_live_raw_summary_never_promotes_native_acceptance(self):
        manifest, rows = self.fixture()
        result = live.summarize(serialize(rows), manifest, RUN)
        self.assertEqual(result["errors"], [])
        self.assertEqual(result["hit_counts"]["actual_hit"], 1)
        self.assertEqual(result["settlements"][0]["calculated_hp_delta"], 10)
        self.assertEqual(result["observation_integrity"], "RAW_COMPLETE_IDENTITY_PENDING")
        self.assertEqual(result["status"], "INCONCLUSIVE")
        self.assertEqual(result["native_acceptance"], "PENDING")

    def test_live_foreign_identity_missing_phase_and_false_damage_are_visible(self):
        manifest, rows = self.fixture()
        rows[-2]["observedDamage"] = 900
        rows[2]["worldId"] = 99
        rows = [row for row in rows if row.get("phase") != "before-hit-test"]
        rows[-1]["samples"] = 8
        result = live.summarize(serialize(rows), manifest, RUN)
        self.assertTrue(any("HP delta" in error for error in result["errors"]))
        self.assertTrue(any("token changed" in error for error in result["errors"]))
        self.assertIn("unobserved phase: before-hit-test", result["missing_evidence"])
        self.assertEqual(result["phase_coverage"], "INCOMPLETE")
        self.assertEqual(live.summarize(serialize(rows), manifest, "foreign")["status"], "INCONCLUSIVE")

    def test_rejection_is_bound_to_projectile_and_tick_without_assuming_damage(self):
        manifest, rows = self.fixture()
        detail = dict(bulletLeft=12, bulletRight=15, bulletTop=9, bulletBottom=11, scanL=12, scanR=15,
                      zDiff=0, zLimit=20)
        rows[-2] = dict(rows[-2], **detail, phase="reject-aabb")
        rows.insert(-3, dict(rows[-2], phase="projectile-scan"))
        rows[-1]["samples"] += 1
        observed = live.summarize(serialize(rows), manifest, RUN)
        self.assertEqual(observed["rejections"], {"reject-aabb":1})
        self.assertEqual(observed["settlements"], [])
        self.assertEqual(observed["phase_coverage"], "INCOMPLETE")
        self.assertNotIn("unbound rejection", str(observed["missing_evidence"]))
        rows[-2]["projectileId"] = 87
        self.assertIn("unbound rejection", str(live.summarize(serialize(rows), manifest, RUN)["missing_evidence"]))
        del rows[-2]["zLimit"]
        self.assertIn("missing projectile geometry", str(live.summarize(serialize(rows), manifest, RUN)["errors"]))

    def test_live_MISS_NULL_and_cache_differences_are_not_merged(self):
        manifest, rows = self.fixture()
        rows[-2].update(observedHit="false", damageDodgeStatus="MISS", damageResultNull="true",
                        hpAfter=1000, observedDamage=0, cacheTop=777)
        result = live.summarize(serialize(rows), manifest, RUN)
        self.assertEqual(result["hit_counts"], {"actual_hit":0, "MISS":1, "NULL":1, "positive_hp_delta":0})
        self.assertEqual(len(result["cache_getRect_differences"]), 1)
        self.assertEqual(result["status"], "INCONCLUSIVE")


class CollectorTests(unittest.TestCase):
    def test_one_movie_service_rejects_foreign_path_and_repeat(self):
        import hashlib
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            sample = b"transport fixture only"
            (directory / "HurtboxOracle.swf").write_bytes(sample)
            httpd, url = collector.serve_oracle(directory, RUN)
            try:
                for path, status in (("/../private", 404), ("/" + RUN + "/HurtboxOracle.swf", 200),
                                     ("/" + RUN + "/HurtboxOracle.swf", 404)):
                    conn = http.client.HTTPConnection("127.0.0.1", httpd.server_port, timeout=3)
                    try:
                        conn.request("GET", path)
                        res = conn.getresponse()
                        self.assertEqual(res.status, status)
                        if status == 200:
                            self.assertEqual(res.read(), sample)
                    finally:
                        conn.close()
                delivery = json.loads((directory / "served.json").read_text())
                self.assertEqual(delivery["sha256"], hashlib.sha256(sample).hexdigest())
                self.assertEqual(delivery["url"], url)
            finally:
                httpd.shutdown()
                httpd.server_close()

    def run_collector(self, wrong_run=False):
        with tempfile.TemporaryDirectory() as temp, ThreadPoolExecutor(max_workers=1) as pool:
            directory = Path(temp)
            future = pool.submit(collector.collect, directory, RUN, 3)
            ready_path = directory / "collector-ready.json"
            deadline = time.monotonic() + 2
            while not ready_path.is_file() and time.monotonic() < deadline:
                time.sleep(0.01)
            ready = json.loads(ready_path.read_text())
            self.assertEqual(ready["host"], "127.0.0.1")
            with socket.create_connection(("127.0.0.1", ready["port"]), timeout=1) as client:
                client.sendall(b"<policy-file-request/>\0")
                policy = client.recv(2048).decode("ascii")
                self.assertIn(f'to-ports="{ready["port"]}"', policy)
                run = "foreign" if wrong_run else RUN
                client.sendall((f"CFN514\trun={run}\tseq=1\tkind=complete\ttick=0\0").encode())
                if not wrong_run:
                    self.assertEqual(client.recv(2048).decode(), "CFN514-ACK:" + RUN + "\0")
            result = future.result(timeout=4)
            if not wrong_run:
                self.assertEqual(result["status"], "RECEIVED")
                self.assertEqual(parser.analyze((directory / "native-trace.txt").read_text(), RUN)["status"], "INCONCLUSIVE")
            else:
                self.assertEqual(result["status"], "INCONCLUSIVE")

    def test_real_loopback_transport_receipt_is_not_native_pass(self):
        self.run_collector()

    def test_foreign_run_is_rejected(self):
        self.run_collector(wrong_run=True)

    def test_timeout_is_explicit(self):
        with tempfile.TemporaryDirectory() as temp:
            result = collector.collect(Path(temp), RUN, 1)
        self.assertEqual(result["status"], "INCONCLUSIVE")
        self.assertEqual(result["records"], 0)


if __name__ == "__main__":
    unittest.main()
