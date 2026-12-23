#!/usr/bin/env python3
"""Explicit version gate for the #541 migration; no production SWF writer.

Daily source PASS does not sign an artifact. Select a receipt by path AND hash;
a later complete rebuild needs its own evidence and leaves old receipts intact.
--capture-context only creates a fresh NOT_RUN input/artifact snapshot.
"""
from pathlib import Path
from collections import Counter
import argparse, hashlib, json, math, runpy, subprocess, xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
PATHS=runpy.run_path(str(Path(__file__).with_name('asset_paths.py')))
EVIDENCE=runpy.run_path(str(Path(__file__).with_name('native_evidence.py')))
ANTIGRAVITY='flashswf/arts/new/Antigravity专用素材.swf'
THINGS='flashswf/arts/things.swf'
MATRIX_DEFAULTS={'a':1,'b':0,'c':0,'d':1,'tx':0,'ty':0}


def export_counts(inventory):
    counts=Counter(row['name'] for row in inventory.get('exports',[]))
    # audit.py maps names for structural comparison and records overwritten
    # ExportAssets occurrences separately. Keep those duplicates at admission.
    for error in inventory.get('unresolved',[]):
        if error.startswith('duplicate export '):counts[error[len('duplicate export '):]]+=1
    return counts


def check_turret_exports(inventory, required):
    counts=export_counts(inventory)
    rows={row['name']:row for row in inventory.get('exports',[])}
    errors=[]
    for name in required:
        if counts[name]!=1:
            errors.append('native things export must appear exactly once: '+name+' (actual '+str(counts[name])+')');continue
        row=rows[name];definition=row.get('definition');timeline=row.get('timeline')
        if not definition or definition.get('tag')!=39 or not timeline or timeline.get('frames',0)<1:
            errors.append('native things export target is not an attachable Sprite: '+name)
        if 'duplicate definition '+str(row.get('characterId')) in inventory.get('unresolved',[]):
            errors.append('native things export target has duplicate definitions: '+name)
    return errors


def current_interfaces(root=ROOT):
    """Source XFL -> SWF interfaces, independently of recipe -> XFL checks."""
    root=Path(root)
    assembly=json.loads((root/'tools/sam4-weapons-assets/assembly.json').read_text(encoding='utf-8-sig'))
    mappings=ET.parse(root/'data/items/asset_source_map.xml').getroot()
    interfaces={v['dressup']:('枪口位置','动画') for w in assembly['weapons'].values() for v in w['variants']}
    interfaces[assembly['bullets']['cannonball']['linkage']]=('area',)
    owner=PATHS['source_file'](root,assembly['owner'])
    result={}
    for linkage,names in interfaces.items():
        rows=[row for row in mappings if row.get('id')==linkage]
        assert len(rows)==1 and PATHS['relative_name'](rows[0].get('swf',''))==ANTIGRAVITY, 'current art source mapping '+linkage
        file=PATHS['source_file'](owner/'LIBRARY',rows[0].get('symbolName','')+'.xml')
        element=ET.parse(file).getroot()
        assert element.get('linkageIdentifier')==linkage, 'current source export '+linkage
        expected={}
        for name in names:
            instances=[node for node in element.iter() if node.tag.split('}')[-1]=='DOMSymbolInstance' and node.get('name')==name]
            assert len(instances)==1, 'unique current named interface '+linkage+'/'+name
            matrix=next((n for n in instances[0].iter() if n.tag.split('}')[-1]=='Matrix'),None)
            expected[name]={key:float(matrix.get(key,default)) if matrix is not None else default for key,default in MATRIX_DEFAULTS.items()}
            assert all(math.isfinite(value) for value in expected[name].values()), 'finite current matrix '+linkage+'/'+name
        result[linkage]=expected
    return result


def check_art_interfaces(inventory, expected, sounds):
    errors=[];counts=export_counts(inventory)
    rows={row['name']:row for row in inventory.get('exports',[])}
    for linkage,instances in expected.items():
        if counts[linkage]!=1:
            errors.append('native export must appear exactly once: '+linkage);continue
        for name,want in instances.items():
            actual=[p for p in rows[linkage].get('placements',[]) if p.get('name')==name and p.get('frame')==0]
            if len(actual)!=1:
                errors.append('native named interface must appear exactly once: '+linkage+'/'+name);continue
            matrix=actual[0].get('matrix',{})
            for key,value in want.items():
                got=matrix.get(key,MATRIX_DEFAULTS[key])
                tolerance=(1/20 if key in ('tx','ty') else 1/65536)+1e-9
                if not isinstance(got,(int,float)) or not math.isfinite(got) or abs(got-value)>tolerance:
                    errors.append('native current source matrix mismatch '+linkage+'/'+name+'/'+key)
    if any(n.startswith('__old__') and ('混沌使者' in n or '王国毁灭者' in n) for n in counts):
        errors.append('Antigravity still contains obsolete duplicate turret exports')
    if counts['Sam4SbcAudioAnchor']!=1:errors.append('native audio anchor missing/duplicate')
    sound_tags={s['characterId']:s for s in inventory.get('soundTags',[])}
    for row in sounds:
        exported=rows.get(row['linkage'],{})
        sound=sound_tags.get(exported.get('characterId'))
        wanted=(3,3,row['sampleBits'],row['channels'],row['samples'],row['pcmSha256'])
        actual=tuple(sound.get(k) for k in ('format','rateCode','bits','channels','samples','payloadSha256')) if sound else None
        if counts[row['linkage']]!=1 or actual!=wanted:
            errors.append('native current PCM export missing/different '+row['linkage'])
    return errors


