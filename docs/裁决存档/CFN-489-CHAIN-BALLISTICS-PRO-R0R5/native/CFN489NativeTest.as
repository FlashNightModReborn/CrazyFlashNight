import LiteJSON;
import org.flashNight.dev.CFN489StaticKernel;
import org.flashNight.dev.CFN489SweepKernel;
import org.flashNight.arki.bullet.BulletComponent.Chain.*;
import org.flashNight.arki.bullet.BulletComponent.Collider.*;
import org.flashNight.arki.bullet.BulletComponent.Lifecycle.*;
import org.flashNight.arki.bullet.BulletComponent.Movement.LinearBulletMovement;
import org.flashNight.arki.bullet.BulletComponent.Type.BulletTypesetter;
import org.flashNight.arki.component.Collider.ColliderFactoryRegistry;
import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.component.StatHandler.DodgeHandler;
import org.flashNight.arki.render.ChainVisualBridge;
import org.flashNight.arki.unit.UnitComponent.Targetcache.*;
import org.flashNight.naki.RandomNumberEngine.PinkNoiseEngine;

/**
 * CFN-489 isolated production-path fixture. CS6/FP20 NOT_RUN in cloud.
 * Real: object template, group tick/render, collider factories, BQP, movement,
 * lifecycle, damage manager and event selection. Mocks: assets/map/target cache,
 * dodge/randomness, shield policy and subscriber effects. No save/Host writes.
 */
