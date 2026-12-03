// 商城系统_WebView.as — WebView 面板侧商城命令
// JSON 序列化器挂到 _root.UI系统 命名空间，确保 gameCommands 闭包能访问且不污染 root 顶层
// 使用 LiteJSON 而非 FastJSON：FastJSON 按对象身份缓存，同一数组引用内容变化后仍返回旧字符串
_root.UI系统 = _root.UI系统 || {};
_root.UI系统.商城WebView = _root.UI系统.商城WebView || {};
_root.UI系统.商城WebView.json = new LiteJSON();
_root.UI系统.商城WebView.purchasedTokenSeq = Number(_root.UI系统.商城WebView.purchasedTokenSeq) || 0;
_root.UI系统.商城WebView.checkoutSeq = Number(_root.UI系统.商城WebView.checkoutSeq) || 0;
_root.UI系统.商城WebView.checkoutPlan = null;
_root.UI系统.商城WebView.rotatePurchasedToken = function():String {
    this.purchasedTokenSeq++;
    this.purchasedToken = "shop" + getTimer() + "." + this.purchasedTokenSeq;
    return this.purchasedToken;
};
_root.UI系统.商城WebView.rotatePurchasedToken();
// 暂停 lease id（由 PauseManager.lease 返回；undefined 表示当前未持有 lease）
_root.UI系统.商城WebView.pauseLeaseId = undefined;
// JSON/AS2 Number 安全域内的单行技术护栏；不是设计配额。装备与情报另受动态容量约束。
_root.UI系统.商城WebView.maxStackPurchaseQuantity = 999999;

// KShop 的旧数据兼容只发生在 AS2 权威投影入口。越过本层后，
// Host/Web 必须把 displayname/icon 当作已经完整的独立字段，不能再猜内部名。
_root.UI系统.商城WebView.projectLegacyIdentityField = function(value, itemName:String):String {
    if (typeof value != "string") return itemName;
    var projected:String = String(value);
    var start:Number = 0;
    var end:Number = projected.length - 1;
    while (start <= end && this.isLegacyIdentityWhitespace(projected.charCodeAt(start))) start++;
    while (end >= start && this.isLegacyIdentityWhitespace(projected.charCodeAt(end))) end--;
    if (start > end || projected.substring(start, end + 1).toLowerCase() == "undefined") return itemName;
    return projected;
};

_root.UI系统.商城WebView.isLegacyIdentityWhitespace = function(code:Number):Boolean {
    return code <= 32 || code == 160;
};

_root.UI系统.商城WebView.getPurchaseLimit = function(itemName:String):Number {
    if (org.flashNight.arki.item.ItemUtil.isEquipment(itemName)) return 1;
    if (org.flashNight.arki.item.ItemUtil.isInformation(itemName)) {
        return Math.min(this.maxStackPurchaseQuantity,
            org.flashNight.arki.item.ItemUtil.getInformationRemaining(itemName));
    }
    return this.maxStackPurchaseQuantity;
};

_root.UI系统.商城WebView.buildCatalog = function():Array {
    var catalog:Array = [];
    var procurementIndex:Object = org.flashNight.arki.item.ProcurementPlanService.buildDemandIndex();
    for (var i:Number = 0; i < _root.kshop_list.length; i++) {
        var entry:Object = _root.kshop_list[i];
        if (!org.flashNight.arki.scene.Cf6Type61Service.kShopAllowed(String(entry.item))) continue;
        var itemData:Object = org.flashNight.arki.item.ItemUtil.getItemData(entry.item);
        var rawItemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(entry.item);
        var attrs:Object = _root.根据物品名查找全部属性(entry.item);
        if (itemData != undefined && attrs != undefined) {
            var catalogItem:Object = {
                idx:         i,
                id:          entry.id,
                item:        entry.item,
                type:        entry.type,
                // data/kshop 的历史文件把 price 存成 JSON 字符串；canonical
                // AS2 投影在权威边界归一化为 Number，Host/Web 只接收单一类型。
                price:       Number(entry.price),
                displayname: this.projectLegacyIdentityField(itemData.displayname, String(entry.item)),
                majorType:   String(attrs[2]),
                subType:     String(attrs[3]),
                actionType:  String(itemData.actiontype || ""),
                weaponType:  String(itemData.weapontype || ""),
                setId:       String(itemData.setId || ""),
                setName:     String(itemData.setName || ""),
                setOrder:    Number(itemData.setOrder || 0),
                level:       Number(attrs[9]),
                icon:        this.projectLegacyIdentityField(attrs[1], String(entry.item)),
                maxQuantity: this.getPurchaseLimit(String(entry.item))
            };
            var balanceSummary:Object = org.flashNight.arki.item.InventoryPanelService.buildBalanceSummary(
                rawItemData,
                org.flashNight.arki.item.ItemUtil.getRawBalanceData(entry.item),
                "data"
            );
            if (balanceSummary != null) catalogItem.balanceSummary = balanceSummary;
            var procurement:Object = procurementIndex.byItem[String(entry.item)];
            if (procurement != undefined) catalogItem.procurement = procurement;
            catalog.push(catalogItem);
        } else {
            this.log("WARNING: skipped [" + i + "] item=" + entry.item);
        }
    }
    return catalog;
};

// 诊断日志 helper
_root.UI系统.商城WebView.log = function(msg):Void {
    _root.server.sendServerMessage("[ShopWV] " + msg);
};

_root.UI系统.商城WebView.ensureState = function():Void {
    if (_root.商城购物车 == undefined || _root.商城购物车.length == undefined) {
        _root.商城购物车 = [];
    }
    if (_root.商城已购买物品 == undefined || _root.商城已购买物品.length == undefined) {
        _root.商城已购买物品 = [];
    }
    if (isNaN(_root.虚拟币)) {
        _root.虚拟币 = 0;
    }
};

// 历史待领取记录继续沿用存档中的五元数组。旧存档允许价格/数量为数字字符串，
// 兼容只发生在此 AS2 权威边界：返回全新的 canonical 数组，绝不改写原存档数组。
_root.UI系统.商城WebView.readLegacyNonNegativeNumber = function(value):Object {
    var valueType:String = typeof value;
    if (valueType != "number" && valueType != "string") return null;
    if (valueType == "string") {
        var text:String = String(value);
        var hasValue:Boolean = false;
        for (var index:Number = 0; index < text.length; index++) {
            if (!this.isLegacyIdentityWhitespace(text.charCodeAt(index))) {
                hasValue = true;
                break;
            }
        }
        if (!hasValue) return null;
    }
    var number:Number = Number(value);
    if (isNaN(number) || number == Infinity || number == -Infinity || number < 0) return null;
    return {value:number};
};

