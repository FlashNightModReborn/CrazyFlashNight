"""Prepare an isolated CS6 roundtrip or apply its verified owned XML."""
from __future__ import annotations

import argparse
import hashlib
import re
from pathlib import Path
from xml.etree import ElementTree as ET

from build import (
    CONFIG, DOCUMENT, E, LIBRARY, N, OWNER, PREFIX, ROOT, STOP, atomic_write, folders_for,
    frame, generate, install, item_id, layer, move, native_equivalent, place, read_owned_entries,
    xml_bytes,
)


def fingerprint(symbols):
    digest = hashlib.sha256()
    for name in sorted(symbols):
        digest.update(name.encode('utf-8') + b'\0')
        digest.update(xml_bytes(symbols[name]))
    return digest.hexdigest()


def native_requirements(symbols, run):
    rows = [f'CF7_SAM4_1\t{run}\t{fingerprint(symbols)}']
    for name, symbol in sorted(symbols.items()):
        layers = symbol.findall(f'{N}timeline/{N}DOMTimeline/{N}layers/{N}DOMLayer')
        frames = [f for layer_item in layers for f in layer_item.findall(f'{N}frames/{N}DOMFrame')]
        frame_count = max(int(f.get('index')) + int(f.get('duration', '1')) for f in frames)
        labels = [f'{f.get("index")}:{f.get("name")}' for f in frames if f.get('name')]
        interfaces = [
            f'{f.get("index")}:{e.get("name")}:{e.get("libraryItemName")}'
            for f in frames for e in f.findall(f'{N}elements/{N}DOMSymbolInstance') if e.get('name')
        ]
        hidden = [item.get('name') for item in layers if item.get('visible') == 'false']
        masks = sum(item.get('layerType') == 'mask' for item in layers)
        rows.append('\t'.join([
            name, symbol.get('symbolType', 'movie clip'), symbol.get('linkageIdentifier', '-'),
            str(frame_count), str(masks), ';'.join(sorted(labels)),
            ';'.join(sorted(interfaces)), ';'.join(sorted(hidden)),
        ]))
    return '\n'.join(rows)


