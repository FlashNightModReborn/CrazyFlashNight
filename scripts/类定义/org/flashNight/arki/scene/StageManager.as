import org.flashNight.arki.scene.*;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.component.Effect.*;
import org.flashNight.arki.weather.WeatherSystem;
import org.flashNight.arki.weather.EnvironmentConfig;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.arki.merc.ArenaCalibrationService;

/**
StageManager 管理关卡的基础行为。
——————————————————————————————————————————
*/
class org.flashNight.arki.scene.StageManager {
    private static var WARLORD_ACTION_BINDING_SCHEMA:String =
        "warlord.action-encounter-binding.v2";
    private static var WARLORD_ACTION_TERMINAL_SCHEMA:String =
        "warlord.action-encounter-terminal.v2";
    private static var WARLORD_ACTION_CANCELLATION_SCHEMA:String =
        "warlord.action-encounter-cancellation.v1";
    private static var WARLORD_ACTION_CANCELLATION_TASK:String =
        "warlord_action_encounter_cancelled";
    private static var WARLORD_ACTION_SCENE_LINKAGE:String = "wuxianguotu_1";
    private static var WARLORD_ACTION_BACKGROUND:String =
        "flashswf/backgrounds/jdc_2_BG.swf";
    private static var OPAQUE_ID_PATTERN:RegExp = new RegExp(
        "^[A-Za-z0-9][A-Za-z0-9._~-]{0,159}$", "");
    private static var CANONICAL_DIGEST_PATTERN:RegExp = new RegExp(
        "^sha256:[0-9a-f]{64}$", "");
    private static var WARLORD_CONFIG_KEYS:Array = ["id", "driver", "scenarioRef"];
    private static var WARLORD_ACTION_BINDING_KEYS:Array = [
        "schema", "outerRunId", "encounterId", "requestId", "inputDigest"
    ];
    private static var WARLORD_ACTION_TERMINAL_KEYS:Array = [
        "schema", "outerRunId", "encounterId", "requestId", "inputDigest",
        "status", "reasonCode", "result"
    ];
    private static var WARLORD_OUTER_BINDING_KEYS:Array = [
        "schema", "runId", "subStageId", "scenarioRef", "callId", "revision"
    ];
    public static var instance:StageManager; // 单例引用
    private var sceneManager:SceneManager; // SceneManager单例
    public var spawner:WaveSpawner; // 当前使用的刷怪器单例引用
    private var stageEventHandler:StageEventHandler; // StageEventHandler单例
    private var timePoolController:StageTimePoolController; // GameStage 会话级跨图计时池
    private var stageMode:String = "invalid";
    private var stageValidationError:String = "";
    private var warlordConfig:Object;
    private var warlordRunner:WarlordSubStageRunner;
    // Warlord 内部战斗只占用 StageManager 的一个临时槽。它不是第二个
    // StageRunSession，也不进入 stageInfoList/currentStage。
    private var warlordActionSlot:Object;
    private var lastWarlordActionBinding:Object;
    private var lastWarlordActionTerminal:Object;
    private var combatAdmission:Object = null;
    private static var ARENA_PREPARE_MS:Number = 800;
    private var arenaOpening:Object = null;
    private var entryAnimation:Object = null;
    private var focusScope:Object;

    public var gameworld:MovieClip; // 当前gameworld
    public var environment;

    private var stageInfoList:Array;
    private var currentStageInfo:StageInfo;
    private var stageStartToken:String = "";
    private var calibrationHostInitialization:Boolean = false;
    // XML loader 只把奖励/掉落数据交给 exact 预载 owner。选关 final gate 与淡出
    // 尚未接受前不得覆盖旧场景缓存；首个 gameplay init 消费 token 后才提交。
    private var hasPreparedStageRewardCache:Boolean = false;
    private var preparedStageRewards:Array;
    private var preparedStageRewardConfig:Array;
    private var preparedStageDropName:String = "";
    private var activeStageRewards:Array;
    private var earlyExtractionHandle:Object;
    public var currentStage:Number = -1;
    private var secondaryClock:Number = 0;
    private var secondaryCode:String = "none";
    private var secondarySocket:Object;

    public function getSubStageCount():Number {
        return stageInfoList != null ? stageInfoList.length : 0;
    }

    /** Keys for child clips whose external loader is owned by the stage callback. */
    public function getRuntimeLightKey(index:Number):String {
        var key = currentStageInfo.instanceInfo[index].RuntimeLightKey;
        return typeof key == "string" ? key : null;
    }

    public var spawnPoints:Array; // 出生点影片剪辑列表

    public var isActive = false;
    public var isCleared = false; // 当前地图是否通过
    public var isFinished = false; // 关卡是否完成
    public var isFailed = false; // 关卡是否失败
    
    /**
     * 单例获取：返回全局唯一实例
     */
    public static function getInstance():StageManager {
        return instance || (instance = new StageManager());
    }
    
    // ————————————————————————
    // 构造函数（私有）
    // ————————————————————————
    private function StageManager() {
    }

    
    public function initialize(data, timePoolData, reservationToken:String,
            allowCalibrationHost:Boolean, stageRewards:Array,
            stageDropName:String, stageRewardConfig:Array):Boolean{
        var incomingToken:String = String(reservationToken || "");
        var calibrationAdmission:Boolean = allowCalibrationHost === true;
        // 所有无限过图（含不创建 run 的斗兽标定 host）都必须携带 exact
        // reservation，确保晚失败只能撤销自己，不能误清随后到达的 B 请求。
        if (incomingToken == ""
                || !StageRunSession.isStageStartReservationValid(incomingToken)
                || (calibrationAdmission
                    && !StageRunSession.matchesStageStartReservation(
                        incomingToken, "arena_calibration", "DEATH MATCH角斗场"))) {
            trace("[StageManager] stage-start admission rejected at initialize");
            return false;
        }
        stageStartToken = incomingToken;
        calibrationHostInitialization = calibrationAdmission;
        clearPreparedStageRewardCache();
        if (stageRewards != undefined) {
            hasPreparedStageRewardCache = true;
            preparedStageRewards = stageRewards instanceof Array
                ? stageRewards.slice() : [];
            preparedStageRewardConfig = stageRewardConfig instanceof Array
                ? stageRewardConfig.slice() : [];
            preparedStageDropName = String(stageDropName || "");
        }
        var initialized:Boolean = false;
        cancelEntryAnimation();
        cancelArenaOpening();
        var previousTimePool:StageTimePoolController = timePoolController;
        var previousWarlordRunner:WarlordSubStageRunner = warlordRunner;
        // 先从权威 manager 脱钩旧投影；清 HUD 或 Host socket 抛错不得留下
        // “新 token + 旧 manager”半初始化状态。
        timePoolController = null;
        warlordRunner = null;
        warlordActionSlot = null;
        lastWarlordActionBinding = null;
        lastWarlordActionTerminal = null;
        combatAdmission = null;
        stageMode = "invalid";
        stageValidationError = "";
        warlordConfig = null;
        try {
            clearTimePoolBestEffort(previousTimePool);
            retireWarlordRunnerBestEffort(
                previousWarlordRunner, "stage.parent-reinitialize");
            sceneManager = SceneManager.instance;
            spawner = WaveSpawner.instance;
            stageEventHandler = StageEventHandler.instance;
            data = ObjectUtil.toArray(data);
            if (data == null || data.length == 0) {
                throw new Error("stage list is empty");
            }
            if (!validateStageDrivers(data)) throw new Error(stageValidationError);

            var refsByStage:Array;
            if (stageMode == "action") {
                stageInfoList = new Array(data.length);
                for(var i = 0; i < data.length; i++){
                    stageInfoList[i] = new StageInfo(data[i]);
                }
                refsByStage = new Array(stageInfoList.length);
                for (var j:Number = 0; j < stageInfoList.length; j++) {
                    refsByStage[j] = stageInfoList[j].timePoolRefs;
                }
            } else {
                // Warlord 分支不得构造 StageInfo 或读取 BasicInformation/TimePoolRef。
                if (timePoolData != null) {
                    throw new Error("Warlord SubStage does not accept TimePools");
                }
                stageInfoList = [null];
                refsByStage = [[]];
            }
            timePoolController = new StageTimePoolController();
            initialized = timePoolController.initialize(timePoolData, refsByStage);
        } catch (initializeError) {
            trace("[StageManager] initialize exception: " + initializeError);
            initialized = false;
        }
        if (!initialized) {
            trace("[StageTimePool] invalid config: "
                + getTimePoolValidationError());
            var rejectedTimePool:StageTimePoolController = timePoolController;
            var rejectedWarlordRunner:WarlordSubStageRunner = warlordRunner;
            timePoolController = null;
            warlordRunner = null;
            stageInfoList = null;
            currentStageInfo = null;
            currentStage = -1;
            isActive = false;
            calibrationHostInitialization = false;
            cancelStoredStageStart();
            clearTimePoolBestEffort(rejectedTimePool);
            retireWarlordRunnerBestEffort(
                rejectedWarlordRunner, "stage.parent-initialize-failed");
            return false;
        }
        currentStage = -1;
        isActive = true;
        isFinished = false;
        isFailed = false;
        return true;
    }

    public function initStage():Void{
        // initialize 可能只是在选关/角斗场内异步预载。真正进入首个 substage 时才消费
        // stage-start reservation 并建立 run；后续 nextStage 的 currentStage >= 0，沿用同一 run。
        // Warlord inner Action 也走同一 frame209，但只由 manager 的临时槽分流，
        // 不推进 currentStage、不新建父 run。
        if (warlordActionSlot != null) {
            if (warlordActionSlot.phase == "entering") {
                initWarlordActionStage();
            } else if (warlordActionSlot.phase == "returning") {
                enterWarlordBoard(warlordActionSlot, "");
            } else {
                trace("[StageManager] unexpected Warlord Action reentry phase: "
                    + String(warlordActionSlot.phase));
            }
            return;
        }
        var calibrationFirstStage:Boolean = currentStage < 0
            && calibrationHostInitialization && isCalibrationHostStage();
        var initStageToken:String = stageStartToken;
        try {
        if (currentStage < 0 && !calibrationFirstStage
                && !StageRunSession.begin(String(_root.当前关卡名),
                    String(_root.当前关卡难度), stageStartToken)) {
            trace("[StageManager] stage run admission rejected at first initStage");
            var rejectedRunTimePool:StageTimePoolController = timePoolController;
            var rejectedRunWarlordRunner:WarlordSubStageRunner = warlordRunner;
            timePoolController = null;
            warlordRunner = null;
            stageInfoList = null;
            currentStageInfo = null;
            isActive = false;
            calibrationHostInitialization = false;
            cancelStoredStageStart();
            clearTimePoolBestEffort(rejectedRunTimePool);
            retireWarlordRunnerBestEffort(
                rejectedRunWarlordRunner, "stage.parent-run-admission-failed");
            return;
        }
        if (currentStage < 0) {
            if (calibrationFirstStage
                    && !StageRunSession.cancelStageStart(stageStartToken)) {
                trace("[StageManager] calibration admission token was already cancelled");
                // globals 已在 fade 前提交；即使 exact token 被外部取消，也要把
                // 本 calibration 请求交回服务端状态机恢复 snapshot，不能留下
                // calibration_active 永久挡住后续普通关卡。
                try {
                    ArenaCalibrationService.onCalibrationStageInitializationFailed(
                        stageStartToken);
                } catch (cancelledCalibrationHandoffError) {
                    trace("[StageManager] cancelled calibration handoff failed: "
                        + cancelledCalibrationHandoffError);
                }
                var rejectedCalibrationTimePool:StageTimePoolController = timePoolController;
                var rejectedCalibrationWarlordRunner:WarlordSubStageRunner = warlordRunner;
                timePoolController = null;
                warlordRunner = null;
                stageInfoList = null;
                currentStageInfo = null;
                isActive = false;
                stageStartToken = "";
                calibrationHostInitialization = false;
                clearTimePoolBestEffort(rejectedCalibrationTimePool);
                retireWarlordRunnerBestEffort(
                    rejectedCalibrationWarlordRunner,
                    "stage.parent-calibration-failed");
                return;
            }
            stageStartToken = "";
            calibrationHostInitialization = false;
        }
        if (currentStage < 0 && !commitPreparedStageRewardCache()) {
            throw new Error("prepared stage reward cache commit failed");
        }
        _root.当前为战斗地图 = true;
        // [Phase 3] NPC对话/佣兵配置 unload 已移除 — Launcher 是唯一数据源
        // NPC对话存在 MC 上（随 MC 销毁 GC），佣兵数据由 _withCleanup refcount 管理
        isCleared = false;
        currentStage++;

        if (stageMode == "warlord") {
            // Warlord 外层不把占位 world 当 Action gameworld，必须在任何 StageInfo/BasicInformation
            // /TimePoolRef 解引用之前分流。主时间轴附加的 wuxianguotu_1 过渡世界
            // 必须保留到外层沙盘成功打开；每次 inner Action 往返都由标准 fade/jump
            // 重建，不允许 service 直接删除或换深度。
            currentStageInfo = null;
            gameworld = null;
            environment = null;
            spawnPoints = null;
            if (warlordRunner != null) {
                throw new Error("Warlord runner already exists at first entry");
            }
            warlordRunner = new WarlordSubStageRunner(
                StageRunSession.getCurrentRunId(), warlordConfig.id,
                warlordConfig.scenarioRef, this, null);
            enterWarlordBoard(null, initStageToken);
            return;
        }

        initializeStageWorld(stageInfoList[currentStage], false, initStageToken);
        } catch (stageSetupError) {
            handleInitStageFailure(calibrationFirstStage, initStageToken, stageSetupError);
        }
    }

    /** 战略面板与转场互斥。首入和内层返回都绑定原 runner，取消或换局后不再开窗。 */
    private function enterWarlordBoard(returnSlot:Object, token:String):Void {
        var owner:StageManager = this;
        var runner:WarlordSubStageRunner = warlordRunner;
        var openBoard:Function = function():Void {
            if (!owner.isActive || owner.isFinished || owner.isFailed
                    || owner.stageMode != "warlord" || runner == null
                    || owner.warlordRunner !== runner || owner.warlordActionSlot != returnSlot) return;
            if (returnSlot != null) {
                owner.completeWarlordActionReturn();
                return;
            }
            if (runner.getPhase() != "idle") return;
            try {
                if (!runner.start() && runner.getPhase() == "idle") {
                    throw new Error("Warlord SubStage runner could not start");
                }
            } catch (boardError) {
                owner.handleInitStageFailure(false, token, boardError);
            }
        };
        if (!org.flashNight.arki.ui.SceneTransitionService.deferWarlordBoard(openBoard)) openBoard();
    }

