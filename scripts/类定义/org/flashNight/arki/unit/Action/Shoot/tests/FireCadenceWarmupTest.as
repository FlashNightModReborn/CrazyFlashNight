import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.Action.Shoot.tests.FireCadenceWarmupProvider;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.FireEventComponent;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

/** Native AVM1 integration asset; isolated MovieClips and projectile exit, no formal weapon data. */
class org.flashNight.arki.unit.Action.Shoot.tests.FireCadenceWarmupTest {
    private static var passed:Number, failed:Number, serial:Number;
    private static var unit:MovieClip;
    private static var provider:Object;
    private static var shots:Array, intervals:Array;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++; else {failed++;trace("[TEST_FAIL] FireCadenceWarmupTest: "+label);}
    }
    private static function near(actual:Number, expected:Number):Boolean {
        return (actual-actual)==0 && Math.abs(actual-expected)<0.000001;
    }
    private static function capture(props:Object):Void {
        shots.push(_root.server.gameFrame);
        intervals.push(props.发射间隔毫秒);
    }
    private static function tick(count:Number, pause:Boolean):Void {
        _root.暂停=(pause===true);
        for(var i:Number=0;i<count;i++) {
            _root.server.currentFrame++;
            _root.帧计时器.当前帧数=_root.server.currentFrame;
            _root.server.gameFrameAdvanced=(_root.暂停!==true);
            if(_root.server.gameFrameAdvanced)_root.server.gameFrame++;
            EventBus.getInstance().publish1("frameUpdate",_root.server.currentFrame);
            EnhancedCooldownWheel.I().tick();
        }
    }
    private static function start():Void {
        unit.动作A=true;
        ShootCore.startShooting(unit,unit.man,ShootCore.primaryParams);
    }
    private static function release():Void {
        provider.stopAt(_root.server.gameFrame);
        unit.动作A=false;
        ShootCore.cleanup(unit,true);
    }
    private static function fixture(mode:String):Void {
        if(unit!=null){ShootCore.cleanup(unit);unit.removeMovieClip();}
        _root.server={currentFrame:0,gameFrame:0,gameFrameAdvanced:false};
        _root.帧计时器={当前帧数:0};_root.暂停=false;
        EnhancedCooldownWheel.I().reset();shots=[];intervals=[];
        unit=_root.createEmptyMovieClip("__cadenceWarmup"+(++serial),_root.getNextHighestDepth());
        _root.控制目标=unit._name;
        unit.hp=100;unit.攻击模式="长枪";unit.状态="长枪站立";unit.Z轴坐标=0;
        unit.动作A=unit.动作B=false;unit.被动技能={枪械师:{启用:false,等级:10}};
        unit.长枪={name:"isolated-warmup",value:{shot:0,level:1}};
        unit.长枪属性={capacity:1000,interval:200,split:1,diffusion:1,singleshoot:false};
        unit.长枪弹匣容量=1000;
        unit.dispatcher=new EventDispatcher();
        unit.dispatcher.subscribe("processShot",FireEventComponent.processShot,unit);
        unit.长枪射击=WeaponFireCore.LONG_GUN_SHOOT;
        var man:MovieClip=unit.createEmptyMovieClip("man",1);
        man.射击许可标签=true;man.换弹标签=false;man.是否单发=false;man.射击速度=200;man.剩余弹匣数=10;
        man.gotoAndPlay=function(label:String):Void {this.lastLabel=label;};
        var holder:MovieClip=man.createEmptyMovieClip("muzzleHolder",1);
        var muzzle:MovieClip=holder.createEmptyMovieClip("muzzle",1);
        man.枪={枪:{装扮:{枪口位置:muzzle}}};
        man.子弹属性={子弹种类:"warmup-probe",霰弹值:1,ammoCost:1,子弹速度:30,子弹威力:100,
            站立子弹散射度:1,移动子弹散射度:2};
        var lane:Object=ShootCore.getCadence(unit,ShootCore.primaryParams);
        provider=new FireCadenceWarmupProvider(lane,unit.长枪,"长枪",mode);
        check(ShootCore.setIntervalProvider(unit,ShootCore.primaryParams,unit.长枪,provider),"installs legal equipment provider");
    }
    private static function continuous():Void {
        for(var kind:Number=0;kind<2;kind++) {
            fixture(kind==0?"time":"shots");start();
            check(shots.length==1&&intervals[0]==200&&provider.heat==0,"first shot immediately starts cold at300RPM");
            tick(180,false);
            check(provider.heat==60&&intervals[intervals.length-1]==100,"warmup reaches600RPM");
            check(unit.长枪.value.shot==shots.length&&provider.lastCount==shots.length,"exact successful shot count and ammo");
            var ideal:Number=0;
            for(var i:Number=0;i<shots.length;i++) {
                check(shots[i]==Math.ceil(ideal/1000000),"dynamic cumulative Never-Early deadline "+kind+"/"+i);
                ideal+=Math.ceil(intervals[i]*30000);
            }
            check(unit.man.射击速度==200&&unit.长枪属性.interval==200,"warmup never overwrites base attributes");
        }
    }
    private static function pauseReloadAndFailure():Void {
        fixture("time");start();tick(120,false);release();
        var before:Number=shots.length;var stopped:Number=_root.server.gameFrame;
        tick(60,true);
        check(_root.server.gameFrame==stopped&&provider.heat==60&&shots.length==before,"pause advances neither active clock nor warmup decay");
        tick(30,false);provider.stopAt(_root.server.gameFrame);
        check(provider.stoppedAt==stopped,"repeated stop cannot postpone idle decay");start();
        check(provider.heat==30&&shots.length==before+1&&near(intervals[intervals.length-1],12000/90),
            "resume retains half heat after30 effective idle frames");
        var lane:Object=ShootCore.getCadence(unit,ShootCore.primaryParams);
        var due:Number=lane.manualDue;
        provider.stopAt(_root.server.gameFrame);ShootCore.stopForReload(unit);
        unit.man.换弹标签=true;unit.man.换弹标签=false;start();
        check(shots.length==before+1&&lane.manualDue==due,"reload interruption retains positive rate budget");
        tick(10,false);start();
        check(provider.heat==20&&near(intervals[intervals.length-1],150),"reload stop decays only equipment heat");
        var oldHeat:Number=provider.heat;var oldCount:Number=provider.lastCount;var oldFrame:Number=provider.lastFrame;
        var original:Function=unit.长枪射击;
        unit.长枪射击=function():Boolean {
            FireCadenceWarmupTest.provider.stopAt(_root.server.gameFrame);
            return false;
        };
        tick(20,false);
        check(provider.heat==oldHeat&&provider.lastCount==oldCount&&provider.lastFrame==oldFrame,
            "failed shot never commits warmup progress");
        check(!lane.busy&&!lane.phase.candidateValid&&unit.keepshooting==null,"failed shot retires its candidate and continuation");
        unit.长枪射击=original;
    }
    private static function equipmentAndMovieClipIdentity():Void {
        fixture("time");start();tick(30,false);
        unit.man.射击速度=160;tick(7,false);
        check(near(intervals[intervals.length-1],160*60/(60+provider.heat)),"base/form correction is applied before warmup");
        var oldProvider:Object=provider;var lane:Object=ShootCore.getCadence(unit,ShootCore.primaryParams);
        release();var due:Number=lane.manualDue;var before:Number=shots.length;
        unit.长枪={name:"replacement",value:{shot:0,level:1}};
        provider=new FireCadenceWarmupProvider(lane,unit.长枪,"长枪","time");
        ShootCore.setIntervalProvider(unit,ShootCore.primaryParams,unit.长枪,provider);
        start();check(shots.length==before,"new equipment cannot escape old positive cooldown");
        tick(due-_root.server.gameFrame,false);start();
        check(provider.heat==0&&provider.lastCount==1&&intervals[intervals.length-1]==160,"new equipment starts its own cold state");
        check(isNaN(oldProvider.evaluate(unit,"长枪",160,_root.server.gameFrame,oldProvider.lastCount+1)),"old equipment provider is rejected");
        var oldUnit:MovieClip=unit;oldProvider=provider;ShootCore.cleanup(unit);unit.removeMovieClip();serial--;
        fixture("time");
        check(oldUnit===unit,"identity test uses actual same-path MovieClip rebinding");
        check(isNaN(oldProvider.evaluate(oldUnit,"长枪",200,0,oldProvider.lastCount+1)),
            "old ordinary lane identity cannot mutate replacement MovieClip");
    }
    private static function committedCleanup():Void {
        fixture("time");var original:Function=provider.committed;
        provider.committed=function(core:Object,weaponType:String,gameFrame:Number,count:Number,intervalMs:Number):Void {
            original.call(this,core,weaponType,gameFrame,count,intervalMs);
            this.stopAt(gameFrame);ShootCore.cleanup(core,true);
        };
        start();var lane:Object=ShootCore.getCadence(unit,ShootCore.primaryParams);
        check(shots.length==1&&lane.lastFrame==0&&lane.due==6&&lane.manualDue==6,"committed cleanup retains successful cold-shot budget");
        check(!unit.主手射击中&&EnhancedCooldownWheel.I().getActiveTaskCount()==0,"committed cleanup leaves no resurrected continuation or recoil");
        tick(120,false);check(shots.length==1,"outer stack cannot revive a stopped provider");
    }
    private static function directAfterEquipmentSwap():Void {
        fixture("time");
        var notices:Object = {count:0};
        var oldWeapon:Object = unit.长枪;
        var oldProvider:Object = {
            evaluate:function(core:Object, slot:String, base:Number):Number {return base;},
            committed:function():Void {notices.count++;}
        };
        check(ShootCore.setIntervalProvider(unit,ShootCore.primaryParams,oldWeapon,oldProvider),"old provider installs");
        start();
        unit.动作A=false;ShootCore.cleanup(unit,true);tick(6,false);
        unit.长枪={name:"direct-replacement",value:{shot:0,level:1}};
        var man:MovieClip=unit.man;
        check(WeaponFireCore.executeShot(unit,"长枪",man.枪.枪.装扮.枪口位置,man.子弹属性),
            "direct replacement shot consumes its own cadence budget");
        var lane:Object=ShootCore.getCadence(unit,ShootCore.primaryParams);
        check(notices.count==1&&oldWeapon.value.shot==1&&unit.长枪.value.shot==1,
            "direct replacement shot debits only the replacement and cannot notify the old provider");
        check(lane.provider==null&&lane.providerWeapon==null&&lane.manualDue==12,
            "obsolete provider is cleared while the positive channel budget remains");
    }
    public static function runAllTests():Void {
        passed=failed=serial=0;unit=null;
        var saved:Object={server:_root.server,clock:_root.帧计时器,pause:_root.暂停,world:_root.gameworld,
            control:_root.控制目标,save:_root.存档系统,ui:_root.玩家信息界面,sound:_root.soundEffectManager,
            bullet:_root.子弹区域shoot传递};
        _root.gameworld=_root;_root.存档系统={};_root.玩家信息界面={玩家必要信息界面:{}};
        _root.soundEffectManager={playSound:function():Void {}};_root.子弹区域shoot传递=capture;
        try {continuous();pauseReloadAndFailure();equipmentAndMovieClipIdentity();committedCleanup();directAfterEquipmentSwap();}
        catch(error){check(false,"unexpected native exception: "+error);}
        finally {
            if(unit!=null){ShootCore.cleanup(unit);unit.removeMovieClip();unit=null;}
            EnhancedCooldownWheel.I().reset();
            _root.server=saved.server;_root.帧计时器=saved.clock;_root.暂停=saved.pause;_root.gameworld=saved.world;
            _root.控制目标=saved.control;_root.存档系统=saved.save;_root.玩家信息界面=saved.ui;
            _root.soundEffectManager=saved.sound;_root.子弹区域shoot传递=saved.bullet;
        }
        trace("--- FireCadenceWarmupTest: "+passed+"/"+(passed+failed)+" passed, "+failed+" failed ---");
    }
}
