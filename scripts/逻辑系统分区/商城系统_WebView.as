// 商城系统_WebView.as — WebView 面板侧商城命令
// JSON 序列化器挂到 _root.UI系统 命名空间，确保 gameCommands 闭包能访问且不污染 root 顶层
// 使用 LiteJSON 而非 FastJSON：FastJSON 按对象身份缓存，同一数组引用内容变化后仍返回旧字符串
_root.UI系统 = _root.UI系统 || {};
_root.UI系统.商城WebView = _root.UI系统.商城WebView || {};
_root.UI系统.商城WebView.retiredShops = _root.UI系统.商城WebView.retiredShops || {};
_root.UI系统.商城WebView.retiredShopOrder = _root.UI系统.商城WebView.retiredShopOrder || [];
_root.UI系统.商城WebView.json = new LiteJSON();
_root.UI系统.商城WebView.purchasedTokenSeq = Number(_root.UI系统.商城WebView.purchasedTokenSeq) || 0;
_root.UI系统.商城WebView.checkoutSeq = Number(_root.UI系统.商城WebView.checkoutSeq) || 0;
_root.UI系统.商城WebView.checkoutPlan = null;
_root.UI系统.商城WebView.rotatePurchasedToken = function():String {
    this.purchasedTokenSeq++;
    this.purchasedToken = "shop" + getTimer() + "." + this.purchasedTokenSeq;
    return this.purchasedToken;
};
if (_root.UI系统.商城WebView.pendingShop == null) _root.UI系统.商城WebView.rotatePurchasedToken();
// 暂停 lease id（由 PauseManager.lease 返回；undefined 表示当前未持有 lease）
_root.UI系统.商城WebView.pauseLeaseId = undefined;
// JSON/AS2 Number 安全域内的单行技术护栏；不是设计配额。装备与情报另受动态容量约束。
_root.UI系统.商城WebView.maxStackPurchaseQuantity = 999999;
_root.UI系统.商城WebView.maxCartLines = 40;
_root.UI系统.商城WebView.maxRecoveredCartLines = 256;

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
    // 明确的前置拒绝也可能丢回包。同档断线后只允许原操作查据。
    if (resp.task == "shop_response" && resp.success === false && resp.shopOperation != null
            && resp.error != "commit_pending" && resp.error != "reconcile_required"
            && this.pendingShop == null && this.bound(resp.shopOperation)) {
        this.rejectedShop = {operation:resp.shopOperation, owner:_root.存档系统};
    }
    _root.server.sendSocketMessage(_root.UI系统.商城WebView.json.stringifySafe(resp));
};

// 商城交易的写资格来自 Host 上次核验过的列表。slot 可能复用，必须同时匹配 saveId。
// 此处只持有一笔领域操作。存储状态、未知结果查询和写互斥均由 SaveManager 管理。
_root.UI系统.商城WebView.shopBinding = function():Object {
    var status:Object = org.flashNight.neur.Server.SaveManager.getInstance().saveStatus();
    if (status == null || status.slot !== _root.savePath || typeof status.saveId != "string"
            || status.saveId.length != 32 || !(status.rev > 0)) return null;
    return {slot:status.slot, saveId:status.saveId};
};

_root.UI系统.商城WebView.bound = function(operation:Object):Boolean {
    var binding:Object = this.shopBinding();
    return binding != null && operation != null
        && operation.saveId === binding.saveId && operation.slot === binding.slot;
};

_root.UI系统.商城WebView.sameOperation = function(a:Object, b:Object):Boolean {
    if (a == null || b == null || a.kind !== b.kind || a.id !== b.id
            || a.slot !== b.slot || a.saveId !== b.saveId) return false;
    if (a.kind != "claimBatch") return true;
    if (a.request == null || b.request == null || b.request.v !== 1 || !(b.request.rows instanceof Array)) return false;
    return org.flashNight.arki.item.KShopLegacyClaimSupport.receiptMatchesRequest(
        {request:a.request}, b.request.expectedPurchasedToken, b.request.rows);
};

_root.UI系统.商城WebView.shopOperationKey = function(op:Object):String {
    if (op == null || typeof op != "object" || typeof op.slot != "string" || op.slot.length == 0
            || typeof op.saveId != "string" || op.saveId.length != 32
            || (op.kind !== "checkout" && op.kind !== "claim" && op.kind !== "claimBatch")
            || !org.flashNight.arki.item.KShopLegacyClaimSupport.isValidBatchOperationId(op.id)) return "";
    return "shop|" + op.kind + "|" + op.slot + "|" + op.saveId + "|" + op.id;
};