    /** 普通子图与 Warlord 临时战场共用同一套物理 world 初始化。 */
    private function initializeStageWorld(
            stageInfo:StageInfo, isWarlordAction:Boolean, initStageToken:String):Void {
        cancelEntryAnimation();
        currentStageInfo = stageInfo;

        var basicInfo = currentStageInfo.basicInfo;
        var instanceInfo = currentStageInfo.instanceInfo;
        var spawnPointInfo = currentStageInfo.spawnPointInfo;
        
        gameworld = sceneManager.gameworld;
        // 演出只附着在本轮房间。共用底图的不同关卡各自选择，未配置时没有额外工作。
        delete gameworld.__mapForeground;
        if (!isWarlordAction && typeof basicInfo.Foreground == "string") {
            gameworld.__mapForeground = {profile:basicInfo.Foreground, stage:String(_root.当前关卡名),
                room:currentStage, url:basicInfo.Background, wave:0, started:0, ended:false};
            _global.ASSetPropFlags(gameworld, ["__mapForeground"], 1, false);
        }
        focusScope = org.flashNight.arki.hud.FocusTargetHudService.activateScope(gameworld, StageRunSession.getCurrentRunId(), currentStage);
        // Before environment/instance/callback side effects; SceneReady keeps its old meaning.
        if (!isWarlordAction && basicInfo != null
                && (basicInfo.Cf6MapId != undefined || basicInfo.Cf6ChapterIndex != undefined)) {
            beginCombatAdmission(gameworld, basicInfo.Cf6ChapterIndex, basicInfo.Cf6MapId);
        } else {
            combatAdmission = null;
        }
        if (!isWarlordAction) org.flashNight.arki.scene.StageIntroService.declare(gameworld,basicInfo.Intro);
        _root.d_倒计时显示._visible = false;

        stageEventHandler.init(gameworld);

        // 附加箭头出现事件
        if(!isWarlordAction && currentStage < stageInfoList.length - 1
                && currentStageInfo.autoAdvanceOnClear !== true){
            gameworld.dispatcher.subscribeOnce("Clear", function() {
                this.显示箭头();
            }, gameworld.通关箭头);
        }

        // 设置本张图结束后的过场背景
        if (basicInfo.LoadingImage) {
            _root.加载背景列表.本次背景 = basicInfo.LoadingImage;
        }

        // 设置地图尺寸
        var bglist = basicInfo.Background.split("/");
        var url = bglist[bglist.length - 1];

        var envConfig:EnvironmentConfig = WeatherSystem.getInstance().getEnvConfig();
        environment = envConfig.getStageEnv(url);
        if (!environment) {
            environment = envConfig.getStageEnvDefault();
        }
        //配置关卡环境参数
        if (basicInfo.Environment) {
            environment = EnvironmentConfig.parseEnvironmentInfo(basicInfo.Environment, environment);
        }
        envConfig.setInfiniteMapEnvInfo(environment);

        if (environment.对齐原点) {
            gameworld.背景._x = 0;
            gameworld.背景._y = 0;
        }
        if (!sceneManager.calibrateDepth(environment.Ymin, environment.Ymax)) {
            failStage();
            return;
        }
        _root.Xmax = environment.Xmax;
        _root.Xmin = environment.Xmin;
        _root.Ymax = environment.Ymax;
        _root.Ymin = environment.Ymin;
        gameworld.背景长 = environment.背景长;
        gameworld.背景高 = environment.背景高;
        
        var 游戏世界门1 = gameworld.门1;
        if (游戏世界门1 != undefined) 游戏世界门1.__battleDoorGeometry = {};
        var 门1数据 = environment.门[1];
        gameworld.门朝向 = 门1数据.Direction ? 门1数据.Direction : "右";
        
        if(门1数据.x0 && 门1数据.y0 && 门1数据.x1 && 门1数据.y1){
            游戏世界门1._x = 门1数据.x0;
            游戏世界门1._y = 门1数据.y0;
            游戏世界门1._width = 门1数据.x1 - 门1数据.x0;
            游戏世界门1._height = 门1数据.y1 - 门1数据.y0;
        }else if(gameworld.门朝向 === "左"){
            //默认过图位置为地图左边缘或右边缘
            游戏世界门1._x = _root.Xmin;
            游戏世界门1._y = _root.Ymin;
            游戏世界门1._width = 50;
            游戏世界门1._height = _root.Ymax - _root.Ymin;
        }else{
            游戏世界门1._x = _root.Xmax - 50;
            游戏世界门1._y = _root.Ymin;
            游戏世界门1._width = 50;
            游戏世界门1._height = _root.Ymax - _root.Ymin;
        }
        if(门1数据.Identifier || 门1数据.url){
            var doorPlacement:Object = org.flashNight.gesh.object.PersistedSnapshot.clone(门1数据);
            doorPlacement.x = (门1数据.x1 + 门1数据.x0) * 0.5;
            doorPlacement.y = (门1数据.y1 + 门1数据.y0) * 0.5;
            sceneManager.addInstance(doorPlacement, "Door1Instance");
        }
        gameworld.允许通行 = false;
        gameworld.关卡结束 = false;

        // 添加动态尺寸的位图层
        sceneManager.addBodyLayers(gameworld.背景长, gameworld.背景高);

        // 绘制碰撞箱
        _root.绘制地图碰撞箱();
        _root.通过数组绘制地图碰撞箱(environment.地图碰撞箱);
        
        
        // 设置玩家出生地，若未配置PlayerX或PlayerY则设置为无限过图默认位置(90,390)
        if (isNaN(basicInfo.PlayerX) || isNaN(basicInfo.PlayerY)) {
            basicInfo.PlayerX = _root.Xmin + 50;
            basicInfo.PlayerY = _root.Ymin + 60;
        }
        gameworld.出生地.是否从门加载主角 = !isWarlordAction;
        gameworld.出生地._x = basicInfo.PlayerX;
        gameworld.出生地._y = basicInfo.PlayerY;
        gameworld.出生地.是否从门加载角色 = _root.场景转换函数.是否从门加载角色;
        
        // 将上述属性设置为不可枚举
        _global.ASSetPropFlags(gameworld, ["背景", "背景长", "背景高", "门朝向", "允许通行", "关卡结束", "Xmax", "Xmin", "Ymax", "Ymin", "通关箭头", "出生地"], 1, false);

        
        spawnPoints = new Array(spawnPointInfo.length);
        var unIterables:Array = sceneManager.placeStageInstances(environment, instanceInfo, spawnPointInfo,
            spawnPoints, currentStageInfo.lightInfo, basicInfo.Background + "#" + currentStage);
        if (unIterables === undefined) {
            failStage();
            return;
        }
        gameworld.地图.僵尸型敌人总个数 = 0;
        gameworld.地图.僵尸型敌人场上实际人数 = 0;

        // 放置可拾取物
        if (currentStageInfo.pickupInfo.length > 0){
            for (var i = 0; i < currentStageInfo.pickupInfo.length; i++) {
                var pickup = currentStageInfo.pickupInfo[i];
                var params = pickup.Parameters != null ? ObjectUtil.clone(pickup.Parameters) : {};
                if(pickup.OnPickup){
                    params.onPickup = pickup.OnPickup;
                }
                _root.pickupItemManager.createCollectible(
                    pickup.Name, pickup.Value, pickup.x, pickup.y, false, params
                );
            }
        }

        // 侦听玩家位置更新事件
        if(currentStageInfo.triggerInfo.length > 0){
            gameworld.dispatcher.subscribe("HeroMoved", this.handleTriggers, this);
        }

        // 将上述影片剪辑实例设置为不可枚举
        _global.ASSetPropFlags(gameworld, unIterables, 1, false);

        if (!isWarlordAction && isCalibrationHostStage()) {
            gameworld.__resourceTransferBypass="calibration";
            org.flashNight.arki.scene.PlayerSceneLifecycle.retire("calibration_host");
            initCalibrationHostStage(basicInfo, initStageToken);
            return;
        }

        if (!isWarlordAction) {
            StageRunSession.enterStageLocation(currentStage + 1, getSubStageCount(), currentStageInfo.waveInfo != null);
            syncUnlockedStageRewards(currentStage);
            timePoolController.enterStage(currentStage);
            flushTimePoolUi();
        }
        

        // 加载进图动画
        if (!isWarlordAction && basicInfo.Animation.Load == 1) {
            beginEntryAnimation(basicInfo.Animation);
        }

        //播放场景bgm
        if(!isWarlordAction && basicInfo.BGM){
            var bgmConfig:Object = basicInfo.BGM;
            var bgmLoop:Boolean = bgmConfig.Loop === true || String(bgmConfig.Loop) == "true";
            if(bgmConfig.Command == "stop"){
                _root.soundEffectManager.stopBGMWithSource("stage");
            }else if(bgmConfig.Sequence != undefined && String(bgmConfig.Sequence) != ""){
                var bgmIndex:Number = Number(bgmConfig.Index);
                if(isNaN(bgmIndex)) bgmIndex = undefined;
                var bgmAdvance:Boolean = bgmConfig.Advance === true || String(bgmConfig.Advance) == "true";
                _root.soundEffectManager.playSequenceBGM(String(bgmConfig.Sequence),
                    "stage", bgmLoop, bgmIndex, bgmAdvance);
            }else if(bgmConfig.Command == "play"){
                _root.soundEffectManager.playBGMWithSource(bgmConfig.Title, "stage", bgmLoop, null);
            }
        }

        if (!isWarlordAction && basicInfo.CallbackFunction.Name == "角斗场加载"
                && _root.当前关卡名 == "DEATH MATCH角斗场") beginArenaOpening();

        // 调用回调函数
        if(!isWarlordAction && basicInfo.CallbackFunction.Name){
            if(basicInfo.CallbackFunction.Parameter){
                var para = _root.配置数据为数组(basicInfo.CallbackFunction.Parameter);
                _root.关卡回调函数[basicInfo.CallbackFunction.Name].apply(_root.关卡回调函数,para);
            }else{
                _root.关卡回调函数[basicInfo.CallbackFunction.Name]();
            }
        }
        
        // 加载场景
        _root.加载场景背景(basicInfo.Background);
        _root.加载后景(environment);

        // 注册关卡事件
        if(currentStageInfo.eventInfo.length > 0){
            for(var i=0; i<currentStageInfo.eventInfo.length; i++){
                stageEventHandler.subscribeStageEvent(currentStageInfo.eventInfo[i]);
            }
        }

        // 完整属性与资源均就绪后才允许 SceneReady/Start/波次启动。
        var resourceGate:Object;
        if(!isWarlordAction) {
            resourceGate=org.flashNight.arki.scene.PlayerSceneLifecycle.beginStage(gameworld,currentStage,this);
            org.flashNight.arki.scene.Cf6CheckpointService.bindEntry(resourceGate,currentBookMapId());
        }
        // 加载玩家
        if (!isWarlordAction) {
            gameworld.出生地.是否从门加载角色();
        }

        // 重置场景切换冷却计数，防止加载期间持续按键导致的穿墙问题
        _root.场景转换函数.上次切换帧数 = _root.帧计时器.当前帧数;

        // 监听关卡完成，失败，直接进入下一张图事件
        if (!isWarlordAction) {
            gameworld.dispatcher.subscribeOnce("StageFinished", this.finishStage, this);
            gameworld.dispatcher.subscribeOnce("StageFailed", this.failStage, this);
            gameworld.dispatcher.subscribeOnce("NextStage", this.nextStage, this);
        }

        // Start 事件可立即刷出友军；上图 close() 已清空刷怪器的场景引用。
        // 先绑定本图坐标与深度，波次仍在 Start 之后才启动。
        if (!isWarlordAction) spawner.prepareScene(currentStageInfo);

        if(isWarlordAction) gameworld.dispatcher.publish("Start");
        else org.flashNight.arki.scene.PlayerSceneLifecycle.finishStageSetup(resourceGate);
    }

    public function beginCombatAdmission(world:MovieClip, chapterIndex:Number, mapId:String):Object {
        if (world == null) {
            combatAdmission = null;
            return null;
        }
        var owner:Object = StageReturnFlow.worldIdentity(world);
        world.__combatAdmitted = false;
        _global.ASSetPropFlags(world, ["__combatAdmitted"], 1, true);
        combatAdmission = {
            world:world,
            owner:owner,
            manager:this,
            stage:currentStage,
            runSnapshot:org.flashNight.gesh.object.PersistedSnapshot.clone(_root._saveExt.bookRun),
            slot:String(_root.savePath),
            chapterIndex:chapterIndex,
            mapId:mapId,
            curtainReleased:false,
            narrativeDone:false,
            roomReady:false,
            failed:false,
            playerGate:null
        };
        return combatAdmission;
    }

    public function isCombatAdmissionCurrent(record:Object):Boolean {
        if (record == null || record !== combatAdmission || record.manager !== this
                || !isActive || isFinished || isFailed
                || gameworld == null || record.world !== gameworld || record.world !== _root.gameworld
                || record.owner == null || record.owner !== StageReturnFlow.worldIdentity(record.world)
                || record.stage !== currentStage || record.slot !== String(_root.savePath)) {
            return false;
        }
        return org.flashNight.arki.scene.BookRunRules.sameCf6Run(record.runSnapshot, _root._saveExt.bookRun);
    }

    public function canAdmitCombat(record:Object, gate:Object):Boolean {
        var bridge:Object = org.flashNight.arki.scene.PlayerSceneLifecycle;
        return isCombatAdmissionCurrent(record)
            && !record.failed
            && gate != null
            && gate.manager === this
            && gate.world === record.owner
            && gate.stage === record.stage
            && bridge.isReady(gate)
            && gate.published === true
            && record.curtainReleased === true
            && record.narrativeDone === true
            && record.roomReady === true
            && record.world.__stageIntroExecutionHeld !== true;
    }

    private function matchesCombatAdmission(world:Object, owner:Object):Boolean {
        return isCombatAdmissionCurrent(combatAdmission)
            && combatAdmission.failed !== true
            && world === combatAdmission.world
            && owner === combatAdmission.owner;
    }

    private function retryCombatAdmissionGate():Void {
        if (!isCombatAdmissionCurrent(combatAdmission) || combatAdmission.failed === true) return;
        var gate:Object = combatAdmission.playerGate;
        if (gate != null) onPlayerReady(gate);
    }

    public function noteCurtainReleased(world:Object, owner:Object):Boolean {
        if (!matchesCombatAdmission(world, owner)) return false;
        combatAdmission.curtainReleased = true;
        retryCombatAdmissionGate();
        return true;
    }

    public function noteNarrativeDone(world:Object, owner:Object, chapterIndex:Number):Boolean {
        if (!matchesCombatAdmission(world, owner)) return false;
        if (combatAdmission.chapterIndex != undefined && chapterIndex != undefined
                && combatAdmission.chapterIndex !== chapterIndex) return false;
        combatAdmission.narrativeDone = true;
        retryCombatAdmissionGate();
        return true;
    }

    public function noteRoomReady(world:Object, owner:Object, mapId:String):Boolean {
        if (!matchesCombatAdmission(world, owner)) return false;
        if (combatAdmission.mapId != undefined && mapId != undefined && mapId != ""
                && combatAdmission.mapId !== mapId) return false;
        combatAdmission.roomReady = true;
        retryCombatAdmissionGate();
        return true;
    }

    public function noteCombatAdmissionFailed(world:Object, owner:Object):Boolean {
        if (combatAdmission == null || combatAdmission.manager !== this) return false;
        if (world != null && combatAdmission.world !== world) return false;
        if (owner != null && combatAdmission.owner !== owner) return false;
        revokeCombatAdmission(combatAdmission);
        return true;
    }

