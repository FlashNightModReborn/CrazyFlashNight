#!/usr/bin/env python3
"""Build isolated same-source SBC area40/136 and separate blast-Z comparisons.

Only managed comparison files are written. --materialize-xfl additionally copies
the current Antigravity XFL into isolated folders for a later native comparison;
this tool never invokes CS6, compiles, replaces or writes a SWF.
"""
from pathlib import Path
import argparse, copy, hashlib, json, os, re, runpy, subprocess, time
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

ROOT=Path(__file__).resolve().parents[2]
N={'x':'http://ns.adobe.com/xfl/2008/'}
BUILD='tools/sam4-weapons-assets/build.py'
PATHS=runpy.run_path(str(Path(__file__).with_name('asset_paths.py')))
NATIVE_SWF='CFN541-SBC-comparison.swf'

def sha(data):return hashlib.sha256(data).hexdigest()

def area_matrix(root):
    areas=root.findall('.//x:DOMSymbolInstance[@name="area"]',N)
    assert len(areas)==1,'one actual area interface'
    m=areas[0].find('x:matrix/x:Matrix',N)
    return {k:float(m.get(k,d)) for k,d in [('a',1),('b',0),('c',0),('d',1),('tx',0),('ty',0)]}

def without_area_matrix(root):
    result=copy.deepcopy(root)
    matrix=result.find('.//x:DOMSymbolInstance[@name="area"]/x:matrix/x:Matrix',N)
    matrix.attrib.clear()
    return ET.tostring(result)

def materialize(owner,destination,cannon_name,xml):
    # The destination is private to this tool. Never consume an existing SWF as
    # an input or leave a prior published SWF next to a new source identity.
    publish_target=destination.parent/PATHS['published_output'](destination.name,NATIVE_SWF)
    assert not publish_target.exists() and not list(destination.rglob('*.swf')),\
        'remove/archive previous native outputs before rematerializing: '+str(publish_target)
    source_files={p.relative_to(owner):p for p in owner.rglob('*')
                  if p.is_file() and p.suffix.lower() not in ('.swf','.fla')}
    existing={p.relative_to(destination) for p in destination.rglob('*') if p.is_file()}
    assert existing<=set(source_files),'unmanaged files in isolated XFL destination'
    for relative,source in source_files.items():
        target=destination/relative;target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(source.read_bytes())
    (destination/'LIBRARY'/(cannon_name+'.xml')).write_bytes(xml)
    profile=destination/'PublishSettings.xml'
    raw=profile.read_text(encoding='utf-8-sig')
    # CS6 resolves the profile beside the XFL owner, inside this isolated
    # variant directory. The tool itself creates no such SWF.
    raw,n=re.subn(r'<flashFileName>.*?</flashFileName>',
                 '<flashFileName>'+NATIVE_SWF+'</flashFileName>',raw,flags=re.S)
    assert n==1,'one native publish target'
    package_path=Path(os.path.relpath(ROOT/'scripts/类定义',destination)).as_posix()+';'
    raw,n=re.subn(r'<PackagePaths>.*?</PackagePaths>',
                 '<PackagePaths>'+escape(package_path)+'</PackagePaths>',raw,flags=re.S)
    assert n==1,'isolated native XFL must resolve the current production AS2 library'
    profile.write_text(raw,encoding='utf-8')
    return {'directory':str(destination),'sourceFiles':len(source_files),
            'publishTarget':str(publish_target),
            'packagePaths':package_path,'native':'NOT_RUN'}

