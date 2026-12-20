#!/usr/bin/env python3
"""Join scoped source/SWF evidence, compare supported projections and derive linear geometry.

This is an offline report step, never a native freshness receipt or repair tool.
"""
import argparse
from collections import Counter, defaultdict
import hashlib
import io
import json
import math
from pathlib import Path, PurePosixPath
import re
import zipfile
from lxml import etree

import hurtbox_source as source
import camera_write_scan as shared


def load_jsonl(path):
    with Path(path).open(encoding='utf-8') as f:
        return [json.loads(line) for line in f if line.strip()]


def merge_intervals(intervals):
    out=[]
    for begin,end in sorted(intervals):
        if out and begin<=out[-1][1]: out[-1][1]=max(end,out[-1][1])
        else: out.append([begin,end])
    return out


def compare_projection(unit,compiled,swf_findings):
    """Compare only straight-line enterFrame rotation copy and reflected overlap."""
    relevant=[f for f in swf_findings if f['spriteId']==compiled['spriteId']]
    src=merge_intervals(c['interval'] for c in unit['syncs'] if c['exact'] and c['event']=='enterFrame')
    sw=merge_intervals([f['start'],f['end']] for f in relevant if 'enterFrame' in f['events'])
    src_reflected=merge_intervals(f['interval'] for f in unit['findings'] if f['category']=='A')
    sw_reflected=merge_intervals([f['start'],f['end']] for f in relevant if f['category']=='A')
    uncertainty=[]
    if any(not c['exact'] or c['event']!='enterFrame' for c in unit['syncs']):
        uncertainty.append('source_sync_uncertain')
    if unit.get('problems') or any(f['category']=='D' for f in unit['findings']):
        uncertainty.append('source_scope_review')
    if any(f['category']=='D' for f in relevant): uncertainty.append('compiled_scope_review')
    blocks=[b for i in compiled.get('instances',[]) if i.get('name') in ('area','man')
            for b in i.get('clipActions',[])]+compiled.get('frameActions',[])
    if any(b.get('analysis',{}).get('status')!='complete' or b.get('analysis',{}).get('unknowns') for b in blocks):
        uncertainty.append('compiled_action_semantics_incomplete')
    # No-sync placement-only units are outside this projection, not empty matches.
    status=('NOT_APPLICABLE' if not unit['syncs'] and not relevant else
            'INCONCLUSIVE' if uncertainty else
            'SUPPORTED_PROJECTION_MATCH' if (src==sw and src_reflected==sw_reflected) else 'PROJECTION_DIFFERENCE_REVIEW')
    return dict(status=status,sourceSync=src,compiledSync=sw,sourceReflectedOverlap=src_reflected,
                compiledReflectedOverlap=sw_reflected,notAFreshnessReceipt=True,
                uncertaintyReasons=uncertainty,
                limitations=['Comparison does not prove general script equivalence, source freshness, native getter behavior or all geometry parity.'])


def linear_edge_points(text):
    """Only drawn line endpoints count; a MoveTo by itself has no extent."""
    if re.search(r'[^!|+\-\d.\s]',text):
        raise ValueError('curved_or_hex_edge_geometry_unsupported')
    command=re.compile(r'([!|])\s*([+\-]?(?:\d+(?:\.\d*)?|\.\d+))\s+([+\-]?(?:\d+(?:\.\d*)?|\.\d+))')
    points=[];cursor=0;position=None
    for match in command.finditer(text):
        if text[cursor:match.start()].strip(): raise ValueError('edge_coordinate_pair_unsupported')
        point=(float(match[2])/20,float(match[3])/20)
        if not all(math.isfinite(v) for v in point): raise ValueError('nonfinite_edge_coordinate')
        if match[1]=='|':
            if position is None: raise ValueError('line_without_move_unsupported')
            points.extend((position,point))
        position=point;cursor=match.end()
    if text[cursor:].strip(): raise ValueError('edge_coordinate_pair_unsupported')
    return points


