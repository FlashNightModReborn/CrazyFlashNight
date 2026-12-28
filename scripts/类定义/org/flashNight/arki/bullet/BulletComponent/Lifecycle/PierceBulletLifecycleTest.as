import org.flashNight.arki.bullet.BulletComponent.Lifecycle.*;
import org.flashNight.arki.bullet.BulletComponent.Type.BulletTypesetter;
import org.flashNight.arki.item.equipment.TierSystem;
import org.flashNight.arki.unit.Action.Shoot.ShootInitCore;
import org.flashNight.arki.render.BulletVisualProbe;
import org.flashNight.arki.render.FrameBroadcaster;
import org.flashNight.arki.render.VisualWireService;
import org.flashNight.gesh.xml.XMLParser;
import org.flashNight.arki.bullet.BulletComponent.Init.BulletInitializer;
import org.flashNight.arki.bullet.BulletComponent.Queue.BulletQueueProcessor;
import org.flashNight.arki.bullet.Factory.BulletFactory;
import org.flashNight.arki.component.Collider.ColliderFactoryRegistry;
import org.flashNight.arki.component.Damage.DamageManagerFactory;

/**
 * 真正加载现役素材SWF，原XFL帧脚本与统一profile同场逐帧对照。
 * 不用手写frame数模拟Flash；对照frame/area bounds/hook状态/销毁时点。
 * settleHit使用确定性DamageResult边界夹具，证明actual-only hook与记账；
 * 本套件不把该夹具称为完整战斗伤害公式或完整实战验收。
 */
class org.flashNight.arki.bullet.BulletComponent.Lifecycle.PierceBulletLifecycleTest {
    private static var passed:Number, failed:Number, ticks:Number, finished:Boolean;
    private static var library:MovieClip, driver:MovieClip;
    private static var loader:MovieClipLoader, listener:Object, pairs:Array;
    private static var oldProbe:Object;

    private static function check(ok:Boolean, label:String):Void {
        if (ok) passed++;
        else { failed++; trace("[TEST_FAIL] PierceBulletLifecycleTest: " + label); }
    }

    public static function runAllTests():Void {
        passed = failed = ticks = 0; finished = false; pairs = [];
        var queue:Object = BulletQueueProcessor;
        oldProbe = queue._raySettleProbe; queue._raySettleProbe = null;
        check(PierceBulletProfile.resolve("穿刺子弹") === PierceBulletProfile.resolve("无壳穿刺子弹"), "true/caseless share profile");
        check(PierceBulletProfile.resolve("单元体-次级穿刺子弹") == null, "visual units never inherit single-bullet hit profile");
        check(PierceBulletProfile.resolve("横向联弹") == null, "group lifecycle remains independent");
        check(PierceBulletProfile.resolve("次级穿刺子弹").firstHitLabel == "爆炸", "secondary transition label");
        var template:Object = {子弹种类:"次级穿刺子弹", pierceLimit:9, hitCount:0};
        var prepared:Object = PierceBulletLifecycle.prepareInit(template, PierceBulletProfile.resolve("次级穿刺子弹"));
        check(template.击中时触发函数 == undefined && template.__pierceProfile == undefined, "prepare does not mutate reusable firing template");
        check(prepared.pierceLimit == 9 && prepared.hitCount == 0, "profile leaves budget and hit accounting unchanged");
        check(typeof(prepared.击中时触发函数) == "function" && typeof(prepared.击中地图时触发函数) == "function", "secondary supplies both default hooks");
        budgetInitialization();
        library = _root.createEmptyMovieClip("__pierceSourceLibrary", _root.getNextHighestDepth());
        driver = _root.createEmptyMovieClip("__pierceTimelineDriver", _root.getNextHighestDepth());
        driver.waited = 0;
        driver.onEnterFrame = function():Void {
            if (++this.waited > 240) { PierceBulletLifecycleTest.check(false,"source load timeout"); PierceBulletLifecycleTest.finish(); }
        };
        listener = {onLoadInit:function(loaded:MovieClip):Void {
            PierceBulletLifecycleTest.loaded();
        }, onLoadError:function(loaded:MovieClip, code:String):Void {
            PierceBulletLifecycleTest.check(false,"source SWF load " + code); PierceBulletLifecycleTest.finish();
        }};
        loader = new MovieClipLoader(); loader.addListener(listener);
        check(loader.loadClip("../flashswf/arts/原版素材库-子弹.swf", library), "request actual published source library");
    }

