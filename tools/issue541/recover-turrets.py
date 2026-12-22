#!/usr/bin/env python3
"""Restore four actual turret exports as editable XFL in their current owner.

--recover reads the immutable pickup SWF into tmp and uses the installed FFDec
CS6 exporter. Only the exact dependency closure is installed into things XFL.
Normal authoring/publishing uses those checked-in sources, never the old SWF.
The default check is history-independent and verifies the closed graph and identities.
No production SWF is generated or changed by this tool.
"""
from pathlib import Path
import argparse, copy, hashlib, json, re, subprocess, xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
BASE = '18750bf6eb399d6aa5d4b982e82d984c2e31c8ec'
BINARY = 'flashswf/arts/things.swf'
OWNER = ROOT / 'flashswf/arts/things'
NS = '远古炮台'
XFL = 'http://ns.adobe.com/xfl/2008/'
ET.register_namespace('', XFL)
ET.register_namespace('xsi', 'http://www.w3.org/2001/XMLSchema-instance')
MANIFEST = ROOT / 'tools/issue541/turret-source-provenance.json'
NAMES = {
    'Symbol 49200':'混沌使者-矢量总装', 'Symbol 49220':'混沌使者-动画',
    'Symbol 49221':'枪-长枪-混沌使者', 'Symbol 49222':'混沌使者-枪口',
    'Symbol 49230':'图标-混沌使者', 'Symbol 49232':'混沌使者-图标图像',
    'Symbol 49300':'王国毁灭者-矢量总装', 'Symbol 49320':'王国毁灭者-动画',
    'Symbol 49321':'枪-长枪-王国毁灭者', 'Symbol 49322':'王国毁灭者-枪口',
    'Symbol 49330':'图标-王国毁灭者', 'Symbol 49332':'王国毁灭者-图标图像',
    'Bitmap 49231.png':'混沌使者-图标.png', 'Bitmap 49331.png':'王国毁灭者-图标.png',
}
EXPORTS = ['枪-长枪-混沌使者','图标-混沌使者','枪-长枪-王国毁灭者','图标-王国毁灭者']


def sha(data): return hashlib.sha256(data).hexdigest()
def xml(e): return ET.tostring(e, encoding='utf-8') + b'\n'
def tag(e): return e.tag.split('}')[-1]
def references(e):
    return {v for n in e.iter() for k,v in n.attrib.items() if k in ('libraryItemName','bitmapPath','soundName') and v}