def unit_consumers(runtime,linkage):
    """Exact declared catalog linkage; a missing linkage never joins missing keys."""
    if not isinstance(linkage,str) or not linkage: return []
    matched=[]
    for row in runtime.get('unitConsumers',[]):
        nested=row.get('unit')
        value=nested.get('spritename') if isinstance(nested,dict) else row.get('linkage',row.get('spritename'))
        if value==linkage: matched.append(row)
    return matched


class LinearGeometry:
    """Exact endpoints of supported fill-only straight edges; no curve/bbox guessing."""
    def __init__(self,repo,records):
        self.repo=Path(repo).resolve();self.records=defaultdict(list);self.cache={};self.archives={}
        for row in records:
            if row['kind']=='DOMSymbolItem': self.records[(row['container'],row['name'])].append(row)

    def close(self):
        for z in self.archives.values(): z.close()

    def read(self,row):
        path=row['path']
        if '::' not in path:
            data=shared.bounded_read(self.repo/path)
        else:
            container,member=path.split('::',1)
            if container not in self.archives:
                data=shared.bounded_read(self.repo/container)
                try: z=zipfile.ZipFile(io.BytesIO(data))
                except zipfile.BadZipFile: z=shared.archive_opener()(data)
                # Bound cached open containers; callers need only small hurtbox chains.
                if len(self.archives)>=4:
                    oldest=next(iter(self.archives));self.archives.pop(oldest).close()
                self.archives[container]=z
            archive=self.archives[container]
            try: info=archive.getinfo(member)
            except KeyError as error: raise ValueError('geometry_archive_member_missing') from error
            if info.file_size>shared.SIZE_LIMIT: raise ValueError('geometry_member_exceeds_read_limit')
            data=archive.read(info)
        if hashlib.sha256(data).hexdigest()!=row['sha256']:
            raise ValueError('geometry input differs from audit identity')
        return data

    def symbol(self,container,name,stack=()):
        key=(container,name)
        if key in self.cache: return self.cache[key]
        if key in stack or len(stack)>16: raise ValueError('cyclic_or_deep_geometry_reference')
        matches=self.records.get(key,[])
        declared=[r for r in matches if r.get('documentIncluded') is True]
        if declared: matches=declared
        if len(matches)!=1: raise ValueError('geometry_symbol_identity_unresolved')
        row=matches[0];data=self.read(row)
        root=etree.fromstring(data,etree.XMLParser(resolve_entities=False,load_dtd=False,no_network=True))
        if root.getroottree().docinfo.doctype: raise ValueError('DTD_geometry_unsupported')
        points=[];sources=[dict(path=row['path'],sha256=row['sha256'])]
        def transform(pts,m):
            if any(x is None or not math.isfinite(x) for x in m.values()): raise ValueError('nonfinite_geometry_matrix')
            result=[(m['a']*x+m['c']*y+m['tx'],m['b']*x+m['d']*y+m['ty']) for x,y in pts]
            if any(not math.isfinite(v) for p in result for v in p): raise ValueError('nonfinite_geometry_result')
            return result
        def elements(parent):
            values=[]
            if parent is None: return values
            for item in parent:
                kind=source.local(item);m,issues=source.matrix(item)
                if issues: raise ValueError('invalid_geometry_matrix')
                if list(source.scripts(item)): raise ValueError('scripted_geometry_requires_native')
                if kind=='DOMSymbolInstance':
                    pts,dependencies=self.symbol(container,item.get('libraryItemName',''),stack+(key,))
                    sources.extend(dependencies);values.extend(transform(pts,m))
                elif kind=='DOMGroup': values.extend(transform(elements(source.direct(item,'members')),m))
                elif kind=='DOMShape':
                    if any(source.local(e)=='StrokeStyle' for e in item.iter()): raise ValueError('stroked_geometry_requires_native_bounds')
                    vertices=[]
                    fills={e.get('index') for e in source.children(source.direct(item,'fills'),'FillStyle')}
                    for edge in item.iter():
                        if source.local(edge)!='Edge': continue
                        styles={edge.get(k) for k in ('fillStyle0','fillStyle1')}-{None,'','0'}
                        if not styles: continue  # Unfilled, unstroked edges do not draw geometry.
                        if not styles<=fills: raise ValueError('unresolved_fill_style')
                        text=edge.get('edges','')
                        vertices.extend(linear_edge_points(text))
                    if not vertices: raise ValueError('empty_shape_geometry')
                    values.extend(transform(vertices,m))
                else: raise ValueError('non_vector_geometry_'+kind)
            return values
        timelines=source.children(source.direct(root,'timeline'),'DOMTimeline')
        if len(timelines)!=1: raise ValueError('multiple_geometry_timelines')
        for layer in source.children(source.direct(timelines[0],'layers'),'DOMLayer'):
            if layer.get('layerType') in ('mask','masked','guide','folder'):
                raise ValueError('masked_or_guide_geometry_requires_native')
            frames=source.children(source.direct(layer,'frames'),'DOMFrame')
            if len(frames)!=1 or int(frames[0].get('index','0'))!=0 or frames[0].get('tweenType') not in (None,'none'):
                raise ValueError('animated_geometry_requires_native')
            if list(source.scripts(frames[0])): raise ValueError('scripted_geometry_requires_native')
            points.extend(elements(source.direct(frames[0],'elements')))
        if not points: raise ValueError('empty_geometry')
        unique={(s['path'],s['sha256']):s for s in sources}
        value=(points,list(unique.values()));self.cache[key]=value;return value

    def placement(self,container,area):
        try:
            points,sources=self.symbol(container,area['library'])
            m=area['matrix']
            if any(v is None or not math.isfinite(v) for v in m.values()): raise ValueError('invalid_area_matrix')
            pts=[(m['a']*x+m['c']*y+m['tx'],m['b']*x+m['d']*y+m['ty']) for x,y in points]
            if any(not math.isfinite(v) for p in pts for v in p): raise ValueError('nonfinite_geometry_result')
            x,y=zip(*pts);bounds=dict(xMin=min(x),xMax=max(x),yMin=min(y),yMax=max(y))
            width,height=max(x)-min(x),max(y)-min(y)
            if not math.isfinite(width) or not math.isfinite(height): raise ValueError('nonfinite_geometry_extent')
            return dict(status='STATIC_LINEAR_GEOMETRY',bounds=bounds,width=width,height=height,
                        sources=sources,evidence='authored_linear_edges_and_matrices',nativeConfirmed=False)
        except (ValueError,OSError,etree.XMLSyntaxError,zipfile.BadZipFile,RuntimeError) as error:
            return dict(status='INCONCLUSIVE',reason=str(error),nativeConfirmed=False)


