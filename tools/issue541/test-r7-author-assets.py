#!/usr/bin/env python3
"""R7 author recipe/audio positive cases and actual rejecting source-gate mutations."""
from pathlib import Path
import argparse, copy, hashlib, io, json, runpy, struct, subprocess, sys, tempfile, wave
import xml.etree.ElementTree as ET
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[2]
OLD='2a1f5239c930559e7883c95ef30dea3ab518cbc0'
BUILD='tools/sam4-weapons-assets/build.py'
N={'x':'http://ns.adobe.com/xfl/2008/'}
checks=0
rows=[]

def check(value,label):
    global checks
    assert value,label
    checks+=1

def reject(name,fn):
    try:fn()
    except (AssertionError,ValueError,FileNotFoundError) as exc:
        check(True,name);rows.append({'name':name,'status':'REJECTED','reason':str(exc)})
    else:raise AssertionError('mutation unexpectedly accepted: '+name)

def wav(samples,channels=1,rate=44100):
    pcm=b''.join(struct.pack('<h',(i*73)%4000-2000) for i in range(samples*channels))
    data=io.BytesIO()
    with wave.open(data,'wb') as w:
        w.setnchannels(channels);w.setsampwidth(2);w.setframerate(rate);w.writeframes(pcm)
    return data.getvalue(),pcm

def duplicate_interface(root,name):
    original=root.find('.//x:DOMSymbolInstance[@name="'+name+'"]',N)
    assert original is not None,'negative control must start from a real interface'
    for parent in root.iter():
        if original in list(parent):
            parent.append(copy.deepcopy(original));return
    raise AssertionError('negative control could not locate interface parent')

