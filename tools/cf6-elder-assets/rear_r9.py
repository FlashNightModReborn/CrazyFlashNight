"""Paint the back of Roll Phantom's belt without changing the shared turn indices."""
import copy
import hashlib
import re

from lxml import etree as E


REFERENCE_SHA256 = '944f3fe9b3b3b762cfe0b3812d3f0d8d33fda95973a4ad22e3f24d3bd4d9383d'
CORE = 'Codex/老头/重束/core'
TURN = 'Codex/老头/重束/转面画稿'
X = '{http://ns.adobe.com/xfl/2008/}'
S = '{http://www.w3.org/2000/svg}'
# Displayed pose (1-based), atlas frame (0-based). The raised knee covers
# the frontal clasp at F187. At F197 brass is returning in a glancing light.
POSES = {188:0, 189:0, 190:0, 191:0, 192:0, 193:47, 194:50, 195:54, 196:57, 197:62}
POINT = re.compile(r'(-?(?:\d+(?:\.\d*)?|\.\d+))\s+(-?(?:\d+(?:\.\d*)?|\.\d+))')


def _check_reference(core, native):
    if core.get('name') != CORE or core.find('.//'+X+'DOMShape') is not None:
        raise ValueError('Expected the unpainted Roll Phantom core')
    if hashlib.sha256(native.xml_bytes(copy.deepcopy(core))).hexdigest() != REFERENCE_SHA256:
        raise ValueError('Review the new beam rig before applying the rear belt')


def _project(node, placement, turn_r9):
    # Reuse the atlas validator. Its path syntax, opaque paints and twip
    # restriction also apply to local belt patches.
    turn_r9.native_paint(node)
    a, b, c, d, tx, ty = [float(placement.get(k, default))
                            for k, default in zip(('a','b','c','d','tx','ty'), (1,0,0,1,0,0))]
    def twips(v):
        return format(round(v * 20) / 20, '.2f')
    def transform(match):
        x, y = map(float, match.groups())
        if not (0 <= x <= 130 and 0 <= y <= 99):
            raise ValueError('Expected a local 980 coordinate')
        return twips(a*x + c*y + tx)+' '+twips(b*x + d*y + ty)
    out = copy.deepcopy(node)
    out.set('d', POINT.sub(transform, node.get('d').replace(',', ' ')))
    return turn_r9.native_paint(out)


def _plan(core, source, turn_r9):
    svg = E.parse(str(source), E.XMLParser(resolve_entities=False, remove_comments=True)).getroot()
    if svg.tag != S+'svg' or svg.attrib or len(svg) != len(POSES):
        raise ValueError('Expected exactly the ordered rear belt paintings')
    frames = core.findall('.//'+X+'DOMFrame')
    if len(frames) != 205:
        raise ValueError('Unexpected core length')
    plan = []
    for (pose, atlas), group in zip(POSES.items(), svg, strict=True):
        key = f'f{pose}-p980_{atlas}'
        if group.tag != S+'g' or dict(group.attrib) != {'id':key} or not len(group):
            raise ValueError('Incorrect rear belt group '+key)
        frame = frames[pose-1]
        cells = frame.find(X+'elements')
        if (int(frame.get('index', '0')) != pose-1 or int(frame.get('duration', '1')) != 1 or
                cells is None or len(cells) < 3):
            raise ValueError('Unexpected core pose '+key)
        target = cells[2]
        if (target.tag != X+'DOMSymbolInstance' or target.get('libraryItemName') != TURN
                or target.get('firstFrame') != str(atlas) or target.get('loop') != 'single frame'):
            raise ValueError('Unexpected 980 selector '+key)
        matrix = target.find(X+'matrix/'+X+'Matrix')
        if matrix is None:
            raise ValueError('Missing 980 placement '+key)
        paintings = [_project(path, matrix, turn_r9) for path in group]
        plan.append((cells, paintings))
    return plan


def apply(core, source, native, turn_r9):
    """Insert only native fills after the selected waist display item."""
    _check_reference(core, native)
    plan = _plan(core, source, turn_r9)
    for cells, paints in plan:
        cells[3:3] = paints
    return sum(len(paints) for _, paints in plan)


def _paint_identity(node):
    return node.tag, dict(node.attrib), (node.text or '').strip(), [_paint_identity(c) for c in node]


def strip_verified(core, source, native, turn_r9):
    """Return a clean copy only after matching every projected paint and the entire rig."""
    clean = copy.deepcopy(core)
    for cells, paints in _plan(clean, source, turn_r9):
        actual = cells[3:3+len(paints)]
        if list(map(_paint_identity, actual)) != list(map(_paint_identity, paints)):
            raise ValueError('Rear belt art, position or display order changed')
        del cells[3:3+len(paints)]
    _check_reference(clean, native)
    return clean
