"""Build Roll Phantom's native pose libraries and finite optical axis from reviewed artwork."""
from pathlib import Path
import copy
import gzip
import json
import math
import re
from lxml import etree as E

ART = Path(__file__).resolve().parent / 'beam-art'
PREFIX = 'Codex/老头/'
LIB = PREFIX + '重束/'
NS = {'x': 'http://ns.adobe.com/xfl/2008/'}
X = '{' + NS['x'] + '}'
REACH = 780.83
PULSES = (35, 47, 59, 71)
RING_CENTER = 50.5  # 元件 6 is registered at the upper-left corner of its 101 px square.
TOKEN = re.compile(r'[MmLlZz]|[-+]?(?:\d*\.)?\d+')

def polygon_paths(path):
    """The curated turn plates use polygonal SVG paths with absolute and relative segments."""
    values = TOKEN.findall(path)
    i = 0
    command = ''
    x = y = 0.
    ring = []
    rings = []
    while i < len(values):
        if values[i].isalpha():
            command = values[i]
            i += 1
            if command.lower() == 'z':
                if len(ring) >= 3:
                    rings.append(ring)
                if ring:
                    x, y = ring[0]
                ring = []
                continue
        dx, dy = float(values[i]), float(values[i+1])
        i += 2
        if command.islower():
            dx, dy = x+dx, y+dy
        x, y = dx, dy
        ring.append((x,y))
        if command.lower() == 'm':
            command = 'l' if command=='m' else 'L'
    if len(ring) >= 3:
        rings.append(ring)
    return rings

def drawing(layers):
    shape=E.Element(X+'DOMShape')
    fills=E.SubElement(shape,X+'fills')
    edges=E.SubElement(shape,X+'edges')
    palette={}
    for color,alpha,rings in layers:
        if not rings:
            continue
        key=(color,alpha)
        if key not in palette:
            palette[key]=str(len(palette)+1)
            solid=E.SubElement(E.SubElement(fills,X+'FillStyle',index=palette[key]),X+'SolidColor',color=color)
            if alpha!=1:
                solid.set('alpha',str(alpha))
        # The largest contour supplies the outer winding. Holes keep the reverse side.
        areas=[sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(r,r[1:]+r[:1])) for r in rings]
        side='fillStyle1' if max(areas,key=abs)>0 else 'fillStyle0'
        for r in rings:
            pts=[(round(x*20),round(y*20)) for x,y in r]
            path='!%d %d'%pts[0]+''.join('|%d %d'%p for p in pts[1:]+pts[:1])
            E.SubElement(edges,X+'Edge',edges=path,**{side:palette[key]})
    return shape

def turn_plates(native,symbols):
    doc=E.fromstring(gzip.decompress((ART/'turn-plates.svgz').read_bytes()))
    keys={}
    frames=[]
    for group in doc:
        keys[group.get('id')]=len(frames)
        layers=[]
        for path in group:
            rings=polygon_paths(path.get('d'))
            trans=path.get('transform')
            if trans:
                vals=list(map(float,re.findall(r'[-+]?(?:\d*\.)?\d+',trans)))
                if not trans.startswith('translate') or len(vals)!=2:
                    raise ValueError(trans)
                rings=[[(x+vals[0],y+vals[1]) for x,y in r] for r in rings]
            layers.append((path.get('fill'),1,rings))
        # Keep adjacent paint regions isolated. CS6 merges coincident raw edges in a
        # single Flash shape, which can erase the eyes, hair and belt on the published turn.
        colors={}
        for color,alpha,rings in layers:
            colors.setdefault((color,alpha),[]).append((color,alpha,rings))
        paints=[]
        for regions in colors.values():
            region=drawing(regions)
            region.set('isDrawingObject','true')
            paints.append(region)
        frames.append(native.frame(len(frames),1,paints))
    name=LIB+'转面画稿'
    symbols[name]=native.symbol(name,[native.layer('转面分件',frames)])
    return keys

