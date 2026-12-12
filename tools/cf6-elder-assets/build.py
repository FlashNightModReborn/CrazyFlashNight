"""CF6 elder R7 human/robot rigs and a local, sequential transformation."""
from pathlib import Path
import argparse
import copy
import hashlib
import importlib.util
import json
import math
import sys
from lxml import etree as E

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
ARCHIVES = {key: ROOT/'flashswf/arts/new/Codex素材源稿'/name for key, name in
    [('human','CF6老头人形-R7'), ('robot','CF6老头机器人-R7'), ('phase','CF6老头变形-R2')]}
OWNER = ROOT/'flashswf/arts/new/Codex老头素材'
ANCHOR = 'Codex老头素材'
SHELL_LINKAGE = 'CF6老头坠落轰炸弹'
LINKS = {'human':'敌人-CF6老头人形', 'robot':'敌人-CF6老头机器人'}
LINKAGE = LINKS['human']
PREFIX = 'Codex/老头/'
NS = {'x':'http://ns.adobe.com/xfl/2008/'}
N = '{'+NS['x']+'}'
BEAM_ORIGINAL_WIDTH = 461.05
BEAM_CONTACT_WIDTH = 780.83
BEAM_ORIGINAL_LEFT = -230.5
PARSER = E.XMLParser(remove_blank_text=False, strip_cdata=False, resolve_entities=False)

