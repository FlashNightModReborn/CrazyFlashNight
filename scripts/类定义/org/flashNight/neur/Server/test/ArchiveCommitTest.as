import org.flashNight.neur.Server.SaveManager;
import org.flashNight.neur.Server.SettingsCanonicalSchema;
import org.flashNight.neur.Server.ArchiveCommitWire;
import org.flashNight.arki.key.KeyManager;
import org.flashNight.arki.weather.WeatherSystem;
import org.flashNight.arki.item.PlayerAssetTransaction;
import org.flashNight.arki.scene.BookRunClock;
import org.flashNight.arki.pause.PauseManager;
import JSON;
import FastJSON;

/** 只替换套接字出口。真实组包、设置投影、等待、对账和领域收敛均由生产类执行。 */
class org.flashNight.neur.Server.test.ArchiveCommitTest {
    private static function sample():Object {
        var values:Array = [42,55,1,1,1,1,12,1,0,1,1,0,0,1];
        var codes:Array = [87,83,65,68,74,75,82,49,50,51,52,53,54,55,56,57,48,
            32,85,73,79,80,76,72,71,67,66,78,77,47,69,70,18,81,16,17];
        var settings:Object = {};
        var keys:Array = [];
        for (var i:Number = 0; i < 14; i++) {
            var booleanField:Boolean = false;
            for (var j:Number = 0; j < SettingsCanonicalSchema.BOOLEAN_INDEXES.length; j++) {
                if (SettingsCanonicalSchema.BOOLEAN_INDEXES[j] == i) booleanField = true;
            }
            settings[SettingsCanonicalSchema.SETTING_IDS[i]] = booleanField ? values[i] == 1 :
                i == 6 ? values[i] / 10 : i == 13 ? SettingsCanonicalSchema.PLAY_MODES[values[i]] : values[i];
        }
        for (var k:Number = 0; k < 36; k++) keys.push(["label", SettingsCanonicalSchema.KEY_IDS[k], codes[k]]);
        settings.levelUpPolicy = "immediate";
        return {settings:settings, keys:keys};
    }
    private static function withContract(value:Object):Object {
        value.canonicalSchema=SettingsCanonicalSchema.CANONICAL_SCHEMA;
        value.receiptSchema=SettingsCanonicalSchema.RECEIPT_SCHEMA;
        value.digestSchema=SettingsCanonicalSchema.DIGEST_SCHEMA;
        value.keySchema=SettingsCanonicalSchema.KEY_SCHEMA;
        value.contractFingerprint=SettingsCanonicalSchema.CONTRACT_FINGERPRINT;
        return value;
    }

    private static function reply(p:Object, success:Boolean, grant:String):Object {
        return {task:"archive", grant:grant, slot:p.slot, saveId:p.saveId, baseRev:p.baseRev,
            commitId:p.commitId, kind:p.kind, operationId:p.operationId, attempt:p.attempt, success:success,
            status:success ? "confirmed" : "not_committed", rev:success ? p.baseRev + 1 : 0,
            digest:success ? "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" : "",
            error:success ? "" : "fixture_denied"};
    }

    private static function done(status:String, proof:Object, state:Object):Void {
        state.proof = proof; state.doneCount++; state.result = status;
    }

    private static function settle(status:String, state:Object):Boolean {
        state.settleCount++;
        if (state.hold === true) return false;
        if (state.tx != null) PlayerAssetTransaction.finishDurable(state.tx,status === "confirmed");
        return true;
    }

    public static function run(calls:Array, check:Function):Void {
        var sm:SaveManager = SaveManager.getInstance();
        var manager:Object = sm;
        var cls:Object = org.flashNight.neur.Server.SaveManager;
        var oldMeta:Object = cls._settingsBootstrap;
        var oldAdmission:Boolean = cls._settingsLegacyReadOnly;
        var oldContexts:Object = cls._settingsContextBootstraps;
        var oldNamespace:String = cls._settingsAuthorityNamespace;
        var oldGeneration:Number = cls._settingsContextGeneration;
        var oldAuthority:Object = manager._settingsAuthority;
        try { exercise(sm, calls, check); }
        catch (e) { check(false,"archive protocol fixture exception " + e); }
        finally {
            if (sm.hasProtectedCommit()) org.flashNight.arki.pause.PauseManager.setRewardCommitPending(false);
            manager._active = null; manager._pending = null; manager._store = null;
            manager._rewardCandidate = null; manager._lastProof = null; manager._transfer = null;
            manager._settingsAuthority = oldAuthority;
            cls._settingsBootstrap=oldMeta; cls._settingsLegacyReadOnly=oldAdmission;
            cls._settingsContextBootstraps=oldContexts; cls._settingsAuthorityNamespace=oldNamespace;
            cls._settingsContextGeneration=oldGeneration;
        }
    }

    private static function admitsStage():Boolean {
        var world=_root.gameworld, hero=_root.控制目标, challenge=_root.isChallengeMode, busy=_root._taskReloadBusy;
        try {
            var sample:Object={};
            _root.gameworld=sample; _root.控制目标="admissionHero";
            _root._taskReloadBusy=false; _root.isChallengeMode=function():Boolean {return false;};
            sample.admissionHero={_parent:sample,_name:"admissionHero"};
            return org.flashNight.arki.stageSelect.StageAdmissionFacts.ready();
        } finally {
            _root.gameworld=world; _root.控制目标=hero; _root.isChallengeMode=challenge; _root._taskReloadBusy=busy;
        }
    }