def ordinary_fade(body):
    """Use the original six-frame quadIn exposure at the current horizontal range and recovery."""
    layer=next(l for l in body.findall('.//x:DOMLayer',NS)
               if any(i.get('libraryItemName','').endswith('/原始特效/993') for i in l.findall('.//x:DOMSymbolInstance',NS)))
    frames=layer.find('x:frames',NS)
    first=frames.find('x:DOMFrame[@index="28"]',NS)
    # R8 already registers the extended ray at the correct (left) muzzle edge.
    for f in list(frames):
        if 28<=int(f.get('index','0'))<=34:
            frames.remove(f)
    for tick in range(7):
        f=copy.deepcopy(first)
        f.attrib.update({'index':str(28+tick),'duration':'1','keyMode':'9728'})
        inst=f.find('x:elements/x:DOMSymbolInstance',NS)
        inst.set('firstFrame',str(tick))
        u=(tick/6)**2
        inst.find('x:matrix/x:Matrix',NS).set('d',str(round(1.+(.242431640625-1.)*u,8)))
        inst.find('x:color/x:Color',NS).set('alphaMultiplier',str(round(1.-.5*u,8)))
        frames.append(f)
    # Trim the original blank which began on F34, leaving a single explicit F36–44 exposure.
    for f in list(frames):
        if 28<=int(f.get('index','0'))<35 and f.find('x:elements/x:DOMSymbolInstance',NS) is None:
            frames.remove(f)
    if not any(int(f.get('index','0'))==35 for f in frames):
        blank=E.SubElement(frames,X+'DOMFrame',index='35',duration='9',keyMode='9728')
        E.SubElement(blank,X+'elements')
    frames[:]=sorted(frames,key=lambda e:int(e.get('index','0')))

def tint(element,color,alpha=1.):
    c=E.SubElement(E.SubElement(element,X+'color'),X+'Color')
    for channel,val in zip(('red','green','blue'),color):
        c.set(channel+'Multiplier','0')
        c.set(channel+'Offset',str(val))
    c.set('alphaMultiplier',str(alpha))
    return element

def load():
    return json.loads((ART/'poses.json').read_text('utf8'))

def aperture_light(radius,color):
    circle=[(radius*math.cos(i*math.tau/24),radius*math.sin(i*math.tau/24)) for i in range(24)]
    return drawing([(color,1,[circle])])

