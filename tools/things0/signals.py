"""Native FP20 regressions for the published player. No Launcher or save state."""
import argparse
from collections import defaultdict
import json
from pathlib import Path

from .audio import plan
from .player import run


CASES = (
    '空手|男|通用|walks|11', '空手|女|通用|walks|11',
    '手雷|男|通用|walks|300', '手雷|女|通用|walks|300',
    '兵器|男|直剑|walks|419', '兵器|男|短兵|walks|419',
    '兵器|女|双刀|walks|419', '兵器|女|疾影|walks|419',
    '兵器|男|长柄|walks|419', '兵器|男|长枪|walks|419',
    '兵器|男|长柄|pulse', '兵器|男|长枪|pulse',
    '兵器|男|长柄|edges|583', '手雷|男|通用|edges|113', '兵器|男|疾影|edges|461',
    '空手|男|通用|mid|11|21', '兵器|男|长柄|mid|419|429', '手雷|男|通用|mid|301|311'
)
FIELDS = ('command','age','actor','frame','pose','start','identity','calls','success',
          'body','skin','sync','ready','bound')
TOTALS = ('calls','body','sync','ready')


def check_wardrobe(case, message):
    family, _, kind, action, *numbers = case.split('|')
    samples = defaultdict(list)
    for text in message['details'].split(';'):
        row = dict(zip(FIELDS, map(int,text.split(',')), strict=True))
        block = samples[row['command']]
        if row['age'] != len(block) or row['pose'] != row['frame'] - row['start'] + 1:
            raise ValueError('Unexpected placement sample '+text)
        block.append(row)
    count = sum(map(len,samples.values()))
    def totals(command):
        return tuple(sum(row[k] for row in samples[command]) for k in TOTALS)

    def bound(steps):
        for i in steps:
            if not samples[i] or any(not (r['identity'] and r['bound']) for r in samples[i]):
                raise ValueError(f'{case} command {i} lost the active body')

    def expect(i, expected):
        if totals(i) != expected:
            raise ValueError(f'{case} command {i} expected {expected}, got {totals(i)}')
        if sum(x['skin'] for x in samples[i]) != expected[1]:
            raise ValueError('Missing real chest attachment')

    entry = dict(case=case, samples=count)
    if action == 'walks':
        direct = (1,8,10,12,14)  # container / jump / hit / knockdown / container
        bound((*direct,2,5,18))
        for i in direct:
            expected = (16,1,1,1)
            if kind in ('长柄','长枪'):
                expected = (29,2,2,2) if i in (10,14) else (44,3,3,2)
            expect(i, expected)
        # Switching within man must not deliver the outgoing pose's onLoad.
        expect(2,(29,2,2,2) if kind in ('长柄','长枪') else (16,1,1,1))
        expect(5,(16,1,1,1))
        entry['direct'] = {k:sum(sum(r[k] for r in samples[i]) for i in direct) for k in TOTALS}
        size = 69
    elif action == 'pulse':
        bound(range(1,25))
        for i in range(2,25,3):
            expect(i,(29,2,2,2))
            expect(i+1,(16,1,1,1))
        size = 87
    elif action == 'mid':
        bound(range(1,7))
        if len({r['identity'] for i in range(1,7) for r in samples[i]}) != 1:
            raise ValueError('Numeric jump recreated man')
        for i,n,first in zip((2,4),map(int,numbers),(24,90) if family=='兵器' else (2,2),strict=True):
            if samples[i][0]['actor']!=n or [r['pose'] for r in samples[i]+samples[i+1]] != list(range(first,first+7)):
                raise ValueError('Numeric jump or same-pose continuation changed: '+case)
        size = 24
    elif action == 'edges':
        expected = {'通用':(52,1,52),'长柄':(503,464,503),'疾影':(374,355,374)}[kind]
        for i,target in zip((2,5,8),expected):
            block = samples[i]
            if len(block)!=8 or block[1]['pose'] != target:
                raise ValueError('Incorrect stance loop: '+case)
            # Hand grenade explicitly forced to fighting stance rebinds its
            # body one tick later on F1 in the original monolith as well.
            if family=='手雷' and i==5:
                if any(not r['bound'] for j,r in enumerate(block) if j!=1):
                    raise ValueError('Grenade body not restored at F2')
                entry['legacyF1Unbound'] = not block[1]['bound']
            else:
                bound([i])
        size = 39 if family=='手雷' else 63
    else:
        raise ValueError(case)
    if count != size or int(message['passed']) != size:
        raise ValueError('Truncated wardrobe sample: '+case)
    return entry