def review(repo,audit):
    audit=Path(audit);repo=Path(repo).resolve()
    tool_paths=[Path(__file__),Path(source.__file__),Path(shared.__file__)]
    tool_identity=[dict(path=p.name,sha256=hashlib.sha256(p.read_bytes()).hexdigest()) for p in tool_paths]
    report=json.loads((audit/'report.json').read_text(encoding='utf-8'))
    for name,identity in report['outputs'].items():
        if hashlib.sha256((audit/name).read_bytes()).hexdigest()!=identity['sha256']:
            raise ValueError('audit evidence file changed: '+name)
    records=load_jsonl(audit/'source-records.jsonl');units=load_jsonl(audit/'source-units.jsonl')
    swfs={r['path']:r for r in load_jsonl(audit/'swf-reports.jsonl')}
    candidates=json.loads((audit/'source-candidates.json').read_text(encoding='utf-8'))
    closure=json.loads((audit/'declared-closure.json').read_text(encoding='utf-8'))
    runtime=json.loads((audit/'dynamic-review.json').read_text(encoding='utf-8'))
    by_path={r['path']:r for r in records};by_unit=defaultdict(list)
    for unit in units: by_unit[(unit['path'],unit['timeline'])].append(unit)
    outputs=defaultdict(set);publish_bindings=defaultdict(list)
    for binding in closure['publishMappings']:
        publish_bindings[binding['container']].append(binding)
        if binding['resolution']['status']=='resolved': outputs[binding['container']].update(binding['resolution']['candidates'])
    geom=LinearGeometry(repo,records);register=[];parity=[]
    declared=set(closure['declaredSwfClosure'])
    try:
        for unit in units:
            record=by_path.get(unit['path']);linkage=(record or {}).get('linkage',{}).get('identifier')
            if not linkage: continue
            if not outputs.get(unit['container']):
                if unit['syncs']:
                    parity.append(dict(sourcePath=unit['path'],linkage=linkage,status='INCONCLUSIVE',reason='publish_product_binding_unclosed'))
                continue
            for path in sorted(outputs.get(unit['container'],())):
                product=swfs.get(path)
                if not product or product.get('status')=='ERROR':
                    if unit['syncs']:
                        parity.append(dict(sourcePath=unit['path'],linkage=linkage,swf=path,status='INCONCLUSIVE',reason='compiled_product_unavailable'))
                    continue
                if record.get('documentIncluded') is False:
                    if unit['syncs']:
                        parity.append(dict(sourcePath=unit['path'],linkage=linkage,swf=path,status='INCONCLUSIVE',reason='source_not_document_included'))
                    continue
                matched=[u for u in product.get('units',[]) if linkage in u.get('linkages',[])]
                if len(matched)!=1:
                    if unit['syncs']:
                        parity.append(dict(sourcePath=unit['path'],linkage=linkage,swf=path,status='INCONCLUSIVE',reason='compiled_unit_binding_unresolved'))
                    continue
                if not unit['syncs'] and not any(f['spriteId']==matched[0]['spriteId'] for f in product.get('findings',[])):
                    continue
                parity.append(dict(sourcePath=unit['path'],linkage=linkage,swf=path,sourceSha256=record['sha256'],
                    swfSha256=product['sha256'],productScanStatus=product.get('status'),
                    **compare_projection(unit,matched[0],product.get('findings',[]))))
        for candidate in candidates:
            record=by_path.get(candidate['path'],{});bound=by_unit[(candidate['path'],candidate['timeline'])]
            unit=bound[0] if len(bound)==1 else dict(findings=[],problems=[])
            linkage=record.get('linkage',{}).get('identifier');products=[];closure_review=[]
            if not record: closure_review.append(dict(classification='E',kind='source_record_unavailable'))
            if len(bound)!=1: closure_review.append(dict(classification='E',kind='source_timeline_binding_unresolved'))
            if not linkage: closure_review.append(dict(classification='E',kind='no_declared_linkage_source_identity_only'))
            product_paths=sorted(outputs.get(candidate['container'],())) if linkage else []
            if linkage and not product_paths:
                closure_review.append(dict(classification='E',kind='publish_product_binding_unclosed',
                                           publishMappings=publish_bindings.get(candidate['container'],[])))
            for path in product_paths:
                product=swfs.get(path)
                if not product:
                    closure_review.append(dict(classification='E',kind='compiled_product_unavailable',path=path))
                    continue
                present=any(e.get('name')==linkage for e in product.get('exports',[]))
                products.append(dict(path=path,sha256=product['sha256'],declaredLoaded=path in declared,
                    linkagesPresent=present,scanStatus=product.get('status'),nativeLoaded='NOT_OBSERVED'))
                if not present or product.get('status')=='ERROR':
                    closure_review.append(dict(classification='E',kind='source_product_identity_unclosed',path=path,
                                               linkage=linkage,scanStatus=product.get('status')))
            for gap in closure.get('coverageGaps',[]):
                if gap.get('sourcePath'):
                    belongs=gap['sourcePath']==candidate['path']
                elif gap.get('container')==candidate['container']:
                    belongs=(not gap.get('name') or gap['name']==candidate['symbol']) and (
                        not gap.get('identifier') or gap['identifier']==linkage)
                else: belongs=gap.get('importer') in product_paths
                if belongs: closure_review.append(dict(gap,classification='E'))
            geometries=[];seen=set()
            for finding in unit['findings']:
                area=finding['area'];key=(area['library'],json.dumps(area['matrix'],sort_keys=True))
                if key in seen: continue
                seen.add(key)
                geometries.append(dict(library=area['library'],matrix=area['matrix'],interval=area['interval'],
                                       **geom.placement(candidate['container'],area)))
            # Consumer catalog remains an exact data mapping, not a spawned-game observation.
            consumers=unit_consumers(runtime,linkage)
            included=record.get('documentIncluded')
            role=('document_included_symbol' if included is True else 'stored_symbol_not_in_document_includes'
                  if included is False else 'document_membership_unresolved')
            loading=('SOURCE_IDENTITY_ONLY' if not linkage else 'UNCLOSED_PRODUCT_IDENTITY' if not products or
                     any(not p['linkagesPresent'] or p['scanStatus']=='ERROR' for p in products) else
                     'PRODUCT_IN_DECLARED_SWF_CLOSURE' if any(p['declaredLoaded'] for p in products) else
                     'PRODUCT_OUTSIDE_DECLARED_SWF_CLOSURE')
            register.append(dict(candidate,sourceSha256=record.get('sha256'),linkage=linkage,products=products,
                sourceRole=role,sourceKind=record.get('kind'),documentIncluded=included,
                uniqueEditableSource='NOT_ESTABLISHED_REQUIRES_ASSET_OWNERSHIP_EVIDENCE',
                declaredLoadingStatus=loading,nativeLoaded='NOT_OBSERVED',closureReview=closure_review,
                geometry=geometries,consumers=consumers,sourceProblems=unit.get('problems',[]),
                decision={'A':'E01/E02/E03 native confirmation before conditional CS6 repair',
                          'B':'retain; review only when actual pose or dynamic evidence requires it',
                          'C':'preserve legal authored throw synchronization; negative control',
                          'D':'review scoped uncertainty; do not batch-fix'}[candidate['category']]))
    finally: geom.close()
    for path,identity in zip(tool_paths,tool_identity):
        if hashlib.sha256(path.read_bytes()).hexdigest()!=identity['sha256']:
            raise ValueError('review tool changed during scan: '+path.name)
    return dict(schema='cfn514.risk-register.v1',inputCommit=report['inputCommit'],inputTree=report['inputTree'],
        toolInputs=tool_identity,
        auditReportSha256=hashlib.sha256((audit/'report.json').read_bytes()).hexdigest(),
        candidates=register,projectionComparisons=parity,
        projectionScope=dict(meaning='Only units with source or bound compiled rotation-copy candidates and a linkage are compared; empty placement-only pairs are excluded.',
                             sourceUnitsWithoutSync=sum(not u['syncs'] for u in units),
                             skippedWithoutLinkage=sum(bool(u['syncs']) and not by_path.get(u['path'],{}).get('linkage',{}).get('identifier') for u in units),
                             notAFreshnessReceipt=True),
        projectionCounts=dict(Counter(r['status'] for r in parity)),nativeStatus='NOT_RUN')


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--repo',type=Path,required=True)
    p.add_argument('--audit',type=Path,required=True);p.add_argument('--out',type=Path,required=True)
    a=p.parse_args();out=shared.external_output(a.repo.resolve(),a.out)
    value=review(a.repo,a.audit);out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)+'\n',encoding='utf-8')
    print(json.dumps(dict(candidates=len(value['candidates']),projectionCounts=value['projectionCounts']),ensure_ascii=False))


if __name__=='__main__': main()
