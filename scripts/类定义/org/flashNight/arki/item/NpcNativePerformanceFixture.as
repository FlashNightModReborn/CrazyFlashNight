import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.InventoryPanelService;
import org.flashNight.arki.item.NpcShopAccessFixture;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.item.itemCollection.DictCollection;
import org.flashNight.arki.item.itemCollection.EquipmentInventory;

class org.flashNight.arki.item.NpcNativePerformanceFixture {
    private static var config:Object;
    private static var fixture:Object;
    private static var position:Number;
    private static var sample:Number;
    private static var interval:Number;
    private static var stopAbove:Number;
    private static var savedRoot:Array;
    private static var savedDicts:Array;
    private static var remoteRun:Boolean;
    private static var buffered:Array;
    private static var uploadPending:Boolean;
    private static var stages:Object;

    public static function runAllTests():Void {
        remoteRun = String(_root._url).indexOf("http://127.0.0.1:") == 0;
        buffered = [];
        if (remoteRun) {
            var input:LoadVars = new LoadVars();
            input.onData = function(raw:String):Void {
                var parsed:Object = new LiteJSON().parse(raw);
                if (parsed == null || !(parsed.cases instanceof Array)) return;
                org.flashNight.arki.item.NpcNativePerformanceFixture.start(parsed);
            };
            input.load("config.json");
        } else {
            start({cases:[{id:"material-P1-Q999999-s0",kind:"material",p:1,q:999999,sales:"s0"}],
                round:1,samples:1,adjust:false,publicCap:40,stopAbove:512});
        }
    }

    public static function start(batch:Object):Void {
        config = batch;
        savedRoot = [];
        var keys:Array = ["_saveExt","物品栏","收集品栏","金钱","虚拟币","物品UI函数","存档系统",
            "shops","shopLayouts","主角被动技能","getItemData","gameCommands"];
        for (var i:Number = 0; i < keys.length; i++) {
            var key:String = keys[i];
            savedRoot.push({key:key, existed:Object.prototype.hasOwnProperty.call(_root,key), value:_root[key]});
        }
        savedDicts = [ItemUtil.itemDataDict, ItemUtil.materialDict, ItemUtil.equipmentDict, ItemUtil.informationMaxValueDict];
        _root.gameCommands = {};
        InventoryPanelService.install();
        NpcShopAccessFixture.install();
        _root.主角被动技能 = {};
        _root.存档系统 = {dirtyMark:false};
        _root.虚拟币 = 10000;
        _root.物品UI函数 = {};
        _root.物品UI函数.是否普通物品 = function(item:Object):Boolean { return typeof item.value == "number"; };
        _root.物品UI函数.计算售卖总价 = function(item:Object, quantity:Number):Object {
            return {总价:quantity};
        };
        _root.getItemData = function(name:String):Object { return ItemUtil.getRawItemData(name); };
        position = 0; sample = -1; stopAbove = Number(config.stopAbove);
        interval = setInterval(function():Void { org.flashNight.arki.item.NpcNativePerformanceFixture.step(); }, 1);
    }

    private static function registerItem(name:String, kind:String, price:Number, data:Object):Void {
        var type:String = kind == "equipment" ? "武器" : "消耗品";
        var use:String = kind == "material" ? "材料" : (kind == "grenade" ? "手雷" :
            (kind == "drug_affinity" ? "药剂" : (kind == "equipment" ? "手枪" : "消耗品")));
        if (data == null) data = {name:name, displayname:name, icon:name, type:type, use:use, price:price, data:{level:1}};
        ItemUtil.itemDataDict[name] = data;
        if (data.type == "武器" || data.type == "防具") ItemUtil.equipmentDict[name] = true;
        else if (data.use == "材料") ItemUtil.materialDict[name] = true;
    }

