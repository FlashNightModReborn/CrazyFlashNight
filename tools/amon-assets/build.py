"""Deterministic Amon enemy library: private copies of two donor rigs.

Phase 1 copies the tyrant clone-beast unit closure; phase 2 copies the
hardened-zombie unit closure. Every symbol and reference is renamed into the
Amon namespace; the donor units are never modified.
"""
from pathlib import Path
import argparse
import copy
import hashlib
import importlib.util
import json
import sys
import tempfile
import xml.etree.ElementTree as ET
from lxml import etree as E

ROOT = Path(__file__).resolve().parents[2]
OWNER = ROOT / 'flashswf/arts/new/魔神阿蒙'
ANCHOR = '魔神阿蒙'
XFL_NS = 'http://ns.adobe.com/xfl/2008/'
XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance'
NS = {'x': XFL_NS}
PARSER = E.XMLParser(remove_blank_text=False, strip_cdata=False, resolve_entities=False)
ITEM_PREFIX = '6b0a0000'

HEAD_ART = {
    '一阶段': ROOT / 'tools/amon-assets/art/amon-head-p1.svg',
    '二阶段头': ROOT / 'tools/amon-assets/art/amon-head-p2.svg',
}
HEADS = {'一阶段': '阿蒙/一阶段/分件/头部', '二阶段': '阿蒙/二阶段/Symbol 252'}
# Art saved by hand in CS6 wins over the traced SVG for that phase; the whole
# symbol timeline is copied verbatim so manual transforms/edits survive rebuilds.
ADJUSTED_HEAD_ART = {
    '二阶段头': ROOT / 'tools/amon-assets/art/amon-head-p2-adjusted.xml',
}
# Redrawn parts: symbol name -> (SVG, top-level group ids, uniform fit).
PART_ART = {
    '阿蒙/二阶段/Symbol 253': (ROOT / 'tools/amon-assets/art/amon-claw-p2-253.svg', ('c253',), None),
    '阿蒙/二阶段/Symbol 254': (ROOT / 'tools/amon-assets/art/amon-claw-p2-254.svg', ('c254',), None),
}
JAW = '阿蒙/二阶段/Symbol 251'
HEAD_GROUPS = {
    '一阶段': ('p1',),
    '二阶段头': ('p2',),
}
# Each generated head is mapped into its own donor head element frame in the SVG;
# the phase-2 map includes the mirror back to the symbol's native orientation.
HEAD_XFORM = {}
# Uniform fit around the symbol origin (the part's connection pivot), measured by
# tools/amon-assets/part_fit.py against the donor head core width.
HEAD_FIT = {
    '一阶段': 1.335,
    '二阶段头': 1.253,
}
RETIRED_SYMBOLS = ('阿蒙/一阶段/分件/头部-遮罩0', '阿蒙/一阶段/分件/头部-遮罩1')
PALETTES = {
    '一阶段': {
        '#844A49': '#5A1826',
        '#663333': '#7A1E12',
        '#F2F2F2': '#FFB32B',
        '#B2B2B2': '#E8480C',
        '#7D1616': '#B3200A',
    },
    '二阶段': {
        '#A46C5B': '#5A1826',
        '#643E33': '#3A0F18',
        '#E70012': '#FF5A00',
        '#7B0100': '#B3200A',
        '#7D0000': '#8E1200',
        '#CA1A1C': '#FF4A00',
        '#CFBEA4': '#E8D8B0',
        '#D1C0A6': '#E8D8B0',
    },
}
EYE_PALETTE = {'#FFFFFF': '#FFD24A', '#990000': '#FF6A00'}
# Phase-1 talons keep the donor geometry but switch from the mapped fire tones
# to Amon's bone palette; the mapping is scoped to the claw symbols so the
# flame mane elsewhere keeps its fire colors.
CLAW_SYMBOLS = {
    '阿蒙/一阶段/分件/正向爪手',
    '阿蒙/一阶段/分件/侧向爪手',
    '阿蒙/一阶段/分件/脚掌',
}
CLAW_PALETTE = {'#F2F2F2': '#F2EEE0', '#B2B2B2': '#E8C9A3'}

