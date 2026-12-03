_root.preloaders.push(function()
{
    if (_root.__boot == undefined) _root.__boot = {};
    _root.__boot.shopCatalogReady = false;
    _root.__boot.shopCatalogFailed = false;
    this.shops_jsons_list = new XML();
    this.shops_jsons_list.ignoreWhite = true;
    this.shops_strarrs = [];
    this.shops_list_loaded = false;
    this.shops_expected_file_count = 0;
    this.shops_jsons_list.onLoad = function(success)
    {
        // 失败粘滞：S6 的 150 帧兜底可能先执行 loader；此后的迟到 XML success
        // 不得重新发起二级加载、更不得把失败目录提升为 ready。
        if (_root.__boot.shopCatalogFailed == true) return;
        if (success != true || this.lastChild == null)
        {
            _root.__boot.shopCatalogReady = false;
            _root.__boot.shopCatalogFailed = true;
            return;
        }
        var files = [];
        var validList:Boolean = true;
        try
        {
            _root.XmlNodeToDict(this.lastChild,null,function(name, value)
            {
                if(name == "shops")
                {
                    if (typeof value != "string" || value.length == 0) validList = false;
                    else files.push(value);
                }
                return null;
            });
        }
        catch (error)
        {
            validList = false;
        }
        if (!validList || files.length < 1)
        {
            _root.__boot.shopCatalogReady = false;
            _root.__boot.shopCatalogFailed = true;
            return;
        }
        _root.preloaders.shops_expected_file_count = files.length;
        for (var i = 0; i < files.length; i++)
        {
            _root.preloaders.shops_strarrs.push([]);
            _root.GetFileByPath("data/shops/" + files[i], _root.preloaders.shops_strarrs[i]);
        }
        _root.preloaders.shops_list_loaded = true;
        // 只给本次 XML 实例签收，所有二级 GetFileByPath 已在上面登记。
        if (success === true && this.lastChild != null) this.__bootChildrenIssued = true;
    };

    this.shops_jsons_list.load("data/shops/list.xml");
})

_root.loaders.push(function ()
{
    if (_root.__boot.shopCatalogFailed == true
            || _root.preloaders.shops_list_loaded != true)
    {
        _root.__boot.shopCatalogReady = false;
        _root.__boot.shopCatalogFailed = true;
        return;
    }

    this.shops_srcs = [];
    this.shops = {};
    this.shopLayouts = {};
    this.shopIdsSeen = {};
    this.json_parser = new LiteJSON();

    var expectedCount:Number = Number(_root.preloaders.shops_expected_file_count);
    if (isNaN(expectedCount) || expectedCount < 1 || Math.floor(expectedCount) != expectedCount
            || _root.preloaders.shops_strarrs.length != expectedCount)
    {
        _root.__boot.shopCatalogReady = false;
        _root.__boot.shopCatalogFailed = true;
        return;
    }
    for (var i = 0; i < _root.preloaders.shops_strarrs.length; i++)
    {
        var chunks:Array = _root.preloaders.shops_strarrs[i];
        if (!(chunks instanceof Array) || chunks.length != 1
                || typeof chunks[0] != "string" || chunks[0].length == 0)
        {
            _root.__boot.shopCatalogReady = false;
            _root.__boot.shopCatalogFailed = true;
            return;
        }
        this.shops_srcs.push(chunks[0]);
    }

    for (var i = 0; i < this.shops_srcs.length; i++)
    {
        try
        {
            this.parsedshop = this.json_parser.parse(this.shops_srcs[i]);
        }
        catch (error)
        {
            _root.__boot.shopCatalogReady = false;
            _root.__boot.shopCatalogFailed = true;
            return;
        }
        if (this.parsedshop == null || typeof this.parsedshop != "object"
                || this.parsedshop instanceof Array)
        {
            _root.__boot.shopCatalogReady = false;
            _root.__boot.shopCatalogFailed = true;
            return;
        }
        var parsedShopEntryCount:Number = 0;
        // 只允许完全没有 schema 的历史对象进入 legacy 分支。任何显式 schema
        // 都必须是完整 npc-shop.v2；缺 shopId、非对象 catalog 或重复 identity 一律
        // fail closed，不能把 schema/title/catalog 元数据误当成三个旧商店。
        if (this.parsedshop.schema !== undefined)
        {
            if (typeof this.parsedshop.schema != "string"
                    || this.parsedshop.schema !== "npc-shop.v2"
                    || typeof this.parsedshop.shopId != "string"
                    || this.parsedshop.shopId.length < 1)
            {
                _root.__boot.shopCatalogReady = false;
                _root.__boot.shopCatalogFailed = true;
                return;
            }
            var shopId:String = this.parsedshop.shopId;
            var shopCatalog:Object = this.parsedshop.catalog;
            if (shopCatalog == null || typeof shopCatalog != "object"
                    || shopCatalog instanceof Array)
            {
                _root.__boot.shopCatalogReady = false;
                _root.__boot.shopCatalogFailed = true;
                return;
            }
            var shopIdentityKey:String = "$" + shopId;
            // 显式 v2 单店允许 catalog:{}：这是保留 NPC identity、停用其交易目录的
            // authored 状态。unknown/missing schema、非对象 catalog 与重复 identity 仍在
            // 上下分支 fail closed；S9 另行要求全局 shops identity 集合非空。
            if (this.shopIdsSeen[shopIdentityKey] === true)
            {
                _root.__boot.shopCatalogReady = false;
                _root.__boot.shopCatalogFailed = true;
                return;
            }
            this.shopIdsSeen[shopIdentityKey] = true;
            this.shops[shopId] = shopCatalog;
            this.shopLayouts[shopId] = {
                title:this.parsedshop.title == undefined ? shopId : String(this.parsedshop.title),
                defaultSection:this.parsedshop.defaultSection == undefined ? "" : String(this.parsedshop.defaultSection),
                sections:this.parsedshop.sections instanceof Array ? this.parsedshop.sections : []
            };
            parsedShopEntryCount = 1;
        }
        else
        {
            for (var key in this.parsedshop)
            {
                var legacyShopId:String = String(key);
                var legacyCatalog:Object = this.parsedshop[key];
                var legacyIdentityKey:String = "$" + legacyShopId;
                var legacyCatalogEntryCount:Number = 0;
                if (legacyCatalog != null && typeof legacyCatalog == "object"
                        && !(legacyCatalog instanceof Array))
                {
                    for (var legacyCatalogKey in legacyCatalog) legacyCatalogEntryCount++;
                }
                if (legacyShopId.length < 1 || legacyCatalogEntryCount < 1
                        || this.shopIdsSeen[legacyIdentityKey] === true)
                {
                    _root.__boot.shopCatalogReady = false;
                    _root.__boot.shopCatalogFailed = true;
                    return;
                }
                this.shopIdsSeen[legacyIdentityKey] = true;
                this.shops[legacyShopId] = legacyCatalog;
                parsedShopEntryCount++;
            }
        }
        if (parsedShopEntryCount < 1)
        {
            _root.__boot.shopCatalogReady = false;
            _root.__boot.shopCatalogFailed = true;
            return;
        }
    }

    if (_root.__boot.shopCatalogFailed == true) return;
    _root.shops = this.shops;
    _root.shopLayouts = this.shopLayouts;
    _root.__boot.shopCatalogReady = true;
});

// ============================================================
// NPC 金币商店 Web Panel 权威服务
// ============================================================
// 目录仍以 data/shops/*.json → _root.shops 为唯一来源；Web 只提交 shopId、目录位置与
// 数量。价格、情报门槛、口才倍率、真实落点、出售收益和批售计划全部在 AS2 重算。
_root.UI系统 = _root.UI系统 || {};
_root.UI系统.NPC商店WebView = _root.UI系统.NPC商店WebView || {};
_root.UI系统.NPC商店WebView.json = new LiteJSON();
_root.UI系统.NPC商店WebView.busy = false;
_root.UI系统.NPC商店WebView.sessionSeq = 0;
_root.UI系统.NPC商店WebView.leaseSeq = 0;
_root.UI系统.NPC商店WebView.collectionLeases = {};
_root.UI系统.NPC商店WebView.collectionLeaseIds = {};
_root.UI系统.NPC商店WebView.batchSeq = 0;
_root.UI系统.NPC商店WebView.batchPlan = null;
_root.UI系统.NPC商店WebView.tradeSeq = 0;
_root.UI系统.NPC商店WebView.tradePlan = null;
_root.UI系统.NPC商店WebView.activeShopId = "";
_root.UI系统.NPC商店WebView.collectionQuarantineSignature = "0:0";

// 兼容仍只持有目录对象的旧 Flash 入口。地图 NPC 初始化会把
// _root.shops[shopId] 的对象引用直接挂到 NPC.物品栏，因此可以用引用反查，
// 无需按目录内容猜测或在 Web/C# 复制商店数据。
_root.UI系统.NPC商店WebView.resolveShopIdByCatalog = function(catalog:Object):String {
    if (catalog == undefined || _root.shops == undefined) return "";
    for (var shopId in _root.shops) {
        if (_root.shops[shopId] === catalog) return String(shopId);
    }
    return "";
};

_root.UI系统.NPC商店WebView.fail = function(errorCode:String):Object {
    return {success:false, error:errorCode};
};

_root.UI系统.NPC商店WebView.log = function(message:String):Void {
    if (_root.server != undefined && _root.server.sendServerMessage != undefined) {
        _root.server.sendServerMessage("[NpcShopWV] " + message);
    }
};

_root.UI系统.NPC商店WebView.sendResponse = function(response:Object, bulkPreview:Boolean):Boolean {
    if (_root.server == undefined || _root.server.sendSocketMessage == undefined) return false;
    // 商城 WebView 的 LiteJSON 出口已在生产链长期使用；NPC 商店复用它，避免维护第二个
    // 运行时序列化实例。初始化顺序异常时才回退本服务自有实例。
    var serializer:Object = _root.UI系统.商城WebView == undefined
        ? this.json : _root.UI系统.商城WebView.json;
    if (serializer == undefined || serializer.stringifySafe == undefined) return false;
    var payload:String = bulkPreview === true && typeof serializer.stringifySafePreview == "function"
        ? serializer.stringifySafePreview(response) : serializer.stringifySafe(response);
    if (payload == undefined || payload == "") {
        if (_root.server.sendServerMessage != undefined) {
            _root.server.sendServerMessage("[NpcShopWV] response stringify failed");
        }
        return false;
    }
    return _root.server.sendSocketMessage(payload);
};

_root.UI系统.NPC商店WebView.isWholeNumber = function(value):Boolean {
    var numberValue:Number = Number(value);
    return !isNaN(numberValue) && numberValue != Infinity && numberValue != -Infinity
        && numberValue >= 0 && Math.floor(numberValue) == numberValue;
};

_root.UI系统.NPC商店WebView.projectLegacyIdentityField = function(value, itemName:String):String {
    if (value === itemName || typeof value != "string") return itemName;
    var projected:String = String(value);
    var start:Number = 0;
    var end:Number = projected.length - 1;
    while (start <= end && this.isLegacyIdentityWhitespace(projected.charCodeAt(start))) start++;
    while (end >= start && this.isLegacyIdentityWhitespace(projected.charCodeAt(end))) end--;
    if (start > end || projected.substring(start, end + 1).toLowerCase() == "undefined") return itemName;
    return projected;
};

