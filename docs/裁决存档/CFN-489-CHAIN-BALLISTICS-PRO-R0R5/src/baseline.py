"""CFN-489: scalar transcription of frozen vertical-chain geometry.

Not a Flash emulator.  Numeric, identity-world, object-chain path only.  It models
pre-queue geometry with hit effects suppressed, so every frame is a geometric
observation of an unspent shot.  Settlement is a separate experiment.
"""
from __future__ import annotations
import argparse
import copy
import hashlib
import json
import math
import subprocess
import time
from pathlib import Path

VERSION = 'baseline-489-v1'
BASE_COMMIT = '933754b1384eb0bb07e77af3bb841c2828e565fe'
BASE_TREE = 'cae7209853c8cb1e0bd8c1b9415406b70ad7a606'
SOURCES = [
 'scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/ChainUnitManager.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Collider/AABBCollider.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Collider/PolygonCollider.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as',
 'scripts/类定义/org/flashNight/arki/bullet/Factory/BulletFactory.as',
 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/WeaponFireCore.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Chain/HalfPierceBudget.as',
 'scripts/类定义/org/flashNight/naki/RandomNumberEngine/LinearCongruentialEngine.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Type/BulletTypesetter.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Loader/ChainBulletConfigResolver.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Init/BulletInitializer.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Utils/ShootingAngleCalculator.as',
 'scripts/类定义/org/flashNight/arki/render/ChainVisualBridge.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletCancelQueueProcessor.as',
 'scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as',
 'scripts/类定义/org/flashNight/arki/component/Damage/MultiShotDamageHandle.as',
 'data/items/武器_长枪_压制机枪.xml',
 'data/items/equipment_mods/高等材料_枪械专用.xml',
 'data/items/bullets_cases.xml',
]
LIMITATIONS = [
 'SOURCE_TRANSCRIPTION, not native AVM1 execution; first object-group update before queue movement is source-confirmed, native callback scheduling NOT_RUN.',
 'Identity world/zone, unit scale; finite numeric inputs; no inherited MovieClip transforms or VM quantization.',
 'Geometry-only ghost shot: contact does not consume scatter, remove units, kill targets, roll dodge, or alter future frames. HP/events/hitCount are UNOBSERVED here.',
 'No wall/ground/range/destruction implementation in this geometry module; boundary and settlement runners own those contracts.',
 'No object/MC aliasing, callbacks, cancellation, bounce, shooter changes, or aggregate-run arithmetic; groups <=64 use production direct path.',
 'Polygon clipping uses independent rectangle clipping with same positive-area semantics, not the production SAT fast paths; exact-edge floating-point results await FP20.',
]

class GameLCG:
    """Floating arithmetic transcription of this game's randomOffset (not integer LCG)."""
    def __init__(self, seed: int):
        self.state = float(seed)
        self.draws = []
    def offset(self, extent: float) -> float:
        # Keep two binary64 operations, matching Number arithmetic, not exact integers.
        self.state = (1192433993.0 * self.state + 1013904223.0) % 4294967296.0
        value = int((self.state * 2.3283064365386963e-10) * (extent * 2 + 1)) - extent
        self.draws.append({'state':self.state,'extent':extent,'value':value})
        return value

def fill_fraction(n: int, D: int | None, explicit_rate: float | None = None,
                  interval_ms: float | None = None, frame_ms: float = 1000/30):
    if explicit_rate is not None and math.isfinite(explicit_rate) and explicit_rate > 0:
        return math.ceil(explicit_rate * 4096), 4096, 'explicit_fixed_4096'
    if isinstance(D,(float,int)) and math.isfinite(D) and 0 < D < 60001 and int(D) == D:
        return n-1, int(D), 'planned_frames'
    if interval_ms is not None and math.isfinite(interval_ms) and interval_ms > 0 and frame_ms > 0:
        return n-1, max(1,math.ceil(interval_ms/frame_ms)), 'ceil_interval_fallback'
    return 1, 1, 'one_per_tick_fallback'

