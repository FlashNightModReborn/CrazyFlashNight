#!/usr/bin/env python3
"""Exact source composition contracts and in-memory negative controls (not CS6)."""
from copy import deepcopy
from pathlib import Path
import hashlib
import importlib.util
import json
from unittest.mock import patch

SPEC=importlib.util.spec_from_file_location('persistent_builder',Path(__file__).with_name('build-persistent-assets.py'))
b=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(b)
checks=0;cases=[]
def check(value,label):
    global checks
    checks+=1
    if not value: raise AssertionError(label)

outputs,meta=b.build(b.ROOT)
expected_angles={
    '长枪':[[0,-20.089386281799293,21.613326140710488]],
    '手枪':[[0,-25.60184775425054,20.296831291895938]],
    '手枪2':[[0,-21.11300724957448,26.568957171898955]],
    '双枪':[[0,-30.356732043612325,17.26272704971674],[0,-18.827929217521447,26.320825456268096]]}
for p,data in outputs.items():check((b.ROOT/p).read_bytes()==data,'deterministic checked output '+str(p))
b.verify_linkages(b.ROOT,meta)
for row in meta:
    check(all(abs(a-bb)<1e-8 for actual,expected in zip(row['keyboardAngles'],expected_angles[row['mode']])
        for a,bb in zip(actual,expected)),'frozen authored rack angles are not assumed +/-30 '+row['mode'])
    original=b.read_symbol(b.ROOT,'移动射击动画层/'+row['mode']+'上身')
    candidate=b.ET.fromstring(outputs[Path(row['candidate'])],b.PARSER)
    plan=b.rt.events(original,{})
    check(row["reload"]["sections"]==plan["sections"] and row["reload"]["finish"]==plan["finish"], "same authored event sections")
    if row['mode']=="长枪":
        check([64,4] in row["reload"]["sounds"],'rifle rack retains the fourth audio-only frame')
        palette=b.ET.fromstring(outputs[b.LIB/(b.SOUND_SYMBOL+".xml")],b.PARSER)
        scripts=[(int(f.get("index",0)),s.text) for f in palette.iter(b.N+"DOMFrame")
                 for s in f.iter(b.N+"script")]
        check(scripts==[(0,"stop();")]+[(n-1,b.rt.CUES[n]) for n in range(2,7)],
              "one silent frame, then exactly five approved cue scripts")
        check(not any(f.get("soundName") for f in palette.iter(b.N+"DOMFrame")),
              "never mix a second timeline sound into the external palette")
    check(row["reload"]["sounds"]==plan["sounds"],"palette positions do not depend on build order")
    check(max(int(f.get("index"))+int(f.get("duration",1)) for f in candidate.iter(b.N+"DOMFrame"))==2, "static placement")
    check(not any("换弹" in (s.text or "") for s in candidate.iter(b.N+"script")), "no native reload script")
    check(b.rt.SOUNDS in [p.get("libraryItemName") for p in candidate.iter(b.N+"DOMSymbolInstance")], "sound bank")
    direct=[
        p.get('name') for l in b.layers(candidate) for f in b.frames(l) if int(f.get('index',0))==0
        for p in f.findall(b.N+'elements/'+b.N+'DOMSymbolInstance')]
    mode=row["mode"]
    lower,bind=b.lower_sources(b.ROOT)[:2]
    keys=[k for k in direct if k and not k.startswith("__author_") and k not in lower and k not in ("poseShadow","__reloadSounds")]
    if mode=="手枪2":
        # Independent donor key. The gun changes layers at the start of reload.
        tr=next(f for f in original.iter(b.N+"DOMFrame") if f.get("index")=="29"
                and any(o.get("name")=="枪" for o in f.iter(b.N+"DOMSymbolInstance")))
        expected=b.matrix(b.first_instance(tr))
        generated=outputs[b.PROFILE.with_name("GunReloadData.as")].decode("utf-8-sig")
        rows=generated.split('id=="h手枪2") rows=[',1)[1].split("];",1)[0].strip().splitlines()
        actual=list(map(float,rows[keys.index("枪")].strip().strip('",').split(',')[2:8]))
        check(all(abs(a-bb)<1e-5 for a,bb in zip(actual,expected)),"slot two still references the gun, not the swapped arm")
    poses=b.standing_rest(b.ROOT,mode,keys,lower,bind)
    check(len(poses)==3 and all(len(arms)==len(keys) and len(legs)==len(lower) for arms,legs in poses),
          "intact standing key count "+mode)
    low=dict(zip(keys,poses[1][0]))
    up=dict(zip(keys,poses[2][0]))
    # A rifle tucks the trigger hand while the support wrist lowers.
    check(low["nearHand"][4]<poses[0][0][keys.index("nearHand")][4] and
          low["farHand"][5]>poses[0][0][keys.index("farHand")][5],"hands draw in "+mode)
    check(poses[1][1]==poses[2][1],"breathing does not skate the legs "+mode)
    check(abs(up["枪"][5]-low["枪"][5])>0.5,"gun breath "+mode)
    if mode in ("手枪2","双枪"):
        other=low["枪2" if mode=="双枪" else "枪"]
        check(abs(low["farHand"][4]-other[4])<26 and other[4]-low["nearHand"][4]>100,
              "far pistol follows the far wrist and clears the belt "+mode)
    if mode in ("手枪","双枪"):
        check(abs(low["枪"][4]-low["nearHand"][4])<5,"primary grip "+mode)
    # XFL's first layer is frontmost. A downwards sweep crosses every near leg track.
    def in_front(front,back):
        check(max(map(direct.index,front))<min(map(direct.index,back)),
              'front to back '+row['mode']+' '+str(front)+' before '+str(back))
    near=('nearHand','nearFore','nearUpper','枪')
    leg=('holsterPrimary','nearShin','nearFoot','nearThigh')
    in_front(near,leg)
    in_front(leg,('pelvis',))
    in_front(('pelvis',),('body',))
    in_front(('body',),('farUpper',))
    if row['mode']=='双枪':
        offhand=('farHand','枪2')
        in_front(near+('head',),offhand)
        in_front(offhand,leg)
        in_front(('farHand',),('枪2',))
        in_front(('body',),('farFore',))
        in_front(('farFore',),('farUpper',))
    else:
        in_front(('body',),('farHand','farFore'))
    for role in ('nearHand','farHand','枪','holsterPrimary','holsterSecondary','nearShin','farFoot'):
        check(role in direct,'flat direct role '+role+' '+row['mode'])
    check(not any(p.get('name') in ('man2','upperBody','lowerBody') for p in candidate.iter(b.N+'DOMSymbolInstance')),'no added fixed-parent ancestry')
    check(sum(1 for s in candidate.iter(b.N+'script') if '_global.org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan.initialize' in (s.text or ''))==1,'one first-frame adapter')
    guides=[l for l in b.layers(candidate) if l.get('name','').startswith('CFN107-author-')]
    check(not guides and row["authorGuideCount"]==0, "no author guide reads")
    check(row["reloadTracks"]==len(keys),"one sampled track per live part")