    private static function setupCase(c:Object):Object {
        ItemUtil.itemDataDict = {}; ItemUtil.materialDict = {};
        ItemUtil.equipmentDict = {}; ItemUtil.informationMaxValueDict = {};
        _root.金钱 = 1000000000000;
        var bag:Object = new ArrayInventory(null,50), drugs:Object = new ArrayInventory(null,8);
        var equipment:Object = new EquipmentInventory(null);
        _root.物品栏 = {背包:bag,药剂栏:drugs,装备栏:equipment};
        _root.收集品栏 = {材料:new DictCollection(null),情报:new DictCollection(null)};
        var slots:Array = [];
        for (var i:Number = 0; i < 8; i++) slots.push({itemKey:"",lastDepletedSequence:0});
        _root._saveExt = {drugLoadout:{version:3,slots:slots,nextDepletedSequence:9}};
        var shop:Object = {}, purchases:Array = [], sales:Array = [];
        var types:Array = ["material","equipment","ordinary_stack","drug_affinity","grenade"];
        var ordinary:Array = [], drugOrdinal:Number = 0, grenades:Number = 0;
        for (i=0;i<c.p;i++) {
            var kind:String = c.kind == "mixed" ? types[i%5] : c.kind;
            var key:Number = i;
            var sku:String = kind+"_"+i;
            if (kind == "chef") {
                var row:Object = config.chef[i];
                key = row.idx; sku = row.name;
                registerItem(sku,kind,row.price,row);
                shop[String(key)] = row.raw;
                // The live chef has 47 materials and five drugs. The occupied 50-slot
                // bag remains full; five genuine in-slot matching stacks admit all 52.
                if (row.use == "药剂") {
                    if (!drugs.add(drugOrdinal,BaseItem.create(sku,2))) throw "chef_drug_fixture";
                    drugOrdinal++;
                }
            } else {
                registerItem(sku, kind, 4, null);
                shop[String(key)] = {name:sku,purchaseLimit:c.q};
            }
            purchases.push({catalogIndex:key,quantity:1});
            if (kind == "ordinary_stack") ordinary.push(sku);
            if (kind == "drug_affinity" && drugOrdinal < 8) {
                slots[drugOrdinal] = {itemKey:sku,lastDepletedSequence:drugOrdinal+1};
                drugOrdinal++;
            }
            if (kind == "grenade" && grenades == 0) {
                if (!equipment.add("手雷",BaseItem.create(sku,2))) throw "grenade_fixture";
                grenades++;
            }
        }
        registerItem("perf_fill", "ordinary_stack", 4, null);
        for (i=0;i<50;i++) {
            if (!bag.add(i,BaseItem.create(i < ordinary.length ? ordinary[i] : "perf_fill",2))) throw "bag_fixture";
        }
        var id:String = c.kind == "chef" ? "厨师" : "403_perf";
        _root.shops = {}; _root.shops[id]=shop; _root.shopLayouts = {};
        var service:Object = _root.UI系统.NPC商店WebView;
        service.beginCollectionSnapshot(id);
        for (i=0;i<purchases.length;i++) {
            var idx:Number=purchases[i].catalogIndex;
            var one:Object=service.resolveTradePurchase(id,{catalogIndex:idx,quantity:1});
            if (!one.success || one.total<0) throw "ineligible_sku:"+idx;
            var atQ:Object=service.resolveTradePurchase(id,{catalogIndex:idx,quantity:c.q});
            if ((c.q<=one.maxQuantity) != (atQ.success===true)) throw "quantity_domain:"+idx;
        }
        var sold:Number = c.sales == "s0" ? 0 : (c.sales == "full50" ? 50 : 25);
        if (sold > 0) {
            var inv:Object = InventoryPanelService.execute("snapshot", {v:1, requests:[{containerId:"背包",offset:0,limit:50,filterKey:"all"}]});
            if (!inv.success || inv.snapshots[0].slots.length != 50) throw "bag_lease_fixture";
            for (i=0;i<sold;i++) sales.push({quantity:c.sales == "partial25" ? 1 : 2,
                source:{containerId:"背包",slot:i,expectedLease:inv.snapshots[0].slots[i].slotLease}});
        }
        var prepared:Object = {shopId:id,purchases:purchases,sales:sales};
        var internal:Boolean = c.p > config.publicCap;
        if (internal) {
            var denied:Object = service.execute("tradePreview", prepared);
            if (denied.success || denied.error != "invalid_payload") throw "normal_oversize_accepted_or_wrong_rejection";
        }
        var input:Object={request:prepared,internal:internal,id:id,drugs:drugOrdinal,grenades:grenades,service:service};
        input.oracle = postSaleOracle(input);
        return input;
    }

