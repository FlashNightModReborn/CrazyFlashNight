import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.ui.PanelRequestEnvelope;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.gesh.object.PersistedSnapshot;
import org.flashNight.arki.item.RewardStashService;
import org.flashNight.arki.item.PlayerAssetTransaction;
import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.scene.StageReturnFlow;

/** 书架会话与覆盖过场中的角色权威切换。Web 不持有存档正文或奖励数值。 */
class org.flashNight.arki.ui.BookshelfPanelService {
    private static var _installed:Boolean = false;
    private static var _seq:Number = 0;
    private static var _active:Object;
    private static var _records:Object = {};
    private static var _order:Array = [];
    private static var _job:Object;
    private static var _lastAccepted:Object;
    private static var _arrivalOpen:Object;
    private static var _json:LiteJSON;

    public static function install():Void {
        if (_installed) return;
        _installed = true;
        _root.gameCommands["openBookshelfForAgent"] = function():Boolean { return org.flashNight.arki.ui.BookshelfPanelService.openForAgent(); };
        _root.gameCommands["openBookshelf"] = function(p) { org.flashNight.arki.ui.BookshelfPanelService.openPanel(); };
        _root.gameCommands["cf6CheckpointReceipt"] = function(p:Object):Void { org.flashNight.arki.scene.Cf6CheckpointService.receipt(p); };
        _root.gameCommands["bookshelfSnapshot"] = function(p) { org.flashNight.arki.ui.BookshelfPanelService.handle("snapshot", p); };
        _root.gameCommands["bookshelfCommit"] = function(p) { org.flashNight.arki.ui.BookshelfPanelService.handle("commit", p); };
        _root.gameCommands["bookshelfQuery"] = function(p) { org.flashNight.arki.ui.BookshelfPanelService.handle("query", p); };
        _root.gameCommands["intelligenceLeeStory"] = function(p:Object):Void {
            var result:Object = org.flashNight.arki.ui.BookshelfPanelService.openLeeStory(p);
            result.task="intelligence_response"; result.callId=p.callId;
            _root.UI系统.商城WebView.sendResponse(result);
        };
        _root.gameCommands["intelligenceCowboyTest"] = function(p:Object):Void {
            var result:Object = org.flashNight.arki.ui.BookshelfPanelService.openCowboyTest(p);
            result.task="intelligence_response"; result.callId=p.callId;
            _root.UI系统.商城WebView.sendResponse(result);
        };
        EventBus.getInstance().subscribe("SceneReady", onSceneReady, null);
        EventBus.getInstance().subscribe("SceneTransitionCancelled", onTransitionCancelled, null);
        org.flashNight.arki.scene.BookRunService.install();
        org.flashNight.arki.scene.BookDefinition.load();
        org.flashNight.arki.scene.BookDefinition.load("cf6-sting","historical");
        org.flashNight.arki.scene.BookDefinition.load("cf6-sting","type61");
        org.flashNight.arki.scene.LeeTrialDefinition.load();
        org.flashNight.arki.scene.CowboyTestDefinition.load();
    }
    public static function openForAgent():Boolean {
        var slot:String=String(_root.savePath);
        if (slot.indexOf("cf7_agent_") != 0 || _root._saveExt.bookRun != null || !canSwitch()) return false;
        return openPanel();
    }
    /** 第一防线任务板的独立招募能力；草案身份和续局凭据都绑定当前原角色。 */
    public static function wastelandBrief():Object {
        org.flashNight.arki.scene.WastelandRecruitDefinition.load();
        var r:Object = _active;
        if (r == null || !same(r) || r.phase != "editing") r = newSession();
        r.wastelandEntry = true;
        var config:Object = org.flashNight.arki.scene.WastelandRecruitDefinition.get();
        var pending:Object = _root._saveExt.wastelandRecruit.active;
        var resume:Boolean = org.flashNight.arki.scene.WastelandRecruitService.isBook(pending.bookId)
            && pending.originSlot === String(_root.savePath) && pending.outcome == "active";
        var career:Object = _root._saveExt.wastelandRecruit.career;
        if (resume) {
            r.wastelandResume = PersistedSnapshot.cloneData(pending);
            r.wastelandCareer = null;
        } else if (career != null) {
            r.wastelandCareer = PersistedSnapshot.cloneData(career);
            r.wastelandDraft = PersistedSnapshot.cloneData(career.actor);
        } else if (r.wastelandDraft == null) {
            r.wastelandSeed = 1 + Math.floor(Math.random() * 2147483645);
            r.wastelandDraft = org.flashNight.arki.scene.WastelandRecruitRules.draft(r.wastelandSeed);
            r.wastelandCareer = null;
        }
        var briefActor:Object = resume ? PersistedSnapshot.cloneData(pending.actor) : PersistedSnapshot.cloneData(r.wastelandDraft);
        org.flashNight.arki.scene.WastelandRecruitRules.ensureSkillState(briefActor);
        var quickKeys:Array = [];
        for (var quickSlot:Number = 1; quickSlot <= 12; quickSlot++) {
            var keyLabel:String = typeof _root.keyshow == "function" ? String(_root.keyshow(Number(_root["快捷技能栏键" + quickSlot])) || "") : String(quickSlot);
            quickKeys.push({slot:quickSlot, label:keyLabel});
        }
        return {success:true, token:r.token, canSwitch:canSwitch() && _job == null,
            ready:config != null, resume:resume, runSlot:resume ? String(pending.slot) : "",
            route:resume ? PersistedSnapshot.cloneData(pending.route) : [],
            nextMapIndex:resume ? Number(pending.nextMapIndex || 0) : 0,
            actor:briefActor, skills:org.flashNight.arki.scene.WastelandRecruitService.recruitSkills(briefActor),
            quickSkills:briefActor.quickSkills.slice(), quickKeys:quickKeys,
            career:career != null, recruitFee:career == null ? 1000 : 0, money:Number(_root.金钱),
            prices:org.flashNight.arki.scene.WastelandRecruitService.recruitPrices(),
            starts:config == null ? [] : PersistedSnapshot.cloneData(config.starts),
            maps:config == null ? [] : PersistedSnapshot.cloneData(config.maps), routeLength:6, levelCap:20};
    }
    public static function openPanel():Boolean {
        org.flashNight.arki.scene.BookDefinition.load();
        org.flashNight.arki.scene.BookDefinition.load("cf6-sting","historical");
        org.flashNight.arki.scene.BookDefinition.load("cf6-sting","type61");
        org.flashNight.arki.scene.LeeTrialDefinition.load();
        org.flashNight.arki.scene.CowboyTestDefinition.load();
        if (org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()) return false;
        if (_root.gameworld == undefined || typeof _root.server.sendSocketMessage != "function") return false;
        if (_active != null && _active.phase == "editing") _active.phase = "expired";
        var r:Object = newSession();
        var extras:Array = [{name:"token", value:r.token}];
        if (_root._saveExt.bookRun.bookId === "lee-trial")
            extras.push({name:"view", value:"lee-result"});
        return _root.server.sendSocketMessage(PanelRequestEnvelope.build("bookshelf", "world_bookshelf", [], extras)) !== false;
    }
    /** 阅读资格取当前角色的情报与生效被动；页面传来的等级或解锁标志没有权威。 */
    public static function leeStoryUnlocked(root:Object):Boolean {
        var skill:Object=root.主角被动技能.解密;
        var intel:Object=root.收集品栏.情报;
        if(skill.启用 !== true || !(Number(skill.等级)>=5) || typeof intel.toObject!="function") return false;
        return Number(intel.toObject()["黑龙令"])>=4;
    }
    public static function openLeeStory(p:Object):Object {
        org.flashNight.arki.scene.LeeTrialDefinition.load();
        if(p.itemName!=="黑龙令" || p.pageKey!=="5") return {success:false,error:"invalid_payload"};
        // 只签发/找回能力，不打开面板、不写档。已发出的出发或整理仍用旧 token 核对，不能另开一局。
        if (_active.leeEntry === true && ((_active.kind === "play" && _active.target === "lee-trial")
                || (_active.kind === "settle" && String(_active.target).indexOf("bookrun_") == 0)))
            return {success:true, token:_active.token};
        if(!leeStoryUnlocked(_root) || _root._saveExt.bookRun!=null)
            return {success:false,error:"locked"};
        if(_root._saveExt.bookshelf.active!=null && _root._saveExt.bookshelf.active.bookId!=="lee-trial")
            return {success:false,error:"other_run_active"};
        if(!canSwitch() || _root.gameworld==undefined) return {success:false,error:"busy"};
        var r:Object=_active;
        if(r==null || !same(r) || r.phase!="editing" || r.leeEntry!==true) r=newSession();
        r.leeEntry=true;
        return {success:true, token:r.token};
    }
    public static function openCowboyTest(p:Object):Object {
        org.flashNight.arki.scene.CowboyTestDefinition.load();
        if (p.itemName !== "牛仔的笔记本" || p.pageKey !== "1") return {success:false, error:"invalid_payload"};
        if (_active.cowboyEntry === true && ((_active.kind === "play" && _active.target === "cowboy-test")
                || (_active.kind === "settle" && String(_active.target).indexOf("bookrun_") == 0)))
            return {success:true, token:_active.token};
        if (_root._saveExt.bookRun != null)
            return {success:false, error:"locked"};
        if (_root._saveExt.bookshelf.active != null && _root._saveExt.bookshelf.active.bookId !== "cowboy-test")
            return {success:false, error:"other_run_active"};
        if (!canSwitch() || _root.gameworld == undefined) return {success:false, error:"busy"};
        var r:Object = _active;
        if (r == null || !same(r) || r.phase != "editing" || r.cowboyEntry !== true) r = newSession();
        r.cowboyEntry = true;
        return {success:true, token:r.token};
    }
    private static function newSession():Object {
        var r:Object = {token:"bookshelf." + new Date().getTime() + "." + getTimer() + "." + (++_seq), phase:"editing",
            slot:String(_root.savePath), owner:StageReturnFlow.worldIdentity(_root.gameworld), slots:[]};
        _active = r; _records[r.token] = r; _order.push(r.token);
        if (_order.length > 32) { var oldest:String = String(_order.shift()); if (_records[oldest] !== _job && _records[oldest] !== _lastAccepted) delete _records[oldest]; }
        return r;
    }
    public static function handle(cmd:String, p:Object):Void {
        var result:Object = execute(cmd, p);
        if (cmd == "commit" && result.phase == "save_pending" && _job === _records[p.token]
                && _job != null && _job.reply == null) {
            _job.reply = Number(p.callId);
            return;
        }
        send(result,Number(p.callId));
    }
    private static function reply(r:Object):Void {
        if (r.reply == null) return;
        var call:Number = r.reply;
        r.reply = null;
        send(project(r,"commit"),call);
    }
    private static function send(result:Object,call:Number):Void {
        result.task = "bookshelf_response"; result.callId = call;
        if (_json == undefined) _json = new LiteJSON();
        _root.server.sendSocketMessage(_json.stringifySafe(result));
    }
    private static function same(r:Object):Boolean {
        return r.slot === String(_root.savePath) && r.owner === StageReturnFlow.worldIdentity(_root.gameworld);
    }
    public static function execute(cmd:String, p:Object):Object {
        var token:String = typeof p.token == "string" ? p.token : "";
        if (p == null || p.v !== 1 || (cmd != "snapshot" && cmd != "commit" && cmd != "query")) return fail(cmd, token, "invalid_payload");
        if (!validPayload(cmd, p) || token == "") return fail(cmd, token, "invalid_payload");
        var r:Object = _records[token];
        if (r == null) return fail(cmd, token, "stale_token");
        // During a protected write a query may only read its in-flight job.
        // Do not expire a token, reconcile outcomes or create a successor here.
        if (cmd == "query") {
            var save:SaveManager = SaveManager.getInstance();
            if (save.hasProtectedCommit() || save.hasRewardCommitPending()) {
                if (r !== _job || (r.phase != "save_pending" && r.phase != "switching")
                    || (p.reconcileKind != undefined && (p.reconcileKind !== r.kind || p.reconcileTarget !== r.target))
                    || (p.reconcileTarget != undefined && p.reconcileKind == undefined)) return fail(cmd, token, "busy");
                return project(r, cmd);
            }
        }
        if (r.phase == "editing" && (!same(r) || r !== _active)) r.phase = "expired";
        if (cmd == "snapshot" && r !== _active) return fail(cmd, token, "stale_token");
        if (cmd == "query") {
            // Host 对账未获准写入的操作时先退休令牌，迟到 commit 不能在否定回执之后生效。
            if (typeof p.reconcileKind == "string" && typeof p.reconcileTarget == "string" && (r.phase == "editing" || (r.phase == "expired" && r.kind == undefined))) {
                r.kind = p.reconcileKind; r.target = p.reconcileTarget;
                r.phase = "expired"; r.error = "not_executed";
            }
            org.flashNight.arki.scene.BookRunService.reconcileOutcome();
            completeRetainedReturn(r);
            return project(r, cmd);
        }
        if (r.phase != "editing") {
            if (cmd == "commit" && r.phase == "expired" && r.kind == undefined) {
                // 未接纳的旧场景会话返回 exact 否定回执，不把安全拒绝误报为未知写。
                r.kind = p.kind; r.target = p.target; r.error = "not_executed";
            }
            if (cmd == "commit" && (r.kind !== p.kind || r.target !== p.target)) return fail(cmd, token, "token_conflict");
            return project(r, cmd);
        }
        if (!same(r) || r !== _active) { r.phase = "expired"; return project(r, cmd); }
        if (cmd == "snapshot") { if (p.slots instanceof Array) r.slots = p.slots; return project(r, cmd); }
        if (_job != null || !canSwitch()) return fail(cmd, token, "busy");
        var kind:String = p.kind;
        var run:Object = _root._saveExt.bookRun;
        var feature:Object = _root._saveExt.bookshelf;
        var recruitFeature:Object = _root._saveExt.wastelandRecruit;
        if (kind == "play") {
            if ((!org.flashNight.arki.scene.BookDefinition.supportsTarget(p.target) && p.target !== "lee-trial" && p.target !== "cowboy-test")
                    || typeof p.runSlot != "string" || p.runSlot.indexOf("bookrun_") != 0) return fail(cmd, token, "invalid_target");
            var trial:Boolean = p.target === "lee-trial";
            var cowboyTest:Boolean = p.target === "cowboy-test";
            var bookId:String=org.flashNight.arki.scene.BookDefinition.bookForTarget(p.target);
            var routeId:String=org.flashNight.arki.scene.BookDefinition.routeForTarget(p.target);
            if (trial ? !org.flashNight.arki.scene.LeeTrialDefinition.ready()
                    : cowboyTest ? !org.flashNight.arki.scene.CowboyTestDefinition.ready()
                    : !org.flashNight.arki.scene.BookDefinition.ready(bookId,routeId)) {
                if (trial) org.flashNight.arki.scene.LeeTrialDefinition.load();
                else if (cowboyTest) org.flashNight.arki.scene.CowboyTestDefinition.load();
                else org.flashNight.arki.scene.BookDefinition.load(bookId,routeId);
                return fail(cmd, token, "config_unavailable");
            }
            var recruit:Boolean = org.flashNight.arki.scene.WastelandRecruitService.isBook(bookId);
            if ((recruit ? r.wastelandEntry !== true || r.wastelandDraft == null
                    : trial ? r.leeEntry !== true || !leeStoryUnlocked(_root)
                    : cowboyTest ? r.cowboyEntry !== true
                    : !unlocked())
                    || run != null || (recruit ? recruitFeature.active != null : feature.active != null)) return fail(cmd, token, "locked");
            if (recruit) {
                r.run = org.flashNight.arki.scene.WastelandRecruitRules.createRun(p.route, p.runSlot, r.slot,
                    new Date().getTime(), r.wastelandSeed, r.wastelandCareer);
                if (r.run == null) return fail(cmd, token, "invalid_route");
                if (p.loadout == undefined) p.loadout = [];
                if (!org.flashNight.arki.scene.WastelandRecruitService.validLoadout(p.loadout)) return fail(cmd, token, "invalid_loadout");
                r.run.loadout = PersistedSnapshot.cloneData(p.loadout);
                var skillPlan:Object = org.flashNight.arki.scene.WastelandRecruitService.planSkills(r.run.actor, p.skills, p.quickSkills);
                if (!skillPlan.success) return fail(cmd, token, String(skillPlan.error));
                r.run.actor.skills = PersistedSnapshot.cloneData(skillPlan.skills);
                r.run.actor.quickSkills = PersistedSnapshot.cloneData(skillPlan.quickSkills);
                r.entryCost = org.flashNight.arki.scene.WastelandRecruitService.loadoutCost(r.run, r.wastelandCareer == null) + Number(skillPlan.cost);
                if (!isFinite(r.entryCost) || Number(_root.金钱) < r.entryCost) return fail(cmd, token, "insufficient_gold");
            } else {
                r.run = {v:1, bookId:bookId, slot:p.runSlot, originSlot:r.slot,
                    seed:1 + Math.floor(Math.random() * 2147483645), startedAt:new Date().getTime(), outcome:"active"};
            }
            if (bookId === "cf6-sting") r.run.routeId = routeId;
            if (trial) {
                r.run.debug = true;
                r.run.leeLoadout = org.flashNight.arki.skill.LeeSkillLoadout.copySlots(feature.leeLoadout);
            } else if (cowboyTest) {
                r.run.debug = true;
            }
            r.destination = p.runSlot;
        } else if (kind == "checkpoint") {
            var savedRun:Object=p.snapshot.ext.bookRun;
            if (r.wastelandEntry === true) {
                if (run != null || r.wastelandResume == null
                        || recruitFeature.active.originSlot !== r.slot || p.runSlot !== recruitFeature.active.slot
                        || p.target !== recruitFeature.active.slot || savedRun == null
                        || !org.flashNight.arki.scene.WastelandRecruitRules.sameRun(r.wastelandResume, recruitFeature.active)) return fail(cmd, token, "invalid_target");
                var checkpointRun:Object = org.flashNight.arki.scene.WastelandRecruitRules.checkpointRun(recruitFeature.active, savedRun);
                if (checkpointRun == null) return fail(cmd, token, "invalid_target");
                r.snapshot = PersistedSnapshot.cloneData(p.snapshot);
                r.run = checkpointRun;
                r.destination = p.runSlot;
            } else {
                if (run!=null || r.leeEntry===true || feature.active.originSlot!==r.slot || p.runSlot!==feature.active.slot
                        || !org.flashNight.arki.scene.Cf6CheckpointRules.sameEnrollment(feature.active,savedRun)
                        || feature.active.startedAt!==savedRun.startedAt || p.entry.mapId!==p.target) return fail(cmd,token,"invalid_target");
                var config:Object=org.flashNight.arki.scene.BookDefinition.get("cf6-sting",savedRun.routeId);
                if (config==null) return fail(cmd,token,"config_unavailable");
                if (!org.flashNight.arki.scene.Cf6CheckpointRules.validEntry(savedRun,p.entry,p.snapshot.inventory.装备栏,
                        _root.技能表对象,config)) return fail(cmd,token,"invalid_target");
                r.run=PersistedSnapshot.cloneData(savedRun);
                r.snapshot=PersistedSnapshot.cloneData(p.snapshot);
                r.entry=PersistedSnapshot.cloneData(p.entry);
                r.destination=p.runSlot;
            }
        } else if (kind == "switch") {
            if (run != null || feature.active != null || p.target == r.slot || p.snapshot == null
                || String(p.target).indexOf("bookrun_") == 0 || p.snapshot.ext.bookRun != null) return fail(cmd, token, "invalid_target");
            r.destination = p.target;
        } else if (kind == "return") {
            var returnActive:Object = org.flashNight.arki.scene.WastelandRecruitService.isBook(run.bookId)
                ? p.snapshot.ext.wastelandRecruit.active : p.snapshot.ext.bookshelf.active;
            if (run == null || run.originSlot !== p.target || returnActive.slot !== run.slot
                || returnActive.originSlot !== p.target || returnActive.bookId !== run.bookId
                || (run.bookId === "cf6-sting" && (!org.flashNight.arki.scene.BookDefinition.isCf6Route(run.routeId) || returnActive.routeId !== run.routeId))) return fail(cmd, token, "invalid_target");
            r.fromStage = StageRunSession.canReturnBookContext();
            r.result = PersistedSnapshot.clone(_root._saveExt.bookRun);
            r.destination = p.target;
        } else if (kind == "settle") {
            var recovered:Object = p.snapshot.ext.bookRun;
            var settleFeature:Object = r.wastelandEntry === true ? recruitFeature : feature;
            if (run != null || settleFeature.active.slot !== p.target || recovered.slot !== p.target
                || recovered.originSlot !== r.slot || recovered.seed !== settleFeature.active.seed
                || recovered.bookId !== settleFeature.active.bookId
                || (r.leeEntry === true && recovered.bookId !== "lee-trial")
                || (r.cowboyEntry === true && recovered.bookId !== "cowboy-test")
                || (!org.flashNight.arki.scene.BookDefinition.supports(recovered.bookId) && recovered.bookId !== "lee-trial" && recovered.bookId !== "cowboy-test")
                || (recovered.bookId === "cf6-sting" && (!org.flashNight.arki.scene.BookDefinition.isCf6Route(recovered.routeId) || recovered.routeId !== settleFeature.active.routeId))) return fail(cmd, token, "invalid_target");
            r.result = PersistedSnapshot.clone(recovered);
            r.allowAbandonOnGraduateReject = p.allowAbandonOnGraduateReject === true && r.wastelandEntry === true
                && org.flashNight.arki.scene.WastelandRecruitService.isBook(recovered.bookId);
        } else return fail(cmd, token, "invalid_payload");
        if (kind != "settle" && SaveManager.getInstance().settingsProtocolV2()) {
            if (!SaveManager.registerSettingsDestination(p.settingsAuthority, r.destination)
                    || !SaveManager.registerSettingsDestination(p.settingsRollbackAuthority, r.slot)) return fail(cmd, token, "settings_recovery_required");
        }
        r.kind = kind; r.target = p.target; _job = r; _lastAccepted = r;
        r.operation = "entry." + token;
        r.phase = "save_pending";
        if (kind == "settle") settle(r);
        else if (kind == "play" && RewardStashService.peek() == null) {
            // Establish the v2 stash before taking the fee baseline.
            if (!RewardStashService.begin("prepare."+token,{source:"bookshelf",reason:"book_prepare"},
                    null,r,prepared)) {
                if (!RewardStashService.hasPendingCompletion(r)) expire(r,"busy");
            }
            else if (RewardStashService.end("book.prepare|"+r.run.slot,{success:true},"bookshelf.prepare").error
                    != "commit_pending") expire(r,"save_failed");
        } else if (SaveManager.getInstance().checkpoint("bookshelf.prepare",{kind:"asset",
                operationId:"prepare."+token,attempt:1,context:r,done:prepared}) != "pending") expire(r,"busy");
        return project(r,cmd);
    }