    private function revokeCombatAdmission(record:Object):Void {
        if (record == null) return;
        record.failed = true;
        // MovieClip references can resolve to a same-path replacement. Only the
        // captured plain owner and current record may revoke its world flag.
        if (record === combatAdmission && record.manager === this && record.world != null
                && record.owner === StageReturnFlow.worldIdentity(record.world)) {
            record.world.__combatAdmitted = false;
        }
    }

    // SceneReady 必须继续驱动相机和揭幕。等待的只有影片、Start 和波次。
    private function beginEntryAnimation(animation:Object):Void {
        var pause:Boolean = animation.Pause == 1;
        if (!org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()) {
            _root.最上层加载外部动画(animation.Path, pause);
            return;
        }
        if (gameworld.__stageIntroExecutionHeld === true) {
            throw new Error("entry movie conflicts with stage intro");
        }
        var s:Object = {manager:this, world:gameworld, owner:StageReturnFlow.worldIdentity(gameworld),
            stage:currentStage, token:gameworld.__stageReturnToken, path:animation.Path,
            projection:_root.淡出动画.__transitionProjectionIdentity, pause:pause, gate:null};
        entryAnimation = s;
        var bus:EventBus = EventBus.getInstance();
        if (!bus.subscribe("SceneTransitionReleased", this.onEntryReleased, this)
                || !bus.subscribe("SceneTransitionCancelled", this.onEntryCancelled, this)) {
            throw new Error("entry movie transition subscription failed");
        }
        if (org.flashNight.arki.scene.CutsceneService.requiresPause(s.path, pause)) {
            gameworld.__entryMovieHeld = true;
            _global.ASSetPropFlags(gameworld, ["__entryMovieHeld"], 1, true);
            var lease:String = org.flashNight.arki.pause.PauseManager.lease(true, "entry_movie");
            // 暂停观察者可以同步换图。不能把刚取得的租约写回已撤销的请求。
            if (entryAnimation !== s) {
                org.flashNight.arki.pause.PauseManager.releaseLease(lease);
                return;
            }
            s.lease = lease;
        }
        traceEntryAnimation(s, "waiting");
    }

    private function currentEntryAnimation(s:Object):Boolean {
        return s != null && entryAnimation === s && isActive && !isFailed && !isFinished
            && currentStage === s.stage && gameworld != null && gameworld === _root.gameworld
            && gameworld === s.world && s.owner != null && gameworld.__stageReturnWorldIdentity === s.owner
            && gameworld.__stageReturnToken === s.token && s.projection === _root.淡出动画.__transitionProjectionIdentity;
    }

    private function traceEntryAnimation(s:Object, phase:String):Void {
        if (typeof _root.server.sendServerMessage != "function") return;
        try {
            _root.server.sendServerMessage("[EntryMovie] " + phase + " stage=" + s.stage + " path=" + s.path
                + " frame=" + _root.server.gameFrame + " active=" + StageRunSession.getRunAuthority().activeFrames
                + " paused=" + _root.暂停 + " owner=" + org.flashNight.arki.pause.PauseManager.getObservationOwner()
                + " x=" + gameworld[_root.控制目标]._x + " fade=" + _root.淡出动画._currentframe + " ms=" + getTimer());
        } catch (logError) {}
    }

    private function unsubscribeEntryAnimation():Void {
        var bus:EventBus = EventBus.getInstance();
        bus.unsubscribe("SceneTransitionReleased", this.onEntryReleased, this);
        bus.unsubscribe("SceneTransitionCancelled", this.onEntryCancelled, this);
    }

    private function onEntryCancelled(projection:Object):Void {
        if (entryAnimation != null && entryAnimation.projection === projection) cancelEntryAnimation();
    }

    public function cancelWorldEntryAnimation(owner:Object):Void {
        if (entryAnimation != null && entryAnimation.owner === owner) cancelEntryAnimation();
    }

    private function cancelEntryAnimation():Void {
        var s:Object = entryAnimation;
        if (s == null) return;
        entryAnimation = null;
        if (!s.dispatching) unsubscribeEntryAnimation();
        if (s.world.__stageReturnWorldIdentity === s.owner) {
            delete s.world.__entryMovieHeld;
            if (!s.resumed && s.world.__playerSceneGate != null) {
                s.world.__playerSceneGate.entryCancelled = true;
            }
        }
        s.gate = null;
        s.manager = null;
        if (s.lease != null) org.flashNight.arki.pause.PauseManager.releaseLease(s.lease);
    }

    private function onEntryReleased(world:Object, token:String, owner:Object):Void {
        var s:Object = entryAnimation;
        if (s == null || s.dispatching) return;
        if (!currentEntryAnimation(s)) { cancelEntryAnimation(); return; }
        if (world !== s.world || owner !== s.owner || token !== s.token
                || org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()) return;
        s.dispatching = true;
        unsubscribeEntryAnimation();
        traceEntryAnimation(s, "released");
        var recover:Function = EventBus.getInstance().createDispatchRecoveryToken();
        try {
            // 本地接管与首帧分开。旧 Host 没有首帧回执时由同一次播放的终态接续。
            s.accepted = _root.最上层加载外部动画(s.path, s.pause, s) === true;
        } catch (err) {
            recover();
            s.failure = err;
        }
        if (entryAnimation !== s) return;
        if (!currentEntryAnimation(s)) { cancelEntryAnimation(); return; }
        if (!s.accepted) {
            s.handed = true;
            finishEntryAnimation(s, "failed");
            return;
        }
        // 影像服务已持有自己的租约。等待首帧只保留 Start 门，不重复持有暂停。
        var lease:String = s.lease;
        s.lease = null;
        if (lease != null) org.flashNight.arki.pause.PauseManager.releaseLease(lease);
        if (entryAnimation !== s) return;
        traceEntryAnimation(s, "accepted");
        s.handed = true;
        if (s.result != null) finishEntryAnimation(s, s.result);
        else if (!s.awaitPaint) finishEntryAnimation(s, "immediate");
    }

    public function finishEntryAnimation(s:Object, result:String):Void {
        if (s == null || entryAnimation !== s || !s.dispatching) return;
        if (!currentEntryAnimation(s)) { cancelEntryAnimation(); return; }
        // 同步回退或异常可在 play 返回前回调。先记结果，交接完成后再恢复。
        if (!s.handed) { s.result = result; return; }
        var gate:Object = s.gate;
        s.resumed = result != "failed" && result != "cancelled";
        cancelEntryAnimation();
        if (result == "cancelled" || entryAnimation != null || gameworld !== _root.gameworld
                || gameworld.__stageReturnWorldIdentity !== s.owner || currentStage !== s.stage
                || s.projection !== _root.淡出动画.__transitionProjectionIdentity || !isActive || isFailed || isFinished) return;
        traceEntryAnimation(s, result);
        if (result == "failed") {
            handleInitStageFailure(false, stageStartToken, s.failure == null ? "entry movie rejected" : s.failure);
            return;
        }
        if (gate == null || gate !== gameworld.__playerSceneGate) return;
        var recover:Function = EventBus.getInstance().createDispatchRecoveryToken();
        try {
            onPlayerReady(gate);
            if (gate.started && gate.wavesStarted && gate === gameworld.__playerSceneGate) traceEntryAnimation(s, "started");
        } catch (startError) {
            recover();
            org.flashNight.arki.scene.PlayerSceneLifecycle.failInitialization(gate, startError);
        }
    }

    // 玩家角斗场的首批对手由 XML 回调直接创建，不经过 WaveSpawner。
    // 保持场景、装扮、相机与撤幕推进，只冻结战斗。斗兽标定在回调前已分流。
    private function beginArenaOpening():Void {
        cancelArenaOpening();
        var owner:Object = StageReturnFlow.worldIdentity(gameworld);
        if (owner == null || !org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()) {
            throw new Error("arena entry requires a live scene transition");
        }
        arenaOpening = {owner:owner, stage:currentStage, gate:null, released:false,
            remaining:ARENA_PREPARE_MS, projection:_root.淡出动画.__transitionProjectionIdentity};
        arenaOpening.lease = org.flashNight.arki.pause.PauseManager.lease(true, "arena_opening");
        EventBus.getInstance().subscribe("SceneTransitionReleased", this.onArenaReleased, this);
    }

    private function currentArenaOpening(s:Object):Boolean {
        return s != null && s === arenaOpening && isActive && !isFailed && !isFinished
            && currentStage === s.stage && gameworld != null && gameworld === _root.gameworld
            && gameworld.__stageReturnWorldIdentity === s.owner;
    }

    private function onArenaReleased(world:Object, token:String, identity:Object):Void {
        var s:Object = arenaOpening;
        if (!currentArenaOpening(s) || s.released || world !== gameworld || s.owner !== identity
                || s.projection !== _root.淡出动画.__transitionProjectionIdentity) return;
        s.released = true;
        s.lastFrame = _root.server.currentFrame;
        if (s.gate != null && !org.flashNight.arki.pause.PauseManager.isPausedExcept(s.lease)) {
            s.lastMs = getTimer();
            ArenaOpening.showPreparation(s, ARENA_PREPARE_MS);
        }
    }

    private function cancelArenaOpening():Void {
        if (gameworld != null && gameworld.__arenaFirstTurn != null) delete gameworld.__arenaFirstTurn;
        var s:Object = arenaOpening;
        if (s == null) return;
        arenaOpening = null;
        if (s.cue != null) s.cue.removeMovieClip();
        EventBus.getInstance().unsubscribe("SceneTransitionReleased", this.onArenaReleased, this);
        org.flashNight.arki.pause.PauseManager.releaseLease(s.lease);
    }

    // StageManager.tick 在暂停期间仍按画面帧调用。只豁免自己的租约，其他暂停不消耗准备期。
    private function tickArenaOpening():Void {
        var s:Object = arenaOpening;
        if (!currentArenaOpening(s)) {
            cancelArenaOpening();
            return;
        }
        if (!s.released || s.lastFrame === _root.server.currentFrame) return;
        s.lastFrame = _root.server.currentFrame;
        if (s.gate == null || org.flashNight.arki.pause.PauseManager.isPausedExcept(s.lease)
                || !org.flashNight.arki.scene.PlayerSceneLifecycle.isReady(s.gate)) {
            s.lastMs = null;
            if (s.cue != null) s.cue._visible = false;
            return;
        }
        // 低帧率下按实际时间计，单次卡顿不能耗完整个准备期。面板恢复后重新取时间基准。
        var now:Number = getTimer();
        if (s.lastMs != null) s.remaining -= Math.min(ARENA_PREPARE_MS / 2, Math.max(0, now - s.lastMs));
        s.lastMs = now;
        if (s.remaining > 0) {
            ArenaOpening.showPreparation(s, ARENA_PREPARE_MS);
            return;
        }
        var gate:Object = s.gate;
        cancelArenaOpening();
        if (gate.world !== gameworld.__stageReturnWorldIdentity || gate !== gameworld.__playerSceneGate
                || !isActive || isFailed || isFinished) return;
        ArenaOpening.armFirstTurn(gameworld, s.owner);
        onPlayerReady(gate);
    }

    /** 只接受本次世界/关卡的完成闩锁；事件重入后再次检查身份。 */
    public function onPlayerReady(gate:Object):Void {
        var bridge:Object=org.flashNight.arki.scene.PlayerSceneLifecycle;
        if(gate.manager!==this || !bridge.isReady(gate) || gate.published!==true || gate.wavesStarted===true
                || gate.startDispatching===true) return;
        if (gate.entryCancelled === true) return;
        if (entryAnimation != null) {
            if (currentEntryAnimation(entryAnimation) && gate.world === entryAnimation.owner
                    && gate.stage === entryAnimation.stage && gate === gameworld.__playerSceneGate) {
                entryAnimation.gate = gate;
            }
            return;
        }
        if (arenaOpening != null) {
            if (gate.world === arenaOpening.owner && gate.stage === arenaOpening.stage) arenaOpening.gate = gate;
            return;
        }
        var admission:Object=this.combatAdmission;
        var cf6Gated:Boolean=admission!=null || gameworld.__combatAdmitted!==undefined;
        if(cf6Gated && this.isCombatAdmissionCurrent(admission)
                && gate.world===admission.owner && gate.stage===admission.stage) {
            admission.playerGate=gate;
        }
        var introHeld:Boolean=org.flashNight.arki.scene.StageIntroService.deferStart(gate);
        if(cf6Gated) {
            if(introHeld || !this.canAdmitCombat(admission,gate)) return;
            gameworld.__combatAdmitted=true;
            org.flashNight.arki.scene.BookRunClock.tick();
        } else if(introHeld) {
            return;
        }
        gate.startDispatching=true;
        if(gate.started!==true) {
            gate.started=true;
            try {
                gameworld.dispatcher.publish("Start");
                org.flashNight.arki.scene.StageIntroService.noteStart("start_published");
            } catch(startError) {
                gate.startDispatching=false;
                if(cf6Gated && admission!=null) {
                    revokeCombatAdmission(admission);
                }
                onPlayerInitializationFailed(gate,startError);
                return;
            }
        }
        gate.startDispatching=false;
        if(!bridge.isReady(gate) || gate.wavesStarted===true
                || org.flashNight.arki.scene.StageIntroService.deferStart(gate)) {
            if(cf6Gated && admission!=null && !bridge.isReady(gate)) {
                revokeCombatAdmission(admission);
            }
            return;
        }
        if(cf6Gated) {
            if(!this.canAdmitCombat(this.combatAdmission,gate) || gameworld.__combatAdmitted!==true) {
                if(admission!=null) {
                    revokeCombatAdmission(admission);
                }
                return;
            }
        }
        // wavesStarted 是初始化闩；init 先建立可恢复的轮，再由 WaveSpawner 在
        // 聚合暂停解除后的有效游戏帧提交首波配额/出生门/HUD/WaveStarted。
        gate.wavesStarted=true;
        if(currentStageInfo.waveInfo!=null) spawner.init(currentStageInfo);
        org.flashNight.arki.scene.StageIntroService.noteStart("waves_initialized");
    }

    /** 出生同步/延迟尾部统一复用 initStage 的失败返回权威。 */
    public function onPlayerInitializationFailed(gate:Object,error:Object):Void {
        if(gate.manager!==this || gameworld!==_root.gameworld || gameworld.__playerSceneGate!==gate
                || gate.world!==org.flashNight.arki.scene.StageReturnFlow.worldIdentity(gameworld)
                || currentStage!==gate.stage || !isActive || isFinished || isFailed) return;
        noteCombatAdmissionFailed(gameworld, gate.world);
        handleInitStageFailure(false,stageStartToken,error);
    }

    /** Warlord runner 的业务终态；Slice 1 只有一个 SubStage。 */
    public function onWarlordSubStageTerminal(event:Object):Void {
        if (!isActive || isFinished || isFailed || warlordRunner == null
                || stageMode != "warlord" || event == null) return;
        if (event.terminal == "CompleteSubStage") {
            isCleared = true;
            org.flashNight.arki.hud.FocusTargetHudService.endEncounter(focusScope);
            isFinished = true;
            clearTimePoolBestEffort(timePoolController);
        StageRunSession.finish("victory");
            try {
                _root.关卡结束();
            } catch (warlordFinishCallbackError) {
                trace("[StageManager] Warlord finish callback failed: "
                    + warlordFinishCallbackError);
            }
            return;
        }
        if (event.terminal == "FailStage") {
            isFailed = true;
            org.flashNight.arki.hud.FocusTargetHudService.endEncounter(focusScope);
            clearTimePoolBestEffort(timePoolController);
            StageRunSession.finish("failure");
            hideNativeStageUiBestEffort();
            showWarlordStageHint("军阀演习失败，请返回基地后重新进入。");
        }
    }

