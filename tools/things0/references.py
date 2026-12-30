"""CS6 coalesces similar shapes across different drawings before baking transforms.

These are inert visual references after the stopped first frame. They keep the
coordinate system selected by the original publisher, including subpixel scales.
They are neither exported nor an extra runtime dependency. Hand-edit the owner.
"""
from .xfl import tag

AREA = '怪物通用模板/area框/Symbol 22'
ATTACK = '属性标签标志元件/兵器攻击标志'
FLASH = ('shape/Symbol 1260', 'shape/Symbol 1261', 'shape/Symbol 1262')
REFERENCES = {
    'weapon': (AREA,),
    'codex': (AREA, ATTACK),
    'unarmed': (AREA, *FLASH),
    'skills': (AREA, *FLASH),
    'arts': (AREA,),
}


def ref_name(key, name):
    # For these libraries the artist graphic is already used in the action.
    # A second placement of the same graphic does not influence CS6 interning.
    return ('图形参考'+name.split('/')[-1]) if key in ('skills','arts') else name


def inputs(key):
    return {ref_name(key, n):n for n in REFERENCES[key]}


def original(key, rel):
    if rel.startswith('LIBRARY/图形参考') and rel.endswith('.xml'):
        name = rel[8:-4]
        return 'LIBRARY/'+inputs(key)[name]+'.xml'
    return rel


def preview(frames, name, graphic=True):
    f = tag(frames, 'DOMFrame', index=str(len(frames)), keyMode='9728')
    attrs = {'symbolType':'graphic', 'loop':'loop'} if graphic else {}
    inst = tag(tag(f,'elements'), 'DOMSymbolInstance', libraryItemName=name, **attrs)
    tag(tag(inst,'transformationPoint'),'Point')


def action_order(actions):
    ordered = sorted(actions)
    # These two motions have near-identical gradient swipes at F70 and F78.
    # Preserve the original relative compile order without changing their XML.
    pole = '容器/兵器攻击容器/平A/兵器攻击容器-长柄1连招'
    rifle = '容器/兵器攻击容器/平A/兵器攻击容器-长枪1连招'
    if pole in ordered and rifle in ordered:
        i, j = ordered.index(pole), ordered.index(rifle)
        if j < i:
            ordered[j],ordered[i] = ordered[i],ordered[j]
    return ordered
