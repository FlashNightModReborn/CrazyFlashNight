import json
import hashlib
import io
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import enemy_motion_scan as scan
import enemy_motion_gate as gate
import hurtbox_audit as inputs


def xml(name, body='', child='', linkage=None):
    link = ' linkageIdentifier="%s" linkageExportForAS="true"' % linkage if linkage else ''
    return ('<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/" name="%s"%s>'
            '<timeline><DOMTimeline name="a0"><layers><DOMLayer name="script"><frames>'
            '<DOMFrame index="7" name="a0"><Actionscript><script><![CDATA[%s]]></script></Actionscript>'
            '<elements>%s</elements></DOMFrame></frames></DOMLayer></layers></DOMTimeline></timeline>'
            '</DOMSymbolItem>' % (name, link, body, child)).encode()


def tag(code, data=b''):
    return struct.pack('<H', code << 6 | (len(data) if len(data)<63 else 63)) + (struct.pack('<I', len(data)) if len(data)>=63 else b'') + data


def action(code, body=b''):
    return bytes([code]) + (struct.pack('<H', len(body)) + body if code>=128 else b'')


def push_string(text):
    return action(0x96, b'\0' + text.encode() + b'\0')


def swf(program):
    body = b'\x08\x00' + struct.pack('<HH', 30 << 8, 1) + tag(12, program) + tag(1) + tag(0)
    return b'FWS\x06' + struct.pack('<I', 8+len(body)) + body


