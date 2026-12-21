import org.flashNight.arki.bullet.BulletComponent.Chain.*;
import org.flashNight.arki.bullet.BulletComponent.Collider.*;
import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.render.ChainVisualBridge;
import org.flashNight.naki.RandomNumberEngine.*;

/** 单体标定：同出生 RNG、旧生产更新作 oracle、真实伤害链；不写存档。
 * 数据夹具由 runner 在编译前后对照当前两份霰弹 XML。特殊穿刺/非横向不纳入。 */
class org.flashNight.arki.bullet.BulletComponent.Chain.ShotgunCalibrationTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var seed:Number;
    private static var randomCalls:Number;
    private static var cases:Number;
    private static var oldHits:Number;
    private static var newHits:Number;
    private static var oldSegments:Number;
    private static var newSegments:Number;
    private static var oldDamage:Number;
    private static var newDamage:Number;
    private static var groundedCases:Number;
    private static var clipId:Number;
    private static var profileIndex:Number;
    private static var saved:Object;
    private static function check(ok:Boolean, name:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] ShotgunCalibrationTest: " + name); }
    }
    private static function profiles():Array {
        return [
            ["单管霰弹枪",8,16,50],
            ["DBHshotgun",15,6,30],
            ["雷明登870",7,10,15],
            ["勃朗宁725双管霰弹枪",12,17,15],
            ["雷明登870急速型",4,7,45],
            ["雷明登870警用型",8,10,30],
            ["XM1014",7,20,30],
            ["FNSLP半自动霰弹枪",8,20,15],
            ["白火铳",11,15,35],
            ["ZUX197",3,8,50],
            ["TTI Benelli M4",5,10,40],
            ["SPAS12",10,14,35],
            ["Jackhammer",8,20,30],
            ["TTI Gen 12",5,9,39],
            ["黄金QBZ",9,9,39],
            ["双管白火铳",13,12,39],
            ["黄金QBZ的Andy版",10,11,39],
            ["SHRAPNEL",10,11,39],
            ["AA12",5,10,40],
            ["杠杆式霰弹枪",7,10,15],
            ["Vepr12",5,10,40],
            ["超级矮子",8,30,30],
            ["HDBHshotgun",15,12,20],
            ["双管猎枪",9,11,20],
            ["Mossberg500",10,17,25],
            ["ASSKICKER",6,15,50],
            ["无枪托ZUX197",3,10,50],
            ["SPAS12-B2",20,14,35],
            ["Origin12",5,10,40],
            ["KHAOS 12",5,10,40],
            ["雷明登870双态型",8,10,30]
        ];
    }
    private static function randomOffset(span:Number):Number {
        seed=(seed*1664525+1013904223)|0;
        var unsigned:Number=seed<0 ? seed+4294967296 : seed;
        randomCalls++;
        return (unsigned/4294967296*2-1)*span;
    }
    private static function acquireClip(type:String):MovieClip {
        var zone:MovieClip=_root.gameworld.子弹区域;
        return zone.createEmptyMovieClip("calUnit"+(++clipId),zone.getNextHighestDepth());
    }
    private static function releaseClip(clip:MovieClip):Void { clip.removeMovieClip(); }
    private static function caps():Object {
        return {version:2,mode:"native",maxUnits:15360,
            styles:[{gunChainUnitLinkage:"单元体-普通子弹"}],
            gunChainPrefixes:["横向联弹"]};
    }
    private static function makeGroup(p:Array, marker:Number, nativeMode:Boolean, left:Boolean, muzzleY:Number):ChainGroup {
        var b:Object={子弹种类:"横向联弹-普通子弹",baseAsset:"横向联弹",flags:66,
            霰弹分配模式:marker,霰弹值:p[1],子弹散射度:p[2],xmov:left ? -p[3] : p[3],ymov:0,
            _x:0,_y:muzzleY==undefined ? -100 : muzzleY,_rotation:left ? 180 : 0,_xscale:100,_yscale:100,_alpha:100,_visible:true,
            Z轴坐标:1000000,stateFlags:0,子弹威力:300,最小霰弹值:1,固伤:0,百分比伤害:0,
            伤害类型:"物理",命中率:100,hitCount:0};
        b.removeMovieClip=function():Void { this.__chainDead=true; ChainUnitManager.removeGroup(this.chainGroup); };
        var g:ChainGroup=new ChainGroup(null,b,_root.联弹系统.横向联弹更新,_root.联弹系统.渲染组);
        b.chainGroup=g; g.isObject=true;
        g.盒x=-5; g.盒y=-5; g.盒宽=10; g.盒高=10;
        g.盒固有半宽=12.5; g.盒固有半高=12.5;
        if (nativeMode) ChainVisualBridge.reserveGroup(g);
        _root.联弹系统.横向联弹组装(g);
        return g;
    }
    private static function target(kind:Number):Object {
        var t:Object={hp:10000000,hp满血值:10000000,防御力:100,重量:38,等级:70,
            懒闪避:0,_x:0,_y:0,Z轴坐标:0,魔法抗性:{基础:20,冰:20},shieldAmount:0};
        if (kind==1) { t.防御力=300; t.shieldAmount=17; }
        if (kind==2) { t.hp=97; t.hp满血值=97; t.防御力=1200; }
        if (kind==3) t.懒闪避=5;
        t.shield={owner:t,absorbDamage:function(d:Number,bypass:Boolean,n:Number):Number {
            var remain:Number=d-this.owner.shieldAmount*n;
            return remain>0 ? remain : 0;
        }};
        return t;
    }
    /** 只冻结外部伤害波动。段内 RNG 用真实引擎相同 seed，核对消费后的状态。 */
    private static function measure(g:ChainGroup, cap:Number, hit:Boolean, kind:Number, rngSeed:Number):Object {
        var b:Object=g.bullet;
        var sc:Number=b.霰弹值;
        if (!hit) return {segments:0,damage:0,rng:rngSeed};
        var t:Object=target(kind); var initialHp:Number=t.hp;
        var rng:LinearCongruentialEngine=LinearCongruentialEngine.getInstance();
        rng.restoreState(rngSeed);
        b.flags=kind==3 ? 2 : 66;
        b.伤害类型=kind==3 ? "魔法" : "物理"; b.魔法伤害属性="冰";
        b.damageManager=DamageManagerFactory.resolveForBullet(b);
        if (g.shotgun!=null) g.shotgun.hitCap=cap;
        // 同一首接触的影子窗口；恢复夹具，不提交视觉删弹，供其他独立目标样本复用。
        b.霰弹值=-((sc<<16)|sc);
        var result:DamageResult=DamageCalculator.calculateDamage(b,{伤害加成:0},t,1,kind==1 ? "躲闪" : "未躲闪");
        var output:Object={segments:result.actualScatterUsed,damage:initialHp-t.hp,rng:rng.captureState()};
        if (kind==0) check(output.damage==225*output.segments,"controlled physical damage stays 225 per effective segment");
        b.霰弹值=sc; b.flags=66; b.伤害类型="物理";
        return output;
    }
    private static function sampleCoverage(g:ChainGroup):Void {
        var box:AABBCollider=new AABBCollider(0,0,0,0);
        box.updateFromChainObject(g.bullet);
        g.shotCoverage.sample(g,box);
    }
    private static function compareContact(old:ChainGroup, current:ChainGroup, area:Object, kind:Number, label:String):Void {
        var box:AABBCollider=new AABBCollider(0,0,0,0);
        box.updateFromChainObject(old.bullet);
        var oldHit:Boolean=box.right>area.left && box.left<area.right && box.bottom>area.top && box.top<area.bottom;
        if (!current.__removed) sampleCoverage(current);
        var cap:Number=current.__removed ? 0 : current.shotgun.calculateCap(current,area,0);
        var newHit:Boolean=cap>0;
        cases++;
        if (current.__removed) {
            // 旧保底单元已经触地的历史幽灵不纳入时间衰减等价；新模式必须自然退休。
            groundedCases++;
            check(!newHit && current.bullet.__chainDead, label+" naturally retired physical group");
            return;
        }
        var count:Number=current.单元体列表.length;
        if (newHit) {
            check(cap>=1 && cap<=count,label+" valid contact respects live budget");
            var tau:Number=current.shotCoverage.contactDist/(Math.abs(current.bullet.xmov)+10);
            var kineticCeil:Number=tau>6 ? Math.max(1,Math.round(count/(1+0.09*(tau-6)))) : count;
            check(cap<=kineticCeil,label+" kinetic(tau) upper bound");
            if (!(current.shotCoverage.contactDist<100) && current.shotCoverage.birthCount>1)
                check(cap<current.shotCoverage.birthCount,label+" contactDist>=100 reserves one");
        }
        // 对横向实枪的每颗实际弹心单独投影，不能漏掉任何已穿入目标的弹丸。
        var units:Array=current.单元体列表;
        for(var i:Number=0;i<units.length;i++) {
            var u:ChainUnitData=units[i];
            if (current.aggregate) ChainUnitManager.materializeUnit(current,u);
            var px:Number=current.bullet._x+current.ma*u.x+current.mc2*u.y;
            var py:Number=current.bullet._y+current.mb*u.x+current.md*u.y;
            if(px>area.left && px<area.right && py>area.top && py<area.bottom) {
                check(newHit,label+" actual pellet center obtains a judgment"); break;
            }
        }
        var rs:Number=2718281+cases*7919;
        var a:Object=measure(old,old.bullet.霰弹值,oldHit,kind,rs);
        var b:Object=measure(current,cap,newHit,kind,rs);
        if (newHit===oldHit && (cap===old.bullet.霰弹值 || !newHit)) {
            check(a.segments===b.segments && a.damage===b.damage && a.rng===b.rng,label+" equal cap retains real damage, shield, dodge and RNG");
        } else check(b.segments >= 0 && b.segments <= cap,label+" candidate limits actual accepted segments");
        if (oldHit) oldHits++; if (newHit) newHits++;
        oldSegments+=a.segments; newSegments+=b.segments;
        oldDamage+=a.damage; newDamage+=b.damage;
    }
    private static function matrixProfile(pi:Number):Void {
        var list:Array=profiles();
        ChainVisualBridge.configure(caps());
            var p:Array=list[pi];
            for (var si:Number=0;si<8;si++) {
                for (var mode:Number=0;mode<2;mode++) {
                    for (var ground:Number=0;ground<2;ground++) {
                        var birthSeed:Number=(137+si*271828183)|0;
                        seed=birthSeed; randomCalls=0;
                        var old:ChainGroup=makeGroup(p,0,false,(si&1)==1);
                        var oldCalls:Number=randomCalls,oldSeed:Number=seed;
                        seed=birthSeed; randomCalls=0;
                        var current:ChainGroup=makeGroup(p,1,mode==1,(si&1)==1);
                        check(randomCalls===oldCalls && seed===oldSeed,p[0]+" no extra birth RNG");
                        if (ground==1) { old.bullet.Z轴坐标=0; current.bullet.Z轴坐标=0; }
                        var rangeTicks:Number=(900/p[3])|0;
                        for (var tick:Number=0;tick<rangeTicks+1;tick++) {
                            if (tick>0) {
                                _root.帧计时器.当前帧数++;
                                old.bullet._x+=old.bullet.xmov;
                                current.bullet._x+=current.bullet.xmov;
                                _root.联弹系统.横向联弹更新(old);
                                if (!current.__removed) _root.联弹系统.横向联弹更新(current);
                            }
                            if (tick!=0 && tick!=2 && tick!=5 && tick!=8 && tick!=12
                                && tick!=14 && tick!=20 && tick!=25 && tick!=rangeTicks) continue;
                            if (!current.__removed) {
                                check(current.单元体列表.length>=1 && current.单元体列表.length<=p[1],p[0]+" live unit count bounded tick "+tick);
                                if (!ground) check(current.单元体列表.length===p[1] && current.bullet.霰弹值===p[1],p[0]+" keeps all real pellets airborne tick "+tick);
                            }
                            var x:Number=old.bullet._x;
                            var label:String=p[0]+" seed="+si+" native="+mode+" ground="+ground+" tick="+tick;
                            // 真实沙袋宽高及其脚底；另外覆盖窄目标和上下偏移。
                            compareContact(old,current,{left:x-27.96993256,right:x+27.96993256,top:-158.8,bottom:1.01407166},0,label+" bag");
                            compareContact(old,current,{left:x-6,right:x+6,top:-112,bottom:-88},1,label+" narrow dodge shield");
                            compareContact(old,current,{left:x-15,right:x+15,top:-180,bottom:-150},2,label+" upper low hp");
                            compareContact(old,current,{left:x-15,right:x+15,top:-50,bottom:-20},3,label+" lower magic lazy dodge");
                        }
                        ChainUnitManager.removeGroup(old); ChainUnitManager.removeGroup(current);
                        ChainVisualBridge.flush();
                        check(ChainVisualBridge.getStats().reserved==0 && ChainVisualBridge.getStats().groups==0,p[0]+" no reference visual ownership");
                    }
                }
            }
    }
    private static function reportMatrix():Void {
        var list:Array=profiles();
        check(cases>0 && newHits>oldHits && oldDamage>0 && newDamage>0,"new real-pellet contacts and both damage paths exercised");
        trace("[SHOTGUN_CALIBRATION] profiles="+list.length+" seeds=8 modes=2 groundModes=2 ages=rangeBounded targets=4 cases="+cases
            +" naturalRetireCases="+groundedCases+" oldHits="+oldHits+" newHits="+newHits
            +" oldSegments="+oldSegments+" newSegments="+newSegments+" oldDamage="+oldDamage+" newDamage="+newDamage);
    }
    /** 使用同一发实际展开的无改件 Mossberg500。沙袋沿用本矩阵的场景尺寸；
     * 女王为 things2 站立帧 Symbol 75 的 25×25 矩形、实例变换及默认 450cm（257%）。
     * 固定近缘距离、枪口高度、Z 和高血无闪避目标，以免起射向与体型混杂。 */
    private static function mossbergCoverage():Void {
        var profile:Array;
        var weaponProfiles:Array = profiles();
        for (var pi:Number = 0; pi < weaponProfiles.length; pi++) {
            if (weaponProfiles[pi][0] == "Mossberg500") profile = weaponProfiles[pi];
        }
        var bagSum:Number = 0, queenSum:Number = 0, widerPairs:Number = 0;
        var rearHits:Number = 0, samples:Number = 0;
        for (var side:Number = 0; side < 2; side++) {
            for (var sample:Number = 0; sample < 16; sample++) {
                seed = (137 + sample * 271828183) | 0;
                var g:ChainGroup = makeGroup(profile, 1, side == 1, side == 1, -140);
                for (var tick:Number = 0; tick < 8; tick++) {
                    _root.帧计时器.当前帧数++;
                    g.bullet._x += g.bullet.xmov;
                    _root.联弹系统.横向联弹更新(g);
                }
                var x:Number = g.bullet._x;
                var bagWidth:Number = 55.93986512;
                var queenWidth:Number = 25 * 2.11715698242188 * 2.57;
                var bag:Object = {left:side == 0 ? x : x - bagWidth, right:side == 0 ? x + bagWidth : x,
                    top:-158.8, bottom:1.01407166};
                var queen:Object = {left:side == 0 ? x : x - queenWidth, right:side == 0 ? x + queenWidth : x,
                    top:-126.5 * 2.57, bottom:(25 * 5.48248291015625 - 126.5) * 2.57};
                sampleCoverage(g);
                var bagCap:Number = g.shotgun.calculateCap(g, bag, 0);
                var queenCap:Number = g.shotgun.calculateCap(g, queen, 0);
                check(bagCap > 0 && bagCap <= queenCap && queenCap == 9, "same-range queen covers at least the bag and reserves one");
                var bagHit:Object = measure(g, bagCap, true, 0, 9137);
                var queenHit:Object = measure(g, queenCap, true, 0, 9137);
                bagSum += bagHit.segments; queenSum += queenHit.segments; samples++;
                if (bagHit.segments < queenHit.segments) widerPairs++;

                // 提交前排消费，按现役规则尾删弹丸；下一帧轮到另一个真实扣血目标。
                g.bullet.霰弹值 -= queenHit.segments;
                ChainUnitManager.commitShotgunBudget(g);
                g.bullet._x += g.bullet.xmov;
                _root.帧计时器.当前帧数++;
                _root.联弹系统.横向联弹更新(g);
                var rear:Object = {left:g.bullet._x - 20, right:g.bullet._x + 20, top:-350, bottom:30};
                sampleCoverage(g);
                var rearCap:Number = g.shotgun.calculateCap(g, rear, 0);
                var rearHit:Object = measure(g, rearCap, rearCap > 0, 0, 9137);
                if (rearHit.segments == 1 && rearHit.damage > 0) rearHits++;
                ChainUnitManager.removeGroup(g);
            }
        }
        check(widerPairs > 0 && queenSum > bagSum, "Mossberg500 larger hitbox gains real segments in paired shots");
        check(rearHits == samples, "Mossberg500 allocated rear segment produces positive damage");
        trace("[SHOTGUN_MOSSBERG_COVERAGE] samples="+samples+" bag="+bagSum+" queen="+queenSum+" widerPairs="+widerPairs+" rear="+rearHits);
    }
    private static function curveAndBudget():Void {
        var p:Array=["SPAS12",10,14,35]; seed=19471;
        var g:ChainGroup=makeGroup(p,1,true,false);
        var chokeProfile:Array=["SPAS12_Choke",10,4.2,40.25]; seed=19471;
        var cg:ChainGroup=makeGroup(chokeProfile,1,true,false);
        var prevCap:Number=10;
        var capAt490:Number=0, chokeCapAt483:Number=0;
        var output:String="";
        for (var tick:Number=0;tick<15;tick++) {
            if (tick>0) {
                _root.帧计时器.当前帧数++;
                g.bullet._x+=35; _root.联弹系统.横向联弹更新(g);
                cg.bullet._x+=40.25; _root.联弹系统.横向联弹更新(cg);
            }
            if (tick==2 || tick==5 || tick==8 || tick==12 || tick==14) {
                var bx:Number=g.bullet._x;
                var bag:Object={left:bx-27.96993256,right:bx+27.96993256,top:-158.8,bottom:1.01407166};
                sampleCoverage(g);
                var bagCap:Number=g.shotgun.calculateCap(g,bag,0);
                check(bagCap>=1 && bagCap<=prevCap,"SPAS12 monotonic curve tick "+tick);
                if (tick==2) check(bagCap==10,"SPAS12 point-blank 70px full ten segments");
                if (tick>=5) check(bagCap<=9,"SPAS12 >=175px reserves crowd segment");
                prevCap=bagCap;
                if (tick==12) {
                    var cbx:Number=cg.bullet._x;
                    var cbag:Object={left:cbx-27.96993256,right:cbx+27.96993256,top:-158.8,bottom:1.01407166};
                    sampleCoverage(cg);
                    chokeCapAt483=cg.shotgun.calculateCap(cg,cbag,0);
                }
                if (tick==14) {
                    capAt490=bagCap;
                    check(chokeCapAt483>capAt490,"choke (-70% diff, +15% vel) strictly improves ~490px SPAS12 bag segments");
                }
                output+=(output=="" ? "" : ",")+(tick*35)+":"+bagCap;
            }
        }
        var x:Number=g.bullet._x;
        sampleCoverage(g);
        var area:Object={left:x-30,right:x+30,top:-10000,bottom:10000};
        check(g.bullet.霰弹值==10 && g.单元体列表.length==10,"actual birth budget survives flight");
        var spentTargets:Number=0;
        while (g.bullet.霰弹值>0 && spentTargets<10) {
            var remainBefore:Number=g.bullet.霰弹值;
            var target:Object={dispatcher:{}};
            check(g.shotgun.prepareContact(g,target,area,0) && g.shotgun.hitCap>=1 && g.shotgun.hitCap<=remainBefore,
                "distant distinct target bounded by kinetic cap and remaining budget");
            var usedCap:Number=g.shotgun.hitCap;
            var r:Object=measure(g,usedCap,true,0,12345+spentTargets);
            check(r.segments==usedCap,"distant actual damage consumes exact hitCap");
            g.bullet.霰弹值-=r.segments;
            ChainUnitManager.commitShotgunBudget(g);
            check(!g.shotgun.prepareContact(g,target,area,0),"same numeric target cannot retry");
            spentTargets++;
        }
        check(g.bullet.霰弹值==0 && spentTargets>=2,"finite shared budget drains cleanly across distinct targets");
        check(!g.shotgun.prepareContact(g,{dispatcher:{}},area,0),"exhausted distinct target rejected by finite shared budget");
        ChainUnitManager.removeGroup(cg);
        ChainUnitManager.removeGroup(g);
        trace("[SHOTGUN_SPAS12_CURVE] distance:segments="+output+" choke490="+chokeCapAt483+" base490="+capAt490);
        // 异常变速/负推进保留真实弹数与正向累计路程，仍不增加显示对象。
        seed=5191; g=makeGroup(p,1,true,false);
        var expectedTravel:Number=0;
        for (tick=0;tick<20;tick++) {
            if (tick==5) { g.bullet.xmov=-17; }
            if (tick==11) { g.bullet.xmov=27; }
            g.bullet._x+=g.bullet.xmov;
            expectedTravel+=Math.abs(g.bullet.xmov);
            _root.联弹系统.横向联弹更新(g);
            check(g.shotCoverage.travel===expectedTravel && g.单元体列表.length==10 && g.bullet.霰弹值==10,
                "reversal keeps real pellets and scalar travel "+tick);
        }
        ChainUnitManager.removeGroup(g);
    }
    public static function stepMatrix():Void {
        trace("[SHOTGUN_CALIBRATION_BATCH] profile="+profileIndex+" cases="+cases);
        try {
            matrixProfile(profileIndex);
            profileIndex++;
            if (profileIndex==profiles().length) finish(true);
        } catch (error) {
            check(false,"runtime exception profile="+profileIndex+" cases="+cases+" error="+error);
            finish(false);
        }
    }
    private static function finish(success:Boolean):Void {
        delete _root.gameworld.onEnterFrame;
        if (success) {
            try { reportMatrix(); curveAndBudget(); mossbergCoverage(); }
            catch (error) { check(false,"curve exception "+error); }
        }
        ChainVisualBridge.disconnect();
        var manager:Object=ChainUnitManager;
        manager.acquireUnit=saved.acquire; manager.releaseUnit=saved.release;
        saved.noise.randomFluctuation=saved.fluctuation; saved.rng.restoreState(saved.rngState);
        _root.随机偏移=saved.random; _root.帧计时器=saved.timer;
        var world:MovieClip=_root.gameworld; _root.gameworld=saved.world; world.removeMovieClip();
        AABBCollider.zoneFrame=-1; saved=null;
        trace("ShotgunCalibrationTest Tests Passed: "+passed);
        trace("ShotgunCalibrationTest Tests Failed: "+failed);
        _root.shotgunCalibrationComplete();
    }
    public static function runAllTests():Void {
        passed=0; failed=0; cases=0; groundedCases=0; oldHits=0; newHits=0;
        oldSegments=0; newSegments=0; oldDamage=0; newDamage=0; clipId=0; profileIndex=0;
        var manager:Object=ChainUnitManager;
        var noise:Object=PinkNoiseEngine.getInstance();
        var rng:LinearCongruentialEngine=LinearCongruentialEngine.getInstance();
        saved={world:_root.gameworld,timer:_root.帧计时器,random:_root.随机偏移,
            acquire:manager.acquireUnit,release:manager.releaseUnit,
            noise:noise,fluctuation:noise.randomFluctuation,rng:rng,rngState:rng.captureState()};
        var world:MovieClip=_root.createEmptyMovieClip("shotgunCalibrationWorld",76546);
        world.createEmptyMovieClip("子弹区域",1); _root.gameworld=world; _root.帧计时器={当前帧数:1};
        AABBCollider.zoneFrame=-1;
        _root.随机偏移=randomOffset; manager.acquireUnit=acquireClip; manager.releaseUnit=releaseClip;
        noise.randomFluctuation=function():Number { return 1; };
        DamageManagerFactory.init();
        world.onEnterFrame=function():Void {
            org.flashNight.arki.bullet.BulletComponent.Chain.ShotgunCalibrationTest.stepMatrix();
        };
    }
}