_root.UI系统.商城WebView.buildPurchasedSnapshot = function():Object {
    var legacy:Array = [];
    var view:Array = [];
    for (var i:Number = 0; i < _root.商城已购买物品.length; i++) {
        var row:Object = _root.商城已购买物品[i];
        if (!(row instanceof Array) || row.length != 5
                || typeof row[0] != "string" || String(row[0]).length < 1 || String(row[0]).length > 128
                || typeof row[1] != "string" || String(row[1]).length < 1 || String(row[1]).length > 128
                || typeof row[2] != "string" || String(row[2]).length > 128) {
            return {success:false, error:"invalid_legacy_purchased"};
        }
        var itemName:String = String(row[1]);
        var priceResult:Object = this.readLegacyNonNegativeNumber(row[3]);
        var quantityResult:Object = this.readLegacyNonNegativeNumber(row[4]);
        var quantity:Number = quantityResult == null ? NaN : Number(quantityResult.value);
        var itemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(itemName);
        var attrs:Object = _root.根据物品名查找全部属性(itemName);
        if (priceResult == null || quantityResult == null || quantity <= 0
                || quantity != Math.floor(quantity) || itemData == undefined
                || itemData.displayname == undefined || attrs == undefined
                || attrs[1] == undefined || String(itemData.displayname) == ""
                || String(attrs[1]) == "") {
            return {success:false, error:"invalid_legacy_purchased"};
        }
        legacy.push([
            String(row[0]), itemName, String(row[2]), Number(priceResult.value), quantity
        ]);
        view.push({
            purchasedIdx:i,
            item:itemName,
            displayname:this.projectLegacyIdentityField(itemData.displayname, itemName),
            icon:this.projectLegacyIdentityField(attrs[1], itemName),
            quantity:quantity
        });
    }
    // A② wire v1：rowFingerprint 只在当前 token epoch 内有效。digest→tuple
    // collision guard 在投影入口 fail-closed；同 digest 同 tuple 只增 ordinal。
    var fingerprintProjection:Object =
        org.flashNight.arki.item.KShopLegacyClaimSupport.buildSnapshotFingerprints(legacy);
    if (!fingerprintProjection.success) {
        return {success:false, error:String(fingerprintProjection.error)};
    }
    for (var fingerprintIndex:Number = 0; fingerprintIndex < view.length; fingerprintIndex++) {
        view[fingerprintIndex].rowFingerprint =
            String(fingerprintProjection.fingerprints[fingerprintIndex]);
    }
    return {
        success:true,
        purchased:legacy,
        purchasedView:view,
        fingerprints:fingerprintProjection.fingerprints,
        fingerprintIndex:fingerprintProjection.indexByFingerprint
    };
};

_root.UI系统.商城WebView.buildPurchasedView = function():Array {
    var snapshot:Object = this.buildPurchasedSnapshot();
    return snapshot.success ? snapshot.purchasedView : null;
};

// sendResponse 是所有 Web panel 共用的 socket 出口（命名沿袭历史；语义上是 "WebView 通用响应"，不仅商城）
// 响应可含用户可编辑自由文本（如 tooltip 描述），统一走 stringifySafe 标准转义出口。
_root.UI系统.商城WebView.sendResponse = function(resp:Object):Void {
    _root.server.sendSocketMessage(_root.UI系统.商城WebView.json.stringifySafe(resp));
};

_root.UI系统.商城WebView.log("loaded, gameCommands=" + typeof(_root.gameCommands) + " server=" + typeof(_root.server) + " shopJson=" + typeof(_root.UI系统.商城WebView.json));

_root.gameCommands["shopPanelOpen"] = function(params) {
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    _root.UI系统.商城WebView.log("shopPanelOpen, 暂停=" + _root.暂停);
    // 防御性：如果上一次 close 没走通（异常关 panel / Launcher 重连），先释放旧 lease 再申请新的。
    // 先清 pauseLeaseId 再 release：releaseLease 若抛错也不会留下"已释放的旧 id"假态。
    if (_root.UI系统.商城WebView.pauseLeaseId !== undefined) {
        var staleId:String = _root.UI系统.商城WebView.pauseLeaseId;
        _root.UI系统.商城WebView.pauseLeaseId = undefined;
        org.flashNight.arki.pause.PauseManager.releaseLease(staleId);
    }
    _root.UI系统.商城WebView.pauseLeaseId = org.flashNight.arki.pause.PauseManager.lease(true, "shop");
};

_root.gameCommands["shopPanelClose"] = function(params) {
    _root.UI系统.商城WebView.log("shopPanelClose");
    // R1 步骤 6：收敛为无条件 requestSave（300ms trailing 合并，不承诺 durability）；
    // checkout/claim 的 durable 仍走 PAT strict fence（专项 A①），不在本路径。
    _root.存档系统.requestSave("shop.panel_close");
    if (_root.UI系统.商城WebView.pauseLeaseId !== undefined) {
        org.flashNight.arki.pause.PauseManager.releaseLease(_root.UI系统.商城WebView.pauseLeaseId);
        _root.UI系统.商城WebView.pauseLeaseId = undefined;
    }
};

// ========== 批量查询 ==========
_root.gameCommands["shopBulkQuery"] = function(params) {
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    // bulkQuery 是 purchased-list snapshot 边界：铸新 token，让旧 Web 会话的 index 失效。
    _root.UI系统.商城WebView.rotatePurchasedToken();
    var callId = params.callId;
    _root.UI系统.商城WebView.log("shopBulkQuery callId=" + callId + " kshop_list.length=" + _root.kshop_list.length);
    var catalog:Array = _root.UI系统.商城WebView.buildCatalog();
    // 将旧格式购物车转为 idx 格式（M2: 精确匹配 + first-match 回退）
    var cartMigrated = [];
    var cartAdjusted:Boolean = false;
    for (var c = 0; c < _root.商城购物车.length; c++) {
        var cartItem = _root.商城购物车[c];
        var matched = -1;
        for (var k = 0; k < _root.kshop_list.length; k++) {
            if (_root.kshop_list[k].id == cartItem[0]) {
                if (matched < 0) matched = k;
                if (_root.kshop_list[k].type == cartItem[2]) { matched = k; break; }
            }
        }
        if (matched >= 0) {
            var migratedQuantity:Number = Number(cartItem[cartItem.length - 1]);
            var migratedMaximum:Number = _root.UI系统.商城WebView.getPurchaseLimit(String(_root.kshop_list[matched].item));
            if (isNaN(migratedQuantity) || migratedQuantity <= 0 || migratedQuantity != Math.floor(migratedQuantity)
                    || migratedMaximum <= 0) cartAdjusted = true;
            else {
                if (migratedQuantity > migratedMaximum) {
                    migratedQuantity = migratedMaximum;
                    cartAdjusted = true;
                }
                cartMigrated.push({idx: matched, qty: migratedQuantity});
            }
        } else cartAdjusted = true;
    }
    var purchasedSnapshot:Object = _root.UI系统.商城WebView.buildPurchasedSnapshot();
    if (!purchasedSnapshot.success) {
        _root.UI系统.商城WebView.sendResponse({
            task:"shop_response", callId:callId, success:false,
            error:String(purchasedSnapshot.error)
        });
        return;
    }
    var resp = {
        task: "shop_response", callId: callId, success: true,
        catalog: catalog,
        playerLevel: Number(_root.等级),
        reverseLevel: Number(_root.主角被动技能.逆向.启用 ? _root.主角被动技能.逆向.等级 : 0),
        kpoints: Number(_root.虚拟币),
        cart: cartMigrated,
        cartAdjusted: cartAdjusted,
        purchased: purchasedSnapshot.purchased,
        purchasedView: purchasedSnapshot.purchasedView,
        purchasedToken: _root.UI系统.商城WebView.purchasedToken
    };
    var respStr = _root.UI系统.商城WebView.json.stringifySafe(resp);
    _root.UI系统.商城WebView.log("bulkQuery resp type=" + typeof(respStr) + " len=" + respStr.length + " catalog=" + catalog.length);
    _root.server.sendSocketMessage(respStr);
};