    private static function budgetInitialization():Void {
        var initializer:Object = BulletInitializer;
        var saved:Object = initializer.attributeMap;
        initializer.attributeMap = {};
        initializer.attributeMap["次级穿刺子弹"] = {pierceLimit:3};
        initializer.attributeMap["横向联弹-次级穿刺子弹"] = {pierceLimit:2};
        var single:Object = {子弹种类:"次级穿刺子弹",霰弹值:4};
        var chain:Object = {子弹种类:"横向联弹-次级穿刺子弹",霰弹值:4};
        var unlimited:Object = {子弹种类:"穿刺子弹",霰弹值:4};
        BulletInitializer.initializeBulletProperties(single);
        BulletInitializer.initializeBulletProperties(chain);
        BulletInitializer.initializeBulletProperties(unlimited);
        check(single.pierceLimit == 12 && chain.pierceLimit == 8, "production initializer retains scatter-multiplied 3/2 presets");
        check(unlimited.pierceLimit == undefined, "true piercing remains unlimited");
        initializer.attributeMap = saved;
    }

    private static function loaded():Void {
        if (finished) return;
        rifles = {};
        loadRifles(0);
    }

    // Read the same tier overlays and sprite catalog used by the game. Retain
    // the production factory's real area and record Q2 for GPU replay.
    private static var rifles:Object;
    private static function loadRifles(index:Number):Void {
        var paths:Array = ["武器_长枪_战斗步枪", "武器_长枪_狙击步枪"];
        var doc = new XML();
        doc.ignoreWhite = true;
        doc.onLoad = function(ok:Boolean):Void {
            if (finished) return;
            var items:Array = XMLParser.parseXMLNode(this.firstChild).item;
            if (!ok || !items.length) { check(false,"load rifles " + index); finish(); return; }
            for (var j:Number = 0; j < items.length; j++) rifles[items[j].name] = items[j];
            if (index == 0) { loadRifles(1); return; }
            var request = new LoadVars();
            request.onData = function(raw:String):Void {
                if (finished) return;
                var json:FastJSON = new FastJSON();
                var catalog:Object = json.parse(raw);
                if (catalog.styles.length < 17 || catalog.styles == undefined) {
                    check(false,"load production flight catalog"); finish(); return;
                }
                factorySmoke();
                checkFlights(catalog);
            };
            request.load("../data/combat_visuals/bullet_styles.v2.json");
        };
        doc.load("../data/items/" + paths[index] + ".xml");
    }

