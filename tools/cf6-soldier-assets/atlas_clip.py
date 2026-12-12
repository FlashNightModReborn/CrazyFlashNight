"""Precut the soldier's frozen atlas crops in their original coordinate space.

Only the graphic art leaves are replaced. Native matrices and gradients pass
through the same affine mapping. No runtime masks are needed for these parts.
"""
from pathlib import Path
from functools import lru_cache
import copy
import json
import re
import subprocess
import tempfile
from lxml import etree as E
from vector import base, gamma

ROOT = Path(__file__).resolve().parents[2]
CLIPPER = ROOT / 'tools/cf6-guard-assets/clip-vectors.ps1'
SCRATCH = ROOT / 'tmp/cf6-art-1212/soldier'
N, NS = gamma.N, gamma.NS
FIELDS = ('a', 'b', 'c', 'd', 'tx', 'ty')
DAMAGE = (522, 524, 526, 528, 530, 532, 534, 536, 542, 544)
VARIANTS = (508, 509, 510, 511, 512, 514, 515, 516, *DAMAGE, *range(565,573), 575, 577, 578)


def read_matrix(element):
    return tuple(float(element.get(k, str(v))) for k, v in zip(FIELDS, base.I))


def inverse(m):
    a,b,c,d,e,f = m
    det = a*d - b*c
    return d/det, -b/det, -c/det, a/det, (c*f-d*e)/det, (b*e-a*f)/det


@lru_cache(maxsize=4096)
def geometry(shape, matrix=base.I):
    """Serialize generated native twips into WPF paths and conservative bounds."""
    result = ['F0']
    points = []
    for edge in shape.findall('x:edges/x:Edge', NS):
        raw = edge.get('edges')
        pieces = re.findall(r'([!|\[])([-0-9 ]+)', raw)
        if ''.join(op + value for op, value in pieces) != raw:
            raise ValueError('Unsupported native edge data')
        for op, value in pieces:
            numbers = [int(n) / 20 for n in value.split()]
            if len(numbers) != (4 if op == '[' else 2):
                raise ValueError('Invalid native edge command')
            result.append({'!':'M','|':'L','[':'Q'}[op])
            for i in range(0, len(numbers), 2):
                point = base.point(numbers[i:i+2], matrix)
                if op == '!':
                    start = point
                points.append(point)
                result.append('%.12g %.12g' % point)
        if point == start:
            result.append('Z')
    x,y = zip(*points)
    return ' '.join(result), (min(x),min(y),max(x),max(y))


def intersects(a, b, margin):
    return (a[0] <= b[2] + margin and a[2] >= b[0] - margin and
            a[1] <= b[3] + margin and a[3] >= b[1] - margin)


def contents(root):
    """Only the generated one-frame graphic format may be baked."""
    if root.get('symbolType') != 'graphic' or root.find('.//x:script', NS) is not None:
        raise ValueError('Unexpected timeline or script: '+root.get('name'))
    layers = root.findall('x:timeline/x:DOMTimeline/x:layers/x:DOMLayer', NS)
    if len(layers) == 2 and layers[0].get('layerType') == 'mask':
        mask = layers[0].findall('x:frames/x:DOMFrame/x:elements/*', NS)
    elif len(layers) == 1:
        mask = []
    else:
        raise ValueError('Unexpected clipping layers in '+root.get('name'))
    if any(len(layer.findall('x:frames/x:DOMFrame', NS)) != 1 for layer in layers):
        raise ValueError('Animated art cannot be preclipped')
    return mask, layers[-1].findall('x:frames/x:DOMFrame/x:elements/*', NS)


def native_paint(source, mode, matrix, path):
    # WPF exports closed polygons. Work in atlas coordinates until this point,
    # so non-uniform limb transforms also act on the outline of each stroke.
    contours = []
    for start, pieces, closed in base.parse_path(re.sub(r'^F[01]\s*', '', path)):
        if not closed or any(p[0] != 'L' for p in pieces):
            raise ValueError('Expected closed, flattened WPF contours')
        points = []
        for point in [start, *(segment[-1] for segment in pieces)]:
            twips = tuple(round(x * 20) for x in base.point(point, matrix))
            if not points or points[-1] != twips:
                points.append(twips)
        if len(points) < 4:
            continue
        if not sum(x*b-y*a for (x,y),(a,b) in zip(points, points[1:])):
            continue
        contours.append((points[0], [('L',p) for p in points[1:]], True))
    if not contours:
        return None
    shape = E.Element(N+'DOMShape', isDrawingObject='true')
    fills = E.SubElement(shape, N+'fills')
    if mode == 'fill':
        fills.append(copy.deepcopy(source.find('x:fills/x:FillStyle', NS)))
    else:
        fill = E.SubElement(fills, N+'FillStyle', index='1')
        for paint in source.find('x:strokes/x:StrokeStyle/x:SolidStroke/x:fill', NS):
            fill.append(copy.deepcopy(paint))
    for transform in fills.findall('.//x:Matrix', NS):
        for key, value in zip(FIELDS, base.mul(matrix, read_matrix(transform))):
            transform.set(key, base.fmt(value))
    edges = E.SubElement(shape, N+'edges')
    for start, pieces, _ in base.normalize(contours, True):
        edge = '!%d %d' % start + ''.join('|%d %d' % end for op,end in pieces)
        E.SubElement(edges, N+'Edge', fillStyle0='1', edges=edge)
    return shape


