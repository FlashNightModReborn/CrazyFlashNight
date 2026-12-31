import org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture;
import org.flashNight.neur.Server.test.ArchiveFixture;
import org.flashNight.arki.item.RewardStashStore;
import org.flashNight.arki.item.RewardStashService;
import org.flashNight.arki.item.RewardInboxService;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.ItemUseService;
import org.flashNight.arki.item.InventoryPanelService;
import org.flashNight.arki.task.TaskUtil;
import org.flashNight.arki.task.TaskRewardCommit;
import org.flashNight.arki.item.LootMaterializationPlanner;
import org.flashNight.arki.item.MapChestStashService;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.gesh.object.PersistedSnapshot;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.arki.pause.PauseManager;

class org.flashNight.arki.item.RewardStashServiceTest {
    private static var passed:Number;
    private static var failed:Number;
    private static var _fixtureNonce:String;
    private static var _archive:Object;

    private static function complete(status:String):Void {
        if (!ArchiveFixture.complete(_archive,status) || RewardStashService.pendingOperationId() != "")
            throw new Error("stash_fixture_unsettled_" + status);
    }

    // 业务调用已返回。此处才交付收据，之后用原请求的读取路径核对结果。
    private static function confirm(result:Object):Object {
        var op:String=RewardStashService.pendingOperationId();
        if (op == "" || result == null || result.success || result.error != "commit_pending"
                || _archive.last.operationId !== op) throw new Error("stash_expected_pending_" + op);
        complete("confirmed");
        var receipt:Object=RewardStashService.peek().lastCommit;
        if (receipt.operationId !== op || !receipt.result.success) throw new Error("stash_receipt_missing_" + op);
        return receipt.result;
    }

    private static function submitPanel(commandName:String, params:Object):Object {
        var writes:Number=_archive.count;
        var result:Object=ItemUseService.execute(commandName,params);
        if (_archive.count === writes) return result;
        if (_archive.count != writes+1 || result.success || result.error != "commit_pending"
                || RewardStashService.pendingOperationId() !== params.operationId)
            throw new Error("panel_admission_" + params.operationId);
        complete("confirmed");
        var query:Object={task:"cmd",action:"itemUseStashQuery",v:2,callId:params.callId+1,
            panelInstanceId:params.panelInstanceId,sessionGeneration:params.sessionGeneration,
            operationId:params.operationId,storeId:params.storeId,expectedRevision:params.expectedRevision};
        var answer:Object=ItemUseService.execute("stashQuery",query);
        if (!answer.success || answer.data.state != "committed" || !answer.data.result.success
                || _archive.count != writes+1) throw new Error("panel_lookup_" + params.operationId);
        return {success:true,data:answer.data.result};
    }

    private static function endArchive():Void {
        if (_archive == null) return;
        var f:Object=_archive;
        _archive=null;
        ArchiveFixture.end(f);
    }

    private static function fixtureSlot(kind:String):String { return _fixtureNonce + "_" + kind; }
    public static function runAllTests():Boolean {
        passed = 0; failed = 0;
        _fixtureNonce="cf7_env_reward_"+new Date().getTime()+"_"+Math.floor(Math.random()*1000000000);
        var admissionFixture:Object = LegacySettingsAdmissionFixture.begin();
        try {
            testSnapshots();
            testStore();
            testSummaryPurity();
            testSaveFence();
            testSourceTransactions();
            testTargetedTakeAndPageFilter();
        } finally {
            LegacySettingsAdmissionFixture.end(admissionFixture);
        }
        trace("RewardStashServiceTest Tests Passed: " + passed);
        trace("RewardStashServiceTest Tests Failed: " + failed);
        return failed == 0;
    }
    private static function check(value:Boolean, name:String):Void {
        if (value) { passed++; trace("[PASS] " + name); }
        else { failed++; trace("[FAIL] " + name); }
    }
    private static function testSnapshots():Void {
        var source:Object = {nested:{shots:37}, list:[]};
        source.list.push(source.nested);
        var copy:Object = PersistedSnapshot.clone(source);
        copy.nested.shots = 3;
        check(source.nested.shots == 37 && copy.list[0].shots == 37, "persisted snapshot detaches values and aliases");
        var keys:Number = 0;
        for(var key:String in source.nested) keys++;
        check(keys == 1, "persisted snapshot does not stamp source objects");
        var cycle:Object = {}; cycle.self = cycle;
        var rejected:Boolean = false;
        try { PersistedSnapshot.clone(cycle); } catch(error) { rejected = true; }
        check(rejected && cycle.self == cycle, "cyclic serialized snapshot is rejected before mutation");
        var dates:Object = {date:new Date(1000), empty:[], missing:null};
        var detached:Object = PersistedSnapshot.clone(dates);
        check(detached.date.getTime() == 1000 && detached.empty instanceof Array && detached.missing == null,
            "persisted snapshot preserves AMF value shapes");
    }
    private static function testStore():Void {
        var store:Object = RewardStashStore.create("fixture", null);
        var equipment:Object = {name:"gun", value:{level:5, tier:"二阶", mods:["test"], shots:37}, lastUpdate:100};
        check(RewardStashStore.append(store, [{name:"med", value:3, lastUpdate:1}, equipment]), "append mixed full items");
        check(RewardStashStore.append(store, [{name:"med", value:7, lastUpdate:2}, equipment]), "append second source");
        check(store.entries.length == 3 && store.entries[0].item.value == 10, "cross-source merge without equipment merge");
        check(store.entries[1].item.value.shots == 37 && store.entries[1].item.value.mods[0] == "test", "complete equipment preserved");
        equipment.value.shots = 99;
        check(store.entries[1].item.value.shots == 37, "source alias detached");
        var beforeCandidate:String = new LiteJSON().stringify(store);
        var candidate:Object = RewardStashStore.candidate(store);
        RewardStashStore.append(candidate,[{name:"med",value:2,lastUpdate:3}]);
        RewardStashStore.removeQuantity(candidate,candidate.entries[0].entryId,1);
        check(new LiteJSON().stringify(store) == beforeCandidate && candidate.entries[0].item.value == 11,
            "candidate append and take never mutate the committed row before-image");
        var id:String = store.entries[0].entryId;
        check(RewardStashStore.removeQuantity(store, id, 4) && store.entries[0].item.value == 6, "partial quantity withdrawal");
        check(RewardStashStore.removeQuantity(store, id, 6) && RewardStashStore.find(store, id) == null, "zero stock removed");
        RewardStashStore.append(store, [{name:"med", value:1, lastUpdate:3}]);
        check(store.entries[2].entryId != id, "removed identity never reused");
        var count:Number = store.entries.length;
        check(!RewardStashStore.append(store, [{name:"med", value:2, lastUpdate:4}, {name:"bad", value:0, lastUpdate:4}])
            && store.entries.length == count && store.entries[2].item.value == 1, "invalid tail has no prefix writes");
        RewardStashStore.recordCommit(store, "op.1", "fp", {success:true, accepted:[]});
        check(RewardStashStore.inspectCommand(store, "fixture", 0, "op.1", "fp").state == "committed", "exact committed replay");
        check(RewardStashStore.inspectCommand(store, "fixture", 0, "op.1", "different").state == "conflict", "operation identity conflict");
        RewardStashStore.recordCommit(store, "op.2", "fp2", {success:true});
        check(RewardStashStore.inspectCommand(store, "fixture", 0, "op.1", "fp").state == "stale", "forgotten operation cannot re-admit");
        check(RewardStashStore.inspectCommand(store, "other-role", 2, "op.3", "fp").state == "stale", "store identity boundary");
        var invalid:Object = RewardStashStore.create("bad", null); invalid.entries = {valuable:{name:"med", value:8}};
        check(!RewardStashStore.normalize(invalid).ok && invalid.entries.valuable.value == 8, "nonempty malformed collection retained");
        var empty:Object = RewardStashStore.create("empty", null); empty.entries = {};
        check(RewardStashStore.normalize(empty).ok && empty.entries instanceof Array, "known empty AMF shape normalized");
    }
    private static function testSourceTransactions():Void {
        var keys:Array = ["savePath", "允许存档", "角色名", "等级", "基础身价值", "身价", "存档系统", "mydata", "_saveExt", "暂停", "UpdateTaskProgress", "物品栏", "收集品栏", "金钱", "虚拟币", "经验值", "技能点数", "gameworld", "主角被动技能", "商城已购买物品", "UI系统", "tasks_to_do", "tasks_finished", "task_chains_progress", "等级限制", "根据等级得升级所需经验", "根据等级计算获得技能点", "提交任务完成状态", "投影已提交任务成长", "taskCompleteCheck", "isChallengeMode", "_lastTaskFinishError", "__stashGrowthNotices", "发布消息"];
        var previous:Object = {};
        for (var i:Number = 0; i < keys.length; i++) previous[keys[i]] = _root[keys[i]];
        var tasksBefore:Object = TaskUtil.tasks;
        var metadata:Object = ItemUtil.itemDataDict;
        var equipmentMetadata:Object = ItemUtil.equipmentDict;
        var material:Object = ItemUtil.materialDict;
        var information:Object = ItemUtil.informationMaxValueDict;
        var sm:SaveManager = SaveManager.getInstance();
        var slot:String = fixtureSlot("integration");
        _root.savePath = slot; _root.允许存档 = true; _root.角色名 = "StashIntegration";
        _root.等级 = 1; _root.基础身价值 = 1000; _root.金钱 = 0; _root.虚拟币 = 0;
        _root.经验值 = 0; _root.技能点数 = 0; _root.商城已购买物品 = [];
        _root.存档系统 = {dirtyMark:false}; _root._saveExt = {retained:{__future:{value:7}}}; _root.主角被动技能 = {};
        _root.UpdateTaskProgress = function():Void {};
        _root.物品栏 = {};
        var containers:Array = ["背包", "药剂栏", "装备栏", "仓库", "战备箱"];
        for (var c:Number = 0; c < containers.length; c++) _root.物品栏[containers[c]] = new org.flashNight.arki.item.itemCollection.ArrayInventory(null, 50);
        _root.收集品栏 = {材料:new org.flashNight.arki.item.itemCollection.DictCollection(null), 情报:new org.flashNight.arki.item.itemCollection.InformationCollection(null)};
        ItemUtil.itemDataDict = {暂存测试材料:{name:"暂存测试材料", type:"收集品", use:"材料", displayname:"测试材料", icon:"a", data:{level:1}},
            暂存测试装备:{name:"暂存测试装备", type:"武器", use:"长枪", displayname:"测试装备", icon:"b", data:{level:1}}};
        ItemUtil.equipmentDict = {暂存测试装备:true};
        ItemUtil.materialDict = {暂存测试材料:true}; ItemUtil.informationMaxValueDict = {};
        RewardInboxService.resetForTests();
        try {
            _archive=ArchiveFixture.begin();
            var context:Object = {source:"test", operationId:"source.1"};
            check(RewardStashService.begin("source.1", context, null, null), "source candidate starts");
            check(RewardStashService.admit([{name:"暂存测试材料", value:9, lastUpdate:1}], false, true, context), "source admits physical item");
            var done:Object = confirm(RewardStashService.end("source.1", {success:true}, "reward.map_stash"));
            check(done.success && RewardStashService.peek().entries[0].item.value == 9, "source and stash commit once");
            check(_archive.image.ext.retained.__future.value == 7,"reward domain preserves unknown serialized extension fields");
            var stash:Object = RewardStashService.peek();
            var take:Object = {storeId:stash.storeId, expectedRevision:stash.commitRevision, operationId:"take.1",
                entries:[{entryId:stash.entries[0].entryId, revision:stash.entries[0].revision, quantity:4}]};
            var physical:Number = _archive.count;
            var moved:Object = confirm(RewardStashService.take(take));
            check(moved.success && moved.accepted.length == 1 && RewardStashService.peek().entries[0].item.value == 5, "partial take commits exact accepted stock");
            check(ItemUtil.contain([{name:"暂存测试材料", value:4}]) != null, "take arrives at material affinity destination");
            check(RewardStashService.take(take).success && _archive.count===physical+1 && RewardStashService.peek().entries[0].item.value == 5, "same take is replayed without another removal");
            stash = RewardStashService.peek();
            take = {storeId:stash.storeId, expectedRevision:stash.commitRevision, operationId:"take.false",
                entries:[{entryId:stash.entries[0].entryId, revision:stash.entries[0].revision, quantity:2}]};
            var fail:Object = RewardStashService.take(take);
            ArchiveFixture.loseReply(_archive);
            check(!fail.success && fail.error == "commit_pending" && RewardStashService.peek().entries[0].item.value == 3,
                "unknown take retains one exact applied candidate");
            check(ItemUtil.contain([{name:"暂存测试材料", value:6}]) != null && RewardStashService.pendingOperationId() == "take.false",
                "unknown take stays paused while the host is queried");
            complete("confirmed");
            check(RewardStashService.resume("take.false").success && RewardStashService.peek().entries[0].item.value == 3,
                "take confirmation never removes the stock a second time");
            // 地图源在候选里消费；暴露后只核对同一候选，确认后执行实体结束。
            _root.gameworld = {}; MapChestStashService.beginWorld(_root.gameworld);
            var rule:Object = {名字:"暂存测试材料", 最小数量:2, 最大数量:2, 总数:4};
            var box:Object = {presetName:"装备箱", row:2, col:4, 掉落物:[rule], killedCount:0};
            var kill:Function = function(target:Object):Boolean { target.killedCount++; return true; };
            var rejected:Object = MapChestStashService.open({presetName:"装备箱", row:2, col:4}, kill);
            check(rejected.handled && rejected.success === false && rejected.rejectedNoEffect === true
                && !sm.hasRewardCommitPending(), "invalid map drop rules reject before a reward candidate");
            var plan:Object = LootMaterializationPlanner.planForStash(box);
            check(plan.success && rule.总数 == 4 && box.掉落物 != null, "map planning does not consume source");
            var no:Object = MapChestStashService.open(box, kill);
            check(!no.success && no.rejectedNoEffect !== true && no.error == "commit_pending"
                && box.killedCount == 0 && rule.总数 == 2 && box.掉落物 == null,
                "submitted map claim retains consumed source without ending entity");
            ArchiveFixture.loseReply(_archive);
            var undecided:Object = MapChestStashService.open(box, kill);
            check(!undecided.success && undecided.error == "commit_pending" && box.killedCount == 0, "map pending preserves entity and candidate");
            complete("confirmed");
            check(RewardStashService.resume(RewardStashService.pendingOperationId()).success && box.killedCount == 1, "map resolves then ends entity once");
            var owned:Number = RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试材料");
            var matOwned:Number = _root.收集品栏.材料.getValue("暂存测试材料");
            check(MapChestStashService.open(box, kill).success && box.killedCount == 1
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试材料") == owned
                && _root.收集品栏.材料.getValue("暂存测试材料") == matOwned, "duplicate source cannot grant again");
            // 模拟保存成功后动画前的同源恢复：只看保存的消费证明，不靠死亡布尔值。
            delete box.__rewardStashCommitted; delete box.__rewardStashEnded;
            check(MapChestStashService.open(box, kill).success
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试材料") == owned
                && _root.收集品栏.材料.getValue("暂存测试材料") == matOwned, "durable map proof survives lost visual marker");
            check(_archive.image.shop.商城已购买物品.length == 0 && _archive.image.商城已购买物品===undefined, "full image has one empty purchased list in shop");
            testTaskTurnIn(sm);
            testLegacyK(sm);
            testPacks(sm);
            testConstellations(sm);
            testHistoricalKey(sm);
            testDirectDeliveryPreferences(sm);
        } finally {
            org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(null);
            RewardInboxService.setStashDelivery(null);
            endArchive();
            TaskUtil.tasks = tasksBefore; ItemUseService.setContextValidator(null); ItemUtil.itemDataDict = metadata; ItemUtil.equipmentDict = equipmentMetadata; ItemUtil.materialDict = material; ItemUtil.informationMaxValueDict = information;
            for (var j:Number = 0; j < keys.length; j++) _root[keys[j]] = previous[keys[j]];
            RewardInboxService.resetForTests();
        }
    }