SOURCES = (
    {
        'phase': '一阶段',
        'library': ROOT / 'flashswf/arts/new/Codex专用素材/LIBRARY',
        'root': 'Codex/γECHO克隆兽/完全体/敌人-完全体克隆兽',
        'strip': 'Codex/γECHO克隆兽/完全体/',
        'namespace': '阿蒙/一阶段/',
        'top': '阿蒙/敌人-阿蒙-一阶段',
        'linkage': '敌人-阿蒙-一阶段',
    },
    {
        'phase': '二阶段',
        'library': ROOT / 'flashswf/arts/things4/LIBRARY',
        'root': '敌人-硬化僵尸',
        'strip': '',
        'namespace': '阿蒙/二阶段/',
        'top': '阿蒙/敌人-阿蒙-二阶段',
        'linkage': '敌人-阿蒙-二阶段',
    },
)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def item_id(name):
    return ITEM_PREFIX + '-' + hashlib.sha1(name.encode('utf-8')).hexdigest()[:8]


def destination(spec, source_name):
    if source_name == spec['root']:
        return spec['top']
    trimmed = source_name[len(spec['strip']):] if spec['strip'] and source_name.startswith(spec['strip']) else source_name
    return spec['namespace'] + trimmed


def symbol_path(library, name):
    return library / (name + '.xml')


def closure(spec):
    library = spec['library']
    seen, missing, order = set(), [], []

    def visit(name):
        if name in seen:
            return
        path = library / (name + '.xml')
        if not path.exists():
            missing.append(name)
            return
        seen.add(name)
        order.append(name)
        tree = E.parse(str(path), PARSER).getroot()
        for element in tree.iter():
            ref = element.get('libraryItemName')
            if ref:
                visit(ref)

    visit(spec['root'])
    return order, missing


def load_symbols(spec):
    order, missing = closure(spec)
    if missing:
        raise SystemExit('missing symbols in %s: %s' % (spec['phase'], missing[:10]))

    mapping = {name: destination(spec, name) for name in order}
    symbols = {}
    for name in order:
        tree = E.parse(str(symbol_path(spec['library'], name)), PARSER).getroot()
        item = copy.deepcopy(tree)
        dest = mapping[name]
        item.set('name', dest)
        item.set('itemID', item_id(dest))
        if name == spec['root']:
            item.set('linkageExportForAS', 'true')
            item.set('linkageExportInFirstFrame', 'true')
            item.set('linkageIdentifier', spec['linkage'])
        else:
            for attr in [attr for attr in item.attrib if attr.startswith('linkage')]:
                del item.attrib[attr]
        timeline = item.find('x:timeline/x:DOMTimeline', NS)
        if timeline is None:
            raise SystemExit('missing timeline: ' + name)
        timeline.set('name', dest.rsplit('/', 1)[-1])
        for element in item.iter():
            ref = element.get('libraryItemName')
            if ref:
                if ref not in mapping:
                    raise SystemExit('unresolved reference %s in %s' % (ref, name))
                element.set('libraryItemName', mapping[ref])
            if element.get('soundName'):
                del element.attrib['soundName']
        symbols[dest] = item
    return symbols, mapping


def svg_shapes(path, group_ids, fit=None, wrap=None):
    spec = importlib.util.spec_from_file_location(
        'amon_svg_native', ROOT / 'tools/tesla-map-assets/native_vector/svg_to_xfl_legacy.py')
    svgx = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(svgx)
    root = ET.parse(str(path)).getroot()
    groups = [child for child in list(root)
              if child.tag.rsplit('}', 1)[-1] == 'g' and child.get('id') in group_ids]
    if len(groups) != len(group_ids):
        raise SystemExit('missing svg groups %s in %s' % (group_ids, path))
    root[:] = groups
    transforms = []
    if fit:
        transforms.append('scale(%s)' % fit)
    if wrap:
        transforms.append(wrap)
    if transforms:
        wrapper = ET.Element('{http://www.w3.org/2000/svg}g', {'transform': ' '.join(transforms)})
        wrapper.extend(list(root))
        root[:] = [wrapper]
    with tempfile.TemporaryDirectory() as folder:
        svg_path = Path(folder) / 'part.svg'
        ET.ElementTree(root).write(svg_path, encoding='utf-8', xml_declaration=True)
        writer = svgx.Writer(str(svg_path))
        shapes = []
        root_style = svgx.style(writer.root)
        matrix = svgx.mul((1, 0, 0, 1, 0, 0), svgx.transform(writer.root.get('transform')))
        for element in writer.root:
            if svgx.tag(element) in ('defs', 'metadata', 'title', 'desc'):
                continue
            shapes += writer.walk(element, root_style, matrix)
    return [E.fromstring(ET.tostring(shape, encoding='unicode')) for shape in shapes]


