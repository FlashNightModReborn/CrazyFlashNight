#!/usr/bin/env python3
"""Behavioral counterexamples for the scoped source rule, not snapshots of its code."""
import unittest
from hurtbox_source import parse_xml, resolve_references, sync_expressions

SYNC='onClipEvent(enterFrame){this._rotation = _parent.man._rotation;}'


def inst(name, library='Body', matrix='', script=''):
    return ('<DOMSymbolInstance name="'+name+'" libraryItemName="'+library+'">'
            +('<matrix><Matrix '+matrix+'/></matrix>' if matrix else '')
            +('<Actionscript><script><![CDATA['+script+']]></script></Actionscript>' if script else '')
            +'</DOMSymbolInstance>')


def frame(index,duration,body='',label='',extra=''):
    return '<DOMFrame index="%d" duration="%d" %s %s><elements>%s</elements></DOMFrame>' % (
        index,duration,('name="'+label+'"' if label else ''),extra,body)


def symbol(layers):
    return ('<DOMSymbolItem xmlns="http://ns.adobe.com/xfl/2008/" name="Unit"><timeline>'
            '<DOMTimeline name="Unit"><layers>'+''.join('<DOMLayer name="L%d"><frames>%s</frames></DOMLayer>'%(i,s)
                for i,s in enumerate(layers))+'</layers></DOMTimeline></timeline></DOMSymbolItem>').encode()


def scan(layers):
    return parse_xml(symbol(layers),'x/LIBRARY/Unit.xml','x')


