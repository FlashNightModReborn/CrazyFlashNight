"""One-way migration of a *frozen* legacy XFL into a new, unoccupied staging tree.

After handoff the module XFLs are the originals. Never regenerate them from the
pre-split file. 'sync' handles subsequent edits to common parts.
"""
from __future__ import annotations
import argparse
from copy import deepcopy
import json
from pathlib import Path
import re
import shutil

from .layout import BASE, MODULES, PARENT, ROOT, checked, module_for
from .references import inputs, action_order, preview, ATTACK
from .sync import projection
from .xfl import Library, NS, URL, ET, tag, projected, sha, uid, semantic, refs, parse


def place(parent, name, x, y):
    node = tag(parent, "DOMSymbolInstance", libraryItemName=name)
    tag(tag(node, "matrix"), "Matrix", tx=str(x), ty=str(y))
    tag(tag(node, "transformationPoint"), "Point")


def layer(tree, name):
    return tag(tag(tag(tree, "layers"), "DOMLayer", name=name, color="#4FFF4F"), "frames")


def anchor_xml(anchor, actions, references=()):
    doc = ET.Element(NS+"DOMSymbolItem", nsmap={None: URL}, name=anchor, itemID=uid(anchor),
                     linkageExportForAS="true", linkageIdentifier=anchor)
    frames = layer(tag(tag(doc, "timeline"), "DOMTimeline", name=anchor), "导出目录")
    f1 = tag(frames, "DOMFrame", index="0", keyMode="9728")
    tag(tag(f1, "Actionscript"), "script").text = ET.CDATA("stop();")
    tag(f1, "elements")
    for i, name in enumerate(action_order(actions), 1):
        f = tag(frames, "DOMFrame", index=str(i), keyMode="9728")
        place(tag(f, "elements"), name, 450, 410)
    for name, source in references:
        preview(frames,name,source != ATTACK)
    return ET.tostring(doc, encoding="utf-8", pretty_print=True)


def select(src, keys, subset=None):
    """Only migrate owner-exclusive material. Include author-only generator outputs."""
    known = {n for n in src.exports if module_for(n) in keys}
    if subset is not None:
        known = {n for n in known if src.exports[n] in subset}
        if {src.exports[n] for n in known} != subset:
            raise ValueError("Missing pilot root")
    groups = {}
    pinned = {n for key in keys for n in inputs(key).values()}
    # Registered art can still be the input to an older, unregistered drawing.
    # Preserve exactly its existing links without registering or publishing the draft.
    registered = {s.href for s in src.symbols.values()}
    library = src.path/'LIBRARY'
    for path in library.rglob('*.xml'):
        if path.relative_to(library).as_posix() not in registered:
            pinned.update(refs(parse(path.read_bytes())) & src.edges.keys())
    for key in keys:
        roots = {n for n in known if module_for(n) == key}
        if not roots:
            raise ValueError("No action for " + key)
        extra = set()
        if key == "codex" and subset is None:
            # RockWriter owns seven unused drawing frames as part of its 125-symbol recipe.
            extra = {n for n in src.symbols if n.startswith("Codex/摇滚女皇/")}
        pool = src.close(roots | extra | {n for n,owner in inputs(key).items() if n == owner})
        # Placed action previews are supplied on page 2+ of the new anchor.
        # Keep *every* other stage instance, author-only input, other export and all their children.
        protected = src.close((src.edges.keys()-pool) | (src.exports.keys()-roots) | (src.scene-roots) | pinned)
        owned = pool - protected
        if not roots <= owned:
            raise ValueError(f"{key}: retained external reference to {sorted(roots-owned)}")
        if any(src.symbols[n].imported for n in pool & src.symbols.keys()):
            raise ValueError("Nested RSL input requires review")
        groups[key] = roots, pool, owned
    removed = set().union(*(v[2] for v in groups.values()))
    if sum(len(v[2]) for v in groups.values()) != len(removed):
        raise ValueError("Multiple owners")
    if any((pool-owned) & removed for _, pool, owned in groups.values()):
        raise ValueError("Dependency crosses two private owners")
    return groups