    private static function checkFlights(catalog:Object):Void {
        var oldWorld:Object = _root.gameworld, oldTimer:Object = _root.帧计时器, oldServer:Object = _root.server;
        _root.gameworld = library;
        library.子弹区域 = library;
        _root.帧计时器 = {当前帧数:120};
        var server:Object = {isSocketConnected:true, last:""};
        server.sendSocketMessage = function(message:String):Boolean {server.last=message;return true;};
        server.sendServerMessage = function(message:String):Void {};
        _root.server = server;
        VisualWireService.retire();
        BulletVisualProbe.resetScene();
        BulletVisualProbe.configure({version:2,mode:"native",maxOrdinary:1024,maxTotal:16384,
            styles:catalog.styles,gunChainPrefixes:catalog.gunChainPrefixes});
        VisualWireService.setSenderForTests(function(message:String):Void {});
        var token:String="0123456789abcdef0123456789abcdef";
        VisualWireService.handle({task:"visual_wire_offer",version:1,token:token,offerId:1,
            channels:{f5:["q2"],scenePose:["legacy"]},f5Quant:{profile:"q64-safe-v1",allowed:false,
                denominator:64,absXY:8192,maxCameraScale:4,maxCameraOffset:8192,maxAbsScalePercent:400,maxCatalogRadius:128,maxOutputScale:4}});
        VisualWireService.handle({task:"visual_wire_commit",version:1,token:token,offerId:1,
            channels:{f5:"q2",scenePose:"legacy"},f5QuantProfile:"none",qAllowed:false});
        var names:Array = ["中国88式狙击步枪","m14","SVD","Sniper"];
        var tiers:Array = ["","墨冰","狱火","黑爪"];
        var config:Object = {tierNameToKeyDict:{墨冰:"data_ice",狱火:"data_fire",黑爪:"data_claw"}};
        var expected:Array = ["pierce","ice-pierce","fire-pierce","pierce"];
        var clips:Array = [];
        for (var i:Number = 0; i < names.length; i++) {
            var gun:Object = rifles[names[i]];
            var initial:Object = gun.data;
            for (var j:Number = 0; j < tiers.length; j++) {
                gun.data = {};
                for (var k:String in initial) gun.data[k] = initial[k];
                TierSystem.applyTierData(gun,tiers[j],config);
                var props:Object = ShootInitCore.generateBulletProps(driver,"长枪",gun.data,{},driver,"子弹属性");
                props.shootX = 80 + j*245;
                props.shootY = 80 + i*135;
                props.shootZ = props.shootY;
                props.子弹散射度 = 0;
                BulletTypesetter.setTypeFlags(props);
                BulletInitializer.initializeBulletProperties(props);
                var b:MovieClip = BulletFactory.createBulletInstance(props,driver,0);
                var label:String = names[i]+" "+tiers[j];
                check(b.__pierceProfile === PierceBulletProfile.resolve("穿刺子弹") && b.baseAsset == "穿刺子弹"
                    && (b.flags & 4) != 0 && b.area != null && b.pierceLimit == undefined && b.hitCount == 0,
                    "real pierce area/profile/budget " + label);
                check(b.__nativeVisualOwned === true && b._alpha === 0 && b.击中地图效果 == gun.data.bullethit,
                    "native owns flight only " + label);
                clips.push(b);
            }
        }
        for (var frame:Number=120; frame<=122; frame++) {
            _root.帧计时器.当前帧数 = frame;
            var packet:String = flightPacket(server);
            var rows:Array = packet.split(";");
            check(rows.length == 17 && packet.indexOf("Q2|1|") == 0, "sixteen real instances "+frame);
            if (frame == 120) {
                for (var n:Number=0;n<16;n++) {
                    var style:Number = Number(rows[n+1].split(",")[0]) % 256;
                    check(catalog.styles[style].id == expected[n%4],"wire "+names[n>>2]+" "+tiers[n%4]+" style="+style);
                }
            }
            trace("PierceFlight "+packet);
        }
        clips[1].子弹种类 = "次级穿刺子弹";
        clips[2].pierceVisual = "missing";
        var changed:Array = flightPacket(server).split(";");
        check(Number(changed[2].split(",")[0])%256 == 3 && Number(changed[3].split(",")[0])%256 == 2,
              "other final type and unregistered override preserve their own styles");
        for (var m:Number=0;m<clips.length;m++) clips[m].removeMovieClip();
        checkGroundQueue(server);
        // 播放消失帧的 AVM1 动作可能晚于当前函数返回。让真实时间轴推进后再检查回收和 Q2。
        driver.onEnterFrame = function():Void {
            PierceBulletLifecycleTest.verifyRemoval(server);
            VisualWireService.retire();
            VisualWireService.setSenderForTests(null);
            BulletVisualProbe.resetScene();
            BulletVisualProbe.configure({version:2,mode:"shadow",maxOrdinary:1024,maxTotal:16384,
                styles:catalog.styles,gunChainPrefixes:catalog.gunChainPrefixes});
            delete PierceBulletLifecycleTest.library.子弹区域;
            _root.gameworld = oldWorld; _root.帧计时器 = oldTimer; _root.server = oldServer;
            PierceBulletLifecycleTest.startPairs();
        };
    }

