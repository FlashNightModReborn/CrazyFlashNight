"""Read the registered CS6 graph. Files outside Include are never migration roots."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import hashlib
from pathlib import Path
import re
from lxml import etree as ET
from .layout import checked

NS = "{http://ns.adobe.com/xfl/2008/}"
URL = NS[1:-1]
REFS = ("libraryItemName", "bitmapPath", "soundName")
PARSER = dict(resolve_entities=False, no_network=True, strip_cdata=False)


def parse(data):
    return ET.fromstring(data, ET.XMLParser(**PARSER))


def tag(parent, kind, **attrs):
    return ET.SubElement(parent, NS + kind, **attrs)


def sha(blob):
    return hashlib.sha256(blob).hexdigest()


def uid(key):
    # Separate deterministic identities for new anchors and generated private copies.
    digest = sha(key.encode("utf-8"))
    return "6d" + digest[:6] + "-" + ("%08x" % ((int(digest[6:14], 16) & 0x7fffffff) or 1))


def refs(node):
    return {value for key in REFS for value in node.xpath('.//@' + key, smart_strings=False) if value}


def projected(raw, new_id):
    """Keep all scripts, geometry, names and placement untouched. Edit the root tag only."""
    start = raw.index(b'<DOMSymbolItem')
    end = raw.index(b'>', start)
    head = re.sub(br'\s+linkage\w+="[^"]*"', b'', raw[start:end])
    head, count = re.subn(br'\bitemID="[^"]+"', b'itemID="' + new_id.encode('ascii') + b'"', head)
    if count != 1:
        raise ValueError('Expected exactly one itemID')
    return raw[:start] + head + raw[end:]


def semantic(raw):
    """Ignore editor selection and indentation. Keep code, paths and values strict."""
    node = parse(raw)
    for el in node.iter():
        for key in ('lastModified', 'lastUniqueIdentifier', 'currentFrame', 'isSelected',
                    'current', 'selected', 'viewAngle3D'):
            el.attrib.pop(key, None)
        if el.text and not el.text.strip() and len(el):
            el.text = None
        el.tail = None
    return sha(ET.tostring(node, method="c14n"))


@dataclass
class Symbol:
    name: str
    href: str
    item_id: str
    export: str
    deps: set
    raw: bytes
    imported: bool


def read(path):
    file, inc = path
    data = file.read_bytes()
    root = parse(data)
    if root.tag != NS + 'DOMSymbolItem' or root.get('itemID') != inc.get('itemID'):
        raise ValueError('Invalid Include or itemID: ' + str(file))
    name = checked(root.attrib['name'])
    if name + '.xml' != inc.get('href'):
        raise ValueError('Unexpected symbol name/file mapping: ' + name)
    export = root.get('linkageIdentifier') if root.get('linkageExportForAS') == 'true' or root.get('linkageExportForRS') == 'true' else ''
    if export is None:
        raise ValueError('Missing export ID in ' + str(file))
    return Symbol(name, inc.get('href'), root.attrib['itemID'], export, refs(root), data,
                  root.get('linkageImportForRS') == 'true')


def closure(graph, start):
    todo = list(start)
    result = set()
    while todo:
        n = todo.pop()
        if n not in result:
            result.add(n)
            todo.extend(graph[n])
    return result


class Library:
    def __init__(self, folder: Path):
        self.path = folder
        self.raw = (folder / 'DOMDocument.xml').read_bytes()
        self.doc = parse(self.raw)
        self.symbols = {}
        self.exports = {}
        self.media = {}
        self.edges = {}
        ids = set()
        for item in self.doc.iterfind('./{*}media/*'):
            name = item.get('name')
            if not name or name in self.media:
                raise ValueError('Invalid media name in ' + str(folder))
            self.media[name] = item
            self.edges[name] = set()
            if item.get('linkageExportForAS') == 'true':
                self.exports[name] = item.attrib['linkageIdentifier']
            for k in ('soundDataHRef', 'bitmapDataHRef'):
                if item.get(k) and not (folder / 'bin' / checked(item.get(k))).is_file():
                    raise FileNotFoundError(item.get(k))
        load = [(folder / "LIBRARY" / checked(inc.attrib['href']), inc)
                for inc in self.doc.iterfind('./{*}symbols/{*}Include')]
        with ThreadPoolExecutor(max_workers=6) as pool:
            for symbol in pool.map(read, load):
                name = symbol.name
                if name in self.edges or symbol.item_id in ids:
                    raise ValueError('Duplicate name or itemID: ' + name)
                ids.add(symbol.item_id)
                self.symbols[name] = symbol
                self.edges[name] = symbol.deps
                if symbol.export:
                    self.exports[name] = symbol.export
        if len(set(self.exports.values())) != len(self.exports):
            raise ValueError('Duplicate export in ' + str(folder))
        self.scene = refs(self.doc.find(NS + "timelines"))
        for n, deps in [*self.edges.items(), ('[stage]', self.scene)]:
            missing = deps - self.edges.keys()
            if missing:
                raise ValueError(f"{folder.name}: {n} has missing targets {sorted(missing)}")

    def close(self, names):
        return closure(self.edges, names)

    def root_map(self):
        return {export: name for name, export in self.exports.items()}
