import org.flashNight.arki.item.NpcShopAccessService;
import org.flashNight.aven.test.*;

import org.flashNight.arki.item.InventoryPanelService;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.PlayerAssetTransaction;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.item.itemCollection.DictCollection;
import org.flashNight.arki.ui.PanelRequestEnvelope;
import org.flashNight.gesh.number.NumberUtil;
import org.flashNight.neur.Event.EventBus;
import org.flashNight.neur.Event.LifecycleEventDispatcher;
import org.flashNight.neur.Server.SaveManager;
import org.flashNight.neur.Server.test.ArchiveFixture;

class org.flashNight.arki.item.NpcShopPanelServiceTest {
    private static var passed:Number = 0;
    private static var failed:Number = 0;
    private static var _driveArchive:Boolean;
    private static var TRADE_SLOT:String = "cf7_agent_npc_trade_fixture";

    public static function runAllTests():Void {
        var admission:Object = org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.begin();
        var manager:Object=SaveManager.getInstance();
        var request:Function=manager.requestSave;
        var ownRequest:Boolean=manager.hasOwnProperty("requestSave");
        var flags:Object={dirty:manager._dirtyMark,generation:manager._dirtyGeneration};
        var priorOwner:Object=_root.存档系统;
        var priorSlot=_root.savePath;
        var hadOwner:Boolean=Object.prototype.hasOwnProperty.call(_root,"存档系统");
        var hadSlot:Boolean=Object.prototype.hasOwnProperty.call(_root,"savePath");
        _driveArchive=false;
        manager.requestSave=function(reason:String,immediate:Boolean):Void {
            if (reason!=="asset_tx.commit" || immediate!==true || _root.存档系统.dirtyMark!==true) {
                _root.testNpcShopSaveCount=-1000;return;
            }
            _root.testNpcShopSaveCount++;
            if (NpcShopPanelServiceTest._driveArchive) request.call(manager,reason,immediate);
        };
        try {
            // The first shop snapshot binds the slot and owner for every later preview.
            _root.savePath=TRADE_SLOT;
            org.flashNight.arki.item.NpcShopAccessFixture.install();
            runIsolatedTests();
        } finally {
            _driveArchive=false;
            org.flashNight.arki.item.NpcShopAccessFixture.restore();
            if (ownRequest) manager.requestSave=request; else delete manager.requestSave;
            manager._dirtyMark=flags.dirty;manager._dirtyGeneration=flags.generation;
            if (hadOwner) _root.存档系统=priorOwner; else delete _root.存档系统;
            if (hadSlot) _root.savePath=priorSlot; else delete _root.savePath;
            org.flashNight.neur.Server.test.LegacySettingsAdmissionFixture.end(admission);
        }
    }

    private static function runIsolatedTests():Void {
        setup();
        testPermillePricingContract();
        testExactEconomicNumberContract();
        testSnapshotAndGate();
        testMaterialQuantityInvariantAndQuarantine();
        testLegacyIdentityFallbackBoundary();
        testBagTooltip();
        testLegacyCatalogResolution();
        testOpenRequestWire();
        testPanelRequestEnvelopeEscaping();
        testSnapshotResponseWire();
        testTradePreviewResponseWire();
        testPrivateTradeRowTransport();
        testPrivateTradeRequestTransport();
        testPreviewWireEscapingAndScope();
        testBuyRoutesCollections();
        testLargeStackPurchase();
        testOrdinarySellRetired();
        testBatchSell();
        testAtomicTrade();
        testTradeUsesSaleProceeds();
        testSameNamePlainEquipmentSale();
        testOverlappingBulkAndExactSaleRejected();
        testReturnedModsAreAggregated();
        testDuplicateInformationCapacityClassification();
        testAcquirePlanningParity();
        testExpectedConsumptionView();
        testSupplementalAcquisitionRoutes();
        testShopScalarDestinations();
        testNpcSkillPointRollback();
        testTradeStrongSaveFailureFinality();
        testMultipleEquipmentPurchaseAndBounds();
        testPurchaseBoundsAtConfiguredLimit();
        testPriceBoundaryCertificate();
        testTradeRejectsStaleAndReplay();
        testSingleSaleLeaseValidation();
        testBuyListenerFaultRestoresExactSnapshot();
        testBatchSellListenerFaultRecovery();
        testSaleMutationProofs();
        testRollbackTradeSalesFailureKeepsPostSaleFact();
        testBookShopIsolation();
        testRemoteAccessAndContext();
        testVehicleOwnershipValues();
        trace("NpcShopPanelServiceTest Tests Passed: " + passed);
        trace("NpcShopPanelServiceTest Tests Failed: " + failed);
    }

    private static function testBookShopIsolation():Void {
        var previousExt:Object = _root._saveExt;
        var previousSlot = _root.savePath;
        var previousStage = _root.当前关卡名;
        var shopId:String = "书中-迷之盔甲君";
        _root.shops[shopId] = _root.shops["测试商店"];
        _root.savePath = "cf7_test_issue152_book";
        _root.当前关卡名 = String(org.flashNight.arki.scene.BookDefinition.get().stageName);
        _root._saveExt = {};
        check(!NpcShopAccessService.canAccess(shopId), "ordinary role cannot access the book-only shop");
        check(service().execute("snapshot", {shopId:shopId}).error == "access_denied",
            "ordinary role cannot fetch a book-shop snapshot");
        check(_root.gameCommands["openNpcShop"]({shopId:shopId}) === false,
            "direct opener rejects the book shop before panel request");
        var run:Object = {bookId:"repair-campus", outcome:"active", slot:String(_root.savePath)};
        _root._saveExt.bookRun = run;
        check(NpcShopAccessService.canAccess(shopId), "active repair-campus role may use its shop");
        resetOwned();
        _root.收集品栏.材料.add("强化石",5);
        var snapshot:Object = service().execute("snapshot", {shopId:shopId});
        check(snapshot.success, "legal book shop retains its complete catalog snapshot");
        var preview:Object = service().execute("tradePreview", {shopId:shopId,
            purchases:[{catalogIndex:1,quantity:1}], sales:[]});
        check(preview.success && preview.canCommit, "legal book purchase can be previewed");
        run.outcome = "victory";
        var denied:Object = service().execute("tradeCommit", {shopId:shopId, expectedTradeToken:preview.tradeToken});
        check(denied.error == "access_denied" && _root.金钱 == 5000
                && _root.收集品栏.材料.getValue("强化石") == 5 && _root.testNpcShopSaveCount == 0,
            "ended run cannot submit an earlier token or change player assets");
        run.outcome = "active"; run.bookId = "lee-trial";
        check(!NpcShopAccessService.canAccess(shopId), "Lee is not repair-campus shop authority");
        run.bookId = "repair-campus"; run.slot = "another_slot";
        check(!NpcShopAccessService.canAccess(shopId), "foreign save slot cannot use the book shop");
        run.slot = String(_root.savePath); _root.当前关卡名 = "普通关卡";
        check(!NpcShopAccessService.canAccess(shopId), "active run outside its configured stage is rejected");
        _root.当前关卡名 = String(org.flashNight.arki.scene.BookDefinition.get().stageName);
        snapshot = service().execute("snapshot", {shopId:shopId});
        preview = service().execute("tradePreview", {shopId:shopId,
            purchases:[{catalogIndex:1,quantity:1}], sales:[{quantity:1,
                source:{viewId:"material",key:"强化石",expectedLease:snapshot.views.material.slots[0].slotLease}}]});
        var commit:Object = service().execute("tradeCommit", {shopId:shopId, expectedTradeToken:preview.tradeToken});
        check(commit.success && _root.金钱 == 4850 && _root.收集品栏.材料.getValue("强化石") == 5,
            "legal repair-campus role retains mixed purchase and sale");
        _root._saveExt = previousExt; _root.savePath = previousSlot; _root.当前关卡名 = previousStage;
        delete _root.shops[shopId];
    }

    private static function testRemoteAccessAndContext():Void {
        resetOwned();
        var shopId:String = "测试商店";
        org.flashNight.arki.item.NpcShopAccessFixture.deny(shopId, true);
        check(service().execute("snapshot", {shopId:shopId}).error == "access_denied",
            "existing source/catalog cannot override denied current service eligibility");
        check(_root.gameCommands["openNpcShop"]({shopId:shopId}) === false,
            "direct opener shares the same denied service result");
        org.flashNight.arki.item.NpcShopAccessFixture.deny(shopId, false);
        service().execute("snapshot", {shopId:shopId});
        var preview:Object = service().execute("tradePreview", {shopId:shopId,
            purchases:[{catalogIndex:1,quantity:1}], sales:[]});
        org.flashNight.arki.item.NpcShopAccessFixture.deny(shopId, true);
        var denied:Object = service().execute("tradeCommit", {shopId:shopId,expectedTradeToken:preview.tradeToken});
        check(denied.error == "access_denied" && _root.金钱 == 5000 && _root.testNpcShopSaveCount == 0,
            "revoked story eligibility rejects an earlier token before any asset write");
        org.flashNight.arki.item.NpcShopAccessFixture.deny(shopId, false);
        org.flashNight.arki.item.NpcShopAccessFixture.setReady(false);
        check(service().execute("buy", {shopId:shopId,catalogIndex:1,quantity:1}).error == "access_denied",
            "cached allow is unusable while map facts are stale");
        org.flashNight.arki.item.NpcShopAccessFixture.setReady(true);
        var slot = _root.savePath;
        service().execute("snapshot", {shopId:shopId});
        var nonce:String = String(service().sessionNonce);
        _root.savePath = "cf7_issue152_foreign_context";
        check(service().execute("tradeCommit", {shopId:shopId,expectedTradeToken:preview.tradeToken}).error == "stale_state",
            "same shop and assets do not carry a trade capability across save slots");
        service().execute("snapshot", {shopId:shopId});
        check(String(service().sessionNonce) != nonce && service().tradePlan == null,
            "new save context retires old collection leases and trade plans");
        _root.savePath = slot;
        var previousWorld = _root.gameworld;
        var world:MovieClip = _root.createEmptyMovieClip("__issue152World", _root.getNextHighestDepth());
        var npc:MovieClip = world.createEmptyMovieClip("onsiteNpc", 1);
        npc.物品栏 = _root.shops[shopId]; _root.gameworld = world;
        org.flashNight.arki.item.NpcShopAccessFixture.deny(shopId, true);
        check(NpcShopAccessService.canAccess(shopId), "real current-world NPC retains on-site service without remote permission");
        npc.removeMovieClip();
        world.fake = {物品栏:_root.shops[shopId]};
        check(!NpcShopAccessService.canAccess(shopId), "unloaded NPC and plain objects cannot forge on-site service");
        world.removeMovieClip(); _root.gameworld = previousWorld;
        org.flashNight.arki.item.NpcShopAccessFixture.deny(shopId, false);
    }

    private static function testVehicleOwnershipValues():Void {
        var rows:Array = [
            {label:"zero",value:0,owned:false}, {label:"one",value:1,owned:true},
            {label:"old-string",value:"1",owned:true}, {label:"old-boolean",value:true,owned:true},
            {label:"false",value:false,owned:false}, {label:"undefined",value:undefined,owned:false},
            {label:"null",value:null,owned:false}, {label:"empty-string",value:"",owned:false},
            {label:"invalid-string",value:"invalid",owned:false}, {label:"NaN",value:Number.NaN,owned:false},
            {label:"Infinity",value:Number.POSITIVE_INFINITY,owned:false},
            {label:"negative-infinity",value:Number.NEGATIVE_INFINITY,owned:false},
            {label:"negative",value:-1,owned:false}, {label:"fraction",value:1.5,owned:false},
            {label:"coercible-object",value:{valueOf:function():Number { return 1; }},owned:false},
            {label:"Infinity-string",value:"Infinity",owned:false}, {label:"old-leading-zero",value:"01",owned:true},
            {label:"positive-level",value:2,owned:true}, {label:"below-one",value:0.5,owned:false}
        ];
        for (var i:Number = 0; i < rows.length; i++) {
            var entry:Object = rows[i];
            var infrastructure:Object = {自行车:entry.value};
            trace("[VehicleOwnership] " + entry.label + " type=" + typeof entry.value + " value=" + String(entry.value));
            check(org.flashNight.arki.item.InfrastructureVehicleAccess.owned(infrastructure,"自行车") === entry.owned,
                "real AVM1 vehicle ownership: " + entry.label);
        }
        check(!org.flashNight.arki.item.InfrastructureVehicleAccess.owned({},"自行车"), "missing vehicle flag is not owned");
        var inherited:Object = {}; inherited.__proto__ = {自行车:1};
        check(!org.flashNight.arki.item.InfrastructureVehicleAccess.owned(inherited,"自行车"), "inherited vehicle flag is not save authority");
        var detached:Object = {自行车:1}; detached.__proto__ = null;
        check(!org.flashNight.arki.item.InfrastructureVehicleAccess.owned(detached,"自行车"), "prototype-less object is not a supported vehicle save record");
        var restored:Object = new LiteJSON().parse('{"自行车":"1"}');
        check(org.flashNight.arki.item.InfrastructureVehicleAccess.owned(restored,"自行车"), "supported old primitive survives save-shaped deserialization");
    }

