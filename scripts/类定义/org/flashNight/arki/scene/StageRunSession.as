import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.scene.StageManager;
import org.flashNight.arki.item.LootContainerService;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;

/**
 * 一次 GameStage 的权威会话。
 *
 * outcome 与 life 是两条正交状态轴：通关后仍可死亡，死亡后也能选择继续关卡。
 * C# 只渲染快照并回送带 run/revision 的 intent；复活扣币、返回基地、奖励随机化与
 * 领取事务始终由 AS2 决定。Web 只接收返回基地后的只读战报和 Loot authority。
 */
class org.flashNight.arki.scene.StageRunSession {
    private static var _cameraDiagSession:String = "";
    private static var _cameraDiagCount:Number = 0;

    private static var MAX_KILL_TYPES:Number = 96;
    private static var MAX_INDIVIDUAL_KILLS:Number = 128;
    private static var MAX_ALLIES:Number = 64;
    private static var MAX_ITEM_FLOW_TYPES:Number = 96;
    private static var MAX_REWARD_SLOTS:Number = 64;
    private static var REWARD_COLUMNS:Number = 4;
    private static var SETTLEMENT_STORE_VERSION:Number = 1;
    private static var SETTLEMENT_RECORD_VERSION:Number = 1;
    private static var MAX_SETTLEMENT_RECEIPTS:Number = 128;
    private static var MAX_RECEIPT_FINGERPRINT_LENGTH:Number = 16384;
    private static var MAX_SAFE_INTEGER:Number = 9007199254740991;
    // AVM1 random() 的跨度是有符号 32 位整数；safe integer 仍可能在这里回绕。
    private static var MAX_RANDOM_SPAN:Number = 2147483647;
    private static var _installed:Boolean = false;
    private static var _runSeq:Number = 0;
    private static var _run:Object = null;
    // 普通地图只拥有生命/付费回执；绝不借用或覆盖关卡战报与奖励权威。
    private static var _sceneRevive:Object = null;
    private static var _sceneReviveSeq:Number = 0;
    private static var _sceneReadyWorld:Object = null;
    private static var _processedIntents:Object = {};
    private static var _preparedInventory:ArrayInventory = null;
    private static var _preparedReport:Object = null;
    private static var _settlementStarted:Boolean = false;
    private static var _returnRequested:Boolean = false;
    // 返回尝试与失败仅属于当前进程的同一 run/gameworld，不进入持久化结算。
    private static var _returnAttempt:Object = null;
    private static var _returnFailure:Object = null;
    private static var _projectionVersion:Number = 1;
    // W2 只属于本次握手的 XMLSocket。断线重连后先用 W1，不能把上次的能力带到新连接。
    private static var _stageHubSocket:Object;
    // 只保存最后一次已提交的显示帧。不引用世界，不进入结算、存档和 revision。
    private static var _locationSocket:Object;
    private static var _locationPrefix:String = "";
    private static var _locationFrame:String = "";

    public static function supportsStageHub():Boolean {
        var server:Object = _root.server;
        return _projectionVersion >= 5 && server != null && server.isSocketConnected === true
            && _stageHubSocket != null && _stageHubSocket === server.xmlSocket;
    }

    public static function supportsStageLocation():Boolean {
        return supportsStageHub() && _locationSocket === _stageHubSocket;
    }

    public static function enterStageLocation(index:Number, total:Number, hasWaves:Boolean):Void {
        if (_run == null || _run.outcome != "active" || _returnRequested
                || !(index >= 1 && index <= total && total <= 999)) return;
        _locationPrefix = "W#|" + _run.runId + "|" + index + "|" + total + "|";
        _locationFrame = hasWaves ? "enter" : "area";
        sendStageLocation(_locationFrame);
    }

    // 冷路径（换图、清场、重连）。发送失败不影响实际过图。
    private static function sendStageLocation(frame:String):Void {
        if (_locationPrefix == "" || !supportsStageLocation()) return;
        try {
            _root.server.sendSocketMessage(_locationPrefix + frame);
        } catch (locationError) {
            trace("[StageRunSession] location projection failed");
        }
    }

    public static function commitStageWave(frame:String):Void {
        if (_locationPrefix != "") {
            if (_locationFrame == "cleared" || _run.outcome != "active" || _returnRequested) return;
            _locationFrame = frame;
            if (supportsStageLocation()) {
                sendStageLocation(frame);
                return;
            }
        }
        if (supportsStageHub()) _root.server.sendSocketMessage("W" + frame);
    }

    public static function clearStageLocation():Void {
        if (_locationPrefix == "") return;
        _locationFrame = "cleared";
        sendStageLocation(_locationFrame);
    }

    public static function leaveStageLocation():Void {
        sendStageLocation("leave");
        _locationPrefix = "";
        _locationFrame = "";
    }
    private static var _victoryCompletionCommitted:Boolean = false;
    // v1 存档字段仅为兼容保留；任何读档、领奖、关闭都不再自动导航。
    private static var _deliverAfterSettlement:Boolean = false;
    private static var _deliverNavigationFlight:Object = null;
    // 场景淡出与 StageManager.initialize 之间存在异步窗口。入口必须先取得唯一 reservation，
    // initialize/begin 再按目标关卡消费；这样第二个入口不能在旧 run 尚未建立时重复获准。
    private static var _stageStartSeq:Number = 0;
    private static var _stageStartReservation:Object = null;
    private static var _stageStartOrigin:Object = null;
    private static var _testDeliverableResolver:Function = null;
    private static var _testDeliverableNavigator:Function = null;
    // 仅诊断：不进入存档、processedIntents 或业务 envelope。v1 有限额；v2 由 Host 循环保留。
    private static var _focusSession:String = "";
    private static var _focusUntil:Number = 0;
    private static var _focusCount:Number = 0;
    private static var _focusRolling:Boolean = false;
    private static var _focusHandlingIntent:String = "";
    private static var _focusReturnIntent:String = "";
    private static var _focusReturnRun:String = "";
    private static var _focusSceneSeen:Boolean = false;
    private static var _focusInputAt:Number = -1000;
    private static var _focusInputKey:String = "";
    private static var _focusInputSkipped:Number = 0;
    private static var _focusMovementAt:Number = -1000;
    // 结算恢复生产诊断：单行有界字段、连续重复折叠、进程内总量封顶。
    private static var _settlementDiagSeq:Number = 0;
    private static var _settlementDiagLast:String = "";
    private static var _settlementDiagRepeat:Number = 0;
    private static var SETTLEMENT_DIAG_LIMIT:Number = 64;
    private static var _settlementDiagCapture:Array = null;

    public static function install():Void {
        if (_installed) return;
        if (_root.gameCommands == undefined) _root.gameCommands = {};
        _root.gameCommands["stageOutcomeAction"] = function(params:Object):Void {
            org.flashNight.arki.scene.StageRunSession.handleAction(params);
        };
        _root.gameCommands["stageOutcomeSync"] = function(params:Object):Void {
            org.flashNight.arki.scene.StageRunSession.handleSync(params);
        };
        _root.gameCommands["stageOutcomeObserve"] = function(params:Object):Void {
            org.flashNight.arki.scene.StageRunSession.handleObserve(params);
        };
        _root.gameCommands["stageSettlementDiag"] = function(params:Object):Void {
            org.flashNight.arki.scene.StageRunSession.emitDiagnosticsSnapshot();
        };
        // 普通 SceneReady 先确认到达和 durable 暂存；成功撤幕后复用同一 exact 到达裁决开报告。
        org.flashNight.neur.Event.EventBus.getInstance().subscribe("SceneTransitionReleased",onSceneReady,StageRunSession);
        _installed = true;
    }

    /** 新关卡只能在上一轮已经正规返回并终结结算时开始，防止 run/奖励对象被覆盖。 */
    public static function begin(stageName:String, difficulty:String, stageStartToken:String):Boolean {
        install();
        var name:String = safeText(stageName, 96, "未知关卡");
        var mode:String = safeText(difficulty, 48, "未知难度");
        var blockReason:String = getStageStartBlockReasonIgnoringReservation();
        if (blockReason != "") {
            trace("[StageRunSession] " + blockReason + " blocks a new stage");
            return false;
        }
        var source:String = String(_stageStartReservation.source || "");
        var grantedStart:Boolean = source == "stage_select" || source == "dungeon_task" || source == "dispatch_board";
        var suppliedToken:String = String(stageStartToken || "");
        if (suppliedToken == "" && _root.StageInfoDict[name] != null) return false;
        if (grantedStart && !org.flashNight.arki.stageSelect.StageAdmissionBridge.canBegin(suppliedToken)) return false;
        if (_stageStartReservation == null && suppliedToken != "") {
            trace("[StageRunSession] stale_or_cancelled_stage_start_token");
            return false;
        }
        if (_stageStartReservation != null) {
            if (suppliedToken == "" || suppliedToken !== _stageStartReservation.token) {
                trace("[StageRunSession] missing_or_mismatched_stage_start_token");
                return false;
            }
            var expectedStage:String = String(_stageStartReservation.stageName || "");
            var expectedDifficulty:String = String(_stageStartReservation.difficulty || "");
            if (expectedStage != "" && expectedStage != name) {
                trace("[StageRunSession] stage_start_target_mismatch expected="
                    + expectedStage + " actual=" + name);
                return false;
            }
            if (expectedDifficulty != "" && expectedDifficulty != mode) {
                trace("[StageRunSession] stage_start_difficulty_mismatch expected="
                    + expectedDifficulty + " actual=" + mode);
                return false;
            }
            _stageStartReservation = null;
        }
        var origin:Object = _stageStartOrigin;
        _stageStartOrigin = null;
        org.flashNight.arki.scene.StageReturnFlow.begin(origin);
        org.flashNight.arki.scene.StageReturnSelection.reset();
        org.flashNight.arki.scene.StageReturnOptions.reset();
        org.flashNight.arki.scene.PlayerSceneLifecycle.retire("new_run");
        _sceneRevive = null;
        _sceneReadyWorld = null;
        _runSeq++;
        leaveStageLocation();
        _run = {
            v:1,
            runId:"run." + getTimer() + "." + _runSeq,
            revision:1,
            stageName:name,
            difficulty:mode,
            outcome:"active",
            life:"alive",
            activeFrames:0,
            reportVersion:2,
            totalKills:0,
            individualKillRecords:0,
            groupedKillRecords:0,
            omittedIndividualKills:0,
            totalAllyDowns:0,
            totalAllyLosses:0,
            heroDowns:0,
            omittedAllies:0,
            allies:[],
            kills:[],
            killsByKey:{},
            omittedKillTypes:0,
            omittedKillKeys:{},
            totalItemGains:0,
            totalItemLosses:0,
            itemFlows:[],
            itemFlowsByKey:{},
            omittedItemFlowTypes:0,
            omittedItemFlowKeys:{},
            rewardRollOmissions:0,
            settlement:"none",
            settlementId:"",
            remainingRewards:0
        };
        _processedIntents = {};
        _preparedInventory = null;
        _preparedReport = null;
        _settlementStarted = false;
        _returnRequested = false;
        _returnAttempt = null;
        _returnFailure = null;
        _victoryCompletionCommitted = false;
        _deliverAfterSettlement = false;
        _deliverNavigationFlight = null;
        if (grantedStart) org.flashNight.arki.stageSelect.StageAdmissionBridge.started(suppliedToken);
        pushState();
        return true;
    }

    public static function canStartStage():Boolean {
        return getStageStartBlockReason() == "";
    }

    /** 当前 GameStage 的只读 opaque runId；供同一 AS2 的 Warlord fencing 与奖励弹出击作用域使用。 */
    public static function getCurrentRunId():String {
        return _run == null ? "" : String(_run.runId || "");
    }

    /** 新关卡 admission 的稳定错误码；UI 只展示，AS2 入口仍须重新裁决。 */
    public static function getStageStartBlockReason():String {
        if (_stageStartReservation != null) return "stage_start_pending";
        return getStageStartBlockReasonIgnoringReservation();
    }

    /**
     * 为即将发生的异步 stage load 保留唯一席位。返回空串表示被拒绝；token 仅用于
     * 同步失败时 exact cancel，成功路径由 begin 按 stageName 消费。
     */
    public static function reserveStageStart(
            source:String, stageName:String, difficulty:String):String {
        install();
        if (getStageStartBlockReason() != "") return "";
        var normalizedStageName:String = safeText(stageName, 96, "");
        if (normalizedStageName == "") return "";
        if (_root.StageInfoDict[normalizedStageName] != null) {
            if (source == "arena" || source == "arena_calibration") {
                if (normalizedStageName != "DEATH MATCH角斗场") return "";
            } else if (source == "character_creation" || source == "character_creation_retry") {
                if (normalizedStageName != "教学关卡") return "";
            } else if (source != "stage_select" && source != "dispatch_board" && source != "dungeon_task") return "";
        }
        return createStageStartReservation(source, normalizedStageName, difficulty);
    }

    /** 仅当前书架事务在旧世界销毁、临时角色接纳之后，可在同一遮幕内准备首图。 */
    public static function reserveBookshelfEntry(slot:String, stageName:String):String {
        install();
        if (!org.flashNight.arki.ui.BookshelfPanelService.isPreparingBookEntry(slot)
                || _stageStartReservation != null || _run != null
                || getStageStartBlockReasonIgnoringReservation(true) != "") return "";
        var name:String = safeText(stageName, 96, "");
        if (name == "") return "";
        return createStageStartReservation("bookshelf", name, "简单");
    }

    private static function createStageStartReservation(source:String, stageName:String, difficulty:String):String {
        _stageStartOrigin = org.flashNight.arki.scene.StageReturnFlow.captureOrigin();
        _stageStartSeq++;
        var token:String = "stage.start." + getTimer() + "." + _stageStartSeq;
        _stageStartReservation = {
            token:token,
            source:safeText(source, 64, "unknown"),
            stageName:stageName,
            difficulty:safeText(difficulty, 48, "")
        };
        return token;
    }

    /** 仅 exact token 可撤销尚未被 begin 消费的 reservation。 */
    public static function cancelStageStart(token:String):Boolean {
        if (_stageStartReservation == null || token == undefined
                || token == "" || token !== _stageStartReservation.token) return false;
        _stageStartReservation = null;
        _stageStartOrigin = null;
        return true;
    }

    /** 异步 loader 在应用 XML/初始化 StageManager 前复核 exact reservation。 */
    public static function isStageStartReservationValid(token:String):Boolean {
        return token != undefined && token != "" && _stageStartReservation != null
            && token === _stageStartReservation.token;
    }

    /** 窄 host 例外可同时核验 exact token、来源与目标，防伪造 allow 标志。 */
    public static function matchesStageStartReservation(
            token:String, source:String, stageName:String):Boolean {
        return isStageStartReservationValid(token)
            && String(_stageStartReservation.source || "") == String(source || "")
            && String(_stageStartReservation.stageName || "") == String(stageName || "");
    }

    /**
     * 离开当前场景的统一硬门。正规 _root.返回基地 不走此门，而是先调用
     * onReturnBaseStarted；地图/选关/外交地图等旁路必须在副作用前调用。
     */
    public static function getSceneExitBlockReason():String {
        if (_stageStartReservation != null) return "stage_start_pending";
        if (_run != null && !isRunTerminal()) {
            return _returnRequested ? "pending_stage_settlement" : "stage_run_active";
        }
        if (_preparedInventory != null || LootContainerService.hasStageSettlementPending()
                || hasPersistedSettlementPending()) {
            return "pending_stage_settlement";
        }
        if (_root.当前为战斗地图 === true) return "battle_map";
        return "";
    }

    /**
     * O1 临时只读观测面：把现役 scene wait 归一为固定 owner 名称。
     * 不触发 reservation、settlement、scene transition 或任何持久化。
     */
    public static function getObservationOwner():String {
        if (_stageStartReservation != null) return "stage_start_reservation";
        if (_run != null && !isRunTerminal()) {
            return _returnRequested ? "stage_settlement" : "stage_run";
        }
        if (_preparedInventory != null || (_preparedReport != null && !isCurrentRewardStashed())
                || hasPersistedSettlementPending()) return "stage_settlement";
        if (_root.场景转换中 === true) return "scene_transition";
        if (_root.斗兽标定模式 === true) return "arena_calibration";
        if (_root.当前为战斗地图 === true) return "legacy_battle_map";
        return "base_scene";
    }

    /** 奖励已暂存会释放出口权威，但未申请的结算报告仍优先于自动教程。只读。 */
    public static function hasUnpresentedSettlementReport():Boolean {
        return _run != null && _returnRequested && _preparedReport != null && !_settlementStarted;
    }

    /** 书中退出只在本局奖励已持久暂存后，允许直接进入原角色切换过场。 */
    public static function canReturnBookContext():Boolean {
        return org.flashNight.arki.scene.BookRunService.isBookStageContext()
            && _run != null && _returnRequested && isCurrentRewardStashed()
            && _preparedInventory == null && !LootContainerService.hasStageSettlementPending()
            && !hasPersistedSettlementPending();
    }

    public static function canNavigateAwayFromStage():Boolean {
        return getSceneExitBlockReason() == "";
    }

    /** StageManager.clear 只能发生在无 run 或正规返回已经冻结 run 之后。 */
    public static function canClearStageManager():Boolean {
        return _stageStartReservation == null && (_run == null || _returnRequested);
    }

    private static function getStageStartBlockReasonIgnoringReservation(coveredBookEntry:Boolean):String {
        if (_returnAttempt != null || (coveredBookEntry !== true && (_root.场景转换中 === true
                || _root.淡出动画.__returnFadeActive === true))) return "scene_transition";
        if (_run != null && !isRunTerminal()) {
            return _returnRequested ? "pending_stage_settlement" : "stage_run_active";
        }
        if (_preparedInventory != null || LootContainerService.hasStageSettlementPending()
                || hasPersistedSettlementPending()) {
            return "pending_stage_settlement";
        }
        // 没有 run 不代表处于基地：斗兽标定和旧战斗图可明确不创建
        // StageRunSession。此时仍必须拒绝第二个关卡入场。
        if (_root.斗兽标定模式 === true) return "calibration_active";
        if (_root.当前为战斗地图 === true) return "battle_map";
        return "";
    }

