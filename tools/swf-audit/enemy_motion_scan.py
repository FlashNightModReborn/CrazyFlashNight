#!/usr/bin/env python3
"""CFN-521 bounded motion inventory, with explicit source and AVM1 coverage.

Uses the existing camera lexer, hurtbox source identities/ZIP reader and SWF
primitives. This is an audit index, not an AS2 evaluator or native certificate.
All reports live outside the repository. Exit 2 means coverage is inconclusive.
"""
import argparse
import ast
from collections import Counter, defaultdict, deque
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import struct
import subprocess
import sys
import zipfile

from lxml import etree

import camera_write_scan as lex
import hurtbox_audit as inputs
import hurtbox_source as xfl
import hurtbox_closure as closure
import hurtbox_swf as avm
import hurtbox_supplement as supplement
from swfscan import Bits, avm1_unpacked

VERSION = '1.0.0'
SOURCE_EXTS = supplement.SOURCE_SUFFIXES | {'.xml', '.xfl', '.fla', '.swf', '.zip', '.swc'}
GENERATOR_EXTS = {'.py', '.js', '.jsfl', '.ts', '.mjs', '.cjs', '.ps1', '.sh', '.bat', '.cmd', '.tpl', '.template', '.html'}
COORDS = {'_x', '_y', 'Z', 'Z轴坐标', '起始Y'}
GROUND_PROPS = {'Z', 'Z轴坐标'}
MOTION_METHODS = {'攻击移动', '攻击时移动', '移动', '移动XY', 'move2D', 'move3D', 'moveWithVelocity',
                  'followAxes', 'followSlash', 'counterBlink', 'tryCommitAxes', 'tryCommitGround',
                  'followEnemyAxes', 'beginEnemyAction',
                  'endEnemyAction', '瞬移', '击退', '击飞', '垂直跳跃', '平移'}
SAFE_METHODS = {'followAxes', 'followSlash', 'counterBlink', 'tryCommitAxes', 'tryCommitGround',
                'followEnemyAxes', 'beginEnemyAction', 'endEnemyAction'}
UNIT_HINT = re.compile(r'敌人|佣兵|战宠|宠物|(^|[-_])npc($|[-_])', re.I)
MOTION_HINT = re.compile(r'\b(?:_x|_y|Z|Z轴坐标|起始Y)\b|攻击(?:时)?移动|GroundTargetMotion|瞬移|击退|move2D|swapDepths|setProperty')
MOTION_CALL_HINT = re.compile(r'移动|冲刺|瞬移|击退|Move|^move|Jump|^jump')
LIMITATIONS = [
    'All tracked paths are classified; selected real bytes and archive XML members are hashed. Unsupported inputs are not counted clean.',
    'Source tokenization, sequential aliases and XFL placement closure are bounded. Dynamic dispatch, eval/with and cross-function aliases stay REVIEW.',
    'A declared unit linkage/placement/config reference is not evidence that a player executed that action.',
    'SWF reuses the existing straight-line AVM1 assignment recognizer. Calls, branches, functions, buttons and dynamic paths remain explicit gaps.',
    'Source/SWF names and export identity do not prove semantic parity; native CS6/FP20 and actual loaded build remain NOT_RUN.',
    'The increment gate blocks new/changed supported high-risk writes, not every possible hostile or dynamically generated program.',
]


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def norm(text):
    return ' '.join(t[0] for t in lex.tokens(text))


def canonical(name, aliases):
    visited = set()
    for _ in range(8):
        first, sep, rest = name.partition('.')
        if first not in aliases or first in visited:
            break
        visited.add(first)
        name = aliases[first] + (sep + rest if sep else '')
    if name.startswith('this._parent'):
        name = name[5:]
    return name


