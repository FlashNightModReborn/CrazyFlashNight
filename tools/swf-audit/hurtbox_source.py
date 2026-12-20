#!/usr/bin/env python3
"""Read-only, scope-aware XFL hurtbox audit; native matrix getters are not inferred.

Intervals are half-open, zero-based XFL indices. Only straight-line sibling
assignments in instance enterFrame events can establish a static conflict.
Unsupported control flow, tweening and ambiguous instance identity stay REVIEW.
"""
from collections import defaultdict
import hashlib
import json
import math
import re
import posixpath
from urllib.parse import unquote
from lxml import etree

import camera_write_scan as shared
from hurtbox_closure import inspect_script

NS = "http://ns.adobe.com/xfl/2008/"
Q = "{" + NS + "}"
IDENTITY = dict(a=1.0, b=0.0, c=0.0, d=1.0, tx=0.0, ty=0.0)
CONTROL = {"if", "else", "for", "while", "switch", "with", "eval", "function", "try", "catch", "?",
           "return", "throw", "break", "continue", "gotoAndStop", "gotoAndPlay", "removeMovieClip", "attachMovie"}


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                     separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def local(element):
    return etree.QName(element).localname if isinstance(element.tag, str) else ""


def direct(element, name):
    return next((e for e in element if local(e) == name), None)


def child_path(element, *names):
    for name in names:
        if element is None:
            return None
        element = direct(element, name)
    return element


def children(element, name):
    return [] if element is None else [e for e in element if local(e) == name]


def matrix(element):
    node = child_path(element, "matrix", "Matrix")
    out, problems = IDENTITY.copy(), []
    if node is not None:
        for key, default in IDENTITY.items():
            try:
                out[key] = float(node.get(key, default))
                if not math.isfinite(out[key]):
                    problems.append("nonfinite_matrix_" + key)
                    out[key] = None
            except ValueError:
                out[key] = None
                problems.append("invalid_matrix_" + key)
    return out, problems


def multiply(a, b):
    if any(v is None for v in list(a.values()) + list(b.values())):
        return {k: None for k in IDENTITY}
    return dict(a=a['a']*b['a']+a['c']*b['b'], b=a['b']*b['a']+a['d']*b['b'],
                c=a['a']*b['c']+a['c']*b['d'], d=a['b']*b['c']+a['d']*b['d'],
                tx=a['a']*b['tx']+a['c']*b['ty']+a['tx'],
                ty=a['b']*b['tx']+a['d']*b['ty']+a['ty'])


def determinant(m):
    if any(m[k] is None for k in ('a', 'b', 'c', 'd')):
        return None
    return m['a']*m['d']-m['b']*m['c']


def intersection(a, b):
    begin, end = max(a[0], b[0]), min(a[1], b[1])
    return [begin, end] if begin < end else None


def event_bodies(text):
    """Return actual balanced onClipEvent bodies, excluding unrelated event text."""
    ts = shared.tokens(text)
    result = []
    i = 0
    while i < len(ts):
        if ts[i][0] != "onClipEvent" or i + 4 >= len(ts) or ts[i+1][0] != "(":
            i += 1
            continue
        j = i+2
        while j < len(ts) and ts[j][0] != ")":
            j += 1
        events = [t[0] for t in ts[i+2:j] if t[0] != ","]
        if j+1 >= len(ts) or ts[j+1][0] != "{":
            i += 1
            continue
        depth, end = 1, j+2
        while end < len(ts) and depth:
            depth += (ts[end][0] == "{") - (ts[end][0] == "}")
            end += 1
        if depth:
            return [("unbalanced_event", text, 0)]
        start = ts[j+1][2]
        result.append(("|".join(events), text[start:ts[end-1][1]], start))
        i = end
    return result or [("frame_or_dynamic_callback", text, 0)]


