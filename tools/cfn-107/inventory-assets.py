#!/usr/bin/env python3
"""CFN-107 frozen four-firearm source closure, using the existing XFL inventory.

The complete git tree is indexed. All named player roots, all eight upper-body
sources, all player/moving-shooting animation families and named shared consumers
are read at the frozen revision, lazily via git show if sparse. Unrelated missing
art is reported separately and is not called a migration backlog.
"""
from __future__ import annotations
import argparse
from collections import Counter
import hashlib
import io
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import zipfile
from lxml import etree as ET

ROOT=Path(__file__).resolve().parents[2]
FROZEN='68bc44be588dd42e735ce3a078ad14bdcc0d2a24'
N='{http://ns.adobe.com/xfl/2008/}'
sys.path.insert(0,str(ROOT/'tools/fire-cadence'))
spec=importlib.util.spec_from_file_location('shared_xfl_inventory',ROOT/'tools/fire-cadence/inventory-xfl.py')
xfl=importlib.util.module_from_spec(spec);spec.loader.exec_module(xfl)

def dump(path,data):path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def tree():
    raw=subprocess.check_output(['git','ls-tree','-r','-z',FROZEN],cwd=ROOT)
    out={}
    for line in raw.split(b'\0'):
        if not line:continue
        header,name=line.split(b'\t',1);out[name.decode('utf-8')]=header.decode().split()[2]
    return out
