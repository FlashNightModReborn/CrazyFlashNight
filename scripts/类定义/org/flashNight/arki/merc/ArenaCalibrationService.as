import org.flashNight.arki.merc.HumanoidTrial;
/**
 * 文件：org/flashNight/arki/merc/ArenaCalibrationService.as
 * 说明：竞技场斗兽标定的 AS2 端 runner。
 *
 * C# 下发：
 *   {task:"cmd", action:"arenaCalibrationRun", callId, batchId, caseId, caseHash,
 *    runId, repeatIndex, timeoutFrames, spawnDistance?,
 *    blueFormation?, redFormation?, formationSpacing?, authorityContext?,
 *    blueRoster:[{兵种,等级,Parameters}|{petId,identifier,rosterType,sourceId,等级,hpPermille,strategicPromotions}],
 *    redRoster:[...]}
 *   {task:"cmd", action:"arenaCalibrationAbort", callId, batchId, reason}
 *
 * AS2 回包：
 *   {task:"arena_calibration_response", callId, success, status, winner, frames,
 *    durationMs, spawnDistance, blueFormation, redFormation, formationSpacing,
 *    phaseSpawnCount, spawnedUnits, blueX, redX, blueSpawnPositions, redSpawnPositions,
 *    formationAudit, authorityContext, blue, red, blueUnitResults, redUnitResults, errors}
 *
 * 本服务不走普通角斗场押金/奖金/FinishStage 链；若当前不在专用斗兽标定竞技场，
 * 先请求 StageManager 通过正常跳关进入 no-player host，再继续同一轮 run。
 * 专用舞台不生成主角/同伴，只生成本轮蓝/红单位，监控存活/超时，结束后清理生成单位并回包。
 */
import LiteJSON;
import org.flashNight.arki.camera.HorizontalScroller;
import org.flashNight.arki.scene.SceneManager;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.arki.merc.ArenaController;

class org.flashNight.arki.merc.ArenaCalibrationService {
    private static var _json:LiteJSON;
    private static var _inited:Boolean = false;
    private static var _active:Object = undefined;
    private static var _pendingRun:Object = undefined;
    private static var _pendingStageRequest:Object = undefined;
    private static var _transitionStarted:Boolean = false;
    private static var _presentedWorldIdentity:Object = undefined;
    private static var _presentedScene:Number = -1;
    private static var _originalLoadGameWorldUnit:Function = undefined;
    private static var _loaderHookInstalled:Boolean = false;
    private static var _runSeq:Number = 0;
    private static var _stageRequestSeq:Number = 0;
    private static var SNAPSHOT_WARMUP_FRAMES:Number = 5;
    private static var CALIBRATION_STAGE_LINKAGE:String = "wuxianguotu_1";
    private static var CALIBRATION_STAGE_NAME:String = "斗兽标定竞技场";
    private static var CALIBRATION_CENTER_X:Number = 895;
    private static var CALIBRATION_CENTER_Y:Number = 430;
    private static var CALIBRATION_DEFAULT_SPAWN_DISTANCE:Number = 650;
    private static var CALIBRATION_BLUE_X:Number = 570;
    private static var CALIBRATION_RED_X:Number = 1220;
    private static var CALIBRATION_XMIN:Number = 230;
    private static var CALIBRATION_XMAX:Number = 1560;
    private static var CALIBRATION_YMIN:Number = 242;
    private static var CALIBRATION_YMAX:Number = 620;
    private static var CALIBRATION_BG_WIDTH:Number = 1688;
    private static var CALIBRATION_BG_HEIGHT:Number = 640;
    private static var CALIBRATION_MIN_SPAWN_DISTANCE:Number = 180;
    private static var CALIBRATION_SPAWN_EDGE_RESERVE:Number = 290;
    private static var CALIBRATION_DEFAULT_FORMATION:String = "line";
    private static var CALIBRATION_DEFAULT_FORMATION_SPACING:Number = 54;
    private static var CALIBRATION_MIN_FORMATION_SPACING:Number = 36;
    private static var CALIBRATION_MAX_FORMATION_SPACING:Number = 96;
    private static var SPECTATOR_CAMERA_INTERVAL:Number = 4;
    private static var SPECTATOR_CAMERA_EASE:Number = 7;
    private static var SPECTATOR_CAMERA_PAIR_RANGE:Number = 760;

    public static function install():Void {
        if (_inited) return;
        _json = new LiteJSON();
        if (_root.gameCommands == undefined) _root.gameCommands = {};

        _root.gameCommands["arenaCalibrationRun"] = function(params) {
            org.flashNight.arki.merc.ArenaCalibrationService.handleRun(params);
        };
        _root.gameCommands["arenaCalibrationAbort"] = function(params) {
            org.flashNight.arki.merc.ArenaCalibrationService.handleAbort(params);
        };

        _inited = true;
    }
    public static function isProjectionInstallClean():Boolean {
        return _active == undefined && _pendingRun == undefined && _pendingStageRequest == undefined && !_transitionStarted;
    }

    /** focused TestLoader 专用：只布置尚未 ready 的 pending run。 */
    public static function testOnlySetPendingRun(params:Object):Void {
        _active = undefined;
        _pendingRun = params;
        if (params != undefined) params._arenaContext = captureRunContext(params);
        _pendingStageRequest = undefined;
        _transitionStarted = false;
        _presentedWorldIdentity = undefined;
        _presentedScene = -1;
    }

    /** focused TestLoader owner setup；测试必须调用真实 loader hook 验登记。 */
    public static function testOnlySetPhaseOwner(owner:Object):Void {
        if (owner == undefined) {
            restorePhaseSpawnHook();
            _active = undefined;
            return;
        }
        _active = owner;
        installPhaseSpawnHook();
    }

    /** focused TestLoader 专用：纯函数投影阵型坐标，不读写 gameworld。 */
    public static function testOnlyProjectFormation(formation:String, side:String,
            total:Number, anchorX:Number, anchorY:Number, spacing:Number):Array {
        var count:Number = Math.floor(Number(total));
        if (isNaN(count) || count < 0) count = 0;
        var positions:Array = [];
        for (var i:Number = 0; i < count; i++) {
            positions.push(resolveFormationPosition(
                formation, side, i, count, anchorX, anchorY, spacing));
        }
        return positions;
    }

    /** focused TestLoader 专用：纯投影实际距离与双方阵型，不读写 gameworld。 */
    public static function testOnlyProjectArenaDeployment(spawnDistance:Number,
            formation:String, total:Number, spacing:Number,
            centerX:Number, centerY:Number):Object {
        var origin:Object = resolveOriginProjection(
            spawnDistance, centerX, centerY);
        var actualSpacing:Number = resolveFormationSpacing(
            {formationSpacing:spacing});
        return {
            spawnDistance:origin.spawnDistance,
            blueX:origin.blueX,
            redX:origin.redX,
            y:origin.y,
            formationSpacing:actualSpacing,
            blue:testOnlyProjectFormation(formation, "blue", total,
                origin.blueX, origin.y, actualSpacing),
            red:testOnlyProjectFormation(formation, "red", total,
                origin.redX, origin.y, actualSpacing)
        };
    }

    public static function handleRun(params:Object):Void {
        if (params == undefined) params = {};
        var callId = params.callId;
        var context:Object = captureRunContext(params);
        if (context == undefined) {
            sendResponse({task:"arena_calibration_response", callId:callId,
                success:false, status:"invalid_case", winner:"none",
                errors:[{code:"invalid_context", message:"exact run context is required"}]}, undefined);
            return;
        }
        if (String(_root.cf7WorkerProjectionVersion || "") == "1"
            && !org.flashNight.arki.render.WorkerProjectionPolicy.matchesRun(params.projectionContract)) {
            sendResponse({task:"arena_calibration_response",callId:callId,success:false,status:"error",winner:"none",
                errors:[{code:"projection_contract_mismatch",message:"run requires the installed Worker contract"}]},context);
            return;
        }
        if (String(_root.cf7WorkerProjectionVersion || "") == "1")
            context.projectionBinding = org.flashNight.arki.render.WorkerProjectionPolicy.captureResultBinding(params.projectionContract);
        // Capture a plain-object value before any asynchronous stage transition.
        params = ObjectUtil.clone(params);
        params._arenaContext = context;

        if (_active != undefined) {
            finish("aborted", "none", [{code: "aborted", message: "superseded by a new calibration run"}]);
        }
        if (_pendingRun != undefined) {
            if (_transitionStarted == true) {
                sendResponse({
                    task: "arena_calibration_response",
                    callId: callId,
                    success: false,
                    status: "stage_failed",
                    winner: "none",
                    frames: 0,
                    durationMs: 0,
                    blue: emptySideSummary(),
                    red: emptySideSummary(),
                    errors: [{code: "stage_transition_pending", message: "calibration stage transition is already committed"}]
                }, context);
                return;
            }
            var supersededRun:Object = _pendingRun;
            cancelPendingStageRequest();
            _pendingRun = undefined;
            _pendingStageRequest = undefined;
            _transitionStarted = false;
            clearCalibrationGlobals();
            sendResponse({
                task: "arena_calibration_response",
                callId: supersededRun.callId,
                success: false,
                status: "aborted",
                winner: "none",
                frames: 0,
                durationMs: 0,
                blue: emptySideSummary(),
                red: emptySideSummary(),
                errors: [{code: "aborted", message: "superseded by a new calibration run before stage ready"}]
            }, supersededRun._arenaContext);
        }

        if (!isLoaderReady()) {
            sendResponse({
                task: "arena_calibration_response",
                callId: callId,
                success: false,
                status: "stage_failed",
                winner: "none",
                frames: 0,
                durationMs: 0,
                blue: emptySideSummary(),
                red: emptySideSummary(),
                errors: [{code: "stage_failed", message: "unit loader or calibration stage loader is not ready"}]
            }, context);
            return;
        }

        var errors:Array = [];
        var blueRoster:Array = normalizeRoster(params.blueRoster, "blue", errors);
        var redRoster:Array = normalizeRoster(params.redRoster, "red", errors);
        if (errors.length > 0) {
            sendResponse({
                task: "arena_calibration_response",
                callId: callId,
                success: false,
                status: "invalid_case",
                winner: "none",
                frames: 0,
                durationMs: 0,
                blue: emptySideSummary(),
                red: emptySideSummary(),
                errors: errors
            }, context);
            return;
        }

        if (!isCalibrationStageActive()) {
            if (requestCalibrationStage(params, errors)) return;
            clearCalibrationGlobals();
            sendResponse({
                task: "arena_calibration_response",
                callId: callId,
                success: false,
                status: "stage_failed",
                winner: "none",
                frames: 0,
                durationMs: 0,
                blue: emptySideSummary(),
                red: emptySideSummary(),
                errors: errors.length > 0 ? errors : [{code: "stage_failed", message: "failed to enter calibration arena stage"}]
            }, context);
            return;
        }

        if (!isCalibrationWorldPresented()) {
            sendResponse({task:"arena_calibration_response", callId:callId,
                success:false, status:"stage_failed", winner:"none", frames:0, durationMs:0,
                blue:emptySideSummary(), red:emptySideSummary(),
                errors:[{code:"calibration_presentation_pending", message:"calibration world has no exact completed reveal"}]}, context);
            return;
        }

        if (!prepareCalibrationStage(errors) || !isRuntimeReady()) {
            clearCalibrationGlobals();
            sendResponse({
                task: "arena_calibration_response",
                callId: callId,
                success: false,
                status: "stage_failed",
                winner: "none",
                frames: 0,
                durationMs: 0,
                blue: emptySideSummary(),
                red: emptySideSummary(),
                errors: errors.length > 0 ? errors : [{code: "stage_failed", message: "calibration arena stage is not ready"}]
            }, context);
            return;
        }

        _runSeq++;
        var runKey:String = sanitizeName(String(params.runId || ("run" + _runSeq)));
        var origin:Object = resolveOrigin(params);
        var blueFormation:String = normalizeFormation(params.blueFormation);
        var redFormation:String = normalizeFormation(params.redFormation);
        var formationSpacing:Number = resolveFormationSpacing(params);
        ensureCalibrationSource();
        guardArenaContamination(errors, true, true);
        var gw:MovieClip = _root.gameworld;
        // 上一局清场后仍可能有迟发效果。生成双方前再清一次，失败时拒绝复用。
        if (!clearArenaEffects()) {
            clearCalibrationGlobals();
            sendResponse({task:"arena_calibration_response", callId:callId, success:false,
                status:"contamination", winner:"none", frames:0, durationMs:0,
                blue:emptySideSummary(), red:emptySideSummary(),
                errors:[{code:"arena_cleanup_failed", message:"calibration effects not retired"}]}, context);
            return;
        }
        gw._arenaRound = {world:gw.__stageReturnWorldIdentity, tokens:[], open:true, attaching:0};
        gw._arenaUnitCreated = function(child:MovieClip, shooter:MovieClip):Void {
            org.flashNight.arki.merc.ArenaCalibrationService.recordArenaUnit(child, shooter);
        };

        var blueUnits:Array = spawnSide(blueRoster, "blue", false, origin.blueX, origin.y, runKey, blueFormation, formationSpacing, errors);
        var redUnits:Array = spawnSide(redRoster, "red", true, origin.redX, origin.y, runKey, redFormation, formationSpacing, errors);

        if (blueUnits.length == 0 || redUnits.length == 0) {
            var row:Object = {
                task: "arena_calibration_response",
                callId: callId,
                success: false,
                status: "spawn_failed",
                winner: "none",
                frames: 0,
                durationMs: 0,
                spawnDistance: origin.spawnDistance,
                blueFormation: blueFormation,
                redFormation: redFormation,
                formationSpacing: formationSpacing,
                phaseSpawnCount: 0,
                spawnedUnits: [],
                blueX: origin.blueX,
                redX: origin.redX,
                blueSpawnPositions: captureSpawnPositions(blueUnits),
                redSpawnPositions: captureSpawnPositions(redUnits),
                formationAudit: buildFormationAudit(blueUnits, redUnits),
                authorityContext: params.authorityContext != undefined
                    ? ObjectUtil.clone(params.authorityContext) : {},
                blue: summarizeSide(blueUnits),
                red: summarizeSide(redUnits),
                blueUnitResults: summarizeUnitResults(blueUnits),
                redUnitResults: summarizeUnitResults(redUnits),
                errors: errors
            };
            closeArenaRound();
            cleanupUnits(blueUnits);
            cleanupUnits(redUnits);
            clearArenaEffects();
            resetCalibrationSource();
            clearCalibrationGlobals();
            sendResponse(row, context);
            return;
        }

        var timeoutFrames:Number = Number(params.timeoutFrames);
        if (isNaN(timeoutFrames) || timeoutFrames < 1) timeoutFrames = 5400;

        _active = {
            context: context,
            presentationAtStart: capturePresentationAudit(),
            callId: callId,
            batchId: String(params.batchId || ""),
            caseId: String(params.caseId || ""),
            caseHash: String(params.caseHash || ""),
            runId: String(params.runId || runKey),
            authorityContext: params.authorityContext != undefined
                ? ObjectUtil.clone(params.authorityContext) : {},
            repeatIndex: Number(params.repeatIndex),
            timeoutFrames: timeoutFrames,
            frames: 0,
            startedMs: getTimer(),
            primed: false,
            snapshotFrames: 0,
            blueUnits: blueUnits,
            redUnits: redUnits,
            errors: errors,
            spawnDistance: origin.spawnDistance,
            blueX: origin.blueX,
            redX: origin.redX,
            blueFormation: blueFormation,
            redFormation: redFormation,
            formationSpacing: formationSpacing,
            phaseSpawnCount: 0,
            spawnedUnits: [],
            auxUnits: [],
            lastHotspotX: CALIBRATION_CENTER_X,
            lastHotspotY: CALIBRATION_CENTER_Y
        };

        registerArenaUnits();
        if (guardArenaContamination(errors, true, false) != true) {
            finish("contamination", "none", errors);
            return;
        }
        installPhaseSpawnHook();
        installClock();
    }