    private static var groundFlights:Array;

    /** 真实素材、工厂、碰撞队列、消失帧和 Q2；只隔离目标来源与特效出口。 */
    private static function checkGroundQueue(server:Object):Void {
        var tc:Object=org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
        var fx:Object=org.flashNight.arki.component.Effect.EffectSystem;
        var old:Object={enemies:tc.acquireEnemyCache, all:tc.acquireAllCache, fx:fx.Effect, map:_root.collisionLayer,
            xmin:_root.Xmin,xmax:_root.Xmax,ymin:_root.Ymin,ymax:_root.Ymax,paused:_root.暂停};
        var cache:Object={data:[],leftValues:[],rightValues:[],rightMaxValues:[]};
        var effects:Number=0, wall:Boolean=false;
        try {
            tc.acquireEnemyCache=tc.acquireAllCache=function():Object {return cache;};
            fx.Effect=function(kind:String):Void {if(kind=="ground-probe")effects++;};
            _root.Xmin=_root.Ymin=-1000; _root.Xmax=_root.Ymax=2000; _root.暂停=false;
            _root.collisionLayer={hitTest:function():Boolean{return wall;}};
            library[driver._name]=driver; driver.是否为敌人=false; driver.hp=1000;
            org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager.initialize();
            BulletQueueProcessor.reset(); BulletQueueProcessor.initialize();
            var zs:Array=[512.05,698.05,698,698.037,511.95,512,698.05];
            var flights:Array=[]; groundFlights=flights;
            for(var i:Number=0;i<zs.length;i++){
                var asset:String=i==2?"无壳穿刺子弹":(i==4?"次级穿刺子弹":"穿刺子弹");
                var z:Number=zs[i];
                var src:Object={子弹种类:asset,baseAsset:asset,flags:4,stateFlags:0,
                    _x:380,_y:400,shootX:380,shootY:400,shootZ:z,Z轴坐标:z,霰弹值:1,
                    发射者名:driver._name,子弹速度:30,速度X:30,速度Y:25,子弹散射度:0,hitCount:0,
                    Z轴攻击范围:60,击中地图效果:"ground-probe",
                    __tacticalDepth:{ground:true,x:488,z:z,frames:3.6,step:0}};
                var b:MovieClip=BulletFactory.createBulletInstance(src,driver,0);
                var state:Object={maps:0,removes:0,released:false,id:b._name};
                observeLanding(b,state,b.removeMovieClip,b.击中地图时触发函数);
                var priorFx:Number=effects;
                for(var step:Number=1;step<=4;step++){
                    _root.帧计时器.当前帧数++;
                    wall=i==6 && step==2;
                    // 无 area 的末步同样不能把终点延到下一次碰撞。
                    if(i==5 && step==4)b.area._name="inactive";
                    b.onEnterFrame(); BulletQueueProcessor.processQueue();
                    if(wall)break;
                    if(step<4) check(state.maps==0 && state.removes==0 && b.aabbCollider!=null,
                        "interceptable before terminal "+i+"/"+step);
                }
                check(state.maps==1 && effects==priorFx+1,"once-only map hook and FX "+i+" "+state.maps+"/"+(effects-priorFx));
                check(b._parent==undefined || typeof b.onEnterFrame!="function","collision pump stopped on terminal frame "+i);
                check(i==6 ? state.x<488 : state.x==488 && Math.abs(state.z-z)<0.001,"wall or exact endpoint "+i);
                trace("[CFN569] "+state.id+" step="+(wall?2:4)+" x="+state.x+" z="+state.z+
                    " maps="+state.maps+" fx="+(effects-priorFx));
                flights.push({clip:b,state:state});
                wall=false;
            }
            driver.攻击模式="兵器";
            var late:MovieClip=driver.createEmptyMovieClip("late",driver.getNextHighestDepth());
            late.hp=late.hp满血值=2397.5;late.Z轴坐标=698.05;late.是否为敌人=true;
            late.aabbCollider={left:458,right:534,top:640,bottom:718};
            cache={data:[late],leftValues:[458],rightValues:[534],rightMaxValues:[534]};
            var afterEffects:Number=effects;
            for(step=0;step<720;step++){
                _root.帧计时器.当前帧数++;
                for(i=0;i<flights.length;i++) if (typeof flights[i].clip.onEnterFrame=="function") flights[i].clip.onEnterFrame();
                BulletQueueProcessor.processQueue();
            }

            check(late.hp==2397.5 && afterEffects==effects,"late arrival beyond 670 frames takes no old damage");
            trace("[CFN569] holster=720 hp="+late.hp+" effects="+effects);
            late.removeMovieClip();
        } catch(error) {check(false,"ground queue exception "+error);}
        finally {
            BulletQueueProcessor.reset();
            tc.acquireEnemyCache=old.enemies;tc.acquireAllCache=old.all;fx.Effect=old.fx;
            _root.collisionLayer=old.map;_root.Xmin=old.xmin;_root.Xmax=old.xmax;_root.Ymin=old.ymin;_root.Ymax=old.ymax;
            _root.暂停=old.paused;delete library[driver._name];
        }
    }

