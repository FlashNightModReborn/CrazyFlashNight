"""Regression tests for the opt-in native Button production gate (#438)."""
import importlib.util
from pathlib import Path
import unittest
import xml.etree.ElementTree as E

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("legacy_mouse", ROOT / "scripts/tools/xfl/legacy_mouse.py")
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
N = guard.N


def fixture(script, kind="button", name="", implicit=False):
    root = E.Element(N + "DOMSymbolItem", name="unit")
    layer = E.SubElement(root, N + "DOMLayer", name="button layer")
    inst = E.SubElement(layer, N + "DOMSymbolInstance", libraryItemName="hit", name=name)
    if not implicit:
        inst.set("symbolType", kind)
    E.SubElement(E.SubElement(inst, N + "Actionscript"), N + "script").text = script
    return root


class GeneratorGuardTest(unittest.TestCase):
    def test_explicit_and_implicit_button(self):
        for implicit in (False, True):
            with self.subTest(implicit=implicit):
                root = fixture('on(press){ if(_root.全鼠标控制) _root.攻击目标=this._name; }', implicit=implicit)
                self.assertEqual(len(guard.findings(root, {"hit": "button"})), 1)
                with self.assertRaisesRegex(ValueError, "requires review"):
                    guard.assert_clean(root, {"hit": "button"}, "donor")

    def test_dynamic_property_access(self):
        root = fixture('on(release){ _root["查看详细菜单"].gotoAndStop(2); }')
        self.assertEqual(guard.findings(root, {})[0]["retired_names"], ["查看详细菜单"])

    def test_mixed_responsibility_is_rejected_without_mutation(self):
        root = fixture('on(press){ if(_root.全鼠标控制) attack(); if(_root.控制目标==this._name) gotoAndStop("被击"); }')
        before = E.tostring(root)
        with self.assertRaises(ValueError):
            guard.assert_clean(root, {}, "mixed")
        self.assertEqual(E.tostring(root), before)

    def test_retained_self_hit_and_business_buttons(self):
        for script in ('on(press){ if(_root.控制目标==this._name && this.hp>0) gotoAndStop("被击"); }',
                       'on(press){ _root.NPC功能菜单.attach(this); }',
                       'on(release){ hire(); recruitPet(); }',
                       'on(press){ openDoor(); openBox(); }'):
            with self.subTest(script=script):
                self.assertEqual(guard.findings(fixture(script), {}), [])

    def test_area_and_non_button_are_not_keyword_gated(self):
        root = fixture('onClipEvent(load){ _root.全鼠标控制=false; }', "movie clip", "area")
        self.assertEqual(guard.findings(root, {"hit": "button"}), [])
        self.assertEqual(guard.findings(fixture('stop();'), {}), [])

    def test_comments_do_not_restore_retired_behaviour(self):
        root = fixture('on(press){ /* _root.全鼠标控制 */ // _root.查看详细菜单\n gotoAndStop("被击"); }')
        self.assertEqual(guard.findings(root, {}), [])

    def test_instance_definition_can_be_reintroduced(self):
        root = fixture('on(rollOver){ _root.手型攻击(); }', implicit=True)
        self.assertEqual(guard.findings(root, {"hit": "graphic"}), [])
        self.assertEqual(len(guard.findings(root, {"hit": "button"})), 1)

    def test_cursor_label_only_regression(self):
        root = fixture('on(rollOver){_root.鼠标.gotoAndStop("手型攻击");}')
        self.assertEqual(guard.findings(root, {})[0]["retired_names"], ["手型攻击"])

    def test_log_strings_are_not_property_access(self):
        root = fixture('on(press){trace("_root.全鼠标控制"); trace("_root.查看详细菜单");}')
        self.assertEqual(guard.findings(root, {}), [])

    def test_mouse_event_need_not_be_first_in_combination(self):
        root = fixture('on(keyPress "<Space>", release){_root.查看详细菜单._visible=1;}')
        self.assertEqual(len(guard.findings(root, {})), 1)


if __name__ == "__main__":
    unittest.main()
