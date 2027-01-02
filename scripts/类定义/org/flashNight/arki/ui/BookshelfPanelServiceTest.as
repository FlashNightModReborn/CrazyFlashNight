import org.flashNight.arki.ui.BookshelfPanelService;
import org.flashNight.arki.scene.StageReturnFlow;
import org.flashNight.gesh.object.PersistedSnapshot;
/** Real MovieClip identity and orchestration; storage is a controlled fixture, not SOL evidence. */
class org.flashNight.arki.ui.BookshelfPanelServiceTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var fake:Object;
    private static function check(value:Boolean, message:String):Void {
        if (value) passed++; else { failed++; trace("[FAIL] Bookshelf: " + message); }
    }
    private static function releaseFixtureCamera():Void {
        var w:MovieClip=_root.gameworld;
        org.flashNight.arki.camera.HorizontalScroller.releaseScene(w,w.__stageReturnWorldIdentity,
            org.flashNight.arki.camera.HorizontalScroller.sceneScope(w,w.__stageReturnWorldIdentity));
    }
    private static function setup():Void {
        releaseFixtureCamera();
        BookshelfPanelService._resetForTests();
        if (_root.gameworld != undefined) _root.gameworld.removeMovieClip();
        _root.gameworld = _root.createEmptyMovieClip("bookFixtureWorld", 9230);
        _root.savePath = "book_fixture_a"; _root.角色名 = "A"; _root.允许存档 = true;
        _root._saveExt = {}; _root.tasks_finished = {}; _root.tasks_finished[21] = 1;
        _root.场景转换中 = false; _root.技能点数 = 100;
        _root.__bookWire = ""; _root.__bookFades = 0; _root.__bookEntry = null;
        _root.__bookEffects = [];
        _root.server = {sendSocketMessage:function(message) { _root.__bookWire = message; return true; }};
        _root.金钱 = 10000;
        _root.淡出动画 = {_currentframe:5,plays:0,stops:0,
            stop:function() { this.stops++; },play:function() { this.plays++; },
            淡出跳转帧:function(frame) {
                _root.__bookFrame = frame; _root.__bookFades++;
                if (this.reject) return false;
                if (this.real) org.flashNight.arki.ui.SceneTransitionService.begin(this);
                else this.__transitionProjectionIdentity = {};
                return true;
            }};
        // The Host reads the target at transfer time. The panel's earlier
        // preview is never the image that replaces the live character.
        fake = {pending:null,hostImage:{ext:{marker:"B"}},replacements:0,settingsAllowed:true,transfers:0,rollbacks:0,
            stoppedAt:0,loads:0,commits:0,covered:true,baseline:true,plays:0};
        fake.settingsWriteAllowed = function():Boolean { return this.settingsAllowed; };
        fake.markDirty = function():Void { _root.存档系统.dirtyMark = true; };
        fake.settingsProtocolV2 = function():Boolean { return false; };
        fake.getSettingsAuthority = function():Object { return null; };
        fake.canBeginCheckpoint = function():Boolean { return this.settingsAllowed && this.pending == null && !this.reserved; };
        fake.hasProtectedCommit = function():Boolean { return this.reserved===true || this.pending != null; };
        fake.hasRewardCommitPending = function():Boolean { return this.pending.kind=="reward"; };
        fake.assetWritesBlocked = function():Boolean { return this.pending != null; };
        fake.checkpoint = function(reason, o):String {
            if (!this.canBeginCheckpoint() || this.refuse === o.kind) return "busy";
            this.commits++;
            this.pending=o;
            return "pending";
        };
        fake.reserveTransfer = function(kind,target,proof):Boolean {
            if (proof.covered !== true || this.reserved || proof.slot !== _root.savePath) return false;
            this.reserved = true;
            return true;
        };
        fake.endTransfer = function():Void { this.reserved=false; };
        fake.coversCurrent = function(proof):Boolean { return this.baseline; };
        fake.transfer = function(back,r,done):Boolean {
            if (this.pending!=null || !this.reserved && !back) return false;
            if (back) this.rollbacks++;
            else {
                this.transfers++;
                this.origin = {ext:PersistedSnapshot.cloneData(_root._saveExt),gold:_root.金钱};
            }
            this.pending={context:r,done:done,kind:back?"rollback":"handoff",
                image:back?this.origin:PersistedSnapshot.cloneData(this.hostImage)};
            return true;
        };
        fake.replacePlayerContext = function(slot, snapshot, run) {
            this.replacements++;
            if (this.throwAdoption) throw new Error("synthetic adoption failure");
            if (this.rejectRun && run != null) return false;
            this.reserved=false;
            _root.savePath = slot;
            _root._saveExt = run == null ? PersistedSnapshot.cloneData(snapshot.ext) : {bookRun:PersistedSnapshot.cloneData(run)};
            if (snapshot.gold != null) _root.金钱=snapshot.gold;
            return true;
        };
    }
    /** Each step delivers exactly one earlier decision. UI queries never release a save. */
    private static function step(status:String):Void {
        var o:Object=fake.pending;
        if (o == null) throw new Error("book_fixture_no_request");
        fake.pending=null;
        if (o.kind=="handoff" || o.kind=="rollback") {
            // The real manager releases the ticket before notifying the source on a proven refusal.
            if (status=="not_committed" && o.kind=="handoff") fake.reserved=false;
            o.done(status==null?"ready":status,o.image,o.context);
            return;
        }
        if (status==null) status="confirmed";
        if (status!="confirmed" && o.undo!=null) {
            _root._saveExt=o.undo.ext;
            _root.金钱=o.undo.gold;
            _root.技能点数=o.undo.sp;
        }
        o.done(status,{slot:String(_root.savePath),rev:fake.commits,operationId:o.operationId,
            covered:fake.covered,attempt:1},o.context);
    }
    private static function prepared(token:String):Object {
        step();
        return BookshelfPanelService.execute("query",{v:1,token:token});
    }
    private static function cross():Void {
        if (_root.gameworld != undefined) _root.gameworld.removeMovieClip();
        delete _root.gameworld;
        _root.淡出动画._currentframe=13;
        BookshelfPanelService.loadBoundary(_root.__bookFrame,function(frame,ready:Boolean):Void {
            var f:Object=org.flashNight.arki.ui.BookshelfPanelServiceTest.fixtureSave();
            f.loads++; f.loadedFrame=frame; f.ready=ready;
        });
    }
    private static function drain():Boolean {
        for (var i:Number=0;fake.pending!=null && i<7;i++) step();
        return fake.pending==null && fake.ready===true;
    }
    private static function boundary():Boolean {
        cross();
        return drain();
    }
    private static function testDeferredHandoff():Void {
        setup();
        var t:String=open();
        var p:Object={v:1,token:t,kind:"switch",target:"book_fixture_b",snapshot:{ext:{marker:"B"}}};
        var r:Object=BookshelfPanelService.execute("commit",p);
        check(r.phase=="save_pending" && fake.pending.kind=="asset","prepare is a real outstanding operation");
        check(BookshelfPanelService.execute("query",{v:1,token:t,reconcileKind:"switch",reconcileTarget:"foreign"}).error=="busy"
            && fake.commits==1 && fake.pending.kind=="asset","protected queries cannot change an accepted intent");
        check(BookshelfPanelService.execute("query",{v:1,token:t}).phase=="save_pending" && !_root.__bookFades,
            "observer cannot infer a successful prepare");
        step("not_committed");
        check(BookshelfPanelService.execute("query",{v:1,token:t}).phase=="expired" && !_root.__bookFades,
            "rejected prepare keeps original world");
        setup(); t=open(); p.token=t;
        BookshelfPanelService.execute("commit",p);
        _root.淡出动画.reject=true;
        check(prepared(t).error=="transition_rejected" && !fake.reserved && fake.transfers==0,
            "rejected fade releases preparation without enrolling");
        setup(); t=open(); p.token=t;
        BookshelfPanelService.execute("commit",p); step();
        org.flashNight.neur.Event.EventBus.getInstance().publish("SceneTransitionCancelled",{});
        check(fake.reserved && fake.transfers==0,"unrelated cancellation cannot release this ticket");
        var observed:Object=BookshelfPanelService.execute("query",{v:1,token:t,reconcileKind:"switch",reconcileTarget:p.target});
        check(observed.phase=="switching" && observed.kind=="switch" && observed.token===t
            && fake.reserved && fake.transfers==0 && _root.__bookFades==1,"a reserved transfer stays observable without side effects");
        org.flashNight.neur.Event.EventBus.getInstance().publish("SceneTransitionCancelled",_root.淡出动画.__transitionProjectionIdentity);
        check(!fake.reserved && BookshelfPanelService.execute("query",{v:1,token:t}).phase=="expired",
            "matching cancelled fade closes the attempt");
        setup(); t=open(); p.token=t;
        BookshelfPanelService.execute("commit",p); step();
        _root.淡出动画.__transitionProjectionIdentity={};
        cross();
        check(fake.ready===false && fake.transfers==0 && !fake.reserved,"stale curtain cannot consume transfer");
        setup(); t=open(); p.token=t;
        BookshelfPanelService.execute("commit",p); step(); cross();
        check(fake.loads==0 && fake.pending.kind=="transition" && _root.淡出动画.stops==1 && !fake.reserved,
            "world disposal parks the curtain for the final source save");
        cross();
        check(fake.commits==2 && fake.loads==0 && _root.淡出动画.stops==1,"repeated boundary cannot replace continuation");
        step();
        check(fake.transfers==1 && fake.replacements==0 && fake.loads==0,"in-flight grant cannot adopt a destination");
        BookshelfPanelService.execute("query",{v:1,token:t}); BookshelfPanelService.execute("commit",p);
        check(fake.transfers==1 && fake.loads==0,"lost response neither resends nor advances transfer");
        step();
        check(fake.loads==1 && fake.ready && fake.replacements==1 && _root.淡出动画.plays==1,
            "matching grant releases the same curtain once");
        setup(); t=open(); p.token=t;
        BookshelfPanelService.execute("commit",p); step(); cross(); fake.covered=false; step();
        check(fake.transfers==0 && fake.loads==1 && _root.savePath=="book_fixture_a",
            "uncovered source proof never authorizes destination");
        setup(); t=open(); p.token=t;
        BookshelfPanelService.execute("commit",p); step(); cross(); step();
        _root.淡出动画.__transitionProjectionIdentity={}; step();
        check(fake.loads==0 && !_root.淡出动画.plays,"a late grant cannot resume another curtain");
        setup(); t=open(); p.token=t;
        var previousError:Object=_root._saveRestoreError;
        try {
            fake.throwAdoption=true;
            BookshelfPanelService.execute("commit",p); step(); cross(); step(); step();
            check(fake.pending.kind=="rollback" && fake.loads==0,"failed adoption waits for rollback before leaving the curtain");
            step();
            check(fake.replacements==2 && fake.loads==1 && fake.ready===false && !_root.淡出动画.plays
                && !BookshelfPanelService.boundaryPending() && !_root.允许存档 && _root._saveRestoreError===true,
                "failed origin restoration exits the wait without continuing or granting writes");
        } finally { _root._saveRestoreError=previousError; }
        setup(); t=open();
        BookshelfPanelService.execute("commit",{v:1,token:t,kind:"play",target:"repair-campus",runSlot:"bookrun_local_refusal"});
        step(); fake.holdRollback=true; cross();
        check(fake.pending.kind=="reward" && fake.loads==0 && _root.金钱==9996 && BookshelfPanelService.boundaryPending(),
            "a failed pre-submit charge cannot load the room before local rollback");
        step("not_committed");
        check(fake.loads==1 && fake.ready && fake.loadedFrame=="房间" && _root.金钱==10000 && !fake.transfers,
            "the same curtain loads once after rolling back a refused charge");
    }
    private static function open():String {
        BookshelfPanelService.openPanel();
        return new LiteJSON().parse(_root.__bookWire).initData.token;
    }
    /** Run the production camera commit, rather than bypassing the reveal fence. */
    private static function commitReturnCamera(identity:Object):Void {
        var w:MovieClip=_root.gameworld;
        w.__stageReturnToken="";w.背景长=2400;w.背景高=800;
        var target:MovieClip=w.createEmptyMovieClip("__bookCamera",w.getNextHighestDepth());
        target._x=1200;target._y=400;
        org.flashNight.arki.camera.HorizontalScroller.bindExplicitScene(w,identity,target,identity,true);
        org.flashNight.arki.camera.HorizontalScroller.update();
    }
    private static function pumpReturnJobs():Void {
        var jobs:Array = _root.__bookReturnJobs;
        _root.__bookReturnJobs = [];
        for (var i:Number = 0; i < jobs.length; i++) jobs[i]();
    }
    /** 真实过场权威 + SceneReady + 书架 opener；帧推进和调度队列受控，不写存档。 */
    private static function testReturnUiWaitsForCurtain():Void {
        var keys:Array = ["帧计时器", "当前为战斗地图", "_webPanelPauseLease", "加载背景列表",
            "__bookReturnJobs", "__bookReturnOpens", "__bookCurtain", "书中调试"];
        var saved:Object = {};
        for (var k:Number = 0; k < keys.length; k++) saved[keys[k]] = _root[keys[k]];
        var transitionClass:Object = org.flashNight.arki.ui.SceneTransitionService;
        var oldSend:Function = transitionClass.sendOverride;
        _root.帧计时器 = {添加单次任务:function(fn:Function, delay:Number):Void {
            _root.__bookReturnJobs.push(fn);
        }};
        transitionClass.sendOverride = function(packet:Object):Boolean {
            _root.__bookCurtain = packet; return true;
        };
        org.flashNight.arki.scene.BookRunService.install();
        try {
            var outcomes:Array = ["failure", "retreat", "victory"];
            for (var i:Number = 0; i < outcomes.length; i++) {
                setup();
                _root._saveExt.bookRun = {started:true, outcome:outcomes[i]};
                _root.当前为战斗地图 = false; _root._webPanelPauseLease = undefined;
                _root.加载背景列表 = null; _root.__bookReturnJobs = []; _root.__bookReturnOpens = 0;
                _root.server.sendSocketMessage = function(message:String):Boolean {
                    _root.__bookWire = message; _root.__bookReturnOpens++; return true;
                };
                var fade:Object = {_currentframe:5, play:function():Void {}, stop:function():Void {}};
                _root.淡出动画 = fade;
                org.flashNight.arki.ui.SceneTransitionService.begin(fade);
                var packet:Object = _root.__bookCurtain;
                org.flashNight.arki.ui.SceneTransitionService.presented({
                    requestId:packet.requestId, revision:packet.revision, kind:"covered"});
                // 正式第 17 帧会释放 admission 标记，但独立 Web 遮罩仍在等待目标帧。
                fade._currentframe = 17; fade.__returnFadeActive = false;
                _root.gameworld.removeMovieClip();
                _root.gameworld = _root.createEmptyMovieClip("bookFixtureWorld", 9230);
                var identity:Object = StageReturnFlow.worldIdentity(_root.gameworld);
                commitReturnCamera(identity);
                org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady", _root.gameworld, "", identity);
                org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady", _root.gameworld, "", identity);
                pumpReturnJobs();
                check(_root.__bookReturnOpens == 0 && org.flashNight.arki.ui.SceneTransitionService.isPresentationPending(),
                    outcomes[i] + ": SceneReady and frame-17 release cannot open the pausing bookshelf");
                fade._currentframe = 30;
                org.flashNight.arki.ui.SceneTransitionService.awaitReveal(fade);
                packet = _root.__bookCurtain;
                org.flashNight.arki.ui.SceneTransitionService.presented({
                    requestId:packet.requestId, revision:packet.revision, kind:"revealed"});
                pumpReturnJobs();
                check(packet.phase == "reveal" && _root.__bookReturnOpens == 0,
                    outcomes[i] + ": even accepted reveal waits for the real successful tail");
                fade._currentframe = 36;
                org.flashNight.arki.ui.SceneTransitionService.clear();
                pumpReturnJobs(); pumpReturnJobs();
                check(!org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()
                        && _root.__bookReturnOpens == 1 && new LiteJSON().parse(_root.__bookWire).panel == "bookshelf",
                    outcomes[i] + ": terminal curtain release opens the existing bookshelf once");
            }
            // 迟到的自动开窗仍受槽位及真实 MovieClip 的独立身份约束。
            _root.__bookReturnOpens = 0;
            commitReturnCamera(identity);
            org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady", _root.gameworld, "", identity);
            _root.savePath = "book_fixture_other";
            pumpReturnJobs();
            check(_root.__bookReturnOpens == 0, "changed slot cancels a queued return opener");
            commitReturnCamera(identity);
            org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady", _root.gameworld, "", identity);
            _root.gameworld.removeMovieClip();
            _root.gameworld = _root.createEmptyMovieClip("bookFixtureWorld", 9230);
            pumpReturnJobs();
            check(_root.__bookReturnOpens == 0, "same-path replacement world cannot inherit a queued return opener");
        } finally {
            org.flashNight.arki.ui.SceneTransitionService.clear();
            transitionClass.sendOverride = oldSend;
            for (k = 0; k < keys.length; k++) _root[keys[k]] = saved[keys[k]];
        }
    }
    /** 覆盖真正的换槽提交、旧世界清场、到达与自动重开；返回原档也必须等揭幕。 */
    private static function testContextArrivalWaitsForCurtain():Void {
        var keys:Array = ["帧计时器", "当前为战斗地图", "_webPanelPauseLease", "加载背景列表",
            "__bookReturnJobs", "__bookReturnOpens", "__bookCurtain", "gameCommands", "__bookAdmissionCalls"];
        var saved:Object = {};
        for (var k:Number = 0; k < keys.length; k++) saved[keys[k]] = _root[keys[k]];
        var transitionClass:Object = org.flashNight.arki.ui.SceneTransitionService;
        var oldSend:Function = transitionClass.sendOverride;
        _root.帧计时器 = {添加单次任务:function(fn:Function, delay:Number):Void { _root.__bookReturnJobs.push(fn); }};
        transitionClass.sendOverride = function(packet:Object):Boolean { _root.__bookCurtain = packet; return true; };
        if (_root.gameCommands == undefined) _root.gameCommands = {};
        BookshelfPanelService.install();
        org.flashNight.arki.ui.SceneTransitionService.install();
        var stageClass:Object = org.flashNight.arki.scene.StageRunSession;
        var oldAdmission:Function = stageClass.canStartStage;
        try {
            var kinds:Array = ["switch", "return"];
            for (var i:Number = 0; i < kinds.length; i++) {
                setup();
                _root.当前为战斗地图 = false; _root._webPanelPauseLease = undefined;
                _root.加载背景列表 = null; _root.__bookReturnJobs = []; _root.__bookReturnOpens = 0;
                var snapshot:Object = {ext:{marker:"B"}};
                if (kinds[i] == "return") {
                    var run:Object = {slot:"book_fixture_a", originSlot:"book_fixture_b", seed:17,
                        bookId:"repair-campus", started:true, outcome:"failure", elapsedMs:60000};
                    _root._saveExt.bookRun = run;
                    snapshot.ext.bookshelf = {active:PersistedSnapshot.clone(run)};
                }
                var token:String = open();
            fake.hostImage=PersistedSnapshot.cloneData(snapshot);
            _root.淡出动画.real=true;
                var result:Object = BookshelfPanelService.execute("commit", {v:1, token:token,
                    kind:kinds[i], target:"book_fixture_b", snapshot:snapshot});
            result=prepared(token);
                check(result.phase == "switching", kinds[i] + ": real context command accepts one transition");
                _root.server.sendSocketMessage = function(message:String):Boolean {
                    _root.__bookWire = message; _root.__bookReturnOpens++; return true;
                };
            var fade:Object=_root.淡出动画;
                var packet:Object = _root.__bookCurtain;
                var server:Object=org.flashNight.neur.Server.ServerManager.getInstance();
                org.flashNight.arki.ui.SceneTransitionService.awaitCovered(fade);
                _root.__bookWire="";
                server.handleGameCommand("bookshelfQuery",{task:"cmd",action:"bookshelfQuery",callId:8201,
                    v:1,token:token,reconcileKind:kinds[i],reconcileTarget:"book_fixture_b"});
                check(_root.__bookWire.indexOf("bookshelf_response")>=0 && _root.__bookWire.indexOf("switching")>=0
                    && _root.__bookWire.indexOf(token)>=0 && _root.__bookReturnOpens==1 && fake.reserved && fade.plays==0,
                    kinds[i]+": socket query is read-only and returns while the ticket is reserved");
                _root.__bookReturnOpens=0;
                server.handleGameCommand("sceneTransitionPresented",{task:"cmd",action:"sceneTransitionPresented",
                    requestId:"wrong",revision:packet.revision,kind:"covered"});
                check(fake.hasProtectedCommit() && fade.plays==0, kinds[i]+": unrelated receipt keeps the curtain stopped");
                server.handleGameCommand("sceneTransitionPresented",{task:"cmd",action:"sceneTransitionPresented",
                    requestId:packet.requestId,revision:packet.revision,kind:"covered"});
                check(fake.reserved && fade.plays==1,kinds[i]+": socket gate passes the matching receipt during prepare");
                _root.gameworld.removeMovieClip(); delete _root.gameworld;
                check(boundary() && _root.savePath == "book_fixture_b"
                    && fake.replacements == 1, kinds[i] + ": covered boundary replaces context once");
                BookshelfPanelService.execute("query", {v:1, token:token});
                fade._currentframe = 17; fade.__returnFadeActive = false;
                _root.gameworld = _root.createEmptyMovieClip("bookFixtureWorld", 9230);
                var identity:Object = StageReturnFlow.worldIdentity(_root.gameworld);
                commitReturnCamera(identity);
                org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady", _root.gameworld, "", identity);
                org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady", _root.gameworld, "", identity);
                pumpReturnJobs();
                check(_root.__bookReturnOpens == 0, kinds[i] + ": new context cannot pause an active curtain");
                check(BookshelfPanelService.openPanel() === false && _root.__bookReturnOpens == 0,
                    kinds[i] + ": direct opener also rejects the curtain without replacing the accepted session");
                check(BookshelfPanelService.execute("snapshot", {v:1, token:token}).canSwitch == false,
                    kinds[i] + ": arrival does not advertise another switch before presentation finishes");
                fade._currentframe = 30;
                org.flashNight.arki.ui.SceneTransitionService.awaitReveal(fade);
                packet = _root.__bookCurtain;
                org.flashNight.arki.ui.SceneTransitionService.presented({requestId:packet.requestId,
                    revision:packet.revision, kind:"revealed"});
                pumpReturnJobs();
                check(_root.__bookReturnOpens == 0, kinds[i] + ": accepted reveal still waits for successful tail");
                fade._currentframe = 36;
                org.flashNight.arki.ui.SceneTransitionService.clear();
                pumpReturnJobs(); pumpReturnJobs();
                check(_root.__bookReturnOpens == (kinds[i] == "return" ? 0 : 1) && fake.replacements == 1,
                    kinds[i] + ": return retains its existing panel; ordinary switch opens once");
                if (kinds[i] == "return") {
                    result = BookshelfPanelService.execute("query", {v:1, token:token});
                    check(result.phase == "applied" && result.nextToken != token && result.nextToken.indexOf("bookshelf.") == 0,
                        "retained return issues original character capability only after curtain retirement");
                    check(BookshelfPanelService.execute("snapshot", {v:1, token:result.nextToken}).activeSlot == "book_fixture_b",
                        "same panel successor reads the restored character without reopening");
                    check(BookshelfPanelService.execute("query", {v:1, token:token}).nextToken == result.nextToken
                            && fake.replacements == 1, "late return query cannot repeat context replacement");
                }
            }
            setup();
            _root._saveExt.bookRun = {outcome:"active"};
            _root.__bookReturnJobs = []; _root.__bookAdmissionCalls = 0;
            stageClass.canStartStage = function():Boolean { _root.__bookAdmissionCalls++; return false; };
            fade = {_currentframe:5, play:function():Void {}, stop:function():Void {}};
            _root.淡出动画 = fade;
            org.flashNight.arki.ui.SceneTransitionService.begin(fade);
            packet = _root.__bookCurtain;
            org.flashNight.arki.ui.SceneTransitionService.presented({requestId:packet.requestId, revision:packet.revision, kind:"covered"});
            fade._currentframe = 17; fade.__returnFadeActive = false;
            _root.gameworld.removeMovieClip();
            _root.gameworld = _root.createEmptyMovieClip("bookFixtureWorld", 9230);
            identity = StageReturnFlow.worldIdentity(_root.gameworld);
            commitReturnCamera(identity);
            org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady", _root.gameworld, "", identity);
            org.flashNight.arki.scene.BookRunService.startEntryAfterPresentation(_root.gameworld,identity);
            pumpReturnJobs();
            check(_root.__bookAdmissionCalls == 0, "book entry cannot start a second transition behind the first curtain");
            fade._currentframe = 30;
            org.flashNight.arki.ui.SceneTransitionService.awaitReveal(fade);
            packet = _root.__bookCurtain;
            org.flashNight.arki.ui.SceneTransitionService.presented({requestId:packet.requestId, revision:packet.revision, kind:"revealed"});
            fade._currentframe = 36;
            org.flashNight.arki.ui.SceneTransitionService.clear(); pumpReturnJobs();
            check(_root.__bookAdmissionCalls == 0, "curtain release never begins a second stage admission");
        } finally {
            stageClass.canStartStage = oldAdmission;
            org.flashNight.arki.ui.SceneTransitionService.clear();
            transitionClass.sendOverride = oldSend;
            for (k = 0; k < keys.length; k++) _root[keys[k]] = saved[keys[k]];
        }
    }
    private static function testDirectStageReturn():Void {
        var stageClass:Object = org.flashNight.arki.scene.StageRunSession;
        var managerClass:Object = org.flashNight.arki.scene.StageManager;
        var oldBook:Function = stageClass.canReturnBookContext, oldNav:Function = stageClass.canNavigateAwayFromStage;
        var oldAuthority:Function = stageClass.getRunAuthority, oldDismiss:Function = stageClass.dismissParallelReport;
        var oldComplete:Function = stageClass.completeReturnAttempt, oldManager:Function = managerClass.getInstance;
        var oldBattle = _root.当前为战斗地图, oldType = _root.关卡类型;
        stageClass.canReturnBookContext = function() { return fixtureSave().bookStashed === true; };
        stageClass.canNavigateAwayFromStage = function() { return false; };
        stageClass.getRunAuthority = function() { return {runId:"book.stage.fixture"}; };
        stageClass.dismissParallelReport = function(id) { fixtureSave().dismissed = id; };
        stageClass.completeReturnAttempt = function() {};
        managerClass.getInstance = function() { return {clear:function() {
            fixtureSave().cleared++; throw new Error("synthetic cleanup projection failure");
        }}; };
        try {
            setup(); fake.cleared = 0;
            _root.当前为战斗地图 = true; _root.关卡类型 = "无限过图";
            _root.savePath = "bookrun_fixture";
            var run:Object = {slot:"bookrun_fixture",originSlot:"book_fixture_a",seed:17,bookId:"repair-campus",outcome:"victory",elapsedMs:1200000};
            _root._saveExt.bookRun = run;
            var token:String = open();
            var p:Object = {v:1,token:token,kind:"return",target:"book_fixture_a",snapshot:{ext:{bookshelf:{active:run}}}};
            fake.hostImage=PersistedSnapshot.cloneData(p.snapshot);
            check(BookshelfPanelService.execute("commit", p).error == "busy" && fake.cleared == 0,
                "battle return cannot bypass unfinished stage settlement");
            fake.bookStashed = true;
            check(BookshelfPanelService.execute("commit", p).phase == "save_pending" && fake.cleared == 0 && _root.__bookFades == 0,
                "unknown temporary save cannot unload the battle or expose a base scene");
            var result:Object = prepared(token);
            check(result.phase == "switching" && fake.cleared == 0 && _root.当前为战斗地图 === true
                && _root.savePath == "bookrun_fixture" && _root.gameworld._parent != undefined,
                "accepted return fade preserves stage until world destruction");
            cross();
            check(fake.dismissed == "book.stage.fixture" && fake.cleared==1 && _root.当前为战斗地图===false,
                "temporary report retires once during the covered return");
            check(drain() && _root.savePath == "book_fixture_a"
                    && _root._saveExt.bookRun == null && _root.技能点数 == 145,
                "covered scene boundary restores original character and grants only the SP result");
            boundary();
            BookshelfPanelService.execute("query", {v:1,token:token});
            check(fake.replacements == 1 && _root.技能点数 == 145, "boundary/query repeats do not repeat context replacement or SP");
            for (var n:Number=0;n<2;n++) {
                setup();fake.bookStashed=true;fake.cleared=0;
                var cf6:Object={slot:"bookrun_defeat_"+n,originSlot:"book_fixture_a",seed:49,bookId:"cf6-sting",
                    startedAt:1000,routeId:n==0 ? "historical" : "type61",outcome:"active"};
                var defeated:Object=PersistedSnapshot.clone(cf6);defeated.outcome="failure";
                _root.savePath=cf6.slot;_root._saveExt.bookRun=defeated;_root.当前为战斗地图=true;
                token=open();p={v:1,token:token,kind:"return",target:cf6.originSlot,snapshot:{ext:{bookshelf:{active:cf6}}}};
                fake.hostImage=PersistedSnapshot.cloneData(p.snapshot);
                BookshelfPanelService.execute("commit",p);
                check(prepared(token).phase==="switching","defeat returns through the book panel "+cf6.routeId);
                _root.gameworld.removeMovieClip();delete _root.gameworld;
                check(boundary() && _root.savePath===cf6.originSlot
                    && _root._saveExt.bookshelf.active.slot===cf6.slot && _root._saveExt.bookshelf.lastRun==null,
                    "defeat retains the run and every map until explicit end "+cf6.routeId);
                check(_root._saveExt.bookshelf.routes==null && _root.技能点数===100 && fake.pending==null,
                    "defeat alone posts no score or reward "+cf6.routeId);
            }

        } finally {
            stageClass.canReturnBookContext = oldBook; stageClass.canNavigateAwayFromStage = oldNav;
            stageClass.getRunAuthority = oldAuthority; stageClass.dismissParallelReport = oldDismiss;
            stageClass.completeReturnAttempt = oldComplete; managerClass.getInstance = oldManager;
            _root.当前为战斗地图 = oldBattle; _root.关卡类型 = oldType;
        }
    }
    /** 生产书架接纳、实际 admission 与关卡准备；仅存储、环境、manager 为受控 fixture。 */
    private static function testDirectBookEntry():Void {
        var runClass:Object = org.flashNight.arki.scene.BookRunService;
        var stageClass:Object = org.flashNight.arki.scene.StageRunSession;
        var managerClass:Object = org.flashNight.arki.scene.StageManager;
        var weatherClass:Object = org.flashNight.arki.weather.WeatherSystem;
        var oldManager:Function = managerClass.getInstance, oldWeather:Function = weatherClass.getInstance;
        var keys:Array = ["关卡回调函数","限制系统","当前为战斗地图","当前关卡名","当前关卡难度",
            "关卡类型","关卡地图帧值","场景进入位置名","难度等级","帧计时器","__bookReturnJobs"];
        var saved:Object = {};
        for (var k:Number = 0; k < keys.length; k++) saved[keys[k]] = _root[keys[k]];
        _root.关卡回调函数 = {}; _root.限制系统 = {openEntries:function():Void {}};
        _root.当前为战斗地图 = false;
        _root.帧计时器 = {添加单次任务:function(fn:Function):Void { _root.__bookReturnJobs.push(fn); }};
        managerClass.getInstance = function():Object { return fixtureSave().manager; };
        weatherClass.getInstance = function():Object { return {getEnvConfig:function():Object {
            return {getStageEnv:function():Object { return {Xmin:100,Ymin:200}; }};
        }}; };
        try {
            setup(); stageClass.testOnlyReset();
            fake.manager = {initialize:function(stages, unused, reservation, allow, rewards, name):Boolean {
                var f:Object = fixtureSave(); f.initialized++; f.stageToken = reservation;
                f.stageCount = stages.length; f.merchantX = stages[0].Instances.Instance[0].x;
                f.preparedSlot = String(_root.savePath); f.worldGone = _root.gameworld._parent == undefined;
                f.ordinaryAdmission = org.flashNight.arki.scene.StageRunSession.reserveStageStart("other", "other", "简单");
                f.foreignAdmission = org.flashNight.arki.scene.StageRunSession.reserveBookshelfEntry("foreign", name);
                f.currentAdmission = org.flashNight.arki.scene.StageRunSession.isStageStartReservationValid(reservation);
                return true;
            }, abortPreparedStage:function():Void { fixtureSave().aborts++; }};
            fake.initialized = 0; fake.aborts = 0; _root.__bookReturnJobs = [];
            var token:String = open();
            BookshelfPanelService.execute("commit", {v:1,token:token,kind:"play",target:"repair-campus",runSlot:"bookrun_direct"});
            step();
            check(_root.__bookFrame == "wuxianguotu_1" && _root.__bookFades == 1,
                "play targets battle on the original fade; no dorm frame requested");
            check(runClass.prepareAtSceneBoundary()=="" && fake.initialized == 0,
                "external prepare cannot adopt an active old world");
            _root.场景转换中 = true; _root.淡出动画.__returnFadeActive = true;
            _root.gameworld.removeMovieClip(); delete _root.gameworld;
            fake.baseline=false;
            cross();
            check(fake.pending.operationId=="baseline."+token && _root._saveExt.bookshelf.active==null && _root.淡出动画.plays==0,
                "when cleanup changes the source, final enrollment waits for a new baseline");
            step();
            check(fake.pending.operationId=="entry."+token && _root._saveExt.bookshelf.active.entryCost===0,
                "the exact entry only follows a covered baseline");
            step();step();
            check(fake.pending.kind=="create" && fake.loads==0 && !fake.aborts,
                "child first commit is outstanding, not a failed synchronous save");
            check(drain() && fake.replacements == 1, "one covered boundary adopts and prepares the run directly");
            check(fake.worldGone && fake.preparedSlot == "bookrun_direct" && fake.currentAdmission,
                "stage preparation follows world disposal and the new slot exact reservation");
            check(fake.stageCount == 7 && fake.merchantX == 280 && _root._saveExt.bookRun.started === true,
                "production run plan and environment are prepared before entering battle");
            check(fake.ordinaryAdmission == "" && fake.foreignAdmission == "",
                "covered entry does not relax ordinary or foreign stage admission");
            check(!BookshelfPanelService.isPreparingBookEntry("bookrun_direct") && runClass.prepareAtSceneBoundary()=="",
                "synchronous boundary capability expires after preparation");
            boundary();
            check(fake.replacements == 1 && fake.initialized == 1 && _root.__bookFades == 1,
                "boundary replay cannot replace, initialize, or fade twice");
            stageClass.cancelStageStart(fake.stageToken);
            _root.当前为战斗地图 = true;
            _root.gameworld = _root.createEmptyMovieClip("bookFixtureWorld",9230);
            org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady",_root.gameworld,"",StageReturnFlow.worldIdentity(_root.gameworld));
            check(BookshelfPanelService.execute("query",{v:1,token:token}).phase == "applied" && _root.__bookReturnJobs.length == 0,
                "battle arrival acknowledges the switch without queueing a second transition");

            _root.当前为战斗地图 = false;
            var manager:Object = fake.manager;
            setup(); stageClass.testOnlyReset(); fake.manager = manager; fake.initialized = 0; fake.aborts = 0;
            token = open();
            BookshelfPanelService.execute("commit", {v:1,token:token,kind:"play",target:"repair-campus",runSlot:"bookrun_retry"});
            step();
            _root.场景转换中 = true; _root.淡出动画.__returnFadeActive = true;
            cross(); step(); step();
            check(fake.pending.kind=="create" && fake.aborts==0 && fake.loads==0,
                "unknown child publication keeps the stage and the loading curtain");
            BookshelfPanelService.execute("query",{v:1,token:token});
            check(fake.initialized==1 && fake.pending.kind=="create", "query cannot replay a prepared run");
            step("not_committed");
            check(fake.aborts==1 && stageClass.getCurrentRunId()=="" && !stageClass.isStageStartReservationValid(fake.stageToken),
                "a rejected child publication releases the reservation once");
            step();
            check(fake.pending.operationId=="refund.entry."+token && !fake.loads && _root.savePath=="book_fixture_a",
                "rollback waits for the original character and refund confirmation");
            check(drain() && fake.loadedFrame=="房间" && _root._saveExt.bookshelf.active==null && fake.rollbacks==1,
                "explicit rejection restores the original character without an orphan run");

            setup(); stageClass.testOnlyReset(); token = open();
            BookshelfPanelService.execute("commit", {v:1,token:token,kind:"play",target:"repair-campus",runSlot:"bookrun_rejected"});
            step();
            fake.rejectRun=true;
            check(boundary() && _root.savePath == "book_fixture_a" && fake.loadedFrame == "房间",
                "failed context adoption restores original character and redirects away from battle");
            _root.__bookFrame="other"; cross();
            check(fake.loadedFrame=="other" && fake.rollbacks==1,
                "recovery redirect is consumed once and cannot rewrite later scene navigation");
        } finally {
            stageClass.testOnlyReset(); managerClass.getInstance = oldManager; weatherClass.getInstance = oldWeather;
            for (k = 0; k < keys.length; k++) _root[keys[k]] = saved[keys[k]];
        }
    }
    private static function testLeeEntry():Void {
        var passive:Object=_root.主角被动技能, intel:Object=_root.收集品栏;
        var definition:Object=org.flashNight.arki.scene.LeeTrialDefinition, ready:Function=definition.ready;
        try {
            setup();definition.ready=function():Boolean{return true;};
            _root.主角被动技能={解密:{等级:4,启用:true}};
            _root.收集品栏={情报:{toObject:function():Object{return {黑龙令:4};}}};
            check(BookshelfPanelService.openLeeStory({itemName:"黑龙令",pageKey:"5"}).error=="locked"
                && _root.__bookWire=="","below maximum decrypt cannot open the hidden entry");
            _root.主角被动技能.解密.等级=5;
            var token:String=open();
            check(BookshelfPanelService.execute("commit",{v:1,token:token,kind:"play",target:"lee-trial",runSlot:"bookrun_gate_fixture"}).error=="locked"
                && _root.__bookFades==0,"ordinary bookshelf token cannot bypass intelligence entry even at level five");
            _root.__bookWire = "";
            var entered:Object=BookshelfPanelService.openLeeStory({itemName:"黑龙令",pageKey:"5"});
            token=entered.token;
            check(_root.__bookWire == "" && _root.__bookFades == 0 && fake.replacements == 0,
                "reading Lee entry does not open bookshelf, switch worlds or replace saves");
            check(entered.success && BookshelfPanelService.execute("snapshot",{v:1,token:token}).leeEntry===true,
                "collected final page and active maximum decrypt issue the exact chapter session");
            _root.主角被动技能.解密.启用=false;
            check(BookshelfPanelService.execute("commit",{v:1,token:token,kind:"play",target:"lee-trial",runSlot:"bookrun_gate_fixture"}).error=="locked"
                && _root.__bookFades==0,"launch rechecks authoritative eligibility after opening");
            _root.主角被动技能.解密.启用=true;
            var started:Object=BookshelfPanelService.execute("commit",{v:1,token:token,kind:"play",target:"lee-trial",runSlot:"bookrun_gate_fixture"});
            check(started.phase == "save_pending" && _root.__bookFades == 0, "direct entry waits for durable source save");
            started=prepared(token);
            check(started.phase == "switching" && _root.__bookFades == 1, "reader starts one direct challenge transition");
            var retry:Object=BookshelfPanelService.openLeeStory({itemName:"黑龙令",pageKey:"5"});
            check(retry.token == token && _root.__bookFades == 1, "reader retry recovers the accepted token without replay");
            setup();
            var interrupted:Object={slot:"bookrun_lee_leftover",originSlot:"book_fixture_a",seed:31,bookId:"lee-trial",outcome:"active",debug:true,
                leeLoadout:["","basic","rush","strongRush","a1","a2","","hop","","","",""]};
            _root._saveExt.bookshelf={active:interrupted};
            open();
            check(new LiteJSON().parse(_root.__bookWire).initData.view == undefined,
                "opening room bookshelf on main character does not hijack view into lee-result");
            entered=BookshelfPanelService.openLeeStory({itemName:"黑龙令",pageKey:"5"});
            check(entered.success, "interrupted Lee run does not lock out intelligence Lee entry");
            token=entered.token;
            started=BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:interrupted.slot,snapshot:{ext:{bookRun:PersistedSnapshot.cloneData(interrupted)}}});
            check(started.phase == "save_pending", "intelligence entry can settle its own interrupted Lee run");
            started=prepared(token);
            check(started.phase == "applied" && started.nextToken != "" && _root._saveExt.bookshelf.active == null,
                "interrupted Lee run settles cleanly and issues successor token");
            token=started.nextToken;
            check(BookshelfPanelService.execute("snapshot",{v:1,token:token}).leeEntry === true,
                "successor token after Lee settle retains Lee entry capability");
            started=BookshelfPanelService.execute("commit",{v:1,token:token,kind:"play",target:"lee-trial",runSlot:"bookrun_after_settle"});
            started=prepared(token);
            check(started.phase == "switching" && _root.__bookFades == 1,
                "settled Lee entry immediately chains into a new direct challenge");
            setup(); _root._saveExt.bookRun={bookId:"lee-trial",outcome:"failure"}; open();
            check(new LiteJSON().parse(_root.__bookWire).initData.view == "lee-result", "Lee return requests only the dedicated result view");
        } finally { definition.ready=ready;_root.主角被动技能=passive;_root.收集品栏=intel; }
    }
    private static function testWastelandEntry():Void {
        var definition:Object = org.flashNight.arki.scene.WastelandRecruitDefinition;
        var previous:Object = definition._data, previousHpData:Object = org.flashNight.arki.item.ItemUtil.itemDataDict["普通hp药剂"];
        var previousSkills:Object = _root.技能表对象, oldRawItemData:Function = org.flashNight.arki.item.ItemUtil.getRawItemData;
        var previousSaveOwner:Object = _root.存档系统;
        _root.存档系统 = {dirtyMark:false, markDirty:function():Void { this.dirtyMark = true; }};
        org.flashNight.arki.item.ItemUtil.getRawItemData = function(index):Object {
            if (index === "普通hp药剂") return {name:"普通hp药剂",use:"药剂",price:100,data:{}};
            return oldRawItemData.call(null, index);
        };
        _root.技能表对象 = {
            小跳:{MaxLevel:10,UnlockLevel:1,UnlockSP:10,UpgradeSP:5,Type:"武术",Equippable:true},
            兴奋剂:{MaxLevel:10,UnlockLevel:1,UnlockSP:20,UpgradeSP:20,Type:"内功",Equippable:true},
            铁布衫:{MaxLevel:10,UnlockLevel:10,UnlockSP:20,UpgradeSP:20,Type:"内功-内力",Equippable:true}
        };
        org.flashNight.arki.item.ItemUtil.itemDataDict["普通hp药剂"] = {name:"普通hp药剂",use:"药剂",price:100,data:{}};
        var oldUnits:Object = _root.units;
        _root.units = [{id:1, key:"僵尸.狂暴"}];
        var maps:Array = [];
        for (var i:Number = 0; i < 6; i++) maps.push({id:"m" + i, title:"地图" + i,
            source:"基地门口/商业区.xml", subStage:i % 5, background:"gk7_" + (i % 5 + 1) + "_BG.swf",
            enemies:["僵尸.狂暴"], next:i < 5 ? ["m" + (i + 1)] : []});
        definition.accept({schema:"wasteland-recruit.v1", id:"wasteland-recruit", stageName:"废城独行招募",
            routeLength:6, levelCap:20, targetLevels:[3, 7, 11, 15, 18, 20], starts:["m0"], maps:maps,
            lootTiers:[{maxLevel:20, items:["PPK"]}], utilityLootTiers:[{maxLevel:20, items:["普通hp药剂"]}]});
        var route:Array = ["m0", "m1", "m2", "m3", "m4", "m5"];
        var noSkills:Array = [{name:"小跳",level:0},{name:"兴奋剂",level:0},{name:"铁布衫",level:0}];
        var noQuick:Array = ["","","","","","","","","","","",""];
        try {
            setup(); var ordinary:String = open();
            check(BookshelfPanelService.execute("commit", {v:1,token:ordinary,kind:"play",target:"wasteland-recruit",
                runSlot:"bookrun_recruit_forbidden",route:route}).error == "locked" && _root.__bookFades == 0,
                "ordinary bookshelf capability cannot start a task-board recruit");
            setup(); var brief:Object = BookshelfPanelService.wastelandBrief();
            check(brief.success && brief.ready && brief.token.indexOf("bookshelf.") == 0 && brief.actor.level == 1
                    && brief.skills.length == 3 && brief.quickSkills.length == 12 && brief.quickKeys.length == 12,
                "task board issues an exact recruit session, level-one identity and persistent skill configuration");
            var repeated:Object = BookshelfPanelService.wastelandBrief();
            check(repeated.token == brief.token && repeated.actor.name == brief.actor.name
                && repeated.actor.gender == brief.actor.gender && repeated.actor.height == brief.actor.height,
                "rerendering the same board cannot reroll the newcomer");
            check(BookshelfPanelService.execute("commit", {v:1,token:brief.token,kind:"play",target:"wasteland-recruit",
                runSlot:"bookrun_recruit_bad",route:["m0", "m2", "m1", "m3", "m4", "m5"]}).error == "invalid_route"
                && _root._saveExt.bookshelf == null, "illegal route is rejected before creating a persistent run");
            _root.金钱 = 0;
            var poorResult:Object = BookshelfPanelService.execute("commit", {v:1,token:brief.token,kind:"play",target:"wasteland-recruit",
                runSlot:"bookrun_recruit_poor",route:route,skills:noSkills,quickSkills:noQuick});
            check(poorResult.error == "insufficient_gold" && _root._saveExt.wastelandRecruit == null,
                "recruit entry rejects insufficient funds before creating a run");
            var university:Object = {slot:"bookrun_university_fixture",originSlot:"book_fixture_a",bookId:"repair-campus",outcome:"active"};
            _root._saveExt.bookshelf = {active:university};
            _root.金钱 = 10000;
            var started:Object = BookshelfPanelService.execute("commit", {v:1,token:brief.token,kind:"play",target:"wasteland-recruit",
                runSlot:"bookrun_recruit_fixture",route:route,loadout:[{name:"普通hp药剂",count:2}],skills:noSkills,quickSkills:noQuick});
            check(_root.金钱==10000 && _root._saveExt.wastelandRecruit.active==null && !_root.__bookFades,
                "requesting a recruit cannot charge before the fade");
            step(); cross();
            check(started.phase == "save_pending" && _root._saveExt.wastelandRecruit.active.actor.name == brief.actor.name
                && _root._saveExt.wastelandRecruit.active.route.length == 6 && _root.金钱 == 8800
                && _root.存档系统.dirtyMark === true, "accepted route and actor enter the durable entry candidate");
            check(_root._saveExt.bookshelf.active === university && _root._saveExt.wastelandRecruit.active.slot == "bookrun_recruit_fixture",
                "an active university run does not block or get overwritten by recruit entry");
            started = BookshelfPanelService.execute("query", {v:1,token:brief.token});
            check(started.phase == "switching" && started.bookId == "" && started.inRun === false
                && started.pendingBookId == "repair-campus" && started.target == "wasteland-recruit"
                && _root.__bookFades == 1,
                "confirmed recruit starts one ordinary bookshelf transition");
            var active:Object = PersistedSnapshot.cloneData(_root._saveExt.wastelandRecruit.active);
            check(fake.pending.operationId=="entry."+brief.token && !fake.loads && !fake.transfers,
                "a pending charge cannot publish a child");
            step(); step("not_committed");
            check(fake.pending.operationId=="refund.entry."+brief.token && _root.金钱==10000 && fake.loads==0,
                "refused handoff refunds exactly once through the original transaction");
            check(drain() && fake.loadedFrame=="房间" && _root._saveExt.wastelandRecruit.active==null
                && _root._saveExt.bookshelf.active.slot==university.slot && _root.金钱==10000,
                "refund keeps the unrelated run and original gold");
            setup(); _root._saveExt.bookshelf = {active:university};
            _root._saveExt.wastelandRecruit = {v:1,graduates:[],active:active};
            brief = BookshelfPanelService.wastelandBrief();
            check(brief.resume === true && brief.runSlot == active.slot && brief.actor.name == active.actor.name
                && _root._saveExt.bookshelf.active === university,
                "reopened board projects the existing run instead of rolling another actor");
            var terminal:Object = PersistedSnapshot.cloneData(active);
            terminal.outcome="victory"; terminal.lootMoney=0; terminal.lootItems=[]; terminal.graduate=false;
            var recovered:Object=BookshelfPanelService.execute("commit",{v:1,token:brief.token,kind:"settle",
                target:active.slot,snapshot:{ext:{bookRun:terminal}}});
            check(recovered.phase=="save_pending" && fake.pending.kind=="reward" && !fake.transfers,
                "finished recruit is settled directly without launching a new run");
            step();
            recovered=BookshelfPanelService.execute("query",{v:1,token:brief.token});
            check(recovered.phase=="applied" && _root._saveExt.wastelandRecruit.active==null
                && _root._saveExt.wastelandRecruit.lastRun==active.slot && _root._saveExt.bookshelf.active===university,
                "recovered victory publishes one receipt and preserves the other book");
            setup(); _root._saveExt.bookshelf = {active:university};
            _root._saveExt.wastelandRecruit = {v:1,graduates:[],active:active};
            brief=BookshelfPanelService.wastelandBrief();
            var savedRun:Object = PersistedSnapshot.cloneData(active);
            savedRun.nextMapIndex = 2; savedRun.started = true;
            var resumed:Object = BookshelfPanelService.execute("commit", {v:1,token:brief.token,kind:"checkpoint",
                target:active.slot,runSlot:active.slot,snapshot:{ext:{bookRun:savedRun}}});
            check(resumed.phase == "save_pending" && resumed.kind == "checkpoint" && resumed.target == active.slot
                && fake.pending.context.run.nextMapIndex === 2 && fake.pending.context.run.startedAt === savedRun.startedAt
                && _root._saveExt.wastelandRecruit.active === active && active.nextMapIndex!==2,
                "resume reads the exact next map without rewriting parent registration");
            setup(); _root.savePath = active.slot; _root._saveExt.bookRun = PersistedSnapshot.cloneData(active);
            var returnToken:String = open();
            var returned:Object = BookshelfPanelService.execute("commit", {v:1,token:returnToken,kind:"return",target:"book_fixture_a",
                snapshot:{ext:{bookshelf:{active:university},wastelandRecruit:{v:1,graduates:[],active:active}}}});
            returned=prepared(returnToken);
            check(returned.phase == "switching" && _root.__bookFades == 1,
                "recruit return validates its own active marker while preserving the university marker");
            setup(); _root._saveExt.wastelandRecruit = {v:1,graduates:[],active:active};
            var universityToken:String = open();
            var universityStarted:Object = BookshelfPanelService.execute("commit", {v:1,token:universityToken,
                kind:"play",target:"repair-campus",runSlot:"bookrun_university_independent"});
            step(); cross();
            check(universityStarted.phase == "save_pending" && _root._saveExt.bookshelf.active.bookId == "repair-campus"
                && _root._saveExt.wastelandRecruit.active === active,
                "an active recruit run does not block or get overwritten by university entry");
            setup(); _root._saveExt.bookshelf = {active:university};
            _root._saveExt.wastelandRecruit = {v:1,graduates:[{id:"keep-graduate"}],active:savedRun};
            brief = BookshelfPanelService.wastelandBrief();
            var deleted:Object = BookshelfPanelService.execute("commit", {v:1,token:brief.token,kind:"settle",
                target:savedRun.slot,snapshot:{ext:{bookRun:savedRun}}});
            check(deleted.phase == "save_pending" && _root._saveExt.wastelandRecruit.active == null
                && _root._saveExt.wastelandRecruit.graduates.length == 1 && _root._saveExt.bookshelf.active === university,
                "deleting a recruit settles only its own active marker and preserves graduates and university state");
        } finally { definition._data = previous; _root.units = oldUnits; org.flashNight.arki.item.ItemUtil.itemDataDict["普通hp药剂"] = previousHpData; _root.技能表对象 = previousSkills; org.flashNight.arki.item.ItemUtil.getRawItemData = oldRawItemData; _root.存档系统 = previousSaveOwner; }
    }
    public static function runAllTests():Void {
        passed = 0; failed = 0;
        var result:Object;
        var saveClass:Object = org.flashNight.neur.Server.SaveManager;
        var stageClass:Object = org.flashNight.arki.scene.StageRunSession;
        var assetClass:Object = org.flashNight.arki.item.PlayerAssetTransaction;
        var rewardClass:Object = org.flashNight.arki.item.RewardStashService;
        var oldGet:Function = saveClass.getInstance, oldNav:Function = stageClass.canNavigateAwayFromStage;
        var oldCurrent:Function = assetClass.current, oldBegin:Function = rewardClass.begin, oldEnd:Function = rewardClass.end;
        var oldEffect:Function = assetClass.recordEffect;
        assetClass.recordEffect = function(direction, kind, name, count, context):Void {
            _root.__bookEffects.push({direction:direction, kind:kind, name:name, count:count, context:context});
        };
        saveClass.getInstance = function() { return org.flashNight.arki.ui.BookshelfPanelServiceTest.fixtureSave(); };
        stageClass.canNavigateAwayFromStage = function() { return true; };
        assetClass.current = function() { return null; };
        var oldPeek:Function=rewardClass.peek;
        var oldPending:Function=rewardClass.hasPendingCompletion;
        rewardClass.hasPendingCompletion=function(domain:Object):Boolean {
            var f:Object=org.flashNight.arki.ui.BookshelfPanelServiceTest.fixtureSave();
            return f.pending.kind==="reward" && f.pending.context===domain;
        };
        rewardClass.peek=function():Object { return {}; };
        rewardClass.begin = function(id, context, callback, domain, done) {
            _root.__bookEntry = {operationId:id,done:done,context:domain,kind:"reward",
                undo:{ext:PersistedSnapshot.cloneData(_root._saveExt),gold:_root.金钱,sp:_root.技能点数}};
            var f:Object=org.flashNight.arki.ui.BookshelfPanelServiceTest.fixtureSave();
            if (f.holdRollback) {
                _root.金钱-=4;
                f.pending=_root.__bookEntry;
                return false;
            }
            return true;
        };
        rewardClass.end = function() {
            var f:Object=org.flashNight.arki.ui.BookshelfPanelServiceTest.fixtureSave();
            return {error:f.checkpoint("fixture",_root.__bookEntry)=="pending"?"commit_pending":"busy"};
        };
        try {
            testWastelandEntry();
            testLeeEntry();
            setup(); var token:String = open();
            check(BookshelfPanelService.execute("snapshot", {v:1,token:token}).unlocked, "metro completion unlocks playable book");
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"play",target:"repair-campus",runSlot:"bookrun_fixture",sp:900}).error == "invalid_payload", "extra reward write rejected");
            check(BookshelfPanelService.execute("snapshot", {v:1,token:"bookshelf.absent"}).error == "stale_token", "invented token rejected");
            fake.settingsAllowed = false;
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"switch",target:"book_fixture_b",snapshot:{ext:{}}}).error == "busy"
                    && fake.replacements == 0 && _root.__bookFades == 0,
                "settings authority rejection cannot clear the character or begin a transition");
            fake.settingsAllowed = true;
            _root.tasks_finished = {};
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"play",target:"repair-campus",runSlot:"bookrun_fixture"}).error == "locked", "early story gate");
            setup(); token = open();
            var oldWorld:MovieClip = _root.gameworld;
            _root.gameworld.removeMovieClip();
            _root.gameworld = _root.createEmptyMovieClip("bookFixtureWorld", 9230);
            result = BookshelfPanelService.execute("commit", {v:1,token:token,kind:"switch",target:"b",snapshot:{ext:{}}});
            check(result.phase == "expired" && result.kind == "switch" && result.target == "b"
                && result.error == "not_executed" && _root.__bookFades == 0 && fake.replacements == 0,
                "same-path real MovieClip cannot inherit session and gets exact negative receipt");
            setup(); token = open();
            result = BookshelfPanelService.execute("query", {v:1,token:token,reconcileKind:"switch",reconcileTarget:"b"});
            check(result.phase == "expired" && result.kind == "switch", "negative reconciliation retires unaccepted operation");
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"switch",target:"b",snapshot:{ext:{}}}).phase == "expired" && _root.__bookFades == 0, "late commit cannot execute after negative receipt");
            setup(); token = open(); _root.savePath = "other";
            check(BookshelfPanelService.execute("query", {v:1,token:token}).phase == "expired", "query expires old save identity");
            setup(); token = open();
            var snapshot:Object = {ext:{marker:"B"}};
            snapshot.ext.marker = "stale preview";
            var request:Object = {v:1,token:token,kind:"switch",target:"book_fixture_b",snapshot:snapshot};
            result = BookshelfPanelService.execute("commit", request);
            result = prepared(token);
            check(result.phase == "switching" && _root.savePath == "book_fixture_a", "acceptance waits for covered scene boundary");
            snapshot.ext.marker = "changed";
            BookshelfPanelService.execute("commit", request);
            check(_root.__bookFades == 1, "duplicate commit does not start another transition");
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"switch",target:"c",snapshot:{ext:{}}}).error == "token_conflict", "changed target cannot reuse token");
            _root.gameworld.removeMovieClip(); delete _root.gameworld;
            check(boundary(), "covered boundary adopts canonical context");
            check(_root.savePath == "book_fixture_b" && _root._saveExt.marker == "B", "the latest host handoff wins over both preview and later envelope mutations");
            boundary();
            check(fake.replacements == 1, "boundary replay does not reload context");
            setup(); token = open();
            result = BookshelfPanelService.execute("commit", {v:1,token:token,kind:"switch",target:"b",snapshot:{ext:{}}});
            check(result.phase == "save_pending" && _root.__bookFades == 0 && fake.replacements == 0, "unknown source save cannot change scene or slot");
            check(prepared(token).phase == "switching", "exact callback continues after source fence");
            setup(); token = open();
            result = BookshelfPanelService.execute("commit", {v:1,token:token,kind:"play",target:"repair-campus",runSlot:"bookrun_fixture"});
            check(result.phase == "save_pending" && _root.__bookFades == 0, "run entry waits for durable origin baseline");
            result=prepared(token);
            check(result.phase == "switching" && _root.__bookFades == 1, "confirmed baseline begins one fade");
            cross();
            check(_root._saveExt.bookshelf.active.originSlot == "book_fixture_a", "entry credentials bind original slot");
            setup(); token = open();
            var active:Object = {slot:"bookrun_fixture",originSlot:"book_fixture_a",seed:17,bookId:"repair-campus",outcome:"active"};
            _root._saveExt.bookshelf = {active:active};
            var finalRun:Object = PersistedSnapshot.clone(active); finalRun.outcome = "victory"; finalRun.elapsedMs = 20 * 60000;
            result = BookshelfPanelService.execute("commit", {v:1,token:token,kind:"settle",target:"bookrun_fixture",snapshot:{ext:{bookRun:finalRun}}});
            check(result.phase == "save_pending" && _root.技能点数 == 145, "reward and receipt share pending candidate");
            check(result.records.history.length == 0 && result.lastReward == 0 && result.reward == 0,
                "unconfirmed candidate does not advertise SP or history as committed");
            check(_root.__bookEffects.length == 1 && _root.__bookEffects[0].kind == "skillpoint"
                    && _root.__bookEffects[0].count == 45 && _root.__bookEffects[0].context.source == "level_reward",
                "SP notification joins the durable reward asset transaction");
            BookshelfPanelService.execute("commit", {v:1,token:token,kind:"settle",target:"bookrun_fixture",snapshot:{ext:{bookRun:finalRun}}});
            check(_root.技能点数 == 145, "duplicate pending result does not grant twice");
            check(_root.__bookEffects.length == 1, "duplicate pending commit does not queue another SP notification");
            result = prepared(token);
            check(result.phase == "applied" && _root._saveExt.bookshelf.active == null, "confirmed reward consumes origin marker");
            check(result.records.history.length == 1 && result.records.history[0].runId == finalRun.slot
                    && result.records.history[0].reason == "first_clear" && result.records.history[0].sp == 45
                    && result.records.bestMs == finalRun.elapsedMs && result.records.clears == 1,
                "confirmed result preserves last run, record and actually paid SP");
            var freshToken:String = result.nextToken;
            check(freshToken != token && freshToken.indexOf("bookshelf.") == 0, "completed reconciliation issues a separate editing capability");
            check(BookshelfPanelService.execute("query", {v:1,token:token}).nextToken == freshToken,
                "lost terminal response recovers the same successor rather than minting repeatedly");
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"play",target:"repair-campus",runSlot:"bookrun_new"}).error == "token_conflict",
                "completed operation cannot be repurposed into a new run");
            check(BookshelfPanelService.execute("snapshot", {v:1,token:freshToken}).phase == "editing",
                "same open panel can immediately read the new editing session");
            token = freshToken;
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"settle",target:"bookrun_fixture",snapshot:{ext:{bookRun:finalRun}}}).error == "invalid_target", "new session cannot replay consumed run");
            setup(); token = open(); _root._saveExt.bookshelf = {active:active};
            finalRun.seed = 18;
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"settle",target:"bookrun_fixture",snapshot:{ext:{bookRun:finalRun}}}).error == "invalid_target", "foreign run credential rejected");
            setup(); token = open(); _root._saveExt.bookshelf = {active:active};
            result = BookshelfPanelService.execute("commit", {v:1,token:token,kind:"settle",target:"bookrun_fixture",missingRun:true});
            check(result.error == "invalid_payload" && _root.技能点数 == 100 && _root._saveExt.bookshelf.active===active
                && fake.pending==null,"a missing child claim cannot retire the enrollment or grant a reward");
            check(_root.__bookEffects.length == 0, "unverified child does not publish a positive reward");
            setup(); token = open();
            var oldHistory:Array = [];
            for (var h:Number = 0; h < 20; h++) oldHistory.push({runId:"old." + h, sp:5});
            _root._saveExt.bookshelf = {active:active, history:oldHistory, firstClear:true, bestMs:600000, clears:20};
            finalRun.seed = active.seed; finalRun.outcome = "failure";
            BookshelfPanelService.execute("commit", {v:1,token:token,kind:"settle",target:"bookrun_fixture",snapshot:{ext:{bookRun:finalRun}}});
            result = prepared(token);
            check(result.records.history.length == 20 && result.records.history[0].outcome == "failure"
                    && result.records.history[19].runId == "old.18", "history keeps newest twenty results including failures");
            check(result.records.bestMs == 600000 && result.records.clears == 20 && result.lastReward == 0,
                "failed last run preserves all-time best and clears but never reuses previous SP");
            setup(); token = open();
            var trialActive:Object = {slot:"bookrun_lee_fixture",originSlot:"book_fixture_a",seed:23,bookId:"lee-trial",outcome:"active",debug:true};
            var universityHistory:Array = [{runId:"campus_kept",bookId:"repair-campus",sp:45}];
            _root._saveExt.bookshelf = {active:trialActive, firstClear:true, bestTier:2, bestMs:500000,
                clears:9, lastReward:45, history:universityHistory};
            var trialResult:Object = PersistedSnapshot.clone(trialActive);
            trialResult.outcome = "victory"; trialResult.elapsedMs = 12000;
            trialResult.leeLoadout=["","basic","rush","strongRush","a1","a2","","hop","","","",""];
            result = BookshelfPanelService.execute("commit", {v:1,token:token,kind:"settle",target:trialActive.slot,snapshot:{ext:{bookRun:trialResult}}});
            check(result.phase == "save_pending" && _root.技能点数 == 100 && _root.__bookEffects.length == 0,
                "Lee trial uses the durable receipt transaction without an SP asset effect");
            check(result.lastTrialRecord == null && result.pendingBookId == "lee-trial",
                "unconfirmed trial result remains hidden behind the original operation");
            result = prepared(token);
            check(result.phase == "applied" && result.lastTrialRecord.bookId == "lee-trial"
                    && result.lastTrialRecord.sp == 0 && result.lastTrialRecord.debug === true,
                "trial result keeps its book identity and zero-reward receipt");
            check(_root._saveExt.bookshelf.leeLoadout[7]=="hop" && _root._saveExt.bookshelf.leeLoadout!==trialResult.leeLoadout,"confirmed result persists a copied Lee preference for future runs");
            check(result.records.bestMs == 500000 && result.records.clears == 9
                    && result.records.history.length == 1 && result.records.history[0].runId == "campus_kept"
                    && result.lastReward == 45,
                "trial settlement preserves the university record and reward history");
            check(_root._saveExt.bookshelf.active == null && _root._saveExt.bookshelf.lastRun == trialActive.slot,
                "trial consumes the shared entry credential and keeps the exact cleanup identity");
            setup(); token = open(); _root._saveExt.bookshelf = {active:trialActive};
            trialResult.bookId = "repair-campus";
            check(BookshelfPanelService.execute("commit", {v:1,token:token,kind:"settle",target:trialActive.slot,snapshot:{ext:{bookRun:trialResult}}}).error == "invalid_target"
                    && _root.技能点数 == 100 && _root.__bookEffects.length == 0,
                "a trial result cannot be relabeled as a rewarded university run");
            setup(); token=open();
            var cf6Active:Object={slot:"bookrun_cf6_fixture",originSlot:"book_fixture_a",seed:37,bookId:"cf6-sting",routeId:"historical",outcome:"active"};
            _root._saveExt.bookshelf={active:cf6Active,firstClear:true,bestMs:500000,clears:9,lastReward:45,history:universityHistory};
            var cf6Result:Object=PersistedSnapshot.clone(cf6Active);cf6Result.outcome="victory";cf6Result.elapsedMs=15000;
            var wrongRoute:Object=PersistedSnapshot.clone(cf6Result);wrongRoute.routeId="plan61";
            check(BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:cf6Active.slot,snapshot:{ext:{bookRun:wrongRoute}}}).error=="invalid_target",
                "CF6 cross-route settlement rejects before durable mutation");
            result=BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:cf6Active.slot,snapshot:{ext:{bookRun:cf6Result}}});
            check(result.phase=="save_pending" && _root.技能点数==100 && _root.__bookEffects.length==0,"CF6 uses durable zero-SP settlement");
            check(result.cf6Records==undefined,"unconfirmed first CF6 history remains absent from the public snapshot");
            result=prepared(token);
            var cf6History:Object=_root._saveExt.bookshelf.routes["cf6-sting.historical"];
            check(result.phase=="applied" && cf6History.firstClear===true && cf6History.clears==1 && cf6History.bestMs==15000,
                "CF6 zero-reward victory still increments its own clear record");
            check(result.records.bestMs==500000 && result.records.clears==9 && result.lastReward==45
                && result.records.history[0].runId=="campus_kept","CF6 settlement preserves campus record and last reward");
            check(cf6History.history.length==1 && cf6History.history[0].routeId=="historical" && cf6History.history[0].sp==0,
                "CF6 record retains historical route identity");
            check(result.cf6Records.bestMs==15000 && result.cf6Records.clears==1 && result.cf6Records.history.length==1,
                "confirmed CF6 record has its own public summary");
            var publicCf6:Object=result.cf6Records.history[0],publicKeys:Number=0;
            for (var publicKey:String in publicCf6) publicKeys++;
            check(publicKeys==8 && publicCf6.routeId==undefined && publicCf6.bookId=="cf6-sting",
                "public CF6 history exposes exactly the eight existing result keys");
            publicCf6.outcome="mutated";
            check(cf6History.history[0].outcome=="victory","public CF6 history is detached from durable route authority");
            BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:cf6Active.slot,snapshot:{ext:{bookRun:cf6Result}}});
            check(cf6History.clears==1 && cf6History.history.length==1,"CF6 exact duplicate settlement cannot increment again");
            token=open();
            check(BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:cf6Active.slot,snapshot:{ext:{bookRun:cf6Result}}}).error=="invalid_target",
                "CF6 late result after credential retirement is rejected");
            setup(); token=open();
            _root._saveExt.bookshelf={bestMs:123,clears:8,history:universityHistory};
            result=BookshelfPanelService.execute("snapshot",{v:1,token:token});
            check(result.cf6Records==undefined && result.records.bestMs==123,"missing CF6 history does not borrow the campus record");
            _root._saveExt.bookshelf.routes={};
            var malformedCf6:Object={bestMs:0,clears:0,history:[]};
            _root._saveExt.bookshelf.routes["cf6-sting.historical"]=malformedCf6;
            var foreignCf6:Object=PersistedSnapshot.clone(cf6History.history[0]);foreignCf6.routeId="plan61";
            var campusCf6:Object=PersistedSnapshot.clone(cf6History.history[0]);campusCf6.bookId="repair-campus";
            malformedCf6.history=[foreignCf6,campusCf6];
            result=BookshelfPanelService.execute("snapshot",{v:1,token:token});
            check(result.cf6Records.history.length==0,"CF6 projection rejects foreign route and campus history without fabricating replacements");
            var recoveredAbandon:Object=PersistedSnapshot.clone(cf6History.history[0]);
            recoveredAbandon.runId="bookrun_cf6_recovered_abandon";recoveredAbandon.outcome="abandoned";recoveredAbandon.reason="recovery_abandoned";recoveredAbandon.sp=0;
            var forgedRecoveredVictory:Object=PersistedSnapshot.clone(recoveredAbandon);
            forgedRecoveredVictory.runId="bookrun_cf6_recovered_bad";forgedRecoveredVictory.outcome="victory";
            malformedCf6.history=[recoveredAbandon,forgedRecoveredVictory];
            result=BookshelfPanelService.execute("snapshot",{v:1,token:token});
            check(result.cf6Records.history.length==1 && result.cf6Records.history[0].runId=="bookrun_cf6_recovered_abandon"
                && result.cf6Records.history[0].reason=="recovery_abandoned" && result.cf6Records.history[0].outcome=="abandoned",
                "CF6 projection admits recovery_abandoned only for zero-SP abandoned rows");
            malformedCf6.bestMs=Number.NaN;
            result=BookshelfPanelService.execute("snapshot",{v:1,token:token});
            check(result.cf6Records==undefined,"damaged CF6 summary is omitted instead of sending NaN or campus fallback");
            setup();token=open();
            var type61Active:Object=PersistedSnapshot.clone(cf6Active);type61Active.routeId="type61";type61Active.slot="bookrun_type61_fixture";
            _root._saveExt.bookshelf={active:type61Active,routes:{}};
            _root._saveExt.bookshelf.routes["cf6-sting.historical"]=PersistedSnapshot.clone(cf6History);
            var type61Result:Object=PersistedSnapshot.clone(type61Active);type61Result.outcome="victory";type61Result.elapsedMs=9000;
            wrongRoute=PersistedSnapshot.clone(type61Result);wrongRoute.routeId="historical";
            check(BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:type61Active.slot,snapshot:{ext:{bookRun:wrongRoute}}}).error=="invalid_target",
                "a recognized historical route still cannot settle a Type61 credential");
            result=BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:type61Active.slot,snapshot:{ext:{bookRun:type61Result}}});
            check(result.phase=="save_pending" && result.cf6Type61Records==undefined && result.cf6Records.bestMs==15000,
                "unknown Type61 settlement keeps its new record hidden and historical summary intact");
            result=prepared(token);
            check(result.phase=="applied" && result.cf6Type61Records.bestMs==9000 && result.cf6Records.bestMs==15000,
                "confirmed Type61 and historical summaries are separate");
            var type61History:Object=_root._saveExt.bookshelf.routes["cf6-sting.type61"];
            check(type61History.history[0].routeId==="type61" && type61History.clears===1 && _root.技能点数===100,
                "Type61 keeps durable route identity with no original-character SP gain");
            BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:type61Active.slot,snapshot:{ext:{bookRun:type61Result}}});
            check(type61History.clears===1 && _root._saveExt.bookshelf.routes["cf6-sting.historical"].clears===1,
                "duplicate Type61 settlement changes neither route record");
            for (var routeTest:Number=0;routeTest<2;routeTest++) {
                setup(); token=open();
                var which:String=routeTest==0 ? "historical" : "type61";
                var replayOwner:Object=PersistedSnapshot.clone(cf6Active);
                replayOwner.slot="bookrun_reload_fixture_"+routeTest;replayOwner.routeId=which;replayOwner.reloaded=true;
                var lanes:Object={};lanes["cf6-sting."+which]={bestMs:19000,clears:2,history:[]};
                _root._saveExt.bookshelf={active:replayOwner,routes:lanes};
                var replayResult:Object=PersistedSnapshot.clone(replayOwner);
                delete replayResult.reloaded;
                replayResult.outcome="victory";replayResult.elapsedMs=6000;
                result=BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:replayOwner.slot,snapshot:{ext:{bookRun:replayResult}}});
                check(result.phase==="save_pending" && _root.技能点数===100,"reload scoring waits for durable zero SP "+which);
                result=prepared(token);
                var normalLane:Object=routeTest==0 ? result.cf6Records : result.cf6Type61Records;
                var reloadLane:Object=routeTest==0 ? result.cf6ReloadRecords : result.cf6Type61ReloadRecords;
                check(normalLane.bestMs===19000 && normalLane.clears===2 && normalLane.history.length===0,"original ranking survives rewind "+which);
                check(reloadLane.bestMs===6000 && reloadLane.clears===1 && reloadLane.history[0].runId===replayOwner.slot,"origin-owned reload lane "+which);
                BookshelfPanelService.execute("commit",{v:1,token:token,kind:"settle",target:replayOwner.slot,snapshot:{ext:{bookRun:replayResult}}});
                check(_root._saveExt.bookshelf.routes["cf6-sting."+which].reloaded.history.length===1 && _root._saveExt.bookshelf.active==null,"single explicit settlement "+which);
            }
            testDirectStageReturn();
            testReturnUiWaitsForCurtain();
            testContextArrivalWaitsForCurtain();
            testDeferredHandoff();
            testDirectBookEntry();
        } finally {
            saveClass.getInstance = oldGet; stageClass.canNavigateAwayFromStage = oldNav;
            rewardClass.peek=oldPeek;
            rewardClass.hasPendingCompletion=oldPending;
            assetClass.current = oldCurrent; assetClass.recordEffect = oldEffect; rewardClass.begin = oldBegin; rewardClass.end = oldEnd;
            BookshelfPanelService._resetForTests();
            releaseFixtureCamera();
            if (_root.gameworld != undefined) _root.gameworld.removeMovieClip();
        }
        trace("BookshelfPanelServiceTest Tests Passed: " + passed);
        trace("BookshelfPanelServiceTest Tests Failed: " + failed);
    }
    public static function fixtureSave():Object { return fake; }
}
