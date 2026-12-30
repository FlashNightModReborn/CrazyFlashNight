"""Attach the selected libraries to the fourth frame of the genuine things-new FLA."""
import argparse
import io
import json
import re
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile
from .layout import ROOT, MODULES, PARENT
from .xfl import NS, URL, ET, tag, parse, uid, sha

DOC = 'DOMDocument.xml'
AGG = 'LIBRARY/things-new.xml'


def declaration(name, url, exported_in_first=False):
    node = ET.Element(NS+"DOMSymbolItem", nsmap={None: URL}, name=name,
                      itemID=uid("import/"+name), symbolType="movie clip", linkageImportForRS="true",
                      linkageIdentifier=name, linkageURL=url,
                      linkageExportInFirstFrame="true" if exported_in_first else "false")
    layers = tag(tag(tag(node,'timeline'),'DOMTimeline',name=name),'layers')
    frames = tag(tag(layers,'DOMLayer',name='共享导入'),'frames')
    tag(tag(frames,'DOMFrame',index='0',keyMode='9728'),'elements')
    return ET.tostring(node,encoding="utf-8",pretty_print=True)


def verify(blob, keys):
    with ZipFile(io.BytesIO(blob)) as z:
        if z.testzip() is not None:
            raise ValueError("CRC mismatch")
        doc, timeline = parse(z.read(DOC)), parse(z.read(AGG))
        for k in keys:
            name = MODULES[k]['anchor']
            target = MODULES[k]['path']+'.swf'
            item = parse(z.read("LIBRARY/"+name+".xml"))
            inc = doc.findall('./{*}symbols/{*}Include[@href="'+name+'.xml"]')
            placed = timeline.findall('.//{*}DOMSymbolInstance[@libraryItemName="'+name+'"]')
            if not (item.get("linkageImportForRS") == 'true' and item.get('name') == name and
                    item.get('linkageIdentifier') == name and item.get('linkageURL') == target and
                    len(inc) == 1 and inc[0].get('itemID') == item.get('itemID') and
                    len(placed) == 1 and placed[0].getparent().getparent().get('index') == "3"):
                raise ValueError("Incomplete mount of " + name)


def build(blob, keys):
    # Reuse the project's lossless ZIP editing primitive. It preserves Adobe local records,
    # data descriptors, unknown entries and filename encodings. Never invoke the tank recipe.
    sys.path.insert(0,str(ROOT/'tools/cf2-boss-assets'))
    try:
        from mount import patch_zip, records
    finally:
        sys.path.pop(0)
    initial = records(blob)[0]
    for pos, key in enumerate(keys):
        name = MODULES[key]['anchor']
        with ZipFile(io.BytesIO(blob)) as z:
            if 'LIBRARY/'+name+'.xml' in z.namelist():
                verify(blob,[key])
                continue
            doc, timeline = z.read(DOC).decode("utf-8"), z.read(AGG).decode("utf-8")
        if name in doc or name in timeline or doc.count("</symbols>") != 1:
            raise ValueError('Ambiguous new anchor ' + name)
        inc = f'<Include href="{name}.xml" itemID="{uid("import/"+name)}" loadImmediate="false"/>'
        doc = doc.replace("</symbols>", inc+"\n</symbols>")
        placement = (f'<DOMSymbolInstance libraryItemName="{name}"><matrix><Matrix tx="{1940+pos*80}" ty="530"/>'
                     '</matrix><transformationPoint><Point/></transformationPoint></DOMSymbolInstance>')
        pat = r'(<DOMFrame\b[^>]*\bindex="3"[^>]*>.*?<elements>)(.*?)(</elements>)'
        timeline, n = re.subn(pat, lambda m:m[1]+m[2]+placement+m[3], timeline, flags=re.S)
        if n != 1:
            raise ValueError("Ambiguous fourth frame")
        blob,_ = patch_zip(blob, {DOC:doc.encode('utf-8'), AGG:timeline.encode('utf-8')},
                           ('LIBRARY/'+name+'.xml',declaration(name,MODULES[key]['path']+'.swf')))
    verify(blob, keys)
    result = {x['name']:x['local'] for x in records(blob)[0]}
    for x in initial:
        if x['name'] not in (DOC,AGG) and x['local'] != result[x['name']]:
            raise ValueError('Unrelated local record changed')
    return blob


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--stage",type=Path,required=True)
    p.add_argument("--source",type=Path,default=ROOT/(PARENT+'.fla'))
    args = p.parse_args()
    keys = list(json.loads((args.stage/'actions.json').read_text(encoding='utf-8'))['modules'])
    src = args.source.read_bytes()
    new = build(src, keys)
    dest = args.stage/(PARENT+'.fla')
    with dest.open('xb') as fp:
        fp.write(new)
    print('FLA',sha(src),'->',sha(new),keys)
