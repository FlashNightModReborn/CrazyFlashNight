#!/usr/bin/env python3
"""Whole tracked-tree hurtbox audit. Read only; reports never certify native behavior.

Exit 0: supported static scan complete, no A candidates; 1: static A candidates;
2: incomplete/unknown coverage or unclosed identity; 3: invocation/fatal failure.
No CI or production files are changed. JSON data is deterministic for fixed inputs.
"""
import argparse
from collections import Counter, defaultdict
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import zipfile
from lxml import etree

import camera_write_scan as shared
import hurtbox_source as source
from hurtbox_swf import scan_swf
from hurtbox_closure import scan_runtime, build_closure

VERSION='1.0.0'
ASSET_SUFFIXES={'.xml','.xfl','.fla','.swf'}
LIMITATIONS=[
    'All tracked XML/XFL/FLA/SWF paths are enumerated; missing, LFS and unreadable bytes are explicit gaps.',
    'A means a static reflection/sync overlap, not a confirmed native defect. B/C/D are review/preserve classes.',
    'XFL indices are zero-based half-open intervals; native frame numbers must be converted explicitly.',
    'Source and SWF identities are bound separately; shared export names do not prove behavioral equivalence.',
    'Only supported straight-line sibling rotation assignment is proved; arbitrary dynamic paths remain review.',
    'Declared load closure is static; successful native loading and player build identity are not inferred.',
    'Non-ZIP legacy FLA needs native source inspection; its published SWF is audited independently if available.',
]


def write_json(path,value):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)+'\n',encoding='utf-8')


def write_jsonl(path,rows):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('w',encoding='utf-8',newline='\n') as f:
        for row in rows:
            f.write(json.dumps(row,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False)+'\n')


def tracked(repo,ref):
    commit=subprocess.check_output(['git','rev-parse','--verify',ref+'^{commit}'],cwd=repo,text=True).strip()
    tree=subprocess.check_output(['git','rev-parse',commit+'^{tree}'],cwd=repo,text=True).strip()
    raw=subprocess.check_output(['git','ls-tree','-rz',commit],cwd=repo)
    rows=[]
    for record in raw.split(b'\0'):
        if not record: continue
        header,path=record.split(b'\t',1)
        mode,kind,sha=header.decode().split()
        rows.append(dict(path=path.decode('utf-8'),gitBlob=sha,gitMode=mode,kind=kind))
    return commit,tree,sorted(rows,key=lambda r:r['path'])


def container_for(path,documents):
    parent=PurePosixPath(path).parent
    for directory in (parent,)+tuple(parent.parents):
        key=directory.as_posix()
        if key in documents: return key
    # A loose symbol still has a qualified, explicit identity; not silently dropped.
    for directory in (parent,)+tuple(parent.parents):
        if directory.name=='LIBRARY': return directory.parent.as_posix()
    return parent.as_posix()


def input_bytes(repo,row):
    path=(repo/row['path']).resolve()
    if not path.is_relative_to(repo): raise ValueError('input escapes repository')
    if row['gitMode']=='120000': raise ValueError('symlink input is outside the scan contract')
    data=shared.bounded_read(path)
    row.update(bytes=len(data),sha256=hashlib.sha256(data).hexdigest(),readStatus='READ')
    git_blob=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
    row['rawGitBlobMatches']=git_blob==row['gitBlob']
    if data.startswith(b'version https://git-lfs.github.com/spec/v1'):
        raise ValueError('Git LFS pointer; real bytes unavailable')
    return data


def open_fla(data):
    try:
        return zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        if not data.startswith(b'PK'):
            raise ValueError('legacy_non_zip_fla')
        return shared.archive_opener()(data)


def _aggregate_candidates(units):
    candidates=[]
    for unit in units:
        if not unit['syncs'] and not unit['problems']: continue
        categories=sorted({f['category'] for f in unit['findings']})
        primary=next((x for x in ('A','D','B','C') if x in categories),'D')
        candidates.append(dict(path=unit['path'],container=unit['container'],symbol=unit['symbol'],
            timeline=unit['timeline'],category=primary,categories=categories,
            findingFingerprints=sorted({f['fingerprint'] for f in unit['findings']}),
            intervals=[dict(category=f['category'],interval=f['interval'],labels=f['labels']) for f in unit['findings']],
            nativeConfirmed=False))
    return candidates


