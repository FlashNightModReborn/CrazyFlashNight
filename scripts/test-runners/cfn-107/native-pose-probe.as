// Explicit isolated TestLoader include only. Like native-commit-probe.as, this
// observes existing controller/emission events; it never creates input intent,
// sets pilot flags, advances a rig, aims a weapon or changes a reload owner.
// Diagnostic logging/coordinate transforms make this unsuitable for perf gates.
_root.attachCfn107PoseProbe = function(unit:Object, runId:String, options:Object):Object {
    if (unit == null || unit.dispatcher == null || typeof unit.dispatcher.subscribe != "function"
            || typeof unit.dispatcher.unsubscribe != "function" || options == null) return null;
    if (_root.gameworld == null || _root.gameworld.__stageReturnWorldIdentity == null
            || unit._parent !== _root.gameworld) return null;
    if (unit.__cfn107PoseObserver != null && !unit.__cfn107PoseObserver.detached) return null;
    if (typeof runId != "string" || runId.length < 1 || runId.length > 96
            || runId.indexOf("\t") >= 0 || runId.indexOf("\n") >= 0 || runId.indexOf("\r") >= 0) return null;
    if (options.variant != "baseline" && options.variant != "candidate") return null;
    var maxSamples:Number = Number(options.maxSamples);
    if ((maxSamples-maxSamples) != 0 || maxSamples < 1 || maxSamples > 1800 || Math.floor(maxSamples) != maxSamples) return null;
    if (_root.__cfn107ProbeSerial == undefined) _root.__cfn107ProbeSerial = 0;
    var probe:Object = {unit:unit, dispatcher:unit.dispatcher, world:_root.gameworld,
        worldStamp:_root.gameworld.__stageReturnWorldIdentity, runId:runId, variant:options.variant,
        caseId:String(options.caseId), conditionsKey:String(options.conditionsKey),
        sourceSha:String(options.sourceSha), maxSamples:maxSamples,
        serial:++_root.__cfn107ProbeSerial, seq:0, frames:0, attempts:0, commits:0,
        manId:0, poseId:0, rebuilds:0, lastToken:null, lastSystemFrame:-1, pending:{}, seen:{}, detached:false,
        identities:[],
        json:new LiteJSON(), muzzle:{x:0,y:0}, front:{x:0,y:0}};
    unit.__cfn107PoseObserver = probe;
    // IDs are scoped to this run and refer only to ordinary Object identities.
    // Never serialize a MovieClip, the world stamp, or the pose token itself.
    probe.identity = function(token:Object):Number {
        if (token == null) return 0;
        for (var i:Number=0;i<probe.identities.length;i++) {
            if (probe.identities[i] === token) return i+1;
        }
        probe.identities.push(token);
        return probe.identities.length;
    };
    probe.unitId=probe.identity(probe);
    probe.worldId=probe.identity(probe.worldStamp);
    probe.num = function(value):Object {
        var n:Number = Number(value);
        return value != undefined && value != null && (n-n) == 0 ? n : null;
    };
    probe.emit = function(kind:String, data:Object):Void {
        var row:Object = {v:1, runId:probe.runId, seq:++probe.seq, kind:kind,
            gameFrame:probe.num(_root.server.gameFrame), systemFrame:probe.num(_root.server.currentFrame),
            rigFrame:probe.num(_root.帧计时器.当前帧数),
            flashMs:getTimer(), data:data};
        trace("CFN107_POSE\t" + probe.json.stringifySafe(row));
    };
    probe.sameWorld = function():Boolean {
        return probe.unit.__cfn107PoseObserver === probe && probe.unit.dispatcher === probe.dispatcher
            && _root.gameworld.__stageReturnWorldIdentity === probe.worldStamp
            && probe.unit._parent === _root.gameworld;
    };
    probe.pose = function():Object {
        var u:Object = probe.unit;
        var man:Object = u.man;
        var token:Object = man.__gunPoseToken;
        var tokenSource:String = man == null ? "missing" : "pose";
        if (man != null && token == null) {
            tokenSource = "observer";
            var mark:Object = man.__cfn107ObservedMan;
            if (mark == null || mark.observer !== probe) {
                mark = {observer:probe};
                man.__cfn107ObservedMan = mark;
            }
            token = mark;
        }
        if (token != null && token !== probe.lastToken) {
            if (probe.manId > 0) probe.rebuilds++;
            probe.manId++;
            probe.lastToken = token;
            probe.poseId = probe.identity(token);
        }
        var p:Object = man.__gunPoseProbe || {};
        var session:Object = u.__tacticalAimSession || {};
        var pointer:Object = session.pointer || {};
        var cell:Object = _root.GameInput || {snapshot:{}};
        return {mode:String(u.攻击模式),direction:String(u.方向),state:String(u.状态),
            unitId:probe.unitId,worldId:probe.worldId,poseId:token == null ? 0 : probe.poseId,
            manId:probe.manId,tokenSource:tokenSource,rebuilds:probe.rebuilds,
            profile:p.profileName == undefined ? null : String(p.profileName),
            profileMinAngle:probe.num(p.profileMinAngle),profileMaxAngle:probe.num(p.profileMaxAngle),
            attachCount:probe.num(u.__persistentGunAttachCount),ready:p.ready === true,
            advances:probe.num(p.advances),samples:probe.num(p.samples),commits:probe.num(p.commits),
            lastAdvanceFrame:probe.num(p.lastAdvanceFrame),solves:probe.num(p.solves),poseWrites:probe.num(p.poseWrites),
            authorPoseWrites:probe.num(p.authorPoseWrites),guideReads:probe.num(p.guideReads),fallbacks:probe.num(p.fallbacks),
            commitsMain:probe.num(p.commitsMain),commitsSub:probe.num(p.commitsSub),
            projectiles:probe.num(p.projectiles),paused:_root.暂停 === true,reloading:man.换弹标签 === true,
            inputGate:cell.gateOpen === true,keyboardEpoch:probe.num(cell.snapshot.keyboardEpoch),
            manualEnabled:u.__tacticalMouseAim === true,manualValid:session.manualValid === true,
            pointerValid:session.manualValid === true && pointer.valid === true,
            pointerEpoch:probe.num(pointer.pointerEpoch),geometry:probe.num(pointer.geometryVersion),
            pointerSequence:probe.num(pointer.sequence),aimSource:session.lastReason == undefined ? "" : String(session.lastReason),
            basisValid:man.__gunAimBasis.valid === true};
    };
    probe.geometry = function(muzzle:Object, props:Object):Object {
        var u:Object = probe.unit;
        if (props == null) props = {};
        var result:Object = {manualProjection:props.__tacticalProjection === true,muzzleX:null,muzzleY:null,muzzleZ:probe.num(u.Z轴坐标),boreDegrees:null,
            shootX:probe.num(props.shootX),shootY:probe.num(props.shootY),shootZ:probe.num(props.shootZ),
            velocityX:probe.num(props.速度X),velocityY:probe.num(props.速度Y),
            zRatio:probe.num(props.ZY比例),zOffset:probe.num(props.Z偏移),
            fixedRotation:probe.num(props.fixedRotation),muzzleError:null,boreVelocityError:null,
            targetVelocityError:null,targetZResidual:null,targetX:null,targetY:null,targetZ:null};
        if (muzzle != null && muzzle._parent != null && typeof muzzle.localToGlobal == "function") {
            var point:Object = probe.muzzle;
            point.x=0; point.y=0;
            muzzle.localToGlobal(point); _root.gameworld.globalToLocal(point);
            result.muzzleX=probe.num(point.x);result.muzzleY=probe.num(point.y);
            var front:Object = probe.front;
            front.x=Number(muzzle._x)+256;front.y=Number(muzzle._y);
            muzzle._parent.localToGlobal(front);_root.gameworld.globalToLocal(front);
            var bx:Number=front.x-point.x;var by:Number=front.y-point.y;
            if ((bx-bx)==0 && (by-by)==0 && bx*bx+by*by>0.000001)
                result.boreDegrees=Math.atan2(by,bx)*180/Math.PI;
            if (result.shootX != null && result.shootY != null && result.muzzleX != null && result.muzzleY != null) {
                var dx:Number=result.shootX-result.muzzleX;var dy:Number=result.shootY-result.muzzleY;
                result.muzzleError=Math.sqrt(dx*dx+dy*dy);
            }
        }
        var session:Object=u.__tacticalAimSession;
        var aim:Object=session == null ? {} : session.point;
        result.targetX=probe.num(aim.worldX);result.targetY=probe.num(aim.worldY);result.targetZ=probe.num(aim.worldZ);
        if (result.velocityX != null && result.velocityY != null
                && result.velocityX*result.velocityX+result.velocityY*result.velocityY>0.000001) {
            var angle:Number=Math.atan2(result.velocityY,result.velocityX)*180/Math.PI;
            if (result.boreDegrees != null) result.boreVelocityError=probe.angleDifference(angle,result.boreDegrees);
            if (result.targetX != null && result.targetY != null && result.shootX != null && result.shootY != null)
                result.targetVelocityError=probe.angleDifference(angle,
                    Math.atan2(result.targetY-result.shootY,result.targetX-result.shootX)*180/Math.PI);
        }
        if (result.zRatio != null && result.zOffset != null && result.targetY != null && result.targetZ != null)
            result.targetZResidual=result.zRatio*result.targetY+result.zOffset-result.targetZ;
        return result;
    };
    probe.angleDifference = function(a:Number,b:Number):Number {
        var difference:Number=(a-b+540)%360-180;
        return difference < 0 ? -difference : difference;
    };
    probe.onShot = function(owner:Object,slot:String,muzzle:Object,props:Object,item:Object):Void {
        if (probe.detached || owner !== probe.unit || !probe.sameWorld()) return;
        var row:Object={slot:slot,pose:probe.pose(),geometry:probe.geometry(muzzle,props)};
        probe.attempts++;
        probe.emit("attempt",row);
        // processShot occurs before actual emission: never label this a success.
        probe.pending[slot]={seq:probe.seq,item:item};
    };
    probe.onCommit = function(owner:Object,stateName:String,remaining:Number,uiField:String,slot:String):Void {
        if (probe.detached || owner !== probe.unit || !probe.sameWorld()) return;
        var task:String=stateName=="主手射击中" ? "keepshooting" :
            (stateName=="副手射击中" ? "keepshooting2" : (stateName=="副武器射击中" ? "keepshootingSubweapon" : null));
        if (task == null) return;
        var lane:Object=owner["_fireCadence_"+task];
        if (lane == null || lane.busy || lane.retired || lane.lastFrame != _root.server.gameFrame) return;
        var seen:Object=probe.seen[task];
        if (seen != null && seen.lane === lane && seen.count == lane.count && seen.frame == lane.lastFrame) return;
        probe.seen[task]={lane:lane,count:lane.count,frame:lane.lastFrame};
        var pending:Object=probe.pending[slot];
        probe.commits++;
        probe.emit("commit",{slot:slot,channel:task,count:probe.num(lane.count),
            attemptSeq:pending != null && pending.item === owner[slot] ? pending.seq : null,
            pose:probe.pose()});
        delete probe.pending[slot];
    };
    probe.detach = function(reason:String):Void {
        if (probe.detached) return;
        probe.detached=true;
        probe.dispatcher.unsubscribe("processShot",probe.onShot,probe);
        probe.dispatcher.unsubscribe("updateBullet",probe.onCommit,probe);
        probe.emit("end",{reason:reason,frames:probe.frames,attempts:probe.attempts,commits:probe.commits,
            rebuilds:probe.rebuilds,manId:probe.manId,unitId:probe.unitId,worldId:probe.worldId,poseId:probe.poseId});
        if (probe.unit.__cfn107PoseObserver === probe) delete probe.unit.__cfn107PoseObserver;
        var mark:Object=probe.unit.man.__cfn107ObservedMan;
        if (mark != null && mark.observer === probe) delete probe.unit.man.__cfn107ObservedMan;
        probe.driver.removeMovieClip();
        probe.unit=null;probe.dispatcher=null;probe.world=null;probe.worldStamp=null;
        probe.lastToken=null;probe.identities=null;probe.pending=null;probe.seen=null;
    };
    probe.sample = function():Void {
        if (probe.detached) return;
        if (!probe.sameWorld()) {probe.detach("identity-retired");return;}
        var frame:Number=Number(_root.server.currentFrame);
        if ((frame-frame)!=0 || frame <= probe.lastSystemFrame) return;
        probe.lastSystemFrame=frame;
        probe.frames++;
        var pose:Object=probe.pose();
        var man:Object=probe.unit.man;
        var muzzle:Object=man.枪.枪.装扮.枪口位置;
        probe.emit("frame",{pose:pose,geometry:probe.geometry(muzzle,null)});
        if (probe.frames >= probe.maxSamples) probe.detach("sample-limit");
    };
    probe.driver=_root.createEmptyMovieClip("__cfn107PoseProbe"+probe.serial,_root.getNextHighestDepth());
    if (probe.driver == null) {delete unit.__cfn107PoseObserver;return null;}
    probe.driver.onEnterFrame=function():Void {probe.sample();};
    probe.dispatcher.subscribe("processShot",probe.onShot,probe);
    probe.dispatcher.subscribe("updateBullet",probe.onCommit,probe);
    probe.emit("begin",{variant:probe.variant,caseId:probe.caseId,conditionsKey:probe.conditionsKey,sourceSha:probe.sourceSha,
        maxSamples:maxSamples,unitId:probe.unitId,worldId:probe.worldId,identityScope:"run-local-ordinary-objects",
        scope:"isolated-observation",frameTiming:"instrumented-not-performance"});
    probe.sample();
    return probe;
};