def git_hash(raw):return hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--output',required=True,type=Path)
    ap.add_argument('--reuse-xfl',type=Path,help='Existing inventory-xfl output from this same checkout; relevant sources still reread frozen')
    args=ap.parse_args();out=args.output.resolve();out.mkdir(parents=True,exist_ok=True)
    broad=args.reuse_xfl or out/'materialized-xfl'
    if not args.reuse_xfl:
        subprocess.run([sys.executable,str(ROOT/'tools/fire-cadence/inventory-xfl.py'),'--repo',str(ROOT),'--output',str(broad)],check=True,stdout=subprocess.DEVNULL)
    raw_inventory=json.loads((broad/'xfl-scripts.json').read_text(encoding='utf-8'))
    names=tree();known={r['path']:r for r in raw_inventory['files']};lazy=[];relevant={};bytes_cache={}
    root_names={'主角-男.xml','主角-女（弃用）.xml','主角模板npc.xml','木偶-主角-男.xml','主角-牛仔.xml'}
    upper_names={mode+'上身.xml' for mode in ('长枪','手枪','手枪2','双枪')}
    shared_roots=('flashswf/arts/new/体育老师/','flashswf/arts/new/大学人员/',
                  'flashswf/arts/new/原体融合生物/','flashswf/arts/new/瓦巴杰克/')
    def selected(name):
        if not name.startswith('flashswf/arts/') or not name.endswith('.xml') or '/LIBRARY/' not in name:return False
        leaf=name.rsplit('/',1)[-1]
        return (leaf in root_names or leaf in upper_names or '/移动射击动画层/' in name or '/主角动画层/' in name
            or name=='flashswf/arts/new/Codex专用素材/LIBRARY/Codex/前治安官/敌人-前治安官.xml'
            or (name.startswith(shared_roots) and (leaf.startswith('敌人-')
                or leaf in ('大学人员.xml','瓦巴杰克.xml','原体融合生物.xml','素材合集-原体融合生物.xml'))))
    selected_paths=sorted(n for n in names if selected(n))
    # One bounded blob batch avoids a separate network round trip for every
    # sparse anatomical holder. No checkout/index/ref is changed.
    seed_owners={p.split('/LIBRARY/')[0] for p in selected_paths}
    likely=set(selected_paths)
    for name in names:
        owner=name.split('/LIBRARY/')[0]
        if owner in seed_owners and name.endswith('.xml') and ('主角肢体素材/' in name
                or '/移动射击动画层/' in name or '/主角动画层/' in name or Path(name).stem.startswith('Import')):
            likely.add(name)
    likely.update(owner+'/PublishSettings.xml' for owner in seed_owners if owner+'/PublishSettings.xml' in names)
    local=set(subprocess.check_output(['git','cat-file','--batch-all-objects','--batch-check=%(objectname)'],cwd=ROOT).decode().split())
    missing=sorted({names[p] for p in likely}-local)
    if missing:
        print('Prefetching '+str(len(missing))+' frozen control/holder blobs',file=sys.stderr,flush=True)
        subprocess.run(['git','-c','fetch.negotiationAlgorithm=noop','fetch','origin','--no-tags',
            '--no-write-fetch-head','--no-auto-gc','--filter=blob:none','--stdin'],cwd=ROOT,
            input=('\n'.join(missing)+'\n').encode(),check=True,timeout=120)
    def read_frozen(name):
        if name in bytes_cache:return bytes_cache[name]
        p=ROOT/name;raw=p.read_bytes() if p.is_file() else None
        if raw is None or git_hash(raw)!=names[name]:
            raw=subprocess.check_output(['git','show',FROZEN+':'+name],cwd=ROOT,timeout=60)
            if not p.is_file():lazy.append(name)
        if git_hash(raw)!=names[name]:raise ValueError('Frozen blob mismatch '+name)
        bytes_cache[name]=raw;return raw
    def document(name):
        if name in relevant:return relevant[name]
        raw=read_frozen(name);row=xfl.extract_document(name,raw);root=ET.fromstring(raw)
        labels=[];frames=[];total=0
        for layer in root.findall('.//'+N+'DOMTimeline/'+N+'layers/'+N+'DOMLayer'):
            for f in layer.findall(N+'frames/'+N+'DOMFrame'):
                index=int(f.get('index',0));duration=int(f.get('duration',1));total=max(total,index+duration)
                if f.get('name'):labels.append({'label':f.get('name'),'frame':index+1,'duration':duration,'line':f.sourceline})
                code=[s.text or '' for s in f.findall(N+'Actionscript/'+N+'script')]
                named=[{'name':s.get('name'),'symbol':s.get('libraryItemName')} for s in f.findall(N+'elements/'+N+'DOMSymbolInstance') if s.get('name')]
                if code or f.get('soundName') or named:
                    frames.append({'layer':layer.get('name'),'frame':index+1,'duration':duration,'line':f.sourceline,
                        'scripts':code,'sound':f.get('soundName'),'namedPlacements':named})
        row.update({'frozenBlob':names[name],'frames':total,'labels':labels,'frameContracts':frames,
            'runtimeSharedImport':root.get('linkageImportForRS')=='true','linkageURL':root.get('linkageURL')})
        relevant[name]=row;return row
    for name in selected_paths:document(name)
    # Read anatomical holders used by these actors/upper sources, and firearm
    # children discovered by exact local references. Shape/vector leaves are not
    # new control consumers and are left to the existing index.
    queue=list(relevant)
    for name in queue:
        row=relevant[name];owner=name.split('/LIBRARY/')[0]
        for ref in row['directReferences']:
            target=owner+'/LIBRARY/'+ref+'.xml'
            if target not in names or target in relevant:continue
            if ('主角肢体素材/' in ref or '移动射击动画层/' in ref or '主角动画层/' in ref
                    or any(word in ref.rsplit('/',1)[-1] for word in ('长枪','手枪','双枪','换弹','射击'))):
                document(target);queue.append(target)
    owners=sorted({p.split('/LIBRARY/')[0] for p in relevant})
    projects=[];imports=[]
    for owner in owners:
        doc=owner+'/DOMDocument.xml';settings=owner+'/PublishSettings.xml'
        xfl_files=sorted(p for p in names if p.startswith(owner+'/') and p.count('/')==owner.count('/')+1 and p.endswith('.xfl'))
        fla_files=sorted(p for p in names if p.startswith(owner+'/') and p.count('/')==owner.count('/')+1 and p.endswith('.fla'))
        published=None
        if settings in names:
            settings_root=ET.fromstring(read_frozen(settings));file=settings_root.find('.//flashFileName')
            if file is not None:published=file.text
        projects.append({'owner':owner,'sourceXfl':xfl_files,'sourceFla':fla_files,'publishSetting':settings if settings in names else None,'configuredFlashFileName':published,
            'nativePublishedPath':'/'.join(owner.split('/')[:-1])+'/'+Path(published).name if published else None})
        # RSL headers are a light complete pass of the owner's library; missing
        # files are fetched only if named in the import filename convention.
        for p in names:
            if not p.startswith(owner+'/LIBRARY/') or not p.endswith('.xml'):continue
            existing=known.get(p)
            if existing is None and not Path(p).stem.startswith('Import'):continue
            raw=read_frozen(p) if existing is None or p in relevant else (ROOT/p).read_bytes()
            head=raw[:4000]
            if b'linkageImportForRS="true"' not in head:continue
            node=ET.fromstring(raw);imports.append({'path':p,'symbol':node.get('name'),'linkage':node.get('linkageIdentifier'),'url':node.get('linkageURL')})
    upper_by_owner={}
    for p,row in relevant.items():
        if p.rsplit('/',1)[-1] in upper_names:upper_by_owner.setdefault(p.split('/LIBRARY/')[0],set()).add(row['symbol'])
    direct_users=[]
    combined=dict(known);combined.update(relevant)
    for p,row in sorted(combined.items()):
        used=sorted(upper_by_owner.get(p.split('/LIBRARY/')[0],set()).intersection(row['directReferences']))
        if used:direct_users.append({'path':p,'symbol':row['symbol'],'references':used,'ownerScoped':p.split('/LIBRARY/')[0]})
    controls=[]
    for p,row in sorted(combined.items()):
        matches=[{'line':s['line'],'features':s['features']} for s in row['scripts']
            if any(t in s['text'] for t in ('初始化长枪射击函数','初始化手枪射击函数','初始化手枪2射击函数','初始化双枪射击函数','持枪行走状态机','双枪行走状态机'))]
        if matches:controls.append({'path':p,'symbol':row['symbol'],'frozenRead':p in relevant,'matches':matches})
    asset_map=ROOT/'data/items/asset_source_map.xml';asset_rows=[]
    if asset_map.is_file():
        ids={r['linkageIdentifier'] for r in relevant.values() if r['linkageIdentifier']}
        for asset in ET.parse(str(asset_map)).getroot():
            if asset.get('id') in ids:asset_rows.append(dict(asset.attrib))
    actor_rows=[r for r in relevant.values() if r['path'].rsplit('/',1)[-1] in root_names]
    upper_rows=[r for r in relevant.values() if r['path'].rsplit('/',1)[-1] in upper_names]
    derived_sources={'移动射击动画层/'+mode+'上身' for mode in ('长枪','手枪','手枪2','双枪')}
    derived_sources.update('移动射击动画层/'+stem+motion+limb for stem,limb in (('长枪-手枪2','右腿'),('长枪-手枪','左腿')) for motion in ('站立','行走'))
    def classification(row):
        if row['path'].startswith('flashswf/arts/things0/LIBRARY/') and row['symbol'] in derived_sources:return 'persistent-candidate-author-source'
        if row['path']=='flashswf/arts/things0/LIBRARY/主角-男.xml':return 'opt-in-runtime-template-root-retained'
        if row['path'].endswith(('主角模板牛仔/长枪.xml','主角模板牛仔/动作/长枪动作模板.xml')):return 'static-cowboy-pilot-source'
        return 'retained-source-not-migrated'
    exact=[{'path':r['path'],'symbol':r['symbol'],'sha256':r['sha256'],'frozenBlob':r['frozenBlob'],'linkage':r['linkageIdentifier'],
        'frames':r['frames'],'labels':r['labels'],'directReferences':r['directReferences'],
        'classification':classification(r)}
        for r in sorted(relevant.values(),key=lambda r:r['path'])]
    coverage=json.loads((broad/'xfl-coverage.json').read_text())
    frozen_xml=[p for p in names if p.lower().endswith('.xml') and p.startswith(('flashswf/','CRAZYFLASHER7MercenaryEmpire/'))]
    summary={'schema':'cfn107-frozen-firearm-source-closure.v1','baseline':FROZEN,
        'baselineTree':subprocess.check_output(['git','rev-parse',FROZEN+'^{tree}'],cwd=ROOT,text=True).strip(),
        'frozenXmlIndexed':len(frozen_xml),
        'broadHeadCommit':raw_inventory['summary']['baseline'],
        'broadHeadXmlIndexed':raw_inventory['summary']['materializedXml']+raw_inventory['summary']['missingXml']+raw_inventory['summary']['decodeErrors'],
        'broadHeadMaterializedXml':raw_inventory['summary']['materializedXml'],
        'broadHeadUnmaterializedXml':raw_inventory['summary']['missingXml'],
        'broadHeadDecodeErrors':raw_inventory['summary']['decodeErrors'],
        'exactRelevantFrozenDocuments':len(relevant),'selectedByCompleteTree':len(selected_paths),
        'lazyRelevantFrozenDocuments':len(set(lazy).intersection(relevant)),
        'namedPlayerRoots':len(actor_rows),'upperSources':len(upper_rows),'relevantReadFailures':0,
        'migrationScope':'source candidate only: opt-in shared runtime template 主角-男, 4 stand/walk modes; male/female appearance native acceptance both pending; deprecated 女 root and other independent templates retained',
        'limits':['Frozen tree counts and broad HEAD/materialization counts are separate; the latter may grow after candidate commits.',
            'Complete tree indexing is not all-art content review. Missing unrelated XML is not a CFN-107 backlog.',
            'All selected player roots/eight upper sources/animation families and their bounded control-holder closure are exact frozen blobs.',
            'Broad materialized script candidates outside this closure are lexical evidence, not executable or native proof.',
            'Runtime attachMovie reachability, current SWF parity, child load timing and visual layer order require native gates.']}
    dump(out/'relevant-symbols.json',exact)
    dump(out/'player-and-upper-contracts.json',{'actors':actor_rows,'upperSources':upper_rows})
    # The Cowboy aggregate is a FLA ZIP, not a directory XFL. Read its exact RSL
    # member; an unchanged import URL/export anchor is a runtime dependency,
    # not a reason to recompile the aggregate or the main movie.
    aggregate='flashswf/arts/things-new.fla';aggregate_raw=read_frozen(aggregate)
    member='LIBRARY/素材库-牛仔支线.xml'
    with zipfile.ZipFile(io.BytesIO(aggregate_raw)) as archive:member_raw=archive.read(member)
    member_root=ET.fromstring(member_raw)
    anchor='flashswf/arts/new/素材库-牛仔支线/LIBRARY/素材库-牛仔支线.xml'
    anchor_root=ET.fromstring(read_frozen(anchor))
    main_import='CRAZYFLASHER7MercenaryEmpire/LIBRARY/import/arts/things-new.xml'
    main_root=ET.fromstring(read_frozen(main_import))
    if not(member_root.get('linkageImportForRS')=='true'
            and member_root.get('linkageIdentifier')==anchor_root.get('linkageIdentifier')
            and member_root.get('linkageURL')=='flashswf/arts/new/素材库-牛仔支线.swf'):
        raise ValueError('Cowboy RSL closure changed; revisit publication set')
    aggregate_evidence={'source':aggregate,'frozenBlob':names[aggregate],
        'sha256':hashlib.sha256(aggregate_raw).hexdigest(),'member':member,
        'memberSha256':hashlib.sha256(member_raw).hexdigest(),'memberAttributes':dict(member_root.attrib),
        'exportAnchor':anchor,'exportAttributes':dict(anchor_root.attrib),
        'mainConsumer':main_import,'mainImportAttributes':dict(main_root.attrib),
        'decision':'things-new.swf remains a runtime/readback consumer; no recompile while import URL and export anchor stay unchanged'}
    consumers={'projects':projects,'rslImports':imports,'directUpperConsumers':direct_users,
        'sharedControlConsumers':controls,'assetSourceMap':asset_rows,'cowboyAggregateRsl':aggregate_evidence}
    dump(out/'source-and-consumers.json',consumers)
    # Candidate-only guides and exported samples do not inflate the frozen 185
    # document closure. Their source bytes are recorded separately; no SWF claim.
    candidate_paths={p.relative_to(ROOT).as_posix() for p in (ROOT/'flashswf/arts/things0/LIBRARY/CFN107').glob('*.xml')}
    candidate_paths.update(('flashswf/arts/things0/DOMDocument.xml','data/items/asset_source_map.xml',
        'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/PlayerGunPoseProfile.as',
        'flashswf/arts/new/素材库-牛仔支线/LIBRARY/主角模板牛仔/长枪.xml'))
    cowboy_manifest=ROOT/'flashswf/arts/new/cowboy_utils/long_gun_author_guides.manifest.json'
    if cowboy_manifest.is_file():
        candidate_paths.update('flashswf/arts/new/素材库-牛仔支线/'+p
            for p in json.loads(cowboy_manifest.read_text(encoding='utf-8'))['outputs'])
    candidate_artifacts=[{'path':p,'sha256':hashlib.sha256((ROOT/p).read_bytes()).hexdigest(),
        'bytes':(ROOT/p).stat().st_size,'origin':'candidate-working-tree-source; native publication pending'}
        for p in sorted(candidate_paths)]
    summary['lazyOtherFrozenInputs']=len(set(lazy).difference(relevant))
    summary['candidateSourceArtifacts']=len(candidate_artifacts)
    dump(out/'summary.json',summary)
    dump(out/'review-manifest.json',{'summary':summary,'symbols':exact,'consumers':consumers,
        'candidateSourceArtifacts':candidate_artifacts,
        'fullFrameContracts':'player-and-upper-contracts.json (reproduce with inventory-assets.py --output <dir>)'})
    dump(out/'coverage.json',{'relevantFrozenReads':sorted(relevant),'frozenLazyReads':sorted(set(lazy)),
        'unrelatedOrUninspectedMissingXml':[p for p in coverage['missing'] if p not in relevant],'decodeErrors':coverage['decodeErrors']})
    print(json.dumps(summary,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