// ========== 新结算：权威预览 -> token 单次提交 -> 直接交付 ==========
// 旧“结账后进入商城已购买物品，再逐项 claim”只保留历史存档兼容。
// 新 Web 不再生成待领取记录；余额或容量不足时整单不扣 K 点。
_root.UI系统.商城WebView.isWholeNumber = function(value):Boolean {
    var number:Number = Number(value);
    return !isNaN(number) && number != Infinity && number != -Infinity && number == Math.floor(number);
};

_root.UI系统.商城WebView.resolveCheckoutLine = function(request:Object):Object {
    if (request == undefined || !this.isWholeNumber(request.idx)
            || !this.isWholeNumber(request.qty) || Number(request.qty) <= 0) {
        return {success:false, error:"invalid_payload"};
    }
    var idx:Number = Number(request.idx);
    var quantity:Number = Number(request.qty);
    if (idx < 0 || idx >= _root.kshop_list.length) return {success:false, error:"item_not_found"};
    var entry:Object = _root.kshop_list[idx];
    if (String(entry.type) == "非卖品") return {success:false, error:"not_for_sale"};
    var itemName:String = String(entry.item);
    if (!org.flashNight.arki.scene.Cf6Type61Service.kShopAllowed(itemName)) return {success:false,error:"not_for_sale"};
    var itemData:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(itemName);
    var attrs:Object = _root.根据物品名查找全部属性(itemName);
    if (itemData == undefined || attrs == undefined) return {success:false, error:"item_not_found"};
    var reverseLevel:Number = Number(_root.主角被动技能.逆向.启用 ? _root.主角被动技能.逆向.等级 : 0);
    if (isNaN(reverseLevel)) reverseLevel = 0;
    if (Number(attrs[9]) > Number(_root.等级) + reverseLevel) return {success:false, error:"locked"};
    var equipment:Boolean = org.flashNight.arki.item.ItemUtil.isEquipment(itemName);
    var information:Boolean = org.flashNight.arki.item.ItemUtil.isInformation(itemName);
    var maxQuantity:Number = this.getPurchaseLimit(itemName);
    if (quantity > maxQuantity) return {success:false, error:"invalid_quantity"};
    var unitPrice:Number = Number(entry.price);
    if (isNaN(unitPrice) || unitPrice < 0) return {success:false, error:"invalid_price"};
    return {
        success:true,
        catalogIndex:idx,
        itemName:itemName,
        displayName:this.projectLegacyIdentityField(itemData.displayname, itemName),
        icon:this.projectLegacyIdentityField(attrs[1], itemName),
        quantity:quantity,
        unitPrice:unitPrice,
        total:unitPrice * quantity,
        maxQuantity:maxQuantity,
        itemKind:equipment ? "equipment" : (information ? "information" : "stack")
    };
};

_root.UI系统.商城WebView.buildCheckoutAcquireItems = function(lines:Array):Array {
    var result:Array = [];
    for (var i:Number = 0; i < lines.length; i++) {
        var line:Object = lines[i];
        if (line.itemKind == "equipment") {
            for (var instance:Number = 0; instance < Number(line.quantity); instance++) {
                result.push({name:line.itemName, value:1});
            }
        } else {
            result.push({name:line.itemName, value:Number(line.quantity)});
        }
    }
    return result;
};

_root.UI系统.商城WebView.canAcquireCheckoutLines = function(lines:Array):Boolean {
    return org.flashNight.arki.item.ItemUtil.require(this.buildCheckoutAcquireItems(lines)) != null;
};

_root.UI系统.商城WebView.checkoutCapacityBound = function(lines:Array, targetIndex:Number,
        currentPlan:Object):Number {
    var target:Object = lines[targetIndex], limit:Number = Number(target.maxQuantity);
    if(currentPlan != null) {
        var name:String = String(target.itemName), other:Number = 0;
        if(target.itemKind == "information" || org.flashNight.arki.item.ItemUtil.isMaterial(name)) {
            for(var n:Number = 0; n < lines.length; n++) {
                if(n != targetIndex && String(lines[n].itemName) == name) other += Number(lines[n].quantity);
            }
            var remaining:Number = target.itemKind == "information"
                ? org.flashNight.arki.item.ItemUtil.getInformationRemaining(name) - other
                : 9007199254740991 - Number(_root.收集品栏.材料.getValue(name)) - other;
            return Math.max(0, Math.min(limit, Math.floor(remaining)));
        }
        var vacancies:Number = _root.物品栏.背包.getVacancies(_root.物品栏.背包.capacity).length;
        var used:Number = 0;
        for(var usedSlot:String in currentPlan.背包) {
            if(_root.物品栏.背包.getItem(usedSlot) == null) used++;
        }
        var freeAfter:Number = Math.max(0, vacancies - used);
        if(target.itemKind == "equipment") return Math.min(limit, Number(target.quantity) + freeAfter);
        var plannedValue:Number = -1;
        for(var drugSlot:String in currentPlan.药剂栏) {
            if(String(currentPlan.药剂栏[drugSlot].name) == name) {
                plannedValue = Number(currentPlan.药剂栏[drugSlot].value)
                    + Number(currentPlan.药剂栏[drugSlot].__drugAffinityPlan.expectedValue); break;
            }
        }
        if(plannedValue < 0) for(var bagSlot:String in currentPlan.背包) {
            if(String(currentPlan.背包[bagSlot].name) == name) {
                plannedValue = Number(currentPlan.背包[bagSlot].value)
                    + Number(currentPlan.背包[bagSlot].__drugAffinityPlan.expectedValue); break;
            }
        }
        if(plannedValue >= 0) return Math.max(0, Math.min(limit,
            Number(target.quantity) + Math.floor(9007199254740991 - plannedValue)));
        if(freeAfter > 0) return limit;
    }
    var low:Number = 1;
    var high:Number = limit;
    var maximum:Number = 0;
    while (low <= high) {
        var middle:Number = Math.floor((low + high) / 2);
        var trial:Array = [];
        for (var i:Number = 0; i < lines.length; i++) {
            var source:Object = lines[i];
            trial.push({
                itemName:source.itemName,
                quantity:i == targetIndex ? middle : source.quantity,
                itemKind:source.itemKind
            });
        }
        if (this.canAcquireCheckoutLines(trial)) {
            maximum = middle;
            low = middle + 1;
        } else {
            high = middle - 1;
        }
    }
    return maximum;
};

