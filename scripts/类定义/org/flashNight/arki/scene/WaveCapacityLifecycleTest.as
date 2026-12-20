import org.flashNight.arki.scene.*;
import org.flashNight.arki.unit.UnitComponent.Deinitializer.*;
import org.flashNight.arki.unit.UnitComponent.Initializer.*;
import org.flashNight.aven.Coordinator.*;
import org.flashNight.neur.Event.*;
import org.flashNight.arki.weather.*;

/** 原生 MC/EventCoordinator + 生产生成/死亡/退役。素材加载为显示端口；全关卡另验。 */
class org.flashNight.arki.scene.WaveCapacityLifecycleTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var world:MovieClip;
    private static var sp:WaveSpawner;
    private static var wheel:WaveSpawnWheel;
    private static var info:StageInfo;
    private static var facts:Object;
    private static var saved:Object;
    private static var clock:MovieClip;
    private static var phase:Number;
    private static var oldTicket:Object;
    private static var ROOT_KEYS:Array = ["gameworld","server","暂停","控制目标","同伴数","敌人函数","主角函数",
        "敌人动作","加载游戏世界人物","发布消息","获得翻译","最上层发布文字提示","计算难度等级","难度等级",
        "Xmin","Xmax","Ymin","Ymax","经验值计算","主角是否升级","最大等级","等级","经验值","add2map","__waveSpawnDiagnostics","发布物资变更消息"];

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++;
        else { failed++;trace("WaveCapacityLifecycleTest FAIL: "+label); }
    }
    private static function destroyFixture():Void {
        if(sp!=null)sp.close();
        if(world!=null){WaveSpawnLedger.retireWorld(world);world.removeMovieClip();}
        world=null;sp=null;
    }
    private static function unit(name:String, init:Object, player:Boolean):MovieClip {
        var u:MovieClip=world.createEmptyMovieClip(name,world.getNextHighestDepth());
        for(var key:String in init)u[key]=init[key];
        u.hp=100;u.hp满血值=100;u.__dmOwner={};u.兵种="capacity-test";u.状态="站立";
        u.man=u.createEmptyMovieClip("man",0);
        u.人物文字信息={};u.新版人物文字信息={};u.最小经验值=1;u.最大经验值=2;u.等级=1;
        u.已加经验值=false;
        u.用户ID=null;u.已删除=false;
        var fixtureFacts:Object=facts;
        u.击倒呐喊=function():Void {};
        u.随机掉钱=function():Void { fixtureFacts.coins++; };
        u.掉落物判定=function():Void { fixtureFacts.drops++; };
        u.计算经验值=player?_root.主角函数.计算经验值:_root.敌人函数.计算经验值;
        u.死亡检测=player?_root.主角函数.死亡检测:_root.敌人函数.死亡检测;
        u.unitAI={destroy:function():Void { fixtureFacts.ai++; }};
        u.dispatcher=new EventDispatcher();
        var initializer:Object=org.flashNight.arki.unit.UnitComponent.Initializer.ComponentInitializer;
        EventCoordinator.addUnloadCallback(u,initializer.unloadUnit(u,{confirmUnload:function():Void {}},u.__dmOwner));
        return u;
    }
    private static function fixture(cap:Number, entries:Array):Void {
        destroyFixture();
        facts={births:[],xp:0,drops:0,coins:0,corpses:0,ai:0,failures:0,empty:false,player:false};
        _root.暂停=false;
        world=_root.createEmptyMovieClip("__waveCapacityWorld",_root.getNextHighestDepth());
        _root.gameworld=world;
        world.dispatcher=new EventDispatcher();
        var map:MovieClip=world.createEmptyMovieClip("地图",0);
        map.僵尸型敌人总个数=0;map.僵尸型敌人场上实际人数=0;map.友军场上实际人数=0;
        var sceneApi:Object=org.flashNight.arki.scene.SceneManager;
        var managerApi:Object=org.flashNight.arki.scene.StageManager;
        var spApi:Object=org.flashNight.arki.scene.WaveSpawner;
        var wheelApi:Object=org.flashNight.arki.scene.WaveSpawnWheel;
        sceneApi.instance={gameworld:world};
        managerApi.instance={gameworld:world,currentStage:0,isActive:true,isFinished:false,isFailed:false,
            environment:{},spawnPoints:[],clearStage:function():Void {},
            failStage:function():Void {this.isFailed=true;WaveCapacityLifecycleTest.facts.failures++;WaveCapacityLifecycleTest.sp.close();}};
        spApi.instance=null;wheelApi.instance=null;
        sp=WaveSpawner.getInstance();wheel=WaveSpawnWheel.getInstance();
        info=new StageInfo({BasicInformation:{Environment:{},PlayerX:0,PlayerY:250,AllyQuantityMax:cap},
            Instances:null,Lights:{},SpawnPoint:null,Pickups:null,Wave:{SubWave:[]},Event:[],Trigger:[],TimePoolRef:[]});
        info.waveInfo=[[{Duration:0,FinishRequirement:-1}].concat(entries)];
        _root.加载游戏世界人物=function(id:String,name:String,depth:Number,init:Object):MovieClip {
            if(WaveCapacityLifecycleTest.facts.empty)return null;
            var born:MovieClip=WaveCapacityLifecycleTest.unit(name,init,WaveCapacityLifecycleTest.facts.player);
            WaveCapacityLifecycleTest.facts.births.push(born);
            return born;
        };
        sp.init(info);
    }
    private static function entry(side:Boolean, quantity:Number, name:String):Object {
        return {Attribute:{兵种名:"test",名字:name,是否为敌人:side},Parameters:{},TriggerEvent:{},
            Quantity:quantity,Interval:100,Delay:0,Level:1,SpawnIndex:"left"};
    }
    private static function spawn(index:Number, quantity:Number):Boolean {
        return sp.spawn(info.waveInfo[0][index].Attribute,index,0,quantity,0);
    }
    private static function coreTests():Void {
        fixture(1,[entry(false,2,"ally"),entry(true,1,"enemy")]);
        check(spawn(1,2),"real MovieClip admitted");
        check(!spawn(1,1)&&world.__waveSpawnLedger.allies==1,"shared cap blocks without consuming alive");
        check(spawn(2,1)&&world.地图.僵尸型敌人场上实际人数==1,"hostile capacity remains independent");
        var ally:MovieClip=facts.births[0];ally.是否为敌人=true;ally.产生源="wrong";
        StaticDeinitializer.deInitializeUnit(ally);
        check(world.__waveSpawnLedger.allies==0&&world.地图.友军场上实际人数==0,"living retreat uses original ownership");
        StaticDeinitializer.deInitializeUnit(ally);
        check(facts.ai==1&&spawn(1,1),"repeat retirement harmless and finite replacement admitted");

        fixture(0,[entry(true,2,"enemy")]);spawn(1,2);
        var enemy:MovieClip=facts.births[0];enemy.hp=0;
        enemy.死亡检测({remainMovie:true});enemy.死亡检测({});
        check(facts.xp==1&&facts.drops==1&&facts.coins==1,"enemy reward/drop source executes once");
        check(facts.ai==1&&facts.corpses==0&&world[enemy._name]===enemy,"remainMovie ends business while retaining display");
        check(world.地图.僵尸型敌人场上实际人数==0&&world.地图.僵尸型敌人总个数==1,"alive releases without deleting unspawned quota");
        spawn(1,1);enemy=facts.births[1];enemy.hp=0;
        StaticDeinitializer.deInitializeUnit(enemy);
        check(facts.xp==2&&facts.corpses==0&&world.地图.僵尸型敌人总个数==0,"zero-HP deinit does not start another corpse/remove");

        fixture(1,[entry(false,1,"playerAlly")]);facts.player=true;spawn(1,1);
        ally=facts.births[0];ally.hp=0;ally.死亡检测({remainMovie:true});ally.死亡检测({});
        check(world.__waveSpawnLedger.allies==0&&facts.ai==1,"real player-template death releases and retires once");
        check(facts.xp==0&&world[ally._name]===ally,"friendly player template rewards none and keeps requested display");

        fixture(1,[entry(false,1,"failing")]);facts.empty=true;
        var ledger:Object=world.__waveSpawnLedger;
        check(!spawn(1,1)&&facts.failures==1,"empty loader result takes explicit fail-safe");
        check(ledger.allies==0&&ledger.reserved==0&&ledger.committed==0,"failed birth leaves no alive or reservation");

        fixture(1,[entry(false,1,"oldBody")]);spawn(1,1);
        var old:MovieClip=facts.births[0],successor:MovieClip=unit("nextBody",{是否为敌人:false},false);
        check(_root.敌人函数.转移波次容量(old,successor),"noCount successor owns original ticket");
        check(_root.敌人函数.转移波次容量(old,successor)&&facts.failures==0&&world.__waveSpawnLedger.allies==1,"duplicate transfer is a no-op");
        var impostor:MovieClip=unit("notSuccessor",{是否为敌人:false},false);
        check(!_root.敌人函数.转移波次容量(old,impostor)&&facts.failures==0&&impostor.__waveSpawnTicket==undefined,"released ticket cannot be stolen or fail stage");
        old.hp=0;old.死亡检测({noCount:true,noCorpse:true,remainMovie:true});
        check(world.__waveSpawnLedger.allies==1,"old body retirement cannot release successor");
        successor.hp=0;successor.死亡检测({remainMovie:true});
        check(world.__waveSpawnLedger.allies==0,"successor settles one shared capacity");

        fixture(0,[entry(true,1,"oldBody")]);spawn(1,1);old=facts.births[0];
        successor=unit("alreadyDead",{是否为敌人:true,产生源:"地图"},false);successor.hp=0;
        successor.死亡检测({remainMovie:true});
        check(_root.敌人函数.转移波次容量(old,successor)&&world.地图.僵尸型敌人总个数==0,"initialized successor that already retired settles terminal handoff");

        fixture(0,[entry(true,1,"late")]);spawn(1,1);old=facts.births[0];
        sp.close();sp.init(info);
        check(!_root.敌人函数.转移波次容量(old,null)&&facts.failures==0&&sp.isActive,"stale generation never fails new schedule");
        fixture(0,[entry(true,1,"bad")]);spawn(1,1);old=facts.births[0];
        check(!_root.敌人函数.转移波次容量(old,null)&&facts.failures==1,"current missing successor still fails stage");

        fixture(0,[entry(true,1,"pending")]);
        var actor:MovieClip=unit("eventActor",{是否为敌人:true,产生源:"地图"},false);actor.hp=0;
        actor.死亡检测({remainMovie:true});
        check(world.地图.僵尸型敌人总个数==1,"unregistered actor cannot decrement pending ordinary wave");
        spawn(1,1);enemy=facts.births[0];enemy.hp=0;WaveSpawnLedger.retireWorld(world);
        StaticDeinitializer.deInitializeUnit(enemy);
        check(facts.xp==1,"teardown does not add a second death reward");

        fixture(1,[entry(false,3,"mixedAlly"),entry(true,2,"mixedEnemy")]);
        wheel.minHeapTick();
        check(facts.births.length==3&&world.__waveSpawnLedger.allies==1,"real wheel honors cap and progresses mixed finite tasks");
        var attempts:Number=world.__waveSpawnLedger.rejected;
        for(var i:Number=0;i<29;i++)wheel.minHeapTick();
        check(world.__waveSpawnLedger.rejected==attempts,"full task remains in bounded effective-frame cooldown");
    }

    private static function beginAsync():Void {
        fixture(1,[entry(false,1,"nativeUnload")]);spawn(1,1);
        oldTicket=facts.births[0].__waveSpawnTicket;
        facts.births[0].removeMovieClip();
        phase=0;
        clock=_root.createEmptyMovieClip("__waveCapacityClock",_root.getNextHighestDepth());
        clock.onEnterFrame=function():Void {WaveCapacityLifecycleTest.asyncStep();};
    }
    private static function asyncStep():Void {
        try {
            if(phase==0){
                check(oldTicket.released===true&&world.__waveSpawnLedger.allies==0,"native onUnload releases captured ordinary ticket");
                check(facts.ai==1,"native unload passes through production deinitializer once");
                fixture(1,[entry(false,1,"sameName")]);spawn(1,1);
                var old:MovieClip=facts.births[0];oldTicket=old.__waveSpawnTicket;
                var name:String=old._name;
                old.removeMovieClip();
                var replacement:MovieClip=unit(name,{是否为敌人:false},false);
                replacement.replacementMarker={};facts.replacement=replacement;
                phase=1;return;
            }
            check(oldTicket.released===true&&world.__waveSpawnLedger.allies==0,"same-path replacement cannot retain previous capacity");
            check(facts.replacement._deInitialized!==true,"previous unload does not deinitialize same-name new instance");
            finish();
        } catch(error) {failed++;trace("WaveCapacityLifecycleTest FAIL: async "+error);finish();}
    }
    private static function finish():Void {
        if(clock!=null){delete clock.onEnterFrame;clock.removeMovieClip();clock=null;}
        destroyFixture();
        var spApi:Object=org.flashNight.arki.scene.WaveSpawner,wheelApi:Object=org.flashNight.arki.scene.WaveSpawnWheel;
        var managerApi:Object=org.flashNight.arki.scene.StageManager,sceneApi:Object=org.flashNight.arki.scene.SceneManager;
        spApi.instance=saved.sp;wheelApi.instance=saved.wheel;managerApi.instance=saved.manager;sceneApi.instance=saved.scene;
        var weatherApi:Object=org.flashNight.arki.weather.WeatherSystem;weatherApi.getInstance=saved.weather;
        var runApi:Object=org.flashNight.arki.scene.StageRunSession;runApi._run=saved.run;
        for(var i:Number=0;i<ROOT_KEYS.length;i++){
            var key:String=ROOT_KEYS[i];
            if(saved.root[key]===undefined)delete _root[key];else _root[key]=saved.root[key];
        }
        trace("WaveCapacityLifecycleTest Tests Passed: "+passed);
        trace("WaveCapacityLifecycleTest Tests Failed: "+failed);
        if(typeof _root.__waveCapacityComplete=="function")_root.__waveCapacityComplete();
    }
    public static function runAllTests():Void {
        // 独立 focused TestLoader 套件；不能在正在运行的游戏里替换有 owner 的暂停基值。
        if (org.flashNight.arki.pause.PauseManager.diagnostics().initialized === true)
            throw new Error("WaveCapacityLifecycleTest requires a standalone TestLoader before PauseManager.install");
        passed=0;failed=0;
        saved={root:{}};
        saved.sp=WaveSpawner.instance;saved.wheel=WaveSpawnWheel.instance;
        saved.manager=StageManager.instance;saved.scene=SceneManager.instance;saved.weather=WeatherSystem.getInstance;
        var runApi:Object=org.flashNight.arki.scene.StageRunSession;saved.run=runApi._run;runApi._run=null;
        for(var i:Number=0;i<ROOT_KEYS.length;i++)saved.root[ROOT_KEYS[i]]=_root[ROOT_KEYS[i]];
        try {
            WaveCapacityProductionFixture.install();
            _root.控制目标="__capacityHero";_root.同伴数=0;_root.难度等级=1;
            _root.发布物资变更消息=function():Void {};
            _root.Xmin=0;_root.Xmax=1000;_root.Ymin=0;_root.Ymax=500;
            _root.__waveSpawnDiagnostics=true;
            _root.server={gameFrameAdvanced:true,sendSocketMessage:function():Void {}};
            _root.敌人动作={handleDeath:function():Boolean {return false;}};
            _root.发布消息=function():Void {};_root.最上层发布文字提示=function():Void {};
            _root.获得翻译=function(value:String):String {return value;};_root.计算难度等级=function():Number {return 1;};
            _root.经验值计算=function():Void {WaveCapacityLifecycleTest.facts.xp++;};_root.主角是否升级=function():Void {};
            _root.add2map=function():Void {WaveCapacityLifecycleTest.facts.corpses++;};
            var weatherApi:Object=org.flashNight.arki.weather.WeatherSystem;
            weatherApi.getInstance=function():Object {return {expTimeMultiplier:1};};
            coreTests();beginAsync();
        } catch(error) {failed++;trace("WaveCapacityLifecycleTest FAIL: "+error);finish();}
    }
}
