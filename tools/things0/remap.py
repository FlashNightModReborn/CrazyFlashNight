"""Refresh only things0 linkage records using the project's linkage scanner and XML writer.

Retain independent SWF-only bindings and orphan records owned by other projects.
"""
import argparse
import re
from pathlib import Path
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

from .layout import LIBRARIES, MODULES, ROOT
from .sync import load_plan, atomic


def build_map(previous):
    from tools.linkage_scanner import scan_linkage as scanner
    keep = {}
    touched = set()
    projects = {name+'.swf' for name in LIBRARIES.values()}
    for el in ET.fromstring(previous):
        lid = el.attrib['id']
        for src in ([el] if el.tag=='asset' else el.findall('source')):
            swf = src.attrib['swf']
            if swf in projects:
                touched.add(lid)
            else:
                keep.setdefault(lid,set()).add((swf,src.get('symbolName',lid),src.get('orphan')=='true'))
    original = scanner.results,scanner.source_counts,scanner.OUTPUT_XML
    try:
        scanner.results,scanner.source_counts = keep,{}
        for path in LIBRARIES.values():
            scanner.scan_xfl(str(ROOT/path))
        touched.update(lid for lid,rows in scanner.results.items() if any(s in projects for s,_,_ in rows))
        for key, spec in load_plan(ROOT)['modules'].items():
            for lid in [*spec['exports'],MODULES[key]['anchor']]:
                actual = [s for s,_,orphan in scanner.results.get(lid,[]) if not orphan]
                if actual != [MODULES[key]['path']+'.swf']:
                    raise ValueError('Ambiguous or missing export '+lid)
        with TemporaryDirectory() as temp:
            dest=Path(temp)/'asset_source_map.xml'
            scanner.OUTPUT_XML=str(dest)
            scanner.write_xml()
            raw=dest.read_bytes().replace(b'\r\n',b'\n')
            # Some SWF-only rows explicitly include symbolName equal to id. The
            # full writer would drop those fields. Keep each unrelated block verbatim.
            block = re.compile(br'(?ms)^  <(?:asset id="[^"]+" [^\n]*/>|(duplicate|conflict) id="[^"]+">.*?^  </\1>)')
            def ident(match):
                return ET.fromstring(match[0]).attrib['id']
            foreign = {ident(m):m[0] for m in block.finditer(previous.replace(b'\r\n',b'\n'))
                       if ident(m) not in touched}
            def retain(m):
                key=ident(m)
                return m[0] if key in touched else foreign.pop(key)
            raw=block.sub(retain,raw)
            if foreign:
                raise ValueError('Unrelated bindings would be lost')
            return raw.replace(b'\n',b'\r\n') if b'\r\n' in previous else raw
    finally:
        scanner.results,scanner.source_counts,scanner.OUTPUT_XML=original


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--write',action='store_true')
    args=p.parse_args()
    dest=ROOT/'data/items/asset_source_map.xml'
    before=dest.read_bytes()
    data=build_map(before)
    if data!=before:
        if not args.write:
            raise ValueError('Stale things0 bindings. Run python -m tools.things0.remap --write')
        if before!=dest.read_bytes():
            raise ValueError('Concurrent asset map edit')
        atomic(dest,data)
    print('Checked things0 bindings',len(data),'bytes')
