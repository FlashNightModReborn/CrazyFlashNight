/** Replay captured Host packets using the normal entry's compiled Shared SWF. */
class org.flashNight.arki.scene.BattleDoorRuntimeTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var session:String="0123456789abcdef0123456789abcdef";
    private static var neutral:String="0000000000000000000000000000000000000000000000000000000000000000";
    private static var doorClass:Object;
    private static var playerClass:Object;
    private static var runClass:Object;
    private static var lightingClass:Object;
    private static var serverClass:Object;
    private static var transitionClass:Object;
    private static var statClass:Object;

    private static function check(ok:Boolean, detail:String):Void {
        if (ok) ++passed;
        else {++failed;trace("[BattleDoorRuntime FAIL] "+detail);}
    }

    private static function cell():Object {
        var words:Array=[0,0,0,0,0,0,0,0];
        var none:Array=[];
        return {passiveActive:true,bound:true,gateOpen:true,sessionId:session,connectionIncarnation:1,
            neutralWords:words,noEdges:none,
            snapshot:{systemFrame:100,keyboardEpoch:4,observationGeneration:6,observedThrough:108,words:words,edges:none},
            isInputAdmitted:function():Boolean {return this.gateOpen;},
            recordKeyEdges:function(edges:Array):Void {},
            recordPhase:function(name:String, frame:Number):Void {}};
    }

    private static function socket(input:Object):Object {
        var guest:Object={_inputCell:input,currentFrame:101,
            _inputWire:{session:session,connection:1,receivedEpoch:4,receivedBatch:12,
                observationGeneration:6,observedThrough:108,revokedEpoch:4,inputFrameSeq:93},
            sendSocketMessage:function(data:String):Boolean {this.lastWire=data;return true;}};
        guest.__proto__=serverClass.prototype;
        guest.onSocketData("Hd1");
        return guest;
    }

    private static function room(owner:MovieClip, label:String, stage:Number, manager:Object,
                                 context:Object, run:Object):MovieClip {
        var world:MovieClip=owner.createEmptyMovieClip(label,owner.getNextHighestDepth());
        var actor:MovieClip=world.createEmptyMovieClip("hero",1);
        var worldId:Object={}, actorId:Object={};
        actor._x=100;actor.Z轴坐标=390;actor.hp=7067;
        actor.左键=65;actor.右键=68;actor.上键=87;actor.下键=83;
        actor.__playerSceneSpawn={kind:"player"};actor.__playerSceneActorIdentity=actorId;
        world.场景名="wuxianguotu_1";world.__stageReturnWorldIdentity=worldId;
        world.__playerSceneGate={manager:manager,context:context,run:run,world:worldId,stage:stage,
            slot:"battle_door_native_fixture",published:true,setup:true,started:true,hero:{identity:actorId}};
        return world;
    }

    private static function wire(batch:Number,source:Number,firstMask:Number,mask:Number,runUp:Number,doubleTapRole:Number):String {
        var through:Number=batch==1 ? 108 : 112;
        return "I1|CarryBatch|"+session+"|1|5|"+batch+"|6|"+through+"|"+neutral+"|0|-|2|"
            +source+"|"+(source+1)+"|"+firstMask+"|"+mask+"|"+runUp+"|"+doubleTapRole;
    }

    private static function journey(holder:MovieClip,revealBeforeGrant:Boolean,battle:Boolean,replanned:Boolean):Void {
        var run:Object=runClass.getRunAuthority();
        var manager:Object=battle ? {currentStage:0} : null;
        var destination:String=battle ? "wuxianguotu_1" : "武器库";
        var firstMask:Number=battle ? 130 : replanned ? 137 : 2;
        var doubleTapRole:Number=battle || replanned ? 0 : 2;
        var afterRelease:Number=battle ? 2 : replanned ? 9 : 0;
        var context:Object={};
        var input:Object=cell();
        _root.GameInput=input;
        var guest:Object=socket(input);
        var source:Number=lightingClass.sceneNumber();
        check(input.doorCarryVersion===1,"guest observed version handshake");
        var from:MovieClip=room(holder,"source",battle ? 0 : -1,manager,context,run);
        if (!battle) {
            from.场景名="基地场景-地下室1层";
            from.hero.doubleTapRunDirection=1;
        }
        _root.gameworld=from;
        _root.当前为战斗地图=battle;
        var projection:Object=statClass.production();
        var sourceWorld:Object=from.__stageReturnWorldIdentity;
        var body:Object={};
        from.hero.__playerStatBody=body;
        check(projection.bindHero(from.hero,sourceWorld,body,projection.contextToken()),"bound the source hero's stat body");
        if (typeof statClass.detachSceneBinding == "function") statClass.detachSceneBinding({});
        check(projection.world===sourceWorld,"a different world cannot detach the source binding");
        _root.淡出动画={跳转帧:destination,__transitionProjectionIdentity:{}};
        var offer:Object=doorClass.offer(destination,battle ? "出生地" : "门1");
        var descriptor:Object=doorClass.cover("tr:2",offer);
        check(descriptor != null && descriptor.sourceScene===source,"captured source offer");
        input.gateOpen=false;
        _root.当前为战斗地图=false;
        if (typeof statClass.detachSceneBinding == "function") statClass.detachSceneBinding(sourceWorld);
        from.removeMovieClip();
        var target:MovieClip=room(holder,"target",battle ? 1 : -1,manager,context,run);
        if (!battle) target.场景名="基地场景-"+destination;
        _root.gameworld=target;
        _root.关卡标志=destination;
        lightingClass.sceneChanged();
        var fade:Object=_root.淡出动画;
        transitionClass._session={fade:fade,identity:fade.__transitionProjectionIdentity,phase:"loading",
            covered:true,oldWorld:sourceWorld};
        check(doorClass.sceneResetWire()==="R|D1|2|"+source+"|"+(source+1),"qualified scene reset");
        var gap:Object=projection.flush("player_info");
        trace("[BattleDoorRuntime] scene gap stat="+gap.reason+" paused="+_root.暂停);
        check(gap.reason==="pending_actor" && _root.暂停!==true,"HUD read between room lifetimes does not acquire a pause");
        if (_root.暂停===true) projection._releaseProjectionLeaseForTests();
        var targetGate:Object=target.__playerSceneGate;
        var spawn:Object=target.hero.__playerSceneSpawn;
        spawn.gate=targetGate;spawn.identity=target.hero.__playerSceneActorIdentity;
        targetGate.hero=spawn;targetGate.published=false;
        var sceneScope:Object=statClass.beginSceneInitialization(target);
        if (revealBeforeGrant) statClass.endSceneInitialization(sceneScope);
        statClass.beginOuterInitialization(target.hero,null);
        check(target.hero.__playerStatInitializing===true && _root.暂停!==true,
            "planned birth under the door curtain keeps its readiness gate without a global pause");
        if (_root.暂停===true) projection._releaseProjectionLeaseForTests();
        delete target.hero.__playerStatInitPlan;
        delete target.hero.__playerStatInitializing;
        if (!revealBeforeGrant) statClass.endSceneInitialization(sceneScope);
        targetGate.published=true;spawn.resourcesReady=true;
        if (battle) manager.currentStage=1;
        _root.当前为战斗地图=battle;
        if (revealBeforeGrant) {
            reveal(target,source+1,descriptor);
            check(doorClass.controlMask(target.hero,100,false)===0,"hold is closed until raw grant");
        }
        guest.onSocketData(wire(1,source,firstMask,firstMask,0,doubleTapRole));
        check(guest._inputWire.staged != null,"the real AS2 wire handler staged the raw neutral grant");
        check(guest._inputWire.staged.doorCarry.mask===firstMask,"the real AS2 wire handler parsed the carry grant");
        guest.commitPassiveInput();
        check(input.gateOpen===true && input.snapshot.keyboardEpoch===5 && input.snapshot.edges.length===0
            && input.snapshot.words.join("")==="00000000","committed a new neutral raw epoch");
        check(input.battleDoor.mask===firstMask,"committed the carry at the same input barrier");
        if (!revealBeforeGrant) {
            check(doorClass.controlMask(target.hero,101,false)===0,"carry waits while gameplay input is closed");
            reveal(target,source+1,descriptor);
        }
        var mask:Number=doorClass.controlMask(target.hero,101,true);
        var active:Object=doorClass.actionScope(target.hero,101);
        trace("[BattleDoorRuntime] first frame order="+(revealBeforeGrant ? "reveal-first" : "grant-first")+" mask="+mask
            +" latched="+input.battleDoor.mask+" actorScope="+active.mask);
        check(mask===firstMask && active.mask===firstMask,"first target control frame inherits movement before the fade tail");
        if (!battle) check(doorClass.carriedRunDirection(mask)===(replanned ? 0 : 1),
            "only the uninterrupted source direction inherits the old double-tap");
        _root.淡出动画._currentframe=36;
        transitionClass.clear();
        guest.currentFrame=102;
        guest.onSocketData(wire(2,source,firstMask,afterRelease,(firstMask&128)!=0 ? 112 : 0,doubleTapRole));
        guest.commitPassiveInput();
        mask=doorClass.controlMask(target.hero,102,true);
        check(mask===afterRelease && doorClass.carriedRunDirection(mask)===0,
            "release drops the relevant held level in the active epoch");
        doorClass.cancel();
        projection.detachHeroBinding();
        target.removeMovieClip();
    }

    private static function reveal(world:MovieClip,scene:Number,descriptor:Object):Void {
        var fade:Object=_root.淡出动画;
        fade._currentframe=30;
        fade.play=function():Void {};
        transitionClass._session={fade:fade,identity:fade.__transitionProjectionIdentity,phase:"reveal",
            requestId:"tr:2",revision:4,worldReady:true,revealed:false,readyWorld:world,
            readyIdentity:world.__stageReturnWorldIdentity,targetScene:scene,doorCarry:descriptor};
        transitionClass.presented({requestId:"tr:2",revision:4,kind:"revealed"});
    }

    private static function runLoaded():Void {
        passed=failed=0;
        // Late lookup keeps the compiler from embedding duplicate versions of these classes.
        var packageRoot:Object=_global.org.flashNight;
        doorClass=packageRoot.arki.scene.BattleDoorInput;
        playerClass=packageRoot.arki.scene.PlayerSceneLifecycle;
        runClass=packageRoot.arki.scene.StageRunSession;
        lightingClass=packageRoot.arki.weather.WorldLightingBridge;
        serverClass=packageRoot.neur.Server.ServerManager;
        transitionClass=packageRoot.arki.ui.SceneTransitionService;
        statClass=packageRoot.arki.unit.PlayerStatRefreshCoordinator;
        if (typeof doorClass.controlMask != "function" || typeof serverClass.prototype.onSocketData != "function"
                || typeof transitionClass.clear != "function") {
            check(false,"compiled Shared SWF did not export the input and reveal paths");
            report();
            return;
        }
        var saved:Object={world:_root.gameworld,input:_root.GameInput,fade:_root.淡出动画,
            slot:_root.savePath,actor:_root.控制目标,marker:_root.关卡标志,run:_root.奔跑键,
            paused:_root.暂停,battle:_root.当前为战斗地图,mouse:_root.全鼠标控制};
        var bridge:Object=playerClass, stage:Object=runClass;
        var originalReady:Function=bridge.isReady,originalRun:Function=stage.getRunAuthority,
            originalId:Function=stage.getCurrentRunId;
        var originalSend:Function=transitionClass.sendOverride;
        var holder:MovieClip=_root.createEmptyMovieClip("__battleDoorRuntime",_root.getNextHighestDepth());
        var run:Object={runId:"run.7122381.1",outcome:"active",life:"alive"};
        try {
            bridge.isReady=function(gate:Object):Boolean {return gate != null && gate === _root.gameworld.__playerSceneGate;};
            stage.getRunAuthority=function():Object {return run;};
            stage.getCurrentRunId=function():String {return run.runId;};
            transitionClass.sendOverride=function(payload:Object):Boolean {return true;};
            _root.savePath="battle_door_native_fixture";_root.控制目标="hero";_root.关卡标志="wuxianguotu_1";
            _root.奔跑键=16;_root.暂停=false;_root.全鼠标控制=false;
            journey(holder,false,true,false);
            // #438：残留旧标志不能恢复全鼠标行为，也不能关闭现役键盘承接。
            _root.全鼠标控制=true;
            journey(holder,true,true,false);
            _root.全鼠标控制=false;
            journey(holder,true,false,false);
            journey(holder,true,false,true);
        } catch (error) {
            check(false,"fixture raised "+error);
        } finally {
            doorClass.cancel();
            holder.removeMovieClip();
            bridge.isReady=originalReady;stage.getRunAuthority=originalRun;stage.getCurrentRunId=originalId;
            transitionClass.sendOverride=originalSend;
            _root.gameworld=saved.world;_root.GameInput=saved.input;_root.淡出动画=saved.fade;
            _root.savePath=saved.slot;_root.控制目标=saved.actor;_root.关卡标志=saved.marker;
            _root.奔跑键=saved.run;_root.暂停=saved.paused;_root.当前为战斗地图=saved.battle;_root.全鼠标控制=saved.mouse;
        }
        report();
    }

    private static function report():Void {
        trace("BattleDoorRuntimeTest Tests Passed: "+passed);
        trace("BattleDoorRuntimeTest Tests Failed: "+failed);
        _root.__battleDoorRuntimeFinished();
    }

    public static function runAllTests():Void {
        var holder:MovieClip=_root.createEmptyMovieClip("__battleDoorModules",_root.getNextHighestDepth());
        var resident:MovieClip=holder.createEmptyMovieClip("resident",1);
        var shared:MovieClip=holder.createEmptyMovieClip("shared",2);
        var loader:MovieClipLoader=new MovieClipLoader();
        var suite:Object=BattleDoorRuntimeTest;
        var listener:Object={};
        listener.onLoadInit=function(target:MovieClip):Void {
            if (target === resident) {
                if (!loader.loadClip("asLoaderShared.swf",shared)) this.onLoadError(shared,"rejected",0);
            } else if (target === shared) {
                trace("[BattleDoorRuntime] loaded compiled Resident and Shared SWFs");
                suite.runLoaded();
            }
        };
        listener.onLoadError=function(target:MovieClip,code:String,status:Number):Void {
            trace("[BattleDoorRuntime FAIL] module load "+code+" status="+status);
            _root.__battleDoorRuntimeFinished();
        };
        loader.addListener(listener);
        if (!loader.loadClip("asLoader.swf",resident)) listener.onLoadError(resident,"rejected",0);
    }
}
