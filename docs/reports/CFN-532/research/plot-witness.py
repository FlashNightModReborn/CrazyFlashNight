#!/usr/bin/env python3
"""Optional offline illustration. Requires matplotlib; not part of core replay."""
import argparse
import json
import math
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle

p=argparse.ArgumentParser()
p.add_argument('--cases',required=True)
p.add_argument('--out',required=True)
a=p.parse_args()
cases=Path(a.cases); out=Path(a.out)
out.parent.mkdir(parents=True,exist_ok=True)
ids=['E2_persistent_L_half5_seed1','E1_cowboy_R_rifle_80_-70_low']
titles=['M134: facing left, muzzle beyond aim','Rifle: prepared aim and final aim differ']
fig,axes=plt.subplots(1,2,figsize=(12,5.7),layout='constrained')
for ax,key,title in zip(axes,ids,titles):
    s=json.loads((cases/(key+'.json')).read_text())
    q=s['pose']; m=q['origin']; g=q['bore']; aim=q['aim']; final=q.get('finalAim') or aim; box=q['box']
    ax.add_patch(Rectangle((box['left'],box['top']),box['right']-box['left'],box['bottom']-box['top'],
                          facecolor='#dce9dc',edgecolor='#43804a',alpha=.6,label='target area (XY)'))
    ax.axvline(0,color='#b0b4bb',lw=1,label='actor center X')
    ax.scatter([m['x']],[m['y']],s=55,c='#202936',zorder=6,label='physical muzzle')
    ax.scatter([aim['x']],[aim['y']],s=60,c='#d69400',marker='s',zorder=7,label='prepared aim')
    ax.scatter([final['x']],[final['y']],s=70,c='#b82935',marker='x',zorder=8,label='final aim')
    ax.annotate('',xy=(m['x']+70*g['x'],m['y']+70*g['y']),xytext=(m['x'],m['y']),
                arrowprops={'arrowstyle':'->','color':'#2564aa','lw':2.5})
    vx=q['props']['速度X'];vy=q['props']['速度Y'];vn=math.hypot(vx,vy)
    ax.annotate('',xy=(m['x']+70*vx/vn,m['y']+70*vy/vn),xytext=(m['x'],m['y']),
                arrowprops={'arrowstyle':'->','color':'#b82935','lw':2.5})
    ax.plot([],[],c='#2564aa',lw=2.5,label='real bore direction')
    ax.plot([],[],c='#b82935',lw=2.5,label='projected velocity')
    ax.update_datalim([(m['x']+70*g['x'],m['y']+70*g['y']),
                      (m['x']+70*vx/vn,m['y']+70*vy/vn)])
    ax.autoscale_view()
    margin=(aim['x']-m['x'])*g['x']+(aim['y']-m['y'])*g['y']
    ax.set_title(title+'\nprepared margin = '+format(margin,'.3f'),fontsize=11)
    ax.set_aspect('equal',adjustable='datalim');ax.invert_yaxis()
    ax.set_xlabel('world X (px)');ax.set_ylabel('screen Y (px; downward)')
    ax.grid(alpha=.2);ax.legend(loc='lower left',fontsize=7.5,framealpha=.9)
fig.suptitle('CFN-532 | Source-method geometry only',fontsize=15)
fig.supxlabel('Not an in-game screenshot. Z, wall sampling, settlement and animation are not depicted.',fontsize=9)
fig.savefig(out,dpi=160)
plt.close(fig)
print(out.name)