    private static function expire(r:Object,error:String):Void {
        if (r !== _job) return;
        r.error=error; r.phase="expired";
        _job=null;
        reply(r);
    }

    // Cleanup may commit growth or replenish ammunition. Until the exact fade has
    // cleared the old scene, never charge, abandon a run, or mark a checkpoint read.
    private static function prepared(status:String,proof:Object,r:Object):Void {
        if (r !== _job) return;
        var sm:SaveManager=SaveManager.getInstance();
        if (status != "confirmed" || !same(r) || !sm.reserveTransfer(r.kind,r.destination,proof)) {
            expire(r,"save_failed"); return;
        }
        r.phase="switching";
        r.source=proof;
        r.fade=_root.淡出动画;
        r.frame=(r.kind=="play" || r.kind=="checkpoint") ? "wuxianguotu_1" : "房间";
        var startedFade:Boolean=false;
        try { startedFade=r.fade.淡出跳转帧(r.frame) === true; }
        catch (fadeError) { trace("[Bookshelf] fade rejected: "+fadeError); }
        if (!startedFade) { sm.endTransfer(); expire(r,"transition_rejected"); return; }
        r.identity=r.fade.__transitionProjectionIdentity;
        reply(r);
    }
    private static function onTransitionCancelled(identity:Object):Void {
        var r:Object=_job;
        if (r == null || r.phase != "switching" || r.crossed || identity == null
            || identity !== r.identity || r.adopted || r.entryPrepared || r.arrived) return;
        SaveManager.getInstance().endTransfer();
        expire(r,"transition_rejected");
    }
    private static function refreshBaseline(status:String,proof:Object,r:Object):Void {
        if (r !== _job) return;
        if (status != "confirmed" || proof.covered !== true || r.slot !== String(_root.savePath)) {
            sourceFailed(r,"save_failed"); return;
        }
        enroll(r);
    }
    private static function enroll(r:Object):Void {
        if (!(Number(_root.金钱) >= Number(r.entryCost || 0))) {
            sourceFailed(r,"insufficient_gold"); return;
        }
        if (!RewardStashService.begin(r.operation,{source:"bookshelf",reason:"book_enter",
                operationId:r.operation},null,r,sourceReady)) {
            sourceFailed(r,"busy"); return;
        }
        try {
            if (Number(r.entryCost) > 0) {
                var moneyBeforeEntry:Number = Number(_root.金钱), entryCost:Number = Number(r.entryCost);
                var entryAssetContext:Object = {source:"wasteland_recruit", reason:"recruit_entry", mergeScope:"operation"};
                try {
                    org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(_root.存档系统);
                    try { _root.金钱 = moneyBeforeEntry - entryCost; }
                    finally {
                        org.flashNight.arki.item.PlayerAssetTransaction.recordCurrencyDeltas(
                            Number(_root.金钱) - moneyBeforeEntry, 0, entryAssetContext);
                    }
                } catch (entryChargeError) {
                    org.flashNight.arki.item.RewardStashService.cancel("entry_charge_failed");
                    sourceFailed(r,"entry_charge_failed"); return;
                }
            }
            var recruit:Boolean=org.flashNight.arki.scene.WastelandRecruitService.isBook(r.run.bookId);
            if (recruit && _root._saveExt.wastelandRecruit == null) _root._saveExt.wastelandRecruit={v:1,graduates:[]};
            if (!recruit && _root._saveExt.bookshelf == null) _root._saveExt.bookshelf={};
            var feature:Object=recruit ? _root._saveExt.wastelandRecruit : _root._saveExt.bookshelf;
            if (feature.active != null) throw new Error("entry_conflict");
            feature.active=PersistedSnapshot.cloneData(r.run);
            feature.active.entryOperation=r.operation;
            feature.active.entryCost=Number(r.entryCost || 0);
            var result:Object=RewardStashService.end("book.entry|" + r.run.slot,{success:true},"bookshelf.switch");
            if (result.error != "commit_pending") sourceFailed(r,"save_failed");
        } catch (error) {
            RewardStashService.cancel("entry_charge_failed");
            sourceFailed(r,"entry_charge_failed");
        }
    }

