import org.flashNight.arki.scene.*;

import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine;

/*
WaveSpawner 波次刷怪器，通过波次控制关卡流程，完全覆盖原版无限过图的功能。
——————————————————————————————————————————
*/
class org.flashNight.arki.scene.WaveSpawner {
    public static var instance:WaveSpawner; // 单例引用
    private var sceneManager:SceneManager; // SceneManager单例
    private var stageManager:StageManager; // StageManager单例
    private var linearEngine:LinearCongruentialEngine; // 线性插值随机数引擎单例
    private var waveSpawnWheel:WaveSpawnWheel; // WaveSpawnWheel实例
    public var gameworld:MovieClip; // 当前gameworld

    private var stageInfo:StageInfo; // 关卡信息
    private var waveInfo:Array; // 波次信息

    public var finishRequirement:Number;

    public var totalWave = 0; // 总波次
    public var currentWave:Number = -1; // 当前波次
    public var countDownTime:Number = 0; // 当前计时
    public var waveTime:Number = 0; // 当前波次总时长
    private var waveInitialEnemyCount:Number = 0; // 本波刷怪登记完成后的初始总敌数

    public var tickCount:Number;

    public var spawnPoints:Array; // 出生点影片剪辑列表

    public var getLeft:Function; // 左侧出怪位置函数
    public var getRight:Function; // 右侧出怪位置函数

    public var isActive:Boolean;
    public var isFinished:Boolean;

    // 世界身份使用存活时捕获的普通对象；MC 同路径重建不能承接旧波次。
    private var sceneOwner:Object;
    private var sceneStage:Number;
    public var scheduleGeneration:Number = 0;
    private var pendingWave:Object;
    private var arrivals:Object; // 仅由场景演出按需创建，不持有出生票
    // 暂停可能在一次 spawn/event 中建立；恢复只续未完成的子步，不重放快队列。
    private var tickPhase:Number = 0;
    private var placement:Object; // 生成冷路径复用的坐标缓冲，不在帧循环分配


    /**
     * 单例获取：返回全局唯一实例
     */
    public static function getInstance():WaveSpawner {
        return instance || (instance = new WaveSpawner());
    }

    // ————————————————————————
    // 构造函数（私有）
    // ————————————————————————
    private function WaveSpawner() {
        linearEngine = LinearCongruentialEngine.getInstance();
        placement = {};
    }


    /** Bind spawn coordinates/depth before Start events; do not start waves here. */
    public function prepareScene(_stageInfo:StageInfo):Void {
        if (arrivals != null) cancelArrivals();
        sceneManager = SceneManager.instance;
        stageManager = StageManager.instance;
        gameworld = sceneManager.gameworld;
        sceneOwner = StageReturnFlow.worldIdentity(gameworld);
        WaveSpawnLedger.beginWorld(gameworld);
        sceneStage = stageManager.currentStage;
        spawnPoints = stageManager.spawnPoints;
        stageInfo = _stageInfo;
        // 保留公开 getLeft/getRight 入口；实际选点统一由 resolver 读取现役环境。
        this.getLeft = this.defaultGetLeft;
        this.getRight = this.defaultGetRight;

    }

    public function init(_stageInfo:StageInfo):Void{
        prepareScene(_stageInfo);
        scheduleGeneration++;
        pendingWave = null;
        tickPhase = 0;
        waveSpawnWheel = WaveSpawnWheel.instance;
        waveSpawnWheel.init();
        waveInfo = stageInfo.waveInfo;

        totalWave = waveInfo.length;
        currentWave = 0;
        countDownTime = 0;
        waveTime = 0;
        waveInitialEnemyCount = 0;

        isActive = true;
        isFinished = false;
        tickCount = 0;

        // 订阅frameUpdate事件，以控制刷怪和计时
        // gameworld.dispatcher.subscribeGlobal("frameUpdate", this.tick, this);

        gameworld.dispatcher.subscribe("ForceFinishWave", this.forceFinishWave, this);

        // 即使 Start 已暂停，也先启用现役帧泵的恢复驱动；登记/开门/HUD 仍由事务提交。
        startWave();
    }

