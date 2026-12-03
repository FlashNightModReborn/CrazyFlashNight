import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.item.NpcShopAccessService;
import org.flashNight.arki.item.PlayerAssetTransaction;
import org.flashNight.arki.scene.Cf6Type61Service;
import org.flashNight.gesh.number.NumberUtil;
import org.flashNight.gesh.object.ObjectUtil;

/**
 * 远程补齐材料公共权威服务：
 * 为合成工作台（crafting）与平板基建（tablet）提供统一的 NPC 金币商店报价核算、
 * +30%（向上取整）免跑腿费计算、不可直接购买项说明与一次性防重放原子购买事务。
 *
 * 严格约束：
 * - 只从当前已解锁且情报条件满足的金币 NPC 商店（_root.shops）采购，不伪造非卖品，不自动花费 K 点；
 * - 报价令牌一次性生效，提交前重算真实价格、商店权限与背包容量，状态漂移直接拒绝并要求刷新；
 * - 写入失败或入包不足时恢复完整 PlayerAssetSnapshot 并回滚 PlayerAssetTransaction。
 */
class org.flashNight.arki.item.RemoteProcurementService {
    public static var ERRAND_FEE_PERCENT:Number = 30;
    private static var DEFAULT_PURCHASE_LIMIT:Number = 999;
    private static var _quoteSeq:Number = 0;
    private static var _activeQuotes:Object = {};

    public static function testOnlyReset():Void {
        _quoteSeq = 0;
        _activeQuotes = {};
    }

    public static function computeErrandFee(baseTotal:Number):Number {
        if (!NumberUtil.isSafeNonNegativeInteger(baseTotal) || baseTotal <= 0) return 0;
        return Math.floor((baseTotal * ERRAND_FEE_PERCENT + 99) / 100);
    }