def sync_expressions(text, instance):
    """Bounded sequential aliases, constant brackets; unknown expressions stay explicit."""
    result = []
    event_writes=defaultdict(int)
    for event, body, offset in event_bodies(text):
        ts = shared.tokens(body)
        aliases = {}
        uncertain = any(t[0] in CONTROL for t in ts)
        # Anonymous child clips still introduce a scope; only None is a frame script.
        anchor = "unit" if instance is None else "unit."+(instance or "<anonymous>")
        declared=set()
        for i,t in enumerate(ts):
            if t[0]!='var': continue
            want_name=True;depth=0
            for other in ts[i+1:]:
                value=other[0]
                if depth==0 and value==';': break
                if want_name and shared.IDENTIFIER.fullmatch(value):
                    declared.add(value);want_name=False
                if depth==0 and value==',': want_name=True
                depth+=(value in ('(','[','{'))-(value in (')',']','}'))

        def canonical(name):
            if not name:
                return None
            for _ in range(8):
                first, sep, tail = name.partition('.')
                if first not in aliases:
                    break
                name = aliases[first]+(sep+tail if sep else '')
            if name.split('.',1)[0] in declared and name.split('.',1)[0] not in aliases:
                return 'local.'+name
            if name == '_rotation':
                name=anchor+'._rotation'
            elif name == 'this' or name.startswith('this.'):
                name=anchor+name[4:]
            elif instance is not None and (name == '_parent' or name.startswith('_parent.')):
                name='unit'+name[7:]
            elif name == 'area' or name.startswith('area.') or name == 'man' or name.startswith('man.'):
                # Unqualified names inside a child clip do not prove sibling lookup.
                name=('unit.' if instance is None else anchor+'.')+name
            reduced=[]
            for part in name.split('.'):
                if part=='_parent' and len(reduced)>1 and reduced[-1]!='_parent': reduced.pop()
                else: reduced.append(part)
            return '.'.join(reduced)

        body_results, area_writes = [], 0
        for i, token in enumerate(ts):
            if i and ts[i-1][0] in ('.', ':'):
                continue
            lhs, pos = shared.chain(ts, i)
            if lhs is None:
                continue
            if i and ts[i-1][0] in shared.INCREMENTS:
                if canonical(lhs)=='unit.area._rotation': area_writes+=1
                if '.' not in lhs: aliases.pop(lhs,None)
                continue
            if pos < len(ts) and ts[pos][0] == ':':
                _, pos = shared.chain(ts, pos+1)
            if pos >= len(ts) or ts[pos][0] not in shared.WRITES:
                continue
            operator = ts[pos][0]
            rhs, end = shared.chain(ts, pos+1)
            complete = end == len(ts) or ts[end][0] in (';', '}')
            left, right = canonical(lhs), canonical(rhs)
            if '.' not in lhs and lhs != '_rotation':
                if operator == '=' and rhs and complete:
                    aliases[lhs] = right
                else:
                    aliases.pop(lhs, None)
            if left != 'unit.area._rotation':
                continue
            area_writes += 1
            stop = end
            while stop < len(ts) and ts[stop][0] not in (';', '}'):
                stop += 1
            tail = ts[stop-1][2] if stop else token[2]
            exact = operator == '=' and right == 'unit.man._rotation' and complete
            if exact or (right and 'man' in right.split('.')) or uncertain:
                body_results.append(dict(event=event, expression=body[token[1]:tail],
                                   offset=offset+token[1], exact=exact and not uncertain,
                                   reason=None if exact and not uncertain else 'dynamic_or_guarded_rotation_copy'))
        if area_writes > 1:
            for item in body_results:
                item.update(exact=False,reason='multiple_area_rotation_writes')
        event_writes[event]+=area_writes
        result.extend(body_results)
    for item in result:
        if event_writes[item['event']]>1:
            item.update(exact=False,reason='multiple_area_rotation_writes')
    return result


def scripts(element):
    for action in children(element, 'Actionscript'):
        for script in children(action, 'script'):
            yield ''.join(script.itertext()), script.sourceline or 1