    /** Suspended/Unknown 保留技术冻结事实，但不能生成下一代或复活旧局。 */
    public function onWarlordSubStageFrozen(event:Object):Void {
        if (!isActive || isFinished || isFailed || warlordRunner == null
                || stageMode != "warlord") return;
        showWarlordStageHint(
            "军阀演习连接中断，本局已冻结且不会重开；请返回基地后重新进入。");
    }

    /** not_started 是本次父 GameStage 的启动失败，不暴露重试旁路。 */
    public function onWarlordSubStageStartFailed(event:Object):Void {
        if (!isActive || isFinished || isFailed || warlordRunner == null
                || stageMode != "warlord") return;
        isFailed = true;
        clearTimePoolBestEffort(timePoolController);
        StageRunSession.finish("failure");
        hideNativeStageUiBestEffort();
        showWarlordStageHint("军阀演习启动失败，请返回基地后重新进入。");
    }

    /**
     * Warlord 内部 Action 只预留一个临时 StageInfo 槽，并复用主时间轴的标准
     * wuxianguotu_1 淡出/跳帧。这里不创建第二个 StageRunSession。
     */
    public function inspectWarlordActionEncounter(binding:Object):Object {
        if (!isActive || isFinished || isFailed || warlordRunner == null
                || stageMode != "warlord") {
            return rejectedWarlordAction("warlord_runner_inactive");
        }
        if (!isValidWarlordActionBinding(binding)
                || binding.outerRunId !== StageRunSession.getCurrentRunId()) {
            return rejectedWarlordAction("invalid_binding");
        }
        if (warlordActionSlot != null) {
            if (sameWarlordActionBinding(
                    warlordActionSlot.binding, binding)) {
                return {accepted:true, disposition:"duplicate",
                    phase:warlordActionSlot.phase};
            }
            return rejectedWarlordAction("encounter_active");
        }
        // 旧请求的 ACK 丢失时只重放冻结 terminal；不得重建战斗。
        if (lastWarlordActionTerminal != null
                && sameWarlordActionBinding(
                    lastWarlordActionBinding, binding)) {
            return {accepted:true, disposition:"duplicate",
                terminal:cloneWarlordActionTerminal(
                    lastWarlordActionTerminal)};
        }

        return {accepted:true, disposition:"fresh", phase:"prepared"};
    }

    public function beginWarlordActionEncounter(
            binding:Object, control:Object):Object {
        var inspected:Object = inspectWarlordActionEncounter(binding);
        if (inspected == null || inspected.accepted !== true
                || inspected.disposition !== "fresh") {
            return inspected;
        }

        var stageInfo:StageInfo;
        try {
            stageInfo = new StageInfo(createWarlordActionStageData());
        } catch (stageInfoError) {
            var invalidStage:Object = createWarlordActionTerminal(
                binding, "not_started", "action.stage-info-invalid", null);
            rememberWarlordActionTerminal(binding, invalidStage);
            return {accepted:true, disposition:"not_started",
                terminal:invalidStage};
        }
        try {
            var prepared:Object = org.flashNight.arki.scene
                .WarlordActionEncounterService.prepareCombat(binding, control);
            if (prepared == null || prepared.success !== true) {
                var prepareReason:String = String(prepared != null
                    ? prepared.reasonCode : "action.prepare-failed");
                var prepareTerminal:Object = createWarlordActionTerminal(
                    binding, "not_started", prepareReason, null);
                rememberWarlordActionTerminal(binding, prepareTerminal);
                return {accepted:true, disposition:"not_started",
                    terminal:prepareTerminal};
            }

            // 槽必须先于不可逆 fade 提交，throw-after-commit 才能由 frame209 认领。
            warlordActionSlot = {
                phase:"entering",
                binding:cloneWarlordActionBinding(binding),
                control:ObjectUtil.clone(control),
                stageInfo:stageInfo,
                combatFact:null,
                transitionCommitted:false
            };
            publishWarlordActionLifecycle("transition_request",
                String(binding.encounterId));
            var transition:Object = requestWarlordActionTransition();
            if (transition == null || transition.success !== true) {
                var transitionReason:String = String(transition != null
                    ? transition.reasonCode : "action.native-fade-unavailable");
                return rollbackWarlordActionStart(
                    binding, transitionReason);
            }
            warlordActionSlot.transitionCommitted = true;
            publishWarlordActionLifecycle("transition_committed",
                String(binding.encounterId));
            return acceptedWarlordActionTransition();
        } catch (beginError) {
            // 任意 throw 后先查看物理 fade 事实：已提交时必须继续由 frame209
            // 认领并回 admission；只有明确未提交才允许回滚 prepared/slot。
            if (warlordActionSlot != null
                    && sameWarlordActionBinding(
                        warlordActionSlot.binding, binding)
                    && isWarlordActionTransitionCommitted()) {
                warlordActionSlot.transitionCommitted = true;
                publishWarlordActionLifecycle("transition_recovered",
                    String(binding.encounterId));
                return acceptedWarlordActionTransition();
            }
            trace("[StageManager] Warlord Action begin failed before commit: "
                + beginError);
            return rollbackWarlordActionStart(
                binding, "action.begin-threw-before-commit");
        }
    }

    /** 战术结果先冻结，再提交返回战略世界的同一标准 fade。 */
    public function completeWarlordActionEncounter(
            binding:Object, result:Object):Object {
        if (!isActive || isFinished || isFailed || warlordActionSlot == null
                || warlordActionSlot.phase != "active"
                || !sameWarlordActionBinding(
                    warlordActionSlot.binding, binding)) {
            return rejectedWarlordAction("no_active_world");
        }
        // 战斗层只冻结事实；terminal 必须等标准 frame209 已完成物理回收后
        // 在 completeWarlordActionReturn 中一次性构造，禁止 completed→unknown 改写。
        warlordActionSlot.combatFact = {
            status:"completed",
            reasonCode:"action.completed",
            result:ObjectUtil.clone(result)
        };
        warlordActionSlot.phase = "returning";
        warlordActionSlot.transitionCommitted = false;
        // 提前释放控制、相机和全局引用；最终清理真值只在 frame209 读取。
        org.flashNight.arki.scene.WarlordActionEncounterService
            .releaseCombatForReturn(binding);
        continueWarlordActionReturn();
        return {accepted:true, disposition:"return_pending",
            reasonCode:"scene_cleanup_pending"};
    }

    /** 技术异常冻结成 Unknown，但仍走同一返回跳帧，不直接销毁 world。 */
    public function freezeWarlordActionEncounter(
            binding:Object, reasonCode:String):Object {
        if (warlordActionSlot == null
                || !sameWarlordActionBinding(
                    warlordActionSlot.binding, binding)) {
            return rejectedWarlordAction("no_active_world");
        }
        if (warlordActionSlot.combatFact == null) {
            warlordActionSlot.combatFact = {
                status:"unknown",
                reasonCode:normalizeWarlordActionReason(reasonCode),
                result:null
            };
        }
        warlordActionSlot.phase = "returning";
        warlordActionSlot.transitionCommitted = false;
        org.flashNight.arki.scene.WarlordActionEncounterService
            .releaseCombatForReturn(binding);
        continueWarlordActionReturn();
        return {accepted:false, disposition:"frozen",
            reasonCode:warlordActionSlot.combatFact.reasonCode};
    }

    public function getWarlordActionEncounterSnapshot():Object {
        if (!isActive || stageMode != "warlord") {
            return {phase:"unavailable", outerRunId:"",
                binding:null, lastTerminal:null};
        }
        return {
            phase:warlordActionSlot == null
                ? "idle" : String(warlordActionSlot.phase),
            outerRunId:StageRunSession.getCurrentRunId(),
            binding:warlordActionSlot == null
                ? cloneWarlordActionBinding(lastWarlordActionBinding)
                : cloneWarlordActionBinding(warlordActionSlot.binding),
            lastTerminal:cloneWarlordActionTerminal(lastWarlordActionTerminal)
        };
    }

    /** frame209 只认领 manager 已经先于 fade 建立的 entering 槽。 */
    private function initWarlordActionStage():Void {
        var slot:Object = warlordActionSlot;
        if (slot == null || slot.phase != "entering") return;
        slot.phase = "activating";
        publishWarlordActionLifecycle("frame209_claimed",
            String(slot.binding.encounterId));
        try {
            initializeStageWorld(slot.stageInfo, true, "");
            publishWarlordActionLifecycle("stage_world_initialized",
                String(slot.binding.encounterId));
            var activated:Object = org.flashNight.arki.scene
                .WarlordActionEncounterService.activateCombat(
                    gameworld, slot.binding, slot.control);
            if (activated == null || activated.success !== true) {
                throw new Error(String(activated != null
                    ? activated.reasonCode : "action.activation-failed"));
            }
            slot.phase = "active";
            _root.当前为战斗地图 = true;
            publishWarlordActionLifecycle("combat_activated",
                String(slot.binding.encounterId));
        } catch (activationError) {
            trace("[StageManager] Warlord Action activation failed: "
                + activationError);
            slot.combatFact = {
                status:"unknown",
                reasonCode:"action.activation-failed",
                result:null
            };
            slot.phase = "returning";
            slot.transitionCommitted = false;
            // initialize 可能在 service 消费 prepared binding 之前失败；同时清理
            // prepared 与 active 两个阶段，避免下一次进攻永久命中 combat-prepared。
            org.flashNight.arki.scene.WarlordActionEncounterService
                .cancelPreparedCombat(slot.binding);
            org.flashNight.arki.scene.WarlordActionEncounterService
                .releaseCombatForReturn(slot.binding);
            continueWarlordActionReturn();
        }
    }

    /** 战斗结果冻结后只负责提交 canonical fade；忙碌时由既有 manager tick 重试。 */
    private function continueWarlordActionReturn():Void {
        var slot:Object = warlordActionSlot;
        if (slot == null || slot.phase != "returning"
                || slot.transitionCommitted === true) return;
        var transition:Object = requestWarlordActionTransition();
        if (transition != null && transition.success === true) {
            slot.transitionCommitted = true;
            return;
        }
        trace("[StageManager] Warlord Action return fade pending: "
            + String(transition != null
                ? transition.reasonCode : "native-fade-unavailable"));
    }

    /** 返回 frame209 已证明旧 world 经 SceneManager.removeGameWorld 清除。 */
    private function completeWarlordActionReturn():Void {
        var slot:Object = warlordActionSlot;
        if (slot == null || slot.phase != "returning"
                || slot.transitionCommitted !== true
                || slot.combatFact == null) return;
        var binding:Object = cloneWarlordActionBinding(slot.binding);
        var cleanupComplete:Boolean = org.flashNight.arki.scene
            .WarlordActionEncounterService.completeCombatReturn(binding);
        var terminalStatus:String = String(slot.combatFact.status);
        var terminalReason:String = String(slot.combatFact.reasonCode);
        var terminalResult:Object = ObjectUtil.clone(slot.combatFact.result);
        if (!cleanupComplete && terminalStatus === "completed") {
            terminalStatus = "unknown";
            terminalReason = "action.cleanup-incomplete";
            terminalResult = null;
        }
        // terminal 在旧 world 已经由标准 SceneManager 移除后只构造一次。
        var terminal:Object = createWarlordActionTerminal(
            binding, terminalStatus, terminalReason, terminalResult);

        // fresh world 继续由 SceneManager 持有，StageManager 不把战略占位 world
        // 误当成 Action stage，也不推进父 currentStage。
        gameworld = null;
        currentStageInfo = null;
        environment = null;
        spawnPoints = null;
        rememberWarlordActionTerminal(binding, terminal);
        warlordActionSlot = null;
        org.flashNight.arki.scene.WarlordActionEncounterService
            .deliverTerminal(terminal);
    }

    /** 调用抛错但 playhead 已进入 exact fade 视为已提交，避免重复跳帧。 */
    private function requestWarlordActionTransition():Object {
        var fade:Object = _root.淡出动画;
        if (fade == undefined || typeof fade.淡出跳转帧 != "function") {
            return {success:false, reasonCode:"action.native-fade-missing"};
        }
        if (Number(fade._currentframe) == 2) {
            return String(fade.跳转帧) === WARLORD_ACTION_SCENE_LINKAGE
                ? {success:true, alreadyCommitted:true}
                : {success:false, reasonCode:"action.native-fade-busy"};
        }
        var threw:Boolean = false;
        try {
            fade.淡出跳转帧(WARLORD_ACTION_SCENE_LINKAGE);
        } catch (fadeError) {
            threw = true;
            trace("[StageManager] Warlord Action fade threw: " + fadeError);
        }
        var committed:Boolean = _root.淡出动画 === fade
            && isWarlordActionTransitionCommitted();
        if (!committed) {
            return {success:false, reasonCode:threw
                ? "action.native-fade-threw-before-commit"
                : "action.native-fade-not-accepted"};
        }
        return {success:true, committedAfterThrow:threw};
    }

    private function isWarlordActionTransitionCommitted():Boolean {
        var fade:Object = _root.淡出动画;
        return fade != undefined
            && String(fade.跳转帧) === WARLORD_ACTION_SCENE_LINKAGE
            && Number(fade._currentframe) == 2;
    }

    private static function acceptedWarlordActionTransition():Object {
        return {accepted:true, disposition:"transition_pending",
            reasonCode:"scene_transition_pending"};
    }

    /** 未提交启动的唯一回滚点；若物理 fade 已提交则拒绝伪造 not_started。 */
    private function rollbackWarlordActionStart(
            binding:Object, reasonCode:String):Object {
        var exactSlot:Boolean = warlordActionSlot != null
            && sameWarlordActionBinding(warlordActionSlot.binding, binding);
        if (exactSlot && (warlordActionSlot.transitionCommitted === true
                || isWarlordActionTransitionCommitted())) {
            warlordActionSlot.transitionCommitted = true;
            return acceptedWarlordActionTransition();
        }
        if (exactSlot) warlordActionSlot = null;
        try {
            org.flashNight.arki.scene.WarlordActionEncounterService
                .cancelPreparedCombat(binding);
        } catch (cancelError) {
            trace("[StageManager] Warlord prepared rollback failed: "
                + cancelError);
        }
        var terminal:Object = createWarlordActionTerminal(
            binding, "not_started", reasonCode, null);
        rememberWarlordActionTerminal(binding, terminal);
        return {accepted:true, disposition:"not_started", terminal:terminal};
    }

    private function createWarlordActionStageData():Object {
        return {
            BasicInformation:{
                Background:WARLORD_ACTION_BACKGROUND,
                PlayerX:895,
                PlayerY:430,
                Environment:{Default:false},
                Animation:{},
                CallbackFunction:{}
            },
            Instances:{Instance:[]},
            SpawnPoint:{Point:[]},
            Pickups:{Pickup:[]},
            Wave:{SubWave:[]},
            Event:[],
            Trigger:[],
            TimePoolRef:[]
        };
    }

