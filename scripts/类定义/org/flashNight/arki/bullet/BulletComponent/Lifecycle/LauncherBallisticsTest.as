import org.flashNight.arki.bullet.BulletComponent.Loader.InfoLoader;
import org.flashNight.arki.bullet.BulletComponent.Movement.MovementSystem;
import org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor;
import org.flashNight.arki.bullet.BulletComponent.Collider.AABBCollider;
import org.flashNight.arki.bullet.BulletComponent.Collider.AABBColliderFactory;
import org.flashNight.arki.component.Collider.ColliderFactoryRegistry;
import org.flashNight.arki.component.Shield.AdaptiveShield;
import org.flashNight.arki.unit.UnitComponent.Initializer.StaticInitializer;
import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.naki.RandomNumberEngine.PinkNoiseEngine;

/**
 * 只在独立 TestLoader 运行。真实素材、发射入口、运动、碰撞队列和伤害结算。
 * 目标为静止矩形，固定不躲闪。运动帧手动推进，角度逐档覆盖，不推断随机命中率。
 */
class org.flashNight.arki.bullet.BulletComponent.Lifecycle.LauncherBallisticsTest {
    private static var world:MovieClip, stock:MovieClip, driver:MovieClip, shooter:MovieClip, target:MovieClip;
    private static var loader:MovieClipLoader, listener:Object, cache:Object, empty:Object, saved:Object;
    private static var passed:Number, failed:Number, frames:Number, ready:Number, stepIndex:Number;
    private static var done:Boolean, rows:Array, payload:Object, blast:MovieClip, shell:MovieClip;
    private static var depthBase:Number=300;
    private static var tierRecords:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; if (failed<12) trace("[TEST_FAIL] LauncherBallisticsTest "+label); }
    }
    private static function noop():Void {}
    private static function shallow(src:Object):Object {
        var out:Object={}; for (var k:String in src) out[k]=src[k]; return out;
    }
    private static function getEnemies(unit:Object,interval:Number):Object {
        return unit.是否为敌人 ? interceptCache : cache;
    }
    private static function forcedHit():String { return "未躲闪"; }
    private static function normal():Object { return {}; }
    public static function runAllTests():Void {
        passed=failed=ready=frames=stepIndex=0;
        done=false; rows=[];tierRecords=_root.launcherRocketTiers===true ? [] : null;
        var tc:Object=org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
        var dodge:Object=org.flashNight.arki.component.StatHandler.DodgeHandler;
        saved={world:_root.gameworld,clock:_root.帧计时器,paused:_root.暂停,collision:_root.collisionLayer,
            gravity:_root.重力加速度,xmin:_root.Xmin,xmax:_root.Xmax,ymin:_root.Ymin,ymax:_root.Ymax,
            copy:_root.对象浅拷贝,sound:_root.播放音效,message:_root.发布消息,fx:_root.效果,
            depth:DepthManager.instance,shoot:_root.子弹区域shoot传递,acquire:tc.acquireEnemyCache,
            dodge:dodge.calculateDodgeState,dodgeResult:dodge.calcDodgeResult};
        _root.暂停=false;_root.重力加速度=1;
        _root.帧计时器={当前帧数:0,帧率:30,毫秒每帧:1000/30,unitUpdateWheel:{add:function():Number{return 1;},remove:noop}};
        _root.Xmin=-2000;_root.Xmax=2000;_root.Ymin=-1000;_root.Ymax=1000;
        _root.对象浅拷贝=shallow;_root.播放音效=_root.发布消息=_root.效果=noop;
        _root.collisionLayer={hitTest:function():Boolean{return false;}};
        tc.acquireEnemyCache=getEnemies; dodge.calculateDodgeState=forcedHit; dodge.calcDodgeResult=normal;
        ColliderFactoryRegistry.init(); FactionManager.initialize(); PinkNoiseEngine.getInstance();
        StaticInitializer.factory=new AABBColliderFactory(32);
        MovementSystem.initialize();
        InfoLoader.getInstance().onLoad(function(data:Object):Void {
            if (data.attributeData["榴弹"].unitBulletConfig.hitPoint>0 && data.movementData["榴弹"].func=="freeFall")
                LauncherBallisticsTest.ready++;
        });
        empty={data:[],leftValues:[],rightValues:[],rightMaxValues:[]}; cache=interceptCache=empty;
        org.flashNight.arki.bullet.BulletComponent.Movement.Util.MissileConfig.getInstance().loadConfigs(
            function(configs:Object):Void {
                if (configs.antitank!=null) LauncherBallisticsTest.ready++;
            },function():Void {LauncherBallisticsTest.check(false,"missile config");});
        world=_root.createEmptyMovieClip("__launchWorld",_root.getNextHighestDepth());world._visible=false;
        stock=_root.createEmptyMovieClip("__launchStock",_root.getNextHighestDepth());stock._visible=false;
        driver=_root.createEmptyMovieClip("__launchTick",_root.getNextHighestDepth());
        driver.onEnterFrame=function():Void {
            try { LauncherBallisticsTest.tick(); }
            catch(e) { LauncherBallisticsTest.check(false,"native tick exception "+e);LauncherBallisticsTest.finish(); }
        };
        listener={onLoadInit:function(mc:MovieClip):Void {mc.stop();LauncherBallisticsTest.ready++;},
            onLoadError:function(mc:MovieClip,code:String):Void {
                LauncherBallisticsTest.check(false,"load "+code);LauncherBallisticsTest.finish();}};
        loader=new MovieClipLoader();loader.addListener(listener);
        var lib:String="../flashswf/arts/原版素材库-子弹.swf";
        check(loader.loadClip(lib,world) && loader.loadClip(lib,stock),"published stock SWF");
    }
    private static function setup():Void {
        _root.gameworld=world;world.子弹区域=stock;world.dispatcher=new EventDispatcher();
        world.地图={僵尸型敌人总个数:0,僵尸型敌人场上实际人数:0};
        DepthManager.instance=new DepthManager(world,0,870655,128);
        DepthManager.instance.calibrate(-1000,1000);
        shooter=world.createEmptyMovieClip("launchShooter",900001);
        shooter.hp=10000;shooter.是否为敌人=false;shooter.命中率=10000;shooter.伤害加成=0;
        shooter.等级=24;shooter.方向="右";shooter.Z轴坐标=shooter._y=depthBase;
        shooter.dispatcher=new EventDispatcher();
        target=world.createEmptyMovieClip("launchEnemy",900002);
        target._y=target.Z轴坐标=depthBase; target.身高=175;target.中心高度=75;
        target.hp=target.hp满血值=1000000;target.等级=24;target.防御力=100;
        target.是否为敌人=true;target.躲闪率=1;target.damageTakenMultiplier=1;target.魔法抗性={基础:0};
        target.shield=AdaptiveShield.createDormant("launch-fixture");target.dispatcher=new EventDispatcher();
        target.aabbCollider=new AABBCollider(0,0,0,0);
        target.createEmptyMovieClip("area",1);
        shooter.攻击目标=target._name;
        _root.子弹区域shoot传递=emit;
        BulletQueueProcessor.reset();BulletQueueProcessor.initialize();
    }
    private static function place(x:Number,h:Number):Void {
        target._x=x; target._y=target.Z轴坐标=depthBase;target.hp=target.hp满血值;
        var area:MovieClip=target.area;area.clear();area.beginFill(0xff0000);
        area.moveTo(-26,-h);area.lineTo(26,-h);area.lineTo(26,1);area.lineTo(-26,1);area.endFill();
        var box:Object=target.aabbCollider;box.updateFromUnitArea(target);
        cache={data:[target],leftValues:[box.left],rightValues:[box.right],rightMaxValues:[box.right]};
    }
    private static function props(v:Number,a:Number,h:Number):Object {
        return {子弹种类:"榴弹",发射者:shooter._name,shootX:0,shootY:depthBase-h,shootZ:depthBase,
            子弹威力:1325,子弹速度:v,子弹散射度:0,霰弹值:1,声音:"",发射效果:"",
            Z轴攻击范围:40,击倒率:0,伤害类型:"物理",命中率:10000,
            水平击退速度:0,垂直击退速度:0,角度偏移:a};
    }
    private static function emit(p:Object):MovieClip {
        var mc:MovieClip=MovieClip(saved.shoot(p));
        if (p.子弹种类=="普通爆炸") {
            blast=mc;payload.count++;payload.x=p.shootX;payload.z=p.shootZ;
            if (payload.blasts!=null) payload.blasts.push(mc);
        }
        if (mc!=null) { mc.__step=mc.onEnterFrame;delete mc.onEnterFrame; }
        return mc;
    }
    private static function step(mc:MovieClip):Void {
        _root.帧计时器.当前帧数++;
        mc.__step();BulletQueueProcessor.processQueue();
    }
    private static function clear(b:MovieClip):Void {
        if (b._parent) b.removeMovieClip();
        if (blast._parent) blast.removeMovieClip();
        blast=null;cache=empty;
    }
    private static function depthCases():Void {
        var p:Object=props(17,0,75);
        var zs:Array=[0,40,-40];
        for (var i:Number=0;i<zs.length;i++) {
            target._x=510;target._y=target.Z轴坐标=depthBase+zs[i];
            shooter.自瞄中=true;
            WeaponFireCore.applyAimingLogic(shooter,"长枪",p,null);
            payload={count:0};
            var b:MovieClip=emit(p);
            check(b._parent===world && b.hitPoint>0 && b.area!=null,"grenade factory");
            if (b._parent!==world) return;
            for(var n:Number=1;n<=3 && b._parent && b._currentframe<3;n++) {
                step(b);
                trace("LauncherDepth dz="+zs[i]+" n="+n+" xyz="+b._x+","+b._y+","+b.Z轴坐标+" start="+p.shootZ);
                check(Math.abs(b.Z轴坐标-(depthBase+zs[i]*n/30))<0.1 && b._y<b.Z轴坐标,"projected depth n="+n);
            }
            check(n==4 && b._currentframe<3,"airborne for three movement steps");
            clear(b);
            shooter.自瞄中=false;
            WeaponFireCore.applyAimingLogic(shooter,"长枪",p,null);
            check(p.速度X==undefined && p.__tacticalDepth==null,"unlocked template");
        }
    }
    // AVM1 的 gotoAndPlay 先换帧，帧脚本在动作队列返回后执行。不得在同一栈移除母弹。
    private static function beginShot(row:Object):Void {
        place(row.x,row.h);payload={count:0,n:0};
        shell=emit(props(row.v,row.a,row.origin));
        while (shell._parent && shell._currentframe<3 && payload.n<64 && !payload.count) {
            step(shell);payload.n++;
        }
        payload.direct=target.hp<target.hp满血值;
        payload.lastFrame=shell._currentframe;
        payload.lastX=shell._x;
    }
    private static function endShot(row:Object):Void {
        var n:Number=payload.n;
        var direct:Boolean=payload.direct;
        var initial:Number=target.hp;
        if (blast._parent) {blast.gotoAndStop(3);step(blast);}
        var first:Boolean=target.hp<initial;
        var middle:Number=target.hp;
        if (blast._parent) {blast.gotoAndStop(14);step(blast);}
        var late:Boolean=target.hp<middle;
        var net:Number=target.hp满血值-target.hp;
        check(n>0 && n<64 && payload.count==1 && blast._parent!=null,"terminal v="+row.v+" a="+row.a+
            " n="+n+" frame="+payload.lastFrame+" x="+payload.lastX+" count="+payload.count);
        if (row.x==1300) check(Math.abs(payload.x-20*row.v)<1 && n==20,"ground "+row.v);
        if (row.gun=="reference" && row.x==250) check(direct && first && late && net>0,"three actual segments");
        trace("LauncherShot gun="+row.gun+" v="+row.v+" a="+row.a+" d="+row.d+" h="+row.h+" n="+n+
            " x="+payload.x+" count="+payload.count+" direct="+Number(direct)+" first="+Number(first)+
            " late="+Number(late)+" hp="+net);
        clear(shell);
    }
    private static function addAngles(gun:String,v:Number,a:Number,d:Number,h:Number,reach:Number,height:Number):Void {
        for (var da:Number=-5;da<=5;da++)
            rows.push({gun:gun,v:v,a:a+da,x:d-reach,h:h,origin:height,d:d});
    }
    private static function planDistance():Void {
        // 世界枪口取自受控主角站姿的隔离档实测，方向为右。横坐标因角色投影取整存在约半个单位误差。
        var guns:Array=[
            {id:"M79",base:13,next:19,fast:22,x:92.1,y:110.8,ux:79.6,uy:149.8,dx:89.2,dy:78.3},
            {id:"MGL",base:17,next:20,fast:24,x:76.2,y:99.6,ux:72.8,uy:127,dx:69.2,dy:70.7},
            {id:"CL",base:15,next:19,fast:24,x:101.8,y:104.6,ux:95,uy:140.3,dx:94.8,dy:66}];
        var speeds:Array=[13,15,17,19,20,22,24];
        for(var i:Number=0;i<speeds.length;i++) rows.push({v:speeds[i],a:0,x:1300,h:126,origin:85,gun:"reference",d:1300});
        rows.push({v:24,a:0,x:250,h:126,origin:85,gun:"reference",d:250});
        for(i=0;i<guns.length;i++) {
            var g:Object=guns[i];
            var values:Array=[g.base,g.next,g.fast];
            if (g.id=="MGL") {values.push(21);values.push(22);}
            for(var j:Number=0;j<values.length;j++) {
                var v:Number=values[j];
                addAngles(g.id,v,0,450,126,g.x,g.y);
                addAngles(g.id,v,0,600,126,g.x,g.y);
                addAngles(g.id,v,-30,600,126,g.ux,g.uy);
                addAngles(g.id,v,-30,650,126,g.ux,g.uy);
                addAngles(g.id,v,-30,750,126,g.ux,g.uy);
                addAngles(g.id,v,0,300,40,g.x,g.y);
                addAngles(g.id,v,30,300,40,g.dx,g.dy);
                if(j<2) {
                    addAngles(g.id,v,0,50,126,g.x,g.y);
                    addAngles(g.id,v,30,50,126,g.dx,g.dy);
                    addAngles(g.id,v,0,150,126,g.x,g.y);
                    addAngles(g.id,v,0,300,126,g.x,g.y);
                    addAngles(g.id,v,-30,700,126,g.ux,g.uy);
                    addAngles(g.id,v,-30,900,126,g.ux,g.uy);
                }
            }
        }
    }
    // #508 用 ID 56 的 a1 三次出弹（XFL 95/99/105）代表一轮，不运行随机 AI。
    // 目标只有一个，另两条来弹轨迹的起点向后错开，排除增加目标数带来的范围收益。
    private static var interceptCache:Object, incoming:Array, outbound:Array;
    private static var pressureSeed:Number;
    private static function offset(limit:Number):Number {
        pressureSeed=(pressureSeed*16807)%2147483647;
        return Math.floor(pressureSeed*(2*limit+1)/2147483647)-limit;
    }
    private static function schedule(row:Object):Array {
        var delays:Array=row.pattern=="one"?[0]:(row.pattern=="sync"?[0,0,0]:
            (row.pattern=="stagger"?[0,7,14]:(row.pattern=="sustain"?[0,5,10,15,20,25]:[])));
        if(row.pattern=="pair") delays=[0,0];
        if(row.pattern=="pairStagger") delays=[0,7];
        var times:Array=[0,4,10],xs:Array=[83.05,85.1,85.1],ys:Array=[73.65,75.65,74.65];
        var events:Array=[];
        pressureSeed=271+row.sample*1289;
        for(var i:Number=0;i<delays.length;i++) {
            for(var j:Number=0;j<3;j++) {
                var t:Number=delays[i]+times[j]+row.sample%12;
                if(events[t]==null) events[t]=[];
                events[t].push({x:target._x-xs[j]+30*(i%3),y:ys[j],angle:offset(4)});
            }
        }
        return events;
    }
    private static function incomingRound(e:Object):Void {
        var p:Object=props(25,e.angle,e.y);
        p.子弹种类="加强普通子弹";p.发射者=target._name;p.shootX=e.x;
        p.Z轴攻击范围=30;p.子弹威力=120;p.击倒率=5;p.伤害类型="破击";p.魔法伤害属性="人类";
        var shot:MovieClip=emit(p);
        if (shot._parent!==stock || !(shot.xmov<0)) check(false,"enemy round not live/left");
        incoming.push(shot);
    }
    private static function playerRound(row:Object):Void {
        var p:Object=props(row.v,row.a+offset(row.gl?5:(row.label=="M3"?4:3)),row.height);
        p.子弹种类=row.kind;
        if(!row.gl) p.Z轴攻击范围=50;
        if(row.kind=="重型火箭弹") {
            p.子弹威力=7200;p.伤害类型="破击";p.魔法伤害属性="巨体";
        } else if(row.kind=="反坦克导弹") p.子弹威力=10167;
        else if(row.kind=="单发火箭弹") p.子弹威力=row.label=="RPG7V2"?5800:3650;
        else if(row.label=="M3") p.子弹威力=2867;
        else if(!row.gl) p.子弹威力=2455;
        var shot:MovieClip=emit(p);
        var stockHp:Number=shot.hitPoint;
        if(shot._parent!==world || !(stockHp>0)) check(false,"missing pressure projectile "+row.kind);
        if(row.kind=="单发火箭弹" || row.kind=="火箭弹") {
            var requested:Number=row.kind=="单发火箭弹"?7:4;
            check(shot.子弹种类==row.kind && shot.baseAsset=="火箭弹" && shot.area!=null
                && stockHp==requested && shot.hitPointMax==requested,"rocket type, linkage and budget "+row.label);
        }
        if(row.hp>0) shot.hitPoint=shot.hitPointMax=row.hp;
        payload.stockHp=stockHp;
        outbound.push({mc:shot,initial:shot.hitPoint,contacts:0,terminal:false});
    }
    private static function runPressure(row:Object):Void {
        place(row.d-row.reach,126);
        target.方向="左";target.命中率=10000;target.伤害加成=0;
        shooter._x=-row.reach;
        incoming=[];outbound=[];
        var events:Array=schedule(row);
        pressureSeed=10007+row.sample*3253;
        payload={count:0,blasts:[],n:0,contacts:0,direct:0,intercepted:0};
        var started:Number=getTimer();
        // 敌方第一发相对我方为 -9..+2 帧；连续射击按 30 fps、每 7 帧一发近似。
        for (var t:Number=0;t<135;t++) {
            _root.帧计时器.当前帧数++;
            var i:Number,j:Number;
            if(outbound.length<row.rounds && t>=9) {
                // 复测四连点用游戏内实测出弹时刻，原回归仍保留等间隔对照。
                if(row.label=="M202live" ? (t==9 || t==18 || t==28 || t==38) : (t-9)%7==0) playerRound(row);
            }
            var current:Array=events[t];
            for (i=0;i<current.length;i++) incomingRound(current[i]);
            var living:Array=[];
            for (i=0;i<outbound.length;i++) {
                var r:Object=outbound[i],b:MovieClip=r.mc;
                if (r.terminal) continue;
                b.__step();
                living.push(b);
            }
            // 按左界排序，刷新当前帧扫描线。来弹仅与在途弹体碰撞。
            living.sort(function(x:Object,y:Object):Number{return x.aabbCollider.left-y.aabbCollider.left;});
            var c:Object={data:living,leftValues:[],rightValues:[],rightMaxValues:[]};
            var edge:Number=-Infinity;
            for(i=0;i<living.length;i++) {
                var bb:Object=living[i].aabbCollider;edge=Math.max(edge,bb.right);
                c.leftValues.push(bb.left);c.rightValues.push(bb.right);c.rightMaxValues.push(edge);
            }
            interceptCache=c;
            for (i=incoming.length-1;i>=0;i--) {
                var enemy:MovieClip=incoming[i];
                if(!enemy._parent || enemy._currentframe!=1 || enemy._x < -120) {
                    if(enemy._parent)enemy.removeMovieClip();
                    incoming.splice(i,1);
                } else enemy.__step();
            }
            var hpBefore:Number=target.hp;
            BulletQueueProcessor.processQueue();
            if (target.hp<hpBefore) payload.direct++;
            var remaining:Number=0;
            for (j=0;j<outbound.length;j++) {
                r=outbound[j];b=r.mc;
                if(r.terminal)continue;
                if(b.hitPoint!=undefined) r.contacts=r.initial-b.hitPoint;
                if (!b._parent || b._currentframe>=3 || b._killed===true) {
                    r.terminal=true;
                    payload.contacts+=r.contacts;
                    if (r.contacts>=r.initial) payload.intercepted++;
                } else remaining++;
            }
            if (outbound.length==row.rounds && remaining==0)break;
        }
        payload.ms=getTimer()-started;payload.n=t-9;
        for(var k:Number=0;k<incoming.length;k++) if(incoming[k]._parent)incoming[k].removeMovieClip();
        interceptCache=empty;
    }
    private static function gradePressure(row:Object):Void {
        var nFirst:Number=0,nLate:Number=0;
        for(var i:Number=0;i<payload.blasts.length;i++) {
            var mc:MovieClip=payload.blasts[i];
            var hp0:Number=target.hp;
            mc.gotoAndStop(3);step(mc);
            var hp1:Number=target.hp;
            mc.gotoAndStop(14);step(mc);
            if(hp1<hp0)nFirst++;
            else if(target.hp<hp1)nLate++;
            if(mc._parent)mc.removeMovieClip();
        }
        check(payload.count==row.rounds && payload.n<126,"pressure retirement "+row.label+" count="+payload.count+" n="+payload.n);
        if(row.pattern=="none")check(target.hp<target.hp满血值,"no-fire control "+row.label);
        var record:String="LauncherPressure label="+row.label+" pattern="+row.pattern+" sample="+row.sample+
            " budget="+payload.stockHp+" override="+row.hp+" rounds="+row.rounds+" contacts="+payload.contacts+
            " intercepted="+payload.intercepted+" direct="+payload.direct+" first="+nFirst+" lateOnly="+nLate+
            " hp="+(target.hp满血值-target.hp)+" n="+payload.n+" ms="+payload.ms+" blasts="+payload.count;
        if(tierRecords!=null) {
            tierRecords.push(record);
            if(row.sample==0) trace("LauncherTier "+row.label+" "+row.pattern+" override="+row.hp);
        } else trace(record);
        for(i=0;i<outbound.length;i++) if(outbound[i].mc._parent)outbound[i].mc.removeMovieClip();
        cache=empty;blast=null;
    }
    private static function batch(label:String,kind:String,v:Number,a:Number,d:Number,reach:Number,h:Number,count:Number,pattern:String,samples:Number,hp:Number):Void {
        for(var i:Number=0;i<samples;i++) rows.push({label:label,kind:kind,v:v,a:a,d:d,reach:reach,height:h,
            rounds:count,pattern:pattern,sample:i,hp:hp,gl:kind=="榴弹"});
    }
    private static function planPressure():Void {
        // 仅测普通弹幕的拦截下限，无枪口修正、无自动瞄准，弹道和触地仍由原生产链处理。
        var kinds:Array=["单发火箭弹","火箭弹","重型火箭弹","反坦克导弹","榴弹","榴弹"];
        var labels:Array=["RPG","M202","PF98A","NLAW","MGL","MGLflat"];
        var vx:Array=[20,20,30,20,20,20];
        var px:Array=[60,60,60,60,72.8,76.2],py:Array=[85,85,85,85,127,99.6];
        for(var k:Number=0;k<kinds.length;k++) {
            var a:Number=k==4?-30:0,d:Number=k==4?750:450,num:Number=k==1?4:1;
            batch(labels[k],kinds[k],vx[k],a,d,px[k],py[k],num,"none",7,0);
            if(k==0 || k==5) batch(labels[k],kinds[k],vx[k],a,d,px[k],py[k],num,"one",24,1);
            if(k==0 || k==5) batch(labels[k],kinds[k],vx[k],a,d,px[k],py[k],num,"one",100,0);
            if(k>=1 && k<=4) {
                if(k!=3) batch(labels[k],kinds[k],vx[k],a,d,px[k],py[k],num,"stagger",24,k==2?3:1);
                batch(labels[k],kinds[k],vx[k],a,d,px[k],py[k],num,"sync",100,0);
                batch(labels[k],kinds[k],vx[k],a,d,px[k],py[k],num,"stagger",100,0);
            }
            batch(labels[k],kinds[k],vx[k],a,d,px[k],py[k],num,"sustain",12,0);
        }
        batch("tandem","串联破甲火箭弹",40,0,450,60,85,1,"sync",36,0);
        batch("compact","普通火箭弹",15,0,450,60,85,1,"one",36,0);
    }
    // #508 单发与多发分档。旧值只覆盖冒烟检查后的本发实例，不修改共享配置。
    private static function planRocketTiers():Void {
        var patterns:Array=["pair","pairStagger","sync","stagger"];
        batch("RPG","单发火箭弹",20,0,450,60,85,1,"none",7,0);
        batch("RPG","单发火箭弹",20,0,450,60,85,1,"one",100,0);
        for(var i:Number=0;i<patterns.length;i++) {
            var mode:String=patterns[i];
            for(var j:Number=0;j<2;j++) {
                var oldHp:Number=j==0?4:0;
                batch("RPG","单发火箭弹",20,0,450,60,85,1,mode,100,oldHp);
                if(i>=2) {
                    batch("RPGstanding","单发火箭弹",20,0,450,78.5,105.1,1,mode,48,oldHp);
                    batch("RPG7V2","单发火箭弹",20,0,450,67.6,105.6,1,mode,48,oldHp);
                }
            }
            if(i>=2) {
                batch("PF98A","重型火箭弹",30,0,450,60,85,1,mode,100,0);
                batch("M202live","火箭弹",20,0,450,60,85,4,mode,100,0);
            }
        }
        batch("M3","火箭弹",20,0,450,60,85,1,"one",100,0);
        batch("RPG","单发火箭弹",20,0,450,60,85,1,"sustain",24,0);
    }
    private static function tick():Void {
        if(done)return;
        frames++;
        if(ready!=4) {
            if (frames>350) {check(false,"load timeout "+ready);finish();}
            return;
        }
        if(stepIndex==0) {
            setup();depthCases();
            if(failed>0) {finish();return;}
            if(tierRecords!=null) planRocketTiers();
            else {planDistance();planPressure();}
            trace("LauncherPlan samples="+rows.length);
        } else if(rows[stepIndex-1].pattern!=null) gradePressure(rows[stepIndex-1]);
        else endShot(rows[stepIndex-1]);
        if(stepIndex>=rows.length || failed>6) {finish();return;}
        var current:Object=rows[stepIndex++];
        if(current.pattern!=null) runPressure(current);
        else beginShot(current);
    }
    private static function finish():Void {
        if(done)return;done=true;
        var tc:Object=org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
        var dodge:Object=org.flashNight.arki.component.StatHandler.DodgeHandler;
        tc.acquireEnemyCache=saved.acquire;dodge.calculateDodgeState=saved.dodge;dodge.calcDodgeResult=saved.dodgeResult;
        BulletQueueProcessor.reset();BulletQueueProcessor.initialize();
        _root.gameworld=saved.world;_root.帧计时器=saved.clock;_root.暂停=saved.paused;_root.collisionLayer=saved.collision;
        _root.重力加速度=saved.gravity;_root.Xmin=saved.xmin;_root.Xmax=saved.xmax;_root.Ymin=saved.ymin;_root.Ymax=saved.ymax;
        _root.对象浅拷贝=saved.copy;_root.播放音效=saved.sound;_root.发布消息=saved.message;_root.效果=saved.fx;
        _root.子弹区域shoot传递=saved.shoot;DepthManager.instance=saved.depth;
        if(world._parent)world.removeMovieClip();if(stock._parent)stock.removeMovieClip();driver.removeMovieClip();
        // 只在专项跑完后分批写出，避免 CS6 为每次更新反复绘制整个输出面板。
        if(tierRecords!=null) {
            for(var index:Number=0;index<tierRecords.length;index+=16)
                trace(tierRecords.slice(index,index+16).join("\n"));
            tierRecords=null;
        }
        trace("LauncherBallisticsTest Tests Passed: "+passed);
        trace("LauncherBallisticsTest Tests Failed: "+failed);
        _root.launcherBallisticsComplete();
    }
}