_root.UI系统.商城WebView.isValidShopProbe = function(op:Object):Boolean {
    if (this.shopOperationKey(op) == "") return false;
    if (op.kind != "claimBatch") return true;
    var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
    var request:Object = op.request;
    if (request == null || typeof request != "object" || request.v !== 1
            || !support.isValidPurchasedToken(request.expectedPurchasedToken)
            || !(request.rows instanceof Array) || request.rows.length < 1
            || request.rows.length > support.MAX_BATCH_ROWS) return false;
    var seen:Object = {};
    for (var i:Number = 0; i < request.rows.length; i++) {
        var row = request.rows[i];
        if (support.parseRowFingerprint(row) == null || seen["row|" + row] === true) return false;
        seen["row|" + row] = true;
    }
    return true;
};

_root.UI系统.商城WebView.cloneShopOperation = function(op:Object):Object {
    var copy:Object = {id:op.id, kind:op.kind, slot:op.slot, saveId:op.saveId};
    if (op.kind == "claimBatch") {
        copy.request = {v:1, expectedPurchasedToken:op.request.expectedPurchasedToken, rows:op.request.rows.slice()};
    }
    return copy;
};

// 迟到的批次按身份拦截，即使改了行也不能复用已作废的 ID。查询结论仍须精确匹配请求。
_root.UI系统.商城WebView.isRetiredShop = function(op:Object):Boolean {
    var key:String = this.shopOperationKey(op);
    if (key == "") return false;
    var entry:Object = this.retiredShops[key];
    return entry != null && entry.owner === _root.存档系统 && entry.operation != null
        && entry.operation.kind === op.kind && entry.operation.id === op.id
        && entry.operation.slot === op.slot && entry.operation.saveId === op.saveId;
};

// 只查已结清的结果。活跃交易的内存里已经有待提交回执，绝不能把它当作提交证明。
_root.UI系统.商城WebView.shopOutcome = function(operation:Object):String {
    if (this.pendingShop != null || !this.bound(operation)) return "";
    if (operation.kind == "claimBatch") {
        if (operation.request == null || operation.request.v !== 1 || !(operation.request.rows instanceof Array)) return "";
        var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
        var lane:Object = support.normalizeLane(_root._saveExt == null ? null : _root._saveExt.kshopClaimBatch);
        var receipt:Object = lane.ok ? support.lookupReceipt(lane.lane, operation.id) : null;
        if (receipt != null && operation.request.rows instanceof Array
                && support.receiptMatchesRequest(receipt, operation.request.expectedPurchasedToken,
                    operation.request.rows)) return "confirmed";
    } else {
        var last:Object = _root._saveExt == null ? null : _root._saveExt.kshopLast;
        if (org.flashNight.arki.item.KShopLegacyClaimSupport.isValidLastReceipt(last)
                && this.sameOperation(last.operation, operation)) return "confirmed";
    }
    var entry:Object = this.retiredShops[this.shopOperationKey(operation)];
    if (entry != null && entry.owner === _root.存档系统
            && this.sameOperation(entry.operation, operation)) return "not_committed";
    if (this.rejectedShop != null && this.rejectedShop.owner === _root.存档系统
            && this.sameOperation(this.rejectedShop.operation, operation)) return "not_committed";
    return "";
};

// 仅在原档空闲且无持久化证据冲突时，先封住迟到请求，再答复未提交。
_root.UI系统.商城WebView.retireUnseenShop = function(probe:Object):String {
    var save = org.flashNight.neur.Server.SaveManager.getInstance();
    if (this.pendingShop != null || save.hasProtectedCommit()) return "";
    var status:Object = save.saveStatus();
    if (status == null || status.phase == "reconnecting" || status.phase == "transfer"
            || org.flashNight.arki.item.PlayerAssetTransaction.current() != null
            || !this.bound(probe) || !this.isValidShopProbe(probe)) return "";
    var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
    if (probe.kind == "claimBatch") {
        var lane:Object = support.normalizeLane(_root._saveExt == null ? null : _root._saveExt.kshopClaimBatch);
        if (lane.ok !== true || lane.quarantined === true || support.lookupReceipt(lane.lane, probe.id) != null) return "";
    } else {
        var last:Object = _root._saveExt == null ? null : _root._saveExt.kshopLast;
        if (last != null && (!support.isValidLastReceipt(last) || this.sameOperation(last.operation, probe))) return "";
    }
    var key:String = this.shopOperationKey(probe);
    var existing:Object = this.retiredShops[key];
    if (existing != null && existing.owner === _root.存档系统) {
        return this.sameOperation(existing.operation, probe) ? "not_committed" : "";
    }
    var entry:Object = {operation:this.cloneShopOperation(probe), owner:_root.存档系统};
    if (existing == null) this.retiredShopOrder.push(key);
    this.retiredShops[key] = entry;
    while (this.retiredShopOrder.length > 64) delete this.retiredShops[this.retiredShopOrder.shift()];
    this.rejectedShop = entry;
    return "not_committed";
};