    public static function onCalibrationStageReady(world:Object, worldIdentity:Object, expectedToken:String):Void {
        var request:Object = _pendingStageRequest;
        if (!matchesPendingStageRequest(request, expectedToken) || _transitionStarted !== true
                || !sameRunContext(request.runContext, _pendingRun._arenaContext)
                || world != _root.gameworld || world._arenaCalibrationStage !== true
                || worldIdentity == undefined || worldIdentity !== _root.gameworld.__stageReturnWorldIdentity
                || request.presentationFade != _root.淡出动画 || request.presentationIdentity == undefined
                || request.presentationIdentity !== _root.淡出动画.__transitionProjectionIdentity) return;
        if (request.presentationRegistered === true) return;

        // Configure the empty visual world before asking Host for its native
        // scene fence. No actors, run clock or ordinary SceneReady are admitted.
        var errors:Array = [];
        if (!prepareCalibrationStage(errors) || !isRuntimeReady()) {
            handleStageDataFailed(request, expectedToken);
            return;
        }
        request.readyWorld = world;
        request.readyIdentity = worldIdentity;
        request.readyScene = org.flashNight.arki.weather.WorldLightingBridge.sceneNumber();
        request.presentationRegistered = org.flashNight.arki.ui.SceneTransitionService.calibrationWorldReady(
            world, worldIdentity, request.presentationFade, request.presentationIdentity,
            request, ObjectUtil.clone(request.runContext),
            org.flashNight.arki.merc.ArenaCalibrationService.onCalibrationPresentationReleased);
    }

    public static function onCalibrationPresentationReleased(request:Object, context:Object,
            world:Object, worldIdentity:Object, fade:Object, presentationIdentity:Object):Void {
        if (!matchesPendingStageRequest(request, request.token) || _transitionStarted !== true
                || request.presentationRegistered !== true
                || context == undefined || !sameRunContext(context, request.runContext)
                || !sameRunContext(context, _pendingRun._arenaContext)
                || world != _root.gameworld || world._arenaCalibrationStage !== true
                || worldIdentity == undefined || worldIdentity !== request.readyIdentity
                || worldIdentity !== _root.gameworld.__stageReturnWorldIdentity
                || fade != _root.淡出动画 || fade != request.presentationFade || fade._currentframe != 36
                || presentationIdentity !== request.presentationIdentity
                || presentationIdentity !== _root.淡出动画.__transitionProjectionIdentity
                || request.readyScene != org.flashNight.arki.weather.WorldLightingBridge.sceneNumber()
                || org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()) return;
        var params:Object = _pendingRun;
        // Consume before starting the original runner: duplicate/late callbacks
        // cannot start another run. This receipt survives finish on this world only.
        _presentedWorldIdentity = worldIdentity;
        _presentedScene = request.readyScene;
        _pendingRun = undefined;
        _pendingStageRequest = undefined;
        _transitionStarted = false;
        handleRun(params);
    }

    /** StageManager 已进入 host 初始化但同步 setup 失败时的 exact 终止入口。 */
    public static function onCalibrationStageInitializationFailed(expectedToken:String):Void {
        var token:String = String(expectedToken || "");
        if (_pendingStageRequest != undefined) {
            if (token != ""
                    && String(_pendingStageRequest.token || "") === token) {
                handleStageDataFailed(_pendingStageRequest, token);
                return;
            }
            // A 的迟到 StageManager failure 不能清掉已成为当前 owner 的 B。
            // controller cancel 同样携带 A token，只允许撤销仍属于 A 的底层预载。
            if (token != "") ArenaController.cancelPendingStageStart(token);
            trace("[ArenaCalibration] stale stage initialization failure ignored");
            return;
        }
        if (token != "") ArenaController.cancelPendingStageStart(token);
        _pendingRun = undefined;
        _pendingStageRequest = undefined;
        _transitionStarted = false;
        clearCalibrationGlobals();
    }

    public static function handleAbort(params:Object):Void {
        if (params == undefined) params = {};
        var callId = params.callId;
        var batchId:String = String(params.batchId || "");
        var context:Object = captureRunContext(params);
        var currentContext:Object = _active != undefined ? _active.context
            : (_pendingRun != undefined ? _pendingRun._arenaContext : undefined);
        if (context == undefined || (currentContext != undefined
                && !sameRunContext(context, currentContext))) {
            sendResponse({task:"arena_calibration_response", callId:callId,
                success:false, status:"error", winner:"none",
                errors:[{code:"context_mismatch", message:"abort must name the exact active run"}]}, context);
            return;
        }

        if (_pendingRun != undefined) {
            if (batchId != "" && String(_pendingRun.batchId || "") != "" && batchId != String(_pendingRun.batchId || "")) {
                sendResponse({
                    task: "arena_calibration_response",
                    callId: callId,
                    success: false,
                    status: "error",
                    winner: "none",
                    frames: 0,
                    durationMs: 0,
                    blue: emptySideSummary(),
                    red: emptySideSummary(),
                    errors: [{code: "batch_mismatch", message: "abort batchId does not match pending calibration run"}]
                }, context);
                return;
            }

            if (_transitionStarted == true) {
                sendResponse({
                    task: "arena_calibration_response",
                    callId: callId,
                    success: false,
                    status: "error",
                    winner: "none",
                    frames: 0,
                    durationMs: 0,
                    blue: emptySideSummary(),
                    red: emptySideSummary(),
                    errors: [{code: "stage_transition_pending", message: "calibration stage transition can no longer be aborted"}]
                }, context);
                return;
            }

            cancelPendingStageRequest();
            _pendingRun = undefined;
            _pendingStageRequest = undefined;
            if (_transitionStarted != true) clearCalibrationGlobals();
            sendResponse({
                task: "arena_calibration_response",
                callId: callId,
                success: true,
                status: "aborted",
                winner: "none",
                frames: 0,
                durationMs: 0,
                blue: emptySideSummary(),
                red: emptySideSummary(),
                errors: [{code: "aborted", message: String(params.reason || "abort requested before stage ready")}]
            }, context);
            return;
        }

        if (_active == undefined) {
            sendResponse({
                task: "arena_calibration_response",
                callId: callId,
                success: true,
                status: "aborted",
                winner: "none",
                frames: 0,
                durationMs: 0,
                blue: emptySideSummary(),
                red: emptySideSummary(),
                errors: [{code: "not_running", message: "no active calibration run"}]
            }, context);
            return;
        }

        if (batchId != "" && String(_active.batchId || "") != "" && batchId != String(_active.batchId || "")) {
            sendResponse({
                task: "arena_calibration_response",
                callId: callId,
                success: false,
                status: "error",
                winner: "none",
                frames: _active.frames,
                durationMs: getTimer() - _active.startedMs,
                blue: summarizeSide(_active.blueUnits),
                red: summarizeSide(_active.redUnits),
                errors: [{code: "batch_mismatch", message: "abort batchId does not match active calibration run"}]
            }, context);
            return;
        }

        var errors:Array = _active.errors;
        if (errors == undefined) errors = [];
        errors.push({code: "aborted", message: String(params.reason || "abort requested")});
        finish("aborted", "none", errors);
    }

    private static function hasPressure(units:Array):Boolean {
        for (var i:Number = 0; i < units.length; i++) if (units[i].pressure != null) return true;
        return false;
    }

    public static function tick():Void {
        if (_active == undefined) return;
        _active.frames++;
        var purged:Number = purgePlayerActors(_active.errors, _active.playerPurgeWarned != true);
        if (purged > 0) _active.playerPurgeWarned = true;
        registerArenaUnits();
        if (guardArenaContamination(_active.errors, true, false) != true) {
            finish("contamination", "none", _active.errors);
            return;
        }
        if (guardCalibrationFactionIntegrity(_active.errors) != true) {
            finish("contamination", "none", _active.errors);
            return;
        }

        if (_active.primed != true) {
            _active.snapshotFrames++;
            var blueReady:Boolean = captureStartSnapshots(_active.blueUnits, _active.errors, false);
            var redReady:Boolean = captureStartSnapshots(_active.redUnits, _active.errors, false);
            if ((blueReady && redReady) || _active.snapshotFrames >= SNAPSHOT_WARMUP_FRAMES) {
                captureStartSnapshots(_active.blueUnits, _active.errors, true);
                captureStartSnapshots(_active.redUnits, _active.errors, true);
                primeTargets(_active.blueUnits, _active.redUnits);
                _active.recordPressure = hasPressure(_active.blueUnits) || hasPressure(_active.redUnits);
                _active.primed = true;
                updateSpectatorCamera(true);
            }
            return;
        }

        if (_active.recordPressure) {
            var now:Number = _root.帧计时器.当前帧数;
            HumanoidTrial.snapshot(_active.blueUnits, now);
            HumanoidTrial.snapshot(_active.redUnits, now);
        }
        observeDeadUnits(_active.blueUnits);
        observeDeadUnits(_active.redUnits);
        updateSpectatorCamera(false);

        var blueAlive:Number = countAlive(_active.blueUnits);
        var redAlive:Number = countAlive(_active.redUnits);
        var deathEffectsPending:Boolean = hasPendingDeathEffects(_active.blueUnits) || hasPendingDeathEffects(_active.redUnits);

        if (_active.frames >= _active.timeoutFrames) {
            finish("timeout", "timeout", _active.errors);
            return;
        }
        if (deathEffectsPending == true) {
            return;
        }

        if (blueAlive <= 0 && redAlive <= 0) {
            finish("finished", "draw", _active.errors);
            return;
        }
        if (blueAlive <= 0) {
            finish("finished", "red", _active.errors);
            return;
        }
        if (redAlive <= 0) {
            finish("finished", "blue", _active.errors);
            return;
        }
    }

    private static function isRuntimeReady():Boolean {
        if (_root.gameworld == undefined) return false;
        if (typeof _root.gameworld.getNextHighestDepth != "function") return false;
        if (typeof _root.加载游戏世界人物 != "function") return false;
        if (_root.兵种库 == undefined) return false;
        return true;
    }

    public static function handleStageDataReady(expectedRequest:Object, expectedToken:String):Void {
        if (!matchesPendingStageRequest(expectedRequest, expectedToken)) return;
        if (typeof _root.淡出动画.淡出跳转帧 != "function") {
            handleStageDataFailed(expectedRequest, expectedToken);
            return;
        }
        // apply 会覆盖普通关卡/角斗场上下文；fade 同步失败时必须把这些值
        // 精确恢复到本请求写入前，而不是只清几个 calibration 布尔量。
        expectedRequest.transitionGlobalsSnapshot = captureCalibrationTransitionGlobals();
        applyCalibrationTransitionGlobals();
        _transitionStarted = true;
        try {
            expectedRequest.presentationFade = _root.淡出动画;
            var fadeAccepted = _root.淡出动画.淡出跳转帧(CALIBRATION_STAGE_LINKAGE);
            if (fadeAccepted === false) {
                _transitionStarted = false;
                handleStageDataFailed(expectedRequest, expectedToken);
                return;
            }
            // The real fade entry synchronously begins its Web projection.
            expectedRequest.presentationIdentity = _root.淡出动画.__transitionProjectionIdentity;
        } catch (fadeError) {
            trace("[ArenaCalibration] stage fade failed: " + fadeError);
            _transitionStarted = false;
            handleStageDataFailed(expectedRequest, expectedToken);
        }
    }

