"""A06. Stable action matrices, branch at placement. No runtime SVG, per-tick reskin or extra exports."""
import copy
from pathlib import Path
from lxml import etree as E

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[1] / 'flashswf/arts/new/Codex素材源稿/CF6大刀机器人-A06'
SKINS = ('delta','gamma','beta','alpha','XIII')
MODULES = {'alpha':(892,899),'beta':(898,),'gamma':(892,897)}
EXTRA = {892:('F02','F03','F04'), 898:('beta-guide','XIII-guide','XIII-dim'), 899:('XIII-blood',)}
IDS = (*range(890,901), *range(916,924))


def inputs():
    return [Path(__file__), HERE/'blade_light.py', *sorted(SOURCE.rglob('*.svg'))]


def source(variant, cid):
    if cid >= 916:
        return SOURCE/'death'/variant/f'{cid}.svg'
    if variant.startswith('F'):
        return SOURCE/'modules'/f'alpha-892-{variant}.svg'
    if variant.startswith('XIII'):
        return SOURCE/'parts'/f'{cid}.svg'
    return SOURCE/'modules'/f'{variant.split("-")[0]}-{cid}.svg'


def drawing(b, skin, cid):
    part = b.vector.NativePart(source(skin,cid), b.PREFIX+'黄道分件/'+skin+'_'+str(cid), (0,0))
    # Resolve visibility before conversion. The legacy SVG reader ignores display.
    modes = {'eye':'dark' if skin.endswith('-dim') else 'lit',
             'groove':'lit' if skin.endswith('-blood') else 'dark',
             'guide':'lit' if skin.endswith('-guide') else 'dark','scan':'lit','wing':'lit'}
    if cid < 916:
        for parent in list(part.svg.iter()):
            for el in list(parent):
                key, _, value = el.get('id','').partition('-')
                if key in modes and value in ('lit','dark'):
                    if value != modes[key]:
                        parent.remove(el)
                    else:
                        el.attrib.pop('display',None)
    if any(el.get('display') == 'none' for el in part.svg.iter()):
        raise ValueError('Inactive paint left in '+part.name)
    symbols, _ = part.build()
    return part.name, symbols


def fragments(b, symbols, states):
    """Intersect both the R2 registration outline and all five posed masks in atlas space."""
    clip = b.module('zodiac_clip', b.art.CLIP_SOURCE)
    clip.SCRATCH = b.art.SCRATCH
    jobs, paints, masks, output = [], [], [], {}
    for skin in ('beta','XIII'):
        for cid in b.art.FRAGMENTS:
            name, local = drawing(b,skin,cid)
            states[cid][skin] = name
            groups = output[name] = []
            mask, tiles = clip.contents(local[name])
            if mask:
                raise ValueError(name)
            for tile in tiles:
                if tile.tag == b.N+'DOMShape':
                    groups.append([copy.deepcopy(tile)])
                    continue
                outer, refs = clip.contents(local[tile.get('libraryItemName')])
                ref, = refs
                matrix = clip.read_matrix(ref.find('x:matrix/x:Matrix',b.NS))
                crop, bounds = clip.geometry(outer[0],clip.inverse(matrix))
                atlas = local[ref.get('libraryItemName')]
                _, cells = clip.contents(atlas)
                cell, = cells
                inner, head = clip.contents(local[cell.get('libraryItemName')])
                if len(outer)!=1 or len(inner)!=1 or not head:
                    raise ValueError('Bad head/crop: '+name)
                group = []
                groups.append(group)
                masks.extend([[crop],[clip.geometry(inner[0])[0]]])
                for item in head:
                    path, box = clip.geometry(item)
                    stroke = item.find('x:strokes/x:StrokeStyle/x:SolidStroke',b.NS)
                    width = float(stroke.get('weight')) if stroke is not None else 0
                    if not clip.intersects(box,bounds,3*width):
                        continue
                    jobs.append(dict(path=path,clips=[len(masks)-2,len(masks)-1],
                                     fill=item.find('x:fills',b.NS) is not None,weight=width,
                                     caps=stroke.get('caps') if width else 'none',
                                     joints=stroke.get('joints') if width else 'miter'))
                    paints.append((group,item,matrix))
    if len(masks)!=160:
        raise ValueError('Expected 2 x 8 x 5 pairs of masks')
    for (group,item,matrix), result in zip(paints,clip.run_wpf(masks,jobs)):
        for mode in ('fill','stroke'):
            if result[mode]:
                shape = clip.native_paint(item,mode,matrix,result[mode])
                if shape is not None:
                    group.append(shape)
    clip.geometry.cache_clear()
    for name, groups in output.items():
        if not all(groups):
            raise ValueError('Empty shard: '+name)
        elements = [item for group in groups for item in group]
        symbols[name] = b.native.symbol(name,[b.native.layer('A06预裁',[b.native.frame(elements=elements)])])


