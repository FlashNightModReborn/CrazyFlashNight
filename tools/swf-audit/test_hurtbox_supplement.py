#!/usr/bin/env python3
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile
from unittest.mock import patch
from hurtbox_audit import run as primary
from hurtbox_supplement import run
from test_hurtbox_swf import movie,tag
from test_hurtbox_source import symbol,frame,inst,SYNC


class SupplementTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.base=Path(self.tmp.name);self.repo=self.base/'repo';self.repo.mkdir()
        subprocess.run(['git','init','-q',str(self.repo)],check=True)
        self.put('CRAZYFLASHER7MercenaryEmpire.swf',movie(tag(1)))
    def tearDown(self): self.tmp.cleanup()
    def put(self,path,data):
        p=self.repo/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data.encode() if isinstance(data,str) else data)
    def freeze(self):
        subprocess.run(['git','add','.'],cwd=self.repo,check=True)
        subprocess.run(['git','-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture'],cwd=self.repo,check=True)
        primary(self.repo,self.base/'primary')
    def test_disguised_swf_and_cjs_generator_are_read(self):
        self.put('tool/things.bat',movie(tag(1)));self.put('generator.cjs','area._rotation = man._rotation;')
        self.freeze();r=run(self.repo,self.base/'primary',self.base/'extra')
        self.assertEqual(r['swfContainers'],1);self.assertEqual(r['sourceFormats']['.cjs'],1)
        self.assertEqual(r['generatorReviewLines'],1)
        rows=[json.loads(s) for s in (self.base/'extra/extra-inventory.jsonl').read_text().splitlines()]
        self.assertTrue(all(x['rawGitBlobMatches'] for x in rows))
    def test_archive_source_and_embedded_swf_scanned_but_owner_unknown(self):
        b=io.BytesIO()
        with zipfile.ZipFile(b,'w') as z:
            z.writestr('project/LIBRARY/Unit.xml',symbol([frame(0,5,inst('area',script=SYNC)),frame(0,5,inst('man',matrix='a="-1"'))]))
            z.writestr('published.swf',movie(tag(1)))
        self.put('source.zip',b.getvalue());self.freeze()
        r=run(self.repo,self.base/'primary',self.base/'extra')
        self.assertEqual(r['sourceCandidateCounts']['A'],1);self.assertEqual(r['swfContainers'],1)
        self.assertEqual(r['status'],'INCONCLUSIVE');self.assertIn('archived_or_nonstandard_source_identity_needs_owner_binding',r['gapReasons'])
    def test_bad_archive_and_lfs_never_clean(self):
        self.put('bad.zip',b'PKbroken');self.put('large.bin',b'version https://git-lfs.github.com/spec/v1\n');self.freeze()
        r=run(self.repo,self.base/'primary',self.base/'extra');self.assertEqual(r['coverageGaps'],2)
    def test_primary_evidence_tampering_rejected(self):
        self.freeze();(self.base/'primary/source-candidates.json').write_text('[]\nextra')
        with self.assertRaises(ValueError): run(self.repo,self.base/'primary',self.base/'extra')
    def test_cannot_overwrite_primary(self):
        self.freeze()
        with self.assertRaises(ValueError): run(self.repo,self.base/'primary',self.base/'primary')
    def test_archive_dynamic_and_publish_are_preserved(self):
        b=io.BytesIO()
        with zipfile.ZipFile(b,'w') as z:
            z.writestr('LIBRARY/M.xml',symbol([frame(0,1,inst('area',script='onClipEvent(enterFrame){this._xscale=20;}'))]))
            z.writestr('PublishSettings.xml','<flash_profiles><flashFileName>test.swf</flashFileName></flash_profiles>')
            z.writestr('update.as','unit.area._rotation = unit.man._rotation;')
        self.put('source.zip',b.getvalue());self.freeze();r=run(self.repo,self.base/'primary',self.base/'extra')
        dynamic=json.loads((self.base/'extra/extra-dynamic-review.json').read_text())
        self.assertTrue(dynamic['writes'])
        self.assertEqual(len(json.loads((self.base/'extra/extra-publish-records.json').read_text())),1)
        self.assertEqual(r['generatorReviewLines'],1)
    def test_frozen_git_source_not_unrecorded_worktree(self):
        self.put('tool.mjs','area._rotation=man._rotation;');self.freeze();self.put('tool.mjs','changed')
        r=run(self.repo,self.base/'primary',self.base/'extra');self.assertEqual(r['generatorReviewLines'],1)
        row=json.loads((self.base/'extra/extra-inventory.jsonl').read_text());self.assertEqual(row['readOrigin'],'frozen_git_blob')
    def test_declared_exclusions_are_counted_not_semantic_pass(self):
        self.put('picture.png',b'not-read');self.put('player.exe',b'not-run');self.freeze()
        r=run(self.repo,self.base/'primary',self.base/'extra')
        self.assertEqual(r['inputStatuses']['EXCLUDED'],2);self.assertEqual(r['readBytes'],0)
    def test_archive_traversal_and_nested_container_explicit(self):
        inner=io.BytesIO()
        with zipfile.ZipFile(inner,'w') as z:z.writestr('movie.swf',movie(tag(1)))
        outer=io.BytesIO()
        with zipfile.ZipFile(outer,'w') as z:z.writestr('nested.zip',inner.getvalue());z.writestr('../escape.xml','<x/>')
        self.put('pack.zip',outer.getvalue());self.freeze()
        r=run(self.repo,self.base/'primary',self.base/'extra');self.assertEqual(r['swfContainers'],1)
        self.assertEqual(r['gapReasons']['archive_member_unresolved'],1)
    def test_zip_magic_overrides_nonstandard_suffix(self):
        inner=io.BytesIO()
        with zipfile.ZipFile(inner,'w') as z:z.writestr('movie.swf',movie(tag(1)))
        outer=io.BytesIO()
        with zipfile.ZipFile(outer,'w') as z:z.writestr('inner.bak',inner.getvalue())
        self.put('outer.dat',outer.getvalue());self.freeze()
        r=run(self.repo,self.base/'primary',self.base/'extra');self.assertEqual(r['swfContainers'],1)
    def test_swf_a_cannot_return_complete(self):
        self.put('payload.bin',movie(tag(1)));self.freeze()
        import hurtbox_supplement
        actual=hurtbox_supplement.scan_swf
        def positive(*args,**kwargs):
            r=actual(*args,**kwargs);r['findings']=[{'category':'A'}];return r
        with patch('hurtbox_supplement.scan_swf',side_effect=positive):
            r=run(self.repo,self.base/'primary',self.base/'extra')
        self.assertEqual(r['status'],'STATIC_CANDIDATES');self.assertEqual(r['swfFindingCounts']['A'],1)
    def test_truncated_tag_container_is_per_input_gap(self):
        self.put('broken.bin',b'FWS\x08\x08\x00\x00\x00');self.freeze()
        r=run(self.repo,self.base/'primary',self.base/'extra')
        self.assertEqual(r['swfStatuses']['ERROR'],1);self.assertIn('container_structure_unparsed',r['gapReasons'])
    def test_archive_as_alias_and_lfs_are_not_silent(self):
        b=io.BytesIO()
        with zipfile.ZipFile(b,'w') as z:
            z.writestr('alias.as','var a=_parent.area;\na._xscale=-100;')
            z.writestr('missing.js','version https://git-lfs.github.com/spec/v1\n')
        self.put('sources.zip',b.getvalue());self.freeze()
        r=run(self.repo,self.base/'primary',self.base/'extra')
        dynamic=json.loads((self.base/'extra/extra-dynamic-review.json').read_text())
        self.assertTrue(dynamic['writes']);self.assertEqual(r['gapReasons']['archive_member_unresolved'],1)


if __name__=='__main__': unittest.main()