def optics(native,symbols,parts):
    effects=PREFIX+'特效/重束光柱容器'
    # 993's ordinary beam peaks at ratio .57255. Its amplified copies would put
    # the hot core and outer envelope at different heights on the same muzzle.
    shaft=LIB+'同轴光带'
    shape=copy.deepcopy(symbols[parts[993]].find('.//x:DOMShape',NS))
    gradient=shape.find('.//x:LinearGradient',NS)
    stops=gradient.findall('x:GradientEntry',NS)
    if len(stops)!=3:
        raise ValueError('Expected a three-stop gradient in the original 993 shaft')
    stops[1].set('ratio','.5')
    gradient.find('x:matrix/x:Matrix',NS).set('ty','0')
    symbols[shaft]=native.symbol(shaft,[native.layer('对称光带',[native.frame(elements=[shape])])])
    frames=[native.frame(0)]
    for level in range(4):
        items=[]
        for height,color,alpha in ((5.3,(135,19,51),.52),
            ((1.4,2.5,3.8,4.2)[level],(243,41,69),1.),
            ((.28,.61,1.02,1.29)[level],(255,207+level*10,191+level*12),1.)):
            scale=REACH/461.05
            items.append(tint(native.instance(shaft,(scale,0,0,height,230.5*scale,0)),color,alpha))
        items.append(tint(native.instance(parts[903],(.45+.07*level,0,0,.62+.08*level,0,0)),(255,59,67),.85))
        items.append(aperture_light(2.5+level,'#FFF0DE'))
        frames.append(native.frame(len(frames),1,items))
    for layers in json.loads((ART/'burst.json').read_text('utf8')):
        # Both red and warm core are translucent. Keep their overlapping contours in
        # separate Flash drawing objects so CS6 composites them in painter's order.
        paints=[]
        for layer in layers:
            paint=drawing([layer])
            paint.set('isDrawingObject','true')
            paints.append(paint)
        frames.append(native.frame(len(frames),1,paints))
    symbols[effects]=native.symbol(effects,[native.layer('光束与离膛爆发',frames)],symbol_type='movie clip')
    arc_frames=[]
    lines=LIB+'电弧线稿'
    layouts=LIB+'电弧分相'
    stroke_frames=[]
    layout_frames=[]
    source_arc=symbols[PREFIX+'特效/电流']
    # CS6 resolves two same-basename graphics in the legacy library to unrelated red fills.
    # Take the white vector strokes from each exact source path and keep the authored glow and placement.
    for i,original in enumerate(source_arc.findall('.//x:DOMFrame/x:elements/x:DOMSymbolInstance',NS)):
        leaf=symbols[original.get('libraryItemName')]
        shape=copy.deepcopy(leaf.find('.//x:DOMShape',NS))
        if shape.find('.//x:SolidStroke/x:fill/x:SolidColor[@color="#FFFFFF"]',NS) is None:
            raise ValueError('Expected a white electric stroke in '+leaf.get('name'))
        stroke_frames.append(native.frame(i,1,[shape]))
        placement=copy.deepcopy(original)
        placement.attrib.update({'libraryItemName':lines,'symbolType':'graphic','loop':'single frame','firstFrame':str(i)})
        layout_frames.append(native.frame(i,1,[placement]))
    if len(layout_frames)!=6:
        raise ValueError('Expected six electric phases')
    symbols[lines]=native.symbol(lines,[native.layer('原稿线条',stroke_frames)])
    symbols[layouts]=native.symbol(layouts,[native.layer('原稿变换与辉光',layout_frames)])
    r8=E.parse(str(ART.parent/'r8-baked/act__robot__19940_fx.xml'))
    sample=r8.xpath('//x:DOMLayer[@name="电流"]/x:frames/x:DOMFrame[@index="18"]/x:elements/x:DOMSymbolInstance',namespaces=NS)[0]
    for i in range(6):
        inst=copy.deepcopy(sample)
        inst.set('libraryItemName',layouts)
        inst.set('loop','single frame')
        inst.set('firstFrame',str(i))
        arc_frames.append(native.frame(i,1,[inst]))
    symbols[LIB+'炮臂电流']=native.symbol(LIB+'炮臂电流',[native.layer('电流',arc_frames)],symbol_type='movie clip')
    ring_frames=[]
    for color in ((255,190,177),(255,146,148)):
        ring=native.instance(PREFIX+'特效/元件 6',(1,0,0,1,-RING_CENTER,-RING_CENTER))
        ring_frames.append(native.frame(len(ring_frames),1,[tint(ring,color)]))
    symbols[LIB+'能量环']=native.symbol(LIB+'能量环',[native.layer('推进与收束光圈',ring_frames)],symbol_type='movie clip')

def pose_libraries(native,symbols,parts,data):
    plates=turn_plates(native,symbols)
    groups={'core':[],'gun':[],'upper':[],'hand':[]}
    marker=PREFIX+'行为驱动'
    def mark(name,x,y):
        return native.instance(marker,(1,0,0,1,x,y),symbol_type='movie clip',name=name)
    for idx,pose in enumerate(data['frames']):
        slots={g:[] for g in groups}
        loc={}
        for pid,skin,*matrix in pose['parts']:
            group='gun' if pid in (986,987,988) else 'upper' if pid==977 else 'hand' if pid in (984,985) else 'core'
            inst=native.instance(parts[skin] if isinstance(skin,int) else LIB+'转面画稿',matrix)
            if isinstance(skin,str):
                inst.attrib.update({'loop':'single frame','firstFrame':str(plates[skin])})
            slots[group].append(inst)
            loc[pid]=matrix[4:]
        sx,sy,mx,my,ux,uy,loose,hx,hy=pose['guide']
        slots['core'] += [mark('socket',sx,sy),mark('arm',*loc[977]),mark('elbow',*loc[985]),mark('palm',hx,hy),
                         mark('aperture',mx,my),mark('axis',mx+32*ux,my+32*uy),mark('freeHand',loose*100,0)]
        socket_z,along,across,up=pose['depth']
        slots['core'] += [mark('depthAxis',socket_z,along),mark('depthCross',across,up)]
        slots['gun'] += [mark('muzzle',mx,my),mark('bore',mx+32*ux,my+32*uy)]
        for g in groups:
            groups[g].append(native.frame(idx,1,slots[g],script='stop();' if idx==0 else None))
    for name,frames in groups.items():
        symbols[LIB+name]=native.symbol(LIB+name,[native.layer('姿势',frames)],symbol_type='movie clip')
    def child(g,name):
        return native.instance(LIB+g,symbol_type='movie clip',name=name)
    # A second instance of the very same cannon provides the authored far-side occlusion.
    layers=[native.layer(name,[native.frame(elements=[child(g,name)])]) for g,name in
            [('gun','gun'),('hand','hand'),('upper','upper'),('core','core'),('gun','rearGun')]]
    symbols[LIB+'姿势架']=native.symbol(LIB+'姿势架',layers,symbol_type='movie clip')

