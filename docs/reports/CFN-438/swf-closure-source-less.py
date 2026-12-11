#!/usr/bin/env python3
"""Read frozen compiled-only art dependencies. This never patches or emits SWFs."""
from pathlib import Path
import argparse,collections,hashlib,json,struct,subprocess,zlib

ROOT=Path(__file__).resolve().parents[3]
HERE=Path(__file__).resolve().parent
BASE='45dab34440d34a7e6b3aebd7f4ba86cc2d1d35d1'
TOKENS=('全鼠标控制','手型攻击','手型普通','攻击目标','控制目标全自动','被击','查看详细菜单','查看用户ID')

def cstring(raw,pos):
    end=raw.index(0,pos)
    return raw[pos:end].decode('utf-8'),end+1

def parse_swf(raw):
    if raw[:3]==b'CWS':data=raw[:8]+zlib.decompress(raw[8:])
    elif raw[:3]==b'FWS':data=raw
    else:raise ValueError('unsupported SWF compression')
    if len(data)!=struct.unpack_from('<I',data,4)[0]:raise ValueError('SWF length mismatch')
    bit_count=data[8]>>3
    start=8+(5+4*bit_count+7)//8+4
    buttons=[];exports=[];imports=[];children=collections.defaultdict(set);tags=collections.Counter()
    def walk(payload,pos,owner):
        while pos<len(payload):
            h=struct.unpack_from('<H',payload,pos)[0];pos+=2
            code,size=h>>6,h&63
            if size==63:size=struct.unpack_from('<I',payload,pos)[0];pos+=4
            body=payload[pos:pos+size];pos+=size
            if len(body)!=size:raise ValueError('truncated SWF tag')
            tags[code]+=1
            if code==39:
                sprite=struct.unpack_from('<H',body)[0]
                walk(body,4,sprite)
            elif code in (7,34):
                button=struct.unpack_from('<H',body)[0]
                action_offset=struct.unpack_from('<H',body,3)[0] if code==34 else None
                action_bytes=body[3+action_offset:] if action_offset else (body if code==7 else b'')
                buttons.append({'tag':code,'character_id':button,'definition_scope':owner,
                    'payload_bytes':size,'action_offset':action_offset,
                    'action_payload_sha256':hashlib.sha256(action_bytes).hexdigest(),
                    'legacy_tokens':[x for x in TOKENS if x.encode() in action_bytes],
                    'evidence':'UTF-8 token presence in native button action payload; not an AS2 control-flow or runtime result'})
            elif code==56:
                count=struct.unpack_from('<H',body)[0];at=2
                for _ in range(count):
                    char=struct.unpack_from('<H',body,at)[0];name,at=cstring(body,at+2)
                    exports.append({'character_id':char,'linkage':name})
            elif code in (57,71):
                url,at=cstring(body,0)
                if code==71:at+=2
                count=struct.unpack_from('<H',body,at)[0];at+=2
                for _ in range(count):
                    char=struct.unpack_from('<H',body,at)[0];name,at=cstring(body,at+2)
                    imports.append({'url':url,'character_id':char,'linkage':name})
            elif code==4:
                children[owner].add(struct.unpack_from('<H',body)[0])
            elif code in (26,70):
                flags=body[0];at=3 if code==26 else 4
                flags2=0 if code==26 else body[1]
                if code==70 and ((flags2&8) or (flags2&16 and flags&2)):
                    _,at=cstring(body,at)
                if flags&2:children[owner].add(struct.unpack_from('<H',body,at)[0])
            if code==0:break
    walk(data,start,'root')
    paths=[]
    target={b['character_id'] for b in buttons if b['legacy_tokens']}
    for ex in exports:
        todo=[(ex['character_id'],[ex['character_id']])];visited=set()
        while todo:
            node,path=todo.pop()
            if node in visited:continue
            visited.add(node)
            if node in target:paths.append({'exported_linkage':ex['linkage'],'character_path':path})
            todo.extend((child,path+[child]) for child in sorted(children.get(node,[])))
    return {'format':raw[:3].decode(),'swf_version':raw[3],'uncompressed_length':len(data),
        'tag_counts':dict(sorted(tags.items())),'exports':exports,'imports':imports,'native_buttons':buttons,
        'export_to_legacy_button_paths':paths}

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--check',action='store_true');args=ap.parse_args()
    graph=json.loads((HERE/'swf-closure-reachability.json').read_text())
    units=json.loads((ROOT/'data/units/units.json').read_text())
    rows=[]
    for url,edges in sorted(graph['source_missing_art_swfs'].items()):
        raw=subprocess.check_output(['git','-C',str(ROOT),'show',BASE+':'+url])
        result=parse_swf(raw);linkages={e['linkage'] for e in result['exports']}
        unit_matches=[{'id':u.get('id'),'key':u.get('key'),'spritename':u.get('spritename')} for u in units if u.get('spritename') in linkages]
        stage_matches=[]
        for stage in (ROOT/'data/stages').rglob('*.xml'):
            text=stage.read_text(encoding='utf-8-sig')
            found=sorted(s for s in linkages if s in text)
            if found:stage_matches.append({'path':stage.relative_to(ROOT).as_posix(),'tokens':found})
        rows.append({'swf':url,'frozen_main':BASE,'compiled_sha256':hashlib.sha256(raw).hexdigest(),'compiled_bytes':len(raw),
            'category':'D','disposition':'Keep frozen compiled library; do not guess an author or hand-patch SWF. Recover the editing source before retirement.',
            'source_search':'All 219 XFL roots and 434 FLA candidates; no filename/source export matches for its 3 linkages. Four OLE sample exclusions and 2 malformed XML documents in the unloaded 收割者无人机 remnant are explicit in the inventory/reachability report; this is not a claim every source document parsed.',
            'rsl_consumers':edges,'compiled_analysis':result,'production_unit_matches':unit_matches,
            'production_stage_exact_linkage_matches':stage_matches,
            'native_instantiation_status':'NOT RUN; source RSL import/anchor placement exists, but no configured units or exact stage export reference found.',
            'native_blocking_status':'UNKNOWN; compiled Button existence is not proof it intercepts a real production drop in a visited scene.'})
    out={'schema':'cfn438.source-less-art-audit.v1','frozen_main':BASE,'evidence_level':'read-only compiled-tag + source-load-graph analysis','swfs':rows,
         'coverage':'All main-reachable declared art RSL imports and unit sprite source-map candidates compared with source PublishSettings; compiled-only subset scanned recursively for native Button tags.',
         'limitations':['Compiled tag/token analysis does not replace recovered source review or native FP20/Host behavior.','No compiled SWF is modified, regenerated, or promoted.']}
    data=(json.dumps(out,ensure_ascii=False,indent=2)+'\n').encode();dst=HERE/'swf-closure-source-less.json'
    if args.check:
        if not dst.exists() or dst.read_bytes()!=data:raise SystemExit('STALE '+str(dst))
    else:dst.write_bytes(data)
    print('PASS read-only source-less scan:',len(rows),'SWFs;',sum(len(r['compiled_analysis']['native_buttons']) for r in rows),'native Buttons; no runtime claim')

if __name__=='__main__':main()