    private static function observeLanding(b:MovieClip,state:Object,remove:Function,map:Function):Void {
        b.击中地图时触发函数=function():Void {
            state.maps++;state.x=this._x;state.z=this.Z轴坐标;
            if(typeof map=="function")map.call(this);
        };
        b.removeMovieClip=function():Void {
            var had:Boolean=this.aabbCollider!=null;
            state.removes++;remove.call(this);state.released=had && this.aabbCollider==null;
        };
    }

    private static function verifyRemoval(server:Object):Void {
        check(groundFlights.length==7,"all terminal routes exercised");
        for(var i:Number=0;i<groundFlights.length;i++){
            var row:Object=groundFlights[i];
            check(row.state.removes==1 && row.state.released && row.clip._parent==undefined,
                "safe removal after real vanish frame "+row.state.id+"/"+row.state.removes);
        }
        var result:String=flightPacket(server);
        check(Number(result.split("|")[5])==0 && result.indexOf("Q2|")==0,"F5/Q2 zero after holster");
        trace("[CFN569] retired="+groundFlights.length+" packet="+result);
        groundFlights=[];
    }

    private static function flightPacket(server:Object):String {
        BulletVisualProbe.flush();
        FrameBroadcaster.send();
        var msg:String = server.last;
        var start:Number = msg.indexOf("\x05")+1;
        var end:Number = start;
        while (end < msg.length && msg.charCodeAt(end) >= 32) end++;
        return msg.substring(start,end);
    }

    private static function startPairs():Void {
        addPair("pierce-flight", "穿刺子弹", "idle");
        addPair("caseless-flight", "无壳穿刺子弹", "idle");
        addPair("pierce-vanish", "穿刺子弹", "vanish");
        addPair("caseless-vanish", "无壳穿刺子弹", "vanish");
        addPair("pierce-map", "穿刺子弹", "map");
        addPair("caseless-map", "无壳穿刺子弹", "map");
        addPair("secondary-flight", "次级穿刺子弹", "idle");
        addPair("secondary-hit", "次级穿刺子弹", "hit");
        addPair("secondary-repeat-same-tick", "次级穿刺子弹", "repeat");
        addPair("secondary-repeat-later", "次级穿刺子弹", "later");
        addPair("secondary-miss-hit", "次级穿刺子弹", "miss");
        addPair("secondary-map", "次级穿刺子弹", "map");
        addPair("secondary-unknown-label", "次级穿刺子弹", "vanish");
        addPair("secondary-custom-hit", "次级穿刺子弹", "custom-hit");
        addPair("secondary-custom-map", "次级穿刺子弹", "custom-map");
        var unit:MovieClip = library.attachMovie("单元体-次级穿刺子弹", "nestedSecondary", library.getNextHighestDepth());
        driver.nestedUnit = unit;
        check(unit._parent === library, "actual chain-unit linkage exists");
        driver.onEnterFrame = function():Void { PierceBulletLifecycleTest.tick(); };
    }

