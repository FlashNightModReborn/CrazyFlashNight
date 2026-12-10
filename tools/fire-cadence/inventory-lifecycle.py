#!/usr/bin/env python3
"""Bind reviewed equipment lifecycle contracts to current item XML and AS2 source hashes."""
from __future__ import annotations
import argparse, hashlib, json, subprocess, xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--repo',type=Path,default=Path(__file__).resolve().parents[2])
    ap.add_argument('--output',type=Path,required=True)
    a=ap.parse_args();repo=a.repo.resolve();out=a.output.resolve();out.mkdir(parents=True,exist_ok=True)
    registry=json.loads((Path(__file__).with_name('inventory-lifecycle-review.json')).read_text())
    reviews=registry['reviews']; rows=[];parse_errors=[];names=set()
    for p in sorted((repo/'data/items').glob('*.xml')):
        try:tree=ET.parse(p)
        except ET.ParseError as error:parse_errors.append({'path':str(p.relative_to(repo)),'error':str(error)});continue
        for item in tree.getroot().findall('item'):
            if item.findtext('use') not in ('长枪','手枪','手枪2') or item.find('lifecycle') is None:continue
            name=item.findtext('name');names.add(name)
            review=reviews.get(name,{'normalCadence':'unresolved','pelletBudget':'unresolved','status':'unreviewed_new_source','note':'新增或更名生命周期需源码审阅','sourceFiles':[]})
            routines=sorted({x.text.strip() for x in item.find('lifecycle').iter() if x.tag in ('initRoutines','cycleRoutines','disposeRoutines') and x.text})
            rows.append({'name':name,'dataSource':str(p.relative_to(repo)),'dataSha256':hashlib.sha256(p.read_bytes()).hexdigest(),
                'routines':routines,**review,'sourceEvidence':[{'path':f,'sha256':hashlib.sha256((repo/f).read_bytes()).hexdigest()} for f in review['sourceFiles']]})
    summary={'schema':'cfn-fire-cadence-lifecycle-inventory.v1','baseline':subprocess.check_output(['git','rev-parse','HEAD'],cwd=repo,text=True).strip(),
        'reviewedBaseline':registry['reviewedBaseline'],'meaning':registry['meaning'],'count':len(rows),'statusCounts':dict(Counter(r['status'] for r in rows)),
        'unmatchedReviews':sorted(set(reviews)-names),'parseErrors':parse_errors}
    (out/'lifecycle-contracts.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n')
    (out/'lifecycle-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(summary,ensure_ascii=False,indent=2))
    if parse_errors or summary['unmatchedReviews'] or summary['statusCounts'].get('unreviewed_new_source'):raise SystemExit(1)
if __name__=='__main__':main()
