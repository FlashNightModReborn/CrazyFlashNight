"""Read-only verification of an exported first-frame man and its native art.

Inspect only the display list under the named man. Definitions elsewhere in
the SWF (e.g. unused debris, preloads) cannot establish the actor's colours.
This is a material and geometry regression check, not a compiler receipt.
"""
from functools import lru_cache
import struct
from xml.etree import ElementTree as ET
import zlib


def _u16(data, pos=0):
    return struct.unpack_from('<H', data, pos)[0]


def _tags(data, pos):
    while pos+2 <= len(data):
        header = _u16(data, pos)
        pos += 2
        code, size = divmod(header, 64)
        if size == 63:
            size = struct.unpack_from('<I', data, pos)[0]
            pos += 4
        end = pos + size
        if end > len(data):
            raise ValueError('Truncated SWF tag')
        if code == 0:
            return
        yield code, data[pos:end]
        pos = end
    raise ValueError('Missing SWF End tag')


def _drawing(data, code, scanner):
    """Scan all styles, including StateNewStyles in a combined CS6 shape."""
    bits = scanner.Bits(data, 2)
    colours = set()
    edges = 0

    def skip(n):
        bits.byte, bits.bit = divmod(bits.byte*8 + bits.bit + n, 8)

    def colour():
        colours.add('#' + data[bits.byte:bits.byte+3].hex().upper())
        bits.byte += 4 if code in (32, 83) else 3

    def count():
        n = bits.u(8)
        if n == 255 and code != 2:
            n = _u16(data, bits.byte)
            bits.byte += 2
        return n

    def paint():
        mode = bits.u(8)
        if mode == 0:
            colour()
        elif mode in (16, 18, 19):
            scanner.skip_matrix(bits)
            for _ in range(bits.u(8) & 15):
                bits.byte += 1
                colour()
            if mode == 19:
                bits.byte += 2
        else:
            raise ValueError('Unexpected non-vector fill style: ' + str(mode))

    def styles():
        bits.align()
        for _ in range(count()):
            paint()
        for _ in range(count()):
            bits.byte += 2
            if code == 83:
                skip(2)
                join, fill = bits.u(2), bits.u(1)
                skip(11)
                if join == 2:
                    bits.byte += 2
                if fill:
                    paint()
                    continue
            colour()
        return bits.u(4), bits.u(4)

    for _ in range(2 if code == 83 else 1):
        skip(4*bits.u(5))
        bits.align()
    if code == 83:
        bits.byte += 1
    nf, nl = styles()
    while True:
        if bits.u(1):
            edges += 1
            straight, size = bits.u(1), bits.u(4) + 2
            if not straight:
                skip(4*size)
            elif bits.u(1):
                skip(2*size)
            else:
                skip(1+size)
            continue
        flags = bits.u(5)
        if not flags:
            break
        if flags & 1:
            skip(2*bits.u(5))
        if flags & 2:
            skip(nf)
        if flags & 4:
            skip(nf)
        if flags & 8:
            skip(nl)
        if flags & 16:
            nf, nl = styles()
    bits.align()
    if bits.byte != len(data):
        raise ValueError('Unconsumed DefineShape bytes')
    return colours, edges


def _first_frame(sprite, scanner):
    slots = {}
    for code, data in _tags(sprite, 4):
        if code == 1:
            return slots.values()
        if code in (5, 28):
            slots.pop(_u16(data, 2 if code == 5 else 0), None)
        if code == 4:
            slots[_u16(data, 2)] = (_u16(data), None)
        if code not in (26, 70):
            continue
        b = scanner.Bits(data)
        flags = b.u(8)
        extra = b.u(8) if code == 70 else 0
        depth = _u16(data, b.byte)
        b.byte += 2
        cid, name = slots.get(depth, (None, None)) if flags & 1 else (None, None)
        if extra & 8 or (extra & 16 and flags & 2):
            _, b.byte = scanner.read_string(data, b.byte)
        if flags & 2:
            cid = _u16(data, b.byte)
            b.byte += 2
        if flags & 4:
            scanner.skip_matrix(b)
        if flags & 8:
            scanner.skip_cxform(b, True)
        if flags & 16:
            b.byte += 2
        if flags & 32:
            name, b.byte = scanner.read_string(data, b.byte)
        if cid is None:
            raise ValueError('No character at depth ' + str(depth))
        slots[depth] = cid, name
    raise ValueError('Missing first ShowFrame in sprite')