    public static function handleStageDataFailed(expectedRequest:Object, expectedToken:String):Void {
        if (!matchesPendingStageRequest(expectedRequest, expectedToken)) return;
        var params:Object = _pendingRun;
        var transitionSnapshot:Object = expectedRequest.transitionGlobalsSnapshot;
        ArenaController.cancelPendingStageStart(expectedToken);
        _pendingRun = undefined;
        _pendingStageRequest = undefined;
        _transitionStarted = false;
        if (transitionSnapshot != undefined) {
            restoreCalibrationTransitionGlobals(transitionSnapshot);
            expectedRequest.transitionGlobalsSnapshot = undefined;
        } else {
            clearCalibrationGlobals();
        }
        sendResponse({
            task: "arena_calibration_response",
            callId: params.callId,
            success: false,
            status: "stage_failed",
            winner: "none",
            frames: 0,
            durationMs: 0,
            blue: emptySideSummary(),
            red: emptySideSummary(),
            errors: [{code: "stage_failed", message: "failed to load calibration arena stage data"}]
        }, params._arenaContext);
    }

    private static function matchesPendingStageRequest(
            expectedRequest:Object, expectedToken:String):Boolean {
        if (_pendingRun == undefined || _pendingStageRequest == undefined
                || expectedRequest == undefined
                || _pendingStageRequest !== expectedRequest
                || expectedRequest.params !== _pendingRun
                || Number(expectedRequest.generation) != Number(_pendingStageRequest.generation)) {
            return false;
        }
        var token:String = String(expectedToken || "");
        return token != "" && String(expectedRequest.token || "") === token;
    }

    private static function cancelPendingStageRequest():Boolean {
        var token:String = _pendingStageRequest != undefined
            ? String(_pendingStageRequest.token || "") : "";
        if (token != "") return ArenaController.cancelPendingStageStart(token);
        return ArenaController.cancelPendingStageStart();
    }

    private static function isCalibrationStageActive():Boolean {
        return _root.gameworld != undefined && _root.gameworld._arenaCalibrationStage === true;
    }

    private static function isCalibrationWorldPresented():Boolean {
        return _presentedWorldIdentity != undefined
            && _presentedWorldIdentity === _root.gameworld.__stageReturnWorldIdentity
            && _presentedScene == org.flashNight.arki.weather.WorldLightingBridge.sceneNumber()
            && !org.flashNight.arki.ui.SceneTransitionService.isPresentationPending();
    }

    private static function isLoaderReady():Boolean {
        if (typeof _root.加载游戏世界人物 != "function") return false;
        if (typeof _root.加载共享场景 != "function") return false;
        if (_root.兵种库 == undefined) return false;
        return true;
    }

    private static function normalizeRoster(input:Array, side:String, errors:Array):Array {
        var out:Array = [];
        if (input == undefined || input.length == undefined || input.length == 0) {
            errors.push({code: "invalid_case", side: side, message: side + "Roster is empty"});
            return out;
        }

        for (var i:Number = 0; i < input.length; i++) {
            var raw:Object = input[i];
            var level:Number = Number(raw.等级 != undefined ? raw.等级 : raw.level);
            if (isNaN(level) || level < 1) {
                errors.push({code: "invalid_case", side: side, message: "invalid level"});
                continue;
            }

            var normalized:Object = {等级: Math.floor(level)};
            if (raw.petId != undefined) {
                var petId:Number = Number(raw.petId);
                var identifier:String = String(raw.identifier || "");
                var petDef:Object = resolvePetDefinition(petId);
                if (isNaN(petId) || petId < 0 || Math.floor(petId) != petId
                        || petDef == undefined || identifier == ""
                        || String(petDef.Identifier) != identifier) {
                    errors.push({
                        code: "invalid_pet_identity",
                        side: side,
                        petId: petId,
                        identifier: identifier,
                        message: "petId and identifier do not match the AS2 pet catalog"
                    });
                    continue;
                }
                var rosterType:String = String(raw.rosterType || petDef.RosterType || "pet");
                if (rosterType != "partner" && rosterType != "pet" && rosterType != "mechanical") {
                    errors.push({code: "invalid_pet_identity", side: side, petId: petId, message: "invalid rosterType"});
                    continue;
                }
                var catalogRosterType:String = String(petDef.RosterType || "pet");
                if (rosterType != catalogRosterType) {
                    errors.push({code: "invalid_pet_identity", side: side, petId: petId,
                        message: "rosterType does not match the AS2 pet catalog"});
                    continue;
                }
                normalized.petId = petId;
                normalized.identifier = identifier;
                normalized.rosterType = rosterType;
                normalized.height = Number(petDef.Height);
                var strategicPromotions:Array = normalizeStrategicPromotions(
                    raw.strategicPromotions,
                    petDef,
                    side,
                    petId,
                    level,
                    errors);
                if (strategicPromotions == undefined) continue;
                normalized.strategicPromotions = strategicPromotions;
            } else {
                var type:String = String(raw.兵种 != undefined ? raw.兵种 : raw.type);
                if (type == "" || type == "undefined" || _root.兵种库[type] == undefined) {
                    errors.push({code: "spawn_failed", side: side, unit: type, message: "unknown unit type"});
                    continue;
                }
                normalized.兵种 = type;
            }
            var sourceId:String = String(raw.sourceId != undefined ? raw.sourceId : (raw.unitId || ""));
            if (sourceId != "" && sourceId != "undefined") normalized.sourceId = sourceId;
            var hpPermille:Number = Number(raw.hpPermille);
            if (isNaN(hpPermille)) hpPermille = 1000;
            if (hpPermille < 1 || hpPermille > 1000 || Math.floor(hpPermille) != hpPermille) {
                errors.push({code: "invalid_case", side: side, unit: sourceId, message: "invalid hpPermille"});
                continue;
            }
            normalized.hpPermille = hpPermille;
            var rawParams:Object = raw.Parameters != undefined ? raw.Parameters
                : (raw.parameters != undefined ? raw.parameters : raw.参数);
            if (rawParams != undefined) normalized.Parameters = ObjectUtil.clone(rawParams);
            out.push(normalized);
        }

        if (out.length == 0) {
            errors.push({code: "invalid_case", side: side, message: side + "Roster has no valid unit"});
        }
        return out;
    }

    private static function resolvePetDefinition(petId:Number):Object {
        if (_root.宠物库 == undefined || isNaN(petId) || petId < 0) return undefined;
        var direct:Object = _root.宠物库[petId];
        if (direct != undefined && (direct.id == undefined || Number(direct.id) == petId)) return direct;
        for (var i:Number = 0; i < _root.宠物库.length; i++) {
            var candidate:Object = _root.宠物库[i];
            if (candidate != undefined && Number(candidate.id) == petId) return candidate;
        }
        return undefined;
    }

    // 战旗卡牌的升阶只投影 pets.xml 中属于三段体质链的前缀。这里不接收任意宠物
    // 属性，也不读取玩家战宠存档；常驻淬毒等带经济副作用的方案不会进入演习副本。
    private static function normalizeStrategicPromotions(raw:Object, petDef:Object,
            side:String, petId:Number, level:Number, errors:Array):Array {
        if (raw == undefined) return [];
        if (!(raw instanceof Array) || raw.length > 3) {
            errors.push({code:"invalid_pet_progression", side:side, petId:petId,
                message:"strategicPromotions must be an array with at most 3 entries"});
            return undefined;
        }
        var sourceNames:Array = extractPromotionNames(petDef.Promotion);
        var expected:Array = [];
        for (var i:Number = 0; i < sourceNames.length; i++) {
            var sourceName:String = String(sourceNames[i]);
            if (isStrategicPromotion(sourceName)) expected.push(sourceName);
        }
        if (raw.length > expected.length) {
            errors.push({code:"invalid_pet_progression", side:side, petId:petId,
                message:"strategic progression exceeds the pets.xml chain"});
            return undefined;
        }
        var normalized:Array = [];
        for (var j:Number = 0; j < raw.length; j++) {
            var name:String = String(raw[j]);
            if (!isStrategicPromotion(name) || name != String(expected[j])) {
                errors.push({code:"invalid_pet_progression", side:side, petId:petId,
                    message:"strategic progression is not a pets.xml prefix"});
                return undefined;
            }
            if (level < strategicPromotionLevel(name)) {
                errors.push({code:"invalid_pet_progression", side:side, petId:petId,
                    message:"strategic progression exceeds the projected pet level"});
                return undefined;
            }
            normalized.push(name);
        }
        return normalized;
    }

    private static function extractPromotionNames(promo:Object):Array {
        if (promo == undefined) return [];
        if (promo instanceof Array) return promo.slice();
        var items:Object = promo.Item;
        if (items == undefined) return [];
        var out:Array = [];
        if (items instanceof Array) {
            for (var i:Number = 0; i < items.length; i++) out.push(String(items[i]));
        } else {
            out.push(String(items));
        }
        return out;
    }

    private static function isStrategicPromotion(name:String):Boolean {
        return name == "基础训练" || name == "强化药剂" || name == "超级血清";
    }

    private static function strategicPromotionLevel(name:String):Number {
        if (name == "基础训练") return 10;
        if (name == "强化药剂") return 25;
        if (name == "超级血清") return 50;
        return Number.POSITIVE_INFINITY;
    }

    private static function buildProjectedPetAttributes(unit:Object):Object {
        var attrs:Object = {
            宠物库数组号: unit.petId,
            战术演习隔离副本: true,
            战旗战略投影: true,
            战旗投影契约: "catalog_identifier+strategic_progression_v1"
        };
        var promotions:Array = unit.strategicPromotions instanceof Array
            ? unit.strategicPromotions : [];
        if (promotions.length == 0) return attrs;

        var training:Object = {次数:0, 启用:true};
        for (var i:Number = 0; i < promotions.length; i++) {
            var name:String = String(promotions[i]);
            if (name == "基础训练") {
                training.基础训练 = true;
                if (training.次数 < 1) training.次数 = 1;
            } else if (name == "强化药剂") {
                training.强化药剂 = true;
                if (training.次数 < 2) training.次数 = 2;
            } else if (name == "超级血清") {
                training.超级血清 = true;
                if (training.次数 < 3) training.次数 = 3;
            }
        }
        attrs.基础训练 = training;
        return attrs;
    }

    private static function spawnSide(roster:Array, side:String, isEnemy:Boolean, x:Number, y:Number, runKey:String, formation:String, spacing:Number, errors:Array):Array {
        var out:Array = [];
        for (var i:Number = 0; i < roster.length; i++) {
            var unit:Object = roster[i];
            var isPetProjection:Boolean = unit.petId != undefined;
            var attr:Object = isPetProjection ? undefined : _root.兵种库[unit.兵种];
            if (!isPetProjection && attr == undefined) {
                errors.push({code: "spawn_failed", side: side, unit: unit.兵种, message: "unit attr missing"});
                continue;
            }

            var init:Object = isPetProjection ? {} : cloneObject(attr);
            if (!isPetProjection) init.兵种名 = null;
            init.等级 = unit.等级;
            if (unit.Parameters != undefined) ObjectUtil.cloneParameters(init, unit.Parameters);
            if (isPetProjection) {
                init.宠物属性 = buildProjectedPetAttributes(unit);
                if (!isNaN(Number(unit.height)) && Number(unit.height) > 0) init.身高 = Number(unit.height);
            }
            init.是否为敌人 = isEnemy;
            init.产生源 = "斗兽标定源";
            init.掉落物 = [];
            init.不掉钱 = true;
            init.计算经验值 = function():Void{
                this.已加经验值 = true;
            };
            init._arenaCalibrationUnit = true;
            init._arenaRound = _root.gameworld._arenaRound;
            init._arenaCalibrationSide = side;
            var position:Object = resolveFormationPosition(formation, side, i, roster.length, x, y, spacing);
            init._x = position.x;
            init._y = position.y;
            // 只有标定清单显式请求的普通人形对照才按原名生成人格、技能。
            // MovieClip 的唯一实例名、来源、阵营和存档语义不变。
            delete init._aiMoveTick;
            delete init._aiLightTick;
            delete init._aiLightScan;
            delete init._aiTrial;
            delete init._aiAudit;
            if (isPetProjection || attr.兵种名 != "主角-男" || !HumanoidTrial.prepare(init, unit.兵种)) {
                init.名字 = "斗兽标定" + side + i;
            }

            if (isEnemy) {
                _root.gameworld.斗兽标定源.僵尸型敌人场上实际人数++;
                _root.gameworld.斗兽标定源.僵尸型敌人总个数++;
            }

            var name:String = "斗兽标定_" + side + "_" + runKey + "_" + i;
            var spawnIdentifier:String = isPetProjection ? unit.identifier : attr.兵种名;
            var mc:MovieClip = _root.加载游戏世界人物(spawnIdentifier, name, _root.gameworld.getNextHighestDepth(), init);
            if (mc == undefined) {
                errors.push({code: "spawn_failed", side: side, unit: spawnIdentifier, message: "attachMovie failed"});
                if (isEnemy) {
                    _root.gameworld.斗兽标定源.僵尸型敌人场上实际人数--;
                    _root.gameworld.斗兽标定源.僵尸型敌人总个数--;
                }
            } else {
                mc.不掉钱 = true;
                mc.掉落物 = [];
                mc.计算经验值 = function():Void{
                    this.已加经验值 = true;
                };
                mc._arenaCalibrationUnit = true;
                // 只有显式的标定单位挂接观测器。一般人形 AI 不依赖控制标定场的类。
                if (mc._aiAudit != null) mc._aiTrial = HumanoidTrial;
                mc._arenaCalibrationSide = side;
                mc._arenaCalibrationRun = runKey;
                mc._arenaRound = _root.gameworld._arenaRound;
                mc.攻击目标 = "无";
                installCalibrationDeathHooks(mc);

                var estimatedMaxHp:Number = isPetProjection ? 0 : estimateStartMaxHp(init, unit.等级, isEnemy);
                var startMaxHp:Number = readUnitMaxHp(mc);
                out.push({
                    mc: mc,
                    skillState: captureSkillState(mc),
                    pressure: mc._aiAudit,
                    startMaxHp: startMaxHp,
                    estimatedStartMaxHp: estimatedMaxHp,
                    startSnapshotReady: (startMaxHp > 0),
                    unitType: isPetProjection ? ("pet:" + unit.petId) : unit.兵种,
                    resolvedType: spawnIdentifier,
                    sourceId: String(unit.sourceId || ""),
                    petId: isPetProjection ? Number(unit.petId) : -1,
                    identifier: isPetProjection ? String(unit.identifier) : String(spawnIdentifier),
                    rosterType: isPetProjection ? String(unit.rosterType) : "unit",
                    strategicPromotions: isPetProjection && unit.strategicPromotions instanceof Array
                        ? unit.strategicPromotions.slice() : [],
                    hpPermille: Number(unit.hpPermille || 1000),
                    initialHpApplied: false,
                    level: unit.等级,
                    side: side,
                    isEnemy: isEnemy,
                    spawnIndex: i,
                    spawnName: name,
                    spawnX: position.x,
                    spawnY: position.y,
                    deathObserved: false,
                    deathFrame: -1,
                    countReleased: false,
                    deadFinalized: false
                });
            }
        }
        return out;
    }