def check_audio(message):
    """Require frame-accurate requests and bridge delivery, including silence."""
    policy = plan()
    lookup = defaultdict(list)
    for row in policy['events']:
        if 'sfx' in row:
            lookup[row['symbol'].split('/')[-1]].append(f"{row['frame']}:{row['sfx']}")
    bolt = lookup['战技容器-一文字落雷']
    blade = lookup['战技容器-刀剑乱舞']
    impact = lookup['被击飞击倒']
    if list(map(len,(bolt,blade,impact))) != [1,11,1]:
        raise ValueError('Review the externalization cohort')
    empty = []
    jobs = []
    def add(name, calls=empty, muted=False):
        jobs.append((name,calls,empty if muted else calls))
    add('init')
    add('bolt',bolt)
    add('pause')
    add('repeat',bolt)
    add('mute',bolt,True)
    for name in ('ghost','interrupted','hit'):
        add(name)
    add('impact',impact)
    add('pauseHit')
    add('repeatHit',impact)
    add('leave')
    add('blade',blade)
    add('bladePause')
    add('bladeMute',blade,True)
    add('detach',blade[:3])
    add('cut')
    add('bladeAgain',blade)
    add('bladeRoute',blade[:-1])
    fixed = {}
    for row in policy['repairs']:
        for frame in row['frames']:
            key = row['symbol'].split('/')[-1].split('-')[-1]
            fixed[key,frame] = [str(frame)+':'+row['sfx']]
    if len(fixed)!=24:
        raise ValueError('Review the repaired sounds')
    add('dash')
    for n in (119,123,127,131,135,139,143,154,157,160,163,166,169,172):
        add('dash'+str(n),fixed['空手跑攻',n])
    add('jump')
    for n in (83,102):
        add('jump'+str(n),fixed['兵器跳跃',n])
    add('leave')
    add('punch',fixed['破极拳1连招',2])
    for n in (4,12,52,73,80,87,118):
        add('kick' if n==4 else 'kick'+str(n),fixed['迅驰腿1连招',n])
    observed = message['details'].split(';')
    if len(observed)!=len(jobs) or int(message['passed'])!=len(jobs):
        raise ValueError('Missing sound probes')
    for (name,calls,delivered),row in zip(jobs,observed):
        actual,actor,frame,frames,requests,bridge = row.split(',')
        if (actual,requests,bridge) != (name,'/'.join(calls),'/'.join(delivered)):
            raise ValueError(f'Unexpected audio at {name}: {row}, expected {calls} → {delivered}')
        if name=='bladeRoute' and frames!='undefined':
            raise ValueError('Production route failed to retire blade')
    return dict(scenarios=len(jobs),externalCues=13,repairs=len(fixed),
                requests=sum(len(x[1]) for x in jobs),delivered=sum(len(x[2]) for x in jobs))