def statements(text, context=None):
    """Comment-aware lexical writes/calls; aliases are local to each event block."""
    context = context or {}
    output = []
    for event, body, event_offset in xfl.event_bodies(text):
        ts = lex.tokens(body)
        aliases = {}
        body_has_motion = bool(MOTION_HINT.search(body))
        for i, item in enumerate(ts):
            token, start, stop = item
            if i and ts[i - 1][0] in ('.', ':'):
                continue
            name, pos = lex.chain(ts, i)
            if not name:
                continue
            if pos < len(ts) and ts[pos][0] == ':':
                _, pos = lex.chain(ts, pos + 1)
            op = ts[pos][0] if pos < len(ts) else ''
            previous = ts[i - 1][0] if i else ''
            target = canonical(name, aliases)
            owner, _, prop = target.rpartition('.')
            if not owner and prop in COORDS:
                owner = 'this'
            method = prop or target
            relevant_call = method in MOTION_METHODS or method in ('swapDepths','setProperty','eval','with') or MOTION_CALL_HINT.search(method)
            interesting = ((op in lex.WRITES or previous in lex.INCREMENTS) and prop in COORDS) or (op=='(' and relevant_call) or (op=='[' and body_has_motion)
            if interesting:
                end = pos; depth = 0
                while end < len(ts):
                    t = ts[end][0]
                    if depth == 0 and t in (';', ')', ']', '}'): break
                    depth += (t in ('(', '[', '{')) - (t in (')', ']', '}'))
                    end += 1
                expr_stop = ts[end][2] if end < len(ts) else (ts[-1][2] if ts else stop)
                record = dict(event=event, offset=start + event_offset,
                              line=context.get('line', 1) + text.count('\n', 0, start + event_offset),
                              expression=body[start:expr_stop].strip(),
                              canonical=target, owner=owner, property=prop)
            if (op in lex.WRITES or previous in lex.INCREMENTS) and prop in COORDS:
                rhs = body[ts[pos][2]:expr_stop].strip() if pos < len(ts) else ''
                output.append(dict(record, kind='coordinate_write', operator=op or previous, rhs=rhs[:1000]))
            if op == '(':
                if method in MOTION_METHODS or method == 'swapDepths' or MOTION_CALL_HINT.search(method):
                    output.append(dict(record, kind='depth_compatibility_call' if method == 'swapDepths' else 'motion_call', method=method))
                elif method in ('setProperty',):
                    args, _ = lex.call_arguments(ts, pos + 1)
                    if len(args) >= 3:
                        a, b = args[0]; recv, cursor = lex.chain(ts, a)
                        a1, b1 = args[1]
                        property_token = ts[a1][0] if b1 == a1 + 1 else ''
                        member = lex.property_name(lex.literal(property_token) or property_token)
                        if recv and cursor == b and member in COORDS:
                            output.append(dict(record, kind='coordinate_write', canonical=canonical(recv, aliases)+'.'+member,
                                               owner=canonical(recv, aliases), property=member, operator='setProperty',
                                               rhs=body[ts[args[2][0]][1]:ts[args[2][1]-1][2]]))
                elif method in ('eval', 'with'):
                    output.append(dict(record, kind='dynamic_review', reason='computed_scope'))
            if op == '[' and body_has_motion:
                output.append(dict(record, kind='dynamic_review', reason='computed_member'))
            if op == '=' and '.' not in name and name not in COORDS:
                rhs, rhs_end = lex.chain(ts, pos + 1)
                if rhs and (rhs_end == len(ts) or ts[rhs_end][0] in (';', ',', ')', '}')):
                    resolved = canonical(rhs, aliases)
                    if len(resolved) <= 4096 and resolved.split('.')[0] != name:
                        aliases[name] = resolved
                    else:
                        aliases.pop(name, None)
                else:
                    aliases.pop(name, None)
    # Multiline compound blocks can share one action script; all evidence is local.
    absolute = bool(re.search(r'\b(?:Math\s*\.\s*abs|获得X距离)\s*\(', norm(text)))
    attacking = any(r.get('method') in ('攻击移动','攻击时移动') for r in output)
    target_z = any(r['kind'] == 'coordinate_write' and r['property'] in GROUND_PROPS and
                   re.search(r'\.\s*(?:Z|Z轴坐标|_y)\b', r.get('rhs', '')) for r in output)
    ground_owners = {r['owner'] for r in output if r['kind'] == 'coordinate_write' and r['property'] in GROUND_PROPS}
    for row in output:
        row['absoluteAttackFollow'] = absolute and attacking and target_z
        row['groundReceiver'] = row['owner'] in ground_owners
    return output


def script_role(path, generator=False):
    p = path.lower()
    if generator:
        return 'generator_or_tool_literal'
    stem = PurePosixPath(p).stem
    if ('/test' in p or '/tests/' in p or '/__test' in p or '/fixtures/' in p or
            re.search(r'(?:test(?:s|case)?|fixture(?:test)?)$', stem)):
        return 'test_or_fixture'
    if p.startswith('scripts/'):
        return 'production_as2'
    if '/library/' in p or '::' in p:
        return 'asset_timeline'
    return 'source_or_reference'