_root.UI系统.商城WebView.buildCheckoutPreview = function(cart:Array, issueToken:Boolean):Object {
    if (!(cart instanceof Array) || cart.length < 1 || cart.length > 40) {
        return {success:false, error:"invalid_payload"};
    }
    var lines:Array = [];
    var seen:Object = {};
    var total:Number = 0;
    for (var i:Number = 0; i < cart.length; i++) {
        var line:Object = this.resolveCheckoutLine(cart[i]);
        if (!line.success) return line;
        var key:String = String(line.catalogIndex);
        if (seen[key]) return {success:false, error:"duplicate_line"};
        seen[key] = true;
        delete line.success;
        lines.push(line);
        total += Number(line.total);
    }
    var balance:Number = Number(_root.虚拟币);
    if (isNaN(balance)) balance = 0;
    var currentPlan:Object = org.flashNight.arki.item.ItemUtil.require(
        this.buildCheckoutAcquireItems(lines));
    var enoughSpace:Boolean = currentPlan != null;
    var capacityError:String = "inventory_full";
    for (var boundIndex:Number = 0; boundIndex < lines.length; boundIndex++) {
        var bounded:Object = lines[boundIndex];
        var otherTotal:Number = total - Number(bounded.total);
        var remaining:Number = balance - otherTotal;
        var maxAffordable:Number = bounded.unitPrice <= 0
            ? Number(bounded.maxQuantity)
            : Math.max(0, Math.min(Number(bounded.maxQuantity), Math.floor(remaining / Number(bounded.unitPrice))));
        bounded.maxAffordable = maxAffordable;
        bounded.maxByCapacity = this.checkoutCapacityBound(lines, boundIndex, currentPlan);
        bounded.maxPurchasable = Math.min(maxAffordable, Number(bounded.maxByCapacity));
        if (bounded.itemKind == "information" && Number(bounded.maxByCapacity) < Number(bounded.quantity)) {
            capacityError = "destination_full";
        }
    }
    var token:String = "";
    if (issueToken) {
        this.checkoutSeq++;
        token = "kcheckout" + getTimer() + "." + this.checkoutSeq;
        this.checkoutPlan = {token:token, balance:balance, total:total, lines:lines};
    }
    return {
        success:true,
        v:1,
        checkoutToken:token,
        purchaseLines:lines,
        total:total,
        balance:balance,
        projectedBalance:balance - total,
        canCommit:balance >= total && enoughSpace,
        blockingError:balance < total ? "insufficient_kpoints" : (enoughSpace ? "" : capacityError)
    };
};

// 新旧 checkout wire 共用唯一写入实现。历史待领取列表只读兼容，不再由任何结账入口增长。
_root.UI系统.商城WebView.finalizeCheckout = function(preview:Object, resp:Object):Object {
    var purchasedSnapshot:Object = this.buildPurchasedSnapshot();
    if (!purchasedSnapshot.success) {
        resp.success = false;
        resp.error = String(purchasedSnapshot.error);
        return resp;
    }
    var assetContext:Object = {
        source:"kshop_purchase", reason:"checkout", mergeScope:"operation"
    };
    var checkoutAssetSnapshot:Object =
        org.flashNight.arki.item.ItemUtil.capturePlayerAssetSnapshot();
    var checkoutCartBefore:Array = _root.商城购物车.slice();
    var assetTransaction:Object =
        org.flashNight.arki.item.PlayerAssetTransaction.begin(assetContext);
    try {
        // 交付、扣 K 点与清购物车之前直接标脏；存档系统缺失时保持零写。
        org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(
            _root.存档系统);
        if (!org.flashNight.arki.item.ItemUtil.acquire(
                this.buildCheckoutAcquireItems(preview.purchaseLines), assetContext)) {
            if (!org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                    checkoutAssetSnapshot)) throw "checkout_acquire_rollback_incomplete";
            org.flashNight.arki.item.PlayerAssetTransaction.rollback(assetTransaction);
            resp.success = false;
            resp.error = String(preview.blockingError || "inventory_full");
            return resp;
        }
        var kpointBeforeCheckout:Number = Number(_root.虚拟币);
        try {
            _root.虚拟币 = Number(preview.balance) - Number(preview.total);
        } finally {
            var committedKpointLoss:Number =
                kpointBeforeCheckout - Number(_root.虚拟币);
            if (committedKpointLoss > Number(preview.total)) {
                committedKpointLoss = Number(preview.total);
            }
            if (committedKpointLoss > 0 && !isNaN(committedKpointLoss)) {
                org.flashNight.arki.item.PlayerAssetTransaction.recordEffect(
                    "loss", "kpoint", "K点", committedKpointLoss, assetContext);
            }
        }
        _root.商城购物车 = [];
        // durable fence 必须先于 commit：flush 失败时 exact restore 交付/扣款/购物车，
        // 不发布成功 receipt，命令以 commit_pending 交给 Web bulkQuery 对账，
        // 不留"已返回成功、资产未 durable"的崩溃丢失窗口（存盘风暴止血专项 A①）。
        if (!org.flashNight.arki.item.PlayerAssetTransaction.flushStrongSaveNow()) {
            var checkoutFlushRestored:Boolean =
                org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                    checkoutAssetSnapshot);
            if (checkoutFlushRestored) _root.商城购物车 = checkoutCartBefore;
            org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
                assetTransaction, !checkoutFlushRestored);
            resp.success = false;
            resp.error = "commit_pending";
            return resp;
        }
        org.flashNight.arki.item.PlayerAssetTransaction.commit(assetTransaction);
    } catch (checkoutAssetError) {
        var checkoutRestored:Boolean =
            org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                checkoutAssetSnapshot);
        if (checkoutRestored) _root.商城购物车 = checkoutCartBefore;
        org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
            assetTransaction, !checkoutRestored);
        throw checkoutAssetError;
    }
    try {
        if (_root.soundEffectManager != undefined) {
            _root.soundEffectManager.playSound("收银机.mp3");
        }
    } catch (checkoutSoundError) {
        trace("[KShop] post-commit checkout sound failed: " + checkoutSoundError);
    }
    try {
        if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
            org.flashNight.arki.achievement.AchievementMetrics.record("商城结账次数", 1);
            org.flashNight.arki.achievement.AchievementMetrics.record("商城花费K点", Number(preview.total));
        }
    } catch (checkoutMetricError) {
        trace("[KShop] post-commit checkout metric failed: " + checkoutMetricError);
    }
    resp.success = true;
    resp.v = 1;
    resp.newBalance = _root.虚拟币;
    resp.delivered = preview.purchaseLines;
    resp.cart = [];
    resp.purchased = purchasedSnapshot.purchased;
    resp.purchasedView = purchasedSnapshot.purchasedView;
    resp.purchasedToken = _root.UI系统.商城WebView.purchasedToken;
    // 动态 maxQuantity 依赖本次交付后的情报剩余容量，成功回包必须同步刷新目录。
    try {
        resp.catalog = this.buildCatalog();
    } catch (checkoutCatalogError) {
        // 目录只是提交后投影；失败时保留 success 并要求 Web 重新拉 snapshot。
        resp.refreshDeferred = true;
        trace("[KShop] post-commit checkout catalog failed: " + checkoutCatalogError);
    }
    return resp;
};

_root.gameCommands["shopCheckoutPreview"] = function(params) {
    _root.UI系统.商城WebView.ensureState();
    // 任意新预览请求都先废弃旧 token；畸形新请求也不能让旧计划继续可提交。
    _root.UI系统.商城WebView.checkoutPlan = null;
    var callId = params.callId;
    var result:Object = Number(params.v) == 1
        ? _root.UI系统.商城WebView.buildCheckoutPreview(params.cart, true)
        : {success:false, error:"unsupported_version"};
    result.task = "shop_response";
    result.callId = callId;
    _root.UI系统.商城WebView.sendResponse(result);
};

