import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.item.RewardStashService;
import org.flashNight.arki.item.RewardStashStore;
import org.flashNight.arki.item.MapChestStashService;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.EquipmentUtil;
import org.flashNight.arki.item.InventoryPanelService;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.LootContainerService;
import org.flashNight.arki.item.LootContainerValidation;
import org.flashNight.arki.item.LootClaimCommitCoordinator;
import org.flashNight.arki.item.RewardInboxService;
import org.flashNight.arki.item.ItemUseService;
import org.flashNight.arki.unit.Action.Skill.ManualCooldownService;
import org.flashNight.arki.item.DrugSlotAffinityService;
import org.flashNight.arki.item.itemCollection.DictCollection;
import org.flashNight.arki.item.itemCollection.InformationCollection;
import org.flashNight.neur.Event.LifecycleEventDispatcher;
import org.flashNight.arki.scene.SceneManager;
import org.flashNight.arki.scene.StageRunSession;
import org.flashNight.arki.unit.UnitComponent.Initializer.ElementComponent.BoxInteractionArbiter;
import org.flashNight.gesh.object.ObjectUtil;
import JSON;

/** S1：瞬态 Web loot container 的 identity/lease/事务/挂起/终态回归。 */
class org.flashNight.arki.item.LootContainerServiceTest {
    private static var _passed:Number = 0;
    private static var _failed:Number = 0;
    private static var _backup:Object;
    private static var STACK:String = "S1测试补给";
    private static var ANTIBIOTIC:String = "抗生素";
    private static var EQUIPMENT:String = "S1测试装备";
    private static var MATERIAL:String = "S1测试材料";
    private static var INFORMATION:String = "S1测试情报";
    private static var MOD:String = "S1测试插件";
    private static var PACK:String = "S1测试礼包";
    private static var _rewardPersistedSaveWire:String = "";
    private static var _rewardFlushCount:Number = 0;
    private static var _rewardFlushFailAt:Number = -1;
    private static var _rewardFlushFailureMode:String = "";
    private static var _rewardDurableCuts:Array = [];
    private static var _rewardSaveImageCaptures:Number = 0;
    private static var _rewardPendingCutName:String = "";
    private static var _semanticFaultCut:String = "";
    private static var _semanticFaultMode:String = "false";
    private static var _semanticFaultSkip:Number = 0;
    private static var _semanticFaultCount:Number = 0;

    public static function runAllTests():Void {
        _passed = 0;
        _failed = 0;
        trace("=== LootContainerServiceTest start ===");
        var settingsAdmission:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        installMetadata();
        try {
        // 2026-09-11 accepted contract: nonempty map close/expiry stashes the source; v1 fresh
        // pack writes are retired. Their former suspend/roll-again expectations below remain
        // historical references. Current replacements: testLegacyMapStash and RewardStashServiceTest.
        // Legacy root N+1, terminal ACK, write fault cuts and restart recovery still run here.

        testReservationKillGateAndOverwrite();
        testMaterializedInventoryValidationFence();
        testReservationKillUnavailableRecovery();
        testReservationActivationGateRecovery();
        testUnexpectedDeathBeforeMaterialization();
        testProductionDeathUnloadOrdering();
        testAbortReservationAndClaimExceptionRecovery();
        testSnapshotOwnedClaimsStaleAndConsumed();
        testClaimBatchCommitsOnceAndIsIdempotent();
        testClaimBatchSkipsCapacityBlockedSources();
        testClaimKeepsSiblingLeaseStable();
        testClaimBatchZeroWriteAndDuplicateSlotFence();
        testDrugClaimRoutingAndAffinity();
        testClaimPendingEmptyQuery();
        testClaimPendingMergeQuery();
        testClaimPendingCollectionQuery();
        testPendingClaimRejectsOperationDrift();
        testPostCommitDirtyRetryGate();
        testPostCommitDestinationCacheRetry();
        testDurableSaveRetryGate();
        testPersistedSettlementJournalRehydration();
        testSceneTeardownPendingBarrier();
        testTransportDetachUnpauseLastItemRetry();
        testTransportDetachConflictStaysPending();
        testPendingClaimSceneExpiryEmpty();
        testPendingClaimSceneExpiryMerge();
        testPendingClaimSceneExpiryEquipment();
        testPendingClaimSceneExpiryScalar();
        testPendingClaimSceneExpiryCollection();
        testFullBackpackZeroSideEffect();
        testFullBackpackExistingStackStillMerges();
        testMaterialAndInformationClaims();
        testCurrencyClaims();
        testEmptyStageSettlementReportRecovery();
        testReportTooltipReadonlyReferences();
        testInitialOpenSynchronousFailureSuspendsSameInventory();
        testReliablePanelOpenCallbacks();
        testRecoveryProofStrictShapeAndNonce();
        testInitialRecoveryBeforeAckProof();
        testConnectedPanelRecoverySignal();
        testWireHandlersAndExactPayload();
        testLegacyMapStash();
        testRewardInboxLegacyMigrationAndCapacity();
        testOnlineSupplyFacadeIdempotencyAndRollback();
        testOnlineSupplyFacadeRequestsStrictRewardPanel();
        testRewardInboxRefreshesOnlyUnopenedAuthority();
        testRewardInboxLootAdapterIsolation();
        testRewardInboxPendingClaimAndRestartRecovery();
        testRewardClaimRootFaultCutsAndRestartRecovery();
        testRewardClaimRootResultKindsAndQuarantine();
        testRewardClaimRootAssetKinds();
        testRewardClaimRootTombstoneSuccessorAndCompatibility();
        testRewardClaimRootNormalizerQuarantine();
        testRewardPackRecipeClosedModes();
        testItemUseCooldownSnapshotUsesFrameAuthority();
        testRewardInboxTerminalEmptyArrayShapeRepair();
        probeSaveCallsPerClaim();
        testRewardRootSaveCountRegressionGate();
        testRewardRootTimeSliceRestart();
        testRewardRootPendingResponseCarriesNoProjection();
        testItemUseConsumeReceiptFailureRestoresBackpack();
        } finally {
            restoreMetadata();
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(settingsAdmission);
        }
        trace("LootContainerServiceTest Tests Passed: " + _passed);
        trace("LootContainerServiceTest Tests Failed: " + _failed);
        trace("=== LootContainerServiceTest end ===");
    }


    private static function installMetadata():Void {
        _backup = {
            itemDataDict:ItemUtil.itemDataDict,
            equipmentDict:ItemUtil.equipmentDict,
            materialDict:ItemUtil.materialDict,
            informationMaxValueDict:ItemUtil.informationMaxValueDict,
            modDict:EquipmentUtil.modDict,
            levelCallback:_root.主角是否升级,
            getItemData:_root.getItemData,
            forceSave:_root.强制存盘
        };
        ItemUtil.itemDataDict = {};
        ItemUtil.equipmentDict = {};
        ItemUtil.materialDict = {};
        ItemUtil.informationMaxValueDict = {};
        EquipmentUtil.modDict = {};

        addMeta(STACK, "消耗品", "道具");
        addMeta(ANTIBIOTIC, "消耗品", "药剂");
        addMeta(EQUIPMENT, "武器", "手枪");
        addMeta(MATERIAL, "收集品", "材料");
        addMeta(INFORMATION, "收集品", "情报");
        addMeta("金币", "消耗品", "货币");
        addMeta("K点", "消耗品", "货币");
        addMeta("经验值", "消耗品", "货币");
        addMeta("技能点", "消耗品", "货币");
        addMeta(MOD, "收集品", "材料");
        addMeta("在线补给包·Ⅰ", "消耗品", "礼包");
        addMeta("在线补给包·Ⅱ", "消耗品", "礼包");
        addMeta("在线补给包·Ⅲ", "消耗品", "礼包");
        addMeta("在线补给包·Ⅳ", "消耗品", "礼包");
        addMeta("在线补给包·Ⅴ", "消耗品", "礼包");
        ItemUtil.itemDataDict[MOD].displayname = "装备箱插件显示名";
        ItemUtil.itemDataDict[MOD].icon = "装备箱插件图标名";
        ItemUtil.equipmentDict[EQUIPMENT] = true;
        ItemUtil.materialDict[MATERIAL] = true;
        ItemUtil.informationMaxValueDict[INFORMATION] = 5;
        EquipmentUtil.modDict[MOD] = {
            modGrade:"medium", uiGradeLabel:"中等", uiGradeColor:"#996600",
            catalogScope:"firearm", uiRole:"precision", uiRoleLabel:"精准",
            uiSymbol:"triangle-outline"
        };
    }

    private static function addMeta(name:String, typeName:String, useName:String):Void {
        ItemUtil.itemDataDict[name] = {
            name:name, displayname:name, icon:name, type:typeName, use:useName,
            price:1, description:"S1 测试", data:{level:1, modslot:3}
        };
    }

    private static function restoreMetadata():Void {
        ItemUtil.itemDataDict = _backup.itemDataDict;
        ItemUtil.equipmentDict = _backup.equipmentDict;
        ItemUtil.materialDict = _backup.materialDict;
        ItemUtil.informationMaxValueDict = _backup.informationMaxValueDict;
        EquipmentUtil.modDict = _backup.modDict;
        _root.主角是否升级 = _backup.levelCallback;
        _root.getItemData = _backup.getItemData;
        _root.强制存盘 = _backup.forceSave;
        RewardInboxService.resetForTests();
    }

    private static function resetWorld():Void {
        if (_root.gameworld != undefined && _root.gameworld != null) {
            BoxInteractionArbiter.cleanup(_root.gameworld);
        }
        _root.gameworld = makeTestGameworld();
        _root.物品栏 = {
            背包:new ArrayInventory(null, 50),
            药剂栏:new ArrayInventory(null, 8),
            仓库:new ArrayInventory(null, 1200),
            战备箱:new ArrayInventory(null, 400)
        };
        _root.收集品栏 = {
            材料:new DictCollection(null),
            情报:new InformationCollection(null)
        };
        _root.主线任务进度 = 20;
        _root.task_chains_progress = {挑战:0};
        _root.基建系统 = {infrastructure:{越野车:false}};
        _root.存档系统 = {dirtyMark:false};
        _root._saveExt = {drugLoadout:{version:2}};
        _root.金钱 = 100;
        _root.虚拟币 = 20;
        _root.经验值 = 30;
        _root.技能点数 = 40;
        _root.等级 = 1;
        _root._webPanelPauseLease = undefined;
        _root.__lootLevelChecks = 0;
        _root.__lootSaveCalls = 0;
        _root.主角是否升级 = function():Void { _root.__lootLevelChecks++; };
        _root.getItemData = function(itemKey:String):Object {
            return ItemUtil.getRawItemData(itemKey);
        };
        _root.强制存盘 = function():Boolean {
            _root.__lootSaveCalls++;
            return true;
        };
        // R1 步骤 9：A4/A5 已迁 flushDurableNow，同一 double 镜像到新 shim 入口
        _root.存档系统.flushDurableNow = _root.强制存盘;
        InventoryPanelService.testOnlyReset();
        LootContainerService.testOnlyReset();
        RewardInboxService.resetForTests();
        RewardInboxService.CLAIM_ROOT_ADMISSION_ENABLED = true;
        _rewardPersistedSaveWire = "";
        _rewardFlushCount = 0;
        _rewardFlushFailAt = -1;
        _rewardFlushFailureMode = "";
        _rewardDurableCuts = [];
        _rewardSaveImageCaptures = 0;
        _rewardPendingCutName = "";
        _semanticFaultCut = "";
        _semanticFaultSkip = 0;
        _semanticFaultCount = 0;
    }

    private static function makeTarget(id:String):Object {
        var dispatcher:Object = {pickUpCount:0, lastTarget:null};
        dispatcher.publish = function(eventName:String, target:Object):Void {
            if (eventName == "pickUpBox") {
                this.pickUpCount++;
                this.lastTarget = target;
            }
        };
        var target:Object = {
            presetName:"装备箱", row:2, col:4,
            testFixtureId:id,
            _parent:_root.gameworld, _x:0, Z轴坐标:0, area:{},
            interactionEnabled:true, pickupEnabled:true, _killed:false,
            dispatcher:dispatcher, stopCount:0, playCount:0, stopped:false
        };
        target.stop = function():Void { this.stopCount++; this.stopped = true; };
        target.play = function():Void { this.playCount++; this.stopped = false; };
        return target;
    }

    private static function makeTestGameworld():Object {
        var dispatcher:Object = {handlers:[]};
        dispatcher.subscribeGlobal = function(eventName:String, callback:Function,
                                              scope:Object):Boolean {
            this.handlers.push({eventName:eventName, callback:callback, scope:scope});
            return true;
        };
        dispatcher.unsubscribeGlobal = function(eventName:String, callback:Function,
                                                scope:Object):Boolean {
            for (var i:Number = 0; i < this.handlers.length; i++) {
                var row:Object = this.handlers[i];
                if (row.eventName == eventName && row.callback === callback
                        && row.scope === scope) {
                    this.handlers.splice(i, 1);
                    return true;
                }
            }
            return false;
        };
        dispatcher.emit = function():Void {
            var snapshot:Array = this.handlers.slice(0);
            for (var i:Number = 0; i < snapshot.length; i++) {
                snapshot[i].callback.call(snapshot[i].scope);
            }
        };
        return {dispatcher:dispatcher};
    }

    private static function makeInventory(items:Array):ArrayInventory {
        var inventory:ArrayInventory = new ArrayInventory(null, 8);
        for (var i:Number = 0; i < items.length; i++) inventory.add(i, items[i]);
        return inventory;
    }

    private static function makeSettlementReport(outcome:String, suffix:String):Object {
        return {
            v:1,
            runId:"run.empty." + suffix,
            stageName:"零奖励结算测试",
            difficulty:"测试",
            outcome:outcome,
            activeFrames:30,
            totalKills:0,
            omittedKillTypes:0,
            totalItemGains:0,
            totalItemLosses:0,
            omittedItemFlowTypes:0,
            rewardRollOmissions:0,
            kills:[],
            itemFlows:[]
        };
    }

    private static function stack(name:String, value:Number, lastUpdate:Number):BaseItem {
        return new BaseItem(name, value, lastUpdate);
    }

    private static function equipment(lastUpdate:Number):BaseItem {
        var item:BaseItem = new BaseItem(EQUIPMENT,
            {level:4, tier:"二阶", mods:[MOD], shots:9}, lastUpdate);
        item.getData = function():Object {
            return {
                name:EQUIPMENT, displayname:EQUIPMENT, icon:EQUIPMENT,
                type:"武器", use:"手枪", data:{level:1, modslot:3}
            };
        };
        return item;
    }

    private static function activate(items:Array, id:String):Object {
        var target:Object = makeTarget(id);
        var inventory:ArrayInventory = makeInventory(items);
        var begun:Object = LootContainerService.beginMapChestOpen(target);
        var committed:Object = LootContainerService.commitReservedOpen(
            target, inventory,
            function(box:Object):Boolean {
                box._killed = true;
                return LootContainerService.observeDeath(box).ownKill === true;
            });
        var activated:Object = LootContainerService.activateReservedOpen(target);
        check(begun.handled && begun.reserved && committed.success
                && activated.success && activated.state == "LOOT_ACTIVE",
            "完整物化、同步 own-kill proof 后才进入 LOOT_ACTIVE");
        return {target:target, inventory:inventory, active:activated};
    }

    private static function snapshot(flow:Object):Object {
        return LootContainerService.execute("snapshot", {
            v:2,
            chestSessionId:flow.active.chestSessionId,
            lootContainerId:flow.active.lootContainerId,
            containerEpoch:flow.active.containerEpoch,
            loot:{offset:0, limit:8},
            backpack:{offset:0, limit:50}
        });
    }

    private static function claimParams(response:Object, slot:Number, operationId:String):Object {
        var loot:Object = response.snapshots[0];
        var row:Object = loot.slots[slot];
        return {
            v:2,
            chestSessionId:response.chestSessionId,
            lootContainerId:response.lootContainerId,
            containerEpoch:response.containerEpoch,
            expectedAuthorityRevision:response.authorityRevision,
            operationId:operationId,
            direction:"loot_to_player",
            targetContainerId:"自动",
            source:{
                containerId:loot.containerId,
                slot:row.physicalSlot,
                expectedLease:row.slotLease,
                expectedContainerVersion:loot.containerVersion
            }
        };
    }

    private static function claimBatchParams(response:Object, slots:Array,
                                              operationId:String):Object {
        var loot:Object = response.snapshots[0];
        var sources:Array = [];
        for (var i:Number = 0; i < slots.length; i++) {
            var row:Object = loot.slots[Number(slots[i])];
            sources.push({
                containerId:loot.containerId,
                slot:row.physicalSlot,
                expectedLease:row.slotLease,
                expectedContainerVersion:loot.containerVersion
            });
        }
        return {
            v:2,
            chestSessionId:response.chestSessionId,
            lootContainerId:response.lootContainerId,
            containerEpoch:response.containerEpoch,
            expectedAuthorityRevision:response.authorityRevision,
            operationId:operationId,
            direction:"loot_to_player",
            targetContainerId:"自动",
            sources:sources
        };
    }

    private static function queryParams(response:Object):Object {
        return {
            v:2,
            chestSessionId:response.chestSessionId,
            lootContainerId:response.lootContainerId,
            containerEpoch:response.containerEpoch
        };
    }

    private static function proofQueryParams(response:Object, attemptSeq:Number,
                                              nonce:String):Object {
        return {
            v:2,
            chestSessionId:response.chestSessionId,
            lootContainerId:response.lootContainerId,
            containerEpoch:response.containerEpoch,
            openAttemptSeq:attemptSeq,
            recoveryNonce:nonce
        };
    }

    private static function recoveryEnvelope(response:Object, attemptSeq:Number,
                                              nonce:String, reason:String):Object {
        return {
            task:"cmd", action:"lootPanelRecovery",
            chestSessionId:response.chestSessionId,
            lootContainerId:response.lootContainerId,
            containerEpoch:response.containerEpoch,
            openAttemptSeq:attemptSeq,
            recoveryNonce:nonce,
            reason:reason
        };
    }

    private static function closeParams(response:Object, operationId:String,
                                        closeLease:String, abandon:Boolean):Object {
        return {
            v:2,
            chestSessionId:response.chestSessionId,
            lootContainerId:response.lootContainerId,
            containerEpoch:response.containerEpoch,
            expectedAuthorityRevision:response.authorityRevision,
            operationId:operationId,
            closeLease:closeLease,
            abandon:abandon
        };
    }

