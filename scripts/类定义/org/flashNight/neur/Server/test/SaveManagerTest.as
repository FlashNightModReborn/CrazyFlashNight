import org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.neur.Server.ServerManager;
import org.flashNight.arki.render.FrameBroadcaster;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.RewardInboxService;
import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.unit.Action.Skill.DrugInputService;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.key.KeyManager;
import org.flashNight.arki.item.obtain.ItemObtainIndex;
import JSON;

/**
 * SaveManager 单元测试
 * 测试约定：static runAllTests() 入口，trace [PASS]/[FAIL]
 */
class org.flashNight.neur.Server.test.SaveManagerTest {

    private static var testCount:Number = 0;
    private static var passedCount:Number = 0;
    private static var failedCount:Number = 0;

    private static var TEST_SLOT:String = "cf7_agent_save_storage";
    private static var wireCalls:Array;

    public static function runAllTests():Void {
        trace("========== SaveManagerTest START ==========");
        testCount = 0; passedCount = 0; failedCount = 0;
        var originalSlot = _root.savePath;
        var previousGrowth:Array = [_root.等级,_root.经验值,_root.技能点数,_root.基础身价值,_root.身价,_root.levelUpPolicy];
        var server:Object = ServerManager.getInstance();
        var sender:Function = server.sendTaskWithCallback;
        var connected:Boolean = server.isSocketConnected;
        wireCalls = [];
        server.sendTaskWithCallback = function(task,payload,extra,cb,timeout,fast):Void {
            if (task == "archive") wireCalls.push({payload:payload,cb:cb});
        };
        server.isSocketConnected = true;
        _root.savePath = TEST_SLOT;
        _root.等级=1; _root.经验值=0; _root.技能点数=0; _root.基础身价值=1000; _root.身价=1000;
        var itemCatalogReceipt:Object = beginDrugItemCatalogFixture();
        var admissionFixture:Object = LegacySettingsAdmissionFixture.begin();
        try {
            setUpForLoadTest();
            var sm:SaveManager = SaveManager.getInstance();
            sm.loadFromMydata(buildValidMydata(), "fixture");
            test_packGameState_projects_mainline_progress();
            test_easterEgg_roundtrip();
            test_ext_namespace_roundtrip();
            test_unpack_restores_pending_stage_settlement();
            test_drug_schema_unmarked_discards_ghost_and_is_idempotent();
            test_drug_schema_v2_migrates_to_v3_and_preserves_eight();
            test_drug_schema_future_version_fails_closed();
            testMappedFields();
            runLoadFromMydataTests();
            test_newCharacter_resets_drug_session_and_writes_v3_marker();
            setUpForLoadTest();
            _root.savePath = TEST_SLOT;
            sm.loadFromMydata(buildValidMydata(), "fixture");
            testStage3PerLaneQuarantineAndWriteSymmetry();
            org.flashNight.neur.Server.test.ArchiveBootstrapTest.run(wireCalls,assert,buildValidMydata());
            org.flashNight.neur.Server.test.ArchiveCommitTest.run(wireCalls,assert);
        } finally {
            server.sendTaskWithCallback = sender;
            server.isSocketConnected = connected;
            wireCalls = null;
            LegacySettingsAdmissionFixture.end(admissionFixture);
            endDrugItemCatalogFixture(itemCatalogReceipt);
            _root.savePath = originalSlot;
            _root.等级=previousGrowth[0]; _root.经验值=previousGrowth[1]; _root.技能点数=previousGrowth[2];
            _root.基础身价值=previousGrowth[3]; _root.身价=previousGrowth[4]; _root.levelUpPolicy=previousGrowth[5];
        }
        trace("========== SaveManagerTest END: " + passedCount + "/" + testCount + " passed, " + failedCount + " failed ==========");
    }

    private static function testMappedFields():Void {
        var sm:SaveManager = SaveManager.getInstance();
        var md:Object = buildValidMydata();
        md[3] = 2;
        md.tasks.tasks_finished = {};
        md.tasks.tasks_finished["101"] = 1;
        md.tasks.tasks_finished["102"] = 1;
        md.tasks.task_chains_progress = [];
        md.infrastructure = [];
        md.tasks.extra = {future:true};
        md.reserved.module = "保留";
        md.others.future = [1,"中文"];
        md.ext.drugLoadout.extension = "v3";
        md.ext.drugLoadout.slots[3].opaque = [7];
        var oldUpdate:Function = _root.UpdateTaskProgress;
        var oldCheck:Function = _root.检查任务数据完整性;
        _root.UpdateTaskProgress = function():Void {
            if (isNaN(_root.task_chains_progress.主线)) _root.task_chains_progress.主线 = 0;
            _root.主线任务进度 = _root.task_chains_progress.主线;
        };
        _root.检查任务数据完整性 = function():Void {
            if (_root.主线任务进度 == 0) delete _root.tasks_finished["102"];
        };
        try {
            assert(sm.loadFromMydata(md,"fixture") && _root.主线任务进度 === 2 && _root.tasks_finished["102"] === 1,
                "legacy mainline filled before task reconciliation");
            _root.基建系统.infrastructure["前线调度板"] = 0;
            var image:Object = sm.packGameState();
            assert(!(image.infrastructure instanceof Array) && image.infrastructure["前线调度板"] === 0,
                "legacy empty infrastructure permits dictionary keys");
            assert(image.tasks.extra.future === true && image.reserved.module === "保留" && image.others.future[1] === "中文"
                    && image.ext.drugLoadout.extension === "v3" && image.ext.drugLoadout.slots[3].opaque[0] === 7,
                "unrecognized siblings and extensions remain detached on roundtrip");
            md.tasks.task_chains_progress.主线 = 0;
            assert(sm.loadFromMydata(md,"fixture") && _root.主线任务进度 === 0, "explicit zero wins");
            md.infrastructure = [1];
            assert(!sm.loadFromMydata(md,"fixture"),"nonempty array rejected as dictionary");
            md.infrastructure = {}; md.inventory.背包 = true;
            assert(!sm.loadFromMydata(md,"fixture"),"inventory shape refused before read");
        } finally {
            _root.UpdateTaskProgress = oldUpdate;
            _root.检查任务数据完整性 = oldCheck;
        }
    }

    private static function credentials(slot:String,rev:Number):Object {
        return {slot:slot,saveId:"11111111111111111111111111111111",rev:rev,grant:"22222222222222222222222222222222"};
    }

    private static function handoff(slot:String,image:Object,run:Object):Boolean {
        var manager:Object = SaveManager.getInstance();
        var prior:Object = manager._transfer;
        manager._transfer = {admission:credentials(slot,run == null ? 1 : 0),adopted:false};
        try { return manager.replacePlayerContext(slot,image,run); }
        finally { manager._transfer = prior; }
    }

    private static function resetBootstrap():Void {
        var manager:Object = SaveManager.getInstance();
        manager._protocol2Consumed = false;
        manager._bootstrapSnapshot = null;
        _root.savePath = TEST_SLOT;
        manager.bindStore(credentials(TEST_SLOT,1),TEST_SLOT);
        delete _root._bootstrapFailed;
    }

    private static function creationDraft():Object {
        return {
            characterName:"Web新角色",
            genderText:"女",
            height:165,
            faceIdentifier:"测试女脸",
            hairIdentifier:"测试女发",
            upperIdentifier:"测试初始上装",
            lowerIdentifier:"测试初始下装",
            footwearIdentifier:"测试初始鞋",
            difficultyText:"平衡模式（困难）"
        };
    }

    private static function startPrepared(sm:SaveManager):Boolean {
        var prepared:Object = sm.prepareNewCharacter(creationDraft());
        return prepared.success && sm.startNewCharacterTutorial(String(prepared.startToken),null,null);
    }

    private static function runLoadFromMydataTests():Void {
        test_loadFromMydata_v3_succeeds();
        test_loadFromMydata_rejects_non_3_0();
        test_loadFromMydata_rejects_missing_inventory();
        test_loadFromMydata_rejects_short_slot0();
        test_loadFromMydata_rejects_missing_mainline();
        test_loadFromMydata_rejects_missing_tasks();
        test_loadFromMydata_rejects_missing_pets();
        test_loadFromMydata_rejects_missing_shop();
        test_loadFromMydata_optional_stats();
        test_loadFromMydata_resets_dirty();
        test_loadFromMydata_populates_tasks_pets_shop();
        test_missingDefinitionPreservesOwner();
        test_loadFromMydata_drug_schema_success_resets_session();
        test_loadFromMydata_future_drug_schema_preserves_session();
        test_launcher_snapshot_migrates_drug_schema();
        test_legacy_grenade_markers();
        test_role_maps();
        test_launcher_snapshot_migrates_reward_inbox();
        test_replacePlayerContext_isolates_character_and_temporary_run();
        test_quickItem4_unpack_pack_and_context();
        test_growth_conservation_and_rejection();
        test_loadFromMydata_clamps_skill_level_above_maxLevel_without_sp_refund();
    }

    /**
     * TestLoader 不加载生产 items XML；为真实 BaseItem 反序列化路径安装最小药剂目录，
     * 并在本 suite 结束时恢复共享静态索引，避免污染后续 focused tests。
     */
    private static function beginDrugItemCatalogFixture():Object {
        var receipt:Object = {
            itemData:ItemUtil.itemDataDict,
            equipment:ItemUtil.equipmentDict,
            material:ItemUtil.materialDict,
            getItemData:_root.getItemData
        };
        var itemData:Object = copyDictionary(receipt.itemData);
        itemData["普通hp药剂"] = drugItemData("普通hp药剂");
        itemData["普通mp药剂"] = drugItemData("普通mp药剂");
        itemData["抗生素"] = drugItemData("抗生素");
        itemData["测试初始上装"] = equipmentItemData("测试初始上装", "上装装备");
        itemData["测试初始下装"] = equipmentItemData("测试初始下装", "下装装备");
        itemData["测试初始鞋"] = equipmentItemData("测试初始鞋", "脚部装备");
        itemData["白色中山上装"] = equipmentItemData("白色中山上装", "上装装备");
        itemData["白色中山装裤子"] = equipmentItemData("白色中山装裤子", "下装装备");
        itemData["Andy工装裤"] = equipmentItemData("Andy工装裤", "下装装备");
        itemData["黑色板鞋"] = equipmentItemData("黑色板鞋", "脚部装备");
        itemData["福袋"] = {
            name:"福袋", displayname:"福袋", icon:"福袋",
            type:"消耗品", use:"礼包", data:{level:1}
        };
        itemData["复活币"] = {name:"复活币", displayname:"复活币", icon:"复活币", type:"收集品", use:"材料", price:500};
        ItemUtil.materialDict = copyDictionary(receipt.material);
        ItemUtil.materialDict["复活币"] = true;
        ItemUtil.itemDataDict = itemData;
        var equipment:Object = copyDictionary(receipt.equipment);
        equipment["测试初始上装"] = true;
        equipment["测试初始下装"] = true;
        equipment["测试初始鞋"] = true;
        equipment["白色中山上装"] = true;
        equipment["白色中山装裤子"] = true;
        equipment["Andy工装裤"] = true;
        equipment["黑色板鞋"] = true;
        ItemUtil.equipmentDict = equipment;
        // TestLoader 不加载时间轴上的生产桥；装备栏仍按生产契约经
        // _root.getItemData 校验 use，因此 focused fixture 显式接到同一真源。
        _root.getItemData = function(index) {
            return ItemUtil.getItemData(index);
        };
        return receipt;
    }

    private static function endDrugItemCatalogFixture(receipt:Object):Void {
        ItemUtil.itemDataDict = receipt.itemData;
        ItemUtil.materialDict = receipt.material;
        ItemUtil.equipmentDict = receipt.equipment;
        _root.getItemData = receipt.getItemData;
    }

    private static function copyDictionary(source:Object):Object {
        var copy:Object = {};
        if (source == undefined || source == null) return copy;
        for (var key:String in source) copy[key] = source[key];
        return copy;
    }

    private static function drugItemData(name:String):Object {
        return {
            name:name, displayname:name, icon:name,
            type:"消耗品", use:"药剂", data:{level:1}
        };
    }

    private static function equipmentItemData(name:String, use:String):Object {
        return {
            name:name, displayname:name, icon:name,
            type:"装备", use:use, data:{level:1}
        };
    }

    private static function ownKeyCount(value:Object):Number {
        var count:Number = 0;
        for (var key:String in value) {
            if (value.hasOwnProperty(key)) count++;
        }
        return count;
    }

    private static function buildEmptyDrugLoadoutV3():Object {
        var slots:Array = [];
        for (var i:Number = 0; i < 8; i++) {
            slots[i] = {itemKey:"", lastDepletedSequence:0};
        }
        return {version:3, slots:slots, nextDepletedSequence:1};
    }

    private static function buildEmptyRewardInboxV1():Object {
        return {v:1, sequence:0, authorityRevision:1,
            batches:[], receipts:[], migrations:[], supplyKeys:[],
            activeClaimRoot:null, claimRootTerminal:null};
    }

