import org.flashNight.arki.spatial.move.GroundTargetMotion;
import org.flashNight.arki.collision.CollisionLayerRenderer;
import org.flashNight.arki.bullet.BulletComponent.Collider.AABBCollider;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.UpdateEventComponent;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.neur.ScheduleTimer.UnitUpdateWheel;
import org.flashNight.neur.Event.EventDispatcher;
import org.flashNight.neur.Server.CombatMotionTelemetry;
import org.flashNight.naki.DataStructures.Dictionary;

/** Isolated FP20 contracts. Never loaded by the resident/production TestLoader. */
class org.flashNight.arki.spatial.move.EnemyMotionTest {
    private static var api:Object;
    private static var config:Object;
    private static var codec:LiteJSON;
    private static var saved:Object;
    private static var world:MovieClip;
    private static var actor:MovieClip;
    private static var target:MovieClip;
    private static var action:MovieClip;
    private static var wall:MovieClip;
    private static var driver:MovieClip;
    private static var depth:DepthManager;
    private static var wheel:UnitUpdateWheel;
    private static var owner:Object;
    private static var observer:Object;
    private static var rows:Array;
    private static var passed:Number;
    private static var failed:Number;
    private static var renderFrame:Number;
    private static var cullTicks:Number;
    private static var firstHidden:Number;
    private static var wheelStarted:Boolean;
    private static var finished:Boolean;

    private static function emit(row:Object):Void {
        row.schema = "enemy-motion-native/v1";
        row.runId = config.runId; row.inputDigest = config.inputDigest;
        row.mode = config.mode; row.variant = config.variant;
        trace("ENEMY_MOTION_NATIVE " + codec.stringifySafe(row));
    }

    private static function check(ok:Boolean, id:String, note:String):Void {
        if (ok) passed++; else { failed++; trace("[FAIL] EnemyMotionTest " + id); }
        emit({kind:"assert", id:id, ok:ok, note:note});
    }

    private static function place(clip:MovieClip, x:Number, z:Number):Void {
        clip._x=x; clip._y=z; clip.Z轴坐标=z;
    }

    private static function shape(clip:MovieClip, x:Number, z:Number, w:Number, h:Number):Void {
        clip.beginFill(0x6688AA);
        clip.moveTo(x,z); clip.lineTo(x+w,z); clip.lineTo(x+w,z+h);
        clip.lineTo(x,z+h); clip.lineTo(x,z); clip.endFill();
    }

    private static function makeTarget(name:String, x:Number, z:Number):MovieClip {
        var clip:MovieClip=world.createEmptyMovieClip(name, world.getNextHighestDepth());
        place(clip,x,z); clip.hp=100; clip.是否为敌人=false;
        Dictionary.getStaticUID(clip);
        return clip;
    }

    private static function makeActor():Void {
        var receipt:Object=depth.reserveAttachment(world,{});
        actor=world.createEmptyMovieClip("enemy",receipt.depth);
        actor.__dmOwner=receipt.owner;
        depth.acceptAttachment(actor,receipt);
        place(actor,400,200); actor.hp=100; actor.是否为敌人=true;
        actor.方向="右"; actor.状态="攻击"; actor.浮空=false; actor.飞行浮空=false;
        actor.__cullState={outCount:0}; actor.fixtureUpdates=0;
        actor.攻击目标="target";
        Dictionary.getStaticUID(actor);
        shape(actor.createEmptyMovieClip("area",5),-5,-15,10,15);
        actor.aabbCollider=new AABBCollider(0,0,0,0);
        actor.aabbCollider.nativeUpdate=actor.aabbCollider.updateFromUnitArea;
        actor.aabbCollider.updateFromUnitArea=function(unit:MovieClip):Void {
            unit.fixtureUpdates++;
            this.nativeUpdate.call(this,unit);
        };
        actor.方向改变=function(value:String):Void { this.方向=value; };
        actor.aabbCollider.updateFromUnitArea(actor); actor.fixtureUpdates=0;
        actor.dispatcher={publish:function(eventName:String, unit:MovieClip):Void {
            if(eventName==="UpdateEventComponent") {
                org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.UpdateEventComponent.onMapElementUpdate(unit);
                unit.fixtureCullCalls++;
            }
        }};
        depth.updateDepth(actor,actor._y); depth.installHijack(actor);
        action=actor.createEmptyMovieClip("man",3);
        Dictionary.getStaticUID(action);
    }

