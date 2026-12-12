"""Assemble Roll Phantom's 174 local turn drawings without touching the pose rig."""
import gzip
import hashlib
import re
from lxml import etree as E

X = '{http://ns.adobe.com/xfl/2008/}'
S = '{http://www.w3.org/2000/svg}'
# R9's original indexed silhouettes and all registration frames, after the material pass.
REFERENCE_SHA256 = 'f67ca2af427fc6ee95839f6eff39b6f6a0731a54a4ae647c104c9ba6dc2726c3'
TOKEN = re.compile(r'[MLQZ]|-?(?:\d+(?:\.\d*)?|\.\d+)')


def keys_from(plate_path):
    doc = E.fromstring(gzip.decompress(plate_path.read_bytes()))
    return {group.get('id'): i for i, group in enumerate(doc)}


def bounds(frame):
    """Native control cage, in twips, including the handles of quadratic curves."""
    values = [int(v) for edge in frame.iter(X+'Edge')
              for v in re.findall(r'-?\d+', edge.get('edges'))]
    xs, ys = values[::2], values[1::2]
    return min(xs), min(ys), max(xs), max(ys)


def contours(d):
    """Closed absolute paths already authored on the Flash grid, with no transforms."""
    if not d or TOKEN.sub('', d).replace(',', '').strip():
        raise ValueError('Expected only M, L, Q and Z commands')
    tokens = iter(TOKEN.findall(d))

    def point():
        out = []
        for _ in range(2):
            value = float(next(tokens, 'nan'))*20
            if not (-1000000 < value < 1000000) or abs(value-round(value)) > 1e-6:
                raise ValueError('Expected native twip coordinates')
            out.append(round(value))
        return tuple(out)

    first = None
    rings = []
    for op in tokens:
        if op == 'M' and first is None:
            first = last = point()
            path = ['!%d %d' % first]
        elif op == 'L' and first is not None:
            end = point()
            if end != last:
                path.append('|%d %d' % end)
            last = end
        elif op == 'Q' and first is not None:
            handle, end = point(), point()
            if end != last:
                path.append('[%d %d %d %d' % (*handle, *end))
            last = end
        elif op == 'Z' and first is not None:
            if first != last:
                path.append('|%d %d' % first)
            if len(path) < 3 or (len(path) == 3 and not any(q.startswith('[') for q in path)):
                raise ValueError('Degenerate closed path')
            rings.append(''.join(path))
            first = None
        else:
            raise ValueError('Malformed R9 turn path')
    if first is not None or not rings:
        raise ValueError('Missing closed R9 contour')
    return rings


def native_paint(path):
    color = path.get('fill', '')
    if (path.tag != S+'path' or len(path) or set(path.attrib) != {'fill', 'd'}
            or not re.fullmatch(r'#[A-Fa-f0-9]{6}', color)):
        raise ValueError('Expected one opaque solid turn paint')
    shape = E.Element(X+'DOMShape', isDrawingObject='true')
    style = E.SubElement(E.SubElement(shape, X+'fills'), X+'FillStyle', index='1')
    E.SubElement(style, X+'SolidColor', color=color.upper())
    edges = E.SubElement(shape, X+'edges')
    for encoded in contours(path.get('d')):
        E.SubElement(edges, X+'Edge', fillStyle0='1', edges=encoded)
    return shape


def apply(symbol, keys, source, native):
    """One ordered path per isolated paint, including repeated colours separated by detail."""
    if hashlib.sha256(native.xml_bytes(symbol)).hexdigest() != REFERENCE_SHA256:
        raise ValueError('Review changed turn registration reference before retargeting')
    root = E.parse(str(source), E.XMLParser(resolve_entities=False, remove_comments=True)).getroot()
    if root.tag != S+'svg' or root.attrib:
        raise ValueError('Expected a local turn atlas, without a root transform')
    frames = symbol.findall('.//'+X+'DOMFrame')
    if len(frames) != 174 or len(keys) != 174 or len(root) != 174:
        raise ValueError('Incomplete turn atlas')
    for i, (frame, group) in enumerate(zip(frames, root, strict=True)):
        key = group.get('id')
        if (group.tag != S+'g' or set(group.attrib) != {'id'} or keys.get(key) != i
                or int(frame.get('index', '0')) != i or int(frame.get('duration', '1')) != 1):
            raise ValueError('Unexpected turn key at position ' + str(i))
        before = bounds(frame)
        paints = frame.find(X+'elements')
        paints[:] = [native_paint(node) for node in group]
        if len(paints) < 2 or bounds(frame) != before:
            raise ValueError('Changed local turn bounds: ' + key)