    /**
     * 评估缺失材料列表的可采购方案与不可采购原因。
     * requirements 每项为：{name:String, missingQty:Number, itemKind:String, requiredEnhancement:Number}
     */
    public static function buildQuote(domain:String, scopeKey:String,
            requirements:Array, issueToken:Boolean):Object {
        var normalizedDomain:String = String(domain || "");
        if (normalizedDomain != "crafting" && normalizedDomain != "tablet") {
            return {success:false, error:"invalid_domain"};
        }
        // A fresh preview supersedes even a quote for the same scope when a later check fails.
        if (issueToken === true) delete _activeQuotes[normalizedDomain];
        var buyRateResult:Object = resolveBuyRatePermille();
        if (!buyRateResult.ok) return {success:false, error:String(buyRateResult.error)};
        var buyRatePermille:Number = Number(buyRateResult.rate);

        var balance:Number = Number(_root.金钱);
        if (!NumberUtil.isSafeNonNegativeInteger(balance)) {
            return {success:false, error:"invalid_price"};
        }

        var catalogFailed:Boolean = _root.__boot != undefined && _root.__boot.shopCatalogFailed === true;
        var aggregated:Array = mergeRequirements(requirements);
        var purchasableItems:Array = [];
        var unpurchasableItems:Array = [];
        var shopCountsByKey:Object = {};
        var baseTotal:Number = 0;
        var sigParts:Array = [normalizedDomain, String(scopeKey || ""), String(balance), String(buyRatePermille)];

        for (var i:Number = 0; i < aggregated.length; i++) {
            var req:Object = aggregated[i];
            var itemName:String = String(req.name || "");
            var missingQty:Number = Number(req.missingQty);
            if (itemName == "" || isNaN(missingQty) || missingQty <= 0) continue;

            var itemData:Object = ItemUtil.getRawItemData(itemName);
            var displayName:String = projectIdentityField(itemData == null ? null : itemData.displayname, itemName);
            var icon:String = projectIdentityField(itemData == null ? null : itemData.icon, itemName);
            var itemKind:String = req.itemKind != undefined
                ? String(req.itemKind)
                : (ItemUtil.isEquipment(itemName) ? "equipment" : "stack");

            if (itemData == null) {
                unpurchasableItems.push({
                    name:itemName,
                    displayName:displayName,
                    icon:icon,
                    itemKind:itemKind,
                    missingQty:missingQty,
                    reason:"item_not_found",
                    reasonLabel:"物品配置不存在"
                });
                sigParts.push("u:" + itemName + ":" + missingQty + ":missing");
                continue;
            }

            if (req.requiredEnhancement != undefined && Number(req.requiredEnhancement) > 1) {
                var targetEnh:Number = Number(req.requiredEnhancement);
                unpurchasableItems.push({
                    name:itemName,
                    displayName:displayName,
                    icon:icon,
                    itemKind:itemKind,
                    missingQty:missingQty,
                    reason:"enhancement_required",
                    reasonLabel:"需要强化 +" + String(targetEnh) + " 的成品装备，无法直接购买"
                });
                sigParts.push("u:" + itemName + ":" + missingQty + ":enh:" + targetEnh);
                continue;
            }

            if (catalogFailed) {
                unpurchasableItems.push({
                    name:itemName,
                    displayName:displayName,
                    icon:icon,
                    itemKind:itemKind,
                    missingQty:missingQty,
                    reason:"catalog_unavailable",
                    reasonLabel:"商店目录尚未就绪"
                });
                sigParts.push("u:" + itemName + ":" + missingQty + ":catalog_failed");
                continue;
            }

            var lookup:Object = findBestGoldShopListings(itemName, itemData, buyRatePermille);
            if (!lookup.ok) {
                return {success:false, error:String(lookup.error || "invalid_price")};
            }
            var listings:Array = lookup.unlockedListings;
            var remaining:Number = missingQty;
            var boughtFromShops:Number = 0;

            for (var j:Number = 0; j < listings.length && remaining > 0; j++) {
                var listing:Object = listings[j];
                var allocKey:String = String(listing.shopId) + "#" + String(listing.catalogIndex);
                var usedInKey:Number = Number(shopCountsByKey[allocKey] || 0);
                var availInListing:Number = Number(listing.purchaseLimit) - usedInKey;
                if (availInListing <= 0) continue;

                var takeQty:Number = remaining < availInListing ? remaining : availInListing;
                var lineBase:Number = NumberUtil.multiplySafeNonNegativeIntegers(
                    Number(listing.basePrice), takeQty);
                if (!NumberUtil.isSafeNonNegativeInteger(lineBase)) {
                    return {success:false, error:"invalid_price"};
                }
                var lineTotal:Number = NumberUtil.floorPermille(lineBase, buyRatePermille);
                if (!NumberUtil.isSafeNonNegativeInteger(lineTotal)) {
                    return {success:false, error:"invalid_price"};
                }
                var nextBaseTotal:Number = NumberUtil.addSafeIntegers(baseTotal, lineTotal);
                if (!NumberUtil.isSafeNonNegativeInteger(nextBaseTotal)) {
                    return {success:false, error:"invalid_price"};
                }
                baseTotal = nextBaseTotal;
                shopCountsByKey[allocKey] = usedInKey + takeQty;
                remaining -= takeQty;
                boughtFromShops += takeQty;

                purchasableItems.push({
                    name:itemName,
                    displayName:displayName,
                    icon:icon,
                    itemKind:itemKind,
                    shopId:String(listing.shopId),
                    shopLabel:String(listing.shopLabel),
                    catalogIndex:Number(listing.catalogIndex),
                    quantity:takeQty,
                    basePrice:Number(listing.basePrice),
                    unitPrice:Number(listing.unitPrice),
                    lineTotal:lineTotal
                });
                sigParts.push("p:" + itemName + "@" + allocKey + ":" + takeQty + "=" + lineTotal);
            }

            if (remaining > 0) {
                var blockedInfo:Object = classifyUnpurchasableReason(
                    itemName, remaining, boughtFromShops, lookup);
                unpurchasableItems.push({
                    name:itemName,
                    displayName:displayName,
                    icon:icon,
                    itemKind:itemKind,
                    missingQty:remaining,
                    reason:String(blockedInfo.reason),
                    reasonLabel:String(blockedInfo.reasonLabel)
                });
                sigParts.push("u:" + itemName + ":" + remaining + ":" + String(blockedInfo.reason));
            }
        }

        var errandFee:Number = computeErrandFee(baseTotal);
        if (!NumberUtil.isSafeNonNegativeInteger(errandFee)) {
            return {success:false, error:"invalid_price"};
        }
        var totalCost:Number = NumberUtil.addSafeIntegers(baseTotal, errandFee);
        if (!NumberUtil.isSafeNonNegativeInteger(totalCost)) {
            return {success:false, error:"invalid_price"};
        }

        var canPurchaseAny:Boolean = purchasableItems.length > 0;
        var canAfford:Boolean = balance >= totalCost;
        var canCommit:Boolean = canPurchaseAny && canAfford;
        if (canCommit) {
            var rejection:Object = {};
            if (ItemUtil.require(buildAcquireArray(purchasableItems), rejection) == null) {
                return {success:false, error:String(rejection.error || "inventory_full")};
            }
        }
        var stateSignature:String = sigParts.join("|");
        var quoteToken:String = "";

        if (issueToken === true && canCommit) {
            _quoteSeq++;
            quoteToken = "rpq_" + normalizedDomain + "_" + String(_quoteSeq);
            _activeQuotes[normalizedDomain] = {
                token:quoteToken,
                scopeKey:String(scopeKey || ""),
                stateSignature:stateSignature,
                requirements:cloneRequirements(aggregated),
                items:clonePurchasableItems(purchasableItems),
                baseTotal:baseTotal,
                errandFee:errandFee,
                totalCost:totalCost
            };
        }

        return {
            success:true,
            domain:normalizedDomain,
            buyRatePermille:buyRatePermille,
            errandFeePercent:ERRAND_FEE_PERCENT,
            balance:balance,
            baseTotal:baseTotal,
            errandFee:errandFee,
            totalCost:totalCost,
            canAfford:canAfford,
            canCommit:canCommit,
            quoteToken:quoteToken,
            stateSignature:stateSignature,
            purchasableItems:purchasableItems,
            unpurchasableItems:unpurchasableItems
        };
    }

