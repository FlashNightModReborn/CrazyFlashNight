"""CFN-489 E3/E4 executable branch and settlement models.

These are source-derived, deliberately limited offline models, not Flash evidence.
E3 executes the actual no-halfFlight branch order; E4 freezes all geometry and
damage noise. Production HP/shield effects are covered only by native fixtures.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path

MODEL_VERSION = "489-lifecycle-1"
BASE_COMMIT = "933754b1384eb0bb07e77af3bb841c2828e565fe"
SOURCE_PATHS = [
    "scripts/逻辑/战斗系统/战斗系统_fs_联弹管理.as",
    "scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Queue/BulletQueueProcessor.as",
    "scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Lifecycle/NormalBulletLifecycle.as",
    "scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Movement/LinearBulletMovement.as",
    "scripts/类定义/org/flashNight/arki/component/Damage/MultiShotDamageHandle.as",
    "scripts/类定义/org/flashNight/arki/component/Damage/DamageCalculator.as",
    "scripts/类定义/org/flashNight/arki/component/Damage/DamageResult.as",
]


def simulate_e3(target_present=False, post_move_empty=False, frames=20):
    """Exact finite E3 scalar inputs; fresh group, no first factory movement.

    The injected target is x=[90,110], z=300, therefore never passes z.
    The parent aim timer is a single group timer; resets do NOT reset that timer.
    Longitudinal template is (7,-5,10,10); production minimum width=-14,
    minimum height=10. The intrinsic polygon is 25x25, distinct from this hull.
    """
    c = 2 / math.sqrt(5)
    s = 1 / math.sqrt(5)
    axis_step = 50*c
    x, y, z, remaining = 0.0, 125.0, 200.0, 3.0
    units = [[0.0, 0.0]]
    count, acc, box_x, box_y, width, height = 1, 0, 7.0, -5.0, 10.0, 10.0
    rows, births, dead_at, retirement = [], [0], None, None
    for frame in range(1, frames+1):
        input_xy = [x,y]
        if count < 5:
            for u in units:
                u[0] += axis_step
            acc += 4
            add_count = min(acc // 9, 5-count)
            if add_count:
                local_dx = x*c+(y-125)*s
                local_dy = -x*s+(y-125)*c
                for j in range(add_count):
                    part=(j+1)/add_count
                    units.append([local_dx*part,local_dy*part])
                    count += 1
                    births.append(frame)
            acc -= add_count*9
            box_x = min(u[0] for u in units)
            box_y = min(u[1] for u in units)
            width = max(-14.0,max(u[0] for u in units)-box_x)
            height = max(10.0,max(u[1] for u in units)-box_y)
            x,y=0.0,125.0
        else:
            add_count=0
            box_y=min(u[1] for u in units)
            height=max(10.0,max(u[1] for u in units)-box_y)
        corners=[(x+c*ux-s*uy,y+s*ux+c*uy)
                 for ux in (box_x,box_x+width) for uy in (box_y,box_y+height)]
        left=min(p[0] for p in corners)
        right=max(p[0] for p in corners)
        candidate=target_present and right >= 90 and left <=110
        x_pre,y_pre,z_pre=x,y,z
        pre_ground=y>z
        check_phase="post_move" if candidate or post_move_empty else "pre_move"
        will_die=pre_ground and check_phase=="pre_move"
        remaining-=1
        if remaining<=0:
            x,y,z=150.0,200.05,200.0
        else:
            x+=50
            y+=25
            z=200.0
        if check_phase=="post_move" and y>z:
            will_die=True
        row={"frame":frame,"clock":frame,"births_this_frame":add_count,"born":count,
             "pending":5-count,"parent_input_xy":input_xy,"parent_pre_move":[x_pre,y_pre,z_pre],
             "parent_pre_y":y_pre,"parent_post":[x,y,z],"remaining_aim_frames":remaining,
             "aabb_x":[left,right],"candidate":bool(candidate),
             "first_reject":"Z_REJECT" if candidate else "NOT_IN_WINDOW",
             "z_difference":-100 if candidate else None,
             "geometry_contact":False,"allocated_segments":0,"hitCount":0,"hp_loss":0,
             "hit_events":0,"legacy_hooks":0,"cancel":"NONE","destroy_check":check_phase,
             "pre_ground":pre_ground,"post_ground":y>z,"retired":will_die}
        rows.append(row)
        if will_die:
            dead_at=frame; retirement="GROUND"; break
    return {"case":"E3","target_present":target_present,"post_move_empty":post_move_empty,
            "retire_frame":dead_at,"retire_reason":retirement,"born":count,"birth_frames":births,
            "observed_zero_hits":True,"trace":rows,
            "semantics":"source-derived object vertical secondary-pierce; no wall, no jitter, no warning, no cancellation"}


def segment_count(scatter=5,minimum=1,ratio=1.0,hp=1_000_000.0,per_segment_damage=100.0,vertical=True):
    """MultiShotDamageHandle frozen no-dodge/highHP arithmetic, not full manager."""
    r=ratio*(7/18 if vertical else 1)
    a=minimum+r*(scatter-minimum+1)*1.2
    b=hp/per_segment_damage if per_segment_damage>0 else hp
    return max(1,min(scatter,math.ceil(min(a,b))))


def settle_e4(direction=1,order_policy="baseline",budget_policy="postcheck",enumeration=("near","far"),
              initial=12,limit=15,misses=False):
    """Geometry is frozen to fully-contained 25x25 center box.

    Cache authority sorts X ascending regardless of supplied enumeration.
    The proposed directional policy is a geometry-order choice only. A strict
    clip is separately named to avoid quietly changing the balance contract.
    """
    world_x={"near":-5*direction,"far":5*direction}
    order=sorted(enumeration,key=lambda name:world_x[name] if order_policy=="baseline" else direction*world_x[name])
    hit_count=initial
    ledger=[]
    for target in order:
        requested=segment_count()
        granted=requested if budget_policy=="postcheck" else min(requested,max(0,limit-hit_count))
        if not granted:
            break
        hit_count+=granted
        ledger.append({"target":target,"world_x":world_x[target],"requested":requested,"granted":granted,
                       "actual_hits":0 if misses else granted,"hitCount":hit_count,
                       "surrogate_hp_loss":0 if misses else granted*100,
                       "hit_events":0 if misses else 1,"legacy_hooks":0 if misses else 1,
                       "shield_calls":1,"shield_input":0 if misses else granted*100})
        if (budget_policy=="postcheck" and hit_count>limit) or (budget_policy=="strict_clip" and hit_count>=limit):
            break
    return {"case":"E4","direction":direction,"order_policy":order_policy,"budget_policy":budget_policy,
            "enumeration":list(enumeration),"scan_order":order,"ledger":ledger,"hitCount":hit_count,
            "retired":hit_count>limit if budget_policy=="postcheck" else hit_count>=limit,
            "overshoot":max(0,hit_count-limit),"damage_evidence":"SURROGATE_ONLY"}


def c10_classification():
    """Observable classification with explicit held inputs and production gaps."""
    return [
        {"label":"all_miss","judged":4,"actual":0,"hp_loss":0,"hit_events":0,"legacy_hooks":0,"shield_calls":1,"shield_input":0,"accounting":"hitCount+=4"},
        {"label":"shield_absorbs_all","judged":4,"actual":4,"hp_loss":0,"hit_events":1,"legacy_hooks":1,"shield_calls":1,"shield_input":400,"accounting":"hitCount+=4"},
        {"label":"partial_shield_break","judged":4,"actual":4,"surrogate_hp_loss":150,"surrogate_shield_before":250,"surrogate_shield_after":0,"hit_events":1,"legacy_hooks":1,"shield_calls":1,"accounting":"hitCount+=4"},
        {"label":"low_hp_kill","judged":1,"actual":1,"surrogate_hp_loss":50,"hit_events":1,"legacy_hooks":1,"kill_events":1,"enemyKilled_events":1,"accounting":"hitCount+=1; B=hp/per-segment clamps n"},
        {"label":"invulnerable_NULL","judged":1,"actual":0,"hp_loss":0,"hit_events":1,"legacy_hooks":0,"shield_calls":0,"accounting":"DamageResult.NULL inherits reset actualScatterUsed=1; BQP unconditionally charges 1 before NULL classification; legacy geometric hit retained"},
        {"label":"added_damage","status":"NOT_MODELED","reason":"production attribute, crit, poison and added-damage handles remain native authority; geometry must not equate event count to segment count"},
    ]


def reachable_e4():
    """Real whole-shot geometric reachability, with source segment arithmetic.

    The shared geometry transcription supplies contacts/ratios. This is a
    composition of source models, not independent AVM1 damage-chain evidence.
    """
    from baseline import make_e1, simulate
    scene=make_e1(D=4,distance=250,target_z=200,frames=12)
    scene["target"]["width"]=200
    result=simulate(scene)
    hit_count=0
    rows=[]
    for row in result["frames"]:
        obs=row["observations"][0]
        used=segment_count(ratio=obs["overlap_ratio"]) if obs["contact"] else 0
        hit_count+=used
        rows.append({"frame":row["tick"],"born":row["born"],"center":row["central_point"],
                     "contact":obs["contact"],"ratio":obs["overlap_ratio"],"used":used,
                     "hitCount":hit_count,"retired":hit_count>15})
        if hit_count>15: break
    return {"scene":scene,"trace":rows,"reaches12_alive":any(r["hitCount"]==12 and not r["retired"] for r in rows),
            "retire_frame":rows[-1]["frame"] if rows[-1]["retired"] else None,
            "evidence":"COMPOSED_SOURCE_MODELS; highHP/noDodge/noShield/noNoise segment arithmetic"}


def run_e3_e4_suite(repo,output):
    repo,output=Path(repo).resolve(),Path(output).resolve()
    output.mkdir(parents=True,exist_ok=True)
    e3=[simulate_e3(t,p) for p in (False,True) for t in (False,True)]
    e4=[settle_e4(d,order,budget,enum,misses=miss)
        for d in (1,-1) for order in ("baseline","directional")
        for budget in ("postcheck","strict_clip")
        for enum in (("near","far"),("far","near")) for miss in (False,True)]
    checks=[]
    def check(name,ok):checks.append({"name":name,"passed":bool(ok)})
    check("E3 baseline empty retires10 born5",(e3[0]["retire_frame"],e3[0]["born"])==(10,5))
    check("E3 baseline irrelevant target retires3 born2",(e3[1]["retire_frame"],e3[1]["born"])==(3,2))
    check("E3 local post-move patch removes candidate dependence",(e3[2]["retire_frame"],e3[2]["born"])==(e3[3]["retire_frame"],e3[3]["born"]))
    check("E3 no target actual interaction",all(not row["geometry_contact"] for case in e3 for row in case["trace"]))
    check("E4 formula four",segment_count()==4)
    check("E4 right near wins",settle_e4(1)["ledger"][0]["target"]=="near")
    check("E4 left far wins",settle_e4(-1)["ledger"][0]["target"]=="far")
    check("E4 postcheck overshoots one",all(settle_e4(d)["hitCount"]==16 for d in (1,-1)))
    check("E4 direction fixes mirror without silently clipping",all(settle_e4(d,"directional")["ledger"][0]["target"]=="near" and settle_e4(d,"directional")["hitCount"]==16 for d in (1,-1)))
    check("E4 enumeration invariant after authoritative sorting",settle_e4(1,enumeration=("far","near"))["ledger"]==settle_e4(1)["ledger"])
    check("C10 allMISS still charged",settle_e4(1,misses=True)["hitCount"]==16)
    check("C10 allMISS actual events zero and shield called",settle_e4(1,misses=True)["ledger"][0]["hit_events"]==0 and settle_e4(1,misses=True)["ledger"][0]["shield_calls"]==1)
    reachable=reachable_e4()
    check("E4 whole-shot reaches12 alive",reachable["reaches12_alive"])
    check("E4 whole-shot retires8 at16",reachable["retire_frame"]==8 and reachable["trace"][-1]["hitCount"]==16)
    # Mutation sentinels are expected to be detected; neither marks production bad.
    mutation_results={"move_shouldDestroy_before_empty":e3[0]["retire_frame"]!=e3[1]["retire_frame"],
                      "lose_left_scan_reversal":settle_e4(-1)["ledger"][0]["target"]!=settle_e4(-1,"directional")["ledger"][0]["target"]}
    data={"version":MODEL_VERSION,"frozen_commit":BASE_COMMIT,"evidence":"OFFLINE_SOURCE_MODEL",
          "source_hashes":{p:hashlib.sha256((repo/p).read_bytes()).hexdigest() for p in SOURCE_PATHS},
          "counts":{"e3_cases":len(e3),"e4_cases":len(e4),"checks":len(checks),"passed":sum(c["passed"] for c in checks),"failed":sum(not c["passed"] for c in checks)},
          "checks":checks,"mutation_detection":mutation_results,"e3":e3,"e4":e4,"e4_reachable":reachable,"c10_classification":c10_classification(),
          "uncovered":["CS6/FP20 NOT_RUN","real custom shields/poison/extra damage NOT_RUN","MC load/update order NOT_RUN","cancellation bounce integration NOT_RUN"],
          "native_status":"NOT_RUN"}
    (output/"lifecycle-results.json").write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    return data


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--repo",required=True)
    parser.add_argument("--out",required=True)
    args=parser.parse_args()
    result=run_e3_e4_suite(args.repo,args.out)
    print(json.dumps(result["counts"],ensure_ascii=False))
    raise SystemExit(bool(result["counts"]["failed"]))