def make_e1(D=9, distance=300, target_z=242, spread=0, seed=1, direction=1, frames=32):
    mx,my,mz = 0.,125.,200.
    dx = float(distance*direction)
    dy = float(target_z-75-my)
    speed = 50.
    vx = speed if dx >= 0 else -speed
    vy = vx*dy/dx
    if abs(vy)>speed:
        vy = math.copysign(speed,vy)
        vx = vy*dx/dy
    ratio = (target_z-mz)/dy if abs(dy)>=1 else 0.
    base_angle = 0. if direction>0 else 180.
    rotation = (math.degrees(math.atan2(vy,vx))+360)%360 if ratio and vx and vy else base_angle
    return {'id':f'E1-D{D}-X{distance}-Z{target_z}-R{direction}-S{seed}',
            'D':D,'n':5,'muzzle':[mx,my,mz], 'vx':vx,'vy':vy,
            'zy_ratio':ratio,'z_offset':mz-ratio*my,'rotation':rotation,
            'base_angle':base_angle,'speed':speed,'spread':spread,'seed':seed,
            'jitter':spread != 0,'dispersion_scale':1.,'z_range':25.,'frames':frames,
            'ballistic_type':'secondary','target':{'id':'target','x':dx,'width':56.,
                'y_min':target_z-150.,'y_max':float(target_z),'z':float(target_z)},
            'range':900.,'birth_policy':'quantized_tick_with_multi_birth_subdivision'}

def _targets(scene):
    ts = scene.get('targets')
    if ts is None:
        ts = [scene['target']] if scene.get('target') else []
    result = []
    for i,t in enumerate(ts):
        d = dict(t)
        if 'box' not in d:
            d['box']=[d['x']-d['width']/2,d['y_min'],d['x']+d['width']/2,d['y_max']]
        d.setdefault('id',str(i)); d.setdefault('velocity',[0.,0.,0.])
        result.append(d)
    return result

def _rot_point(x,y,px,py,co,si):
    return [px+co*x-si*y, py+si*x+co*y]

def _rectangle(l,b,w,h,px,py,co,si):
    return [_rot_point(x,y,px,py,co,si) for x,y in ((l,b),(l+w,b),(l+w,b+h),(l,b+h))]

def _bounds(poly):
    xs=[p[0] for p in poly]; ys=[p[1] for p in poly]
    return [min(xs),min(ys),max(xs),max(ys)]

def _intersection_area(poly,box):
    # Sutherland-Hodgman axis clipping; not used by the independent oracle.
    for axis,edge,sign in ((0,box[0],1),(0,box[2],-1),(1,box[1],1),(1,box[3],-1)):
        if not poly:return 0.
        nxt=[]
        previous=poly[-1]
        prev_inside=sign*(previous[axis]-edge)>=0
        for current in poly:
            inside=sign*(current[axis]-edge)>=0
            if inside != prev_inside:
                ratio=(edge-previous[axis])/(current[axis]-previous[axis])
                nxt.append([previous[0]+ratio*(current[0]-previous[0]),previous[1]+ratio*(current[1]-previous[1])])
            if inside:nxt.append(current)
            previous=current;prev_inside=inside
        poly=nxt
    if len(poly)<3:return 0.
    return abs(sum(poly[i-1][0]*poly[i][1]-poly[i][0]*poly[i-1][1] for i in range(len(poly))))*.5

def _sampling(scene):
    rng=GameLCG(scene.get('seed',1)); spread=float(scene.get('spread',0))
    scale=scene.get('dispersion_scale',1.)
    scale=scale if 0 < scale <=3 else 1.
    n=int(scene.get('n',5)); samples=[]
    for i in range(n):
        angle=rng.offset(spread)*scale
        jitter=0.
        raw=None
        if i:
            raw=rng.offset(spread+n+i)
            jitter=raw if scene.get('jitter',False) else 0.
        samples.append({'id':i,'angle_deg':angle,'jitter_x':jitter,'raw_jitter_x':raw})
    return samples,rng.draws

