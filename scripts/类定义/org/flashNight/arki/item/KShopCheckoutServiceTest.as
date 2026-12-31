import org.flashNight.aven.test.*;
import org.flashNight.neur.Server.test.CheckpointFixture;

import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.item.itemCollection.DictCollection;
import org.flashNight.arki.item.PlayerAssetTransaction;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.Event.LifecycleEventDispatcher;

class org.flashNight.arki.item.KShopCheckoutServiceTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;
    private static var callSeq:Number = 0;
    private static var fixture:Object;
    private static var operationSeq:Number = 0;
    private static var nextStatus:String;

    public static function runAllTests():Void {
        var admission:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        var originalOwner:Object = _root.存档系统;
        var originalSlot = _root.savePath;
        try {
            fixture = CheckpointFixture.begin();
            try { runIsolatedTests(); } finally { CheckpointFixture.end(fixture); fixture = null; }
        } finally {
            _root.存档系统 = originalOwner;
            _root.savePath = originalSlot;
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(admission);
        }
    }

    private static function runIsolatedTests():Void {
        setup();
        testCatalogProjection();
        testLegacyPurchasedNumericStringProjection();
        testLegacyPurchasedCorruptionFailsClosed();
        testHistoricalCartReadAndWriteLimits();
        testCheckoutBoundsAgainstAcquisition();
        testLegacyPurchasedProjectionDoesNotMutateSave();
        testIdentityTripleProjection();
        testLegacyIdentityFallbackBoundary();
        testDirectDelivery();
        testExactBalance();
        testLargeStackQuantity();
        testMaterialRouting();
        testInformationCommitRefreshesCatalog();
        testInformationCapacityIsZeroWrite();
        testMixedInformationCheckoutReason();
        testLegacyCheckoutUsesAuthority();
        testLegacyCheckoutDirectDelivery();
        testLegacyInformationClaimIgnoresBagVacancy();
        testInventoryFullIsZeroWrite();
        testPriceChangeRejectsCommit();
        testTokenReplayRejected();
        testMalformedPreviewInvalidatesToken();
        testCheckoutListenerFaultRestoresExactSnapshot();
        testClaimListenerFaultRestoresExactSnapshot();
        testClaimNotCommittedRestoresAssets();
        testClaimAdmissionRefusalRestoresAssets();
        testCheckoutNotCommittedRestoresAssets();
        testCheckoutAndClaimCatalogFaultAfterCommit();
        testFingerprintVectorsAndSnapshotProjection();
        testSingleClaimFingerprintMismatchIsZeroWrite();
        testSingleClaimUnsupportedVersionIsZeroWrite();
        testClaimBatchSuccessK1K2K40();
        testClaimBatchInvalidEnvelopeZeroWrite();
        testClaimBatchIdentityCollisionFailsClosed();
        testClaimBatchCapacityZeroWriteNoRotation();
        testClaimBatchAcquireFalseRestoresAndReturnsAcquireFailed();
        testClaimBatchListenerFaultRestoresExactSnapshot();
        testClaimBatchReceiptCutRestoresExactSnapshot();
        testClaimBatchNotCommittedRestoresAssets();
        testClaimBatchPostFenceProjectionFaultKeepsDurableState();
        testClaimBatchReplayAndConflict();
        testClaimBatchReplayOnlyModes();
        testClaimBatchDuplicateTupleOrdinalRebase();
        testClaimBatchRestartKeepsDurableCut();
        testClaimBatchLaneQuarantineOnlyBlocksBatch();
        testImportedLastReceipt();
        testUnseenOpRetirementAndDeadlockRecovery();
        testUnseenShopGuards();
        testShopContextOpenFaults();
        testProtectedDispatch();
        testCheckpointLifecycle();
        trace("KShopCheckoutServiceTest Tests Passed: " + passed);
        trace("KShopCheckoutServiceTest Tests Failed: " + failed);
    }

    private static function setup():Void {
        var itemDict:Object = {};
        itemDict["药剂"] = itemData("药剂", "消耗品", "药剂", 100);
        itemDict["强化石"] = itemData("强化石", "收集品", "材料", 200);
        itemDict["测试手枪"] = itemData("测试手枪", "武器", "手枪", 1000);
        itemDict["测试情报"] = itemData("测试情报", "收集品", "情报", 100);
        itemDict["药剂"].displayname = "战地恢复剂";
        itemDict["药剂"].icon = "恢复剂专用图标";
        itemDict["测试手枪"].displayname = "训练用短铳";
        itemDict["测试手枪"].icon = "训练短铳专用图标";
        itemDict["测试手枪"].weapontype = "手枪";
        itemDict["测试手枪"].setId = "test_sidearm";
        itemDict["测试手枪"].setName = "测试侧武器套装";
        itemDict["测试手枪"].data = {
            level:1, power:100, interval:400, capacity:8, weight:1, impact:2,
            bullet:"普通子弹", clipname:"手枪通用弹药", split:1, singleshoot:true
        };
        itemDict["测试手枪"].data_2 = {level:2};
        ItemUtil.itemDataDict = itemDict;
        ItemUtil.balanceDataDict = {};
        ItemUtil.balanceDataDict["测试手枪"] = {
            schemaVersion:1, formulaFamily:"weapon", workbookVersion:1,
            profiles:{
                data:{
                    dualWield:2, pierce:1, damageType:1, shotgun:1, magPrice:200,
                    weightLayers:0, category:1, formula:1,
                    status:"confirmed", displayEligible:true,
                    inputDigest:"fnv1a32:96ca5e46", auditRef:"weapon:测试手枪:data"
                },
                data_2:{
                    dualWield:2, pierce:1, damageType:1, shotgun:1, magPrice:200,
                    weightLayers:1, category:1, formula:1,
                    status:"confirmed", displayEligible:true,
                    inputDigest:"fnv1a32:2f617c63", auditRef:"weapon:测试手枪:data_2"
                }
            }
        };
        ItemUtil.equipmentDict = {};
        ItemUtil.equipmentDict["测试手枪"] = true;
        ItemUtil.materialDict = {};
        ItemUtil.materialDict["强化石"] = true;
        ItemUtil.informationMaxValueDict = {};
        ItemUtil.informationMaxValueDict["测试情报"] = 1;

        _root.kshop_list = [
            // 生产 data/kshop 保留历史字符串 price；AS2 canonical 投影必须统一成 Number。
            {id:"potion", item:"药剂", type:"医疗专柜", price:"40"},
            {id:"material", item:"强化石", type:"研究专柜", price:25},
            {id:"pistol", item:"测试手枪", type:"训练专柜", price:500},
            {id:"intel", item:"测试情报", type:"研究专柜", price:100}
        ];
        _root.等级 = 20;
        _root.主角被动技能 = {逆向:{启用:false, 等级:0}};
        _root.根据物品名查找全部属性 = function(name:String):Object {
            var data:Object = ItemUtil.getRawItemData(name);
            if (data == undefined) return undefined;
            var attrs:Array = [];
            attrs[1] = data.icon;
            attrs[2] = data.type;
            attrs[3] = data.use;
            attrs[9] = data.data.level;
            return attrs;
        };
        _root.server = {sent:null, replyCount:0};
        _root.server.sendSocketMessage = function(message:String):Boolean {
            this.sent = message;
            this.replyCount++;
            return true;
        };
        _root.server.sendServerMessage = function(message:String):Void {};
        _root.soundEffectManager = {playSound:function(name:String):Void {}};
        _root.savePath = "kshop-unit";
        _root.存档系统 = {dirtyMark:false,markDirty:function():Void {this.dirtyMark = true;},
            requestSave:function(reason:String):Void {}};
    }

    private static function resetState():Void {
        if (fixture.pending != null || _root.UI系统.商城WebView.pendingShop != null) throw new Error("kshop_pending_leak");
        nextStatus = "confirmed";
        _root.UI系统.商城WebView.rejectedShop = null;
        _root.UI系统.商城WebView.retiredShops = {};
        _root.UI系统.商城WebView.retiredShopOrder = [];
        _root.物品栏 = {};
        _root.物品栏.背包 = new ArrayInventory(null, 50);
        _root.物品栏.药剂栏 = new ArrayInventory(null, 8);
        _root.物品栏.仓库 = new ArrayInventory(null, 10);
        _root.物品栏.战备箱 = new ArrayInventory(null, 10);
        _root.收集品栏 = {};
        _root.收集品栏.材料 = new DictCollection(null);
        _root.收集品栏.情报 = new DictCollection(null);
        _root.虚拟币 = 1000;
        _root.商城购物车 = [["potion", "药剂", "医疗专柜", 40, 1]];
        _root.商城已购买物品 = [["legacy", "药剂", "消耗品", 40, 1]];
        _root.testKShopSaveCount = 0;
        _root._saveExt = {};
        _root.UI系统.商城WebView.checkoutPlan = null;
        _root.kshop_list[0].price = "40";
        _root.server.sent = null;
    }

    private static function testCatalogProjection():Void {
        resetState();
        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(response.success && typeof(response.catalog[0].price) == "number"
            && response.catalog[0].price == 40 && response.catalog[2].type == "训练专柜"
            && response.catalog[2].majorType == "武器" && response.catalog[2].subType == "手枪"
            && response.catalog[2].weaponType == "手枪" && response.catalog[2].actionType == ""
            && response.catalog[2].setId == "test_sidearm" && response.catalog[2].setName == "测试侧武器套装",
            "catalog normalizes production string price and projects taxonomy/set metadata independently");
        var summary:Object = response.catalog[2].balanceSummary;
        var wire:String = String(_root.server.sent);
        check(summary != undefined && summary.state == "confirmed"
            && summary.weightLayers == 0 && summary.formula == 1 && summary.level == 1
            && wire.indexOf("inputDigest") < 0 && wire.indexOf("rationale") < 0
            && wire.indexOf("workbookVersion") < 0 && wire.indexOf("workbookSha256") < 0
            && wire.indexOf("auditRef") < 0
            && wire.indexOf("WBR-") < 0 && wire.indexOf("SHA256") < 0,
            "K 点目录即使存在进阶 profile 也固定投影 data 的最小 balanceSummary");

        ItemUtil.itemDataDict["测试手枪"].data.power = 101;
        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var stale:Object = new LiteJSON().parse(String(_root.server.sent));
        check(stale.catalog[2].balanceSummary == undefined,
            "K 点目录在原始公式输入变化后 fail-closed 移除旧绿色摘要");
        ItemUtil.itemDataDict["测试手枪"].data.power = 100;
    }

    private static function testLegacyPurchasedNumericStringProjection():Void {
        resetState();
        _root.商城已购买物品 = [["legacy", "药剂", "消耗品", "200", "29"]];
        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(response.success && typeof(response.purchased[0][3]) == "number"
            && response.purchased[0][3] == 200
            && typeof(response.purchased[0][4]) == "number"
            && response.purchased[0][4] == 29
            && response.purchasedView[0].quantity == 29,
            "legacy purchased numeric strings are normalized at the AS2 authority boundary");
    }

    private static function testLegacyPurchasedCorruptionFailsClosed():Void {
        var invalidRows:Array = [
            ["legacy", "药剂", "消耗品", "", 1],
            ["legacy", "药剂", "消耗品", "not-a-number", 1],
            ["legacy", "药剂", "消耗品", -1, 1],
            ["legacy", "药剂", "消耗品", "Infinity", 1],
            ["legacy", "药剂", "消耗品", 40, 0],
            ["legacy", "药剂", "消耗品", 40, "1.5"]
        ];
        var allRejected:Boolean = true;
        for (var index:Number = 0; index < invalidRows.length; index++) {
            resetState();
            var row:Array = invalidRows[index];
            _root.商城已购买物品 = [row];
            var originalList:Array = _root.商城已购买物品;
            callSeq++;
            _root.gameCommands["shopBulkQuery"]({callId:callSeq});
            var response:Object = new LiteJSON().parse(String(_root.server.sent));
            allRejected = allRejected && !response.success
                && response.error == "invalid_legacy_purchased"
                && _root.商城已购买物品 === originalList
                && _root.商城已购买物品[0] === row
                && _root.testKShopSaveCount == 0;
        }
        check(allRejected,
            "corrupt legacy purchased values fail closed without save mutation");
    }

    private static function testHistoricalCartReadAndWriteLimits():Void {
        resetState();
        var originalCatalog:Array = _root.kshop_list;
        var catalog:Array = [];
        var legacy:Array = [];
        var cart:Array = [];
        for (var i:Number = 0; i < 257; i++) {
            var id:String = "legacy." + i;
            catalog.push({id:id, item:"强化石", type:"材料", price:1});
            legacy.push([id, "强化石", "材料", 1, 1]);
            cart.push({idx:i, qty:1});
        }
        _root.kshop_list = catalog;
        var counts:Array = [40, 41, 233, 255, 256, 257];
        var boundaries:Boolean = true;
        for (var j:Number = 0; j < counts.length; j++) {
            var count:Number = counts[j];
            var stored:Array = legacy.slice(0, count);
            _root.商城购物车 = stored;
            _root.server.sent = null;
            _root.gameCommands["shopBulkQuery"]({callId:++callSeq});
            var response:Object = new LiteJSON().parse(String(_root.server.sent));
            boundaries = boundaries && _root.商城购物车 === stored && (count > 256
                ? response.success == false && response.error == "invalid_legacy_cart"
                : response.success && response.cart.length == count
                    && response.cart[count - 1].idx == count - 1 && response.cartAdjusted == false);
        }
        check(boundaries, "historical cart reads all legal rows up to 256 and preserves oversize data");
        var invalid:Array = [[legacy[0],legacy[0]], [["missing","强化石","材料",1,1]],
            [["legacy.0","强化石","材料",1,0]]];
        var intact:Boolean = true;
        for (var q:Number = 0; q < invalid.length; q++) {
            _root.商城购物车 = invalid[q];
            _root.gameCommands["shopBulkQuery"]({callId:++callSeq});
            var bad:Object = new LiteJSON().parse(String(_root.server.sent));
            intact = intact && bad.success == false && bad.error == "invalid_legacy_cart"
                && _root.商城购物车 === invalid[q];
        }
        check(intact, "duplicate, unknown and invalid raw cart rows cannot be silently rewritten");
        _root.商城购物车 = legacy;
        _root.gameCommands["shopSaveCart"]({callId:++callSeq, cart:cart.slice(0,41)});
        var rejected:Object = new LiteJSON().parse(String(_root.server.sent));
        check(!rejected.success && rejected.error == "invalid_payload" && _root.商城购物车 === legacy,
            "oversize cart writes reject before replacing the stored cart");
        _root.kshop_list = originalCatalog;
        resetState();
    }

    private static function testLegacyPurchasedProjectionDoesNotMutateSave():Void {
        resetState();
        var row:Array = ["legacy", "药剂", "消耗品", "200", "29"];
        _root.商城已购买物品 = [row];
        var originalList:Array = _root.商城已购买物品;
        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(response.success && _root.商城已购买物品 === originalList
            && _root.商城已购买物品[0] === row
            && typeof row[3] == "string" && row[3] == "200"
            && typeof row[4] == "string" && row[4] == "29"
            && response.purchased[0] !== row && _root.testKShopSaveCount == 0,
            "legacy purchased projection returns a detached snapshot and never rewrites save state");
    }

    private static function testIdentityTripleProjection():Void {
        resetState();
        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var bulk:Object = new LiteJSON().parse(String(_root.server.sent));
        var catalog:Object = bulk.catalog[2];
        var purchased:Object = bulk.purchasedView[0];
        check(catalog.item == "测试手枪" && catalog.displayname == "训练用短铳"
            && catalog.icon == "训练短铳专用图标"
            && catalog.item != catalog.displayname && catalog.item != catalog.icon
            && catalog.displayname != catalog.icon,
            "catalog keeps internal, display and icon identities independent");
        check(purchased.purchasedIdx == 0 && purchased.item == "药剂"
            && purchased.displayname == "战地恢复剂"
            && purchased.icon == "恢复剂专用图标" && purchased.quantity == 1
            && purchased.item != purchased.displayname && purchased.item != purchased.icon
            && purchased.displayname != purchased.icon,
            "legacy purchased storage receives an index-bound all-distinct display projection");

        var preview:Object = requestPreview([{idx:2, qty:1}]);
        var line:Object = preview.purchaseLines[0];
        check(line.catalogIndex == 2 && line.itemName == "测试手枪"
            && line.displayName == "训练用短铳" && line.icon == "训练短铳专用图标"
            && line.success == undefined,
            "checkout preview binds the request selector to the same all-distinct identity triple");
    }

    private static function testLegacyIdentityFallbackBoundary():Void {
        resetState();
        var data:Object = ItemUtil.itemDataDict["强化石"];
        var previousDisplay:Object = data.displayname;
        var previousIcon:Object = data.icon;
        data.displayname = "   ";
        data.icon = " Undefined ";

        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var bulkWire:String = String(_root.server.sent);
        var bulk:Object = new LiteJSON().parse(bulkWire);
        var catalog:Object = bulk.catalog[1];
        var preview:Object = requestPreview([{idx:1, qty:1}]);
        var line:Object = preview.purchaseLines[0];
        data.displayname = 17;
        data.icon = {legacy:"bad"};
        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var wrongTypeBulk:Object = new LiteJSON().parse(String(_root.server.sent));
        var wrongTypeCatalog:Object = wrongTypeBulk.catalog[1];
        check(catalog.item == "强化石" && catalog.displayname == "强化石"
            && catalog.icon == "强化石" && line.itemName == "强化石"
            && line.displayName == "强化石" && line.icon == "强化石"
            && wrongTypeCatalog.displayname == "强化石"
            && wrongTypeCatalog.icon == "强化石"
            && bulkWire.toLowerCase().indexOf("undefined") < 0,
            "AS2 KShop adapter replaces whitespace, wrapped-case undefined and wrong-type identities");

        var previousTooltip:Object = _root.Web物品注释HTML;
        _root.Web物品注释HTML = function(itemName:String):Object {
            return {displayname:"\t", descHTML:"desc", introHTML:"intro"};
        };
        delete data.icon;
        callSeq++;
        _root.server.sent = null;
        _root.gameCommands["shopTooltip"]({callId:callSeq, idx:1});
        var tooltipWire:String = String(_root.server.sent);
        var tooltip:Object = new LiteJSON().parse(tooltipWire);
        _root.Web物品注释HTML = function(itemName:String):Object {
            return {displayname:{legacy:"bad"}, descHTML:"desc", introHTML:"intro"};
        };
        data.icon = {legacy:"bad"};
        callSeq++;
        _root.server.sent = null;
        _root.gameCommands["shopTooltip"]({callId:callSeq, idx:1});
        var wrongTypeTooltip:Object = new LiteJSON().parse(String(_root.server.sent));
        check(tooltip.success && tooltip.itemName == "强化石"
            && tooltip.displayname == "强化石" && tooltip.iconName == "强化石"
            && wrongTypeTooltip.displayname == "强化石"
            && wrongTypeTooltip.iconName == "强化石"
            && tooltipWire.indexOf("undefined") < 0,
            "AS2 KShop tooltip adapter replaces whitespace, undefined and wrong-type identities");

        _root.Web物品注释HTML = previousTooltip;
        data.displayname = previousDisplay;
        data.icon = previousIcon;
    }

    private static function testCheckoutBoundsAgainstAcquisition():Void {
        resetState();
        _root.物品栏.背包 = new ArrayInventory(null, 1);
        var max:Number = org.flashNight.gesh.number.NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER;
        _root.物品栏.背包.add(0, BaseItem.create("药剂", max - 3));
        var service:Object = _root.UI系统.商城WebView;
        var quote:Object = requestPreview([{idx:0, qty:1}]);
        var exact:Number = 0;
        var q:Number;
        for (q = 1; q <= 10; q++) {
            if (ItemUtil.require(service.buildCheckoutAcquireItems([{itemName:"药剂", quantity:q, itemKind:"stack"}])) != null) exact = q;
        }
        check(quote.success && quote.purchaseLines[0].maxByCapacity === 3,
            "a stack with room for three may quote all three including the requested first unit");
        check(exact === 3 && exact === quote.purchaseLines[0].maxByCapacity,
            "quoted stack capacity matches exhaustive actual acquisition at the safe-integer boundary");
        resetState();
        _root.物品栏.背包 = new ArrayInventory(null, 2);
        _root.物品栏.背包.add(0, BaseItem.create("药剂", 1));
        quote = requestPreview([{idx:2, qty:1}]);
        exact = 0;
        for (q = 1; q <= 3; q++) {
            if (ItemUtil.require(service.buildCheckoutAcquireItems([{itemName:"测试手枪", quantity:q, itemKind:"equipment"}])) != null) exact = q;
        }
        check(quote.success && quote.purchaseLines[0].maxByCapacity === 1,
            "equipment capacity is the number of remaining physical slots");
        check(exact === 1 && exact === quote.purchaseLines[0].maxByCapacity,
            "quoted equipment capacity matches exhaustive instance placement");
    }

    private static function testDirectDelivery():Void {
        resetState();
        _root.物品栏.药剂栏.add(7, BaseItem.create("药剂", 3));
        var beforePurchased:Object = _root.商城已购买物品;
        var preview:Object = requestPreview([{idx:0, qty:2}]);
        var commit:Object = requestCommit(preview.checkoutToken);
        var item:Object = _root.物品栏.药剂栏.getItem(7);
        check(preview.success && preview.canCommit && preview.total == 80 && preview.projectedBalance == 920,
            "preview derives authoritative K-point total");
        check(commit.success && commit.newBalance == 920 && item.name == "药剂" && item.value == 5
                && _root.物品栏.背包.getIndexes().length == 0,
            "commit merges directly into the upper potion bank and deducts K points");
        check(_root.商城购物车.length == 0 && _root.商城已购买物品 === beforePurchased
            && _root.商城已购买物品.length == 1 && _root.testKShopSaveCount == 1,
            "direct checkout clears cart, saves once and does not grow legacy pending claims");
    }

    private static function testExactBalance():Void {
        resetState();
        _root.虚拟币 = 80;
        var preview:Object = requestPreview([{idx:0, qty:2}]);
        var commit:Object = requestCommit(preview.checkoutToken);
        check(preview.canCommit && commit.success && _root.虚拟币 == 0,
            "new checkout permits an exact K-point balance");
    }

    private static function testLargeStackQuantity():Void {
        resetState();
        _root.虚拟币 = 200000;
        var preview:Object = requestPreview([{idx:0, qty:4549}]);
        var commit:Object = requestCommit(preview.checkoutToken);
        check(preview.success && preview.purchaseLines[0].maxQuantity == 999999
            && preview.purchaseLines[0].quantity == 4549 && preview.canCommit,
            "stack purchase accepts large quantities below the technical guard");
        check(commit.success && _root.物品栏.背包.getItem(0).value == 4549
            && _root.虚拟币 == 18040,
            "large stack checkout charges and delivers the exact same quantity");
    }

    private static function testMaterialRouting():Void {
        resetState();
        var preview:Object = requestPreview([{idx:1, qty:3}]);
        var commit:Object = requestCommit(preview.checkoutToken);
        check(commit.success && _root.收集品栏.材料.getValue("强化石") == 3
            && _root.物品栏.背包.getIndexes().length == 0,
            "direct delivery routes materials to the material collection");
    }

    private static function testInformationCommitRefreshesCatalog():Void {
        resetState();
        var preview:Object = requestPreview([{idx:3, qty:1}]);
        var commit:Object = requestCommit(preview.checkoutToken);
        check(commit.success && _root.收集品栏.情报.getValue("测试情报") == 1
            && commit.catalog[3].maxQuantity == 0,
            "successful checkout returns catalog limits from the post-delivery state");
    }

    private static function testMixedInformationCheckoutReason():Void {
        resetState();
        var gear:String="爱心勋章", info:String="A兵团制式套装改造图纸";
        var savedCatalog:Array=_root.kshop_list;
        ItemUtil.itemDataDict[gear]=itemData(gear,"防具","饰品",2500);
        ItemUtil.itemDataDict[info]=itemData(info,"收集品","情报",1100);
        ItemUtil.equipmentDict[gear]=true; ItemUtil.informationMaxValueDict[info]=1;
        _root.kshop_list=[{id:"gear",item:gear,type:"装备",price:"2500"},
            {id:"info",item:info,type:"图纸",price:"1100"},
            {id:"info-alias",item:info,type:"图纸",price:"1100"}];
        var cart:Array=[{idx:0,qty:1},{idx:1,qty:1}];
        var cartBefore:String=new LiteJSON().stringify(cart);
        var savedDraft:Object=_root.商城购物车;
        var bag:Object=_root.物品栏.背包;
        for(var i:Number=0;i<50;i++) bag.add(i,BaseItem.create("药剂",2));
        _root.虚拟币=100000; _root.存档系统.dirtyMark=false;
        var blocked:Object=requestPreview(cart);
        check(blocked.success && blocked.canCommit===false && blocked.blockingError=="inventory_full"
                && blocked.purchaseLines[1].maxByCapacity===0 && ItemUtil.getInformationRemaining(info)===1,
            "a full bag for the gear does not imply the independently deliverable blueprint is full");
        var deniedWrite:Object=requestCommit(blocked.checkoutToken);
        check(!deniedWrite.success && deniedWrite.error=="inventory_full" && _root.虚拟币===100000
                && ItemUtil.getInformationRemaining(info)===1 && bag.getIndexes().length===50,
            "a submitted blocked quote is rechecked before any item or payment mutation");
        _root.虚拟币=0;
        var poor:Object=requestPreview(cart);
        check(poor.success && !poor.canCommit && poor.blockingError=="insufficient_kpoints",
            "K-point shortage takes precedence over a physical capacity failure");
        _root.虚拟币=100000;
        bag.remove("0");
        var valid:Object=requestPreview(cart);
        check(valid.success && valid.canCommit && valid.blockingError=="" && valid.total===3600,
            "freeing one genuine slot clears the mixed-order blocker");
        var ownCap:Object=requestPreview([{idx:1,qty:1},{idx:2,qty:1}]);
        check(ownCap.success && !ownCap.canCommit && ownCap.blockingError=="destination_full",
            "two distinct catalog rows can exhaust the same information entitlement");
        bag.add(0,BaseItem.create("药剂",2));
        var high:Array=[{idx:0,qty:1},{idx:1,qty:600000},{idx:2,qty:600000}];
        _root.虚拟币=2000000000; ItemUtil.informationMaxValueDict[info]=1500000;
        var soft:Object=requestPreview(high);
        check(soft.success && soft.blockingError=="inventory_full" && soft.purchaseLines[1].maxQuantity===999999,
            "a per-line technical maximum does not prove an information shortage");
        ItemUtil.informationMaxValueDict[info]=1000000;
        var hard:Object=requestPreview(high);
        check(hard.success && hard.blockingError=="destination_full" && hard.purchaseLines[1].maxQuantity===999999,
            "the same clipped line limits can conceal a real information shortfall");
        check(new LiteJSON().stringify(cart)==cartBefore && _root.商城购物车===savedDraft
                && bag.getIndexes().length===50 && _root.虚拟币===2000000000
                && _root.存档系统.dirtyMark===false && _root.testKShopSaveCount===0,
            "all capacity previews preserve draft, assets and save finality");
        _root.kshop_list=savedCatalog; delete ItemUtil.itemDataDict[gear]; delete ItemUtil.itemDataDict[info];
        delete ItemUtil.equipmentDict[gear]; delete ItemUtil.informationMaxValueDict[info];
        resetState();
    }


    private static function testInformationCapacityIsZeroWrite():Void {
        resetState();
        _root.收集品栏.情报.add("测试情报", 1);
        var beforeBalance:Number = _root.虚拟币;
        var preview:Object = requestPreview([{idx:3, qty:1}]);
        check(!preview.success && preview.error == "invalid_quantity"
            && _root.虚拟币 == beforeBalance && _root.收集品栏.情报.getValue("测试情报") == 1,
            "full information capacity rejects before charging instead of relying on lossy clamp");
    }

    private static function testLegacyCheckoutUsesAuthority():Void {
        resetState();
        _root.收集品栏.情报.add("测试情报", 1);
        var beforePurchased:Number = _root.商城已购买物品.length;
        callSeq++;
        dispatchShop("shopCheckout",{callId:callSeq, cart:[{idx:3, qty:1}]});
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(!response.success && response.error == "invalid_quantity"
            && _root.虚拟币 == 1000 && _root.商城已购买物品.length == beforePurchased
            && _root.testKShopSaveCount == 0,
            "legacy checkout reuses authoritative quantity validation and never charges a full information destination");
    }

    private static function testLegacyCheckoutDirectDelivery():Void {
        resetState();
        _root.虚拟币 = 80;
        var beforePurchased:Number = _root.商城已购买物品.length;
        callSeq++;
        dispatchShop("shopCheckout",{callId:callSeq, cart:[{idx:0, qty:2}]});
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        var item:Object = _root.物品栏.背包.getItem(0);
        check(response.success && response.newBalance == 0 && item.name == "药剂" && item.value == 2
            && _root.商城已购买物品.length == beforePurchased && _root.testKShopSaveCount == 1,
            "legacy checkout shares direct delivery, exact-balance and no-new-pending-claim semantics");
    }

    private static function testLegacyInformationClaimIgnoresBagVacancy():Void {
        resetState();
        _root.物品栏.背包 = new ArrayInventory(null, 1);
        _root.物品栏.背包.add(0, BaseItem.create("药剂", 1));
        _root.商城已购买物品 = [["intel", "测试情报", "研究专柜", 100, 1]];
        callSeq++;
        dispatchShop("shopClaim",{
            callId:callSeq,
            v:1,
            purchasedIdx:0,
            expectedPurchasedToken:_root.UI系统.商城WebView.purchasedToken,
            expectedRowFingerprint:FP_INTEL
        });
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(response.success && _root.收集品栏.情报.getValue("测试情报") == 1
            && _root.商城已购买物品.length == 0 && response.catalog[3].maxQuantity == 0,
            "legacy information claim follows its collection destination instead of requiring an unrelated bag vacancy");
    }

    private static function testInventoryFullIsZeroWrite():Void {
        resetState();
        _root.物品栏.背包 = new ArrayInventory(null, 2);
        _root.物品栏.背包.add(0, BaseItem.create("药剂", 1));
        _root.物品栏.背包.add(1, BaseItem.create("药剂", 1));
        var preview:Object = requestPreview([{idx:2, qty:1}]);
        var token:String = preview.checkoutToken;
        var commit:Object = requestCommit(token);
        check(preview.success && !preview.canCommit && preview.blockingError == "inventory_full"
            && preview.purchaseLines[0].maxByCapacity == 0,
            "full inventory is reported during authoritative preview");
        check(!commit.success && commit.error == "inventory_full" && _root.虚拟币 == 1000
            && _root.testKShopSaveCount == 0 && _root.商城购物车.length == 1,
            "inventory-full commit is a zero-write failure");
    }

    private static function testPriceChangeRejectsCommit():Void {
        resetState();
        var preview:Object = requestPreview([{idx:0, qty:1}]);
        _root.kshop_list[0].price = 41;
        var commit:Object = requestCommit(preview.checkoutToken);
        check(!commit.success && commit.error == "stale_state" && _root.虚拟币 == 1000
            && _root.物品栏.背包.getIndexes().length == 0 && _root.testKShopSaveCount == 0,
            "catalog changes after preview reject commit without writes");
    }

    private static function testTokenReplayRejected():Void {
        resetState();
        var preview:Object = requestPreview([{idx:0, qty:1}]);
        var first:Object = requestCommit(preview.checkoutToken);
        var replay:Object = requestCommit(preview.checkoutToken);
        check(first.success && !replay.success && replay.error == "stale_state"
            && _root.虚拟币 == 960 && _root.testKShopSaveCount == 1,
            "checkout token is single-use and cannot double-charge");
    }

    private static function testMalformedPreviewInvalidatesToken():Void {
        resetState();
        var preview:Object = requestPreview([{idx:0, qty:1}]);
        var malformed:Object = requestPreview([{idx:0, qty:0}]);
        var commit:Object = requestCommit(preview.checkoutToken);
        check(!malformed.success && malformed.error == "invalid_payload"
            && !commit.success && commit.error == "stale_state" && _root.虚拟币 == 1000,
            "a malformed new preview invalidates the previous checkout token");
    }

    private static function hasRollbackReply(params:Object, beforeReplies:Number):Boolean {
        if (_root.server.sent == null || _root.server.replyCount != beforeReplies + 1) return false;
        var reply:Object = lastResponse();
        return reply.task == "shop_response" && reply.callId === params.callId && reply.success === false
            && reply.error == "not_committed" && _root.UI系统.商城WebView.sameOperation(reply.shopOperation, params.shopOperation);
    }

    private static function testCheckoutListenerFaultRestoresExactSnapshot():Void {
        resetState();
        _root.存档系统.dirtyMark = false;
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var preview:Object = requestPreview([{idx:0, qty:1}]);
        var bag:ArrayInventory = _root.物品栏.背包;
        var holder:MovieClip = _root.createEmptyMovieClip(
            "__kshopCheckoutListenerFault", _root.getNextHighestDepth());
        var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
        bag.setDispatcher(dispatcher);
        dispatcher.subscribe("ItemAdded", function():Void {
            throw "kshop_checkout_added_listener_failed";
        });

        var params:Object = {v:1, callId:++callSeq, expectedCheckoutToken:preview.checkoutToken};
        var beforeReplies:Number = _root.server.replyCount;
        var fault = null;
        try {
            dispatchShop("shopCheckoutCommit", params);
        } catch (error) {
            fault = error;
        }
        check(hasRollbackReply(params, beforeReplies), "结账监听器异常重抛前仅回复一次原交易未提交");
        check(fault == "kshop_checkout_added_listener_failed"
                && bag.getItem("0") == null && _root.虚拟币 == 1000
                && _root.商城购物车.length == 1
                && _root.存档系统.dirtyMark === true
                && receipts.length == 0
                && PlayerAssetTransaction.current() == null
                && Number(EventBus.getInstance()["_dispatchDepth"]) == 0,
            "KShop checkout listener fault restores delivery/payment/cart, stays dirty and discards receipt");

        bag.setDispatcher(null);
        var recoveredPreview:Object = requestPreview([{idx:0, qty:1}]);
        var recovered:Object = requestCommit(recoveredPreview.checkoutToken);
        check(recovered.success === true && bag.getItem("0").value == 1
                && _root.虚拟币 == 960 && receipts.length == 1
                && PlayerAssetTransaction.current() == null,
            "KShop checkout listener fault leaves the next independent checkout healthy");
        holder.removeMovieClip();
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimListenerFaultRestoresExactSnapshot():Void {
        resetState();
        _root.存档系统.dirtyMark = false;
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var tokenBefore:String = String(_root.UI系统.商城WebView.purchasedToken);
        var bag:ArrayInventory = _root.物品栏.背包;
        var holder:MovieClip = _root.createEmptyMovieClip(
            "__kshopClaimListenerFault", _root.getNextHighestDepth());
        var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
        bag.setDispatcher(dispatcher);
        dispatcher.subscribe("ItemAdded", function():Void {
            throw "kshop_claim_added_listener_failed";
        });
        var params:Object = {
            callId:++callSeq, v:1, purchasedIdx:0, expectedPurchasedToken:tokenBefore,
            expectedRowFingerprint:FP_POTION
        };
        var beforeReplies:Number = _root.server.replyCount;
        var fault = null;
        try {
            dispatchShop("shopClaim",params);
        } catch (error) {
            fault = error;
        }
        check(hasRollbackReply(params, beforeReplies), "单项领取监听器异常重抛前仅回复一次原交易未提交");
        check(fault == "kshop_claim_added_listener_failed"
                && bag.getItem("0") == null
                && _root.商城已购买物品.length == 1
                && String(_root.UI系统.商城WebView.purchasedToken) == tokenBefore
                && _root.存档系统.dirtyMark === true
                && receipts.length == 0
                && PlayerAssetTransaction.current() == null
                && Number(EventBus.getInstance()["_dispatchDepth"]) == 0,
            "KShop claim listener fault restores item/pending/token, stays dirty and discards receipt");

        bag.setDispatcher(null);
        params.callId = ++callSeq;
        dispatchShop("shopClaim",params);
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(response.success === true && bag.getItem("0").value == 1
                && _root.商城已购买物品.length == 0
                && receipts.length == 1
                && PlayerAssetTransaction.current() == null,
            "KShop claim listener fault permits one exact retry without duplication");
        holder.removeMovieClip();
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimNotCommittedRestoresAssets():Void {
        resetState();
        _root.存档系统.dirtyMark = false;
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var tokenBefore:String = String(_root.UI系统.商城WebView.purchasedToken);
        nextStatus = "not_committed";
        var bag:ArrayInventory = _root.物品栏.背包;
        dispatchShop("shopClaim",{
            callId:++callSeq, v:1, purchasedIdx:0, expectedPurchasedToken:tokenBefore,
            expectedRowFingerprint:FP_POTION
        });
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(!response.success && response.error == "not_committed"
                && response.purchasedToken == tokenBefore
                && bag.getItem("0") == null
                && _root.商城已购买物品.length == 1
                && String(_root.UI系统.商城WebView.purchasedToken) == tokenBefore
                && _root.存档系统.dirtyMark === true
                && receipts.length == 0 && _root.testKShopSaveCount == 1
                && PlayerAssetTransaction.current() == null
                && Number(EventBus.getInstance()["_dispatchDepth"]) == 0,
            "claim negative checkpoint restores item/pending/token, stays dirty, withholds receipt and answers not_committed");

        nextStatus = "confirmed";
        dispatchShop("shopClaim",{
            callId:++callSeq, v:1, purchasedIdx:0, expectedPurchasedToken:tokenBefore,
            expectedRowFingerprint:FP_POTION
        });
        var retry:Object = new LiteJSON().parse(String(_root.server.sent));
        check(retry.success === true && bag.getItem("0").value == 1
                && _root.商城已购买物品.length == 0 && receipts.length == 1
                && PlayerAssetTransaction.current() == null,
            "claim not_committed keeps the same token valid for one exact retry");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimAdmissionRefusalRestoresAssets():Void {
        resetState();
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var tokenBefore:String = String(_root.UI系统.商城WebView.purchasedToken);
        fixture.reject = true;
        dispatchShop("shopClaim",{
            callId:++callSeq, v:1, purchasedIdx:0, expectedPurchasedToken:tokenBefore,
            expectedRowFingerprint:FP_POTION
        });
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        fixture.reject = false;
        check(!response.success && response.error == "not_committed"
                && _root.物品栏.背包.getItem("0") == null
                && _root.商城已购买物品.length == 1
                && String(_root.UI系统.商城WebView.purchasedToken) == tokenBefore
                && receipts.length == 0
                && PlayerAssetTransaction.current() == null,
            "claim checkpoint admission refusal restores assets and answers not_committed");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testCheckoutNotCommittedRestoresAssets():Void {
        resetState();
        _root.存档系统.dirtyMark = false;
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var slots:Array = [];
        for (var slot:Number = 0; slot < 8; slot++) slots.push({itemKey:"", lastDepletedSequence:0});
        slots[6] = {itemKey:"药剂", lastDepletedSequence:9};
        _root._saveExt.drugLoadout = {version:3, slots:slots, nextDepletedSequence:10};
        var preview:Object = requestPreview([{idx:0, qty:2}]);
        dispatchShop("shopCheckoutCommit",{v:1, callId:++callSeq, expectedCheckoutToken:preview.checkoutToken}, true);
            var target:Object = _root.物品栏.药剂栏.getItem(6);
            var provisionallyDelivered:Boolean = target != null && target.name == "药剂" && target.value === 2
                && _root.物品栏.背包.getIndexes().length == 0
                && _root.虚拟币 == 920 && _root.商城购物车.length == 0;
        CheckpointFixture.complete(fixture,"not_committed",true);
        var commit:Object = lastResponse();
        trace("[CFN403_K_FENCE] provisionalDrug6=" + provisionallyDelivered
            + " disposition=" + commit.error + " restoredK=" + _root.虚拟币
            + " restoredSequence=" + _root._saveExt.drugLoadout.slots[6].lastDepletedSequence);
        check(provisionallyDelivered && !commit.success && commit.error == "not_committed"
                && _root.虚拟币 == 1000 && _root.商城购物车.length == 1
                && _root.物品栏.背包.getIndexes().length == 0 && _root.物品栏.药剂栏.getItem(6) == null
                && _root._saveExt.drugLoadout.slots[6].lastDepletedSequence === 9
                && _root._saveExt.drugLoadout.nextDepletedSequence === 10
                && _root.存档系统.dirtyMark === true
                && receipts.length == 0 && _root.testKShopSaveCount == 1
                && PlayerAssetTransaction.current() == null,
            "checkout negative checkpoint restores delivery/payment/cart, stays dirty, withholds receipt and answers not_committed");

        var retryPreview:Object = requestPreview([{idx:0, qty:2}]);
        var retry:Object = requestCommit(retryPreview.checkoutToken);
        trace("[CFN403_K_RETRY] success=" + retry.success + " walletK=" + _root.虚拟币
            + " bagSlots=" + _root.物品栏.背包.getIndexes().length
            + " drug6=" + _root.物品栏.药剂栏.getItem(6).value
            + " receipts=" + receipts.length + " saveAttempts=" + _root.testKShopSaveCount);
        check(retry.success === true && _root.虚拟币 == 920
                && _root.物品栏.背包.getIndexes().length == 0 && _root.物品栏.药剂栏.getItem(6).value === 2
                && receipts.length == 1 && _root.testKShopSaveCount == 2,
            "checkout not_committed leaves the cart submittable for one exact retry");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testCheckoutAndClaimCatalogFaultAfterCommit():Void {
        resetState();
        var preview:Object = requestPreview([{idx:0, qty:1}]);
        var tokenBefore:String = currentToken();
        var oldCatalog:Function = _root.UI系统.商城WebView.buildCatalog;
        _root.UI系统.商城WebView.buildCatalog = function():Array {
            throw "kshop_post_commit_catalog_failed";
            return null;
        };
        try {
            var checkout:Object = requestCommit(preview.checkoutToken);
            check(checkout.success === true && checkout.refreshDeferred === true
                    && checkout.catalog == undefined && checkout.newBalance == 960
                    && checkout.delivered.length == 1 && checkout.cart.length == 0
                    && checkout.purchasedView.length == 1 && checkout.purchasedToken == tokenBefore
                    && _root.物品栏.背包.getItem(0).value == 1 && _root.testKShopSaveCount == 1,
                "checkout catalog fault preserves confirmed delivery, balance and purchase list");
            dispatchShop("shopClaim",{callId:++callSeq, v:1, purchasedIdx:0,
                expectedPurchasedToken:tokenBefore, expectedRowFingerprint:FP_POTION});
            var claim:Object = lastResponse();
            check(claim.success === true && claim.refreshDeferred === true && claim.catalog == undefined
                    && claim.purchased.length == 0 && claim.purchasedView.length == 0
                    && claim.purchasedToken != tokenBefore && claim.purchasedToken == currentToken()
                    && _root.物品栏.背包.getItem(0).value == 2 && _root.testKShopSaveCount == 2,
                "claim catalog fault preserves confirmed delivery, rotated token and removal");
        } finally {
            _root.UI系统.商城WebView.buildCatalog = oldCatalog;
        }
    }

    // ==================== A② 行指纹 + shopClaimBatch（§7.2 矩阵） ====================
    // 已知答案向量由与 AS2 实现独立的 Node 参考实现交叉生成（双 FNV-1a lane、
    // 逐 UTF-16 code unit 喂 low/high byte）。
    private static var FP_POTION:String = "kpr1.144fe49a5fae01d1.0";
    private static var FP_INTEL:String = "kpr1.f6d429fe932c2121.0";
    private static var FP_POTION29:String = "kpr1.720e3c1c3a59c277.0";

    private static function seedTwoClaimRows():Void {
        resetState();
        _root.商城已购买物品 = [
            ["legacy", "药剂", "消耗品", 40, 1],
            ["intel", "测试情报", "研究专柜", 100, 1]
        ];
    }

    private static function lastResponse():Object {
        return new LiteJSON().parse(String(_root.server.sent));
    }

    private static function currentToken():String {
        return String(_root.UI系统.商城WebView.purchasedToken);
    }

    private static function batchParams(id:String, token:String,
            rows:Array, replayOnly:Boolean):Object {
        callSeq++;
        _root.server.sent = null;
        var params:Object = {callId:callSeq, v:1, batchOperationId:id,
            expectedPurchasedToken:token, rows:rows};
        if (replayOnly) params.replayOnly = true;
        return params;
    }

    private static function claimBatchLane():Object {
        var state:Object =
            org.flashNight.arki.item.KShopLegacyClaimSupport.ensureLane();
        return state.ok ? state.lane : null;
    }

    private static function testFingerprintVectorsAndSnapshotProjection():Void {
        resetState();
        var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
        var canonical:String = support.canonicalTupleString(
            "legacy", "药剂", "消耗品", 40, 1);
        check(canonical == "S6:legacyS2:药剂S3:消耗品N2:40N1:1"
            && support.canonicalTupleDigest(canonical) == "144fe49a5fae01d1"
            && support.canonicalTupleDigest(support.canonicalTupleString(
                "intel", "测试情报", "研究专柜", 100, 1)) == "f6d429fe932c2121"
            && support.canonicalTupleString("a", "b", "", NaN, 1) == null
            && support.canonicalTupleString("a", "b", "", Infinity, 1) == null
            && support.canonicalTupleString("a", "b", "", 1, 0) == null
            && support.canonicalTupleString("a", "b", "", 1, 1.5) == null
            && support.parseRowFingerprint(FP_POTION) != null
            && support.parseRowFingerprint("kpr1.144fe49a5fae01d1.9999") != null
            && support.parseRowFingerprint("kpr1.144fe49a5fae01d1.10000") == null
            && support.parseRowFingerprint("kpr1.144fe49a5fae01d1.01") == null
            && support.parseRowFingerprint("kpr1.144FE49A5FAE01D1.0") == null
            && support.parseRowFingerprint("kpr2.144fe49a5fae01d1.0") == null,
            "row fingerprint canonical framing, dual-lane digest vectors and lexical gates hold");

        _root.商城已购买物品 = [
            ["legacy", "药剂", "消耗品", 40, 1],
            ["legacy", "药剂", "消耗品", 40, 1],
            ["legacy", "药剂", "消耗品", 40, 1]
        ];
        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var bulk:Object = lastResponse();
        check(bulk.success
            && bulk.purchasedView[0].rowFingerprint == "kpr1.144fe49a5fae01d1.0"
            && bulk.purchasedView[1].rowFingerprint == "kpr1.144fe49a5fae01d1.1"
            && bulk.purchasedView[2].rowFingerprint == "kpr1.144fe49a5fae01d1.2"
            && _root.testKShopSaveCount == 0,
            "identical five-tuples project consecutive occurrence ordinals without writes");
    }

    private static function testSingleClaimFingerprintMismatchIsZeroWrite():Void {
        seedTwoClaimRows();
        var tokenBefore:String = currentToken();
        callSeq++;
        dispatchShop("shopClaim",{
            callId:callSeq, v:1, purchasedIdx:0,
            expectedPurchasedToken:tokenBefore,
            expectedRowFingerprint:FP_INTEL
        });
        var rejected:Object = lastResponse();
        check(!rejected.success && rejected.error == "stale_state"
            && _root.商城已购买物品.length == 2
            && _root.testKShopSaveCount == 0
            && currentToken() == tokenBefore,
            "single claim fingerprint mismatch is stale_state with zero write and no rotation");

        callSeq++;
        dispatchShop("shopClaim",{
            callId:callSeq, v:1, purchasedIdx:0,
            expectedPurchasedToken:tokenBefore,
            expectedRowFingerprint:FP_POTION
        });
        var accepted:Object = lastResponse();
        check(accepted.success && _root.商城已购买物品.length == 1
            && accepted.purchasedView[0].rowFingerprint == FP_INTEL
            && _root.testKShopSaveCount == 1
            && accepted.purchasedToken != tokenBefore,
            "single claim v1 exact fingerprint echo claims once with one fence");
    }

    private static function testSingleClaimUnsupportedVersionIsZeroWrite():Void {
        resetState();
        var tokenBefore:String = currentToken();
        callSeq++;
        dispatchShop("shopClaim",{
            callId:callSeq, purchasedIdx:0, expectedPurchasedToken:tokenBefore,
            expectedRowFingerprint:FP_POTION
        });
        var response:Object = lastResponse();
        check(!response.success && response.error == "unsupported_version"
            && _root.商城已购买物品.length == 1
            && _root.testKShopSaveCount == 0
            && currentToken() == tokenBefore,
            "single claim without v1 envelope is rejected before any write");
    }

    private static function testClaimBatchSuccessK1K2K40():Void {
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });

        seedTwoClaimRows();
        var requestToken:String = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.test.k1", requestToken, [FP_POTION], false));
        var k1:Object = lastResponse();
        check(k1.success && k1.replayed === false && k1.policy == "atomic"
            && k1.batchOperationId == "kcb.test.k1"
            && k1.committedPurchasedToken == k1.purchasedToken
            && k1.purchasedToken != requestToken
            && k1.resultRows.length == 1
            && k1.resultRows[0].rowFingerprint == FP_POTION
            && k1.resultRows[0].status == "claimed"
            && _root.商城已购买物品.length == 1
            && _root.收集品栏.情报.getValue("测试情报") == 0
            && _root.物品栏.背包.getItem(0).value == 1
            && _root.testKShopSaveCount == 1
            && claimBatchLane().receipts.length == 1
            && receipts.length == 1,
            "claimBatch K=1 fresh success: 1 fence, 1 K receipt, 1 PAT receipt, rotated token");

        seedTwoClaimRows();
        requestToken = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.test.k2", requestToken, [FP_POTION, FP_INTEL], false));
        var k2:Object = lastResponse();
        check(k2.success && k2.resultRows.length == 2
            && k2.resultRows[1].rowFingerprint == FP_INTEL
            && _root.商城已购买物品.length == 0
            && _root.物品栏.背包.getItem(0).value == 1
            && _root.收集品栏.情报.getValue("测试情报") == 1
            && _root.testKShopSaveCount == 1
            && claimBatchLane().receipts.length == 1
            && receipts.length == 2,
            "claimBatch K=2 fresh success: single fence and receipt for the whole batch");

        resetState();
        var rows:Array = [];
        var fingerprints:Array = [];
        for (var i:Number = 0; i < 40; i++) {
            rows.push(["legacy", "药剂", "消耗品", 40, 1]);
            fingerprints.push("kpr1.144fe49a5fae01d1." + i);
        }
        _root.商城已购买物品 = rows;
        requestToken = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.test.k40", requestToken, fingerprints, false));
        var k40:Object = lastResponse();
        check(k40.success && k40.resultRows.length == 40
            && k40.resultRows[39].rowFingerprint == "kpr1.144fe49a5fae01d1.39"
            && _root.商城已购买物品.length == 0
            && _root.物品栏.背包.getItem(0).value == 40
            && _root.testKShopSaveCount == 1
            && claimBatchLane().receipts.length == 1
            && receipts.length == 3,
            "claimBatch K=40 fresh success: ordinal ceiling, one fence, one receipt");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimBatchInvalidEnvelopeZeroWrite():Void {
        var tokenBefore:String;
        var response:Object;

        seedTwoClaimRows();
        tokenBefore = currentToken();
        var badVersion:Object = batchParams("kcb.bad.v", tokenBefore, [FP_POTION], false);
        badVersion.v = 2;
        dispatchShop("shopClaimBatch",badVersion);
        response = lastResponse();
        check(!response.success && response.error == "unsupported_version"
            && _root.testKShopSaveCount == 0 && currentToken() == tokenBefore
            && _root.商城已购买物品.length == 2,
            "claimBatch unsupported version: zero write, token unchanged");

        seedTwoClaimRows();
        tokenBefore = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("bad id!", tokenBefore, [FP_POTION], false));
        response = lastResponse();
        check(!response.success && response.error == "invalid_operation_id"
            && _root.testKShopSaveCount == 0 && currentToken() == tokenBefore,
            "claimBatch invalid operation id: zero write, token unchanged");

        seedTwoClaimRows();
        tokenBefore = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.bad.token", "bad token!", [FP_POTION], false));
        response = lastResponse();
        check(!response.success && response.error == "invalid_payload"
            && _root.testKShopSaveCount == 0 && currentToken() == tokenBefore,
            "claimBatch malformed token: zero write, token unchanged");

        seedTwoClaimRows();
        tokenBefore = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.bad.unknown", tokenBefore, ["kpr1.00000000000000ff.0"], false));
        response = lastResponse();
        check(!response.success && response.error == "unknown_row"
            && _root.testKShopSaveCount == 0 && currentToken() == tokenBefore
            && claimBatchLane().receipts.length == 0,
            "claimBatch unknown fingerprint: zero write, zero receipt, token unchanged");

        seedTwoClaimRows();
        tokenBefore = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.bad.dup", tokenBefore, [FP_POTION, FP_POTION], false));
        response = lastResponse();
        check(!response.success && response.error == "row_duplicate"
            && _root.testKShopSaveCount == 0 && currentToken() == tokenBefore,
            "claimBatch duplicate fingerprint: zero write, token unchanged");

        seedTwoClaimRows();
        tokenBefore = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.bad.order", tokenBefore, [FP_INTEL, FP_POTION], false));
        response = lastResponse();
        check(!response.success && response.error == "row_order_invalid"
            && _root.testKShopSaveCount == 0 && currentToken() == tokenBefore,
            "claimBatch non-increasing snapshot order: zero write, never silently sorted");

        seedTwoClaimRows();
        tokenBefore = currentToken();
        var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
        var lane:Object = claimBatchLane();
        for (var fillIndex:Number = 0; fillIndex < support.MAX_RECEIPTS; fillIndex++) {
            lane.receipts.push(support.buildReceipt("kcb.fill." + fillIndex,
                "shop.fill", ["kpr1.0000000000000000.0"], "shop.fill.2"));
        }
        dispatchShop("shopClaimBatch",
            batchParams("kcb.bad.full", tokenBefore, [FP_POTION], false));
        response = lastResponse();
        check(!response.success && response.error == "batch_receipt_ledger_full"
            && _root.testKShopSaveCount == 0 && currentToken() == tokenBefore
            && lane.receipts.length == support.MAX_RECEIPTS
            && _root.商城已购买物品.length == 2
            && _root.物品栏.背包.getIndexes().length == 0,
            "claimBatch full receipt lane: fail-closed without FIFO eviction, single claim unaffected");
    }

    private static function testClaimBatchIdentityCollisionFailsClosed():Void {
        seedTwoClaimRows();
        var tokenBefore:String = currentToken();
        // 合成碰撞：常数 digest 让两个不同五元组共享 digest base，只能 fail-closed。
        var supportClass:Object = org.flashNight.arki.item.KShopLegacyClaimSupport;
        var oldDigest:Function = supportClass.canonicalTupleDigest;
        supportClass.canonicalTupleDigest = function(canonical:String):String {
            return "00000000000000000000000000000000";
        };
        callSeq++;
        _root.server.sent = null;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var bulk:Object = lastResponse();
        // bulkQuery 入口即铸新 token；batch 的 expected token 必须取 bulk 之后的当前值，
        // 否则撞上的是 stale_state 而非碰撞 fail-closed。
        tokenBefore = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.collision.batch", tokenBefore, [FP_POTION], false));
        var batch:Object = lastResponse();
        supportClass.canonicalTupleDigest = oldDigest;
        check(!bulk.success && bulk.error == "purchased_identity_collision"
            && !batch.success && batch.error == "purchased_identity_collision"
            && _root.testKShopSaveCount == 0
            && currentToken() == tokenBefore
            && _root.商城已购买物品.length == 2
            && claimBatchLane().receipts.length == 0,
            "digest collision across distinct tuples fails closed every projection, zero write");
    }

    private static function testClaimBatchCapacityZeroWriteNoRotation():Void {
        seedTwoClaimRows();
        _root.物品栏.背包 = new ArrayInventory(null, 1);
        _root.物品栏.背包.add(0, BaseItem.create("测试手枪", 1));
        // 药剂栏容量 0：同名药剂才有处可合并的误布景变成真实 inventory_full。
        _root.物品栏.药剂栏 = new ArrayInventory(null, 0);
        var tokenBefore:String = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.capacity.bag", tokenBefore, [FP_POTION], false));
        var bagFull:Object = lastResponse();
        check(!bagFull.success && bagFull.error == "inventory_full"
            && _root.商城已购买物品.length == 2
            && _root.testKShopSaveCount == 0
            && currentToken() == tokenBefore
            && claimBatchLane().receipts.length == 0
            && _root.物品栏.背包.getItem(0).name == "测试手枪",
            "claimBatch capacity shortfall: whole batch zero write and token NOT rotated");

        seedTwoClaimRows();
        _root.收集品栏.情报.add("测试情报", 1);
        tokenBefore = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.capacity.intel", tokenBefore, [FP_INTEL], false));
        var intelFull:Object = lastResponse();
        check(!intelFull.success && intelFull.error == "destination_full"
            && _root.商城已购买物品.length == 2
            && _root.testKShopSaveCount == 0
            && currentToken() == tokenBefore
            && claimBatchLane().receipts.length == 0,
            "claimBatch information destination full: zero write, token unchanged");
    }

    private static function testClaimBatchAcquireFalseRestoresAndReturnsAcquireFailed():Void {
        seedTwoClaimRows();
        _root.存档系统.dirtyMark = false;
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var tokenBefore:String = currentToken();
        // 经 Object 别名替换类静态方法，绕过 CS6 对方法槽赋值的严格类型检查。
        var itemUtilClass:Object = org.flashNight.arki.item.ItemUtil;
        var oldAcquire:Function = itemUtilClass.acquire;
        var acquireCalls:Number = 0;
        itemUtilClass.acquire = function(items:Array, context:Object):Boolean {
            acquireCalls++;
            return false;
        };
        dispatchShop("shopClaimBatch",
            batchParams("kcb.acquire.false", tokenBefore, [FP_POTION, FP_INTEL], false));
        itemUtilClass.acquire = oldAcquire;
        var response:Object = lastResponse();
        check(!response.success && response.error == "acquire_failed"
            && acquireCalls == 1
            && response.purchasedToken == tokenBefore
            && currentToken() == tokenBefore
            && _root.商城已购买物品.length == 2
            && _root.物品栏.背包.getIndexes().length == 0
            && _root.收集品栏.情报.getValue("测试情报") == 0
            && _root.存档系统.dirtyMark === true
            && claimBatchLane().receipts.length == 0
            && receipts.length == 0
            && _root.testKShopSaveCount == 0
            && PlayerAssetTransaction.current() == null,
            "claimBatch aggregate acquire false: assets and token restored, stays dirty, definitive acquire_failed");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimBatchListenerFaultRestoresExactSnapshot():Void {
        seedTwoClaimRows();
        _root.存档系统.dirtyMark = false;
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var tokenBefore:String = currentToken();
        var bag:ArrayInventory = _root.物品栏.背包;
        var holder:MovieClip = _root.createEmptyMovieClip(
            "__kshopBatchListenerFault", _root.getNextHighestDepth());
        var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
        bag.setDispatcher(dispatcher);
        dispatcher.subscribe("ItemAdded", function():Void {
            throw "kshop_batch_added_listener_failed";
        });
        var params:Object = batchParams("kcb.listener.fault", tokenBefore, [FP_POTION], false);
        var beforeReplies:Number = _root.server.replyCount;
        var fault = null;
        try {
            dispatchShop("shopClaimBatch", params);
        } catch (error) {
            fault = error;
        }
        check(hasRollbackReply(params, beforeReplies), "批量领取监听器异常重抛前仅回复一次原交易未提交");
        check(fault == "kshop_batch_added_listener_failed"
            && bag.getItem("0") == null
            && _root.商城已购买物品.length == 2
            && currentToken() == tokenBefore
            && _root.存档系统.dirtyMark === true
            && claimBatchLane().receipts.length == 0
            && receipts.length == 0
            && _root.testKShopSaveCount == 0
            && PlayerAssetTransaction.current() == null
            && Number(EventBus.getInstance()["_dispatchDepth"]) == 0,
            "claimBatch acquire-cut listener fault: assets/list/token/lane restored, stays dirty");

        bag.setDispatcher(null);
        dispatchShop("shopClaimBatch",
            batchParams("kcb.listener.retry", tokenBefore, [FP_POTION], false));
        var retry:Object = lastResponse();
        check(retry.success === true && bag.getItem("0").value == 1
            && _root.商城已购买物品.length == 1
            && receipts.length == 1
            && PlayerAssetTransaction.current() == null,
            "claimBatch listener fault leaves the next independent batch healthy");
        holder.removeMovieClip();
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimBatchReceiptCutRestoresExactSnapshot():Void {
        seedTwoClaimRows();
        _root.存档系统.dirtyMark = false;
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var tokenBefore:String = currentToken();
        var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
        var supportClass:Object = support;
        var oldRecord:Function = supportClass.recordReceipt;
        supportClass.recordReceipt = function(lane:Object, receipt:Object):Boolean {
            throw "kshop_batch_receipt_cut";
            return false;
        };
        var params:Object = batchParams("kcb.receipt.cut", tokenBefore, [FP_POTION], false);
        var beforeReplies:Number = _root.server.replyCount;
        var fault = null;
        try {
            dispatchShop("shopClaimBatch", params);
        } catch (error) {
            fault = error;
        }
        supportClass.recordReceipt = oldRecord;
        check(hasRollbackReply(params, beforeReplies), "批量领取回执写入异常重抛前仅回复一次原交易未提交");
        check(fault == "kshop_batch_receipt_cut"
            && _root.物品栏.背包.getIndexes().length == 0
            && _root.商城已购买物品.length == 2
            && currentToken() == tokenBefore
            && _root.存档系统.dirtyMark === true
            && claimBatchLane().receipts.length == 0
            && receipts.length == 0
            && _root.testKShopSaveCount == 0
            && PlayerAssetTransaction.current() == null,
            "claimBatch receipt-append cut: assets/list/token/lane restored, stays dirty, zero fence");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimBatchNotCommittedRestoresAssets():Void {
        seedTwoClaimRows();
        _root.存档系统.dirtyMark = false;
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var tokenBefore:String = currentToken();
        nextStatus = "not_committed";
        dispatchShop("shopClaimBatch",
            batchParams("kcb.flush.false", tokenBefore, [FP_POTION, FP_INTEL], false));
        var response:Object = lastResponse();
        check(!response.success && response.error == "not_committed"
            && response.purchasedToken == tokenBefore
            && _root.物品栏.背包.getIndexes().length == 0
            && _root.收集品栏.情报.getValue("测试情报") == 0
            && _root.商城已购买物品.length == 2
            && currentToken() == tokenBefore
            && _root.存档系统.dirtyMark === true
            && claimBatchLane().receipts.length == 0
            && receipts.length == 0 && _root.testKShopSaveCount == 1
            && PlayerAssetTransaction.current() == null
            && Number(EventBus.getInstance()["_dispatchDepth"]) == 0,
            "claimBatch negative checkpoint: one attempt, zero receipts, assets restored, stays dirty, not_committed");

        fixture.reject = true;
        dispatchShop("shopClaimBatch",
            batchParams("kcb.flush.throw", tokenBefore, [FP_POTION], false));
        var thrown:Object = lastResponse();
        fixture.reject = false;
        check(!thrown.success && thrown.error == "not_committed"
            && _root.商城已购买物品.length == 2
            && currentToken() == tokenBefore
            && claimBatchLane().receipts.length == 0
            && receipts.length == 0 && _root.testKShopSaveCount == 2
            && PlayerAssetTransaction.current() == null,
            "claimBatch pre-accept rejection restores assets and answers not_committed");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimBatchPostFenceProjectionFaultKeepsDurableState():Void {
        seedTwoClaimRows();
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var tokenBefore:String = currentToken();
        var oldCatalog:Function = _root.UI系统.商城WebView.buildCatalog;
        _root.UI系统.商城WebView.buildCatalog = function():Array {
            throw "kshop_batch_catalog_failed";
            return null;
        };
        dispatchShop("shopClaimBatch",
            batchParams("kcb.postfence.fault", tokenBefore, [FP_POTION], false));
        var response:Object = lastResponse();
        _root.UI系统.商城WebView.buildCatalog = oldCatalog;
        check(response.success === true && response.refreshDeferred === true
            && response.replayed === false
            && _root.商城已购买物品.length == 1
            && _root.物品栏.背包.getItem(0).value == 1
            && currentToken() != tokenBefore
            && claimBatchLane().receipts.length == 1
            && receipts.length == 1
            && _root.testKShopSaveCount == 1
            && PlayerAssetTransaction.current() == null,
            "claimBatch post-fence projection fault: durable state kept, degrades to refreshDeferred");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimBatchReplayAndConflict():Void {
        seedTwoClaimRows();
        var requestToken:String = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.replay.base", requestToken, [FP_POTION, FP_INTEL], false));
        var first:Object = lastResponse();
        var savesAfterFirst:Number = _root.testKShopSaveCount;

        dispatchShop("shopClaimBatch",
            batchParams("kcb.replay.base", requestToken, [FP_POTION, FP_INTEL], false));
        var replay:Object = lastResponse();
        check(first.success && replay.success && replay.replayed === true
            && replay.committedPurchasedToken == first.committedPurchasedToken
            && replay.purchasedToken == currentToken()
            && replay.resultRows.length == 2
            && replay.resultRows[0].rowFingerprint == FP_POTION
            && _root.商城已购买物品.length == 0
            && _root.testKShopSaveCount == savesAfterFirst
            && claimBatchLane().receipts.length == 1,
            "same id + exact request: replayed first immutable result, zero fence, zero rotation");

        dispatchShop("shopClaimBatch",
            batchParams("kcb.replay.base", requestToken, [FP_POTION], false));
        var conflictRows:Object = lastResponse();
        check(!conflictRows.success && conflictRows.error == "operation_conflict"
            && _root.testKShopSaveCount == savesAfterFirst
            && _root.商城已购买物品.length == 0,
            "same id + different rows: operation_conflict, zero fence");

        dispatchShop("shopClaimBatch",
            batchParams("kcb.replay.base", currentToken(), [FP_POTION, FP_INTEL], false));
        var conflictToken:Object = lastResponse();
        check(!conflictToken.success && conflictToken.error == "operation_conflict"
            && _root.testKShopSaveCount == savesAfterFirst,
            "same id + different token: operation_conflict, zero fence");
    }

    private static function testClaimBatchReplayOnlyModes():Void {
        seedTwoClaimRows();
        var requestToken:String = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.replayonly.miss", "shop.old.epoch", [FP_POTION], true));
        var miss:Object = lastResponse();
        check(!miss.success && miss.error == "stale_state"
            && _root.testKShopSaveCount == 0
            && currentToken() == requestToken
            && _root.商城已购买物品.length == 2
            && _root.物品栏.背包.getIndexes().length == 0,
            "replayOnly without prior receipt: stale_state, zero write and zero fence");

        dispatchShop("shopClaimBatch",
            batchParams("kcb.replayonly.base", requestToken, [FP_POTION], false));
        var first:Object = lastResponse();
        var savesAfterFirst:Number = _root.testKShopSaveCount;
        dispatchShop("shopClaimBatch",
            batchParams("kcb.replayonly.base", requestToken, [FP_POTION], true));
        var replay:Object = lastResponse();
        check(first.success && replay.success && replay.replayed === true
            && replay.committedPurchasedToken == first.committedPurchasedToken
            && _root.testKShopSaveCount == savesAfterFirst
            && claimBatchLane().receipts.length == 1,
            "replayOnly with prior receipt: exact replay, zero write");

        dispatchShop("shopClaimBatch",
            batchParams("kcb.replayonly.base", requestToken, [FP_INTEL], true));
        var conflict:Object = lastResponse();
        check(!conflict.success && conflict.error == "operation_conflict"
            && _root.testKShopSaveCount == savesAfterFirst,
            "replayOnly same id + different rows: operation_conflict, zero fence");
    }

    private static function testClaimBatchDuplicateTupleOrdinalRebase():Void {
        resetState();
        _root.商城已购买物品 = [
            ["legacy", "药剂", "消耗品", 40, 1],
            ["legacy", "药剂", "消耗品", 40, 1],
            ["legacy", "药剂", "消耗品", 40, 1]
        ];
        var requestToken:String = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.rebase.batch", requestToken,
                ["kpr1.144fe49a5fae01d1.0", "kpr1.144fe49a5fae01d1.1"], false));
        var batch:Object = lastResponse();
        check(batch.success && _root.商城已购买物品.length == 1
            && batch.purchasedView[0].rowFingerprint == "kpr1.144fe49a5fae01d1.0"
            && batch.purchased.length == 1,
            "claiming earlier duplicates rebases survivor ordinal in the new token epoch");

        callSeq++;
        dispatchShop("shopClaim",{
            callId:callSeq, v:1, purchasedIdx:0,
            expectedPurchasedToken:currentToken(),
            expectedRowFingerprint:"kpr1.144fe49a5fae01d1.2"
        });
        var stale:Object = lastResponse();
        check(!stale.success && stale.error == "stale_state"
            && _root.商城已购买物品.length == 1,
            "old-epoch ordinal fingerprint cannot claim the rebased row");

        callSeq++;
        dispatchShop("shopClaim",{
            callId:callSeq, v:1, purchasedIdx:0,
            expectedPurchasedToken:currentToken(),
            expectedRowFingerprint:"kpr1.144fe49a5fae01d1.0"
        });
        var claimed:Object = lastResponse();
        check(claimed.success && _root.商城已购买物品.length == 0
            && _root.物品栏.背包.getItem(0).value == 3,
            "rebased fingerprint claims the survivor exactly once");
    }

    private static function captureKshopSaveImage():Void {
        var image:Object = {
            saveExt:_root._saveExt,
            purchased:_root.商城已购买物品,
            bag:_root.物品栏.背包.toObject(),
            information:_root.收集品栏.情报.toObject()
        };
        _root.__kshopSaveWire = new LiteJSON().stringifySafe(image);
    }

    private static function restartFromKshopSaveImage():Void {
        var image:Object = new LiteJSON().parse(String(_root.__kshopSaveWire));
        _root._saveExt = image.saveExt;
        _root.商城已购买物品 = image.purchased;
        _root.物品栏.背包 = new ArrayInventory(image.bag, 50);
        _root.收集品栏.情报 = new DictCollection(image.information);
        // 进程重启后 runtime token 丢失；新 epoch 由重新铸 token 模拟。
        _root.UI系统.商城WebView.rotatePurchasedToken();
    }

    private static function testClaimBatchRestartKeepsDurableCut():Void {
        seedTwoClaimRows();
        PlayerAssetTransaction.resetForTests();
        var requestToken:String = currentToken();
        dispatchShop("shopClaimBatch",
            batchParams("kcb.restart.base", requestToken, [FP_POTION, FP_INTEL], false),true);
        captureKshopSaveImage();
        CheckpointFixture.complete(fixture,"confirmed",true);
        var first:Object = lastResponse();
        var savesAfterFirst:Number = _root.testKShopSaveCount;

        // 成功回包丢失 → 真实 save-image 重启（JSON wire 往返，非进程内 reset）。
        restartFromKshopSaveImage();
        var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
        var laneState:Object = support.ensureLane();
        var receipt:Object = laneState.ok
            ? support.lookupReceipt(laneState.lane, "kcb.restart.base") : null;
        callSeq++;
        _root.server.sent = null;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var bulk:Object = lastResponse();
        check(first.success && receipt != null
            && receipt.committedPurchasedToken == first.committedPurchasedToken
            && _root.商城已购买物品.length == 0
            && _root.物品栏.背包.getItem(0).value == 1
            && _root.收集品栏.情报.getValue("测试情报") == 1
            && bulk.success && bulk.purchased.length == 0,
            "restart from durable save image shows only the atomic {0,K}=K cut, never a partial batch");

        dispatchShop("shopClaimBatch",
            batchParams("kcb.restart.base", requestToken, [FP_POTION, FP_INTEL], false));
        var replay:Object = lastResponse();
        check(replay.success && replay.replayed === true
            && replay.committedPurchasedToken == first.committedPurchasedToken
            && _root.testKShopSaveCount == savesAfterFirst
            && _root.商城已购买物品.length == 0,
            "same-id request after restart replays the persisted receipt without another fence");
        PlayerAssetTransaction.resetForTests();
    }

    private static function testClaimBatchLaneQuarantineOnlyBlocksBatch():Void {
        seedTwoClaimRows();
        var requestToken:String = currentToken();
        _root._saveExt.kshopClaimBatch = {v:2, receipts:[]};
        dispatchShop("shopClaimBatch",
            batchParams("kcb.quarantine.future", requestToken, [FP_POTION], false));
        var future:Object = lastResponse();
        _root._saveExt.kshopClaimBatch = {v:1, receipts:[{broken:true}]};
        dispatchShop("shopClaimBatch",
            batchParams("kcb.quarantine.malformed", requestToken, [FP_POTION], false));
        var malformed:Object = lastResponse();
        check(!future.success && future.error == "batch_lane_quarantined"
            && !malformed.success && malformed.error == "batch_lane_quarantined"
            && _root.testKShopSaveCount == 0
            && currentToken() == requestToken
            && _root.商城已购买物品.length == 2,
            "future/malformed lane quarantines only the batch capability, zero write");

        callSeq++;
        _root.gameCommands["shopBulkQuery"]({callId:callSeq});
        var bulk:Object = lastResponse();
        var preview:Object = requestPreview([{idx:0, qty:1}]);
        var commit:Object = requestCommit(preview.checkoutToken);
        callSeq++;
        dispatchShop("shopClaim",{
            callId:callSeq, v:1, purchasedIdx:0,
            expectedPurchasedToken:currentToken(),
            expectedRowFingerprint:FP_POTION
        });
        var claim:Object = lastResponse();
        check(bulk.success && commit.success && claim.success
            && _root.商城已购买物品.length == 1
            && _root.testKShopSaveCount == 2,
            "quarantined lane does not block bulkQuery, checkout or single claim");
    }


    private static function requestPreview(cart:Array):Object {
        callSeq++;
        _root.server.sent = null;
        _root.gameCommands["shopCheckoutPreview"]({v:1, callId:callSeq, cart:cart});
        return new LiteJSON().parse(String(_root.server.sent));
    }

    private static function requestCommit(token:String):Object {
        callSeq++;
        _root.server.sent = null;
        dispatchShop("shopCheckoutCommit",{v:1, callId:callSeq, expectedCheckoutToken:token});
        return new LiteJSON().parse(String(_root.server.sent));
    }


    // 模拟经 Host 校验后附加的信封。不要在 checkpoint() 调用栈内完成。
    private static function dispatchShop(command:String, params:Object, hold:Boolean):Void {
        var op:Object = {slot:_root.savePath, saveId:fixture.saveId,
            id:"unit." + (++operationSeq), kind:command == "shopClaim" ? "claim" : "checkout"};
        if (command == "shopClaimBatch") {
            op.id = params.batchOperationId;
            op.kind = "claimBatch";
            op.request = {v:1, expectedPurchasedToken:params.expectedPurchasedToken, rows:params.rows};
        }
        params.shopOperation = op;
        var earlier:Object = fixture.pending;
        var count:Number = fixture.count;
        var server:Object = org.flashNight.neur.Server.ServerManager.getInstance();
        server.handleGameCommand(command, params);
        _root.testKShopSaveCount += fixture.count - count;
        if (earlier == null && fixture.pending != null) {
            var reason:String = op.kind == "claimBatch" ? "shop.claim_batch" : "shop." + op.kind;
            if (fixture.reason !== reason || fixture.pending.operationId !== op.id
                    || fixture.pending.attempt !== 1 || fixture.pending.kind !== "asset"
                    || fixture.pending.transaction.state !== "durable_pending") throw new Error("bad_kshop_checkpoint");
            if (hold !== true && !CheckpointFixture.complete(fixture, nextStatus, true)) {
                throw new Error("kshop_settle_failed");
            }
        }
    }

    private static function probe(operation:Object):Object {
        _root.server.sent = null;
        var server:Object = org.flashNight.neur.Server.ServerManager.getInstance();
        server.handleGameCommand("shopBulkQuery", {callId:++callSeq, shopProbe:operation});
        return lastResponse();
    }

    private static function testImportedLastReceipt():Void {
        resetState();
        var oldOp:Object = {slot:_root.savePath, saveId:"11111111111111111111111111111111",
            id:"unit." + (++operationSeq), kind:"checkout"};
        var history:Object = {v:1, operation:oldOp};
        _root._saveExt.kshopLast = history;
        var local:Object = {slot:_root.savePath, saveId:fixture.saveId, id:oldOp.id, kind:"checkout"};
        check(probe(oldOp).error == "commit_pending", "外档回执不能用于当前角色的对账");
        var localResult:Object = probe(local);
        check(localResult.success === true && localResult.shopResult.status == "not_committed"
            && _root.UI系统.商城WebView.isRetiredShop(local) && _root._saveExt.kshopLast === history,
            "本档同编号的未见交易作废，保留导入的原回执");

        var preview:Object = requestPreview([{idx:0,qty:1}]);
        var params:Object = {v:1, callId:++callSeq, expectedCheckoutToken:preview.checkoutToken};
        _root.server.sent = null;
        dispatchShop("shopCheckoutCommit", params, true);
        check(_root.server.sent == null && fixture.pending != null && params.shopOperation.id != oldOp.id
            && CheckpointFixture.complete(fixture, "not_committed", false)
            && _root._saveExt.kshopLast === history && _root.虚拟币 == 1000
            && _root.物品栏.背包.getIndexes().length == 0 && _root.商城购物车.length == 1
            && probe(params.shopOperation).shopResult.status == "not_committed",
            "a rejected checkout on a restored save restores its original history and all assets");

        preview = requestPreview([{idx:0,qty:1}]);
        params = {v:1, callId:++callSeq, expectedCheckoutToken:preview.checkoutToken};
        dispatchShop("shopCheckoutCommit", params);
        var committed:Object = lastResponse();
        captureKshopSaveImage();
        restartFromKshopSaveImage();
        check(committed.success && _root.虚拟币 == 960 && _root.testKShopSaveCount == 2
            && _root._saveExt.kshopLast.operation.saveId === fixture.saveId
            && probe(params.shopOperation).shopResult.status == "confirmed" && probe(oldOp).error == "commit_pending",
            "a confirmed checkout replaces imported history and proves only the new receipt after reload");

        resetState();
        _root._saveExt.kshopLast = {v:1, operation:{slot:"old-slot", saveId:fixture.saveId,
            id:"unit." + (operationSeq + 1), kind:"claim"}};
        params = {v:1, callId:++callSeq, purchasedIdx:0, expectedPurchasedToken:currentToken(),
            expectedRowFingerprint:FP_POTION};
        dispatchShop("shopClaim", params);
        check(lastResponse().success && _root.商城已购买物品.length == 0 && _root.testKShopSaveCount == 1
            && _root._saveExt.kshopLast.operation.slot === _root.savePath
            && probe(params.shopOperation).shopResult.status == "confirmed",
            "valid history from a different slot does not block one single claim");

        resetState();
        var bad:Array = [
            {v:2, operation:local},
            {v:1, operation:local, extra:true},
            {v:1, operation:{kind:"checkout", slot:"bad.slot", saveId:fixture.saveId, id:"op"}},
            {v:1, operation:{kind:"claim", slot:"old-slot", saveId:"zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", id:"op"}},
            {v:1, operation:{kind:"claim", slot:"old-slot", saveId:"00000000000000000000000000000000", id:"op"}},
            {v:1, operation:{kind:"claim", slot:"old-slot", saveId:fixture.saveId, id:""}},
            {v:1, operation:{kind:"unknown", slot:"old-slot", saveId:fixture.saveId, id:"op"}}
        ];
        var refused:Boolean = true;
        for (var i:Number = 0; i < bad.length; i++) {
            _root._saveExt.kshopLast = bad[i];
            refused = refused && probe(local).error == "commit_pending"
                && !_root.UI系统.商城WebView.isRetiredShop(local);
            preview = requestPreview([{idx:0,qty:1}]);
            refused = refused && requestCommit(preview.checkoutToken).error == "shop_receipt_invalid"
                && _root._saveExt.kshopLast === bad[i];
        }
        check(refused && _root.虚拟币 == 1000 && _root.testKShopSaveCount == 0,
            "future or malformed receipts neither prove success nor permit overwriting the saved history");
    }

    private static function testUnseenOpRetirementAndDeadlockRecovery():Void {
        seedTwoClaimRows();
        var view:Object = _root.UI系统.商城WebView;
        var active:Object = {callId:++callSeq, v:1, purchasedIdx:0, expectedPurchasedToken:currentToken(),
            expectedRowFingerprint:FP_POTION};
        dispatchShop("shopClaim", active, true);
        var blocked:Object = batchParams("kcb.behind", currentToken(), [FP_INTEL], false);
        dispatchShop("shopClaimBatch", blocked);
        var refused:Object = lastResponse();
        check(refused.error == "commit_pending" && view.sameOperation(refused.shopOperation, blocked.shopOperation)
                && probe(blocked.shopOperation).error == "commit_pending" && view.retiredShopOrder.length == 0
                && fixture.pending.operationId === active.shopOperation.id,
            "另一笔商城交易占用期间只报告待确认，不作废被阻挡的操作");
        if (!CheckpointFixture.complete(fixture, "not_committed", false)) throw new Error("blocked_trade_cleanup");
        var settled:Object = probe(blocked.shopOperation);
        check(settled.success === true && settled.shopResult.status == "not_committed"
                && view.sameOperation(settled.shopResult.operation, blocked.shopOperation)
                && view.isRetiredShop(blocked.shopOperation),
            "原笔结清后被阻挡的操作可按其请求查到未提交");
        _root.gameCommands["shopClaimBatch"](blocked);
        check(lastResponse().error == "reconcile_required" && fixture.pending == null
                && _root.testKShopSaveCount == 1 && _root.商城已购买物品.length == 2,
            "被阻挡的批次作废后，迟到请求不能再次领取");

        seedTwoClaimRows();
        var checkout:Object = {kind:"checkout", slot:_root.savePath, saveId:fixture.saveId, id:"lost.checkout"};
        var claim:Object = {kind:"claim", slot:_root.savePath, saveId:fixture.saveId, id:"lost.claim"};
        var batch:Object = {kind:"claimBatch", slot:_root.savePath, saveId:fixture.saveId, id:"lost.batch",
            request:{v:1, expectedPurchasedToken:currentToken(), rows:[FP_POTION]}};
        var before:Number = fixture.count;
        check(probe(checkout).shopResult.status == "not_committed" && probe(claim).shopResult.status == "not_committed"
                && probe(batch).shopResult.status == "not_committed" && probe(batch).shopResult.status == "not_committed"
                && view.retiredShopOrder.length == 3 && view.isRetiredShop(checkout) && view.isRetiredShop(claim)
                && view.isRetiredShop(batch), "三类未送达交易在空闲时均可作废，重复查询不重复入队");
        batch.request.rows[0] = FP_INTEL;
        check(view.shopOutcome(batch) == "" && probe(batch).error == "commit_pending" && view.isRetiredShop(batch),
            "批次行使用独立副本，改行不能借用或覆写原编号的作废记录");
        batch.request.rows[0] = FP_POTION;
        check(view.shopOutcome(batch) == "not_committed",
            "冲突探测后原批次仍保留首次作废结论");
        var preview:Object = requestPreview([{idx:0,qty:1}]);
        _root.gameCommands["shopCheckoutCommit"]({v:1, callId:++callSeq, shopOperation:checkout,
            expectedCheckoutToken:preview.checkoutToken});
        check(lastResponse().error == "reconcile_required" && view.checkoutPlan.token === preview.checkoutToken
                && _root.虚拟币 == 1000 && _root.商城购物车.length == 1,
            "迟到结账在消费预览或扣款前被拦截");
        var token:String = currentToken();
        _root.gameCommands["shopClaim"]({v:1, callId:++callSeq, shopOperation:claim, purchasedIdx:0,
            expectedPurchasedToken:token, expectedRowFingerprint:FP_POTION});
        check(lastResponse().error == "reconcile_required" && currentToken() == token
                && _root.商城已购买物品.length == 2, "迟到的单项领取不消耗令牌或待领项");
        var late:Object = batchParams(batch.id, batch.request.expectedPurchasedToken, batch.request.rows, false);
        late.shopOperation = batch;
        _root.gameCommands["shopClaimBatch"](late);
        check(lastResponse().error == "reconcile_required" && currentToken() == token
                && _root.商城已购买物品.length == 2 && _root.物品栏.背包.getIndexes().length == 0
                && _root._saveExt.kshopClaimBatch == null && _root._saveExt.kshopLast == null
                && fixture.count == before && view.pendingShop == null,
            "迟到的批量领取在令牌检查前被拦截，三类请求均未产生资产或存档写入");

        var owner:Object = _root.存档系统;
        try {
            _root.存档系统 = {};
            check(!view.isRetiredShop(batch) && view.shopOutcome(batch) == "",
                "相同槽位和存档标识的其他 owner 不继承内存拒绝记录");
        } finally { _root.存档系统 = owner; }
        for (var i:Number = 0; i < 62; i++) {
            view.retireUnseenShop({kind:"checkout", slot:_root.savePath, saveId:fixture.saveId, id:"bounded." + i});
        }
        check(view.retiredShopOrder.length == 64 && !view.isRetiredShop(checkout)
                && view.isRetiredShop(claim) && view.isRetiredShop(batch), "第 65 笔作废只淘汰最早一笔");
    }

    private static function testUnseenShopGuards():Void {
        resetState();
        var view:Object = _root.UI系统.商城WebView;
        var op:Object = {kind:"checkout", slot:_root.savePath, saveId:fixture.saveId, id:"guard.checkout"};
        var manager:Object = fixture.manager;
        var oldStatus:Function = manager.saveStatus;
        var phase:String = "reconnecting";
        try {
            fixture.pending = {};
            check(probe(op).error == "commit_pending" && view.retireUnseenShop(op) == "" && !view.isRetiredShop(op),
                "其他领域的受保护写入阻止作废");
            fixture.pending = null;
            manager.saveStatus = function():Object {
                var status:Object = oldStatus.call(this);
                status.phase = phase;
                return status;
            };
            check(probe(op).error == "commit_pending" && !view.isRetiredShop(op), "重连时禁止作废");
            phase = "transfer";
            check(probe(op).error == "commit_pending" && !view.isRetiredShop(op), "交接存档时禁止作废");
        } finally {
            fixture.pending = null;
            manager.saveStatus = oldStatus;
        }
        var transaction:Object = PlayerAssetTransaction.begin({source:"kshop_purchase", reason:"checkout"});
        try {
            check(probe(op).error == "commit_pending" && !view.isRetiredShop(op), "物资事务未退出时禁止作废");
        } finally { PlayerAssetTransaction.rollback(transaction); }

        var foreign:Object = view.cloneShopOperation(op);
        foreign.slot = "different-slot";
        check(probe(foreign).error == "commit_pending" && !view.isRetiredShop(foreign), "异槽请求不能作废");
        foreign.slot = _root.savePath;
        foreign.saveId = "11111111111111111111111111111111";
        check(probe(foreign).error == "commit_pending" && !view.isRetiredShop(foreign), "异档请求不能作废");
        _root._saveExt.kshopLast = {v:2};
        check(probe(op).error == "commit_pending" && !view.isRetiredShop(op), "未知版本的商城历史阻止作废");
        delete _root._saveExt.kshopLast;

        var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
        var token:String = currentToken();
        var batch:Object = {kind:"claimBatch", slot:_root.savePath, saveId:fixture.saveId, id:"guard.batch",
            request:{v:1, expectedPurchasedToken:token, rows:[FP_POTION]}};
        _root._saveExt.kshopClaimBatch = {v:2, receipts:[]};
        check(probe(batch).error == "commit_pending" && !view.isRetiredShop(batch),
            "隔离中的批次账簿不能证明未提交");
        var receipt:Object = support.buildReceipt(batch.id, token, [FP_INTEL], "shop.committed");
        _root._saveExt.kshopClaimBatch = {v:1, receipts:[receipt]};
        check(probe(batch).error == "commit_pending" && !view.isRetiredShop(batch)
                && _root._saveExt.kshopClaimBatch.receipts[0] === receipt,
            "同编号不同领取行不得覆盖或作废已保存的批次");
        batch.request.rows = [FP_INTEL];
        check(probe(batch).shopResult.status == "confirmed" && !view.isRetiredShop(batch),
            "同编号原始请求仍按持久回执确认");
        delete _root._saveExt.kshopClaimBatch;

        var tooMany:Array = [];
        for (var i:Number = 0; i <= support.MAX_BATCH_ROWS; i++) tooMany.push("kpr1.0123456789abcdef." + i);
        var malformed:Array = [null, {v:2, expectedPurchasedToken:token, rows:[FP_POTION]},
            {v:1, expectedPurchasedToken:"", rows:[FP_POTION]}, {v:1, expectedPurchasedToken:token, rows:[]},
            {v:1, expectedPurchasedToken:token, rows:["bad"]}, {v:1, expectedPurchasedToken:token, rows:tooMany},
            {v:1, expectedPurchasedToken:token, rows:[FP_POTION, FP_POTION]}];
        var refused:Boolean = true;
        for (var j:Number = 0; j < malformed.length; j++) {
            batch.request = malformed[j];
            if (probe(batch).error != "commit_pending") refused = false;
        }
        op.kind = "other";
        if (probe(op).error != "commit_pending") refused = false;
        op.kind = "claim";
        op.id = "bad id";
        check(refused && probe(op).error == "commit_pending" && view.retiredShopOrder.length == 0
                && view.rejectedShop == null, "无效操作、令牌、行数、指纹或重复行均不能形成作废记录");
    }

    private static function testShopContextOpenFaults():Void {
        resetState();
        var items:Object = org.flashNight.arki.item.ItemUtil;
        var transactions:Object = org.flashNight.arki.item.PlayerAssetTransaction;
        var capture:Function = items.capturePlayerAssetSnapshot;
        var beginTransaction:Function = transactions.begin;
        var params:Object = {callId:++callSeq, v:1, purchasedIdx:0, expectedPurchasedToken:currentToken(),
            expectedRowFingerprint:FP_POTION};
        var view:Object = _root.UI系统.商城WebView;
        try {
            items.capturePlayerAssetSnapshot = function() { throw "snapshot_failed"; };
            dispatchShop("shopClaim", params);
            var reply:Object = lastResponse();
            check(reply.success === false && reply.error == "busy" && reply.callId === params.callId
                    && view.sameOperation(reply.shopOperation, params.shopOperation) && view.pendingShop == null,
                "快照异常释放占用并关联回复 busy");
            items.capturePlayerAssetSnapshot = capture;
            transactions.begin = function(context:Object) { throw "begin_failed"; };
            params.callId = ++callSeq;
            dispatchShop("shopClaim", params);
            reply = lastResponse();
            check(reply.success === false && reply.error == "busy" && reply.callId === params.callId
                    && view.sameOperation(reply.shopOperation, params.shopOperation) && view.pendingShop == null
                    && PlayerAssetTransaction.current() == null && _root.testKShopSaveCount == 0
                    && _root.商城已购买物品.length == 1 && _root.物品栏.背包.getIndexes().length == 0,
                "开始事务异常回复 busy，保留物品和存档原状");
        } finally {
            items.capturePlayerAssetSnapshot = capture;
            transactions.begin = beginTransaction;
        }
    }

    private static function testProtectedDispatch():Void {
        seedTwoClaimRows();
        var server:Object = org.flashNight.neur.Server.ServerManager.getInstance();
        var parked:Object = {};
        var commands:Array = ["shopCheckout", "shopCheckoutCommit", "shopClaim", "shopClaimBatch"];
        for (var i:Number = 0; i < commands.length; i++) {
            var cmd:String = commands[i];
            var args:Object = cmd == "shopClaimBatch"
                ? batchParams("kcb.blocked", currentToken(), [FP_POTION], false) : {callId:++callSeq};
            fixture.pending = parked;
            _root.server.sent = null;
            dispatchShop(cmd, args);
            var reply:Object = _root.server.sent == null ? null : lastResponse();
            check(reply != null && reply.success === false && reply.callId == args.callId
                    && reply.error == "busy" && reply.shopOperation.id == args.shopOperation.id
                    && fixture.pending === parked && _root.testKShopSaveCount == 0,
                cmd + ": a different protected write gets a correlated refusal before first write");
            fixture.pending = null;
            // 模拟拒绝回包丢失。重新读取时只查原笔，不重发请求。
            var result:Object = probe(args.shopOperation);
            check(result.success && result.shopResult.status == "not_committed"
                    && _root.虚拟币 == 1000 && _root.商城已购买物品.length == 2 && _root.物品栏.背包.getIndexes().length == 0,
                cmd + ": a lost refusal is still queryable without spending or delivering");
        }
        var oldPause:Function = _root.gameCommands.webPanelPause;
        var paused:Boolean = false;
        fixture.pending = parked;
        _root.server.sent = null;
        try {
            _root.gameCommands.webPanelPause = function():Void { paused = true; };
            server.handleGameCommand("webPanelPause", {});
            server.handleGameCommand("shopSaveCart", {callId:++callSeq, cart:[]});
            check(paused && _root.server.sent == null && fixture.pending === parked,
                "an opening web panel can take its own pause while cart writes stay blocked");
        } finally {
            fixture.pending = null;
            if (oldPause == undefined) delete _root.gameCommands.webPanelPause;
            else _root.gameCommands.webPanelPause = oldPause;
        }
    }

    private static function testCheckpointLifecycle():Void {
        seedTwoClaimRows();
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void { receipts.push(receipt); });
        var token:String = currentToken();
        var view:Object = _root.UI系统.商城WebView;
        var params:Object = batchParams("kcb.network", token, [FP_POTION], false);
        fixture.busy = true;
        _root.存档系统.dirtyMark = false;
        dispatchShop("shopClaimBatch", params);
        check(lastResponse().error == "busy" && _root.testKShopSaveCount == 0 && !_root.存档系统.dirtyMark
                && currentToken() == token && _root.商城已购买物品.length == 2 && _root._saveExt.kshopClaimBatch == null,
            "busy before first write leaves items, token, lane and save owner untouched");
        fixture.busy = false;
        _root.server.sent = null;
        dispatchShop("shopClaimBatch", params, true);
        var frozen:Object = fixture.pending;
        var operation:Object = params.shopOperation;
        var proof:Object = fixture.proof;
        var stagedToken:String = currentToken();
        check(_root.server.sent == null && frozen != null && frozen.transaction.state == "durable_pending"
                && PlayerAssetTransaction.current() == null && _root.testKShopSaveCount == 1 && receipts.length == 0,
            "candidate is parked, with neither a success reply nor a PAT receipt");
        check(probe(null).error == "commit_pending" && probe(operation).error == "commit_pending"
                && currentToken() == stagedToken && receipts.length == 0,
            "neither a plain list nor an exact query exposes unconfirmed business state");
        dispatchShop("shopClaimBatch", batchParams("kcb.network", token, [FP_POTION], false));
        check(lastResponse().error == "commit_pending" && fixture.pending === frozen && _root.testKShopSaveCount == 1
                && _root.商城已购买物品.length == 1 && _root.物品栏.背包.getItem(0).value == 1,
            "a repeated batch while the reply is missing cannot redeliver");
        var originalId:String = fixture.saveId;
        fixture.saveId = "ffffffffffffffffffffffffffffffff";
        check(!frozen.settle("confirmed", frozen.context) && !CheckpointFixture.complete(fixture,"confirmed",true)
                && fixture.pending === frozen && receipts.length == 0,
            "a different save in the same slot cannot release the owner or publish its receipt");
        fixture.saveId = originalId;
        var lane:Object = _root._saveExt.kshopClaimBatch;
        _root._saveExt.kshopClaimBatch = {};
        check(!CheckpointFixture.complete(fixture,"confirmed",false) && fixture.pending === frozen
                && !CheckpointFixture.complete(fixture,"not_committed",false) && receipts.length == 0,
            "a changed candidate holds recovery and never rolls back a confirmed commit");
        _root._saveExt.kshopClaimBatch = lane;
        _root.server.sent = null;
        check(CheckpointFixture.complete(fixture, "confirmed", false) && _root.server.sent == null
                && receipts.length == 1 && frozen.transaction.state == "committed" && view.pendingShop == null,
            "disconnected confirmation publishes PAT exactly once without calling the dead connection");
        proof.replyLive = true;
        frozen.done("confirmed", proof, frozen.context);
        check(_root.server.sent == null && receipts.length == 1 && _root.testKShopSaveCount == 1,
            "late delivery of the same completion is inert");
        captureKshopSaveImage();
        restartFromKshopSaveImage();
        var result:Object = probe(operation);
        check(result.success && result.shopResult.status == "confirmed" && result.purchased.length == 1,
            "the saved batch receipt confirms its exact operation after reload");
        fixture.busy = true;
        dispatchShop("shopClaimBatch", batchParams("kcb.network", token, [FP_POTION], true));
        fixture.busy = false;
        check(lastResponse().error == "reconcile_required" && probe(operation).shopResult.status == "confirmed"
                && _root.testKShopSaveCount == 1 && _root.商城已购买物品.length == 1,
            "a replay during a busy checkpoint never turns a saved receipt into a negative result");
        operation.request.rows = [FP_INTEL];
        check(probe(operation).error == "commit_pending" && _root.testKShopSaveCount == 1,
            "a different claim set cannot borrow the original batch receipt");

        resetState();
        var preview:Object = requestPreview([{idx:0,qty:1}]);
        fixture.saveId = "11111111111111111111111111111111";
        check(requestCommit(preview.checkoutToken).error == "stale_state"
                && _root.testKShopSaveCount == 0 && _root.虚拟币 == 1000,
            "a checkout preview belongs to its original save identity");
        fixture.saveId = originalId;
        preview = requestPreview([{idx:0,qty:1}]);
        params = {v:1,callId:++callSeq,expectedCheckoutToken:preview.checkoutToken};
        _root.server.sent = null;
        dispatchShop("shopCheckoutCommit", params, true);
        var bag:Object = _root.物品栏.背包;
        _root.物品栏.背包 = new ArrayInventory(null,50);
        check(!CheckpointFixture.complete(fixture,"not_committed",true)
                && fixture.pending != null && _root.server.sent == null && receipts.length == 1,
            "failed asset restoration keeps the recovery lock and sends no terminal error");
        _root.物品栏.背包 = bag;
        check(CheckpointFixture.complete(fixture,"not_committed",false) && _root.server.sent == null
                && _root.虚拟币 == 1000 && bag.getIndexes().length == 0 && _root.商城购物车.length == 1
                && _root._saveExt.kshopLast == null && probe(params.shopOperation).shopResult.status == "not_committed",
            "restoration retry repairs assets first, then releases a definitive negative result");

        resetState();
        params = {v:1,callId:++callSeq,purchasedIdx:0,expectedPurchasedToken:currentToken(),
            expectedRowFingerprint:FP_POTION};
        dispatchShop("shopClaim",params,true);
        check(_root.server.sent == null && probe(params.shopOperation).error == "commit_pending"
                && CheckpointFixture.complete(fixture,"confirmed",false), "single claim also waits for confirmation");
        captureKshopSaveImage();
        restartFromKshopSaveImage();
        result = probe(params.shopOperation);
        check(result.shopResult.status == "confirmed" && result.purchased.length == 0 && receipts.length == 2,
            "single claim proves the original operation from the restored save");
        _root.gameCommands["shopClaim"](params);
        check(lastResponse().error == "reconcile_required" && _root.testKShopSaveCount == 1
                && _root.物品栏.背包.getItem(0).value == 1 && receipts.length == 2,
            "replaying a completed operation only requests reconciliation");
        PlayerAssetTransaction.resetForTests();
    }
    private static function itemData(name:String, type:String, useName:String, price:Number):Object {
        return {name:name, displayname:name, icon:name, type:type, use:useName, price:price, data:{level:1}};
    }

    private static function check(value:Boolean, label:String):Void {
        if (value) {
            passed++;
            trace("[PASS] " + label);
        } else {
            failed++;
            trace("[FAIL] " + label);
        }
    }
}