    private static function setup():Void {
        var itemDict:Object = {};
        itemDict["药剂"] = itemData("药剂", "消耗品", "药剂", 100);
        itemDict["强化石"] = itemData("强化石", "收集品", "材料", 200);
        itemDict["解锁情报"] = itemData("解锁情报", "收集品", "情报", 300);
        itemDict["门槛商品"] = itemData("门槛商品", "消耗品", "消耗品", 400);
        itemDict["测试手枪"] = itemData("测试手枪", "武器", "手枪", 1000);
        itemDict["测试手枪"].displayname = "棱镜折射阵列";
        itemDict["测试手枪"].icon = "全光谱棱镜阵列";
        itemDict["测试手枪"].weapontype = "手枪";
        itemDict["测试手枪"].setId = "test_sidearm";
        itemDict["测试手枪"].setName = "测试侧武器套装";
        itemDict["测试手枪"].data = {
            level:1, power:100, interval:400, capacity:8, weight:1, impact:2,
            bullet:"普通子弹", clipname:"手枪通用弹药", split:1, singleshoot:true
        };
        itemDict["测试手枪"].data_2 = {level:2};
        itemDict["测试插件"] = itemData("测试插件", "收集品", "材料", 50);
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
        ItemUtil.materialDict["测试插件"] = true;
        ItemUtil.informationMaxValueDict = {};
        ItemUtil.informationMaxValueDict["解锁情报"] = 1;
        _root.shops = {};
        var shop:Object = {};
        shop[0] = {name:"药剂",purchaseLimit:100};
        shop[1] = "强化石";
        shop[2] = "解锁情报";
        shop[3] = {name:"门槛商品",requiredInfo:"解锁情报"};
        shop[4] = "测试手枪";
        _root.shops["测试商店"] = shop;
        _root.shops["另一商店"] = shop;
        _root.shopLayouts = {};
        _root.shopLayouts["测试商店"] = {title:"测试商人",defaultSection:"supplies",sections:[{id:"supplies",label:"补给",entries:[0,1,2,3,4]}]};
        _root.物品栏 = {};
        _root.物品栏.背包 = new ArrayInventory(null,50);
        _root.物品栏.药剂栏 = new ArrayInventory(null,8);
        _root.物品栏.仓库 = new ArrayInventory(null,10);
        _root.物品栏.战备箱 = new ArrayInventory(null,10);
        _root.收集品栏 = {};
        _root.收集品栏.材料 = new DictCollection(null);
        _root.收集品栏.情报 = new DictCollection(null);
        _root.主角被动技能 = {};
        _root.主角被动技能.口才 = {启用:false,等级:0};
        _root.存档系统 = {dirtyMark:false};
        _root.testNpcShopSaveCount = 0;
        _root.soundEffectManager = {};
        _root.soundEffectManager.playSound = function():Void {};
        _root.Web物品注释HTML = function(name:String):Object { return {displayname:name,descHTML:"desc",introHTML:"intro"}; };
        _root.物品UI函数 = {};
        _root.物品UI函数.计算售卖总价 = function(item:Object,quantity:Number):Object {
            return {总价:Math.floor(Number(ItemUtil.getRawItemData(item.name).price)*quantity*0.25)};
        };
        _root.物品UI函数.是否普通物品 = function(item:Object):Boolean {
            if (item == null) return false;
            if (!ItemUtil.isEquipment(item.name)) return true;
            var value:Object = item.value;
            return value == null || ((value.level == undefined || Number(value.level) <= 1)
                && value.tier == undefined && (!(value.mods instanceof Array) || value.mods.length == 0));
        };
        InventoryPanelService.install();
    }

    private static function resetOwned():Void {
        _root.物品栏.背包.setItems({});
        _root.物品栏.药剂栏.setItems({});
        _root.收集品栏.材料.setItems({});
        _root.收集品栏.情报.setItems({});
        _root.金钱 = 5000;
        _root.存档系统.dirtyMark = false;
        _root.testNpcShopSaveCount = 0;
    }

    private static function testPermillePricingContract():Void {
        check(NumberUtil.floorPermille(18900, 820) == 15498
                && NumberUtil.floorPermille(300, 820) == 246
                && NumberUtil.floorPermille(1001, 850) == 850
                // 有意纠正旧 AS2 二进制浮点路径的 16073 / 1889 偏差。
                && NumberUtil.floorPermille(17100, 940) == 16074
                && NumberUtil.floorPermille(2700, 700) == 1890,
            "permille helper locks exact floor vectors and intentional off-by-one corrections");

        var rejected:Boolean = true;
        var invalid:Array = [
            NumberUtil.floorPermille(NaN, 1000),
            NumberUtil.floorPermille(Infinity, 1000),
            NumberUtil.floorPermille(1.5, 1000),
            NumberUtil.floorPermille(-1, 1000),
            NumberUtil.floorPermille(1, 1.5),
            NumberUtil.floorPermille(1, -1),
            NumberUtil.floorPermille(9007199254740992, 1),
            NumberUtil.floorPermille(NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER, 1000)
        ];
        for (var i:Number = 0; i < invalid.length; i++) {
            if (NumberUtil.isSafeNonNegativeInteger(Number(invalid[i]))) rejected = false;
        }
        check(rejected
                && NumberUtil.floorPermille(
                    NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER, 1) == 9007199254740,
            "permille helper rejects non-finite, fractional, negative, out-of-range and unsafe products");

        resetOwned();
        _root.物品栏.药剂栏.add(7, BaseItem.create("药剂", 3));
        ItemUtil.itemDataDict["药剂"].price = 1001;
        _root.主角被动技能.口才 = {启用:true,等级:5};
        _root.金钱 = 10000;
        var snapshot:Object = service().execute("snapshot", {shopId:"测试商店"});
        var bought:Object = service().execute("buy", {
            shopId:"测试商店", catalogIndex:0, quantity:2
        });
        check(snapshot.success && snapshot.v == 1
                && snapshot.buyRatePermille == 850
                && snapshot.buyMultiplier == undefined
                && snapshot.catalog[0].unitPrice == 850
                && bought.success && bought.total == 1701
                && Number(_root.金钱) == 8299
                && _root.物品栏.药剂栏.getItem(7).value == 5
                && _root.物品栏.背包.getIndexes().length == 0,
            "NPC state and commit keep v1 pricing while merging into the upper potion bank");
        ItemUtil.itemDataDict["药剂"].price = 100;
        _root.主角被动技能.口才 = {启用:false,等级:0};
    }

    private static function testExactEconomicNumberContract():Void {
        resetOwned();
        _root.金钱 = 5000.5;
        var fractionalState:Object = service().execute("snapshot", {shopId:"测试商店"});
        check(!fractionalState.success && fractionalState.error == "invalid_price",
            "NPC state rejects fractional balance instead of truncating it");

        resetOwned();
        service().execute("snapshot", {shopId:"测试商店"});
        _root.物品栏.背包.add(0, BaseItem.create("药剂", 1));
        var originalSalePrice:Function = _root.物品UI函数.计算售卖总价;
        _root.物品UI函数.计算售卖总价 = function(
                item:Object, quantity:Number):Object {
            return {总价:12.5};
        };
        var fractionalSale:Object = service().execute(
            "batchPreview", {itemNames:["药剂"]});
        _root.物品UI函数.计算售卖总价 = originalSalePrice;
        check(!fractionalSale.success && fractionalSale.error == "invalid_price"
                && _root.物品栏.背包.getItem("0") != null && _root.金钱 == 5000,
            "NPC sale preview fails closed on a fractional authoritative sale result");

        resetOwned();
        _root.金钱 = 50;
        service().execute("snapshot", {shopId:"测试商店"});
        var blocked:Object = service().execute("tradePreview", {
            shopId:"测试商店",
            purchases:[{catalogIndex:0, quantity:1}],
            sales:[]
        });
        check(blocked.success && !blocked.canCommit
                && blocked.blockingError == "insufficient_money"
                && blocked.buyTotal == 100 && blocked.sellTotal == 0
                && blocked.netDelta == -100 && blocked.projectedBalance == -50
                && _root.金钱 == 50,
            "NPC preview preserves signed exact negative balance as a non-committable success");
    }

    private static function testSnapshotAndGate():Void {
        resetOwned();
        _root.物品栏.背包.add(0,BaseItem.create("药剂",2));
        _root.收集品栏.材料.add("强化石",3);
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        check(snapshot.success && snapshot.catalog.length == 5,"projects sparse catalog");
        check(snapshot.views.bag == undefined && snapshot.views.material.containerId == "材料"
            && snapshot.views.intelligence.containerId == "情报","NPC snapshot owns collections while bag stays in inventory domain");
        var second:Object = service().execute("snapshot",{shopId:"测试商店"});
        check(snapshot.views.material.slots[0].slotLease == second.views.material.slots[0].slotLease,
            "unchanged collection resource lease survives repeated read snapshots");
        check(snapshot.catalog[3].locked == true,"required information gate projected");
        check(snapshot.catalog[4].weaponType == "手枪" && snapshot.catalog[4].actionType == ""
            && snapshot.catalog[4].setId == "test_sidearm" && snapshot.catalog[4].setName == "测试侧武器套装",
            "existing weapon subtype and set fields projected for automatic grouping");
        check(snapshot.catalog[4].itemName == "测试手枪"
            && snapshot.catalog[4].displayName == "棱镜折射阵列"
            && snapshot.catalog[4].icon == "全光谱棱镜阵列",
            "NPC catalog preserves internal, display, and icon identity roles");
        var summary:Object = snapshot.catalog[4].balanceSummary;
        var wire:String = new LiteJSON().stringify(snapshot.catalog[4]);
        check(summary != undefined && summary.state == "confirmed"
            && summary.weightLayers == 0 && summary.formula == 1 && summary.level == 1
            && wire.indexOf("inputDigest") < 0 && wire.indexOf("rationale") < 0
            && wire.indexOf("workbookVersion") < 0 && wire.indexOf("workbookSha256") < 0
            && wire.indexOf("auditRef") < 0
            && wire.indexOf("WBR-") < 0 && wire.indexOf("SHA256") < 0,
            "NPC 目录即使存在进阶 profile 也固定投影 data 的最小 balanceSummary");
        ItemUtil.itemDataDict["测试手枪"].data.power = 101;
        var staleBalance:Object = service().execute("snapshot",{shopId:"测试商店"});
        check(staleBalance.catalog[4].balanceSummary == undefined,
            "NPC 目录在原始公式输入变化后 fail-closed 移除旧绿色摘要");
        ItemUtil.itemDataDict["测试手枪"].data.power = 100;
        check(snapshot.layout.title == "测试商人" && snapshot.layout.sections[0].entries.length == 5,"developer curated layout projected");
        var denied:Object = service().execute("buy",{shopId:"测试商店",catalogIndex:3,quantity:1});
        check(!denied.success && denied.error == "locked" && _root.金钱 == 5000,"locked buy has no write");
    }

    private static function testMaterialQuantityInvariantAndQuarantine():Void {
        resetOwned();
        var legacyItems:Object = {};
        legacyItems["强化石"] = 1.5;
        _root.收集品栏.材料 = new DictCollection(legacyItems);
        var materials:DictCollection = _root.收集品栏.材料;
        var preserved:Object = materials.toObject();
        check(materials.getValue("强化石") == 0
                && materials.getQuarantinedEntryCount() == 1
                && preserved["强化石"] == 1.5,
            "fractional legacy material is quarantined from runtime but preserved for save projection");

        var invalidAcquire:Boolean = ItemUtil.acquire([{name:"强化石",value:0.5}]);
        check(!invalidAcquire && materials.getValue("强化石") == 0
                && materials.getQuarantinedEntryCount() == 1,
            "fractional material reward fails before mutation and does not destroy quarantine");

        var repaired:Boolean = ItemUtil.acquire([
            {name:"强化石",value:2}, {name:"强化石",value:3}
        ]);
        check(repaired && materials.getValue("强化石") == 5
                && materials.getQuarantinedEntryCount() == 0
                && materials.toObject()["强化石"] == 5,
            "duplicate integer rewards aggregate and explicitly repair the quarantined key");

        var before:Number = materials.getValue("强化石");
        materials.addValue("强化石", 0.5);
        materials.addValue("强化石", 9007199254740991);
        check(materials.getValue("强化石") == before,
            "fractional and overflowing material deltas are rejected without partial mutation");

        materials.getItems()["测试插件"] = Infinity;
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        var leaked:Boolean = false;
        for (var i:Number = 0; i < snapshot.views.material.slots.length; i++) {
            if (snapshot.views.material.slots[i].collectionKey == "测试插件") leaked = true;
        }
        check(!leaked && materials.toObject()["测试插件"] == Infinity
                && service().getCollectionQuarantineCount(materials) == 1,
            "collection projection independently filters non-finite direct pollution without deleting it");
    }