def xml_record(data, path, container):
    """Same namespace/identity conventions as hurtbox_source; no geometry rewrite."""
    root = etree.fromstring(data, etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True, remove_comments=True))
    if root.getroottree().docinfo.doctype:
        raise ValueError('DTD outside supported XML contract')
    kind = xfl.local(root)
    result = dict(kind=kind, record=None, scripts=[], publish=None, literals=[])
    if kind == 'flash_profiles':
        names = root.xpath('.//*[local-name()="flashFileName"]/text()')
        if names:
            result['publish'] = dict(path=path, container=container, flash_filename=names[0])
    if kind not in ('DOMDocument', 'DOMSymbolItem', 'DOMTimeline'):
        if path.startswith('data/'):
            result['literals'] = sorted({str(e.text).strip() for e in root.iter() if not len(e) and e.text and len(e.text) < 300} |
                                        {xfl.local(e) for e in root.iter() if xfl.local(e)} |
                                        {value for e in root.iter() for value in e.attrib.values() if len(value) < 300})
        return result
    record = dict(path=path, container=container, kind=kind, name=root.get('name', '_document'),
                  sha256=hashlib.sha256(data).hexdigest(), linkage=dict(
                      identifier=root.get('linkageIdentifier'), import_for_rs=root.get('linkageImportForRS') == 'true',
                      export_for_rs=root.get('linkageExportForRS') == 'true', export_for_as=root.get('linkageExportForAS') == 'true',
                      url=root.get('linkageURL')),
                  references=sorted({e.get('libraryItemName') for e in root.iter() if xfl.local(e) == 'DOMSymbolInstance' and e.get('libraryItemName')}),
                  includes=sorted({e.get('href') for e in root.iter() if xfl.local(e) == 'Include' and e.get('href')}),
                  placements=[])
    timeline_labels = {}
    for timeline in root.iter():
        if xfl.local(timeline) != 'DOMTimeline':
            continue
        labels = sorted({(int(e.get('index', '0')), e.get('name')) for e in timeline.iter()
                         if xfl.local(e) == 'DOMFrame' and e.get('name')})
        timeline_labels[timeline] = labels

    def frame_context(element):
        ancestors = list(element.iterancestors())
        frame = next((a for a in ancestors if xfl.local(a) == 'DOMFrame'), None)
        timeline = next((a for a in ancestors if xfl.local(a) == 'DOMTimeline'), None)
        layer = next((a for a in ancestors if xfl.local(a) == 'DOMLayer'), None)
        instance = next((a for a in ancestors if xfl.local(a) in ('DOMSymbolInstance', 'DOMMovieClipInstance')), None)
        index = int(frame.get('index', '0')) if frame is not None else None
        labels = [name for start, name in timeline_labels.get(timeline, []) if index is not None and start <= index]
        return dict(frame=index, duration=int(frame.get('duration', '1')) if frame is not None else None,
                    label=labels[-1] if labels else None, timeline=timeline.get('name', '') if timeline is not None else None,
                    layer=layer.get('name', '') if layer is not None else None,
                    instance=instance.get('name', '') if instance is not None else None,
                    instanceLibrary=instance.get('libraryItemName') if instance is not None else None)

    for item in root.iter():
        local = xfl.local(item)
        if local == 'DOMSymbolInstance':
            c = frame_context(item)
            record['placements'].append(dict(library=item.get('libraryItemName'), name=item.get('name', ''),
                                               frame=c['frame'], duration=c['duration'], label=c['label']))
        elif local.lower() == 'script':
            body = ''.join(item.itertext())
            context = dict(path=path, container=container, symbol=record['name'], line=item.sourceline or 1,
                           linkage=record['linkage']['identifier'], **frame_context(item))
            result['scripts'].append((body, context))
    record['unitEvidence'] = []
    if UNIT_HINT.search(str(record['linkage']['identifier'] or '')) or record['name'].startswith('敌人-'):
        record['unitEvidence'].append('unit_name_or_linkage_hint')
    if any(re.search(r'初始化(?:敌人|人类|佣兵|非人类)模板', body) for body, _ in result['scripts']):
        record['unitEvidence'].append('unit_template_initializer')
    result['record'] = record
    return result


def unit_consumers(records, interest_paths=None):
    """Walk backwards only from motion consumers, preserving distinct parent paths."""
    by_name, gaps = xfl.source_index(records)
    selected = {}
    by_path = {r['path']:r for r in records}
    for key, candidates in by_name.items():
        included = [r for r in candidates if r.get('documentIncluded') is True]
        selected[key] = included or candidates
    reverse = defaultdict(list)
    for parent in records:
        if parent.get('documentIncluded') is False: continue
        unique = {}
        for placement in parent['placements']:
            key = (placement.get('library'), placement.get('name'))
            if key not in unique:
                unique[key] = dict(placement, authoredIntervals=[])
            unique[key]['authoredIntervals'].append({k:placement.get(k) for k in ('frame','duration','label')})
        for placement in unique.values():
            children = selected.get((parent['container'],placement.get('library')),[])
            if not children and parent.get('unitEvidence'):
                gaps.append(dict(path=parent['path'], reason='unit_reference_unresolved',reference=placement.get('library')))
            for child in children:
                reverse[child['path']].append((parent,placement))
    consumers = defaultdict(list)
    targets = sorted(interest_paths if interest_paths is not None else by_path)
    for target in targets:
        start = by_path.get(target)
        if start is None: continue
        pending = deque([(start,[],[start['name']],[target])]); seen=set(); bounded=False
        while pending:
            item,placements,symbols,paths = pending.popleft()
            key = (item['path'],tuple((p.get('name'),p.get('library')) for p in placements))
            if key in seen: continue
            seen.add(key)
            if len(seen)>2048 or len(consumers[target])>=96:
                bounded=True;break
            if len(placements)>12:
                bounded=True;continue
            if item.get('unitEvidence') and item.get('documentIncluded') is not False:
                consumers[target].append(dict(rootPath=item['path'],rootSymbol=item['name'],
                    rootLinkage=item['linkage'].get('identifier'),unitEvidence=item['unitEvidence'],
                    instancePath=[p.get('name') or '<anonymous>' for p in placements],symbolPath=symbols,
                    placements=placements,reachability='DECLARED_SOURCE_PLACEMENT; native invocation NOT_RUN'))
                continue
            for parent,placement in reverse[item['path']]:
                if parent['path'] in paths:
                    gaps.append(dict(path=target,reason='cyclic_symbol_reference',reference=parent['path']))
                    continue
                pending.append((parent,[placement]+placements,[parent['name']]+symbols,[parent['path']]+paths))
        if bounded:
            gaps.append(dict(path=target,reason='unit_placement_closure_bound',visited=len(seen),consumerLimit=96,depthLimit=12))
    return consumers,gaps


def owner_is_unit(owner, context, consumer):
    relative = owner.split('.') if owner else []
    if relative and relative[0] == 'this':
        relative = relative[1:]
    depth = len(consumer['instancePath']) + (1 if context.get('instance') is not None else 0)
    if all(part == '_parent' for part in relative):
        return len(relative) == depth
    return False