    public function close():Void{
        if (arrivals != null) cancelArrivals();
        pendingWave = null;
        tickPhase = 0;
        scheduleGeneration++;
        // 幂等检查
        if (!isActive && gameworld == null) {
            return;
        }

        if (waveSpawnWheel != null) {
            waveSpawnWheel.clear();
        }

        isActive = false;

        // gameworld.dispatcher.unsubscribeGlobal("frameUpdate", this.tick);
        if (gameworld != null && sceneOwner != null && sceneOwner === gameworld.__stageReturnWorldIdentity) {
            gameworld.dispatcher.unsubscribe("ForceFinishWave", this.forceFinishWave);
        }
        gameworld = null;
        sceneOwner = null;

        stageInfo = null;
        waveInfo = null;
        spawnPoints = null;

        finishRequirement = 0;
        waveInitialEnemyCount = 0;

        getLeft = null;
        getRight = null;
    }

    /**
     * 完整清理方法（幂等）
     * 断开所有循环引用，释放对gameworld、MovieClip的强引用
     * 用于游戏重启时的彻底清理
     */
    public function dispose():Void {
        // 先执行普通关闭
        close();

        // 断开与其他单例的循环引用
        sceneManager = null;
        stageManager = null;
        waveSpawnWheel = null;
        linearEngine = null;

        // 重置状态
        totalWave = 0;
        currentWave = -1;
        countDownTime = 0;
        waveTime = 0;
        waveInitialEnemyCount = 0;
        tickCount = 0;
        isFinished = false;
    }

    /**
     * 重置单例状态（用于游戏重启后重新初始化）
     */
    public function reset():Void {
        dispose();
        // 重新获取随机数引擎（它是无状态的）
        linearEngine = LinearCongruentialEngine.getInstance();
    }


    private static function isHostileSpawnEntry(info:Object):Boolean {
        return WaveSpawnLedger.faction(info) === 1;
    }


    public function isCurrentScene():Boolean {
        return isActive === true && gameworld != null && gameworld === _root.gameworld
            && sceneOwner != null && sceneOwner === gameworld.__stageReturnWorldIdentity
            && stageManager.gameworld === gameworld && stageManager.currentStage === sceneStage
            && stageManager.isActive === true && stageManager.isFinished !== true
            && stageManager.isFailed !== true;
    }

    /** 冷路径观测面。待提交期间 currentWave/HUD/配额仍属于上一已提交波次。 */
    public function hasPendingWave():Boolean { return pendingWave != null; }

    public function startWave():Void {
        if (!isCurrentScene() || isFinished || pendingWave != null) return;
        pendingWave = {owner:sceneOwner, generation:scheduleGeneration, info:stageInfo,
            from:currentWave, nextWave:currentWave, ready:true};
        commitPendingWave();
    }

    private function commitPendingWave():Void {
        var pending:Object = pendingWave;
        if (pending == null || pending.ready !== true) return;
        if (!isCurrentScene() || pending.owner !== sceneOwner
                || pending.generation !== scheduleGeneration || pending.info !== stageInfo
                || pending.from !== currentWave) {
            pendingWave = null;
            return;
        }
        if (_root.暂停 === true || gameworld.__stageIntroExecutionHeld === true
                || gameworld.__combatAdmitted === false
                || org.flashNight.arki.dialogue.NativeDialogueService.isCompletingStage()) return;
        var gate:Object = gameworld.__playerSceneGate;
        if (gate != null && (!PlayerSceneLifecycle.isReady(gate) || gate.started !== true
                || gate.published !== true)) return;

        // 先撤销 ready 再产生副作用；同步 WaveStarted 重入不可二次提交/提前结束。
        pending.ready = false;
        if (pending.nextWave < totalWave) {
            var complete:Boolean = commitWaveStart(pending);
            if (pendingWave === pending) {
                if (complete) pendingWave = null;
                else pending.ready = true;
            }
        } else {
            currentWave = pending.nextWave;
            pendingWave = null;
            isFinished = true;
            waveSpawnWheel.clear();
            if (totalWave >= 3) _root.最上层发布文字提示(_root.获得翻译("所有波次结束"));
            if (pending.generation !== scheduleGeneration || !isCurrentScene()) return;
            stageManager.clearStage();
        }
    }

