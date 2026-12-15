"""Exercise the source reader on real AS2 scripts and in-memory timeline edits."""
import unittest
from pathlib import Path

from tools.skill_catalog.events import analyze
from tools.skill_catalog.xfl import LIBRARIES, discover, fingerprint, timeline

ROOT = Path(__file__).resolve().parents[2]
# The numeric oracle applies ONLY to this exact set of 0.6 authored scripts and frame numbers.
SNAPSHOT = 'b10c31e9bb83ff42193c1bb712229ff24af361d00f49159b485e90472f54fb12'
ATTACKS = {
    '龙斩': [*range(11, 60, 2), *range(62, 85, 2)], '拔刀术': [20, 22, 24, 26, 28],
    '凶斩': [20, 21, 22, 23], '瞬步斩': [6, 8, 10, 18, 20, 22, 31, 33, 35],
    '地震': [9, 11, 13, 16, 19, 22, 25, 28, 32, 36], '气动波': [7],
    '日字冲拳': [2, 5, 9, 13, 17, 21, 25, 29], '虎拳': [5, 14, 17, 25, 32, 39, 43],
    '寸拳': [2, 4], '踩人': [8, 9], '震地': [5, 7, 9, 11], '组合拳': [1, 5, 11, 17, 21, 27],
}
SUPPORT = {'兴奋剂': 6, '小跳': 1, '铁布衫': 31, '闪现': 1, '霸体': 27, '觉醒霸体': 48,
           '能量盾': 9, '翻滚换弹': 8}


ARCHIVE = {'技能容器-' + name: name for name in ATTACKS.keys() | SUPPORT.keys()}
ARCHIVE.update({'火凤套装_冷兵器_' + name: name for name in ('瞬步斩', '凶斩', '拔刀术')})


def select(result, kind):
    return [e for e in result['events'] if e['kind'] == kind]


def script(frame, body, source='script'):
    return dict(frame=frame, kind=source, body=body)


