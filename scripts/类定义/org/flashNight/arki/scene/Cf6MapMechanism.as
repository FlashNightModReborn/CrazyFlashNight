import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.arki.scene.BookRunRules;
import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.interaction.NativeInteractionContext;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;

/** CF6 room choreography delegates rewards, durable writes and navigation to their existing owners. */
class org.flashNight.arki.scene.Cf6MapMechanism {
    private static var installed:Boolean = false;
    private static var active:Object;
    private static var pendingClear:Object;
    private static var pendingBirths:Object;
    private static var watch:MovieClip;
    private static var backdropSerial:Number = 0;

    public static function install():Void {
        if (installed) return;
        installed = true;
        PauseManager.install();
        NativeInteractionContext.install();
        NativeInteractionContext.onSceneTeardown(teardown);
        org.flashNight.neur.Event.EventBus.getInstance().subscribe("SceneReady",captureSpawnWindow,null);
    }

    public static function beginRoom(world:MovieClip, identity:Object, mapId:String, config:Object):Boolean {
        install();
        var run:Object = _root._saveExt.bookRun;
        if (run.bookId != "cf6-sting" || !org.flashNight.arki.scene.BookDefinition.isCf6Route(run.routeId) || run.outcome != "active"
                || _root.当前关卡名 !== "书中历险-毒刺行动" || run.slot !== String(_root.savePath)
                || !BookRunRules.sameCf6Run(run,run)
                || !knownMap(mapId)
                || world !== _root.gameworld || identity == null
                || identity !== StageReturnFlow.worldIdentity(world)) return false;
        if (active != null && active.owner === identity && active.mapId === mapId && current(active)) return true;
        // An empty wave can finish while the standard curtain still owns presentation.
        // Transfer only the original clear request for this exact live stage/run.
        var deferred:Object=pendingMatches(pendingClear,org.flashNight.arki.scene.StageManager.instance,world) ? pendingClear : null;
        var births:Object=birthWindowMatches(pendingBirths,org.flashNight.arki.scene.StageManager.instance,world) ? pendingBirths : null;
        teardown(births);
        var s:Object = createState(mapId, config);
        s.world=world; s.owner=identity; s.slot=String(_root.savePath);s.stageName=String(_root.当前关卡名);
        s.runIdentity={bookId:run.bookId,routeId:run.routeId,slot:run.slot,seed:run.seed,
            startedAt:run.startedAt,planSeed:run.planSeed};
        s.layers=[]; s.pending=0; s.loadFrames=0; s.spawnSeen={};s.initialBirths=births;
        s.assetScale = config.assetScale === undefined ? 1 : config.assetScale;
        if(deferred!=null) {s.clearRequested=true;s.manager=deferred.manager;s.earlyClear=deferred;}
        s.stageManager=org.flashNight.arki.scene.StageManager.instance;
        s.stageIndex=s.stageManager.currentStage;
        active=s;world.__cf6Mechanism=s;
        if(config.traversal.arrive!=undefined)
            s.arrival=org.flashNight.arki.scene.Cf6TraversalService.create(s,config.traversal.arrive);
        else
            org.flashNight.arki.scene.Cf6TraversalService.releasePreparedArrivalForWorld(world,identity);
        if(config.traversal.depart!=undefined)
            s.departure=org.flashNight.arki.scene.Cf6TraversalService.create(s,config.traversal.depart);
        if(config.traversal.arrive!=undefined && s.arrival==null
                || config.traversal.depart!=undefined && s.departure==null) {
            fail(s,"人物通行轨迹无效");return true;
        }
        s.exitGuide=org.flashNight.arki.scene.Cf6ExitGuideService.begin(s,config.guidePoint);
        hold(s);
        world.允许通行=false;
        if (typeof s.assetScale != "number" || !(s.assetScale > 0) || !(s.assetScale < 4)
                || (s.assetScale-s.assetScale) != 0) {fail(s,"地图视觉倍率无效");return true;}
        if(mapId=="A07" && !org.flashNight.arki.scene.Cf6VehicleRules.validSpec(config.vehicle)
                || mapId!="A07" && config.vehicle!==undefined) {fail(s,"赛车配置与房间不匹配");return true;}
        // Older native backgrounds initiate their own bake only on the historical route.
        // Type61 static rooms use the same draw contract before controls and overlays.
        // A07 has a transparent placeholder; the vehicle service owns its road and sky.
        // Native unloadMovie is completed after the current AVM1 frame. The watcher
        // must already exist if an asset-initiated unload ends the current call stack.
        armWatch();
        if(s.kind!="vehicle" && (s.kind=="elevator" || run.routeId=="type61") && !prepareStaticBackground(s)) return true;
        initializeRoom(s);
        return true;
    }

    private static function initializeRoom(s:Object):Void {
        if(!current(s) || s.failed || s.initializationStarted===true) return;
        s.initializationStarted=true;
        var world:MovieClip=s.world,identity:Object=s.owner,config:Object=s.config,mapId:String=s.mapId;
        var layers:Array=[];
        for(var li:Number=0;li<config.layers.length;li++) layers.push(config.layers[li]);
        if(mapId=="A20" && config.elderFinale!==true) layers.push({id:"a21actor",role:"transformation",
            url:"flashswf/backgrounds/cf6/CF6_A21_Transform.swf",x:0,y:0});
        loadLayers(s,layers);
        if(!s.failed && s.kind=="vehicle") {
            s.vehicle=org.flashNight.arki.scene.Cf6VehicleWebService.begin(s,config.vehicle);
            if(s.vehicle!=null) {
                s.vehicleIsWeb=true;
            } else {
                s.vehicleIsWeb=false;
                s.vehicle=org.flashNight.arki.scene.Cf6VehicleService.begin(s,config.vehicle);
                if(s.vehicle==null) {fail(s,"赛车未能取得本房间控制权");return;}
            }
        }
        if(!s.failed && s.hasSpawnDoor) {
            s.dispatcher=world.dispatcher;
            if(s.dispatcher==undefined) {fail(s,"木门缺少实际单位出生事件源");return;}
            s.spawnListener=function(name:String):Void {org.flashNight.arki.scene.Cf6MapMechanism.unitSpawned(s,name);};
            s.dispatcher.subscribe("UnitSpawn",s.spawnListener,s);
        }
        transferBirths(s);
        if(!s.failed && config.interactiveProps!=undefined) {
            s.interactivePropsSession=org.flashNight.arki.scene.Cf6InteractivePropService.begin(s,config.interactiveProps);
            if(s.interactivePropsSession==null) {fail(s,"交互物件配置或世界注册失败");return;}
        }
        if(!s.failed && config.transport!=undefined) {
            s.transport=org.flashNight.arki.scene.Cf6TransportService.begin(s,config.transport);
            if(s.transport==null) {fail(s,"运输车配置或世界注册失败");return;}
        }
        // A01 教学炮塔：随本房间 beginRoom 一同挂接（调用方保证漫画续接成功后才到这里），
        // 规格来自 mechanism.turrets（装配期已完成 native×128/75 世界坐标换算）。
        if(!s.failed && config.turrets!=undefined) {
            if(mapId!="A01") {fail(s,"非A01地图携带炮塔配置");return;}
            if(!org.flashNight.arki.scene.Cf6TutorialTurretService.beginRoom(world,identity,mapId,config.turrets)) {
                fail(s,"炮塔服务拒绝挂接");return;
            }
            s.turretBound=true;
        }
        return;
    }