_root.UI系统.NPC商店WebView.isLegacyIdentityWhitespace = function(code:Number):Boolean {
    return code <= 32 || code == 160;
};

_root.UI系统.NPC商店WebView.beginCollectionSnapshot = function(shopId:String):Void {
    // 交易计划是一次性的，显式重同步后必须重新预览；资源 lease 则只在切换商店或资源变化时轮换。
    this.batchPlan = null;
    this.tradePlan = null;
    if (this.activeShopId == shopId && this.sessionNonce != undefined && this.sessionNonce != ""
            && org.flashNight.arki.item.NpcShopAccessService.isContextCurrent(this.accessContext)
            && String(this.sessionAccessKey || "") === String(this.requestAccessKey || "")) return;
    this.accessContext = org.flashNight.arki.item.NpcShopAccessService.captureContext();
    this.sessionAccessKey = String(this.requestAccessKey || "");
    this.sessionSeq++;
    this.leaseSeq = 0;
    this.sessionNonce = "npc" + getTimer() + "." + this.sessionSeq;
    this.activeShopId = shopId;
    this.collectionLeases = {};
    this.collectionLeaseIds = {};
};

_root.UI系统.NPC商店WebView.issueCollectionLease = function(viewId:String, key:String, count:Number):String {
    var viewIds:Object = this.collectionLeaseIds[viewId];
    if (viewIds == undefined) {
        viewIds = {};
        this.collectionLeaseIds[viewId] = viewIds;
    }
    var identity:String = "$" + key;
    var existingToken:String = viewIds[identity] == undefined ? "" : String(viewIds[identity]);
    var existing:Object = existingToken == "" ? null : this.collectionLeases[existingToken];
    if (existing != null && existing.shopId == this.activeShopId
            && existing.viewId == viewId && existing.key == key && Number(existing.count) == Number(count)) {
        return existingToken;
    }
    if (existingToken != "") delete this.collectionLeases[existingToken];
    this.leaseSeq++;
    var token:String = this.sessionNonce + ".c" + this.leaseSeq;
    viewIds[identity] = token;
    this.collectionLeases[token] = {shopId:this.activeShopId, viewId:viewId, key:key, count:Number(count)};
    return token;
};

_root.UI系统.NPC商店WebView.pruneCollectionLeases = function(viewId:String, seen:Object):Void {
    var viewIds:Object = this.collectionLeaseIds[viewId];
    if (viewIds == undefined) return;
    for (var identity:String in viewIds) {
        if (seen[identity] === true) continue;
        delete this.collectionLeases[String(viewIds[identity])];
        delete viewIds[identity];
    }
};

_root.UI系统.NPC商店WebView.getBuyRatePermille = function():Number {
    var ratePermille:Number = 1000;
    if (_root.主角被动技能 != undefined && _root.主角被动技能.口才 != undefined
            && _root.主角被动技能.口才.启用) {
        var level:Number = Number(_root.主角被动技能.口才.等级);
        var discountPermille:Number =
            org.flashNight.gesh.number.NumberUtil.multiplySafeNonNegativeIntegers(level, 30);
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(discountPermille)) return NaN;
        ratePermille = org.flashNight.gesh.number.NumberUtil.subtractSafeIntegers(
            1000, discountPermille);
    }
    return org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(ratePermille)
        ? ratePermille : NaN;
};

_root.UI系统.NPC商店WebView.resolveSaleEntry = function(shopId:String, catalogIndex:Number):Object {
    var shop:Object = _root.shops == undefined ? null : _root.shops[shopId];
    if (shop == null) return null;
    var entry = shop[String(catalogIndex)];
    if (entry == undefined) entry = shop[catalogIndex];
    if (entry == undefined) return null;
    var itemName:String = typeof entry == "string" ? String(entry) : String(entry.name);
    if (!org.flashNight.arki.item.ItemUtil.isItem(itemName)) return null;
    return {raw:entry, itemName:itemName};
};

_root.UI系统.NPC商店WebView.getPurchaseLimit = function(resolved:Object):Number {
    var equipment:Boolean = org.flashNight.arki.item.ItemUtil.isEquipment(resolved.itemName);
    var bagCapacity:Number = _root.物品栏 == undefined || _root.物品栏.背包 == undefined
        ? 50 : Number(_root.物品栏.背包.capacity);
    if (isNaN(bagCapacity) || bagCapacity < 1) bagCapacity = 50;
    var technicalLimit:Number = equipment ? Math.floor(bagCapacity) : 999999;
    var raw:Object = resolved.raw;
    if (typeof raw != "string" && raw.purchaseLimit != undefined) {
        var configured:Number = Number(raw.purchaseLimit);
        if (!isNaN(configured) && Math.floor(configured) == configured && configured >= 1) {
            technicalLimit = Math.min(technicalLimit, configured);
        }
    }
    if (org.flashNight.arki.item.ItemUtil.isInformation(resolved.itemName)) {
        technicalLimit = Math.min(technicalLimit,
            org.flashNight.arki.item.ItemUtil.getInformationRemaining(resolved.itemName));
    }
    return Math.max(0, technicalLimit);
};

_root.UI系统.NPC商店WebView.buildCatalog = function(
        shopId:String, buyRatePermille:Number):Array {
    var result:Array = [];
    var shop:Object = _root.shops == undefined ? null : _root.shops[shopId];
    if (shop == null) return result;
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(buyRatePermille)) return null;
    var procurementIndex:Object = org.flashNight.arki.item.ProcurementPlanService.buildDemandIndex();
    var keys:Array = [];
    for (var key in shop) {
        var index:Number = Number(key);
        if (!isNaN(index) && Math.floor(index) == index && index >= 0) keys.push(index);
    }
    keys.sort(Array.NUMERIC);
    for (var i:Number = 0; i < keys.length; i++) {
        var resolved:Object = this.resolveSaleEntry(shopId, keys[i]);
        if (resolved == null) continue;
        var raw:Object = resolved.raw;
        var itemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(resolved.itemName);
        if (itemData == null) continue;
        var requiredInfo:String = typeof raw == "string" || raw.requiredInfo == undefined
            ? "" : String(raw.requiredInfo);
        var locked:Boolean = requiredInfo != ""
            && (_root.收集品栏 == undefined || _root.收集品栏.情报 == undefined
                || _root.收集品栏.情报.getValue(requiredInfo) <= 0);
        var basePrice:Number = Number(itemData.price);
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(basePrice)) return null;
        var unitPrice:Number = org.flashNight.gesh.number.NumberUtil.floorPermille(
            basePrice, buyRatePermille);
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(unitPrice)) return null;
        var catalogItem:Object = {
            catalogIndex:keys[i],
            itemName:resolved.itemName,
            displayName:this.projectLegacyIdentityField(itemData.displayname, resolved.itemName),
            icon:this.projectLegacyIdentityField(itemData.icon, resolved.itemName),
            majorType:String(itemData.type || ""),
            use:String(itemData.use || ""),
            actionType:String(itemData.actiontype || ""),
            weaponType:String(itemData.weapontype || ""),
            setId:String(itemData.setId || ""),
            setName:String(itemData.setName || ""),
            setOrder:Number(itemData.setOrder || 0),
            basePrice:basePrice,
            unitPrice:unitPrice,
            maxQuantity:this.getPurchaseLimit(resolved),
            requiredInfo:requiredInfo,
            locked:locked
        };
        var balanceSummary:Object = org.flashNight.arki.item.InventoryPanelService.buildBalanceSummary(
            itemData,
            org.flashNight.arki.item.ItemUtil.getRawBalanceData(resolved.itemName),
            "data"
        );
        if (balanceSummary != null) catalogItem.balanceSummary = balanceSummary;
        var procurement:Object = procurementIndex.byItem[resolved.itemName];
        if (procurement != undefined) catalogItem.procurement = procurement;
        result.push(catalogItem);
    }
    return result;
};

_root.UI系统.NPC商店WebView.buildLayout = function(shopId:String):Object {
    var raw:Object = _root.shopLayouts == undefined ? null : _root.shopLayouts[shopId];
    var result:Object = {title:shopId, defaultSection:"", sections:[]};
    if (raw == null) return result;
    if (raw.title != undefined && String(raw.title) != "") result.title = String(raw.title);
    if (raw.defaultSection != undefined) result.defaultSection = String(raw.defaultSection);
    var sections:Array = raw.sections instanceof Array ? raw.sections : [];
    for (var i:Number = 0; i < sections.length; i++) {
        var section:Object = sections[i];
        if (section == null || section.entries == undefined || !(section.entries instanceof Array)) continue;
        var entries:Array = [];
        for (var j:Number = 0; j < section.entries.length; j++) {
            var index:Number = Number(section.entries[j]);
            if (!isNaN(index) && Math.floor(index) == index && index >= 0) entries.push(index);
        }
        result.sections.push({
            id:String(section.id || ""),
            label:String(section.label || section.id || ""),
            kind:String(section.kind || ""),
            entries:entries
        });
    }
    return result;
};

_root.UI系统.NPC商店WebView.buildCollectionView = function(viewId:String, collection:Object):Object {
    var slots:Array = [];
    var seen:Object = {};
    var values:Object = collection == undefined ? {} : collection.getItems();
    var names:Array = [];
    for (var name in values) {
        var rawQuantity = values[name];
        var projectedQuantity:Number = Number(rawQuantity);
        if (typeof rawQuantity == "number" && !isNaN(projectedQuantity)
                && isFinite(projectedQuantity) && projectedQuantity > 0
                && Math.floor(projectedQuantity) == projectedQuantity
                && projectedQuantity <= 9007199254740991) names.push(String(name));
    }
    names.sort();
    for (var i:Number = 0; i < names.length; i++) {
        var itemName:String = names[i];
        var quantity:Number = Number(values[itemName]);
        var itemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(itemName);
        if (itemData == null) continue;
        seen["$" + itemName] = true;
        slots.push({
            physicalSlot:i,
            collectionKey:itemName,
            occupied:true,
            slotLease:this.issueCollectionLease(viewId, itemName, quantity),
            item:{
                itemKind:"stack",
                name:itemName,
                displayName:this.projectLegacyIdentityField(itemData.displayname, itemName),
                icon:this.projectLegacyIdentityField(itemData.icon, itemName),
                majorType:String(itemData.type || "收集品"),
                use:String(itemData.use || ""),
                quantity:quantity,
                enhancementLevel:0,
                rarity:String(itemData.rarity || itemData.品质 || "")
            }
        });
    }
    this.pruneCollectionLeases(viewId, seen);
    return {
        containerId:viewId == "material" ? "材料" : "情报",
        capacity:slots.length,
        accessibleCapacity:slots.length,
        viewCapacity:slots.length,
        offset:0,
        limit:slots.length,
        filterKey:"all",
        slots:slots
    };
};