    private static function testLegacyIdentityFallbackBoundary():Void {
        resetOwned();
        _root.收集品栏.材料.add("强化石", 1);
        var data:Object = ItemUtil.itemDataDict["强化石"];
        var previousDisplay:Object = data.displayname;
        var previousIcon:Object = data.icon;
        data.displayname = "   ";
        delete data.icon;
        var snapshot:Object = service().execute("snapshot", {shopId:"测试商店"});
        var material:Object = snapshot.views.material.slots[0].item;
        var snapshotWire:String = new LiteJSON().stringify({
            catalog:snapshot.catalog[1], material:material
        });
        data.displayname = 17;
        data.icon = {legacy:"bad"};
        var wrongTypeSnapshot:Object = service().execute("snapshot", {shopId:"测试商店"});
        var wrongTypeMaterial:Object = wrongTypeSnapshot.views.material.slots[0].item;
        check(snapshot.success && snapshot.catalog[1].itemName == "强化石"
            && snapshot.catalog[1].displayName == "强化石"
            && snapshot.catalog[1].icon == "强化石"
            && material.name == "强化石" && material.displayName == "强化石"
            && material.icon == "强化石" && snapshotWire.indexOf("undefined") < 0
            && wrongTypeSnapshot.catalog[1].displayName == "强化石"
            && wrongTypeSnapshot.catalog[1].icon == "强化石"
            && wrongTypeMaterial.displayName == "强化石"
            && wrongTypeMaterial.icon == "强化石",
            "NPC AS2 adapter replaces whitespace, undefined and wrong-type identities");

        var previousTooltip:Object = _root.Web物品注释HTML;
        _root.Web物品注释HTML = function(name:String):Object {
            return {displayname:" Undefined ", descHTML:"desc", introHTML:"intro",
                tooltipInput:{version:1, kind:"item", itemName:name, marker:"shop-input"}};
        };
        var tooltip:Object = service().execute("tooltip", {itemName:"强化石"});
        var tooltipWire:String = new LiteJSON().stringify(tooltip);
        _root.Web物品注释HTML = function(name:String):Object {
            return {displayname:{legacy:"bad"}, descHTML:"desc", introHTML:"intro"};
        };
        var wrongTypeTooltip:Object = service().execute("tooltip", {itemName:"强化石"});
        check(tooltip.success && tooltip.itemName == "强化石"
            && tooltip.displayname == "强化石" && tooltip.iconName == undefined
            && tooltip.tooltipInput != undefined && tooltip.tooltipInput.marker == "shop-input"
            && wrongTypeTooltip.displayname == "强化石"
            && tooltipWire.toLowerCase().indexOf("undefined") < 0,
            "NPC AS2 optional-icon tooltip replaces wrapped undefined and wrong-type display without inventing iconName");
        _root.Web物品注释HTML = previousTooltip;
        data.displayname = previousDisplay;
        data.icon = previousIcon;
    }

    private static function testBagTooltip():Void {
        resetOwned();
        _root.物品栏.背包.add(0, BaseItem.create("测试手枪", 1));
        var before:Object = bagView();
        service().execute("snapshot", {shopId:"测试商店"});
        var after:Object = bagView();
        var lease:String = before.slots[0].slotLease;
        var tooltip:Object = service().execute("tooltip", {
            source:{containerId:"背包", slot:0, expectedLease:lease}
        });
        check(lease == after.slots[0].slotLease,
            "parallel inventory and NPC read snapshots preserve the same bag lease");
        check(tooltip.success && tooltip.introHTML != undefined && tooltip.descHTML != undefined,
            "bag tooltip resolves through inventory lease with v=1");
    }

    private static function testBuyRoutesCollections():Void {
        resetOwned();
        var material:Object = service().execute("buy",{shopId:"测试商店",catalogIndex:1,quantity:2});
        check(material.success && material.destinationView == "material" && _root.收集品栏.材料.getValue("强化石") == 2,"material buy routes to material view");
        var information:Object = service().execute("buy",{shopId:"测试商店",catalogIndex:2,quantity:1});
        check(information.success && information.destinationView == "intelligence" && _root.收集品栏.情报.getValue("解锁情报") == 1,"information buy routes to intelligence view");
        var balanceAfterFirst:Number = _root.金钱;
        var overflow:Object = service().execute("buy",{shopId:"测试商店",catalogIndex:2,quantity:1});
        check(!overflow.success && overflow.error == "invalid_quantity"
            && _root.金钱 == balanceAfterFirst && _root.收集品栏.情报.getValue("解锁情报") == 1,
            "full information capacity rejects without charging or truncating delivery");
        check(_root.金钱 == 4300 && _root.存档系统.dirtyMark,"buy re-derives price and marks dirty");
    }