def heavy_body(native,symbols,name,parts,helper,data):
    pose_libraries(native,symbols,parts,data)
    optics(native,symbols,parts)
    hits={}
    for f in PULSES:
        pose=data['frames'][f-1]
        cannon=next(part for part in pose['parts'] if part[0]==986)
        if cannon[1]!=986:
            raise ValueError('Straight beam must retain the native cannon fist')
        a,b,c,d,tx,ty=cannon[2:]
        x,y=a*154+c*4+tx,b*154+d*4+ty
        guide_x,guide_y=pose['guide'][2:4]
        if abs(x-guide_x)>.02 or abs(y-guide_y)>.02:
            raise ValueError('Straight cannon guide differs from part 986 at F'+str(f))
        marker=native.instance(helper,(REACH/25,0,0,96/25,x+REACH*.5,y),
            symbol_type='movie clip',name='攻击点',alpha_mult=0,
            script='onClipEvent(load){elderToken=_parent.elderToken;elderHitFrame=_parent._currentframe;_parent._parent.elderStrike(_parent,this);}')
        hits[f-1]={'elements':[marker]}
    charge=[]
    for i,src in enumerate(data['chargeSource'][:34]):
        rings=[]
        if i<32:
            for matrix,alpha in data['chargeRings'][src-1]:
                a,b,c,d=matrix[:4]
                rings.append(native.instance(PREFIX+'特效/元件 6',
                    (a,b,c,d,-RING_CENTER*(a+c),-RING_CENTER*(b+d)),alpha_mult=.82*alpha))
        if i>=9:
            u=min(1.,(i-9)/18)
            scale=1.25+u*.8 if i<30 else (.95,.6,.41,.28)[i-30]
            rings.append(tint(native.instance(parts[903],(scale,0,0,scale,0,0)),(255,65,74),.34+.6*u))
        if i>=31:
            rings.append(aperture_light(4.5-.8*(i-31),'#FFF0DE'))
        charge.append(native.frame(i,1,rings))
    symbols[LIB+'原稿蓄力']=native.symbol(LIB+'原稿蓄力',[native.layer('聚合光圈与炮口光',charge)],symbol_type='movie clip')
    count=106
    events={i:{'script':'_parent.elderPresentDirect(this);'} for i in range(count)}
    events[0]['script']='elderMode="attack"; _parent.elderBeginAttack(this,"heavyBeam"); _parent.elderPresentDirect(this); stop();'
    events[count-1]['script']='_parent.elderPresentDirect(this); if(_parent.elderAttackOwner.action!="phase_sweepBeam") _parent.elderFinishAttack(this); stop();'
    def holder(layer,lib,tag):
        return native.layer(layer,[native.frame(0,count,[native.instance(lib,symbol_type='movie clip',name=tag)])])
    return native.symbol(name,[native.make_sparse_layer('CF7控制',count,events),
        native.layer('身体内部时钟',[native.frame(0,count,[native.instance(PREFIX+'行为驱动',symbol_type='movie clip',
            name='elderBodyDriver',script='onClipEvent(enterFrame){_parent._parent.elderBodyTick(_parent);}')])]),
        native.make_sparse_layer('真实攻击区域',count,hits),
        holder('炮臂电流',LIB+'炮臂电流','elderBeamArc'),
        holder('扫射终段收束',LIB+'能量环','elderBeamCompression'),
        holder('能量环',LIB+'能量环','elderBeamRing'),
        holder('原稿蓄力',LIB+'原稿蓄力','elderBeamCharge'),
        holder('实际光束',PREFIX+'特效/重束光柱容器','elderHeavyBeamRay'),
        holder('四拍与转身姿势',LIB+'姿势架','elderBeamRig'),
        holder('身体内接地阴影',PREFIX+'接地阴影','elderShadow')],symbol_type='movie clip')