    private static function sourceFailed(r:Object,error:String):Void {
        if (r !== _job || RewardStashService.hasPendingCompletion(r)) return;
        if (r.previousRun != null) {
            _root._saveExt.bookRun = r.previousRun;
            r.previousRun = null;
        }
        r.frame="房间";
        expire(r,error);
        completeBoundary(r,true);
    }
    private static function sourceReady(status:String,proof:Object,r:Object):Void {
        if (r !== _job) return;
        if (status != "confirmed") { sourceFailed(r,"save_failed"); return; }
        r.previousRun=null;
        var sm:SaveManager=SaveManager.getInstance();
        if (r.slot !== String(_root.savePath) || !sm.reserveTransfer(r.kind,r.destination,proof)
                || !sm.transfer(false,r,transferred)) {
            sm.endTransfer();
            restoreEnrollment(r);
        }
    }
    private static function finishReturn(r:Object):Void {
        if (r.fromStage === true) {
            // 淡出接纳后才释放旧关卡；临时战报由返回后的书籍结果替代。
            StageRunSession.dismissParallelReport(String(StageRunSession.getRunAuthority().runId));
            StageRunSession.completeReturnAttempt();
            var manager:org.flashNight.arki.scene.StageManager = org.flashNight.arki.scene.StageManager.getInstance();
            try { manager.clear(); } catch (clearError) { trace("[Bookshelf] stage cleanup failed: " + clearError); }
            // 与正规返回相同：附属清理失败不能把已接纳的过场留在战斗态。
            manager.isActive = false;
            _root.当前为战斗地图 = false;
            _root.关卡类型 = "";
            try {
                _root.关卡结束界面._visible = false;
                _root.关卡结束界面.关卡是否结束 = false;
            } catch (reportError) { trace("[Bookshelf] report projection failed: " + reportError); }
            try { _root.soundEffectManager.stopBGMForTransition(); }
            catch (bgmError) { trace("[Bookshelf] BGM transition failed: " + bgmError); }
        }
    }
    /** 旧场景已销毁。保留唯一后继，等待切换收据，子档首存成功前不放行战斗。 */
    public static function loadBoundary(frame, next:Function):Void {
        var r:Object=_job;
        if (r != null && r.next != null) return;
        if (r == null || r.phase != "switching" || r.entryPrepared === true || r.arrived === true) {
            next(frame,true); return;
        }
        if (r.crossed) return;
        if (r.fade !== _root.淡出动画 || r.identity == null || r.identity !== r.fade.__transitionProjectionIdentity
            || frame !== r.frame || r.slot !== String(_root.savePath)) {
            SaveManager.getInstance().endTransfer();
            expire(r,"context_changed"); next(frame,false); return;
        }
        r.crossed=true; r.next=next; r.fadeFrame=r.fade._currentframe;
        r.fade.stop();
        var sm:SaveManager=SaveManager.getInstance();
        sm.endTransfer();
        try {
            finishReturn(r);
            if (r.kind == "play") {
                if (sm.coversCurrent(r.source)) enroll(r);
                else if (sm.checkpoint("bookshelf.prepare",{kind:"asset",operationId:"baseline."+r.token,
                         attempt:1,context:r,done:refreshBaseline})!="pending") sourceFailed(r,"busy");
                return;
            }
            if (r.kind == "return") {
                if (_root._saveExt.bookRun.outcome === "active") {
                    r.previousRun=PersistedSnapshot.cloneData(_root._saveExt.bookRun);
                    org.flashNight.arki.scene.BookRunService.abandonIfActive();
                }
                r.result=PersistedSnapshot.cloneData(_root._saveExt.bookRun);
            }
            if (sm.checkpoint("bookshelf.switch",{kind:"transition",operationId:r.operation,
                    attempt:1,context:r,done:sourceReady})!="pending") sourceFailed(r,"busy");
        } catch (sourceError) { sourceFailed(r,"save_failed"); }
    }