    public static function hasSettledAdmissionFacts():Boolean {
        return (_run == null || (isRunTerminal() && _run.settlement != "error")) && !hasPersistedSettlementPending();
    }

    private static function isRunTerminal():Boolean {
        if (_run == null) return true;
        if (!_returnRequested) return false;
        var settlement:String = String(_run.settlement || "");
        return settlement == "claimed" || settlement == "abandoned" || settlement == "stashed" || settlement == "error";
    }

    /** StageManager 每个未暂停的游戏帧调用；这是战报时间的唯一时钟。 */
    public static function tick():Void {
        if (_run == null || _returnRequested || _run.outcome == "retreat"
                || _root.gameworld.__stageIntroExecutionHeld === true
                || _root.gameworld.__combatAdmitted === false) return;
        var current:Number = Number(_run.activeFrames);
        if (isNaN(current) || current < 0) current = 0;
        if (current < 9007199254740991) _run.activeFrames = current + 1;
    }

    public static function finish(outcome:String):Void {
        if (_run == null || (outcome != "victory" && outcome != "failure")) return;
        if (_run.outcome != "active" || outcome == "victory" && (_root.gameworld.__stageIntroExecutionHeld === true
                || _root.gameworld.__combatAdmitted === false)) return;
        org.flashNight.arki.scene.PlayerSceneLifecycle.retire("run_finished");
        _run.outcome = outcome;
        org.flashNight.arki.scene.BookRunService.finish(outcome);
        bumpRevision();
        pushState();
    }

    /** 旧关卡结束入口的唯一提交资格；撤退/失败/返回后不能写任务，也不能重复提交。 */
    public static function claimVictoryCompletion():Boolean {
        if (_run == null || _returnRequested || _victoryCompletionCommitted
                || (_run.outcome != "active" && _run.outcome != "victory")) return false;
        // manager 可能已经提交 victory。先占用本轮资格，阻止投影回调同步重入。
        _victoryCompletionCommitted = true;
        org.flashNight.arki.stageSelect.StageClearHistory.pending(String(_run.stageName), String(_run.runId));
        if (_run.outcome == "active") finish("victory");
        return true;
    }

    /** 死亡检测可能每帧重入；只有 alive -> dead 会推进一次状态。 */
    public static function onHeroDeath():Void {
        var authority:Object=getReviveAuthority();
        if (authority==null || authority.life!="alive") return;
        if (authority!==_run) {
            var hero:MovieClip=TargetCacheManager.findHero();
            if (hero==undefined || isNaN(Number(hero.hp)) || Number(hero.hp)>0) return;
        }
        org.flashNight.arki.scene.PlayerSceneLifecycle.retire("hero_dead");
        setReviveLife(authority,"dead");
    }

    public static function onHeroRespawn(target:MovieClip):Void {
        var authority:Object=getReviveAuthority();
        if (authority==null || authority.life=="alive") return;
        var hero:MovieClip;
        try { hero = TargetCacheManager.findHero(); } catch (findError) { hero = undefined; }
        // RespawnEventComponent 也服务佣兵/敌人。只有当前控制主角且 HP 已真实恢复才推进 life。
        if (hero == undefined || target == undefined || target !== hero
                || isNaN(Number(target.hp)) || Number(target.hp) <= 0) return;
        org.flashNight.arki.scene.LeeAssaultService.onRespawn(target);
        if (target.__controlledEnemyContext != null) target.__controlledEnemyContext.handled = false;
        authority.life="alive";
        org.flashNight.arki.scene.PlayerSceneLifecycle.onHeroRespawn(target);
        setReviveLife(authority,"alive");
    }

    public static function canRequestRevive():Boolean {
        var authority:Object=getReviveAuthority();
        return authority!=null && authority.life=="dead" && reviveTransitionBlocked(authority)!==true;
    }

    private static function reviveTransitionBlocked(authority:Object):Boolean {
        return _returnAttempt!=null || _stageStartReservation!=null || _root.场景转换中===true
            || (authority===_run && (_returnRequested || _preparedInventory!=null || _returnFailure!=null));
    }

    private static function setReviveLife(authority:Object,life:String):Void {
        authority.life=life;
        authority.revision=Number(authority.revision)+1;
        pushState();
    }

    /** 头像缓存仍按外观复用；人形战报只按单位实例分组。 */
    public static function recordKillProjection(projection:Object):Void {
        if (_run == null || _returnRequested || projection == null) return;
        var key:String = safeText(String(projection.key), 128, "");
        if (key.length == 0) return;
        var individual:Boolean = projection.individual === true;
        var unitId:String = individual ? safeText(String(projection.unitId), 96, "") : "";
        if (individual && !isSafeToken(unitId, 96)) return;
        _run.totalKills = safeAddCount(_run.totalKills, 1);
        var mapKey:String = individual ? "$unit:" + unitId : "$type:" + key;
        var entry:Object = _run.killsByKey[mapKey];
        if (entry != undefined) {
            entry.count = safeAddCount(entry.count, 1);
            if (!individual) {
                var incomingElite:Number = safeWhole(projection.eliteLevel, 0, 16, 0);
                if (incomingElite > Number(entry.eliteLevel)) entry.eliteLevel = incomingElite;
            }
            return;
        }
        if (individual && _run.individualKillRecords >= MAX_INDIVIDUAL_KILLS) {
            // 每条未展开的击杀事实计数；不保存无界的 omitted instance-id map。
            _run.omittedIndividualKills = safeAddCount(_run.omittedIndividualKills, 1);
            return;
        }
        if (!individual && _run.groupedKillRecords >= MAX_KILL_TYPES) {
            if (_run.omittedKillKeys[mapKey] !== true) {
                _run.omittedKillKeys[mapKey] = true;
                _run.omittedKillTypes = safeAddCount(_run.omittedKillTypes, 1);
            }
            return;
        }
        entry = {
            key:key,
            displayName:safeText(String(projection.displayName), 96, key),
            iconName:safeText(String(projection.iconName), 128, ""),
            doll:copyDoll(projection.doll),
            eliteLevel:safeWhole(projection.eliteLevel, 0, 16, 0),
            count:1,
            individual:individual,
            unitId:unitId,
            level:individual ? safeWhole(projection.level, 0, 9999, 0) : 0,
            loadout:individual ? copyLoadout(projection.loadout) : null
        };
        _run.killsByKey[mapKey] = entry;
        _run.kills.push(entry);
        if (individual) _run.individualKillRecords++;
        else _run.groupedKillRecords++;
    }

    /** 生命期 token 保存在对应单位上；上限外仍保留总计，不持有 MovieClip 引用。 */
    public static function recordAllyDown(projection:Object, hero:Boolean, token:Object):Object {
        if (_run == null || _returnRequested || projection == null) return token;
        if (token == null || token.runId !== _run.runId) {
            token = {runId:String(_run.runId), unitId:String(projection.unitId),
                key:String(projection.key), displayName:String(projection.displayName),
                iconName:String(projection.iconName), doll:copyDoll(projection.doll),
                eliteLevel:safeWhole(projection.eliteLevel,0,16,0),
                level:safeWhole(projection.level,0,9999,0),
                loadout:copyLoadout(projection.loadout), isHero:hero,
                status:"revived", downs:0};
            if (_run.allies.length < MAX_ALLIES) _run.allies.push(token);
            else _run.omittedAllies = safeAddCount(_run.omittedAllies, 1);
        }
        if (token.status != "revived") return token;
        token.status = "dead";
        token.downs = safeAddCount(token.downs, 1);
        if (token.isHero) _run.heroDowns = safeAddCount(_run.heroDowns, 1);
        else {
            _run.totalAllyDowns = safeAddCount(_run.totalAllyDowns, 1);
            _run.totalAllyLosses = safeAddCount(_run.totalAllyLosses, 1);
        }
        return token;
    }

    public static function recordAllyRevive(token:Object):Void {
        if (_run == null || _returnRequested || token == null
                || token.runId !== _run.runId || token.status != "dead") return;
        token.status = "revived";
        if (!token.isHero) _run.totalAllyLosses = Math.max(0, _run.totalAllyLosses - 1);
    }

    public static function recordAllyRetreat(token:Object):Void {
        if (_run == null || _returnRequested || token == null
                || token.runId !== _run.runId || token.status != "dead") return;
        token.status = "retreated";
    }

    /**
     * 与左下物资播报消费同一份已规范化事实。这里只做有界汇总，不接管资产写入，
     * 也不因 socket 是否在线而丢失本轮统计；开始返回基地后拒绝结算领取产生的回流。
     */
    public static function recordAssetProjection(projection:Object):Void {
        if (_run == null || projection == null) return;
        // 暂存的提交回执可能在恢复旧结算、或异步落盘后才发布。只允许本轮这一次
        // 已提交奖励穿过返回冻结；普通领取/搬运、旧轮回执仍不能回流进报告。
        var settlementReceipt:Boolean = projection.source === "stage_settlement"
            && (projection.reason === "stage_reward_stashed"
                || projection.reason === "stage_reward_acquired")
            && projection.operationId === String(_run.settlementId) + ".stash";
        if (settlementReceipt && _run.settlement == "stashed") return;
        if (_returnRequested && !settlementReceipt) return;
        var direction:String = String(projection.direction);
        var kind:String = String(projection.kind);
        if ((direction != "gain" && direction != "loss")
                || !isReportAssetKind(kind)) return;
        var count:Number = Number(projection.count);
        if (!isWhole(count) || count <= 0 || count > 9007199254740991) return;
        if (direction == "gain") {
            _run.totalItemGains = safeAddCount(Number(_run.totalItemGains), count);
        } else {
            _run.totalItemLosses = safeAddCount(Number(_run.totalItemLosses), count);
        }

        var itemKey:String = safeText(String(projection.itemKey), 128, "");
        if (itemKey.length == 0) return;
        var tier:String = safeText(String(projection.tier), 48, "");
        var source:String = safeText(String(projection.source), 48, "unknown");
        var reason:String = safeText(String(projection.reason), 64, "");
        var mapKey:String = "$" + direction + "|" + kind + "|" + itemKey
            + "|" + tier + "|" + source + "|" + reason;
        var entry:Object = _run.itemFlowsByKey[mapKey];
        if (entry != undefined) {
            entry.count = safeAddCount(Number(entry.count), count);
            return;
        }
        if (_run.itemFlows.length >= MAX_ITEM_FLOW_TYPES) {
            if (_run.omittedItemFlowKeys[mapKey] !== true) {
                _run.omittedItemFlowKeys[mapKey] = true;
                _run.omittedItemFlowTypes = Number(_run.omittedItemFlowTypes) + 1;
            }
            return;
        }
        entry = {
            direction:direction,
            kind:kind,
            itemKey:itemKey,
            displayName:safeText(String(projection.name), 96, itemKey),
            iconName:safeText(String(projection.icon), 128, ""),
            tier:tier,
            source:source,
            reason:reason,
            count:count
        };
        _run.itemFlowsByKey[mapKey] = entry;
        _run.itemFlows.push(entry);
    }

    /** 设置页兜底与 C# 按钮都必须走这一条扣币 + respawn 事件路径。 */
    public static function requestReviveLocal(source:String):Object {
        var authority:Object=getReviveAuthority();
        if (authority==null) return {success:false, error:_returnRequested ? "return_in_progress" : "revive_unavailable"};
        if (reviveTransitionBlocked(authority))
            return {success:false, error:"return_in_progress"};
        if (authority.life!="dead") return {success:false, error:"actor_alive"};
        if (_root.限制系统 != undefined && _root.限制系统.DisableResurrection == true) {
            pushState();
            return {success:false, error:"resurrection_restricted"};
        }
        var hero:MovieClip;
        try { hero = TargetCacheManager.findHero(); } catch (findError) { hero = undefined; }
        if (hero != undefined && !isNaN(Number(hero.hp)) && Number(hero.hp) > 0) {
            // 兼容外部恢复先于状态回告的路径：只校正 life，不再扣复活币。
            onHeroRespawn(hero);
            return {success:false, error:"actor_alive"};
        }
        if (hero == undefined || hero.dispatcher == undefined
                || typeof hero.dispatcher.publish != "function") {
            pushState();
            return {success:false, error:"revive_target_unavailable"};
        }

        var huofengPaidRun:Object=authority;
        var huofengPaidWorld:Object=org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
        var huofengPaidEligible:Boolean=hero.__huofeng != undefined && hero.__huofeng.isActive();
        var huofengPaidEpoch:Number=huofengPaidEligible
            ? org.flashNight.arki.unit.Action.Huofeng.HuofengRunState.forUnit(hero).equipmentEpoch : 0;
        setReviveLife(authority,"reviving");
        if (!reviveContextCurrent(authority,huofengPaidWorld,hero)) {
            setReviveLife(authority,"dead");
            return {success:false,error:"revive_target_unavailable"};
        }
        var coinsBefore:Number = reviveCoinCount();
        var spendContext:Object = {
            source:"player_revive",
            reason:safeText(source, 48, "stage_outcome")
        };
        var submitAccepted:Boolean = false;
        try {
            submitAccepted = ItemUtil.singleSubmit("复活币", 1, spendContext);
        } catch (submitError) {
            // ItemUtil 的同步 listener 可能在材料已真实扣除后抛错；以 before/after
            // 资产事实收敛，既不重复扣币，也不把已扣币玩家永久留在 reviving。
            submitAccepted = false;
        }
        var coinsAfterSpend:Number = reviveCoinCount();
        var spentExactlyOne:Boolean = coinsBefore >= 1
            && coinsAfterSpend == coinsBefore - 1;
        if (!submitAccepted && !spentExactlyOne) {
            failReviveLife(authority,huofengPaidWorld,hero);
            return {success:false, error:coinsBefore < 1
                ? "no_revive_coin" : "revive_asset_failed"};
        }
        if (submitAccepted && !spentExactlyOne) {
            failReviveLife(authority,huofengPaidWorld,hero);
            return {success:false, error:"revive_asset_ambiguous"};
        }

        try {
            // RespawnEventComponent 的回调契约是第一个参数为目标单位。EventBus v3
            // 的 scope 只负责绑定 this，零参数 publish 不会再把 scope 注入形参；
            // 因此必须与 ZeroHPDetector 一样显式携带 hero。
            if (reviveContextCurrent(authority,huofengPaidWorld,hero)) hero.dispatcher.publish("respawn", hero);
        } catch (publishError) {
            // 下面按实际 HP / life 收敛；异常本身不决定复活是否发生。
        }
        // dispatcher 可以在已经恢复 HP / 发布 respawn 后才抛错；生命事实优先于
        // 回调返回形态，否则会错误退款并重新标死一个已经复活的主角。
        if (Number(hero.hp) > 0) {
            if (authority.life!="alive" && reviveContextCurrent(authority,huofengPaidWorld,hero)) onHeroRespawn(hero);
            if (getReviveAuthority()===huofengPaidRun) {
                authority.paidReviveSequence=Number(authority.paidReviveSequence || 0)+1;
                // 成功扣币+真实复活已经成立；表现通知失败不得改变成功事实或触发退款。
                try {
                    org.flashNight.arki.unit.Action.Huofeng.HuofengRunState.notifyPaidRevive(
                        authority,hero,huofengPaidEligible,authority.paidReviveSequence,huofengPaidWorld,huofengPaidEpoch);
                } catch (huofengNotifyError) {
                    trace("[Huofeng] paid revive committed; presentation deferred: "+huofengNotifyError);
                }
            }
            return {success:true, error:"", reviveCoins:reviveCoinCount()};
        }

        // 同步 respawn 未生效时返还本次扣除；不直接改 HP，避免制造第二复活语义。
        try {
            ItemUtil.singleAcquire("复活币", 1, {
                source:"player_revive", reason:"respawn_dispatch_rollback"
            });
        } catch (refundError) {
            // 同样按材料 before/after 判定退款是否真实落地。
        }
        var refundExact:Boolean = reviveCoinCount() == coinsBefore;
        failReviveLife(authority,huofengPaidWorld,hero);
        return {success:false, error:refundExact
            ? "respawn_dispatch_failed" : "respawn_dispatch_rollback_failed"};
    }