def capture_context(path, run_id, closure, inputs, artifacts):
    assert run_id and run_id.strip(), '--capture-context requires --run-id'
    template=json.loads((ROOT/'docs/issue-541/native-acceptance-template.json').read_text(encoding='utf-8-sig'))
    template.update(runId=run_id, candidateCommit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
        candidateTree=subprocess.check_output(['git','rev-parse','HEAD^{tree}'],cwd=ROOT,text=True).strip(),
        sourceInputs=inputs, artifacts={row['path']:row['sha256'] for row in artifacts})
    EVIDENCE['verify_git_identity'](ROOT,template,inputs)
    template['bindingSha256']=EVIDENCE['binding'](template)
    # Exclusive creation preserves old run contexts. It stays a NOT_RUN template:
    # capture cannot manufacture native observations or PASS.
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('x',encoding='utf-8') as out:
        json.dump(template,out,ensure_ascii=False,indent=2);out.write('\n')
    return {'path':PATHS['repository_name'](path,ROOT),'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'nativeStatus':'NOT_RUN'}


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output',default='tmp/issue541-native-artifacts.json')
    ap.add_argument('--acceptance',help='repository-relative immutable receipt path')
    ap.add_argument('--acceptance-sha256',help='expected SHA256 of that exact receipt')
    ap.add_argument('--capture-context',help='new repository-relative NOT_RUN snapshot path; never overwritten')
    ap.add_argument('--run-id')
    args=ap.parse_args()
    if bool(args.acceptance)!=bool(args.acceptance_sha256):ap.error('--acceptance and --acceptance-sha256 must be supplied together')
    if args.acceptance and args.capture_context:ap.error('capture and acceptance are separate operations')
    if args.capture_context and not args.run_id:ap.error('--capture-context requires --run-id')
    if args.run_id and not args.capture_context:ap.error('--run-id requires --capture-context')
    audit=runpy.run_path(str(ROOT/'tools/issue541/audit.py'),run_name='cfn541_native_inspector')
    gate=runpy.run_path(str(ROOT/'tools/issue541/source-closure.py'),run_name='cfn541_native_source')
    turret=runpy.run_path(str(ROOT/'tools/issue541/recover-turrets.py'),run_name='cfn541_turret_interfaces')
    audio=runpy.run_path(str(ROOT/'tools/issue541/assemble-audio.py'),run_name='cfn541_audio_interfaces')
    errors=[];artifacts=[];all_classes={};parsed={}
    catalog=json.loads((ROOT/'tools/asloader-modules.json').read_text(encoding='utf-8-sig'))
    closure=json.loads((ROOT/'docs/issue-541/publication-closure.json').read_text(encoding='utf-8-sig'))
    source_result=None;acceptance=None;context=None
    try:source_result=gate['check']()
    except (AssertionError,KeyError,OSError,ValueError) as error:errors.append('source closure rejected: '+str(error))
    for row in closure['modules']+closure['art']:
        name=PATHS['relative_name'](row['output']);file=PATHS['source_file'](ROOT,name)
        if not file.is_file():errors.append('missing artifact '+name);continue
        inventory=audit['swf_inventory'](file.read_bytes());parsed[name]=inventory
        artifacts.append({'path':name,'sha256':inventory['sha256'],'exports':len(inventory['exports'])})
    for module in ('resident','shared','boot'):
        inventory=parsed.get(PATHS['relative_name'](catalog[module]['swf']),{})
        counts=export_counts(inventory);classes=Counter(c['name'] for c in inventory.get('classInitOrder',[]))
        for name in gate['LEGACY']+gate['NEW']:
            classes[name]=max(classes[name],counts['__Packages.'+name])
        all_classes[module]=classes
        for old in gate['LEGACY']:
            if classes[old]:errors.append('retired executable class in '+catalog[module]['swf']+':'+old)
    for name in gate['NEW']:
        actual={module:counts[name] for module,counts in all_classes.items() if counts[name]}
        if actual!={'shared':1}:errors.append('expected exactly one shared class '+name+'; actual '+repr(actual))
    try:
        errors.extend(check_art_interfaces(parsed.get(ANTIGRAVITY,{}),current_interfaces(),audio['current_sounds']()))
        errors.extend(check_turret_exports(parsed.get(THINGS,{}),turret['EXPORTS']))
    except (AssertionError,KeyError,OSError,ValueError) as error:errors.append('current asset interface rejected: '+str(error))
    if args.acceptance or args.capture_context:
        inputs=gate['publication_inputs'](closure)
        if args.acceptance:
            try:acceptance=gate['check_native_retirement'](closure,{'path':args.acceptance,'sha256':args.acceptance_sha256},inputs)
            except (AssertionError,KeyError,OSError,ValueError) as error:errors.append('native version evidence rejected: '+str(error))
        elif not errors:
            try:context=capture_context(PATHS['source_file'](ROOT,args.capture_context),args.run_id,closure,inputs,artifacts)
            except (AssertionError,KeyError,OSError,ValueError) as error:errors.append('native context capture rejected: '+str(error))
    else:errors.append('explicit native version receipt required; source-only checks do not sign installed artifacts')
    result={'schema':'cfn541-native-artifacts.v2','status':'BLOCKED' if errors else ('NOT_RUN' if context else 'PASS'),
        'productionSwfWrites':0,'nativeExecutedByThisTool':False,'errors':errors,'artifacts':artifacts,
        'sourceClosure':source_result,'nativeAcceptance':acceptance,'capturedContext':context,
        'scope':'EXPLICIT_CFN541_MIGRATION_VERSION; not a daily authoring gate'}
    out=PATHS['source_file'](ROOT,args.output);out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'status':result['status'],'errors':errors,'output':PATHS['repository_name'](out,ROOT)},ensure_ascii=False))
    return bool(errors)


if __name__=='__main__':raise SystemExit(main())