    private static function newWorld():Void {
        if(observer!=undefined) { CombatMotionTelemetry.removeEnemyObserver(observer); observer=undefined; }
        if(world!=undefined) {
            if(depth!=undefined) depth.beginTeardown();
            world.removeMovieClip();
        }
        world=_root.createEmptyMovieClip("__enemyMotionNativeWorld",9000);
        _root.gameworld=world; Dictionary.getStaticUID(world);
        depth=new DepthManager(world);
        DepthManager.instance=depth; depth.calibrate(0,700);
        wall=world.createEmptyMovieClip("wall",20); _root.collisionLayer=wall;
        Dictionary.getStaticUID(wall);
        makeActor(); target=makeTarget("target",700,240);
        owner=api.beginEnemyAction(action);
    }

    private static function reset():Void {
        newWorld(); _root.暂停=false;
        _root.Xmin=0; _root.Xmax=1000; _root.Ymin=0; _root.Ymax=700;
    }

    private static function state():Array {
        var box:Object=actor.aabbCollider;
        return [actor._x,actor.Z轴坐标,actor._y,actor.起始Y,actor.方向,actor._xscale,
            actor.getDepth(),box.left,box.right,box.top,box.bottom,actor.fixtureUpdates];
    }

    private static function same(before:Array):Boolean {
        var after:Array=state();
        for(var i:Number=0;i<before.length;i++) if(before[i]!==after[i]) return false;
        return true;
    }

    private static function follow(keep:Number):Boolean {
        return api.followEnemyAxes(action,keep,owner);
    }

    private static function geometry():Void {
        reset();
        check(typeof owner=="object" && owner.active===true,"owner.created","plain action owner");
        check(follow(160) && actor._x==540 && actor.Z轴坐标==240 && actor.方向=="右",
            "geometry.front-right","160px, Z then X, facing preserved");
        reset(); actor.方向="左"; place(target,100,240);
        check(follow(160) && actor._x==260 && actor.方向=="左","geometry.front-left","left facing");
        reset(); place(target,220,200);
        check(follow(160) && actor._x==60 && actor.方向=="右","geometry.cross-body","retreat without turning");
        var ok:Boolean=true;
        for(var i:Number=-1;i<=1;i++) {
            reset(); place(target,560+i*0.1,200);
            ok=follow(160) && Math.abs(actor._x-(400+i*0.1))<0.051 && ok;
        }
        check(ok,"geometry.keep-epsilon","160 plus/minus 0.1 native twip tolerance");
        reset(); place(target,560,200);
        check(follow(160) && actor.fixtureUpdates==0,"geometry.zero","no AABB update on zero move");
        reset(); place(actor,250,200); place(target,450,300); shape(wall,340,195,10,10);
        var zx:Boolean=follow(0);
        place(actor,250,200); api.captureTarget(action);
        var xz:Boolean=api.followAxes(action,0);
        check(zx && !xz,"geometry.zx-only","real obstacle accepts Z/X and rejects X/Z");
        reset(); place(actor,250,200); place(target,450,300); shape(wall,245,240,10,20);
        zx=follow(0); var unchanged:Boolean=actor._x==250 && actor.Z轴坐标==200;
        api.captureTarget(action); xz=api.followAxes(action,0);
        check(!zx && unchanged && xz,"geometry.xz-only","opposite path order counterexample");
        reset(); place(actor,100,200); place(target,10,200); var before:Array=state();
        check(!follow(160) && same(before),"geometry.outside-endpoint","outside map despite empty hitTest");
        reset(); place(actor,850,200); place(target,990,200); shape(wall,900,0,2.5,700); before=state();
        check(!follow(0) && same(before),"geometry.wall-ring","finite wall, no endpoint-only tunnelling");
        ok=true;
        for(i=0;i<4;i++) {
            reset(); place(target,700,200); shape(wall,450+i*0.5,190,2.5,20);
            before=state(); ok=!follow(0) && same(before) && ok;
        }
        check(ok,"geometry.thin-wall","2.5px across phases; sub-sample walls remain outside guarantee");
        reset(); place(actor,100,200); place(target,900,200); before=state();
        check(!follow(0) && same(before),"geometry.path-budget","800px request is bounded rejection");
        reset(); before=state();
        check(!follow(NaN) && !follow(Infinity) && !follow(undefined) && !follow(1e100) && same(before),
            "geometry.invalid-values","NaN Infinity undefined huge finite");
        reset(); shape(wall,395,195,10,10); before=state();
        check(!follow(160) && same(before),"geometry.invalid-origin","refusal, no implicit recovery");
    }