    // Construct an independent real 50-slot inventory and apply the frozen sales there.
    // ItemUtil.require then tests the same post-sale assets a real commit would read.
    // Only synthetic fixture state is swapped; no PAT, save, or player-owned slot exists here.
    private static function postSaleOracle(f:Object):Boolean {
        var service:Object=f.service, req:Object=f.request, purchases:Array=[], sales:Array=[];
        var original:Object=_root.物品栏.背包;
        var postBag:ArrayInventory=new ArrayInventory(original.toObject(),50);
        for (var i:Number=0;i<req.purchases.length;i++) {
            var row:Object=service.resolveTradePurchase(f.id,req.purchases[i]);
            if (!row.success) throw "oracle_purchase";
            purchases.push(row);
        }
        for (i=0;i<req.sales.length;i++) {
            var group:Object=service.resolveTradeSale(req.sales[i]);
            if (!group.success || group.entries.length!=1) throw "oracle_sale";
            var sale:Object=group.entries[0];
            sales.push(sale);
            if (sale.full) postBag.remove(sale.key); else postBag.addValue(sale.key,-sale.quantity);
        }
        var items:Array=service.buildAcquireItems(purchases,sales);
        var accepted:Boolean;
        try {
            _root.物品栏.背包=postBag;
            accepted=ItemUtil.require(items,{})!=null;
        } finally { _root.物品栏.背包=original; }
        return accepted;
    }

    private static function internalPreview(f:Object):Object {
        var service:Object = f.service, req:Object = f.request;
        var plan:Object = {shopId:f.id,purchases:[],sales:[],buyTotal:0,sellTotal:0,balance:_root.金钱};
        for (var i:Number=0;i<req.purchases.length;i++) {
            var line:Object = service.resolveTradePurchase(f.id,req.purchases[i]);
            if (!line.success) throw "purchase:"+line.error;
            plan.purchases.push(line); plan.buyTotal+=line.total;
        }
        for (i=0;i<req.sales.length;i++) {
            var group:Object = service.resolveTradeSale(req.sales[i]);
            if (!group.success) throw "sale:"+group.error;
            for (var j:Number=0;j<group.entries.length;j++) plan.sales.push(group.entries[j]);
            plan.sellTotal+=group.money;
        }
        plan.grossBalance = plan.balance + plan.sellTotal;
        plan.projectedBalance = plan.grossBalance - plan.buyTotal;
        // Old production needs the expanded list. New production builds its compact
        // list inside analyzeTradeCapacity; performing both skews internal timing.
        if (typeof service.pricedQuantityBound != "function")
            plan.acquireItems = service.buildAcquireItems(plan.purchases,plan.sales);
        var capacity:Object = service.analyzeTradeCapacity(plan);
        var last:Object;
        for (i=0;i<plan.purchases.length;i++) {
            last = service.getPurchaseBounds(plan,plan.purchases[i],capacity);
            if (last == null || !(last.maxPurchasable >= 0)) throw "invalid_bounds";
        }
        return {success:true, canCommit:capacity.enough === true, purchaseLines:plan.purchases};
    }

    private static function finish():Void {
        clearInterval(interval);
        NpcShopAccessFixture.restore();
        ItemUtil.itemDataDict=savedDicts[0]; ItemUtil.materialDict=savedDicts[1];
        ItemUtil.equipmentDict=savedDicts[2]; ItemUtil.informationMaxValueDict=savedDicts[3];
        for (var i:Number=0;i<savedRoot.length;i++) {
            var field:Object=savedRoot[i];
            if (field.existed) _root[field.key]=field.value; else delete _root[field.key];
        }
        if (remoteRun) upload(true);
        else _root.perf403Complete();
    }

    // The native projector is served by an isolated loopback origin. Upload after
    // each completed case, outside both the timed call and the following case.
    private static function mark(line:String):Void {
        if (remoteRun) buffered.push(line); else trace(line);
    }