_root.UI系统.商城WebView.admitShop = function(params:Object, kind:String):Boolean {
    var op:Object = params.shopOperation;
    var error:String = "";
    if (this.pendingShop != null) {
        error = "commit_pending";
    } else if (!org.flashNight.neur.Server.SaveManager.getInstance().canBeginCheckpoint()) {
        // Host 将 busy 记作未提交。已有回执的重放只能查询原笔。
        error = this.shopOutcome(op) == "confirmed" ? "reconcile_required" : "busy";
    } else if (!this.bound(op) || op.kind !== kind
            || (kind != "claimBatch" && !org.flashNight.arki.item.KShopLegacyClaimSupport.isValidBatchOperationId(op.id))) {
        error = "stale_binding";
    } else if (kind != "claimBatch") {
        var last:Object = _root._saveExt == null ? null : _root._saveExt.kshopLast;
        // 未来或损坏的回执不能用新操作盖掉。业务重发只能核对，不再投递。
        if (last != null && !org.flashNight.arki.item.KShopLegacyClaimSupport.isValidLastReceipt(last)) {
            error = "shop_receipt_invalid";
        }
        else if (this.shopOutcome(op) != "") error = "reconcile_required";
    } else if (this.isRetiredShop(op)) {
        error = "reconcile_required";
    }
    if (error == "") return true;
    this.sendResponse({task:"shop_response", callId:params.callId, success:false, error:error,
        shopOperation:op});
    return false;
};

_root.UI系统.商城WebView.shopContext = function(resp:Object, assetContext:Object):Object {
    var op:Object = resp.shopOperation;
    if (this.pendingShop != null || !this.bound(op)
            || !org.flashNight.neur.Server.SaveManager.getInstance().canBeginCheckpoint()) return null;
    assetContext.operationId = op.id;
    var ctx:Object = {view:this, operation:op, response:resp, owner:_root.存档系统,
        role:String(_root.角色名), cart:_root.商城购物车, purchased:_root.商城已购买物品,
        token:this.purchasedToken, previousExt:_root._saveExt,
        key:op.kind == "claimBatch" ? "kshopClaimBatch" : "kshopLast"};
    ctx.hadField = ctx.previousExt != null && Object.prototype.hasOwnProperty.call(ctx.previousExt, ctx.key);
    if (ctx.hadField) ctx.before = ctx.previousExt[ctx.key];
    this.pendingShop = ctx;
    try {
        ctx.assets = org.flashNight.arki.item.ItemUtil.capturePlayerAssetSnapshot();
        if (ctx.owner !== _root.存档系统 || !this.bound(op)
                || !org.flashNight.neur.Server.SaveManager.getInstance().canBeginCheckpoint()) {
            this.pendingShop = null;
            return null;
        }
        ctx.transaction = org.flashNight.arki.item.PlayerAssetTransaction.begin(assetContext);
    } catch (openError) {
        this.pendingShop = null;
        try { this.log("shopContext failed: " + openError); } catch (logError) {}
        return null;
    }
    return ctx;
};