    private function createWarlordActionTerminal(binding:Object,
            status:String, reasonCode:String, result:Object):Object {
        return {
            schema:WARLORD_ACTION_TERMINAL_SCHEMA,
            outerRunId:binding.outerRunId,
            encounterId:binding.encounterId,
            requestId:binding.requestId,
            inputDigest:binding.inputDigest,
            status:status,
            reasonCode:normalizeWarlordActionReason(reasonCode),
            result:result
        };
    }

    private function rememberWarlordActionTerminal(
            binding:Object, terminal:Object):Void {
        lastWarlordActionBinding = cloneWarlordActionBinding(binding);
        lastWarlordActionTerminal = cloneWarlordActionTerminal(terminal);
    }

    /** 每帧在 WaveSpawner.tick() 之后调用，使同帧通关优先于超时。 */
    public function tick():Void {
        if (entryAnimation != null && !currentEntryAnimation(entryAnimation)) cancelEntryAnimation();
        if (arenaOpening != null) tickArenaOpening();
        if (gameworld != null && gameworld.__arenaFirstTurn != null) {
            ArenaOpening.tickFirstTurn(this, gameworld.__arenaFirstTurn);
        }
        if (org.flashNight.arki.dialogue.NativeDialogueService.isCompletingStage()) return;
        if (isActive && !isFinished && !isFailed && _root.暂停 !== true
                && _root.server.gameFrameAdvanced !== false
                && gameworld.__stageIntroExecutionHeld !== true && gameworld.__combatAdmitted !== false) {
            StageRunSession.tick();
            if (!isCleared && gameworld != null && ++secondaryClock >= 15) {
                secondaryClock = 0;
                refreshSecondaryObjective();
            }
        }
        org.flashNight.arki.scene.WarlordActionEncounterService
            .retryPendingTerminal();
        if (warlordActionSlot != null
                && warlordActionSlot.phase == "returning") {
            continueWarlordActionReturn();
            return;
        }
        if (warlordActionSlot != null
                && warlordActionSlot.phase == "active") {
            org.flashNight.arki.scene.WarlordActionEncounterService.tick();
            return;
        }
        if (!isActive || isCleared || isFinished || isFailed
                || gameworld == null || timePoolController == null
                || _root.暂停 === true || _root.server.gameFrameAdvanced === false
                || gameworld.__stageIntroExecutionHeld === true || gameworld.__combatAdmitted === false) {
            return;
        }

        var expiredPoolId:String = timePoolController.tick(true);
        flushTimePoolUi();
        if (expiredPoolId != null && !isCleared && !isFinished && !isFailed) {
            trace("[StageTimePool] expired: " + expiredPoolId);
            failStage();
        }
    }

    /** Explicit modifier operation; normal combat clear still enforces objectives. */
    public function debugClearStage():Boolean {
        if (!isActive || isFinished || isFailed || stageMode == "warlord") return false;
        org.flashNight.arki.scene.BaseSiegeController.prepareDebugClear(this, gameworld);
        org.flashNight.arki.scene.NewcomerRescueController.prepareDebugClear(this, gameworld);
        if (spawner != null && spawner.isActive) {
            spawner.currentWave = Math.max(0, spawner.totalWave - 1);
            spawner.isFinished = true;
            spawner.isActive = false;
        }
        clearStage();
        return isCleared === true;
    }

    public function currentBookMapId():String {
        return currentStageInfo == null ? "" : String(currentStageInfo.basicInfo.Cf6MapId);
    }

    public function currentBookChapterIndex(world:Object, owner:Object):Number {
        if (combatAdmission != null
                && (world == null || combatAdmission.world === world)
                && (owner == null || combatAdmission.owner === owner)
                && typeof combatAdmission.chapterIndex == "number"
                && !isNaN(combatAdmission.chapterIndex)) {
            return combatAdmission.chapterIndex;
        }
        if (currentStageInfo != null && currentStageInfo.basicInfo != null
                && (world == null || gameworld === world)
                && typeof currentStageInfo.basicInfo.Cf6ChapterIndex == "number"
                && !isNaN(currentStageInfo.basicInfo.Cf6ChapterIndex)) {
            return currentStageInfo.basicInfo.Cf6ChapterIndex;
        }
        if (isActive && (world == null || gameworld === world) && currentStage >= 0) {
            return currentStage;
        }
        return -1;
    }

    public function clearStage():Void{
        if(!isActive || isFinished || isFailed || arenaOpening != null || gameworld.__stageIntroExecutionHeld === true
                || gameworld.__combatAdmitted === false) return;
        if (org.flashNight.arki.scene.LeeAssaultService.interceptClear(this, gameworld)) return;
        if (org.flashNight.arki.scene.BaseSiegeController.interceptClear(this, gameworld)) return;
        if (org.flashNight.arki.scene.NewcomerRescueController.interceptClear(this, gameworld)) return;
        if (org.flashNight.arki.scene.Cf6MapMechanism.interceptClear(this, gameworld)) return;
        if (stageMode == "warlord") {
            trace("[StageManager] Warlord clearStage rejected; typed result required");
            return;
        }
        isCleared = true;
        org.flashNight.arki.hud.FocusTargetHudService.endEncounter(focusScope);

        leaveTimePoolBestEffort(timePoolController);

        gameworld.关卡结束 = true;
        // 末图会直接冻结胜利摘要，其余图只保留定位。旧连接仍按原协议清空。
        if (currentStage < stageInfoList.length - 1) StageRunSession.clearStageLocation();
        if (!StageRunSession.supportsStageLocation()) hideNativeStageUiBestEffort();
        else resetSecondaryProjection();
        publishStageEventBestEffort(gameworld.dispatcher, "Clear");
        if (org.flashNight.arki.scene.WastelandRecruitService.shouldFinishAtCap()) {
            finishStage();
            return;
        }

        // 加载结束动画
        var animInfo = currentStageInfo.basicInfo.Animation;
        if (animInfo.Load == 0){
            try {
                _root.最上层加载外部动画(animInfo.Path, animInfo.Pause == 1);
            } catch (clearAnimationError) {
                trace("[StageManager] clear animation projection failed: "
                    + clearAnimationError);
            }
        }

        if (currentStage >= stageInfoList.length - 1){
            publishStageEventBestEffort(_root.gameworld.dispatcher, "StageFinished");
            // EventBus 任一较早 listener 抛错都可能阻断本 manager 的 once
            // listener；无条件走一次幂等权威提交，不能只相信事件投影。
            finishStage();
        }else{
            try {
                if (currentStageInfo.autoAdvanceOnClear === true) {
                    gameworld.允许通行 = false;
                } else {
                    // 共享场景 SWF 的门自带旧函数；在开放出口时接管，避免其首帧覆盖早期绑定。
                    bindStageExit(gameworld);
                    gameworld.允许通行 = true;
                    if (currentStageInfo.earlyExtraction != null) {
                        spawnEarlyExtractionBeacon(gameworld, currentStageInfo.earlyExtraction);
                    }
                }
                var hero:MovieClip = TargetCacheManager.findHero();
                if (!org.flashNight.arki.scene.Cf6ExitGuideService.hasClearCue(this, gameworld)) {
                    EffectSystem.Effect("小过关提示动画", hero._x, hero._y, 100);
                }
            } catch (clearProjectionError) {
                trace("[StageManager] clear projection failed: " + clearProjectionError);
            }
            if (currentStageInfo.autoAdvanceOnClear === true
                    && gameworld.__autoAdvanceOnClearRequested !== true) {
                gameworld.__autoAdvanceOnClearRequested = true;
                scheduleAutoAdvance();
            }
        }
    }

    private function scheduleAutoAdvance():Void {
        var manager:StageManager = this;
        var world:MovieClip = gameworld;
        var worldIdentity:Object = StageReturnFlow.worldIdentity(world);
        var expectedStage:Number = currentStage;
        world.__autoAdvanceOnClearPending = true;
        try {
            _root.帧计时器.添加单次任务(function():Void {
                if (world.__autoAdvanceOnClearPending !== true
                        || !manager.isAutoAdvanceWorldCurrent(
                            world, worldIdentity, expectedStage)) return;
                try {
                    if (!manager.nextStage()) {
                        trace("[StageManager] delayed auto advance rejected; retrying in 30 frames");
                        if (manager.isAutoAdvanceWorldCurrent(
                                world, worldIdentity, expectedStage)) {
                            manager.scheduleAutoAdvance();
                        }
                    }
                } catch (autoAdvanceError) {
                    world.__autoAdvanceOnClearPending = false;
                    trace("[StageManager] delayed auto advance failed without retry: "
                        + autoAdvanceError);
                }
            }, 30);
        } catch (autoAdvanceScheduleError) {
            world.__autoAdvanceOnClearPending = false;
            trace("[StageManager] delayed auto advance scheduling failed: "
                + autoAdvanceScheduleError);
        }
    }

    private function isAutoAdvanceWorldCurrent(world:MovieClip,
            worldIdentity:Object, expectedStage:Number):Boolean {
        return gameworld === world && _root.gameworld === world
            && StageReturnFlow.worldIdentity(world) === worldIdentity
            && isActive && isCleared && !isFinished && !isFailed
            && currentStage === expectedStage;
    }

    public function finishStage():Void{
        if(!isActive || isFinished || isFailed || arenaOpening != null || gameworld.__stageIntroExecutionHeld === true
                || gameworld.__combatAdmitted === false) return;
        if (stageMode == "warlord") {
            trace("[StageManager] Warlord finishStage rejected; CompleteSubStage required");
            return;
        }
        isFinished = true;
        destroyEarlyExtractionBeacon();
        syncUnlockedStageRewards(currentStage);
        org.flashNight.arki.hud.FocusTargetHudService.endEncounter(focusScope);
        clearTimePoolBestEffort(timePoolController);
        org.flashNight.arki.scene.StageReturnFlow.setStoryReturn(currentStageInfo.basicInfo.EndFrame);
        StageRunSession.finish("victory");
        try {
            _root.关卡结束();
        } catch (finishCallbackError) {
            trace("[StageManager] finish callback failed: " + finishCallbackError);
        }
        //设置返回地图帧值
        if(currentStageInfo.basicInfo.EndFrame) {
            _root.关卡地图帧值 = currentStageInfo.basicInfo.EndFrame;
        }
    }

    public function failStage():Void{
        if(!isActive || isFinished || isFailed) return;
        if (stageMode == "warlord") {
            trace("[StageManager] Warlord failStage rejected; FailStage required");
            return;
        }
        isFailed = true;
        cancelEntryAnimation();
        cancelArenaOpening();
        destroyEarlyExtractionBeacon();
        org.flashNight.arki.hud.FocusTargetHudService.endEncounter(focusScope);

        clearTimePoolBestEffort(timePoolController);
        try {
            if (spawner != null) spawner.close();
        } catch (spawnerCloseError) {
            trace("[StageManager] failStage spawner close failed: " + spawnerCloseError);
        }

        gameworld.允许通行 = false;
        gameworld.关卡结束 = false;
        StageRunSession.finish("failure");
        
        // 快车道隐藏刘海计时器
        hideNativeStageUiBestEffort();
        publishStageEventBestEffort(gameworld.dispatcher, "StageFailed");

        try {
            gameworld.通关箭头._visible = false;
        } catch (failureProjectionError) {
            trace("[StageManager] failure projection failed: " + failureProjectionError);
        }
    }

    /** 共享场景门沿用键盘方向、空间与身份准入；受理统一交给 nextStage。 */
    public function bindStageExit(world:MovieClip):Void {
        var door:MovieClip=world.门1;
        if(door==undefined) return;
        var manager:StageManager=this;
        var worldIdentity:Object=StageReturnFlow.worldIdentity(world);
        var keyboardExit:Object={};
        door.__battleDoorExit=keyboardExit;
        door.切换场景=function(entry,frame,effect,direction:String):Void {
            var current:MovieClip=_root.gameworld;
            if(current!==this._parent || current.门1 !== this || this.__battleDoorExit !== keyboardExit
                    || manager.gameworld!==current || current.允许通行!==true
                    || StageReturnFlow.worldIdentity(current)!==worldIdentity || frame!=="wuxianguotu_1") return;
            var actor:MovieClip=current[_root.控制目标];
            if(!(actor.hp>0) || !this.hitTest(actor.area)) return;
            var keyCode:Number=_root.右键;
            if(direction=="上") keyCode=_root.上键;
            else if(direction=="左") keyCode=_root.左键;
            else if(direction=="下") keyCode=_root.下键;
            var input:Object = _root.GameInput;
            var passive:Boolean = input.passiveActive === true;
            var keyDown:Boolean = false;
            if (passive && !_root.暂停) {
                keyDown=BattleDoorInput.allowsExit(actor,this,keyCode,input.getActorPress(actor,keyCode)>0,_root.server.currentFrame);
            } else if (!passive) {
                keyDown=Key.isDown(keyCode) || (_root._agentHarnessActive === true
                    && _root._agentHarnessBridge.isKeyDown(keyCode) === true);
            }
            var point:Object={x:0,y:0};actor.localToGlobal(point);
            if(keyDown && this.hitTest(point.x,point.y,true)
                    && manager.nextStage(passive ? keyboardExit : undefined)) this.gotoAndStop(3);
        };
    }