def prepare(symbols, run, project):
    changes = install(symbols, check=True)
    if changes:
        raise ValueError(f'Run build.py before preparing the roundtrip. First difference: {changes[0]}')
    project.parent.mkdir(parents=True, exist_ok=False)
    source_doc = ET.parse(DOCUMENT).getroot()
    doc = E('DOMDocument', {
        'width': '1240', 'height': '870', 'frameRate': source_doc.get('frameRate', '24'),
        'backgroundColor': '#3B4655', 'currentTimeline': '1',
        **{key: source_doc.get(key) for key in (
            'xflVersion', 'creatorInfo', 'platform', 'versionInfo', 'majorVersion', 'buildNumber'
        )},
    })
    folders = E('folders', parent=doc)
    for name in ['Antigravity', *folders_for(symbols)]:
        E('DOMFolderItem', {'name': name, 'itemID': item_id('folder/'+name)}, folders)
    includes = E('symbols', parent=doc)
    for name in sorted(symbols):
        href = name + '.xml'
        data = (LIBRARY / href).read_bytes()
        root = ET.fromstring(data)
        atomic_write(project / 'LIBRARY' / href, data)
        E('Include', {'href': href, 'itemID': root.get('itemID')}, includes)

    variants = [variant for spec in CONFIG['weapons'].values() for variant in spec['variants']]
    display = []
    for i, variant in enumerate(variants):
        x, y = 180 + (i % 2)*600, 175 + (i // 2)*231
        display.append(place(f'{PREFIX}/{variant["dressup"]}', move(x, y), movie=True))
        display.append(place(f'{PREFIX}/{variant["icon"]}', (2, 0, 0, 2, 95+i*94, 770), movie=True))
    display.append(place(f'{PREFIX}/{CONFIG["ammoIcon"]["linkage"]}', (2, 0, 0, 2, 659, 770), movie=True))
    shown_exports = {variant[key] for variant in variants for key in ('dressup', 'icon')}
    shown_exports.add(CONFIG['ammoIcon']['linkage'])
    other_exports = [root.get('linkageIdentifier') for root in symbols.values()
                     if root.get('linkageIdentifier') and root.get('linkageIdentifier') not in shown_exports]
    for i, linkage in enumerate(other_exports):
        display.append(place(f'{PREFIX}/{linkage}', move(752+i*98, 805), movie=True))
    timeline = E('DOMTimeline', {'name': 'NativeInput'}, E('timelines', parent=doc))
    E('layers', parent=timeline).append(layer('英雄萨姆4原生核对', [frame(0, display, script=STOP)]))
    atomic_write(project / 'DOMDocument.xml', xml_bytes(doc))
    atomic_write(project / 'NativeInput.xfl', b'PROXY-CS5')
    atomic_write(project / 'mimetype', b'application/vnd.adobe.xfl')
    settings = ET.parse(OWNER / 'PublishSettings.xml').getroot()
    for element in settings.iter():
        if element.tag in ('defaultNames', 'flashDefaultName'):
            element.text = '0'
        if element.tag == 'flashFileName':
            element.text = str(project.parent / 'NativeInput.swf')
    atomic_write(project / 'PublishSettings.xml', ET.tostring(settings, encoding='utf-8', xml_declaration=True))
    atomic_write(project.parent / 'native-input.tsv', native_requirements(symbols, run).encode('utf-8-sig'))
    atomic_write(project.parent / 'native_check.jsfl', Path(__file__).with_name('native_check.jsfl').read_bytes())
    print(f'Prepared {len(symbols)} symbols in {project / "NativeInput.xfl"}')


def apply(symbols, run, project):
    report = project.parent / 'native-report.txt'
    if not report.is_file():
        raise ValueError(f'Run the prepared native_check.jsfl in CS6 to produce {report}')
    lines = report.read_text(encoding='utf-8-sig').splitlines()
    if (len(lines) != 7 or lines[:2] != [f'RUN {run}', f'INPUT {fingerprint(symbols)}']
            or not lines[2].startswith('SAVED ') or lines[-1] != 'COMPLETE'
            or f'SYMBOLS {len(symbols)}' not in lines or 'EXPORTS 18' not in lines):
        raise ValueError('Native report does not match this complete run and source manifest')
    doc = ET.parse(project / 'DOMDocument.xml').getroot()
    includes = read_owned_entries(doc, 'symbols', 'Include', 'href')
    folders = read_owned_entries(doc, 'folders', 'DOMFolderItem', 'name')
    expected = {name+'.xml' for name in symbols}
    physical = {p.relative_to(project / 'LIBRARY').as_posix() for p in (project / 'LIBRARY').rglob('*.xml')}
    if set(includes) != expected or physical != expected:
        raise ValueError('CS6 saved a different include set or physical library path')
    data = {}
    for name, reference in symbols.items():
        data[name] = (project / 'LIBRARY' / (name+'.xml')).read_bytes()
        actual = ET.fromstring(data[name])
        if actual.get('itemID') != includes[name+'.xml'] or not native_equivalent(reference, actual):
            raise ValueError(f'Native save changed the symbol or include semantics: {name}')
    changed = install(symbols, native_bytes=data, native_folder_ids=folders)
    print(f'Applied {len(symbols)} owned symbols from {project}. Updated {len(changed)} files.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', default='phase3', help='Run folder under tmp/sam4-weapons/')
    parser.add_argument('--apply', action='store_true', help='Apply an existing completed native save')
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,39}', args.run):
        parser.error('--run must be a short folder name containing letters, digits, hyphens or underscores')
    project = ROOT / 'tmp/sam4-weapons' / args.run / 'NativeInput'
    symbols, _ = generate()
    if args.apply:
        apply(symbols, args.run, project)
    else:
        prepare(symbols, args.run, project)


if __name__ == '__main__':
    main()