    private static function identities():Void {
        reset(); target.hp=0; var before:Array=state();
        check(!follow(160) && same(before),"identity.target-dead","dead selected target");
        reset(); var other:MovieClip=makeTarget("other",600,220); actor.攻击目标="other";
        check(follow(160) && actor._x==440,"identity.target-selection","explicit different-name next segment permitted");
        reset(); var priorTargetUID:Number=target.__dictUID;
        target.removeMovieClip(); target=makeTarget("target",700,240); before=state();
        check(target.__dictUID!==priorTargetUID && !follow(160) && same(before),
            "identity.same-name-target","same name cannot renew an old action lock");
        reset(); var priorAction:MovieClip=action; var oldOwner:Object=owner;
        action.removeMovieClip(); action=actor.createEmptyMovieClip("man",3); owner=api.beginEnemyAction(action);
        before=state();
        check(priorAction===action && oldOwner.actionUID!==owner.actionUID
            && !api.followEnemyAxes(priorAction,160,oldOwner) && same(before),
            "identity.same-name-action","native MovieClip path rebinding, old plain owner rejected");
        reset(); var priorActor:MovieClip=actor; oldOwner=owner;
        depth.destroyMovieClip(actor,actor.__dmOwner); makeActor(); owner=api.beginEnemyAction(action); before=state();
        check(priorActor===actor && oldOwner.actorUID!==owner.actorUID
            && !api.followEnemyAxes(action,160,oldOwner) && same(before),
            "identity.same-name-actor","ordinary beast transformation identity model");
        reset(); var priorWorld:MovieClip=world; oldOwner=owner;
        newWorld(); before=state();
        check(priorWorld===world && oldOwner.worldUID!==owner.worldUID
            && !api.followEnemyAxes(action,160,oldOwner) && same(before),
            "identity.same-name-world","new scene at the same MovieClip path");
        reset(); oldOwner=owner; owner=api.beginEnemyAction(action); before=state();
        var rejected:Boolean=!api.followEnemyAxes(action,160,oldOwner) && same(before);
        api.endEnemyAction(action,oldOwner);
        check(rejected && action.enemyMotionOwner===owner && follow(160),
            "identity.action-reentry","old callback cannot move or clear the new owner");
    }

    private static function instrumentWall(kind:String):Void {
        wall.fixtureKind=kind; wall.fixtureChecks=0; wall.fixtureNativeHit=wall.hitTest;
        wall.hitTest=function(x:Number,z:Number,precise:Boolean):Boolean {
            var nativeHit:Function=this.fixtureNativeHit;
            this.fixtureChecks++;
            if(this.fixtureChecks==3) org.flashNight.arki.spatial.move.EnemyMotionTest.mutateDuringSample(this.fixtureKind);
            return nativeHit.call(this,x,z,precise);
        };
    }