// 暂存字段采用替换写。撤销时只还原本次持有的字段，其他领域的变化不得被覆盖。
_root.UI系统.商城WebView.restoreShop = function(ctx:Object):Boolean {
    if (this.pendingShop !== ctx || !this.bound(ctx.operation) || ctx.owner !== _root.存档系统
            || ctx.role !== String(_root.角色名)) return false;
    if (ctx.ext != null && !(ctx.previousExt == null && _root._saveExt === ctx.previousExt)) {
        if (_root._saveExt !== ctx.ext) return false;
        if (ctx.hadField) ctx.ext[ctx.key] = ctx.before;
        else delete ctx.ext[ctx.key];
        if (Object.prototype.hasOwnProperty.call(ctx.ext, ctx.key) !== ctx.hadField
                || (ctx.hadField && ctx.ext[ctx.key] !== ctx.before)) return false;
    }
    _root.商城购物车 = ctx.cart;
    _root.商城已购买物品 = ctx.purchased;
    this.purchasedToken = ctx.token;
    if (!org.flashNight.arki.item.ItemUtil.restorePlayerAssetSnapshot(ctx.assets)) return false;
    return _root.商城购物车 === ctx.cart && _root.商城已购买物品 === ctx.purchased
        && this.purchasedToken === ctx.token && _root.存档系统 === ctx.owner && this.bound(ctx.operation);
};

// 受理前拒绝或业务异常。未受理的 transaction 仍在栈上，恢复失败时保留占用。
_root.UI系统.商城WebView.rejectShop = function(ctx:Object, code:String):Object {
    var resp:Object = ctx.response;
    resp.success = false;
    resp.error = "commit_pending";
    if (ctx.accepted === true || ctx.transaction.state == "durable_pending" || !this.restoreShop(ctx)) return resp;
    org.flashNight.arki.item.PlayerAssetTransaction.settleAfterException(ctx.transaction, false);
    if (ctx.transaction.state != "rolled_back") return resp;
    resp.error = code;
    if (ctx.operation.kind != "checkout") resp.purchasedToken = ctx.token;
    this.rejectedShop = {operation:ctx.operation, owner:ctx.owner};
    this.pendingShop = null;
    return resp;
};

_root.UI系统.商城WebView.submitShop = function(ctx:Object, reason:String):Boolean {
    if (this.pendingShop !== ctx || !this.bound(ctx.operation) || _root.存档系统 !== ctx.owner
            || ctx.role !== String(_root.角色名) || (ctx.previousExt != null && ctx.previousExt !== _root._saveExt))
        return false;
    if (_root._saveExt == null) _root._saveExt = {};
    ctx.ext = _root._saveExt;
    var candidate:Object = ctx.operation.kind == "claimBatch"
        ? ctx.lane : {v:1, operation:ctx.operation};
    ctx.candidate = candidate;
    ctx.ext[ctx.key] = candidate;
    if (ctx.ext[ctx.key] !== candidate) return false;
    var result:String = org.flashNight.neur.Server.SaveManager.getInstance().checkpoint(reason, {
        kind:"asset", operationId:ctx.operation.id, attempt:1, transaction:ctx.transaction,
        context:ctx, settle:this.settleShop, done:this.finishShop});
    ctx.accepted = result === "pending";
    return ctx.accepted;
};

_root.UI系统.商城WebView.settleShop = function(status:String, ctx:Object):Boolean {
    var view:Object = ctx.view;
    if (view.pendingShop !== ctx || !view.bound(ctx.operation) || ctx.owner !== _root.存档系统
            || ctx.role !== String(_root.角色名) || (status != "confirmed" && status != "not_committed")) return false;
    if (ctx.settled != undefined) return ctx.settled === status;
    var committed:Boolean = status == "confirmed";
    if (committed && (_root._saveExt !== ctx.ext || ctx.ext[ctx.key] !== ctx.candidate)) return false;
    if (!committed && !ctx.restored) {
        if (!view.restoreShop(ctx)) return false;
        ctx.restored = true;
    }
    if (ctx.transaction.state == "durable_pending") {
        org.flashNight.arki.item.PlayerAssetTransaction.finishDurable(ctx.transaction, committed);
    }
    if (ctx.transaction.state != (committed ? "committed" : "rolled_back")) return false;
    ctx.settled = status;
    return true;
};

_root.UI系统.商城WebView.finishShop = function(status:String, proof:Object, ctx:Object):Void {
    var view:Object = ctx.view;
    if (view.pendingShop !== ctx || ctx.settled !== status || !view.bound(ctx.operation)
            || ctx.owner !== _root.存档系统 || ctx.role !== String(_root.角色名)
            || proof == null || proof.operationId !== ctx.operation.id || proof.attempt !== 1
            || proof.saveId !== ctx.operation.saveId || proof.slot !== ctx.operation.slot) return;
    if (status == "not_committed") view.rejectedShop = {operation:ctx.operation, owner:ctx.owner};
    view.pendingShop = null;
    var resp:Object = ctx.response;
    if (status == "confirmed") {
        view.projectShop(ctx);
    } else {
        resp.success = false;
        resp.error = "not_committed";
        if (ctx.operation.kind != "checkout") resp.purchasedToken = ctx.token;
    }
    if (proof.replyLive === true) view.sendResponse(resp);
};