    private static function exercise(sm:SaveManager, calls:Array, check:Function):Void {
        var manager:Object = sm;
        var v:Object=sample();
        _root.存档系统={dirtyMark:false};
        sm.installSaveApiShims();
        _root.允许存档=true;
        _root.斗兽标定禁存档=false;
        _root._agentCalibrationNoSave=false;
        _root.基础身价值=1000;
        _root.默认键值设定=KeyManager.copyKeySettings(v.keys); _root.键值设定=v.keys;
        _root.按键设定表=[[0,0,0,0]];
        _root.刷新键值设定=function():Void {};
        _root.帧计时器={性能等级上限:1};
        _root.是否阴影=true; _root.是否视觉元素=true; _root.cameraZoomToggle=true;
        _root.basicZoomScale=1.2; _root.立绘类型=1; _root.levelUpPolicy="immediate";
        var weather:WeatherSystem=WeatherSystem.getInstance();
        weather.enableDayNightCycle=true; weather.pauseDayNightCycle=false; weather.useFilterRendering=true;
        _root.soundEffectManager={globalVolume:42,bgmVolume:55,jukeboxOverride:false,trueRandom:false,playMode:"albumLoop",
            getGlobalVolume:function():Number {return this.globalVolume;}, getBGMVolume:function():Number {return this.bgmVolume;},
            setGlobalVolume:function(n:Number):Void {this.globalVolume=n;}, setBGMVolume:function(n:Number):Void {this.bgmVolume=n;},
            getJukeboxOverride:function():Boolean {return this.jukeboxOverride;}, getTrueRandom:function():Boolean {return this.trueRandom;},
            getPlayMode:function():String {return this.playMode;},setJukeboxOverride:function(n:Boolean):Void {this.jukeboxOverride=n;},
            setTrueRandom:function(n:Boolean):Void {this.trueRandom=n;},setPlayMode:function(n:String):Void {this.playMode=n;},playSound:function():Void {}};
        var id:String = "11111111111111111111111111111111";
        var a:String = "22222222222222222222222222222222";
        var b:String = "33333333333333333333333333333333";
        var c:String = "44444444444444444444444444444444";
        var e:String = "55555555555555555555555555555555";
        var slot:String = String(_root.savePath);
        var metadata:Object = withContract({protocol:2,contextId:"ctx.fixture",saveOwnerId:"owner.fixture",
            authorityEpoch:"vm.fixture",originNamespaceDigest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            slot:slot,writeAdmission:"allowed"});
        check(SaveManager.installSettingsAuthorityBootstrap(metadata) && sm.settingsWriteAllowed(),"negotiated settings authority");
        check(sm.bindStore({slot:slot,saveId:id,rev:12,grant:a},slot)
            && !sm.canBeginCheckpoint(),"no writes until the admitted role is loaded");
        check(!sm.bindStore({slot:slot,saveId:id,rev:0,grant:"invalid"},slot)
            && sm.bindStore({slot:slot,saveId:id,rev:0,grant:a},slot), "creation needs a Host grant");
        check(!sm.hasSaveData() && sm.checkpoint("unknown") == "invalid"
            && sm.checkpoint("manual_save") == "unavailable" && calls.length == 0,"cannot overwrite empty before create");
        var state:Object = {doneCount:0,settleCount:0};
        sm.markDirty();
        _root._saveExt.hook = {hasOwnProperty:"保留",title:"乙\"甲\\丙\n"};
        var accepted:String = sm.checkpoint("character_creation.start_tutorial", {kind:"create", context:state, done:done});
        check(accepted == "pending" && calls.length == 1 && !sm.hasSaveData() && state.doneCount == 0,
            "creation waits for publication");
        if (calls.length != 1) {
            trace("[ArchiveFixture] create capture=" + manager._active.error);
            return;
        }
        var first:Object = calls[0];
        var codec:JSON = new JSON(false);
        var decoded:Object = codec.parse(first.payload.data);
        check(first.payload.op === "commit" && first.payload.grant === a && first.payload.baseRev === 0
                && decoded._store == undefined && decoded.ext.hook.hasOwnProperty === "保留",
              "single flat frozen business image and field named hasOwnProperty");
        var fast:FastJSON = new FastJSON();
        var envelope:String = ArchiveCommitWire.stringify(fast,{task:"archive",callId:27,payload:first.payload});
        var message:Object = codec.parse(envelope);
        check(message.callId == 27 && message.payload.data === first.payload.data,"XMLSocket envelope preserves exact text");
        first.cb(reply(first.payload,true,b));
        check(state.doneCount == 0 && sm.saveStatus().rev == 0,"no synchronous continuation on receipt");
        SaveManager.pump();
        check(state.doneCount == 1 && state.result == "confirmed" && sm.hasSaveData() && sm.saveStatus().rev == 1,
            "confirmed first publication makes current save visible");
        var proof:Object = state.proof;
        _root.mydata.ext.hook.title = "mutated public view";
        check(manager._lastProof.image.ext.hook.title !== _root.mydata.ext.hook.title,"private proof is not a live alias");

        sm.requestSave("ui.fade_out");
        sm.markDirty();
        check(sm.checkpoint("manual_save", {kind:"manual",context:state,done:done}) == "pending"
                && calls.length == 2 && calls[1].payload.grant === b,"second commit uses rotated grant");
        var second:Object = calls[1];
        var original:String = second.payload.data;
        _root.金钱++; sm.markDirty();
        sm.requestSave("ui.inventory_close",true);
        check(sm.checkpoint("manual_save") == "busy" && calls.length == 2, "one in-flight plus one ordinary batch");
        second.cb({success:false,error:"socket closed"});
        SaveManager.disconnected(); SaveManager.pump();
        check(sm.saveStatus().phase == "unknown" && state.doneCount == 1,"lost ack holds original operation");
        manager._active.checkedAt = getTimer()-2000;
        SaveManager.pump();
        var q:Object = calls[2];
        check(calls.length == 3 && q.payload.op == "query" && q.payload.data === original
            && q.payload.commitId === second.payload.commitId && q.payload.grant === b,"reconcile original bytes only");
        var contradiction:Object = reply(q.payload,false,c);
        contradiction.rev = q.payload.baseRev + 1;
        check(ArchiveCommitWire.outcome(q.payload,contradiction) == "unknown","a denial cannot advance the role");
        contradiction.rev = 0; contradiction.digest = reply(q.payload,true,c).digest;
        check(ArchiveCommitWire.outcome(q.payload,contradiction) == "unknown","a denial cannot carry a durable digest");
        contradiction.digest = ""; contradiction.error = "";
        check(ArchiveCommitWire.outcome(q.payload,contradiction) == "unknown","an unreasoned denial cannot trigger rollback");
        contradiction = reply(q.payload,true,c); contradiction.error = "conflict";
        check(ArchiveCommitWire.outcome(q.payload,contradiction) == "unknown","an error cannot be a confirmation");
        var wrong:Object = reply(q.payload,true,c); wrong.operationId += ".other";
        q.cb(wrong); SaveManager.pump();
        check(sm.saveStatus().phase == "unknown" && sm.saveStatus().rev == 1,"foreign reply never settles");
        manager._active.checkedAt = getTimer()-2000;
        SaveManager.pump();
        q = calls[3];
        q.cb(reply(q.payload,true,c));
        SaveManager.disconnected();
        SaveManager.pump();
        check(state.doneCount == 2 && !state.proof.replyLive && sm.saveStatus().phase == "reconnecting"
            && sm.hasPendingChanges() && sm.saveStatus().pendingRequest, "disconnect between receipt and frame keeps reopen and B");
        SaveManager.pump();
        var open:Object = calls[4];
        check(open.payload.op=="open" && open.payload.rev===2 && open.payload.grant===c, "open only on last verified role");
        open.cb({task:"archive",success:true,status:"ready",slot:slot,saveId:id,rev:2,grant:c});
        SaveManager.pump();
        check(sm.saveStatus().phase == "reconnecting" && sm.saveStatus().pendingRequest && calls.length == 5,
            "an open receipt must rotate the grant before it can unfreeze writes");
        manager._reopenAt = 0;
        SaveManager.pump();
        open = calls.pop();
        check(calls.length == 5 && open.payload.op == "open" && open.payload.grant === c,
            "a stale reopen response retries admission only");
        open.cb({task:"archive",success:true,status:"ready",slot:slot,saveId:id,rev:2,grant:e});
        SaveManager.pump(); SaveManager.pump();
        var next:Object = calls[5];
        check(calls.length == 6 && next.payload.op == "commit" && next.payload.grant == e
            && next.payload.data !== original && next.payload.baseRev === 2, "B independently captures its changes after reopen");
        next.cb(reply(next.payload,true,a)); SaveManager.pump();
        check(!sm.hasPendingChanges() && !sm.saveStatus().pendingRequest && sm.saveStatus().rev == 3,
            "only B can clean B");
        second.cb(reply(second.payload,false,b)); SaveManager.pump();
        check(sm.saveStatus().rev == 3 && state.doneCount == 2, "late duplicate cannot reverse prior proof");

        check(admitsStage(),"idle source can supply current stage facts");
        state.tx = PlayerAssetTransaction.begin({source:"save_fixture",operationId:"asset.1"});
        state.hold = true; sm.markDirty();
        accepted = sm.checkpoint("asset_tx.commit",{kind:"asset",operationId:"asset.1",attempt:2,
            context:state,transaction:state.tx,settle:settle,done:done});
        check(accepted == "pending" && PlayerAssetTransaction.current() == null && sm.hasProtectedCommit(),
            "durable transaction parked before hand-off");
        check(!admitsStage() && sm.assetWritesBlocked(),"asset checkpoint fences stage facts and competing asset writes");
        var held:Object = calls[6];
        held.cb(reply(held.payload,false,b)); SaveManager.pump();
        check(state.settleCount == 1 && state.doneCount == 2 && sm.hasProtectedCommit(),"failed restoration stays locked");
        state.hold = false; SaveManager.pump(); SaveManager.pump();
        check(state.result == "not_committed" && state.doneCount == 3 && state.settleCount == 2
            && PlayerAssetTransaction.current() == null && !sm.hasProtectedCommit() && sm.hasPendingChanges(),
            "certain rejection rolls back once, leaves dirty and consumes its grant");
        var oldOwner:Object = _root.存档系统;
        check(!SaveManager.markDirtyForOwner({dirtyMark:true}) && SaveManager.markDirtyForOwner(oldOwner),
            "wrong owner cannot accept change");
        state.tx = null;
        accepted = sm.checkpoint("manual_save",{kind:"manual",context:state,settle:settle,done:done});
        var observed:Object = calls[7];
        check(observed.payload.grant === b && observed.payload.baseRev === 3,"next explicit attempt uses rejection grant");
        _root.watch("mydata", function(prop,oldValue,newValue):Object {
            SaveManager.pump(); return newValue;
        });
        try {
            observed.cb(reply(observed.payload,true,c)); SaveManager.pump(); SaveManager.pump();
        } finally { _root.unwatch("mydata"); }
        check(state.doneCount == 4 && state.settleCount == 3 && sm.saveStatus().rev === 4,
            "mydata watcher cannot settle a domain twice");
        var covered:Object = state.proof;
        check(sm.coversCurrent(covered),"current full image matches its proof");
        check(!sm.coversCurrent(proof),"earlier proof cannot authorize exit");
        var originalDay:Object = manager._lastProof.image.ext.dayNight;
        if (originalDay != null && typeof originalDay.flowMinutes == "number") {
            var originalMinute:Number = originalDay.flowMinutes;
            originalDay.flowMinutes = (originalMinute + 1) % 1440;
            check(manager.compareImage(covered,false) == "clock" && !sm.coversCurrent(covered),
                "clock drift alone still needs a new durable image");
            _root.金钱++;
            check(manager.compareImage(covered,false) == "changed",
                "even an unmarked asset change cannot ride a clock refresh");
            _root.金钱--;
            originalDay.flowMinutes = originalMinute;
        } else check(false,"a flowing minute is present in the fixture");
        _root.金钱++; sm.markDirty();
        check(!sm.coversCurrent(covered),"change after receipt invalidates exit");
        _root._saveExt.shape = [];
        _root._saveExt.shape.named = 1;
        accepted = sm.checkpoint("manual_save",{kind:"manual", context:state, done:done});
        SaveManager.pump();
        check(accepted == "pending" && state.result == "not_committed" && calls.length == 8,
            "unrepresentable named array value cannot be silently discarded");
        delete _root._saveExt.shape;
        var marker:Object = {fired:false};
        _root._saveExt.tick = {};
        _root._saveExt.tick.addProperty("late",function(){
            if (!marker.fired) { marker.fired = true; SaveManager.getInstance().markDirty(); }
            return 2;
        },null);
        accepted = sm.checkpoint("manual_save",{kind:"manual",context:state,done:done});
        SaveManager.pump();
        check(marker.fired && state.result == "not_committed" && calls.length == 8 && sm.hasPendingChanges(),
            "reentrant change during sampling prevents publication");
        delete _root._saveExt.tick;
        var refusal:Object={rollbacks:0,completed:0};
        var restore:Function=function(published:Boolean):Boolean {
            refusal.rollbacks++;
            return !published && refusal.rollbacks > 1;
        };
        var rejected:Function=function(status:String,p:Object,ctx:Object):Void {
            if (status == "not_committed" && p.operationId == "stash.denied" && p.error == "not_sent"
                && ctx === refusal && !SaveManager.getInstance().hasRewardCommitPending()) ctx.completed++;
        };
        check(sm.beginRewardCommit("stash.denied",restore,refusal)
            && sm.commitRewardCandidate("stash.denied","unknown.save.reason",null,rejected,refusal)=="pending"
            && refusal.completed==0 && sm.hasRewardCommitPending(),"delayed rollback retains the original observer");
        check(!admitsStage() && sm.assetWritesBlocked(),"unresolved original reward fences stage facts and assets");
        SaveManager.pump();
        check(refusal.completed==1 && refusal.rollbacks==2 && !sm.hasRewardCommitPending()
            && calls.length==8,"local denial releases first and only then delivers one result");
        // 角色切换和回滚只使用原始切换票据，不重写母档。
        var op:String="entry.bookshelf.fixture";
        accepted=sm.checkpoint("bookshelf.switch",{kind:"transition",operationId:op,attempt:1,context:state,done:done});
        var registration:Object=calls[8];
        registration.cb(reply(registration.payload,true,a)); SaveManager.pump();
        var target:String="bookrun_00112233445566778899aabb";
        check(sm.reserveTransfer("play",target,state.proof) && !sm.canBeginCheckpoint(),
            "reservation excludes independent saves");
        check(!admitsStage() && sm.assetWritesBlocked(),"granted transfer fences competing gameplay");
        var changed:Function=function(status:String,data:Object,sink:Object):Void {sink.transferred=status; sink.snapshot=data;};
        check(sm.transfer(false,state,changed) && calls[9].payload.grant===a && calls[9].payload.op=="transfer",
            "transfer uses confirmed source grant");
        calls[9].cb({success:false,error:"timeout"}); SaveManager.pump();
        manager._transfer.retryAt=getTimer()-2000; SaveManager.pump();
        check(calls[10].payload.operationId===op && calls[10].payload.grant===a && state.transferred==undefined,
            "dropped transfer reuses the exact invitation");
        calls[10].cb({task:"archive",op:"transfer",operationId:op,status:"ready",success:true,slot:target,
            saveId:e,rev:0,grant:b});
        SaveManager.pump();
        check(state.transferred=="ready" && sm.transfer(true,state,changed)
            && calls[11].payload.op=="rollback" && calls[11].payload.grant===a,
            "unpublished child can restore its parent on the same ticket");
        calls[11].cb({task:"archive",op:"rollback",operationId:op,status:"ready",success:true,slot:slot,
            saveId:id,rev:registration.payload.baseRev+1,grant:c,data:registration.payload.data});
        SaveManager.pump();
        check(state.snapshot[0][0]===_root.角色名 && manager._transfer.admission.slot===slot,"rollback returns the original role");
        sm.endTransfer();
        var priorCount:Number=calls.length;
        accepted=sm.checkpoint("bookshelf.prepare",{kind:"asset",operationId:"prepare.exact",context:state,done:done});
        var preparation:Object=calls[priorCount];
        preparation.cb(reply(preparation.payload,true,c)); SaveManager.pump();
        check(sm.reserveTransfer("switch",target,state.proof) && !sm.transfer(false,state,changed)
            && !sm.canBeginCheckpoint(),"pre-fade proof only freezes ordinary publication");
        check(!admitsStage() && !sm.assetWritesBlocked(),"preparation permits old-world asset cleanup only before the last capture");
        PlayerAssetTransaction.markDirtyRequired(_root.存档系统);
        check(sm.hasPendingChanges(),"old-world cleanup can dirty the final source baseline");
        sm.endTransfer();
        accepted=sm.checkpoint("bookshelf.switch",{kind:"transition",operationId:"entry.late",context:state,done:done});
        var late:Object=calls[priorCount+1];
        _root.金钱++; sm.markDirty();
        late.cb(reply(late.payload,true,b)); SaveManager.pump();
        check(state.proof.covered===false && !sm.reserveTransfer("play",target,state.proof)
            && sm.hasPendingChanges(),"later source progress cannot be lost to an earlier commit");
        var deniedAt:Number=calls.length;
        accepted=sm.checkpoint("bookshelf.switch",{kind:"transition",operationId:"entry.denied",context:state,done:done});
        var denied:Object=calls[deniedAt];
        denied.cb(reply(denied.payload,true,a)); SaveManager.pump();
        check(sm.reserveTransfer("play",target,state.proof) && sm.transfer(false,state,changed),
            "second source capture reserves a fresh handoff");
        var rejectedSwitch:Object=calls[deniedAt+1];
        rejectedSwitch.cb({task:"archive",op:"transfer",operationId:"entry.denied",status:"not_committed",
            success:false,slot:slot,saveId:id,rev:denied.payload.baseRev+1,grant:c});
        SaveManager.pump();
        check(state.transferred==="not_committed" && !sm.hasProtectedCommit() && sm.canBeginCheckpoint()
            && manager._store.grant===c,"a proven refusal releases the source for a refund with a fresh grant");
        manager._exitHold="lease42";
        check(sm.hasProtectedCommit() && sm.assetWritesBlocked() && !sm.canBeginCheckpoint(),
            "the final exit proof holds mutations until release");
        manager._exitHold=null;
        exerciseExitClock(sm,calls,check,a,b,c);
    }

