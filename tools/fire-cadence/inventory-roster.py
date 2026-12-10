#!/usr/bin/env python3
"""Join pet/partner roster and mapped actor identities to conservative XFL reference closure.
Static symbol references prove possible containment, not played frames or dynamic spawn reachability.
"""
from __future__ import annotations
import argparse, csv, hashlib, json, xml.etree.ElementTree as ET
from collections import defaultdict, Counter
from pathlib import Path

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--repo',type=Path,default=Path(__file__).resolve().parents[2])
    ap.add_argument('--output',type=Path,required=True)
    a=ap.parse_args();repo=a.repo.resolve();out=a.output.resolve()
    xfl=json.loads((out/'xfl-scripts.json').read_text(encoding='utf-8'))
    by_symbol=defaultdict(list);by_export=defaultdict(list)
    for row in xfl['files']:
        if '/LIBRARY/' not in row['path']:continue
        project=row['path'].split('/LIBRARY/')[0]
        row['project']=project
        by_symbol[(project,row['symbol'])].append(row)
        if row['linkageIdentifier']:by_export[(project,row['linkageIdentifier'])].append(row)
    asset_path=repo/'data/items/asset_source_map.xml';pet_path=repo/'data/merc/pets.xml'
    assets={n.attrib['id']:dict(n.attrib) for n in ET.parse(asset_path).getroot().findall('asset')}
    roster=[]
    for pet in ET.parse(pet_path).getroot().findall('Pet'):
        roster.append({'kind':'pet_roster','id':pet.findtext('id'),'name':pet.findtext('Name'),
            'role':pet.findtext('RosterType'),'identifier':pet.findtext('Identifier')})
    pet_ids={r['identifier'] for r in roster}
    for identifier in sorted(assets):
        if identifier.startswith(('敌人-','主角')) and identifier not in pet_ids:
            roster.append({'kind':'mapped_actor','id':None,'name':identifier,'role':None,'identifier':identifier})
    rows=[]
    for actor in roster:
        entry=assets.get(actor['identifier']);result={**actor,'asset':entry}
        rows.append(result)
        if not entry:
            result.update(status='asset_map_missing',roots=[],reachableRelevantScripts=[],missingReferences=[]);continue
        project=entry['swf'][:-4];symbol=entry.get('symbolName',actor['identifier'])
        roots=by_symbol.get((project,symbol),[]) or by_export.get((project,actor['identifier']),[])
        result['roots']=[r['path'] for r in roots]
        if not roots:
            result.update(status='xfl_root_unresolved',reachableRelevantScripts=[],missingReferences=[]);continue
        todo=list(roots);seen=set();missing=set();hits=[];ambiguities=set();counts=Counter()
        while todo:
            row=todo.pop()
            if row['path'] in seen:continue
            seen.add(row['path'])
            for block in row['scripts']:
                features=list(block.get('features',[]))
                if features:
                    hits.append({'path':row['path'],'line':block['line'],'sha256':block['sha256'],'features':features})
                    counts.update(features)
            for reference in row['directReferences']:
                candidates=by_symbol.get((project,reference),[])
                if not candidates:missing.add(reference)
                if len(candidates)>1:ambiguities.add(reference)
                todo.extend(candidates)
        result.update(status='static_source_closure',reachableSymbolCount=len(seen),features=dict(counts),
            reachableRelevantScripts=sorted(hits,key=lambda r:(r['path'],r['line'])),
            missingReferences=sorted(missing),ambiguousReferences=sorted(ambiguities))
    summary={'schema':'cfn-fire-cadence-roster-source.v1','baseline':xfl['summary']['baseline'],
        'rosterRows':len(rows),'petsAndPartners':sum(r['kind']=='pet_roster' for r in rows),
        'mappedActors':sum(r['kind']=='mapped_actor' for r in rows),'status':dict(Counter(r['status'] for r in rows)),
        'rowsWithSharedCoreReferences':sum(r.get('features',{}).get('shared_core_reference',0)>0 for r in rows),
        'rowsWithDirectPropertiesEmitters':sum(r.get('features',{}).get('direct_properties_emitter',0)>0 for r in rows),
        'sources':[{'path':str(p.relative_to(repo)),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in [asset_path,pet_path]],
        'limits':['Static DOM library reference closure contains all authored frames, not only frames played in combat.',
                  'Assets map gives a source association, not a promise that a runtime loads that SWF or uses that version.',
                  'Dynamic attachMovie, DogFormService variants, code-driven swaps and cross-SWF imports can add runtime edges.',
                  'Feature tags are lexical including comments; shared core references do not migrate authored outer timing gates.']}
    (out/'roster-producer-contracts.json').write_text(json.dumps({'summary':summary,'actors':rows},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    columns=['kind','id','name','role','identifier','assetSwf','status','rootPaths','reachableSymbolCount','features','missingReferenceCount','ambiguousReferenceCount']
    with (out/'roster-producer-contracts.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=columns);w.writeheader()
        for r in rows:
            w.writerow({**{k:r.get(k) for k in columns[:5]},'assetSwf':(r.get('asset') or {}).get('swf'),
                'status':r['status'],'rootPaths':'|'.join(r['roots']),'reachableSymbolCount':r.get('reachableSymbolCount'),
                'features':json.dumps(r.get('features',{}),ensure_ascii=False,sort_keys=True),
                'missingReferenceCount':len(r['missingReferences']),'ambiguousReferenceCount':len(r.get('ambiguousReferences',[]))})
    (out/'roster-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(summary,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
