"""Focused counterexamples for the healing source gate; no Flash or save writes."""
import copy
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import unittest
from unittest import mock
import xml.etree.ElementTree as ET

import verify_assets as gate


def xml_script(code):
    root = ET.Element('root')
    ET.SubElement(root, 'script').text = code
    return ET.tostring(root, encoding='unicode')


def script_nodes(root):
    return [n for n in root.iter() if n.tag.split('}')[-1] == 'script']


def duplicate_healing_frame(text, bridge):
    root = ET.fromstring(text)
    parents = {child: parent for parent in root.iter() for child in parent}
    for frame in root.iter():
        if frame.tag.split('}')[-1] != 'DOMFrame': continue
        if not any(gate.bridge_calls(gate.Code(n.text or ''), bridge) for n in script_nodes(frame)): continue
        added = copy.deepcopy(frame)
        siblings = list(parents[frame])
        added.set('index', str(max(int(n.get('index', '0')) + int(n.get('duration', '1')) for n in siblings)))
        parents[frame].append(added)
        return ET.tostring(root, encoding='unicode')
    raise AssertionError('No real healing frame for authoring counterexample')


class IncrementTests(unittest.TestCase):
    def test_function_locals_parameters_and_hoisting_are_not_unit_hp(self):
        for code in [
            'function sum() { var hp = 1; hp += 2; }',
            'function sum(hp:Number) { hp++; }',
            'function sum() { hp++; var hp:Number; }',
            'function sum() { var x = call(1, 2), hp = 0; hp += 2; }',
            'function sum(hp) { function inner() { hp += 2; } }',
        ]:
            with self.subTest(code=code): self.assertEqual(gate.direct_heals(code), [])

    def test_local_names_never_mask_shared_properties_or_outer_writes(self):
        for code in [
            'function f() { var hp = 0; this.hp += 2; }',
            'function f(hp) { _parent.hp++; }',
            'function f() { function inner() { var hp; } hp++; }',
            'function f() { var hp; with(unit) { hp += 1; } }',
            'var hp = 0; hp += 1;',
            'unit["hp"]++;', '++unit.hp;',
        ]:
            with self.subTest(code=code): self.assertTrue(gate.direct_heals(code))

    def test_accessor_functions_keep_their_own_locals_and_parameters(self):
        for method in ['function get value():Number { var hp:Number=0; hp++; return hp; }',
                       'function set value(hp:Number):Void { hp+=1; }',
                       'function get value():Number { hp++; var hp:Number; return hp; }']:
            with self.subTest(method=method):
                self.assertEqual(gate.direct_heals('class Counter {' + method + '}'), [])
                self.assertTrue(gate.direct_heals('class Counter {' + method.replace('hp++;', 'this.hp++;').replace('hp+=1;', 'this.hp+=1;') + '}'))

    def test_with_bodies_do_not_prove_outer_locals_but_inner_parameters_stay_local(self):
        for body in ['hp+=1;', '{hp+=1;}', 'if(first) hp+=1; else hp+=2;']:
            with self.subTest(body=body):
                self.assertTrue(gate.direct_heals('function f(){var hp; with(unit) ' + body + '}'))
        self.assertEqual(gate.direct_heals('function f(){var hp; with(unit) trace("x"); hp+=1;}'), [])
        self.assertEqual(gate.direct_heals('function f(){var hp; with(unit){var g=function(hp){hp+=1;};g(0);}}'), [])
        self.assertTrue(gate.direct_heals('function f(){var hp; with(unit){var g=function(){hp+=1;};g();}}'))

    def test_proven_nonpositive_changes_pass_but_positive_and_unknown_still_fail(self):
        for code in ['unit.hp += -2;', 'unit.hp += (-3 + 1);', 'unit.hp += 0;',
                     'unit.hp = unit.hp + -2;', 'unit.hp -= 3;']:
            with self.subTest(code=code): self.assertEqual(gate.direct_heals(code), [])
        for code in ['unit.hp += 2;', 'unit.hp = unit.hp - (-2);', 'unit.hp -= -1;',
                     'unit.hp += -2; unit.hp += 3;', 'unit.hp +=\n-1\n+2;']:
            with self.subTest(code=code): self.assertTrue(gate.direct_heals(code))
        for expr in ['amount', '-damage', '1 / 0', 'NaN']:
            findings = gate.hp_writes('unit.hp += ' + expr + ';')
            self.assertEqual(findings[0]['kind'], 'unresolved increment')

    def test_comments_strings_and_formatting_are_not_new_writes(self):
        self.assertEqual(gate.direct_heals('// unit.hp += 2;\nvar text="hp++";'), [])
        self.assertEqual(gate.direct_heals('unit.hp += 2;'), gate.direct_heals('unit . hp /*why*/ +=\n2;'))
        self.assertEqual(gate.hp_writes('/* first\nsecond */\nunit.hp++;')[0]['line'], 3)

    def test_real_git_diff_accepts_local_and_damage_then_rejects_added_heal(self):
        with tempfile.TemporaryDirectory(prefix='heal-diff-') as name:
            root = Path(name)
            def git(*args): return subprocess.check_output(['git', *args], cwd=root, stderr=subprocess.DEVNULL)
            git('init', '-q')
            file = root / 'scripts' / 'authoring.as'
            file.parent.mkdir()
            file.write_text('// independent baseline\n', encoding='utf-8')
            git('add', 'scripts/authoring.as')
            git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', '隔离样本')
            base = git('rev-parse', 'HEAD').decode().strip()
            with mock.patch.object(gate, 'ROOT', root):
                file.write_text('function local(hp) { hp += 3; }\nunit.hp += -3;\n', encoding='utf-8')
                self.assertEqual(gate.compare_diff(base), 1)
                file.write_text(file.read_text() + 'unit.hp += 3;\n', encoding='utf-8')
                with self.assertRaisesRegex(ValueError, r'HEAL_ADDED_WRITE.*scripts/authoring.as.*unit.hp'):
                    gate.compare_diff(base)