class SourceTests(unittest.TestCase):
    def test_bare_root_coordinates_are_scanned(self):
        self.assertTrue(scan.MOTION_HINT.search('_x = 10;'))
        self.assertEqual(scan.statements('_x = 10;')[0]['property'], '_x')

    def test_unknown_dynamic_scope_stays_review(self):
        self.assertTrue(any(r['kind']=='dynamic_review' for r in scan.statements('with (_parent) { Z = target.Z; }')))

    def test_as2_actor_alias_write_is_reviewable(self):
        row = scan.statements('var a = unit; a.Z = target.Z;')[0]
        row.update(path='scripts/enemy.as', sourceRole='production_as2', context={})
        scan.classify(row,{})
        self.assertEqual(row['risk'],'HIGH')

    def test_comments_and_string_mentions_are_not_writes(self):
        self.assertEqual(scan.statements('// u.Z = target.Z;\n/* u._x += 5 */\ntrace("u.Z = target.Z");'), [])

    def test_production_colocated_tests_remain_fixtures(self):
        self.assertEqual(scan.script_role('scripts/classes/GroundTargetMotionEnemyTest.as'),'test_or_fixture')
        self.assertEqual(scan.script_role('scripts/classes/PlayerTemplateUnitFixture.as'),'test_or_fixture')
        self.assertEqual(scan.script_role('scripts/classes/Enemy.as'),'production_as2')

    def test_bullet_coordinates_do_not_exempt_victim_writes(self):
        rows=scan.statements('bullet.Z = ground; bullet._x += 3; victim.Z = target.Z;')
        for row in rows:
            row.update(path='scripts/classes/bullet/Movement.as',sourceRole='production_as2',context={})
            scan.classify(row,{})
        self.assertEqual(rows[0]['category'],'PROJECTILE_COORDINATE_REVIEW')
        self.assertTrue(all(r['risk']!='HIGH' for r in rows[:2]))
        self.assertEqual(rows[2]['risk'],'HIGH')

    def test_commented_legacy_follow_retains_live_wrapper_policy(self):
        text='/* _parent.Z轴坐标 = target.Z轴坐标; _parent.攻击时移动(Math.abs(target._x)-160); */ _parent.X轴追踪移动(160); _parent.Z轴追踪移动();'
        rows=scan.statements(text)
        self.assertTrue(all(r['kind']=='motion_call' for r in rows))
        self.assertFalse(any(r['absoluteAttackFollow'] for r in rows))

    def test_alias_constant_bracket_and_event_scope(self):
        rows = scan.statements('onClipEvent(load) { var actor = _parent; actor["Z"] = target.Z; } onClipEvent(enterFrame) { actor._x += 4; }')
        self.assertEqual(rows[0]['canonical'], '_parent.Z')
        self.assertEqual(rows[0]['event'], 'load')
        self.assertEqual(rows[1]['canonical'], 'actor._x')

    def test_alias_reassignment_does_not_hold_old_owner(self):
        rows = scan.statements('var u = _parent; u = choose(); u.Z = t.Z;')
        self.assertEqual(rows[0]['canonical'], 'u.Z')

    def test_pre_post_and_compound_write(self):
        rows = scan.statements('++_parent.Z; _parent._x--; _parent._y += 2;')
        self.assertEqual(len(rows), 3)

    def test_depth_call_not_a_ground_defect(self):
        row = scan.statements('_parent.swapDepths(_parent.Z);')[0]
        row.update(path='a.xml', sourceRole='asset_timeline', context={})
        scan.classify(row, {})
        self.assertEqual(row['category'], 'LEGAL_DEPTH_COMPATIBILITY_CALL')
        self.assertNotEqual(row['risk'], 'HIGH')

    def test_same_source_different_instances_preserved(self):
        root = scan.xml_record(xml('敌人-foo', child='<DOMSymbolInstance name="man" libraryItemName="action"/><DOMSymbolInstance name="alternate" libraryItemName="action"/>', linkage='敌人-foo'), 'x/LIBRARY/root.xml', 'x')['record']
        move = scan.xml_record(xml('action', '_parent.Z = t.Z;'), 'x/LIBRARY/a.xml', 'x')['record']
        consumers, _ = scan.unit_consumers([root, move])
        self.assertEqual(len(consumers[move['path']]), 2)

    def test_root_owner_and_child_animation_are_distinct(self):
        consumers = {'a.xml':[dict(instancePath=['man'], rootPath='root.xml', rootSymbol='enemy',rootLinkage='enemy')]}
        rows = scan.statements('_parent.Z = t.Z; this._x = 2; _parent.man._x += 5;')
        for row in rows:
            row.update(path='a.xml', sourceRole='asset_timeline', context=dict(instance=None))
            scan.classify(row, consumers)
        self.assertEqual(rows[0]['risk'], 'HIGH')
        self.assertTrue(all(r['risk']!='HIGH' for r in rows[1:]))

    def test_placed_target_x_snap_vs_local_offset(self):
        consumers = {'a.xml':[dict(instancePath=['man'])]}
        for event in ('load', 'initialize', 'construct'):
            for lhs, rhs, high in [('_parent._parent._x', '_root.gameworld[_parent._parent.攻击目标]._x + 1800', True),
                                   ('_parent._parent._y', 'target._y', True),
                                   ('this._x', 'target._x', False),
                                   ('_parent._parent._x', '_parent._parent._x + 1', False)]:
                row = scan.statements('onClipEvent('+event+'){ '+lhs+' = '+rhs+'; }')[0]
                row.update(path='a.xml', sourceRole='asset_timeline', context=dict(instance=''))
                scan.classify(row, consumers)
                self.assertEqual(row['risk']=='HIGH', high, (event,lhs,rhs))

    def test_own_display_sync_is_not_target_snap(self):
        row=scan.statements('Z轴坐标 = this._y;')[0]
        row.update(path='a.xml',sourceRole='asset_timeline',context={})
        scan.classify(row,{'a.xml':[dict(instancePath=[])]})
        self.assertEqual(row['category'],'GROUND_DISPLAY_SYNC_REVIEW')
        self.assertNotEqual(row['risk'],'HIGH')

    def test_delegated_call_preserves_consumer_not_actor_receiver(self):
        row=scan.statements('_parent.X轴追踪移动(160);')[0]
        row.update(path='a.xml',sourceRole='asset_timeline',context=dict(instance=''))
        scan.classify(row,{'a.xml':[dict(instancePath=['man'])]})
        self.assertFalse(row['unitConsumers'])
        self.assertEqual(len(row['declaredConsumers']),1)

    def test_absolute_follow_not_filename_cooccurrence(self):
        text = '_parent.Z = t.Z; _parent._y = t.Z; _parent.攻击移动(Math.abs(t._x - _parent._x) - 160);'
        self.assertTrue(all(r['absoluteAttackFollow'] for r in scan.statements(text)))
        self.assertFalse(any(r['absoluteAttackFollow'] for r in scan.statements('_parent.攻击移动(10); // Math.abs(t._x) - 160')))

    def test_actual_chinese_property_and_clip_load_consumer(self):
        text='onClipEvent(load){ _parent._parent.Z轴坐标 = _parent._parent._y = _root.gameworld[_parent._parent.攻击目标].Z轴坐标; 移动距离 = Math.abs(_parent._parent._x - _root.gameworld[_parent._parent.攻击目标]._x) - 160; _parent.攻击时移动(移动距离,移动距离); }'
        rows=scan.statements(text)
        ground=[r for r in rows if r['kind']=='coordinate_write' and r['property']=='Z轴坐标'][0]
        ground.update(path='a.xml',sourceRole='asset_timeline',context=dict(instance=''))
        consumers={'a.xml':[dict(instancePath=['man'])]}
        scan.classify(ground,consumers)
        self.assertEqual(ground['category'],'UNSAFE_ABSOLUTE_TARGET_FOLLOW')
        self.assertEqual(ground['risk'],'HIGH')

    def test_protected_entry(self):
        row = scan.statements('GroundTargetMotion.followEnemyAxes(_parent, token, 160);')[0]
        row.update(path='a.xml', sourceRole='asset_timeline', context={})
        scan.classify(row, {})
        self.assertEqual(row['category'], 'PROTECTED_ENTRY')

    def test_instance_event_frame_and_label(self):
        parsed = scan.xml_record(xml('root', child='<DOMSymbolInstance name="man" libraryItemName="a"><Actionscript><script><![CDATA[onClipEvent(enterFrame) { _parent.Z = target.Z; }]]></script></Actionscript></DOMSymbolInstance>'), 'x/LIBRARY/root.xml', 'x')
        body, context = parsed['scripts'][1]
        self.assertEqual(context['frame'], 7)
        self.assertEqual(context['label'], 'a0')
        self.assertEqual(context['instance'], 'man')

    def test_generator_literals(self):
        self.assertEqual(len(scan.generator_literals('source = "actor.Z = target.Z;"', '.py')), 1)
        self.assertEqual(len(scan.generator_literals('const source = `actor.Z = target.Z;`;', '.js')), 1)

    def test_invalid_xml_not_clean(self):
        with self.assertRaises(Exception): scan.xml_record(b'<broken', 'broken.xml', 'x')

    def test_dtd_not_accepted(self):
        with self.assertRaises(ValueError): scan.xml_record(b'<!DOCTYPE root><root/>', 'a.xml', 'x')

    def test_setproperty(self):
        row = scan.statements('setProperty(_parent, 0, 900);')[0]
        self.assertEqual(row['canonical'], '_parent._x')