    public static function boundaryPending():Boolean { return _job != null && _job.next != null; }

    private static function completeBoundary(r:Object,ready:Boolean):Void {
        var next:Function=r.next; r.next=null;
        if (typeof next != "function") return;
        var fade:Object=r.fade;
        if (fade !== _root.淡出动画 || r.identity !== fade.__transitionProjectionIdentity
                || fade._currentframe !== r.fadeFrame) return;
        try { next(r.frame,ready); }
        catch (error) {
            trace("[Bookshelf] map load failed: "+error);
            if (fade === _root.淡出动画 && fade.__transitionProjectionIdentity === r.identity)
                fade.gotoAndStop("加载失败");
            return;
        }
        if (ready && fade === _root.淡出动画 && r.identity === fade.__transitionProjectionIdentity
                && fade._currentframe === r.fadeFrame) fade.play();
    }

    private static function transferred(status:String, snapshot:Object, r:Object):Void {
        if (r !== _job) return;
        var sm:SaveManager=SaveManager.getInstance();
        if (status != "ready") { restoreEnrollment(r); return; }
        var target:Object=r.kind == "checkpoint" ? r.snapshot : snapshot;
        try {
            if (sm.replacePlayerContext(r.destination,target,r.kind == "play" ? r.run : null)) {
                r.adopted=true;
                r.snapshot=null;
                if (r.kind == "play" || r.kind == "checkpoint") {
                    if (prepareBookEntry(r)) return;
                } else {
                    sm.endTransfer();
                    if (r.kind == "return") {
                        if (r.result.bookId === "cf6-sting") r.retainedRun=true;
                        else { settle(r); return; }
                    }
                    completeBoundary(r,true); return;
                }
            }
        } catch (error) { trace("[Bookshelf] destination failed: "+error); }
        undoDestination(r);
    }