def load_swf_cache(path,commit):
    path=Path(path)
    meta=json.loads(path.with_name(path.stem+'-meta.json').read_text(encoding='utf-8'))
    if meta['inputCommit']!=commit or meta['outputSha256']!=hashlib.sha256(path.read_bytes()).hexdigest():
        raise ValueError('SWF cache input/output identity mismatch')
    for name in ('hurtbox_swf.py','swfscan.py'):
        if meta['toolHashes'][name]!=hashlib.sha256((Path(__file__).parent/name).read_bytes()).hexdigest():
            raise ValueError('SWF cache tool identity mismatch: '+name)
    rows=[json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line]
    if len({r['path'] for r in rows})!=len(rows): raise ValueError('SWF cache contains duplicate paths')
    return {r['path']:r for r in rows}


def run(repo,out,ref='HEAD',paths=None,swf=True,swf_cache=None):
    repo=repo.resolve();out=shared.external_output(repo,out);out.mkdir(parents=True,exist_ok=True)
    start_head=shared.git_head(repo)
    tool_names=('hurtbox_audit.py','hurtbox_source.py','hurtbox_swf.py','hurtbox_closure.py','camera_write_scan.py','swfscan.py')
    tools_identity=[dict(path=name,sha256=hashlib.sha256((Path(__file__).parent/name).read_bytes()).hexdigest()) for name in tool_names]
    commit,tree,all_rows=tracked(repo,ref)
    cached=load_swf_cache(swf_cache,commit) if swf_cache else None
    all_paths={r['path'] for r in all_rows}
    scope='full' if paths is None else 'targeted'
    prefixes=[p.replace('\\','/').rstrip('/') for p in (paths or [])]
    for p in prefixes:
        if p.startswith('/') or '..' in PurePosixPath(p).parts:
            raise ValueError('--paths must be repository-relative paths')
    selected=[r for r in all_rows if Path(r['path']).suffix.lower() in ASSET_SUFFIXES and (
        paths is None or any(r['path']==p or r['path'].startswith(p+'/') for p in prefixes))]
    if not selected: raise ValueError('no tracked assets selected')
    documents={PurePosixPath(r['path']).parent.as_posix() for r in all_rows if r['path'].endswith('/DOMDocument.xml')}
    stats=Counter();inventory=[];members=[];records=[];publish=[];units=[];swfs=[];gaps=[]
    dynamic={k:[] for k in ('writes','consumers','dynamic','loads')}

    def inspect_xml(data,path,container,inventory_row):
        parsed=source.parse_xml(data,path,container)
        inventory_row.update(parseStatus='PARSED',xmlRoot=parsed['kind'])
        stats['xml_parsed']+=1
        stats['xml_root_'+parsed['kind']]+=1
        if parsed['record']: records.append(parsed['record'])
        if parsed['publish']: publish.append(parsed['publish'])
        units.extend(parsed['units'])
        for unit in parsed['units']:
            for problem in unit['problems']:
                if problem['kind'] in ('invalid_frame','overlapping_keyframes','unrepresented_frame_gap'):
                    gaps.append(dict(path=path,reason='source_timeline_structure_uncertain',
                                     timeline=unit['timeline'],detail=problem))
        for key,values in parsed['dynamic'].items(): dynamic[key].extend(values)

    for number,base_row in enumerate(selected,1):
        row=dict(base_row);path=row['path'];ext=Path(path).suffix.lower();row['kind']=ext[1:]
        stats[ext[1:]+'_enumerated']+=1;inventory.append(row)
        try:
            data=input_bytes(repo,row);stats[ext[1:]+'_read']+=1;stats['bytes_read']+=len(data)
            if not row['rawGitBlobMatches']:
                gaps.append(dict(path=path,reason='working_tree_bytes_differ_from_frozen_blob'))
            if ext=='.xml':
                if not data.strip() and PurePosixPath(path).name=='MobileSettings.xml':
                    row.update(parseStatus='EXCLUDED',exclusionReason='empty_optional_mobile_settings')
                    stats['empty_optional_mobile_settings']+=1
                else:
                    inspect_xml(data,path,container_for(path,documents),row)
            elif ext=='.xfl':
                row['parseStatus']='XFL_MARKER'
                if (PurePosixPath(path).parent/'DOMDocument.xml').as_posix() not in all_paths:
                    gaps.append(dict(path=path,reason='xfl_marker_without_tracked_DOMDocument'))
            elif ext=='.fla':
                archive=open_fla(data);row['parseStatus']='ZIP_PARSED';stats['zip_fla']+=1
                with archive:
                    seen=set();entries=archive.infolist();row['archiveEntries']=len(entries)
                    for member in entries:
                        name=member.filename
                        if not name.lower().endswith('.xml'): continue
                        member_path=path+'::'+name
                        mrow=dict(path=member_path,container=path,bytes=member.file_size,crc32=member.CRC)
                        members.append(mrow);stats['zip_xml_enumerated']+=1
                        try:
                            if name in seen: raise ValueError('duplicate ZIP XML member')
                            seen.add(name)
                            if member.file_size>shared.SIZE_LIMIT: raise ValueError('XML member exceeds bounded read limit')
                            if PurePosixPath(name).is_absolute() or '..' in PurePosixPath(name).parts:
                                raise ValueError('unsafe ZIP member path')
                            member_data=archive.read(member)
                            mrow['sha256']=hashlib.sha256(member_data).hexdigest();stats['zip_xml_read']+=1
                            if not member_data.strip() and PurePosixPath(name).name=='MobileSettings.xml':
                                mrow.update(parseStatus='EXCLUDED',exclusionReason='empty_optional_mobile_settings')
                                stats['empty_optional_mobile_settings']+=1
                            else:
                                inspect_xml(member_data,member_path,path,mrow)
                        except (OSError,ValueError,RuntimeError,zipfile.BadZipFile,etree.XMLSyntaxError) as error:
                            mrow.update(parseStatus='UNRESOLVED',error=str(error))
                            gaps.append(dict(path=member_path,reason='archive_xml_unparsed',error=str(error)))
            elif ext=='.swf':
                if swf:
                    if cached is not None:
                        result=cached.get(path)
                        if result is None or result.get('sha256')!=row['sha256']:
                            raise ValueError('SWF cache missing path or source byte identity mismatch')
                    else:
                        result=scan_swf(repo/path,source_path=path)
                    swfs.append(result)
                    row['parseStatus']=result['status'];stats['swf_parsed']+=not bool(result.get('errors'))
                    for error in result.get('errors',[]): gaps.append(dict(path=path,reason='swf_parse_error',detail=error))
                    for unknown in result.get('unknowns',[]):
                        gaps.append(dict(path=path,reason='swf_semantic_unknown',detail=unknown))
                    if result.get('status')=='INCONCLUSIVE' and not result.get('errors') and not result.get('unknowns'):
                        gaps.append(dict(path=path,reason='swf_bounded_semantics_inconclusive',
                                         statistics=result.get('statistics',{}),unboundReview=len(result.get('unboundReview',[]))))
                else:
                    row['parseStatus']='NOT_REQUESTED';gaps.append(dict(path=path,reason='swf_scan_disabled'))
        except (OSError,ValueError,RuntimeError,zipfile.BadZipFile,etree.XMLSyntaxError) as error:
            row.update(parseStatus='UNRESOLVED',error=str(error))
            row.setdefault('readStatus','UNREADABLE')
            gaps.append(dict(path=path,reason=str(error) if str(error)=='legacy_non_zip_fla' else 'input_unparsed',error=str(error)))
        if number%5000==0:
            print(json.dumps(dict(progress=number,total=len(selected),gaps=len(gaps)),ensure_ascii=False),file=sys.stderr,flush=True)
    refs=source.resolve_references(records)
    gaps.extend(refs)
    runtime_paths=[r['path'] for r in all_rows if paths is None or any(r['path']==p or r['path'].startswith(p+'/') for p in prefixes)]
    runtime=scan_runtime(repo,runtime_paths)
    baseline_rows={r['path']:r for r in all_rows}
    for file in runtime['files']:
        base=baseline_rows[file['path']]
        checked=dict(base)
        file.update(gitBlob=base['gitBlob'],gitMode=base['gitMode'])
        try:
            input_bytes(repo,checked)
            file['rawGitBlobMatches']=checked['rawGitBlobMatches']
            if file['sha256']!=checked['sha256']:
                gaps.append(dict(path=file['path'],reason='runtime_changed_during_scan'))
            if not checked['rawGitBlobMatches']:
                gaps.append(dict(path=file['path'],reason='runtime_bytes_differ_from_frozen_blob',
                                 frozenGitBlob=base['gitBlob'],observedSha256=checked['sha256']))
        except (OSError,ValueError,RuntimeError) as error:
            gaps.append(dict(path=file['path'],reason='runtime_identity_unverified',error=str(error)))
    for key in dynamic: runtime[key].extend(dynamic[key])
    gaps.extend(dict(reason='runtime_source_unread',**failure) for failure in runtime['failures'])
    closure=build_closure(records,swfs,publish_records=publish)
    gaps.extend(dict(reason='closure_unclosed',detail=x) for x in closure['coverageGaps'])
    if shared.git_head(repo)!=start_head:
        gaps.append(dict(path='HEAD',reason='HEAD_changed_during_scan'))
    for identity in tools_identity:
        if hashlib.sha256((Path(__file__).parent/identity['path']).read_bytes()).hexdigest()!=identity['sha256']:
            gaps.append(dict(path=identity['path'],reason='tool_changed_during_scan'))
    candidates=_aggregate_candidates(units)
    findings=[f for unit in units for f in unit['findings']]
    swf_findings=[dict(path=s['path'],**f) if 'path' not in f else f for s in swfs for f in s.get('findings',[])]
    outputs={
        'inventory.jsonl':inventory,'archive-members.jsonl':members,'source-records.jsonl':records,
        'source-units.jsonl':units,'swf-reports.jsonl':swfs,
        'source-candidates.json':candidates,'source-findings.json':findings,'swf-findings.json':swf_findings,
        'coverage-gaps.json':gaps,'dynamic-review.json':runtime,'declared-closure.json':closure,
    }
    for name,value in outputs.items():
        (write_jsonl if name.endswith('.jsonl') else write_json)(out/name,value)
    counts=Counter(c['category'] for c in candidates)
    static_count=counts['A']+sum(f.get('category')=='A' for f in swf_findings)
    status='INCONCLUSIVE' if gaps else 'STATIC_CANDIDATES' if static_count else 'SUPPORTED_SCOPE_CLEAR'
    summary=dict(schema='cfn514.hurtbox-audit.v1',toolVersion=VERSION,inputCommit=commit,inputTree=tree,
        worktreeHead=start_head,scope=scope,paths=prefixes,trackedTreeEntries=len(all_rows),assetEntries=len(selected),
        statistics=dict(sorted(stats.items())),sourceSymbols=len(records),sourceUnits=len(units),
        candidateCounts=dict(sorted(counts.items())),sourceFindingIntervals=len(findings),swfFindingIntervals=len(swf_findings),
        coverageGaps=len(gaps),gapReasonCounts=dict(sorted(Counter(g['reason'] for g in gaps).items())),
        status=status,nativeStatus='NOT_RUN',productionAssetsModifiedByAudit=False,limitations=LIMITATIONS,
        toolInputs=tools_identity,outputs={name:dict(sha256=hashlib.sha256((out/name).read_bytes()).hexdigest(),
                                                 bytes=(out/name).stat().st_size) for name in sorted(outputs)})
    write_json(out/'report.json',summary)
    return summary


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--ref',default='HEAD',help='frozen commit/ref used to enumerate the tracked tree')
    parser.add_argument('--paths',nargs='+',help='fast, explicitly targeted scope; not a full coverage claim')
    parser.add_argument('--skip-swf',action='store_true',help='record every SWF as unexamined; never clean')
    parser.add_argument('--swf-cache',type=Path,help='reuse only a complete hash-bound scan with matching tool/input identity')
    args=parser.parse_args()
    try:
        report=run(args.repo,args.out,args.ref,args.paths,not args.skip_swf,args.swf_cache)
    except (OSError,ValueError,subprocess.SubprocessError) as error:
        print(json.dumps(dict(status='ERROR',error=str(error)),ensure_ascii=False),file=sys.stderr)
        return 3
    print(json.dumps({k:report[k] for k in ('inputCommit','scope','assetEntries','candidateCounts','coverageGaps','status')},ensure_ascii=False))
    return 2 if report['status']=='INCONCLUSIVE' else 1 if report['status']=='STATIC_CANDIDATES' else 0


if __name__=='__main__': sys.exit(main())