class SwfTests(unittest.TestCase):
    def test_actual_setmember_coordinate(self):
        program = push_string('_parent') + action(0x1c) + push_string('Z') + push_string('target') + action(0x1c) + push_string('Z') + action(0x4e) + action(0x4f) + b'\0'
        report = scan.swf_motion(swf(program), 'a.swf')
        self.assertEqual(report['status'], 'PARSED')
        self.assertEqual(report['assignments'][0]['assignment']['targetPath'], ['_parent','Z'])

    def test_constant_mentions_are_not_assignments(self):
        report = scan.swf_motion(swf(push_string('_x')+action(0x17)+b'\0'), 'a.swf')
        self.assertEqual(report['assignments'], [])

    def test_unknown_program_not_clean(self):
        report = scan.swf_motion(swf(action(0x9d,b'\0\0')+b'\0'), 'a.swf')
        self.assertEqual(report['status'], 'INCONCLUSIVE')
        self.assertTrue(report['reviews'])

    def test_broken_swf(self):
        self.assertEqual(scan.swf_motion(b'FWS\x06bad', 'bad.swf')['status'], 'ERROR')


class GateTests(unittest.TestCase):
    def fixture(self, root, rows, gaps=None, scope='full', selected=1):
        root.mkdir()
        inputs.write_json(root/'summary.json', dict(schema='cfn521.enemy-motion-inventory.v1', toolVersion=scan.VERSION,
            scope=scope, inputCommit='test', denominator=dict(selectedPaths=selected)))
        inputs.write_jsonl(root/'findings.jsonl', rows)
        inputs.write_jsonl(root/'gaps.jsonl', gaps or [])
        inputs.write_jsonl(root/'inventory.jsonl', [dict(path='a.xml',status='READ')])

    def row(self, expr='a.Z=b.Z;'):
        return dict(risk='HIGH', fingerprint=scan.digest(expr), locationKey='one', category='DIRECT_TARGET_GROUND_SNAP')

    def test_unchanged_debt_passes_increment_only(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); self.fixture(root/'a',[self.row()]); self.fixture(root/'b',[self.row()])
            self.assertEqual(gate.compare(root/'a',root/'b')['status'],'PASS_INCREMENT_ONLY')

    def test_changed_old_site_fails(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); self.fixture(root/'a',[self.row()]); self.fixture(root/'b',[self.row('a.Z=b.Z+999;')])
            result=gate.compare(root/'a',root/'b')
            self.assertEqual(result['status'],'FAIL_NEW_HIGH_RISK')
            self.assertEqual(result['newHighRisk'][0]['change'],'MODIFIED_EXISTING_SITE')

    def test_added_identical_old_write_is_not_silently_deduplicated(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.fixture(root/'a',[self.row()]);self.fixture(root/'b',[self.row(),self.row()])
            result=gate.compare(root/'a',root/'b')
            self.assertEqual(result['status'],'FAIL_NEW_HIGH_RISK')
            self.assertEqual(result['newHighRisk'][0]['change'],'ADDED_IDENTICAL_OCCURRENCE')
            self.assertEqual(result['newHighRisk'][0]['additionalOccurrences'],1)

    def test_new_gap_is_not_pass(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); self.fixture(root/'a',[]); self.fixture(root/'b',[],[dict(path='bad.fla',reason='legacy')])
            self.assertEqual(gate.compare(root/'a',root/'b')['status'],'INCONCLUSIVE_COVERAGE_REGRESSION')

    def test_generator_review_exception_pins_path_kind_and_source_hash(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);kind='DYNAMIC_TEMPLATE_EXPANSION_REQUIRES_REVIEW';path='tools/test.cjs';sha='a'*64
            self.fixture(root/'a',[]);self.fixture(root/'b',[],[dict(path=path,line=3,reason=kind)])
            inputs.write_jsonl(root/'b'/'inventory.jsonl',[dict(path=path,status='READ',sha256=sha)])
            policy={'coverageExceptions':[dict(path=path,sourceSha256=sha,gapKind=kind,reason='offline fixture body inspected',owner='test') ]}
            result=gate.compare(root/'a',root/'b',policy)
            self.assertEqual(result['status'],'PASS_INCREMENT_ONLY')
            self.assertEqual(len(result['newCoverageGaps']),1)
            self.assertEqual(len(result['acceptedCoverageExceptions']),1)
            policy['coverageExceptions'][0]['sourceSha256']='b'*64
            self.assertEqual(gate.compare(root/'a',root/'b',policy)['status'],'INCONCLUSIVE_COVERAGE_REGRESSION')

    def test_coverage_exception_cannot_waive_unreadable_file(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.fixture(root/'a',[]);self.fixture(root/'b',[])
            policy={'coverageExceptions':[dict(path='missing.fla',sourceSha256='a'*64,gapKind='missing',reason='not permitted',owner='test')]}
            with self.assertRaises(ValueError):gate.compare(root/'a',root/'b',policy)

    def test_explicit_exception_requires_reason_and_owner(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); self.fixture(root/'a',[]); self.fixture(root/'b',[self.row()])
            with self.assertRaises(ValueError): gate.compare(root/'a',root/'b',dict(exceptions=[dict(fingerprint=self.row()['fingerprint'])]))

    def test_targeted_cannot_replace_full(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); self.fixture(root/'a',[]); self.fixture(root/'b',[],scope='targeted')
            self.assertTrue(gate.compare(root/'a',root/'b')['scopeErrors'])

    def test_tampered_evidence_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); self.fixture(root/'a',[]); self.fixture(root/'b',[])
            path=root/'b'/'summary.json'; summary=json.loads(path.read_text())
            summary['outputs']={'findings.jsonl':{'sha256':'0'*64}}
            inputs.write_json(path,summary)
            with self.assertRaises(ValueError): gate.compare(root/'a',root/'b')

    def test_changed_partial_swf_same_gap_count_is_not_pass(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.fixture(root/'a',[]);self.fixture(root/'b',[])
            for folder,sha in (('a','old'),('b','new')):
                inputs.write_jsonl(root/folder/'swf.jsonl',[dict(path='a.swf',sha256=sha,status='INCONCLUSIVE',assignments=[])])
            result=gate.compare(root/'a',root/'b')
            self.assertEqual(result['status'],'INCONCLUSIVE_COVERAGE_REGRESSION')
            self.assertEqual(len(result['changedBinaryProgramsRequiringReview']),1)


class PipelineTests(unittest.TestCase):
    def test_candidate_includes_staged_addition_relative_to_frozen_tree(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);repo=root/'repo';repo.mkdir()
            subprocess.check_call(['git','init','--quiet',str(repo)])
            old=b'var actor;';new=b'actor.Z = target.Z;'
            for path,data in (('scripts/old.as',old),('scripts/added.as',new)):
                file=repo/path;file.parent.mkdir(exist_ok=True);file.write_bytes(data)
            subprocess.check_call(['git','add','scripts'],cwd=repo)
            rows=[dict(path='scripts/old.as',gitMode='100644',kind='blob',gitBlob=hashlib.sha1(b'blob '+str(len(old)).encode()+b'\0'+old).hexdigest())]
            with patch.object(inputs,'tracked',return_value=('frozen','tree',rows)):
                result=scan.run(repo,root/'out',working=True)
            self.assertEqual(result['denominator']['candidateAdditionalPaths'],1)
            self.assertEqual(result['denominator']['readPaths'],2)
            self.assertEqual(result['highRiskFindings'],1)

    def test_real_zip_and_xfl_provenance_duplicate_blob(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); repo=root/'repo'; repo.mkdir(); out=root/'out'
            doc=b'<DOMDocument xmlns="http://ns.adobe.com/xfl/2008/"><symbols><Include href="root.xml"/><Include href="a.xml"/></symbols></DOMDocument>'
            assets={'project/DOMDocument.xml':doc,
                    'project/LIBRARY/root.xml':xml('敌人-foo',child='<DOMSymbolInstance name="man" libraryItemName="action"/>',linkage='敌人-foo'),
                    'project/LIBRARY/a.xml':xml('action','_parent.Z = target.Z;')}
            buf=io.BytesIO()
            with zipfile.ZipFile(buf,'w') as z:
                for path,content in assets.items(): z.writestr(path.split('/',1)[1],content)
            assets['copy.fla']=buf.getvalue()
            rows=[]
            for path,data in assets.items():
                p=repo/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
                rows.append(dict(path=path,gitMode='100644',kind='blob',gitBlob=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()))
            with patch.object(inputs,'tracked',return_value=('test','tree',rows)):
                report=scan.run(repo,out)
            findings=gate.read_lines(out/'findings.jsonl')
            self.assertEqual(report['denominator']['readPaths'],4)
            self.assertEqual(report['statistics']['zip_xml_read'],3)
            self.assertEqual(report['highRiskFindings'],2)
            self.assertEqual(report['highRiskGroups'],1)
            self.assertEqual(len({r['path'] for r in findings}),2)
            self.assertTrue(all(r['unitConsumers'] for r in findings))

    def test_legacy_fla_is_explicit_gap(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);repo=root/'repo';repo.mkdir();data=b'legacybinary';(repo/'old.fla').write_bytes(data)
            rows=[dict(path='old.fla',gitMode='100644',kind='blob',gitBlob=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest())]
            with patch.object(inputs,'tracked',return_value=('test','tree',rows)):
                report=scan.run(repo,root/'out')
            self.assertEqual(report['status'],'INCONCLUSIVE')
            self.assertTrue(any('legacy_non_zip_fla' in r['reason'] for r in gate.read_lines(root/'out'/'gaps.jsonl')))


if __name__ == '__main__':
    unittest.main()