    private static function normalizeFormation(value):String {
        var formation:String = String(value || CALIBRATION_DEFAULT_FORMATION);
        if (formation == "column" || formation == "line" || formation == "wedge" || formation == "shield" || formation == "grid") {
            return formation;
        }
        return CALIBRATION_DEFAULT_FORMATION;
    }

    private static function resolveFormationSpacing(params:Object):Number {
        var spacing:Number = Number(params != undefined ? params.formationSpacing : undefined);
        if (isNaN(spacing) || spacing <= 0) spacing = CALIBRATION_DEFAULT_FORMATION_SPACING;
        return Math.round(clampNumber(spacing, CALIBRATION_MIN_FORMATION_SPACING, CALIBRATION_MAX_FORMATION_SPACING));
    }

    private static function resolveFormationPosition(formation:String, side:String, index:Number, total:Number, anchorX:Number, anchorY:Number, spacing:Number):Object {
        formation = normalizeFormation(formation);
        if (total < 1) total = 1;
        if (spacing <= 0 || isNaN(spacing)) spacing = CALIBRATION_DEFAULT_FORMATION_SPACING;

        var direction:Number = side == "blue" ? -1 : 1;
        var maxVertical:Number = Math.max(1, Math.floor((CALIBRATION_YMAX - CALIBRATION_YMIN) / spacing) + 1);
        if (maxVertical > total) maxVertical = total;
        var x:Number = anchorX;
        var y:Number = anchorY;

        if (formation == "column") {
            x = anchorX;
            y = resolveFormationY(anchorY, index, total, spacing);
        } else if (formation == "wedge") {
            // 两人时原递增行会与横列同坐标；保留前锋锥尖，将第二人斜置于后翼。
            if (total == 2) {
                x = anchorX + direction * index * resolveFormationDepthStep(
                    side, anchorX, spacing, 2);
                y = index == 0 ? anchorY : anchorY - spacing;
                return {
                    x: clampNumber(Math.round(x), CALIBRATION_XMIN, CALIBRATION_XMAX),
                    y: clampNumber(Math.round(y), CALIBRATION_YMIN, CALIBRATION_YMAX)
                };
            }
            var wedge:Object = resolveWedgeSlot(index, total, maxVertical);
            var wedgeStep:Number = resolveFormationDepthStep(side, anchorX, spacing, wedge.depthSlots);
            x = anchorX + direction * wedge.row * wedgeStep;
            y = resolveFormationY(anchorY, wedge.lane, wedge.laneCount, spacing);
        } else if (formation == "shield") {
            // 2–4 人小队用「前盾 + 后卫」模板，避免全员塞进前排后退化为纵队。
            if (total >= 2 && total <= 4) {
                var smallFrontCount:Number = total - 1;
                if (index < smallFrontCount) {
                    x = anchorX;
                    var smallFrontSpacing:Number = total == 3 ? spacing * 2 : spacing;
                    y = resolveFormationY(
                        anchorY, index, smallFrontCount, smallFrontSpacing);
                } else {
                    x = anchorX + direction * resolveFormationDepthStep(
                        side, anchorX, spacing, 2);
                    y = total == 2 ? anchorY + spacing * 0.5 : anchorY;
                }
            } else {
                var frontCount:Number = Math.min(5, total);
                if (index < frontCount) {
                    x = anchorX;
                    y = resolveFormationY(anchorY, index, frontCount, spacing);
                } else {
                    var shieldAnchorX:Number = anchorX + direction * resolveFormationDepthStep(side, anchorX, spacing, Math.ceil((total - frontCount) / maxVertical) + 1);
                    var shieldPos:Object = resolveGridPosition(side, index - frontCount, total - frontCount, shieldAnchorX, anchorY, spacing, maxVertical);
                    x = shieldPos.x;
                    y = shieldPos.y;
                }
            }
        } else if (formation == "grid") {
            var gridPos:Object = resolveGridPosition(side, index, total, anchorX, anchorY, spacing, maxVertical);
            x = gridPos.x;
            y = gridPos.y;
        } else {
            var lineStep:Number = resolveFormationDepthStep(side, anchorX, spacing, total);
            x = anchorX + direction * index * lineStep;
            y = anchorY;
        }

        return {
            x: clampNumber(Math.round(x), CALIBRATION_XMIN, CALIBRATION_XMAX),
            y: clampNumber(Math.round(y), CALIBRATION_YMIN, CALIBRATION_YMAX)
        };
    }

    private static function resolveGridPosition(side:String, index:Number, total:Number, anchorX:Number, anchorY:Number, spacing:Number, maxVertical:Number):Object {
        var verticalCount:Number = Math.ceil(Math.sqrt(total));
        if (verticalCount < 1) verticalCount = 1;
        if (verticalCount > maxVertical) verticalCount = maxVertical;

        var depth:Number = Math.floor(index / verticalCount);
        var lane:Number = index % verticalCount;
        var laneCount:Number = Math.min(verticalCount, total - depth * verticalCount);
        var depthSlots:Number = Math.ceil(total / verticalCount);
        var direction:Number = side == "blue" ? -1 : 1;
        var depthStep:Number = resolveFormationDepthStep(side, anchorX, spacing, depthSlots);
        return {
            x: anchorX + direction * depth * depthStep,
            y: resolveFormationY(anchorY, lane, laneCount, spacing)
        };
    }

    private static function resolveWedgeSlot(index:Number, total:Number, maxVertical:Number):Object {
        var consumed:Number = 0;
        var row:Number = 0;
        var rowSize:Number = 1;
        while (consumed + rowSize <= index && consumed + rowSize < total) {
            consumed += rowSize;
            row++;
            rowSize = Math.min(row + 1, maxVertical);
        }
        var laneCount:Number = Math.min(rowSize, total - consumed);
        return {
            row: row,
            lane: index - consumed,
            laneCount: laneCount,
            depthSlots: row + 1
        };
    }

    private static function resolveFormationY(anchorY:Number, lane:Number, laneCount:Number, spacing:Number):Number {
        if (laneCount <= 1) return clampNumber(anchorY, CALIBRATION_YMIN, CALIBRATION_YMAX);
        var step:Number = spacing;
        var maxStep:Number = (CALIBRATION_YMAX - CALIBRATION_YMIN) / (laneCount - 1);
        if (step > maxStep) step = maxStep;
        return clampNumber(anchorY + (lane - (laneCount - 1) * 0.5) * step, CALIBRATION_YMIN, CALIBRATION_YMAX);
    }

    private static function resolveFormationDepthStep(side:String, anchorX:Number, spacing:Number, depthSlots:Number):Number {
        if (depthSlots <= 1) return 0;
        var available:Number = side == "blue" ? (anchorX - CALIBRATION_XMIN) : (CALIBRATION_XMAX - anchorX);
        if (available < 0) available = 0;
        var maxStep:Number = available / (depthSlots - 1);
        if (maxStep <= 0) return 0;
        return Math.min(spacing, maxStep);
    }