    private static function testMigrationReceiptIsolation():Void {
        delete _root._saveExt.rewardInbox;
        var batch:Object=RewardInboxService.appendRewardBatch("历史礼包","migration.isolated",
            [{itemName:"暂存测试材料",quantity:3}]);
        var before:Object=PersistedSnapshot.cloneData(_root._saveExt.rewardInbox);
        var query:Object={storeId:"",expectedRevision:0,operationId:"migration.rejected"};
        var writes:Number=_archive.count;
        var result:Object=RewardStashService.migrate(query.operationId,"",0);
        check(batch.success && before.v===1 && !result.success && result.error=="commit_pending"
            && RewardStashService.query(query).error=="commit_pending"
            && RewardStashService.committedFeature().v===1 && _archive.count===writes+1,
            "migration keeps the v1 source visible until confirmation");
        complete("not_committed");
        check(ObjectUtil.deepEquals(before,_root._saveExt.rewardInbox)
            && RewardStashService.query(query).state=="not_committed",
            "explicit refusal restores the complete v1 source and its migration receipt");
        query.operationId="migration.confirmed";
        result=RewardStashService.migrate(query.operationId,"",0);
        ArchiveFixture.loseReply(_archive);
        var packed:Number=_archive.packs;
        check(!result.success && result.error=="commit_pending"
            && RewardStashService.migrate("migration.competing","",0).error=="commit_pending"
            && RewardStashService.query(query).error=="commit_pending" && _archive.count===writes+2,
            "lost reply prevents a second v1 conversion");
        complete("confirmed");
        var response:Object=RewardStashService.query(query);
        var store:Object=RewardStashService.peek();
        check(response.success && response.state=="committed" && response.result.success
            && _archive.packs===packed && _archive.count===writes+2
            && store.v===2 && RewardStashStore.ownedQuantity(store,"暂存测试材料")===3,
            "original query settles one migration and preserves its quantities");
        // 非面板后继会覆盖最近的领域提交，但仍须能向原面板出示已确认结果。
        var operation:String="migration.nonpanel";
        if (!RewardStashService.begin(operation,{source:"test",operationId:operation},null,null))
            throw new Error("followup_admission");
        check(RewardStashService.query(query).state=="committed"
            && RewardStashService.query({storeId:"",expectedRevision:0,operationId:"other"}).error=="commit_pending",
            "while another candidate owns the lock only the exact prior panel receipt is readable");
        confirm(RewardStashService.end("nonpanel",{success:true},"reward.map_stash"));
        check(RewardStashService.peek().lastCommit.operationId===operation
            && RewardStashService.query(query).state=="committed"
            && RewardStashService.query({storeId:"",expectedRevision:1,operationId:query.operationId}).state!="committed"
            && _archive.count===writes+3,
            "a subsequent domain commit keeps one exact panel receipt without resubmission");
    }