    public static function mutateDuringSample(kind:String):Void {
        if(kind=="target") { target.removeMovieClip(); target=makeTarget("target",700,240); }
        else if(kind=="cancel") { api.endEnemyAction(action,owner); action.fixtureNextOwner=api.beginEnemyAction(action); }
        else if(kind=="revision") CollisionLayerRenderer.revision++;
        else if(kind=="flight-owner") actor.flyID=83;
        else if(kind=="impact") { actor.状态="受击"; actor._y-=20; }
        else if(kind=="layer") {
            wall.removeMovieClip(); wall=world.createEmptyMovieClip("wall",20);
            Dictionary.getStaticUID(wall); _root.collisionLayer=wall;
        }
    }

    private static function transactionalCases():Void {
        var kinds:Array=["target","cancel","revision","layer"];
        var ids:Array=["identity.sample-target-replace","identity.sample-cancel","geometry.revision-change","identity.sample-layer-replace"];
        for(var i:Number=0;i<kinds.length;i++) {
            reset(); instrumentWall(kinds[i]); var before:Array=state();
            check(!follow(160) && same(before),ids[i],"fault injected during real native hitTest; no motion writes");
        }
        reset(); actor.flyID=82; instrumentWall("flight-owner"); before=state();
        check(!follow(160) && actor.flyID==83 && same(before),"height.flight-owner","preserve superseding flight");
        reset(); before=state();
        var manager:Object=depth;
        manager.updateDepth=function(mc:MovieClip,y:Number):Boolean {return false;};
        check(!follow(160) && same(before) && owner.reason=="depth-rejected",
            "depth.refusal","depth refusal leaves position, starting Y and collider intact");
        delete manager.updateDepth;
        reset(); var first:Boolean=follow(160); target.hp=0; before=state();
        check(first && !follow(160) && same(before) && owner.reason=="invalid-target" && owner.targetUID===undefined,
            "identity.dead-after-ok","early rejection clears previous successful request");
        reset(); instrumentWall("impact"); before=state();
        check(!follow(160) && actor._x==before[0] && actor.Z轴坐标==before[1]
            && actor._y==before[2]-20 && actor.fixtureUpdates==before[11],
            "impact.interrupt","preserves the independent hit displacement; stale movement rejected");
        reset(); actor.浮空=true; actor._y=120; actor.起始Y=200;
        check(follow(160) && actor.Z轴坐标-actor._y==80 && actor.起始Y==240,
            "height.airborne","ground delta preserves display altitude and startY");
        reset(); actor.飞行浮空=true; actor._y=140;
        check(follow(160) && actor.Z轴坐标-actor._y==60 && actor.飞行浮空===true,
            "height.flight","legal flight is not flattened");
        reset(); actor.浮空=true; actor._y=120; delete actor.起始Y; before=state();
        check(!follow(160) && same(before),"height.invalid-startY","required airborne origin missing, whole request refused");
        reset(); actor.浮空=true; actor.飞行浮空=true; actor.刚体=true; actor.fixtureKnockback={};
        var impulse:Object=actor.fixtureKnockback; var next:Object=api.beginEnemyAction(action);
        api.endEnemyAction(action,owner);
        check(action.enemyMotionOwner===next && actor.浮空===true && actor.飞行浮空===true
            && actor.刚体===true && actor.fixtureKnockback===impulse,
            "lifecycle.end-preserves","owner-only cancellation leaves other motion sources intact");
    }

    private static function observe(row:Object):Void {
        rows.push(row);
        emit({kind:"observation", observation:row});
    }

    private static function startObserver(limit:Number, emissions:Boolean):Void {
        rows=[];
        observer=CombatMotionTelemetry.installEnemyObserver(actor,{runId:config.runId,
            inputDigest:config.inputDigest,limit:limit,emissions:emissions,sink:observe});
    }