    public static function commitQuote(domain:String, expectedToken:String,
            expectedScopeKey:String, assetContext:Object):Object {
        var normalizedDomain:String = String(domain || "");
        if (normalizedDomain != "crafting" && normalizedDomain != "tablet") {
            return {success:false, error:"invalid_domain"};
        }
        var token:String = expectedToken == undefined || expectedToken == null
            ? "" : String(expectedToken);
        if (token == "") return {success:false, error:"stale_state"};

        var cached:Object = _activeQuotes[normalizedDomain];
        if (cached == null || String(cached.token) != token
                || String(cached.scopeKey) != String(expectedScopeKey || "")) {
            return {success:false, error:"stale_state"};
        }

        var live:Object = buildQuote(normalizedDomain, expectedScopeKey,
            cached.requirements, false);
        if (live == null || live.success !== true) {
            delete _activeQuotes[normalizedDomain];
            return {success:false, error:String(live == null ? "stale_state" : live.error)};
        }
        if (String(live.stateSignature) != String(cached.stateSignature)
                || Number(live.baseTotal) !== Number(cached.baseTotal)
                || Number(live.errandFee) !== Number(cached.errandFee)
                || Number(live.totalCost) !== Number(cached.totalCost)) {
            delete _activeQuotes[normalizedDomain];
            return {success:false, error:"stale_state"};
        }
        if (!(cached.items instanceof Array) || cached.items.length < 1) {
            delete _activeQuotes[normalizedDomain];
            return {success:false, error:"nothing_purchasable"};
        }
        var totalCost:Number = Number(cached.totalCost);
        var moneyBefore:Number = Number(_root.金钱);
        if (!NumberUtil.isSafeNonNegativeInteger(moneyBefore) || moneyBefore < totalCost) {
            delete _activeQuotes[normalizedDomain];
            return {success:false, error:"insufficient_money"};
        }
        var projectedBalance:Number = NumberUtil.subtractSafeIntegers(moneyBefore, totalCost);
        if (!NumberUtil.isSafeNonNegativeInteger(projectedBalance)) {
            delete _activeQuotes[normalizedDomain];
            return {success:false, error:"invalid_price"};
        }

        // Token 一次性消费：进入真实持久化写入前清除，杜绝重放
        delete _activeQuotes[normalizedDomain];

        var acquireList:Array = buildAcquireArray(cached.items);
        if (acquireList.length < 1) {
            return {success:false, error:"nothing_purchasable"};
        }

        var ctx:Object = assetContext != null ? assetContext : {
            source:"remote_procurement",
            reason:normalizedDomain + "_remote_buy",
            mergeScope:"operation"
        };
        var snapshot:Object = ItemUtil.capturePlayerAssetSnapshot();
        var tx:Object = PlayerAssetTransaction.begin(ctx);
        var committedOk:Boolean = false;
        var errorCode:String = "commit_failed";

        try {
            PlayerAssetTransaction.markDirtyRequired(_root.存档系统);
            if (!ItemUtil.acquire(acquireList, ctx)) {
                var rejectedRestored:Boolean = ItemUtil.restorePlayerAssetSnapshot(snapshot);
                PlayerAssetTransaction.settleAfterException(tx, !rejectedRestored);
                return {success:false, error:rejectedRestored ? "inventory_full" : "commit_failed"};
            }
            var beforeDeduct:Number = Number(_root.金钱);
            try {
                _root.金钱 = projectedBalance;
            } finally {
                var actualLoss:Number = beforeDeduct - Number(_root.金钱);
                if (actualLoss > totalCost) actualLoss = totalCost;
                if (actualLoss > 0 && !isNaN(actualLoss)) {
                    PlayerAssetTransaction.recordEffect("loss", "money", "金钱", actualLoss, ctx);
                }
            }
            PlayerAssetTransaction.commit(tx);
            committedOk = true;
        } catch (commitError) {
            var restored:Boolean = ItemUtil.restorePlayerAssetSnapshot(snapshot);
            PlayerAssetTransaction.settleAfterException(tx, !restored);
            committedOk = false;
            errorCode = "commit_failed";
        }

        if (!committedOk) {
            return {success:false, error:errorCode};
        }

        try {
            if (org.flashNight.arki.achievement.AchievementMetrics != undefined) {
                org.flashNight.arki.achievement.AchievementMetrics.record("购买物品次数", 1);
                org.flashNight.arki.achievement.AchievementMetrics.record("购买花费金币", totalCost);
            }
        } catch (metricErr) {
            trace("[RemoteProcurement] metric failed: " + metricErr);
        }
        try {
            if (_root.soundEffectManager != undefined) {
                _root.soundEffectManager.playSound("收银机.mp3");
            }
        } catch (soundErr) {
            trace("[RemoteProcurement] sound failed: " + soundErr);
        }

        return {
            success:true,
            domain:normalizedDomain,
            purchasedItems:clonePurchasableItems(cached.items),
            baseTotal:Number(cached.baseTotal),
            errandFee:Number(cached.errandFee),
            errandFeePercent:ERRAND_FEE_PERCENT,
            totalCost:totalCost,
            balance:Number(_root.金钱)
        };
    }