def instances(element, parent_matrix=None, group_path=()):
    """Groups share the runtime parent; compose their authored transforms."""
    if element is None:
        return
    parent_matrix = parent_matrix or IDENTITY
    for number, item in enumerate(element):
        kind = local(item)
        if kind == 'DOMSymbolInstance':
            m, issues = matrix(item)
            yield item, multiply(parent_matrix, m), issues, list(group_path)
        elif kind == 'DOMGroup':
            m, issues = matrix(item)
            for result in instances(direct(item, 'members'), multiply(parent_matrix, m), group_path+(number,)):
                yield result[0], result[1], issues+result[2], result[3]


def label_ranges(labels, length):
    by_index = defaultdict(list)
    for label in labels:
        by_index[label['index']].append(label['name'])
    keys = sorted(by_index)
    return [dict(interval=[index, keys[i+1] if i+1 < len(keys) else length],
                 names=sorted(set(by_index[index]))) for i, index in enumerate(keys)]


def labels_for(interval, labels):
    return [dict(interval=overlap, names=label['names']) for label in labels
            if (overlap := intersection(interval, label['interval']))]


def throw_scope(interval, labels):
    pieces = labels_for(interval, labels)
    return bool(pieces) and sum(p['interval'][1]-p['interval'][0] for p in pieces) == interval[1]-interval[0] and all(
        p['names'] and all(name.startswith('被投') for name in p['names']) for p in pieces)