def head_shapes(key):
    return svg_shapes(HEAD_ART[key], HEAD_GROUPS[key], HEAD_FIT.get(key), HEAD_XFORM.get(key))


def set_symbol_art(symbol, layer_name, shapes):
    timeline = symbol.find('x:timeline/x:DOMTimeline', NS)
    for child in list(timeline):
        if child.tag == '{%s}layers' % XFL_NS:
            timeline.remove(child)
    layers = E.SubElement(timeline, '{%s}layers' % XFL_NS)
    layers.append(layer(layer_name, [frame(elements=shapes)]))


def copy_adjusted_head(symbol, source):
    src = E.parse(str(source), PARSER).getroot()
    timeline = src.find('x:timeline/x:DOMTimeline', NS)
    if timeline is None:
        raise SystemExit('missing timeline in adjusted head: ' + str(source))
    old = symbol.find('x:timeline/x:DOMTimeline', NS)
    if old is None:
        raise SystemExit('missing timeline in head symbol')
    old.getparent().replace(old, copy.deepcopy(timeline))


def apply_parts(symbols):
    for name, (path, groups, fit) in PART_ART.items():
        if name not in symbols:
            raise SystemExit('missing part symbol: ' + name)
        set_symbol_art(symbols[name], '阿蒙爪', svg_shapes(path, groups, fit))


def apply_heads(symbols):
    for key in ('一阶段', '二阶段'):
        if HEADS[key] not in symbols:
            raise SystemExit('missing head symbol: ' + HEADS[key])
    set_symbol_art(symbols[HEADS['一阶段']], '阿蒙头', head_shapes('一阶段'))
    if '二阶段头' in ADJUSTED_HEAD_ART:
        copy_adjusted_head(symbols[HEADS['二阶段']], ADJUSTED_HEAD_ART['二阶段头'])
    else:
        set_symbol_art(symbols[HEADS['二阶段']], '阿蒙头', head_shapes('二阶段头'))
    if JAW not in symbols:
        raise SystemExit('missing jaw symbol: ' + JAW)
    set_symbol_art(symbols[JAW], '阿蒙下颌', [])
    for name in RETIRED_SYMBOLS:
        symbols.pop(name, None)


def paint(symbols):
    for name, tree in symbols.items():
        if name.startswith('阿蒙/一阶段/'):
            mapping = dict(PALETTES['一阶段'])
        elif name.startswith('阿蒙/二阶段/'):
            mapping = dict(PALETTES['二阶段'])
        else:
            continue
        if name.endswith('头部-遮罩1'):
            mapping.update(EYE_PALETTE)
        if name in CLAW_SYMBOLS:
            mapping.update(CLAW_PALETTE)
        for element in tree.iter():
            if element.tag == '{%s}SolidColor' % XFL_NS or element.tag == '{%s}GradientEntry' % XFL_NS:
                color = element.get('color')
                if color and color.upper() in mapping:
                    element.set('color', mapping[color.upper()])


def xml_bytes(root):
    E.indent(root, space='  ')
    return E.tostring(root, encoding='utf-8', xml_declaration=True, pretty_print=True)


def frame(index=0, elements=()):
    node = E.Element('{%s}DOMFrame' % XFL_NS, index=str(index), keyMode='9728')
    holder = E.SubElement(node, '{%s}elements' % XFL_NS)
    for element in elements:
        holder.append(element)
    return node


