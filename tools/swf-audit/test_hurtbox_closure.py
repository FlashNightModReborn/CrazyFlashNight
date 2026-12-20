import tempfile
import unittest
from pathlib import Path

from hurtbox_closure import build_closure, inspect_script, resolve_url, scan_runtime


class DynamicIndexTests(unittest.TestCase):
    def test_comment_and_string_do_not_become_writes(self):
        result = inspect_script('// u.area._rotation = u.man._rotation;\n"u.man._xscale=-100";', "unit.as")
        self.assertFalse(result["writes"])

    def test_constant_brackets_and_local_alias(self):
        result = inspect_script('var m:MovieClip = unit["man"]; m._rotation += 20; unit["area"]._xscale=100;', "unit.as")
        self.assertEqual({r["target"] for r in result["writes"]}, {"unit.man", "unit.area"})
        self.assertTrue(all(r["verdict"] == "REVIEW" for r in result["writes"]))

    def test_instance_context_and_nested_identity(self):
        result = inspect_script('this._rotation = _parent.man._rotation; nested.area._x = 2;',
                                "unit.xml", context={"instance": "area", "frame": 95})
        self.assertEqual([r["target"] for r in result["writes"]], ["this", "nested.area"])
        self.assertEqual(result["writes"][0]["context"]["frame"], 95)

    def test_outer_flip_does_not_become_man_flip(self):
        result = inspect_script('this._xscale = -100;', "direction.as")
        self.assertFalse(result["writes"])
        self.assertEqual(result["dynamic"][0]["kind"], "outer_or_unknown_instance_transform")

    def test_geometry_and_lifecycle(self):
        result = inspect_script('u.area.getRect(_root.gameworld); u.man.gotoAndStop("a1"); u.man=newClip;', "unit.as")
        self.assertEqual(result["consumers"][0]["method"], "getRect")
        self.assertEqual(result["dynamic"][0]["method"], "gotoAndStop")
        self.assertEqual(result["writes"][0]["kind"], "instance_replacement")

    def test_setproperty_and_computed_transform(self):
        result = inspect_script('setProperty(u.man, 10, 90); var t=new flash.geom.Transform(u.area); t.matrix=m;', "unit.as")
        self.assertEqual(result["writes"][0]["property"], "_rotation")
        self.assertTrue(any(r["kind"] == "computed_target_or_transform" for r in result["dynamic"]))

    def test_load_literals_are_not_runtime_proofs(self):
        result = inspect_script('world.attachMovie("敌人-虎","u",1); loader.loadClip(path, world);', "load.as")
        self.assertEqual([r["kind"] for r in result["loads"]], ["literal_load", "dynamic_load"])
        self.assertEqual(result["loads"][0]["literal"], "敌人-虎")

    def test_missing_input_and_lfs_are_counted(self):
        with tempfile.TemporaryDirectory() as folder:
            repo = Path(folder)
            (repo / "a.as").write_text('u.area._rotation=0;', encoding="utf-8-sig")
            (repo / "lfs.as").write_text('version https://git-lfs.github.com/spec/v1\noid sha256:abc\n')
            report = scan_runtime(repo, ["a.as", "missing.as", "lfs.as"])
            self.assertEqual(report["coverage"], {"enumerated": 3, "read": 1, "failed": 2})
            self.assertEqual(len(report["writes"]), 1)

    def test_unknown_and_computed_targets_are_review_only(self):
        report = inspect_script('clip._rotation=angle; u.area[prop]=matrix; removeMovieClip(u.area);', 'unknown.as')
        self.assertFalse(report['writes'])
        self.assertEqual({r['kind'] for r in report['dynamic']},
                         {'outer_or_unknown_instance_transform', 'computed_member_review', 'area_lifecycle'})

    def test_malformed_call_does_not_drop_the_input(self):
        report = inspect_script('u.area.getRect(', 'unfinished.as')
        self.assertEqual(report['consumers'][0]['method'], 'getRect')
        self.assertEqual(report['consumers'][0]['verdict'], 'REVIEW')

    def test_unit_catalog_preserves_shared_linkage_consumers(self):
        with tempfile.TemporaryDirectory() as folder:
            repo = Path(folder)
            data = repo / 'data/units/units.json'
            data.parent.mkdir(parents=True)
            data.write_text('[{"key":"variantA","spritename":"shared","height":185},'
                            '{"key":"variantB","spritename":"shared","height":160}]')
            report = scan_runtime(repo, ['data/units/units.json'])
            self.assertEqual(len(report['unitConsumers']), 2)
            self.assertEqual([r['height'] for r in report['unitConsumers']], [185, 160])
            self.assertFalse(report['failures'])

    def test_cyclic_aliases_are_bounded_and_explicit(self):
        text = ('var man=unit.man; var unit=man._parent; ' * 100) + 'man._rotation=0;'
        report = inspect_script(text, 'alias-cycle.as')
        self.assertTrue(any(r['kind']=='alias_cycle_or_scope_review' for r in report['dynamic']))
        self.assertTrue(all(len(r['target']) <= 4096 for rows in report.values() for r in rows))

    def test_jsonc_tool_configuration_is_not_a_corrupt_asset(self):
        with tempfile.TemporaryDirectory() as folder:
            repo = Path(folder)
            data = repo / 'tools/project/tsconfig.json'
            data.parent.mkdir(parents=True)
            data.write_text('{/* config */ "url":"https://example.invalid/path", "list":[1,],}')
            report = scan_runtime(repo, ['tools/project/tsconfig.json'])
            self.assertFalse(report['failures'])
            self.assertEqual(report['files'][0]['parser'], 'jsonc_configuration')

    def test_templates_and_extracted_text_are_counted_but_not_runtime_proofs(self):
        with tempfile.TemporaryDirectory() as folder:
            repo = Path(folder)
            files = {
                'scripts/harness/TestLoader.as.template': 'u.area._rotation=u.man._rotation;',
                'flashswf/source/frame-088.as.txt': 'u.man._xscale=-100;',
                'assets/emit.tpl': '// u.area._rotation=180;\n"u.man._xscale=-100";',
                'assets/no-hit.template': 'trace("plain");',
            }
            for name, text in files.items():
                path = repo / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text)
            report = scan_runtime(repo, files)
            self.assertEqual(report['coverage'], {'enumerated': 4, 'read': 4})
            self.assertEqual(report['coverageByFormat']['template'], {'enumerated': 2, 'read': 2})
            self.assertEqual(len(report['files']), 4)
            self.assertEqual(len(report['writes']), 2)
            self.assertTrue(all(r['evidence'] == 'bounded_template_lexical' and r['verdict'] == 'REVIEW'
                                for r in report['writes']))
            self.assertTrue(all(r['context']['sourceRole'] in
                                ('extracted_or_template_actionscript', 'template_not_executed')
                                for r in report['writes']))
            # Raw quoted/comment template candidates never become executable writes.
            self.assertFalse(any(r['path'] == 'assets/emit.tpl' for r in report['writes']))
            self.assertTrue(any(r['path'] == 'assets/emit.tpl' for r in report['generatorConsumers']))

    def test_generators_outside_tools_and_wrappers_have_explicit_format_denominators(self):
        with tempfile.TemporaryDirectory() as folder:
            repo = Path(folder)
            files = {
                'flashswf/assets/build.py': 'script = "u.area._rotation=u.man._rotation"',
                'flashswf/assets/build.ps1': '$script = "u.man._xscale=-100"',
                'scripts/build.sh': 'printf "u.area._yscale=100"',
                'flashswf/assets/build.jsfl': 'var script="u.area._rotation=0";',
                'launcher/ui.ts': 'let ordinary = true;',
                'flashswf/ruffle.min.js': 'var command="' + 'man' * 10000 + '";',
                'data/unrelated.json': '{not the declared JSON manifest scope}',
            }
            for name, text in files.items():
                path = repo / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text)
            report = scan_runtime(repo, files)
            self.assertEqual(report['coverage'], {'enumerated': 6, 'read': 6})
            self.assertEqual(set(report['coverageByFormat']), {'py', 'ps1', 'sh', 'jsfl', 'ts', 'js'})
            self.assertFalse(report['writes'])
            self.assertTrue(all(r['sourceRole'] == 'generator_or_tool_source' for r in report['files']))
            self.assertEqual(len(report['generatorConsumers']), 4)
            no_hit = next(r for r in report['files'] if r['path'].endswith('ruffle.min.js'))
            self.assertEqual(no_hit['semanticReview'], 'no_transform_template_hint')
            self.assertEqual(len(no_hit['sha256']), 64)

    def test_missing_template_remains_in_its_format_denominator(self):
        with tempfile.TemporaryDirectory() as folder:
            report = scan_runtime(folder, ['missing.as.template'])
            self.assertEqual(report['coverageByFormat'], {'template': {'enumerated': 1, 'failed': 1}})
            self.assertEqual(report['failures'][0]['classification'], 'E')

    def test_legacy_powershell_encoding_is_explicit_and_decode_failures_keep_byte_identity(self):
        with tempfile.TemporaryDirectory() as folder:
            repo = Path(folder)
            (repo / 'asset.ps1').write_bytes('# 资产模板\n$script="u.area._rotation=0"'.encode('gb18030'))
            (repo / 'broken.as.txt').write_bytes(b'\x80u.area._rotation=0;')
            report = scan_runtime(repo, ['asset.ps1', 'broken.as.txt'])
            self.assertEqual(report['coverage'], {'enumerated': 2, 'read': 2, 'failed': 1})
            self.assertEqual(len(report['files']), 2)
            script = next(r for r in report['files'] if r['path'] == 'asset.ps1')
            self.assertEqual(script['encoding'], 'gb18030')
            self.assertTrue(script['encodingInferred'])
            broken = next(r for r in report['files'] if r['path'] == 'broken.as.txt')
            self.assertEqual(broken['semanticReview'], 'analysis_failed')
            self.assertEqual(len(broken['sha256']), 64)
            self.assertFalse(report['writes'])