_root.UI系统.NPC商店WebView.getCollectionQuarantineCount = function(collection:Object):Number {
    if (collection == undefined) return 0;
    var count:Number = collection.getQuarantinedEntryCount == undefined
        ? 0 : Number(collection.getQuarantinedEntryCount());
    if (isNaN(count) || !isFinite(count) || count < 0 || Math.floor(count) != count) count = 0;
    // getItems() 正常只含合法活跃值；仍扫描一次，统计绕过 collection API 的直接污染。
    // 只输出总数，绝不输出键名或原值。
    var values:Object = collection.getItems == undefined ? {} : collection.getItems();
    for (var key in values) {
        var rawValue = values[key];
        var value:Number = Number(rawValue);
        if (Number(rawValue) > 0 && (typeof rawValue != "number"
                || isNaN(value) || !isFinite(value) || Math.floor(value) != value
                || value > 9007199254740991)) count++;
    }
    return count;
};

_root.UI系统.NPC商店WebView.logCollectionQuarantineState = function():Void {
    var materialCount:Number = this.getCollectionQuarantineCount(_root.收集品栏.材料);
    var intelligenceCount:Number = this.getCollectionQuarantineCount(_root.收集品栏.情报);
    var signature:String = materialCount + ":" + intelligenceCount;
    if (signature == this.collectionQuarantineSignature) return;
    this.collectionQuarantineSignature = signature;
    this.log("diagnostic event=collection_quarantine_state materialCount="
        + materialCount + " intelligenceCount=" + intelligenceCount);
};

_root.UI系统.NPC商店WebView.buildState = function(shopId:String):Object {
    // 背包只由 inventory-domain 投影；NPC 域不再嵌套第二份背包快照与 lease 生命周期。
    this.beginCollectionSnapshot(shopId);
    this.logCollectionQuarantineState();
    var balance:Number = Number(_root.金钱);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(balance)) {
        return this.fail("invalid_price");
    }
    var buyRatePermille:Number = this.getBuyRatePermille();
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(buyRatePermille)) {
        return this.fail("invalid_price");
    }
    var catalog:Array = this.buildCatalog(shopId, buyRatePermille);
    if (catalog == null) return this.fail("invalid_price");
    var materialView:Object = this.buildCollectionView("material", _root.收集品栏.材料);
    var intelligenceView:Object = this.buildCollectionView("intelligence", _root.收集品栏.情报);
    return {
        success:true,
        v:1,
        shopId:shopId,
        balance:balance,
        buyRatePermille:buyRatePermille,
        catalog:catalog,
        layout:this.buildLayout(shopId),
        views:{
            material:materialView,
            intelligence:intelligenceView
        }
    };
};

// 资产提交后的快照只是响应投影。它失败时仍返回成功 finality，要求 Web 主动刷新；
// 绝不能把已经完成的买卖伪装成失败并诱发同一请求重放。
_root.UI系统.NPC商店WebView.buildPostCommitState = function(
        shopId:String, operation:String):Object {
    try {
        var state:Object = this.buildState(shopId);
        if (state != null && state.success === true) {
            state.operation = operation;
            return state;
        }
        trace("[NpcShop] post-commit state unavailable operation=" + operation);
    } catch (postCommitStateError) {
        trace("[NpcShop] post-commit state failed operation=" + operation
            + " error=" + postCommitStateError);
    }
    return {success:true, v:1, operation:operation,
        shopId:shopId, refreshDeferred:true};
};

_root.UI系统.NPC商店WebView.executeSnapshot = function(params:Object):Object {
    var shopId:String = params == undefined ? "" : String(params.shopId);
    if (shopId == "" || _root.shops == undefined || _root.shops[shopId] == undefined) return this.fail("shop_not_found");
    return this.buildState(shopId);
};

_root.UI系统.NPC商店WebView.executeTooltip = function(params:Object):Object {
    if (params != undefined && params.source != undefined
            && String(params.source.containerId) == "背包") {
        return org.flashNight.arki.item.InventoryPanelService.execute("tooltip", {v:1, source:params.source});
    }
    var itemName:String = params == undefined ? "" : String(params.itemName || "");
    if (!org.flashNight.arki.item.ItemUtil.isItem(itemName)) return this.fail("item_not_found");
    var tt:Object = _root.Web物品注释HTML(itemName);
    if (tt == null) return this.fail("tooltip_failed");
    return {
        success:true,
        v:1,
        itemName:itemName,
        displayname:this.projectLegacyIdentityField(tt.displayname, itemName),
        // wire 由 sendResponse 的 stringifySafe 统一转义；保留原始 htmlText 双引号属性。
        descHTML:String(tt.descHTML || ""),
        introHTML:String(tt.introHTML || ""),
        tooltipInput:tt.tooltipInput
    };
};

_root.UI系统.NPC商店WebView.executeBuy = function(params:Object):Object {
    var shopId:String = params == undefined ? "" : String(params.shopId);
    if (shopId == "" || _root.shops == undefined || _root.shops[shopId] == undefined) return this.fail("shop_not_found");
    if (shopId != this.activeShopId) return this.fail("stale_state");
    if (!this.isWholeNumber(params.catalogIndex) || !this.isWholeNumber(params.quantity)
            || Number(params.quantity) <= 0) return this.fail("invalid_payload");
    var resolved:Object = this.resolveSaleEntry(shopId, Number(params.catalogIndex));
    if (resolved == null) return this.fail("item_not_found");
    var itemName:String = resolved.itemName;
    var itemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(itemName);
    if (itemName === "金币") return this.fail("domain_rejected");
    var quantity:Number = Number(params.quantity);
    // legacy buy 保持原版“一次一件装备”；npc-shop.v2 purchaseLimit 只作用于
    // 新 tradePreview/tradeCommit 协议，后者会把复数装备展开为独立实例。
    var maxQuantity:Number = org.flashNight.arki.item.ItemUtil.isEquipment(itemName)
        ? 1 : this.getPurchaseLimit(resolved);
    if (quantity > maxQuantity) return this.fail("invalid_quantity");
    var requiredInfo:String = typeof resolved.raw == "string" || resolved.raw.requiredInfo == undefined
        ? "" : String(resolved.raw.requiredInfo);
    if (requiredInfo != "" && _root.收集品栏.情报.getValue(requiredInfo) <= 0) return this.fail("locked");
    var basePrice:Number = Number(itemData.price);
    var baseAmount:Number = org.flashNight.gesh.number.NumberUtil.multiplySafeNonNegativeIntegers(
        basePrice, quantity);
    var total:Number = org.flashNight.gesh.number.NumberUtil.floorPermille(
        baseAmount, this.getBuyRatePermille());
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(total)) {
        return this.fail("invalid_price");
    }
    var balance:Number = Number(_root.金钱);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(balance)) {
        return this.fail("invalid_price");
    }
    if (total > balance) return this.fail("insufficient_money");
    var projectedBalance:Number = org.flashNight.gesh.number.NumberUtil.subtractSafeIntegers(
        balance, total);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(projectedBalance)) {
        return this.fail("invalid_price");
    }
    var buyCheck:Object = org.flashNight.arki.item.ItemUtil.summarizeShopAcquire([{name:itemName, value:quantity}], null);
    if (!buyCheck.enough) return this.fail(buyCheck.invalid ? "domain_rejected" : buyCheck.error);
    var destination:String = String(buyCheck.names["$" + itemName].destination);
    var assetContext:Object = {
        source:"npc_shop_purchase", reason:"legacy_buy", mergeScope:"operation"
    };
    var buyAssetSnapshot:Object =
        org.flashNight.arki.item.ItemUtil.capturePlayerAssetSnapshot();
    var assetTransaction:Object =
        org.flashNight.arki.item.PlayerAssetTransaction.begin(assetContext);
    try {
        // 入包与扣款共享存档权威；缺少存档系统时首写前失败。
        org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(
            _root.存档系统);
        if (!org.flashNight.arki.item.ItemUtil.singleAcquire(itemName, quantity, assetContext)) {
            var rejectedBuyRestored:Boolean = org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                buyAssetSnapshot);
            org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(assetTransaction, !rejectedBuyRestored);
            if (!rejectedBuyRestored) return this.fail("internal_error");
            return this.fail(destination == "intelligence" ? "destination_full" : "inventory_full");
        }
        var moneyBeforeBuy:Number = balance;
        try {
            _root.金钱 = projectedBalance;
        } finally {
            var committedBuyLoss:Number = moneyBeforeBuy - Number(_root.金钱);
            if (committedBuyLoss > total) committedBuyLoss = total;
            if (committedBuyLoss > 0 && !isNaN(committedBuyLoss)) {
                org.flashNight.arki.item.PlayerAssetTransaction.recordEffect(
                    "loss", "money", "金钱", committedBuyLoss, assetContext);
            }
        }
        org.flashNight.arki.item.PlayerAssetTransaction.commit(assetTransaction);
    } catch (buyAssetError) {
        var buyRestored:Boolean =
            org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                buyAssetSnapshot);
        org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
            assetTransaction, !buyRestored);
        throw buyAssetError;
    }
    try {
        if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
            org.flashNight.arki.achievement.AchievementMetrics.record("购买物品次数", 1);
            org.flashNight.arki.achievement.AchievementMetrics.record("购买花费金币", total);
        }
    } catch (buyMetricError) {
        trace("[NpcShop] post-commit buy metric failed: " + buyMetricError);
    }
    try {
        if (_root.soundEffectManager != undefined) {
            _root.soundEffectManager.playSound("收银机.mp3");
        }
    } catch (buySoundError) {
        trace("[NpcShop] post-commit buy sound failed: " + buySoundError);
    }
    var state:Object = this.buildPostCommitState(shopId, "buy");
    state.destinationView = destination;
    state.itemName = itemName;
    state.quantity = quantity;
    state.total = total;
    return state;
};

_root.UI系统.NPC商店WebView.validateCollectionSource = function(source:Object):Object {
    if (source == undefined || String(source.viewId) != "material") return this.fail("sell_forbidden");
    var token:String = String(source.expectedLease || "");
    var lease:Object = this.collectionLeases[token];
    var key:String = String(source.key || "");
    if (lease == undefined || lease.shopId != this.activeShopId
            || lease.viewId != "material" || lease.key != key) return this.fail("stale_state");
    var count:Number = Number(_root.收集品栏.材料.getValue(key));
    if (count != Number(lease.count)) return this.fail("stale_state");
    return {success:true, collection:_root.收集品栏.材料, key:key, count:count};
};

