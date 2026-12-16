#!/usr/bin/env python3
"""Audit current main-reachable asset death counters and optionally bridge exact pairs.

Uses the existing #438 Adobe ZIP reader/editor. No SWF is created or modified.
The old author inventory supplies locator candidates only: every reached author,
its current publish profile, imports, symbol graph and mutation bytes are read anew.
"""
from __future__ import annotations
import argparse
import collections
import hashlib
import html
import json
from pathlib import Path
import posixpath
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools/legacy-mouse-retirement'))
from asset_inventory import local_zip_members, parse, NS, Q
from fla_zip import patch_members

ATTR = re.compile(r'([A-Za-z0-9_]+)="([^"]*)"')
HEAD = re.compile(r'<DOMSymbolItem\b[^>]*>')
REF = re.compile(r'<DOMSymbolInstance\b[^>]*\blibraryItemName="([^"]+)"')
COUNTER_NAME = r'僵尸型敌人(?:场上实际人数|总个数)'
COUNTER = re.compile(COUNTER_NAME + r'(?:[\"\']\s*\])?\s*(?:--|-=|=\s*[^;\n]*-)'
                     + r'|--\s*[^;\r\n]*?' + COUNTER_NAME + r'(?:[\"\']\s*\])?')
PAIR = re.compile(r'(?P<owner>_root\.gameworld\[(?P<unit>(?:_parent|this)(?:\._parent)*)\.产生源\])\.'
                  r'(?P<first>僵尸型敌人场上实际人数|僵尸型敌人总个数)\s*--\s*;(?P<gap>\s*)'
                  r'(?P=owner)\.(?P<second>僵尸型敌人场上实际人数|僵尸型敌人总个数)\s*--\s*;')
PREFIX_PAIR = re.compile(r'--\s*(?P<owner>_root\.gameworld\[(?P<unit>(?:_parent|this)(?:\._parent)*)\["产生源"\]\])'
                         r'\["(?P<first>僵尸型敌人场上实际人数|僵尸型敌人总个数)"\]\s*;\s*'
                         r'--\s*(?P=owner)\["(?P<second>僵尸型敌人场上实际人数|僵尸型敌人总个数)"\]\s*;')