_root.gameCommands["shopCheckoutCommit"] = function(params) {
    _root.UI系统.商城WebView.ensureState();
    var callId = params.callId;
    var plan:Object = _root.UI系统.商城WebView.checkoutPlan;
    var expectedToken:String = String(params.expectedCheckoutToken || "");
    var resp:Object = {task:"shop_response", callId:callId};
    if (Number(params.v) != 1) {
        resp.success = false;
        resp.error = "unsupported_version";
        _root.UI系统.商城WebView.sendResponse(resp);
        return;
    }
    if (plan == null || expectedToken != String(plan.token)) {
        resp.success = false;
        resp.error = "stale_state";
        _root.UI系统.商城WebView.sendResponse(resp);
        return;
    }
    // token 单次消费。即使后续校验失败也必须重新预览，禁止重放提交。
    _root.UI系统.商城WebView.checkoutPlan = null;
    var requests:Array = [];
    for (var i:Number = 0; i < plan.lines.length; i++) {
        requests.push({idx:plan.lines[i].catalogIndex, qty:plan.lines[i].quantity});
    }
    var current:Object = _root.UI系统.商城WebView.buildCheckoutPreview(requests, false);
    var planMatches:Boolean = current.success && current.purchaseLines.length == plan.lines.length;
    if (planMatches) {
        for (var matchIndex:Number = 0; matchIndex < plan.lines.length; matchIndex++) {
            var oldLine:Object = plan.lines[matchIndex];
            var newLine:Object = current.purchaseLines[matchIndex];
            if (Number(newLine.catalogIndex) != Number(oldLine.catalogIndex)
                    || String(newLine.itemName) != String(oldLine.itemName)
                    || Number(newLine.quantity) != Number(oldLine.quantity)
                    || Number(newLine.unitPrice) != Number(oldLine.unitPrice)
                    || Number(newLine.total) != Number(oldLine.total)) {
                planMatches = false;
                break;
            }
        }
    }
    if (!planMatches || Number(current.balance) != Number(plan.balance)
            || Number(current.total) != Number(plan.total)) {
        resp.success = false;
        resp.error = "stale_state";
    } else if (!current.canCommit) {
        resp.success = false;
        resp.error = String(current.blockingError);
    } else {
        _root.UI系统.商城WebView.finalizeCheckout(current, resp);
    }
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== legacy 结账：只供旧 Flash/旧 Host 入口 ==========
_root.gameCommands["shopCheckout"] = function(params) {
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    var items = (params.cart != undefined && params.cart.length != undefined) ? params.cart : [];
    var callId = params.callId;
    _root.UI系统.商城WebView.log("shopCheckout callId=" + callId + " items=" + items.length);
    var resp = { task: "shop_response", callId: callId };
    var preview:Object = _root.UI系统.商城WebView.buildCheckoutPreview(items, false);
    if (!preview.success) {
        resp.success = false;
        resp.error = String(preview.error);
    } else if (!preview.canCommit) {
        resp.success = false;
        resp.error = String(preview.blockingError);
        resp.balance = Number(preview.balance);
    } else {
        _root.UI系统.商城WebView.finalizeCheckout(preview, resp);
    }
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== 领取 ==========
_root.gameCommands["shopClaim"] = function(params) {
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    var claimIdx = params.purchasedIdx;
    var callId = params.callId;
    _root.UI系统.商城WebView.log("shopClaim callId=" + callId + " idx=" + claimIdx);
    var resp = { task: "shop_response", callId: callId };

    // 单项 claim wire v1：token → canonical snapshot → index 范围 → 该 index 的
    // rowFingerprint exact echo 三重绑定；fingerprint 不符 stale_state 零写。
    if (Number(params.v) != 1) {
        resp.success = false; resp.error = "unsupported_version";
        resp.purchasedToken = _root.UI系统.商城WebView.purchasedToken;
    } else if (String(params.expectedPurchasedToken) != String(_root.UI系统.商城WebView.purchasedToken)) {
        resp.success = false; resp.error = "stale_state";
        resp.purchasedToken = _root.UI系统.商城WebView.purchasedToken;
    } else {
        var purchasedSnapshot:Object = _root.UI系统.商城WebView.buildPurchasedSnapshot();
        if (!purchasedSnapshot.success) {
            resp.success = false;
            resp.error = String(purchasedSnapshot.error);
            resp.purchasedToken = _root.UI系统.商城WebView.purchasedToken;
            _root.UI系统.商城WebView.sendResponse(resp);
            return;
        }
        if (claimIdx < 0 || claimIdx >= purchasedSnapshot.purchased.length) {
            resp.success = false; resp.error = "item_not_found";
            resp.purchasedToken = _root.UI系统.商城WebView.purchasedToken;
            _root.UI系统.商城WebView.sendResponse(resp);
            return;
        }
        if (String(params.expectedRowFingerprint)
                != String(purchasedSnapshot.fingerprints[claimIdx])) {
            resp.success = false; resp.error = "stale_state";
            resp.purchasedToken = _root.UI系统.商城WebView.purchasedToken;
            _root.UI系统.商城WebView.sendResponse(resp);
            return;
        }
        var item = purchasedSnapshot.purchased[claimIdx];
        var itemName = item[1];
        var qty = Number(item[4]);

        var claimContext:Object = {
            source:"kshop_claim", reason:"legacy_claim", mergeScope:"operation"
        };
        var claimAssetSnapshot:Object =
            org.flashNight.arki.item.ItemUtil.capturePlayerAssetSnapshot();
        var claimPurchasedBefore:Array = _root.商城已购买物品.slice();
        var claimTokenBefore:String =
            String(_root.UI系统.商城WebView.purchasedToken);
        var claimTransaction:Object =
            org.flashNight.arki.item.PlayerAssetTransaction.begin(claimContext);
        var claimSucceeded:Boolean = false;
        var claimAttemptToken:String = String(_root.UI系统.商城WebView.purchasedToken);
        try {
            // 入包与待领取记录移除共享存档权威；缺少存档系统时不得开始交付。
            org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(
                _root.存档系统);
            // claimIdx 是可变数组下标；在任何可能部分入包的调用前轮换 one-shot token，
            // listener fault/未知响应后旧请求只能 stale，不能误领下一项或重复获得。
            claimAttemptToken = _root.UI系统.商城WebView.rotatePurchasedToken();
            if (org.flashNight.arki.item.ItemUtil.singleAcquire(itemName, qty, claimContext)) {
                _root.商城已购买物品.splice(claimIdx, 1);
                // durable fence 先于 commit：入包与待领取移除完成后先确认落盘；
                // flush 失败 exact restore 资产/待领取/token 并回 commit_pending，
                // 成功 receipt 只在 durable 之后发布（存盘风暴止血专项 A①）。
                if (!org.flashNight.arki.item.PlayerAssetTransaction.flushStrongSaveNow()) {
                    var claimFlushRestored:Boolean =
                        org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                            claimAssetSnapshot);
                    if (claimFlushRestored) {
                        _root.商城已购买物品 = claimPurchasedBefore;
                        _root.UI系统.商城WebView.purchasedToken = claimTokenBefore;
                    }
                    org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
                        claimTransaction, !claimFlushRestored);
                    resp.success = false;
                    resp.error = "commit_pending";
                    resp.purchasedToken =
                        String(_root.UI系统.商城WebView.purchasedToken);
                } else {
                    org.flashNight.arki.item.PlayerAssetTransaction.commit(
                        claimTransaction);
                    claimSucceeded = true;
                }
            } else {
                if (!org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                        claimAssetSnapshot)) throw "claim_acquire_rollback_incomplete";
                org.flashNight.arki.item.PlayerAssetTransaction.rollback(claimTransaction);
                resp.success = false;
                resp.error = org.flashNight.arki.item.ItemUtil.isInformation(itemName)
                    ? "destination_full" : "inventory_full";
                resp.purchasedToken = claimAttemptToken;
            }
        } catch (claimAssetError) {
            var claimRestored:Boolean =
                org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                    claimAssetSnapshot);
            if (claimRestored) {
                _root.商城已购买物品 = claimPurchasedBefore;
                _root.UI系统.商城WebView.purchasedToken = claimTokenBefore;
            }
            org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
                claimTransaction, !claimRestored);
            throw claimAssetError;
        }
        if (claimSucceeded) {
            // 可选投影与埋点必须晚于资产 finality，不纳入异常结算 catch。
            resp.success = true;
            resp.purchasedToken = claimAttemptToken;
            try {
                purchasedSnapshot.purchased.splice(claimIdx, 1);
                purchasedSnapshot.purchasedView.splice(claimIdx, 1);
                for (var purchasedIndex:Number = claimIdx;
                        purchasedIndex < purchasedSnapshot.purchasedView.length; purchasedIndex++) {
                    purchasedSnapshot.purchasedView[purchasedIndex].purchasedIdx = purchasedIndex;
                }
                resp.purchased = purchasedSnapshot.purchased;
                resp.purchasedView = purchasedSnapshot.purchasedView;
                resp.catalog = _root.UI系统.商城WebView.buildCatalog();
            } catch (claimProjectionError) {
                resp.refreshDeferred = true;
                trace("[KShop] post-commit claim projection failed: "
                    + claimProjectionError);
            }
            try {
                if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
                    org.flashNight.arki.achievement.AchievementMetrics.record("商城领取次数", 1);
                }
            } catch (claimMetricError) {
                trace("[KShop] post-commit claim metric failed: " + claimMetricError);
            }
        }
    }
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== 保存购物车 ==========
_root.gameCommands["shopSaveCart"] = function(params) {
    _root.UI系统.商城WebView.ensureState();
    var cart = (params.cart != undefined && params.cart.length != undefined) ? params.cart : [];
    var callId = params.callId;
    _root.UI系统.商城WebView.log("shopSaveCart callId=" + callId + " items=" + cart.length);
    if (cart.length > 40) {
        _root.UI系统.商城WebView.sendResponse({task:"shop_response", callId:callId,
            success:false, error:"invalid_payload"});
        return;
    }
    _root.商城购物车 = [];
    var savedCart:Array = [];
    for (var i = 0; i < cart.length; i++) {
        var idx = Number(cart[i].idx);
        var qty = Number(cart[i].qty);
        if (isNaN(idx) || idx < 0 || idx >= _root.kshop_list.length) continue;
        if (isNaN(qty) || qty <= 0 || qty != Math.floor(qty)) continue;
        var entry = _root.kshop_list[idx];
        var maximum:Number = _root.UI系统.商城WebView.getPurchaseLimit(String(entry.item));
        if (maximum <= 0) continue;
        if (qty > maximum) qty = maximum;
        _root.商城购物车.push([entry.id, entry.item, entry.type, entry.price, qty]);
        savedCart.push({idx:idx, qty:qty});
    }
    // Plan A audit: shopSaveCart 写 _root.商城购物车（save-relevant）。
    // 删除原本的 _root.保存购物车() 子层 flush（仅写 cart 子层 SOL，与 mydata 顶层
    // 长期 desync 风险）。R1 步骤 6：dirty setter 收敛 canonical markDirty()，
    // 随后 requestSave("shop.cart_edit") 300ms trailing 合并：连续编辑被合并；
    // 后续 checkout/claim 走 PAT strict fence 一次性写完整 mydata；玩家离开商城面板
    // 时 shopPanelClose requestSave 兜底 + SceneChanged hook unconditional flushNow 兜底。
    _root.存档系统.markDirty();
    _root.存档系统.requestSave("shop.cart_edit");
    var resp = { task: "shop_response", callId: callId, success: true, v:1, cart:savedCart };
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== legacy 待领取批收尾：整批原子 shopClaimBatch ==========
// 第三轮裁决 §1.3 十二步状态机：lookup 先于一切；全或无 {0,K}；一个 batch
// receipt；批尾一次 PAT durable fence；durable 后只做可降级投影，绝不回滚。
_root.gameCommands["shopClaimBatch"] = function(params) {
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    var callId = params.callId;
    var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
    _root.UI系统.商城WebView.log("shopClaimBatch callId=" + callId);
    var resp = { task:"shop_response", callId:callId };
    var respondFailure = function(code:String):Void {
        resp.success = false;
        resp.error = code;
        resp.purchasedToken = String(_root.UI系统.商城WebView.purchasedToken);
        _root.UI系统.商城WebView.sendResponse(resp);
    };
    // 1. exact envelope、operationId 与 receipt lane 校验；lookup prior。
    if (Number(params.v) != 1) { respondFailure("unsupported_version"); return; }
    var batchOperationId:String = params.batchOperationId == undefined
        ? "" : String(params.batchOperationId);
    if (!support.isValidBatchOperationId(batchOperationId)) {
        respondFailure("invalid_operation_id");
        return;
    }
    var expectedBatchToken:String = params.expectedPurchasedToken == undefined
        ? "" : String(params.expectedPurchasedToken);
    if (!support.isValidPurchasedToken(expectedBatchToken)) {
        respondFailure("invalid_payload");
        return;
    }
    var batchReplayOnly:Boolean = params.replayOnly === true;
    var rawBatchRows = params.rows;
    if (!(rawBatchRows instanceof Array) || rawBatchRows.length < 1
            || rawBatchRows.length > support.MAX_BATCH_ROWS) {
        respondFailure("invalid_payload");
        return;
    }
    var requestRows:Array = [];
    var requestRowSeen:Object = {};
    for (var requestRowIndex:Number = 0; requestRowIndex < rawBatchRows.length;
            requestRowIndex++) {
        if (support.parseRowFingerprint(rawBatchRows[requestRowIndex]) == null) {
            respondFailure("invalid_payload");
            return;
        }
        var requestFingerprint:String = String(rawBatchRows[requestRowIndex]);
        if (requestRowSeen[requestFingerprint] === true) {
            respondFailure("row_duplicate");
            return;
        }
        requestRowSeen[requestFingerprint] = true;
        requestRows.push(requestFingerprint);
    }
    var laneState:Object = support.ensureLane();
    if (!laneState.ok || laneState.quarantined === true) {
        respondFailure("batch_lane_quarantined");
        return;
    }
    var batchLane:Object = laneState.lane;
    var priorReceipt:Object = support.lookupReceipt(batchLane, batchOperationId);
    if (priorReceipt != null) {
        // 同 id 任何字段不同：operation_conflict，零写不存盘。
        if (!support.receiptMatchesRequest(priorReceipt, expectedBatchToken, requestRows)) {
            respondFailure("operation_conflict");
            return;
        }
        // 同 id 同完整请求：返回首次 immutable result；只读投影当前 authority。
        resp.success = true;
        resp.v = 1;
        resp.batchOperationId = batchOperationId;
        resp.policy = "atomic";
        resp.replayed = true;
        resp.committedPurchasedToken = String(priorReceipt.committedPurchasedToken);
        resp.resultRows = [];
        for (var replayRowIndex:Number = 0;
                replayRowIndex < priorReceipt.request.rows.length; replayRowIndex++) {
            resp.resultRows.push({
                rowFingerprint:String(priorReceipt.request.rows[replayRowIndex]),
                status:"claimed"
            });
        }
        resp.purchasedToken = String(_root.UI系统.商城WebView.purchasedToken);
        try {
            var replaySnapshot:Object = _root.UI系统.商城WebView.buildPurchasedSnapshot();
            if (!replaySnapshot.success) throw new Error(String(replaySnapshot.error));
            resp.purchased = replaySnapshot.purchased;
            resp.purchasedView = replaySnapshot.purchasedView;
            resp.catalog = _root.UI系统.商城WebView.buildCatalog();
        } catch (replayProjectionError) {
            resp.refreshDeferred = true;
            trace("[KShop] replay projection failed: " + replayProjectionError);
        }
        _root.UI系统.商城WebView.sendResponse(resp);
        return;
    }
    // 2. replayOnly 无 prior → stale_state，立即返回：零写零 fence。
    if (batchReplayOnly) { respondFailure("stale_state"); return; }
    // 3. fresh token 校验；canonical snapshot；解析全部 fingerprint。
    if (expectedBatchToken != String(_root.UI系统.商城WebView.purchasedToken)) {
        respondFailure("stale_state");
        return;
    }
    var batchSnapshot:Object = _root.UI系统.商城WebView.buildPurchasedSnapshot();
    if (!batchSnapshot.success) {
        respondFailure(String(batchSnapshot.error));
        return;
    }
    var resolvedIndices:Array = [];
    var lastResolvedIndex:Number = -1;
    for (var resolveIndex:Number = 0; resolveIndex < requestRows.length; resolveIndex++) {
        var resolvedHit = batchSnapshot.fingerprintIndex[requestRows[resolveIndex]];
        if (resolvedHit == undefined) { respondFailure("unknown_row"); return; }
        var resolvedPreIndex:Number = Number(resolvedHit);
        // 顺序是 operation identity：必须严格递增，拒绝静默排序。
        if (resolvedPreIndex <= lastResolvedIndex) {
            respondFailure("row_order_invalid");
            return;
        }
        lastResolvedIndex = resolvedPreIndex;
        resolvedIndices.push(resolvedPreIndex);
    }
    // 4. aggregate acquire plan；ItemUtil.require 纯预检。任一容量不足整批
    //    零写，且 token 不轮换。
    var batchAcquireItems:Array = [];
    var informationNeed:Object = {};
    for (var planIndex:Number = 0; planIndex < resolvedIndices.length; planIndex++) {
        var planRow:Object = batchSnapshot.purchased[Number(resolvedIndices[planIndex])];
        var planItemName:String = String(planRow[1]);
        var planQuantity:Number = Number(planRow[4]);
        if (org.flashNight.arki.item.ItemUtil.isEquipment(planItemName)) {
            for (var planInstance:Number = 0; planInstance < planQuantity; planInstance++) {
                batchAcquireItems.push({name:planItemName, value:1});
            }
        } else {
            batchAcquireItems.push({name:planItemName, value:planQuantity});
        }
        if (org.flashNight.arki.item.ItemUtil.isInformation(planItemName)) {
            informationNeed[planItemName] =
                Number(informationNeed[planItemName] || 0) + planQuantity;
        }
    }
    var batchCapacityError:String = "inventory_full";
    if (org.flashNight.arki.item.ItemUtil.require(batchAcquireItems) == null) {
        for (var fullInformation:String in informationNeed) {
            if (Number(informationNeed[fullInformation])
                    > org.flashNight.arki.item.ItemUtil.getInformationRemaining(
                        fullInformation)) {
                batchCapacityError = "destination_full";
                break;
            }
        }
        respondFailure(batchCapacityError);
        return;
    }
    // 128 上限非淘汰：满时新 batch fail-closed，单项 claim 不受影响。
    if (!support.canRecordReceipt(batchLane)) {
        respondFailure("batch_receipt_ledger_full");
        return;
    }
    // 5. capture：玩家资产、原 purchased 数组、原 token、K receipt lane、dirty。
    var batchContext:Object = {
        source:"kshop_claim", reason:"legacy_claim_batch", mergeScope:"operation"
    };
    var batchAssetSnapshot:Object =
        org.flashNight.arki.item.ItemUtil.capturePlayerAssetSnapshot();
    var batchPurchasedBefore:Array = _root.商城已购买物品.slice();
    var batchTokenBefore:String = String(_root.UI系统.商城WebView.purchasedToken);
    var batchReceiptsBefore:Array = batchLane.receipts.slice();
    var batchTransaction:Object =
        org.flashNight.arki.item.PlayerAssetTransaction.begin(batchContext);
    var batchAttemptToken:String = batchTokenBefore;
    var batchSucceeded:Boolean = false;
    try {
        // 6. 标脏；在第一个可能 mutation 之前 rotate token。
        org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(
            _root.存档系统);
        batchAttemptToken = _root.UI系统.商城WebView.rotatePurchasedToken();
        // 7. 一次 aggregate acquire；失败时 exact restore（含 token）。
        if (!org.flashNight.arki.item.ItemUtil.acquire(batchAcquireItems, batchContext)) {
            if (!org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                    batchAssetSnapshot)) throw "batch_acquire_rollback_incomplete";
            _root.商城已购买物品 = batchPurchasedBefore;
            _root.UI系统.商城WebView.purchasedToken = batchTokenBefore;
            batchLane.receipts = batchReceiptsBefore;
            org.flashNight.arki.item.PlayerAssetTransaction.rollback(batchTransaction);
            resp.success = false;
            resp.error = "acquire_failed";
            resp.purchasedToken = batchTokenBefore;
            _root.UI系统.商城WebView.sendResponse(resp);
            return;
        }
        // 8. 按冻结 pre-index 降序 splice；响应顺序仍按请求顺序。
        for (var spliceIndex:Number = resolvedIndices.length - 1;
                spliceIndex >= 0; spliceIndex--) {
            _root.商城已购买物品.splice(Number(resolvedIndices[spliceIndex]), 1);
        }
        // 9. 记录一个 batch receipt（与资产/list 同快照，先于 fence）。
        if (!support.recordReceipt(batchLane, support.buildReceipt(
                batchOperationId, expectedBatchToken, requestRows, batchAttemptToken))) {
            throw new Error("kshop_batch_receipt_record_failed");
        }
        // 10. durable fence 恰好一次，先于 commit（存盘风暴止血专项 A① 同构）。
        if (!org.flashNight.arki.item.PlayerAssetTransaction.flushStrongSaveNow()) {
            // 11. false/throw：恢复 capture，丢弃未发布 PAT frame，commit_pending。
            var batchFlushRestored:Boolean =
                org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                    batchAssetSnapshot);
            if (batchFlushRestored) {
                _root.商城已购买物品 = batchPurchasedBefore;
                _root.UI系统.商城WebView.purchasedToken = batchTokenBefore;
                batchLane.receipts = batchReceiptsBefore;
            }
            org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
                batchTransaction, !batchFlushRestored);
            resp.success = false;
            resp.error = "commit_pending";
            resp.purchasedToken = String(_root.UI系统.商城WebView.purchasedToken);
            _root.UI系统.商城WebView.sendResponse(resp);
            return;
        }
        // 12. true：操作已 durable，随后 commit；之后只做可降级投影。
        org.flashNight.arki.item.PlayerAssetTransaction.commit(batchTransaction);
        batchSucceeded = true;
    } catch (batchAssetError) {
        var batchRestored:Boolean =
            org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(
                batchAssetSnapshot);
        if (batchRestored) {
            _root.商城已购买物品 = batchPurchasedBefore;
            _root.UI系统.商城WebView.purchasedToken = batchTokenBefore;
            batchLane.receipts = batchReceiptsBefore;
        }
        org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(
            batchTransaction, !batchRestored);
        throw batchAssetError;
    }
    if (batchSucceeded) {
        resp.success = true;
        resp.v = 1;
        resp.batchOperationId = batchOperationId;
        resp.policy = "atomic";
        resp.replayed = false;
        resp.committedPurchasedToken = batchAttemptToken;
        resp.resultRows = [];
        for (var resultIndex:Number = 0; resultIndex < requestRows.length; resultIndex++) {
            resp.resultRows.push({
                rowFingerprint:String(requestRows[resultIndex]),
                status:"claimed"
            });
        }
        resp.purchasedToken = batchAttemptToken;
        // durable 后的投影/埋点只走 unknown/reconcile，不做 pre-state rollback。
        try {
            var postSnapshot:Object = _root.UI系统.商城WebView.buildPurchasedSnapshot();
            if (!postSnapshot.success) throw new Error(String(postSnapshot.error));
            resp.purchased = postSnapshot.purchased;
            resp.purchasedView = postSnapshot.purchasedView;
            resp.catalog = _root.UI系统.商城WebView.buildCatalog();
        } catch (batchProjectionError) {
            resp.refreshDeferred = true;
            trace("[KShop] post-commit claimBatch projection failed: "
                + batchProjectionError);
        }
        try {
            if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
                org.flashNight.arki.achievement.AchievementMetrics.record(
                    "商城领取次数", requestRows.length);
            }
        } catch (batchMetricError) {
            trace("[KShop] post-commit claimBatch metric failed: " + batchMetricError);
        }
        _root.UI系统.商城WebView.sendResponse(resp);
    }
};

