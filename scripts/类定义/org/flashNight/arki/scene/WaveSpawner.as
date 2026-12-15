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
    }


    /** Bind spawn coordinates/depth before Start events; do not start waves here. */
    public function prepareScene(_stageInfo:StageInfo):Void {
        sceneManager = SceneManager.instance;
        stageManager = StageManager.instance;
        gameworld = sceneManager.gameworld;
        spawnPoints = stageManager.spawnPoints;
        stageInfo = _stageInfo;
        // 确定左右刷怪线
        var environment = stageManager.environment;
        if (environment.左侧出生线) {
            var left = environment.左侧出生线;
            this.getLeft = function() {
                return {
                    x: linearEngine.randomIntegerStrict(left.x0, left.x1),
                    y: linearEngine.randomIntegerStrict(left.y0, left.y1)
                };
            };
        } else {
            this.getLeft = this.defaultGetLeft;
        }
        if (environment.右侧出生线) {
            var right = environment.右侧出生线;
            this.getRight = function() {
                return {
                    x: linearEngine.randomIntegerStrict(right.x0, right.x1),
                    y: linearEngine.randomIntegerStrict(right.y0, right.y1)
                };
            };
        } else {
            this.getRight = this.defaultGetRight;
        }

    }

    public function init(_stageInfo:StageInfo):Void{
        prepareScene(_stageInfo);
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

        // 开始刷怪
        startWave();
    }

    public function close():Void{
        // 幂等检查
        if (!isActive && gameworld == null) {
            return;
        }

        if (waveSpawnWheel != null) {
            waveSpawnWheel.clear();
        }

        isActive = false;

        // gameworld.dispatcher.unsubscribeGlobal("frameUpdate", this.tick);
        gameworld = null;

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
        if (info == null) return false;
        var params:Object = info.Parameters;
        if (params != null && params.是否为敌人 !== undefined) {
            return params.是否为敌人 === true || params.是否为敌人 === "true";
        }
        return info.Attribute != null && (info.Attribute.是否为敌人 === true || info.Attribute.是否为敌人 === "true");
    }


    public function startWave():Void{
        tickCount = 0;
        var subWaveInfo = waveInfo[currentWave];
        if(subWaveInfo == null) _root.发布消息("敌人波次数据异常！");

        finishRequirement = isNaN(subWaveInfo[0].FinishRequirement) ? 0 : subWaveInfo[0].FinishRequirement;
        countDownTime = 0;
        if(Number(subWaveInfo[0].Duration) > 0){
            waveTime = Number(subWaveInfo[0].Duration);
        }else{
            waveTime = 0;
        }

        // 对于本轮要生成的出生点，记录其生成所需时长
        var hideSpawnPoints = {};
        // 遍历刷怪列表
        for (var i = 1; i < subWaveInfo.length; i++){
            var 兵种信息 = subWaveInfo[i];
            //根据难度决定是否刷怪
            if (兵种信息.DifficultyMax && _root.计算难度等级(兵种信息.DifficultyMax) < _root.难度等级){
                continue;
            }
            if(兵种信息.DifficultyMin && _root.计算难度等级(兵种信息.DifficultyMin) > _root.难度等级){
                continue;
            }
            //计算总敌人数
            var quantity = 兵种信息.Quantity;
            var isHostile:Boolean = isHostileSpawnEntry(兵种信息);
            var spawnIndex = 兵种信息.SpawnIndex;
            if(spawnIndex > -1){
                var spawnPoint = spawnPoints[spawnIndex];
                if(isHostile) spawnPoint.僵尸型敌人总个数 += quantity;
                // 若该出生点隐藏则令其生成，并根据其生成时长自动为该波次敌人附加延迟
                if(spawnPoint.Hide){
                    spawnPoint.Hide = false;
                    spawnPoint.gotoAndPlay("生成");
                    hideSpawnPoints[spawnIndex] = spawnPoint.Delay > 0 ? spawnPoint.Delay : 1000;
                }
                if(hideSpawnPoints[spawnIndex] > 0 && 兵种信息.Delay < hideSpawnPoints[spawnIndex]) 兵种信息.Delay = hideSpawnPoints[spawnIndex];
            }else if(isHostile){
                gameworld.地图.僵尸型敌人总个数 += quantity;
            }
            //将刷怪托管到专用时间轮
            if(兵种信息.TriggerEvent.EventName){
                if(兵种信息.TriggerEvent.Parameters) 兵种信息.TriggerEvent.Parameters = ObjectUtil.toArray(兵种信息.TriggerEvent.Parameters);
                waveSpawnWheel.subscribeSpawnEvent(quantity, 兵种信息.Interval, 兵种信息.Delay, 兵种信息.Attribute, i, currentWave, 兵种信息.TriggerEvent);
            }else{
                waveSpawnWheel.addTask(quantity, 兵种信息.Interval, 兵种信息.Delay, 兵种信息.Attribute, i, currentWave);
            }
        }

        // 刷怪配额全部登记完成后再推送首帧结构化波次状态，消除首帧残敌=0跳变
        var initialEnemies:Number = getEnemyCount();
        waveInitialEnemyCount = initialEnemies > 0 ? Math.floor(initialEnemies) : 0;
        pushWaveSnapshot(waveTime, waveInitialEnemyCount);

        // 发布波次开始事件
        org.flashNight.arki.scene.Cf6Type61Service.queueField(gameworld,currentWave+1,"primary");
        gameworld.dispatcher.publish("WaveStarted", currentWave);
    }

    private function pushWaveSnapshot(remainingSec:Number, enemyCount:Number):Void {
        var sm:Object = _root.server;
        if (sm == undefined || sm.isSocketConnected !== true) return;
        var duration:Number = waveTime > 0 ? Math.floor(waveTime) : 0;
        var rem:Number = remainingSec > 0 ? Math.floor(remainingSec) : 0;
        var req:Number = isNaN(finishRequirement) ? 0 : Math.floor(finishRequirement);
        var initE:Number = waveInitialEnemyCount > 0 ? Math.floor(waveInitialEnemyCount) : 0;
        var curE:Number = enemyCount > 0 ? Math.floor(enemyCount) : 0;
        if (!org.flashNight.arki.scene.StageRunSession.supportsStageHub()) {
            sm.sendSocketMessage(legacyWaveFrame(currentWave + 1, totalWave, duration, rem, curE));
            return;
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
        sm.sendSocketMessage("W2|" + (currentWave + 1) + "|" + totalWave + "|"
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
        if(!this.isActive || gameworld.__stageIntroExecutionHeld === true || _root.暂停 === true) return;
        this.tickCount++;
        this.waveSpawnWheel.minHeapTick();
        if(this.tickCount % 3 == 0) {
            this.waveSpawnWheel.slotTick();
            if(this.tickCount % 30 == 0) {
                this.waveSpawnWheel.longDelaySlotTick();
                this.clockTick();
            }
        }
    }


    public function clockTick():Void{
        if(!isActive || isFinished) return;
        countDownTime++;

        var emenyCount = getEnemyCount();
        var total_sec:Number = waveTime > 0 ? (waveTime - countDownTime) : 0;
        pushWaveSnapshot(total_sec, emenyCount);

        if (emenyCount <= finishRequirement || (waveTime > 0 && total_sec <= 0)){
            finishWave();
        }
    }

    public function finishWave():Void{
        if(!isActive || isFinished) return;
        // 发布波次结束事件
        org.flashNight.arki.scene.Cf6Type61Service.finishField(gameworld,currentWave+1);
        gameworld.dispatcher.publish("WaveFinished", currentWave);
        currentWave++;
        if (currentWave < totalWave){
            startWave();
        }else{
            isFinished = true;
            // 只在波次较多时显示结束消息
            if(totalWave >= 3){
                var finishMessage:String = _root.获得翻译("所有波次结束");
                _root.最上层发布文字提示(finishMessage);
            }
            stageManager.clearStage();
        }
    }

    public function forceFinishWave():Void{
        // 强制下一波命令，通过把finishRequirement改为999简单实现
        finishRequirement = 999;
    }


    public function spawn(attribute:Object, index:Number, waveIndex:Number, quantity:Number, spawnOrdinal:Number):Boolean{
        var 兵种信息 = waveInfo[waveIndex][index];
        var spawnIndex = 兵种信息.SpawnIndex;
        var spawnPiontInstance = spawnIndex > -1 ? spawnPoints[spawnIndex] : gameworld.地图;
        var enemyPara = ObjectUtil.clone(attribute);
        enemyPara.等级 = isNaN(兵种信息.Level) ? 1: Number(兵种信息.Level);
        enemyPara.兵种名 = null;

        // 设置front的敌人默认左向
        if(spawnIndex === "front"){
            enemyPara.方向 = "左";
        }
        // 加载额外参数，保证 QuantityMax 先看到覆写后的 是否为敌人
        if(兵种信息.Parameters){
            ObjectUtil.cloneParameters(enemyPara, 兵种信息.Parameters);
        }
        if (spawnIndex > -1 && spawnPiontInstance.QuantityMax > 0){
            if (enemyPara.是否为敌人 === true){
                if (spawnPiontInstance.僵尸型敌人场上实际人数 >= spawnPiontInstance.QuantityMax){
                    return false;
                }
            }else if (enemyPara.是否为敌人 === false){
                var allyAlive:Number = Number(spawnPiontInstance.友军场上实际人数);
                if (!(allyAlive > 0)) allyAlive = 0;
                if (allyAlive >= spawnPiontInstance.QuantityMax){
                    return false;
                }
            }
        }

        var id = attribute.兵种名;
        var instanceName:String;
        if(兵种信息.InstanceName){
            instanceName = 兵种信息.InstanceName;
            enemyPara.publishStageEvent = true;
        }else{
            instanceName = attribute.名字 + "_" + waveIndex + "_" + index + "_" + quantity;
        }

        var fixedPosition:Object;
        if(兵种信息.Parameters.cf6FixedSlots!==undefined)
            fixedPosition=org.flashNight.arki.scene.Cf6SoldierRoster.prepare(兵种信息,spawnOrdinal,enemyPara);
        // The authored wave/entry provenance is captured before the actor is attached.
        enemyPara.cf6SpawnWave=waveIndex+1;enemyPara.cf6SpawnEntry=index-1;enemyPara.cf6SpawnOrdinal=spawnOrdinal;
        org.flashNight.arki.hud.FocusTargetHudService.stampSpawn(gameworld, enemyPara);
        var born:MovieClip=spawnEnemy(id, instanceName, enemyPara, spawnIndex,
            fixedPosition==null?兵种信息.x:fixedPosition.x,fixedPosition==null?兵种信息.y:fixedPosition.y);
        // 本图数量闸拒绝的刷新不扣额度、不推进尸母衰竭，也不虚增出生点人数。
        if(gameworld.__noahMotherEncounter!=null && born==undefined)return false;

        if (enemyPara.是否为敌人 === true){
            spawnPiontInstance.僵尸型敌人场上实际人数++;
        }else if (enemyPara.是否为敌人 === false && spawnIndex > -1 && enemyPara.产生源 == spawnPiontInstance._name){
            var nextAllyAlive:Number = Number(spawnPiontInstance.友军场上实际人数);
            if (!(nextAllyAlive > 0)) nextAllyAlive = 0;
            spawnPiontInstance.友军场上实际人数 = nextAllyAlive + 1;
        }
        return true;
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
                    spawnPiontInstance.开门();
                }
                if(spawnPiontInstance.BiasX && spawnPiontInstance.BiasY){
                    x += linearEngine.randomIntegerStrict(-spawnPiontInstance.BiasX, spawnPiontInstance.BiasX);
                    y += linearEngine.randomIntegerStrict(-spawnPiontInstance.BiasY, spawnPiontInstance.BiasY);
                }
            }
        }else if(isNaN(x) || isNaN(y)){
            switch(spawnIndex){
                case "left":
                //左侧刷新
                var pt = this.getLeft();
                x = pt.x;
                y = pt.y;
                break;
                case "right":
                //右侧刷新
                var pt = this.getRight();
                x = pt.x;
                y = pt.y;
                break;
                case "front":
                //在x∈(PlayerX+150,PlayerX+700)，y∈(Ymin+30,PlayerY-30)∪(PlayerY+30,Ymax-30)范围内随机刷新
                var bounding = _root.Ymax - _root.Ymin > 200 ? 30 : 0;
                x = stageInfo.basicInfo.PlayerX + 150 + random(550);
                x = x >= _root.Xmax ? _root.Xmax : x;
                y = _root.Ymin + bounding + random(_root.Ymax - _root.Ymin - 60 - 2*bounding);
                if(Math.abs(stageInfo.basicInfo.PlayerY - y) < 30){
                    y += 60;
                }
                break;
                case "back":
                //在x∈(1024,Xmax-200)，y∈(Ymin+30,Ymax-30)范围内随机刷新
                x = _root.Xmax > 1224 ? 1024 + random(_root.Xmax - 1224) : _root.Xmax - random(50);
                y = linearEngine.randomIntegerStrict(_root.Ymin + 30, _root.Ymax - 30);
                break;
                case "door":
                //在关卡出口处刷新
                x = gameworld.门1._x + 0.5 * gameworld.门1._width;
                y = gameworld.门1._y + 0.5 * gameworld.门1._height;
                break;
                default:
                //默认设置，1/3概率在左侧刷新，2/3概率在右侧刷新
                var pt = (random(3) === 0) ? this.getLeft() : this.getRight();
                x = pt.x;
                y = pt.y;
            }
        }
        if(initObject.产生源 == null) initObject.产生源 = spawnPiontInstance._name;
        initObject._x = x;
        initObject._y = y;

        return _root.加载游戏世界人物(id, instanceName, gameworld.getNextHighestDepth(), initObject);
    }



    public function getEnemyCount():Number{
        var waveInformation = waveInfo[currentWave][0];
        var count = waveInformation.MapNoCount ? 0 : gameworld.地图.僵尸型敌人总个数;
        for(var i = 0; i < spawnPoints.length; i++){
            if(!spawnPoints[i].NoCount && spawnPoints[i].僵尸型敌人总个数 > 0){
                count += spawnPoints[i].僵尸型敌人总个数;
            }
        }
        if(gameworld.__noahMotherEncounter!=null)count+=gameworld.__noahMotherEncounter.requiredCount();
        return count;
    }



    public function defaultGetLeft():Object{
        return {
            x: _root.Xmin + linearEngine.randomIntegerStrict(0, 50),
            y: linearEngine.randomIntegerStrict(_root.Ymin, _root.Ymax)
        };
    }

    public function defaultGetRight():Object{
        return {
            x: _root.Xmax - linearEngine.randomIntegerStrict(0, 50),
            y: linearEngine.randomIntegerStrict(_root.Ymin, _root.Ymax)
        };
    }
}