    private static function testReservationKillGateAndOverwrite():Void {
        resetWorld();
        var arbitrary:Object = {presetName:"装备箱", row:3, col:5};
        var arbitraryResult:Object = LootContainerService.beginMapChestOpen(arbitrary);
        LootContainerService.abortReservedOpen(arbitrary, "test_arbitrary_grid");
        var smallest:Object = {presetName:"资源箱", row:1, col:1};
        var smallestResult:Object = LootContainerService.beginMapChestOpen(smallest);
        LootContainerService.abortReservedOpen(smallest, "test_smallest_grid");
        var boundary:Object = {presetName:"保险柜", row:8, col:8};
        var boundaryResult:Object = LootContainerService.beginMapChestOpen(boundary);
        LootContainerService.abortReservedOpen(boundary, "test_boundary_grid");
        var tooWide:Object = LootContainerService.beginMapChestOpen(
            {presetName:"装备箱", row:1, col:9});
        var tooLarge:Object = LootContainerService.beginMapChestOpen(
            {presetName:"资源箱", row:9, col:8});
        var directResult:Object = LootContainerService.beginMapChestOpen(
            {presetName:"资源箱", row:0, col:0});
        var zeroRowResult:Object = LootContainerService.beginMapChestOpen(
            {presetName:"资源箱", row:0, col:4});
        var zeroColResult:Object = LootContainerService.beginMapChestOpen(
            {presetName:"资源箱", row:4, col:0});
        check(arbitraryResult.handled && arbitraryResult.reserved
                && smallestResult.handled && smallestResult.reserved
                && boundaryResult.handled && boundaryResult.reserved
                && LootContainerService.classifyMapChestShape(arbitrary)
                    == "supported_web_grid"
                && LootContainerService.classifyMapChestShape(smallest)
                    == "supported_web_grid"
                && LootContainerService.classifyMapChestShape(boundary)
                    == "supported_web_grid"
                && tooWide.handled && !tooWide.reserved
                && tooWide.reason == "unsupported_grid_shape"
                && tooLarge.handled && !tooLarge.reserved
                && tooLarge.reason == "unsupported_grid_shape"
                && !directResult.handled && directResult.reason == "direct_delivery"
                && zeroRowResult.handled && !zeroRowResult.reserved
                && zeroRowResult.reason == "unsupported_grid_shape"
                && zeroColResult.handled && !zeroColResult.reserved
                && zeroColResult.reason == "unsupported_grid_shape",
            "任意正网格按 8 列/64 格边界进入 Web，精确 0x0 direct，其余非正或超界 fail closed");

        var fractionTarget:Object = {presetName:"装备箱", row:2.5, col:4};
        var stringTarget:Object = {presetName:"装备箱", row:"2", col:4};
        var nanTarget:Object = {presetName:"装备箱", row:Number("not-a-number"), col:4};
        var infinityTarget:Object = {
            presetName:"装备箱", row:Number.POSITIVE_INFINITY, col:4};
        var knownMissingTarget:Object = {presetName:"装备箱"};
        var mixedMalformedTarget:Object = {presetName:"资源箱", row:2};
        var mixedSignTarget:Object = {presetName:"资源箱", row:-1, col:4};
        var negativePairTarget:Object = {presetName:"资源箱", row:-1, col:-1};
        var unrelatedTarget:Object = {presetName:"投影召唤器", row:4, col:8};
        var fractionResult:Object = LootContainerService.beginMapChestOpen(fractionTarget);
        var stringResult:Object = LootContainerService.beginMapChestOpen(stringTarget);
        var nanResult:Object = LootContainerService.beginMapChestOpen(nanTarget);
        var infinityResult:Object = LootContainerService.beginMapChestOpen(infinityTarget);
        var knownMissingResult:Object = LootContainerService.beginMapChestOpen(knownMissingTarget);
        var mixedMalformedResult:Object = LootContainerService.beginMapChestOpen(mixedMalformedTarget);
        var mixedSignResult:Object = LootContainerService.beginMapChestOpen(mixedSignTarget);
        var negativePairResult:Object = LootContainerService.beginMapChestOpen(negativePairTarget);
        var unrelatedResult:Object = LootContainerService.beginMapChestOpen(unrelatedTarget);
        check(LootContainerService.classifyMapChestShape(fractionTarget)
                    == "unsupported_grid_shape"
                && LootContainerService.classifyMapChestShape(stringTarget)
                    == "unsupported_grid_shape"
                && LootContainerService.classifyMapChestShape(nanTarget)
                    == "unsupported_grid_shape"
                && LootContainerService.classifyMapChestShape(infinityTarget)
                    == "unsupported_grid_shape"
                && LootContainerService.classifyMapChestShape(knownMissingTarget)
                    == "unsupported_grid_shape"
                && LootContainerService.classifyMapChestShape(mixedMalformedTarget)
                    == "unsupported_grid_shape"
                && LootContainerService.classifyMapChestShape(mixedSignTarget)
                    == "unsupported_grid_shape"
                && LootContainerService.classifyMapChestShape(negativePairTarget)
                    == "unsupported_grid_shape"
                && LootContainerService.classifyMapChestShape(unrelatedTarget)
                    == "not_web_loot_grid"
                && fractionResult.handled && stringResult.handled
                && nanResult.handled && infinityResult.handled
                && knownMissingResult.handled && mixedMalformedResult.handled
                && mixedSignResult.handled && negativePairResult.handled
                && !unrelatedResult.handled && !unrelatedResult.reserved
                && unrelatedResult.reason == "not_web_loot_grid",
            "六箱域内 malformed/负数/混合符号 fail closed；正网格投影召唤器不被 loot 劫持");
        var markerIgnored:Object = {presetName:"装备箱", row:2, col:4,
            chestRolloutId:"s1.partial"};
        var markerIgnoredResult:Object = LootContainerService.beginMapChestOpen(markerIgnored);
        check(markerIgnoredResult.handled && markerIgnoredResult.reserved,
            "authored rollout marker 不再参与运行时路由");
        LootContainerService.abortReservedOpen(markerIgnored, "test_marker_ignored");

        var target:Object = makeTarget("s1.reserve");
        var inventory:ArrayInventory = makeInventory([stack(STACK, 2, 1)]);
        var begun:Object = LootContainerService.beginMapChestOpen(target);
        var reentrantBegin:Object = null;
        var committed:Object = LootContainerService.commitReservedOpen(target, inventory,
            function(box:Object):Boolean {
                reentrantBegin = LootContainerService.beginMapChestOpen(
                    makeTarget("s1.reentrant-busy"));
                return LootContainerService.observeDeath(box).ownKill === true;
            });
        var overwrite:Object = LootContainerService.commitReservedOpen(
            target, makeInventory([]), function(box:Object):Boolean { return false; });
        var secondTarget:Object = LootContainerService.beginMapChestOpen(makeTarget("s1.second"));
        var pendingOpen:Object = LootContainerService.guardOpenGrid(target);
        var pendingBreak:Object = LootContainerService.guardBreakGrid(target);
        var unrelatedBreak:Object = LootContainerService.guardBreakGrid(
            makeTarget("s1.break-other"));
        check(begun.handled && begun.state == "LOOT_COMMIT_PENDING"
                && reentrantBegin.handled && !reentrantBegin.reserved
                && reentrantBegin.reason == "loot_flow_busy"
                && !overwrite.success && overwrite.error == "materialization_conflict"
                && secondTarget.handled && secondTarget.reason == "loot_flow_busy"
                && !pendingOpen.handled
                && pendingOpen.reason == "loot_reservation_ready"
                && pendingBreak.handled && pendingBreak.reason == "loot_reservation_pending"
                && !unrelatedBreak.handled,
            "commit 先固化唯一 inventory；覆盖、并发 reservation 与同箱破碎均 fail closed");

        var duplicateDeath:Object = LootContainerService.observeDeath(target);
        var active:Object = LootContainerService.activateReservedOpen(target);
        var revision:Number = active.authorityRevision;
        var duplicateActivation:Object = LootContainerService.activateReservedOpen(target);
        var activeBreak:Object = LootContainerService.guardBreakGrid(target);
        check(committed.success
                && duplicateDeath.ownKill && duplicateDeath.reason == "duplicate_own_death"
                && active.success && active.closeLease != ""
                && duplicateActivation.success && duplicateActivation.duplicate
                && duplicateActivation.authorityRevision == revision
                && activeBreak.handled && activeBreak.reason == "loot_authority_active",
            "kill proof 后重复 death/open-frame 均幂等且不推进 revision");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testBreakGuardIsTargetScopedAcrossSuspendedAndPending():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var suspendedFlow:Object = activate(
                [stack(STACK, 1, 83)], "s1.break-guard-suspended");
            var suspendedAuthority:Object = snapshot(suspendedFlow);
            var suspended:Object = LootContainerService.execute("close", closeParams(
                suspendedAuthority, "close.break-guard-suspended",
                suspendedAuthority.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var sameSuspended:Object = LootContainerService.guardBreakGrid(
                suspendedFlow.target);
            var otherSuspended:Object = LootContainerService.guardBreakGrid(
                makeTarget("s1.break-other-suspended"));
            var malformedSuspendedTarget:Object = makeTarget(
                "s1.break-malformed-suspended");
            malformedSuspendedTarget.row = 0;
            malformedSuspendedTarget.col = 1;
            var malformedSuspended:Object = LootContainerService.guardBreakGrid(
                malformedSuspendedTarget);
            check(suspended.success && suspended.state == "LOOT_SUSPENDED"
                    && sameSuspended.handled
                    && sameSuspended.reason == "loot_suspended"
                    && !otherSuspended.handled
                    && otherSuspended.reason == "break_direct_drop"
                    && malformedSuspended.handled
                    && malformedSuspended.reason == "unsupported_grid_shape",
                "suspended A 只拦同箱与 malformed；合法正网格 B 破碎继续 direct drop");
            LootContainerService.expireScene("scene_cleanup");

            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var pendingFlow:Object = activate(
                [stack(STACK, 1, 84)], "s1.break-guard-pending");
            LootContainerService.requestOpenPanel();
            var openAttemptSeq:Number = Number(
                sent[0].payload.initData.openAttemptSeq);
            var pendingAuthority:Object = snapshot(pendingFlow);
            LootContainerService.testOnlyFailNextPostCommit("dirty");
            var pending:Object = LootContainerService.execute("claim", claimParams(
                pendingAuthority, 0, "claim.break-guard-pending"));
            var samePending:Object = LootContainerService.guardBreakGrid(
                pendingFlow.target);
            var otherPending:Object = LootContainerService.guardBreakGrid(
                makeTarget("s1.break-other-pending"));
            var malformedPendingTarget:Object = makeTarget(
                "s1.break-malformed-pending");
            malformedPendingTarget.row = 0;
            malformedPendingTarget.col = 1;
            var malformedPending:Object = LootContainerService.guardBreakGrid(
                malformedPendingTarget);
            callbacks[0]({success:false, error:"callback timeout"});
            var terminal:Object = LootContainerService.execute("query",
                proofQueryParams(pendingAuthority, openAttemptSeq,
                    "pending-timeout-socket-proof"));
            check(!pending.success && pending.error == "commit_pending"
                    && pending.state == "LOOT_COMMIT_PENDING"
                    && samePending.handled
                    && samePending.reason == "claim_commit_pending"
                    && !otherPending.handled
                    && otherPending.reason == "break_direct_drop"
                    && malformedPending.handled
                    && malformedPending.reason == "unsupported_grid_shape"
                    && _root.server.forcedReasons.length == 1
                    && terminal.success && terminal.state == "CONSUMED"
                    && pendingFlow.inventory.getItem("0") == null
                    && _root.物品栏.背包.getItem("0") != null,
                "pending A 的 B 破碎不丢奖励；未知 ACK 断 generation 后结清 journal 与 exact proof");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testMaterializedInventoryValidationFence():Void {
        resetWorld();
        var target:Object = makeTarget("s1.materialization-fence-inventory");
        var inventory:ArrayInventory = new ArrayInventory(null, 7);
        var item:BaseItem = stack(STACK, 1, 82);
        inventory.add(0, item);
        var begun:Object = LootContainerService.beginMapChestOpen(target);
        var killCalls:Number = 0;
        var inventoryRejected:Object = LootContainerService.commitReservedOpen(
            target, inventory,
            function(box:Object):Boolean { killCalls++; return true; });
        var replacement:ArrayInventory = makeInventory([stack(STACK, 1, 81)]);
        var overwriteRejected:Object = LootContainerService.commitReservedOpen(
            target, replacement,
            function(box:Object):Boolean { killCalls++; return true; });
        var abortRejected:Object = LootContainerService.abortReservedOpen(
            target, "materialization_failed");
        var expiryRejected:Object = LootContainerService.expireScene("scene_cleanup");
        var diagnostic:Object = LootContainerService.execute("query", {
            v:2,
            chestSessionId:begun.chestSessionId,
            lootContainerId:begun.lootContainerId,
            containerEpoch:begun.containerEpoch
        });
        var breakGuard:Object = LootContainerService.guardBreakGrid(target);

        check(!inventoryRejected.success
                && inventoryRejected.error == "invalid_loot_inventory"
                && inventoryRejected.state == "LOOT_COMMIT_PENDING"
                && inventoryRejected.remainingCount == 1 && killCalls == 0
                && !overwriteRejected.success
                && overwriteRejected.error == "materialization_conflict"
                && overwriteRejected.remainingCount == 1
                && !abortRejected.success && abortRejected.error == "commit_pending"
                && !expiryRejected.success && expiryRejected.error == "commit_pending"
                && !diagnostic.success && diagnostic.error == "commit_pending"
                && diagnostic.state == "LOOT_COMMIT_PENDING"
                && diagnostic.remainingCount == 1 && inventory.getItem("0") === item
                && breakGuard.handled && breakGuard.reason == "loot_reservation_pending",
            "planner inventory 先固化；capacity 拒绝后覆盖、abort 与 scene cleanup 均不可吞奖励");
    }

    private static function testReservationKillUnavailableRecovery():Void {
        resetWorld();
        var unavailableTarget:Object = makeTarget("s1.kill-unavailable");
        var unavailableInventory:ArrayInventory = makeInventory([stack(STACK, 1, 9)]);
        var unavailableBegin:Object = LootContainerService.beginMapChestOpen(unavailableTarget);
        var unavailable:Object = LootContainerService.commitReservedOpen(
            unavailableTarget, unavailableInventory, null);
        var unavailableRetry:Object = LootContainerService.beginMapChestOpen(unavailableTarget);
        var unavailableBreak:Object = LootContainerService.guardBreakGrid(unavailableTarget);
        var unavailableExpiry:Object = LootContainerService.expireScene("scene_cleanup");
        check(unavailableBegin.reserved
                && !unavailable.success && unavailable.error == "kill_adapter_unavailable"
                && unavailableRetry.handled && !unavailableRetry.reserved
                && unavailableRetry.reason == "loot_reservation_pending"
                && unavailableBreak.handled
                && unavailableBreak.reason == "loot_reservation_pending"
                && !unavailableExpiry.success
                && unavailableExpiry.error == "commit_pending"
                && unavailableExpiry.state == "LOOT_COMMIT_PENDING"
                && unavailableInventory.getItem("0") != null,
            "kill adapter 缺失保留 pending hard fence，scene cleanup 不得吞掉已物化奖励");
    }

    private static function testReservationActivationGateRecovery():Void {
        resetWorld();
        var gateTarget:Object = makeTarget("s1.activation-gate");
        var gateInventory:ArrayInventory = makeInventory([stack(STACK, 1, 10)]);
        LootContainerService.beginMapChestOpen(gateTarget);
        var gateCommitted:Object = LootContainerService.commitReservedOpen(
            gateTarget, gateInventory,
            function(box:Object):Boolean { return false; });
        var rejected:Object = LootContainerService.activateReservedOpen(gateTarget);
        var gateRetry:Object = LootContainerService.beginMapChestOpen(gateTarget);
        var gateBreak:Object = LootContainerService.guardBreakGrid(gateTarget);
        var gateExpiry:Object = LootContainerService.expireScene("scene_cleanup");

        resetWorld();
        var holdTarget:Object = makeTarget("s1.activation-hold");
        holdTarget.stop = function():Void { throw "forced_target_hold_failure"; };
        var holdInventory:ArrayInventory = makeInventory([stack(STACK, 1, 11)]);
        LootContainerService.beginMapChestOpen(holdTarget);
        var holdCommitted:Object = LootContainerService.commitReservedOpen(
            holdTarget, holdInventory, function(box:Object):Boolean {
                box._killed = true;
                return LootContainerService.observeDeath(box).ownKill === true;
            });
        var holdRejected:Object = LootContainerService.activateReservedOpen(holdTarget);
        var holdExpiry:Object = LootContainerService.expireScene("scene_cleanup");
        var holdBreak:Object = LootContainerService.guardBreakGrid(holdTarget);
        check(!gateCommitted.success && gateCommitted.error == "kill_adapter_failed"
                && !rejected.success && rejected.error == "activation_gate_failed"
                && gateRetry.handled && gateRetry.reason == "loot_reservation_pending"
                && gateBreak.handled && gateBreak.reason == "loot_reservation_pending"
                && !gateExpiry.success && gateExpiry.error == "commit_pending"
                && gateInventory.getItem("0") != null
                && holdCommitted.success
                && !holdRejected.success && holdRejected.error == "target_hold_failed"
                && !holdExpiry.success && holdExpiry.error == "commit_pending"
                && holdExpiry.state == "LOOT_COMMIT_PENDING"
                && holdBreak.handled && holdBreak.reason == "loot_reservation_pending"
                && holdInventory.getItem("0") != null,
            "activation/target hold 内部失败保留 materialized pending hard fence，scene cleanup 不吞奖励");
    }

    private static function testUnexpectedDeathBeforeMaterialization():Void {
        resetWorld();
        var earlyDeathTarget:Object = makeTarget("s1.early-unexpected-death");
        var earlyBegin:Object = LootContainerService.beginMapChestOpen(earlyDeathTarget);
        var earlyDeath:Object = LootContainerService.observeDeath(earlyDeathTarget);
        var earlyTerminal:Object = LootContainerService.execute("query", {
            v:2, chestSessionId:earlyBegin.chestSessionId,
            lootContainerId:earlyBegin.lootContainerId,
            containerEpoch:earlyBegin.containerEpoch
        });
        var afterEarlyDeathTarget:Object = makeTarget("s1.after-early-death");
        var afterEarlyDeath:Object = LootContainerService.beginMapChestOpen(afterEarlyDeathTarget);
        check(!earlyDeath.ownKill && earlyDeath.reason == "unexpected_death"
                && earlyTerminal.success && earlyTerminal.state == "EXPIRED"
                && earlyTerminal.terminal.reason == "unexpected_death"
                && afterEarlyDeath.reserved,
            "物化前 unexpected death 无可 recovery inventory 时终止 reservation 并释放全局槽");
        LootContainerService.abortReservedOpen(afterEarlyDeathTarget, "test_cleanup");
    }

    private static function testProductionDeathUnloadOrdering():Void {
        resetWorld();
        var target:Object = makeTarget("s1.death-unload-order");
        var inventory:ArrayInventory = makeInventory([stack(STACK, 1, 13)]);
        LootContainerService.beginMapChestOpen(target);
        var deathDuringDispatch:Object = null;
        var committed:Object = LootContainerService.commitReservedOpen(
            target, inventory, function(box:Object):Boolean {
                deathDuringDispatch = LootContainerService.observeDeath(box);
                return deathDuringDispatch.ownKill === true;
            });
        // InteractionHandler 的 onUnload 可能在同步 death 后、open frame 前再次观察同一 target。
        var unloadBeforeActivation:Object = LootContainerService.observeDeath(target);
        var active:Object = LootContainerService.activateReservedOpen(target);
        var lateDeathAfterActivation:Object = LootContainerService.observeDeath(target);
        check(committed.success
                && deathDuringDispatch.reason == "own_kill_observed"
                && unloadBeforeActivation.ownKill
                && unloadBeforeActivation.reason == "duplicate_own_death"
                && active.success && active.state == "LOOT_ACTIVE"
                && lateDeathAfterActivation.ownKill
                && lateDeathAfterActivation.reason == "duplicate_own_death",
            "生产 death→onUnload→open-frame 顺序保持 own-kill proof 幂等，不误入 recovery");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testAbortReservationAndClaimExceptionRecovery():Void {
        resetWorld();
        var target:Object = makeTarget("s1.abort");
        var begun:Object = LootContainerService.beginMapChestOpen(target);
        var wrongTarget:Object = LootContainerService.abortReservedOpen(
            makeTarget("s1.not-current"), "materialization_failed");
        var stillReserved:Object = LootContainerService.beginMapChestOpen(makeTarget("s1.busy"));
        var aborted:Object = LootContainerService.abortReservedOpen(target, "materialization_failed");
        var tombstone:Object = LootContainerService.execute("query", {
            v:2, chestSessionId:begun.chestSessionId,
            lootContainerId:begun.lootContainerId, containerEpoch:begun.containerEpoch
        });
        var nextTarget:Object = makeTarget("s1.after-abort");
        var next:Object = LootContainerService.beginMapChestOpen(nextTarget);
        check(!wrongTarget.success && wrongTarget.error == "reservation_mismatch"
                && stillReserved.reason == "loot_flow_busy"
                && aborted.success && aborted.state == "EXPIRED"
                && tombstone.success && tombstone.terminal.reason == "materialization_failed"
                && next.reserved,
            "abort 只终止同 target 未 kill reservation，留下 tombstone 并立即释放全局槽");
        LootContainerService.abortReservedOpen(nextTarget, "test_cleanup");

        resetWorld();
        var flow:Object = activate([stack(STACK, 2, 11)], "s1.commit-throw");
        var before:Object = snapshot(flow);
        var ordinaryMaterialDict:Object = ItemUtil.materialDict;
        var throwingMaterialDict:Object = {};
        throwingMaterialDict.__resolve = function() { throw "forced_classification_error"; };
        var failed:Object;
        try {
            ItemUtil.materialDict = throwingMaterialDict;
            failed = LootContainerService.execute(
                "claim", claimParams(before, 0, "claim.throw"));
        } finally {
            ItemUtil.materialDict = ordinaryMaterialDict;
        }
        var sourceIntactAfterFailure:Boolean = flow.inventory.getItem("0") != null;
        var query:Object = LootContainerService.execute("query", queryParams(before));
        var retry:Object = LootContainerService.execute(
            "claim", claimParams(query, 0, "claim.retry"));
        check(!failed.success && failed.error == "commit_failed"
                && query.success && query.state == "LOOT_ACTIVE"
                && sourceIntactAfterFailure && flow.inventory.getItem("0") == null && retry.success,
            "commit 抛异常后恢复 LOOT_ACTIVE/_busy，原 source 可重新领取");
        LootContainerService.execute("close",
            closeParams(retry, "close.retry", retry.closeLease, false));

        resetWorld();
        var activeFlow:Object = activate([stack(STACK, 1, 12)], "s1.active-abort");
        var activeAbort:Object = LootContainerService.abortReservedOpen(
            activeFlow.target, "must_not_touch_active");
        var activeQuery:Object = LootContainerService.execute("query", queryParams(activeFlow.active));
        check(!activeAbort.success && activeAbort.error == "reservation_mismatch"
                && activeQuery.success && activeQuery.state == "LOOT_ACTIVE",
            "abortReservedOpen 不得终止或改写 active authority");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testSnapshotOwnedClaimsStaleAndConsumed():Void {
        resetWorld();
        var stackItem:BaseItem = stack(STACK, 7, 101);
        var equipmentItem:BaseItem = equipment(202);
        var flow:Object = activate([stackItem, equipmentItem], "s1.owned");
        var first:Object = snapshot(flow);
        var equipmentProjection:Object = first.snapshots[0].slots[1].item;
        check(first.success && first.snapshots.length == 3
                && first.snapshots[0].containerId == first.lootContainerId
                && first.snapshots[1].containerId == "背包"
                && equipmentProjection.itemKind == "equipment"
                && equipmentProjection.enhancementLevel == 4
                && equipmentProjection.tierSlotUsed
                && equipmentProjection.modSlotUsed == 1
                && equipmentProjection.modSlots[0].name == MOD
                && equipmentProjection.modSlots[0].displayName == "装备箱插件显示名"
                && equipmentProjection.modSlots[0].icon == "装备箱插件图标名",
            "snapshot 同时投影 loot/背包 lease、装备描述与插件三元身份");

        var equipmentClaim:Object = LootContainerService.execute(
            "claim", claimParams(first, 1, "claim.equipment"));
        var bagEquipment:Object = _root.物品栏.背包.getItem("0");
        check(equipmentClaim.success && bagEquipment === equipmentItem
                && bagEquipment.value.level == 4 && bagEquipment.value.tier == "二阶"
                && bagEquipment.value.mods[0] == MOD && bagEquipment.value.shots == 9
                && bagEquipment.lastUpdate == 202 && _root.存档系统.dirtyMark,
            "装备 BaseItem 原对象移入背包，descriptor 与 lastUpdate 不重建");

        var staleParams:Object = claimParams(first, 1, "claim.stale");
        var stale:Object = LootContainerService.execute("claim", staleParams);
        check(!stale.success && stale.error == "stale_state",
            "成功写后旧 authorityRevision/slot lease 全部失效");

        var second:Object = equipmentClaim;
        var forgedParams:Object = claimParams(second, 0, "claim.reverse");
        forgedParams.direction = "player_to_loot";
        var forged:Object = LootContainerService.execute("claim", forgedParams);
        check(!forged.success && forged.error == "transfer_forbidden"
                && flow.inventory.getItem("0") === stackItem,
            "伪造方向被 AS2 白名单拒绝且 source 零变化");

        var stackClaim:Object = LootContainerService.execute(
            "claim", claimParams(second, 0, "__proto__"));
        check(stackClaim.success && _root.物品栏.背包.getItem("1") === stackItem
                && stackClaim.remainingCount == 0,
            "普通栈在空目的槽保留 BaseItem 对象并清空 loot");

        var closeLease:String = stackClaim.closeLease;
        var closeRequest:Object = closeParams(stackClaim, "constructor", closeLease, false);
        var closed:Object = LootContainerService.execute("close", closeRequest);
        var duplicate:Object = LootContainerService.execute("close", closeRequest);
        var queried:Object = LootContainerService.execute("query", queryParams(closed));
        check(closed.success && closed.state == "CONSUMED" && closed.terminal.kind == "CONSUMED"
                && duplicate.success && queried.success
                && queried.lastAppliedOperationId == "constructor"
                && queried.snapshots.length == 0,
            "原型同名 operationId 仍可幂等；空箱 close/tombstone query 完成对账");
    }

    private static function testClaimBatchCommitsOnceAndIsIdempotent():Void {
        resetWorld();
        var first:BaseItem = stack(STACK, 2, 211);
        var second:BaseItem = stack(ANTIBIOTIC, 3, 212);
        var material:BaseItem = stack(MATERIAL, 4, 213);
        var flow:Object = activate([first, second, material], "s1.batch-success");
        var before:Object = snapshot(flow);
        var request:Object = claimBatchParams(before, [0, 1, 2], "batch.success");
        var result:Object = LootContainerService.execute("claimBatch", request);
        var initialBatchValid:Boolean = result.success
                && result.authorityRevision == before.authorityRevision + 3
                && result.remainingCount == 0 && result.snapshots.length == 3
                && flow.inventory.getItem("0") == null
                && flow.inventory.getItem("1") == null
                && flow.inventory.getItem("2") == null
                && _root.物品栏.背包.size() == 2
                && _root.收集品栏.材料.getValue(MATERIAL) == 4
                && _root.__lootSaveCalls == 1
                && result.lastAppliedOperationId == "batch.success";
        var duplicate:Object = LootContainerService.execute("claimBatch", request);
        var duplicateValid:Boolean = duplicate.success
                && duplicate.authorityRevision == result.authorityRevision
                && duplicate.remainingCount == 0 && _root.物品栏.背包.size() == 2
                && _root.收集品栏.材料.getValue(MATERIAL) == 4
                && _root.__lootSaveCalls == 1;
        var persistedBatchValid:Boolean = persistedSettlementBatchCommitsAtTail();
        check(initialBatchValid && persistedBatchValid,
            "claimBatch 只在批末返回投影；stage settlement 只落一条 root receipt 并 flush 一次");
        check(duplicateValid,
            "重复 claimBatch root operation 只返回当前投影，不重放任何子写");
    }

    private static function persistedSettlementBatchCommitsAtTail():Boolean {
        resetWorld();
        StageRunSession.testOnlyReset();
        _root.关卡可获得奖励品 = [
            [STACK, 1, 1], [MATERIAL, 1, 1]
        ];
        _root.当前为战斗地图 = false;

        var beganRun:Boolean = StageRunSession.begin("批量领奖批尾持久化", "困难");
        StageRunSession.finish("victory");
        var prepared:Boolean = StageRunSession.prepareSettlement();
        var stageState:Object = StageRunSession.testOnlySnapshot();
        var active:Object = prepared
            ? LootContainerService.beginStageSettlement(stageState.inventory, stageState.report)
            : null;
        var before:Object = active != null && active.success
            ? snapshot({active:active}) : null;
        _root.__lootSaveCalls = 0;
        var request:Object = before != null && before.success
            ? claimBatchParams(before, [0, 1], "batch.stage.tail") : null;
        var result:Object = request == null ? null
            : LootContainerService.execute("claimBatch", request);
        var storedReceipts:Object = stageState.settlementId == undefined ? null
            : StageRunSession.getPersistedSettlementReceipts(
                String(stageState.settlementId));

        var valid:Boolean = beganRun && prepared && result != null && result.success
                && result.remainingCount == 0
                && storedReceipts != null && storedReceipts.success
                && storedReceipts.remainingCount == 0
                && storedReceipts.receipts.length == 1
                && storedReceipts.receipts[0].operationId == "batch.stage.tail"
                && storedReceipts.receipts[0].kind == "claim_batch"
                && storedReceipts.receipts[0].appliedCount == 2
                && _root.__lootSaveCalls == 1;

        LootContainerService.testOnlyReset();
        StageRunSession.testOnlyReset();
        return valid;
    }

    private static function testClaimBatchSkipsCapacityBlockedSources():Void {
        resetWorld();
        var destination:BaseItem = stack(ANTIBIOTIC, 358, 220);
        _root.物品栏.背包.add(14, destination);
        for (var i:Number = 0; i < 50; i++) {
            if (i != 14) _root.物品栏.背包.add(i, stack(STACK, i + 1, 221 + i));
        }
        var blockedEquipment:BaseItem = equipment(280);
        var mergeable:BaseItem = stack(ANTIBIOTIC, 3, 281);
        var flow:Object = activate([blockedEquipment, mergeable], "s1.batch-partial");
        var before:Object = snapshot(flow);
        var blockedLease:String = String(before.snapshots[0].slots[0].slotLease);
        var mergeLease:String = String(before.snapshots[0].slots[1].slotLease);
        var request:Object = claimBatchParams(before, [0, 1], "batch.partial");
        var result:Object = LootContainerService.execute("claimBatch", request);
        check(result.success && result.authorityRevision == before.authorityRevision + 1
                && result.remainingCount == 1
                && flow.inventory.getItem("0") === blockedEquipment
                && flow.inventory.getItem("1") == null
                && destination.value == 361 && _root.物品栏.背包.size() == 50
                && result.lastAppliedOperationId == "batch.partial",
            "claimBatch 保留容量受阻格，同时领取后续可合并格并给出精确部分进度");
        check(result.snapshots[0].slots[0].slotLease == blockedLease
                && result.snapshots[0].slots[1].slotLease != mergeLease,
            "部分成功后受阻格租约跨兄弟写保持稳定，已领取格租约轮换");
        var duplicate:Object = LootContainerService.execute("claimBatch", request);
        check(duplicate.success && duplicate.authorityRevision == result.authorityRevision
                && duplicate.remainingCount == 1 && destination.value == 361
                && flow.inventory.getItem("0") === blockedEquipment,
            "部分成功 claimBatch 的重复请求不重试受阻格也不重复合并");
        var queried:Object = LootContainerService.execute("query", queryParams(result));
        check(queried.success && queried.snapshots[0].slots[0].slotLease == blockedLease,
            "部分成功后 query 投影仍携带同一受阻格租约，Web reconcile 可证明");
        var followUp:Object = LootContainerService.execute("claim",
            claimParams(result, 0, "batch.partial.followup"));
        check(!followUp.success && followUp.error == "target_full",
            "受阻格租约仍通过校验：补领被确定性容量拒绝而非 stale_state");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testClaimKeepsSiblingLeaseStable():Void {
        resetWorld();
        var claimed:BaseItem = equipment(400);
        var sibling:BaseItem = stack(ANTIBIOTIC, 2, 401);
        var flow:Object = activate([claimed, sibling], "s1.claim-sibling-lease");
        var before:Object = snapshot(flow);
        var claimedLease:String = String(before.snapshots[0].slots[0].slotLease);
        var siblingLease:String = String(before.snapshots[0].slots[1].slotLease);
        var result:Object = LootContainerService.execute("claim", claimParams(before, 0, "claim.sibling"));
        check(result.success && result.authorityRevision == before.authorityRevision + 1
                && result.snapshots[0].slots[0].slotLease != claimedLease
                && result.snapshots[0].slots[1].slotLease == siblingLease,
            "单格领取后被领取格租约轮换，兄弟格租约跨写保持稳定");
        var stale:Object = LootContainerService.execute("claim", claimParams(before, 1, "claim.sibling.stale"));
        check(!stale.success && stale.error == "stale_state",
            "旧快照的写仍被容器级 CAS 拒绝：租约稳定不削弱失鲜防护");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testClaimBatchZeroWriteAndDuplicateSlotFence():Void {
        resetWorld();
        for (var i:Number = 0; i < 50; i++) {
            _root.物品栏.背包.add(i, stack(STACK, i + 1, 310 + i));
        }
        var equipmentItem:BaseItem = equipment(390);
        var flow:Object = activate([equipmentItem], "s1.batch-zero-write");
        var before:Object = snapshot(flow);
        _root.存档系统.dirtyMark = false;
        var request:Object = claimBatchParams(before, [0], "batch.full");
        var result:Object = LootContainerService.execute("claimBatch", request);
        check(!result.success && result.error == "target_full"
                && result.authorityRevision == before.authorityRevision
                && result.remainingCount == 1
                && flow.inventory.getItem("0") === equipmentItem
                && _root.物品栏.背包.size() == 50 && !_root.存档系统.dirtyMark,
            "claimBatch 全部容量受阻时保留 exact 零写 authority proof");
        var duplicateSlot:Object = claimBatchParams(before, [0, 0], "batch.duplicate-slot");
        var rejected:Object = LootContainerService.execute("claimBatch", duplicateSlot);
        check(!rejected.success && rejected.error == "invalid_payload"
                && rejected.authorityRevision == before.authorityRevision
                && flow.inventory.getItem("0") === equipmentItem,
            "claimBatch 在首写前拒绝重复 physical slot");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testDrugClaimRoutingAndAffinity():Void {
        resetWorld();
        var occupied:BaseItem = stack(ANTIBIOTIC, 2, 39432);
        _root.物品栏.药剂栏.add(4, occupied);
        for (var i:Number = 0; i < 50; i++) {
            _root.物品栏.背包.add(i, stack(STACK, i + 1, 39440 + i));
        }
        var fullBagReward:BaseItem = stack(ANTIBIOTIC, 3, 39500);
        var fullBagFlow:Object = activate([fullBagReward], "s1.drug-existing-full-bag");
        var fullBagBefore:Object = snapshot(fullBagFlow);
        var fullBagRequest:Object = claimParams(
            fullBagBefore, 0, "claim.drug-existing-full-bag");
        var fullBagResult:Object = LootContainerService.execute("claim", fullBagRequest);
        var fullBagDuplicate:Object = LootContainerService.execute("claim", fullBagRequest);
        check(fullBagResult.success && fullBagResult.snapshots.length == 3
                && occupied.value == 5 && fullBagFlow.inventory.getItem("0") == null
                && _root.物品栏.背包.size() == 50
                && fullBagDuplicate.success && occupied.value == 5
                && _root.__lootSaveCalls == 1,
            "满背包仍优先合并第二组现有同名药剂；duplicate 不重放也不重存");

        resetWorld();
        var normalized:Object = DrugSlotAffinityService.normalizeSavedFeature(
            null, {}, function(itemKey:String):Boolean {
                return itemKey == ANTIBIOTIC;
            });
        normalized.feature.slots[4] = {
            itemKey:ANTIBIOTIC, lastDepletedSequence:7
        };
        normalized.feature.nextDepletedSequence = 8;
        _root._saveExt.drugLoadout = normalized.feature;
        var restoredReward:BaseItem = stack(ANTIBIOTIC, 4, 39510);
        var restoredFlow:Object = activate([restoredReward], "s1.drug-affinity-restore");
        var restoredBefore:Object = snapshot(restoredFlow);
        var restoredResult:Object = LootContainerService.execute("claim",
            claimParams(restoredBefore, 0, "claim.drug-affinity-restore"));
        check(restoredResult.success
                && _root.物品栏.药剂栏.getItem("4") === restoredReward
                && _root.物品栏.背包.size() == 0
                && _root._saveExt.drugLoadout.slots[4].itemKey == ANTIBIOTIC
                && _root._saveExt.drugLoadout.slots[4].lastDepletedSequence == 0,
            "耗尽 affinity 按最近序列恢复原物理槽，并转为 occupied 绑定");

        resetWorld();
        var low:BaseItem = stack(ANTIBIOTIC, 2, 39520);
        var high:BaseItem = stack(ANTIBIOTIC, 5, 39521);
        _root.物品栏.药剂栏.add(0, low);
        _root.物品栏.药剂栏.add(4, high);
        var duplicateNameReward:BaseItem = stack(ANTIBIOTIC, 3, 39522);
        var duplicateNameFlow:Object = activate(
            [duplicateNameReward], "s1.drug-lowest-physical-slot");
        var duplicateNameBefore:Object = snapshot(duplicateNameFlow);
        var duplicateNameResult:Object = LootContainerService.execute("claim",
            claimParams(duplicateNameBefore, 0, "claim.drug-lowest-physical-slot"));
        check(duplicateNameResult.success && low.value == 5 && high.value == 5,
            "两组同时存在同名药剂时固定选择最低物理槽，不依赖活动组");

        resetWorld();
        var newDrug:BaseItem = stack(ANTIBIOTIC, 6, 39530);
        var newDrugFlow:Object = activate([newDrug], "s1.drug-unbound-backpack");
        var newDrugBefore:Object = snapshot(newDrugFlow);
        var newDrugResult:Object = LootContainerService.execute("claim",
            claimParams(newDrugBefore, 0, "claim.drug-unbound-backpack"));
        check(newDrugResult.success && _root.物品栏.背包.getItem("0") === newDrug
                && _root.物品栏.药剂栏.size() == 0,
            "从未绑定的新药剂继续进入背包，不擅自占用空药剂槽");
    }

    private static function testClaimPendingEmptyQuery():Void {
        resetWorld();
        var equipmentItem:BaseItem = equipment(391);
        var equipmentFlow:Object = activate([equipmentItem], "s1.pending-equipment");
        var equipmentRequest:Object = claimParams(
            snapshot(equipmentFlow), 0, "claim.pending-equipment");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_destination_write", "after_false");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_source_write", "false");
        var equipmentPending:Object = LootContainerService.execute("claim", equipmentRequest);
        var equipmentDuplicatedInternally:Boolean = _root.物品栏.背包.getItem("0") === equipmentItem
            && equipmentFlow.inventory.getItem("0") === equipmentItem;
        var equipmentStillPending:Object = LootContainerService.execute(
            "query", queryParams(equipmentFlow.active));
        var equipmentCommitted:Object = LootContainerService.execute(
            "query", queryParams(equipmentFlow.active));
        check(!equipmentPending.success && equipmentPending.error == "commit_pending"
                && equipmentPending.state == "LOOT_COMMIT_PENDING"
                && equipmentDuplicatedInternally
                && !equipmentStillPending.success
                && equipmentStillPending.error == "commit_pending"
                && equipmentStillPending.state == "LOOT_COMMIT_PENDING"
                && equipmentCommitted.success
                && equipmentCommitted.lastAppliedOperationId == "claim.pending-equipment"
                && _root.物品栏.背包.getItem("0") === equipmentItem
                && equipmentFlow.inventory.getItem("0") == null,
            "ordinary empty-slot：destination 已落地却返回 false 时，两次 causal query 仅前滚 source 且不重复写入 destination");
    }

    private static function testClaimPendingMergeQuery():Void {
        resetWorld();
        var bagStack:BaseItem = stack(STACK, 4, 392);
        _root.物品栏.背包.add(0, bagStack);
        var mergeSource:BaseItem = stack(STACK, 2, 393);
        var mergeFlow:Object = activate([mergeSource], "s1.pending-merge");
        var mergeRequest:Object = claimParams(snapshot(mergeFlow), 0, "claim.pending-merge");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_source_write", "false");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_rollback", "throw");
        var mergePending:Object = LootContainerService.execute("claim", mergeRequest);
        var mergePendingState:Boolean = bagStack.value == 6
            && mergeFlow.inventory.getItem("0") === mergeSource;
        var mergeCommitted:Object = LootContainerService.execute(
            "query", queryParams(mergeFlow.active));
        check(!mergePending.success && mergePending.error == "commit_pending"
                && mergePendingState && mergeCommitted.success
                && bagStack.value == 6 && mergeFlow.inventory.getItem("0") == null,
            "ordinary merge：rollback throw 不清 pending；query 只删 source，不二次累加 destination");
    }

    private static function testClaimPendingCollectionQuery():Void {
        resetWorld();
        var materialItem:BaseItem = stack(MATERIAL, 3, 394);
        var materialFlow:Object = activate([materialItem], "s1.pending-material");
        var materialRequest:Object = claimParams(
            snapshot(materialFlow), 0, "claim.pending-material");
        LootClaimCommitCoordinator.testOnlyFailNext("special_source_write", "false");
        LootClaimCommitCoordinator.testOnlyFailNext("special_rollback", "false");
        var materialPending:Object = LootContainerService.execute("claim", materialRequest);
        var materialPendingState:Boolean = _root.收集品栏.材料.getValue(MATERIAL) == 3
            && materialFlow.inventory.getItem("0") === materialItem;
        var materialCommitted:Object = LootContainerService.execute(
            "query", queryParams(materialFlow.active));
        check(!materialPending.success && materialPending.error == "commit_pending"
                && materialPendingState && materialCommitted.success
                && _root.收集品栏.材料.getValue(MATERIAL) == 3
                && materialFlow.inventory.getItem("0") == null,
            "special material：rollback false 保留 before/after journal；query forward-complete 后材料不复制");
    }

    private static function testPendingClaimRejectsOperationDrift():Void {
        resetWorld();
        var pendingItem:BaseItem = equipment(3941);
        var flow:Object = activate([pendingItem], "s1.pending-operation-drift");
        var authority:Object = snapshot(flow);
        var original:Object = claimParams(authority, 0, "claim.pending-drift");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_destination_write", "after_false");
        var pending:Object = LootContainerService.execute("claim", original);

        var otherOperation:Object = LootContainerService.execute("claim",
            claimParams(authority, 0, "claim.other-operation"));
        check(!pending.success && pending.error == "commit_pending"
                && !otherOperation.success && otherOperation.error == "operation_conflict"
                && otherOperation.state == "LOOT_COMMIT_PENDING"
                && _root.物品栏.背包.getItem("0") === pendingItem
                && flow.inventory.getItem("0") === pendingItem,
            "pending claim 拒绝不同 operationId，source/destination exact 状态不变");

        var changedFingerprint:Object = claimParams(authority, 0, "claim.pending-drift");
        changedFingerprint.source.expectedLease = "loot.slot.drift";
        var fingerprintConflict:Object = LootContainerService.execute("claim", changedFingerprint);
        var expired:Object = LootContainerService.expireScene("scene_cleanup");
        check(!fingerprintConflict.success && fingerprintConflict.error == "operation_conflict"
                && fingerprintConflict.state == "LOOT_COMMIT_PENDING"
                && expired.success && expired.lastAppliedOperationId == "claim.pending-drift"
                && _root.物品栏.背包.getItem("0") === pendingItem
                && flow.inventory.getItem("0") == null,
            "pending claim 拒绝同 operationId 不同 fingerprint，随后只按原 journal 收敛");
    }

    private static function testPostCommitDirtyRetryGate():Void {
        var sourceOwner:MovieClip = _root.createEmptyMovieClip(
            "__loot_post_commit_dirty_source", _root.getNextHighestDepth());
        var destinationOwner:MovieClip = _root.createEmptyMovieClip(
            "__loot_post_commit_dirty_destination", _root.getNextHighestDepth());
        try {
            resetWorld();
            var item:BaseItem = stack(STACK, 2, 3942);
            var flow:Object = activate([item], "s1.post-commit-dirty");
            var sourceEvents:Number = 0;
            var destinationEvents:Number = 0;
            var sourceDispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(sourceOwner);
            var destinationDispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(destinationOwner);
            flow.inventory.setDispatcher(sourceDispatcher);
            _root.物品栏.背包.setDispatcher(destinationDispatcher);
            sourceDispatcher.subscribe("ItemRemoved", function():Void { sourceEvents++; });
            destinationDispatcher.subscribe("ItemAdded", function():Void { destinationEvents++; });

            var authority:Object = snapshot(flow);
            var operationId:String = "claim.post-commit-dirty";
            LootContainerService.testOnlyFailNextPostCommit("dirty");
            var pending:Object = LootContainerService.execute(
                "claim", claimParams(authority, 0, operationId));
            var snapshotBlocked:Object = snapshot(flow);
            var otherClaim:Object = LootContainerService.execute(
                "claim", claimParams(authority, 0, "claim.post-commit-other"));
            var closeBlocked:Object = LootContainerService.execute(
                "close", closeParams(authority, "close.post-commit", authority.closeLease, true));
            LootContainerService.testOnlyFailNextPostCommit("dirty");
            var expiryBlocked:Object = LootContainerService.expireScene("scene_cleanup");
            var recovered:Object = LootContainerService.execute("query", queryParams(authority));

            check(!pending.success && pending.error == "commit_pending"
                    && pending.state == "LOOT_COMMIT_PENDING"
                    && pending.lastAppliedOperationId == operationId
                    && !snapshotBlocked.success && snapshotBlocked.error == "commit_pending"
                    && !otherClaim.success && otherClaim.error == "commit_pending"
                    && !closeBlocked.success && closeBlocked.error == "commit_pending"
                    && !expiryBlocked.success && expiryBlocked.error == "commit_pending"
                    && expiryBlocked.state == "LOOT_COMMIT_PENDING"
                    && recovered.success && recovered.state == "LOOT_ACTIVE"
                    && recovered.lastAppliedOperationId == operationId
                    && _root.存档系统.dirtyMark === true
                    && flow.inventory.getItem("0") == null
                    && _root.物品栏.背包.getItem("0") === item
                    && sourceEvents == 1 && destinationEvents == 1,
                "journal 后 dirty 失败保持 pending；所有旁路拒绝，仅 causal query 完成 exact 副作用且事件一次");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            sourceOwner.removeMovieClip();
            destinationOwner.removeMovieClip();
        }
    }

    private static function testPostCommitDestinationCacheRetry():Void {
        var sourceOwner:MovieClip = _root.createEmptyMovieClip(
            "__loot_post_commit_cache_source", _root.getNextHighestDepth());
        var destinationOwner:MovieClip = _root.createEmptyMovieClip(
            "__loot_post_commit_cache_destination", _root.getNextHighestDepth());
        try {
            resetWorld();
            var dirtyWrites:Number = 0;
            var dirtyValue:Boolean = false;
            var saveSystem:Object = {};
            saveSystem.addProperty("dirtyMark",
                function():Boolean { return dirtyValue; },
                function(value:Boolean):Void { dirtyWrites++; dirtyValue = value; });
            // R1 步骤 9：A5 已迁 flushDurableNow，自定义存档系统同样挂 double
            saveSystem.flushDurableNow = _root.强制存盘;
            _root.存档系统 = saveSystem;

            var item:BaseItem = equipment(3943);
            var flow:Object = activate([item], "s1.post-commit-destination-cache");
            var sourceEvents:Number = 0;
            var destinationEvents:Number = 0;
            var sourceDispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(sourceOwner);
            var destinationDispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(destinationOwner);
            flow.inventory.setDispatcher(sourceDispatcher);
            _root.物品栏.背包.setDispatcher(destinationDispatcher);
            sourceDispatcher.subscribe("ItemRemoved", function():Void { sourceEvents++; });
            destinationDispatcher.subscribe("ItemAdded", function():Void { destinationEvents++; });

            var authority:Object = snapshot(flow);
            var request:Object = claimParams(
                authority, 0, "claim.post-commit-destination-cache");
            LootContainerService.testOnlyFailNextPostCommit("destination_cache");
            var pending:Object = LootContainerService.execute("claim", request);
            var eventsSuppressedBeforeRecovery:Boolean = sourceEvents == 0 && destinationEvents == 0;
            var recovered:Object = LootContainerService.execute("query", queryParams(authority));
            var duplicate:Object = LootContainerService.execute("claim", request);

            check(!pending.success && pending.error == "commit_pending"
                    && pending.state == "LOOT_COMMIT_PENDING"
                    && dirtyValue && dirtyWrites == 1
                    && eventsSuppressedBeforeRecovery
                    && flow.inventory.getItem("0") == null
                    && _root.物品栏.背包.getItem("0") === item
                    && recovered.success && recovered.state == "LOOT_ACTIVE"
                    && recovered.lastAppliedOperationId == "claim.post-commit-destination-cache"
                    && duplicate.success && dirtyWrites == 1
                    && sourceEvents == 1 && destinationEvents == 1,
                "destination cache 失败不重做 dirty/写入；query 恢复后 duplicate 也不重复事件");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            sourceOwner.removeMovieClip();
            destinationOwner.removeMovieClip();
        }
    }

    private static function testDurableSaveRetryGate():Void {
        resetWorld();
        var saveAttempts:Number = 0;
        _root.强制存盘 = function():Boolean {
            saveAttempts++;
            return saveAttempts >= 2;
        };
        // R1 步骤 9：A4/A5 已迁 flushDurableNow，同一 double 镜像到新 shim 入口
        _root.存档系统.flushDurableNow = _root.强制存盘;
        var item:BaseItem = stack(STACK, 3, 39431);
        var flow:Object = activate([item], "s1.durable-save-retry");
        var authority:Object = snapshot(flow);
        var request:Object = claimParams(authority, 0, "claim.durable-save-retry");
        var pending:Object = LootContainerService.execute("claim", request);
        var snapshotBlocked:Object = snapshot(flow);
        var recovered:Object = LootContainerService.execute("query", queryParams(authority));
        var duplicate:Object = LootContainerService.execute("claim", request);

        check(!pending.success && pending.error == "commit_pending"
                && pending.state == "LOOT_COMMIT_PENDING"
                && !snapshotBlocked.success && snapshotBlocked.error == "commit_pending"
                && flow.inventory.getItem("0") == null
                && _root.物品栏.背包.getItem("0") === item
                && recovered.success && recovered.state == "LOOT_ACTIVE"
                && duplicate.success && saveAttempts == 2,
            "资产已写但 flush 返回 false 时保持 pending；causal query strict true 后才成功且 duplicate 不重存");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testPersistedSettlementJournalRehydration():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            StageRunSession.testOnlyReset();
            _root.关卡可获得奖励品 = [
                [STACK, 1, 1], [STACK, 1, 1], [STACK, 1, 1]
            ];
            _root.当前为战斗地图 = false;

            var beganRun:Boolean = StageRunSession.begin("领取回包丢失恢复", "困难");
            StageRunSession.finish("victory");
            var prepared:Boolean = StageRunSession.prepareSettlement();
            var before:Object = StageRunSession.testOnlySnapshot();
            var firstBegin:Object = prepared
                ? LootContainerService.beginStageSettlement(before.inventory, before.report)
                : null;
            var firstSnapshot:Object = firstBegin != null && firstBegin.success
                ? snapshot({active:firstBegin}) : null;
            var firstRequest:Object = firstSnapshot != null && firstSnapshot.success
                ? claimParams(firstSnapshot, 0, "claim.restart-receipt.1") : null;
            var firstClaim:Object = firstRequest == null ? null
                : LootContainerService.execute("claim", firstRequest);
            var suspended:Object = firstClaim == null ? null
                : LootContainerService.execute("close", closeParams(
                    firstClaim, "close.restart-receipt", firstClaim.closeLease, false));
            var pauseReleased:Object = suspended == null ? null
                : LootContainerService.releaseSuspendedPauseForClose();
            var resumed:Object = pauseReleased != null && pauseReleased.success
                ? LootContainerService.resumeStageSettlement() : null;
            if (callbacks.length > 0) callbacks[0](panelOpenAcceptedAck());
            var resumedSnapshot:Object = resumed != null && resumed.success
                ? snapshot({active:resumed}) : null;
            var secondRequest:Object = resumedSnapshot != null && resumedSnapshot.success
                ? claimParams(resumedSnapshot, 1, "claim.restart-receipt.2") : null;
            var secondClaim:Object = secondRequest == null ? null
                : LootContainerService.execute("claim", secondRequest);

            // 模拟两次资产 receipt 之间发生 suspend/resume revision 跳号，且第二次
            // success 回包丢失后 AS2 authority 重建。资产序列仍须精确恢复。
            LootContainerService.testOnlyReset();
            StageRunSession.resetForRestart();
            var restored:Object = StageRunSession.restorePendingSettlement();
            var after:Object = StageRunSession.testOnlySnapshot();
            var secondBegin:Object = restored != null && restored.success
                ? LootContainerService.beginStageSettlement(after.inventory, after.report)
                : null;
            var storedReceipts:Object = after.settlementId == undefined ? null
                : StageRunSession.getPersistedSettlementReceipts(String(after.settlementId));

            check(beganRun && prepared && firstClaim != null && firstClaim.success
                    && firstClaim.remainingCount == 2
                    && suspended != null && suspended.success
                    && suspended.authorityRevision == firstClaim.authorityRevision + 1
                    && pauseReleased != null && pauseReleased.success
                    && resumed != null && resumed.success && resumed.reopened
                    && resumed.authorityRevision == suspended.authorityRevision + 1
                    && secondClaim != null && secondClaim.success
                    && secondClaim.authorityRevision == resumed.authorityRevision + 1
                    && secondClaim.remainingCount == 1
                    && restored != null && restored.success && restored.remainingCount == 1
                    && secondBegin != null && secondBegin.success
                    && secondBegin.authorityRevision == secondClaim.authorityRevision
                    && secondBegin.lastAppliedOperationId == "claim.restart-receipt.2"
                    && secondBegin.remainingCount == 1
                    && storedReceipts != null && storedReceipts.success
                    && storedReceipts.originalCount == 3
                    && storedReceipts.remainingCount == 1
                    && storedReceipts.receipts.length == 2
                    && storedReceipts.receipts[0].remainingCount == 2
                    && storedReceipts.receipts[1].remainingCount == 1,
                "领取-关闭-重开-再领取后重启，durable journal 容许非资产 revision 跳号并精确恢复");

            LootContainerService.testOnlyReset();
            StageRunSession.testOnlyReset();
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSceneTeardownPendingBarrier():Void {
        var manager:SceneManager = SceneManager.getInstance();
        var previousWorld:MovieClip = manager.gameworld;
        var testWorld:MovieClip = null;
        try {
            resetWorld();
            var item:BaseItem = equipment(3944);
            var flow:Object = activate([item], "s1.scene-teardown-barrier");
            LootContainerService.testOnlyFailNextPostCommit("dirty");
            var pending:Object = LootContainerService.execute(
                "claim", claimParams(snapshot(flow), 0, "claim.scene-teardown-barrier"));

            testWorld = _root.createEmptyMovieClip(
                "__loot_scene_teardown_barrier", _root.getNextHighestDepth());
            var dispatcher:Object = {
                destroyCount:0,
                destroy:function():Void { this.destroyCount++; }
            };
            testWorld.dispatcher = dispatcher;
            manager.gameworld = testWorld;

            // 再阻断 expireScene 内的 mandatory-effect retry，首轮必须完整保留 world。
            LootContainerService.testOnlyFailNextPostCommit("dirty");
            var blocked:Boolean = manager.removeGameWorld();
            var retained:Boolean = manager.gameworld === testWorld
                && dispatcher.destroyCount == 0 && testWorld._parent != null;
            var removed:Boolean = manager.removeGameWorld();
            var terminal:Object = LootContainerService.execute(
                "query", queryParams(flow.active));

            check(!pending.success && pending.error == "commit_pending"
                    && !blocked && retained && removed
                    && manager.gameworld == null && dispatcher.destroyCount == 1
                    && terminal.success && terminal.state == "EXPIRED"
                    && terminal.lastAppliedOperationId == "claim.scene-teardown-barrier"
                    && _root.物品栏.背包.getItem("0") === item
                    && flow.inventory.getItem("0") == null
                    && _root.存档系统.dirtyMark === true,
                "SceneManager 在 commit/effects pending 时零 teardown；下一次收敛后才销毁 world");
        } finally {
            if (testWorld != null && testWorld._parent != null) testWorld.removeMovieClip();
            manager.gameworld = previousWorld;
            LootContainerService.testOnlyReset();
        }
    }

    private static function testTransportDetachUnpauseLastItemRetry():Void {
        var sourceOwner:MovieClip = _root.createEmptyMovieClip(
            "__loot_detach_unpause_source", _root.getNextHighestDepth());
        var destinationOwner:MovieClip = _root.createEmptyMovieClip(
            "__loot_detach_unpause_destination", _root.getNextHighestDepth());
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var item:BaseItem = equipment(3951);
            var flow:Object = activate([item], "s1.detach-unpause-last-item");
            LootContainerService.requestOpenPanel();
            callbacks[0](panelOpenAcceptedAck());
            var openAttemptSeq:Number = Number(sent[0].payload.initData.openAttemptSeq);
            var sourceEvents:Number = 0;
            var destinationEvents:Number = 0;
            var sourceDispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(sourceOwner);
            var destinationDispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(destinationOwner);
            flow.inventory.setDispatcher(sourceDispatcher);
            _root.物品栏.背包.setDispatcher(destinationDispatcher);
            sourceDispatcher.subscribe("ItemRemoved", function():Void { sourceEvents++; });
            destinationDispatcher.subscribe("ItemAdded", function():Void { destinationEvents++; });

            var authority:Object = snapshot(flow);
            LootContainerService.testOnlyFailNextPostCommit("dirty");
            var pending:Object = LootContainerService.execute("claim", claimParams(
                authority, 0, "claim.detach-unpause-last-item"));
            _root._webPanelPauseLease = "test-detach-unpause-last-item";
            LootContainerService.testOnlyFailNextTransportHandoff("unpause");
            var firstDetach:Object = LootContainerService.handlePanelRecovery({
                task:"cmd", action:"lootPanelRecovery",
                chestSessionId:authority.chestSessionId,
                lootContainerId:authority.lootContainerId,
                containerEpoch:authority.containerEpoch,
                openAttemptSeq:openAttemptSeq,
                recoveryNonce:"recovery.unpause.last.item",
                reason:"web_mount_failed"
            });
            var fenceHeld:Boolean = LootContainerService.hasPendingTransportDetach();
            var queryRecovered:Object = LootContainerService.execute(
                "query", proofQueryParams(authority, openAttemptSeq,
                    "recovery.unpause.last.item"));
            var fenceReleased:Boolean = !LootContainerService.hasPendingTransportDetach();

            check(!pending.success && pending.error == "commit_pending"
                    && firstDetach.handled && !firstDetach.recovered
                    && firstDetach.reason == "recovery_pending"
                    && fenceHeld && fenceReleased
                    && queryRecovered.success && queryRecovered.state == "CONSUMED"
                    && queryRecovered.terminal != null
                    && queryRecovered.terminal.kind == "CONSUMED"
                    && sourceEvents == 1 && destinationEvents == 1
                    && flow.inventory.getItem("0") == null
                    && _root.物品栏.背包.getItem("0") === item,
                "detach unpause retry");
        } finally {
            _root.server = previousServer;
            _root._webPanelPauseLease = undefined;
            sourceOwner.removeMovieClip();
            destinationOwner.removeMovieClip();
        }
    }

    private static function testTransportDetachConflictStaysPending():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var item:BaseItem = equipment(3952);
            var flow:Object = activate([item], "s1.detach-conflict");
            LootContainerService.requestOpenPanel();
            callbacks[0](panelOpenAcceptedAck());
            var openAttemptSeq:Number = Number(sent[0].payload.initData.openAttemptSeq);
            var authority:Object = snapshot(flow);

            LootClaimCommitCoordinator.testOnlyFailNext(
                "ordinary_destination_write", "after_false");
            var pending:Object = LootContainerService.execute(
                "claim", claimParams(authority, 0, "claim.detach-conflict"));
            var conflicting:BaseItem = equipment(3953);
            _root.物品栏.背包.transactionWrite(0, conflicting);
            _root._webPanelPauseLease = "test-detach-conflict";

            var detached:Object = LootContainerService.reconcileSocketDetach(flow.target);
            var exactRetry:Object = LootContainerService.execute("query",
                proofQueryParams(authority, openAttemptSeq, "socket.detach.conflict"));
            var expiryBlocked:Object = LootContainerService.expireScene("scene_cleanup");

            check(!pending.success && pending.error == "commit_pending"
                    && !detached.success && detached.error == "claim_commit_pending"
                    && detached.state == "LOOT_COMMIT_PENDING"
                    && !exactRetry.success && exactRetry.error == "commit_pending"
                    && !expiryBlocked.success && expiryBlocked.error == "commit_pending"
                    && LootContainerService.hasPendingTransportDetach()
                    && flow.inventory.getItem("0") === item
                    && _root.物品栏.背包.getItem("0") === conflicting
                    && _root._webPanelPauseLease == "test-detach-conflict"
                    && _root.存档系统.dirtyMark === false,
                "detach 遇 destination 冲突保持 journal、inventory、pause 与 scene hard fence");
        } finally {
            _root.server = previousServer;
            _root._webPanelPauseLease = undefined;
        }
    }

    private static function testPendingClaimSceneExpiryEmpty():Void {
        resetWorld();
        var emptyItem:BaseItem = stack(STACK, 2, 395);
        var emptyFlow:Object = activate([emptyItem], "s1.expiry-empty");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_source_write", "false");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_rollback", "false");
        var emptyPending:Object = LootContainerService.execute("claim", claimParams(
            snapshot(emptyFlow), 0, "claim.expiry-empty"));
        var emptyExpired:Object = LootContainerService.expireScene("scene_cleanup");
        check(!emptyPending.success && emptyPending.error == "commit_pending"
                && emptyExpired.success && emptyExpired.state == "EXPIRED"
                && emptyExpired.lastAppliedOperationId == "claim.expiry-empty"
                && _root.物品栏.背包.getItem("0") === emptyItem
                && emptyFlow.inventory.getItem("0") == null
                && emptyExpired.remainingCount == 0 && _root.存档系统.dirtyMark,
            "scene cleanup 先完成 ordinary empty-slot pending，再写 journal/dirty 并终止");
    }

    private static function testPendingClaimSceneExpiryMerge():Void {
        resetWorld();
        var mergeBag:BaseItem = stack(STACK, 4, 396);
        _root.物品栏.背包.add(0, mergeBag);
        var mergeItem:BaseItem = stack(STACK, 3, 397);
        var mergeFlow:Object = activate([mergeItem], "s1.expiry-merge");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_source_write", "false");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_rollback", "throw");
        var mergePending:Object = LootContainerService.execute("claim", claimParams(
            snapshot(mergeFlow), 0, "claim.expiry-merge"));
        var mergeExpired:Object = LootContainerService.expireScene("scene_cleanup");
        check(!mergePending.success && mergePending.error == "commit_pending"
                && mergeExpired.success && mergeExpired.lastAppliedOperationId == "claim.expiry-merge"
                && mergeBag.value == 7 && mergeFlow.inventory.getItem("0") == null
                && mergeExpired.remainingCount == 0 && _root.存档系统.dirtyMark,
            "scene cleanup 先完成 ordinary merge pending，destination 不二次累加");
    }

    private static function testPendingClaimSceneExpiryEquipment():Void {
        resetWorld();
        var expiryEquipment:BaseItem = equipment(398);
        var equipmentFlow:Object = activate([expiryEquipment], "s1.expiry-equipment");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_destination_write", "after_false");
        LootClaimCommitCoordinator.testOnlyFailNext("ordinary_source_write", "false");
        var equipmentPending:Object = LootContainerService.execute("claim", claimParams(
            snapshot(equipmentFlow), 0, "claim.expiry-equipment"));
        var equipmentExpired:Object = LootContainerService.expireScene("scene_cleanup");
        check(!equipmentPending.success && equipmentPending.error == "commit_pending"
                && equipmentExpired.success
                && equipmentExpired.lastAppliedOperationId == "claim.expiry-equipment"
                && _root.物品栏.背包.getItem("0") === expiryEquipment
                && equipmentFlow.inventory.getItem("0") == null
                && equipmentExpired.remainingCount == 0 && _root.存档系统.dirtyMark,
            "scene cleanup 对 destination-after-false 装备执行 exact source settle 后才终止");
    }

    private static function testPendingClaimSceneExpiryScalar():Void {
        resetWorld();
        var moneyFlow:Object = activate([stack("金币", 5, 399)], "s1.expiry-scalar");
        LootClaimCommitCoordinator.testOnlyFailNext("special_source_write", "false");
        LootClaimCommitCoordinator.testOnlyFailNext("special_rollback", "false");
        var moneyPending:Object = LootContainerService.execute("claim", claimParams(
            snapshot(moneyFlow), 0, "claim.expiry-scalar"));
        var moneyExpired:Object = LootContainerService.expireScene("scene_cleanup");
        check(!moneyPending.success && moneyPending.error == "commit_pending"
                && moneyExpired.success && moneyExpired.lastAppliedOperationId == "claim.expiry-scalar"
                && _root.金钱 == 105 && moneyFlow.inventory.getItem("0") == null
                && moneyExpired.remainingCount == 0 && _root.存档系统.dirtyMark,
            "scene cleanup 先完成 scalar pending，数值不重复累加且进入成功 journal");
    }

    private static function testPendingClaimSceneExpiryCollection():Void {
        resetWorld();
        var collectionFlow:Object = activate(
            [stack(MATERIAL, 3, 400)], "s1.expiry-collection");
        LootClaimCommitCoordinator.testOnlyFailNext("special_source_write", "false");
        LootClaimCommitCoordinator.testOnlyFailNext("special_rollback", "throw");
        var collectionPending:Object = LootContainerService.execute("claim", claimParams(
            snapshot(collectionFlow), 0, "claim.expiry-collection"));
        var collectionExpired:Object = LootContainerService.expireScene("scene_cleanup");
        check(!collectionPending.success && collectionPending.error == "commit_pending"
                && collectionExpired.success
                && collectionExpired.lastAppliedOperationId == "claim.expiry-collection"
                && _root.收集品栏.材料.getValue(MATERIAL) == 3
                && collectionFlow.inventory.getItem("0") == null
                && collectionExpired.remainingCount == 0 && _root.存档系统.dirtyMark,
            "scene cleanup 先完成 collection pending，收集品不复制且成功副作用可持久化");
    }

    private static function testFullBackpackZeroSideEffect():Void {
        resetWorld();
        for (var i:Number = 0; i < 50; i++) _root.物品栏.背包.add(i, stack(STACK, i + 1, i + 1));
        var equipmentItem:BaseItem = equipment(303);
        var flow:Object = activate([equipmentItem], "s1.full");
        var snap:Object = snapshot(flow);
        _root.存档系统.dirtyMark = false;
        var result:Object = LootContainerService.execute("claim", claimParams(snap, 0, "claim.full"));
        check(!result.success && result.error == "target_full"
                && flow.inventory.getItem("0") === equipmentItem
                && _root.物品栏.背包.size() == 50 && !_root.存档系统.dirtyMark,
            "满背包装备领取失败时 source/背包/dirtyMark 均零副作用");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testFullBackpackExistingStackStillMerges():Void {
        resetWorld();
        var destination:BaseItem = stack(ANTIBIOTIC, 358, 304);
        _root.物品栏.背包.add(14, destination);
        for (var i:Number = 0; i < 50; i++) {
            if (i != 14) _root.物品栏.背包.add(i, stack(STACK, i + 1, 305 + i));
        }
        var source:BaseItem = stack(ANTIBIOTIC, 3, 355);
        var flow:Object = activate([source], "s1.full-existing-stack");
        var snap:Object = snapshot(flow);
        _root.存档系统.dirtyMark = false;
        var result:Object = LootContainerService.execute(
            "claim", claimParams(snap, 0, "claim.full-existing-stack"));
        check(result.success && result.authorityRevision == snap.authorityRevision + 1
                && result.remainingCount == 0
                && _root.物品栏.背包.size() == 50
                && _root.物品栏.背包.getItem("14") === destination
                && destination.value == 361 && flow.inventory.getItem("0") == null
                && _root.存档系统.dirtyMark,
            "50/50 满背包已有同名数值抗生素栈时仍原位合并，source 清空且 authority/dirty 推进");
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testMaterialAndInformationClaims():Void {
        resetWorld();
        var materialItem:BaseItem = stack(MATERIAL, 3, 401);
        var materialFlow:Object = activate([materialItem], "s1.material");
        var materialResult:Object = LootContainerService.execute(
            "claim", claimParams(snapshot(materialFlow), 0, "claim.material"));
        check(materialResult.success && _root.收集品栏.材料.getValue(MATERIAL) == 3
                && materialFlow.inventory.getItem("0") == null,
            "材料按独立 claim 原子进入材料域，不塞背包");
        LootContainerService.execute("close",
            closeParams(materialResult, "close.material", materialResult.closeLease, false));

        resetWorld();
        _root.收集品栏.情报.add(INFORMATION, 4);
        var infoItem:BaseItem = stack(INFORMATION, 2, 402);
        var infoFlow:Object = activate([infoItem], "s1.info");
        var infoSnapshot:Object = snapshot(infoFlow);
        _root.存档系统.dirtyMark = false;
        var capped:Object = LootContainerService.execute(
            "claim", claimParams(infoSnapshot, 0, "claim.info.cap"));
        check(!capped.success && capped.error == "cap_reached"
                && _root.收集品栏.情报.getValue(INFORMATION) == 4
                && infoFlow.inventory.getItem("0") === infoItem && !_root.存档系统.dirtyMark,
            "情报已满或差部分容量时整格保留，不静默 clamp");
        _root.收集品栏.情报.addValue(INFORMATION, -4);
        var infoClaim:Object = LootContainerService.execute(
            "claim", claimParams(infoSnapshot, 0, "claim.info.ok"));
        check(infoClaim.success && _root.收集品栏.情报.getValue(INFORMATION) == 2
                && infoFlow.inventory.getItem("0") == null,
            "目标可完整接收时情报整格提交并删除 source");
        LootContainerService.execute("close",
            closeParams(infoClaim, "close.info", infoClaim.closeLease, false));
    }

    private static function testCurrencyClaims():Void {
        resetWorld();
        var flow:Object = activate([
            stack("金币", 5, 501), stack("K点", 6, 502),
            stack("经验值", 7, 503), stack("技能点", 8, 504)
        ], "s1.currency");
        var current:Object = snapshot(flow);
        current = LootContainerService.execute("claim", claimParams(current, 0, "claim.money"));
        current = LootContainerService.execute("claim", claimParams(current, 1, "claim.kpoints"));
        current = LootContainerService.execute("claim", claimParams(current, 2, "claim.experience"));
        current = LootContainerService.execute("claim", claimParams(current, 3, "claim.skill"));
        check(current.success && _root.金钱 == 105 && _root.虚拟币 == 26
                && _root.经验值 == 37 && _root.技能点数 == 48
                && _root.__lootLevelChecks == 1 && current.remainingCount == 0,
            "金币/K点/经验值/技能点使用内部稳定键进入各自权威域");
        LootContainerService.execute("close",
            closeParams(current, "close.currency", current.closeLease, false));
    }

    private static function testAbandonExpireAndDuplicateClose():Void {
        resetWorld();
        var flow:Object = activate([stack(STACK, 1, 601)], "s1.abandon");
        var snap:Object = snapshot(flow);
        var lease:String = snap.closeLease;
        var abandonRequest:Object = closeParams(snap, "close.abandon", lease, true);
        _root._webPanelPauseLease = "test-terminal-visual-close-lease";
        var abandoned:Object = LootContainerService.execute("close", abandonRequest);
        var duplicate:Object = LootContainerService.execute("close", abandonRequest);
        check(abandoned.success && abandoned.state == "ABANDONED"
                && abandoned.terminal.remainingCount == 1 && duplicate.success
                && flow.target.playCount == 1 && !flow.target.stopped
                && _root._webPanelPauseLease == "test-terminal-visual-close-lease",
            "显式放弃产生 ABANDONED tombstone，duplicate close 不重复写；终态保留 pause 至 Host exact visual close");

        resetWorld();
        var expiring:Object = activate([stack(STACK, 2, 602)], "s1.expire");
        var activeSnapshot:Object = snapshot(expiring);
        _root._webPanelPauseLease = "test-scene-terminal-visual-close-lease";
        LootContainerService.expireScene("scene_cleanup");
        var expired:Object = LootContainerService.execute("query", queryParams(activeSnapshot));
        check(expired.success && expired.state == "EXPIRED"
                && expired.terminal.reason == "scene_cleanup" && expired.remainingCount == 1
                && _root._webPanelPauseLease == "test-scene-terminal-visual-close-lease",
            "scene cleanup 产生 EXPIRED 并保留 remainingCount；可见面板 lease 留给 Host teardown");
    }

    private static function testSuspendAnchorReopenIdentityAndStaleClose():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 3, 610)], "s1.suspend-reopen");
            var before:Object = snapshot(flow);
            var oldLease:String = before.closeLease;
            var suspendRequest:Object = closeParams(
                before, "close.suspend", oldLease, false);
            var suspended:Object = LootContainerService.execute("close", suspendRequest);
            var duplicateSuspend:Object = LootContainerService.execute("close", suspendRequest);
            check(suspended.success && suspended.state == "LOOT_SUSPENDED"
                    && suspended.closeLease == "" && suspended.terminal == null
                    && suspended.snapshots.length == 0 && suspended.remainingCount == 1
                    && duplicateSuspend.success && duplicateSuspend.state == "LOOT_SUSPENDED"
                    && flow.target._killed === true && flow.target.stopCount == 1
                    && flow.target.stopped,
                "非空 close(false) 落 first-class suspend，保留 killed/同一 inventory");

            var pauseReleased:Object = LootContainerService.releaseSuspendedPauseForClose();
            var same:Object = LootContainerService.beginMapChestOpen(flow.target);
            var neighbour:Object = LootContainerService.beginMapChestOpen(makeTarget("s1.suspend-neighbour"));
            var heroArea:Object = {};
            heroArea.hitTest = function(other:Object):Boolean { return true; };
            BoxInteractionArbiter.__setTestInteractionContext(
                {_x:0, Z轴坐标:0, area:heroArea}, null);
            try {
                _root.gameworld.dispatcher.emit();
            } finally {
                BoxInteractionArbiter.__clearTestInteractionContext();
            }
            check(pauseReleased.handled && pauseReleased.success
                    && same.handled && same.reopen && same.chestSessionId == before.chestSessionId
                    && neighbour.handled && !neighbour.reopen
                    && neighbour.reason == "loot_flow_busy"
                    && flow.target.dispatcher.pickUpCount == 1,
                "只有 exact suspended killed target 恢复互动资格；相邻网格箱保持 single-flow busy");

            var resumed:Object = LootContainerService.resumeSuspended(flow.target);
            var staleClose:Object = LootContainerService.execute("close", suspendRequest);
            var after:Object = LootContainerService.execute("query", queryParams(before));
            if (callbacks.length > 0) callbacks[0](panelOpenAcceptedAck());
            check(resumed.success && resumed.reopened && resumed.state == "LOOT_ACTIVE"
                    && resumed.chestSessionId == before.chestSessionId
                    && resumed.lootContainerId == before.lootContainerId
                    && resumed.containerEpoch == before.containerEpoch
                    && resumed.closeLease != "" && resumed.closeLease != oldLease
                    && sent.length == 1 && after.success && after.remainingCount == 1
                    && after.snapshots[0].slots[0].item.quantity == 3
                    && !staleClose.success && staleClose.error == "operation_conflict"
                    && flow.target.stopCount == 1 && flow.target._killed === true,
                "reopen 沿用 triple/物品且刷新 lease；旧 suspend op 与拾取副作用均不重放");
            LootContainerService.expireScene("scene_cleanup");
            check(flow.target.playCount == 1 && !flow.target.stopped,
                "terminal 先撤 anchor，再让 held target 自然继续 authored 时间轴");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSuspendPauseSocketBypass():Void {
        resetWorld();
        var flow:Object = activate([stack(STACK, 1, 611)], "s1.suspend-socket");
        var before:Object = snapshot(flow);
        var suspended:Object = LootContainerService.execute("close",
            closeParams(before, "close.suspend-socket", before.closeLease, false));
        var first:Object = LootContainerService.reconcileSocketDetach(flow.target);
        _root._webPanelPauseLease = "later-panel-lease";
        var second:Object = LootContainerService.reconcileSocketDetach(flow.target);
        check(suspended.success && first.success && first.suspendedWithoutPanel
                && first.pauseReleaseRequired && first.pauseReleased
                && first.state == "LOOT_SUSPENDED"
                && second.success && second.suspendedWithoutPanel
                && second.pauseReleaseRequired !== true
                && _root._webPanelPauseLease == "later-panel-lease"
                && LootContainerService.canReopenSuspendedTarget(flow.target),
            "socket close 对 suspend 只完成 exact pause proof；稳定态不派生替代展示、不 pending、不释放后来 lease");
        _root._webPanelPauseLease = undefined;
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testSuspendNoSendRollback():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var flow:Object = activate([stack(STACK, 2, 612)], "s1.suspend-nosend");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close",
                closeParams(before, "close.suspend-nosend", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            _root.server = null;
            var rejected:Object = LootContainerService.resumeSuspended(flow.target);
            var guarded:Object = LootContainerService.beginMapChestOpen(flow.target);
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var resumed:Object = LootContainerService.resumeSuspended(flow.target);
            check(!rejected.success && rejected.error == "panel_open_unavailable"
                    && rejected.state == "LOOT_SUSPENDED"
                    && guarded.handled && guarded.reopen
                    && resumed.success && resumed.state == "LOOT_ACTIVE"
                    && resumed.chestSessionId == before.chestSessionId
                    && sent.length == 1 && flow.target.stopCount == 1,
                "同步 no-send 保持 SUSPENDED anchor；transport 恢复后仍以原对象重开");
            if (callbacks.length > 0) callbacks[0](panelOpenAcceptedAck());
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSuspendSynchronousCallbackFailureRestoresAnchor():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            // 对齐真实 ServerManager：transport 对象 / 方法仍存在，但 socket
            // 未连接时 sendTaskWithCallback 会在当前调用栈同步回调失败。
            _root.server = {
                isSocketConnected:false,
                sendTaskWithCallback:function(task:String, payload:Object, extra:Object,
                                              callback:Function, timeoutMs:Number):Void {
                    callback({success:false, error:"socket not connected"});
                }
            };
            var flow:Object = activate([stack(STACK, 2, 615)], "s1.suspend-sync-callback");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close",
                closeParams(before, "close.suspend-sync-callback", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();

            var rejected:Object = LootContainerService.resumeSuspended(flow.target);
            var authority:Object = LootContainerService.execute("query", queryParams(before));
            var guard:Object = LootContainerService.beginMapChestOpen(flow.target);
            check(!rejected.success && rejected.error == "panel_open_unavailable"
                    && rejected.state == "LOOT_SUSPENDED" && rejected.reopened !== true
                    && authority.success && authority.state == "LOOT_SUSPENDED"
                    && authority.remainingCount == 1 && authority.closeLease == ""
                    && guard.handled && guard.reopen
                    && LootContainerService.canReopenSuspendedTarget(flow.target)
                    && flow.target.stopped,
                "transport 存在但 disconnected 的同步 callback failure 恢复 exact suspend，不误报 reopen");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSuspendAsyncRejectionRestoresAndStalesLateCallback():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 616)], "s1.suspend-async-reject");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close",
                closeParams(before, "close.suspend-async-reject", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();

            var first:Object = LootContainerService.resumeSuspended(flow.target);
            callbacks[0](panelOpenRejectedAck("panel_busy"));
            var suspended:Object = LootContainerService.execute("query", queryParams(before));
            var guarded:Object = LootContainerService.beginMapChestOpen(flow.target);

            // 再次重开后重放旧 attempt callback，exact openAttemptSeq 必须使其惰性。
            var second:Object = LootContainerService.resumeSuspended(flow.target);
            callbacks[0]({success:false, error:"callback timeout"});
            var active:Object = LootContainerService.execute("query", queryParams(before));
            if (callbacks.length > 1) callbacks[1](panelOpenAcceptedAck());
            check(first.success && first.reopened && callbacks.length == 2
                    && suspended.success && suspended.state == "LOOT_SUSPENDED"
                    && guarded.handled && guarded.reopen
                    && second.success && second.reopened && active.success
                    && active.state == "LOOT_ACTIVE" && active.remainingCount == 1
                    && flow.target.stopCount == 1,
                "async rejection 收回 exact suspend；新 reopen 后迟到旧 callback 不污染 authority");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSuspendAsyncTimeoutRestoresAnchor():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 617)], "s1.suspend-async-timeout");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close",
                closeParams(before, "close.suspend-async-timeout", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();

            var dispatched:Object = LootContainerService.resumeSuspended(flow.target);
            callbacks[0]({success:false, error:"callback timeout"});
            var authority:Object = LootContainerService.execute("query", queryParams(before));
            var guard:Object = LootContainerService.beginMapChestOpen(flow.target);
            var reopenReadyAfterDetach:Boolean =
                LootContainerService.canReopenSuspendedTarget(flow.target);
            var duplicateRelease:Object = LootContainerService.releaseSuspendedPauseForClose();
            check(dispatched.success && dispatched.reopened && sent.length == 1
                    && authority.success && authority.state == "LOOT_SUSPENDED"
                    && authority.remainingCount == 1 && authority.closeLease == ""
                    && guard.handled && guard.reopen
                    && reopenReadyAfterDetach && !duplicateRelease.handled
                    && _root.server.forcedReasons.length == 1
                    && flow.target.stopped,
                "async timeout 主动切断 generation，以 exact socket proof 收回当前 attempt 后开放 anchor");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSuspendSocketDetachOrderingAndLateCallback():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 618)], "s1.suspend-socket-order");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close",
                closeParams(before, "close.suspend-socket-order", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();

            var first:Object = LootContainerService.resumeSuspended(flow.target);
            var firstAttempt:Number = Number(sent[0].payload.initData.openAttemptSeq);
            // 对齐 ServerManager.onSocketClose：先执行 transport detach，随后才失败
            // _pendingCallbacks。此时必须直接恢复 Web-only suspend。
            var detached:Object = LootContainerService.reconcileSocketDetach(flow.target);
            var suspended:Object = LootContainerService.execute("query",
                proofQueryParams(before, firstAttempt, "socket.first.attempt"));
            var canRetry:Boolean = LootContainerService.canReopenSuspendedTarget(flow.target);

            var second:Object = LootContainerService.resumeSuspended(flow.target);
            var secondAttempt:Number = Number(sent[1].payload.initData.openAttemptSeq);
            var staleRecovery:Object = LootContainerService.handlePanelRecovery(
                recoveryEnvelope(before, firstAttempt,
                    "recovery.stale.first", "web_mount_failed"));
            callbacks[0]({success:false, error:"socket closed"});
            var afterLate:Object = LootContainerService.execute("query", queryParams(before));
            var currentRecovery:Object = LootContainerService.handlePanelRecovery(
                recoveryEnvelope(before, secondAttempt,
                    "recovery.current.second", "web_mount_failed"));
            var preAckProof:Object = LootContainerService.execute("query",
                proofQueryParams(before, secondAttempt, "recovery.current.second"));
            callbacks[1](panelOpenAcceptedAck());
            var recoveredSuspended:Object = LootContainerService.execute(
                "query", proofQueryParams(before, secondAttempt,
                    "recovery.current.second"));
            var duplicateRecovery:Object = LootContainerService.handlePanelRecovery(
                recoveryEnvelope(before, secondAttempt,
                    "recovery.current.second", "web_mount_failed"));
            var third:Object = LootContainerService.resumeSuspended(flow.target);
            var oldProofDuringThird:Object = LootContainerService.execute("query",
                proofQueryParams(before, secondAttempt, "recovery.current.second"));
            // second attempt 的重复 callback 迟到；第三次 attempt 必须保持 ACTIVE。
            callbacks[1](panelOpenAcceptedAck());
            var afterSecondLate:Object = LootContainerService.execute(
                "query", queryParams(before));
            if (callbacks.length > 2) callbacks[2](panelOpenAcceptedAck());

            check(first.success && first.reopened
                    && detached.success && detached.suspendedWithoutPanel
                    && detached.state == "LOOT_SUSPENDED"
                    && suspended.success && suspended.state == "LOOT_SUSPENDED"
                    && canRetry && second.success && second.reopened
                    && secondAttempt > firstAttempt
                    && !staleRecovery.handled && staleRecovery.reason == "stale_open_attempt"
                    && afterLate.success && afterLate.state == "LOOT_ACTIVE"
                    && currentRecovery.handled && !currentRecovery.recovered
                    && currentRecovery.reason == "recovery_pending"
                    && !preAckProof.success && preAckProof.error == "recovery_pending"
                    && recoveredSuspended.success
                    && recoveredSuspended.state == "LOOT_SUSPENDED"
                    && duplicateRecovery.handled && duplicateRecovery.recovered
                    && duplicateRecovery.duplicate
                    && third.success && third.reopened
                    && !oldProofDuringThird.success
                    && afterSecondLate.success && afterSecondLate.state == "LOOT_ACTIVE"
                    && callbacks.length == 3,
                "socket proof 恢复 suspend；pre-ACK recovery 只登记，ACK 后才应用且旧 proof 不证明新 ACTIVE");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSuspendReopenAnchorLossExpires():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 619)], "s1.suspend-reopen-anchor-loss");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close",
                closeParams(before, "close.suspend-reopen-anchor-loss", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var dispatched:Object = LootContainerService.resumeSuspended(flow.target);

            // callback 前 target 已失去 scene anchor；恢复不得停留 ACTIVE，也不得
            // 把同一 inventory 交给第二套展示生命周期。
            flow.target.area = null;
            callbacks[0](panelOpenRejectedAck("panel_busy"));
            var expired:Object = LootContainerService.execute("query", queryParams(before));
            var nextTarget:Object = makeTarget("s1.after-reopen-anchor-loss");
            var next:Object = LootContainerService.beginMapChestOpen(nextTarget);
            check(dispatched.success && dispatched.reopened
                    && expired.success && expired.state == "EXPIRED"
                    && expired.remainingCount == 1 && expired.terminal != null
                    && expired.terminal.reason == "suspended_anchor_lost"
                    && !LootContainerService.canReopenSuspendedTarget(flow.target)
                    && flow.target.playCount == 1
                    && next.handled && next.reserved,
                "reopen rollback 丢失 exact anchor 时显式 EXPIRED、释放 busy");
            LootContainerService.abortReservedOpen(nextTarget, "test_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSuspendSocketDetachAnchorLossReleasesPause():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 621)],
                "s1.suspend-socket-anchor-loss");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close", closeParams(before,
                "close.suspend-socket-anchor-loss", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var dispatched:Object = LootContainerService.resumeSuspended(flow.target);
            _root._webPanelPauseLease = "test-reopen-anchor-loss-lease";

            // 真实 socket close 先于 pending callback，且 target 已脱离 scene。
            // terminal EXPIRED 不能把本次 reopen 的全局 pause lease 留在空中。
            flow.target.area = null;
            var attemptSeq:Number = Number(sent[0].payload.initData.openAttemptSeq);
            var detached:Object = LootContainerService.reconcileSocketDetach(flow.target);
            var terminal:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptSeq, "socket.anchor.loss"));
            if (callbacks.length > 0) callbacks[0]({success:false, error:"socket closed"});
            var nextTarget:Object = makeTarget("s1.after-socket-anchor-loss");
            var next:Object = LootContainerService.beginMapChestOpen(nextTarget);
            check(dispatched.success && dispatched.reopened
                    && detached.success && detached.suspendedWithoutPanel
                    && detached.state == "EXPIRED" && detached.pauseReleaseRequired === false
                    && _root._webPanelPauseLease == undefined
                    && terminal.success && terminal.state == "EXPIRED"
                    && terminal.terminal != null
                    && terminal.terminal.reason == "suspended_anchor_lost"
                    && flow.target.playCount == 1
                    && next.handled && next.reserved,
                "pending reopen 断线+锚点丢失先释放 exact pause，再落 EXPIRED");
            LootContainerService.abortReservedOpen(nextTarget, "test_cleanup");
        } finally {
            _root._webPanelPauseLease = undefined;
            _root.server = previousServer;
        }
    }

    private static function testSuspendSocketDetachPauseReleaseRetry():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 622)],
                "s1.suspend-socket-unpause-retry");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close", closeParams(before,
                "close.suspend-socket-unpause-retry", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var dispatched:Object = LootContainerService.resumeSuspended(flow.target);
            _root._webPanelPauseLease = "test-reopen-unpause-retry-lease";
            LootContainerService.testOnlyFailNextTransportHandoff("unpause");

            var attemptSeq:Number = Number(sent[0].payload.initData.openAttemptSeq);
            var firstDetach:Object = LootContainerService.reconcileSocketDetach(flow.target);
            var fenceHeld:Boolean = LootContainerService.hasPendingTransportDetach();
            var leaseHeld:Boolean = _root._webPanelPauseLease != undefined;
            var ordinaryBlocked:Object = LootContainerService.execute(
                "query", queryParams(before));
            // exact socket proof 只重试被冻结的 pause-release 阶段；不得重滚、重发 open
            // 或先改变 authority。
            LootContainerService.testOnlyFailNextTransportHandoff("unpause");
            var proofStillPending:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptSeq, "socket.unpause.retry"));
            var recovered:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptSeq, "socket.unpause.retry"));
            var fenceReleased:Boolean = !LootContainerService.hasPendingTransportDetach();
            if (callbacks.length > 0) callbacks[0]({success:false, error:"socket closed"});
            var stable:Object = LootContainerService.execute("query", queryParams(before));

            check(dispatched.success && dispatched.reopened && sent.length == 1
                    && !firstDetach.success && firstDetach.suspendedWithoutPanel
                    && firstDetach.pauseReleaseRequired
                    && firstDetach.error == "suspend_pause_release_failed"
                    && firstDetach.state == "LOOT_COMMIT_PENDING"
                    && fenceHeld && leaseHeld
                    && !ordinaryBlocked.success && ordinaryBlocked.error == "commit_pending"
                    && !proofStillPending.success
                    && proofStillPending.state == "LOOT_COMMIT_PENDING"
                    && proofStillPending.error == "commit_pending"
                    && recovered.success && recovered.state == "LOOT_SUSPENDED"
                    && recovered.remainingCount == 1 && recovered.closeLease == ""
                    && fenceReleased && _root._webPanelPauseLease == undefined
                    && LootContainerService.canReopenSuspendedTarget(flow.target)
                    && stable.success && stable.state == "LOOT_SUSPENDED",
                "pending reopen pause release 首次失败保留完整 PENDING fence；causal query 仅重试 release 后恢复 suspend");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root._webPanelPauseLease = undefined;
            _root.server = previousServer;
        }
    }

    private static function testSuspendDirectReopenPauseReleaseRetry():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 623)],
                "s1.suspend-direct-unpause-retry");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close", closeParams(before,
                "close.suspend-direct-unpause-retry", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var dispatched:Object = LootContainerService.resumeSuspended(flow.target);

            // 明确 callback rejection 已经恢复 non-empty SUSPENDED；真实 lease 仍在时
            // 必须冻结 reopen 资格，exact webPanelUnpause 失败后可原地重试。
            _root._webPanelPauseLease = "test-direct-reopen-unpause-lease";
            callbacks[0](panelOpenRejectedAck("panel_busy"));
            var suspendedBefore:Object = LootContainerService.execute(
                "query", queryParams(before));
            var blockedBefore:Boolean = !LootContainerService.canReopenSuspendedTarget(
                flow.target);
            LootContainerService.testOnlyFailNextTransportHandoff("unpause");
            var firstRelease:Object = LootContainerService.releaseSuspendedPauseForClose();
            var suspendedAfterFailure:Object = LootContainerService.execute(
                "query", queryParams(before));
            var secondRelease:Object = LootContainerService.releaseSuspendedPauseForClose();
            var stable:Object = LootContainerService.execute("query", queryParams(before));
            var duplicateRelease:Object = LootContainerService.releaseSuspendedPauseForClose();

            check(dispatched.success && dispatched.reopened && sent.length == 1
                    && suspendedBefore.success
                    && suspendedBefore.state == "LOOT_SUSPENDED"
                    && blockedBefore && firstRelease.handled && !firstRelease.success
                    && suspendedAfterFailure.success
                    && suspendedAfterFailure.authorityRevision
                        == suspendedBefore.authorityRevision
                    && !LootContainerService.hasPendingTransportDetach()
                    && secondRelease.handled && secondRelease.success
                    && stable.success && stable.state == "LOOT_SUSPENDED"
                    && stable.authorityRevision == suspendedBefore.authorityRevision
                    && !duplicateRelease.handled
                    && _root._webPanelPauseLease == undefined
                    && LootContainerService.canReopenSuspendedTarget(flow.target)
                    && flow.target.playCount == 0,
                "direct reopen rejection 的 non-empty pause release 可 exact 重试且不改 revision");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root._webPanelPauseLease = undefined;
            _root.server = previousServer;
        }
    }

    private static function testSuspendTerminalReopenPauseReleaseRetry():Void {
        var previousServer:Object = _root.server;
        try {
            // empty reopen failure：首次内部 release 失败后必须保留 PENDING fence；
            // 未授权 proof 只投影 commit_pending，不得顺带推进 release。
            resetWorld();
            var emptySent:Array = [];
            var emptyCallbacks:Array = [];
            installPanelTransport(emptySent, emptyCallbacks);
            var emptyFlow:Object = activate([stack(STACK, 1, 625)],
                "s1.suspend-terminal-empty-unpause-retry");
            var emptyBefore:Object = snapshot(emptyFlow);
            LootContainerService.execute("close", closeParams(emptyBefore,
                "close.suspend-terminal-empty-unpause-retry",
                emptyBefore.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var emptyDispatched:Object = LootContainerService.resumeSuspended(
                emptyFlow.target);
            var emptyAttemptSeq:Number = Number(
                emptySent[0].payload.initData.openAttemptSeq);
            emptyFlow.inventory.remove(0);
            _root._webPanelPauseLease = "test-terminal-empty-unpause-lease";
            LootContainerService.testOnlyFailNextTransportHandoff("unpause");
            emptyCallbacks[0](panelOpenRejectedAck("panel_busy"));
            var emptyFenceHeld:Boolean = LootContainerService.hasPendingTransportDetach();
            var emptyPending:Object = LootContainerService.execute("query",
                proofQueryParams(emptyBefore, emptyAttemptSeq, "unapplied.empty.retry"));
            var emptyPendingRevision:Number = Number(emptyPending.authorityRevision);
            LootContainerService.testOnlyFailNextTransportHandoff("unpause");
            var emptyReleaseFailed:Object =
                LootContainerService.releaseSuspendedPauseForClose();
            var emptyPendingAgain:Object = LootContainerService.execute("query",
                proofQueryParams(emptyBefore, emptyAttemptSeq, "unapplied.empty.retry"));
            var emptyReleaseDone:Object =
                LootContainerService.releaseSuspendedPauseForClose();
            var emptyTerminal:Object = LootContainerService.execute(
                "query", queryParams(emptyBefore));
            var emptyStable:Object = LootContainerService.execute(
                "query", queryParams(emptyBefore));
            var emptyDuplicateRelease:Object =
                LootContainerService.releaseSuspendedPauseForClose();
            var afterEmptyTarget:Object = makeTarget("s1.after-terminal-empty-retry");
            var afterEmpty:Object = LootContainerService.beginMapChestOpen(afterEmptyTarget);
            LootContainerService.abortReservedOpen(afterEmptyTarget, "test_cleanup");

            // anchor-lost reopen failure 走同一 fence；成功释放后必须只落一次 EXPIRED。
            resetWorld();
            var anchorSent:Array = [];
            var anchorCallbacks:Array = [];
            installPanelTransport(anchorSent, anchorCallbacks);
            var anchorFlow:Object = activate([stack(STACK, 1, 626)],
                "s1.suspend-terminal-anchor-unpause-retry");
            var anchorBefore:Object = snapshot(anchorFlow);
            LootContainerService.execute("close", closeParams(anchorBefore,
                "close.suspend-terminal-anchor-unpause-retry",
                anchorBefore.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var anchorDispatched:Object = LootContainerService.resumeSuspended(
                anchorFlow.target);
            var anchorAttemptSeq:Number = Number(
                anchorSent[0].payload.initData.openAttemptSeq);
            anchorFlow.target.area = null;
            _root._webPanelPauseLease = "test-terminal-anchor-unpause-lease";
            LootContainerService.testOnlyFailNextTransportHandoff("unpause");
            anchorCallbacks[0](panelOpenRejectedAck("panel_busy"));
            var anchorFenceHeld:Boolean = LootContainerService.hasPendingTransportDetach();
            var anchorPending:Object = LootContainerService.execute("query",
                proofQueryParams(anchorBefore, anchorAttemptSeq, "unapplied.anchor.retry"));
            var anchorReleaseDone:Object =
                LootContainerService.releaseSuspendedPauseForClose();
            var anchorTerminal:Object = LootContainerService.execute(
                "query", queryParams(anchorBefore));
            var anchorStable:Object = LootContainerService.execute(
                "query", queryParams(anchorBefore));
            var afterAnchorTarget:Object = makeTarget("s1.after-terminal-anchor-retry");
            var afterAnchor:Object = LootContainerService.beginMapChestOpen(afterAnchorTarget);

            check(emptyDispatched.success && emptyDispatched.reopened
                    && emptyFenceHeld && !emptyPending.success
                    && emptyPending.state == "LOOT_COMMIT_PENDING"
                    && emptyPending.error == "commit_pending"
                    && emptyReleaseFailed.handled && !emptyReleaseFailed.success
                    && emptyPendingAgain.authorityRevision == emptyPendingRevision
                    && emptyReleaseDone.handled && emptyReleaseDone.success
                    && emptyTerminal.success && emptyTerminal.state == "CONSUMED"
                    && emptyTerminal.terminal != null
                    && emptyTerminal.terminal.reason == "panel_open_failure_empty"
                    && emptyStable.authorityRevision == emptyTerminal.authorityRevision
                    && !emptyDuplicateRelease.handled
                    && emptyFlow.target.playCount == 1
                    && afterEmpty.handled && afterEmpty.reserved
                    && anchorDispatched.success && anchorDispatched.reopened
                    && anchorFenceHeld && !anchorPending.success
                    && anchorPending.state == "LOOT_COMMIT_PENDING"
                    && anchorPending.error == "commit_pending"
                    && anchorReleaseDone.handled && anchorReleaseDone.success
                    && anchorTerminal.success && anchorTerminal.state == "EXPIRED"
                    && anchorTerminal.terminal != null
                    && anchorTerminal.terminal.reason == "suspended_anchor_lost"
                    && anchorStable.authorityRevision == anchorTerminal.authorityRevision
                    && anchorFlow.target.playCount == 1
                    && afterAnchor.handled && afterAnchor.reserved,
                "empty/anchor-lost reopen 的 pause release 失败保留可重试 fence；终态只提交一次且 proof shape 合法");
            LootContainerService.abortReservedOpen(afterAnchorTarget, "test_cleanup");
        } finally {
            _root._webPanelPauseLease = undefined;
            _root.server = previousServer;
        }
    }

    private static function testSuspendAcceptedRecoveryStaysSuspended():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 2, 623)],
                "s1.suspend-accepted-recovery");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close", closeParams(before,
                "close.suspend-accepted-recovery", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var dispatched:Object = LootContainerService.resumeSuspended(flow.target);
            var attemptSeq:Number = Number(sent[0].payload.initData.openAttemptSeq);
            callbacks[0](panelOpenAcceptedAck());

            var recovered:Object = LootContainerService.handlePanelRecovery({
                task:"cmd", action:"lootPanelRecovery",
                chestSessionId:before.chestSessionId,
                lootContainerId:before.lootContainerId,
                containerEpoch:before.containerEpoch,
                openAttemptSeq:attemptSeq,
                recoveryNonce:"recovery.accepted.reopen",
                reason:"web_mount_failed"
            });
            var authority:Object = LootContainerService.execute("query", queryParams(before));
            var proof:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptSeq, "recovery.accepted.reopen"));
            var guard:Object = LootContainerService.guardOpenGrid(
                flow.target);
            check(dispatched.success && dispatched.reopened
                    && recovered.handled && recovered.recovered
                    && recovered.suspended
                    && authority.success && authority.state == "LOOT_SUSPENDED"
                    && authority.remainingCount == 1
                    && proof.success && proof.state == "LOOT_SUSPENDED"
                    && LootContainerService.canReopenSuspendedTarget(flow.target)
                    && guard.handled && guard.reopen,
                "reopen recovery 在 accepted callback 前后都回到 first-class SUSPENDED");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function buildStableRecoveryProofHistory(targetId:String,
                                                             itemSeed:Number):Object {
        resetWorld();
        var sent:Array = [];
        var callbacks:Array = [];
        installPanelTransport(sent, callbacks);
        var flow:Object = activate([stack(STACK, 1, itemSeed)], targetId);
        var opened:Boolean = LootContainerService.requestOpenPanel();
        var attemptA:Number = Number(sent[0].payload.initData.openAttemptSeq);
        callbacks[0](panelOpenAcceptedAck());
        var before:Object = snapshot(flow);
        var closed:Object = LootContainerService.execute("close", closeParams(before,
            "close." + targetId, before.closeLease, false));
        LootContainerService.releaseSuspendedPauseForClose();

        var complete:Boolean = opened && closed.success
            && closed.state == "LOOT_SUSPENDED";
        var socketAttempts:Array = [];
        for (var i:Number = 0; i < 7; i++) {
            var sentBefore:Number = sent.length;
            var callbacksBefore:Number = callbacks.length;
            var reopened:Object = LootContainerService.resumeSuspended(flow.target);
            if (sent.length != sentBefore + 1
                    || callbacks.length != callbacksBefore + 1) {
                complete = false;
                break;
            }
            var attempt:Number = Number(
                sent[sent.length - 1].payload.initData.openAttemptSeq);
            socketAttempts.push(attempt);
            var detached:Object = LootContainerService.reconcileSocketDetach(flow.target);
            callbacks[callbacks.length - 1]({success:false, error:"socket closed"});
            if (!reopened.success || !detached.success
                    || detached.state != "LOOT_SUSPENDED") {
                complete = false;
                break;
            }
        }
        return {
            complete:complete && socketAttempts.length == 7,
            flow:flow,
            before:before,
            sent:sent,
            callbacks:callbacks,
            attemptA:attemptA,
            socketAttempts:socketAttempts
        };
    }

    private static function testCloseAttemptProofSurvivesRejectedReopen():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 2, 625)],
                "s1.close-attempt-proof");
            LootContainerService.requestOpenPanel();
            var attemptA:Number = Number(sent[0].payload.initData.openAttemptSeq);
            callbacks[0](panelOpenAcceptedAck());
            var before:Object = snapshot(flow);
            var closed:Object = LootContainerService.execute("close", closeParams(before,
                "close.attempt-proof", before.closeLease, false));
            var proofAfterLostClose:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "unknown.close.a"));
            var lateRecovery:Object = LootContainerService.handlePanelRecovery(
                recoveryEnvelope(before, attemptA, "late.close.a", "web_mount_failed"));
            callbacks[0](panelOpenAcceptedAck());
            LootContainerService.releaseSuspendedPauseForClose();

            var reopenedB:Object = LootContainerService.resumeSuspended(flow.target);
            var attemptB:Number = Number(sent[1].payload.initData.openAttemptSeq);
            var proofAWhileBActive:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "unknown.close.a"));
            var staleRecoveryA:Object = LootContainerService.handlePanelRecovery(
                recoveryEnvelope(before, attemptA, "late.close.a", "web_mount_failed"));
            callbacks[1](panelOpenRejectedAck("panel_busy"));
            var proofAAfterBReject:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "unknown.close.a"));
            var lateSocketAfterBReject:Object =
                LootContainerService.reconcileSocketDetach(flow.target);
            var proofBAfterLateSocket:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptB, "socket.after.rejected.b"));
            var proofAAfterLateSocket:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "unknown.close.a"));

            // no-send 与明确 rejection 都不是新 Host binding ACK，不得淘汰 A。
            var workingServer:Object = _root.server;
            _root.server = null;
            var noSend:Object = LootContainerService.resumeSuspended(flow.target);
            _root.server = workingServer;
            var proofAAfterNoSend:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "unknown.close.a"));
            var reopenedC:Object = LootContainerService.resumeSuspended(flow.target);
            callbacks[2](panelOpenRejectedAck("panel_busy"));
            var proofAAfterCReject:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "unknown.close.a"));

            check(closed.success && closed.state == "LOOT_SUSPENDED"
                    && proofAfterLostClose.success
                    && proofAfterLostClose.state == "LOOT_SUSPENDED"
                    && !lateRecovery.handled && lateRecovery.reason == "no_active_authority"
                    && reopenedB.success && reopenedB.reopened
                    && attemptB == attemptA + 1
                    && !proofAWhileBActive.success
                    && !staleRecoveryA.handled
                    && staleRecoveryA.reason == "stale_open_attempt"
                    && proofAAfterBReject.success
                    && proofAAfterBReject.state == "LOOT_SUSPENDED"
                    && lateSocketAfterBReject.success
                    && lateSocketAfterBReject.state == "LOOT_SUSPENDED"
                    && !proofBAfterLateSocket.success
                    && proofBAfterLateSocket.error == "recovery_not_applied"
                    && proofAAfterLateSocket.success
                    && !noSend.success && noSend.error == "panel_open_unavailable"
                    && proofAAfterNoSend.success
                    && reopenedC.success && reopenedC.reopened
                    && proofAAfterCReject.success,
                "A proof 跨 B/C rejection/no-send 保留；拒绝 B 后的迟到 socket 不伪造 B proof");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testRecoveryProofLedgerAcceptedPrunesAtStableLimit():Void {
        var previousServer:Object = _root.server;
        try {
            var setup:Object = buildStableRecoveryProofHistory(
                "s1.proof-ledger-accepted-prune", 626);
            var flow:Object = setup.flow;
            var sent:Array = setup.sent;
            var callbacks:Array = setup.callbacks;

            var acceptedReopen:Object = LootContainerService.resumeSuspended(flow.target);
            var acceptedAttempt:Number = Number(
                sent[sent.length - 1].payload.initData.openAttemptSeq);
            callbacks[callbacks.length - 1](panelOpenAcceptedAck());
            var active:Object = snapshot(flow);
            var closed:Object = LootContainerService.execute("close", closeParams(active,
                "close.accepted-prunes-full-history", active.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var nextReopen:Object = LootContainerService.resumeSuspended(flow.target);
            var nextAttempt:Number = Number(
                sent[sent.length - 1].payload.initData.openAttemptSeq);
            if (nextReopen.success) {
                callbacks[callbacks.length - 1](panelOpenRejectedAck("panel_busy"));
            }

            check(setup.complete
                    && acceptedReopen.success && acceptedReopen.reopened
                    && acceptedAttempt == Number(setup.attemptA) + 8
                    && active.success && active.state == "LOOT_ACTIVE"
                    && closed.success && closed.state == "LOOT_SUSPENDED"
                    && nextReopen.success && nextReopen.reopened
                    && nextAttempt == acceptedAttempt + 1,
                "八条稳定 proof 时仍可 admission；strict accepted 立即剪枝并允许后续 close/reopen");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testRecoveryProofLedgerDefiniteFailuresDoNotConsumeReserve():Void {
        var previousServer:Object = _root.server;
        try {
            var setup:Object = buildStableRecoveryProofHistory(
                "s1.proof-ledger-definite-failures", 627);
            var flow:Object = setup.flow;
            var before:Object = setup.before;
            var sent:Array = setup.sent;
            var callbacks:Array = setup.callbacks;

            var rejectedReopen:Object = LootContainerService.resumeSuspended(flow.target);
            var rejectedAttempt:Number = Number(
                sent[sent.length - 1].payload.initData.openAttemptSeq);
            callbacks[callbacks.length - 1](panelOpenRejectedAck("flow_busy"));
            var retryAfterReject:Object = LootContainerService.resumeSuspended(flow.target);
            var retryAttempt:Number = Number(
                sent[sent.length - 1].payload.initData.openAttemptSeq);
            callbacks[callbacks.length - 1](panelOpenRejectedAck("panel_busy"));

            var workingServer:Object = _root.server;
            _root.server = {
                sendTaskWithCallback:function(task:String, payload:Object, extra:Object,
                                              callback:Function,
                                              timeoutMs:Number):Void {
                    callback({success:false, error:"socket not connected"});
                }
            };
            var noSend:Object = LootContainerService.resumeSuspended(flow.target);
            _root.server = workingServer;

            var retryAfterNoSend:Object = LootContainerService.resumeSuspended(flow.target);
            var retryAfterNoSendAttempt:Number = Number(
                sent[sent.length - 1].payload.initData.openAttemptSeq);
            callbacks[callbacks.length - 1](panelOpenRejectedAck("panel_busy"));
            var proofA:Object = LootContainerService.execute("query",
                proofQueryParams(before, Number(setup.attemptA),
                    "proof.original.a.after.definite.failures"));

            check(setup.complete
                    && rejectedReopen.success && rejectedReopen.reopened
                    && rejectedAttempt == Number(setup.attemptA) + 8
                    && retryAfterReject.success && retryAfterReject.reopened
                    && retryAttempt == rejectedAttempt + 1
                    && !noSend.success && noSend.error == "panel_open_unavailable"
                    && retryAfterNoSend.success && retryAfterNoSend.reopened
                    && retryAfterNoSendAttempt == retryAttempt + 2
                    && proofA.success && proofA.state == "LOOT_SUSPENDED",
                "满八条时 definite rejection/no-send 不占 reserve，原 A proof 保留且可继续重开");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testRecoveryProofLedgerOrderingAndCapacity():Void {
        var previousServer:Object = _root.server;
        try {
            var setup:Object = buildStableRecoveryProofHistory(
                "s1.proof-ledger-capacity", 628);
            var flow:Object = setup.flow;
            var before:Object = setup.before;
            var sent:Array = setup.sent;
            var callbacks:Array = setup.callbacks;
            var attemptA:Number = Number(setup.attemptA);
            var socketAttempts:Array = setup.socketAttempts;
            var latestStableAttempt:Number = Number(
                socketAttempts[socketAttempts.length - 1]);
            // A + 七次 socket proof 已占满八条稳定历史。仍必须允许一次
            // admission reserve；若该次也走 socket，则精确写入第九条。
            var reserveReopen:Object = LootContainerService.resumeSuspended(flow.target);
            var reserveAttempt:Number = Number(
                sent[sent.length - 1].payload.initData.openAttemptSeq);
            var reserveDetached:Object = LootContainerService.reconcileSocketDetach(flow.target);
            callbacks[callbacks.length - 1]({success:false, error:"socket closed"});

            var blocked:Object = LootContainerService.resumeSuspended(flow.target);
            // Host admission fence 仍绑 A；B..reserve 只是 flow_busy/ACK 丢失后
            // 的未接纳候选。exact A query 必须 retain-only，删除两侧其余候选。
            var hostFenceProofA:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "host.fence.a.first"));

            var reopenedAfterConverge:Object = LootContainerService.resumeSuspended(flow.target);
            var laterAttempt:Number = Number(sent[sent.length - 1].payload.initData.openAttemptSeq);
            var laterDetached:Object = LootContainerService.reconcileSocketDetach(flow.target);
            callbacks[callbacks.length - 1]({success:false, error:"socket closed"});
            // A query 的超时重试仍代表同一 Host admission fence；必须
            // 再次删除后续未接纳 later candidate，不能被大 attempt 误导。
            var delayedOlderProof:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "host.fence.a.retry"));

            var reopenedNewest:Object = LootContainerService.resumeSuspended(flow.target);
            var newestAttempt:Number = Number(sent[sent.length - 1].payload.initData.openAttemptSeq);
            var newestDetached:Object = LootContainerService.reconcileSocketDetach(flow.target);
            callbacks[callbacks.length - 1]({success:false, error:"socket closed"});
            var laterProofAfterDelayedOlder:Object = LootContainerService.execute("query",
                proofQueryParams(before, laterAttempt, "socket.later.proof"));
            var newestProof:Object = LootContainerService.execute("query",
                proofQueryParams(before, newestAttempt, "socket.newest.proof"));

            check(setup.complete && socketAttempts.length == 7
                    && latestStableAttempt == attemptA + 7
                    && reserveReopen.success && reserveReopen.reopened
                    && reserveAttempt == attemptA + 8
                    && reserveDetached.success
                    && reserveDetached.state == "LOOT_SUSPENDED"
                    && !blocked.success && blocked.error == "recovery_history_full"
                    && LootContainerService.canReopenSuspendedTarget(flow.target)
                    && hostFenceProofA.success
                    && reopenedAfterConverge.success && reopenedAfterConverge.reopened
                    && laterDetached.success && laterDetached.state == "LOOT_SUSPENDED"
                    && delayedOlderProof.success
                    && reopenedNewest.success && reopenedNewest.reopened
                    && newestAttempt == laterAttempt + 1
                    && newestDetached.success && newestDetached.state == "LOOT_SUSPENDED"
                    && !laterProofAfterDelayedOlder.success
                    && laterProofAfterDelayedOlder.error == "stale_recovery_proof"
                    && newestProof.success && newestProof.state == "LOOT_SUSPENDED",
                "proof ledger 保留 8+1 reserve；第九条后 fail closed，exact A query retain-only 并解锁");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testReportTooltipReadonlyReferences():Void {
        var previousServer:Object=_root.server, previousTooltip:Object=_root.Web物品注释HTML;
        try {
            resetWorld();LootContainerService.testOnlyAllowUnpersistedStageSettlement();
            var sent:Array=[], callbacks:Array=[];installPanelTransport(sent,callbacks);
            var report:Object=makeSettlementReport("victory","report-tooltip");report.totalItemGains=13;
            report.itemFlows=[{direction:"gain",kind:"item",itemKey:STACK,displayName:STACK,iconName:STACK,tier:"",source:"pickup",reason:"",count:3},
                {direction:"gain",kind:"money",itemKey:"金币",displayName:"金币",iconName:"金币",tier:"",source:"pickup",reason:"",count:10}];
            var begun:Object=LootContainerService.beginStageSettlement(makeInventory([]),report);
            LootContainerService.requestOpenPanel();callbacks[0](panelOpenAcceptedAck());
            var params:Object=queryParams(begun);params.expectedAuthorityRevision=1;params.reference={kind:"flow",index:0};
            var calls:Number=0;
            _root.Web物品注释HTML=function(itemName:String):Object {
                calls++;return {displayname:itemName,descHTML:"通用完整说明",introHTML:"介绍",
                    tooltipInput:{version:1,kind:"item",itemName:itemName}};
            };
            var before:String=new LiteJSON().stringify({money:_root.金钱,kpoint:_root.虚拟币,bag:_root.物品栏.背包.toObject(),dirty:_root.存档系统.dirtyMark});
            var inspected:Object=LootContainerService.execute("reportTooltip",params);
            check(inspected.success && calls==1 && inspected.tooltip.itemName==STACK
                && inspected.tooltip.descHTML=="通用完整说明" && inspected.tooltip.tooltipInput.itemName==STACK,
                "report tooltip forwards the common input for the frozen item; Host composes content");
            check(before==new LiteJSON().stringify({money:_root.金钱,kpoint:_root.虚拟币,bag:_root.物品栏.背包.toObject(),dirty:_root.存档系统.dirtyMark})
                && inspected.authorityRevision==1 && _root.__lootSaveCalls==0,
                "report inspection does not mutate inventory currency authority dirty mark or saves");
            params.reference.index=2;
            check(!LootContainerService.execute("reportTooltip",params).success && calls==1,"report tooltip rejects indexes outside frozen flows");
            params.reference.index=1;
            check(!LootContainerService.execute("reportTooltip",params).success && calls==1,"report currency never masquerades as an item definition");
            params.reference={kind:"flow",index:0,itemName:EQUIPMENT};
            check(!LootContainerService.execute("reportTooltip",params).success && calls==1,"report tooltip rejects forged definition names");
            params.reference={kind:"flow",index:0};params.expectedAuthorityRevision=2;
            check(LootContainerService.execute("reportTooltip",params).error=="stale_state" && calls==1,"report tooltip retains exact revision fence");
            params.expectedAuthorityRevision=1;params.operationId="forged.write";
            check(LootContainerService.execute("reportTooltip",params).error=="invalid_payload" && calls==1,"report tooltip cannot receive write fields");
            resetWorld();var mapFlow:Object=activate([stack(STACK,1,777)],"report.tooltip.map");
            params=queryParams(mapFlow.active);params.expectedAuthorityRevision=1;params.reference={kind:"flow",index:0};
            check(LootContainerService.execute("reportTooltip",params).error=="transfer_forbidden" && calls==1,"map loot cannot read settlement definitions");
        } finally {_root.server=previousServer;_root.Web物品注释HTML=previousTooltip;LootContainerService.testOnlyReset();}
    }

    private static function testEmptyStageSettlementReportRecovery():Void {
        var previousServer:Object = _root.server;
        try {
            // failure + 初次离线：0 奖励仍保留报告，重连只创建一次 reopen。
            resetWorld();
            LootContainerService.testOnlyAllowUnpersistedStageSettlement();
            _root.server = {};
            var failureReport:Object = makeSettlementReport("failure", "failure");
            var failureBegin:Object = LootContainerService.beginStageSettlement(
                makeInventory([]), failureReport);
            var failureRequested:Boolean = LootContainerService.requestOpenPanel();
            var failurePending:Object = LootContainerService.execute(
                "query", queryParams(failureBegin));
            var failureOfflineResume:Object = LootContainerService.resumeStageSettlement();
            var failureSent:Array = [];
            var failureCallbacks:Array = [];
            installPanelTransport(failureSent, failureCallbacks);
            var failureResumed:Object = LootContainerService.resumeStageSettlement();
            var failureDuplicate:Object = LootContainerService.resumeStageSettlement();
            failureCallbacks[0](panelOpenAcceptedAck());
            var failureTerminal:Object = LootContainerService.execute("close",
                closeParams(failureResumed, "close.empty.failure",
                    failureResumed.closeLease, false));
            check(failureBegin.success && !failureRequested
                    && failurePending.success
                    && failurePending.state == "LOOT_SUSPENDED"
                    && failurePending.remainingCount == 0
                    && !failureOfflineResume.success
                    && failureOfflineResume.error == "panel_open_unavailable"
                    && failureResumed.success && failureResumed.reopened
                    && failureSent.length == 1 && failureCallbacks.length == 1
                    && failureSent[0].payload.source == "stage_settlement"
                    && failureSent[0].payload.initData.report === failureReport
                    && !failureDuplicate.success
                    && failureDuplicate.error == "no_stage_settlement"
                    && failureTerminal.success
                    && failureTerminal.state == "CONSUMED"
                    && failureTerminal.terminal.reason == "empty_close",
                "failure 零奖励初次离线保留报告；重连只 reopen 一次并在真实关闭后终结");

            // retreat + Host 明确拒绝：不能套用普通空地图箱的 CONSUMED 快路。
            resetWorld();
            LootContainerService.testOnlyAllowUnpersistedStageSettlement();
            var retreatSent:Array = [];
            var retreatCallbacks:Array = [];
            installPanelTransport(retreatSent, retreatCallbacks);
            var retreatReport:Object = makeSettlementReport("retreat", "retreat");
            var retreatBegin:Object = LootContainerService.beginStageSettlement(
                makeInventory([]), retreatReport);
            var retreatRequested:Boolean = LootContainerService.requestOpenPanel();
            retreatCallbacks[0](panelOpenRejectedAck("panel_busy"));
            var retreatPending:Object = LootContainerService.execute(
                "query", queryParams(retreatBegin));
            var retreatExpiry:Object = LootContainerService.expireScene("scene_cleanup");
            check(retreatBegin.success && retreatRequested
                    && retreatSent.length == 1
                    && retreatSent[0].payload.initData.report === retreatReport
                    && retreatPending.success
                    && retreatPending.state == "LOOT_SUSPENDED"
                    && retreatPending.remainingCount == 0
                    && retreatExpiry.success
                    && retreatExpiry.state == "LOOT_SUSPENDED"
                    && retreatExpiry.reason == "stage_settlement_preserved",
                "retreat 零奖励 open rejection 保留报告和同一 suspended authority");

            // zero-reward victory + accepted 后断线：socket recovery 仍落 suspend，
            // reconnect 只允许一个 exact resume，显示并关闭后才 CONSUMED。
            resetWorld();
            LootContainerService.testOnlyAllowUnpersistedStageSettlement();
            var victorySent:Array = [];
            var victoryCallbacks:Array = [];
            installPanelTransport(victorySent, victoryCallbacks);
            var victoryReport:Object = makeSettlementReport("victory", "victory");
            var victoryBegin:Object = LootContainerService.beginStageSettlement(
                makeInventory([]), victoryReport);
            var victoryRequested:Boolean = LootContainerService.requestOpenPanel();
            victoryCallbacks[0](panelOpenAcceptedAck());
            var victoryDetached:Object = LootContainerService.reconcileSocketDetach(null);
            var victoryPending:Object = LootContainerService.execute(
                "query", queryParams(victoryBegin));

            var reconnectSent:Array = [];
            var reconnectCallbacks:Array = [];
            installPanelTransport(reconnectSent, reconnectCallbacks);
            var victoryResumed:Object = LootContainerService.resumeStageSettlement();
            var victoryDuplicate:Object = LootContainerService.resumeStageSettlement();
            reconnectCallbacks[0](panelOpenAcceptedAck());
            var victoryTerminal:Object = LootContainerService.execute("close",
                closeParams(victoryResumed, "close.empty.victory",
                    victoryResumed.closeLease, false));
            var victoryAfterTerminal:Object = LootContainerService.resumeStageSettlement();
            check(victoryBegin.success && victoryRequested
                    && victoryDetached.success
                    && victoryDetached.state == "LOOT_SUSPENDED"
                    && victoryPending.success
                    && victoryPending.state == "LOOT_SUSPENDED"
                    && victoryPending.remainingCount == 0
                    && victoryResumed.success && victoryResumed.reopened
                    && reconnectSent.length == 1 && reconnectCallbacks.length == 1
                    && reconnectSent[0].payload.initData.report === victoryReport
                    && !victoryDuplicate.success
                    && victoryDuplicate.error == "no_stage_settlement"
                    && victoryTerminal.success
                    && victoryTerminal.state == "CONSUMED"
                    && victoryTerminal.terminal.reason == "empty_close"
                    && !victoryAfterTerminal.success
                    && victoryAfterTerminal.error == "no_stage_settlement",
                "zero-reward victory 断线恢复同一报告且 exactly-once reopen/terminal");
        } finally {
            _root.server = previousServer;
            LootContainerService.testOnlyReset();
        }
    }

    private static function testSuspendReopenFailureEmptyConsumes():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 624)],
                "s1.suspend-reopen-empty");
            var before:Object = snapshot(flow);
            LootContainerService.execute("close", closeParams(before,
                "close.suspend-reopen-empty", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();
            var dispatched:Object = LootContainerService.resumeSuspended(flow.target);

            // 白盒模拟已投递 reopen 的未知窗口内 inventory 恰好被取空；failure
            // recovery 必须落 CONSUMED，而不是制造 remaining=0 的 SUSPENDED。
            flow.inventory.remove(0);
            callbacks[0](panelOpenRejectedAck("panel_busy"));
            var terminal:Object = LootContainerService.execute("query", queryParams(before));
            var nextTarget:Object = makeTarget("s1.after-reopen-empty");
            var next:Object = LootContainerService.beginMapChestOpen(nextTarget);
            check(dispatched.success && dispatched.reopened
                    && terminal.success && terminal.state == "CONSUMED"
                    && terminal.remainingCount == 0 && terminal.terminal != null
                    && terminal.terminal.kind == "CONSUMED"
                    && terminal.terminal.reason == "panel_open_failure_empty"
                    && flow.target.playCount == 1
                    && next.handled && next.reserved,
                "reopen failure 发现同一 inventory 已空时直接 CONSUMED，不生成空 suspend");
            LootContainerService.abortReservedOpen(nextTarget, "test_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testInitialOpenSynchronousFailureSuspendsSameInventory():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            _root.server = {
                sendTaskWithCallback:function(task:String, payload:Object, extra:Object,
                                              callback:Function, timeoutMs:Number):Void {
                    callback({success:false, error:"socket not connected"});
                }
            };
            var item:BaseItem = stack(STACK, 1, 620);
            var flow:Object = activate([item], "s1.initial-sync-failure");
            var requested:Boolean = LootContainerService.requestOpenPanel();
            var authority:Object = LootContainerService.execute(
                "query", queryParams(flow.active));
            var guard:Object = LootContainerService.beginMapChestOpen(flow.target);
            check(!requested && authority.success
                    && authority.state == "LOOT_SUSPENDED"
                    && authority.remainingCount == 1
                    && flow.inventory.getItem("0") === item
                    && guard.handled && guard.reopen
                    && LootContainerService.canReopenSuspendedTarget(flow.target),
                "初次 open 同步失败保留 same target/inventory 并进入 Web-only suspend");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testSuspendAnchorFailureIsZeroAuthority():Void {
        resetWorld();
        var flow:Object = activate([stack(STACK, 1, 613)], "s1.suspend-anchor-fail");
        var before:Object = snapshot(flow);
        var area:Object = flow.target.area;
        flow.target.area = null;
        var rejected:Object = LootContainerService.execute("close",
            closeParams(before, "close.suspend-anchor-fail", before.closeLease, false));
        var after:Object = LootContainerService.execute("query", queryParams(before));
        check(!rejected.success && rejected.error == "suspend_unavailable"
                && rejected.state == "LOOT_ACTIVE"
                && rejected.authorityRevision == before.authorityRevision
                && rejected.lastAppliedOperationId == before.lastAppliedOperationId
                && after.success && after.state == "LOOT_ACTIVE"
                && after.closeLease == before.closeLease && after.remainingCount == 1,
            "anchor preflight 失败时 operation/revision/lease/inventory 全部零变化");
        flow.target.area = area;
        LootContainerService.execute("close",
            closeParams(after, "close.anchor-cleanup", after.closeLease, true));
    }

    private static function testSuspendedAnchorUnloadExpires():Void {
        resetWorld();
        var flow:Object = activate([stack(STACK, 1, 614)], "s1.suspend-unload");
        var before:Object = snapshot(flow);
        LootContainerService.execute("close",
            closeParams(before, "close.suspend-unload", before.closeLease, false));
        _root._webPanelPauseLease = "test-unload-terminal-visual-close-lease";
        LootContainerService.testOnlyFailNextTransportHandoff("unpause");
        var unloaded:Object = LootContainerService.handleTargetUnload(flow.target);
        var terminal:Object = LootContainerService.execute("query", queryParams(before));
        var freshTarget:Object = makeTarget("s1.after-suspend-unload");
        var fresh:Object = LootContainerService.beginMapChestOpen(freshTarget);
        check(unloaded.success && unloaded.handled && unloaded.state == "EXPIRED"
                && terminal.success && terminal.state == "EXPIRED"
                && terminal.terminal.reason == "suspended_anchor_unloaded"
                && !LootContainerService.canReopenSuspendedTarget(flow.target)
                && flow.target.playCount == 1 && fresh.reserved
                && _root._webPanelPauseLease == "test-unload-terminal-visual-close-lease",
            "exact suspended target onUnload 在 unpause 暂败时仍清 anchor/active；lease 留给迟到 Host unpause");
        _root._webPanelPauseLease = undefined;
        LootContainerService.abortReservedOpen(freshTarget, "test_cleanup");
    }

    private static function testReliablePanelOpenCallbacks():Void {
        var previousServer:Object = _root.server;
        try {
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            resetWorld();
            var rejectedFlow:Object = activate([stack(STACK, 1, 711)], "s1.panel-rejected");
            var requested:Boolean = LootContainerService.requestOpenPanel();
            var body:Object = sent[0].payload;
            var bodyKeyCount:Number = ownKeyCount(body);
            var initKeyCount:Number = ownKeyCount(body.initData);
            check(requested && sent.length == 1 && callbacks.length == 1
                    && sent[0].task == "panel_request" && sent[0].extra == null
                    && sent[0].timeoutMs == 20000 && bodyKeyCount == 3
                    && body.panel == "loot" && body.source == "map_chest"
                    && initKeyCount == 8
                    && body.initData.chestSessionId == rejectedFlow.active.chestSessionId
                    && body.initData.lootContainerId == rejectedFlow.active.lootContainerId
                    && Number(body.initData.openAttemptSeq) > 0,
                "panel open 使用 callback envelope，authored payload/initData 保持 exact 3/8 键并携 attempt token");
            callbacks[0](panelOpenRejectedAck("panel_busy"));
            var rejectedQuery:Object = LootContainerService.execute(
                "query", queryParams(rejectedFlow.active));
            var rejectedGuard:Object = LootContainerService.guardOpenGrid(
                makeTarget("s1.after-panel-rejected"));
            check(rejectedQuery.success && rejectedQuery.state == "LOOT_SUSPENDED"
                    && rejectedQuery.remainingCount == 1
                    && rejectedGuard.handled && rejectedGuard.reason == "loot_flow_busy"
                    && rejectedFlow.inventory.getItem("0") != null,
                "exact Host rejection 收回 same inventory 到 Web-only suspend");

            sent = []; callbacks = [];
            installPanelTransport(sent, callbacks);
            resetWorld();
            var timeoutFlow:Object = activate([stack(STACK, 1, 712)], "s1.panel-timeout");
            LootContainerService.requestOpenPanel();
            callbacks[0]({success:false, error:"callback timeout"});
            var timeoutQuery:Object = LootContainerService.execute("query", queryParams(timeoutFlow.active));
            var timeoutGuard:Object = LootContainerService.guardOpenGrid(makeTarget("s1.after-timeout"));
            check(timeoutQuery.success && timeoutQuery.state == "LOOT_SUSPENDED"
                    && timeoutGuard.handled && timeoutGuard.reason == "loot_flow_busy"
                    && timeoutFlow.inventory.getItem("0") != null,
                "panel callback timeout 保留 same inventory 并进入 Web-only suspend");

            sent = []; callbacks = [];
            installPanelTransport(sent, callbacks);
            resetWorld();
            var disconnectFlow:Object = activate([stack(STACK, 1, 713)], "s1.panel-disconnect");
            LootContainerService.requestOpenPanel();
            callbacks[0]({success:false, error:"socket closed"});
            var disconnectQuery:Object = LootContainerService.execute(
                "query", queryParams(disconnectFlow.active));
            var disconnectGuard:Object = LootContainerService.guardOpenGrid(
                makeTarget("s1.after-disconnect"));
            check(disconnectQuery.success && disconnectQuery.state == "LOOT_SUSPENDED"
                    && disconnectGuard.handled && disconnectGuard.reason == "loot_flow_busy"
                    && disconnectFlow.inventory.getItem("0") != null,
                "panel callback 断线保留 same inventory 并进入 Web-only suspend");

            sent = []; callbacks = [];
            installPanelTransport(sent, callbacks);
            resetWorld();
            var oldFlow:Object = activate([stack(STACK, 1, 714)], "s1.panel-old-callback");
            LootContainerService.requestOpenPanel();
            var oldCallback:Function = callbacks[0];
            LootContainerService.expireScene("scene_cleanup");
            sent = []; callbacks = [];
            installPanelTransport(sent, callbacks);
            resetWorld();
            var freshFlow:Object = activate([stack(STACK, 1, 715)], "s1.panel-fresh-authority");
            oldCallback(panelOpenRejectedAck("open_not_queued"));
            var freshQuery:Object = LootContainerService.execute("query", queryParams(freshFlow.active));
            var freshGuard:Object = LootContainerService.guardOpenGrid(
                makeTarget("s1.after-stale-callback"));
            check(freshQuery.success && freshQuery.state == "LOOT_ACTIVE"
                    && !freshGuard.handled,
                "迟到旧 open callback 复核 session/container/epoch，不污染 fresh authority");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testPanelOpenAckDispositionAndUncertainRecovery():Void {
        var previousServer:Object = _root.server;
        try {
            check(LootContainerValidation.classifyPanelOpenResponse(
                        panelOpenAcceptedAck()) == "queued"
                    && LootContainerValidation.classifyPanelOpenResponse(
                        panelOpenRejectedAck("panel_busy")) == "definite_rejection"
                    && LootContainerValidation.classifyPanelOpenResponse(
                        {success:false, error:"socket not connected"}) == "definite_no_send"
                    && LootContainerValidation.classifyPanelOpenResponse(
                        {success:false, error:"callback timeout"}) == "delivery_uncertain"
                    && LootContainerValidation.classifyPanelOpenResponse(
                        {success:true, accepted:true, bound:false,
                            panel:"loot"}) == "delivery_uncertain"
                    && LootContainerValidation.classifyPanelOpenResponse(
                        {success:false, accepted:false, error:"panel_busy"}) == "delivery_uncertain"
                    && LootContainerValidation.classifyPanelOpenResponse({
                        success:false, accepted:false, bound:false, panel:"map",
                        error:"panel_busy", callId:0}) == "delivery_uncertain"
                    && LootContainerValidation.classifyPanelOpenResponse({
                        success:false, accepted:false, bound:false, panel:"loot",
                        error:"unknown_rejection", callId:0}) == "delivery_uncertain",
                "panel open ACK 严格区分 queued / definite rejection / no-send / uncertain");

            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 719)],
                "s1.panel-ack-disposition");
            LootContainerService.requestOpenPanel();
            var attemptA:Number = Number(sent[0].payload.initData.openAttemptSeq);
            callbacks[0](panelOpenAcceptedAck());
            var before:Object = snapshot(flow);
            LootContainerService.execute("close", closeParams(before,
                "close.panel-ack-disposition", before.closeLease, false));
            LootContainerService.releaseSuspendedPauseForClose();

            var reopened:Object = LootContainerService.resumeSuspended(flow.target);
            var attemptB:Number = Number(sent[1].payload.initData.openAttemptSeq);
            callbacks[1]({success:false, accepted:false, error:"panel_busy"});
            var proofB:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptB, "uncertain.reopen.b"));
            var proofAAfterB:Object = LootContainerService.execute("query",
                proofQueryParams(before, attemptA, "old.reopen.a"));
            var authority:Object = LootContainerService.execute("query", queryParams(before));

            check(reopened.success && reopened.reopened && attemptB == attemptA + 1
                    && _root.server.forcedReasons.length == 1
                    && _root.server.forcedReasons[0] == "loot_panel_open_uncertain"
                    && proofB.success && proofB.state == "LOOT_SUSPENDED"
                    && !proofAAfterB.success
                    && proofAAfterB.error == "stale_recovery_proof"
                    && authority.success && authority.state == "LOOT_SUSPENDED"
                    && LootContainerService.canReopenSuspendedTarget(flow.target),
                "reopen B 畸形 ACK 主动断 socket，并让 exact B proof 收敛而不是错误回挂 A");
            LootContainerService.expireScene("scene_cleanup");

            resetWorld();
            var blockedSent:Array = [];
            var blockedCallbacks:Array = [];
            installPanelTransport(blockedSent, blockedCallbacks, false);
            var blockedFlow:Object = activate([stack(STACK, 1, 720)],
                "s1.panel-uncertain-close-failed");
            LootContainerService.requestOpenPanel();
            var blockedAuthority:Object = snapshot(blockedFlow);
            var blockedAttempt:Number = Number(
                blockedSent[0].payload.initData.openAttemptSeq);
            blockedCallbacks[0]({success:false, error:"callback timeout"});
            var ordinaryBlocked:Object = LootContainerService.execute(
                "query", queryParams(blockedAuthority));
            var exactBlocked:Object = LootContainerService.execute("query",
                proofQueryParams(blockedAuthority, blockedAttempt,
                    "close-failed-no-proof"));
            var detached:Object = LootContainerService.reconcileSocketDetach(null);
            var exactRecovered:Object = LootContainerService.execute("query",
                proofQueryParams(blockedAuthority, blockedAttempt,
                    "close-failed-socket-proof"));
            check(_root.server.forcedReasons.length == 1
                    && !ordinaryBlocked.success
                    && ordinaryBlocked.error == "commit_pending"
                    && ordinaryBlocked.state == "LOOT_COMMIT_PENDING"
                    && !exactBlocked.success
                    && exactBlocked.error == "commit_pending"
                    && !LootContainerService.hasPendingTransportDetach()
                    && detached.success
                    && exactRecovered.success
                    && exactRecovered.state == "LOOT_SUSPENDED"
                    && LootContainerService.canReopenSuspendedTarget(
                        blockedFlow.target),
                "force-close 未证明时 ordinary/exact query 都保持 PENDING；真实 detach 后才恢复");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testRecoveryProofStrictShapeAndNonce():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 718)],
                "s1.recovery-shape");
            LootContainerService.requestOpenPanel();
            var attemptSeq:Number = Number(sent[0].payload.initData.openAttemptSeq);
            var ordinaryWire:Object = {
                task:"cmd", action:"lootQuery", callId:901, v:2,
                chestSessionId:flow.active.chestSessionId,
                lootContainerId:flow.active.lootContainerId,
                containerEpoch:flow.active.containerEpoch
            };
            var proofWire:Object = {
                task:"cmd", action:"lootQuery", callId:902, v:2,
                chestSessionId:flow.active.chestSessionId,
                lootContainerId:flow.active.lootContainerId,
                containerEpoch:flow.active.containerEpoch,
                openAttemptSeq:attemptSeq,
                recoveryNonce:"proof.with.dot~tilde"
            };
            var halfAttempt:Object = {};
            var halfNonce:Object = {};
            var key:String;
            for (key in ordinaryWire) {
                halfAttempt[key] = ordinaryWire[key];
                halfNonce[key] = ordinaryWire[key];
            }
            halfAttempt.openAttemptSeq = attemptSeq;
            halfNonce.recoveryNonce = "proof.only.nonce";
            var colonProof:Object = {};
            var spaceProof:Object = {};
            for (key in proofWire) {
                colonProof[key] = proofWire[key];
                spaceProof[key] = proofWire[key];
            }
            colonProof.recoveryNonce = "bad:nonce";
            spaceProof.recoveryNonce = "bad nonce";
            var nonce128:String = "";
            for (var i:Number = 0; i < 128; i++) nonce128 += "x";
            var maxProof:Object = {};
            var tooLongProof:Object = {};
            for (key in proofWire) {
                maxProof[key] = proofWire[key];
                tooLongProof[key] = proofWire[key];
            }
            maxProof.recoveryNonce = nonce128;
            tooLongProof.recoveryNonce = nonce128 + "x";

            var ordinaryResult:Object = LootContainerService.execute("query", ordinaryWire);
            var unappliedProof:Object = LootContainerService.execute("query", proofWire);
            var halfAttemptResult:Object = LootContainerService.execute("query", halfAttempt);
            var halfNonceResult:Object = LootContainerService.execute("query", halfNonce);
            var colonResult:Object = LootContainerService.execute("query", colonProof);
            var spaceResult:Object = LootContainerService.execute("query", spaceProof);
            var maxResult:Object = LootContainerService.execute("query", maxProof);
            var tooLongResult:Object = LootContainerService.execute("query", tooLongProof);

            var validRecovery:Object = recoveryEnvelope(flow.active, attemptSeq,
                "recovery.with.dot~tilde", "web_mount_failed");
            var missingNonce:Object = {};
            var extraRecovery:Object = {};
            var badRecovery:Object = {};
            for (key in validRecovery) {
                missingNonce[key] = validRecovery[key];
                extraRecovery[key] = validRecovery[key];
                badRecovery[key] = validRecovery[key];
            }
            delete missingNonce.recoveryNonce;
            extraRecovery.extra = true;
            badRecovery.recoveryNonce = "bad:nonce";
            var missingNonceResult:Object = LootContainerService.handlePanelRecovery(missingNonce);
            var extraRecoveryResult:Object = LootContainerService.handlePanelRecovery(extraRecovery);
            var badRecoveryResult:Object = LootContainerService.handlePanelRecovery(badRecovery);
            var validRecoveryResult:Object = LootContainerService.handlePanelRecovery(validRecovery);

            check(ownKeyCount(ordinaryWire) == 7 && ownKeyCount(proofWire) == 9
                    && ownKeyCount(validRecovery) == 8
                    && ordinaryResult.success && ordinaryResult.state == "LOOT_ACTIVE"
                    && !unappliedProof.success
                    && unappliedProof.error == "recovery_not_applied"
                    && !halfAttemptResult.success && halfAttemptResult.error == "invalid_payload"
                    && !halfNonceResult.success && halfNonceResult.error == "invalid_payload"
                    && !colonResult.success && colonResult.error == "invalid_payload"
                    && !spaceResult.success && spaceResult.error == "invalid_payload"
                    && !maxResult.success && maxResult.error == "recovery_not_applied"
                    && !tooLongResult.success && tooLongResult.error == "invalid_payload"
                    && !missingNonceResult.handled
                    && missingNonceResult.reason == "invalid_payload"
                    && !extraRecoveryResult.handled
                    && extraRecoveryResult.reason == "invalid_payload"
                    && !badRecoveryResult.handled
                    && badRecoveryResult.reason == "invalid_payload"
                    && validRecoveryResult.handled && !validRecoveryResult.recovered
                    && validRecoveryResult.reason == "recovery_pending",
                "wire query 严格 7/9 键、recovery 严格 8 键；opaque 与 Host 统一 ._~- 及 128 边界");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testInitialRecoveryBeforeAckProof():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            var flow:Object = activate([stack(STACK, 1, 719)],
                "s1.initial-recovery-pre-ack");
            LootContainerService.requestOpenPanel();
            var attemptSeq:Number = Number(sent[0].payload.initData.openAttemptSeq);
            var envelope:Object = recoveryEnvelope(flow.active, attemptSeq,
                "recovery.initial.pre.ack", "web_open_failed");
            var registered:Object = LootContainerService.handlePanelRecovery(envelope);
            var proofBeforeAck:Object = LootContainerService.execute("query",
                proofQueryParams(flow.active, attemptSeq, "recovery.initial.pre.ack"));
            var ordinaryBeforeAck:Object = LootContainerService.execute(
                "query", queryParams(flow.active));
            callbacks[0](panelOpenAcceptedAck());
            var proofAfterAck:Object = LootContainerService.execute("query",
                proofQueryParams(flow.active, attemptSeq, "recovery.initial.pre.ack"));
            var duplicateSignal:Object = LootContainerService.handlePanelRecovery(envelope);
            var duplicateProof:Object = LootContainerService.execute("query",
                proofQueryParams(flow.active, attemptSeq, "recovery.initial.pre.ack"));
            var wrongNonce:Object = LootContainerService.execute("query",
                proofQueryParams(flow.active, attemptSeq, "recovery.initial.wrong"));

            check(registered.handled && !registered.recovered
                    && registered.reason == "recovery_pending"
                    && !proofBeforeAck.success && proofBeforeAck.error == "recovery_pending"
                    && ordinaryBeforeAck.success && ordinaryBeforeAck.state == "LOOT_ACTIVE"
                    && proofAfterAck.success && proofAfterAck.state == "LOOT_SUSPENDED"
                    && duplicateSignal.handled && duplicateSignal.recovered
                    && duplicateSignal.duplicate
                    && duplicateProof.success
                    && !wrongNonce.success && wrongNonce.error == "recovery_nonce_mismatch"
                    && flow.inventory.getItem("0") != null,
                "initial recovery 早于 ACK 只登记；ACK 后挂起同一 inventory，错 nonce 零副作用");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testConnectedPanelRecoverySignal():Void {
        var previousServer:Object = _root.server;
        try {
            var sent:Array = [];
            var callbacks:Array = [];
            installPanelTransport(sent, callbacks);
            resetWorld();
            var flow:Object = activate([stack(STACK, 1, 716)], "s1.connected-recovery");
            LootContainerService.requestOpenPanel();
            callbacks[0](panelOpenAcceptedAck());
            var openAttemptSeq:Number = Number(sent[0].payload.initData.openAttemptSeq);
            var envelope:Object = {
                task:"cmd", action:"lootPanelRecovery",
                chestSessionId:flow.active.chestSessionId,
                lootContainerId:flow.active.lootContainerId,
                containerEpoch:flow.active.containerEpoch,
                openAttemptSeq:openAttemptSeq,
                recoveryNonce:"recovery.connected.initial",
                reason:"web_mount_failed"
            };
            var malformed:Object = {};
            for (var key:String in envelope) malformed[key] = envelope[key];
            malformed.extra = true;
            var malformedResult:Object = LootContainerService.handlePanelRecovery(malformed);
            var stale:Object = {};
            for (key in envelope) stale[key] = envelope[key];
            stale.openAttemptSeq = Number(stale.openAttemptSeq) + 1;
            var staleResult:Object = LootContainerService.handlePanelRecovery(stale);
            var recovered:Object = LootContainerService.handlePanelRecovery(envelope);
            var duplicate:Object = LootContainerService.handlePanelRecovery(envelope);
            var recoveryQuery:Object = LootContainerService.execute("query",
                proofQueryParams(flow.active, openAttemptSeq,
                    "recovery.connected.initial"));
            var recoveryGuard:Object = LootContainerService.guardOpenGrid(
                makeTarget("s1.after-connected-recovery"));

            LootContainerService.expireScene("scene_cleanup");
            resetWorld();
            var freshFlow:Object = activate([stack(STACK, 1, 717)], "s1.connected-recovery-fresh");
            var late:Object = LootContainerService.handlePanelRecovery(envelope);
            var freshQuery:Object = LootContainerService.execute("query", queryParams(freshFlow.active));
            check(!malformedResult.handled && malformedResult.reason == "invalid_payload"
                    && !staleResult.handled && staleResult.reason == "stale_open_attempt"
                    && recovered.handled && recovered.recovered && recovered.suspended
                    && duplicate.handled && duplicate.recovered && duplicate.duplicate
                    && flow.inventory.getItem("0") != null
                    && recoveryQuery.success && recoveryQuery.state == "LOOT_SUSPENDED"
                    && recoveryGuard.handled && recoveryGuard.reason == "loot_flow_busy"
                    && !late.handled && late.reason == "stale_identity"
                    && freshQuery.success && freshQuery.state == "LOOT_ACTIVE",
                "accepted 后 exact8 recovery 匹配 identity+attempt+nonce并挂起；畸形/迟到拒绝、重复幂等");
            LootContainerService.expireScene("scene_cleanup");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function panelOpenAcceptedAck():Object {
        return {success:true, accepted:true, bound:false, panel:"loot", callId:0};
    }

    private static function panelOpenRejectedAck(errorCode:String):Object {
        return {success:false, accepted:false, bound:false,
            panel:"loot", error:errorCode, callId:0};
    }

    private static function installPanelTransport(sent:Array, callbacks:Array,
                                                   forceRecoveryResult:Boolean):Void {
        var forcedReasons:Array = [];
        var shouldRecover:Boolean = forceRecoveryResult !== false;
        _root.server = {
            forcedReasons:forcedReasons,
            sendTaskWithCallback:function(task:String, payload:Object, extra:Object,
                                          callback:Function, timeoutMs:Number):Void {
                sent.push({task:task, payload:payload, extra:extra,
                    timeoutMs:timeoutMs});
                callbacks.push(callback);
            },
            forceSocketRecovery:function(reason:String):Boolean {
                forcedReasons.push(reason);
                if (!shouldRecover) return false;
                LootContainerService.reconcileSocketDetach(null);
                return true;
            }
        };
    }

    private static function ownKeyCount(value:Object):Number {
        var count:Number = 0;
        for (var key:String in value) {
            if (typeof value.hasOwnProperty != "function" || value.hasOwnProperty(key)) count++;
        }
        return count;
    }

    private static function testWireHandlersAndExactPayload():Void {
        resetWorld();
        LootContainerService.install();
        var flow:Object = activate([stack(STACK, 1, 801)], "s1.wire");
        var captured:String = "";
        var previousServer:Object = _root.server;
        _root.server = {sendSocketMessage:function(message:String):Boolean { captured = message; return true; }};
        _root.gameCommands["lootQuery"]({
            task:"cmd", action:"lootQuery", callId:77, v:2,
            chestSessionId:flow.active.chestSessionId,
            lootContainerId:flow.active.lootContainerId,
            containerEpoch:flow.active.containerEpoch
        });
        check(captured.indexOf('"task":"loot_response"') >= 0
                && captured.indexOf('"callId":77') >= 0
                && captured.indexOf('"closeLease":"close.') >= 0
                && typeof _root.gameCommands["lootPanelRecovery"] == "function",
            "gameCommands 返回 exact loot_response/callId 与 active closeLease");
        var invalid:Object = LootContainerService.execute("query", {
            v:2, chestSessionId:flow.active.chestSessionId,
            lootContainerId:flow.active.lootContainerId,
            containerEpoch:flow.active.containerEpoch,
            unexpected:true
        });
        check(!invalid.success && invalid.error == "invalid_payload",
            "未知顶层字段被 strict command shape 拒绝");
        var partialEnvelope:Object = LootContainerService.execute("query", {
            task:"cmd", v:2,
            chestSessionId:flow.active.chestSessionId,
            lootContainerId:flow.active.lootContainerId,
            containerEpoch:flow.active.containerEpoch
        });
        check(!partialEnvelope.success && partialEnvelope.error == "invalid_payload",
            "ServerManager envelope 必须 task/action/callId 三字段原子出现");
        _root.server = previousServer;
        LootContainerService.expireScene("scene_cleanup");
    }

    private static function testRewardInboxLegacyMigrationAndCapacity():Void {
        var legacy:Object = {inventory:{装备栏:{手雷:{name:"福袋", value:2}}},
            ext:{}};
        var first:Object = RewardInboxService.normalizeSaveData(legacy);
        var second:Object = RewardInboxService.normalizeSaveData(legacy);
        var feature:Object = legacy.ext.rewardInbox;
        check(first.ok && first.changed && second.ok && !second.changed
                && legacy.inventory.装备栏.手雷 == undefined
                && feature.batches.length == 1
                && feature.batches[0].sourceKind == "legacy_grenade_slot_recovery"
                && feature.batches[0].entries[0].itemName == "福袋"
                && feature.batches[0].entries[0].remaining == 2,
            "legacy grenade carrier migrates itself once into a stable recovery batch");

        var fullBatches:Array = [];
        for (var i:Number = 0; i < 64; i++) {
            fullBatches.push({batchId:"full." + i,
                entries:[{entryId:"full." + i + ".e1",
                    itemName:STACK, quantity:1, remaining:1}]});
        }
        var full:Object = {inventory:{装备栏:{手雷:{name:"福袋", value:1}}},
            ext:{rewardInbox:{v:1, sequence:64, authorityRevision:1,
                batches:fullBatches, receipts:[], migrations:[], supplyKeys:[]}}};
        var deferred:Object = RewardInboxService.normalizeSaveData(full);
        check(deferred.ok && deferred.deferred === true
                && deferred.error == "reward_inbox_full"
                && full.inventory.装备栏.手雷.name == "福袋"
                && full.ext.rewardInbox.batches.length == 64,
            "full reward inbox refuses before clearing the legacy grenade slot");

        var tombstone:Object = {inventory:{装备栏:{手雷:{name:"新手礼包", value:1}}},
            ext:{}};
        var removed:Object = RewardInboxService.normalizeSaveData(tombstone);
        check(removed.ok && removed.changed
                && tombstone.inventory.装备栏.手雷 == undefined
                && tombstone.ext.rewardInbox.batches.length == 0,
            "confirmed obsolete starter carrier tombstones to empty hand without recovery");
    }

    private static function testOnlineSupplyFacadeIdempotencyAndRollback():Void {
        resetWorld();
        RewardInboxService.installRootFacade();
        var absentBefore:Boolean = _root.奖励待领取系统.在线补给包已投送(
            "christmas_tree:online-10m");
        var malformedBefore:Boolean = _root.奖励待领取系统.在线补给包已投送("../bad");
        var safeUnknownBefore:Boolean = _root.奖励待领取系统.在线补给包已投送(
            "christmas_tree:online-15m");
        var safeUnknownDelivery:Object = _root.奖励待领取系统.投送在线补给包(
            "在线补给包·Ⅰ", "christmas_tree:online-15m");
        var mismatchedDelivery:Object = _root.奖励待领取系统.投送在线补给包(
            "在线补给包·Ⅴ", "christmas_tree:online-10m");
        var first:Object = _root.奖励待领取系统.投送在线补给包(
            "在线补给包·Ⅰ", "christmas_tree:online-10m");
        var deliveredAfter:Boolean = _root.奖励待领取系统.在线补给包已投送(
            "christmas_tree:online-10m");
        RewardInboxService.resetSession();
        var deliveredAfterSaveBoundary:Boolean = _root.奖励待领取系统.在线补给包已投送(
            "christmas_tree:online-10m");
        var duplicate:Object = _root.奖励待领取系统.投送在线补给包(
            "在线补给包·Ⅰ", "christmas_tree:online-10m");
        var feature:Object = _root._saveExt.rewardInbox;
        check(!absentBefore && !malformedBefore && !safeUnknownBefore
                && !safeUnknownDelivery.success
                && safeUnknownDelivery.error == "invalid_supply_delivery"
                && !mismatchedDelivery.success
                && mismatchedDelivery.error == "invalid_supply_delivery"
                && deliveredAfter
                && deliveredAfterSaveBoundary
                && first.success === true && first.duplicate === false
                && duplicate.success === true && duplicate.duplicate === true
                && duplicate.batchId == first.batchId
                && feature.batches.length == 1
                && feature.batches[0].entries.length == 1
                && feature.batches[0].entries[0].itemName == "在线补给包·Ⅰ"
                && feature.batches[0].entries[0].remaining == 1
                && _root.__lootSaveCalls == 1,
            "online supply facade appends one durable occurrence and treats duplicate sourceKey as success");
        _root.存档系统.dirtyMark = false;
        _root.强制存盘 = function():Boolean {
            _root.__lootSaveCalls++;
            return false;
        };
        // R1 步骤 9：A4/A5 已迁 flushDurableNow，同一 double 镜像到新 shim 入口
        _root.存档系统.flushDurableNow = _root.强制存盘;
        var failed:Object = _root.奖励待领取系统.投送在线补给包(
            "在线补给包·Ⅱ", "christmas_tree:online-20m");
        var rolledBackDelivery:Boolean = _root.奖励待领取系统.在线补给包已投送(
            "christmas_tree:online-20m");
        var rollbackClean:Boolean = _root._saveExt.rewardInbox.batches.length == 1
            && _root._saveExt.rewardInbox.supplyKeys.length == 1
            && _root.存档系统.dirtyMark === false;
        var rollbackFeature:Object = _root._saveExt.rewardInbox;
        var priorSessionKey:String = String(rollbackFeature.supplyKeys[0]);
        var sessionTokenParts:Array = String(
            priorSessionKey.split(":")[1]).split("-");
        var originalBatch:Object = rollbackFeature.batches[0];
        for (var fullIndex:Number = 1; fullIndex < 64; fullIndex++) {
            rollbackFeature.batches.push({batchId:"supply.full." + fullIndex,
                entries:[{entryId:"supply.full." + fullIndex + ".e1",
                    itemName:STACK, quantity:1, remaining:1}]});
        }
        _root.强制存盘 = function():Boolean {
            _root.__lootSaveCalls++;
            return true;
        };
        // R1 步骤 9：A4/A5 已迁 flushDurableNow，同一 double 镜像到新 shim 入口
        _root.存档系统.flushDurableNow = _root.强制存盘;
        RewardInboxService.resetForTests();
        RewardInboxService.installRootFacade();
        var priorSessionHidden:Boolean = !_root.奖励待领取系统.在线补给包已投送(
            "christmas_tree:online-10m");
        var capacityRejected:Object = _root.奖励待领取系统.投送在线补给包(
            "在线补给包·Ⅱ", "christmas_tree:online-20m");
        var capacityPreservedPriorIndex:Boolean = rollbackFeature.supplyKeys.length == 1
            && String(rollbackFeature.supplyKeys[0]) == priorSessionKey;
        rollbackFeature.batches = [originalBatch];
        var nextSession:Object = _root.奖励待领取系统.投送在线补给包(
            "在线补给包·Ⅱ", "christmas_tree:online-20m");
        var nextFeature:Object = _root._saveExt.rewardInbox;
        check(!failed.success && failed.error == "commit_pending"
                && !rolledBackDelivery
                && rollbackClean && priorSessionHidden
                && sessionTokenParts.length == 3
                && sessionTokenParts[0] != "" && sessionTokenParts[1] != ""
                && sessionTokenParts[2] != ""
                && priorSessionKey.indexOf("online_supply:0-zik0zk:") != 0
                && !capacityRejected.success
                && capacityRejected.error == "reward_inbox_full"
                && capacityPreservedPriorIndex
                && nextSession.success && nextSession.duplicate === false
                && nextFeature.supplyKeys.length == 1
                && String(nextFeature.supplyKeys[0]) != priorSessionKey
                && _root.奖励待领取系统.在线补给包已投送(
                    "christmas_tree:online-20m"),
            "flush failure rolls back the ledger, while a fresh Flash session replaces only the bounded supply index");
    }

    private static function testOnlineSupplyFacadeRequestsStrictRewardPanel():Void {
        var previousServer:Object = _root.server;
        try {
            resetWorld();
            RewardInboxService.installRootFacade();
            var delivered:Object = _root.奖励待领取系统.投送在线补给包(
                "在线补给包·Ⅰ", "christmas_tree:online-10m");
            var captured:Object = {};
            _root.server = {
                sendTaskWithCallback:function(task:String, payload:Object,
                                              extra:Object, callback:Function,
                                              timeoutMs:Number):Void {
                    captured.task = task;
                    captured.payload = payload;
                    captured.timeoutMs = timeoutMs;
                    callback({success:true, accepted:true, bound:false,
                        panel:"loot"});
                }
            };
            var requested:Boolean = _root.奖励待领取系统.打开待领取界面();
            var authority:Object = captured.payload == null
                ? null : captured.payload.initData;
            check(delivered.success && requested
                    && captured.task == "panel_request"
                    && captured.timeoutMs == 20000
                    && captured.payload.panel == "loot"
                    && captured.payload.source == "reward_inbox"
                    && authority != null
                    && authority.sourceKind == "reward_inbox"
                    && authority.displayName == "待领取物品"
                    && authority.state == "LOOT_ACTIVE"
                    && authority.remainingCount == 1,
                "online supply click requests the strict reward inbox Loot panel after durable delivery");

            _root.server.sendTaskWithCallback = function(task:String,
                                                          payload:Object,
                                                          extra:Object,
                                                          callback:Function,
                                                          timeoutMs:Number):Void {
                callback({success:false, accepted:false,
                    error:"panel_unavailable"});
            };
            var rejected:Boolean = _root.奖励待领取系统.打开待领取界面();
            check(!rejected
                    && RewardInboxService.inboxSummary().remainingCount == 1,
                "reward panel rejection preserves the already durable supply batch");
        } finally {
            _root.server = previousServer;
        }
    }

    private static function testRewardInboxLootAdapterIsolation():Void {
        resetWorld();
        var delivered:Object = RewardInboxService.deliverOnlineSupplyPack(
            "在线补给包·Ⅲ", "christmas_tree:online-40m");
        var target:Object = makeTarget("reward.standard.first");
        var reserved:Object = LootContainerService.beginMapChestOpen(target);
        var unavailable:Object = RewardInboxService.materializeAuthority();
        check(delivered.success && reserved.reserved && unavailable == null,
            "active standard loot reservation prevents reward inbox materialization without overwrite");
        LootContainerService.abortReservedOpen(target, "test_abort");

        var authority:Object = RewardInboxService.materializeAuthority();
        var nextMapTarget:Object = makeTarget("reward.inbox.first");
        var blocked:Object = LootContainerService.beginMapChestOpen(nextMapTarget);
        check(authority != null && authority.sourceKind == "reward_inbox"
                && authority.openAttemptSeq == 1
                && authority.displayName == "待领取物品"
                && blocked.reserved && !RewardInboxService.hasActiveAuthority(),
            "materialized read-only reward stock does not block a new map source");
        LootContainerService.abortReservedOpen(nextMapTarget,"test_abort");
        var snapshot:Object = LootContainerService.execute("snapshot", {
            v:2, sourceKind:"reward_inbox",
            chestSessionId:authority.chestSessionId,
            lootContainerId:authority.lootContainerId,
            containerEpoch:authority.containerEpoch,
            loot:{offset:0, limit:authority.capacity},
            backpack:{offset:0, limit:50}
        });
        check(snapshot.success && snapshot.snapshots.length == 3
                && snapshot.snapshots[0].slots[0].item.name == "在线补给包·Ⅲ",
            "reward_inbox sourceKind routes through the existing Loot snapshot projection");
        var abandon:Object = LootContainerService.execute("close", {
            v:2, sourceKind:"reward_inbox",
            chestSessionId:authority.chestSessionId,
            lootContainerId:authority.lootContainerId,
            containerEpoch:authority.containerEpoch,
            expectedAuthorityRevision:snapshot.authorityRevision,
            operationId:"reward.close.abandon", closeLease:snapshot.closeLease,
            abandon:true
        });
        var closed:Object = LootContainerService.execute("close", {
            v:2, sourceKind:"reward_inbox",
            chestSessionId:authority.chestSessionId,
            lootContainerId:authority.lootContainerId,
            containerEpoch:authority.containerEpoch,
            expectedAuthorityRevision:snapshot.authorityRevision,
            operationId:"reward.close.keep", closeLease:snapshot.closeLease,
            abandon:false
        });
        var suspendedQuery:Object = LootContainerService.execute("query", {
            v:2, sourceKind:"reward_inbox",
            chestSessionId:authority.chestSessionId,
            lootContainerId:authority.lootContainerId,
            containerEpoch:authority.containerEpoch,
            rootOperationId:"reward.close.query"
        });
        check(!abandon.success && abandon.error == "abandon_forbidden"
                && closed.success && closed.state == "LOOT_SUSPENDED"
                && closed.remainingCount == 1 && closed.terminal == null
                && closed.snapshots.length == 0
                && suspendedQuery.success
                && suspendedQuery.state == "LOOT_SUSPENDED"
                && suspendedQuery.remainingCount == 1
                && suspendedQuery.terminal == null
                && suspendedQuery.snapshots.length == 0,
            "reward inbox close/query preserve unclaimed occurrences as nonterminal suspended state");
        var previousSaveAuthority:Object = RewardInboxService.materializeAuthority();
        _root._saveExt = {};
        RewardInboxService.resetSession();
        check(previousSaveAuthority != null
                && !RewardInboxService.hasActiveAuthority()
                && RewardInboxService.materializeAuthority() == null,
            "save boundary reset discards transient reward authority before reading the next _saveExt");
    }

    private static function testRewardInboxRefreshesOnlyUnopenedAuthority():Void {
        resetWorld();
        var firstAppend:Object = RewardInboxService.appendRewardBatch(
            "测试礼包", "reward.refresh.1",
            [{itemName:STACK, quantity:1}]);
        var cached:Object = RewardInboxService.materializeAuthority();
        var secondAppend:Object = RewardInboxService.appendRewardBatch(
            "测试礼包", "reward.refresh.2",
            [{itemName:ANTIBIOTIC, quantity:1}]);
        var refreshed:Object = RewardInboxService.materializeAuthority();
        var summary:Object = RewardInboxService.inboxSummary();
        check(firstAppend.success && secondAppend.success
                && cached != null && refreshed != null
                && refreshed.containerEpoch != cached.containerEpoch
                && refreshed.remainingCount == 2
                && refreshed.remainingCount == summary.remainingCount,
            "unopened reward authority refreshes after a later durable batch append");

        var opened:Object = LootContainerService.execute("snapshot", {
            v:2, sourceKind:"reward_inbox",
            chestSessionId:refreshed.chestSessionId,
            lootContainerId:refreshed.lootContainerId,
            containerEpoch:refreshed.containerEpoch,
            loot:{offset:0, limit:refreshed.capacity},
            backpack:{offset:0, limit:50}
        });
        var thirdAppend:Object = RewardInboxService.appendRewardBatch(
            "测试礼包", "reward.refresh.3",
            [{itemName:STACK, quantity:1}]);
        var stable:Object = RewardInboxService.materializeAuthority();
        var closed:Object = LootContainerService.execute("close", {
            v:2, sourceKind:"reward_inbox",
            chestSessionId:refreshed.chestSessionId,
            lootContainerId:refreshed.lootContainerId,
            containerEpoch:refreshed.containerEpoch,
            expectedAuthorityRevision:opened.authorityRevision,
            operationId:"reward.refresh.close", closeLease:opened.closeLease,
            abandon:false
        });
        var reopened:Object = RewardInboxService.materializeAuthority();
        check(opened.success && thirdAppend.success
                && stable.containerEpoch == refreshed.containerEpoch
                && stable.remainingCount == 2
                && closed.success && reopened != null
                && reopened.containerEpoch != refreshed.containerEpoch
                && reopened.remainingCount == 3,
            "opened reward authority keeps its identity and sees appended batches after close");
    }

    private static function testRewardPackRecipeClosedModes():Void {
        resetWorld();
        var scalar:Object = ItemUseService.normalizeRecipe({mode:"fixed",
            entries:{entry:{itemName:STACK, quantityMin:1, quantityMax:2}}});
        var independent:Object = ItemUseService.normalizeRecipe({mode:"independent",
            entries:{entry:[
                {itemName:STACK, quantityMin:1, quantityMax:1,
                    chanceNumerator:1, chanceDenominator:2},
                {itemName:ANTIBIOTIC, quantityMin:2, quantityMax:3,
                    chanceNumerator:2, chanceDenominator:3}
            ]}});
        var chooseOne:Object = ItemUseService.normalizeRecipe({mode:"chooseOne",
            entries:{entry:[
                {itemName:STACK, quantityMin:1, quantityMax:1, weight:2},
                {itemName:ANTIBIOTIC, quantityMin:1, quantityMax:1, weight:3}
            ]}});
        var invalid:Object = ItemUseService.normalizeRecipe({mode:"script",
            entries:{entry:{itemName:STACK, quantityMin:1, quantityMax:1}}});
        var zeroChance:Object = ItemUseService.normalizeRecipe({mode:"independent",
            entries:{entry:{itemName:STACK, quantityMin:1, quantityMax:1,
                chanceNumerator:0, chanceDenominator:2}}});
        var nestedCapability:Object = ItemUseService.buildCandidateUseAction(
            {name:"测试礼包"}, {use:"礼包", data:{rewardPack:{mode:"fixed",
                entries:{entry:{itemName:STACK,
                    quantityMin:1, quantityMax:1}}}}},
            0, "lease.reward.pack", 1);
        check(scalar.success && scalar.entries.length == 1
                && scalar.maxOccurrences == 1
                && independent.success && independent.entries.length == 2
                && independent.maxOccurrences == 2
                && chooseOne.success && chooseOne.totalWeight == 5
                && chooseOne.maxOccurrences == 1 && !invalid.success
                && !zeroChance.success
                && nestedCapability.useAction != null
                && nestedCapability.useAction.command == "open"
                && nestedCapability.useAction.label == "打开",
            "rewardPack normalizer accepts closed modes and the live data.rewardPack shape projects open");
    }

    private static function testItemUseCooldownSnapshotUsesFrameAuthority():Void {
        resetWorld();
        var scheduled:Array = [];
        ManualCooldownService.resetForTests();
        ManualCooldownService.setSchedulerForTests(function(callback:Function):Void {
            scheduled.push(callback);
        });
        ItemUseService.setContextValidator(function(panelInstanceId:String,
                                                     generation:Number):Object {
            return {success:panelInstanceId == "panel.cooldown"
                && generation == 1, error:"stale_session"};
        });
        var started:Boolean = ManualCooldownService.start(
            ManualCooldownService.drugKey(2), 3000);
        var params:Object = {task:"cmd", action:"itemUseCooldownSnapshot",
            callId:1, v:1, panelInstanceId:"panel.cooldown",
            sessionGeneration:1};
        var first:Object = ItemUseService.execute("cooldownSnapshot", params);
        if (scheduled.length > 0) {
            var tick = scheduled.shift();
            tick();
        }
        params.callId = 2;
        var second:Object = ItemUseService.execute("cooldownSnapshot", params);
        var invalid:Object = {task:"cmd", action:"itemUseCooldownSnapshot",
            callId:3, v:1, panelInstanceId:"panel.cooldown",
            sessionGeneration:1, unexpected:true};
        var rejected:Object = ItemUseService.execute("cooldownSnapshot", invalid);
        check(started && first.success && second.success
                && first.cooldownLanes.length == 4
                && first.cooldownLanes[2].lane == 2
                && first.cooldownLanes[2].ready === false
                && first.cooldownLanes[2].currentStep == 0
                && first.cooldownLanes[2].remainingMs == Math.ceil(
                    first.cooldownLanes[2].totalSteps
                    * ManualCooldownService.FRAME_MS)
                && second.cooldownLanes[2].currentStep == 1
                && second.cooldownLanes[2].remainingMs
                    < first.cooldownLanes[2].remainingMs
                && second.cooldownLanes[0].ready === true
                && !rejected.success && rejected.error == "invalid_payload",
            "item-use cooldown snapshot exposes four frame-authoritative lanes and rejects shape drift");
        ItemUseService.setContextValidator(null);
        ManualCooldownService.resetForTests();
    }

    private static function stressMaterialBoxOpenClaimLoop():Void {
        var ITERATIONS:Number = 300;
        resetWorld();
        var matDefs:Array = [
            "上色涂料", "弹簧", "战术导轨", "防沙皮革", "螺丝套件", "烈性火药",
            "可塑式钢板", "增效剂", "不锈钢材", "生物催化剂", "小型液晶屏",
            "枪械内构强化套件", "高强度合金", "石英磨刀石", "复合式军用塑料",
            "高耐力橡胶", "军用帆布", "战术背带", "强力胶", "镭射瞄准具",
            "战术握把", "水冷机构", "碳纤维布料", "动力液压杆", "突击型光学瞄具",
            "电脑芯片", "加长弹匣"
        ];
        for (var mi:Number = 0; mi < matDefs.length; mi++) {
            var mn:String = String(matDefs[mi]);
            ItemUtil.itemDataDict[mn] = {name:mn, displayname:mn, icon:mn,
                type:"收集品", use:"材料", price:1, description:"stress", data:{level:1}};
            ItemUtil.materialDict[mn] = true;
        }
        ItemUtil.itemDataDict["普通hp药剂"] = {name:"普通hp药剂", displayname:"普通hp药剂",
            icon:"普通hp药剂", type:"消耗品", use:"药剂", price:1, description:"stress",
            data:{level:1}};
        var packEntries:Array = [
            {itemName:"普通hp药剂", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:1},
            {itemName:"上色涂料", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"弹簧", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"战术导轨", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"防沙皮革", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"螺丝套件", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"烈性火药", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"可塑式钢板", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"增效剂", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"不锈钢材", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"生物催化剂", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"小型液晶屏", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"枪械内构强化套件", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"高强度合金", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"石英磨刀石", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"复合式军用塑料", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"高耐力橡胶", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"军用帆布", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"战术背带", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"强力胶", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"镭射瞄准具", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"不锈钢材", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"战术握把", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"水冷机构", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"碳纤维布料", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"动力液压杆", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"突击型光学瞄具", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"电脑芯片", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"加长弹匣", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80}
        ];
        ItemUtil.itemDataDict["材料盒子"] = {name:"材料盒子", displayname:"材料盒子",
            icon:"材料盒子", type:"消耗品", use:"礼包", price:10, description:"stress",
            data:{level:1, weight:8, rewardPack:{mode:"independent", entries:{entry:packEntries}}}};
        // 与现场一致：终态根携带被存档磨成空对象的空数组形状，逐轮驱动 normalize 修复。
        _root._saveExt.rewardInbox = {v:1, supplyKeys:[], sequence:2, receipts:[],
            migrations:[],
            claimRootTerminal:{stopReason:"", rootStatus:"committed",
                rootOperationId:"loot-op.batch.view.stress.seed.1", resultKind:"all_applied",
                result:{remainingEntryIds:{}, blockedEntries:{}, appliedEntryIds:["open.2.e6"]},
                requestFingerprint:"claimBatch|automatic|open.2.e6:材料盒子#1#1",
                previousTerminalRootOperationId:"",
                orderedEntries:[{quantity:1, itemSignature:"材料盒子#1#1", itemName:"材料盒子",
                    itemData:{value:1, name:"材料盒子", lastUpdate:1}, entryId:"open.2.e6",
                    admissionSlot:5}],
                error:"", discoveryAcknowledged:true, commandKind:"claimBatch",
                claimRootSchemaVersion:1, appliedCount:1},
            batches:[], authorityRevision:19, activeClaimRoot:null};
        installRewardPersistedSaveHarness(-1, "");
        ItemUseService.setContextValidator(function(panelInstanceId:String, generation:Number):Object {
            return {success:true, error:""};
        });
        var openOk:Number = 0, claimOk:Number = 0, failures:String = "";
        var predecessor:String = "loot-op.batch.view.stress.seed.1";
        for (var iter:Number = 0; iter < ITERATIONS; iter++) {
            if (!restartFromRewardPersistedSave()) { failures += "restart@" + iter + ";"; break; }
            if (_root.物品栏.背包.getItem("20") == null) {
                _root.物品栏.背包.add(20, BaseItem.create("材料盒子", 1, 1788431225937 + iter));
            }
            var bagSnap:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
            var openResult:Object = ItemUseService.execute("open", {
                task:"cmd", action:"itemUseOpen", callId:1000 + iter, v:1,
                operationId:"stress.open." + iter, panelInstanceId:"panel.stress", sessionGeneration:1,
                source:{physicalSlot:20, slotLease:String(bagSnap.slots[20].slotLease),
                    itemName:"材料盒子", backpackVersion:Number(bagSnap.containerVersion)}});
            if (openResult.success !== true) { failures += "open@" + iter + ":" + openResult.error + ";"; continue; }
            openOk++;
            var fixture:Object = materializeCurrentRewardFixture();
            if (fixture.success !== true) { failures += "fixture@" + iter + ";"; continue; }
            var rootId:String = "stress.root." + iter;
            var claimResult:Object = LootContainerService.execute("claimBatch",
                rewardRootClaimParams(fixture, rootId, true, predecessor));
            if (claimResult == null || claimResult.success !== true) {
                failures += "claim@" + iter + ":" + (claimResult == null ? "null" : String(claimResult.error)) + ";";
                continue;
            }
            claimOk++;
            queryRewardRoot(rootId, rootId);
            predecessor = rootId;
            if (iter % 25 == 24) trace("[STRESS] progress iter=" + (iter + 1) + "/" + ITERATIONS);
        }
        ItemUseService.setContextValidator(null);
        trace("[STRESS] done openOk=" + openOk + " claimOk=" + claimOk + " failures=" + failures);
    }

    public static function noteRewardDurableCutAttemptForTest(cutName:String):Void {
        _rewardPendingCutName = String(cutName);
    }

    /** 语义故障点：skip 个同名 cut 后，对后续 count 次同名 cut 注入 mode。 */
    private static function installSemanticFault(cutName:String, mode:String,
                                                 skip:Number, count:Number):Void {
        _semanticFaultCut = cutName;
        _semanticFaultMode = mode;
        _semanticFaultSkip = skip;
        _semanticFaultCount = count;
    }

    public static function recordRewardDurableCutForTest(cutName:String,
                                                         ok:Boolean):Void {
        _rewardDurableCuts.push(String(cutName) + (ok === true ? ":ok" : ":fail"));
    }

    private static function cutSequenceEquals(expected:Array):Boolean {
        if (_rewardDurableCuts.length != expected.length) return false;
        for (var i:Number = 0; i < expected.length; i++) {
            if (String(_rewardDurableCuts[i]) != String(expected[i])) return false;
        }
        return true;
    }

    /**
     * 存盘次数回归门（ADR 2026-09-03 §3.3）。F1′ 基线：Reward root 全 applied /
     * capacity（ACK 前）恰好 N+1 次强存盘，cut 序列为 admission→child_bridge→terminal。
     * 两层计数：__lootSaveCalls（领域层 _root.强制存盘 调用数）+
     * _rewardSaveImageCaptures（物理层 save-image 全量序列化成像次数）。
     */
    private static function testRewardRootSaveCountRegressionGate():Void {
        var appliedSizes:Array = [1, 2, 20, 50];
        for (var s:Number = 0; s < appliedSizes.length; s++) {
            var n:Number = Number(appliedSizes[s]);
            var entries:Array = [];
            for (var e:Number = 0; e < n; e++) {
                entries.push({itemName:STACK, quantity:1});
            }
            var fixture:Object = makeRewardRootFixture(entries, 0);
            installRewardPersistedSaveHarness(-1, "");
            var expectedCuts:Array = ["root_admission:ok"];
            for (var c:Number = 1; c < n; c++) {
                expectedCuts.push("child_bridge:ok");
            }
            expectedCuts.push("terminal:ok");
            var applied:Object = LootContainerService.execute("claimBatch",
                rewardRootClaimParams(fixture, "gate.applied." + n, true, ""));
            for (var q:Number = 0; applied.rootStatus == "pending"
                    && applied.error == "" && q < 64; q++) {
                applied = queryRewardRoot("gate.applied." + n, "");
            }
            check(fixture.success && applied.rootStatus == "committed"
                    && applied.resultKind == "all_applied"
                    && Number(applied.appliedCount) == n
                    && Number(_root.__lootSaveCalls) == n + 1
                    && _rewardSaveImageCaptures == n + 1
                    && cutSequenceEquals(expectedCuts),
                "存盘门:claimBatch 全 applied N=" + n
                    + " 恰好 N+1 次强存盘，逐 cut 物理成像且 cut 序列精确");
        }

        var capacityFixture:Object = makeRewardRootFixture(
            [{itemName:EQUIPMENT, quantity:1}, {itemName:EQUIPMENT, quantity:1}], 50);
        installRewardPersistedSaveHarness(-1, "");
        var noEffect:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(capacityFixture, "gate.capacity.2", true, ""));
        check(capacityFixture.success && !noEffect.success
                && noEffect.rootStatus == "terminal_failure"
                && noEffect.resultKind == "no_effect_capacity"
                && Number(noEffect.appliedCount) == 0
                && Number(_root.__lootSaveCalls) == 3
                && _rewardSaveImageCaptures == 3
                && cutSequenceEquals(["root_admission:ok", "child_bridge:ok",
                    "terminal:ok"])
                && RewardInboxService.inboxSummary().remainingCount == 2,
            "存盘门:claimBatch 全 capacity N=2 恰好 N+1 次强存盘且资产零写");

        var partialFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}, {itemName:EQUIPMENT, quantity:1}], 49);
        installRewardPersistedSaveHarness(-1, "");
        var partial:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(partialFixture, "gate.partial.2", true, ""));
        check(partialFixture.success && partial.success
                && partial.rootStatus == "committed"
                && partial.resultKind == "partial_applied"
                && Number(partial.appliedCount) == 1
                && partial.result.blockedEntries.length == 1
                && Number(_root.__lootSaveCalls) == 3
                && _rewardSaveImageCaptures == 3
                && cutSequenceEquals(["root_admission:ok", "child_bridge:ok",
                    "terminal:ok"]),
            "存盘门:claimBatch 部分 capacity N=2 恰好 N+1 次强存盘");

        var ackFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        var ackRootId:String = "gate.ack.1";
        var ackClaim:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(ackFixture, ackRootId, false, ""));
        var mkRootQuery:Function = function(ackId:String):Object {
            var p:Object = {v:2, sourceKind:"reward_inbox",
                chestSessionId:ackFixture.authority.chestSessionId,
                lootContainerId:ackFixture.authority.lootContainerId,
                containerEpoch:ackFixture.authority.containerEpoch,
                rootOperationId:ackRootId};
            if (ackId != "") p.acknowledgeTerminalRootOperationId = ackId;
            return p;
        };
        var savesAfterClaim:Number = Number(_root.__lootSaveCalls);
        var plainQuery:Object = LootContainerService.execute("query", mkRootQuery(""));
        var savesAfterPlainQuery:Number = Number(_root.__lootSaveCalls);
        var firstAck:Object = LootContainerService.execute("query", mkRootQuery(ackRootId));
        var savesAfterFirstAck:Number = Number(_root.__lootSaveCalls);
        var duplicateAck:Object = LootContainerService.execute("query", mkRootQuery(ackRootId));
        var repeatQuery:Object = LootContainerService.execute("query", mkRootQuery(""));
        var savesAfterDuplicates:Number = Number(_root.__lootSaveCalls);
        var ackedTerminal:Object = _root._saveExt.rewardInbox.claimRootTerminal;
        check(ackFixture.success && ackClaim.rootStatus == "committed"
                && savesAfterClaim == 2
                && plainQuery.success && plainQuery.rootStatus == "committed"
                && savesAfterPlainQuery == savesAfterClaim
                && firstAck.success && firstAck.rootStatus == "committed"
                && savesAfterFirstAck == savesAfterClaim + 1
                && duplicateAck.success && repeatQuery.success
                && savesAfterDuplicates == savesAfterFirstAck
                && ackedTerminal != null
                && ackedTerminal.discoveryAcknowledged === true
                && exactRootTupleEquals(firstAck, duplicateAck)
                && exactRootTupleEquals(firstAck, repeatQuery),
            "存盘门:terminal ACK 恰好 +1，重复 query/ACK 零存盘且 exact tuple 稳定");

        resetWorld();
        var stdFlow:Object = activate([stack(STACK, 2, 601), stack(ANTIBIOTIC, 3, 602),
            equipment(603)], "gate.standard");
        var stdBefore:Object = snapshot(stdFlow);
        var stdSaves0:Number = Number(_root.__lootSaveCalls);
        var stdClaim:Object = LootContainerService.execute("claim",
            claimParams(stdBefore, 0, "gate.standard.single"));
        var stdSaves1:Number = Number(_root.__lootSaveCalls);
        var stdDuplicate:Object = LootContainerService.execute("claim",
            claimParams(stdBefore, 0, "gate.standard.single"));
        var stdSaves2:Number = Number(_root.__lootSaveCalls);
        var stdMid:Object = snapshot(stdFlow);
        var stdBatch:Object = LootContainerService.execute("claimBatch",
            claimBatchParams(stdMid, [1, 2], "gate.standard.batch"));
        var stdSaves3:Number = Number(_root.__lootSaveCalls);
        var stdBatchDup:Object = LootContainerService.execute("claimBatch",
            claimBatchParams(stdMid, [1, 2], "gate.standard.batch"));
        var stdSaves4:Number = Number(_root.__lootSaveCalls);
        check(stdClaim.success && stdSaves1 == stdSaves0 + 1
                && stdDuplicate.success && stdSaves2 == stdSaves1
                && stdBatch.success && stdBatch.remainingCount == 0
                && stdSaves3 == stdSaves2 + 1
                && stdBatchDup.success && stdSaves4 == stdSaves3,
            "存盘门:标准 standalone claim 恰好 1、claimBatch(2) 恰好 1、duplicate +0");

        resetWorld();
        StageRunSession.testOnlyReset();
        _root.关卡可获得奖励品 = [[STACK, 1, 1]];
        _root.当前为战斗地图 = false;
        var beganRun:Boolean = StageRunSession.begin("存盘门结算收尾", "困难");
        StageRunSession.finish("victory");
        var preparedSettle:Boolean = StageRunSession.prepareSettlement();
        var stageState:Object = StageRunSession.testOnlySnapshot();
        var settleActive:Object = preparedSettle
            ? LootContainerService.beginStageSettlement(stageState.inventory,
                stageState.report) : null;
        var settleSnap:Object = settleActive != null && settleActive.success
            ? snapshot({active:settleActive}) : null;
        _root.__lootSaveCalls = 0;
        var settleBatch:Object = settleSnap != null && settleSnap.success
            ? LootContainerService.execute("claimBatch",
                claimBatchParams(settleSnap, [0], "gate.settlement.batch")) : null;
        var savesAfterSettleBatch:Number = Number(_root.__lootSaveCalls);
        var settleClose:Object = settleBatch != null && settleBatch.success
            ? LootContainerService.execute("close",
                closeParams(settleBatch, "gate.settlement.close",
                    String(settleBatch.closeLease), false)) : null;
        var savesAfterSettleClose:Number = Number(_root.__lootSaveCalls);
        check(beganRun && preparedSettle && settleBatch != null && settleBatch.success
                && savesAfterSettleBatch == 1
                && settleClose != null && settleClose.success
                && savesAfterSettleClose == 2,
            "存盘门:settlement batch 恰好 1，terminal close 额外 +1");
        LootContainerService.testOnlyReset();
        StageRunSession.testOnlyReset();
    }

    /**
     * 混合投影封死（ADR §3.1 Commit 2）：bridge flush 失败时响应只携带 durable
     * prefix 的 root tuple，绝不附带可应用资产快照（内存已收敛也不出快照）；
     * restart exact query 恢复后 terminal 响应重新携带完整投影。
     */
    private static function testRewardRootPendingResponseCarriesNoProjection():Void {
        var fixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}, {itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(2, "false");
        var rootId:String = "reward.mixedcut.bridge";
        var first:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(fixture, rootId, true, ""));
        check(fixture.success && !first.success
                && first.error == "commit_pending"
                && first.rootStatus == "pending"
                && first.resultKind == "in_progress"
                && first.snapshots.length == 0
                && String(first.closeLease) == ""
                && first.result.appliedEntryIds.length == 0
                && rewardBackpackQuantity(STACK) == 1,
            "bridge flush 失败的 pending 响应不携带可应用资产投影（内存已收敛也不出快照）");

        var restarted:Boolean = restartFromRewardPersistedSave();
        var recovered:Object = queryRewardRoot(rootId, "");
        check(restarted && recovered.success
                && recovered.rootStatus == "committed"
                && recovered.resultKind == "all_applied"
                && Number(recovered.appliedCount) == 2
                && recovered.snapshots.length == 3
                && rewardBackpackQuantity(STACK) == 2,
            "exact query 恢复后 terminal 响应重新携带完整三快照投影");
    }

    private static function probeSaveCallsPerClaim():Void {
        for (var round:Number = 0; round < 3; round++) {
            var n:Number = [2, 10, 20][round];
            var entries:Array = [];
            for (var e:Number = 0; e < n; e++) entries.push({itemName:STACK, quantity:1});
            var fixture:Object = makeRewardRootFixture(entries, 0);
            installRewardPersistedSaveHarness(-1, "");
            var savesBefore:Number = Number(_root.__lootSaveCalls);
            var result:Object = LootContainerService.execute("claimBatch",
                rewardRootClaimParams(fixture, "probe.savecalls." + n, true, ""));
            var savesAfter:Number = Number(_root.__lootSaveCalls);
            trace("[PROBE] claimBatch n=" + n + " success=" + (result != null && result.success)
                + " flushCalls=" + (savesAfter - savesBefore));
        }
    }

    private static function testRewardInboxTerminalEmptyArrayShapeRepair():Void {
        resetWorld();
        var matDefs:Array = [
            "上色涂料",
            "弹簧",
            "战术导轨",
            "防沙皮革",
            "螺丝套件",
            "烈性火药",
            "可塑式钢板",
            "增效剂",
            "不锈钢材",
            "生物催化剂",
            "小型液晶屏",
            "枪械内构强化套件",
            "高强度合金",
            "石英磨刀石",
            "复合式军用塑料",
            "高耐力橡胶",
            "军用帆布",
            "战术背带",
            "强力胶",
            "镭射瞄准具",
            "战术握把",
            "水冷机构",
            "碳纤维布料",
            "动力液压杆",
            "突击型光学瞄具",
            "电脑芯片",
            "加长弹匣"
        ];
        for (var mi:Number = 0; mi < matDefs.length; mi++) {
            var mn:String = String(matDefs[mi]);
            ItemUtil.itemDataDict[mn] = {name:mn, displayname:mn, icon:mn,
                type:"收集品", use:"材料", price:1, description:"probe", data:{level:1}};
            ItemUtil.materialDict[mn] = true;
        }
        ItemUtil.itemDataDict["普通hp药剂"] = {name:"普通hp药剂", displayname:"普通hp药剂",
            icon:"普通hp药剂", type:"消耗品", use:"药剂", price:1, description:"probe", data:{level:1}};
        var packEntries:Array = [
            {itemName:"普通hp药剂", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:1},
            {itemName:"上色涂料", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"弹簧", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"战术导轨", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"防沙皮革", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"螺丝套件", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"烈性火药", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"可塑式钢板", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"增效剂", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"不锈钢材", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"生物催化剂", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"小型液晶屏", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"枪械内构强化套件", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"高强度合金", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"石英磨刀石", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"复合式军用塑料", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"高耐力橡胶", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"军用帆布", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"战术背带", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"强力胶", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:40},
            {itemName:"镭射瞄准具", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"不锈钢材", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"战术握把", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"水冷机构", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"碳纤维布料", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"动力液压杆", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"突击型光学瞄具", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"电脑芯片", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80},
            {itemName:"加长弹匣", quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:80}
        ];
        ItemUtil.itemDataDict["材料盒子"] = {name:"材料盒子", displayname:"材料盒子",
            icon:"材料盒子", type:"消耗品", use:"礼包", price:10, description:"probe",
            data:{level:1, weight:8, rewardPack:{mode:"independent", entries:{entry:packEntries}}}};
        // 复刻 18:34 现场 rewardInbox 持久态（batches 空 + 18:27 open receipt + claimRootTerminal）。
        _root._saveExt.rewardInbox = {v:1,
            supplyKeys:["online_supply:12byn-2d8x-0:christmas_tree:online-10m"],
            sequence:2,
            receipts:[{status:"committed", rewardReady:true, rewardBatchId:"open.2",
                remaining:0, operationId:"itemuse.itemuse.mtldrtym.ldn25d.1", kind:"open",
                fingerprint:"48|inv10715.1.197|在线补给包·Ⅰ|5", consumed:1}],
            migrations:[],
            claimRootTerminal:{stopReason:"", rootStatus:"committed",
                rootOperationId:"loot-op.batch.view.mtldryim.5ptwfu.2",
                resultKind:"all_applied",
                result:{remainingEntryIds:{}, blockedEntries:{}, appliedEntryIds:["open.2.e6"]},
                requestFingerprint:"claimBatch|automatic|open.2.e6:材料盒子#1788431225937#1",
                previousTerminalRootOperationId:"loot-op.batch.view.mtldryim.5ptwfu.1",
                orderedEntries:[{quantity:1, itemSignature:"材料盒子#1788431225937#1",
                    itemName:"材料盒子",
                    itemData:{value:1, name:"材料盒子", lastUpdate:1788431225937},
                    entryId:"open.2.e6", admissionSlot:5}],
                error:"", discoveryAcknowledged:true, commandKind:"claimBatch",
                claimRootSchemaVersion:1, appliedCount:1},
            batches:[],
            authorityRevision:19,
            activeClaimRoot:null};
        _root.物品栏.背包.add(20, BaseItem.create("材料盒子", 1, 1788431225937));
        ItemUseService.setContextValidator(function(panelInstanceId:String, generation:Number):Object {
            return {success:true, error:""};
        });
        var snap:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
        var leaseRow:Object = snap.slots[20];
        var probeParams:Object = {task:"cmd", action:"itemUseOpen", callId:3, v:1,
            operationId:"probe.materialbox.1", panelInstanceId:"panel.probe", sessionGeneration:1,
            source:{physicalSlot:20, slotLease:String(leaseRow.slotLease),
                itemName:"材料盒子", backpackVersion:Number(snap.containerVersion)}};
        var normalized:Object = RewardInboxService.normalizeSaveData({inventory:{装备栏:{}},ext:_root._saveExt});
        var probeResult:Object = ItemUseService.execute("open", probeParams);
        var repairedTerminal:Object = _root._saveExt.rewardInbox.claimRootTerminal;
        check(normalized.ok && !probeResult.success && probeResult.error == "unsupported_version"
                && repairedTerminal.result.blockedEntries instanceof Array
                && repairedTerminal.result.remainingEntryIds instanceof Array,
            "旧终态根空数组在加载时修复，旧版新开包仍明确拒绝");
        ItemUseService.setContextValidator(null);
    }

    private static function testRewardInboxPendingClaimAndRestartRecovery():Void {
        var fixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        LootClaimCommitCoordinator.testOnlyFailNext(
            "ordinary_source_write", "false", 1);
        var rootId:String = "reward.pending.claim";
        var request:Object = rewardRootClaimParams(fixture, rootId, false, "");
        var pending:Object = LootContainerService.execute("claim", request);
        var restarted:Boolean = restartFromRewardPersistedSave();
        var recovered:Object = queryRewardRoot(rootId, "");
        var duplicate:Object = queryRewardRoot(rootId, "");
        check(fixture.success && !pending.success
                && pending.rootStatus == "pending"
                && pending.resultKind == "in_progress"
                && restarted && recovered.success
                && recovered.rootOperationId == rootId
                && recovered.rootStatus == "committed"
                && recovered.resultKind == "all_applied"
                && recovered.appliedCount == 1
                && duplicate.rootStatus == recovered.rootStatus
                && duplicate.appliedCount == recovered.appliedCount
                && rewardBackpackQuantity(STACK) == 1
                && RewardInboxService.inboxSummary().remainingCount == 0,
            "durable root query reload 后只 forward-complete 一次并返回 exact terminal");
    }

    /**
     * 每次成功的强存盘都把 Reward ledger 与全部可能被 child commit 修改的玩家资产
     * 写成 JSON save image。restart 必须从这份字节像重建容器；失败调用后的活对象
     * 一律丢弃，因此这些用例不是同进程 reset 冒充 reload。
     */
    private static function installRewardPersistedSaveHarness(
            failAt:Number, failureMode:String):Void {
        _rewardFlushCount = 0;
        _rewardFlushFailAt = failAt;
        _rewardFlushFailureMode = failureMode;
        _rewardDurableCuts = [];
        captureRewardPersistedSaveForTest();
        _rewardSaveImageCaptures = 0;
        RewardInboxService.setDurableCutProbe(recordRewardDurableCutForTest);
        RewardInboxService.setDurableCutAttemptProbe(noteRewardDurableCutAttemptForTest);
        _rewardPendingCutName = "";
        _semanticFaultCut = "";
        _semanticFaultSkip = 0;
        _semanticFaultCount = 0;
        _root.强制存盘 = function() {
            return org.flashNight.arki.item.LootContainerServiceTest
                .flushRewardPersistedSaveForTest();
        };
        // R1 步骤 9：A4/A5 已迁 flushDurableNow，同一 double 镜像到新 shim 入口
        _root.存档系统.flushDurableNow = _root.强制存盘;
    }

    public static function flushRewardPersistedSaveForTest() {
        _rewardFlushCount++;
        _root.__lootSaveCalls++;
        var pendingCut:String = _rewardPendingCutName;
        _rewardPendingCutName = "";
        if (_semanticFaultCut != "" && pendingCut == _semanticFaultCut) {
            if (_semanticFaultSkip > 0) {
                _semanticFaultSkip--;
            } else if (_semanticFaultCount > 0) {
                _semanticFaultCount--;
                if (_semanticFaultMode == "throw") {
                    throw new Error("injected_semantic_durable_fault");
                }
                if (_semanticFaultMode == "pending") return "pending";
                return false;
            }
        }
        if (_rewardFlushFailAt > 0 && _rewardFlushCount == _rewardFlushFailAt) {
            if (_rewardFlushFailureMode == "throw") {
                throw new Error("injected_reward_persist_failure");
            }
            if (_rewardFlushFailureMode == "pending") return "pending";
            return false;
        }
        captureRewardPersistedSaveForTest();
        if (_root.存档系统 != null) _root.存档系统.dirtyMark = false;
        return true;
    }

    public static function captureRewardPersistedSaveForTest():Void {
        _rewardSaveImageCaptures++;
        var image:Object = {
            saveExt:_root._saveExt,
            inventory:{
                backpack:_root.物品栏.背包.toObject(),
                drugs:_root.物品栏.药剂栏.toObject(),
                warehouse:_root.物品栏.仓库.toObject(),
                armory:_root.物品栏.战备箱.toObject()
            },
            collection:{
                materials:_root.收集品栏.材料.toObject(),
                information:_root.收集品栏.情报.toObject()
            },
            balances:{money:_root.金钱, kpoints:_root.虚拟币,
                experience:_root.经验值, skillPoints:_root.技能点数,
                level:_root.等级}
        };
        _rewardPersistedSaveWire = new JSON(false).stringify(image);
    }

    private static function restartFromRewardPersistedSave():Boolean {
        if (_rewardPersistedSaveWire == "") return false;
        var image:Object;
        try { image = new JSON(false).parse(_rewardPersistedSaveWire); }
        catch (parseError) { return false; }
        if (image == null || image.inventory == null
                || image.collection == null || image.balances == null) return false;

        _root._saveExt = image.saveExt;
        _root.物品栏 = {
            背包:new ArrayInventory(image.inventory.backpack, 50),
            药剂栏:new ArrayInventory(image.inventory.drugs, 8),
            仓库:new ArrayInventory(image.inventory.warehouse, 1200),
            战备箱:new ArrayInventory(image.inventory.armory, 400)
        };
        _root.收集品栏 = {
            材料:new DictCollection(image.collection.materials),
            情报:new InformationCollection(image.collection.information)
        };
        _root.金钱 = Number(image.balances.money);
        _root.虚拟币 = Number(image.balances.kpoints);
        _root.经验值 = Number(image.balances.experience);
        _root.技能点数 = Number(image.balances.skillPoints);
        _root.等级 = Number(image.balances.level);
        _root.存档系统 = {dirtyMark:false};

        InventoryPanelService.testOnlyReset();
        LootContainerService.testOnlyReset();
        RewardInboxService.resetForTests();
        _rewardFlushCount = 0;
        _rewardFlushFailAt = -1;
        _rewardFlushFailureMode = "";
        _rewardPendingCutName = "";
        _semanticFaultCut = "";
        _semanticFaultSkip = 0;
        _semanticFaultCount = 0;
        _root.强制存盘 = function() {
            return org.flashNight.arki.item.LootContainerServiceTest
                .flushRewardPersistedSaveForTest();
        };
        // R1 步骤 9：A4/A5 已迁 flushDurableNow，同一 double 镜像到新 shim 入口
        _root.存档系统.flushDurableNow = _root.强制存盘;
        return true;
    }

    private static function makeRewardRootFixture(entries:Array,
                                                   occupiedBackpack:Number):Object {
        resetWorld();
        for (var i:Number = 0; i < occupiedBackpack; i++) {
            _root.物品栏.背包.add(i, equipment(41000 + i));
        }
        var appended:Object = RewardInboxService.appendRewardBatch(
            "测试礼包", "reward.fixture", entries);
        if (appended == null || appended.success !== true) {
            return {success:false, error:"fixture_append_failed"};
        }
        return materializeCurrentRewardFixture();
    }

    private static function materializeCurrentRewardFixture():Object {
        var authority:Object = RewardInboxService.materializeAuthority();
        if (authority == null) return {success:false, error:"fixture_authority_failed"};
        var snap:Object = LootContainerService.execute("snapshot", {
            v:2, sourceKind:"reward_inbox",
            chestSessionId:authority.chestSessionId,
            lootContainerId:authority.lootContainerId,
            containerEpoch:authority.containerEpoch,
            loot:{offset:0, limit:authority.capacity},
            backpack:{offset:0, limit:50}
        });
        if (snap == null || snap.success !== true || snap.snapshots.length != 3) {
            return {success:false, error:"fixture_snapshot_failed"};
        }
        var loot:Object = snap.snapshots[0];
        var rows:Array = [];
        for (var slot:Number = 0; slot < loot.slots.length; slot++) {
            var row:Object = loot.slots[slot];
            if (row != null && row.occupied === true) rows.push(row);
        }
        return {success:rows.length > 0, authority:authority,
            snapshot:snap, loot:loot, rows:rows};
    }

    private static function rewardRootClaimParams(fixture:Object, rootId:String,
                                                  batch:Boolean,
                                                  predecessor:String):Object {
        if (fixture == null || fixture.success !== true) return null;
        var refs:Array = [];
        for (var i:Number = 0; i < fixture.rows.length; i++) {
            var row:Object = fixture.rows[i];
            refs.push({containerId:fixture.loot.containerId,
                slot:row.physicalSlot, expectedLease:row.slotLease,
                expectedContainerVersion:fixture.loot.containerVersion});
        }
        var request:Object = {
            v:2, sourceKind:"reward_inbox",
            chestSessionId:fixture.authority.chestSessionId,
            lootContainerId:fixture.authority.lootContainerId,
            containerEpoch:fixture.authority.containerEpoch,
            expectedAuthorityRevision:fixture.snapshot.authorityRevision,
            operationId:rootId, direction:"loot_to_player",
            targetContainerId:"自动",
            previousTerminalRootOperationId:predecessor
        };
        if (batch) request.sources = refs;
        else request.source = refs[0];
        return request;
    }

    private static function queryRewardRoot(rootId:String, acknowledgeId:String):Object {
        var authority:Object = RewardInboxService.materializeAuthority();
        if (authority == null) return {success:false, error:"authority_unavailable"};
        var params:Object = {v:2, sourceKind:"reward_inbox",
            chestSessionId:authority.chestSessionId,
            lootContainerId:authority.lootContainerId,
            containerEpoch:authority.containerEpoch,
            rootOperationId:rootId};
        if (acknowledgeId != "") {
            params.acknowledgeTerminalRootOperationId = acknowledgeId;
        }
        return LootContainerService.execute("query", params);
    }

    private static function rewardBackpackQuantity(itemName:String):Number {
        var inventory:ArrayInventory = _root.物品栏.背包;
        var total:Number = 0;
        for (var slot:Number = 0; slot < inventory.capacity; slot++) {
            var item:Object = inventory.getItem(String(slot));
            if (item != null && String(item.name) == itemName) {
                total += typeof item.value == "number" ? Number(item.value) : 1;
            }
        }
        return total;
    }

    private static function exactRootTupleEquals(left:Object, right:Object):Boolean {
        return left != null && right != null
            && left.rootOperationId == right.rootOperationId
            && left.rootStatus == right.rootStatus
            && left.resultKind == right.resultKind
            && Number(left.appliedCount) == Number(right.appliedCount)
            && String(left.stopReason) == String(right.stopReason)
            && ObjectUtil.deepEquals(left.result, right.result);
    }

    private static function mutatePersistedBackpackConflict():Boolean {
        var image:Object;
        try { image = new JSON(false).parse(_rewardPersistedSaveWire); }
        catch (parseError) { return false; }
        if (image == null || image.inventory == null) return false;
        image.inventory.backpack["0"] = {
            name:ANTIBIOTIC, value:1, lastUpdate:49999
        };
        _rewardPersistedSaveWire = new JSON(false).stringify(image);
        return true;
    }

    /**
     * 语义 fault-cut 矩阵（ADR 2026-09-03 §3.5 / Commit 3）：故障点按 durable-cut
     * 语义名注入，不再耦合物理 flush 序号；全部经 save-image 真实重启验证 applied
     * 数量、无重放、ledger remaining、exact root tuple 与 cut 序列（存盘次数）。
     * quarantine / first+duplicate ACK / successor supersession 三切面由
     * testRewardClaimRootResultKindsAndQuarantine 与
     * testRewardClaimRootTombstoneSuccessorAndCompatibility 承载（同样真实重启），
     * ACK +1 / duplicate +0 的存盘计数由 testRewardRootSaveCountRegressionGate 锁定。
     */
    private static function testRewardClaimRootFaultCutsAndRestartRecovery():Void {
        // 1. before_root_admission_flush：root 从未 admitted，资产与批次零变化。
        var admFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        installSemanticFault("root_admission", "false", 0, 1);
        var admFirst:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(admFixture, "fault.admission", false, ""));
        var admRestarted:Boolean = restartFromRewardPersistedSave();
        var admRecovered:Object = queryRewardRoot("fault.admission", "");
        check(admFixture.success && !admFirst.success
                && admFirst.error == "commit_pending"
                && admFirst.rootStatus == "not_started"
                && admFirst.resultKind == "none"
                && admFirst.snapshots.length == 0
                && admRestarted && admRecovered.success
                && admRecovered.rootStatus == "not_started"
                && admRecovered.resultKind == "none"
                && Number(admRecovered.appliedCount) == 0
                && rewardBackpackQuantity(STACK) == 0
                && RewardInboxService.inboxSummary().remainingCount == 1
                && cutSequenceEquals(["root_admission:fail"]),
            "fault-cut admission false:root 未 admitted，restart 后仍 not_started 且批次无损");

        // 2. after_destination_before_source（destination write 失败）：pending
        //    无投影，restart 后 applyOrReconcile 恰好补一次。
        var dstFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        LootClaimCommitCoordinator.testOnlyFailNext(
            "ordinary_destination_write", "false", 1);
        var dstFirst:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(dstFixture, "fault.destination", false, ""));
        var dstRestarted:Boolean = restartFromRewardPersistedSave();
        var dstRecovered:Object = queryRewardRoot("fault.destination", "");
        var dstDuplicate:Object = queryRewardRoot("fault.destination", "");
        check(dstFixture.success && !dstFirst.success
                && dstFirst.rootStatus == "pending"
                && dstFirst.resultKind == "in_progress"
                && dstFirst.snapshots.length == 0
                && dstRestarted && dstRecovered.success
                && dstRecovered.rootStatus == "committed"
                && dstRecovered.resultKind == "all_applied"
                && Number(dstRecovered.appliedCount) == 1
                && dstRecovered.result.remainingEntryIds.length == 0
                && exactRootTupleEquals(dstRecovered, dstDuplicate)
                && rewardBackpackQuantity(STACK) == 1
                && RewardInboxService.inboxSummary().remainingCount == 0,
            "fault-cut destination write:restart 后 exact query 恰好补一次且不重放");

        // 3. after_destination_before_source（source write 失败）：同上切面。
        var srcFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        LootClaimCommitCoordinator.testOnlyFailNext(
            "ordinary_source_write", "false", 1);
        var srcFirst:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(srcFixture, "fault.source", false, ""));
        var srcRestarted:Boolean = restartFromRewardPersistedSave();
        var srcRecovered:Object = queryRewardRoot("fault.source", "");
        check(srcFixture.success && !srcFirst.success
                && srcFirst.rootStatus == "pending"
                && srcFirst.snapshots.length == 0
                && srcRestarted && srcRecovered.success
                && srcRecovered.rootStatus == "committed"
                && srcRecovered.resultKind == "all_applied"
                && Number(srcRecovered.appliedCount) == 1
                && rewardBackpackQuantity(STACK) == 1
                && RewardInboxService.inboxSummary().remainingCount == 0,
            "fault-cut source write:restart 后 exact query 恰好补一次且不重放");

        // 4. after_effect_before_bridge_flush（false）：效果已在内存收敛但响应
        //    绝不携带投影；restart 恰好续跑两个 child。
        var brgFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}, {itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        installSemanticFault("child_bridge", "false", 0, 1);
        var brgFirst:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(brgFixture, "fault.bridge", true, ""));
        var brgBackpackAfterFirst:Number = rewardBackpackQuantity(STACK);
        var brgRestarted:Boolean = restartFromRewardPersistedSave();
        var brgRecovered:Object = queryRewardRoot("fault.bridge", "");
        check(brgFixture.success && !brgFirst.success
                && brgFirst.error == "commit_pending"
                && brgFirst.rootStatus == "pending"
                && brgFirst.resultKind == "in_progress"
                && brgFirst.snapshots.length == 0
                && String(brgFirst.closeLease) == ""
                && brgFirst.result.appliedEntryIds.length == 0
                && brgBackpackAfterFirst == 1
                && brgRestarted && brgRecovered.success
                && brgRecovered.rootStatus == "committed"
                && brgRecovered.resultKind == "all_applied"
                && Number(brgRecovered.appliedCount) == 2
                && brgRecovered.result.appliedEntryIds.length == 2
                && brgRecovered.result.remainingEntryIds.length == 0
                && rewardBackpackQuantity(STACK) == 2
                && RewardInboxService.inboxSummary().remainingCount == 0
                && cutSequenceEquals(["root_admission:ok", "child_bridge:fail",
                    "child_bridge:ok", "terminal:ok"]),
            "fault-cut effect 后 bridge false:pending 无投影，restart 恰好续跑两 child");

        // 5. 中间 bridge pending（N=3 第二桥）：durable 前缀只有 child0，
        //    restart 后 child1/child2 恰好各补一次。
        var midFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}, {itemName:STACK, quantity:1},
                {itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        installSemanticFault("child_bridge", "pending", 1, 1);
        var midFirst:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(midFixture, "fault.bridge.mid", true, ""));
        var midRestarted:Boolean = restartFromRewardPersistedSave();
        var midRecovered:Object = queryRewardRoot("fault.bridge.mid", "");
        check(midFixture.success && !midFirst.success
                && midFirst.rootStatus == "pending"
                && midFirst.resultKind == "in_progress"
                && midFirst.snapshots.length == 0
                && midFirst.result.appliedEntryIds.length == 1
                && midRestarted && midRecovered.success
                && midRecovered.rootStatus == "committed"
                && midRecovered.resultKind == "all_applied"
                && Number(midRecovered.appliedCount) == 3
                && rewardBackpackQuantity(STACK) == 3
                && RewardInboxService.inboxSummary().remainingCount == 0
                && cutSequenceEquals(["root_admission:ok", "child_bridge:ok",
                    "child_bridge:fail", "child_bridge:ok", "terminal:ok"]),
            "fault-cut 中间 bridge pending:durable 前缀精确到 child0，restart 续跑不重放");

        // 6. after_last_effect_before_terminal_flush（throw）：末 child 与 terminal
        //    同 cut，失败后 restart 只补 terminal。
        var thrFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}, {itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        installSemanticFault("terminal", "throw", 0, 1);
        var thrFirst:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(thrFixture, "fault.terminal.throw", true, ""));
        var thrRestarted:Boolean = restartFromRewardPersistedSave();
        var thrRecovered:Object = queryRewardRoot("fault.terminal.throw", "");
        check(thrFixture.success && !thrFirst.success
                && thrFirst.error == "commit_pending"
                && thrFirst.rootStatus == "pending"
                && thrFirst.snapshots.length == 0
                && thrRestarted && thrRecovered.success
                && thrRecovered.rootStatus == "committed"
                && thrRecovered.resultKind == "all_applied"
                && Number(thrRecovered.appliedCount) == 2
                && rewardBackpackQuantity(STACK) == 2
                && cutSequenceEquals(["root_admission:ok", "child_bridge:ok",
                    "terminal:fail", "terminal:ok"]),
            "fault-cut 末 child terminal throw:restart 只补 terminal 一次落盘");

        // 7. after_last_effect_before_terminal_flush（false，N=1）。
        var tflFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        installSemanticFault("terminal", "false", 0, 1);
        var tflFirst:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(tflFixture, "fault.terminal.false", false, ""));
        var tflRestarted:Boolean = restartFromRewardPersistedSave();
        var tflRecovered:Object = queryRewardRoot("fault.terminal.false", "");
        check(tflFixture.success && !tflFirst.success
                && tflFirst.error == "commit_pending"
                && tflFirst.rootStatus == "pending"
                && tflFirst.snapshots.length == 0
                && tflRestarted && tflRecovered.success
                && tflRecovered.rootStatus == "committed"
                && tflRecovered.resultKind == "all_applied"
                && Number(tflRecovered.appliedCount) == 1
                && rewardBackpackQuantity(STACK) == 1
                && cutSequenceEquals(["root_admission:ok", "terminal:fail",
                    "terminal:ok"]),
            "fault-cut terminal false(N=1):restart 只补 terminal 一次落盘");

        // 8. after_terminal_flush_before_response：terminal 已 durable 但响应丢失，
        //    restart 后 exact query 只读 tombstone，零重放零新增存盘。
        var lossFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        var lossFirst:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(lossFixture, "fault.response.loss", false, ""));
        var lossRestarted:Boolean = restartFromRewardPersistedSave();
        var lossRecovered:Object = queryRewardRoot("fault.response.loss", "");
        check(lossFixture.success && lossFirst.success
                && lossFirst.rootStatus == "committed"
                && lossRestarted && lossRecovered.success
                && lossRecovered.rootStatus == "committed"
                && lossRecovered.resultKind == "all_applied"
                && Number(lossRecovered.appliedCount) == 1
                && exactRootTupleEquals(lossFirst, lossRecovered)
                && rewardBackpackQuantity(STACK) == 1
                && RewardInboxService.inboxSummary().remainingCount == 0
                && cutSequenceEquals(["root_admission:ok", "terminal:ok"]),
            "fault-cut terminal durable 后响应丢失:restart exact query 不重放不增存盘");

        // 9. duplicate write：同参数重复 claim 命中 terminal fingerprint，
        //    返回 exact tombstone，+0 存盘 +0 资产。
        var dupFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        var dupFirst:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(dupFixture, "fault.duplicate", false, ""));
        var dupAgain:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(dupFixture, "fault.duplicate", false, ""));
        check(dupFixture.success && dupFirst.success && dupAgain.success
                && dupAgain.rootStatus == "committed"
                && dupAgain.resultKind == "all_applied"
                && exactRootTupleEquals(dupFirst, dupAgain)
                && rewardBackpackQuantity(STACK) == 1
                && RewardInboxService.inboxSummary().remainingCount == 0
                && cutSequenceEquals(["root_admission:ok", "terminal:ok"]),
            "fault-cut duplicate write:重复 claim 只读 tombstone，不重放不增存盘");

        // 10. capacity partial + terminal false：受阻 remainder 跨 fault 精确保留，
        //     restart 后 partial_applied 不丢 blocked 也不多领。
        var capFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}, {itemName:EQUIPMENT, quantity:1}], 49);
        installRewardPersistedSaveHarness(-1, "");
        installSemanticFault("terminal", "false", 0, 1);
        var capFirst:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(capFixture, "fault.capacity.partial", true, ""));
        var capRestarted:Boolean = restartFromRewardPersistedSave();
        var capRecovered:Object = queryRewardRoot("fault.capacity.partial", "");
        check(capFixture.success && !capFirst.success
                && capFirst.rootStatus == "pending"
                && capFirst.snapshots.length == 0
                && capRestarted && capRecovered.success
                && capRecovered.rootStatus == "committed"
                && capRecovered.resultKind == "partial_applied"
                && Number(capRecovered.appliedCount) == 1
                && capRecovered.result.appliedEntryIds.length == 1
                && capRecovered.result.blockedEntries.length == 1
                && capRecovered.result.remainingEntryIds.length == 1
                && rewardBackpackQuantity(STACK) == 1
                && RewardInboxService.inboxSummary().remainingCount == 1
                && cutSequenceEquals(["root_admission:ok", "child_bridge:ok",
                    "terminal:fail", "terminal:ok"]),
            "fault-cut capacity partial:受阻 remainder 跨 terminal fault 精确保留");
    }

    private static function testRewardClaimRootResultKindsAndQuarantine():Void {
        var partialFixture:Object = makeRewardRootFixture([
            {itemName:EQUIPMENT, quantity:1},
            {itemName:EQUIPMENT, quantity:1}], 49);
        installRewardPersistedSaveHarness(-1, "");
        var partial:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(partialFixture, "reward.kind.partial", true, ""));
        check(partialFixture.success && partial.success
                && partial.rootStatus == "committed"
                && partial.resultKind == "partial_applied"
                && partial.appliedCount == 1
                && partial.result.appliedEntryIds.length == 1
                && partial.result.blockedEntries.length == 1
                && partial.result.remainingEntryIds.length == 1,
            "Reward root partial_applied 精确区分已落地与容量受阻 child");

        var capacityFixture:Object = makeRewardRootFixture(
            [{itemName:EQUIPMENT, quantity:1}], 50);
        installRewardPersistedSaveHarness(-1, "");
        var noEffect:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(capacityFixture, "reward.kind.no-effect", false, ""));
        check(capacityFixture.success && !noEffect.success
                && noEffect.rootStatus == "terminal_failure"
                && noEffect.resultKind == "no_effect_capacity"
                && noEffect.appliedCount == 0
                && noEffect.result.blockedEntries.length == 1
                && noEffect.result.remainingEntryIds.length == 1,
            "Reward root no_effect_capacity durable 化零资产容量结果");

        var failedFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        _root.物品栏.背包.add(0,
            stack(STACK, 9007199254740991, 42001));
        installRewardPersistedSaveHarness(-1, "");
        var failed:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(failedFixture, "reward.kind.failed", false, ""));
        check(failedFixture.success && !failed.success
                && failed.rootStatus == "terminal_failure"
                && failed.resultKind == "failed"
                && failed.appliedCount == 0
                && failed.error == "quantity_overflow"
                && rewardBackpackQuantity(STACK) == 9007199254740991,
            "Reward root failed 在 durable admission 后保留 exact 非容量错误");

        var partialFailedFixture:Object = makeRewardRootFixture([
            {itemName:EQUIPMENT, quantity:1},
            {itemName:STACK, quantity:1}], 0);
        _root.物品栏.背包.add(0,
            stack(STACK, 9007199254740991, 42002));
        installRewardPersistedSaveHarness(-1, "");
        var partialFailed:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(partialFailedFixture,
                "reward.kind.partial-failed", true, ""));
        check(partialFailedFixture.success && !partialFailed.success
                && partialFailed.rootStatus == "terminal_failure"
                && partialFailed.resultKind == "partial_failed"
                && partialFailed.appliedCount == 1
                && partialFailed.result.appliedEntryIds.length == 1
                && partialFailed.result.remainingEntryIds.length == 1
                && rewardBackpackQuantity(EQUIPMENT) == 1,
            "Reward root partial_failed 不把已应用 child 回滚或伪装为全失败");

        var quarantineFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        LootClaimCommitCoordinator.testOnlyFailNext(
            "ordinary_destination_write", "false", 1);
        var quarantineRootId:String = "reward.kind.quarantined";
        var pending:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(quarantineFixture, quarantineRootId, false, ""));
        var conflictWritten:Boolean = mutatePersistedBackpackConflict();
        var quarantineRestarted:Boolean = restartFromRewardPersistedSave();
        var quarantined:Object = queryRewardRoot(quarantineRootId, "");
        check(quarantineFixture.success && pending.rootStatus == "pending"
                && conflictWritten && quarantineRestarted && quarantined.success
                && quarantined.rootOperationId == quarantineRootId
                && quarantined.rootStatus == "quarantined"
                && quarantined.resultKind == "quarantined"
                && quarantined.appliedCount == 0
                && quarantined.error == "destination_rebind_conflict",
            "Reward root third-state destination 只隔离 root，绝不猜测提交或回滚");
    }

    private static function testRewardClaimRootAssetKinds():Void {
        var emptyFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:2}], 0);
        installRewardPersistedSaveHarness(-1, "");
        var empty:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(emptyFixture, "reward.asset.empty", false, ""));
        check(empty.rootStatus == "committed" && empty.resultKind == "all_applied"
                && rewardBackpackQuantity(STACK) == 2,
            "Reward root ordinary empty-slot descriptor 精确落地");

        var mergeFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:2}], 0);
        _root.物品栏.背包.add(0, stack(STACK, 5, 43001));
        installRewardPersistedSaveHarness(-1, "");
        var merged:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(mergeFixture, "reward.asset.merge", false, ""));
        check(merged.rootStatus == "committed" && merged.resultKind == "all_applied"
                && rewardBackpackQuantity(STACK) == 7,
            "Reward root ordinary merge descriptor 绑定 exact before/after");

        var materialFixture:Object = makeRewardRootFixture(
            [{itemName:MATERIAL, quantity:3}], 0);
        installRewardPersistedSaveHarness(-1, "");
        var material:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(materialFixture, "reward.asset.material", false, ""));
        check(material.rootStatus == "committed" && material.resultKind == "all_applied"
                && _root.收集品栏.材料.getValue(MATERIAL) == 3,
            "Reward root material descriptor 使用 collection exact delta");

        var informationFixture:Object = makeRewardRootFixture(
            [{itemName:INFORMATION, quantity:2}], 0);
        installRewardPersistedSaveHarness(-1, "");
        var information:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(informationFixture,
                "reward.asset.information", false, ""));
        check(information.rootStatus == "committed"
                && information.resultKind == "all_applied"
                && _root.收集品栏.情报.getValue(INFORMATION) == 2,
            "Reward root information descriptor 保持上限检查与 exact delta");

        var drugFixture:Object = makeRewardRootFixture(
            [{itemName:ANTIBIOTIC, quantity:4}], 0);
        var affinity:Object = DrugSlotAffinityService.normalizeSavedFeature(
            null, {}, function(itemKey:String):Boolean {
                return itemKey == ANTIBIOTIC;
            });
        affinity.feature.slots[4] = {
            itemKey:ANTIBIOTIC, lastDepletedSequence:7
        };
        affinity.feature.nextDepletedSequence = 8;
        _root._saveExt.drugLoadout = affinity.feature;
        installRewardPersistedSaveHarness(-1, "");
        var drug:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(drugFixture, "reward.asset.drug", false, ""));
        var drugItem:Object = _root.物品栏.药剂栏.getItem("4");
        check(drug.rootStatus == "committed" && drug.resultKind == "all_applied"
                && drugItem != null && drugItem.name == ANTIBIOTIC
                && drugItem.value == 4
                && _root._saveExt.drugLoadout.slots[4].itemKey == ANTIBIOTIC
                && _root._saveExt.drugLoadout.slots[4].lastDepletedSequence == 0,
            "Reward root drug descriptor 同步持久化 affinity before/after");
    }

    private static function testRewardClaimRootTombstoneSuccessorAndCompatibility():Void {
        var firstFixture:Object = makeRewardRootFixture(
            [{itemName:STACK, quantity:1}], 0);
        installRewardPersistedSaveHarness(-1, "");
        var firstId:String = "reward.successor.first";
        var first:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(firstFixture, firstId, false, ""));
        var appended:Object = RewardInboxService.appendRewardBatch(
            "测试礼包", "reward.successor.append",
            [{itemName:STACK, quantity:2}]);
        captureRewardPersistedSaveForTest();
        RewardInboxService.resetSession();
        var secondFixture:Object = materializeCurrentRewardFixture();
        var secondId:String = "reward.successor.second";
        var secondRequest:Object = rewardRootClaimParams(
            secondFixture, secondId, false, firstId);
        var second:Object = LootContainerService.execute("claim", secondRequest);
        var successorRestarted:Boolean = restartFromRewardPersistedSave();
        var recoveredSecond:Object = queryRewardRoot(secondId, "");
        var expiredFirst:Object = queryRewardRoot(firstId, "");
        check(first.rootStatus == "committed" && appended.success
                && secondFixture.success && second.rootStatus == "committed"
                && successorRestarted
                && recoveredSecond.rootStatus == "committed"
                && recoveredSecond.appliedCount == 1
                && !expiredFirst.success
                && expiredFirst.rootOperationId == firstId
                && expiredFirst.rootStatus == "not_started"
                && expiredFirst.error == "operation_expired"
                && rewardBackpackQuantity(STACK) == 3,
            "successor 以 predecessor 原子 supersede 旧 tombstone，response loss 后可 exact query");

        var beforeAck:Object = ObjectUtil.clone(
            _root._saveExt.rewardInbox.claimRootTerminal);
        var ackAuthority:Object = RewardInboxService.materializeAuthority();
        var ackRequest:Object = {v:2, sourceKind:"reward_inbox",
            chestSessionId:ackAuthority.chestSessionId,
            lootContainerId:ackAuthority.lootContainerId,
            containerEpoch:ackAuthority.containerEpoch,
            rootOperationId:secondId,
            acknowledgeTerminalRootOperationId:secondId};
        var ack:Object = LootContainerService.execute("query", ackRequest);
        var duplicateRequest:Object = ObjectUtil.clone(ackRequest);
        delete duplicateRequest.acknowledgeTerminalRootOperationId;
        var duplicateAfterAck:Object = LootContainerService.execute(
            "query", duplicateRequest);
        var terminalAfterAck:Object = _root._saveExt.rewardInbox.claimRootTerminal;
        check(ack.success && ack.rootStatus == "committed"
                && duplicateAfterAck.rootStatus == "committed"
                && exactRootTupleEquals(ack, duplicateAfterAck)
                && terminalAfterAck.discoveryAcknowledged === true
                && beforeAck.discoveryAcknowledged === false
                && terminalAfterAck.rootOperationId == beforeAck.rootOperationId
                && ObjectUtil.deepEquals(terminalAfterAck.result, beforeAck.result)
                && terminalAfterAck.appliedCount == beforeAck.appliedCount,
            "terminal acknowledgement 只推进 discovery bit，丢响应也不改变 exact result");

        var ackRestarted:Boolean = restartFromRewardPersistedSave();
        var acknowledgedSummary:Object = RewardInboxService.inboxSummary();
        var persistedTerminal:Object = _root._saveExt.rewardInbox.claimRootTerminal;
        check(ackRestarted && acknowledgedSummary.remainingCount == 0
                && acknowledgedSummary.recoveryRequired === false
                && acknowledgedSummary.recoverableRootOperationId == secondId
                && persistedTerminal != null
                && persistedTerminal.rootOperationId == secondId
                && persistedTerminal.discoveryAcknowledged === true,
            "ack 后 rewardReady 可回落，但 restart 不清除 terminal tombstone");

        var pendingAppend:Object = RewardInboxService.appendRewardBatch(
            "测试礼包", "reward.compat.append",
            [{itemName:STACK, quantity:1}]);
        captureRewardPersistedSaveForTest();
        RewardInboxService.resetSession();
        var compatibilityFixture:Object = materializeCurrentRewardFixture();
        RewardInboxService.CLAIM_ROOT_ADMISSION_ENABLED = false;
        var disabled:Object = LootContainerService.execute("claim",
            rewardRootClaimParams(compatibilityFixture,
                "reward.compat.disabled", false, secondId));
        var retained:Object = queryRewardRoot(secondId, "");
        RewardInboxService.CLAIM_ROOT_ADMISSION_ENABLED = true;
        check(pendingAppend.success && compatibilityFixture.success
                && !disabled.success
                && disabled.rootStatus == "not_started"
                && disabled.resultKind == "none"
                && disabled.error == "root_admission_disabled"
                && retained.success && retained.rootOperationId == secondId
                && retained.rootStatus == "committed"
                && _root._saveExt.rewardInbox.claimRootTerminal.rootOperationId == secondId
                && RewardInboxService.inboxSummary().remainingCount == 1,
            "A-compat-disabled 拒绝新 admission，同时保留 discovery、tombstone 与 exact query reader");
    }

    private static function testRewardClaimRootNormalizerQuarantine():Void {
        var opaqueFuture:Object = {claimRootSchemaVersion:2,
            rootOperationId:"reward.opaque.future", opaqueMarker:"keep-exact"};
        var futureNestedSave:Object = {inventory:{装备栏:{}}, ext:{
            unrelatedState:{kept:true}, rewardInbox:{v:1, sequence:0,
                authorityRevision:1, batches:[], receipts:[], migrations:[],
                supplyKeys:[], activeClaimRoot:opaqueFuture,
                claimRootTerminal:null}}};
        var futureNested:Object = RewardInboxService.normalizeSaveData(
            futureNestedSave);
        check(futureNested.ok && futureNested.quarantined === true
                && futureNested.diagnostic == "malformed_active_claim_root"
                && futureNestedSave.ext.rewardInbox.activeClaimRoot === opaqueFuture
                && opaqueFuture.claimRootSchemaVersion == 2
                && opaqueFuture.opaqueMarker == "keep-exact"
                && futureNestedSave.ext.unrelatedState.kept === true,
            "v1 nested future root 原样保留并只 quarantine Reward lane");

        var malformedTerminal:Object = {opaqueMarker:"malformed-terminal"};
        var malformedSave:Object = {inventory:{装备栏:{}}, ext:{rewardInbox:{
            v:1, sequence:0, authorityRevision:1, batches:[], receipts:[],
            migrations:[], supplyKeys:[], activeClaimRoot:null,
            claimRootTerminal:malformedTerminal}}};
        var malformed:Object = RewardInboxService.normalizeSaveData(malformedSave);
        var topFutureSave:Object = {inventory:{装备栏:{}}, ext:{
            rewardInbox:{v:3}, unrelatedState:{kept:true}}};
        var topFuture:Object = RewardInboxService.normalizeSaveData(topFutureSave);
        check(malformed.ok && malformed.quarantined === true
                && malformedSave.ext.rewardInbox.claimRootTerminal === malformedTerminal
                && malformedTerminal.opaqueMarker == "malformed-terminal"
                && !topFuture.ok && topFuture.error == "future_reward_inbox"
                && topFutureSave.ext.unrelatedState.kept === true,
            "malformed nested root opaque 隔离，顶层未来 Reward 版本仍拒绝整档");
    }

    private static function testItemUseConsumeReceiptFailureRestoresBackpack():Void {
        resetWorld();
        ManualCooldownService.resetForTests();
        var published:Array = [];
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(
            function(receipt:Object):Void { published.push(receipt); });
        var drug:BaseItem = stack(ANTIBIOTIC, 3, 61001);
        _root.物品栏.背包.add(2, drug);
        var usedDrugs:Array = [];
        _root.使用药剂 = function(itemName:String):Void { usedDrugs.push(itemName); };
        _root.吃药冷却时间 = 1500;
        _root.控制目标 = "S1服药玩家";
        _root.gameworld["S1服药玩家"] = {_name:"S1服药玩家", hp:80};
        ItemUseService.setContextValidator(function(panelInstanceId:String,
                                                    generation:Number):Object {
            return {success:true};
        });
        // malformed activeClaimRoot 只 quarantine Reward lane：consume 权威写全部
        // 成功，只有 recordReceipt 被拒，正是账实分叉的故障窗口。
        _root._saveExt.rewardInbox = {v:1, sequence:0, authorityRevision:1,
            batches:[], receipts:[], migrations:[], supplyKeys:[],
            activeClaimRoot:{claimRootSchemaVersion:2,
                rootOperationId:"reward.quarantined.fixture", opaqueMarker:"keep-exact"},
            claimRootTerminal:null};
        var leaseSnapshot:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
        var rejected:Object = ItemUseService.execute("consume", {
            task:"cmd", action:"itemUseConsume", callId:1, v:1,
            operationId:"itemuse.receipt-failure.1",
            panelInstanceId:"panel.itemuse", sessionGeneration:1,
            source:{physicalSlot:2,
                slotLease:String(leaseSnapshot.slots[2].slotLease),
                itemName:ANTIBIOTIC,
                backpackVersion:Number(leaseSnapshot.containerVersion)}});
        check(!rejected.success && rejected.error == "commit_pending"
                && RewardInboxService.lookupReceipt("itemuse.receipt-failure.1") == null
                && usedDrugs.length == 1 && usedDrugs[0] == ANTIBIOTIC,
            "consume receipt 落地失败返回 commit_pending、不写 receipt，药效按无逆操作惯例保持已发生");
        var restored:Object = _root.物品栏.背包.getItem("2");
        check(restored != null && Number(restored.value) == 3
                && _root.物品栏.背包.size() == 1,
            "consume receipt 失败按 exact snapshot 恢复被消耗药剂的数量与槽位");
        check(ManualCooldownService.isReady(ManualCooldownService.drugKey(0))
                && _root.存档系统.dirtyMark === false,
            "consume receipt 失败复位被选中 lane 冷却并还原 dirtyMark");
        check(published.length == 2
                && String(published[0].effects[0].name) == ANTIBIOTIC
                && String(published[0].effects[0].direction) == "loss"
                && Number(published[0].effects[0].count) == 1
                && String(published[1].effects[0].name) == ANTIBIOTIC
                && String(published[1].effects[0].direction) == "gain"
                && Number(published[1].effects[0].count) == 1,
            "consume receipt 失败补一笔对冲 gain 冲平已播报 loss，资产流水净零");

        // 恢复后换健康 lane 用新 operationId 重试：只再真实扣一次药。
        _root._saveExt.rewardInbox = null;
        var retrySnapshot:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
        var retryParams:Object = {
            task:"cmd", action:"itemUseConsume", callId:2, v:1,
            operationId:"itemuse.receipt-failure.2",
            panelInstanceId:"panel.itemuse", sessionGeneration:1,
            source:{physicalSlot:2,
                slotLease:String(retrySnapshot.slots[2].slotLease),
                itemName:ANTIBIOTIC,
                backpackVersion:Number(retrySnapshot.containerVersion)}};
        var retried:Object = ItemUseService.execute("consume", retryParams);
        var retriedItem:Object = _root.物品栏.背包.getItem("2");
        var replayed:Object = ItemUseService.execute("consume", retryParams);
        check(retried.success && Number(retried.remaining) == 2
                && retriedItem != null && Number(retriedItem.value) == 2
                && usedDrugs.length == 2
                && replayed.success && Number(replayed.remaining) == 2
                && Number(_root.物品栏.背包.getItem("2").value) == 2,
            "consume 恢复后以新 operationId 重试只再真实扣一次药，receipt 重放不再扣，无账实分叉");
        ItemUseService.setContextValidator(null);
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(null);
        ManualCooldownService.resetForTests();
        delete _root.使用药剂;
        delete _root.控制目标;
        delete _root.吃药冷却时间;
    }

    /** openMany 专项：固定槽位 20 的测试礼包世界与 exact envelope 构造。 */
    private static function installGiftPack(recipe:Object, quantity:Number):Void {
        resetWorld();
        ItemUtil.itemDataDict[PACK] = {name:PACK, displayname:PACK, icon:PACK,
            type:"消耗品", use:"礼包", price:10, description:"openMany",
            data:{level:1, rewardPack:recipe}};
        _root.物品栏.背包.add(20, BaseItem.create(PACK, quantity, 71001));
        ItemUseService.setContextValidator(function(panelInstanceId:String,
                                                    generation:Number):Object {
            return {success:true, error:""};
        });
        // 先物化 Reward feature，后续 receipts.length 读取才是数字而非 undefined
        RewardInboxService.ensureFeature();
    }

    private static function giftOpenManyParams(operationId:String, count:Number):Object {
        var snap:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
        return {task:"cmd", action:"itemUseOpenMany", callId:1, v:1,
            operationId:operationId, panelInstanceId:"panel.openmany",
            sessionGeneration:1,
            source:{physicalSlot:20, slotLease:String(snap.slots[20].slotLease),
                itemName:PACK, backpackVersion:Number(snap.containerVersion)},
            count:count};
    }

    private static function giftOpenParams(operationId:String):Object {
        var snap:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
        return {task:"cmd", action:"itemUseOpen", callId:1, v:1,
            operationId:operationId, panelInstanceId:"panel.openmany",
            sessionGeneration:1,
            source:{physicalSlot:20, slotLease:String(snap.slots[20].slotLease),
                itemName:PACK, backpackVersion:Number(snap.containerVersion)}};
    }

    private static function giftQueryParams(operationId:String):Object {
        return {task:"cmd", action:"itemUseQuery", callId:1, v:1,
            operationId:operationId, panelInstanceId:"panel.openmany",
            sessionGeneration:1};
    }

    private static function rewardBatchById(batchId:String):Object {
        var batches:Array = _root._saveExt.rewardInbox.batches;
        for (var i:Number = 0; i < batches.length; i++) {
            if (String(batches[i].batchId) == batchId) return batches[i];
        }
        return null;
    }

    private static function packagesExact(left:Array, right:Array):Boolean {
        if (left == null || right == null || left.length != right.length) return false;
        for (var i:Number = 0; i < left.length; i++) {
            if (Number(left[i].ordinal) != Number(right[i].ordinal)
                    || String(left[i].batchId) != String(right[i].batchId)
                    || Number(left[i].entryCount) != Number(right[i].entryCount)) return false;
        }
        return true;
    }

    private static function batchEntriesSignature(batch:Object):String {
        if (batch == null || !(batch.entries instanceof Array)) return "";
        var parts:Array = [];
        for (var i:Number = 0; i < batch.entries.length; i++) {
            parts.push(String(batch.entries[i].itemName)
                + "#" + Number(batch.entries[i].quantity));
        }
        return parts.join(",");
    }

    private static function cleanupGiftContext():Void {
        ItemUseService.setContextValidator(null);
        ItemUseService.setRandomValuesForTests(null);
        ItemUseService.setOpenManyFaultForTests("", -1);
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(null);
    }

    private static function fixedGiftRecipe():Object {
        return {mode:"fixed", entries:{entry:{itemName:STACK,
            quantityMin:1, quantityMax:1}}};
    }

    /** §7.3.1/2/3：open 基线 fence、K=2 fresh/replay/conflict、query 投影。 */
    private static function testItemUseOpenManyFreshCommitReplayAndConflict():Void {
        installGiftPack(fixedGiftRecipe(), 5);
        installRewardPersistedSaveHarness(-1, "");
        var openSaves0:Number = Number(_root.__lootSaveCalls);
        var single:Object = ItemUseService.execute("open",
            giftOpenParams("openmany.gate.single"));
        check(single.success && single.replayed == undefined
                && Number(_root.__lootSaveCalls) - openSaves0 == 1
                && rewardBackpackQuantity(PACK) == 4,
            "openMany 门：既有 open 仍恰好 1 fence 且不携带 replayed 键");

        var saves1:Number = Number(_root.__lootSaveCalls);
        var receipts1:Number = _root._saveExt.rewardInbox.receipts.length;
        var k2Params:Object = giftOpenManyParams("openmany.gate.k2", 2);
        var fresh:Object = ItemUseService.execute("openMany", k2Params);
        check(fresh.success && fresh.replayed === false
                && Number(fresh.requestedCount) == 2 && Number(fresh.consumed) == 2
                && Number(fresh.remaining) == 2
                && fresh.packages.length == 2
                && Number(fresh.packages[0].ordinal) == 0
                && Number(fresh.packages[1].ordinal) == 1
                && String(fresh.packages[0].batchId).length > 0
                && String(fresh.packages[1].batchId).length > 0
                && String(fresh.packages[0].batchId) != String(fresh.packages[1].batchId)
                && Number(fresh.packages[0].entryCount) == 1
                && Number(fresh.packages[1].entryCount) == 0
                && Number(_root.__lootSaveCalls) - saves1 == 1
                && _root._saveExt.rewardInbox.receipts.length == receipts1 + 1
                && rewardBackpackQuantity(PACK) == 2
                && RewardInboxService.inboxSummary().remainingCount == 2,
            "openMany 门：K=2 fresh 恰好 1 fence、1 receipt、2 descriptors、背包恰扣 2");

        var saves2:Number = Number(_root.__lootSaveCalls);
        var replay:Object = ItemUseService.execute("openMany", k2Params);
        check(replay.success && replay.replayed === true
                && Number(replay.requestedCount) == 2 && Number(replay.consumed) == 2
                && Number(replay.remaining) == 2
                && packagesExact(replay.packages, fresh.packages)
                && Number(_root.__lootSaveCalls) == saves2
                && rewardBackpackQuantity(PACK) == 2,
            "openMany 门：exact replay 0 fence 0 扣包且 packages 与首次 exact 相同");

        var saves3:Number = Number(_root.__lootSaveCalls);
        var countOnlyParams:Object = ObjectUtil.clone(k2Params);
        countOnlyParams.count = 3;
        var conflictedCount:Object = ItemUseService.execute("openMany",
            countOnlyParams);
        var conflictedSource:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.gate.k2", 2));
        var kindClashOpen:Object = ItemUseService.execute("open",
            giftOpenParams("openmany.gate.k2"));
        var kindClashMany:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.gate.single", 2));
        check(!conflictedCount.success
                && conflictedCount.error == "operation_conflict"
                && !conflictedSource.success
                && conflictedSource.error == "operation_conflict"
                && !kindClashOpen.success && kindClashOpen.error == "operation_conflict"
                && !kindClashMany.success && kindClashMany.error == "operation_conflict"
                && Number(_root.__lootSaveCalls) == saves3
                && rewardBackpackQuantity(PACK) == 2,
            "openMany 门：同 id 不同 count/source/kind 均 operation_conflict 且 0 fence");

        var queried:Object = ItemUseService.execute("query",
            giftQueryParams("openmany.gate.k2"));
        check(queried.success && queried.found === true
                && queried.receipt.kind == "openMany"
                && queried.receipt.status == "committed"
                && Number(queried.receipt.requestedCount) == 2
                && Number(queried.receipt.consumed) == 2
                && Number(queried.receipt.remaining) == 2
                && packagesExact(queried.receipt.packages, fresh.packages)
                && queried.receipt.fingerprint == undefined
                && queried.receipt.rewardBatchId == undefined,
            "openMany 门：query/projectReceipt 投影 requestedCount/consumed/remaining/packages 且无裸拼 fingerprint");
        cleanupGiftContext();
    }

    /** §7.3.2 K=64 边界与 §7.3.6 零命中 descriptor。 */
    private static function testItemUseOpenManyBoundaryK64AndZeroHitDescriptor():Void {
        installGiftPack(fixedGiftRecipe(), 64);
        installRewardPersistedSaveHarness(-1, "");
        var saves0:Number = Number(_root.__lootSaveCalls);
        var receipts0:Number = _root._saveExt.rewardInbox.receipts.length;
        var big:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.gate.k64", 64));
        var bigOk:Boolean = big.success && big.replayed === false
            && Number(big.requestedCount) == 64 && Number(big.consumed) == 64
            && Number(big.remaining) == 0 && big.packages.length == 64
            && Number(_root.__lootSaveCalls) - saves0 == 1
            && _root._saveExt.rewardInbox.receipts.length == receipts0 + 1
            && rewardBackpackQuantity(PACK) == 0
            && RewardInboxService.inboxSummary().remainingCount == 1;
        var seen:Object = {};
        var entrySum:Number = 0;
        for (var i:Number = 0; bigOk && i < 64; i++) {
            var row:Object = big.packages[i];
            if (Number(row.ordinal) != i || String(row.batchId).length < 1
                    || seen[String(row.batchId)] === true) {
                bigOk = false;
                break;
            }
            seen[String(row.batchId)] = true;
            entrySum += Number(row.entryCount);
        }
        check(bigOk && entrySum == 1
                && rewardBatchById(String(big.packages[0].batchId)).entries[0].quantity == 64,
            "openMany 门：K=64 合并为一叠 64，仍 1 fence、64 descriptors、ordinal/batchId 唯一且恰扣 64");

        installGiftPack({mode:"independent", entries:{entry:{itemName:STACK,
            quantityMin:1, quantityMax:1, chanceNumerator:1, chanceDenominator:4}}}, 2);
        installRewardPersistedSaveHarness(-1, "");
        ItemUseService.setRandomValuesForTests([3, 0, 7]);
        var zero:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.gate.zerohit", 2));
        check(zero.success && zero.packages.length == 2
                && Number(zero.packages[0].entryCount) == 0
                && String(zero.packages[0].batchId).length > 0
                && Number(zero.packages[1].entryCount) == 1
                && rewardBatchById(String(zero.packages[0].batchId)) == null
                && rewardBatchById(String(zero.packages[1].batchId)) != null
                && RewardInboxService.inboxSummary().remainingCount == 1,
            "openMany 门：0 命中包仍记 package descriptor，Reward pending batch 可不存在且 sequence/batchId 行为锁定");
        cleanupGiftContext();
    }

    /** §7.3.4：六类拒绝全部 0 fence、0 扣包、0 receipt。 */
    private static function testItemUseOpenManyRejectionsAreZeroWrite():Void {
        installGiftPack(fixedGiftRecipe(), 3);
        installRewardPersistedSaveHarness(-1, "");
        var saves0:Number = Number(_root.__lootSaveCalls);
        var receipts0:Number = _root._saveExt.rewardInbox.receipts.length;
        var rejected0:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.reject.c0", 0));
        var rejected1:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.reject.c1", 1));
        var rejected65:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.reject.c65", 65));
        var nanParams:Object = giftOpenManyParams("openmany.reject.cnan", 2);
        nanParams.count = NaN;
        var rejectedNaN:Object = ItemUseService.execute("openMany", nanParams);
        var stringParams:Object = giftOpenManyParams("openmany.reject.cstr", 2);
        stringParams.count = "2";
        var rejectedString:Object = ItemUseService.execute("openMany", stringParams);
        var extraParams:Object = giftOpenManyParams("openmany.reject.extra", 2);
        extraParams.unexpected = true;
        var rejectedExtra:Object = ItemUseService.execute("openMany", extraParams);
        var missingParams:Object = giftOpenManyParams("openmany.reject.missing", 2);
        delete missingParams.count;
        var rejectedMissing:Object = ItemUseService.execute("openMany", missingParams);
        check(!rejected0.success && rejected0.error == "invalid_payload"
                && !rejected1.success && rejected1.error == "invalid_payload"
                && !rejected65.success && rejected65.error == "invalid_payload"
                && !rejectedNaN.success && rejectedNaN.error == "invalid_payload"
                && !rejectedString.success && rejectedString.error == "invalid_payload"
                && !rejectedExtra.success && rejectedExtra.error == "invalid_payload"
                && !rejectedMissing.success && rejectedMissing.error == "invalid_payload"
                && Number(_root.__lootSaveCalls) == saves0
                && _root._saveExt.rewardInbox.receipts.length == receipts0
                && rewardBackpackQuantity(PACK) == 3,
            "openMany 门：count 0/1/65/NaN/字符串与 extra/missing 键均 invalid_payload 零写");

        var insufficient:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.reject.insufficient", 4));
        check(!insufficient.success && insufficient.error == "insufficient_quantity"
                && Number(_root.__lootSaveCalls) == saves0
                && _root._saveExt.rewardInbox.receipts.length == receipts0
                && rewardBackpackQuantity(PACK) == 3,
            "openMany 门：source 数量<K 拒绝且零写");

        var staleParams:Object = giftOpenManyParams("openmany.reject.stale", 2);
        staleParams.source.backpackVersion = Number(staleParams.source.backpackVersion) + 1;
        var stale:Object = ItemUseService.execute("openMany", staleParams);
        check(!stale.success && stale.error == "stale_source"
                && Number(_root.__lootSaveCalls) == saves0
                && rewardBackpackQuantity(PACK) == 3,
            "openMany 门：stale source 拒绝且零写");

        _root.物品栏.背包.add(21, stack(ANTIBIOTIC, 2, 71002));
        var snapDrug:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
        var unsupported:Object = ItemUseService.execute("openMany", {
            task:"cmd", action:"itemUseOpenMany", callId:1, v:1,
            operationId:"openmany.reject.unsupported",
            panelInstanceId:"panel.openmany", sessionGeneration:1,
            source:{physicalSlot:21, slotLease:String(snapDrug.slots[21].slotLease),
                itemName:ANTIBIOTIC, backpackVersion:Number(snapDrug.containerVersion)},
            count:2});
        check(!unsupported.success && unsupported.error == "unsupported_item"
                && Number(_root.__lootSaveCalls) == saves0,
            "openMany 门：非礼包 unsupported_item 拒绝且零写");

        ItemUtil.itemDataDict[PACK].data.rewardPack = {mode:"script",
            entries:{entry:{itemName:STACK, quantityMin:1, quantityMax:1}}};
        var invalidRecipe:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.reject.recipe", 2));
        check(!invalidRecipe.success && invalidRecipe.error == "invalid_reward_pack"
                && Number(_root.__lootSaveCalls) == saves0
                && rewardBackpackQuantity(PACK) == 3,
            "openMany 门：invalid recipe 拒绝且零写");

        installGiftPack({mode:"fixed", entries:{entry:[
            {itemName:EQUIPMENT, quantityMin:1, quantityMax:1},
            {itemName:EQUIPMENT, quantityMin:1, quantityMax:1}]}}, 40);
        installRewardPersistedSaveHarness(-1, "");
        var savesFull:Number = Number(_root.__lootSaveCalls);
        var full:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.reject.full", 40));
        check(!full.success && full.error == "reward_inbox_full"
                && Number(_root.__lootSaveCalls) == savesFull
                && _root._saveExt.rewardInbox.receipts.length == 0
                && rewardBackpackQuantity(PACK) == 40,
            "openMany 门：不可合并的装备 occurrence 超 64 容量预检拒绝且零写");
        cleanupGiftContext();
    }

    /** §7.3.5：三 recipe 模式固定 RNG 下与连续 K 次 open 的 draw/ordinal/batchId 完全一致。 */
    private static function testItemUseOpenManyRecipeModesMatchSequentialOpens():Void {
        var modes:Array = [
            {name:"fixed", recipe:{mode:"fixed", entries:{entry:{itemName:STACK,
                quantityMin:1, quantityMax:2}}}, rng:[0, 1, 2]},
            {name:"independent", recipe:{mode:"independent", entries:{entry:[
                {itemName:STACK, quantityMin:1, quantityMax:2,
                    chanceNumerator:1, chanceDenominator:2},
                {itemName:ANTIBIOTIC, quantityMin:1, quantityMax:1,
                    chanceNumerator:2, chanceDenominator:3}]}},
             rng:[0, 1, 1, 0, 1, 2, 5, 3, 4]},
            {name:"chooseOne", recipe:{mode:"chooseOne", entries:{entry:[
                {itemName:STACK, quantityMin:1, quantityMax:1, weight:2},
                {itemName:ANTIBIOTIC, quantityMin:1, quantityMax:1, weight:3}]}},
             rng:[0, 9, 4, 9, 2, 9]}];
        for (var m:Number = 0; m < modes.length; m++) {
            var spec:Object = modes[m];
            installGiftPack(spec.recipe, 3);
            ItemUseService.setRandomValuesForTests(spec.rng);
            var many:Object = ItemUseService.execute("openMany",
                giftOpenManyParams("openmany.rng." + spec.name, 3));
            var manyPkgs:Array = many != null && many.success === true
                ? many.packages : [];
            var manyIds:Array = [];
            var manyTotals:Object = pendingRewardTotals();
            var useService:Object = ItemUseService;
            var manyRng:Array = useService._testRandomValues.concat();
            for (var pi:Number = 0; pi < manyPkgs.length; pi++) {
                manyIds.push(String(manyPkgs[pi].batchId));

            }
            installGiftPack(spec.recipe, 3);
            ItemUseService.setRandomValuesForTests(spec.rng);
            var openIds:Array = [];
            for (var oi:Number = 0; oi < 3; oi++) {
                var one:Object = ItemUseService.execute("open",
                    giftOpenParams("openmany.rng." + spec.name + "." + oi));
                if (one == null || one.success !== true) break;
                openIds.push(String(one.rewardBatchId));
            }
            var openTotals:Object = pendingRewardTotals();
            check(manyPkgs.length == 3 && openIds.length == 3
                    && manyIds.join("|") == openIds.join("|")
                    && ObjectUtil.deepEquals(manyTotals, openTotals)
                    && ObjectUtil.deepEquals(manyRng, useService._testRandomValues),
                "openMany 门：" + spec.name
                    + " 合并后总数量、剩余 RNG、ordinal/batchId 与连续 3 次 open 完全一致");
        }
        cleanupGiftContext();
    }

    /** §7.3.7/8：append/receipt/fence fault-cut exact restore；重试不翻倍扣包。 */
    private static function testItemUseOpenManyFaultCutsRestoreExactly():Void {
        installGiftPack(fixedGiftRecipe(), 5);
        installRewardPersistedSaveHarness(-1, "");
        var published:Array = [];
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(
            function(receipt:Object):Void { published.push(receipt); });
        RewardInboxService.ensureFeature();
        var featureSnapshot:Object = new JSON(false).parse(
            new JSON(false).stringify(_root._saveExt.rewardInbox));
        ItemUseService.setOpenManyFaultForTests("append", 1);
        var cutAppend:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.fault.append", 3));
        check(!cutAppend.success && cutAppend.error == "commit_pending"
                && rewardBackpackQuantity(PACK) == 5
                && ObjectUtil.deepEquals(_root._saveExt.rewardInbox, featureSnapshot)
                && _root.存档系统.dirtyMark === false
                && RewardInboxService.lookupReceipt("openmany.fault.append") == null
                && published.length == 0,
            "openMany 门：第 1 次 append 前注入异常，bag/feature/dirty exact restore 且 PAT frame 清空");

        ItemUseService.setOpenManyFaultForTests("receipt", -1);
        var cutReceipt:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.fault.receipt", 3));
        check(!cutReceipt.success && cutReceipt.error == "commit_pending"
                && rewardBackpackQuantity(PACK) == 5
                && ObjectUtil.deepEquals(_root._saveExt.rewardInbox, featureSnapshot)
                && _root.存档系统.dirtyMark === false
                && RewardInboxService.lookupReceipt("openmany.fault.receipt") == null
                && published.length == 0,
            "openMany 门：recordReceipt 前注入异常，bag/feature/dirty exact restore 且 PAT frame 清空");

        ItemUseService.setOpenManyFaultForTests("", -1);
        installRewardPersistedSaveHarness(1, "throw");
        var saves0:Number = Number(_root.__lootSaveCalls);
        var cutFence:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.fault.fence", 3));
        check(!cutFence.success && cutFence.error == "commit_pending"
                && Number(_root.__lootSaveCalls) - saves0 == 1
                && rewardBackpackQuantity(PACK) == 5
                && ObjectUtil.deepEquals(_root._saveExt.rewardInbox, featureSnapshot)
                && _root.存档系统.dirtyMark === false
                && RewardInboxService.lookupReceipt("openmany.fault.fence") == null
                && published.length == 0,
            "openMany 门：fence throw 领域 attempt 1、receipt 0、背包不扣、feature exact pre-state");

        installRewardPersistedSaveHarness(-1, "");
        var retryParams:Object = giftOpenManyParams("openmany.fault.fence", 3);
        var retried:Object = ItemUseService.execute("openMany", retryParams);
        var retriedReplay:Object = ItemUseService.execute("openMany", retryParams);
        check(retried.success && Number(retried.consumed) == 3
                && retried.packages.length == 3
                && rewardBackpackQuantity(PACK) == 2
                && retriedReplay.success && retriedReplay.replayed === true
                && rewardBackpackQuantity(PACK) == 2,
            "openMany 门：commit_pending 后同 operationId 重试只扣一次包（RNG 允许重新 roll，不断言结果相同）");
        cleanupGiftContext();
    }

    /** §7.3.8：fence false/pending 语义的领域 attempt 与恢复。 */
    private static function testItemUseOpenManyFenceFalsePendingRetry():Void {
        installGiftPack(fixedGiftRecipe(), 5);
        installRewardPersistedSaveHarness(1, "false");
        RewardInboxService.ensureFeature();
        var featureSnapshot:Object = new JSON(false).parse(
            new JSON(false).stringify(_root._saveExt.rewardInbox));
        var saves0:Number = Number(_root.__lootSaveCalls);
        var falseCut:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.fault.false", 3));
        check(!falseCut.success && falseCut.error == "commit_pending"
                && Number(_root.__lootSaveCalls) - saves0 == 1
                && rewardBackpackQuantity(PACK) == 5
                && ObjectUtil.deepEquals(_root._saveExt.rewardInbox, featureSnapshot)
                && RewardInboxService.lookupReceipt("openmany.fault.false") == null,
            "openMany 门：fence false 领域 attempt 1、receipt 0、背包不扣、feature exact pre-state");

        installRewardPersistedSaveHarness(1, "pending");
        var saves1:Number = Number(_root.__lootSaveCalls);
        var pendingCut:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.fault.pending", 3));
        check(!pendingCut.success && pendingCut.error == "commit_pending"
                && Number(_root.__lootSaveCalls) - saves1 == 1
                && rewardBackpackQuantity(PACK) == 5
                && ObjectUtil.deepEquals(_root._saveExt.rewardInbox, featureSnapshot)
                && RewardInboxService.lookupReceipt("openmany.fault.pending") == null,
            "openMany 门：fence pending 按非 true 处理，恢复粒度与 false 一致");

        installRewardPersistedSaveHarness(-1, "");
        var retried:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("openmany.fault.false", 3));
        check(retried.success && Number(retried.consumed) == 3
                && rewardBackpackQuantity(PACK) == 2,
            "openMany 门：fence false 后新 envelope 重试只扣一次包");
        cleanupGiftContext();
    }

    /** §7.3.9：fence 成功后响应丢失→真实 save-image restart→query 同 packages。 */
    private static function testItemUseOpenManyResponseLossRestartQuery():Void {
        installGiftPack(fixedGiftRecipe(), 4);
        installRewardPersistedSaveHarness(-1, "");
        var params:Object = giftOpenManyParams("openmany.restart.k3", 3);
        var committed:Object = ItemUseService.execute("openMany", params);
        var batchesBefore:Number = _root._saveExt.rewardInbox.batches.length;
        var restarted:Boolean = restartFromRewardPersistedSave();
        var queried:Object = ItemUseService.execute("query",
            giftQueryParams("openmany.restart.k3"));
        check(committed.success && restarted
                && queried.success && queried.found === true
                && Number(queried.receipt.requestedCount) == 3
                && Number(queried.receipt.consumed) == 3
                && Number(queried.receipt.remaining) == 1
                && packagesExact(queried.receipt.packages, committed.packages)
                && _root._saveExt.rewardInbox.batches.length == batchesBefore
                && RewardInboxService.inboxSummary().remainingCount == 1
                && pendingRewardTotals()["$" + STACK] == 3,
            "openMany 门：fence 成功后响应丢失，真实 restart 后 query 同 packages 且 batches 不重复");

        var savesR:Number = Number(_root.__lootSaveCalls);
        var replayed:Object = ItemUseService.execute("openMany", params);
        check(replayed.success && replayed.replayed === true
                && packagesExact(replayed.packages, committed.packages)
                && Number(_root.__lootSaveCalls) == savesR
                && rewardBackpackQuantity(PACK) == 1
                && _root._saveExt.rewardInbox.batches.length == batchesBefore,
            "openMany 门：restart 后 exact 重放仍 0 fence 0 扣包并返回 receipt packages");
        cleanupGiftContext();
    }

    /** §7.3.10 + §5.7：Reward receipt FIFO 128 窗口内 exact replay，窗口外 fail-closed。 */
    private static function testItemUseOpenManyReceiptRetentionWindow():Void {
        installGiftPack(fixedGiftRecipe(), 2);
        installRewardPersistedSaveHarness(-1, "");
        var params:Object = giftOpenManyParams("openmany.retention.edge", 2);
        var edge:Object = ItemUseService.execute("openMany", params);
        for (var i:Number = 0; i < 127; i++) {
            RewardInboxService.recordReceipt({
                operationId:"openmany.retention.fill." + i, kind:"open",
                status:"committed", fingerprint:"f" + i, consumed:1, remaining:0});
        }
        var inWindow:Object = ItemUseService.execute("openMany", params);
        check(edge.success && inWindow.success && inWindow.replayed === true
                && _root._saveExt.rewardInbox.receipts.length == 128
                && packagesExact(inWindow.packages, edge.packages),
            "openMany 门：窗口内第 128 条（最旧）receipt 仍 exact replay");

        RewardInboxService.recordReceipt({
            operationId:"openmany.retention.evictor", kind:"open",
            status:"committed", fingerprint:"x", consumed:1, remaining:0});
        var evictedQuery:Object = ItemUseService.execute("query",
            giftQueryParams("openmany.retention.edge"));
        var staleRetry:Object = ItemUseService.execute("openMany", params);
        check(_root._saveExt.rewardInbox.receipts.length == 128
                && RewardInboxService.lookupReceipt("openmany.retention.edge") == null
                && RewardInboxService.lookupReceipt("openmany.retention.fill.0") != null
                && evictedQuery.success && evictedQuery.found === false
                && !staleRetry.success && staleRetry.error == "stale_source"
                && rewardBackpackQuantity(PACK) == 0,
            "openMany 门：第 129 条挤出最旧 receipt 后窗口外 fail-closed（stale source），不宣称永久返回首次结果");
        cleanupGiftContext();
    }

    /** 真实序列化 save-image 跨分段重启，既有 50 项账簿仍保持 N+1。 */
    private static function testRewardRootTimeSliceRestart():Void {
        var entries:Array = [];
        for (var i:Number = 0; i < 50; i++) entries.push({itemName:STACK, quantity:1});
        var fixture:Object = makeRewardRootFixture(entries, 0);
        installRewardPersistedSaveHarness(-1, "");
        var rewardClass:Object = RewardInboxService;
        var savedClock:Function = rewardClass.advanceClock;
        var tick:Number = 0;
        rewardClass.advanceClock = function():Number { tick += 1000; return tick; };
        try {
            var rootId:String = "reward.slice.restart.50";
            var response:Object = LootContainerService.execute("claimBatch",
                rewardRootClaimParams(fixture, rootId, true, ""));
            check(response.rootStatus == "pending" && response.error == ""
                    && response.appliedCount == 1 && response.snapshots.length == 0
                    && Number(_root.__lootSaveCalls) == 2,
                "Reward 分段：一项 durable 后健康 pending，不投影资产且不增加保存");
            var restarted:Boolean = restartFromRewardPersistedSave();
            var queries:Number = 0;
            while (response.rootStatus == "pending" && queries < 55) {
                response = queryRewardRoot(rootId, "");
                queries++;
            }
            check(restarted && response.rootStatus == "committed"
                    && response.appliedCount == 50 && queries == 49
                    && rewardBackpackQuantity(STACK) == 50
                    && Number(_root.__lootSaveCalls) == 51
                    && _rewardSaveImageCaptures == 51,
                "Reward 分段：重启后 exact query 完成原 root，50 项仍恰好 51 次保存且无重复资产");
            var saves:Number = Number(_root.__lootSaveCalls);
            queryRewardRoot(rootId, "");
            check(Number(_root.__lootSaveCalls) == saves && rewardBackpackQuantity(STACK) == 50,
                "Reward 分段：完成后重复 query 不增加保存或奖励");
        } finally { rewardClass.advanceClock = savedClock; }
    }

    private static function pendingRewardTotals():Object {
        var totals:Object = {};
        var batches:Array = _root._saveExt.rewardInbox.batches;
        for (var b:Number = 0; b < batches.length; b++) {
            for (var e:Number = 0; e < batches[b].entries.length; e++) {
                var entry:Object = batches[b].entries[e];
                var key:String = "$" + String(entry.itemName);
                totals[key] = (totals[key] == undefined ? 0 : Number(totals[key]))
                    + Number(entry.remaining);
            }
        }
        return totals;
    }

    private static function testItemUseCompactionConservesAssetsAndCuts():Void {
        var recipe:Object = {mode:"fixed", entries:{entry:[
            {itemName:STACK, quantityMin:1, quantityMax:1},
            {itemName:STACK, quantityMin:3, quantityMax:3},
            {itemName:MATERIAL, quantityMin:2, quantityMax:2},
            {itemName:EQUIPMENT, quantityMin:1, quantityMax:1}]}};
        installGiftPack(recipe, 10);
        installRewardPersistedSaveHarness(-1, "");
        var opened:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("compact.mixed.10", 10));
        var totals:Object = pendingRewardTotals();
        check(opened.success && opened.packages.length == 10
                && RewardInboxService.inboxSummary().remainingCount == 12
                && totals["$" + STACK] == 40 && totals["$" + MATERIAL] == 20
                && totals["$" + EQUIPMENT] == 10
                && Number(_root.__lootSaveCalls) == 1,
            "奖励合并：40 个原始条目压为 2 叠与 10 件装备，总数量守恒、开包仅一次保存");
        var fixture:Object = materializeCurrentRewardFixture();
        var saves:Number = Number(_root.__lootSaveCalls);
        var claimed:Object = LootContainerService.execute("claimBatch",
            rewardRootClaimParams(fixture, "compact.claim.12", true, ""));
        for (var cq:Number = 0; claimed.rootStatus == "pending"
                && claimed.error == "" && cq < 64; cq++) {
            claimed = queryRewardRoot("compact.claim.12", "");
        }
        check(claimed.rootStatus == "committed" && claimed.appliedCount == 12
                && Number(_root.__lootSaveCalls) - saves == 13
                && rewardBackpackQuantity(STACK) == 40
                && rewardBackpackQuantity(EQUIPMENT) == 10
                && _root.收集品栏.材料.getValue(MATERIAL) == 20,
            "奖励合并：领取保存由 41 次降为 13 次，背包与材料栏到账数量精确");

        installGiftPack({mode:"fixed", entries:{entry:[
            {itemName:STACK, quantityMin:1, quantityMax:1},
            {itemName:ANTIBIOTIC, quantityMin:2, quantityMax:2}]}}, 40);
        installRewardPersistedSaveHarness(-1, "");
        var many:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("compact.capacity.80", 40));
        check(many.success && RewardInboxService.inboxSummary().remainingCount == 2
                && Number(_root.__lootSaveCalls) == 1
                && pendingRewardTotals()["$" + STACK] == 40
                && pendingRewardTotals()["$" + ANTIBIOTIC] == 80,
            "奖励合并：80 个可合并原始条目按 2 个真实槽位准入，不再误报收件箱满");

        installGiftPack(recipe, 2);
        ItemUseService.execute("open", giftOpenParams("compact.single.1"));
        check(RewardInboxService.inboxSummary().remainingCount == 3
                && pendingRewardTotals()["$" + STACK] == 4
                && ItemUseService.normalizeRecipe(recipe).maxOccurrences == 3,
            "奖励合并：单包重复条目同步合并，使用入口容量上界也按合并后计算");

        var high:Number = 9007199254740991;
        installGiftPack({mode:"fixed", entries:{entry:
            {itemName:STACK, quantityMin:high, quantityMax:high}}}, 2);
        var huge:Object = ItemUseService.execute("openMany",
            giftOpenManyParams("compact.safe.integer", 2));
        check(huge.success && RewardInboxService.inboxSummary().remainingCount == 2
                && rewardBatchById(String(huge.packages[0].batchId)).entries[0].quantity == high
                && rewardBatchById(String(huge.packages[1].batchId)).entries[0].quantity == high,
            "奖励合并：相加将超安全整数时保留两叠，绝不舍入吞掉数量");
        cleanupGiftContext();
    }

    private static function check(condition:Boolean, message:String):Void {
        if (condition) {
            _passed++;
            trace("PASS: " + message);
        } else {
            _failed++;
            trace("FAIL: " + message);
        }
    }

    // Keep this legacy fixture after the main cases: CS6 SI16 trampoline placement
    // otherwise crosses 32K in the class initializer. Execution order stays in runAllTests.
    private static function testLegacyMapStash():Void {
        var keys:Array=["savePath","允许存档","角色名","基础身价值","身价","mydata","tasks_to_do","tasks_finished",
            "task_chains_progress","商城已购买物品","商城购物车","主角被动技能","UpdateTaskProgress"];
        var old:Object={}; for(var k:Number=0;k<keys.length;k++) old[keys[k]]=_root[keys[k]];
        var sm:SaveManager=SaveManager.getInstance();
        try {
            for(var mode:Number=0;mode<3;mode++) {
                resetWorld();
                _root.savePath="CF7_LegacyMapStash_Regression_Test"; _root.允许存档=true; _root.角色名="LegacyMapStash";
                _root.基础身价值=1000; _root.身价=1000; _root.mydata=null;
                _root.tasks_to_do=[]; _root.tasks_finished=[]; _root.task_chains_progress={};
                _root.商城已购买物品=[]; _root.商城购物车=[]; _root.主角被动技能={};
                _root.物品栏.装备栏=new ArrayInventory(null,50); _root.UpdateTaskProgress=function():Void {};
                sm._configureSaveFlowForTest({flushResult:true,beforeLocalCommit:null});
                MapChestStashService.beginWorld(_root.gameworld);
                var flow:Object;
                if(mode<2) flow=activate([BaseItem.create(STACK,3)],"legacy.stash."+mode);
                else {
                    var target:Object=makeTarget("legacy.reserved");
                    LootContainerService.beginMapChestOpen(target);
                    var inv:ArrayInventory=makeInventory([BaseItem.create(STACK,3)]);
                    LootContainerService.commitReservedOpen(target,inv,function(box:Object):Boolean {return false;});
                    flow={target:target,inventory:inv};
                }
                var count:Number=sm._getSavePhysicalStatsForTest().flushAttempt;
                if(mode==0) {
                    var snap:Object=snapshot(flow);
                    var params:Object=closeParams(snap,"legacy.stash.close",String(snap.closeLease),false);
                    sm._configureSaveFlowForTest({flushResult:false});
                    var denied:Object=LootContainerService.execute("close",params);
                    var heldOperation:String=RewardStashService.pendingOperationId();
                    check(!denied.success && denied.error=="commit_pending" && flow.inventory.getItem(0).value==3
                        && heldOperation!="" && RewardStashStore.ownedQuantity(RewardStashService.committedFeature(),STACK)==0,
                        "legacy map close false retains the exposed candidate without publishing committed stock");
                    sm._configureSaveFlowForTest({flushResult:"pending"});
                    var pending:Object=LootContainerService.execute("query",queryParams(snap));
                    check(!pending.success && pending.error=="commit_pending" && RewardStashService.pendingOperationId()==heldOperation,
                        "legacy map query pending retains the exact original candidate");
                    sm._configureSaveFlowForTest({flushResult:true});
                    var query:Object=LootContainerService.execute("query",queryParams(snap));
                    check(query.success && query.remainingCount==0 && RewardStashStore.ownedQuantity(RewardStashService.peek(),STACK)==3,
                        "legacy close query resumes the same saved source into stash");
                    var physical:Number=sm._getSavePhysicalStatsForTest().flushAttempt;
                    var replay:Object=LootContainerService.execute("close",params);
                    check(replay.success && sm._getSavePhysicalStatsForTest().flushAttempt==physical
                        && RewardStashStore.ownedQuantity(RewardStashService.peek(),STACK)==3,
                        "legacy closed source replay cannot duplicate stock or save");
                } else {
                    var expired:Object=LootContainerService.expireScene("scene_cleanup");
                    check(expired.success && expired.remainingCount==0
                        && RewardStashStore.ownedQuantity(RewardStashService.peek(),STACK)==3
                        && sm._getSavePhysicalStatsForTest().flushAttempt==count+1,
                        mode==1?"opened legacy map expiry preserves remaining stock in one save":"materialized reservation expiry preserves its unique stock before kill projection");
                }
                check(SharedObject.getLocal(_root.savePath).data[SaveManager.SAVE_KEY].ext.mapStashSources.consumed.length==1,
                    "legacy map durable source proof and stock share the same save "+mode);
            }
        } finally {
            sm._configureSaveFlowForTest({flushResult:true,beforeLocalCommit:null});
            if(RewardStashService.pendingOperationId()!="") RewardStashService.resume(RewardStashService.pendingOperationId());
            sm._configureSaveFlowForTest({flushResult:undefined});
            SharedObject.getLocal("CF7_LegacyMapStash_Regression_Test").clear();
            for(var k:Number=0;k<keys.length;k++) _root[keys[k]]=old[keys[k]];
            LootContainerService.testOnlyReset();
        }
    }
}
