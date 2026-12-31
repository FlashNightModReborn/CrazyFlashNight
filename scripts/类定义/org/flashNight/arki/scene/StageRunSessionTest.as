import org.flashNight.arki.stageSelect.StageAdmissionHostTestFixture;
import org.flashNight.arki.item.RewardStashStore;
import JSON;
import org.flashNight.neur.Server.ArchiveCommitWire;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.neur.Server.SaveSnapshotSchema;
import org.flashNight.neur.Server.test.ArchiveFixture;
import org.flashNight.arki.item.RewardStashService;
import org.flashNight.aven.test.*;

import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.unit.UnitBattleRecord;
import org.flashNight.arki.component.Effect.EffectSystem;
import org.flashNight.arki.item.EquipmentUtil;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.LootContainerService;
import org.flashNight.arki.item.obtain.ItemObtainIndex;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.item.itemCollection.DictCollection;
import org.flashNight.arki.item.itemCollection.InformationCollection;
import org.flashNight.arki.map.MapHotspotResolver;
import org.flashNight.arki.map.MapPanelService;
import org.flashNight.arki.merc.ArenaController;
import org.flashNight.arki.merc.ArenaCalibrationService;
import org.flashNight.arki.merc.ArenaPanelService;
import org.flashNight.arki.scene.StageManager;
import org.flashNight.arki.scene.StageTimePoolController;
import org.flashNight.arki.scene.StageInfo;
import org.flashNight.arki.scene.WaveSpawner;
import org.flashNight.arki.stageSelect.StageSelectPanelService;
import org.flashNight.arki.stageSelect.StageClearHistory;
import org.flashNight.arki.task.TaskPanelService;
import org.flashNight.arki.task.TaskUtil;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.EnemyKilledEventComponent;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.KillEventComponent;
import org.flashNight.arki.unit.UnitComponent.Initializer.EventComponent.RespawnEventComponent;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.neur.Event.EventDispatcher;

/** StageRunSession 的 outcome/life 正交状态、复活与结算冻结 focused 回归。 */
class org.flashNight.arki.scene.StageRunSessionTest {

    private static var _calibrationContextSeq:Number = 0;
    private static var _archive:Object;

    private static function calibrationContext(params:Object):Object {
        params.callId = ++_calibrationContextSeq;
        params.workerId = "focused";
        params.sessionEpoch = "focused-session";
        params.assignmentId = "focused-assignment";
        params.attemptId = "focused-attempt";
        params.manifestHash = "sha256:" + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        params.caseId = "focused-case";
        params.caseHash = "sha256:" + "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        params.runId = String(params.batchId) + "-r001";
        params.repeatIndex = 1;
        return params;
    }
    private static var _passed:Number = 0;
    private static var _failed:Number = 0;
    private static var _backup:Object;
    private static var _testHero:MovieClip;
    private static var REWARD:String = "StageRunSession测试补给";
    private static var REVIVE:String = "复活币";
    private static var _transitionPanelCalls:Number;
    private static var _transitionMessages:Array;

    public static function runAllTests():Void {
        _passed = 0;
        _failed = 0;
        trace("=== StageRunSessionTest start ===");
        var settingsAdmission:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        backupWorld();
        installMetadata();
        try {

        testStageClearHistory();
        testOutcomeLifeAndFrameClock();
        testKillReportAndRewardFreeze();
        testBattleUnitLifecycle();
        testFixedAppearanceBattleRecords();
        testRealEnemyKilledCurrentFaction();
        testIndividualBattleReportFreezeAndRestore();
        testBattleReportBounds();
        testAssetFlowReportAndBoundedTypes();
        testVictoryThenDeathCanReviveExactlyOnce();
        testRealDispatcherReceivesHeroArgument();
        testRespawnRestoresSkillAndSecondDeathGuards();
        testFailedRespawnRefundsAndRestrictionDoesNotSpend();
        testProjectionFailureCannotBreakRevive();
        testReturnFreezesAndOfflinePanelPreservesRewards();
        testCommittedRewardReport(true);
        testCommittedRewardReport(false);
        testCommittedRewardReport("pending");
        testCurtainSettlementHandoff("victory", 1);
        testCurtainSettlementHandoff("retreat", 0);
        testCurtainSettlementHandoff("failure", 0);
        testParallelReturnReport("victory", "closeEarly", 1);
        testParallelReturnReport("retreat", "closeReady", 0);
        testParallelReturnReport("failure", "manage", 0);
        testParallelReturnReport("victory", "manage", 1);
        testEarlyBoundReportClose();
        testZeroRewardOfflineSettlementSurvivesSceneExpiry();
        testSettlementRewardInformationCapFilter();
        testSettlementDirectVsFullBagFallback();
        testRestoredInformationOverflow();
        testPreparedSettlementPersistsWithoutReroll();
        testDurableReturnReceipt();
        testReturnReceiptIsolation();
        testPersistedSettlementProgressAndRestartRestore();
        testPersistedSettlementVersionsFailClosed();
        testStageSettlementWireShape();
        testTaskAndPetEmptyArrayShapeRepair();
        testPersistedSettlementTerminalCleanup();
        testStashSaveFailurePreservesAuthority();
        testStashSaveUnknownPreservesAuthority();
        testStashedReportFailureKeepsExitEligible();
        testRestoredSettlementDiagFields();
        testSettlementDiagnosticsBounded();
        testReturnAvailabilityAndRetreat();
        testLegacySaveNavigationIsIgnoredAfterRewardClose();
        testRetiredDeliverableNeverStartsNavigation();
        testHostIntentRevisionAndIdempotency();
        testFocusObservationIsBoundedAndNonAuthoritative();
        testFocusInputSamplingIsBounded();
        testLifecycleAdmissionAndReservation();
        testStageManagerReservationAuthority();
        testCalibrationReadyTokenPropagation();
        testStageLoaderRootExactlyOnce();
        testStageManagerProjectionFailures();
        testStageAutoAdvanceOnClear();
        testProductionSceneTransitionAuthority();
        testFailedReturnKeepsExactRetry();
        testRetreatCompletionIsolation();
        testMapNavigationAuthority();
        releaseArchive();
        StageAdmissionHostTestFixture.install();
        testStageSelectLifecycleAuthority();
        testTaskDeferredEntryAuthority();
        releaseArchive();
        StageAdmissionHostTestFixture.restore();
        testArenaDeferredLoadAuthority();
        testSoftlockObservationOwnerIsReadOnly();
        } finally {
            restoreWorld();
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(settingsAdmission);
        }
        trace("StageRunSessionTest Tests Passed: " + _passed);
        trace("StageRunSessionTest Tests Failed: " + _failed);
        trace("=== StageRunSessionTest end ===");
    }

    private static function testStageClearHistory():Void {
        resetWorld(0);
        _root._saveExt = {};
        assertFalse(StageClearHistory.snapshot("地铁站").cleared, "missing history does not infer a clear");
        assertFalse(StageClearHistory.record("地铁站", "困难"), "unknown difficulty never creates history");
        assertTrue(_root._saveExt.stageHistory == undefined, "invalid record preserves an old save");
        assertTrue(StageRunSession.begin("地铁站", "修罗"), "begin clear history run");
        assertFalse(StageClearHistory.snapshot("地铁站").cleared, "entering is not clearing");
        assertTrue(StageRunSession.claimVictoryCompletion() && !StageClearHistory.snapshot("地铁站").cleared
                && _root._saveExt.stageAdmissionPending["stage:地铁站"] != null,
            "the victory screen keeps the first clear pending until the return transaction commits");
        var durable:Boolean = attemptReturn(true);
        var state:Object = StageClearHistory.snapshot("地铁站");
        assertTrue(durable && state.cleared && _root._saveExt.stageAdmissionPending["stage:地铁站"] == null, "durable settlement publishes the clear");
        assertEquals("修罗", state.difficulties.join(","), "only actual difficulty is recorded");
        assertTrue(_root._saveExt.stageHistory.stages["stage:地铁站"].difficulties[0] == "修罗", "the durable save contains the exact cleared difficulty");
        assertFalse(StageRunSession.claimVictoryCompletion(), "duplicate completion cannot write again");
        state.difficulties.push("地狱");
        assertEquals(1, StageClearHistory.snapshot("地铁站").difficulties.length, "UI snapshot cannot mutate authority");
        assertFalse(StageClearHistory.record("地铁站", "修罗"), "duplicate difficulty is stable");
        assertTrue(StageClearHistory.record("地铁站", "简单"), "another real mode can be added");
        assertEquals("简单,修罗", StageClearHistory.snapshot("地铁站").difficulties.join(","), "history projects standard mode order");
        assertFalse(StageClearHistory.snapshot("第一防线").cleared, "stage identities remain isolated");
        var slot:Object = _root._saveExt;
        _root._saveExt = {};
        assertFalse(StageClearHistory.snapshot("地铁站").cleared, "another save slot does not inherit discovery");
        _root._saveExt = slot;
        assertTrue(StageClearHistory.snapshot("地铁站").cleared, "restored ext projects saved clear record");
        StageRunSession.testOnlyReset();
        StageRunSession.begin("失败测试", "地狱");
        StageRunSession.finish("failure");
        assertFalse(StageRunSession.claimVictoryCompletion(), "failure rejects completion");
        assertFalse(StageClearHistory.snapshot("失败测试").cleared, "failure grants no intel");
        StageRunSession.testOnlyReset();
        StageRunSession.begin("撤退测试", "冒险");
        attemptReturn(true);
        assertFalse(StageRunSession.claimVictoryCompletion(), "retreat rejects completion");
        assertFalse(StageClearHistory.snapshot("撤退测试").cleared, "retreat grants no intel");
        var future:Object = {version:2, stages:{}};
        _root._saveExt.stageHistory = future;
        assertFalse(StageClearHistory.record("地铁站", "地狱"), "unknown history version is preserved");
        assertTrue(_root._saveExt.stageHistory === future, "optional history never replaces future data");
    }

    private static function testOutcomeLifeAndFrameClock():Void {
        resetWorld(0);
        var hero:MovieClip = installHero("success");
        assertTrue(StageRunSession.begin("测试关卡", "困难"),
            "begin creates one stage run");
        for (var i:Number = 0; i < 45; i++) StageRunSession.tick();
        StageRunSession.finish("victory");
        StageRunSession.onHeroDeath();
        var state:Object = StageRunSession.testOnlySnapshot();
        assertEquals(45, state.activeFrames, "unpaused StageManager frames are the report clock");
        assertEquals("victory", state.outcome, "victory survives a later death");
        assertEquals("dead", state.life, "post-victory death remains independently visible");
        var companion:MovieClip = _root.createEmptyMovieClip(
            "__stageRunSessionTestCompanion", _root.getNextHighestDepth());
        companion.hp = 100;
        StageRunSession.onHeroRespawn(companion);
        assertEquals("dead", StageRunSession.testOnlySnapshot().life,
            "a non-player respawn cannot clear the hero death state");
        companion.removeMovieClip();
        hero.dispatcher.publish("respawn", hero);
        assertEquals("alive", StageRunSession.testOnlySnapshot().life,
            "respawn changes only the life axis");
    }

    /**
     * 生产 EventBus v3 只用 scope 绑定 this，不会把 scope 隐式塞进第一个形参。
     * 这条回归必须经过真实 EventDispatcher，防止无参数测试替身再次掩盖
     * “监听已发布但 target 为 undefined，玩家仍伏地并重新弹窗”的故障。
     */
    private static function testRealDispatcherReceivesHeroArgument():Void {
        resetWorld(1);
        var hero:MovieClip = installHero("real_dispatcher");
        StageRunSession.begin("真实分发复活", "困难");
        StageRunSession.onHeroDeath();
        var revived:Object = StageRunSession.requestReviveLocal("focused_test");
        assertTrue(revived.success === true,
            "shared revive publishes the hero through the real EventDispatcher");
        assertEquals(100, hero.hp,
            "real dispatcher callback receives the hero and restores hp");
        assertEquals(1, hero.__respawnPublishCount,
            "real dispatcher executes exactly one respawn callback");
        assertEquals("alive", StageRunSession.testOnlySnapshot().life,
            "real dispatcher revive commits the life axis");
        assertEquals(0, ItemUtil.getTotal(REVIVE),
            "real dispatcher revive spends exactly one coin without rollback");
    }

    /**
     * 复现“死亡后只有小跳可用”：普通技能门读取 倒地，小跳则显式无条件。
     * 同一个 MovieClip 复活后还必须重新武装 _killed，保证第二次致死仍发布
     * kill/death，而不是只能等到换小地图重建单位。
     */
    private static function testRespawnRestoresSkillAndSecondDeathGuards():Void {
        resetWorld(0);
        var hero:MovieClip = installHero("no_effect");
        // TestLoader 不装载主角技能的时间轴帧脚本。这里执行与生产门相同的
        // 最小状态判定；runner 另行静态校验生产脚本仍把“默认/小跳”绑定到
        // 这两种语义，避免测试因缺失时间轴上下文而假红或自说自话。
        var ordinarySkillGate:Function = function():Boolean {
            return !this.倒地 ? true : false;
        };
        var smallJumpGate:Function = function():Boolean {
            return true;
        };
        hero.mp = 0;
        hero.mp满血值 = 80;
        hero.倒地 = true;
        hero._killed = true;
        hero._deathDiagLogged = true;
        hero._visible = false;
        hero.__animationCompleteCount = 0;
        hero.动画完毕 = function():Void {
            this.__animationCompleteCount++;
            this.状态 = "兵器站立";
        };
        hero.watchDogData = {
            initialized:true,
            zeroHPDetector:{zeroHPCounter:50, waitingForRespawn:true}
        };

        assertTrue(ordinarySkillGate.call(hero) === false,
            "downed death fixture blocks an ordinary skill before respawn");
        assertTrue(smallJumpGate.call(hero) === true,
            "downed death fixture reproduces the unconditional small-jump exception");

        RespawnEventComponent.onRespawn(hero);

        assertTrue(hero.hp == 100 && hero.mp == 80,
            "respawn restores the same unit's hp and mp");
        assertTrue(hero.倒地 === false
                && ordinarySkillGate.call(hero) === true,
            "respawn clears the downed gate before ordinary skills resume");
        assertTrue(hero._killed === false && hero._deathDiagLogged == undefined,
            "respawn rearms kill delivery and clears the prior death diagnostic guard");
        assertTrue(hero.watchDogData.zeroHPDetector.zeroHPCounter == 0
                && hero.watchDogData.zeroHPDetector.waitingForRespawn === false,
            "respawn resets zero-hp watchdog state instead of publishing a duplicate respawn");
        assertTrue(hero.__animationCompleteCount == 1 && hero._visible === true,
            "respawn performs one animation recovery and restores visibility");

        hero.__secondDeathCount = 0;
        hero.垂直速度 = 0;
        hero.状态改变 = function(nextState:String):Void {
            this.状态 = nextState;
        };
        hero.dispatcher = new EventDispatcher();
        hero.dispatcher.subscribeSingle("kill", KillEventComponent.onKill, hero);
        hero.dispatcher.subscribeSingle("death", function(target:MovieClip):Void {
            if (target === hero) hero.__secondDeathCount++;
        }, hero);
        hero.hp = 0;
        if (hero.hp <= 0 && !hero._killed) {
            hero.dispatcher.publish("kill", hero);
        }
        assertTrue(hero.__secondDeathCount == 1 && hero.状态 == "血腥死",
            "a second lethal hit reaches the production kill/death event chain");
        assertTrue(hero._killed === true,
            "the second death re-establishes the duplicate-death guard exactly once");
        TargetCacheManager.removeUnit(hero);
    }

