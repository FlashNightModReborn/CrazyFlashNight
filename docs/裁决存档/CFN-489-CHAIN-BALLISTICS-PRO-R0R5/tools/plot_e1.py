#!/usr/bin/env python3
"""Optional export plot. Requires matplotlib; core experiments use only stdlib."""
import argparse
import json
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--results',required=True,type=Path);p.add_argument('--out',required=True,type=Path)
    a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    data=json.loads((a.results/'baseline/baseline-e1-e2-summary.json').read_text(encoding='utf-8'))
    fig,axes=plt.subplots(3,1,figsize=(10.4,6.4),sharex=True,layout='constrained')
    colors=['#236A9A','#35935A','#D76B27']
    for ax,D in zip(axes,[4,5,9]):
        r=next(x for x in data['E1_fixed'] if x['input']['D']==D and x['input']['target']['x']==300 and x['input']['target']['z']==242)
        s=r['legacy']['targets']['target']
        for y,key,color in zip([2,1,0],['xy_ticks','z_ticks','contact_ticks'],colors):
            for tick in s[key]:
                if tick<=20:ax.broken_barh([(tick-.35,.7)],(y-.23,.46),facecolors=color)
        ax.set(yticks=[0,1,2],yticklabels=['Both pass','Z gate','XY overlap'],ylim=(-.5,2.5),xlim=(.5,20.5))
        ax.set_title('D = '+str(D)+'     contact updates: '+(', '.join(map(str,s['contact_ticks'])) or 'NONE'),loc='left',fontsize=11,weight='bold')
        ax.grid(axis='x',alpha=.15);ax.set_axisbelow(True)
        for spine in ax.spines.values():spine.set_visible(False)
    axes[-1].set_xticks(range(1,21));axes[-1].set_xlabel('Group update (first update = 1)')
    axes[2].annotate('XY at 10; Z starts at 12',xy=(10,2),xytext=(12,2.35),fontsize=9,
                     arrowprops={'arrowstyle':'->','color':'#666'})
    fig.suptitle('E1: center geometry and parent depth refer to different sections',fontsize=13,weight='bold')
    fig.supxlabel('X = 300, target Z = 242, 5 units, speed = 50; source-transcribed offline result. Native: NOT_RUN.',fontsize=9)
    fig.savefig(a.out/'E1-gates.png',dpi=180)
    fig.savefig(a.out/'E1-gates.svg')
    svg=a.out/'E1-gates.svg'
    svg.write_text('\n'.join(line.rstrip() for line in svg.read_text(encoding='utf-8').splitlines())+'\n',encoding='utf-8')
    plt.close(fig)

if __name__=='__main__':main()