    private static function captureStartSnapshots(units:Array, errors:Array, finalAttempt:Boolean):Boolean {
        var ready:Boolean = true;
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (record == undefined) continue;
            if (record.skillState == undefined) record.skillState = captureSkillState(record.mc);
            if (record.startSnapshotReady == true && record.initialHpApplied == true) continue;

            var unitMax:Number = Number(record.startMaxHp);
            if (isNaN(unitMax) || unitMax <= 0) unitMax = readUnitMaxHp(record.mc);
            if (unitMax > 0) {
                record.startMaxHp = unitMax;
                record.startSnapshotReady = true;
                applyInitialHp(record, unitMax);
                continue;
            }

            if (finalAttempt == true) {
                unitMax = Number(record.estimatedStartMaxHp);
                if (!isNaN(unitMax) && unitMax > 0) {
                    record.startMaxHp = unitMax;
                    record.startSnapshotReady = true;
                    applyInitialHp(record, unitMax);
                    if (record.startSnapshotWarned != true) {
                        errors.push({
                            code: "hp_snapshot_estimated",
                            side: record.side,
                            unit: record.unitType,
                            message: "used estimated max hp because runtime hp was not ready"
                        });
                        record.startSnapshotWarned = true;
                    }
                } else {
                    record.startMaxHp = 0;
                    record.startSnapshotReady = true;
                    record.initialHpApplied = true;
                    if (record.startSnapshotWarned != true) {
                        errors.push({
                            code: "hp_snapshot_missing",
                            side: record.side,
                            unit: record.unitType,
                            message: "max hp snapshot is unavailable"
                        });
                        record.startSnapshotWarned = true;
                    }
                }
            } else {
                ready = false;
            }
        }
        return ready;
    }

    private static function applyInitialHp(record:Object, unitMax:Number):Void {
        if (record == undefined || record.initialHpApplied == true) return;
        var mc:MovieClip = record.mc;
        if (mc == undefined || mc._parent == undefined || isNaN(unitMax) || unitMax <= 0) return;
        var hpPermille:Number = Number(record.hpPermille);
        if (isNaN(hpPermille) || hpPermille < 1 || hpPermille > 1000) hpPermille = 1000;
        var initialHp:Number = Math.max(1, Math.round(unitMax * hpPermille / 1000));
        if (initialHp > unitMax) initialHp = unitMax;
        mc.hp = initialHp;
        record.startHp = initialHp;
        record.initialHpApplied = true;
    }

    private static function primeTargets(blueUnits:Array, redUnits:Array):Void {
        var i:Number;
        for (i = 0; i < blueUnits.length; i++) {
            var blueMc:MovieClip = blueUnits[i].mc;
            if (blueMc != undefined && redUnits.length > 0) {
                var redTarget:MovieClip = redUnits[i % redUnits.length].mc;
                if (redTarget != undefined) blueMc.攻击目标 = redTarget._name;
            }
        }
        for (i = 0; i < redUnits.length; i++) {
            var redMc:MovieClip = redUnits[i].mc;
            if (redMc != undefined && blueUnits.length > 0) {
                var blueTarget:MovieClip = blueUnits[i % blueUnits.length].mc;
                if (blueTarget != undefined) redMc.攻击目标 = blueTarget._name;
            }
        }
    }

    private static function updateSpectatorCamera(force:Boolean):Void {
        if (_active == undefined) return;

        if (force != true && (_active.frames % SPECTATOR_CAMERA_INTERVAL) != 0) return;

        var gw:MovieClip = _root.gameworld;
        if (gw == undefined) return;
        var camera:MovieClip = gw.斗兽标定镜头;
        if (camera == undefined || camera._x == undefined) return;

        var hotspot:Object = resolveSpectatorHotspot(_active.blueUnits, _active.redUnits);
        if (hotspot == undefined) {
            hotspot = {x: CALIBRATION_CENTER_X, y: CALIBRATION_CENTER_Y};
        }

        var targetX:Number = clampNumber(Number(hotspot.x), CALIBRATION_XMIN, CALIBRATION_XMAX);
        var targetY:Number = clampNumber(Number(hotspot.y), CALIBRATION_YMIN, CALIBRATION_YMAX);
        if (force == true) {
            camera._x = targetX;
            camera._y = targetY;
        } else {
            camera._x = clampNumber(camera._x + (targetX - camera._x) / SPECTATOR_CAMERA_EASE, CALIBRATION_XMIN, CALIBRATION_XMAX);
            camera._y = clampNumber(camera._y + (targetY - camera._y) / SPECTATOR_CAMERA_EASE, CALIBRATION_YMIN, CALIBRATION_YMAX);
        }
        _active.lastHotspotX = targetX;
        _active.lastHotspotY = targetY;
    }

    private static function resolveSpectatorHotspot(blueUnits:Array, redUnits:Array):Object {
        var pair:Object = findEngagementPairHotspot(blueUnits, redUnits);
        if (pair != undefined) return pair;
        return calculateActiveCentroid(blueUnits, redUnits);
    }

    private static function findEngagementPairHotspot(blueUnits:Array, redUnits:Array):Object {
        var best:Object = undefined;
        var bestScore:Number = 999999999;
        var rangeSq:Number = SPECTATOR_CAMERA_PAIR_RANGE * SPECTATOR_CAMERA_PAIR_RANGE;

        for (var i:Number = 0; i < blueUnits.length; i++) {
            var blue:Object = blueUnits[i];
            if (isSpectatorRecordActive(blue) != true) continue;
            var blueMc:MovieClip = blue.mc;

            for (var j:Number = 0; j < redUnits.length; j++) {
                var red:Object = redUnits[j];
                if (isSpectatorRecordActive(red) != true) continue;
                var redMc:MovieClip = red.mc;
                var dx:Number = blueMc._x - redMc._x;
                var dy:Number = blueMc._y - redMc._y;
                var distSq:Number = dx * dx + dy * dy;
                var targeted:Boolean = isTargetingUnit(blueMc, redMc) || isTargetingUnit(redMc, blueMc);
                if (targeted != true && distSq > rangeSq) continue;

                var score:Number = targeted == true ? (distSq - rangeSq) : distSq;
                if (score < bestScore) {
                    bestScore = score;
                    best = {x: (blueMc._x + redMc._x) * 0.5, y: (blueMc._y + redMc._y) * 0.5};
                }
            }
        }
        return best;
    }

    private static function calculateActiveCentroid(blueUnits:Array, redUnits:Array):Object {
        var acc:Object = {x: 0, y: 0, count: 0};
        accumulateCameraCentroid(blueUnits, acc);
        accumulateCameraCentroid(redUnits, acc);
        if (acc.count <= 0) return undefined;
        return {x: acc.x / acc.count, y: acc.y / acc.count};
    }

    private static function accumulateCameraCentroid(units:Array, acc:Object):Void {
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (isSpectatorRecordActive(record) != true) continue;
            var mc:MovieClip = record.mc;
            acc.x += mc._x;
            acc.y += mc._y;
            acc.count++;
        }
    }

    private static function isSpectatorRecordActive(record:Object):Boolean {
        if (record == undefined) return false;
        var mc:MovieClip = record.mc;
        if (mc == undefined || mc._parent == undefined) return false;

        var hp:Number = Number(mc.hp);
        if (!isNaN(hp) && hp > 0) return true;
        return record.deathObserved == true && record.deadFinalized != true;
    }

    private static function isTargetingUnit(source:MovieClip, target:MovieClip):Boolean {
        if (source == undefined || target == undefined) return false;
        var targetName:String = String(source.攻击目标 || "");
        return targetName != "" && targetName != "无" && targetName == target._name;
    }

    private static function clampNumber(value:Number, min:Number, max:Number):Number {
        if (isNaN(value)) return min;
        if (value < min) return min;
        if (value > max) return max;
        return value;
    }

    private static function installClock():Void {
        removeClock();
        var clip:MovieClip = _root.gameworld.createEmptyMovieClip("斗兽标定时钟", _root.gameworld.getNextHighestDepth());
        clip.onEnterFrame = function():Void {
            org.flashNight.arki.merc.ArenaCalibrationService.tick();
        };
        _active.clock = clip;
    }

    private static function installPhaseSpawnHook():Void {
        if (_loaderHookInstalled == true) return;
        if (typeof _root.加载游戏世界人物 != "function") return;
        _originalLoadGameWorldUnit = _root.加载游戏世界人物;
        _root.加载游戏世界人物 = function(id:String, name:String, depth:Number, initObject:Object):MovieClip {
            return org.flashNight.arki.merc.ArenaCalibrationService.loadGameWorldUnitThroughHook(id, name, depth, initObject);
        };
        _loaderHookInstalled = true;
    }

    private static function restorePhaseSpawnHook():Void {
        if (_loaderHookInstalled == true && _originalLoadGameWorldUnit != undefined) {
            _root.加载游戏世界人物 = _originalLoadGameWorldUnit;
        }
        _originalLoadGameWorldUnit = undefined;
        _loaderHookInstalled = false;
    }

    public static function loadGameWorldUnitThroughHook(id:String, name:String, depth:Number, initObject:Object):MovieClip {
        var original:Function = _originalLoadGameWorldUnit;
        if (typeof original != "function") return undefined;

        var parentRecord:Object = findPhaseSpawnParentRecord(String(name || ""), initObject);
        if (parentRecord != undefined) {
            if (initObject == undefined) initObject = {};
            initObject.是否为敌人 = (parentRecord.isEnemy == true);
            initObject._arenaCalibrationUnit = true;
            initObject._arenaCalibrationSide = parentRecord.side;
            initObject._arenaRound = _root.gameworld._arenaRound;
            if (initObject._arenaRound.open === true) initObject._arenaRound.attaching++;
        }
        var mc:MovieClip = original(id, name, depth, initObject);
        handleSpawnedUnit(id, name, initObject, mc, parentRecord);
        if (parentRecord != undefined && initObject._arenaRound.open === true) {
            initObject._arenaRound.attaching--;
            if (initObject._arenaRound.attaching == 0) registerArenaUnits();
        }
        return mc;
    }

    public static function handleSpawnedUnit(id:String, name:String, initObject:Object, mc:MovieClip, parentRecord:Object):Void {
        if (_active == undefined || mc == undefined || mc._parent == undefined) return;
        if (mc._arenaCalibrationUnit === true
                && mc._arenaCalibrationRun === _active.runId) return;

        if (parentRecord == undefined) {
            parentRecord = findPhaseSpawnParentRecord(String(name || mc._name), initObject);
        }
        if (parentRecord == undefined) {
            mc._arenaCalibrationUnknown = true;
            if (_active.errors != undefined) {
                _active.errors.push({
                    code: "contamination_spawn",
                    unit: String(id),
                    name: String(mc._name || name),
                    message: "unknown unit spawned during arena calibration"
                });
            }
            return;
        }

        registerPhaseSpawnedUnit(parentRecord, String(id), String(name || mc._name), initObject, mc);
    }

    private static function findPhaseSpawnParentRecord(name:String, initObject:Object):Object {
        // Search both rosters before accepting a distance fallback. A nearby dead
        // blue actor must not capture a red successor with an explicit parent name.
        var units:Array = _active.blueUnits.concat(_active.redUnits);
        return findPhaseSpawnParentRecordInUnits(units, name, initObject);
    }

    private static function findPhaseSpawnParentRecordInUnits(units:Array, name:String, initObject:Object):Object {
        var best:Object = undefined;
        var bestDist:Number = 999999999;
        var spawnX:Number = Number(initObject != undefined ? initObject._x : undefined);
        var spawnY:Number = Number(initObject != undefined ? initObject._y : undefined);
        var sourceName:String = String(initObject != undefined ? initObject.产生源 : "");

        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (record == undefined) continue;
            var mc:MovieClip = record.mc;
            if (mc == undefined || mc._parent == undefined) continue;
            var parentName:String = String(mc._name || "");
            var parentSpawnName:String = String(record.spawnName || parentName);
            if (sourceName != "" && (sourceName == parentName || sourceName == parentSpawnName)) return record;
            if (parentName != "" && name.indexOf(parentName) == 0) return record;

            if (record.deathObserved == true && !isNaN(spawnX) && !isNaN(spawnY)) {
                var dx:Number = Number(mc._x) - spawnX;
                var dy:Number = Number(mc._y) - spawnY;
                var dist:Number = dx * dx + dy * dy;
                if (dist < bestDist && dist < 40000) {
                    best = record;
                    bestDist = dist;
                }
            }
        }
        return best;
    }

    private static function registerPhaseSpawnedUnit(parentRecord:Object, unitType:String, name:String, initObject:Object, mc:MovieClip):Void {
        if (parentRecord == undefined || mc == undefined) return;
        markCalibrationUnit(mc, parentRecord.side, _active.runId);
        installCalibrationDeathHooks(mc);

        var level:Number = Number(initObject != undefined ? initObject.等级 : undefined);
        if (isNaN(level) || level < 1) level = Number(parentRecord.level);
        if (isNaN(level) || level < 1) level = 1;

        var attr:Object = _root.兵种库[unitType];
        var estimatedMaxHp:Number = estimateStartMaxHp(attr, level, parentRecord.isEnemy == true);
        var startMaxHp:Number = readUnitMaxHp(mc);
        if (isNaN(startMaxHp) || startMaxHp <= 0) startMaxHp = estimatedMaxHp;

        var record:Object = {
            mc: mc,
            skillState: captureSkillState(mc),
            spawnName: String(name || mc._name || ""),
            startMaxHp: startMaxHp,
            estimatedStartMaxHp: estimatedMaxHp,
            startSnapshotReady: true,
            unitType: unitType,
            level: level,
            side: parentRecord.side,
            isEnemy: parentRecord.isEnemy,
            parentUnitType: parentRecord.unitType,
            phaseSpawned: true,
            deathObserved: false,
            deathFrame: -1,
            countReleased: true,
            deadFinalized: false
        };

        if (parentRecord.side == "blue") {
            _active.blueUnits.push(record);
        } else {
            _active.redUnits.push(record);
        }
        _active.phaseSpawnCount = Number(_active.phaseSpawnCount || 0) + 1;
        if (_active.spawnedUnits == undefined) _active.spawnedUnits = [];
        _active.spawnedUnits.push({
            side: parentRecord.side,
            unit: unitType,
            from: parentRecord.unitType,
            name: String(mc._name || name),
            frame: Number(_active.frames || 0)
        });
        primeTargets(_active.blueUnits, _active.redUnits);
    }

    private static function markCalibrationUnit(mc:MovieClip, side:String, runKey:String):Void {
        if (mc == undefined) return;
        mc.不掉钱 = true;
        mc.掉落物 = [];
        mc.计算经验值 = function():Void{
            this.已加经验值 = true;
        };
        mc._arenaCalibrationUnit = true;
        mc._arenaCalibrationSide = side;
        mc._arenaCalibrationRun = runKey;
        mc._arenaRound = _root.gameworld._arenaRound;
        mc.是否为敌人 = (side == "red");
        mc.产生源 = "斗兽标定源";
        if (mc.攻击目标 == undefined) mc.攻击目标 = "无";
    }

    private static function guardCalibrationFactionIntegrity(errors:Array):Boolean {
        if (_active == undefined) return true;
        if (guardCalibrationSideFaction(_active.blueUnits, "blue", false, errors) != true) return false;
        return guardCalibrationSideFaction(_active.redUnits, "red", true, errors);
    }

    private static function guardCalibrationSideFaction(units:Array, side:String, expectedIsEnemy:Boolean, errors:Array):Boolean {
        if (units == undefined) return true;
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (record == undefined) continue;
            var mc:MovieClip = record.mc;
            if (mc == undefined || mc._parent == undefined) continue;
            if (mc.是否为敌人 !== expectedIsEnemy) {
                if (errors != undefined) {
                    errors.push({
                        code: "faction_contamination",
                        side: side,
                        unit: String(record.unitType || ""),
                        name: String(mc._name || ""),
                        message: "arena calibration unit faction drifted from its registered side"
                    });
                }
                return false;
            }
        }
        return true;
    }

    private static function markCalibrationAuxiliaryActor(mc:MovieClip, side:String, runKey:String):Void {
        if (mc == undefined) return;
        mc.不掉钱 = true;
        mc.掉落物 = [];
        mc._arenaCalibrationUnit = true;
        mc._arenaCalibrationSide = side;
        mc._arenaCalibrationRun = runKey;
        mc._arenaRound = _root.gameworld._arenaRound;
    }

    private static function observeDeadUnits(units:Array):Void {
        for (var i:Number = 0; i < units.length; i++) {
            observeDeadUnit(units[i]);
        }
    }

    private static function installCalibrationDeathHooks(mc:MovieClip):Void {
        if (mc == undefined) return;

        if (mc._arenaCalibrationOriginalDeathCheck == undefined) {
            mc._arenaCalibrationOriginalDeathCheck = mc.死亡检测;
            mc.死亡检测 = function(para):Void {
                if (para == undefined) para = {};
                para.noCount = true;
                this.不掉钱 = true;
                this.掉落物 = [];
                this._arenaCalibrationDeathCheckCalled = true;
                if (typeof this._arenaCalibrationOriginalDeathCheck == "function") {
                    this._arenaCalibrationOriginalDeathCheck(para);
                }
            };
        }

        if (typeof mc.计算经验值 == "function") {
            mc.计算经验值 = function():Void {
                this.已加经验值 = true;
            };
        }
    }

    private static function observeDeadUnit(record:Object):Void {
        if (record == undefined || record.deadFinalized == true) return;

        var mc:MovieClip = record.mc;
        if (mc == undefined || mc._parent == undefined) {
            record.deadFinalized = true;
            return;
        }

        var unitHp:Number = Number(mc.hp);
        if (isNaN(unitHp) || unitHp > 0 || record.deathObserved == true) return;

        record.deathObserved = true;
        if (_active != undefined) record.deathFrame = _active.frames;
        mc.不掉钱 = true;
        mc.掉落物 = [];
        releaseDeathCount(record);
    }

    private static function releaseDeathCount(record:Object):Void {
        if (record == undefined || record.countReleased == true) return;
        record.countReleased = true;

        if (record.isEnemy == true && _root.gameworld.斗兽标定源 != undefined) {
            if (_root.gameworld.斗兽标定源.僵尸型敌人场上实际人数 > 0) {
                _root.gameworld.斗兽标定源.僵尸型敌人场上实际人数--;
            }
            if (_root.gameworld.斗兽标定源.僵尸型敌人总个数 > 0) {
                _root.gameworld.斗兽标定源.僵尸型敌人总个数--;
            }
        }
    }

    private static function hasPendingDeathEffects(units:Array):Boolean {
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (record == undefined || record.deadFinalized == true || record.deathObserved != true) continue;

            var mc:MovieClip = record.mc;
            if (mc != undefined && mc._parent != undefined) {
                if (mc._arenaCalibrationDeathCheckCalled === true) {
                    record.deadFinalized = true;
                    continue;
                }
                return true;
            }
            record.deadFinalized = true;
        }
        return false;
    }

    private static function finish(status:String, winner:String, errors:Array):Void {
        if (_active == undefined) return;
        registerArenaUnits();
        if ((status == "finished" || status == "timeout") && !guardArenaContamination(errors, true, false)) {
            status = "contamination";
            winner = "none";
        }

        var context:Object = _active.context;
        var blue:Object = summarizeSide(_active.blueUnits);
        var red:Object = summarizeSide(_active.redUnits);
        var presentationAtEnd:Object = capturePresentationAudit();
        var resp:Object = {
            task: "arena_calibration_response",
            callId: _active.callId,
            success: (status == "finished" || status == "timeout"),
            status: status,
            winner: winner,
            frames: _active.frames,
            durationMs: getTimer() - _active.startedMs,
            spawnDistance: _active.spawnDistance,
            blueFormation: _active.blueFormation,
            redFormation: _active.redFormation,
            formationSpacing: _active.formationSpacing,
            phaseSpawnCount: Number(_active.phaseSpawnCount || 0),
            spawnedUnits: _active.spawnedUnits != undefined ? _active.spawnedUnits : [],
            blueX: _active.blueX,
            redX: _active.redX,
            blueSpawnPositions: captureSpawnPositions(_active.blueUnits),
            redSpawnPositions: captureSpawnPositions(_active.redUnits),
            formationAudit: buildFormationAudit(_active.blueUnits, _active.redUnits),
            authorityContext: _active.authorityContext != undefined ? _active.authorityContext : {},
            blue: blue,
            red: red,
            skillStateAudit: {blue:summarizeSkillState(_active.blueUnits), red:summarizeSkillState(_active.redUnits)},
            presentationAudit: {qualityAtStart:_active.presentationAtStart.qualityApplied,
                qualityApplied:presentationAtEnd.qualityApplied,
                atStart:_active.presentationAtStart, atEnd:presentationAtEnd},
            blueUnitResults: summarizeUnitResults(_active.blueUnits),
            redUnitResults: summarizeUnitResults(_active.redUnits),
            errors: errors
        };

        var blueUnits:Array = _active.blueUnits;
        var redUnits:Array = _active.redUnits;
        var auxUnits:Array = _active.auxUnits;
        removeClock();
        restorePhaseSpawnHook();
        _active = undefined;
        closeArenaRound();
        cleanupUnits(blueUnits);
        cleanupUnits(redUnits);
        cleanupUnits(auxUnits);
        if (!clearArenaEffects()) {
            resp.success = false;
            resp.status = "contamination";
            resp.winner = "none";
            resp.errors.push({code:"arena_cleanup_failed", message:"calibration effects not retired"});
        }
        resetCalibrationSource();
        clearCalibrationGlobals();
        sendResponse(resp, context);
    }

    private static function countAlive(units:Array):Number {
        var count:Number = 0;
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            var mc:MovieClip = undefined;
            if (record != undefined) mc = record.mc;
            if (mc != undefined && mc._parent != undefined && mc.hp > 0) count++;
        }
        return count;
    }

    private static function summarizeSide(units:Array):Object {
        var maxHp:Number = 0;
        var remainHp:Number = 0;
        var aliveCount:Number = 0;
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (record == undefined) continue;
            var unitMax:Number = Number(record.startMaxHp);
            var unitHp:Number = 0;
            var mc:MovieClip = record.mc;
            if (mc != undefined && mc._parent != undefined) {
                if (isNaN(unitMax) || unitMax <= 0) {
                    unitMax = readUnitMaxHp(mc);
                    if (unitMax > 0) record.startMaxHp = unitMax;
                }
                unitHp = Number(mc.hp);
                if (isNaN(unitHp) || unitHp < 0) unitHp = 0;
                if (unitHp > 0) aliveCount++;
            }
            if (isNaN(unitMax) || unitMax <= 0) unitMax = Number(record.estimatedStartMaxHp);
            if (isNaN(unitMax) || unitMax < 0) unitMax = 0;
            maxHp += unitMax;
            remainHp += unitHp;
        }
        return {
            maxHp: Math.round(maxHp),
            remainHp: Math.round(remainHp),
            aliveCount: aliveCount,
            startMaxHp: Math.round(maxHp),
            startCount: units.length
        };
    }

    private static function summarizeUnitResults(units:Array):Array {
        var out:Array = [];
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (record == undefined || record.phaseSpawned == true) continue;
            var sourceId:String = String(record.sourceId || "");
            if (sourceId == "") continue;

            var unitMax:Number = Number(record.startMaxHp);
            if (isNaN(unitMax) || unitMax <= 0) unitMax = Number(record.estimatedStartMaxHp);
            if (isNaN(unitMax) || unitMax < 0) unitMax = 0;
            var unitHp:Number = 0;
            var mc:MovieClip = record.mc;
            if (mc != undefined && mc._parent != undefined) {
                unitHp = Number(mc.hp);
                if (isNaN(unitHp) || unitHp < 0) unitHp = 0;
            }
            if (unitHp > unitMax && unitMax > 0) unitHp = unitMax;
            var hpPermille:Number = unitMax > 0
                ? Math.round(unitHp * 1000 / unitMax) : 0;
            if (unitHp > 0 && hpPermille < 1) hpPermille = 1;
            if (hpPermille < 0) hpPermille = 0;
            if (hpPermille > 1000) hpPermille = 1000;
            out.push({
                sourceId: sourceId,
                petId: Number(record.petId),
                identifier: String(record.identifier || ""),
                resolvedType: String(record.resolvedType || record.unitType || ""),
                level: Number(record.level),
                strategicPromotions: record.strategicPromotions instanceof Array
                    ? record.strategicPromotions.slice() : [],
                startMaxHp: Math.round(unitMax),
                remainHp: Math.round(unitHp),
                hpPermille: hpPermille,
                alive: unitHp > 0
            });
        }
        return out;
    }

    private static function captureSpawnPositions(units:Array):Array {
        var out:Array = [];
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (record == undefined) continue;
            out.push({
                side: String(record.side || ""),
                index: Number(record.spawnIndex),
                unit: String(record.unitType || ""),
                level: Number(record.level),
                name: String(record.spawnName || ""),
                x: Math.round(Number(record.spawnX)),
                y: Math.round(Number(record.spawnY))
            });
        }
        return out;
    }

    private static function buildFormationAudit(blueUnits:Array, redUnits:Array):Object {
        return {
            blue: auditSpawnPositions(blueUnits),
            red: auditSpawnPositions(redUnits)
        };
    }

    private static function auditSpawnPositions(units:Array):Object {
        var count:Number = 0;
        var minX:Number = 999999999;
        var maxX:Number = -999999999;
        var minY:Number = 999999999;
        var maxY:Number = -999999999;
        var xs:Array = [];
        var ys:Array = [];
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            if (record == undefined) continue;
            var x:Number = Math.round(Number(record.spawnX));
            var y:Number = Math.round(Number(record.spawnY));
            if (isNaN(x) || isNaN(y)) continue;
            count++;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            pushUniqueNumber(xs, x);
            pushUniqueNumber(ys, y);
        }
        if (count == 0) {
            minX = 0;
            maxX = 0;
            minY = 0;
            maxY = 0;
        }
        return {
            count: count,
            minX: minX,
            maxX: maxX,
            minY: minY,
            maxY: maxY,
            xRange: maxX - minX,
            yRange: maxY - minY,
            distinctX: xs.length,
            distinctY: ys.length
        };
    }

    private static function pushUniqueNumber(values:Array, value:Number):Void {
        for (var i:Number = 0; i < values.length; i++) {
            if (values[i] == value) return;
        }
        values.push(value);
    }

    private static function cleanupUnits(units:Array):Void {
        if (units == undefined) return;
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            var mc:MovieClip = undefined;
            if (record != undefined) mc = record.mc;
            if (mc != undefined && mc._parent != undefined) {
                mc.removeMovieClip();
            }
        }
    }

    private static function requestCalibrationStage(params:Object, errors:Array):Boolean {
        if (typeof _root.淡出动画.淡出跳转帧 != "function") {
            errors.push({code: "stage_failed", message: "fade transition entry is unavailable"});
            return false;
        }

        removeClock();
        resetCalibrationSource();
        _stageRequestSeq++;
        var requestIdentity:Object = {
            generation: _stageRequestSeq,
            params: params,
            runContext: ObjectUtil.clone(params._arenaContext),
            token: ""
        };
        _pendingRun = params;
        _pendingStageRequest = requestIdentity;
        _transitionStarted = false;

        if (!ArenaController.prepareArenaStage(
                0,
                0,
                "",
                function(data:Object, startToken:String):Void {
                    requestIdentity.token = String(startToken || "");
                    org.flashNight.arki.merc.ArenaCalibrationService.handleStageDataReady(
                        requestIdentity, startToken);
                },
                function(startToken:String):Void {
                    requestIdentity.token = String(startToken || "");
                    org.flashNight.arki.merc.ArenaCalibrationService.handleStageDataFailed(
                        requestIdentity, startToken);
                },
                true)) {
            _pendingRun = undefined;
            _pendingStageRequest = undefined;
            errors.push({code: "stage_failed", message: "DEATH MATCH arena StageInfo is unavailable"});
            return false;
        }

        return true;
    }

    private static function applyCalibrationTransitionGlobals():Void {
        _root.斗兽标定模式 = true;
        _root.斗兽标定禁存档 = true;
        _root._agentCalibrationNoSave = true;
        _root.当前通关的关卡 = "";
        _root.当前关卡名 = CALIBRATION_STAGE_NAME;
        _root.关卡类型 = "斗兽标定";
        _root.无限过图模式 = false;
        _root.场景进入位置名 = "出生地";
        _root.角斗场对手类型 = "calibration";
        _root.角斗场roster阵容 = [];
        _root.押金 = 0;
        _root.角斗场奖金 = 0;
        _root.敌人同伴数 = 0;
        _root.敌人总数 = 0;

        if (_root.场景转换函数 != undefined && _root.帧计时器 != undefined) {
            _root.场景转换函数.上次切换帧数 = _root.帧计时器.当前帧数;
        }
        if (_root.soundEffectManager != undefined && _root.soundEffectManager.stopBGMForTransition != undefined) {
            _root.soundEffectManager.stopBGMForTransition();
        }
    }

    private static function prepareCalibrationStage(errors:Array):Boolean {
        if (typeof _root.加载共享场景 != "function") {
            errors.push({code: "stage_failed", message: "shared scene loader is unavailable"});
            return false;
        }
        if (_root.gameworld层级定位器 == undefined) {
            errors.push({code: "stage_failed", message: "gameworld depth anchor is unavailable"});
            return false;
        }

        removeClock();
        resetCalibrationSource();
        _root.斗兽标定模式 = true;
        _root.斗兽标定禁存档 = true;
        _root._agentCalibrationNoSave = true;
        _root.当前为战斗地图 = true;
        _root.当前关卡名 = CALIBRATION_STAGE_NAME;
        _root.关卡类型 = "斗兽标定";
        _root.关卡路径 = CALIBRATION_STAGE_LINKAGE;
        _root.无限过图模式 = false;
        _root.角斗场对手类型 = "calibration";
        _root.角斗场roster阵容 = [];
        _root.敌人同伴数 = 0;
        _root.敌人总数 = 0;

        var gw:MovieClip = _root.gameworld;
        if (gw == undefined || gw._arenaCalibrationStage !== true) {
            errors.push({
                code: "stage_failed",
                message: "calibration run requires an already prepared calibration arena stage; direct gameworld replacement is disabled"
            });
            clearCalibrationGlobals();
            return false;
        }

        configureCalibrationWorld(gw);
        var purged:Number = purgePlayerActors(errors, true);
        guardArenaContamination(errors, true, true);
        if (hasPlayerActors(gw)) {
            errors.push({code: "stage_failed", message: "player or companion actor remains in calibration arena"});
            clearCalibrationGlobals();
            return false;
        }
        // This no-player stage intentionally has no ordinary arrival/SceneReady
        // receipt. Only admit the prepared visual world; do not publish that gameplay event.
        org.flashNight.arki.weather.WorldLightingBridge.sceneReady();
        org.flashNight.arki.weather.WorldLightingBridge.publish(org.flashNight.arki.weather.WeatherSystem.getInstance(), true);
        return true;
    }

    private static function configureCalibrationWorld(gw:MovieClip):Void {
        _root.Xmin = CALIBRATION_XMIN;
        _root.Xmax = CALIBRATION_XMAX;
        _root.Ymin = CALIBRATION_YMIN;
        _root.Ymax = CALIBRATION_YMAX;
        _root.启用后景 = false;

        gw._arenaCalibrationStage = true;
        gw.场景名 = CALIBRATION_STAGE_LINKAGE;
        gw.背景长 = CALIBRATION_BG_WIDTH;
        gw.背景高 = CALIBRATION_BG_HEIGHT;
        gw.Xmin = CALIBRATION_XMIN;
        gw.Xmax = CALIBRATION_XMAX;
        gw.Ymin = CALIBRATION_YMIN;
        gw.Ymax = CALIBRATION_YMAX;
        gw.允许通行 = false;
        gw.关卡结束 = false;
        gw.佣兵已进场 = false;

        if (gw.deadbody == undefined) gw.createEmptyMovieClip("deadbody", -3);
        if (gw.出生地 == undefined) gw.createEmptyMovieClip("出生地", gw.getNextHighestDepth());
        gw.出生地._x = CALIBRATION_CENTER_X;
        gw.出生地._y = CALIBRATION_CENTER_Y;

        if (!SceneManager.getInstance().calibrateDepth(CALIBRATION_YMIN, CALIBRATION_YMAX)) return;
        SceneManager.getInstance().addBodyLayers(CALIBRATION_BG_WIDTH, CALIBRATION_BG_HEIGHT);

        var camera:MovieClip = gw.斗兽标定镜头;
        if (camera == undefined) camera = gw.createEmptyMovieClip("斗兽标定镜头", gw.getNextHighestDepth());
        camera._x = CALIBRATION_CENTER_X;
        camera._y = CALIBRATION_CENTER_Y;
        resetCalibrationSkybox();
        HorizontalScroller.bindExplicitScene(gw,gw.__stageReturnWorldIdentity,camera,
            gw.__stageReturnWorldIdentity,true);

        _global.ASSetPropFlags(gw, ["_arenaCalibrationStage", "斗兽标定镜头", "出生地", "deadbody", "佣兵已进场"], 1, false);
    }

    private static function resetCalibrationSkybox():Void {
        if (_root.天空盒 == undefined) return;
        if (_root.天空盒.bgLayerList != undefined) {
            for (var i:Number = 0; i < _root.天空盒.bgLayerList.length; i++) {
                if (_root.天空盒.bgLayerList[i] != undefined) _root.天空盒.bgLayerList[i].removeMovieClip();
            }
        }
        _root.天空盒.bgLayerList = [];
        _root.天空盒.bgParallaxList = [];
        _root.天空盒.地平线高度 = 0;
        _root.天空盒._x = 0;
        if (_root.天空盒.默认天空 != undefined) _root.天空盒.默认天空._visible = false;
    }

    private static function purgePlayerActors(errors:Array, report:Boolean):Number {
        var gw:MovieClip = _root.gameworld;
        if (gw == undefined) return 0;

        var removed:Number = 0;
        var controlName:String = String(_root.控制目标 || "");
        if (controlName != "" && gw[controlName] != undefined) {
            gw[controlName].removeMovieClip();
            removed++;
        }

        var limit:Number = Number(_root.佣兵个数限制);
        if (isNaN(limit) || limit < 1) limit = 12;
        for (var i:Number = 0; i < limit; i++) {
            var companionName:String = "同伴" + i;
            if (gw[companionName] != undefined) {
                gw[companionName].removeMovieClip();
                removed++;
            }
        }

        for (var name:String in gw) {
            var child:MovieClip = gw[name];
            if (child == undefined || child._parent == undefined) continue;
            if (child._arenaCalibrationUnit === true) continue;
            if (child.是否为佣兵 === true || child.宠物属性 != undefined || child.宠物信息数组号 != undefined) {
                child.removeMovieClip();
                removed++;
            }
        }

        if (removed > 0 && report == true && errors != undefined) {
            errors.push({code: "player_actor_purged", message: "removed player, companion or pet actor from calibration arena"});
        }
        return removed;
    }

    private static function guardArenaContamination(errors:Array, report:Boolean, allowPurge:Boolean):Boolean {
        var gw:MovieClip = _root.gameworld;
        if (gw == undefined) return true;

        var removed:Number = 0;
        for (var name:String in gw) {
            var child:MovieClip = gw[name];
            if (child == undefined || child._parent == undefined) continue;
            if (isCalibrationUtilityActor(name, child)) continue;
            if (child._parent !== gw) continue;
            if (child._arenaToken != undefined || (Number(child.flags) & (1 << 9)) != 0) {
                if (ownsArenaUnit(gw, child)) continue;
            } else {
                if (child._arenaCalibrationUnit === true && child._arenaRound === gw._arenaRound
                        && gw._arenaRound.open === true && child._arenaCalibrationUnknown !== true) continue;
                if (isCombatActor(child) != true) continue;
                if (child._arenaCalibrationUnit !== true && adoptDerivedCalibrationActor(name, child) == true) continue;
            }

            if (allowPurge == true) {
                child.removeMovieClip();
                removed++;
            } else {
                if (errors != undefined) {
                    errors.push({
                        code: "arena_contamination",
                        name: String(child._name || name),
                        message: "unknown combat actor remains in arena calibration stage"
                    });
                }
                return false;
            }
        }

        if (removed > 0 && report == true && errors != undefined) {
            errors.push({
                code: "arena_contamination_purged",
                count: removed,
                message: "removed stale combat actors before arena calibration run"
            });
        }
        return true;
    }

    private static function adoptDerivedCalibrationActor(name:String, child:MovieClip):Boolean {
        if (_active == undefined || child == undefined || child._parent == undefined) return false;
        var parentRecord:Object = findPhaseSpawnParentRecord(String(child._name || name), child);
        if (parentRecord == undefined) return false;

        var unitType:String = String(child.兵种 || child.兵种名 || "");
        if (unitType != "") {
            registerPhaseSpawnedUnit(parentRecord, unitType, String(child._name || name), child, child);
            child._arenaCalibrationUnknown = false;
            child._arenaCalibrationDerived = true;
            child._arenaCalibrationParent = String(parentRecord.spawnName || "");
            return true;
        }
        if (isAuxiliaryDerivedActor(child) != true) return false;

        markCalibrationAuxiliaryActor(child, parentRecord.side, String(_active.runId || ""));
        installCalibrationDeathHooks(child);
        child._arenaCalibrationUnknown = false;
        child._arenaCalibrationDerived = true;
        child._arenaCalibrationParent = String(parentRecord.spawnName || "");

        if (_active.auxUnits == undefined) _active.auxUnits = [];
        _active.auxUnits.push({
            mc: child,
            side: parentRecord.side,
            isEnemy: parentRecord.isEnemy,
            parentUnitType: parentRecord.unitType,
            phaseSpawned: true,
            auxiliary: true
        });

        if (_active.spawnedUnits == undefined) _active.spawnedUnits = [];
        _active.spawnedUnits.push({
            side: parentRecord.side,
            unit: String(child.兵种 || child.兵种名 || child._name || name),
            from: parentRecord.unitType,
            name: String(child._name || name),
            frame: Number(_active.frames || 0),
            auxiliary: true
        });
        return true;
    }

    private static function isAuxiliaryDerivedActor(child:MovieClip):Boolean {
        if (child == undefined) return false;
        if (child.兵种 != undefined || child.兵种名 != undefined) return false;
        if (child.是否为佣兵 === true || child.宠物属性 != undefined || child.宠物信息数组号 != undefined) return false;

        var unitBulletFlag:Number = 1 << 9; // 与 scripts/macros/FLAG_UNIT_BULLET.as 保持一致。
        var flags:Number = Number(child.flags);
        if (!isNaN(flags) && (flags & unitBulletFlag) != 0) return true;

        if (child.unitBulletConfig != undefined) return true;
        if (child.hitPointMax != undefined && child.hitPoint != undefined && child.element == child) return true;
        if (child.hitPoint != undefined && child.element == child && child.NPC === true && child.unitAIType == "None") return true;
        return false;
    }

    private static function isCalibrationUtilityActor(name:String, child:MovieClip):Boolean {
        if (name == "斗兽标定时钟" || name == "斗兽标定镜头" || name == "出生地" || name == "deadbody") return true;
        if (child == _root.gameworld.斗兽标定镜头 || child == _root.gameworld.出生地 || child == _root.gameworld.deadbody) return true;
        return false;
    }

    private static function isCombatActor(child:MovieClip):Boolean {
        if (child == undefined || child._parent == undefined) return false;
        if (child._arenaCalibrationUnknown === true) return true;
        if (child.兵种 != undefined || child.兵种名 != undefined) return true;
        if (child.是否为敌人 != undefined && (child.hp != undefined || child.攻击目标 != undefined || child.死亡检测 != undefined)) return true;
        if (child.hp != undefined && child.死亡检测 != undefined) return true;
        return false;
    }

    private static function hasPlayerActors(gw:MovieClip):Boolean {
        if (gw == undefined) return false;
        var controlName:String = String(_root.控制目标 || "");
        if (controlName != "" && gw[controlName] != undefined) return true;

        var limit:Number = Number(_root.佣兵个数限制);
        if (isNaN(limit) || limit < 1) limit = 12;
        for (var i:Number = 0; i < limit; i++) {
            if (gw["同伴" + i] != undefined) return true;
        }

        for (var name:String in gw) {
            var child:MovieClip = gw[name];
            if (child == undefined || child._parent == undefined) continue;
            if (child._arenaCalibrationUnit === true) continue;
            if (child.是否为佣兵 === true || child.宠物属性 != undefined || child.宠物信息数组号 != undefined) return true;
        }
        return false;
    }

    private static function clearCalibrationGlobals():Void {
        _root.斗兽标定模式 = false;
        _root.斗兽标定禁存档 = false;
        _root._agentCalibrationNoSave = false;
        if (_root.角斗场对手类型 == "calibration") _root.角斗场对手类型 = undefined;
        if (_root.角斗场roster阵容 != undefined && _root.角斗场roster阵容.length == 0) _root.角斗场roster阵容 = undefined;
    }

    private static function removeClock():Void {
        if (_active != undefined && _active.clock != undefined) {
            _active.clock.onEnterFrame = null;
            _active.clock.removeMovieClip();
            _active.clock = undefined;
        } else if (_root.gameworld != undefined && _root.gameworld.斗兽标定时钟 != undefined) {
            _root.gameworld.斗兽标定时钟.onEnterFrame = null;
            _root.gameworld.斗兽标定时钟.removeMovieClip();
        }
    }

    private static function resolveOrigin(params:Object):Object {
        var centerX:Number = CALIBRATION_CENTER_X;
        var centerY:Number = CALIBRATION_CENTER_Y;
        if (_root.gameworld.出生地 != undefined) {
            if (!isNaN(Number(_root.gameworld.出生地._x))) centerX = Number(_root.gameworld.出生地._x);
            if (!isNaN(Number(_root.gameworld.出生地._y))) centerY = Number(_root.gameworld.出生地._y);
        }

        return resolveOriginProjection(
            params != undefined ? params.spawnDistance : undefined,
            centerX,
            centerY);
    }

    private static function resolveOriginProjection(requestedDistanceValue,
            centerX:Number, centerY:Number):Object {
        var defaultDistance:Number = CALIBRATION_DEFAULT_SPAWN_DISTANCE;
        var requestedDistance:Number = Number(requestedDistanceValue);
        if (isNaN(requestedDistance) || requestedDistance <= 0) {
            requestedDistance = defaultDistance;
        }

        var minX:Number = CALIBRATION_XMIN + CALIBRATION_SPAWN_EDGE_RESERVE;
        var maxX:Number = CALIBRATION_XMAX - CALIBRATION_SPAWN_EDGE_RESERVE;
        var maxDistance:Number = (maxX - minX);
        if (maxDistance < CALIBRATION_MIN_SPAWN_DISTANCE) maxDistance = defaultDistance;

        var distance:Number = clampNumber(Math.round(requestedDistance), CALIBRATION_MIN_SPAWN_DISTANCE, maxDistance);
        var half:Number = distance * 0.5;
        centerX = clampNumber(centerX, minX + half, maxX - half);

        var blueX:Number = centerX - half;
        var redX:Number = centerX + half;
        return {blueX: blueX, redX: redX, y: centerY, spawnDistance: Math.round(redX - blueX)};
    }

    private static function ensureCalibrationSource():Void {
        if (_root.gameworld.斗兽标定源 == undefined) _root.gameworld.斗兽标定源 = {};
        _root.gameworld.斗兽标定源.僵尸型敌人场上实际人数 = 0;
        _root.gameworld.斗兽标定源.僵尸型敌人总个数 = 0;
    }

    private static function resetCalibrationSource():Void {
        if (_root.gameworld != undefined && _root.gameworld.斗兽标定源 != undefined) {
            _root.gameworld.斗兽标定源.僵尸型敌人场上实际人数 = 0;
            _root.gameworld.斗兽标定源.僵尸型敌人总个数 = 0;
        }
    }

    private static function emptySideSummary():Object {
        return {maxHp: 0, remainHp: 0, aliveCount: 0, startMaxHp: 0, startCount: 0};
    }

    private static function readUnitMaxHp(mc:MovieClip):Number {
        var unitMax:Number = 0;
        if (mc != undefined && mc._parent != undefined) {
            unitMax = Number(mc.hp满血值);
            if (isNaN(unitMax) || unitMax <= 0) unitMax = Number(mc.hp);
        }
        if (isNaN(unitMax) || unitMax < 0) unitMax = 0;
        return unitMax;
    }

    private static function estimateStartMaxHp(attr:Object, level:Number, isEnemy:Boolean):Number {
        var unitMax:Number = 0;
        if (attr != undefined && typeof _root.根据等级计算值 == "function") {
            unitMax = Number(_root.根据等级计算值(attr.hp_min, attr.hp_max, level));
            var equipHp:Number = Number(attr.hp满血值装备加层);
            if (!isNaN(equipHp)) unitMax += equipHp;
            if (isEnemy) {
                var difficulty:Number = Number(_root.难度等级);
                if (isNaN(difficulty) || difficulty <= 0) difficulty = 1;
                unitMax *= difficulty;
            } else {
                unitMax *= 3;
            }
        }
        if (isNaN(unitMax) || unitMax < 0) unitMax = 0;
        return unitMax;
    }

    private static function cloneObject(src:Object):Object {
        if (typeof _root.duplicateOf == "function") return _root.duplicateOf(src);
        var out:Object = {};
        for (var key:String in src) out[key] = src[key];
        return out;
    }

    private static function sanitizeName(value:String):String {
        value = value.split("-").join("_");
        value = value.split(":").join("_");
        value = value.split(".").join("_");
        value = value.split("/").join("_");
        value = value.split("\\").join("_");
        return value;
    }

    private static function finiteAuditNumber(value):Object {
        return typeof value == "number" && !isNaN(value) && (value - value) == 0 ? value : null;
    }

    private static function capturePresentationAudit():Object {
        var scheduler:Object = _root.帧计时器.scheduler;
        var available:Boolean = typeof scheduler.getPerformanceLevel == "function"
            && typeof scheduler.getLastAppliedSoftU == "function"
            && typeof scheduler.getAppliedCommand == "function"
            && typeof scheduler.getSceneEpoch == "function";
        var audit:Object = {
            observed:false,
            qualityApplied:typeof _root._quality == "string" ? String(_root._quality) : null,
            performanceLevel:available ? finiteAuditNumber(scheduler.getPerformanceLevel()) : null,
            lastAppliedSoftU:available ? finiteAuditNumber(scheduler.getLastAppliedSoftU()) : null,
            appliedCommand:available ? finiteAuditNumber(scheduler.getAppliedCommand()) : null,
            sceneEpoch:available ? finiteAuditNumber(scheduler.getSceneEpoch()) : null,
            paused:typeof _root.暂停 == "boolean" ? _root.暂停 : null,
            frameRate:finiteAuditNumber(_root.帧计时器.帧率)
        };
        audit.observed = available && audit.qualityApplied != null
            && audit.performanceLevel != null && audit.lastAppliedSoftU != null
            && audit.appliedCommand != null && audit.sceneEpoch != null
            && audit.paused != null && audit.frameRate != null;
        return audit;
    }

    private static function captureSkillState(mc:MovieClip):Object {
        var state:Object = mc._arenaCalibrationSkillState;
        return state != undefined ? ObjectUtil.clone(state) : undefined;
    }

    private static function summarizeSkillState(units:Array):Array {
        var rows:Array = [];
        for (var i:Number = 0; i < units.length; i++) {
            var record:Object = units[i];
            var row:Object = {unit:String(record.unitType || ""), sourceId:String(record.sourceId || ""),
                name:String(record.spawnName || ""), observed:record.skillState != undefined,
                state:record.skillState != undefined ? ObjectUtil.clone(record.skillState) : null};
            if (record.pressure != undefined) row.pressure = ObjectUtil.clone(record.pressure);
            rows.push(row);
        }
        return rows;
    }

    private static function captureRunContext(params:Object):Object {
        if (params == undefined || typeof params.callId != "number"
                || !(params.callId > 0) || Math.floor(params.callId) != params.callId) return undefined;
        var keys:Array = ["workerId", "sessionEpoch", "assignmentId", "attemptId",
            "batchId", "manifestHash", "caseId", "caseHash", "runId"];
        var context:Object = {};
        for (var i:Number = 0; i < keys.length; i++) {
            var key:String = keys[i];
            var value = params[key];
            if (typeof value != "string" || value.length == 0 || value.length > 256) return undefined;
            for (var j:Number = 0; j < value.length; j++) {
                if (value.charCodeAt(j) < 32) return undefined;
            }
            if (key == "manifestHash" || key == "caseHash") {
                if (value.length != 71 || value.substr(0, 7) != "sha256:") return undefined;
                for (var h:Number = 7; h < value.length; h++) {
                    if ("0123456789abcdef".indexOf(value.charAt(h)) < 0) return undefined;
                }
            }
            context[key] = value;
        }
        if (typeof params.repeatIndex != "number" || !(params.repeatIndex > 0)
                || Math.floor(params.repeatIndex) != params.repeatIndex) return undefined;
        context.repeatIndex = params.repeatIndex;
        if (String(_root.cf7ArenaWorker || "") == "1"
                && (context.workerId !== _root.cf7ArenaWorkerId
                    || context.sessionEpoch !== _root.cf7ArenaSessionEpoch)) return undefined;
        return context;
    }

    private static function sameRunContext(left:Object, right:Object):Boolean {
        var keys:Array = ["workerId", "sessionEpoch", "assignmentId", "attemptId",
            "batchId", "manifestHash", "caseId", "caseHash", "runId", "repeatIndex"];
        for (var i:Number = 0; i < keys.length; i++) {
            if (left[keys[i]] !== right[keys[i]]) return false;
        }
        return true;
    }

    private static function sendResponse(resp:Object, context:Object):Void {
        if (context != undefined) {
            var keys:Array = ["workerId", "sessionEpoch", "assignmentId", "attemptId",
                "batchId", "manifestHash", "caseId", "caseHash", "runId", "repeatIndex"];
            for (var i:Number = 0; i < keys.length; i++) resp[keys[i]] = context[keys[i]];
            if (context.projectionBinding != undefined) {
                var projectionKeys:Array = ["presentationPolicy","projectionConsumers","presentationContractVersion",
                    "presentationContractId","projectionInstallReceipt","readinessKind","visualSeedRevision",
                    "simulationRngConsumptionRevision"];
                for (var p:Number = 0; p < projectionKeys.length; p++)
                    resp[projectionKeys[p]] = context.projectionBinding[projectionKeys[p]];
            }
        }
        try {
            _root.server.sendSocketMessage(_json.stringifySafe(resp));
        } catch (responseError) {
            // Host 投影不是标定状态机权威。特别是 A→B supersede 时，A 回包
            // 失败不得阻断已经清空 A 后继续为 B 建立新 reservation。
            trace("[ArenaCalibrationService] response projection failed: " + responseError);
        }
    }

    private static function captureCalibrationTransitionGlobals():Object {
        return {
            calibrationMode:_root.斗兽标定模式,
            calibrationNoSave:_root.斗兽标定禁存档,
            agentCalibrationNoSave:_root._agentCalibrationNoSave,
            clearedStage:_root.当前通关的关卡,
            stageName:_root.当前关卡名,
            stageType:_root.关卡类型,
            infiniteMode:_root.无限过图模式,
            entryName:_root.场景进入位置名,
            opponentType:_root.角斗场对手类型,
            roster:_root.角斗场roster阵容,
            deposit:_root.押金,
            reward:_root.角斗场奖金,
            enemyCompanions:_root.敌人同伴数,
            enemyTotal:_root.敌人总数,
            transitionFrame:_root.场景转换函数 != undefined
                ? _root.场景转换函数.上次切换帧数 : undefined
        };
    }

    private static function restoreCalibrationTransitionGlobals(snapshot:Object):Void {
        if (snapshot == undefined) return;
        _root.斗兽标定模式 = snapshot.calibrationMode;
        _root.斗兽标定禁存档 = snapshot.calibrationNoSave;
        _root._agentCalibrationNoSave = snapshot.agentCalibrationNoSave;
        _root.当前通关的关卡 = snapshot.clearedStage;
        _root.当前关卡名 = snapshot.stageName;
        _root.关卡类型 = snapshot.stageType;
        _root.无限过图模式 = snapshot.infiniteMode;
        _root.场景进入位置名 = snapshot.entryName;
        _root.角斗场对手类型 = snapshot.opponentType;
        _root.角斗场roster阵容 = snapshot.roster;
        _root.押金 = snapshot.deposit;
        _root.角斗场奖金 = snapshot.reward;
        _root.敌人同伴数 = snapshot.enemyCompanions;
        _root.敌人总数 = snapshot.enemyTotal;
        if (_root.场景转换函数 != undefined) {
            _root.场景转换函数.上次切换帧数 = snapshot.transitionFrame;
        }
    }

    // 只在标定场挂接。创建时冻结发射者与深度所有权，反弹后不篡改当前阵营。
    public static function recordArenaUnit(child:MovieClip, shooter:MovieClip):Void {
        var gw:MovieClip = _root.gameworld;
        var round:Object = gw._arenaRound;
        var owner:Object = child.__dmOwner;
        if (round.open !== true || round.world !== gw.__stageReturnWorldIdentity
                || shooter._arenaRound !== round || shooter._arenaCalibrationUnit !== true
                || child._parent !== gw || shooter._parent !== gw || child.shooter !== shooter
                || gw[child.发射者名] !== shooter || child.是否为敌人 !== shooter.是否为敌人
                || child.element !== child || child.NPC !== true || child.unitAIType != "None"
                || owner == undefined || owner.space !== gw.__worldDepthSpace || owner.mc !== child
                || !owner.space.isAt(child, child.getDepth())) return;
        var token:Object = {round:round, owner:owner, mc:child, shooter:shooter,
            side:shooter._arenaCalibrationSide, name:String(shooter._name), slot:round.tokens.length};
        round.tokens.push(token);
        child._arenaToken = token;
        // 正常战斗立即登记。双方尚在初始化时，由首次世界扫描补登记。
        if (_active != undefined && round.attaching == 0) registerArenaUnits();
    }

    private static function registerArenaUnits():Void {
        var round:Object = _root.gameworld._arenaRound;
        if (round.open !== true || _active == undefined) return;
        var tokens:Array = round.tokens;
        var start:Number = Number(round.processed || 0);
        for (var i:Number = start; i < tokens.length; i++) {
            var token:Object = tokens[i];
            var records:Array = token.side == "blue" ? _active.blueUnits : _active.redUnits;
            for (var j:Number = 0; j < records.length; j++) {
                var record:Object = records[j];
                if (record.mc !== token.shooter || record.side !== token.side) continue;
                var mc:MovieClip = token.mc;
                if (mc.__dmOwner !== token.owner || mc._arenaToken !== token) break;
                token.registered = true;
                markCalibrationAuxiliaryActor(mc, token.side, String(_active.runId));
                mc._arenaCalibrationParent = token.name;
                mc._arenaCalibrationDerived = true;
                _active.spawnedUnits.push({side:token.side, unit:String(mc._name),
                    from:record.unitType, name:String(mc._name), frame:Number(_active.frames || 0),
                    auxiliary:true});
                break;
            }
        }
        round.processed = tokens.length;
    }

    private static function ownsArenaUnit(gw:Object, child:Object):Boolean {
        var token:Object = child._arenaToken;
        var round:Object = gw._arenaRound;
        if (!(round.open === true && round.world === gw.__stageReturnWorldIdentity
            && token.registered === true && token.round === round && round.tokens[token.slot] === token
            && token.mc === child && child._arenaCalibrationUnknown !== true
            && child.__dmOwner === token.owner && token.owner.space === gw.__worldDepthSpace)) return false;
        // 原生删除与 onUnload 有一帧时差。仅承认同一张登记凭证且已完成业务释放的旧引用。
        if (child.__unitBulletRemoving === true && child._deInitialized === true && child.element == null
                && (token.owner.mode == "released" || token.owner.mode == "retiring")) return true;
        return token.owner.mc === child && token.owner.space.isAt(child, child.getDepth());
    }

    private static function closeArenaRound():Void {
        var gw:MovieClip = _root.gameworld;
        var round:Object = gw._arenaRound;
        if (round == undefined || round.world !== gw.__stageReturnWorldIdentity) return;
        round.open = false;
        delete gw._arenaUnitCreated;
        for (var i:Number = 0; i < round.tokens.length; i++) {
            var t:Object = round.tokens[i];
            var mc:MovieClip = t.mc;
            if (mc._parent === gw && mc._arenaToken === t && mc.__dmOwner === t.owner
                    && t.owner.mc === mc && t.owner.space.isAt(mc, mc.getDepth())) mc.removeMovieClip();
        }
        round.tokens.length = 0;
        delete gw._arenaRound;
    }

    private static function clearArenaEffects():Boolean {
        var gw:MovieClip = _root.gameworld;
        if (!isCalibrationStageActive() || _presentedWorldIdentity == undefined
                || gw.__stageReturnWorldIdentity !== _presentedWorldIdentity || gw._arenaRound != undefined) return false;
        var zone:MovieClip = gw.子弹区域;
        if (zone == undefined || zone._parent !== gw) return false;
        // 只处理专用层的直属剪辑。走实例释放路径，不播放会触发结算的消失动画。
        var clips:Array = [];
        for (var key:String in zone) {
            var item:MovieClip = zone[key];
            if (typeof item == "movieclip" && item._parent === zone && key == item._name) clips.push(item);
        }
        for (var i:Number = 0; i < clips.length; i++) {
            var clip:MovieClip = clips[i];
            if (clip._parent === zone && zone[clip._name] === clip) clip.removeMovieClip();
        }
        // Shared 不反向静态引用 boot，沿用场景切换的两个独立队列入口。
        var pkg:Object = _global.org.flashNight.arki.bullet.BulletComponent;
        var queue:Object = pkg.Queue;
        var chain:Object = pkg.Chain.ChainUnitManager;
        if (typeof chain.resetAll != "function") return false;
        chain.resetAll();
        var first:Boolean = queue.BulletQueueProcessor.reset();
        var second:Boolean = queue.BulletCancelQueueProcessor.reset();
        return first === true && second === true;
    }

}