// ========== 物品注释（Bridge 到 WebView） ==========
// 仅商城面板使用，其他场景走原有 Flash 注释框
_root.gameCommands["shopTooltip"] = function(params) {
    var idx = Number(params.idx);
    var callId = params.callId;

    if (isNaN(idx) || idx < 0 || idx >= _root.kshop_list.length) {
        var errResp = { task: "shop_response", callId: callId, success: false, error: "invalid_idx" };
        _root.UI系统.商城WebView.sendResponse(errResp);
        return;
    }

    var entry = _root.kshop_list[idx];
    var itemName = entry.item;
    var tt = _root.Web物品注释HTML(itemName);
    var attrs = _root.根据物品名查找全部属性(itemName);
    if (tt == null || attrs == undefined) {
        _root.UI系统.商城WebView.sendResponse({ task: "shop_response", callId: callId, success: false, error: "item_not_found" });
        return;
    }
    _root.UI系统.商城WebView.sendResponse({
        task: "shop_response",
        callId: callId,
        success: true,
        descHTML: tt.descHTML,
        introHTML: tt.introHTML,
        tooltipInput: tt.tooltipInput,
        itemName: itemName,
        displayname: _root.UI系统.商城WebView.projectLegacyIdentityField(tt.displayname, String(itemName)),
        iconName: _root.UI系统.商城WebView.projectLegacyIdentityField(attrs[1], String(itemName))
    });
};