    private static function mergeRequirements(requirements:Array):Array {
        var merged:Array = [];
        var byKey:Object = {};
        if (!(requirements instanceof Array)) return merged;
        for (var i:Number = 0; i < requirements.length; i++) {
            var r:Object = requirements[i];
            if (r == null) continue;
            var name:String = String(r.name || "");
            var qty:Number = Number(r.missingQty);
            if (name == "" || isNaN(qty) || qty <= 0) continue;
            qty = Math.floor(qty);
            var enh:Number = r.requiredEnhancement == undefined ? 0 : Number(r.requiredEnhancement);
            if (isNaN(enh) || enh < 0) enh = 0;
            var key:String = "$" + name + ":" + String(enh > 1 ? enh : 0);
            if (byKey[key] == undefined) {
                var entry:Object = {
                    name:name,
                    missingQty:qty,
                    itemKind:r.itemKind,
                    requiredEnhancement:enh
                };
                byKey[key] = entry;
                merged.push(entry);
            } else {
                byKey[key].missingQty += qty;
            }
        }
        return merged;
    }

    private static function resolveBuyRatePermille():Object {
        var view:Object = _root.UI系统 == undefined ? null : _root.UI系统.NPC商店WebView;
        if (view != undefined && typeof view.getBuyRatePermille == "function") {
            var rate:Number = Number(view.getBuyRatePermille());
            if (!NumberUtil.isSafeNonNegativeInteger(rate)) {
                return {ok:false, error:"invalid_price"};
            }
            return {ok:true, rate:rate};
        }
        return {ok:true, rate:1000};
    }