    private static function factorySmoke():Void {
        var oldWorld:Object = _root.gameworld;
        _root.gameworld = library;
        library.子弹区域 = library;
        ColliderFactoryRegistry.init();
        DamageManagerFactory.init();
        var names:Array = ["穿刺子弹", "次级穿刺子弹", "无壳穿刺子弹"];
        for (var i:Number = 0; i < names.length; i++) {
            var source:Object = {子弹种类:names[i], baseAsset:names[i], flags:4, stateFlags:0,
                _x:0, _y:0, shootX:0, shootY:0, shootZ:0, Z轴坐标:0, 霰弹值:1,
                发射者名:"fixtureShooter", 子弹速度:1, 子弹散射度:0, hitCount:0};
            if (i == 1) source.pierceLimit = 3;
            var bullet:MovieClip = BulletFactory.createBulletInstance(source, driver, 0);
            check(bullet._parent === library && bullet.__pierceProfile === PierceBulletProfile.resolve(names[i]),
                "production factory wires profile " + names[i]);
            check(bullet.aabbCollider != null && typeof(bullet.onEnterFrame) == "function"
                && typeof(bullet.updateMovement) == "function", "production factory retains normal lifecycle " + names[i]);
            check(bullet.pierceLimit == source.pierceLimit && bullet.hitCount == 0 && bullet.霰弹值 == 1,
                "production factory preserves budget and logical scatter " + names[i]);
            bullet.removeMovieClip();
        }
        delete library.子弹区域;
        _root.gameworld = oldWorld;
    }

    private static function addPair(label:String, linkage:String, mode:String):Void {
        var source:Object = {子弹种类:linkage, baseAsset:linkage, hitCount:0, stateFlags:0};
        if (mode == "custom-hit") source.击中时触发函数 = function():Void { this.customHits = (this.customHits | 0) + 1; };
        if (mode == "custom-map") source.击中地图时触发函数 = function():Void { this.customMaps = (this.customMaps | 0) + 1; };
        var first:MovieClip = library.attachMovie(linkage, label + "Old", library.getNextHighestDepth(), source);
        var second:MovieClip = library.attachMovie(linkage, label + "New", library.getNextHighestDepth(),
            PierceBulletLifecycle.prepareInit(source, PierceBulletProfile.resolve(linkage)));
        var pair:Object = {label:label, mode:mode, oldBullet:first, newBullet:second,
            oldState:{removed:false,removedTick:-1}, newState:{removed:false,removedTick:-1}, record:[]};
        installRemoveTracker(first, pair.oldState, first.removeMovieClip);
        installRemoveTracker(second, pair.newState, second.removeMovieClip);
        check(first._parent === library && second._parent === library, "source/candidate attached " + label);
        pairs.push(pair);
    }

    private static function installRemoveTracker(target:MovieClip, state:Object, original:Function):Void {
        target.removeMovieClip = function():Void {
            state.removed = true; state.removedTick = PierceBulletLifecycleTest.ticks;
            original.call(this);
        };
    }

    private static function hit(target:MovieClip, miss:Boolean, scatter:Number):Void {
        if (!target._parent) return;
        var queue:Object = BulletQueueProcessor;
        var result:Object = {actualScatterUsed:scatter, dodgeStatus:miss ? "MISS" : "HIT",
            scatterModelEnabled:false, triggerDisplay:function():Void {}};
        var damage:Object = {result:result, calculateDamage:function():Object { return this.result; }};
        var enemy:MovieClip = driver.createEmptyMovieClip("fixedTarget", 3);
        enemy.hp = 100; enemy.dispatcher = {publish:function():Void {}};
        var ctx:Object = {bullet:target, shooter:driver, Damage:damage, flags:0, meleeMask:768};
        queue.settleHit(ctx, enemy, {overlapCenter:{x:0,y:0}}, 1, miss ? "MISS" : "未躲闪", true);
        enemy.removeMovieClip();
    }