_root.UI系统.NPC商店WebView.executeBatchPreview = function(params:Object):Object {
    if (this.activeShopId == "" || _root.shops == undefined || _root.shops[this.activeShopId] == undefined) return this.fail("stale_state");
    var names:Array = params == undefined ? null : params.itemNames;
    if (!(names instanceof Array) || names.length < 1 || names.length > 5) return this.fail("invalid_payload");
    var unique:Object = {};
    var summary:Array = [];
    var entries:Array = [];
    var skipped:Number = 0;
    var totalQuantity:Number = 0;
    var totalMoney:Number = 0;
    var balance:Number = Number(_root.金钱);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(balance)) {
        return this.fail("invalid_price");
    }
    var bag:Object = _root.物品栏.背包;
    for (var i:Number = 0; i < names.length; i++) {
        var itemName:String = String(names[i]);
        if (itemName == "" || unique[itemName] == true) return this.fail("invalid_payload");
        unique[itemName] = true;
        var nameQuantity:Number = 0;
        var nameMoney:Number = 0;
        for (var slot:Number = 0; slot < bag.capacity; slot++) {
            var item:Object = bag.getItem(String(slot));
            if (item == null || String(item.name) != itemName) continue;
            if (!_root.物品UI函数.是否普通物品(item)) {
                skipped++;
                continue;
            }
            var quantity:Number = typeof item.value == "number" ? Number(item.value) : 1;
            var price:Object = _root.物品UI函数.计算售卖总价(item, quantity);
            var money:Number = Number(price.总价);
            if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(quantity)
                    || !org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(money)) {
                return this.fail("invalid_price");
            }
            entries.push({kind:"bag", collection:bag, slot:slot, key:String(slot), ref:item,
                itemName:itemName, oldCount:quantity, quantity:quantity, money:money, full:true, plainOnly:true,
                equipmentValue:typeof item.value == "object" ? org.flashNight.gesh.object.PersistedSnapshot.cloneData(item.value) : null});
            nameQuantity = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
                nameQuantity, quantity);
            nameMoney = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
                nameMoney, money);
            if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(nameQuantity)
                    || !org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(nameMoney)) {
                return this.fail("invalid_price");
            }
        }
        if (nameQuantity > 0) {
            var data:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(itemName);
            summary.push({itemName:itemName,
                displayName:this.projectLegacyIdentityField(
                    data == null ? undefined : data.displayname, itemName),
                icon:this.projectLegacyIdentityField(
                    data == null ? undefined : data.icon, itemName),
                quantity:nameQuantity, money:nameMoney});
            totalQuantity = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
                totalQuantity, nameQuantity);
            totalMoney = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
                totalMoney, nameMoney);
            if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(totalQuantity)
                    || !org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(totalMoney)) {
                return this.fail("invalid_price");
            }
        }
    }
    if (entries.length == 0) return this.fail("nothing_to_sell");
    this.batchSeq++;
    var token:String = "npcbatch" + getTimer() + "." + this.batchSeq;
    this.batchPlan = {token:token, entries:entries, totalMoney:totalMoney,
        totalQuantity:totalQuantity, balance:balance};
    return {success:true, v:1, batchToken:token, balance:balance,
        summary:summary, totalQuantity:totalQuantity, totalMoney:totalMoney, skipped:skipped};
};

// 新旧出售均在每一笔同步通知前核对冻结身份，结算前再读回整组。
_root.UI系统.NPC商店WebView.tradeSaleMatches = function(sale:Object, expectedCount:Number):Boolean {
    if (sale.kind == "material") {
        if (sale.collection !== _root.收集品栏.材料 || sale.key != sale.itemName) return false;
        // 持久化隔离值在 getValue 上投影为 0，不能误认成已售空。
        if (expectedCount == 0 && sale.collection.getQuarantinedEntryCount() > 0) {
            var contents:Object = sale.collection.toObject();
            if (Object.prototype.hasOwnProperty.call(contents, sale.key)) return false;
        }
        return sale.collection.getValue(sale.key) === expectedCount;
    }
    if (sale.collection !== _root.物品栏.背包) return false;
    var item:Object = sale.collection.getItem(sale.key);
    if (expectedCount == 0) return item == null;
    if (item == null || item !== sale.ref || item.name !== sale.itemName
            || (sale.plainOnly && !_root.物品UI函数.是否普通物品(item))) return false;
    if (sale.equipmentValue != null) {
        return expectedCount == 1 && org.flashNight.gesh.object.PersistedSnapshot.sameData(item.value, sale.equipmentValue);
    }
    return item.value === expectedCount;
};

_root.UI系统.NPC商店WebView.applyTradeSales = function(sales:Array, context:Object):Void {
    for (var i:Number = 0; i < sales.length; i++) {
        var sale:Object = sales[i];
        if (!this.tradeSaleMatches(sale, sale.oldCount)) throw "trade_sale_changed";
        try {
            if (sale.full) sale.collection.remove(sale.key);
            else sale.collection.addValue(sale.key, -sale.quantity);
        } finally {
            // 此处记录可以观察的损失。某项抛错时，能否发布由外层精确恢复决定。
            var afterCount:Number;
            if (sale.kind == "material") afterCount = Number(sale.collection.getValue(sale.key));
            else {
                var after:Object = sale.collection.getItem(sale.key);
                afterCount = after !== sale.ref ? 0
                    : (sale.equipmentValue != null ? 1 : Number(after.value));
            }
            var actualLoss:Number = Number(sale.oldCount) - afterCount;
            var observed:Number = Math.min(actualLoss, Number(sale.quantity));
            if (observed > 0) {
                var effectContext:Object = context;
                if (sale.equipmentValue != null && sale.equipmentValue.tier != undefined) {
                    effectContext = {source:context.source, reason:context.reason, mergeScope:context.mergeScope,
                        tier:String(sale.equipmentValue.tier)};
                }
                org.flashNight.arki.item.PlayerAssetTransaction.recordEffect("loss",
                    sale.kind == "material" ? "material" : (sale.equipmentValue != null ? "equip" : "item"),
                    sale.itemName, observed, effectContext);
            }
        }
        if (actualLoss !== sale.quantity || !this.tradeSaleMatches(sale, sale.oldCount - sale.quantity))
            throw "trade_sale_write_mismatch";
    }
    for (i = 0; i < sales.length; i++) {
        sale = sales[i];
        if (!this.tradeSaleMatches(sale, sale.oldCount - sale.quantity)) throw "trade_sale_postcondition";
    }
};

_root.UI系统.NPC商店WebView.executeBatchSell = function(params:Object):Object {
    var shopId:String = params == undefined ? "" : String(params.shopId);
    if (shopId == "" || _root.shops == undefined || _root.shops[shopId] == undefined) return this.fail("shop_not_found");
    if (shopId != this.activeShopId) return this.fail("stale_state");
    var plan:Object = this.batchPlan;
    if (plan == null || String(params.expectedBatchToken || "") != String(plan.token)) return this.fail("stale_state");
    var balance:Number = Number(_root.金钱);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(balance)
            || !org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(Number(plan.totalMoney))) {
        this.batchPlan = null;
        return this.fail("invalid_price");
    }
    if (balance != Number(plan.balance)) {
        this.batchPlan = null;
        return this.fail("stale_state");
    }
    var projectedBalance:Number = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
        balance, Number(plan.totalMoney));
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(projectedBalance)) {
        this.batchPlan = null;
        return this.fail("invalid_price");
    }
    var bag:Object = _root.物品栏.背包;
    for (var i:Number = 0; i < plan.entries.length; i++) {
        var entry:Object = plan.entries[i];
        if (!this.tradeSaleMatches(entry, entry.oldCount)) {
            this.batchPlan = null;
            return this.fail("stale_state");
        }
    }
    var assetContext:Object = {
        source:"npc_shop_sale", reason:"batch_sell", mergeScope:"operation"
    };
    var batchAssetSnapshot:Object =
        org.flashNight.arki.item.ItemUtil.capturePlayerAssetSnapshot();
    var assetTransaction:Object =
        org.flashNight.arki.item.PlayerAssetTransaction.begin(assetContext);
    try {
        // 从首个 remove 开始已可能在同步监听器抛错前完成写入。
        org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(
            _root.存档系统);
        this.applyTradeSales(plan.entries, assetContext);
        if (Number(_root.金钱) !== balance) throw "trade_balance_changed";
        var moneyBeforeBatchSale:Number = balance;
        try {
            _root.金钱 = projectedBalance;
        } finally {
            var committedBatchMoney:Number = Number(_root.金钱) - moneyBeforeBatchSale;
            if (committedBatchMoney > Number(plan.totalMoney)) {
                committedBatchMoney = Number(plan.totalMoney);
            }
            if (committedBatchMoney > 0 && !isNaN(committedBatchMoney)) {
                org.flashNight.arki.item.PlayerAssetTransaction.recordEffect(
                    "gain", "money", "金钱", committedBatchMoney, assetContext);
            }
        }
        org.flashNight.arki.item.PlayerAssetTransaction.commit(assetTransaction);
    } catch (batchSaleError) {
        // 批售是多资源领域操作；listener fault 时必须恢复出售前容器/余额，
        // 不能把“已删物品、未加金币”当成可接受的 partial finality。
        var batchRestored:Boolean =
            org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                batchAssetSnapshot);
        org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
            assetTransaction, !batchRestored);
        this.batchPlan = null;
        // ArrayInventory 已在通知前完成索引；保留无事件的兼容修复入口。
        // listener fault 时立即按权威 items 重建，不能把脏索引留给下一请求。
        try {
            if (bag != undefined && bag.rebuildIndexes != undefined) bag.rebuildIndexes();
        } catch (batchIndexRepairError) {
            this.log("batch sale index repair failed: " + String(batchIndexRepairError));
        }
        throw batchSaleError;
    }
    for (var j:Number = 0; j < plan.entries.length; j++) {
        var sellEntry:Object = plan.entries[j];
        try {
            org.flashNight.arki.item.InventoryPanelService.invalidateExternalSlot(
                "背包", Number(sellEntry.slot));
        } catch (batchInvalidateError) {
            // 失效通知只是已提交资产的观察投影；单个监听器不能阻断其余通知和回包。
            trace("[NpcShop] post-commit batch invalidation failed: "
                + batchInvalidateError);
        }
    }
    try {
        if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
            org.flashNight.arki.achievement.AchievementMetrics.record("出售次数", plan.entries.length);
            org.flashNight.arki.achievement.AchievementMetrics.record("出售所得金币", Number(plan.totalMoney));
        }
    } catch (batchSaleMetricError) {
        trace("[NpcShop] post-commit batch-sale metric failed: " + batchSaleMetricError);
    }
    try {
        if (_root.soundEffectManager != undefined) {
            _root.soundEffectManager.playSound("收银机.mp3");
        }
    } catch (batchSaleSoundError) {
        trace("[NpcShop] post-commit batch-sale sound failed: " + batchSaleSoundError);
    }
    this.batchPlan = null;
    var state:Object = this.buildPostCommitState(
        String(params.shopId), "batchSell");
    state.quantity = Number(plan.totalQuantity);
    state.total = Number(plan.totalMoney);
    return state;
};