    private static function armWatch():Void {
        if(watch==null || watch._name==undefined)
            watch=_root.createEmptyMovieClip("__cf6MechanismWatch",_root.getNextHighestDepth());
        watch.onEnterFrame=function():Void {org.flashNight.arki.scene.Cf6MapMechanism.tick();};
    }
    /** SceneReady precedes normal WaveSpawner.init; subscribe before the curtain/story continuation. */
    public static function captureSpawnWindow(world:MovieClip,arrivalToken:String,identity:Object):Object {
        var manager:Object=org.flashNight.arki.scene.StageManager.instance;
        if(identity==null || world.__stageReturnWorldIdentity!==identity || !validPendingContext(manager,world)
                || typeof world.dispatcher.subscribe!="function") return null;
        if(active!=null && current(active) && active.owner===identity) {
            // An uncovered entry can bind its room before the real hero-ready
            // notification. Only an unacquired waiting arrival may still prepare.
            org.flashNight.arki.scene.Cf6TraversalService.prepareArrival(world,identity,manager);
            return null;
        }
        if(active!=null) teardown();
        if(birthWindowMatches(pendingBirths,manager,world)) return pendingBirths;
        disposeBirthWindow(pendingBirths,true);
        var run:Object=_root._saveExt.bookRun;
        var p:Object={world:world,owner:identity,manager:manager,stage:manager.currentStage,
            slot:String(_root.savePath),stageName:String(_root.当前关卡名),token:{},records:[],seen:{},closed:false,
            runIdentity:{bookId:run.bookId,routeId:run.routeId,slot:run.slot,seed:run.seed,startedAt:run.startedAt,planSeed:run.planSeed},
            dispatcher:world.dispatcher};
        // SceneReady follows the real resource initialization barrier. Hold only
        // the arriving actor's presentation before curtain release/story/layer IO.
        org.flashNight.arki.scene.Cf6TraversalService.prepareArrival(world,identity,manager);
        org.flashNight.arki.scene.Cf6MapPresentation.beginLoadingCover(world,identity);
        pendingBirths=p;p.listener=birthListener(p);
        p.dispatcher.subscribe("UnitSpawn",p.listener,p);armWatch();return p;
    }
    private static function birthListener(p:Object):Function {
        return function(name:String):Void {org.flashNight.arki.scene.Cf6MapMechanism.observeBirth(p,name);};
    }
    private static function birthWindowMatches(p:Object,manager:Object,world:MovieClip):Boolean {
        return p!=null && validPendingContext(manager,world) && p.owner===world.__stageReturnWorldIdentity
            && p.world===world && p.manager===manager && p.stage===manager.currentStage
            && p.slot===String(_root.savePath) && p.stageName===_root.当前关卡名
            && BookRunRules.sameCf6Run(p.runIdentity,_root._saveExt.bookRun);
    }
    /** Records a real event, not a synthetic spawn. No unit enumeration or event republishing. */
    public static function observeBirth(p:Object,name:String):Void {
        if(pendingBirths!==p || p.closed || !birthWindowMatches(p,org.flashNight.arki.scene.StageManager.instance,_root.gameworld)) return;
        var unit:MovieClip=p.world[name];
        if(typeof unit!="movieclip" || unit._parent!==p.world || unit.publishStageEvent!==true
                || unit.是否为敌人!==true || !(unit.hp>0) || (unit._x-unit._x)!=0 || (unit._y-unit._y)!=0) return;
        var stamp:Object=unit.__cf6DoorBirthStamp;
        if(stamp!=undefined && stamp.window===p.token && p.seen[name]===stamp) return;
        if(p.records.length>=256) {p.truncated=true;return;}
        stamp={window:p.token};unit.__cf6DoorBirthStamp=stamp;p.seen[name]=stamp;
        p.records.push({name:name,stamp:stamp,x:unit._x,y:unit._y});
    }
    private static function disposeBirthWindow(p:Object,removeMarks:Boolean):Void {
        if(p==null) return;
        if(!p.closed) p.dispatcher.unsubscribe("UnitSpawn",p.listener,p);
        p.closed=true;
        if(removeMarks && p.world.__stageReturnWorldIdentity===p.owner) {
            for(var i:Number=0;i<p.records.length;i++) {
                var r:Object=p.records[i],unit:MovieClip=p.world[r.name];
                if(unit.__cf6DoorBirthStamp===r.stamp) delete unit.__cf6DoorBirthStamp;
            }
        }
        if(removeMarks) {
            if(p.coverTransferred!==true) org.flashNight.arki.scene.Cf6MapPresentation.clearLoadingCover(p.world,p.owner);
            p.records=[];p.seen={};
        }
    }
    private static function transferBirths(s:Object):Void {
        var p:Object=s.initialBirths;s.initialBirths=null;
        if(p==null) return;
        if(!s.failed && current(s) && birthWindowMatches(p,s.stageManager,s.world)) {
            for(var i:Number=0;i<p.records.length;i++) {
                var r:Object=p.records[i],unit:MovieClip=s.world[r.name];
                if(unit.__cf6DoorBirthStamp===r.stamp && unit.hp>0 && unit.是否为敌人===true)
                    pulseSpawnAt(s,r.name,r.x,r.y);
            }
        }
        var cover:Boolean=org.flashNight.arki.scene.Cf6MapPresentation.hasLoadingCover(s.world,s.owner);
        if(cover) p.coverTransferred=true;
        disposeBirthWindow(p,true);
    }
    private static function prepareStaticBackground(s:Object):Boolean {
        if(!current(s)) return false;
        var background:MovieClip=s.world.背景;
        s.backgroundPending=true;s.backgroundFrames=0;
        if(s.world.__cf6BackgroundBake!=undefined) return observeStaticBackground(s);
        if(background==undefined || !(background._width>0) || !(background._height>0)
                || s.world.deadbody.layers[0]==undefined || typeof _root.贴背景图!="function") {
            fail(s,"地图静态背景尚未实际加载，不能接入房间机关");return false;
        }
        // Draw once. A successful draw receipt precedes the native unload; all later
        // frames only observe that same receipt and never issue another draw.
        _root.贴背景图(true);
        return observeStaticBackground(s);
    }

    private static function observeStaticBackground(s:Object):Boolean {
        if(!current(s)) return false;
        var background:MovieClip=s.world.背景;
        if(!bakeMatches(s,background) || s.world.deadbody.layers[0]==undefined) {
            fail(s,"地图静态背景缺少本房间绘制凭据，停止房间机关接入");return false;
        }
        if(background._width===0 && background._height===0) {
            s.backgroundPending=false;s.backgroundPrepared=true;return true;
        }
        // FP/AVM1 can still expose the vector bounds immediately after unloadMovie.
        // Keep this room's pause until an actual later frame observes the empty shell.
        if(++s.backgroundFrames>60) fail(s,"地图背景卸载超时，停止房间机关接入");
        return false;
    }

    private static function bakeMatches(s:Object,background:MovieClip):Boolean {
        var receipt:Object=s.world.__cf6BackgroundBake;
        return receipt.drawCompleted===true && receipt.worldIdentity===s.owner
            && typeof receipt.sourceUrl=="string" && receipt.sourceUrl!=""
            && receipt.sourceUrl===s.world.场景背景url && receipt.background===background
            && (s.config.assetScale === undefined
                || org.flashNight.arki.scene.Cf6MapPresentation.matchesBake(s.world,s.owner,background,receipt));
    }

    public static function knownMap(mapId:String):Boolean {
        return mapId=="tutorial" || mapId=="TUTORIAL" || mapId.length==3
            && ("|A01|A02|A03|A04|A05|A06|A07|A08|A09|A10|A11|A12|A13|A14|A15|A16|A17|A18|A19|A20|A22|")
                .indexOf("|"+mapId+"|")>-1;
    }

    /** Pure state seam shared by production tick and AVM1 focused tests. */
    public static function createState(mapId:String, config:Object):Object {
        var kind:String = mapId=="A10" || mapId=="A13" ? "elevator"
            : mapId=="A07" ? "vehicle" : mapId=="A20" && config.elderFinale!==true ? "transform" : config.kind=="door" ? "door" : "exit";
        return {mapId:mapId,kind:kind,phase:"loading",frame:0,travelFrame:0,animationFrame:0,
            clearRequested:false,delivered:false,failed:false,config:config};
    }

    public static function advance(s:Object, paused:Boolean):String {
        if (s.failed || s.phase=="ready" || paused || s.kind=="vehicle") return "";
        s.frame++;
        if (s.phase=="loading") { s.phase=s.kind=="elevator" ? "closing" : "combat";s.frame=0;return "start"; }
        if (s.phase=="closing" && s.frame>23) {s.phase="moving";s.frame=0;return "release";}
        if (s.phase=="moving") {
            s.travelFrame++;
            if(s.clearRequested) {s.phase="stopping";s.frame=0;return "hold";}
        } else if (s.phase=="combat" && s.clearRequested) {
            if(s.kind=="exit") {s.phase="ready";return "complete";}
            s.phase=s.kind=="transform" ? "transform" : "opening";
            s.frame=0;return "hold";
        } else if(s.phase=="stopping" && s.frame>29) {s.phase="opening";s.frame=0;}
        else if(s.phase=="opening" && s.frame>23 || s.phase=="transform" && s.frame>179) {
            s.phase="ready";s.frame=0;return "complete";
        }
        return "";
    }

    private static function current(s:Object):Boolean {
        return active===s && BookRunRules.sameCf6Run(s.runIdentity,_root._saveExt.bookRun)
            && s.slot===String(_root.savePath) && s.owner!=undefined
            && s.stageName===_root.当前关卡名
            && s.stageManager===org.flashNight.arki.scene.StageManager.instance
            && s.stageIndex===s.stageManager.currentStage
            && s.stageManager.isActive!==false && s.stageManager.isFailed!==true && s.stageManager.isFinished!==true
            && s.owner===StageReturnFlow.worldIdentity(_root.gameworld);
    }

