"""Exercise developer edits without changing checked-out assets or invoking Flash."""
import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools.skill_catalog import catalog, changes, pipeline, profiles, xfl
from tools.skill_catalog.test_swf import movie, sprite, export, tag, call


class Publisher(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.lib = 'flashswf/arts/things0'
        self.upstream = self.root / self.lib
        self.swf = self.upstream.with_suffix('.swf')
        self.link = '技能容器-气动波'
        self.path = self.upstream / 'LIBRARY/任意目录/与技能不同名.xml'
        self.path.parent.mkdir(parents=True)
        self.dom = self.upstream / 'DOMDocument.xml'
        self.dom.write_text('<doc><symbols><Include href="任意目录/与技能不同名.xml"/></symbols></doc>', encoding='utf8')
        self.profiles = {'huofengSkills': []}

    def author(self, frame, fn='气动波攻击'):
        self.path.write_text(f'''<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/"
linkageExportForAS="true" linkageIdentifier="{self.link}"><timeline><DOMTimeline><layers>
<DOMLayer name="事件"><frames><DOMFrame index="{frame - 1}"><Actionscript>
<script><![CDATA[_root.技能函数.{fn}(10);]]></script></Actionscript></DOMFrame>
<DOMFrame index="9"><Actionscript><script>_root.技能路由.动画完毕(this,_parent);</script></Actionscript>
</DOMFrame></frames></DOMLayer></layers></DOMTimeline></timeline></DOMSymbolItem>''', encoding='utf8')

    def publish(self, frame, fn='气动波攻击'):
        frames = [b''] * 10
        frames[frame-1] = tag(12, call(fn))
        frames[-1] = tag(12, call('动画完毕'))
        self.swf.write_bytes(movie(sprite(7, *frames), export(7, self.link)))

    def read(self):
        return catalog.library(self.root, self.lib, self.profiles)[0][self.link]

    def test_move_requires_republish(self):
        self.author(7)
        self.publish(7)
        a = self.read()
        self.author(5)
        with self.assertRaisesRegex(ValueError, 'scriptFrames'):
            self.read()
        self.publish(5)
        b = self.read()
        self.assertEqual((a['analysis']['firstAttackFrame'], b['analysis']['firstAttackFrame']), (7, 5))
        self.assertNotEqual(a['behaviorHash'], b['behaviorHash'])
        self.assertEqual(a['analysis']['completionFrames'], [10])

    def test_discrepant_symbol_even_at_same_time(self):
        self.author(8)
        self.publish(8, '错招')
        with self.assertRaisesRegex(ValueError, '找不到 气动波攻击'):
            self.read()

    def test_new_unknown_discovered_without_guessing(self):
        self.link = '战技容器-气动波'
        self.author(3, '新效果')
        self.publish(3, '新效果')
        self.assertIsNone(self.read()['analysis']['firstAttackFrame'])
        self.assertNotEqual(self.read()['analysis']['coverage'], 'reviewed')
        self.dom.write_text('<doc><symbols><Include href="任意目录/与技能不同名.xml"/>' +
                            '<Include href="任意目录/与技能不同名.xml"/></symbols></doc>', encoding='utf8')
        with self.assertRaisesRegex(ValueError, '重复'):
            self.read()

    def test_unpublished_or_unregistered(self):
        self.author(8)
        self.link = '战技容器-另一招'
        self.publish(8)
        with self.assertRaisesRegex(ValueError, 'linkage 集合不符'):
            self.read()

    def test_only_adjacent_identical_load_handlers_can_be_omitted(self):
        a = dict(frame=6, duration=2, layerIndex=1, body='onClipEvent(load){test();}',
                 libraryItemName='A', instanceName='', kind='clip')
        b = dict(a, frame=8)
        binary = {'actions': [{'frame': 6, 'events': ['load']}]}
        active, ignored = xfl.published_scripts([a, b], binary)
        self.assertEqual(active, [a])
        self.assertEqual(ignored[0]['frame'], 8)
        for change in [dict(frame=9), dict(layerIndex=2), dict(instanceName='other'),
                       dict(body='onClipEvent(load){other();}')]:
            self.assertFalse(xfl.published_scripts([a, dict(b, **change)], binary)[1])


class Profiles(unittest.TestCase):
    def test_comments_and_invalid_definitions(self):
        self.assertEqual(profiles.uncomment('/* 旧表 */"斜//线"//尾'), ' "斜//线" ')
        source = (pipeline.ROOT / profiles.MERC).read_text(encoding='utf-8-sig')
        data = profiles.parse_merc(source)
        self.assertTrue(data)
        with self.assertRaises(ValueError):
            profiles.parse_merc(source.replace('_root.主角函数.人形怪技能表 =', '人形怪技能表.push(dynamic());_root.主角函数.人形怪技能表 ='))

    def test_actor_isolation(self):
        p = profiles.load_profiles(pipeline.ROOT)
        self.assertIn('cooldownMs', p['player']['兴奋剂'])
        self.assertIn('cooldown', p['mercenary']['兴奋剂'])
        self.assertIn('cooldown', p['tigerGround']['兴奋剂'])
        self.assertNotIn('cooldownMs', p['mercenary']['兴奋剂'])


class Refresh(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.path = self.root / pipeline.DEFAULT
        for prefix in xfl.LIBRARIES:
            lib = self.root / (prefix + '.swf')
            lib.parent.mkdir(parents=True, exist_ok=True)
            lib.write_bytes(b'fixture')
        self.db = {'schema': catalog.SCHEMA, 'containers': {}, 'dependencies': [],
                   'profiles': dict(mercenary={}, tigerGround={}, player={}, metadataDifferences={},
                                    mercenaryOrder=[], tigerOrder=[])}
        self.db['catalogHash'] = xfl.fingerprint(self.db)

    def test_check_is_read_only_and_failed_build_keeps_last_good(self):
        with patch.object(pipeline, 'build', return_value=self.db):
            with self.assertRaises(ValueError):
                pipeline.refresh(self.root, check=True)
            self.assertFalse(self.path.exists())
            pipeline.refresh(self.root)
            initial = self.path.read_bytes()
            date = self.path.stat().st_mtime_ns
            pipeline.refresh(self.root, check=True)
            pipeline.refresh(self.root)
            self.assertEqual(date, self.path.stat().st_mtime_ns)
        with patch.object(pipeline, 'build', side_effect=ValueError('unpublished')):
            with self.assertRaises(ValueError):
                pipeline.refresh(self.root)
        self.assertEqual(initial, self.path.read_bytes())
        self.path.write_text('{}', encoding='utf8')
        with patch.object(pipeline, 'build', return_value=self.db):
            with self.assertRaises(ValueError):
                pipeline.refresh(self.root, check=True)
            self.assertEqual(self.path.read_text(), '{}')
            pipeline.refresh(self.root)
            self.assertEqual(self.path.read_bytes(), initial)

    def test_concurrent_input_edit_rejected(self):
        with patch.object(pipeline, 'build', return_value=self.db), patch.object(
                pipeline, 'inputs', side_effect=[{'a': 1}, {'a': 2}]):
            with self.assertRaisesRegex(ValueError, '扫描期间'):
                pipeline.refresh(self.root)
        self.assertFalse(self.path.exists())

    def test_explicit_baseline_cannot_authorize_overwriting_foreign_output(self):
        other = self.root / 'not-a-catalog.json'
        other.write_bytes(b'{}')
        with patch.object(pipeline, 'build', return_value=self.db), self.assertRaises(ValueError):
            pipeline.refresh(self.root, other, previous=self.db)
        self.assertEqual(other.read_bytes(), b'{}')

    def test_incompatible_local_cache_is_regenerated(self):
        legacy = {**self.db, 'dependencies': {}}
        del legacy['catalogHash']
        legacy['catalogHash'] = xfl.fingerprint(legacy)
        pipeline.atomic_write(self.path, pipeline.serialize(legacy))
        with patch.object(pipeline, 'build', return_value=self.db):
            pipeline.refresh(self.root)
        self.assertEqual(pipeline.read_snapshot(self.path), self.db)

    def test_watch_retries_failed_child_with_unchanged_timestamp(self):
        from tools.skill_catalog import __main__ as cli
        path = self.root / 'out.json'
        path.touch()
        with patch.object(cli, 'inputs', return_value={'unchanged': 1}), \
             patch.object(cli.subprocess, 'run') as worker, \
             patch.object(cli.time, 'sleep', side_effect=[None, None, KeyboardInterrupt]):
            worker.side_effect = [cli.subprocess.CompletedProcess([], 1), cli.subprocess.CompletedProcess([], 0)]
            with self.assertRaises(KeyboardInterrupt):
                cli.watch(path, 1)
            self.assertEqual(worker.call_count, 2)

    def test_invalidation_reordering_and_publication_drift(self):
        r = dict(analysis=dict(coverage='reviewed'), logic=dict(dependencyIds=[0]),
                 timingKey='a', logicKey='b', scriptHash='c', behaviorHash='d')
        self.db.update(containers={'old': r, 'kept': r, 'constant': r},
                       dependencies=[{'key': 'common', 'sha256': 'abc'}])
        new = copy.deepcopy(self.db)
        new['containers'].pop('old')
        new['containers']['constant'] = dict(r, logic=dict(dependencyIds=[1]))
        new['containers']['kept'] = dict(r, scriptHash='changed', timingKey='e')
        new['containers']['added'] = r
        new['profiles']['mercenary']['小跳'] = {}
        diff = changes.changes(self.db, new)
        self.assertEqual(diff['removed'], ['old'])
        self.assertEqual(diff['added'], ['added'])
        self.assertEqual(diff['profileChanges']['mercenary'], ['小跳'])
        self.assertEqual(diff['needsCalibration'], {'added': ['new'], 'kept': ['timeline']})
        self.assertEqual(diff['checkPublication'], ['kept'])
        self.assertNotIn('constant', diff['updated'])
