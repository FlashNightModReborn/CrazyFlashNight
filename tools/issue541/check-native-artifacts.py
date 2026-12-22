#!/usr/bin/env python3
"""Read-only blocking gate for fresh native publication. No SWF writer.

Source-only green never promotes an old installed SWF. This script must fail on
the pickup artifact set, even after the source gates pass.
"""
from pathlib import Path
import argparse, hashlib, json, runpy

ROOT=Path(__file__).resolve().parents[2]


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output',default='tmp/issue541-native-artifacts.json');args=ap.parse_args()
    audit=runpy.run_path(str(ROOT/'tools/issue541/audit.py'),run_name='cfn541_native_inspector')
    gate=runpy.run_path(str(ROOT/'tools/issue541/source-closure.py'),run_name='cfn541_native_source')
    errors=[];artifacts=[];all_classes={};parsed={}
    catalog=json.loads((ROOT/'tools/asloader-modules.json').read_text())
    closure=json.loads((ROOT/'docs/issue-541/publication-closure.json').read_text())
    source_result=None;retirement=None
    try:
        source_result=gate['check']()
    except (AssertionError,KeyError,OSError,ValueError) as error:
        errors.append('source closure rejected: '+str(error))
    try:
        retirement=gate['check_native_retirement'](closure)
    except (AssertionError,KeyError,OSError,ValueError) as error:
        errors.append('native retirement evidence rejected: '+str(error))
    for module in ['resident','shared','boot']:
        p=catalog[module]['swf'];file=ROOT/p
        if not file.is_file():errors.append('missing artifact '+p);continue
        m=audit['swf_inventory'](file.read_bytes());parsed[p]=m
        classes={c['name'] for c in m['classInitOrder']}
        all_classes[module]=classes
        for old in gate['LEGACY']:
            if old in classes:errors.append('retired executable class in '+p+':'+old)
        artifacts.append({'path':p,'sha256':m['sha256'],'classCount':len(classes)})
    for name in gate['NEW']:
        actual=[k for k,v in all_classes.items() if name in v]
        if actual!=['shared']:errors.append('expected exactly shared owner '+name+'; actual '+repr(actual))
    for row in closure['art']:
        file=ROOT/row['output']
        if not file.is_file():errors.append('missing artifact '+row['output']);continue
        m=audit['swf_inventory'](file.read_bytes());parsed[row['output']]=m
        artifacts.append({'path':row['output'],'sha256':m['sha256'],'exports':len(m['exports'])})
    m=parsed.get('flashswf/arts/new/Antigravity专用素材.swf',{})
    exports={e['name']:e['characterId'] for e in m.get('exports',[])}
    sounds={s['characterId']:s for s in m.get('soundTags',[])}
    export_rows={e['name']:e for e in m.get('exports',[])}
    if any(n.startswith('__old__') and ('混沌使者' in n or '王国毁灭者' in n) for n in exports):
        errors.append('Antigravity still contains obsolete duplicate turret exports')
    assembly=json.loads((ROOT/'tools/sam4-weapons-assets/assembly.json').read_text())
    for spec in assembly['weapons'].values():
        for variant in spec['variants']:
            placement=variant.get('restoredPlacement')
            if not placement:continue
            actual={p.get('name'):p.get('matrix',{}) for p in export_rows.get(variant['dressup'],{}).get('placements',[]) if p.get('frame')==0}
            want={'枪口位置':dict(zip(['tx','ty'],placement['muzzle'])),
                  '动画':dict(zip(['a','b','c','d','tx','ty'],placement['animationMatrix']))}
            if any(abs(actual.get(n,{}).get(k,999999)-v)>1/65536 for n,attrs in want.items() for k,v in attrs.items()):
                errors.append('native restored wrapper interface mismatch '+variant['dressup'])
    sbc=export_rows.get('SBC穿刺铀制炮弹',{})
    area=next((p.get('matrix',{}) for p in sbc.get('placements',[]) if p.get('name')=='area' and p.get('frame')==0),{})
    if area.get('a')!=40 or area.get('d')!=40:errors.append('native SBC source authority does not match formal area40 candidate')
    if 'Sam4SbcAudioAnchor' not in exports:errors.append('native audio anchor missing')
    for row in json.loads((ROOT/'tools/issue541/audio-provenance.json').read_text())['sounds']:
        s=sounds.get(exports.get(row['linkage']))
        if not s or (s['format'],s['bits'],s['channels'],s['samples'],s['payloadSha256'])!=(3,16,1,row['samples'],row['pcmSha256']):
            errors.append('exact native PCM export missing/different '+row['linkage'])
    # check_native_retirement above binds the complete external acceptance matrix,
    # audio evidence, carrier deletion and hashes of these exact five artifacts.
    # Source-only green cannot create or waive any of those records.
    result={'schema':'cfn541-native-artifacts.v1','status':'BLOCKED' if errors else 'PASS',
      'readOnly':True,'nativeExecutedByThisTool':False,'errors':errors,'artifacts':artifacts,
      'sourceClosure':source_result,'nativeRetirement':retirement}
    out=ROOT/args.output;out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'status':result['status'],'errors':errors,'output':str(out)},ensure_ascii=False))
    return bool(errors)


if __name__=='__main__':raise SystemExit(main())