class org.flashNight.dev.CFN489NativeTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var clipSeq:Number;
    private static var frame:Number;
    private static var caseName:String;
    private static var queueCache:Object;
    private static var queueApi:Object;
    private static var codec:LiteJSON;
    private static var shooter:MovieClip;
    private static var contacts:Array;
    private static var damageLedger:Array;
    private static var eventLedger:Array;
    private static var hookCount:Number;
    private static var shieldCalls:Number;
    private static var displayCount:Number;
    private static var acquireCount:Number;
    private static var releaseCount:Number;
    private static var forcedDodge:String;
    private static var realDamage:Function;
    private static var lastDamage:Object;
    private static var savedDisplay:Function;
    private static var rowCount:Number;
    private static var resultCount:Number;
    private static var perfCount:Number;
    private static var perfDice:Number;
    private static var savedGlobals:Object;
    private static var testWorld:MovieClip;
    private static var perfWorker:MovieClip;
    private static var perfState:Object;

    private static function emit(tag:String, row:Object):Void {
        if (tag=="ROW") rowCount++;
        else if (tag=="RESULT") resultCount++;
        else if (tag=="PERF") perfCount++;
        row.schema = 1; row.run_id = _root.cfn489RunId;
        row.suite = "CFN489NativeTest"; row.backend = "AVM1";
        row.runtime_version=System.capabilities.version;
        row.player_type=System.capabilities.playerType;
        row["case"] = caseName;
        trace("[CFN489_" + tag + "] " + codec.stringifySafe(row));
    }
    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] CFN489NativeTest: " + label); }
        emit("RESULT", {name:label, passed:ok});
    }
    private static function resetCounters():Void {
        contacts=[]; damageLedger=[]; eventLedger=[];
        hookCount=0; shieldCalls=0; displayCount=0;
    }
    private static function acquireClip(type:String):MovieClip {
        acquireCount++;
        var layer:MovieClip = _root.gameworld.子弹区域;
        return layer.createEmptyMovieClip("cfn489Unit" + (++clipSeq), layer.getNextHighestDepth());
    }
    private static function releaseClip(clip:MovieClip):Void {
        releaseCount++; clip.removeMovieClip();
    }
    private static function probe(target:MovieClip, ratio:Number):Void {
        contacts[contacts.length] = {frame:frame, target:target._name, ratio:ratio};
    }
    private static function queueTargets(unit:Object, interval:Number):Object { return queueCache; }
    private static function compareTarget(a:MovieClip, b:MovieClip):Number {
        return a.aabbCollider.left - b.aabbCollider.left;
    }
    private static function setTargets(targets:Array):Void {
        var sorted:Array = targets.concat();
        sorted.sort(compareTarget);
        var left:Array=[], right:Array=[], maxRight:Array=[];
        var maximum:Number = -1e100;
        for (var i:Number=0; i<sorted.length; i++) {
            left[i] = sorted[i].aabbCollider.left;
            right[i] = sorted[i].aabbCollider.right;
            if (right[i] > maximum) maximum = right[i];
            maxRight[i] = maximum;
        }
        queueCache = {data:sorted, leftValues:left, rightValues:right, rightMaxValues:maxRight};
    }
    private static function target(name:String, bounds:Array, z:Number):MovieClip {
        var t:MovieClip = _root.gameworld.createEmptyMovieClip(name, _root.gameworld.getNextHighestDepth());
        t._x=(bounds[0]+bounds[2])/2; t._y=bounds[3]; t.Z轴坐标=z;
        t.hp=1000000; t.hp满血值=1000000; t.防御力=300;
        t.重量=50; t.等级=50; t.懒闪避=0; t.flags=0; t.是否为敌人=true;
        t.魔法抗性={基础:0, 冰:0};
        t.aabbCollider = new AABBCollider(bounds[0],bounds[2],bounds[1],bounds[3]);
        t.dispatcher = {owner:t, publish:function(kind:String):Void {
            eventLedger[eventLedger.length] = {frame:frame,target:this.owner._name,event:kind};
            if (kind == "kill" || kind == "death") this.owner._killed=true;
        }};
        t.shield = {capacity:0, lastInput:0, lastSegments:0,
            absorbDamage:function(d:Number,bypass:Boolean,n:Number):Number {
                shieldCalls++; this.lastInput=d; this.lastSegments=n;
                if (bypass) return d;
                var absorbed:Number = d < this.capacity ? d : this.capacity;
                this.capacity -= absorbed;
                return d-absorbed;
            }};
        return t;
    }
    private static function damage(b,s,t,m,ds):Object {
        // Restore before pooled DamageResult is reused. The fixture suppresses
        // only visual display, not DamageManager/HP/shield/event accounting.
        if (lastDamage != null) lastDamage.triggerDisplay=savedDisplay;
        var hpBefore:Number=t.hp;
        var r:Object=realDamage(b,s,t,m,ds);
        damageLedger[damageLedger.length]={frame:frame,target:t._name,
            segments:r.actualScatterUsed,misses:r.scatterMissCount,
            segment_model:r.scatterModelEnabled === true,
            null_result:r === DamageResult.NULL,hp_before:hpBefore,hp_after:t.hp,
            hp_loss:hpBefore-t.hp,ratio:m,shield_input:t.shield.lastInput};
        lastDamage=r; savedDisplay=r.triggerDisplay;
        if (r!==DamageResult.NULL) r.triggerDisplay=function():Void { displayCount++; };
        return r;
    }
    private static function makeBullet(period:Number, rotation:Number, baseAngle:Number,
                                      vx:Number, vy:Number, ratio:Number, offset:Number,
                                      count:Number, spread:Number):Object {
        if (count==undefined) count=5;
        if (spread==undefined) spread=0;
        var b:Object={子弹种类:"纵向机枪联弹-次级穿刺子弹",baseAsset:"纵向机枪联弹",
            霰弹值:count,最小霰弹值:1,子弹散射度:spread,武器扩散倍率:1,发射计划帧数:period,
            _x:0,_y:125,_rotation:rotation,_xscale:100,_yscale:100,_alpha:100,_visible:true,
            Z轴坐标:200,Z轴攻击范围:25,stateFlags:0,子弹威力:100,固伤:0,百分比伤害:0,
            伤害类型:"物理",命中率:100,hitCount:0,pierceLimit:15,
            shootX:0,shootY:125,shootZ:200,_currentframe:1,发射者名:shooter._name};
        b.xmov=50*Math.cos(baseAngle*Math.PI/180);
        b.ymov=50*Math.sin(baseAngle*Math.PI/180);
        BulletTypesetter.setTypeFlags(b);
        b.__motion=new LinearBulletMovement(vx,vy,ratio,offset);
        b.updateMovement=function(item):Void {
            item.__moveBefore=[item._x,item._y,item.Z轴坐标];
            item.__motion.updateMovement(item);
            item.__moveAfter=[item._x,item._y,item.Z轴坐标];
        };
        b.__life=ChainObjectLifecycle.BASIC;
        b.shouldDestroy=function(item):Boolean {
            item.__checkBefore=[item._x,item._y,item.Z轴坐标];
            return item.__life.shouldDestroy(item);
        };
        _root.联弹系统.对象联弹初始化(b);
        var detector:Object=org.flashNight.arki.bullet.BulletComponent.Lifecycle.ChainDetector;
        b.__life.bindCollider(b,detector.processChainDetection(b));
        b.__life.bindSafeRemove(b);
        b.__realRemove=b.removeMovieClip;
        b.removeMovieClip=function():Void {
            this.__retireFrame=frame; this.__retireBorn=this.chainGroup.count;
            this.__retireAt=[this._x,this._y,this.Z轴坐标];
            this.__realRemove();
        };
        b.damageManager=DamageManagerFactory.resolveForBullet(b);
        b.击中时触发函数=function():Void { hookCount++; };
        return b;
    }
    private static function observe(b:Object, t:MovieClip):Object {
        var a:Object=b.aabbCollider;
        var g:ChainGroup=b.chainGroup;
        var dz:Number=b.Z轴坐标-t.Z轴坐标;
        var box:Object=t.aabbCollider;
        var window:Boolean=!(a.right < box.left || a.left > box.right);
        var zpass:Boolean=dz > -b.Z轴攻击范围 && dz < b.Z轴攻击范围;
        var broad:Boolean=!(a.left >= box.right || a.right <= box.left ||
            a.bottom <= box.top+dz || a.top >= box.bottom+dz);
        var poly=b.polygonCollider;
        if (!poly) {
            var factory=ColliderFactoryRegistry.getFactory(ColliderFactoryRegistry.PolygonFactory);
            poly=b.polygonCollider=factory.createFromChainObject(b);
        }
        poly.updateFromChainObject(b);
        var hit:Object=poly.checkCollision(box,dz);
        var narrow:Boolean=hit.isColliding;
        return {target:t._name,window:window,z_offset:dz,z_pass:zpass,broad_xy:broad,
            diagnostic_xy:window && broad && narrow,narrow:narrow,
            first_reject:!window ? "NOT_IN_WINDOW" : !zpass ? "Z_REJECT" :
                !broad ? "BROAD_XY_REJECT" : !narrow ? "NARROW_REJECT" : "CONTACT",
            center:[b._x+g.ma*(g.盒x+g.盒宽/2)+g.mc2*(g.盒y+g.盒高/2),
                b._y+g.mb*(g.盒x+g.盒宽/2)+g.md*(g.盒y+g.盒高/2)],
            aabb:[a.left,a.top,a.right,a.bottom]};
    }
    private static function oneFrame(b:Object, targets:Array, diagnostic:Boolean):Object {
        frame++; _root.帧计时器.当前帧数++;
        var parentBefore:Array=[b._x,b._y,b.Z轴坐标];
        var bornBefore:Number=b.chainGroup.count;
        var usedBefore:Number=b.hitCount;
        var hpBefore:Number=targets.length > 0 ? targets[0].hp : 0;
        var contactsBefore:Number=contacts.length;
        setTargets(targets);
        ChainUnitManager.tick();
        var beforeMove:Array=[b._x,b._y,b.Z轴坐标];
        var obs:Array=[];
        if (diagnostic && !b.__chainDead) {
            for (var i:Number=0;i<targets.length;i++) obs[i]=observe(b,targets[i]);
        }
        queueApi.processQueue();
        var row:Object={frame:frame,clock:_root.帧计时器.当前帧数,
            births_this_frame:b.chainGroup.count-bornBefore,born:b.chainGroup.count,pending:5-b.chainGroup.count,
            parent_input:parentBefore,parent_pre_move:beforeMove,parent_post:[b._x,b._y,b.Z轴坐标],
            should_destroy_at:b.__checkBefore,observations:obs,geometry_probe:contacts.length-contactsBefore,
            allocated_segments:b.hitCount-usedBefore,hitCount:b.hitCount,
            hp_loss_first_target:targets.length > 0 ? hpBefore-targets[0].hp : 0,
            events:eventLedger.concat(),legacy_hooks:hookCount,shield_calls:shieldCalls,
            cancellation:"NONE",retired:b.__chainDead === true,retire_frame:b.__retireFrame,
            state_flags:b.stateFlags,groups:ChainUnitManager.getActiveGroupCount(),
            live_units:b.chainGroup.单元体列表.length};
        emit("ROW",row);
        return row;
    }
    private static function e1():Void {
        var periods:Array=[4,5,9];
        var expected:Array=["7,8","8",""];
        for (var p:Number=0;p<periods.length;p++) {
            caseName="E1-D"+periods[p]; frame=0; resetCounters();
            var b:Object=makeBullet(periods[p],Math.atan2(7,50)*180/Math.PI,0,50,7,1,75);
            var t:MovieClip=target("e1Target",[272,92,328,242],242);
            queueApi._raySettleProbe=probe;
            for (var i:Number=0;i<18 && !b.__chainDead;i++) oneFrame(b,[t],true);
            var ticks:Array=[];
            for (i=0;i<contacts.length;i++) ticks[i]=contacts[i].frame;
            check(ticks.join(",")==expected[p],"E1 expected contact ticks D="+periods[p]);
            check(b.hitCount==0 && t.hp==1000000,"E1 geometry-only probe suppresses settlement explicitly");
            b.removeMovieClip(); t.removeMovieClip();
        }
        queueApi._raySettleProbe=null;
    }
    private static function e2():Void {
        caseName="E2-manual-diagonal"; frame=0; resetCounters();
        var angle:Number=Math.atan2(-25,50)*180/Math.PI;
        var b:Object=makeBullet(4,angle,angle,50,-25,0,200);
        b.updateMovement(b); // work-order condition: parent moved once before this update
        var g:ChainGroup=b.chainGroup;
        _root.帧计时器.当前帧数++;
        _root.联弹系统.纵向联弹更新(g);
        var older:Object=g.单元体列表[0], newer:Object=g.单元体列表[1];
        emit("ROW",{frame:1,born:g.count,old_local:older.x,new_local:newer.x,
            old_world_x:b._x+g.ma*older.x+g.mc2*older.y,
            new_world_x:b._x+g.ma*newer.x+g.mc2*newer.y,
            old_mc_xy:[older.mc._x,older.mc._y],new_mc_xy:[newer.mc._x,newer.mc._y],
            explicit_speed:[50,-25],legacy_speed:[b.xmov,b.ymov],rotation:b._rotation,
            native_advance:g.nativeAdvance,render_mode:"test_empty_MC"});
        check(Math.abs(older.x-44.7213595499958)<0.0001,"E2 old unit advances abs(xmov)");
        check(Math.abs(newer.x-55.9016994374947)<0.0001,"E2 birth projects actual parent displacement");
        check(Math.abs((b._x+g.ma*older.x+g.mc2*older.y)-40)<0.0001,"E2 old world x is 40");
        check(Math.abs((b._x+g.ma*newer.x+g.mc2*newer.y)-50)<0.0001,"E2 new world x is 50");
        check(Math.abs(older.mc._x-40)<0.051 && Math.abs(newer.mc._x-50)<0.051,
            "E2 actual empty MC display receives 40 and 50 X within one twip");
        b.removeMovieClip();
    }
    private static function e3(present:Boolean):Void {
        caseName=present ? "E3-irrelevant-target" : "E3-empty"; frame=0; resetCounters();
        var angle:Number=Math.atan2(25,50)*180/Math.PI;
        var b:Object=makeBullet(9,angle,angle,50,25,0,200);
        b.__motion.bindAimDepth({x:150,z:200,frames:3,step:0,ground:true},true);
        var t:MovieClip=target("e3Irrelevant",[90,150,110,300],300);
        var targets:Array=present ? [t] : [];
        for (var i:Number=0;i<14 && !b.__chainDead;i++) oneFrame(b,targets,true);
        check(b.__retireFrame==(present ? 3 : 10),"E3 baseline retirement frame");
        check(b.__retireBorn==(present ? 2 : 5),"E3 baseline birth count at retirement");
        check(b.hitCount==0 && t.hp==1000000 && damageLedger.length==0 && hookCount==0 && eventLedger.length==0,
            "E3 irrelevant target never interacts");
        check(b.__chainDead && ChainUnitManager.getActiveGroupCount()==0,"E3 whole group recycled");
        if (!b.__chainDead) b.removeMovieClip(); t.removeMovieClip();
    }
    private static function e4(direction:Number, reverseInput:Boolean):Void {
        caseName="E4-"+direction+"-enum"+(reverseInput ? 1 : 0); frame=0; resetCounters();
        var b:Object=makeBullet(4,direction>0 ? 0 : 180,direction>0 ? 0 : 180,0,0,0,200);
        var g:ChainGroup=b.chainGroup;
        g.盒x=-12.5; g.盒y=-12.5; g.盒宽=25; g.盒高=25;
        b.hitCount=12; b._x=0; b._y=125;
        _root.联弹系统.渲染组(g);
        b.aabbCollider.updateFromChainObject(b);
        var near:MovieClip=target("e4Near",[-5*direction-20,100,-5*direction+20,150],200);
        var far:MovieClip=target("e4Far",[5*direction-20,100,5*direction+20,150],200);
        setTargets(reverseInput ? [far,near] : [near,far]);
        frame=1; _root.帧计时器.当前帧数++;
        queueApi.add(b); queueApi.processQueue();
        emit("ROW",{frame:frame,direction:direction,input_reversed:reverseInput,
            hitCount:b.hitCount,limit:15,settlements:damageLedger.concat(),events:eventLedger.concat(),
            retired:b.__chainDead === true,allocated_segments:b.hitCount-12,
            first_target:damageLedger.length ? damageLedger[0].target : "NONE"});
        check(damageLedger.length==1 && damageLedger[0].segments==4 && b.hitCount==16 && b.__chainDead,
            "E4 last full transaction grants four then retires at 16");
        check(damageLedger[0].target==(direction>0 ? "e4Near" : "e4Far"),"E4 baseline world-X ordering");
        if (!b.__chainDead) b.removeMovieClip(); near.removeMovieClip(); far.removeMovieClip();
    }
    private static function e4Reachable():Void {
        caseName="E4-reachable-whole-shot"; frame=0; resetCounters();
        var b:Object=makeBullet(4,0,0,50,0,0,200);
        var t:MovieClip=target("e4WideTarget",[150,50,350,200],200);
        var reached:Boolean=false;
        for (var i:Number=0;i<12 && !b.__chainDead;i++) {
            oneFrame(b,[t],true);
            if (frame==7 && b.hitCount==12 && !b.__chainDead) reached=true;
        }
        check(reached,"E4 actual full shot reaches hitCount12 alive at frame7");
        check(b.__retireFrame==8 && b.hitCount==16,"E4 reachable full shot settles fourth full contact then exits");
        if (!b.__chainDead) b.removeMovieClip(); t.removeMovieClip();
    }
    private static function countEvent(name:String):Number {
        var n:Number=0;
        for (var i:Number=0;i<eventLedger.length;i++) if (eventLedger[i].event==name) n++;
        return n;
    }
    private static function bounceAndPause():Void {
        caseName="C12-bounce-component-probe"; frame=0; resetCounters();
        var b:Object=makeBullet(9,0,0,50,0,0,200);
        var newShooter:MovieClip=target("cfn489BounceShooter",[-20,0,20,100],200);
        var bounceApi:Object=org.flashNight.arki.bullet.BulletComponent.Queue.BulletCancelQueueProcessor;
        var mathApi:Object=Math;
        var oldRandom:Function=mathApi.random;
        mathApi.random=function():Number { return 0.5; };
        try { bounceApi.handleBounce(b,newShooter._name); }
        finally { mathApi.random=oldRandom; }
        b.updateMovement(b);
        emit("ROW",{frame:1,source:"handleBounce_then_bound_LinearBulletMovement",
            xmov:b.xmov,ymov:b.ymov,rotation:b._rotation,parent:[b._x,b._y,b.Z轴坐标],
            new_shooter:b.发射者名,group_direction:b.chainGroup.运动方向系数,
            classification:"COMPONENT_PROBE_ONLY; actual cancellation-token route NOT_TESTED"});
        check(b.xmov<0 && b._x==50 && b.发射者名==newShooter._name,
            "bounce writes fields and shooter; explicit movement component still owns positive speed");
        caseName="C13-pause-source-path";
        var born:Number=b.chainGroup.count;
        var xpos:Number=b._x;
        _root.暂停=true; ChainUnitManager.tick(); queueApi.processQueue(); _root.暂停=false;
        check(b.chainGroup.count==born && b._x==xpos,"paused group tick and queue do not advance movement or births");
        b.removeMovieClip(); newShooter.removeMovieClip();
    }
    private static function settlement(kind:String):Void {
        caseName="C10-"+kind; frame=1; resetCounters();
        var b:Object=makeBullet(4,0,0,0,0,0,200);
        var t:MovieClip=target("c10Target",[-20,100,20,150],200);
        forcedDodge="未躲闪";
        if (kind=="all_miss") { forcedDodge="躲闪"; t.等级=100; t.重量=0; }
        if (kind=="shield_all") t.shield.capacity=100000;
        if (kind=="shield_break") t.shield.capacity=1;
        if (kind=="kill") t.hp=1;
        if (kind=="NULL_invulnerable") t.无敌=true;
        if (kind=="added_fixed") b.固伤=50;
        var before:Number=t.hp;
        var r:Object=queueApi.injectHit(b,shooter,t,0,125,1,true);
        emit("ROW",{frame:frame,settlements:damageLedger.concat(),hitCount:b.hitCount,
            actual_segments:r.actualScatterUsed,misses:r.scatterMissCount,hp_loss:before-t.hp,
            shield_calls:shieldCalls,shield_remaining:t.shield.capacity,shield_input:t.shield.lastInput,
            events:eventLedger.concat(),legacy_hooks:hookCount,display_calls:displayCount,
            geometry:"BYPASSED_BY_injectHit",shield_policy:"TEST_CAPACITY_MOCK"});
        if (kind=="all_miss") {
            check(b.hitCount==4 && r.scatterMissCount==4 && t.hp==before,"C10 all MISS charges four attempts without HP loss");
            check(hookCount==0 && countEvent("hit")==0 && shieldCalls==1 && t.shield.lastInput==0,
                "C10 all MISS suppresses hit/hook but preserves shield absorbDamage(0)");
        } else if (kind=="NULL_invulnerable") {
            check(r===DamageResult.NULL && t.hp==before && b.hitCount==1 && countEvent("hit")==1 && hookCount==0 && shieldCalls==0,
                "C10 NULL preserves legacy geometric hit and inherited one-segment accounting");
        } else {
            check(countEvent("hit")==1 && hookCount==1,"C10 actual transaction emits one hit and one hook");
            if (kind=="shield_all") check(t.hp==before && b.hitCount==4,"C10 full shield still actual hit");
            if (kind=="shield_break") check(t.shield.capacity==0 && t.hp<before,"C10 shield break with HP penetration");
            if (kind=="kill") check(t.hp==0 && b.hitCount==1 && countEvent("enemyKilled")==1 && countEvent("kill")==1,
                "C10 low HP clamps segment request and emits death pair once");
            if (kind=="added_fixed") check(t.hp<before && b.hitCount==4,"C10 fixed added power uses same segment count");
        }
        b.removeMovieClip(); t.removeMovieClip(); forcedDodge="未躲闪";
    }
    private static function kernelParity():Void {
        caseName="static-kernel-parity";
        var s:Object={x:0,y:125,z:200,vx:50,vy:7,vz:7,life:18,radius:12.5,zRange:25,births:[0,3,5,7,9]};
        var box:Object={left:272,right:328,top:92,bottom:242};
        var scratch:Object={enter:0,leave:0};
        var seen:Array=[]; var mismatch:Number=0; var queries:Number=0;
        for (var tick:Number=1;tick<=28;tick++) {
            var a:Number=CFN489StaticKernel.count(s,box,242,tick-1,tick,scratch);
            var b:Number=CFN489StaticKernel.referenceCount(s,box,242,tick-1,tick);
            queries++; if (a!=b) mismatch++;
            if (a>0) seen[seen.length]=tick;
        }
        check(mismatch==0 && seen.join(",")=="6,7,9,10,11,12,13,14,15,16","static E1 D9 birth-range/reference parity");
        s={x:0,y:0,z:0,vx:0,vy:10,vz:0,life:10,radius:0,zRange:25,births:[0,1]};
        box={left:-1,right:1,top:20,bottom:30}; seen=[];
        for (tick=1;tick<=6;tick++) {
            a=CFN489StaticKernel.count(s,box,0,tick-1,tick,scratch);
            b=CFN489StaticKernel.referenceCount(s,box,0,tick-1,tick);
            queries++; if (a!=b) mismatch++;
            if (a>0) seen[seen.length]=tick;
        }
        check(mismatch==0 && seen.join(",")=="3,4","static zero X speed and strict endpoint parity");
        s={x:0,y:100,z:0,vx:10,vy:0,vz:10,life:20,radius:0,zRange:25,births:[0]};
        box={left:49,right:51,top:109,bottom:111}; seen=[];
        for (tick=1;tick<=8;tick++) {
            a=CFN489StaticKernel.count(s,box,60,tick-1,tick,scratch);
            b=CFN489StaticKernel.referenceCount(s,box,60,tick-1,tick);
            queries++; if (a!=b) mismatch++;
            if (a>0) seen[seen.length]=tick;
        }
        check(mismatch==0 && seen.join(",")=="5,6","static hand-derived projection counterexample requires Y minus Z");
        emit("ROW",{queries:queries,mismatches:mismatch,semantics:"positive-duration XYZ slab; discrete births"});
    }
    private static function makePerfScene(targetCount:Number, unitCount:Number, label:String, spread:Number):Object {
        caseName="perf-"+label;
        perfDice=0;
        var oldOffset:Function=_root.随机偏移;
        _root.随机偏移=function(span:Number):Number { return ((perfDice++ % 5)-2)*span/2; };
        var b:Object;
        var s:Object={births:[],x:[],y:[],z:[],vx:[],vy:[],vz:[],life:[],radius:12.5,zRange:25};
        try {
            b=makeBullet(9,0,0,50,0,0,200,unitCount,spread);
            var g:ChainGroup=b.chainGroup;
            var added:Number=0;
            // Match the input birth plan and per-unit angles. The current group
            // is still allowed to differ geometrically from this particle model.
            for (var step:Number=0;step<=12;step++) {
                var firstNew:Number=added;
                var parentDX:Number=b._x-g.原始坐标x;
                if (step>0) {
                    _root.帧计时器.当前帧数++;
                    _root.联弹系统.纵向联弹更新(g);
                }
                var thisBirthCount:Number=g.单元体列表.length-firstNew;
                while (added<g.单元体列表.length) {
                    var unit:Object=g.单元体列表[added];
                    var fraction:Number=(added-firstNew+1)/thisBirthCount;
                    s.births[added]=step==0 ? 0 : step-1+fraction;
                    // Base yaw is zero in this perf matrix. Remove the known
                    // newborn displacement to recover the same X jitter draw.
                    s.x[added]=step==0 ? 0 : unit.x-parentDX*fraction;
                    s.y[added]=125; s.z[added]=200;
                    s.vx[added]=50*unit.cos; s.vy[added]=50*unit.sin; s.vz[added]=0;
                    s.life[added]=900/Math.max(Math.abs(s.vx[added]),Math.abs(s.vy[added]));
                    added++;
                }
                if (step>0 && step<12) b.updateMovement(b);
            }
        } finally { _root.随机偏移=oldOffset; }
        b.aabbCollider.updateFromChainObject(b);
        var pf=ColliderFactoryRegistry.getFactory(ColliderFactoryRegistry.PolygonFactory);
        var poly=pf.createFromChainObject(b); b.polygonCollider=poly;
        var specs:Array=[]; var boxes:Array=[];
        for (var i:Number=0;i<targetCount;i++) {
            var center:Number=40+(i*83)%1200;
            var halfWidth:Number=label=="wide64" ? 650 : 28;
            specs[i]={left:center-halfWidth,right:center+halfWidth,top:50,bottom:200};
            boxes[i]=new AABBCollider(center-halfWidth,center+halfWidth,50,200);
        }
        var scratch:Object=CFN489SweepKernel.createScratch(unitCount);
        CFN489SweepKernel.prepare(s,11,12,scratch);
        var discrepancies:Number=0;
        for (i=0;i<targetCount;i++) {
            if (CFN489SweepKernel.query(s,specs[i],200,scratch)!=
                CFN489SweepKernel.referenceCount(s,specs[i],200,11,12)) discrepancies++;
        }
        check(discrepancies==0,"sweep/reference parity on actual sampled birth/angle fixture "+label);
        return {bullet:b,scene:s,scratch:scratch,specs:specs,boxes:boxes,poly:poly,
            label:label,targets:targetCount,units:unitCount,spread:spread};
    }
    private static function beginPerf():Void {
        // The fixture owns this isolated world. Disable its automatic chain pump
        // because all source scenario ticks above were deliberately manual.
        var layer:MovieClip=ChainUnitManager.getLayer();
        delete layer.onEnterFrame;
        perfState={sceneIndex:0,round:0,order:0,previous:getTimer(),current:null,
            plans:[[0,5,"empty",0],[8,5,"typical5",7],[128,5,"dense5",7],[128,64,"wide64",7]],
            lanes:["baseline_A1","baseline_A2","local_AABB","sweep_index","particle_reference"]};
        perfWorker=testWorld.createEmptyMovieClip("cfn489PerfDriver",testWorld.getNextHighestDepth());
        perfWorker.onEnterFrame=function():Void { CFN489NativeTest.perfStep(); };
    }
    private static function perfStep():Void {
        try {
            var state:Object=perfState;
            if (state.current==null) {
                var plan:Array=state.plans[state.sceneIndex];
                state.current=makePerfScene(plan[0],plan[1],plan[2],plan[3]);
            }
            var p:Object=state.current;
            caseName="perf-"+p.label;
            var lane:Number=(state.round+state.order)%state.lanes.length;
            var repeats:Number=p.targets>64 ? 8 : 64;
            var checksum:Number=0, precision:Number=0, candidates:Number=0, comparisons:Number=0;
            var hull:Object=p.bullet.aabbCollider;
            var started:Number=getTimer();
            var harnessGap:Number=started-state.previous;
            state.previous=started;
            for (var repeat:Number=0;repeat<repeats;repeat++) {
                if (lane==3) CFN489SweepKernel.prepare(p.scene,11,12,p.scratch);
                for (var i:Number=0;i<p.targets;i++) {
                    var box:Object=p.specs[i];
                    if (lane<2) {
                        if (hull.left < box.right && hull.right > box.left && hull.top < box.bottom && hull.bottom > box.top) {
                            precision++;
                            if (p.poly.checkCollision(p.boxes[i],0).isColliding) checksum++;
                        }
                    } else if (lane==2) {
                        if (hull.left < box.right && hull.right > box.left && hull.top < box.bottom && hull.bottom > box.top) checksum++;
                    } else if (lane==3) {
                        checksum+=CFN489SweepKernel.query(p.scene,box,200,p.scratch);
                    } else {
                        checksum+=CFN489SweepKernel.referenceCount(p.scene,box,200,11,12);
                        precision+=p.units;
                    }
                }
                if (lane==3) {
                    precision+=p.scratch.precisionCalls;
                    candidates+=p.scratch.indexCandidates;
                    comparisons+=p.scratch.sortComparisons;
                }
            }
            var elapsed:Number=getTimer()-started;
            emit("PERF",{scope:"geometry_kernel",scene:p.label,lane:state.lanes[lane],round:state.round,
                warmup:state.round<2,order:state.order,elapsed_ms:elapsed,groups:1,units:p.units,
                targets:p.targets,spread:p.spread,queries:p.targets*repeats,repeats:repeats,checksum:checksum,
                precision_calls:precision,index_candidates:candidates,sort_comparisons:comparisons,
                index_rebuilt_each_repeat:lane==3,preallocated:true,gc:"UNOBSERVED",
                harness_frame_gap_ms:harnessGap,game_frame_ms:"UNOBSERVED",
                equivalence:"same scheduled births/angles/target inputs; legacy/local contact boolean and candidate/reference counts differ intentionally"});
            state.order++;
            if (state.order>=state.lanes.length) { state.order=0; state.round++; }
            if (state.round>=18) {
                p.bullet.removeMovieClip(); state.current=null; state.round=0; state.sceneIndex++;
                if (state.sceneIndex>=state.plans.length) {
                    delete perfWorker.onEnterFrame;
                    finish();
                }
            }
        } catch (error) {
            check(false,"asynchronous perf error: "+String(error));
            finish();
        }
    }
    private static function finish():Void {
        if (perfWorker) delete perfWorker.onEnterFrame;
        caseName="cleanup";
        check(ChainUnitManager.getActiveGroupCount()==0,"all fixture groups recycled");
        check(acquireCount==releaseCount,"all test unit clips returned");
        emit("ROW",{allocated_unit_clips:acquireCount,released_unit_clips:releaseCount,
            groups:ChainUnitManager.getActiveGroupCount(),native_bridge:"NOT_TESTED",
            game_frame_perf:"NOT_TESTED",sweep_index_kernel:"EXECUTED_IF_THIS_FRESH_TRACE_EXISTS"});
        ChainUnitManager.resetAll();
        if (lastDamage != null) lastDamage.triggerDisplay=savedDisplay;
        var calc:Object=org.flashNight.arki.component.Damage.DamageCalculator;
        var cache:Object=org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
        var dodge:Object=DodgeHandler;
        var manager:Object=org.flashNight.arki.bullet.BulletComponent.Chain.ChainUnitManager;
        var noise:Object=PinkNoiseEngine.getInstance();
        var saved:Object=savedGlobals;
        calc.calculateDamage=saved.damage; cache.acquireEnemyCache=saved.enemies;
        dodge.calcDodgeResult=saved.roll; dodge.calculateDodgeState=saved.state;
        noise.randomFluctuation=saved.noise;
        manager.acquireUnit=saved.acquire; manager.releaseUnit=saved.release;
        queueApi.activeQueues=saved.queues; queueApi.fakeUnits=saved.fake; queueApi.queueUIDs=saved.uids;
        queueApi._raySettleProbe=saved.probe;
        _root.gameworld=saved.world; _root.帧计时器=saved.timer; _root.随机偏移=saved.random;
        _root.collisionLayer=saved.collision; _root.暂停=saved.paused; _root.调试模式=saved.debug;
        _root.Xmin=saved.xmin; _root.Xmax=saved.xmax; _root.Ymin=saved.ymin; _root.Ymax=saved.ymax;
        testWorld.removeMovieClip();
        trace("CFN489NativeTest Tests Passed: "+passed);
        trace("CFN489NativeTest Tests Failed: "+failed);
        trace("[CFN489_SUITE] rows="+rowCount+" results="+resultCount+" perf="+perfCount);
        trace("FocusedTestRunId chain-ballistics-489 Complete: "+_root.cfn489CompleteId);
    }
    public static function runAllTests():Void {
        passed=0; failed=0; clipSeq=0; frame=0; acquireCount=0; releaseCount=0;
        rowCount=0; resultCount=0; perfCount=0;
        caseName="setup"; codec=new LiteJSON();
        if (ChainUnitManager.getActiveGroupCount()!=0) {
            check(false,"fixture requires fresh focused host with zero active chain groups");
            trace("CFN489NativeTest Tests Passed: "+passed);
            trace("CFN489NativeTest Tests Failed: "+failed);
            trace("FocusedTestRunId chain-ballistics-489 Complete: "+_root.cfn489CompleteId);
            return;
        }
        queueApi=org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor;
        var cache:Object=org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
        var manager:Object=org.flashNight.arki.bullet.BulletComponent.Chain.ChainUnitManager;
        var calc:Object=org.flashNight.arki.component.Damage.DamageCalculator, dodge:Object=DodgeHandler;
        var noise:Object=PinkNoiseEngine.getInstance();
        var saved:Object={world:_root.gameworld,timer:_root.帧计时器,random:_root.随机偏移,
            acquire:manager.acquireUnit,release:manager.releaseUnit,enemies:cache.acquireEnemyCache,
            damage:calc.calculateDamage,roll:dodge.calcDodgeResult,state:dodge.calculateDodgeState,
            noise:noise.randomFluctuation,collision:_root.collisionLayer,paused:_root.暂停,
            debug:_root.调试模式,xmin:_root.Xmin,xmax:_root.Xmax,ymin:_root.Ymin,ymax:_root.Ymax,
            queues:queueApi.activeQueues,fake:queueApi.fakeUnits,uids:queueApi.queueUIDs,probe:queueApi._raySettleProbe};
        var world:MovieClip=_root.createEmptyMovieClip("cfn489IsolatedWorld",_root.getNextHighestDepth());
        savedGlobals=saved; testWorld=world;
        world.createEmptyMovieClip("子弹区域",1);
        _root.gameworld=world; _root.帧计时器={当前帧数:1};
        _root.随机偏移=function(span:Number):Number { return 0; };
        _root.collisionLayer={hitTest:function():Boolean { return false; }};
        _root.暂停=false; _root.调试模式=false;
        _root.Xmin=-10000; _root.Xmax=10000; _root.Ymin=-10000; _root.Ymax=10000;
        manager.acquireUnit=acquireClip; manager.releaseUnit=releaseClip;
        cache.acquireEnemyCache=queueTargets;
        realDamage=calc.calculateDamage; calc.calculateDamage=damage;
        forcedDodge="未躲闪";
        dodge.calcDodgeResult=function():Number { return 0; };
        dodge.calculateDodgeState=function():String { return forcedDodge; };
        noise.randomFluctuation=function():Number { return 1; };
        shooter=world.createEmptyMovieClip("cfn489Shooter",world.getNextHighestDepth());
        shooter.hp=1000; shooter.是否为敌人=false; shooter.伤害加成=0;
        shooter.dispatcher={publish:function(kind:String):Void {
            eventLedger[eventLedger.length]={frame:frame,target:"shooter",event:kind};
        }};
        try {
            ChainVisualBridge.disconnect(); ColliderFactoryRegistry.init(); DamageManagerFactory.init();
            FactionManager.initialize(); queueApi.initialize();
            e1(); e2(); e3(false); e3(true);
            e4(1,false); e4(-1,false); e4(1,true); e4(-1,true); e4Reachable(); bounceAndPause();
            settlement("all_miss"); settlement("shield_all"); settlement("shield_break");
            settlement("kill"); settlement("NULL_invulnerable"); settlement("added_fixed");
            kernelParity(); beginPerf();
        } catch (error) {
            check(false,"uncaught fixture error: "+String(error));
            finish();
        }
    }
}