def classify(row, consumers):
    context = row['context']
    declared = consumers.get(row['path'], [])
    matches = [c for c in declared if owner_is_unit(row.get('owner'), context, c)]
    row['declaredConsumers'] = declared
    row['unitConsumers'] = matches
    kind = row['kind']
    role = row['sourceRole']
    row['risk'] = 'REVIEW'
    if kind == 'depth_compatibility_call':
        category = 'LEGAL_DEPTH_COMPATIBILITY_CALL'
    elif kind == 'motion_call' and row.get('method') in SAFE_METHODS:
        category = 'PROTECTED_ENTRY'
    elif kind == 'motion_call':
        category = 'DELEGATED_MOTION_REVIEW'
    elif kind == 'dynamic_review':
        category = 'UNRESOLVED_DYNAMIC'
    elif kind == 'coordinate_write':
        prop = row['property']
        rhs = row.get('rhs', '')
        own_y = norm(rhs).rstrip(' ;') in ('this . _y', '_y', norm(row.get('owner','this')+'._y'))
        if matches and row.get('absoluteAttackFollow'):
            category = 'UNSAFE_ABSOLUTE_TARGET_FOLLOW'
            row['risk'] = 'HIGH'
        elif matches and prop in GROUND_PROPS and own_y:
            category = 'GROUND_DISPLAY_SYNC_REVIEW'
        elif matches and prop in GROUND_PROPS and re.search(r'\.\s*(?:Z|Z轴坐标|_y)\b', rhs):
            category = 'DIRECT_TARGET_GROUND_SNAP'
            row['risk'] = 'HIGH'
        elif matches and prop in ('_x', '_y') and re.search(r'\.\s*_(?:x|y)\b', rhs) and re.search(
                r'攻击目标|(?:\b(?:target|enemy|victim|followTarget)\b)|敌方目标', rhs, re.I):
            # Placed load/initialize is also an attack entry. Limit escalation to
            # declared unit roots reading a target, never local ornament offsets.
            category = 'DIRECT_TARGET_DISPLAY_SNAP'
            row['risk'] = 'HIGH'
        elif matches and prop in ('Z', 'Z轴坐标', '_x', '_y'):
            category = 'DIRECT_UNIT_WRITE_REVIEW'
            if row['event'] not in ('load', 'initialize', 'construct'):
                row['risk'] = 'HIGH'
        elif row.get('groundReceiver') and role == 'production_as2':
            authority = '/spatial/move/' in row['path'] or '/scene/' in row['path']
            projectile = '/bullet/' in row['path'] and row.get('owner') in ('bullet', 'projectile', '子弹')
            category = ('SHARED_GROUND_AUTHORITY_REVIEW' if authority else
                        'PROJECTILE_COORDINATE_REVIEW' if projectile else 'AS2_GROUND_RECEIVER_REVIEW')
            if not authority and not projectile:
                row['risk'] = 'HIGH'
        else:
            category = 'LOCAL_OR_UNRESOLVED_COORDINATE'
    else:
        category = 'REVIEW'
    if role in ('generator_or_tool_literal', 'test_or_fixture'):
        row['risk'] = 'REVIEW'
    row['category'] = category
    row['evidence'] = 'SOURCE_BOUNDED_LEXICAL_AND_DECLARED_PLACEMENT'
    row['nativeConfirmed'] = False
    identity = dict(path=row['path'], kind=kind, canonical=row.get('canonical'),
                    context={k: context.get(k) for k in ('symbol', 'frame', 'timeline', 'layer', 'instance', 'generatorLiteral')},
                    event=row['event'], expression=norm(row['expression']))
    row['fingerprint'] = digest(identity)
    row['locationKey'] = digest({k: v for k, v in identity.items() if k != 'expression'})
    row['groupId'] = digest(dict(scriptSha256=row.get('scriptSha256'), kind=kind, event=row['event'],
                                canonical=row.get('canonical'), expression=norm(row['expression'])))
    p0 = row['path'].startswith('flashswf/arts/things5/LIBRARY/') and Path(row['path']).name in (
        'Symbol 2300.xml','Symbol 2332.xml','Symbol 1945.xml','兽王格挡反击.xml')
    row['priority'] = 'P0' if p0 and row.get('absoluteAttackFollow') else 'P1_PATTERN_REVIEW' if category=='UNSAFE_ABSOLUTE_TARGET_FOLLOW' else 'P2_POLICY_REVIEW'
    row['policyAudit'] = dict(
        strategy='authored_target_follow' if row.get('absoluteAttackFollow') else 'consumer_policy_requires_review',
        axisOrder='Z_THEN_FACING_X' if row.get('absoluteAttackFollow') else 'NOT_INFERRED',
        maximumRequest='TARGET_DISTANCE_EXPRESSION; no numeric bound established' if row.get('absoluteAttackFollow') else 'NOT_INFERRED',
        identity='delegated_to_GroundTargetMotion' if category=='PROTECTED_ENTRY' else 'NOT_ESTABLISHED_BY_STATIC_RULE',
        legalDomain='delegated_to_GroundTargetMotion' if category=='PROTECTED_ENTRY' else 'REVIEW_CALL_PATH',
        path='delegated_to_GroundTargetMotion' if category=='PROTECTED_ENTRY' else 'REVIEW_CALL_PATH',
        commit='shared_entry' if category=='PROTECTED_ENTRY' else 'direct_write_or_legacy_delegate',
        exitRecovery='NATIVE_ACTION_EXIT_NOT_RUN',
        ownerDomain='enemy_assets' if matches else 'shared_AS2' if role=='production_as2' else role,
        disposition='preserve_legacy_depth_hook_contract' if category=='LEGAL_DEPTH_COMPATIBILITY_CALL' else
                    'protected_entry_source_only' if category=='PROTECTED_ENTRY' else 'REVIEW; not a confirmed runtime defect')
    return row