    private static function testHistoricalKey(sm:SaveManager):Void {
        var name:String = "方舟秘钥";
        ItemUtil.itemDataDict[name] = {name:name,type:"收集品",use:"情报",price:40000,maxvalue:1};
        ItemUtil.informationMaxValueDict[name] = 1;
        var money:Number = Number(_root.金钱);
        testMigrationReceiptIsolation();
        for (var held:Number = 0; held <= 1; held++) {
            var sizes:Array = [1, 10, 20];
            for (var i:Number = 0; i < sizes.length; i++) {
                var count:Number = sizes[i];
                var prefix:String = "key." + held + "." + count;
                _root.收集品栏.情报 = new org.flashNight.arki.item.itemCollection.InformationCollection(null);
                if (held > 0) _root.收集品栏.情报.add(name, held);
                delete _root._saveExt.rewardInbox;
                var materialBefore:Number = _root.收集品栏.材料.getValue("暂存测试材料");
                var legacy:Array = [{itemName:name,quantity:count},{itemName:"暂存测试材料",quantity:1}];
                if (i % 2 == 1) legacy.reverse();
                var batch:Object = RewardInboxService.appendRewardBatch("历史礼包", prefix, legacy);
                var migrated:Object = confirm(RewardStashService.migrate(prefix+".migrate", "", 0));
                var store:Object = RewardStashService.peek();
                check(batch.success && migrated.success && RewardStashStore.ownedQuantity(store, name) == count,
                    "legacy v1 migrates exact key quantity " + prefix);
                var refs:Array = [];
                var keyRef:Object;
                for (var j:Number = 0; j < store.entries.length; j++) {
                    var row:Object = store.entries[j];
                    var ref:Object = {entryId:row.entryId, revision:row.revision, quantity:row.item.value};
                    refs.push(ref);
                    if (row.item.name == name) keyRef = ref;
                }
                if (held == 0) {
                    var denied:Object = RewardStashService.take({operationId:prefix+".deny", storeId:store.storeId,
                        expectedRevision:store.commitRevision, entries:[keyRef], clearOverflow:true});
                    check(!denied.success && RewardStashStore.ownedQuantity(RewardStashService.peek(),name)==count,
                        "cannot clear useful key " + prefix);
                }
                var request:Object = {storeId:store.storeId, expectedRevision:store.commitRevision,
                    operationId:prefix+".take", entries:refs};
                var result:Object = confirm(RewardStashService.take(request));
                var left:Number = count - (1 - held);
                store = RewardStashService.peek();
                check(result.success && _root.收集品栏.情报.getValue(name) == 1
                    && _root.收集品栏.材料.getValue("暂存测试材料") == materialBefore + 1
                    && RewardStashStore.ownedQuantity(store,name) == left, "mixed batch preserves exact balance " + prefix);
                check((held == 0 && result.blocked.length == 0 || held == 1 && result.blocked[0].reason == "cap_reached")
                    && RewardStashService.take(request).success && RewardStashStore.ownedQuantity(store,name) == left,
                    "cap and duplicate batch " + prefix);
                var persisted:Object = PersistedSnapshot.clone(_archive.image.ext.rewardInbox);
                _root._saveExt.rewardInbox = persisted;
                store = RewardStashService.peek();
                check(RewardStashStore.ownedQuantity(store,name) == left, "reopened saved stash " + prefix);
                if (left > 0) {
                    row = RewardStashStore.find(store,keyRef.entryId);
                    var clear:Object = {storeId:store.storeId, expectedRevision:store.commitRevision, operationId:prefix+".clear",
                        entries:[{entryId:row.entryId,revision:row.revision,quantity:left}], clearOverflow:true};
                    var pending:Object = RewardStashService.take(clear);
                    ArchiveFixture.loseReply(_archive);
                    complete("confirmed");
                    check(pending.error == "commit_pending" && RewardStashService.resume(clear.operationId).success,
                        "unknown clear resumes same operation " + prefix);
                    var receipt:Object = RewardStashService.take(clear);
                    check(receipt.success && receipt.accepted[0].clearedOverflow && receipt.accepted[0].quantity == left
                        && RewardStashStore.ownedQuantity(RewardStashService.peek(), name) == 0
                        && _root.收集品栏.情报.getValue(name) == 1 && _root.金钱 == money, "clear preserves unlock without cash " + prefix);
                    delete clear.clearOverflow;
                    check(!RewardStashService.take(clear).success, "clear and take fingerprints distinct " + prefix);
                }
            }
        }
    }

