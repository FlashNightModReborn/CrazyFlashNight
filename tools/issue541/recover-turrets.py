#!/usr/bin/env python3
"""Restore four actual turret exports as editable XFL in their current owner.

--recover reads the immutable pickup SWF into tmp and uses the installed FFDec
CS6 exporter. Only the exact dependency closure is installed into things XFL.
Normal authoring/publishing uses those checked-in sources, never the old SWF.
The default check is history-independent and verifies the closed graph and identities.
No production SWF is generated or changed by this tool.
"""
from pathlib import Path
import argparse, copy, hashlib, json, re, runpy, subprocess, xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
BASE = '18750bf6eb399d6aa5d4b982e82d984c2e31c8ec'
BINARY = 'flashswf/arts/things.swf'
OWNER = ROOT / 'flashswf/arts/things'
NS = '远古炮台'
XFL = 'http://ns.adobe.com/xfl/2008/'
ET.register_namespace('', XFL)
ET.register_namespace('xsi', 'http://www.w3.org/2001/XMLSchema-instance')
MANIFEST = ROOT / 'tools/issue541/turret-source-provenance.json'
RECOVERY_REF = '2a1f5239c930559e7883c95ef30dea3ab518cbc0'
PATHS = runpy.run_path(str(Path(__file__).with_name('asset_paths.py')))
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
            rows.append({'oldName':n,'name':new,'linkage':linkage,'path':PATHS['repository_name'](OWNER/rel,ROOT),
                         'sha256':sha(output[rel]),
                         'shapeCount':sum(tag(x)=='DOMShape' for x in e.iter()),
                         'scriptCount':sum(tag(x)=='script' for x in e.iter())})
        else:
            e=copy.deepcopy(media[n]);e.tail=None;e.set('name',new);e.set('itemID',item_id);e.set('sourceLastImported','1766735000')
            old_href=e.get('href');old_dat=e.get('bitmapDataHRef')
            assert tag(e)=='DOMBitmapItem' and old_dat, 'only reviewed lossless icon media'
            # Flash CS6 silently drops bitmaps whose bitmapDataHRef contains non-ASCII characters.
            data_name='M %d 1766735000.dat'%(200+i)
            e.set('sourceExternalFilepath','./LIBRARY/'+new)
            e.set('href',new);e.set('bitmapDataHRef',data_name)
            output['LIBRARY/'+new]=PATHS['source_file'](exported/'LIBRARY',old_href).read_bytes()
            output['bin/'+data_name]=PATHS['source_file'](exported/'bin',old_dat).read_bytes()
            media_rows.append('          '+ET.tostring(e,encoding='unicode').replace(' xmlns="'+XFL+'"','')+'\n')
            rows.append({'oldName':n,'name':new,'path':PATHS['repository_name'](OWNER/'LIBRARY'/new,ROOT),
                         'sha256':sha(output['LIBRARY/'+new]),'nativeData':PATHS['repository_name'](OWNER/'bin'/data_name,ROOT),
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
        'exporter':'JPEXS Free Flash Decompiler 21.1.1, xfl:cs6','owner':PATHS['repository_name'](OWNER,ROOT),
        'namespace':NS,'roots':EXPORTS,'sourceCount':len(rows),'sourceFiles':rows,
        'scope':'four exports, exact transitive closure, preserve matrices/frames/geometry/stop; no old runtime patches',
        'native':'NOT_RUN','shapeGeometry':'editable original vectors; two existing icon bitmap pixels preserved',
        'nativeRisks':['CS6 open/publish and bytecode/geometry round-trip','44px icon crop and ground frame2','grip/muzzle and deployment presentation']}
    MANIFEST.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    return manifest


def source_header(path):
    # Only the root identity is needed for the full Include index. Avoid parsing
    # every large unrelated vector body; parse complete bodies in the live closure.
    with path.open('rb') as stream:
        return dict(next(ET.iterparse(stream,events=('start',)))[1].attrib)


def check(root=ROOT):
    """Current editable graph, not the historical 14-file/byte/shape snapshot."""
    root=Path(root);owner=root/'flashswf/arts/things'
    doc=ET.parse(owner/'DOMDocument.xml').getroot()
    symbols={};media={};exports={name:[] for name in EXPORTS}
    for node in doc.iter():
        if tag(node)=='Include':
            href=PATHS['relative_name'](node.get('href',''))
            path=PATHS['source_file'](owner/'LIBRARY',href)
            if not path.is_file():continue # unrelated missing Include is not this closure
            header=source_header(path)
            name=PATHS['relative_name'](header['name'])
            entry=(path,node,header)
            symbols.setdefault(name,[]).append(entry)
            if header.get('linkageIdentifier') in exports:
                exports[header['linkageIdentifier']].append(name)
        elif tag(node) in ('DOMBitmapItem','DOMSoundItem'):
            media.setdefault(PATHS['relative_name'](node.get('name','')),[]).append(node)
    mapping=ET.parse(root/'data/items/asset_source_map.xml').getroot()
    todo=[]
    for linkage in EXPORTS:
        assert len(exports[linkage])==1, 'duplicate or missing turret export '+linkage
        rows=[e for e in mapping if e.get('id')==linkage]
        assert len(rows)==1, 'duplicate or missing turret source-map consumer '+linkage
        row=rows[0]
        assert PATHS['relative_name'](row.get('swf',''))==BINARY, 'turret source-map output mismatch '+linkage
        name=PATHS['relative_name'](row.get('symbolName',''))
        assert name==exports[linkage][0], 'turret source-map symbol mismatch '+linkage
        todo.append(name)
    seen=set();ids=set();symbol_count=media_count=0
    while todo:
        name=todo.pop()
        if name in seen:continue
        seen.add(name)
        matches=symbols.get(name,[]);media_matches=media.get(name,[])
        assert len(matches)+len(media_matches)==1, 'duplicate or missing turret dependency '+name
        if matches:
            path,include,header=matches[0];element=ET.parse(path).getroot()
            identity=element.get('itemID')
            assert include.get('itemID')==identity, 'turret Include identity mismatch '+name
            todo.extend(PATHS['relative_name'](n) for n in references(element))
            symbol_count+=1
        else:
            node=media_matches[0];identity=node.get('itemID')
            editable=PATHS['source_file'](owner/'LIBRARY',node.get('href',''))
            assert editable.is_file(), 'turret media href mismatch '+name
            pointer=node.get('bitmapDataHRef') if tag(node)=='DOMBitmapItem' else node.get('soundDataHRef')
            native=PATHS['source_file'](owner/'bin',pointer or '')
            assert native.is_file(), 'turret media dataHref mismatch '+name
            media_count+=1
        if identity:
            assert identity not in ids, 'duplicate turret itemID '+identity
            ids.add(identity)
    return {'status':'PASS','scope':'CURRENT_EDITABLE_GRAPH','symbols':symbol_count,'media':media_count,
        'exports':len(EXPORTS),'unresolved':0,'includeIdentities':symbol_count,'mediaPointers':media_count,
        'historicalHashesEnforced':False,'native':'NOT_RUN'}


def check_historical():
    """Replay the immutable recovery record against its original Git versions."""
    m=json.loads(MANIFEST.read_text(encoding='utf-8-sig'))
    def blob(ref,path):return subprocess.check_output(['git','show',ref+':'+PATHS['relative_name'](path)],cwd=ROOT)
    assert m['sourceCommit']==BASE and m['binary']==BINARY and sha(blob(BASE,BINARY))==m['binarySha256'], 'historical turret binary identity'
    assert len(m['sourceFiles'])==14 and {r['oldName'] for r in m['sourceFiles']}==set(NAMES), 'historical reviewed closure'
    for row in m['sourceFiles']:
        assert sha(blob(RECOVERY_REF,row['path']))==row['sha256'], 'historical recovered source '+row['path']
        if row.get('nativeData'):
            assert sha(blob(RECOVERY_REF,row['nativeData']))==row['nativeDataSha256'], 'historical native bitmap '+row['nativeData']
    return {'status':'PASS','scope':'HISTORICAL_RECOVERY','sourceRef':BASE,'recoveryRef':RECOVERY_REF,'sources':14,'native':'NOT_RUN'}


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--recover',action='store_true',help='explicitly reinstall the original recovered sources; overwrites current author edits')
    ap.add_argument('--historical',action='store_true',help='verify the original recovery Git snapshot; never locks current author files')
    args=ap.parse_args()
    if args.recover:
        tmp=ROOT/'tmp/issue541-turret-replay';tmp.mkdir(parents=True,exist_ok=True)
        raw=subprocess.check_output(['git','show',BASE+':'+BINARY],cwd=ROOT);source=tmp/'things.swf';source.write_bytes(raw)
        subprocess.run(['java','-Xmx2g','-jar',str(ROOT/'tools/ffdec/ffdec.jar'),'-onerror','abort','-exportTimeout','300',
                        '-format','xfl:cs6','-export','xfl',str(tmp/'xfl'),str(source)],cwd=ROOT,check=True,timeout=330)
        install(tmp/'xfl/things')
    print(json.dumps(check_historical() if args.historical else check(),ensure_ascii=False))


if __name__=='__main__':main()