def swf_motion(raw, path):
    """Visit existing SWF primitives; preserve all partial AVM1 evidence explicitly."""
    report = dict(path=path, sha256=hashlib.sha256(raw).hexdigest(), sizeBytes=len(raw),
                  status='INCONCLUSIVE', imports=[], exports=[], assignments=[], reviews=[], errors=[], statistics={})
    stats = Counter(); exports = defaultdict(list); edges = defaultdict(set); programs = {}
    try:
        signature, version, declared, data = avm1_unpacked(raw)
        report.update(signature=signature.decode('ascii'), version=version, declaredBytes=declared)
        bits = Bits(data); n = bits.u(5)
        for _ in range(4): bits.s(n)
        bits.align(); avm._need(data, bits.byte, 4)
        def analysis(block):
            key = hashlib.sha256(block).hexdigest()
            if key not in programs: programs[key] = avm.action_semantics(block)
            return programs[key]
        def add(a, sprite, frame, kind, **context):
            stats['actionBlocks'] += 1
            stats['completeActionBlocks' if a['status'] == 'complete' else 'partialActionBlocks'] += 1
            for w in a['assignments']:
                target = w.get('targetPath') or []
                if target and target[-1] in COORDS:
                    report['assignments'].append(dict(spriteId=sprite, frame=frame, kind=kind,
                        context=context, actionSha256=a['sha256'], assignment=w,
                        evidence='AVM1_STACK_ASSIGNMENT', completeProgram=a['status'] == 'complete', nativeConfirmed=False))
            if a['status'] != 'complete':
                reasons = Counter(u['reason'] for u in a['unknowns'])
                report['reviews'].append(dict(spriteId=sprite, frame=frame, kind=kind, context=context,
                    actionSha256=a['sha256'], unknownReasons=dict(sorted(reasons.items())),
                    reason='AVM1_PROGRAM_PARTIAL; absence_of_motion_not_proved'))
        def walk(start, end, sprite, count, nesting=0):
            if nesting > 64: raise ValueError('sprite nesting exceeds 64')
            frame = 0; state = {}
            stats['timelines'] += 1
            for code, pos, stop, offset in avm._tags(data, start, end):
                stats['tags'] += 1
                if code == 39:
                    sid, nframes = avm._u16(data, pos, stop), avm._u16(data, pos + 2, stop)
                    walk(pos + 4, stop, sid, nframes, nesting + 1)
                elif code == 1:
                    frame += 1
                elif code in (4, 26, 70):
                    p = avm._placement(data, pos, stop, code, version)
                    depth = p['depth']; entry = state.get(depth, {}).copy() if p['move'] else {}
                    entry.update(p); state[depth] = entry
                    if 'characterId' in p: edges[sprite].add(p['characterId'])
                    for action in p.get('clipActions', []):
                        add(action['analysis'], sprite, frame, 'ClipAction', instance=entry.get('name'),
                            characterId=entry.get('characterId'), depth=depth, events=action['events'], tagOffset=offset)
                elif code in (5, 28):
                    state.pop(avm._u16(data, pos + (2 if code == 5 else 0), stop), None)
                elif code in (12, 59):
                    add(analysis(data[pos + (2 if code == 59 else 0):stop]), sprite, frame,
                        'DoAction' if code == 12 else 'DoInitAction', tagOffset=offset)
                elif code in (56, 57, 71):
                    url = None
                    if code != 56:
                        url, pos = avm._string(data, pos, stop)
                        if code == 71: pos += 2
                    cnt = avm._u16(data, pos, stop); pos += 2
                    for _ in range(cnt):
                        cid = avm._u16(data, pos, stop); name, pos = avm._string(data, pos + 2, stop)
                        item = dict(name=name, characterId=cid)
                        if url is None: report['exports'].append(item); exports[cid].append(name)
                        else: report['imports'].append(dict(item, url=url))
                elif code in (7, 34, 94):
                    report['reviews'].append(dict(spriteId=sprite, frame=frame, tagOffset=offset,
                        reason='BUTTON_OR_PLACE4_UNSUPPORTED', tagCode=code))
                elif code in (72, 82) or (code == 69 and data[pos] & 8):
                    raise ValueError('AVM2 outside AVM1 audit')
            if frame != count:
                report['reviews'].append(dict(spriteId=sprite, reason='FRAME_COUNT_MISMATCH', declared=count, observed=frame))
        walk(bits.byte + 4, len(data), 0, avm._u16(data, bits.byte + 2))
        roots = defaultdict(set)
        for sid, names in exports.items():
            units = [n for n in names if UNIT_HINT.search(n)]
            if not units: continue
            pending = [sid]; seen = set()
            while pending:
                child = pending.pop()
                if child in seen: continue
                seen.add(child); roots[child].update(units); pending.extend(edges[child] - seen)
        for row in report['assignments']:
            row['declaredUnitRoots'] = sorted(roots[row['spriteId']])
        report['status'] = 'INCONCLUSIVE' if report['reviews'] else 'PARSED'
    except Exception as exc:
        report['status'] = 'ERROR'
        report['errors'].append(dict(kind=type(exc).__name__, message=str(exc)))
    report['statistics'] = dict(sorted(stats.items()))
    return report