def audit_timeline(timeline, path, symbol, container):
    placements, copies, labels, problems, dynamic = [], [], [], [], {k: [] for k in ('writes','consumers','dynamic','loads')}
    length = 0
    layers = children(direct(timeline, 'layers'), 'DOMLayer')
    for layer_no, layer in enumerate(layers):
        frames = children(direct(layer, 'frames'), 'DOMFrame')
        previous_end = -1
        for frame in frames:
            try:
                index, duration = int(frame.get('index','0')), int(frame.get('duration','1'))
                if index < 0 or duration < 1:
                    raise ValueError('invalid frame interval')
            except ValueError as error:
                problems.append(dict(kind='invalid_frame', layer=layer_no, line=frame.sourceline, error=str(error)))
                continue
            interval = [index,index+duration]
            length = max(length, interval[1])
            if index < previous_end:
                problems.append(dict(kind='overlapping_keyframes', layer=layer_no, interval=interval))
            if previous_end >= 0 and index > previous_end:
                problems.append(dict(kind='unrepresented_frame_gap', layer=layer_no, interval=[previous_end,index]))
            previous_end = interval[1]
            if frame.get('name'):
                labels.append(dict(index=index, name=frame.get('name'), type=frame.get('labelType','name')))
            context = dict(symbol=symbol,timeline=timeline.get('name',''),layer=layer_no,
                           layerName=layer.get('name',''),interval=interval)
            for text,line in scripts(frame):
                for key, values in inspect_script(text,path,line,context).items():
                    dynamic[key].extend(values)
                for copy in sync_expressions(text, None):
                    copies.append(dict(copy,interval=interval,line=line,instance=None,layer=layer_no))
            for item,m,issues,group in instances(direct(frame,'elements')):
                name=item.get('name','')
                det=determinant(m)
                record=dict(name=name,library=item.get('libraryItemName',''),layer=layer_no,
                            layerName=layer.get('name',''),interval=interval,matrix=m,determinant=det,
                            line=item.sourceline,groupPath=group,
                            symbolType=item.get('symbolType','movie clip'),
                            tween=frame.get('tweenType') not in (None,'none'),problems=issues)
                if record['symbolType'] not in ('movie clip','movieclip'):
                    record['problems']=record['problems']+['non_movieclip_named_instance']
                if layer.get('layerType') in ('guide','folder'):
                    record['problems']=record['problems']+['non_rendering_layer']
                if name in ('area','man'):
                    placements.append(record)
                for text,line in scripts(item):
                    c=dict(context,instance=name,groupPath=group)
                    for key, values in inspect_script(text,path,line,c).items():
                        dynamic[key].extend(values)
                    for copy in sync_expressions(text,name):
                        copies.append(dict(copy,interval=interval,line=line,instance=name,layer=layer_no))
    if not placements and not copies and not problems:
        return None, dynamic
    for placement in placements:
        if placement['determinant'] is None or abs(placement['determinant'])<1e-12:
            problems.append(dict(kind='invalid_or_degenerate_named_geometry',layer=placement['layer'],
                                 interval=placement['interval'],instance=placement['name']))
    ranges = label_ranges(labels,length)
    areas=[p for p in placements if p['name']=='area']
    men=[p for p in placements if p['name']=='man']
    findings=[]
    for copy in copies:
        area_candidates=[p for p in areas if intersection(p['interval'],copy['interval']) and (
            copy['instance']!='area' or p['layer']==copy['layer'])]
        for area in area_candidates:
            valid=intersection(copy['interval'],area['interval'])
            peers=[m for m in men if intersection(valid,m['interval'])]
            cuts=sorted({valid[0],valid[1]}|{x for m in peers for x in intersection(valid,m['interval'])}|
                        {x for label in ranges for x in label['interval'] if valid[0]<x<valid[1]})
            for begin,end in zip(cuts,cuts[1:]):
                piece=[begin,end]
                active=[m for m in peers if intersection(piece,m['interval'])]
                ambiguous=sum(bool(intersection(piece,p['interval'])) for p in areas)>1 or len(active)>1
                for man in active or [None]:
                    reasons=[]
                    if not copy['exact']: reasons.append(copy['reason'])
                    if copy['event']!='enterFrame': reasons.append('event_persistence_or_callback_requires_native')
                    if ambiguous: reasons.append('ambiguous_same_name_instances')
                    relevant_layers={area['layer']}|({man['layer']} if man else set())
                    if any((p.get('layer') is None or p.get('layer') in relevant_layers) and
                           ('interval' not in p or intersection(piece,p['interval'])) for p in problems):
                        reasons.append('timeline_structure_uncertain')
                    if man is None: reasons.append('man_absent_in_sync_interval')
                    for placement in (area,man):
                        if placement is None: continue
                        reasons.extend(placement['problems'])
                        if placement['tween']: reasons.append('tween_interval')
                        if placement['determinant'] is None or abs(placement['determinant'])<1e-12:
                            reasons.append('degenerate_or_invalid_matrix')
                    reflected=man is not None and man['determinant'] is not None and man['determinant']<0
                    # A supported static overlap is evidence of a risk, never proof of FP20 behavior.
                    category='D' if reasons else 'A' if reflected else 'C' if throw_scope(piece,ranges) else 'B'
                    item=dict(category=category,path=path,container=container,symbol=symbol,
                              timeline=timeline.get('name',''),interval=piece,labels=labels_for(piece,ranges),
                              event=copy['event'],script=copy['expression'],scriptLine=copy['line'],
                              area=area,man=man,reasons=sorted(set(reasons)),
                              evidence='source_scoped_assignment',nativeConfirmed=False,
                              interpretation={'A':'static_reflection_sync_overlap','B':'sync_without_static_reflection',
                                              'C':'preserve_authored_throw_sync','D':'review_uncertain_scope'}[category])
                    item['fingerprint']=fingerprint({k:item[k] for k in ('category','path','symbol','timeline','interval','event','script')} | {
                        'areaLayer':area['layer'],'manLayer':man['layer'] if man else None,
                        'manMatrix':man['matrix'] if man else None})
                    findings.append(item)
        if not area_candidates:
            problems.append(dict(kind='rotation_copy_without_area_instance',interval=copy['interval'],line=copy['line']))
    return dict(path=path,container=container,symbol=symbol,timeline=timeline.get('name',''),
                frames=length,labels=ranges,placements=placements,syncs=copies,findings=findings,
                problems=problems),dynamic


