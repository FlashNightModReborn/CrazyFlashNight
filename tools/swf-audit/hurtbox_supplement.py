#!/usr/bin/env python3
"""Audit nonstandard containers and remaining source formats against a frozen tree.

Complements, never overwrites, a hash-bound primary hurtbox audit. Standard media,
documents and native binaries have explicit exclusions; other tracked bytes are
read from frozen Git blobs. Archives recurse with fixed budgets, without extraction.
"""
import argparse
from collections import Counter
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import subprocess
import struct
import zlib
import lzma
import sys
import tempfile
import zipfile
from lxml import etree

import hurtbox_audit as audit
import hurtbox_source as source
import hurtbox_closure as closure
from hurtbox_swf import scan_swf
from swfscan import avm1_container

SOURCE_SUFFIXES={'.mjs','.cjs','.jsx','.tsx','.mts','.cs','.java','.c','.cpp','.h','.hpp','.rs','.go','.pl',
                 '.bat','.cmd','.txt','.html','.css','.json','.jsonl','.toml','.yaml','.yml','.inc','.cfg','.in','.am','.mk',
                 '.as','.py','.js','.jsfl','.ts','.ps1','.sh','.template','.tpl'}
MEDIA_SUFFIXES={'.png','.jpg','.jpeg','.jfif','.webp','.avif','.gif','.ico','.icns','.svg','.svgz',
                '.wav','.wav 副本','.mp3','.m4a','.mp4','.webm','.flv','.ttf','.otf','.woff2','.glb','.blend'}
DOCUMENT_SUFFIXES={'.md','.log','.pdf','.docx','.xlsx','.csv','.tsv','.trx'}
NATIVE_SUFFIXES={'.exe','.dll','.wasm','.jar','.cabpart','.part001','.part002','.lnk','.obj','.pyc'}
MAX_CONTAINER=256*1024*1024
MAX_MEMBER=128*1024*1024
MAX_UNPACKED=512*1024*1024


def exclusion(path):
    suffix=Path(path).suffix.lower()
    if suffix in MEDIA_SUFFIXES: return 'media_geometry_not_flash_container_by_declared_format'
    if suffix in DOCUMENT_SUFFIXES: return 'document_or_execution_receipt_not_asset_source'
    if suffix in NATIVE_SUFFIXES: return 'native_or_third_party_runtime_embedded_payload_not_inspected'
    return None