    private function commitWaveStart(pending:Object):Boolean {
        var generation:Number = scheduleGeneration;
        var subWaveInfo = waveInfo[pending.nextWave];
        if(subWaveInfo == null) {
            _root.发布消息("敌人波次数据异常！");
            stageManager.failStage();
            return false;
        }
        if (pending.prepared !== true) {
            pending.prepared = true;
            pending.entryIndex = 1;
            pending.entryPrepared = false;
            pending.hiddenDelays = {};
            tickCount = 0;
            tickPhase = 0;
            finishRequirement = isNaN(subWaveInfo[0].FinishRequirement) ? 0 : subWaveInfo[0].FinishRequirement;
            countDownTime = 0;
            waveTime = Number(subWaveInfo[0].Duration) > 0 ? Number(subWaveInfo[0].Duration) : 0;
        }

        // 出生门回调也可能同步申请暂停。冷事务保存游标/登记闩，恢复不重复计数或开门。
        var hideSpawnPoints:Object = pending.hiddenDelays;
        // 遍历刷怪列表
        while (pending.entryIndex < subWaveInfo.length) {
            var i:Number = pending.entryIndex;
            var 兵种信息 = subWaveInfo[i];
            //根据难度决定是否刷怪
            if (pending.entryPrepared !== true && 兵种信息.DifficultyMax && _root.计算难度等级(兵种信息.DifficultyMax) < _root.难度等级){
                pending.entryIndex++;
                continue;
            }
            if(pending.entryPrepared !== true && 兵种信息.DifficultyMin && _root.计算难度等级(兵种信息.DifficultyMin) > _root.难度等级){
                pending.entryIndex++;
                continue;
            }
            //计算总敌人数
            var quantity = 兵种信息.Quantity;
            var isHostile:Boolean = isHostileSpawnEntry(兵种信息);
            var spawnIndex = 兵种信息.SpawnIndex;
            if (pending.entryPrepared !== true) {
                pending.entryPrepared = true;
                var source:MovieClip = spawnIndex > -1 ? spawnPoints[spawnIndex] : gameworld.地图;
                WaveSpawnLedger.prepareSource(gameworld, source);
                if(spawnIndex > -1){
                    var spawnPoint = spawnPoints[spawnIndex];
                    if(isHostile) WaveSpawnLedger.addHostileQuota(gameworld, spawnPoint, quantity);
                    // 延迟先保存再开门；回调暂停后仍可接续同一 entry。
                    if(spawnPoint.Hide){
                        spawnPoint.Hide = false;
                        hideSpawnPoints[spawnIndex] = spawnPoint.Delay > 0 ? spawnPoint.Delay : 1000;
                        spawnPoint.gotoAndPlay("生成");
                        if (!canContinueWaveCommit(pending, generation)) return false;
                    }
                }else if(isHostile){
                    WaveSpawnLedger.addHostileQuota(gameworld, gameworld.地图, quantity);
                }
            }
            if(hideSpawnPoints[spawnIndex] > 0 && 兵种信息.Delay < hideSpawnPoints[spawnIndex]) 兵种信息.Delay = hideSpawnPoints[spawnIndex];
            //将刷怪托管到专用时间轮
            if(兵种信息.TriggerEvent.EventName){
                if(兵种信息.TriggerEvent.Parameters) 兵种信息.TriggerEvent.Parameters = ObjectUtil.toArray(兵种信息.TriggerEvent.Parameters);
                waveSpawnWheel.subscribeSpawnEvent(quantity, 兵种信息.Interval, 兵种信息.Delay, 兵种信息.Attribute, i, pending.nextWave, 兵种信息.TriggerEvent);
            }else{
                waveSpawnWheel.addTask(quantity, 兵种信息.Interval, 兵种信息.Delay, 兵种信息.Attribute, i, pending.nextWave);
            }
            pending.entryIndex++;
            pending.entryPrepared = false;
            // 非法配置可同步 failStage→close；不能在已退休世界继续发布 HUD/WaveStarted。
            if (!canContinueWaveCommit(pending, generation)) return false;
        }

        // 刷怪配额全部登记完成后再推送首帧结构化波次状态，消除首帧残敌=0跳变
        currentWave = pending.nextWave;
        pending.from = currentWave;
        if (pending.hudPublished !== true) {
            pending.hudPublished = true;
            var initialEnemies:Number = getEnemyCount();
            waveInitialEnemyCount = initialEnemies > 0 ? Math.floor(initialEnemies) : 0;
            pushWaveSnapshot(waveTime, waveInitialEnemyCount);
            if (!canContinueWaveCommit(pending, generation)) return false;
        }

        // 发布波次开始事件
        if (pending.fieldQueued !== true) {
            pending.fieldQueued = true;
            org.flashNight.arki.scene.Cf6Type61Service.queueField(gameworld,currentWave+1,"primary");
            if (!canContinueWaveCommit(pending, generation)) return false;
        }
        // 在暂停和开场对白真正放行后才交出波次，装饰不改变出生或流程。
        if (gameworld.__mapForeground != undefined) {
            gameworld.__mapForeground.wave = currentWave + 1;
            gameworld.__mapForeground.started = org.flashNight.arki.render.CombatFxBridge.lightTick();
        }
        gameworld.dispatcher.publish("WaveStarted", currentWave);
        return true;
    }