    private static function assert(condition:Boolean, msg:String):Void {
        testCount++;
        if (condition) {
            passedCount++;
            trace("[PASS] " + msg);
        } else {
            failedCount++;
            trace("[FAIL] " + msg);
        }
    }

    private static function test_packGameState_projects_mainline_progress():Void {
        var sm:SaveManager = SaveManager.getInstance();

        var oldProgress = _root.主线任务进度;
        var oldChains = _root.task_chains_progress;

        // 故意让显示缓存滞后。落盘与原 UpdateTaskProgress + pack 顺序一致。
        _root.task_chains_progress = { 主线: 42 };
        _root.主线任务进度 = 99;

        var mydata:Object = sm.packGameState();

        assert(mydata[3] === 42 && mydata.tasks.task_chains_progress.主线 === 42,
            "packGameState_no_sideeffect: both persisted copies use task_chains_progress");
        assert(_root.主线任务进度 == 99, "packGameState_no_sideeffect: _root NOT modified by pack");

        _root.task_chains_progress.主线 = "41";
        var legacy:Object = sm.packGameState();
        assert(legacy[3] === "41" && legacy.tasks.task_chains_progress.主线 === "41"
            && _root.主线任务进度 == 99, "packGameState_no_sideeffect: legacy numeric string remains exact");

        _root.主线任务进度 = oldProgress;
        _root.task_chains_progress = oldChains;
    }

    private static function test_easterEgg_roundtrip():Void {
        var sm:SaveManager = SaveManager.getInstance();

        var oldEgg = _root.easterEgg;
        _root.easterEgg = "test_egg_value";

        var mydata:Object = sm.packGameState();
        assert(mydata[0][13] == "test_egg_value", "easterEgg_roundtrip: packed correctly");

        _root.easterEgg = undefined;
        sm.unpackGameState(mydata);
        assert(_root.easterEgg == "test_egg_value", "easterEgg_roundtrip: unpacked correctly");

        _root.easterEgg = oldEgg;
    }
    private static function test_ext_namespace_roundtrip():Void {
        var sm:SaveManager = SaveManager.getInstance();

        var oldExt = _root._saveExt;
        var oldInventory = _root.物品栏;

        // 设置 ext 数据；空药剂槽的 affinity 也必须按 v3 原样往返。
        _root.物品栏 = sm.initInventory();
        var affinity:Object = buildEmptyDrugLoadoutV3();
        affinity.slots[4] = {
            itemKey:"普通hp药剂", lastDepletedSequence:7
        };
        affinity.nextDepletedSequence = 8;
        _root._saveExt = {
            modA:{enabled:true}, customData:42, drugLoadout:affinity,
            skillFeatures:{v:1,disabledIds:{}}
        };

        _root._saveExt.skillFeatures.disabledIds["impact_chain.half_reload"]=true;
        var mydata:Object = sm.packGameState();
        assert(mydata.ext != undefined, "ext_roundtrip: ext exists in packed data");
        assert(mydata.ext.customData == 42, "ext_roundtrip: ext.customData preserved");
        assert(mydata.ext.skillFeatures.v==1 && mydata.ext.skillFeatures.disabledIds["impact_chain.half_reload"]===true,
            "ext_roundtrip: child preference is preserved by production packGameState");
        assert(mydata.ext.drugLoadout.version == 3
                && mydata.ext.drugLoadout.slots[4].itemKey == "普通hp药剂"
                && mydata.ext.drugLoadout.slots[4].lastDepletedSequence == 7
                && mydata.ext.drugLoadout.nextDepletedSequence == 8,
            "ext_roundtrip: pack preserves canonical v3 empty-slot affinity without downgrade");
        assert(mydata.reserved != undefined, "ext_roundtrip: reserved exists in packed data");

        // 清空后解包恢复
        _root._saveExt = undefined;
        sm.unpackGameState(mydata);
        assert(_root._saveExt != undefined, "ext_roundtrip: _saveExt restored after unpack");
        assert(_root._saveExt.customData == 42, "ext_roundtrip: _saveExt.customData restored");
        assert(_root._saveExt.skillFeatures.v==1 && _root._saveExt.skillFeatures.disabledIds["impact_chain.half_reload"]===true,
            "ext_roundtrip: child preference survives production unpack after extension restore");
        assert(_root._saveExt.drugLoadout.version == 3
                && _root._saveExt.drugLoadout.slots[4].itemKey == "普通hp药剂"
                && _root._saveExt.drugLoadout.slots[4].lastDepletedSequence == 7,
            "ext_roundtrip: unpack restores v3 affinity metadata exactly");

        _root._saveExt = oldExt;
        _root.物品栏 = oldInventory;
    }

