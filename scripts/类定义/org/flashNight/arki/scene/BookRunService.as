import org.flashNight.arki.scene.StageManager;
import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.scene.BookRunRules;
import org.flashNight.arki.scene.BookDefinition;
import org.flashNight.arki.scene.BookComicService;
import org.flashNight.arki.scene.BookRunClock;
import org.flashNight.arki.weather.WeatherSystem;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.neur.Event.EventBus;

/** 临时角色仍使用标准关卡、掉落、换装、NPC 商店和技能服务。 */
class org.flashNight.arki.scene.BookRunService {
    private static var _installed:Boolean = false;
    private static var _bossPlan:Object;
    private static var _cf6BossPlans:Object;
    private static var _cf6PlanOwner:Object;
    private static var _startSlot:String = "";
    private static var _ending:Object;
    private static var _debug:Object;
    private static var _returnUi:Object;
    private static var _chapter:Object;
    private static var _chapterWatch:MovieClip;
    private static var _completedChapterOwner:Object;
    private static var _completedChapterIndex:Number = -1;
    private static var _dialogueSeq:Number = 0;
    private static var _startError:String = "";
    public static function install():Void {
        if (_installed) return;
        _installed = true;
        BookComicService.install();
        BookRunClock.install();
        org.flashNight.arki.scene.Cf6MapMechanism.install();
        org.flashNight.arki.scene.LeeTrialTelemetry.install();
        org.flashNight.arki.scene.LeeAssaultService.install();
        EventBus.getInstance().subscribe("SceneReady", onSceneReady, null);
        EventBus.getInstance().subscribe("SceneTransitionReleased", onTransitionReleased, null);
        // 仅 AS2 开发控制台可调用；调试局明确禁止奖励回流。
        _root.书中调试 = function(seed:Number, startMap:Number, bookId:String, routeId:String):Boolean {
            return org.flashNight.arki.scene.BookRunService.configureDebug(seed, startMap, bookId, routeId);
        };
    }
    public static function playChapter(index:Number):Void {
        var introScope:Object=org.flashNight.arki.scene.StageIntroService.active();
        if (introScope != null && introScope.chapter !== index) return;
        var run:Object = _root._saveExt.bookRun;
        var config:Object = BookDefinition.get();
        if (run.bookId === "lee-trial" || run.bookId === "cowboy-test") return;
        if (!isBookStageContext() || config == null || run.outcome != "active" || isNaN(index) || Math.floor(index) != index
                || index < 0 || index >= config.maps.length) return;
        var owner:Object = org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
        if (_completedChapterOwner === owner && _completedChapterIndex === index) return;
        if (_chapter != null && _chapter.owner === owner && _chapter.index === index) {
            presentChapter();
            return;
        }
        if (org.flashNight.arki.scene.StageIntroService.chapterAlreadyStarted(index)) return;
        org.flashNight.arki.scene.StageIntroService.chapterStarting(index);
        _chapter = {index:index, owner:owner, slot:String(_root.savePath),
            runIdentity:org.flashNight.gesh.object.PersistedSnapshot.clone(run),
            intro:BookRunRules.chapterIntro(config,index)};
        if (_chapterWatch == null || _chapterWatch._name == undefined)
            _chapterWatch = _root.createEmptyMovieClip("__bookChapterHandoff", _root.getNextHighestDepth());
        _chapterWatch.onEnterFrame = function():Void { org.flashNight.arki.scene.BookRunService.presentChapter(); };
        presentChapter();
    }
    public static function startEntryAfterPresentation(world:Object, identity:Object):Void {
        if (world == null || world !== _root.gameworld || identity == null
                || identity !== org.flashNight.arki.scene.StageReturnFlow.worldIdentity(world)) return;
        var run:Object = _root._saveExt.bookRun;
        if (run == null || run.bookId !== "cf6-sting" || run.outcome !== "active" || !isBookStageContext()) return;
        var manager:Object = StageManager.instance;
        if (manager != null && typeof manager.noteCurtainReleased == "function") {
            manager.noteCurtainReleased(world, identity);
        }
        if (_chapter != null && _chapter.owner === identity) {
            presentChapter();
            return;
        }
        var index:Number = resolveCurrentChapterIndex(world, identity);
        if (isNaN(index) || index < 0) return;
        if (_completedChapterOwner === identity && _completedChapterIndex === index) return;
        playChapter(index);
    }
    private static function resolveCurrentChapterIndex(world:Object, identity:Object):Number {
        var introScope:Object = org.flashNight.arki.scene.StageIntroService.active();
        if (introScope != null && introScope.world === world && introScope.owner === identity) {
            return introScope.chapter;
        }
        var manager:Object = StageManager.instance;
        if (manager == null) return -1;
        if (typeof manager.currentBookChapterIndex == "function") {
            var resolved:Number = manager.currentBookChapterIndex(world, identity);
            if (!isNaN(resolved) && resolved >= 0) return resolved;
        }
        if (manager.gameworld === world && typeof manager.currentStage == "number"
                && !isNaN(manager.currentStage) && manager.currentStage >= 0) {
            return manager.currentStage;
        }
        return -1;
    }
    private static function onTransitionReleased(world:Object, token:String, identity:Object):Void {
        if (world !== _root.gameworld || identity == null
                || identity !== org.flashNight.arki.scene.StageReturnFlow.worldIdentity(world)) return;
        var run:Object = _root._saveExt.bookRun;
        if (run.bookId === "lee-trial" && run.outcome === "active" && isBookStageContext()) {
            BookRunClock.ensureStarted(run);
            org.flashNight.arki.scene.LeeTrialTelemetry.beginRoom(world, identity);
            org.flashNight.arki.scene.LeeAssaultService.beginRoom(world, identity);
        } else if (run.bookId === "cf6-sting" && run.outcome === "active" && isBookStageContext()) {
            startEntryAfterPresentation(world, identity);
            return;
        }
        presentChapter();
    }
    /** 先等加载幕真实退场，再取得漫画/对白暂停；否则暂停会把旧遮幕永久留在下层。 */
    public static function presentChapter():Void {
        var chapter:Object = _chapter;
        if (chapter == null) return;
        if (!currentChapter(chapter)) {
            _chapter = null; delete _chapterWatch.onEnterFrame; return;
        }
        if (chapter.started === true || chapter.storyActive === true
                || !org.flashNight.arki.scene.StageIntroService.canPresentChapter(chapter.index)) return;
        if (org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()
                || _root.淡出动画.__returnFadeActive === true || _root.场景转换中 === true) return;
        BookRunClock.ensureStarted(_root._saveExt.bookRun);
        var plan:Object=chapter.intro;
        var follow:Function=chapterContinuation(chapter);
        if (plan == null) { follow("continue", "route"); return; }
        chapter.storyActive=true;
        var interrupted:Function=chapterInterruption(chapter);
        if (!org.flashNight.arki.scene.BookComicSequence.begin(plan.pageId, follow,
                interrupted, plan.bgmLease) && chapter.storyActive === true)
            interrupted("admission_failed", "opening");
    }
    private static function currentChapter(chapter:Object):Boolean {
        return chapter != null && _chapter === chapter && chapter.slot === String(_root.savePath)
            && BookRunRules.sameActiveRun(chapter.runIdentity, _root._saveExt.bookRun)
            && chapter.owner === org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
    }
    private static function chapterContinuation(chapter:Object):Function {
        return function(reason:String, phase:String):Void {
            if ((reason != "continue" && reason != "skip") || chapter.started === true
                    || !org.flashNight.arki.scene.BookRunService.currentChapter(chapter)) return;
            var run:Object=_root._saveExt.bookRun;
            var config:Object=BookDefinition.get();
            if (config == null || chapter.index < 0 || chapter.index >= config.maps.length) return;
            chapter.started=true; chapter.storyActive=false; delete _chapterWatch.onEnterFrame;
            // Content mechanics keep their existing owner; the chapter lifecycle is shared.
            if (run.bookId === "cf6-sting") {
                org.flashNight.gesh.string.Cf6NameRandomizer.bindRoomCourtDetachment(_root.gameworld, config.maps[chapter.index].id);
                org.flashNight.arki.scene.Cf6MapMechanism.beginRoom(_root.gameworld, chapter.owner,
                    config.maps[chapter.index].id, config.maps[chapter.index].mechanism);
                org.flashNight.arki.scene.Cf6Type61Service.beginRoom(_root.gameworld, chapter.owner, config.maps[chapter.index].id);
                org.flashNight.arki.scene.Cf6BossEncounter.start(_root.gameworld, chapter.owner,
                    org.flashNight.arki.scene.BookRunService.cf6BossPlan(run, chapter.index));
            } else if (chapter.index == config.bossEncounter.mapIndex) {
                org.flashNight.arki.scene.BookBossEncounter.start(_root.gameworld, _bossPlan);
            }
            org.flashNight.arki.scene.BookRunService.showChapterDialogue(chapter.index, chapter.owner, chapter.slot);
        };
    }
    private static function chapterInterruption(chapter:Object):Function {
        return function(reason:String, phase:String):Void {
            if (_chapter !== chapter || chapter.started === true) return;
            chapter.storyActive=false;
            if (!org.flashNight.arki.scene.BookRunService.currentChapter(chapter)) {
                _chapter=null;delete _chapterWatch.onEnterFrame;return;
            }
            var scope:Object=org.flashNight.arki.scene.StageIntroService.active();
            if (scope != null && scope.chapter === chapter.index) {
                org.flashNight.arki.scene.StageIntroService.failed(scope,reason);
                return;
            }
            // Capability fallback for older Hosts uses the same chapter path.
            if (_chapterWatch == null || _chapterWatch._name == undefined)
                _chapterWatch = _root.createEmptyMovieClip("__bookChapterHandoff", _root.getNextHighestDepth());
            _chapterWatch.onEnterFrame = function():Void { org.flashNight.arki.scene.BookRunService.presentChapter(); };
        };
    }
    private static function cf6BossPlan(run:Object,index:Number):Object {
        return run.slot === String(_root.savePath) && BookRunRules.sameCf6Run(_cf6PlanOwner,run)
            ? _cf6BossPlans[String(index)] : null;
    }
    public static function completeIntroChapter(owner:Object, index:Number):Void {
        if (_chapter == null || _chapter.owner !== owner || _chapter.index !== index) return;
        _completedChapterOwner = owner;
        _completedChapterIndex = index;
        _chapter = null;
        delete _chapterWatch.onEnterFrame;
    }
    public static function retryIntroChapter(owner:Object, index:Number):Void {
        if (_chapter == null || _chapter.owner !== owner || _chapter.index !== index) return;
        _chapter.storyActive=false;
        presentChapter();
    }
    public static function completeChapterDialogue(ticket:Object):Void {
        if (ticket == null || ticket.completed === true) return;
        if (ticket.world !== _root.gameworld || ticket.slot !== String(_root.savePath)
                || ticket.owner !== org.flashNight.arki.scene.StageReturnFlow.worldIdentity(ticket.world)
                || !BookRunRules.sameActiveRun(ticket.runIdentity, _root._saveExt.bookRun)) return;
        ticket.completed = true;
        var manager:Object = StageManager.instance;
        if (manager != null && typeof manager.noteNarrativeDone == "function") {
            manager.noteNarrativeDone(ticket.world, ticket.owner, ticket.index);
        }
        if (ticket.introScope != null) {
            org.flashNight.arki.scene.StageIntroService.completeNarrative(ticket.introScope);
        } else {
            completeIntroChapter(ticket.owner, ticket.index);
        }
    }
    private static function showChapterDialogue(index:Number, owner:Object, slot:String):Void {
        var world:Object = _root.gameworld;
        var run:Object = _root._saveExt.bookRun;
        if (world == null || slot !== String(_root.savePath) || owner == undefined
                || owner !== org.flashNight.arki.scene.StageReturnFlow.worldIdentity(world)
                || run == null || run.outcome != "active") return;
        var config:Object = BookDefinition.get();
        if (config == null || index < 0 || index >= config.maps.length) return;
        var lines:Array = config.maps[index].dialogue;
        var introScope:Object = org.flashNight.arki.scene.StageIntroService.active();
        if (introScope != null && introScope.chapter !== index) introScope = null;
        var ticket:Object = {
            id:"bookDialogue:" + (++_dialogueSeq),
            world:world,
            owner:owner,
            slot:slot,
            index:index,
            runIdentity:org.flashNight.gesh.object.PersistedSnapshot.clone(run),
            introScope:introScope,
            completed:false
        };
        if (lines == null || lines.length == 0) {
            completeChapterDialogue(ticket);
            return;
        }
        var rows:Array = [];
        for (var i:Number = 0; i < lines.length; i++) {
            rows.push({name:lines[i].speaker, title:"", text:lines[i].text,
                char:typeof lines[i].char == "string" ? lines[i].char
                    : lines[i].speaker == "Andy" ? "$PC_CHAR" : "", target:null, imageurl:""});
        }
        var follow:Object = null;
        if (world.dispatcher != null && typeof world.dispatcher.subscribeOnce == "function") {
            var eventName:String = "__bookChapterDialogue:" + ticket.id;
            world.dispatcher.subscribeOnce(eventName, completeChapterDialogue, null);
            follow = {name:eventName, args:[ticket]};
        } else {
            follow = org.flashNight.arki.scene.StageIntroService.dialogueFollow(index);
        }
        org.flashNight.arki.dialogue.NativeDialogueService.beginStage(rows, follow);
    }
    public static function configureDebug(seed:Number, startMap:Number, bookId:String, routeId:String):Boolean {
        if(_root._saveExt.bookRun!=null)return false;
        var definition:Object;
        if(bookId!==undefined || routeId!==undefined){
            if(bookId!=="cf6-sting" || !BookDefinition.isCf6Route(routeId))return false;
            definition=BookDefinition.get(bookId,routeId);
            if(definition==null){BookDefinition.load(bookId,routeId);return false;}
        }else definition=BookDefinition.get();
        if (isNaN(seed) || seed < 1 || seed >= 2147483647
            || Math.floor(seed) != seed || isNaN(startMap) || startMap < 0 || startMap >= definition.maps.length || Math.floor(startMap) != startMap) return false;
        _debug = {seed:seed, startMap:startMap, bookId:bookId, routeId:routeId}; return true;
    }
    public static function queueStart():Void {
        var run:Object = _root._saveExt.bookRun;
        if (run == null || run.outcome != "active") return;
        _startSlot = String(_root.savePath);
        _root.帧计时器.添加单次任务(tryStart, 1);
    }
    private static function tryStart():Void {
        if (_startSlot == "" || _startSlot !== String(_root.savePath)) return;
        if (org.flashNight.arki.ui.SceneTransitionService.isPresentationPending() || !StageRunSession.canStartStage()) { _root.帧计时器.添加单次任务(tryStart, 1); return; }
        var token:String = prepareStage(false);
        if (token == "") { startFailed(_startError); return; }
        if (_root.淡出动画.淡出跳转帧("wuxianguotu_1") !== true) {
            StageManager.getInstance().abortPreparedStage(token); StageRunSession.cancelStageStart(token);
            startFailed((_root._saveExt.bookRun.bookId === "lee-trial" || _root._saveExt.bookRun.bookId === "cowboy-test") ? "过场尚未就绪，请返回原角色后重试。" : "过场尚未就绪，请返回书架。");
        }
        _startSlot = "";
    }
    public static function prepareAtSceneBoundary():Boolean {
        if (!org.flashNight.arki.ui.BookshelfPanelService.isPreparingBookEntry(String(_root.savePath))) return false;
        return prepareStage(true) != "";
    }
    private static function prepareStage(coveredEntry:Boolean):String {
        var run:Object = _root._saveExt.bookRun;
        var trial:Boolean = run.bookId === "lee-trial";
        var cowboyTest:Boolean = run.bookId === "cowboy-test";
        var recruit:Boolean = org.flashNight.arki.scene.WastelandRecruitService.isBook(run.bookId);
        _startError = recruit ? "招募关卡未能准备，请返回任务板。" : (trial || cowboyTest) ? "挑战关卡未能准备，请返回原角色。" : "书中关卡未能准备，请返回书架。";
        if (run == null || run.outcome != "active" || run.slot !== String(_root.savePath)
                || (!trial && !cowboyTest && (!BookDefinition.supports(run.bookId) || !BookDefinition.ready(run.bookId)))
                || (run.bookId === "cf6-sting" && !BookDefinition.isCf6Route(run.routeId))) return "";
        var startMap:Number = recruit ? Number(run.nextMapIndex || 0) : 0;
        var planSeed:Number = run.seed;
        var checkpoint:Number = org.flashNight.arki.scene.Cf6CheckpointService.startIndex(run);
        if (checkpoint<0 && org.flashNight.arki.scene.Cf6CheckpointService.isEntering()) return "";
        if (checkpoint>=0) {
            startMap=checkpoint;
            if (run.planSeed!==undefined) planSeed=run.planSeed;
            _debug=null;
        } else if (_debug != null) {
            if(_debug.bookId===undefined || (_debug.bookId===run.bookId && _debug.routeId===run.routeId)){
                planSeed=_debug.seed;run.planSeed=planSeed;startMap=_debug.startMap;run.debug=true;
            }
            _debug=null;
        }
        // 原档的进入凭据中的 seed 保持不变；调试随机种子单独存放。
        var stages:Array = recruit ? org.flashNight.arki.scene.WastelandRecruitRules.stages(run, startMap)
            : trial ? org.flashNight.arki.scene.LeeTrialDefinition.stages()
            : cowboyTest ? org.flashNight.arki.scene.CowboyTestDefinition.stages()
            : BookRunRules.stages(planSeed, startMap, run.bookId,run.routeId);
        if (stages.length == 0) return "";
        _bossPlan = stages[stages.length - 1].BasicInformation.BookBoss;
        for (var i:Number = 0; i < stages.length; i++) {
            var env:Object = WeatherSystem.getInstance().getEnvConfig().getStageEnv(String(String(stages[i].BasicInformation.Background).split("/").pop()));
            // 环境名称解析与 StageManager 一致；运行前检查，避免默默生成原点商人。
            if (env == null) { _startError = trial ? "挑战地图环境未就绪，请返回原角色。" : "书中地图环境未就绪，请返回书架。"; return ""; }
            if (run.bookId === "repair-campus") {
                stages[i].Instances.Instance[0].x = Number(env.Xmin) + 180;
                stages[i].Instances.Instance[0].y = Number(env.Ymin) + 75;
            }
        }
        _root.关卡回调函数.书中章节 = function(index:Number):Void {
            org.flashNight.arki.scene.BookRunService.playChapter(index);
        };
        var name:String = stageName(run);
        var token:String = coveredEntry ? StageRunSession.reserveBookshelfEntry(String(_root.savePath), name)
            : StageRunSession.reserveStageStart("bookshelf", name, "简单");
        if (token == "") return "";
        var manager:StageManager = StageManager.getInstance();
        if (!manager.initialize(stages, null, token, false, [], name, [])) {
            StageRunSession.cancelStageStart(token); return "";
        }
        // Keep the already selected reinforcement plan, bound to this exact temporary run.
        _cf6BossPlans={}; _cf6PlanOwner=null;
        if (run.bookId === "cf6-sting") for (var cp:Number=0;cp<stages.length;cp++)
            _cf6BossPlans[String(startMap+cp)]=stages[cp].BasicInformation.Cf6Boss;
        _root.当前关卡名 = name; _root.当前关卡难度 = "简单"; _root.难度等级 = 1;
        _root.关卡类型 = "无限过图"; _root.关卡地图帧值 = "房间";
        _root.场景进入位置名 = "出生地";
        _root.限制系统.openEntries(["DisableCompanion"]);
        if (trial && !org.flashNight.arki.scene.LeeAssaultService.prepare(run)) {
            manager.abortPreparedStage(token); StageRunSession.cancelStageStart(token);
            _startError = "本章复活币未能准备，请返回原角色。"; return "";
        }
        // 招募和 CF6 的原角色已保存报名时刻，进场只启动独立的游戏计时器。
        if (run.bookId !== "cf6-sting" && !recruit) run.startedAt = new Date().getTime();
        if (run.bookId === "cf6-sting") {
            _cf6PlanOwner=org.flashNight.gesh.object.PersistedSnapshot.clone(run);
            org.flashNight.gesh.string.Cf6NameRandomizer.resetPools();
        }
        run.started = true;
        if (recruit) org.flashNight.arki.scene.WastelandRecruitService.noteStartingItems(run);
        if (checkpoint>=0 || recruit && run.reloaded === true) {
            if (!BookRunClock.resume(run)) {
                manager.abortPreparedStage(token); StageRunSession.cancelStageStart(token); return "";
            }
        } else {run.playTimeMs = 0; run.clockVersion = 1;}
        if (recruit) BookRunClock.ensureStarted(run);
        if (!SaveManager.getInstance().flushBeforeTransition("bookshelf.switch")) {
            manager.abortPreparedStage(token); StageRunSession.cancelStageStart(token);
            run.started = false;
            _startError = trial ? "挑战角色尚未保存，请返回原角色核对。" : "书中角色尚未保存，请返回书架核对。"; return "";
        }
        return token;
    }
    private static function startFailed(message:String):Void {
        _startSlot = "";
        _root.发布消息(message);
        abandonIfActive();
        queueReturnUi();
    }
    public static function finish(outcome:String):Void {
        if (outcome == "victory" && (_root.gameworld.__stageIntroExecutionHeld === true
                || _root.gameworld.__combatAdmitted === false)) return;
        var run:Object = _root._saveExt.bookRun;
        if (run == null || run.outcome != "active" || _ending != null
            || run.slot !== String(_root.savePath) || (outcome != "victory" && outcome != "failure" && outcome != "defeat" && outcome != "retreat")
            || _root.当前关卡名 !== stageName(run)) return;
        org.flashNight.arki.scene.LeeTrialTelemetry.finish(outcome);
        _ending = {slot:String(_root.savePath), outcome:outcome,
            elapsedMs:BookRunClock.elapsed(run), run:run,
            owner:org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld),
            cf6Story:run.bookId === "cf6-sting" && outcome == "victory",
            runIdentity:run.bookId === "cf6-sting" ? org.flashNight.gesh.object.PersistedSnapshot.clone(run) : null};
        if (_ending.cf6Story) presentCf6Ending(); else persistOutcome();
    }
    private static function presentCf6Ending():Void {
        var ending:Object = _ending;
        if (ending == null || !ending.cf6Story || ending.storyCompleted === true
                || ending.storyActive === true || ending.storyRetry === true) return;
        var run:Object = _root._saveExt.bookRun;
        if (ending.slot !== String(_root.savePath) || !BookRunRules.sameCf6Run(ending.runIdentity, run)
                || run.outcome != "active" || ending.owner !== org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld)) {
            _ending = null; return;
        }
        ending.storyActive = true;
        if (org.flashNight.arki.scene.BookComicSequence.beginSequence(["cf6-s7","cf6-end"], cf6EndingContinuation(ending),
                cf6EndingInterruption(ending), true)) return;
        if (_ending !== ending || ending.storyCompleted === true) return;
        ending.storyActive = false;
        if (ending.storyRetry !== true) {
            ending.storyRetry = true;
            _root.帧计时器.添加单次任务(cf6EndingRetryCallback(ending), 1);
        }
    }
    private static function cf6EndingRetryCallback(ending:Object):Function {
        return function():Void {
            if (_ending !== ending) return;
            ending.storyRetry = false;
            org.flashNight.arki.scene.BookRunService.presentCf6Ending();
        };
    }
    private static function cf6EndingContinuation(ending:Object):Function {
        return function(reason:String, phase:String):Void {
            if ((reason != "continue" && reason != "skip") || _ending !== ending || ending.storyCompleted === true) return;
            var run:Object = _root._saveExt.bookRun;
            if (ending.slot !== String(_root.savePath) || !BookRunRules.sameCf6Run(ending.runIdentity, run)
                    || run.outcome != "active" || ending.owner !== org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld)) return;
            ending.storyActive = false; ending.storyCompleted = true;
            org.flashNight.arki.scene.BookRunService.persistOutcome();
        };
    }
    private static function cf6EndingInterruption(ending:Object):Function {
        return function(reason:String, phase:String):Void {
            if (_ending !== ending || ending.storyCompleted === true) return;
            ending.storyActive = false;
            if (ending.storyRetry === true) return;
            ending.storyRetry = true;
            _root.帧计时器.添加单次任务(cf6EndingRetryCallback(ending), 1);
        };
    }
    private static function persistOutcome():Void {
        var ending:Object = _ending;
        if (ending == null || (ending.cf6Story === true && ending.storyCompleted !== true)) return;
        var run:Object = _root._saveExt.bookRun;
        if (ending.cf6Story === true && (ending.slot !== String(_root.savePath)
                || run == null || !BookRunRules.sameCf6Run(ending.runIdentity, run) || run.outcome != "active"
                || ending.owner !== org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld))) {
            _ending = null; return;
        }
        if (ending.slot !== String(_root.savePath)) { _ending = null; return; }
        if (SaveManager.getInstance().hasRewardCommitPending()) {
            _root.帧计时器.添加单次任务(persistOutcome, 1); return;
        }
        // 终局结果属于临时角色。复用正规返回基地及书架换槽的全量保存屏障，
        // 不在战斗结算前插入另一份独立奖励候选，避免两个候选互相阻塞。
        var sameRun:Boolean=ending.runIdentity != null ? BookRunRules.sameCf6Run(ending.runIdentity,run) : run === ending.run;
        if (run == null || !sameRun || run.slot !== ending.slot || run.outcome !== "active") { _ending = null; return; }
        run.outcome = ending.outcome;
        run.elapsedMs = ending.elapsedMs;
        if (org.flashNight.arki.scene.WastelandRecruitService.isBook(run.bookId)) {
            org.flashNight.arki.scene.WastelandRecruitService.captureOutcome(run);
        }
        _root.存档系统.markDirty();
        _ending = null;
    }
    public static function hasUnsettledOutcome():Boolean {
        return _ending != null && _ending.slot === String(_root.savePath);
    }
    public static function reconcileOutcome():Void {
        if (!hasUnsettledOutcome()) return;
        if (_ending.cf6Story === true && _ending.storyCompleted !== true) presentCf6Ending();
        else persistOutcome();
    }
    public static function abandonIfActive():Void {
        var run:Object = _root._saveExt.bookRun;
        if (run != null && run.outcome == "active") {
            org.flashNight.arki.scene.LeeTrialTelemetry.finish("abandoned");
            run.elapsedMs = BookRunClock.elapsed(run);
            run.outcome = "abandoned";
        }
    }
    private static function onSceneReady(world:Object, token:String, identity:Object):Void {
        if (_root._saveExt.bookRun == null || world !== _root.gameworld
            || identity == null || identity !== world.__stageReturnWorldIdentity) return;
        if (_root.当前为战斗地图 === true) {
            if (!org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()
                    && _root.淡出动画.__returnFadeActive !== true && _root.场景转换中 !== true) {
                startEntryAfterPresentation(world, identity);
            }
            return;
        }
        var run:Object = _root._saveExt.bookRun;
        if (run.started !== true && run.outcome == "active") return;
        if (run.outcome == "active") abandonIfActive();
        queueReturnUi();
    }
    public static function requestReturn():Boolean {
        if (!StageRunSession.canReturnBookContext()) return false;
        queueReturnUi();
        return true;
    }
    private static function queueReturnUi():Void {
        _returnUi = {slot:String(_root.savePath), owner:org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld)};
        _root.帧计时器.添加单次任务(showReturnUi, 1);
    }
    private static function showReturnUi():Void {
        var r:Object = _returnUi;
        if (r == null) return;
        if (r.slot !== String(_root.savePath) || r.owner !== org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld)) {
            _returnUi = null; return;
        }
        // 原生关卡报告优先；frame 17 放行场景初始化，不代表过场已结束。
        // 书架会暂停游戏，必须等过场服务完成揭幕和尾帧释放后再打开。
        if ((!StageRunSession.canReturnBookContext() && StageRunSession.hasUnpresentedSettlementReport()) || _root._webPanelPauseLease != undefined
                || org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()
                || _root.淡出动画.__returnFadeActive === true || _root.场景转换中 === true) {
            _root.帧计时器.添加单次任务(showReturnUi, 1); return;
        }
        _returnUi = null;
        StageRunSession.completeReturnAttempt();
        if (!org.flashNight.arki.ui.BookshelfPanelService.openPanel()) {
            StageRunSession.failReturnAttempt("return_base_failed");
            _root.发布消息((_root._saveExt.bookRun.bookId === "lee-trial" || _root._saveExt.bookRun.bookId === "cowboy-test")
                ? "返回结算界面未能打开，请再次选择结束挑战。" : "返回书架未能打开，请再次选择结束旅程。");
        }
    }
    /** 只有当前槽位的书中关卡走房间；普通角色的医务室及任务返回规则保持原样。 */
    public static function isBookStageContext():Boolean {
        var run:Object = _root._saveExt.bookRun;
        return run != null && run.slot === String(_root.savePath)
            && (BookDefinition.supports(run.bookId) || run.bookId === "lee-trial" || run.bookId === "cowboy-test")
            && (run.bookId !== "cf6-sting" || BookDefinition.isCf6Route(run.routeId))
            && _root.当前关卡名 === stageName(run);
    }
    private static function stageName(run:Object):String {
        return run.bookId === "lee-trial" ? String(org.flashNight.arki.scene.LeeTrialDefinition.get().stageName)
            : run.bookId === "cowboy-test" ? String(org.flashNight.arki.scene.CowboyTestDefinition.get().stageName)
            : run.bookId === "cf6-sting" ? "书中历险-毒刺行动"
            : org.flashNight.arki.scene.WastelandRecruitService.isBook(run.bookId) ? "废城独行招募"
            : String(BookDefinition.get("repair-campus").stageName);
    }
    /** 规则只返回模式上限；经验及奖励 owner 决定何时提交。 */
    public static function playerLevelLimit():Number {
        var run:Object=_root._saveExt.bookRun;
        if (run.slot !== String(_root.savePath)) return 0;
        if (org.flashNight.arki.scene.WastelandRecruitService.isBook(run.bookId)) return 20;
        return run.bookId === "cf6-sting" && BookDefinition.isCf6Route(run.routeId) ? 60 : 0;
    }
    public static function playerLevelCapReached():Boolean {
        var limit:Number=playerLevelLimit();
        return limit > 0 && isFinite(Number(_root.等级)) && Number(_root.等级) >= limit;
    }
    public static function returnFrame(fallback) {
        return isBookStageContext() ? "房间" : fallback;
    }
}