_root.UI系统.NPC商店WebView.resolveTradePurchase = function(shopId:String, request:Object, batchBuyRate:Number):Object {
    if (request == undefined || !this.isWholeNumber(request.catalogIndex)
            || !this.isWholeNumber(request.quantity) || Number(request.quantity) <= 0) return this.fail("invalid_payload");
    var catalogIndex:Number = Number(request.catalogIndex);
    var quantity:Number = Number(request.quantity);
    var resolved:Object = this.resolveSaleEntry(shopId, catalogIndex);
    if (resolved == null) return this.fail("item_not_found");
    var itemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(resolved.itemName);
    if (itemData == null) return this.fail("item_not_found");
    // Gold is this shop's settlement currency. No catalog sells gold; refuse a
    // malformed listing before a preview token can authorize paying out and overwriting it.
    if (resolved.itemName === "金币") return this.fail("domain_rejected");
    var maxQuantity:Number = this.getPurchaseLimit(resolved);
    if (quantity > maxQuantity) return this.fail("invalid_quantity");
    var requiredInfo:String = typeof resolved.raw == "string" || resolved.raw.requiredInfo == undefined
        ? "" : String(resolved.raw.requiredInfo);
    if (requiredInfo != "" && _root.收集品栏.情报.getValue(requiredInfo) <= 0) return this.fail("locked");
    var basePrice:Number = Number(itemData.price);
    // The optional rate belongs to this synchronous, authority-built quote only.
    var buyRatePermille:Number = batchBuyRate === undefined ? this.getBuyRatePermille() : batchBuyRate;
    var unitPrice:Number = org.flashNight.gesh.number.NumberUtil.floorPermille(basePrice, buyRatePermille);
    var total:Number = unitPrice;
    if (quantity != 1) {
        var baseAmount:Number = org.flashNight.gesh.number.NumberUtil.multiplySafeNonNegativeIntegers(basePrice, quantity);
        total = org.flashNight.gesh.number.NumberUtil.floorPermille(baseAmount, buyRatePermille);
    }
    // floorPermille returns an exact nonnegative integer or NaN, including unsafe intermediate products.
    if (isNaN(unitPrice) || isNaN(total)) {
        return this.fail("invalid_price");
    }
    return {
        success:true,
        catalogIndex:catalogIndex,
        itemName:resolved.itemName,
        displayName:this.projectLegacyIdentityField(itemData.displayname, resolved.itemName),
        icon:this.projectLegacyIdentityField(itemData.icon, resolved.itemName),
        quantity:quantity,
        unitPrice:unitPrice,
        total:total,
        maxQuantity:maxQuantity, basePrice:basePrice, buyRatePermille:buyRatePermille,
        itemKind:org.flashNight.arki.item.ItemUtil.isEquipment(resolved.itemName) ? "equipment" : "stack"
    };
};

_root.UI系统.NPC商店WebView.resolveExactTradeSale = function(request:Object):Object {
    if (request == undefined || !this.isWholeNumber(request.quantity) || Number(request.quantity) <= 0) {
        return this.fail("invalid_payload");
    }
    var quantity:Number = Number(request.quantity);
    var source:Object = request.source;
    var item:Object;
    var itemName:String;
    var collection:Object;
    var key:String;
    var kind:String;
    var slot:Number = -1;
    var oldCount:Number;
    if (source != undefined && String(source.containerId) == "背包") {
        var bagCheck:Object = org.flashNight.arki.item.InventoryPanelService.validateExternalSaleRef(source);
        if (!bagCheck.success) return bagCheck;
        item = bagCheck.item;
        if (typeof item.value == "number") {
            oldCount = Number(item.value);
            if (quantity > oldCount) return this.fail("insufficient_quantity");
        } else {
            oldCount = 1;
            if (quantity != 1) return this.fail("invalid_quantity");
        }
        itemName = String(item.name);
        collection = bagCheck.inventory;
        key = String(bagCheck.slot);
        slot = Number(bagCheck.slot);
        kind = "bag";
    } else {
        var collectionCheck:Object = this.validateCollectionSource(source);
        if (!collectionCheck.success) return collectionCheck;
        oldCount = Number(collectionCheck.count);
        if (quantity > oldCount) return this.fail("insufficient_quantity");
        itemName = String(collectionCheck.key);
        item = {name:itemName, value:oldCount};
        collection = collectionCheck.collection;
        key = itemName;
        kind = "material";
    }
    var itemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(itemName);
    if (itemData == null) return this.fail("item_not_found");
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(quantity)) {
        return this.fail("invalid_price");
    }
    var priceInfo:Object = _root.物品UI函数.计算售卖总价(item, quantity);
    var money:Number = Number(priceInfo.总价);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(money)) {
        return this.fail("invalid_price");
    }
    var returnedMods:Array = [];
    if (kind == "bag" && typeof item.value == "object" && item.value.mods instanceof Array) {
        for (var modIndex:Number = 0; modIndex < item.value.mods.length; modIndex++) {
            returnedMods.push({name:String(item.value.mods[modIndex]), value:1});
        }
    }
    var display:String = this.projectLegacyIdentityField(itemData.displayname, itemName);
    return {
        success:true,
        identity:kind + ":" + key,
        kind:kind,
        collection:collection,
        key:key,
        slot:slot,
        ref:item,
        equipmentValue:kind == "bag" && typeof item.value == "object"
            ? org.flashNight.gesh.object.PersistedSnapshot.cloneData(item.value) : null,
        itemName:itemName,
        displayName:display,
        icon:itemData.icon === itemData.displayname ? display : this.projectLegacyIdentityField(itemData.icon, itemName),
        oldCount:oldCount,
        quantity:quantity,
        money:money,
        full:quantity >= oldCount,
        returnedMods:returnedMods
    };
};

_root.UI系统.NPC商店WebView.resolveTradeSale = function(request:Object):Object {
    var scope:String = request == undefined || request.scope == undefined ? "slot" : String(request.scope);
    if (scope == "slot") {
        var exact:Object = this.resolveExactTradeSale(request);
        if (!exact.success) return exact;
        return {
            success:true,
            scope:"slot",
            groupIdentity:exact.identity,
            requestIdentity:exact.identity,
            entries:[exact],
            itemName:exact.itemName,
            displayName:exact.displayName,
            icon:exact.icon,
            itemKind:org.flashNight.arki.item.ItemUtil.isEquipment(exact.itemName) ? "equipment" : "stack",
            quantity:exact.quantity,
            money:exact.money,
            matchedCount:1,
            eligibleCount:1,
            protectedCount:0
        };
    }
    if (scope != "same_name" || String(request.policy || "") != "plain_only") return this.fail("invalid_payload");
    var source:Object = request.source;
    if (source == undefined || String(source.containerId) != "背包") return this.fail("sell_forbidden");
    var seedCheck:Object = org.flashNight.arki.item.InventoryPanelService.validateExternalSaleRef(source, true);
    if (!seedCheck.success) return seedCheck;
    var seed:Object = seedCheck.item;
    var itemName:String = String(seed.name);
    var itemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(itemName);
    if (itemData == null) return this.fail("item_not_found");
    var bag:Object = _root.物品栏.背包;
    var entries:Array = [];
    var matched:Number = 0;
    var protectedCount:Number = 0;
    var totalQuantity:Number = 0;
    var totalMoney:Number = 0;
    for (var slot:Number = 0; slot < bag.capacity; slot++) {
        var current:Object = bag.getItem(String(slot));
        if (current == null || String(current.name) != itemName) continue;
        matched++;
        if (!_root.物品UI函数.是否普通物品(current)) {
            protectedCount++;
            continue;
        }
        var quantity:Number = typeof current.value == "number" ? Number(current.value) : 1;
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(quantity)) {
            return this.fail("invalid_price");
        }
        var priceInfo:Object = _root.物品UI函数.计算售卖总价(current, quantity);
        var money:Number = Number(priceInfo.总价);
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(money)) {
            return this.fail("invalid_price");
        }
        entries.push({
            success:true,
            identity:"bag:" + slot,
            kind:"bag",
            collection:bag,
            key:String(slot),
            slot:slot,
            ref:current,
            equipmentValue:typeof current.value == "object" ? org.flashNight.gesh.object.PersistedSnapshot.cloneData(current.value) : null,
            itemName:itemName,
            displayName:this.projectLegacyIdentityField(itemData.displayname, itemName),
            icon:this.projectLegacyIdentityField(itemData.icon, itemName),
            oldCount:quantity,
            quantity:quantity,
            money:money,
            full:true,
            plainOnly:true,
            returnedMods:[]
        });
        totalQuantity = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
            totalQuantity, quantity);
        totalMoney = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
            totalMoney, money);
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(totalQuantity)
                || !org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(totalMoney)) {
            return this.fail("invalid_price");
        }
    }
    if (entries.length == 0) return this.fail("nothing_to_sell");
    return {
        success:true,
        scope:"same_name",
        policy:"plain_only",
        groupIdentity:"same_name:" + itemName,
        requestIdentity:"bag:" + Number(seedCheck.slot),
        entries:entries,
        itemName:itemName,
        displayName:this.projectLegacyIdentityField(itemData.displayname, itemName),
        icon:this.projectLegacyIdentityField(itemData.icon, itemName),
        itemKind:org.flashNight.arki.item.ItemUtil.isEquipment(itemName) ? "equipment" : "stack",
        quantity:totalQuantity,
        money:totalMoney,
        matchedCount:matched,
        eligibleCount:entries.length,
        protectedCount:protectedCount
    };
};

_root.UI系统.NPC商店WebView.buildAcquireItems = function(purchases:Array, sales:Array, compact:Boolean):Array {
    var result:Array = [];
    var collectionTotals:Object = {};
    var ownershipTotals:Object = {};
    for (var i:Number = 0; i < purchases.length; i++) {
        var purchase:Object = purchases[i];
        if (org.flashNight.arki.item.ItemUtil.isEquipment(purchase.itemName)) {
            if (compact === true) {
                result.push({name:purchase.itemName, value:1, instanceCount:Number(purchase.quantity)});
                continue;
            }
            for (var instance:Number = 0; instance < Number(purchase.quantity); instance++) {
                result.push({name:purchase.itemName, value:1});
            }
        } else if (org.flashNight.arki.item.ItemUtil.isMaterial(purchase.itemName)
                || org.flashNight.arki.item.ItemUtil.isInformation(purchase.itemName)) {
            collectionTotals[purchase.itemName] = Number(collectionTotals[purchase.itemName] || 0)
                + Number(purchase.quantity);
            ownershipTotals[purchase.itemName] = Number(ownershipTotals[purchase.itemName] || 0)
                + Number(purchase.quantity);
        } else {
            result.push({name:purchase.itemName, value:purchase.quantity});
        }
    }
    for (var j:Number = 0; j < sales.length; j++) {
        var sale:Object = sales[j];
        for (var modIndex:Number = 0; modIndex < sale.returnedMods.length; modIndex++) {
            var returned:Object = sale.returnedMods[modIndex];
            collectionTotals[returned.name] = Number(collectionTotals[returned.name] || 0)
                + Number(returned.value);
        }
    }
    for (var collectionName:String in collectionTotals) {
        // returnedMods 是玩家原已拥有的装备内嵌配件，只迁回 collection；
        // ownershipDelta 仅保留本次真正购买的数量，防止迁移被播成新获得。
        result.push({
            name:collectionName,
            value:Number(collectionTotals[collectionName]),
            ownershipDelta:Number(ownershipTotals[collectionName] || 0)
        });
    }
    return result;
};