def birth_plan(scene):
    n=int(scene.get('n',5)); numerator,denominator,reason=fill_fraction(n,scene.get('D'),scene.get('explicit_rate'),scene.get('interval_ms'),scene.get('frame_ms',1000/30))
    if numerator <=0:numerator,denominator,reason=1,1,'one_per_tick_fallback'
    samples,draws=_sampling(scene)
    events=[dict(samples[0],time=0.,tick=0,subindex=0,subcount=1)]
    count=1;acc=0
    for tick in range(1,int(scene.get('frames',32))+1):
        if count>=n:break
        acc+=numerator
        amount=min(int(acc/denominator),n-count)
        for sub in range(amount):
            # Same integer birth tick as production; exact sub-frame birth time is
            # a reference convention, not observable from source callbacks.
            events.append(dict(samples[count],time=tick-1+(sub+1)/amount,tick=tick,subindex=sub,subcount=amount))
            count+=1
        acc-=amount*denominator
    return events, {'numerator':numerator,'denominator':denominator,'reason':reason,'rng_draws':draws}

def export_births(scene):
    """Independent-reference input: same planned births/random draws, coherent rays.

    The intended ray uses explicit velocity magnitude and direction.  Legacy
    xmov-based drift and the previous-parent displacement are deliberately not
    copied into this reference specification.
    """
    events,meta=birth_plan(scene)
    origin=list(scene.get('muzzle',scene.get('origin',[0.,125.,200.])))
    vx,vy=scene.get('vx',50.),scene.get('vy',0.)
    ratio=scene.get('zy_ratio',0.)
    angle=math.atan2(vy,vx); magnitude=math.hypot(vx,vy)
    births=[]
    for e in events:
        a=angle+math.radians(e['angle_deg'])
        ux,uy=magnitude*math.cos(a),magnitude*math.sin(a)
        xj=e['jitter_x']*math.cos(angle);yj=e['jitter_x']*math.sin(angle)
        births.append({'id':e['id'],'time':e['time'],'origin':[origin[0]+xj,origin[1]+yj,origin[2]+yj*ratio],
                       'velocity':[ux,uy,uy*ratio], 'legacy_tick':e['tick'], 'angle_deg':e['angle_deg'],
                       'jitter_x':e['jitter_x']})
    return {'origin':origin,'velocity':[vx,vy,vy*ratio],'births':births,'targets':_targets(scene),
            'radius_xy':12.5,'z_range':scene.get('z_range',25.),'range':scene.get('range',900.),
            'frames':scene.get('frames',32),'walls':scene.get('walls',[]),'ground':scene.get('ground'),
            'birth_policy':'first_at_0; others=f-1+(s+1)/births_in_f; positive-duration contact',
            'input_id':scene.get('id'),'random_stream':meta,
            'coordinate_contract':'screen XY; target Y projected with localZ-targetZ; equivalent height y-z'}