def run(candidate_only=False):
    builder=runpy.run_path(str(ROOT/BUILD))
    original=copy.deepcopy(builder['CONFIG'])
    validator=runpy.run_path(str(ROOT/'tools/issue541/check-assets-and-fixtures.py'))['validate_interfaces']
    symbols,report=builder['generate']()
    check(builder['install'](symbols,check=True)==[],'current author inputs regenerate current source')
    raw={name:builder['xml_bytes'](node) for name,node in symbols.items()}
    changed=[name for name,b in raw.items() if (ROOT/original['owner']/'LIBRARY'/(name+'.xml')).read_bytes()!=b]
    check(changed==[],'new explosion recipe keeps every default generated XML byte identical')
    counts=[validator(original,symbols.get)]
    variant=copy.deepcopy(original)
    for spec in variant['weapons'].values():
        for item in spec['variants']:
            if 'restoredPlacement' in item:
                placement=item['restoredPlacement']
                placement['muzzle']=[placement['muzzle'][0]+17.25,placement['muzzle'][1]-4.5]
                a,b,c,d,x,y=placement['animationMatrix']
                placement['animationMatrix']=[a*.9,b+.04,c-.03,d*.85,x+5,y-7]
    cannon=variant['bullets']['cannonball']
    cannon['hitbox']=[-68,-68,68,68] if cannon['hitbox']!=[-68,-68,68,68] else [-20,-20,20,20]
    cannon['explosion']={'kind':'普通爆炸','powerMultiplier':1.4,'fallbackPower':7500,'zRange':180}
    config=builder['CONFIG'];config.clear();config.update(variant)
    try:alternate,_=builder['generate']()
    finally:config.clear();config.update(original)
    counts.append(validator(variant,alternate.get))
    check(builder['xml_bytes'](alternate[original['namespace']+'/组件/球体'])==raw[original['namespace']+'/组件/球体'],
          'area change leaves authored sphere untouched')
    rows.append({'name':'nondefault four placements / alternate area / independent explosion recipe','status':'PASS',
                 'interfaceChecks':counts,'currentDefaultByteDifferences':changed})
    cannon_name=original['namespace']+'/'+cannon['linkage']
    def mutate_symbol(name,change):
        altered=dict(alternate);altered[name]=copy.deepcopy(alternate[name]);change(altered[name])
        return validator(variant,altered.get)
    first=variant['namespace']+'/'+variant['weapons']['RocketLauncher.svg']['variants'][0]['dressup']
    reject('stale historical muzzle after author edit',lambda:mutate_symbol(first,
        lambda root:root.find('.//x:DOMSymbolInstance[@name="枪口位置"]/x:matrix/x:Matrix',N).set('tx','309.6')))
    for interface in ('枪口位置','动画'):
        reject('duplicate weapon interface '+interface,lambda interface=interface:mutate_symbol(first,
            lambda root:duplicate_interface(root,interface)))
    reject('wrong emitted area matrix',lambda:mutate_symbol(cannon_name,
        lambda root:root.find('.//x:DOMSymbolInstance[@name="area"]/x:matrix/x:Matrix',N).set('a',str(cannon['hitbox'][2]-cannon['hitbox'][0]+1))))
    reject('duplicate collider interface',lambda:mutate_symbol(cannon_name,
        lambda root:duplicate_interface(root,'area')))
    reject('missing animation dependency',lambda:mutate_symbol(first,
        lambda root:root.find('.//x:DOMSymbolInstance[@name="动画"]',N).set('libraryItemName','missing/animation')))
    reject('wrong public wrapper linkage',lambda:mutate_symbol(first,
        lambda root:root.set('linkageIdentifier','wrong-wrapper')))
    def change_script(root,before,after):
        candidates=[e for e in root.iter() if e.tag.split('}')[-1]=='script' and before in (e.text or '')]
        assert len(candidates)==1,'negative control requires one real formula site'
        candidates[0].text=candidates[0].text.replace(before,after,1)
    reject('wrong emitted blast multiplier',lambda:mutate_symbol(cannon_name,
        lambda root:change_script(root,'* 1.4','* 1.5')))
    reject('wrong emitted blast fallback',lambda:mutate_symbol(cannon_name,
        lambda root:change_script(root,'|| 7500','|| 7501')))
    invalid=copy.deepcopy(variant);invalid['weapons']['RocketLauncher.svg']['variants'][0]['restoredPlacement']['animationMatrix']=[0,0,0,0,0,0]
    reject('singular author transform',lambda:validator(invalid,alternate.get))
    for key,value in [('powerMultiplier',float('nan')),('fallbackPower',-1),('zRange',float('inf'))]:
        invalid=copy.deepcopy(original);invalid['bullets']['cannonball']['explosion'][key]=value
        config.clear();config.update(invalid)
        try:reject('invalid explosion input '+key,lambda:builder['generate']())
        finally:config.clear();config.update(original)

    audio=runpy.run_path(str(ROOT/'tools/issue541/assemble-audio.py'))
    current=audio['current_sounds']()
    with tempfile.TemporaryDirectory(prefix='cfn541-audio-author-') as temporary:
        root=Path(temporary);owner=root/original['owner'];owner.mkdir(parents=True)
        (owner/'DOMDocument.xml').write_bytes((ROOT/original['owner']/'DOMDocument.xml').read_bytes())
        cfg={'schema':'cfn541-audio-inputs.v1','sounds':[]};expected={}
        for name,linkage,samples in [('charge-other.wav','Sam4CannonChargeFull',2567),('roll-other.wav','Sam4CannonRollLoop',6009)]:
            relative='fixtures/audio/'+name;path=root/relative;path.parent.mkdir(parents=True,exist_ok=True)
            data,pcm=wav(samples);path.write_bytes(data);expected[linkage]=pcm
            cfg['sounds'].append({'linkage':linkage,'path':relative})
        sounds=audio['current_sounds'](root=root,config=cfg);files=audio['generated_files'](root=root,config=cfg)
        check({s['linkage'] for s in sounds}==set(expected),'current stable linkages allow different editable source names')
        for s in sounds:
            check(s['pcm']==expected[s['linkage']],'nonhistorical PCM accepted without old hash lock')
            check(s['pcmSha256']!=next(x['pcmSha256'] for x in current if x['linkage']==s['linkage']),'positive waveform actually differs')
            check(files[owner/'bin'/(s['linkage']+'.dat')]==expected[s['linkage']],'authored PCM bytes reach native DAT exactly')
        for path,data in files.items():path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data)
        check(audio['generated_files'](root=root,config=cfg)==files,'alternate input source assembly is idempotent')
        bad=copy.deepcopy(cfg);bad['sounds'][0]['path']='fixtures/audio/missing.wav'
        reject('missing alternate sound source',lambda:audio['current_sounds'](root=root,config=bad))
        bad=copy.deepcopy(cfg);bad['sounds'][1]['linkage']=bad['sounds'][0]['linkage']
        reject('duplicate current sound linkage',lambda:audio['current_sounds'](root=root,config=bad))
        target=root/cfg['sounds'][0]['path'];valid=target.read_bytes()
        for channels,rate in [(2,44100),(1,22050)]:
            target.write_bytes(wav(80,channels,rate)[0])
            reject('unsupported PCM '+str((channels,rate)),lambda:audio['current_sounds'](root=root,config=cfg))
        target.write_bytes(valid)
        rows.append({'name':'alternate editable waveforms and paths','status':'PASS',
                     'sounds':[{k:s[k] for k in ('path','linkage','samples','seconds','pcmSha256')} for s in sounds]})
    if candidate_only:rows.append({'name':'historical matrix lock','status':'SKIPPED_HISTORY','ref':OLD})
    else:
        relative='tools/issue541/check-assets-and-fixtures.py'
        source=subprocess.check_output(['git','show',OLD+':'+relative],cwd=ROOT).decode()
        original_parse=ET.parse
        def parse(file,*args,**kwargs):
            if str(file)==str(ROOT/original['owner']/'LIBRARY'/(first+'.xml')):
                return ET.ElementTree(copy.deepcopy(alternate[first]))
            return original_parse(file,*args,**kwargs)
        with patch.object(ET,'parse',parse):
            reject('original candidate rejects a legal changed author matrix',
                   lambda:exec(compile(source,relative+'@'+OLD,'exec'),{'__file__':str(ROOT/relative),'__name__':'old_asset_gate'}))
        rows[-1].update(ref=OLD,scope='historical matrix assertion reproduction with current source inputs; not a full historical replay')
    output_check=subprocess.run([sys.executable,'-B','-X','utf8',str(ROOT/'tools/issue541/test-sbc-output-paths.py')],
                                cwd=ROOT,capture_output=True,text=True,encoding='utf-8',timeout=30)
    check(output_check.returncode==0,'SBC temporary native output guard regression: '+output_check.stdout+output_check.stderr)
    output_proof=json.loads(output_check.stdout)
    result={'suite':'issue541-r7-author-assets','status':'PASS','assertions':checks,'observations':rows,
            'outputPathRegression':output_proof,
            'native':'NOT_RUN','currentGeneratedSymbols':report['symbols'],'productionWrites':0,'swfWrites':0}
    return result

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--candidate-only',action='store_true');ap.add_argument('--output',type=Path);args=ap.parse_args()
    result=run(args.candidate_only);text=json.dumps(result,ensure_ascii=False,indent=2)
    if args.output:args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(text+'\n',encoding='utf-8')
    print(text)
if __name__=='__main__':main()