_root.UI系统.NPC商店WebView.analyzeTradeCapacity = function(plan:Object):Object {
    var view:Object = {bagRemaining:{}, materialDebits:{}};
    for (var i:Number = 0; i < plan.sales.length; i++) {
        var sale:Object = plan.sales[i];
        if (sale.kind == "bag") view.bagRemaining[String(sale.slot)] = Number(sale.oldCount) - Number(sale.quantity);
        else view.materialDebits[sale.itemName] = Number(view.materialDebits[sale.itemName] || 0) + Number(sale.quantity);
    }
    var items:Array = plan.purchases instanceof Array
        ? this.buildAcquireItems(plan.purchases, plan.sales, true) : plan.acquireItems;
    return org.flashNight.arki.item.ItemUtil.summarizeShopAcquire(items, view);
};

_root.UI系统.NPC商店WebView.purchaseAmountAt = function(target:Object, quantity:Number):Number {
    var amount:Number = org.flashNight.gesh.number.NumberUtil.multiplySafeNonNegativeIntegers(target.basePrice, quantity);
    return org.flashNight.gesh.number.NumberUtil.floorPermille(amount, target.buyRatePermille);
};

_root.UI系统.NPC商店WebView.pricedQuantityBound = function(target:Object, budget:Number):Number {
    if (budget < 0) return 0;
    var low:Number = 1;
    var high:Number = Number(target.maxQuantity);
    var price:Number = Number(target.basePrice);
    var rate:Number = Number(target.buyRatePermille);
    var safe:Number = org.flashNight.gesh.number.NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER;
    // floor(price * q * rate / 1000) <= budget. Saturate before scaling a large wallet.
    var ceiling:Number = budget >= Math.floor(safe / 1000) ? safe : budget * 1000 + 999;
    var estimate:Number = high;
    if (price > 0) {
        estimate = rate == 0 ? Math.floor(safe / price) : Math.floor(ceiling / (price * rate));
        estimate = Math.min(high, estimate);
    }
    // Use the same forward price and safe-product checks as checkout on both sides of the boundary.
    if (estimate >= 0 && (estimate == 0 || this.purchaseAmountAt(target, estimate) <= budget)
            && (estimate == high || !(this.purchaseAmountAt(target, estimate + 1) <= budget))) return estimate;
    var maximum:Number = 0;
    while (low <= high) {
        var mid:Number = Math.floor((low + high) / 2);
        if (this.purchaseAmountAt(target, mid) <= budget) {
            maximum = mid;
            low = mid + 1;
        } else high = mid - 1;
    }
    return maximum;
};

_root.UI系统.NPC商店WebView.getPurchaseBounds = function(plan:Object, target:Object, capacity:Object, priceCache:Object):Object {
    // projectedBalance already includes the full validated order. Replacing this
    // row can therefore spend its projected balance plus the row's validated price.
    var limit:Number = target.maxQuantity;
    // Cache only this order's verified price inputs. Distinct numbers can stringify to
    // the same AVM1 dictionary key; primitives must also agree before reusing a result.
    var priceKey:String;
    var quoted:Object;
    if (priceCache != null) {
        priceKey = "$" + target.basePrice;
        quoted = priceCache[priceKey];
    }
    var limitCost:Number;
    var maxAffordable:Number;
    if (quoted != null && quoted.base === target.basePrice && quoted.rate === target.buyRatePermille
            && quoted.quantity === target.quantity && quoted.total === target.total
            && quoted.limit === limit && quoted.balance === plan.projectedBalance) {
        limitCost = quoted.limitCost;
        maxAffordable = quoted.maxAffordable;
    } else {
        var budget:Number = org.flashNight.gesh.number.NumberUtil.addSafeIntegers(plan.projectedBalance, target.total);
        if (isNaN(budget)) return null;
        limitCost = limit == target.quantity ? target.total : this.purchaseAmountAt(target, limit);
        maxAffordable = limitCost <= budget ? limit : this.pricedQuantityBound(target, budget);
        if (priceCache != null) {
            priceCache[priceKey] = {base:target.basePrice, rate:target.buyRatePermille,
                quantity:target.quantity, total:target.total, limit:limit, balance:plan.projectedBalance,
                limitCost:limitCost, maxAffordable:maxAffordable};
        }
    }
    var bound:Object = org.flashNight.arki.item.ItemUtil.shopCapacityBound(capacity, target.itemName, target.quantity, limit);
    // Positive quantities share the same nonnegative unit price and rate. A valid
    // forward price at the limit certifies every smaller product. An affordable
    // quantity likewise certifies every capacity bound up to it.
    if (isNaN(limitCost) && bound.maximum > maxAffordable
            && isNaN(this.purchaseAmountAt(target, bound.maximum))) {
        bound.maximum = Math.min(bound.maximum, this.pricedQuantityBound(target,
            org.flashNight.gesh.number.NumberUtil.MAX_SAFE_NON_NEGATIVE_INTEGER));
    }
    var maximum:Number = Math.min(maxAffordable, bound.maximum);
    return {
        purchaseLimit:limit, maxAffordable:maxAffordable, maxByCapacity:bound.maximum, maxPurchasable:maximum,
        limitingReason:maximum >= limit ? "" : (bound.maximum <= maxAffordable ? bound.reason : "insufficient_money")
    };
};

_root.UI系统.NPC商店WebView.executeTradePreview = function(params:Object):Object {
    var shopId:String = params == undefined ? "" : String(params.shopId);
    if (shopId == "" || _root.shops == undefined || _root.shops[shopId] == undefined) return this.fail("shop_not_found");
    if (shopId != this.activeShopId) return this.fail("stale_state");
    var purchases:Array = params.purchases instanceof Array ? params.purchases : [];
    var sales:Array = params.sales instanceof Array ? params.sales : [];
    if (purchases.length > 40 || sales.length > 50 || purchases.length + sales.length < 1) return this.fail("invalid_payload");
    var balance:Number = Number(_root.金钱);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(balance)) {
        return this.fail("invalid_price");
    }
    var plan:Object = {shopId:shopId, purchases:[], sales:[], publicSales:[],
        acquireItems:[], buyTotal:0, sellTotal:0, balance:balance};
    var purchaseIds:Object = {};
    var saleIds:Object = {};
    var expandedSaleIds:Object = {};
    var batchBuyRate:Number = purchases.length > 0 ? this.getBuyRatePermille() : 0;
    for (var i:Number = 0; i < purchases.length; i++) {
        var purchase:Object = this.resolveTradePurchase(shopId, purchases[i], batchBuyRate);
        if (!purchase.success) return purchase;
        var purchaseKey:String = String(purchase.catalogIndex);
        if (purchaseIds[purchaseKey]) return this.fail("duplicate_line");
        purchaseIds[purchaseKey] = true;
        plan.purchases.push(purchase);
        plan.buyTotal = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
            Number(plan.buyTotal), Number(purchase.total));
        if (isNaN(plan.buyTotal)) {
            return this.fail("invalid_price");
        }
    }
    for (var j:Number = 0; j < sales.length; j++) {
        var saleGroup:Object = this.resolveTradeSale(sales[j]);
        if (!saleGroup.success) return saleGroup;
        if (saleIds[saleGroup.groupIdentity]) return this.fail("duplicate_line");
        saleIds[saleGroup.groupIdentity] = true;
        for (var entryIndex:Number = 0; entryIndex < saleGroup.entries.length; entryIndex++) {
            var expandedSale:Object = saleGroup.entries[entryIndex];
            if (expandedSaleIds[expandedSale.identity]) return this.fail("duplicate_line");
            expandedSaleIds[expandedSale.identity] = true;
            plan.sales.push(expandedSale);
        }
        plan.publicSales.push({
            itemName:saleGroup.itemName,
            displayName:saleGroup.displayName,
            icon:saleGroup.icon,
            itemKind:saleGroup.itemKind == undefined
                ? (org.flashNight.arki.item.ItemUtil.isEquipment(saleGroup.itemName) ? "equipment" : "stack") : saleGroup.itemKind,
            quantity:saleGroup.quantity,
            total:saleGroup.money,
            sourceIdentity:saleGroup.requestIdentity,
            scope:saleGroup.scope,
            matchedCount:saleGroup.matchedCount,
            eligibleCount:saleGroup.eligibleCount,
            protectedCount:saleGroup.protectedCount
        });
        plan.sellTotal = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
            Number(plan.sellTotal), Number(saleGroup.money));
        if (isNaN(plan.sellTotal)) {
            return this.fail("invalid_price");
        }
    }
    plan.grossBalance = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
        plan.balance, plan.sellTotal);
    plan.netDelta = org.flashNight.gesh.number.NumberUtil.subtractSafeIntegers(
        plan.sellTotal, plan.buyTotal);
    plan.projectedBalance = org.flashNight.gesh.number.NumberUtil.addSafeIntegers(
        plan.balance, plan.netDelta);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(plan.grossBalance)
            || !org.flashNight.gesh.number.NumberUtil.isSafeInteger(plan.netDelta)
            || !org.flashNight.gesh.number.NumberUtil.isSafeInteger(plan.projectedBalance)) {
        return this.fail("invalid_price");
    }
    var enoughMoney:Boolean = plan.projectedBalance >= 0;
    var capacity:Object = this.analyzeTradeCapacity(plan);
    if (capacity.invalid) {
        this.tradePlan = null;
        return this.fail(String(capacity.error));
    }
    var enoughSpace:Boolean = capacity.enough;
    var publicPurchases:Array = [];
    var priceCache:Object = plan.purchases.length >= 10 ? {} : null;
    for (var purchaseIndex:Number = 0; purchaseIndex < plan.purchases.length; purchaseIndex++) {
        var purchaseRow:Object = plan.purchases[purchaseIndex];
        purchaseRow.destinationView = capacity.names["$" + purchaseRow.itemName].destination;
        var bounds:Object = this.getPurchaseBounds(plan, purchaseRow, capacity, priceCache);
        if (bounds == null) return this.fail("invalid_price");
        purchaseRow.purchaseLimit = bounds.purchaseLimit;
        purchaseRow.maxAffordable = bounds.maxAffordable;
        purchaseRow.maxByCapacity = bounds.maxByCapacity;
        purchaseRow.maxPurchasable = bounds.maxPurchasable;
        purchaseRow.limitingReason = bounds.limitingReason;
        // The wire projection excludes private planning fields.
        publicPurchases.push({
            catalogIndex:purchaseRow.catalogIndex,
            itemName:purchaseRow.itemName,
            displayName:purchaseRow.displayName,
            icon:purchaseRow.icon,
            quantity:purchaseRow.quantity,
            unitPrice:purchaseRow.unitPrice,
            total:purchaseRow.total,
            maxQuantity:purchaseRow.maxQuantity,
            itemKind:purchaseRow.itemKind,
            destinationView:purchaseRow.destinationView,
            purchaseLimit:purchaseRow.purchaseLimit,
            maxAffordable:purchaseRow.maxAffordable,
            maxByCapacity:purchaseRow.maxByCapacity,
            maxPurchasable:purchaseRow.maxPurchasable,
            limitingReason:purchaseRow.limitingReason
        });
    }
    this.tradeSeq++;
    plan.token = "npctrade" + getTimer() + "." + this.tradeSeq;
    this.tradePlan = plan;
    return {
        success:true,
        v:1,
        shopId:plan.shopId,
        tradeToken:plan.token,
        purchaseLines:publicPurchases,
        saleLines:plan.publicSales,
        buyTotal:plan.buyTotal,
        sellTotal:plan.sellTotal,
        netDelta:plan.netDelta,
        projectedBalance:plan.projectedBalance,
        requiredSlots:capacity.requiredSlots,
        availableSlots:capacity.availableSlots,
        missingSlots:capacity.missingSlots,
        canCommit:enoughMoney && enoughSpace,
        blockingError:enoughMoney ? (enoughSpace ? "" : capacity.error) : "insufficient_money"
    };
};