    private static function testLargeStackPurchase():Void {
        resetOwned();
        _root.金钱 = 1000000;
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",purchases:[{catalogIndex:1,quantity:4549}],sales:[]
        });
        check(preview.success && preview.canCommit && preview.purchaseLines[0].purchaseLimit == 999999
            && preview.purchaseLines[0].quantity == 4549,
            "unconfigured stack purchase uses technical guard instead of arbitrary 100 quota");
        var commit:Object = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        check(commit.success && _root.收集品栏.材料.getValue("强化石") == 4549
            && _root.金钱 == 90200,
            "large NPC purchase charges and delivers the exact same quantity atomically");
    }

    private static function testExpectedConsumptionView():Void {
        resetOwned();
        var oldExt:Object=_root._saveExt;
        var oldLookup:Function=_root.getItemData;
        var oldMoney=_root.金钱;
        try {
            _root._saveExt={drugLoadout:{version:3,slots:[],nextDepletedSequence:1}};
            _root.getItemData=function(key:String):Object {return ItemUtil.getRawItemData(key);};
            var bag:Object=_root.物品栏.背包, drugs:Object=_root.物品栏.药剂栏;
            bag.add(2,BaseItem.create("药剂",3)); drugs.add(6,BaseItem.create("药剂",2));
            var bagRef:Object=bag.getItem("2"), drugRef:Object=drugs.getItem("6");
            var req:Array=[{name:"药剂",value:1}];
            var inputs:Object={bag:[{slot:2,expectedRef:bagRef,expectedCount:3,loss:1}],drugs:[{slot:6,expectedRef:drugRef,expectedCount:2,loss:2}],collections:{材料:{},情报:{}},scalars:{}};
            var before:Object=org.flashNight.gesh.object.PersistedSnapshot.cloneData(_root._saveExt);
            var first:Object=ItemUtil.previewAcquire(req,inputs,{}), again:Object=ItemUtil.previewAcquire(req,inputs,{});
            check(first!=null && again!=null && first.药剂栏["6"].__drugAffinityPlan.mode=="affinity_restore"
                    && again.药剂栏["6"].__drugAffinityPlan.mode=="affinity_restore" && bagRef.value===3 && drugRef.value===2
                    && org.flashNight.gesh.object.PersistedSnapshot.sameData(before,_root._saveExt),
                "expected-consumption public view treats a depleted drug as its exact affinity without mutating live slots or the input view");

            var rejection:Object={}; inputs.bag[0].expectedRef=drugRef;
            var stale:Object=ItemUtil.previewAcquire(req,inputs,rejection);
            inputs.bag[0].expectedRef=bagRef;inputs.bag.push(inputs.bag[0]);var dupError:Object={};
            check(stale==null && rejection.error=="stale_state" && ItemUtil.previewAcquire(req,inputs,dupError)==null
                    && dupError.error=="stale_state" && bagRef.value===3 && drugRef.value===2,
                "expected-consumption preview rejects a foreign slot reference and repeated slot before planning");

            var ceiling:Number=NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER;
            _root.收集品栏.材料.setItems({强化石:ceiling-1});_root.收集品栏.情报.setItems({解锁情报:1});_root.金钱=ceiling;
            var rewards:Array=[{name:"强化石",value:3},{name:"解锁情报",value:1},{name:"金币",value:2}];
            var legacy:Object={collections:{材料:{强化石:-2},情报:{解锁情报:-1}},scalars:{金币:-2},bag:[],drugs:[]};
            var nativeView:Object={materialDebits:{强化石:2},informationDebits:{解锁情报:1},scalarDebits:{金币:2}};
            var mapped:Object=ItemUtil.previewAcquire(rewards,legacy,{}),existing:Object=ItemUtil.previewAcquire(rewards,nativeView,{});
            _root.收集品栏.材料.setItems({强化石:1});var invalid:Object={};
            check(mapped!=null && existing!=null && org.flashNight.gesh.object.PersistedSnapshot.sameData(mapped,existing)
                    && ItemUtil.previewAcquire(rewards,legacy,invalid)==null && invalid.error=="stale_state" && _root.金钱===ceiling,
                "signed collection and wallet deltas match debit views and an impossible old material loss refuses before spending");

            _root.金钱=5000;_root.收集品栏.材料.setItems({强化石:ceiling-1});
            var snap:Object=service().execute("snapshot",{shopId:"测试商店"});
            var quote:Object=service().execute("tradePreview",{shopId:"测试商店",purchases:[{catalogIndex:1,quantity:1}],
                sales:[{quantity:2,source:{viewId:"material",key:"强化石",expectedLease:snap.views.material.slots[0].slotLease}}]});
            check(quote.success && quote.canCommit && quote.purchaseLines[0].maxByCapacity===3
                    && _root.收集品栏.材料.getValue("强化石")===ceiling-1 && _root.testNpcShopSaveCount===0,
                "a real NPC quotation offers exactly the three material units available after selling two near the collection cap");

            var feature:Object={version:3,slots:[],nextDepletedSequence:4};
            var bad:Object=org.flashNight.arki.item.DrugSlotAffinityService.recordShadowDepletion(feature,9,"药剂");
            var recorded:Object=org.flashNight.arki.item.DrugSlotAffinityService.recordShadowDepletion(feature,3,"药剂");
            check(!bad.success && bad.changed===false && bad.error=="invalid_depletion" && recorded.success && recorded.changed
                    && recorded.slot===3 && recorded.sequence===4 && feature.nextDepletedSequence===5 && feature.slots[3].itemKey=="药剂",
                "published shadow depletion validates the slot and returns the shared allocator's pre-increment sequence");
        } finally {
            _root.金钱=oldMoney;_root._saveExt=oldExt;_root.getItemData=oldLookup;resetOwned();
        }
    }


    private static function testAcquirePlanningParity():Void {
        resetOwned();
        var oldExt:Object = _root._saveExt;
        var oldLookup:Function = _root.getItemData;
        var oldEquipment:Object = _root.物品栏.装备栏;
        _root.getItemData = function(name:String):Object { return ItemUtil.getRawItemData(name); };
        _root._saveExt = {};
        var bag:Object = _root.物品栏.背包;
        for (var i:Number = 0; i < bag.capacity; i++) bag.add(i, BaseItem.create("测试手枪", 1));
        var bound:Object;
        var summary:Object;
        var quote:Object;
        var allExact:Boolean = true;
        for (i = 0; i < 8; i++) {
            var slots:Array = [];
            slots[i] = {itemKey:"药剂", lastDepletedSequence:9};
            _root._saveExt.drugLoadout = {version:3, slots:slots, nextDepletedSequence:10};
            quote = service().execute("tradePreview", {shopId:"测试商店", purchases:[{catalogIndex:0,quantity:1}], sales:[]});
            var real:Object = ItemUtil.require([{name:"药剂",value:1}]);
            if (!quote.canCommit || quote.purchaseLines[0].destinationView != "quickslot"
                    || real.药剂栏[String(i)] == null || slots[i].lastDepletedSequence != 9) allExact = false;
        }
        check(allExact, "all eight empty affinity slots admit an exact full-bag trade without changing save metadata");
        _root._saveExt = {};
        _root.物品栏.装备栏 = {getItem:function(slot:String):Object {
            return slot == "手雷" ? {name:"门槛商品", value:1} : null;
        }};
        summary = ItemUtil.summarizeShopAcquire([{name:"门槛商品",value:3}], null);
        check(summary.enough && summary.requiredSlots == 0 && summary.names["$门槛商品"].destination == "equipment"
                && ItemUtil.require([{name:"门槛商品",value:3}]).装备栏.手雷.value == 3,
            "equipped grenade accepts a full bag, and the preview reports the equipped destination");
        _root.物品栏.装备栏 = oldEquipment;
        var max:Number = NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER;
        _root.收集品栏.材料.add("强化石", max - 3);
        var items:Array = [{name:"强化石",value:2},{name:"强化石",value:2},{name:"测试手枪",value:1}];
        var view:Object = {bagRemaining:{}, materialDebits:{}};
        view.bagRemaining["0"] = 0;
        summary = ItemUtil.summarizeShopAcquire(items, view);
        bound = ItemUtil.shopCapacityBound(summary, "强化石", 2, 8);
        var legacyMin:Function = Math.min;
        trace("[CFN403_MATERIAL_BOUND] beforeSaleDebit qty=2 other=2 headroom="
            + summary.names["$强化石"].headroom + " availableSlots=" + summary.availableSlots
            + " requiredSlots=" + summary.requiredSlots + " legacy=" + legacyMin.apply(Math,[8,8,1])
            + " actual=" + bound.maximum + " expected=1");
        check(summary.error == "domain_cap" && summary.missingSlots == 0 && bound.maximum == 1
                && ItemUtil.shopCapacityBound(summary, "测试手枪", 1, 8).maximum == 0,
            "post-sale vacancy cannot repair an unrelated material cap, and duplicate product rows share headroom");
        view.materialDebits["强化石"] = 2;
        summary = ItemUtil.summarizeShopAcquire(items, view);
        var oracleMatches:Boolean = summary.enough && ItemUtil.previewAcquire(items, view, {}) != null;
        var qty:Number;
        for (qty = 1; qty <= 8; qty++) {
            var testItems:Array = [{name:"强化石",value:qty},{name:"强化石",value:2},{name:"测试手枪",value:1}];
            var accepted:Boolean = ItemUtil.previewAcquire(testItems, view, {}) != null;
            bound = ItemUtil.shopCapacityBound(summary, "强化石", 2, 8);
            if (accepted != (qty <= bound.maximum)) oracleMatches = false;
        }
        trace("[CFN403_MATERIAL_BOUND] afterSaleDebit qty=2 other=2 headroom="
            + summary.names["$强化石"].headroom + " availableSlots=" + summary.availableSlots
            + " requiredSlots=" + summary.requiredSlots + " legacy=" + legacyMin.apply(Math,[8,8,3])
            + " actual=" + bound.maximum + " expected=3");
        check(oracleMatches && bag.getItem("0") != null && _root.收集品栏.材料.getValue("强化石") == max - 3,
            "all positive marginal quantities match the full readonly planner after a material sale");
        bag.remove(0);
        bag.add(0,BaseItem.create("药剂",max));
        summary = ItemUtil.summarizeShopAcquire([{name:"药剂",value:1}], null);
        check(summary.error == "quantity_overflow" && summary.requiredSlots == 0
                && ItemUtil.require([{name:"药剂",value:1}]) == null,
            "a full first stack blocks the preview without spilling into another slot");
        _root._saveExt.drugLoadout = {version:999};
        check(ItemUtil.summarizeShopAcquire([{name:"强化石",value:1}], null).enough
                && ItemUtil.summarizeShopAcquire([{name:"药剂",value:1}], null).invalid,
            "future drug metadata closes physical routing without blocking material-only purchases");
        _root.金钱 = max;
        _root.收集品栏.情报.add("解锁情报", 2);
        var readView:Object = {scalarDebits:{金币:3}, informationDebits:{解锁情报:1}};
        var scalarOk:Boolean = ItemUtil.previewAcquire([{name:"金币",value:2}], readView, {}) != null;
        var overCap:Boolean = ItemUtil.previewAcquire([{name:"解锁情报",value:1}], readView, {}) == null;
        readView.informationDebits["解锁情报"] = 2;
        check(scalarOk && overCap && ItemUtil.previewAcquire([{name:"解锁情报",value:1}], readView, {}) != null
                && _root.收集品栏.情报.getValue("解锁情报") == 2 && _root.金钱 == max,
            "currency and over-cap intelligence apply actual debits before checking room without mutating live values");
        var savedUse:String = ItemUtil.itemDataDict["门槛商品"].use;
        ItemUtil.itemDataDict["门槛商品"].use = "战场补给";
        var reject:Object = {};
        check(ItemUtil.require([{name:"门槛商品",value:1}]) == null
                && ItemUtil.previewAcquire([{name:"门槛商品",value:1}], null, reject) == null
                && reject.error == "domain_rejected",
            "battle supply cannot enter any normal inventory plan even without a rejection object");
        ItemUtil.itemDataDict["门槛商品"].use = savedUse;
        _root.getItemData = oldLookup;
        _root._saveExt = oldExt;
        resetOwned();
    }

    private static function testNpcSkillPointRollback():Void {
        resetOwned();
        PlayerAssetTransaction.resetForTests();
        var oldSkill = _root.技能点数;
        var hadSkill:Boolean = Object.prototype.hasOwnProperty.call(_root, "技能点数");
        var oldWallet = _root.金钱;
        var oldData:Object = ItemUtil.itemDataDict["技能点"];
        var catalog:Object = _root.shops["测试商店"];
        var oldEntry = catalog[94];
        var bag:ArrayInventory = _root.物品栏.背包;
        var holder:MovieClip = _root.createEmptyMovieClip("__npcSkillRollback", _root.getNextHighestDepth());
        var receipts:Array = [];
        var walletProperty:Boolean = false;
        try {
            ItemUtil.itemDataDict["技能点"] = itemData("技能点", "消耗品", "货币", 10);
            catalog[94] = "技能点";
            _root.技能点数 = 20;
            PlayerAssetTransaction.setTestSink(function(receipt:Object):Void { receipts.push(receipt); });
            service().execute("snapshot", {shopId:"测试商店"});
            var request:Object = {shopId:"测试商店", purchases:[{catalogIndex:94,quantity:2},{catalogIndex:0,quantity:1}], sales:[]};
            var preview:Object = service().execute("tradePreview", request);
            var observedSkill:Number = -1;
            var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
            bag.setDispatcher(dispatcher);
            dispatcher.subscribe("ItemAdded", function():Void {
                observedSkill = _root.技能点数;
                throw "npc_post_skill_item_fault";
            });
            var fault = null;
            try { service().execute("tradeCommit", {shopId:"测试商店",expectedTradeToken:preview.tradeToken}); }
            catch (mixedError) { fault = mixedError; }
            bag.setDispatcher(null);
            check(preview.success && fault == "npc_post_skill_item_fault" && observedSkill == 22
                    && _root.技能点数 === 20 && _root.金钱 === 5000 && bag.getItem("0") == null
                    && _root.存档系统.dirtyMark === true && _root.testNpcShopSaveCount == 0
                    && receipts.length == 0 && PlayerAssetTransaction.current() == null,
                "book-style mixed trade compensates skill points already granted and stays dirty after an inventory listener fails");

        _root.存档系统.dirtyMark = false;
            var wallet:Number = 5000;
            var debitSkill:Number = -1;
            delete _root.金钱;
            walletProperty = _root.addProperty("金钱", function():Number { return wallet; }, function(next:Number):Void {
                var previous:Number = wallet;
                wallet = next;
                if (next < previous) { debitSkill = _root.技能点数; throw "npc_post_skill_debit_fault"; }
            });
            fault = null;
            try { service().execute("buy", {shopId:"测试商店",catalogIndex:94,quantity:3}); }
            catch (singleError) { fault = singleError; }
            check(walletProperty && fault == "npc_post_skill_debit_fault" && debitSkill == 23
                    && _root.技能点数 === 20 && _root.金钱 === 5000 && _root.存档系统.dirtyMark === true
                    && _root.testNpcShopSaveCount == 0 && receipts.length == 0 && PlayerAssetTransaction.current() == null,
                "legacy skill purchase restores both the applied skill grant and the already-mutated wallet and stays dirty on debit failure");
            delete _root.金钱; walletProperty = false; _root.金钱 = 5000;
            preview = service().execute("tradePreview", request);
            var committed:Object = service().execute("tradeCommit", {shopId:"测试商店",expectedTradeToken:preview.tradeToken});
            check(committed.success && _root.技能点数 === 22 && bag.getItem("0").value === 1
                    && _root.金钱 === 5000 - preview.buyTotal && receipts.length == 1 && _root.testNpcShopSaveCount == 1,
                "one new quote after the skill-point rollback charges once and grants exactly one mixed order");

            delete _root.技能点数;
            var absent:Object = ItemUtil.capturePlayerAssetSnapshot();
            _root.技能点数 = 9;
            var absentRestored:Boolean = ItemUtil.restorePlayerAssetSnapshot(absent);
            var trulyAbsent:Boolean = !Object.prototype.hasOwnProperty.call(_root, "技能点数");
            _root.技能点数 = undefined;
            var ownUndefined:Object = ItemUtil.capturePlayerAssetSnapshot();
            delete _root.技能点数;
            var undefinedRestored:Boolean = ItemUtil.restorePlayerAssetSnapshot(ownUndefined);
            check(absentRestored && trulyAbsent && undefinedRestored
                    && Object.prototype.hasOwnProperty.call(_root, "技能点数") && _root.技能点数 === undefined,
                "skill-point compensation distinguishes a missing legacy field from an explicitly undefined own field");

            var malformed:Object = ItemUtil.capturePlayerAssetSnapshot();
            delete malformed.hasSkillPoints;
            _root.金钱 = 741; _root.技能点数 = 27; _root.存档系统.dirtyMark = false;
            check(!ItemUtil.restorePlayerAssetSnapshot(malformed) && _root.金钱 === 741 && _root.技能点数 === 27
                    && _root.存档系统.dirtyMark === true,
                "snapshot with missing skill-point presence metadata rejects before applying any wallet compensation");

            _root.技能点数 = 20; _root.存档系统.dirtyMark = false;
            var unwriteable:Object = ItemUtil.capturePlayerAssetSnapshot();
            delete _root.技能点数;
            _root.addProperty("技能点数", function():Number { return 23; }, function(value:Number):Void {});
            check(!ItemUtil.restorePlayerAssetSnapshot(unwriteable) && _root.技能点数 === 23 && _root.存档系统.dirtyMark === true,
                "a skill-point setter rejecting compensation leaves the true value and dirty reconciliation state");
        } finally {
            bag.setDispatcher(null); holder.removeMovieClip();
            if (walletProperty) delete _root.金钱;
            _root.金钱 = oldWallet;
            delete _root.技能点数;
            if (hadSkill) _root.技能点数 = oldSkill;
            if (oldEntry === undefined) delete catalog[94]; else catalog[94] = oldEntry;
            if (oldData === undefined) delete ItemUtil.itemDataDict["技能点"]; else ItemUtil.itemDataDict["技能点"] = oldData;
            PlayerAssetTransaction.resetForTests(); resetOwned();
        }
    }


    private static function testShopScalarDestinations():Void {
        resetOwned();
        var oldK=_root.虚拟币, oldSkill=_root.技能点数, oldXP=_root.经验值;
        var keys:Array=["金币","K点","经验值","技能点"], previous:Array=[];
        var catalog:Object=_root.shops["测试商店"];
        for(var i:Number=0;i<keys.length;i++) {
            previous.push(ItemUtil.itemDataDict[keys[i]]);
            ItemUtil.itemDataDict[keys[i]]=itemData(keys[i],"消耗品","货币",10);
            catalog[91+i]=keys[i];
        }
        var bag:Object=_root.物品栏.背包;
        for(i=0;i<bag.capacity;i++) bag.add(i,BaseItem.create("药剂",1));
        var max:Number=NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER;
        _root.金钱=max;_root.虚拟币=max-2;_root.技能点数=max-1;_root.经验值=max;
        var view:Object={scalarDebits:{金币:3,经验值:1}};
        var balanced:Object=ItemUtil.summarizeShopAcquire([{name:"金币",value:3},{name:"K点",value:2},
            {name:"技能点",value:1},{name:"经验值",value:1}],view);
        var blocked:Object=ItemUtil.summarizeShopAcquire([{name:"K点",value:2},{name:"K点",value:1}],null);
        check(balanced.enough && balanced.requiredSlots==0 && balanced.names["$金币"].headroom==3
                && balanced.names["$经验值"].headroom==1 && balanced.names["$技能点"].destination=="scalar"
                && !blocked.enough && !blocked.invalid && blocked.error=="domain_cap" && blocked.names["$K点"].quantity==3
                && ItemUtil.shopCapacityBound(blocked,"K点",2,9).maximum==1 && _root.虚拟币==max-2,
            "four scalar resources use post-debit headroom and duplicate lines expose actionable limits in a full bag");
        _root.金钱=5000;_root.虚拟币=10;_root.技能点数=20;_root.经验值=30;
        service().execute("snapshot",{shopId:"测试商店"});
        var req:Object={shopId:"测试商店",purchases:[{catalogIndex:92,quantity:2},{catalogIndex:94,quantity:3}],sales:[]};
        var preview:Object=service().execute("tradePreview",req);
        _root.技能点数=max;
        var stale:Object=service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        var zeroWrite:Boolean=!stale.success && stale.error=="domain_cap" && _root.金钱==5000
            && _root.虚拟币==10 && _root.技能点数==max && _root.testNpcShopSaveCount==0;
        _root.技能点数=20;preview=service().execute("tradePreview",req);
        var result:Object=service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        check(zeroWrite && preview.canCommit && preview.purchaseLines[0].destinationView=="scalar" && preview.purchaseLines[1].destinationView=="scalar"
                && result.success && _root.金钱==5000-preview.buyTotal && _root.虚拟币==12 && _root.技能点数==23
                && bag.getIndexes().length==bag.capacity,
            "book-style scalar trade deducts the quoted gold and grants the exact K points and skill points");
        var preSingle:Number=_root.金钱;
        var buy:Object=service().execute("buy",{shopId:"测试商店",catalogIndex:92,quantity:2});
        var safeWallet:Number=_root.金钱;
        var refusedSingle:Object=service().execute("buy",{shopId:"测试商店",catalogIndex:91,quantity:1});
        var refusedTrade:Object=service().execute("tradePreview",{shopId:"测试商店",purchases:[{catalogIndex:91,quantity:1}],sales:[]});
        check(buy.success && buy.destinationView=="scalar" && safeWallet==preSingle-buy.total && _root.虚拟币==14
                && refusedSingle.error=="domain_rejected" && refusedTrade.error=="domain_rejected" && refusedTrade.tradeToken==undefined
                && _root.金钱==safeWallet && _root.技能点数==23,
            "legacy scalar buy settles correctly and neither NPC purchase entry overwrites a gold item grant");
        var xpBefore = _root.经验值, savesBefore = _root.testNpcShopSaveCount;
        var blockedXPBuy:Object = service().execute("buy",{shopId:"测试商店",catalogIndex:93,quantity:1});
        var blockedXPTrade:Object = service().execute("tradePreview",{shopId:"测试商店",purchases:[{catalogIndex:94,quantity:1},{catalogIndex:93,quantity:1}],sales:[]});
        check(!blockedXPBuy.success && blockedXPBuy.error=="domain_rejected" && !blockedXPTrade.success && blockedXPTrade.error=="domain_rejected"
                && blockedXPTrade.tradeToken==undefined && _root.经验值===xpBefore && _root.技能点数===23
                && _root.金钱===safeWallet && _root.testNpcShopSaveCount===savesBefore,
            "both NPC purchase entries reject hypothetical experience before granting, charging, or publishing a trade token");
        var granted:Boolean=ItemUtil.acquire([{name:"金币",value:3},{name:"K点",value:2},{name:"经验值",value:1},{name:"技能点",value:1}]);
        check(granted && _root.金钱==safeWallet+3 && _root.虚拟币==16 && _root.经验值==31 && _root.技能点数==24
                && bag.getIndexes().length==bag.capacity,
            "shared asset acquisition continues to grant all four scalar resources exactly without inventory slots");
        for(i=0;i<keys.length;i++) {
            if(previous[i]===undefined) delete ItemUtil.itemDataDict[keys[i]];
            else ItemUtil.itemDataDict[keys[i]]=previous[i];
            delete catalog[91+i];
        }
        _root.虚拟币=oldK;_root.技能点数=oldSkill;_root.经验值=oldXP;
        resetOwned();
    }


    private static function testSupplementalAcquisitionRoutes():Void {
        resetOwned();
        var previousFeature:Object = _root._saveExt;
        var oldLookup:Function = _root.getItemData;
        var oldEquipment:Object = _root.物品栏.装备栏;
        _root._saveExt = {};
        _root.getItemData = function(key:String):Object { return ItemUtil.getRawItemData(key); };
        var bag:Object = _root.物品栏.背包, drugs:Object = _root.物品栏.药剂栏;
        var ordinary:Array = [{name:"药剂",value:1}];
        var empty:Object = ItemUtil.summarizeShopAcquire(ordinary,null);
        check(empty.availableSlots == 50 && empty.requiredSlots == 1,
            "an initially empty fifty-slot bag accounts for its first unmatched drug");
        for (var i:Number=0; i<25; i++) bag.add(i,BaseItem.create("测试手枪",1));
        var half:Object = ItemUtil.summarizeShopAcquire(ordinary,null);
        check(half.availableSlots == 25 && half.requiredSlots == 1 && ItemUtil.require(ordinary).背包["25"] != null,
            "an initially half-filled bag gives an unmatched drug the lowest empty bag slot");
        bag.add(25,BaseItem.create("药剂",3));
        var view:Object = {bagRemaining:{}};
        view.bagRemaining["25"] = 2;
        var surviving:Object = ItemUtil.previewAcquire(ordinary,view,{});
        check(surviving.背包["25"].__drugAffinityPlan.mode == "backpack_merge"
                && surviving.背包["25"].__drugAffinityPlan.expectedValue == 2,
            "post-sale planning merges into the exact surviving stack");
        view.bagRemaining["25"] = 0;
        var removed:Object = ItemUtil.previewAcquire(ordinary,view,{});
        check(removed.背包["25"].__drugAffinityPlan.mode == "backpack_empty"
                && bag.getItem(25).value == 3 && drugs.getItem(0) == null,
            "selling the complete stack changes its destination into a fresh bag insertion");

        resetOwned();
        ItemUtil.itemDataDict["测试手雷甲"] = itemData("测试手雷甲","消耗品","手雷",10);
        ItemUtil.itemDataDict["测试手雷乙"] = itemData("测试手雷乙","消耗品","手雷",10);
        _root.物品栏.装备栏 = new org.flashNight.arki.item.itemCollection.EquipmentInventory(null);
        var grenade:Array = [{name:"测试手雷甲",value:2}];
        var noEquip:Object = ItemUtil.summarizeShopAcquire(grenade,null);
        check(noEquip.names["$测试手雷甲"].destination == "bag" && ItemUtil.acquire(grenade)
                && bag.getItem(0).name == "测试手雷甲" && bag.getItem(0).value == 2
                && _root.物品栏.装备栏.getItem("手雷") == null,
            "a purchased grenade with no equipped grenade stack lands in the bag");
        var other:Object = BaseItem.create("测试手雷乙",5);
        _root.物品栏.装备栏.add("手雷",other);
        var different:Object = ItemUtil.summarizeShopAcquire(grenade,null);
        check(different.names["$测试手雷甲"].destination == "bag" && ItemUtil.acquire(grenade)
                && bag.getItem(0).value == 4 && _root.物品栏.装备栏.getItem("手雷") === other && other.value == 5,
            "a different equipped grenade is preserved while the correct bag stack grows");
        delete ItemUtil.itemDataDict["测试手雷甲"];
        delete ItemUtil.itemDataDict["测试手雷乙"];
        _root.物品栏.装备栏 = oldEquipment;

        var slots:Array = [];
        slots[2] = {itemKey:"药剂",lastDepletedSequence:9};
        slots[6] = {itemKey:"药剂",lastDepletedSequence:9};
        _root._saveExt.drugLoadout={version:3,slots:slots,nextDepletedSequence:10};
        var dupe:Object = ItemUtil.require(ordinary);
        check(dupe.药剂栏["6"].__drugAffinityPlan.mode == "affinity_restore"
                && slots[2].lastDepletedSequence == 9 && slots[6].lastDepletedSequence == 9,
            "duplicate depleted sequence numbers normalize deterministically without writing the save");
        slots = [];
        slots[2] = {itemKey:"药剂",lastDepletedSequence:NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER-1};
        _root._saveExt.drugLoadout={version:3,slots:slots,nextDepletedSequence:NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER};
        var shadow:Object = org.flashNight.arki.item.DrugSlotAffinityService.createAcquirePlanningState(_root,drugs,bag);
        var predicted:Number = org.flashNight.arki.item.DrugSlotAffinityService.assignDepletedSequence(shadow.feature,6,"药剂");
        var live:Object = org.flashNight.arki.item.DrugSlotAffinityService.recordDepleted(_root,drugs,6,"药剂");
        check(live.success && predicted == 2 && live.sequence == predicted
                && _root._saveExt.drugLoadout.nextDepletedSequence == 3
                && _root._saveExt.drugLoadout.slots[2].lastDepletedSequence == 1,
            "a near-MAX depletion compacts in the preview shadow and live save in the same order");
        _root._saveExt = previousFeature;
        _root.getItemData = oldLookup;
        resetOwned();
    }

    private static function testTradeStrongSaveFailureFinality():Void {
        var old:Object={owner:_root.存档系统,allowed:_root.允许存档,role:_root.角色名,level:_root.等级,baseValue:_root.基础身价值,data:_root.mydata};
        var archive:Object;
        try {
            _root.允许存档=true;_root.角色名="NpcTrade";_root.等级=1;_root.基础身价值=1000;
            archive=ArchiveFixture.begin();
            _driveArchive=true;
            for (var mode:Number=0;mode<2;mode++) {
                resetOwned();
                if (old.owner==null || _root.存档系统!==old.owner || _root.savePath!==TRADE_SLOT
                        || archive.sm.saveStatus().slot!==TRADE_SLOT
                        || !NpcShopAccessService.isContextCurrent(service().accessContext))
                    throw new Error("npc_trade_fixture_context_changed");
                archive.failCapture=mode==1;
                var quoted:Object = service().execute("tradePreview", {shopId:"测试商店",
                    purchases:[{catalogIndex:1,quantity:1}], sales:[]});
                var command:Object = {shopId:"测试商店",expectedTradeToken:quoted.tradeToken};
                var committed:Object = service().execute("tradeCommit",command);
                var awaiting:Boolean=archive.sm.saveStatus().phase!="idle" && _root.存档系统.dirtyMark===true;
                if (mode==0) ArchiveFixture.loseReply(archive);
                if (!ArchiveFixture.complete(archive,"not_committed")) throw new Error("npc_trade_unsettled");
                var replay:Object = service().execute("tradeCommit",command);
                check(awaiting && _root.存档系统===old.owner && _root.savePath===TRADE_SLOT
                    && archive.count===1 && archive.queries===1 && quoted.canCommit && committed.success && replay.error == "stale_state"
                        && _root.金钱 == 5000-quoted.buyTotal && _root.收集品栏.材料.getValue("强化石") == 1
                        && _root.存档系统.dirtyMark === true && _root.testNpcShopSaveCount == 1,
                    mode==0 ? "NPC trade survives definitive rejection after loss with the same consumed token"
                        : "NPC capture failure keeps committed money, item and dirty flag without a second send");
            }
        } finally {
            _driveArchive=false;
            _root.允许存档=old.allowed;_root.角色名=old.role;
            _root.等级=old.level;_root.基础身价值=old.baseValue;_root.mydata=old.data;
            if (archive!=null) ArchiveFixture.end(archive);
        }
        resetOwned();
    }

    private static function testDuplicateInformationCapacityClassification():Void {
        resetOwned();
        var capacity:Object = service().analyzeTradeCapacity({
            sales:[],
            acquireItems:[{name:"解锁情报",value:1},{name:"解锁情报",value:1}]
        });
        check(!capacity.enough && capacity.error == "destination_full"
            && capacity.missingCollection == 1,
            "capacity analysis aggregates duplicate information rows before classifying the destination error");
    }

    private static function testLegacyCatalogResolution():Void {
        var uniqueCatalog:Object = {};
        uniqueCatalog[0] = "药剂";
        _root.shops["旧入口商店"] = uniqueCatalog;
        check(service().resolveShopIdByCatalog(uniqueCatalog) == "旧入口商店","legacy catalog identity resolves authoritative shop id");
        delete _root.shops["旧入口商店"];
    }

    private static function testOpenRequestWire():Void {
        _root.server = {sent:null};
        _root.server.sendSocketMessage = function(message:String):Boolean { this.sent = message; return true; };
        var opened:Boolean = _root.gameCommands["openNpcShop"]({shopId:"测试商店",source:"world_npc_dialogue"});
        check(opened && String(_root.server.sent) == '{"task":"panel_request","panel":"npcshop","source":"world_npc_dialogue","initData":{"shopId":"测试商店"}}',"open entry sends concrete panel_request wire payload");
    }

    private static function testPanelRequestEnvelopeEscaping():Void {
        var source:String = "source\\line\nnext";
        var shopId:String = "带\"引号\\路径\n商店";
        var payload:String = org.flashNight.arki.ui.PanelRequestEnvelope.build(
            "npcshop",
            source,
            [],
            [{name:"shopId", value:shopId}]
        );
        var parsed:Object = new JSON().parse(payload);
        check(parsed.panel == "npcshop" && parsed.source == source && parsed.initData.shopId == shopId,
            "panel request envelope escapes quotes, slashes and controls");
    }

    private static function testSnapshotResponseWire():Void {
        resetOwned();
        _root.server.sent = null;
        _root.UI系统.商城WebView = {json:new LiteJSON()};
        _root.gameCommands["npcShopSnapshot"]({shopId:"测试商店",callId:7});
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(response.task == "npcshop_response" && response.callId == 7 && response.success == true
            && response.catalog.length == 5 && response.views.bag == undefined
            && response.views.material.containerId == "材料","snapshot handler sends parseable domain-scoped response wire");
    }

    private static function testPreviewWireEscapingAndScope():Void {
        var json:LiteJSON = new LiteJSON();
        var key:String = "键\"\\\t";
        var chars:String = String.fromCharCode(1,8,9,10,12,13,31,34,92,0xD83D,0xDE00,0xD800);
        var inner:Object = {}; inner[key] = "中文" + chars;
        var outer:Object = {}; outer[key] = [inner,inner,null,true,false,NaN,Infinity];
        outer.nul = String.fromCharCode(0); outer.ignored = function():Void {}; outer.absent = undefined;
        var first:String = json.stringifySafeCached(outer);
        check(first === json.stringifySafe(outer) && first.indexOf("\\t") >= 0 && first.indexOf("\\u001f") >= 0,
            "bulk wire preserves original code-unit/control escaping in keys, spans and nested arrays");
        inner[key] = "新\"值"; outer.next = {};
        check(json.stringifySafeCached(outer) === json.stringifySafe(outer) && json.stringifySafeCached(outer) !== first,
            "a later preview observes mutable values without reusing a prior response image");
        var owner:Object = service(), oldExecute:Function = owner.execute;
        var oldK:Object = _root.UI系统.商城WebView, oldServer:Object = _root.server;
        var calls:Array = [];
        try {
            _root.server = {sendSocketMessage:function(payload:String):Boolean { return true; }};
            var codec:Object = {};
            codec.stringifySafe = function(value:Object):String { calls.push("default"); return "{}"; };
            codec.stringifySafeCached = function(value:Object):String { calls.push("bulk"); return "{}"; };
            _root.UI系统.商城WebView = {json:codec};
            owner.execute = function(command:String, params:Object):Object { return params.reply; };
            var big:Array = new Array(40), small:Array = [{}];
            owner.handle("tradePreview",{callId:1,reply:{success:true,purchaseLines:big,saleLines:[]}});
            owner.handle("tradePreview",{callId:2,reply:{success:true,purchaseLines:small,saleLines:[]}});
            owner.handle("snapshot",{callId:3,reply:{success:true,purchaseLines:big,saleLines:[]}});
            owner.handle("tradePreview",{callId:4,reply:{success:false,error:"invalid_payload"}});
            delete codec.stringifySafeCached;
            owner.handle("tradePreview",{callId:5,reply:{success:true,purchaseLines:big,saleLines:[]}});
            check(calls.join(",") == "bulk,default,default,default,default",
                "only a sizeable valid trade preview opts in, with the standard serializer for older codecs");
        } finally {
            owner.execute = oldExecute; _root.UI系统.商城WebView = oldK; _root.server = oldServer;
        }
    }


    private static function testPrivateTradeRequestTransport():Void {
        resetOwned();
        _root.物品栏.背包.add(0, BaseItem.create("药剂",2));
        var owner:Object = service();
        var oldServer:Object = _root.server, oldK:Object = _root.UI系统.商城WebView;
        var json:LiteJSON = new LiteJSON();
        try {
            _root.server = {sendSocketMessage:function(payload:String):Boolean { this.sent=payload; return true; }};
            _root.UI系统.商城WebView = {json:json};
            var request:Function = function(command:String, params:Object):Object {
                owner.handle(command,params);
                return json.parse(String(_root.server.sent));
            };
            var plain:Object = request("snapshot",{shopId:"测试商店"});
            var opted:Object = request("snapshot",{shopId:"测试商店",npcPreviewRequestWire:1});
            var wrong:Object = request("snapshot",{shopId:"测试商店",npcPreviewRequestWire:"1"});
            var denied:Object = request("snapshot",{shopId:"不存在的商店",npcPreviewRequestWire:1});
            check(plain.success && plain.npcPreviewRequestWire===undefined && opted.success
                && opted.npcPreviewRequestWire===1 && wrong.npcPreviewRequestWire===undefined
                && !denied.success && denied.npcPreviewRequestWire===undefined,
                "only successful snapshots acknowledge the numeric private request offer");
            request("snapshot",{shopId:"测试商店"});
            var lease:String = bagView().slots[0].slotLease;
            var ordinary:Object = request("tradePreview",{shopId:"测试商店",purchases:[{catalogIndex:1,quantity:1}],
                sales:[{source:{containerId:"背包",slot:0,expectedLease:lease},quantity:1,scope:"slot"}]});
            var packed:Object = {shopId:"测试商店",callId:38,npcPreviewRequestWire:1,buyRows:[[1,1]],sellRows:[{b:0,expectedLease:lease}]};
            var expanded:Object = request("tradePreview",packed);
            check(ordinary.success && expanded.success && expanded.callId===38 && expanded.npcPreviewRequestWire===undefined
                && expanded.buyTotal===ordinary.buyTotal && expanded.sellTotal===ordinary.sellTotal
                && expanded.purchaseLines[0].catalogIndex===1 && expanded.saleLines[0].sourceIdentity===ordinary.saleLines[0].sourceIdentity
                && expanded.saleLines[0].quantity===1 && expanded.tradeToken!=undefined
                && packed.purchases===undefined && packed.sales===undefined,
                "compact live buy and sale resolve exactly once through the ordinary source and price path");
            var group:Object = owner.unpackPreviewRequest({npcPreviewRequestWire:1,buyRows:[],sellRows:[
                {g:49,expectedLease:"group"}, {m:"甲材料",q:2147483647,expectedLease:"material"}],
                shopId:"胶囊",capsuleOpenId:"o",capsulePanelInstanceId:"i"});
            check(group.shopId==="胶囊" && group.capsuleOpenId==="o" && group.capsulePanelInstanceId==="i"
                && group.sales[0].source.slot===49 && group.sales[0].scope==="same_name" && group.sales[0].policy==="plain_only"
                && group.sales[0].quantity===undefined && group.sales[1].quantity===2147483647
                && group.sales[1].source.viewId==="material" && group.sales[1].source.key==="甲材料",
                "compressed source variants preserve group policy, material quantity and capsule authority");
            var reject:Array = [
                {npcPreviewRequestWire:"1",buyRows:[[1,1]],sellRows:[]}, {buyRows:[[1,1]],sellRows:[]},
                {npcPreviewRequestWire:1,buyRows:[[1,1]],sellRows:[],purchases:[]},
                {npcPreviewRequestWire:1,buyRows:[[1,1]],sellRows:[],sales:null},
                {npcPreviewRequestWire:1,buyRows:new Array(41),sellRows:[]},
                {npcPreviewRequestWire:1,buyRows:[],sellRows:new Array(51)},
                {npcPreviewRequestWire:1,buyRows:[],sellRows:[]}, {npcPreviewRequestWire:1,buyRows:[[0,1]]}
            ];
            var badBuy:Array = [[10001,1],[-1,1],[0,"1"],[0,0],[0,1000000],[0,1,2],[1.5,1],{}];
            var badSale:Array = [{b:"0",expectedLease:"x"},{b:50,expectedLease:"x"}, {m:"",expectedLease:"x"},
                {b:0,g:1,expectedLease:"x"},{g:1,q:1,expectedLease:"x"}, {b:1,expectedLease:""},
                {b:1,expectedLease:"x",extra:true},{q:1,expectedLease:"x"},{m:"m",q:2147483648,expectedLease:"x"},
                {m:"m",q:null,expectedLease:"x"},[0,1],null];
            for(var i:Number=0;i<badBuy.length;i++) reject.push({npcPreviewRequestWire:1,buyRows:[badBuy[i]],sellRows:[]});
            for(i=0;i<badSale.length;i++) reject.push({npcPreviewRequestWire:1,buyRows:[],sellRows:[badSale[i]]});
            var allClosed:Boolean = true;
            for(i=0;i<reject.length;i++) {
                reject[i].shopId="测试商店";
                if (request("tradePreview",reject[i]).error!=="invalid_payload") allClosed=false;
            }
            check(allClosed, "malformed wire versions, mixed forms, bounds, unknown and ambiguous rows fail closed");
            var oldCatalog:Object = _root.shops["测试商店"], oldMoney:Number = _root.金钱;
            try {
                var catalog:Object = {}, full:Array = [], tight:Array = [];
                for (var boundary:Number = 0; boundary <= 40; boundary++) {
                    catalog[boundary] = "强化石";
                    if (boundary < 40) {
                        full.push({catalogIndex:boundary, quantity:1});
                        tight.push([boundary,1]);
                    }
                }
                _root.shops["测试商店"] = catalog; _root.金钱 = 10000000;
                var boundedState:Object = request("snapshot", {shopId:"测试商店",npcPreviewRequestWire:1});
                var named40:Object = request("tradePreview", {shopId:"测试商店",purchases:full,sales:[]});
                var compact40:Object = request("tradePreview", {shopId:"测试商店",npcPreviewRequestWire:1,buyRows:tight,sellRows:[]});
                full.push({catalogIndex:40,quantity:1}); tight.push([40,1]);
                var named41:Object = request("tradePreview", {shopId:"测试商店",purchases:full,sales:[]});
                var compact41:Object = request("tradePreview", {shopId:"测试商店",npcPreviewRequestWire:1,buyRows:tight,sellRows:[]});
                check(boundedState.success && named40.canCommit && compact40.canCommit
                    && named40.purchaseLines.length == 40 && compact40.purchaseLines.length == 40
                    && named41.error == "invalid_payload" && compact41.error == "invalid_payload" && _root.金钱 == 10000000,
                    "public named and negotiated requests accept exactly forty purchases and reject the forty-first without payment");
            } finally {
                _root.shops["测试商店"] = oldCatalog; _root.金钱 = oldMoney;
                request("snapshot", {shopId:"测试商店"});
            }
            var duplicate:Object = request("tradePreview",{shopId:"测试商店",npcPreviewRequestWire:1,buyRows:[[1,1],[1,2]],sellRows:[]});
            var stale:Object = request("tradePreview",{shopId:"测试商店",npcPreviewRequestWire:1,buyRows:[],sellRows:[{b:0,expectedLease:"stale"}]});
            var write:Object = request("tradeCommit",{shopId:"测试商店",expectedTradeToken:expanded.tradeToken,buyRows:[]});
            check(duplicate.error==="duplicate_line" && !stale.success && write.error==="invalid_payload"
                && _root.金钱===5000 && _root.testNpcShopSaveCount===0,
                "the private preview path retains lease and duplicate validation and never dispatches a write");
        } finally {
            _root.server=oldServer; _root.UI系统.商城WebView=oldK;
        }
    }

    private static function testPrivateTradeRowTransport():Void {
        resetOwned();
        _root.物品栏.背包.add(0,BaseItem.create("药剂",2));
        var owner:Object = service();
        owner.execute("snapshot",{shopId:"测试商店"});
        var bag:Object = bagView();
        var quote:Object = owner.execute("tradePreview",{shopId:"测试商店",
            purchases:[{catalogIndex:1,quantity:1}],sales:[{source:{containerId:"背包",slot:0,
                expectedLease:bag.slots[0].slotLease},quantity:1,scope:"slot"}]});
        var p:Object = quote.purchaseLines[0], sale:Object = quote.saleLines[0];
        var original:Function = owner.execute;
        var oldServer:Object = _root.server, oldK:Object = _root.UI系统.商城WebView;
        var codec:LiteJSON = new LiteJSON();
        try {
            _root.server = {sendSocketMessage:function(text:String):Boolean { this.sent=text; return true; }};
            _root.UI系统.商城WebView = {json:codec};
            owner.execute = function(command:String,params:Object):Object {
                var dto:Object = {success:true,v:1,tradeToken:quote.tradeToken,purchaseLines:[],saleLines:[sale]};
                for (var i:Number=0; i<params.n; i++) dto.purchaseLines.push(p);
                return dto;
            };
            owner.handle("tradePreview",{callId:21,n:9});
            var legacy:Object = codec.parse(String(_root.server.sent));
            check(quote.success && legacy.purchaseLines.length===9 && legacy.saleLines.length===1
                && legacy.npcPreviewWire===undefined && legacy.purchaseRows===undefined,
                "a large preview from a legacy Host keeps its named public rows");
            owner.handle("tradePreview",{callId:22,n:9,npcPreviewWire:1});
            var packed:Object = codec.parse(String(_root.server.sent));
            var pkeys:Array = ["catalogIndex","itemName","displayName","icon","itemKind","quantity","unitPrice","total",
                "maxQuantity","purchaseLimit","maxAffordable","maxByCapacity","maxPurchasable","destinationView","limitingReason"];
            var skeys:Array = ["sourceIdentity","itemName","displayName","icon","itemKind","quantity","total",
                "scope","matchedCount","eligibleCount","protectedCount"];
            var exact:Boolean = packed.purchaseRows[0].length===pkeys.length && packed.saleRows[0].length===skeys.length;
            for(var j:Number=0;j<pkeys.length;j++) if(packed.purchaseRows[0][j]!==p[pkeys[j]])exact=false;
            for(j=0;j<skeys.length;j++) if(packed.saleRows[0][j]!==sale[skeys[j]])exact=false;
            check(exact && packed.callId===22 && packed.tradeToken===quote.tradeToken && packed.npcPreviewWire===1
                && packed.purchaseRows.length===9 && packed.saleRows.length===1
                && packed.purchaseLines===undefined && packed.saleLines===undefined
                && quote.purchaseLines[0]===p && quote.saleLines[0]===sale,
                "a negotiated compact quote carries all published values and preserves the source quote");
            owner.handle("tradePreview",{callId:23,n:1,npcPreviewWire:1});
            var small:Object = codec.parse(String(_root.server.sent));
            owner.handle("tradePreview",{callId:24,n:9,npcPreviewWire:"1"});
            var unexpected:Object = codec.parse(String(_root.server.sent));
            check(small.purchaseLines.length===1 && small.npcPreviewWire===undefined
                && unexpected.purchaseLines.length===9 && unexpected.npcPreviewWire===undefined,
                "small and unnegotiated previews retain the ordinary Host response");
        } finally {
            owner.execute=original; _root.server=oldServer; _root.UI系统.商城WebView=oldK;
        }
    }

    private static function testTradePreviewResponseWire():Void {
        resetOwned();
        _root.物品栏.背包.add(0,BaseItem.create("药剂",2));
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        var bag:Object = bagView();
        _root.server.sent = null;
        _root.gameCommands["npcShopTradePreview"]({
            shopId:"测试商店",callId:8,purchases:[],
            sales:[{quantity:1,source:{containerId:"背包",slot:0,expectedLease:bag.slots[0].slotLease}}]
        });
        var response:Object = new LiteJSON().parse(String(_root.server.sent));
        check(response.task == "npcshop_response" && response.callId == 8 && response.success
            && String(response.tradeToken).indexOf("npctrade") == 0,"trade preview handler sends parseable token wire");
        check(response.saleLines[0].sourceIdentity == "bag:0" && response.saleLines[0].ref == undefined
            && response.saleLines[0].collection == undefined,"trade response excludes internal inventory references");
    }

    private static function testOrdinarySellRetired():Void {
        resetOwned();
        _root.物品栏.背包.add(0,BaseItem.create("药剂",4));
        var balanceBefore:Number = Number(_root.金钱);
        var retired:Object = service().execute("sell",{shopId:"测试商店",quantity:1,
            source:{containerId:"背包",slot:0,expectedLease:"retired"}});
        check(!retired.success && retired.error == "unsupported_cmd"
                && _root.物品栏.背包.getItem("0").value == 4
                && Number(_root.金钱) == balanceBefore,
            "ordinary sell is retired without mutating inventory or balance");
        check(_root.gameCommands["npcShopSell"] == undefined,
            "ordinary sell external game command is removed");
    }

    private static function testBatchSell():Void {
        resetOwned();
        _root.物品栏.背包.add(0,BaseItem.create("药剂",2));
        _root.物品栏.背包.add(1,BaseItem.create("药剂",3));
        var preview:Object = service().execute("batchPreview",{itemNames:["药剂"]});
        check(preview.success && preview.totalQuantity == 5 && preview.totalMoney == 125,"batch preview scans same-name stacks");
        var commit:Object = service().execute("batchSell",{shopId:"测试商店",expectedBatchToken:preview.batchToken});
        check(commit.success && _root.物品栏.背包.getItem("0") == null && _root.物品栏.背包.getItem("1") == null && _root.金钱 == 5125,"opaque batch token commits once");
        var replay:Object = service().execute("batchSell",{shopId:"测试商店",expectedBatchToken:preview.batchToken});
        check(!replay.success && replay.error == "stale_state","batch token replay rejected");
    }

    private static function testAtomicTrade():Void {
        resetOwned();
        _root.物品栏.背包.add(0,BaseItem.create("药剂",4));
        _root.收集品栏.材料.add("强化石",5);
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        var bag:Object = bagView();
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",
            purchases:[{catalogIndex:1,quantity:2}],
            sales:[
                {quantity:2,source:{containerId:"背包",slot:0,expectedLease:bag.slots[0].slotLease}},
                {quantity:3,source:{viewId:"material",key:"强化石",expectedLease:snapshot.views.material.slots[0].slotLease}}
            ]
        });
        check(preview.success && preview.canCommit && preview.buyTotal == 400 && preview.sellTotal == 200
            && preview.projectedBalance == 4800,"trade preview derives both sides and projected balance");
        var commit:Object = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        check(commit.success && commit.operation == "tradeCommit" && _root.金钱 == 4800
            && _root.物品栏.背包.getItem(0).value == 2 && _root.收集品栏.材料.getValue("强化石") == 4
            && _root.testNpcShopSaveCount == 1,
            "trade commit applies one state transition and flushes the complete save exactly once");
    }

    private static function testTradeUsesSaleProceeds():Void {
        resetOwned();
        _root.金钱 = 0;
        _root.物品栏.背包.add(0,BaseItem.create("药剂",4));
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        var bag:Object = bagView();
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",
            purchases:[{catalogIndex:0,quantity:1}],
            sales:[{quantity:4,source:{containerId:"背包",slot:0,expectedLease:bag.slots[0].slotLease}}]
        });
        check(preview.success && preview.canCommit && preview.buyTotal == 100 && preview.sellTotal == 100,
            "atomic preview allows selected sales to finance purchases");
        var commit:Object = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        check(commit.success && _root.金钱 == 0 && _root.物品栏.背包.getItem(0).name == "药剂"
            && _root.物品栏.背包.getItem(0).value == 1,"sale-freed slot is reusable by same transaction");
    }

    private static function testSameNamePlainEquipmentSale():Void {
        resetOwned();
        _root.物品栏.背包.add(0,BaseItem.create("测试手枪",1));
        _root.物品栏.背包.add(1,BaseItem.create("测试手枪",1));
        var protectedItem:Object = BaseItem.create("测试手枪",3);
        _root.物品栏.背包.add(2,protectedItem);
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        var bag:Object = bagView();
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",purchases:[],
            sales:[{scope:"same_name",policy:"plain_only",source:{containerId:"背包",slot:0,expectedLease:bag.slots[0].slotLease}}]
        });
        check(preview.success && preview.saleLines[0].scope == "same_name"
            && preview.saleLines[0].matchedCount == 3 && preview.saleLines[0].eligibleCount == 2
            && preview.saleLines[0].protectedCount == 1 && preview.sellTotal == 500,
            "same-name preview expands plain equipment and protects enhanced instances");
        var commit:Object = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        check(commit.success && _root.物品栏.背包.getItem(0) == null && _root.物品栏.背包.getItem(1) == null
            && _root.物品栏.背包.getItem(2) === protectedItem && _root.金钱 == 5500,
            "same-name commit sells every eligible instance and retains protected equipment");
    }

    private static function testOverlappingBulkAndExactSaleRejected():Void {
        resetOwned();
        var first:Object = BaseItem.create("测试手枪",1);
        var second:Object = BaseItem.create("测试手枪",1);
        _root.物品栏.背包.add(0,first);
        _root.物品栏.背包.add(1,second);
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        var bag:Object = bagView();
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",purchases:[],
            sales:[
                {scope:"same_name",policy:"plain_only",source:{containerId:"背包",slot:0,expectedLease:bag.slots[0].slotLease}},
                {scope:"slot",quantity:1,source:{containerId:"背包",slot:1,expectedLease:bag.slots[1].slotLease}}
            ]
        });
        check(!preview.success && preview.error == "duplicate_line","expanded bulk sale rejects an overlapping exact slot");
        check(_root.物品栏.背包.getItem(0) === first && _root.物品栏.背包.getItem(1) === second
            && _root.金钱 == 5000,"overlapping sale rejection leaves inventory and money unchanged");
    }

    private static function testReturnedModsAreAggregated():Void {
        resetOwned();
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var first:Object = BaseItem.create("测试手枪",1);
        var second:Object = BaseItem.create("测试手枪",1);
        first.value.mods = ["测试插件"];
        second.value.mods = ["测试插件"];
        _root.物品栏.背包.add(0,first);
        _root.物品栏.背包.add(1,second);
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        var bag:Object = bagView();
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",purchases:[],
            sales:[
                {scope:"slot",quantity:1,source:{containerId:"背包",slot:0,expectedLease:bag.slots[0].slotLease}},
                {scope:"slot",quantity:1,source:{containerId:"背包",slot:1,expectedLease:bag.slots[1].slotLease}}
            ]
        });
        var commit:Object = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        var falsePluginGain:Boolean = false;
        for (var receiptIndex:Number = 0; receiptIndex < receipts.length; receiptIndex++) {
            var effects:Array = receipts[receiptIndex].effects;
            for (var effectIndex:Number = 0; effectIndex < effects.length; effectIndex++) {
                var effect:Object = effects[effectIndex];
                if (effect.direction == "gain" && effect.name == "测试插件") {
                    falsePluginGain = true;
                }
            }
        }
        check(commit.success && _root.收集品栏.材料.getValue("测试插件") == 2
                && !falsePluginGain,
            "trade commit aggregates returned mods without inventing an ownership gain");

        resetOwned();
        receipts.length = 0;
        var bundle:Object = BaseItem.create("测试手枪",1);
        bundle.value.mods = ["测试插件"];
        _root.物品栏.背包.add(0,bundle);
        _root.shops["测试商店"][75] = "测试插件";
        _root.shopLayouts["测试商店"].sections[0].entries.push(75);
        service().execute("snapshot",{shopId:"测试商店"});
        bag = bagView();
        preview = service().execute("tradePreview",{shopId:"测试商店",purchases:[{catalogIndex:75,quantity:3}],
            sales:[{scope:"slot",quantity:1,source:{containerId:"背包",slot:0,expectedLease:bag.slots[0].slotLease}}]});
        commit = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        var purchasedGain:Number = 0;
        for (receiptIndex=0; receiptIndex<receipts.length; receiptIndex++) {
            effects = receipts[receiptIndex].effects;
            for (effectIndex=0; effectIndex<effects.length; effectIndex++) {
                effect=effects[effectIndex];
                if (effect.direction == "gain" && effect.name == "测试插件") purchasedGain += Number(effect.count);
            }
        }
        check(preview.canCommit && commit.success && _root.收集品栏.材料.getValue("测试插件") == 4 && purchasedGain == 3,
            "three purchased mods and one returned installed mod give four physical units and exactly three gains");
        _root.shopLayouts["测试商店"].sections[0].entries.pop();
        delete _root.shops["测试商店"][75];
        PlayerAssetTransaction.resetForTests();
    }

    private static function testMultipleEquipmentPurchaseAndBounds():Void {
        resetOwned();
        for (var slot:Number = 0; slot < 48; slot++) {
            _root.物品栏.背包.add(slot,BaseItem.create("药剂",1));
        }
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",purchases:[{catalogIndex:4,quantity:3}],sales:[]
        });
        check(preview.success && !preview.canCommit && preview.blockingError == "inventory_full"
            && preview.requiredSlots == 3 && preview.availableSlots == 2 && preview.missingSlots == 1,
            "equipment preview returns authoritative required and missing slots");
        check(preview.purchaseLines[0].purchaseLimit == 50 && preview.purchaseLines[0].maxByCapacity == 2
            && preview.purchaseLines[0].maxAffordable == 5 && preview.purchaseLines[0].maxPurchasable == 2,
            "equipment preview returns authoritative purchase maxima");
        var feasible:Object = service().execute("tradePreview",{
            shopId:"测试商店",purchases:[{catalogIndex:4,quantity:2}],sales:[]
        });
        var commit:Object = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:feasible.tradeToken});
        check(commit.success && _root.物品栏.背包.getItem(48).name == "测试手枪"
            && _root.物品栏.背包.getItem(49).name == "测试手枪"
            && typeof _root.物品栏.背包.getItem(48).value == "object"
            && typeof _root.物品栏.背包.getItem(49).value == "object",
            "equipment quantity expands into independent acquired instances");
    }

    private static function testPriceBoundaryCertificate():Void {
        var safe:Number = NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER;
        var rows:Array = [[0,1000,0], [1001,850,850], [101,850,171], [100,0,0],
            [safe,0,0], [Math.floor(safe/1000),1000,safe], [safe,1000,safe], [300,850,-1]];
        var correct:Boolean = true;
        for (var i:Number = 0; i < rows.length; i++) {
            var row:Array = rows[i];
            var target:Object = {basePrice:row[0], buyRatePermille:row[1], maxQuantity:20};
            var last:Number = 0;
            for (var q:Number = 1; q <= target.maxQuantity; q++) {
                var base:Number = NumberUtil.multiplySafeNonNegativeIntegers(target.basePrice, q);
                if (NumberUtil.floorPermille(base, target.buyRatePermille) <= row[2]) last = q;
            }
            if (service().pricedQuantityBound(target, row[2]) != last) correct = false;
        }
        var cache:Object = {};
        var names:Object = {};
        names["$first"] = {quantity:1, headroom:1, reason:"domain_cap"};
        names["$second"] = {quantity:1, headroom:9, reason:"domain_cap"};
        var capacity:Object = {names:names, failedGroups:0, requiredSlots:0, availableSlots:50, error:""};
        var line:Object = {itemName:"first", quantity:1, total:100, basePrice:100, buyRatePermille:1000, maxQuantity:9};
        var plan:Object = {projectedBalance:400};
        var first:Object = service().getPurchaseBounds(plan, line, capacity, cache);
        line.itemName = "second";
        var second:Object = service().getPurchaseBounds(plan, line, capacity, cache);
        // A hit must retain this row's own headroom; an entry in a colliding bucket must miss.
        var quote:Object = cache["$100"];
        quote.base = 101; quote.maxAffordable = 9;
        var collision:Object = service().getPurchaseBounds(plan, line, capacity, cache);
        plan.projectedBalance = 100;
        var updated:Object = service().getPurchaseBounds(plan, line, capacity, cache);
        correct = correct && first.maxByCapacity == 1 && second.maxByCapacity == 9
            && first.maxAffordable == 5 && second.maxAffordable == 5 && collision.maxAffordable == 5
            && updated.maxAffordable == 2;
        check(correct, "affordable bound equals exhaustive forward prices, including free prices and safe product overflow");
    }

    private static function testPurchaseBoundsAtConfiguredLimit():Void {
        resetOwned();
        _root.金钱 = 100000;
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",purchases:[{catalogIndex:0,quantity:1}],sales:[]
        });
        check(preview.success && preview.purchaseLines[0].purchaseLimit == 100
            && preview.purchaseLines[0].maxAffordable == 100
            && preview.purchaseLines[0].maxByCapacity == 100
            && preview.purchaseLines[0].maxPurchasable == 100,
            "purchase bound search preserves the configured upper limit");
        var wireKeys:Object = {catalogIndex:true,itemName:true,displayName:true,icon:true,
            quantity:true,unitPrice:true,total:true,maxQuantity:true,itemKind:true,
            destinationView:true,purchaseLimit:true,maxAffordable:true,maxByCapacity:true,
            maxPurchasable:true,limitingReason:true};
        var leaksInternalKeys:Boolean = false;
        for (var key:String in preview.purchaseLines[0]) {
            if (wireKeys[key] != true) leaksInternalKeys = true;
        }
        check(!leaksInternalKeys,
            "tradePreview purchase lines project only contract keys for the bridge whitelist");
    }

    private static function testSingleSaleLeaseValidation():Void {
        resetOwned();
        var bag:Object = _root.物品栏.背包;
        bag.add(0,BaseItem.create("药剂",4));
        bag.add(1,BaseItem.create("测试手枪",1));
        var snapshot:Object = bagView();
        var stack:Object = {containerId:"背包",slot:0,expectedLease:snapshot.slots[0].slotLease};
        var equipment:Object = {containerId:"背包",slot:1,expectedLease:snapshot.slots[1].slotLease};
        var stackRequest:Object = {quantity:2,source:stack};
        var equipRequest:Object = {quantity:1,source:equipment};
        var accepts:Boolean = service().resolveExactTradeSale(stackRequest).success
            && service().resolveExactTradeSale(equipRequest).success;
        var raw:Object = ItemUtil.getRawItemData("药剂");
        var originalDisplay = raw.displayname;
        raw.displayname = "测试：改名的药剂";
        var staleCatalog:Object = service().resolveExactTradeSale(stackRequest);
        raw.displayname = originalDisplay;
        var instance:Object = bag.getItem(0);
        instance.getData = function():Object { return {displayname:"实例覆盖", rarity:"测试稀有度"}; };
        var staleCustom:Object = service().resolveExactTradeSale(stackRequest);
        var staleGroup:Object = service().resolveTradeSale({scope:"same_name", policy:"plain_only", source:stack});
        delete instance.getData;
        bag.getItem(0).value++;
        var staleCount:Object = service().resolveExactTradeSale(stackRequest);
        bag.getItem(1).value.level++;
        var staleProjection:Object = service().resolveExactTradeSale(equipRequest);
        check(accepts && staleGroup.error == "stale_state" && staleCatalog.error == "stale_state" && staleCustom.error == "stale_state"
                && staleCount.error == "stale_state" && staleProjection.error == "stale_state"
                && _root.金钱 == 5000 && bag.getItem(0).value == 5,
            "one exact-sale check keeps stack count and equipment projection lease validation without any asset writes");
    }

    private static function testTradeRejectsStaleAndReplay():Void {
        resetOwned();
        _root.物品栏.背包.add(0,BaseItem.create("药剂",4));
        var snapshot:Object = service().execute("snapshot",{shopId:"测试商店"});
        var bag:Object = bagView();
        var preview:Object = service().execute("tradePreview",{
            shopId:"测试商店",purchases:[],
            sales:[{quantity:2,source:{containerId:"背包",slot:0,expectedLease:bag.slots[0].slotLease}}]
        });
        _root.物品栏.背包.addValue(0,1);
        var stale:Object = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        check(!stale.success && stale.error == "stale_state" && _root.物品栏.背包.getItem(0).value == 5 && _root.金钱 == 5000,
            "trade commit rejects changed source without partial write");
        var replay:Object = service().execute("tradeCommit",{shopId:"测试商店",expectedTradeToken:preview.tradeToken});
        check(!replay.success && replay.error == "stale_state" && _root.testNpcShopSaveCount == 0,
            "stale and replayed trade tokens never flush a save");
    }

    private static function testBatchSellListenerFaultRecovery():Void {
        resetOwned();
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        var bag:ArrayInventory = _root.物品栏.背包;
        bag.add(0, BaseItem.create("药剂", 2));
        var preview:Object = service().execute("batchPreview", {itemNames:["药剂"]});
        var holder:MovieClip = _root.createEmptyMovieClip(
            "__npcShopBatchListenerFault", _root.getNextHighestDepth());
        var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
        bag.setDispatcher(dispatcher);
        dispatcher.subscribe("ItemRemoved", function():Void {
            throw "npc_batch_removed_listener_failed";
        });
        var fault = null;
        try {
            service().execute("batchSell", {
                shopId:"测试商店", expectedBatchToken:preview.batchToken
            });
        } catch (error) {
            fault = error;
        }
        var indexes:Array = bag.getIndexes();
        check(fault == "npc_batch_removed_listener_failed"
                && bag.getItem("0") != null && bag.getItem("0").value == 2
                && indexes.length == 1 && indexes[0] == 0
                && _root.金钱 == 5000
                && _root.存档系统.dirtyMark === true
                && PlayerAssetTransaction.current() == null
                && Number(EventBus.getInstance()["_dispatchDepth"]) == 0
                && service().busy === false,
            "batch sell listener fault restores item/money, stays dirty and repairs PAT/EventBus/busy state");
        check(receipts.length == 0,
            "exactly restored batch sale discards the partial loss receipt");

        bag.setDispatcher(null);
        var recoveredPreview:Object = service().execute(
            "batchPreview", {itemNames:["药剂"]});
        var recovered:Object = service().execute("batchSell", {
            shopId:"测试商店", expectedBatchToken:recoveredPreview.batchToken
        });
        check(recovered.success === true && bag.getItem("0") == null
                && _root.金钱 == 5050
                && PlayerAssetTransaction.current() == null
                && receipts.length == 1,
            "batch sell listener fault does not contaminate the next transaction");

        bag.setDispatcher(null);
        holder.removeMovieClip();
        PlayerAssetTransaction.resetForTests();
    }

    private static function testBuyListenerFaultRestoresExactSnapshot():Void {
        resetOwned();
        PlayerAssetTransaction.resetForTests();
        var receipts:Array = [];
        PlayerAssetTransaction.setTestSink(function(receipt:Object):Void {
            receipts.push(receipt);
        });
        service().execute("snapshot", {shopId:"测试商店"});
        var bag:ArrayInventory = _root.物品栏.背包;
        var holder:MovieClip = _root.createEmptyMovieClip(
            "__npcShopBuyListenerFault", _root.getNextHighestDepth());
        var dispatcher:LifecycleEventDispatcher = new LifecycleEventDispatcher(holder);
        bag.setDispatcher(dispatcher);
        dispatcher.subscribe("ItemAdded", function():Void {
            throw "npc_buy_added_listener_failed";
        });

        var fault = null;
        try {
            service().execute("buy", {
                shopId:"测试商店", catalogIndex:0, quantity:1
            });
        } catch (error) {
            fault = error;
        }
        check(fault == "npc_buy_added_listener_failed"
                && bag.getItem("0") == null && _root.金钱 == 5000
                && _root.存档系统.dirtyMark === true
                && receipts.length == 0
                && PlayerAssetTransaction.current() == null
                && Number(EventBus.getInstance()["_dispatchDepth"]) == 0,
            "NPC buy listener fault restores delivery/payment, stays dirty and discards receipt");

        bag.setDispatcher(null);
        var recovered:Object = service().execute("buy", {
            shopId:"测试商店", catalogIndex:0, quantity:1
        });
        check(recovered.success === true && bag.getItem("0") != null
                && bag.getItem("0").value == 1 && _root.金钱 == 4900
                && receipts.length == 1 && receipts[0].effects.length == 2
                && PlayerAssetTransaction.current() == null,
            "NPC buy listener fault leaves the next independent purchase healthy");

        bag.setDispatcher(null);
        holder.removeMovieClip();
        PlayerAssetTransaction.resetForTests();
    }

    private static function testSaleMutationProofs():Void {
        // Both production entry points call the same sale stage. Exercise their real
        // plans/receipts and inject one failing collection operation at a time.
        for (var scenario:Number = 0; scenario < 6; scenario++) {
            resetOwned();
            var bag:Object = _root.物品栏.背包;
            var materials:Object = _root.收集品栏.材料;
            bag.add(0, BaseItem.create("药剂", 4));
            bag.add(1, BaseItem.create("药剂", 3));
            materials.add("强化石", 5);
            _root.存档系统.dirtyMark = false;
            var snapshot:Object = service().execute("snapshot", {shopId:"测试商店"});
            var slots:Object = bagView();
            var sales:Array = scenario == 4 ? [{quantity:2,source:{viewId:"material",key:"强化石",
                expectedLease:snapshot.views.material.slots[0].slotLease}}] : [
                {quantity:scenario < 2 || scenario == 5 ? 4 : 2,
                    source:{containerId:"背包",slot:0,expectedLease:slots.slots[0].slotLease}},
                {quantity:3,source:{containerId:"背包",slot:1,expectedLease:slots.slots[1].slotLease}}];
            var legacy:Boolean = scenario == 0;
            var preview:Object = legacy ? service().execute("batchPreview", {itemNames:["药剂"]})
                : service().execute("tradePreview", {shopId:"测试商店", purchases:[], sales:sales});
            var oldRemove:Function = bag.remove, oldAddValue:Function = bag.addValue;
            var oldMaterialAdd:Function = materials.addValue;
            var removed:Number = 0;
            if (scenario < 2 || scenario == 5) {
                bag.remove = function(key):Void {
                    removed++;
                    if (scenario == 0 && removed == 2) return;
                    oldRemove.call(this, key);
                    if (scenario == 1 && removed == 1) {
                        oldRemove.call(this, "1");
                        this.add(1, BaseItem.create("药剂", 3));
                    }
                    if (scenario == 5 && removed == 2) this.add(0, BaseItem.create("药剂", 1));
                };
            } else if (scenario == 4) {
                materials.addValue = function(key, delta):Void {};
            } else {
                bag.addValue = function(key, delta):Void {
                    oldAddValue.call(this, key, scenario == 2 ? -1 : -3);
                };
            }
            var receipts:Array = [];
            PlayerAssetTransaction.setTestSink(function(receipt:Object):Void { receipts.push(receipt); });
            var rejected:Boolean = false;
            try {
                var result:Object = legacy ? service().execute("batchSell",
                    {shopId:"测试商店", expectedBatchToken:preview.batchToken})
                    : service().execute("tradeCommit", {shopId:"测试商店",expectedTradeToken:preview.tradeToken});
                rejected = result.success === false;
            } catch (error) { rejected = true; }
            bag.remove = oldRemove; bag.addValue = oldAddValue; materials.addValue = oldMaterialAdd;
            check(preview.success && rejected && bag.getItem("0").value === 4 && bag.getItem("1").value === 3
                    && materials.getValue("强化石") === 5 && _root.金钱 === 5000
                    && _root.存档系统.dirtyMark === true && !service().busy
                    && receipts.length == 0 && PlayerAssetTransaction.current() == null,
                "exact sale rejects and restores controlled mutation " + scenario);
            PlayerAssetTransaction.resetForTests();
        }
    }

    private static function testRollbackTradeSalesFailureKeepsPostSaleFact():Void {
        resetOwned();
        var bag:ArrayInventory = _root.物品栏.背包;
        var item:Object = BaseItem.create("药剂", 2);
        bag.add(0, item);
        var revisionBefore:Number = bag.getMutationRevision();
        var plan:Object = {sales:[{
            kind:"bag", collection:bag, key:0, ref:item,
            full:false, oldCount:4
        }]};
        bag._setTransactionWriteFaultHookForTests(function(phase:String):Void {
            if (phase == "mutation") throw "rollback_write_failed";
        });
        var failed:Boolean = service().rollbackTradeSales(plan);
        bag._setTransactionWriteFaultHookForTests(null);
        check(failed === false && bag.getItem("0") === item
                && Number(item.value) == 2
                && bag.getMutationRevision() == revisionBefore,
            "failed trade compensation restores the post-sale fact instead of faking success");

        var restored:Boolean = service().rollbackTradeSales(plan);
        check(restored === true && bag.getItem("0") === item
                && Number(item.value) == 4
                && bag.getMutationRevision() > revisionBefore,
            "retrying trade compensation restores the exact object/count and advances revision");
    }

    private static function service():Object { return _root.UI系统.NPC商店WebView; }
    private static function bagView():Object {
        var response:Object = InventoryPanelService.execute("snapshot", {
            v:1, requests:[{containerId:"背包", offset:0, limit:50, filterKey:"all"}]
        });
        return response.snapshots[0];
    }
    private static function itemData(name:String,type:String,useName:String,price:Number):Object { return {name:name,displayname:name,icon:name,type:type,use:useName,price:price,data:{level:1}}; }
    private static function check(value:Boolean,label:String):Void { if(value){passed++;trace("[PASS] "+label);}else{failed++;trace("[FAIL] "+label);} }
}