def generator_literals(text, suffix):
    found = []
    if suffix == '.py':
        try:
            tree = ast.parse(text)
            for node in ast.walk(tree):
                if isinstance(node, ast.Constant) and isinstance(node.value, str) and MOTION_HINT.search(node.value):
                    found.append((node.lineno, node.value))
        except (SyntaxError, ValueError):
            pass
    else:
        for token, start, _ in lex.tokens(text):
            value = lex.literal(token)
            if value and MOTION_HINT.search(value): found.append((1 + text.count('\n', 0, start), value))
        for match in re.finditer(r'`([^`]+)`', text, re.S):
            if MOTION_HINT.search(match[1]): found.append((1 + text.count('\n', 0, match.start()), match[1]))
    return sorted(set(found))


def run(repo, out, ref='HEAD', working=False, paths=None, swf=True):
    repo = repo.resolve(); out = lex.external_output(repo, out); out.mkdir(parents=True, exist_ok=True)
    tool_names = ('enemy_motion_scan.py','camera_write_scan.py','hurtbox_audit.py','hurtbox_source.py',
                  'hurtbox_closure.py','hurtbox_swf.py','hurtbox_supplement.py','swfscan.py')
    def tool_identities():
        return [dict(path=name,sha256=hashlib.sha256((Path(__file__).parent/name).read_bytes()).hexdigest()) for name in tool_names]
    tool_inputs = tool_identities()
    commit, tree, tracked = inputs.tracked(repo, ref)
    rows = [dict(r) for r in tracked]
    if working:
        candidate_paths = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=repo).split(b'\0')
        known = {r['path'] for r in rows}
        rows += [dict(path=p, gitBlob=None, gitMode='100644', kind='blob') for p in
                 sorted({p.decode() for p in candidate_paths if p} - known)]
    documents = {PurePosixPath(r['path']).parent.as_posix() for r in rows if r['path'].endswith('/DOMDocument.xml')}
    inventory = []; gaps = []; records = []; findings = []; swfs = []; publish = []; members = []; configs = []
    stats = Counter(); blob_counts = Counter(r['gitBlob'] for r in rows if r['gitBlob'])
    token_cache = {}
    frozen_process = [None]
    missing_blobs = set()
    def frozen_bytes(sha):
        if sha in missing_blobs: raise FileNotFoundError('frozen blob unavailable locally: '+sha)
        if frozen_process[0] is None:
            frozen_process[0] = subprocess.Popen(['git','--no-lazy-fetch','cat-file','--batch'],cwd=repo,
                stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        process=frozen_process[0]
        process.stdin.write((sha+'\n').encode());process.stdin.flush()
        header=process.stdout.readline().decode().split()
        if len(header)!=3 or header[1]!='blob':
            missing_blobs.add(sha);raise FileNotFoundError('frozen blob unavailable locally: '+sha)
        size=int(header[2]);data=bytearray() if size<=lex.SIZE_LIMIT else None;remaining=size
        while remaining:
            chunk=process.stdout.read(min(remaining,1024*1024))
            if not chunk: raise ValueError('truncated frozen blob stream')
            remaining-=len(chunk)
            if data is not None:data.extend(chunk)
        if process.stdout.read(1)!=b'\n':raise ValueError('invalid frozen blob delimiter')
        if data is None:raise ValueError('frozen blob exceeds bounded read limit')
        return bytes(data)
    def add_script(body, context, generator=False):
        if not MOTION_HINT.search(body): return
        key = hashlib.sha256(body.encode()).hexdigest()
        if key not in token_cache: token_cache[key] = statements(body)
        for record in token_cache[key]:
            r = dict(record); r['line'] += context.get('line', 1) - 1
            r.update(path=context['path'], context=context, scriptSha256=key,
                     sourceRole=script_role(context['path'], generator))
            findings.append(r)
        stats['script_blocks_with_motion_hint'] += 1
    def inspect_xml(data, path, container):
        parsed = xml_record(data, path, container)
        stats['xml_parsed'] += 1
        if parsed['record']: records.append(parsed['record'])
        if parsed['publish']: publish.append(parsed['publish'])
        if parsed['literals']: configs.append(dict(path=path, values=parsed['literals']))
        for body, context in parsed['scripts']: add_script(body, context)
        return parsed['kind']
    def inspect_text(data, path, ext):
        try: text = data.decode('utf-8-sig')
        except UnicodeDecodeError:
            try: text = data.decode('gb18030')
            except UnicodeDecodeError: raise ValueError('unsupported text encoding')
        if ext in ('.as', '.inc'):
            add_script(text, dict(path=path, line=1, symbol=None, frame=None, instance=None))
        else:
            if ext == '.py':
                try: ast.parse(text)
                except (SyntaxError, ValueError) as exc:
                    gaps.append(dict(path=path, reason='PYTHON_GENERATOR_SYNTAX_UNPARSED', detail=str(exc)))
            for number, (line, body) in enumerate(generator_literals(text, ext)):
                if '${' in body:
                    gaps.append(dict(path=path,line=line,reason='DYNAMIC_TEMPLATE_EXPANSION_REQUIRES_REVIEW'))
                add_script(body, dict(path=path, line=line, symbol=None, frame=None, instance=None, generatorLiteral=number), True)
        return 'SOURCE_TOKENIZED'
    def inspect_swf(data, path):
        if not swf:
            gaps.append(dict(path=path, reason='SWF_SCAN_DISABLED')); return 'NOT_RUN'
        report = swf_motion(data, path); swfs.append(report)
        stats['swf_' + report['status'].lower()] += 1
        if report['status'] != 'PARSED':
            gaps.append(dict(path=path, reason='swf_' + report['status'].lower(), partialPrograms=len(report['reviews']), errors=report['errors']))
        return report['status']
    def inspect_archive(data, path, depth=0, budget=None):
        if depth > 3: raise ValueError('archive_depth_limit')
        if budget is None: budget = [supplement.MAX_UNPACKED, 200000]
        is_fla = path.lower().endswith('.fla')
        delimiter = '::' if is_fla else '/'
        with inputs.open_fla(data) as archive:
            seen = set(); stats['zip_fla' if is_fla else 'zip_other'] += 1
            names = [i.filename for i in archive.infolist()]
            docs = {str(PurePosixPath(path+delimiter+n).parent) for n in names if n.endswith('DOMDocument.xml')}
            for member in archive.infolist():
                if member.is_dir(): continue
                ext = Path(member.filename).suffix.lower()
                if ext not in SOURCE_EXTS: continue
                member_path = path + delimiter + member.filename
                mrow = dict(path=member_path, container=path, bytes=member.file_size, ownerStatus='ARCHIVE_DECLARATION_ONLY'); members.append(mrow)
                try:
                    if member.filename in seen: raise ValueError('duplicate ZIP member')
                    seen.add(member.filename); budget[0] -= member.file_size; budget[1] -= 1
                    if member.file_size > supplement.MAX_MEMBER or min(budget) < 0: raise ValueError('archive_unpacked_budget_limit')
                    if PurePosixPath(member.filename).is_absolute() or '..' in PurePosixPath(member.filename).parts: raise ValueError('unsafe ZIP member')
                    content = archive.read(member); mrow['sha256'] = hashlib.sha256(content).hexdigest()
                    if content[:3] in (b'FWS', b'CWS', b'ZWS') or ext == '.swf':
                        mrow['status'] = inspect_swf(content, member_path)
                    elif ext in ('.fla', '.zip', '.swc'):
                        inspect_archive(content, member_path, depth+1, budget); mrow['status'] = 'ARCHIVE_SCANNED'
                    elif ext == '.xml':
                        if not content.strip() and Path(member.filename).name == 'MobileSettings.xml': mrow['status'] = 'EMPTY_OPTIONAL_XML'
                        else: mrow['status'] = inspect_xml(content, member_path, path if is_fla else inputs.container_for(member_path, docs))
                        stats['zip_xml_read'] += 1
                    elif ext == '.xfl': mrow['status'] = 'XFL_MARKER'
                    else: mrow['status'] = inspect_text(content, member_path, ext)
                    stats['archive_members_read'] += 1
                except Exception as exc:
                    mrow['status'] = 'ERROR'; gaps.append(dict(path=member_path, reason=str(exc)))
    for index, base in enumerate(rows):
        row = dict(base); path = row['path']; ext = Path(path).suffix.lower(); inventory.append(row)
        selected = ext in SOURCE_EXTS and (not paths or any(path == p or path.startswith(p.rstrip('/') + '/') for p in paths))
        if not selected:
            row.update(status='EXCLUDED', reason='outside_explicit_paths' if paths and ext in SOURCE_EXTS else supplement.exclusion(path) or 'format_outside_motion_audit_scope')
            stats['excluded_paths'] += 1; continue
        stats['selected_paths'] += 1
        try:
            if row.get('gitMode') == '120000': raise ValueError('symlink input outside audit contract')
            sparse_blob = False
            try:
                data = lex.bounded_read(repo / path)
                actual = hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()
            except FileNotFoundError:
                if working or not row['gitBlob']: raise
                data = frozen_bytes(row['gitBlob'])
                actual = row['gitBlob']; sparse_blob = True
            row['workingGitBlob'] = actual
            if not working and row['gitBlob'] and actual != row['gitBlob']:
                data = frozen_bytes(row['gitBlob'])
                row['byteSource'] = 'FROZEN_BLOB_AFTER_WORKTREE_DRIFT'
            else:
                row['byteSource'] = 'FROZEN_LOCAL_BLOB_SPARSE_INPUT' if sparse_blob else 'WORKTREE' if working else 'WORKTREE_MATCHED_FROZEN_BLOB'
            row.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest(), status='READ')
            stats['read_paths'] += 1; stats['read_bytes'] += len(data)
            if data.startswith(b'version https://git-lfs.github.com/spec/v1'): raise ValueError('LFS pointer without asset bytes')
            if ext == '.xml':
                if not data.strip() and Path(path).name == 'MobileSettings.xml': row['parseStatus'] = 'EMPTY_OPTIONAL_XML'
                else: row['parseStatus'] = inspect_xml(data, path, inputs.container_for(path, documents))
            elif ext in ('.fla', '.zip', '.swc'):
                inspect_archive(data, path); row['parseStatus'] = 'ZIP_FLA' if ext == '.fla' else 'ARCHIVE_SCANNED'
            elif ext == '.swf' or data[:3] in (b'FWS', b'CWS', b'ZWS'):
                row['parseStatus'] = inspect_swf(data, path)
            elif ext == '.xfl':
                row['parseStatus'] = 'XFL_MARKER'
            else:
                row['parseStatus'] = inspect_text(data, path, ext)
        except Exception as exc:
            row['status'] = 'ERROR'; row['error'] = str(exc); gaps.append(dict(path=path, reason=str(exc)))
        if index % 5000 == 0:
            print(json.dumps(dict(progress=index, read=stats['read_paths'], findings=len(findings)), ensure_ascii=False), file=sys.stderr, flush=True)
    if frozen_process[0] is not None:
        frozen_process[0].stdin.close();frozen_process[0].stdout.close();frozen_process[0].wait(timeout=5)
    consumers, graph_gaps = unit_consumers(records, {r['path'] for r in findings}); gaps.extend(graph_gaps)
    for row in findings: classify(row, consumers)
    config_index = defaultdict(set)
    for c in configs:
        for value in c['values']: config_index[value].add(c['path'])
    for record in records:
        name = record['linkage'].get('identifier')
        record['configReferences'] = sorted(config_index.get(name, set())) if name else []
    graph = closure.build_closure(records, swfs, publish)
    gaps.extend(dict(reason='asset_closure', detail=g) for g in graph['coverageGaps'])
    if tool_inputs != tool_identities():
        gaps.append(dict(reason='AUDIT_TOOL_CHANGED_DURING_SCAN; rerun with stable tool inputs'))
    results = sorted(findings, key=lambda r: (r['path'], str(r['context'].get('frame')), r['offset'], r['kind']))
    summary = dict(schema='cfn521.enemy-motion-inventory.v1', toolVersion=VERSION, inputCommit=commit,
        inputTree=tree, workingCandidate=working, scope='targeted' if paths else 'full', statistics=dict(sorted(stats.items())),
        denominator=dict(trackedPaths=len(tracked), candidateAdditionalPaths=len(rows)-len(tracked), selectedPaths=stats['selected_paths'],
                         readPaths=stats['read_paths'], uniqueFrozenBlobs=len(blob_counts), duplicateBlobPathCount=sum(n-1 for n in blob_counts.values())),
        sourceCategories=dict(sorted(Counter(r['category'] for r in results).items())),
        sourceRoles=dict(sorted(Counter(r['sourceRole'] for r in results).items())),
        highRiskFindings=sum(r['risk']=='HIGH' for r in results), findingCount=len(results),
        deduplicatedFindingGroups=len({r['groupId'] for r in results}),
        highRiskGroups=len({r['groupId'] for r in results if r['risk']=='HIGH'}),
        rootUnitCount=sum(bool(r.get('unitEvidence')) for r in records), coverageGapCount=len(gaps),
        status='INCONCLUSIVE' if gaps else 'SUPPORTED_SCAN_COMPLETE', nativeStatus='NOT_RUN', limitations=LIMITATIONS)
    summary['toolInputs'] = tool_inputs
    inputs.write_jsonl(out/'inventory.jsonl', inventory); inputs.write_jsonl(out/'archive-members.jsonl', members)
    inputs.write_jsonl(out/'findings.jsonl', results); inputs.write_jsonl(out/'symbols.jsonl', records)
    inputs.write_jsonl(out/'swf.jsonl', swfs); inputs.write_jsonl(out/'gaps.jsonl', gaps)
    inputs.write_json(out/'closure.json', graph)
    inputs.write_jsonl(out/'consumers.jsonl', [dict(path=p, consumers=c) for p,c in sorted(consumers.items())])
    groups = defaultdict(list)
    for row in results: groups[row['groupId']].append(dict(path=row['path'], context=row['context'], fingerprint=row['fingerprint']))
    inputs.write_jsonl(out/'finding-groups.jsonl', [dict(groupId=k, occurrences=v) for k,v in sorted(groups.items())])
    p0_names = ('Symbol 2300.xml', 'Symbol 2332.xml', 'Symbol 1945.xml', '兽王格挡反击.xml')
    p0 = [r for r in results if r['path'].startswith('flashswf/arts/things5/LIBRARY/') and any(r['path'].endswith('/'+n) for n in p0_names)]
    inputs.write_json(out/'p0.json', p0)
    output_names = ('inventory.jsonl','archive-members.jsonl','findings.jsonl','symbols.jsonl',
                    'swf.jsonl','gaps.jsonl','closure.json','consumers.jsonl','finding-groups.jsonl','p0.json')
    summary['outputs'] = {name:dict(bytes=(out/name).stat().st_size,sha256=hashlib.sha256((out/name).read_bytes()).hexdigest()) for name in output_names}
    inputs.write_json(out/'summary.json', summary)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', required=True, type=Path); parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--ref', default='HEAD'); parser.add_argument('--working', action='store_true')
    parser.add_argument('--paths', nargs='*'); parser.add_argument('--no-swf', action='store_true')
    args = parser.parse_args()
    report = run(args.repo, args.out, args.ref, args.working, args.paths, not args.no_swf)
    print(json.dumps(report, ensure_ascii=False, sort_keys=True))
    return 2 if report['status'] == 'INCONCLUSIVE' else 0


if __name__ == '__main__':
    sys.exit(main())
