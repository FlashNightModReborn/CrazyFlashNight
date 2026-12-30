"""Resolve and validate local media before the sheriff generator writes anything."""
from functools import lru_cache
from pathlib import Path

from lxml import etree as E

from tools.things0.layout import checked


@lru_cache(maxsize=None)
def index(project):
    doc = E.parse(str(project/'DOMDocument.xml'), E.XMLParser(resolve_entities=False, no_network=True))
    result = {}
    for item in doc.findall('{*}media/*'):
        name = item.get('name')
        if not name:
            continue
        if name in result:
            raise ValueError('Duplicate media in '+str(project)+': '+name)
        result[name] = item
    return result


def media_files(project, item):
    """Embedded DAT is authoritative. An unbundled import-source PNG can be absent."""
    files = {}
    for attr, folder in (('bitmapDataHRef','bin'), ('soundDataHRef','bin'), ('href','LIBRARY')):
        ref = item.get(attr)
        if not ref:
            continue
        rel = Path(folder)/checked(ref)
        path = project/rel
        if not path.is_file():
            if attr == 'href' and files:
                continue
            raise ValueError('Missing media in actual donor: '+str(path))
        files[rel] = path
    if not files:
        raise ValueError('Media has no usable content: '+str(item.get('name')))
    return files


def plan_copies(destination, media, owners, *, check=False):
    """Two libraries can independently assign the same relative DAT name."""
    planned = {}
    for name, item in media.items():
        for rel, src in media_files(owners[name], item).items():
            dst = destination/rel
            existing = planned.get(dst, dst)
            if existing.exists() and existing.read_bytes() != src.read_bytes():
                raise ValueError('Media collision: '+str(dst))
            if check and not dst.is_file():
                raise ValueError('Missing copied media: '+str(dst))
            planned[dst] = src
    return planned