class ContainerScripts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sources = {name: timeline(path) for library in LIBRARIES
                       for name, path in discover(ROOT / library).items() if name in ARCHIVE}
        cls.results = {name: analyze(name, rows) for name, (_, rows) in cls.sources.items()}
        cls.snapshot = fingerprint({name: src['scriptHash'] for name, (src, _) in cls.sources.items()})

    def test_current_scripts_follow_authored_positions(self):
        # Retime the live input in memory. Never require current assets to retain old frame numbers.
        self.assertTrue(self.sources)
        for name, (src, rows) in self.sources.items():
            with self.subTest(name=name):
                result = self.results[name]
                self.assertTrue(result['knownProfile'])
                self.assertEqual(result['profile'], ARCHIVE[name])
                retimed = analyze(name, [dict(row, frame=2 * row['frame'] + 3) for row in rows])
                for field in ('events', 'jumps'):
                    self.assertEqual(retimed[field], [dict(e, frame=e['frame'] * 2 + 3) for e in result[field]])
                for event in result['events']:
                    self.assertTrue(1 <= event['frame'] <= src['frames'])
                    self.assertTrue(any(r['frame'] == event['frame'] and r['kind'] == event['source']
                                        and event['symbol'] in r['body'] for r in rows))
                for field in ('firstAttackFrame', 'lastAttackFrame', 'firstEffectFrame', 'firstAnyEffectFrame'):
                    value = result[field]
                    self.assertEqual(retimed[field], None if value is None else value * 2 + 3)

    def archived(self, name):
        if self.snapshot != SNAPSHOT:
            self.skipTest('当前时间轴已变更，旧帧号仅适用于 0.6 脚本快照')
        return self.results['技能容器-' + name]

    def test_original_script_snapshot(self):
        if self.snapshot != SNAPSHOT:
            self.skipTest('当前时间轴已变更，旧帧号仅适用于 0.6 脚本快照')
        for linkage, name in ARCHIVE.items():
            with self.subTest(linkage=linkage):
                result = self.results[linkage]
                self.assertEqual(result['unknownSymbols'], [])
                self.assertEqual(result['dynamicSites'], [])
                self.assertEqual(result['coverage'], 'reviewed')
                self.assertTrue(result['completionFrames'])
                hits = ATTACKS.get(name, [])
                self.assertEqual([e['frame'] for e in select(result, 'attack')], hits)
                self.assertEqual(result['firstAttackFrame'], hits[0] if hits else None)
                self.assertEqual(result['lastAttackFrame'], hits[-1] if hits else None)
                self.assertEqual(result['firstEffectFrame'], hits[0] if hits else SUPPORT[name])

    def test_ancillary_calls_and_early_exits(self):
        read = self.archived
        for name, frame in [('翻滚换弹', 2), ('霸体', 25), ('觉醒霸体', 38), ('铁布衫', 3)]:
            self.assertEqual(read(name)['firstAnyEffectFrame'], frame)
        self.assertEqual(select(read('霸体'), 'unresolved')[0]['symbol'], '寸拳攻击')
        self.assertEqual(select(read('铁布衫'), 'buff')[0]['requires'], '_root.技能函数.铁布衫护盾释放')
        self.assertIn('开盾许可', select(read('能量盾'), 'secondaryAttack')[0]['guard'])
        self.assertEqual(select(read('地震'), 'secondaryAttack')[0]['frame'], 15)
        self.assertTrue(select(read('地震'), 'secondaryAttack')[0]['conditional'])
        self.assertTrue(select(read('龙斩'), 'cancelProjectile'))
        self.assertEqual(read('拔刀术')['completionFrames'], [43])
        self.assertEqual(read('拔刀术')['abortFrames'], [26])
        self.assertEqual(read('寸拳')['abortFrames'], [1])
        self.assertTrue(select(read('拔刀术'), 'secondaryAttack')[0]['conditional'])

    def test_clip_handlers_and_branch_destinations(self):
        read = self.archived
        for hit in select(read('虎拳'), 'attack'):
            self.assertEqual((hit['source'], hit['trigger']), ('clip', 'load'))
            self.assertTrue(hit['libraryItemName'])
        self.assertEqual(read('小跳')['completionFrames'], [12, 24, 40])
        dash = read('闪现')
        self.assertEqual(dash['completionFrames'], [14, 30, 46])
        self.assertEqual([j['target'] for j in dash['jumps']], ['上下闪现', '前闪现'])
        self.assertEqual(select(dash, 'evade')[0]['trigger'], 'enterFrame')
        self.assertEqual(read('觉醒霸体')['jumps'], [])
        self.assertTrue(select(read('觉醒霸体'), 'controller')[0]['conditional'])
        for name, pos, target in [('龙斩', 2, '龙斩跳前摇'), ('地震', 6, 5), ('震地', 2, 1)]:
            jump = read(name)['jumps'][-1]
            self.assertEqual((jump['frame'], jump['target']), (pos, target))
            self.assertTrue(jump['conditional'])

    def test_moved_and_removed_calls_change_the_result(self):
        linkage = '技能容器-气动波'
        rows = [script(1, '气动波攻击 = _root.技能函数.气动波攻击;'), script(7, '气动波攻击();'),
                script(18, '_root.技能路由.动画完毕(this, _parent);')]
        # The alias remains on its original frame after the actual invocation is moved.
        moved = [dict(r, frame=15) if r['frame'] == 7 else r for r in reversed(rows)]
        self.assertEqual(analyze(linkage, moved)['firstAttackFrame'], 15)
        missing = analyze(linkage, [r for r in rows if r['frame'] != 7])
        self.assertIsNone(missing['firstAttackFrame'])
        self.assertEqual(missing['coverage'], 'partial')