_root.UI系统.商城WebView.projectShop = function(ctx:Object):Void {
    var resp:Object = ctx.response;
    var kind:String = ctx.operation.kind;
    resp.success = true;
    resp.purchasedToken = this.purchasedToken;
    if (kind == "checkout") {
        resp.v = 1;
        resp.newBalance = _root.虚拟币;
        resp.delivered = ctx.preview.purchaseLines;
        resp.cart = [];
    } else if (kind == "claimBatch") {
        resp.v = 1;
        resp.batchOperationId = ctx.operation.id;
        resp.policy = "atomic";
        resp.replayed = false;
        resp.committedPurchasedToken = this.purchasedToken;
        resp.resultRows = [];
        for (var i:Number = 0; i < ctx.rows.length; i++) {
            resp.resultRows.push({rowFingerprint:String(ctx.rows[i]), status:"claimed"});
        }
    }
    try {
        var snapshot:Object = this.buildPurchasedSnapshot();
        if (!snapshot.success) throw new Error(String(snapshot.error));
        resp.purchased = snapshot.purchased;
        resp.purchasedView = snapshot.purchasedView;
        resp.catalog = this.buildCatalog();
    } catch (projectionError) {
        resp.refreshDeferred = true;
        trace("[KShop] confirmed; projection deferred: " + projectionError);
    }
    try {
        if (kind == "checkout" && _root.soundEffectManager != undefined) {
            _root.soundEffectManager.playSound("收银机.mp3");
        }
    } catch (soundError) { trace("[KShop] post-commit sound failed: " + soundError); }
    try {
        if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
            if (kind == "checkout") {
                org.flashNight.arki.achievement.AchievementMetrics.record("商城结账次数", 1);
                org.flashNight.arki.achievement.AchievementMetrics.record("商城花费K点", Number(ctx.preview.total));
            } else {
                org.flashNight.arki.achievement.AchievementMetrics.record("商城领取次数",
                    kind == "claimBatch" ? ctx.rows.length : 1);
            }
        }
    } catch (metricError) { trace("[KShop] post-commit metric failed: " + metricError); }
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
    // 无待确认交易或受保护提交时，关窗可合并请求保存。结账与领取只认各自的回执。
    if (_root.UI系统.商城WebView.pendingShop == null && !org.flashNight.neur.Server.SaveManager.getInstance().hasProtectedCommit()) {
        _root.存档系统.requestSave("shop.panel_close");
    }
    if (_root.UI系统.商城WebView.pauseLeaseId !== undefined) {
        org.flashNight.arki.pause.PauseManager.releaseLease(_root.UI系统.商城WebView.pauseLeaseId);
        _root.UI系统.商城WebView.pauseLeaseId = undefined;
    }
};