def install(exported):
    syms = {}
    for f in (exported/'LIBRARY').rglob('*.xml'):
        e=ET.parse(f).getroot();syms[e.get('name')]=(f,e)
    media={e.get('name'):e for e in ET.parse(exported/'DOMDocument.xml').getroot().iter() if tag(e) in ('DOMBitmapItem','DOMSoundItem')}
    roots=[n for n,(_,e) in syms.items() if e.get('linkageIdentifier') in EXPORTS]
    assert len(roots)==4, 'exactly four live exports required'
    todo=roots[:];seen=set()
    while todo:
        n=todo.pop()
        if n in seen:continue
        seen.add(n)
        assert n in syms or n in media, 'unresolved dependency '+n
        if n in syms:todo.extend(references(syms[n][1]))
    assert seen==set(NAMES), 'review required: historical closure changed'
    output={};includes=[];media_rows=[];rows=[]
    for i,n in enumerate(sorted(seen),1):
        new=NS+'/'+NAMES[n];item_id='6b541100-%08x'%i
        if n in syms:
            f,original=syms[n];e=copy.deepcopy(original)
            linkage=e.get('linkageIdentifier');e.attrib.clear()
            e.set('name',new);e.set('itemID',item_id)
            if linkage:
                e.set('linkageExportForAS','true');e.set('linkageIdentifier',linkage);e.set('linkageExportInFirstFrame','true')
            for node in e.iter():
                if tag(node)=='DOMTimeline':node.set('name',NAMES[n])
                if tag(node)=='DOMLayer':node.set('color','#4FFF4F') # author UI colour only
                for key in ('libraryItemName','bitmapPath','soundName'):
                    if node.get(key):node.set(key,NS+'/'+NAMES[node.get(key)])
                # No gameplay code is recovered from a binary. These four wrappers
                # contain only their one stop() and are checked independently.
                if tag(node)=='script':assert (node.text or '').strip()=='stop();'
            rel='LIBRARY/'+new+'.xml';output[rel]=xml(e)
            includes.append('          <Include href="%s.xml" itemID="%s"/>\n'%(new,item_id))
            rows.append({'oldName':n,'name':new,'linkage':linkage,'path':str((OWNER/rel).relative_to(ROOT)),
                         'sha256':sha(output[rel]),
                         'shapeCount':sum(tag(x)=='DOMShape' for x in e.iter()),
                         'scriptCount':sum(tag(x)=='script' for x in e.iter())})
        else:
            e=copy.deepcopy(media[n]);e.tail=None;e.set('name',new);e.set('itemID',item_id);e.set('sourceLastImported','0')
            old_href=e.get('href');old_dat=e.get('bitmapDataHRef')
            assert tag(e)=='DOMBitmapItem' and old_dat, 'only reviewed lossless icon media'
            data_name='sam4-'+Path(NAMES[n]).stem+'.dat'
            e.set('href',new);e.set('bitmapDataHRef',data_name)
            output['LIBRARY/'+new]=(exported/'LIBRARY'/old_href).read_bytes()
            output['bin/'+data_name]=(exported/'bin'/old_dat).read_bytes()
            media_rows.append('          '+ET.tostring(e,encoding='unicode').replace(' xmlns="'+XFL+'"','')+'\n')
            rows.append({'oldName':n,'name':new,'path':str((OWNER/'LIBRARY'/new).relative_to(ROOT)),
                         'sha256':sha(output['LIBRARY/'+new]),'nativeData':str((OWNER/'bin'/data_name).relative_to(ROOT)),
                         'nativeDataSha256':sha(output['bin/'+data_name])})
    doc_path=OWNER/'DOMDocument.xml';doc=doc_path.read_text()
    # Scope of edits is the new namespace. No blanket regeneration of things.
    doc=re.sub(r'^\s*<(?:Include href|DOMBitmapItem name|DOMFolderItem name)="远古炮台(?:/[^"\n]*)?"[^\n]*\n','',doc,flags=re.M)
    assert doc.count('     </folders>')==doc.count('     </media>')==doc.count('     <symbols>')==1
    doc=doc.replace('     </folders>','          <DOMFolderItem name="远古炮台" itemID="6b541100-00000020"/>\n     </folders>')
    doc=doc.replace('     </media>',''.join(media_rows)+'     </media>')
    doc=doc.replace('     <symbols>\n','     <symbols>\n'+''.join(includes))
    for relative,data in output.items():
        p=OWNER/relative;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
    doc_path.write_text(re.sub(r'(?m)^ +$', '', doc))
    mapping=ROOT/'data/items/asset_source_map.xml';text=mapping.read_text()
    for linkage in EXPORTS:
        pattern=r'(<asset id="'+re.escape(linkage)+r'" swf="flashswf/arts/things.swf" symbolName=")[^"]+("\s*/>)'
        text,n=re.subn(pattern,lambda m:m[1]+NS+'/'+linkage+m[2],text)
        assert n==1, 'source-map exact consumer '+linkage
    mapping.write_text(text)
    raw=subprocess.check_output(['git','show',BASE+':'+BINARY],cwd=ROOT)
    manifest={'schema':'cfn541-turret-source.v1','sourceCommit':BASE,'binary':BINARY,'binarySha256':sha(raw),
        'exporter':'JPEXS Free Flash Decompiler 21.1.1, xfl:cs6','owner':str(OWNER.relative_to(ROOT)),
        'namespace':NS,'roots':EXPORTS,'sourceCount':len(rows),'sourceFiles':rows,
        'scope':'four exports, exact transitive closure, preserve matrices/frames/geometry/stop; no old runtime patches',
        'native':'NOT_RUN','shapeGeometry':'editable original vectors; two existing icon bitmap pixels preserved',
        'nativeRisks':['CS6 open/publish and bytecode/geometry round-trip','44px icon crop and ground frame2','grip/muzzle and deployment presentation']}
    MANIFEST.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    return manifest