    private static function trigger(target:MovieClip, mode:String):Void {
        if (!target._parent) return;
        if (mode == "hit" || mode == "later" || mode == "custom-hit") hit(target, false, 1);
        else if (mode == "repeat") { hit(target, false, 1); hit(target, false, 2); }
        else if (mode == "miss") hit(target, true, 1);
        else if (mode == "vanish") target.gotoAndPlay("消失");
        else if (mode == "map" || mode == "custom-map") {
            // === 宏展开：实例状态标志位 ===
            #include "../macros/STATE_HIT_MAP.as"
            target.stateFlags |= STATE_HIT_MAP;
            if (target.击中地图时触发函数) target.击中地图时触发函数();
            if (target._parent) target.gotoAndPlay("消失");
        }
    }

    private static function snapshot(target:MovieClip, state:Object):String {
        if (state.removed) return "removed@" + state.removedTick;
        var text:String = "frame=" + target._currentframe + ";area=";
        if (target.area) {
            var bounds:Object = target.area.getBounds(target);
            text += bounds.xMin + "," + bounds.yMin + "," + bounds.xMax + "," + bounds.yMax;
        } else text += "none";
        return text + ";exploded=" + target.已爆炸 + ";hook=" + Boolean(target.击中时触发函数)
            + ";hits=" + target.hitCount + ";custom=" + target.customHits + "," + target.customMaps;
    }

    private static function tick():Void {
        if (finished) return;
        ticks++;
        for (var i:Number = 0; i < pairs.length; i++) {
            var pair:Object = pairs[i];
            if (ticks == 2) { trigger(pair.oldBullet, pair.mode); trigger(pair.newBullet, pair.mode); }
            if (ticks == 5 && (pair.mode == "later" || pair.mode == "miss")) {
                hit(pair.oldBullet, false, 1); hit(pair.newBullet, false, 1);
            }
            var oldValue:String = snapshot(pair.oldBullet, pair.oldState);
            var newValue:String = snapshot(pair.newBullet, pair.newState);
            check(oldValue == newValue, pair.label + " tick " + ticks + " expected " + oldValue + " actual " + newValue);
            pair.record.push(oldValue);
            if (ticks == 3 && (pair.mode == "idle" || pair.mode == "miss")) {
                check(pair.newBullet._currentframe == 1 && pair.newBullet.area, "flight stays on real first frame " + pair.label);
            }
            if (ticks == 2 && pair.mode == "repeat") {
                check(pair.newBullet.hitCount == 3 && pair.newBullet.击中时触发函数 === false,
                    "same tick settlements preserve actualScatterUsed and disable repeat hook");
            }
        }
        if (ticks == 20) {
            var unit:MovieClip = driver.nestedUnit;
            check(unit._parent === library && unit.击中时触发函数 == undefined, "chain visual unit has no group hit dispatch");
            for (var p:Number = 0; p < pairs.length; p++) {
                var row:Object = pairs[p];
                trace("PierceTimeline " + row.label + ": " + row.record.join(" | "));
            }
            finish();
        }
    }

    private static function finish():Void {
        if (finished) return;
        finished = true;
        var queue:Object = BulletQueueProcessor; queue._raySettleProbe = oldProbe;
        loader.removeListener(listener);
        driver.removeMovieClip(); library.removeMovieClip();
        trace("PierceBulletLifecycleTest Tests Passed: " + passed);
        trace("PierceBulletLifecycleTest Tests Failed: " + failed);
        _root.pierceBulletFocusedComplete();
    }
}