    private static function test_unpack_restores_pending_stage_settlement():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();
        var oldRewards:Object = _root.关卡可获得奖励品;
        var oldBattle:Object = _root.当前为战斗地图;
        var oldCalibration:Object = _root.斗兽标定模式;
        var oldExt:Object = _root._saveExt;
        var oldInventory:Object = _root.物品栏;
        StageRunSession.testOnlyReset();
        try {
            assert(sm.loadFromMydata(buildValidMydata(),
                    "pending_settlement_fixture"),
                "unpack_stage_settlement: canonical save fixture loads");
            _root.关卡可获得奖励品 = [["普通hp药剂", 1, 1]];
            _root.当前为战斗地图 = false;
            _root.斗兽标定模式 = false;
            var began:Boolean = StageRunSession.begin(
                "持久化恢复测试", "困难", "");
            StageRunSession.finish("victory");
            assert(began && StageRunSession.prepareSettlement(),
                "unpack_stage_settlement: fixture freezes one persisted reward authority");

            var before:Object = StageRunSession.testOnlySnapshot();
            var settlementId:String = String(before.settlementId);
            var packed:Object = sm.packGameState();
            assert(settlementId != ""
                    && packed.ext.stageSettlement.pending.settlementId == settlementId
                    && packed.ext.stageSettlement.pending.remainingCount == 1,
                "unpack_stage_settlement: packed ext carries the exact pending settlement");

            StageRunSession.testOnlyReset();
            _root._saveExt = {};
            assert(sm.unpackGameState(packed),
                "unpack_stage_settlement: unpack succeeds with pending settlement");
            var restored:Object = StageRunSession.testOnlySnapshot();
            assert(restored != null && restored.settlement == "rewards_pending"
                    && restored.returnRequested === true
                    && restored.settlementId == settlementId
                    && restored.remainingRewards == 1
                    && restored.report.stageName == "持久化恢复测试"
                    && restored.inventory.getItem("0").name == "普通hp药剂",
                "unpack_stage_settlement: SaveManager reconnects exact pending authority and inventory");
        } finally {
            StageRunSession.testOnlyReset();
            _root.关卡可获得奖励品 = oldRewards;
            _root.当前为战斗地图 = oldBattle;
            _root.斗兽标定模式 = oldCalibration;
            _root._saveExt = oldExt;
            _root.物品栏 = oldInventory;
        }
    }

    private static function test_drug_schema_unmarked_discards_ghost_and_is_idempotent():Void {
        var sm:SaveManager = SaveManager.getInstance();
        var md:Object = buildValidMydata();
        md.ext = {};
        var legacySlots:Object = {};
        legacySlots["0"] = {name:"旧槽0", value:1};
        legacySlots["3"] = {name:"旧槽3", value:1};
        legacySlots["4"] = {name:"历史ghost4", value:1};
        legacySlots["7"] = {name:"历史ghost7", value:1};
        legacySlots["01"] = {name:"非规范键", value:1};
        md.inventory.药剂栏 = legacySlots;

        var first:Object = sm.normalizeDrugLoadoutSchema(md);
        assert(first.ok && first.changed && md.ext.drugLoadout.version == 3
                && md.ext.drugLoadout.slots.length == 8,
            "drug_schema_unmarked: installs canonical v3 feature and reports one migration");
        assert(md.inventory.药剂栏["0"].name == "旧槽0"
                && md.inventory.药剂栏["3"].name == "旧槽3",
            "drug_schema_unmarked: preserves canonical legacy slots 0..3");
        assert(md.inventory.药剂栏["4"] == undefined
                && md.inventory.药剂栏["7"] == undefined
                && md.inventory.药剂栏["01"] == undefined,
            "drug_schema_unmarked: deletes every hidden or noncanonical legacy key");

        var second:Object = sm.normalizeDrugLoadoutSchema(md);
        assert(second.ok && !second.changed,
            "drug_schema_unmarked: a second normalization is idempotent");
    }

    private static function test_drug_schema_v2_migrates_to_v3_and_preserves_eight():Void {
        var sm:SaveManager = SaveManager.getInstance();
        var md:Object = buildValidMydata();
        md.ext = {drugLoadout:{version:2, activeBank:1}};
        var v2Drugs:Object = {};
        v2Drugs["0"] = {name:"普通hp药剂", value:1};
        v2Drugs["4"] = {name:"普通mp药剂", value:1};
        v2Drugs["7"] = {name:"抗生素", value:1};
        v2Drugs["8"] = {name:"越界", value:1};
        md.inventory.药剂栏 = v2Drugs;

        var result:Object = sm.normalizeDrugLoadoutSchema(md);
        assert(result.ok && result.changed
                && md.ext.drugLoadout.version == 3
                && md.inventory.药剂栏["0"].name == "普通hp药剂"
                && md.inventory.药剂栏["4"].name == "普通mp药剂"
                && md.inventory.药剂栏["7"].name == "抗生素",
            "drug_schema_v2_to_v3: migrates marker and preserves all eight physical positions");
        assert(md.inventory.药剂栏["8"] == undefined,
            "drug_schema_v2_to_v3: removes out-of-range data without touching 0..7");
        assert(md.ext.drugLoadout.activeBank == undefined
                && md.ext.drugLoadout.slots[0].itemKey == "普通hp药剂"
                && md.ext.drugLoadout.slots[4].itemKey == "普通mp药剂"
                && md.ext.drugLoadout.slots[7].itemKey == "抗生素"
                && md.ext.drugLoadout.slots[0].lastDepletedSequence == 0
                && md.ext.drugLoadout.nextDepletedSequence == 1,
            "drug_schema_v2_to_v3: seeds occupied affinity and strips session-only activeBank");
        assert(sm.initInventory().药剂栏.capacity == 8,
            "drug_schema_v2_to_v3: newly initialized drug inventory owns eight physical slots");
        trace("[OWNED_FIXTURE_DIAG] drug capacity=" + sm.initInventory().药剂栏.capacity);
        assert(!sm.normalizeDrugLoadoutSchema(md).changed,
            "drug_schema_v2_to_v3: canonical v3 result remains stable on roundtrip");
    }

    private static function test_drug_schema_future_version_fails_closed():Void {
        var sm:SaveManager = SaveManager.getInstance();
        var md:Object = buildValidMydata();
        var futureItem:Object = {name:"未来槽", value:1};
        md.ext = {drugLoadout:{version:4}};
        var futureDrugs:Object = {};
        futureDrugs["7"] = futureItem;
        futureDrugs["8"] = {name:"未来扩展", value:1};
        md.inventory.药剂栏 = futureDrugs;

        var result:Object = sm.normalizeDrugLoadoutSchema(md);
        assert(!result.ok && !result.changed
                && result.error == "future_drug_loadout_version",
            "drug_schema_future: future feature versions fail closed");
        assert(md.inventory.药剂栏["7"] === futureItem
                && md.inventory.药剂栏["8"] != undefined
                && md.ext.drugLoadout.version == 4,
            "drug_schema_future: rejection is non-destructive and never downgrades data");
    }
    private static function setUpForLoadTest():Void {
        // 环境 stub
        if (_root.存档系统 == undefined) _root.存档系统 = {};
        if (typeof _root.发布消息 != "function") _root.发布消息 = function(s) {};
        // unpackGameState 依赖
        if (typeof _root.根据等级得升级所需经验 != "function") _root.根据等级得升级所需经验 = function(lv) { return 999999; };
        if (typeof _root.更新主角被动技能 != "function") _root.更新主角被动技能 = function() {};
        if (typeof _root.初始化主角技能表 != "function") _root.初始化主角技能表 = function() {};
        if (_root.基建系统 == undefined) _root.基建系统 = { infrastructure: {} };
        // loadFromMydata 副作用链
        if (typeof _root.UpdateTaskProgress != "function") _root.UpdateTaskProgress = function() {};
        if (typeof _root.检查任务数据完整性 != "function") _root.检查任务数据完整性 = function() {};
        if (_root.UI系统 == undefined) _root.UI系统 = {};
        if (typeof _root.载入新佣兵库数据 != "function") _root.载入新佣兵库数据 = function() {};
        if (typeof _root.是否达成任务检测 != "function") _root.是否达成任务检测 = function() {};
        // 单例状态重置
        var sm:SaveManager = SaveManager.getInstance();

        sm.clearPendingDrugLoadoutMigration();
        sm.clearPendingRewardInboxMigration();
        // _root 状态隔离
        _root.mydata = undefined;
        _root.角色名 = undefined;
    }

    // 现役 DrugInputService 拒绝空目标药剂组；夹具须提供可切换的第二组。
    private static function bankSwitchFixture():Object {
        return {药剂组切换冷却时间:3000, 物品栏:{药剂栏:{getItem:function(slot:String):Object {
            return {name:"普通hp药剂", value:1};
        }}}};
    }

    private static function armBankTwoAndAllDrugCooldowns():Void {
        ManualCooldownService.resetForTests();
        ManualCooldownService.setSchedulerForTests(function(callback:Function):Void {});
        DrugInputService.resetSession();
        DrugInputService.updateSwitch(
            {hp:100}, true, true, bankSwitchFixture(), null);
        for (var lane:Number = 0; lane < 4; lane++) {
            ManualCooldownService.start(ManualCooldownService.drugKey(lane), 3000);
        }
    }

    private static function allDrugCooldownsReady(expected:Boolean):Boolean {
        if (ManualCooldownService.isReady(ManualCooldownService.drugSwitchKey()) != expected) {
            return false;
        }
        for (var lane:Number = 0; lane < 4; lane++) {
            if (ManualCooldownService.isReady(ManualCooldownService.drugKey(lane)) != expected) {
                return false;
            }
        }
        return true;
    }

    private static function buildValidMydata():Object {
        var md:Object = {};
        md.version = "3.0";
        md.lastSaved = "2026-01-01 00:00:00";
        md[0] = ["测试角色", "男", 1000, 10, 500, 170, 5, "无", 10000, 0, [], 0, [], ""];
        md[1] = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
        md[2] = null;
        md[3] = 0;
        md[4] = [[], 0];
        md[5] = [];
        md[6] = null;
        md[7] = [0, 0, 0, 0, 0];
        md.inventory = { 背包:[], 装备栏:{}, 药剂栏:[], 仓库:[], 战备箱:[] };
        md.collection = { 材料:{}, 情报:{} };
        md.infrastructure = {};
        md.others = {设置:{setGlobalVolume:42,setBGMVolume:55,性能等级上限:1,
            是否阴影:true,是否视觉元素:true,cameraZoomToggle:true,basicZoomScale:1.2,
            开启昼夜系统:true,暂停昼夜系统:false,使用滤镜渲染:true,立绘类型:1,
            jukeboxOverride:false,jukeboxTrueRandom:false,jukeboxPlayMode:"albumLoop",levelUpPolicy:"immediate"}};
        md.tasks = { tasks_to_do:[], tasks_finished:{}, task_chains_progress:{} };
        md.pets = { 宠物信息:[[], [], [], [], []], 宠物领养限制:5 };
        md.shop = { 商城已购买物品:[], 商城购物车:[] };
        md.ext = {drugLoadout:buildEmptyDrugLoadoutV3(),
            rewardInbox:buildEmptyRewardInboxV1()};
        md.reserved = {};
        return md;
    }

    // ── Phase 1: loadFromMydata 测试用例 ──

    /** 真实重建路径；不以 panel 的 replacePlayerContext 替身证明角色隔离。 */
    private static function test_replacePlayerContext_isolates_character_and_temporary_run():Void {
        var keys:Array = ["savePath", "gameworld", "场景转换中", "当前为战斗地图",
            "基础身价值", "允许存档", "限制系统", "转场景数据", "转场景记录数据第一次记录",
            "新出生", "当前关卡名", "当前关卡难度", "当前通关的关卡", "难度等级",
            "关卡地图帧值", "场景进入位置名", "关卡可获得奖励品",
            "是否达成任务检测", "__contextTaskUi", "特殊操作单位"];
        var previous:Object = {};
        var key:String;
        for (var i:Number = 0; i < keys.length; i++) {
            key = keys[i]; previous[key] = _root[key];
        }
        var sm:SaveManager = SaveManager.getInstance();
        var world:MovieClip;
        // 测试暂存定义的私有缓存；不替换 ready/accept/replacePlayerContext 的真实实现。
        var trialDefinition:Object = org.flashNight.arki.scene.LeeTrialDefinition;
        var manager:Object = sm;
        var priorTicket:Object = manager._transfer;
        var previousTrialData:Object = trialDefinition["_data"];
        var previousTrialLoading:Boolean = trialDefinition["_loading"];
        setUpForLoadTest();
        try {
            StageRunSession.testOnlyReset();
            _root._saveExt = {};
            _root.gameworld = undefined;
            _root.当前为战斗地图 = false;
            _root.场景转换中 = true;
            _root.限制系统 = undefined;
            _root.基础身价值 = 1000;
            var initialWrites:Number = wireCalls.length;
            _root.是否达成任务检测 = function():Void {
                _root.__contextTaskUi = {slot:String(_root.savePath),
                    taskCount:_root.tasks_to_do.length, mainline:_root.主线任务进度,
                    completed:_root.tasks_finished["21"]};
            };

            var a:Object = buildValidMydata();
            a[0][0] = "书架测试甲"; a[0][2] = 1111; a[0][6] = 42;
            a[0][9] = 1234; a[3] = 77;
            a[5] = [["甲技能", 3, true, "", true]];
            a.tasks.tasks_to_do = [{id:"22"}];
            a.tasks.tasks_finished["21"] = true;
            a.tasks.task_chains_progress = {主线:77, 支线:3};
            a.shop.商城购物车 = ["甲商品"];
            a.pets.宠物信息[0] = ["甲宠物"];
            a.ext.isolationProbe = "甲";
            var b:Object = buildValidMydata();
            b[0][0] = "书架测试乙"; b[0][2] = 2222; b[0][6] = 7;
            b.ext.isolationProbe = "乙";
            var slotA:String = TEST_SLOT + "_context_a";
            var slotB:String = TEST_SLOT + "_context_b";
            var runSlot:String = "bookrun_cf7_savemanager_fixture";

            assert(handoff(slotA, a, null)
                    && _root.savePath == slotA && _root.角色名 == "书架测试甲",
                "replace_context: adopts permanent A while the transition covers the destroyed world");
            world = _root.createEmptyMovieClip("__bookshelfContextWorld", _root.getNextHighestDepth());
            _root.gameworld = world;
            assert(!handoff(slotB, b, null)
                    && _root.savePath == slotA && _root.金钱 == 1111,
                "replace_context: a real surviving world rejects adoption without clearing A");
            world.removeMovieClip();
            _root.gameworld = undefined;
            assert(!handoff("../invalid", b, null)
                    && _root.savePath == slotA && _root._saveExt.isolationProbe == "甲",
                "replace_context: noncanonical slot rejects before clearing character memory");
            assert(!handoff(slotB, {}, null)
                    && _root.技能点数 == 42 && _root.主角技能表[0][0] == "甲技能",
                "replace_context: malformed snapshot preserves the current character");
            var internals:Object = sm; internals._active = {};
            assert(!handoff(slotB, b, null) && _root.savePath == slotA,
                "replace_context: in-flight save cannot change its owning slot");
            internals._active = null;

            assert(handoff(slotB, b, null)
                    && _root.savePath == slotB && _root.角色名 == "书架测试乙"
                    && _root.金钱 == 2222 && _root.技能点数 == 7,
                "replace_context: B replaces identity and balances");
            assert(_root.tasks_finished["21"] == undefined
                    && _root.商城购物车.length == 0 && _root.宠物信息[0].length == 0
                    && _root.主角技能表.length == 0 && _root._saveExt.isolationProbe == "乙",
                "replace_context: tasks, shop, pets, skills and ext from A do not leak into B");

            assert(handoff(slotA, a, null)
                    && _root.__contextTaskUi.slot == slotA && _root.__contextTaskUi.taskCount == 1
                    && _root.__contextTaskUi.mainline == 77 && _root.__contextTaskUi.completed == true
                    && _root.虚拟币 == 1234,
                "replace_context: prime populated task state, HUD projection and K balance before entering the book");
            armBankTwoAndAllDrugCooldowns();
            _root.转场景数据 = [99, 88, "长枪"];
            _root.特殊操作单位 = "敌人-李小龙";
            var run:Object = {slot:runSlot, originSlot:slotA, bookId:"repair-campus", status:"active", seed:7};
            assert(handoff(runSlot, null, run)
                    && _root.savePath == runSlot && _root.角色名 == "Andy Law"
                    && _root.等级 == 1 && _root.金钱 == 8000 && _root.技能点数 == 120
                    && _root.虚拟币 == 0,
                "replace_context: temporary Andy receives independent initial balances");
            assert(_root.tasks_to_do.length == 0 && _root.tasks_finished["21"] == undefined
                    && _root.task_chains_progress.主线 == undefined
                    && _root.task_chains_progress.支线 == undefined && _root.主线任务进度 == 0
                    && _root.__contextTaskUi.slot == runSlot && _root.__contextTaskUi.taskCount == 0
                    && _root.__contextTaskUi.mainline == 0 && _root.__contextTaskUi.completed == undefined,
                "replace_context: empty book tasks refresh the HUD instead of retaining the permanent delivery notice");
            assert(_root.物品栏.装备栏.getItem("上装装备").name == "白色中山上装"
                    && _root.物品栏.装备栏.getItem("下装装备").name == "Andy工装裤"
                    && _root.物品栏.装备栏.getItem("脚部装备").name == "黑色板鞋",
                "replace_context: starter equipment uses the real BaseItem and EquipmentInventory path");
            trace("[OWNED_FIXTURE_DIAG] starter names=" + _root.物品栏.装备栏.getItem("上装装备").name
                + "," + _root.物品栏.装备栏.getItem("下装装备").name + "," + _root.物品栏.装备栏.getItem("脚部装备").name);
            assert(_root.主角技能表.length == 80 && _root.主角技能表[0][0] == ""
                    && _root.商城购物车.length == 0 && _root.宠物信息[0].length == 0
                    && _root._saveExt.isolationProbe == undefined
                    && _root._saveExt.bookRun !== run && _root._saveExt.bookRun.originSlot == slotA,
                "replace_context: temporary state starts clean and owns a detached run record");
            assert(_root.特殊操作单位 == "" && _root.转场景数据[0] == 0 && _root.转场景数据[1] == 0
                    && DrugInputService.getActiveBank() == 0 && allDrugCooldownsReady(true),
                "replace_context: carry-over HP/MP and drug session are reset");

            _root.金钱 = 999999; _root.技能点数 = 999;
            _root.虚拟币 = 1399;
            _root.主角技能表[0][0] = "局内技能";
            _root.tasks_finished["局内任务"] = true;
            _root.商城购物车.push("局内商品");
            assert(handoff(slotA, a, null)
                    && _root.金钱 == 1111 && _root.技能点数 == 42
                    && _root.虚拟币 == 1234 && _root.tasks_to_do.length == 1
                    && _root.task_chains_progress.主线 == 77 && _root.task_chains_progress.支线 == 3
                    && _root.__contextTaskUi.slot == slotA && _root.__contextTaskUi.taskCount == 1
                    && _root.__contextTaskUi.mainline == 77 && _root.__contextTaskUi.completed == true
                    && _root.主角技能表[0][0] == "甲技能" && _root.tasks_finished["21"] == true
                    && _root.tasks_finished["局内任务"] == undefined
                    && _root.商城购物车.length == 1 && _root.商城购物车[0] == "甲商品"
                    && _root.宠物信息[0][0] == "甲宠物" && _root._saveExt.bookRun == undefined,
                "replace_context: returning to A discards run balances and restores character domains");
            assert(a[0][2] == 1111 && a[0][9] == 1234 && b[0][2] == 2222 && run.status == "active"
                    && a.ext.bookRun == undefined && b.ext.bookRun == undefined,
                "replace_context: temporary mutations do not rewrite permanent input snapshots");
            var leeRun:Object = {slot:runSlot, originSlot:slotA, bookId:"lee-trial",
                status:"active", outcome:"active", seed:17, debug:true, probe:{value:5}};
            trialDefinition["_data"] = null;
            trialDefinition["_loading"] = false;
            assert(!org.flashNight.arki.scene.LeeTrialDefinition.ready()
                    && !handoff(runSlot, null, leeRun)
                    && _root.savePath == slotA && _root.角色名 == "书架测试甲"
                    && _root.金钱 == 1111 && _root.主角技能表[0][0] == "甲技能"
                    && _root._saveExt.isolationProbe == "甲",
                "replace_context_lee: unloaded definition refuses entry before clearing the origin");
            var trialConfig:Object = {schema:"lee-trial.v1", id:"lee-trial", stageName:"Lee试战",
                actor:{identifier:"敌人-李小龙", name:"Lee", level:30, height:185, gender:"男"},
                stages:[{BasicInformation:{Background:"flashswf/backgrounds/gk15_1_BG.swf",
                    EndFrame:"房间", PlayerX:230, PlayerY:470},
                    Wave:{SubWave:[{EnemyGroup:{Enemy:[{Type:"兵种47", Level:20, Quantity:2,
                        Parameters:{不掉钱:true, 不掉装备:true, 最小经验值:0, 最大经验值:0, 掉落物:[]}}]}}]},
                    Instances:{Instance:[]}, Pickups:{Pickup:[]}}]};
            assert(org.flashNight.arki.scene.LeeTrialDefinition.accept(trialConfig)
                    && org.flashNight.arki.scene.LeeTrialDefinition.ready(),
                "replace_context_lee: real definition validator admits the isolated test configuration");
            var ticket:Object = {admission:credentials(runSlot,0),adopted:false};
            manager._transfer = ticket;
            assert(sm.replacePlayerContext(runSlot, null, leeRun)
                    && _root.savePath == runSlot && _root.角色名 == "Lee"
                    && _root.等级 == 30 && _root.身高 == 185 && _root.性别 == "男"
                    && _root.脸型 == "" && _root.发型 == "" && _root.特殊操作单位 == "",
                "replace_context_lee: ready configuration initializes Lee without a persistent cheat actor");
            assert(_root.金钱 == 0 && _root.虚拟币 == 0 && _root.技能点数 == 0 && _root.经验值 == 0,
                "replace_context_lee: temporary Lee inherits no permanent currency, skill points or experience");
            var equippedCount:Number = 0;
            var equipped:Object = _root.物品栏.装备栏.toObject();
            for (var equipmentKey:String in equipped) equippedCount++;
            var learnedCount:Number = 0;
            for (var skillIndex:Number = 0; skillIndex < _root.主角技能表.length; skillIndex++) {
                if (_root.主角技能表[skillIndex][0] != "") learnedCount++;
            }
            assert(equippedCount == 0 && _root.物品栏.背包.size() == 0
                    && _root.主角技能表.length == 80 && learnedCount == 0
                    && _root.快捷技能栏1 == "" && _root.快捷技能栏2 == "",
                "replace_context_lee: no generic starter equipment or learned hero skill enters the trial");
            assert(_root._saveExt.bookRun !== leeRun
                    && _root._saveExt.bookRun.probe !== leeRun.probe
                    && _root._saveExt.bookRun.bookId == "lee-trial"
                    && _root._saveExt.bookRun.originSlot == slotA,
                "replace_context_lee: trial identity owns a deep detached run record");
            assert(sm.hasProtectedCommit() && !sm.canBeginCheckpoint() && !sm.canBeginSettingsWrite()
                    && sm.checkpoint("ui.fade_out",{kind:"create"}) == "busy" && !sm.assetWritesBlocked(),
                "replace_context_lee: adopted destination admits initialization but fences other publication");
            ticket.admission.saveId = "33333333333333333333333333333333";
            assert(sm.assetWritesBlocked(), "replace_context_lee: mismatched admission never permits assets");
            ticket.admission.saveId = manager._store.saveId;
            trialDefinition["_data"].assault = {reviveCoins:4,boltsPerRoom:5,awakeningHits:2};
            assert(org.flashNight.arki.scene.LeeAssaultService.prepare(_root._saveExt.bookRun)
                    && org.flashNight.arki.scene.LeeAssaultService.prepare(_root._saveExt.bookRun)
                    && ItemUtil.getTotal("复活币") == 4 && sm.hasPendingChanges(),
                "replace_context_lee: true chapter allowance grants once and dirties the adopted role");
            sm.endTransfer();
            _root._saveExt.bookRun.probe.value = 99;
            _root.金钱 = 999999; _root.技能点数 = 999; _root.特殊操作单位 = "敌人-李小龙";
            assert(handoff(slotA, a, null)
                    && _root.savePath == slotA && _root.角色名 == "书架测试甲" && _root.等级 == 10
                    && _root.金钱 == 1111 && _root.虚拟币 == 1234 && _root.技能点数 == 42
                    && _root.主角技能表[0][0] == "甲技能" && _root._saveExt.isolationProbe == "甲"
                    && _root._saveExt.bookRun == undefined && _root.特殊操作单位 == "",
                "replace_context_lee: returning restores origin identity and removes all Lee control residue");
            assert(leeRun.probe.value == 5 && leeRun.bookId == "lee-trial"
                    && a[0][0] == "书架测试甲" && a[0][2] == 1111 && a[5][0][0] == "甲技能"
                    && a.ext.bookRun == undefined,
                "replace_context_lee: run mutation never changes its input or the permanent snapshot");
            assert(wireCalls.length == initialWrites,
                "replace_context: adoption only changes memory and never writes a player slot");
        } finally {
            manager._transfer = priorTicket;
            trialDefinition["_data"] = previousTrialData;
            trialDefinition["_loading"] = previousTrialLoading;
            if (world._parent != undefined) world.removeMovieClip();

            StageRunSession.testOnlyReset();
            ManualCooldownService.resetForTests();
            for (var j:Number = 0; j < keys.length; j++) {
                key = keys[j]; _root[key] = previous[key];
            }
        }
    }

    /** Use production unpack/pack and real context reset; no reference-only roundtrip. */
    private static function test_quickItem4_unpack_pack_and_context():Void {
        var beforePassed:Number=passedCount, beforeTotal:Number=testCount;
        var keys:Array=["savePath","gameworld","场景转换中","当前为战斗地图","基础身价值",
            "允许存档","限制系统","转场景数据","转场景记录数据第一次记录","新出生",
            "当前关卡名","当前关卡难度","当前通关的关卡","难度等级","关卡地图帧值",
            "场景进入位置名","关卡可获得奖励品","快捷物品栏4","特殊操作单位"];
        var saved:Object={};
        for(var k:Number=0;k<keys.length;k++) saved[keys[k]]=_root[keys[k]];
        var sm:SaveManager=SaveManager.getInstance();
        setUpForLoadTest();
        try {
            StageRunSession.testOnlyReset();
            _root.gameworld=undefined;_root.当前为战斗地图=false;_root.场景转换中=true;
            _root.限制系统=undefined;_root.基础身价值=1000;
            var initialWrites:Number = wireCalls.length;
            var cases:Array=[{name:"nonempty",present:true,value:"普通hp药剂"},
                {name:"null",present:true,value:null},{name:"empty",present:true,value:""},
                {name:"legacy28",present:false,value:null}];
            for(var i:Number=0;i<cases.length;i++) {
                var c:Object=cases[i];var data:Object=buildValidMydata();
                if(c.present) data[1][28]=c.value;
                _root.快捷物品栏4="previous_character_residue";
                var unpacked:Boolean=sm.unpackGameState(data);
                assert(unpacked && _root.快捷物品栏4===c.value,
                    "quick_item4_"+c.name+": production unpack overwrites the previous character value with exact representation");
                var packed:Object=sm.packGameState();
                assert(packed[1].length==29 && packed[1][28]===c.value
                        && data[1].length==(c.present ? 29 : 28),
                    "quick_item4_"+c.name+": production pack preserves the value without extending the input array");
                _root.快捷物品栏4="another_character_residue";
                var replaced:Boolean=handoff(TEST_SLOT+"_quick4_"+i,data,null);
                packed=sm.packGameState();
                assert(replaced && _root.savePath===TEST_SLOT+"_quick4_"+i
                        && _root.快捷物品栏4===c.value && packed[1][28]===c.value,
                    "quick_item4_"+c.name+": real context reset then load restores the destination and cannot leak old memory");
            }
            assert(wireCalls.length == initialWrites,
                "quick_item4_context: unpack, pack and replacement never write a player slot");
        } finally {
            StageRunSession.testOnlyReset();
            for(k=0;k<keys.length;k++) _root[keys[k]]=saved[keys[k]];
        }
        var total:Number=testCount-beforeTotal, passed:Number=passedCount-beforePassed;
        trace("SaveManagerQuickItem4Tests END: "+passed+"/"+total+" passed, "+(total-passed)+" failed");
    }

    /** Exact production reader/packer; memory-only, never flushes a player slot. */
    private static function test_growth_conservation_and_rejection():Void {
        var beforePassed:Number = passedCount, beforeTotal:Number = testCount;
        var keys:Array = ["savePath", "gameworld", "场景转换中", "当前为战斗地图", "基础身价值",
            "允许存档", "限制系统", "转场景数据", "转场景记录数据第一次记录", "新出生",
            "当前关卡名", "当前关卡难度", "当前通关的关卡", "难度等级", "关卡地图帧值",
            "场景进入位置名", "关卡可获得奖励品", "等级", "经验值", "技能点数", "金钱", "虚拟币", "身价", "mydata",
            "_launcherSaveDecision", "_launcherSnapshot", "_launcherSnapshotSource", "_saveRestoreError"];
        var saved:Object = {};
        for (var k:Number = 0; k < keys.length; k++) saved[keys[k]] = _root[keys[k]];
        var sm:SaveManager = SaveManager.getInstance();
        setUpForLoadTest();
        try {
            StageRunSession.testOnlyReset();
            _root.gameworld = undefined; _root.场景转换中 = true; _root.当前为战斗地图 = false;
            _root.限制系统 = undefined; _root.基础身价值 = 1000;
            var initialWrites:Number = wireCalls.length;
            var cases:Array = [[1,0], [35,0], [40,0], [30,0], [60,0], [40,500], [40,33280499],
                [40,33280500], [40,33280501], [40,40000000], [60,200000000],
                [100,2000000000], [40,9007199254740991], ["40","40000000"]];
            for (var i:Number = 0; i < cases.length; i++) {
                var data:Object = buildValidMydata();
                data[0][3] = cases[i][0]; data[0][4] = cases[i][1];
                data[0][6] = 123; data[0][8] = 1000 * Number(cases[i][0]);
                data[0][2] = "9007199254740991"; data[0][9] = "1234";
                var expectedXp:Number = Number(cases[i][1]);
                assert(sm.loadFromMydata(data, "growth_fixture"), "growth_read_" + i + ": valid snapshot admitted");
                var packed:Object = sm.packGameState();
                assert(_root.等级 == Number(cases[i][0]) && _root.经验值 == expectedXp
                        && _root.技能点数 == 123 && _root.身价 == Number(cases[i][0]) * 1000
                        && packed[0][4] == expectedXp && packed[0][2] === 9007199254740991 && packed[0][9] === 1234,
                    "growth_roundtrip_" + i + ": XP/Lv/SP/net worth and balances exact; no level-derived clamp or grant");
                assert(sm.unpackGameState(packed) && _root.经验值 == expectedXp && _root.技能点数 == 123,
                    "growth_repeat_" + i + ": repeat unpack is idempotent");
            }
            var invalid:Array = [undefined, null, NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
                -1, 1.5, 9007199254740992, true, {}, [], "", "  ", "\t\r\n", "　", "broken"];
            var growthSlots:Array = [2,4,6,8,9];
            for (var si:Number = 0; si < growthSlots.length; si++) {
                for (i = 0; i < invalid.length; i++) {
                    if (growthSlots[si] == 8 && invalid[i] === 9007199254740992) continue;
                    data = buildValidMydata(); data[0][growthSlots[si]] = invalid[i];
                    _root.金钱 = 613; _root.虚拟币 = 917;
                    _root.等级 = 40; _root.经验值 = 40000000; _root.技能点数 = 123; _root.身价 = 40000;
                    var oldSlot:String = _root.savePath;
                    var oldData:Object = _root.mydata;
                    assert(!sm.unpackGameState(data) && !sm.loadFromMydata(data, "growth_invalid")
                            && !handoff(TEST_SLOT + "_growth_rejected", data, null),
                        "growth_reject_" + growthSlots[si] + "_" + i + ": corrupt growth rejected before direct, JSON and context replacement");
                    assert(_root.savePath == oldSlot && _root.mydata === oldData && _root.等级 == 40
                            && _root.金钱 === 613 && _root.虚拟币 === 917
                        && _root.经验值 == 40000000 && _root.技能点数 == 123 && _root.身价 == 40000,
                        "growth_preserve_" + growthSlots[si] + "_" + i + ": failed read preserves current character and snapshot");
                }
            }
            var independent:Array = [[0,0],[5000000,1],[9007199254740991,9007199254740992],
                ["5000","123456"],[17,9007199254740991*1000]];
            for (i = 0; i < independent.length; i++) {
                data = buildValidMydata(); data[0][3] = 35; data[0][4] = 0;
                data[0][6] = independent[i][0]; data[0][8] = independent[i][1];
                assert(sm.loadFromMydata(data,"independent_growth") && _root.等级 == 35 && _root.经验值 == 0
                        && _root.技能点数 == Number(independent[i][0]) && _root.身价 == Number(independent[i][1]),
                    "growth_independent_" + i + ": SP independent of level; worth has its finite derived-value domain");
                packed = sm.packGameState();
                assert(packed[0][6] == Number(independent[i][0]) && packed[0][8] == 35000,
                    "growth_independent_pack_" + i + ": SP retained, existing pack rederives worth");
            }
            data = buildValidMydata(); data[0][3] = 9007199254740991; data[0][4] = 0;
            data[0][8] = 1000 * data[0][3];
            var highLevelRead:Boolean = sm.unpackGameState(data);
            packed = sm.packGameState();
            assert(highLevelRead && packed[0][8] == data[0][8],
                "growth_large_derived_worth: safe saved level cannot produce a self-rejected worth");
            data = buildValidMydata(); data[0] = data[0].slice(0,8);
            assert(!sm.unpackGameState(data),"growth_tuple_missing_worth: all four growth slots required");
            _root.等级 = 40; _root.经验值 = 40000000; _root.技能点数 = 123; _root.身价 = 40000;
            resetBootstrap();
            data = buildValidMydata(); data[0][4] = Number.POSITIVE_INFINITY;
            oldData = _root.mydata;
            _root._launcherSaveDecision = "snapshot"; _root._launcherSnapshot = data;
            _root._launcherSnapshotSource = "json";
            sm.preload();
            assert(_root.mydata === oldData && !sm.loadAll() && _root.mydata === oldData
                    && _root.经验值 == 40000000,
                "growth_launcher_reject: protocol-2 admission and apply retain the old context");
            resetBootstrap();
            data = buildValidMydata(); data[0][4] = "4?0";
            _root._launcherSaveDecision = "snapshot"; _root._launcherSnapshot = data;
            _root._launcherSnapshotSource = "json";
            sm.preload();
            assert(sm.isRepairPending() && _root.mydata === oldData,
                "growth_repair_reject: a malformed numeric string cannot authorize an overwrite");
            resetBootstrap();
            data[0][4] = 40000000;
            _root._launcherSaveDecision = "snapshot"; _root._launcherSnapshot = data;
            _root._launcherSnapshotSource = "json";
            sm.preload(); sm.preload();
            assert(!sm.isRepairPending() && _root.mydata === data && data[0][4] == 40000000,
                "growth_repaired: exact recovered snapshot is admitted only once");
            resetBootstrap();
            data = buildValidMydata(); data[0][3] = 40; data[0][4] = 40000000;
            assert(handoff(TEST_SLOT + "_growth_origin", data, null)
                    && _root.经验值 == 40000000,
                "growth_context_origin: restoring origin keeps pending XP");
            var temporary:Object = buildValidMydata(); temporary[0][3] = 30; temporary[0][4] = 0;
            assert(handoff(TEST_SLOT + "_growth_temporary", temporary, null)
                    && _root.经验值 == 0 && handoff(TEST_SLOT + "_growth_origin", data, null)
                    && _root.经验值 == 40000000 && temporary[0][4] == 0 && data[0][4] == 40000000,
                "growth_context_isolation: temporary zero-XP actor never changes origin's pending XP");
            assert(wireCalls.length == initialWrites,
                "growth_memory_only: no real slot write during reader/packer/replacement checks");
        } finally {
             resetBootstrap(); StageRunSession.testOnlyReset();
            for (k = 0; k < keys.length; k++) _root[keys[k]] = saved[keys[k]];
        }
        var total:Number = testCount - beforeTotal, passed:Number = passedCount - beforePassed;
        trace("SaveGrowthConservationTests END: " + passed + "/" + total + " passed, " + (total-passed) + " failed");
    }

    private static function test_loadFromMydata_v3_succeeds():Void {
        setUpForLoadTest();
        var md:Object = buildValidMydata();
        md[0][0] = "成功角色";
        var sm:SaveManager = SaveManager.getInstance();
        var ok:Boolean = sm.loadFromMydata(md);
        assert(ok == true, "loadFromMydata_v3_succeeds: should return true");
        assert(_root.角色名 == "成功角色", "loadFromMydata_v3_succeeds: 角色名 set");
    }

    private static function test_loadFromMydata_rejects_non_3_0():Void {
        setUpForLoadTest();
        var md:Object = buildValidMydata();
        md.version = "2.7";
        var sm:SaveManager = SaveManager.getInstance();
        var ok:Boolean = sm.loadFromMydata(md);
        assert(ok == false, "loadFromMydata_rejects_non_3_0: should return false");
    }

    private static function test_loadFromMydata_rejects_missing_inventory():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();

        // 缺 背包
        var md1:Object = buildValidMydata();
        delete md1.inventory.背包;
        assert(sm.loadFromMydata(md1) == false, "loadFromMydata_rejects_missing_inventory: 背包");

        // 缺 装备栏
        var md2:Object = buildValidMydata();
        delete md2.inventory.装备栏;
        assert(sm.loadFromMydata(md2) == false, "loadFromMydata_rejects_missing_inventory: 装备栏");

        // 缺 药剂栏
        var md3:Object = buildValidMydata();
        delete md3.inventory.药剂栏;
        assert(sm.loadFromMydata(md3) == false, "loadFromMydata_rejects_missing_inventory: 药剂栏");

        // 缺 仓库
        var md4:Object = buildValidMydata();
        delete md4.inventory.仓库;
        assert(sm.loadFromMydata(md4) == false, "loadFromMydata_rejects_missing_inventory: 仓库");

        // 缺 战备箱
        var md5:Object = buildValidMydata();
        delete md5.inventory.战备箱;
        assert(sm.loadFromMydata(md5) == false, "loadFromMydata_rejects_missing_inventory: 战备箱");
    }

    private static function test_loadFromMydata_rejects_short_slot0():Void {
        setUpForLoadTest();
        var md:Object = buildValidMydata();
        md[0] = ["角色", "男", 1000]; // length=3 < 14
        var sm:SaveManager = SaveManager.getInstance();
        assert(sm.loadFromMydata(md) == false, "loadFromMydata_rejects_short_slot0: length < 14");
    }

    private static function test_loadFromMydata_rejects_missing_mainline():Void {
        setUpForLoadTest();
        var md:Object = buildValidMydata();
        delete md[3];
        var sm:SaveManager = SaveManager.getInstance();
        assert(sm.loadFromMydata(md) == false, "loadFromMydata_rejects_missing_mainline: mydata[3] undefined");
    }

    private static function test_loadFromMydata_rejects_missing_tasks():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();

        // 整体缺失
        var md1:Object = buildValidMydata();
        delete md1.tasks;
        assert(sm.loadFromMydata(md1) == false, "rejects_missing_tasks: tasks undefined");

        // 缺 tasks_to_do
        var md2:Object = buildValidMydata();
        delete md2.tasks.tasks_to_do;
        assert(sm.loadFromMydata(md2) == false, "rejects_missing_tasks: tasks_to_do undefined");

        // 缺 tasks_finished
        var md3:Object = buildValidMydata();
        delete md3.tasks.tasks_finished;
        assert(sm.loadFromMydata(md3) == false, "rejects_missing_tasks: tasks_finished undefined");

        // 缺 task_chains_progress
        var md4:Object = buildValidMydata();
        delete md4.tasks.task_chains_progress;
        assert(sm.loadFromMydata(md4) == false, "rejects_missing_tasks: task_chains_progress undefined");
    }

    private static function test_loadFromMydata_rejects_missing_pets():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();

        var md1:Object = buildValidMydata();
        delete md1.pets;
        assert(sm.loadFromMydata(md1) == false, "rejects_missing_pets: pets undefined");

        var md2:Object = buildValidMydata();
        delete md2.pets.宠物信息;
        assert(sm.loadFromMydata(md2) == false, "rejects_missing_pets: 宠物信息 undefined");

        var md3:Object = buildValidMydata();
        delete md3.pets.宠物领养限制;
        assert(sm.loadFromMydata(md3) == false, "rejects_missing_pets: 宠物领养限制 undefined");
    }

    private static function test_loadFromMydata_rejects_missing_shop():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();

        var md1:Object = buildValidMydata();
        delete md1.shop;
        assert(sm.loadFromMydata(md1) == false, "rejects_missing_shop: shop undefined");

        var md2:Object = buildValidMydata();
        delete md2.shop.商城已购买物品;
        assert(sm.loadFromMydata(md2) == false, "rejects_missing_shop: 商城已购买物品 undefined");

        var md3:Object = buildValidMydata();
        delete md3.shop.商城购物车;
        assert(sm.loadFromMydata(md3) == false, "rejects_missing_shop: 商城购物车 undefined");
    }

    private static function test_loadFromMydata_optional_stats():Void {
        setUpForLoadTest();
        var md:Object = buildValidMydata();
        delete md.others;
        var sm:SaveManager = SaveManager.getInstance();
        assert(sm.loadFromMydata(md) && _root.killStats.total === 0 && _root.killStats.byType != null
                && _root.mydata === md,
            "loadFromMydata_optional_stats: an older slot without stats loads into a fresh mapping");
    }

    private static function test_loadFromMydata_resets_dirty():Void {
        setUpForLoadTest();
        _root.存档系统.dirtyMark = true;
        var md:Object = buildValidMydata();
        var sm:SaveManager = SaveManager.getInstance();
        sm.loadFromMydata(md);
        assert(_root.存档系统.dirtyMark == false, "loadFromMydata_resets_dirty: dirtyMark cleared");
    }

    private static function test_loadFromMydata_populates_tasks_pets_shop():Void {
        setUpForLoadTest();
        var md:Object = buildValidMydata();
        md.tasks.tasks_to_do = [{id:"t1"}];
        md.tasks.tasks_finished = {t0:1};
        md.tasks.task_chains_progress = {主线:7};
        md.pets.宠物信息 = [["petA"]];
        md.pets.宠物领养限制 = 3;
        md.shop.商城已购买物品 = ["itemX"];
        md.shop.商城购物车 = ["cartY"];

        var sm:SaveManager = SaveManager.getInstance();
        sm.loadFromMydata(md);

        assert(_root.tasks_to_do[0].id == "t1", "populates_tasks: tasks_to_do");
        assert(_root.tasks_finished.t0 == 1, "populates_tasks: tasks_finished");
        assert(_root.task_chains_progress.主线 == 7, "populates_tasks: task_chains_progress");
        assert(_root.宠物信息[0][0] == "petA", "populates_pets: 宠物信息");
        assert(_root.宠物领养限制 == 3, "populates_pets: 宠物领养限制");
        assert(_root.商城已购买物品[0] == "itemX", "populates_shop: 商城已购买物品");
        assert(_root.商城购物车[0] == "cartY", "populates_shop: 商城购物车");
    }

    private static function test_missingDefinitionPreservesOwner():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();
        var bags:Array = ["背包", "装备栏", "药剂栏", "仓库", "战备箱"];
        var slots:Array = ["3", "上装", "7", "1199", "399"];
        for (var i:Number = 0; i < bags.length; i++) {
            var md:Object = buildValidMydata();
            md.ext.drugLoadout = {version:2};
            var raw:Object = {name:"未加载的外部道具",value:2,lastUpdate:7};
            md.inventory[bags[i]][slots[i]] = raw;
            assert(sm.loadFromMydata(md,"json") && _root.物品栏[bags[i]].getItem(slots[i]) == null
                && _root._saveExt.quarantinedItems instanceof Array
                && _root._saveExt.quarantinedItems.length == 1
                && _root._saveExt.quarantinedItems[0].bag == bags[i]
                && _root._saveExt.quarantinedItems[0].slot == slots[i]
                && _root._saveExt.quarantinedItems[0].raw.name == "未加载的外部道具"
                && _root._saveExt.quarantinedItems[0].raw.value === 2 && raw.value === 2,
                "missing item quarantined without bricking save in " + bags[i]);
        }
        var broken:Object = buildValidMydata();
        var gear:Object = {name:"白色中山上装",value:[],lastUpdate:7};
        broken.inventory.装备栏.上装装备 = gear;
        assert(sm.loadFromMydata(broken,"json") && _root.物品栏.装备栏.getItem("上装装备") == null
            && gear.value instanceof Array && gear.value.mods == undefined
            && _root._saveExt.quarantinedItems instanceof Array
            && _root._saveExt.quarantinedItems.length == 1
            && _root._saveExt.quarantinedItems[0].raw.name == "白色中山上装"
            && _root._saveExt.quarantinedItems[0].raw.value instanceof Array
            && _root._saveExt.quarantinedItems[0].raw.value.mods == undefined,
            "an array cannot become an equipment dictionary with named properties");
        var valid:Object = buildValidMydata();
        valid.inventory.背包[0] = null;
        valid.inventory.背包[3] = {name:"普通hp药剂",value:2,lastUpdate:7};
        assert(sm.loadFromMydata(valid,"json") && _root.物品栏.背包.getItem("3").value == 2,
            "restored item catalog and empty slots allow retry");
    }

    private static function test_loadFromMydata_drug_schema_success_resets_session():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();
        ManualCooldownService.resetForTests();
        ManualCooldownService.setSchedulerForTests(function(callback:Function):Void {});
        DrugInputService.resetSession();
        var unit:Object = {hp:100};
        DrugInputService.updateSwitch(
            unit, true, true, bankSwitchFixture(), null);
        assert(DrugInputService.getActiveBank() == 1,
            "loadFromMydata_drug_success: fixture begins in bank II");

        var md:Object = buildValidMydata();
        md.ext = {drugLoadout:{version:2}};
        var v2Drugs:Object = {};
        v2Drugs["0"] = {name:"普通hp药剂", value:1};
        v2Drugs["4"] = {name:"普通mp药剂", value:2};
        v2Drugs["7"] = {name:"抗生素", value:3};
        md.inventory.药剂栏 = v2Drugs;
        assert(sm.loadFromMydata(md, "launcher_snapshot:test"),
            "loadFromMydata_drug_success: launcher-style core load succeeds");
        assert(_root.物品栏.药剂栏.getItem("4").name == "普通mp药剂"
                && _root.物品栏.药剂栏.getItem("7").name == "抗生素"
                && _root.物品栏.药剂栏.capacity == 8
                && _root._saveExt.drugLoadout.version == 3
                && _root._saveExt.drugLoadout.slots[4].itemKey == "普通mp药剂",
            "loadFromMydata_drug_success: v2 input migrates to v3 and preserves bank-II slots");
        assert(DrugInputService.getActiveBank() == 0
                && ManualCooldownService.isReady(ManualCooldownService.drugSwitchKey()),
            "loadFromMydata_drug_success: only successful unpack resets bank and drug cooldowns");
        ManualCooldownService.resetForTests();
    }

    private static function test_loadFromMydata_future_drug_schema_preserves_session():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();
        ManualCooldownService.resetForTests();
        ManualCooldownService.setSchedulerForTests(function(callback:Function):Void {});
        DrugInputService.resetSession();
        var unit:Object = {hp:100};
        DrugInputService.updateSwitch(
            unit, true, true, bankSwitchFixture(), null);
        var md:Object = buildValidMydata();
        md.ext = {drugLoadout:{version:4}};
        var futureDrugs:Object = {};
        futureDrugs["7"] = {name:"未来药剂", value:1};
        md.inventory.药剂栏 = futureDrugs;

        assert(!sm.loadFromMydata(md, "launcher_snapshot:future"),
            "loadFromMydata_drug_future: future feature schema rejects the load");
        assert(DrugInputService.getActiveBank() == 1
                && !ManualCooldownService.isReady(ManualCooldownService.drugSwitchKey()),
            "loadFromMydata_drug_future: failed load cannot reset live session bank or cooldown");
        DrugInputService.resetSession();
        ManualCooldownService.resetForTests();
    }

    private static function test_launcher_snapshot_migrates_drug_schema():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();
        resetBootstrap();
        var md:Object = buildValidMydata();
        md.ext = {};
        var legacyDrugs:Object = {};
        legacyDrugs["0"] = {name:"普通hp药剂", value:1};
        legacyDrugs["4"] = {name:"launcher ghost", value:1};
        md.inventory.药剂栏 = legacyDrugs;
        _root._launcherSaveDecision = "snapshot";
        _root._launcherSnapshot = md;
        _root._launcherSnapshotSource = "json";

        sm.preload();
        var ok:Boolean = sm.loadAll();
        assert(ok && md.ext.drugLoadout.version == 3,
            "launcher_snapshot_drug_schema: protocol-2 snapshot uses shared v3 normalization");
        assert(_root.物品栏.药剂栏.getItem("0").name == "普通hp药剂"
                && _root.物品栏.药剂栏.getItem("4") == null,
            "launcher_snapshot_drug_schema: old snapshot keeps 0..3 and drops hidden 4..7");
        assert(sm.hasPendingDrugLoadoutMigration() && sm.hasPendingChanges(),
            "launcher_snapshot_drug_schema: in-memory snapshot migration remains pending until full save");
        resetBootstrap();
        sm.clearPendingDrugLoadoutMigration();
    }

    private static function test_role_maps():Void {
        setUpForLoadTest();
        resetBootstrap();
        var sm:SaveManager = SaveManager.getInstance();
        var md:Object = buildValidMydata();
        md.others.击杀统计 = {total:7,byType:[],dropPRD:[]};
        md.others.物品来源缓存 = {version:2,discoveredStages:["z","b","a"]};
        assert(sm.loadFromMydata(md,"empty_maps") && _root.killStats.total == 7
            && !(_root.killStats.byType instanceof Array) && !(_root.killStats.dropPRD instanceof Array),
            "old empty kill maps accept named keys before the first kill");
        _root.killStats.byType["兵种"] = 2;
        _root.killStats.dropPRD["掉落"] = 3;
        var stats:Object = sm.packGameState().others.击杀统计;
        assert(stats.byType["兵种"] === 2 && stats.dropPRD["掉落"] === 3,
            "named kill counters survive a full snapshot");
        var index:ItemObtainIndex = ItemObtainIndex.getInstance();
        var first:Object = index.exportToSave();
        index.loadFromSave(first);
        assert(first.discoveredStages.join("|") == "a|b|z"
            && index.exportToSave().discoveredStages.join("|") == "a|b|z",
            "discovery sets stay canonical across reloads");
        var invalid:Object = buildValidMydata();
        invalid.others.击杀统计 = {total:12,byType:[1]};
        assert(!sm.loadFromMydata(invalid,"invalid_map") && _root.killStats.byType["兵种"] === 2,
            "reject populated arrays in a named counter map without rebinding");
        invalid.others.击杀统计 = {dropPRD:[]};
        invalid.others.击杀统计.dropPRD["保留"] = 1;
        assert(!sm.loadFromMydata(invalid,"invalid_prd") && invalid.others.击杀统计.dropPRD["保留"] == 1,
            "never erase named array properties during map normalization");
        var other:Object = buildValidMydata();
        other.others.击杀统计 = {total:0};
        var oldDefaults:Array = _root.默认键值设定;
        var oldKeys:Array = _root.键值设定;
        var oldRefresh:Function = _root.刷新键值设定;
        _root.默认键值设定 = [["跳跃","jump",32]];
        _root.键值设定 = [["跳跃","jump",68]];
        _root.刷新键值设定 = function():Void {};
        _root.佣兵是否出战信息 = [1];
        other[4] = [[[10,"新同伴"]],1];
        assert(sm.loadFromMydata(other,"no_cache") && _root.killStats.byType != null
            && _root.killStats.dropPRD != null && index.exportToSave().discoveredStages.length == 0,
            "an empty role gets fresh counters and cannot inherit discoveries");
        assert(_root.佣兵是否出战信息.length == 1 && _root.佣兵是否出战信息[0] === 0,
            "empty deployment does not call up the previous role's mercenary");
        assert(_root.键值设定.length == 1 && _root.键值设定[0][2] === 32
            && _root.键值设定[0] !== _root.默认键值设定[0],
            "empty bindings get a private copy of the defaults");
        _root.默认键值设定 = oldDefaults;
        _root.键值设定 = oldKeys;
        _root.刷新键值设定 = oldRefresh;
        resetBootstrap();
    }

    private static function test_legacy_grenade_markers():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();
        resetBootstrap();
        var names:Array = ["新手礼包","pig套装包","小礼包","2144新春礼包"];
        for (var i:Number = 0; i < names.length; i++) {
            var md:Object = buildValidMydata();
            md.inventory.装备栏.手雷 = {name:names[i],value:1,lastUpdate:200};
            assert(sm.loadFromMydata(md,"legacy_marker") && md.inventory.装备栏.手雷 == null
                && _root.物品栏.装备栏.getItem("手雷") == null && sm.hasPendingRewardInboxMigration(),
                "retired grenade marker is normalized before construction: " + names[i]);
            sm.clearPendingRewardInboxMigration();
        }
        var invalid:Object = buildValidMydata();
        invalid.inventory.背包[0] = {name:"新手礼包",value:1,lastUpdate:200};
        assert(sm.loadFromMydata(invalid,"wrong_slot") && !sm.hasPendingRewardInboxMigration()
            && _root.物品栏.背包.getItem("0") == null
            && _root._saveExt.quarantinedItems.length == 1
            && _root._saveExt.quarantinedItems[0].bag == "背包"
            && _root._saveExt.quarantinedItems[0].slot == "0"
            && _root._saveExt.quarantinedItems[0].raw.name == "新手礼包",
            "a marker in another container cannot bypass item validation");
        var other:Object = buildValidMydata();
        other.inventory.装备栏.手雷 = {name:"unavailable_grenade_42",value:1,lastUpdate:200};
        assert(sm.loadFromMydata(other,"wrong_item") && !sm.hasPendingRewardInboxMigration()
            && _root.物品栏.装备栏.getItem("手雷") == null
            && _root._saveExt.quarantinedItems.length == 1
            && _root._saveExt.quarantinedItems[0].bag == "装备栏"
            && _root._saveExt.quarantinedItems[0].slot == "手雷"
            && _root._saveExt.quarantinedItems[0].raw.name == "unavailable_grenade_42",
            "unknown live items remain protected in the grenade slot");
        resetBootstrap();
    }

    private static function test_launcher_snapshot_migrates_reward_inbox():Void {
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();
        resetBootstrap();
        var md:Object = buildValidMydata();
        md.inventory.装备栏.手雷 = {name:"福袋", value:1, lastUpdate:23};
        _root._launcherSaveDecision = "snapshot";
        _root._launcherSnapshot = md;
        _root._launcherSnapshotSource = "json";

        sm.preload();
        var ok:Boolean = sm.loadAll();
        assert(ok && _root.物品栏.装备栏.getItem("手雷") == null
                && _root._saveExt.rewardInbox.batches.length == 1
                && _root._saveExt.rewardInbox.batches[0]
                    .sourceKind == "legacy_grenade_slot_recovery",
            "reward_inbox_launcher: protocol-2 applyCore normalizes before equipment construction");
        assert(sm.hasPendingRewardInboxMigration() && sm.hasPendingChanges(),
            "reward_inbox_launcher: migrated batch remains pending until a successful full save");
        resetBootstrap();
        sm.clearPendingRewardInboxMigration();
    }

    private static function test_loadFromMydata_clamps_skill_level_above_maxLevel_without_sp_refund():Void {
        var hadDefs:Boolean = _root.hasOwnProperty("技能表对象");
        var prevDefs:Object = _root.技能表对象;
        setUpForLoadTest();
        try {
            _root.技能表对象 = {
                重力场: {Name:"重力场", Type:"超能力", MaxLevel:5},
                闪现: {Name:"闪现", Type:"超能力", MaxLevel:10}
            };
            var md:Object = buildValidMydata();
            md[0][6] = 50;
            md[5] = [
                ["重力场", 10, true, "超能力", true],
                ["闪现", 3, true, "超能力", true],
                ["损坏测试", -1, false, "超能力", true]
            ];
            var sm:SaveManager = SaveManager.getInstance();
            var ok:Boolean = sm.loadFromMydata(md);
            assert(ok == true, "clamp_skill_level: loadFromMydata succeeds");
            assert(_root.主角技能表[0][1] == 5,
                "clamp_skill_level: Gravity Field 10 clamped to 5");
            assert(_root.主角技能表[1][1] == 3,
                "clamp_skill_level: Flash 3 unchanged");
            assert(_root.主角技能表[2][1] == -1,
                "clamp_skill_level: invalid -1 left untouched");
            assert(_root.技能点数 == 50,
                "clamp_skill_level: SP unchanged without refund");
        } finally {
            if (hadDefs) _root.技能表对象 = prevDefs;
            else delete _root.技能表对象;
        }
    }
    private static function test_newCharacter_resets_drug_session_and_writes_v3_marker():Void {
        var oldPath:Object = _root.savePath;
        var oldSound:Object = _root.soundEffectManager;
        var oldTimer:Object = _root.帧计时器;
        var oldLoadStage:Object = _root.载入关卡数据;
        var oldFade:Object = _root.淡出动画;
        var oldUpper:Object = _root.上装装备;
        var oldLower:Object = _root.下装装备;
        var oldFeet:Object = _root.脚部装备;
        var oldDifficulty:Object = _root.难度;
        var oldBattleMap:Object = _root.当前为战斗地图;
        var oldCalibration:Object = _root.斗兽标定模式;
        var oldCurrentStageName:Object = _root.当前关卡名;
        var oldCurrentStageDifficulty:Object = _root.当前关卡难度;
        var oldBaseWorth:Object = _root.基础身价值;
        setUpForLoadTest();
        var sm:SaveManager = SaveManager.getInstance();
        try {
            _root.savePath = TEST_SLOT;
            sm.bindStore(credentials(TEST_SLOT,0),TEST_SLOT);
            _root.基础身价值 = 1000;
            var fixtureLoaded:Boolean = sm.loadFromMydata(buildValidMydata(), "new_character_fixture");
            var bgmStops:Number = 0;
            _root.soundEffectManager = {
                getGlobalVolume:function():Number { return 100; },
                getBGMVolume:function():Number { return 100; },
                getJukeboxOverride:function():Boolean { return false; },
                getTrueRandom:function():Boolean { return false; },
                getPlayMode:function():String { return "loop"; },
                stopBGMForTransition:function():Void { bgmStops++; }
            };
            var scheduledSceneReady:Number = 0;
            var acceptedTransitions:Number = 0;
            _root.帧计时器 = {
                性能等级上限:1,
                添加单次任务:function(callback:Function, delay:Number):Void {
                    scheduledSceneReady++;
                }
            };
            var capturedLoaded:Function;
            var capturedError:Function;
            var capturedToken:String = "";
            _root.载入关卡数据 = function(stageName:String, path:String,
                    onLoaded:Function, onError:Function, stageStartToken:String):Void {
                capturedLoaded = onLoaded;
                capturedError = onError;
                capturedToken = String(stageStartToken || "");
            };
            _root.淡出动画 = {
                fadeCount:0,
                淡出跳转帧:function(frameName:String):Void { this.fadeCount++; }
            };
            _root.上装装备 = "";
            _root.下装装备 = "";
            _root.脚部装备 = "";
            _root.难度 = "";
            StageRunSession.testOnlyReset();
            _root.当前为战斗地图 = false;
            _root.斗兽标定模式 = false;

            armBankTwoAndAllDrugCooldowns();
            assert(fixtureLoaded && DrugInputService.getActiveBank() == 1
                    && allDrugCooldownsReady(false),
                "newCharacter_drug_session: fixture starts in bank II with all five cooldowns active");

            // 转场依赖缺失必须在任何新角色写入/reservation 之前 fail closed。
            var validLoader:Function = _root.载入关卡数据;
            var wireBefore:Number = wireCalls.length;
            var preflightExt:Object = {sentinel:"preflight_ext"};
            var preflightMydata:Object = _root.mydata;
            var preflightMoney:Number = Number(_root.金钱);
            _root._saveExt = preflightExt;
            _root.金钱 = 314159;
            var denied:Object = sm.prepareNewCharacter(null);
            assert(!denied.success && denied.error == "invalid_draft" && wireCalls.length == wireBefore
                    && _root.mydata === preflightMydata && _root.金钱 == 314159 && StageRunSession.canStartStage(),
                "newCharacter_preflight: missing draft cannot reuse the old role");
            _root.载入关卡数据 = undefined;
            try { denied = sm.prepareNewCharacter(creationDraft()); }
            finally { _root.载入关卡数据 = validLoader; }
            assert(!denied.success && denied.error == "transition_unavailable" && wireCalls.length == wireBefore
                    && _root._saveExt === preflightExt
                    && _root.mydata === preflightMydata && _root.金钱 == 314159
                    && DrugInputService.getActiveBank() == 1
                    && allDrugCooldownsReady(false)
                    && StageRunSession.canStartStage(),
                "newCharacter_preflight: missing dependency preserves sentinels/session and creates no reservation");
            _root.金钱 = preflightMoney;

            // reservation 已拿到后的同步初始化异常必须 exact release，且不启动 XML。
            var obtainIndex:ItemObtainIndex = ItemObtainIndex.getInstance();
            var savedExportToSave:Function = obtainIndex.exportToSave;
            var initializationProbeCalls:Number = 0;
            obtainIndex.exportToSave = function():Object {
                initializationProbeCalls++;
                throw new Error("injected new-character initialization failure");
                return null;
            };
            capturedLoaded = undefined;
            capturedError = undefined;
            capturedToken = "";
            try {
                denied = sm.prepareNewCharacter(creationDraft());
            } finally {
                obtainIndex.exportToSave = savedExportToSave;
            }
            assert(!denied.success && denied.error == "initialization_failed" && initializationProbeCalls == 1
                    && wireCalls.length == wireBefore
                    && capturedLoaded == undefined && capturedError == undefined
                    && capturedToken == "" && StageRunSession.canStartStage(),
                "newCharacter_initialization: synchronous exception exact-releases reservation before XML start");

            // 同步异常允许留下已发生的初始化写入；重载 fixture 隔离后续成功路径。
            fixtureLoaded = sm.loadFromMydata(buildValidMydata(), "new_character_after_sync_failure");
            StageRunSession.testOnlyReset();
            _root.当前为战斗地图 = false;
            _root.斗兽标定模式 = false;
            armBankTwoAndAllDrugCooldowns();
            assert(fixtureLoaded && DrugInputService.getActiveBank() == 1
                    && allDrugCooldownsReady(false),
                "newCharacter_initialization: fixture restored after injected synchronous failure");

            // 模拟 Web 在 frame 81 直接重建：所有旧角色领域都被污染，且 SOL
            // 仍保留一个可观察引用。prepare 必须只清内存，不得 clear/flush SO。
            var beforePrepare:Number = wireCalls.length;
            _root.主角技能表 = [["旧技能", 9, true, "", true]];
            _root.主角被动技能 = {旧被动:{等级:9}};
            _root.快捷技能栏1 = "旧技能";
            _root.快捷技能栏12 = "旧技能";
            _root.快捷物品栏4 = "旧药剂";
            _root.玩家称号 = "旧称号";
            _root.物品栏 = {polluted:true};
            _root.收集品栏 = {polluted:true};
            _root.同伴数据 = [["旧同伴"]];
            _root.同伴数 = 1;
            _root.佣兵是否出战信息 = [1, 1, 1, 1, 1];
            _root.killStats = {total:99, byType:{旧敌人:99}};
            _root.宠物信息 = [["旧宠物"]];
            _root.宠物领养限制 = 99;
            _root.tasks_to_do = [{id:"旧任务"}];
            _root.tasks_finished = {旧任务:true};
            _root.task_chains_progress = {主线:77};
            _root.主线任务进度 = 77;
            _root.基建系统.infrastructure = {旧设施:9};
            _root.商城已购买物品 = ["旧购买"];
            _root.商城购物车 = ["旧购物车"];
            _root.easterEgg = "旧彩蛋";
            _root._saveExt = {oldDomain:true, drugLoadout:{version:1, activeBank:1}};
            _root.金钱 = 99999;
            _root.等级 = 88;
            _root.经验值 = 77777;
            _root.技能点数 = 66;
            _root.difficultyMode = 2;
            _root.虚拟币 = 98765;
            _root.全局健身HP加成 = 10;
            _root.全局健身MP加成 = 20;
            _root.全局健身空攻加成 = 30;
            _root.全局健身内力加成 = 40;
            _root.全局健身防御加成 = 50;
            _root.playerData = ["旧玩家缓存"];
            _root._saveRuntimeLoaded = true;
            _root._saveRuntimeLoadedAttemptId = "old-attempt";
            _root.存盘标志 = 1;
            _root.存档系统.dirtyMark = true;
            sm.markDirty();
            obtainIndex.loadFromSave({
                discoveredStages:["旧关卡"],
                discoveredEnemies:["旧敌人"],
                discoveredQuests:["旧任务"]
            });
            var prepared:Object = sm.prepareNewCharacter(creationDraft());
            var liveEquipment:Object = _root.物品栏.装备栏.toObject();
            var packed:Object = _root.mydata;
            var packedSources:Object = packed.others.物品来源缓存;
            assert(prepared.success && wireCalls.length == beforePrepare && sm.saveStatus().rev === 0 && capturedLoaded == undefined,
                "prepareNewCharacter_memory_reset: no publication or XML before commit");
            assert(ownKeyCount(liveEquipment) == 3
                    && liveEquipment.上装装备.name == "测试初始上装"
                    && liveEquipment.下装装备.name == "测试初始下装"
                    && liveEquipment.脚部装备.name == "测试初始鞋"
                    && ownKeyCount(_root.物品栏.背包.toObject()) == 0
                    && ownKeyCount(_root.物品栏.药剂栏.toObject()) == 0
                    && ownKeyCount(_root.物品栏.仓库.toObject()) == 0
                    && ownKeyCount(_root.物品栏.战备箱.toObject()) == 0
                    && ownKeyCount(_root.收集品栏.材料.toObject()) == 0
                    && ownKeyCount(_root.收集品栏.情报.toObject()) == 0,
                "prepareNewCharacter_memory_reset: replaces every container and keeps only initial equipment");
            assert(_root.主角技能表.length == 80
                    && _root.主角技能表[0][0] == ""
                    && ownKeyCount(_root.主角被动技能) == 0
                    && _root.快捷技能栏1 == "" && _root.快捷技能栏12 == ""
                    && _root.快捷物品栏4 == "" && _root.玩家称号 == ""
                    && _root.同伴数据.length == 0 && _root.同伴数 == 0
                    && _root.佣兵是否出战信息.join(",") == "0,0,0,0,0",
                "prepareNewCharacter_memory_reset: clears skill, quick-slot and companion domains");
            assert(_root.tasks_to_do.length == 0
                    && ownKeyCount(_root.tasks_finished) == 0
                    && ownKeyCount(_root.task_chains_progress) == 0
                    && _root.主线任务进度 == 0
                    && _root.宠物信息.length == 5 && _root.宠物信息[0].length == 0
                    && _root.宠物领养限制 == 5
                    && _root.商城已购买物品.length == 0
                    && _root.商城购物车.length == 0
                    && ownKeyCount(_root.基建系统.infrastructure) == 0
                    && _root.killStats.total == 0
                    && _root.easterEgg == undefined
                    && _root._saveExt.oldDomain == undefined,
                "prepareNewCharacter_memory_reset: clears task, pet, shop, infrastructure, kill and ext domains");
            assert(_root.虚拟币 == 0
                    && _root.金钱 == 0 && _root.等级 == 1
                    && _root.经验值 == 0 && _root.技能点数 == 0
                    && _root.difficultyMode == 0 && _root.允许存档 === true
                    && _root.全局健身HP加成 == 0
                    && _root.全局健身MP加成 == 0
                    && _root.全局健身空攻加成 == 0
                    && _root.全局健身内力加成 == 0
                    && _root.全局健身防御加成 == 0
                    && _root.playerData[0] == undefined
                    && _root._saveRuntimeLoaded === false
                    && _root._saveRuntimeLoadedAttemptId == undefined
                    && _root.存盘标志 == 0 && !_root.存档系统.dirtyMark,
                "prepareNewCharacter_memory_reset: clears value, cache and dirty runtime state");
            assert(packed[0][0] == "Web新角色"
                    && packed[0][1] == "女" && packed[0][2] == 0
                    && packed[0][3] == 1 && packed[0][4] == 0
                    && packed[0][5] == 165 && packed[0][6] == 0
                    && packed[0][7] == ""
                    && packed[0][8] == _root.基础身价值
                    && packed[0][9] == 0 && packed[0][11] == 0
                    && packed[0][12].join(",") == "0,0,0,0,0"
                    && packed[1][0] == "测试女脸"
                    && packed[1][1] == "测试女发"
                    && packed[1][16] == "" && packed[1][27] == ""
                    && packed[1][28] == ""
                    && ownKeyCount(packed.inventory.装备栏) == 3
                    && packed.tasks.tasks_to_do.length == 0
                    && packed.pets.宠物信息.length == 5
                    && packed.shop.商城购物车.length == 0
                    && packed.ext.oldDomain == undefined
                    && packedSources.discoveredStages.length == 0
                    && packedSources.discoveredEnemies.length == 0
                    && packedSources.discoveredQuests.length == 0,
                "prepareNewCharacter_memory_reset: packs only the clean post-reset authority snapshot");

            var ok:Boolean = prepared.success && sm.startNewCharacterTutorial(
                String(prepared.startToken),
                function():Void { acceptedTransitions++; }, null);
            assert(ok && DrugInputService.getActiveBank() == 0 && allDrugCooldownsReady(true),
                "newCharacter_drug_session: successful new-character boundary resets bank and five cooldowns");
            assert(_root._saveExt.drugLoadout.version == 3
                    && _root._saveExt.drugLoadout.activeBank == undefined
                    && _root._saveExt.drugLoadout.slots.length == 8
                    && _root._saveExt.drugLoadout.nextDepletedSequence == 1
                    && _root.mydata.ext.drugLoadout.version == 3
                    && _root.mydata.ext.drugLoadout.activeBank == undefined
                    && _root.mydata.ext.drugLoadout.slots.length == 8,
                "newCharacter_drug_session: live ext and packed snapshot carry canonical v3 without session bank");
            assert(ok && capturedToken != ""
                    && StageRunSession.isStageStartReservationValid(capturedToken),
                "newCharacter_stage_entry: tutorial load owns an exact reservation");
            assert(_root.淡出动画.fadeCount == 0 && scheduledSceneReady == 0
                    && bgmStops == 0,
                "newCharacter_stage_entry: no fade, SceneReady, or BGM transition before XML success");

            // 真实第一次请求仍持有 reservation 时立即再调一次，模拟双击。
            // 对象引用/sentinel、装备 add 与 pack 读取计数必须全部为零变化。
            var pendingExt:Object = _root._saveExt;
            var pendingMydata:Object = _root.mydata;
            var pendingMoney:Number = 271828;
            var equipmentContainer:Object = _root.物品栏.装备栏;
            var backpackContainer:Object = _root.物品栏.背包;
            var equipmentBefore:String = (new JSON(false)).stringify(
                equipmentContainer.toObject());
            var originalEquipmentAdd:Function = equipmentContainer.add;
            var originalBackpackToObject:Function = backpackContainer.toObject;
            var blockedItemWrites:Number = 0;
            var blockedPackReads:Number = 0;
            var secondCallThrew:Boolean = false;
            var second:Object;
            _root.金钱 = pendingMoney;
            _root.上装装备 = "__reservation_item_probe__";
            equipmentContainer.add = function():Object {
                blockedItemWrites++;
                return originalEquipmentAdd.apply(equipmentContainer, arguments);
            };
            backpackContainer.toObject = function():Object {
                blockedPackReads++;
                return originalBackpackToObject.apply(backpackContainer, arguments);
            };
            try {
                second = sm.prepareNewCharacter(creationDraft());
            } catch (secondCallError) {
                secondCallThrew = true;
            } finally {
                equipmentContainer.add = originalEquipmentAdd;
                backpackContainer.toObject = originalBackpackToObject;
            }
            var equipmentAfter:String = (new JSON(false)).stringify(
                equipmentContainer.toObject());
            assert(!secondCallThrew && !second.success && second.error == "stage_busy"
                    && _root._saveExt === pendingExt && _root.mydata === pendingMydata
                    && _root.金钱 == pendingMoney
                    && blockedItemWrites == 0 && blockedPackReads == 0
                    && equipmentAfter == equipmentBefore
                    && StageRunSession.isStageStartReservationValid(capturedToken),
                "newCharacter_double_click: second call preserves sentinels/items and performs zero pack reads");
            _root.金钱 = 0;
            _root.上装装备 = "";
            _root.下装装备 = "";
            _root.脚部装备 = "";
            _root.难度 = "";

            capturedLoaded({});
            assert(_root.淡出动画.fadeCount == 1 && scheduledSceneReady == 0
                    && acceptedTransitions == 1 && bgmStops == 1 && _root.当前关卡名 == "教学关卡",
                "newCharacter_stage_entry: XML success accepts one transition without anonymous SceneReady");
            capturedLoaded({});
            capturedError();
            assert(_root.淡出动画.fadeCount == 1 && scheduledSceneReady == 0 && acceptedTransitions == 1,
                "newCharacter_stage_entry: duplicate callbacks cannot repeat transition or synthesize SceneReady");
            StageRunSession.cancelStageStart(capturedToken);

            StageRunSession.testOnlyReset();
            _root.当前为战斗地图 = false;
            _root.斗兽标定模式 = false;
            _root.淡出动画.fadeCount = 0;
            scheduledSceneReady = 0;
            bgmStops = 0;
            capturedLoaded = undefined;
            capturedError = undefined;
            ok = startPrepared(sm);
            var deferredFailureExt:Object = _root._saveExt;
            var deferredFailureMydata:Object = _root.mydata;
            capturedError();
            capturedError();
            capturedLoaded({});
            assert(ok && _root.淡出动画.fadeCount == 0
                    && scheduledSceneReady == 0 && bgmStops == 0
                    && _root._saveExt === deferredFailureExt
                    && _root.mydata === deferredFailureMydata,
                "newCharacter_stage_entry: deferred XML error preserves initialization and blocks late transition");
            assert(StageRunSession.canStartStage(),
                "newCharacter_stage_entry: deferred error exact-cancels tutorial reservation");

            StageRunSession.testOnlyReset();
            _root.当前为战斗地图 = false;
            _root.斗兽标定模式 = false;
            scheduledSceneReady = 0;
            bgmStops = 0;
            capturedLoaded = undefined;
            capturedError = undefined;
            _root.淡出动画 = {
                fadeCount:0,
                淡出跳转帧:function(frameName:String):Void {
                    this.fadeCount++;
                    throw new Error("injected tutorial fade failure");
                }
            };
            ok = startPrepared(sm);
            capturedLoaded({});
            assert(ok && _root.淡出动画.fadeCount == 1
                    && scheduledSceneReady == 0 && bgmStops == 1,
                "newCharacter_stage_entry: fade failure schedules no stale SceneReady task");
            assert(StageRunSession.canStartStage(),
                "newCharacter_stage_entry: fade failure exact-cancels tutorial reservation");
        } finally {
            StageRunSession.testOnlyReset();
            DrugInputService.resetSession();
            ManualCooldownService.resetForTests();
            _root.savePath = oldPath;
            _root.soundEffectManager = oldSound;
            _root.帧计时器 = oldTimer;
            _root.载入关卡数据 = oldLoadStage;
            _root.淡出动画 = oldFade;
            _root.上装装备 = oldUpper;
            _root.下装装备 = oldLower;
            _root.脚部装备 = oldFeet;
            _root.难度 = oldDifficulty;
            _root.当前为战斗地图 = oldBattleMap;
            _root.斗兽标定模式 = oldCalibration;
            _root.当前关卡名 = oldCurrentStageName;
            _root.当前关卡难度 = oldCurrentStageDifficulty;
            _root.基础身价值 = oldBaseWorth;
        }
    }

    /** Stage 3: 逐项 L1 物品隔离、v2 rewardInbox / cf6SoldierLoot 车道隔离与写入侧对称守卫。 */
    private static function testStage3PerLaneQuarantineAndWriteSymmetry():Void {
        var sm:SaveManager = SaveManager.getInstance();
        var mgr:Object = sm;
        var prevDict:Object = org.flashNight.arki.item.ItemUtil.itemDataDict;
        var prevEquipDict:Object = org.flashNight.arki.item.ItemUtil.equipmentDict;
        try {
            if (org.flashNight.arki.item.ItemUtil.itemDataDict == null) org.flashNight.arki.item.ItemUtil.itemDataDict = {};
            if (org.flashNight.arki.item.ItemUtil.equipmentDict == null) org.flashNight.arki.item.ItemUtil.equipmentDict = {};
            var prevValid:Object = org.flashNight.arki.item.ItemUtil.itemDataDict["普通hp药剂"];
            var prevRemoved:Object = org.flashNight.arki.item.ItemUtil.itemDataDict["已下线测试装备_UNRESTORABLE"];
            org.flashNight.arki.item.ItemUtil.itemDataDict["普通hp药剂"] = {name:"普通hp药剂", type:"消耗品", use:"药剂"};
            delete org.flashNight.arki.item.ItemUtil.itemDataDict["已下线测试装备_UNRESTORABLE"];

            // 1. 单件无法还原物品走 L1 隔离（原样封存进 ext.quarantinedItems，零删零折算，其余数据正常载入并可往返）
            var mdItem:Object = buildValidMydata();
            mdItem[0][2] = 7777;
            mdItem.inventory.背包 = [
                {name:"普通hp药剂", value:3, lastUpdate:100},
                {name:"已下线测试装备_UNRESTORABLE", value:{level:5, mods:["测试插件"]}, lastUpdate:200}
            ];
            assert(sm.loadFromMydata(mdItem, "stage3_item_quarantine") === true,
                "stage3_item_quarantine: unrestorable single item does not brick save load");
            assert(_root.金钱 === 7777 && _root.物品栏.背包.getItem("0").name == "普通hp药剂"
                    && _root.物品栏.背包.getItem("1") == null,
                "stage3_item_quarantine: valid items and money preserved; bad slot vacated without splice");
            assert(_root._saveExt.quarantinedItems instanceof Array
                    && _root._saveExt.quarantinedItems.length == 1
                    && _root._saveExt.quarantinedItems[0].bag == "背包"
                    && _root._saveExt.quarantinedItems[0].slot == "1"
                    && _root._saveExt.quarantinedItems[0].raw.name == "已下线测试装备_UNRESTORABLE"
                    && _root._saveExt.quarantinedItems[0].raw.value.level == 5,
                "stage3_item_quarantine: raw payload preserved verbatim in ext.quarantinedItems");
            var packedAfterQuarantine:Object = sm.packGameState();
            assert(packedAfterQuarantine.ext.quarantinedItems instanceof Array
                    && packedAfterQuarantine.ext.quarantinedItems.length == 1
                    && mgr.validateItemsForWrite(packedAfterQuarantine) === true,
                "stage3_item_quarantine: ext.quarantinedItems roundtrips and clean active bag passes write guard");

            // 写入侧对称守卫：目录已加载时拒绝将无法还原物品写入新快照
            var badWriteSnap:Object = buildValidMydata();
            badWriteSnap.inventory.背包 = [{name:"已下线测试装备_UNRESTORABLE", value:{level:5, mods:[]}, lastUpdate:200}];
            assert(mgr.validateItemsForWrite(badWriteSnap) === false,
                "stage3_write_symmetry: validateItemsForWrite rejects unrestorable item when catalog is loaded");

            // 畸形非数组 ext.quarantinedItems 仍 fail-closed
            var badQSnap:Object = buildValidMydata();
            badQSnap.ext = {quarantinedItems:{corrupt:true}};
            assert(sm.loadFromMydata(badQSnap, "stage3_bad_quarantine_shape") === false,
                "stage3_item_quarantine: malformed non-array ext.quarantinedItems fails closed");

            // 2. v2 rewardInbox 畸形只隔离奖励车道，原样保留且锁定暂存写入；顶层未来版本仍拒读
            var mdV2Bad:Object = buildValidMydata();
            mdV2Bad.ext = {rewardInbox:{v:2, storeId:"s.bad", commitRevision:1, sequence:0, entries:"corrupt", legacy:{v:1}}};
            assert(sm.loadFromMydata(mdV2Bad, "stage3_v2_inbox_quarantine") === true,
                "stage3_v2_inbox_quarantine: malformed v2 rewardInbox does not brick login");
            assert(_root._saveExt.rewardInbox.entries === "corrupt"
                    && org.flashNight.arki.item.RewardInboxService.isStashLaneQuarantined() === true
                    && org.flashNight.arki.item.RewardInboxService.inboxSummary() == null
                    && org.flashNight.arki.item.RewardInboxService.ensureFeature() == null
                    && org.flashNight.arki.item.RewardInboxService.recordReceipt({operationId:"probe.quarantined"}) === false,
                "stage3_v2_inbox_quarantine: raw v2 rewardInbox preserved untouched and mutable entries locked");
            var mdFutureInbox:Object = buildValidMydata();
            mdFutureInbox.ext = {rewardInbox:{v:99, opaque:true}};
            assert(sm.loadFromMydata(mdFutureInbox, "stage3_v99_inbox_reject") === false,
                "stage3_v2_inbox_quarantine: unknown top-level future rewardInbox v99 remains fail-closed");

            // 3. cf6SoldierLoot 畸形只隔离掉率账本车道，原样保留不拖垮整档登录，且可变入口拒绝写脏账本
            var mdCf6Bad:Object = buildValidMydata();
            mdCf6Bad.ext = {bookRun:{bookId:"cf6-sting", routeId:"type61", slot:"bookrun_q1", seed:7, startedAt:9,
                outcome:"active", cf6SoldierLoot:{v:2, rosterVersion:"r", policyVersion:"p", records:"corrupt"}}};
            assert(sm.loadFromMydata(mdCf6Bad, "stage3_cf6_loot_quarantine") === true,
                "stage3_cf6_loot_quarantine: malformed cf6SoldierLoot does not brick login");
            var badGroundLedger:Object = {v:3, rosterVersion:"r", policyVersion:"p", records:{}, prd:{},
                eligibleDeaths:0, packages:99, pairs:0, weaponInstances:0, materials:0};
            assert(_root._saveExt.bookRun.cf6SoldierLoot.records === "corrupt"
                    && org.flashNight.arki.scene.Cf6SoldierLootRules.isLedgerQuarantined(_root._saveExt.bookRun) === true
                    && !org.flashNight.arki.scene.Cf6SoldierLootRules.normalizeLedger(_root._saveExt.bookRun.cf6SoldierLoot).ok
                    && org.flashNight.arki.scene.Cf6SoldierLootRules.reserveGround(badGroundLedger, "q1", true, "none") === false
                    && badGroundLedger.records["u.q1"] == undefined,
                "stage3_cf6_loot_quarantine: raw cf6SoldierLoot preserved and ledger writes remain locked");

            // 4. H14-AS2: 废城空数组 skills 经 normalizeMaps 归一为 {}，不影响已发布旧头解码
            var mdWastelandSkills:Object = buildValidMydata();
            mdWastelandSkills.ext = {
                bookRun:{bookId:"wasteland-recruit", slot:"bookrun_h14", originSlot:"slot_a", actor:{skills:[]}},
                wastelandRecruit:{
                    v:1,
                    active:{bookId:"wasteland-recruit", slot:"bookrun_h14", originSlot:"slot_a", actor:{skills:[]}},
                    graduates:[{id:"wasteland:g1", skills:[]}]
                }
            };
            assert(sm.loadFromMydata(mdWastelandSkills, "stage5r_h14_skills") === true
                    && !(_root._saveExt.bookRun.actor.skills instanceof Array)
                    && !(_root._saveExt.wastelandRecruit.active.actor.skills instanceof Array)
                    && !(_root._saveExt.wastelandRecruit.graduates[0].skills instanceof Array),
                "stage5r_h14_skills: wasteland empty-array skills normalize to plain objects on load");

            if (prevValid == undefined) delete org.flashNight.arki.item.ItemUtil.itemDataDict["普通hp药剂"];
            else org.flashNight.arki.item.ItemUtil.itemDataDict["普通hp药剂"] = prevValid;
            if (prevRemoved != undefined) org.flashNight.arki.item.ItemUtil.itemDataDict["已下线测试装备_UNRESTORABLE"] = prevRemoved;
        } finally {
            org.flashNight.arki.item.ItemUtil.itemDataDict = prevDict;
            org.flashNight.arki.item.ItemUtil.equipmentDict = prevEquipDict;
            sm.loadFromMydata(buildValidMydata(), "fixture");
        }
    }
}
