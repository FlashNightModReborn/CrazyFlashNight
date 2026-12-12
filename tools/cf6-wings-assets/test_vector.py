"""Check the radial material conversion in source coordinates, independent of Flash pixels."""
import io
import math
from pathlib import Path
from lxml import etree as E
from vector import NativePart

NS = {'x': 'http://ns.adobe.com/xfl/2008/'}


def convert(extra='', paint='fill', transform=''):
    source = '<svg xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="g" ' + extra + '>'
    source += '<stop offset="0" stop-color="#ffffff" stop-opacity="0.3"/><stop offset="1" stop-color="#000000"/>'
    source += '</radialGradient></defs><rect x="10" y="20" width="200" height="100" '
    source += 'fill="' + ('url(#g)' if paint == 'fill' else 'none') + '" '
    if paint == 'stroke':
        source += 'stroke="url(#g)" stroke-width="2" '
    source += 'opacity="0.5" ' + paint + '-opacity="0.4" transform="' + transform + '"/></svg>'
    symbols, _ = NativePart(io.StringIO(source), 'test', (0, 0)).build()
    return next(r for root in symbols.values() for r in root.findall('.//x:RadialGradient', NS))


def matrix(gradient):
    m = gradient.find('x:matrix/x:Matrix', NS)
    return [float(m.get(key, str(default))) for key, default in [('a', 1), ('b', 0), ('c', 0), ('d', 1), ('tx', 0), ('ty', 0)]]


def close(actual, expected):
    assert all(math.isclose(a, b, abs_tol=1e-6) for a, b in zip(actual, expected)), (actual, expected)


g = convert()
close(matrix(g), [100 / 819.2, 0, 0, 50 / 819.2, 110, 70])
assert math.isclose(float(g.find('x:GradientEntry', NS).get('alpha')), 0.06)
close(matrix(convert(transform='matrix(0 2 -3 0 50 80)')), [0, 200 / 819.2, -150 / 819.2, 0, -160, 300])
close(matrix(convert(paint='stroke')), [100 / 819.2, 0, 0, 50 / 819.2, 110, 70])
try:
    convert('fx="25%"')
except ValueError as error:
    assert 'Only centered radial gradients' in str(error)
else:
    raise AssertionError('Unsupported displaced focus must not silently lose its geometry')
for part in (Path(__file__).resolve().parents[2] / 'flashswf/arts/new/Codex素材源稿/CF6Wings-R3/parts').glob('*.svg'):
    symbols, stats = NativePart(part, 'test/' + part.stem, (0, 0)).build()
    assert stats['shapes'] > 0 and stats['masks'] == 2
    assert all(not root.findall('.//x:BitmapFill', NS) for root in symbols.values())
print('Wings vectors: default ellipse, affine transform, stroke, opacity, rejection and twelve source parts passed')

# Compare editable shapes in the actual project, not compressed SWF bytes.
import build

parts = build.build_parts()
assert len(parts) == len(build.PART_IDS) == 12
count = 0
for name, root in parts.items():
    assert (build.OWNER / 'LIBRARY' / (name + '.xml')).read_bytes() == build.native.xml_bytes(root)
    assert not root.xpath('.//x:BitmapFill | .//x:DOMSymbolInstance | .//x:DOMLayer[@layerType="mask"]', namespaces=NS)
    for edge in root.findall('.//x:Edge', NS):
        commands = edge.get('edges', '')
        count += commands.count('|') + commands.count('[')
old_count = sum(NativePart(build.ARCHIVE / 'parts' / f'{cid}.svg', 'old/' + str(cid), (0, 0)).build()[1]['segments']
                for cid in build.PART_IDS)
assert 0 < count < old_count
print(f'Wings R5: 12 native parts, 0 masks, {count} segments (R3: {old_count})')

variant = build.bent_knee()
assert (build.OWNER / 'LIBRARY' / (build.KNEE_NAME + '.xml')).read_bytes() == build.native.xml_bytes(variant)
assert not variant.xpath('.//x:BitmapFill | .//x:DOMSymbolInstance | .//x:DOMLayer[@layerType="mask"]', namespaces=NS)
combo = E.parse(str(build.OWNER / 'LIBRARY' / (build.PREFIX + 'CF7/' + build.COMBO + '.xml')))
held = []
for instance in combo.findall('.//x:DOMSymbolInstance', NS):
    if instance.get('libraryItemName') != build.KNEE_NAME:
        continue
    frame = instance.getparent().getparent()
    assert not frame.get('tweenType') and instance.get('symbolType') == 'graphic'
    held.append((frame.getparent().getparent().get('name'), int(frame.get('index')) + 1,
                 int(frame.get('duration', '1'))))
assert held == [('Layer 64', 9, 15), ('Layer 48', 24, 6), ('Layer 32', 30, 3), ('Layer 18', 45, 3)]
print('Wings support leg: 4 held keys, 27 frames, no tween replacements')

# The four-step walk owns its own art. A direct reference to the retired
# head mask or an implicit playhead on the torso changes the pose in CS6.
walk = build.walk_symbols(build.OWNER)
torso = build.PREFIX + '分件/848-走姿'
head = build.PREFIX + '分件/854'
frames = walk[torso].findall('.//x:DOMLayer/x:frames/x:DOMFrame', NS)
assert [int(f.get('index')) for f in frames] == list(range(20))
assert all(f.findall('x:elements/x:DOMShape', NS) for f in frames)
for index, frame in enumerate(walk[build.WALK_SYMBOL].findall('.//x:DOMFrame', NS)):
    placements = frame.findall('x:elements/x:DOMSymbolInstance', NS)
    names = [p.get('libraryItemName') for p in placements]
    assert names.count(head) == 1 and names.count(torso) == 1
    assert set(build.WALK_PARTS) <= set(names)
    body = placements[names.index(torso)]
    assert body.get('loop') == 'single frame' and int(body.get('firstFrame')) == index % 20
    assert build.KNEE_NAME not in names
assert not any(row['path'].endswith('/' + build.WALK + '.xml') for row in build.build_symbols()[2])
print('Wings walk: 40 frames, 17 placements per frame, 2 x 20 torso keys, direct head')