    private static function starRequest(op:String,count:Number):Object {
        var snapshot:Object=InventoryPanelService.buildExternalSnapshot("背包",0,50),store:Object=RewardStashService.peek();
        return {task:"cmd",action:"itemUseStashOpenMany",callId:1,v:2,panelInstanceId:"type61.star",sessionGeneration:1,
            operationId:op,storeId:store.storeId,expectedRevision:store.commitRevision,count:count,
            source:{physicalSlot:49,slotLease:String(snapshot.slots[49].slotLease),itemName:"61计划星座机缘箱",backpackVersion:Number(snapshot.containerVersion)}};
    }
    private static function testDirectDeliveryPreferences(sm:SaveManager):Void {
        var bag:Object = _root.物品栏.背包;
        var clearBag:Function = function():Void {
            var ids:Array = bag.getIndexes();
            for (var i:Number = 0; i < ids.length; i++) bag.remove(ids[i]);
        };
        var fillBag:Function = function():Void {
            clearBag();
            for (var i:Number = 0; i < 50; i++) bag.add(i, BaseItem.create("暂存测试装备", 1));
        };
        var notices:Array = [];
        _root.发布消息 = function(text:String):Void { notices.push(String(text)); };
        _root.收集品栏.材料 = new org.flashNight.arki.item.itemCollection.DictCollection(null);
        _root.收集品栏.情报 = new org.flashNight.arki.item.itemCollection.InformationCollection(null);
        delete _root._saveExt.rewardInbox;
        clearBag();
        for (var k:Number = 0; k < 49; k++) bag.add(k, BaseItem.create("暂存测试装备", 1));

        var observedReasons:Array = [];
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            for (var e:Number = 0; e < receipt.effects.length; e++) {
                observedReasons.push(receipt.effects[e].name + ":" + receipt.effects[e].reason);
            }
        });
        var admitCtx:Object = {source:"stage_settlement", reason:"stage_reward_stashed",
            inventoryReason:"stage_reward_acquired", operationId:"pref.direct.1"};
        var delivery:Object = {};
        check(RewardStashService.begin("pref.direct.1", admitCtx, null, null)
                && RewardStashService.admit([
                    {name:"暂存测试材料", value:2, lastUpdate:1},
                    {name:"暂存测试装备", value:{level:2, tier:"", mods:[], shots:1}, lastUpdate:2},
                    {name:"暂存测试装备", value:{level:3, tier:"", mods:[], shots:2}, lastUpdate:3}
                ], true, true, admitCtx, delivery)
                && confirm(RewardStashService.end("pref.direct.1", {success:true}, "stage.return_base")).success,
            "mixed admit splits directly acquired and overflow stashed items");
        var reasonsText:String = "|" + observedReasons.join("|") + "|";
        check(delivery.hasDirect === true && delivery.hasStash === true
                && _root.收集品栏.材料.getValue("暂存测试材料") == 2
                && bag.getItem(49).value.level == 2
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试装备") == 1
                && reasonsText.indexOf("|暂存测试材料:stage_reward_acquired|") >= 0
                && reasonsText.indexOf("|暂存测试装备:stage_reward_acquired|") >= 0
                && reasonsText.indexOf("|暂存测试装备:stage_reward_stashed|") >= 0,
            "admit records distinct direct vs stashed stats and transaction reasons");
        org.flashNight.arki.item.PlayerAssetTransaction.setTestSink(null);

        _root.gameworld = {}; MapChestStashService.beginWorld(_root.gameworld);
        var noopKill:Function = function(target:Object):Boolean { return true; };
        clearBag();
        var chestDirect:Object = {presetName:"装备箱", row:1, col:1,
            掉落物:[{名字:"暂存测试装备", 最小数量:1, 最大数量:1, 总数:1}]};
        var stashBefore:Number = RewardStashService.peek().entries.length;
        notices = [];
        check(confirm(MapChestStashService.open(chestDirect, noopKill)).success
                && ItemUtil.getTotal("暂存测试装备") == 1
                && RewardStashService.peek().entries.length == stashBefore
                && notices[notices.length - 1] == "箱中物资已收入背包或收集品栏。",
            "map chest prefers empty backpack and reports direct collection");

        fillBag();
        var chestFull:Object = {presetName:"装备箱", row:1, col:2,
            掉落物:[{名字:"暂存测试装备", 最小数量:1, 最大数量:1, 总数:1}]};
        notices = [];
        check(confirm(MapChestStashService.open(chestFull, noopKill)).success
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试装备") == 2
                && notices[notices.length - 1] == "箱中物资已存入暂存区。",
            "map chest falls back to stash on full bag and reports stashed");

        var chestMixed:Object = {presetName:"装备箱", row:1, col:3,
            掉落物:[{名字:"暂存测试材料", 最小数量:3, 最大数量:3, 总数:3},
                {名字:"暂存测试装备", 最小数量:1, 最大数量:1, 总数:1}]};
        notices = [];
        check(confirm(MapChestStashService.open(chestMixed, noopKill)).success
                && _root.收集品栏.材料.getValue("暂存测试材料") == 5
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试装备") == 3
                && notices[notices.length - 1] == "箱中部分物资已领取，其余已存入暂存区。",
            "map chest splits materials directly and equipment to stash with partial notice");

        ItemUtil.itemDataDict["满上限情报"] = {name:"满上限情报", type:"收集品", use:"情报",
            displayname:"满上限情报", icon:"a", price:100, maxvalue:1};
        ItemUtil.informationMaxValueDict["满上限情报"] = 1;
        _root.收集品栏.情报.add("满上限情报", 1);
        var moneyBefore:Number = Number(_root.金钱);
        var chestConverted:Object = {presetName:"装备箱", row:1, col:4,
            掉落物:[{名字:"满上限情报", 最小数量:1, 最大数量:1, 总数:1}]};
        stashBefore = RewardStashService.peek().entries.length;
        notices = [];
        check(confirm(MapChestStashService.open(chestConverted, noopKill)).success
                && Number(_root.金钱) == moneyBefore
                && RewardStashService.peek().entries.length == stashBefore
                && notices[notices.length - 1] == "箱中物资已领取。",
            "map chest truncates capped intel without stashing and announces direct claim");

        testDeliveryPlanningBoundaries();

        ItemUtil.itemDataDict["在线补给包·Ⅰ"] = {name:"在线补给包·Ⅰ", type:"消耗品", use:"礼包",
            displayname:"在线补给包·Ⅰ", icon:"a", data:{level:1}};
        ItemUtil.itemDataDict["在线补给包·Ⅱ"] = {name:"在线补给包·Ⅱ", type:"消耗品", use:"礼包",
            displayname:"在线补给包·Ⅱ", icon:"a", data:{level:1}};
        RewardInboxService.setStashDelivery(RewardStashService.deliverSupply);
        clearBag();
        notices = [];
        var s1:Object = confirm(RewardInboxService.deliverOnlineSupplyPack("在线补给包·Ⅰ", "christmas_tree:online-10m"));
        RewardInboxService.requestOpenPanel();
        check(s1.success && s1.duplicate === false && s1.stashed === false
                && ItemUtil.getTotal("在线补给包·Ⅰ") == 1
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), "在线补给包·Ⅰ") == 0
                && notices[notices.length - 1] == "补给已收入背包。",
            "online supply enters empty backpack directly without stashing");
        var s1Dup:Object = RewardInboxService.deliverOnlineSupplyPack("在线补给包·Ⅰ", "christmas_tree:online-10m");
        RewardInboxService.requestOpenPanel();
        check(s1Dup.success && s1Dup.duplicate === true
                && ItemUtil.getTotal("在线补给包·Ⅰ") == 1 && notices.length == 1,
            "duplicate source and legacy facade never grant or announce twice");
        fillBag();
        notices = [];
        var s2:Object = confirm(RewardInboxService.deliverOnlineSupplyPack("在线补给包·Ⅱ", "christmas_tree:online-20m"));
        RewardInboxService.requestOpenPanel();
        check(s2.success && s2.duplicate === false && s2.stashed === true
                && ItemUtil.getTotal("在线补给包·Ⅱ") == 0
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), "在线补给包·Ⅱ") == 1
                && notices[notices.length - 1] == "补给已存入暂存区，可从物品页整理。",
            "online supply falls back to stash on full bag and preserves stash notice");
        testSupplyFinality(sm, notices);
        RewardInboxService.setStashDelivery(null);
    }

    private static function testDeliveryPlanningBoundaries():Void {
        var material:Object = _root.收集品栏.材料;
        var before:Object = material.toObject();
        var maxQuantity:Number = 9007199254740991;
        material.setItems({暂存测试材料:maxQuantity});
        var materialReward:Object = {name:"暂存测试材料", value:1, lastUpdate:1};
        var storeSize:Number = RewardStashService.peek().entries.length;
        var delivery:Object = {hasDirect:true, hasStash:true};
        var context:Object = {source:"stage_settlement", reason:"stage_reward_stashed",
            inventoryReason:"stage_reward_acquired", operationId:"pref.reject"};
        var originalExt:Object = _root._saveExt;
        var beforeExt:Object = PersistedSnapshot.cloneData(originalExt);
        var didBegin:Boolean = RewardStashService.begin("pref.reject", context, null, null);
        var ownsCandidate:Boolean = _root._saveExt !== originalExt;
        var admitted:Boolean = didBegin && RewardStashService.admit([materialReward], true, true, context, delivery);
        if (didBegin) RewardStashService.cancel("test_rejection");
        check(ownsCandidate && RewardStashService.pendingOperationId() == ""
                && PersistedSnapshot.sameData(_root._saveExt, beforeExt),
            "normal cancellation of an owned replacement restores the original extension and releases its operation");
        var rejected:Object={visits:0, notifications:0};
        var delay:Function=function(ok:Boolean, owner:Object):Boolean {
            owner.visits++;
            return !ok && owner.visits > 1;
        };
        var after:Function=function(status:String,proof:Object,owner:Object):Void {
            if (proof.operationId=="pref.rollback" && status=="not_committed" && proof.error=="not_sent"
                && !RewardStashService.hasPendingCompletion(owner)) owner.notifications++;
        };
        var writes:Number=_archive.count;
        var waiting:Boolean=RewardStashService.begin("pref.rollback",{source:"stage_settlement",
            reason:"stage_reward_stashed",operationId:"pref.rollback"},delay,rejected,after);
        check(waiting && RewardStashService.cancel("before_submit").error=="commit_pending"
                && RewardStashService.hasPendingCompletion(rejected) && !RewardStashService.hasPendingCompletion({})
                && rejected.visits==1 && rejected.notifications==0,
            "pre-submit failure holds the exact domain until its rollback is complete");
        SaveManager.pump(); SaveManager.pump();
        check(rejected.visits==2 && rejected.notifications==1 && RewardStashService.pendingOperationId()==""
                && _archive.count==writes && PersistedSnapshot.sameData(_root._saveExt,beforeExt),
            "deferred pre-submit rollback notifies once after release without a commit");
        check(didBegin && !admitted && delivery.hasStash === undefined && delivery.hasDirect === undefined
                && material.getValue(materialReward.name) == maxQuantity
                && RewardStashService.peek().entries.length == storeSize,
            "material cap rejects the candidate without stash or delivery facts");
        material.setItems(before);

        var plans:Object = {};
        var equip:Object = {name:"暂存测试装备", value:1};
        var drugInventory:Object = _root.物品栏.药剂栏;
        _root.物品栏.药剂栏 = null;
        var plan:Object = ItemUtil.require([equip], plans);
        _root.物品栏.药剂栏 = drugInventory;
        check(plan == null && typeof plans.error == "string" && plans.error != "inventory_full"
                && ItemUtil.require([equip], plans) == null && plans.error == "inventory_full",
            "missing authority and whole backpack use different planning failures");

        ItemUtil.itemDataDict["即时补给测试"] = {name:"即时补给测试", type:"消耗品", use:"战场补给"};
        check(ItemUtil.require([{name:"即时补给测试", value:1}], plans) == null
                && plans.error == "domain_rejected", "full bag cannot bypass battlefield supply rejection");

        var moneyBefore:Number = Number(_root.金钱);
        context.operationId = "pref.convert";
        check(RewardStashService.begin("pref.convert", context, null, null)
                && RewardStashService.admit([
                    {name:"满上限情报", value:1, lastUpdate:1},
                    {name:"暂存测试装备", value:{level:1, tier:"", mods:[]}, lastUpdate:2}
                ], true, true, context, delivery)
                && confirm(RewardStashService.end("pref.convert", {success:true}, "stage.return_base")).success
                && delivery.hasDirect === true && delivery.hasStash === true
                && Number(_root.金钱) == moneyBefore + 100,
            "fully converted intel still counts as direct alongside stashed equipment");
    }

    private static function testSupplyFinality(sm:SaveManager, notices:Array):Void {
        var name:String = "在线补给包·Ⅲ";
        var key:String = "christmas_tree:online-40m";
        ItemUtil.itemDataDict[name] = {name:name, type:"消耗品", use:"礼包",
            displayname:name, icon:"a", data:{level:1}};
        var noticeCount:Number = notices.length;
        _archive.failCapture=true;
        var rejected:Object = RewardInboxService.deliverOnlineSupplyPack(name, key);
        complete("not_committed");
        check(!rejected.success && RewardStashService.pendingOperationId() == ""
                && !RewardInboxService.hasDeliveredOnlineSupplyPack(key) && notices.length == noticeCount
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), name) == 0,
            "pre-exposure supply failure keeps source and notice uncommitted");

        var pending:Object = RewardInboxService.deliverOnlineSupplyPack(name, key);
        var operation:String = RewardStashService.pendingOperationId();
        check(!pending.success && operation != "" && !RewardInboxService.hasDeliveredOnlineSupplyPack(key)
                && notices.length == noticeCount,
            "unknown supply does not expose a delivered key or success notice");

        ArchiveFixture.loseReply(_archive);
        check(!RewardStashService.resume(operation).success && RewardStashService.pendingOperationId() === operation
                && !RewardInboxService.hasDeliveredOnlineSupplyPack(key) && notices.length == noticeCount,
            "an unknown response retains the original unannounced supply candidate");

        complete("confirmed");
        check(RewardStashService.resume(operation).success && RewardStashService.resume(operation).success
                && RewardInboxService.hasDeliveredOnlineSupplyPack(key) && notices.length == noticeCount + 1
                && RewardStashStore.ownedQuantity(RewardStashService.peek(), name) == 1,
            "confirmation publishes supply once and keeps exact source idempotence");
    }

    private static function starRecipe():Object {
        var names:Array=["光剑天秤","光斧金牛","光刀狮子","光刃摩羯","血色光剑天秤"],entries:Array=[];
        for(var i:Number=0;i<names.length;i++) entries.push({itemName:names[i],quantityMin:1,quantityMax:1,weight:i==4?4:9});
        return {success:true,mode:"chooseOne",entries:entries,totalWeight:40,maxOccurrences:1};
    }
    private static function testConstellations(sm:SaveManager):Void {
        var assets:Object=ItemUtil.capturePlayerAssetSnapshot(),ext:Object=PersistedSnapshot.clone(_root._saveExt);
        _root._saveExt.bookRun={bookId:"cf6-sting",routeId:"type61",slot:String(_root.savePath),outcome:"active",seed:17,type61Claims:{TUTORIAL:true}};
        var recipe:Object=starRecipe(),run:Object=_root._saveExt.bookRun,bag:Object=_root.物品栏.背包;
        for(var sn:Number=0;sn<recipe.entries.length;sn++) {
            var name:String=recipe.entries[sn].itemName;
            ItemUtil.itemDataDict[name]={name:name,type:"武器",use:"刀",data:{level:1,weight:0}};ItemUtil.equipmentDict[name]=true;
        }
        ItemUtil.itemDataDict["61计划星座机缘箱"]={name:"61计划星座机缘箱",type:"消耗品",use:"礼包",data:{level:0,weight:0}};
        var itemUseApi:Object=org.flashNight.arki.item.ItemUseService;var oldValidator:Function=itemUseApi._contextValidator;
        try {
            run.type61Constellations={光剑天秤:true};run.type61Claims.TUTORIAL=true;run.seed=17;
            var filtered:Object=org.flashNight.arki.item.Cf6ConstellationPolicy.constellationRecipe("61计划星座机缘箱",recipe);
            check(filtered.entries.length==4 && filtered.entries[0].itemName!="光剑天秤","saved tutorial grant excludes the starting constellation after it leaves inventory");
            check(filtered.totalWeight==30 && filtered.entries[3].weight==3,"three remaining common weapons retain exactly ten percent rare weight");
            var locations:Array=[_root.物品栏.背包,_root.物品栏.装备栏,_root.物品栏.仓库,_root.物品栏.战备箱];
            for(var c:Number=0;c<locations.length;c++) {
                locations[c].remove(48);locations[c].add(48,BaseItem.create("光斧金牛",1));
                filtered=org.flashNight.arki.item.Cf6ConstellationPolicy.constellationRecipe("61计划星座机缘箱",recipe);
                check(filtered.entries.length==3 && filtered.totalWeight==20,"held constellation excluded in container "+c);
                locations[c].remove(48);
            }
            run.type61Constellations={光剑天秤:true,光斧金牛:true,光刀狮子:true};
            filtered=org.flashNight.arki.item.Cf6ConstellationPolicy.constellationRecipe("61计划星座机缘箱",recipe);
            check(filtered.entries.length==2 && filtered.entries[0].itemName=="光刃摩羯" && filtered.totalWeight==10 && filtered.entries[1].weight==1,"one missing common still leaves blood sword at ten percent");
            run.type61Constellations.光刃摩羯=true;
            filtered=org.flashNight.arki.item.Cf6ConstellationPolicy.constellationRecipe("61计划星座机缘箱",recipe);
            check(filtered.entries.length==5 && filtered.totalWeight==40,"exhausted common set restores duplicates without forcing a rare sword");
            run.type61Constellations.血色光剑天秤=true;
            filtered=org.flashNight.arki.item.Cf6ConstellationPolicy.constellationRecipe("61计划星座机缘箱",recipe);
            check(filtered.entries.length==4 && filtered.totalWeight==4,"owned blood sword is never awarded again");
            run.routeId="historical";
            check(org.flashNight.arki.item.Cf6ConstellationPolicy.constellationRecipe("61计划星座机缘箱",recipe)===recipe,"other routes retain the original pack recipe");run.routeId="type61";
            check(org.flashNight.arki.item.Cf6ConstellationPolicy.constellationRecipe("其他礼包",recipe)===recipe,"unrelated packs retain their own randomness");
            run.type61Constellations={光剑天秤:true};
            ItemUtil.itemDataDict["血色光剑天秤"]={name:"血色光剑天秤",type:"武器",use:"刀",data:{level:35,weight:0}};ItemUtil.equipmentDict["血色光剑天秤"]=true;
            ItemUtil.itemDataDict["61计划星座机缘箱"].data.rewardPack={mode:"chooseOne",entries:{entry:recipe.entries}};
            bag.remove(49);bag.add(49,BaseItem.create("61计划星座机缘箱",4));InventoryPanelService.invalidateExternalSlot("背包",49);
            ItemUseService.setContextValidator(function():Object {return {success:true};});ItemUseService.setRandomValuesForTests([0,0,0,0,0,0]);
            var request:Object=starRequest("type61.star.pending",3);
            var result:Object=ItemUseService.execute("stashOpenMany",request);
            check(!result.success && result.error=="commit_pending" && bag.getItem(49).value==1,"three star boxes consume once in the same frozen save candidate");
            var seen:Object=_root._saveExt.bookRun.type61Constellations;
            check(seen.光剑天秤 && seen.光斧金牛 && seen.光刀狮子 && seen.光刃摩羯 && seen.血色光剑天秤!==true,"multi-open fills all three missing common weapons without duplicates");
            var frozen:String=new LiteJSON().stringify(seen),packed:Number=_archive.packs;
            ItemUseService.setRandomValuesForTests([39,0]);ArchiveFixture.loseReply(_archive);complete("confirmed");
            check(RewardStashService.resume("type61.star.pending").success && new LiteJSON().stringify(_root._saveExt.bookRun.type61Constellations)==frozen && _archive.packs==packed,"pending confirmation saves original star ledger without reroll or repack");
            check(ItemUseService.execute("stashOpenMany",request).success && bag.getItem(49).value==1,"same star operation replays only its durable receipt");
            check(_archive.image.ext.bookRun.type61Constellations.光刃摩羯===true,"full-save image includes the constellation ledger");
            bag.remove(49);bag.add(49,BaseItem.create("61计划星座机缘箱",2));InventoryPanelService.invalidateExternalSlot("背包",49);
            _root._saveExt.bookRun.type61Constellations={};
            var prior:Object=PersistedSnapshot.clone(_root._saveExt.bookRun);
            ItemUseService.setOpenManyFaultForTests("receipt",0);ItemUseService.setRandomValuesForTests([0,0,0,0]);
            result=ItemUseService.execute("stashOpenMany",starRequest("type61.star.rollback",2));
            check(!result.success && bag.getItem(49).value==2 && ObjectUtil.deepEquals(_root._saveExt.bookRun,prior) && RewardStashService.pendingOperationId()=="","unexposed failure rolls back both boxes and the star history");
        } finally {
            ItemUseService.setOpenManyFaultForTests("",0);ItemUseService.setRandomValuesForTests(null);
            var pendingStar:String=RewardStashService.pendingOperationId();
            ItemUseService.setContextValidator(oldValidator);
            if (pendingStar != "" && (pendingStar != "type61.star.pending" && pendingStar != "type61.star.rollback"
                    || !RewardStashService.resume(pendingStar).success)) throw new Error("star fixture did not settle");
            if (RewardStashService.pendingOperationId() != "" || _root.存档系统 !== assets.save)
                throw new Error("star fixture cannot restore another save owner");
            // The synthetic book run replaced the extension. Retire its fixture owner before restoring initial assets.
            _root._saveExt=assets.ext;
            if (!ItemUtil.restorePlayerAssetSnapshot(assets)) throw new Error("star fixture asset restore failed");
            _root._saveExt=ext;
        }
    }
    private static function testTaskTurnIn(sm:SaveManager):Void {
        var bag:Object = _root.物品栏.背包;
        for (var b:Number = 0; b < 50; b++) bag.add(b, BaseItem.create("暂存测试装备", 2));
        _root.tasks_to_do = [{id:"stash.test.quest", requirements:{challenge:{finished:false}}}];
        _root.tasks_finished = []; _root.task_chains_progress = {};
        _root.等级限制 = 3; _root.__stashGrowthNotices = 0;
        _root.根据等级得升级所需经验 = function(level:Number):Number { return level * 10; };
        _root.根据等级计算获得技能点 = function(level:Number):Number { return level; };
        _root.taskCompleteCheck = function(index:Number):Boolean { return true; };
        _root.isChallengeMode = function():Boolean { return false; };
        _root.提交任务完成状态 = function(id:String, chain:Object):Void { _root.tasks_finished.push(id); };
        _root.投影已提交任务成长 = function(before:Number):Void { _root.__stashGrowthNotices++; throw new Error("optional_projection"); };
        TaskUtil.tasks = {};
        TaskUtil.tasks["stash.test.quest"] = {id:"stash.test.quest", rewards:["暂存测试装备#5#二阶", "暂存测试装备#6", "经验值#35", "技能点#3"],
            finish_submit_items:["暂存测试装备##1"], challenge:{rewards:[]}, finish_conversation:"完成"};
        var token:String = TaskRewardCommit.instanceToken(_root.tasks_to_do[0]);
        var count:Number = RewardStashService.peek().entries.length;
        check(!TaskRewardCommit.finish(0, token) && _root.tasks_to_do.length == 0 && _root.tasks_finished.length == 1,
            "submitted task keeps completion inside original candidate");
        check(_root.等级 == 3 && _root.经验值 == 35 && _root.技能点数 == 8 && _root.__stashGrowthNotices == 0
            && RewardStashService.peek().entries.length == count + 1,"exposed task keeps growth without premature notices");
        ArchiveFixture.loseReply(_archive);
        var attempts:Number = _archive.count;
        var heldOperation:String = RewardStashService.pendingOperationId();
        check(!TaskRewardCommit.finish(0, token) && RewardStashService.pendingOperationId() == heldOperation && _root.__stashGrowthNotices == 0,
            "second task command cannot prepare another candidate");
        check(RewardInboxService.inboxSummary().remainingCount == count && RewardStashService.page(0).total == count,
            "pending badge and page expose committed stock only");
        complete("confirmed");
        check(RewardStashService.resume(RewardStashService.pendingOperationId()).success && _root.tasks_to_do.length == 0
            && _root.tasks_finished.length == 1, "task pending resolves completion exactly once");
        check(_root.等级 == 3 && _root.经验值 == 35 && _root.技能点数 == 8 && _root.__stashGrowthNotices == 1,
            "task growth is durable before a throwing optional projection");
        check(RewardStashService.peek().entries.length == count + 1 && bag.getItem(0).value.level == 5
            && bag.getItem(0).value.tier == "二阶", "turn-in freed slot receives full equipment and other reward is stashed");
        check(_archive.count == attempts && !TaskRewardCommit.finish(0, token),
            "task uses one candidate and one query without repeat grant");
    }

    private static function testLegacyK(sm:SaveManager):Void {
        var rows:Array = [];
        for (var i:Number = 0; i < 45; i++) rows.push([i,"暂存测试装备",0,0,3]);
        _root.商城已购买物品 = rows;
        var shop:Object = {purchasedToken:"k.before"};
        shop.buildPurchasedSnapshot = function():Object {
            var fingerprints:Array = [];
            for (var i:Number = 0; i < _root.商城已购买物品.length; i++) fingerprints.push("row." + _root.商城已购买物品[i][0]);
            return {success:true,purchased:_root.商城已购买物品,fingerprints:fingerprints};
        };
        shop.rotatePurchasedToken = function():Void { this.purchasedToken += ".next"; };
        _root.UI系统 = {商城WebView:shop};
        var before:Number = RewardStashService.peek().entries.length;
        var store:Object = RewardStashService.peek();
        var rev:Number = store.commitRevision; var id:String = store.storeId;
        check(!RewardStashService.migrate("k.false", id, rev).success && _root.商城已购买物品.length == 5
            && shop.purchasedToken == "k.before.next" && RewardStashService.peek().entries.length == before + 40,
            "exposed K migration retains frozen moved rows and token");
        complete("confirmed");
        check(RewardStashService.resume("k.false").success && _root.商城已购买物品.length == 5
            && RewardStashService.peek().entries.length == before + 40, "K migration bounds first commit to forty rows");
        check(RewardStashService.migrate("k.false", id, rev).success && _root.商城已购买物品.length == 5,
            "K committed operation replays without consuming next rows");
        check(confirm(RewardStashService.migrate("k.5", id, RewardStashService.peek().commitRevision)).success
            && RewardStashService.peek().entries.length == before + 45, "K migration drains remaining rows without charging again");
        check(_archive.image.shop.商城已购买物品.length == 0 && _archive.image.商城已购买物品===undefined,
            "legacy migration empties the canonical purchased list with no second authority");
    }

    private static function testPacks(sm:SaveManager):Void {
        ItemUtil.itemDataDict["暂存测试礼包"] = {name:"暂存测试礼包", displayname:"测试礼包", icon:"a", type:"消耗品",use:"礼包",
            data:{level:1,rewardPack:{mode:"fixed",entries:{entry:{itemName:"暂存测试材料",quantityMin:2,quantityMax:2}}}}};
        _root.物品栏.背包.remove(20);
        _root.物品栏.背包.add(20, BaseItem.create("暂存测试礼包", 4));
        ItemUseService.setContextValidator(function(panel:String,generation:Number):Object { return {success:true}; });
        var snapshot:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
        var store:Object = RewardStashService.peek();
        var owned:Number = _root.收集品栏.材料.getValue("暂存测试材料");
        var request:Object = {task:"cmd", action:"itemUseStashOpenMany", callId:1,v:2,panelInstanceId:"test.stash",sessionGeneration:1,
            operationId:"packs.3",storeId:store.storeId,expectedRevision:store.commitRevision,count:3,
            source:{physicalSlot:20,slotLease:String(snapshot.slots[20].slotLease),itemName:"暂存测试礼包",backpackVersion:Number(snapshot.containerVersion)}};
        var result:Object = ItemUseService.execute("stashOpenMany",request);
        check(!result.success && result.error == "commit_pending" && _root.物品栏.背包.getItem(20).value == 1,
            "multi-pack freezes three rolls and deducts three in one candidate");
        complete("confirmed");
        check(RewardStashService.resume(RewardStashService.pendingOperationId()).success
            && _root.收集品栏.材料.getValue("暂存测试材料") == owned + 6,
            "multi-pack pending resumes direct material rewards without reroll");
        result = ItemUseService.execute("stashOpenMany",request);
        check(result.success && result.data.packages.length == 3 && _root.物品栏.背包.getItem(20).value == 1,
            "multi-pack exact replay returns original receipt without another deduction");
        testPackBoundaries(sm);
        ItemUseService.setContextValidator(null);
    }

    private static function packRequest(op:String, count:Number):Object {
        var snap:Object = InventoryPanelService.buildExternalSnapshot("背包",0,50);
        var store:Object = RewardStashService.peek();
        return {task:"cmd",action:"itemUseStashOpenMany",callId:1,v:2,panelInstanceId:"test.stash",sessionGeneration:1,
            operationId:op,storeId:store.storeId,expectedRevision:store.commitRevision,count:count,
            source:{physicalSlot:20,slotLease:String(snap.slots[20].slotLease),itemName:"暂存测试礼包",backpackVersion:Number(snap.containerVersion)}};
    }

    private static function testPackBoundaries(sm:SaveManager):Void {
        var bag:Object = _root.物品栏.背包;
        bag.remove(20); bag.add(20,BaseItem.create("暂存测试礼包",64));
        InventoryPanelService.invalidateExternalSlot("背包",20);
        var invalid:Array = [0,1,65,NaN,"3"];
        var owned:Number = _root.收集品栏.材料.getValue("暂存测试材料");
        var initial:Number = _archive.count;
        for(var i:Number=0;i<invalid.length;i++) {
            var bad:Object = packRequest("invalid."+i,3); bad.count=invalid[i];
            var rejected:Object = ItemUseService.execute("stashOpenMany",bad);
            check(!rejected.success && _archive.count == initial && bag.getItem(20).value == 64,
                "v2 pack count rejects without write "+i);
        }
        var extra:Object = packRequest("invalid.extra",3); extra.untrusted=true;
        check(!ItemUseService.execute("stashOpenMany",extra).success && bag.getItem(20).value == 64,"v2 pack rejects extra envelope fields");
        var faults:Array = ["append","receipt","false","throw"];
        for(var f:Number=0;f<faults.length;f++) {
            var before:Object = PersistedSnapshot.clone(RewardStashService.peek());
            var req:Object = packRequest("fault."+f,3);
            var materialBefore:Number = _root.收集品栏.材料.getValue("暂存测试材料");
            ItemUseService.setOpenManyFaultForTests(faults[f],1);
            _archive.failCapture=faults[f]=="throw";
            var result:Object = ItemUseService.execute("stashOpenMany",req);
            if (faults[f] == "false" || faults[f] == "throw") {
                check(!result.success && result.error == "commit_pending" && bag.getItem(20).value == 61
                    && RewardStashService.pendingOperationId() != "" && _root.收集品栏.材料.getValue("暂存测试材料") == materialBefore + 6,
                    "exposed pack retains frozen rolls and source consumption at "+faults[f]);
                if (faults[f]=="false") ArchiveFixture.loseReply(_archive);
                complete("not_committed");
                if (bag.getItem(20).value!=64 || !ObjectUtil.deepEquals(RewardStashService.peek(),before)
                        || _root.收集品栏.材料.getValue("暂存测试材料")!=materialBefore
                        || RewardStashService.query(req).state!="not_committed")
                    throw new Error("stash_pack_rejection_" + faults[f]);
            } else {
                check(!result.success && bag.getItem(20).value == 64 && ObjectUtil.deepEquals(RewardStashService.peek(),before)
                    && RewardStashService.pendingOperationId() == "" && _root.收集品栏.材料.getValue("暂存测试材料") == materialBefore,
                    "unexposed pack rollback including directly admitted materials at "+faults[f]);
            }
        }
        ItemUseService.setOpenManyFaultForTests("",0);
        var request:Object = packRequest("packs.64",64);
        initial = _archive.count;
        var committed:Object = submitPanel("stashOpenMany",request);
        check(committed.success && committed.data.packages.length == 64 && bag.getItem(20) == null
            && _root.收集品栏.材料.getValue("暂存测试材料") == owned+128
            && _archive.count == initial+1,"v2 sixty-four packs directly admit materials with one save");
        var conflict:Object = PersistedSnapshot.clone(request); conflict.count=2;
        check(!ItemUseService.execute("stashOpenMany",conflict).success
            && _archive.count == initial+1,"v2 same operation with changed payload cannot append");
        var query:Object = {storeId:request.storeId,expectedRevision:request.expectedRevision,operationId:request.operationId};
        RewardInboxService.resetSession();
        check(RewardStashService.query(query).state == "committed" && ItemUseService.execute("stashOpenMany",request).success
            && _archive.count == initial+1,"v2 receipt survives authority reset and lost response");
        bag.add(20,BaseItem.create("暂存测试礼包",2)); InventoryPanelService.invalidateExternalSlot("背包",20);
        ItemUtil.itemDataDict["暂存测试礼包"].data.rewardPack={mode:"independent",entries:{entry:{itemName:"暂存测试材料",quantityMin:1,quantityMax:1,chanceNumerator:1,chanceDenominator:2}}};
        ItemUseService.setRandomValuesForTests([1,1]);
        var zero:Object=submitPanel("stashOpenMany",packRequest("packs.zero",2));
        ItemUseService.setRandomValuesForTests(null);
        check(zero.success && zero.data.packages.length == 2 && zero.data.packages[0].entryCount == 0
            && bag.getItem(20) == null && _root.收集品栏.材料.getValue("暂存测试材料") == owned+128,
            "zero-hit packs consume exactly their source and retain empty receipt descriptors");
        check(!ItemUseService.execute("stashOpenMany",request).success
            && _root.收集品栏.材料.getValue("暂存测试材料") == owned+128,
            "forgotten v2 operation remains stale after a later commit");
        var legacy:Object = {v:1,operationId:"retired.fresh"};
        check(ItemUseService.execute("openMany",legacy).error == "unsupported_version"
            && _root.收集品栏.材料.getValue("暂存测试材料") == owned+128,"v1 fresh pack write is retired without asset changes");
        // Two full packs free one slot: one equipment enters it, the second stays in stash.
        ItemUtil.itemDataDict["暂存测试礼包"].data.rewardPack = {mode:"fixed",entries:{entry:{itemName:"暂存测试装备",quantityMin:1,quantityMax:1}}};
        for (var fill:Number = 0; fill < 50; fill++) { bag.remove(fill); bag.add(fill, BaseItem.create("暂存测试装备", 2)); }
        bag.remove(20); bag.add(20, BaseItem.create("暂存测试礼包", 2));
        InventoryPanelService.invalidateExternalSlot("背包",20);
        var gearBefore:Number = RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试装备");
        var splitRequest:Object = packRequest("packs.split", 2);
        var split:Object = ItemUseService.execute("stashOpenMany", splitRequest);
        check(!split.success && split.error == "commit_pending" && bag.getItem(20).name == "暂存测试装备"
            && RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试装备") == gearBefore + 1,
            "exposed full-pack delivery retains consumed slot and frozen overflow");
        complete("confirmed");
        split = RewardStashService.resume("packs.split");
        check(split.success && bag.getItem(20).name == "暂存测试装备"
            && RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试装备") == gearBefore + 1,
            "consumed last pack frees a destination and only overflow enters stash");
        check(ItemUseService.execute("stashOpenMany", splitRequest).success
            && RewardStashStore.ownedQuantity(RewardStashService.peek(), "暂存测试装备") == gearBefore + 1,
            "direct and overflow pack delivery share one replay-safe receipt");
    }

    private static function testSummaryPurity():Void {
        var prior:Object = _root._saveExt;
        _root._saveExt = undefined;
        var first:Object = RewardInboxService.inboxSummary();
        check(first.remainingCount == 0 && _root._saveExt === undefined, "empty badge never creates save extension");
        var page:Object = RewardStashService.page(0);
        check(page.success && !page.migrationRequired && _root._saveExt === undefined, "empty page never migrates or opens authority");
        var filtered:Object = RewardStashService.page(0, {major:"weapon"});
        check(filtered.success && filtered.total == 0 && filtered.unfilteredTotal == 0
            && filtered.entries.length == 0 && filtered.filterSpec.major == "weapon"
            && filtered.filterFacets.length == 0 && filtered.filterItemCount == 0
            && filtered.setFacets.length == 0 && _root._saveExt === undefined,
            "empty filtered page stays a pure read without extension or authority");
        var rejected:Object = RewardStashService.page(0, {major:"bogus"});
        check(!rejected.success && rejected.error == "invalid_payload" && _root._saveExt === undefined,
            "unknown filter major rejects before any materialization");
        _root._saveExt = prior;
    }
    private static function testSaveFence():Void {
        var sm:SaveManager = SaveManager.getInstance();
        var keys:Array = ["savePath", "允许存档", "角色名", "等级", "基础身价值", "身价", "存档系统", "mydata", "_saveExt", "暂停", "UpdateTaskProgress", "经验值", "技能点数"];
        var before:Object = {};
        for (var i:Number = 0; i < keys.length; i++) before[keys[i]] = _root[keys[i]];
        var slot:String = fixtureSlot("fence");
        _root.savePath = slot; _root.允许存档 = true; _root.角色名 = "RewardStashTest";
        _root.等级 = 1; _root.基础身价值 = 1000; _root.存档系统 = {dirtyMark:false};
        // 以合法的初始角色进入 flush 结果未知分支，避免在组包验证时就被拒绝。
        _root.经验值 = 0; _root.技能点数 = 0;
        _root._saveExt = {}; _root.mydata = {proof:"root-before"};
        _root.UpdateTaskProgress = function():Void {};
        _archive=ArchiveFixture.begin();
        try {
            var beforeRev:Number=sm.saveStatus().rev;
            var state:Object={done:0};
            var callback:Function=function(status:String,proof:Object,domain:Object):Void {
                domain.done++;
                domain.status=status;
                domain.operation=proof.operationId;
                domain.unlocked=SaveManager.getInstance().canBeginCheckpoint();
            };
            check(sm.beginRewardCommit("negative",function(committed:Boolean):Boolean {
                if (!committed) delete _root._saveExt.marker;
                return true;
            },null), "candidate admitted before domain write");
            _root._saveExt.marker = "candidate";
            check(sm.commitRewardCandidate("negative","reward.stash_take",null,callback,state) == "pending",
                "accepted request awaits an explicit receipt");
            check(_archive.image.ext.marker == "candidate" && sm.hasRewardCommitPending()
                && state.done===0 && !sm.cancelRewardCommit("negative"), "submitted candidate is not cancellable");
            var rejectedExchange:Object=_archive.exchange;
            complete("not_committed");
            check(sm.resolveRewardCommit("negative") == "not_committed" && _root._saveExt.marker===undefined
                && sm.saveStatus().rev===beforeRev && state.done===1 && state.unlocked && state.status=="not_committed",
                "definitive rejection restores the old image before one unlocked callback");

            // 模拟恢复时在分配副本前中断，只有第二次本地恢复成功后才能释放原锁。
            sm.beginRewardCommit("restore-image",function(committed:Boolean):Boolean {
                this.attempts++;
                if (this.attempts===1) return false;
                _root.mydata=PersistedSnapshot.cloneData(this.before);
                return !committed && _root.mydata.proof==="root-before";
            },{attempts:0,before:{proof:"root-before"}});
            _root.mydata={proof:"prepared-root"};
            var cancelled:Boolean=sm.cancelRewardCommit("restore-image");
            check(!cancelled && sm.hasRewardCommitPending() && _root.mydata.proof=="prepared-root",
                "failed local restoration holds the original candidate");
            check(sm.cancelRewardCommit("restore-image") && sm.resolveRewardCommit("restore-image")=="not_committed"
                && _root.mydata.proof=="root-before" && !sm.hasRewardCommitPending() && _archive.count==1,
                "restore retry recovers the before-image without sending");

            check(sm.beginRewardCommit("pending",null,null),"pending candidate admitted");
            check(sm.commitRewardCandidate("pending","reward.stash_take",null,callback,state)=="pending",
                "independent operation accepted after rejection");
            check(sm.hasRewardCommitPending() && !sm.beginRewardCommit("competing",null,null),
                "pending blocks competing candidate");
            check(sm.checkpoint("manual_save",{kind:"manual"})=="busy" && !sm.loadAll(),
                "pending blocks ordinary save and role load");
            PauseManager.set(false,"webpanel:release");
            check(_root.暂停===true,"panel close cannot resume unresolved assets");
            var packed:Number=_archive.packs;
            var sent:Number=_archive.count;
            var original:Object=_archive.last;
            ArchiveFixture.loseReply(_archive);
            check(sm.resolveRewardCommit("pending")=="pending" && !sm.cancelRewardCommit("pending")
                && state.done===1 && _archive.count===sent, "unknown result never cancels or republishes");
            rejectedExchange.reply={success:true,status:"confirmed",operationId:"negative"};
            rejectedExchange.complete=true;
            SaveManager.pump();
            check(sm.resolveRewardCommit("pending")=="pending" && state.done===1
                && _archive.count===sent,"late prior reply cannot complete a new write");
            complete("confirmed");
            check(sm.resolveRewardCommit("pending")=="committed" && !sm.hasRewardCommitPending()
                && state.status=="confirmed" && state.done===2 && state.unlocked && state.operation=="pending",
                "same candidate resolves once after an exact query");
            check(_archive.packs===packed && _archive.count===sent && _archive.queries===1
                && _archive.last.commitId===original.commitId && _archive.last.operationId===original.operationId
                && _archive.last.attempt===original.attempt, "unknown result uses the original proof without repacking");
            check(_root.暂停===false,"resolved save restores requested pause value");
            check(!ArchiveFixture.complete(_archive,"confirmed") && state.done===2
                && sm.saveStatus().rev===beforeRev+1, "repeated completion does not replay callbacks or advance revision");
        } finally {
            endArchive();
            for (var j:Number=0;j<keys.length;j++) _root[keys[j]]=before[keys[j]];
        }
    }

    private static function testTargetedTakeAndPageFilter():Void {
        var keys:Array = ["savePath", "允许存档", "角色名", "等级", "基础身价值", "身价", "存档系统", "mydata", "_saveExt", "暂停", "UpdateTaskProgress", "物品栏", "收集品栏", "金钱", "虚拟币", "经验值", "技能点数", "gameworld", "主角被动技能", "商城已购买物品", "UI系统"];
        var previous:Object = {};
        for (var i:Number = 0; i < keys.length; i++) previous[keys[i]] = _root[keys[i]];
        var metadata:Object = ItemUtil.itemDataDict;
        var equipmentMetadata:Object = ItemUtil.equipmentDict;
        var material:Object = ItemUtil.materialDict;
        var information:Object = ItemUtil.informationMaxValueDict;
        var sm:SaveManager = SaveManager.getInstance();
        var slot:String = fixtureSlot("target");
        _root.savePath = slot; _root.允许存档 = true; _root.角色名 = "StashTargetTest";
        _root.等级 = 1; _root.基础身价值 = 1000; _root.金钱 = 0; _root.虚拟币 = 0;
        _root.经验值 = 0; _root.技能点数 = 0; _root.商城已购买物品 = [];
        _root.存档系统 = {dirtyMark:false}; _root._saveExt = {}; _root.主角被动技能 = {};
        _root.UpdateTaskProgress = function():Void {};
        _root.物品栏 = {};
        var containers:Array = ["背包", "药剂栏", "装备栏", "仓库", "战备箱"];
        for (var c:Number = 0; c < containers.length; c++) _root.物品栏[containers[c]] = new org.flashNight.arki.item.itemCollection.ArrayInventory(null, 50);
        _root.收集品栏 = {材料:new org.flashNight.arki.item.itemCollection.DictCollection(null), 情报:new org.flashNight.arki.item.itemCollection.InformationCollection(null)};
        ItemUtil.itemDataDict = {暂存测试材料:{name:"暂存测试材料", type:"收集品", use:"材料", displayname:"测试材料", icon:"a", data:{level:1}},
            暂存测试装备:{name:"暂存测试装备", type:"武器", use:"长枪", displayname:"测试装备", icon:"b", data:{level:1}},
            暂存测试补给:{name:"暂存测试补给", type:"消耗品", use:"补给", displayname:"测试补给", icon:"c", data:{level:1}}};
        ItemUtil.equipmentDict = {暂存测试装备:true};
        ItemUtil.materialDict = {暂存测试材料:true}; ItemUtil.informationMaxValueDict = {};
        RewardInboxService.resetForTests();
        ItemUseService.setContextValidator(function(panel:String,generation:Number):Object { return {success:true}; });
        var findEntry:Function = function(name:String):Object {
            var stash:Object = RewardStashService.peek();
            for (var i:Number = 0; i < stash.entries.length; i++) {
                if (String(stash.entries[i].item.name) == name) return stash.entries[i];
            }
            return null;
        };
        var targetFor:Function = function(slotIndex:Number):Object {
            var snap:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
            return {containerId:"背包", slot:slotIndex,
                expectedLease:String(snap.slots[slotIndex].slotLease)};
        };
        var takeRequest:Function = function(op:String, entry:Object, qty:Number, target:Object):Object {
            var stash:Object = RewardStashService.peek();
            var request:Object = {task:"cmd", action:"itemUseStashTake", callId:1, v:2,
                panelInstanceId:"test.stash", sessionGeneration:1,
                operationId:op, storeId:String(stash.storeId), expectedRevision:Number(stash.commitRevision),
                entries:[{entryId:String(entry.entryId), revision:Number(entry.revision), quantity:qty}]};
            if (target !== undefined) request.target = target;
            return request;
        };
        try {
            _archive=ArchiveFixture.begin();
            var context:Object = {source:"test", operationId:"target.seed"};
            check(RewardStashService.begin("target.seed", context, null, null), "target seed candidate starts");
            var seeded:Boolean = RewardStashService.admit([
                {name:"暂存测试补给", value:9, lastUpdate:1},
                {name:"暂存测试装备", value:{level:3, tier:"一阶", mods:["瞄准"], shots:12}, lastUpdate:7},
                {name:"暂存测试材料", value:6, lastUpdate:2}], false, true, context);
            check(seeded && confirm(RewardStashService.end("target.seed", {success:true}, "reward.map_stash")).success
                && RewardStashService.peek().entries.length == 3, "seed stash rows for targeted take");

            var page:Object = RewardStashService.page(0, {major:"consumable"});
            check(page.success && page.total == 1 && page.unfilteredTotal == 3
                && page.entries.length == 1 && String(page.entries[0].item.name) == "暂存测试补给"
                && String(page.filterSpec.major) == "consumable" && page.filterItemCount == 3
                && page.filterFacets.length > 0 && page.setFacets.length == 0,
                "filtered stash page scans all entries then pages the matches");
            check(RewardStashService.page(0, {major:"weapon"}).total == 1
                && RewardStashService.page(0, {major:"collection"}).total == 1
                && RewardStashService.page(0, {branch:"set", setId:"不存在套装"}).total == 0
                && RewardStashService.page(0, {major:"material"}).total == 0,
                "shared taxonomy classifies stash rows by major and set branch");
            check(RewardStashService.page(32, {major:"consumable"}).success
                && RewardStashService.page(32, {major:"consumable"}).entries.length == 0,
                "filtered page beyond hit count returns an empty bounded window");
            var badSpec:Object = RewardStashService.page(0, {major:"all", use:"补给"});
            var looseSpec:Object = RewardStashService.page(0, "consumable");
            var foreignKey:Object = RewardStashService.page(0, {major:"consumable", note:"n"});
            var crossBranch:Object = RewardStashService.page(0, {branch:"set", major:"weapon"});
            var straySetId:Object = RewardStashService.page(0, {major:"consumable", setId:"x"});
            var typedValue:Object = RewardStashService.page(0, {major:1});
            check(!badSpec.success && badSpec.error == "invalid_payload",
                "filterSpec failing normalization is rejected before any read side effect");
            check(!looseSpec.success && looseSpec.error == "invalid_payload"
                && !foreignKey.success && foreignKey.error == "invalid_payload"
                && !crossBranch.success && crossBranch.error == "invalid_payload"
                && !straySetId.success && straySetId.error == "invalid_payload"
                && !typedValue.success && typedValue.error == "invalid_payload",
                "stash filterSpec enforces strict object shape, known keys and string values");
            var pageReq:Object = {task:"cmd", action:"itemUseStashPage", callId:1, v:2,
                panelInstanceId:"test.stash", sessionGeneration:1, offset:0,
                filterSpec:{major:"consumable"}};
            var pageRes:Object = ItemUseService.execute("stashPage", pageReq);
            check(pageRes.success && pageRes.data.total == 1
                && String(pageRes.data.filterSpec.major) == "consumable",
                "stashPage envelope carries filterSpec and echoes the normalized spec");
            var badPage:Object = {task:"cmd", action:"itemUseStashPage", callId:1, v:2,
                panelInstanceId:"test.stash", sessionGeneration:1, offset:0,
                filterSpec:["consumable"]};
            check(ItemUseService.execute("stashPage", badPage).error == "invalid_payload",
                "stashPage envelope rejects non-object filterSpec");
            var nullSpecPage:Object = {task:"cmd", action:"itemUseStashPage", callId:1, v:2,
                panelInstanceId:"test.stash", sessionGeneration:1, offset:0,
                filterSpec:null};
            check(ItemUseService.execute("stashPage", nullSpecPage).error == "invalid_payload"
                && RewardStashService.page(0, null).error == "invalid_payload",
                "explicit null filterSpec is rejected at envelope and service, never treated as absent");

            var bag:Object = _root.物品栏.背包;
            bag.add(0, BaseItem.create("暂存测试补给", 10));
            var mergeReq:Object = takeRequest("take.merge", findEntry("暂存测试补给"), 4, targetFor(0));
            var res:Object = submitPanel("stashTake", mergeReq);
            check(res.success && res.data.accepted.length == 1 && res.data.blocked.length == 0
                && res.data.accepted[0].slot == 0 && String(res.data.accepted[0].destination) == "背包"
                && bag.getItem(0).value == 14 && findEntry("暂存测试补给").item.value == 5,
                "targeted take merges same-name stack at the leased slot");
            var replay:Object = ItemUseService.execute("stashTake", mergeReq);
            check(replay.success && replay.data.accepted.length == 1 && replay.data.accepted[0].slot == 0
                && bag.getItem(0).value == 14 && findEntry("暂存测试补给").item.value == 5,
                "targeted take replays its committed receipt without a second write");
            var legacyFp:String = RewardStashService.takeFingerprint(
                {storeId:"s", expectedRevision:3, entries:[{entryId:"e", revision:1, quantity:2}]});
            var targetFp:String = RewardStashService.takeFingerprint(
                {storeId:"s", expectedRevision:3,
                    target:{containerId:"背包", slot:7, expectedLease:"L"},
                    entries:[{entryId:"e", revision:1, quantity:2}]});
            check(legacyFp == new LiteJSON().stringify(["take.v2","s",3,["e",1,2]])
                && targetFp.indexOf("\"target\"") >= 0 && targetFp != legacyFp,
                "legacy take fingerprint stays byte-identical while target joins the digest");
            var noTarget:Object = takeRequest("take.merge", findEntry("暂存测试补给"), 4, undefined);
            var conflict:Object = ItemUseService.execute("stashTake", noTarget);
            check(!conflict.success && conflict.error == "stale_stash"
                && findEntry("暂存测试补给").item.value == 5,
                "same operationId without target cannot replay a targeted receipt");
            check(RewardStashService.query({storeId:mergeReq.storeId,
                expectedRevision:mergeReq.expectedRevision,
                operationId:"take.merge"}).state == "committed",
                "stashQuery resolves the targeted take from its original operation");

            var equipEntry:Object = findEntry("暂存测试装备");
            res = submitPanel("stashTake",
                takeRequest("take.equip", equipEntry, 1, targetFor(2)));
            var placed:Object = bag.getItem(2);
            check(res.success && res.data.accepted[0].slot == 2 && placed != null
                && placed.value.level == 3 && placed.value.tier == "一阶"
                && placed.value.mods[0] == "瞄准" && placed.value.shots == 12
                && findEntry("暂存测试装备") == null,
                "targeted take preserves the complete equipment instance at the leased empty slot");

            res = submitPanel("stashTake",
                takeRequest("take.split", findEntry("暂存测试补给"), 2, targetFor(4)));
            check(res.success && res.data.accepted[0].slot == 4 && bag.getItem(4).value == 2
                && findEntry("暂存测试补给").item.value == 3,
                "targeted take splits the requested quantity onto the empty slot");

            var staleTarget:Object = targetFor(5);
            bag.add(5, BaseItem.create("暂存测试补给", 1));
            res = submitPanel("stashTake",
                takeRequest("take.stale", findEntry("暂存测试材料"), 1, staleTarget));
            check(res.success && res.data.accepted.length == 0
                && String(res.data.blocked[0].reason) == "target_stale"
                && findEntry("暂存测试材料").item.value == 6 && bag.getItem(5).value == 1,
                "bag mutation after the snapshot blocks the take as target_stale");
            res = submitPanel("stashTake",
                takeRequest("take.occupied", findEntry("暂存测试材料"), 1, targetFor(0)));
            check(res.success && String(res.data.blocked[0].reason) == "target_occupied"
                && bag.getItem(0).value == 14 && findEntry("暂存测试材料").item.value == 6,
                "different-name occupant blocks as target_occupied without writes");
            res = submitPanel("stashTake",
                takeRequest("take.incompatible", findEntry("暂存测试材料"), 1, targetFor(6)));
            check(res.success && String(res.data.blocked[0].reason) == "target_incompatible"
                && bag.getItem(6) == null && findEntry("暂存测试材料").item.value == 6,
                "material-routed item cannot be pinned into a backpack slot");
            bag.add(9, BaseItem.create("暂存测试材料", 7));
            res = submitPanel("stashTake",
                takeRequest("take.bypass", findEntry("暂存测试材料"), 1, targetFor(9)));
            check(res.success && String(res.data.blocked[0].reason) == "target_incompatible"
                && bag.getItem(9).value == 7 && findEntry("暂存测试材料").item.value == 6,
                "an anomalous same-name backpack stack never bypasses the domain routing gate");
            var equipOnStack:Object = takeRequest("take.equipstack", equipEntry, 1, targetFor(0));
            var staleRow:Object = ItemUseService.execute("stashTake", equipOnStack);
            check(!staleRow.success && staleRow.error == "stale_entry",
                "taken row identity cannot be taken again with a fresh target");

            var multi:Object = takeRequest("take.multi", findEntry("暂存测试材料"), 1, targetFor(7));
            multi.entries.push({entryId:String(findEntry("暂存测试补给").entryId),
                revision:Number(findEntry("暂存测试补给").revision), quantity:1});
            check(ItemUseService.execute("stashTake", multi).error == "invalid_payload"
                && bag.getItem(7) == null && findEntry("暂存测试补给").item.value == 3,
                "targeted take rejects more than one entry row");
            var wrongBox:Object = takeRequest("take.wrongbox", findEntry("暂存测试材料"), 1,
                {containerId:"仓库", slot:0, expectedLease:"x"});
            var extraKey:Object = takeRequest("take.extra", findEntry("暂存测试材料"), 1,
                {containerId:"背包", slot:0, expectedLease:"x", note:"n"});
            var badSlot:Object = takeRequest("take.badslot", findEntry("暂存测试材料"), 1,
                {containerId:"背包", slot:50, expectedLease:"x"});
            var noLease:Object = takeRequest("take.nolease", findEntry("暂存测试材料"), 1,
                {containerId:"背包", slot:0, expectedLease:""});
            check(ItemUseService.execute("stashTake", wrongBox).error == "invalid_payload"
                && ItemUseService.execute("stashTake", extraKey).error == "invalid_payload"
                && ItemUseService.execute("stashTake", badSlot).error == "invalid_payload"
                && ItemUseService.execute("stashTake", noLease).error == "invalid_payload",
                "envelope rejects non-backpack container, extra keys, out-of-range slot and empty lease");
            var direct:Object = {storeId:String(RewardStashService.peek().storeId),
                expectedRevision:Number(RewardStashService.peek().commitRevision),
                operationId:"take.directmulti",
                target:{containerId:"背包", slot:0, expectedLease:"x"},
                entries:[{entryId:"a", revision:1, quantity:1}, {entryId:"b", revision:1, quantity:1}]};
            check(RewardStashService.take(direct).error == "invalid_payload",
                "service-level take also enforces single-entry targeted placement");
            var nullTarget:Object = {storeId:String(RewardStashService.peek().storeId),
                expectedRevision:Number(RewardStashService.peek().commitRevision),
                operationId:"take.nulltarget", target:null,
                entries:[{entryId:String(findEntry("暂存测试材料").entryId),
                    revision:Number(findEntry("暂存测试材料").revision), quantity:1}]};
            check(RewardStashService.take(nullTarget).error == "invalid_payload"
                && findEntry("暂存测试材料").item.value == 6,
                "explicit null target is rejected instead of silently auto-routed");
            var envNull:Object = takeRequest("take.envnull", findEntry("暂存测试材料"), 1, null);
            check(ItemUseService.execute("stashTake", envNull).error == "invalid_payload"
                && findEntry("暂存测试材料").item.value == 6,
                "envelope rejects explicit null target without consuming the operationId");

            var pendReq:Object = takeRequest("take.pending", findEntry("暂存测试补给"), 3, targetFor(8));
            var pending:Object = ItemUseService.execute("stashTake", pendReq);
            ArchiveFixture.loseReply(_archive);
            check(!pending.success && pending.error == "commit_pending"
                && bag.getItem(8).value == 3 && RewardStashService.pendingOperationId() != "",
                "undecided save keeps the targeted take applied inside the frozen candidate");
            check(RewardStashService.page(0).total == 2
                && RewardStashService.page(0, {major:"material"}).total == 0,
                "pending page reads the committed before-image, filtered or not");
            complete("confirmed");
            check(RewardStashService.resume(RewardStashService.pendingOperationId()).success
                && bag.getItem(8).value == 3 && findEntry("暂存测试补给") == null
                && RewardStashService.page(0).total == 1,
                "resolved candidate settles the targeted take exactly once");
        } finally {
            endArchive();
            ItemUseService.setContextValidator(null);
            ItemUtil.itemDataDict = metadata; ItemUtil.equipmentDict = equipmentMetadata;
            ItemUtil.materialDict = material; ItemUtil.informationMaxValueDict = information;
            for (var j:Number = 0; j < keys.length; j++) _root[keys[j]] = previous[keys[j]];
            RewardInboxService.resetForTests();
        }
    }
}