    private function canContinueWaveCommit(pending:Object, generation:Number):Boolean {
        return pendingWave === pending && generation === scheduleGeneration && isCurrentScene()
            && !isFinished && _root.暂停 !== true && gameworld.__stageIntroExecutionHeld !== true
            && gameworld.__combatAdmitted !== false;
    }

    private function pushWaveSnapshot(remainingSec:Number, enemyCount:Number):Void {
        var sm:Object = _root.server;
        var duration:Number = waveTime > 0 ? Math.floor(waveTime) : 0;
        var rem:Number = remainingSec > 0 ? Math.floor(remainingSec) : 0;
        var req:Number = isNaN(finishRequirement) ? 0 : Math.floor(finishRequirement);
        var initE:Number = waveInitialEnemyCount > 0 ? Math.floor(waveInitialEnemyCount) : 0;
        var curE:Number = enemyCount > 0 ? Math.floor(enemyCount) : 0;
        // 未握手或断线时也记录最新已提交的波次，重连不读取半提交的刷怪器。
        if (sm != null && sm.isSocketConnected === true && !org.flashNight.arki.scene.StageRunSession.supportsStageHub()) {
            sm.sendSocketMessage(legacyWaveFrame(currentWave + 1, totalWave, duration, rem, curE));
        }
        var mode:String;
        if (req < 0 && duration > 0) {
            mode = "hold";
        } else if (req < 0) {
            mode = "event";
        } else if (duration > 0) {
            mode = "timed";
        } else if (totalWave > 1) {
            mode = "wave";
        } else {
            mode = "single";
        }
        var subIdx:Number = 0;
        var subTotal:Number = 0;
        if (stageManager != null) {
            var count:Number = stageManager.getSubStageCount();
            if (count > 1 && stageManager.currentStage >= 0) {
                subIdx = stageManager.currentStage + 1;
                subTotal = count;
            }
        }
        org.flashNight.arki.scene.StageRunSession.commitStageWave("2|" + (currentWave + 1) + "|" + totalWave + "|"
            + duration + "|" + rem + "|" + req + "|" + initE + "|" + curE
            + "|" + mode + "|" + subIdx + "|" + subTotal);
    }

    /** 老启动器把 W2|... 当作第 2 波。握手前始终发送它能识别的固定格式。 */
    public static function legacyWaveFrame(wave:Number, total:Number, duration:Number, remaining:Number, enemies:Number):String {
        if (duration <= 0 && total <= 1) return "W隐藏";
        var clock:String = "";
        if (duration > 0) {
            var minutes:Number = Math.floor(remaining / 60);
            var seconds:Number = remaining % 60;
            clock = (minutes < 10 ? "0" : "") + minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
        }
        return "W" + wave + "|" + total + "|" + clock + "|" + (duration > 0 ? "计时" : "波次") + "|" + enemies;
    }

    public function tick():Void{
        if (!isCurrentScene() || isFinished || gameworld.__stageIntroExecutionHeld === true
                || gameworld.__combatAdmitted === false || _root.暂停 === true
                || _root.server.gameFrameAdvanced === false
                || org.flashNight.arki.dialogue.NativeDialogueService.isCompletingStage()) return;
        var generation:Number = scheduleGeneration;
        if (pendingWave != null) {
            commitPendingWave();
            if (pendingWave != null || generation !== scheduleGeneration
                    || !canContinueTick(generation)) return;
        }
        if (tickPhase == 0) {
            tickCount++;
            tickPhase = 1;
            waveSpawnWheel.minHeapTick();
            if (!canContinueTick(generation)) return;
        }
        if (tickPhase == 1) {
            if (tickCount % 3 == 0 && waveSpawnWheel.slotTick() === false) return;
            tickPhase = 2;
            if (!canContinueTick(generation)) return;
        }
        if (tickPhase == 2) {
            if (tickCount % 30 == 0 && waveSpawnWheel.longDelaySlotTick() === false) return;
            tickPhase = 3;
            if (!canContinueTick(generation)) return;
        }
        tickPhase = 0;
        if (tickCount % 30 == 0) clockTick();
    }