def simulate(scene, mode='legacy', timing=False):
    """Return geometry rows; optional Python diagnostic-model timing, never AVM1."""
    if mode=='local_z_swept':return _swept_simulate(scene,timing=timing)
    setup_start_ns=time.perf_counter_ns() if timing else 0
    if mode not in ('legacy','local_z'):raise ValueError(mode)
    scene=copy.deepcopy(scene)
    n=int(scene.get('n',5));mx,my,mz=scene.get('muzzle',[0.,125.,200.])
    vx,vy=scene.get('vx',50.),scene.get('vy',0.)
    ratio=scene.get('zy_ratio',0.);offset=scene.get('z_offset',mz-ratio*my)
    theta=math.radians(scene.get('rotation',0.));co,si=math.cos(theta),math.sin(theta)
    xmov=scene.get('speed',50.)*math.cos(math.radians(scene.get('base_angle',0.)))
    A=xmov*(-1 if xmov<0 else 1)
    events,meta=birth_plan(scene); by_tick={}
    for e in events:by_tick.setdefault(e['tick'],[]).append(e)
    u0=events[0]
    units=[{'id':0,'x':0.,'y':0.,'co':math.cos(math.radians(u0['angle_deg'])),'si':math.sin(math.radians(u0['angle_deg']))}]
    px,py,pz=mx,my,mz
    box_x,box_y,box_w,box_h=7.,-5.,10.,10.
    count=1;target_specs=_targets(scene);rows=[];actual_births=[]
    actual_births.append({'id':0,'tick':0,'world':[mx,my,mz],'z_semantics':'parent-only'})
    total_candidates=0;total_narrow=0
    setup_ns=time.perf_counter_ns()-setup_start_ns if timing else None
    frame_times_ns=[]
    for tick in range(1,int(scene.get('frames',32))+1):
        frame_start_ns=time.perf_counter_ns() if timing else 0
        incoming=[px,py,pz];filling=count<n
        if filling:
            for u in units:u['x']+=A*u['co'];u['y']+=A*u['si']
            dx,dy=px-mx,py-my
            lx,ly=dx*co+dy*si,-dx*si+dy*co
            emitted=by_tick.get(tick,[])
            for event in emitted:
                alpha=(event['subindex']+1)/event['subcount']
                a=math.radians(event['angle_deg'])
                u={'id':event['id'],'x':lx*alpha+event['jitter_x'],'y':ly*alpha,'co':math.cos(a),'si':math.sin(a)}
                units.append(u);count+=1
                world=_rot_point(u['x'],u['y'],mx,my,co,si)
                actual_births.append({'id':event['id'],'tick':tick,'world':[world[0],world[1],pz],'z_semantics':'parent-only',
                                      'prior_parent_delta':[dx,dy], 'projected_delta':[lx,ly]})
            xs=[u['x'] for u in units]
            box_x=min(xs);box_w=max(max(xs)-box_x,-14.)
            px,py=mx,my
        else:
            emitted=[]
            for u in units:u['y']+=A*u['si']
        ys=[u['y'] for u in units]
        box_y=min(ys);box_h=max(max(ys)-box_y,10.)
        broad=_bounds(_rectangle(box_x,box_y,box_w,box_h,px,py,co,si))
        cx,cy=_rot_point(box_x+box_w*.5,box_y+box_h*.5,px,py,co,si)
        polygon=_rectangle(-12.5,-12.5,25.,25.,cx,cy,co,si)
        query_z=pz
        if mode=='local_z':
            denom=vx*vx+vy*vy
            age=((cx-mx)*vx+(cy-my)*vy)/denom if denom else 0.
            query_z=mz+age*vy*ratio
        observations=[]
        for spec in target_specs:
            tv=spec['velocity'];tbox=spec['box'];tz=spec['z']+tv[2]*tick
            box=[tbox[0]+tv[0]*tick,tbox[1]+tv[1]*tick,tbox[2]+tv[0]*tick,tbox[3]+tv[1]*tick]
            dz=query_z-tz;projected=[box[0],box[1]+dz,box[2],box[3]+dz]
            window=not (box[2]<broad[0] or broad[2]<box[0])
            zpass=(-scene.get('z_range',25.)<dz<scene.get('z_range',25.))
            broadpass=not (broad[0]>=projected[2] or broad[2]<=projected[0] or broad[3]<=projected[1] or broad[1]>=projected[3])
            use_polygon=scene.get('ballistic_type','secondary') in ('secondary','true') or scene.get('rotation',0.) not in (0,180)
            area=_intersection_area(polygon,projected)
            narrowpass=area>=0.00005 if use_polygon else True # source compares doubled area <0.0001
            xy=window and broadpass and narrowpass
            reason='CONTACT' if window and zpass and broadpass and narrowpass else ('WINDOW' if not window else 'Z' if not zpass else 'BROAD_XY' if not broadpass else 'NARROW')
            total_candidates+=int(window);total_narrow+=int(window and zpass and broadpass and use_polygon)
            observations.append({'id':spec['id'],'z_offset':dz,'window':window,'z_pass':zpass,'broad_xy':broadpass,
                                 'xy_overlap':xy,'narrow':narrowpass,'overlap_ratio':min(1.,area/625.) if use_polygon else 1.,
                                 'contact':reason=='CONTACT','first_reason':reason,'projected_target':projected,
                                 'polygon_path':use_polygon,'hitCount':'UNOBSERVED','hp_delta':'UNOBSERVED','events':'UNOBSERVED'})
        world_units=[dict(id=u['id'],world=_rot_point(u['x'],u['y'],px,py,co,si)) for u in units]
        row={'tick':tick,'filling_at_entry':filling,'births':[e['id'] for e in emitted],'born':count,'pending':n-count,
             'parent_incoming':incoming,'parent_pre_move':[px,py,pz], 'query_z':query_z,
             'local_box':[box_x,box_y,box_w,box_h],'world_aabb':broad,'central_box':polygon,
             'central_point':[cx,cy],'units':world_units,'observations':observations}
        # Production queue moves after collision on the regular path. Geometry
        # runner deliberately suppresses shouldDestroy/settlement side effects.
        px+=vx;py+=vy;pz=py*ratio+offset
        row['parent_post_move']=[px,py,pz]
        rows.append(row)
        if timing:frame_times_ns.append(time.perf_counter_ns()-frame_start_ns)
    by_target={}
    for spec in target_specs:
        seen=[(r['tick'],o) for r in rows for o in r['observations'] if o['id']==spec['id']]
        by_target[spec['id']]={
            'window_ticks':[t for t,o in seen if o['window']],
            'xy_ticks':[t for t,o in seen if o['xy_overlap']],
            'z_ticks':[t for t,o in seen if o['z_pass']],
            'contact_ticks':[t for t,o in seen if o['contact']],
            'first_contact':next((t for t,o in seen if o['contact']),None),
            'reason_counts':{reason:sum(o['first_reason']==reason for _,o in seen) for reason in ('WINDOW','Z','BROAD_XY','NARROW','CONTACT')}}
    return {'version':VERSION,'mode':mode,'scene':scene,'frames':rows,'birth_plan':events,'actual_legacy_births':actual_births,
            'setup_ns':setup_ns,'frame_times_ns':frame_times_ns,
            'timing_semantics':'Python full-diagnostic geometry model; per-frame includes trace allocation; summary reduction excluded; not AVM1 and no performance approval',
            'fill':meta,'summary':{'targets':by_target,'candidate_visits':total_candidates,'narrow_calls':total_narrow,
                                  'unit_updates':sum(r['born']-len(r['births']) for r in rows),
                                  'retirement':'UNOBSERVED','native':'NOT_RUN'},'limitations':LIMITATIONS}