    // 对话暂停时系统帧仍走。用每分钟 20 帧跨过回执边界，不靠墙钟或改动已提交镜像。
    private static function exerciseExitClock(sm:SaveManager, calls:Array, check:Function,
            a:String, b:String, c:String):Void {
        var manager:Object = sm;
        var clock:WeatherSystem = WeatherSystem.getInstance();
        var timer:Object = _root.帧计时器;
        var old:Object = {server:_root.server, money:_root.金钱, storage:_root.仓库标志, save:_root.存盘标志,
            time:clock.currentTime, frame:clock.currentFrame, ticks:timer.当前帧数, hour:clock.hourFrames,
            paused:clock.pauseDayNightCycle, scene:clock.sceneClockHold};
        var proofs:Array = [];
        var socket:Object = {proofs:proofs, codec:new JSON(false)};
        socket.sendSocketMessage = function(raw:String):Boolean {
            var message:Object = this.codec.parse(raw);
            if (message.task == "safe_exit_response") this.proofs.push(message);
            return true;
        };
        var n:Number = calls.length;
        var op:String = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        try {
            _root.server = socket;
            clock.hourFrames = 1200; clock.currentTime = 2; clock.currentFrame = 0;
            clock.pauseDayNightCycle = false; clock.sceneClockHold = false; timer.当前帧数 = 0;
            sm.safeExit({phase:"save",operationId:op});
            var write:Object = calls[n];
            timer.当前帧数 += 20;
            check(sm.hasProtectedCommit() && clock.getCurrentTime() === 2 && !clock.pauseDayNightCycle
                && !clock.sceneClockHold, "exit capture holds time independently of scene and preference");
            write.cb(reply(write.payload,true,a));
            timer.当前帧数 += 20;
            SaveManager.pump();
            check(proofs.length == 1 && proofs[0].covered === true && proofs[0].phase == "save"
                && proofs[0].commitId === write.payload.commitId && clock.exportClockExt(null).flowMinutes === 120,
                "a delayed exit save covers its original minute without catch-up");
            timer.当前帧数 += 20;
            _root.金钱++;
            sm.safeExit({phase:"check",operationId:op,commitId:proofs[0].commitId});
            check(calls.length == n+1 && proofs.length == 2 && proofs[1].phase == "check"
                && proofs[1].covered === false && sm.canBeginCheckpoint() && clock.exportClockExt(null).flowMinutes === 121,
                "unmarked asset drift alongside a minute refuses exit without a successor");
            var nAuto:Number = calls.length;
            var pAuto:Number = proofs.length;
            var oldBridgeSnap:Function = org.flashNight.arki.map.MapDomainBridge.snapshot;
            var oldBridgeInv:Function = org.flashNight.arki.map.MapDomainBridge.invalidate;
            var pendingCb:Function = null;
            try {
                org.flashNight.arki.task.TaskUtil.resetAutoAcceptPending();
                org.flashNight.arki.map.MapDomainBridge.invalidate = function():Void {};
                org.flashNight.arki.map.MapDomainBridge.snapshot = function(cb:Function, ids:Array):Void { pendingCb = cb; };
                org.flashNight.arki.task.TaskUtil.requestAutoAcceptAfterFinish("999");
                check(org.flashNight.arki.task.TaskUtil.hasPendingAutoAccept() === true,
                    "in-flight task auto-accept marks pending state");
                sm.safeExit({phase:"save", operationId:"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"});
                check(calls.length === nAuto && proofs.length === pAuto + 1 && proofs[pAuto].covered === false,
                    "safeExit refuses save while TaskUtil auto-accept snapshot is in flight");
                if (pendingCb != null) pendingCb(false, "cancelled");
                check(org.flashNight.arki.task.TaskUtil.hasPendingAutoAccept() === false,
                    "settled auto-accept callback releases exitReady gate");

                // M06: 切角重置后，角色 A 迟到的回调绝不能提前扣减角色 B 的计数器
                pendingCb = null;
                org.flashNight.arki.task.TaskUtil.requestAutoAcceptAfterFinish("999");
                var staleCbA:Function = pendingCb;
                org.flashNight.arki.task.TaskUtil.resetAutoAcceptPending();
                pendingCb = null;
                org.flashNight.arki.task.TaskUtil.requestAutoAcceptAfterFinish("998");
                var liveCbB:Function = pendingCb;
                if (staleCbA != null) staleCbA(false, "stale_from_A");
                check(org.flashNight.arki.task.TaskUtil.hasPendingAutoAccept() === true,
                    "late auto-accept callback from prior character cannot decrement new character pending count");
                if (liveCbB != null) liveCbB(false, "cancelled");
                check(org.flashNight.arki.task.TaskUtil.hasPendingAutoAccept() === false,
                    "new character own callback releases pending auto-accept gate");
            } finally {
                org.flashNight.arki.map.MapDomainBridge.snapshot = oldBridgeSnap;
                org.flashNight.arki.map.MapDomainBridge.invalidate = oldBridgeInv;
                org.flashNight.arki.task.TaskUtil.resetAutoAcceptPending();
                proofs.splice(pAuto);
            }

            _root.金钱 = old.money;

            op = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
            sm.safeExit({phase:"save",operationId:op});
            write = calls[n+1];
            write.cb(reply(write.payload,true,b)); SaveManager.pump();
            check(proofs.length == 3 && proofs[2].covered === true && proofs[2].operationId === op
                && proofs[2].commitId === write.payload.commitId && write.payload.attempt === 1,
                "a new exit starts its own confirmed save");
            timer.当前帧数 += 20;
            sm.safeExit({phase:"check",operationId:op,commitId:proofs[2].commitId});
            var refresh:Object = calls[n+2];
            check(calls.length == n+3 && proofs.length == 3 && refresh.payload.attempt === 2
                && refresh.payload.operationId === op && refresh.payload.baseRev === proofs[2].rev
                && socket.codec.parse(refresh.payload.data).ext.dayNight.flowMinutes === 122,
                "only elapsed play between gestures gets one new full image");
            refresh.cb({success:false,error:"timeout"}); SaveManager.pump();
            timer.当前帧数 += 40;
            check(sm.saveStatus().phase == "unknown" && sm.hasProtectedCommit() && proofs.length == 3
                && clock.exportClockExt(null).flowMinutes === 122, "unknown exit keeps its clock and write fence");
            manager._active.checkedAt = getTimer()-2000;
            SaveManager.pump();
            var query:Object = calls[n+3];
            check(query.payload.op == "query" && query.payload.commitId === refresh.payload.commitId
                && query.payload.data === refresh.payload.data, "exit queries the same frozen successor");
            query.cb(reply(query.payload,true,c)); SaveManager.pump();
            timer.当前帧数 += 40;
            check(calls.length == n+4 && proofs.length == 4 && proofs[3].phase == "check"
                && proofs[3].covered === true && proofs[3].operationId === op
                && proofs[3].commitId === refresh.payload.commitId && proofs[3].rev === proofs[2].rev+1
                && sm.assetWritesBlocked() && clock.exportClockExt(null).flowMinutes === 122,
                "only the refreshed receipt covers exit and holds the clock through shutdown");
            SaveManager.disconnected(); SaveManager.pump();
            var reopen:Object = calls[n+4];
            check(reopen.payload.op == "open" && reopen.payload.rev === proofs[3].rev
                && !sm.hasProtectedCommit() && !sm.canBeginCheckpoint() && clock.exportClockExt(null).flowMinutes === 122,
                "disconnect releases final hold without catch-up or permission to write");
            reopen.cb({task:"archive",success:true,status:"ready",slot:reopen.payload.slot,
                saveId:reopen.payload.saveId,rev:reopen.payload.rev,grant:a});
            SaveManager.pump();
            timer.当前帧数 += 20;
            check(sm.canBeginCheckpoint() && WeatherSystem.minuteOfDay(clock.getCurrentTime()) === 123,
                "reopened play advances only new frames");

            clock.pauseDayNightCycle = true; clock.sceneClockHold = true;
            sm.safeExit({phase:"save",operationId:"cccccccccccccccccccccccccccccccc"});
            write = calls[n+5];
            timer.当前帧数 += 40;
            write.cb(reply(write.payload,false,b)); SaveManager.pump();
            check(proofs.length == 5 && proofs[4].phase == "save" && proofs[4].covered === false
                && sm.canBeginCheckpoint() && clock.pauseDayNightCycle && clock.sceneClockHold
                && WeatherSystem.minuteOfDay(clock.getCurrentTime()) === 123,
                "denial preserves both player freeze and scene hold");
            clock.pauseDayNightCycle = false; clock.sceneClockHold = false;
            timer.当前帧数 += 20;
            check(clock.exportClockExt(null).flowMinutes === 124, "denial leaves no extra clock hold");
            // Simulate a clock-only successor already in flight when the host gives up.
            op = "dddddddddddddddddddddddddddddddd";
            sm.safeExit({phase:"save",operationId:op});
            write = calls[n+6];
            write.cb(reply(write.payload,true,c)); SaveManager.pump();
            timer.当前帧数 += 20;
            sm.safeExit({phase:"check",operationId:op,commitId:proofs[5].commitId});
            refresh = calls[n+7];
            sm.safeExit({phase:"cancel",operationId:op});
            check(refresh.payload.attempt === 2 && sm.hasProtectedCommit() && PauseManager.isPaused()
                && clock.isClockFrozen(), "cancel leaves the clock successor protected");
            refresh.cb(reply(refresh.payload,true,a)); SaveManager.pump();
            check(proofs.length == 6 && manager._exitHold == null && sm.canBeginCheckpoint()
                && !PauseManager.isPaused() && !clock.isClockFrozen(),
                "late successor cannot reacquire final exit after cancel");
            exerciseExitPrompt(sm,calls,check,socket,a,b);
            exerciseBookExit(sm,calls,check,socket,a,b);
        } finally {
            manager.releaseExitHold();
            _root.server = old.server; _root.金钱 = old.money; _root.仓库标志 = old.storage; _root.存盘标志 = old.save;
            timer.当前帧数 = old.ticks; clock.currentTime = old.time; clock.currentFrame = old.frame;
            clock.hourFrames = old.hour; clock.pauseDayNightCycle = old.paused; clock.sceneClockHold = old.scene;
        }
    }

