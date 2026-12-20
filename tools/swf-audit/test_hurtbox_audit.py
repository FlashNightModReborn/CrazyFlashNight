#!/usr/bin/env python3
"""Integration/failure tests against real Git trees and ZIP containers, no native runtime."""
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from hurtbox_audit import run, load_swf_cache
from test_hurtbox_source import symbol, inst, frame, SYNC
from test_hurtbox_swf import movie, tag


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.base=Path(self.tmp.name)
        self.repo=self.base/'repo';self.repo.mkdir()
        subprocess.run(['git','init','-q',str(self.repo)],check=True)
        self.put('CRAZYFLASHER7MercenaryEmpire.swf',movie(tag(1)))

    def tearDown(self): self.tmp.cleanup()

    def put(self,path,data):
        p=self.repo/path;p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes(data.encode() if isinstance(data,str) else data)

    def freeze(self):
        subprocess.run(['git','add','.'],cwd=self.repo,check=True)
        subprocess.run(['git','-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
                        'commit','-qm','test fixture'],cwd=self.repo,check=True)

    def source(self):
        return symbol([frame(0,104,inst('area','Box',script=SYNC)),
                       frame(0,37,inst('man','Body'))+frame(37,4,inst('man','Body',matrix='a="-1"'))+
                       frame(41,63,inst('man','Body'))])

    def test_zip_and_unpacked_xfl_same_semantics(self):
        data=self.source();self.put('source/LIBRARY/Unit.xml',data)
        b=io.BytesIO()
        with zipfile.ZipFile(b,'w') as z: z.writestr('LIBRARY/Unit.xml',data)
        self.put('source.fla',b.getvalue());self.freeze()
        report=run(self.repo,self.base/'out')
        f=json.loads((self.base/'out/source-findings.json').read_text())
        source_set={(r['category'],tuple(r['interval'])) for r in f if r['path'].startswith('source/')}
        zip_set={(r['category'],tuple(r['interval'])) for r in f if r['path'].startswith('source.fla::')}
        self.assertEqual(source_set,zip_set)
        self.assertEqual(report['statistics']['zip_fla'],1)
        self.assertEqual(report['statistics']['zip_xml_read'],1)

    def test_bad_archive_and_legacy_not_silent(self):
        self.put('bad.fla',b'PKbroken');self.put('legacy.fla',b'\xd0\xcf\x11\xe0binary');self.freeze()
        r=run(self.repo,self.base/'out')
        self.assertEqual(r['status'],'INCONCLUSIVE')
        self.assertEqual(r['statistics']['fla_read'],2)
        self.assertEqual(r['gapReasonCounts']['legacy_non_zip_fla'],1)

    def test_missing_tracked_bytes_not_clean(self):
        self.put('gone.xml','<x/>');self.freeze();(self.repo/'gone.xml').unlink()
        r=run(self.repo,self.base/'out')
        self.assertEqual(r['status'],'INCONCLUSIVE')
        self.assertEqual(r['statistics']['xml_enumerated'],1)
        self.assertEqual(r['statistics'].get('xml_read',0),0)

    def test_lfs_pointer_not_parsed_as_asset(self):
        self.put('pointer.swf','version https://git-lfs.github.com/spec/v1\noid sha256:abcd\nsize 1000\n');self.freeze()
        r=run(self.repo,self.base/'out')
        gaps=json.loads((self.base/'out/coverage-gaps.json').read_text())
        self.assertTrue(any('LFS' in g.get('error','') for g in gaps))
        self.assertEqual(r['status'],'INCONCLUSIVE')

    def test_frozen_blob_drift_explicit(self):
        self.put('changed.xml','<x/>');self.freeze();self.put('changed.xml','<y/>')
        r=run(self.repo,self.base/'out')
        self.assertEqual(r['gapReasonCounts']['working_tree_bytes_differ_from_frozen_blob'],1)

    def test_runtime_frozen_blob_drift_explicit(self):
        self.put('scripts/Actor.as','var height=10;');self.freeze()
        self.put('scripts/Actor.as','var height=20;')
        r=run(self.repo,self.base/'out')
        self.assertEqual(r['gapReasonCounts']['runtime_bytes_differ_from_frozen_blob'],1)
        files=json.loads((self.base/'out/dynamic-review.json').read_text())['files']
        self.assertIs(files[0]['rawGitBlobMatches'],False)
        self.assertTrue(files[0]['gitBlob'])

    def test_invalid_only_timeline_frame_is_coverage_gap(self):
        self.put('x/LIBRARY/Unit.xml',self.source().replace(b'index="0"',b'index="bogus"'))
        self.freeze();r=run(self.repo,self.base/'out')
        self.assertEqual(r['status'],'INCONCLUSIVE')
        self.assertGreater(r['gapReasonCounts']['source_timeline_structure_uncertain'],0)

    def test_swf_inconclusive_without_diagnostic_rows_stays_gap(self):
        import hurtbox_audit
        actual=hurtbox_audit.scan_swf
        def partial(*args,**kwargs):
            result=actual(*args,**kwargs)
            result.update(status='INCONCLUSIVE',errors=[],unknowns=[])
            return result
        self.freeze()
        with patch('hurtbox_audit.scan_swf',side_effect=partial):
            r=run(self.repo,self.base/'out')
        self.assertEqual(r['gapReasonCounts']['swf_bounded_semantics_inconclusive'],1)
        self.assertEqual(r['status'],'INCONCLUSIVE')

    def test_source_export_missing_from_product(self):
        self.put('source/PublishSettings.xml','<flash_profiles><flashFileName>../CRAZYFLASHER7MercenaryEmpire.swf</flashFileName></flash_profiles>')
        self.put('source/LIBRARY/M.xml','<DOMSymbolItem name="M" linkageIdentifier="M" linkageExportForAS="true"/>')
        self.freeze();r=run(self.repo,self.base/'out')
        gaps=json.loads((self.base/'out/declared-closure.json').read_text())['coverageGaps']
        self.assertTrue(any(g['kind']=='source_export_identity_unclosed' for g in gaps))
        self.assertEqual(r['status'],'INCONCLUSIVE')

    def test_fixed_input_deterministic(self):
        self.put('empty.xml','<x/>');self.freeze()
        a=run(self.repo,self.base/'out1');b=run(self.repo,self.base/'out2')
        self.assertEqual(a,b)
        for name in a['outputs']:
            self.assertEqual((self.base/'out1'/name).read_bytes(),(self.base/'out2'/name).read_bytes())

    def test_output_cannot_write_repository(self):
        self.freeze()
        with self.assertRaises(ValueError): run(self.repo,self.repo/'out')

    def test_targeted_denominator_and_disabled_swf_explicit(self):
        self.put('one.xml','<x/>');self.put('two.xml','<y/>');self.freeze()
        r=run(self.repo,self.base/'out',paths=['one.xml'])
        self.assertEqual(r['scope'],'targeted');self.assertEqual(r['assetEntries'],1)
        r=run(self.repo,self.base/'out2',swf=False)
        self.assertEqual(r['gapReasonCounts']['swf_scan_disabled'],1)

    def test_bad_xml_and_duplicate_zip_member_explicit(self):
        self.put('bad.xml','<broken')
        b=io.BytesIO()
        with zipfile.ZipFile(b,'w') as z:
            z.writestr('D.xml','<x/>')
            with self.assertWarns(UserWarning): z.writestr('D.xml','<x/>')
        self.put('duplicate.fla',b.getvalue());self.freeze()
        r=run(self.repo,self.base/'out')
        self.assertEqual(r['status'],'INCONCLUSIVE')
        self.assertEqual(r['gapReasonCounts']['archive_xml_unparsed'],1)


if __name__=='__main__': unittest.main()
