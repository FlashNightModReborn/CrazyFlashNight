"""Inspect a single ABBA trial. Source serials track textures, not scanned-out pixels."""
import csv
import math
import sys
from collections import defaultdict

def percentile(values, rank=0.95):
    items = sorted(x for x in values if x >= 0)
    return round(items[math.ceil(len(items) * rank) - 1], 3) if items else None

def summarize(lines):
    trials = {}
    paints = defaultdict(list)
    samples = defaultdict(list)
    for row in csv.reader(lines):
        if not row or row[0].startswith('PASS '):
            continue
        index = int(row[1])
        if row[0] == 'run':
            assert index not in trials
            trials[index] = list(map(float, row[2:]))
        elif row[0] == 'paint':
            assert int(row[2]) == len(paints[index]) + 31
            paints[index].append(float(row[3]))
        elif row[0] == 'present':
            assert int(row[2]) == len(samples[index]) + 1 and len(row) == 16
            samples[index].append(list(map(float, row[2:])))
        else:
            raise ValueError(row[:1])
    assert list(trials) == [1, 2, 3, 4]
    for trial, (mode, start, end, count, marker) in trials.items():
        assert mode == (1 if trial in (1, 4) else 2)
        assert end > start and len(paints[trial]) == count
        assert count + 25 <= marker <= count + 30
        entries = [s for s in samples[trial] if start <= s[8] < end]
        fresh = [s for s in entries if int(s[7]) & 1]
        assert len(fresh) >= 2
        dt = [b[8]-a[8] for a, b in zip(fresh, fresh[1:])]
        assert all(abs(t-b[9]) < 0.001 for t, b in zip(dt, fresh[1:]))
        age = [s[11] for s in fresh]
        take = [s[10] for s in fresh]
        assert all(t >= 0 for t in take)
        first = samples[trial][int(entries[0][0])-2] if entries[0][0] > 1 else [0]*14
        def delta(i):
            return int(entries[-1][i]-first[i])
        offsets = [v-start-i*1000/30 for i,v in enumerate(paints[trial])]
        print(trial, 'baseline' if mode==1 else 'arrival',
              'paintLateP95', percentile(offsets), 'paintLateMax', round(max(offsets),3),
              'freshHz', round(1000*len(fresh)/(end-start),2),
              'fresh', len(fresh), 'repeat', len(entries)-len(fresh),
              'drained', delta(3), 'idle', delta(4), 'held', delta(5), 'early', delta(6),
              'intervalP95', percentile(dt), 'intervalP99', percentile(dt,0.99),
              'max', round(max(dt),3), 'long100', sum(v>=100 for v in dt),
              'long250', sum(v>=250 for v in dt), 'takeP95', percentile(take),
              'ageP95', percentile(age), 'invalidAge',sum(v<0 for v in age))
        if mode==1:
            assert delta(6)==0

if __name__=='__main__':
    with open(sys.argv[1], encoding='utf-8-sig', newline='') as stream:
        summarize(stream)
