"""Discover registered symbols by export name, irrespective of folder or symbol filename."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import PurePosixPath
import re
from xml.etree import ElementTree as ET

from .profiles import uncomment
from tools.things0.layout import BASE, MODULES

LIBRARIES = (BASE, 'flashswf/arts/new/Codex专用素材',
             *(spec['path'] for spec in MODULES.values() if spec.get('catalog')))
STANDARD = ('技能容器-', '战技容器-')
ALT = '火凤套装_冷兵器_'
PREFIXES = (*STANDARD, ALT)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def fingerprint(item):
    return digest(json.dumps(item, sort_keys=True, separators=(',', ':'), ensure_ascii=False,
                             allow_nan=False).encode('utf8'))


def header(path):
    # Only parse the root start tag. Large unrelated texture timelines are never materialized.
    parser = ET.XMLPullParser(events=['start'])
    with path.open('rb') as src:
        for chunk in iter(lambda: src.read(1024), b''):
            parser.feed(chunk)
            for _, tag in parser.read_events():
                return tag.get('linkageIdentifier', '') if tag.get('linkageExportForAS') == 'true' else ''
    raise ValueError(f'无法读取 XFL 元件 {path}')


def discover(folder):
    doc = ET.parse(folder / 'DOMDocument.xml')
    files = []
    for node in doc.findall('./{*}symbols/{*}Include'):
        name = node.attrib['href']
        ref = PurePosixPath(name)
        if ref.is_absolute() or '..' in ref.parts or '\\' in name or ':' in name:
            raise ValueError(f'XFL 元件路径越界 {name}')
        files.append(folder / 'LIBRARY' / name)
    if not files:
        raise ValueError(f'{folder} 无注册元件')
    with ThreadPoolExecutor(max_workers=8) as pool:
        exported = {}
        for path, name in zip(files, pool.map(header, files)):
            if name.startswith(PREFIXES):
                if name in exported:
                    raise ValueError(f'{name} 有重复 linkage {exported[name]} / {path}')
                exported[name] = path
    return exported


def timeline(path):
    data = path.read_bytes().replace(b'\r\n', b'\n')
    item = ET.fromstring(data)
    labels, scripts, placements = {}, [], []
    duration = 0
    layers = item.findall('./{*}timeline/{*}DOMTimeline/{*}layers/{*}DOMLayer')
    for layer_index, layer in enumerate(layers):
        for fr in layer.findall('./{*}frames/{*}DOMFrame'):
            frame = 1 + int(fr.attrib['index'])
            count = int(fr.get('duration', 1))
            if frame < 1 or count < 1:
                raise ValueError(f'{path} 无效帧位置或时长')
            duration = max(duration, frame + count - 1)
            if fr.get('name'):
                labels[fr.get('name')] = frame
            for node in [fr, *fr.findall('./{*}elements//{*}DOMSymbolInstance')]:
                child = node is not fr
                if child:
                    matrix = node.find('./{*}matrix/{*}Matrix')
                    placements.append([frame, count, node.get('libraryItemName'), node.get('name'),
                                       matrix.attrib if matrix is not None else {}])
                for s in node.findall('./{*}Actionscript/{*}script'):
                    body = s.text or ''
                    if uncomment(body).strip():
                        scripts.append(dict(frame=frame, kind='clip' if child else 'script', body=body,
                                            layer=layer.get('name', ''), layerIndex=layer_index, duration=count,
                                            libraryItemName=node.get('libraryItemName', ''),
                                            instanceName=node.get('name', '')))
    scripts.sort(key=lambda s: s['frame'])
    return {
        'linkage': item.get('linkageIdentifier'), 'frames': duration, 'labels': labels,
        'scriptFrames': sorted({s['frame'] for s in scripts if s['kind'] == 'script'}),
        'placementHash': fingerprint(placements), 'xmlHash': digest(data),
        'scriptHash': fingerprint([[s['frame'], s['kind'], s['libraryItemName'], uncomment(s['body']).strip()]
                                   for s in scripts]),
    }, scripts


def published_scripts(actions, binary):
    """An adjacent transform-only keyframe may not place the instance a second time.

    A repeated load handler in XFL alone does not establish a second executable event.
    Require an identical, adjacent handler with observed bytecode at the earlier placement.
    """
    load_frames = {a['frame'] for a in binary['actions'] if 'load' in a.get('events', ())}
    active, omitted, previous = [], [], {}
    for entry in actions:
        if entry['kind'] == 'clip' and re.findall(r'\bonClipEvent\s*\(\s*(\w+)', uncomment(entry['body'])) == ['load']:
            key = tuple(entry[k] for k in ('layerIndex', 'libraryItemName', 'instanceName', 'body'))
            frame = entry['frame']
            if frame in load_frames:
                previous[key] = frame + entry['duration']
            elif previous.get(key) == frame:
                omitted.append({'frame': frame, 'kind': 'repeatedLoadWithoutNewHandler',
                                'libraryItemName': entry['libraryItemName']})
                previous[key] = frame + entry['duration']
                continue
        active.append(entry)
    return active, omitted


def verify(name, src, binary, events):
    if src['linkage'] != name:
        raise ValueError(f'{name} 在读取期间改变了导出名')
    for field in ('frames', 'labels', 'scriptFrames'):
        if src[field] != binary[field]:
            raise ValueError(f'{name} {field} 不符，XFL {src[field]} / SWF {binary[field]}，请检查资源发布')
    for event in events:
        # A frame-one alias assignment or an unused string does not prove a call.
        method = event['action'] if event['kind'] == 'controller' else event['symbol']
        if not any(a['frame'] == event['frame'] and a['kind'] == event['source']
                   and (not event.get('trigger') or event['trigger'] in a.get('events', ()))
                   and event['symbol'] in a['symbols'] and method in a['directCalls']
                   for a in binary['actions']):
            raise ValueError(f"{name} 第 {event['frame']} 帧 {event['source']} 找不到 {event['symbol']}，请核实 SWF 或解析规则")