// ========== 情报 Web 面板运行态状态 ==========
// 正式情报 Web panel 向 Flash 读取收集值、解密等级、玩家名和已持久化击杀记录；正文与怪物基础属性由 Launcher/C# 读取。
_root.gameCommands["intelligenceState"] = function(params) {
    var callId = params.callId;
    var values = {};
    if (_root.收集品栏 != undefined && _root.收集品栏.情报 != undefined &&
        typeof(_root.收集品栏.情报.toObject) == "function") {
        values = _root.收集品栏.情报.toObject();
    }

    var decryptLevel = 0;
    if (_root.主角被动技能 != undefined && _root.主角被动技能.解密 != undefined &&
        _root.主角被动技能.解密.启用) {
        decryptLevel = Number(_root.主角被动技能.解密.等级);
        if (isNaN(decryptLevel)) decryptLevel = 0;
    }

    var pcName = "";
    if (_root.角色名 != undefined) pcName = String(_root.角色名);

    var kills = {};
    if (_root.killStats != undefined && _root.killStats.byType != undefined) {
        for (var unitKey:String in _root.killStats.byType) {
            var killCount:Number = Number(_root.killStats.byType[unitKey]);
            if (isFinite(killCount) && killCount > 0) kills[unitKey] = Math.floor(killCount);
        }
    }

    var resp = {
        task: "intelligence_response",
        callId: callId,
        success: true,
        values: values,
        decryptLevel: decryptLevel,
        pcName: pcName,
        kills: kills
    };
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== 情报 Web 面板物品注释 ==========
// 与 shopTooltip 共用 _root.Web物品注释HTML（定义于 UI交互_鸡蛋_fs_aka_物品图标注释.as），本文件只做 response 包封。
_root.gameCommands["intelligenceTooltip"] = function(params) {
    var callId = params.callId;
    var itemName = String(params.itemName || "");
    var tt = _root.Web物品注释HTML(itemName);
    if (tt == null) {
        _root.UI系统.商城WebView.sendResponse({ task: "intelligence_response", callId: callId, success: false, itemName: itemName, error: "item_not_found" });
        return;
    }
    _root.UI系统.商城WebView.sendResponse({
        task: "intelligence_response",
        callId: callId,
        success: true,
        itemName: itemName,
        displayname: tt.displayname,
        descHTML: tt.descHTML,
        introHTML: tt.introHTML,
        tooltipInput: tt.tooltipInput
    });
};

// 黑市鉴定（匿名影子测试）：揭晓/注释释放复用同一权威注释源 Web物品注释HTML。
// 与 intelligenceTooltip 同构，只换 response task 标签以保持 C# 侧域路由干净。
_root.gameCommands["blackmarketTooltip"] = function(params) {
    var callId = params.callId;
    var itemName = String(params.itemName || "");
    var tt = _root.Web物品注释HTML(itemName);
    if (tt == null) {
        _root.UI系统.商城WebView.sendResponse({ task: "blackmarket_response", callId: callId, success: false, itemName: itemName, error: "item_not_found" });
        return;
    }
    _root.UI系统.商城WebView.sendResponse({
        task: "blackmarket_response",
        callId: callId,
        success: true,
        itemName: itemName,
        displayname: tt.displayname,
        descHTML: tt.descHTML,
        introHTML: tt.introHTML,
        tooltipInput: tt.tooltipInput
    });
};

// O1 临时软锁观测：由 feature-gated blackmarket heartbeat 低频触发。
// 只读取明确 owner、loot 车道类别与帧序号；不改 pause/scene/socket/loot/业务状态，也不含 watchdog。
_root.gameCommands["blackmarketObservation"] = function(params) {
    var frameSequence:Number = _root.帧计时器 != undefined
        ? Number(_root.帧计时器.当前帧数) : -1;
    if (isNaN(frameSequence) || frameSequence < 0) frameSequence = -1;
    _root.UI系统.商城WebView.sendResponse({
        task: "blackmarket_response",
        callId: params.callId,
        success: true,
        observationTuple: {
            v: 1,
            businessOwner: "blackmarket.observation",
            pauseOwner: org.flashNight.arki.pause.PauseManager.getObservationOwner(),
            sceneOwner: org.flashNight.arki.scene.StageRunSession.getObservationOwner(),
            lootLane: org.flashNight.arki.item.LootContainerService.getObservationLane(),
            rewardInboxActive: org.flashNight.arki.item.RewardInboxService.hasActiveAuthority(),
            frameSequence: frameSequence
        }
    });
};
