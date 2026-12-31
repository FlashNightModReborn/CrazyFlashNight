import org.flashNight.arki.merc.*;
import org.flashNight.arki.scene.*;
import org.flashNight.arki.item.LootContainerService;
import org.flashNight.arki.item.PlayerAssetTransaction;
import org.flashNight.gesh.object.ObjectUtil;

/**
 * #520 原生边界夹具。调用真实 ArenaPanelService/Controller 与场景脚本补刷器；
 * loader/fade/socket 及人物 attach 为可控内存替身，不接真实存档或正式 Launcher。
 * 不能代签 FP20 真资产生成/标准入口/落盘；相关人验保留在 NATIVE_HANDOFF。
 */
class org.flashNight.arki.merc.ArenaRuntimePlanTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;
    private static var messages:Array;
    private static var loaded:Function;
    private static var loadError:Function;
    private static var loadToken:String;
    private static var nativeSession:String;
    private static var nextId:Number = 0;
    private static var scope:Object;
    private static var world:MovieClip;

    public static function runAllTests():Void {
        passed = failed = 0;
        var fields:Array = ["server", "gameCommands", "gameworld", "StageInfoDict", "载入关卡数据",
            "计算难度等级", "淡出动画", "兵种库", "killStats", "savePath", "_saveExt", "存档系统",
            "金钱", "当前佣兵重用数", "竞技场佣兵重用基数", "可雇佣兵", "出阵人员",
            "隐藏的可雇佣兵", "重用基数成长率", "佣兵个数限制", "同伴数据",
            "_arenaLineupCache", "角斗场入场中", "发布请求", "决斗场进入中", "当前为战斗地图",
            "场景转换中", "斗兽标定模式", "soundEffectManager", "最上层发布文字提示",
            "生成随机人格", "主角函数", "技能缓存", "duplicateOf", "加载游戏世界人物",
            "isEasyMode", "isChallengeMode", "基础身价值",
            "角斗场roster阵容", "角斗场roster状态", "角斗场对手类型", "角斗场对手禁收益",
            "角斗场爬升", "角斗场敌方站位", "竞技场血槽计入", "敌人同伴数", "敌人同伴数据", "当前通关的关卡",
            "当前关卡名", "场景进入位置名", "关卡类型", "关卡路径", "押金", "角斗场奖金",
            "当前关卡难度", "难度等级", "场景转换函数", "帧计时器"];
        var previous:Object = {};
        for (var i:Number = 0; i < fields.length; i++) previous[fields[i]] = _root[fields[i]];
        var spawner:WaveSpawner = WaveSpawner.getInstance();
        var oldFinish:Number = spawner.finishRequirement;
        world = _root.createEmptyMovieClip("__arena520NativeFixture", _root.getNextHighestDepth());
        var admission:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        try {
            checkRosterRejections();
            checkDeferredGates();
            checkMercPreview();
            checkCapacity(12);
            checkCapacity(13);
            checkCapacity(24);
            checkCapacity(32);
            checkSpawnFailureBoundary();
            checkAdmissionLifecycle();
            checkBloodEligibilityLifecycle();
        } catch (error) {
            check(false, "fixture exception: " + error);
        } finally {
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(admission);
            PlayerAssetTransaction.resetForTests();
            ArenaController.cancelPendingStageStart(loadToken);
            if (typeof _root.角斗场roster停止补刷时钟 == "function") _root.角斗场roster停止补刷时钟();
            StageRunSession.testOnlyReset();
            MercLibrary.installDefinitions([]);
            world.removeMovieClip();
            spawner.finishRequirement = oldFinish;
            for (var j:Number = 0; j < fields.length; j++) _root[fields[j]] = previous[fields[j]];
        }
        trace("ArenaRuntimePlanTest Tests Passed: " + passed);
        trace("ArenaRuntimePlanTest Tests Failed: " + failed);
    }

    private static function reset():Void {
        if (typeof _root.角斗场roster停止补刷时钟 == "function") _root.角斗场roster停止补刷时钟();
        ArenaController.cancelPendingStageStart(loadToken);
        StageRunSession.testOnlyReset();
        LootContainerService.testOnlyReset();
        if (scope != undefined) {
            for (var si:Number = 0; si < scope.spawns.length; si++) world[scope.spawns[si].name].removeMovieClip();
        }
        messages = [];
        loaded = loadError = undefined;
        loadToken = "";
        scope = {loads:0, fades:0, spawns:[], dead:0, spawnAttempts:0, failSpawns:0, throwSpawn:false};
        _root.gameCommands = {};
        _root.gameworld = world;
        _root.gameworld.地图 = {僵尸型敌人总个数:0};
        _root.StageInfoDict = {};
        _root.StageInfoDict["DEATH MATCH角斗场"] = {Type:"无限过图", url:"arena-native-fixture.xml"};
        _root.载入关卡数据 = function(typeName, url, onLoaded, onError, token):Void {
            org.flashNight.arki.merc.ArenaRuntimePlanTest.captureLoad(onLoaded, onError, token);
        };
        _root.计算难度等级 = function(value:String):Number { return 1; };
        _root.淡出动画 = {淡出跳转帧:function(frameName:String):Boolean {
            org.flashNight.arki.merc.ArenaRuntimePlanTest.captureFade();
            return true;
        }};
        _root.server = {sendSocketMessage:function(payload:String):Boolean {
            org.flashNight.arki.merc.ArenaRuntimePlanTest.captureResponse(payload);
            return true;
        }};
        _root.兵种库 = {arena520:{兵种名:"竞技场测试怪"}, arena520human:{兵种名:"主角-男"}};
        _root.killStats = {byType:{竞技场测试怪:1}};
        _root.savePath = "cf7_agent_520_native_fixture";
        _root._saveExt = {};
        _root.存档系统 = {dirtyMark:false};
        _root.金钱 = 1000000;
        _root.当前佣兵重用数 = 0;
        _root.竞技场佣兵重用基数 = 10;
        _root.重用基数成长率 = 1;
        _root.佣兵个数限制 = 0;
        _root.同伴数据 = [];
        _root.隐藏的可雇佣兵 = [];
        _root.可雇佣兵 = [merc("m0", "甲"), merc("m1", "乙")];
        _root.出阵人员 = [];
        _root.角斗场入场中 = false;
        _root.发布请求 = _root.决斗场进入中 = false;
        _root.当前为战斗地图 = _root.场景转换中 = _root.斗兽标定模式 = false;
        _root.soundEffectManager = undefined;
        _root.最上层发布文字提示 = function(text:String):Void {};
        _root.生成随机人格 = function(seed:Number):Object { return {}; };
        _root.isEasyMode = function():Boolean { return true; };
        _root.isChallengeMode = function():Boolean { return false; };
        _root.基础身价值 = 1000;
        MercLibrary.installDefinitions([{id:"native-mixed", name:"Native", level:1,
            height:175, gender:"男", equipment:{}}]);
        _root.主角函数 = {};
        _root.技能缓存 = {};
        _root.场景转换函数 = undefined;
        _root.帧计时器 = undefined;
        _root.duplicateOf = function(value:Object):Object { return ObjectUtil.clone(value); };
        _root.加载游戏世界人物 = function(id:String, name:String, depth:Number, init:Object):MovieClip {
            return org.flashNight.arki.merc.ArenaRuntimePlanTest.attachUnit(id, name, depth, init);
        };
        ArenaPanelService.install();
        ArenaPanelService.handleSnapshot({callId:++nextId});
        nativeSession = String(lastResponse().snapshot.arenaSessionId);
    }

    // 回调使用 class 入口，不依赖帧脚本 activation 存活。
    public static function captureLoad(onLoaded:Function, onError:Function, token:String):Void {
        scope.loads++;
        loaded = onLoaded;
        loadError = onError;
        loadToken = String(token);
    }
    public static function captureFade():Void { scope.fades++; }
    public static function captureResponse(payload:String):Void { messages.push(payload); }
    public static function attachUnit(id:String, name:String, depth:Number, init:Object):MovieClip {
        scope.spawnAttempts++;
        if (scope.throwSpawn === true) throw new Error("fixture_spawn_outcome_unknown");
        if (scope.failSpawns > 0) { scope.failSpawns--; return undefined; }
        var unit:MovieClip = world.createEmptyMovieClip(name, depth);
        for (var key:String in init) unit[key] = init[key];
        scope.spawns.push({id:id, name:name, x:unit._x, y:unit._y, marker:unit.fixtureOrder});
        return unit;
    }
    private static function lastResponse():Object {
        return new LiteJSON().parse(String(messages[messages.length - 1]));
    }
    private static function killUntil(count:Number):Void {
        while (scope.dead < count) {
            world[scope.spawns[scope.dead].name].removeMovieClip();
            scope.dead++;
        }
        _root.gameworld.地图.僵尸型敌人总个数 = -count;
    }
    private static function merc(id:String, name:String):Array {
        return [1, name, id, 175, "", "", "", "", "", "", "", "", "", "", "", "", "", "男", 0,
            {性格:{技术:0.2}, 招募技能:[]}];
    }
    private static function quote(mode:String, count:Number):Object {
        var reward:Number = mode == "custom_pve" ? 0 : count * 1000;
        var deposit:Number = mode == "custom_pve" ? 0 : reward / 2;
        if (mode == "escalation") { reward = count * 500; deposit = 1000; }
        return {callId:++nextId, cardIndex:0, calibratedRosterId:"native.plan." + nextId,
            generation:0, arenaSessionId:nativeSession, authorityId:"native-card",
            authoritySourceDigest:"fixture-source", authorityMode:mode,
            levelMin:1, levelMax:1, opponentCount:count, benchLevel:1, economyMultiplier:1,
            expr:"#0@1-1%" + count, reward:reward, deposit:deposit};
    }
    private static function roster(size:Number):Array {
        var out:Array = [];
        for (var i:Number = 0; i < size; i++) {
            out.push({type:"arena520", level:1, Parameters:{fixtureOrder:i}});
        }
        return out;
    }
    private static function noWrite():Boolean {
        return _root.金钱 == 1000000 && _root.当前佣兵重用数 == 0
            && _root.存档系统.dirtyMark == false && scope.fades == 0
            && _root.角斗场入场中 == false && _root.角斗场roster阵容 == undefined
            && _root.角斗场敌方站位 == undefined && _root.角斗场对手禁收益 == false;
    }

    private static function checkRosterRejections():Void {
        reset();
        var invalid:Object = quote("standard", 1);
        invalid.roster = roster(2);
        invalid.roster[1].type = "missing";
        ArenaPanelService.handleEnter(invalid);
        check(lastResponse().error == "roster_unit_unavailable" && scope.loads == 0 && noWrite(),
            "one unresolved unit rejects the whole roster before preload or charge");

        reset();
        invalid = quote("standard", 1);
        invalid.roster = roster(2);
        _root.killStats.byType.竞技场测试怪 = 0;
        ArenaPanelService.handleEnter(invalid);
        check(lastResponse().error == "roster_unit_locked" && scope.loads == 0 && noWrite(),
            "changed known-enemy state rejects the complete roster");

        reset();
        invalid = quote("standard", 1);
        invalid.roster = roster(1);
        _root.兵种库.arena520.NPC = true;
        ArenaPanelService.handleEnter(invalid);
        check(lastResponse().error == "roster_unit_protected" && scope.loads == 0 && noWrite(),
            "native NPC drift rejects an automatic plan before any writes");

        reset();
        invalid = quote("standard", 1);
        invalid.roster = roster(1);
        invalid.roster[0].Parameters.NPC = true;
        ArenaPanelService.handleEnter(invalid);
        check(lastResponse().error == "roster_unit_protected" && scope.loads == 0 && noWrite(),
            "automatic parameters cannot restore protected NPC execution");

        reset();
        invalid = quote("standard", 1);
        invalid.roster = roster(1).concat([{kind:"merc", mercId:"missing-native-merc"}]);
        ArenaPanelService.handleEnter(invalid);
        check(lastResponse().error == "roster_merc_unavailable" && scope.loads == 0 && noWrite(),
            "one unresolved merc cannot silently shrink a mixed roster");

        reset();
        invalid = quote("standard", 1);
        invalid.roster = roster(1).concat([{kind:"merc", mercId:"native-mixed", level:2}]);
        ArenaPanelService.handleEnter(invalid);
        check(lastResponse().error == "roster_merc_unavailable" && scope.loads == 0 && noWrite(),
            "Host and native merc-level mismatch rejects the whole frozen plan");

        reset();
        var mixed:Object = quote("standard", 1);
        mixed.roster = roster(1).concat([{kind:"merc", mercId:"native-mixed", level:1}]);
        ArenaPanelService.handleEnter(mixed);
        loaded({});
        check(lastResponse().success == true && _root.角斗场roster阵容.length == 2
            && _root.角斗场roster阵容[1].佣兵[2] == "native-mixed"
            && _root.当前佣兵重用数 == 0,
            "real MercLibrary resolution preserves mixed order without consuming native merc reuse");

        reset();
        invalid = quote("standard", 1);
        invalid.roster = roster(2);
        invalid.roster[1].level = NaN;
        ArenaPanelService.handleEnter(invalid);
        check(lastResponse().error == "invalid_roster" && scope.loads == 0 && noWrite(),
            "non-finite level fails closed without normalizing a frozen member");

        reset();
        invalid = quote("escalation", 1);
        invalid.mode = "escalation";
        invalid.pool = [{type:"arena520", minLevel:1, maxLevel:1, weight:1},
            {type:"missing", minLevel:1, maxLevel:1, weight:1}];
        ArenaPanelService.handleEnter(invalid);
        check(lastResponse().error == "roster_unit_unavailable" && scope.loads == 0 && noWrite(),
            "escalation rejects a partially unresolvable pool without rewriting its distribution");

        reset();
        var custom:Object = quote("custom_pve", 1);
        custom.mode = "custom_pve";
        custom.roster = roster(1);
        _root.killStats.byType.竞技场测试怪 = 0;
        _root.兵种库.arena520.NPC = true;
        ArenaPanelService.handleEnter(custom);
        loaded({});
        check(lastResponse().success == true && _root.金钱 == 1000000
            && _root.角斗场对手禁收益 == true && _root.角斗场roster阵容[0].禁收益 == true,
            "custom PVE keeps its unlocked-catalog exception and zero economy isolation");
    }

    private static function checkDeferredGates():Void {
        var mutations:Array = ["catalog", "npc", "unlock", "roster", "slot", "save", "quote", "plan", "generation",
            "owner", "missing", "pending", "admission", "exit", "reentrant"];
        for (var i:Number = 0; i < mutations.length; i++) {
            reset();
            var input:Object = quote("standard", 1);
            input.roster = roster(2);
            ArenaPanelService.handleEnter(input);
            if (mutations[i] == "catalog") delete _root.兵种库.arena520;
            if (mutations[i] == "npc") _root.兵种库.arena520.NPC = true;
            if (mutations[i] == "unlock") _root.killStats.byType.竞技场测试怪 = 0;
            if (mutations[i] == "roster") input.roster[0].level = 2;
            if (mutations[i] == "slot") _root.savePath = "cf7_agent_520_different";
            if (mutations[i] == "save") _root._saveExt = {};
            if (mutations[i] == "quote") input.reward = 9999;
            if (mutations[i] == "plan") input.calibratedRosterId = "different-plan";
            if (mutations[i] == "generation") input.generation++;
            var owner:Object = _root.存档系统;
            var seal:Object = _root.__characterExitSeal;
            var manager:Object = org.flashNight.neur.Server.SaveManager.getInstance();
            var oldWrite:Function = manager.settingsWriteAllowed;
            var checkpoint:Object = null;
            var clean:Boolean = true;
            try {
                if (mutations[i] == "owner") _root.存档系统 = {dirtyMark:false};
                if (mutations[i] == "missing") _root.存档系统 = undefined;
                if (mutations[i] == "exit") _root.__characterExitSeal = {};
                if (mutations[i] == "admission") manager.settingsWriteAllowed = function():Boolean { return false; };
                if (mutations[i] == "pending") {
                    checkpoint = org.flashNight.neur.Server.test.CheckpointFixture.begin();
                    if (manager.checkpoint("arena", {operationId:"guard", attempt:1, done:function():Void {}}) != "pending")
                        throw new Error("checkpoint not admitted");
                }
                if (mutations[i] == "reentrant") _root.soundEffectManager = {stopBGMForTransition:function():Void {
                    _root.存档系统 = {dirtyMark:false};
                }};
                loaded({});
                clean = _root.存档系统 == null || _root.存档系统.dirtyMark === false;
            } finally {
                manager.settingsWriteAllowed = oldWrite;
                _root.__characterExitSeal = seal;
                _root.存档系统 = owner;
                if (checkpoint != null) {
                    org.flashNight.neur.Server.test.CheckpointFixture.complete(checkpoint, "not_committed", true);
                    org.flashNight.neur.Server.test.CheckpointFixture.end(checkpoint);
                }
            }
            check(lastResponse().success == false && clean && noWrite() && StageRunSession.canStartStage(),
                "preload final gate rejects " + mutations[i] + " drift with no partial commit");
        }
    }

    private static function checkMercPreview():Void {
        reset();
        var input:Object = quote("standard", 2);
        ArenaPanelService.handleRollPreview(input);
        var preview:Object = lastResponse();
        var expected:Array = _root._arenaLineupCache[0].lineup;
        check(preview.success == true && preview.opponents.length == 2
            && preview.calibratedRosterId == input.calibratedRosterId
            && preview.arenaSessionId == nativeSession && _root.当前佣兵重用数 == 0,
            "real merc generator freezes full requested stock and exact preview identity");
        var deposits:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void { deposits.push(receipt); });
        ArenaPanelService.handleEnter(input);
        loaded({});
        loaded({});
        PlayerAssetTransaction.setTestSink(null);
        check(lastResponse().success == true && _root.金钱 == 999000
            && _root.存档系统.dirtyMark === true
            && deposits.length == 1 && deposits[0].effects.length == 1
            && deposits[0].effects[0].kind == "money" && deposits[0].effects[0].direction == "loss"
            && deposits[0].effects[0].source == "arena_entry" && deposits[0].effects[0].count == 1000
            && _root.当前佣兵重用数 == 1 && scope.fades == 1
            && _root.敌人同伴数据[0][2] == expected[0][2]
            && _root.敌人同伴数据[1][2] == expected[1][2],
            "merc enter preserves preview order and consumes deposit/reuse exactly once");

        reset();
        input = quote("standard", 1);
        _root.出阵人员 = [merc("foreign", "另一张卡")];
        ArenaPanelService.handleEnter(input);
        check(lastResponse().error == "preview_expired" && scope.loads == 0 && noWrite(),
            "missing exact preview never adopts global lineup or silently rolls again");

        reset();
        input = quote("standard", 1);
        ArenaPanelService.handleRollPreview(input);
        var newer:Object = quote("standard", 1);
        newer.generation = 1;
        ArenaPanelService.handleRollPreview(newer);
        ArenaPanelService.handleEnter(input);
        check(lastResponse().error == "preview_expired" && scope.loads == 0 && noWrite(),
            "reroll supersedes one card cache and rejects the old ID");

        reset();
        input = quote("standard", 2);
        _root.可雇佣兵.pop();
        ArenaPanelService.handleRollPreview(input);
        check(lastResponse().error == "stock_insufficient" && noWrite(),
            "insufficient merc stock never reports a shorter successful preview");

        var mutations:Array = ["remove", "nested", "pool", "reuse"];
        for (var i:Number = 0; i < mutations.length; i++) {
            reset();
            input = quote("standard", 2);
            ArenaPanelService.handleRollPreview(input);
            ArenaPanelService.handleEnter(input);
            if (mutations[i] == "remove") _root.可雇佣兵.pop();
            if (mutations[i] == "nested") _root.可雇佣兵[0][19].性格.技术 = 0.8;
            if (mutations[i] == "pool") _root.可雇佣兵 = _root.可雇佣兵.slice();
            if (mutations[i] == "reuse") _root.当前佣兵重用数 = 4;
            loaded({});
            check(lastResponse().success == false && _root.金钱 == 1000000
                && _root.存档系统.dirtyMark == false && scope.fades == 0
                && StageRunSession.canStartStage(),
                "merc final gate rejects " + mutations[i] + " stock drift");
        }

        reset();
        _root.可雇佣兵 = [merc("duplicate", "定义甲"), merc("duplicate", "定义乙")];
        input = quote("standard", 2);
        ArenaPanelService.handleRollPreview(input);
        ArenaPanelService.handleEnter(input);
        loaded({});
        check(lastResponse().success == true && _root.敌人同伴数据.length == 2
            && _root.敌人同伴数据[0][1] != _root.敌人同伴数据[1][1],
            "duplicate merc IDs preserve exact selected stock tuples instead of re-resolving by ID");

        reset();
        _root.当前佣兵重用数 = 11;
        var originalPool:Array = _root.可雇佣兵;
        var originalHidden:Array = _root.隐藏的可雇佣兵;
        input = quote("standard", 2);
        ArenaPanelService.handleRollPreview(input);
        _root.淡出动画.淡出跳转帧 = function(frame:String):Boolean { return false; };
        ArenaPanelService.handleEnter(input);
        loaded({});
        check(lastResponse().error == "stage_transition_failed"
            && _root.金钱 == 1000000 && _root.存档系统.dirtyMark === true
            && _root.当前佣兵重用数 == 11 && _root.竞技场佣兵重用基数 == 10
            && _root.可雇佣兵 === originalPool && _root.隐藏的可雇佣兵 === originalHidden,
            "failed transition rolls back exhausted-reuse pool refresh and its limit with the deposit and remains dirty");

        reset();
        _root.当前佣兵重用数 = 11;
        input = quote("standard", 2);
        ArenaPanelService.handleRollPreview(input);
        ArenaPanelService.handleEnter(input);
        loaded({});
        loaded({});
        check(lastResponse().success == true && _root.金钱 == 999000
            && _root.当前佣兵重用数 == 0 && _root.竞技场佣兵重用基数 == 11
            && _root.可雇佣兵.length == 1 && _root.敌人同伴数据.length == 2 && scope.fades == 1,
            "exhausted reuse refreshes once while the complete frozen preview still enters");
    }

    private static function checkCapacity(size:Number):Void {
        reset();
        var input:Object = quote("standard", 4);
        input.roster = roster(size);
        ArenaPanelService.handleEnter(input);
        check(scope.loads == 1 && noWrite(), size + " entities wait for preload before charging");
        loaded({});
        var accepted:Object = lastResponse();
        check(accepted.success == true && accepted.closePanel == true
            && accepted.calibratedRosterId == input.calibratedRosterId
            && accepted.generation == input.generation && accepted.arenaSessionId == nativeSession
            && _root.角斗场roster阵容.length == size && _root.敌人同伴数 == size
            && _root.角斗场敌方站位.length == 12 && _root.金钱 == 998000,
            size + " entity plan keeps order, full roster, twelve formation slots and exact response");
        var positions:Object = ArenaController.consumeActiveEnemyFormationSpawns(false);
        _root.加载角斗场怪物(1040, 435, positions);
        var state:Object = _root.角斗场roster状态;
        check(state.已生成数 == 12 && state.待刷索引 == 12
            && _root.角斗场roster当前活体数() == 12 && scope.spawns.length == 12,
            size + " entity plan starts twelve live units using the production spawn script");
        if (size > 12) {
            check(WaveSpawner.instance.finishRequirement == _root.角斗场roster判胜冻结值,
                size + " pending reserves freeze victory");
            killUntil(5);
            _root.角斗场roster补刷(false);
            check(state.已生成数 == 12, size + " reserves do not refill above six live units");
        }
        var dead:Number = 0;
        var safe:Boolean = true;
        var loops:Number = 0;
        while (state.待刷索引 < size && loops++ < 8) {
            dead += 6;
            killUntil(dead);
            _root.角斗场roster补刷(false);
            safe = safe && _root.角斗场roster当前活体数() <= 12;
        }
        var ordered:Boolean = scope.spawns.length == size;
        for (var j:Number = 0; j < scope.spawns.length; j++) {
            ordered = ordered && scope.spawns[j].marker == j;
        }
        check(safe && ordered && state.已生成数 == size && state.待刷索引 == size
            && state.clock == undefined && WaveSpawner.instance.finishRequirement == -size,
            size + " full reserves spawn once in preview order without exceeding twelve alive");
        killUntil(size);
        check(_root.角斗场roster当前活体数() == 0
            && _root.gameworld.地图.僵尸型敌人总个数 == WaveSpawner.instance.finishRequirement,
            size + " all-killed counter reaches the production victory threshold only after all reserves");
    }

    private static function checkSpawnFailureBoundary():Void {
        reset();
        var input:Object = quote("standard", 4);
        input.roster = roster(24);
        ArenaPanelService.handleEnter(input);
        loaded({});
        scope.failSpawns = 1;
        _root.加载角斗场怪物(1040, 435, ArenaController.consumeActiveEnemyFormationSpawns(false));
        var state:Object = _root.角斗场roster状态;
        check(scope.spawnAttempts == 1 && scope.spawns.length == 0 && state.待刷索引 == 0
            && state.生成序号 == 0 && state.连续失败数 == 1 && state.clock != undefined
            && WaveSpawner.instance.finishRequirement == _root.角斗场roster判胜冻结值,
            "one attach failure preserves the exact pending member, serial and victory freeze");
        for (var frame:Number = 0; frame < 10; frame++) state.clock.onEnterFrame();
        check(scope.spawnAttempts == 13 && scope.spawns.length == 12
            && state.待刷索引 == 12 && state.生成序号 == 12 && state.连续失败数 == 0
            && _root.角斗场roster当前活体数() == 12
            && WaveSpawner.instance.finishRequirement == _root.角斗场roster判胜冻结值,
            "the existing ten-frame clock retries the same member and resumes the first twelve");
        killUntil(6);
        _root.角斗场roster补刷(false);
        killUntil(12);
        _root.角斗场roster补刷(false);
        var ordered:Boolean = scope.spawns.length == 24;
        for (var i:Number = 0; i < scope.spawns.length; i++) ordered = ordered && scope.spawns[i].marker == i;
        check(ordered && scope.spawnAttempts == 25 && state.待刷索引 == 24
            && state.生成序号 == 24 && state.已生成数 == 24 && state.clock == undefined
            && _root.角斗场roster当前活体数() == 12 && WaveSpawner.instance.finishRequirement == -24,
            "fail-first then success preserves all twenty-four members once in original order");

        reset();
        input = quote("standard", 4);
        input.roster = roster(24);
        ArenaPanelService.handleEnter(input);
        loaded({});
        scope.failSpawns = 100;
        _root.加载角斗场怪物(1040, 435, ArenaController.consumeActiveEnemyFormationSpawns(false));
        state = _root.角斗场roster状态;
        for (frame = 0; frame < 20; frame++) {
            if (state.clock != undefined) state.clock.onEnterFrame();
        }
        check(scope.spawnAttempts == 3 && state.生成受阻 == true && state.clock == undefined
            && state.待刷索引 == 0 && state.生成序号 == 0 && state.已生成数 == 0
            && WaveSpawner.instance.finishRequirement == _root.角斗场roster判胜冻结值
            && _root.金钱 == 998000 && _root.当前佣兵重用数 == 0,
            "three failed attempts pause without consuming reserves, awarding victory or refunding a committed entry");
        _root.角斗场roster启动补刷时钟();
        _root.角斗场roster补刷(false);
        _root.角斗场roster补刷(true);
        check(scope.spawnAttempts == 3 && state.clock == undefined && state.待刷索引 == 0
            && WaveSpawner.instance.finishRequirement == _root.角斗场roster判胜冻结值,
            "paused refill cannot restart its clock or spawn again through normal or forced callbacks");

        reset();
        input = quote("standard", 4);
        input.roster = roster(24);
        ArenaPanelService.handleEnter(input);
        loaded({});
        scope.throwSpawn = true;
        _root.加载角斗场怪物(1040, 435, ArenaController.consumeActiveEnemyFormationSpawns(false));
        state = _root.角斗场roster状态;
        _root.角斗场roster启动补刷时钟();
        _root.角斗场roster补刷(false);
        check(scope.spawnAttempts == 1 && state.生成受阻 == true && state.clock == undefined
            && state.待刷索引 == 0 && state.生成序号 == 0
            && WaveSpawner.instance.finishRequirement == _root.角斗场roster判胜冻结值,
            "unknown spawn exception pauses immediately without retrying a potentially partial unit");

        reset();
        input = quote("standard", 4);
        input.roster = roster(13);
        ArenaPanelService.handleEnter(input);
        loaded({});
        _root.加载角斗场怪物(1040, 435, ArenaController.consumeActiveEnemyFormationSpawns(false));
        state = _root.角斗场roster状态;
        check(state.生成受阻 == false && state.连续失败数 == 0 && state.待刷索引 == 12
            && state.已生成数 == 12 && state.clock != undefined && scope.spawnAttempts == 12,
            "a subsequent fresh arena start clears paused generation state and schedules its reserves");
    }

    private static function checkAdmissionLifecycle():Void {
        reset();
        var input:Object = quote("standard", 1);
        input.roster = roster(1);
        ArenaPanelService.handleEnter(input);
        var firstLoaded:Function = loaded;
        ArenaPanelService.handleSnapshot({callId:++nextId});
        check(lastResponse().error == "stage_state_changed"
            && StageRunSession.isStageStartReservationValid(loadToken) && noWrite(),
            "snapshot cannot clear a pending admission or change its native session");
        firstLoaded({});
        var paid:Number = _root.金钱;
        ArenaPanelService.handleEnter(input);
        firstLoaded({});
        check(lastResponse().error == "busy" && _root.金钱 == paid && scope.fades == 1,
            "double enter and late loader success cannot charge twice");

        reset();
        input = quote("standard", 1);
        input.roster = roster(1);
        ArenaPanelService.handleSnapshot({callId:++nextId});
        ArenaPanelService.handleEnter(input);
        check(lastResponse().error == "stale_arena_session" && scope.loads == 0 && noWrite(),
            "a fresh native snapshot retires old automatic-plan scope");

        reset();
        input = quote("standard", 1);
        input.roster = roster(1);
        ArenaPanelService.handleEnter(input);
        var oldError:Function = loadError;
        ArenaController.cancelPendingStageStart(loadToken);
        var successor:Object = quote("standard", 1);
        successor.roster = roster(2);
        ArenaPanelService.handleEnter(successor);
        loaded({});
        var successorFormation:Array = _root.角斗场敌方站位;
        var successorRoster:Array = _root.角斗场roster阵容;
        paid = _root.金钱;
        oldError();
        check(_root.角斗场入场中 == true && _root.金钱 == paid
            && _root.角斗场敌方站位 === successorFormation
            && _root.角斗场roster阵容 === successorRoster && scope.fades == 1,
            "late cancelled request A cannot clear committed successor B state");

        reset();
        input = quote("standard", 1);
        input.roster = roster(1);
        ArenaPanelService.handleEnter(input);
        var staleLoaded:Function = loaded;
        loadError();
        staleLoaded({});
        check(lastResponse().error == "stage_load_failed" && noWrite() && StageRunSession.canStartStage(),
            "loader failure and late success preserve the complete no-write state");
        input.callId = ++nextId;
        ArenaPanelService.handleEnter(input);
        loaded({});
        check(lastResponse().success == true && _root.金钱 == 999500 && scope.fades == 1,
            "a new confirmed request can re-enter after known loader failure and charges once");
    }

    private static function checkBloodEligibilityLifecycle():Void {
        reset();
        var eligible:Object = quote("standard", 1);
        eligible.roster = roster(1);
        eligible.bloodEligible = true;
        ArenaPanelService.handleEnter(eligible);
        loaded({});
        var armedFlag:Boolean = (_root.竞技场血槽计入 === true);
        ArenaPanelService.recordBloodVictory();
        check(lastResponse().success == true && armedFlag
            && ArenaPanelService.getBloodWins() == 1 && _root.竞技场血槽计入 === false,
            "eligible standard victory arms flag, increments blood wins once, and clears flag");

        reset();
        var ineligible:Object = quote("standard", 1);
        ineligible.roster = roster(1);
        ineligible.bloodEligible = false;
        ArenaPanelService.handleEnter(ineligible);
        loaded({});
        var disarmedFlag:Boolean = (_root.竞技场血槽计入 === false);
        ArenaPanelService.recordBloodVictory();
        check(lastResponse().success == true && disarmedFlag
            && ArenaPanelService.getBloodWins() == 0,
            "low-tier standard victory leaves blood flag false and does not increment wins");

        reset();
        var omitted:Object = quote("standard", 1);
        omitted.roster = roster(1);
        ArenaPanelService.handleEnter(omitted);
        loaded({});
        var omittedFlag:Boolean = (_root.竞技场血槽计入 === false);
        ArenaPanelService.recordBloodVictory();
        check(lastResponse().success == true && omittedFlag
            && ArenaPanelService.getBloodWins() == 0,
            "omitted bloodEligible fails closed and does not increment wins");

        reset();
        var drifted:Object = quote("standard", 1);
        drifted.roster = roster(1);
        drifted.bloodEligible = true;
        ArenaPanelService.handleEnter(drifted);
        drifted.bloodEligible = false;
        loaded({});
        check(lastResponse().error == "authority_changed" && noWrite()
            && _root.竞技场血槽计入 === false,
            "preload final gate rejects bloodEligible drift with no partial commit");

        reset();
        var staleWins:Object = quote("standard", 1);
        staleWins.roster = roster(1);
        staleWins.bloodEligible = true;
        _root._saveExt.arenaBloodWins = 2;
        ArenaPanelService.handleEnter(staleWins);
        check(lastResponse().error == "stale_arena_session" && scope.loads == 0 && noWrite(),
            "blood wins drift after snapshot retires old native arena session");
    }

    private static function check(ok:Boolean, label:String):Void {
        if (ok) { passed++; trace("[PASS] " + label); }
        else { failed++; trace("[FAIL] " + label); }
    }
}