def selector(b, symbols, cid, states):
    # A graphic timeline (旋转刀光) is normally inlined by CS6. Handle an extra
    # parent as well. Initial placements can run before the actor's own actions.
    name = b.PREFIX+'分型/星轨_'+str(cid)
    script = '''stop();
var unit:MovieClip=this._parent._parent;
if(unit.bladebotPhase==undefined && unit.单位编号==undefined && unit._parent.bladebotPhase!=undefined) unit=unit._parent;
var phase:Number=Number(unit.bladebotPhase);
if(Number(unit.单位编号)==482 || unit.单位键=="cf6.大刀机器人.蛇夫座" || unit.蛇夫座变体===true) phase=5;
if(phase>=2 && phase<=5) gotoAndStop(phase);
'''
    # Never animate into another variant. Dynamic lighting uses the extra slots
    # of 892/898/899 only, leaving the physical contact and driver untouched.
    frames = []
    for index, skin in enumerate((*SKINS, *EXTRA.get(cid,()))):
        leaf = states.get(skin,states['delta'])
        kind = symbols[leaf].get('symbolType','movie clip')
        frames.append(b.native.frame(index, elements=[b.native.instance(leaf,symbol_type=kind)],
                                     script=script if index==0 else 'stop();'))
    symbols[name] = b.native.symbol(name,[b.native.layer('机型与点亮态',frames)],symbol_type='movie clip')
    return name


def project(b,symbols):
    states = {cid:{'delta':b.PREFIX+('分件/' if cid<=900 else '死亡碎片/')+str(cid)} for cid in IDS}
    for cid in range(890,901):
        variants = [s for s, ids in MODULES.items() if cid in ids]+['XIII', *EXTRA.get(cid,())]
        for skin in variants:
            key, converted = drawing(b,skin,cid)
            if any(k in symbols for k in converted):
                raise ValueError('Duplicate native leaf '+key)
            states[cid][skin] = key
            symbols.update(converted)
    fragments(b,symbols,states)
    selectors = {s['delta']:selector(b,symbols,cid,s) for cid,s in states.items()}
    # 905/903/元件 6, blade trails, vortex, signals and cleave are built by blade_light.
    spin = b.PREFIX+'特效/旋转刀光'
    b.module('cf6_blade_light',HERE/'blade_light.py').project(b,symbols)
    for key, root in symbols.items():
        if not (key.startswith(b.PREFIX+'动作/') or key==spin):
            continue
        for node in root.findall('.//x:filters',b.NS):
            node.getparent().remove(node)
        for inst in root.findall('.//x:DOMSymbolInstance',b.NS):
            ref = inst.get('libraryItemName')
            if ref not in selectors:
                continue
            inst.set('libraryItemName',selectors[ref])
            for k in ('symbolType','loop','firstFrame','lastFrame'):
                inst.attrib.pop(k,None)
            cid = int(ref.rsplit('/',1)[1])
            layer = inst.getparent().getparent().getparent().getparent()
            if cid in EXTRA and layer.get('name') != '刀身残影':
                inst.set('name','bladePart'+str(cid))