def _swept_simulate(scene, timing=False):
    """Continuous fixed-orientation virtual center box: a local repair control.

    Independent SAT-in-time implementation.  It does NOT describe a real member
    ray when the group center jumps due to births or sits in a pellet gap.
    """
    result=simulate(scene,'local_z',timing=timing)
    postprocess_start_ns=time.perf_counter_ns() if timing else 0
    result['mode']='local_z_swept'
    theta=math.radians(scene.get('rotation',0.));co,si=math.cos(theta),math.sin(theta)
    mx,my,mz=scene.get('muzzle',[0.,125.,200.]);vx,vy=scene.get('vx',50.),scene.get('vy',0.)
    ratio=scene.get('zy_ratio',0.);speed2=vx*vx+vy*vy
    prev_center=_rot_point(12.,0.,mx,my,co,si)
    prev_z=mz+(((prev_center[0]-mx)*vx+(prev_center[1]-my)*vy)/speed2 if speed2 else 0.)*vy*ratio
    specs={t['id']:t for t in _targets(scene)}
    axes=((1.,0.),(0.,1.),(co,si),(-si,co))
    tests=0
    for row in result['frames']:
        tick=row['tick'];cx,cy=row['central_point'];cz=row['query_z']
        for obs in row['observations']:
            spec=specs[obs['id']];box=spec['box'];tv=spec['velocity']
            tx=(box[0]+box[2])*.5;ty=(box[1]+box[3])*.5
            hw=(box[2]-box[0])*.5;hh=(box[3]-box[1])*.5
            dx0=prev_center[0]-(tx+tv[0]*(tick-1))
            dh0=prev_center[1]-prev_z-(ty-spec['z']+(tv[1]-tv[2])*(tick-1))
            dz0=prev_z-(spec['z']+tv[2]*(tick-1))
            ddx=cx-prev_center[0]-tv[0]
            ddh=(cy-cz)-(prev_center[1]-prev_z)-(tv[1]-tv[2])
            ddz=cz-prev_z-tv[2]
            lo,hi=0.,1.;reject='NARROW_SWEEP'
            for ax,ay in axes:
                tests+=1
                p=dx0*ax+dh0*ay;v=ddx*ax+ddh*ay
                radius=12.5*(abs(co*ax+si*ay)+abs(-si*ax+co*ay))+hw*abs(ax)+hh*abs(ay)
                if abs(v)<1e-15:
                    if not (-radius<p<radius):hi=-1.;break
                else:
                    t0=(-radius-p)/v;t1=(radius-p)/v
                    if t0>t1:t0,t1=t1,t0
                    lo=max(lo,t0);hi=min(hi,t1)
                    if not lo<hi:break
            xy=lo<hi
            zlo,zhi=0.,1.;zr=scene.get('z_range',25.)
            if abs(ddz)<1e-15:
                if not (-zr<dz0<zr):zhi=-1.
            else:
                zlo=(-zr-dz0)/ddz;zhi=(zr-dz0)/ddz
                if zlo>zhi:zlo,zhi=zhi,zlo
                zlo=max(0.,zlo);zhi=min(1.,zhi)
            lo=max(lo,zlo);hi=min(hi,zhi)
            hit=lo<hi
            obs.update(sampled_contact=obs['contact'],contact=hit,
                       xy_overlap=xy,z_pass=zlo<zhi,
                       first_reason='CONTACT' if hit else ('Z' if xy else reject),
                       continuous_interval=[tick-1+lo,tick-1+hi] if hit else None,
                       contact_semantics='virtual-center swept positive-duration; not per-unit',
                       window=xy, broad_xy=xy,narrow=xy)
        prev_center=[cx,cy];prev_z=cz
    for tid,stats in result['summary']['targets'].items():
        seq=[(r['tick'],o) for r in result['frames'] for o in r['observations'] if o['id']==tid]
        for key,field in (('window_ticks','window'),('xy_ticks','xy_overlap'),('z_ticks','z_pass'),('contact_ticks','contact')):
            stats[key]=[t for t,o in seq if o[field]]
        stats['first_contact']=next((o['continuous_interval'][0] for _,o in seq if o['contact']),None)
        stats['reason_counts']={reason:sum(o['first_reason']==reason for _,o in seq) for reason in ('CONTACT','Z','NARROW_SWEEP')}
    result['summary']['candidate_visits']=sum(o['window'] for r in result['frames'] for o in r['observations'])
    result['summary']['narrow_calls']=tests
    result['limitations']=list(result['limitations'])+['local_z_swept expands the virtual center query and sweeps all center relocations; it can fill real particle gaps and does not know per-unit wall/range limits.']
    result['postprocess_ns']=time.perf_counter_ns()-postprocess_start_ns if timing else None
    result['timing_semantics']='Python full-diagnostic model; setup_ns/frame_times_ns cover base local_z only; postprocess_ns is the complete additional sweep pass plus its summary, not per-frame native time; no AVM1 performance approval'
    return result

