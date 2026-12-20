#!/usr/bin/env python3
"""Export small review tables; preserve full raw JSONL in the evidence bundle."""
import argparse
import csv
import json
from pathlib import Path

def write_csv(path,rows):
    if not rows:return
    keys=list(dict.fromkeys(k for row in rows for k in row))
    with path.open('w',encoding='utf-8',newline='') as stream:
        writer=csv.DictWriter(stream,fieldnames=keys,lineterminator='\n')
        writer.writeheader();writer.writerows(rows)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--results',type=Path,required=True)
    p.add_argument('--out',type=Path,required=True)
    a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    def read(name):return json.loads((a.results/name).read_text(encoding='utf-8'))
    for name in ['summary.json','inputs.json','recipes.json','tolerances.json','horizontal-comparator.json']:
        (a.out/name).write_text(json.dumps(read(name),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    rows=[]
    for field,buckets in read('stratified.json').items():
        for value,models in buckets.items():
            for model,result in models.items():rows.append(dict(field=field,value=value,model=model,**result))
    write_csv(a.out/'stratified.csv',rows)
    for filename,prefix in [('source-performance.json','source-cost'),('performance.json','candidate-cost')]:
        rows=[]
        for r in read(filename):
            item={k:v for k,v in r.items() if isinstance(v,(str,int,float,bool)) or v is None}
            for k,v in r['counters'].items():
                if isinstance(v,(str,int,float,bool)) or v is None:item['counter_'+k]=v
            n=r['prior_same_version_noise']
            item['prior_noise_median_ms']=n.get('median_ms')
            item['prior_noise_mad_ms']=n.get('mad_ms',n.get('median_absolute_deviation_ms'))
            rows.append(item)
        write_csv(a.out/(prefix+'.csv'),rows)
    source=read('baseline/baseline-e1-e2-summary.json')
    rows=[]
    for r in source['E1_fixed']:
        s=r['input'];x=r['legacy']['targets']['target']
        rows.append(dict(D=s['D'],distance=s['target']['x'],target_z=s['target']['z'],
                         xy_ticks=json.dumps(x['xy_ticks']),z_ticks=json.dumps(x['z_ticks']),
                         contact_ticks=json.dumps(x['contact_ticks'])))
    write_csv(a.out/'E1-fixed.csv',rows)
    life=read('lifecycle/lifecycle-results.json')
    brief={'E1_paired_summary':source['E1_paired_summary'],'E2':source['E2'],
        'E3':[dict(case=r['case'],target_present=r['target_present'],post_move_empty=r['post_move_empty'],
                   retire_frame=r['retire_frame'],born=r['born']) for r in life['e3']],
        'E4_checks':life['checks'],'C10':life['c10_classification'],
        'native':'NOT_RUN','unobserved':life['uncovered']}
    (a.out/'E1-E4-summary.json').write_text(json.dumps(brief,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('Compact tables written to',a.out)

if __name__=='__main__':main()