    public static function interceptClear(manager:Object, world:MovieClip):Boolean {
        if(org.flashNight.arki.scene.Cf6BossEncounter.blocksClear(world,manager)) return true;
        if (_root._saveExt.bookRun.bookId!="cf6-sting") return false;
        if(manager!==org.flashNight.arki.scene.StageManager.instance) return true;
        var s:Object=active;
        // No mechanism is skipped: latch an actual early clear, then wait for the
        // validated presentation handoff to bind and run this room's mechanism.
        if (s==null || !current(s) || world!==_root.gameworld) {
            if(validPendingContext(manager,world)) {
                if(!pendingMatches(pendingClear,manager,world)) {
                    // Retire an old active watcher before installing the new receipt;
                    // its later teardown must not erase this world's pending request.
                    teardown();
                    var run:Object=_root._saveExt.bookRun;
                    pendingClear={world:world,owner:world.__stageReturnWorldIdentity,
                        manager:manager,stage:manager.currentStage,slot:String(_root.savePath),
                        stageName:String(_root.当前关卡名),runIdentity:{bookId:run.bookId,
                            routeId:run.routeId,slot:run.slot,seed:run.seed,
                            startedAt:run.startedAt,planSeed:run.planSeed}};
                }
                world.允许通行=false;
                return true;
            }
            // Invalid or missing authority is still a visible closed exit.
            if(world.__cf6MissingMechanismReported!==true) {
                world.__cf6MissingMechanismReported=true;
                _root.发布消息("CF6地图机关未绑定，出口保持关闭。请撤退并报告地图编号。");
            }
            return true;
        }
        if(manager!==s.stageManager || manager.currentStage!==s.stageIndex) return true;
        // Empty vehicle waves do not establish completion; the native tail must settle first.
        if ((s.kind!="vehicle" || s.vehicle.status==="complete")
                && org.flashNight.arki.scene.Cf6Type61Service.interceptClear(manager,world)) return true;
        if(s.lifeSuspended!==true && s.phase=="ready" && (s.kind!="vehicle" || s.vehicle.status==="complete" && s.delivered===true)) return false;
        s.clearRequested=true; s.manager=manager;
        world.允许通行=false;
        return true;
    }

    /** Consumed only by the current manager after its real clearStage has completed. */
    public static function consumeDoorAdvance(manager:Object,world:MovieClip,identity:Object,stage:Number):Object {
        return consumeChoreographyAdvance(manager,world,identity,stage,false);
    }
    public static function consumeVehicleAdvance(manager:Object,world:MovieClip,identity:Object,stage:Number):Object {
        return consumeChoreographyAdvance(manager,world,identity,stage,true);
    }
    private static function consumeChoreographyAdvance(manager:Object,world:MovieClip,identity:Object,stage:Number,vehicle:Boolean):Object {
        var s:Object=active;
        if(s==null || !current(s) || manager!==s.stageManager || manager!==org.flashNight.arki.scene.StageManager.instance
                || world!==s.world || identity!==s.owner || stage!==s.stageIndex
                || manager.isCleared!==true || s.clearRequested!==true || s.delivered!==true
                || s.phase!="ready" || s.advanceIssued===true) return null;
        if(vehicle) {
            if(s.kind!=="vehicle" || s.vehicle.status!=="complete" || s.lease===undefined) return null;
        } else if(s.departure==null || s.departure.rules.phase!="complete" || s.departure.rules.delivered!==true
                || s.departure.acquired!==true || s.departure.awaitingAdvance!==true) return null;
        s.advanceIssued=true;
        s.advanceReceipt={owner:s.owner,manager:manager,stage:stage,kind:vehicle ? "vehicle" : "door",pauseLease:vehicle ? s.lease : s.departure.lease,
            status:"issued",manualAllowed:false};
        return s.advanceReceipt;
    }
    public static function doorAdvanceReceiptCurrent(receipt:Object):Boolean {
        return receipt.kind==="door" && choreographyAdvanceReceiptCurrent(receipt);
    }
    public static function choreographyAdvanceReceiptCurrent(receipt:Object):Boolean {
        return receipt!=null && active!=null && current(active) && active.advanceReceipt===receipt
            && active.stageManager.isActive===true && active.stageManager.isCleared===true
            && active.stageManager.isFailed!==true && active.stageManager.isFinished!==true
            && active.advanceIssued===true && (receipt.kind==="door" && active.departure.acquired===true
                || receipt.kind==="vehicle" && active.vehicle.status==="complete" && active.lease===receipt.pauseLease);
    }
    private static function validPendingContext(manager:Object,world:MovieClip):Boolean {
        var run:Object=_root._saveExt.bookRun;
        var stage=manager.currentStage;
        return world!=undefined && world===_root.gameworld && world._name!=undefined
            && world.__stageReturnWorldIdentity!=undefined
            && manager!=undefined && manager===org.flashNight.arki.scene.StageManager.instance
            && manager.gameworld===world && manager.isActive===true
            && manager.isFinished!==true && manager.isFailed!==true && manager.isCleared!==true
            && typeof stage=="number" && (stage-stage)==0 && stage>=0 && Math.floor(stage)==stage
            && _root.当前关卡名==="书中历险-毒刺行动"
            && run.bookId==="cf6-sting" && org.flashNight.arki.scene.BookDefinition.isCf6Route(run.routeId) && run.outcome==="active"
            && run.slot===String(_root.savePath) && BookRunRules.sameCf6Run(run,run);
    }
    private static function pendingMatches(p:Object,manager:Object,world:MovieClip):Boolean {
        return p!=null && validPendingContext(manager,world)
            && p.world===world && p.owner===world.__stageReturnWorldIdentity
            && p.manager===manager && p.stage===manager.currentStage
            && p.slot===String(_root.savePath) && p.stageName===_root.当前关卡名
            && BookRunRules.sameCf6Run(p.runIdentity,_root._saveExt.bookRun);
    }

    public static function isBackdropRole(role:String):Boolean {
        return role=="screen-fixed" || role=="city-parallax";
    }
    public static function backdropSpecValid(mapId:String,p:Object):Boolean {
        if(!isBackdropRole(p.role) || p.coordinateSpace!="root-stage"
                || mapId!="A02" && mapId!="A06" && mapId!="A07" || p.role=="city-parallax" && mapId!="A02") return false;
        var fields:Array=["x","y","width","height"];
        for(var i:Number=0;i<fields.length;i++) {
            var value=p[fields[i]];
            if(typeof value!="number" || (value-value)!=0 || Math.abs(value)>2000) return false;
        }
        return p.width>0 && p.height>0 && p.height<=400
            && p.depth===(p.role=="screen-fixed" ? 0 : 1);
    }
    /** Reuse the existing back-plane; never guess or replace a root display depth. */
    private static function ensureBackdrop(s:Object):Boolean {
        if(s.backdropToken!=undefined) return alignBackdrop(s);
        var parent:MovieClip=_root.天空盒;
        if(parent==undefined || parent._parent!==_root || parent.getDepth()>=s.world.getDepth()) {
            fail(s,"原生天空后景容器缺失或层级无效");return false;
        }
        s.backdropToken={};s.backdropName="__cf6Backdrop"+(++backdropSerial);
        s.backdropParent=parent;
        s.backdropRoot=parent.createEmptyMovieClip(s.backdropName,parent.getNextHighestDepth());
        s.backdropRoot.__cf6BackdropOwner=s.backdropToken;s.backdropRoot._visible=false;
        return alignBackdrop(s);
    }
    private static function alignBackdrop(s:Object):Boolean {
        if(s.backdropToken==undefined) return true;
        var parent:MovieClip=s.backdropParent, holder:MovieClip=s.backdropRoot;
        if(holder==undefined || parent!==_root.天空盒 || parent._parent!==_root
                || holder.__cf6BackdropOwner!==s.backdropToken || holder._parent!==parent
                || parent.getDepth()>=s.world.getDepth()
                || !(parent._xscale>0) || !(parent._yscale>0)
                || (parent._xscale-parent._xscale)!=0 || (parent._yscale-parent._yscale)!=0
                || (parent._x-parent._x)!=0 || (parent._y-parent._y)!=0 || parent._rotation!=0) {
            fail(s,"天空后景归属或相机变换失效");return false;
        }
        // Counter the shared camera transform in this owned child only.
        holder._x=-parent._x*100/parent._xscale;holder._y=-parent._y*100/parent._yscale;
        holder._xscale=10000/parent._xscale;holder._yscale=10000/parent._yscale;
        return true;
    }
    private static function removeBackdrop(s:Object):Void {
        var holder:MovieClip=s.backdropRoot;
        if(holder!=undefined && holder.__cf6BackdropOwner===s.backdropToken) holder.removeMovieClip();
        s.backdropRoot=undefined;s.backdropParent=undefined;s.backdropToken=undefined;
    }