def check():
    m=json.loads(MANIFEST.read_text());doc=ET.parse(OWNER/'DOMDocument.xml').getroot()
    rows=m['sourceFiles']
    assert len(rows)==len({r['oldName'] for r in rows})==len(NAMES)==14 and {r['oldName'] for r in rows}==set(NAMES), 'exact reviewed turret closure'
    include_rows=[e for e in doc.iter() if tag(e)=='Include' and e.get('href','').startswith(NS+'/')]
    includes={e.get('href'):e for e in include_rows}
    assert len(includes)==len(include_rows)==12, 'duplicate or missing turret Include'
    media_rows=[e for e in doc.iter() if tag(e)=='DOMBitmapItem' and e.get('name','').startswith(NS+'/')]
    media={e.get('name'):e for e in media_rows}
    expected_media={r['name'] for r in rows if r.get('nativeData')}
    assert len(media)==len(media_rows)==2 and set(media)==expected_media, 'duplicate or missing turret media'
    known=set(media)
    doc_ids=[e.get('itemID') for e in doc.iter() if e.get('itemID')]
    expected_ids={name:'6b541100-%08x'%i for i,name in enumerate(sorted(NAMES),1)}
    roots=[];refs=set();names=set();ids=[]
    expected_includes=set()
    for row in rows:
        assert row['name']==NS+'/'+NAMES[row['oldName']], 'turret source namespace identity'
        p=ROOT/row['path'];assert sha(p.read_bytes())==row['sha256'], 'source changed; review/update provenance: '+row['path']
        expected_id=expected_ids[row['oldName']]
        assert doc_ids.count(expected_id)==1, 'duplicate or missing turret document itemID '+expected_id
        if row.get('nativeData'):
            native=ROOT/row['nativeData'];node=media[row['name']]
            assert node.get('href')==str(p.relative_to(OWNER/'LIBRARY')), 'turret media href mismatch '+row['name']
            assert node.get('bitmapDataHRef')==str(native.relative_to(OWNER/'bin')), 'turret media dataHref mismatch '+row['name']
            assert node.get('itemID')==expected_id, 'turret media itemID mismatch '+row['name']
            assert native.is_file() and sha(native.read_bytes())==row['nativeDataSha256'], 'turret native media drift '+row['name']
        if p.suffix!='.xml':continue
        e=ET.parse(p).getroot();names.add(e.get('name'));ids.append(e.get('itemID'));refs.update(references(e))
        assert e.get('name')==row['name'] and e.get('itemID')==expected_id, 'turret symbol identity mismatch '+row['name']
        href=str(p.relative_to(OWNER/'LIBRARY'));expected_includes.add(href)
        assert href in includes and includes[href].get('itemID')==e.get('itemID'), 'turret Include identity mismatch '+href
        if e.get('linkageIdentifier'):roots.append(e.get('linkageIdentifier'))
        for node in e.iter():
            if tag(node)=='script':assert (node.text or '').strip()=='stop();'
    assert len(ids)==len(set(ids))==12 and sorted(roots)==sorted(EXPORTS)
    assert set(includes)==expected_includes, 'unexpected turret Include'
    assert not (refs-names-known), refs-names-known
    mapping=ET.parse(ROOT/'data/items/asset_source_map.xml').getroot()
    for linkage in EXPORTS:
        candidates=[e for e in mapping if e.get('id')==linkage]
        assert len(candidates)==1, 'duplicate or missing turret source-map consumer '+linkage
        row=candidates[0]
        assert row.get('swf')==BINARY and row.get('symbolName')==NS+'/'+linkage
    return {'status':'PASS','symbols':12,'media':2,'exports':len(roots),'unresolved':0,
            'includeIdentities':12,'mediaPointers':2,'native':'NOT_RUN'}


def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--recover',action='store_true');args=ap.parse_args()
    if args.recover:
        tmp=ROOT/'tmp/issue541-turret-replay';tmp.mkdir(parents=True,exist_ok=True)
        raw=subprocess.check_output(['git','show',BASE+':'+BINARY],cwd=ROOT);source=tmp/'things.swf';source.write_bytes(raw)
        subprocess.run(['java','-Xmx2g','-jar',str(ROOT/'tools/ffdec/ffdec.jar'),'-onerror','abort','-exportTimeout','300',
                        '-format','xfl:cs6','-export','xfl',str(tmp/'xfl'),str(source)],cwd=ROOT,check=True,timeout=330)
        install(tmp/'xfl/things')
    print(json.dumps(check(),ensure_ascii=False))


if __name__=='__main__':main()