def run(repo,primary,out):
    repo=repo.resolve();primary=primary.resolve();out=audit.shared.external_output(repo,out);out.mkdir(parents=True,exist_ok=True)
    if out==primary: raise ValueError('supplement output must not overwrite primary evidence')
    primary_bytes=(primary/'report.json').read_bytes()
    primary_sha=hashlib.sha256(primary_bytes).hexdigest()
    main=json.loads(primary_bytes)
    if main['scope']!='full': raise ValueError('supplement requires a full primary denominator')
    for name,identity in main['outputs'].items():
        if hashlib.sha256((primary/name).read_bytes()).hexdigest()!=identity['sha256']:
            raise ValueError('primary output identity changed: '+name)
    tools={name:hashlib.sha256((Path(__file__).parent/name).read_bytes()).hexdigest() for name in
           ('hurtbox_supplement.py','hurtbox_audit.py','hurtbox_source.py','hurtbox_swf.py','hurtbox_closure.py','swfscan.py','camera_write_scan.py')}
    for identity in main['toolInputs']:
        if tools[identity['path']]!=identity['sha256']: raise ValueError('primary tool identity mismatch: '+identity['path'])
    commit,tree,rows=audit.tracked(repo,main['inputCommit'])
    primary_paths={json.loads(line)['path'] for line in (primary/'inventory.jsonl').read_text(encoding='utf-8').splitlines()}
    primary_paths.update(f['path'] for f in json.loads((primary/'dynamic-review.json').read_text(encoding='utf-8'))['files'])
    inventory=[];members=[];records=[];units=[];swfs=[];containers=[];reviews=[];gaps=[];publish=[]
    dynamic={key:[] for key in ('writes','consumers','dynamic','loads')}
    process=subprocess.Popen(['git','cat-file','--batch'],cwd=repo,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
    def blob(row):
        process.stdin.write((row['gitBlob']+'\n').encode());process.stdin.flush()
        header=process.stdout.readline().decode().split()
        if len(header)!=3 or header[1]!='blob': raise ValueError('frozen blob unavailable')
        size=int(header[2]);data=bytearray() if size<=MAX_CONTAINER else None
        digest=hashlib.sha256();git=hashlib.sha1(b'blob '+str(size).encode()+b'\0');remaining=size
        while remaining:
            chunk=process.stdout.read(min(1024*1024,remaining))
            if not chunk: raise ValueError('truncated Git blob stream')
            digest.update(chunk);git.update(chunk);remaining-=len(chunk)
            if data is not None: data.extend(chunk)
        if process.stdout.read(1)!=b'\n': raise ValueError('invalid Git blob delimiter')
        row.update(bytes=size,sha256=digest.hexdigest(),rawGitBlobMatches=git.hexdigest()==row['gitBlob'],readOrigin='frozen_git_blob',readStatus='READ')
        if not row['rawGitBlobMatches']: raise ValueError('frozen Git blob identity mismatch')
        if data is None: raise ValueError('container_exceeds_256MiB_limit')
        return bytes(data)
    def swf_bytes(data,path):
        with tempfile.TemporaryDirectory(prefix='cfn514-swf-') as tmp:
            target=Path(tmp)/'input.swf';target.write_bytes(data)
            result=scan_swf(target,source_path=path)
        swfs.append(result)
        try:
            c=avm1_container(data)
            containers.append(dict(path=path,sha256=hashlib.sha256(data).hexdigest(),status='CONTAINER_PARSED',
                                   imports=c.get('imports',[]),exports=c.get('exports',[]),statistics=c.get('statistics',{})))
        except (ValueError,UnicodeError,IndexError,EOFError,OverflowError,struct.error,zlib.error,lzma.LZMAError) as error:
            gaps.append(dict(path=path,reason='container_structure_unparsed',error=str(error)))
        if result['status']!='PARSED': gaps.append(dict(path=path,reason='supplemental_swf_semantics_unresolved',status=result['status'],errors=result.get('errors',[]),unknowns=result.get('unknowns',[])))
    def xml_bytes(data,path,container):
        parsed=source.parse_xml(data,path,container)
        if parsed['record']: records.append(parsed['record'])
        if parsed['publish']: publish.append(parsed['publish'])
        units.extend(parsed['units'])
        for key,values in parsed['dynamic'].items(): dynamic[key].extend(values)
        if parsed['record']:
            gaps.append(dict(path=path,reason='archived_or_nonstandard_source_identity_needs_owner_binding'))
        return parsed['kind']
    def source_bytes(data,path):
        ext=Path(path).suffix.lower()
        text,encoding,inferred=closure._decode_source(data,ext.lstrip('.'))
        if ext in ('.as','.template','.tpl') or path.endswith('.as.txt'):
            parsed=closure.inspect_script(text,path,context={'sourceRole':'supplemental_or_archived_source'})
            for key,values in parsed.items(): dynamic[key].extend(values)
        for number,line in enumerate(text.splitlines(),1):
            if closure._generator_hint(line): reviews.append(dict(path=path,line=number,expression=line.strip()[:600],verdict='REVIEW',evidence='bounded_source_text',format=ext))
        return dict(status='SOURCE_REVIEWED',encoding=encoding,encodingInferred=inferred)
    def archive_bytes(data,path,depth=0,budget=None):
        if depth>2: raise ValueError('nested_archive_depth_limit')
        if budget is None: budget=[MAX_UNPACKED,200000]
        with audit.open_fla(data) as archive:
            seen=set()
            for info in archive.infolist():
                if info.is_dir(): continue
                budget[1]-=1
                if budget[1]<0: raise ValueError('archive_member_count_limit')
                name=info.filename.replace('\\','/');virtual=path+'::'+name
                row=dict(path=virtual,container=path,member=name,bytes=info.file_size,crc32=info.CRC);members.append(row)
                try:
                    if name in seen or name.startswith('/') or '..' in PurePosixPath(name).parts: raise ValueError('duplicate_or_unsafe_archive_member')
                    seen.add(name)
                    ext=Path(name).suffix.lower()
                    if exclusion(name): row.update(status='EXCLUDED',reason=exclusion(name));continue
                    budget[0]-=info.file_size
                    if info.file_size>MAX_MEMBER or budget[0]<0: raise ValueError('archive_unpacked_budget_limit')
                    content=archive.read(info);row['sha256']=hashlib.sha256(content).hexdigest()
                    if content.startswith(b'version https://git-lfs.github.com/spec/v1'): raise ValueError('LFS_pointer_without_member_bytes')
                    if content[:3] in (b'FWS',b'CWS',b'ZWS'):
                        row['status']='SWF_SCANNED';swf_bytes(content,virtual)
                    elif content.startswith(b'PK'):
                        row['status']='ARCHIVE_SCANNED';archive_bytes(content,virtual,depth+1,budget)
                    elif ext=='.xml' or content.lstrip().startswith((b'<?xml',b'<DOMDocument',b'<DOMSymbolItem',b'<DOMTimeline')):
                        if not content.strip() and Path(name).name=='MobileSettings.xml': row.update(status='EXCLUDED',reason='empty_optional_mobile_settings')
                        else: row.update(status='XML_PARSED',xmlRoot=xml_bytes(content,virtual,path))
                    elif ext in SOURCE_SUFFIXES: row.update(source_bytes(content,virtual))
                    else:
                        row.update(status='READ_UNSUPPORTED_MEMBER_SEMANTICS')
                        gaps.append(dict(path=virtual,reason='archive_member_semantics_outside_supported_formats'))
                except (OSError,ValueError,RuntimeError,zipfile.BadZipFile,etree.XMLSyntaxError) as error:
                    row.update(status='INCONCLUSIVE',error=str(error));gaps.append(dict(path=virtual,reason='archive_member_unresolved',error=str(error)))
    try:
        for original in rows:
            if original['path'] in primary_paths: continue
            row=dict(original);path=row['path'];inventory.append(row)
            reason=exclusion(path)
            if reason: row.update(status='EXCLUDED',reason=reason);continue
            try:
                if row['gitMode']=='120000': raise ValueError('symlink_outside_contract')
                data=blob(row);row['headerHex']=data[:8].hex();ext=Path(path).suffix.lower()
                if data.startswith(b'version https://git-lfs.github.com/spec/v1'): raise ValueError('LFS_pointer_without_bytes')
                if data[:3] in (b'FWS',b'CWS',b'ZWS'):
                    row['status']='SWF_SCANNED';swf_bytes(data,path)
                elif data.startswith(b'PK'):
                    row['status']='ARCHIVE_SCANNED';archive_bytes(data,path)
                elif data.lstrip().startswith((b'<?xml',b'<DOMDocument',b'<DOMSymbolItem',b'<DOMTimeline')):
                    row.update(status='XML_PARSED',xmlRoot=xml_bytes(data,path,str(PurePosixPath(path).parent)))
                elif ext in SOURCE_SUFFIXES:
                    row.update(source_bytes(data,path))
                else:
                    row['status']='READ_NON_FLASH_HEADER_UNSUPPORTED_SEMANTICS'
                    gaps.append(dict(path=path,reason='non_flash_payload_semantics_outside_supported_formats'))
            except (OSError,ValueError,UnicodeError,RuntimeError,zipfile.BadZipFile,etree.XMLSyntaxError) as error:
                row.update(status='INCONCLUSIVE',error=str(error));gaps.append(dict(path=path,reason='supplemental_input_unresolved',error=str(error)))
    finally:
        process.stdin.close();process.wait(timeout=30);process.stdout.close()
    for name,sha in tools.items():
        if hashlib.sha256((Path(__file__).parent/name).read_bytes()).hexdigest()!=sha: raise ValueError('tool changed during supplement: '+name)
    if hashlib.sha256((primary/'report.json').read_bytes()).hexdigest()!=primary_sha:
        raise ValueError('primary report changed during supplement')
    for name,identity in main['outputs'].items():
        if hashlib.sha256((primary/name).read_bytes()).hexdigest()!=identity['sha256']:
            raise ValueError('primary output changed during supplement: '+name)
    candidates=audit._aggregate_candidates(units)
    outputs={'extra-inventory.jsonl':inventory,'extra-archive-members.jsonl':members,'extra-source-records.jsonl':records,
             'extra-source-units.jsonl':units,'extra-swf-reports.jsonl':swfs,'extra-container-inventory.json':containers,
             'extra-candidates.json':candidates,'extra-generator-review.json':reviews,'extra-coverage-gaps.json':gaps,
             'extra-dynamic-review.json':dynamic,'extra-publish-records.json':publish}
    for name,value in outputs.items(): (audit.write_jsonl if name.endswith('.jsonl') else audit.write_json)(out/name,value)
    swf_categories=Counter(f['category'] for result in swfs for f in result.get('findings',[]))
    static_a=sum(c['category']=='A' for c in candidates)+swf_categories['A']
    summary=dict(schema='cfn514.supplement.v1',inputCommit=commit,inputTree=tree,primaryReportSha256=primary_sha,
                 toolInputs=tools,trackedTreeEntries=len(rows),primaryPaths=len(primary_paths),remainingPaths=len(inventory),
                 inputStatuses=dict(Counter(r['status'] for r in inventory)),sourceFormats=dict(Counter(Path(r['path']).suffix.lower() for r in inventory if r['status']=='SOURCE_REVIEWED')),
                 readBytes=sum(r.get('bytes',0) for r in inventory),archiveMembers=len(members),sourceRecords=len(records),sourceUnits=len(units),
                 sourceCandidateCounts=dict(Counter(r['category'] for r in candidates)),swfContainers=len(swfs),swfStatuses=dict(Counter(r['status'] for r in swfs)),
                 swfFindingCounts=dict(swf_categories),staticACandidates=static_a,
                 generatorReviewLines=len(reviews),coverageGaps=len(gaps),gapReasons=dict(Counter(g['reason'] for g in gaps)),
                 status='INCONCLUSIVE' if gaps else 'STATIC_CANDIDATES' if static_a else 'SUPPORTED_SUPPLEMENT_COMPLETE',nativeStatus='NOT_RUN',
                 exclusions='Declared media/document/native runtime files are counted with reasons; embedded EXE/JAR payloads and arbitrary external archives are not certified.',
                 outputs={name:dict(sha256=hashlib.sha256((out/name).read_bytes()).hexdigest(),bytes=(out/name).stat().st_size) for name in outputs})
    audit.write_json(out/'report.json',summary);return summary


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--repo',type=Path,required=True)
    p.add_argument('--primary',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
    try: r=run(a.repo,a.primary,a.out)
    except (OSError,ValueError,subprocess.SubprocessError) as error:
        print(json.dumps(dict(status='ERROR',error=str(error)),ensure_ascii=False),file=sys.stderr)
        return 3
    print(json.dumps({k:r[k] for k in ('remainingPaths','inputStatuses','swfContainers','sourceCandidateCounts','coverageGaps','status')},ensure_ascii=False))
    return 2 if r['status']=='INCONCLUSIVE' else 1 if r['status']=='STATIC_CANDIDATES' else 0


if __name__=='__main__': raise SystemExit(main())