    /** Exact source closure for timelines that legitimately have empty initial frames. */
    public static function traversalAssetInfo(p:Object):Object {
        var prefix:String="flashswf/backgrounds/cf6/preparation/";
        var suffix:String=p.role=="actor-mask" ? "Mask" : p.role=="traversal-layer" ? "" : "invalid";
        var info:Object;
        if(p.url===prefix+"CF6_AuxDoor1430.swf" && p.role=="traversal-layer" && p.traversalMode=="depart")
            info={frames:59,duration:58,first:1,last:59};
        else if(p.traversalMode=="depart") {
            if(p.url===prefix+"CF6_Traversal1720_Back.swf" && suffix=="") info={frames:174,duration:174,first:1,last:174};
            if(p.url===prefix+"CF6_Traversal1720_Front.swf" && suffix=="") info={frames:174,duration:174,first:74,last:174};
            if(p.url===prefix+"CF6_Traversal1720_Mask.swf" && suffix=="Mask") info={frames:174,duration:174,first:136,last:174};
            if(p.url===prefix+"CF6_Traversal1750_Back.swf" && suffix=="") info={frames:40,duration:40,first:1,last:40};
            if(p.url===prefix+"CF6_Traversal1750_Front.swf" && suffix=="") info={frames:40,duration:40,first:0,last:0};
        } else if(p.traversalMode=="arrive") {
            if(p.url===prefix+"CF6_Traversal1729_Back.swf" && suffix=="") info={frames:174,duration:174,first:1,last:174};
            if(p.url===prefix+"CF6_Traversal1729_Front.swf" && suffix=="") info={frames:174,duration:174,first:1,last:101};
            if(p.url===prefix+"CF6_Traversal1729_Mask.swf" && suffix=="Mask") info={frames:174,duration:174,first:1,last:39};
        }
        return info!=undefined && p.frames===info.frames ? info : null;
    }
    public static function artTransformValid(p:Object):Boolean {
        if(p.artMatrix!==undefined) {
            if(!(p.artMatrix instanceof Array) || p.artMatrix.length!=6) return false;
            for(var i:Number=0;i<6;i++) if(typeof p.artMatrix[i]!="number"
                    || (p.artMatrix[i]-p.artMatrix[i])!=0 || Math.abs(p.artMatrix[i])>1000000) return false;
            if(p.artMatrix[0]*p.artMatrix[3]-p.artMatrix[1]*p.artMatrix[2]==0) return false;
        }
        if(p.colorMult!==undefined) {
            if(!(p.colorMult instanceof Array) || p.colorMult.length!=4) return false;
            for(var c:Number=0;c<4;c++) if(typeof p.colorMult[c]!="number"
                    || (p.colorMult[c]-p.colorMult[c])!=0 || Math.abs(p.colorMult[c])>1024) return false;
        }
        return true;
    }
    private static function loadLayers(s:Object, layers:Array):Void {
        var hasScroll:Boolean=false;var hasLeft:Boolean=false;var hasRight:Boolean=false;var hasExitSequence:Boolean=false;
        var seenBackdrop:Object={};
        for(var i:Number=0;i<layers.length;i++) {
            var spec:Object=layers[i];
            var backdrop:Boolean=isBackdropRole(spec.role);
            if(!artTransformValid(spec)) {fail(s,"物件矩阵或色乘无效");return;}
            if(spec.role=="traversal-layer" || spec.role=="actor-mask") {
                var targetTraversal:Object=spec.traversalMode=="arrive" ? s.arrival : spec.traversalMode=="depart" ? s.departure : null;
                var closure:Object=traversalAssetInfo(spec);
                if(targetTraversal==null || closure==null || closure.duration!==targetTraversal.rules.duration
                        || typeof spec.sortY!="number") {fail(s,"通行图层缺少对应轨迹和脚点");return;}
                if(spec.role=="actor-mask" && (targetTraversal.maskTicket!=undefined
                        || !(spec.maskActiveFrames instanceof Array) || spec.maskActiveFrames.length==0)) {
                    fail(s,"人物遮罩重复或没有原作活动帧");return;
                }
            }
            if(spec.role=="ambient-loop" && (spec.url!=="flashswf/backgrounds/cf6/preparation/CF6_AuxCamera1832.swf" || spec.frames!==147)) {
                fail(s,"环境动画不在明确源闭包内");return;
            }
            if(spec.role=="scenic-actor" && (s.mapId!="A06" && s.mapId!="A08"
                    || spec.id!==s.mapId+"-scenic-wings" || spec.url!=="flashswf/backgrounds/cf6/preparation/CF6_ScenicWings.swf"
                    || spec.frames!==15 || typeof spec.sortY!="number"
                    || spec.speech!==undefined && (s.mapId!="A06" || spec.speech!=="Andy！救我！"))) {
                fail(s,"场景人物来源或房间不匹配");return;
            }
            if(spec.role=="depth-prop" && typeof spec.sortY!="number") {fail(s,"静态物件缺少脚点");return;}
            if(spec.visualScale!==undefined && (typeof spec.visualScale!="number" || !(spec.visualScale>0) || !(spec.visualScale<4))) {
                fail(s,"物件视觉倍率无效");return;
            }
            if(spec.pivot!==undefined && (typeof spec.pivot.x!="number" || typeof spec.pivot.y!="number"
                    || (spec.pivot.x-spec.pivot.x)!=0 || (spec.pivot.y-spec.pivot.y)!=0)) {
                fail(s,"物件源锚点无效");return;
            }
            if(backdrop) {
                if(!backdropSpecValid(s.mapId,spec) || seenBackdrop[spec.role]===true) {
                    fail(s,"天空或城市图层配置无效或重复");return;
                }
                seenBackdrop[spec.role]=true;
                if(!ensureBackdrop(s)) return;
            }
            if(spec.role=="elevator-scroll") hasScroll=true;
            if(spec.role=="door-left") hasLeft=true;
            if(spec.role=="door-right") hasRight=true;
            if(spec.role=="door-exit-sequence" || spec.role=="door-spawn-sequence") {
                if(!(spec.frames>=2 && spec.frames<=120) || spec.frames!=Math.floor(spec.frames)) {
                    fail(s,"门序列缺少明确帧闭包");return;
                }
                if(spec.role=="door-exit-sequence") hasExitSequence=true;
                else {
                    if(isNaN(spec.spawnX) || isNaN(spec.spawnY) || !(spec.spawnRadius>0 && spec.spawnRadius<=300)) {
                        fail(s,"木门缺少原作刷兵点坐标");return;
                    }
                    s.hasSpawnDoor=true;
                }
            }
            if(typeof spec.url!="string" || spec.url.indexOf("flashswf/backgrounds/cf6/")!=0
                    || spec.url.indexOf("..")>-1) {fail(s,"非法地图图层地址");return;}
            // Input depth is source ordering, never a CF7 unit depth slot.
            var parent:MovieClip=spec.role=="elevator-scroll" ? s.world.deadbody : s.world.效果;
            if(spec.role=="transformation") parent=_root;
            if(backdrop) parent=s.backdropRoot;
            if(parent==undefined) {fail(s,"地图动态层容器未就绪");return;}
            var ticket:Object=null;
            var holder:MovieClip;
            if(typeof spec.sortY=="number") {
                if(s.propDepth==undefined) s.propDepth=org.flashNight.arki.scene.Cf6PropDepthService.begin(s.world,s.owner,s);
                ticket=org.flashNight.arki.scene.Cf6PropDepthService.create(s.propDepth,spec.id,spec.x,spec.y,spec.sortY);
                if(ticket==null) {fail(s,"物件脚点层级归属无效");return;}
                holder=ticket.holder;
            } else holder=parent.createEmptyMovieClip("__cf6Layer"+i,
                backdrop ? spec.depth : spec.role=="elevator-scroll" ? -100+i : parent.getNextHighestDepth());
            holder._x=spec.x;holder._y=spec.y;
            if(spec.role=="elevator-scroll") {
                holder._x-=parent._x;holder._y-=parent._y;
                if(!(spec.loopHeight>0) || spec.clip.length!=4) {fail(s,"电梯滚动层缺少原生循环/窗口数据");return;}
            }
            var row:Object={holder:holder,ticket:ticket,spec:spec,ready:false,pulseFrame:-1,remaining:spec.role=="elevator-scroll" ? 2 : 1,loads:[]};
            s.layers.push(row);
            if(spec.role=="actor-mask") {
                if(!org.flashNight.arki.scene.Cf6TraversalService.bindMask(targetTraversal,s.propDepth,ticket,spec.maskActiveFrames)) {
                    fail(s,"人物遮罩活动帧无效");return;
                }
                holder._visible=false;
            }
            if(spec.role=="transformation") holder._visible=false;
            loadPart(s,row,"art",0);
            if(spec.role=="elevator-scroll") {
                loadPart(s,row,"art2",1);
                var mask:MovieClip=holder.createEmptyMovieClip("windowMask",2);
                var rect:Array=spec.clip;
                mask.beginFill(0);mask.moveTo(rect[0],rect[1]);mask.lineTo(rect[0]+rect[2],rect[1]);
                mask.lineTo(rect[0]+rect[2],rect[1]+rect[3]);mask.lineTo(rect[0],rect[1]+rect[3]);mask.endFill();
                var mask2:MovieClip=holder.createEmptyMovieClip("windowMask2",3);
                mask2.beginFill(0);mask2.moveTo(rect[0],rect[1]);mask2.lineTo(rect[0]+rect[2],rect[1]);
                mask2.lineTo(rect[0]+rect[2],rect[1]+rect[3]);mask2.lineTo(rect[0],rect[1]+rect[3]);mask2.endFill();
                holder.art.setMask(mask);holder.art2.setMask(mask2);
            }
        }
        if((s.mapId=="A02" || s.mapId=="A06" || s.mapId=="A07") && seenBackdrop["screen-fixed"]!==true) fail(s,"地图缺少独立固定天空");
        if(s.mapId=="A02" && seenBackdrop["city-parallax"]!==true) fail(s,"地图缺少独立城市视差");
        if(s.kind=="elevator" && !hasScroll) fail(s,"电梯缺少独立升降背景，未跳过机关");
        if(s.kind=="door" && s.departure==null && !(hasLeft && hasRight) && !hasExitSequence) fail(s,"门缺少独立门叶或开门序列，未跳过机关");
    }
    private static function loadPart(s:Object,row:Object,name:String,depth:Number):Void {
        var target:MovieClip=row.holder.createEmptyMovieClip(name,depth);
        var loader:MovieClipLoader=new MovieClipLoader();
        var listener:Object={};
        var entry:Object={target:target,ready:false,loader:loader,listener:listener,row:row};
        listener.onLoadInit=loadedCallback(s,entry);
        listener.onLoadError=failedCallback(s,entry);
        row.loads.push(entry);s.pending++;
        loader.addListener(listener);loader.loadClip(row.spec.url,target);
    }
    private static function loadedCallback(s:Object,row:Object):Function {
        return function(mc:MovieClip):Void {org.flashNight.arki.scene.Cf6MapMechanism.loaded(s,row,mc);};
    }
    private static function failedCallback(s:Object,row:Object):Function {
        return function(mc:MovieClip,error:String):Void {org.flashNight.arki.scene.Cf6MapMechanism.loadFailed(s,row,error);};
    }
    /** loadClip replaces the target timeline and clears a previously assigned mask. */
    public static function bindLoadedElevatorMask(holder:MovieClip,mc:MovieClip):Boolean {
        if(mc._parent!==holder || mc!==holder.art && mc!==holder.art2) return false;
        var mask:MovieClip=mc===holder.art ? holder.windowMask : holder.windowMask2;
        if(typeof mask!="movieclip" || mask._parent!==holder) return false;
        mc.setMask(mask);
        return true;
    }
    public static function loaded(s:Object,row:Object,mc:MovieClip):Void {
        if(!current(s) || row.ready || s.failed) return;
        if(row.row.ticket!=undefined && !org.flashNight.arki.scene.Cf6PropDepthService.valid(row.row.ticket)) return;
        var traversalLayer:Boolean=row.row.spec.role=="traversal-layer" || row.row.spec.role=="actor-mask";
        if(traversalLayer) {
            var sourceClosure:Object=traversalAssetInfo(row.row.spec);
            if(sourceClosure==null || mc._totalframes!==sourceClosure.frames) {fail(s,"通行图层实际帧数不符: "+row.row.spec.id);return;}
            if(sourceClosure.first==1 && (!(mc._width>0) || !(mc._height>0))) {fail(s,"通行图层源首帧缺失: "+row.row.spec.id);return;}
        } else if(!(mc._width>0) || !(mc._height>0)) {fail(s,"加载的图层为空: "+row.row.spec.id);return;}
        if(row.row.spec.role=="elevator-scroll" && !bindLoadedElevatorMask(row.row.holder,mc)) {
            fail(s,"电梯窗口遮罩归属已失效");return;
        }
        if(row.row.spec.role=="transformation" && !(mc.actor._totalframes>92)) {
            fail(s,"A21角色演出缺少93帧闭包");return;
        }
        if((row.row.spec.role=="door-exit-sequence" || row.row.spec.role=="door-spawn-sequence")
                && mc._totalframes!=row.row.spec.frames) {fail(s,"门序列实际帧数不符: "+row.row.spec.id);return;}
        if((row.row.spec.role=="ambient-loop" || row.row.spec.role=="scenic-actor") && mc._totalframes!==row.row.spec.frames) {
            fail(s,"环境动画实际帧数不符");return;
        }
        row.ready=true;s.pending--;row.row.remaining--;
        row.row.ready=row.row.remaining==0;
        if (!isBackdropRole(row.row.spec.role) && row.row.spec.role!="transformation")
            mc._xscale=mc._yscale=(row.row.spec.visualScale===undefined ? s.assetScale : row.row.spec.visualScale)*100;
        if(row.row.spec.pivot!=undefined) {
            mc._x=-row.row.spec.pivot.x*mc._xscale/100;
            mc._y=-row.row.spec.pivot.y*mc._yscale/100;
        }
        if(row.row.spec.artMatrix!==undefined) {
            var am:Array=row.row.spec.artMatrix;
            mc.transform.matrix=new flash.geom.Matrix(am[0],am[1],am[2],am[3],am[4],am[5]);
        }
        if(row.row.spec.colorMult!==undefined) {
            var cm:Array=row.row.spec.colorMult;
            var tint:Color=new Color(mc);
            tint.setTransform({ra:cm[0]*100/256,ga:cm[1]*100/256,ba:cm[2]*100/256,aa:cm[3]*100/256,rb:0,gb:0,bb:0,ab:0});
        }
        mc.stop();
        org.flashNight.arki.scene.StaticForegroundCache.offerCf6(s,row.row,mc);
        if(row.row.spec.role=="scenic-actor" && row.row.spec.speech!==undefined) {
            var holder:MovieClip=row.row.holder;
            holder.createTextField("speech",1,-100,-198,200,26);
            var text:TextField=holder.speech;
            text.selectable=false;text.autoSize="center";text.text=row.row.spec.speech;
            text.background=true;text.backgroundColor=0x20252B;text.border=true;text.borderColor=0xE4D796;
            var format:TextFormat=new TextFormat("_sans",15,0xFFF3BD,true);format.align="center";
            text.setTextFormat(format);
        }
        if(row.row.spec.role=="transformation") mc.actor.stop();
    }
    public static function loadFailed(s:Object,row:Object,error:String):Void {
        if(current(s)) fail(s,"图层加载失败: "+row.row.spec.id+" "+error);
    }
    /** Read-only reaction to the standard unit event; never creates/counts an enemy. */
    public static function unitSpawned(s:Object,name:String):Void {
        if(!current(s) || s.failed || s.phase!="loading" && s.phase!="combat" || s.spawnSeen[name]===true) return;
        var unit:MovieClip=s.world[name];
        if(unit==undefined || unit.是否为敌人!==true || !(unit.hp>0)) return;
        pulseSpawnAt(s,name,unit._x,unit._y);
    }
    private static function pulseSpawnAt(s:Object,name:String,x:Number,y:Number):Void {
        if(s.spawnSeen[name]===true) return;
        s.spawnSeen[name]=true;
        var nearest:Object;var best:Number=Number.POSITIVE_INFINITY;
        for(var i:Number=0;i<s.layers.length;i++) {
            var row:Object=s.layers[i], p:Object=row.spec;
            if(p.role!="door-spawn-sequence") continue;
            var dx:Number=x-p.spawnX,dy:Number=y-p.spawnY;
            var distance:Number=dx*dx+dy*dy;
            if(distance<=p.spawnRadius*p.spawnRadius && distance<best) {nearest=row;best=distance;}
        }
        if(nearest!=undefined) nearest.pulseFrame=0;
    }
    public static function sequenceFrame(spec:Object,phase:String,frame:Number,pulseFrame:Number):Number {
        if(spec.role=="door-spawn-sequence") return pulseFrame<0 ? 1 : Math.min(spec.frames,1+Math.floor(pulseFrame));
        if(phase=="ready") return spec.frames;
        return phase=="opening" ? Math.max(1,Math.min(spec.frames,1+Math.floor(frame*(spec.frames-1)/24))) : 1;
    }
    public static function advancePulses(s:Object,paused:Boolean):Void {
        if(paused || s.failed || s.phase!="combat") return;
        for(var i:Number=0;i<s.layers.length;i++) {
            var row:Object=s.layers[i];
            if(row.spec.role=="door-spawn-sequence" && row.pulseFrame>=0) {
                row.pulseFrame++;
                if(row.pulseFrame>=row.spec.frames) row.pulseFrame=-1;
            }
        }
    }
    private static function fail(s:Object,message:String):Void {
        if(s.failed) return;
        s.failed=true;s.phase="failed";s.world.允许通行=false;
        noteCombatAdmissionFailed(s);
        org.flashNight.arki.scene.Cf6MapPresentation.clearLoadingCover(s.world,s.owner);
        s.lifeSuspended=false;
        if(s.vehicleIsWeb===true) org.flashNight.arki.scene.Cf6VehicleWebService.dispose(s.vehicle);
        else org.flashNight.arki.scene.Cf6VehicleService.dispose(s.vehicle);
        org.flashNight.arki.camera.HorizontalScroller.releaseFocus(s.vehicleCamera);
        org.flashNight.arki.scene.Cf6ExitGuideService.end(s.exitGuide);
        org.flashNight.arki.scene.Cf6TransportService.end(s.transport);
        disposeBirthWindow(s.initialBirths,true);s.initialBirths=null;
        org.flashNight.arki.scene.Cf6InteractivePropService.end(s.interactivePropsSession);
        // 已挂接的炮塔随本房间失败一并拆除（fail 的全部调用点保证 active===s）。
        if(s.turretBound===true && active===s) {
            s.turretBound=false;
            org.flashNight.arki.scene.Cf6TutorialTurretService.teardown();
        }
        if(s.backdropRoot.__cf6BackdropOwner===s.backdropToken && s.backdropToken!=undefined) s.backdropRoot._visible=false;
        org.flashNight.arki.scene.Cf6TraversalService.cancelPreparedArrival(null,null);
        org.flashNight.arki.scene.Cf6TraversalService.cancel(s.arrival);
        org.flashNight.arki.scene.Cf6TraversalService.cancel(s.departure);
        release(s);
        _root.发布消息("CF6 "+s.mapId+": "+message+"。出口关闭，可撤退。");
    }