def read_swf(path, scanner, actors):
    raw = path.read_bytes()
    if raw[:3] not in (b'FWS', b'CWS'):
        raise ValueError('Expected CS6 FWS or CWS')
    data = zlib.decompress(raw[8:]) if raw[:3] == b'CWS' else raw[8:]
    if len(data)+8 != struct.unpack_from('<I', raw, 4)[0]:
        raise ValueError('SWF size mismatch')
    sprites, shapes, exports = {}, {}, {}
    for code, block in _tags(data, (5 + 4*(data[0] >> 3) + 7)//8 + 4):
        if code == 39:
            sprites[_u16(block)] = block
        elif code in (2, 22, 32, 83):
            shapes[_u16(block)] = (block, code)
        elif code == 56:
            pos = 2
            for _ in range(_u16(block)):
                cid = _u16(block, pos)
                name, pos = scanner.read_string(block, pos+2)
                exports[name] = cid

    @lru_cache(None)
    def graphics(cid):
        if cid in shapes:
            return _drawing(*shapes[cid], scanner)
        colours, edges = set(), 0
        if cid in sprites:
            for child, _ in _first_frame(sprites[cid], scanner):
                palette, segments = graphics(child)
                colours.update(palette)
                edges += segments
        return colours, edges

    results = {}
    for actor in actors:
        if exports.get(actor) not in sprites:
            raise ValueError('Missing actor export: ' + actor)
        root = sprites[exports[actor]]
        man = [child for child, name in _first_frame(root, scanner) if name == 'man']
        if len(man) != 1 or man[0] not in sprites:
            raise ValueError('Missing actor body: ' + actor)
        colours, edges = graphics(man[0])
        results[actor] = (_u16(root, 2), _u16(sprites[man[0]], 2), colours, edges)
    return results


def read_source(folder, name):
    def length(item):
        return max(int(f.get('index','0')) + int(f.get('duration','1'))
                   for f in item.findall('.//{*}DOMFrame'))

    root = ET.parse(folder/(name + '.xml'))
    if root.getroot().get('linkageIdentifier') != name:
        raise ValueError('Source linkage mismatch')
    first = './/{*}DOMFrame[@index="0"]/{*}elements/{*}DOMSymbolInstance'
    bodies = [c for c in root.findall(first) if c.get('name') == 'man']
    if len(bodies) != 1:
        raise ValueError('Expected one first-frame man in ' + name)
    prefix = root.getroot().get('name').rsplit('/', 1)[0] + '/'

    def local(symbol):
        if not symbol.startswith(prefix):
            raise ValueError('Unexpected body library: ' + symbol)
        return ET.parse(folder/(symbol.removeprefix(prefix) + '.xml'))
    standing = local(bodies[0].get('libraryItemName'))
    colours = set()
    edges = 0

    def visit(symbol):
        nonlocal edges
        item = local(symbol)
        for c in item.findall(first):
            visit(c.get('libraryItemName'))
        for paint in item.iter():
            if paint.tag.split('}')[-1] in ('SolidColor', 'GradientEntry'):
                colours.add(paint.get('color', '#000000').upper())
            if paint.tag.endswith('}Edge'):
                raw = paint.get('edges', '')
                edges += raw.count('|') + raw.count('[')
    for inst in standing.findall(first):
        if '/分件/' in inst.get('libraryItemName'):
            visit(inst.get('libraryItemName'))
    return length(root), length(standing), colours, edges


def compare(actor, source, compiled):
    root, pose, palette, edges = source
    native_root, native_pose, native_palette, native_edges = compiled
    if not palette or not edges or not native_edges or (native_root, native_pose) != (root, pose):
        raise ValueError('Empty or mismatched first-frame body: ' + actor)
    # Include the external man in the comparison only. CF7's independent
    # shadow adds black outside the source body parts in both libraries.
    missing = palette - native_palette
    extra = native_palette - palette - {'#000000'}
    if missing or extra:
        raise ValueError(f'{actor} first-frame SWF palette differs from the current XFL: '
                         f'missing={len(missing)} {sorted(missing)[:4]}, '
                         f'extra={len(extra)} {sorted(extra)[:4]}')
    # CS6 may drop coincident edges. Report both counts, without assuming
    # an exact correspondence between XFL paths and native edge records.
    return {'rootFrames': root, 'standingFrames': pose, 'sourceColours': len(palette),
            'nativeColours': len(native_palette), 'sourcePartEdges': edges, 'nativeManEdges': native_edges}


def verify(path, scanner, library, actors):
    compiled = read_swf(path, scanner, actors)
    return {name: compare(name, read_source(library, name), compiled[name]) for name in actors}