def layer(name, frames):
    node = E.Element('{%s}DOMLayer' % XFL_NS, name=name, color='#4FFF4F')
    holder = E.SubElement(node, '{%s}frames' % XFL_NS)
    for fr in frames:
        holder.append(fr)
    return node


def instance(name, x, y):
    node = E.Element('{%s}DOMSymbolInstance' % XFL_NS, libraryItemName=name, symbolType='movie clip')
    matrix = E.SubElement(node, '{%s}matrix' % XFL_NS)
    E.SubElement(matrix, '{%s}Matrix' % XFL_NS, tx=str(x), ty=str(y))
    point = E.SubElement(node, '{%s}transformationPoint' % XFL_NS)
    E.SubElement(point, '{%s}Point' % XFL_NS)
    return node


def write_workspace(symbols):
    lib_dir = OWNER / 'LIBRARY'
    for name, tree in sorted(symbols.items()):
        path = lib_dir / (name + '.xml')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(xml_bytes(tree))
    expected = {lib_dir / (name + '.xml') for name in symbols}
    for path in sorted(lib_dir.rglob('*.xml')):
        if path not in expected:
            path.unlink()
    for path in sorted(lib_dir.rglob('*'), reverse=True):
        if path.is_dir() and not any(path.iterdir()):
            path.rmdir()

    folders = set()
    for name in symbols:
        parts = name.split('/')[:-1]
        for index in range(1, len(parts) + 1):
            folders.add('/'.join(parts[:index]))

    doc = E.Element(
        '{%s}DOMDocument' % XFL_NS,
        nsmap={None: XFL_NS, 'xsi': XSI_NS},
        backgroundColor='#E5E3DF', width='550', height='400', frameRate='30',
        xflVersion='2.2', creatorInfo='Adobe Flash Professional CS6',
        platform='Windows', versionInfo='Saved by Adobe Flash Windows 12.0 build 481',
        majorVersion='12', buildNumber='481', nextSceneIdentifier='2',
    )
    folder_node = E.SubElement(doc, '{%s}folders' % XFL_NS)
    for folder in sorted(folders):
        E.SubElement(folder_node, '{%s}DOMFolderItem' % XFL_NS, name=folder, itemID=item_id(folder))
    symbol_node = E.SubElement(doc, '{%s}symbols' % XFL_NS)
    for name in sorted(symbols):
        E.SubElement(symbol_node, '{%s}Include' % XFL_NS,
                     href=name + '.xml', itemID=item_id(name), loadImmediate='false')
    E.SubElement(doc, '{%s}media' % XFL_NS)
    timelines = E.SubElement(doc, '{%s}timelines' % XFL_NS)
    scene = E.SubElement(timelines, '{%s}DOMTimeline' % XFL_NS, name='场景 1')
    layers = E.SubElement(scene, '{%s}layers' % XFL_NS)
    layers.append(layer('阶段预览', [frame(elements=[
        instance(SOURCES[0]['top'], 150, 240),
        instance(SOURCES[1]['top'], 400, 240),
    ])]))
    (OWNER / 'DOMDocument.xml').write_bytes(xml_bytes(doc))
    for name, payload in ((ANCHOR + '.xfl', b'PROXY-CS5\n'), ('MobileSettings.xml', b'')):
        target = OWNER / name
        if not target.exists() or target.read_bytes() != payload:
            target.write_bytes(payload)
    template = (ROOT / 'flashswf/arts/new/Codex黑仔素材/PublishSettings.xml').read_text(encoding='utf-8')
    template = (ROOT / 'flashswf/arts/new/Codex黑仔素材/PublishSettings.xml').read_text(encoding='utf-8')
    (OWNER / 'PublishSettings.xml').write_text(
        template.replace('Codex黑仔素材', ANCHOR).replace('Codex黑仔素材.swf', ANCHOR + '.swf'),
        encoding='utf-8')


