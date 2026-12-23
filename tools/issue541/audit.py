#!/usr/bin/env python3
"""Repeatable #541 source/tag inventory. Reads Git objects; never changes SWFs.

Raw sprite hashes report structural differences, never visual equivalence. Every
export and declared AS2 method has a denominator. AVM1 execution/CS6 remains a
separate native gate. Reuses the repository's bounded SWF decoder/placement reader.
"""
from pathlib import Path
from collections import Counter, defaultdict
import argparse, hashlib, json, re, struct, subprocess, sys, xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools/swf-audit'))
from swfscan import avm1_unpacked, Bits
from hurtbox_swf import _tags, _placement, _string, DEFINITIONS

FORMAL = '93a94c570c62e90c83c56c76a77727ea154ef7c7'
EVOLVED = '7dec25f1acabc77ae7a2dad04075d83f9700a5bf'
RESTORE = '91138f409eb14ba09890f13b76e4c67297dc4345'
FIRST = '97abd7f3f5e96d49eb0485c3469dc61ae9096ddb'
LEGACY = ['CfxBoot','CfxSalvoPatch','CfxA24Patch','CfxXl2Patch',
          'CfxRocketTrailPatch','CfxBeamLightningPatch','CfxSbcPatch','CfxSbcDiag']
PREFIX = 'scripts/类定义/'
BINARIES = ['scripts/asLoaderLogic.swf','flashswf/arts/new/Antigravity专用素材.swf',
            'flashswf/arts/things.swf','flashswf/arts/things0.swf','sounds/cfx/charge.swf']
NAMES = ['XPML21 火箭发射器','XPML21 制导火箭发射器','A-24 毁灭者','XL2 激光枪',
         'XL2 死亡激光枪','SBC 大炮','混沌使者','王国毁灭者']
METHOD = re.compile(r'\b(?:(?:public|private)\s+)?(?:static\s+)?function\s+([\w\u0080-\uffff]+)\s*\(')