    private function canContinueTick(generation:Number):Boolean {
        return generation === scheduleGeneration && isCurrentScene() && !isFinished
            && pendingWave == null && _root.暂停 !== true
            && gameworld.__stageIntroExecutionHeld !== true && gameworld.__combatAdmitted !== false;
    }


    public function clockTick():Void{
        if(!isActive || isFinished || pendingWave != null || _root.暂停 === true) return;
        countDownTime++;

        var emenyCount = getEnemyCount();
        var total_sec:Number = waveTime > 0 ? (waveTime - countDownTime) : 0;
        pushWaveSnapshot(total_sec, emenyCount);

        if (emenyCount <= finishRequirement || (waveTime > 0 && total_sec <= 0)){
            finishWave();
        }
    }

    public function finishWave():Void{
        if (!isCurrentScene() || isFinished || pendingWave != null) return;
        // 分发前放置一次性栅栏；监听者可开对白、重入、失败或换场。
        var pending:Object = {owner:sceneOwner, generation:scheduleGeneration, info:stageInfo,
            from:currentWave, nextWave:currentWave + 1, ready:false};
        pendingWave = pending;
        // 发布波次结束事件
        org.flashNight.arki.scene.Cf6Type61Service.finishField(gameworld,currentWave+1);
        if (pendingWave !== pending || pending.generation !== scheduleGeneration || !isCurrentScene()) return;
        if (arrivals != null) cancelArrivals(currentWave);
        if (gameworld.__mapForeground != undefined && currentWave + 1 >= totalWave) {
            gameworld.__mapForeground.ended = true;
        }
        gameworld.dispatcher.publish("WaveFinished", currentWave);
        if (pendingWave !== pending) return;
        pending.ready = true;
        commitPendingWave();
    }

    public function forceFinishWave():Void{
        // 强制下一波命令，通过把finishRequirement改为999简单实现
        finishRequirement = 999;
    }


    public function failSpawnConfiguration(reason:String, waveIndex:Number, index:Number):Void {
        trace("[WaveSpawnFailure] " + reason + " stage=" + _root.当前关卡名
            + " wave=" + waveIndex + " entry=" + index);
        if (typeof _root.发布消息 === "function") _root.发布消息("关卡刷怪失败：" + reason);
        // 终结当前运行而非吞掉有效配额；failStage 会撤销调度与 pending 启动事务。
        if (stageManager != null && gameworld === _root.gameworld) stageManager.failStage();
        else close();
    }

    private static function enemyParameters(attribute:Object, 兵种信息:Object, spawnIndex, side:Number):Object {
        var enemyPara:Object = ObjectUtil.clone(attribute);
        enemyPara.等级 = isNaN(兵种信息.Level) ? 1 : Number(兵种信息.Level);
        enemyPara.兵种名 = null;
        if (兵种信息.Parameters) ObjectUtil.cloneParameters(enemyPara, 兵种信息.Parameters);
        if (spawnIndex === "front" && 兵种信息.Parameters.方向 === undefined) delete enemyPara.方向;
        // 登记、准入和实际模板初始化共享同一阵营解释；中立值仍保留。
        if (side === 1) enemyPara.是否为敌人 = true;
        else if (side === -1) enemyPara.是否为敌人 = false;

        return enemyPara;
    }

    /** loadMovie 会清空占位元件。外部演出可在场景实例就绪后再登记。 */
    public function canPrepareArrival(carrier:MovieClip):Boolean {
        return isCurrentScene() && !isFinished && gameworld.__noahMotherEncounter == null
            && carrier != null && carrier._parent === gameworld && gameworld[carrier._name] === carrier
            && WaveArrival.isCarrierReady(carrier);
    }