def e2_probe(dx=600.,dy=-300.,mode='manual',zy_ratio=0.,base_angle=0.,pose_allowed=True):
    if not pose_allowed:return {'mode':mode,'pose_allowed':False,'projection':'REJECTED_BEFORE_FACTORY'}
    speed=50.;vx=math.copysign(speed,dx) if dx else 0.
    if dx:
        vy=vx*dy/dx
        if abs(vy)>speed:vy=math.copysign(speed,vy);vx=vy*dx/dy
    elif dy:vy=math.copysign(speed,dy)
    else:return {'projection':'REJECTED_ZERO_DISPLACEMENT'}
    shooting_angle=math.degrees(math.atan2(vy,vx)) if mode=='manual' else base_angle
    rotation=(math.degrees(math.atan2(vy,vx))+360)%360 if zy_ratio and vx and vy else shooting_angle
    xmov=speed*math.cos(math.radians(shooting_angle));ymov=speed*math.sin(math.radians(shooting_angle))
    old_step=abs(xmov);co,si=math.cos(math.radians(rotation)),math.sin(math.radians(rotation))
    projected=[vx*co+vy*si,-vx*si+vy*co]
    return {'mode':mode,'dx':dx,'dy':dy,'projection':'ACCEPTED','zy_ratio':zy_ratio,
            'fixed_angle':shooting_angle,'rotation':rotation,'explicit_velocity':[vx,vy],
            'xmov_ymov':[xmov,ymov],'old_local_step':old_step,'new_local_projection':projected,
            'actual_displacement':math.hypot(vx,vy),'nativeAdvance':old_step,
            'old_world_displacement':[old_step*co,old_step*si],
            'drift_per_old_step':math.hypot(vx,vy)-old_step,
            'only_truthy_gate_fix_sufficient':math.hypot(vx-old_step*co,vy-old_step*si)<1e-9}