class ScriptBoundaries(unittest.TestCase):
    def test_synthetic_primary_and_secondary_are_independent_of_history(self):
        rows = [script(1, 'onClipEvent(load) { _root.子弹区域shoot传递(this); }', 'clip'),
                script(2, '消弹(); _parent.UpdateBigSmallState("技能中", "中");'),
                script(7, 'var 道具:Function = _root.技能函数.气动波攻击\n道具();'),
                script(8, '_root.技能路由.动画完毕(this,_parent);')]
        result = analyze('技能容器-气动波', rows)
        self.assertEqual((result['firstAnyEffectFrame'], result['firstAttackFrame']), (1, 7))
        self.assertEqual(select(result, 'attack')[0]['line'], 2)
        self.assertEqual(select(result, 'secondaryAttack')[0]['trigger'], 'load')
        self.assertEqual(select(result, 'cancelProjectile')[0]['frame'], 2)
        self.assertEqual(result['completionFrames'], [8])
        deferred = analyze('技能容器-虎拳', [
            script(1, 'onClipEvent(unload){ _root.子弹区域shoot传递(this); }', 'clip')])
        self.assertIsNone(deferred['firstAnyEffectFrame'])
        self.assertEqual(deferred['coverage'], 'partial')

    def test_skip_strings_comments_and_deferred_code(self):
        body = """
        // _root.技能函数.气动波攻击();
        var 文本:String = "/* // 气动波攻击() */";
        /* _root.技能路由.动画完毕(this,_parent); */
        function 演示() { _root.技能函数.气动波攻击(); }
        this.onUnload = function ():Void { _root.技能函数.气动波攻击(); };
        this.别名 = _root.技能函数.气动波攻击;
        """
        result = analyze('技能容器-气动波', [script(1, body), script(3, 'this.别名();')])
        self.assertEqual(result['completionFrames'], [])
        self.assertEqual(len(result['events']), 1)
        self.assertEqual(result['firstAttackFrame'], 3)
        self.assertEqual(result['events'][0]['symbol'], '别名')
        self.assertEqual(result['events'][0]['helper'], '气动波攻击')

    def test_alias_scope_and_overwrite(self):
        rows = [script(1, '气动波攻击 = _root.技能函数.气动波攻击;'),
                script(2, 'onClipEvent(load) {气动波攻击();}', 'clip'),
                script(3, '气动波攻击 = other; 气动波攻击();')]
        result = analyze('技能容器-气动波', rows)
        self.assertEqual(len(select(result, 'unresolved')), 2)
        self.assertIsNone(result['firstAttackFrame'])
        self.assertEqual(result['coverage'], 'partial')

    def test_if_else_loops_and_unguarded_followup(self):
        body = """
        if (ready) {
            while (i < count) _root.技能函数.气动波攻击();
        } else if (wait) gotoAndStop(4);
        _root.技能路由.动画完毕(this, _parent);
        """
        result = analyze('技能容器-气动波', [script(8, body)])
        self.assertTrue(result['hasConditionalAttack'])
        self.assertEqual(select(result, 'attack')[0]['guard'], '(ready)&&(i<count)')
        self.assertEqual(result['jumps'][0]['guard'], '(!(ready))&&(wait)')
        self.assertFalse(select(result, 'complete')[0]['conditional'])

    def test_dynamic_calls_and_dynamic_jumps_need_review(self):
        base = '_root.技能函数.气动波攻击(); _root.技能路由.动画完毕(this,_parent);'
        for extra in ['_root.技能函数[ability]();', 'gotoAndPlay(nextLabel);',
                      'gotoAndPlay(ok ? "a" : "b");', 'flag && _root.技能函数.气动波攻击();',
                      'if (bad {']:
            with self.subTest(extra=extra):
                result = analyze('技能容器-气动波', [script(1, extra), script(2, base)])
                self.assertEqual(result['coverage'], 'partial')
                self.assertTrue(result['dynamicSites'])
                if result['jumps']:
                    self.assertIsNone(result['jumps'][0]['target'])
        result = analyze('技能容器-小跳', [script(1, '_root.技能函数.位移技能起手(this,a,b);')])
        self.assertEqual(result['jumps'], [])
        self.assertEqual(result['dynamicSites'][0]['reason'], 'branchLabels')

    def test_unsupported_name_never_inherits_a_similar_skill(self):
        result = analyze('战技容器-龙斩', [script(3, '下一代攻击();')])
        self.assertFalse(result['knownProfile'])
        self.assertEqual(result['coverage'], 'unsupported')
        self.assertEqual(result['unknownSymbols'], ['下一代攻击'])
        result = analyze('技能容器-新技能', [script(7, '_root.子弹区域shoot(this);')])
        self.assertEqual(result['coverage'], 'partial')
        self.assertIsNone(result['firstAttackFrame'])
        self.assertIsNone(result['firstEffectFrame'])
        self.assertEqual(result['firstAnyEffectFrame'], 7)

    def test_invalid_frame_fails_explicitly(self):
        with self.assertRaises(ValueError):
            analyze('技能容器-龙斩', [script(0, '龙斩气伤();')])


if __name__ == '__main__':
    unittest.main()
