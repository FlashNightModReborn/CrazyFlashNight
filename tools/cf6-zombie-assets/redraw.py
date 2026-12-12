"""Import the live CF6 artwork only. Preserve existing timelines and shared XFL IDs."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

from lxml import etree as ET
import build as native

ART = Path(__file__).parent / 'art-r6'
RECORD = ART / 'parts.json'
NS = native.NS
LIB = native.OWNER / 'LIBRARY'
MALE = 'Antigravity/CF6普通男僵尸/分件/'
FEMALE = 'Antigravity/'
HEAD = FEMALE + '1627-头部'
ATLAS_XY = (186.2, 175.85)


def digest(data):
    return sha256(data).hexdigest()


def encode(doc, original):
    ET.indent(doc, space='  ')
    xml = ET.tostring(doc, encoding='utf-8')
    if original.endswith(b'\n'):
        xml += b'\n'
    if b'\r\n' in original:
        xml = xml.replace(b'\n', b'\r\n')
    return xml


def assemble(name, original, source):
    root = ET.fromstring(original)
    if (root.get('name') != name or root.get('symbolType') != 'graphic' or
            len(root.findall('.//x:DOMFrame', NS)) != 1 or root.find('.//x:Actionscript', NS) is not None):
        raise ValueError('Expected a single-frame graphic: ' + name)
    elements = root.find('.//x:DOMFrame/x:elements', NS)
    # The three split-head death graphics use atlas coordinates. Keep just one
    # master for them and for the live head, whose origin is at the neck.
    if name == HEAD:
        x, y = ATLAS_XY
        elements[:] = [native.instance(HEAD + '母版', matrix=(1, 0, 0, 1, -x, -y))]
        return encode(root, original), 0
    converter = native.NativePart(source.decode('utf-8'), name)
    matrix = (1, 0, 0, 1, *ATLAS_XY) if name == HEAD + '母版' else native.base.I
    drawing = converter.contents(converter.svg, matrix=matrix)
    if (converter.masks or not drawing or
            any(ET.QName(s).localname != 'DOMShape' for s in drawing)):
        raise ValueError('Expected native, unmasked artwork: ' + name)
    elements[:] = drawing
    return encode(root, original), converter.writer.segment_count


def plan():
    saved = RECORD.read_bytes()
    rows = json.loads(saved)
    doc = ET.parse(str(native.OWNER / 'DOMDocument.xml'))
    includes = {x.get('href'): x.get('itemID') for x in doc.findall('x:symbols/x:Include', NS)}
    expected = {str(k): MALE + v for k, v in native.MALE_PART_LABELS.items()}
    expected.update({str(k): FEMALE + v for k, v in native.FEMALE_PART_LABELS.items()})
    expected['1627-master'] = HEAD + '母版'
    if set(rows) != set(expected):
        raise ValueError('Incomplete body inventory')
    files, inputs = {}, {}
    for key, name in expected.items():
        row = rows[key]
        target = LIB / (name + '.xml')
        svg = ART / ('male' if name.startswith(MALE) else 'female') / (key.split('-')[0] + '.svg')
        source = svg.read_bytes()
        original = target.read_bytes()
        if digest(original) not in (row['baseline'], row.get('xfl')):
            raise ValueError('Unrecorded native edit: ' + str(target))
        if ET.fromstring(original).get('itemID') != includes[name + '.xml']:
            raise ValueError('Incorrect Include: ' + name)
        result, segments = assemble(name, original, source)
        files[target] = result
        inputs.update({svg: source, target: original})
        row.update(svg=digest(source.replace(b'\r\n', b'\n')), xfl=digest(result), segments=segments)
    inputs[RECORD] = saved
    files[RECORD] = (json.dumps(rows, indent=2) + '\n').encode('utf-8')
    return inputs, files, rows


def run(apply):
    inputs, files, rows = plan()
    changed = [p for p, data in files.items() if data != inputs[p]]
    if changed and not apply:
        raise ValueError('Artwork is out of date: ' + ', '.join(p.name for p in changed))
    if changed:
        for path, data in inputs.items():
            if path.read_bytes() != data:
                raise RuntimeError('File changed during assembly: ' + str(path))
        for path in changed:
            path.write_bytes(files[path])
    print('CF6 body parts:', len(rows), 'unique part segments:',
          sum(r['segments'] for r in rows.values()), 'changed:', len(changed))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='Update verified body graphics and the art receipt')
    run(parser.parse_args().apply)