class AssetSeamTests(unittest.TestCase):
    def test_current_asset_contract_entry(self):
        result = gate.validate_assets()
        self.assertGreater(result['healingBranches'], 0)
        self.assertGreater(result['displayResets'], 0)

    def test_every_current_bridge_rejects_single_deletion_and_adjacent_duplication(self):
        exercised = 0
        for source in gate.CONTRACT['sources']:
            for member in source['members']:
                text = gate.member_text(source['source'], member['path'])
                root = ET.fromstring(text)
                for node in script_nodes(root):
                    original = node.text or ''
                    code = gate.Code(original)
                    for call in gate.bridge_calls(code, member['bridge']):
                        start, end = code.matches[call['start']].start(), code.matches[call['end']].end()
                        where = source['source'] + ' :: ' + member['path']
                        with self.subTest(where=where, offset=start):
                            node.text = original[:start] + original[end:]
                            with self.assertRaisesRegex(ValueError, 'HEAL_SEAM_MISSING'):
                                gate.verify_member(ET.tostring(root, encoding='unicode'), member['bridge'], where)
                            node.text = original[:end] + ';' + original[start:end] + original[end:]
                            with self.assertRaisesRegex(ValueError, 'HEAL_DUPLICATE'):
                                gate.verify_member(ET.tostring(root, encoding='unicode'), member['bridge'], where)
                            node.text = original
                        exercised += 1
        self.assertGreater(exercised, 0)

    def test_additional_independent_healing_frame_and_local_math_are_allowed(self):
        source = next(s for s in gate.CONTRACT['sources'] if s['source'].endswith('蓝环章鱼烧.fla'))
        member = source['members'][0]
        text = gate.member_text(source['source'], member['path'])
        before = gate.verify_member(text, member['bridge'], member['path'])
        added = duplicate_healing_frame(text, member['bridge'])
        self.assertEqual(gate.verify_member(added, member['bridge'], member['path']), before + 1)
        root = ET.fromstring(added)
        script_nodes(root)[0].text += '\nfunction count(hp) { hp += 2; }\n_parent.hp += -2;'
        self.assertEqual(gate.verify_member(ET.tostring(root, encoding='unicode'), member['bridge'], member['path']), before + 1)
        script_nodes(root)[0].text += '\n_parent.hp += 2;'
        with self.assertRaisesRegex(ValueError, 'HEAL_DIRECT_WRITE'):
            gate.verify_member(ET.tostring(root, encoding='unicode'), member['bridge'], member['path'])

    def test_wrong_target_cannot_satisfy_the_current_hp_opportunity(self):
        code = 'function 集体加血() { if (unit.hp > 0 && unit.hp < unit.hp满血值) {' \
               '_root.加血动作.单位HP_capped(other, 5); _root.效果("药剂动画-2",unit._x,unit._y,100); } }'
        with self.assertRaisesRegex(ValueError, 'HEAL_SEAM_MISSING'):
            gate.verify_member(xml_script(code), '单位HP_capped', 'fixture')

    def test_uncalled_nested_function_cannot_satisfy_outer_healing_marker(self):
        code = 'function 集体加血(){if(unit.hp>0&&unit.hp<unit.hp满血值){' \
               'function delayed(){_root.加血动作.单位HP_capped(unit,5);}' \
               '_root.效果("药剂动画-2",unit._x,unit._y,100);}}'
        with self.assertRaisesRegex(ValueError, 'HEAL_SEAM_MISSING'):
            gate.verify_member(xml_script(code), '单位HP_capped', 'fixture')

    def test_low_hp_retreat_and_ordinary_effects_do_not_imply_healing(self):
        nonheal = 'if (unit.hp < unit.hp满血值) {' \
                  'unit.状态 = "撤退"; _root.播放音效("警报"); _root.效果("低血提醒",unit._x,unit._y,100); }'
        heal = 'if (unit.hp > 0 && unit.hp < unit.hp满血值) {' \
               '_root.加血动作.单位HP_capped(unit,5); _root.效果("药剂动画-2",unit._x,unit._y,100); }'
        code = 'function 集体加血() { ' + nonheal + heal + ' } ' + nonheal
        self.assertEqual(gate.verify_member(xml_script(code), '单位HP_capped', 'fixture'), 1)
        # Effects remain authored content; changing one is not itself an error.
        self.assertEqual(gate.verify_member(xml_script(code.replace('药剂动画-2', '新治疗特效')), '单位HP_capped', 'fixture'), 1)

    def test_distinct_authored_heals_to_the_same_target_are_not_a_count_violation(self):
        code = 'if (unit.hp > 0 && unit.hp < unit.hp满血值) {' \
               '_root.加血动作.单位HP_capped(unit, 5); _root.加血动作.单位HP_capped(unit, 8); }'
        self.assertEqual(gate.verify_member(xml_script(code), '单位HP_capped', 'fixture'), 2)

    def test_independent_authored_conditions_do_not_become_duplicate_settlements(self):
        heal = '_root.加血动作.单位HP_capped(unit,5);'
        for code in ['if (first) ' + heal + 'if (second) ' + heal,
                     'if (first) ' + heal + heal,
                     'while (first) ' + heal + heal,
                     'for (' + heal + heal + 'unit.tick++) {}',
                     heal + 'unit.phase++;' + heal]:
            with self.subTest(code=code):
                self.assertEqual(gate.verify_member(xml_script(code), '单位HP_capped', 'fixture'), 2)

    def test_each_current_restoration_requires_its_own_display_reset(self):
        for reset in gate.CONTRACT['displayResets']:
            text = gate.member_text(reset['source'], reset.get('member'))
            root = ET.fromstring(text)
            for node in script_nodes(root):
                original = node.text or ''
                code = gate.Code(original)
                for call in gate.bridge_calls(code, '失效治疗显示'):
                    start, end = code.matches[call['start']].start(), code.matches[call['end']].end()
                    for replacement in ['', '_root.加血动作.失效治疗显示(other)']:
                        node.text = original[:start] + replacement + original[end:]
                        with self.assertRaisesRegex(ValueError, 'DISPLAY_RESET_MISSING'):
                            gate.verify_display_resets(ET.tostring(root, encoding='unicode'), reset['source'])
                    node.text = original

    def test_new_restoration_pair_does_not_need_a_historical_count_update(self):
        code = '_parent.hp = _parent.hp满血值; _root.加血动作.失效治疗显示(_parent);'
        self.assertEqual(gate.verify_display_resets(xml_script(code + '\n' + code), 'fixture'), 2)
        # An independent cleanup is legal, but cannot substitute for another target's missing cleanup.
        self.assertEqual(gate.verify_display_resets(xml_script(code + '_root.加血动作.失效治疗显示(other);'), 'fixture'), 1)

    def test_restoration_allows_diagnostics_but_requires_later_unconditional_cleanup(self):
        restore = '_parent.hp = _parent.hp满血值;'
        cleanup = '_root.加血动作.失效治疗显示(_parent);'
        self.assertEqual(gate.verify_display_resets(xml_script(restore + 'trace("restored");' + cleanup), 'fixture'), 1)
        for code in [cleanup + restore,
                     restore + 'if (debug) { ' + cleanup + ' }',
                     restore + 'if (debug) ' + cleanup,
                     restore + 'debug && ' + cleanup,
                     restore + 'function delayed() { ' + cleanup + ' }']:
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, 'DISPLAY_RESET_MISSING'):
                gate.verify_display_resets(xml_script(code), 'fixture')

    def test_local_hp_initialization_does_not_acquire_a_display_reset_obligation(self):
        restore = '_parent.hp=_parent.hp满血值;_root.加血动作.失效治疗显示(_parent);'
        local = 'function f(){var hp=hp满血值;}'
        self.assertEqual(gate.verify_display_resets(xml_script(restore + local), 'fixture'), 1)
        # Exercise the same legal helper insertion in an actual registered member.
        reset = gate.CONTRACT['displayResets'][0]
        root = ET.fromstring(gate.member_text(reset['source'], reset.get('member')))
        original = ET.tostring(root, encoding='unicode')
        expected = gate.verify_display_resets(original, reset['source'])
        script_nodes(root)[0].text += local
        self.assertEqual(gate.verify_display_resets(ET.tostring(root, encoding='unicode'), reset['source']), expected)
        with self.assertRaisesRegex(ValueError, 'DISPLAY_RESET_MISSING'):
            gate.verify_display_resets(xml_script(restore + 'function f(){var hp;this.hp=this.hp满血值;}'), 'fixture')

    def test_same_function_return_before_cleanup_is_not_a_valid_pair(self):
        restore, cleanup = '_parent.hp=_parent.hp满血值;', '_root.加血动作.失效治疗显示(_parent);'
        for middle in ['return;', 'if(skip){return;}', 'if(skip)return;', 'while(skip){return;}']:
            code = 'function f(){' + restore + middle + cleanup + '}'
            with self.subTest(middle=middle), self.assertRaisesRegex(ValueError, 'DISPLAY_RESET_MISSING'):
                gate.verify_display_resets(xml_script(code), 'fixture')
        for middle in ['trace("restored");', 'function helper(){return;}',
                       'var helper=function(){return;};',
                       'while(skip){if(stop)break;trace("tick");}',
                       'for(var i=0;i<2;i++){if(i)continue;break;}',
                       'do{break;}while(skip);', 'switch(mode){case 1:break;}']:
            code = 'function f(){' + restore + middle + cleanup + '}'
            with self.subTest(middle=middle):
                self.assertEqual(gate.verify_display_resets(xml_script(code), 'fixture'), 1)

    def test_loop_jump_that_skips_cleanup_is_rejected(self):
        restore, cleanup = '_parent.hp=_parent.hp满血值;', '_root.加血动作.失效治疗显示(_parent);'
        for jump in ['break;', 'continue;', 'if(skip){break;}', 'if(skip)continue;']:
            code = 'function f(){while(active){' + restore + jump + cleanup + '}}'
            with self.subTest(jump=jump), self.assertRaisesRegex(ValueError, 'DISPLAY_RESET_MISSING'):
                gate.verify_display_resets(xml_script(code), 'fixture')