def run_experiments(repo: Path, out: Path):
    out.mkdir(parents=True,exist_ok=True)
    fixed=[]
    for D in (4,5,9):
      for z in (158,200,242):
       for distance in (150,300,450):
        scene=make_e1(D,distance,z)
        legacy=simulate(scene);local=simulate(scene,'local_z')
        fixed.append({'input':scene,'legacy':legacy['summary'],'local_z':local['summary']})
        if z==242 and distance==300:
            (out/f'E1-D{D}-trace.json').write_text(json.dumps(legacy,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
            (out/f'E1-D{D}-reference-input.json').write_text(json.dumps(export_births(scene),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    paired=[]
    for seed in range(1,257):
      row={'seed':seed,'cross_z':{},'same_z':{}}
      for z,key in ((242,'cross_z'),(200,'same_z')):
       for D in (4,5,9):
        scene=make_e1(D,300,z,7,seed)
        data=simulate(scene)
        row[key][str(D)]=data['summary']['targets']['target']['contact_ticks']
      paired.append(row)
    summary={'denominator':256,
      'cross_z_shot_contact':{str(D):sum(bool(r['cross_z'][str(D)]) for r in paired) for D in (4,5,9)},
      'same_z_shot_contact':{str(D):sum(bool(r['same_z'][str(D)]) for r in paired) for D in (4,5,9)},
      'short_both_hit_long_misses':sum(bool(r['cross_z']['4']) and bool(r['cross_z']['5']) and not r['cross_z']['9'] for r in paired),
      'warning':'Synthetic paired shots; not a player miss-rate estimate. Random stream dedicated to unit angles/jitter, excludes factory init side effects.'}
    e2=[e2_probe(),e2_probe(600,0),e2_probe(600,-300,'auto',1),e2_probe(600,0,'auto',0),
        e2_probe(0,-300,'manual',0),e2_probe(0,-300,'auto',1),e2_probe(-600,300,'manual',0),
        e2_probe(600,-300,'manual',0,pose_allowed=False)]
    inputs=[]
    for path in SOURCES:
        data=(repo/path).read_bytes()
        frozen=subprocess.check_output(['git','-C',str(repo),'show',BASE_COMMIT+':'+path])
        if data != frozen:
            raise ValueError('source differs from model baseline: '+path)
        inputs.append({'path':path,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()})
    actual_head=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()
    actual_tree=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD^{tree}'],text=True).strip()
    type_cycle=[]
    for z in (200,242):
      for typ in ('normal','half','secondary','true'):
       for D in (4,5,9):
        s=make_e1(D,300,z);s['ballistic_type']=typ
        v=simulate(s)['summary']['targets']['target']
        type_cycle.append({'D':D,'target_z':z,'type':typ,'first_geometry_contact':v['first_contact'],
                           'note':'first-contact geometry only; post-contact budgets not applied'})
    report={'version':VERSION,'base_commit':BASE_COMMIT,'base_tree':BASE_TREE,
            'actual_repo_head':actual_head,'actual_repo_tree':actual_tree,'frozen_source_bytes_match':True,'inputs':inputs,
            'type_cycle_geometry_only':type_cycle,
            'E1_fixed':fixed,'E1_paired_summary':summary,'E2':e2,'native':'NOT_RUN','limitations':LIMITATIONS}
    (out/'baseline-e1-e2-summary.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (out/'E1-seeds-1-256.json').write_text(json.dumps(paired,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    return report

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--repo',type=Path,required=True);p.add_argument('--out',type=Path,required=True)
    p.add_argument('--replay',type=Path);p.add_argument('--mode',choices=['legacy','local_z','local_z_swept'],default='legacy')
    a=p.parse_args()
    if a.replay:
        a.out.mkdir(parents=True,exist_ok=True)
        result=simulate(json.loads(a.replay.read_text(encoding='utf-8')),a.mode)
        (a.out/'replay.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        print(json.dumps(result['summary'],ensure_ascii=False))
    else:
        result=run_experiments(a.repo,a.out)
        print(json.dumps(result['E1_paired_summary'],ensure_ascii=False))