    /**
     * wave / entry 从 0 开始。同一条单体预约只交给一个载具，显式确认其模板兼容。
     * 不提前消费时间轮、限流、关卡事件、出生票或随机坐标；不可接管时返回 null。
     */
    public function prepareArrival(carrier:MovieClip, wave:Number, entry:Number, linkage:String, dir:String):WaveArrival {
        if (!canPrepareArrival(carrier) || wave !== Math.floor(wave) || wave < currentWave || wave >= totalWave
                || entry !== Math.floor(entry) || entry < 0 || entry + 1 >= waveInfo[wave].length) return null;
        var info:Object = waveInfo[wave][entry + 1];
        if (info == null || info.Attribute.兵种名 !== linkage || !linkage || Number(info.Quantity) !== 1
                || WaveSpawnLedger.faction(info) !== 1 || info.InstanceName || info.TriggerEvent.EventName
                || info.DifficultyMin || info.DifficultyMax || info.Parameters.cf6FixedSlots !== undefined) return null;
        var key:String = wave + "_" + entry;
        if (arrivals == null) arrivals = {};
        var current:WaveArrival = arrivals[key];
        if (current != null && !current.closed) return current.heldBy(carrier) ? current : null;
        var params:Object = enemyParameters(info.Attribute, info, info.SpawnIndex, 1);
        if (params.登场动画 || params.focusHudRole || params.__waveSpawnTicket != undefined
                || gameworld[info.Attribute.名字 + "_" + wave + "_" + (entry + 1) + "_1"] != undefined) return null;
        var slot:WaveArrival = new WaveArrival(carrier, wave, entry, scheduleGeneration, linkage, dir);
        if (!slot.load(params)) {
            slot.cancel();
            return null;
        }
        arrivals[key] = slot;
        return slot;
    }

    private function cancelArrivals(through:Number):Void {
        for (var key:String in arrivals) {
            var slot:WaveArrival = arrivals[key];
            if (through != undefined && slot.wave > through) continue;
            delete arrivals[key];
            slot.cancel();
        }
        if (through == undefined) arrivals = null;
    }

