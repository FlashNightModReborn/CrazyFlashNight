"""Assemble Issue #399 SVG masters into native AS2 XFL symbols."""
from __future__ import annotations

import argparse
from collections import Counter
import copy
from functools import cache
import hashlib
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO
import json
import math
from pathlib import Path, PurePosixPath
import re
import sys
from tempfile import NamedTemporaryFile
from xml.etree import ElementTree as ET
from xml.sax.saxutils import quoteattr

from fontTools.pens.basePen import BasePen
from fontTools.svgLib.path import parse_path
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
N = '{' + base.NS + '}'
E = base.E
STOP = 'stop();'
VANISH = 'stop();\nthis.removeMovieClip();'
MATRIX_KEYS = ('a', 'b', 'c', 'd', 'tx', 'ty')
SHAPES = {'path', 'ellipse', 'circle', 'rect', 'polygon', 'polyline', 'line'}
INHERITED = {'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-opacity',
             'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'visibility'}
URL = re.compile(r'url\(#([^)]+)\)')
HREF = '{http://www.w3.org/1999/xlink}href'
CODEX = ROOT / 'flashswf/arts/new/Codex专用素材/LIBRARY'
ROCKET_REFERENCE = ROOT / (
    'flashswf/arts/原版素材库-子弹/LIBRARY/子弹-炮弹与爆炸组/重型火箭弹.xml'
)


def owned(name):
    return name == PREFIX or name.startswith(PREFIX + '/')


def item_id(name):
    # CS6 parses both halves as signed integers. Reserve the low 20 bits of
    # a separate prefix and check the complete library for collisions.
    digest = hashlib.sha256(name.encode('utf-8')).hexdigest()
    return f"{CONFIG['itemIDPrefix']}-{0x1000 + int(digest[:5], 16) % 0xff000:08x}"


def xml_bytes(element):
    ET.indent(element, space='  ')
    root = etree.fromstring(ET.tostring(element, encoding='utf-8'))
    for script in root.iter(N + 'script'):
        # lxml splits embedded CDATA terminators without changing script text.
        script.text = etree.CDATA(script.text or '')
    return etree.tostring(root, encoding='utf-8', xml_declaration=True) + b'\n'


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, prefix='.sam4-', delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(data)
            stream.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def matrix(element, values):
    attributes = {key: base.fmt(value) for key, value, identity in zip(MATRIX_KEYS, values, base.I)
                  if value != identity}
    if attributes:
        E('Matrix', attributes, E('matrix', parent=element))


def place(name, transform=base.I, *, movie=False, named=None, alpha=1, glow=None):
    attributes = {'libraryItemName': name}
    if not movie:
        attributes.update(symbolType='graphic', loop='single frame', firstFrame='0')
    if named:
        attributes['name'] = named
    element = E('DOMSymbolInstance', attributes)
    matrix(element, transform)
    E('Point', parent=E('transformationPoint', parent=element))
    if alpha != 1:
        E('Color', {'alphaMultiplier': base.fmt(alpha)}, E('color', parent=element))
    if glow:
        E('GlowFilter', glow, E('filters', parent=element))
    return element


def move(x, y=0):
    return 1, 0, 0, 1, x, y


def twip(value):
    return round(value * 20) / 20


def focus(center, scale, degrees=0):
    x, y = center
    angle = math.radians(degrees)
    a, b = (round(scale * value * 65536) / 65536
            for value in (math.cos(angle), math.sin(angle)))
    return a, b, -b, a, twip(-a * x + b * y), twip(-b * x - a * y)


def frame(index, elements=(), *, duration=1, script=None, label=None):
    attributes = {'index': index, 'keyMode': '9728'}
    if duration != 1:
        attributes['duration'] = duration
    if label:
        attributes.update(name=label, labelType='name')
    result = E('DOMFrame', attributes)
    if script is not None:
        E('script', parent=E('Actionscript', parent=result)).text = script
    E('elements', parent=result).extend(elements)
    return result


def layer(name, frames, **attributes):
    result = E('DOMLayer', {'name': name, 'color': '#4FFF4F', **attributes})
    E('frames', parent=result).extend(frames)
    return result


def symbol(symbols, name, layers, *, movie=False, linkage=None):
    attributes = {'name': name, 'itemID': item_id(name)}
    if not movie:
        attributes['symbolType'] = 'graphic'
    if linkage:
        attributes.update(linkageExportForAS='true', linkageIdentifier=linkage,
                          linkageExportInFirstFrame='true')
    result = E('DOMSymbolItem', attributes)
    timeline = E('DOMTimeline', {'name': name.rsplit('/', 1)[-1]}, E('timeline', parent=result))
    E('layers', parent=timeline).extend(layers)
    if name in symbols:
        raise ValueError(f'Duplicate generated symbol {name}')
    symbols[name] = result
    return name


def masked(symbols, name, mask, art):
    return symbol(symbols, name, [
        layer('遮罩', [frame(0, mask)], layerType='mask', locked='true'),
        layer('图形', [frame(0, art)], parentLayerIndex='0', locked='true'),
    ])


class ArcPen(BasePen):
    """Use fontTools to resolve SVG arcs, then emit the legacy quadratic format."""

    def __init__(self):
        super().__init__(None)
        self.paths = []

    def _moveTo(self, point):
        self.start = self.current = point
        self.segments = []

    def _lineTo(self, point):
        self.segments.append(('L', point))
        self.current = point

    def _qCurveToOne(self, control, end):
        self.segments.append(('Q', control, end))
        self.current = end

    def _curveToOne(self, first, second, end):
        self.segments.extend(base.cubic_q(self.current, first, second, end, tol=0.025))
        self.current = end

    def _closePath(self):
        if self.current != self.start:
            self._lineTo(self.start)
        self.paths.append((self.start, self.segments, True))

    def _endPath(self):
        if self.segments:
            self.paths.append((self.start, self.segments, False))


def paths_for(element):
    if base.tag(element) == 'path' and re.search('[Aa]', element.get('d', '')):
        pen = ArcPen()
        parse_path(element.get('d'), pen)
        return pen.paths
    return base.primitive(element)


def bounds(paths):
    points = []
    for start, segments, _ in paths:
        points.append(start)
        for segment in segments:
            end = segment[-1]
            points.append(end)
            if segment[0] == 'Q':
                control = segment[1]
                for axis in (0, 1):
                    denominator = start[axis] - 2 * control[axis] + end[axis]
                    if denominator:
                        t = (start[axis] - control[axis]) / denominator
                        if 0 < t < 1:
                            points.append(tuple((1-t)**2 * a + 2*(1-t)*t*b + t*t*c
                                                for a, b, c in zip(start, control, end)))
            start = end
    x, y = zip(*points)
    return min(x), min(y), max(x), max(y)


def scalar(raw, full=1):
    raw = str(raw)
    return float(raw[:-1]) * full / 100 if raw.endswith('%') else float(raw)


class Artwork(base.Writer):
    def __init__(self, source, symbols, key):
        super().__init__(source)
        self.symbols = symbols
        self.key = key
        self.ids = {element.get('id'): element for element in self.root.iter() if element.get('id')}
        _, _, self.width, self.height = base.nums(self.root.get('viewBox'))
        self.clips = set()

    def paint_gradient(self, parent, paint, transform, alpha, geometry):
        match = URL.fullmatch(paint)
        if not match:
            super().paint(parent, paint, {}, transform, alpha)
            return

        gradient = self.grads[match[1]]
        units = gradient.get('gradientUnits', 'objectBoundingBox')
        if units == 'objectBoundingBox':
            x0, y0, x1, y1 = bounds(geometry)
            transform = base.mul(transform, (x1-x0, 0, 0, y1-y0, x0, y0))
            width = height = 1
        elif units == 'userSpaceOnUse':
            width, height = self.width, self.height
        else:
            raise ValueError(f'{self.key}: unsupported gradient units {units}')
        transform = base.mul(transform, base.transform(gradient.get('gradientTransform')))
        if gradient.get('href') or gradient.get(HREF):
            raise ValueError(f'{self.key}: gradient inheritance requires explicit stops')
        if gradient.get('spreadMethod', 'pad') != 'pad':
            raise ValueError(f'{self.key}: unsupported gradient spread method')

        def coord(key, default, axis):
            return scalar(gradient.get(key, default), axis)

        if base.tag(gradient) == 'linearGradient':
            x1, y1 = coord('x1', '0%', width), coord('y1', '0%', height)
            x2, y2 = coord('x2', '100%', width), coord('y2', '0%', height)
            a, b = (x2-x1)/1638.4, (y2-y1)/1638.4
            native = E('LinearGradient', {'spreadMethod': 'extend'}, parent)
            basis = a, b, -b, a, (x1+x2)/2, (y1+y2)/2
        else:
            cx, cy = coord('cx', '50%', width), coord('cy', '50%', height)
            radius = coord('r', '50%', math.hypot(width, height) / math.sqrt(2))
            dx, dy = coord('fx', cx, width) - cx, coord('fy', cy, height) - cy
            focal = math.hypot(dx, dy) / radius
            if not 0 <= focal < 1 or coord('fr', 0, radius):
                raise ValueError(f'{self.key}: unsupported radial gradient focal geometry')
            angle = math.atan2(dy, dx)
            a, b = math.cos(angle)*radius/819.2, math.sin(angle)*radius/819.2
            native = E('RadialGradient', {'focalPointRatio': base.fmt(focal)}, parent)
            basis = a, b, -b, a, cx, cy
        result = base.mul(transform, basis)
        if not all(map(math.isfinite, result)) or result[0]*result[3] == result[1]*result[2]:
            raise ValueError(f'{self.key}: singular gradient {match[1]}')
        matrix(native, result)

        stops = [base.style(stop) for stop in gradient if base.tag(stop) == 'stop']
        ratios = [scalar(stop['offset']) for stop in stops]
        if not 2 <= len(stops) <= 15 or ratios != sorted(ratios) or not 0 <= ratios[0] <= ratios[-1] <= 1:
            raise ValueError(f'{self.key}: invalid gradient stops {match[1]}')
        for ratio, stop in zip(ratios, stops):
            E('GradientEntry', {'ratio': base.fmt(ratio),
                               'color': base.color(stop.get('stop-color', '#000000')),
                               'alpha': base.fmt(alpha * scalar(stop.get('stop-opacity', 1)))}, native)

    def draw(self, geometry, paths, attrs, transform, fill, stroke):
        result = E('DOMShape', {'isFloating': 'true'})
        opacity = scalar(attrs.get('opacity', 1))
        if fill != 'none':
            style = E('FillStyle', {'index': '1'}, E('fills', parent=result))
            self.paint_gradient(style, fill, transform, opacity * scalar(attrs.get('fill-opacity', 1)), geometry)
            paths = [(start, segments + ([('L', start)] if segments[-1][-1] != start else []), True)
                     for start, segments, _ in paths]
            # The pinned nonzero compounds use disjoint exteriors and
            # opposite-wound holes. Native fill sides can share this
            # orientation pass with the even-odd compounds and clip paths.
            paths = base.normalize(paths)
        if stroke != 'none':
            style = E('StrokeStyle', {'index': '1'}, E('strokes', parent=result))
            scale = math.sqrt(abs(transform[0]*transform[3] - transform[1]*transform[2]))
            caps = {'butt': 'none', 'round': 'round', 'square': 'square'}
            joint = attrs.get('stroke-linejoin', 'miter')
            stroke_style = E('SolidStroke', {
                'weight': base.fmt(scalar(attrs.get('stroke-width', 1)) * scale),
                'scaleMode': 'normal', 'caps': caps[attrs.get('stroke-linecap', 'butt')],
                'joints': joint,
            }, style)
            if joint == 'miter':
                stroke_style.set('miterLimit', attrs.get('stroke-miterlimit', '4'))
            self.paint_gradient(E('fill', parent=stroke_style), stroke, transform,
                                opacity * scalar(attrs.get('stroke-opacity', 1)), geometry)
        edges = E('edges', parent=result)
        for path in paths:
            style = {'edges': base.edge_string(path)}
            if fill != 'none':
                style['fillStyle0'] = '1'
            if stroke != 'none':
                style['strokeStyle'] = '1'
            E('Edge', style, edges)
            self.segment_count += len(path[1])
        self.shape_count += 1
        return result

    def shape(self, element, attrs, transform):
        geometry = [path for path in paths_for(element) if path[1]]
        paths = [(base.point(start, transform),
                  [(segment[0], *(base.point(p, transform) for p in segment[1:])) for segment in segments],
                  closed) for start, segments, closed in geometry]
        fill, stroke = attrs.get('fill', '#000000'), attrs.get('stroke', 'none')
        if not paths or (fill == stroke == 'none'):
            return []
        if fill != 'none' and stroke != 'none' and any(not path[2] for path in paths):
            # SVG closes the painted interior of an open path while leaving its stroke open.
            return [self.draw(geometry, paths, attrs, transform, fill, 'none'),
                    self.draw(geometry, paths, attrs, transform, 'none', stroke)]
        return [self.draw(geometry, paths, attrs, transform, fill, stroke)]

    def walk(self, element, inherited=None, parent_matrix=base.I, *, mask=False):
        tag = base.tag(element)
        if tag in ('defs', 'title', 'desc', 'metadata'):
            return []
        attrs = base.style(element, {k: v for k, v in (inherited or {}).items() if k in INHERITED})
        transform = base.mul(parent_matrix, base.transform(attrs.get('transform')))
        if attrs.get('display') == 'none' or attrs.get('visibility') in ('hidden', 'collapse'):
            return []
        if tag in ('g', 'svg'):
            if scalar(attrs.get('opacity', 1)) != 1:
                raise ValueError(f'{self.key}: group opacity needs isolated compositing')
            art = [placement for child in element for placement in self.walk(child, attrs, transform, mask=mask)]
        elif tag == 'use':
            ref = attrs.get('href') or attrs.get(HREF, '')
            if not ref.startswith('#'):
                raise ValueError(f'{self.key}: use requires a local SVG reference')
            offset = move(scalar(attrs.get('x', 0)), scalar(attrs.get('y', 0)))
            art = self.walk(self.ids[ref[1:]], attrs, base.mul(transform, offset), mask=mask)
        elif tag in SHAPES:
            if mask:
                attrs.update(fill='#FFFFFF', stroke='none', opacity='1', **{'fill-opacity': '1'})
            art = self.shape(element, attrs, transform)
        else:
            raise ValueError(f'{self.key}: unsupported SVG element {tag}')

        if 'clip-path' not in attrs:
            return art
        clip_id = URL.fullmatch(attrs['clip-path'])[1]
        clip = self.ids[clip_id]
        if clip_id in self.clips or clip.get('clipPathUnits', 'userSpaceOnUse') != 'userSpaceOnUse':
            raise ValueError(f'{self.key}: clip must be a unique user-space mask: {clip_id}')
        self.clips.add(clip_id)
        clip_matrix = base.mul(transform, base.transform(clip.get('transform')))
        clip_art = [placement for child in clip for placement in self.walk(child, clip.attrib, clip_matrix, mask=True)]
        # Some source meshes contain an outline and an intentionally empty
        # detail group. Preserve the empty masked layer as authored.
        if not clip_art or (not art and len(element)):
            raise ValueError(f'{self.key}: missing mask geometry or detail at {clip_id}')
        name = masked(self.symbols, f'{PREFIX}/遮罩/{self.key}/{clip_id}', clip_art, art)
        return [place(name)]

    def parts(self):
        parts = {}
        for element in self.root:
            if base.tag(element) in ('defs', 'title', 'desc', 'metadata'):
                continue
            part = element.attrib['id']
            art = self.walk(element, base.style(self.root), base.transform(self.root.get('transform')))
            if not art:
                raise ValueError(f'{self.key}: empty SVG part {part}')
            parts[part] = symbol(self.symbols, f'{PREFIX}/分件/{self.key}/{part}',
                                 [layer(part, [frame(0, art)])])
        if self.clips != {key for key, element in self.ids.items() if base.tag(element) == 'clipPath'}:
            raise ValueError(f'{self.key}: an SVG clip path was not converted')
        return parts


def vector_shapes(markup):
    svg = f'<svg viewBox="-100 -100 200 200">{markup}</svg>'
    writer = Artwork(BytesIO(svg.encode('utf-8')), {}, 'native effects')
    return writer.walk(writer.root)


COMPONENT = PREFIX + '/组件/'
MUZZLE = COMPONENT + '枪口标记'
ICON_MASK = COMPONENT + '24像素遮罩'
ICON_SHADOW = COMPONENT + '24像素底影'
HITBOX = COMPONENT + '子弹碰撞框'


def add_wrappers(symbols):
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
    hitbox_art = vector_shapes('<rect x="-.5" y="-.5" width="1" height="1" fill="#FFFFFF"/>')
    symbol(symbols, HITBOX, [layer('碰撞边界', [frame(0, hitbox_art)])], movie=True)


def muzzle_glow(symbols, name, core, rim, rx, ry, alpha, *, barrel_reflection=False):
    reflection = '''
        <ellipse cx="-35" cy="-4" rx="55" ry="7" fill="url(#halo)" fill-opacity="0.65"/>
    ''' if barrel_reflection else ''
    return symbol(symbols, COMPONENT + name, [layer('枪口辉光', [frame(0, vector_shapes(f'''
        <defs>
          <radialGradient id="halo">
            <stop offset="0" stop-color="{core}" stop-opacity="{alpha}"/>
            <stop offset="0.38" stop-color="{rim}" stop-opacity="{alpha*0.76}"/>
            <stop offset="1" stop-color="{rim}" stop-opacity="0"/>
          </radialGradient>
        </defs>
        {reflection}
        <ellipse cx="2" cy="0" rx="{rx}" ry="{ry}" fill="url(#halo)"/>
        <ellipse cx="1" cy="0" rx="{rx*0.38}" ry="{ry*0.38}" fill="url(#halo)"/>
    '''))])])


def weapon_effects(symbols, source, spec):
    if source == 'Laser.svg':
        kick = muzzle_glow(symbols, 'XL2-脉冲光', '#D4FFF4', '#27F5A9', 21, 13, .69)
        ray = muzzle_glow(symbols, 'XL2-死亡激光辉光', '#E4FFE9', '#28F67D', 36, 22, .94,
                          barrel_reflection=True)
        upper, lower = spec['muzzle'], spec['lowerMuzzle']
        return {
            'upper_kick': [place(kick, move(upper[0]-14, upper[1]))],
            'lower_kick': [place(kick, move(lower[0]-14, lower[1]))],
            'death_ray': [place(ray, move(*upper)), place(ray, move(*lower))],
        }
    if source == 'Cannon.svg':
        x, y = spec['muzzle']
        warm = muzzle_glow(symbols, 'SBC-蓄力1', '#FFE2AA', '#C47830', 25, 42, .55)
        hot = muzzle_glow(symbols, 'SBC-蓄力2', '#FFF2A6', '#FF730C', 35, 56, .82)
        white = muzzle_glow(symbols, 'SBC-蓄力3', '#FFFDF3', '#FF6B14', 48, 73, .99)
        return {'charge1': [place(warm, move(x, y))],
                'charge2': [place(hot, move(x-8, y))],
                'charge3': [place(white, move(x-14, y))]}
    return {}


def poses(part, label):
    if part == 'rocket' and label == 'empty':
        return None
    if (part, label) in (('near-upper', 'upper_kick'), ('near-lower', 'lower_kick')):
        return -14
    return {'fire': -10, 'charge2': -8, 'charge3': -14}.get(label, 0)


def weapon(symbols, source, spec, variant, parts, effects):
    labels = spec['frames']
    hide = set(variant['hide'])
    if hide - parts.keys():
        raise ValueError(f'{source}: missing hidden layers {hide - parts.keys()}')
    animation_layers = [layer('动作', [frame(i, script=STOP, label=label) for i, label in enumerate(labels)])]
    if effects:
        animation_layers.append(layer('枪口辉光', [
            frame(i, copy.deepcopy(effects.get(label, []))) for i, label in enumerate(labels)
        ]))
    still_layers = []
    for part, name in reversed(parts.items()):
        if part in hide:
            animation_layers.append(layer(part, [frame(0, duration=len(labels))], visible='false'))
            continue
        offsets = [poses(part, label) for label in labels]
        if offsets == [0] * len(labels):
            frames = [frame(0, [place(name)], duration=len(labels))]
        else:
            frames = [frame(i, [] if offset is None else [place(name, move(offset))])
                      for i, offset in enumerate(offsets)]
        animation_layers.append(layer(part, frames))
        still_layers.append(layer(part, [frame(0, [place(name)])]))

    dressup, icon = variant['dressup'], variant['icon']
    animation = symbol(symbols, COMPONENT + dressup + '-动画', animation_layers, movie=True)
    still = symbol(symbols, COMPONENT + dressup + '-整枪', still_layers)
    scale = spec['dressupScale']
    mount = focus(spec['grip'], scale)
    muzzle = tuple(map(twip, base.point(spec['muzzle'], mount)))
    # 后续作者只缩过普通XPML21动画，枪口/图标的既有校准保持原样。
    animation_scale = variant.get('animationScale', scale)
    animation_mount = animation_scale, 0, 0, animation_scale, mount[4], mount[5]
    # #541: the restored shipping wrappers changed the XPML/A24/SBC placements.
    # Keep the measured muzzle and visible gun in one explicit source recipe.
    restored = variant.get('restoredPlacement')
    if restored is not None:
        assert source in ('RocketLauncher.svg', 'Devastator.svg', 'Cannon.svg') and len(restored['animationMatrix']) == 6
        animation_mount = tuple(restored['animationMatrix'])
        muzzle = tuple(restored['muzzle'])
    symbol(symbols, PREFIX + '/' + dressup, [
        layer('停止', [frame(0, script=STOP)]),
        layer('枪口接口', [frame(0, [place(MUZZLE, move(*muzzle), movie=True, named='枪口位置')])]),
        layer('原生分件', [frame(0, [place(animation, animation_mount, movie=True, named='动画')])]),
    ], movie=True, linkage=dressup)

    crop = variant['iconCrop']
    cropped = masked(symbols, COMPONENT + icon + '-特写', [place(ICON_MASK)],
                     [place(still, focus(crop['center'], crop['scale'], crop['degrees']))])
    x0, y0, x1, y1 = CONFIG['sources'][source]['contour']
    center = (x0+x1)/2, (y0+y1)/2
    drop = scale * CONFIG['holderScale']
    # Frame 2 keeps the exact holder multiplier. Only its translation snaps to twips.
    display = drop, 0, 0, drop, twip(-drop*center[0]), twip(-drop*center[1])
    symbol(symbols, PREFIX + '/' + icon, [
        layer('停止', [frame(0, duration=2, script=STOP)]),
        layer('底影与取景', [
            frame(0, [place(ICON_SHADOW), place(cropped)]),
            frame(1, [place(still, display)]),
        ]),
    ], movie=True, linkage=icon)
    # Recipe/icon calibration and restored visible placement are different measurements.
    return {'nominalLength': round((x1-x0)*scale, 3), 'gripTranslation': list(animation_mount[4:]),
            'visibleLength': round((x1-x0)*abs(animation_mount[0]), 3),
            'muzzle': list(muzzle), 'dropScale': drop}


def graphic(symbols, name, markup, *, movie=False):
    return symbol(symbols, COMPONENT + name, [layer('矢量', [frame(0, vector_shapes(markup))])], movie=movie)


def ammo_icon(symbols, cannonball, center):
    spec = CONFIG['ammoIcon']
    badge = graphic(symbols, '炮弹弹药-底徽', '''
        <circle r="11.35" fill="#202823" stroke="#101714" stroke-width="0.65"/>
        <circle r="10.8" fill="none" stroke="#C1B17A" stroke-width="1.05"/>
        <path d="M-8 -7.5 Q-4 -11 3 -10.15" fill="none" stroke="#F4E3A0" stroke-width="0.65" stroke-linecap="round"/>
        <path d="M5.4 9.45 Q8.3 7.8 9.65 5.25" fill="none" stroke="#749877" stroke-width="0.7" stroke-linecap="round"/>
    ''')
    art = masked(symbols, COMPONENT + '炮弹弹药-取景', [place(ICON_MASK)], [
        place(badge), place(cannonball, focus(center, spec['scale'])),
    ])
    symbol(symbols, PREFIX + '/' + spec['linkage'], [
        layer('停止', [frame(0, script=STOP)]),
        layer('炮弹与徽边', [frame(0, [place(ICON_SHADOW), place(art)])]),
    ], movie=True, linkage=spec['linkage'])


def explosion_script(reference, kind, power, z):
    changes = {
        '子弹种类 = "普通爆炸";': '子弹种类 = ' + json.dumps(kind, ensure_ascii=False) + ';',
        'if(!子弹威力)\n{\n   子弹威力 = 1000;\n}': f'子弹威力 = {power};',
        'Z轴攻击范围 = 150;': f'Z轴攻击范围 = {z};',
    }
    for before, after in changes.items():
        if reference.count(before) != 1:
            raise ValueError(f'Heavy rocket reference changed at {before!r}')
        reference = reference.replace(before, after, 1)
    return reference


def flight_layer(name, elements, vanish_index, **attrs):
    return layer(name, [frame(0, elements, duration=vanish_index), frame(vanish_index)], **attrs)


def bullet(symbols, linkage, hitbox, visual_layers, vanish, *, flight_frames=1, start=STOP):
    x0, y0, x1, y1 = hitbox
    transform = x1-x0, 0, 0, y1-y0, twip((x0+x1)/2), twip((y0+y1)/2)
    area = place(HITBOX, transform, movie=True, named='area', alpha=0)
    actions = [frame(0, script=start)]
    if flight_frames == 2:
        actions.append(frame(1, script=STOP))
    actions.append(frame(flight_frames, script=vanish))
    symbol(symbols, PREFIX + '/' + linkage, [
        layer('Labels Layer', [frame(0, duration=flight_frames), frame(flight_frames, label='消失')]),
        layer('Script Layer', actions),
        flight_layer('碰撞区', [area], flight_frames, outline='true', useOutlineView='true'),
        *visual_layers,
    ], movie=True, linkage=linkage)


def flame_poses(symbols):
    amber = vector_shapes('''
        <defs>
          <radialGradient id="heat">
            <stop offset="0.56" stop-color="#FF9B39" stop-opacity="0"/>
            <stop offset="0.71" stop-color="#FFD191" stop-opacity="0.85"/>
            <stop offset="0.84" stop-color="#FF7A20" stop-opacity="0.75"/>
            <stop offset="1" stop-color="#FF6D17" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <ellipse cx="-2" cy="0" rx="31" ry="28" fill="url(#heat)"/>
        <path d="M-20 -14 Q-28 -12 -38 -5 Q-31 -6 -30 0 Q-32 4 -41 8 Q-27 11 -19 15Z"
              fill="#FF952C" fill-opacity="0.68"/>
    ''')
    blazing = vector_shapes('''
        <defs>
          <radialGradient id="heat">
            <stop offset="0.42" stop-color="#FFF7DE" stop-opacity="0"/>
            <stop offset="0.60" stop-color="#FFF8BA" stop-opacity="0.98"/>
            <stop offset="0.78" stop-color="#FF9B35" stop-opacity="0.9"/>
            <stop offset="1" stop-color="#FF4F11" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="flame" x1="1" x2="0" y1="0" y2="0">
            <stop offset="0" stop-color="#FFF1A8"/>
            <stop offset="0.51" stop-color="#FF7D1B" stop-opacity="0.95"/>
            <stop offset="1" stop-color="#EF4B13" stop-opacity="0.18"/>
          </linearGradient>
        </defs>
        <path d="M-14 -23 Q-29 -31 -42 -21 Q-28 -22 -27 -13
                 Q-38 -17 -52 -5 Q-41 -7 -38 1 Q-45 5 -54 6
                 Q-43 16 -29 13 Q-34 20 -45 22 Q-26 29 -12 23Z" fill="url(#flame)"/>
        <ellipse cx="-5" cy="0" rx="38" ry="34" fill="url(#heat)"/>
        <path d="M-26 -20 Q-15 -28 0 -27 Q-12 -25 -21 -17Z" fill="#FFF9C6" fill-opacity="0.91"/>
        <path d="M-26 16 Q-16 25 -2 27 Q-19 28 -29 19Z" fill="#FFBE55" fill-opacity="0.9"/>
    ''')
    return symbol(symbols, COMPONENT + '烈焰层', [
        layer('蓄力停帧', [frame(i, script=STOP) for i in range(3)]),
        layer('火焰', [frame(0), frame(1, amber), frame(2, blazing)]),
    ], movie=True)


CANNONBALL_START = '''stop();
this.球体.gotoAndStop(1);
var chargeStage:Number = this.samChargeStage;
if (chargeStage != 2 && chargeStage != 3) chargeStage = 1;
this.烈焰层.gotoAndStop(chargeStage);
this.sam4BallRadius = __BALL_RADIUS__;
'''


def bullets(symbols, art):
    specs = CONFIG['bullets']
    reference = ET.parse(ROCKET_REFERENCE).getroot()
    vanish_index = reference.find(f'.//{N}DOMFrame[@name="消失"]').get('index')
    rockets_vanish = reference.find(f'.//{N}DOMFrame[@index="{vanish_index}"]/{N}Actionscript/{N}script').text
    if ('子弹属性.lockShooterAttributes = true;' not in rockets_vanish
            or not rockets_vanish.rstrip().endswith('this.removeMovieClip();')):
        raise ValueError('Heavy rocket reference changed its lock or removal contract')
    rocket = specs['rocket']
    missile = art[rocket['source']]
    transform = focus(rocket['center'], rocket['scale'])
    trail = graphic(symbols, '制导火箭-尾迹', '''
        <defs><linearGradient id="wake">
          <stop offset="0" stop-color="#48DCCB" stop-opacity="0"/>
          <stop offset="0.63" stop-color="#54EFD4" stop-opacity="0.5"/>
          <stop offset="1" stop-color="#D0FFEE" stop-opacity="0.9"/>
        </linearGradient></defs>
        <path d="M-71 0 Q-58 -2.9 -41 -4 L-41 3.6 Q-58 1.6 -71 0Z" fill="url(#wake)"/>
    ''')
    glint = graphic(symbols, '制导火箭-制导光', '''
        <defs><radialGradient id="glint">
          <stop offset="0" stop-color="#DCFFF4" stop-opacity="0.9"/>
          <stop offset="0.45" stop-color="#61FFDB" stop-opacity="0.72"/>
          <stop offset="1" stop-color="#26F5B0" stop-opacity="0"/>
        </radialGradient></defs>
        <ellipse cx="40.5" cy="-0.1" rx="5.4" ry="2.6" fill="url(#glint)"/>
        <path d="M41 -1.2 L43 -0.1 L41 1Z" fill="#BDFEE8"/>
    ''')
    rocket_vanish = rockets_vanish.replace('击中地图效果 = "";',
        f'击中地图效果 = "{rocket["mapHitEffect"]}";')
    bullet(symbols, rocket['linkage'], rocket['hitbox'],
           [flight_layer('火箭', [place(missile, transform)], 2)], rocket_vanish, flight_frames=2, start=None)
    bullet(symbols, rocket['guidedLinkage'], rocket['hitbox'], [
        flight_layer('制导光', [place(glint)], 2),
        flight_layer('火箭', [place(missile, transform)], 2),
        flight_layer('尾迹', [place(trail)], 2),
    ], rockets_vanish, flight_frames=2, start=None)

    grenade = graphic(symbols, '毁灭者-穿刺榴弹', '''
        <defs>
          <linearGradient id="trail">
            <stop offset="0" stop-color="#E8BA5C" stop-opacity="0"/>
            <stop offset="1" stop-color="#FFCF66" stop-opacity="0.58"/>
          </linearGradient>
          <linearGradient id="steel" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#3C3C3F"/><stop offset="0.29" stop-color="#E2E9E8"/>
            <stop offset="0.48" stop-color="#A1A6A4"/><stop offset="1" stop-color="#43494B"/>
          </linearGradient>
          <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#7C521D"/><stop offset="0.32" stop-color="#FFF1AA"/>
            <stop offset="0.56" stop-color="#CC963B"/><stop offset="1" stop-color="#6E461B"/>
          </linearGradient>
        </defs>
        <path d="M-48 0 Q-33 -2.8 -16 -4 L-14 4 Q-33 2.3 -48 0Z" fill="url(#trail)"/>
        <path d="M-17 -5 L0 -5 L5 -4 L11 -3.6 L20 0 L11 3.6 L5 4 L0 5 L-17 5 L-20 2.8 L-20 -2.8Z"
              fill="url(#steel)" stroke="#29272B" stroke-width="0.7" stroke-linejoin="round"/>
        <path d="M3 -4.3 L11 -3.6 L20 0 L11 3.6 L3 4.3Z" fill="url(#gold)"/>
        <path d="M-13 -5 H-10 V5 H-13Z M-7 -5 H-5 V5 H-7Z" fill="url(#gold)"/>
        <path d="M-17 -2.8 H10 L15 -1.1" fill="none" stroke="#FFF4B8" stroke-width="0.6"
              stroke-opacity="0.8" stroke-linecap="round"/>
    ''')
    devastator = specs['devastator']
    bullet(symbols, devastator['linkage'], devastator['hitbox'],
           [flight_layer('榴弹', [place(grenade)], 1)],
           explosion_script(rockets_vanish, '普通爆炸', 'Math.round((子弹威力 || 1000) * 0.4)', 80))

    bolt = graphic(symbols, 'XL2-慢光脉冲', '''
        <defs><linearGradient id="pulse">
          <stop offset="0" stop-color="#1EB777" stop-opacity="0"/>
          <stop offset="0.40" stop-color="#35FFC1" stop-opacity="0.7"/>
          <stop offset="0.8" stop-color="#9DFFE2"/><stop offset="1" stop-color="#E1FFF6"/>
        </linearGradient></defs>
        <path d="M-29 0 Q-12 -6.5 9 -4 Q15 -3.2 20 0 Q15 3.2 9 4 Q-12 6.5 -29 0Z" fill="url(#pulse)"/>
        <path d="M-14 0 Q1 -3 12 -2.1 L20 0 L12 2.1 Q1 3 -14 0Z" fill="#C1FFEE" fill-opacity="0.86"/>
        <path d="M-12 -3.4 L3 -4.45 L12 -3.5 L1 -3.6Z" fill="#2BDB72" fill-opacity="0.8"/>
    ''', movie=True)
    pulse = specs['pulse']
    glowing_bolt = place(bolt, movie=True, glow={'blurX': '8', 'blurY': '7', 'color': '#2DFFAE', 'strength': '1.65'})
    bullet(symbols, pulse['linkage'], pulse['hitbox'], [flight_layer('慢光脉冲', [glowing_bolt], 1)], VANISH)

    cannonball = specs['cannonball']
    ball_art = art[cannonball['source']]
    roll_frames = cannonball['rollFrames']
    ball = symbol(symbols, COMPONENT + '球体', [layer('滚动', [
        frame(i, [place(ball_art, focus(cannonball['center'], cannonball['scale'], i*360/roll_frames))])
        for i in range(roll_frames)
    ])], movie=True)
    flames = flame_poses(symbols)
    contour = CONFIG['sources'][cannonball['source']]['contour']
    radius = (contour[3] - contour[1]) * cannonball['scale'] / 2
    cannon_start = CANNONBALL_START.replace('__BALL_RADIUS__', str(radius))
    explosion = cannonball['explosion']
    if not isinstance(explosion['kind'], str) or not explosion['kind'].strip():
        raise ValueError('cannonball.explosion.kind must name the authored explosion')
    for key in ('powerMultiplier', 'fallbackPower', 'zRange'):
        value = explosion[key]
        if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
            raise ValueError(f'cannonball.explosion.{key} must be finite and nonnegative')
    base_power = '子弹威力 || ' + base.fmt(explosion['fallbackPower'])
    power = ('Math.round(' + base_power + ')' if explosion['powerMultiplier'] == 1 else
             'Math.round((' + base_power + ') * ' + base.fmt(explosion['powerMultiplier']) + ')')
    bullet(symbols, cannonball['linkage'], cannonball['hitbox'], [
        flight_layer('滚动球体', [place(ball, movie=True, named='球体')], 1),
        flight_layer('蓄力烈焰', [place(flames, movie=True, named='烈焰层')], 1),
    ], explosion_script(rockets_vanish, explosion['kind'], power, base.fmt(explosion['zRange'])),
        start=cannon_start)


def generate():
    symbols, parts, totals, source_report = {}, {}, {}, {}
    add_wrappers(symbols)
    for source, spec in CONFIG['sources'].items():
        data = (SOURCE / source).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if digest != spec['sha256']:
            raise ValueError(f'{source}: SHA-256 {digest} differs from the source manifest')
        writer = Artwork(BytesIO(data), symbols, Path(source).stem)
        if writer.root.get('viewBox') != '0 0 960 450':
            raise ValueError(f'{source}: unexpected source coordinate system')
        parts[source] = writer.parts()
        source_shapes = sum(base.tag(node) in SHAPES for node in writer.root.iter())
        if source_shapes != writer.shape_count:
            raise ValueError(f'{source}: {source_shapes} SVG shapes but {writer.shape_count} XFL shapes')
        source_report[source] = {'sha256': digest, 'shapes': writer.shape_count,
                                 'sourceMasks': len(writer.clips), 'segments': writer.segment_count}

    for source, spec in CONFIG['weapons'].items():
        x0, _, x1, _ = CONFIG['sources'][source]['contour']
        if spec['dressupScale'] != round(spec['targetLength'] / (x1-x0) * 65536) / 65536:
            raise ValueError(f'{source}: scale does not match the target contour length')
        effects = weapon_effects(symbols, source, spec)
        for variant in spec['variants']:
            totals[variant['dressup']] = weapon(symbols, source, spec, variant, parts[source], effects)

    art = {}
    for kind in ('rocket', 'cannonball'):
        source = CONFIG['bullets'][kind]['source']
        art[source] = symbol(symbols, COMPONENT + Path(source).stem + '-总装', [
            layer(part, [frame(0, [place(name)])]) for part, name in reversed(parts[source].items())
        ])
    ball_spec = CONFIG['bullets']['cannonball']
    ammo_icon(symbols, art[ball_spec['source']], ball_spec['center'])
    bullets(symbols, art)

    exports = [root.get('linkageIdentifier') for root in symbols.values()
               if root.get('linkageExportForAS') == 'true']
    if len(exports) != 18 or len(set(exports)) != 18:
        raise ValueError('Expected 18 distinct AS2 exports')
    return symbols, {'symbols': len(symbols), 'exports': len(exports),
                     'shapes': sum(len(list(root.iter(N + 'DOMShape'))) for root in symbols.values()),
                     'masks': sum(len(root.findall(f'.//{N}DOMLayer[@layerType="mask"]')) for root in symbols.values()),
                     'sources': source_report, 'weapons': totals}


def folders_for(symbols):
    return sorted({str(parent) for name in symbols for parent in PurePosixPath(name).parents
                   if owned(str(parent))})


def read_owned_entries(doc, container, tag, attribute):
    nodes = list(doc.findall(f'./{N}{container}/{N}{tag}'))
    pairs = [(node.attrib[attribute], node.get('itemID')) for node in nodes if owned(node.attrib[attribute])]
    if len(pairs) != len(dict(pairs)):
        raise ValueError(f'Duplicate owned {container} entries')
    return dict(pairs)


def update_document(raw, symbols, folder_ids):
    doc = ET.fromstring(raw)
    text = raw.decode('utf-8')
    newline = '\r\n' if b'\r\n' in raw else '\n'
    sections = (
        ('folders', 'DOMFolderItem', 'name', folder_ids),
        ('symbols', 'Include', 'href', {name+'.xml': root.get('itemID') for name, root in symbols.items()}),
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


def validate_closure(symbols, folder_ids, document):
    ids = {}
    exports = {root.get('linkageIdentifier') for root in symbols.values()
               if root.get('linkageExportForAS') == 'true'}
    for name, root in symbols.items():
        if not owned(name) or root.get('name') != name:
            raise ValueError(f'Wrong library path for {name}')
        timeline = root.find(f'{N}timeline/{N}DOMTimeline')
        if timeline is None or timeline.get('name') != name.rsplit('/', 1)[-1]:
            raise ValueError(f'Wrong timeline leaf for {name}')
        for placement in root.iter(N + 'DOMSymbolInstance'):
            if placement.get('libraryItemName') not in symbols:
                raise ValueError(f'{name}: broken symbol reference {placement.get("libraryItemName")}')

    for name, value in [*(('folder '+name, value) for name, value in folder_ids.items()),
                        *((name, root.get('itemID')) for name, root in symbols.items())]:
        if not value or not re.fullmatch(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{8}', value):
            raise ValueError(f'{name}: invalid itemID {value}')
        if max(int(half, 16) for half in value.split('-')) >= 2**31:
            raise ValueError(f'{name}: CS6 would clamp itemID {value}')
        value = value.lower()
        if value in ids:
            raise ValueError(f'{name}: itemID {value} collides with {ids[value]}')
        ids[value] = name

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


@cache
def native_comparator():
    # The AK47 roundtrip verifier normalizes CS6's edge ordering, defaults and
    # fixed-point values. Its SVG parser shim is local to that converter.
    spec = spec_from_file_location('sam4_kylin_native_compare', ROOT / 'tools/ak47-fire-kylin-assets/build.py')
    module = module_from_spec(spec)
    primitive, search_path = base.primitive, sys.path[:]
    try:
        spec.loader.exec_module(module)
    finally:
        base.primitive = primitive
        sys.path[:] = search_path
    return module


def native_equivalent(expected, candidate):
    compare = native_comparator()
    return compare.equivalent(compare.canonical(expected), compare.canonical(candidate))


def install(symbols, *, check=False, native_bytes=None, native_folder_ids=None):
    raw = DOCUMENT.read_bytes()
    doc = ET.fromstring(raw)
    actual, writes = {}, {}
    for path in (LIBRARY / PREFIX).rglob('*.xml'):
        name = path.relative_to(LIBRARY).as_posix()[:-4]
        if name not in symbols:
            raise ValueError(f'Unexpected symbol in the generated namespace: {name}')
    for name, root in symbols.items():
        path = LIBRARY / (name+'.xml')
        current = path.read_bytes() if path.is_file() else None
        desired = xml_bytes(root) if native_bytes is None else native_bytes[name]
        if native_bytes is None and current is not None and current != desired:
            try:
                candidate = ET.fromstring(current)
                if native_equivalent(root, candidate):
                    desired = current
            except ET.ParseError:
                pass
        if current != desired:
            writes[path] = desired
        actual[name] = ET.fromstring(desired)
    previous_folders = read_owned_entries(doc, 'folders', 'DOMFolderItem', 'name')
    folder_ids = native_folder_ids if native_folder_ids is not None else {
        name: previous_folders.get(name) or item_id('folder/'+name) for name in folders_for(symbols)
    }
    if set(folder_ids) != set(folders_for(symbols)):
        raise ValueError('Owned folder set differs from the generated closure')
    validate_closure(actual, folder_ids, doc)
    updated = update_document(raw, actual, folder_ids)
    if raw != updated:
        writes[DOCUMENT] = updated
    if not check:
        if DOCUMENT.read_bytes() != raw:
            raise ValueError('The library document changed during preparation. Run the build again.')
        for path, data in writes.items():
            atomic_write(path, data)
    return [path.relative_to(ROOT).as_posix() for path in writes]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Verify the generated closure without writing')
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
