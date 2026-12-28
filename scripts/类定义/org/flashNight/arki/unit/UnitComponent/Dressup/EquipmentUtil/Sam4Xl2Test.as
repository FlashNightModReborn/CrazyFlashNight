import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4Xl2Controller;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.GunLifecycleBinding;
import org.flashNight.arki.unit.Action.Shoot.ShootCore;
import org.flashNight.arki.unit.Action.Shoot.WeaponFireCore;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.FireEventComponent;
import org.flashNight.arki.render.Sam4DeathRayVisual;
import org.flashNight.arki.render.RayVfxManager;
import org.flashNight.arki.render.RayVisualBridge;
import org.flashNight.arki.bullet.BulletComponent.Config.TeslaRayConfig;
import org.flashNight.gesh.depth.WorldDepthSpace;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.ScheduleTimer.CooldownWheel;
import org.flashNight.neur.ScheduleTimer.EnhancedCooldownWheel;

/** Native CS6/AVM1 candidate suite. Actual MovieClips, depth leases, source controllers,
 * cadence/transaction/event paths. Projectile creation and SFX are explicit exit ports.
 * Empty test clips do not certify authored frame pixels, occlusion or human hearing.
 */
class org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4Xl2Test {
    private static var passed:Number;
    private static var failed:Number;
    private static var serial:Number;
    private static var world:MovieClip;
    private static var space:WorldDepthSpace;
    private static var refs:Array;
    private static var shots:Array;
    private static var sounds:Array;
    private static var pressed:Boolean;
    private static var creationAllowed:Boolean;
    private static var bus:EventBus;
    private static var wheel:EnhancedCooldownWheel;
    private static var config:TeslaRayConfig;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] Sam4Xl2Test: " + label); }
    }
    private static function near(a:Number, b:Number):Boolean {
        return (a-a)==0 && Math.abs(a-b)<0.00001;
    }
    private static function shallow(source:Object):Object {
        var result:Object = {};
        for (var key:String in source) result[key] = source[key];
        return result;
    }
    private static function capture(props:Object, receipt:Object):Void {
        if (!creationAllowed) return;
        if (receipt != null) receipt.rounds++;
        shots.push({frame:_root.server.gameFrame, prop:shallow(props)});
    }
    private static function tick(count:Number):Void {
        for (var i:Number=0; i<count; i++) {
            _root.server.currentFrame++;
            _root.帧计时器.当前帧数 = _root.server.currentFrame;
            _root.server.gameFrameAdvanced = !_root.暂停;
            if (_root.server.gameFrameAdvanced) _root.server.gameFrame++;
            bus.publish0("frameUpdate");
            for (var r:Number=0; r<refs.length; r++) Sam4Xl2Controller.tick(refs[r]);
        }
    }
    private static function actor(slot:String, mode:String, ray:Boolean, name:String):Object {
        if (name == undefined) name = "xl2Actor" + (++serial);
        var u:MovieClip = world.createEmptyMovieClip(name, world.getNextHighestDepth());
        u.hp=100;u.version=1;u.攻击模式=mode;u.状态=mode+"站立";u.Z轴坐标=0;
        u.动作A=u.动作B=true;u.上下移动射击=false;u.被动技能={枪械师:{启用:false,等级:1}};
        var item:Object={name:"isolated-XL2",value:{shot:0,xl2DeathRayMode:ray,ammoState:{v:1,capacity:1000,chamber:0,ghost:0,reward:0,paidNormal:0,paidChamber:0,reserve:0,reserveName:"test"}}};
        u[slot]=item;u[slot+"属性"]={interval:100,capacity:1000,clipname:"test",split:1,singleshoot:false,overload:{}};
        u[slot+"弹匣容量"]=1000;u[slot+"数据"]={weapontype:"突击步枪"};
        u.dispatcher=new EventDispatcher();
        u.dispatcher.subscribe("processShot",FireEventComponent.processShot,u);
        u[slot+"射击"]=WeaponFireCore.createWeaponFireFunction(slot);
        // The pose alternates two authored frames. Empty clips have no such
        // timeline in AVM1, even when a source test supplies a frame property.
        var man:MovieClip=u.attachMovie("TestTimelineHolder","man",1);
        man.gotoAndStop(1);
        man.射击许可标签=true;man.换弹标签=false;man.是否单发=false;man.射击速度=100;man.剩余弹匣数=10;
        // Game-specific labels are absent from the fixture. Keep native frame navigation.
        man.gotoAndPlay=function(label:String):Void { this.testLabel=label;this.testPlaying=true; };
        var stopAt:Function = man.gotoAndStop;
        man.gotoAndStop=function(frame:Number):Void {
            stopAt.call(this,frame);
            this.testStoppedAt=frame; this.testPlaying=false;
        };
        man.play=function():Void { this.testPlaying=true; };
        var holder:MovieClip=man.createEmptyMovieClip("holder",1);
        var muzzle:MovieClip=holder.createEmptyMovieClip("muzzle",1);muzzle._x=373.15;muzzle._y=-57.5;
        man.枪={枪:{装扮:{枪口位置:muzzle}}};man.枪2=man.枪;
        var props:Object={子弹种类:"XL2慢光脉冲弹",子弹威力:100,子弹速度:30,霰弹值:1,ammoCost:1,
            站立子弹散射度:4,移动子弹散射度:8,声音:"Laser_Fire_01.wav",发射效果:"铁枪能量弹枪火",发射者:name,发射者名:name};
        man.子弹属性=man.子弹属性2=props;
        var gun:MovieClip=u.createEmptyMovieClip("gunArt",2);
        gun.动画=gun.createEmptyMovieClip("动画",1);
        gun.动画.gotoAndStop=function(frame:Number):Void { this.testFrame=frame; };
        u[slot+"_引用"]=gun;
        var ref:Object={自机:u,装备类型:slot,版本号:1,inputItem:item,标签名:"xl2-"+slot,生命周期函数列表:[]};
        GunLifecycleBinding.begin(ref);Sam4Xl2Controller.init(ref,{hasDeathRay:true});refs.push(ref);
        _root.控制目标=name;
        return {u:u,item:item,ref:ref,props:props,muzzle:muzzle,holder:holder,man:man,gun:gun,slot:slot};
    }
    private static function fire(a:Object):Boolean {
        return ShootCore.continuousShoot(a.u,a.slot,100,a.slot=="手枪2"&&a.u.攻击模式=="双枪"?ShootCore.secondaryParams:ShootCore.primaryParams,undefined,true);
    }
    private static function ray(a:Object):Object {
        return {子弹种类:"XL2死亡激光射线",sam4RaySource:a.ref.gunBinding,sam4RayWorld:space,sam4RayEpoch:a.ref.gunBinding.sam4RayVisualEpoch,sam4RayShot:{}};
    }
    private static function draw(a:Object, distance:Number, bullet:Object):Void {
        if (bullet == null) bullet=ray(a);
        RayVfxManager.spawnForBullet(bullet,0,0,distance,0,config,null);
    }
    private static function testTransaction():Void {
        var a:Object=actor("长枪","长枪",false);
        check(fire(a)&&shots.length==1&&a.item.value.shot==1,"standard first pulse commits exactly once");
        check(near(a.ref.heat,0.05)&&a.ref.nearUpperNext===false&&a.gun.动画.testFrame==2,"first upper-barrel heat/art commit");
        tick(3);check(fire(a),"second pulse accepted");
        check(near(shots[1].prop.shootX,352.95)&&near(shots[1].prop.shootY,-31.3),"lower native muzzle projection");
        check(near(shots[1].prop.子弹威力,101.75)&&a.gun.动画.testFrame==3,"heat and lower animation agree");
        check(near(a.muzzle._x,373.15)&&near(a.muzzle._y,-57.5)&&a.props.子弹威力==100
            &&a.props.子弹种类=="XL2慢光脉冲弹","author marker and reusable template unchanged");
        tick(3);var heat:Number=a.ref.heat;var upper:Boolean=a.ref.nearUpperNext;creationAllowed=false;
        check(!fire(a)&&a.item.value.shot==2&&a.ref.heat==heat&&a.ref.nearUpperNext===upper,"failed creation does not commit ammo or heat/barrel");
        creationAllowed=true;check(fire(a)&&a.item.value.shot==3,"same-frame failed candidate can retry once");
        Sam4Xl2Controller.dispose(a.ref);
    }
    private static function testEmissionFaults():Void {
        for (var created:Number=0; created<2; created++) {
            var a:Object=actor("长枪","长枪",false);
            var sender:Function=_root.子弹区域shoot传递;
            var fault:Object={test:"sender", created:created};
            var before:Number=shots.length;
            _root.子弹区域shoot传递=function(props:Object, receipt:Object):Void {
                if (created == 1) Sam4Xl2Test.capture(props, receipt);
                throw fault;
            };
            var caught:Object=null;
            try { fire(a); } catch (error) { caught=error; }
            check(caught === fault, "sender preserves original exception identity");
            check(a.item.value.shot == created && shots.length == before + created,
                "zero/created exception pays exactly the observed creation");
            _root.子弹区域shoot传递=sender;
            if (created == 1) {
                check(!fire(a), "created fault retains committed cadence");
                tick(3);
            }
            check(fire(a) && a.item.value.shot == created + 1,
                "zero failure retries or next committed cadence recovers without double payment");
            Sam4Xl2Controller.dispose(a.ref);
        }
    }
    private static function testRayCadenceAndVoice():Void {
        var a:Object=actor("长枪","长枪",true);shots=[];sounds=[];
        var start:Number=_root.server.gameFrame;
        for(var i:Number=0;i<=30;i++){fire(a);if(i<30)tick(1);}
        check(shots.length==21&&a.item.value.shot==42,"50ms ray: 20 intervals, 21 commits including both endpoints");
        check(shots[0].prop.发射间隔毫秒==50 && shots[0].prop.发射计划帧数==2 && shots[1].prop.发射计划帧数==1,
            "fractional timer commits 2 then 1, no extra same-frame ray");
        for(i=0;i<shots.length;i++)check(shots[i].frame==start+Math.ceil(i*1.5),"Never-Early death ray frame "+i);
        check(shots[0].prop.子弹威力==400&&shots[0].prop.子弹散射度==0&&shots[0].prop.霰弹值==1,"ray payload preserves established power and single ray");
        check(sounds.length==3&&sounds[0]=="Laser_DeathRay_Start.wav"&&sounds[1]=="Laser_DeathRay_Loop.wav","start and loop are successful-commit effects");
        trace("[XL2 pose] current="+a.man._currentframe+" total="+a.man._totalframes+" requested="+a.man.testStoppedAt
            +" slot="+a.ref.xl2Slot+" moving="+a.u.standardShotMoving+" state="+a.u.状态+" reload="+a.man.换弹标签);
        check(a.ref.poseMan===a.man&&a.man.testPlaying===false,"standing body pose owned while firing");
        check(a.man._totalframes==2 && a.man._currentframe==2 && a.man.testStoppedAt==2,
            "twenty-first standing ray reaches the second authored frame");
        tick(5);check(sounds.length==4&&sounds[3]=="Laser_Cooldown.wav"&&a.man.testPlaying,"one tail releases current body");
        tick(10);check(sounds.length==4,"tail cannot repeat while idle");
        a.item.value.shot=999;check(fire(a)&&a.item.value.shot==1000,"last single round cannot overdraw");
        tick(2);check(!fire(a),"empty magazine rejected");
        check(a.u.长枪属性.interval==100&&a.man.射击速度==100&&a.props.子弹威力==100,"no shared base interval or payload mutation");
        Sam4Xl2Controller.dispose(a.ref);
    }
    private static function testDirectionsAndPause():Void {
        for(var sign:Number=-1;sign<2;sign+=2)for(var aim:Number=-30;aim<31;aim+=30){
            var a:Object=actor("长枪","长枪",true);a.holder._xscale=100*sign;a.holder._rotation=aim;
            a.u.上行=aim<0;a.u.下行=aim>0;
            var point:Object={x:373.15-70.6,y:-57.5+8.2};a.holder.localToGlobal(point);world.globalToLocal(point);
            check(fire(a),"native direction/aim accepted");
            var prop:Object=shots[shots.length-1].prop;
            check(near(prop.shootX,point.x)&&near(prop.shootY,point.y)&&prop.角度偏移==aim,"both facings and up/forward/down projection");
            Sam4Xl2Controller.dispose(a.ref);
        }
        var moving:Object=actor("长枪","长枪",true);moving.u.standardShotMoving=true;moving.u.状态="长枪行走";
        check(fire(moving)&&shots[shots.length-1].prop.子弹散射度==8&&moving.ref.poseMan==null,"moving spread and body timeline retained");
        Sam4Xl2Controller.dispose(moving.ref);
        for(var j:Number=0;j<2;j++){
            var slot:String=j==0?"手枪":"手枪2";var dual:Object=actor(slot,"双枪",true);
            check(fire(dual)&&dual.item.value.shot==2&&dual.ref.poseMan==null,"dual slot owns ammo without taking body timeline");
            Sam4Xl2Controller.dispose(dual.ref);
        }
        var p:Object=actor("长枪","长枪",false);fire(p);var heat:Number=p.ref.heat;
        _root.暂停=true;pressed=true;var frame:Number=_root.server.gameFrame;tick(100);
        check(_root.server.gameFrame==frame&&p.ref.heat==heat&&!p.item.value.xl2DeathRayMode,"pause does not cool or consume Q");
        _root.暂停=false;tick(1);check(p.item.value.xl2DeathRayMode,"pending Q edge accepted after pause");pressed=false;tick(2);fire(p);
        check(p.u.__weaponForm.display.label=="死光" && p.u.__weaponForm.display.seq==1,
            "XL2 confirms death ray exactly once on resume");
        var bullet:Object=ray(p);draw(p,600,bullet);var stats:Object=Sam4DeathRayVisual.getStats();
        _root.暂停=true;frame=_root.server.gameFrame;tick(100);
        check(Sam4DeathRayVisual.getStats().active==stats.active&&p.ref.poseMan===p.man&&_root.server.gameFrame==frame,"pause freezes active visual and held pose");
        _root.暂停=false;p.u.攻击模式="手枪";tick(1);
        check(Sam4DeathRayVisual.getStats().active==0&&Sam4DeathRayVisual.getStats().subscriptions==0&&p.ref.poseMan==null,"weapon switch retires effect immediately");
        Sam4Xl2Controller.dispose(p.ref);
    }
    private static function testVisualBudgetAndIdentity():Void {
        Sam4DeathRayVisual.reset();
        var a:Object=actor("长枪","长枪",true);var b:Object=ray(a);
        draw(a,100,b);draw(a,600,b);draw(a,300,b);
        var visual:Object=Sam4DeathRayVisual;var state:Object=visual.state;var rec:Object=state.pool[0];
        check(Sam4DeathRayVisual.getStats().active==1&&near(rec.len,600),"multi-target segments merge by exact attack identity");
        check(state.layer._parent==world&&state.layer.getDepth()<a.u.getDepth(),"ground beam layer sits below the shooter host so gun and units draw over the beam");
        var c:Object=actor("长枪","长枪",true);draw(c,500);
        var d:Object=actor("长枪","长枪",true);var blocked:Object=ray(d);
        check(!Sam4DeathRayVisual.trySpawn(blocked,0,0,500,0)&&blocked.sam4RayNative===true,"cold-frame build budget falls back explicitly");
        tick(1);check(!Sam4DeathRayVisual.trySpawn(blocked,0,0,500,0),"native route does not later migrate halfway");
        var count:Number=2;
        while(count<10){tick(1);var unit:Object=actor("长枪","长枪",true);draw(unit,400+count);count++;}
        check(Sam4DeathRayVisual.getStats().active==10&&Sam4DeathRayVisual.getStats().pooled==10,"ten real MovieClip beams hit hard active cap");
        var overflow:Object=actor("长枪","长枪",true);
        check(!Sam4DeathRayVisual.trySpawn(ray(overflow),0,0,900,0),"pool overflow returns visible native route");
        var foreign:Object=ray(a);foreign.子弹种类="other-green-prism";
        check(!Sam4DeathRayVisual.trySpawn(foreign,0,0,500,0),"green color alone cannot grant XL2 renderer ownership");
        check(Sam4DeathRayVisual.getStats().drivers==0&&Sam4DeathRayVisual.getStats().subscriptions==1,"bounded shared frame subscriber and no driver clip");
        var oldState:Object=state;Sam4DeathRayVisual.reset();
        var oldWorld:MovieClip=world;var depth:Number=world.getDepth();world.removeMovieClip();
        world=_root.createEmptyMovieClip("__sam4Xl2TestWorld",depth);_root.gameworld=world;
        space=new WorldDepthSpace(world);DepthManager.instance=new DepthManager(world,undefined,undefined,undefined,space);
        check(oldWorld===world,"actual AVM1 same-path world rebinding is exercised");
        var next:Object=actor("长枪","长枪",true);draw(next,900);var newer:Object=visual.state;
        oldState.onFrame();
        check(visual.state===newer&&Sam4DeathRayVisual.getStats().active==1,"late old-world callback has no rights in new world");
        next.u.dispatcher.publish0("death");
        check(next.ref.xl2Disposed&&Sam4DeathRayVisual.getStats().active==0,"formal death event retires even without another TTL tick");
        Sam4DeathRayVisual.reset();check(Sam4DeathRayVisual.getStats().subscriptions==0&&Sam4DeathRayVisual.getStats().pooled==0,"world teardown releases pool/subscription");
    }
    private static function testPersistentVisualOwnership():Void {
        Sam4DeathRayVisual.reset();
        var a:Object=actor("长枪","长枪",true);var first:Object=ray(a);draw(a,100,first);
        var visual:Object=Sam4DeathRayVisual;var rec:Object=visual.state.pool[0];
        var generation:Object=rec.generation;
        tick(3);var second:Object=ray(a);draw(a,200,second);draw(a,900,first);
        check(Sam4DeathRayVisual.getStats().active==1&&near(rec.len,900),"older persistent attack can extend a reused standing channel");
        check(first.sam4RayShot.visualGeneration===second.sam4RayShot.visualGeneration,"shared visual generation outlives the latest logical shot");
        tick(12);check(Sam4DeathRayVisual.getStats().active==0,"TTL actually retires an idle native clip");
        draw(a,950,first);
        check(Sam4DeathRayVisual.getStats().active==1&&first.sam4RayShot.visualGeneration!==generation,"legal late segment reacquires a new bounded generation");
        a.u.攻击模式="手枪";tick(1);
        check(Sam4DeathRayVisual.getStats().active==0&&!Sam4DeathRayVisual.trySpawn(first,100,0,1000,0)
            &&first.sam4RayNative===true,"holstered already-emitted ray selects visible native continuation without local revival");
        Sam4Xl2Controller.dispose(a.ref);Sam4DeathRayVisual.reset();
        var b:Object=actor("长枪","长枪",true);draw(b,900);
        for(var i:Number=0;i<12;i++){tick(1);draw(b,100);}
        check(near(visual.state.pool[0].len,100),"old far endpoint is not refreshed by endless shorter shots");
        Sam4Xl2Controller.dispose(b.ref);Sam4DeathRayVisual.reset();
    }
    private static function testSameNameActorAndStaleDisposer():Void {
        var a:Object=actor("长枪","长枪",true,"nativeSameName");fire(a);draw(a,700);
        var oldUnit:MovieClip=a.u;var oldMan:MovieClip=a.man;var callback:Function=a.ref.gunBinding.subscriptions[0].handler;
        var depth:Number=a.u.getDepth();a.u.removeMovieClip();
        var b:Object=actor("长枪","长枪",true,"nativeSameName");fire(b);draw(b,750);
        check(oldUnit===b.u&&oldMan===b.man,"real actor/body reference rebinding exercised");
        var newer:Object=b.man.__sam4Xl2PoseOwner;callback();Sam4Xl2Controller.dispose(a.ref);
        check(b.man.__sam4Xl2PoseOwner===newer&&b.ref.poseMan===b.man&&!b.ref.xl2Disposed,"old handler/disposer cannot release replacement pose");
        check(b.ref.projectedMuzzle.__sam4Xl2MuzzleOwner===b.ref,"replacement muzzle owner survives old cleanup");
        _root.暂停=true;b.u.dispatcher.publish0("unload");
        check(b.ref.xl2Disposed&&Sam4DeathRayVisual.getStats().active==0,"unload cancels during pause");_root.暂停=false;
    }
    public static function runAllTests():Number {
        passed=failed=serial=0;refs=[];shots=[];sounds=[];pressed=false;creationAllowed=true;
        var keys:Array=["gameworld","server","帧计时器","暂停","控制目标","存档系统","玩家信息界面",
            "GameInput","武器变形键","按键输入检测","对象浅拷贝","子弹区域shoot传递","soundEffectManager"];
        var saved:Object={};for(var i:Number=0;i<keys.length;i++)saved[keys[i]]=_root[keys[i]];
        var oldBus:EventBus=EventBus.instance;var dispatcherType:Object=EventDispatcher;var oldDispatcherBus:Object=dispatcherType.bus;
        var oldWheel:EnhancedCooldownWheel=EnhancedCooldownWheel.inst;var oldFast:Function=CooldownWheel.I;
        var oldDepth:DepthManager=DepthManager.instance;
        var bridge:Object=RayVisualBridge;
        var bridgeSaved:Object={sourceSerial:bridge.sourceSerial,shotSerial:bridge.shotSerial,muzzleSerial:bridge.muzzleSerial};
        var visual:Object=Sam4DeathRayVisual;
        var visualSaved:Object={state:visual.state,rng:visual.rngState,accepted:visual.accepted,fallbacks:visual.fallbacks,merges:visual.merges};
        visual.state=null;
        var busType:Function=EventBus;bus=new busType();EventBus.instance=bus;dispatcherType.bus=bus;
        EnhancedCooldownWheel.inst=null;CooldownWheel.I=function():CooldownWheel{return CooldownWheel.createDriven();};
        world=_root.createEmptyMovieClip("__sam4Xl2TestWorld",_root.getNextHighestDepth());
        try {
            _root.gameworld=world;_root.暂停=false;_root.server={gameFrame:0,currentFrame:0,gameFrameAdvanced:false};
            _root.帧计时器={当前帧数:0,帧率:30,server:_root.server};_root.存档系统={dirtyMark:false};
            _root.玩家信息界面={玩家必要信息界面:{}};_root.GameInput={passiveActive:false};_root.武器变形键=81;
            _root.按键输入检测=function():Boolean{return Sam4Xl2Test.pressed;};
            _root.对象浅拷贝=shallow;_root.子弹区域shoot传递=capture;
            _root.soundEffectManager={playSound:function(id:String):Void{Sam4Xl2Test.sounds.push(id);}};
            wheel=EnhancedCooldownWheel.I();space=new WorldDepthSpace(world);
            DepthManager.instance=new DepthManager(world,undefined,undefined,undefined,space);
            config=new TeslaRayConfig();config.vfxStyle="prism";config.primaryColor=0x39FF14;
            config.secondaryColor=0xD8FFD8;config.thickness=5;config.visualDuration=8;config.fadeOutDuration=3;
            testTransaction();testEmissionFaults();testRayCadenceAndVoice();testDirectionsAndPause();testVisualBudgetAndIdentity();testPersistentVisualOwnership();testSameNameActorAndStaleDisposer();
            var plain:Object=actor("长枪","长枪",false);
            Sam4Xl2Controller.dispose(plain.ref);
            check(plain.u.__weaponForm==null,"XL2 retirement clears form");
            GunLifecycleBinding.begin(plain.ref);
            Sam4Xl2Controller.init(plain.ref,{hasDeathRay:false});
            check(plain.u.__weaponForm==null,"plain XL2 has no mode tag");
        } catch(error) { check(false,"unexpected native exception: "+error); }
        finally {
            for(i=0;i<refs.length;i++)Sam4Xl2Controller.dispose(refs[i]);
            Sam4DeathRayVisual.reset();if(wheel!=null)wheel.reset();
            world.removeMovieClip();DepthManager.instance=oldDepth;
            EventBus.instance=oldBus;dispatcherType.bus=oldDispatcherBus;EnhancedCooldownWheel.inst=oldWheel;CooldownWheel.I=oldFast;
            for(i=0;i<keys.length;i++)_root[keys[i]]=saved[keys[i]];
            visual.state=visualSaved.state;visual.rngState=visualSaved.rng;visual.accepted=visualSaved.accepted;
            visual.fallbacks=visualSaved.fallbacks;visual.merges=visualSaved.merges;
            bridge.sourceSerial=bridgeSaved.sourceSerial;bridge.shotSerial=bridgeSaved.shotSerial;bridge.muzzleSerial=bridgeSaved.muzzleSerial;
            refs=[];shots=[];sounds=[];world=null;space=null;bus=null;wheel=null;config=null;
        }
        trace("--- Sam4Xl2Test: "+passed+"/"+(passed+failed)+" passed, "+failed+" failed ---");
        return failed;
    }
}