    private static function findBestGoldShopListings(itemName:String,
            itemData:Object, buyRatePermille:Number):Object {
        var unlockedListings:Array = [];
        var lockedShops:Array = [];
        var lockedInfos:Array = [];
        var shops:Object = _root.shops;
        if (shops != undefined && shops != null) {
            var view:Object = _root.UI系统 == undefined ? null : _root.UI系统.NPC商店WebView;
            var shopIds:Array = [];
            for (var sid:String in shops) {
                if (ObjectUtil.isInternalKey(sid)) continue;
                shopIds.push(String(sid));
            }
            shopIds.sort();

            for (var s:Number = 0; s < shopIds.length; s++) {
                var shopId:String = shopIds[s];
                var shopCatalog:Object = shops[shopId];
                if (shopCatalog == null || typeof shopCatalog != "object"
                        || shopCatalog instanceof Array) continue;

                var idxKeys:Array = [];
                for (var rawIdxKey:String in shopCatalog) {
                    if (ObjectUtil.isInternalKey(rawIdxKey)) continue;
                    var idxNum:Number = Number(rawIdxKey);
                    if (isNaN(idxNum) || idxNum < 0 || Math.floor(idxNum) != idxNum) continue;
                    idxKeys.push(idxNum);
                }
                idxKeys.sort(Array.NUMERIC);

                for (var k:Number = 0; k < idxKeys.length; k++) {
                    var catalogIndex:Number = idxKeys[k];
                    var resolved:Object = resolveEntryFallback(shopId, shopCatalog, catalogIndex, view);
                    if (resolved == null || String(resolved.itemName) != itemName) continue;

                    var shopLabel:String = resolveShopLabel(shopId);
                    var shopAccessible:Boolean = Cf6Type61Service.shopAllowed(shopId) === true
                        && NpcShopAccessService.canAccess(shopId) === true;
                    if (!shopAccessible) {
                        lockedShops.push(shopLabel);
                        continue;
                    }

                    var requiredInfo:String = typeof resolved.raw == "string"
                            || resolved.raw.requiredInfo == undefined
                        ? "" : String(resolved.raw.requiredInfo);
                    if (requiredInfo != "") {
                        var ownedInfo:Number = _root.收集品栏 == undefined
                                || _root.收集品栏.情报 == undefined
                            ? 0 : Number(_root.收集品栏.情报.getValue(requiredInfo));
                        if (isNaN(ownedInfo) || ownedInfo <= 0) {
                            lockedInfos.push({shopLabel:shopLabel, infoName:requiredInfo});
                            continue;
                        }
                    }

                    var basePrice:Number = Number(itemData.price);
                    if (!NumberUtil.isSafeNonNegativeInteger(basePrice)) {
                        return {ok:false, error:"invalid_price"};
                    }
                    var unitPrice:Number = NumberUtil.floorPermille(basePrice, buyRatePermille);
                    if (!NumberUtil.isSafeNonNegativeInteger(unitPrice)) {
                        return {ok:false, error:"invalid_price"};
                    }
                    var purchaseLimit:Number = resolvePurchaseLimit(resolved, itemName, view);
                    if (purchaseLimit <= 0) continue;

                    unlockedListings.push({
                        shopId:shopId,
                        shopLabel:shopLabel,
                        catalogIndex:catalogIndex,
                        basePrice:basePrice,
                        unitPrice:unitPrice,
                        purchaseLimit:purchaseLimit
                    });
                }
            }
        }

        unlockedListings.sort(function(a:Object, b:Object):Number {
            if (a.basePrice != b.basePrice) return Number(a.basePrice) - Number(b.basePrice);
            if (a.shopId != b.shopId) return a.shopId < b.shopId ? -1 : 1;
            return Number(a.catalogIndex) - Number(b.catalogIndex);
        });

        return {
            ok:true,
            unlockedListings:unlockedListings,
            lockedShops:lockedShops,
            lockedInfos:lockedInfos
        };
    }

    private static function resolveEntryFallback(shopId:String, shopCatalog:Object,
            catalogIndex:Number, view:Object):Object {
        if (view != undefined && typeof view.resolveSaleEntry == "function") {
            return view.resolveSaleEntry(shopId, catalogIndex);
        }
        var raw = shopCatalog[String(catalogIndex)];
        if (raw == undefined || raw == null) return null;
        if (typeof raw == "string") {
            return {raw:raw, itemName:String(raw)};
        }
        if (typeof raw == "object" && typeof raw.name == "string" && raw.name != "") {
            return {raw:raw, itemName:String(raw.name)};
        }
        return null;
    }

    private static function resolvePurchaseLimit(resolved:Object, itemName:String, view:Object):Number {
        var limit:Number = DEFAULT_PURCHASE_LIMIT;
        if (view != undefined && typeof view.getPurchaseLimit == "function") {
            limit = Number(view.getPurchaseLimit(resolved));
        } else if (resolved != null && resolved.raw != null && typeof resolved.raw != "string"
                && resolved.raw.purchaseLimit != undefined) {
            limit = Number(resolved.raw.purchaseLimit);
        } else if (ItemUtil.isEquipment(itemName)) {
            limit = 1;
        }
        if (isNaN(limit) || !isFinite(limit) || limit < 0) return 0;
        return Math.floor(limit);
    }