class SourceTests(unittest.TestCase):
    def findings(self,layers):
        return scan(layers)['units'][0]['findings']

    def test_tiger_positive_and_native_boundary(self):
        f=self.findings([frame(0,104,inst('area',script=SYNC)),frame(0,37,inst('man'))+
                        frame(37,4,inst('man',matrix='a="-1"'))+frame(41,63,inst('man'))])
        self.assertEqual([x['interval'] for x in f if x['category']=='A'],[[37,41]])
        self.assertTrue(all(not x['nativeConfirmed'] for x in f))

    def test_legal_throw_nonintersecting_negative(self):
        f=self.findings([frame(0,95,inst('area'))+frame(95,9,inst('area',script=SYNC)),
                        frame(0,35,inst('man'))+frame(35,6,inst('man',matrix='a="-1"'))+
                        frame(41,54,inst('man'))+frame(95,9,inst('man'),label='被投')])
        self.assertEqual([x['category'] for x in f],['C'])

    def test_same_file_strings_are_not_assignment(self):
        false='onClipEvent(enterFrame){trace("this._rotation = _parent.man._rotation"); /* '+SYNC+' */}'
        self.assertEqual(self.findings([frame(0,5,inst('area',script=false)),
                                       frame(0,5,inst('man',matrix='a="-1"'))]),[])

    def test_sync_without_reflection_is_review(self):
        f=self.findings([frame(0,5,inst('area',script=SYNC)),frame(0,5,inst('man'))])
        self.assertEqual(f[0]['category'],'B')

    def test_negative_determinant_not_only_negative_a(self):
        f=self.findings([frame(0,5,inst('area',script=SYNC)),
                        frame(0,5,inst('man',matrix='a="0" b="2" c="3" d="0"'))])
        self.assertEqual(f[0]['category'],'A')
        self.assertEqual(f[0]['man']['determinant'],-6)

    def test_zero_determinant_and_nonfinite_not_clean(self):
        for m in ('a="0"','a="NaN"','d="Infinity"'):
            with self.subTest(m=m):
                f=self.findings([frame(0,5,inst('area',script=SYNC)),frame(0,5,inst('man',matrix=m))])
                self.assertEqual(f[0]['category'],'D')

    def test_nonuniform_scale_preserved(self):
        f=self.findings([frame(0,5,inst('area',matrix='a="2.11715698242188" d="5.48651123046875"',script=SYNC)),
                        frame(0,5,inst('man',matrix='a="-1"'))])
        self.assertAlmostEqual(f[0]['area']['matrix']['d'],5.48651123046875)

    def test_cross_layer_duration_and_empty_frame(self):
        f=self.findings([frame(3,4,inst('area',script=SYNC))+frame(7,2),
                        frame(0,6,inst('man'))+frame(6,3,inst('man',matrix='a="-1"'))])
        self.assertEqual([x['interval'] for x in f if x['category']=='A'],[[6,7]])

    def test_nested_symbol_does_not_borrow_outer_man(self):
        r=scan([frame(0,5,inst('area',script=SYNC)),frame(0,5,inst('wrapper','Nested'))])
        f=r['units'][0]['findings']
        self.assertEqual(f[0]['category'],'D')
        self.assertIn('man_absent_in_sync_interval',f[0]['reasons'])

    def test_duplicate_instance_names_ambiguous(self):
        f=self.findings([frame(0,5,inst('area',script=SYNC)),frame(0,5,inst('man',matrix='a="-1"')),
                        frame(0,5,inst('man'))])
        self.assertTrue(all(x['category']=='D' for x in f))

    def test_tween_remains_unknown(self):
        f=self.findings([frame(0,5,inst('area',script=SYNC)),
                        frame(0,5,inst('man',matrix='a="-1"'),extra='tweenType="motion"')])
        self.assertEqual(f[0]['category'],'D')

    def test_alias_and_bracket_semantics(self):
        script='onClipEvent(enterFrame){var m:MovieClip = _parent["man"];var a = this; a["_rotation"] = m._rotation;}'
        self.assertTrue(sync_expressions(script,'area')[0]['exact'])
        f=self.findings([frame(0,5,inst('area',script=script)),frame(0,5,inst('man',matrix='a="-1"'))])
        self.assertEqual(f[0]['category'],'A')

    def test_alias_reassignment_not_stale(self):
        script='onClipEvent(enterFrame){var m = _parent.man;m = other;m._rotation = 0;this._rotation = m._rotation;}'
        self.assertEqual(sync_expressions(script,'area'),[])

    def test_guard_and_compensation_not_proved(self):
        for body in ('if(ok){this._rotation=_parent.man._rotation;}',
                     'this._rotation=_parent.man._rotation+180;'):
            f=self.findings([frame(0,5,inst('area',script='onClipEvent(enterFrame){'+body+'}')),
                            frame(0,5,inst('man',matrix='a="-1"'))])
            self.assertEqual(f[0]['category'],'D')

    def test_load_event_not_enterframe(self):
        f=self.findings([frame(0,5,inst('area',script=SYNC.replace('enterFrame','load'))),
                        frame(0,5,inst('man',matrix='a="-1"'))])
        self.assertEqual(f[0]['category'],'D')

    def test_explicit_parent_alias_and_ancestor_negative(self):
        self.assertTrue(sync_expressions(SYNC.replace('_parent.man','this._parent.man'),'area')[0]['exact'])
        self.assertFalse(sync_expressions(SYNC.replace('_parent.man','this._parent._parent.man'),'area')[0]['exact'])

    def test_subsequent_overwrite_and_early_return_not_proved(self):
        for script in ('onClipEvent(enterFrame){this._rotation=_parent.man._rotation;this._rotation=0;}',
                       'onClipEvent(enterFrame){return;this._rotation=_parent.man._rotation;}'):
            self.assertFalse(sync_expressions(script,'area')[0]['exact'])

    def test_prefix_and_separate_event_overwrite_not_proved(self):
        for suffix in ('++this._rotation;','--this._rotation;','this._rotation++;'):
            with self.subTest(suffix=suffix):
                script='onClipEvent(enterFrame){this._rotation=_parent.man._rotation;'+suffix+'}'
                self.assertFalse(sync_expressions(script,'area')[0]['exact'])
        self.assertFalse(sync_expressions(SYNC+'onClipEvent(enterFrame){this._rotation=0;}','area')[0]['exact'])

    def test_anonymous_child_does_not_borrow_parent_scope(self):
        own='onClipEvent(enterFrame){area._rotation=man._rotation;}'
        self.assertEqual(sync_expressions(own,''),[])
        parent='onClipEvent(enterFrame){_parent.area._rotation=_parent.man._rotation;}'
        self.assertTrue(sync_expressions(parent,'')[0]['exact'])
        self.assertTrue(sync_expressions(own,None)[0]['exact'])

    def test_invalid_only_frame_is_retained(self):
        data=symbol([frame(0,1,inst('area',script=SYNC))]).replace(b'index="0"',b'index="bogus"')
        result=parse_xml(data,'x/LIBRARY/Unit.xml','x')
        self.assertEqual(len(result['units']),1)
        self.assertEqual(result['units'][0]['problems'][0]['kind'],'invalid_frame')

    def test_standalone_timeline_fragment_is_audited(self):
        from lxml import etree
        root=etree.fromstring(symbol([frame(0,5,inst('area',script=SYNC)),frame(0,5,inst('man',matrix='a="-1"'))]))
        timeline=next(e for e in root.iter() if etree.QName(e).localname=='DOMTimeline')
        result=parse_xml(etree.tostring(timeline),'fragments/Unit.xml','fragments')
        self.assertEqual(result['kind'],'DOMTimeline')
        self.assertEqual(result['units'][0]['findings'][0]['category'],'A')

    def test_degenerate_geometry_without_sync_remains_review(self):
        unit=scan([frame(0,5,inst('area',matrix='d="0"'))])['units'][0]
        self.assertEqual(unit['problems'][0]['kind'],'invalid_or_degenerate_named_geometry')

    def test_document_includes_disambiguate_stored_symbol(self):
        a=scan([frame(0,1,inst('area','Shared'))])['record']
        a.update(name='Consumer',path='x/LIBRARY/Consumer.xml')
        declared=dict(a,path='x/LIBRARY/Live.xml',name='Shared',references=[])
        stored=dict(declared,path='x/LIBRARY/Stored.xml')
        doc=parse_xml(b'<DOMDocument><symbols><Include href="Consumer.xml"/><Include href="Live.xml"/></symbols></DOMDocument>',
                      'x/DOMDocument.xml','x')['record']
        self.assertEqual(resolve_references([a,declared,stored,doc]),[])
        self.assertIs(declared['documentIncluded'],True)
        self.assertIs(stored['documentIncluded'],False)
        doc['includes'].append('Stored.xml')
        self.assertTrue(any(g['reason']=='duplicate_symbol_identity' for g in resolve_references([a,declared,stored,doc])))

    def test_negated_throw_name_does_not_preserve(self):
        f=self.findings([frame(0,5,inst('area',script=SYNC)),frame(0,5,inst('man'),label='非被投')])
        self.assertEqual(f[0]['category'],'B')

    def test_graphic_is_not_movieclip(self):
        item=inst('man',matrix='a="-1"').replace('name="man"','name="man" symbolType="graphic"')
        self.assertEqual(self.findings([frame(0,5,inst('area',script=SYNC)),frame(0,5,item)])[0]['category'],'D')

    def test_local_rotation_does_not_write_movieclip(self):
        for body in ('var _rotation = _parent.man._rotation;',
                     'var x=1,_rotation;_rotation=_parent.man._rotation;'):
            self.assertEqual(sync_expressions('onClipEvent(enterFrame){'+body+'}','area'),[])

    def test_group_reflection_composes(self):
        body='<DOMGroup><matrix><Matrix a="-1"/></matrix><members>'+inst('man')+'</members></DOMGroup>'
        f=self.findings([frame(0,5,inst('area',script=SYNC)),frame(0,5,body)])
        self.assertEqual(f[0]['category'],'A')

    def test_unknown_and_bad_xml_raise(self):
        with self.assertRaises(Exception): parse_xml(b'<broken','x.xml','x')
        with self.assertRaises(ValueError): parse_xml(b'<!DOCTYPE x><x/>','x.xml','x')

    def test_identity_is_container_qualified(self):
        a=scan([frame(0,1,inst('area','Missing'))])['record']
        b=dict(a,container='elsewhere',name='Missing',references=[])
        self.assertEqual(resolve_references([a,b])[0]['reason'],'unresolved_library_reference')


if __name__=='__main__': unittest.main()