def profile(src, name):
    raw = (src.path/'PublishSettings.xml').read_bytes().replace(b'things0.', name.encode('ascii')+b'.')
    return (raw.replace(b'<html>1</html>', b'<html>0</html>')
               .replace(b'<PackagePaths>../../scripts/', b'<PackagePaths>../../../scripts/'))


def write(folder, rel, data):
    path = folder / checked(rel)
    path.parent.mkdir(exist_ok=True, parents=True)
    with path.open('xb') as fp:
        fp.write(data)


def emit_module(src, out, key, roots, pool, owned):
    spec = MODULES[key]
    anchor = spec["anchor"]
    dest = out / spec["path"]
    name = dest.name
    write(dest, name + '.xfl', (src.path / 'things0.xfl').read_bytes())
    write(dest, 'PublishSettings.xml', profile(src, name))
    write(dest, 'MobileSettings.xml', b'')
    (dest/'bin').mkdir()
    # No imported XMP document ID, caches or previous publish history.
    doc = ET.Element(NS+"DOMDocument", nsmap={None: URL, 'xsi':'http://www.w3.org/2001/XMLSchema-instance'},
                     **{k:v for k,v in src.doc.attrib.items() if k in
                        ('xflVersion','creatorInfo','platform','versionInfo','majorVersion','buildNumber',
                         'width','height','frameRate','backgroundColor')})
    folders = tag(doc, 'folders')
    names = {n.rsplit('/',i)[0] for n in pool for i in range(1,n.count('/')+1)}
    for path in sorted(names):
        tag(folders,'DOMFolderItem',name=path,itemID=uid(key+'/folder/'+path))
    media = tag(doc, 'media')
    mirrors = {}
    for n in sorted(pool & src.media.keys()):
        item = deepcopy(src.media[n])
        if n not in owned:
            for attr in list(item.attrib):
                if attr.startswith('linkage'):
                    del item.attrib[attr]
            item.set('itemID',uid(key+'/media/'+n))
        item.tail = None
        media.append(item)
        for attr,prefix in [('soundDataHRef','bin/'),('bitmapDataHRef','bin/'),('href','LIBRARY/')]:
            ref = item.get(attr)
            if ref and (src.path/prefix/checked(ref)).is_file():
                data = (src.path/prefix/ref).read_bytes()
                write(dest,prefix+ref,data)
                shutil.copystat(src.path/prefix/ref, dest/prefix/ref)
                if n not in owned:
                    mirrors[prefix+ref] = sha(data)
    symbols = tag(doc,'symbols')
    for n in sorted(pool & src.symbols.keys()):
        s = src.symbols[n]
        raw = s.raw
        new_id = s.item_id
        if n not in owned:
            new_id = uid(key+'/copy/'+n)
            raw = projected(raw,new_id)
            mirrors["LIBRARY/"+s.href] = semantic(raw)
        write(dest, "LIBRARY/"+s.href, raw)
        tag(symbols, "Include", href=s.href, itemID=new_id, loadImmediate="false")
    for n, source in inputs(key).items():
        if n == source:
            continue
        rel = 'LIBRARY/'+n+'.xml'
        data,digest = projection(key,rel,src.symbols[source].raw)
        write(dest,rel,data)
        mirrors[rel] = digest(data)
        tag(symbols,'Include',href=n+'.xml',itemID=uid(key+'/copy/'+n),loadImmediate='false')
    write(dest,"LIBRARY/"+anchor+".xml",anchor_xml(anchor, roots, inputs(key).items()))
    tag(symbols,"Include",href=anchor+".xml",itemID=uid(anchor),loadImmediate="false")
    frames = layer(tag(tag(doc,"timelines"),"DOMTimeline",name="Scene 1"), "共享库")
    f1 = tag(frames,"DOMFrame", index="0", keyMode="9728")
    tag(tag(f1,'Actionscript'),'script').text = ET.CDATA("stop();")
    place(tag(f1,"elements"),anchor,0,0)
    write(dest, 'DOMDocument.xml', ET.tostring(doc, encoding="utf-8", pretty_print=True))
    return mirrors