LITERALS = re.compile(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//[^\r\n]*|/\*[\s\S]*?\*/')
BRIDGE = '_root.敌人函数.释放波次计数('

def digest(raw): return hashlib.sha256(raw).hexdigest()
def attrs(tag): return {k:html.unescape(v) for k,v in ATTR.findall(tag)}
def mask(source):
    def hide(match):
        value = match.group()
        # A literal property key is code. Keep it visible to the audit while
        # ordinary strings and comments (including pasted old snippets) vanish.
        if value[:1] in ('"', "'"):
            if source[:match.start()].rstrip().endswith('[') and source[match.end():].lstrip().startswith(']'):
                return value
        return re.sub(r'[^\r\n]', ' ', value)
    return LITERALS.sub(hide, source)

def counter_pairs(source):
    code = mask(source)
    return sorted((m for pattern in (PAIR, PREFIX_PAIR) for m in pattern.finditer(code)
                   if m['first'] != m['second']), key=lambda m:m.start())

def bridge_pairs(source):
    pairs = counter_pairs(source)
    for match in reversed(pairs):
        source = source[:match.start()] + BRIDGE + match['unit'] + ');' + source[match.end():]
    return source, len(pairs)
def tracked():
    raw = subprocess.check_output(['git','-C',str(ROOT),'ls-tree','-r','--name-only','-z','HEAD'])
    return [p.decode() for p in raw.split(b'\0') if p]

def read_source(path):
    local = ROOT / path
    return local.read_bytes() if local.is_file() else subprocess.check_output(['git','-C',str(ROOT),'show','HEAD:'+path])

def project_members(project, paths):
    if project.endswith('.fla'):
        raw = read_source(project)
        members, archive = local_zip_members(raw)
        return {n:v for n,v in members.items() if n.endswith('.xml')}, raw, archive
    prefix = project + '/'
    return {p[len(prefix):]:read_source(p) for p in paths if p.startswith(prefix) and p.endswith('.xml')}, None, None

def output_for(project, members):
    raw = members.get('PublishSettings.xml')
    if raw is None: return None
    doc = parse(raw)
    name = next((n.text for n in doc.iter() if n.tag.endswith('flashFileName')), None)
    if not name or ':' in name: return None
    return posixpath.normpath(posixpath.join(posixpath.dirname(project), name.replace('\\','/')))

def graph_and_counter_rows(project, members, main_reachable):
    symbols, reverse, roots, rows, failures = {}, collections.defaultdict(set), {}, [], []
    for member,raw in members.items():
        if not (member == 'DOMDocument.xml' or member.startswith('LIBRARY/')): continue
        try: text=raw.decode('utf-8-sig')
        except UnicodeDecodeError as error:
            failures.append({'member':member,'error':str(error)});continue
        head=HEAD.search(text)
        if head:
            info=attrs(head.group());name=info.get('name','')
            symbols[name]={'member':member,'attributes':info}
            if info.get('linkageExportForAS') == 'true' or info.get('linkageExportForRS') == 'true':
                roots[name]=info.get('linkageIdentifier') or name
        else: name='<document>'
        if member=='DOMDocument.xml': roots[name]='<document placement>'
        for child in REF.findall(text): reverse[html.unescape(child)].add(name)
        if not COUNTER.search(text) and BRIDGE not in text: continue
        try: doc=parse(raw)
        except Exception as error:
            failures.append({'member':member,'error':str(error),'counter_candidate':True});continue
        for script_index,script in enumerate(doc.iter(Q+'script')):
            source=script.text or ''
            code=mask(source)
            writes=list(COUNTER.finditer(code));bridges=source.count(BRIDGE)
            if not writes and not bridges:continue
            pairs=counter_pairs(source)
            frame=next((a for a in script.iterancestors() if a.tag==Q+'DOMFrame'),None)
            layer=next((a for a in script.iterancestors() if a.tag==Q+'DOMLayer'),None)
            rows.append({'project':project,'member':member,'symbol':name,'script_index':script_index,
                         'frame_index':int(frame.get('index','0')) if frame is not None else None,
                         'layer':layer.get('name','') if layer is not None else None,
                         'counter_writes':len(writes),'exact_pairs':len(pairs),'bridge_calls':bridges,
                         'script_sha256':digest(source.encode()),'unpaired_writes':len(writes)-2*len(pairs),
                         'death_path':{'deInitialized': '_deInitialized' in code,
                                       'StaticDeinitializer': 'StaticDeinitializer' in code,
                                       'already_xp': '已加经验值' in code,
                                       'add2map': 'add2map' in code,
                                       'removeMovieClip': 'removeMovieClip' in code}})
    for row in rows:
        seen=set();queue=collections.deque([(row['symbol'],[row['symbol']])]);consumers={};shortest=None
        while queue:
            node,chain=queue.popleft()
            if node in seen:continue
            seen.add(node)
            if node in roots:
                consumers[roots[node]]=node
                if shortest is None:shortest=list(reversed(chain))
            queue.extend((parent,chain+[parent]) for parent in sorted(reverse[node]-seen))
        row.update(main_reachable=main_reachable,export_consumers=sorted(consumers),consumer_chain=shortest,
                   decision='bridge' if main_reachable and consumers else 'retain_unreachable',
                   reason='Current main RSL author and exported/timeline symbol ancestry' if main_reachable and consumers else
                          'No current main RSL author path' if not main_reachable else 'No exported or document-placement ancestor')
    return rows, failures

def patch_xml(raw, allowed_scripts):
    before=parse(raw);expected=0
    for index,script in enumerate(before.iter(Q+'script')):
        if index not in allowed_scripts:continue
        expected+=len(counter_pairs(script.text or ''))
    # Exact matching only; non-target XML bytes and every other script are retained.
    text=raw.decode('utf-8-sig');new_parts=[];at=0;script_index=0;changed=0
    for block in re.finditer(r'(<script(?:\s[^>]*)?>)([\s\S]*?)(</script>)',text):
        body=block[2]
        if script_index in allowed_scripts:
            body,count=bridge_pairs(body)
            changed+=count
        new_parts.extend((text[at:block.start()],block[1],body,block[3]));at=block.end();script_index+=1
    new_parts.append(text[at:]);candidate=''.join(new_parts).encode('utf-8')
    if raw.startswith(b'\xef\xbb\xbf'):candidate=b'\xef\xbb\xbf'+candidate
    if changed!=expected:raise ValueError('Exact XML/script rewrite count mismatch')
    after=parse(candidate)
    old_scripts=list(before.iter(Q+'script'));new_scripts=list(after.iter(Q+'script'))
    if len(old_scripts)!=len(new_scripts):raise ValueError('Script set changed')
    for index,(old,new) in enumerate(zip(old_scripts,new_scripts)):
        if index in allowed_scripts:
            expected_text,_=bridge_pairs(old.text or '')
            if new.text!=expected_text:raise ValueError('Unexpected script delta')
        elif old.text!=new.text:raise ValueError('Unrelated script changed')
        old.text='';new.text=''
    from lxml import etree as E
    if E.tostring(before)!=E.tostring(after):raise ValueError('Non-script XML structure changed')
    return candidate,changed

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output',type=Path,required=True)
    ap.add_argument('--apply',action='store_true')
    ap.add_argument('--check',action='store_true',help='fail if reachable raw counter writes remain')
    ap.add_argument('--require-complete',action='store_true',help='also fail on an unresolved production author')
    args=ap.parse_args()
    paths=tracked();path_set=set(paths)
    old=json.loads((ROOT/'tools/legacy-mouse-retirement/inventories/projects.json').read_text())
    locators={p['project']:p for p in old['projects']}
    excluded_binary_examples={p['project'] for p in old['unreadable_fla'] if p.get('scope')=='nonproduction'}
    # Do not let an old publish alias hide a newly renamed current author.
    # Unchanged Git blobs have the same profile bytes; changed/new/working-tree
    # FLA profiles are read before resolving any RSL edge.
    changed_flas=set()
    for revisions in ((old['baseline'],'HEAD'),('HEAD',)):
        changed=subprocess.check_output(['git','diff','--name-only','-z',*revisions,'--','*.fla'],cwd=ROOT)
        changed_flas.update(p.decode() for p in changed.split(b'\0') if p)
    authors={p[:-len('/DOMDocument.xml')] for p in paths if p.endswith('/DOMDocument.xml')}
    authors.update(p for p in paths if p.endswith('.fla'))
    outputs=collections.defaultdict(list);locator_outputs={}
    for project in sorted(authors):
        if project.endswith('.fla') and project[:-4] in authors:continue
        if project.endswith('.fla'):
            if project in excluded_binary_examples and project not in changed_flas:
                continue
            if project in changed_flas or project not in locators:
                current_members,_,_=project_members(project,paths)
                out=output_for(project,current_members)
            else:
                name=(locators[project].get('publish_filenames') or {}).get('flashFileName') or Path(project).stem+'.swf'
                out=None if ':' in name else posixpath.normpath(posixpath.join(posixpath.dirname(project),name.replace('\\','/')))
        else:
            profile=project+'/PublishSettings.xml'
            out=output_for(project,{'PublishSettings.xml':read_source(profile)}) if profile in path_set else None
        if out:outputs[out].append(project);locator_outputs[project]=out
    visited=set();queue=collections.deque(['CRAZYFLASHER7MercenaryEmpire']);edges=[];rows=[];summaries=[];mutations=[];gaps=[]
    # Recheck every current raw-counter XFL, even one outside the loaded graph.
    extras=set()
    for p in paths:
        if p.startswith('flashswf/') and '/LIBRARY/' in p and p.endswith('.xml'):
            raw=read_source(p)
            if any(word.encode() in raw for word in ['僵尸型敌人场上实际人数','僵尸型敌人总个数',BRIDGE]):extras.add(p.split('/LIBRARY/')[0])
    while queue or extras:
        main_reachable=bool(queue)
        project=queue.popleft() if queue else sorted(extras)[0]
        extras.discard(project)
        if project in visited:continue
        visited.add(project)
        try:members,raw_archive,archive=project_members(project,paths)
        except Exception as error:
            gaps.append({'project':project,'error':str(error)});continue
        current_output=output_for(project,members)
        if current_output != locator_outputs.get(project):
            gaps.append({'project':project,'reason':'Current profile does not confirm the locator output',
                         'locator_output':locator_outputs.get(project),'current_output':current_output})
            if args.apply:raise ValueError('Unconfirmed current publish profile: '+project)
        summary={'project':project,'format':'FLA' if raw_archive is not None else 'XFL','main_reachable':main_reachable,
                 'output':current_output,'archive':archive,'source_sha256':digest(raw_archive) if raw_archive is not None else None}
        for member,raw in sorted(members.items()):
            if b'linkageImportForRS="true"' not in raw:continue
            for match in HEAD.finditer(raw.decode('utf-8-sig')):
                info=attrs(match.group())
                if info.get('linkageImportForRS')!='true':continue
                url=info.get('linkageURL','').replace('\\','/')
                if not url.startswith('flashswf/arts/'):continue
                found=outputs.get(url,[])
                edge={'consumer_project':project,'member':member,'swf':url,'source_projects':found,'linkage':info.get('linkageIdentifier')}
                edges.append(edge)
                if main_reachable:
                    queue.extend(found)
                    if not found:gaps.append({'swf':url,'reason':'No author locator for current main-reachable RSL import'})
        current_rows,failures=graph_and_counter_rows(project,members,main_reachable)
        rows.extend(current_rows);summary['parse_failures']=failures
        eligible=[r for r in current_rows if r['decision']=='bridge' and r['counter_writes']]
        bad=[r for r in eligible if r['unpaired_writes']]
        if bad:summary['unhandled_scripts']=bad
        if args.apply and eligible:
            if bad:raise ValueError('Unreviewed counter operation in '+project)
            grouped=collections.defaultdict(set)
            for r in eligible:grouped[r['member']].add(r['script_index'])
            updates={};details=[]
            for member,indexes in sorted(grouped.items()):
                candidate,count=patch_xml(members[member],indexes);updates[member]=candidate
                details.append({'member':member,'pairs':count,'before_sha256':digest(members[member]),'after_sha256':digest(candidate)})
            if raw_archive is not None:
                candidate,preservation=patch_members(raw_archive,updates)
                target=ROOT/project
                if target.exists() and target.read_bytes()!=raw_archive:raise ValueError('Concurrent author change: '+project)
                target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(candidate)
                mutations.append({'path':project,'project':project,'format':'FLA','before_sha256':digest(raw_archive),
                                  'after_sha256':digest(candidate),'members':details,'preservation':preservation,'output':current_output})
            else:
                for member,candidate in updates.items():
                    target=ROOT/project/member
                    if target.exists() and target.read_bytes()!=members[member]:raise ValueError('Concurrent author change: '+str(target))
                    target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(candidate)
                    detail=next(d for d in details if d['member']==member)
                    mutations.append({'path':project+'/'+member,'project':project,'format':'XFL','output':current_output,**detail})
        summaries.append(summary)
        if project.endswith('.fla') or current_rows:print(json.dumps({'project':project,'main':main_reachable,'counter_scripts':len(current_rows),'eligible_scripts':len(eligible)},ensure_ascii=False),flush=True)
    result={'schema':'cfn-451-452.counter-assets.v1','baseline':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
            'current_author_locator_count':len(authors),'old_locator_note':'#438 inventory used only to locate historical FLA publish aliases; reached profiles and sources read fresh',
            'alias_baseline':old['baseline'],'changed_fla_profiles_read_fresh':sorted(changed_flas),
            'unchanged_nonproduction_binary_examples':sorted(excluded_binary_examples-changed_flas),
            'source_evidence_only':True,'native_compiled':False,'native_executed':False,
            'check_scope':'Located editable authors only; unresolved SWF authors require separate bytecode review and source restoration',
            'complete_author_coverage':not gaps,
            'authors':summaries,'rsl_edges':edges,'rows':rows,'mutations':mutations,'gaps':gaps}
    result['counts']={'main_reachable_authors':sum(p['main_reachable'] for p in summaries),
                      'main_reachable_fla':sum(p['main_reachable'] and p['format']=='FLA' for p in summaries),
                      'counter_scripts':len(rows),'reachable_raw_writes':sum(r['counter_writes'] for r in rows if r['decision']=='bridge'),
                      'unpaired_reachable_writes':sum(r['unpaired_writes'] for r in rows if r['decision']=='bridge'),
                      'mutated_files':len(mutations),'mutated_projects':len({m['project'] for m in mutations})}
    args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(result['counts'],ensure_ascii=False))
    if args.check and result['counts']['reachable_raw_writes']:return 1
    if args.require_complete and gaps:return 2
    return 0

if __name__=='__main__':raise SystemExit(main())
