"""Deterministic corpus. No production geometry functions are shared with the oracle."""
import copy
import math
import random

def births_for(n, duration, origin, velocity, spread=0.0, seed=1, jitter=0.0):
    # Two independent streams: changing targeting/settlement never changes this schedule.
    angles=random.Random(seed)
    offsets=random.Random(seed ^ 0x6A09E667)
    records=[]
    acc=0
    times=[0.0]
    for tick in range(1,duration+1):
        acc+=n-1
        born=acc//duration
        acc-=born*duration
        for slot in range(born):
            times.append(tick-1+(slot+1)/born)
    for i,t in enumerate(times[:n]):
        angle=math.radians(angles.uniform(-spread,spread))
        vx,vy,vz=velocity
        # Scatter rotates screen-plane velocity; depth velocity stays the locked shot plan.
        local=[vx*math.cos(angle)-vy*math.sin(angle),vx*math.sin(angle)+vy*math.cos(angle),vz]
        o=list(origin);o[0]+=offsets.uniform(-jitter,jitter) if i else 0
        records.append({'id':i,'time':t,'origin':o,'velocity':local})
    return records

def aimed_scene(case_id='base', distance=300, dz=42, width=56, duration=9,
                speed=50, direction=1, spread=0, seed=1, target_vy=0,
                target_vx=0, target_vz=0, n=5, phase=0):
    origin=[0.0,125.0,200.0]
    velocity=[direction*speed,speed*dz/distance,speed*dz/distance]
    tx=direction*distance;z=200+dz
    births=births_for(n,duration,origin,velocity,spread,seed,0)
    for b in births:b['time']+=phase
    return {'id':case_id,'origin':origin,'velocity':velocity,'births':births,
            'targets':[{'id':'target','box':[tx-width/2,z-150,tx+width/2,z],
                        'z':z,'velocity':[target_vx,target_vy,target_vz]}],
            'radius_xy':12.5,'z_range':25.0,'range':900.0,
            'frames':max(32,math.ceil(900/speed)+duration+3),'walls':[],'ground':False,
            'tags':{'distance':distance,'dz':dz,'width':width,'D':duration,'speed':speed,
                    'direction':direction,'spread':spread,'n':n,'phase':phase,
                    'angle':round(math.degrees(math.atan2(velocity[1],velocity[0])),4),
                    'moving':bool(target_vx or target_vy or target_vz),'family':'aimed',
                    'bullet':'geometry_only'}}

def corpus(quick=False):
    discovery=[]
    # One-factor/boundary pair matrix: 3*3*3*2*2=108; period/distance interactions retained.
    for distance in (150,300,450):
        for dz in (0,42,-42):
            for duration in (4,5,9):
                for direction in (-1,1):
                    for spread in (0,7):
                        discovery.append(aimed_scene('grid-%03d'%len(discovery),distance,dz,56,duration,
                                                     50,direction,spread,101+len(discovery)))
    for width in (2,8,28,128,300):
        for speed in (10,120,500):
            for phase in (0,0.25,0.75):
                discovery.append(aimed_scene('edge-%03d'%len(discovery),300,42,width,9,speed,
                                             1,0,1,phase=phase))
    for dz in (-0.1,0,0.1,24.999,25,25.001,80,-80):
        for direction in (-1,1):
            discovery.append(aimed_scene('micro-%03d'%len(discovery),450,dz,28,9,50,direction))
    for v in (-20,20):
        for axis in ('x','y','z'):
            args={'target_v'+axis:v}
            discovery.append(aimed_scene('moving-%03d'%len(discovery),300,42,56,9,50,1,0,1,**args))
    for n in (1,5,12,64,96):
        for duration in (1,2,9):
            discovery.append(aimed_scene('count-%03d'%len(discovery),300,0,56,duration,50,1,0,1,n=n))
    # Holdout generated without using fitted thresholds; seed fixed before comparison.
    rng=random.Random(48920261220)
    holdout=[]
    for i in range(96 if not quick else 24):
        s=aimed_scene('holdout-%03d'%i,distance=rng.choice((100,225,375,600,875)),
             dz=rng.choice((-65,-20,0,20,65)),width=rng.choice((6,20,72,140)),
             duration=rng.choice((3,6,11)),speed=rng.choice((25,75,160)),
             direction=rng.choice((-1,1)),spread=rng.choice((0,1.5,7)),seed=10000+i,
             target_vy=rng.choice((0,0,-8,8)),phase=rng.choice((0,0.2,0.6)))
        s['tags']['split']='holdout';holdout.append(s)
    for s in discovery:s['tags']['split']='discovery'
    return discovery+holdout

def metamorphic_pairs():
    pairs=[]
    for dz in (-42,0,42):
        a=aimed_scene('mirror-a-'+str(dz),300,dz,56,9,50,1)
        b=aimed_scene('mirror-b-'+str(dz),300,dz,56,9,50,-1)
        pairs.append(('mirror',a,b))
    for width in (2,8,28,56):
        a=aimed_scene('nested-a-'+str(width),300,42,width,9)
        b=copy.deepcopy(a);b['id']='nested-b-'+str(width)
        b['targets'][0]['box'][0]-=20;b['targets'][0]['box'][2]+=20
        b['targets'][0]['box'][1]-=20;b['targets'][0]['box'][3]+=20
        pairs.append(('nested',a,b))
    a=aimed_scene('irrelevant-a');b=copy.deepcopy(a);b['id']='irrelevant-b'
    b['targets'].append({'id':'irrelevant','box':[90,150,110,300],'z':10000,'velocity':[0,0,0]})
    pairs.append(('irrelevant',a,b))
    a=aimed_scene('order-a');a['targets'].append(dict(a['targets'][0],id='target2'))
    b=copy.deepcopy(a);b['id']='order-b';b['targets'].reverse()
    pairs.append(('permutation',a,b))
    return pairs

def performance_scenes():
    scenes=[]
    for name,n,targets,spread in [('empty',5,0,0),('typical',5,4,0),
            ('scattered_typical',5,4,7),('dense',12,64,0),
            ('wide_window',64,128,0),('fallback',12,32,7)]:
        s=aimed_scene('perf-'+name,300,0,56,9,50,1,spread,489,n=n)
        s['frames']=24;s['targets']=[]
        for i in range(targets):
            x=25+((i*37)%850)
            s['targets'].append({'id':'p%d'%i,'box':[x-14,50,x+14,200],
                                 'z':200,'velocity':[0,0,0]})
        s['tags'].update({'family':'performance','workload':name})
        scenes.append(s)
    worst=aimed_scene('perf-worst_all_overlap',300,0,56,1,50,1,7,489,n=64)
    for b in worst['births']:b['time']=0.0
    worst['frames']=24
    worst['targets']=[{'id':'wide%d'%i,'box':[-1000,-1000,1000,1000],'z':200,'velocity':[0,0,0]} for i in range(32)]
    worst['tags'].update({'family':'performance','workload':'worst_all_overlap'})
    scenes.append(worst)
    return scenes
