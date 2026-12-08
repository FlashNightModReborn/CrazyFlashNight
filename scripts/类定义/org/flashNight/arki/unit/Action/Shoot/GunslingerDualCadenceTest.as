import org.flashNight.arki.unit.Action.Shoot.*;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.FireEventComponent;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

/** 真实 AVM1/生产双枪入口/时间轮/弹药提交；隔离动画、库存与弹体出口，不接触玩家存档。 */
class org.flashNight.arki.unit.Action.Shoot.GunslingerDualCadenceTest {
    private static var passed:Number, failed:Number, frame:Number, serial:Number;
    private static var shots:Array, stamps:Array, caseName:String;
    private static var active:MovieClip;

    private static function check(ok:Boolean, message:String):Void {
        if(ok) passed++; else {failed++; trace("[TEST_FAIL] GunslingerDualCadenceTest: "+caseName+" "+message);}
    }
    private static function near(actual:Number, expected:Number):Boolean {
        return !isNaN(actual) && Math.abs(actual-expected)<0.000001;
    }
    private static function capture(props:Object):Void {
        var side:Number=props.子弹种类=="off-probe"?1:0;
        shots[side].push(_root.server.gameFrame);stamps[side].push(props.发射间隔毫秒);
    }
    private static function start(side:Number):Void {
        active[side==0?"动作A":"动作B"]=true;
        active.man[side==0?"主手开始射击":"副手开始射击"]();
    }
    private static function release(side:Number):Void {active[side==0?"动作A":"动作B"]=false;}
    private static function ticks(count:Number):Void {
        while(count-- > 0) {
            frame++;_root.帧计时器.当前帧数=frame;
            _root.server.currentFrame=frame;
            _root.server.gameFrameAdvanced=(_root.暂停 !== true);
            if(_root.server.gameFrameAdvanced) _root.server.gameFrame++;
            EventBus.getInstance().publish1("frameUpdate",frame);
            EnhancedCooldownWheel.I().tick();
            if(active.动作A) active.man.主手开始射击();
            if(active.动作B) active.man.副手开始射击();
        }
    }
    private static function weaponData(side:Number, semi:Boolean):Object {
        return {capacity:100,interval:side==0?600:1200,singleshoot:semi,clipname:"probe-magazine",split:1,
            diffusion:1,sound:"",muzzle:"",bullet:side==0?"main-probe":"off-probe",velocity:30,
            bullethit:"",power:100,bulletsize:50,impact:5,targethit:""};
    }
    private static function fixture(level:Number, mainSemi:Boolean, offSemi:Boolean, enabled:Boolean, preserveClock:Boolean, capturePeriods:Array):Void {
        if(!preserveClock) {
            _root.server={currentFrame:0,gameFrame:0,gameFrameAdvanced:false};
            EnhancedCooldownWheel.I().reset();frame=0;
        }
        shots=[[],[]];stamps=[[],[]];
        var u:MovieClip=_root.createEmptyMovieClip("__gunslingerCadence"+(++serial),_root.getNextHighestDepth());
        active=u;_root.控制目标=u._name;
        u.攻击模式="双枪";u.状态="双枪站立";u.hp=100;u.Z轴坐标=0;
        u.动作A=u.动作B=u.动作C=false;u.主手射击中=u.副手射击中=false;
        u.手枪={name:"main-probe",value:{shot:0,level:1}};
        u.手枪2={name:"off-probe",value:{shot:0,level:1}};
        u.手枪弹匣容量=u.手枪2弹匣容量=100;
        u.手枪属性=weaponData(0,mainSemi);u.手枪2属性=weaponData(1,offSemi);
        if (capturePeriods != null) {
            u.手枪属性.interval=capturePeriods[0];
            u.手枪2属性.interval=capturePeriods[1];
        }
        u.被动技能={枪械师:{启用:enabled,等级:level}};
        u.dispatcher=new EventDispatcher();u.dispatcher.subscribe("processShot",FireEventComponent.processShot,u);
        u.手枪射击=WeaponFireCore.PISTOL_SHOOT;u.手枪2射击=WeaponFireCore.PISTOL2_SHOOT;
        var m:MovieClip=u.createEmptyMovieClip("man",1);
        m.gotoAndPlay=function(label:String):Void {this.lastLabel=label;};
        m.射击许可标签=true;m.枪={枪:{装扮:{枪口位置:{}}}};m.枪2={枪:{装扮:{枪口位置:{}}}};
        ShootInitCore.initWeaponSystem(m,u,{weaponType:"双枪",isDualGun:true,
            mainWeaponData:u.手枪属性,subWeaponData:u.手枪2属性,extraParams:{}});
    }
    private static function finish():Void {
        trace("[GUNSLINGER_CADENCE] case="+caseName+" main="+shots[0].join(",")+" off="+shots[1].join(",")
            +" mainMs="+stamps[0].join(",")+" offMs="+stamps[1].join(","));
        check(active.手枪.value.shot==shots[0].length&&active.手枪2.value.shot==shots[1].length,
            "each captured shot consumes exactly one round in its own hand");
        ShootCore.cleanup(active);
        check(EnhancedCooldownWheel.I().getActiveTaskCount()==0,"cleanup retires both hands' timers");
        removeMovieClip(active);active=null;EnhancedCooldownWheel.I().reset();
    }
    private static function testTapToHold(spec:Object, side:Number):Void {
        caseName="level"+spec.level+"-"+(side==0?"main":"off")+"-tap-to-hold";
        fixture(spec.level,true,true,true);
        var tapTicks:Number=spec.tapTicks[side],holdTicks:Number=spec.holdTicks[side];
        var tapMs:Number=spec.tapMs[side],holdMs:Number=spec.holdMs[side];
        start(side);
        check(shots[side].length==1&&near(stamps[side][0],tapMs),"initial press carries current-level tap interval");
        for(var press:Number=1;press<3;press++) {
            release(side);ticks(tapTicks-1);start(side);
            check(shots[side].length==press,"repeated press cannot fire one tick before tap cooldown");
            ticks(1);
            check(shots[side].length==press+1&&shots[side][press]==press*tapTicks,
                "repeated press fires exactly at its current-level boundary");
            check(near(stamps[side][press],tapMs),"every fresh press carries the current-level tap interval");
        }
        ticks(holdTicks-1);
        check(shots[side].length==3,"tap-to-hold cannot use an earlier full-level first continuation");
        ticks(1);
        check(shots[side].length==4&&shots[side][3]==2*tapTicks+holdTicks,"tap-to-hold uses the same hold interval as later shots");
        check(near(stamps[side][3],holdMs),"held continuation carries current-level hold interval");
        release(side);ticks(holdTicks+2);
        check(shots[side].length==4&&shots[1-side].length==0,"release stops continuation without firing the other hand");
        check(EnhancedCooldownWheel.I().getActiveTaskCount()==0,"released dual gunslinger retires poll without cleanup");
        finish();
    }
    private static function testHoldToTap(spec:Object, side:Number):Void {
        caseName="level"+spec.level+"-"+(side==0?"main":"off")+"-hold-to-tap";
        fixture(spec.level,true,true,true);
        var tapTicks:Number=spec.tapTicks[side],holdTicks:Number=spec.holdTicks[side];
        var tapMs:Number=spec.tapMs[side],holdMs:Number=spec.holdMs[side];
        start(side);ticks(holdTicks-1);
        check(shots[side].length==1,"first held gap cannot run at full-level speed");
        var secondHeldFrame:Number=Math.ceil(2*spec.holdUnits[side]/1000000);
        ticks(1);ticks(secondHeldFrame-holdTicks);
        check(shots[side].length==3&&shots[side][1]==holdTicks&&shots[side][2]==secondHeldFrame,
            "continuous held shots follow cumulative Never-Early deadlines for this level");
        check(near(stamps[side][1],holdMs)&&near(stamps[side][2],holdMs),"both held shots publish the level-aware interval");
        release(side);ticks(tapTicks-1);start(side);
        check(shots[side].length==3,"release-and-repress still respects the last shot's tap cooldown");
        ticks(1);
        check(shots[side].length==4&&shots[side][3]==secondHeldFrame+tapTicks,"hold-to-tap rearms at the tap boundary");
        check(near(stamps[side][3],tapMs),"hold-to-tap changes the bullet interval back to tap");
        ticks(holdTicks);
        check(shots[side].length==5&&shots[side][4]==secondHeldFrame+tapTicks+holdTicks,"repress-and-hold resumes the current-level hold cadence");
        release(side);ticks(holdTicks+2);
        check(shots[side].length==5&&shots[1-side].length==0,"released chain stays retired and other hand stays idle");
        finish();
    }
    private static function testMixed(spec:Object, semiSide:Number):Void {
        caseName="level"+spec.level+"-mixed-semi-"+(semiSide==0?"main":"off");
        fixture(spec.level,semiSide==0,semiSide==1,true);start(0);start(1);ticks(108);
        for(var side:Number=0;side<2;side++) {
            // Independent fixed-domain oracle: level-10 primary is 22.5 frames, not a repeated 23-frame delay.
            var units:Number=side==semiSide?spec.holdUnits[side]:(side==0?18000000:36000000);
            var expected:Number=Math.floor(108*1000000/units)+1;
            check(shots[side].length==expected,"mixed hand "+side+" keeps its independent firing count");
            for(var i:Number=0;i<shots[side].length;i++) {
                check(shots[side][i]==Math.ceil(i*units/1000000),"mixed hand "+side+" has no extra or early shot "+i);
                var ms:Number=side==semiSide?(i==0?spec.tapMs[side]:spec.holdMs[side]):(side==0?600:1200);
                check(near(stamps[side][i],ms),"mixed hand "+side+" publishes its own interval "+i);
            }
        }
        release(0);release(1);ticks(60);finish();
    }
    private static function testHeldHandoff(spec:Object, side:Number):Void {
        caseName = "held-handoff-" + side;
        fixture(spec.level, true, true, true);
        start(side);
        ticks(5);
        ShootCore.cleanup(active, true);
        ticks(spec.holdTicks[side] - 6);
        check(shots[side].length == 1, "handoff keeps original lane deadline");
        ticks(1);
        check(shots[side].length == 2 && near(stamps[side][1], spec.holdMs[side])
            && shots[1 - side].length == 0, "resumed hand alone emits with its hold interval");
        release(side); ticks(spec.tapTicks[side]); start(side);
        check(shots[side].length == 3 && near(stamps[side][2], spec.tapMs[side]), "released hand returns to tap interval");
        finish();
    }

