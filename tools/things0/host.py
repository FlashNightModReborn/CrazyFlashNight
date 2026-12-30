"""Generate an isolated FP20 consumer. The only entry links are the two in the actual main movie."""
import argparse
from pathlib import Path
import shutil
from .layout import ROOT, MODULES, BASE, PARENT
from .xfl import ET, URL, NS, tag, uid, parse
from .mount import declaration
from tools.skill_catalog.swf import _movie


def imports(raw):
    _, rec = _movie(raw)
    rec.number()
    for tag_id, data in rec.tags():
        if tag_id in (57,71):
            url = data.string().replace('\\','/')
            if tag_id == 71:
                data.take(2)
            for _ in range(data.number()):
                data.number()
                yield url, data.string()


def stage_deps(dst, starts):
    # Candidate files take priority. Never replace a missing module or top level import with legacy.
    todo, seen = list(starts),set()
    guarded = set(starts)|{s['path']+'.swf' for s in MODULES.values()}
    while todo:
        uri = todo.pop()
        if uri in seen:
            continue
        if not uri.startswith("flashswf/") or not uri.endswith('.swf') or '..' in uri or '\\' in uri or ':' in uri:
            raise ValueError("Unexpected URL: "+uri)
        seen.add(uri)
        fp = dst/uri
        if not fp.resolve().is_relative_to(dst):
            raise ValueError(uri)
        if dst.name == 'live':
            fp.parent.mkdir(exist_ok=True, parents=True)
            src = ROOT/uri
            if not fp.is_file() or fp.read_bytes() != src.read_bytes():
                shutil.copyfile(src, fp)
        elif not fp.is_file():
            if uri in guarded:
                raise FileNotFoundError(uri)
            fp.parent.mkdir(exist_ok=True,parents=True)
            shutil.copyfile(ROOT/uri, fp)
        elif uri not in guarded and (ROOT/uri).read_bytes() != fp.read_bytes():
            raise ValueError("Stale dependency: "+uri)
        todo.extend(dep for dep,_ in imports(fp.read_bytes()))
    print('Staged RSL dependencies:', len(seen))


def host(stage, *, render=False, motion=False):
    donor = ROOT / 'scripts/ShootReloadNativeHost'
    entry = 'motion' if motion else 'render' if render else 'entry'
    target = ROOT / ('scripts/tmp-things0-'+('native' if entry=='entry' else entry))
    target.mkdir(exist_ok=True)
    (target/'LIBRARY').mkdir(exist_ok=True)
    name = {'motion':'Things0Motion','render':'Things0Render','entry':'Things0Check'}[entry]
    movie = stage/(name+'.swf')
    out = '../'+movie.relative_to(ROOT).as_posix()
    if not stage.is_relative_to(ROOT/'tmp'/'t0m'):
        raise ValueError("Test movies must be inside tmp/t0m")
    entries = [(BASE+'.swf','加载MC库-00',0)]
    entries.append((PARENT+'.swf','things-new',3))
    stage_deps(stage,[e[0] for e in entries])
    doc = ET.Element(NS+'DOMDocument', nsmap={None:URL},width='1024',height='768',frameRate='30',xflVersion='2.2',
                     creatorInfo='Adobe Flash Professional CS6',platform='Windows',majorVersion='12')
    symbols = tag(doc,'symbols')
    layers = tag(tag(tag(doc,'timelines'),'DOMTimeline',name='动作共享库回归'),'layers')
    for i,(url,lid,at) in enumerate(entries):
        link = 'RSL'+str(i)
        decl = parse(declaration(lid,url))
        decl.set('name',link)
        decl.find('.//{*}DOMTimeline').set('name',link)
        (target/'LIBRARY'/(link+'.xml')).write_bytes(ET.tostring(decl,encoding='utf-8'))
        tag(symbols,'Include',href=link+'.xml',itemID=decl.attrib['itemID'],loadImmediate='false')
        track = tag(tag(layers,'DOMLayer',name=link),'frames')
        if at:
            tag(tag(track,'DOMFrame',index='0',duration=str(at),keyMode='9728'),'elements')
        # Exactly one frame each, as in the main film (F48 and F51).
        # Leaving the authoring montage playing would also run its preview scripts.
        el = tag(tag(track,'DOMFrame',index=str(at),keyMode='9728'),'elements')
        tag(el,'DOMSymbolInstance',libraryItemName=link,name='__library'+str(i))
        tag(tag(track,'DOMFrame',index=str(at+1),duration=str(7-at),keyMode='9728'),'elements')
    code = tag(tag(layers,'DOMLayer',name='TestLoader'),'frames')
    tag(tag(code,'DOMFrame',index='0',duration='7',keyMode='9728'),'elements')
    last = tag(code,'DOMFrame',index='7',keyMode='9728')
    tag(tag(last,'Actionscript'),'script').text = ET.CDATA(f'stop();\n#include "../test-runners/things0/{entry}.as"\n')
    tag(last,'elements')
    (target/'DOMDocument.xml').write_bytes(ET.tostring(doc,encoding='utf-8',pretty_print=True))
    settings=(donor/'PublishSettings.xml').read_text(encoding='utf-8')
    for a,b in [('scripts/类定义;scripts;','类定义;'),('<defaultNames>1','<defaultNames>0'),
                ('<flashDefaultName>1','<flashDefaultName>0'),('ShootReloadNativeHost.swf',out)]:
        if settings.count(a)!=1:
            raise ValueError(a)
        settings=settings.replace(a,b)
    (target/'PublishSettings.xml').write_text(settings,encoding='utf-8')
    (target/(name+'.xfl')).write_bytes((donor/'ShootReloadNativeHost.xfl').read_bytes())


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--stage',type=Path,required=True)
    grouped=p.add_mutually_exclusive_group()
    grouped.add_argument('--render',action='store_true')
    grouped.add_argument('--motion',action='store_true')
    args=p.parse_args()
    stage=args.stage.resolve()
    host(stage,render=args.render,motion=args.motion)