    private static function elevatorActorCurrent(s:Object,t:Object):Boolean {
        return s.world===_root.gameworld && s.owner===s.world.__stageReturnWorldIdentity
            && s.world.__cf6Mechanism===s && t.actor===s.world[t.name]
            && t.actor.__cf6ElevatorPoseOwner===t.token;
    }
    /** Native standing pose replaces walking legs; stop() on the old walking frame cannot do this. */
    public static function holdElevatorActor(s:Object,hero:MovieClip):Boolean {
        if(s.kind!="elevator" || s.world!==_root.gameworld || s.owner!==s.world.__stageReturnWorldIdentity
                || s.world.__cf6Mechanism!==s || hero._parent!==s.world || !(hero.hp>0)
                || hero.__cf6TraversalOwner!==undefined || typeof hero.状态改变!="function"
                || hero.浮空 || hero.飞行浮空
                || s.arrival!=null && s.arrival.rules.phase!="complete") return false;
        var t:Object=s.standingActor;
        if(t!=null && (!elevatorActorCurrent(s,t) || hero!==t.actor)) {releaseElevatorActor(s);return false;}
        if(t==null) {
            if(hero.__cf6ElevatorPoseOwner!==undefined) return false;
            t={actor:hero,name:hero._name,token:{}};s.standingActor=t;hero.__cf6ElevatorPoseOwner=t.token;
        }
        hero.左行=hero.右行=hero.上行=hero.下行=false;
        hero.动作A=hero.动作B=hero.动作C=false;hero.按住奔跑键=hero.强制奔跑=false;
        var state:String=hero.攻击模式+"站立";
        if(hero.状态!==state) hero.状态改变(state);
        if(hero.攻击模式=="长枪" || hero.攻击模式=="手枪" || hero.攻击模式=="手枪2" || hero.攻击模式=="双枪")
            hero.man.gotoAndStop("空闲");
        return hero.状态===state;
    }
    public static function releaseElevatorActor(s:Object):Void {
        var t:Object=s.standingActor;s.standingActor=null;
        if(t!=null && elevatorActorCurrent(s,t)) delete t.actor.__cf6ElevatorPoseOwner;
    }
    private static function hold(s:Object):Void {
        if(s.lease==undefined) s.lease=PauseManager.lease(true,"cf6_map_mechanism");
        if(s.kind=="elevator") holdElevatorActor(s,TargetCacheManager.findHero());
    }
    private static function release(s:Object):Void {
        releaseElevatorActor(s);
        if(s.lease!=undefined) {PauseManager.releaseLease(s.lease);s.lease=undefined;}
    }
    private static function noteRoomReady(s:Object):Void {
        if(!current(s) || s.failed || s.roomReadyReported===true) return;
        s.roomReadyReported=true;
        if(s.stageManager!=null && typeof s.stageManager.noteRoomReady=="function") {
            s.stageManager.noteRoomReady(s.world,s.owner,s.mapId);
        }
    }
    private static function noteCombatAdmissionFailed(s:Object):Void {
        if(s==null || s.stageManager==null || typeof s.stageManager.noteCombatAdmissionFailed!="function") return;
        s.stageManager.noteCombatAdmissionFailed(s.world,s.owner);
    }
    private static function suspendDeath(s:Object):Void {
        org.flashNight.arki.scene.Cf6MapPresentation.clearLoadingCover(s.world,s.owner);
        if(s.lifeSuspended===true) return;
        s.lifeSuspended=true;s.world.允许通行=false;
        org.flashNight.arki.scene.Cf6TraversalService.cancelPreparedArrival(null,null);
        org.flashNight.arki.scene.Cf6TraversalService.suspendForDeath(s.arrival);
        org.flashNight.arki.scene.Cf6TraversalService.suspendForDeath(s.departure);
        release(s);
    }
    private static function resumeDeath(s:Object,hero:MovieClip):Boolean {
        if(s.lifeSuspended!==true) return true;
        if(hero._parent!==s.world || hero!==s.world[_root.控制目标] || !(hero.hp>0)
                || org.flashNight.arki.scene.StageRunSession.getRunAuthority().life!=="alive") return false;
        s.lifeSuspended=false;
        if(s.phase=="loading" || s.arrival!=null && s.arrival.rules.phase!="complete"
                || s.kind=="elevator" && (s.phase=="closing" || s.phase=="stopping" || s.phase=="opening")) hold(s);
        if(s.phase=="ready" && s.delivered===true && s.advanceIssued!==true && s.stageManager.isCleared===true)
            s.world.允许通行=true;
        return true;
    }
    /** A failed actor-only visual may yield to the ordinary gate BEFORE any
     * navigation is issued. Durable settlement and the normal door stay authoritative. */
    private static function continueWithoutTraversal(s:Object,t:Object,arrival:Boolean):Boolean {
        if(!current(s) || s.advanceIssued===true || t.presentationActorCurrent!==true) return false;
        if(arrival) {s.arrival=null;return true;}
        s.departure=null;s.phase="ready";s.delivered=true;release(s);
        if(s.manager!=undefined) s.manager.clearStage();
        return true;
    }
    public static function tick():Void {
        org.flashNight.arki.scene.Cf6TraversalService.observePreparedArrival();
        var s:Object=active;
        if(s!=null) org.flashNight.arki.scene.Cf6MapPresentation.refreshLoadingCover(s.world,s.owner);
        else if(pendingBirths!=null) org.flashNight.arki.scene.Cf6MapPresentation.refreshLoadingCover(pendingBirths.world,pendingBirths.owner);
        if(s!=null) org.flashNight.arki.scene.Cf6ExitGuideService.tick(s.exitGuide);
        if(s==null) {
            if(pendingBirths!=null && birthWindowMatches(pendingBirths,org.flashNight.arki.scene.StageManager.instance,_root.gameworld)) return;
            disposeBirthWindow(pendingBirths,true);pendingBirths=null;delete watch.onEnterFrame;return;
        }
        if(!current(s)) {s.failed=true;s.phase="cancelled";noteCombatAdmissionFailed(s);teardown();return;}
        if(s.failed) return;
        if(s.earlyClear!=null && !pendingMatches(s.earlyClear,org.flashNight.arki.scene.StageManager.instance,s.world)) {
            fail(s,"提前清场的关卡身份已变化，取消旧请求");return;
        }
        if(s.backgroundPending===true) {
            if(!observeStaticBackground(s)) return;
            initializeRoom(s);
            if(s.failed || !current(s)) return;
        }
        var hero:MovieClip=TargetCacheManager.findHero();
        if(s.kind=="vehicle") {tickVehicle(s,hero);return;}
        if(hero!=undefined && !(hero.hp>0)) {suspendDeath(s);return;}
        if(!resumeDeath(s,hero)) return;
        // Landing must keep its ordinary clock. Taking the room pause while
        // airborne would freeze the very controller needed to finish landing.
        var elevatorHolding:Boolean=s.kind=="elevator" && (s.phase=="closing" || s.phase=="stopping" || s.phase=="opening")
            && (s.arrival==null || s.arrival.rules.phase=="complete");
        if(elevatorHolding && hero!=undefined && (hero.浮空 || hero.飞行浮空)) {release(s);render(s);return;}
        if(elevatorHolding) hold(s);
        else if(s.kind=="elevator" && s.lease!==undefined) holdElevatorActor(s,hero);
        if(s.departure.advanceStatus=="accepted") {
            var advanceState:String=org.flashNight.arki.scene.Cf6TraversalService.observeAdvance(s.departure,hero);
            if(advanceState=="presentation-ended" && current(s)) {
                s.world.允许通行=false;
                _root.发布消息("CF6过场未完成，请使用过场界面的重试或返回；不会自动重复转场。");
            }
        }
        if(s.interactivePropsSession!=null) {
            var propState:String=org.flashNight.arki.scene.Cf6InteractivePropService.tick(s.interactivePropsSession);
            if(!current(s)) {teardown();return;}
            if(propState=="failed" || propState=="cancelled") {fail(s,"交互物件已停止:"+s.interactivePropsSession.reason);return;}
            if(propState=="loading") return;
        }
        if(s.transport!=null) {
            var transportState:String=org.flashNight.arki.scene.Cf6TransportService.tick(s.transport);
            if(!current(s)) {teardown();return;}
            if(transportState=="failed") {fail(s,"运输车已停止:"+s.transport.reason);return;}
            if(transportState=="loading") return;
        }
        if(!alignBackdrop(s)) return;
        if(s.pending>0) {
            if(++s.loadFrames>900) fail(s,"地图图层加载超时");
            return;
        }
        if(org.flashNight.arki.scene.Cf6MapPresentation.hasLoadingCover(s.world,s.owner)) {
            render(s);
            if(!org.flashNight.arki.scene.Cf6MapPresentation.loadingCoverReady(s.world,s.owner)) return;
        }
        if(s.world.__stageIntroExecutionHeld === true) {render(s);return;}
        var cue:String;
        if(s.arrival!=null && s.arrival.rules.phase!="complete") {
            if(!s.arrival.acquired && hero!=undefined && hero===s.world[_root.控制目标]
                    && hero.hp>0 && (hero.浮空 || hero.飞行浮空)) {
                org.flashNight.arki.scene.Cf6TraversalService.unbindBorrowedLease(s.arrival);
                release(s);
                render(s);
                return;
            }
            hold(s);
            org.flashNight.arki.scene.Cf6TraversalService.borrowArrivalLease(s.arrival,s);
            if(!PauseManager.isPausedExcept(s.lease)) s.animationFrame++;
            var arrivalCue:String=org.flashNight.arki.scene.Cf6TraversalService.tick(s.arrival,hero,false);
            if(arrivalCue=="cancelled") {
                if(!continueWithoutTraversal(s,s.arrival,true)) {fail(s,"到达演出未能完成");return;}
            } else {
                render(s);
                if(arrivalCue!="complete") return;
            }
        } else if(!PauseManager.isPausedExcept(s.lease)) {
            s.animationFrame++;
        }
        var paused:Boolean=PauseManager.isPausedExcept(s.lease);
        if(!paused) org.flashNight.arki.scene.Cf6ExitGuideService.showClearCue(s,hero);
        // Doors wait for BOTH the real clear and the actor reaching the authored gate.
        // Lifts retain their existing stop/open sequence before the CF7 alighting extension.
        if(s.departure!=null && s.clearRequested
                && (s.kind=="door" && s.phase=="combat" || s.phase=="traversal-depart")) {
            release(s);
            var departureCue:String=org.flashNight.arki.scene.Cf6TraversalService.tick(s.departure,hero,true);
            if(departureCue=="cancelled") {if(!continueWithoutTraversal(s,s.departure,false)) fail(s,"离场演出未能完成");return;}
            if(departureCue!="waiting") s.phase="traversal-depart";
            if(departureCue=="complete") {s.phase="ready";cue="complete";}
        } else {
            cue=advance(s,paused);
            if(cue=="complete" && s.departure!=null && s.departure.rules.phase!="complete") {
                s.phase="traversal-depart";release(s);cue="";
            }
        }
        advancePulses(s,paused);
        if(cue=="start" && s.kind=="elevator" || cue=="hold") hold(s);
        if(cue=="start" && s.kind!="elevator") {release(s);noteRoomReady(s);}
        if(cue=="release") {release(s);noteRoomReady(s);}
        render(s);
        if(s.failed) return;
        if(cue=="complete" && !s.delivered) {
            s.delivered=true;s.earlyClear=null;release(s);
            if(current(s) && s.manager!=undefined) s.manager.clearStage();
            if(current(s) && s.departure!=null && s.departure.awaitingAdvance===true) {
                // Lock before callbacks: they can fail or replace the stage before the final scope check.
                s.world.允许通行=false;
                var result:String="rejected";
                if(typeof s.manager.requestCf6DoorAdvance=="function")
                    result=s.manager.requestCf6DoorAdvance(s.world,s.owner,s.stageIndex);
                org.flashNight.arki.scene.Cf6TraversalService.finishAdvance(s.departure,result,s.advanceReceipt);
                // Once automatic handoff is accepted, the legacy key-driven gate must not issue a second fade.
                if(current(s)) s.world.允许通行=result=="rejected" && s.advanceReceipt.manualAllowed===true;
            }
        }
    }
    private static function tickVehicle(s:Object,hero:MovieClip):Void {
        if(s.vehicleIsWeb===true) {
            if(!alignBackdrop(s)) return;
            if(s.pending>0) {
                if(++s.loadFrames>900) fail(s,"赛车天空加载超时");
                return;
            }
            if(org.flashNight.arki.scene.Cf6MapPresentation.hasLoadingCover(s.world,s.owner)) {
                render(s);
                if(!org.flashNight.arki.scene.Cf6MapPresentation.loadingCoverReady(s.world,s.owner)) return;
            }
            if(s.world.__stageIntroExecutionHeld!==true) noteRoomReady(s);
            var webState:String=org.flashNight.arki.scene.Cf6VehicleWebService.tick(s.vehicle);
            if(!current(s)) {teardown();return;}
            if(webState=="cancelled") {teardown();return;}
            if(webState=="fallback") {
                org.flashNight.arki.scene.Cf6VehicleWebService.dispose(s.vehicle);
                s.vehicleIsWeb=false;s.vehicleBootReleased=false;
                s.vehicle=org.flashNight.arki.scene.Cf6VehicleService.begin(s,s.config.vehicle);
                if(s.vehicle==null) {fail(s,"赛车回退未能取得本房间控制权");return;}
                return;
            }
            if(webState=="retreating") {
                s.world.允许通行=false;release(s);return;
            }
            if(webState=="failed") {fail(s,"公路突围Web面板已停止:"+s.vehicle.reason);return;}
            if(webState!="loading" && webState!="playing" && webState!="complete") {fail(s,"公路突围Web面板返回了无效状态");return;}
            if(s.vehicleBootReleased!==true && s.vehicle.status!="waiting_intro") {
                s.vehicleBootReleased=true;release(s);
            }
            render(s);
            if(s.failed || webState!="complete") return;
            if(s.delivered!==true) {
                s.phase="ready";s.clearRequested=true;s.delivered=true;s.earlyClear=null;s.manager=s.stageManager;
                s.manager.clearStage();
                if(!current(s)) return;
                s.world.允许通行=false;
            }
            if(s.vehicleAdvanceStatus===undefined) {
                if(!(hero.hp>0) || s.manager.isCleared!==true || PauseManager.isPausedExcept(s.lease)) return;
                hold(s);
                var webResult:String="rejected";
                if(typeof s.manager.requestCf6VehicleAdvance=="function")
                    webResult=s.manager.requestCf6VehicleAdvance(s.world,s.owner,s.stageIndex);
                if(!current(s)) return;
                s.world.允许通行=false;s.vehicleAdvanceStatus=webResult;s.vehicleAdvanceTicks=0;
                if(webResult!=="accepted") {
                    fail(s,webResult=="unknown" ? "赛车转场结果未确定，请使用过场界面的恢复或撤退"
                        : "赛车转场未获受理，请解除当前操作后撤退");
                }
                return;
            }
            if(s.vehicleAdvanceStatus=="accepted") {
                var webFade:Object=_root.淡出动画;s.vehicleAdvanceTicks++;
                if(webFade.__transitionProjectionIdentity!==s.advanceReceipt.projection
                        || webFade.__returnFadeActive!==true || s.vehicleAdvanceTicks>900) {
                    s.vehicleAdvanceStatus="presentation-ended";
                    fail(s,"赛车过场未完成，请使用过场界面的重试或返回；不会重复转场");
                }
            }
            return;
        }
        if(hero!=undefined && !(hero.hp>0)) {
            org.flashNight.arki.scene.Cf6MapPresentation.clearLoadingCover(s.world,s.owner);
            org.flashNight.arki.scene.Cf6VehicleService.tick(s.vehicle);
            if(!current(s)) {teardown();return;}
            s.world.允许通行=false;release(s);
            return;
        }
        if(!alignBackdrop(s)) return;
        if(s.pending>0) {
            if(++s.loadFrames>900) fail(s,"赛车天空加载超时");
            return;
        }
        if(s.vehicleBootReleased!==true) {
            s.vehicleCamera=org.flashNight.arki.camera.HorizontalScroller.pushFocus(hero,0,false,5,0,0,0,0,s);
            var bounds:Array=s.config.vehicle.sourceCameraRange;
            var scale:Number=s.assetScale;
            if(!org.flashNight.arki.camera.HorizontalScroller.setFocusViewport(s.vehicleCamera,0.25,0.8,
                    [bounds[0]*scale,bounds[1]*scale,bounds[2]*scale,bounds[3]*scale])) {
                fail(s,"赛车镜头未能绑定当前场景");return;
            }
            s.vehicleBootReleased=true;release(s);
        }
        var state:String=org.flashNight.arki.scene.Cf6VehicleService.tick(s.vehicle);
        if(!current(s)) {teardown();return;}
        if(state=="cancelled") {teardown();return;}
        if(state=="dead" || hero!=undefined && !(hero.hp>0)) {org.flashNight.arki.scene.Cf6MapPresentation.clearLoadingCover(s.world,s.owner);s.world.允许通行=false;release(s);return;}
        if(state=="failed") {fail(s,"赛车已停止:"+s.vehicle.reason);return;}
        if(state!="loading" && state!="playing" && state!="complete") {fail(s,"赛车返回了无效状态");return;}
        if(state!="loading" && org.flashNight.arki.scene.Cf6MapPresentation.hasLoadingCover(s.world,s.owner)) {
            render(s);
            if(!org.flashNight.arki.scene.Cf6MapPresentation.loadingCoverReady(s.world,s.owner)) return;
        }
        if(state=="playing" && s.world.__stageIntroExecutionHeld!==true) noteRoomReady(s);
        if(!PauseManager.isPausedExcept(s.lease)) s.animationFrame++;
        render(s);
        if(s.failed || state!="complete") return;
        if(s.delivered!==true) {
            // Only the dedicated service's real tail collision can consume the empty ordinary wave.
            s.phase="ready";s.clearRequested=true;s.delivered=true;s.earlyClear=null;s.manager=s.stageManager;
            s.manager.clearStage();
            if(!current(s)) return;
            s.world.允许通行=false;
        }
        if(s.vehicleAdvanceStatus===undefined) {
            if(!(hero.hp>0) || PauseManager.isPausedExcept(s.lease)) return;
            hold(s);
            var result:String="rejected";
            if(typeof s.manager.requestCf6VehicleAdvance=="function")
                result=s.manager.requestCf6VehicleAdvance(s.world,s.owner,s.stageIndex);
            if(!current(s)) return;
            s.world.允许通行=false;s.vehicleAdvanceStatus=result;s.vehicleAdvanceTicks=0;
            if(result!=="accepted") {
                // No automatic replay of a rejected/unknown transition. Standard retreat remains available.
                fail(s,result=="unknown" ? "赛车转场结果未确定，请使用过场界面的恢复或撤退"
                    : "赛车转场未获受理，请解除当前操作后撤退");
            }
            return;
        }
        if(s.vehicleAdvanceStatus=="accepted") {
            var fade:Object=_root.淡出动画;s.vehicleAdvanceTicks++;
            if(fade.__transitionProjectionIdentity!==s.advanceReceipt.projection
                    || fade.__returnFadeActive!==true || s.vehicleAdvanceTicks>900) {
                s.vehicleAdvanceStatus="presentation-ended";
                fail(s,"赛车过场未完成，请使用过场界面的重试或返回；不会重复转场");
            }
        }
    }
    private static function render(s:Object):Void {
        if(s.backdropRoot!=undefined) s.backdropRoot._visible=true;
        var progress:Number=s.phase=="opening" ? s.frame/24 : s.phase=="closing" ? 1-s.frame/24
            : s.phase=="ready" || s.phase=="traversal-depart"
                || s.arrival!=null && s.arrival.rules.phase!="complete" ? 1 : 0;
        for(var i:Number=0;i<s.layers.length;i++) {
            var row:Object=s.layers[i], p:Object=row.spec;
            if(row.ticket!=undefined && !org.flashNight.arki.scene.Cf6PropDepthService.valid(row.ticket)) {
                fail(s,"物件层级拥有者已失效");return;
            }
            if(p.traversalMode!=undefined) {
                var traversal:Object=p.traversalMode=="arrive" ? s.arrival : s.departure;
                if(traversal==null) {row.holder._visible=false;continue;}
                var sourceFrame:Number=Math.max(1,traversal.rules.frame);
                row.holder.art.gotoAndStop(sourceFrame);
                var closure:Object=traversalAssetInfo(p);
                if(closure.first>0 && sourceFrame>=closure.first && sourceFrame<=closure.last
                        && (!(row.holder.art._width>0) || !(row.holder.art._height>0))) {
                    fail(s,"通行图层活动帧缺失: "+p.id);return;
                }
            }
            else if(p.role=="ambient-loop" || p.role=="scenic-actor") {
                row.holder.art.gotoAndStop(1+s.animationFrame%p.frames);
                if(p.role=="scenic-actor" && row.holder.speech!==undefined)
                    row.holder.speech._visible=s.clearRequested!==true;
            }
            else if(p.role=="screen-fixed") {
                var skyScale:Number=Math.max(s.assetScale,Stage.width/p.width);
                row.holder._x=p.x*s.assetScale;row.holder._y=p.y*s.assetScale;
                row.holder._xscale=row.holder._yscale=skyScale*100;
            }
            else if(p.role=="city-parallax") {
                var cityScale:Number=s.assetScale*s.world._xscale/100;
                row.holder._x=s.world._x/2+p.x*cityScale;row.holder._y=s.world._y+p.y*cityScale;
                row.holder._xscale=row.holder._yscale=cityScale*100;
            } else if(p.role=="door-left") row.holder._x=p.x-progress*p.width;
            else if(p.role=="door-right") row.holder._x=p.x+progress*p.width;
            else if(p.role=="door-exit-sequence" || p.role=="door-spawn-sequence")
                row.holder.art.gotoAndStop(sequenceFrame(p,s.phase,s.frame,row.pulseFrame));
            else if(p.role=="elevator-scroll") {
                // 37 original positions, including the near-seam last frame.
                var offset:Number=(s.travelFrame%37)*p.loopHeight/36;
                row.holder.art._y=-offset;row.holder.art2._y=p.loopHeight-offset;
            } else if(p.role=="transformation") {
                row.holder._visible=s.phase=="transform";
                if(s.phase=="transform") {
                    row.holder._x=Stage.width*0.5;row.holder._y=Stage.height*0.65;
                    row.holder.art.actor.gotoAndStop(Math.min(93,1+Math.floor(s.frame*93/180)));
                }
            }
        }
        if(s.phase=="transform") {
            showCard(s);
            // Caption remains visible below the display-only actor.
            for(var ai:Number=0;ai<s.layers.length;ai++) if(s.layers[ai].spec.role=="transformation")
                s.layers[ai].holder.swapDepths(_root.getNextHighestDepth());
        }
        else if(s.card!=undefined) s.card._visible=false;
    }
    private static function showCard(s:Object):Void {
        if(s.card==undefined) {
            s.card=_root.createEmptyMovieClip("__cf6TransitionCard",_root.getNextHighestDepth());
            var c:MovieClip=s.card;
            c.beginFill(0x081018,94);c.moveTo(0,0);c.lineTo(Stage.width,0);c.lineTo(Stage.width,Stage.height);c.lineTo(0,Stage.height);c.endFill();
            c.createTextField("caption",1,Stage.width*0.1,Stage.height*0.76,Stage.width*0.8,Stage.height*0.23);
            c.caption.multiline=true;c.caption.wordWrap=true;c.caption.selectable=false;
            var format:TextFormat=new TextFormat();format.font="Microsoft YaHei";format.size=26;format.color=0xDDEFFF;format.align="center";
            c.caption.setNewTextFormat(format);
        }
        s.card._visible=true;
        s.card.caption.text=s.frame<60 ? "毒刺行动 · A21\n倒下的身影开始发生异变……"
            : s.frame<120 ? "机械装甲展开，巨大的躯体从烟尘中站起。"
            : "最后一道防线已经开启。\n前往核心区域，终结毒刺行动。";
    }
    public static function teardown(preserveBirths:Object):Void {
        pendingClear=null;
        org.flashNight.arki.scene.Cf6TraversalService.cancelPreparedArrival(preserveBirths.world,preserveBirths.owner);
        var births:Object=pendingBirths;pendingBirths=null;
        disposeBirthWindow(births,births!==preserveBirths);
        // 炮塔会话挂在本机制生命周期上：无论本房间是否成功挂接过都幂等拆除。
        org.flashNight.arki.scene.Cf6TutorialTurretService.teardown();
        var s:Object=active;active=null;
        org.flashNight.arki.scene.StaticForegroundCache.endCf6(s);
        if(s==null) {if(watch!=undefined) delete watch.onEnterFrame;return;}
        if(s.roomReadyReported!==true) noteCombatAdmissionFailed(s);
        org.flashNight.arki.scene.Cf6MapPresentation.clearLoadingCover(s.world,s.owner);
        s.lifeSuspended=false;
        if(s.vehicleIsWeb===true) org.flashNight.arki.scene.Cf6VehicleWebService.dispose(s.vehicle);
        else org.flashNight.arki.scene.Cf6VehicleService.dispose(s.vehicle);
        org.flashNight.arki.camera.HorizontalScroller.releaseFocus(s.vehicleCamera);
        org.flashNight.arki.scene.Cf6ExitGuideService.end(s.exitGuide);
        org.flashNight.arki.scene.Cf6TransportService.end(s.transport);
        disposeBirthWindow(s.initialBirths,true);s.initialBirths=null;
        org.flashNight.arki.scene.Cf6InteractivePropService.end(s.interactivePropsSession);
        org.flashNight.arki.scene.Cf6TraversalService.cancel(s.arrival);
        org.flashNight.arki.scene.Cf6TraversalService.cancel(s.departure);
        release(s);
        if(s.propDepth!=undefined) org.flashNight.arki.scene.Cf6PropDepthService.end(s.propDepth);
        if(s.dispatcher!=undefined && s.spawnListener!=undefined)
            s.dispatcher.unsubscribe("UnitSpawn",s.spawnListener,s);
        if(s.card!=undefined) s.card.removeMovieClip();
        // Detach callbacks even when the world has already been replaced.
        for(var i:Number=0;i<s.layers.length;i++) {
            for(var j:Number=0;j<s.layers[i].loads.length;j++)
                s.layers[i].loads[j].loader.removeListener(s.layers[i].loads[j].listener);
            // Never mutate a same-path replacement world through an old clip alias.
            if(!isBackdropRole(s.layers[i].spec.role) && s.owner===StageReturnFlow.worldIdentity(_root.gameworld))
                s.layers[i].holder.removeMovieClip();
        }
        // Root back-plane outlives the world; its plain owner token is required.
        removeBackdrop(s);
        // Root-owned actors survive world unload; remove only while our plain session owns the slot.
        for(var ri:Number=0;ri<s.layers.length;ri++) if(s.layers[ri].spec.role=="transformation")
            s.layers[ri].holder.removeMovieClip();
        if(watch!=undefined) delete watch.onEnterFrame;
    }
}