    // Host opt-in. Keep the real packing, callback, clock and pause authorities.
    private static function exerciseExitPrompt(sm:SaveManager, calls:Array, check:Function,
            socket:Object, a:String, b:String):Void {
        var manager:Object = sm;
        var weather:WeatherSystem = WeatherSystem.getInstance();
        var timer:Object = _root.帧计时器;
        var original:Object = {money:_root.金钱,pause:_root.暂停,ticks:timer.当前帧数,
            time:weather.currentTime,frame:weather.currentFrame};
        var other:String = null;
        var observer:Object = {resumed:false};
        var listener:String = PauseManager.subscribe(function(value:Boolean):Void {
            if (!value) this.resumed = true;
        },observer);
        var cases:Array = ["cancel","paused","other","timeout","drift","confirm","denied","early","disconnect","unknown","lostReply"];
        var realSend:Function = socket.sendSocketMessage;
        var op:String;
        try {
            for (var i:Number = 0; i < cases.length; i++) {
                var mode:String = cases[i];
                op = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" + String(i);
                if (i == 10) op = "ffffffffffffffffffffffffffffffab";
                var n:Number = calls.length;
                var index:Number = socket.proofs.length;
                PauseManager.set(mode == "paused","manual");
                if (mode == "other") other = PauseManager.lease(true,"fixture-other");
                observer.resumed = false;
                var time:Number = weather.getCurrentTime();
                sm.safeExit({phase:"save",operationId:op,pauseForExit:true});
                var write:Object = calls[n];
                check(write != null && write.payload.attempt === 1 && PauseManager.isPaused()
                    && weather.isClockFrozen() && sm.hasProtectedCommit(), "prompt capture guarded " + mode);
                if (mode == "early" || mode == "unknown") {
                    if (mode == "unknown") {
                        write.cb({success:false,error:"timeout"}); SaveManager.pump();
                        manager._exitPrompt.at = getTimer()-17000; SaveManager.pump();
                    } else sm.safeExit({phase:"cancel",operationId:op});
                    check(manager._exitPrompt == null && sm.hasProtectedCommit() && PauseManager.isPaused()
                        && weather.isClockFrozen(), "prompt release cannot unlock a write " + mode);
                    if (mode == "unknown") {
                        if (calls.length == n+1) {
                            manager._active.checkedAt = getTimer()-2000;
                            SaveManager.pump();
                        }
                        var query:Object = calls[n+1];
                        check(query.payload.op == "query" && query.payload.commitId === write.payload.commitId
                            && query.payload.data === write.payload.data, "prompt timeout only queries original commit");
                        write = query;
                    }
                }
                if (mode == "lostReply") socket.sendSocketMessage = function(raw:String):Boolean { return false; };
                write.cb(reply(write.payload,mode != "denied",write.payload.grant === a ? b : a));
                SaveManager.pump();
                socket.sendSocketMessage = realSend;
                var proof:Object = socket.proofs[index];
                if (mode == "early" || mode == "denied" || mode == "unknown" || mode == "lostReply") {
                    check(manager._exitPrompt == null && !PauseManager.isPaused() && !weather.isClockFrozen()
                        && sm.canBeginCheckpoint() && (proof == null || proof.covered === false),
                        "late or failed response cannot revive prompt " + mode);
                    continue;
                }
                timer.当前帧数 += 80;
                check(proof.covered === true && proof.pausedForExit === true && proof.operationId === op
                    && PauseManager.isPaused() && !observer.resumed && weather.getCurrentTime() === time
                    && !sm.hasProtectedCommit(), "waiting covers combat and clock without locking commit " + mode);
                sm.safeExit({phase:"cancel",operationId:"ffffffffffffffffffffffffffffffff"});
                check(PauseManager.isPaused() && weather.isClockFrozen(), "foreign cancel has no effect " + mode);
                if (mode == "timeout") {
                    manager._exitPrompt.at = getTimer()-31000;
                    SaveManager.pump();
                    sm.safeExit({phase:"check",operationId:op,commitId:proof.commitId,pauseForExit:true});
                    check(socket.proofs[index+1].covered === false, "expired proof cannot authorize exit");
                } else if (mode == "drift" || mode == "confirm") {
                    if (mode == "drift") _root.金钱++;
                    sm.safeExit({phase:"check",operationId:op,commitId:proof.commitId,pauseForExit:true});
                    var finalProof:Object = socket.proofs[index+1];
                    check(calls.length == n+1 && finalProof.covered === (mode == "confirm")
                        && (mode == "drift" || (sm.assetWritesBlocked() && PauseManager.isPaused() && !observer.resumed
                        && weather.isClockFrozen() && finalProof.commitId === proof.commitId)),
                        "no resume gap and no bypass of image comparison " + mode);
                    _root.金钱 = original.money;
                    if (mode == "confirm") manager.releaseExitHold();
                } else if (mode == "disconnect") {
                    SaveManager.disconnected();
                    check(!PauseManager.isPaused() && !weather.isClockFrozen(), "disconnect releases prompt immediately");
                    SaveManager.pump();
                    var reopen:Object = calls[n+1];
                    reopen.cb({task:"archive",success:true,status:"ready",slot:reopen.payload.slot,
                        saveId:reopen.payload.saveId,rev:reopen.payload.rev,grant:a});
                    SaveManager.pump();
                } else {
                    sm.safeExit({phase:"cancel",operationId:op});
                    sm.safeExit({phase:"cancel",operationId:op});
                    check(socket.proofs.length == index+1 && calls.length == n+1,"cancel is silent and idempotent " + mode);
                }
                check(manager._exitPrompt == null && !weather.isClockFrozen() && weather.getCurrentTime() === time
                    && PauseManager.isPaused() === (mode == "other" || mode == "paused")
                    && sm.canBeginCheckpoint(), "original pause and clocks restored " + mode);
                if (other != null) {
                    PauseManager.releaseLease(other); other = null;
                    check(!PauseManager.isPaused(),"only the other owner remained");
                }
            }
        } finally {
            socket.sendSocketMessage = realSend;
            if (manager._exitPrompt != null) manager.releaseExitPrompt(manager._exitPrompt.operationId);
            manager.releaseExitHold();
            if (other != null) PauseManager.releaseLease(other);
            PauseManager.unsubscribe(listener);
            PauseManager.set(original.pause,"fixture");
            _root.金钱 = original.money;
            timer.当前帧数 = original.ticks; weather.currentTime = original.time; weather.currentFrame = original.frame;
        }
    }