    public function spawn(attribute:Object, index:Number, waveIndex:Number, quantity:Number, spawnOrdinal:Number):Boolean{
        if (!isCurrentScene() || isFinished) return false;
        var generation:Number = scheduleGeneration;
        var 兵种信息 = waveInfo[waveIndex][index];
        if (兵种信息 == undefined || attribute == undefined || typeof attribute.兵种名 !== "string"
                || length(attribute.兵种名) === 0) {
            failSpawnConfiguration("invalid_unit", waveIndex, index); return false;
        }
        var spawnIndex = 兵种信息.SpawnIndex;
        var localPoint:Boolean = spawnIndex > -1;
        var spawnPiontInstance:MovieClip = localPoint ? spawnPoints[spawnIndex] : gameworld.地图;
        if (spawnPiontInstance == undefined || (localPoint && Number(spawnIndex) !== Math.floor(Number(spawnIndex)))) {
            failSpawnConfiguration("invalid_spawn_point", waveIndex, index); return false;
        }
        var side:Number = WaveSpawnLedger.faction(兵种信息);
        var managed:Boolean = side === -1 && 兵种信息.AllyCapacityExempt !== true;
        if (!WaveSpawnLedger.canSpawn(gameworld, spawnPiontInstance, side, managed,
                stageInfo.basicInfo.AllyQuantityMax, localPoint ? spawnPiontInstance.QuantityMax : 0)) return false;

        var enemyPara:Object = enemyParameters(attribute, 兵种信息, spawnIndex, side);
        var instanceName:String;
        if (兵种信息.InstanceName) {
            instanceName = 兵种信息.InstanceName;
            enemyPara.publishStageEvent = true;
        } else {
            instanceName = attribute.名字 + "_" + waveIndex + "_" + index + "_" + quantity;
        }
        var fixedPosition:Object;
        if (兵种信息.Parameters.cf6FixedSlots !== undefined)
            fixedPosition = org.flashNight.arki.scene.Cf6SoldierRoster.prepare(兵种信息, spawnOrdinal, enemyPara);
        var spawnX:Number = fixedPosition == null ? 兵种信息.x : fixedPosition.x;
        var spawnY:Number = fixedPosition == null ? 兵种信息.y : fixedPosition.y;
        if (isNaN(spawnX) || isNaN(spawnY)) {
            if (localPoint && ((spawnPiontInstance._x-spawnPiontInstance._x) != 0
                    || (spawnPiontInstance._y-spawnPiontInstance._y) != 0)) {
                failSpawnConfiguration("placement:invalid_point",waveIndex,index); return false;
            }
            if (spawnIndex === "door") {
                spawnX = gameworld.门1._x + 0.5 * gameworld.门1._width;
                spawnY = gameworld.门1._y + 0.5 * gameworld.门1._height;
                if ((spawnX-spawnX) != 0 || (spawnY-spawnY) != 0) {
                    failSpawnConfiguration("placement:invalid_exit_portal",waveIndex,index); return false;
                }
            }
        }
        if (!localPoint && spawnIndex !== "door" && (isNaN(spawnX) || isNaN(spawnY))) {
            SpawnPlacementResolver.resolveEdge(placement,spawnIndex,gameworld,stageManager.environment,random(3),linearEngine.nextFloat());
            if (placement.available !== true) {
                // 无合法站立点是地图配置错误，不是可重试空间占用；在登记票据之前终结。
                failSpawnConfiguration("placement:" + placement.reason,waveIndex,index); return false;
            }
            spawnX = placement.x; spawnY = placement.y;
        }
        enemyPara.cf6SpawnWave = waveIndex + 1;
        enemyPara.cf6SpawnEntry = index - 1;
        enemyPara.cf6SpawnOrdinal = spawnOrdinal;
        if (attribute.兵种名 == "敌人-CF6大刀机器人") {
            // 在 attachMovie 之前绑定。出生重试与相邻入口交错不能消耗别人的位置。
            var bladeSlot:Number = spawnOrdinal;
            for (var prior:Number=1; prior<index; prior++) {
                var entryInfo:Object=waveInfo[waveIndex][prior];
                if (Number(entryInfo.Attribute.单位编号)==465) bladeSlot+=Number(entryInfo.Quantity);
            }
            org.flashNight.gesh.string.Cf6NameRandomizer.bindBladebotSlot(enemyPara,
                stageManager.currentBookMapId(),waveIndex+1,bladeSlot);
        }
        org.flashNight.arki.hud.FocusTargetHudService.stampSpawn(gameworld, enemyPara);
        var ticket:Object = WaveSpawnLedger.reserve(gameworld, spawnPiontInstance, side, managed);
        ticket.name = instanceName;
        ticket.generation = generation;
        enemyPara.__waveSpawnTicket = ticket;
        var birthWorld:MovieClip = gameworld;
        var born:MovieClip;
        try {
            born = spawnEnemy(attribute.兵种名, instanceName, enemyPara, spawnIndex,
                spawnX, spawnY);
        } catch (birthError) {
            WaveSpawnLedger.abortBirth(ticket);
            if (generation === scheduleGeneration && isCurrentScene())
                failSpawnConfiguration("birth_exception:" + birthError, waveIndex, index);
            return false;
        }
        if (generation !== scheduleGeneration || !isCurrentScene() || isFinished) {
            WaveSpawnLedger.abortBirth(ticket);
            return false;
        }
        if (WaveSpawnLedger.commit(ticket, born)) return true;
        WaveSpawnLedger.abortBirth(ticket);
        // 同步切场/撤销已让旧任务失效。开门暂停和尸母数量闸保留有限配额。
        if (generation !== scheduleGeneration || !isCurrentScene()
                || birthWorld.__stageReturnWorldIdentity !== ticket.ledger.identity
                || ticket.ledger.open !== true || gameworld !== birthWorld) return false;
        if (ticket.retryable === true && born == undefined) return false;
        failSpawnConfiguration("birth_not_committed", waveIndex, index);
        return false;
    }