def emit_base(src, dest, removed):
    """Keep the original authoring document except for moved records and their exact previews."""
    cut = {src.symbols[n].href for n in removed & src.symbols.keys()}
    media = removed & src.media.keys()
    drops = {'LIBRARY/'+name for name in cut}
    for attr, prefix in [('soundDataHRef','bin/'),('bitmapDataHRef','bin/'),('href','LIBRARY/')]:
        lost = {src.media[n].get(attr) for n in media}
        lost -= {src.media[n].get(attr) for n in src.media.keys()-media}
        drops.update(prefix+x for x in lost if x)
    data = src.raw.decode('utf-8')
    # Preserve CS6 formatting on the remaining document, including guides and CDATA.
    from html import unescape
    def filter_record(m):
        return '' if unescape(m[1]) in cut | media else m[0]
    data = re.sub(r'(?m)^ *<(?:Include href|DOM(?:Sound|Bitmap)Item name)="([^"]+)"[^>]*?/>[ \t]*\r?\n', filter_record, data)
    for name in src.scene & removed:
        pattern = r'(?ms)^ *<DOMSymbolInstance libraryItemName="'+re.escape(name)+r'"[^>]*>.*?</DOMSymbolInstance>\s*?\r?\n'
        data, count = re.subn(pattern, '', data)
        if count != 1:
            raise ValueError("Unexpected stage reference: " + name)
    write(dest, 'DOMDocument.xml', data.encode('utf-8'))
    for p in src.path.rglob('*'):
        if not p.is_file():
            continue
        rel = p.relative_to(src.path).as_posix()
        if rel in drops or rel in ('DOMDocument.xml','bin/SymDepend.cache') or p.suffix == '.swp':
            continue
        write(dest, rel, p.read_bytes())
        # CS6 can invalidate its sound cache when a staged external sound
        # unexpectedly appears newer than the corresponding bin/*.dat file.
        shutil.copystat(p,dest/rel)


def stage(source, out, keys, subset=None):
    if out.exists() or source.resolve().is_relative_to(out.resolve()) or out.resolve().is_relative_to(source.resolve()):
        raise ValueError("Use a new isolated directory. Existing projects must never be overwritten.")
    src = Library(source)
    groups = select(src, keys, subset)
    removed = set().union(*(g[2] for g in groups.values()))
    out.mkdir(parents=True)
    summary = {}
    for k, (roots, pool, owned) in groups.items():
        mirrors = emit_module(src, out, k, roots, pool, owned)
        folder = out / MODULES[k]['path']
        current = Library(folder)
        names = {src.exports[n] for n in roots}
        if set(current.exports.values()) != names | {MODULES[k]['anchor']}:
            raise ValueError('Unexpected exports in '+k)
        summary[k] = dict(exports=sorted(names), mirrors=mirrors)
        print(k, 'actions', len(names), 'XML',len(current.symbols),'media',len(current.media),
              'private',len(owned),'mirrors',len(mirrors),flush=True)
    emit_base(src,out/BASE,removed)
    base = Library(out/BASE)
    if set(base.exports) != src.exports.keys() - removed or set(base.edges) != src.edges.keys() - removed:
        raise ValueError("Base migration mismatch")
    if set(base.scene) != src.scene-removed:
        raise ValueError("Stage migration mismatch")
    print('base',len(base.symbols),'exports',len(base.exports),'media',len(base.media),
          'relocated previews',sorted(src.scene & removed),flush=True)
    record = dict(schema=1, baseExports=sorted(base.exports.values()), modules=summary)
    write(out,'actions.json',(json.dumps(record,ensure_ascii=False,indent=2)+'\n').encode('utf-8'))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=ROOT / BASE)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--pilot',choices=('backshot','pistol','codex'))
    args = parser.parse_args()
    subset = None
    keys = list(MODULES)
    if args.pilot == 'codex':
        keys = ['codex']
    elif args.pilot:
        keys = ['unarmed']
        subset = {'手枪搓招容器-'+s+suffix for s in ('后射','后撩上射','后跳射击','换弹打击','瞬踢追射','多重打击') for suffix in ('','2')
                  if args.pilot=='pistol' or s=='后射'}
    stage(args.source, args.out, keys, subset)
