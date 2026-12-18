#!/usr/bin/env python3
"""Focused regressions of the real XML audit and its ratchet, including bad inputs."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

TOOL = Path(__file__).with_name("audit-stage-spawn-visibility.py")
spec = importlib.util.spec_from_file_location("spawn_visibility_under_test", TOOL)
A = importlib.util.module_from_spec(spec)
spec.loader.exec_module(A)


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="cfn464-audit-")
        self.root = Path(self.temp.name) / "fixture"
        self.root.mkdir()
        self.stage = self.root / "data/stages/test/room.xml"
        self.write("data/stages/list.xml", "<Stages><stages>test</stages></Stages>")
        self.write("data/stages/test/__list__.xml", "<Stages><StageInfo><Name>room</Name><Type>战斗</Type></StageInfo></Stages>")
        self.write("data/units/units.json", json.dumps([dict(id=1, key="test.enemy", spritename="Enemy", is_hostile=True, name="Fixture")]))
        self.write("data/arena/meta_teams.json", '{"teams":[]}')
        for name in A.ACTIVE_BOOKS:
            self.write("data/stages/books/" + name, '{"maps":[]}')
        for source in A.SOURCES:
            self.write(source, "// isolated test source\n")
        self.env()
        self.room()

    def tearDown(self):
        self.temp.cleanup()

    def write(self, path, text):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, "utf-8")

    def env(self, extra="", xmin=50, xmax=2000, width=2000, ymin=300, ymax=600):
        self.write("data/environment/stage_environment.xml", f"""<EnvironmentSettings><Environment>
<BackgroundURL>fixture.swf</BackgroundURL><Xmin>{xmin}</Xmin><Xmax>{xmax}</Xmax>
<Ymin>{ymin}</Ymin><Ymax>{ymax}</Ymax><Width>{width}</Width><Height>700</Height>
{extra}</Environment></EnvironmentSettings>""")

    def room(self, entry="<x>1700</x><y>450</y>", event="", px=100, py=450):
        self.stage.write_text(f"""<GameStage><SubStage id="0">
<BasicInformation><Background>fixture.swf</Background><PlayerX>{px}</PlayerX><PlayerY>{py}</PlayerY></BasicInformation>
{event}
<Wave><SubWave><EnemyGroup><Enemy><Type>test.enemy</Type><Quantity>1</Quantity><Interval>100</Interval>
{entry}
</Enemy></EnemyGroup></SubWave></Wave></SubStage></GameStage>""", "utf-8")

    def audit(self):
        return A.audit(self.root)

    def exempt(self, findings):
        self.write(A.EXCEPTIONS, json.dumps(dict(schema="spawn-visibility-exceptions.v1", entries=[
            dict(f, reason="Fixture authored exception", review_status="pending-native") for f in findings])))

    def high(self, payload):
        return {f["category"] for f in payload["findings"] if not f["excepted"]}

    def test_real_cli_clean_and_beyond_ring_injection(self):
        output = Path(self.temp.name) / "output"
        command = [sys.executable, "-B", str(TOOL), "--repo-root", str(self.root), "--output", str(output), "--check"]
        good = subprocess.run(command, capture_output=True, text=True, timeout=30)
        self.assertEqual(good.returncode, 0, good.stderr + good.stdout)
        self.room("<x>5000</x><y>450</y>")
        bad = subprocess.run(command, capture_output=True, text=True, timeout=30)
        self.assertEqual(bad.returncode, 1, bad.stderr)
        findings = json.loads((output / "findings.json").read_text())
        self.assertTrue(any(f["category"] == "beyond_ring" for f in findings))
        self.assertTrue((output / "review.html").exists())
        self.assertIn("<svg", (output / "review.html").read_text())

    def test_collision_polygon_injection(self):
        self.env("<Collision><Point>1650,400</Point><Point>1750,400</Point><Point>1750,500</Point><Point>1650,500</Point></Collision>")
        self.assertIn("inside_collision_polygon", self.high(self.audit()))

    def test_invalid_coordinate_and_partial_pair(self):
        for entry in ("<x>oops</x><y>450</y>", "<x>1700</x>"):
            self.room(entry)
            self.assertIn("invalid_coordinate", self.high(self.audit()))

    def test_start_dialogue_fixed_actor_gate(self):
        self.room("<x>700</x><y>450</y>", '<Event><EventName>Start</EventName><Dialogue><Text>Go</Text></Dialogue></Event>')
        result = self.audit()
        self.assertIn("start_fixed_visible", self.high(result))
        self.assertEqual(result["r1"]["analogous_substages"], 1)
        self.assertTrue(result["r1"]["threshold_triggered"])  # wide reference cannot hide this point

    def test_new_front_and_narrow_back_gate(self):
        self.room("<SpawnIndex>front</SpawnIndex>")
        self.assertIn("legacy_front", self.high(self.audit()))
        self.env(xmin=50, xmax=80, width=400)
        self.room("<SpawnIndex>back</SpawnIndex>", px=60)
        self.assertIn("narrow_back_outside", self.high(self.audit()))

    def test_ratchet_is_spatial_not_whole_file(self):
        self.room("<SpawnIndex>front</SpawnIndex>")
        initial = self.audit()
        self.exempt(initial["findings"])
        self.stage.write_text(self.stage.read_text().replace("<GameStage>", "<GameStage>\n<!-- unrelated note -->"))
        self.assertFalse(self.high(self.audit()))
        self.room("<SpawnIndex>front</SpawnIndex>", px=600)
        self.assertIn("legacy_front", self.high(self.audit()))

    def test_governance_is_required_and_duplicate_rejected(self):
        self.room("<SpawnIndex>front</SpawnIndex>")
        findings = self.audit()["findings"]
        self.exempt(findings + findings)
        self.assertTrue(any("duplicate exception" in e for e in self.audit()["summary"]["errors"]))
        self.write(A.EXCEPTIONS, json.dumps(dict(schema="spawn-visibility-exceptions.v1", entries=[dict(id="x")])) )
        self.assertTrue(self.audit()["summary"]["errors"])

    def test_cases_difficulty_and_source_line_preserved(self):
        self.room("""<x><CaseSwitch expression="flag"><Case casevalue="1">1700</Case><Case casevalue="default">1800</Case></CaseSwitch></x>