cases.append({'name':'deterministic four source compositions and author contracts','status':'passed'})

real_read=b.read_symbol
def mutated(which,fn):
    def read(repo,name):
        root=deepcopy(real_read(repo,name))
        if name==which:fn(root)
        return root
    return read
def catch(name,call):
    rejected=False
    try:call()
    except (ValueError,KeyError,FileNotFoundError):rejected=True
    check(rejected,'negative control '+name);cases.append({'name':name,'status':'caught'})
def mutate_build(which,fn):
    with patch.object(b,'read_symbol',mutated(which,fn)):b.build(b.ROOT)
def remove_arm(root):
    for layer in list(b.layers(root)):
        if any(p.get('libraryItemName','').endswith('/右手') for p in layer.iter(b.N+'DOMSymbolInstance')):
            b.layers(root).remove(layer);return
catch('missing authored hand anchor',lambda:mutate_build('移动射击动画层/双枪上身',remove_arm))
def wrong_role(root):
    for p in root.iter(b.N+'DOMSymbolInstance'):
        if p.get('name')=='枪2':p.set('name','lostSecondary')
catch('missing secondary gun role',lambda:mutate_build('移动射击动画层/双枪上身',wrong_role))
def unknown_audio():
    source=b.read_symbol(b.ROOT,"移动射击动画层/长枪上身")
    cue=next(s for s in source.iter(b.N+"script") if s.text==b.rt.RACK_CUE)
    cue.text += "stop();"
    b.rt.events(source,{})
catch('unexpected additional audio code',unknown_audio)
def wrong_cue(root):
    next(s for s in root.iter(b.N+"script") if s.text==b.rt.CUES[5]).text=b.rt.CUES[6]
catch('same audio frame, wrong registered slot',lambda:mutate_build('移动射击动画层/手枪上身',wrong_cue))
def duplicate_cue(root):
    target=next(f for f in root.iter(b.N+"DOMFrame") if any(s.text==b.rt.CUES[2] for s in f.iter(b.N+"script")))
    target.set('soundName','sound/sound148.mp3')
catch('timeline audio and service cue on the same key',lambda:mutate_build('移动射击动画层/长枪上身',duplicate_cue))
def mixed_cue(root):
    script=next(s for s in root.iter(b.N+"script") if s.text==b.rt.CUES[5])
    script.getparent().append(deepcopy(script))
catch('duplicate actions on a palette key',lambda:mutate_build('移动射击动画层/双枪上身',mixed_cue))
def big_matrix(root):next(root.iter(b.N+'Matrix')).set('tx','100000000')
catch('out-of-bounds source matrix',lambda:mutate_build('移动射击动画层/双枪上身',big_matrix))
def wrong_reference(root):
    for p in root.iter(b.N+'DOMSymbolInstance'):
        if p.get('libraryItemName','').endswith('/头'):p.set('libraryItemName','主角肢体素材/不存在/头')
catch('wrong symbol path',lambda:mutate_build('移动射击动画层/双枪上身',wrong_reference))
catch('traversal source path',lambda:b.read_symbol(b.ROOT,'../../outside'))
def collision():
    idx=b.xfl.index_library(str(b.ROOT/b.LIB));idx['dup_lids'].append(('持枪容器-双枪','old','wrong'))
    with patch.object(b.xfl,'index_library',lambda root:idx):b.verify_linkages(b.ROOT,meta)
catch('duplicate linkage not hidden by last-wins index',collision)
def bad_tween(root):
    for f in root.iter(b.N+'DOMFrame'):
        if f.get('tweenType')=='motion':f.set('acceleration','50');return
catch('unsupported author easing rejects approximate bake',lambda:mutate_build('移动射击动画层/长枪-手枪2行走右腿',bad_tween))
print(json.dumps({'suite':'cfn-107-persistent-assets','passed':True,'checks':checks,'cases':cases,
    'outputs':{str(p):hashlib.sha256(data).hexdigest() for p,data in outputs.items()},
    'evidence':'Source-only deterministic composition. Native interpolation, child load/placement/layer and RSL reachability remain pending.'},ensure_ascii=False,indent=2))