    private static function prepareBookEntry(r:Object):Boolean {
        if (r.kind == "checkpoint" && org.flashNight.arki.scene.WastelandRecruitService.isBook(r.run.bookId)) {
            if (_root._saveExt.bookRun == null
                    || !org.flashNight.arki.scene.WastelandRecruitRules.sameRun(r.run, _root._saveExt.bookRun)) return false;
        } else if (r.kind == "checkpoint" && !org.flashNight.arki.scene.Cf6CheckpointService.admit(_root._saveExt.bookRun,r.entry)) {
            return false;
        }
        if (r.kind == "checkpoint") _root._saveExt.bookRun.reloaded = true;
        r.preparingEntry = true;
        try { r.startToken=org.flashNight.arki.scene.BookRunService.prepareAtSceneBoundary(); }
        finally { r.preparingEntry=false; }
        if (!r.startToken) return false;
        return SaveManager.getInstance().checkpoint("bookshelf.switch",{kind:r.kind=="play"?"create":"transition",
            operationId:"start."+r.token,attempt:1,context:r,done:started}) == "pending";
    }

    private static function started(status:String,proof:Object,r:Object):Void {
        if (r !== _job) return;
        if (status != "confirmed") { undoDestination(r); return; }
        SaveManager.getInstance().endTransfer();
        r.wastelandResume=null;
        r.entryPrepared=true;
        completeBoundary(r,true);
    }

    private static function undoDestination(r:Object):Void {
        if (r.startToken) {
            try { org.flashNight.arki.scene.StageManager.getInstance().abortPreparedStage(r.startToken); }
            catch (abortError) { trace("[Bookshelf] aborting prepared destination: "+abortError); }
            StageRunSession.cancelStageStart(r.startToken);
            r.startToken=null;
        }
        if (!SaveManager.getInstance().transfer(true,r,restored)) failedRestore(r);
    }

    private static function restored(status:String,snapshot:Object,r:Object):Void {
        if (r !== _job) return;
        var sm:SaveManager=SaveManager.getInstance();
        var ok:Boolean=false;
        try { ok=status == "ready" && sm.replacePlayerContext(r.slot,snapshot,null); }
        catch (restoreError) { trace("[Bookshelf] origin restore failed: "+restoreError); }
        if (!ok) { failedRestore(r); return; }
        sm.endTransfer();
        restoreEnrollment(r);
    }

    private static function failedRestore(r:Object):Void {
        _root.允许存档=false;
        _root._saveRestoreError=true;
        try { expire(r,"context_load_failed"); }
        finally { completeBoundary(r,false); }
    }