def digest(raw): return hashlib.sha256(raw).hexdigest()
def git(*args): return subprocess.check_output(['git',*args],cwd=ROOT)
def read(ref,path):
    if ref == 'candidate':
        p = ROOT/path
        return p.read_bytes() if p.is_file() else None
    if subprocess.run(['git','cat-file','-e',ref+':'+path],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode:
        return None
    return git('show',ref+':'+path)

def mask_noncode(text):
    # Preserve positions so braces in comments/strings do not corrupt the method inventory.
    pattern = re.compile(r'//[^\n]*|/\*[\s\S]*?\*/|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'')
    return pattern.sub(lambda m: re.sub(r'[^\n]',' ',m.group()),text)

def source_inventory(raw):
    if raw is None: return {'present':False,'methods':[]}
    text=raw.decode('utf-8-sig'); masked=mask_noncode(text); rows=[]
    for match in METHOD.finditer(masked):
        start=masked.find('{',match.end())
        if start < 0: raise ValueError('method without body')
        depth=1; end=start+1
        while depth and end<len(masked):
            depth += (masked[end]=='{')-(masked[end]=='}'); end+=1
        if depth: raise ValueError('unclosed method')
        body=text[match.start():end]
        rows.append({'name':match[1],'line':text.count('\n',0,match.start())+1,
                     'sha256':digest(body.encode()),'bytes':len(body.encode()),
                     'mechanisms':[name for name,pattern in {
                         'global-read':r'_root|_global','frame-driver':r'onEnterFrame',
                         'persistent-write':r'SharedObject|\.flush\(',
                         'wall-clock':r'getTimer|setInterval',
                         'global-write':r'(?:_root|BulletFactory|HitUpdater|Impact|DodgeHandler|RayVfxManager)[.\[][\s\S]{0,100}?=\s*function',
                         'display':r'attachMovie|createEmptyMovieClip|removeMovieClip',
                         'audio':r'Sound|playSnd|chargeLib|soundEffectManager'}.items() if re.search(pattern,body)]})
    return {'present':True,'sha256':digest(raw),'bytes':len(raw),'lines':len(text.splitlines()),'methods':rows}

def swf_inventory(raw):
    signature,version,declared,data=avm1_unpacked(raw)
    bits=Bits(data); widthbits=bits.u(5); rect=[bits.s(widthbits) for _ in range(4)];bits.align()
    rate,count=struct.unpack_from('<HH',data,bits.byte)
    histogram=Counter(); definitions={}; exports={}; imports=[]; inits={}; root_actions=[]; sounds=[]; errors=[]
    timelines={}
    def walk(start,end,sprite=0,nesting=0):
        if nesting>64: raise ValueError('sprite nesting cap')
        frame=0; placements=[]; actions=[]; labels=[]; tags=[]
        for code,pos,stop,offset in _tags(data,start,end):
            histogram[code]+=1; payload=data[pos:stop]
            tags.append({'code':code,'frame':frame,'bytes':stop-pos,'sha256':digest(payload)})
            if code in DEFINITIONS:
                sid=struct.unpack_from('<H',data,pos)[0]
                if sid in definitions: errors.append('duplicate definition '+str(sid))
                definitions[sid]={'tag':code,'bytes':len(payload),'sha256':digest(payload[2:])}
            if code==39: walk(pos+4,stop,struct.unpack_from('<H',data,pos)[0],nesting+1)
            elif code in (4,26,70):
                try:
                    p=_placement(data,pos,stop,code,version)
                    p.pop('clipActions',None);placements.append(dict(p,frame=frame))
                except (ValueError,IndexError,struct.error) as exc: errors.append('placement '+str(offset)+':'+str(exc))
            elif code in (12,59):
                aid=struct.unpack_from('<H',data,pos)[0] if code==59 else None
                block=payload[2:] if code==59 else payload
                record={'kind':'DoInitAction' if code==59 else 'DoAction','frame':frame,
                        'offset':offset,'bytes':len(block),'sha256':digest(block),
                        'cfxLiteralHints':sorted(set(x.decode() for x in re.findall(rb'Cfx[A-Za-z0-9_]+',block)))}
                actions.append(record)
                if code==59:inits[aid]=dict(record,container=sprite)
                elif sprite==0: root_actions.append(record)
            elif code in (56,57,71):
                cursor=pos;url=None
                if code!=56:
                    url,cursor=_string(data,cursor,stop)
                    if code==71:cursor+=2
                total=struct.unpack_from('<H',data,cursor)[0];cursor+=2
                for _ in range(total):
                    sid=struct.unpack_from('<H',data,cursor)[0];name,cursor=_string(data,cursor+2,stop)
                    if url is None:
                        if name in exports: errors.append('duplicate export '+name)
                        exports[name]=sid
                    else: imports.append({'name':name,'characterId':sid,'url':url})
                if cursor!=stop:raise ValueError('import/export trailing bytes')
            elif code==14:
                sid,flags,samples=struct.unpack_from('<HBI',data,pos)
                sounds.append({'characterId':sid,'format':flags>>4,'rateCode':(flags>>2)&3,
                               'bits':16 if flags&2 else 8,'channels':2 if flags&1 else 1,
                               'samples':samples,'payloadBytes':stop-pos-7,'payloadSha256':digest(payload[7:])})
            elif code==43:
                label,_=_string(data,pos,stop);labels.append({'frame':frame,'name':label})
            elif code==1:frame+=1
        timelines[sprite]={'frames':frame,'placements':placements,'actions':actions,'labels':labels,
                           'tagCount':len(tags),'tagSequenceSha256':digest(json.dumps(tags,sort_keys=True).encode())}
    walk(bits.byte+4,len(data))
    mapped=[]
    for name,sid in sorted(exports.items()):
        row={'name':name,'characterId':sid,'definition':definitions.get(sid),'init':inits.get(sid)}
        if sid in timelines:
            t=timelines[sid];row['timeline']={k:v for k,v in t.items() if k!='placements'}
            row['placements']=t['placements']
        mapped.append(row)
    classes=[dict(name=n[11:],**inits[sid]) for n,sid in exports.items() if n.startswith('__Packages.') and sid in inits]
    return {'sha256':digest(raw),'bytes':len(raw),'signature':signature.decode(),'version':version,
            'declaredBytes':declared,'rectTwips':rect,'fps':rate/256,'declaredFrames':count,
            'tagHistogram':dict(sorted(histogram.items())),'exports':mapped,'imports':imports,
            'soundTags':sounds,'classInitOrder':sorted(classes,key=lambda c:c['offset']),
            'rootActions':root_actions,'rootTimeline':timelines[0],
            'unresolved':errors,'limitations':['raw hashes include numeric character references; unequal hash is not a visual verdict',
            'place4/buttons/shapes/dynamic linkage semantics require native or targeted decompilation',
            'literal hints are not proof of a call; startup semantic check is separate']}

def xfl_sources(owners):
    by_linkage=defaultdict(list); libraries=[]
    for owner in owners:
        folder=ROOT/owner;doc=folder/'DOMDocument.xml'
        if not doc.is_file():
            libraries.append({'owner':owner,'status':'MISSING_SOURCE'});continue
        root=ET.parse(doc).getroot(); includes=[e.get('href') for e in root.iter() if e.tag.endswith('Include')]
        unresolved=[]; rows=[]
        for relative in includes:
            file=folder/'LIBRARY'/relative
            if not file.is_file():unresolved.append(relative);continue
            raw=file.read_bytes()
            try: symbol=ET.fromstring(raw)
            except ET.ParseError as exc:unresolved.append(relative+':'+str(exc));continue
            linkage=symbol.get('linkageIdentifier')
            row={'path':file.relative_to(ROOT).as_posix(),'name':symbol.get('name'),'linkage':linkage,
                 'sha256':digest(raw),'itemID':symbol.get('itemID'),
                 'imports':symbol.get('linkageImportForRS')=='true','url':symbol.get('linkageURL'),
                 'scriptCount':sum(e.tag.split('}')[-1]=='script' for e in symbol.iter())}
            rows.append(row)
            if linkage:by_linkage[linkage].append(row)
        libraries.append({'owner':owner,'status':'SOURCE_GRAPH_PARSED','docSha256':digest(doc.read_bytes()),
                          'includeCount':len(includes),'resolvedCount':len(rows),'unresolved':unresolved,'symbols':rows})
    return libraries,by_linkage

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--baseline',required=True)
    ap.add_argument('--output',default='tmp/issue541-audit')
    args=ap.parse_args();out=ROOT/args.output;out.mkdir(parents=True,exist_ok=True)
    refs={'formal':FORMAL,'evolved':EVOLVED,'preRestore':git('rev-parse',RESTORE+'^').decode().strip(),'restore':RESTORE,'firstFrame':FIRST,'baseline':args.baseline,'candidate':'candidate'}
    old=json.loads((ROOT/'docs/issue-462/behavior-decisions.json').read_text())
    prior={(g['legacyClass'],m):g for g in old['groups'] for m in g['methods']}
    source_paths=[PREFIX+n+'.as' for n in LEGACY+['CfxAncientBoot','CfxAncientTurretPatch']]
    source_paths+=sorted(str(p.relative_to(ROOT)) for p in (ROOT/PREFIX/'org/flashNight').rglob('Sam4*.as') if not p.stem.endswith('Test'))
    source_paths+=['scripts/类定义/org/flashNight/arki/render/RayVfxManager.as',
                   'scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as',
                   'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as',
                   'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as',
                   'scripts/类定义/org/flashNight/gesh/depth/WorldDepthSpace.as']
    inventories=[]; methods=[]
    for path in source_paths:
        versions={label:source_inventory(read(ref,path)) for label,ref in refs.items()}
        inventories.append({'path':path,'versions':versions})
        name=Path(path).stem
        if name in LEGACY:
            for m in versions['baseline']['methods']:
                old_decision=prior.get((name,m['name']))
                methods.append({'class':name,**m,'previousDecision':old_decision,
                                'currentReview':{'CfxBoot':'startup','CfxSalvoPatch':'transactions',
                                  'CfxA24Patch':'transactions','CfxXl2Patch':'transactions',
                                  'CfxRocketTrailPatch':'rendering','CfxBeamLightningPatch':'rendering',
                                  'CfxSbcPatch':'sbc','CfxSbcDiag':'retirement'}[name],
                                'candidateLegacyPresent':versions['candidate']['present']})
    (out/'methods.json').write_text(json.dumps({'refs':refs,'legacyClassCount':len(LEGACY),
        'legacyMethodCount':len(methods),'unmappedToPrevious':[m for m in methods if m['previousDecision'] is None],
        'methods':methods,'sourceInventory':inventories},ensure_ascii=False,indent=2)+'\n')
    owners=['flashswf/arts/new/Antigravity专用素材','flashswf/arts/things','flashswf/arts/things0']
    libraries,by_linkage=xfl_sources(owners)
    (out/'sources.json').write_text(json.dumps({'libraries':libraries},ensure_ascii=False,indent=2)+'\n')
    binaries=[]; cache={}
    for path in BINARIES:
        versions={}
        for label,ref in refs.items():
            raw=read(ref,path)
            if raw is None: versions[label]={'present':False};continue
            key=digest(raw)
            if key not in cache:
                meta=swf_inventory(raw);cache[key]=meta
                (out/(key+'.swf.json')).write_text(json.dumps(meta,ensure_ascii=False,indent=2)+'\n')
            meta=cache[key]
            versions[label]={'present':True,'sha256':key,'bytes':len(raw),'metadata':key+'.swf.json',
                             'exports':len(meta['exports']),'soundTags':len(meta['soundTags']),
                             'unresolved':meta['unresolved'],
                             'cfxClassFrames':{c['name']:c['frame'] for c in meta['classInitOrder'] if c['name'].startswith('Cfx')}}
        changes=[]
        for left,right in [('formal','restore'),('evolved','restore'),('preRestore','restore'),('restore','firstFrame'),('firstFrame','baseline')]:
            a=cache.get(versions[left].get('sha256'),{});b=cache.get(versions[right].get('sha256'),{})
            am={e['name']:e for e in a.get('exports',[])};bm={e['name']:e for e in b.get('exports',[])}
            diff=[]
            for name in sorted(set(am)|set(bm)):
                before,after=am.get(name),bm.get(name)
                # Byte offsets only locate evidence; they are not behavior changes.
                def semantic(v):
                    if isinstance(v,dict):return {k:semantic(x) for k,x in v.items() if k not in ('offset','characterId')}
                    if isinstance(v,list):return [semantic(x) for x in v]
                    return v
                if semantic(before)!=semantic(after):
                    diff.append({'name':name,'change':'added' if before is None else 'removed' if after is None else 'structural',
                                 'before':before,'after':after,'sourceMatches':by_linkage.get(name,[])})
            # Keep full evidence once in <sha>.swf.json. The decision index must
            # not duplicate hundreds of MB of timeline placements per comparison.
            def compact(e):
                if e is None:return None
                t=e.get('timeline',{});placements=e.get('placements',[])
                return {'characterId':e['characterId'],'definition':e.get('definition'),
                        'init':e.get('init'),'frames':t.get('frames'),'labels':t.get('labels'),
                        'actions':t.get('actions'),'placementCount':len(placements),
                        'placementSha256':digest(json.dumps(placements,sort_keys=True).encode()),
                        'timelineTagSequenceSha256':t.get('tagSequenceSha256')}
            for row in diff:
                row['before']=compact(row['before']);row['after']=compact(row['after'])
            changes.append({'from':left,'to':right,'changedExportCount':len(diff),'exports':diff})
        binaries.append({'path':path,'versions':versions,'differences':changes})
    items=[]
    for p in (ROOT/'data/items').glob('*.xml'):
        try:root=ET.parse(p).getroot()
        except ET.ParseError:continue
        for e in root.findall('.//item'):
            if e.findtext('name') not in NAMES:continue
            data=e.find('data');items.append({'itemId':e.findtext('name'),'identityKind':'itemDataDict[name] string key; no numeric id field',
                'source':p.relative_to(ROOT).as_posix(),'type':e.get('weapontype'),
                'data':{c.tag:c.text for c in data if len(c)==0},
                'icon':'图标-'+e.findtext('icon',''), 'init':e.findtext('.//initRoutines'),'cycle':e.findtext('.//cycleRoutines'),
                'skill':e.findtext('./skill/skillname')})
    assert sorted(i['itemId'] for i in items)==sorted(NAMES),'eight unique real items'
    def changed_rows(left,right):
        tokens=git('diff','--no-renames','--name-status','-z',left,right).decode().rstrip('\0').split('\0')
        return [{'status':tokens[i],'path':tokens[i+1]} for i in range(0,len(tokens),2)]
    # The two restoration commits are not adjacent. Do not attribute intervening
    # arena work to the restoration itself.
    restore_commits=[{'commit':ref,'parent':git('rev-parse',ref+'^').decode().strip(),
                      'files':changed_rows(ref+'^',ref)} for ref in (RESTORE,FIRST)]
    interval=changed_rows(RESTORE+'^',FIRST)
    restored_paths=sorted({r['path'] for c in restore_commits for r in c['files']})
    binary_errors=[{'sha256':sha,'errors':m['unresolved'],
                    'appearances':[{'path':b['path'],'version':label} for b in binaries
                                   for label,v in b['versions'].items() if v.get('sha256')==sha]}
                   for sha,m in cache.items() if m['unresolved']]
    result={'schema':'cfn541-audit.v1','refs':refs,'scope':'source/static SWF/XFL graph only','native':'NOT_RUN',
            'restorationCommits':restore_commits,'restorationChangedPaths':restored_paths,
            'restorationIntervalIncludingInterveningCommits':interval,
            'legacyMethods':len(methods),'sourceFiles':len(inventories),'binaryStructuralFindings':binary_errors,
            'items':items,'binaries':binaries,'sourceGraphSummary':[{'owner':r['owner'],'status':r['status'],
             'includes':r.get('includeCount'),'resolved':r.get('resolvedCount'),'unresolved':r.get('unresolved')} for r in libraries],
            'unresolvedDenominators':{'missingXflIncludes':sum(len(l.get('unresolved',[])) for l in libraries),
              'swfStructuralErrors':sum(len(x['unresolved']) for x in cache.values()),
              'nativeVisualAudioAcceptance':8,'nativeRecompile':'NOT_RUN',
              'restorationStructuralExportDeltas':{b['path']:next(d['changedExportCount'] for d in b['differences'] if d['from']=='preRestore') for b in binaries},
              'structuralDeltaMeaning':'all indexed, not all visually or semantically equivalent; raw ID/reference changes are not behavior verdicts'}}
    (out/'summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'status':'INVENTORIED','legacyMethods':len(methods),'sourceFiles':len(inventories),
        'uniqueBinaryVersions':len(cache),'items':len(items),'unresolved':result['unresolvedDenominators'],
        'output':str(out)},ensure_ascii=False))

if __name__=='__main__':main()