    private static function lastKind(kind:String):Object {
        for(var i:Number=rows.length-1;i>=0;i--) if(rows[i].kind==kind) return rows[i];
        return undefined;
    }

    private static function observationCases():Void {
        reset();
        check(!CombatMotionTelemetry.enemyObserverEnabled,"observer.default-off","no observer installed on normal path");
        var transfer:Function=_root.子弹区域shoot传递; var legacy:Function=_root.子弹区域shoot;
        _root.子弹区域shoot传递=function(props:Object):Object {
            return {motionEvidence:props.motionEvidence,发射者名:props.发射者};
        };
        var gate:Function=_root.子弹区域shoot传递;
        gate["__cfxAncientShotGate"]=true;
        _root.子弹区域shoot=function():Object {
            return _root.子弹区域shoot传递({发射者:arguments[9]});
        };
        try {
            startObserver(100,true);
            var gatePreserved:Boolean=(_root.子弹区域shoot传递["__cfxAncientShotGate"]===true);
            var props:Object={发射者:actor._name};
            var bullet:Object=_root.子弹区域shoot传递(props);
            var stamp:Object=bullet.motionEvidence;
            owner=api.beginEnemyAction(action);
            var nextBullet:Object=_root.子弹区域shoot传递(props);
            check(stamp.actorUID===actor.__dictUID && stamp.actionUID===action.__dictUID
                && stamp.worldUID===world.__dictUID && !props.hasOwnProperty("motionEvidence")
                && stamp.ownerGeneration>0 && nextBullet.motionEvidence.ownerGeneration>stamp.ownerGeneration
                && nextBullet.motionEvidence.actionUID===stamp.actionUID,
                "observer.emission-capture","emission identity and plain owner generation captured before dispatch; source property restored");
            var legacyBullet:Object=_root.子弹区域shoot("",1,0,"","",1,0,0,"",actor._name);
            check(legacyBullet.motionEvidence.channel=="legacy-shoot",
                "observer.legacy-emission","a1 legacy entry stamps identity before forwarding");
            var captured:Number=stamp.actorUID; var oldActor:MovieClip=actor;
            depth.destroyMovieClip(actor,actor.__dmOwner); makeActor(); owner=api.beginEnemyAction(action);
            CombatMotionTelemetry.settlement(stamp,oldActor,target,true,false,100);
            var hit:Object=lastKind("settlement");
            check(hit.actorUID===captured && hit.currentShooterUID===actor.__dictUID
                && hit.actorUID!==hit.currentShooterUID && hit.sourceStillCurrent===false && hit.ownerGeneration===stamp.ownerGeneration,
                "observer.rebound-settlement","consumption records old emission identity, never forges it from the rebound MC");
            var closed:Object=CombatMotionTelemetry.removeEnemyObserver(observer); observer=undefined;
            check(gatePreserved && _root.子弹区域shoot传递===gate && closed.stopped && !closed.conflict && !CombatMotionTelemetry.enemyObserverEnabled,
                "observer.cleanup","selected wrappers removed; no permanent probe");
        } finally {
            if(observer!=undefined) CombatMotionTelemetry.removeEnemyObserver(observer);
            observer=undefined; _root.子弹区域shoot传递=transfer; _root.子弹区域shoot=legacy;
        }
        reset(); actor.dispatcher=new EventDispatcher();
        var inheritedPublish:Function=actor.dispatcher.publish;
        startObserver(2,false);
        CombatMotionTelemetry.observeEnemyMotion("bounded",action,owner,true);
        check(!CombatMotionTelemetry.enemyObserverEnabled && rows.length==2
            && !actor.dispatcher.hasOwnProperty("publish") && actor.dispatcher.publish===inheritedPublish,
            "observer.bounded","event cap stops and restores observer");
        observer=undefined;
    }