    /** One-shot CF6 choreography handoff; both callers use the same transition writer. */
    public function requestCf6DoorAdvance(world:MovieClip,identity:Object,expectedStage:Number):String {
        return StageManager.requestCf6ChoreographyAdvance(this,world,identity,expectedStage,false);
    }
    public function requestCf6VehicleAdvance(world:MovieClip,identity:Object,expectedStage:Number):String {
        return StageManager.requestCf6ChoreographyAdvance(this,world,identity,expectedStage,true);
    }
    private static function requestCf6ChoreographyAdvance(manager:Object,world:MovieClip,identity:Object,expectedStage:Number,vehicle:Boolean):String {
        if(manager!==StageManager.instance || world!==manager.gameworld || world!==_root.gameworld
                || identity==null || identity!==world.__stageReturnWorldIdentity
                || !manager.isActive || !manager.isCleared || manager.isFailed || manager.isFinished || manager.stageMode=="warlord"
                || manager.currentStageInfo.autoAdvanceOnClear===true
                || typeof expectedStage!="number" || (expectedStage-expectedStage)!=0
                || expectedStage!==manager.currentStage || expectedStage<0 || expectedStage!=Math.floor(expectedStage)
                || !(manager.stageInfoList instanceof Array) || !(manager.currentStage<manager.stageInfoList.length-1)) return "rejected";
        var receipt:Object=vehicle
            ? org.flashNight.arki.scene.Cf6MapMechanism.consumeVehicleAdvance(manager,world,identity,expectedStage)
            : org.flashNight.arki.scene.Cf6MapMechanism.consumeDoorAdvance(manager,world,identity,expectedStage);
        if(receipt==null) return "rejected";
        // The exact receipt is issued BEFORE any query/callback with side effects. Never replay unknown.
        try {
            var canBegin=StageReturnFlow.canBeginSceneLoad(undefined,"wuxianguotu_1");
            var externalPause=org.flashNight.arki.pause.PauseManager.isPausedExcept(receipt.pauseLease);
            var persisted=StageRunSession.hasPersistedSettlementPending();
            var settlement=org.flashNight.arki.item.LootContainerService.hasStageSettlementPending();
            if(typeof canBegin!="boolean" || typeof externalPause!="boolean"
                    || typeof persisted!="boolean" || typeof settlement!="boolean") {
                receipt.status="unknown";return "unknown";
            }
            if(!canBegin || externalPause || persisted || settlement) {receipt.status="rejected";return "rejected";}
            var save:Object=org.flashNight.neur.Server.SaveManager.getInstance();
            if(typeof save.hasRewardCommitPending!="function" || typeof save.isRecoveryPending!="function"
                    || typeof save.isRepairPending!="function") {receipt.status="unknown";return "unknown";}
            var rewardPending=save.hasRewardCommitPending(), recovery=save.isRecoveryPending(), repair=save.isRepairPending();
            if(typeof rewardPending!="boolean" || typeof recovery!="boolean" || typeof repair!="boolean") {
                receipt.status="unknown";return "unknown";
            }
            if(rewardPending || recovery || repair) {
                receipt.status="rejected";return "rejected";
            }
            var fade:Object=_root.淡出动画;
            if(typeof _root.转场景记录数据!="function" || typeof fade.淡出跳转帧!="function"
                    || fade.__returnFadeActive===true || fade.跳转中标签) {
                receipt.status="rejected";return "rejected";
            }
            if(!org.flashNight.arki.scene.Cf6MapMechanism.choreographyAdvanceReceiptCurrent(receipt)) {
                receipt.status="unknown";return "unknown";
            }
            var previousProjection:Object=fade.__transitionProjectionIdentity;
            receipt.manualAllowed=true;
            _root.场景进入位置名="出生地";
            _root.转场景记录数据();
            if(!org.flashNight.arki.scene.Cf6MapMechanism.choreographyAdvanceReceiptCurrent(receipt)) {
                receipt.manualAllowed=false;receipt.status="unknown";return "unknown";
            }
            // The memory-transfer callback can synchronously open another owner or fail this stage.
            // Recheck the same admission fences before the first navigation call.
            if(StageReturnFlow.canBeginSceneLoad(undefined,"wuxianguotu_1")!==true
                    || org.flashNight.arki.pause.PauseManager.isPausedExcept(receipt.pauseLease)!==false
                    || StageRunSession.hasPersistedSettlementPending()!==false
                    || org.flashNight.arki.item.LootContainerService.hasStageSettlementPending()!==false
                    || save.hasRewardCommitPending()!==false || save.isRecoveryPending()!==false || save.isRepairPending()!==false
                    || !org.flashNight.arki.scene.Cf6MapMechanism.choreographyAdvanceReceiptCurrent(receipt)) {
                receipt.manualAllowed=false;receipt.status="unknown";return "unknown";
            }
            var accepted=fade.淡出跳转帧("wuxianguotu_1");
            if(accepted===false) {receipt.status="rejected";return "rejected";}
            if(accepted===true && org.flashNight.arki.scene.Cf6MapMechanism.choreographyAdvanceReceiptCurrent(receipt)
                    && fade===_root.淡出动画 && fade.__returnFadeActive===true
                    && fade.跳转帧==="wuxianguotu_1" && fade.__stageReturnToken===undefined
                    && typeof fade.__transitionProjectionIdentity=="object"
                    && !(fade.__transitionProjectionIdentity instanceof Array)
                    && fade.__transitionProjectionIdentity!=null
                    && fade.__transitionProjectionIdentity!==previousProjection) {
                // The accepted choreography also owns the upstream HP/MP transfer intent.
                // A post-acceptance refusal is unknown: the fade has already been issued.
                if(!org.flashNight.arki.scene.PlayerSceneLifecycle.recordAdmittedDoor("wuxianguotu_1")) {
                    receipt.manualAllowed=false;receipt.status="unknown";return "unknown";
                }
                receipt.projection=fade.__transitionProjectionIdentity;
                receipt.status="accepted";return "accepted";
            }
        } catch(doorAdvanceError) {
            trace("[CF6ChoreographyAdvance] unknown stage="+expectedStage);
        }
        receipt.manualAllowed=false;receipt.status="unknown";return "unknown";
    }

    public function nextStage(keyboardExit:Object):Boolean{
        if(!isActive || isFinished || isFailed || gameworld.__stageIntroExecutionHeld === true) return false;
        if (!org.flashNight.arki.scene.LeeAssaultService.canAdvance()) return false;
        if (stageMode == "warlord") {
            trace("[StageManager] Warlord nextStage rejected; typed result required");
            return false;
        }
        if(currentStage < stageInfoList.length - 1){
            // 只有接收方已接受过图，才推进招募进度并撤下本间的另一条出口。
            var accepted:Boolean;
            if (gameworld != null) gameworld.__autoAdvanceOnClearPending = false;
            var destination:StageInfo=stageInfoList[currentStage+1];
            if (keyboardExit != null && keyboardExit === gameworld.门1.__battleDoorExit
                    && gameworld.允许通行 === true && isCleared && stageMode == "action"
                    && !currentStageInfo.autoAdvanceOnClear && destination.basicInfo.Intro == null
                    && _root.当前为战斗地图 === true && gameworld._arenaCalibrationStage !== true) {
                accepted = org.flashNight.arki.scene.PlayerSceneLifecycle.requestDoor("wuxianguotu_1","出生地",null,true);
            } else {
                _root.场景进入位置名 = "出生地";
                _root.转场景记录数据();
                accepted = org.flashNight.arki.scene.PlayerSceneLifecycle.requestFade("wuxianguotu_1");
            }
            if (accepted) {
                org.flashNight.arki.scene.WastelandRecruitService.noteAdvance();
                destroyEarlyExtractionBeacon();
            }
            return accepted;
        }else{
            _root.返回基地();
            return true;
        }
    }

    public function closeStage():Void{
        StageRunSession.leaveStageLocation();
        cancelEntryAnimation();
        cancelArenaOpening();
        destroyEarlyExtractionBeacon();
        org.flashNight.arki.hud.FocusTargetHudService.endEncounter(focusScope);
        focusScope = null;
        org.flashNight.arki.scene.DefenseElevatorController.closeForStage(gameworld, currentStage);
        if (timePoolController != null) {
            leaveTimePoolBestEffort(timePoolController);
        }
        combatAdmission = null;
        gameworld = null;
        environment = null;
        currentStageInfo = null;
        spawnPoints = null;
        isCleared = false;

        try {
            if (spawner != null) spawner.close();
        } catch (spawnerCloseError) {
            trace("[StageManager] spawner close failed: " + spawnerCloseError);
        }
        try {
            if (stageEventHandler != null) stageEventHandler.clear();
        } catch (handlerClearError) {
            trace("[StageManager] stage handler clear failed: " + handlerClearError);
        }
    }

    public function clear():Void{
        if (!StageRunSession.canClearStageManager()) {
            trace("[StageManager] clear rejected before StageRunSession return started");
            return;
        }
        // 返回基地已由 StageRunSession 冻结后，inner Action 处于 entering、active
        // 或 returning 都必须随父 GameStage 一并收口。若在这里因临时槽存在而拒绝，
        // 场景转换仍会继续并把 manager 标成 inactive，遗留的 service 状态随后会把
        // 下一次进攻永久拒绝为 encounter_active。
        publishWarlordActionCancellation("parent_return_base");
        org.flashNight.arki.scene.WarlordActionEncounterService
            .cancelForStageExit();
        warlordActionSlot = null;
        if (currentStage < 0) {
            cancelStoredStageStart();
        }
        _root.当前为战斗地图 = false;
        var clearedTimePool:StageTimePoolController = timePoolController;
        var clearedWarlordRunner:WarlordSubStageRunner = warlordRunner;
        timePoolController = null;
        warlordRunner = null;
        isActive = false;
        // 淡出获准后就停止刷怪/关卡事件，不依赖主时间轴 unload 与全局 tick 的顺序。
        // 先置 inactive，清理期间同步或迟到的 Clear/StageFinished 也不能重新判胜。
        closeStage();
        activeStageRewards = null;
        stageInfoList = null;
        currentStageInfo = null;
        currentStage = -1;
        calibrationHostInitialization = false;
        stageMode = "invalid";
        stageValidationError = "";
        warlordConfig = null;
        lastWarlordActionBinding = null;
        lastWarlordActionTerminal = null;
        clearTimePoolBestEffort(clearedTimePool);
        retireWarlordRunnerBestEffort(
            clearedWarlordRunner, "stage.parent-return-base");
    }

    public function getTimePoolValidationError():String {
        if (stageMode == "invalid" && stageValidationError != "") {
            return stageValidationError;
        }
        return timePoolController == null
            ? "计时池控制器未初始化" : timePoolController.getValidationError();
    }

    private function cancelStoredStageStart():Void {
        var token:String = stageStartToken;
        stageStartToken = "";
        clearPreparedStageRewardCache();
        if (token != "") StageRunSession.cancelStageStart(token);
    }

    private function clearPreparedStageRewardCache():Void {
        hasPreparedStageRewardCache = false;
        preparedStageRewards = null;
        preparedStageRewardConfig = null;
        preparedStageDropName = "";
    }

    /** 首帧接管后的唯一奖励/掉落缓存提交点。 */
    private function commitPreparedStageRewardCache():Boolean {
        if (!hasPreparedStageRewardCache) return true;
        var rewards:Array = preparedStageRewards;
        var rewardConfig:Array = preparedStageRewardConfig;
        var stageName:String = preparedStageDropName;
        try {
            // 先完成可能抛错的索引更新，再发布奖励数组。否则索引失败会把旧场景
            // 奖励替换成一个并未成功接管 gameplay 的候选关卡奖励，形成半提交。
            if (stageName != "" && rewardConfig instanceof Array
                    && rewardConfig.length > 0 && rewardConfig[0] != null) {
                org.flashNight.arki.item.obtain.ItemObtainIndex.getInstance()
                    .updateStageDrops(stageName, rewardConfig);
            }
            activeStageRewards = rewards instanceof Array ? rewards.slice() : [];
            _root.关卡可获得奖励品 = filterRewardsForSubStage(activeStageRewards, 0);
        } catch (rewardCacheError) {
            trace("[StageManager] prepared reward cache commit failed: "
                + rewardCacheError);
            return false;
        }
        clearPreparedStageRewardCache();
        return true;
    }

    /**
     * 只撤销尚未进入首帧、且 exact token 仍属于本 manager 的预载。
     * A 的迟到错误遇到已经覆盖为 B 的 token 时必须保持零副作用。
     */
    public function abortPreparedStage(token:String):Boolean {
        var exactToken:String = String(token || "");
        if (currentStage >= 0 || exactToken == ""
                || stageStartToken == "" || stageStartToken !== exactToken) {
            return false;
        }
        StageRunSession.cancelStageStart(exactToken);
        stageStartToken = "";
        var abandonedTimePool:StageTimePoolController = timePoolController;
        var abandonedWarlordRunner:WarlordSubStageRunner = warlordRunner;
        timePoolController = null;
        warlordRunner = null;
        stageInfoList = null;
        currentStageInfo = null;
        currentStage = -1;
        isActive = false;
        calibrationHostInitialization = false;
        stageMode = "invalid";
        warlordConfig = null;
        clearPreparedStageRewardCache();
        activeStageRewards = null;
        clearTimePoolBestEffort(abandonedTimePool);
        retireWarlordRunnerBestEffort(
            abandonedWarlordRunner, "stage.parent-prepared-abort");
        return true;
    }

    /**
     * initStage 的同步 setup 已可能触及场景对象。普通关卡先提交 failure，再走
     * canonical 返回；若 fade 未接受则保留 fail-stopped manager 供同一返回动作重试，
     * 不能把画面留在战斗帧、却把权威状态伪装成已经离场。标定 host 无玩家关卡，
     * 继续走自身 exact failure 入口并完整撤销预载。
     */
    private function handleInitStageFailure(calibrationFirstStage:Boolean,
            expectedToken:String, setupError):Void {
        cancelEntryAnimation();
        cancelArenaOpening();
        trace("[StageManager] initStage setup failed: " + setupError);
        clearPreparedStageRewardCache();
        if (calibrationFirstStage) {
            try {
                ArenaCalibrationService.onCalibrationStageInitializationFailed(
                    expectedToken);
            } catch (calibrationFailureError) {
                trace("[StageManager] calibration setup failure handoff failed: "
                    + calibrationFailureError);
                try { StageRunSession.cancelStageStart(expectedToken); }
                catch (ignoredCalibrationCancel) {}
            }
            finalizeInitStageFailureCleanup();
            return;
        } else {
            try { StageRunSession.cancelStageStart(expectedToken); }
            catch (ignoredStageCancel) {}
            try {
                StageRunSession.finish("failure");
            } catch (terminalizeError) {
                trace("[StageManager] failed setup terminalization failed: "
                    + terminalizeError);
            }

            var returnAccepted:Boolean = false;
            try {
                if (typeof _root.返回基地 == "function") {
                    returnAccepted = _root.返回基地() === true;
                }
            } catch (returnError) {
                trace("[StageManager] failed setup canonical return failed: "
                    + returnError);
            }
            // 已受理时仍可能在等待奖励存档。保留当前世界，后继接受淡出才执行 clear。
            if (!returnAccepted || StageRunSession.isReturnSavePending()) {
                preserveFailedStageForReturnRetry();
                return;
            }
        }

        finalizeInitStageFailureCleanup();
    }

    /** canonical fade 已接受后，幂等清掉 setup 留下的所有 manager 引用。 */
    private function finalizeInitStageFailureCleanup():Void {
        StageRunSession.leaveStageLocation();
        publishWarlordActionCancellation("stage_exit");
        var failedTimePool:StageTimePoolController = timePoolController;
        var failedWarlordRunner:WarlordSubStageRunner = warlordRunner;
        timePoolController = null;
        warlordRunner = null;
        stageStartToken = "";
        calibrationHostInitialization = false;
        _root.当前为战斗地图 = false;
        isActive = false;
        isCleared = false;
        isFinished = false;
        isFailed = true;
        activeStageRewards = null;
        stageInfoList = null;
        currentStageInfo = null;
        currentStage = -1;
        combatAdmission = null;
        gameworld = null;
        environment = null;
        spawnPoints = null;
        warlordActionSlot = null;
        stageMode = "invalid";
        warlordConfig = null;

        try {
            if (spawner != null) spawner.close();
        } catch (failedSpawnerClose) {
            trace("[StageManager] failed setup spawner close failed: "
                + failedSpawnerClose);
        }
        try {
            if (stageEventHandler != null) stageEventHandler.clear();
        } catch (failedHandlerClear) {
            trace("[StageManager] failed setup handler clear failed: "
                + failedHandlerClear);
        }
        clearTimePoolBestEffort(failedTimePool);
        retireWarlordRunnerBestEffort(
            failedWarlordRunner, "stage.parent-setup-failed");
        org.flashNight.arki.scene.WarlordActionEncounterService
            .cancelForStageExit();
    }

