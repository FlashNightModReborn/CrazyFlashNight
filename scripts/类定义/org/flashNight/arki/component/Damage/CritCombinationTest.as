import org.flashNight.arki.component.Damage.*;
import org.flashNight.arki.component.Shield.*;
import org.flashNight.arki.component.StatHandler.*;
import org.flashNight.arki.component.Effect.*;
import org.flashNight.arki.bullet.BulletComponent.Init.*;
import org.flashNight.naki.RandomNumberEngine.*;

/** #413 / #607: deterministic real handler order, including the AS2 display queue. */
class org.flashNight.arki.component.Damage.CritCombinationTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var tape:Array;
    private static var cursor:Number;
    private static var draws:Number;
    private static var actor:Object;
    private static var victim:Object;
    private static var round:Object;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("Assertion Failed: " + label); }
    }

    private static function fire(power:Number, count:Number, crit:Boolean, state:String,
                                 hp:Number, def:Number, shield:Object, samples:Array,
                                 extra:Object):DamageResult {
        tape = samples;
        cursor = 0;
        var sh:Object = shield == null ? AdaptiveShield.createDormant("none") : shield;
        victim = {hp:hp, hp满血值:hp, 防御力:def, 等级:60, 重量:20, 懒闪避:0, man:{},
                  魔法抗性:{基础:0}, shield:sh, buffManager:{}};
        sh.setOwner(victim);
        actor = {hp:500,hp满血值:5000,伤害加成:0,_name:"critShooter"};
        var b:Object = {子弹威力:power, 固伤:0, 百分比伤害:0, 伤害类型:"物理", 是否为敌人:false,
            暴击:crit ? CritResolver.fromConfig("满血暴击") : null, hitTarget:victim, flags:count > 0 ? 66 : 64,
            霰弹值:count > 0 ? count : 1, 最小霰弹值:1, additionalEffectDamage:0,
            chainGroup:{shotgun:{hitCap:count}}, hitBehavior:{}};
        if (extra != null) {
            if (extra.weight > 0) victim.重量 = extra.weight;
            if (extra.lazy > 0) victim.懒闪避 = extra.lazy;
            if (extra.cap > 0) b.chainGroup.shotgun.hitCap = extra.cap;
            if (extra.type) b.伤害类型 = extra.type;
            if (extra.effects) { b.吸血 = 10; b.击溃 = 5; b.nanoToxic = 50; }
            if (extra.steal) b.吸血 = 10;
        }
        round = b;
        if (extra && extra.group) b.chainGroup = extra.group;
        b.damageManager = DamageManagerFactory.resolveForBullet(b);
        return DamageCalculator.calculateDamage(b,actor,victim,1,state);
    }

    private static function single():Void {
        var r:DamageResult = fire(1134,0,false,"未躲闪",711,169,null,[]);
        var direct:Number = r.totalDamageList[0];
        r = fire(1134,0,false,"过穿",711,169,null,[]);
        var over:Number = r.totalDamageList[0];
        r = fire(1134,0,true,"过穿",711,169,null,[]);
        trace("[CRIT607] direct="+direct+" over="+over+" criticalOver="+r.totalDamageList[0]+" left="+victim.hp);
        check(direct==725 && over==463 && victim.hp==16 && r.totalDamageList[0]==695 && r._dmgColorId==10 && (r._efFlags&64)!=0,"53 critical overpenetration");
        // 同一目标、同一支枪；第二发仍有满血条件，但目标只剩 16 HP。
        var host:Object=HitNumberBatchProcessor;
        host.clear();
        r.triggerDisplay(1,1,"first");
        r=DamageCalculator.calculateDamage(round,actor,victim,1,"未躲闪");
        r.triggerDisplay(1,1,"second");
        check(victim.hp==0 && host._values[0]==695 && host._values[1]==725 &&
            (host._packed[0]&64)!=0 && (host._packed[1]&64)==0,"53 second shot consumes only remaining HP");
        trace("[CRIT607_WIRE] "+host._values.join(",")+" packed="+host._packed.join(","));
        host.clear();
        r = fire(1134,0,true,"过穿",738,195,null,[]);
        check(victim.hp==114 && r.totalDamageList[0]==624,"second target");
        r = fire(1134,0,true,"躲闪",1066.5,169,null,[]);
        check(victim.hp===1066.5 && !DamageResult.hasActualHit(r),"fractional full HP after dodge");
        r = fire(100,0,true,"未躲闪",1066.5,300,AdaptiveShield.createRechargeable(1000,80,1,30),[]);
        check(victim.hp===1066.5 && DamageResult.hasActualHit(r) && (r._efFlags&320)==320,"absorbed critical retains HP");
        var inf:AdaptiveShield = AdaptiveShield.createTemporary(3000,Infinity,-1,"inf");
        r = fire(300,0,true,"未躲闪",5000,150,inf,[]);
        check(inf.getCapacity()==2800 && (r._efFlags&64)==0,"infinite shield suppresses critical");
        check(victim.魔法抗性.立场===30,"infinite stance limit");
        for(var i:Number=0;i<2;i++) {
            var s:AdaptiveShield=AdaptiveShield.createDormant("ice");
            s.addShield(Shield.createRechargeable(100,300,10,0,"ice"),i==1);
            s.absorbDamage(100,false,1);
            r=fire(300,0,true,"未躲闪",5000,150,s,[],{effects:true});
            check(s.isEmpty() && victim.hp==4400 && actor.hp==535 && !(victim.魔法抗性.立场>0),"empty single "+i);
            s.update(1);
            check(s.getStrength()==300 && victim.魔法抗性.立场==22.5,"recharged single "+i);
            s.consumeCapacity(100);
            check(s.isEmpty() && !(victim.魔法抗性.立场>0),"empty after extra drain "+i);
        }
    }

    private static function allocation():Void {
        var normal:Number=0, critical:Number=0;
        for(var mode:Number=0;mode<2;mode++) {
            var r:DamageResult=fire(300,10,mode==1,"未躲闪",250,150,AdaptiveShield.createRechargeable(1000,70,0,0),[],{cap:9});
            check(victim.hp==0 && r.actualScatterUsed==2 && r.finalScatterValue==8,"shielded admission "+mode);
            for(var mask:Number=0;mask<16;mask++) {
                var inputs:Array=[];
                var weight:Number=1;
                for(var j:Number=0;j<4;j++) {
                    var miss:Boolean=(mask&(1<<j))!=0;
                    inputs.push(miss ? 0.1 : 0.9);
                    weight*=miss ? 4 : 6;
                }
                r=fire(300,4,mode==1,"过穿",250,150,null,inputs);
                if (victim.hp==0) {
                    if (mode==0) normal+=weight;
                    else critical+=weight;
                }
                check(r.actualScatterUsed+r.finalScatterValue==4 && r.actualScatterUsed<=4,"attempt budget "+mask);
            }
        }
        trace("[CRIT413] ordinary="+normal+" critical="+critical);
        check(normal==8208 && critical==8208,"same-prefix lethality");
        r=fire(300,10,true,"未躲闪",250,150,AdaptiveShield.createRechargeable(1000,250,0,0),[],{type:"真伤"});
        check(r.actualScatterUsed==1 && victim.hp==0,"true damage bypass");
        r=fire(300,2,false,"躲闪",5000,150,AdaptiveShield.createRechargeable(1000,100,0,0),[0.1,0.35],{weight:30});
        check(r.actualScatterUsed==2 && r.scatterMissCount==1 && victim.hp==4930,"MISS does not add shield strength");
    }

    private static function wireChecks():Void {
        var host:Object=HitNumberBatchProcessor;
        host.clear();
        var r:DamageResult=fire(1134,3,true,"躲闪",300,150,null,[0.1],{cap:1});
        r.triggerDisplay(1,1,"critTarget");
        check(!DamageResult.hasActualHit(r) && host.getQueueLength()==1 && (host._packed[0]&1023)==512,"one attempt resolved MISS");
        host.clear();
        r=fire(1134,2,true,"过穿",5000,150,AdaptiveShield.createRechargeable(3000,800,1,30),[0.1,0.9]);
        r.triggerDisplay(1,1,"critTarget");
        check(host.getQueueLength()==2 && (host._packed[0]&1023)==320 && (host._packed[1]&1023)==512 && host._efShieldAbsorbs[0]==1134 && host._efShieldAbsorbs[1]==0,"zero damage mixed shield");
        host.clear();
        r=fire(1000,2,true,"过穿",5000,150,AdaptiveShield.createRechargeable(1000,100,0,0),[0.1,0.9],{effects:true});
        r.triggerDisplay(1,1,"critTarget");
        check(actor.hp==571 && victim.hp==4134 && host._values[0]==866 && host._efLifeSteals[0]==71 && host._efShieldAbsorbs[0]==150,"only effective hits share effects");
        check((host._packed[1]&1023)==512 && host._efLifeSteals[1]==0 && host._efShieldAbsorbs[1]==0,"no effect flags or values on MISS");
        trace("[CRIT_WIRE] "+host._values.join(",")+" packed="+host._packed.join(",")+" steal="+host._efLifeSteals.join(",")+" shield="+host._efShieldAbsorbs.join(","));
        host.clear();
        r=fire(1134,2,true,"过穿",5000,150,null,[0.2,0.8],{weight:60});
        r.triggerDisplay(1,1,"critTarget");
        check(((host._packed[0]>>18)&15)==8 && ((host._packed[1]>>18)&15)==10,"distinct bounce and penetration segments");
    }

    private static function boundaries():Void {
        // 同一入口先关闭常规挡拆；联弹在分段层只抽一次直感。
        var dodge:Object=DodgeHandler;
        var rng:Object=LinearCongruentialEngine.getInstance();
        var seed:Number=rng.captureState();
        rng.restoreState(0);
        var ds:String=dodge.calculateDodgeState({hp:5000,hp满血值:5000,防御力:150,懒闪避:1},false,
            {flags:66,子弹威力:5000,additionalEffectDamage:0});
        rng.restoreState(seed);
        check(ds=="未躲闪","no outer instant feel for chain");
        var r:DamageResult=fire(300,2,false,ds,5000,150,null,[0.99,0.99],{lazy:1});
        check(victim.hp==4600 && r.scatterNormalCount==2,"normal lane retained");
        r=fire(300,32,true,"过穿",250,150,null,[0.25,0.5,0.75],{weight:60});
        check(victim.hp==0 && r.actualScatterUsed>=1 && r.finalScatterValue+r.actualScatterUsed==32,"large batch aggregate limit");
        r=fire(300,4,true,"未躲闪",250,150,AdaptiveShield.createRechargeable(1000,70,0,0),[],{cap:1});
        check(victim.hp==20 && r.actualScatterUsed==1 && r.finalScatterValue==3,"coverage is binding");
        // 先预占覆盖额度，抵达致死段后未尝试的份额必须退回同一靶的穿刺账。
        var chain:Object=org.flashNight.arki.bullet.BulletComponent.Chain.ChainGroup;
        var group:Object={shotgun:{hitCap:4}, pierceRemaining:{}, takePierceSegments:chain.prototype.takePierceSegments};
        r=fire(300,4,true,"过穿",250,150,null,[0.9,0.9,0.1,0.1],{group:group});
        check(r.actualScatterUsed==2 && r.finalScatterValue==2 && cursor==2 &&
            group.pierceRemaining[victim.__dictUID]==6,"pierce charges attempts through lethal prefix only");
        r=fire(300,20,true,"过穿",250,150,null,[0.1,0.1,0.9,0.9]);
        check(victim.hp==0 && r.actualScatterUsed==4 && cursor==4 && r.finalScatterValue==16,
            "20 pellet shot still stops on actual lethal prefix");
        r=fire(300,32,true,"过穿",250,150,null,[0.5,0.5,0.5]);
        check(victim.hp==0 && r.actualScatterUsed==4 && r.scatterMissCount==2 &&
            r.scatterPenetrationCount==2 && r.finalScatterValue==28,"large batch consumes proportional prefix");
        r=fire(300,4,true,"未躲闪",250,150,AdaptiveShield.createRechargeable(10,280,0,0),[]);
        check(victim.hp==0 && r.actualScatterUsed==1,"thin shield capacity binds");
        var host:Object=HitNumberBatchProcessor;
        host.clear();
        r=fire(300,3,false,"未躲闪",10000,150,AdaptiveShield.createRechargeable(101,80,0,0),[]);
        r.triggerDisplay(1,1,"remainder");
        check(host._efShieldAbsorbs[0]+host._efShieldAbsorbs[1]+host._efShieldAbsorbs[2]==101,"shield remainder conserved");
        host.clear();
        r=fire(6,4,false,"未躲闪",5000,150,null,[],{steal:true});
        r.triggerDisplay(1,1,"steal");
        check(actor.hp==501 && host._efLifeSteals[0]==1 && host._efLifeSteals[3]==0 && (host._packed[3]&32)==0,"heal sum");
    }

    private static function templates():Void {
        var p:Object={伤害类型:"物理",stateFlags:0};
        var who:Object={暴击率:20};
        for(var n:Number=0;n<6;n++) {
            if (n==5) who.暴击率=0;
            BulletInitializer.inheritShooterAttributes(p,who);
            draws=0;
            if(typeof p.暴击=="function") p.暴击(p);
            check(draws==(n==5 ? 0 : 1),"bonus roll count "+n+" got="+draws);
        }
        who.暴击=CritResolver.fromConfig("满血暴击");
        BulletInitializer.inheritShooterAttributes(p,who);
        check(p.暴击===who.暴击,"inherit current legacy shooter");
        who.暴击=null;
        BulletInitializer.inheritShooterAttributes(p,who);
        check(!p.暴击,"no stale inherited crit");
    }

    // 用生产 RNG 和复用的参数对象，观察处理器耗时与段数。计时包含循环和池重置，
    // 不含碰撞、完整伤害工厂和渲染，不作为跨机器帧率门槛。
    private static function sampleCost():Void {
        var rng:Object=LinearCongruentialEngine.getInstance();
        var state:Number=rng.captureState();
        var handler:MultiShotDamageHandle=MultiShotDamageHandle.getInstance();
        var target:Object={hp:750,hp满血值:750,防御力:150,等级:60,重量:20,懒闪避:0,
            shield:AdaptiveShield.createRechargeable(1000,70,0,0)};
        var manager:Object={overlapRatio:1,dodgeState:"过穿"};
        var bullet:Object={flags:66,最小霰弹值:1,伤害类型:"物理",chainGroup:{shotgun:{hitCap:32}}};
        try {
            for (var j:Number=0;j<4;j++) {
                var n:Number=j==0 ? 4 : (j==1 ? 10 : (j==2 ? 20 : 32));
                rng.restoreState(413607);
                var attempts:Number=0, misses:Number=0;
                var start:Number=getTimer();
                for (var i:Number=0;i<500;i++) {
                    var result:DamageResult=DamageResult.getIMPACT_CHAIN();
                    result.deferChainDodgeState=true;
                    bullet.霰弹值=n;
                    target.损伤值=300;
                    handler.handleBulletDamage(bullet,null,target,manager,result);
                    attempts+=result.actualScatterUsed;
                    misses+=result.scatterMissCount;
                }
                var elapsed:Number=getTimer()-start;
                check(attempts>0 && attempts<=500*n && misses>=0 && misses<=attempts,"timed attempt budget "+n);
                trace("[CRIT_COST] n="+n+" runs=500 ms="+elapsed+" used="+attempts+" missed="+misses);
            }
        } finally {
            rng.restoreState(state);
        }
    }

    public static function runAllTests():Void {
        passed=failed=0;
        DamageManagerFactory.init();
        var pn:Object=PinkNoiseEngine.getInstance();
        var rng:Object=LinearCongruentialEngine.getInstance();
        var oldNoise:Function=pn.randomFluctuation, oldFloat:Function=rng.nextFloat, oldChance:Function=_root.成功率;
        var oldHost:Boolean=HitNumberBatchProcessor.isHostEnabled();
        try {
            pn.randomFluctuation=function():Number{return 1;};
            rng.nextFloat=function():Number{return CritCombinationTest.tape[CritCombinationTest.cursor++];};
            _root.成功率=function():Boolean{CritCombinationTest.draws++;return false;};
            HitNumberBatchProcessor.setHostEnabled(true);
            single();
            allocation();
            wireChecks();
            boundaries();
            templates();
        } finally {
            HitNumberBatchProcessor.clear();
            HitNumberBatchProcessor.setHostEnabled(oldHost);
            pn.randomFluctuation=oldNoise;
            rng.nextFloat=oldFloat;
            _root.成功率=oldChance;
        }
        sampleCost();
        trace("CritCombinationTest passed="+passed+" failed="+failed);
    }
}