def parse_xml(data,path,container):
    """Parse every XML input, including symbols with no search keywords."""
    parser=etree.XMLParser(resolve_entities=False,load_dtd=False,no_network=True,remove_comments=True,huge_tree=False)
    root=etree.fromstring(data,parser)
    if root.getroottree().docinfo.doctype:
        raise ValueError('DTD is outside the supported XFL/XML contract')
    kind=local(root)
    result=dict(kind=kind,record=None,publish=None,units=[],dynamic={k:[] for k in ('writes','consumers','dynamic','loads')})
    if kind=='flash_profiles':
        names=root.xpath('.//*[local-name()="flashFileName"]/text()')
        if names:
            result['publish']=dict(path=path,container=container,flash_filename=names[0])
        return result
    if kind not in ('DOMDocument','DOMSymbolItem','DOMTimeline'):
        return result
    record=dict(path=path,container=container,kind=kind,name=root.get('name','_document'),
                sha256=hashlib.sha256(data).hexdigest(),linkage=dict(
                    identifier=root.get('linkageIdentifier'),import_for_rs=root.get('linkageImportForRS')=='true',
                    export_for_rs=root.get('linkageExportForRS')=='true',
                    export_for_as=root.get('linkageExportForAS')=='true',url=root.get('linkageURL')),
                references=sorted({e.get('libraryItemName') for e in root.iter()
                                   if local(e)=='DOMSymbolInstance' and e.get('libraryItemName')}),
                mediaReferences=sorted({e.get('libraryItemName') for e in root.iter()
                                   if local(e)!='DOMSymbolInstance' and e.get('libraryItemName')}),
                includes=sorted({e.get('href') for e in root.iter() if local(e)=='Include' and e.get('href')}))
    result['record']=record
    holders=direct(root,'timelines') if kind=='DOMDocument' else direct(root,'timeline')
    timelines=[root] if kind=='DOMTimeline' else children(holders,'DOMTimeline')
    for timeline in timelines:
        unit,dynamic=audit_timeline(timeline,path,record['name'],container)
        if unit: result['units'].append(unit)
        for key,values in dynamic.items(): result['dynamic'][key].extend(values)
    return result


def source_index(records):
    """Use exact DOMDocument Includes to disambiguate same-name stored copies."""
    by_name=defaultdict(list);by_path={r['path']:r for r in records};documents=defaultdict(list)
    for row in records:
        if row['kind']=='DOMDocument': documents[row['container']].append(row)
    included=defaultdict(set);gaps=[];authoritative=set()
    for container,docs in documents.items():
        if len(docs)!=1:
            gaps.append(dict(container=container,reason='ambiguous_document_identity'))
            continue
        authoritative.add(container)
        for href in docs[0]['includes']:
            normalized=href.replace('\\','/')
            prefix=container+'::' if container.lower().endswith('.fla') else container+'/'
            candidates={prefix+posixpath.normpath('LIBRARY/'+variant) for variant in (normalized,unquote(normalized))}
            hits=[by_path[path] for path in sorted(candidates) if path in by_path]
            if len(hits)!=1:
                gaps.append(dict(path=docs[0]['path'],include=href,reason='unresolved_or_ambiguous_document_include',
                                 targets=[r['path'] for r in hits]))
            else: included[container].add(hits[0]['path'])
    for row in records:
        if row['kind']=='DOMSymbolItem':
            row['documentIncluded']=(row['path'] in included[row['container']]) if row['container'] in authoritative else None
            by_name[(row['container'],row['name'])].append(row)
    return by_name,gaps


def resolve_references(records):
    """Container-qualified names, not global file basenames, define source identities."""
    by_name,gaps=source_index(records)
    for row in records:
        for name in row['references']:
            targets=by_name.get((row['container'],name),[])
            declared=[r for r in targets if r.get('documentIncluded') is True]
            if declared: targets=declared
            if not targets:
                gaps.append(dict(path=row['path'],container=row['container'],reference=name,reason='unresolved_library_reference'))
            elif len(targets)>1:
                gaps.append(dict(path=row['path'],reference=name,reason='duplicate_symbol_identity',
                                 targets=[t['path'] for t in targets]))
    return gaps
