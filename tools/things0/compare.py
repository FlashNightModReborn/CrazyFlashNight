"""Sample the same frames in an original and a split installation using native FP20."""
from pathlib import Path
import argparse
import json
from .player import run
from .layout import BASE
from tools.skill_catalog.swf import read_swf

PREFIXES=('兵器攻击容器-','空手攻击容器-','手枪搓招容器-','技能容器-','战技容器-')


VISUALS = ('图标-猩红天秤', '特效-猩红天秤余波')


def cases_for(before, pilot, every_frame=False):
    cases=[]
    for name,clip in read_swf(before/(BASE+'.swf')).items():
        if not (name.startswith(PREFIXES) or name in VISUALS) or (pilot and name not in ('手枪搓招容器-后射','手枪搓招容器-后射2')):
            continue
        count=clip['frames']
        frames=range(1,count+1) if pilot or every_frame else sorted({1,max(1,count//2),max(1,count-1)})
        cases.extend((name,i,count) for i in frames)
    if len({n for n,_,_ in cases}) != (2 if pilot else 196):
        raise ValueError('Unexpected reference inventory for initial migration')
    return cases


def compare(before, after, movie, out, pilot, every_frame=False):
    cases=cases_for(before,pilot,every_frame)
    print('Native draw cases',len(cases),flush=True)
    results=[]
    for label,root in [('old',before),('new',after)]:
        samples=[]
        # Stay below the projector transport cap. Recreate a pristine world per batch.
        for offset in range(0,len(cases),700):
            batch=cases[offset:offset+700]
            encoded=';'.join(name+'|'+str(i) for name,i,_ in batch)
            receipt=label+(f'-{offset:05d}' if every_frame else '')+'.json'
            msg=run(root,movie,out/receipt,'render',cases=encoded)
            rows=msg['details'].split(';')
            if len(rows)!=len(batch):
                raise ValueError('Lost native samples')
            for pair,sample in zip(batch,rows):
                if sample=='missing' or sample.split(',')[:2]!=[str(pair[2]),str(pair[1])]:
                    raise ValueError(f'Unexpected frame or missing export: {pair} => {sample}')
            samples.extend(rows)
            print(label,len(samples),'/',len(cases),flush=True)
        results.append(samples)
    changed=[(n,f,old,new) for (n,f,_),old,new in zip(cases,*results) if old!=new]
    summary=dict(total=len(cases),entries=len({n for n,_,_ in cases}),
                 nonempty=sum(int(x.split(',')[2])>0 for x in results[0]),differences=changed)
    (out/'frames.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
    print('Frame checks',len(cases),'visible',summary['nonempty'],'different',len(changed),changed[:4])
    if changed or summary['nonempty']==0:
        raise ValueError('Visual sample differences require inspection')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for a in ('before','after','movie','out'):
        p.add_argument('--'+a,required=True,type=Path)
    p.add_argument('--pilot',action='store_true')
    p.add_argument('--every-frame',action='store_true')
    a=p.parse_args()
    compare(a.before.resolve(),a.after.resolve(),a.movie.resolve(),a.out,a.pilot,a.every_frame)