    private static function testLateReleasePollSameMovieClipPath(side:Number):Void {
        caseName="same-path-late-release-poll-"+side;
        fixture(10,true,true,true);start(side);
        var params:Object=side==0?ShootCore.primaryParams:ShootCore.secondaryParams;
        var oldOwner:Object=ShootCore.getCadence(active,params);
        var oldUnit:MovieClip=active;
        var pollProp:String="_gunslingerReleasePoll_"+params.taskName;
        var chainProp:String="_gunslingerChain_"+params.taskName;
        check(oldOwner.releasePollId!=null,"old owner has an actual registered release poll");
        removeMovieClip(active);serial--;
        // Keep the actual wheel and clock alive: this is MovieClip replacement, not a timer reset.
        fixture(10,true,true,true,true);start(side);
        var fresh:Object=ShootCore.getCadence(active,params);
        var freshPoll:Number=active[pollProp];var freshChain:Number=active[chainProp];
        var expectedHold:Number=side==0?23:45;var expectedTap:Number=side==0?16:31;
        check(oldUnit===active,"old reference actually rebinds to the same-path replacement MovieClip");
        check(fresh!==oldOwner&&freshPoll!=null&&freshChain!=null&&freshPoll!=oldOwner.releasePollId,
            "replacement owns a distinct lane and distinct live poll/chain IDs");
        active[params.actionFlagName]=false;
        ShootCore._pollGunslingerRelease(oldUnit,pollProp,chainProp,params.actionFlagName,oldOwner);
        check(oldOwner.releasePollId==null&&active[pollProp]===freshPoll&&active[chainProp]===freshChain
            &&fresh.lastFrame==0&&fresh.manualDue==expectedTap&&fresh.due==expectedHold,
            "late old poll retires itself without clearing any replacement gate or task");
        active[params.actionFlagName]=true;ticks(expectedHold);
        check(shots[side].length==2&&shots[side][0]==0&&shots[side][1]==expectedHold,
            "replacement continuation still fires at its exact held deadline");
        release(side);ticks(expectedHold+2);
        check(shots[side].length==2&&active[pollProp]==null&&active[chainProp]==null
            &&fresh.releasePollId==null&&shots[1-side].length==0,
            "replacement's own poll remains live and correctly handles its later release");
        finish();
    }