    /**
     * canonical return/fade 暂未接受：停止 tick/spawn，但保留战斗帧与 manager
     * identity，使玩家第二次返回可重试同一 StageRunSession 冻结与 fade。
     */
    private function preserveFailedStageForReturnRetry():Void {
        var failedTimePool:StageTimePoolController = timePoolController;
        timePoolController = null;
        stageStartToken = "";
        calibrationHostInitialization = false;
        isActive = true;
        isCleared = false;
        isFinished = false;
        isFailed = true;
        _root.当前为战斗地图 = true;

        try {
            if (gameworld != null) {
                gameworld.允许通行 = false;
                gameworld.关卡结束 = false;
            }
        } catch (failedWorldStopError) {
            trace("[StageManager] failed setup world stop failed: "
                + failedWorldStopError);
        }
        try {
            if (spawner != null) spawner.close();
        } catch (failedSpawnerStop) {
            trace("[StageManager] failed setup spawner stop failed: "
                + failedSpawnerStop);
        }
        try {
            if (stageEventHandler != null) stageEventHandler.clear();
        } catch (failedHandlerStop) {
            trace("[StageManager] failed setup handler stop failed: "
                + failedHandlerStop);
        }
        clearTimePoolBestEffort(failedTimePool);
    }

    private function publishStageEventBestEffort(dispatcher:Object,
            eventName:String):Void {
        try {
            if (dispatcher != null && typeof dispatcher.publish == "function") {
                dispatcher.publish(eventName);
            }
        } catch (publishError) {
            trace("[StageManager] stage event " + eventName + " failed: "
                + publishError);
        }
    }

    private function clearTimePoolBestEffort(controller:StageTimePoolController):Void {
        if (controller == null) return;
        try {
            controller.clear();
        } catch (clearError) {
            trace("[StageTimePool] clear projection failed: " + clearError);
        }
        flushTimePoolUi(controller);
    }

    private function retireWarlordRunnerBestEffort(
            runner:WarlordSubStageRunner, reasonCode:String):Void {
        if (runner == null) return;
        try {
            if (!runner.publishOuterCancellation(reasonCode)) {
                trace("[StageManager] Warlord outer cancellation send failed: "
                    + reasonCode);
            }
        } catch (cancelError) {
            trace("[StageManager] Warlord outer cancellation threw: "
                + cancelError);
        }
        try {
            runner.dispose();
        } catch (disposeError) {
            trace("[StageManager] Warlord runner dispose failed: "
                + disposeError);
        }
    }

    private function leaveTimePoolBestEffort(controller:StageTimePoolController):Void {
        if (controller == null) return;
        try {
            controller.leaveStage();
        } catch (leaveError) {
            trace("[StageTimePool] leave projection failed: " + leaveError);
        }
        flushTimePoolUi(controller);
    }

    private function flushTimePoolUi(controllerOverride):Void {
        var controller:StageTimePoolController = controllerOverride == undefined
            ? timePoolController : controllerOverride;
        if (controller == null) return;
        var commands:Array;
        try {
            commands = controller.drainUiCommands();
        } catch (drainError) {
            trace("[StageTimePool] UI drain failed: " + drainError);
            return;
        }
        if (commands == null) return;
        if (commands.length == 0) return;

        var sm:Object;
        try {
            sm = _root.server;
            if (sm == null || sm.isSocketConnected !== true) return;
        } catch (socketStateError) {
            trace("[StageTimePool] socket state projection failed: " + socketStateError);
            return;
        }
        for (var i:Number = 0; i < commands.length; i++) {
            var command:Object = commands[i];
            try {
                if (command.type == "set") {
                    sm.sendSocketMessage("T+|" + command.id + "|"
                        + command.remainingSeconds + "|" + command.label);
                } else if (command.type == "clear") {
                    sm.sendSocketMessage("T-|" + command.id);
                } else if (command.type == "clearAll") {
                    sm.sendSocketMessage("T!");
                }
            } catch (socketSendError) {
                trace("[StageTimePool] UI send failed: " + socketSendError);
            }
        }
    }

    /** 只读控制器已确认的阶段，保护单位血量仍由左上焦点 HUD 独占。 */
    public static function stageObjectiveCode(siege:Object, rescue:Object):String {
        if (siege != null && !siege.done) {
            if (siege.phase == "ready" && siege.assetsReady) return "relay_ready";
            if (siege.phase == "defending" && siege.guardReady) return "relay_guard";
            if (siege.phase == "offline") return "roof_offline";
            if (siege.phase == "restored") return "roof_restored";
        }
        if (rescue != null && !rescue.done) {
            if (rescue.phase == "contact") return "clinic";
            if (rescue.phase == "holding") return "rescue_hold";
        }
        return "none";
    }

    private function refreshSecondaryObjective():Void {
        if (!StageRunSession.supportsStageHub()) return;
        try {
            var sm:Object = _root.server;
            var code:String = stageObjectiveCode(BaseSiegeController.snapshot(), NewcomerRescueController.snapshot());
            if (code == secondaryCode && secondarySocket === sm.xmlSocket) return;
            sm.sendSocketMessage("W@|" + code);
            secondaryCode = code;
            secondarySocket = sm.xmlSocket;
        } catch (objectiveError) {
            trace("[StageManager] stage objective projection failed");
        }
    }

    /** 只重发当前投影，不重新进入计时池、不重跑出生或机制回调。 */
    public function replayStageObjectives():Void {
        if (!isActive || isFinished || isFailed || isCleared || gameworld == null
                || gameworld !== _root.gameworld || stageMode != "action") return;
        if (timePoolController != null) {
            timePoolController.replayActiveTimers();
            flushTimePoolUi();
        }
        resetSecondaryProjection();
        refreshSecondaryObjective();
    }

    private function resetSecondaryProjection():Void {
        secondaryCode = "none";
        secondarySocket = null;
        secondaryClock = 0;
    }

    private function hideNativeStageUiBestEffort():Void {
        resetSecondaryProjection();
        try {
            var sm:Object = _root.server;
            if (sm != null && sm.isSocketConnected === true) {
                sm.sendSocketMessage("W隐藏");
            }
        } catch (hideError) {
            trace("[StageManager] native stage UI hide failed: " + hideError);
        }
    }

    /** Warlord 启动失败或技术冻结必须给玩家可见说明，不能只留下 trace。 */
    private function showWarlordStageHint(message:String):Void {
        trace("[StageManager] " + message);
        try {
            if (typeof _root.最上层发布文字提示 == "function") {
                _root.最上层发布文字提示(message);
            }
        } catch (hintError) {
            trace("[StageManager] Warlord stage hint failed: " + hintError);
        }
    }

    /** release Flash 可观测的低频 Action 生命周期断点。 */
    private function publishWarlordActionLifecycle(
            code:String, detail:String):Void {
        try {
            var logger:Object = _root.服务器;
            if (logger == undefined
                    || typeof logger.发布服务器消息 != "function") return;
            logger.发布服务器消息("[WarlordActionLifecycle] " + code
                + " detail=" + detail);
        } catch (lifecycleError) {
            // 诊断日志永远不能成为场景提交协议的一部分。
            trace("[StageManager] Warlord lifecycle log failed: "
                + lifecycleError);
        }
    }

    /** 全 legacy Action，或恰好一个 exact Warlord；混合/未知 driver fail closed。 */
    private function validateStageDrivers(data:Array):Boolean {
        stageMode = "invalid";
        stageValidationError = "";
        warlordConfig = null;
        if (!(data instanceof Array) || data.length == 0) {
            stageValidationError = "stage list is empty";
            return false;
        }
        var actionCount:Number = 0;
        var warlordCount:Number = 0;
        for (var i:Number = 0; i < data.length; i++) {
            var item:Object = data[i];
            if (item == null || typeof item != "object"
                    || item instanceof Array) {
                stageValidationError = "SubStage[" + i + "] must be an object";
                return false;
            }
            if (!owns(item, "driver")) {
                actionCount++;
            } else if (item.driver === "Warlord") {
                warlordCount++;
                warlordConfig = item;
            } else {
                stageValidationError =
                    "unsupported SubStage driver at index " + i;
                return false;
            }
        }
        if (actionCount == data.length) {
            stageMode = "action";
            return true;
        }
        if (actionCount != 0 || warlordCount != 1 || data.length != 1) {
            stageValidationError =
                "mixed or multi-Warlord GameStage is not supported";
            return false;
        }
        if (!hasExactOwnKeys(warlordConfig, WARLORD_CONFIG_KEYS)
                || !isOpaqueId(warlordConfig.id)
                || !isOpaqueId(warlordConfig.scenarioRef)) {
            stageValidationError = "invalid exact Warlord SubStage contract";
            return false;
        }
        stageMode = "warlord";
        return true;
    }

    private static function isValidWarlordActionBinding(value:Object):Boolean {
        return hasExactOwnKeys(value, WARLORD_ACTION_BINDING_KEYS)
            && value.schema === WARLORD_ACTION_BINDING_SCHEMA
            && isOpaqueId(value.outerRunId)
            && isOpaqueId(value.encounterId)
            && isOpaqueId(value.requestId)
            && typeof value.inputDigest == "string"
            && CANONICAL_DIGEST_PATTERN.test(value.inputDigest);
    }

    private static function sameWarlordActionBinding(
            left:Object, right:Object):Boolean {
        return isValidWarlordActionBinding(left)
            && isValidWarlordActionBinding(right)
            && left.outerRunId === right.outerRunId
            && left.encounterId === right.encounterId
            && left.requestId === right.requestId
            && left.inputDigest === right.inputDigest;
    }

    private static function cloneWarlordActionBinding(value:Object):Object {
        if (!isValidWarlordActionBinding(value)) return null;
        return {schema:value.schema, outerRunId:value.outerRunId,
            encounterId:value.encounterId, requestId:value.requestId,
            inputDigest:value.inputDigest};
    }

    private static function cloneWarlordActionTerminal(value:Object):Object {
        if (!hasExactOwnKeys(value, WARLORD_ACTION_TERMINAL_KEYS)
                || value.schema !== WARLORD_ACTION_TERMINAL_SCHEMA) return null;
        return {schema:value.schema, outerRunId:value.outerRunId,
            encounterId:value.encounterId, requestId:value.requestId,
            inputDigest:value.inputDigest, status:value.status,
            reasonCode:value.reasonCode,
            result:value.result == null ? null : ObjectUtil.clone(value.result)};
    }

    private static function normalizeWarlordActionReason(value):String {
        var reason:String = String(value || "");
        return isOpaqueId(reason) ? reason : "action.lifecycle-rejected";
    }

    private static function sameWarlordOuterBinding(
            left:Object, right:Object):Boolean {
        if (!hasExactOwnKeys(left, WARLORD_OUTER_BINDING_KEYS)
                || !hasExactOwnKeys(right, WARLORD_OUTER_BINDING_KEYS)
                || left.schema !== WarlordSubStageRunner.BINDING_SCHEMA
                || right.schema !== WarlordSubStageRunner.BINDING_SCHEMA) {
            return false;
        }
        var revision:Number = Number(left.revision);
        return isOpaqueId(left.runId) && isOpaqueId(left.subStageId)
            && isOpaqueId(left.scenarioRef) && isOpaqueId(left.callId)
            && typeof left.revision == "number" && isFinite(revision)
            && Math.floor(revision) == revision && revision >= 0
            && revision <= 9007199254740991
            && left.runId === right.runId
            && left.subStageId === right.subStageId
            && left.scenarioRef === right.scenarioRef
            && left.callId === right.callId
            && left.revision === right.revision;
    }

    private static function hasExactOwnKeys(
            value:Object, expected:Array):Boolean {
        if (value == null || typeof value != "object"
                || value instanceof Array) return false;
        var count:Number = 0;
        for (var key:String in value) {
            if (!owns(value, key)) continue;
            if (!containsExact(expected, key)) return false;
            count++;
        }
        if (count != expected.length) return false;
        for (var i:Number = 0; i < expected.length; i++) {
            if (!owns(value, expected[i])) return false;
        }
        return true;
    }

    private static function owns(value:Object, key:String):Boolean {
        return value != null
            && Object.prototype.hasOwnProperty.call(value, key);
    }

    private static function containsExact(values:Array, value):Boolean {
        for (var i:Number = 0; i < values.length; i++) {
            if (values[i] === value) return true;
        }
        return false;
    }

    private static function isOpaqueId(value):Boolean {
        return typeof value == "string" && OPAQUE_ID_PATTERN.test(value);
    }

    private static function rejectedWarlordAction(reasonCode:String):Object {
        return {accepted:false, disposition:"rejected",
            reasonCode:reasonCode};
    }

    /**
     * 父 GameStage 终止时发布一次过去式 exact cancellation。Host 只用它收口
     * battle/outer correlation；它不授权 Host 销毁场景、回写战略态或改写 terminal。
     */
    private function publishWarlordActionCancellation(
            reasonCode:String):Boolean {
        var slot:Object = warlordActionSlot;
        if (slot == null || !isValidWarlordActionBinding(slot.binding)
                || warlordRunner == null) return true;
        var outerBinding:Object = warlordRunner.getBindingSnapshot();
        if (!sameWarlordOuterBinding(outerBinding, outerBinding)
                || outerBinding.runId !== slot.binding.outerRunId) {
            trace("[StageManager] Warlord Action cancellation identity drift");
            return false;
        }
        var server:Object = _root.server;
        if (server == undefined
                || typeof server.sendTaskToNode != "function") {
            trace("[StageManager] Warlord Action cancellation transport missing");
            return false;
        }
        var payload:Object = {
            schema:WARLORD_ACTION_CANCELLATION_SCHEMA,
            actionBinding:cloneWarlordActionBinding(slot.binding),
            stageOuterBinding:ObjectUtil.clone(outerBinding),
            reasonCode:reasonCode
        };
        try {
            var sent:Boolean = server.sendTaskToNode(
                WARLORD_ACTION_CANCELLATION_TASK, payload, null) === true;
            if (!sent) {
                trace("[StageManager] Warlord Action cancellation send failed");
            }
            return sent;
        } catch (sendError) {
            trace("[StageManager] Warlord Action cancellation threw: "
                + sendError);
            return false;
        }
    }

    /**
     * 完整清理方法（幂等）
     * 断开所有循环引用，释放对gameworld、MovieClip的强引用
     * 用于游戏重启时的彻底清理
     */
    public function dispose():Void {
        // restart 是唯一允许强制废弃 run/reservation 的边界。不调普通
        // clear()，因为它必须对活动 run fail closed，否则会出现“拒绝后继续断引用”。
        publishWarlordActionCancellation("parent_restart");
        StageRunSession.resetForRestart();
        cancelStoredStageStart();
        closeStage();
        activeStageRewards = null;
        var disposedTimePool:StageTimePoolController = timePoolController;
        var disposedWarlordRunner:WarlordSubStageRunner = warlordRunner;
        timePoolController = null;
        warlordRunner = null;
        _root.当前为战斗地图 = false;
        stageInfoList = null;
        currentStageInfo = null;
        currentStage = -1;
        isActive = false;
        calibrationHostInitialization = false;
        warlordActionSlot = null;
        lastWarlordActionBinding = null;
        lastWarlordActionTerminal = null;
        combatAdmission = null;
        stageMode = "invalid";
        stageValidationError = "";
        warlordConfig = null;
        clearTimePoolBestEffort(disposedTimePool);
        retireWarlordRunnerBestEffort(
            disposedWarlordRunner, "stage.parent-restart");
        org.flashNight.arki.scene.WarlordActionEncounterService
            .cancelForStageExit();

        // 断开与其他单例的循环引用
        sceneManager = null;
        spawner = null;
        stageEventHandler = null;

        // 重置状态标志
        isCleared = false;
        isFinished = false;
        isFailed = false;
    }