def run(output,with_xfl=False):
    start=time.monotonic();output=output.resolve()
    assert not output.is_relative_to(ROOT) or output.is_relative_to(ROOT/'tmp'),\
        'comparison outputs inside the repository must be under tmp/'
    output.mkdir(parents=True,exist_ok=True)
    builder=runpy.run_path(str(ROOT/BUILD));original=copy.deepcopy(builder['CONFIG'])
    config=builder['CONFIG'];cannon=original['bullets']['cannonball']
    name=original['namespace']+'/'+cannon['linkage'];owner=ROOT/original['owner']
    baseline,_=builder['generate']()
    assert builder['install'](baseline,check=True)==[],'current generated source must be current before comparison'
    raw={key:builder['xml_bytes'](value) for key,value in baseline.items()}
    rows=[];generated={}
    specs=[('area40',40,None),('area136',136,None),
           ('area40-blast-z120',40,120),('area40-blast-z360',40,360)]
    for label,size,z in specs:
        authored=copy.deepcopy(original);ball=authored['bullets']['cannonball']
        ball['hitbox']=[-size/2,-size/2,size/2,size/2]
        if z is not None:ball['explosion']['zRange']=z
        config.clear();config.update(authored)
        try:symbols,_=builder['generate']()
        finally:config.clear();config.update(original)
        bytes_={key:builder['xml_bytes'](value) for key,value in symbols.items()}
        other_changes=[key for key in raw if key!=name and raw[key]!=bytes_[key]]
        assert other_changes==[],(label,'only the selected cannonball source may differ',other_changes)
        destination=output/label;destination.mkdir(parents=True,exist_ok=True)
        xml_path=destination/'SBC穿刺铀制炮弹.xml';xml_path.write_bytes(bytes_[name])
        (destination/'assembly.json').write_text(json.dumps(authored,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        scripts=[e.text or '' for e in symbols[name].iter() if e.tag.split('}')[-1]=='script']
        radius=re.search(r'this\.sam4BallRadius\s*=\s*([\d.eE+-]+)',scripts[0])
        assert radius is not None
        row={'name':label,'phase':'area-only' if z is None else 'blast-z-only',
             'areaSize':size,'areaMatrix':area_matrix(symbols[name]),
             'physicalRadius':float(radius[1]),'explosion':ball['explosion'],
             'xml':str(xml_path),'xmlSha256':sha(bytes_[name]),
             'recipeSha256':sha(json.dumps(authored,ensure_ascii=False,sort_keys=True).encode()),
             'otherGeneratedSymbolDifferences':other_changes,
             'actionsSha256':sha('\n'.join(scripts).encode())}
        if with_xfl:row['nativeSource']=materialize(owner,destination/'native-xfl',name,bytes_[name])
        rows.append(row);generated[label]=symbols[name]
    assert without_area_matrix(generated['area40'])==without_area_matrix(generated['area136']),\
        'area-only pair must retain identical visual layers, frame scripts and every other attribute'
    for label in ('area40-blast-z120','area40-blast-z360'):
        assert area_matrix(generated[label])==area_matrix(generated['area40'])
        # The second phase changes only the authored blast range statement.
        normalize=lambda node:re.sub(rb'Z\xe8\xbd\xb4\xe6\x94\xbb\xe5\x87\xbb\xe8\x8c\x83\xe5\x9b\xb4 = [\d.eE+-]+;',
                                    b'Z_RANGE_TEST;',builder['xml_bytes'](node))
        assert normalize(generated[label])==normalize(generated['area40']),'blast phase changed more than Z range'
    source_paths=[BUILD,'tools/sam4-weapons-assets/assembly.json',
       'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/Sam4SbcProjectile.as',
       'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Collider/AABBCollider.as',
       'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as',
       'scripts/类定义/org/flashNight/arki/component/Damage/Sam4SbcDamageManager.as',
       'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4PierceDetonate.as']
    manifest={'schema':'cfn541-sbc-same-source-comparison.v1','variants':rows,
        'inputs':[{'path':p,'sha256':sha((ROOT/p).read_bytes())} for p in source_paths],
        'fixedFixture':{'stage':2,'basePower':1200,'rootScale':90,'start':[0,30],
                        'ground':100,'targetHalfSize':6,'targetHp':100000,
                        'pierceClass':'arena mercenary; both sizes can continue without an HP-policy terminal',
                        'planarBlastBounds':[-100,-100,100,100]},
        'native':'NOT_RUN','decision':'UNDECIDED: neither area is authorized by this comparison',
        'productionWrites':0,'swfWrites':0}
    manifest_path=output/'manifest.json'
    manifest_path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    execution=subprocess.check_output(['node',str(ROOT/'tools/issue541/test-sbc-collision-compare.cjs'),str(manifest_path)],
                                     cwd=ROOT,encoding='utf-8',timeout=120)
    result=json.loads(execution)
    result['generation']={'symbols':len(raw),'areaOnlyChanges':['cannonball area matrix'],
                          'blastOnlyChanges':['cannonball disappearance Z range'],
                          'materializedXfl':with_xfl}
    result['manifest']=str(manifest_path);result['elapsedSeconds']=round(time.monotonic()-start,3)
    (output/'comparison.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    return result

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output',type=Path,default=ROOT/'tmp/issue541-r7-collision')
    ap.add_argument('--materialize-xfl',action='store_true')
    args=ap.parse_args();print(json.dumps(run(args.output,args.materialize_xfl),ensure_ascii=False,indent=2))
if __name__=='__main__':main()