    // 真实暂停通知会在申请退出锁时再采样一次。只把采样起点往前移，不靠实际等待。
    private static function exerciseBookExit(sm:SaveManager, calls:Array, check:Function,
            socket:Object, a:String, b:String):Void {
        var manager:Object = sm;
        var clock:Object = org.flashNight.arki.scene.BookRunClock;
        var old:Object = {world:_root.gameworld, run:_root._saveExt.bookRun, pause:_root.暂停,
            session:clock._session, watch:clock._watch, ticks:_root.帧计时器.当前帧数};
        var monitor:Object = {resumed:false};
        var listener:String = PauseManager.subscribe(function(value:Boolean):Void {
            if (!value) this.resumed = true;
        },monitor);
        var cases:Array = ["play","both","boundary","asset","detached","rewind","identity","paused","prompt"];
        try {
            _root.gameworld = {__combatAdmitted:true};
            for (var i:Number=0; i<cases.length; i++) {
                var mode:String = cases[i];
                var op:String = "ddddddddddddddddddddddddddddddd" + i;
                var run:Object = {slot:String(_root.savePath),bookId:"cf6-sting",seed:42,routeId:"chapter",
                    startedAt:101,clockVersion:1,outcome:"active",playTimeMs:73000};
                _root._saveExt.bookRun = run;
                PauseManager.set(mode == "paused","manual");
                check(BookRunClock.resume(run), "book timer bound " + mode);
                var first:Number = socket.proofs.length;
                var n:Number = calls.length;
                var prompt:Boolean = mode == "prompt";
                monitor.resumed = false;
                sm.safeExit({phase:"save",operationId:op,pauseForExit:prompt});
                var save:Object = calls[n];
                save.cb(reply(save.payload,true,save.payload.grant === a ? b : a));
                SaveManager.pump();
                var proof:Object = socket.proofs[first];
                var before:Object = socket.codec.parse(save.payload.data).ext;
                check(proof.covered === true && proof.operationId === op && proof.phase == "save"
                    && before.bookRun.playTimeMs === run.playTimeMs && _root.暂停 === (mode == "paused" || prompt),
                    "book first receipt respects pause ownership " + mode);

                clock._session.last = getTimer()-1500;
                if (mode != "boundary") BookRunClock.tick();
                if (mode == "both" || prompt) _root.帧计时器.当前帧数 += 20;
                if (prompt) check(proof.pausedForExit === true && !monitor.resumed
                    && run.playTimeMs === before.bookRun.playTimeMs,
                    "prompt keeps the battle clock frozen across both gestures");
                if (mode == "asset") _root.金钱++;
                if (mode == "detached") clock._session = null;
                if (mode == "rewind") clock._session.elapsed = run.playTimeMs = 70000;
                if (mode == "identity") run.seed++;
                check(sm.coversCurrent(proof) === (mode == "paused" || mode == "boundary" || prompt),
                    "a running clock never grants stale coverage " + mode);
                sm.safeExit({phase:"check",operationId:op,commitId:proof.commitId,pauseForExit:prompt});
                var refresh:Object = calls[n+1];
                var advance:Boolean = mode == "play" || mode == "both" || mode == "boundary";
                var allowed:Boolean = advance || mode == "paused" || prompt;
                if (advance) {
                    var ext:Object = refresh == null ? null : socket.codec.parse(refresh.payload.data).ext;
                    check(refresh != null && refresh.payload.attempt === 2 && refresh.payload.operationId === op
                        && refresh.payload.baseRev === proof.rev && ext.bookRun.playTimeMs === run.playTimeMs
                        && ext.bookRun.playTimeMs >= before.bookRun.playTimeMs+1500
                        && ext.dayNight.flowMinutes === before.dayNight.flowMinutes+(mode == "both" ? 1 : 0),
                        "one successor includes the exact live clocks " + mode);
                }
                monitor.resumed = false;
                if (refresh != null) {
                    refresh.cb(reply(refresh.payload,true,refresh.payload.grant === a ? b : a));
                    SaveManager.pump();
                }
                var finalProof:Object = socket.proofs[first+1];
                check(calls.length === n+(advance ? 2 : 1) && socket.proofs.length === first+2
                    && finalProof.phase == "check" && finalProof.operationId === op && finalProof.covered === allowed
                    && (allowed ? !monitor.resumed && _root.暂停 === true && sm.assetWritesBlocked()
                        && finalProof.commitId === (advance ? refresh.payload.commitId : proof.commitId)
                        && finalProof.rev === proof.rev+(advance ? 1 : 0) && sm.coversCurrent(finalProof)
                        : sm.canBeginCheckpoint() && _root.暂停 === false),
                    "book exit keeps continuous pause or denies incompatible drift " + mode);
                if (mode == "asset") _root.金钱--;
                manager._exitAt = getTimer()-17000;
                SaveManager.pump();
                check(!sm.hasProtectedCommit() && sm.canBeginCheckpoint() && _root.暂停 === (mode == "paused"),
                    "book exit timeout restores original pause " + mode);
            }
        } finally {
            manager.releaseExitHold();
            PauseManager.unsubscribe(listener);
            if (clock._watch != old.watch) {
                clock._watch.removeMovieClip();
                clock._watch = old.watch;
            }
            clock._session = old.session;
            _root.gameworld = old.world;
            if (old.run == undefined) delete _root._saveExt.bookRun;
            else _root._saveExt.bookRun = old.run;
            _root.帧计时器.当前帧数 = old.ticks;
            PauseManager.set(old.pause,"fixture");
        }
    }
}