def run_wpf(clips, jobs):
    payload = json.dumps({'tolerance':0.015, 'clips':clips, 'jobs':jobs}, separators=(',', ':')).encode()
    SCRATCH.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=SCRATCH) as temp:
        request, response = Path(temp)/'in.json', Path(temp)/'out.json'
        request.write_bytes(payload)
        subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
                        '-File', str(CLIPPER), '-InputPath', str(request), '-OutputPath', str(response)],
                       check=True)
        rows = json.loads(response.read_text('utf8'))
    if len(rows) != len(jobs):
        raise ValueError('Incomplete WPF geometry response')
    return rows


def precut(symbols):
    clips, clip_ids, jobs, sources, drawings = [], {}, [], [], {}
    def clip(paths):
        key = tuple(paths)
        if key not in clip_ids:
            clip_ids[key] = len(clips)
            clips.append(key)
        return clip_ids[key]

    def walk(name, matrix, scope, bounds, output):
        mask, art = contents(symbols[name])
        if mask:
            scope += (clip([geometry(s)[0] for s in mask]),)
        for item in art:
            if item.tag == N+'DOMSymbolInstance':
                if read_matrix(item.find('x:matrix/x:Matrix', NS)) != base.I:
                    raise ValueError('Atlas child has a non-identity matrix')
                walk(item.get('libraryItemName'), matrix, scope, bounds, output)
                continue
            if item.tag != N+'DOMShape':
                raise ValueError('Unexpected atlas paint '+item.tag)
            path, box = geometry(item)
            stroke = item.find('x:strokes/x:StrokeStyle/x:SolidStroke', NS)
            weight = float(stroke.get('weight')) if stroke is not None else 0
            if not intersects(box, bounds, weight*3):
                continue
            jobs.append({'path':path, 'clips':scope, 'fill':item.find('x:fills', NS) is not None,
                         'weight':weight, 'caps':stroke.get('caps') if weight else 'none',
                         'joints':stroke.get('joints') if weight else 'miter'})
            sources.append((output, item, matrix))

    for prefix in ('Codex/特种兵/分件/', 'Codex/教官/分件/教官_'):
        for part in VARIANTS:
            owner = prefix+str(part)
            drawings[owner] = []
            mask, instances = contents(symbols[owner])
            if mask:
                raise ValueError('Unexpected root mask in '+owner)
            for inst in instances:
                if inst.tag == N+'DOMShape':
                    drawings[owner].append([copy.deepcopy(inst)])
                    continue
                if read_matrix(inst.find('x:matrix/x:Matrix', NS)) != base.I:
                    raise ValueError('Unexpected crop wrapper matrix')
                masks, refs = contents(symbols[inst.get('libraryItemName')])
                if len(masks) != 1 or len(refs) != 1:
                    raise ValueError('Unexpected atlas crop in '+owner)
                ref = refs[0]
                atlas = ref.get('libraryItemName')
                if '/共用矢量图集/' not in atlas or atlas.split('/')[1] != prefix.split('/')[1]:
                    raise ValueError('Unowned atlas reference in '+owner)
                matrix = read_matrix(ref.find('x:matrix/x:Matrix', NS))
                path, bounds = geometry(masks[0], inverse(matrix))
                output = []
                drawings[owner].append(output)
                walk(atlas, matrix, (clip([path]),), bounds, output)

    for (output, source, matrix), row in zip(sources, run_wpf(clips, jobs)):
        for mode in ('fill', 'stroke'):
            if not row[mode]:
                continue
            shape = native_paint(source, mode, matrix, row[mode])
            if shape is not None:
                output.append(shape)
    geometry.cache_clear()
    drawings = {name:[shape for group in groups for shape in group] for name, groups in drawings.items()}
    for name, art in drawings.items():
        if not art:
            raise ValueError('Empty precut part '+name)
        root = symbols[name]
        layers = root.find('x:timeline/x:DOMTimeline/x:layers', NS)
        layers[:] = [gamma.layer('图集预裁切', [gamma.frame(elements=art)])]
    return {key:len(art) for key,art in drawings.items()}