    private static function upload(done:Boolean):Void {
        if (!remoteRun) return;
        uploadPending = true;
        var payload:LoadVars = new LoadVars();
        payload.data = buffered.join("\n");
        payload.finished = done ? "1" : "0";
        payload.nonce = config.nonce;
        payload.player = System.capabilities.version;
        payload.debuggerPlayer = String(System.capabilities.isDebugger);
        buffered = [];
        var response:LoadVars = new LoadVars();
        response.onLoad = function(ok:Boolean):Void {
            if (!ok) return;
            org.flashNight.arki.item.NpcNativePerformanceFixture.onAck(done);
        };
        payload.sendAndLoad("results", response, "POST");
    }

    public static function onAck(done:Boolean):Void {
        uploadPending = false;
        if (done) fscommand("quit");
    }

    private static function observe(target:Object, name:String):Void {
        var original:Function=target[name];
        if (typeof original != "function") return;
        target[name]=function() {
            var t:Number=getTimer();
            try { return original.apply(this,arguments); }
            finally { org.flashNight.arki.item.NpcNativePerformanceFixture.count(name,getTimer()-t); }
        };
    }

    public static function count(name:String, ms:Number):Void {
        if (stages[name] == undefined) stages[name]={calls:0,ms:0};
        stages[name].calls++; stages[name].ms+=ms;
    }

    public static function step():Void {
        if (uploadPending) return;
        if (position >= config.cases.length) { finish(); return; }
        var c:Object=config.cases[position];
        try {
            if (sample < 0) {
                if (c.p > 40 && c.p > stopAbove && !c.requiredCap) {
                    mark("PERF403_ABORT " + c.id + " previous_larger_scale_gate");
                    position++; return;
                }
                fixture=setupCase(c);
                if (config.profile === true) {
                    var actions:Array=["resolveTradePurchase","resolveTradeSale","buildAcquireItems",
                        "analyzeTradeCapacity","pricedQuantityBound","getPurchaseBounds"];
                    for (var a:Number=0;a<actions.length;a++) observe(fixture.service,actions[a]);
                    observe(InventoryPanelService,"validateExternalSlotRef");
                    observe(ItemUtil,"summarizeShopAcquire");
                }
                mark("PERF403_INPUT " + c.id + " " + fixture.drugs + " " + fixture.grenades);
                sample=0;
            }
            var first:Number = config.round == 1 ? 6 : 0;
            var adjust:Boolean = config.adjust && sample >= first + config.samples;
            var stepIndex:Number = sample - first - config.samples;
            if (adjust) {
                var which:Number=Math.floor(stepIndex/2)%c.p;
                var target:Object=fixture.request.purchases[which];
                var bound:Number=fixture.service.resolveTradePurchase(fixture.id,{catalogIndex:target.catalogIndex,quantity:1}).maxQuantity;
                target.quantity = stepIndex%2 == 1 ? 1 : Math.min(2,bound);
                fixture.oracle=postSaleOracle(fixture);
            }
            if (config.profile === true) stages={};
            var t0:Number=getTimer();
            var result:Object=fixture.internal ? internalPreview(fixture) : fixture.service.execute("tradePreview",fixture.request);
            var elapsed:Number=getTimer()-t0;
            if (!result.success || result.purchaseLines.length != c.p) throw "preview:"+result.error;
            if (c.kind=="chef" && result.canCommit!==true) throw "eligible_chef_rejected";
            var stage:String=adjust ? "adjust50" : (first && sample==0 ? "first" : (sample < first ? "warmup":"steady"));
            mark("PERF403_SAMPLE "+[c.id,config.round,sample,stage,elapsed,fixture.internal?"internal":"as2_public",
                result.canCommit===true?1:0,fixture.oracle?1:0].join(" "));
            if (config.profile === true) {
                for (var name:String in stages)
                    mark("PERF403_STAGE "+[c.id,sample,name,stages[name].calls,stages[name].ms].join(" "));
            }
            if (config.arm=="B" && (result.canCommit===true)!=fixture.oracle) throw "candidate_oracle_mismatch";
            if (elapsed>100 && c.p < stopAbove) stopAbove=c.p;
            sample++;
            if (sample>=first+config.samples+(config.adjust?50:0)) { sample=-1; position++; upload(false); }
        } catch (failure) {
            mark("PERF403_ERROR "+c.id+" "+sample+" "+failure);
            finish();
        }
    }
}
