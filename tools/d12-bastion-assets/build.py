"""Assemble D-12 Bastion Chaingun Phase 2F pure-vector SVGs into native AS2 XFL symbols."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path, PurePosixPath
import re
import sys
from tempfile import NamedTemporaryFile
from xml.etree import ElementTree as ET
from xml.sax.saxutils import quoteattr

from lxml import etree

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools/tesla-map-assets'))
from native_vector import svg_to_xfl_legacy as base

CONFIG = json.loads(Path(__file__).with_name('assembly.json').read_text(encoding='utf-8'))
OWNER = ROOT / CONFIG['owner']
LIBRARY = OWNER / 'LIBRARY'
DOCUMENT = OWNER / 'DOMDocument.xml'
PREFIX = CONFIG['namespace']
SOURCE = ROOT / CONFIG['sourceDirectory']
CODEX = ROOT / 'flashswf/arts/new/Codex专用素材/LIBRARY'

N = '{' + base.NS + '}'
SVG_NS = '{http://www.w3.org/2000/svg}'
E = base.E
STOP = 'stop();'
MATRIX_KEYS = ('a', 'b', 'c', 'd', 'tx', 'ty')
URL = re.compile(r'url\(#([^)]+)\)')
HREF = '{http://www.w3.org/1999/xlink}href'

COMPONENT = PREFIX + '/组件/'
MUZZLE = COMPONENT + '枪口标记'
ICON_MASK = COMPONENT + '24像素遮罩'
ICON_SHADOW = COMPONENT + '24像素底影'

# Rotor glow base per-path opacity ratios (baked into SYM_rotor glow slots once,
# then scaled uniformly per-frame via DOMSymbolInstance Color alphaMultiplier = drive).
ROTOR_GLOW_BASE_OPACITY = {
    's280': [0.87],
    's281': [0.87],
    's282': [0.87, 0.61, 0.94, 1.0, 1.0],
}


def owned(name: str) -> bool:
    return name == PREFIX or name.startswith(PREFIX + '/')


def item_id(name: str) -> str:
    digest = hashlib.sha256(name.encode('utf-8')).hexdigest()
    low = 0x00010000 + int(digest[:7], 16) % 0x7FFE0000
    return f"{CONFIG['itemIDPrefix']}-{low:08x}"


def xml_bytes(element: ET.Element) -> bytes:
    ET.indent(element, space='  ')
    root = etree.fromstring(ET.tostring(element, encoding='utf-8'))
    for script in root.iter(N + 'script'):
        script.text = etree.CDATA(script.text or '')
    return etree.tostring(root, encoding='utf-8', xml_declaration=True) + b'\n'


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix='.d12-', delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(data)
            stream.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def twip(value: float) -> float:
    return round(value * 20.0) / 20.0


def matrix(element: ET.Element, values) -> None:
    attributes = {
        key: base.fmt(value)
        for key, value, identity in zip(MATRIX_KEYS, values, base.I)
        if abs(value - identity) > 1e-9
    }
    if attributes:
        E('Matrix', attributes, E('matrix', parent=element))


def move(x: float, y: float = 0.0):
    return (1.0, 0.0, 0.0, 1.0, twip(x), twip(y))


def focus(center, scale: float, degrees: float = 0.0):
    x, y = center
    angle = math.radians(degrees)
    a = round(scale * math.cos(angle) * 65536) / 65536
    b = round(scale * math.sin(angle) * 65536) / 65536
    return (a, b, -b, a, twip(-a * x + b * y), twip(-b * x - a * y))


def snap_matrix(mat):
    a, b, c, d, tx, ty = [float(v) for v in mat]
    return (
        round(a * 65536) / 65536,
        round(b * 65536) / 65536,
        round(c * 65536) / 65536,
        round(d * 65536) / 65536,
        twip(tx),
        twip(ty),
    )


def place(name: str, transform=base.I, *, movie: bool = False, named: str | None = None, alpha: float = 1.0):
    attributes = {'libraryItemName': name}
    if not movie:
        attributes.update(symbolType='graphic', loop='single frame', firstFrame='0')
    if named:
        attributes['name'] = named
    element = E('DOMSymbolInstance', attributes)
    matrix(element, transform)
    E('Point', parent=E('transformationPoint', parent=element))
    if abs(alpha - 1.0) > 1e-4:
        E('Color', {'alphaMultiplier': base.fmt(max(0.0, min(1.0, alpha)))}, E('color', parent=element))
    return element


def frame(index: int, elements=(), *, duration: int = 1, script: str | None = None, label: str | None = None):
    attributes = {'index': str(index), 'keyMode': '9728'}
    if duration != 1:
        attributes['duration'] = str(duration)
    if label:
        attributes.update(name=label, labelType='name')
    result = E('DOMFrame', attributes)
    if script is not None:
        E('script', parent=E('Actionscript', parent=result)).text = script
    E('elements', parent=result).extend(elements)
    return result


def layer(name: str, frames, **attributes):
    result = E('DOMLayer', {'name': name, 'color': '#4FFF4F', **attributes})
    E('frames', parent=result).extend(frames)
    return result


def symbol(symbols: dict, name: str, layers, *, movie: bool = False, linkage: str | None = None) -> str:
    attributes = {'name': name, 'itemID': item_id(name)}
    if not movie:
        attributes['symbolType'] = 'graphic'
    if linkage:
        attributes.update(
            linkageExportForAS='true',
            linkageIdentifier=linkage,
            linkageExportInFirstFrame='true',
        )
    result = E('DOMSymbolItem', attributes)
    timeline = E('DOMTimeline', {'name': name.rsplit('/', 1)[-1]}, E('timeline', parent=result))
    E('layers', parent=timeline).extend(layers)
    if name in symbols:
        raise ValueError(f'Duplicate generated symbol {name}')
    symbols[name] = result
    return name


def masked(symbols: dict, name: str, mask_elems, art_elems) -> str:
    return symbol(symbols, name, [
        layer('遮罩', [frame(0, mask_elems)], layerType='mask', locked='true'),
        layer('图形', [frame(0, art_elems)], parentLayerIndex='0', locked='true'),
    ])


def scalar(raw, full: float = 1.0) -> float:
    raw = str(raw).strip()
    return float(raw[:-1]) * full / 100.0 if raw.endswith('%') else float(raw)


def path_bounds(paths):
    points = []
    for start, segments, _ in paths:
        points.append(start)
        cur = start
        for segment in segments:
            end = segment[-1]
            points.append(end)
            if segment[0] == 'Q':
                ctrl = segment[1]
                for axis in (0, 1):
                    denom = cur[axis] - 2.0 * ctrl[axis] + end[axis]
                    if denom:
                        t = (cur[axis] - ctrl[axis]) / denom
                        if 0.0 < t < 1.0:
                            points.append(tuple(
                                (1.0 - t) ** 2 * a + 2.0 * (1.0 - t) * t * b + t * t * c
                                for a, b, c in zip(cur, ctrl, end)
                            ))
            cur = end
    xs, ys = zip(*points)
    return min(xs), min(ys), max(xs), max(ys)


class SlotConverter:
    """Convert Phase 2F SVG slots (<g id="s...">) into native XFL DOMShape lists."""

    def __init__(self, svg_path: Path, rel_key: str):
        self.rel_key = rel_key
        self.root = ET.parse(svg_path).getroot()
        vb = self.root.get('viewBox')
        if vb:
            _, _, self.width, self.height = base.nums(vb)
        else:
            self.width = scalar(self.root.get('width', 960))
            self.height = scalar(self.root.get('height', 450))
        self.grads = {}
        for defs in self.root.findall(SVG_NS + 'defs'):
            for child in defs:
                gid = child.get('id')
                if gid:
                    self.grads[gid] = child
        self.slots = {}
        for g in self.root.findall(SVG_NS + 'g'):
            sid = g.get('id')
            if sid:
                self.slots[sid] = g
        self.shape_count = 0
        self.edge_count = 0

    def paint(self, parent: ET.Element, paint_val: str, transform, alpha: float, geometry):
        match = URL.fullmatch(paint_val.strip())
        if not match:
            attrs = {'color': base.color(paint_val)}
            if abs(alpha - 1.0) > 1e-4:
                attrs['alpha'] = base.fmt(max(0.0, min(1.0, alpha)))
            E('SolidColor', attrs, parent)
            return

        grad = self.grads[match[1]]
        stops = [base.style(st) for st in grad if base.tag(st) == 'stop']
        ratios = [scalar(st['offset']) for st in stops]
        if not (2 <= len(stops) <= 15) or ratios != sorted(ratios):
            raise ValueError(f'{self.rel_key}: invalid gradient stops in {match[1]}')

        units = grad.get('gradientUnits', 'objectBoundingBox')
        gmat = transform
        if units == 'objectBoundingBox':
            x0, y0, x1, y1 = path_bounds(geometry)
            bw, bh = x1 - x0, y1 - y0
            if bw < 1e-5 or bh < 1e-5:
                # Degenerate thin line with objectBoundingBox gradient: use midpoint stop color
                mid = stops[len(stops) // 2]
                c_alpha = alpha * scalar(mid.get('stop-opacity', 1.0))
                attrs = {'color': base.color(mid.get('stop-color', '#000000'))}
                if abs(c_alpha - 1.0) > 1e-4:
                    attrs['alpha'] = base.fmt(max(0.0, min(1.0, c_alpha)))
                E('SolidColor', attrs, parent)
                return
            gmat = base.mul(gmat, (bw, 0.0, 0.0, bh, x0, y0))
            width = height = 1.0
        elif units == 'userSpaceOnUse':
            width, height = self.width, self.height
        else:
            raise ValueError(f'{self.rel_key}: unsupported gradientUnits {units}')

        gmat = base.mul(gmat, base.transform(grad.get('gradientTransform')))

        def coord(key: str, default: str, axis: float) -> float:
            return scalar(grad.get(key, default), axis)

        gtag = base.tag(grad)
        if gtag == 'linearGradient':
            x1, y1 = coord('x1', '0%', width), coord('y1', '0%', height)
            x2, y2 = coord('x2', '100%', width), coord('y2', '0%', height)
            a, b = (x2 - x1) / 1638.4, (y2 - y1) / 1638.4
            basis = (a, b, -b, a, (x1 + x2) / 2.0, (y1 + y2) / 2.0)
            native = E('LinearGradient', {'spreadMethod': 'extend'}, parent)
        elif gtag == 'radialGradient':
            cx, cy = coord('cx', '50%', width), coord('cy', '50%', height)
            radius = coord('r', '50%', math.hypot(width, height) / math.sqrt(2.0))
            dx, dy = coord('fx', str(cx), width) - cx, coord('fy', str(cy), height) - cy
            focal = math.hypot(dx, dy) / radius if radius > 1e-9 else 0.0
            angle = math.atan2(dy, dx)
            a, b = math.cos(angle) * radius / 819.2, math.sin(angle) * radius / 819.2
            basis = (a, b, -b, a, cx, cy)
            rad_attrs = {'spreadMethod': 'extend'}
            if focal > 1e-5:
                rad_attrs['focalPointRatio'] = base.fmt(min(0.99, focal))
            native = E('RadialGradient', rad_attrs, parent)
        else:
            raise ValueError(f'{self.rel_key}: unsupported gradient tag {gtag}')

        result = base.mul(gmat, basis)
        det = result[0] * result[3] - result[1] * result[2]
        if not all(map(math.isfinite, result)) or abs(det) < 1e-12:
            parent.remove(native)
            mid = stops[len(stops) // 2]
            c_alpha = alpha * scalar(mid.get('stop-opacity', 1.0))
            attrs = {'color': base.color(mid.get('stop-color', '#000000'))}
            if abs(c_alpha - 1.0) > 1e-4:
                attrs['alpha'] = base.fmt(max(0.0, min(1.0, c_alpha)))
            E('SolidColor', attrs, parent)
            return

        matrix(native, result)
        for ratio, st in zip(ratios, stops):
            entry_attrs = {
                'ratio': base.fmt(ratio),
                'color': base.color(st.get('stop-color', '#000000')),
            }
            st_alpha = alpha * scalar(st.get('stop-opacity', 1.0))
            if abs(st_alpha - 1.0) > 1e-4:
                entry_attrs['alpha'] = base.fmt(max(0.0, min(1.0, st_alpha)))
            E('GradientEntry', entry_attrs, native)

    def draw_path(self, elem: ET.Element, transform, extra_opacity: float = 1.0):
        attrs = base.style(elem)
        geometry = [p for p in base.primitive(elem) if p[1]]
        if not geometry:
            return []
        paths = [
            (
                base.point(st, transform),
                [(seg[0], *(base.point(pt, transform) for pt in seg[1:])) for seg in segs],
                closed,
            )
            for st, segs, closed in geometry
        ]
        fill = attrs.get('fill', '#000000')
        stroke = attrs.get('stroke', 'none')
        if fill == 'none' and stroke == 'none':
            return []

        if fill != 'none' and stroke != 'none' and any(not p[2] for p in paths):
            return (
                self._emit_shape(geometry, paths, attrs, transform, fill, 'none', extra_opacity)
                + self._emit_shape(geometry, paths, attrs, transform, 'none', stroke, extra_opacity)
            )
        return self._emit_shape(geometry, paths, attrs, transform, fill, stroke, extra_opacity)

    def _emit_shape(self, geometry, paths, attrs, transform, fill: str, stroke: str, extra_opacity: float):
        shape = E('DOMShape', {'isFloating': 'true'})
        op = scalar(attrs.get('opacity', 1.0)) * extra_opacity
        if fill != 'none':
            fstyle = E('FillStyle', {'index': '1'}, E('fills', parent=shape))
            self.paint(fstyle, fill, transform, op * scalar(attrs.get('fill-opacity', 1.0)), geometry)
            closed_paths = [
                (st, segs + ([('L', st)] if segs[-1][-1] != st else []), True)
                for st, segs, _ in paths
            ]
            paths = base.normalize(closed_paths)
        if stroke != 'none':
            sstyle = E('StrokeStyle', {'index': '1'}, E('strokes', parent=shape))
            scale = math.sqrt(abs(transform[0] * transform[3] - transform[1] * transform[2]))
            caps = {'butt': 'none', 'round': 'round', 'square': 'square'}
            joint = attrs.get('stroke-linejoin', 'miter')
            solid_attrs = {
                'weight': base.fmt(scalar(attrs.get('stroke-width', 1.0)) * scale),
                'scaleMode': 'normal',
                'caps': caps.get(attrs.get('stroke-linecap', 'butt'), 'none'),
                'joints': joint,
            }
            if joint == 'miter':
                solid_attrs['miterLimit'] = attrs.get('stroke-miterlimit', '4')
            solid = E('SolidStroke', solid_attrs, sstyle)
            self.paint(E('fill', parent=solid), stroke, transform, op * scalar(attrs.get('stroke-opacity', 1.0)), geometry)

        edges = E('edges', parent=shape)
        for p in paths:
            edge_attrs = {'edges': base.edge_string(p)}
            if fill != 'none':
                edge_attrs['fillStyle0'] = '1'
            if stroke != 'none':
                edge_attrs['strokeStyle'] = '1'
            E('Edge', edge_attrs, edges)
            self.edge_count += len(p[1])
        self.shape_count += 1
        return [shape]

    def convert_slot(self, sid: str, per_path_opacities: list[float] | None = None):
        g = self.slots[sid]
        # Note: intentionally ignore top-level contact-sheet transform on atlas <g>,
        # matching phase2f/scripts/compose.py & blueprint.timeline rule.
        shapes = []
        path_idx = 0

        def walk_children(node: ET.Element, parent_mat):
            nonlocal path_idx
            for child in node:
                t = base.tag(child)
                if t in ('defs', 'title', 'desc', 'metadata'):
                    continue
                cmat = base.mul(parent_mat, base.transform(child.get('transform')))
                if t == 'g':
                    walk_children(child, cmat)
                elif t == 'path':
                    extra_op = per_path_opacities[path_idx] if per_path_opacities is not None else 1.0
                    path_idx += 1
                    shapes.extend(self.draw_path(child, cmat, extra_opacity=extra_op))
                else:
                    raise ValueError(f'{self.rel_key}/{sid}: unsupported SVG tag {t}')

        walk_children(g, base.I)
        if per_path_opacities is not None and path_idx != len(per_path_opacities):
            raise ValueError(f'{self.rel_key}/{sid}: expected {len(per_path_opacities)} paths, saw {path_idx}')
        return shapes


def add_wrappers(symbols: dict) -> None:
    donors = {
        'Codex/接口/枪口标记': MUZZLE,
        'Codex/接口/枪口标记图形': COMPONENT + '枪口标记图形',
        'Codex/图标/24像素遮罩': ICON_MASK,
        'Codex/图标/24像素底影': ICON_SHADOW,
    }
    for source, destination in donors.items():
        root = ET.parse(CODEX / (source + '.xml')).getroot()
        root.set('name', destination)
        root.set('itemID', item_id(destination))
        root.find(f'{N}timeline/{N}DOMTimeline').set('name', destination.rsplit('/', 1)[-1])
        for instance in root.iter(N + 'DOMSymbolInstance'):
            instance.set('libraryItemName', donors[instance.get('libraryItemName')])
        for element in root.iter():
            for metadata in ('current', 'isSelected', 'selected'):
                element.attrib.pop(metadata, None)
        symbols[destination] = root


def slot_group_name(svg_rel: str) -> str:
    stem = svg_rel[:-4] if svg_rel.endswith('.svg') else svg_rel
    if stem.startswith('anim/'):
        stem = stem[5:]
    return stem.replace('/', '_')


def verify_source_manifest() -> dict:
    manifest_path = SOURCE / 'source-manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    for rel, expected in manifest['files'].items():
        actual = hashlib.sha256((SOURCE / rel).read_bytes()).hexdigest()
        if actual != expected:
            raise ValueError(f'Source hash mismatch for {rel}: {actual} != {expected}')
    return manifest


def split_plate(path, right, cut):
    """Partition the existing film-space ink once, not with a runtime mask.

    Only straight closed polygons cross the seam inside the receiver. Preserve
    curves on either side, including compound paths shared with the rear grip.
    """
    pieces = []
    for start, commands, closed in base.primitive(path):
        points = [start] + [pt for cmd in commands for pt in cmd[1:]]
        inside = [p[0] >= cut if right else p[0] <= cut for p in points]
        if not any(inside):
            continue
        if not all(inside):
            if not closed or any(cmd[0] != 'L' for cmd in commands):
                raise ValueError('Non-polygon crosses D-12 barrel socket')
            clipped = []
            for i, (x, y) in enumerate(points):
                if inside[i] != inside[i-1]:
                    px, py = points[i-1]
                    clipped.append((cut, py + (y-py) * (cut-px) / (x-px)))
                if inside[i]:
                    clipped.append((x, y))
            if len(clipped) < 3:
                continue
            start, commands = clipped[0], [('L', v) for v in clipped[1:]]
        pieces.append('M%s %s' % start)
        for op in commands:
            pieces.append(op[0] + ' '.join(str(c) for pt in op[1:] for c in pt))
        if closed:
            pieces.append('Z')
    if pieces:
        result = ET.Element(path.tag, path.attrib.copy())
        result.set('d', ''.join(pieces))
        return result


def rotor_ink(bp, get_converter, pose):
    """pose=None is the fixed rear. The six projected tube poses share one tip."""
    moving = pose is not None
    index = pose or 0
    # Measured after the source's half-pixel contour rounding. Cancel baked
    # hammer translation so free rotation never replays a recoil pulse.
    correction = (0, 3, 2.5, 1.5, .5, 0)[index] if moving else 0
    group = ET.Element(SVG_NS + 'g')
    ink = ET.SubElement(group, SVG_NS + 'g', {'transform': f'translate({correction} 0)'})
    for op in bp['frames'][f'folded_fire_v2/{index:02d}']['layers']:
        if op['node'] != 'plates':
            continue
        if tuple(op['matrix']) != base.I or op.get('alpha', 1) != 1:
            raise ValueError('D-12 rotor source must be in film coordinates')
        conv = get_converter(op['svg'])
        for sid in op['ids']:
            if sid == 's1':  # fixed socket, drawn behind both halves
                continue
            slot = conv.slots[sid]
            for elem in slot.iter():
                if elem is not slot and elem.get('transform'):
                    raise ValueError('Unexpected local transform in D-12 plate')
                if elem.tag == SVG_NS + 'path':
                    part = split_plate(elem, moving, 480-correction if moving else 488)
                    if part is not None:
                        ink.append(part)
    return group


def generate():
    manifest = verify_source_manifest()
    bp = json.loads((SOURCE / 'data/flash_xfl_blueprint.json').read_text(encoding='utf-8'))
    dm = json.loads((SOURCE / 'data/shield_deploy_matrices.json').read_text(encoding='utf-8'))

    symbols: dict[str, ET.Element] = {}
    add_wrappers(symbols)

    converters: dict[str, SlotConverter] = {}
    slot_symbols: dict[tuple[str, str], str] = {}

    def get_converter(svg_rel: str) -> SlotConverter:
        conv = converters.get(svg_rel)
        if conv is None:
            conv = SlotConverter(SOURCE / 'symbols' / svg_rel, svg_rel)
            converters[svg_rel] = conv
        return conv

    def intern_slot(svg_rel: str, sid: str) -> str | None:
        key = (svg_rel, sid)
        if key in slot_symbols:
            return slot_symbols[key]
        conv = get_converter(svg_rel)
        per_path_op = ROTOR_GLOW_BASE_OPACITY.get(sid) if svg_rel == 'deploy/SYM_rotor.svg' else None
        shapes = conv.convert_slot(sid, per_path_opacities=per_path_op)
        if not shapes:
            slot_symbols[key] = None
            return None
        sym_name = f'{PREFIX}/分件/{slot_group_name(svg_rel)}/{sid}'
        symbol(symbols, sym_name, [layer(sid, [frame(0, shapes)])], movie=False)
        slot_symbols[key] = sym_name
        return sym_name

    def op_instances(op: dict) -> list[ET.Element]:
        if not op.get('visible', True) or not op.get('ids'):
            return []
        svg_rel = op['svg']
        mat = snap_matrix(op.get('matrix', base.I))
        group_alpha = float(op.get('alpha', 1.0))
        path_alpha = op.get('path_alpha')
        drive = float(path_alpha[-1]) if path_alpha else 1.0
        result = []
        for sid in op['ids']:
            sym_name = intern_slot(svg_rel, sid)
            if sym_name is None:
                continue
            inst_alpha = group_alpha
            if svg_rel == 'deploy/SYM_rotor.svg' and sid in ROTOR_GLOW_BASE_OPACITY:
                inst_alpha *= drive
            result.append(place(sym_name, mat, movie=False, alpha=inst_alpha))
        return result

    def frame_spec(track_key: str, idx: int) -> dict:
        if track_key == 'shield_deploy':
            return dm['frames'][idx]
        return bp['frames'][f'{track_key}/{idx:02d}']

    # A shared hand bridge, polished bands and two optically distinct module indicators.
    def trim(sid, mat=base.I):
        return place(intern_slot('SYM_mount.svg', sid), mat)

    def stopped_clip(name, rows):
        return symbol(symbols, COMPONENT + name, [
            layer('停帧', [frame(0, duration=len(rows), script=STOP)]),
            layer(name, [frame(i, row) for i, row in enumerate(rows)]),
        ], movie=True)

    # Each pose carries its own metal bands. There is no independent ring clock.
    atlas = get_converter('SYM_mount.svg')
    for i in [None, *range(6)]:
        atlas.slots['stationary' if i is None else f'rotor{i}'] = rotor_ink(bp, get_converter, i)
    for conv in converters.values():
        for gid, paint in conv.grads.items():
            old = atlas.grads.setdefault(gid, paint)
            if old is not paint and ET.tostring(old) != ET.tostring(paint):
                raise ValueError(f'Ambiguous D-12 rotor paint: {gid}')
    # Catch phase drift even if the declared input hashes were updated. Resting
    # tip X is invariant; all six views must differ at the tip, not just the ring.
    outlines = set()
    for i in range(6):
        ink = atlas.slots[f'rotor{i}'][0]
        mat = base.transform(ink.get('transform'))
        points = [base.point(pt, mat)
                  for path in ink for start, commands, _ in base.primitive(path)
                  for pt in [start, *(op[-1] for op in commands)]]
        left = min(x for x, y in points)
        right = max(x for x, y in points)
        if left != 480 or right != CONFIG['weapon']['muzzle'][0]:
            raise ValueError(f'D-12 phase {i}: drifting socket/tip {left}..{right}')
        outlines.add(tuple(sorted({y for x, y in points if x >= right - 68})))
    if len(outlines) != 6:
        raise ValueError('D-12 requires six distinct end-cap profiles')
    # Specular strokes follow projected tube surfaces, not the cold silhouette.
    tracks = [(198, 238), (186, 212, 241), (181, 213, 240),
              (178, 221), (184, 207, 232), (188, 218, 236)]
    poses = []
    for i, bands in enumerate(tracks):
        row = [trim(f'rotor{i}')]
        if i == 0:
            row.append(trim('edge'))
        else:
            row.extend(trim('glint', move(0, y)) for y in bands)
        poses.append(row)
    heavy = stopped_clip('重管', poses)

    def assembled_cluster(instance):
        return [place(intern_slot('deploy/SYM_lid.svg', 's1')), trim('stationary'),
                place(heavy, movie=True, named=instance)]
    indicator = stopped_clip('模组', [[], [trim('shield')], [trim('turret')]])
    meter = stopped_clip('读数', [[]] + [
        [trim(tint, move(259 + 13 * n, 255)) for n in range(count)]
        for tint in ('cyan', 'amber') for count in range(1, 7)
    ])

    # 1. Build 44 main-body frames and extracted cycle barrier frames
    action_frames = []
    body_frames = []
    plate_frames = []
    barrier_cycle_frames = [frame(0)]  # Frame 1 (index 0) is empty

    frame_index = 0
    for track in CONFIG['tracks']:
        tkey = track['key']
        count = track['count']
        prefix = track['labelPrefix']
        extract_barrier = bool(track.get('extractBarrier', False))
        assert frame_index + 1 == track['startFrame'], f'Track {tkey} startFrame mismatch'
        for i in range(count):
            spec = frame_spec(tkey, i)
            elems = []
            plates = []
            barrier_elems = []
            for op in spec['layers']:
                if op['node'] == 'receiver':
                    if op['ids'] != ['s0'] or tuple(op['matrix']) != base.I:
                        raise ValueError('Unexpected receiver registration')
                elif op['node'] == 'plates':
                    if 6 <= frame_index < 21:
                        plates.extend(op_instances(op))
                    elif frame_index >= 21 and op['ids'] != [f's{n}' for n in range(1, 28)]:
                        raise ValueError('Unexpected shield plate track')
                elif extract_barrier and op.get('node') == 'barrier':
                    barrier_elems.extend(op_instances(op))
                else:
                    elems.extend(op_instances(op))
            action_frames.append(frame(frame_index, script=STOP, label=f'{prefix}_{i:02d}'))
            body_frames.append(frame(frame_index, elems))
            if frame_index == 0:
                plate_frames.append(frame(0, assembled_cluster('重管'), duration=6))
            elif 6 <= frame_index < 21:
                if frame_index >= 8:
                    # Take the load as the rear lever pivots down during unfold.
                    # The same poses are traversed in reverse on cancellation.
                    lift = max(0, 11 - frame_index) * 8
                    plates.insert(0, trim('saddle', move(0, lift)))
                plate_frames.append(frame(frame_index, plates))
            if extract_barrier:
                barrier_cycle_frames.append(frame(len(barrier_cycle_frames), barrier_elems))
            frame_index += 1

    total_frames = frame_index
    assert total_frames == 44, f'Expected 44 frames, got {total_frames}'
    plate_frames.append(frame(21, assembled_cluster('盾下重管'), duration=total_frames - 21))

    # 2. Build independent barrier MC (光盾: 5 frames, frame 1 empty, frames 2..5 cycle 00..03)
    barrier_mc = symbol(symbols, COMPONENT + '光盾', [
        layer('停帧', [frame(0, duration=len(barrier_cycle_frames), script=STOP)]),
        layer('光盾层', barrier_cycle_frames),
    ], movie=True)

    # Each heavy shot gets a full white-hot peak and a separate amber wake.
    # Alternating the silhouette keeps the blast lively without a second emitter.
    def heavy_flash(index):
        variant_b = index >= 2
        wake = index % 2 == 1
        source = 'SYM_heavy_blast.svg'
        x, y = CONFIG['weapon']['muzzle']
        sx, sy = ((.93, -1.05) if variant_b else (1, .94))
        return [
            place(intern_slot(source, 'reflection'), move(x, y), alpha=.44 if wake else .90),
            place(intern_slot(source, 'wake' if wake else 'peak'),
                  snap_matrix((sx, 0, 0, sy, x - (1 if wake else 2.85), y + 2))),
        ]

    # The hexagon sits at the edge of the deployed shield, not at the muzzle.
    # On the third tick only a pair of travelling highlights remain on its rim.
    def shield_piece(slot, sx=1, sy=1, alpha=1):
        return place(intern_slot('SYM_bastion_gate.svg', slot),
                     snap_matrix((sx, 0, 0, sy, 916, 222)), alpha=alpha)

    def shield_flash(variant, wake):
        x, y = CONFIG['weapon']['muzzle']
        flip = -1 if variant else 1
        elements = [
            place(intern_slot('SYM_heavy_blast.svg', 'reflection'), move(x, y), alpha=.35 if wake else .8),
            shield_piece('feed', 1, flip * (.50 if wake else 1), .78 if wake else 1),
            shield_piece('lance', (.68 if wake else 1) * (.93 if variant else 1),
                         flip * (.57 if wake else 1), .80 if wake else 1),
            shield_piece('gate', alpha=.64 if wake else 1),
        ]
        if wake:
            elements.append(shield_piece('wave'))
        return elements

    gate_mc = stopped_clip('盾焰', [[],
        shield_flash(False, False), shield_flash(False, True),
        shield_flash(True, False), shield_flash(True, True),
        [shield_piece('wave', alpha=.28), shield_piece('rim', alpha=.88)],
    ])

    def turret_flash(index):
        # Preserve the small, individually drawn sparks under the two banks.
        # Two 3/3/4 cycles: top, bottom, both. Alternate the tips on the repeat.
        up, down = ((1.05, .52), (.62, 1.0), (.98, .92),
                    (.97, .61), (.54, .95), (1.08, 1.02))[index]
        result = []
        for bank, (x, y, strength) in enumerate(((768, 193, up), (806, 248, down))):
            outward = 1 if bank == 0 else -1
            stretch = 1 if (bank + index) % 2 == 0 else .9
            mat = snap_matrix((strength, -.045 * strength * outward, 0,
                               outward * stretch * (.35 + .66 * strength), x, y))
            scatter = 'spray' if (bank + index) % 2 == 0 else 'tracer'
            for slot in ('jet', scatter):
                result.append(place(intern_slot('SYM_turret_blast.svg', slot), mat,
                                    alpha=1 if strength > .7 else .86))
        return result

    # 3. Build 5 independent overlay MCs (heat & muzzle FX; Frame 1 strictly empty!)
    overlay_mcs = {}
    for ov in CONFIG['overlays']:
        ov_name = ov['name']
        ov_track = ov['track']
        ov_count = ov['count']
        prepend_empty = bool(ov.get('prependEmpty', False))
        ov_frames = []
        if prepend_empty:
            ov_frames.append(frame(0))
        for i in range(ov_count):
            spec = bp['frames'][f'{ov_track}/{i:02d}']
            elems = []
            for op in spec['layers']:
                elems.extend(op_instances(op))
            if ov_track == 'folded_muzzle_fx':
                elems.extend(heavy_flash(i))
            elif ov_track == 'turret_muzzle_fx':
                elems.extend(turret_flash(i))
            ov_frames.append(frame(len(ov_frames), elems))
        # Guardrail: Frame 1 (index 0) of every overlay MC MUST be empty so static dressup bake is clean cold idle!
        if len(ov_frames[0].find(N + 'elements')) != 0:
            raise ValueError(f'Overlay {ov_name} Frame 1 is not empty!')
        ov_sym = symbol(symbols, COMPONENT + ov_name, [
            layer('停帧', [frame(0, duration=len(ov_frames), script=STOP)]),
            layer('叠加层', ov_frames),
        ], movie=True)
        overlay_mcs[ov_name] = ov_sym

    # 4. Assemble main Animation MovieClip (动画) with overlays on top of body
    weapon_cfg = CONFIG['weapon']
    dressup = weapon_cfg['dressup']
    icon = weapon_cfg['icon']

    anim_layers = [
        layer('动作', action_frames),
        layer('读数', [frame(0, [place(meter, movie=True, named='读数')], duration=total_frames)]),
        layer('模组', [frame(0, [place(indicator, movie=True, named='模组')], duration=total_frames)]),
        layer('双握点', [frame(0, [trim('bridge')], duration=total_frames)]),
        layer('炮焰', [frame(0, [place(overlay_mcs['炮焰'], movie=True, named='炮焰')], duration=total_frames)]),
        layer('盾焰', [frame(0, [place(gate_mc, movie=True, named='盾焰')], duration=total_frames)]),
        layer('重焰', [frame(0, [place(overlay_mcs['重焰'], movie=True, named='重焰')], duration=total_frames)]),
        layer('热口', [frame(0, [place(overlay_mcs['热口'], movie=True, named='热口')], duration=total_frames)]),
        layer('热中', [frame(0, [place(overlay_mcs['热中'], movie=True, named='热中')], duration=total_frames)]),
        layer('热低', [frame(0, [place(overlay_mcs['热低'], movie=True, named='热低')], duration=total_frames)]),
        layer('光盾', [frame(0, [place(barrier_mc, movie=True, named='光盾')], duration=total_frames)]),
        layer('机体', body_frames),
        layer('活动重管', plate_frames),
        layer('机匣', [frame(0, [place(intern_slot('SYM_core_receiver.svg', 's0'))], duration=total_frames)]),
    ]
    anim_sym = symbol(symbols, COMPONENT + dressup + '-动画', anim_layers, movie=True)

    # 5. Static folded idle graphic (整枪) for icon frame 2 (ground pickup)
    idle_elems = []
    for op in frame_spec('folded_fire_v2', 0)['layers']:
        idle_elems.extend(op_instances(op))
    idle_elems += [trim('edge'), trim('bridge')]
    still_sym = symbol(symbols, COMPONENT + dressup + '-整枪', [
        layer('折态整枪', [frame(0, idle_elems)]),
    ], movie=False)

    # 6. Exported Dressup MovieClip (NO cacheAsBitmap on rotating root!)
    x0, y0, x1, y1 = weapon_cfg['contour']
    scale = weapon_cfg['dressupScale']
    if weapon_cfg['grip'] != bp['placement']['grip']:
        raise ValueError('Rear hand is off the source grip')
    expected_scale = round(weapon_cfg['targetLength'] / (x1 - x0) * 65536) / 65536
    if abs(scale - expected_scale) > 1e-9:
        raise ValueError(f'dressupScale {scale} != expected {expected_scale}')
    mount = focus(weapon_cfg['grip'], scale)
    muzzle_pt = tuple(map(twip, base.point(weapon_cfg['muzzle'], mount)))

    symbol(symbols, PREFIX + '/' + dressup, [
        layer('停止', [frame(0, script=STOP)]),
        layer('枪口接口', [frame(0, [place(MUZZLE, move(*muzzle_pt), movie=True, named='枪口位置')])]),
        layer('原生分件', [frame(0, [place(anim_sym, mount, movie=True, named='动画')])]),
    ], movie=True, linkage=dressup)

    # 7. Exported 2-Frame Weapon Icon MovieClip
    # Frame 1 crops the actual folded weapon graphic directly inside 24像素遮罩
    # (matching sam4-weapons-assets / CF7 icon standard — no separate stylized icon art).
    crop = weapon_cfg['iconCrop']
    cropped = masked(symbols, COMPONENT + icon + '-特写', [place(ICON_MASK)], [
        place(still_sym, focus(crop['center'], crop['scale'], crop['degrees'])),
    ])

    center = ((x0 + x1) / 2.0, (y0 + y1) / 2.0)
    drop = round(weapon_cfg['dropLength'] / (x1 - x0) * 65536) / 65536 * CONFIG['holderScale']
    display = (drop, 0.0, 0.0, drop, twip(-drop * center[0]), twip(-drop * center[1]))

    symbol(symbols, PREFIX + '/' + icon, [
        layer('停止', [frame(0, duration=2, script=STOP)]),
        layer('底影与取景', [
            frame(0, [place(ICON_SHADOW), place(cropped)]),
            frame(1, [place(still_sym, display)]),
        ]),
    ], movie=True, linkage=icon)

    for linkage, sid in zip(weapon_cfg['skillIcons'], ('shieldIcon', 'turretIcon'), strict=True):
        symbol(symbols, PREFIX + '/' + linkage, [
            layer('战技', [frame(0, [trim(sid, move(-12, -12))])]),
        ], movie=True, linkage=linkage)

    exports = [
        root.get('linkageIdentifier')
        for root in symbols.values()
        if root.get('linkageExportForAS') == 'true'
    ]
    if sorted(exports) != sorted([dressup, icon, *weapon_cfg['skillIcons']]):
        raise ValueError(f'Unexpected exports: {exports}')

    report = {
        'namespace': PREFIX,
        'sourceFilesVerified': manifest['count'],
        'symbols': len(symbols),
        'internedSlots': len(slot_symbols),
        'exports': sorted(exports),
        'shapes': sum(c.shape_count for c in converters.values()),
        'edges': sum(c.edge_count for c in converters.values()),
        'totalAnimFrames': total_frames,
        'mountedLengthPx': round((x1 - x0) * scale, 2),
        'mountedHeightPx': round((y1 - y0) * scale, 2),
        'gripTranslation': [mount[4], mount[5]],
        'muzzle': list(muzzle_pt),
        'dropScale': round(drop, 6),
    }
    return symbols, report


def folders_for(symbols: dict) -> list[str]:
    return sorted({
        str(parent)
        for name in symbols
        for parent in PurePosixPath(name).parents
        if owned(str(parent))
    })


def read_owned_entries(doc: ET.Element, container: str, tag: str, attribute: str) -> dict:
    nodes = list(doc.findall(f'./{N}{container}/{N}{tag}'))
    pairs = [(node.attrib[attribute], node.get('itemID')) for node in nodes if owned(node.attrib[attribute])]
    if len(pairs) != len(dict(pairs)):
        raise ValueError(f'Duplicate owned {container} entries')
    return dict(pairs)


def update_document(raw: bytes, symbols: dict, folder_ids: dict) -> bytes:
    doc = ET.fromstring(raw)
    text = raw.decode('utf-8')
    newline = '\r\n' if b'\r\n' in raw else '\n'
    sections = (
        ('folders', 'DOMFolderItem', 'name', folder_ids),
        ('symbols', 'Include', 'href', {name + '.xml': root.get('itemID') for name, root in symbols.items()}),
    )
    for container, tag, attribute, expected in sections:
        current = read_owned_entries(doc, container, tag, attribute)
        if current == expected:
            continue
        split = re.search(rf'(?ms)(^([ \t]*)<{container}>\r?\n)(.*?)(^[ \t]*</{container}>)', text)
        if not split:
            raise ValueError(f'Cannot locate the existing {container} section')
        body = split[3]
        rows = re.compile(rf'(?m)^[ \t]*<{tag}\b[^>]*\b{attribute}="([^"]+)"[^>]*/>[ \t]*\r?\n')
        removed = set()

        def preserve(row):
            if row[1] in current:
                removed.add(row[1])
                return ''
            return row[0]

        body = rows.sub(preserve, body)
        if removed != current.keys():
            raise ValueError(f'Cannot update owned {container} without touching neighboring XML')
        indent = split[2] * 2
        additions = ''.join(
            f'{indent}<{tag} {attribute}={quoteattr(name)} itemID={quoteattr(id_value)}/>{newline}'
            for name, id_value in sorted(expected.items())
        )
        text = text[:split.start(3)] + body + additions + text[split.end(3):]
        if read_owned_entries(ET.fromstring(text), container, tag, attribute) != expected:
            raise ValueError(f'Incomplete owned {container} update')
    return text.encode('utf-8')


def validate_closure(symbols: dict, folder_ids: dict, document: ET.Element) -> None:
    ids: dict[str, str] = {}
    exports = {
        root.get('linkageIdentifier')
        for root in symbols.values()
        if root.get('linkageExportForAS') == 'true'
    }
    for name, root in symbols.items():
        if not owned(name) or root.get('name') != name:
            raise ValueError(f'Wrong library path for {name}')
        timeline = root.find(f'{N}timeline/{N}DOMTimeline')
        if timeline is None or timeline.get('name') != name.rsplit('/', 1)[-1]:
            raise ValueError(f'Wrong timeline leaf for {name}')
        for placement in root.iter(N + 'DOMSymbolInstance'):
            target = placement.get('libraryItemName')
            if target not in symbols:
                raise ValueError(f'{name}: broken symbol reference {target}')

    for name, value in [
        *(('folder ' + n, v) for n, v in folder_ids.items()),
        *((n, r.get('itemID')) for n, r in symbols.items()),
    ]:
        if not value or not re.fullmatch(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{8}', value):
            raise ValueError(f'{name}: invalid itemID {value}')
        if max(int(half, 16) for half in value.split('-')) >= 2**31:
            raise ValueError(f'{name}: CS6 would clamp itemID {value}')
        low = value.lower()
        if low in ids:
            raise ValueError(f'{name}: itemID {value} collides with {ids[low]}')
        ids[low] = name

    for container in ('folders', 'symbols', 'media'):
        for item in document.findall(f'{N}{container}/*'):
            name = item.get('name') or item.get('href', '')
            if not owned(name) and item.get('itemID', '').lower() in ids:
                raise ValueError(f'itemID collision against existing library entry {name}')

    for path in LIBRARY.rglob('*.xml'):
        if owned(path.relative_to(LIBRARY).as_posix()):
            continue
        with path.open('rb') as stream:
            _, other = next(ET.iterparse(stream, events=('start',)))
        if other.get('itemID', '').lower() in ids or other.get('linkageIdentifier') in exports:
            raise ValueError(f'Conflicting symbol in existing library: {path}')


def install(symbols: dict, *, check: bool = False) -> list[str]:
    raw = DOCUMENT.read_bytes()
    doc = ET.fromstring(raw)
    actual, writes = {}, {}
    owned_root = LIBRARY / PREFIX
    stale: list[Path] = []
    if owned_root.exists():
        for path in sorted(owned_root.rglob('*.xml')):
            name = path.relative_to(LIBRARY).as_posix()[:-4]
            if name not in symbols:
                stale.append(path)
    for name, root in symbols.items():
        path = LIBRARY / (name + '.xml')
        current = path.read_bytes() if path.is_file() else None
        desired = xml_bytes(root)
        if current != desired:
            writes[path] = desired
        actual[name] = ET.fromstring(desired)

    previous_folders = read_owned_entries(doc, 'folders', 'DOMFolderItem', 'name')
    folder_ids = {
        name: previous_folders.get(name) or item_id('folder/' + name)
        for name in folders_for(symbols)
    }
    validate_closure(actual, folder_ids, doc)
    updated = update_document(raw, actual, folder_ids)
    if raw != updated:
        writes[DOCUMENT] = updated
    if not check:
        if DOCUMENT.read_bytes() != raw:
            raise ValueError('DOMDocument changed during preparation.')
        for path in stale:
            path.unlink()
        for path, data in writes.items():
            atomic_write(path, data)
    return [path.relative_to(ROOT).as_posix() for path in [*stale, *writes]]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Verify generated closure without writing')
    args = parser.parse_args()
    symbols, report = generate()
    changed = install(symbols, check=args.check)
    report.update(mode='check' if args.check else 'build', changed=len(changed))
    if args.check and changed:
        report['firstDifferences'] = changed[:12]
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return int(args.check and bool(changed))


if __name__ == '__main__':
    raise SystemExit(main())
