#!/usr/bin/env python3
"""Checks the asset audit/edit boundary, not Flash compilation or execution."""
from pathlib import Path
import importlib.util
import unittest

SPEC = importlib.util.spec_from_file_location('counter_assets', Path(__file__).with_name('audit-wave-counter-assets.py'))
audit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(audit)


def pair(unit='_parent'):
    owner = '_root.gameworld[' + unit + '.产生源]'
    return owner + '.僵尸型敌人场上实际人数--;\n  ' + owner + '.僵尸型敌人总个数--;'


def xml(script):
    return ('<?xml version="1.0" encoding="utf-8"?>\n'
            '<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/" name="enemy" linkageExportForAS="true">'
            '<timeline><DOMTimeline><layers><DOMLayer name="death"><frames><DOMFrame index="12">'
            '<Actionscript><script><![CDATA[' + script + ']]></script></Actionscript>'
            '</DOMFrame></frames></DOMLayer></layers></DOMTimeline></timeline></DOMSymbolItem>').encode()


class CounterAssetBoundaryTest(unittest.TestCase):
    def test_exact_pair_keeps_receiver_and_surrounding_effects(self):
        for unit in ('_parent', 'this', '_parent._parent'):
            source = 'if (hp <= 0) {\n' + pair(unit) + '\n计算经验值(); add2map(this, 2); }'
            candidate, count = audit.patch_xml(xml(source), {0})
            self.assertEqual(count, 1)
            self.assertIn((audit.BRIDGE + unit + ');').encode(), candidate)
            self.assertEqual(candidate, xml(source.replace(pair(unit), audit.BRIDGE + unit + ');')))

    def test_comment_and_log_examples_do_not_become_writes_or_edits(self):
        source = '/* ' + pair() + ' */\ntrace("僵尸型敌人总个数--");\n' + pair()
        members = {'LIBRARY/enemy.xml': xml(source)}
        rows, failures = audit.graph_and_counter_rows('author', members, True)
        self.assertEqual(failures, [])
        self.assertEqual(rows[0]['counter_writes'], 2)
        self.assertEqual(rows[0]['exact_pairs'], 1)
        candidate, count = audit.patch_xml(xml(source), {0})
        self.assertEqual(count, 1)
        self.assertIn(('/* ' + pair() + ' */').encode(), candidate)

    def test_literal_property_keys_are_unhandled_writes(self):
        source = '_root.gameworld[this.产生源]["僵尸型敌人总个数"]--;'
        rows, failures = audit.graph_and_counter_rows('author', {'LIBRARY/enemy.xml': xml(source)}, True)
        self.assertEqual(failures, [])
        self.assertEqual(rows[0]['counter_writes'], 1)
        self.assertEqual(rows[0]['unpaired_writes'], 1)

    def test_unreachable_author_is_retained(self):
        rows, _ = audit.graph_and_counter_rows('historical', {'LIBRARY/enemy.xml': xml(pair())}, False)
        self.assertEqual(rows[0]['decision'], 'retain_unreachable')

    def test_prefix_decrement_is_not_silently_omitted(self):
        source = '--_root.gameworld[_parent["产生源"]]["僵尸型敌人总个数"];'
        rows, _ = audit.graph_and_counter_rows('historical', {'LIBRARY/enemy.xml': xml(source)}, False)
        self.assertEqual(rows[0]['counter_writes'], 1)
        self.assertEqual(rows[0]['unpaired_writes'], 1)

    def test_reviewed_wings_prefix_pair_keeps_load_callback(self):
        source = ('onClipEvent (load) {\n++_root["电梯死亡敌人计数"];\n'
                  '--_root.gameworld[_parent["产生源"]]["僵尸型敌人场上实际人数"];\n'
                  '--_root.gameworld[_parent["产生源"]]["僵尸型敌人总个数"];\n'
                  'firesound = new Sound();\n}')
        candidate, count = audit.patch_xml(xml(source), {0})
        self.assertEqual(count, 1)
        self.assertIn(b'onClipEvent (load)', candidate)
        self.assertIn('++_root["电梯死亡敌人计数"];'.encode(), candidate)
        self.assertIn((audit.BRIDGE + '_parent);').encode(), candidate)

    def test_no_script_change_preserves_entire_file(self):
        raw = b'\xef\xbb\xbf' + xml(pair())
        candidate, count = audit.patch_xml(raw, set())
        self.assertEqual(candidate, raw)
        self.assertEqual(count, 0)


if __name__ == '__main__':
    unittest.main()
