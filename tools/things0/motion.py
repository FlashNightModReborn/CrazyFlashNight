"""Run the same exported player before/after the gait change. No game saves or local SWF overrides."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
from .player import run

CASES = (
    "空手|男|通用|idle", "空手|女|通用|walk", "空手|男|通用|run",
    "兵器|男|直剑|idle", "兵器|女|短兵|walk", "兵器|男|双刀|run",
    "兵器|女|疾影|idle", "兵器|男|长柄|walk", "兵器|女|长枪|run",
    "手雷|男|通用|idle", "手雷|女|通用|run",
    "空手|男|通用|hit0", "长枪|男|通用|guns", "空手|女|通用|hit1",
)
FIELDS = ('actorFrame','poseFrame','depth','identity','tx','ty','a','d','pixels','argbHash',
          'calls','steps','flightChecks','rigid','control','depthZeroMan','first')


def exercise(stage, movie, outfile, scenario):
    report = run(stage, movie, outfile, 'motion', cases=scenario)
    frames = report['details'].split(';')
    if 'missing' in frames:
        raise ValueError('Missing man at step '+str(frames.index('missing')))
    rows = [dict(zip(FIELDS,map(int,line.split(',')),strict=True)) for line in frames]
    if len(rows)<22 or int(report['wrongOwner']) or not any(s['pixels'] for s in rows):
        raise ValueError('Controller or display-list error in '+str(outfile))
    if scenario.endswith(('hit0','hit1')):
        branch = 2 if scenario.endswith('hit0') else 12
        observed = [int(v) for v in report['randomEntries'].split(',')]
        if len(observed)!=2 or not set(observed)<={2,12}:
            raise ValueError('Missing random dodge/hit entry '+str(observed))
        for where in (62,72):
            if [r['poseFrame'] for r in rows if r['actorFrame']==where] != list(range(branch,branch+3)):
                raise ValueError('Missing forced branch at '+str(where))
    return rows,int(report['loaded']),int(report['toggles'])


def compare(before, after, movie, out, scenarios):
    summary = []
    for scenario in scenarios:
        case = CASES.index(scenario)
        old,a,x = exercise(before,movie,out/f'{case:02d}-before.json',scenario)
        new,b,y = exercise(after,movie,out/f'{case:02d}-after.json',scenario)
        if len(old)!=len(new):
            raise ValueError('Row drift '+scenario)
        gait = not scenario.endswith(('hit0','hit1','guns'))
        diff = {}
        for i,(was,now) in enumerate(zip(old,new)):
            for key in FIELDS:
                if key in ('identity','first'):
                    continue
                if was[key]!=now[key]:
                    diff.setdefault(key,[]).append([i,was[key],now[key]])
            for s in (was,now):
                if s['calls']>1 or s['depthZeroMan'] or s['depth']>=0:
                    raise ValueError(f'Duplicate input or unexpected man at {scenario} {i}: {s}')
                if s['rigid'] != int(not 80<=s['actorFrame']<=88):
                    raise ValueError(f'Knockdown controller at {scenario} {i}: {s}')
        if gait and (b!=1 or a<=b or max(s['calls'] for s in new)!=1):
            diff['lifecycle']=[a,b]
        if scenario.startswith('手雷|') and y!=1:
            diff['toggles']=[x,y]
        item = dict(scenario=scenario,frames=len(old),manInstances=[a,b],grenadeToggles=[x,y],
                    calls=[sum(r['calls'] for r in rows) for rows in (old,new)],differences=diff)
        print(scenario,'man',a,b,'toggles',x,y,'differences',
              {k:(len(v),v[:2]) for k,v in diff.items()},flush=True)
        summary.append(item)
        (out/'summary.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
    if any(d['differences'] for d in summary):
        raise ValueError('Check the per-frame motion comparison')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('before','after','movie','out'):
        parser.add_argument('--'+name,type=Path,required=True)
    parser.add_argument('--cases',type=int,nargs='+',choices=range(len(CASES)))
    args = parser.parse_args()
    compare(args.before.resolve(),args.after.resolve(),args.movie.resolve(),args.out,
            [CASES[n] for n in args.cases] if args.cases else CASES)