<y>450</y><DifficultyMin>修罗</DifficultyMin>""")
        rows = [r for r in self.audit()["records"] if r["owner"] == "wave"]
        self.assertEqual({r["x"] for r in rows}, {1700, 1800})
        self.assertTrue(all(r["choices"] for r in rows))
        self.assertTrue(all(r["active_difficulties"] == ["修罗", "地狱"] for r in rows))
        self.assertTrue(all(r["line"] == 4 for r in rows))

    def test_fixed_slot_parent_and_exact_coordinates(self):
        entry = dict(Type="test.enemy", SpawnIndex=2, Quantity=1,
                     Parameters=dict(cf6FixedSlots=[dict(ordinal=0, x=123.25, y=381.75,
                         parameters=dict(cf6UnitIdentity="Fixed-seat"))]))
        data = dict(maps=[dict(id="A06", stage=dict(BasicInformation=dict(Background="fixture.swf"),
                    Wave=dict(SubWave=[dict(EnemyGroup=dict(Enemy=[entry]))])))])
        self.write("data/stages/books/cf6-type61.runtime.json", json.dumps(data, indent=2))
        rows = [r for r in self.audit()["records"] if r["fixed_slot"]]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["world"], [123.25, 381.75])
        self.assertEqual(rows[0]["parent_spawn_index"], 2)
        self.assertGreater(rows[0]["line"], 1)
        self.assertEqual(rows[0]["resolution"], "verbatim-fixed-slot")

    def test_bias_extremes_and_environment_override(self):
        self.room("<SpawnIndex>0</SpawnIndex>")
        text = self.stage.read_text().replace("<Wave>", "<SpawnPoint><Point><x>1900</x><y>450</y><BiasX>500</BiasX><BiasY>20</BiasY><Identifier>门</Identifier></Point></SpawnPoint><Wave>")
        self.stage.write_text(text)
        result = self.audit()
        row = next(r for r in result["records"] if r["owner"] == "wave")
        self.assertEqual(row["semantic"], "portal")
        self.assertEqual(len(row["samples"]), 5)
        self.assertIn("beyond_ring", row["risks"])
        self.stage.write_text(text.replace("</BasicInformation>", "<Environment><Xmax>2500</Xmax><Width>2500</Width></Environment></BasicInformation>"))
        self.assertNotIn("beyond_ring", next(r for r in self.audit()["records"] if r["owner"] == "wave")["risks"])

    def test_viewport_formula_and_distance_components(self):
        env = dict(A.DEFAULT_ENV, Width=3000, Height=1000)
        right = A.viewport(env, 1500, 600, 1366, 1.25, "right")
        left = A.viewport(env, 1500, 600, 1366, 1.25, "left")
        self.assertAlmostEqual(right["right"] - right["left"], 1366 / 1.25)
        self.assertGreater(right["left"], left["left"])
        self.room("<x>700</x><y>530</y>", px=640, py=450)
        r = next(r for r in self.audit()["records"] if r["owner"] == "wave")
        self.assertEqual(r["distance"], dict(abs_dx=60, abs_dy=80, euclidean=100))

    def test_source_scan_ignores_comments_and_separates_owned_bypasses(self):
        self.write("scripts/logic.as", '// _root.加载游戏世界人物("no");\n_root.加载游戏世界人物("yes");\n')
        self.write("scripts/unused/old.as", '_root.加载游戏世界人物("old");\n')
        rows = self.audit()["bypasses"]
        self.assertEqual(len(rows), 2)
        self.assertEqual(next(r for r in rows if r["file"] == "scripts/logic.as")["line"], 2)
        self.assertEqual(next(r for r in rows if "unused" in r["file"])["kind"], "historical")

    def test_revision_reads_frozen_xml_bytes_and_manifest(self):
        subprocess.run(["git", "init", "-q", str(self.root)], check=True, capture_output=True)
        subprocess.run(["git", "-C", str(self.root), "add", "."], check=True, capture_output=True)
        subprocess.run(["git", "-C", str(self.root), "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                        "commit", "-qm", "isolated audit fixture"], check=True, capture_output=True)
        # The frozen manifest must hash the Git blob, including on a CRLF checkout.
        rel = self.stage.relative_to(self.root).as_posix()
        blob = subprocess.check_output(["git", "-C", str(self.root), "show", "HEAD:" + rel])
        expected = hashlib.sha256(blob).hexdigest()
        self.room("<x>5000</x><y>450</y>")
        frozen = A.audit(self.root, "HEAD")
        self.assertNotIn("beyond_ring", self.high(frozen))
        self.assertEqual(next(m for m in frozen["input_manifest"] if m["file"].endswith("room.xml"))["sha256"], expected)
        self.assertEqual(frozen["context"]["input_mode"], "frozen-git-tree")
        self.assertIn("beyond_ring", self.high(self.audit()))


if __name__ == "__main__":
    unittest.main()