    /**
     * 重置单例状态（用于游戏重启后重新初始化）
     */
    public function reset():Void {
        dispose();
        // 单例保持存在，但状态重置为初始
        currentStage = -1;
        isActive = false;
        isCleared = false;
        isFinished = false;
        isFailed = false;
    }

    private function isCalibrationHostStage():Boolean {
        return _root.斗兽标定模式 === true && _root.角斗场对手类型 == "calibration";
    }

    private function initCalibrationHostStage(basicInfo:Object, expectedToken:String):Void {
        _root.当前通关的关卡 = "";
        _root.当前关卡名 = "斗兽标定竞技场";
        _root.关卡类型 = "斗兽标定";
        _root.敌人同伴数 = 0;
        _root.敌人总数 = 0;

        gameworld._arenaCalibrationStage = true;
        gameworld.允许通行 = false;
        gameworld.关卡结束 = false;
        gameworld.佣兵已进场 = false;
        gameworld.出生地.是否从门加载主角 = false;
        _global.ASSetPropFlags(gameworld, ["_arenaCalibrationStage", "佣兵已进场"], 1, false);

        // Capture the ordinary identity before loaders/Start listeners can
        // replace a MovieClip at this path. The cleared field token is not authority.
        var readyWorld:MovieClip = gameworld;
        var readyIdentity:Object = org.flashNight.arki.scene.StageReturnFlow.worldIdentity(readyWorld);

        _root.加载场景背景(basicInfo.Background);
        _root.加载后景(environment);

        if (_root.场景转换函数 != undefined && _root.帧计时器 != undefined) {
            _root.场景转换函数.上次切换帧数 = _root.帧计时器.当前帧数;
        }
        gameworld.dispatcher.publish("Start");
        ArenaCalibrationService.onCalibrationStageReady(readyWorld, readyIdentity, expectedToken);
    }



    public static function filterRewardsForSubStage(rewards:Array, subStageIndex:Number):Array {
        if (!(rewards instanceof Array)) return [];
        var stageIdx:Number = (typeof subStageIndex == "number" && (subStageIndex - subStageIndex) == 0 && subStageIndex >= 0)
            ? Math.floor(subStageIndex) : 0;
        var filtered:Array = [];
        for (var i:Number = 0; i < rewards.length; i++) {
            var row = rewards[i];
            if (!(row instanceof Array) || row.length < 3) continue;
            if (row.length >= 4 && row[3] != null) {
                var minStage:Number = Number(row[3]);
                if ((minStage - minStage) == 0 && minStage > 0 && stageIdx < Math.floor(minStage)) {
                    continue;
                }
            }
            filtered.push([row[0], row[1], row[2]]);
        }
        return filtered;
    }

    private function syncUnlockedStageRewards(subStageIndex:Number):Void {
        if (!(activeStageRewards instanceof Array)) return;
        _root.关卡可获得奖励品 = filterRewardsForSubStage(activeStageRewards, subStageIndex);
    }

    // 场景已画好电台和留言。只在被交互管理器选中时显示当前键位。
    private static function drawFieldRadio(clip:MovieClip, label:String, selected:Boolean):Void {
        clip._visible = selected;
        if (!selected) return;
        var vk:Number = Number(_root.互动键);
        var key:TextField = clip.keyCap;
        var action:TextField = clip.labelField;
        // 从右边返回时把提示让到左边。机身中线两边各留 24 像素，避免站定时来回跳。
        var dx:Number = clip._parent[_root.控制目标]._x - clip._x;
        var left:Boolean = dx > 24 || (dx >= -24 && clip.__radioLeft === true);
        // HeroMoved 会重复高亮同一个对象，复用字框和矢量底板。
        if (key != undefined && clip.__radioKey === vk && action.text == label && clip.__radioLeft === left) return;
        clip.__radioLeft = left;
        clip.__radioKey = vk;
        var name:String = typeof _root.keyshow == "function" ? _root.keyshow(vk) : "";
        if (!name) name = (vk >= 65 && vk <= 90) ? String.fromCharCode(vk) : "互动键";
        if (key == undefined) {
            clip.createTextField("keyCap", 1, 71, -80, 64, 23);
            clip.createTextField("labelField", 2, 102, -80, 136, 23);
            key = clip.keyCap;
            action = clip.labelField;
            key.selectable = action.selectable = false;
        }
        var fmt:TextFormat = new TextFormat("Microsoft YaHei", 14, 0x10201F, true);
        fmt.align = "center";
        key.text = name;
        key.setTextFormat(fmt);
        var w:Number = Math.max(24, Math.ceil(key.textWidth) + 10);
        key._width = w;
        fmt.color = 0xF0F4DE;
        action.text = label;
        action.setTextFormat(fmt);
        action._width = Math.ceil(action.textWidth) + 10;
        var end:Number = 82 + w + action._width;
        var side:Number = left ? -1 : 1;
        key._x = left ? 5 - end : 71;
        action._x = key._x + w + 5;
        clip.clear();
        clip.lineStyle(1, 0xA1D8CE, 95);
        clip.beginFill(0x101D22, 94);
        clip.moveTo(56 * side, -68);
        clip.lineTo(66 * side, -76);
        clip.lineTo(66 * side, -83);
        clip.lineTo(end * side, -83);
        clip.lineTo(end * side, -54);
        clip.lineTo(66 * side, -54);
        clip.lineTo(66 * side, -61);
        clip.lineTo(56 * side, -68);
        clip.endFill();
        clip.lineStyle();
        clip.beginFill(0xB1F3D4, 100);
        clip.moveTo(key._x, -79);
        clip.lineTo(key._x + w, -79);
        clip.lineTo(key._x + w, -58);
        clip.lineTo(key._x, -58);
        clip.endFill();
    }


    public static function drawEarlyExtractionBeacon(clip:MovieClip, labelText:String, highlighted:Boolean):Void {
        if (clip == null) return;
        if (clip.__earlyExtractState.fieldRadio === true) {
            drawFieldRadio(clip, labelText, highlighted);
            return;
        }
        var ringPad:MovieClip = clip.ringPad;
        if (ringPad == undefined) ringPad = clip.createEmptyMovieClip("ringPad", 1);
        ringPad.clear();
        var accent:Number = highlighted ? 0xFFE066 : 0x00E5B8;
        var fillAlpha:Number = highlighted ? 38 : 22;
        ringPad.lineStyle(2, accent, highlighted ? 100 : 85);
        ringPad.beginFill(0x092620, fillAlpha);
        ringPad.moveTo(-46, 0);
        ringPad.curveTo(-46, -18, 0, -18);
        ringPad.curveTo(46, -18, 46, 0);
        ringPad.curveTo(46, 18, 0, 18);
        ringPad.curveTo(-46, 18, -46, 0);
        ringPad.endFill();

        ringPad.lineStyle(1.5, accent, highlighted ? 95 : 65);
        ringPad.moveTo(-28, 0);
        ringPad.curveTo(-28, -10, 0, -10);
        ringPad.curveTo(28, -10, 28, 0);
        ringPad.curveTo(28, 10, 0, 10);
        ringPad.curveTo(-28, 10, -28, 0);

        // 向上撤离双折箭头
        ringPad.lineStyle(2, accent, 100);
        ringPad.moveTo(-10, -22);
        ringPad.lineTo(0, -31);
        ringPad.lineTo(10, -22);
        ringPad.moveTo(-7, -14);
        ringPad.lineTo(0, -21);
        ringPad.lineTo(7, -14);

        // 顶部悬浮底板与文字提示
        var badge:MovieClip = clip.badgeBg;
        if (badge == undefined) badge = clip.createEmptyMovieClip("badgeBg", 2);
        badge.clear();
        badge.lineStyle(1, accent, highlighted ? 100 : 75);
        badge.beginFill(0x0E161D, highlighted ? 92 : 78);
        badge.moveTo(-108, -60);
        badge.lineTo(108, -60);
        badge.lineTo(108, -36);
        badge.lineTo(-108, -36);
        badge.lineTo(-108, -60);
        badge.endFill();

        var tf:TextField = clip.labelField;
        if (tf == undefined) {
            clip.createTextField("labelField", 3, -106, -59, 212, 22);
            tf = clip.labelField;
            tf.selectable = false;
        }
        var fmt:TextFormat = new TextFormat();
        fmt.font = "Microsoft YaHei";
        fmt.size = 12;
        fmt.bold = true;
        fmt.align = "center";
        fmt.color = highlighted ? 0xFFE066 : 0x7FFFD4;
        tf.text = highlighted ? ("▶ 按互动键 · " + labelText + "结算 ◀") : ("[" + labelText + "] 可达标撤离");
        tf.setTextFormat(fmt);
    }

    public static function handleEarlyExtractionInteract(clip:MovieClip, state:Object):Void {
        if (clip == null || state == null) return;
        var manager:StageManager = state.manager;
        var world:MovieClip = state.world;
        var currentWorld:MovieClip = _root.gameworld;
        if (manager !== StageManager.instance || !manager.isActive || !manager.isCleared
                || manager.isFinished || manager.isFailed || manager.currentStage !== state.expectedStage
                || manager.gameworld !== world || currentWorld !== world
                || world.__stageIntroExecutionHeld === true || world.__combatAdmitted === false
                || manager.stageMode == "warlord"
                || StageReturnFlow.worldIdentity(currentWorld) !== state.owner
                || clip.__earlyExtractToken !== state.token || clip.enableInteractionKey !== true
                || _root.暂停 === true || _root.场景转换中 === true
                || org.flashNight.arki.dialogue.NativeDialogueService.hasActiveSession()) {
            return;
        }
        var actor:MovieClip = currentWorld[_root.控制目标];
        var actorZ:Number = isNaN(actor.Z轴坐标) ? actor._y : actor.Z轴坐标;
        if (!(actor.hp > 0) || Math.abs(actor._x - state.bx) > state.distX
                || Math.abs(actorZ - state.by) > state.distZ) {
            return;
        }
        clip.enableInteractionKey = false;
        currentWorld.允许通行 = false;
        manager.destroyEarlyExtractionBeacon();
        try {
            if (typeof _root.播放音效 == "function") _root.播放音效(state.fieldRadio ? "dz_radio.wav" : "触电.wav");
            if (state.fieldRadio && typeof _root.最上层发布文字提示 == "function") {
                _root.最上层发布文字提示("资料已传回A兵团，撤离！");
            }
            EffectSystem.Effect("小过关提示动画", actor._x, actor._y, 100);
        } catch (extractFxError) {
            trace("[StageManager] early extraction cue failed: " + extractFxError);
        }
        manager.finishStage();
    }

    private function spawnEarlyExtractionBeacon(world:MovieClip, spec:Object):Void {
        destroyEarlyExtractionBeacon();
        if (world == null || spec == null || sceneManager == null || sceneManager.gameworld !== world) return;
        var worldIdentity:Object = StageReturnFlow.worldIdentity(world);
        if (worldIdentity == null) return;
        var bx:Number = Number(spec.x);
        var by:Number = Number(spec.y);
        if ((bx - bx) != 0 || (by - by) != 0) return;
        // 实物在美术层。只有近身操作提示需要越过主角和战宠，不新建常驻场景物件。
        var policy:String = spec.fieldRadio === true ? "Foreground" : "Ground";
        var clip:MovieClip = sceneManager.addInstance({x:bx, y:by, DepthPolicy:policy}, "__earlyExtractionBeacon");
        if (clip == undefined) return;
        var token:Object = {};
        var distX:Number = Number(spec.distX) > 0 ? Number(spec.distX) : 85;
        var distZ:Number = Number(spec.distZ) > 0 ? Number(spec.distZ) : 70;
        var labelText:String = String(spec.label || "撤离信标");
        var state:Object = {
            manager:this,
            world:world,
            owner:worldIdentity,
            token:token,
            expectedStage:currentStage,
            bx:bx,
            by:by,
            distX:distX,
            distZ:distZ,
            fieldRadio:spec.fieldRadio === true,
            label:labelText
        };
        clip.__earlyExtractToken = token;
        clip.__earlyExtractState = state;
        clip.enableInteractionKey = true;
        drawEarlyExtractionBeacon(clip, labelText, false);

        clip.onHighlight = function():Void {
            var st:Object = this.__earlyExtractState;
            if (st != null && this.__earlyExtractToken === st.token) {
                StageManager.drawEarlyExtractionBeacon(this, st.label, true);
            }
        };
        clip.onUnhighlight = function():Void {
            var st:Object = this.__earlyExtractState;
            if (st != null && this.__earlyExtractToken === st.token) {
                StageManager.drawEarlyExtractionBeacon(this, st.label, false);
            }
        };
        clip.onInteract = function():Void {
            StageManager.handleEarlyExtractionInteract(this, this.__earlyExtractState);
        };

        earlyExtractionHandle = {
            world:world,
            owner:worldIdentity,
            clip:clip,
            token:token,
            depthOwner:clip.__dmOwner
        };
        if (typeof world.addInteraction == "function") {
            world.addInteraction(clip, distX, distZ, bx, by);
        }
        var hero:MovieClip = world[_root.控制目标];
        if (hero != undefined && hero._name != undefined) {
            var heroZ:Number = isNaN(hero.Z轴坐标) ? hero._y : hero.Z轴坐标;
            SceneInteractionManager.getInstance().update(hero._x, heroZ);
        }
        if (spec.hint != null && String(spec.hint) != "") {
            try {
                if (typeof _root.最上层发布文字提示 == "function") {
                    _root.最上层发布文字提示(String(spec.hint));
                }
            } catch (extractHintError) {
                trace("[StageManager] early extraction hint failed: " + extractHintError);
            }
        }
    }

    public function destroyEarlyExtractionBeacon():Void {
        var h:Object = earlyExtractionHandle;
        earlyExtractionHandle = null;
        if (h == null) return;
        var clip:MovieClip = h.clip;
        if (clip != undefined && clip.__earlyExtractToken === h.token) {
            clip.enableInteractionKey = false;
            delete clip.__earlyExtractState;
            delete clip.onInteract;
            delete clip.onHighlight;
            delete clip.onUnhighlight;
            if (h.world != null && clip._parent === h.world
                    && StageReturnFlow.worldIdentity(h.world) === h.owner
                    && sceneManager != null) {
                sceneManager.destroyWorldClip(clip, h.depthOwner);
            }
        }
    }

    // 执行压力板事件，目前每个压力板只能被踩下一次
    private function handleTriggers(heroX:Number, heroZ:Number){
        if(currentStageInfo.triggerInfo.length <= 0){
            return;
        }

        for(var i = currentStageInfo.triggerInfo.length - 1; i > -1; i--){
            var trigger = currentStageInfo.triggerInfo[i];
            if(!isNaN(trigger.Xmin) && heroX <= trigger.Xmin) continue;
            if(!isNaN(trigger.Xmax) && heroX >= trigger.Xmax) continue;
            if(!isNaN(trigger.Ymin) && heroZ <= trigger.Ymin) continue;
            if(!isNaN(trigger.Ymax) && heroZ >= trigger.Ymax) continue;
            // 发布压力板事件并移除压力板
            gameworld.dispatcher.publish("TriggerPressed", trigger.id);
            currentStageInfo.triggerInfo.splice(i,1);
        }
    }

}
