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
    def controls(root):
        result=[]
        for layer in b.layers(root):
            for f in b.frames(layer):
                scripts=[s.text or '' for s in f.findall(b.N+'Actionscript/'+b.N+'script')]
                scripts=[s for s in scripts if '初始化'+row['mode']+'射击函数' not in s and 'PersistentGunMan.initialize' not in s]
                if scripts or f.get('soundName') or f.get('name'):
                    result.append((layer.get('name'),dict(f.attrib),scripts))
        return result
    check(controls(original)==controls(candidate),'all labels, reload commits/gates/audio retained '+row['mode'])
    direct={
        p.get('name') for l in b.layers(candidate) for f in b.frames(l) if int(f.get('index',0))==0
        for p in f.findall(b.N+'elements/'+b.N+'DOMSymbolInstance')}
    for role in ('nearHand','farHand','枪','holsterPrimary','holsterSecondary','nearShin','farFoot'):
        check(role in direct,'flat direct role '+role+' '+row['mode'])
    check(not any(p.get('name') in ('man2','upperBody','lowerBody') for p in candidate.iter(b.N+'DOMSymbolInstance')),'no added fixed-parent ancestry')
    check(sum(1 for s in candidate.iter(b.N+'script') if '_global.org.flashNight.arki.unit.UnitComponent.Routing.PersistentGunMan.initialize' in (s.text or ''))==1,'one first-frame adapter')
    guides=[l for l in b.layers(candidate) if l.get('name','').startswith('CFN107-author-')]
    check(len(guides)==row['authorGuideCount'],'one empty guide per script-written upper track')
    check(all(not list(g.iter(b.N+'Actionscript')) and all(p.get('libraryItemName')==b.GUIDE_SYMBOL
        for p in g.iter(b.N+'DOMSymbolInstance')) for g in guides),'guides carry no paper doll or callbacks')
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