_root.UI系统.NPC商店WebView.validateTradePlan = function(plan:Object):Object {
    if (plan == null || String(plan.shopId) != this.activeShopId) {
        return this.fail("stale_state");
    }
    var currentBalance:Number = Number(_root.金钱);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(currentBalance)
            || !org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(Number(plan.balance))) {
        return this.fail("invalid_price");
    }
    if (currentBalance != Number(plan.balance)) return this.fail("stale_state");
    var buyTotal:Number = 0;
    var currentRate:Number = plan.purchases.length > 0 ? this.getBuyRatePermille() : 0;
    for (var i:Number = 0; i < plan.purchases.length; i++) {
        var oldPurchase:Object = plan.purchases[i];
        var purchase:Object = this.resolveTradePurchase(plan.shopId, oldPurchase, currentRate);
        if (!purchase.success || purchase.itemName != oldPurchase.itemName
                || Number(purchase.total) != Number(oldPurchase.total)) return this.fail("stale_state");
        buyTotal = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
            buyTotal, Number(purchase.total));
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(buyTotal)) {
            return this.fail("invalid_price");
        }
    }
    var sellTotal:Number = 0;
    for (var j:Number = 0; j < plan.sales.length; j++) {
        var sale:Object = plan.sales[j];
        if (!this.tradeSaleMatches(sale, sale.oldCount)) return this.fail("stale_state");
        var price:Object = _root.物品UI函数.计算售卖总价(sale.ref, sale.quantity);
        var saleMoney:Number = Number(price.总价);
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(saleMoney)) {
            return this.fail("invalid_price");
        }
        if (saleMoney != Number(sale.money)) return this.fail("stale_state");
        sellTotal = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
            sellTotal, Number(sale.money));
        if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(sellTotal)) {
            return this.fail("invalid_price");
        }
    }
    if (buyTotal != Number(plan.buyTotal) || sellTotal != Number(plan.sellTotal)) return this.fail("stale_state");
    var grossBalance:Number = org.flashNight.gesh.number.NumberUtil.addSafeNonNegativeIntegers(
        currentBalance, sellTotal);
    var netDelta:Number = org.flashNight.gesh.number.NumberUtil.subtractSafeIntegers(
        sellTotal, buyTotal);
    var projectedBalance:Number = org.flashNight.gesh.number.NumberUtil.addSafeIntegers(
        currentBalance, netDelta);
    if (!org.flashNight.gesh.number.NumberUtil.isSafeNonNegativeInteger(grossBalance)
            || !org.flashNight.gesh.number.NumberUtil.isSafeInteger(netDelta)
            || !org.flashNight.gesh.number.NumberUtil.isSafeInteger(projectedBalance)) {
        return this.fail("invalid_price");
    }
    if (grossBalance != Number(plan.grossBalance)
            || netDelta != Number(plan.netDelta)
            || projectedBalance != Number(plan.projectedBalance)) return this.fail("stale_state");
    if (projectedBalance < 0) return this.fail("insufficient_money");
    var capacity:Object = this.analyzeTradeCapacity(plan);
    if (!capacity.enough) return this.fail(capacity.invalid ? "domain_rejected" : capacity.error);
    return {success:true};
};

_root.UI系统.NPC商店WebView.rollbackTradeSales = function(plan:Object):Boolean {
    for (var i:Number = plan.sales.length - 1; i >= 0; i--) {
        var sale:Object = plan.sales[i];
        if (sale.kind == "bag") {
            // acquire 预检失败时尚未产生购买写入；销售补偿使用
            // 无事件事务写，避免补偿 publish 再次抛错留下半恢复。
            var current:Object = sale.collection.getItem(sale.key);
            if (sale.full) {
                if (current != null && current !== sale.ref) return false;
                if (current == null
                        && sale.collection.transactionWrite(Number(sale.key), sale.ref) !== true) {
                    return false;
                }
            } else {
                if (current !== sale.ref) return false;
                var rollbackValueBefore:Number = Number(current.value);
                current.value = Number(sale.oldCount);
                if (sale.collection.transactionWrite(Number(sale.key), current) !== true) {
                    // transactionWrite 捕获的是同一对象引用；失败时显式把预写值
                    // 恢复到销售后的事实，随后由异常结算发布真实 loss。
                    current.value = rollbackValueBefore;
                    return false;
                }
            }
        } else {
            var current:Number = Number(sale.collection.getValue(sale.key));
            var restoreDelta:Number = Number(sale.oldCount) - current;
            if (restoreDelta != 0) {
                var restoreDeltas:Object = {};
                restoreDeltas[String(sale.key)] = restoreDelta;
                var restoreReceipt:Object = sale.collection.transactionApplyDeltas(restoreDeltas);
                if (restoreReceipt == null || restoreReceipt.success !== true) return false;
            }
        }
    }
    for (i = 0; i < plan.sales.length; i++) {
        sale = plan.sales[i];
        if (sale.kind == "bag") {
            var restoredItem:Object = sale.collection.getItem(sale.key);
            if (restoredItem !== sale.ref
                    || (!sale.full && Number(restoredItem.value) != Number(sale.oldCount))) return false;
        } else if (Number(sale.collection.getValue(sale.key)) != Number(sale.oldCount)) {
            return false;
        }
    }
    return true;
};

_root.UI系统.NPC商店WebView.executeTradeCommit = function(params:Object):Object {
    var shopId:String = params == undefined ? "" : String(params.shopId);
    var plan:Object = this.tradePlan;
    var expectedToken:String = params == undefined ? "" : String(params.expectedTradeToken || "");
    if (plan == null || expectedToken != String(plan.token)
            || shopId != String(plan.shopId)) return this.fail("stale_state");
    this.tradePlan = null;
    var validation:Object = this.validateTradePlan(plan);
    if (!validation.success) return validation;
    plan.acquireItems = this.buildAcquireItems(plan.purchases, plan.sales, false);
    var purchaseContext:Object = {
        source:"npc_shop_purchase", reason:"trade_commit", mergeScope:"operation"
    };
    var saleContext:Object = {
        source:"npc_shop_sale", reason:"trade_commit", mergeScope:"operation"
    };
    var tradeAssetSnapshot:Object =
        org.flashNight.arki.item.ItemUtil.capturePlayerAssetSnapshot();
    var assetTransaction:Object =
        org.flashNight.arki.item.PlayerAssetTransaction.begin(purchaseContext);
    try {
        org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(
            _root.存档系统);
        this.applyTradeSales(plan.sales, saleContext);
        if (Number(_root.金钱) !== plan.balance) throw "trade_balance_changed";
        if (!org.flashNight.arki.item.ItemUtil.acquire(plan.acquireItems, purchaseContext)) {
            var rejectedTradeRestored:Boolean = org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                tradeAssetSnapshot);
            org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(assetTransaction, !rejectedTradeRestored);
            if (!rejectedTradeRestored) return this.fail("internal_error");
            return this.fail("inventory_full");
        }
        for (var j:Number = 0; j < plan.sales.length; j++) {
            var sold:Object = plan.sales[j];
            if (sold.kind == "bag") {
                if (typeof sold.ref.value == "object" && sold.ref.value.mods instanceof Array) sold.ref.value.mods = [];
            }
        }
        var moneyBeforeTrade:Number = Number(_root.金钱);
        try {
            _root.金钱 = Number(plan.projectedBalance);
        } finally {
            var committedMoneyDelta:Number = Number(_root.金钱) - moneyBeforeTrade;
            if (committedMoneyDelta != 0 && !isNaN(committedMoneyDelta)) {
                org.flashNight.arki.item.PlayerAssetTransaction.recordEffect(
                    committedMoneyDelta > 0 ? "gain" : "loss", "money", "金钱",
                    Math.abs(committedMoneyDelta),
                    committedMoneyDelta > 0 ? saleContext : purchaseContext);
            }
        }
        // 买卖和余额已共同提交后才允许 durability；commit 隔离保存异常并
        // 保留 dirty，避免未知成功被客户端重放为第二次交易。
        org.flashNight.arki.item.PlayerAssetTransaction.requestStrongSave();
        org.flashNight.arki.item.PlayerAssetTransaction.commit(assetTransaction);
    } catch (tradeAssetError) {
        var tradeRestored:Boolean =
            org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                tradeAssetSnapshot);
        org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
            assetTransaction, !tradeRestored);
        try {
            var tradeBag:Object = _root.物品栏 == undefined
                ? null : _root.物品栏.背包;
            if (tradeBag != null && tradeBag.rebuildIndexes != undefined) {
                tradeBag.rebuildIndexes();
            }
        } catch (tradeIndexRepairError) {
            this.log("trade index repair failed: " + String(tradeIndexRepairError));
        }
        throw tradeAssetError;
    }
    for (j = 0; j < plan.sales.length; j++) {
        sold = plan.sales[j];
        if (sold.kind == "bag") {
            try {
                org.flashNight.arki.item.InventoryPanelService.invalidateExternalSlot(
                    "背包", sold.slot);
            } catch (tradeInvalidateError) {
                trace("[NpcShop] post-commit trade invalidation failed: "
                    + tradeInvalidateError);
            }
        }
    }
    try {
        if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
            if (plan.purchases.length > 0) {
                org.flashNight.arki.achievement.AchievementMetrics.record("购买物品次数", plan.purchases.length);
                org.flashNight.arki.achievement.AchievementMetrics.record("购买花费金币", plan.buyTotal);
            }
            if (plan.sales.length > 0) {
                org.flashNight.arki.achievement.AchievementMetrics.record("出售次数", plan.sales.length);
                org.flashNight.arki.achievement.AchievementMetrics.record("出售所得金币", plan.sellTotal);
            }
        }
    } catch (tradeMetricError) {
        trace("[NpcShop] post-commit trade metric failed: " + tradeMetricError);
    }
    try {
        if (_root.soundEffectManager != undefined) {
            _root.soundEffectManager.playSound("收银机.mp3");
        }
    } catch (tradeSoundError) {
        trace("[NpcShop] post-commit trade sound failed: " + tradeSoundError);
    }
    var state:Object = this.buildPostCommitState(shopId, "tradeCommit");
    state.trade = {buyTotal:plan.buyTotal, sellTotal:plan.sellTotal,
        netDelta:plan.netDelta};
    return state;
};