def verify(symbols, check_includes=False):
    ids = {}
    errors = []
    for name, tree in symbols.items():
        item_id_value = tree.get('itemID')
        if item_id_value in ids:
            errors.append('duplicate itemID %s: %s / %s' % (item_id_value, ids[item_id_value], name))
        ids[item_id_value] = name
        if item_id_value != item_id(name):
            errors.append('unstable itemID: ' + name)
        for element in tree.iter():
            ref = element.get('libraryItemName')
            if ref and ref not in symbols:
                errors.append('unresolved reference %s in %s' % (ref, name))
            if element.get('soundName'):
                errors.append('sound reference kept in ' + name)
        linkage = tree.get('linkageIdentifier')
        if linkage and name not in (SOURCES[0]['top'], SOURCES[1]['top']):
            errors.append('unexpected linkage %s on %s' % (linkage, name))
    expected = {SOURCES[0]['linkage'], SOURCES[1]['linkage']}
    found = {tree.get('linkageIdentifier') for tree in symbols.values() if tree.get('linkageIdentifier')}
    if found != expected:
        errors.append('linkages %s != %s' % (sorted(found), sorted(expected)))
    stats = {'symbols': len(symbols), 'includes': 0}
    if check_includes:
        includes = {node.get('href') for node in E.parse(str(OWNER / 'DOMDocument.xml')).findall('x:symbols/x:Include', NS)}
        for name in symbols:
            if name + '.xml' not in includes:
                errors.append('missing include: ' + name)
        stats['includes'] = len(includes)
    if errors:
        raise SystemExit('\n'.join(errors))
    return stats


def build():
    symbols = {}
    report = []
    for spec in SOURCES:
        phase_symbols, mapping = load_symbols(spec)
        overlap = set(symbols) & set(phase_symbols)
        if overlap:
            raise SystemExit('name collision: ' + str(sorted(overlap)[:5]))
        symbols.update(phase_symbols)
        report.append({
            'phase': spec['phase'],
            'root': spec['root'],
            'top': spec['top'],
            'linkage': spec['linkage'],
            'sourceSymbols': len(mapping),
        })
    paint(symbols)
    apply_heads(symbols)
    apply_parts(symbols)
    stats = verify(symbols)
    write_workspace(symbols)
    stats = verify(symbols, check_includes=True)
    manifest = {
        'schema': 'amon-native-import.v1',
        'owner': OWNER.relative_to(ROOT).as_posix(),
        'sources': report,
        'paint': {'heads': {key: path.relative_to(ROOT).as_posix() for key, path in HEAD_ART.items()},
                  'adjustedHeads': {key: path.relative_to(ROOT).as_posix() for key, path in ADJUSTED_HEAD_ART.items()},
                  'headTransform': HEAD_XFORM, 'headFit': HEAD_FIT,
                  'palettes': PALETTES, 'eyePalette': EYE_PALETTE,
                  'clawPalette': CLAW_PALETTE, 'clawSymbols': sorted(CLAW_SYMBOLS),
                  'parts': {name: {'svg': path.relative_to(ROOT).as_posix(), 'groups': list(groups), 'fit': fit}
                            for name, (path, groups, fit) in PART_ART.items()}},
        'stats': stats,
        'outputs': [
            {'path': p.relative_to(ROOT).as_posix(), 'sha256': sha(p), 'bytes': p.stat().st_size}
            for p in sorted(OWNER.rglob('*')) if p.is_file()
        ],
    }
    (ROOT / 'tools/amon-assets/native-manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'stats': stats, 'phases': report}, ensure_ascii=False))


def check():
    if not OWNER.exists():
        raise SystemExit('missing output: ' + str(OWNER))
    symbols = {}
    for path in sorted((OWNER / 'LIBRARY').rglob('*.xml')):
        tree = E.parse(str(path), PARSER).getroot()
        symbols[tree.get('name')] = tree
    stats = verify(symbols, check_includes=True)
    expected = {spec['top'] for spec in SOURCES}
    if expected - set(symbols):
        raise SystemExit('missing phase symbols: ' + str(sorted(expected - set(symbols))))
    print(json.dumps({'stats': stats}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if args.check:
        check()
    else:
        build()
