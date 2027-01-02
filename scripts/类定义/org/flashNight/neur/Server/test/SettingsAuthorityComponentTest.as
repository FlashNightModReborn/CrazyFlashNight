import org.flashNight.neur.Server.SettingsCanonical;
import org.flashNight.neur.Server.SettingsCanonicalSchema;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.ui.GameSettingsPanelService;
import org.flashNight.arki.weather.WeatherSystem;
import org.flashNight.arki.key.KeyManager;

/** Actual authority, projection and request handlers with an isolated checkpoint. */
class org.flashNight.neur.Server.test.SettingsAuthorityComponentTest {
    private static var passed:Number;
    private static var failed:Number;
    private static function check(ok:Boolean, name:String):Void {
        if (ok) passed++; else { failed++; trace("SettingsAuthorityComponentTest FAIL: " + name); }
    }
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
    private static function testProtocolGate(manager:SaveManager):Void {
        check(!SaveManager.installSettingsAuthorityBootstrap(undefined) && !manager.settingsWriteAllowed(),
            "missing handshake rejects ordinary writers before any SOL access");
        var m:Object=manager;
        check(manager.checkpoint("settings.apply", {kind:"settings",operationId:"op.blocked",attempt:1,patch:"{}"}) == "unavailable",
            "settings cannot bypass admission");
        check(!manager.canBeginCheckpoint(),"ordinary save refuses incompatible protocol before packing");
        check(!manager.beginRewardCommit("op.blocked",null,null),"reward begin refuses incompatible protocol");
        var priorStore:Object = m._store;
        m._store = {slot:_root.savePath, rev:0};
        try {
            check(manager.prepareNewCharacter({characterName:"测试角色"}).error == "settings_recovery_required",
                "an admitted empty slot cannot bypass the creation protocol gate");
        } finally { m._store = priorStore; }
        var previous:Object = m._transfer;
        m._transfer = {admission:{slot:"other",saveId:"11111111111111111111111111111111",
            rev:1,grant:"22222222222222222222222222222222"}};
        try { check(!manager.replacePlayerContext("other",{},null),"slot replacement cannot bypass protocol gate"); }
        finally { m._transfer=previous; }
        check(!SaveManager.registerSettingsDestination({},"other"),"destination cannot confer missing admission");
        var metadata:Object=withContract({protocol:2,contextId:"ctx.gate",saveOwnerId:"owner.gate",authorityEpoch:"vm.gate",
            originNamespaceDigest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            slot:_root.savePath,writeAdmission:"allowed"});
        check(SaveManager.installSettingsAuthorityBootstrap(metadata) && manager.settingsWriteAllowed(),"matching capability admits current source");
        metadata.canonicalSchema=99;
        check(!SaveManager.installSettingsAuthorityBootstrap(metadata) && !manager.settingsWriteAllowed(),"future capability revokes old admission");
        metadata.canonicalSchema=SettingsCanonicalSchema.CANONICAL_SCHEMA;metadata.contractFingerprint="wrong";
        check(!SaveManager.installSettingsAuthorityBootstrap(metadata) && !manager.settingsWriteAllowed(),"same version field drift revokes old admission");
        metadata.contractFingerprint=SettingsCanonicalSchema.CONTRACT_FINGERPRINT;
        metadata.contextId="";
        check(!SaveManager.installSettingsAuthorityBootstrap(metadata) && !manager.settingsWriteAllowed(),"empty contextId cannot obtain admission");
        metadata.contextId="ctx.gate";metadata.saveOwnerId="";
        check(!SaveManager.installSettingsAuthorityBootstrap(metadata) && !manager.settingsWriteAllowed(),"empty saveOwnerId cannot obtain admission");
        metadata.saveOwnerId="owner.gate";metadata.authorityEpoch="";
        check(!SaveManager.installSettingsAuthorityBootstrap(metadata) && !manager.settingsWriteAllowed(),"empty authorityEpoch cannot obtain admission");
        metadata.authorityEpoch="vm.gate";metadata.originNamespaceDigest="not-a-digest";
        check(!SaveManager.installSettingsAuthorityBootstrap(metadata) && !manager.settingsWriteAllowed(),"malformed originNamespaceDigest cannot obtain admission");
        metadata.originNamespaceDigest="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        metadata.slot="";
        check(!SaveManager.installSettingsAuthorityBootstrap(metadata) && !manager.settingsWriteAllowed(),"empty slot cannot obtain admission");
    }
    public static function runAllTests():Void {
        passed=0; failed=0;
        var v:Object=sample();
        _root.savePath="cf7_agent_readonly";
        _root.角色名="owned fixture"; _root.等级=1; _root.允许存档=false;
        _root.存档系统={dirtyMark:false};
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
        var manager:SaveManager=SaveManager.getInstance();
        testProtocolGate(manager);
        // Upgrade preference admission is deliberately separate from growth settlement.
        var originalGrowth:Function = _root.主角是否升级;
        var growthCalls:Number = 0;
        _root.主角是否升级 = function():Void { growthCalls++; };
        manager.applySettings({levelUpPolicy:"transition"});
        check(_root.levelUpPolicy == "transition" && growthCalls == 0 && _root.等级 == 1,
            "preference apply does not settle growth or rebuild actor");
        manager.applySettings({});
        check(_root.levelUpPolicy == "immediate" && manager.hasPendingSettingsMigration(),
            "legacy missing preference defaults to immediate through existing migration latch");
        manager.applySettings({levelUpPolicy:"corrupt"});
        check(_root.levelUpPolicy == "immediate" && growthCalls == 0,"invalid saved preference cannot activate deferred growth");
        _root.主角是否升级 = originalGrowth;
        manager.clearPendingSettingsMigration();
        check(SaveManager.installSettingsAuthorityBootstrap(withContract({protocol:2,contextId:"ctx.fixture",saveOwnerId:"owner.fixture",
            authorityEpoch:"vm.fixture",originNamespaceDigest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            slot:_root.savePath,writeAdmission:"allowed"})),"trusted metadata installed before authority");
        var params:Object={v:2,contextId:"ctx.fixture",saveOwnerId:"owner.fixture",authorityEpoch:"vm.fixture.1"};
        var wire:Object;
        _root.server={sendSocketMessage:function(text:String):Void {wire=new LiteJSON().parse(text);}};
        GameSettingsPanelService.install();
        var framed:Object={v:2,contextId:params.contextId,saveOwnerId:params.saveOwnerId,authorityEpoch:params.authorityEpoch,
            task:"game_command",action:"settingsSnapshot",callId:17};
        _root.gameCommands.settingsSnapshot(framed);
        check(wire.v===2 && wire.callId===17 && wire.snapshot.keys.length==36,"real registered command preserves transport framing and full v2 body");
        var snap:Object=GameSettingsPanelService.execute("snapshot",params);
        check(snap.success && snap.snapshot.keys.length==36 && snap.state.revision==0,"real service initial committed snapshot");
        check(snap.outcome.applyState=="none" && snap.outcome.applied===null && !snap.state.durable,"no default confirmation");
        var preview:Object={v:2,contextId:params.contextId,saveOwnerId:params.saveOwnerId,authorityEpoch:params.authorityEpoch,
            stateToken:snap.state.stateToken,globalVolume:90,bgmVolume:80,sample:"none"};
        var p:Object=GameSettingsPanelService.execute("preview",preview);
        check(p.success && _root.soundEffectManager.globalVolume==90,"real preview setters run");
        check(manager.packSettings().setGlobalVolume==42 && p.snapshot.settings.setGlobalVolume==42,"save and snapshot mask preview");
        var cancel:Object=GameSettingsPanelService.execute("cancel",params);
        check(cancel.success && _root.soundEffectManager.globalVolume==42 && _root.soundEffectManager.bgmVolume==55,"own preview restored");
        var audio:Object = _root.soundEffectManager;
        var bgmSetter:Function = audio.setBGMVolume;
        audio.setBGMVolume = function(volume:Number):Void {
            if (volume == 80) throw new Error("injected preview failure");
            this.bgmVolume = volume;
        };
        var failedPreview:Object = GameSettingsPanelService.execute("preview",preview);
        check(!failedPreview.success && !manager.getSettingsAuthority().hasPreview()
            && audio.globalVolume==42 && audio.bgmVolume==55, "partial preview immediately restores both channels");
        audio.setBGMVolume = bgmSetter;
        GameSettingsPanelService.execute("preview",preview);
        audio.setBGMVolume = function(volume:Number):Void { throw new Error("injected restore failure"); };
        cancel = GameSettingsPanelService.execute("cancel",params);
        check(!cancel.success && manager.getSettingsAuthority().hasPreview(),"failed restore retains lease");
        audio.setBGMVolume = bgmSetter;
        check(GameSettingsPanelService.execute("panel_closed",{v:1}).previewRestored && audio.globalVolume==42
            && audio.bgmVolume==55,"panel close retries the original lease");
        check(!GameSettingsPanelService.execute("panel_closed",{v:1}).previewRestored,"restore runs once");
        preview.globalVolume=101;
        check(!GameSettingsPanelService.execute("preview",preview).success && audio.globalVolume==42,
            "invalid preview leaves runtime audio alone");
        var gate:Object={v:2,contextId:params.contextId,saveOwnerId:params.saveOwnerId,authorityEpoch:params.authorityEpoch,
            sourceAuthorityEpoch:params.authorityEpoch,operationToken:"op.retired",saveAttemptId:"save.retired",
            originMutationRequestDigest:"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",admission:"hold"};
        check(GameSettingsPanelService.execute("authority_gate",gate).success && !manager.settingsWriteAllowed(),"trusted Host hold closes every source writer");
        var retired:Object=GameSettingsPanelService.execute("reconcile",{v:2,contextId:params.contextId,saveOwnerId:params.saveOwnerId,
            authorityEpoch:params.authorityEpoch,sourceAuthorityEpoch:params.authorityEpoch,operationToken:gate.operationToken,
            saveAttemptId:gate.saveAttemptId,originMutationRequestDigest:gate.originMutationRequestDigest});
        check(retired.outcome.applyState=="not_applied" && retired.holdActive,"exact query certifies retired operation without releasing Host metadata gate");
        gate.admission="release";
        var control:Object = GameSettingsPanelService.execute("authority_gate",gate);
        check(control.success && manager.settingsWriteAllowed() && !control.holdActive
            && control.outcome.saveAttemptId === gate.saveAttemptId,"exact release carries the retired attempt");
        check(GameSettingsPanelService.execute("authority_gate",gate).success,"release retry is idempotent");
        gate.saveAttemptId = "save.unrelated";
        check(!GameSettingsPanelService.execute("authority_gate",gate).success,"foreign release denied");
        // Character switches receive a new trusted owner/VM namespace. Host's
        // first request is .1 even when a previous character already had a view.
        var firstOwner:Object=_root.存档系统;
        var firstSlot:String=_root.savePath;
        var firstAuthority:Object=manager.getSettingsAuthority();
        var saveClass:Object=SaveManager;
        var firstNamespace:String=saveClass._settingsAuthorityNamespace;
        var managerState:Object=manager;
        _root.savePath="bookrun_fixture"; _root.存档系统={dirtyMark:false};
        managerState._settingsAuthority=null;
        SaveManager.installSettingsAuthorityBootstrap(withContract({protocol:2,contextId:"ctx.book",saveOwnerId:"owner.book",
            authorityEpoch:"vm.book",originNamespaceDigest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            slot:_root.savePath,writeAdmission:"allowed"}));
        var bookParams:Object={v:2,contextId:"ctx.book",saveOwnerId:"owner.book",authorityEpoch:"vm.book.1"};
        check(GameSettingsPanelService.execute("snapshot",bookParams).success,
            "fresh character namespace accepts Host's first generation");
        check(!firstAuthority.matches(bookParams),"old character authority cannot claim the temporary actor");
        managerState._settingsAuthority=null;
        check(manager.getSettingsAuthority().epoch()=="vm.book.2"
            && !GameSettingsPanelService.execute("snapshot",bookParams).success,
            "same owner namespace still rejects a retired generation");
        _root.savePath=firstSlot; _root.存档系统={dirtyMark:false}; managerState._settingsAuthority=null;
        SaveManager.installSettingsAuthorityBootstrap(withContract({protocol:2,contextId:"ctx.return",saveOwnerId:"owner.return",
            authorityEpoch:"vm.return",originNamespaceDigest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            slot:_root.savePath,writeAdmission:"allowed"}));
        check(GameSettingsPanelService.execute("snapshot",{v:2,contextId:"ctx.return",saveOwnerId:"owner.return",
            authorityEpoch:"vm.return.1"}).success,"returning original character gets the new owner's first generation");
        _root.存档系统=firstOwner; managerState._settingsAuthority=firstAuthority;
        saveClass._settingsAuthorityNamespace=firstNamespace;
        SaveManager.installSettingsAuthorityBootstrap(withContract({protocol:2,contextId:"ctx.fixture",saveOwnerId:"owner.fixture",
            authorityEpoch:"vm.fixture",originNamespaceDigest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            slot:firstSlot,writeAdmission:"allowed"}));
        var keys:Array=[];
        for(var i:Number=0;i<v.keys.length;i++)keys.push({id:v.keys[i][1],keyCode:v.keys[i][2]});
        v.settings.setGlobalVolume=43;
        var apply:Object={v:2,contextId:params.contextId,saveOwnerId:params.saveOwnerId,authorityEpoch:params.authorityEpoch,
            operationToken:"op.fixture",saveAttemptId:"save.fixture",originMutationRequestDigest:"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            settingsDigest:"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",expectedRevision:0,baseStateToken:snap.state.stateToken,
            expectedCanonical:SettingsCanonical.encode(v.settings,keys,false),keySchemaVersion:2,settings:v.settings,keys:keys};
        var rejected:Object=GameSettingsPanelService.execute("apply",apply);
        check(!rejected.success && rejected.outcome.applied===false && rejected.outcome.attemptState=="not_sent","before effect refusal explicit");
        _root.允许存档=true;
        var fixture:Object = org.flashNight.neur.Server.test.CheckpointFixture.begin();
        managerState.canBeginSettingsWrite = function():Boolean {return this.canBeginCheckpoint();};
        try {
        apply.operationToken="op.applied";apply.saveAttemptId="save.applied";apply.callId=44;
        var initialWire:Object=wire;
        GameSettingsPanelService.handle("apply",apply);
        check(wire===initialWire && fixture.pending.operationId=="op.applied"
            && fixture.pending.patch=='{"saveAttemptId":"save.applied"}', "accepted request does not report before archive settlement");
        check(audio.globalVolume==43 && manager.getSettingsAuthority().requiresSave(),"applied settings do not imply durability");
        org.flashNight.neur.Server.test.CheckpointFixture.complete(fixture,"not_committed",true);
        check(wire.callId==44 && wire.state.needsSaveRetry && !wire.outcome.durable && wire.outcome.applied,
            "failed archive leaves applied runtime state and retry");
        var retry:Object={v:2,contextId:params.contextId,saveOwnerId:params.saveOwnerId,authorityEpoch:params.authorityEpoch,
            sourceAuthorityEpoch:params.authorityEpoch,operationToken:apply.operationToken,
            saveAttemptId:"save.retry",originMutationRequestDigest:apply.originMutationRequestDigest,
            settingsDigest:apply.settingsDigest,stateToken:wire.state.stateToken,expectedRevision:wire.state.revision,callId:45};
        GameSettingsPanelService.handle("save",retry);
        var auth:Object=manager.getSettingsAuthority();
        var projection:Object=auth.projection();
        var receipt:Object=auth.freezeReceipt(projection);
        check(fixture.count==2 && receipt.saveAttemptId=="save.retry" && receipt.operationToken=="op.applied",
            "retry changes the attempt without replaying the operation");
        auth.confirmPacked(projection,receipt);
        org.flashNight.neur.Server.test.CheckpointFixture.complete(fixture,"confirmed",true);
        check(wire.callId==45 && wire.outcome.durable && wire.outcome.confirmation=="archive_confirmed"
            && wire.success && !wire.state.needsSaveRetry, "save response carries this attempt's complete proof");
        // End-to-end integration: Settings apply -> SettingsAuthority -> growthPolicy projection -> PlayerGrowthRules -> combat deferral & transition commit.
        var growthKeys:Array=["当前为战斗地图","gameworld","_saveExt","isChallengeMode","等级","经验值","技能点数","基础身价值","身价","上次升级需要经验值","升级需要经验值"];
        var savedGrowth:Object={};
        var presentGrowth:Object={};
        for(var gk:Number=0;gk<growthKeys.length;gk++) {
            savedGrowth[growthKeys[gk]]=_root[growthKeys[gk]];
            presentGrowth[growthKeys[gk]]=_root.hasOwnProperty(growthKeys[gk]);
        }
        try {
            _root.当前为战斗地图=true; _root.gameworld=undefined; _root._saveExt={};
            _root.isChallengeMode=function():Boolean {return false;};
            _root.等级=40; _root.经验值=0; _root.技能点数=3; _root.基础身价值=10; _root.身价=400;
            var immediateSnap:Object=GameSettingsPanelService.execute("snapshot",params);
            check(immediateSnap.success && immediateSnap.snapshot.growthPolicy.effective==="immediate"
                && immediateSnap.snapshot.growthPolicy.reason==="immediate"
                && !org.flashNight.arki.unit.PlayerGrowthRules.isDeferred(),
                "immediate policy projects effective=immediate and reason=immediate");
            v.settings.levelUpPolicy="transition";
            apply.operationToken="op.growth"; apply.saveAttemptId="save.growth"; apply.callId=46;
            apply.expectedRevision=auth.revision(); apply.baseStateToken=auth.stateToken();
            apply.expectedCanonical=SettingsCanonical.encode(v.settings,keys,false);
            GameSettingsPanelService.handle("apply",apply);
            var growthProjection:Object=auth.projection();
            var growthReceipt:Object=auth.freezeReceipt(growthProjection);
            auth.confirmPacked(growthProjection,growthReceipt);
            org.flashNight.neur.Server.test.CheckpointFixture.complete(fixture,"confirmed",true);
            check(wire.callId==46 && wire.success && wire.snapshot.settings.levelUpPolicy==="transition"
                && wire.snapshot.growthPolicy.effective==="transition"
                && wire.snapshot.growthPolicy.reason==="battle"
                && org.flashNight.arki.unit.PlayerGrowthRules.isDeferred()===true,
                "applying transition in battle flips PlayerGrowthRules live and projects effective=transition, reason=battle");
            _root.当前为战斗地图=false;
            var baseSnap:Object=GameSettingsPanelService.execute("snapshot",params);
            check(baseSnap.success && baseSnap.snapshot.growthPolicy.effective==="immediate"
                && baseSnap.snapshot.growthPolicy.reason==="non_battle"
                && !org.flashNight.arki.unit.PlayerGrowthRules.isDeferred(),
                "transition preference in non-battle Base projects effective=immediate, reason=non_battle");
            _root.当前为战斗地图=true;
            _root.isChallengeMode=function():Boolean {return true;};
            _root._saveExt={bookRun:{bookId:"cf6-sting",routeId:"type61",slot:_root.savePath,outcome:"active"}};
            var modeSnap:Object=GameSettingsPanelService.execute("snapshot",params);
            check(modeSnap.success && modeSnap.snapshot.growthPolicy.effective==="transition"
                && modeSnap.snapshot.growthPolicy.reason==="battle"
                && org.flashNight.arki.unit.PlayerGrowthRules.isDeferred()===true,
                "challenge mode and bookRun honor transition in battle after removing specialMode");
            _root.isChallengeMode=function():Boolean {return false;}; _root._saveExt={};
            _root.经验值=40000000;
            _root.主角是否升级(40,40000000);
            check(_root.等级==40 && _root.技能点数==3 && org.flashNight.arki.unit.PlayerGrowthRules.experienceLevel()==42,
                "applied transition policy defers real combat level and SP release");
            var settledPlan:Object=_root.提交经验成长(true);
            check(settledPlan!=null && settledPlan.changed && _root.等级==42 && _root.技能点数==143 && _root.身价==420,
                "scene-transition fact commit settles deferred level and SP once");
            var repeatPlan:Object=_root.提交经验成长(true);
            check(repeatPlan!=null && !repeatPlan.changed && _root.技能点数==143,
                "repeated scene-transition commit is idempotent");
        } finally {
            for(gk=0;gk<growthKeys.length;gk++) {
                if(presentGrowth[growthKeys[gk]]) _root[growthKeys[gk]]=savedGrowth[growthKeys[gk]];
                else delete _root[growthKeys[gk]];
            }
        }
        var changed:Object=manager.ReadRuntimeSettingsRaw();
        var volumeBefore:Number=changed.setGlobalVolume;
        changed.setGlobalVolume=volumeBefore==75?70:75;
        check(auth.capture(changed,_root.键值设定) && !auth.state(false).durable
            && !auth.state(false).needsSaveRetry && auth.freezeReceipt(auth.projection()) == null,
            "later mode change cannot retry or package the previous settings operation");
        changed.setGlobalVolume=volumeBefore;
        auth.capture(changed,_root.键值设定);
        apply.expectedRevision=auth.revision();apply.baseStateToken=auth.stateToken();
        delete apply.callId;
        apply.operationToken="op.partial";apply.saveAttemptId="save.partial";
        var refreshCalls:Number=0;
        _root.刷新键值设定=function():Void {refreshCalls++;throw new Error("owned partial apply injection");};
        var uncertain:Object=GameSettingsPanelService.execute("apply",apply);
        check(!uncertain.success && uncertain.requiresReconcile && uncertain.outcome.applied===null,"partial setter result never replayable");
        check(uncertain.writeAdmission=="blocked_by_operation" && !manager.settingsWriteAllowed(),"all writers blocked by authority unknown");
        var observed:Object=GameSettingsPanelService.execute("snapshot",params);
        check(observed.requiresReconcile && refreshCalls==1,"ordinary snapshot never clears unknown or runs setters");
        var query:Object={v:2,contextId:params.contextId,saveOwnerId:params.saveOwnerId,authorityEpoch:params.authorityEpoch,
            operationToken:apply.operationToken,saveAttemptId:apply.saveAttemptId,sourceAuthorityEpoch:params.authorityEpoch,
            originMutationRequestDigest:apply.originMutationRequestDigest};
        var reconciled:Object=GameSettingsPanelService.execute("reconcile",query);
        check(reconciled.success && reconciled.requiresReconcile && refreshCalls==1,"exact readonly reconcile retains partial unknown");
        _root.soundEffectManager.getGlobalVolume=function():Number {throw new Error("read only observation failure");return 0;};
        reconciled=GameSettingsPanelService.execute("reconcile",query);
        check(reconciled.state===null && reconciled.snapshot===null && reconciled.outcome.applyState=="unknown","observation failure retains structured history");
        } finally {
            delete managerState.canBeginSettingsWrite;
            org.flashNight.neur.Server.test.CheckpointFixture.end(fixture);
        }
        trace("SettingsAuthorityComponentTest Tests Passed: "+passed);
        trace("SettingsAuthorityComponentTest Tests Failed: "+failed);
    }
}