    private static function testKillReportAndRewardFreeze():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [
            [REWARD, 1, 1], ["金钱", 1, 1], ["经验", 1, 1],
            [REWARD, 2147483648, 1], [REWARD, 1, 2147483648]
        ];
        StageRunSession.begin("统计关卡", "挑战");
        for (var frame:Number = 0; frame < 61; frame++) StageRunSession.tick();
        for (var i:Number = 0; i < 100; i++) {
            StageRunSession.recordKillProjection({
                key:"enemy." + i,
                displayName:"敌人 " + i,
                iconName:"敌人图标 " + i,
                doll:null,
                eliteLevel:i == 0 ? 2 : 0
            });
        }
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(),
            "settlement freezes a valid reward inventory");
        var state:Object = StageRunSession.testOnlySnapshot();
        var report:Object = state.report;
        assertEquals("victory", report.outcome, "frozen report keeps outcome");
        assertEquals(61, report.activeFrames, "frozen report keeps exact active frames");
        assertEquals(100, report.totalKills, "all kill facts remain counted");
        assertEquals(96, report.kills.length, "kill presentation has a bounded type list");
        assertEquals(4, report.omittedKillTypes, "omitted unique kill types are explicit");
        assertEquals(3, state.inventory.size(), "all deterministic rewards materialize once");
        assertEquals(REWARD, state.inventory.getItem(0).name,
            "ordinary reward keeps its item identity");
        assertEquals("金币", state.inventory.getItem(1).name,
            "legacy money reward normalizes to scalar authority identity");
        assertEquals("经验值", state.inventory.getItem(2).name,
            "legacy experience reward normalizes to scalar authority identity");
        assertEquals(2, report.rewardRollOmissions,
            "reward random spans above AVM1 int range fail closed");
        assertFalse(StageRunSession.begin("覆盖关卡", "简单"),
            "a frozen unclaimed reward blocks run overwrite");
    }

    private static function battleUnit(name:String, faction):MovieClip {
        var unit:MovieClip = _root.createEmptyMovieClip(name, _root.getNextHighestDepth());
        unit.兵种 = "主角-男";
        unit.hasDressup = true;
        unit.名字 = "同名斗士";
        unit.是否为敌人 = faction;
        unit.等级 = 24;
        unit.脸型 = "男变装-基本脸型";
        unit.性别 = "男";
        unit.长枪 = "第一把长枪";
        unit.hp = 0;
        unit.dispatcher = new EventDispatcher();
        UnitBattleRecord.initialize(unit);
        return unit;
    }

    private static function testFixedAppearanceBattleRecords():Void {
        resetWorld(0);
        StageRunSession.begin("固定装备外观战报", "挑战");
        var oldProperties:Object = _root.敌人属性表;
        var oldFeed:Function = _root.发布物资变更消息;
        _root.敌人属性表 = {};
        _root.__brAppearanceFeeds = [];
        _root.发布物资变更消息 = function(direction,kind,key,count,source,tier,icon,
                operationId,mergeScope,reason,doll):Void {
            _root.__brAppearanceFeeds.push({icon:icon,doll:doll});
        };
        // 第四种类型证明规则由配置驱动，不依赖三个已知单位的名称特判。
        var keys:Array = ["敌人-终结者T800", "敌人-二足型机器人", "敌人-Codex黑仔", "敌人-固定装备回归"];
        var names:Array = ["终结者T800", "二足机器人", "黑仔", "固定装备回归"];
        for (var i:Number = 0; i < keys.length; i++) {
            var key:String = keys[i];
            _root.敌人属性表[key] = {displayname:names[i],battleRecordAppearance:"fixed"};
            var first:MovieClip = battleUnit("__brFixedFirst" + i, true);
            var second:MovieClip = battleUnit("__brFixedSecond" + i, true);
            first.兵种 = key; second.兵种 = key;
            second.长枪 = "另一把长枪";
            // 即使单位保留脸型、性别或装备字段，固定模板也不能被纸娃娃替换。
            var a:Object = UnitBattleRecord.snapshot(first);
            var b:Object = UnitBattleRecord.snapshot(second);
            assertFalse(a.individual, key + " fixed appearance overrides equipment capability");
            assertTrue(a.doll === null, key + " fixed portrait does not bake a human doll");
            assertTrue(a.loadout === null, key + " fixed type does not claim a humanoid loadout");
            assertEquals(key, a.iconName, key + " keeps its fixed portrait identity");
            assertEquals(names[i], a.displayName, key + " enemy name comes from the type catalog");
            assertTrue(first.hasDressup === true, key + " snapshot preserves equipment initialization flag");
            assertEquals("第一把长枪", first.长枪, key + " snapshot preserves the live weapon");
            StageRunSession.recordKillProjection(a);
            StageRunSession.recordKillProjection(b);
            first.是否为敌人 = false; second.是否为敌人 = false;
            first.名字 = "战宠甲"; second.名字 = "战宠乙";
            UnitBattleRecord.onDown(first); UnitBattleRecord.onDown(second);
            var report:Object = StageRunSession.testOnlyBattleReport();
            var ally:Object = report.allies[i * 2];
            assertEquals("战宠甲", ally.displayName, key + " fixed ally keeps its personal name");
            assertTrue(ally.doll === null && ally.loadout === null, key + " fixed allies remain eligible for display grouping");
            assertEquals(key, _root.__brAppearanceFeeds[i * 2].icon, key + " casualty feed uses the fixed portrait");
            assertTrue(_root.__brAppearanceFeeds[i * 2].doll === null, key + " casualty feed cannot override the portrait with a doll");
            assertEquals(2, report.kills[i].count, key + " different weapons still aggregate by fixed type");
            assertFalse(report.kills[i].individual, key + " report retains the fixed classification");
            assertEquals(0, report.kills[i].level, key + " grouped kill obeys the existing schema");
            assertEquals("", report.kills[i].unitId, key + " grouped kill does not expose an individual identity");
            first.removeMovieClip(); second.removeMovieClip();
        }
        var dressupKeys:Array = ["敌人-大学军校生", "敌人-军阀派学员", "敌人-剑道社社员", "敌人-黑铁派学员", "敌人-重装拾荒者"];
        for (i = 0; i < dressupKeys.length; i++) {
            var dressed:MovieClip = battleUnit("__brDressed" + i, true);
            dressed.兵种 = dressupKeys[i];
            _root.敌人属性表[dressupKeys[i]] = {displayname:"标准类型名"};
            var snapshot:Object = UnitBattleRecord.snapshot(dressed);
            assertTrue(snapshot.individual, dressupKeys[i] + " real dressup unit retains its individual record");
            assertTrue(snapshot.doll !== null && snapshot.loadout !== null, dressupKeys[i] + " retains appearance and weapon snapshots");
            assertEquals("同名斗士", snapshot.displayName, dressupKeys[i] + " retains the individual name");
            dressed.removeMovieClip();
        }
        report = StageRunSession.testOnlyBattleReport();
        assertEquals(8, report.totalKills, "fixed appearances preserve all kill facts");
        assertEquals(4, report.kills.length, "fixed appearances retain four independent type groups");
        assertEquals(8, report.totalAllyDowns, "fixed allies retain per-unit down facts");
        assertEquals(8, report.totalAllyLosses, "fixed allies retain per-unit final losses");
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(), "fixed equipment report freezes through the production boundary");
        assertTrue(StageRunSession.persistPreparedSettlement().success, "fixed equipment report passes the persisted decoder");
        StageRunSession.testOnlyReset();
        assertTrue(StageRunSession.restorePendingSettlement().success, "fixed equipment report restores without reroll");
        report = StageRunSession.testOnlyBattleReport();
        assertEquals(4, report.kills.length, "restored fixed report keeps its type groups");
        assertEquals(2, report.kills[0].count, "restored fixed report keeps aggregate kills");
        assertTrue(report.kills[0].doll === null && !report.kills[0].individual, "restored fixed portrait cannot become a human doll");
        assertEquals(8, report.allies.length, "restored fixed report keeps every allied unit");
        _root.敌人属性表 = oldProperties;
        _root.发布物资变更消息 = oldFeed;
        delete _root.__brAppearanceFeeds;
    }

    private static function testBattleUnitLifecycle():Void {
        resetWorld(0);
        StageRunSession.begin("友军生命期", "挑战");
        var oldFeed:Function = _root.发布物资变更消息;
        _root.__battleRecordFeeds = [];
        _root.发布物资变更消息 = function(direction,kind,key,count,source,tier,icon,operationId):Void {
            _root.__battleRecordFeeds.push({kind:kind,key:key,direction:direction,operationId:operationId});
        };
        var ally:MovieClip = battleUnit("__brAlly", false);
        ally.dispatcher.subscribe("death", function():Void { _root.__brDeathProbe++; }, ally);
        _root.__brDeathProbe = 0;
        ally.dispatcher.publish("death", ally);
        ally.dispatcher.publish("death", ally);
        UnitBattleRecord.onDown(ally);
        var report:Object = StageRunSession.testOnlyBattleReport();
        assertEquals(2, _root.__brDeathProbe, "battle subscriber retains unrelated death handlers");
        assertEquals(1, report.totalAllyDowns, "death event and fallback deduplicate one life");
        assertEquals(1, report.totalAllyLosses, "down ally counts as one current loss");
        assertEquals(1, report.allies.length, "one unit has one ally record");
        assertEquals(1, _root.__battleRecordFeeds.length, "reentrant death emits one casualty fact");
        assertEquals("casualty", _root.__battleRecordFeeds[0].kind, "casualty has a dedicated kind");
        assertEquals("loss", _root.__battleRecordFeeds[0].direction, "casualty is a loss fact");
        ally.hp = 100;
        UnitBattleRecord.onRevive(ally);
        UnitBattleRecord.onRevive(ally);
        report = StageRunSession.testOnlyBattleReport();
        assertEquals(0, report.totalAllyLosses, "revival removes the current loss exactly once");
        assertEquals("revived", report.allies[0].status, "revival retains the individual record");
        ally.hp = 0;
        UnitBattleRecord.onDown(ally);
        ally.死亡撤退 = true;
        UnitBattleRecord.onRetire(ally);
        report = StageRunSession.testOnlyBattleReport();
        assertEquals(2, report.allies[0].downs, "second life increments downs on the same unit");
        assertEquals(1, report.totalAllyLosses, "two lives still yield one final lost unit");
        assertEquals("retreated", report.allies[0].status, "terminal retreat replaces dead status");
        assertTrue(_root.__battleRecordFeeds[0].operationId !== _root.__battleRecordFeeds[1].operationId,
            "each life has a distinct feed identity");
        var hero:MovieClip = battleUnit("hero", false);
        UnitBattleRecord.onDown(hero);
        var neutral:MovieClip = battleUnit("__brNeutral", null);
        UnitBattleRecord.onDown(neutral);
        report = StageRunSession.testOnlyBattleReport();
        assertEquals(1, report.heroDowns, "controlled hero is counted separately");
        assertEquals(1, report.totalAllyLosses, "hero down never increases allied final loss");
        assertEquals(2, report.allies.length, "hostile neutral is excluded from allied records");
        var enemy:MovieClip = battleUnit("__brEnemy", true);
        assertTrue(UnitBattleRecord.claimPlayerKill(enemy), "a dead enemy grants one kill fact");
        assertFalse(UnitBattleRecord.claimPlayerKill(enemy), "duplicate enemyKilled cannot grant a second kill");
        enemy.hp = 100; UnitBattleRecord.onRevive(enemy); enemy.hp = 0;
        assertTrue(UnitBattleRecord.claimPlayerKill(enemy), "a genuinely revived enemy grants its next life kill");
        var identity:String = String(report.allies[0].unitId);
        ally.removeMovieClip();
        ally = battleUnit("__brAlly", false);
        UnitBattleRecord.onDown(ally);
        report = StageRunSession.testOnlyBattleReport();
        assertEquals(3, report.allies.length, "reused MovieClip path creates a new unit record");
        assertTrue(identity !== report.allies[2].unitId, "unit identity survives AVM1 path reuse");
        ally.removeMovieClip(); hero.removeMovieClip(); neutral.removeMovieClip(); enemy.removeMovieClip();
        _root.发布物资变更消息 = oldFeed;
        delete _root.__battleRecordFeeds; delete _root.__brDeathProbe;
    }

    private static function testRealEnemyKilledCurrentFaction():Void {
        resetWorld(0);
        StageRunSession.begin("真实击杀事件", "挑战");
        var oldStats:Object = _root.killStats;
        var oldFeed:Function = _root.发布击杀播报;
        _root.killStats = {total:0,byType:{}};
        _root.__brKillFeeds = 0;
        _root.发布击杀播报 = function(unit:MovieClip):Void {
            _root.__brKillFeeds++;
            StageRunSession.recordKillProjection(UnitBattleRecord.snapshotAtDeath(unit));
        };
        var shooter:MovieClip = battleUnit("__brShooter", true);
        shooter.hp = 100;
        EnemyKilledEventComponent.initialize(shooter);
        var enemy:MovieClip = battleUnit("__brShotEnemy", true);
        shooter.dispatcher.publish("enemyKilled", enemy, undefined);
        assertEquals(0, _root.killStats.total, "enemy shooter cannot claim a player kill");
        assertEquals(0, _root.__brKillFeeds, "third-party kill does not emit the player feed");
        shooter.是否为敌人 = false;
        shooter.dispatcher.publish("enemyKilled", enemy, undefined);
        assertEquals(1, _root.killStats.total, "callback reads the shooter's current faction after initialization");
        assertEquals(1, StageRunSession.testOnlyBattleReport().totalKills, "real dispatcher reaches the stage report");
        shooter.dispatcher.publish("enemyKilled", enemy, undefined);
        assertEquals(1, _root.killStats.total, "duplicate real event cannot grant another kill");
        var ally:MovieClip = battleUnit("__brShotAlly", false);
        shooter.dispatcher.publish("enemyKilled", ally, undefined);
        assertEquals(1, _root.killStats.total, "allied target is excluded before the kill claim");
        var neutral:MovieClip = battleUnit("__brShotNeutral", null);
        shooter.是否为敌人 = null;
        shooter.dispatcher.publish("enemyKilled", neutral, undefined);
        assertEquals(1, _root.killStats.total, "hostile neutral shooter does not receive player credit");
        shooter.是否为敌人 = false;
        shooter.dispatcher.publish("enemyKilled", neutral, undefined);
        assertEquals(2, _root.killStats.total, "player kill of hostile neutral remains eligible");
        assertEquals(2, StageRunSession.testOnlyBattleReport().totalKills, "hostile neutral kill enters the settlement");
        enemy.hp = 100;
        UnitBattleRecord.onRevive(enemy);
        enemy.长枪 = "复活后换枪";
        enemy.hp = 0;
        shooter.dispatcher.publish("enemyKilled", enemy, undefined);
        var report:Object = StageRunSession.testOnlyBattleReport();
        assertEquals(3, _root.killStats.total, "true revival grants the next real-event kill");
        assertEquals(2, report.kills.length, "same unit's next life retains one individual card");
        assertEquals(2, report.kills[0].count, "individual card counts kills across its lives");
        assertEquals("第一把长枪", report.kills[0].loadout.primary, "individual card retains its first-kill equipment");
        var other:MovieClip = battleUnit("__brShotOther", true);
        shooter.是否为敌人 = true;
        shooter.dispatcher.publish("enemyKilled", other, undefined);
        assertEquals(3, _root.killStats.total, "switching away from player faction stops future credit");
        shooter.是否为敌人 = false;
        other.element = true;
        shooter.dispatcher.publish("enemyKilled", other, undefined);
        assertEquals(3, _root.killStats.total, "map element never becomes a battle unit kill");
        other.element = false;
        other.hp = 100;
        shooter.dispatcher.publish("enemyKilled", other, undefined);
        assertEquals(3, _root.killStats.total, "live target cannot grant a premature kill");
        shooter.removeMovieClip(); enemy.removeMovieClip(); ally.removeMovieClip();
        neutral.removeMovieClip(); other.removeMovieClip();
        _root.killStats = oldStats;
        _root.发布击杀播报 = oldFeed;
        delete _root.__brKillFeeds;
    }

    private static function testIndividualBattleReportFreezeAndRestore():Void {
        resetWorld(0);
        StageRunSession.begin("人形配置快照", "挑战");
        var first:MovieClip = battleUnit("__brFirst", true);
        var second:MovieClip = battleUnit("__brSecond", true);
        var a:Object = UnitBattleRecord.snapshot(first);
        var b:Object = UnitBattleRecord.snapshot(second);
        second.长枪 = "之后换装";
        StageRunSession.recordKillProjection(a);
        StageRunSession.recordKillProjection(b);
        StageRunSession.recordKillProjection({key:"enemy.fixed",displayName:"固定敌人",iconName:"",doll:null,eliteLevel:0});
        StageRunSession.recordKillProjection({key:"enemy.fixed",displayName:"固定敌人",iconName:"",doll:null,eliteLevel:0});
        var ally:MovieClip = battleUnit("__brFrozenAlly", false);
        UnitBattleRecord.onDown(ally);
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(), "new battle report freezes before durable settlement");
        var report:Object = StageRunSession.testOnlyBattleReport();
        assertEquals(2, report.v, "new report has its own v2 schema");
        assertEquals(3, report.kills.length, "two same-name humanoids and one fixed group stay distinct");
        assertEquals(1, report.kills[0].count, "first humanoid is not merged with its sibling");
        assertEquals(1, report.kills[1].count, "second humanoid remains independent");
        assertEquals(2, report.kills[2].count, "fixed monsters retain type aggregation");
        assertEquals("第一把长枪", report.kills[1].loadout.primary, "weapon summary freezes before later changes");
        assertTrue(report.kills[0].unitId !== report.kills[1].unitId, "appearance sharing does not alias unit identity");
        assertEquals(24, report.kills[0].level, "individual level is frozen");
        assertTrue(StageRunSession.persistPreparedSettlement().success, "v2 report passes the AS2 persisted decoder");
        var pending:Object = _root._saveExt.stageSettlement.pending;
        var savedRunId:String = String(report.runId);
        first.长枪 = "新枪";
        assertEquals("第一把长枪", pending.report.kills[0].loadout.primary, "persisted equipment is independent of live units");
        StageRunSession.testOnlyReset();
        assertTrue(StageRunSession.restorePendingSettlement().success, "v2 report restores without reroll");
        report = StageRunSession.testOnlyBattleReport();
        assertEquals(savedRunId, report.runId, "restart retains the report identity");
        assertEquals(2, report.v, "restart retains report version");
        assertEquals(1, report.allies.length, "restart retains ally loss facts");
        assertEquals("第一把长枪", report.kills[0].loadout.primary, "restart retains frozen weapons");
        first.removeMovieClip(); second.removeMovieClip(); ally.removeMovieClip();
    }

    private static function testBattleReportBounds():Void {
        resetWorld(0);
        StageRunSession.begin("战报上限", "挑战");
        var unit:MovieClip = battleUnit("__brBound", true);
        var snapshot:Object = UnitBattleRecord.snapshot(unit);
        for (var i:Number = 0; i < 130; i++) {
            snapshot.unitId = "unit.bound." + i;
            StageRunSession.recordKillProjection(snapshot);
        }
        for (i = 0; i < 66; i++) {
            snapshot.unitId = "ally.bound." + i;
            var token:Object = StageRunSession.recordAllyDown(snapshot, false, null);
            if (i == 65) StageRunSession.recordAllyRevive(token);
        }
        var report:Object = StageRunSession.testOnlyBattleReport();
        assertEquals(130, report.totalKills, "individual overflow does not lose kill totals");
        assertEquals(128, report.kills.length, "individual records have an independent bound");
        assertEquals(2, report.omittedIndividualKills, "omitted individual kill facts are explicit");
        assertEquals(0, report.omittedKillTypes, "individual overflow never becomes a merged type");
        assertEquals(64, report.allies.length, "allied detail list is bounded");
        assertEquals(2, report.omittedAllies, "omitted allied units are explicit");
        assertEquals(66, report.totalAllyDowns, "allied overflow retains all downs");
        assertEquals(65, report.totalAllyLosses, "revival beyond detail cap still corrects final losses");
        StageRunSession.finish("retreat");
        assertTrue(StageRunSession.prepareSettlement(), "bounded v2 report freezes");
        assertTrue(StageRunSession.persistPreparedSettlement().success, "bounded v2 report persists without recombination");
        unit.removeMovieClip();
    }

    private static function testLifecycleAdmissionAndReservation():Void {
        resetWorld(0);
        _root.当前为战斗地图 = true;
        assertEquals("", StageRunSession.reserveStageStart(
            "battle_map", "战斗图旁路", "简单"),
            "no-run battle map still rejects a forged stage reservation");
        _root.当前为战斗地图 = false;
        _root.斗兽标定模式 = true;
        assertEquals("", StageRunSession.reserveStageStart(
            "calibration", "标定旁路", "简单"),
            "no-run calibration state rejects an ordinary stage reservation");
        _root.斗兽标定模式 = false;
        var token:String = StageRunSession.reserveStageStart(
            "focused_test", "准入关卡", "困难");
        assertTrue(token != "", "first asynchronous stage start obtains a reservation");
        assertFalse(attemptReturn(true),
            "canonical return fails closed while a stage start is pending");
        StageManager.getInstance().clear();
        assertTrue(StageRunSession.isStageStartReservationValid(token),
            "ordinary StageManager.clear cannot cancel a pending reservation");
        assertEquals("", StageRunSession.reserveStageStart(
            "focused_test_2", "第二关卡", "简单"),
            "a second asynchronous start cannot reserve the same vacant run slot");
        assertFalse(StageRunSession.canStartStage(),
            "pending reservation closes the public stage admission gate");
        assertFalse(StageRunSession.cancelStageStart("wrong-token"),
            "only the exact owner token can cancel a reservation");
        assertTrue(StageRunSession.cancelStageStart(token),
            "the exact owner token releases a failed transition");
        assertFalse(StageRunSession.begin("准入关卡", "困难", token),
            "a cancelled asynchronous token cannot start a stale loaded scene");
        assertTrue(StageRunSession.testOnlySnapshot() == null,
            "cancelled token rejection creates no replacement run");
        assertTrue(StageRunSession.canStartStage(),
            "failed transition cancellation reopens stage admission");

        var beforeRestartToken:String = StageRunSession.reserveStageStart(
            "restart_aba", "重启前关卡", "简单");
        StageRunSession.resetForRestart();
        var afterRestartToken:String = StageRunSession.reserveStageStart(
            "restart_aba", "重启后关卡", "简单");
        assertTrue(beforeRestartToken != "" && afterRestartToken != ""
                && beforeRestartToken != afterRestartToken,
            "restart never reuses a prior stage-start token");
        assertFalse(StageRunSession.isStageStartReservationValid(beforeRestartToken)
                || StageRunSession.cancelStageStart(beforeRestartToken),
            "pre-restart token cannot inspect or cancel the post-restart reservation");
        assertTrue(StageRunSession.isStageStartReservationValid(afterRestartToken),
            "post-restart reservation remains owned by its new exact token");
        StageRunSession.cancelStageStart(afterRestartToken);

        token = StageRunSession.reserveStageStart(
            "focused_test", "准入关卡", "困难");
        assertTrue(token != "", "a later valid transition can reserve again");
        assertFalse(StageRunSession.begin("准入关卡", "困难"),
            "a matching target without the exact token cannot steal a reservation");
        assertTrue(StageRunSession.begin("准入关卡", "困难", token),
            "first gameplay frame consumes the matching reservation");
        var runId:String = String(StageRunSession.testOnlySnapshot().runId);
        assertFalse(StageRunSession.canStartStage(),
            "an active run blocks every new stage start");
        assertFalse(StageRunSession.begin("覆盖关卡", "简单"),
            "an active run cannot be overwritten by a second begin");
        assertEquals(runId, String(StageRunSession.testOnlySnapshot().runId),
            "rejected second begin preserves the original run identity");
        assertFalse(StageRunSession.canNavigateAwayFromStage(),
            "an active run blocks map and stage-select scene exits");

        StageRunSession.finish("victory");
        assertFalse(StageRunSession.canStartStage(),
            "victory remains nonterminal until canonical return and settlement");
        assertFalse(StageRunSession.canNavigateAwayFromStage(),
            "victory cannot bypass the canonical return lifecycle");
        assertTrue(attemptReturn(true),
            "canonical return freezes the victory settlement");
        assertTrue(StageRunSession.canStartStage(),
            "durably stashed stock alone does not block a new run");
        StageRunSession.onSettlementState("ABANDONED", 0);
        _root.当前为战斗地图 = false;
        assertTrue(StageRunSession.canStartStage(),
            "terminal settlement after return allows the next stage");
        assertTrue(StageRunSession.canNavigateAwayFromStage(),
            "terminal settlement after return allows ordinary navigation");
        token = StageRunSession.reserveStageStart(
            "focused_test", "下一关", "简单");
        assertTrue(token != "", "terminal returned run can reserve the next stage");
        assertTrue(StageRunSession.cancelStageStart(token),
            "terminal-run reservation remains exactly cancellable");

        resetWorld(0);
        assertTrue(StageRunSession.begin("失败关卡", "困难"),
            "failure coverage creates an independent active run");
        StageRunSession.finish("failure");
        assertFalse(StageRunSession.canStartStage(),
            "failure remains nonterminal until canonical return and settlement");
        assertFalse(StageRunSession.canNavigateAwayFromStage(),
            "failure cannot bypass the canonical return lifecycle");
    }

    private static function testStageManagerReservationAuthority():Void {
        var manager:StageManager = StageManager.getInstance();
        var stageData:Array = [minimalManagerStage("")];
        var obtainIndex:ItemObtainIndex = ItemObtainIndex.getInstance();
        var oldFade:Object = _root.淡出动画;
        var oldReturnBase:Object = _root.返回基地;
        obtainIndex.clearDynamicDiscoveries();

        resetWorld(0);
        _root.当前为战斗地图 = false;
        manager.dispose();
        var tokenA:String = StageRunSession.reserveStageStart(
            "manager_a", "管理器 A", "简单");
        assertTrue(manager.initialize(stageData, null, tokenA, false),
            "StageManager accepts a valid exact reservation before mutation");
        assertFalse(manager.abortPreparedStage("wrong-token"),
            "prepared manager rejects a forged abort token");
        assertTrue(StageRunSession.isStageStartReservationValid(tokenA),
            "forged abort preserves the exact reservation");
        assertTrue(manager.abortPreparedStage(tokenA),
            "exact abort clears an unentered prepared manager");
        assertFalse(manager.isActive,
            "exact abort clears prepared manager activity");

        var preservedRewards:Array = [["旧场景奖励", 1, 1]];
        var preparedRewards:Array = [["候选关奖励", 1, 1]];
        var preparedRewardConfig:Array = [{
            Name:"候选关掉落索引物", AcquisitionProbability:1, QuantityMax:1
        }];
        _root.关卡可获得奖励品 = preservedRewards;
        tokenA = StageRunSession.reserveStageStart(
            "manager_reward_abort", "奖励预载取消", "简单");
        assertTrue(manager.initialize(stageData, null, tokenA, false,
                preparedRewards, "奖励预载取消", preparedRewardConfig)
                && _root.关卡可获得奖励品 === preservedRewards
                && !obtainIndex.isStageDiscovered("奖励预载取消")
                && manager["hasPreparedStageRewardCache"] === true,
            "StageManager stages candidate rewards and drops without old-scene mutation");
        assertTrue(manager.abortPreparedStage(tokenA)
                && _root.关卡可获得奖励品 === preservedRewards
                && !obtainIndex.isStageDiscovered("奖励预载取消")
                && manager["hasPreparedStageRewardCache"] === false,
            "exact preload abort discards staged rewards and drops without pollution");

        tokenA = StageRunSession.reserveStageStart(
            "manager_a", "管理器 A", "简单");
        assertTrue(manager.initialize(stageData, null, tokenA, false),
            "late A/B coverage prepares request A");
        assertTrue(manager.abortPreparedStage(tokenA),
            "request A can release only its own preload");
        var tokenB:String = StageRunSession.reserveStageStart(
            "manager_b", "管理器 B", "简单");
        assertTrue(manager.initialize(stageData, null, tokenB, false),
            "request B can prepare after A releases");
        assertFalse(manager.abortPreparedStage(tokenA),
            "late request A error cannot abort prepared request B");
        assertTrue(manager.isActive
                && StageRunSession.isStageStartReservationValid(tokenB),
            "late A error preserves B manager state and reservation");
        assertTrue(manager.abortPreparedStage(tokenB),
            "request B remains exactly abortable by its own token");

        var invalidStageData:Array = [minimalManagerStage("missing_pool")];
        var invalidToken:String = StageRunSession.reserveStageStart(
            "invalid_timepool", "无效计时池", "简单");
        assertFalse(manager.initialize(invalidStageData, null, invalidToken, false),
            "invalid TimePool references fail StageManager initialization");
        assertTrue(StageRunSession.canStartStage() && !manager.isActive,
            "invalid TimePool exact-cancels reservation and leaves no active preload");

        var forgedToken:String = StageRunSession.reserveStageStart(
            "ordinary", "普通关", "简单");
        assertFalse(manager.initialize(stageData, null, forgedToken, true),
            "calibration host admission rejects a forged ordinary reservation source");
        assertTrue(StageRunSession.cancelStageStart(forgedToken),
            "owner can release reservation rejected by forged calibration admission");

        var calibrationToken:String = StageRunSession.reserveStageStart(
            "arena_calibration", "DEATH MATCH角斗场", "");
        assertTrue(manager.initialize(stageData, null, calibrationToken, true),
            "narrow calibration host accepts its exact source and target token");
        assertTrue(manager.abortPreparedStage(calibrationToken),
            "calibration preload has the same exact abort semantics");

        var cancelledCalibrationToken:String = StageRunSession.reserveStageStart(
            "arena_calibration", "DEATH MATCH角斗场", "");
        assertTrue(manager.initialize(stageData, null, cancelledCalibrationToken, true),
            "cancelled calibration coverage first prepares an exact host admission");
        StageRunSession.cancelStageStart(cancelledCalibrationToken);
        _root.斗兽标定模式 = true;
        _root.角斗场对手类型 = "calibration";
        manager.initStage();
        assertTrue(!manager.isActive && _root.当前为战斗地图 == false
                && StageRunSession.testOnlySnapshot() == null
                && _root.斗兽标定模式 !== true
                && _root.角斗场对手类型 != "calibration",
            "cancelled calibration token cannot enter or leave active calibration globals");
        _root.斗兽标定模式 = false;
        _root.角斗场对手类型 = undefined;

        var mismatchToken:String = StageRunSession.reserveStageStart(
            "normal_stage", "正规目标", "简单");
        assertTrue(manager.initialize(stageData, null, mismatchToken, false),
            "normal preload initializes before target mismatch coverage");
        _root.斗兽标定模式 = true;
        _root.角斗场对手类型 = "calibration";
        _root.当前关卡名 = "伪造目标";
        _root.当前关卡难度 = "简单";
        manager.initStage();
        assertTrue(!manager.isActive && StageRunSession.testOnlySnapshot() == null
                && !StageRunSession.isStageStartReservationValid(mismatchToken),
            "stale calibration globals cannot bypass normal token target matching");
        _root.斗兽标定模式 = false;
        _root.角斗场对手类型 = undefined;

        resetWorld(0);
        _root.当前为战斗地图 = false;
        manager.dispose();
        _root.当前关卡名 = "初始化异常关";
        _root.当前关卡难度 = "简单";
        var setupReturnCalls:Number = 0;
        var setupFadeCalls:Number = 0;
        _root.淡出动画 = {淡出跳转帧:function(frame:String):Void {
            setupFadeCalls++;
        }};
        _root.返回基地 = function():Boolean {
            setupReturnCalls++;
            if (!StageRunSessionTest.attemptReturn(true)) return false;
            _root.淡出动画.淡出跳转帧("基地门口");
            manager.clear();
            _root.当前为战斗地图 = false;
            return true;
        };
        var setupFailureToken:String = StageRunSession.reserveStageStart(
            "setup_failure", "初始化异常关", "简单");
        assertTrue(manager.initialize(stageData, null, setupFailureToken, false,
                preparedRewards, "初始化异常关", preparedRewardConfig)
                && !obtainIndex.isStageDiscovered("初始化异常关"),
            "normal initStage coverage keeps staged drops undiscovered before exact init");
        manager["stageEventHandler"] = {
            init:function():Void {
                throw new Error("synthetic normal stage setup failure");
            },
            clear:function():Void {}
        };
        manager.initStage();
        var setupFailureState:Object = StageRunSession.testOnlySnapshot();
        assertTrue(_root.关卡可获得奖励品 !== preservedRewards
                && _root.关卡可获得奖励品[0][0] == "候选关奖励"
                && obtainIndex.isStageDiscovered("初始化异常关")
                && manager["hasPreparedStageRewardCache"] === false,
            "first exact gameplay init commits staged rewards and drops exactly once");
        assertTrue(!manager.isActive && _root.当前为战斗地图 === false
                && !StageRunSession.isStageStartReservationValid(setupFailureToken)
                && setupReturnCalls == 1 && setupFadeCalls == 1,
            "normal setup throw invokes one canonical return/fade and leaves no active manager");
        assertTrue(setupFailureState != null
                && setupFailureState.outcome == "failure"
                && setupFailureState.returnRequested === true,
            "normal setup throw becomes a canonical returnable failure terminal");
        manager.dispose();

        resetWorld(0);
        _root.当前为战斗地图 = false;
        manager.dispose();
        _root.当前关卡名 = "空奖励关";
        _root.当前关卡难度 = "简单";
        _root.关卡可获得奖励品 = preservedRewards;
        var emptyFadeCalls:Number = 0;
        var emptyReturnCalls:Number = 0;
        _root.淡出动画 = {淡出跳转帧:function(frame:String):Void {
            emptyFadeCalls++;
        }};
        _root.返回基地 = function():Boolean {
            emptyReturnCalls++;
            if (!StageRunSessionTest.attemptReturn(true)) return false;
            _root.淡出动画.淡出跳转帧("基地门口");
            manager.clear();
            _root.当前为战斗地图 = false;
            return true;
        };
        var emptyRewardToken:String = StageRunSession.reserveStageStart(
            "empty_reward", "空奖励关", "简单");
        assertTrue(manager.initialize(stageData, null, emptyRewardToken, false,
                [], "空奖励关", [])
                && _root.关卡可获得奖励品 === preservedRewards
                && manager["hasPreparedStageRewardCache"] === true,
            "empty reward preload remains staged and preserves old-scene rewards");
        manager["stageEventHandler"] = {
            init:function():Void {
                throw new Error("synthetic empty reward setup stop");
            },
            clear:function():Void {}
        };
        manager.initStage();
        assertTrue(_root.关卡可获得奖励品 instanceof Array
                && _root.关卡可获得奖励品.length == 0
                && manager["hasPreparedStageRewardCache"] === false
                && emptyReturnCalls == 1 && emptyFadeCalls == 1,
            "first exact gameplay init commits an authored empty reward list");
        manager.dispose();

        resetWorld(0);
        _root.当前为战斗地图 = false;
        manager.dispose();
        _root.当前关卡名 = "掉落提交异常关";
        _root.当前关卡难度 = "简单";
        _root.关卡可获得奖励品 = preservedRewards;
        var commitThrowFadeCalls:Number = 0;
        var commitThrowReturnCalls:Number = 0;
        _root.淡出动画 = {淡出跳转帧:function(frame:String):Void {
            commitThrowFadeCalls++;
        }};
        _root.返回基地 = function():Boolean {
            commitThrowReturnCalls++;
            if (!StageRunSessionTest.attemptReturn(true)) return false;
            _root.淡出动画.淡出跳转帧("基地门口");
            manager.clear();
            _root.当前为战斗地图 = false;
            return true;
        };
        var commitThrowToken:String = StageRunSession.reserveStageStart(
            "reward_commit_throw", "掉落提交异常关", "简单");
        assertTrue(manager.initialize(stageData, null, commitThrowToken, false,
                preparedRewards, "掉落提交异常关", preparedRewardConfig)
                && _root.关卡可获得奖励品 === preservedRewards,
            "drop commit exception coverage first prepares without visible mutation");
        var originalUpdateStageDrops:Function = obtainIndex.updateStageDrops;
        var updateStageDropsThrowCount:Number = 0;
        obtainIndex["updateStageDrops"] = function(stageName:String,
                rewards:Array):Boolean {
            updateStageDropsThrowCount++;
            throw new Error("synthetic updateStageDrops failure");
            return false;
        };
        manager.initStage();
        obtainIndex["updateStageDrops"] = originalUpdateStageDrops;
        assertTrue(updateStageDropsThrowCount == 1
                && _root.关卡可获得奖励品 === preservedRewards
                && manager["hasPreparedStageRewardCache"] === false
                && !manager.isActive && _root.当前为战斗地图 === false
                && commitThrowReturnCalls == 1 && commitThrowFadeCalls == 1,
            "drop commit throw preserves old rewards and enters recoverable failure return");
        manager.dispose();

        resetWorld(0);
        _root.当前为战斗地图 = false;
        manager.dispose();
        _root.当前关卡名 = "初始化异常重试关";
        _root.当前关卡难度 = "简单";
        var retryFade:Object = {
            calls:0,
            failNext:true,
            淡出跳转帧:function(frame:String):Void {
                this.calls++;
                if (this.failNext) throw new Error("synthetic fade failure");
            }
        };
        var retryReturnCalls:Number = 0;
        _root.淡出动画 = retryFade;
        _root.返回基地 = function():Boolean {
            retryReturnCalls++;
            if (!StageRunSessionTest.attemptReturn(true)) return false;
            try {
                _root.淡出动画.淡出跳转帧("基地门口");
            } catch (fadeError) {
                return false;
            }
            manager.clear();
            _root.当前为战斗地图 = false;
            return true;
        };
        var retryFailureToken:String = StageRunSession.reserveStageStart(
            "setup_failure_retry", "初始化异常重试关", "简单");
        assertTrue(manager.initialize(stageData, null, retryFailureToken, false),
            "retryable initStage failure coverage prepares an exact first stage");
        manager["stageEventHandler"] = {
            init:function():Void {
                throw new Error("synthetic retryable stage setup failure");
            },
            clear:function():Void {}
        };
        manager.initStage();
        var retryFailureState:Object = StageRunSession.testOnlySnapshot();
        assertTrue(manager.isActive && manager.isFailed
                && _root.当前为战斗地图 === true
                && retryReturnCalls == 1 && retryFade.calls == 1
                && retryFailureState != null
                && retryFailureState.outcome == "failure"
                && retryFailureState.returnRequested === true,
            "rejected first fade preserves a fail-stopped battle manager for retry");
        retryFade.failNext = false;
        var retryAccepted:Boolean = _root.返回基地();
        assertTrue(retryAccepted && retryReturnCalls == 2 && retryFade.calls == 2
                && !manager.isActive && _root.当前为战斗地图 === false,
            "second canonical return retries the frozen run and clears after fade");
        manager.dispose();

        resetWorld(0);
        _root.当前为战斗地图 = false;
        _root.斗兽标定模式 = false;
        _root.角斗场对手类型 = undefined;
        var calibrationSetupToken:String = StageRunSession.reserveStageStart(
            "arena_calibration", "DEATH MATCH角斗场", "");
        assertTrue(manager.initialize(stageData, null, calibrationSetupToken, true),
            "calibration initStage failure coverage prepares its exact host token");
        _root.斗兽标定模式 = true;
        _root.角斗场对手类型 = "calibration";
        manager["stageEventHandler"] = {
            init:function():Void {
                throw new Error("synthetic calibration stage setup failure");
            },
            clear:function():Void {}
        };
        manager.initStage();
        assertTrue(!manager.isActive && _root.当前为战斗地图 === false
                && StageRunSession.testOnlySnapshot() == null
                && StageRunSession.canStartStage()
                && _root.斗兽标定模式 !== true,
            "calibration setup throw clears host state without creating a run or leak");
        manager.dispose();

        resetWorld(0);
        _root.当前为战斗地图 = false;
        assertTrue(StageRunSession.begin("活动清理门", "简单"),
            "ordinary clear coverage creates an active run");
        manager.isActive = true;
        manager.clear();
        assertTrue(manager.isActive && StageRunSession.testOnlySnapshot() != null,
            "ordinary StageManager.clear rejects an active run without half cleanup");
        manager.dispose();
        assertTrue(!manager.isActive && StageRunSession.testOnlySnapshot() == null
                && _root.当前为战斗地图 === false,
            "restart dispose force-resets manager and StageRunSession together");
        var restartToken:String = StageRunSession.reserveStageStart(
            "after_restart", "重启后关卡", "简单");
        assertTrue(restartToken != "",
            "forced restart reset reopens exact stage reservation admission");
        StageRunSession.cancelStageStart(restartToken);
        _root.淡出动画 = oldFade;
        _root.返回基地 = oldReturnBase;
    }

    /** Execute the actual initStage -> initializeStageWorld -> calibration host token path. */
    private static function testCalibrationReadyTokenPropagation():Void {
        resetWorld(0);
        var manager:StageManager = StageManager.getInstance();
        manager.dispose();
        var savedWorld:Object = _root.gameworld;
        var keys:Array = ["斗兽标定模式", "角斗场对手类型", "当前关卡名", "当前关卡难度",
            "当前通关的关卡", "关卡类型", "敌人同伴数", "敌人总数", "当前为战斗地图",
            "加载场景背景", "加载后景", "绘制地图碰撞箱", "通过数组绘制地图碰撞箱",
            "场景转换函数", "Xmin", "Xmax", "Ymin", "Ymax", "d_倒计时显示"];
        var saved:Object = {};
        for (var k:Number = 0; k < keys.length; k++) saved[keys[k]] = _root[keys[k]];
        var weatherApi:Object = org.flashNight.arki.weather.WeatherSystem;
        var lightsApi:Object = org.flashNight.arki.render.SceneLightBridge;
        var calibrationApi:Object = org.flashNight.arki.merc.ArenaCalibrationService;
        var originalWeather:Function = weatherApi.getInstance;
        var originalLights:Function = lightsApi.configure;
        var originalReady:Function = calibrationApi.onCalibrationStageReady;
        var holder:MovieClip = _root.createEmptyMovieClip("__calibrationStageTokenFixture", _root.getNextHighestDepth());
        var observed:Object = {readyCount:0, startCount:0};
        var prepared:Boolean = false;
        var token:String = "";
        try {
            var world:MovieClip = holder.createEmptyMovieClip("world", 1);
            _root.gameworld = world;
            world.createEmptyMovieClip("出生地", 1);
            world.createEmptyMovieClip("背景", 2);
            world.createEmptyMovieClip("门1", 3);
            world.createEmptyMovieClip("地图", 4);
            world.dispatcher = {publish:function(eventName:String):Void {
                if (eventName != "Start") return;
                observed.startCount++;
                observed.identityAtStart = _root.gameworld.__stageReturnWorldIdentity;
                _root.gameworld.removeMovieClip();
                _root.gameworld = holder.createEmptyMovieClip("world", 1);
                org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld);
            }};
            var environment:Object = {对齐原点:false, Xmin:0, Xmax:960, Ymin:100, Ymax:500,
                背景长:960, 背景高:540, 门:[null,{}], 背景元素:[], 地图碰撞箱:[], 场景灯:[]};
            var config:Object = {value:environment,
                getStageEnv:function(url:String):Object {return this.value;},
                getStageEnvDefault:function():Object {return this.value;},
                setInfiniteMapEnvInfo:function(value:Object):Void {}};
            var weather:Object = {config:config, getEnvConfig:function():Object {return this.config;}};
            weatherApi.getInstance = function():Object {return weather;};
            lightsApi.configure = function(base:Array, extra:Array, key:String):Void {};
            _root.加载场景背景 = function(value):Void {};
            _root.加载后景 = function(value):Void {};
            _root.绘制地图碰撞箱 = function():Void {};
            _root.通过数组绘制地图碰撞箱 = function(value):Void {};
            _root.场景转换函数 = {是否从门加载角色:false};
            _root.d_倒计时显示 = {};
            calibrationApi.onCalibrationStageReady = function(readyWorld:Object,
                    readyIdentity:Object, readyToken:String):Void {
                observed.readyCount++;
                observed.token = readyToken;
                observed.fieldToken = manager["stageStartToken"];
                observed.samePathRebound = readyWorld === _root.gameworld;
                observed.capturedBeforeStart = readyIdentity === observed.identityAtStart;
                observed.rejectsReplacement = readyIdentity !== _root.gameworld.__stageReturnWorldIdentity;
            };
            _root.斗兽标定模式 = false;
            _root.角斗场对手类型 = undefined;
            token = StageRunSession.reserveStageStart("arena_calibration", "DEATH MATCH角斗场", "");
            var stageData:Array = [{BasicInformation:{Background:"token-fixture.swf"},
                Instances:{Instance:[]}, SpawnPoint:{Point:[]}, Pickups:{Pickup:[]}, Wave:{SubWave:[]}}];
            prepared = manager.initialize(stageData, null, token, true);
            manager["sceneManager"] = {gameworld:world,
                calibrateDepth:function(low:Number, high:Number):Boolean {
                    return low === environment.Ymin && high === environment.Ymax;
                },
                addBodyLayers:function(width:Number, height:Number):Void {},
                placeStageInstances:function():Array { return []; }};
            manager["stageEventHandler"] = {init:function(value):Void {}, clear:function():Void {}};
            _root.斗兽标定模式 = true;
            _root.角斗场对手类型 = "calibration";
            manager.initStage();
            observed.noOrdinaryRun = StageRunSession.testOnlySnapshot() == null
                && !StageRunSession.isStageStartReservationValid(token)
                && StageRunSession.getStageStartBlockReason() == "calibration_active";
        } catch (fixtureError) {
            observed.error = String(fixtureError);
        } finally {
            try { manager.dispose(); } catch (cleanupError) { observed.cleanupError = String(cleanupError); }
            weatherApi.getInstance = originalWeather;
            lightsApi.configure = originalLights;
            calibrationApi.onCalibrationStageReady = originalReady;
            holder.removeMovieClip();
            _root.gameworld = savedWorld;
            for (var j:Number = 0; j < keys.length; j++) _root[keys[j]] = saved[keys[j]];
        }
        assertTrue(prepared && token != "", "real calibration token-flow fixture reserves and prepares an exact stage");
        assertTrue(observed.readyCount == 1 && observed.token === token && observed.fieldToken === "",
            "real initStage passes its captured token through initializeStageWorld after clearing the field");
        assertTrue(observed.startCount == 1 && observed.samePathRebound === true
                && observed.capturedBeforeStart === true && observed.rejectsReplacement === true,
            "calibration host captures the plain world identity before a real same-path Start replacement");
        assertTrue(observed.noOrdinaryRun === true && observed.error == undefined && observed.cleanupError == undefined,
            "calibration token-flow creates no ordinary run and restores its fixture: " + String(observed.error || ""));
    }

    private static function minimalManagerStage(timePoolRef:String):Object {
        var stage:Object = {
            BasicInformation:{Environment:{}},
            Wave:{SubWave:[]}
        };
        if (timePoolRef != "") stage.TimePoolRef = timePoolRef;
        return stage;
    }

    private static function testStageLoaderRootExactlyOnce():Void {
        resetWorld(0);
        _root.当前为战斗地图 = false;
        var productionLoader:Function = _root.载入关卡数据;
        assertTrue(typeof productionLoader == "function",
            "focused runner includes the production stage XML root coordinator");
        if (typeof productionLoader != "function") return;

        var loaderPrototype:Object =
            org.flashNight.gesh.xml.LoadXml.BaseStageXMLLoader.prototype;
        var oldLoad:Function = loaderPrototype.load;
        var oldManager:Object = StageManager.instance;
        var oldDebug:Object = _root.发布调试消息;
        var oldRewardsParser:Object = _root.解析并设置奖励品配置;
        var successCount:Number = 0;
        var errorCount:Number = 0;
        var stageData:Object = {
            Rewards:{Reward:[["loader-cache-probe", 1, 1]]},
            SubStage:[minimalManagerStage("")],
            TimePools:null
        };
        var managerStub:Object = {
            initializeCalls:0,
            abortCalls:0,
            prepared:false,
            stagedRewards:null,
            stagedDropName:"",
            stagedRewardConfig:null,
            throwInitialize:true,
            initialize:function(data, timePools, reservationToken,
                    allowCalibrationHost, stageRewards, stageDropName,
                    stageRewardConfig):Boolean {
                this.initializeCalls++;
                this.prepared = true;
                this.stagedRewards = stageRewards;
                this.stagedDropName = stageDropName;
                this.stagedRewardConfig = stageRewardConfig;
                if (this.throwInitialize) {
                    throw new Error("synthetic initialize failure");
                    return false;
                }
                return true;
            },
            abortPreparedStage:function(token:String):Boolean {
                this.abortCalls++;
                this.prepared = false;
                return true;
            }
        };
        var token:String = StageRunSession.reserveStageStart(
            "root_loader_throw", "生产根加载异常", "简单");

        StageManager["instance"] = managerStub;
        _root.发布调试消息 = function():Void {
            throw new Error("synthetic debug projection failure");
        };
        var oldStageRewards:Object = _root.关卡可获得奖励品;
        var loaderPreservedRewards:Array = [["loader-old-scene", 1, 1]];
        _root.关卡可获得奖励品 = loaderPreservedRewards;
        _root.解析并设置奖励品配置 = function():Array {
            return [["loader-staged-reward", 1, 1]];
        };
        loaderPrototype.load = function(onLoaded:Function, onLoadError:Function):Void {
            onLoaded(stageData);
            // 模拟底层错误/成功重复回调；root 必须保持 one-shot terminal。
            onLoadError();
            onLoaded(stageData);
        };

        productionLoader("无限过图", "data/stages/test.xml",
            function():Void { successCount++; },
            function():Void { errorCount++; }, token, false);

        assertEquals(1, managerStub.initializeCalls,
            "production stage XML root invokes throwing initialize once");
        assertTrue(errorCount == 1 && successCount == 0,
            "initialize throw produces exactly one error and zero success callbacks");
        assertTrue(managerStub.abortCalls == 1 && managerStub.prepared === false,
            "initialize throw exact-aborts its prepared manager state once");
        assertTrue(!StageRunSession.isStageStartReservationValid(token)
                && StageRunSession.canStartStage(),
            "initialize throw releases only its stage-start reservation");

        var successToken:String = StageRunSession.reserveStageStart(
            "root_loader_success", "生产根加载成功", "简单");
        managerStub.throwInitialize = false;
        managerStub.prepared = false;
        successCount = 0;
        errorCount = 0;
        productionLoader("无限过图", "data/stages/test.xml",
            function():Void { successCount++; },
            function():Void { errorCount++; }, successToken, false);
        assertTrue(successCount == 1 && errorCount == 0,
            "success debug throw still hands off exactly one success callback");
        assertTrue(managerStub.initializeCalls == 2 && managerStub.abortCalls == 1,
            "success and duplicate terminal callbacks do not repeat initialize or abort");
        assertTrue(managerStub.prepared === true
                && StageRunSession.isStageStartReservationValid(successToken),
            "success debug throw leaves prepared manager and exact token to its caller");
        assertTrue(_root.关卡可获得奖励品 === loaderPreservedRewards
                && managerStub.stagedRewards[0][0] == "loader-staged-reward"
                && managerStub.stagedDropName == "test"
                && managerStub.stagedRewardConfig[0][0] == "loader-cache-probe",
            "production root stages rewards on the exact manager without old-scene mutation");
        StageRunSession.cancelStageStart(successToken);
        managerStub.prepared = false;

        loaderPrototype.load = oldLoad;
        StageManager["instance"] = oldManager;
        _root.发布调试消息 = oldDebug;
        _root.解析并设置奖励品配置 = oldRewardsParser;
        _root.关卡可获得奖励品 = oldStageRewards;
        StageRunSession.testOnlyReset();
    }

    private static function testStageManagerProjectionFailures():Void {
        var manager:StageManager = StageManager.getInstance();
        var oldServer:Object = _root.server;
        var oldGameworld:Object = _root.gameworld;
        var oldStageAnimation:Object = _root.最上层加载外部动画;
        var oldStageFinished:Object = _root.关卡结束;
        var oldStageFrame:Object = _root.关卡地图帧值;
        var timedStage:Array = [minimalManagerStage("hud_pool")];
        var timePools:Array = [{
            Id:"hud_pool", DurationSeconds:5,
            DisplayName:"回归计时", TimeoutResult:"FailStage"
        }];
        var throwingServer:Object = {
            isSocketConnected:true,
            sendCount:0,
            sendSocketMessage:function():Boolean {
                this.sendCount++;
                throw new Error("synthetic socket failure");
                return false;
            }
        };
        _root.server = throwingServer;

        resetWorld(0);
        _root.当前为战斗地图 = false;
        manager.dispose();
        var abortToken:String = StageRunSession.reserveStageStart(
            "projection_abort", "投影清理", "简单");
        assertTrue(manager.initialize(timedStage, timePools, abortToken, false),
            "projection failure coverage prepares a timed stage");
        manager["timePoolController"].enterStage(0);
        assertTrue(manager.abortPreparedStage(abortToken) && !manager.isActive
                && StageRunSession.canStartStage(),
            "socket throw during TimePool flush still fully aborts manager and reservation");

        var clearToken:String = StageRunSession.reserveStageStart(
            "projection_clear", "清图投影", "简单");
        assertTrue(manager.initialize(timedStage, timePools, clearToken, false)
                && StageRunSession.begin("清图投影", "简单", clearToken),
            "clearStage projection coverage prepares a timed stage");
        var clearEvents:Array = [];
        manager.currentStage = 0;
        manager["currentStageInfo"] = {
            basicInfo:{Animation:{Load:0, Path:"synthetic"}, EndFrame:""}
        };
        _root.最上层加载外部动画 = function():Void {
            throw new Error("synthetic clear animation failure");
        };
        var clearWorld:MovieClip = _root.createEmptyMovieClip(
            "__stageManagerClearWorld", _root.getNextHighestDepth());
        clearWorld.关卡结束 = false;
        clearWorld.允许通行 = false;
        clearWorld.通关箭头 = {_visible:true};
        clearWorld.dispatcher = {
            publish:function(name:String):Void {
                clearEvents.push(name);
                if (name == "Clear" || name == "StageFinished") {
                    throw new Error("synthetic " + name + " listener failure");
                }
            }
        };
        _root.gameworld = clearWorld;
        manager.gameworld = clearWorld;
        manager["timePoolController"].enterStage(0);
        var clearEscaped:Boolean = false;
        try {
            manager.clearStage();
        } catch (clearError) {
            clearEscaped = true;
        }
        assertFalse(clearEscaped,
            "clearStage contains TimePool and native HUD socket projection failures");
        assertTrue(manager.isCleared && manager.isFinished
                && StageRunSession.testOnlySnapshot().outcome == "victory"
                && clearEvents.length == 2
                && clearEvents[0] == "Clear"
                && clearEvents[1] == "StageFinished",
            "throwing StageFinished listener still commits authoritative victory exactly once");
        manager.dispose();
        clearWorld.removeMovieClip();

        resetWorld(0);
        _root.当前为战斗地图 = false;
        var failToken:String = StageRunSession.reserveStageStart(
            "projection_fail", "失败投影", "简单");
        assertTrue(manager.initialize(timedStage, timePools, failToken, false)
                && StageRunSession.begin("失败投影", "简单", failToken),
            "failStage projection coverage creates the exact active run");
        var failEvents:Array = [];
        manager.currentStage = 0;
        var failWorld:MovieClip = _root.createEmptyMovieClip(
            "__stageManagerFailWorld", _root.getNextHighestDepth());
        failWorld.关卡结束 = false;
        failWorld.允许通行 = true;
        failWorld.通关箭头 = {_visible:true};
        failWorld.dispatcher = {
            publish:function(name:String):Void {
                failEvents.push(name);
                throw new Error("synthetic StageFailed listener failure");
            }
        };
        manager.gameworld = failWorld;
        manager["timePoolController"].enterStage(0);
        var failEscaped:Boolean = false;
        try {
            manager.failStage();
        } catch (failError) {
            failEscaped = true;
        }
        assertFalse(failEscaped,
            "failStage contains TimePool and native HUD socket projection failures");
        assertTrue(manager.isFailed && failEvents[0] == "StageFailed"
                && StageRunSession.testOnlySnapshot().outcome == "failure",
            "failStage socket throw still commits failure and publishes StageFailed");

        manager.dispose();
        failWorld.removeMovieClip();

        resetWorld(0);
        _root.当前为战斗地图 = false;
        var finishToken:String = StageRunSession.reserveStageStart(
            "projection_finish", "完成回调投影", "简单");
        assertTrue(manager.initialize(timedStage, timePools, finishToken, false)
                && StageRunSession.begin("完成回调投影", "简单", finishToken),
            "finish callback failure coverage creates the exact active run");
        manager.currentStage = 0;
        manager["currentStageInfo"] = {
            basicInfo:{Animation:{Load:1}, EndFrame:"投影完成帧"}
        };
        _root.关卡结束 = function():Void {
            throw new Error("synthetic finish callback failure");
        };
        var finishEscaped:Boolean = false;
        try {
            manager.finishStage();
        } catch (finishError) {
            finishEscaped = true;
        }
        assertTrue(!finishEscaped && manager.isFinished
                && StageRunSession.testOnlySnapshot().outcome == "victory"
                && _root.关卡地图帧值 == "投影完成帧",
            "throwing finish callback cannot interrupt victory terminal or EndFrame");

        var closeWorld:MovieClip = _root.createEmptyMovieClip(
            "__stageManagerCloseWorld", _root.getNextHighestDepth());
        manager.gameworld = closeWorld;
        manager.environment = {synthetic:true};
        manager.spawnPoints = [closeWorld];
        manager.isCleared = true;
        manager["spawner"] = {close:function():Void {
            throw new Error("synthetic spawner close failure");
        }};
        manager["stageEventHandler"] = {clear:function():Void {
            throw new Error("synthetic handler clear failure");
        }};
        var closeEscaped:Boolean = false;
        try {
            manager.closeStage();
        } catch (closeError) {
            closeEscaped = true;
        }
        assertTrue(!closeEscaped && manager.gameworld == null
                && manager.environment == null && manager.spawnPoints == null
                && manager.isCleared === false,
            "throwing close callbacks cannot retain manager refs or cleared flag");
        closeWorld.removeMovieClip();
        manager.dispose();
        _root.server = oldServer;
        _root.gameworld = oldGameworld;
        _root.最上层加载外部动画 = oldStageAnimation;
        _root.关卡结束 = oldStageFinished;
        _root.关卡地图帧值 = oldStageFrame;
    }

    private static function testStageAutoAdvanceOnClear():Void {
        var manager:StageManager = StageManager.getInstance();
        var oldFade:Object = _root.淡出动画;
        var oldTimer:Object = _root.帧计时器;
        var oldRecord:Function = _root.转场景记录数据;
        var oldEntry:Object = _root.场景进入位置名;
        var oldStageFinished:Function = _root.关卡结束;
        var effectClass:Object = EffectSystem;
        var oldEffect:Function = effectClass.Effect;
        var defaultData:Object = minimalManagerStage("");
        var enabledData:Object = minimalManagerStage("");
        var disabledData:Object = minimalManagerStage("");
        enabledData.AutoAdvanceOnClear = true;
        disabledData.AutoAdvanceOnClear = false;
        assertFalse(new StageInfo(defaultData).autoAdvanceOnClear,
            "missing AutoAdvanceOnClear preserves manual door progression");
        assertTrue(new StageInfo(enabledData).autoAdvanceOnClear,
            "XML boolean true enables AutoAdvanceOnClear on its own SubStage");
        assertFalse(new StageInfo(disabledData).autoAdvanceOnClear,
            "explicit AutoAdvanceOnClear false preserves manual door progression");

        effectClass.Effect = function():Void {};
        _root.关卡结束 = function():Void {};
        _root.__autoAdvanceRecordCount = 0;
        _root.转场景记录数据 = function():Void { _root.__autoAdvanceRecordCount++; };
        var fade:Object = {calls:0, accepted:true, frames:[]};
        fade.淡出跳转帧 = function(frame:String):Boolean {
            this.calls++;
            this.frames.push(frame);
            return this.accepted;
        };
        _root.淡出动画 = fade;
        var timer:Object = {tasks:[]};
        timer.添加单次任务 = function(callback:Function, delay:Number):Void {
            this.tasks.push({callback:callback, delay:delay});
        };
        _root.帧计时器 = timer;

        resetWorld(0);
        manager.dispose();
        var defaultWorld:MovieClip = _root.createEmptyMovieClip(
            "__stageDefaultClearWorld", _root.getNextHighestDepth());
        _root.gameworld = defaultWorld;
        installHero("success");
        defaultWorld.dispatcher = {publish:function():Void {}};
        manager.isActive = true;
        manager.isFinished = false;
        manager.isFailed = false;
        manager.currentStage = 0;
        manager.gameworld = defaultWorld;
        manager["stageMode"] = "action";
        manager["stageInfoList"] = [{}, {}];
        manager["currentStageInfo"] = {
            basicInfo:{Animation:{}}, autoAdvanceOnClear:false
        };
        manager.clearStage();
        assertTrue(manager.isCleared && defaultWorld.允许通行 === true
                && fade.calls == 0 && timer.tasks.length == 0,
            "default clear opens the door without scheduling an automatic fade");
        defaultWorld.removeMovieClip();

        resetWorld(0);
        manager.dispose();
        var autoWorld:MovieClip = _root.createEmptyMovieClip(
            "__stageAutoClearWorld", _root.getNextHighestDepth());
        _root.gameworld = autoWorld;
        installHero("success");
        autoWorld.dispatcher = {publish:function():Void {}};
        manager.isActive = true;
        manager.isFinished = false;
        manager.isFailed = false;
        manager.currentStage = 0;
        manager.gameworld = autoWorld;
        manager["stageMode"] = "action";
        manager["stageInfoList"] = [{}, {}];
        manager["currentStageInfo"] = {
            basicInfo:{Animation:{}}, autoAdvanceOnClear:true
        };
        manager.clearStage();
        assertTrue(fade.calls == 0 && timer.tasks.length == 1
                && timer.tasks[0].delay == 30,
            "enabled clear waits 30 game frames before requesting the next-stage fade");
        timer.tasks[0].callback();
        assertTrue(fade.calls == 1 && fade.frames[0] == "wuxianguotu_1"
                && _root.场景进入位置名 == "出生地"
                && _root.__autoAdvanceRecordCount == 1,
            "delayed auto advance uses the standard next-stage transfer and fade exactly once");
        assertTrue(manager.isCleared && autoWorld.允许通行 === false,
            "automatic progression commits the clear while keeping every door disabled");
        manager.clearStage();
        assertTrue(fade.calls == 1 && timer.tasks.length == 1,
            "duplicate clear events cannot schedule a second automatic transition");
        autoWorld.removeMovieClip();

        resetWorld(0);
        manager.dispose();
        var rejectedWorld:MovieClip = _root.createEmptyMovieClip(
            "__stageRejectedAutoClearWorld", _root.getNextHighestDepth());
        _root.gameworld = rejectedWorld;
        installHero("success");
        rejectedWorld.dispatcher = {publish:function():Void {}};
        manager.isActive = true;
        manager.isFinished = false;
        manager.isFailed = false;
        manager.currentStage = 0;
        manager.gameworld = rejectedWorld;
        manager["stageMode"] = "action";
        manager["stageInfoList"] = [{}, {}];
        manager["currentStageInfo"] = {
            basicInfo:{Animation:{}}, autoAdvanceOnClear:true
        };
        fade.accepted = false;
        manager.clearStage();
        timer.tasks[1].callback();
        assertTrue(fade.calls == 2 && rejectedWorld.允许通行 === false
                && timer.tasks.length == 3 && timer.tasks[2].delay == 30,
            "an explicit fade rejection keeps doors disabled and schedules one safe retry");
        manager.clearStage();
        assertTrue(fade.calls == 2 && timer.tasks.length == 3,
            "duplicate clear cannot add another retry alongside the pending automatic retry");
        fade.accepted = true;
        timer.tasks[2].callback();
        assertEquals(3, fade.calls,
            "the delayed retry uses the same automatic path after an explicit rejection");
        rejectedWorld.removeMovieClip();

        resetWorld(0);
        manager.dispose();
        var finalWorld:MovieClip = _root.createEmptyMovieClip(
            "__stageFinalAutoClearWorld", _root.getNextHighestDepth());
        _root.gameworld = finalWorld;
        finalWorld.dispatcher = {publish:function():Void {}};
        manager.isActive = true;
        manager.isFinished = false;
        manager.isFailed = false;
        manager.currentStage = 0;
        manager.gameworld = finalWorld;
        manager["stageMode"] = "action";
        manager["stageInfoList"] = [{}];
        manager["currentStageInfo"] = {
            basicInfo:{Animation:{}}, autoAdvanceOnClear:true
        };
        manager.clearStage();
        assertTrue(manager.isFinished && fade.calls == 3 && timer.tasks.length == 3,
            "AutoAdvanceOnClear on the final SubStage keeps normal stage completion");
        finalWorld.removeMovieClip();

        manager.dispose();
        effectClass.Effect = oldEffect;
        _root.淡出动画 = oldFade;
        _root.帧计时器 = oldTimer;
        _root.转场景记录数据 = oldRecord;
        _root.场景进入位置名 = oldEntry;
        _root.关卡结束 = oldStageFinished;
        delete _root.__autoAdvanceRecordCount;
    }

    private static function testFailedReturnKeepsExactRetry():Void {
        var stageClass:Object = StageRunSession;
        var oldProjectionVersion:Number = stageClass._projectionVersion;
        var oldPersist:Function = stageClass.persistPreparedSettlement;
        _root.__returnRetryPersist = oldPersist;
        stageClass.persistPreparedSettlement = function():Object {
            var persisted:Object = _root.__returnRetryPersist();
            if (_root.__returnRetryFault == "prepare") return {success:false, error:"audit_prepare"};
            return persisted;
        };
        var kinds:Array = ["prepare", "pack", "fade"];
        var reasons:Array = ["settlement_prepare_failed", "save_failed", "transition_failed"];
        try {
            for (var i:Number = 0; i < kinds.length; i++) {
                resetWorld(0);
                StageManager.getInstance().dispose();
                var hero:MovieClip = installHero("success");
                hero.hp = 50;
                _root.返回基地 = _backup.returnBase;
                _root.场景转换中 = false;
                _root.关卡地图帧值 = "基地门口";
                _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
                _root.__returnRetryFault = kinds[i];
                _root.__returnRetryFades = 0;
                _root.淡出动画 = {淡出跳转帧:function(frame):Boolean {
                    _root.__returnRetryFades++;
                    _root.__returnRetryFrame = frame;
                    if (_root.__returnRetryFault == "fade") throw new Error("retry test fade failure");
                    this.__returnFadeActive = true;
                    return true;
                }};
                _root.server = {isSocketConnected:true,
                    sendTaskToNode:function(task:String, payload:Object):Void {
                        if (task == "stage_outcome") _root.__returnRetryProjection = payload;
                    }};
                assertTrue(StageRunSession.begin("返回重试" + kinds[i], "简单"),
                    kinds[i] + " retry fixture starts a real run");
                _root.当前为战斗地图 = true;
                StageRunSession.finish("victory");
                _root.gameCommands.stageOutcomeSync({task:"cmd", action:"stageOutcomeSync", v:1});
                assertTrue(_root.__returnRetryProjection.v === 1
                        && !_root.__returnRetryProjection.hasOwnProperty("returnFailure"),
                    "legacy Host keeps the exact v1 projection shape");
                _root.gameCommands.stageOutcomeSync({task:"cmd", action:"stageOutcomeSync", v:2});
                assertTrue(_root.__returnRetryProjection.v === 2
                        && _root.__returnRetryProjection.returnFailure === "",
                    "v2 Host negotiates explicit return failure projection");
                var before:Object = StageRunSession.testOnlySnapshot();
                var chosenFrame:String = "地图-联合大学";
                // HUD 可重试的是暴露前的确定失败；已暴露的 flush=false 由专用 unknown 用例验证。
                var saveWriter:Object = SaveManager.getInstance();
                var originalPack:Function = saveWriter.packGameState;
                if (kinds[i] == "pack") saveWriter.packGameState = function() {
                    throw new Error("return_retry_pack_failed");
                };
                var failed:Object;
                try { failed = StageRunSession.requestReturnBaseLocal("retry-test", {frame:chosenFrame}); }
                finally { saveWriter.packGameState = originalPack; }
            if (StageRunSession.isReturnSavePending()) {
                ArchiveFixture.complete(_archive, kinds[i] == "pack" ? "not_committed" : "confirmed");
            }
                var prepared:Object = StageRunSession.testOnlySnapshot();
            assertTrue((kinds[i] == "prepare" ? failed.success === false && failed.error === reasons[i] : failed.success === true)
                        && prepared.returnFailure === reasons[i] && prepared.canRetryReturn,
                    kinds[i] + " failure exposes its exact reason and retry capability");
                assertTrue(_root.__returnRetryProjection.returnFailure === reasons[i]
                        && _root.__returnRetryProjection.canReturnBase === true
                        && _root.__returnRetryProjection.reviveAllowed === false
                        && (kinds[i] == "fade" ? prepared.settlement === "stashed"
                            && ownedRewardTotal(REWARD) == 1
                            && RewardStashStore.ownedQuantity(RewardStashService.peek(),REWARD) == 0
                            : prepared.settlement === "prepared" && prepared.inventory.size() == 1),
                    kinds[i] + " nonempty prepared reward keeps a return-only visible projection");
                assertTrue(prepared.returnRequested === (kinds[i] == "fade")
                        && _root.当前为战斗地图 === true,
                    kinds[i] + " failure preserves the durable latch and current world");
                assertTrue(org.flashNight.arki.scene.StageReturnFlow.destination("fallback") == chosenFrame
                        && (kinds[i] != "fade" || _root.__returnRetryFrame == chosenFrame),
                    kinds[i] + " admitted plan survives failure with the chosen destination");
                trace("[CFN555] accepted " + kinds[i] + " settlement=" + prepared.settlement
                    + " returnFailure=" + prepared.returnFailure + " id=" + prepared.settlementId);
                var failedWorld:Object = _root.gameworld;
                _root.gameworld = {};
                assertFalse(StageRunSession.canRetryReturnBase()
                        || StageRunSession.requestReturnBaseLocal("wrong-world").success === true,
                    "a replaced world cannot reuse the previous failure retry");
                _root.gameworld = failedWorld;
                _root.__returnRetryFault = "";
                var fadesBefore:Number = _root.__returnRetryFades;
                _root.gameCommands.stageOutcomeAction({task:"cmd", action:"stageOutcomeAction", v:1,
                    runId:before.runId, expectedRevision:before.revision,
                    intent:"return_base", intentId:"retry.stale"});
                assertTrue(_root.__returnRetryFades == fadesBefore && StageRunSession.canRetryReturnBase(),
                    "old down/revision cannot consume the failed attempt retry");
                var exact:Object = {task:"cmd", action:"stageOutcomeAction", v:1,
                    runId:prepared.runId, expectedRevision:prepared.revision,
                    intent:"return_base", intentId:"retry.exact"};
                _root.gameCommands.stageOutcomeAction(exact);
            confirmPendingReturn();
                var recovered:Object = StageRunSession.testOnlySnapshot();
                assertTrue(recovered.returnRequested && !recovered.canRetryReturn
                        && recovered.returnFailure === "" && _root.当前为战斗地图 === false
                        && recovered.inventory == null && recovered.report === prepared.report
                        && ownedRewardTotal(REWARD) == 1
                        && RewardStashStore.ownedQuantity(RewardStashService.peek(),REWARD) == 0
                        && recovered.settlementId === prepared.settlementId,
                    kinds[i] + " original HUD retries the same frozen settlement without reroll");
                assertTrue(_root.__returnRetryFrame == chosenFrame,
                    kinds[i] + " explicit retry reuses the selected route");
                trace("[CFN555] retried " + kinds[i] + " destination=" + _root.__returnRetryFrame
                    + " id=" + recovered.settlementId + " owned=" + ownedRewardTotal(REWARD));
                var fadesAfter:Number = _root.__returnRetryFades;
                _root.gameCommands.stageOutcomeAction(exact);
                exact.expectedRevision = recovered.revision; exact.intentId = "retry.fresh-duplicate";
                _root.gameCommands.stageOutcomeAction(exact);
                assertTrue(_root.__returnRetryFades == fadesAfter && !StageRunSession.canStartStage(),
                    "repeat intent and fresh duplicate cannot fade twice or reopen stage admission");
                StageRunSession.onSettlementState("CONSUMED", 0);
                _root.淡出动画.__returnFadeActive = false;
                _root.场景转换中 = false;
                assertTrue(_root.返回基地() === true
                        && StageRunSession.testOnlySnapshot().settlement === "stashed"
                        && StageRunSession.testOnlySnapshot().inventory == null,
                    "terminal run preserves ordinary settings return without creating new rewards");
                _root.淡出动画.__returnFadeActive = false;
                _root.场景转换中 = false;
                assertTrue(StageRunSession.begin("下一关", "简单")
                        && StageRunSession.testOnlySnapshot().returnFailure === "",
                    "terminal settlement releases the next stage without a stale retry");
            }
        } finally {
            stageClass.persistPreparedSettlement = oldPersist;
            stageClass._projectionVersion = oldProjectionVersion;
            delete _root.__returnRetryPersist;
            delete _root.__returnRetryFault;
            delete _root.__returnRetryFades;
            delete _root.__returnRetryFrame;
            delete _root.__returnRetryProjection;
            resetWorld(0);
            _root.返回基地 = _backup.returnBase;
        }
    }

    /**
     * TestLoader 直接 include 生产场景转换脚本；这里调用捕获到的真实函数，
     * 防止测试替身把投影异常与权威 clear/FinishStage 顺序测成假绿。
     */
    private static function testProductionSceneTransitionAuthority():Void {
        var productionReturnBase:Function = _backup.returnBase;
        var productionStageFinished:Function = _backup.stageFinished;
        var oldPlayerInfo:Object = _root.玩家信息界面;
        var oldOutcomeUi:Object = _root.关卡结束界面;
        var oldRestrictions:Object = _root.限制系统;
        var oldSound:Object = _root.soundEffectManager;
        var oldFade:Object = _root.淡出动画;
        var oldNewSpawn:Object = _root.新出生;
        var oldEntry:Object = _root.场景进入位置名;
        var oldStageType:Object = _root.关卡类型;
        var oldStageFrame:Object = _root.关卡地图帧值;
        var oldFinishStage:Object = _root.FinishStage;
        var oldStageName:Object = _root.当前关卡名;
        var oldDifficulty:Object = _root.当前关卡难度;
        var oldReturnBase:Object = _root.返回基地;
        var oldStageFinished:Object = _root.关卡结束;
        var effectClass:Object = EffectSystem;
        var oldScreenEffect:Function = effectClass.ScreenEffect;
        var manager:StageManager = StageManager.getInstance();

        assertTrue(typeof productionReturnBase == "function"
                && typeof productionStageFinished == "function",
            "focused runner captures production return-base and stage-finished functions");
        if (typeof productionReturnBase != "function"
                || typeof productionStageFinished != "function") return;

        resetWorld(0);
        manager.dispose();
        var projectionHero:MovieClip = installHero("success");
        projectionHero.hp = 50;
        assertTrue(StageRunSession.begin("生产返回投影异常", "简单"),
            "production return projection coverage creates an active run");
        StageRunSession.finish("failure");
        manager.isActive = true;
        manager.isFailed = true;
        manager.currentStage = 0;
        _root.当前为战斗地图 = true;
        var projectionCounts:Object = {hp:0, restriction:0, bgm:0, fade:0, frame:undefined};
        _root.玩家信息界面 = {
            刷新hp显示:function():Void {
                projectionCounts.hp++;
                throw new Error("synthetic HP projection failure");
            },
            刷新mp显示:function():Void {}
        };
        _root.限制系统 = {clearEntries:function():Void {
            projectionCounts.restriction++;
            throw new Error("synthetic restriction projection failure");
        }};
        _root.soundEffectManager = {stopBGMForTransition:function():Void {
            projectionCounts.bgm++;
            throw new Error("synthetic BGM projection failure");
        }};
        _root.关卡结束界面 = {_visible:true, 关卡是否结束:true};
        _root.关卡地图帧值 = 37;
        _root.淡出动画 = {淡出跳转帧:function(frame):Boolean {
            projectionCounts.fade++;
            projectionCounts.frame = frame;
            return true;
        }};
        _root.返回基地 = productionReturnBase;
        var projectionAccepted:Boolean = _root.返回基地();
        confirmPendingReturn();
        assertTrue(projectionAccepted && projectionCounts.hp == 1
                && projectionCounts.restriction == 1 && projectionCounts.bgm == 1
                && projectionCounts.fade == 1 && projectionCounts.frame === 37
                && !manager.isActive && _root.当前为战斗地图 === false,
            "production return ignores HP/restriction/BGM throws and clears after one fade");

        resetWorld(0);
        manager.dispose();
        var savedBookExt:Object = _root._saveExt, savedBookSlot = _root.savePath, savedBookTimer = _root.帧计时器;
        var bookReturnCases:Array = [
            {book:true, dead:true, foreign:false, frame:""},
            {book:false, dead:true, foreign:false, frame:"医务室"},
            {book:true, dead:true, foreign:true, frame:"医务室"},
            {book:true, dead:false, foreign:false, frame:""}];
        for (var bookCase:Number = 0; bookCase < bookReturnCases.length; bookCase++) {
            resetWorld(0); manager.dispose();
            var bc:Object = bookReturnCases[bookCase];
            var bookHero:MovieClip = installHero("success"); bookHero.hp = bc.dead ? -1 : 50;
            _root.savePath = "book_return_fixture";
            _archive.sm._store.slot = _root.savePath;
            _root._saveExt = {};
            _root.当前关卡名 = bc.book ? org.flashNight.arki.scene.BookDefinition.get().stageName : "普通关卡";
            if (bc.book) _root._saveExt.bookRun = {slot:bc.foreign ? "foreign" : _root.savePath,
                bookId:"repair-campus", outcome:"failure"};
            StageRunSession.begin(_root.当前关卡名, "简单");
            if (bc.book && !bc.foreign) { if (bc.dead) StageRunSession.onHeroDeath(); }
            else StageRunSession.finish("failure");
            _root.当前为战斗地图 = true;
            _root.帧计时器 = {添加单次任务:function(fn:Function, delay:Number):Void { this.returnJob = fn; }};
            _root.关卡地图帧值 = "原返回帧";
            _root.淡出动画 = {lastFrame:"", 淡出跳转帧:function(frame):Boolean { this.lastFrame = frame; return true; }};
            _root.返回基地 = productionReturnBase;
            var acceptedBookReturn:Boolean = _root.返回基地() === true;
            confirmPendingReturn();
            assertTrue(acceptedBookReturn && _root.淡出动画.lastFrame === bc.frame
                    && (!(bc.book && !bc.foreign) || (StageRunSession.canReturnBookContext()
                        && _root.savePath == "book_return_fixture" && _root.当前为战斗地图 === true
                        && typeof _root.帧计时器.returnJob == "function"
                        && StageRunSession.getRunAuthority().outcome == (bc.dead ? "failure" : "retreat"))),
                "production book return queues context restoration without a playable temporary base: case " + bookCase);
        }
        _root._saveExt = savedBookExt; _root.savePath = savedBookSlot; _root.帧计时器 = savedBookTimer;
        resetWorld(0); manager.dispose();
        var retryHero:MovieClip = installHero("success");
        retryHero.hp = 50;
        StageRunSession.begin("生产返回淡出重试", "简单");
        StageRunSession.finish("failure");
        manager.isActive = true;
        manager.isFailed = true;
        manager.currentStage = 0;
        _root.当前为战斗地图 = true;
        _root.玩家信息界面 = undefined;
        _root.soundEffectManager = undefined;
        _root.关卡结束界面 = undefined;
        _root.新出生 = false;
        _root.场景进入位置名 = "原入口";
        _root.关卡类型 = "原类型";
        _root.关卡地图帧值 = "原返回帧";
        var productionFade:Object = {
            calls:0,
            throwNext:true,
            淡出跳转帧:function(frame):Boolean {
                this.calls++;
                if (this.throwNext) throw new Error("synthetic production fade failure");
                return true;
            }
        };
        _root.淡出动画 = productionFade;
        _root.返回基地 = productionReturnBase;
        var firstAccepted:Boolean = _root.返回基地();
        assertTrue(firstAccepted && StageRunSession.isReturnSavePending()
                && _root.返回基地() === false && productionFade.calls == 0
                && manager.isActive && manager.isFailed && _root.当前为战斗地图 === true
                && _archive.count == 1,
            "a repeated click before the receipt cannot fade, clear the manager or resubmit");
        confirmPendingReturn();
        assertTrue(firstAccepted && productionFade.calls == 1 && StageRunSession.canRetryReturnBase()
                && manager.isActive && manager.isFailed
                && _root.当前为战斗地图 === true
                && _root.新出生 === false
                && _root.场景进入位置名 == "原入口"
                && _root.关卡类型 == "原类型",
            "production fade throw preserves manager and rolls back all three transition globals");
        productionFade.throwNext = false;
        var secondAccepted:Boolean = _root.返回基地();
        confirmPendingReturn();
        assertTrue(secondAccepted && productionFade.calls == 2
                && !manager.isActive && _root.当前为战斗地图 === false
                && _root.新出生 === true
                && _root.场景进入位置名 == "出生地"
                && _root.关卡类型 == "",
            "second production return retries the frozen run and clears after one accepted fade");

        resetWorld(0);
        manager.dispose();
        StageRunSession.begin("生产通关提交", "困难");
        _root.当前关卡名 = "生产通关提交";
        _root.当前关卡难度 = "困难";
        var effectCalls:Number = 0;
        var finishStageCalls:Number = 0;
        var finishStageName:String = "";
        var finishStageDifficulty:String = "";
        effectClass.ScreenEffect = function():Void {
            effectCalls++;
            throw new Error("synthetic victory effect failure");
        };
        _root.FinishStage = function(stageName:String, difficulty:String):Void {
            finishStageCalls++;
            finishStageName = stageName;
            finishStageDifficulty = difficulty;
        };
        _root.关卡结束 = productionStageFinished;
        var finishEscaped:Boolean = false;
        try {
            _root.关卡结束();
        } catch (finishError) {
            finishEscaped = true;
        }
        assertTrue(!finishEscaped && effectCalls == 1 && finishStageCalls == 1
                && finishStageName == "生产通关提交"
                && finishStageDifficulty == "困难"
                && StageRunSession.testOnlySnapshot().outcome == "victory",
            "production victory effect throw still commits FinishStage exactly once");

        effectClass.ScreenEffect = oldScreenEffect;
        manager.dispose();
        _root.玩家信息界面 = oldPlayerInfo;
        _root.关卡结束界面 = oldOutcomeUi;
        _root.限制系统 = oldRestrictions;
        _root.soundEffectManager = oldSound;
        _root.淡出动画 = oldFade;
        _root.新出生 = oldNewSpawn;
        _root.场景进入位置名 = oldEntry;
        _root.关卡类型 = oldStageType;
        _root.关卡地图帧值 = oldStageFrame;
        _root.FinishStage = oldFinishStage;
        _root.当前关卡名 = oldStageName;
        _root.当前关卡难度 = oldDifficulty;
        _root.返回基地 = oldReturnBase;
        _root.关卡结束 = oldStageFinished;
    }

    /** 使用生产返回、波次结算及 FinishStage，复现撤退后任务条件被清空。 */
    private static function testRetreatCompletionIsolation():Void {
        var before:Object = {
            finishStage:_root.FinishStage, stageFinished:_root.关卡结束,
            returnBase:_root.返回基地, tasks:_root.tasks_to_do,
            updateProgress:_root.UpdateTaskProgress, checkTasks:_root.是否达成任务检测,
            stageName:_root.当前关卡名, difficulty:_root.当前关卡难度,
            stageFrame:_root.关卡地图帧值, fade:_root.淡出动画,
            newSpawn:_root.新出生, entry:_root.场景进入位置名, stageType:_root.关卡类型
        };
        var effectClass:Object = EffectSystem;
        var oldScreenEffect:Function = effectClass.ScreenEffect;
        assertTrue(typeof _backup.finishStage == "function",
            "retreat regression loads the production task requirement writer");
        _root.FinishStage = _backup.finishStage;
        _root.关卡结束 = _backup.stageFinished;
        _root.UpdateTaskProgress = function():Void {};
        _root.是否达成任务检测 = function():Void {};
        _root.淡出动画 = {淡出跳转帧:function(frame):Boolean { return true; }};
        _root.关卡地图帧值 = "基地门口";

        runRetreatCompletionCase("wave");
        runRetreatCompletionCase("event");
        runRetreatCompletionCase("root");
        testVictoryCompletionOnceAfterRetreat();

        StageManager.getInstance().dispose();
        effectClass.ScreenEffect = oldScreenEffect;
        _root.FinishStage = before.finishStage;
        _root.关卡结束 = before.stageFinished;
        _root.返回基地 = before.returnBase;
        _root.tasks_to_do = before.tasks;
        _root.UpdateTaskProgress = before.updateProgress;
        _root.是否达成任务检测 = before.checkTasks;
        _root.当前关卡名 = before.stageName;
        _root.当前关卡难度 = before.difficulty;
        _root.关卡地图帧值 = before.stageFrame;
        _root.淡出动画 = before.fade;
        _root.新出生 = before.newSpawn;
        _root.场景进入位置名 = before.entry;
        _root.关卡类型 = before.stageType;
    }

    private static function runRetreatCompletionCase(trigger:String):Void {
        var manager:StageManager = StageManager.getInstance();
        manager.dispose();
        resetWorld(0);
        var world:MovieClip = _root.createEmptyMovieClip(
            "__retreatCompletionWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        world.地图 = {僵尸型敌人总个数:5};
        world.dispatcher = {publish:function(name:String):Void {}};
        var hero:MovieClip = installHero("success");
        hero.hp = 50;
        _root.当前关卡名 = "游寇基地";
        _root.当前关卡难度 = "地狱";
        _root.tasks_to_do = [{requirements:{stages:[{name:"游寇基地", difficulty:"简单"}]}}];
        var counts:Object = {effects:0, wheelCleared:false, eventsCleared:false};
        var effectClass:Object = EffectSystem;
        effectClass.ScreenEffect = function():Void { counts.effects++; };
        assertTrue(StageRunSession.begin("游寇基地", "地狱"),
            "retreat " + trigger + " starts an active production run");
        _root.当前为战斗地图 = true;
        manager.isActive = true;
        manager.isFinished = false;
        manager.isFailed = false;
        manager.currentStage = 0;
        manager.gameworld = world;
        manager["stageMode"] = "action";
        manager["stageInfoList"] = [{}, {}];
        manager["currentStageInfo"] = {basicInfo:{Animation:{}, EndFrame:""}};
        manager["stageEventHandler"] = {clear:function():Void { counts.eventsCleared = true; }};
        var spawner:WaveSpawner = WaveSpawner.getInstance();
        manager.spawner = spawner;
        spawner["stageManager"] = manager;
        spawner.gameworld = world;
        spawner["waveInfo"] = [[{MapNoCount:false}]];
        spawner["waveSpawnWheel"] = {clear:function():Void { counts.wheelCleared = true; }};
        spawner.spawnPoints = [];
        spawner.currentWave = 0;
        spawner.totalWave = 1;
        spawner.waveTime = 0;
        spawner.finishRequirement = 0;
        spawner.isActive = true;
        spawner.isFinished = false;
        _root.返回基地 = _backup.returnBase;
        assertTrue(_root.返回基地() === true,
            "retreat " + trigger + " uses the production return entry");
            confirmPendingReturn();
        assertTrue(!spawner.isActive && counts.wheelCleared,
            "retreat " + trigger + " stops spawning before timeline unload");
        assertTrue(counts.eventsCleared,
            "retreat " + trigger + " retires the old stage event handler");

        // 模拟转场移除敌人；不靠旧时间轴 unload 恰好早于全局下一次 tick。
        world.地图.僵尸型敌人总个数 = 0;
        if (trigger == "wave") {
            spawner.clockTick();
            spawner.finishWave();
        } else if (trigger == "event") {
            manager.clearStage();
            manager.finishStage();
        } else {
            _root.关卡结束();
        }
        var state:Object = StageRunSession.testOnlySnapshot();
        assertTrue(state.outcome == "retreat" && state.returnRequested
                && state.remainingRewards == 0,
            "retreat " + trigger + " keeps the frozen retreat and empty rewards");
        assertEquals(1, _root.tasks_to_do[0].requirements.stages.length,
            "retreat " + trigger + " cannot satisfy the real task requirement");
        assertEquals(0, counts.effects,
            "retreat " + trigger + " cannot emit STAGE CLEAR after leaving");
        assertFalse(manager.isFinished,
            "retreat " + trigger + " cannot finish an inactive stage manager");
        manager.dispose();
        world.removeMovieClip();
    }

    private static function testVictoryCompletionOnceAfterRetreat():Void {
        resetWorld(0);
        installHero("success");
        _root.返回基地 = _backup.returnBase;
        _root.当前关卡名 = "正常通关";
        _root.当前关卡难度 = "地狱";
        _root.tasks_to_do = [{requirements:{stages:[{name:"正常通关", difficulty:"简单"}]}}];
        var effects:Number = 0;
        var effectClass:Object = EffectSystem;
        effectClass.ScreenEffect = function():Void { effects++; };
        assertTrue(StageRunSession.begin("正常通关", "地狱"),
            "normal victory can start after retreat cleanup");
        // StageManager 会先提交 victory，再调用生产关卡结束入口。
        StageRunSession.finish("victory");
        _root.关卡结束();
        assertEquals("victory", StageRunSession.testOnlySnapshot().outcome,
            "normal precommitted victory remains accepted");
        assertEquals(0, _root.tasks_to_do[0].requirements.stages.length,
            "normal victory satisfies the real lower-difficulty task requirement");
        assertEquals(1, effects, "normal victory emits one completion effect");
        _root.关卡结束();
        assertEquals(1, effects, "duplicate victory callback cannot repeat completion effects");
        StageRunSession.onHeroDeath();
        assertTrue(_root.返回基地() === true,
            "post-victory death still permits the production return entry");
        confirmPendingReturn();
        _root.关卡结束();
        assertEquals(1, effects, "returned victory cannot replay completion");
        StageRunSession.onSettlementState("CONSUMED", 0);
        assertTrue(StageRunSession.begin("下一轮", "简单"),
            "terminal settlement permits the next run without restarting");
        _root.当前关卡名 = "下一轮";
        _root.当前关卡难度 = "简单";
        _root.tasks_to_do = [{requirements:{stages:[{name:"下一轮", difficulty:"简单"}]}}];
        _root.关卡结束();
        assertTrue(effects == 2 && _root.tasks_to_do[0].requirements.stages.length == 0,
            "next run gets its own single victory completion");
    }

    private static function testMapNavigationAuthority():Void {
        var oldFade:Object = _root.淡出动画;
        _root.淡出动画 = {fadeCount:0, 淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }};
        var result:Object = {};
        var callback:Function = function(ok:Boolean, error:String):Void { result.ok = ok; result.error = error; };
        resetWorld(0);
        assertTrue(StageRunSession.begin("地图门控关卡", "困难"), "map authority creates an active run");
        MapPanelService.navigateToHotspot("forged_target", callback);
        assertFalse(result.ok, "active run denies async navigation before any fresh RPC");
        assertEquals(0, _root.淡出动画.fadeCount, "active rejection has no fade side effect");
        StageRunSession.finish("victory"); result = {};
        MapPanelService.navigateToHotspot("forged_target", callback);
        assertFalse(result.ok, "victory still rejects navigation before canonical return");
        attemptReturn(true); StageRunSession.onSettlementState("ABANDONED", 0);
        _root.当前为战斗地图 = false; result = {};
        assertTrue(StageRunSession.canNavigateAwayFromStage(), "terminal return releases the lifecycle gate");
        // 这里没有 C# 会话，终态放行本身不能伪造地图准入；实际 RPC 新鲜度另由 MapDomainBridgeTest 覆盖。
        MapPanelService.navigateToHotspot("forged_target", callback);
        assertFalse(result.ok, "missing domain admission remains fail closed after lifecycle release");
        assertEquals(0, _root.淡出动画.fadeCount, "no C# admission means no scene execution");
        resetWorld(0); StageRunSession.begin("地图失败关卡", "困难"); StageRunSession.finish("failure"); result = {};
        MapPanelService.navigateToHotspot("forged_target", callback);
        assertFalse(result.ok, "failure rejects map navigation before canonical return");
        _root.淡出动画 = oldFade;
    }

    private static function testRetiredDeliverableNeverStartsNavigation():Void {
        resetWorld(0); installHero("no_effect");
        StageRunSession.begin("旧交付关卡", "困难"); StageRunSession.finish("victory");
        var requested:Object = StageRunSession.requestReturnDeliverableLocal("old_host");
        assertFalse(requested.success, "retired unselected return is rejected");
        assertEquals("explicit_return_selection_required", requested.error, "old Host must explicitly upgrade selection");
        assertFalse(StageRunSession.testOnlySnapshot().returnRequested, "old intent does not begin a return");
        assertFalse(StageRunSession.testOnlySnapshot().deliverAfterSettlement, "old intent does not persist navigation");
        StageRunSession.onWebPanelClosed();
        assertTrue(StageRunSession.canSelectReturn(), "closing an unrelated panel preserves the explicit choice opportunity");
        assertFalse(StageRunSession.testOnlySnapshot().deliverAfterSettlement, "duplicate close cannot install navigation");
    }

    private static function testStageSelectLifecycleAuthority():Void {
        var oldServer:Object = _root.server;
        var oldStageInfo:Object = _root.StageInfoDict;
        var oldConfigure:Function = _root.配置关卡属性;
        var oldDifficulty:Function = _root.计算难度等级;
        var oldChallenge:Function = _root.isChallengeMode;
        var oldLoader:Function = _root.载入关卡数据;
        var oldFade:Object = _root.淡出动画;
        var oldStageName:Object = _root.当前关卡名;
        var oldMapFrame:Object = _root.关卡地图帧值;
        var oldRestriction:Object = _root.限制系统;
        var loadCount:Number = 0;
        var responseSink:Object = {
            isSocketConnected:true,
            messages:[],
            sendSocketMessage:function(message:String):Boolean {
                this.messages.push(message);
                return true;
            }
        };

        StageSelectPanelService.install();
        _root.StageInfoDict = {
            测试难度关:{Name:"测试难度关", Type:"无限过图", UnlockCondition:0,
                url:"data/stages/test.xml", FadeTransitionFrame:"wuxianguotu_1"},
            测试外交图:{Name:"测试外交图", Type:"外交地图", UnlockCondition:0,
                RootFadeTransitionFrame:"测试外交帧", Address:"出生地"}
        };
        _root.isChallengeMode = function():Boolean { return false; };
        _root.计算难度等级 = function(difficulty:String):Number { return 1; };
        _root.配置关卡属性 = function(stageName:String):Void {
            this.关卡路径 = "data/stages/test.xml";
            this.关卡类型 = "无限过图";
            this.当前关卡名 = stageName;
            this.淡出跳转帧 = "wuxianguotu_1";
            this.限制词条 = [];
        };
        _root.载入关卡数据 = function():Void { loadCount++; };
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        _root.当前关卡名 = "原关卡";
        _root.关卡地图帧值 = "原返回帧";

        resetWorld(0);
        _root.server = responseSink;
        assertTrue(StageRunSession.begin("选关活动关", "困难"),
            "stage-select coverage creates an active run");
        StageSelectPanelService.handleReturnFrame({callId:"active-return", returnFrameLabel:"基地门口"});
        assertEquals(0, _root.淡出动画.fadeCount,
            "active run rejects stage-select return before fade");
        StageSelectPanelService.handleEnter({callId:"active-enter", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        assertEquals(0, loadCount, "active run rejects difficulty entry before stage load");
        assertEquals("原关卡", _root.当前关卡名,
            "active difficulty rejection preserves current stage globals");
        StageSelectPanelService.handleEnter({callId:"active-map", stageName:"测试外交图",
            difficulty:"", entryKind:"map"});
        assertEquals(0, _root.淡出动画.fadeCount,
            "active run rejects stage-select map entry before fade");

        StageRunSession.finish("victory");
        StageSelectPanelService.handleReturnFrame({callId:"victory-return", returnFrameLabel:"基地门口"});
        assertEquals(0, _root.淡出动画.fadeCount,
            "victory rejects stage-select return before canonical return");
        StageSelectPanelService.handleEnter({callId:"victory-enter", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        assertEquals(0, loadCount, "victory rejects difficulty entry before stage load");
        StageSelectPanelService.handleEnter({callId:"victory-map", stageName:"测试外交图",
            difficulty:"", entryKind:"map"});
        assertEquals(0, _root.淡出动画.fadeCount,
            "victory rejects stage-select map entry before fade");

        resetWorld(0);
        _root.server = responseSink;
        assertTrue(StageRunSession.begin("选关失败关", "困难"),
            "stage-select coverage creates a failure run");
        StageRunSession.finish("failure");
        StageSelectPanelService.handleReturnFrame({callId:"failure-return", returnFrameLabel:"基地门口"});
        assertEquals(0, _root.淡出动画.fadeCount,
            "failure rejects stage-select return before canonical return");
        StageSelectPanelService.handleEnter({callId:"failure-enter", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        assertEquals(0, loadCount, "failure rejects difficulty entry before stage load");
        StageSelectPanelService.handleEnter({callId:"failure-map", stageName:"测试外交图",
            difficulty:"", entryKind:"map"});
        assertEquals(0, _root.淡出动画.fadeCount,
            "failure rejects stage-select map entry before fade");

        resetWorld(0);
        _root.server = responseSink;
        _root.当前为战斗地图 = false;
        _root.当前关卡名 = "原关卡";
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        loadCount = 0;
        var capturedStartToken:String = "";
        var capturedLoaded:Function;
        var capturedLoadError:Function;
        _root.载入关卡数据 = function(stageType, url, onLoaded, onLoadError,
                stageStartToken):Void {
            loadCount++;
            capturedStartToken = String(stageStartToken || "");
            capturedLoaded = onLoaded;
            capturedLoadError = onLoadError;
        };
        var responseCountBefore:Number = responseSink.messages.length;
        StageSelectPanelService.handleEnter({callId:"vacant-enter", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        assertEquals(1, loadCount,
            "vacant stage-select entry starts exactly one asynchronous load");
        assertEquals(0, _root.淡出动画.fadeCount,
            "deferred stage-select entry performs no fade before XML success");
        assertTrue(capturedStartToken != "",
            "stage-select passes its exact reservation token into the loader");
        assertEquals("原关卡", _root.当前关卡名,
            "deferred stage-select entry preserves globals before XML success");
        assertEquals(responseCountBefore, responseSink.messages.length,
            "deferred stage-select entry sends no premature success response");
        capturedLoaded({});
        assertEquals(1, _root.淡出动画.fadeCount,
            "XML success performs exactly one stage-select fade");
        assertEquals("测试难度关", _root.当前关卡名,
            "XML success commits the selected stage globals");
        assertEquals(responseCountBefore + 1, responseSink.messages.length,
            "XML success sends exactly one stage-select response");
        var stageSelectSuccessWire:String =
            String(responseSink.messages[responseSink.messages.length - 1]);
        assertTrue(stageSelectSuccessWire.indexOf("\"callId\":\"vacant-enter\"") >= 0,
            "deferred stage-select success preserves the exact wire callId");
        assertTrue(stageSelectSuccessWire.indexOf("\"stageName\":\"测试难度关\"") >= 0
                && stageSelectSuccessWire.indexOf("\"difficulty\":\"简单\"") >= 0
                && stageSelectSuccessWire.indexOf("\"entryKind\":\"difficulty\"") >= 0,
            "deferred stage-select success preserves its complete correlation envelope");
        capturedLoaded({});
        capturedLoadError();
        assertEquals(1, _root.淡出动画.fadeCount,
            "duplicate stage loader callbacks cannot repeat the fade");
        assertEquals(responseCountBefore + 1, responseSink.messages.length,
            "duplicate stage loader callbacks cannot repeat the response");
        assertFalse(StageRunSession.canStartStage(),
            "stage-select reservation stays held until first gameplay init");
        assertTrue(StageRunSession.begin("测试难度关", "简单", capturedStartToken),
            "first gameplay init consumes the exact stage-select reservation");

        resetWorld(0);
        _root.当前为战斗地图 = false;
        _root.当前关卡名 = "回包异常前原关卡";
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        var responseThrowCount:Number = 0;
        _root.server = {
            sendSocketMessage:function(message:String):Boolean {
                responseThrowCount++;
                throw new Error("injected stage-select response failure");
                return false;
            }
        };
        capturedStartToken = "";
        capturedLoaded = undefined;
        capturedLoadError = undefined;
        _root.载入关卡数据 = function(stageType, url, onLoaded, onLoadError,
                stageStartToken):Void {
            capturedStartToken = String(stageStartToken || "");
            capturedLoaded = onLoaded;
            capturedLoadError = onLoadError;
        };
        StageSelectPanelService.handleEnter({callId:"response-throw", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        var responseEscaped:Boolean = false;
        try {
            capturedLoaded({});
        } catch (responseFailure) {
            responseEscaped = true;
        }
        assertFalse(responseEscaped,
            "committed stage-select response failure cannot escape the loader callback");
        assertTrue(responseThrowCount == 1 && _root.淡出动画.fadeCount == 1,
            "response failure happens after exactly one committed fade");
        assertTrue(capturedStartToken != ""
                && StageRunSession.isStageStartReservationValid(capturedStartToken),
            "post-commit response failure preserves the exact reservation");
        assertTrue(StageRunSession.begin("测试难度关", "简单", capturedStartToken),
            "gameplay init still consumes the reservation after response transport failure");

        resetWorld(0);
        _root.server = responseSink;
        _root.当前为战斗地图 = false;
        _root.当前关卡名 = "错误前原关卡";
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        capturedLoaded = undefined;
        capturedLoadError = undefined;
        _root.载入关卡数据 = function(stageType, url, onLoaded, onLoadError,
                stageStartToken):Void {
            capturedLoaded = onLoaded;
            capturedLoadError = onLoadError;
        };
        responseCountBefore = responseSink.messages.length;
        StageSelectPanelService.handleEnter({callId:"deferred-error", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        capturedLoadError();
        capturedLoadError();
        capturedLoaded({});
        assertEquals(0, _root.淡出动画.fadeCount,
            "deferred stage-select error and late success perform no fade");
        assertEquals("错误前原关卡", _root.当前关卡名,
            "deferred stage-select error preserves stage globals");
        assertEquals(responseCountBefore + 1, responseSink.messages.length,
            "deferred stage-select error responds exactly once");
        var stageSelectErrorWire:String =
            String(responseSink.messages[responseSink.messages.length - 1]);
        assertTrue(stageSelectErrorWire.indexOf("\"callId\":\"deferred-error\"") >= 0
                && stageSelectErrorWire.indexOf("\"error\":\"stage_load_failed\"") >= 0,
            "deferred stage-select error preserves exact callId and error on the wire");
        assertTrue(StageRunSession.canStartStage(),
            "deferred stage-select error exact-cancels its reservation");

        _root.StageInfoDict.测试难度关.Name = "";
        loadCount = 0;
        _root.载入关卡数据 = function():Void { loadCount++; };
        StageSelectPanelService.handleEnter({callId:"empty-name", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        assertEquals(0, loadCount,
            "empty authoritative StageInfo.Name fails before loader start");
        assertTrue(StageRunSession.canStartStage(),
            "empty authoritative StageInfo.Name creates no reservation leak");
        _root.StageInfoDict.测试难度关.Name = "测试难度关";

        resetWorld(0);
        _root.server = responseSink;
        _root.当前为战斗地图 = false;
        _root.当前关卡名 = "原关卡";
        _root.淡出动画 = {fadeCount:0};
        loadCount = 0;
        assertTrue(StageRunSession.canStartStage(),
            "transition failure coverage begins with vacant admission");
        StageSelectPanelService.handleEnter({callId:"missing-fade", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        assertEquals(0, loadCount,
            "missing fade fails preflight before stage loading");
        assertEquals("原关卡", _root.当前关卡名,
            "missing fade fails before current-stage mutation");
        assertTrue(StageRunSession.canStartStage(),
            "failed stage-select preflight exact-cancels its reservation");

        resetWorld(0);
        _root.server = responseSink;
        _root.当前为战斗地图 = false;
        _root.当前通关的关卡 = "原通关值";
        _root.当前关卡难度 = "原难度";
        _root.难度等级 = 77;
        _root.当前关卡名 = "淡出异常前关卡";
        _root.场景进入位置名 = "原入口";
        _root.关卡类型 = "原类型";
        _root.关卡地图帧值 = "原地图帧";
        var originalRestrictionEntries:Object = {ExistingLimit:true};
        _root.限制系统 = {
            entries:originalRestrictionEntries,
            limitLevel:7,
            openEntries:function(entries:Array):Void {
                for (var entryIndex:Number = 0; entryIndex < entries.length; entryIndex++) {
                    this.entries[entries[entryIndex]] = true;
                }
            },
            addLimitLevel:function(value):Void { this.limitLevel = value; }
        };
        _root.配置关卡属性 = function(stageName:String):Void {
            this.关卡路径 = "data/stages/test.xml";
            this.关卡类型 = "无限过图";
            this.当前关卡名 = stageName;
            this.淡出跳转帧 = "wuxianguotu_1";
            this.起点帧 = "新地图帧";
            this.限制词条 = ["InjectedLimit"];
            this.限制难度等级 = 9;
        };
        _root.淡出动画 = {淡出跳转帧:function(frameName:String):Void {
            throw new Error("synthetic stage-select fade failure");
        }};
        capturedLoaded = undefined;
        _root.载入关卡数据 = function(stageType, url, onLoaded):Void {
            capturedLoaded = onLoaded;
        };
        responseCountBefore = responseSink.messages.length;
        StageSelectPanelService.handleEnter({callId:"fade-throw", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        var stageSelectManagerBefore:Object = StageManager.instance;
        var throwingStageSelectManager:Object = {
            abortCalls:0,
            abortPreparedStage:function(token:String):Boolean {
                this.abortCalls++;
                throw new Error("synthetic stage-select abort failure");
                return false;
            }
        };
        StageManager["instance"] = throwingStageSelectManager;
        capturedLoaded({});
        StageManager["instance"] = stageSelectManagerBefore;
        var fadeFailureWire:String =
            String(responseSink.messages[responseSink.messages.length - 1]);
        assertTrue(responseSink.messages.length == responseCountBefore + 1
                && throwingStageSelectManager.abortCalls == 1
                && fadeFailureWire.indexOf("\"callId\":\"fade-throw\"") >= 0
                && fadeFailureWire.indexOf("\"error\":\"stage_delivery_unknown\"") >= 0,
            "an unconfirmed abort reports unknown delivery with the original call id");
        capturedLoaded = undefined;
        StageSelectPanelService.handleEnter({callId:"retry-after-abort", stageName:"测试难度关",
            difficulty:"简单", entryKind:"difficulty"});
        var retryWire:String = String(responseSink.messages[responseSink.messages.length - 1]);
        assertTrue(capturedLoaded === undefined && retryWire.indexOf("retry-after-abort") >= 0
                && retryWire.indexOf("stage_delivery_unknown") >= 0,
            "a fresh click in the same slot cannot start another load after an unconfirmed abort");
        assertTrue(_root.当前通关的关卡 == "原通关值"
                && _root.当前关卡难度 == "原难度" && _root.难度等级 == 77
                && _root.当前关卡名 == "淡出异常前关卡"
                && _root.场景进入位置名 == "原入口"
                && _root.关卡类型 == "原类型" && _root.关卡地图帧值 == "原地图帧",
            "stage-select fade failure restores every transition global");
        assertTrue(_root.限制系统.entries === originalRestrictionEntries
                && _root.限制系统.entries.ExistingLimit === true
                && _root.限制系统.entries.InjectedLimit !== true
                && _root.限制系统.limitLevel == 7
                && StageRunSession.canStartStage(),
            "stage-select fade failure restores restrictions and exact-cancels admission");

        // 同一车库选关页的大学/车库入口必须保留各自返回身份。
        resetWorld(0);
        _root.server = responseSink;
        var oldWebFrame = _root.Web选关当前帧值;
        var oldWebReturn = _root.Web选关返回帧值;
        var resolver:Object = MapHotspotResolver;
        var oldCurrentFrame:Function = resolver.isCurrentFrameName;
        resolver.isCurrentFrameName = function(frameName:String):Boolean {
            return frameName == "地图-联合大学";
        };
        _root.StageInfoDict = {
            大学:{Type:"外交地图", RootFadeTransitionFrame:"地图-联合大学",
                url:"data/stages/基地车库/外交-联合大学.xml"},
            公园:{Type:"外交地图", RootFadeTransitionFrame:"地图-摇滚公园",
                url:"data/stages/基地车库/外交-摇滚.xml"}
        };
        _root.淡出动画 = {fadeCount:0, target:"",
            淡出跳转帧:function(frameName:String):Void { this.fadeCount++; this.target = frameName; }};
        try {
            assertTrue(StageSelectPanelService.handleOpenWebStageSelect({
                    frameLabel:"地图-联合大学", returnFrameLabel:"地图-联合大学"}),
                "大学入口可打开共享选关页");
            assertTrue(_root.Web选关当前帧值 == "基地车库"
                    && _root.Web选关返回帧值 == "地图-联合大学"
                    && _root.关卡地图帧值 == "地图-联合大学",
                "大学选关页归一为车库而根返回地址保留大学");
            StageSelectPanelService.handleSnapshot({callId:9001, stageNames:[],
                frameLabel:"基地车库", returnFrameLabel:"地图-联合大学"});
            assertTrue(String(responseSink.messages[responseSink.messages.length - 1])
                    .indexOf('"returnFrameLabel":"地图-联合大学"') >= 0,
                "大学返回身份经真实 snapshot wire 保留");
            StageSelectPanelService.handleJumpFrame({callId:9002, frameLabel:"黑铁会总部"});
            assertEquals("地图-联合大学", _root.Web选关返回帧值,
                "切换选关子页不改大学返回身份");
            StageSelectPanelService.handleReturnFrame({callId:9003});
            assertTrue(_root.淡出动画.fadeCount == 0 && _root.关卡地图帧值 == "地图-联合大学"
                    && String(responseSink.messages[responseSink.messages.length - 1])
                        .indexOf('"skippedTransition":true') >= 0,
                "大学普通返回只关闭面板不跳车库或重复淡出");
            StageSelectPanelService.handleReturnFrame({callId:9004, returnFrameLabel:"基地车库"});
            assertTrue(_root.淡出动画.fadeCount == 1 && _root.淡出动画.target == "基地车库",
                "大学额外回车库按钮仍执行显式车库跳转");
            StageSelectPanelService.handleOpenWebStageSelect({
                frameLabel:"地图-摇滚公园", returnFrameLabel:"地图-摇滚公园"});
            StageSelectPanelService.handleReturnFrame({callId:9005});
            assertEquals("地图-摇滚公园", _root.淡出动画.target,
                "其他外交地图返回也保留真实场景而非关卡目录");
            StageSelectPanelService.handleOpenWebStageSelect({frameLabel:"基地车库", returnFrameLabel:"基地车库"});
            assertEquals("基地车库", _root.Web选关返回帧值,
                "随后车库入口重新绑定返回身份不沿用大学");
        } finally {
            resolver.isCurrentFrameName = oldCurrentFrame;
            _root.Web选关当前帧值 = oldWebFrame;
            _root.Web选关返回帧值 = oldWebReturn;
        }

        _root.server = oldServer;
        _root.StageInfoDict = oldStageInfo;
        _root.配置关卡属性 = oldConfigure;
        _root.计算难度等级 = oldDifficulty;
        _root.isChallengeMode = oldChallenge;
        _root.载入关卡数据 = oldLoader;
        _root.淡出动画 = oldFade;
        _root.当前关卡名 = oldStageName;
        _root.关卡地图帧值 = oldMapFrame;
        _root.限制系统 = oldRestriction;
    }

    private static function testTaskDeferredEntryAuthority():Void {
        // 真实入口由 install 初始化 LiteJSON。旧测试未安装服务，sendResponse(undefined)
        // 仍会让 message count 增长，因而掩盖了整条 wire 实际为 undefined 的问题。
        TaskPanelService.install();
        var oldTasks:Object = TaskUtil.tasks;
        var oldStageInfo:Object = _root.StageInfoDict;
        var oldTodo:Object = _root.tasks_to_do;
        var oldFinished:Object = _root.tasks_finished;
        var oldLoader:Object = _root.载入关卡数据;
        var oldDifficulty:Object = _root.计算难度等级;
        var oldArrayConfig:Object = _root.配置数据为数组;
        var oldFade:Object = _root.淡出动画;
        var oldSound:Object = _root.soundEffectManager;
        var oldAddTask:Object = _root.AddTask;
        var oldCurrencyUi:Object = _root.获取虚拟币值;
        var oldDialogue:Object = _root.对话框界面;
        var oldServer:Object = _root.server;
        var oldRestriction:Object = _root.限制系统;
        var responseSink:Object = {
            isSocketConnected:true,
            messages:[],
            sendSocketMessage:function(message:String):Boolean {
                this.messages.push(message);
                return true;
            }
        };
        var dispatchTask:Object = {
            id:8101,
            dispatch_board:"focused_board",
            finish_requirements:["延迟任务关#简单"]
        };
        var dungeonTask:Object = {
            id:8102,
            chain:"委托",
            finish_requirements:["延迟任务关#简单"],
            deposit:25,
            Kdeposit:5,
            restricted_level:1
        };
        TaskUtil.tasks = {};
        TaskUtil.tasks[8101] = dispatchTask;
        TaskUtil.tasks[8102] = dungeonTask;
        _root.StageInfoDict = {
            延迟任务关:{
                Name:"延迟任务关", Type:"无限过图",
                url:"data/stages/task-deferred.xml",
                FadeTransitionFrame:"wuxianguotu_1"
            }
        };
        _root.计算难度等级 = function(value:String):Number { return 1; };
        _root.配置数据为数组 = function(value):Array {
            if (value instanceof Array) return value;
            return value == undefined || value == null ? [] : [value];
        };
        _root.soundEffectManager = {stopBGMForTransition:function():Void {}};
        _root.对话框界面 = {_visible:true};
        _root.获取虚拟币值 = function():Void {};

        resetWorld(0);
        _root.当前为战斗地图 = false;
        _root.server = responseSink;
        _root.tasks_to_do = [{id:8101}];
        _root.tasks_finished = {};
        _root.计算难度等级 = function(value:String):Number { return 1; };
        _root.配置数据为数组 = function(value):Array {
            if (value instanceof Array) return value;
            return value == undefined || value == null ? [] : [value];
        };
        _root.soundEffectManager = {stopBGMForTransition:function():Void {}};
        _root.对话框界面 = {_visible:true};
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        var capturedLoaded:Function;
        var capturedError:Function;
        var capturedToken:String = "";
        _root.载入关卡数据 = function(stageType, url, onLoaded, onLoadError,
                stageStartToken):Void {
            capturedLoaded = onLoaded;
            capturedError = onLoadError;
            capturedToken = String(stageStartToken || "");
        };
        var responseBefore:Number = responseSink.messages.length;
        TaskPanelService.handleDispatchBoardEnter({
            callId:"dispatch-success", boardId:"focused_board", taskId:8101
        });
        assertEquals(0, _root.淡出动画.fadeCount,
            "dispatch load performs no fade before deferred XML success");
        assertEquals(responseBefore, responseSink.messages.length,
            "dispatch load sends no premature success response");
        capturedLoaded({});
        assertEquals(1, _root.淡出动画.fadeCount,
            "dispatch XML success performs exactly one fade");
        var dispatchSuccessWire:String =
            String(responseSink.messages[responseSink.messages.length - 1]);
        assertTrue(responseSink.messages.length == responseBefore + 1
                && dispatchSuccessWire.indexOf('"callId":"dispatch-success"') >= 0
                && dispatchSuccessWire.indexOf('"taskId":8101') >= 0
                && dispatchSuccessWire.indexOf('"stageName":"延迟任务关"') >= 0
                && dispatchSuccessWire.indexOf('"difficulty":"简单"') >= 0,
            "dispatch XML success preserves exact callId and authoritative fields in its raw response");
        capturedLoaded({});
        capturedError();
        assertEquals(1, _root.淡出动画.fadeCount,
            "dispatch duplicate callbacks cannot repeat transition");
        assertEquals(responseBefore + 1, responseSink.messages.length,
            "dispatch duplicate callbacks cannot repeat response");
        assertTrue(StageRunSession.cancelStageStart(capturedToken),
            "dispatch success preserves token until gameplay init");

        StageRunSession.testOnlyReset();
        _root.当前为战斗地图 = false;
        _root.当前关卡名 = "响应异常前";
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        var throwingServer:Object = {
            isSocketConnected:true,
            sendSocketMessage:function(message:String):Boolean {
                throw new Error("response transport failure");
                return false;
            }
        };
        _root.server = throwingServer;
        capturedLoaded = undefined;
        capturedToken = "";
        TaskPanelService.handleDispatchBoardEnter({
            callId:"dispatch-response-throw", boardId:"focused_board", taskId:8101
        });
        var responseEscaped:Boolean = false;
        try { capturedLoaded({}); }
        catch (responseThrow) { responseEscaped = true; }
        assertFalse(responseEscaped,
            "post-fade dispatch response exception does not escape or cancel commit");
        assertEquals(1, _root.淡出动画.fadeCount,
            "dispatch response exception happens after the successful fade");
        assertTrue(StageRunSession.isStageStartReservationValid(capturedToken),
            "dispatch response exception preserves gameplay reservation");
        StageRunSession.cancelStageStart(capturedToken);

        StageRunSession.testOnlyReset();
        _root.当前为战斗地图 = false;
        _root.server = responseSink;
        _root.tasks_to_do = [];
        _root.金钱 = 100;
        _root.虚拟币 = 50;
        _root.等级 = 10;
        _root.存档系统.dirtyMark = false;
        _root.AddTask = function(taskId):Void {
            _root.tasks_to_do.push({id:taskId});
        };
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        capturedLoaded = undefined;
        capturedError = undefined;
        responseBefore = responseSink.messages.length;
        TaskPanelService.handleDungeonEnter({
            callId:"dungeon-error", taskId:8102, mode:"normal"
        });
        assertTrue(_root.金钱 == 100 && _root.虚拟币 == 50
                && _root.tasks_to_do.length == 0
                && _root.淡出动画.fadeCount == 0,
            "dungeon deferred load has zero asset/task/transition writes before callback");
        capturedError();
        capturedError();
        capturedLoaded({});
        assertTrue(_root.金钱 == 100 && _root.虚拟币 == 50
                && _root.tasks_to_do.length == 0
                && _root.淡出动画.fadeCount == 0,
            "dungeon load error and late success keep zero asset/task/transition writes");
        var dungeonFailureWire:String =
            String(responseSink.messages[responseSink.messages.length - 1]);
        assertTrue(responseSink.messages.length == responseBefore + 1
                && dungeonFailureWire.indexOf('"callId":"dungeon-error"') >= 0
                && dungeonFailureWire.indexOf('"success":false') >= 0
                && dungeonFailureWire.indexOf('"error":"stage_load_failed"') >= 0,
            "dungeon load error preserves exact callId and error in its raw response");
        assertTrue(StageRunSession.canStartStage(),
            "dungeon load error exact-cancels reservation");

        StageRunSession.testOnlyReset();
        _root.当前为战斗地图 = false;
        responseBefore = responseSink.messages.length;
        capturedLoaded = undefined;
        TaskPanelService.handleDungeonEnter({
            callId:"dungeon-success", taskId:8102, mode:"normal"
        });
        capturedLoaded({});
        assertTrue(_root.金钱 == 75 && _root.虚拟币 == 45
                && _root.tasks_to_do.length == 1
                && _root.tasks_to_do[0].id == 8102,
            "dungeon success commits task and both currencies before completing transition");
        assertEquals(1, _root.淡出动画.fadeCount,
            "dungeon success performs one fade after commit");
        var dungeonSuccessWire:String =
            String(responseSink.messages[responseSink.messages.length - 1]);
        assertTrue(responseSink.messages.length == responseBefore + 1
                && dungeonSuccessWire.indexOf('"callId":"dungeon-success"') >= 0
                && dungeonSuccessWire.indexOf('"entered":true') >= 0
                && dungeonSuccessWire.indexOf('"mode":"normal"') >= 0,
            "dungeon success preserves exact callId and mode in its raw post-fade response");
        capturedLoaded({});
        assertTrue(_root.金钱 == 75 && _root.虚拟币 == 45
                && _root.tasks_to_do.length == 1,
            "dungeon duplicate success cannot double-charge or duplicate AddTask");
        StageRunSession.testOnlyReset();

        _root.当前为战斗地图 = false;
        _root.tasks_to_do = [];
        _root.金钱 = 100;
        _root.虚拟币 = 50;
        _root.存档系统.dirtyMark = false;
        _root.淡出动画.fadeCount = 0;
        _root.AddTask = function(taskId):Void {
            throw new Error("AddTask commit failure");
        };
        responseBefore = responseSink.messages.length;
        TaskPanelService.handleDungeonEnter({
            callId:"dungeon-commit-throw", taskId:8102, mode:"normal"
        });
        capturedLoaded({});
        assertTrue(_root.金钱 == 100 && _root.虚拟币 == 50
                && _root.tasks_to_do.length == 0
                && _root.淡出动画.fadeCount == 0,
            "dungeon commit exception rolls back before fade and charges nothing");
        assertEquals(responseBefore + 1, responseSink.messages.length,
            "dungeon commit exception emits one failure response");
        assertTrue(StageRunSession.canStartStage(),
            "dungeon commit exception exact-cancels its reservation");

        StageRunSession.testOnlyReset();
        _root.当前为战斗地图 = false;
        _root.AddTask = function(taskId):Void {
            _root.tasks_to_do.push({id:taskId});
        };
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Void {
                throw new Error("fade failure");
            }
        };
        _root.当前通关的关卡 = "任务前通关";
        _root.当前关卡难度 = "任务前难度";
        _root.难度等级 = 42;
        _root.当前关卡名 = "任务前关卡";
        _root.场景进入位置名 = "任务前入口";
        _root.关卡类型 = "任务前类型";
        _root.关卡地图帧值 = "任务前地图帧";
        var taskRestrictionEntries:Object = {ExistingTaskLimit:true};
        _root.限制系统 = {
            entries:taskRestrictionEntries,
            limitLevel:6,
            openEntries:function(entries:Array):Void {
                for (var entryIndex:Number = 0; entryIndex < entries.length; entryIndex++) {
                    this.entries[entries[entryIndex]] = true;
                }
            },
            addLimitLevel:function(value):Void { this.limitLevel = value; }
        };
        _root.StageInfoDict.延迟任务关.Limitation = ["InjectedTaskLimit"];
        _root.StageInfoDict.延迟任务关.LimitLevel = 8;
        _root.StageInfoDict.延迟任务关.StartFrame = "任务新地图帧";
        _root.对话框界面._visible = true;
        responseBefore = responseSink.messages.length;
        TaskPanelService.handleDungeonEnter({
            callId:"dungeon-fade-throw", taskId:8102, mode:"normal"
        });
        var taskManagerBefore:Object = StageManager.instance;
        var throwingTaskManager:Object = {
            abortCalls:0,
            abortPreparedStage:function(token:String):Boolean {
                this.abortCalls++;
                throw new Error("synthetic task abort failure");
                return false;
            }
        };
        StageManager["instance"] = throwingTaskManager;
        capturedLoaded({});
        StageManager["instance"] = taskManagerBefore;
        assertTrue(_root.金钱 == 100 && _root.虚拟币 == 50
                && _root.tasks_to_do.length == 0,
            "dungeon transition exception rolls back committed task and currencies");
        assertTrue(_root.当前通关的关卡 == "任务前通关"
                && _root.当前关卡难度 == "任务前难度" && _root.难度等级 == 42
                && _root.当前关卡名 == "任务前关卡"
                && _root.场景进入位置名 == "任务前入口"
                && _root.关卡类型 == "任务前类型"
                && _root.关卡地图帧值 == "任务前地图帧"
                && _root.限制系统.entries === taskRestrictionEntries
                && _root.限制系统.entries.ExistingTaskLimit === true
                && _root.限制系统.entries.InjectedTaskLimit !== true
                && _root.限制系统.limitLevel == 6
                && _root.对话框界面._visible === true,
            "dungeon fade failure restores transition globals, restrictions, and dialogue");
        assertTrue(responseSink.messages.length == responseBefore + 1
                && throwingTaskManager.abortCalls == 1,
            "dungeon transition exception emits one failure response");
        assertTrue(StageRunSession.canStartStage(),
            "dungeon transition exception aborts prepared preload and reservation");

        TaskUtil.tasks = oldTasks;
        _root.StageInfoDict = oldStageInfo;
        _root.tasks_to_do = oldTodo;
        _root.tasks_finished = oldFinished;
        _root.载入关卡数据 = oldLoader;
        _root.计算难度等级 = oldDifficulty;
        _root.配置数据为数组 = oldArrayConfig;
        _root.淡出动画 = oldFade;
        _root.soundEffectManager = oldSound;
        _root.AddTask = oldAddTask;
        _root.获取虚拟币值 = oldCurrencyUi;
        _root.对话框界面 = oldDialogue;
        _root.server = oldServer;
        _root.限制系统 = oldRestriction;
    }

    private static function testArenaDeferredLoadAuthority():Void {
        var oldStageInfo:Object = _root.StageInfoDict;
        var oldLoader:Object = _root.载入关卡数据;
        var oldDifficulty:Object = _root.计算难度等级;
        var oldType:Object = _root.关卡类型;
        var oldPath:Object = _root.关卡路径;
        var oldDeposit:Object = _root.押金;
        var oldReward:Object = _root.角斗场奖金;
        var oldFade:Object = _root.淡出动画;
        var oldUnitLoader:Object = _root.加载游戏世界人物;
        var oldSharedLoader:Object = _root.加载共享场景;
        var oldTroops:Object = _root.兵种库;
        var oldServer:Object = _root.server;
        var oldCalibrationMode:Object = _root.斗兽标定模式;
        var oldCalibrationNoSave:Object = _root.斗兽标定禁存档;
        var oldAgentCalibrationNoSave:Object = _root._agentCalibrationNoSave;
        var oldClearedStage:Object = _root.当前通关的关卡;
        var oldCurrentStageName:Object = _root.当前关卡名;
        var oldInfiniteMode:Object = _root.无限过图模式;
        var oldSceneEntry:Object = _root.场景进入位置名;
        var oldOpponentType:Object = _root.角斗场对手类型;
        var oldRoster:Object = _root.角斗场roster阵容;
        var oldEnemyCompanions:Object = _root.敌人同伴数;
        var oldEnemyTotal:Object = _root.敌人总数;
        var oldSceneTransition:Object = _root.场景转换函数;
        var oldFrameTimer:Object = _root.帧计时器;
        var oldLineup:Object = _root.出阵人员;
        var oldLineupCache:Object = _root._arenaLineupCache;
        var oldMercPool:Object = _root.可雇佣兵;
        var oldReuseCount:Object = _root.当前佣兵重用数;
        var oldReuseLimit:Object = _root.竞技场佣兵重用基数;
        var oldArenaEntering:Object = _root.角斗场入场中;
        var oldPublishing:Object = _root.发布请求;
        var oldSound:Object = _root.soundEffectManager;

        resetWorld(0);
        _root.当前为战斗地图 = false;
        _root.StageInfoDict = {};
        _root.StageInfoDict["DEATH MATCH角斗场"] = {
            Name:"DEATH MATCH角斗场", Type:"无限过图",
            url:"data/stages/arena-deferred.xml"
        };
        _root.计算难度等级 = function(value:String):Number { return 2; };
        _root.关卡类型 = "旧类型";
        _root.关卡路径 = "旧路径";
        _root.押金 = 7;
        _root.角斗场奖金 = 9;
        var capturedLoaded:Function;
        var capturedError:Function;
        var capturedToken:String = "";
        _root.载入关卡数据 = function(stageType, url, onLoaded, onLoadError,
                stageStartToken):Void {
            capturedLoaded = onLoaded;
            capturedError = onLoadError;
            capturedToken = String(stageStartToken || "");
        };
        var readyCount:Number = 0;
        var errorCount:Number = 0;
        assertTrue(ArenaController.prepareArenaStage(100, 200, "困难",
            function():Void { readyCount++; },
            function():Void { errorCount++; }),
            "arena starts one deferred stage load with an exact reservation");
        assertTrue(capturedToken != ""
                && _root.关卡类型 == "旧类型" && _root.押金 == 7,
            "arena deferred load writes no context before XML success");
        capturedError();
        capturedError();
        capturedLoaded({});
        assertTrue(errorCount == 1 && readyCount == 0,
            "arena error and late success terminate exactly once");
        assertTrue(_root.关卡类型 == "旧类型" && _root.关卡路径 == "旧路径"
                && _root.押金 == 7 && _root.角斗场奖金 == 9,
            "arena late load error preserves all arena transition context");
        assertTrue(StageRunSession.canStartStage(),
            "arena late error exact-cancels its reservation");

        capturedLoaded = undefined;
        capturedError = undefined;
        readyCount = 0;
        errorCount = 0;
        assertTrue(ArenaController.prepareArenaStage(100, 200, "困难",
            function():Void { readyCount++; },
            function():Void { errorCount++; }),
            "arena can reserve again after a failed deferred load");
        capturedLoaded({});
        capturedLoaded({});
        capturedError();
        assertTrue(readyCount == 1 && errorCount == 0,
            "arena deferred success ignores duplicate and late error callbacks");
        assertTrue(_root.关卡类型 == "旧类型" && _root.押金 == 7,
            "arena loader success alone still does not commit context");
        assertTrue(ArenaController.applyPreparedArenaContext(100, 200, "困难"),
            "arena final commit explicitly applies prepared context");
        assertTrue(_root.关卡类型 == "无限过图"
                && _root.关卡路径 == "data/stages/arena-deferred.xml"
                && _root.押金 == 100 && _root.角斗场奖金 == 200,
            "arena prepared context uses frozen authoritative values");
        assertTrue(ArenaController.cancelPendingStageStart(),
            "arena prepared success remains exact-cancellable before gameplay init");

        var lateErrorCount:Number = 0;
        assertTrue(ArenaController.prepareArenaStage(10, 20, "简单",
            function():Void {},
            function(expectedToken:String):Void {
                lateErrorCount++;
                ArenaController.cancelPendingStageStart(expectedToken);
            }),
            "arena race coverage reserves request A");
        var lateErrorA:Function = capturedError;
        var tokenA:String = capturedToken;
        assertTrue(ArenaController.cancelPendingStageStart(tokenA),
            "external close exact-cancels arena request A");
        assertTrue(ArenaController.prepareArenaStage(30, 40, "困难",
            function():Void {}, function():Void {}),
            "arena race coverage reserves request B after A closes");
        var tokenB:String = capturedToken;
        lateErrorA();
        assertTrue(lateErrorCount == 1
                && StageRunSession.isStageStartReservationValid(tokenB),
            "late A loader error and service cleanup cannot cancel request B");
        assertTrue(ArenaController.cancelPendingStageStart(tokenB),
            "request B remains exactly cancellable by its own token");

        StageRunSession.testOnlyReset();
        _root.当前为战斗地图 = false;
        _root.斗兽标定模式 = false;
        _root.金钱 = 1000;
        _root.当前佣兵重用数 = 0;
        _root.竞技场佣兵重用基数 = 10;
        _root.角斗场入场中 = false;
        _root.发布请求 = false;
        _root._arenaLineupCache = [];
        _root.soundEffectManager = undefined;
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        var arenaResponses:Object = {
            messages:[],
            sendSocketMessage:function(message:String):Boolean {
                this.messages.push(message);
                return true;
            }
        };
        _root.server = arenaResponses;
        ArenaPanelService.install();
        ArenaPanelService.handleSnapshot({callId:"arena-snapshot"});
        var arenaSnapshot:Object = new LiteJSON().parse(String(arenaResponses.messages[arenaResponses.messages.length - 1]));
        var arenaNativeSession:String = String(arenaSnapshot.snapshot.arenaSessionId);
        var arenaEnterParams:Function = function(callId:String):Object {
            return {
                callId:callId,
                cardIndex:0,
                calibratedRosterId:"focused-native-plan",
                generation:0,
                arenaSessionId:arenaNativeSession,
                authorityId:"focused-standard",
                authorityMode:"standard",
                authoritySourceDigest:"0123456789ABCDEF",
                levelMin:1,
                levelMax:1,
                opponentCount:1,
                economyMultiplier:1,
                benchLevel:1,
                expr:"#0@1-1%1",
                reward:1000,
                deposit:500,
                difficulty:"简单"
            };
        };
        _root.可雇佣兵 = [[1, "frozen-lineup", "focused-merc", 175,
            "", "", "", "", "", "", "", "", "", "", "", "", "", "男"]];
        ArenaPanelService.handleRollPreview(arenaEnterParams("arena-preview"));
        capturedLoaded = undefined;
        capturedError = undefined;
        capturedToken = "";
        _root.载入关卡数据 = function(stageType, url, onLoaded, onLoadError,
                stageStartToken):Void {
            capturedLoaded = onLoaded;
            capturedError = onLoadError;
            capturedToken = String(stageStartToken || "");
        };
        var responseBefore:Number = arenaResponses.messages.length;
        ArenaPanelService.handleEnter(arenaEnterParams("arena-success-wire"));
        capturedLoaded({});
        var arenaSuccessWire:String = String(arenaResponses.messages[responseBefore]);
        assertTrue(arenaResponses.messages.length == responseBefore + 1
                && arenaSuccessWire.indexOf("\"callId\":\"arena-success-wire\"") >= 0
                && arenaSuccessWire.indexOf("\"success\":true") >= 0
                && arenaSuccessWire.indexOf("\"closePanel\":true") >= 0
                && arenaSuccessWire.indexOf("\"deposit\":500") >= 0
                && arenaSuccessWire.indexOf("\"reward\":1000") >= 0
                && arenaSuccessWire.indexOf("\"expr\":\"#0@1-1%1\"") >= 0,
            "arena deferred success preserves exact callId and authority in its raw post-fade response");
        ArenaController.cancelPendingStageStart(capturedToken);
        _root.角斗场入场中 = false;
        _root.金钱 = 1000;
        _root.当前佣兵重用数 = 0;
        if (_root.存档系统 != undefined) _root.存档系统.dirtyMark = false;
        _root.淡出动画.fadeCount = 0;

        responseBefore = arenaResponses.messages.length;
        ArenaPanelService.handleEnter(arenaEnterParams("arena-lineup-cleared"));
        _root.出阵人员 = [];
        capturedLoaded({});
        assertTrue(_root.金钱 == 1000 && _root.淡出动画.fadeCount == 0
                && _root.当前佣兵重用数 == 0 && _root.角斗场入场中 == false,
            "arena pending lineup clear fails before charge, reuse mutation, or fade");
        assertTrue(StageRunSession.canStartStage()
                && arenaResponses.messages.length == responseBefore + 1
                && String(arenaResponses.messages[responseBefore]).indexOf("\"success\":false") >= 0,
            "arena lineup-clear failure exact-cancels and never reports success");
        var arenaFailureWire:String = String(arenaResponses.messages[responseBefore]);
        assertTrue(arenaFailureWire.indexOf("\"callId\":\"arena-lineup-cleared\"") >= 0
                && arenaFailureWire.indexOf("\"success\":false") >= 0
                && arenaFailureWire.indexOf("\"error\":\"stage_state_changed\"") >= 0,
            "arena deferred failure preserves exact callId and error in its raw response");

        _root.出阵人员 = [["frozen-lineup", 2]];
        responseBefore = arenaResponses.messages.length;
        ArenaPanelService.handleEnter(arenaEnterParams("arena-lineup-replaced"));
        _root.出阵人员 = [["replacement-lineup", 2]];
        capturedLoaded({});
        assertTrue(_root.金钱 == 1000 && _root.淡出动画.fadeCount == 0
                && _root.当前佣兵重用数 == 0 && _root.角斗场入场中 == false,
            "arena pending lineup replacement fails before authoritative writes");
        assertTrue(StageRunSession.canStartStage()
                && arenaResponses.messages.length == responseBefore + 1
                && String(arenaResponses.messages[responseBefore]).indexOf("\"success\":false") >= 0,
            "arena lineup-replacement failure releases reservation without false success");
        _root.出阵人员 = [];
        assertFalse(ArenaController.commitArena(),
            "empty merc commit returns false instead of a silent no-op");
        assertFalse(ArenaController.commitRoster([]),
            "empty roster commit returns false instead of a silent no-op");
        assertFalse(ArenaController.commitEscalation("", [], 1, 1, 1, 0, 0, 1),
            "empty escalation commit returns false instead of a silent no-op");

        _root.server = {
            isSocketConnected:true,
            sendSocketMessage:function(message:String):Boolean { return true; }
        };
        ArenaCalibrationService.install();
        assertTrue(ArenaController.prepareArenaStage(0, 0, "",
            function():Void {}, function():Void {}, true),
            "calibration abort coverage owns a pending reservation");
        ArenaCalibrationService.testOnlySetPendingRun(calibrationContext({
            callId:"calibration-abort-old", batchId:"batch-abort"
        }));
        ArenaCalibrationService.handleAbort(calibrationContext({
            callId:"calibration-abort", batchId:"batch-abort"
        }));
        var afterAbortToken:String = StageRunSession.reserveStageStart(
            "after_calibration_abort", "abort 后关卡", "简单");
        assertTrue(afterAbortToken != "",
            "calibration pending abort releases admission for a new reservation");
        StageRunSession.cancelStageStart(afterAbortToken);

        assertTrue(ArenaController.prepareArenaStage(0, 0, "",
            function():Void {}, function():Void {}, true),
            "calibration supersede coverage owns the old pending reservation");
        ArenaCalibrationService.testOnlySetPendingRun(calibrationContext({
            callId:"calibration-superseded", batchId:"batch-old"
        }));
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-new", batchId:"batch-new",
            blueRoster:[], redRoster:[]
        }));
        var afterSupersedeToken:String = StageRunSession.reserveStageStart(
            "after_calibration_supersede", "supersede 后关卡", "简单");
        assertTrue(afterSupersedeToken != "",
            "calibration pending supersede releases admission for the replacement run");
        StageRunSession.cancelStageStart(afterSupersedeToken);

        ArenaCalibrationService.testOnlySetPendingRun(undefined);
        _root.当前为战斗地图 = false;
        _root.斗兽标定模式 = false;
        _root.加载游戏世界人物 = function():Void {};
        _root.加载共享场景 = function():Void {};
        _root.兵种库 = {标定测试兵:{兵种名:"标定测试兵"}};
        var calibrationRoster:Array = [{兵种:"标定测试兵", 等级:1}];
        _root.淡出动画 = {
            fadeCount:0,
            淡出跳转帧:function(frameName:String):Boolean { this.fadeCount++; return true; }
        };
        var calibrationLoads:Array = [];
        _root.载入关卡数据 = function(stageType, url, onLoaded, onLoadError,
                stageStartToken):Void {
            calibrationLoads.push({
                loaded:onLoaded,
                error:onLoadError,
                token:String(stageStartToken || "")
            });
        };
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-race-error-a", batchId:"race-error-a",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        var calibrationTokenA:String = String(calibrationLoads[0].token || "");
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-race-error-b", batchId:"race-error-b",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        assertEquals(2, calibrationLoads.length,
            "calibration supersede starts one exact replacement load");
        var calibrationTokenB:String = String(calibrationLoads[1].token || "");
        ArenaCalibrationService.onCalibrationStageInitializationFailed(
            calibrationTokenA);
        assertTrue(calibrationTokenA != "" && calibrationTokenB != ""
                && StageRunSession.isStageStartReservationValid(calibrationTokenB)
                && _root.淡出动画.fadeCount == 0,
            "late calibration A initialization failure preserves pending owner B");
        calibrationLoads[0].error();
        assertTrue(calibrationTokenB != ""
                && StageRunSession.isStageStartReservationValid(calibrationTokenB)
                && _root.淡出动画.fadeCount == 0,
            "late calibration A error preserves pending B and performs no stale fade");
        calibrationLoads[1].loaded({});
        assertTrue(_root.淡出动画.fadeCount == 1
                && StageRunSession.isStageStartReservationValid(calibrationTokenB),
            "calibration B success alone commits exactly its own pending fade");
        ArenaCalibrationService.handleAbort(calibrationContext({
            callId:"calibration-race-abort-b", batchId:"race-error-b"
        }));
        assertTrue(StageRunSession.isStageStartReservationValid(calibrationTokenB)
                && _root.淡出动画.fadeCount == 1,
            "abort after calibration fade commit is rejected without dismantling B");
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-race-supersede-c", batchId:"race-error-c",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        assertTrue(calibrationLoads.length == 2
                && StageRunSession.isStageStartReservationValid(calibrationTokenB)
                && _root.淡出动画.fadeCount == 1,
            "supersede after calibration fade commit is rejected without preparing C");
        ArenaController.cancelPendingStageStart(calibrationTokenB);
        ArenaCalibrationService.testOnlySetPendingRun(undefined);
        _root.斗兽标定模式 = false;
        _root.斗兽标定禁存档 = false;
        _root._agentCalibrationNoSave = false;
        assertTrue(StageRunSession.canStartStage(),
            "focused calibration committed-transition cleanup leaves no reservation leak");

        calibrationLoads = [];
        _root.淡出动画.fadeCount = 0;
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-race-success-a", batchId:"race-success-a",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-race-success-b", batchId:"race-success-b",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        var calibrationSuccessTokenB:String = String(calibrationLoads[1].token || "");
        calibrationLoads[0].loaded({});
        assertTrue(calibrationSuccessTokenB != ""
                && StageRunSession.isStageStartReservationValid(calibrationSuccessTokenB)
                && _root.淡出动画.fadeCount == 0,
            "late calibration A success cannot complete or clear pending B");
        calibrationLoads[1].loaded({});
        assertTrue(_root.淡出动画.fadeCount == 1
                && StageRunSession.isStageStartReservationValid(calibrationSuccessTokenB),
            "B still completes after stale A success is ignored");
        ArenaController.cancelPendingStageStart(calibrationSuccessTokenB);
        ArenaCalibrationService.testOnlySetPendingRun(undefined);
        _root.斗兽标定模式 = false;
        _root.斗兽标定禁存档 = false;
        _root._agentCalibrationNoSave = false;
        assertTrue(StageRunSession.canStartStage(),
            "late-success calibration sequence leaves no reservation leak after exact cleanup");

        calibrationLoads = [];
        var fadeRollbackRoster:Array = [{sentinel:"原阵容"}];
        _root.斗兽标定模式 = false;
        _root.斗兽标定禁存档 = false;
        _root._agentCalibrationNoSave = false;
        _root.当前通关的关卡 = "原通关关卡";
        _root.当前关卡名 = "原当前关卡";
        _root.关卡类型 = "原关卡类型";
        _root.无限过图模式 = true;
        _root.场景进入位置名 = "原场景入口";
        _root.角斗场对手类型 = "roster";
        _root.角斗场roster阵容 = fadeRollbackRoster;
        _root.押金 = 321;
        _root.角斗场奖金 = 654;
        _root.敌人同伴数 = 7;
        _root.敌人总数 = 8;
        _root.场景转换函数 = {上次切换帧数:77};
        _root.帧计时器 = {当前帧数:999};
        _root.soundEffectManager = undefined;
        var calibrationFade:Object = {
            calls:0,
            fadeCount:0,
            throwNext:true,
            淡出跳转帧:function(frameName:String):Boolean {
                this.calls++;
                this.fadeCount++;
                if (this.throwNext) throw new Error("synthetic calibration fade failure");
                return true;
            }
        };
        _root.淡出动画 = calibrationFade;
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-fade-fail-a", batchId:"fade-fail-a",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        var failedCalibrationLoad:Object = calibrationLoads[0];
        var failedCalibrationToken:String = String(failedCalibrationLoad.token || "");
        failedCalibrationLoad.loaded({});
        assertTrue(calibrationFade.calls == 1 && StageRunSession.canStartStage()
                && !StageRunSession.isStageStartReservationValid(failedCalibrationToken)
                && _root.斗兽标定模式 === false
                && _root.斗兽标定禁存档 === false
                && _root._agentCalibrationNoSave === false
                && _root.当前通关的关卡 == "原通关关卡"
                && _root.当前关卡名 == "原当前关卡"
                && _root.关卡类型 == "原关卡类型"
                && _root.无限过图模式 === true
                && _root.场景进入位置名 == "原场景入口"
                && _root.角斗场对手类型 == "roster"
                && _root.角斗场roster阵容 === fadeRollbackRoster
                && _root.押金 == 321 && _root.角斗场奖金 == 654
                && _root.敌人同伴数 == 7 && _root.敌人总数 == 8
                && _root.场景转换函数.上次切换帧数 == 77,
            "calibration fade throw exact-releases A and restores every transition global");

        calibrationFade.throwNext = false;
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-fade-retry-b", batchId:"fade-retry-b",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        var fadeRetryTokenB:String = calibrationLoads.length > 1
            ? String(calibrationLoads[1].token || "") : "";
        assertTrue(calibrationLoads.length == 2 && fadeRetryTokenB != ""
                && StageRunSession.isStageStartReservationValid(fadeRetryTokenB),
            "calibration fade failure allows a new exact pending reservation");
        failedCalibrationLoad.loaded({});
        failedCalibrationLoad.error();
        assertTrue(StageRunSession.isStageStartReservationValid(fadeRetryTokenB)
                && calibrationFade.calls == 1
                && _root.当前关卡名 == "原当前关卡"
                && _root.关卡类型 == "原关卡类型"
                && _root.押金 == 321 && _root.角斗场奖金 == 654,
            "late callbacks from fade-failed A cannot mutate or cancel pending B");
        ArenaCalibrationService.handleAbort(calibrationContext({
            callId:"calibration-fade-retry-abort", batchId:"fade-retry-b"
        }));
        assertTrue(StageRunSession.canStartStage(),
            "replacement B remains exactly abortable after A fade failure");

        calibrationLoads = [];
        _root.淡出动画.fadeCount = 0;
        var throwingCalibrationResponses:Object = {
            throwsRemaining:1,
            sent:0,
            sendSocketMessage:function(message:String):Boolean {
                this.sent++;
                if (this.throwsRemaining > 0) {
                    this.throwsRemaining--;
                    throw new Error("synthetic calibration response failure");
                }
                return true;
            }
        };
        _root.server = throwingCalibrationResponses;
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-response-throw-a", batchId:"response-throw-a",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        ArenaCalibrationService.handleRun(calibrationContext({
            callId:"calibration-response-throw-b", batchId:"response-throw-b",
            blueRoster:calibrationRoster, redRoster:calibrationRoster
        }));
        var responseThrowTokenB:String = calibrationLoads.length > 1
            ? String(calibrationLoads[1].token || "") : "";
        assertTrue(calibrationLoads.length == 2 && responseThrowTokenB != ""
                && StageRunSession.isStageStartReservationValid(responseThrowTokenB),
            "throwing A supersede response still clears A and prepares exact B");
        calibrationLoads[0].error();
        calibrationLoads[0].loaded({});
        assertTrue(StageRunSession.isStageStartReservationValid(responseThrowTokenB)
                && _root.淡出动画.fadeCount == 0,
            "late A callbacks after response throw cannot consume or transition B");
        calibrationLoads[1].error();
        assertTrue(StageRunSession.canStartStage(),
            "B failure after throwing A response exact-releases the replacement reservation");

        _root.StageInfoDict = oldStageInfo;
        _root.载入关卡数据 = oldLoader;
        _root.计算难度等级 = oldDifficulty;
        _root.关卡类型 = oldType;
        _root.关卡路径 = oldPath;
        _root.押金 = oldDeposit;
        _root.角斗场奖金 = oldReward;
        _root.淡出动画 = oldFade;
        _root.加载游戏世界人物 = oldUnitLoader;
        _root.加载共享场景 = oldSharedLoader;
        _root.兵种库 = oldTroops;
        _root.server = oldServer;
        _root.斗兽标定模式 = oldCalibrationMode;
        _root.斗兽标定禁存档 = oldCalibrationNoSave;
        _root._agentCalibrationNoSave = oldAgentCalibrationNoSave;
        _root.当前通关的关卡 = oldClearedStage;
        _root.当前关卡名 = oldCurrentStageName;
        _root.无限过图模式 = oldInfiniteMode;
        _root.场景进入位置名 = oldSceneEntry;
        _root.角斗场对手类型 = oldOpponentType;
        _root.角斗场roster阵容 = oldRoster;
        _root.敌人同伴数 = oldEnemyCompanions;
        _root.敌人总数 = oldEnemyTotal;
        _root.场景转换函数 = oldSceneTransition;
        _root.帧计时器 = oldFrameTimer;
        _root.出阵人员 = oldLineup;
        _root._arenaLineupCache = oldLineupCache;
        _root.可雇佣兵 = oldMercPool;
        _root.当前佣兵重用数 = oldReuseCount;
        _root.竞技场佣兵重用基数 = oldReuseLimit;
        _root.角斗场入场中 = oldArenaEntering;
        _root.发布请求 = oldPublishing;
        _root.soundEffectManager = oldSound;
    }

    private static function testAssetFlowReportAndBoundedTypes():Void {
        resetWorld(0);
        assertTrue(StageRunSession.begin("物资统计", "挑战"),
            "asset report starts with the same authoritative stage run");
        StageRunSession.recordAssetProjection({
            direction:"gain", kind:"material", itemKey:REWARD,
            name:"测试补给显示名", icon:"测试补给图标", tier:"普通",
            source:"pickup", reason:"ground_loot", count:2
        });
        StageRunSession.recordAssetProjection({
            direction:"gain", kind:"material", itemKey:REWARD,
            name:"测试补给显示名", icon:"测试补给图标", tier:"普通",
            source:"pickup", reason:"ground_loot", count:3
        });
        StageRunSession.recordAssetProjection({
            direction:"loss", kind:"item", itemKey:REWARD,
            name:"测试补给显示名", icon:"测试补给图标", tier:"",
            source:"item_use", reason:"consume", count:1
        });
        StageRunSession.recordAssetProjection({
            direction:"neutral", kind:"item", itemKey:"ignored",
            name:"ignored", icon:"", tier:"", source:"unknown", reason:"", count:99
        });
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(),
            "settlement freezes pickup and consumption facts with the run");
        var report:Object = StageRunSession.testOnlySnapshot().report;
        assertEquals(5, report.totalItemGains,
            "same pickup fact aggregates its exact positive quantity");
        assertEquals(1, report.totalItemLosses,
            "item consumption stays on an independent loss total");
        assertEquals(2, report.itemFlows.length,
            "gain and loss remain two explicit presentation facts");
        assertTrue(report.itemFlows[0].direction == "gain"
                && report.itemFlows[0].displayName == "测试补给显示名"
                && report.itemFlows[0].source == "pickup"
                && report.itemFlows[0].reason == "ground_loot"
                && report.itemFlows[0].count == 5,
            "pickup report preserves catalog display, source, reason, and aggregate count");
        assertTrue(report.itemFlows[1].direction == "loss"
                && report.itemFlows[1].source == "item_use"
                && report.itemFlows[1].reason == "consume"
                && report.itemFlows[1].count == 1,
            "consumption report preserves the authoritative asset broadcast context");
        assertEquals(0, report.omittedItemFlowTypes,
            "invalid neutral broadcasts do not consume the presentation budget");
        StageRunSession.recordAssetProjection({
            direction:"gain", kind:"item", itemKey:"late.fact", name:"late.fact",
            icon:"", tier:"", source:"pickup", reason:"late", count:7
        });
        assertEquals(5, report.totalItemGains,
            "a frozen settlement report cannot be mutated by a later broadcast");

        resetWorld(0);
        assertTrue(StageRunSession.begin("物资类型上限", "挑战"),
            "a fresh run owns a fresh bounded asset ledger");
        for (var i:Number = 0; i < 98; i++) {
            StageRunSession.recordAssetProjection({
                direction:"gain", kind:"item", itemKey:"asset." + i,
                name:"物资 " + i, icon:"物资图标", tier:"", source:"pickup",
                reason:"ground_loot", count:1
            });
        }
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(),
            "bounded asset ledger remains a valid settlement report");
        report = StageRunSession.testOnlySnapshot().report;
        assertEquals(98, report.totalItemGains,
            "bounded presentation never drops the exact aggregate gain total");
        assertEquals(96, report.itemFlows.length,
            "asset presentation list is capped at the frozen protocol maximum");
        assertEquals(2, report.omittedItemFlowTypes,
            "each extra unique asset type is disclosed exactly once");
    }

    private static function testVictoryThenDeathCanReviveExactlyOnce():Void {
        resetWorld(2);
        var hero:Object = installHero("success");
        StageRunSession.begin("通关后死亡", "困难");
        StageRunSession.finish("victory");
        StageRunSession.onHeroDeath();
        var revived:Object = StageRunSession.requestReviveLocal("focused_test");
        assertTrue(revived.success === true,
            "victory followed by death still accepts the shared revive path");
        assertEquals(100, hero.hp, "respawn event restores hero hp");
        var state:Object = StageRunSession.testOnlySnapshot();
        assertEquals("victory", state.outcome, "revive cannot erase victory");
        assertEquals("alive", state.life, "successful respawn returns life to alive");
        assertEquals(1, ItemUtil.getTotal(REVIVE), "successful revive spends exactly one coin");
        var duplicate:Object = StageRunSession.requestReviveLocal("focused_test");
        assertEquals("actor_alive", duplicate.error, "alive actor cannot spend a second revive coin");
        assertEquals(1, ItemUtil.getTotal(REVIVE), "rejected duplicate revive is zero-write");

        resetWorld(2);
        hero = installHero("no_effect");
        StageRunSession.begin("外部恢复校正", "困难");
        StageRunSession.onHeroDeath();
        hero.hp = 50;
        var reconciled:Object = StageRunSession.requestReviveLocal("focused_test");
        assertEquals("actor_alive", reconciled.error,
            "an already restored hero reconciles without another revive");
        assertEquals("alive", StageRunSession.testOnlySnapshot().life,
            "external hp recovery repairs the life projection");
        assertEquals(2, ItemUtil.getTotal(REVIVE),
            "external hp recovery spends no revive coin");

        resetWorld(1);
        installHero("success_throw");
        StageRunSession.begin("复活后回调抛错", "困难");
        StageRunSession.onHeroDeath();
        var postWriteThrow:Object = StageRunSession.requestReviveLocal("focused_test");
        assertTrue(postWriteThrow.success === true,
            "a dispatcher throw after real hp recovery still commits the revive");
        assertEquals("alive", StageRunSession.testOnlySnapshot().life,
            "post-write dispatcher failure cannot mark a restored hero dead again");
        assertEquals(0, ItemUtil.getTotal(REVIVE),
            "post-write dispatcher failure never refunds an already successful revive");
    }

    private static function testFailedRespawnRefundsAndRestrictionDoesNotSpend():Void {
        resetWorld(1);
        var hero:Object = installHero("no_effect");
        StageRunSession.begin("复活回滚", "困难");
        StageRunSession.onHeroDeath();
        var failed:Object = StageRunSession.requestReviveLocal("focused_test");
        assertEquals("respawn_dispatch_failed", failed.error,
            "a dispatched event without hp recovery is not accepted");
        assertEquals(1, ItemUtil.getTotal(REVIVE), "failed respawn refunds the deducted coin");
        assertEquals("dead", StageRunSession.testOnlySnapshot().life,
            "failed respawn returns to dead for retry");
        assertEquals(1, hero.dispatcher.publishCount, "failed path dispatches only once");

        resetWorld(1);
        hero = installHero("success");
        _root.限制系统.DisableResurrection = true;
        StageRunSession.begin("禁复活", "挑战");
        StageRunSession.onHeroDeath();
        var restricted:Object = StageRunSession.requestReviveLocal("focused_test");
        assertEquals("resurrection_restricted", restricted.error,
            "stage restriction rejects revive before dispatch");
        assertEquals(1, ItemUtil.getTotal(REVIVE), "restricted revive spends no coin");
        assertEquals(0, hero.dispatcher.publishCount, "restricted revive publishes no respawn event");
    }

    private static function testProjectionFailureCannotBreakRevive():Void {
        resetWorld(1);
        var hero:MovieClip = installHero("success");
        _root.server = {
            isSocketConnected:true,
            sendTaskToNode:function():Void { throw new Error("forced_projection_failure"); }
        };
        StageRunSession.begin("投影断线", "困难");
        StageRunSession.onHeroDeath();
        var revived:Object = StageRunSession.requestReviveLocal("focused_test");
        assertTrue(revived.success === true,
            "a throwing C# projection cannot interrupt the authoritative revive");
        assertEquals(100, hero.hp,
            "projection failure still leaves the hero restored");
        assertEquals(0, ItemUtil.getTotal(REVIVE),
            "projection failure still commits exactly one revive coin");
    }

    private static function testReturnFreezesAndOfflinePanelPreservesRewards():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        installHero("no_effect");
        StageRunSession.begin("离线结算", "简单");
        StageRunSession.finish("victory");
        StageRunSession.onHeroDeath();
        _root.返回基地 = function():Boolean {
            return StageRunSessionTest.attemptReturn(true);
        };
        var returned:Object = StageRunSession.requestReturnBaseLocal("focused_test");
        assertTrue(returned.success === true, "dead post-victory actor can return to base");
        var state:Object = StageRunSession.testOnlySnapshot();
        assertTrue(state.returnRequested === true, "return freezes the run before transition");
        assertEquals("stashed", state.settlement, "return atomically stashes the frozen reward source");
        assertTrue(ItemUtil.getTotal(REWARD) == 1 && RewardStashStore.ownedQuantity(RewardStashService.peek(),REWARD) == 0,
            "empty bag settlement delivers reward directly into backpack");
        assertFalse(StageRunSession.canRequestRevive(),
            "return transition removes the revive capability before base load");
        assertEquals("return_in_progress",
            StageRunSession.requestReviveLocal("focused_test").error,
            "late settings recovery cannot spend a coin during return");

        // 走真实 MovieClip 的旧场景卸载 / 同路径重建，再触发生产到达与 Loot 交接。
        var fixture:MovieClip = _root.createEmptyMovieClip("__settlementReturnFixture", _root.getNextHighestDepth());
        _root.gameworld = fixture.createEmptyMovieClip("world", 1);
        var flow:Object = org.flashNight.arki.scene.StageReturnFlow;
        var token:String = flow.prepareTransition("地图-联合大学");
        flow.acceptTransition(token);
        flow.beginSceneLoad(token, "地图-联合大学");
        _root.gameworld.removeMovieClip();
        var returnedWorld:MovieClip = fixture.createEmptyMovieClip("world", 1);
        _root.gameworld = returnedWorld;
        var init:Object = flow.sceneInit("地图-联合大学");
        for (var key:String in init) returnedWorld[key] = init[key];
        _root.当前为战斗地图 = false;
        StageRunSession.onSceneReady(returnedWorld, token, flow.worldIdentity(returnedWorld));
        state = StageRunSession.testOnlySnapshot();
        assertEquals("stashed", state.settlement,
            "offline report does not reacquire asset authority");
        assertEquals(1, ownedRewardTotal(REWARD), "offline report cannot lose the delivered reward");
        assertFalse(LootContainerService.hasStageSettlementPending(),
            "stored rewards do not keep a pending asset authority");
        var expiry:Object = LootContainerService.expireScene("scene_cleanup");
        assertEquals("LOOT_SUSPENDED", expiry.state,
            "base settlement survives unrelated scene cleanup");
        StageRunSession.onSettlementState("CONSUMED", 0);
        assertTrue(attemptReturn(true),
            "repeated return after a terminal settlement remains idempotent");
        state = StageRunSession.testOnlySnapshot();
        assertTrue(state.settlement == "stashed" && state.inventory == null,
            "terminal return cannot materialize the same stage rewards a second time");
        fixture.removeMovieClip();
    }

    /** 使用真实暂存事务与 WireProjector，仅替换外部播报出口，验证提交后才进入报告。 */
    private static function testCommittedRewardReport(saveResult):Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            org.flashNight.arki.item.PlayerAssetWireProjector.forEachEffect(receipt,
                function(effect:Object, effectIndex:Number):Void {
                    StageRunSession.recordAssetProjection(
                        org.flashNight.arki.item.PlayerAssetWireProjector.buildMessage({
                            version:1, direction:effect.direction, kind:effect.kind,
                            itemKey:effect.name, name:effect.name, icon:effect.name,
                            count:effect.count, tier:effect.tier, source:effect.source,
                            reason:effect.reason, operationId:receipt.operationId
                        }));
                }, null);
        });
        StageRunSession.begin("已提交奖励报告", "简单");
        StageRunSession.finish("victory");
        StageRunSession.prepareSettlement();
        assertEquals(0, StageRunSession.testOnlySnapshot().report.totalItemGains,
            "rolling a reward does not claim a committed gain " + saveResult);
        assertEquals(saveResult === true, attemptReturn(saveResult),
            "only confirmed save advances return " + saveResult);
        if (saveResult !== true) {
            assertEquals(0, StageRunSession.testOnlySnapshot().report.totalItemGains,
                "failed or unknown save leaves reward report unchanged " + saveResult);
            assertEquals(0, RewardStashStore.ownedQuantity(RewardStashService.committedFeature(), REWARD),
                "failed or unknown save exposes no committed reward " + saveResult);
            if (saveResult == "pending") confirmPendingReturn();
            else attemptReturn(true);
        }
        var report:Object = StageRunSession.testOnlySnapshot().report;
        assertEquals(1, report.totalItemGains, "committed reward enters final report " + saveResult);
        assertEquals(1, report.itemFlows.length, "committed reward has one visible row " + saveResult);
        assertEquals("stage_settlement", report.itemFlows[0].source, "row retains reward source " + saveResult);
        assertTrue(ItemUtil.getTotal(REWARD) == 1 && RewardStashStore.ownedQuantity(RewardStashService.peek(), REWARD) == 0,
            "report count matches directly delivered reward " + saveResult);
        attemptReturn(true);
        assertEquals(1, StageRunSession.testOnlySnapshot().report.totalItemGains,
            "repeated return does not duplicate report or reward " + saveResult);
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(null);
    }

    private static function releaseCurtainCamera():Void {
        var w:MovieClip=_root.gameworld;
        org.flashNight.arki.camera.HorizontalScroller.releaseScene(w,w.__stageReturnWorldIdentity,
            org.flashNight.arki.camera.HorizontalScroller.sceneScope(w,w.__stageReturnWorldIdentity));
    }
    private static function commitCurtainCamera(w:MovieClip,identity:Object):Void {
        w.背景长=2400;w.背景高=800;
        var target:MovieClip=w.createEmptyMovieClip("__curtainCamera",w.getNextHighestDepth());
        target._x=1200;target._y=400;
        org.flashNight.arki.camera.HorizontalScroller.bindExplicitScene(w,identity,target,identity,true);
        org.flashNight.arki.camera.HorizontalScroller.update();
    }
    /** 真实 SceneReady include + 返回身份 + U12 撤幕 + 报告投递；资产只用隔离 mock owner。 */
    private static function testCurtainSettlementHandoff(outcome:String, rewardCount:Number):Void {
        resetWorld(0);
        var transition:Object = org.flashNight.arki.ui.SceneTransitionService;
        var oldSend:Function = transition.sendOverride;
        transition.clear();
        _transitionPanelCalls = 0;
        _transitionMessages = [];
        transition.sendOverride = function(p:Object):Boolean {
            _transitionMessages.push(p);
            return true;
        };
        var savedFade:Object = _root.淡出动画;
        var fade:Object = {_currentframe:5, __returnFadeActive:false,
            play:function():Void {}, stop:function():Void {}};
        _root.淡出动画 = fade;
        _root.server = {isSocketConnected:true,
            sendTaskWithCallback:function(task:String,p:Object,context:Object,callback:Function,timeout:Number):Void {
                if (task == "panel_request") _transitionPanelCalls++;
            }};
        _root.关卡可获得奖励品 = rewardCount == 0 ? [] : [[REWARD, rewardCount, rewardCount]];
        installHero("no_effect");
        var fixture:MovieClip = _root.createEmptyMovieClip("__curtainSettlementFixture", _root.getNextHighestDepth());
        _root.gameworld = fixture.createEmptyMovieClip("world", 1);
        var flow:Object = org.flashNight.arki.scene.StageReturnFlow;
        assertTrue(StageRunSession.begin("过场结算交接" + outcome, "简单"), "curtain handoff begins " + outcome);
        if (outcome != "retreat") StageRunSession.finish(outcome);
        assertTrue(attemptReturn(true), "curtain handoff freezes " + outcome);
        var stashed:Number = ownedRewardTotal(REWARD);
        assertEquals(rewardCount, stashed, "return delivers rewards before any presentation " + outcome);
        var token:String = flow.prepareTransition("地图-联合大学");
        flow.acceptTransition(token);
        flow.beginSceneLoad(token, "地图-联合大学");
        transition.begin(fade);
        var cover:Object = _transitionMessages[_transitionMessages.length-1];
        transition.presented({requestId:cover.requestId, revision:cover.revision, kind:"covered"});
        _root.gameworld.removeMovieClip();
        var returnedWorld:MovieClip = fixture.createEmptyMovieClip("world", 1);
        _root.gameworld = returnedWorld;
        var init:Object = flow.sceneInit("地图-联合大学");
        for (var key:String in init) returnedWorld[key] = init[key];
        _root.当前为战斗地图 = false;
        _root.控制目标 = "__absent_curtain_fixture_hero";
        fade._currentframe = 17;
        fade.__returnFadeActive = false;
        var readyIdentity:Object = flow.worldIdentity(returnedWorld);
        org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady",returnedWorld,token,readyIdentity);
        assertEquals(0, _transitionPanelCalls, "SceneReady cannot open a pausing report under the curtain " + outcome);
        assertTrue(StageRunSession.hasUnpresentedSettlementReport(), "automatic help keeps waiting for the report " + outcome);
        var state:Object = StageRunSession.testOnlySnapshot();
        assertTrue(state.settlement == "stashed" && state.inventory == null, "presentation delay preserves durable source finality " + outcome);
        org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady",returnedWorld,token,readyIdentity);
        assertEquals(0, _transitionPanelCalls, "duplicate ready does not bypass the presentation fence " + outcome);
        commitCurtainCamera(returnedWorld,readyIdentity);
        fade._currentframe = 30;
        transition.awaitReveal(fade);
        var reveal:Object = _transitionMessages[_transitionMessages.length-1];
        transition.presented({requestId:"tr:foreign", revision:reveal.revision, kind:"revealed"});
        assertEquals(0, _transitionPanelCalls, "foreign reveal cannot open the report " + outcome);
        transition.presented({requestId:reveal.requestId, revision:reveal.revision, kind:"revealed"});
        assertEquals(0, _transitionPanelCalls, "report waits for the successful tail and hide publication " + outcome);
        fade._currentframe = 36;
        transition.tick();
        assertEquals(1, _transitionPanelCalls, "successful curtain release dispatches one report " + outcome);
        assertFalse(StageRunSession.hasUnpresentedSettlementReport(), "report request ends its automatic-help wait " + outcome);
        assertEquals(stashed, ownedRewardTotal(REWARD), "release never replays a reward write " + outcome);
        transition.clear();
        org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady",returnedWorld,token,readyIdentity);
        assertEquals(1, _transitionPanelCalls, "late ready and duplicate clear never redispatch the report " + outcome);
        releaseCurtainCamera();fixture.removeMovieClip();
        _root.淡出动画 = savedFade;
        transition.sendOverride = oldSend;
    }

    private static function testParallelReturnReport(outcome:String, mode:String, rewardCount:Number):Void {
        resetWorld(0);
        var transition:Object = org.flashNight.arki.ui.SceneTransitionService;
        var oldSend:Function = transition.sendOverride;
        transition.clear(); _transitionMessages = []; _transitionPanelCalls = 0;
        transition.sendOverride = function(p:Object):Boolean { _transitionMessages.push(p); return true; };
        var savedFade:Object = _root.淡出动画;
        var fade:Object = {_currentframe:5,play:function():Void {},stop:function():Void {},
            gotoAndStop:function(frame:Number):Void { this._currentframe = frame; }};
        _root.淡出动画 = fade;
        _root.server = {isSocketConnected:true,
            sendTaskWithCallback:function(task:String,p:Object,context:Object,callback:Function,timeout:Number):Void {
                if (task == "panel_request") _transitionPanelCalls++;
            }};
        _root.关卡可获得奖励品 = rewardCount == 0 ? [] : [[REWARD,rewardCount,rewardCount]];
        installHero("no_effect");
        var fixture:MovieClip = _root.createEmptyMovieClip("__parallelReturnFixture",_root.getNextHighestDepth());
        _root.gameworld = fixture.createEmptyMovieClip("world",1);
        var flow:Object = org.flashNight.arki.scene.StageReturnFlow;
        StageRunSession.begin("并行战报" + outcome,"简单");
        if (outcome != "retreat") StageRunSession.finish(outcome);
        assertTrue(attemptReturn(true),"parallel return has durable stash " + mode + outcome);
        assertTrue(StageRunSession.parallelReturnReport("foreign") == null,"foreign return cannot borrow a report " + mode + outcome);
        var token:String = flow.prepareTransition("地图-联合大学");
        fade.__stageReturnToken = token;
        transition.begin(fade); // 与生产跳转一致：begin 先于 acceptTransition。
        flow.acceptTransition(token); flow.beginSceneLoad(token,"地图-联合大学");
        var cover:Object = _transitionMessages[_transitionMessages.length-1];
        assertTrue(cover.version == 2 && cover.reportVisible && cover.report.rewardStashed,
            "frozen report projects before target SceneReady " + mode + outcome);
        assertEquals(outcome == "retreat" ? "retreat" : outcome,cover.report.outcome,"parallel report preserves outcome " + mode + outcome);
        assertEquals(0,_transitionPanelCalls,"early report does not acquire a pausing panel " + mode + outcome);
        assertEquals("rejected",StageRunSession.parallelReportHandoffState(cover.report.runId),"unissued open is definitely not pending " + mode + outcome);
        assertEquals("pending",StageRunSession.parallelReportHandoffState("foreign"),"foreign report never supplies rejection authority " + mode + outcome);
        transition.action({requestId:cover.requestId,revision:cover.revision,verb:"manageReport"});
        assertEquals(0,_transitionPanelCalls,"rewards remain unavailable before curtain coverage " + mode + outcome);
        if (mode == "closeEarly") {
            transition.setTip(fade,"close intent crosses a display-only update");
            transition.action({requestId:cover.requestId,revision:cover.revision,verb:"closeReport"});
            assertFalse(_transitionMessages[_transitionMessages.length-1].reportVisible,"early close returns to the same curtain");
            assertFalse(StageRunSession.hasUnpresentedSettlementReport(),"early close consumes presentation only");
        }
        transition.presented({requestId:cover.requestId,revision:cover.revision,kind:"covered"});
        if (mode == "manage") {
            fade._currentframe = 6; transition.tick();
            transition.setTip(fade,"loading advances while reward admission is in flight");
            var advanced:Object = _transitionMessages[_transitionMessages.length-1];
            assertTrue(advanced.phase == "loading" && advanced.revision > cover.revision,
                "display advances before the covered report intent arrives " + outcome);
            transition.action({requestId:"tr:foreign",revision:cover.revision,verb:"manageReport"});
            transition.action({requestId:cover.requestId,revision:advanced.revision+1,verb:"manageReport"});
            transition.action({requestId:cover.requestId,revision:1.5,verb:"manageReport"});
            transition.action({requestId:cover.requestId,revision:"1",verb:"manageReport"});
            transition.action({requestId:cover.requestId,revision:0,verb:"manageReport"});
            assertEquals(0,_transitionPanelCalls,"foreign future and malformed report intents stay fenced " + outcome);
            transition.action({requestId:cover.requestId,revision:cover.revision,verb:"manageReport"});
            assertEquals(1,_transitionPanelCalls,"durable report binds before target SceneReady " + outcome);
            assertTrue(_root._webPanelPauseLease == undefined,"early binding never pauses loading " + outcome);
            var earlyAuthority:Object = LootContainerService.expireScene("scene_cleanup");
            assertTrue(earlyAuthority.success && earlyAuthority.reason == "parallel_report_preserved",
                "same durable report survives actual scene cleanup " + outcome);
            assertFalse(LootContainerService.canDismissStashedReport(cover.report.runId),
                "active reward owner cannot be dismissed through a visual close " + outcome);
        }
        _root.gameworld.removeMovieClip();
        var world:MovieClip = fixture.createEmptyMovieClip("world",1); _root.gameworld = world;
        var init:Object = flow.sceneInit("地图-联合大学");
        for (var key:String in init) world[key] = init[key];
        _root.当前为战斗地图 = false; _root.控制目标 = "__absent_parallel_hero";
        fade._currentframe = 30; fade.__returnFadeActive = false;
        var identity:Object = flow.worldIdentity(world);
        commitCurtainCamera(world,identity);
        org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady",world,token,identity);
        transition.awaitReveal(fade);
        var ready:Object = _transitionMessages[_transitionMessages.length-1];
        assertEquals("reveal",ready.phase,"target readiness preserves one curtain identity " + mode + outcome);
        assertEquals(mode == "manage" ? 1 : 0,_transitionPanelCalls,"arrival never remounts the bound report " + mode + outcome);
        if (mode != "closeEarly") {
            transition.presented({requestId:ready.requestId,revision:ready.revision,kind:"revealed"});
            assertTrue(transition.isPresentationPending(),"capture never dismisses the player's report " + mode + outcome);
            if (mode == "manage") transition.action({requestId:ready.requestId,revision:ready.revision,verb:"manageReport"});
            assertEquals(mode == "manage" ? 1 : 0,_transitionPanelCalls,"scene readiness does not repeat reward admission " + mode + outcome);
            transition.presented({requestId:ready.requestId,revision:ready.revision,kind:"prepared"});
        }
        if (mode == "manage") {
            transition.action({requestId:ready.requestId,revision:ready.revision,verb:"manageReport"});
            var opening:Object = _transitionMessages[_transitionMessages.length-1];
            assertTrue(opening.reportHandoff && opening.actionPending,"reward handoff locks the preview " + outcome);
            assertEquals("pending",StageRunSession.parallelReportHandoffState(opening.report.runId),"issued unacknowledged open keeps the result lock " + outcome);
            assertEquals(1,_transitionPanelCalls,"capture authorizes one full report open " + outcome);
            transition.action({requestId:opening.requestId,revision:opening.revision,verb:"manageReport"});
            transition.action({requestId:opening.requestId,revision:opening.revision,verb:"closeReport"});
            assertEquals(1,_transitionPanelCalls,"unknown open cannot replay or unlock through close " + outcome);
            transition.presented({requestId:opening.requestId,revision:opening.revision-1,kind:"handoff"});
            assertTrue(transition.isPresentationPending(),"old panel paint receipt cannot withdraw the report " + outcome);
            transition.presented({requestId:opening.requestId,revision:opening.revision,kind:"handoff"});
            assertEquals(36,fade._currentframe,"full panel paint completes without relying on paused world frames " + outcome);
        } else {
            if (mode == "closeReady") {
                transition.setTip(fade,"ready close crosses a display-only update");
                transition.action({requestId:ready.requestId,revision:ready.revision,verb:"closeReport"});
                ready = _transitionMessages[_transitionMessages.length-1];
                assertFalse(ready.reportVisible,"ready close reveals the base directly");
            }
            transition.presented({requestId:ready.requestId,revision:ready.revision,kind:"revealed"});
            fade._currentframe = 36; transition.tick();
            assertEquals(0,_transitionPanelCalls,"dismissed report never reopens on arrival " + mode);
        }
        assertFalse(transition.isPresentationPending(),"parallel presentation completes " + mode + outcome);
        assertEquals(rewardCount,ownedRewardTotal(REWARD),
            "presentation never rerolls or reclaims the delivered reward " + mode + outcome);
        org.flashNight.neur.Event.EventBus.getInstance().publish("SceneReady",world,token,identity);
        assertEquals(mode == "manage" ? 1 : 0,_transitionPanelCalls,"late arrival cannot reopen a report " + mode + outcome);
        releaseCurtainCamera();fixture.removeMovieClip(); _root.淡出动画 = savedFade; transition.sendOverride = oldSend;
    }

    private static function testEarlyBoundReportClose():Void {
        resetWorld(0);
        var transition:Object = org.flashNight.arki.ui.SceneTransitionService;
        var flow:Object = org.flashNight.arki.scene.StageReturnFlow;
        var oldFade:Object = _root.淡出动画;
        var oldSend:Function = transition.sendOverride;
        transition.clear(); _transitionMessages = []; _transitionPanelCalls = 0;
        transition.sendOverride = function(p:Object):Boolean { _transitionMessages.push(p); return true; };
        var opened:Object = null;
        _root.server = {isSocketConnected:true,
            sendTaskWithCallback:function(task:String,p:Object,context:Object,callback:Function,timeout:Number):Void {
                if (task == "panel_request") { opened = p.initData; _transitionPanelCalls++; }
            }};
        _root.关卡可获得奖励品 = [[REWARD,1,1]];
        assertTrue(StageRunSession.begin("提前关闭业务结算","简单"),"early close begins one stage owner");
        StageRunSession.finish("victory");
        assertTrue(attemptReturn(true),"early close durably stashes the single reward");
        var fade:Object = {_currentframe:5,play:function():Void {},stop:function():Void {}};
        _root.淡出动画 = fade;
        fade.__stageReturnToken = flow.prepareTransition("地图-联合大学");
        transition.begin(fade); flow.acceptTransition(fade.__stageReturnToken);
        var cover:Object = _transitionMessages[_transitionMessages.length-1];
        transition.presented({requestId:cover.requestId,revision:cover.revision,kind:"covered"});
        transition.action({requestId:cover.requestId,revision:cover.revision,verb:"manageReport"});
        assertTrue(opened != null && _root._webPanelPauseLease == undefined,"one early business owner opens without pausing the scene");
        assertTrue(LootContainerService.hasActiveStashedReport(cover.report.runId),"the early reward owner remains authoritative during retry");
        var retryReport:Object = StageRunSession.parallelReturnReport(fade.__stageReturnToken);
        assertTrue(retryReport != null && retryReport.runId == cover.report.runId,"retry borrows the same committed report");
        assertTrue(cover.report.rewardStashed === true && cover.report.rewardDelivery.hasDirect === true
                && cover.report.rewardDelivery.hasStash === false
                && opened.report.rewardDelivery.hasDirect === true && opened.report.rewardDelivery.hasStash === false
                && retryReport.rewardDelivery.hasDirect === true && retryReport.rewardDelivery.hasStash === false
                && StageRunSession.testOnlySnapshot().report.rewardDelivery === undefined,
            "one confirmed supply fact reaches transition and panel without extending the prepared report");
        transition.failed(fade); transition.begin(fade);
        var retryCover:Object = _transitionMessages[_transitionMessages.length-1];
        assertTrue(retryCover.requestId != cover.requestId && retryCover.reportHandoff && retryCover.report.runId == cover.report.runId,
            "a fresh loading attempt carries the existing reward session");
        transition.presented({requestId:retryCover.requestId,revision:retryCover.revision,kind:"covered"});
        transition.action({requestId:retryCover.requestId,revision:retryCover.revision,verb:"manageReport"});
        assertEquals(1,_transitionPanelCalls,"loading retry cannot reopen the early reward authority");
        var snap:Object = LootContainerService.execute("snapshot", {v:2,
            chestSessionId:opened.chestSessionId,lootContainerId:opened.lootContainerId,
            containerEpoch:opened.containerEpoch,loot:{offset:0,limit:8},backpack:{offset:0,limit:50}});
        assertTrue(snap.success && snap.remainingCount == 0,"stashed report reads its real empty authority before arrival");
        var closed:Object = LootContainerService.execute("close", {v:2,
            chestSessionId:opened.chestSessionId,lootContainerId:opened.lootContainerId,
            containerEpoch:opened.containerEpoch,expectedAuthorityRevision:snap.authorityRevision,
            operationId:"parallel.early.close",closeLease:snap.closeLease,abandon:false});
        assertTrue(closed.success && closed.terminal.kind == "CONSUMED","existing exact close terminalizes the early business session");
        assertTrue(StageRunSession.parallelReturnReport(fade.__stageReturnToken) == null,"a closed reward session cannot be revived by loading retry");
        var current:Object = _transitionMessages[_transitionMessages.length-1];
        transition.setTip(fade,"exact business closure crosses a display-only update");
        transition.action({requestId:current.requestId,revision:current.revision,verb:"closeReport"});
        assertFalse(_transitionMessages[_transitionMessages.length-1].reportVisible,"authority-confirmed early closure returns to the same curtain");
        assertFalse(StageRunSession.hasUnpresentedSettlementReport(),"early business close cannot reopen the report on arrival");
        assertEquals(1,ownedRewardTotal(REWARD),"early business close preserves the committed reward without a second reward write");
        transition.clear();transition.sendOverride=oldSend;_root.淡出动画=oldFade;
    }

    private static function testReturnAvailabilityAndRetreat():Void {
        resetWorld(0);
        StageRunSession.begin("主动撤离", "困难");
        var blocked:Object = StageRunSession.requestReturnBaseLocal("focused_test");
        assertEquals("return_base_unavailable", blocked.error,
            "alive active run cannot use the outcome return action");
        StageRunSession.onHeroDeath();
        _root.返回基地 = function():Boolean {
            return StageRunSessionTest.attemptReturn(true);
        };
        var returned:Object = StageRunSession.requestReturnBaseLocal("focused_test");
        assertTrue(returned.success === true, "dead active run may retreat to base");
        var state:Object = StageRunSession.testOnlySnapshot();
        assertEquals("retreat", state.outcome, "dead active return freezes a retreat outcome");
        assertEquals("stashed", state.settlement, "retreat durably closes its empty reward source");
    }

    private static function ownedRewardTotal(itemName:String):Number {
        return ItemUtil.getTotal(itemName)
            + RewardStashStore.ownedQuantity(RewardStashService.peek(), itemName);
    }

    private static function testSettlementRewardInformationCapFilter():Void {
        var intel:String = "StageRunSession测试情报";
        addMeta(intel, "收集品", "情报");
        ItemUtil.informationMaxValueDict[intel] = 1;

        resetWorld(0);
        _root.收集品栏.情报.add(intel, 1);
        _root.关卡可获得奖励品 = [[intel, 1, 1], [REWARD, 1, 1]];
        assertTrue(StageRunSession.begin("结算情报上限", "简单"),
            "settlement intel-cap stage run begins");
        StageRunSession.finish("victory");
        assertTrue(attemptReturn(true),
            "victory return prepares the settlement");
        var state:Object = StageRunSession.testOnlySnapshot();
        assertEquals(0, RewardStashService.peek().entries.length,
            "capped story intel and direct reward leave stash empty");
        assertEquals(1, ItemUtil.getTotal(REWARD),
            "only actually generated uncapped reward acquires directly into backpack");
        assertEquals(1, state.report.rewardRollOmissions,
            "the capped intel roll is counted as an omission");

        resetWorld(0);
        _root.关卡可获得奖励品 = [[intel, 1, 1], [REWARD, 1, 1]];
        assertTrue(StageRunSession.begin("结算情报放行", "简单"),
            "settlement intel-accept stage run begins");
        StageRunSession.finish("victory");
        assertTrue(attemptReturn(true),
            "victory return prepares the second settlement");
        state = StageRunSession.testOnlySnapshot();
        assertEquals(0, RewardStashService.peek().entries.length,
            "uncapped intel and normal reward do not bypass collections/backpack to stash");
        assertTrue(_root.收集品栏.情报.getValue(intel) == 1
                && ItemUtil.getTotal(REWARD) == 1,
            "uncapped intel enters collection and normal reward enters backpack directly");
    }

    private static function testSettlementDirectVsFullBagFallback():Void {
        var intel:String = "StageRunSession直发情报";
        var mat:String = "StageRunSession直发材料";
        var equip:String = "StageRunSession满包装备";
        addMeta(intel, "收集品", "情报");
        ItemUtil.informationMaxValueDict[intel] = 1;
        addMeta(mat, "收集品", "材料");
        ItemUtil.materialDict[mat] = true;
        addMeta(equip, "武器", "长枪");
        ItemUtil.equipmentDict[equip] = true;

        resetWorld(0);
        for (var s:Number = 0; s < 50; s++) {
            _root.物品栏.背包.add(s, org.flashNight.arki.item.BaseItem.create(REWARD, 1));
        }
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            org.flashNight.arki.item.PlayerAssetWireProjector.forEachEffect(receipt,
                function(effect:Object, effectIndex:Number):Void {
                    StageRunSession.recordAssetProjection(
                        org.flashNight.arki.item.PlayerAssetWireProjector.buildMessage({
                            version:1, direction:effect.direction, kind:effect.kind,
                            itemKey:effect.name, name:effect.name, icon:effect.name,
                            count:effect.count, tier:effect.tier, source:effect.source,
                            reason:effect.reason, operationId:receipt.operationId
                        }));
                }, null);
        });
        try {
            _root.关卡可获得奖励品 = [[intel, 1, 1], [mat, 1, 1], [mat, 1, 1], [equip, 1, 1]];
            assertTrue(StageRunSession.begin("混合直发与暂存", "简单"),
                "full-bag mixed settlement run begins");
            StageRunSession.finish("victory");
            assertTrue(attemptReturn(true),
                "full-bag mixed settlement commits cleanly");
            assertTrue(_root.收集品栏.情报.getValue(intel) == 1
                    && _root.收集品栏.材料.getValue(mat) == 2,
                "full bag still delivers intel and material directly into collections");
            assertTrue(RewardStashStore.ownedQuantity(RewardStashService.peek(), equip) == 1
                    && RewardStashService.peek().entries.length == 1,
                "full bag falls back to stash only for overflow equipment");
            var flows:Array = StageRunSession.testOnlySnapshot().report.itemFlows;
            var acquiredReasons:Number = 0;
            var stashedReasons:Number = 0;
            for (var f:Number = 0; f < flows.length; f++) {
                if (flows[f].reason == "stage_reward_acquired") acquiredReasons++;
                else if (flows[f].reason == "stage_reward_stashed") stashedReasons++;
            }
            assertTrue(flows.length == 3 && acquiredReasons == 2 && stashedReasons == 1,
                "report itemFlows distinguish stage_reward_acquired from stage_reward_stashed");

            var saveWriter:Object = SaveManager.getInstance();
            var originalPack:Function = saveWriter.packGameState;
            resetWorld(0);
            for (var f2:Number = 0; f2 < 50; f2++) {
                _root.物品栏.背包.add(f2, org.flashNight.arki.item.BaseItem.create(REWARD, 1));
            }
            _root.关卡可获得奖励品 = [[intel, 1, 1], [equip, 1, 1]];
            StageRunSession.begin("满包回滚检验", "困难");
            StageRunSession.finish("victory");
            saveWriter.packGameState = function() { throw new Error("full_bag_pack_fail"); };
            try {
                assertFalse(attemptReturn(false),
                    "pack failure rolls back mixed full-bag settlement");
            } finally {
                saveWriter.packGameState = originalPack;
            }
            assertTrue(_root.收集品栏.情报.getValue(intel) == 0
                    && (RewardStashService.peek() == null
                        || RewardStashStore.ownedQuantity(RewardStashService.peek(), equip) == 0),
                "not_committed rollback reverts both direct intel and stashed equipment");

            assertFalse(attemptReturn("pending"),
                "unknown save parks mixed full-bag candidate");
            var pendingOp:String = RewardStashService.pendingOperationId();
            assertTrue(pendingOp != ""
                    && (RewardStashService.committedFeature() == null
                        || RewardStashStore.ownedQuantity(RewardStashService.committedFeature(), equip) == 0),
                "unknown save hides unconfirmed stashed equipment from committedFeature");
            assertTrue(ArchiveFixture.complete(_archive, "confirmed") && _archive.queries == 1
                    && _root.收集品栏.情报.getValue(intel) == 1
                    && RewardStashStore.ownedQuantity(RewardStashService.peek(), equip) == 1,
                "resuming unknown mixed settlement lands both intel and stashed equipment once");
        } finally {
            org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(null);
        }
    }

    private static function testRestoredInformationOverflow():Void {
        resetWorld(0);
        var name:String = "历史结算情报";
        addMeta(name, "收集品", "情报");
        ItemUtil.informationMaxValueDict[name] = 1;
        ItemUtil.itemDataDict[name].price = 40000;
        _root.关卡可获得奖励品 = [[name, 1, 1]];
        StageRunSession.begin("恢复旧结算", "简单");
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(), "fixture writes a valid pending stage manifest");
        var pending:Object = _root._saveExt.stageSettlement.pending;
        pending.manifest[0].item.value = 20;
        pending.remainingManifest[0].item.value = 20;
        var coins:Number = Number(_root.金钱);
        StageRunSession.resetForRestart();
        _root.关卡可获得奖励品 = [];
        assertTrue(StageRunSession.restorePendingSettlement().restored === true, "frozen historical stage restores without reroll");
        _root.当前为战斗地图 = false;
        var world:Object = {场景名:"基地门口"};
        _root.gameworld = world;
        StageRunSession.onSceneReady(world, "", org.flashNight.arki.scene.StageReturnFlow.worldIdentity(world));
        confirmPendingReturn();
        assertTrue(StageRunSession.isCurrentRewardStashed() && RewardStashStore.ownedQuantity(RewardStashService.peek(),name) == 20
            && Number(_root.金钱) == coins, "historical priced information moves intact without selling excess");
    }

    private static function testZeroRewardOfflineSettlementSurvivesSceneExpiry():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [];
        assertTrue(StageRunSession.begin("零奖励失败结算", "简单"),
            "zero-reward production splice begins a real stage run");
        StageRunSession.finish("failure");
        assertTrue(attemptReturn(true),
            "zero-reward failure enters the canonical return lifecycle");
        _root.当前为战斗地图 = false;
        StageRunSession.onSceneReady();

        var state:Object = StageRunSession.testOnlySnapshot();
        var report:Object = state.report;
        assertEquals("stashed", state.settlement,
            "offline zero-reward report has a durably ended source");
        assertEquals(0, state.remainingRewards,
            "offline zero-reward settlement reports exact zero remaining");
        assertTrue(report != null && report.outcome == "failure"
                && report.stageName == "零奖励失败结算",
            "offline zero-reward settlement retains the exact failure report");
        assertFalse(LootContainerService.hasStageSettlementPending(),
            "zero-reward report owns no pending asset write");

        var expiry:Object = LootContainerService.expireScene("scene_cleanup");
        assertEquals("LOOT_SUSPENDED", expiry.state,
            "scene expiry preserves zero-reward stage settlement as SUSPENDED");
        state = StageRunSession.testOnlySnapshot();
        assertTrue(state.report === report,
            "scene expiry preserves the same zero-reward report object");
        assertEquals("stashed", state.settlement,
            "scene expiry preserves the stored source finality");
        assertFalse(LootContainerService.hasStageSettlementPending(),
            "scene expiry cannot create reward write authority for a report");
    }

    private static function testLegacySaveNavigationIsIgnoredAfterRewardClose():Void {
        resetWorld(0); installHero("no_effect");
        StageRunSession.begin("旧存档交付", "困难"); StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(), "prepare preserves reward manifest for the old-save fixture");
        var original:Object = _root._saveExt.stageSettlement.pending;
        original.deliverAfterSettlement = true;
        var settlementId:String = original.settlementId;
        StageRunSession.resetForRestart();
        var restored:Object = StageRunSession.restorePendingSettlement();
        assertTrue(restored.success && restored.restored, "old true navigation field remains schema-compatible");
        assertEquals(settlementId, StageRunSession.getCurrentSettlementId(), "old reward identity survives restart");
        assertFalse(StageRunSession.testOnlySnapshot().deliverAfterSettlement, "old navigation is never reactivated");
        assertTrue(StageRunSession.persistPreparedSettlement().success, "same reward can be persisted without reroll");
        assertFalse(_root._saveExt.stageSettlement.pending.deliverAfterSettlement, "next normal write neutralizes the legacy bit");
        _root.当前为战斗地图 = false;
        _root._webPanelPauseLease = "old-reward-panel";
        StageRunSession.onSettlementState("CONSUMED", 0);
        StageRunSession.onWebPanelClosed();
        assertFalse(StageRunSession.testOnlySnapshot().deliverAfterSettlement, "terminal notification has no navigation authority");
        _root._webPanelPauseLease = undefined;
        StageRunSession.onWebPanelClosed();
        assertFalse(StageRunSession.testOnlySnapshot().deliverAfterSettlement, "exact close has no navigation authority");
        StageRunSession.onWebPanelClosed();
        assertFalse(StageRunSession.testOnlySnapshot().deliverAfterSettlement, "duplicate close has no navigation authority");
    }

    private static function testPreparedSettlementPersistsWithoutReroll():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        assertTrue(StageRunSession.begin("持久化冻结", "困难"),
            "persistent settlement begins from an ordinary stage run");
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(),
            "prepare writes the frozen settlement into save ext");
        var state:Object = StageRunSession.testOnlySnapshot();
        var inventory:Object = state.inventory;
        var store:Object = _root._saveExt.stageSettlement;
        var settlementId:String = String(store.pending.settlementId);
        assertTrue(store.v == 1 && store.nextSeq == 2
                && settlementId == "stage.settlement.1",
            "first persisted settlement receives a stable monotonic identity");
        assertTrue(store.pending.manifest.length == 1
                && store.pending.remainingManifest.length == 1
                && store.pending.report.outcome == "victory",
            "pending record freezes manifest, remaining inventory, and report");
        assertTrue(_root.存档系统.dirtyMark === true,
            "ext persistence marks the save dirty without pretending it was flushed");

        _root.关卡可获得奖励品 = [];
        assertTrue(StageRunSession.prepareSettlement(),
            "repeated prepare reuses the already materialized settlement");
        state = StageRunSession.testOnlySnapshot();
        store = _root._saveExt.stageSettlement;
        assertTrue(state.inventory === inventory && state.inventory.size() == 1,
            "prepare retry never rerolls or replaces the reward inventory");
        assertTrue(String(store.pending.settlementId) == settlementId
                && store.nextSeq == 2 && store.pending.manifest.length == 1,
            "prepare retry reuses the same id and immutable manifest");
    }

    private static function testDurableReturnReceipt():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        assertTrue(StageRunSession.begin("持久化退场门", "困难"),
            "durable return fixture begins from an ordinary stage run");
        StageRunSession.finish("victory");
        var advanced:Number = 0;
        var ready:Function = function():Boolean {
            advanced++;
            StageRunSession.completeReturnAttempt();
            return true;
        };
        assertTrue(StageRunSession.beginReturnAttempt() && StageRunSession.onReturnBaseStarted(ready)
                && StageRunSession.isReturnSavePending() && advanced == 0 && _archive.count == 1,
            "the command is accepted without advancing before a durable receipt");
        var first:Object = StageRunSession.testOnlySnapshot();
        var inventory:Object = first.inventory;
        var settlementId:String = String(first.settlementId);
        assertTrue(first.returnRequested === false && inventory != null && inventory.size() == 1
                && RewardStashService.pendingOperationId() == settlementId + ".stash"
                && RewardStashStore.ownedQuantity(RewardStashService.committedFeature(), REWARD) == 0,
            "pending save preserves the exact prepared reward and held candidate");
        StageRunSession.completeReturnAttempt();
        assertTrue(!StageRunSession.beginReturnAttempt() && !StageRunSession.onReturnBaseStarted(ready)
                && !StageRunSession.failReturnAttempt("transition_failed") && StageRunSession.isReturnSavePending(),
            "duplicate intent and stale completion cannot release the pending save");
        _root.关卡可获得奖励品 = [];
        ArchiveFixture.loseReply(_archive);
        assertTrue(advanced == 0 && StageRunSession.isReturnSavePending()
                && _archive.count == 1 && _archive.sm._active.phase == "unknown",
            "a lost response retains a single unresolved operation without a second capture");
        assertTrue(ArchiveFixture.complete(_archive, "confirmed") && advanced == 1
                && _archive.queries == 1 && _archive.count == 1 && _archive.packs == 1,
            "matching status advances exactly once without resubmitting the settlement");
        var second:Object = StageRunSession.testOnlySnapshot();
        assertTrue(second.returnRequested === true && !StageRunSession.isReturnSavePending()
                && second.inventory == null && inventory.size() == 1
                && String(second.settlementId) == settlementId
                && ownedRewardTotal(REWARD) == 1
                && RewardStashStore.ownedQuantity(RewardStashService.peek(),REWARD) == 0,
            "durable resolution reuses one settlement id and reward object without rerolling");
    }

    private static function testReturnReceiptIsolation():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        StageRunSession.begin("回执隔离", "修罗");
        StageRunSession.claimVictoryCompletion();
        var advanced:Number = 0;
        var ready:Function = function():Boolean {
            advanced++;
            StageRunSession.completeReturnAttempt();
            return true;
        };
        assertTrue(StageRunSession.beginReturnAttempt() && StageRunSession.onReturnBaseStarted(ready),
            "victory admits one candidate");
        var before:Object = StageRunSession.testOnlySnapshot();
        var stage:Object = StageRunSession;
        var old:Object = stage._returnAttempt;
        var proof:Object = {operationId:old.operationId, slot:old.slot, saveId:old.saveId, attempt:2};
        stage.stashDone("confirmed", proof, old);
        assertTrue(advanced == 0 && StageRunSession.isReturnSavePending()
                && StageRunSession.testOnlySnapshot().settlement == "prepared",
            "a different attempt cannot complete this return");
        assertTrue(ArchiveFixture.complete(_archive, "not_committed")
                && advanced == 0 && StageRunSession.canRetryReturnBase()
                && !StageClearHistory.snapshot("回执隔离").cleared
                && _root._saveExt.stageAdmissionPending["stage:回执隔离"] != null
                && ownedRewardTotal(REWARD) == 0,
            "denied receipt restores player items and the pending first clear");
        var rollback:Object = StageRunSession.testOnlySnapshot();
        assertTrue(rollback.inventory === before.inventory && rollback.report === before.report
                && rollback.settlementId === before.settlementId && rollback.returnRequested === false,
            "rejection keeps the prepared inventory, report and settlement identity");
        _root.关卡可获得奖励品 = [];
        assertTrue(StageRunSession.beginReturnAttempt() && StageRunSession.onReturnBaseStarted(ready)
                && _archive.count == 2 && _archive.last.operationId === old.operationId,
            "explicit retry reuses the same frozen settlement");
        proof.attempt = 1;
        stage.stashDone("confirmed", proof, old);
        assertTrue(advanced == 0 && StageRunSession.isReturnSavePending() && !StageRunSession.isCurrentRewardStashed(),
            "a stale observer for the same operation cannot advance the retry");
        _root.gameworld.__stageReturnWorldIdentity = {};
        assertTrue(ArchiveFixture.complete(_archive, "confirmed") && advanced == 0
                && !StageRunSession.isReturnSavePending() && StageRunSession.isCurrentRewardStashed()
                && StageClearHistory.snapshot("回执隔离").cleared && ownedRewardTotal(REWARD) == 1,
            "same clip with a new scene identity receives no stale navigation on commit");
    }

    private static function testPersistedSettlementProgressAndRestartRestore():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1], [REWARD, 1, 1]];
        StageRunSession.begin("重启恢复", "挑战");
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(),
            "restart fixture persists two exact reward slots");
        var state:Object = StageRunSession.testOnlySnapshot();
        var settlementId:String = String(state.settlementId);
        var remaining:ArrayInventory = state.inventory;
        remaining.remove(0);
        var receipt:Object = {
            kind:"claim", fingerprint:"loot_to_player|bag|slot.0",
            authorityRevision:3
        };
        var progress:Object = StageRunSession.recordSettlementProgress(
            settlementId, "claim.restart.1", remaining, receipt);
        assertTrue(progress.success === true && progress.duplicate === false
                && progress.remainingCount == 1,
            "claim progress stores exact remaining inventory and first receipt");
        var duplicate:Object = StageRunSession.recordSettlementProgress(
            settlementId, "claim.restart.1", remaining, receipt);
        assertTrue(duplicate.success === true && duplicate.duplicate === true,
            "same operation id and result is an idempotent persistence success");
        var stagnant:Object = StageRunSession.recordSettlementProgress(
            settlementId, "claim.restart.stagnant", remaining, {
                kind:"claim", fingerprint:"loot_to_player|bag|slot.1",
                authorityRevision:4
            });
        assertEquals("invalid_remaining_inventory", stagnant.error,
            "a new claim receipt cannot persist without removing exactly one current reward");
        var persistedReceipt:Object = StageRunSession.getPersistedSettlementReceipt(
            settlementId, "claim.restart.1");
        var allReceipts:Object = StageRunSession.getPersistedSettlementReceipts(settlementId);
        assertTrue(persistedReceipt.success === true && persistedReceipt.found === true
                && persistedReceipt.receipt.authorityRevision == 3
                && persistedReceipt.receipt.remainingCount == 1
                && allReceipts.success === true && allReceipts.receipts.length == 1
                && allReceipts.originalCount == 2 && allReceipts.remainingCount == 1
                && allReceipts.receipts[0].operationId == "claim.restart.1",
            "persisted receipt can seed claim idempotency after process restart");

        remaining.remove(1);
        var conflict:Object = StageRunSession.recordSettlementProgress(
            settlementId, "claim.restart.1", remaining, receipt);
        assertEquals("operation_conflict", conflict.error,
            "same operation id cannot be rebound to a different remaining manifest");

        StageRunSession.resetForRestart();
        var restored:Object = StageRunSession.restorePendingSettlement();
        state = StageRunSession.testOnlySnapshot();
        assertTrue(restored.success === true && restored.restored === true
                && restored.remainingCount == 1 && restored.receiptCount == 1,
            "restart restores one exact pending reward and its receipt journal");
        assertTrue(state.inventory.size() == 1 && state.inventory.getItem(0) == null
                && state.inventory.getItem(1).name == REWARD,
            "remaining manifest rebuilds BaseItem objects at their original physical slots");
        assertTrue(state.report.outcome == "victory" && state.outcome == "victory"
                && state.settlement == "rewards_pending"
                && state.returnRequested === true,
            "restart restores report/run authority as a resumable base settlement");
        assertFalse(StageRunSession.canStartStage(),
            "restored pending settlement blocks a new stage overwrite");
        var secondRestore:Object = StageRunSession.restorePendingSettlement();
        assertTrue(secondRestore.success === true && secondRestore.duplicate === true,
            "duplicate restore preserves the existing in-memory authority");
    }

    private static function testPersistedSettlementVersionsFailClosed():Void {
        resetWorld(0);
        var future:Object = {v:2, nextSeq:1, pending:{future:true}};
        _root._saveExt.stageSettlement = future;
        var restored:Object = StageRunSession.restorePendingSettlement();
        assertEquals("future_settlement_store_version", restored.error,
            "future settlement schema fails closed under an older runtime");
        assertTrue(StageRunSession.hasPersistedSettlementPending(),
            "unknown future settlement authority remains an admission blocker");
        assertFalse(StageRunSession.begin("禁止覆盖未来档", "简单"),
            "future pending schema cannot be overwritten by a new run");
        assertTrue(_root._saveExt.stageSettlement === future,
            "future store is preserved byte-structure-wise instead of downgraded");

        StageRunSession.testOnlyReset();
        var malformed:Object = {v:1, nextSeq:1, pending:{v:1}};
        _root._saveExt.stageSettlement = malformed;
        restored = StageRunSession.restorePendingSettlement();
        assertEquals("malformed_persisted_settlement", restored.error,
            "malformed current-version pending record fails closed");
        assertTrue(StageRunSession.hasPersistedSettlementPending(),
            "malformed pending record still blocks destructive overwrite");
        assertFalse(StageRunSession.begin("禁止覆盖畸形档", "简单"),
            "malformed pending record closes stage admission");
        assertTrue(_root._saveExt.stageSettlement === malformed,
            "malformed store remains untouched for diagnosis and recovery");
    }

    private static function roundTripSnapshot(data:Object):Object {
        var parser:JSON = new JSON(false);
        return parser.parse(ArchiveCommitWire.encodeSnapshot(data));
    }

    private static function testStageSettlementWireShape():Void {
        resetWorld(0);
        // Host SaveMigrator 修复历史 AMF0。这里验证其标准 wire 形状在接收端保真。
        var mydata:Object = makeShapeRepairMydata();
        mydata.ext.stageSettlement = {v:1, nextSeq:2, pending:{
            v:1, settlementId:"stage.settlement.1", runId:"run.amf0.empty.arrays",
            runRevision:1, state:"prepared", outcome:"retreat", life:"alive",
            capacity:8,
            report:{v:1, runId:"run.amf0.empty.arrays", stageName:"空奖励撤退关",
                difficulty:"简单", outcome:"retreat", activeFrames:0, totalKills:0,
                omittedKillTypes:0, totalItemGains:0, totalItemLosses:0,
                omittedItemFlowTypes:0, rewardRollOmissions:0,
                kills:[], itemFlows:[]},
            manifest:[], remainingManifest:[], remainingCount:0,
            receipts:[], deliverAfterSettlement:false}};
        mydata = roundTripSnapshot(mydata);
        var repaired:Object = mydata.ext.stageSettlement.pending;
        assertTrue(repaired.manifest instanceof Array
                && repaired.remainingManifest instanceof Array
                && repaired.receipts instanceof Array
                && repaired.report.kills instanceof Array
                && repaired.report.itemFlows instanceof Array,
            "Host 归一化的结算数组经 JSON 传输仍为数组");
        assertTrue(repaired.manifest.length == 0 && repaired.receipts.length == 0
                && repaired.report.kills.length == 0
                && repaired.report.itemFlows.length == 0,
            "空数组往返不捏造任何结算内容");

        // 修复后的持久态在生产读档路径上可解码、可恢复、可正常收敛。
        _root._saveExt.stageSettlement = mydata.ext.stageSettlement;
        var restored:Object = StageRunSession.restorePendingSettlement();
        assertTrue(restored.success === true && restored.restored === true
                && restored.remainingCount == 0 && restored.receiptCount == 0,
            "修复后的零奖励结算在重启恢复路径上成功 decode 并恢复");
        StageRunSession.onSettlementState("CONSUMED", 0);
        var store:Object = _root._saveExt.stageSettlement;
        assertTrue(store.pending == null
                && store.lastTerminal.settlementId == "stage.settlement.1"
                && store.lastTerminal.terminalState == "claimed",
            "恢复后的零奖励结算可写入终态 marker 并释放 pending");
        assertTrue(StageRunSession.begin("修复后开新关", "简单"),
            "终态收敛后新关卡准入恢复，软锁解除");

        // 带键的非数组必须原样保留，解码时拒绝。
        StageRunSession.testOnlyReset();
        var corrupt:Object = makeShapeRepairMydata();
        corrupt.ext.stageSettlement = {v:1, nextSeq:2, pending:{
            v:1, settlementId:"stage.settlement.1", runId:"run.amf0.corrupt",
            runRevision:1, state:"prepared", outcome:"retreat", life:"alive",
            capacity:8,
            report:{v:1, runId:"run.amf0.corrupt", stageName:"真损坏关",
                difficulty:"简单", outcome:"retreat", activeFrames:0, totalKills:0,
                omittedKillTypes:0, totalItemGains:0, totalItemLosses:0,
                omittedItemFlowTypes:0, rewardRollOmissions:0,
                kills:{ghost:1}, itemFlows:[]},
            manifest:{slot:0}, remainingManifest:[], remainingCount:0,
            receipts:[], deliverAfterSettlement:false}};
        corrupt = roundTripSnapshot(corrupt);
        var corruptPending:Object = corrupt.ext.stageSettlement.pending;
        assertTrue(!(corruptPending.manifest instanceof Array)
                && corruptPending.manifest.slot == 0
                && !(corruptPending.report.kills instanceof Array)
                && corruptPending.report.kills.ghost == 1,
            "带键非数组不被形状修复吞掉，原文保留供诊断");
        _root._saveExt.stageSettlement = corrupt.ext.stageSettlement;
        var corruptRestore:Object = StageRunSession.restorePendingSettlement();
        assertEquals("malformed_persisted_settlement", corruptRestore.error,
            "真损坏结算仍 fail closed 并报畸形");
        assertTrue(StageRunSession.hasPersistedSettlementPending()
                && !StageRunSession.canStartStage(),
            "真损坏结算继续阻止新关卡覆盖，保留诊断现场");
    }

    private static function testTaskAndPetEmptyArrayShapeRepair():Void {
        resetWorld(0);
        // AMF0 现场：无进行中任务、五个宠物槽全空 → tasks_to_do 与内层槽
        // 全部被磨成空对象 {} 落盘。
        var mydata:Object = makeShapeRepairMydata();
        mydata.tasks.tasks_to_do = {};
        mydata.pets.宠物信息 = [{}, {}, {}, {}, {}];
        var changed:Boolean = SaveSnapshotSchema.normalizeTaskAndPetShapes(mydata);
        assertTrue(changed === true
                && mydata.tasks.tasks_to_do instanceof Array
                && mydata.tasks.tasks_to_do.length == 0,
            "normalizeTaskAndPetShapes 把被磨成空对象的 tasks_to_do 修复回空数组");
        var info:Object = mydata.pets.宠物信息;
        var slotsOk:Boolean = info instanceof Array && info.length == 5;
        for (var i:Number = 0; i < 5; i++) {
            if (!(info[i] instanceof Array) || info[i].length != 0) slotsOk = false;
        }
        assertTrue(slotsOk,
            "normalizeTaskAndPetShapes 把宠物信息五个被磨成空对象的内层空槽修复回 []");
        // 修复后的形状经受得住消费方操作：push/splice 与空槽判定不再静默失败。
        mydata.tasks.tasks_to_do.push({id:"shape.repair.task"});
        mydata.tasks.tasks_to_do.splice(0, 1);
        assertTrue(mydata.tasks.tasks_to_do.length == 0,
            "修复后的 tasks_to_do 上 push/splice 正常生效");
        var emptyCount:Number = 0;
        for (var s:Number = 0; s < info.length; s++) {
            if (info[s] == undefined || info[s].length == 0) emptyCount++;
        }
        assertEquals(5, emptyCount,
            "修复后的宠物内层槽按 length==0 全部判为空槽");
        var image:Object = roundTripSnapshot(mydata);
        assertTrue(image.tasks.tasks_to_do instanceof Array
                && image.pets.宠物信息 instanceof Array && image.pets.宠物信息[0] instanceof Array
                && image.tasks.task_chains_progress.主线 === 0,
            "完整快照保留任务、宠物空槽和主线进度");
        // 既有任务与带键占用槽不被修复触碰。
        var occupied:Object = makeShapeRepairMydata();
        occupied.tasks.tasks_to_do = [{id:"keep.me"}];
        occupied.pets.宠物信息 = [["战宠甲"], {}, ["战宠乙"], {}, {}];
        SaveSnapshotSchema.normalizeTaskAndPetShapes(occupied);
        assertTrue(occupied.tasks.tasks_to_do.length == 1
                && occupied.tasks.tasks_to_do[0].id == "keep.me"
                && occupied.pets.宠物信息[0][0] == "战宠甲"
                && occupied.pets.宠物信息[2][0] == "战宠乙"
                && occupied.pets.宠物信息[1] instanceof Array
                && occupied.pets.宠物信息[1].length == 0,
            "占用槽与既有任务原样保留，仅空槽 {} 被修复");
    }

    private static function testPersistedSettlementTerminalCleanup():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        StageRunSession.begin("终态清理一", "简单");
        StageRunSession.finish("victory");
        attemptReturn(true);
        var settlementId:String = String(StageRunSession.testOnlySnapshot().settlementId);
        var cleared:Object = StageRunSession.clearPersistedSettlement(
            settlementId, "stashed", {
                operationId:"close.terminal.1", kind:"close",
                fingerprint:"close|consume", authorityRevision:5
            });
        var store:Object = _root._saveExt.stageSettlement;
        assertTrue(cleared.success === true && cleared.duplicate === true,
            "late terminal cleanup recognizes an already stashed source");
        assertTrue(store.pending == null && store.lastTerminal.settlementId == settlementId
                && store.lastTerminal.terminalState == "stashed"
                && ownedRewardTotal(REWARD) == 1
                && RewardStashStore.ownedQuantity(RewardStashService.peek(),REWARD) == 0,
            "terminal marker preserves stash finality and its single asset owner");
        var duplicate:Object = StageRunSession.clearPersistedSettlement(
            settlementId, "stashed", null);
        assertTrue(duplicate.success === true && duplicate.duplicate === true,
            "repeated terminal cleanup is idempotent after pending removal");
        var conflict:Object = StageRunSession.clearPersistedSettlement(
            settlementId, "abandoned", null);
        assertFalse(conflict.success,
            "a cleared settlement cannot be relabeled with a conflicting terminal state");

        StageRunSession.onSettlementState("CONSUMED", 0);
        assertTrue(StageRunSession.begin("终态清理二", "简单"),
            "terminal in-memory and persisted cleanup reopen stage admission");
        StageRunSession.finish("victory");
        assertTrue(StageRunSession.prepareSettlement(),
            "next stage can persist a new settlement after terminal cleanup");
        assertEquals("stage.settlement.2",
            StageRunSession.testOnlySnapshot().settlementId,
            "terminal cleanup retains the monotonic sequence for the next settlement");
    }

    /** 确定失败的暂存保存必须回滚候选且原样保留 pending 权威，并留有界诊断。 */
    private static function testStashSaveFailurePreservesAuthority():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        StageRunSession._captureSettlementDiagForTest();
        // 真正的 not_committed 必须发生在 SO 曝露之前；flush=false 已属于 unknown。
        var saveWriter:Object = SaveManager.getInstance();
        var originalPack:Function = saveWriter.packGameState;
        saveWriter.packGameState = function() { throw new Error("stage_stash_pack_failed"); };
        assertTrue(StageRunSession.begin("存盘失败保权", "困难"),
            "failed-save fixture begins an ordinary stage run");
        StageRunSession.finish("victory");
        try {
            assertFalse(attemptReturn(false),
                "unexposed pack failure still denies the return transition");
        } finally {
            saveWriter.packGameState = originalPack;
        }
        var state:Object = StageRunSession.testOnlySnapshot();
        var settlementId:String = String(state.settlementId);
        assertEquals("prepared", state.settlement,
            "failed save keeps the run in prepared settlement authority");
        assertEquals("save_failed", state.returnFailure,
            "failed save records a retryable return failure instead of a silent drop");
        assertTrue(state.canRetryReturn === true,
            "failed save keeps the return path retryable");
        var store:Object = _root._saveExt.stageSettlement;
        assertTrue(store != null && store.pending != null
                && String(store.pending.settlementId) == settlementId,
            "not_committed rollback restores the exact persisted pending record");
        assertTrue(StageRunSession.hasPersistedSettlementPending(),
            "not_committed keeps persisted settlement authority");
        assertTrue((RewardStashService.committedFeature() == null
                || RewardStashStore.ownedQuantity(
                    RewardStashService.committedFeature(), REWARD) == 0)
                && ownedRewardTotal(REWARD) == 0,
            "not_committed exposes no stashed or inventory stock");
        assertEquals("", RewardStashService.pendingOperationId(),
            "not_committed releases the reward commit lock");
        assertTrue(findDiagLine(StageRunSession._getSettlementDiagForTest(),
                "result=not_committed") != "",
            "stash not_committed produces a bounded diagnostic record");

        assertTrue(attemptReturn(true),
            "return retry succeeds once the durable save reports true");
        assertEquals(settlementId, String(StageRunSession.testOnlySnapshot().settlementId),
            "successful retry reuses the same settlement identity without reroll");
        StageRunSession._resetSettlementDiagForTest();
    }

    /** 物理结果未知的暂存保存必须保持候选 pending，且只能由显式 resolve 收敛。 */
    private static function testStashSaveUnknownPreservesAuthority():Void {
        resetWorld(0);
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        StageRunSession._captureSettlementDiagForTest();
        StageRunSession.begin("存盘未知保权", "困难");
        StageRunSession.finish("victory");
        var advanced:Number = 0;
        var accepted:Boolean = StageRunSession.beginReturnAttempt() && StageRunSession.onReturnBaseStarted(function():Boolean {
            advanced++;
            return StageRunSession.failReturnAttempt("transition_failed");
        });
        ArchiveFixture.loseReply(_archive);
        assertTrue(accepted && advanced == 0 && StageRunSession.isReturnSavePending(),
            "unknown stash save retains the admitted intent without transition");
        var settlementId:String = String(StageRunSession.testOnlySnapshot().settlementId);
        var operationId:String = settlementId + ".stash";
        assertEquals(operationId, RewardStashService.pendingOperationId(),
            "unknown save keeps the same reward commit candidate pending");
        assertEquals("prepared", StageRunSession.testOnlySnapshot().settlement,
            "unknown save keeps the in-memory run under settlement authority");
        assertFalse(StageRunSession.hasPersistedSettlementPending(),
            "unknown save parks the pending record inside the held candidate image");
        assertTrue(RewardStashService.committedFeature() == null
                || RewardStashStore.ownedQuantity(
                    RewardStashService.committedFeature(), REWARD) == 0,
            "unknown save exposes only previously committed stock");
        var snap:Object = StageRunSession.getSettlementDiagnostics();
        assertEquals(operationId, snap.rewardCommit,
            "read-only diagnostics expose the held reward commit owner");
        assertEquals("stage_run_active", snap.exitBlockReason,
            "unknown save leaves the active run as the truthful exit blocker");
        assertTrue(findDiagLine(StageRunSession._getSettlementDiagForTest(), "result=pending") != ""
                && SaveManager.getInstance().saveStatus().phase == "unknown",
            "the stage records a pending request and the save owner reports unknown");

        // 保存未决时死亡。确认后返回已接管，迟到的死亡通知不能再改变原关卡的生死状态。
        StageRunSession.onHeroDeath();
        assertTrue(ArchiveFixture.complete(_archive, "confirmed")
                && _archive.queries == 1 && _archive.count == 1 && advanced == 1,
            "matching status advances the held return without a new domain write");
        assertTrue(StageRunSession.isCurrentRewardStashed(),
            "committed candidate releases the run to stashed terminal state");
        assertEquals("", RewardStashService.pendingOperationId(),
            "resolved candidate releases the reward commit lock");
        assertTrue(ownedRewardTotal(REWARD) == 1
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), REWARD) == 0,
            "resolved candidate lands the exact reward in backpack");
        // 转场失败后只允许重试原返回。即使持有复活币，也不能再授权复活。
        var previousServer:Object = _root.server;
        var stageType:Object = StageRunSession;
        var previousVersion:Number = stageType._projectionVersion;
        var previousSocket = stageType._stageHubSocket;
        var previousCombat = _root.当前为战斗地图;
        var projected:Object;
        try {
            _root.当前为战斗地图 = true;
            _root.server = {isSocketConnected:true, sendTaskToNode:function(task:String, data:Object):Void {
                if (task == "stage_outcome") projected = data;
            }};
            _root.收集品栏.材料.add(REVIVE, 1);
            var hero:MovieClip = installHero("success");
            _root.gameCommands.stageOutcomeSync({task:"cmd", action:"stageOutcomeSync", v:5});
            StageRunSession.onHeroDeath();
            assertTrue(projected.life == "dead" && projected.settlement == "stashed"
                    && projected.returnFailure == "transition_failed" && projected.canReturnBase === true
                    && projected.reviveCoins > 0 && projected.reviveAllowed === false,
                "resolved pending stash projects a retry without authorizing a second transaction");
            assertTrue(!StageRunSession.canRequestRevive() && !StageRunSession.requestReviveLocal("settings_recovery").success
                    && hero.hp == 0 && ItemUtil.getTotal(REVIVE) == 1,
                "resolved pending stash blocks paid revival without losing the coin");
            trace("[CFN555] resolved stash pending=" + RewardStashService.pendingOperationId()
                + " allowed=" + projected.reviveAllowed + " failure=" + projected.returnFailure
                + " retry=" + projected.canReturnBase + " owned=" + ownedRewardTotal(REWARD));
        } finally {
            stageType._projectionVersion = previousVersion;
            stageType._stageHubSocket = previousSocket;
            _root.server = previousServer;
            _root.当前为战斗地图 = previousCombat;
        }
        assertTrue(attemptReturn(true),
            "a failed transition retries after confirmation without a new settlement");

        // pending 恢复 + 候选仍持有：地图 pending 细节必须如实报 save_unknown。
        StageRunSession.testOnlyReset();
        _root._saveExt.stageSettlement = {v:1, nextSeq:9, pending:{
            v:1, settlementId:"stage.settlement.8", runId:"run.held.commit",
            runRevision:1, state:"prepared", outcome:"retreat", life:"alive",
            capacity:8,
            report:{v:1, runId:"run.held.commit", stageName:"持有候选关",
                difficulty:"简单", outcome:"retreat", activeFrames:0, totalKills:0,
                omittedKillTypes:0, totalItemGains:0, totalItemLosses:0,
                omittedItemFlowTypes:0, rewardRollOmissions:0,
                kills:[], itemFlows:[]},
            manifest:[], remainingManifest:[], remainingCount:0,
            receipts:[], deliverAfterSettlement:false}};
        var sm:SaveManager = SaveManager.getInstance();
        assertTrue(sm.beginRewardCommit("diag.held.1", null, null),
            "fixture holds a reward commit candidate over a live pending record");
        assertTrue(StageRunSession.restorePendingSettlement().restored === true,
            "pending record restores while the commit is held");
        var pendingState:Object = StageRunSession.getMapReturnBaseState();
        assertEquals("settlement_pending", pendingState.mode,
            "restored pending keeps the map in settlement_pending mode");
        assertEquals("save_unknown", pendingState.settlementDetail,
            "pending detail reports the unconfirmed save truthfully");
        assertTrue(sm.cancelRewardCommit("diag.held.1"),
            "fixture releases the held candidate");
        StageRunSession._resetSettlementDiagForTest();
    }

    /** 暂存已落盘后报告打开失败不得撤销物资、不得重堵场景出口。 */
    private static function testStashedReportFailureKeepsExitEligible():Void {
        resetWorld(0);
        assertFalse(StageRunSession.hasUnpresentedSettlementReport(),
            "fresh scene has no report waiting ahead of tutorials");
        _root.关卡可获得奖励品 = [[REWARD, 1, 1]];
        StageRunSession._captureSettlementDiagForTest();
        StageRunSession.begin("报告失败不堵门", "困难");
        StageRunSession.finish("victory");
        assertTrue(attemptReturn(true),
            "return commits the stash save before arrival");
        assertTrue(StageRunSession.isCurrentRewardStashed(),
            "stash is durable before the report attempt");
        assertTrue(StageRunSession.hasUnpresentedSettlementReport(),
            "durable stash still reserves the first report before optional tutorials");
        var occupied:Object = LootContainerService.beginStageSettlement(
            new ArrayInventory(null, 8), StageRunSession.testOnlySnapshot().report);
        assertTrue(occupied != null && occupied.success === true,
            "fixture occupies loot authority so the stashed report cannot open");
        _root.当前为战斗地图 = false;
        StageRunSession.onSceneReady();
        var state:Object = StageRunSession.testOnlySnapshot();
        assertEquals("stashed", state.settlement,
            "report failure keeps the stashed terminal settlement");
        assertFalse(state.settlementStarted === true,
            "report failure does not mark the settlement as started");
        assertTrue(StageRunSession.hasUnpresentedSettlementReport(),
            "report admission failure does not release tutorial priority");
        assertEquals("", StageRunSession.getSceneExitBlockReason(),
            "saved stash keeps scene exit eligible when the report fails");
        assertTrue(StageRunSession.canNavigateAwayFromStage(),
            "saved stash does not re-block scene navigation after report failure");
        assertTrue(findDiagLine(StageRunSession._getSettlementDiagForTest(),
                "report result=begin_failed") != "",
            "post-stash report failure produces a bounded production diagnostic");
        StageRunSession._resetSettlementDiagForTest();
    }

    /** 旧 AMF0 partial/零奖励记录迁移后恢复，诊断行携带有界身份与精确计数。 */

    /** 诊断通道本身：连续重复折叠、总量封顶、只读查询零突变。 */
    private static function testSettlementDiagnosticsBounded():Void {
        resetWorld(0);
        StageRunSession._resetSettlementDiagForTest();
        StageRunSession._captureSettlementDiagForTest();
        StageRunSession.emitDiagnosticsSnapshot();
        StageRunSession.emitDiagnosticsSnapshot();
        StageRunSession.emitDiagnosticsSnapshot();
        var diag:Array = StageRunSession._getSettlementDiagForTest();
        assertEquals(1, diag.length,
            "identical diagnostic lines collapse into one record");
        StageRunSession.restorePendingSettlement();
        diag = StageRunSession._getSettlementDiagForTest();
        assertTrue(diag.length == 2
                && findDiagLine(diag, "suppressed=2") != "",
            "collapsed repeats surface as an explicit suppressed count");
        for (var i:Number = 0; i < 80; i++) {
            _root._saveExt.stageSettlement = {v:1, nextSeq:1,
                pending:{v:1, settlementId:"bad." + i}};
            StageRunSession.restorePendingSettlement();
        }
        diag = StageRunSession._getSettlementDiagForTest();
        assertTrue(diag.length <= 64,
            "diagnostic channel hard-caps process output regardless of spam");
        assertTrue(_root._saveExt.stageSettlement.pending.settlementId == "bad.79",
            "capped diagnostics leave the malformed record preserved");
        StageRunSession._resetSettlementDiagForTest();
    }

    private static function findDiagLine(diag:Array, marker:String):String {
        if (diag == null) return "";
        for (var i:Number = 0; i < diag.length; i++) {
            if (String(diag[i]).indexOf(marker) >= 0) return String(diag[i]);
        }
        return "";
    }

    private static function testHostIntentRevisionAndIdempotency():Void {
        resetWorld(2);
        installHero("success");
        StageRunSession.install();
        StageRunSession.begin("意图栅栏", "困难");
        StageRunSession.onHeroDeath();
        var before:Object = StageRunSession.testOnlySnapshot();
        var intent:Object = {
            task:"cmd", action:"stageOutcomeAction", v:1,
            runId:String(before.runId), expectedRevision:Number(before.revision),
            intent:"revive", intentId:"host.focused.1"
        };
        _root.gameCommands.stageOutcomeAction(intent);
        assertEquals("alive", StageRunSession.testOnlySnapshot().life,
            "exact host intent reaches the shared revive path");
        assertEquals(1, ItemUtil.getTotal(REVIVE), "exact host intent spends one coin");
        _root.gameCommands.stageOutcomeAction(intent);
        assertEquals(1, ItemUtil.getTotal(REVIVE), "duplicate intent id cannot replay a spend");
        var stale:Object = {
            task:"cmd", action:"stageOutcomeAction", v:1,
            runId:String(before.runId), expectedRevision:Number(before.revision),
            intent:"revive", intentId:"host.focused.2"
        };
        _root.gameCommands.stageOutcomeAction(stale);
        assertEquals(1, ItemUtil.getTotal(REVIVE), "new id with stale revision is also zero-write");
    }

    private static function testFocusInputSamplingIsBounded():Void {
        resetWorld(0);
        var lines:Array = [];
        _root.server = {isSocketConnected:true, sendServerMessage:function(line:String):Void { lines.push(line); }};
        _root.gameCommands.stageOutcomeObserve({task:"cmd", action:"stageOutcomeObserve", v:2,
            session:"focus.input.fixture", mode:"rolling"});
        var observer:Object = StageRunSession;
        observer._focusInputAt = -1000;
        var unit:Object = {_name:"input.fixture", 上键:87, 上行:true, hp:100, _x:3, Z轴坐标:4};
        StageRunSession.observeInputState(unit, 4);
        assertTrue(String(lines[lines.length - 1]).indexOf("directionMask=4 upIntent=true") >= 0,
            "input observation binds sampled mask and movement intent");
        var count:Number = lines.length;
        StageRunSession.observeInputState(unit, 4);
        assertEquals(count, lines.length, "input observations are rate bounded");
        assertTrue(unit.上行 && unit.hp == 100, "input observations never mutate unit state");
        observer._focusInputAt = -1000;
        StageRunSession.observeInputState(null, -1);
        assertTrue(String(lines[lines.length - 1]).indexOf("heroPresent=false") >= 0
                && String(lines[lines.length - 1]).indexOf("directionMask=-1") >= 0,
            "missing controller is explicit");
        observer._focusSession = "";
    }

    private static function testFocusObservationIsBoundedAndNonAuthoritative():Void {
        resetWorld(0);
        StageRunSession.begin("焦点观察", "简单");
        StageRunSession.finish("victory");
        var before:Object = StageRunSession.testOnlySnapshot();
        var lines:Array = [];
        var calls:Number = 0;
        var sink:Function = function(message:String):Void { lines.push(message); };
        _root.server = {isSocketConnected:true, sendServerMessage:sink,
            sendTaskToNode:function():Boolean { return true; }};
        var command:Object = {task:"cmd", action:"stageOutcomeAction", v:1,
            runId:String(before.runId), expectedRevision:Number(before.revision),
            intent:"return_base", intentId:"host.observation.1"};
        _root.gameCommands.stageOutcomeAction({});
        assertEquals(0, lines.length, "focus observation defaults off");
        _root.gameCommands.stageOutcomeObserve({task:"cmd", action:"stageOutcomeObserve",
            v:1, session:"bad", extra:true});
        _root.gameCommands.stageOutcomeAction({});
        assertEquals(0, lines.length, "observation configuration rejects extra keys");
        var configure:Object = {task:"cmd", action:"stageOutcomeObserve", v:1, session:"focus.fixture"};
        _root.gameCommands.stageOutcomeObserve(configure);
        assertTrue(lines.length == 1 && String(lines[0]).indexOf("observe_ready") >= 0,
            "AS2 explicitly acknowledges a diagnostic session");
        _root.返回基地 = function():Boolean { calls++; return false; };
        _root.gameCommands.stageOutcomeAction(command);
        assertEquals(1, calls, "observation leaves one business dispatch");
        assertTrue(lines.join(";").indexOf("event=action_local_result intentId=host.observation.1 detail=return_base_failed") >= 0,
            "local rejection is correlated to existing intent id");
        _root.gameCommands.stageOutcomeAction(command);
        assertEquals(1, calls, "diagnostics do not replay duplicate business intent");
        command.intentId = "host.observation.extra";
        command.gestureId = "forbidden";
        _root.gameCommands.stageOutcomeAction(command);
        delete command.gestureId;
        assertEquals(1, calls, "stageOutcomeAction still rejects diagnostic envelope fields");
        command.expectedRevision = Number(before.revision) + 100;
        _root.gameCommands.stageOutcomeAction(command);
        assertTrue(lines.join(";").indexOf("detail=revision_mismatch") >= 0 && calls == 1,
            "stale revision remains zero write with a rejection reason");
        command.expectedRevision = Number(before.revision);
        command.intentId = "host.observation.sink-failure";
        _root.server.sendServerMessage = function():Void { throw new Error("diagnostic_sink_failure"); };
        _root.gameCommands.stageOutcomeAction(command);
        assertEquals(2, calls, "diagnostic sink failure cannot interrupt the business handler");
        _root.server.sendServerMessage = sink;
        _root.返回基地 = function():Boolean {
            calls++;
            if (!StageRunSessionTest.attemptReturn(true)) return false;
            StageRunSession.onSceneReady();
            return true;
        };
        command.intentId = "host.observation.transition";
        _root.gameCommands.stageOutcomeAction(command);
        var text:String = lines.join(";");
        assertTrue(text.indexOf("event=return_gate intentId=host.observation.transition detail=durable") >= 0
                && text.indexOf("event=scene_ready_enter intentId=host.observation.transition") >= 0
                && text.indexOf("event=scene_ready_enter") < text.lastIndexOf("event=action_local_result"),
            "scene correlation is fixed before returning from transition dispatch");
        for (var i:Number = 0; i < 600; i++) _root.gameCommands.stageOutcomeAction({});
        // 两条投递给 throwing sink 的记录同样消耗预算。
        assertEquals(510, lines.length, "AS2 observation budget includes failed sink delivery and is bounded");
        _root.gameCommands.stageOutcomeObserve(configure);
        _root.gameCommands.stageOutcomeAction({});
        assertEquals(510, lines.length, "duplicate diagnostic configuration cannot rearm the budget");

        var observer:Object = StageRunSession;
        var oldSession:String = observer._focusSession;
        var oldUntil:Number = observer._focusUntil;
        var oldCount:Number = observer._focusCount;
        var baseCount:Number = lines.length;
        _root.gameCommands.stageOutcomeObserve({task:"cmd", action:"stageOutcomeObserve",
            v:2, session:"focus.rolling.invalid", mode:"unknown"});
        assertEquals(baseCount, lines.length, "rolling observation rejects unknown mode");
        var rolling:Object = {task:"cmd", action:"stageOutcomeObserve", v:2,
            session:"focus.rolling.fixture", mode:"rolling"};
        _root.gameCommands.stageOutcomeObserve(rolling);
        assertTrue(String(lines[lines.length - 1]).indexOf("detail=rolling_host_retention") >= 0,
            "rolling observation acknowledges host-owned retention");
        observer._focusUntil = -1;
        for (var rollingIndex:Number = 0; rollingIndex < 600; rollingIndex++) _root.gameCommands.stageOutcomeAction({});
        assertEquals(baseCount + 601, lines.length, "rolling observation survives 512 events and expired legacy deadline");
        assertEquals(3, calls, "rolling observation still cannot issue business operations");
        _root.gameCommands.stageOutcomeObserve(rolling);
        assertEquals(baseCount + 601, lines.length, "repeated rolling configuration preserves sequence");
        _root.gameCommands.stageOutcomeAction({});
        assertTrue(String(lines[lines.length - 1]).indexOf("seq=602 ") >= 0,
            "rolling AS2 sequence continues without resetting business correlation");
        _root.gameCommands.stageOutcomeObserve({task:"cmd", action:"stageOutcomeObserve",
            v:2, session:"focus.rolling.extra", mode:"rolling", extra:true});
        assertEquals(baseCount + 602, lines.length, "rolling observation rejects extra configuration fields");
        observer._focusSession = oldSession;
        observer._focusUntil = oldUntil;
        observer._focusCount = oldCount;
        observer._focusRolling = false;
    }

    private static function testSoftlockObservationOwnerIsReadOnly():Void {
        resetWorld(0);
        var oldTransition = _root.场景转换中;
        var oldCalibration = _root.斗兽标定模式;
        _root.场景转换中 = false;
        _root.斗兽标定模式 = false;
        _root.当前为战斗地图 = false;
        assertEquals("base_scene", StageRunSession.getObservationOwner(),
            "O1 scene owner names the idle base without mutation");
        _root.场景转换中 = true;
        assertEquals("scene_transition", StageRunSession.getObservationOwner(),
            "O1 scene owner names the existing transition wait");
        _root.场景转换中 = false;
        _root.当前为战斗地图 = true;
        assertEquals("legacy_battle_map", StageRunSession.getObservationOwner(),
            "O1 scene owner names the legacy battle owner");
        _root.当前为战斗地图 = false;
        _root.斗兽标定模式 = true;
        assertEquals("arena_calibration", StageRunSession.getObservationOwner(),
            "O1 scene owner names the calibration owner");
        _root.斗兽标定模式 = false;
        assertTrue(StageRunSession.begin("O1只读场景", "简单"),
            "O1 observation fixture can establish a normal stage owner");
        var before:Object = StageRunSession.testOnlySnapshot();
        assertEquals("stage_run", StageRunSession.getObservationOwner(),
            "O1 scene owner names an active StageRunSession");
        var after:Object = StageRunSession.testOnlySnapshot();
        assertTrue(before.revision === after.revision
                && before.runId === after.runId
                && before.outcome === after.outcome,
            "reading the O1 scene owner leaves the exact run unchanged");
        var oldPause = _root.暂停;
        org.flashNight.arki.pause.PauseManager.install();
        org.flashNight.arki.pause.PauseManager.set(false, "o1-test");
        assertEquals("none",
            org.flashNight.arki.pause.PauseManager.getObservationOwner(),
            "O1 pause owner names an unpaused runtime");
        var observationLease:String =
            org.flashNight.arki.pause.PauseManager.lease(true, "webpanel");
        assertEquals("webpanel",
            org.flashNight.arki.pause.PauseManager.getObservationOwner(),
            "O1 pause owner names the existing Web panel lease without its id");
        var pauseBeforeRead:Boolean = _root.暂停 === true;
        org.flashNight.arki.pause.PauseManager.getObservationOwner();
        assertTrue(pauseBeforeRead === (_root.暂停 === true),
            "reading the O1 pause owner leaves pause state unchanged");
        org.flashNight.arki.pause.PauseManager.releaseLease(observationLease);
        _root.暂停 = oldPause;
        StageRunSession.testOnlyReset();
        _root.场景转换中 = oldTransition;
        _root.斗兽标定模式 = oldCalibration;
    }

    private static var _sceneSnapshots:Array;

    private static function sceneCapture():Void {
        _sceneSnapshots=[];
        _root.server={isSocketConnected:true,sendTaskToNode:function(task:String,payload:Object):Void {
            if(task=="stage_outcome") _sceneSnapshots.push(payload);
        }};
        StageRunSession.install();
        _root.gameCommands.stageOutcomeSync({task:"cmd",action:"stageOutcomeSync",v:4});
    }

    private static function sceneLast():Object { return _sceneSnapshots[_sceneSnapshots.length-1]; }

    private static function sceneIntent(state:Object,id:String,kind:String):Object {
        return {task:"cmd",action:"stageOutcomeAction",v:2,runId:state.runId,
            expectedRevision:state.revision,intent:kind,intentId:id};
    }

    private static function sceneHuofeng(hero:MovieClip):Void {
        _root.控制目标=hero._name;_root.gameworld[_root.控制目标]=hero;
        var slots:Array=org.flashNight.arki.unit.Action.Huofeng.HuofengRules.SLOTS;
        for(var i:Number=0;i<slots.length;i++) {
            hero[slots[i]]={name:"hf-fixture",value:{level:1}};
            hero[slots[i]+"数据"]={setId:"huofeng"};
        }
        hero.__huofeng={isActive:function():Boolean{return true;}};
        org.flashNight.arki.unit.Action.Huofeng.HuofengRunState.reconcileEquipment(hero);
    }

    /** 内存币库 + 真实命令入口；不读取或改写玩家存档。与原关卡回归独立计数。 */
    public static function runSceneReviveTests():Void {
        // 独立入口不继承 runAllTests 已释放的离线设置夹具。真实协议仍走生产写入门。
        _passed=0;_failed=0;
        var settingsAdmission:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        trace("=== SceneReviveTest start ===");
        try {
            backupWorld();
            try {
                installMetadata();
                testSceneDeathAndPaidNirvana();
                testSceneReviveFailures();
                testSceneReviveIdentityAndSettlement();
                testProjectionV5EnterHotkeyBlocked();
                testStageLocation();
            } finally {
                restoreWorld();
            }
        } finally {
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(settingsAdmission);
        }
        trace("SceneReviveTest Tests Passed: "+_passed);
        trace("SceneReviveTest Tests Failed: "+_failed);
        trace("=== SceneReviveTest complete ===");
    }

    private static function testSceneDeathAndPaidNirvana():Void {
        resetWorld(5);var hero:MovieClip=installHero("real_dispatcher");sceneHuofeng(hero);sceneCapture();
        var taskOwner:Array=_root.tasks_to_do;
        StageRunSession.onHeroDeath();var snap:Object=sceneLast();
        assertEquals("dead",snap.life,"base death projects dead over the existing task hint");
        assertTrue(snap.reviveAllowed,"base death exposes the paid revive action");
        assertEquals(3,snap.v,"scene projection stays within existing Host v3 schema");
        assertFalse(snap.canReturnBase,"scene revive cannot synthesize stage-return rewards");
        assertFalse(snap.canSelectReturn,"scene revive has no stage destination selector");
        assertEquals("none",snap.settlement,"scene snapshot carries no reward authority");
        assertTrue(StageRunSession.getRunAuthority()==null,"base death creates no fake battle run");
        assertTrue(_root.tasks_to_do===taskOwner,"base death preserves the task authority");
        assertTrue(StageRunSession.canRequestRevive(),"settings fallback sees the same dead state");
        StageRunSession.onHeroDeath();assertEquals(snap.revision,sceneLast().revision,"repeated death callback is idempotent");
        var stale:Object=sceneIntent(snap,"scene.stale","revive");stale.expectedRevision--;
        _root.gameCommands.stageOutcomeAction(stale);
        assertEquals(5,ItemUtil.getTotal(REVIVE),"stale revision cannot spend a coin");
        _root.gameCommands.stageOutcomeAction(sceneIntent(snap,"scene.return","return_base"));
        assertEquals(5,ItemUtil.getTotal(REVIVE),"scene authority accepts only revive intent");
        var click:Object=sceneIntent(snap,"scene.once","revive");
        _root.gameCommands.stageOutcomeAction(click);
        assertEquals(100,hero.hp,"base revive uses the actual respawn dispatcher");
        assertEquals(1,hero.__respawnPublishCount,"base revive dispatches once with the hero argument");
        assertEquals(4,ItemUtil.getTotal(REVIVE),"base revive spends exactly one coin");
        assertEquals("alive",sceneLast().life,"revive clears the death projection so task hints can return");
        var authority:Object=StageRunSession.getReviveAuthority();
        var hf:Object=org.flashNight.arki.unit.Action.Huofeng.HuofengRunState;
        var state:Object=hf.forUnit(hero);
        assertTrue(state===authority.huofeng && state.tier==1,"base paid revival shares the active Huofeng map state");
        assertEquals(1,state.pendingNirvanaTier,"first base revival queues first Nirvana presentation");
        _root.gameCommands.stageOutcomeAction(click);
        assertEquals(4,ItemUtil.getTotal(REVIVE),"duplicate old HUD click cannot pay twice");
        hero.刀={name:"new blade"};hero.攻击模式="兵器";hf.reconcileEquipment(hero);
        assertEquals(1,state.tier,"changing the carried blade retains the contract");
        hero.hp=0;StageRunSession.onHeroDeath();StageRunSession.requestReviveLocal("settings");
        assertEquals(2,state.tier,"second base payment reaches second Nirvana");
        var epoch:Number=state.equipmentEpoch;var chest:Object=hero.上装装备;
        delete hero.上装装备;hf.reconcileEquipment(hero);
        assertEquals(0,state.tier,"unequipping one Huofeng armor resets the tier");
        assertEquals(0,state.pendingNirvanaTier,"unequip removes pending death presentation");
        hero.上装装备=chest;hf.reconcileEquipment(hero);
        assertEquals(0,hf.commitPaidRevive(authority,hero,true,3,authority.world,epoch),"old pre-unequip eligibility cannot grant a tier after re-equip");
        assertEquals(0,hf.commitPaidRevive(authority,hero,true,2,authority.world,state.equipmentEpoch),"already consumed paid sequence stays consumed after reset");
        hero.hp=0;StageRunSession.onHeroDeath();StageRunSession.requestReviveLocal("settings");
        assertEquals(1,state.tier,"a new paid revival after re-equip starts again at tier one");
        assertEquals(2,ItemUtil.getTotal(REVIVE),"three distinct successful revivals consume three coins");
    }

    private static function testSceneReviveFailures():Void {
        resetWorld(1);var hero:MovieClip=installHero("no_effect");sceneCapture();StageRunSession.onHeroDeath();
        assertEquals("respawn_dispatch_failed",StageRunSession.requestReviveLocal("settings").error,"base failed respawn reports failure");
        assertEquals(1,ItemUtil.getTotal(REVIVE),"base failed respawn refunds its one coin");
        assertEquals("dead",sceneLast().life,"base failed respawn restores retry UI");
        assertEquals(0,StageRunSession.getReviveAuthority().paidReviveSequence,"failed revival earns no paid receipt");
        _root.限制系统.DisableResurrection=true;
        assertEquals("resurrection_restricted",StageRunSession.requestReviveLocal("settings").error,"base honors resurrection restrictions");
        assertEquals(1,ItemUtil.getTotal(REVIVE),"restricted base revive is zero-write");
        assertFalse(sceneLast().reviveAllowed,"restricted base revive is disabled in HUD");
        resetWorld(0);hero=installHero("success");sceneCapture();StageRunSession.onHeroDeath();
        assertFalse(sceneLast().reviveAllowed,"no-coin base death still projects a disabled button");
        assertEquals("no_revive_coin",StageRunSession.requestReviveLocal("settings").error,"no-coin revive is rejected");
        assertEquals(0,hero.dispatcher.publishCount,"no-coin revive never dispatches respawn");
        resetWorld(1);hero=installHero("success_throw");sceneCapture();StageRunSession.onHeroDeath();
        assertTrue(StageRunSession.requestReviveLocal("settings").success,"throw after actual base respawn remains successful");
        assertEquals(0,ItemUtil.getTotal(REVIVE),"throw after restoration cannot refund a successful revive");
        resetWorld(1);hero=installHero("success");StageRunSession.onHeroDeath();
        _root.server={isSocketConnected:true,sendTaskToNode:function():Void{throw new Error("projection_unavailable");}};
        assertTrue(StageRunSession.requestReviveLocal("settings").success,"broken HUD transport cannot break base revival");
        assertEquals(0,ItemUtil.getTotal(REVIVE),"broken HUD transport still commits exactly one coin");
        resetWorld(2);hero=installHero("success");sceneCapture();StageRunSession.onHeroDeath();
        var inner:Object;
        _root.server.sendTaskToNode=function(task:String,payload:Object):Void {
            if(payload.life=="reviving") inner=StageRunSession.requestReviveLocal("reentrant");
        };
        assertTrue(StageRunSession.requestReviveLocal("settings").success,"outer base revive completes despite reentry");
        assertFalse(inner.success,"reentrant base revive is rejected before payment");
        assertEquals(1,ItemUtil.getTotal(REVIVE),"reentrant callback spends only one coin");
        resetWorld(1);hero=installHero("success");sceneCapture();StageRunSession.onHeroDeath();
        _root.场景转换中=true;
        assertFalse(StageRunSession.canRequestRevive(),"scene transition closes the revive capability");
        assertEquals("return_in_progress",StageRunSession.requestReviveLocal("settings").error,"scene transition blocks direct payment");
        assertEquals(1,ItemUtil.getTotal(REVIVE),"scene transition rejection is zero-write");
        _root.场景转换中=false;
    }

    private static function testStageLocation():Void {
        resetWorld(1);
        var frames:Array = [];
        _root.server = {isSocketConnected:true, xmlSocket:{},
            sendSocketMessage:function(frame:String):Void { frames.push(frame); },
            sendTaskToNode:function():Void {}};
        assertTrue(StageRunSession.begin("制霸黑铁会","普通"), "location fixture starts a run");
        var prefix:String = "W#|" + StageRunSession.getCurrentRunId() + "|4|9|";
        var sync:Object = {task:"cmd", action:"stageOutcomeSync", v:5};
        var upgrade:Object = {task:"cmd", action:"stageOutcomeSync", v:5, stageLocation:true};
        _root.gameCommands.stageOutcomeSync(upgrade);
        assertFalse(StageRunSession.supportsStageLocation(), "upgrade requires v5 on this socket");
        _root.gameCommands.stageOutcomeSync(sync);
        StageRunSession.enterStageLocation(4, 9, true);
        assertEquals(0, frames.length, "v5 without opt-in receives no location frames");
        _root.gameCommands.stageOutcomeSync(upgrade);
        assertEquals(prefix+"enter", frames[0], "ready before wave commit");
        var wave:String = "2|1|1|0|0|0|5|5|single|4|9";
        StageRunSession.commitStageWave(wave);
        assertEquals(prefix+wave, frames[1], "bound W2");
        _root.server.isSocketConnected = false;
        wave = "2|1|1|0|0|0|5|3|single|4|9";
        StageRunSession.commitStageWave(wave);
        assertEquals(2, frames.length, "offline wave cached without writes");
        _root.server.xmlSocket = {};
        _root.server.isSocketConnected = true;
        _root.gameCommands.stageOutcomeSync(sync);
        assertFalse(StageRunSession.supportsStageLocation(), "new socket renegotiates location");
        StageRunSession.commitStageWave(wave);
        assertEquals("W"+wave, frames[2], "legacy v5 retains plain W2");
        _root.gameCommands.stageOutcomeSync(upgrade);
        assertEquals(prefix+wave, frames[3], "reconnect restores committed wave");
        StageRunSession.clearStageLocation();
        assertEquals(prefix+"cleared", frames[4], "cleared room keeps its position");
        StageRunSession.commitStageWave(wave);
        assertEquals(5, frames.length, "late wave cannot reopen cleared room");
        _root.gameCommands.stageOutcomeSync(upgrade);
        assertEquals(prefix+"cleared", frames[5], "reconnect restores clear phase");
        StageRunSession.leaveStageLocation();
        assertEquals(prefix+"leave", frames[6], "retire room before next");
        _root.gameCommands.stageOutcomeSync(upgrade);
        assertEquals(7, frames.length, "left room not replayed");
        StageRunSession.enterStageLocation(5, 9, false);
        assertEquals("W#|"+StageRunSession.getCurrentRunId()+"|5|9|area", frames[7], "no invented wave");
        StageRunSession.leaveStageLocation();
        var timer:StageTimePoolController = new StageTimePoolController();
        assertTrue(timer.initialize([{Id:"limit", DisplayName:"撤离", DurationSeconds:60,
            TimeoutResult:"FailStage"}], [["limit"]]), "reconnect timer fixture");
        timer.enterStage(0);
        timer.drainUiCommands();
        timer.tick(true);
        timer.replayActiveTimers();
        assertEquals(1799, timer.getRemainingFrames("limit"), "replay never restarts timer");
        assertEquals(60, timer.drainUiCommands()[0].remainingSeconds, "timer replay uses current clock");
    }

    private static function testProjectionV5EnterHotkeyBlocked():Void {
        resetWorld(2);
        var hero:MovieClip = installHero("success");
        var savedKeySettings = _root.键值设定;
        _root.键值设定 = [["上", "上键", 87], ["确认", "组合键", 13]];
        _sceneSnapshots = [];
        _root.server = {isSocketConnected:true, sendTaskToNode:function(task:String, payload:Object):Void {
            if (task == "stage_outcome") _sceneSnapshots.push(payload);
        }};
        StageRunSession.install();
        _root.gameCommands.stageOutcomeSync({task:"cmd", action:"stageOutcomeSync", v:5});
        StageRunSession.onHeroDeath();
        var sceneSnap:Object = sceneLast();
        assertEquals(5, sceneSnap.v, "v5 sync upgrades scene revive projection to v5");
        assertTrue(sceneSnap.enterHotkeyBlocked === true, "v5 marks enterHotkeyBlocked when legacy Enter (13) is bound");
        assertEquals("none", sceneSnap.returnOptions.status, "v5 scene revive emits explicit empty returnOptions");

        _root.键值设定 = [["上", "上键", 87], ["确认", "组合键", 108]];
        _root.gameCommands.stageOutcomeSync({task:"cmd", action:"stageOutcomeSync", v:5});
        assertTrue(sceneLast().enterHotkeyBlocked === true, "v5 also marks enterHotkeyBlocked for numpad Enter (108)");

        _root.键值设定 = [["上", "上键", 87], ["确认", "组合键", 17]];
        _root.gameCommands.stageOutcomeSync({task:"cmd", action:"stageOutcomeSync", v:5});
        assertTrue(sceneLast().enterHotkeyBlocked === false, "v5 clears enterHotkeyBlocked when Enter is unbound");
        var v5Revision:Number = sceneLast().revision;
        _root.server.xmlSocket = {};
        _root.gameCommands.stageOutcomeSync({task:"cmd",action:"stageOutcomeSync",v:4});
        assertFalse(StageRunSession.supportsStageHub(), "legacy Host only receives W1");
        _root.gameCommands.stageOutcomeSync({task:"cmd",action:"stageOutcomeSync",v:5,syncId:"query.1"});
        assertTrue(StageRunSession.supportsStageHub(), "v5 negotiates W2 for the live XMLSocket");
        assertEquals("query.1", sceneLast().syncId, "reconciliation echoes exact query");
        assertEquals(v5Revision, sceneLast().revision, "reconciliation never changes the revision");
        var beforeInvalid:Number = _sceneSnapshots.length;
        _root.gameCommands.stageOutcomeSync({task:"cmd",action:"stageOutcomeSync",v:5,syncId:"invalid|id"});
        assertEquals(beforeInvalid, _sceneSnapshots.length, "invalid syncId is rejected");
        _root.gameCommands.stageOutcomeSync({task:"cmd",action:"stageOutcomeSync",v:5});
        assertTrue(sceneLast().syncId === undefined, "subsequent broadcasts cannot inherit a query receipt");
        _root.server.xmlSocket = {};
        assertFalse(StageRunSession.supportsStageHub(), "new socket must negotiate again");
        assertEquals("W2|3|01:05|计时|7", org.flashNight.arki.scene.WaveSpawner.legacyWaveFrame(2,3,90,65,7), "W1 second wave retains legacy timer format");
        assertEquals("W隐藏", org.flashNight.arki.scene.WaveSpawner.legacyWaveFrame(1,1,0,0,4), "W1 hides ordinary single wave");
        assertEquals("relay_guard", org.flashNight.arki.scene.StageManager.stageObjectiveCode({phase:"defending",guardReady:true},null), "real relay protection phase");
        assertEquals("rescue_hold", org.flashNight.arki.scene.StageManager.stageObjectiveCode(null,{phase:"holding"}), "real rescue defense phase");
        assertEquals("none", org.flashNight.arki.scene.StageManager.stageObjectiveCode(null,{phase:"holding",done:true}), "completed objective hidden");
        _root.键值设定 = savedKeySettings;
    }

    private static function testSceneReviveIdentityAndSettlement():Void {
        resetWorld(2);
        var fixture:MovieClip=_root.createEmptyMovieClip("__sceneReviveWorldFixture",_root.getNextHighestDepth());
        _root.gameworld=fixture.createEmptyMovieClip("world",1);
        var hero:MovieClip=installHero("success");sceneHuofeng(hero);sceneCapture();StageRunSession.onHeroDeath();
        var prior:Object=StageRunSession.getReviveAuthority();var stale:Object=sceneIntent(sceneLast(),"old.world","revive");
        var oldIdentity:Object=prior.world;var oldWorld:MovieClip=_root.gameworld;
        oldWorld.removeMovieClip();_root.gameworld=fixture.createEmptyMovieClip("world",1);
        hero=installHero("success");hero.hp=100;sceneHuofeng(hero);
        var flow:Object=org.flashNight.arki.scene.StageReturnFlow;
        StageRunSession.onSceneReady(_root.gameworld,"",flow.worldIdentity(_root.gameworld));
        assertTrue(StageRunSession.getReviveAuthority()!==prior,"same-path MovieClip replacement gets a new scene authority");
        assertEquals("alive",sceneLast().life,"new map clears the old death overlay");
        assertEquals(0,org.flashNight.arki.unit.Action.Huofeng.HuofengRunState.forUnit(hero).tier,"new map starts with no Nirvana tier");
        hero.hp=0;StageRunSession.onHeroDeath();_root.gameCommands.stageOutcomeAction(stale);
        assertEquals(2,ItemUtil.getTotal(REVIVE),"old-world click cannot revive the new world's dead hero");
        StageRunSession.onSceneReady(oldWorld,"",oldIdentity);
        assertEquals("dead",sceneLast().life,"late old SceneReady cannot clear current death state");
        _root.gameCommands.stageOutcomeAction(sceneIntent(sceneLast(),"new.world","revive"));
        assertEquals(1,ItemUtil.getTotal(REVIVE),"new-world exact click revives once");
        fixture.removeMovieClip();

        resetWorld(1);hero=installHero("success");sceneCapture();
        StageRunSession.begin("保留上一场结算","普通");StageRunSession.finish("victory");
        _root.返回基地=function():Boolean{return StageRunSessionTest.attemptReturn(true);};
        StageRunSession.requestReturnBaseLocal("focused_test");
        var battle:Object=StageRunSession.getRunAuthority();var settlement:String=battle.settlement;
        assertEquals("return_in_progress",StageRunSession.requestReviveLocal("late_before_arrival").error,"returning stage cannot be mistaken for a fresh base death");
        _root.gameworld={};hero=installHero("success");hero.hp=100;
        StageRunSession.onSceneReady(_root.gameworld,"",flow.worldIdentity(_root.gameworld));
        hero.hp=0;StageRunSession.onHeroDeath();
        assertEquals("dead",sceneLast().life,"death after confirmed base arrival overrides settled battle notice");
        assertTrue(sceneLast().reviveAllowed,"confirmed base arrival enables its own revival");
        assertTrue(StageRunSession.requestReviveLocal("settings").success,"base revival works with a retained previous stage report");
        assertTrue(StageRunSession.getRunAuthority()===battle,"base revival preserves the previous battle authority object");
        assertEquals("victory",battle.outcome,"base revival cannot rewrite the previous battle result");
        assertEquals(settlement,battle.settlement,"base revival cannot rewrite reward settlement");
        assertEquals(0,ItemUtil.getTotal(REVIVE),"base revival alongside a report spends exactly one coin");
    }

    private static function installHero(mode:String):MovieClip {
        if (_testHero != undefined) _testHero.removeMovieClip();
        var hero:MovieClip = _root.createEmptyMovieClip(
            "__stageRunSessionTestHero", _root.getNextHighestDepth());
        _testHero = hero;
        hero.hp = 0;
        hero.hp满血值 = 100;
        if (mode == "real_dispatcher") {
            hero.__respawnPublishCount = 0;
            hero.dispatcher = new EventDispatcher();
            hero.dispatcher.subscribeSingle("respawn", function(target:MovieClip):Void {
                if (target !== hero) return;
                hero.__respawnPublishCount++;
                hero.hp = hero.hp满血值;
                StageRunSession.onHeroRespawn(hero);
            }, hero);
            _root.gameworld[_root.控制目标] = hero;
            return hero;
        }
        hero.dispatcher = {publishCount:0};
        hero.dispatcher.publish = function(eventName:String, target:MovieClip):Void {
            if (eventName != "respawn") return;
            this.publishCount++;
            if (target !== hero) return;
            if (mode == "success") {
                hero.hp = hero.hp满血值;
                StageRunSession.onHeroRespawn(hero);
            } else if (mode == "success_throw") {
                hero.hp = hero.hp满血值;
                StageRunSession.onHeroRespawn(hero);
                throw new Error("post-respawn listener failure");
            }
        };
        _root.gameworld[_root.控制目标] = hero;
        return hero;
    }

    /** 最小 3.0 快照，覆盖任务、宠物和结算的数组形状。 */
    private static function makeShapeRepairMydata():Object {
        var md:Object = {};
        md.version = "3.0";
        md.lastSaved = "2026-09-03 00:00:00";
        md[0] = ["形状修复角色", "男", 1000, 10, 500, 170, 5, "无", 10000, 0, [], 0, [], ""];
        md[3] = 0;
        md.inventory = {背包:[], 装备栏:{}, 药剂栏:{}, 仓库:[], 战备箱:[]};
        md.collection = {材料:{}, 情报:{}};
        md.infrastructure = {};
        md.tasks = {tasks_to_do:[], tasks_finished:{}, task_chains_progress:{}};
        md.pets = {宠物信息:[[], [], [], [], []], 宠物领养限制:5};
        md.shop = {商城已购买物品:[], 商城购物车:[]};
        md.ext = {};
        return md;
    }

    private static function resetWorld(reviveCoins:Number):Void {
        releaseArchive();
        releaseCurtainCamera();
        if (_testHero != undefined) {
            _testHero.removeMovieClip();
            _testHero = undefined;
        }
        LootContainerService.testOnlyReset();
        StageRunSession.testOnlyReset();
        _root.gameworld = {};
        _root.场景转换中 = false;
        _root.控制目标 = "hero";
        _root.物品栏 = {
            背包:new ArrayInventory(null, 50),
            仓库:new ArrayInventory(null, 1200),
            战备箱:new ArrayInventory(null, 400)
        };
        _root.收集品栏 = {
            材料:new DictCollection(null),
            情报:new InformationCollection(null)
        };
        if (reviveCoins > 0) _root.收集品栏.材料.add(REVIVE, reviveCoins);
        _root.存档系统 = {dirtyMark:false};
        _root._saveExt = {};
        _root.savePath = "CF7_StageStash_Regression_Test";
        _root.允许存档 = true; _root.角色名 = "StageStashRegression"; _root.基础身价值 = 1000; _root.身价 = 1000;
        _root.mydata = null; _root.tasks_to_do = []; _root.tasks_finished = []; _root.task_chains_progress = {};
        _root.商城已购买物品 = []; _root.商城购物车 = []; _root.主角被动技能 = {};
        _root.物品栏.装备栏 = new ArrayInventory(null, 50); _root.物品栏.药剂栏 = new ArrayInventory(null, 8);
        _root.UpdateTaskProgress = function():Void {};
        _root.金钱 = 0;
        _root.虚拟币 = 0;
        _root.经验值 = 0;
        _root.技能点数 = 0;
        _root.等级 = 1;
        _root.限制系统 = {
            DisableResurrection:false,
            clearEntries:function():Void { this.DisableResurrection = false; }
        };
        _root.关卡可获得奖励品 = [];
        _root.当前为战斗地图 = false;
        _root._webPanelPauseLease = undefined;
        _root.是否是某网站 = function():Boolean { return false; };
        _root.server = {isSocketConnected:false};
        _root.返回基地 = function():Boolean { return true; };
        _root.主角是否升级 = function():Void {};
        _archive = ArchiveFixture.begin();
    }

    private static function installMetadata():Void {
        ItemUtil.itemDataDict = {};
        ItemUtil.equipmentDict = {};
        ItemUtil.materialDict = {};
        ItemUtil.informationMaxValueDict = {};
        EquipmentUtil.modDict = {};
        addMeta(REWARD, "消耗品", "道具");
        addMeta(REVIVE, "收集品", "材料");
        addMeta("金币", "消耗品", "货币");
        addMeta("经验值", "消耗品", "货币");
        ItemUtil.materialDict[REVIVE] = true;
    }

    private static function addMeta(name:String, typeName:String, useName:String):Void {
        ItemUtil.itemDataDict[name] = {
            name:name, displayname:name, icon:name, type:typeName, use:useName,
            price:1, description:"StageRunSession focused test", data:{level:1}
        };
    }

    private static var _stashBackup:Object;
    private static function stashKeys():Array {
        return ["场景转换中", "savePath", "允许存档", "角色名", "基础身价值", "身价", "mydata", "tasks_to_do", "tasks_finished",
            "task_chains_progress", "商城已购买物品", "商城购物车", "主角被动技能", "UpdateTaskProgress"];
    }
    private static function backupWorld():Void {
        _stashBackup = {};
        var keys:Array = stashKeys();
        for(var k:Number=0;k<keys.length;k++) _stashBackup[keys[k]] = _root[keys[k]];
        _backup = {
            itemDataDict:ItemUtil.itemDataDict,
            equipmentDict:ItemUtil.equipmentDict,
            materialDict:ItemUtil.materialDict,
            informationMaxValueDict:ItemUtil.informationMaxValueDict,
            modDict:EquipmentUtil.modDict,
            gameworld:_root.gameworld,
            controlTarget:_root.控制目标,
            inventory:_root.物品栏,
            collection:_root.收集品栏,
            saveSystem:_root.存档系统,
            saveExt:_root._saveExt,
            money:_root.金钱,
            virtualCurrency:_root.虚拟币,
            experience:_root.经验值,
            skillPoints:_root.技能点数,
            level:_root.等级,
            restrictions:_root.限制系统,
            rewards:_root.关卡可获得奖励品,
            battleMap:_root.当前为战斗地图,
            pauseLease:_root._webPanelPauseLease,
            siteCheck:_root.是否是某网站,
            server:_root.server,
            returnBase:_root.返回基地,
            stageFinished:_root.关卡结束,
            finishStage:_root.FinishStage,
            levelCheck:_root.主角是否升级
        };
    }

    private static function restoreWorld():Void {
        releaseCurtainCamera();
        releaseArchive();
        var keys:Array = stashKeys();
        for(var k:Number=0;k<keys.length;k++) _root[keys[k]] = _stashBackup[keys[k]];
        if (_testHero != undefined) {
            _testHero.removeMovieClip();
            _testHero = undefined;
        }
        LootContainerService.testOnlyReset();
        StageRunSession.testOnlyReset();
        ItemUtil.itemDataDict = _backup.itemDataDict;
        ItemUtil.equipmentDict = _backup.equipmentDict;
        ItemUtil.materialDict = _backup.materialDict;
        ItemUtil.informationMaxValueDict = _backup.informationMaxValueDict;
        EquipmentUtil.modDict = _backup.modDict;
        _root.gameworld = _backup.gameworld;
        _root.控制目标 = _backup.controlTarget;
        _root.物品栏 = _backup.inventory;
        _root.收集品栏 = _backup.collection;
        _root.存档系统 = _backup.saveSystem;
        _root._saveExt = _backup.saveExt;
        _root.金钱 = _backup.money;
        _root.虚拟币 = _backup.virtualCurrency;
        _root.经验值 = _backup.experience;
        _root.技能点数 = _backup.skillPoints;
        _root.等级 = _backup.level;
        _root.限制系统 = _backup.restrictions;
        _root.关卡可获得奖励品 = _backup.rewards;
        _root.当前为战斗地图 = _backup.battleMap;
        _root._webPanelPauseLease = _backup.pauseLease;
        _root.是否是某网站 = _backup.siteCheck;
        _root.server = _backup.server;
        _root.返回基地 = _backup.returnBase;
        _root.关卡结束 = _backup.stageFinished;
        _root.主角是否升级 = _backup.levelCheck;
    }

    private static function assertTrue(value:Boolean, message:String):Void {
        if (value) {
            _passed++;
            trace("PASS: " + message);
        } else {
            _failed++;
            trace("[TEST_FAIL] " + message + " expected=true actual=false");
        }
    }

    private static function assertFalse(value:Boolean, message:String):Void {
        assertTrue(!value, message);
    }

    private static function assertEquals(expected, actual, message:String):Void {
        if (expected === actual) {
            _passed++;
            trace("PASS: " + message);
        } else {
            _failed++;
            trace("[TEST_FAIL] " + message + " expected=" + expected + " actual=" + actual);
        }
    }

    // Definition order avoids the CS6 SI16 initializer boundary; test call order is unchanged.
    private static function testRestoredSettlementDiagFields():Void {
        resetWorld(0);
        StageRunSession._captureSettlementDiagForTest();
        var mydata:Object = makeShapeRepairMydata();
        var item0:Object = {name:REWARD, value:1, lastUpdate:1};
        var item1:Object = {name:REWARD, value:1, lastUpdate:2};
        mydata.ext.stageSettlement = {v:1, nextSeq:2, pending:{
            v:1, settlementId:"stage.settlement.1", runId:"run.amf0.partial",
            runRevision:2, state:"rewards_pending", outcome:"retreat", life:"alive",
            capacity:8,
            report:{v:1, runId:"run.amf0.partial", stageName:"旧档部分领取",
                difficulty:"困难", outcome:"retreat", activeFrames:0, totalKills:0,
                omittedKillTypes:0, totalItemGains:0, totalItemLosses:0,
                omittedItemFlowTypes:0, rewardRollOmissions:0,
                kills:[], itemFlows:[]},
            manifest:[{slot:0, item:item0}, {slot:1, item:item1}],
            remainingManifest:[{slot:1, item:item1}], remainingCount:1,
            receipts:[{operationId:"claim.amf0.1", kind:"claim",
                fingerprint:"loot|bag|0", authorityRevision:2, remainingCount:1}],
            deliverAfterSettlement:false}};
        mydata = roundTripSnapshot(mydata);
        _root._saveExt.stageSettlement = mydata.ext.stageSettlement;
        var storeRef:Object = _root._saveExt.stageSettlement;
        var restored:Object = StageRunSession.restorePendingSettlement();
        assertTrue(restored.success === true && restored.restored === true
                && restored.remainingCount == 1 && restored.receiptCount == 1,
            "migrated partial settlement restores one exact remaining reward");
        var line:String = findDiagLine(StageRunSession._getSettlementDiagForTest(),
            "restore result=restored");
        assertTrue(line != "" && line.indexOf("settlementId=stage.settlement.1") >= 0
                && line.indexOf("runId=run.amf0.partial") >= 0
                && line.indexOf("state=rewards_pending") >= 0
                && line.indexOf("remaining=1") >= 0 && line.indexOf("receipts=1") >= 0,
            "restored diagnostic carries bounded identity and exact counts");
        var snap:Object = StageRunSession.getSettlementDiagnostics();
        assertEquals("pending_stage_settlement", snap.exitBlockReason,
            "restored pending settlement owns the scene-exit block");
        assertEquals("stage_settlement", snap.observationOwner,
            "restored pending settlement names the blocker owner");
        assertEquals("stage.settlement.1", snap.pendingSettlementId,
            "diagnostics expose the persisted pending identity");
        assertEquals(1, snap.pendingRemaining,
            "diagnostics expose the exact nonzero remaining count");
        assertTrue(_root._saveExt.stageSettlement === storeRef,
            "read-only diagnostics never mutate the persisted store");

        _root.当前为战斗地图 = false;
        _root.gameworld = org.flashNight.arki.scene.StageReturnFlow.sceneInit("基地场景-医务室");
        StageRunSession.onSceneReady(_root.gameworld, undefined,
            org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld));
        StageRunSession.onSceneReady(_root.gameworld, undefined,
            org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld));
        assertTrue(StageRunSession.isReturnSavePending() && _archive.count == 1
                && StageRunSession.hasUnpresentedSettlementReport()
                && StageRunSession.getSceneExitBlockReason() == "pending_stage_settlement",
            "repeat arrival cannot open a report or resubmit before the restored receipt");
        var denied:Boolean = ArchiveFixture.complete(_archive, "not_committed");
        MapPanelService.install();
        var retry:Object = MapPanelService.getReturnBaseState();
        assertTrue(denied && retry.mode == "retry_return" && retry.available === true
                && ownedRewardTotal(REWARD) == 0
                && _root._saveExt.stageSettlement.pending.remainingCount == 1
                && _root._saveExt.stageSettlement.pending.receipts.length == 1,
            "a rejected restored save preserves the partial claim and offers an explicit map retry");
        StageRunSession.onSceneReady(_root.gameworld, undefined,
            org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld));
        assertTrue(_archive.count == 1 && !StageRunSession.isReturnSavePending()
                && StageRunSession.canRetryReturnBase(),
            "a late arrival event cannot retry a rejected operation");
        _root.返回基地 = _backup.returnBase;
        _root.server.sendSocketMessage = function(message:String):Void {};
        MapPanelService.handleReturnBase({v:1, callId:71, token:retry.token});
        MapPanelService.handleReturnBase({v:1, callId:72, token:retry.token});
        assertTrue(_archive.count == 2 && StageRunSession.isReturnSavePending()
                && _archive.last.operationId == "stage.settlement.1.stash"
                && StageRunSession.hasUnpresentedSettlementReport(),
            "the same map token retries only once and waits for the original settlement");
        confirmPendingReturn();
        var state:Object = StageRunSession.testOnlySnapshot();
        assertTrue(state.settlement == "stashed" && ownedRewardTotal(REWARD) == 1,
            "restored partial settlement commits only the remaining item on retry");
        assertFalse(StageRunSession.hasUnpresentedSettlementReport(),
            "admitted partial report releases the pre-report tutorial hold");
        assertTrue(findDiagLine(StageRunSession._getSettlementDiagForTest(),
                "result=committed") != "",
            "committed stash emits a bounded diagnostic record");
        assertTrue(findDiagLine(StageRunSession._getSettlementDiagForTest(),
                "report result=opened") != "",
            "post-stash report open emits a bounded diagnostic record");
        assertEquals("", StageRunSession.getSceneExitBlockReason(),
            "committed stash plus opened report frees the exit gate");

        // 事故同形零奖励记录：state=prepared、remaining=0、空数组全空。
        StageRunSession.testOnlyReset();
        _root._saveExt.stageSettlement = {v:1, nextSeq:2, pending:{
            v:1, settlementId:"stage.settlement.9", runId:"run.zero.rewards",
            runRevision:1, state:"prepared", outcome:"retreat", life:"alive",
            capacity:8,
            report:{v:1, runId:"run.zero.rewards", stageName:"零奖励撤退",
                difficulty:"简单", outcome:"retreat", activeFrames:0, totalKills:0,
                omittedKillTypes:0, totalItemGains:0, totalItemLosses:0,
                omittedItemFlowTypes:0, rewardRollOmissions:0,
                kills:[], itemFlows:[]},
            manifest:[], remainingManifest:[], remainingCount:0,
            receipts:[], deliverAfterSettlement:false}};
        restored = StageRunSession.restorePendingSettlement();
        assertTrue(restored.success === true && restored.restored === true
                && restored.remainingCount == 0 && restored.receiptCount == 0,
            "zero-reward pending restores the exact empty settlement");
        line = findDiagLine(StageRunSession._getSettlementDiagForTest(),
            "settlementId=stage.settlement.9");
        assertTrue(line != "" && line.indexOf("result=restored") >= 0
                && line.indexOf("state=prepared") >= 0
                && line.indexOf("remaining=0") >= 0,
            "zero-reward restore diagnostic carries the exact zero count");
        _root.gameworld = org.flashNight.arki.scene.StageReturnFlow.sceneInit("基地场景-医务室");
        StageRunSession.onSceneReady(_root.gameworld, undefined,
            org.flashNight.arki.scene.StageReturnFlow.worldIdentity(_root.gameworld));
        confirmPendingReturn();
        assertTrue(StageRunSession.isCurrentRewardStashed()
                && StageRunSession.getSceneExitBlockReason() == "",
            "zero-reward stash commits and releases the exit gate");
        assertTrue(StageRunSession.hasUnpresentedSettlementReport(),
            "empty durable report retains tutorial priority while earlier loot is active");

        // 畸形记录 fail-closed：诊断报首个违例字段，原文保留。
        StageRunSession.testOnlyReset();
        _root._saveExt.stageSettlement = {v:1, nextSeq:1, pending:{v:1}};
        var failed:Object = StageRunSession.restorePendingSettlement();
        assertEquals("malformed_persisted_settlement", failed.error,
            "malformed pending still fails closed");
        assertEquals("record_revision", failed.reason,
            "decode diagnostic names the first violated field");
        assertTrue(findDiagLine(StageRunSession._getSettlementDiagForTest(),
                "result=decode_failed").indexOf("reason=record_revision") >= 0,
            "decode failure emits a bounded reason record");
        assertTrue(StageRunSession.hasPersistedSettlementPending(),
            "malformed record remains preserved for diagnosis");

        // 未来 schema：inspect 层 fail-closed，诊断区分于 decode 失败。
        StageRunSession.testOnlyReset();
        _root._saveExt.stageSettlement = {v:9, nextSeq:1, pending:{future:true}};
        failed = StageRunSession.restorePendingSettlement();
        assertEquals("future_settlement_store_version", failed.error,
            "future store version still fails closed at inspect");
        assertTrue(findDiagLine(StageRunSession._getSettlementDiagForTest(),
                "result=inspect_failed").indexOf("future_settlement_store_version") >= 0,
            "future schema emits a distinct bounded diagnostic");
        StageRunSession._resetSettlementDiagForTest();
    }
    private static function releaseArchive():Void {
        if (_archive == null) return;
        var previous:Object = _archive;
        _archive = null;
        ArchiveFixture.end(previous);
    }

    private static function confirmPendingReturn():Void {
        if (StageRunSession.isReturnSavePending()) ArchiveFixture.complete(_archive, "confirmed");
    }

    /** 场景夹具按指定顺序开门、送达回执；返回值描述后继是否已执行。 */
    private static function attemptReturn(result):Boolean {
        var advanced:Boolean = false;
        if (!StageRunSession.beginReturnAttempt() || !StageRunSession.onReturnBaseStarted(function():Boolean {
            advanced = true;
            StageRunSession.completeReturnAttempt();
            return true;
        })) return false;
        if (StageRunSession.isReturnSavePending()) {
            if (result === "pending") ArchiveFixture.loseReply(_archive);
            else ArchiveFixture.complete(_archive, result === true ? "confirmed" : "not_committed");
        }
        return advanced;
    }
}
