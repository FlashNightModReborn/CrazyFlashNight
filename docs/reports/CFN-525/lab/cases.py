"""Deterministic controlled corpus. Published E cases are NEVER blind holdout."""
from copy import deepcopy
import itertools, random

CAL_SEED=525202612
HOLDOUT_SEED=525202613

def target(name,x,z,shape,**kw):
    l,r,t,b=shape
    return dict(id=name,x=x,y=z,z=z,box=dict(left=x+l,right=x+r,top=z+t,bottom=z+b),**kw)

def base(name,t,**kw):
    s=dict(id=name,target=t,muzzle=[0,200,275],mode='auto',weapon='pierce',D=9,
           speed=50,count=5,zRange=25,range=900,noJitter=True,spread=0,seed=1,
           ymin=0,ymax=800,split='public',shape='controlled',intent='target',maxFrames=32)
    s.update(kw)
    return s

def generate():
    out=[]
    for split,seed,shapes,distances,gaps in [
        ('calibration',CAL_SEED,{'human':(-28,28,-150,0),'offset':(-22,10,-135,-105),
          'narrow':(-6,6,-87,-63),'sandbag':(0,55.94,-158.8,1.01)},[90,250,450,750],[-6,75]),
        ('holdout',HOLDOUT_SEED,{'low-wide':(-73,45,-47,-3),'tall-offset':(18,37,-179,-27),
          'small-offset':(-39,-23,-96,-79)},[43,317,683],[-3,51])]:
        rng=random.Random(seed)
        profiles=[('m134',4),('m134',5),('pierce',9),('normal',1)]
        spreads=[0,7] if split=='calibration' else [7]
        for n,((shape,rect),dist,dz,side,gap,(weapon,D),spread) in enumerate(itertools.product(shapes.items(),distances,[-160,0,160],[-1,1],gaps,profiles,spreads)):
            z=200+gap;t=target('primary',side*dist,z+dz,rect)
            # Mirror physical local shape; no candidate is allowed to repair it per target.
            if side<0:
                t=target('primary',side*dist,z+dz,(-rect[1],-rect[0],rect[2],rect[3]))
            s=base(f'{split}-{n:04}',t,muzzle=[0,200,z],weapon=weapon,D=D,spread=spread,
                   noJitter=spread==0,seed=rng.randrange(1,2**31),split=split,shape=shape,facing=side,
                   strata=dict(distance=dist,dz=dz,side=side,gap=gap,weapon=weapon,D=D,spread=spread))
            out.append(s)
    sand=target('sandbag',90,420,(0,55.94,-158.8,1.01))
    for gap in [-10,-6,-3,0,25]:
        for mode in ['auto','manual']:
            out.append(base(f'E1-{gap}-{mode}',deepcopy(sand),muzzle=[0,200,200+gap],mode=mode,
               pointer=dict(x=90,y=345,valid=True),trace=True,group='E1'))
    for label,wall in [('front',dict(left=30,right=55,zmin=0,zmax=800)),
                       ('behind',dict(left=160,right=185,zmin=0,zmax=800)),
                       ('at-muzzle',dict(left=-1,right=8,zmin=190,zmax=202))]:
        out.append(base('E1-wall-'+label,deepcopy(sand),muzzle=[0,200,194],walls=[wall],trace=True,group='E1'))
    hammer=target('hammer',250,180,(-26.45,26.48,-126.5,10.56))
    for ymin in [0,115]:
        seq=list(range(250,196,-1))+list(range(198,251))
        for i,x in enumerate(seq):
            out.append(base(f'E2-{ymin}-{i:03}',deepcopy(hammer),muzzle=[0,200,350],mode='manual',
                pointer=dict(x=x,y=105,valid=True),ymin=ymin,group='E2',sequence=f'drag-{ymin}',sequenceIndex=i,
                intent='ambiguous-edge' if x<223.55 else 'target',trace=x in [208,207],shape='hammer'))
        for intention in ['intentional-ground','edge-target']:
            out.append(base(f'E2-identical-input-{ymin}-{intention}',deepcopy(hammer),muzzle=[0,200,350],mode='manual',
               pointer=dict(x=208,y=105,valid=True),ymin=ymin,intent=intention,trace=True,group='E2'))
    for rect,name in [((-22,10,-135,-105),'offset'),((-6,6,-87,-63),'narrow'),((-28,28,-150,0),'human')]:
        for x,dz,D in itertools.product([-325,-275,-250,-225,225,250,275,325],[-160,0,160],[4,5,9]):
            out.append(base(f'E3-{name}-{x}-{dz}-{D}',target('primary',x,275+dz,rect),D=D,group='E3',shape=name))
    for x,z,weapon in itertools.product([-300,300],[158,200,242],['m134','pierce','normal']):
        out.append(base(f'E4-accepted-{x}-{z}-{weapon}',target('primary',x,z,(-28,28,-150,0)),
          muzzle=[0,125,200],weapon=weapon,D=5 if weapon=='m134' else 9,group='E4',reference489=True))
    for label,x,z,sy in [('same-point',0,275,200),('vertical',0,400,200),('behind',-30,275,200),
                        ('shallow-crossZ',300,435,360),('beyond-range',1100,275,200),('near',15,275,200)]:
        s=base('E4-'+label,target('primary',x,z,(-6,6,-87,-63)),group='E4',trace=True)
        if label=='same-point':s['target']['centerHeight']=75
        if label=='shallow-crossZ':s['target']['y']=275;s['target']['box']=dict(left=294,right=306,top=188,bottom=212)
        out.append(s)
    # Source planLongAim moves the muzzle: these are not fixed-muzzle substitutes.
    basis=dict(span=50,pivotX=0,pivotY=-70,boreOffset=8,bindBoreAngle=0,lengthAlong=58,pistol=False)
    for x,y,side in itertools.product([5,25,90,300],[-170,-75,45],[-1,1]):
        s=base(f'E4-pose-{x}-{y}-{side}',target('primary',side*x,275,(-22,22,y-15,y+15)),
            mode='manual',pointer=dict(x=side*x,y=275+y,valid=True),actorX=0,actorY=275,
            facing=side,pose=dict(basis=basis),group='E4-pose',trace=True)
        out.append(s)
    # Controlled lifecycle snapshots; real transition ownership is independently source-tested.
    for label in ['dead','invalid-identity','stale-box','floating','prone','wrong-height','missing-box']:
        t=target('primary',300,275,(-22,22,-135,-105))
        if label=='dead':t['alive']=False
        if label=='invalid-identity':t['invalidIdentity']=True
        if label=='stale-box':t['cachedBox']=dict(left=10,right=40,top=190,bottom=220)
        if label=='floating':t['air']=40;t['y']-=40;t['box']['top']-=40;t['box']['bottom']-=40
        if label=='prone':t['prone']=True;t['box']=dict(left=270,right=330,top=250,bottom=275)
        if label=='wrong-height':t['height']=350;t['centerHeight']=120
        if label=='missing-box':t['box']=dict(left=280,right=320,top=140,bottom=170);t['cachedBox']=dict(left=0,right=0,top=0,bottom=0)
        out.append(base('E5-'+label,t,group='E5',trace=True))
    for label,overrides in [('lost-pointer',dict(pointer=dict(x=300,y=200,valid=False))),
                            ('keyboard',dict(keyboardPriority=True))]:
        s=base('E5-'+label,deepcopy(hammer),mode='manual',pointer=dict(x=250,y=105,valid=True),group='E5',trace=True)
        s.update(overrides);out.append(s)
    # Added after adapter review: verification cases, never relabelled as blind holdout.
    no_box=deepcopy(hammer);del no_box['box']
    out.append(base('V-missing-geometry',no_box,mode='manual',muzzle=[0,200,350],
        pointer=dict(x=250,y=105,valid=True),split='verification',group='E5',trace=True))
    rear=deepcopy(hammer)
    foreground=target('foreground',250,300,(-10,10,-210,-180))
    out.append(base('V-overlap-intended-rear',rear,targets=[rear,foreground],mode='manual',muzzle=[0,200,350],
        pointer=dict(x=250,y=105,valid=True),split='verification',group='E2-neighbor',intent='rear-target',trace=True))
    for i,x in enumerate([235,245,250,255,265,255,250,245,235]):
        moving=target('moving-other',x,300,(-10,10,-210,-180))
        out.append(base(f'V-crossing-{i}',deepcopy(hammer),targets=[deepcopy(hammer),moving],mode='manual',
            muzzle=[0,200,350],pointer=dict(x=250,y=105,valid=True),split='verification',group='E5-crossing',
            sequence='crossing',sequenceIndex=i,intent='ambiguous-overlap',trace=True))
    for scale in [.35,2.2]:
        rect=(-22*scale,10*scale,-135*scale,-105*scale)
        out.append(base(f'V-scale-{scale}',target('primary',300,275,rect),split='verification',group='E5',trace=True))
    return out