def check_cue_edges(message):
    """Require a real routed owner before the cut and a distinct depth-zero successor after it."""
    jobs = [
        ('seek25',0,0),('seek26',0,0),('remove26',0,0),('direct26',0,0),
        ('blade25',0,1),('blade26',0,1),('walk25',0,0),('walk26',1,0),
        ('live26',1,0),('coldBlade',0,0),('bladeLive',1,0),
    ]
    rows = message['details'].split(';')
    if int(message['passed']) != len(jobs) or len(rows) != len(jobs):
        raise ValueError('Missing routed interruption sample')
    for expected, row in zip(jobs,rows,strict=True):
        if row != ','.join(map(str,expected)):
            raise ValueError('Unexpected routed request before/after cut: '+row)
    return dict(scenarios=len(rows), requests=sum(a+b for _,a,b in jobs))


def check_reload(message):
    """Check original frame pins, restart delivery and exactly one commit per hand."""
    schedules = {
        '长枪': ([(51,2),(56,3),(64,4)], '74'),
        '手枪': ([(40,2),(56,5),(64,6)], '72'),
        '手枪2': ([(40,2),(56,5),(64,6)], '72'),
        '双枪': ([(65,6),(71,5),(90,2),(96,5)], '76/100'),
        '副手': ([(90,2),(96,5)], '100'),
    }
    palette = {r['frame']:r['sfx'] for r in plan()['events'] if r['symbol']=='CFN107/ReloadSounds'}
    palette[4] = '子弹上膛.wav'
    jobs = [(label, amount, 'play') for label in schedules for amount in (20,100,315)]
    jobs += [('手枪',100,'mute'), ('长枪',100,'partial'), ('长枪',100,'empty'), ('长枪',100,'latePause')]
    chunks = message['details'].split(';')
    if len(chunks)!=len(jobs) or int(message['passed'])!=len(jobs):
        raise ValueError('Missing reload scenario')
    calls = played = commits = 0
    for (label,amount,kind), row in zip(jobs,chunks,strict=True):
        cues, spent = schedules[label]
        last_slot = cues[-1][1]
        if kind in ('partial','latePause'):
            cues = cues[:-1]
        # First attempt is interrupted after one event. Restart on the same key.
        expected = [cues[0]] + cues
        burst = '/'.join(f'{1 if i==0 else 2}:{n}:{slot}:{palette[slot]}'
                         for i,(n,slot) in enumerate(expected))
        bridge = '' if kind=='mute' else '/'.join(palette[slot] for n,slot in expected)
        match = ','.join([label,str(amount),kind,burst,bridge,spent,str(last_slot if kind=='latePause' else cues[-1][1])])
        if row != match:
            raise ValueError('Unexpected reload cue, position or commitment: ' + row)
        calls += len(expected)
        played += 0 if kind=='mute' else len(expected)
        commits += len(spent.split('/'))
    return dict(scenarios=len(jobs),cancelAndRestart=len(jobs),requests=calls,
                delivered=played,commits=commits)


def test(stage,movie,out):
    summary = {'audio':check_audio(run(stage,movie,out/'audio.json','audio',cases='batch')),'wardrobe':[]}
    summary['cueEdges'] = check_cue_edges(run(stage,movie,out/'cueEdges.json','cueEdges',cases='batch'))
    summary['reload'] = check_reload(run(stage,movie,out/'reload.json','reload',cases='batch'))
    for index,case in enumerate(CASES):
        msg = run(stage,movie,out/f'wardrobe-{index:02d}.json','wardrobe',cases=case)
        summary['wardrobe'].append(check_wardrobe(case,msg))
    direct = [e['direct'] for e in summary['wardrobe'] if 'direct' in e]
    summary['direct'] = {k:sum(e[k] for e in direct) for k in TOTALS}
    if len(direct)!=10 or tuple(summary['direct'].values())!=(1020,66,66,60):
        raise ValueError('Changed attachment work at the 50 direct entries')
    (out/'summary.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
    print('Native sound checks',summary['audio'],'Reload',summary['reload'],'Direct entries',summary['direct'])


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage',type=Path,required=True)
    parser.add_argument('--movie',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    test(args.stage.resolve(),args.movie.resolve(),args.output.resolve())