    public function spawnEnemy(id:String, instanceName:String, initObject, spawnIndex, x:Number, y:Number):MovieClip{
        // 优先使用兵种自带的坐标
        var spawnPiontInstance = spawnIndex > -1 ? spawnPoints[spawnIndex] : gameworld.地图;
        if (spawnIndex > -1){
            //优先使用兵种自带的坐标，若无自带坐标则使用出生点坐标并调用开门动画
            if(isNaN(x) || isNaN(y)){
                x = spawnPiontInstance._x;
                y = spawnPiontInstance._y;
                if(spawnPiontInstance.Identifier){
                    y += isNaN(spawnPiontInstance.Offset) ? 2 : spawnPiontInstance.Offset; //生成位置从出生点向下平移2像素避免被出生点碰撞箱卡住，也可手动设置
                    // 事件演员不携带票，保留即时生成。普通出生点开门可同步暂停或过图。
                    var ticket:Object = initObject.__waveSpawnTicket;
                    if (ticket == undefined) {
                        spawnPiontInstance.开门();
                    } else {
                        var entry:Object = waveInfo[initObject.cf6SpawnWave - 1][initObject.cf6SpawnEntry + 1];
                        var resume:Object = entry.__waveDoorResume;
                        if (resume == null || resume.generation !== ticket.generation
                                || resume.ordinal !== initObject.cf6SpawnOrdinal) {
                            spawnPiontInstance.开门();
                        }
                        if (!canContinueTick(ticket.generation)) {
                            if (isCurrentScene() && !isFinished && ticket.generation === scheduleGeneration) {
                                entry.__waveDoorResume = {generation:ticket.generation, ordinal:initObject.cf6SpawnOrdinal};
                                ticket.retryable = true;
                            }
                            return null;
                        }
                        if (resume != null) delete entry.__waveDoorResume;
                    }
                }
                var biasX:Number = Number(spawnPiontInstance.BiasX);
                var biasY:Number = Number(spawnPiontInstance.BiasY);
                if (isNaN(biasX) || (biasX-biasX) != 0) biasX = 0;
                if (isNaN(biasY) || (biasY-biasY) != 0) biasY = 0;
                biasX = Math.abs(biasX); biasY = Math.abs(biasY);
                if (!(biasX > 0) || !(biasY > 0)) { biasX = 0; biasY = 0; }
                SpawnPlacementResolver.resolvePoint(placement,spawnPiontInstance,y-spawnPiontInstance._y,
                    biasX > 0 ? linearEngine.randomIntegerStrict(-biasX,biasX) : 0,
                    biasY > 0 ? linearEngine.randomIntegerStrict(-biasY,biasY) : 0);
                if (placement.available !== true) {
                    trace("[SpawnPlacement] " + placement.reason + " point=" + spawnIndex); return null;
                }
                x = placement.x; y = placement.y;
            }
        } else if (isNaN(x) || isNaN(y)) {
            if (spawnIndex === "door") {
                // 出口属于 portal，保留原门中心，不把作者出口静默搬到另一侧。
                x = gameworld.门1._x + 0.5 * gameworld.门1._width;
                y = gameworld.门1._y + 0.5 * gameworld.门1._height;
                if ((x-x) != 0 || (y-y) != 0) {
                    trace("[SpawnPlacement] invalid_exit_portal"); return null;
                }
            } else {
                SpawnPlacementResolver.resolveEdge(placement,spawnIndex,gameworld,stageManager.environment,random(3),linearEngine.nextFloat());
                if (placement.available !== true) {
                    trace("[SpawnPlacement] " + placement.reason); return null;
                }
                x = placement.x; y = placement.y;
            }
        }
        // Parameters 明确给出的朝向优先；front 默认始终面向实时玩家。
        if (spawnIndex === "front" && initObject.方向 == undefined) {
            var playerX:Number = gameworld[_root.控制目标]._x;
            initObject.方向 = (playerX-playerX) == 0 && x < playerX ? "右" : "左";
        }
        if(initObject.产生源 == null) initObject.产生源 = spawnPiontInstance._name;
        initObject._x = x;
        initObject._y = y;

        if (arrivals != null && initObject.__waveSpawnTicket != undefined) {
            var key:String = (initObject.cf6SpawnWave - 1) + "_" + initObject.cf6SpawnEntry;
            var slot:WaveArrival = arrivals[key];
            if (slot != null) {
                delete arrivals[key];
                var arrived:MovieClip = slot.admit(id, instanceName, initObject);
                if (arrived != null) return arrived;
                slot.cancel();
            }
        }
        return _root.加载游戏世界人物(id, instanceName, gameworld.getNextHighestDepth(), initObject);
    }



    public function getEnemyCount():Number{
        var waveInformation = waveInfo[currentWave][0];
        var count = waveInformation.MapNoCount ? 0 : WaveSpawnLedger.hostileCount(gameworld.地图);
        for(var i = 0; i < spawnPoints.length; i++){
            var pointCount:Number = WaveSpawnLedger.hostileCount(spawnPoints[i]);
            if(!spawnPoints[i].NoCount && pointCount > 0){
                count += pointCount;
            }
        }
        if(gameworld.__noahMotherEncounter!=null)count+=gameworld.__noahMotherEncounter.requiredCount();
        return count;
    }



    public function defaultGetLeft():Object{
        return SpawnPlacementResolver.resolveEdge({},"left",gameworld,stageManager.environment,0,linearEngine.nextFloat());
    }

    public function defaultGetRight():Object{
        return SpawnPlacementResolver.resolveEdge({},"right",gameworld,stageManager.environment,1,linearEngine.nextFloat());
    }
}
