"""Authoring contract tests: limits, branch accounting, faction overrides and actors."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location("stage_capacity", Path(__file__).with_name("validate-stage-ally-capacity.py"))
CAP = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CAP)


class StageCapacityAuthoringTest(unittest.TestCase):
    def parse(self, body):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "stage.xml"
            path.write_text(body, "utf-8")
            return CAP.parse_xml(path)[0]

    def stage(self, value):
        return self.parse("<GameStage><SubStage><BasicInformation>" + value
                          + "</BasicInformation></SubStage></GameStage>")

    def errors(self, body):
        return CAP.validate_fields(self.stage(body), "fixture")

    def registry(self):
        return CAP.UnitRegistry([
            {"id": 1, "key": "test.hostile", "spritename": "敌人-test", "name": "敌人", "is_hostile": True},
            {"id": 2, "key": "test.ally", "spritename": "主角-男", "name": "友军", "is_hostile": False},
            {"id": 3, "key": "test.thirdparty", "spritename": "主角-男", "name": "第三方", "is_hostile": None},
            {"id": 4, "key": "test.npc", "spritename": "主角-男", "name": "模板NPC", "is_hostile": False, "NPC": True}])

    def test_optional_defaults_and_integer_domain(self):
        self.assertEqual(self.errors(""), [])
        for value in ("0", "1", "6", "2147483647"):
            with self.subTest(value=value):
                self.assertEqual(self.errors(f"<AllyQuantityMax>{value}</AllyQuantityMax>"), [])
        for value in ("", "-1", "1.5", "true", "false", "NaN", "Infinity", "2147483648", "undefined"):
            with self.subTest(value=value):
                self.assertTrue(self.errors(f"<AllyQuantityMax>{value}</AllyQuantityMax>"))

    def test_duplicate_and_wrong_location_rejected(self):
        self.assertTrue(self.errors("<AllyQuantityMax>1</AllyQuantityMax><AllyQuantityMax>2</AllyQuantityMax>"))
        root = self.parse("<GameStage><SubStage AllyQuantityMax='2'/></GameStage>")
        self.assertTrue(CAP.validate_fields(root, "fixture"))
        root = self.parse("<GameStage><SubStage><Wave><SubWave><AllyQuantityMax>2</AllyQuantityMax></SubWave></Wave></SubStage></GameStage>")
        self.assertTrue(CAP.validate_fields(root, "fixture"))

    def test_case_switch_is_inspected_without_execution(self):
        switch = "<CaseSwitch expression='must.never.execute' params='x'><Case casevalue='0'>0</Case><Case casevalue='default'>6</Case></CaseSwitch>"
        self.assertEqual(self.errors("<AllyQuantityMax>" + switch + "</AllyQuantityMax>"), [])
        self.assertTrue(self.errors("<AllyQuantityMax>" + switch.replace(">6<", ">-1<") + "</AllyQuantityMax>"))
        self.assertTrue(self.errors("<AllyQuantityMax><!-- blocks firstChild -->" + switch + "</AllyQuantityMax>"))
        self.assertTrue(self.errors("<AllyQuantityMax>" + switch.replace("casevalue='0'", "casevalue='default'") + "</AllyQuantityMax>"))

    def test_exemption_only_explicit_boolean_on_wave_entry(self):
        xml = "<GameStage><SubStage><Wave><SubWave><EnemyGroup><Enemy><AllyCapacityExempt>{}</AllyCapacityExempt></Enemy></EnemyGroup></SubWave></Wave></SubStage></GameStage>"
        for value in ("true", "false", "True", "FALSE"):
            self.assertEqual(CAP.validate_fields(self.parse(xml.format(value)), "fixture"), [])
        for value in ("", "1", "yes", "null"):
            self.assertTrue(CAP.validate_fields(self.parse(xml.format(value)), "fixture"))
        event = "<GameStage><SubStage><Event><Enemy><AllyCapacityExempt>true</AllyCapacityExempt></Enemy></Event></SubStage></GameStage>"
        self.assertTrue(CAP.validate_fields(self.parse(event), "fixture"))
        params = xml.replace("<AllyCapacityExempt>", "<Parameters><AllyCapacityExempt>").replace("</AllyCapacityExempt>", "</AllyCapacityExempt></Parameters>")
        self.assertTrue(CAP.validate_fields(self.parse(params.format("true")), "fixture"))

    def test_fields_in_object_case_branches_keep_logical_owner(self):
        basic = "<GameStage><SubStage><BasicInformation><CaseSwitch expression='no.execute'><Case casevalue='0'><AllyQuantityMax>4</AllyQuantityMax></Case><Case casevalue='default'><AllyQuantityMax>0</AllyQuantityMax></Case></CaseSwitch></BasicInformation></SubStage></GameStage>"
        self.assertEqual(CAP.validate_fields(self.parse(basic), "fixture"), [])
        self.assertTrue(CAP.validate_fields(self.parse(basic.replace(">4<", ">-1<")), "fixture"))
        enemy = "<GameStage><SubStage><Wave><SubWave><EnemyGroup><Enemy><CaseSwitch expression='no.execute'><Case casevalue='default'><Type>test.ally</Type><AllyCapacityExempt>true</AllyCapacityExempt></Case></CaseSwitch></Enemy></EnemyGroup></SubWave></Wave></SubStage></GameStage>"
        self.assertEqual(CAP.validate_fields(self.parse(enemy), "fixture"), [])

    def test_faction_precedence_uses_clone_parameters_contract(self):
        registry = self.registry()
        entry = {"Type": "test.hostile", "IsHostile": True, "Parameters": "是否为敌人:false"}
        resolved, _ = CAP.allegiance(entry, registry)
        self.assertEqual(resolved["side"], "ally")
        self.assertEqual(resolved["hostility_source"], "Parameters.是否为敌人")
        for value, expected in [(False, "ally"), (True, "hostile"), ("false", "ally"), ("true", "hostile"), (None, "unclassified"), ("null", "unclassified"), (0, "unclassified")]:
            resolved, _ = CAP.allegiance({"Type": "test.hostile", "Parameters": {"是否为敌人": value}}, registry)
            self.assertEqual(resolved["side"], expected)
        resolved, _ = CAP.allegiance({"Type": "test.hostile", "Parameters": "是否为敌人:False"}, registry)
        self.assertEqual(resolved["side"], "unclassified")

    def test_case_alternatives_are_separate_scenarios(self):
        xml = """<GameStage><SubStage id="0"><BasicInformation><AllyQuantityMax>4</AllyQuantityMax></BasicInformation>
        <Wave><SubWave><WaveInformation><Duration>0</Duration></WaveInformation><EnemyGroup>
        <CaseSwitch expression="not.executed" params="0,1">
          <Case casevalue="0"><Enemy><Type>test.ally</Type><Quantity>2</Quantity></Enemy></Case>
          <Case casevalue="default"><Enemy><Type>test.ally</Type><Quantity>7</Quantity><DifficultyMin>修罗</DifficultyMin></Enemy></Case>
        </CaseSwitch></EnemyGroup></SubWave></Wave></SubStage></GameStage>"""
        root = self.parse(xml)
        totals = []
        for index, (stage, choices) in enumerate(CAP.variants(root.find("SubStage"))):
            records, _ = CAP.substage_records(stage, "fixture", 0, choices, self.registry(), index)
            totals.append(sum(row["effective_finite_quota"] for row in records))
            self.assertEqual(len(choices), 1)
        self.assertEqual(totals, [2, 7])
        self.assertEqual(records[0]["active_difficulties"], ["修罗", "地狱"])

    def test_event_quota_and_named_actor_are_not_wave_exemptions(self):
        stage = CAP.json_sources({"BasicInformation": {"AllyQuantityMax": 1},
            "Wave": {"SubWave": [{"WaveInformation": {}, "EnemyGroup": {"Enemy": [
                {"Type": "test.ally", "InstanceName": "named", "Quantity": 3},
                {"Type": "test.ally", "InstanceName": "protected", "Parameters": {"focusHudRole": "protect"}}]}}]},
            "Event": [{"EventName": "Start", "Enemy": [{"Type": "test.ally", "Quantity": 99, "DifficultyMax": "简单"}]}]}, "$")
        rows, events = CAP.substage_records(stage, "fixture", 0, {}, self.registry(), 0)
        self.assertEqual([row["shared_exempt"] for row in rows], [False, False, False])
        self.assertEqual(rows[0]["actor_role"], "named-only")
        self.assertEqual(rows[1]["actor_role"], "protected-or-task-actor")
        self.assertEqual(rows[2]["effective_finite_quota"], 1)
        self.assertEqual(rows[2]["active_difficulties"], list(CAP.DIFFICULTIES))
        self.assertEqual(events[0]["enemy_count"], 1)

    def test_template_npc_is_classified_without_implicit_exemption(self):
        stage = CAP.json_sources({"Wave": {"SubWave": {"EnemyGroup": {"Enemy": [
            {"Type": "test.npc"}, {"Type": "test.npc", "Parameters": {"NPC": False}},
            {"Type": "test.npc", "InstanceName": "required", "Parameters": {"focusHudRole": "protect"}}]}}}}, "$")
        rows, _ = CAP.substage_records(stage, "fixture", 0, {}, self.registry(), 0)
        self.assertEqual([r["actor_role"] for r in rows], ["npc-actor", "ordinary", "protected-or-task-actor"])
        self.assertEqual([r["shared_exempt"] for r in rows], [False, False, False])

    def test_production_candidates_keep_protected_actors_explicit(self):
        targets = {"摇滚内战.xml": {2: 6}, "堕落城保卫战.xml": {0: 6, 1: 12, 3: 6, 4: 6}, "大学城周边.xml": {3: 4}}
        exempt = 0
        for filename, caps in targets.items():
            root, _ = CAP.parse_xml(CAP.ROOT / "data/stages/基地车库" / filename)
            self.assertEqual(CAP.validate_fields(root, filename), [])
            for stage in root.findall("SubStage"):
                sid = int(stage.get("id"))
                if sid not in caps:
                    continue
                data, choices = CAP.variants(stage)[0]
                rows, _ = CAP.substage_records(data, filename, sid, choices, CAP.UnitRegistry.load(CAP.ROOT), 0)
                self.assertEqual(data["BasicInformation"]["AllyQuantityMax"], caps[sid])
                for row in rows:
                    if row["side"] == "ally" and row["actor_role"] == "protected-or-task-actor":
                        self.assertTrue(row["shared_exempt"], row["instance_name"])
                        exempt += 1
                    elif row["shared_exempt"]:
                        self.fail("Only individually reviewed protected actors are exempt")
        self.assertEqual(exempt, 16)

    def test_production_finish_dialogues_have_one_follow_target(self):
        targets = {"副本任务/挑战混沌王.xml": "ChaosKingDialogueFinished",
                   "基地门口/贫民窟.xml": "SlumRetreatDialogueFinished",
                   "试炼场深处/试炼场深处入口.xml": "TrialEntranceDialogueFinished"}
        for filename, event_name in targets.items():
            root, _ = CAP.parse_xml(CAP.ROOT / "data/stages" / filename)
            followers = [e for e in root.iter("Event") if e.findtext("FollowingEvent/EventName") == event_name]
            destinations = [e for e in root.iter("Event") if e.findtext("EventName") == event_name]
            self.assertEqual(len(followers), 1)
            self.assertEqual(len(destinations), 1)
            self.assertTrue(followers[0].findall("Dialogue"))
            self.assertIsNone(followers[0].find("StageProgress"))
            self.assertEqual(destinations[0].findtext("StageProgress"), "Finish")

    def test_removed_invalid_placeholder_does_not_remove_valid_orcs(self):
        root, _ = CAP.parse_xml(CAP.ROOT / "data/stages/沙漠虫洞/关口小道.xml")
        enemies = root.findall("./SubStage[@id='1']/Wave/SubWave[@id='1']/EnemyGroup/Enemy")
        self.assertEqual(len(enemies), 1)
        self.assertEqual(enemies[0].findtext("Type"), "古战场.不死兽人")
        self.assertEqual(enemies[0].findtext("Quantity"), "3")


if __name__ == "__main__":
    unittest.main(verbosity=2)