    private static function restoreEnrollment(r:Object):Void {
        r.frame="房间";
        if (r.kind != "play") {
            if (r.kind=="return" && r.next!=null) {
                r.restored=true; r.adopted=true; r.phase="switching"; r.error="context_load_failed";
            } else expire(r,"transition_rejected");
            completeBoundary(r,true);
            return;
        }
        var recruit:Boolean=org.flashNight.arki.scene.WastelandRecruitService.isBook(r.run.bookId);
        var state:Object=recruit ? _root._saveExt.wastelandRecruit : _root._saveExt.bookshelf;
        var registration:Object=state.active;
        var cost:Number=Number(r.entryCost || 0);
        var operation:String="refund."+r.operation;
        if (r.slot!==String(_root.savePath) || registration.entryOperation!==r.operation
            || registration.slot!==r.run.slot || registration.entryCost!==cost
            || !RewardStashService.begin(operation,{source:"bookshelf",reason:"book_refund",
                operationId:operation},null,r,refunded)) { refunded("not_committed",null,r); return; }
        try {
            state=recruit ? _root._saveExt.wastelandRecruit : _root._saveExt.bookshelf;
            delete state.active;
            var balance:Number=Number(_root.金钱);
            _root.金钱=balance+cost;
            if (Number(_root.金钱)!==balance+cost || state.active!=null) throw new Error("refund_rejected");
            if (cost > 0) PlayerAssetTransaction.recordCurrencyDeltas(cost,0,
                {source:"bookshelf",reason:"book_refund",operationId:operation,mergeScope:"operation"});
            if (RewardStashService.end("book.refund|"+r.run.slot,{success:true,refunded:cost},
                    "bookshelf.reward").error=="commit_pending") return;
        } catch (refundError) {
            if (RewardStashService.pendingOperationId()===operation) RewardStashService.cancel("refund_failed");
        }
        refunded("not_committed",null,r);
    }
    private static function refunded(status:String,proof:Object,r:Object):Void {
        if (r !== _job || RewardStashService.hasPendingCompletion(r)) return;
        // A cold read can still verify and refund the published enrollment against
        // its previous version. Never let an unrelated save consume that evidence.
        var ok:Boolean=status=="confirmed";
        if (!ok) {
            _root.允许存档=false;
            _root._saveRestoreError=true;
        }
        expire(r,ok ? "transition_rejected" : "save_failed");
        completeBoundary(r,ok);
    }
    /** 只在同步准备窗口内授予转场中 admission；不是可由面板传入的 allow 标志。 */
    public static function isPreparingBookEntry(slot:String):Boolean {
        var r:Object = _job;
        var run:Object = _root._saveExt.bookRun;
        return r != null && (r.kind == "play" || r.kind == "checkpoint") && r.phase == "switching" && r.adopted === true
            && r.preparingEntry === true && r.entryPrepared !== true && r.arrived !== true
            && slot === String(_root.savePath) && slot === r.destination && run.slot === slot
            && run.originSlot === r.slot && run.seed === r.run.seed && run.outcome == "active"
            && run.bookId === r.run.bookId && (run.bookId !== "cf6-sting" || run.routeId === r.run.routeId)
            && _root.gameworld._parent == undefined;
    }
    private static function settle(r:Object):Void {
        try { applyRewards(r); }
        catch (error) {
            if (RewardStashService.pendingOperationId()===r.token+".reward") RewardStashService.cancel("book_reward_failed");
            rewardFailed(r,"save_failed");
        }
    }
    private static function applyRewards(r:Object):Void {
        var result:Object = r.result;
        var recruitResult:Boolean = org.flashNight.arki.scene.WastelandRecruitService.isBook(result.bookId);
        var state:Object = recruitResult ? _root._saveExt.wastelandRecruit : _root._saveExt.bookshelf;
        if (state.active.slot !== result.slot || result.originSlot !== String(_root.savePath)
            || state.active.seed !== result.seed || state.active.bookId !== result.bookId
            || (result.bookId === "cf6-sting" && (!org.flashNight.arki.scene.BookDefinition.isCf6Route(result.routeId) || state.active.routeId !== result.routeId))) { rewardFailed(r,"context_changed"); return; }
        if (recruitResult && result.graduate === true) {
            var gradDef:Object = org.flashNight.arki.scene.WastelandRecruitService.graduateDefinition(result);
            var canAcceptGrad:Boolean = gradDef != null
                && org.flashNight.arki.scene.WastelandRecruitService.canAcceptGraduate(state, gradDef);
            if (!canAcceptGrad) {
                if (r.allowAbandonOnGraduateReject === true) {
                    // 结束本次招募遇到 64 毕业上限或非法毕业定义时转强制放弃：零奖励、零毕业、零战利品，释放 active 锁。
                    result.outcome = "abandoned";
                    result.graduate = false;
                    delete result.graduateLevel;
                    delete result.lootItems;
                    result.lootMoney = 0;
                    r.forcedAbandon = true;
                } else {
                    rewardFailed(r, gradDef == null ? "graduate_invalid" : "graduate_rejected");
                    return;
                }
            }
        }
        r.waitFor = "reward"; r.phase = "save_pending";
        r.previousFeature = PersistedSnapshot.clone(state);
        if (!RewardStashService.begin(r.token + ".reward", {source:"level_reward", reason:"book_reward",
                operationId:"book.reward." + result.slot, mergeScope:"operation"}, null, r, rewardDone)) {
            rewardFailed(r,"busy"); return;
        }
        state = recruitResult ? _root._saveExt.wastelandRecruit : _root._saveExt.bookshelf;
        if (recruitResult && result.graduate === true
                && !org.flashNight.arki.scene.WastelandRecruitService.settleGraduate(result)) {
            if (r.allowAbandonOnGraduateReject === true) {
                result.outcome = "abandoned";
                result.graduate = false;
                delete result.graduateLevel;
                delete result.lootItems;
                result.lootMoney = 0;
                r.forcedAbandon = true;
            } else {
                org.flashNight.arki.item.RewardStashService.cancel("graduate_rejected");
                rewardFailed(r,"graduate_rejected"); return;
            }
        }
        var trial:Boolean = result.bookId === "lee-trial" || result.bookId === "cowboy-test";
        var recordState:Object=state;
        if (result.bookId === "cf6-sting") {
            if (state.routes == null) state.routes={};
            var recordKey:String="cf6-sting."+result.routeId;
            if (state.routes[recordKey] == null) state.routes[recordKey]={};
            recordState=state.routes[recordKey];
            if (result.reloaded===true || state.active.reloaded===true) {
                if (recordState.reloaded==null) recordState.reloaded={};
                recordState=recordState.reloaded;
            }
        }
        var quote:Object = trial ? {sp:0, reason:"debug"} : org.flashNight.arki.scene.BookRunRules.reward(result, recordState);
        var record:Object = org.flashNight.arki.scene.BookRunRules.resultRecord(result, quote, new Date().getTime());
        if (result.bookId === "cf6-sting") record.routeId = String(result.routeId);
        if (trial) {
            record.debug = true;
            state.lastTrialRecord = record;
            state.leeLoadout = org.flashNight.arki.skill.LeeSkillLoadout.copySlots(result.leeLoadout);
        } else {
            _root.技能点数 += quote.sp;
            recordState.firstClear = quote.firstClear; recordState.bestTier = quote.bestTier;
            recordState.bestMs = quote.bestMs;
            recordState.clears = Number(recordState.clears || 0) + (result.bookId === "cf6-sting" ? (quote.reason === "clear" ? 1 : 0) : (quote.sp > 0 ? 1 : 0));
            recordState.lastReward = quote.sp;
            var history:Array = [record];
            if (recordState.history instanceof Array) {
                for (var h:Number = 0; h < recordState.history.length && history.length < 20; h++) {
                    if (recordState.history[h].runId !== result.slot) history.push(recordState.history[h]);
                }
            }
            recordState.history = history;
        }
        if (recruitResult) {
            if (result.outcome == "victory" && Number(result.actor.level) < 20) {
                org.flashNight.arki.scene.WastelandRecruitService.captureCareer(result);
            } else {
                delete state.career;
            }
            if (result.outcome == "victory") {
                var lootContext:Object = {source:"wasteland_recruit", reason:"sortie_reward", operationId:"book.reward." + result.slot, mergeScope:"operation"};
                if (Number(result.lootMoney) > 0 && !org.flashNight.arki.item.ItemUtil.acquire([{name:"金币", value:Number(result.lootMoney)}], lootContext)) {
                    org.flashNight.arki.item.RewardStashService.cancel("loot_transfer_failed"); rewardFailed(r,"loot_transfer_failed"); return;
                }
                if (result.lootItems instanceof Array && result.lootItems.length > 0
                        && !org.flashNight.arki.item.RewardStashService.admit(result.lootItems, true, true, lootContext, null)) {
                    org.flashNight.arki.item.RewardStashService.cancel("loot_transfer_failed"); rewardFailed(r,"loot_transfer_failed"); return;
                }
            }
        }
        state.lastRun = result.slot; state.active = null;
        // 与 SP 和领取凭据一起提交；失败/未知保存不会提前播报到账。
        if (quote.sp > 0) PlayerAssetTransaction.recordEffect("gain", "skillpoint", "技能点", quote.sp,
            {source:"level_reward", reason:"book_reward", operationId:"book.reward." + result.slot, mergeScope:"operation"});
        r.reward = quote.sp;
        if (RewardStashService.end("book.reward|" + result.slot, {success:true, sp:quote.sp},
                "bookshelf.reward").error != "commit_pending") rewardFailed(r,"save_failed");
    }
    private static function rewardFailed(r:Object,error:String):Void {
        if (r !== _job || RewardStashService.hasPendingCompletion(r)) return;
        if (r.kind == "return" && r.adopted === true) {
            // 原角色已接纳。保留尚未结算的子档，返回后只能由新意图重试。
            r.rewardFailed=true; r.phase="switching"; r.error=error;
            completeBoundary(r,true);
        } else expire(r,error);
    }
    private static function rewardDone(status:String,proof:Object,r:Object):Void {
        if (r !== _job) return;
        if (status != "confirmed") { rewardFailed(r,"save_failed"); return; }
        r.rewardSaved=true;
        if (r.adopted === true) {
            r.phase="switching";
            completeBoundary(r,true);
        } else {
            r.phase="applied"; _job=null;
            reply(r);
        }
    }
    private static function completeRetainedReturn(r:Object):Void {
        if (r !== _job || r.kind != "return" || (r.rewardSaved !== true && r.retainedRun !== true && r.restored !== true && r.rewardFailed !== true) || r.arrived !== true
            || (r.restored === true ? r.slot : r.destination) !== String(_root.savePath) || r.arrivalOwner !== StageReturnFlow.worldIdentity(_root.gameworld)
            || org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()
            || _root.淡出动画.__returnFadeActive === true || _root.场景转换中 === true) return;
        r.phase = (r.restored === true || r.rewardFailed === true) ? "expired" : "applied"; _job = null;
    }
    private static function onSceneReady(world:Object, token:String, identity:Object):Void {
        if (world !== _root.gameworld || identity == null || identity !== StageReturnFlow.worldIdentity(world)) return;
        var r:Object = _job;
        if (r != null && r.adopted === true && (r.restored === true ? r.slot : r.destination) === String(_root.savePath)) {
            r.arrived = true; r.arrivalOwner = identity;
            if (r.kind != "return") { r.phase = "applied"; _job = null; }
            // 返回书中挑战保留原 Web 实例，查询到终态后签发原角色的新能力。
            if (r.kind == "switch") {
                _arrivalOpen = {slot:String(_root.savePath), owner:identity};
                _root.帧计时器.添加单次任务(openAfterArrival, 1);
            }
        }
    }
    private static function openAfterArrival():Void {
        var context:Object = _arrivalOpen;
        if (context == null) return;
        if (context.slot !== String(_root.savePath) || context.owner !== StageReturnFlow.worldIdentity(_root.gameworld)) {
            _arrivalOpen = null; return;
        }
        // 换回原角色和常驻换档也必须等真实揭幕尾帧；第 17 帧只释放初始化锁。
        if (org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()
                || StageRunSession.hasUnpresentedSettlementReport() || _root._webPanelPauseLease != undefined
                || _root.淡出动画.__returnFadeActive === true || _root.场景转换中 === true) {
            _root.帧计时器.添加单次任务(openAfterArrival, 1); return;
        }
        _arrivalOpen = null;
        openPanel();
    }
    private static function unlocked():Boolean {
        return !isNaN(Number(_root.tasks_finished[21])) && Number(_root.tasks_finished[21]) >= 1;
    }
    private static function canSwitch():Boolean {
        return SaveManager.getInstance().canBeginCheckpoint() && _root.允许存档 === true && (StageRunSession.canNavigateAwayFromStage() || StageRunSession.canReturnBookContext())
            && !org.flashNight.arki.scene.BookRunService.hasUnsettledOutcome()
            && !org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()
            && _root.淡出动画.__returnFadeActive !== true && _root.场景转换中 !== true;
    }
    private static function validCf6RecordRunId(value):Boolean {
        if (typeof value != "string" || value.indexOf("bookrun_") != 0 || value.length > 128) return false;
        var allowed:String="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
        for (var i:Number=0;i<value.length;i++) if (allowed.indexOf(value.charAt(i)) < 0) return false;
        return true;
    }
    /** Separate summaries keep the two CF6 routes and campus records independent. */
    private static function cf6RecordProjection(feature:Object,routeId:String,reloaded:Boolean):Object {
        if (!org.flashNight.arki.scene.BookDefinition.isCf6Route(routeId)) return null;
        var source:Object=feature.routes["cf6-sting."+routeId];
        if (reloaded===true) source=source.reloaded;
        if (source == null || typeof source != "object") return null;
        var best:Number=source.bestMs == undefined ? 0 : source.bestMs;
        var clears:Number=source.clears == undefined ? 0 : source.clears;
        if (typeof best != "number" || isNaN(best) || !isFinite(best) || Math.floor(best) != best || best < 0 || !(best < 86400000)
                || typeof clears != "number" || isNaN(clears) || !isFinite(clears) || Math.floor(clears) != clears || clears < 0 || clears > 1000000) return null;
        var history:Array=[],seen:Object={};
        if (source.history instanceof Array) for (var i:Number=0;i<source.history.length && history.length<20;i++) {
            var row:Object=source.history[i];
            if (row.bookId !== "cf6-sting" || row.routeId !== routeId || row.sp !== 0
                    || !validCf6RecordRunId(row.runId) || seen["$"+row.runId] === true
                    || typeof row.debug != "boolean" || typeof row.reason != "string"
                    || (row.reason != "clear" && row.reason != "incomplete"
                        && !(row.reason == "recovery_abandoned" && row.outcome == "abandoned"))
                    || (row.outcome != "victory" && row.outcome != "failure" && row.outcome != "defeat" && row.outcome != "retreat" && row.outcome != "abandoned")
                    || typeof row.elapsedMs != "number" || isNaN(row.elapsedMs) || !isFinite(row.elapsedMs)
                    || row.elapsedMs < 0 || !(row.elapsedMs < 86400000) || Math.floor(row.elapsedMs) != row.elapsedMs
                    || typeof row.completedAt != "number" || isNaN(row.completedAt) || !isFinite(row.completedAt)
                    || row.completedAt < 0 || row.completedAt > 9007199254740991 || Math.floor(row.completedAt) != row.completedAt) continue;
            seen["$"+row.runId]=true;
            history.push({runId:row.runId,bookId:row.bookId,outcome:row.outcome,elapsedMs:row.elapsedMs,
                completedAt:row.completedAt,sp:row.sp,reason:row.reason,debug:row.debug});
        }
        return {bestMs:best,clears:clears,history:history};
    }
    private static function project(r:Object, cmd:String):Object {
        var run:Object = _root._saveExt.bookRun, feature:Object = _root._saveExt.bookshelf;
        if (_job != null && _job.waitFor == "reward" && _job.rewardSaved !== true
                && _job.previousFeature != null) feature = _job.previousFeature;
        // 终态回执仍归旧 token；新的编辑能力独立签发，不能把已完成 token 重新变可写。
        var returned:Boolean = r.kind == "return" && (r.phase == "applied" || (r.restored === true || r.rewardFailed === true) && r.phase == "expired")
            && (r.restored === true ? r.slot : r.destination) === String(_root.savePath)
            && r.arrivalOwner === StageReturnFlow.worldIdentity(_root.gameworld);
        if ((r.phase == "applied" || r.phase == "expired") && _job == null && r === _active && (same(r) || returned)) {
            var fresh:Object = newSession(); fresh.slots = r.slots;
            if (r.leeEntry === true) fresh.leeEntry = true;
            if (r.cowboyEntry === true) fresh.cowboyEntry = true;
            r.nextToken = fresh.token;
        }
        var projection:Object={v:1, operation:cmd, token:r.token, phase:r.phase, success:r.phase != "expired" && r.phase != "save_pending",
            settingsAuthorityOwner:SaveManager.getInstance().getSettingsAuthority() == null ? null : SaveManager.getInstance().getSettingsAuthority().ownerId(),
            nextToken:String(r.nextToken || ""), exitRequired:run != null && (run.outcome != "active" || StageRunSession.canReturnBookContext()),
            activeSlot:String(_root.savePath), role:String(_root.角色名), canSwitch:canSwitch() && _job == null,
            kind:String(r.kind || ""), target:String(r.target || ""),
            outcomePending:org.flashNight.arki.scene.BookRunService.hasUnsettledOutcome(),
            unlocked:unlocked(), leeEntry:r.leeEntry === true && leeStoryUnlocked(_root), cowboyEntry:r.cowboyEntry === true, inRun:run != null, originSlot:run == null ? "" : String(run.originSlot),
            bookId:run == null ? "" : String(run.bookId), pendingBookId:feature.active == null ? "" : String(feature.active.bookId),
            routeId:run.bookId === "cf6-sting" ? String(run.routeId) : "",
            pendingRouteId:feature.active.bookId === "cf6-sting" ? String(feature.active.routeId) : "",
            returningRouteId:r.kind === "return" && r.result.bookId === "cf6-sting" ? String(r.result.routeId) : "",
            lastTrialRecord:feature.lastTrialRecord == null ? null : PersistedSnapshot.clone(feature.lastTrialRecord),
            runOutcome:run == null ? "" : String(run.outcome), pendingRun:feature.active == null ? "" : String(feature.active.slot),
            reward:r.rewardSaved === true ? Number(r.reward || 0) : 0, lastReward:Number(feature.lastReward || 0),
            records:{bestMs:Number(feature.bestMs || 0), clears:Number(feature.clears || 0),
                history:feature.history instanceof Array ? PersistedSnapshot.clone(feature.history) : []},
            returningResult:r.kind == "return" && r.result != null
                ? org.flashNight.arki.scene.BookRunRules.resultRecord(r.result, {sp:0,reason:"pending"}, 0) : null,
            error:String(r.error || ""), slots:r.slots};
        var cf6:Object=cf6RecordProjection(feature,"historical");
        if (cf6 != null) projection.cf6Records=cf6;
        var type61:Object=cf6RecordProjection(feature,"type61");
        if (type61 != null) projection.cf6Type61Records=type61;
        var reloaded:Object=cf6RecordProjection(feature,"historical",true);
        if (reloaded!=null) projection.cf6ReloadRecords=reloaded;
        reloaded=cf6RecordProjection(feature,"type61",true);
        if (reloaded!=null) projection.cf6Type61ReloadRecords=reloaded;
        return projection;
    }
    private static function validPayload(cmd:String, p:Object):Boolean {
        var allowed:Object = {v:true, token:true, task:true, action:true, callId:true};
        if (cmd == "snapshot") allowed.slots = true;
        if (cmd == "query") { allowed.reconcileKind = true; allowed.reconcileTarget = true; }
        if (cmd == "commit") {
            allowed.settingsAuthority = true; allowed.settingsRollbackAuthority = true;
            if (typeof p.kind != "string" || typeof p.target != "string" || p.target == "") return false;
            allowed.kind = true; allowed.target = true;
            if (p.kind == "play") {
                allowed.runSlot = true;
                if (p.target === org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID) {
                    allowed.route = true; allowed.loadout = true; allowed.skills = true; allowed.quickSkills = true;
                }
            }
            else if (p.kind == "checkpoint") { allowed.runSlot=true; allowed.snapshot=true; allowed.entry=true; }
            else if (p.kind == "switch" || p.kind == "return") allowed.snapshot = true;
            else if (p.kind == "settle") {
                allowed.snapshot = true;
                if (p.allowAbandonOnGraduateReject !== undefined) {
                    if (typeof p.allowAbandonOnGraduateReject != "boolean") return false;
                    allowed.allowAbandonOnGraduateReject = true;
                }
            }
            else return false;
        }
        for (var key:String in p) if (allowed[key] !== true) return false;
        return true;
    }
    public static function _resetForTests():Void {
        _active = null; _records = {}; _order = []; _job = null; _lastAccepted = null; _arrivalOpen = null;
    }
    private static function fail(cmd:String, token:String, error:String):Object {
        return {v:1, operation:cmd, token:token, success:false, error:error};
    }
}