// ========== 批量查询 ==========
_root.gameCommands["shopBulkQuery"] = function(params) {
    var view:Object = _root.UI系统.商城WebView;
    var binding:Object = view.shopBinding();
    var probe:Object = params.shopProbe;
    var outcome:String = "";
    // 未决期间不读候选列表、不换令牌。普通刷新没有交易结论。
    if (view.pendingShop != null || org.flashNight.neur.Server.SaveManager.getInstance().hasProtectedCommit()
            || binding == null || (probe != null && !view.bound(probe))) {
        view.sendResponse({task:"shop_response", callId:params.callId, success:false, error:"commit_pending"});
        return;
    }
    if (probe != null) {
        outcome = view.shopOutcome(probe);
        if (outcome == "") outcome = view.retireUnseenShop(probe);
        if (outcome == "") {
            view.sendResponse({task:"shop_response", callId:params.callId, success:false, error:"commit_pending"});
            return;
        }
    }
    if (_root.商城购物车 != undefined && !(_root.商城购物车 instanceof Array)) {
        _root.UI系统.商城WebView.sendResponse({task:"shop_response", callId:params.callId, success:false, error:"invalid_legacy_cart"});
        return;
    }
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    // bulkQuery 是 purchased-list snapshot 边界：铸新 token，让旧 Web 会话的 index 失效。
    _root.UI系统.商城WebView.rotatePurchasedToken();
    var callId = params.callId;
    _root.UI系统.商城WebView.log("shopBulkQuery callId=" + callId + " kshop_list.length=" + _root.kshop_list.length);
    if (_root.商城购物车.length > _root.UI系统.商城WebView.maxRecoveredCartLines) {
        _root.UI系统.商城WebView.sendResponse({task:"shop_response", callId:callId, success:false, error:"invalid_legacy_cart"});
        return;
    }
    var catalog:Array = _root.UI系统.商城WebView.buildCatalog();
    // 将旧格式购物车转为 idx 格式（M2: 精确匹配 + first-match 回退）
    var cartMigrated = [];
    var cartAdjusted:Boolean = false;
    var seenCartIndexes:Object = {};
    for (var c = 0; c < _root.商城购物车.length; c++) {
        var cartItem = _root.商城购物车[c];
        if (!(cartItem instanceof Array) || cartItem.length < 2) {
            _root.UI系统.商城WebView.sendResponse({task:"shop_response", callId:callId, success:false, error:"invalid_legacy_cart"});
            return;
        }
        var matched = -1;
        for (var k = 0; k < _root.kshop_list.length; k++) {
            if (_root.kshop_list[k].id == cartItem[0]) {
                if (matched < 0) matched = k;
                if (_root.kshop_list[k].type == cartItem[2]) { matched = k; break; }
            }
        }
        var migratedQuantity:Number = Number(cartItem[cartItem.length - 1]);
        if (matched < 0 || seenCartIndexes[matched] == true || !isFinite(migratedQuantity)
                || migratedQuantity < 1 || migratedQuantity != Math.floor(migratedQuantity)) {
            _root.UI系统.商城WebView.sendResponse({task:"shop_response", callId:callId, success:false, error:"invalid_legacy_cart"});
            return;
        }
        seenCartIndexes[matched] = true;
        var migratedMaximum:Number = _root.UI系统.商城WebView.getPurchaseLimit(String(_root.kshop_list[matched].item));
        if (migratedQuantity > migratedMaximum) {
            migratedQuantity = migratedMaximum;
            cartAdjusted = true;
        }
        if (migratedQuantity > 0) cartMigrated.push({idx:matched, qty:migratedQuantity});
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
    resp.shopBinding = binding;
    if (probe != null) resp.shopResult = {operation:probe, status:outcome};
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

_root.UI系统.商城WebView.buildCheckoutAcquireItems = function(lines:Array, compact:Boolean):Array {
    var result:Array = [];
    for (var i:Number = 0; i < lines.length; i++) {
        var line:Object = lines[i];
        if (line.itemKind == "equipment") {
            if (compact === true) {
                result.push({name:line.itemName, value:1, instanceCount:Number(line.quantity)});
                continue;
            }
            for (var instance:Number = 0; instance < Number(line.quantity); instance++) {
                result.push({name:line.itemName, value:1});
            }
        } else {
            result.push({name:line.itemName, value:Number(line.quantity)});
        }
    }
    return result;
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
    var capacity:Object = org.flashNight.arki.item.ItemUtil.summarizeShopAcquire(
        this.buildCheckoutAcquireItems(lines, true), null);
    var enoughSpace:Boolean = capacity.enough;
    // Per-row limits assume the other rows stay fixed. A full bag can therefore
    // give an otherwise deliverable information row a zero marginal capacity.
    var capacityError:String = capacity.missingCollection > 0 ? "destination_full" : "inventory_full";
    for (var boundIndex:Number = 0; boundIndex < lines.length; boundIndex++) {
        var bounded:Object = lines[boundIndex];
        var otherTotal:Number = total - Number(bounded.total);
        var remaining:Number = balance - otherTotal;
        var maxAffordable:Number = bounded.unitPrice <= 0
            ? Number(bounded.maxQuantity)
            : Math.max(0, Math.min(Number(bounded.maxQuantity), Math.floor(remaining / Number(bounded.unitPrice))));
        bounded.maxAffordable = maxAffordable;
        var bound:Object = org.flashNight.arki.item.ItemUtil.shopCapacityBound(
            capacity, bounded.itemName, bounded.quantity, bounded.maxQuantity);
        bounded.maxByCapacity = bound.maximum;
        bounded.maxPurchasable = Math.min(maxAffordable, Number(bounded.maxByCapacity));
    }
    var token:String = "";
    if (issueToken) {
        this.checkoutSeq++;
        token = "kcheckout" + getTimer() + "." + this.checkoutSeq;
        this.checkoutPlan = {token:token, binding:this.shopBinding(), owner:_root.存档系统, balance:balance, total:total, lines:lines};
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
    var ctx:Object = this.shopContext(resp, assetContext);
    if (ctx == null) { resp.success = false; resp.error = "busy"; return resp; }
    ctx.preview = preview;
    try {
        // 交付、扣 K 点与清购物车之前直接标脏；存档系统缺失时保持零写。
        org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(
            ctx.owner);
        if (!org.flashNight.arki.item.ItemUtil.acquire(
                this.buildCheckoutAcquireItems(preview.purchaseLines), assetContext)) {
            return this.rejectShop(ctx, String(preview.blockingError || "inventory_full"));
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
        if (Number(_root.虚拟币) != Number(preview.projectedBalance)
                || !this.submitShop(ctx, "shop.checkout")) return this.rejectShop(ctx, "not_committed");
        return null;
    } catch (checkoutAssetError) {
        this.rejectShop(ctx, "not_committed");
        try { this.sendResponse(resp); } catch (replyError) {}
        throw checkoutAssetError;
    }
};

_root.gameCommands["shopCheckoutPreview"] = function(params) {
    if (_root.UI系统.商城WebView.pendingShop != null) {
        _root.UI系统.商城WebView.sendResponse({task:"shop_response", callId:params.callId, success:false, error:"busy"});
        return;
    }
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
    if (!_root.UI系统.商城WebView.admitShop(params, "checkout")) return;
    _root.UI系统.商城WebView.ensureState();
    var callId = params.callId;
    var plan:Object = _root.UI系统.商城WebView.checkoutPlan;
    var expectedToken:String = String(params.expectedCheckoutToken || "");
    var resp:Object = {task:"shop_response", callId:callId};
    resp.shopOperation = params.shopOperation;
    if (Number(params.v) != 1) {
        resp.success = false;
        resp.error = "unsupported_version";
        _root.UI系统.商城WebView.sendResponse(resp);
        return;
    }
    if (plan == null || plan.owner !== _root.存档系统 || !_root.UI系统.商城WebView.bound(plan.binding)
            || expectedToken != String(plan.token)) {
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
        if (_root.UI系统.商城WebView.finalizeCheckout(current, resp) == null) return;
    }
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== legacy 结账：只供旧 Flash/旧 Host 入口 ==========
_root.gameCommands["shopCheckout"] = function(params) {
    if (!_root.UI系统.商城WebView.admitShop(params, "checkout")) return;
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    var items = (params.cart != undefined && params.cart.length != undefined) ? params.cart : [];
    var callId = params.callId;
    _root.UI系统.商城WebView.log("shopCheckout callId=" + callId + " items=" + items.length);
    var resp = { task: "shop_response", callId: callId };
    resp.shopOperation = params.shopOperation;
    var preview:Object = _root.UI系统.商城WebView.buildCheckoutPreview(items, false);
    if (!preview.success) {
        resp.success = false;
        resp.error = String(preview.error);
    } else if (!preview.canCommit) {
        resp.success = false;
        resp.error = String(preview.blockingError);
        resp.balance = Number(preview.balance);
    } else {
        if (_root.UI系统.商城WebView.finalizeCheckout(preview, resp) == null) return;
    }
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== 领取 ==========
_root.gameCommands["shopClaim"] = function(params) {
    if (!_root.UI系统.商城WebView.admitShop(params, "claim")) return;
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    var claimIdx = params.purchasedIdx;
    var callId = params.callId;
    _root.UI系统.商城WebView.log("shopClaim callId=" + callId + " idx=" + claimIdx);
    var resp = { task: "shop_response", callId: callId };
    resp.shopOperation = params.shopOperation;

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
        var view:Object = _root.UI系统.商城WebView;
        var ctx:Object = view.shopContext(resp, claimContext);
        if (ctx == null) { resp.success = false; resp.error = "busy"; view.sendResponse(resp); return; }
        try {
            org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(ctx.owner);
            view.rotatePurchasedToken();
            if (!org.flashNight.arki.item.ItemUtil.singleAcquire(itemName, qty, claimContext)) {
                view.rejectShop(ctx, org.flashNight.arki.item.ItemUtil.isInformation(itemName)
                    ? "destination_full" : "inventory_full");
            } else {
                _root.商城已购买物品 = ctx.purchased.slice();
                _root.商城已购买物品.splice(claimIdx, 1);
                if (view.submitShop(ctx, "shop.claim")) return;
                view.rejectShop(ctx, "not_committed");
            }
        } catch (claimAssetError) {
            view.rejectShop(ctx, "not_committed");
            try { view.sendResponse(resp); } catch (replyError) {}
            throw claimAssetError;
        }
    }
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== 保存购物车 ==========
_root.gameCommands["shopSaveCart"] = function(params) {
    if (_root.UI系统.商城WebView.pendingShop != null) {
        _root.UI系统.商城WebView.sendResponse({task:"shop_response", callId:params.callId, success:false, error:"busy"});
        return;
    }
    if (!(params.cart instanceof Array) || params.cart.length > _root.UI系统.商城WebView.maxCartLines) {
        _root.UI系统.商城WebView.sendResponse({task:"shop_response", callId:params.callId, success:false, error:"invalid_payload"});
        return;
    }
    _root.UI系统.商城WebView.ensureState();
    var cart:Array = params.cart;
    var callId = params.callId;
    _root.UI系统.商城WebView.log("shopSaveCart callId=" + callId + " items=" + cart.length);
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
    // 成功仅表示已更新购物车草稿。连续编辑合并到完整快照，持久化由存档系统确认。
    _root.存档系统.markDirty();
    _root.存档系统.requestSave("shop.cart_edit");
    var resp = { task: "shop_response", callId: callId, success: true, v:1, cart:savedCart };
    _root.UI系统.商城WebView.sendResponse(resp);
};

// ========== legacy 待领取批收尾：整批原子 shopClaimBatch ==========
// 第三轮裁决 §1.3 十二步状态机：lookup 先于一切；全或无 {0,K}；一个 batch
// 回执和待领列表与资产在同一候选中冻结。确认之前不发布 PAT 回执。
_root.gameCommands["shopClaimBatch"] = function(params) {
    if (!_root.UI系统.商城WebView.admitShop(params, "claimBatch")) return;
    _root.UI系统.商城WebView.ensureState();
    _root.UI系统.商城WebView.checkoutPlan = null;
    var callId = params.callId;
    var support = org.flashNight.arki.item.KShopLegacyClaimSupport;
    _root.UI系统.商城WebView.log("shopClaimBatch callId=" + callId);
    var resp = { task:"shop_response", callId:callId };
    resp.shopOperation = params.shopOperation;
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
    if (params.shopOperation.id !== batchOperationId
            || !support.receiptMatchesRequest({request:params.shopOperation.request}, expectedBatchToken, requestRows)) {
        respondFailure("invalid_payload");
        return;
    }
    var laneState:Object = support.normalizeLane(_root._saveExt == null ? null : _root._saveExt.kshopClaimBatch);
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
    var view:Object = _root.UI系统.商城WebView;
    var ctx:Object = view.shopContext(resp, batchContext);
    if (ctx == null) { respondFailure("busy"); return; }
    ctx.rows = requestRows;
    ctx.lane = batchLane;
    try {
        org.flashNight.arki.item.PlayerAssetTransaction.markDirtyRequired(ctx.owner);
        var batchAttemptToken:String = view.rotatePurchasedToken();
        if (!org.flashNight.arki.item.ItemUtil.acquire(batchAcquireItems, batchContext)) {
            view.rejectShop(ctx, "acquire_failed");
        } else {
            _root.商城已购买物品 = ctx.purchased.slice();
            for (var spliceIndex:Number = resolvedIndices.length - 1; spliceIndex >= 0; spliceIndex--) {
                _root.商城已购买物品.splice(Number(resolvedIndices[spliceIndex]), 1);
            }
            if (!support.recordReceipt(batchLane, support.buildReceipt(
                    batchOperationId, expectedBatchToken, requestRows, batchAttemptToken))) {
                throw new Error("kshop_batch_receipt_record_failed");
            }
            if (view.submitShop(ctx, "shop.claim_batch")) return;
            view.rejectShop(ctx, "not_committed");
        }
    } catch (batchAssetError) {
        view.rejectShop(ctx, "not_committed");
        try { view.sendResponse(resp); } catch (replyError) {}
        throw batchAssetError;
    }
    view.sendResponse(resp);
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