    private static function depthCases():Void {
        reset(); startObserver(40,false);
        actor.swapDepths(205);
        CombatMotionTelemetry.observeEnemyMotion("depth-positive",action,owner,true);
        var row:Object=lastKind("depth-positive");
        check(row.hookInstalled===true && row.depthMatches===true && row.ownerMode=="managed",
            "depth.hook-positive","real manager, hook, owner and ledger agree");
        var ledger:Number=depth.getDepth(actor,actor.__dmOwner);
        MovieClip.prototype.swapDepths.call(actor,200);
        CombatMotionTelemetry.observeEnemyMotion("depth-injected",action,owner,true);
        row=lastKind("depth-injected");
        check(row.actualDepth==200 && row.ledgerDepth==ledger && !row.depthMatches,
            "depth.native-bypass-diagnostic","fixture-only raw swap; not a production reachability claim");
        check(actor.getDepth()==200,"depth.observer-no-repair","sampling did not repair or mutate depth");
        MovieClip.prototype.swapDepths.call(actor,ledger);
        depth.removeHijack(actor,actor.__dmOwner);
        CombatMotionTelemetry.observeEnemyMotion("depth-no-hook",action,owner,true);
        row=lastKind("depth-no-hook");
        check(!row.hookInstalled && row.depthMatches,"depth.hook-negative","missing hook observed separately from current depth mismatch");
        depth.installHijack(actor);
        CombatMotionTelemetry.removeEnemyObserver(observer); observer=undefined;
    }

    private static function beginCulling():Void {
        reset(); wheel=UnitUpdateWheel.I();
        if(wheel.getStats().totalUnits!=0) {
            check(false,"cull.isolation","existing wheel units; fixture refuses to reset shared wheel"); finish(); return;
        }
        _root.Xmax=Stage.width+600;
        place(actor,Stage.width+200,200); actor.fixtureCullCalls=0;
        actor._visible=true; actor.__cullState.outCount=0;
        startObserver(80,false); wheel.add(actor); wheelStarted=true;
        renderFrame=0; cullTicks=0; firstHidden=0;
        driver=_root.createEmptyMovieClip("__enemyMotionNativeDriver",9001);
        driver.onEnterFrame=function():Void { org.flashNight.arki.spatial.move.EnemyMotionTest.tick(); };
    }

    public static function tick():Void {
        if(finished) return;
        renderFrame++; _root.帧计时器.当前帧数=renderFrame; _root.server.currentFrame=renderFrame;
        wheel.tick(); cullTicks=actor.fixtureCullCalls;
        if(!actor._visible && firstHidden==0) firstHidden=renderFrame;
        if(renderFrame==12) {
            check(cullTicks==3 && firstHidden==12 && actor.__cullState.outCount==3,
                "cull.render-schedule","three production cull decisions after twelve actual onEnterFrame ticks");
            place(actor,400,200);
        } else if(renderFrame==16) {
            check(actor._visible && actor.__cullState.outCount==0 && cullTicks==4,
                "cull.show-again","visibility recovers at the next scheduled update");
            actor.man._x=5000; shape(actor.man,0,0,10,10);
        } else if(renderFrame==20) {
            var b:Object=actor.getBounds(_root);
            check(actor._visible && actor.Z轴坐标==200 && b.xMax>Stage.width,
                "cull.nested-bounds","large nested visual bounds do not prove illegal ground position");
            finish();
        }
    }