    private static function testDisabled():Void {
        caseName="disabled-ordinary-semi";fixture(1,true,true,false);start(0);start(1);ticks(90);
        check(shots[0].length==1&&shots[1].length==1,"disabled skill does not enable held semi-auto fire");
        check(stamps[0][0]==600&&stamps[1][0]==1200,"disabled skill retains both base intervals");
        release(0);release(1);ticks(2);start(0);start(1);
        check(shots[0].length==2&&shots[1].length==2,"disabled skill still accepts separate presses");
        release(0);release(1);ticks(60);finish();
    }
    private static function testNativeCapture():Void {
        caseName="dual-75-80";
        fixture(1,false,false,false,false,[75,80]);
        var probe:Object=_root.attachFireCadenceProbe(active,caseName,"continuous",["keepshooting","keepshooting2"]);
        check(probe!=null,"native observer attached to both hands");
        if (probe!=null) {
            start(0);start(1);ticks(120);probe.detach();
            check(shots[0].length==54&&shots[1].length==51,"75/80 ms each retain their exact successful count, including frame zero");
            for (var side:Number=0;side<2;side++) {
                var units:Number=side==0?2250000:2400000;
                for (var i:Number=0;i<shots[side].length;i++) {
                    check(shots[side][i]==Math.ceil(i*units/1000000),"native dual cumulative deadline "+side+"/"+i);
                }
            }
        }
        finish();
    }
    public static function runAllTests(captureNative:Boolean):Void {
        passed=failed=serial=0;
        var saved:Object={world:_root.gameworld,control:_root.控制目标,pause:_root.暂停,clock:_root.帧计时器,server:_root.server,save:_root.存档系统,
            ui:_root.玩家信息界面,sound:_root.soundEffectManager,bullet:_root.子弹区域shoot传递,inventory:_root.物品栏,
            contain:ItemUtil.singleContain,total:ItemUtil.getTotal,submit:ItemUtil.singleSubmit};
        _root.gameworld=_root;_root.暂停=false;_root.帧计时器={当前帧数:0};_root.存档系统={};
        _root.玩家信息界面={玩家必要信息界面:{}};_root.soundEffectManager={playSound:function():Void {}};
        _root.物品栏={背包:{getIndexes:function():Array {return [];}}};_root.子弹区域shoot传递=capture;
        ItemUtil.singleContain=function(name:String,amount:Number):Object {return {};};
        ItemUtil.getTotal=function(name:String):Number {return 10;};
        ItemUtil.singleSubmit=function(name:String,amount:Number):Boolean {return true;};
        // 独立预期表：主手基础 600ms、副手 1200ms；tick 为 30fps 调度后的最早可接受时刻。
        var levels:Array=[
            {level:1,tapMs:[600,1200],holdMs:[900,1800],tapTicks:[18,36],holdTicks:[27,54],holdUnits:[27000000,54000000]},
            {level:5,tapMs:[560,1120],holdMs:[833.333333333333,1666.666666666667],tapTicks:[17,34],holdTicks:[25,50],holdUnits:[25000000,50000000]},
            {level:10,tapMs:[510,1020],holdMs:[750,1500],tapTicks:[16,31],holdTicks:[23,45],holdUnits:[22500000,45000000]}
        ];
        try {
            for(var l:Number=0;l<levels.length;l++)for(var side:Number=0;side<2;side++) {
                testTapToHold(levels[l],side);testHoldToTap(levels[l],side);testMixed(levels[l],side);
            }
            testHeldHandoff(levels[2], 0); testHeldHandoff(levels[2], 1);
            testLateReleasePollSameMovieClipPath(0);testLateReleasePollSameMovieClipPath(1);
            testDisabled();
            if(captureNative===true)testNativeCapture();
        }catch(error){check(false,"unexpected exception: "+error);if(active!=null)finish();}
        EnhancedCooldownWheel.I().reset();
        _root.gameworld=saved.world;_root.控制目标=saved.control;_root.暂停=saved.pause;_root.帧计时器=saved.clock;_root.server=saved.server;_root.存档系统=saved.save;
        _root.玩家信息界面=saved.ui;_root.soundEffectManager=saved.sound;_root.子弹区域shoot传递=saved.bullet;_root.物品栏=saved.inventory;
        ItemUtil.singleContain=saved.contain;ItemUtil.getTotal=saved.total;ItemUtil.singleSubmit=saved.submit;
        trace("--- GunslingerDualCadenceTest: "+passed+"/"+(passed+failed)+" passed, "+failed+" failed ---");
    }
}