def module(name, path):
    spec = importlib.util.spec_from_file_location(name,path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result

beam_motion = module('cf6_elder_beam_motion',HERE/'beam_motion.py')
fla_reader = module('cf6_elder_fla_reader', ROOT/'tools/swf-audit/issue364-depth-source-gate.py')
audio = module('cf6_audio_native',ROOT/'tools/cf6-audio/build.py')
common = module('elder_common', ROOT/'tools/cf6-manman-assets/build.py')
vector = module('elder_vector', ROOT/'tools/cf6-headbot-assets/vector.py')
contour = module('elder_contour', ROOT/'tools/cf6-headbot-assets/contour.py')
surface = module('elder_surface', HERE/'surface.py')
turn_r9 = module('elder_turn_r9', HERE/'turn_r9.py')
rear_r9 = module('elder_rear_r9', HERE/'rear_r9.py')
r10_head = module('elder_r10_head', HERE/'r10_head.py')
r10_legs = module('elder_r10_legs', HERE/'r10_legs.py')
r10_arms = module('elder_r10_arms', HERE/'r10_arms.py')
corpse = module('elder_corpse', ROOT/'tools/cf6-headbot-assets/corpse.py')
death = module('elder_death', ROOT/'tools/cf6-headbot-assets/robot_death.py')
native = common.native
for key, value in {'ROOT':ROOT,'HERE':HERE,'OWNER':OWNER,'ANCHOR':ANCHOR,'LINKAGE':LINKAGE,'PREFIX':PREFIX}.items():
    setattr(common,key,value)
native.OWNER, native.HERE = OWNER,HERE
native.MANIFEST_SCHEMA = 'cf6-elder.native-import.v1'
native.PROJECT_FILES = ('DOMDocument.xml',ANCHOR+'.xfl','PublishSettings.xml','MobileSettings.xml')
native.SHARED_HELPERS = {old:PREFIX+'CF7/'+old for old in native.SHARED_HELPERS}
H = native.SHARED_HELPERS
FORMS = {
    'human': {'root':975, 'stand':967, 'walk':968, 'hit':973, 'fall':974, 'death':974,
        'hitDurations':[12,13], 'canBeAirborne':True, 'ground':-12.35, 'parts':[*range(954,964),965,966], 'deathEnd':31,
        'actions': {'burst':{'id':970,'state':'空手攻击','hits':[13,21,29,37],'power':1,'damage':'物理'},
                    'stab':{'id':972,'state':'近战','hits':[7],'power':1,'damage':'物理'}}},
    'robot': {'root':1011, 'stand':990, 'walk':991, 'hit':1008, 'fall':1008, 'death':1010,
        'hitDurations':[12,13], 'canBeAirborne':False, 'ground':-11.4125, 'parts':list(range(977,990)), 'deathEnd':111,
        'actions': {'beam':{'id':994,'state':'空手攻击','hits':[29],'tailFrames':15,'power':3,'damage':'魔法','attribute':'波'},
                    'kicks':{'id':997,'state':'近战','hits':[9,26],'power':1,'damage':'物理'},
                    'slam':{'id':1007,'state':'重击','hits':[37],'power':18,'damage':'物理'},
                    'heavyBeam':{'id':19940,'anchorId':994,'totalFrames':106,'state':'蓄能重束','hits':[35,47,59,71],
                        'powers':[0.5,1,1.5,2],'damage':'魔法','attribute':'波','requiresAny':['debuff_cf6Elder:beam','ownRecentSlamHit']}}}
}

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

R8_BAKED = HERE / 'r8-baked'
WUREN_ZODIAC_ICONS = ROOT / 'flashswf/arts/new/雾人整合特效/LIBRARY/1.特效文件夹/12.星座轮盘/图标/十二星座图标.xml'
WUREN_ZODIAC_WHEEL = ROOT / 'flashswf/arts/new/雾人整合特效/LIBRARY/1.特效文件夹/12.星座轮盘/星盘/火象星盘.xml'
ZODIAC_SLICES = [
    (23, 36, 184.2, 22.9),   # 0: 白羊座 Aries
    (36, 51, 261.4, 40.0),   # 1: 金牛座 Taurus
    (51, 63, 318.7, 98.2),   # 2: 双子座 Gemini
    (63, 86, 332.3, 174.3),  # 3: 巨蟹座 Cancer
    (86, 107, 313.7, 249.4), # 4: 狮子座 Leo
    (107, 110, 259.2, 302.5),# 5: 处女座 Virgo
    (154, 157, 183.1, 325.2),# 6: 天秤座 Libra
    (110, 136, 110.0, 306.9),# 7: 天蝎座 Scorpio
    (136, 140, 55.2, 250.7), # 8: 射手座 Sagittarius
    (140, 154, 33.6, 172.1), # 9: 摩羯座 Capricorn
    (0, 11, 49.5, 93.2),     # 10: 水瓶座 Aquarius
    (11, 23, 106.4, 42.5),   # 11: 双鱼座 Pisces
]

def verify_inputs():
    for archive in ARCHIVES.values():
        for row in json.loads((archive/'archive-origin.json').read_text('utf8'))['members']:
            p = archive/row['path']
            assert p.stat().st_size == row['bytes'] and sha(p) == row['sha256'], str(p)

def build_inputs():
    paths = [HERE/'build.py', HERE/'ElderAI.as', HERE/'ElderTransform.as', HERE/'bayonet.svg',
        ROOT/'tools/cf6-headbot-assets/corpse.py', ROOT/'tools/cf6-headbot-assets/CorpseFragments.as',
        ROOT/'tools/cf6-headbot-assets/vector.py', ROOT/'tools/cf6-guard-assets/vector.py',
        ROOT/'tools/cf6-guard-assets/clipped_vector.py', ROOT/'tools/cf6-guard-assets/clip-vectors.ps1',
        ROOT/'tools/cf6-wings-assets/vector.py', ROOT/'tools/cf6-manman-assets/build.py',
        ROOT/'tools/cf6-zombie-assets/build.py', ROOT/'tools/gamma-echo-assets/build.py',
        ROOT/'tools/tesla-map-assets/native_vector/svg_to_xfl_legacy.py',
        ROOT/'tools/asset-metrology/xfl_geometry.py',
        ROOT/'flashswf/arts/new/Codex黑仔素材/PublishSettings.xml']
    paths += [a/'archive-origin.json' for a in ARCHIVES.values()]
    paths += [native.THINGS1/(old+'.xml') for old in sorted(H)]
    paths += death.input_paths()
    paths += sorted(R8_BAKED.glob('*.xml'))
    paths += [HERE/'beam_motion.py', HERE/'ElderBeam.as', ROOT/'tools/swf-audit/issue364-depth-source-gate.py', *sorted(beam_motion.ART.glob('*'))]
    paths += [WUREN_ZODIAC_ICONS, WUREN_ZODIAC_WHEEL]
    paths += [ROOT/'tools/cf6-headbot-assets/contour.py', HERE/'surface.py', HERE/'turn_r9.py', HERE/'rear_r9.py', *surface.PLATES.values()]
    paths += [HERE/'r10_head.py', HERE/'r10_legs.py', HERE/'r10_arms.py']
    return [{'path':p.relative_to(ROOT).as_posix(),'sha256':sha(p)} for p in paths]

def depth_layers(timeline, parts):
    layers = []
    for depth in sorted({int(d) for fr in timeline for d,r in fr.items() if r['id'] in parts},reverse=True):
        states = [fr.get(str(depth)) if fr.get(str(depth),{}).get('id') in parts else None for fr in timeline]
        frames, start = [],0
        while start < len(states):
            row,end = states[start],start+1
            visual = lambda value: None if value is None else (value['id'],value['matrix'],value.get('colorMult'),value.get('colorAdd'))
            while end < len(states) and visual(states[end]) == visual(row): end += 1
            elements = []
            if row is not None:
                inst = native.instance(parts[row['id']],matrix=row['matrix'])
                mult,add = row.get('colorMult',[256]*4),row.get('colorAdd',[0]*4)
                if mult != [256]*4 or add != [0]*4:
                    color = E.SubElement(E.SubElement(inst,N+'color'),N+'Color')
                    for i,channel in enumerate(('red','green','blue','alpha')):
                        color.set(channel+'Multiplier',native.num(mult[i]/256))
                        color.set(channel+'Offset',native.num(add[i]))
                elements.append(inst)
            frames.append(native.frame(start,end-start,elements)); start=end
        layers.append(native.layer('原始深度_'+str(depth),frames))
    return layers

def make_body(name, timeline, parts, events=None, hits=None):
    count=len(timeline)
    return native.symbol(name,[native.make_sparse_layer('CF7控制',count,events or {}),
        native.layer('身体内部时钟',[native.frame(0,count,[native.instance(PREFIX+'行为驱动',symbol_type='movie clip',
            name='elderBodyDriver',script='onClipEvent(enterFrame){_parent._parent.elderBodyTick(_parent);}')])]),
        native.make_sparse_layer('真实攻击区域',count,hits or {}),*depth_layers(timeline,parts),
        native.layer('身体内接地阴影',[native.frame(0,count,[native.instance(PREFIX+'接地阴影',symbol_type='movie clip',name='elderShadow')])])],symbol_type='movie clip')

def make_r8_body(name, form, act_id, count, events=None, hits=None, top_layers=None):
    r8_root = E.parse(str(R8_BAKED / f'act__{form}__{act_id}.xml'), PARSER).getroot()
    vis_layers = [copy.deepcopy(l) for l in r8_root.findall('x:timeline/x:DOMTimeline/x:layers/x:DOMLayer', NS)]
    return native.symbol(name, [
        *(top_layers or []),
        native.make_sparse_layer('CF7控制', count, events or {}),
        native.layer('身体内部时钟', [native.frame(0, count, [native.instance(PREFIX+'行为驱动', symbol_type='movie clip',
            name='elderBodyDriver', script='onClipEvent(enterFrame){_parent._parent.elderBodyTick(_parent);}')])]),
        native.make_sparse_layer('真实攻击区域', count, hits or {}),
        *vis_layers,
        native.layer('身体内接地阴影', [native.frame(0, count, [native.instance(PREFIX+'接地阴影', symbol_type='movie clip', name='elderShadow')])])
    ], symbol_type='movie clip')

# Part 986 is the visible cannon fist. Its outer knuckle/barrel plane is
# x=154; y=4 is the center of that plane in the immutable R7 native part.
SLAM_MUZZLE_LOCAL = (154.0, 4.0)

def slam_muzzle_layer(count, driver, act_id='1007'):
    source = E.parse(str(R8_BAKED/f'act__robot__{act_id}.xml'), PARSER)
    poses = {}
    for frame in source.findall('.//x:DOMFrame', NS):
        start, duration = int(frame.get('index', '0')), int(frame.get('duration', '1'))
        for item in frame.findall('./x:elements/x:DOMSymbolInstance', NS):
            if item.get('libraryItemName') != PREFIX+'分件/986':
                continue
            node = item.find('./x:matrix/x:Matrix', NS)
            m = [float(node.get(k, '1' if k in ('a', 'd') else '0')) for k in ('a','b','c','d','tx','ty')]
            tip_x, tip_y = SLAM_MUZZLE_LOCAL
            m[4] += m[0]*tip_x + m[2]*tip_y
            m[5] += m[1]*tip_x + m[3]*tip_y
            for f in range(start, min(count, start+duration)):
                if f in poses:
                    raise ValueError('Ambiguous slam cannon pose at frame '+str(f+1))
                poses[f] = {'elements':[native.instance(driver, matrix=m,
                    symbol_type='movie clip', name='elderSlamMuzzle')]}
    if set(poses) != set(range(count)):
        raise ValueError('Slam muzzle must follow every authored cannon frame')
    return native.make_sparse_layer('拳头炮口挂点', count, poses)

def art_part(form, cid):
    name = PREFIX + '分件/' + str(cid)
    part = vector.NativePart(ARCHIVES[form]/'parts'/f'{cid}.svg', name, (0, 0))
    surface.apply(part, form, cid)
    converted, report = part.build()
    surface.grade(converted[name], cid)
    report['nativeContours'] = contour.reduce_symbol(converted[name])
    return converted, report


def sweep_motion():
    """Compose visual tracks over a fresh copy of the original 205 poses."""
    data = beam_motion.load()
    for track in (r10_legs, r10_arms, r10_head):
        track.apply(data['frames'])
    return data


def build_symbols():
    verify_inputs()
    timelines={k:json.loads((a/'reference/timelines.json').read_text('utf8')) for k,a in ARCHIVES.items()}
    result,parts,stats=native.clone_shared_helpers(),{},[]
    result[PREFIX+'接地阴影']=native.symbol(PREFIX+'接地阴影',[native.layer('接地更新',[native.frame(script='''elderGround={x:0,y:0};
updateElderShadow=function():Void {
    var body:MovieClip=this._parent,unit:MovieClip=body._parent;
    var visible:Boolean=_root.是否阴影==true;
    if(this._visible!=visible)this._visible=visible;
    if(isNaN(unit.Z轴坐标))return;
    var p:Object=this.elderGround;p.x=unit._x;p.y=unit.Z轴坐标;
    unit._parent.localToGlobal(p);body.globalToLocal(p);
    this._x=p.x;this._y=p.y;
    this._xscale=7000/body._xscale;this._yscale=1400/body._yscale;
    this._rotation=-body._rotation+(unit._xscale<0?unit._rotation:-unit._rotation);
};
onEnterFrame=updateElderShadow;updateElderShadow();stop();''',elements=[native.instance(H['Symbol 2'])])])],symbol_type='movie clip')

    for form,spec in FORMS.items():
        for cid in spec['parts']:
            name=PREFIX+'分件/'+str(cid)
            converted,report=art_part(form,cid)
            for key,item in converted.items():
                if key in result: assert native.xml_bytes(result[key])==native.xml_bytes(item),key
            result.update(converted);parts[cid]=name;stats.append({'id':cid,'kind':'surface-r9',**report})
    # A small shared CF6 bayonet was still a bitmap in the authoring handoff.
    # Its original silhouette/registration is retained in this explicit native redraw.
    converted,report=vector.original_effect(HERE/'bayonet.svg',PREFIX+'分件/484',(0,0))
    result.update(converted);parts[484]=PREFIX+'分件/484';stats.append({'id':484,'kind':'native-bayonet',**report})
    for archive,ids in [(ARCHIVES['robot'],[903,993,996,*range(999,1007)]),
                        (ARCHIVES['phase'],[*range(1994,2004)])]:
        for cid in ids:
            name=PREFIX+'原始特效/'+str(cid)
            converted,report=vector.original_effect(archive/'reference/shapes'/f'{cid}.svg',name,(0,0))
            result.update(converted);parts[cid]=name;stats.append({'id':cid,'kind':'original-vector',**report})
    for ext_file in sorted(R8_BAKED.glob('ext__*.xml')):
        ext_root = E.parse(str(ext_file), PARSER).getroot()
        result[ext_root.get('name')] = ext_root
    driver=PREFIX+'行为驱动'
    result[driver]=native.symbol(driver,[native.layer('停止',[native.frame(script='stop();')])],symbol_type='movie clip')
    def g_inst(lib_name,matrix,first_frame=0,alpha_mult=None):
        inst=native.instance(lib_name,matrix=matrix,symbol_type='graphic',alpha_mult=alpha_mult)
        if first_frame>0:inst.set('firstFrame',str(first_frame))
        return inst

    wuren_target=PREFIX+'特效/雾人/目标'
    wuren_shell=PREFIX+'特效/雾人/巨型穿刺能量子弹'
    wuren_quake=PREFIX+'特效/雾人/强震地'
    wuren_blue_cannon=PREFIX+'特效/雾人/蓝色炮击'
    wuren_blue_burst=PREFIX+'特效/雾人/蓝芒强击'
    zodiac_sign_name=PREFIX+'特效/雾人/十二星座单图标'
    zodiac_wheel_base_name=PREFIX+'特效/雾人/星盘底图'
    zodiac_wheel_mc_name=PREFIX+'特效/雾人/星盘转轮'
    zodiac_template_name=PREFIX+'特效/黄道星盘模板'
    zodiac_src_root=E.parse(str(WUREN_ZODIAC_ICONS),PARSER).getroot()
    zodiac_raw_shapes=zodiac_src_root.findall('.//x:DOMShape',NS)
    def shift_shapes(shapes,tx_val,ty_val):
        out=[]
        for sh in shapes:
            c=copy.deepcopy(sh)
            mel=c.find('x:matrix/x:Matrix',NS)
            if mel is None:
                mel=E.SubElement(E.SubElement(c,N+'matrix'),N+'Matrix')
            orig_tx=float(mel.get('tx','0'))
            orig_ty=float(mel.get('ty','0'))
            mel.set('tx',native.num(orig_tx+tx_val))
            mel.set('ty',native.num(orig_ty+ty_val))
            out.append(c)
        return out
    zodiac_sign_frames={}
    for h_idx,(s_i,e_i,cx,cy) in enumerate(ZODIAC_SLICES):
        zodiac_sign_frames[h_idx]={'elements':shift_shapes(zodiac_raw_shapes[s_i:e_i],-cx,-cy)}
    result[zodiac_sign_name]=native.symbol(zodiac_sign_name,[
        native.make_sparse_layer('控制',12,{0:{'script':'stop();'}}),
        native.make_sparse_layer('星座图标',12,zodiac_sign_frames),
    ],symbol_type='movie clip')
    wheel_src_root=E.parse(str(WUREN_ZODIAC_WHEEL),PARSER).getroot()
    wheel_shapes=[copy.deepcopy(sh) for sh in wheel_src_root.findall('.//x:DOMShape',NS)]
    result[zodiac_wheel_base_name]=native.symbol(zodiac_wheel_base_name,[
        native.layer('星盘底',[native.frame(0,1,wheel_shapes)]),
    ],symbol_type='graphic')
    def tinted_inst(lib_name,matrix,symbol_type='movie clip',name=None,rgba_mult=(1,1,1,1),rgba_off=(0,0,0,0)):
        inst=native.instance(lib_name,matrix=matrix,symbol_type=symbol_type,name=name)
        color=E.SubElement(E.SubElement(inst,N+'color'),N+'Color')
        for idx,ch in enumerate(('red','green','blue','alpha')):
            color.set(ch+'Multiplier',native.num(rgba_mult[idx]))
            color.set(ch+'Offset',native.num(rgba_off[idx]))
        return inst
    result[zodiac_wheel_mc_name]=native.symbol(zodiac_wheel_mc_name,[
        native.layer('星盘与星座环',[native.frame(0,1,[
            tinted_inst(zodiac_wheel_base_name,(0.85,0,0,0.85,0,0),symbol_type='graphic',rgba_mult=(1,0.82,0.32,0.78)),
        ])]),
    ],symbol_type='movie clip')
    elem_tints=[(1.0,0.52,0.22,0.88),(1.0,0.28,0.55,0.88),(0.25,0.95,1.0,0.88),(1.0,0.86,0.32,0.88)]
    zodiac_house_badges=[
        tinted_inst(zodiac_sign_name,(0.38,0,0,0.38,round(math.cos(h*math.pi/6)*130,2),round(math.sin(h*math.pi/6)*92,2)),
            symbol_type='movie clip',name=f'sign{h}',rgba_mult=elem_tints[h%4])
        for h in range(12)
    ]
    result[zodiac_template_name]=native.symbol(zodiac_template_name,[
        native.make_sparse_layer('控制',2,{0:{'script':'stop();'}}),
        native.make_sparse_layer('当前发射星座主显',2,{1:{'elements':[
            tinted_inst(zodiac_sign_name,(0.85,0,0,0.85,0,0),symbol_type='movie clip',name='activeSign',rgba_mult=(1,0.92,0.45,0.95),rgba_off=(30,20,0,0)),
            tinted_inst(zodiac_sign_name,(0.65,0,0,0.65,0,-138),symbol_type='movie clip',name='bannerSign',rgba_mult=(0.55,1.0,1.0,0.98),rgba_off=(40,40,40,0)),
        ]}}),
        native.make_sparse_layer('十二宫星座徽章',2,{1:{'elements':zodiac_house_badges}}),
        native.make_sparse_layer('星盘外环',2,{1:{'elements':[
            native.instance(zodiac_wheel_mc_name,matrix=(1.0,0,0,0.72,0,0),symbol_type='movie clip',name='wheelArt'),
        ]}}),
    ],symbol_type='movie clip')
    antiair_fx_name=PREFIX+'特效/蓄力对空光束'
    aa_frames={}
    for f in range(14):
        alpha=1.0 if f<10 else max(0.15,1.0-0.2*(f-9))
        els=[
            g_inst(wuren_blue_burst,matrix=(1.1,0,0,1.1,0,-65),first_frame=min(23,f*2),alpha_mult=alpha),
            g_inst(wuren_shell,matrix=(0,-2.2,1.8,0,0,-85-f*26),first_frame=min(17,f*2),alpha_mult=alpha),
        ]
        if f<10:
            els.insert(0,g_inst(wuren_blue_cannon,matrix=(1.15,0,0,1.35,0,0),first_frame=min(9,f),alpha_mult=alpha))
        aa_frames[1+f]={'elements':els}
    result[antiair_fx_name]=native.symbol(antiair_fx_name,[
        native.make_sparse_layer('控制',15,{0:{'script':'stop();'}}),
        native.make_sparse_layer('对空光束与炮口光',15,aa_frames),
    ],symbol_type='movie clip')
    bomb_fx_name=PREFIX+'特效/坠落轰炸弹'
    lock_frames={}
    for f in range(12):
        lock_frames[1+f]={'elements':[
            g_inst(wuren_target,matrix=(1.15,0,0,0.44,-128,-49),first_frame=f),
        ]}
    shell_frames={}
    for s in range(12):
        lock_frames[13+s]={'elements':[
            g_inst(wuren_target,matrix=(1.15,0,0,0.44,-128,-49),first_frame=min(22,12+s)),
        ]}
        ratio=(s+1)/12.0
        head_y=-520.0*(1.0-ratio)-20.0
        shell_frames[13+s]={'elements':[
            g_inst(wuren_shell,matrix=(0,2.5,-1.9,0,0,head_y),first_frame=min(17,1+s)),
            g_inst(wuren_blue_burst,matrix=(0.75,0,0,0.75,0,head_y+40),first_frame=min(23,s*2)),
        ]}
    blast_frames={}
    for e in range(10):
        if e<5:
            lock_frames[25+e]={'elements':[
                g_inst(wuren_target,matrix=(1.15,0,0,0.44,-128,-49),first_frame=22,alpha_mult=max(0.08,0.72-0.15*e)),
            ]}
        q_scale=2.2+0.1*e
        b_scale=1.25+0.06*e
        alpha=1.0 if e<7 else max(0.12,1.0-0.28*(e-6))
        blast_frames[25+e]={'elements':[
            g_inst(wuren_quake,matrix=(q_scale,0,0,q_scale,-12,-14),first_frame=min(14,e),alpha_mult=alpha),
            g_inst(wuren_blue_burst,matrix=(b_scale,0,0,b_scale,0,-10),first_frame=min(23,e*2),alpha_mult=alpha),
        ]}
    zodiac_target_frames={1:{'duration':28,'elements':[
        tinted_inst(zodiac_sign_name,(0.75,0,0,0.35,-6.7,-0.9),symbol_type='movie clip',name='zodiacSign',rgba_mult=(0.45,1.0,1.0,0.92),rgba_off=(40,60,80,0)),
    ]}}
    result[bomb_fx_name]=native.symbol(bomb_fx_name,[
        native.make_sparse_layer('控制',35,{0:{'script':'stop();'}}),
        native.make_sparse_layer('地面爆破冲击',35,blast_frames),
        native.make_sparse_layer('天降光束弹',35,shell_frames),
        native.make_sparse_layer('星座靶标图标',35,zodiac_target_frames),
        native.make_sparse_layer('地面预警靶标',35,lock_frames),
    ],symbol_type='movie clip', linkage=SHELL_LINKAGE, export_first_frame=True)
    roots={}
    for form,spec in FORMS.items():
        timeline=timelines[form]
        source=json.loads((ARCHIVES[form]/'reference/manifest.json').read_text('utf8'))['roots'][0]
        offsets={r['body']['id']:r['body']['matrix'] for r in source['labels'] if r['body']}
        names={sid:PREFIX+form+'/动作/'+str(sid) for sid in {spec['stand'],spec['walk'],spec['hit'],spec['fall'],spec['death'],*[a['id'] for a in spec['actions'].values()]}}
        for sid in [spec['stand'],spec['walk']]:
            result[names[sid]]=make_r8_body(names[sid],form,str(sid),len(timeline[str(sid)]),
                {0:{'script':'elderMode="idle";stop();'},4:{'script':'if(_parent.状态=="拾取" || _parent.状态=="躲闪")_parent.动画完毕();'}})
        if form=='human':
            run_name = PREFIX+'human/动作/跑步'
            result[run_name] = make_r8_body(run_name,'human','跑步',24,
                {0:{'script':'elderMode="idle";stop();'},4:{'script':'if(_parent.状态=="拾取" || _parent.状态=="躲闪")_parent.动画完毕();'}})
        action_durations={}
        for action,a in spec['actions'].items():
            if action=='heavyBeam':
                action_durations[action]=a['totalFrames']
                result[names[a['id']]]=beam_motion.heavy_body(native,result,names[a['id']],parts,H['Symbol 195'],sweep_motion())
                turn = result[PREFIX+'重束/转面画稿']
                plate_path = beam_motion.ART/'turn-plates.svgz'
                surface.update_turn_colors(turn, plate_path)
                keys = turn_r9.keys_from(plate_path)
                turn_r9.apply(turn, keys, beam_motion.ART/'turn-r9.svg', native)
                r10_head.apply_art(turn, keys, beam_motion.ART/'turn-r10-head.svg', turn_r9)
                rear_r9.apply(result[rear_r9.CORE], beam_motion.ART/'rear.svg', native, turn_r9)
                continue
            frames=copy.deepcopy(timeline[str(a['id'])]);hits={}
            if 'tailFrames' in a:
                last=a['hits'][-1];tail=frames[last:];count=a['tailFrames']
                assert 2<=count<=len(tail)
                # Keep the authored shot and both recovery endpoints; resample only the return motion.
                frames=frames[:last]+[copy.deepcopy(tail[round(i*(len(tail)-1)/(count-1))]) for i in range(count)]
            if action=='beam':
                length_scale=BEAM_CONTACT_WIDTH/BEAM_ORIGINAL_WIDTH
                for fr in frames:
                    for row in fr.values():
                        if row['id']==993:
                            m=row['matrix']
                            # Extend along the existing beam axis while preserving its authored muzzle end.
                            shift=BEAM_ORIGINAL_LEFT*(1-length_scale)
                            m[4]+=m[0]*shift;m[5]+=m[1]*shift
                            m[0]*=length_scale;m[1]*=length_scale
            action_durations[action]=94 if action=='burst' else (71 if action=='slam' else len(frames))
            for f in a['hits']:
                if action=='burst':
                    # Original CF6 control 359 sits at ground level. The visible
                    # muzzle flash 506 supplies the actual barrel endpoint.
                    m=next(r['matrix'] for r in frames[f-1].values() if r['id']==506)
                    matrix=(1,0,0,1,m[4],m[5]);helper=driver
                elif action=='beam':
                    m=next(r['matrix'] for r in frames[f-1].values() if r['id']==993)
                    matrix=(BEAM_CONTACT_WIDTH/25,0,0,32/25,m[4],m[5]);helper=H['Symbol 195']
                else:
                    m=next(r['matrix'] for r in frames[f-1].values() if r['id']==290)
                    # CF6's ground-only probe becomes a vertical CF7 contact box.
                    height=160 if action=='slam' else (140 if action=='kicks' else 90)
                    matrix=(66*abs(m[0])/25,0,0,height/25,m[4],-10 if action=='slam' else (-45 if action=='kicks' else -35))
                    helper=H['Symbol 195']
                hits[f-1]={'elements':[native.instance(helper,matrix=matrix,symbol_type='movie clip',name='攻击点',
                    alpha_mult=0,script='onClipEvent(load){elderToken=_parent.elderToken;elderHitFrame=_parent._currentframe;_parent._parent.elderStrike(_parent,this);}')]}
            if action=='burst':
                r8_burst_root=E.parse(str(R8_BAKED/'act__human__970.xml'),PARSER).getroot()
                gun_mats={}
                for df in r8_burst_root.findall('.//x:DOMFrame',NS):
                    idx=int(df.get('index','0'));dur_f=int(df.get('duration','1'))
                    for inst in df.findall('.//x:DOMSymbolInstance',NS):
                        if inst.get('libraryItemName')=='Codex/老头/分件/965':
                            mel=inst.find('x:matrix/x:Matrix',NS)
                            mat=(float(mel.get('a','1')),float(mel.get('b','0')),float(mel.get('c','0')),float(mel.get('d','1')),float(mel.get('tx','0')),float(mel.get('ty','0')))
                            for fi in range(idx,idx+dur_f):gun_mats[fi]=mat
                for rf in (63,65,68,70):
                    gm=gun_mats[rf-1]
                    mx=round(gm[4]+gm[0]*(-317.011056)+gm[2]*0.730554,2)
                    my=round(gm[5]+gm[1]*(-317.011056)+gm[3]*0.730554,2)
                    hits[rf-1]={'elements':[native.instance(driver,matrix=(1,0,0,1,mx,my),symbol_type='movie clip',name='攻击点',
                        alpha_mult=0,script='onClipEvent(load){elderToken=_parent.elderToken;elderHitFrame=_parent._currentframe;_parent._parent.elderStrike(_parent,this);}')]}
                events={
                    0:{'name':'射击','label_type':'name','script':'elderMode="attack";if(_parent.elderPendingBurstSubmode=="retreat_burst"){_parent.elderPendingBurstSubmode="";gotoAndStop(55);}else{_parent.elderBeginAttack(this,"burst");stop();}'},
                    52:{'script':'_parent.elderFinishAttack(this);stop();'},
                    54:{'name':'后撤射击','label_type':'name','script':'elderMode="attack";_parent.elderBeginAttack(this,"retreat_burst");stop();'},
                    93:{'script':'_parent.elderFinishAttack(this);stop();'}}
                result[names[a['id']]]=make_r8_body(names[a['id']],form,str(a['id']),94,events,hits)
            else:
                dur=action_durations[action]
                events={0:{'script':'elderMode="attack";_parent.elderBeginAttack(this,"'+action+'");stop();'},
                    dur-1:{'script':'_parent.elderFinishAttack(this);stop();'}}
                result[names[a['id']]]=make_r8_body(names[a['id']],form,str(a['id']),dur,events,hits,
                    top_layers=[slam_muzzle_layer(dur, driver, str(a['id']))] if form=='robot' and action in ('slam','kicks') else None)
        if form=='robot':
            beam_motion.ordinary_fade(result[names[994]])
        first_hit,second_hit=spec['hitDurations']
        hit_events={0:{'name':'a0','label_type':'name','script':'elderMode="hit";stop();'},
            first_hit:{'name':'a1','label_type':'name','script':'elderMode="hit";stop();'},
            first_hit-1:{'script':'_parent.动画完毕();'},first_hit+second_hit-1:{'script':'_parent.动画完毕();'}}
        result[names[spec['hit']]]=make_r8_body(names[spec['hit']],form,str(spec['hit']),len(timeline[str(spec['hit'])]),hit_events)
        if form=='human':
            result[names[974]]=make_r8_body(names[974],'human','974',82,{
                0:{'script':'elderMode=_parent.hp>0?"fall":"death";stop();'},
                28:{'script':'if(_parent.hp<=0){_parent.死亡检测({noCorpse:true});stop();}'},
                81:{'script':'_parent.倒地=false;_parent.动画完毕();'}})
        else:
            result[names[1010]]=make_body(names[1010],timeline['1010'][:31]+[{} for _ in range(80)],parts,{
                0:{'script':'elderMode="death";_parent.elderCancelAttack();_parent.cf6ArmRobotDeath(this,32);stop();'},
                15:{'script':'_parent.elderDeathFx(1);'},31:{'script':'_parent.elderDeathFx(2);'},
                110:{'script':'_parent.cf6FinishCorpse(this);stop();'}})
            result[names[1010]].find('x:timeline/x:DOMTimeline/x:layers',NS).insert(0,
                corpse.fragment_layer(native,result,{cid:parts[cid] for cid in spec['parts']},
                    timeline['1010'][31],PREFIX+'robot/尸体碎片',31,111))
            death_matrix=list(offsets[1010]);death_matrix[5]+=spec['ground']
            death.add(native,result,PREFIX,names[1010],death_matrix,32,111,H['Symbol 195'])
        airborne_name=None
        if spec['canBeAirborne']:
            airborne_name=PREFIX+form+'/动作/击飞姿势'
            result[airborne_name]=make_body(airborne_name,[timeline[str(spec['fall'])][0]],parts,
                {0:{'script':'elderMode="air";stop();'}})
        def body(sid,script=None,override_name=None):
            source_sid=spec['actions']['heavyBeam']['anchorId'] if sid==19940 else sid
            m=list(offsets[source_sid]);m[5]+=spec['ground']
            return native.instance(override_name or names[sid],matrix=m,symbol_type='movie clip',name='man',script=script)
        state_rows=[(0,1,'空手站立',spec['stand']),(9,9,'空手行走',spec['walk']),
            (19,19,'空手跑',spec['walk']),(29,29,'空手跳',spec['fall']),
            (37,37,'近战',spec['actions']['stab' if form=='human' else 'kicks']['id']),
            (41,41,'空手攻击',spec['actions']['burst' if form=='human' else 'beam']['id']),
            (51,51,'重击',spec['actions']['stab' if form=='human' else 'slam']['id']),
            (61,61,'拾取',spec['stand']),(71,71,'躲闪',spec['stand']),
            (81,81,'被击',spec['hit']),(91,91,'击倒',spec['fall']),
            (101,101,'倒地',spec['fall']),(111,111,'被投',spec['fall']),
            (121,121,'血腥死',spec['death'])]
        if form=='robot':state_rows.insert(7,(56,56,'蓄能重束',19940))
        labels={label:{'name':state,'label_type':'name'} for _,label,state,_ in state_rows}
        labels[141]={'name':'变身','label_type':'name'};labels[151]={'name':'消失','label_type':'name'}
        bodies={}
        for i,(index,label,state,sid) in enumerate(state_rows):
            end=state_rows[i+1][0] if i+1<len(state_rows) else 141
            script='onClipEvent(load){gotoAndStop("a"+random(2));}' if state=='被击' else None
            override_name=None
            if form=='human' and state=='空手跑':
                override_name=PREFIX+'human/动作/跑步'
            elif form=='human' and state=='空手攻击':
                script='onClipEvent(load){if(_parent.elderPendingBurstSubmode=="retreat_burst"){_parent.elderPendingBurstSubmode="";gotoAndStop(55);}}'
            if spec['canBeAirborne']:
                if state=='击倒':
                    script='onClipEvent(load){_parent.elderCancelAttack();_parent.击飞浮空();}'
                    override_name=airborne_name
                elif state=='倒地':
                    script='onClipEvent(load){_parent.elderCancelAttack();_parent.击飞倒地();}'
                elif state=='被投':override_name=airborne_name
            bodies[index]={'duration':end-index,'elements':[body(sid,script,override_name)]}
        if form=='human':
            phase_name=PREFIX+'变身/角色演出'
            # Preserve all local body substitutions through f93. The subsequent
            # full-screen zoom, protagonist portrait and scene goto are not unit AI.
            result[phase_name]=make_body(phase_name,timelines['phase']['2008'][:93],parts,{
                0:{'script':'elderMode="phase";_parent.elderBeginTransform(this);stop();'},
                92:{'script':'_parent.elderSpawnRobot(this);stop();'}})
            bodies[141]={'duration':10,'elements':[native.instance(phase_name,
                matrix=(2/3,0,0,2/3,0,-133.325*2/3),symbol_type='movie clip',name='man')]}
        else: bodies[141]={'duration':10,'elements':[body(spec['stand'])]}
        init='''x轴攻击范围=0;y轴攻击范围=30;x轴保持距离=340;攻击欲望=3;命中率=30;
女_攻击呐喊_库=[];女_中招呐喊_库=[];女_击倒呐喊_库=[];
初始化敌人模板=_root.初始化敌人模板;初始化敌人模板();
elderForm="'''+form+'";\n'
        runtime_actions={key:{'totalFrames':action_durations[key],**{k:v for k,v in action.items() if k in ('state','hits','power','powers')}}
                         for key,action in spec['actions'].items()}
        if form=='human':
            runtime_actions['retreat_burst']={'totalFrames':94,'state':'空手攻击','hits':[63,65,68,70],'power':1}
        init+='elderActions={'+','.join(key+':{'+','.join(k+':'+json.dumps(v,ensure_ascii=False,separators=(',',':')) for k,v in action.items())+'}' for key,action in runtime_actions.items())+'};\n'
        init+=(HERE/'ElderAI.as').read_text('utf-8-sig')
        if form=='robot':
            beam_data=beam_motion.load()
            init+='\nelderBeamBanks='+json.dumps(beam_data['banks'],separators=(',',':')).replace('"','')+';'
            init+='\nelderBeamChargeSource='+json.dumps(beam_data['chargeSource'][:34],separators=(',',':'))+';\n'
            init+=(HERE/'ElderBeam.as').read_text('utf-8-sig')
        init+='\n'+(ROOT/'tools/cf6-headbot-assets/CorpseFragments.as').read_text('utf-8-sig')
        if form=='robot':init+='\n'+(ROOT/'tools/cf6-headbot-assets/RobotDeath.as').read_text('utf-8-sig')
        if form=='human':init+='\n'+(HERE/'ElderTransform.as').read_text('utf-8-sig')
        name=PREFIX+LINKS[form];roots[form]=name
        result[name]=native.symbol(name,[
            native.make_sparse_layer('状态标签',156,labels),
            native.make_sparse_layer('初始化与消失',156,{0:{'script':init},1:{'script':'this.swapDepths(this._y);'},
                151:{'script':'this.elderRetired=true;this.__elderBypassPhaseLock=true;this.elderPhaseFloorHp=0;hp=0;elderCancelAttack();'}}),
            native.make_sparse_layer('私有行为',156,{0:{'duration':121,'elements':[native.instance(driver,symbol_type='movie clip',
                name='elderDriver',script='onClipEvent(enterFrame){_parent.elderTick();}onClipEvent(unload){if(typeof _parent.elderReportCombat=="function")_parent.elderReportCombat();}') ]}}),
            native.make_sparse_layer('文字信息',156,{0:{'duration':151,'elements':[native.instance(H['Symbol 32'],
                matrix=(1,0,0,1,0,-205),symbol_type='movie clip',name='人物文字信息')]}}),
            native.make_sparse_layer('受击包围盒',156,{0:{'duration':121,'elements':[native.instance(H['Symbol 19'],
                matrix=(3.2,0,0,7.2,-40,-184),symbol_type='movie clip',name='area')]}}),
            native.make_sparse_layer('通用仇恨驱动',156,{0:{'duration':29,'elements':[native.instance(H['思考标签'],symbol_type='movie clip')]}}),
            native.make_sparse_layer('行走',156,{0:{'duration':29,'elements':[native.instance(driver,symbol_type='movie clip',name='控制块',
                script='onClipEvent(enterFrame){if(!_root.暂停)_parent.行走();}')]}}),
            *([native.make_sparse_layer('轰炸特效模板',156,{0:{'duration':121,'elements':[
                native.instance(antiair_fx_name,matrix=(1,0,0,1,0,0),symbol_type='movie clip',name='cf6AntiairTemplate'),
                native.instance(bomb_fx_name,matrix=(1,0,0,1,0,0),symbol_type='movie clip',name='cf6BombTemplate'),
                native.instance(zodiac_template_name,matrix=(1,0,0,1,0,0),symbol_type='movie clip',name='cf6ZodiacTemplate')]}})] if form=='robot' else []),
            native.make_sparse_layer('动作',156,bodies)
        ],symbol_type='movie clip',linkage=LINKS[form],export_first_frame=True)
    entry=PREFIX+'两形态共享入口'
    result[entry]=native.symbol(entry,[native.layer('两形态闭包',[native.frame(script='stop();',elements=[
        native.instance(roots['human'],symbol_type='movie clip'),
        native.instance(roots['robot'],matrix=(1,0,0,1,350,0),symbol_type='movie clip')])])],symbol_type='movie clip')
    roots['entry']=entry
    return result,roots,stats

def import_assets(force=False):
    native.guard_overwrite_allowed(force)
    symbols,roots,stats=build_symbols()
    native.guard_overwrite_allowed(force)
    audio_receipt=audio.apply(symbols,OWNER,native.make_sparse_layer)
    outputs=common.write_workspace(symbols,roots['entry'])
    # The common single-root writer synthesizes Include IDs. Use each actual
    # DOMSymbolItem identity, including the vector adapter's distinct ID prefix.
    document=E.parse(str(OWNER/'DOMDocument.xml'),PARSER)
    for include in document.findall('x:symbols/x:Include',NS):
        symbol=E.parse(str(OWNER/'LIBRARY'/include.get('href')),PARSER).getroot()
        include.set('itemID',symbol.get('itemID'))
    (OWNER/'DOMDocument.xml').write_bytes(native.xml_bytes(document.getroot()))
    manifest={'schema':native.MANIFEST_SCHEMA,'owner':OWNER.relative_to(ROOT).as_posix(),
        'approvedInputs':{k:v.relative_to(ROOT).as_posix() for k,v in ARCHIVES.items()},
        'nativeSymbolCount':len(outputs),'buildInputs':build_inputs(),'parts':stats,'forms':FORMS,
        'phase':{'authoredFrames':283,'localFrames':93,'successor':LINKS['robot'],'spawnFrame':93,
            'matrix':[2/3,0,0,2/3,0,-133.325*2/3],'currentBodySources':['human-surface-r9','robot-surface-r9']},
        'omittedLegacyControls':[277,280,281,290,299,359,360],
        'sharedEffectReplacements':{'muzzle':506,'deathExplosion':list(range(364,391,2))},
        'slamMuzzle':{'part':986,'localPoint':list(SLAM_MUZZLE_LOCAL),'outwardAxis':[1,0],'frames':71},
        'outputs':outputs,'projectFiles':[{'path':p,'sha256':sha(OWNER/p),'bytes':(OWNER/p).stat().st_size} for p in native.PROJECT_FILES]}
    manifest['audio']=audio_receipt
    (HERE/'native-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n','utf8',newline='\n')
    if not shared_mount_present():
        common.mount_shared_library()
    print(json.dumps({'symbols':len(outputs),'linkages':LINKS},ensure_ascii=False))

def shared_mount_present():
    # Adobe's directory byte count can be stale. Inspect the existing RSL in memory.
    with fla_reader.read_fla((ROOT/'flashswf/arts/things-new.fla').read_bytes()) as archive:
        name='LIBRARY/'+ANCHOR+'.xml'
        if name not in archive.namelist():
            return False
        decl=E.fromstring(archive.read(name))
        entry=E.fromstring(archive.read('LIBRARY/things-new.xml'))
        doc=E.fromstring(archive.read('DOMDocument.xml'))
        refs=entry.xpath('.//x:DOMFrame[@index="3"]//x:DOMSymbolInstance[@libraryItemName=$key]',namespaces=NS,key=ANCHOR)
        assert decl.get('linkageImportForRS')=='true' and decl.get('linkageIdentifier')==ANCHOR
        assert decl.get('linkageURL')=='flashswf/arts/new/'+ANCHOR+'.swf' and len(refs)==1
        assert len(doc.xpath('x:symbols/x:Include[@href=$key]',namespaces=NS,key=ANCHOR+'.xml'))==1
        return True

def import_sweep():
    """Publish the reviewed body timelines, turn artwork and display order only."""
    if not shared_mount_present():
        raise ValueError('Missing elder shared-library anchor')
    native.guard_overwrite_allowed()
    path = HERE/'native-manifest.json'
    identity = sha(path)
    manifest = json.loads(path.read_text(encoding='utf8'))
    inputs = build_inputs()
    audio.check(manifest, OWNER)
    symbols, _, stats = build_symbols()
    if audio.apply(symbols, OWNER, native.make_sparse_layer) != manifest['audio'] or stats != manifest['parts']:
        raise ValueError('Unexpected sound or body part change')
    inventory = {row['path']: row for row in manifest['outputs']}
    if set(inventory) != {'LIBRARY/' + key + '.xml' for key in [*symbols, ANCHOR]}:
        raise ValueError('Elder inventory changed')
    permitted = {beam_motion.LIB + name for name in ('core', 'upper', 'hand', '转面画稿')}
    changes = {}
    for name, tree in symbols.items():
        rel = 'LIBRARY/' + name + '.xml'
        row = inventory[rel]
        data = native.xml_bytes(tree)
        digest = hashlib.sha256(data).hexdigest()
        if digest == row['sha256']:
            continue
        if name == PREFIX + LINKS['robot']:
            # On migration the only permissible root edit is the visual layer
            # switch in elderBeamPose. Preserve the entire remaining root.
            effect = (HERE/'ElderBeam.as').read_text(encoding='utf-8-sig')
            start = effect.index('    // R10：背转')
            end = effect.index('    if(rig.poseKey!=key)', start)
            layer = effect[start:end].encode('utf8')
            if (hashlib.sha256(layer).hexdigest() != 'a35c21134fb436a44b4620e2c2c3612ad24f401f174d30678dc29e1e5db1c963' or
                    data.count(layer) != 1 or data.replace(layer, b'') != (OWNER/rel).read_bytes()):
                raise ValueError('Unexpected change to the robot entry')
            changes[rel] = data
            row.update(sha256=digest, bytes=len(data))
            continue
        if name not in permitted:
            raise ValueError('Unrelated elder symbol changed: ' + name)
        old = E.parse(str(OWNER/rel), PARSER).getroot()
        new = E.fromstring(data, PARSER)
        atlas = name == beam_motion.LIB + '转面画稿'
        before, after = [el.findall('.//x:DOMFrame', NS) for el in (old, new)]
        if old.attrib != new.attrib or len(after) != (174 if atlas else 205):
            raise ValueError('Unexpected frame structure in ' + name)
        for i, (a, b) in enumerate(zip(before, after, strict=True)):
            if E.tostring(a) == E.tostring(b):
                continue
            if ((atlas and i not in {int(s.split('_')[1]) for s in r10_head.REDRAW})
                    or (not atlas and i < 106) or a.attrib != b.attrib
                    or b.findall('.//x:Actionscript', NS)):
                raise ValueError('Unexpected change in ' + name + ' at ' + str(i+1))
        changes[rel] = data
        row.update(sha256=digest, bytes=len(data))
    verify_inputs()
    if inputs != build_inputs() or identity != sha(path):
        raise ValueError('Elder inputs changed during assembly')
    native.guard_overwrite_allowed()
    for rel, data in changes.items():
        (OWNER/rel).write_bytes(data)
    manifest['buildInputs'] = inputs
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', encoding='utf8', newline='\n')
    print(json.dumps({'sweepSymbols': sorted(changes), 'retainedSymbols': len(inventory)-len(changes)}))


def import_surface():
    """Refresh approved vector art without moving a pose or effect."""
    if not shared_mount_present():
        raise ValueError('Missing elder shared-library anchor')
    native.guard_overwrite_allowed()
    path = HERE/'native-manifest.json'
    identity = sha(path)
    manifest = json.loads(path.read_text(encoding='utf8'))
    inputs = build_inputs()
    audio.check(manifest, OWNER)
    symbols, _, stats = build_symbols()
    if audio.apply(symbols, OWNER, native.make_sparse_layer) != manifest['audio']:
        raise ValueError('Unexpected elder sound change')
    inventory = {row['path']: row for row in manifest['outputs']}
    if set(inventory) != {'LIBRARY/' + key + '.xml' for key in [*symbols, ANCHOR]}:
        raise ValueError('Elder inventory changed')
    art = {PREFIX + '分件/' + str(cid) for form in FORMS.values() for cid in form['parts']}
    turn = PREFIX + '重束/转面画稿'
    changes = {}
    for name, tree in symbols.items():
        rel = 'LIBRARY/' + name + '.xml'
        row = inventory[rel]
        data = native.xml_bytes(tree)
        digest = hashlib.sha256(data).hexdigest()
        if name == rear_r9.CORE:
            # All existing placements are immutable. The only permitted additions
            # in this container are the paint layers validated by strip_verified.
            rear = beam_motion.ART/'rear.svg'
            clean = rear_r9.strip_verified(tree, rear, native, turn_r9)
            if hashlib.sha256(native.xml_bytes(clean)).hexdigest() != rear_r9.REFERENCE_SHA256:
                raise ValueError('Unexpected geometry under the rear belt')
            if row['sha256'] != rear_r9.REFERENCE_SHA256 and row['sha256'] != digest:
                previous = E.parse(str(OWNER/rel), PARSER).getroot()
                rear_r9.strip_verified(previous, rear, native, turn_r9)
            changes[rel] = data
            row.update(sha256=digest, bytes=len(data))
            continue
        if name not in art and name != turn:
            if digest != row['sha256']:
                raise ValueError('Unrelated elder symbol changed: ' + name)
            continue
        original = E.parse(str(OWNER/rel), PARSER).getroot()
        if (original.attrib != tree.attrib or tree.findall('.//x:DOMSymbolInstance', NS)
                or tree.findall('.//x:Actionscript', NS)):
            raise ValueError('Expected an elder drawing: ' + name)
        if name == turn:
            candidate = E.fromstring(data, PARSER)
            for leaf in (original, candidate):
                for color in leaf.findall('.//x:SolidColor', NS):
                    color.set('color', '#000000')
            if E.tostring(original) != E.tostring(candidate):
                # Only the reviewed pre-redraw version may cross the geometry boundary.
                if sha(OWNER/rel) != turn_r9.REFERENCE_SHA256:
                    raise ValueError('Unreviewed change in heavy-beam turn geometry')
        changes[rel] = data
        row.update(sha256=digest, bytes=len(data))
    if len(changes) != len(art) + 2 or inputs != build_inputs() or identity != sha(path):
        raise ValueError('Elder inputs or surface inventory changed during import')
    verify_inputs()
    manifest.update(buildInputs=inputs, parts=stats)
    manifest['phase']['currentBodySources'] = ['human-surface-r9', 'robot-surface-r9']
    native.guard_overwrite_allowed()
    for rel, data in changes.items():
        if (OWNER/rel).read_bytes() != data:
            (OWNER/rel).write_bytes(data)
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', encoding='utf8', newline='\n')
    print(json.dumps({'bodyParts': len(art), 'turnPlates': 174, 'rearBeltKeys': len(rear_r9.POSES), 'retainedSymbols': len(inventory)-len(changes)}))


def check():
    verify_inputs()
    if not shared_mount_present():
        raise ValueError('Missing elder shared-library anchor')
    manifest=json.loads((HERE/'native-manifest.json').read_text('utf8'))
    audio.check(manifest,OWNER)
    errors=native.workspace_identity_failures(manifest)
    if manifest['buildInputs']!=build_inputs():errors.append('Generator inputs changed; regenerate')
    includes={i.get('href') for i in E.parse(str(OWNER/'DOMDocument.xml')).findall('x:symbols/x:Include',NS)}
    for row in manifest['outputs']:
        tree=E.parse(str(OWNER/row['path']),PARSER)
        if row['path'][8:] not in includes:errors.append('Missing Include: '+row['path'])
        for el in tree.iter():
            ref=el.get('libraryItemName')
            if ref and not (OWNER/'LIBRARY'/(ref+'.xml')).is_file():errors.append('Unresolved '+ref)
        if tree.findall('.//x:BitmapFill',NS) or tree.findall('.//x:DOMBitmapInstance',NS):errors.append('Unexpected bitmap '+row['path'])
    if errors:raise ValueError('\n'.join(errors))
    print(json.dumps({'ok':True,'symbols':len(manifest['outputs']),'projectFiles':len(manifest['projectFiles'])}))

if __name__=='__main__':
    if hasattr(sys.stdout,'reconfigure'):sys.stdout.reconfigure(encoding='utf8')
    parser=argparse.ArgumentParser()
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--import-approved',action='store_true')
    mode.add_argument('--import-surface',action='store_true')
    mode.add_argument('--import-sweep',action='store_true')
    parser.add_argument('--force',action='store_true')
    parser.add_argument('--check',action='store_true')
    args=parser.parse_args()
    if args.import_approved:import_assets(args.force)
    if args.import_surface:import_surface()
    if args.import_sweep:import_sweep()
    check()