    private static function reviveContextCurrent(authority:Object,world:Object,hero:MovieClip):Boolean {
        return authority===getReviveAuthority()
            && world===org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld)
            && hero===TargetCacheManager.findHero();
    }

    private static function failReviveLife(authority:Object,world:Object,hero:MovieClip):Void {
        if (reviveContextCurrent(authority,world,hero)) org.flashNight.arki.scene.PlayerSceneLifecycle.retire("hero_dead");
        setReviveLife(authority,"dead");
    }

    /** 地图主动撤退只投影本轮资格；真正返回仍走 _root.返回基地 的冻结与落盘硬门。 */
    public static function getMapReturnBaseState():Object {
        var state:Object = {mode:"none", available:false,
            runId:_run == null ? "" : String(_run.runId),
            revision:_run == null ? 0 : Number(_run.revision)};
        if (_stageStartReservation != null) state.mode = "entering";
        else if (_returnAttempt != null || _root.场景转换中 === true) state.mode = "returning";
        else if (_run != null && _returnRequested && _root.当前为战斗地图 !== true) {
            if (_run.restoredSettlement === true && canRetryReturnBase()) {
                state.mode = "retry_return";
                state.available = typeof _root.返回基地 == "function";
            } else if (!isRunTerminal()) {
                state.mode = "settlement_pending";
                state.settlementDetail = settlementPendingDetail();
            }
        } else if (_run != null || _root.当前为战斗地图 === true) {
            state.mode = _run == null || _run.life == "dead" ? "return"
                : _returnRequested ? "retry_return"
                : _run.outcome == "victory" ? "victory"
                : _run.outcome == "active" || _run.outcome == "retreat" ? "retreat" : "return";
            state.available = typeof _root.返回基地 == "function";
        } else if (getSceneExitBlockReason() == "pending_stage_settlement") {
            state.mode = "settlement_pending";
            state.settlementDetail = settlementPendingDetail();
        }
        return state;
    }

    /**
     * web 可读的真实 pending 子状态：区分存档写入未确认 / 保存失败可重试 /
     * 持久记录无法恢复 / 可继续领取。纯只读，不触发任何写。
     */
    private static function settlementPendingDetail():String {
        if (org.flashNight.arki.item.RewardStashService.pendingOperationId() != "") {
            return "save_unknown";
        }
        if (_run == null) {
            return hasPersistedSettlementPending() ? "restore_failed" : "claimable";
        }
        if (getReturnFailureReason() == "save_failed") return "save_failed";
        return "claimable";
    }

    public static function requestReturnBaseLocal(source:String, plan:Object):Object {
        var retry:Boolean = canRetryReturnBase();
        if (_run == null || _returnAttempt != null
                || (_returnRequested && !retry) || (_returnFailure != null && !retry)
                || (_run.life != "dead" && _run.outcome == "active" && !retry)) {
            return {success:false, error:"return_base_unavailable"};
        }
        return invokeReturnBaseLocal(plan);
    }

    private static function invokeReturnBaseLocal(plan:Object):Object {
        if (typeof _root.返回基地 != "function") {
            return {success:false, error:"return_base_unavailable"};
        }
        try {
            var accepted = _root.返回基地(plan);
            if (accepted === false) return {success:false, error:getReturnFailureReason() || "return_base_failed"};
        } catch (returnError) {
            failReturnAttempt("return_base_failed");
            return {success:false, error:"return_base_failed"};
        }
        return {success:true, error:""};
    }

    // 持久化完成后再检查世界的普通对象身份，避免 AVM1 同路径 MovieClip 重定向。
    private static function returnContext():Object {
        return {run:_run, world:_root.gameworld, identity:org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld),
            owner:_root.存档系统, slot:_root.savePath, focus:_focusHandlingIntent};
    }

    private static function sameReturnWorld(attempt:Object):Boolean {
        return attempt != null && attempt.run === _run && attempt.world === _root.gameworld
            && attempt.identity === org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld)
            && attempt.owner === _root.存档系统 && attempt.slot === _root.savePath;
    }

    public static function isReturnSavePending():Boolean {
        return _returnAttempt != null && _returnAttempt.waiting === true;
    }

    private static function retryableSettlement():Boolean {
        return _run.settlement == "none" || _run.settlement == "prepared" || _run.settlement == "stashed"
            || (_run.restoredSettlement === true && _run.settlement == "rewards_pending");
    }

    /** 返回意图只受理一次，明确失败时才开放相同结算的重试。 */
    public static function beginReturnAttempt(plan:Object):Boolean {
        // 任务计划只随本次同步调用传递。普通返回和失败重试没有新计划。
        if (plan != undefined && (!canSelectReturn() || org.flashNight.arki.scene.StageReturnFlow.hasStoryReturn()
                || plan.frame == undefined || plan.frame == "")) return false;
        if (_run != null && _run.life == "reviving") return false;
        if (org.flashNight.arki.scene.StageReturnSelection.isOpen()
                || org.flashNight.arki.scene.StageReturnOptions.isBusy()
                || _returnAttempt != null || _stageStartReservation != null
                || _root.场景转换中 === true
                || (_returnRequested && !isRunTerminal() && !canRetryReturnBase())
                || (_returnFailure != null && !canRetryReturnBase())) return false;
        org.flashNight.arki.scene.PlayerSceneLifecycle.retire("return_started");
        _returnAttempt = returnContext();
        // 通过受理门才取得选路权。后续保存或淡出失败保留此计划供同次重试。
        if (plan != undefined) org.flashNight.arki.scene.StageReturnFlow.select(plan);
        _returnFailure = null;
        bumpRevision();
        pushState();
        return true;
    }

    public static function failReturnAttempt(reason:String):Boolean {
        if (reason != "settlement_prepare_failed" && reason != "save_failed"
                && reason != "transition_failed" && reason != "return_base_failed")
            reason = "return_base_failed";
        if (isReturnSavePending()) return false;
        if (_run != null && (_returnAttempt == null || sameReturnWorld(_returnAttempt)) && retryableSettlement()) {
            _returnFailure = returnContext();
            _returnFailure.reason = reason;
        }
        _returnAttempt = null;
        bumpRevision();
        pushState();
        return false;
    }

    public static function completeReturnAttempt():Void {
        if (isReturnSavePending()) return;
        _returnAttempt = null;
        _returnFailure = null;
    }

    public static function getReturnFailureReason():String {
        return sameReturnWorld(_returnFailure) ? String(_returnFailure.reason) : "";
    }

    public static function canRetryReturnBase():Boolean {
        return _run != null && _run.life != "reviving" && _returnAttempt == null && getReturnFailureReason() != ""
            && !_settlementStarted && _stageStartReservation == null && _root.场景转换中 !== true
            && retryableSettlement();
    }

    /** 旧入口只保留拒绝语义，不能把旧 Host 点击解释为新的自动选址。 */
    public static function requestReturnDeliverableLocal(source:String):Object {
        return {success:false, error:"explicit_return_selection_required"};
    }

    public static function getRunAuthority():Object { return _run; }

    /** 复活与火凤状态的地图权威；战报消费者仍只读 getRunAuthority。 */
    public static function getReviveAuthority():Object {
        if (_run!=null && !_returnRequested) return _run;
        if (_root.当前为战斗地图===true || _root.gameworld==undefined) return null;
        var world:Object=org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
        // 返回期间不能把尚未离开的死角色误认为基地内再次死亡。
        if (_returnRequested && _sceneReadyWorld!==world) return null;
        if (_sceneRevive==null || _sceneRevive.world!==world) {
            _sceneReviveSeq++;
            _sceneRevive={world:world,runId:"scene."+getTimer()+"."+_sceneReviveSeq,
                revision:1,life:"alive",paidReviveSequence:0,processedIntents:{}};
        }
        return _sceneRevive;
    }

    /** 到达后先呈现本轮战利品；暂存并关闭后可正常与当地 NPC 交互。 */
    public static function isNpcPresentationBlocked():Boolean {
        return _run != null && _returnRequested
            && (_run.settlement == "prepared" || _run.settlement == "web_active");
    }

    public static function canSelectReturn():Boolean {
        return _run != null && !_returnRequested && _returnAttempt == null
            && _returnFailure == null && _run.outcome == "victory"
            && _run.life == "alive" && _run.settlement == "none"
            && _stageStartReservation == null;
    }

    /** true 表示受理。只有已结清的同一轮才可继续转场，准备或核对中不会调用后继。 */
    public static function onReturnBaseStarted(ready:Function):Boolean {
        var attempt:Object = _returnAttempt;
        if (!sameReturnWorld(attempt) || _stageStartReservation != null || attempt.started === true
                || typeof ready != "function") return false;
        attempt.started = true;
        // 无关卡的普通地图、已结算后的返回和淡出失败重试无需再次生成奖励。
        if (_run == null || isRunTerminal()) return continueReturn(attempt,ready);
        if (_returnRequested && _run.restoredSettlement === true) return stashAfterArrival(attempt);
        attempt.ready = ready;
        if (_run.outcome == "active") {
            _run.outcome = _run.life == "dead" && org.flashNight.arki.scene.BookRunService.isBookStageContext() ? "failure" : "retreat";
            bumpRevision();
        }
        org.flashNight.arki.scene.BookRunService.finish(_run.outcome);
        if (!prepareSettlement()) {
            observeFocus("return_gate", _focusHandlingIntent, "prepare_failed");
            settlementDiag("return_gate", "result=prepare_failed"
                + " blocker=" + getSceneExitBlockReason());
            return failReturnAttempt("settlement_prepare_failed");
        }
        // 源 manifest 已冻结；暂存所有权与源 stashed 终态折入原返回保存屏障。
        if (stashPreparedRewards(attempt)) return true;
        observeFocus("return_gate", attempt.focus, "stash_failed");
        return failReturnAttempt("save_failed");
    }

    private static function continueReturn(attempt:Object, ready:Function):Boolean {
        if (_returnAttempt !== attempt || attempt.advanced === true) return false;
        if (!sameReturnWorld(attempt)) return failReturnAttempt("return_base_failed");
        attempt.advanced = true;
        try {
            if (ready.call(_root) === true) return true;
        } catch (error) {
            trace("[StageRunSession] return after settlement failed: " + error);
        }
        if (_returnAttempt === attempt) failReturnAttempt("return_base_failed");
        return false;
    }

    public static function isCurrentRewardStashed():Boolean {
        return _run != null && _run.settlement == "stashed";
    }

    private static function stashPreparedRewards(attempt:Object):Boolean {
        if (_run == null || _preparedInventory == null || _preparedReport == null
                || _returnAttempt !== attempt || !sameReturnWorld(attempt)
                || org.flashNight.arki.item.RewardStashService.pendingOperationId() != "") return false;
        var operationId:String = String(_run.settlementId) + ".stash";
        var detail:String = "settlementId=" + String(_run.settlementId);
        attempt.saveId = org.flashNight.neur.Server.SaveManager.getInstance().saveStatus().saveId;
        attempt.settlementId = _run.settlementId;
        attempt.operationId = operationId;
        attempt.delivery = {};
        var items:Array = [];
        var inventory:Object = _preparedInventory.toObject();
        for (var i:Number = 0; i < _preparedInventory.capacity; i++) {
            if (inventory[String(i)] != null) items.push(inventory[String(i)]);
        }
        detail += " items=" + items.length + " outcome=" + String(_run.outcome)
            + " configured=" + (_root.关卡可获得奖励品 instanceof Array ? _root.关卡可获得奖励品.length : 0)
            + " omitted=" + Number(_run.rewardRollOmissions);
        var context:Object = {source:"stage_settlement", reason:"stage_reward_stashed", inventoryReason:"stage_reward_acquired", operationId:operationId};
        // RewardStashService 在提交后投递资产事件，明确失败时还原玩家、任务和完整 ext。
        // prepared 对象始终停留在原 run 上，只有 done 才释放它并更新战报。
        if (!org.flashNight.arki.item.RewardStashService.begin(operationId, context, null, attempt, stashDone)) {
            settlementDiag("stash", detail + " result=begin_failed"
                + " error=" + safeText(org.flashNight.arki.item.RewardStashService.lastError, 96, "unknown"));
            return waitForStash(attempt);
        }
        try {
            var admitted:Boolean = _run.restoredSettlement === true
                ? org.flashNight.arki.item.RewardStashService.admitRestoredSettlement(items, context, attempt.delivery)
                : org.flashNight.arki.item.RewardStashService.admit(items, true, true, context, attempt.delivery);
            if (!admitted) {
                org.flashNight.arki.item.RewardStashService.cancel("invalid_stage_reward");
                settlementDiag("stash", detail + " result=admit_failed");
                return waitForStash(attempt);
            }
            var cleared:Object = clearPersistedSettlement(String(_run.settlementId), "stashed", null);
            if (cleared.success !== true) {
                org.flashNight.arki.item.RewardStashService.cancel("stage_source_conflict");
                settlementDiag("stash", detail + " result=clear_failed"
                    + " error=" + String(cleared.error));
                return waitForStash(attempt);
            }
            if (_run.outcome == "victory")
                org.flashNight.arki.stageSelect.StageClearHistory.settle(String(_run.stageName), String(_run.difficulty));
            org.flashNight.arki.item.RewardStashService.end(
                "stage.stash.v2|" + String(_run.settlementId),
                {success:true, kind:"stage_stash", settlementId:String(_run.settlementId)}, "stage.return_base");
            waitForStash(attempt);
            settlementDiag("stash", detail + " result=" + (attempt.waiting ? "pending" : "not_committed"));
            return attempt.waiting;
        } catch (stashError) {
            org.flashNight.arki.item.RewardStashService.cancel("stage_stash_failed");
            settlementDiag("stash", detail + " result=exception"
                + " error=" + safeText(String(stashError), 96, "throw"));
            return waitForStash(attempt);
        }
    }

    private static function waitForStash(attempt:Object):Boolean {
        attempt.waiting = org.flashNight.arki.item.RewardStashService.hasPendingCompletion(attempt);
        return attempt.waiting;
    }

    private static function stashDone(status:String, proof:Object, attempt:Object):Void {
        if (attempt == null || _returnAttempt !== attempt || attempt.waiting !== true
                || _run == null || attempt.run !== _run || attempt.settlementId !== _run.settlementId
                || proof == null || proof.slot !== attempt.slot || proof.saveId !== attempt.saveId
                || proof.operationId !== attempt.operationId || proof.attempt !== 1
                || (status != "confirmed" && status != "not_committed")) return;
        attempt.waiting = false;
        var current:Boolean = sameReturnWorld(attempt);
        settlementDiag("stash", "settlementId=" + attempt.settlementId
            + " result=" + (status == "confirmed" ? "committed" : "not_committed"));
        if (status == "not_committed") {
            failReturnAttempt("save_failed");
            if (current && typeof _root.发布消息 == "function")
                _root.发布消息(_root.获得翻译("关卡结算未保存，请重试返回基地。"));
            return;
        }
        // PAT 已完成，报告此时才能看到本次真正交付的资产。
        _run.rewardDelivery = attempt.delivery;
        _run.settlement = "stashed";
        _run.remainingRewards = 0;
        _preparedInventory = null;
        _returnRequested = true;
        try {
            var report:Object = buildReport();
            _preparedReport.totalItemGains = report.totalItemGains;
            _preparedReport.totalItemLosses = report.totalItemLosses;
            _preparedReport.omittedItemFlowTypes = report.omittedItemFlowTypes;
            _preparedReport.itemFlows = report.itemFlows;
        } catch (projectionError) {
            trace("[StageRunSession] committed report projection failed: " + projectionError);
        }
        if (!current) { completeReturnAttempt(); return; }
        if (attempt.arrived === true) {
            completeReturnAttempt();
            bumpRevision();
            pushState();
            presentArrivedReport();
            return;
        }
        if (focusObservationActive()) {
            _focusReturnIntent = attempt.focus;
            _focusReturnRun = String(_run.runId);
            _focusSceneSeen = false;
            observeFocus("return_gate", _focusReturnIntent, "durable");
        }
        bumpRevision();
        pushState();
        continueReturn(attempt,attempt.ready);
    }

    public static function prepareSettlement():Boolean {
        if (isCurrentRewardStashed()) return true;
        if (_preparedInventory != null && _preparedReport != null) {
            var repersist:Object = persistPreparedSettlement();
            if (repersist == null || repersist.success !== true) {
                settlementDiag("prepare", "result=repersist_failed"
                    + " error=" + (repersist == null ? "null" : String(repersist.error))
                    + " settlementId=" + getCurrentSettlementId());
                return false;
            }
            return true;
        }
        if (_run == null) return false;
        // 任意无法解释的持久化结算都必须先恢复/修复，绝不能重新 roll 后覆盖。
        if (hasPersistedSettlementPending()) {
            settlementDiag("prepare", "result=pending_blocks_reroll"
                + " pendingId=" + pendingStoreIdentity().id);
            return false;
        }
        if (_run.outcome == "active") {
            _run.outcome = _run.life == "dead" ? "failure" : "retreat";
            bumpRevision();
        }

        var rolled:Object = materializeRewards(_run.outcome == "victory"
            ? _root.关卡可获得奖励品 : []);
        if (rolled == null || rolled.inventory == null) {
            settlementDiag("prepare", "result=materialize_failed"
                + " runId=" + String(_run.runId));
            return false;
        }
        _run.rewardRollOmissions = Number(rolled.omissions);
        _run.remainingRewards = Number(rolled.inventory.size());
        _run.settlement = "prepared";
        _preparedInventory = rolled.inventory;
        _preparedReport = buildReport();
        bumpRevision();
        var persisted:Object = persistPreparedSettlement();
        if (persisted == null || persisted.success !== true) {
            settlementDiag("prepare", "result=persist_failed"
                + " error=" + (persisted == null ? "null" : String(persisted.error))
                + " settlementId=" + getCurrentSettlementId());
            return false;
        }
        pushState();
        return true;
    }

    /** 基地人物真正加载完成后才打开 Web；转场和 gameworld cleanup 阶段没有 Web lease。 */
    public static function onSceneReady(world:Object, arrivalToken:String, readyIdentity:Object):Void {
        var arrived:Boolean = org.flashNight.arki.scene.StageReturnFlow.confirmArrival(world, arrivalToken, readyIdentity);
        if (world != undefined && _returnRequested && _preparedInventory != null
                && typeof _root.服务器.发布服务器消息 == "function") {
            _root.服务器.发布服务器消息("[StageReturn] arrival=" + (arrived ? "confirmed" : "rejected")
                + " scene=" + world.场景名 + " token=" + arrivalToken
                + " identity=" + (readyIdentity != undefined));
        }
        if (!arrived) return;
        _sceneReadyWorld=org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
        // 新地图发 alive 清除旧死亡投影；复活成功后原任务提示自然重新取得显示权。
        pushState();
        if (focusObservationActive() && !_focusSceneSeen && _focusReturnRun != ""
                && _run != null && _focusReturnRun == _run.runId) {
            _focusSceneSeen = true;
            observeFocus("scene_ready_enter", _focusReturnIntent,
                "battle_" + String(_root.当前为战斗地图 === true));
        }
        if (_run == null || !_returnRequested || _preparedReport == null || _root.当前为战斗地图 === true) return;
        if (isReturnSavePending() || _returnFailure != null) return;
        completeReturnAttempt();
        if (_settlementStarted) return;
        observeFocus("scene_ready_eligible", _focusReturnIntent, "begin_settlement");
        // 旧档 partial settlement 从 remaining inventory 转入；已经领取的条目不再入账。
        if (!isCurrentRewardStashed()) {
            _returnAttempt = returnContext();
            stashAfterArrival(_returnAttempt);
            return;
        }
        presentArrivedReport();
    }

    private static function stashAfterArrival(attempt:Object):Boolean {
        attempt.arrived = true;
        if (stashPreparedRewards(attempt)) return true;
        settlementDiag("arrival", "result=stash_blocked settlementId=" + getCurrentSettlementId()
            + " blocker=" + getSceneExitBlockReason() + " owner=" + getObservationOwner());
        return failReturnAttempt("save_failed");
    }

    private static function presentArrivedReport():Void {
        if (_settlementStarted || _root.当前为战斗地图 === true || !isCurrentRewardStashed()) return;
        // 报告开窗会暂停/隐藏世界，不能抢在 Web 揭幕所需的目标捕获帧之前。
        // 保留未呈现报告状态，让自动帮助继续等待；不重随机或重放已提交奖励。
        if (org.flashNight.arki.ui.SceneTransitionService.isPresentationPending()) {
            observeFocus("scene_ready_result", _focusReturnIntent, "curtain_pending");
            return;
        }
        openStashedReport();
    }

    /** 返回期间只读投影已经提交的同一份战报；不提前建立 loot 或暂停租约。 */
    public static function parallelReturnReport(token:String):Object {
        if (_run == null || !_returnRequested || _preparedReport == null
                || _settlementStarted && !LootContainerService.hasActiveStashedReport(String(_run.runId))
                || !isCurrentRewardStashed()
                || !org.flashNight.arki.scene.StageReturnFlow.isReturnTransition(token,_run)) return null;
        return buildStashedReport();
    }

    /** 关闭只读战报只消费呈现，不重放返回、暂存或到达确认。 */
    public static function parallelReportHandoffState(runId:String):String {
        if (_run == null || String(_run.runId) !== runId || !_returnRequested || !isCurrentRewardStashed()) return "pending";
        // beginStageSettlement 拒绝前尚未申请任何窗口；其它 Loot 的锁不属于本次开窗结果。
        if (!_settlementStarted) return "rejected";
        return org.flashNight.arki.item.LootContainerService.parallelReportHandoffState(runId);
    }

    public static function dismissParallelReport(runId:String):Boolean {
        if (_run == null || String(_run.runId) !== runId || !_returnRequested
                || _preparedReport == null || !isCurrentRewardStashed()) return false;
        if (_settlementStarted && !LootContainerService.canDismissStashedReport(runId)) return false;
        _settlementStarted = true;
        bumpRevision(); pushState();
        return true;
    }

    /** 奖励已暂存且 exact 返回 token 成立后接通；场景就绪独立验证，不在此暂停加载。 */
    public static function openParallelReport(runId:String, world:Object, readyIdentity:Object, returnToken:String):Boolean {
        var early:Boolean = org.flashNight.arki.scene.StageReturnFlow.isReturnTransition(returnToken,_run);
        if (_run == null || String(_run.runId) !== runId || !_returnRequested
                || _preparedReport == null || !isCurrentRewardStashed()
                || !early && (_root.当前为战斗地图 === true || world !== _root.gameworld
                || readyIdentity !== _root.gameworld.__stageReturnWorldIdentity
                || !org.flashNight.arki.scene.StageReturnFlow.confirmArrival(world,"",readyIdentity))) return false;
        if (_settlementStarted) {
            var resumed:Object = LootContainerService.resumeStageSettlement();
            return resumed != null && resumed.success === true;
        }
        return openStashedReport();
    }

    public static function ownsParallelReport(runId:String):Boolean {
        return _run != null && String(_run.runId) === runId && _returnRequested
            && _settlementStarted && isCurrentRewardStashed();
    }

    private static function buildStashedReport():Object {
        var report:Object = clonePlainValue(_preparedReport, 0);
        report.rewardStashed = true;
        if (_run.rewardDelivery != null) report.rewardDelivery = clonePlainValue(_run.rewardDelivery, 0);
        return report;
    }

    private static function openStashedReport():Boolean {
        var begun:Object = LootContainerService.beginStageSettlement(
            new ArrayInventory({}, 8), buildStashedReport());
        if (begun == null || begun.success !== true) {
            observeFocus("scene_ready_result", _focusReturnIntent, "rewards_pending");
            // 报告打开失败不撤销已经保存的物资，也不占下一次关卡准入。
            settlementDiag("report", "result=begin_failed"
                + " error=" + (begun == null ? "null"
                    : safeText(String(begun.error), 64, "unknown"))
                + " settlementId=" + getCurrentSettlementId()
                + " blocker=" + getSceneExitBlockReason()
                + " owner=" + getObservationOwner());
            bumpRevision();
            pushState();
            return false;
        }
        observeFocus("scene_ready_result", _focusReturnIntent, "web_active");
        settlementDiag("report", "result=opened"
            + " settlementId=" + getCurrentSettlementId()
            + " blocker=" + getSceneExitBlockReason());
        _settlementStarted = true;
        _run.settlement = "stashed";
        _run.remainingRewards = 0;
        bumpRevision();
        pushState();
        return LootContainerService.requestOpenPanel();
    }

    /** LootContainerService 的唯一回告；普通关闭保留奖励并显式暴露“继续领取”。 */
    public static function onSettlementState(state:String, remaining:Number):Void {
        if (_run == null || isCurrentRewardStashed()) return;
        var settlement:String;
        if (state == "LOOT_ACTIVE") settlement = "web_active";
        else if (state == "LOOT_SUSPENDED") settlement = "rewards_pending";
        else if (state == "CONSUMED") settlement = "claimed";
        else if (state == "ABANDONED") settlement = "abandoned";
        else if (state == "EXPIRED") settlement = "error";
        else return;
        if ((settlement == "claimed" || settlement == "abandoned" || settlement == "stashed" || settlement == "error")
                && _run.settlementId != undefined && String(_run.settlementId) != "") {
            // Loot 正常路径会先携 exact receipt 清理并 flush；本调用于是幂等命中 marker。
            // 旧/本地调用若尚未清理，也至少在释放内存 authority 前写 terminal marker。
            var cleared:Object = clearPersistedSettlement(
                String(_run.settlementId), settlement, null);
            if (cleared == null || cleared.success !== true) {
                settlementDiag("terminal", "state=" + settlement
                    + " settlementId=" + getCurrentSettlementId()
                    + " result=cleanup_failed"
                    + " error=" + (cleared == null ? "null" : String(cleared.error)));
                trace("[StageRunSession] persisted settlement terminal cleanup failed");
                return;
            }
            settlementDiag("terminal", "state=" + settlement
                + " settlementId=" + getCurrentSettlementId()
                + " result=cleared"
                + " remaining=" + safeWhole(remaining, 0, MAX_REWARD_SLOTS, 0));
        }
        _run.settlement = settlement;
        completeReturnAttempt();
        _run.remainingRewards = safeWhole(remaining, 0, MAX_REWARD_SLOTS, 0);
        bumpRevision();
        pushState();
        if (settlement == "claimed" || settlement == "abandoned" || settlement == "stashed" || settlement == "error") {
            _preparedInventory = null;
            _preparedReport = null;
            // 奖励终态仅终结奖励；目的地在返回前已由玩家选择。
        }
    }

    /**
     * 把已经 materialize 的同一份奖励写进存档扩展域。这里只写 _saveExt 并标脏；
     * 调用方收到对应快照的 confirmed 回执后才能确认已保存。
     */
    public static function persistPreparedSettlement():Object {
        if (_run == null || _preparedInventory == null || _preparedReport == null) {
            return settlementFailure("settlement_not_prepared");
        }
        var serialized:Object = serializeSettlementInventory(_preparedInventory);
        if (serialized == null || serialized.success !== true) {
            return settlementFailure("invalid_prepared_inventory");
        }
        var report:Object = normalizePersistedReport(_preparedReport);
        if (report == null) return settlementFailure("invalid_prepared_report");

        var inspected:Object = inspectSettlementStore();
        if (inspected.success !== true) return inspected;
        var store:Object = inspected.store;
        if (store == null) store = {v:SETTLEMENT_STORE_VERSION, nextSeq:1};
        var existing:Object = store.pending;
        if (existing !== undefined && existing !== null) {
            var decoded:Object = decodePendingSettlement(existing);
            if (decoded == null) return settlementFailure("malformed_persisted_settlement");
            if (String(existing.runId) !== String(_run.runId)
                    || !sameManifest(existing.manifest, serialized.manifest)
                    || !samePlainValue(existing.report, report, 0)) {
                return settlementFailure("pending_settlement_conflict");
            }
            if (_run.settlementId != undefined && String(_run.settlementId) != ""
                    && String(_run.settlementId) !== String(existing.settlementId)) {
                return settlementFailure("pending_settlement_conflict");
            }
            _run.settlementId = String(existing.settlementId);
            if (existing.deliverAfterSettlement !== false) {
                var updated:Object = clonePlainValue(existing, 0);
                updated.deliverAfterSettlement = false;
                var replacementStore:Object = cloneStoreWithPending(store, updated);
                var updatedWrite:Object = writeSettlementStore(replacementStore);
                if (updatedWrite.success !== true) return updatedWrite;
            }
            return {
                success:true, error:"", duplicate:true,
                settlementId:String(existing.settlementId)
            };
        }

        var nextSeq:Number = Number(store.nextSeq);
        if (!isWhole(nextSeq) || nextSeq < 1 || nextSeq >= MAX_SAFE_INTEGER) {
            return settlementFailure("settlement_sequence_exhausted");
        }
        var settlementId:String = "stage.settlement." + nextSeq;
        var pending:Object = {
            v:SETTLEMENT_RECORD_VERSION,
            settlementId:settlementId,
            runId:String(_run.runId),
            runRevision:Number(_run.revision),
            state:"prepared",
            outcome:String(_run.outcome),
            life:String(_run.life),
            capacity:Number(serialized.capacity),
            report:report,
            manifest:serialized.manifest,
            remainingManifest:clonePlainValue(serialized.manifest, 0),
            remainingCount:Number(serialized.manifest.length),
            receipts:[],
            deliverAfterSettlement:false
        };
        var replacement:Object = {
            v:SETTLEMENT_STORE_VERSION,
            nextSeq:nextSeq + 1,
            pending:pending
        };
        if (store.lastTerminal !== undefined && store.lastTerminal !== null) {
            replacement.lastTerminal = clonePlainValue(store.lastTerminal, 0);
        }
        var written:Object = writeSettlementStore(replacement);
        if (written.success !== true) return written;
        _run.settlementId = settlementId;
        return {success:true, error:"", duplicate:false, settlementId:settlementId};
    }

    /**
     * 每次领取资产提交后，把权威 remaining inventory 与 operation receipt 一并写入 ext。
     * 同 operationId + 同结果是幂等成功；同 id 不同结果 fail closed。
     */
    public static function recordSettlementProgress(settlementId:String,
            operationId:String, remainingInventory:ArrayInventory, receipt:Object):Object {
        if (!isSafeToken(String(settlementId), 96)
                || !isSafeToken(String(operationId), 96)
                || remainingInventory == null) {
            return settlementFailure("invalid_settlement_progress");
        }
        var inspected:Object = inspectSettlementStore();
        if (inspected.success !== true) return inspected;
        var store:Object = inspected.store;
        if (store == null || store.pending === undefined || store.pending === null) {
            return settlementFailure("no_pending_settlement");
        }
        var decoded:Object = decodePendingSettlement(store.pending);
        if (decoded == null) return settlementFailure("malformed_persisted_settlement");
        if (String(store.pending.settlementId) !== String(settlementId)) {
            return settlementFailure("settlement_id_mismatch");
        }

        var serialized:Object = serializeSettlementInventory(remainingInventory);
        if (serialized == null || serialized.success !== true
                || Number(serialized.capacity) != Number(store.pending.capacity)
                || !isManifestSubset(serialized.manifest, store.pending.manifest)) {
            return settlementFailure("invalid_remaining_inventory");
        }
        var normalizedReceipt:Object = normalizeProgressReceipt(
            operationId, receipt, Number(serialized.manifest.length));
        if (normalizedReceipt == null) return settlementFailure("invalid_claim_receipt");

        var receipts:Array = store.pending.receipts;
        for (var i:Number = 0; i < receipts.length; i++) {
            if (String(receipts[i].operationId) !== String(operationId)) continue;
            if (!samePlainValue(receipts[i], normalizedReceipt, 0)
                    || !sameManifest(store.pending.remainingManifest,
                        serialized.manifest)) {
                return settlementFailure("operation_conflict");
            }
            return {
                success:true, error:"", duplicate:true,
                settlementId:String(settlementId), remainingCount:serialized.manifest.length
            };
        }
        var appliedCount:Number = normalizedReceipt.kind == "claim"
            ? 1 : Number(normalizedReceipt.appliedCount);
        if (!isWhole(appliedCount) || appliedCount < 1
                || appliedCount > MAX_REWARD_SLOTS
                || !isManifestSubset(serialized.manifest, decoded.remainingManifest)
                || Number(serialized.manifest.length)
                    != Number(decoded.remainingManifest.length) - appliedCount) {
            return settlementFailure("invalid_remaining_inventory");
        }
        if (receipts.length >= MAX_SETTLEMENT_RECEIPTS) {
            return settlementFailure("settlement_receipt_capacity");
        }

        var pending:Object = clonePlainValue(store.pending, 0);
        pending.remainingManifest = serialized.manifest;
        pending.remainingCount = Number(serialized.manifest.length);
        pending.receipts.push(normalizedReceipt);
        if (_run != null && String(_run.settlementId) === String(settlementId)
                && (_run.settlement == "prepared" || _run.settlement == "web_active"
                    || _run.settlement == "rewards_pending")) {
            pending.state = String(_run.settlement);
        }
        var replacement:Object = cloneStoreWithPending(store, pending);
        var written:Object = writeSettlementStore(replacement);
        if (written.success !== true) return written;
        if (_run != null && String(_run.settlementId) === String(settlementId)) {
            _preparedInventory = remainingInventory;
            _run.remainingRewards = Number(serialized.manifest.length);
        }
        return {
            success:true, error:"", duplicate:false,
            settlementId:String(settlementId), remainingCount:serialized.manifest.length
        };
    }

    /** 返回 ext 中某个领取操作的持久化幂等 receipt；不泄露可变存档引用。 */
    public static function getPersistedSettlementReceipt(
            settlementId:String, operationId:String):Object {
        var inspected:Object = inspectSettlementStore();
        if (inspected.success !== true) return inspected;
        var store:Object = inspected.store;
        if (store == null || store.pending === undefined || store.pending === null) {
            return settlementFailure("no_pending_settlement");
        }
        if (decodePendingSettlement(store.pending) == null) {
            return settlementFailure("malformed_persisted_settlement");
        }
        if (String(store.pending.settlementId) !== String(settlementId)
                || !isSafeToken(String(operationId), 96)) {
            return settlementFailure("settlement_id_mismatch");
        }
        var receipts:Array = store.pending.receipts;
        for (var i:Number = 0; i < receipts.length; i++) {
            if (String(receipts[i].operationId) === String(operationId)) {
                return {success:true, error:"", found:true,
                    receipt:clonePlainValue(receipts[i], 0)};
            }
        }
        return {success:true, error:"", found:false, receipt:null};
    }

    /** 重启后的 Loot authority 可一次读取全部有界 receipts 来重建幂等 journal。 */
    public static function getPersistedSettlementReceipts(settlementId:String):Object {
        var inspected:Object = inspectSettlementStore();
        if (inspected.success !== true) return inspected;
        var store:Object = inspected.store;
        if (store == null || store.pending === undefined || store.pending === null) {
            return settlementFailure("no_pending_settlement");
        }
        var decoded:Object = decodePendingSettlement(store.pending);
        if (decoded == null) return settlementFailure("malformed_persisted_settlement");
        if (String(store.pending.settlementId) !== String(settlementId)) {
            return settlementFailure("settlement_id_mismatch");
        }
        return {success:true, error:"",
            originalCount:Number(decoded.manifest.length),
            remainingCount:Number(decoded.remainingManifest.length),
            receipts:clonePlainValue(decoded.receipts, 0)};
    }

    /**
     * 终态只清 pending 并保留一个有界 terminal marker；仍不自行 flush。
     * 这让资产写与 pending 清理由 SaveManager 的同一次 durable commit 覆盖。
     */
    public static function clearPersistedSettlement(settlementId:String,
            terminalState:String, receipt:Object):Object {
        if (!isSafeToken(String(settlementId), 96)
                || (terminalState != "claimed" && terminalState != "abandoned"
                    && terminalState != "stashed" && terminalState != "error")) {
            return settlementFailure("invalid_terminal_settlement");
        }
        var inspected:Object = inspectSettlementStore();
        if (inspected.success !== true) return inspected;
        var store:Object = inspected.store;
        if (store == null) return settlementFailure("no_pending_settlement");
        if (store.pending === undefined || store.pending === null) {
            var prior:Object = store.lastTerminal;
            if (prior != null && String(prior.settlementId) === String(settlementId)
                    && String(prior.terminalState) === String(terminalState)) {
                return {success:true, error:"", duplicate:true,
                    settlementId:String(settlementId)};
            }
            return settlementFailure("no_pending_settlement");
        }
        if (decodePendingSettlement(store.pending) == null) {
            return settlementFailure("malformed_persisted_settlement");
        }
        if (String(store.pending.settlementId) !== String(settlementId)) {
            return settlementFailure("settlement_id_mismatch");
        }
        var terminalReceipt:Object = normalizeTerminalReceipt(receipt, terminalState);
        if (terminalReceipt == null) return settlementFailure("invalid_terminal_receipt");
        var marker:Object = {
            v:1,
            settlementId:String(settlementId),
            terminalState:String(terminalState),
            receipt:terminalReceipt
        };
        var replacement:Object = {
            v:SETTLEMENT_STORE_VERSION,
            nextSeq:Number(store.nextSeq),
            lastTerminal:marker
        };
        var written:Object = writeSettlementStore(replacement);
        if (written.success !== true) return written;
        return {success:true, error:"", duplicate:false,
            settlementId:String(settlementId)};
    }

    /**
     * SaveManager 完成 ext 读入后调用。它从 remainingManifest 重建真实 BaseItem/
     * ArrayInventory，并把进程态 Web authority 规范化为可恢复的 rewards_pending。
     */
    public static function restorePendingSettlement():Object {
        var inspected:Object = inspectSettlementStore();
        if (inspected.success !== true) {
            settlementDiag("restore", "result=inspect_failed"
                + " error=" + String(inspected.error)
                + " blocker=" + getSceneExitBlockReason());
            return inspected;
        }
        var store:Object = inspected.store;
        var pending:Object = store == null ? null : store.pending;
        if (pending === undefined || pending === null) {
            settlementDiag("restore", "result=absent"
                + " blocker=" + getSceneExitBlockReason());
            return {success:true, error:"", restored:false};
        }
        var pendingId:String = safeText(String(pending.settlementId), 96, "");
        var decodeDiag:Object = {};
        var decoded:Object = decodePendingSettlement(pending, decodeDiag);
        if (decoded == null) {
            var failed:Object = settlementFailure("malformed_persisted_settlement");
            failed.settlementId = pendingId;
            failed.runId = safeText(String(pending.runId), 96, "");
            failed.reason = (decodeDiag.reason == undefined || decodeDiag.reason == "")
                ? "record_unknown" : String(decodeDiag.reason);
            failed.remaining = diagCount(pending.remainingCount);
            settlementDiag("restore", "result=decode_failed"
                + " reason=" + failed.reason
                + " index=" + (decodeDiag.index == undefined ? -1 : Number(decodeDiag.index))
                + " settlementId=" + failed.settlementId
                + " runId=" + failed.runId
                + " remaining=" + failed.remaining
                + " blocker=" + getSceneExitBlockReason());
            return failed;
        }
        if (_run != null || _preparedInventory != null || _preparedReport != null) {
            if (_run != null
                    && String(_run.settlementId) === String(pending.settlementId)
                    && _preparedInventory != null && _preparedReport != null) {
                settlementDiag("restore", "result=duplicate"
                    + " settlementId=" + pendingId);
                return {success:true, error:"", restored:false, duplicate:true,
                    settlementId:String(pending.settlementId)};
            }
            var busy:Object = settlementFailure("settlement_authority_busy");
            busy.settlementId = pendingId;
            settlementDiag("restore", "result=busy"
                + " settlementId=" + pendingId
                + " blocker=" + getSceneExitBlockReason());
            return busy;
        }

        var report:Object = decoded.report;
        var revision:Number = Number(pending.runRevision);
        if (revision >= MAX_SAFE_INTEGER) revision = MAX_SAFE_INTEGER - 1;
        _run = {
            v:1,
            runId:String(pending.runId),
            revision:revision + 1,
            stageName:String(report.stageName),
            difficulty:String(report.difficulty),
            outcome:String(pending.outcome),
            life:String(pending.life),
            activeFrames:Number(report.activeFrames),
            reportVersion:Number(report.v),
            totalKills:Number(report.totalKills),
            individualKillRecords:0,
            groupedKillRecords:0,
            omittedIndividualKills:Number(report.omittedIndividualKills || 0),
            totalAllyDowns:Number(report.totalAllyDowns || 0),
            totalAllyLosses:Number(report.totalAllyLosses || 0),
            heroDowns:Number(report.heroDowns || 0),
            omittedAllies:Number(report.omittedAllies || 0),
            allies:report.v == 2 ? clonePlainValue(report.allies, 0) : [],
            kills:clonePlainValue(report.kills, 0),
            killsByKey:{},
            omittedKillTypes:Number(report.omittedKillTypes),
            omittedKillKeys:{},
            totalItemGains:Number(report.totalItemGains),
            totalItemLosses:Number(report.totalItemLosses),
            itemFlows:clonePlainValue(report.itemFlows, 0),
            itemFlowsByKey:{},
            omittedItemFlowTypes:Number(report.omittedItemFlowTypes),
            omittedItemFlowKeys:{},
            rewardRollOmissions:Number(report.rewardRollOmissions),
            restoredSettlement:true,
            settlement:"rewards_pending",
            settlementId:String(pending.settlementId),
            remainingRewards:Number(pending.remainingCount)
        };
        _processedIntents = {};
        _preparedInventory = decoded.remainingInventory;
        _preparedReport = report;
        _settlementStarted = false;
        _returnRequested = true;
        _deliverAfterSettlement = false;
        org.flashNight.arki.scene.StageReturnFlow.restorePending();
        _stageStartReservation = null;
        pushState();
        settlementDiag("restore", "result=restored"
            + " settlementId=" + String(pending.settlementId)
            + " runId=" + String(pending.runId)
            + " state=" + String(pending.state)
            + " remaining=" + Number(pending.remainingCount)
            + " receipts=" + Number(pending.receipts.length)
            + " blocker=" + getSceneExitBlockReason());
        return {
            success:true, error:"", restored:true,
            settlementId:String(pending.settlementId),
            remainingCount:Number(pending.remainingCount),
            receiptCount:Number(pending.receipts.length)
        };
    }

    /** 降级/畸形 store 也算未知 pending，保证旧构建不会覆盖未来权威。 */
    public static function hasPersistedSettlementPending():Boolean {
        var ext:Object = _root._saveExt;
        if (ext === undefined || ext === null) return false;
        if (typeof ext != "object" || ext instanceof Array) return true;
        if (ext.stageSettlement === undefined || ext.stageSettlement === null) return false;
        var inspected:Object = inspectSettlementStore();
        if (inspected.success !== true) return true;
        return inspected.store != null && inspected.store.pending !== undefined
            && inspected.store.pending !== null;
    }

    /** Loot authority 建立/恢复时读取当前稳定 identity；空串表示无可绑定结算。 */
    public static function getCurrentSettlementId():String {
        if (_run == null || _run.settlementId == undefined) return "";
        var settlementId:String = String(_run.settlementId);
        return isSafeToken(settlementId, 96) ? settlementId : "";
    }

    /** 仅继续本轮明确确认的返回；奖励关闭没有导航语义。 */
    public static function onWebPanelClosed():Void {
        org.flashNight.arki.scene.StageReturnSelection.onPanelClosed();
    }

    private static function handleAction(params:Object):Void {
        var valid:Boolean = validateLegacyAction(params);
        var authority:Object=getReviveAuthority();
        if (authority!=null && authority!==_run && authority.life!="alive") {
            if (!valid || params.intent!=="revive" || params.runId!==authority.runId
                    || Number(params.expectedRevision)!=Number(authority.revision)) {pushState();return;}
            var sceneKey:String="$"+String(params.intentId);
            if (authority.processedIntents[sceneKey]===true) {pushState();return;}
            authority.processedIntents[sceneKey]=true;
            requestReviveLocal("scene_outcome");
            return;
        }
        var rejection:String = !valid ? "schema" : _run == null ? "no_run"
            : params.runId !== _run.runId ? "run_mismatch"
            : Number(params.expectedRevision) != Number(_run.revision) ? "revision_mismatch" : "";
        if (rejection != "") {
            observeFocus("action_reject", valid ? String(params.intentId) : "", rejection);
            pushState();
            return;
        }
        var intentId:String = String(params.intentId);
        var journalKey:String = "$" + intentId;
        if (_processedIntents[journalKey] === true) {
            observeFocus("action_reject", intentId, "duplicate");
            pushState();
            return;
        }
        _processedIntents[journalKey] = true;
        if (focusObservationActive()) _focusHandlingIntent = intentId;
        // 在调用可能切帧的业务函数之前固定关联，不能依赖转场后当前帧继续执行。
        observeFocus("action_accept", intentId, String(params.intent));
        var localResult:Object = null;
        if (params.intent === "revive") {
            localResult = requestReviveLocal("stage_outcome");
        } else if (params.intent === "return_base") {
            localResult = requestReturnBaseLocal("stage_outcome");
        } else if (params.intent === "confirm_return") {
            localResult = org.flashNight.arki.scene.StageReturnOptions.confirm(params.choicesToken, params.choiceId);
        } else if (params.intent === "refresh_return") {
            localResult = org.flashNight.arki.scene.StageReturnOptions.retry();
        } else if (params.intent === "select_return") {
            localResult = org.flashNight.arki.scene.StageReturnSelection.open();
        } else if (params.intent === "resume_rewards") {
            if (_run.settlement == "rewards_pending") {
                if (_settlementStarted) LootContainerService.resumeStageSettlement();
                else onSceneReady();
            }
        }
        observeFocus("action_local_result", intentId, localResult == null ? "no_return_value"
            : localResult.success === true ? "accepted" : String(localResult.error));
        _focusHandlingIntent = "";
    }

    private static function handleObserve(params:Object):Void {
        if (params == null) return;
        var rolling:Boolean = params.v === 2 && params.mode === "rolling";
        if (!hasOnlyKeys(params, rolling ? ["task", "action", "v", "session", "mode"] : ["task", "action", "v", "session"])
                || params.task !== "cmd" || params.action !== "stageOutcomeObserve"
                || (params.v !== 1 && !rolling) || typeof params.session != "string"
                || !isSafeToken(params.session, 96)) return;
        if (_focusSession == params.session) return; // ready/sync 重复回调不能延长或清零预算。
        _focusSession = params.session;
        _focusUntil = getTimer() + 1800000;
        _focusCount = 0;
        _focusRolling = rolling;
        _focusInputAt = _focusMovementAt = -1000;
        _focusInputKey = "";
        _focusInputSkipped = 0;
        _focusHandlingIntent = _focusReturnIntent = _focusReturnRun = "";
        observeFocus("observe_ready", "", rolling ? "rolling_host_retention" : "bounded_512_30min");
    }

    private static function focusObservationActive():Boolean {
        return _focusSession != "" && (_focusRolling || (_focusCount < 512 && getTimer() < _focusUntil));
    }

    // 移动执行层独立节流，不能把按键采样的上行意图冒充位移成功。
    public static function observeMovementDecision(unit:Object, allowed:Boolean, reason:String):Void {
        if (!focusObservationActive() || getTimer() - _focusMovementAt < 250) return;
        if (unit != org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager.findHero()) return;
        _focusMovementAt = getTimer();
        observeFocus("movement_decision", "", "upIntent=" + (unit.上行 === true)
            + " upAllowed=" + allowed + " reason=" + reason
            + " frame=" + Number(_root.帧计时器.当前帧数)
            + " hero=" + safeText(String(unit._name), 64, "unknown")
            + " x=" + Number(unit._x) + " z=" + Number(unit.Z轴坐标));
    }

    // 最多 4Hz，状态不变时 1Hz 心跳；只观察游戏方向键和角色状态，不采聊天内容。
    public static function observeInputState(unit:Object, mask:Number):Void {
        if (!focusObservationActive()) return;
        var now:Number = getTimer();
        if (now - _focusInputAt < 250) { _focusInputSkipped++; return; }
        var fields:String = "sampleEnabled=" + (_root.暂停 !== true)
            + " heroPresent=" + (unit != null)
            + " hero=" + (unit == null ? "none" : safeText(String(unit._name), 64, "unknown"))
            + " upKey=" + (unit == null ? -1 : Number(unit.上键))
            + " rawW=" + Key.isDown(87)
            + " rawUp=" + (unit != null && Key.isDown(unit.上键))
            + " directionMask=" + (isNaN(mask) || mask < 0 ? -1 : mask & 15)
            + " upIntent=" + (unit != null && unit.上行 === true)
            + " paused=" + (_root.暂停 === true)
            + " downed=" + (unit != null && unit.倒地 === true)
            + " killed=" + (unit != null && unit._killed === true)
            + " hp=" + (unit == null ? -1 : Number(unit.hp))
            + " x=" + (unit == null ? 0 : Number(unit._x))
            + " z=" + (unit == null ? 0 : Number(unit.Z轴坐标));
        if (fields == _focusInputKey && now - _focusInputAt < 1000) { _focusInputSkipped++; return; }
        _focusInputKey = fields;
        _focusInputAt = now;
        observeFocus("input_sample", "", fields + " coalescedFrames=" + _focusInputSkipped
            + " frame=" + Number(_root.帧计时器.当前帧数));
        _focusInputSkipped = 0;
    }

    public static function cameraObservationActive():Boolean { return focusObservationActive(); }
    public static function cameraDiag(eventName:String, detail:String):Void {
        if (!focusObservationActive() || _root.server.isSocketConnected !== true) return;
        if (_cameraDiagSession !== _focusSession) { _cameraDiagSession = _focusSession; _cameraDiagCount = 0; }
        if (_cameraDiagCount > 255) return;
        _cameraDiagCount++;
        try {
            _root.server.sendServerMessage("[FocusTraceAS2] session=" + _focusSession
                + " seq=" + _cameraDiagCount + " timer=" + getTimer() + " event=camera_" + eventName
                + " intentId= detail=" + detail + " budget=camera mode=bounded");
        } catch (cameraObservationError) { }
    }

    private static function observeFocus(eventName:String, intentId:String, detail:String):Void {
        if (!focusObservationActive() || _root.server.isSocketConnected !== true
                || typeof _root.server.sendServerMessage != "function") return;
        _focusCount++;
        // 诊断 sink 的异常必须留在观察边界，不能中断既有转场/结算调用。
        try {
            _root.server.sendServerMessage("[FocusTraceAS2] session=" + _focusSession
            + " seq=" + _focusCount + " timer=" + getTimer() + " event=" + eventName
            + " intentId=" + intentId + " detail=" + detail
            + " runId=" + (_run == null ? "" : _run.runId)
            + " revision=" + (_run == null ? 0 : _run.revision)
            + " returnRequested=" + _returnRequested + " remaining=" + (_focusRolling ? -1 : 512 - _focusCount)
            + " mode=" + (_focusRolling ? "rolling" : "bounded"));
        } catch (observationError) {
            // 丢失观测不触发重发或业务重试。
        }
    }

    /**
     * 结算恢复生产诊断通道：单行 key=value 字段、连续相同行折叠、进程内总量封顶。
     * 只携带分类错误码 / 安全 token id / 计数，绝不落原始存档内容；
     * sink 异常留在本边界，不触发重发或业务重试。
     */
    private static function settlementDiag(event:String, detail:String):Void {
        var line:String = "[StageSettlementDiag] " + event + " " + detail;
        if (line == _settlementDiagLast) {
            _settlementDiagRepeat++;
            return;
        }
        var suffix:String = " seq=" + (_settlementDiagSeq + 1);
        if (_settlementDiagRepeat > 0) suffix += " suppressed=" + _settlementDiagRepeat;
        _settlementDiagRepeat = 0;
        if (_settlementDiagSeq >= SETTLEMENT_DIAG_LIMIT) return;
        _settlementDiagSeq++;
        _settlementDiagLast = line;
        var record:String = line + suffix;
        if (_settlementDiagCapture != null && _settlementDiagCapture.length < 256) {
            _settlementDiagCapture.push(record);
        }
        try {
            if (_root.服务器 != undefined
                    && typeof _root.服务器.发布服务器消息 == "function") {
                _root.服务器.发布服务器消息(record);
                return;
            }
        } catch (diagSinkError) {
        }
        trace(record);
    }

    /** 诊断计数安全值：非有限/非负整数一律折成 -1，绝不把原始值带进日志。 */
    private static function diagCount(value:Object):Number {
        var number:Number = Number(value);
        return isWhole(number) && number >= 0 && number <= MAX_SAFE_INTEGER
            ? number : -1;
    }

    /** 只读：持久化 pending 的有界身份字段，供诊断行与快照共用。不改任何状态。 */
    private static function pendingStoreIdentity():Object {
        var result:Object = {id:"", runId:"", state:"", remaining:-1, storeError:""};
        var inspected:Object = inspectSettlementStore();
        if (inspected.success !== true) {
            result.storeError = String(inspected.error);
            return result;
        }
        var pending:Object = inspected.store == null ? null : inspected.store.pending;
        if (pending == null) return result;
        result.id = safeText(String(pending.settlementId), 96, "");
        result.runId = safeText(String(pending.runId), 96, "");
        result.state = safeText(String(pending.state), 32, "");
        result.remaining = diagCount(pending.remainingCount);
        return result;
    }

    /**
     * 只读权威快照：场景退出 blocker 的真实 owner、持久化 pending 身份与奖励提交态。
     * 供地图/web 只读核对与真实存档用例使用；不触发 flush、写盘、迁移或状态变更。
     */
    public static function getSettlementDiagnostics():Object {
        var pending:Object = pendingStoreIdentity();
        return {
            runSettlement:_run == null ? "none" : String(_run.settlement),
            settlementId:getCurrentSettlementId(),
            remainingRewards:_run == null ? 0 : Number(_run.remainingRewards),
            pendingSettlementId:pending.id,
            pendingRunId:pending.runId,
            pendingState:pending.state,
            pendingRemaining:pending.remaining,
            storeError:pending.storeError,
            rewardCommit:org.flashNight.arki.item.RewardStashService.pendingOperationId(),
            exitBlockReason:getSceneExitBlockReason(),
            observationOwner:getObservationOwner(),
            returnFailure:getReturnFailureReason(),
            canRetryReturn:canRetryReturnBase()
        };
    }

    /** host/测试可触发的单行快照；走同一去抖封顶通道，绝不写盘。 */
    public static function emitDiagnosticsSnapshot():Void {
        var diag:Object = getSettlementDiagnostics();
        settlementDiag("snapshot", "run=" + diag.runSettlement
            + " settlementId=" + diag.settlementId
            + " remaining=" + diag.remainingRewards
            + " pendingId=" + diag.pendingSettlementId
            + " pendingState=" + diag.pendingState
            + " pendingRemaining=" + diag.pendingRemaining
            + " storeError=" + diag.storeError
            + " rewardCommit=" + safeText(String(diag.rewardCommit), 96, "")
            + " blocker=" + diag.exitBlockReason
            + " owner=" + diag.observationOwner
            + " returnFailure=" + diag.returnFailure
            + " canRetry=" + diag.canRetryReturn);
    }

    /** focused TestLoader：开启即清空捕获；生产保持 null 零开销。 */
    public static function _captureSettlementDiagForTest():Void {
        _resetSettlementDiagForTest();
        _settlementDiagCapture = [];
    }

    public static function _getSettlementDiagForTest():Array {
        return _settlementDiagCapture == null ? [] : _settlementDiagCapture.slice();
    }

    public static function _resetSettlementDiagForTest():Void {
        _settlementDiagSeq = 0;
        _settlementDiagLast = "";
        _settlementDiagRepeat = 0;
        _settlementDiagCapture = null;
    }

    private static function handleSync(params:Object):Void {
        if (params == null || params.task !== "cmd" || params.action !== "stageOutcomeSync"
                || (params.v !== 1 && params.v !== 2 && params.v !== 3
                    && params.v !== 4 && params.v !== 5)) return;
        var keys:Array = ["task", "action", "v"];
        // 普通 v5 已完成同连接握手后才可升级。单独请求不触发决策回执或重放动作。
        if (params.v === 5 && params.stageLocation === true) {
            keys.push("stageLocation");
            if (!hasOnlyKeys(params, keys) || !supportsStageHub()) return;
            _locationSocket = _stageHubSocket;
            if (!_returnRequested && _run != null && _run.outcome == "active" && _locationPrefix != "") {
                sendStageLocation(_locationFrame);
                if (_locationFrame != "cleared" && StageManager.instance != null) {
                    StageManager.instance.replayStageObjectives();
                }
            }
            return;
        }
        var syncId:String = "";
        if (params.v === 5 && params.syncId !== undefined) {
            if (typeof params.syncId != "string" || !isSafeToken(params.syncId, 96)) return;
            keys.push("syncId");
            syncId = params.syncId;
        }
        if (!hasOnlyKeys(params, keys)) return;
        _projectionVersion = Number(params.v);
        _stageHubSocket = _projectionVersion >= 5 ? _root.server.xmlSocket : null;
        if (_stageHubSocket !== _locationSocket) _locationSocket = null;
        // 查询只投影当前状态，不执行或重放任何意图。关联号只属于本次响应。
        projectState(syncId);
    }

    private static function validateLegacyAction(params:Object):Boolean {
        var keys:Array = ["task", "action", "v", "runId", "expectedRevision", "intent", "intentId"];
        if (params.v === 3 && params.intent === "confirm_return") {
            keys.push("choicesToken"); keys.push("choiceId");
            if (typeof params.choicesToken != "string" || typeof params.choiceId != "string"
                || !isSafeToken(params.choicesToken, 96) || !isSafeToken(params.choiceId, 96)) return false;
        }
        if (!hasOnlyKeys(params, keys)) return false;
        return params.task === "cmd" && params.action === "stageOutcomeAction"
            && (params.v === 1 || params.v === 2 || params.v === 3) && typeof params.runId == "string"
            && isSafeToken(String(params.runId), 96)
            && isWhole(params.expectedRevision) && Number(params.expectedRevision) > 0
            && (params.intent === "revive" || params.intent === "return_base"
                || (params.v === 2 && params.intent === "select_return")
                || (params.v === 3 && (params.intent === "confirm_return" || params.intent === "refresh_return"))
                || params.intent === "resume_rewards")
            && typeof params.intentId == "string"
            && isSafeToken(String(params.intentId), 96);
    }

    private static function materializeRewards(config):Object {
        var source:Array = config instanceof Array ? config : [];
        var selected:Array = [];
        var omissions:Number = 0;
        var special:Boolean = false;
        try {
            special = typeof _root.是否是某网站 == "function"
                && _root.是否是某网站(["andylaw.net", "www.andylaw.net",
                    "game.andylaw.net", "crazyparkour.andylaw.net"]) == true;
        } catch (siteError) {
            special = false;
        }
        for (var i:Number = 0; i < source.length; i++) {
            var row = source[i];
            if (!(row instanceof Array) || row.length < 3) {
                omissions++;
                continue;
            }
            var name:String = normalizeRewardName(String(row[0]));
            var chance:Number = Number(row[1]);
            var maximum:Number = Number(row[2]);
            if (name.length == 0 || !ItemUtil.isItem(name)
                    || !isWhole(chance) || chance <= 0
                    || !isWhole(maximum) || maximum <= 0
                    || chance > MAX_RANDOM_SPAN || maximum > MAX_RANDOM_SPAN) {
                omissions++;
                continue;
            }
            var denominator:Number = special ? Math.floor(chance) / 2 : chance;
            if (denominator < 1) denominator = 1;
            if (random(denominator) != 0) continue;
            if (selected.length >= MAX_REWARD_SLOTS) {
                omissions++;
                continue;
            }
            var quantity:Number = random(maximum) + 1;
            // 情报持有上限分流（与地图箱物化/敌人掉落同一语义）：掷骰照旧，生成量按
            // maxvalue 截断；已达上限的零价剧情情报不生成，避免结算箱出现永恒受阻格。
            var informationPlan:Object = ItemUtil.planInformationAcquire(name, quantity);
            if (informationPlan.valid === true) {
                if (Number(informationPlan.accepted) <= 0) {
                    omissions++;
                    continue;
                }
                quantity = Number(informationPlan.accepted);
            }
            var item:BaseItem = BaseItem.create(name, quantity, new Date().getTime());
            if (item == null) {
                omissions++;
                continue;
            }
            selected.push(item);
        }
        var capacity:Number = Math.max(8,
            Math.ceil(selected.length / REWARD_COLUMNS) * REWARD_COLUMNS);
        if (capacity > MAX_REWARD_SLOTS) capacity = MAX_REWARD_SLOTS;
        var inventory:ArrayInventory = new ArrayInventory(null, capacity);
        for (i = 0; i < selected.length && i < capacity; i++) {
            if (!inventory.add(i, selected[i])) omissions++;
        }
        return {inventory:inventory, omissions:omissions};
    }

    private static function buildReport():Object {
        var kills:Array = [];
        for (var i:Number = 0; i < _run.kills.length; i++) {
            var source:Object = _run.kills[i];
            var kill:Object = {
                key:String(source.key),
                displayName:String(source.displayName),
                iconName:String(source.iconName),
                doll:copyDoll(source.doll),
                eliteLevel:Number(source.eliteLevel),
                count:Number(source.count)
            };
            if (_run.reportVersion == 2) {
                kill.individual = source.individual === true;
                kill.unitId = String(source.unitId || "");
                kill.level = Number(source.level || 0);
                kill.loadout = copyLoadout(source.loadout);
            }
            kills.push(kill);
        }
        var itemFlows:Array = [];
        for (i = 0; i < _run.itemFlows.length; i++) {
            source = _run.itemFlows[i];
            itemFlows.push({
                direction:String(source.direction),
                kind:String(source.kind),
                itemKey:String(source.itemKey),
                displayName:String(source.displayName),
                iconName:String(source.iconName),
                tier:String(source.tier),
                source:String(source.source),
                reason:String(source.reason),
                count:Number(source.count)
            });
        }
        var report:Object = {
            v:Number(_run.reportVersion),
            runId:String(_run.runId),
            stageName:String(_run.stageName),
            difficulty:String(_run.difficulty),
            outcome:String(_run.outcome),
            activeFrames:Number(_run.activeFrames),
            totalKills:Number(_run.totalKills),
            omittedKillTypes:Number(_run.omittedKillTypes),
            totalItemGains:Number(_run.totalItemGains),
            totalItemLosses:Number(_run.totalItemLosses),
            omittedItemFlowTypes:Number(_run.omittedItemFlowTypes),
            rewardRollOmissions:Number(_run.rewardRollOmissions),
            kills:kills,
            itemFlows:itemFlows
        };
        if (_run.reportVersion == 2) {
            report.omittedIndividualKills = Number(_run.omittedIndividualKills);
            report.totalAllyDowns = Number(_run.totalAllyDowns);
            report.totalAllyLosses = Number(_run.totalAllyLosses);
            report.heroDowns = Number(_run.heroDowns);
            report.omittedAllies = Number(_run.omittedAllies);
            report.allies = [];
            for (i = 0; i < _run.allies.length; i++) {
                source = _run.allies[i];
                report.allies.push({unitId:String(source.unitId), key:String(source.key),
                    displayName:String(source.displayName), iconName:String(source.iconName),
                    doll:copyDoll(source.doll), eliteLevel:Number(source.eliteLevel),
                    level:Number(source.level), loadout:copyLoadout(source.loadout),
                    status:String(source.status), downs:Number(source.downs),
                    isHero:source.isHero === true});
            }
        }
        return report;
    }

    public static function notifyReturnOptionsChanged():Void { bumpRevision(); pushState(); }

    private static function pushState():Void {
        projectState("");
    }

    private static function projectState(syncId:String):Void {
        var authority:Object=getReviveAuthority();
        if (authority!=null && authority!==_run) {
            pushSceneReviveState(authority, syncId);
            if (authority.life!="alive" || _run==null) return;
        }
        if (_run == null) return;
        var server:Object = _root.server;
        if (server == undefined || server.isSocketConnected !== true
                || typeof server.sendTaskToNode != "function") return;
        var coins:Number = reviveCoinCount();
        var restricted:Boolean = _root.限制系统 != undefined
            && _root.限制系统.DisableResurrection == true;
        var reviveAllowed:Boolean = _run.life == "dead" && !_returnRequested && _returnFailure == null
            && _returnAttempt == null && _preparedInventory == null
            && !restricted && coins > 0;
        var blocked:String = "";
        if (_run.life == "dead" && !_returnRequested && restricted) {
            blocked = "resurrection_restricted";
        } else if (_run.life == "dead" && !_returnRequested && coins <= 0) {
            blocked = "no_revive_coin";
        }
        try {
            var projection:Object = {
                v:_projectionVersion,
                runId:String(_run.runId),
                revision:Number(_run.revision),
                stageName:String(_run.stageName),
                difficulty:String(_run.difficulty),
                outcome:String(_run.outcome),
                life:String(_run.life),
                activeFrames:Number(_run.activeFrames),
                reviveCoins:coins,
                reviveAllowed:reviveAllowed,
                reviveBlockedReason:blocked,
                canReturnBase:canRetryReturnBase() || (_returnAttempt == null && _returnFailure == null
                    && !_returnRequested && (_run.life == "dead" || _run.outcome != "active")),
                settlement:String(_run.settlement),
                remainingRewards:Number(_run.remainingRewards)
            };
            if (_projectionVersion >= 2) projection.returnFailure = getReturnFailureReason();
            if (_projectionVersion >= 3) projection.canSelectReturn = canSelectReturn()
                && !org.flashNight.arki.scene.StageReturnFlow.hasStoryReturn();
            if (_projectionVersion >= 4) projection.returnOptions = org.flashNight.arki.scene.StageReturnOptions.projection();
            if (_projectionVersion >= 5) projection.enterHotkeyBlocked = isEnterHotkeyBlocked();
            if (syncId != "") projection.syncId = syncId;
            server.sendTaskToNode("stage_outcome", projection, null);
            if (_projectionVersion >= 4) org.flashNight.arki.scene.StageReturnOptions.refresh();
        } catch (projectionError) {
            // C# 是可恢复投影；socket 竞态绝不能中断扣币、复活或结算终态。
            trace("[StageRunSession] stage outcome projection failed");
        }
    }

    /** 复用既有 v1-v3/v5 HUD 合同；普通地图没有医务室返回/奖励选择能力。 */
    private static function pushSceneReviveState(authority:Object, syncId:String):Void {
        var server:Object=_root.server;
        if (server==undefined || server.isSocketConnected!==true || typeof server.sendTaskToNode!="function") return;
        var coins:Number=reviveCoinCount();
        var restricted:Boolean=_root.限制系统.DisableResurrection==true;
        var blocked:String=authority.life!="dead" ? "" : restricted ? "resurrection_restricted" : coins<=0 ? "no_revive_coin" : "";
        var version:Number=_projectionVersion>=5 ? 5 : Math.min(3,_projectionVersion);
        var projection:Object={v:version,runId:authority.runId,revision:authority.revision,
            stageName:safeText(String(_root.gameworld.场景名 || _root.关卡标志),96,"普通地图"),difficulty:"普通地图",
            outcome:"active",life:authority.life,activeFrames:0,reviveCoins:coins,
            reviveAllowed:authority.life=="dead" && blocked=="" && !reviveTransitionBlocked(authority),
            reviveBlockedReason:blocked,canReturnBase:false,settlement:"none",remainingRewards:0};
        if (version>=2) projection.returnFailure="";
        if (version>=3) projection.canSelectReturn=false;
        if (version>=4) projection.returnOptions={status:"none",token:"",choices:[]};
        if (version>=5) projection.enterHotkeyBlocked=isEnterHotkeyBlocked();
        if (syncId != "") projection.syncId = syncId;
        try {server.sendTaskToNode("stage_outcome",projection,null);}
        catch (projectionError) {trace("[StageRunSession] scene revive projection failed");}
    }

    private static function isEnterHotkeyBlocked():Boolean {
        var keys:Object = _root.键值设定;
        if (!(keys instanceof Array)) return false;
        for (var i:Number = 0; i < keys.length; i++) {
            var row = keys[i];
            if (row instanceof Array && row.length >= 3) {
                var code:Number = Number(row[2]);
                if (code == 13 || code == 108) return true;
            }
        }
        return false;
    }

    private static function reviveCoinCount():Number {
        var count:Number = 0;
        try { count = Number(ItemUtil.getTotal("复活币")); } catch (countError) { count = 0; }
        if (isNaN(count) || count < 0) count = 0;
        return Math.floor(count);
    }

    private static function bumpRevision():Void {
        if (_run == null) return;
        var revision:Number = Number(_run.revision);
        if (isNaN(revision) || revision < 0) revision = 0;
        _run.revision = revision + 1;
    }

    private static function normalizeRewardName(name:String):String {
        if (name == "金钱") return "金币";
        if (name == "经验") return "经验值";
        return safeText(name, 128, "");
    }

    private static function isReportAssetKind(kind:String):Boolean {
        return kind == "money" || kind == "kpoint" || kind == "intel"
            || kind == "material" || kind == "item" || kind == "equip";
    }

    private static function safeAddCount(left:Number, right:Number):Number {
        var maximum:Number = 9007199254740991;
        if (!isWhole(left) || left < 0) left = 0;
        if (!isWhole(right) || right < 0) right = 0;
        return left > maximum - right ? maximum : left + right;
    }

    private static function copyDoll(value:Object):Object {
        if (value == null) return null;
        var keys:Array = ["face", "hair", "mask", "head", "body", "leg", "hand", "foot", "neck", "gender"];
        var result:Object = {};
        for (var i:Number = 0; i < keys.length; i++) result[keys[i]] = safeText(String(value[keys[i]]), 128, "");
        return result;
    }

    private static function safeText(value:String, maxLength:Number, fallback:String):String {
        if (value == undefined || value == null || value == "undefined" || value == "null") {
            return fallback;
        }
        var result:String = "";
        for (var i:Number = 0; i < value.length && result.length < maxLength; i++) {
            var code:Number = value.charCodeAt(i);
            if (code >= 32 && code != 127) result += value.charAt(i);
        }
        return result.length == 0 ? fallback : result;
    }

    private static function safeWhole(value, minimum:Number, maximum:Number,
                                      fallback:Number):Number {
        var result:Number = Number(value);
        if (!isWhole(result) || result < minimum || result > maximum) return fallback;
        return result;
    }

    private static function isWhole(value):Boolean {
        return typeof value == "number" && (value - value) == 0
            && Math.floor(value) == value;
    }

    private static function isSafeToken(value:String, maxLength:Number):Boolean {
        if (value == undefined || value.length < 1 || value.length > maxLength) return false;
        for (var i:Number = 0; i < value.length; i++) {
            var code:Number = value.charCodeAt(i);
            var valid:Boolean = (code >= 48 && code <= 57)
                || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
                || code == 45 || code == 46 || code == 58 || code == 95;
            if (!valid) return false;
        }
        return true;
    }

    private static function hasOnlyKeys(value:Object, allowed:Array):Boolean {
        if (value == null || typeof value != "object" || value instanceof Array) return false;
        for (var key:String in value) {
            if (typeof value.hasOwnProperty == "function" && !value.hasOwnProperty(key)) continue;
            var found:Boolean = false;
            for (var i:Number = 0; i < allowed.length; i++) {
                if (key == allowed[i]) { found = true; break; }
            }
            if (!found) return false;
        }
        return true;
    }

    private static function settlementFailure(errorCode:String):Object {
        return {success:false, error:errorCode};
    }

    private static function inspectSettlementStore():Object {
        var ext:Object = _root._saveExt;
        if (ext === undefined || ext === null) {
            return {success:true, error:"", store:null};
        }
        if (typeof ext != "object" || ext instanceof Array) {
            return settlementFailure("malformed_save_ext");
        }
        var raw:Object = ext.stageSettlement;
        if (raw === undefined || raw === null) {
            return {success:true, error:"", store:null};
        }
        if (typeof raw != "object" || raw instanceof Array
                || typeof raw.v != "number" || !isWhole(Number(raw.v))) {
            return settlementFailure("malformed_settlement_store");
        }
        if (Number(raw.v) > SETTLEMENT_STORE_VERSION) {
            return settlementFailure("future_settlement_store_version");
        }
        if (Number(raw.v) != SETTLEMENT_STORE_VERSION
                || !hasOnlyKeys(raw, ["v", "nextSeq", "pending", "lastTerminal"])
                || !isWhole(Number(raw.nextSeq)) || Number(raw.nextSeq) < 1
                || Number(raw.nextSeq) > MAX_SAFE_INTEGER) {
            return settlementFailure("malformed_settlement_store");
        }
        if (raw.pending !== undefined && raw.pending !== null
                && (typeof raw.pending != "object" || raw.pending instanceof Array)) {
            return settlementFailure("malformed_settlement_store");
        }
        if (raw.lastTerminal !== undefined && raw.lastTerminal !== null
                && normalizeTerminalMarker(raw.lastTerminal) == null) {
            return settlementFailure("malformed_settlement_store");
        }
        return {success:true, error:"", store:raw};
    }

    private static function writeSettlementStore(store:Object):Object {
        if (store == null || inspectReplacementStore(store) !== true) {
            return settlementFailure("invalid_settlement_store_write");
        }
        var ext:Object = _root._saveExt;
        if (ext === undefined || ext === null) {
            ext = {};
            _root._saveExt = ext;
        } else if (typeof ext != "object" || ext instanceof Array) {
            return settlementFailure("malformed_save_ext");
        }
        ext.stageSettlement = store;
        if (_root.存档系统 != undefined && _root.存档系统 != null) {
            org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
        }
        return {success:true, error:""};
    }

    private static function inspectReplacementStore(store:Object):Boolean {
        if (store == null || typeof store != "object" || store instanceof Array
                || Number(store.v) != SETTLEMENT_STORE_VERSION
                || !isWhole(Number(store.nextSeq)) || Number(store.nextSeq) < 1
                || Number(store.nextSeq) > MAX_SAFE_INTEGER) return false;
        if (store.pending !== undefined && store.pending !== null
                && decodePendingSettlement(store.pending) == null) return false;
        if (store.lastTerminal !== undefined && store.lastTerminal !== null
                && normalizeTerminalMarker(store.lastTerminal) == null) return false;
        return true;
    }

    private static function cloneStoreWithPending(store:Object, pending:Object):Object {
        var result:Object = {
            v:SETTLEMENT_STORE_VERSION,
            nextSeq:Number(store.nextSeq),
            pending:pending
        };
        if (store.lastTerminal !== undefined && store.lastTerminal !== null) {
            result.lastTerminal = clonePlainValue(store.lastTerminal, 0);
        }
        return result;
    }

    private static function serializeSettlementInventory(inventory:ArrayInventory):Object {
        if (inventory == null || !isWhole(Number(inventory.capacity))
                || Number(inventory.capacity) < 8
                || Number(inventory.capacity) > MAX_REWARD_SLOTS
                || Number(inventory.capacity) % REWARD_COLUMNS != 0) return null;
        var indexes:Array = inventory.getIndexes();
        if (!(indexes instanceof Array) || indexes.length > MAX_REWARD_SLOTS) return null;
        var manifest:Array = [];
        var previous:Number = -1;
        for (var i:Number = 0; i < indexes.length; i++) {
            var slot:Number = Number(indexes[i]);
            if (!isWhole(slot) || slot <= previous || slot < 0
                    || slot >= Number(inventory.capacity)) return null;
            var item:Object = normalizePersistedItem(inventory.getItem(String(slot)));
            if (item == null) return null;
            manifest.push({slot:slot, item:item});
            previous = slot;
        }
        return {success:true, capacity:Number(inventory.capacity), manifest:manifest};
    }

    private static function decodePendingSettlement(raw:Object, diag:Object):Object {
        var headerReason:String = pendingHeaderReason(raw);
        if (headerReason != "") {
            return decodeDiagFail(diag, headerReason, -1);
        }
        var report:Object = normalizePersistedReport(raw.report);
        if (report == null) return decodeDiagFail(diag, "report_invalid", -1);
        if (String(report.runId) !== String(raw.runId)
                || String(report.outcome) !== String(raw.outcome)) {
            return decodeDiagFail(diag, "report_mismatch", -1);
        }
        var original:Object = decodeManifest(raw.manifest, Number(raw.capacity));
        if (original == null) return decodeDiagFail(diag, "manifest_invalid", -1);
        var remaining:Object = decodeManifest(raw.remainingManifest, Number(raw.capacity));
        if (remaining == null) return decodeDiagFail(diag, "remaining_invalid", -1);
        if (!isManifestSubset(remaining.manifest, original.manifest)) {
            return decodeDiagFail(diag, "remaining_subset", -1);
        }
        if (!isWhole(Number(raw.remainingCount))
                || Number(raw.remainingCount) != remaining.manifest.length) {
            return decodeDiagFail(diag, "remaining_count", -1);
        }
        if (!(raw.receipts instanceof Array)) {
            return decodeDiagFail(diag, "receipts_shape", -1);
        }
        if (raw.receipts.length > MAX_SETTLEMENT_RECEIPTS) {
            return decodeDiagFail(diag, "receipts_capacity", -1);
        }
        var seen:Object = {};
        var receipts:Array = [];
        var previousRevision:Number = 1;
        var previousRemaining:Number = Number(original.manifest.length);
        for (var i:Number = 0; i < raw.receipts.length; i++) {
            var receipt:Object = normalizeStoredProgressReceipt(raw.receipts[i]);
            if (receipt == null) return decodeDiagFail(diag, "receipt_row", i);
            var operationKey:String = "$" + String(receipt.operationId);
            if (seen[operationKey] === true) {
                return decodeDiagFail(diag, "receipt_duplicate", i);
            }
            var appliedCount:Number = receipt.kind == "claim"
                ? 1 : Number(receipt.appliedCount);
            if (!isWhole(appliedCount) || appliedCount < 1
                    || appliedCount > MAX_REWARD_SLOTS
                    || Number(receipt.authorityRevision)
                        < previousRevision + appliedCount
                    || Number(receipt.remainingCount)
                        != previousRemaining - appliedCount) {
                return decodeDiagFail(diag, "receipt_chain", i);
            }
            seen[operationKey] = true;
            receipts.push(receipt);
            previousRevision = Number(receipt.authorityRevision);
            previousRemaining = Number(receipt.remainingCount);
        }
        if (previousRemaining != Number(remaining.manifest.length)) {
            return decodeDiagFail(diag, "receipt_tail", -1);
        }
        return {
            report:report,
            manifest:original.manifest,
            remainingManifest:remaining.manifest,
            remainingInventory:remaining.inventory,
            receipts:receipts
        };
    }

    /** 失败路径的惰性分类：把 header 大条件折成首个违例字段名，不给主路径加逐字段 if。 */
    private static function pendingHeaderReason(raw:Object):String {
        if (raw == null || typeof raw != "object" || raw instanceof Array) return "record_shape";
        if (!hasOnlyKeys(raw, ["v", "settlementId", "runId", "runRevision",
                "state", "outcome", "life", "capacity", "report", "manifest",
                "remainingManifest", "remainingCount", "receipts",
                "deliverAfterSettlement"])) return "record_keys";
        if (Number(raw.v) != SETTLEMENT_RECORD_VERSION) return "record_version";
        if (!isSafeToken(String(raw.settlementId), 96)) return "record_settlement_id";
        if (!isSafeToken(String(raw.runId), 96)) return "record_run_id";
        if (!isWhole(Number(raw.runRevision)) || Number(raw.runRevision) < 1
                || Number(raw.runRevision) > MAX_SAFE_INTEGER) return "record_revision";
        if (raw.state != "prepared" && raw.state != "web_active"
                && raw.state != "rewards_pending") return "record_state";
        if (raw.outcome != "victory" && raw.outcome != "failure"
                && raw.outcome != "retreat") return "record_outcome";
        if (raw.life != "alive" && raw.life != "dead" && raw.life != "reviving") {
            return "record_life";
        }
        if (!isWhole(Number(raw.capacity)) || Number(raw.capacity) < 8
                || Number(raw.capacity) > MAX_REWARD_SLOTS
                || Number(raw.capacity) % REWARD_COLUMNS != 0) return "record_capacity";
        if (typeof raw.deliverAfterSettlement != "boolean") return "record_deliver";
        return "";
    }

    private static function decodeDiagFail(diag:Object, reason:String, index:Number):Object {
        if (diag != null) {
            diag.reason = reason;
            if (index != undefined && index >= 0) diag.index = index;
        }
        return null;
    }

    private static function decodeManifest(raw:Object, capacity:Number):Object {
        if (!(raw instanceof Array) || raw.length > MAX_REWARD_SLOTS) return null;
        var manifest:Array = [];
        var inventory:ArrayInventory = new ArrayInventory(null, capacity);
        var previous:Number = -1;
        for (var i:Number = 0; i < raw.length; i++) {
            var row:Object = raw[i];
            if (row == null || !hasOnlyKeys(row, ["slot", "item"])) return null;
            var slot:Number = Number(row.slot);
            if (!isWhole(slot) || slot <= previous || slot < 0 || slot >= capacity) return null;
            var itemData:Object = normalizePersistedItem(row.item);
            if (itemData == null) return null;
            var item:BaseItem = BaseItem.createFromObject(clonePlainValue(itemData, 0));
            if (item == null || !inventory.add(slot, item)) return null;
            manifest.push({slot:slot, item:itemData});
            previous = slot;
        }
        return {manifest:manifest, inventory:inventory};
    }

    private static function normalizePersistedItem(raw:Object):Object {
        if (raw == null || typeof raw != "object" || raw instanceof Array
                || !hasOnlyKeys(raw, ["name", "value", "lastUpdate"])
                || typeof raw.name != "string"
                || !isBoundedText(String(raw.name), 128, false)
                || !ItemUtil.isItem(String(raw.name))
                || typeof raw.lastUpdate != "number"
                || !isWhole(Number(raw.lastUpdate)) || Number(raw.lastUpdate) < 0
                || Number(raw.lastUpdate) > MAX_SAFE_INTEGER) return null;
        var value:Object;
        if (ItemUtil.isEquipment(String(raw.name))) {
            if (raw.value == null || typeof raw.value != "object"
                    || raw.value instanceof Array) return null;
            var cloned:Object = cloneSaveValue(raw.value, 0);
            if (cloned == null || cloned.success !== true) return null;
            value = cloned.value;
        } else {
            if (typeof raw.value != "number" || !isWhole(Number(raw.value))
                    || Number(raw.value) <= 0 || Number(raw.value) > MAX_SAFE_INTEGER) return null;
            value = Number(raw.value);
        }
        return {name:String(raw.name), value:value, lastUpdate:Number(raw.lastUpdate)};
    }

    private static function hasExactReportKeys(value:Object, keys:Array):Boolean {
        if (!hasOnlyKeys(value, keys)) return false;
        for (var i:Number = 0; i < keys.length; i++) {
            if (!value.hasOwnProperty(String(keys[i]))) return false;
        }
        return true;
    }

    private static function normalizePersistedReport(raw:Object):Object {
        if (raw == null || typeof raw != "object" || raw instanceof Array) return null;
        var version:Number = Number(raw.v);
        if (version != 1 && version != 2) return null;
        var keys:Array = ["v", "runId", "stageName", "difficulty", "outcome",
            "activeFrames", "totalKills", "omittedKillTypes", "totalItemGains",
            "totalItemLosses", "omittedItemFlowTypes", "rewardRollOmissions", "kills", "itemFlows"];
        if (version == 2) keys = keys.concat(["omittedIndividualKills", "totalAllyDowns",
            "totalAllyLosses", "heroDowns", "omittedAllies", "allies"]);
        if (!hasOnlyKeys(raw, keys) || (version == 2 && !hasExactReportKeys(raw, keys))
                || typeof raw.runId != "string"
                || typeof raw.stageName != "string" || typeof raw.difficulty != "string"
                || typeof raw.outcome != "string" || !isSafeToken(String(raw.runId), 96)
                || !isBoundedText(String(raw.stageName), 96, false)
                || !isBoundedText(String(raw.difficulty), 48, false)
                || (raw.outcome != "victory" && raw.outcome != "failure" && raw.outcome != "retreat")
                || !isCount(raw.activeFrames) || !isCount(raw.totalKills)
                || !isCount(raw.omittedKillTypes) || !isCount(raw.totalItemGains)
                || !isCount(raw.totalItemLosses) || !isCount(raw.omittedItemFlowTypes)
                || !isCount(raw.rewardRollOmissions) || !(raw.kills instanceof Array)
                || raw.kills.length > (version == 2 ? MAX_KILL_TYPES + MAX_INDIVIDUAL_KILLS : MAX_KILL_TYPES)
                || !(raw.itemFlows instanceof Array) || raw.itemFlows.length > MAX_ITEM_FLOW_TYPES) return null;
        var kills:Array = [];
        var seen:Object = {};
        var individuals:Number = 0;
        var projectedKills:Number = 0;
        for (var i:Number = 0; i < raw.kills.length; i++) {
            var kill:Object = normalizePersistedKill(raw.kills[i], version);
            if (kill == null) return null;
            if (version == 2 && kill.individual) {
                if (seen["$" + kill.unitId] === true || ++individuals > MAX_INDIVIDUAL_KILLS) return null;
                seen["$" + kill.unitId] = true;
            }
            if (projectedKills > MAX_SAFE_INTEGER - kill.count) return null;
            projectedKills += kill.count;
            kills.push(kill);
        }
        if (projectedKills > raw.totalKills || kills.length - individuals > MAX_KILL_TYPES) return null;
        var flows:Array = [];
        var gains:Number = 0;
        var losses:Number = 0;
        for (i = 0; i < raw.itemFlows.length; i++) {
            var flow:Object = normalizePersistedFlow(raw.itemFlows[i]);
            if (flow == null) return null;
            if (flow.direction == "gain") {
                if (gains > Number(raw.totalItemGains) - flow.count) return null;
                gains += flow.count;
            } else {
                if (losses > Number(raw.totalItemLosses) - flow.count) return null;
                losses += flow.count;
            }
            flows.push(flow);
        }
        var report:Object = {v:version, runId:String(raw.runId), stageName:String(raw.stageName),
            difficulty:String(raw.difficulty), outcome:String(raw.outcome),
            activeFrames:Number(raw.activeFrames), totalKills:Number(raw.totalKills),
            omittedKillTypes:Number(raw.omittedKillTypes), totalItemGains:Number(raw.totalItemGains),
            totalItemLosses:Number(raw.totalItemLosses), omittedItemFlowTypes:Number(raw.omittedItemFlowTypes),
            rewardRollOmissions:Number(raw.rewardRollOmissions), kills:kills, itemFlows:flows};
        if (version == 1) return report;
        if (!isCount(raw.omittedIndividualKills) || !isCount(raw.totalAllyDowns)
                || !isCount(raw.totalAllyLosses) || !isCount(raw.heroDowns)
                || !isCount(raw.omittedAllies) || !(raw.allies instanceof Array)
                || raw.allies.length > MAX_ALLIES
                || raw.omittedIndividualKills > raw.totalKills - projectedKills
                || raw.totalAllyLosses > raw.totalAllyDowns) return null;
        var allies:Array = [];
        seen = {};
        var projectedLosses:Number = 0;
        var projectedDowns:Number = 0;
        var projectedHeroDowns:Number = 0;
        for (i = 0; i < raw.allies.length; i++) {
            var ally:Object = normalizePersistedAlly(raw.allies[i]);
            if (ally == null || seen["$" + ally.unitId] === true) return null;
            seen["$" + ally.unitId] = true;
            if (ally.isHero) projectedHeroDowns += ally.downs;
            else {
                projectedDowns += ally.downs;
                if (ally.status != "revived") projectedLosses++;
            }
            allies.push(ally);
        }
        if (projectedDowns > raw.totalAllyDowns || projectedHeroDowns > raw.heroDowns
                || projectedLosses > raw.totalAllyLosses
                || raw.totalAllyLosses - projectedLosses > raw.omittedAllies) return null;
        report.omittedIndividualKills = Number(raw.omittedIndividualKills);
        report.totalAllyDowns = Number(raw.totalAllyDowns);
        report.totalAllyLosses = Number(raw.totalAllyLosses);
        report.heroDowns = Number(raw.heroDowns);
        report.omittedAllies = Number(raw.omittedAllies);
        report.allies = allies;
        return report;
    }

    private static function normalizePersistedKill(raw:Object, version:Number):Object {
        var keys:Array = ["key", "displayName", "iconName", "doll", "eliteLevel", "count"];
        if (version == 2) keys = keys.concat(["individual", "unitId", "level", "loadout"]);
        if (!hasOnlyKeys(raw, keys) || (version == 2 && !hasExactReportKeys(raw, keys))
                || typeof raw.key != "string" || typeof raw.displayName != "string"
                || typeof raw.iconName != "string" || !isBoundedText(String(raw.key),128,false)
                || !isBoundedText(String(raw.displayName),96,false) || !isBoundedText(String(raw.iconName),128,true)
                || !isWhole(Number(raw.eliteLevel)) || Number(raw.eliteLevel) < 0 || Number(raw.eliteLevel) > 16
                || !isCount(raw.count) || Number(raw.count) < 1) return null;
        var doll:Object = normalizePersistedDoll(raw.doll);
        if (raw.doll != null && doll == null) return null;
        var result:Object = {key:String(raw.key), displayName:String(raw.displayName),
            iconName:String(raw.iconName), doll:doll, eliteLevel:Number(raw.eliteLevel), count:Number(raw.count)};
        if (version == 1) return result;
        if (typeof raw.individual != "boolean" || typeof raw.unitId != "string"
                || !isWhole(Number(raw.level)) || Number(raw.level) < 0 || Number(raw.level) > 9999) return null;
        var loadout:Object = normalizePersistedLoadout(raw.loadout);
        if (raw.individual) {
            if (!isSafeToken(String(raw.unitId),96) || doll == null || loadout == null) return null;
        } else if (raw.unitId != "" || raw.level != 0 || raw.loadout != null) return null;
        result.individual = raw.individual;
        result.unitId = String(raw.unitId);
        result.level = Number(raw.level);
        result.loadout = loadout;
        return result;
    }

    private static function normalizePersistedAlly(raw:Object):Object {
        if (!hasExactReportKeys(raw, ["unitId", "key", "displayName", "iconName", "doll",
                "eliteLevel", "level", "loadout", "status", "downs", "isHero"])
                || typeof raw.unitId != "string" || !isSafeToken(String(raw.unitId),96)
                || typeof raw.key != "string" || !isBoundedText(String(raw.key),128,false)
                || typeof raw.displayName != "string" || !isBoundedText(String(raw.displayName),96,false)
                || typeof raw.iconName != "string" || !isBoundedText(String(raw.iconName),128,true)
                || !isWhole(Number(raw.eliteLevel)) || raw.eliteLevel < 0 || raw.eliteLevel > 16
                || !isWhole(Number(raw.level)) || raw.level < 0 || raw.level > 9999
                || !isCount(raw.downs) || raw.downs < 1 || typeof raw.isHero != "boolean"
                || (raw.status != "dead" && raw.status != "retreated" && raw.status != "revived")) return null;
        var doll:Object = normalizePersistedDoll(raw.doll);
        var loadout:Object = normalizePersistedLoadout(raw.loadout);
        if ((raw.doll != null && doll == null) || (raw.loadout != null && loadout == null)) return null;
        return {unitId:String(raw.unitId), key:String(raw.key), displayName:String(raw.displayName),
            iconName:String(raw.iconName), doll:doll, eliteLevel:Number(raw.eliteLevel),
            level:Number(raw.level), loadout:loadout, status:String(raw.status),
            downs:Number(raw.downs), isHero:raw.isHero};
    }

    private static function copyLoadout(raw:Object):Object {
        if (raw == null) return null;
        var keys:Array = ["head", "body", "leg", "hand", "foot", "neck",
            "primary", "secondary1", "secondary2", "melee", "grenade"];
        var result:Object = {};
        for (var i:Number = 0; i < keys.length; i++) result[keys[i]] = safeText(String(raw[keys[i]]),128,"");
        return result;
    }

    private static function normalizePersistedLoadout(raw:Object):Object {
        if (raw == null) return null;
        var keys:Array = ["head", "body", "leg", "hand", "foot", "neck",
            "primary", "secondary1", "secondary2", "melee", "grenade"];
        if (!hasOnlyKeys(raw, keys)) return null;
        for (var i:Number = 0; i < keys.length; i++) {
            if (typeof raw[keys[i]] != "string" || !isBoundedText(String(raw[keys[i]]),128,true)) return null;
        }
        return copyLoadout(raw);
    }

    private static function normalizePersistedDoll(raw:Object):Object {
        if (raw === undefined || raw === null) return null;
        var keys:Array = ["face", "hair", "mask", "head", "body", "leg",
            "hand", "foot", "neck", "gender"];
        if (!hasOnlyKeys(raw, keys)) return null;
        var result:Object = {};
        for (var i:Number = 0; i < keys.length; i++) {
            var key:String = String(keys[i]);
            if (typeof raw[key] != "string") return null;
            if (!isBoundedText(String(raw[key]), 128, true)) return null;
            result[key] = String(raw[key]);
        }
        return result;
    }

    private static function normalizePersistedFlow(raw:Object):Object {
        if (raw == null || typeof raw != "object" || raw instanceof Array
                || !hasOnlyKeys(raw, ["direction", "kind", "itemKey",
                "displayName", "iconName", "tier", "source", "reason", "count"])
                || typeof raw.direction != "string" || typeof raw.kind != "string"
                || typeof raw.itemKey != "string" || typeof raw.displayName != "string"
                || typeof raw.iconName != "string" || typeof raw.tier != "string"
                || typeof raw.source != "string" || typeof raw.reason != "string"
                || (raw.direction != "gain" && raw.direction != "loss")
                || !isReportAssetKind(String(raw.kind))
                || !isBoundedText(String(raw.itemKey), 128, false)
                || !isBoundedText(String(raw.displayName), 96, false)
                || !isBoundedText(String(raw.iconName), 128, true)
                || !isBoundedText(String(raw.tier), 48, true)
                || !isBoundedText(String(raw.source), 48, false)
                || !isBoundedText(String(raw.reason), 64, true)
                || !isCount(raw.count) || Number(raw.count) < 1) return null;
        return {direction:String(raw.direction), kind:String(raw.kind),
            itemKey:String(raw.itemKey), displayName:String(raw.displayName),
            iconName:String(raw.iconName), tier:String(raw.tier),
            source:String(raw.source), reason:String(raw.reason), count:Number(raw.count)};
    }

    /**
     * SOL migrate 与 Protocol 2 _applyCore 共用的纯数据 normalizer。
     * AMF0/JSON 存档往返无法保留空数组：pending 的 manifest/remainingManifest/
     * receipts 与 report 的 kills/itemFlows 为空时会以空对象 {} 落盘，读回后被
     * decodePendingSettlement / normalizePersistedReport 误判为
     * malformed_persisted_settlement；hasPersistedSettlementPending 对畸形
     * store 恒 true，新关卡永久拒入、场景退出被拒（软锁）。这里只把“空对象”
     * 修复为 []；带键的非数组仍是真实损坏，继续交给 decode 侧 fail closed。
     * 字段集与 launcher C# SaveMigrator.NormalizeStageSettlementEmptyArrays 对齐。
     */
    public static function normalizeSaveData(mydata:Object):Object {
        if (mydata == null) return {ok:true, changed:false};
        var ext:Object = mydata.ext;
        if (ext == null || typeof ext != "object" || ext instanceof Array) {
            return {ok:true, changed:false};
        }
        var store:Object = ext.stageSettlement;
        if (store == null || typeof store != "object" || store instanceof Array
                || Number(store.v) != SETTLEMENT_STORE_VERSION) {
            return {ok:true, changed:false};
        }
        var pending:Object = store.pending;
        if (pending == null || typeof pending != "object" || pending instanceof Array
                || Number(pending.v) != SETTLEMENT_RECORD_VERSION) {
            return {ok:true, changed:false};
        }
        var changed:Boolean = false;
        if (normalizeEmptyArrayField(pending, "manifest")) changed = true;
        if (normalizeEmptyArrayField(pending, "remainingManifest")) changed = true;
        if (normalizeEmptyArrayField(pending, "receipts")) changed = true;
        var report:Object = pending.report;
        if (report != null && typeof report == "object" && !(report instanceof Array)
                && (Number(report.v) == 1 || Number(report.v) == 2)) {
            if (normalizeEmptyArrayField(report, "kills")) changed = true;
            if (normalizeEmptyArrayField(report, "itemFlows")) changed = true;
            if (Number(report.v) == 2 && normalizeEmptyArrayField(report, "allies")) changed = true;
        }
        return {ok:true, changed:changed};
    }

    private static function normalizeEmptyArrayField(owner:Object, key:String):Boolean {
        var value:Object = owner[key];
        if (value != null && typeof value == "object" && !(value instanceof Array)
                && emptyOwnObject(value)) {
            owner[key] = [];
            return true;
        }
        return false;
    }

    private static function emptyOwnObject(value:Object):Boolean {
        for (var key:String in value) return false;
        return true;
    }

    private static function normalizeProgressReceipt(operationId:String,
            raw:Object, remainingCount:Number):Object {
        if (raw == null || typeof raw != "object" || raw instanceof Array
                || !hasOnlyKeys(raw, ["kind", "fingerprint", "authorityRevision",
                    "appliedCount", "resultState", "error"])) return null;
        if (typeof raw.kind != "string" || typeof raw.fingerprint != "string") return null;
        var kind:String = String(raw.kind);
        if (kind != "claim" && kind != "claim_batch") return null;
        if (!isBoundedText(String(raw.fingerprint), MAX_RECEIPT_FINGERPRINT_LENGTH, false)
                || !isCount(raw.authorityRevision)) return null;
        if (kind == "claim_batch" && raw.appliedCount === undefined) return null;
        var result:Object = {
            operationId:String(operationId),
            kind:kind,
            fingerprint:String(raw.fingerprint),
            authorityRevision:Number(raw.authorityRevision),
            remainingCount:Number(remainingCount)
        };
        if (raw.appliedCount !== undefined) {
            if (!isWhole(Number(raw.appliedCount)) || Number(raw.appliedCount) < 1
                    || Number(raw.appliedCount) > MAX_REWARD_SLOTS
                    || (kind == "claim" && Number(raw.appliedCount) != 1)) return null;
            result.appliedCount = Number(raw.appliedCount);
        }
        if (raw.resultState !== undefined) {
            if (!isBoundedText(String(raw.resultState), 48, false)) return null;
            result.resultState = String(raw.resultState);
        }
        if (raw.error !== undefined) {
            if (!isBoundedText(String(raw.error), 96, true)) return null;
            result.error = String(raw.error);
        }
        return result;
    }

    private static function normalizeStoredProgressReceipt(raw:Object):Object {
        if (raw == null || typeof raw != "object" || raw instanceof Array
                || !isSafeToken(String(raw.operationId), 96)
                || !isCount(raw.remainingCount)) return null;
        var source:Object = {
            kind:raw.kind,
            fingerprint:raw.fingerprint,
            authorityRevision:raw.authorityRevision
        };
        if (raw.appliedCount !== undefined) source.appliedCount = raw.appliedCount;
        if (raw.resultState !== undefined) source.resultState = raw.resultState;
        if (raw.error !== undefined) source.error = raw.error;
        var normalized:Object = normalizeProgressReceipt(
            String(raw.operationId), source, Number(raw.remainingCount));
        if (normalized == null || !samePlainValue(raw, normalized, 0)) return null;
        return normalized;
    }

    private static function normalizeTerminalReceipt(raw:Object, terminalState:String):Object {
        if (raw === undefined || raw === null) {
            return {operationId:"", kind:"terminal", terminalState:terminalState};
        }
        if (typeof raw != "object" || raw instanceof Array
                || !hasOnlyKeys(raw, ["operationId", "kind", "fingerprint",
                    "authorityRevision", "appliedCount", "error", "terminalState"])) return null;
        if (raw.terminalState !== undefined
                && String(raw.terminalState) !== String(terminalState)) return null;
        var operationId:String = raw.operationId === undefined ? "" : String(raw.operationId);
        if (operationId != "" && !isSafeToken(operationId, 96)) return null;
        var kind:String = raw.kind === undefined ? "terminal" : String(raw.kind);
        if (kind != "terminal" && kind != "close" && kind != "claim"
                && kind != "claim_batch") return null;
        var result:Object = {operationId:operationId, kind:kind,
            terminalState:String(terminalState)};
        if (raw.fingerprint !== undefined) {
            if (!isBoundedText(String(raw.fingerprint), MAX_RECEIPT_FINGERPRINT_LENGTH, true)) return null;
            result.fingerprint = String(raw.fingerprint);
        }
        if (raw.authorityRevision !== undefined) {
            if (!isCount(raw.authorityRevision)) return null;
            result.authorityRevision = Number(raw.authorityRevision);
        }
        if (raw.appliedCount !== undefined) {
            if (!isWhole(Number(raw.appliedCount)) || Number(raw.appliedCount) < 0
                    || Number(raw.appliedCount) > MAX_REWARD_SLOTS) return null;
            result.appliedCount = Number(raw.appliedCount);
        }
        if (raw.error !== undefined) {
            if (!isBoundedText(String(raw.error), 96, true)) return null;
            result.error = String(raw.error);
        }
        return result;
    }

    private static function normalizeTerminalMarker(raw:Object):Object {
        if (raw == null || !hasOnlyKeys(raw,
                ["v", "settlementId", "terminalState", "receipt"])
                || Number(raw.v) != 1 || !isSafeToken(String(raw.settlementId), 96)
                || (raw.terminalState != "claimed" && raw.terminalState != "abandoned"
                    && raw.terminalState != "stashed" && raw.terminalState != "error")) return null;
        var receipt:Object = normalizeTerminalReceipt(raw.receipt, String(raw.terminalState));
        if (receipt == null || !samePlainValue(raw.receipt, receipt, 0)) return null;
        return {v:1, settlementId:String(raw.settlementId),
            terminalState:String(raw.terminalState), receipt:receipt};
    }

    private static function isManifestSubset(candidate:Array, original:Array):Boolean {
        if (!(candidate instanceof Array) || !(original instanceof Array)
                || candidate.length > original.length) return false;
        var originalIndex:Number = 0;
        for (var i:Number = 0; i < candidate.length; i++) {
            var row:Object = candidate[i];
            while (originalIndex < original.length
                    && Number(original[originalIndex].slot) < Number(row.slot)) originalIndex++;
            if (originalIndex >= original.length
                    || Number(original[originalIndex].slot) != Number(row.slot)
                    || !samePlainValue(original[originalIndex].item, row.item, 0)) return false;
        }
        return true;
    }

    private static function sameManifest(left:Object, right:Object):Boolean {
        if (!(left instanceof Array) || !(right instanceof Array)
                || left.length != right.length) return false;
        for (var i:Number = 0; i < left.length; i++) {
            if (Number(left[i].slot) != Number(right[i].slot)
                    || !samePlainValue(left[i].item, right[i].item, 0)) return false;
        }
        return true;
    }

    private static function cloneSaveValue(value, depth:Number):Object {
        if (depth > 8) return null;
        if (value === null) return {success:true, value:null};
        var kind:String = typeof value;
        if (kind == "string") {
            if (!isBoundedText(String(value), MAX_RECEIPT_FINGERPRINT_LENGTH, true)) return null;
            return {success:true, value:String(value)};
        }
        if (kind == "number") {
            if ((Number(value) - Number(value)) != 0) return null;
            return {success:true, value:Number(value)};
        }
        if (kind == "boolean") return {success:true, value:value === true};
        if (kind != "object" || value === undefined) return null;
        if (value instanceof Array) {
            if (value.length > 64) return null;
            var arrayCopy:Array = [];
            for (var i:Number = 0; i < value.length; i++) {
                var child:Object = cloneSaveValue(value[i], depth + 1);
                if (child == null || child.success !== true) return null;
                arrayCopy.push(child.value);
            }
            return {success:true, value:arrayCopy};
        }
        var objectCopy:Object = {};
        var count:Number = 0;
        for (var key:String in value) {
            if (typeof value.hasOwnProperty == "function" && !value.hasOwnProperty(key)) continue;
            if (!isBoundedText(key, 64, false) || key.substr(0, 2) == "__"
                    || key == "constructor" || key == "prototype"
                    || key == "hasOwnProperty") return null;
            count++;
            if (count > 64) return null;
            child = cloneSaveValue(value[key], depth + 1);
            if (child == null || child.success !== true) return null;
            objectCopy[key] = child.value;
        }
        return {success:true, value:objectCopy};
    }

    private static function clonePlainValue(value, depth:Number) {
        var cloned:Object = cloneSaveValue(value, depth);
        return cloned == null || cloned.success !== true ? null : cloned.value;
    }

    private static function samePlainValue(left, right, depth:Number):Boolean {
        if (depth > 8 || typeof left != typeof right) return false;
        if (left === null || right === null || typeof left != "object") return left === right;
        var leftArray:Boolean = left instanceof Array;
        if (leftArray != (right instanceof Array)) return false;
        if (leftArray) {
            if (left.length != right.length) return false;
            for (var i:Number = 0; i < left.length; i++) {
                if (!samePlainValue(left[i], right[i], depth + 1)) return false;
            }
            return true;
        }
        var leftCount:Number = 0;
        for (var key:String in left) {
            if (typeof left.hasOwnProperty == "function" && !left.hasOwnProperty(key)) continue;
            leftCount++;
            if (!right.hasOwnProperty(key)
                    || !samePlainValue(left[key], right[key], depth + 1)) return false;
        }
        var rightCount:Number = 0;
        for (key in right) {
            if (typeof right.hasOwnProperty == "function" && !right.hasOwnProperty(key)) continue;
            rightCount++;
        }
        return leftCount == rightCount;
    }

    private static function isBoundedText(value:String, maximum:Number,
                                          allowEmpty:Boolean):Boolean {
        if (typeof value != "string" || value.length > maximum
                || (!allowEmpty && value.length < 1)) return false;
        for (var i:Number = 0; i < value.length; i++) {
            var code:Number = value.charCodeAt(i);
            if (code < 32 || code == 127 || (code >= 128 && code <= 159)) return false;
        }
        return true;
    }

    private static function isCount(value):Boolean {
        return typeof value == "number" && isWhole(Number(value))
            && Number(value) >= 0 && Number(value) <= MAX_SAFE_INTEGER;
    }

    /** focused TestLoader 只读投影与隔离复位。 */
    /** 只读 admission 与存档共用同一 v1/v2 校验；不升级旧报告。 */
    public static function normalizeSettlementReport(report:Object):Object {
        return normalizePersistedReport(report);
    }

    public static function testOnlyBattleReport():Object {
        return _run == null ? null : buildReport();
    }

    public static function testOnlySnapshot():Object {
        if (_run == null) return null;
        return {
            runId:_run.runId,
            revision:_run.revision,
            outcome:_run.outcome,
            life:_run.life,
            activeFrames:_run.activeFrames,
            totalKills:_run.totalKills,
            settlement:_run.settlement,
            settlementId:_run.settlementId,
            remainingRewards:_run.remainingRewards,
            report:_preparedReport,
            inventory:_preparedInventory,
            returnRequested:_returnRequested,
            returnFailure:getReturnFailureReason(),
            canRetryReturn:canRetryReturnBase(),
            settlementStarted:_settlementStarted,
            deliverAfterSettlement:_deliverAfterSettlement
        };
    }

    public static function testOnlyReset():Void {
        resetAuthorityForRestart();
    }

    /** 只供游戏整体 restart/dispose 调用；普通场景入口不得绕过生命周期门。 */
    public static function resetForRestart():Void {
        resetAuthorityForRestart();
    }

    private static function resetAuthorityForRestart():Void {
        leaveStageLocation();
        org.flashNight.arki.stageSelect.StageAdmissionBridge.reset();
        org.flashNight.arki.scene.StageReturnSelection.reset();
        org.flashNight.arki.scene.StageReturnOptions.reset();
        org.flashNight.arki.scene.StageReturnFlow.reset();
        _stageStartOrigin = null;
        _run = null;
        _sceneRevive = null;
        _sceneReadyWorld = null;
        _processedIntents = {};
        _preparedInventory = null;
        _preparedReport = null;
        _settlementStarted = false;
        _returnRequested = false;
        _returnAttempt = null;
        _returnFailure = null;
        _victoryCompletionCommitted = false;
        _deliverAfterSettlement = false;
        _stageStartReservation = null;
        _testDeliverableResolver = null;
        _testDeliverableNavigator = null;
        _deliverNavigationFlight = null;
    }

    public static function testOnlySetDeliverableHooks(
            resolver:Function, navigator:Function):Void {
        _testDeliverableResolver = resolver;
        _testDeliverableNavigator = navigator;
    }

}