    private static function performance():Void {
        var totalStarted:Number=getTimer();
        var counts:Array=[1,8,32];
        for(var c:Number=0;c<counts.length;c++) {
            reset(); var trials:Array=[]; var accepted:Number=0; var requested:Number=0;
            var hitCalls:Number=0; wall.fixtureNativeHit=wall.hitTest; wall.fixtureChecks=0;
            wall.hitTest=function(x:Number,z:Number,precise:Boolean):Boolean {
                this.fixtureChecks++; return this.fixtureNativeHit.call(this,x,z,precise);
            };
            for(var warm:Number=0;warm<30;warm++) { place(actor,400,200); follow(160); }
            wall.fixtureChecks=0;
            for(var batch:Number=0;batch<120;batch++) {
                var started:Number=getTimer();
                for(var i:Number=0;i<counts[c];i++) {
                    place(actor,400,200); requested++;
                    if(follow(160)) accepted++;
                }
                var elapsed:Number=getTimer()-started;
                trials.push(elapsed);
                if(elapsed>100 || getTimer()-totalStarted>5000) {
                    check(false,"performance.stop-budget","microbenchmark stopped at 100ms/batch or 5000ms total; not a performance pass");
                    finish(); return;
                }
            }
            emit({kind:"performance",caseId:"dense-"+counts[c],samples:trials,
                requests:requested,accepted:accepted,hitTests:wall.fixtureChecks,
                actors:1,requestsPerBatch:counts[c],ownerObjects:1,
                gcMeasured:false,wholeFrameMeasured:false,diagnostics:false});
        }
        finish();
    }

    public static function runAllTests():Void {
        api=org.flashNight.arki.spatial.move.GroundTargetMotion;
        config=_root.__enemyMotionNativeConfig; codec=new LiteJSON();
        passed=failed=0; finished=false; wheelStarted=false;
        emit({kind:"begin",playerVersion:System.capabilities.version,
            viewportWidth:Stage.width,viewportHeight:Stage.height,seed:config.seed,
            fixture:"real-MovieClip-native-hitTest-real-depth-production-culling",productionJourney:false});
        saved={world:_root.gameworld,layer:_root.collisionLayer,depth:DepthManager.instance,
            xMin:_root.Xmin,xMax:_root.Xmax,zMin:_root.Ymin,zMax:_root.Ymax,
            pause:_root.暂停,clock:_root.帧计时器,server:_root.server,debug:_root.调试模式,
            revision:CollisionLayerRenderer.revision};
        _root.帧计时器={当前帧数:0,server:{currentFrame:0}}; _root.server={currentFrame:0}; _root.调试模式=false;
        if(typeof api.beginEnemyAction!="function" || typeof api.followEnemyAxes!="function" || typeof api.endEnemyAction!="function") {
            check(false,"api.available","candidate enemy API missing; not a skipped pass"); finish(); return;
        }
        try {
            if(config.mode=="performance") { performance(); return; }
            geometry(); identities(); transactionalCases(); observationCases(); depthCases(); beginCulling();
        } catch(error) {
            check(false,"fixture.exception",String(error)); finish();
        }
    }

    private static function finish():Void {
        if(finished) return; finished=true;
        if(driver!=undefined) { delete driver.onEnterFrame; driver.removeMovieClip(); driver=undefined; }
        if(wheelStarted) { wheel.remove(actor); wheelStarted=false; }
        if(observer!=undefined) { CombatMotionTelemetry.removeEnemyObserver(observer); observer=undefined; }
        if(depth!=undefined) depth.beginTeardown();
        if(world!=undefined) world.removeMovieClip();
        _root.gameworld=saved.world; _root.collisionLayer=saved.layer; DepthManager.instance=saved.depth;
        _root.Xmin=saved.xMin; _root.Xmax=saved.xMax; _root.Ymin=saved.zMin; _root.Ymax=saved.zMax;
        _root.暂停=saved.pause; _root.帧计时器=saved.clock; _root.server=saved.server;
        _root.调试模式=saved.debug; CollisionLayerRenderer.revision=saved.revision;
        check(!CombatMotionTelemetry.enemyObserverEnabled && _root.gameworld===saved.world,
            "cleanup.fixture","restored globals and observer; production source unchanged");
        emit({kind:"summary",passed:passed,failed:failed,cleanup:true});
        trace("EnemyMotionTest Tests Passed: "+passed);
        trace("EnemyMotionTest Tests Failed: "+failed);
        emit({kind:"end",status:failed==0?"PASS":"FAIL"});
        _root.__enemyMotionNativeComplete();
    }
}
