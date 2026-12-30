"""Offline dependency tests. Uses isolated synthetic scripts and real action sources."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.skill_catalog import dependencies, pipeline, xfl


def script(body, kind='script'):
    return [{'frame': 1, 'kind': kind, 'body': body}]


def names(item):
    return {key.split('#', 1)[1] for key in item['dependencies']}


class Fixture(unittest.TestCase):
    main = 'scripts/逻辑/单位函数/单位函数_lsy_主角技能.as'
    cls = 'scripts/类定义/org/flashNight/arki/unit/Action/Skill/SkillDamageCore.as'
    logic = '''
_root.技能函数.甲 = function() {
    var s = "} // _root.技能函数.乙()";
    /* _root.技能函数.乙(); { */
    if (true) { _root.技能函数.公共.call(this); }
};
_root.技能函数.公共 = SkillDamageCore.hit;
_root.技能函数.乙 = function() { return 8; };
'''
    core = '''
class org.flashNight.arki.unit.Action.Skill.SkillDamageCore {
    public static function hit():Number { return helper(); }
    private static function helper():Number { return 123; }
    private static function other():Number { return 987; }
}
'''
    def put(self, rel, s, ending='\n'):
        file = self.root / rel
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(s.replace('\n', ending).encode('utf-8-sig'))

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.put(self.main, self.logic)
        self.put(self.cls, self.core)
        self.entries = {
            '甲': script('招式 = _root.技能函数.甲; 招式(); // _root.技能函数.乙()'),
            '乙': script('_root.技能函数["乙"]();', 'clip'),
            '丙': script('org.flashNight.arki.unit.Action.Skill.SkillDamageCore.hit();'),
        }

    def get(self):
        return dependencies.analyze_dependencies(self.root, self.entries)

    def test_focused_runner_does_not_override_live_functions(self):
        self.entries['根目录'] = script('_root.子弹属性初始化();')
        src = 'scripts/camera_run.as'
        self.put(src, '_root.子弹属性初始化 = function() { return 1; };')
        live = self.get()
        self.assertIn(src + '#_root.子弹属性初始化', live['根目录']['dependencies'])
        for name in ('TestLoader.as', 'IronGuardFinalFunctionalEntry.as',
                     'IronGuardFinalTwoDogsEntry.as', 'IronGuardMergedFunctionalEntry.as',
                     'IronGuardMergedTwoDogsEntry.as'):
            self.put('scripts/' + name, '_root.子弹属性初始化 = function() { return 2; };')
        self.assertEqual(live, self.get())
        self.put(src, '_root.子弹属性初始化 = function() { return 3; };')
        self.assertNotEqual(live['根目录'], self.get()['根目录'])

    def test_watch_root_scripts_ignores_only_scratch_entries(self):
        with patch.object(pipeline, 'LIBRARIES', ()):
            initial = pipeline.inputs(self.root)
            self.put('scripts/TestLoader.as', 'trace("temporary");')
            self.assertEqual(initial, pipeline.inputs(self.root))
            self.put('scripts/asLoaderBootstrap.as', 'trace("production");')
            changed = pipeline.inputs(self.root)
            self.assertNotEqual(initial, changed)
            self.put('scripts/asLoaderBootstrap.as', 'trace("production edit");')
            self.assertNotEqual(changed, pipeline.inputs(self.root))

    def test_lexing_aliases_and_qualified_calls(self):
        result = self.get()
        self.assertEqual(names(result['甲']), {
            '_root.技能函数.甲', '_root.技能函数.公共',
            'SkillDamageCore.hit', 'SkillDamageCore.helper'})
        self.assertEqual(names(result['乙']), {'_root.技能函数.乙'})
        self.assertEqual(names(result['丙']), {'SkillDamageCore.hit', 'SkillDamageCore.helper'})
        self.assertTrue(all(not value['unresolved'] for value in result.values()))
        self.assertTrue(all(len(sig) == 64 and '\\' not in name for value in result.values()
                            for name, sig in value['dependencies'].items()))

    def test_normalize_and_local_invalidation(self):
        original = self.get()
        self.put(self.main, self.logic, '\r\n')
        self.put(self.cls, self.core, '\r\n')
        self.entries = dict(reversed(list(self.entries.items())))
        self.assertEqual(self.get(), original)
        self.put(self.cls, self.core.replace('987', '654'))
        self.assertEqual(self.get(), original)
        self.put(self.cls, self.core.replace('123', '456'))
        changed = self.get()
        self.assertEqual({k for k in changed if original[k] != changed[k]}, {'甲', '丙'})
        self.put(self.main, self.logic.replace('return 8;', 'return 10;'))
        again = self.get()
        self.assertEqual({k for k in again if changed[k] != again[k]}, {'乙'})

    def test_cycles_and_missing_functions(self):
        self.put(self.main, self.logic.replace('return 8;', '_root.技能函数.甲(); _root.技能函数.乙();'))
        self.entries['孤立'] = script('_root.技能函数.未注册();')
        result = self.get()
        self.assertTrue(names(result['甲']) < names(result['乙']))
        self.assertIn('_root.技能函数.未注册', result['孤立']['unresolved'])

    def test_dynamic_dispatch_is_not_reported_as_exact(self):
        self.entries['动态'] = script('_root.技能函数[技能名](); SkillDamageCore.hidden();')
        dyn = self.get()['动态']
        self.assertEqual(set(dyn['fallbackFiles']), {self.main, self.cls})
        self.assertEqual(names(dyn), {'*'})
        self.assertIn('_root.技能函数[]', dyn['unresolved'])
        self.assertIn('SkillDamageCore.hidden', dyn['unresolved'])
        self.put(self.main, self.logic + '_root.技能函数.新 = function(){};')
        self.assertNotEqual(dyn, self.get()['动态'])

    def test_global_class_alias(self):
        self.put(self.main, self.logic + '_root.技能函数.行动库 = org.flashNight.arki.unit.Action.Skill.SkillDamageCore;')
        self.entries['转发'] = script('_root.技能函数.行动库.hit();')
        self.assertEqual(names(self.get()['转发']), {
            '_root.技能函数.行动库', 'SkillDamageCore.hit', 'SkillDamageCore.helper'})

    def test_route_replacement_changes_membership(self):
        path = 'scripts/类定义/org/flashNight/arki/unit/Action/Huofeng/HuofengNative.as'
        template = '''
class org.flashNight.arki.unit.Action.Huofeng.HuofengNative {
    public static function isSkill(name:String):Boolean { return name==="甲"; }
    public static function linkage():Number { return 1; }
    public static function snapshot():Number { return 2; }
}
'''
        self.put(path, template)
        self.entries = {'技能容器-' + n: script('') for n in '甲乙'}
        first = self.get()
        self.assertIn('HuofengNative.linkage', names(first['技能容器-甲']))
        self.assertNotIn('HuofengNative.linkage', names(first['技能容器-乙']))
        self.put(path, template.replace('"甲"', '"乙"'))
        self.assertNotEqual(first['技能容器-乙'], self.get()['技能容器-乙'])


class StockActions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(__file__).resolve().parents[2]
        data = {}
        for library in xfl.LIBRARIES:
            for name, file in xfl.discover(root / library).items():
                data[name] = xfl.timeline(file)[1]
        cls.result = dependencies.analyze_dependencies(root, data)

    def test_action_entry_points(self):
        self.assertIn('ContainerAttachAction.attach', names(self.result['技能容器-凶斩']))
        self.assertIn('BladeShootCore.shoot', names(self.result['技能容器-凶斩']))
        self.assertIn('SkillDamageCore.speedToDamage', names(self.result['技能容器-瞬步斩']))
        self.assertIn('_root.子弹属性初始化', names(self.result['技能容器-虎拳']))

    def test_groups(self):
        # Additional callers, new skills and coefficient changes are legal.
        for n in ['凶斩', '瞬步斩', '拔刀术', '龙斩']:
            self.assertIn('SkillDamageCore.getSkillMultiplier', names(self.result['技能容器-' + n]))
        for n in ['小跳', '闪现']:
            self.assertIn('MovementSkillDirection.move', names(self.result['技能容器-' + n]))
        for n in ['霸体', '觉醒霸体']:
            self.assertIn('_root.技能函数.霸体减伤', names(self.result['技能容器-' + n]))

    def test_gear_bridges(self):
        for name, method in [
            ('战技容器-特勤盾冲', 'SheriffShieldRush.loaded'),
            ('战技容器-吉他震地', 'RockQueenBattleSkill.frame'),
            ('战技容器-猩红天秤', 'TitaniumSetRuntime.commitBloodPact'),
            ('火凤套装_冷兵器_凶斩', 'HuofengNative.prepareBullet'),
        ]:
            self.assertIn(method, names(self.result[name]), name)


if __name__ == '__main__':
    unittest.main()