class ClosureTests(unittest.TestCase):
    def records(self):
        return [
            {"path": "project/DOMDocument.xml", "container": "project", "name": "_document", "references": ["anchor"]},
            {"path": "project/LIBRARY/anchor.xml", "container": "project", "name": "anchor", "references": ["unit"],
             "linkage": {"identifier": "anchor", "export_for_as": True}},
            {"path": "project/LIBRARY/unit.xml", "container": "project", "name": "unit", "references": [],
             "linkage": {"identifier": "enemy", "export_for_as": True}},
        ]

    def test_declared_swf_closure_with_export_verification(self):
        reports = [
            {"path": "main.swf", "imports": [{"url": "lib.swf", "name": "anchor"}], "exports": []},
            {"path": "lib.swf", "imports": [], "exports": [{"name": "anchor"}, {"name": "enemy"}]},
        ]
        result = build_closure(self.records(), reports,
            [{"path": "project/PublishSettings.xml", "container": "project", "flash_filename": "lib.swf"}], roots=["main.swf"])
        self.assertEqual(result["declaredSwfClosure"], ["lib.swf", "main.swf"])
        self.assertFalse(result["coverageGaps"])
        self.assertEqual(result["sourcePlacementClosure"][0]["placedSymbols"], ["_document", "anchor", "unit"])
        self.assertEqual(result["sourceExportBindings"][0]["semanticEquivalence"], "unproved")

    def test_source_product_export_drift_is_explicit(self):
        result = build_closure(self.records(), [{"path": "lib.swf", "exports": [{"name": "anchor"}]}],
            [{"path": "project/PublishSettings.xml", "container": "project", "flash_filename": "lib.swf"}], roots=["lib.swf"])
        self.assertTrue(any(g["kind"] == "source_export_identity_unclosed" and g["identifier"] == "enemy" for g in result["coverageGaps"]))

    def test_ambiguous_and_external_paths_remain_unresolved(self):
        self.assertEqual(resolve_url("lib.swf", "nested/main.swf", {"lib.swf", "nested/lib.swf"})["status"], "ambiguous")
        self.assertEqual(resolve_url("https://example.invalid/lib.swf", "main.swf", set())["status"], "external_or_absolute")

    def test_identical_names_in_different_projects_do_not_merge(self):
        records = self.records() + [{"path": "other/LIBRARY/unit.xml", "container": "other", "name": "unit", "references": []}]
        result = build_closure(records, [], roots=["main.swf"])
        other = next(r for r in result["sourcePlacementClosure"] if r["container"] == "other")
        self.assertEqual(other["placedSymbols"], [])
        self.assertEqual(other["notStaticallyPlacedCount"], 1)
        self.assertTrue(any(g["kind"] == "root_swf_unavailable" for g in result["coverageGaps"]))

    def test_missing_import_export_fails_closed(self):
        result = build_closure([], [
            {"path": "main.swf", "imports": [{"url": "lib.swf", "name": "missing"}]},
            {"path": "lib.swf", "exports": []}], roots=["main.swf"])
        self.assertEqual(result["coverageGaps"][0]["kind"], "compiled_import_unclosed")
        self.assertFalse(result["importEdges"][0]["targetExportPresent"])

    def test_source_import_export_identity_is_not_assumed(self):
        result = build_closure([{'path':'root/LIBRARY/stub.xml','container':'root','name':'stub',
            'linkage':{'identifier':'missing','import_for_rs':True,'url':'lib.swf'}}],
            [{'path':'lib.swf','exports':[{'name':'different'}]}], roots=['lib.swf'])
        self.assertEqual(result['coverageGaps'][0]['kind'], 'source_import_unclosed')
        self.assertFalse(result['sourceImportBindings'][0]['targetExportPresent'])

    def test_duplicate_source_identity_is_explicit(self):
        records = self.records() + [{'path':'project/LIBRARY/duplicate.xml','container':'project',
                                   'name':'unit','references':[]}]
        result = build_closure(records, [], roots=['main.swf'])
        self.assertTrue(any(r['kind']=='source_symbol_identity_ambiguous' for r in result['coverageGaps']))

    def test_document_include_selects_definition_without_inheriting_stored_copy_edges(self):
        records = self.records()
        records[-1]['documentIncluded'] = True
        records += [{'path': 'project/LIBRARY/stored.xml', 'container': 'project', 'name': 'unit',
                     'documentIncluded': False, 'references': ['stored-child'],
                     'linkage': {'identifier': 'old-export', 'export_for_as': True}},
                    {'path': 'project/LIBRARY/stored-child.xml', 'container': 'project',
                     'name': 'stored-child', 'documentIncluded': False, 'references': []}]
        reports = [{'path': 'lib.swf', 'exports': [{'name': 'anchor'}, {'name': 'enemy'}]}]
        result = build_closure(records, reports,
            [{'path': 'project/PublishSettings.xml', 'container': 'project', 'flash_filename': 'lib.swf'}], roots=['lib.swf'])
        self.assertFalse(result['coverageGaps'])
        reach = result['sourcePlacementClosure'][0]
        self.assertEqual(reach['placedSymbols'], ['_document', 'anchor', 'unit'])
        self.assertEqual(reach['notStaticallyPlacedCount'], 1)
        self.assertNotIn('old-export', {r['identifier'] for r in result['sourceExportBindings']})
        self.assertEqual(len(records), 5)  # The caller's full source inventory is intact.

    def test_multiple_document_included_definitions_remain_ambiguous(self):
        records = self.records()
        records[-1]['documentIncluded'] = True
        records += [{'path': 'project/LIBRARY/duplicate.xml', 'container': 'project', 'name': 'unit',
                     'documentIncluded': True, 'references': ['extra']},
                    {'path': 'project/LIBRARY/extra.xml', 'container': 'project', 'name': 'extra',
                     'documentIncluded': True, 'references': []}]
        result = build_closure(records, [], roots=['main.swf'])
        self.assertTrue(any(r['kind'] == 'source_symbol_identity_ambiguous' for r in result['coverageGaps']))
        self.assertIn('extra', result['sourcePlacementClosure'][0]['placedSymbols'])


if __name__ == "__main__":
    unittest.main()