    private static function resolveShopLabel(shopId:String):String {
        if (_root.shopLayouts != undefined && _root.shopLayouts[shopId] != null
                && _root.shopLayouts[shopId].title != undefined) {
            var title:String = String(_root.shopLayouts[shopId].title);
            if (hasVisibleChars(title)) return title;
        }
        return shopId;
    }

    private static function classifyUnpurchasableReason(itemName:String, remaining:Number,
            boughtFromShops:Number, lookup:Object):Object {
        if (boughtFromShops > 0) {
            return {
                reason:"purchase_limit",
                reasonLabel:"超出可购商店限购上限（还缺 " + String(remaining) + "）"
            };
        }
        if (lookup.lockedInfos instanceof Array && lookup.lockedInfos.length > 0) {
            var firstInfo:Object = lookup.lockedInfos[0];
            return {
                reason:"info_locked",
                reasonLabel:"需解锁情报「" + String(firstInfo.infoName) + "」（" + String(firstInfo.shopLabel) + "）"
            };
        }
        if (lookup.lockedShops instanceof Array && lookup.lockedShops.length > 0) {
            return {
                reason:"shop_locked",
                reasonLabel:"售卖商店「" + String(lookup.lockedShops[0]) + "」当前未解锁"
            };
        }
        if (isSoldInKShop(itemName)) {
            return {
                reason:"kshop_only",
                reasonLabel:"仅在 K 点商城出售（不自动消耗 K 点）"
            };
        }
        return {
            reason:"no_gold_shop",
            reasonLabel:"无金币 NPC 商店出售（需关卡掉落或合成获取）"
        };
    }

    private static function isSoldInKShop(itemName:String):Boolean {
        var list = _root.kshop_list;
        if (!(list instanceof Array)) return false;
        for (var i:Number = 0; i < list.length; i++) {
            var entry:Object = list[i];
            if (entry != null && String(entry.item || "") == itemName) {
                return true;
            }
        }
        return false;
    }

    private static function buildAcquireArray(items:Array):Array {
        var list:Array = [];
        for (var i:Number = 0; i < items.length; i++) {
            var entry:Object = items[i];
            if (entry == null) continue;
            var name:String = String(entry.name || "");
            var qty:Number = Number(entry.quantity);
            if (name == "" || isNaN(qty) || qty <= 0) continue;
            if (ItemUtil.isEquipment(name)) {
                for (var c:Number = 0; c < qty; c++) {
                    list.push({name:name, value:1});
                }
            } else {
                list.push({name:name, value:qty});
            }
        }
        return list;
    }

    private static function projectIdentityField(value, fallback:String):String {
        if (value == undefined || value == null) return fallback;
        var text:String = String(value);
        if (!hasVisibleChars(text)) return fallback;
        return text;
    }

    private static function hasVisibleChars(text:String):Boolean {
        if (text == undefined || text == null) return false;
        var str:String = String(text);
        var len:Number = str.length;
        for (var i:Number = 0; i < len; i++) {
            if (str.charCodeAt(i) > 32) return true;
        }
        return false;
    }

    private static function cloneRequirements(list:Array):Array {
        var out:Array = [];
        for (var i:Number = 0; i < list.length; i++) {
            var r:Object = list[i];
            out.push({
                name:String(r.name),
                missingQty:Number(r.missingQty),
                itemKind:r.itemKind,
                requiredEnhancement:Number(r.requiredEnhancement || 0)
            });
        }
        return out;
    }

    private static function clonePurchasableItems(list:Array):Array {
        var out:Array = [];
        for (var i:Number = 0; i < list.length; i++) {
            var item:Object = list[i];
            out.push({
                name:String(item.name),
                displayName:String(item.displayName),
                icon:String(item.icon),
                itemKind:String(item.itemKind),
                shopId:String(item.shopId),
                shopLabel:String(item.shopLabel),
                catalogIndex:Number(item.catalogIndex),
                quantity:Number(item.quantity),
                basePrice:Number(item.basePrice),
                unitPrice:Number(item.unitPrice),
                lineTotal:Number(item.lineTotal)
            });
        }
        return out;
    }
}