def replay_baseline(ref):
    old = types.ModuleType('old_healing_gate')
    old.__file__ = gate.__file__
    source = gate.git_bytes('show', ref + ':tools/heal-numbers/verify_assets.py').decode('utf-8-sig')
    exec(compile(source, old.__file__, 'exec'), old.__dict__)
    old.CONTRACT = json.loads(gate.git_bytes('show', ref + ':tools/heal-numbers/asset-contract.json'))
    result = {'baseline': ref, 'evidence': 'actual gate code and in-memory XML input changes; no SWF/AVM1 claim', 'cases': []}
    for label, code in [('function local hp', 'function sum() { var hp = 0; hp += 2; }'),
                        ('negative increment', '_parent.hp += -2;')]:
        before, after = old.direct_heals(code), gate.direct_heals(code)
        assert before and not after
        result['cases'].append({'case': label, 'baseline': before, 'candidate': after})
    entry = next(s for s in gate.CONTRACT['sources'] if s['source'].endswith('蓝环章鱼烧.fla'))
    member = entry['members'][0]
    text = gate.member_text(entry['source'], member['path'])
    added = duplicate_healing_frame(text, member['bridge'])
    for name, module in [('baseline', old), ('candidate', gate)]:
        original_reader = module.member_text
        def reader(source, path=None):
            return added if source == entry['source'] and path == member['path'] else original_reader(source, path)
        verdict, error = True, None
        try:
            with mock.patch.object(module, 'member_text', reader), mock.patch.object(sys, 'argv', [gate.__file__]), contextlib.redirect_stdout(io.StringIO()):
                module.main()
        except ValueError as exc:
            verdict, error = False, str(exc)
        assert verdict == (name == 'candidate')
        result['cases'].append({'case': 'additional real XFL healing frame', 'gate': name, 'passed': verdict, 'error': error})
    print(json.dumps(result, ensure_ascii=False, indent=2))
    for archive in old.archives.values(): archive.close()


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--baseline-ref':
        replay_baseline(sys.argv[2])
    else:
        unittest.main()
