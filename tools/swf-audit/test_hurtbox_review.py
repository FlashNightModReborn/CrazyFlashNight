#!/usr/bin/env python3
"""Projection and geometry counterexamples; no Flash/native behavior is simulated."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from hurtbox_review import LinearGeometry, compare_projection, review, unit_consumers


IDENTITY=dict(a=1,b=0,c=0,d=1,tx=0,ty=0)
RECT='! 0 0 | 20 0 | 20 20 | 0 20 | 0 0'


def symbol(name,elements,frame_extra='',frame_script=''):
    return ('<DOMSymbolItem name="'+name+'"><timeline><DOMTimeline><layers><DOMLayer><frames>'
            '<DOMFrame index="0" '+frame_extra+'>'+frame_script+'<elements>'+elements+
            '</elements></DOMFrame></frames></DOMLayer></layers></DOMTimeline></timeline></DOMSymbolItem>').encode()


def shape(edges=RECT,extra=''):
    return ('<DOMShape><fills><FillStyle index="1"><SolidColor alpha="0"/></FillStyle></fills>'
            '<edges><Edge fillStyle1="1" edges="'+edges+'"/>'+extra+'</edges></DOMShape>')


def source_unit(sync=True,findings=None):
    return dict(path='source/Unit.xml',container='source',symbol='Unit',timeline='Unit',problems=[],
                syncs=[dict(interval=[0,5],event='enterFrame',exact=True)] if sync else [],findings=findings or [])


def compiled_finding(category='B',sprite=1):
    return dict(spriteId=sprite,start=0,end=5,events=['enterFrame'],category=category)


class ProjectionTests(unittest.TestCase):
    def test_supported_interval_projection_is_not_freshness(self):
        source=source_unit(findings=[dict(category='A',interval=[1,3])])
        rows=[compiled_finding(),dict(compiled_finding('A'),start=1,end=3)]
        result=compare_projection(source,dict(spriteId=1),rows)
        self.assertEqual(result['status'],'SUPPORTED_PROJECTION_MATCH')
        self.assertTrue(result['notAFreshnessReceipt'])

    def test_compiled_d_is_inconclusive_even_when_intervals_equal(self):
        result=compare_projection(source_unit(),dict(spriteId=1),[compiled_finding('D')])
        self.assertEqual(result['status'],'INCONCLUSIVE')
        self.assertIn('compiled_scope_review',result['uncertaintyReasons'])

    def test_partial_compiled_actions_cannot_prove_projection(self):
        compiled=dict(spriteId=1,instances=[dict(name='area',clipActions=[dict(analysis=dict(status='partial'))])])
        self.assertEqual(compare_projection(source_unit(),compiled,[compiled_finding()])['status'],'INCONCLUSIVE')

    def test_unrelated_sprite_uncertainty_does_not_taint_scoped_projection(self):
        rows=[compiled_finding(),compiled_finding('D',sprite=2)]
        self.assertEqual(compare_projection(source_unit(),dict(spriteId=1),rows)['status'],'SUPPORTED_PROJECTION_MATCH')

    def test_source_unknown_is_not_discarded(self):
        unit=source_unit(findings=[dict(category='D',interval=[0,5])])
        self.assertEqual(compare_projection(unit,dict(spriteId=1),[compiled_finding()])['status'],'INCONCLUSIVE')

    def test_empty_pair_not_counted_as_match(self):
        self.assertEqual(compare_projection(source_unit(False),dict(spriteId=1),[])['status'],'NOT_APPLICABLE')

    def test_compiled_only_sync_remains_a_difference(self):
        self.assertEqual(compare_projection(source_unit(False),dict(spriteId=1),[compiled_finding()])['status'],
                         'PROJECTION_DIFFERENCE_REVIEW')


class GeometryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.repo=Path(self.tmp.name);self.records=[]

    def tearDown(self): self.tmp.cleanup()

    def put(self,name,data,path=None,included=None):
        path=path or name+'.xml';(self.repo/path).write_bytes(data)
        row=dict(path=path,container='source',name=name,kind='DOMSymbolItem',sha256=hashlib.sha256(data).hexdigest(),
                 documentIncluded=included)
        self.records.append(row);return row

    def geometry(self,name='Box',matrix=None):
        geom=LinearGeometry(self.repo,self.records)
        try: return geom.placement('source',dict(library=name,matrix=matrix or IDENTITY))
        finally: geom.close()

    def test_transparent_fill_still_has_authored_geometry(self):
        self.put('Box',symbol('Box',shape()))
        result=self.geometry()
        self.assertEqual(result['status'],'STATIC_LINEAR_GEOMETRY')
        self.assertEqual(result['bounds'],dict(xMin=0,xMax=1,yMin=0,yMax=1))
        self.assertFalse(result['nativeConfirmed'])

    def test_move_only_prefix_and_tail_do_not_expand_bounds(self):
        self.put('Box',symbol('Box',shape('! -20000 -20000 '+RECT+' ! 20000 20000')))
        self.assertEqual(self.geometry()['bounds'],dict(xMin=0,xMax=1,yMin=0,yMax=1))

    def test_disconnected_drawn_lines_include_their_move_origins(self):
        self.put('Box',symbol('Box',shape('! 0 0 |20 0 !40 40 |60 60')))
        self.assertEqual(self.geometry()['bounds'],dict(xMin=0,xMax=3,yMin=0,yMax=3))

    def test_curve_hex_and_malformed_coordinates_explicit(self):
        for index,edges in enumerate(('!0 0 [10 10 20 0','!#1 0 |20 0','|20 0','!0 0 |1.2.3 0')):
            name='Box'+str(index);self.put(name,symbol(name,shape(edges)))
            with self.subTest(edges=edges): self.assertEqual(self.geometry(name)['status'],'INCONCLUSIVE')

    def test_unfilled_edges_do_not_expand_fill_bounds(self):
        self.put('Box',symbol('Box',shape(extra='<Edge edges="!20000 20000 |40000 40000"/>')))
        self.assertEqual(self.geometry()['width'],1)

    def test_unresolved_fill_style_not_assumed_visible(self):
        self.put('Box',symbol('Box',shape().replace('fillStyle1="1"','fillStyle1="2"')))
        self.assertEqual(self.geometry()['reason'],'unresolved_fill_style')

    def test_finite_scaled_reflected_matrix(self):
        self.put('Box',symbol('Box',shape()))
        result=self.geometry(matrix=dict(a=2,b=0,c=0,d=-3,tx=7,ty=-8))
        self.assertEqual(result['bounds'],dict(xMin=7,xMax=9,yMin=-11,yMax=-8))

    def test_overflow_and_nonfinite_area_are_inconclusive(self):
        self.put('Box',symbol('Box',shape('!0 0 |'+'9'*400+' 0')))
        self.assertEqual(self.geometry()['reason'],'nonfinite_edge_coordinate')
        self.put('Small',symbol('Small',shape()))
        self.assertEqual(self.geometry('Small',dict(IDENTITY,a=float('inf')))['status'],'INCONCLUSIVE')

    def test_document_include_disambiguates_stored_same_name_copy(self):
        self.put('Box',symbol('Box',shape()),'current.xml',True)
        self.put('Box',symbol('Box',shape('!0 0 |200 0 |200 200 |0 200 |0 0')),'stored.xml',False)
        result=self.geometry();self.assertEqual(result['width'],1)
        self.assertEqual(result['sources'][0]['path'],'current.xml')

    def test_unresolved_duplicate_and_two_declared_definitions_stay_unknown(self):
        for included in (None,True):
            name='Box'+str(included)
            self.put(name,symbol(name,shape()),name+'a.xml',included)
            self.put(name,symbol(name,shape()),name+'b.xml',included)
            self.assertEqual(self.geometry(name)['reason'],'geometry_symbol_identity_unresolved')

    def test_changed_bytes_fail_identity_binding(self):
        row=self.put('Box',symbol('Box',shape()));(self.repo/row['path']).write_bytes(symbol('Box',shape('!0 0 |40 0')))
        self.assertEqual(self.geometry()['reason'],'geometry input differs from audit identity')

    def test_nested_scripted_instance_not_treated_as_static(self):
        self.put('Small',symbol('Small',shape()))
        self.put('Box',symbol('Box','<DOMSymbolInstance libraryItemName="Small"><Actionscript><script>'
                    'onClipEvent(enterFrame){_x+=1;}</script></Actionscript></DOMSymbolInstance>'))
        self.assertEqual(self.geometry()['reason'],'scripted_geometry_requires_native')

    def test_frame_script_and_tween_are_inconclusive(self):
        self.put('Scripted',symbol('Scripted',shape(),frame_script='<Actionscript><script>stop();</script></Actionscript>'))
        self.put('Tweened',symbol('Tweened',shape(),frame_extra='tweenType="motion"'))
        self.assertEqual(self.geometry('Scripted')['status'],'INCONCLUSIVE')
        self.assertEqual(self.geometry('Tweened')['status'],'INCONCLUSIVE')

    def test_cyclic_nested_symbols_are_bounded(self):
        self.put('Box',symbol('Box','<DOMSymbolInstance libraryItemName="Box"/>'))
        self.assertEqual(self.geometry()['reason'],'cyclic_or_deep_geometry_reference')


class ConsumerTests(unittest.TestCase):
    def test_flat_and_nested_catalog_schema(self):
        rows=[dict(linkage='Tiger',key='one'),dict(unit=dict(spritename='Tiger'),key='two'),dict(linkage='Other')]
        self.assertEqual([r['key'] for r in unit_consumers(dict(unitConsumers=rows),'Tiger')],['one','two'])

    def test_missing_linkage_never_joins_missing_schema_keys(self):
        self.assertEqual(unit_consumers(dict(unitConsumers=[dict(key='unbound'),dict(linkage=None)]),None),[])
        self.assertEqual(unit_consumers(dict(unitConsumers=[dict(symbol='Tiger')]),'Tiger'),[])


class RegisterTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.base=Path(self.tmp.name)
        self.repo=self.base/'repo';self.audit=self.base/'audit';self.repo.mkdir();self.audit.mkdir()

    def tearDown(self): self.tmp.cleanup()

    def make_audit(self,linkage=None,include=None,compiled_sync=False,source_sync=False):
        record=dict(path='source/Unit.xml',container='source',kind='DOMSymbolItem',name='Unit',sha256='source-hash',
                    linkage=dict(identifier=linkage),documentIncluded=include)
        unit=source_unit(source_sync)
        product=dict(path='unit.swf',sha256='product-hash',status='PARSED',exports=[dict(name=linkage)],
                     units=[dict(spriteId=1,linkages=[linkage])],findings=[compiled_finding()] if compiled_sync else [])
        candidate=dict(path=unit['path'],container='source',symbol='Unit',timeline='Unit',category='D')
        closure=dict(publishMappings=[dict(container='source',resolution=dict(status='resolved',candidates=['unit.swf']))],
                     declaredSwfClosure=['unit.swf'],coverageGaps=[])
        values={'source-records.jsonl':[record],'source-units.jsonl':[unit],'swf-reports.jsonl':[product],
                'source-candidates.json':[candidate],'declared-closure.json':closure,
                'dynamic-review.json':dict(unitConsumers=[dict(linkage=linkage,key='catalog')])}
        outputs={}
        for name,value in values.items():
            text='\n'.join(json.dumps(v) for v in value)+'\n' if name.endswith('.jsonl') else json.dumps(value)
            content=text.encode('utf-8')
            (self.audit/name).write_bytes(content)
            outputs[name]=dict(sha256=hashlib.sha256(content).hexdigest())
        (self.audit/'report.json').write_text(json.dumps(dict(outputs=outputs,inputCommit='frozen',inputTree='tree')))

    def test_no_linkage_keeps_source_identity_without_consumer_or_product_guess(self):
        self.make_audit();result=review(self.repo,self.audit);candidate=result['candidates'][0]
        self.assertEqual(candidate['consumers'],[]);self.assertEqual(candidate['products'],[])
        self.assertEqual(candidate['declaredLoadingStatus'],'SOURCE_IDENTITY_ONLY')
        self.assertTrue(any(r['classification']=='E' for r in candidate['closureReview']))
        self.assertIsNone(candidate['documentIncluded'])

    def test_declared_product_is_not_native_loading_or_edit_authority(self):
        self.make_audit('Tiger',True);candidate=review(self.repo,self.audit)['candidates'][0]
        self.assertEqual(candidate['declaredLoadingStatus'],'PRODUCT_IN_DECLARED_SWF_CLOSURE')
        self.assertEqual(candidate['nativeLoaded'],'NOT_OBSERVED')
        self.assertTrue(candidate['documentIncluded'])
        self.assertIn('NOT_ESTABLISHED',candidate['uniqueEditableSource'])

    def test_empty_placement_pairs_not_inflating_match_counts(self):
        self.make_audit('Tiger',True)
        self.assertEqual(review(self.repo,self.audit)['projectionComparisons'],[])

    def test_compiled_extra_copy_not_lost_by_empty_pair_filter(self):
        self.make_audit('Tiger',True,compiled_sync=True)
        result=review(self.repo,self.audit)
        self.assertEqual(result['projectionCounts'],{'PROJECTION_DIFFERENCE_REVIEW':1})

    def test_document_omitted_source_not_treated_as_published_identity(self):
        self.make_audit('Tiger',False,compiled_sync=True,source_sync=True)
        result=review(self.repo,self.audit)
        self.assertEqual(result['projectionComparisons'][0]['reason'],'source_not_document_included')
        self.assertFalse(result['candidates'][0]['documentIncluded'])

    def test_audit_output_tampering_is_a_hard_error(self):
        self.make_audit();(self.audit/'source-records.jsonl').write_text('')
        with self.assertRaisesRegex(ValueError,'audit evidence file changed'): review(self.repo,self.audit)


if __name__=='__main__': unittest.main()