_root.UI系统.NPC商店WebView.execute = function(commandName:String, params:Object):Object {
    // 胶囊不是普通远程访问权；Host 私有开店关联与 exact instance 必须每次复证。
    var requestAccessKey:String = "";
    if (commandName != "tooltip") {
        var shopId:String = commandName == "batchPreview" ? String(this.activeShopId) : String(params.shopId);
        var capsuleRequest:Boolean = params.capsuleOpenId !== undefined || params.capsulePanelInstanceId !== undefined;
        if (capsuleRequest) {
            if (!org.flashNight.arki.item.NpcCapsuleShopService.authorize(shopId,
                    params.capsuleOpenId, params.capsulePanelInstanceId, commandName == "snapshot")) {
                return this.fail("access_denied");
            }
            requestAccessKey = params.capsuleOpenId + "/" + params.capsulePanelInstanceId;
        } else if (!org.flashNight.arki.item.NpcShopAccessService.canAccess(shopId)) {
            return this.fail("access_denied");
        }
        if (commandName != "snapshot" && String(this.sessionAccessKey || "") !== requestAccessKey) {
            return this.fail("stale_state");
        }
    }
    this.requestAccessKey = requestAccessKey;
    if (this.busy && commandName != "snapshot" && commandName != "tooltip" && commandName != "tradePreview") return this.fail("busy");
    if (commandName != "snapshot" && commandName != "tooltip" && this.accessContext != undefined
            && !org.flashNight.arki.item.NpcShopAccessService.isContextCurrent(this.accessContext)) {
        return this.fail("stale_state");
    }
    if (commandName == "snapshot") return this.executeSnapshot(params);
    if (commandName == "tooltip") return this.executeTooltip(params);
    if (commandName == "batchPreview") return this.executeBatchPreview(params);
    if (commandName == "tradePreview") return this.executeTradePreview(params);
    this.busy = true;
    var result:Object;
    try {
        if (commandName == "buy") result = this.executeBuy(params);
        else if (commandName == "batchSell") result = this.executeBatchSell(params);
        else if (commandName == "tradeCommit") result = this.executeTradeCommit(params);
        else result = this.fail("unsupported_cmd");
    } finally {
        // 同步生命周期监听器仍可 let-it-crash，但不得将领域服务
        // 永久留在 busy，否则下一个已恢复的资产事务仍无法进入。
        this.busy = false;
    }
    return result;
};

// The private transport omits repeated property names, only when the requesting
// Host explicitly accepts V1 rows. The domain quote and the stored trade plan
// retain their existing named fields. Each value is still sent by AS2.
_root.UI系统.NPC商店WebView.packPreviewRows = function(response:Object):Void {
    var purchases:Array = response.purchaseLines;
    var sales:Array = response.saleLines;
    var purchaseRows:Array = [];
    var saleRows:Array = [];
    var row:Object;
    for (var i:Number = 0; i < purchases.length; i++) {
        row = purchases[i];
        purchaseRows.push([row.catalogIndex, row.itemName, row.displayName, row.icon, row.itemKind,
            row.quantity, row.unitPrice, row.total, row.maxQuantity, row.purchaseLimit, row.maxAffordable,
            row.maxByCapacity, row.maxPurchasable, row.destinationView, row.limitingReason]);
    }
    for (var j:Number = 0; j < sales.length; j++) {
        row = sales[j];
        saleRows.push([row.sourceIdentity, row.itemName, row.displayName, row.icon, row.itemKind,
            row.quantity, row.total, row.scope, row.matchedCount, row.eligibleCount, row.protectedCount]);
    }
    delete response.purchaseLines;
    delete response.saleLines;
    response.npcPreviewWire = 1;
    response.purchaseRows = purchaseRows;
    response.saleRows = saleRows;
};

// The Host can omit repeated names on read-only previews after a successful
// capability exchange. Expand into the same request consumed by execute().
// The normal shop, source, lease, overlap and affordability checks still run.
_root.UI系统.NPC商店WebView.unpackPreviewRequest = function(params:Object):Object {
    if (params.npcPreviewRequestWire !== 1 || params.purchases !== undefined || params.sales !== undefined) return null;
    var buys:Array = params.buyRows;
    var sells:Array = params.sellRows;
    if (!(buys instanceof Array) || !(sells instanceof Array) || buys.length > 40 || sells.length > 50
            || buys.length + sells.length < 1) return null;
    var purchases:Array = [];
    var sales:Array = [];
    for (var i:Number = 0; i < buys.length; i++) {
        var pair:Array = buys[i];
        if (!(pair instanceof Array) || pair.length !== 2) return null;
        var index = pair[0], quantity = pair[1];
        if (typeof index != "number" || index !== Math.floor(index) || index < 0 || index > 10000
                || typeof quantity != "number" || quantity !== Math.floor(quantity) || quantity < 1 || quantity > 999999) return null;
        purchases.push({catalogIndex:index, quantity:quantity});
    }
    for (var j:Number = 0; j < sells.length; j++) {
        var row:Object = sells[j];
        if (row == null || typeof row != "object" || row instanceof Array) return null;
        var lease = row.expectedLease;
        if (typeof lease != "string" || lease.length < 1 || lease.length > 160) return null;
        var kinds:Number = 0;
        var hasQuantity:Boolean = false;
        for (var field:String in row) {
            if (field == "b" || field == "m" || field == "g") kinds++;
            else if (field == "q") hasQuantity = true;
            else if (field != "expectedLease") return null;
        }
        if (kinds !== 1) return null;
        var grouped:Boolean = row.g !== undefined;
        quantity = hasQuantity ? row.q : 1;
        if ((grouped && hasQuantity) || typeof quantity != "number" || quantity !== Math.floor(quantity)
                || quantity < 1 || quantity > 2147483647) return null;
        var source:Object;
        if (row.m !== undefined) {
            if (typeof row.m != "string" || row.m.length < 1 || row.m.length > 128) return null;
            source = {viewId:"material", key:row.m, expectedLease:lease};
        } else {
            var slot = grouped ? row.g : row.b;
            if (typeof slot != "number" || slot !== Math.floor(slot) || slot < 0 || slot > 49) return null;
            source = {containerId:"背包", slot:slot, expectedLease:lease};
        }
        sales.push(grouped ? {source:source, scope:"same_name", policy:"plain_only"}
            : {source:source, scope:"slot", quantity:quantity});
    }
    return {v:params.v, shopId:params.shopId, capsuleOpenId:params.capsuleOpenId,
        capsulePanelInstanceId:params.capsulePanelInstanceId, purchases:purchases, sales:sales};
};

_root.UI系统.NPC商店WebView.handle = function(commandName:String, params:Object):Void {
    var response:Object;
    try {
        var hasRows:Boolean = params.buyRows !== undefined || params.sellRows !== undefined;
        var offered:Boolean = params.npcPreviewRequestWire !== undefined;
        if (commandName == "tradePreview" && (hasRows || offered)) {
            var canonical:Object = this.unpackPreviewRequest(params);
            response = canonical == null ? this.fail("invalid_payload") : this.execute(commandName, canonical);
        } else if (hasRows || (offered && commandName != "snapshot")) {
            response = this.fail("invalid_payload");
        } else {
            response = this.execute(commandName, params || {});
            if (commandName == "snapshot" && response.success === true && params.npcPreviewRequestWire === 1) {
                response.npcPreviewRequestWire = 1;
            }
        }
    } catch (error) {
        this.busy = false;
        this.log("handle exception cmd=" + commandName + " error=" + String(error));
        response = this.fail("internal_error");
    }
    response.task = "npcshop_response";
    response.callId = params == undefined ? undefined : params.callId;
    var bulkPreview:Boolean = commandName == "tradePreview" && response.success === true
        && response.purchaseLines.length + response.saleLines.length >= 10;
    if (bulkPreview && params.npcPreviewWire === 1) this.packPreviewRows(response);
    if (!this.sendResponse(response, bulkPreview)) {
        this.log("response send failed cmd=" + commandName);
    }
};

_root.gameCommands = _root.gameCommands || {};
// A3: ordinary sell was never consumed by the production Web UI and its
// cross-domain postcondition could not be proven without an unnecessary global
// Inventory registry. Remove any stale hot-reload binding; tradeCommit is the
// sole production sale write.
delete _root.gameCommands["npcShopSell"];
_root.gameCommands["npcShopCapsuleRetire"] = function(params):Void {
    org.flashNight.arki.item.NpcCapsuleShopService.retire(params.capsuleOpenId, params.capsulePanelInstanceId);
};
_root.gameCommands["npcShopSnapshot"] = function(params) { _root.UI系统.NPC商店WebView.handle("snapshot", params); };
_root.gameCommands["npcShopTooltip"] = function(params) { _root.UI系统.NPC商店WebView.handle("tooltip", params); };
_root.gameCommands["npcShopBuy"] = function(params) { _root.UI系统.NPC商店WebView.handle("buy", params); };
_root.gameCommands["npcShopBatchPreview"] = function(params) { _root.UI系统.NPC商店WebView.handle("batchPreview", params); };
_root.gameCommands["npcShopBatchSell"] = function(params) { _root.UI系统.NPC商店WebView.handle("batchSell", params); };
_root.gameCommands["npcShopTradePreview"] = function(params) { _root.UI系统.NPC商店WebView.handle("tradePreview", params); };
_root.gameCommands["npcShopTradeCommit"] = function(params) { _root.UI系统.NPC商店WebView.handle("tradeCommit", params); };

_root.gameCommands["openNpcShop"] = function(params):Boolean {
    var shopId:String = params == undefined ? "" : String(params.shopId || "");
    if (shopId == "" || _root.shops == undefined || _root.shops[shopId] == undefined
            || !org.flashNight.arki.item.NpcShopAccessService.canAccess(shopId)) return false;
    if (_root.server == undefined || _root.server.sendSocketMessage == undefined) return false;
    var source:String = params.source == undefined ? "world_npc" : String(params.source);
    if (source != "world_npc" && source != "world_npc_dialogue"
            && source != "tablet_contacts" && source != "npc_shop_refresh") source = "world_npc";
    var payload:String = org.flashNight.arki.ui.PanelRequestEnvelope.build(
        "npcshop",
        source,
        [],
        [{name:"shopId", value:shopId}]
    );
    return _root.server.sendSocketMessage(payload);
};

// 平板 Web 面板联络页的「进入商店」：同一 openNpcShop 权威路径 + callId 回执，
// 回执走 tablet_response 由 Host TabletTask 关联储备后回包 tablet 面板。
_root.gameCommands["tabletOpenNpcShop"] = function(params:Object):Void {
    var shopId:String = params == undefined ? "" : String(params.shopId || "");
    var ok:Boolean = false;
    try {
        ok = _root.gameCommands["openNpcShop"] != undefined
            && _root.gameCommands["openNpcShop"]({shopId:shopId, source:"tablet_contacts"}) === true;
    } catch (e) {
        trace("[tabletOpenNpcShop] openNpcShop threw: " + e);
        ok = false;
    }
    if (_root.平板回执 != undefined) {
        _root.平板回执(params, {task:"tablet_response", ok:(ok === true), name:shopId,
            error:(ok === true ? "" : "shop_unavailable")});
    }
};
