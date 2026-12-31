/**
 * KShop runtime reliability primitives.
 *
 * KShopRequestMux owns the WebView-session callId namespace and validates response channels.
 * KShopWriteCoordinator serializes saveCart/checkoutCommit/legacy claim, coalesces cart saves
 * and forces bulkQuery reconciliation after any ambiguous write result. checkoutPreview stays
 * read-only outside the write owner; checkoutCommit consumes an AS2-issued opaque plan token.
 */
(function(root, factory) {
    'use strict';
    var shared = typeof module !== 'undefined' && module.exports
        ? require('./panel-runtime.js') : root && root.PanelRuntime;
    var api = factory(shared);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.KShopRequestMux = api.KShopRequestMux;
        root.KShopWriteCoordinator = api.KShopWriteCoordinator;
        root.KShopProtocol = api.KShopProtocol;
    }
})(typeof window !== 'undefined' ? window : globalThis, function(PanelRuntime) {
    'use strict';
    if (!PanelRuntime || !PanelRuntime.PanelRequestMux) throw new Error('PanelRuntime is required');
    var NAVIGATION_CALL_ID_PATTERN = /^[A-Za-z0-9._-]{1,96}$/;
    var PANEL_INSTANCE_PATTERN = /^[A-Za-z0-9._~-]{1,128}$/;
    var NAVIGATION_WATCHDOG_MS = 6500;
    var MAX_CART_LINES = 40;
    var MAX_RECOVERED_CART_LINES = 256;
    var NAVIGATION_FAILURES = {
        invalid_payload:true, stale_source:true, navigation_unavailable:true,
        access_denied:true, source_not_settled:true, admission_failed:true,
        timeout:true, busy:true, return_unavailable:true
    };

    function KShopRequestMux(options) {
        options = options || {};
        this._mux = new PanelRuntime.PanelRequestMux({
            send:options.send,
            setTimer:options.setTimer,
            clearTimer:options.clearTimer,
            timeoutMs:options.timeoutMs,
            sessionNonce:options.sessionNonce,
            callPrefix:'wb',
            router:options.router || PanelRuntime.sharedResponseRouter,
            onProtocolError:options.onProtocolError,
            validateSession:function(session) {
                return !!session && session.ownerPanel === 'kshop'
                    && /^[A-Za-z0-9._~-]{1,128}$/.test(String(session.panelInstanceId || ''));
            },
            createMessage:function(context) {
                var message = PanelRuntime.copyOwn(context.payload);
                message.type = 'panel';
                message.panel = 'kshop';
                message.panelInstanceId = context.session.panelInstanceId;
                message.cmd = context.entry.cmd;
                message.callId = context.entry.callId;
                if (context.entry.metadata.channel === 'inventory') message.domain = 'inventory';
                else if (Object.prototype.hasOwnProperty.call(message, 'domain')) delete message.domain;
                return message;
            },
            validateResponse:function(data, entry) {
                if (!data || data.type !== 'panel_resp' || data.callId !== entry.callId) return false;
                if (entry.metadata.channel === 'inventory') {
                    return data.domain === 'inventory' && data.panel === 'kshop'
                        && data.panelInstanceId === entry.session.panelInstanceId
                        && data.cmd === entry.cmd;
                }
                return !Object.prototype.hasOwnProperty.call(data, 'domain')
                    && data.panel === 'kshop'
                    && data.panelInstanceId === entry.session.panelInstanceId
                    && data.cmd === entry.cmd;
            },
            createSynthetic:function(context) {
                return {type:'panel_resp', panel:'kshop',
                    panelInstanceId:context.session.panelInstanceId,
                    callId:context.entry.callId, cmd:context.entry.cmd,
                    success:false, error:context.error, clientSynthetic:true};
            }
        });
    }

    KShopRequestMux.prototype.openSession = function(session) {
        return this._mux.openSession(session || {});
    };

    KShopRequestMux.prototype.closeSession = function() {
        this._mux.closeSession();
    };

    KShopRequestMux.prototype.request = function(channel, cmd, payload, callback) {
        channel = channel || 'shop';
        if (channel !== 'shop' && channel !== 'inventory') throw new Error('unsupported mux channel: ' + channel);
        if (!cmd) throw new Error('mux cmd is required');
        return this._mux.request(cmd, payload, {
            metadata:{channel:channel},
            sendError:'disconnected'
        }, callback);
    };

    KShopRequestMux.prototype.handleResponse = function(data) {
        return this._mux.handleResponse(data);
    };

    KShopRequestMux.prototype.cancel = function(callId) {
        return this._mux.cancel(callId);
    };

    KShopRequestMux.prototype.pendingCount = function() {
        return this._mux.pendingCount();
    };

    KShopRequestMux.prototype.debugState = function() {
        var state = this._mux.debugState();
        return {
            sessionNonce: state.sessionNonce,
            openGeneration: state.generation,
            sequence: state.sequence,
            active: state.active,
            pendingCount: state.pendingCount
        };
    };

    KShopRequestMux.prototype.destroy = function() { this._mux.destroy(); };

    function cloneCart(cart) {
        var out = [];
        cart = cart || [];
        for (var i = 0; i < cart.length; i++) {
            out.push({ idx: Number(cart[i].idx), qty: Number(cart[i].qty) });
        }
        return out;
    }

    function cartEquals(a, b) {
        a = cloneCart(a);
        b = cloneCart(b);
        if (a.length !== b.length) return false;
        for (var i = 0; i < a.length; i++) {
            if (a[i].idx !== b[i].idx || a[i].qty !== b[i].qty) return false;
        }
        return true;
    }

    function isFiniteNumber(value) {
        return typeof value === 'number' && isFinite(value);
    }

    function isInteger(value) {
        return isFiniteNumber(value) && Math.floor(value) === value;
    }

    function safeText(value, maximum, allowEmpty) {
        return typeof value === 'string' && value.length <= maximum
            && (allowEmpty || value.length > 0) && !/[\u0000-\u001f\u007f]/.test(value);
    }

    function identityText(value, maximum) {
        return safeText(value, maximum, false)
            && value.trim().length > 0 && value.trim().toLowerCase() !== 'undefined';
    }

    function validToken(value) {
        return typeof value === 'string' && /^[A-Za-z0-9._-]{1,160}$/.test(value);
    }

    var ROW_FINGERPRINT_PATTERN = /^kpr1\.([0-9a-f]{16})\.(0|[1-9][0-9]{0,3})$/;
    var BATCH_OPERATION_ID_PATTERN = /^[A-Za-z0-9._-]{1,96}$/;
    var MAX_BATCH_ROWS = 40;

    function parseRowFingerprint(value) {
        if (typeof value !== 'string') return null;
        var match = ROW_FINGERPRINT_PATTERN.exec(value);
        if (!match) return null;
        return {digest:match[1], ordinal:Number(match[2])};
    }

    function exactKeys(value, required, optional) {
        if (!value || Object.prototype.toString.call(value) !== '[object Object]') return false;
        optional = optional || [];
        var allowed = {};
        for (var i = 0; i < required.length; i++) {
            allowed[required[i]] = true;
            if (!Object.prototype.hasOwnProperty.call(value, required[i])) return false;
        }
        for (var j = 0; j < optional.length; j++) allowed[optional[j]] = true;
        var keys = Object.keys(value);
        for (var k = 0; k < keys.length; k++) if (!allowed[keys[k]]) return false;
        return true;
    }

    function cloneJson(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function normalizeCartPayload(value, minimum, maximum) {
        if (!Array.isArray(value) || value.length < minimum || value.length > maximum) return null;
        var result = [];
        for (var i = 0; i < value.length; i++) {
            var line = value[i];
            if (!exactKeys(line, ['idx','qty']) || !isInteger(line.idx) || !isInteger(line.qty)) return null;
            result.push({idx:line.idx, qty:line.qty});
        }
        return result;
    }

    function normalizeRequest(cmd, payload) {
        payload = payload || {};
        if (cmd === 'bulkQuery') return exactKeys(payload, []) ? {} : null;
        if (cmd === 'tooltip') return exactKeys(payload, ['idx']) && isInteger(payload.idx)
            ? {idx:payload.idx} : null;
        if (cmd === 'saveCart' || cmd === 'checkout') {
            var saved = exactKeys(payload, ['cart']) ? normalizeCartPayload(payload.cart, 0, MAX_CART_LINES) : null;
            return saved ? {cart:saved} : null;
        }
        if (cmd === 'checkoutPreview') {
            var preview = exactKeys(payload, ['v','cart']) && payload.v === 1
                ? normalizeCartPayload(payload.cart, 0, MAX_CART_LINES) : null;
            return preview ? {v:1, cart:preview} : null;
        }
        if (cmd === 'checkoutCommit') return exactKeys(payload, ['v','expectedCheckoutToken'])
            && payload.v === 1 && validToken(payload.expectedCheckoutToken)
            ? {v:1, expectedCheckoutToken:payload.expectedCheckoutToken} : null;
        if (cmd === 'claim') return exactKeys(payload,
                ['v','purchasedIdx','expectedPurchasedToken','expectedRowFingerprint'])
            && payload.v === 1 && isInteger(payload.purchasedIdx)
            && validToken(payload.expectedPurchasedToken)
            && !!parseRowFingerprint(payload.expectedRowFingerprint)
            ? {v:1, purchasedIdx:payload.purchasedIdx,
                expectedPurchasedToken:payload.expectedPurchasedToken,
                expectedRowFingerprint:payload.expectedRowFingerprint} : null;
        if (cmd === 'claimBatch') {
            if (!exactKeys(payload,['v','batchOperationId','expectedPurchasedToken','rows'])
                    || payload.v !== 1
                    || !BATCH_OPERATION_ID_PATTERN.test(String(payload.batchOperationId || ''))
                    || !validToken(payload.expectedPurchasedToken)
                    || !Array.isArray(payload.rows)
                    || payload.rows.length < 1 || payload.rows.length > MAX_BATCH_ROWS) return null;
            var batchRows = [], seenRows = {};
            for (var br = 0; br < payload.rows.length; br++) {
                if (!parseRowFingerprint(payload.rows[br]) || seenRows[payload.rows[br]]) return null;
                seenRows[payload.rows[br]] = true;
                batchRows.push(payload.rows[br]);
            }
            return {v:1, batchOperationId:String(payload.batchOperationId),
                expectedPurchasedToken:payload.expectedPurchasedToken, rows:batchRows};
        }
        return null;
    }

    function sanitizeBalanceSummary(value) {
        if (!exactKeys(value, ['state','weightLayers','formula','level'])
                || value.state !== 'confirmed' || !isFiniteNumber(value.weightLayers)
                || value.weightLayers < -1000000 || value.weightLayers > 1000000
                || value.formula !== 1 || !isInteger(value.level)
                || value.level < 0 || value.level > 2147483647) return null;
        return {state:'confirmed',weightLayers:value.weightLayers,formula:1,level:value.level};
    }

    function validRecipeId(value) {
        return typeof value === 'string' && value.length <= 96
            && /^craft\.[a-z0-9.-]+$/.test(value);
    }

    function parseProcurementNavigationInit(value) {
        value = value || {};
        if (value.navigationOrigin !== 'crafting_recipe'
                || value.canReturnCraftingRecipe !== true
                || !PANEL_INSTANCE_PATTERN.test(String(value.panelInstanceId || ''))
                || !identityText(value.preferredItemName, 128)
                || !Number.isSafeInteger(value.preferredCatalogIndex)
                || value.preferredCatalogIndex < 0 || value.preferredCatalogIndex > 10000
                || !identityText(value.preferredEntryId, 256)
                || !identityText(value.preferredKShopCategory, 512)
                || !identityText(value.returnRecipeCategory, 256)
                || !Number.isSafeInteger(value.returnRecipeIndex)
                || value.returnRecipeIndex < 0 || value.returnRecipeIndex > 999) return null;
        return {
            panelInstanceId:String(value.panelInstanceId),
            preferredItemName:String(value.preferredItemName),
            preferredCatalogIndex:Number(value.preferredCatalogIndex),
            preferredEntryId:String(value.preferredEntryId),
            preferredKShopCategory:String(value.preferredKShopCategory),
            returnRecipeCategory:String(value.returnRecipeCategory),
            returnRecipeIndex:Number(value.returnRecipeIndex)
        };
    }

    function createReturnCraftingRecipeMessage(input) {
        input = input || {};
        if (!NAVIGATION_CALL_ID_PATTERN.test(String(input.callId || ''))
                || !PANEL_INSTANCE_PATTERN.test(String(input.panelInstanceId || '')))
            return null;
        return {type:'panel', panel:'kshop', cmd:'return_crafting_recipe',
            callId:String(input.callId),
            panelInstanceId:String(input.panelInstanceId)};
    }

    function validateReturnCraftingRecipeFailure(data, expected) {
        expected = expected || {};
        return exactKeys(data, ['type','panel','cmd','callId','panelInstanceId',
                'success','error'])
            && data.type === 'panel_resp' && data.panel === 'kshop'
            && data.cmd === 'return_crafting_recipe' && data.success === false
            && NAVIGATION_CALL_ID_PATTERN.test(String(data.callId || ''))
            && PANEL_INSTANCE_PATTERN.test(String(data.panelInstanceId || ''))
            && !!NAVIGATION_FAILURES[String(data.error || '')]
            && (!expected.callId || data.callId === expected.callId)
            && (!expected.panelInstanceId
                || data.panelInstanceId === expected.panelInstanceId);
    }

    function nonNegativeSafeInteger(value) {
        return Number.isSafeInteger(value) && value >= 0;
    }

    function sanitizeProcurementDemand(value, expectedItemName) {
        var fields = ['itemName','required','requiredEnhancement','usableOwned',
            'equippedOwned','battleBoxOwned','totalOwned','usableMaxEnhancement',
            'equippedMaxEnhancement','battleBoxMaxEnhancement','totalMaxEnhancement',
            'obtainMissing','relocateMissing',
            'needsEnhancement','craftRequired','taskRequired','plannedRecipeCount',
            'activeTaskCount','reasons','sources'];
        var numbers = ['required','requiredEnhancement','usableOwned','equippedOwned',
            'battleBoxOwned','totalOwned','usableMaxEnhancement',
            'equippedMaxEnhancement','battleBoxMaxEnhancement','totalMaxEnhancement',
            'obtainMissing','relocateMissing','craftRequired','taskRequired',
            'plannedRecipeCount','activeTaskCount'];
        if (!exactKeys(value, fields) || value.itemName !== expectedItemName
                || !identityText(value.itemName,128)
                || typeof value.needsEnhancement !== 'boolean'
                || !numbers.every(function(field) {
                    return nonNegativeSafeInteger(value[field]);
                }) || value.totalOwned !== value.usableOwned
                    + value.equippedOwned + value.battleBoxOwned
                || value.totalMaxEnhancement < value.usableMaxEnhancement
                || value.totalMaxEnhancement < value.equippedMaxEnhancement
                || value.totalMaxEnhancement < value.battleBoxMaxEnhancement
                || value.equippedOwned === 0 && value.equippedMaxEnhancement !== 0
                || value.battleBoxOwned === 0 && value.battleBoxMaxEnhancement !== 0
                || value.obtainMissing > Math.max(1,value.required)
                || value.relocateMissing > Math.max(1,value.required)
                || value.relocateMissing > value.equippedOwned + value.battleBoxOwned
                || !Array.isArray(value.reasons) || value.reasons.length < 1
                || value.reasons.length > 64 || !Array.isArray(value.sources)
                || value.sources.length > 32) return null;
        for (var r = 0; r < value.reasons.length; r++) {
            var reason = value.reasons[r];
            if (!exactKeys(reason,['kind','sourceId','label','required','mode'])
                    || (reason.kind !== 'craft' && reason.kind !== 'task')
                    || !identityText(reason.sourceId,128) || !identityText(reason.label,256)
                    || !Number.isSafeInteger(reason.required) || reason.required < 1
                    || ['consume','retain','submit','contain'].indexOf(reason.mode) < 0) return null;
        }
        var seen = {};
        for (var s = 0; s < value.sources.length; s++) {
            var source = value.sources[s], key;
            if (source && source.kind === 'npcshop') {
                if (!exactKeys(source,['kind','shopId','catalogIndex','label'])
                        || !identityText(source.shopId,80)
                        || !Number.isSafeInteger(source.catalogIndex)
                        || source.catalogIndex < 0 || source.catalogIndex > 10000
                        || !identityText(source.label,256)) return null;
                key = source.kind + '\u0000' + source.shopId + '\u0000' + source.catalogIndex;
            } else if (source && source.kind === 'kshop') {
                if (!exactKeys(source,['kind','catalogIndex','entryId','category','label'])
                        || !Number.isSafeInteger(source.catalogIndex)
                        || source.catalogIndex < 0 || source.catalogIndex > 10000
                        || !identityText(source.entryId,256)
                        || !safeText(source.category,128,true)
                        || !identityText(source.label,256)) return null;
                key = source.kind + '\u0000' + source.catalogIndex
                    + '\u0000' + source.entryId;
            } else return null;
            if (seen[key]) return null;
            seen[key] = true;
        }
        return cloneJson(value);
    }

    function sanitizeCatalog(value) {
        if (!Array.isArray(value) || value.length > 10000) return null;
        var result = [], seen = {};
        var fields = ['idx','id','item','type','price','displayname','majorType','subType',
            'actionType','weaponType','setId','setName','setOrder','level','icon','maxQuantity'];
        for (var i = 0; i < value.length; i++) {
            var item = value[i];
            if (!exactKeys(item, fields, ['balanceSummary','procurement']) || !isInteger(item.idx)
                    || item.idx < 0 || item.idx > 10000 || seen[item.idx]
                    || !safeText(item.id,128,false) || !identityText(item.item,128)
                    || !safeText(item.type,128,false) || !isFiniteNumber(item.price) || item.price < 0
                    || !identityText(item.displayname,256) || !safeText(item.majorType,128,true)
                    || !safeText(item.subType,128,true) || !safeText(item.actionType,128,true)
                    || !safeText(item.weaponType,128,true) || !safeText(item.setId,128,true)
                    || !safeText(item.setName,256,true) || !isInteger(item.setOrder) || item.setOrder < 0
                    || !isInteger(item.level) || item.level < 0 || !identityText(item.icon,256)
                    || !isInteger(item.maxQuantity) || item.maxQuantity < 0
                    || item.maxQuantity > 999999) return null;
            var clean = {};
            for (var f = 0; f < fields.length; f++) clean[fields[f]] = item[fields[f]];
            if (Object.prototype.hasOwnProperty.call(item,'balanceSummary')) {
                clean.balanceSummary = sanitizeBalanceSummary(item.balanceSummary);
                if (!clean.balanceSummary) return null;
            }
            if (Object.prototype.hasOwnProperty.call(item,'procurement')) {
                clean.procurement = sanitizeProcurementDemand(item.procurement, item.item);
                if (!clean.procurement) return null;
            }
            seen[item.idx] = true;
            result.push(clean);
        }
        return result;
    }

    function catalogMap(catalog) {
        var result = {};
        for (var i = 0; i < catalog.length; i++) result[catalog[i].idx] = catalog[i];
        return result;
    }

    function sanitizeCartSnapshot(value, catalog, maximum) {
        var clean = normalizeCartPayload(value, 0, maximum);
        if (!clean) return null;
        var byIndex = catalogMap(catalog), seen = {};
        for (var i = 0; i < clean.length; i++) {
            if (clean[i].idx < 0 || clean[i].qty < 1 || clean[i].qty > 999999
                    || seen[clean[i].idx] || !byIndex[clean[i].idx]) return null;
            seen[clean[i].idx] = true;
        }
        return clean;
    }

    function sanitizePurchased(value) {
        if (!Array.isArray(value) || value.length > 10000) return null;
        var result = [];
        for (var i = 0; i < value.length; i++) {
            var item = value[i];
            if (!exactKeys(item,['purchasedIdx','item','displayname','icon','quantity','rowFingerprint'])
                    || item.purchasedIdx !== i || !identityText(item.item,128)
                    || !identityText(item.displayname,256) || !identityText(item.icon,256)
                    || !isInteger(item.quantity) || item.quantity < 1
                    || !parseRowFingerprint(item.rowFingerprint)) return null;
            result.push({purchasedIdx:i,item:item.item,displayname:item.displayname,
                icon:item.icon,quantity:item.quantity,rowFingerprint:item.rowFingerprint});
        }
        return result;
    }

    // 删除指定行后重排 purchasedIdx，并按 digest base 组重算 occurrenceOrdinal。
    // Web 只解析 fingerprint 词法，绝不重算 tuple hash。
    function rebasePurchasedView(view, dropIndices) {
        var ordinals = {}, result = [];
        for (var i = 0; i < view.length; i++) {
            if (dropIndices && dropIndices[i]) continue;
            var parsed = parseRowFingerprint(view[i].rowFingerprint);
            if (!parsed) return null;
            var ordinal = ordinals[parsed.digest] || 0;
            ordinals[parsed.digest] = ordinal + 1;
            result.push({purchasedIdx:result.length, item:view[i].item,
                displayname:view[i].displayname, icon:view[i].icon,
                quantity:view[i].quantity,
                rowFingerprint:'kpr1.' + parsed.digest + '.' + ordinal});
        }
        return result;
    }

    function expectedLines(catalog, cart) {
        if (!Array.isArray(catalog) || !Array.isArray(cart) || !cart.length) return null;
        var byIndex = catalogMap(catalog), seen = {}, result = [];
        for (var i = 0; i < cart.length; i++) {
            var selector = cart[i], item = byIndex[selector.idx];
            if (!item || seen[selector.idx] || selector.qty < 1 || selector.qty > 999999) return null;
            seen[selector.idx] = true;
            result.push({catalogIndex:selector.idx,itemName:item.item,displayName:item.displayname,
                icon:item.icon,quantity:selector.qty,unitPrice:item.price,
                total:item.price*selector.qty,maxQuantity:item.maxQuantity});
        }
        return result;
    }

    function sumLineTotals(lines) {
        var result = 0;
        for (var i = 0; i < lines.length; i++) result += lines[i].total;
        return result;
    }

    function sanitizeLines(value, expected, balance) {
        if (!Array.isArray(value) || !expected || value.length !== expected.length || !value.length) return null;
        var result = [];
        var fields = ['catalogIndex','itemName','displayName','icon','quantity','unitPrice','total',
            'maxQuantity','maxAffordable','maxByCapacity','maxPurchasable','itemKind'];
        for (var i = 0; i < value.length; i++) {
            var line = value[i], selector = expected[i];
            if (!exactKeys(line,fields) || !isInteger(line.catalogIndex)
                    || !identityText(line.itemName,128) || !identityText(line.displayName,256)
                    || !identityText(line.icon,256) || !isInteger(line.quantity)
                    || !isFiniteNumber(line.unitPrice) || line.unitPrice < 0
                    || !isFiniteNumber(line.total) || line.total < 0
                    || !isInteger(line.maxQuantity) || line.maxQuantity < 1 || line.maxQuantity > 999999
                    || !isInteger(line.maxAffordable) || line.maxAffordable < 0
                    || !isInteger(line.maxByCapacity) || line.maxByCapacity < 0
                    || !isInteger(line.maxPurchasable) || line.maxPurchasable < 0
                    || ['equipment','information','stack'].indexOf(line.itemKind) < 0
                    || line.catalogIndex !== selector.catalogIndex || line.itemName !== selector.itemName
                    || line.displayName !== selector.displayName || line.icon !== selector.icon
                    || line.quantity !== selector.quantity || line.unitPrice !== selector.unitPrice
                    || line.total !== selector.total || line.maxQuantity !== selector.maxQuantity
                    || line.quantity > line.maxQuantity
                    || line.maxPurchasable !== Math.min(line.maxQuantity,line.maxAffordable,line.maxByCapacity)) return null;
            result.push(cloneJson(line));
        }
        var orderTotal = sumLineTotals(result);
        for (var j = 0; j < result.length; j++) {
            var current = result[j], other = orderTotal-current.total;
            var affordable = current.unitPrice <= 0 ? current.maxQuantity
                : Math.max(0,Math.min(current.maxQuantity,Math.floor((balance-other)/current.unitPrice)));
            if (current.maxAffordable !== affordable) return null;
        }
        return result;
    }

    function consistentCommitState(lines, balance, total, canCommit, blocking) {
        if (balance < total) return !canCommit && blocking === 'insufficient_kpoints';
        var deficient = false, otherDeficient = false;
        var possibleInfoShortage = false, definiteInfoShortage = false, info;
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i], shortRow = line.maxByCapacity < line.quantity;
            if (shortRow) deficient = true;
            if (line.itemKind !== 'information') {
                if (shortRow) otherDeficient = true;
                continue;
            }
            if (!info) info = Object.create(null);
            var group = info[line.itemName];
            if (!group) group = info[line.itemName] = {quantity:0, maximum:line.maxQuantity, allShort:true};
            if (group.maximum !== line.maxQuantity) return false;
            group.quantity += line.quantity;
            group.allShort = group.allShort && shortRow;
        }
        for (var name in info) {
            var grouped = info[name];
            if (grouped.quantity <= grouped.maximum) continue;
            if (grouped.allShort) possibleInfoShortage = true;
            if (grouped.maximum < 999999) {
                if (!grouped.allShort) return false;
                definiteInfoShortage = true;
            }
        }
        if (!deficient) return !definiteInfoShortage && canCommit && blocking === '';
        if (canCommit) return false;
        if (blocking === 'destination_full') return possibleInfoShortage;
        return blocking === 'inventory_full' && otherDeficient && !definiteInfoShortage;
    }

    var ROUTE_KEYS = {type:true,panel:true,panelInstanceId:true,cmd:true,callId:true};
    function businessPart(response) {
        if (!response || typeof response !== 'object'
                || Object.prototype.hasOwnProperty.call(response,'domain')) return null;
        var result = {}, keys = Object.keys(response);
        for (var i = 0; i < keys.length; i++) {
            if (!ROUTE_KEYS[keys[i]]) result[keys[i]] = response[keys[i]];
        }
        return result;
    }

    function sanitizeFailure(business) {
        if (!business || business.success !== false || !safeText(business.error,80,false)
                || !exactKeys(business,['success','error'],
                    ['cause','balance','purchasedToken','clientSynthetic'])) return null;
        if (Object.prototype.hasOwnProperty.call(business,'cause') && !safeText(business.cause,80,false)) return null;
        if (Object.prototype.hasOwnProperty.call(business,'balance')
                && (!isFiniteNumber(business.balance) || business.balance < 0)) return null;
        if (Object.prototype.hasOwnProperty.call(business,'purchasedToken')
                && !validToken(business.purchasedToken)) return null;
        if (Object.prototype.hasOwnProperty.call(business,'clientSynthetic')
                && business.clientSynthetic !== true) return null;
        return cloneJson(business);
    }

    function isAdmissionRejection(response) {
        // Only the bare Host response proves rejection before game dispatch.
        return exactKeys(response, ['success','error']) && response.success === false
            && (response.error === 'busy' || response.error === 'not_sent');
    }

    function isUnsentStaleTrade(response) {
        return exactKeys(response, ['success','error','cause']) && response.success === false
            && response.error === 'stale_state' && response.cause === 'not_sent';
    }

    function isStaleBinding(response) {
        return exactKeys(response, ['success','error']) && response.success === false
            && response.error === 'stale_binding';
    }

    function sanitizeBulkBusiness(business) {
        if (!exactKeys(business,['success','catalog','playerLevel','reverseLevel','kpoints',
                'cart','cartAdjusted','purchased','purchasedToken'],['settlement']) || business.success !== true
                || !isInteger(business.playerLevel) || business.playerLevel < 0
                || !isInteger(business.reverseLevel) || business.reverseLevel < 0
                || !isFiniteNumber(business.kpoints) || business.kpoints < 0
                || typeof business.cartAdjusted !== 'boolean' || !validToken(business.purchasedToken)) return null;
        var catalog = sanitizeCatalog(business.catalog);
        var cart = catalog && sanitizeCartSnapshot(business.cart,catalog,MAX_RECOVERED_CART_LINES);
        var purchased = sanitizePurchased(business.purchased);
        if (!catalog || !cart || !purchased) return null;
        var result = {success:true,catalog:catalog,playerLevel:business.playerLevel,
            reverseLevel:business.reverseLevel,kpoints:business.kpoints,cart:cart,
            cartAdjusted:business.cartAdjusted,purchased:purchased,
            purchasedToken:business.purchasedToken};
        if (Object.prototype.hasOwnProperty.call(business, 'settlement')) {
            var proof = business.settlement;
            if (!exactKeys(proof,['callId','cmd','status']) || typeof proof.callId !== 'string'
                    || !NAVIGATION_CALL_ID_PATTERN.test(proof.callId)
                    || ['checkout','checkoutCommit','claim','claimBatch'].indexOf(proof.cmd) < 0
                    || (proof.status !== 'confirmed' && proof.status !== 'not_committed')) return null;
            result.settlement = cloneJson(proof);
        }
        return result;
    }

    function sanitizePreviewBusiness(business, payload, authority) {
        if (!exactKeys(business,['success','v','checkoutToken','purchaseLines','total','balance',
                'projectedBalance','canCommit','blockingError']) || business.success !== true
                || business.v !== 1 || !validToken(business.checkoutToken)
                || !isFiniteNumber(business.total) || business.total < 0
                || !isFiniteNumber(business.balance) || business.balance < 0
                || !isFiniteNumber(business.projectedBalance)
                || typeof business.canCommit !== 'boolean'
                || ['','insufficient_kpoints','inventory_full','destination_full'].indexOf(business.blockingError) < 0
                || !authority || business.balance !== authority.balance
                || business.projectedBalance !== business.balance-business.total) return null;
        var expected = expectedLines(authority.catalog,payload.cart);
        var lines = sanitizeLines(business.purchaseLines,expected,business.balance);
        if (!lines || business.total !== sumLineTotals(lines)
                || !consistentCommitState(lines,business.balance,business.total,
                    business.canCommit,business.blockingError)) return null;
        return {success:true,v:1,checkoutToken:business.checkoutToken,purchaseLines:lines,
            total:business.total,balance:business.balance,projectedBalance:business.projectedBalance,
            canCommit:business.canCommit,blockingError:business.blockingError};
    }

    function purchasedEqual(left,right) {
        return JSON.stringify(left) === JSON.stringify(right);
    }

    function catalogMatchesDelivered(catalog, delivered) {
        var byIndex = catalogMap(catalog || []);
        for (var i = 0; i < delivered.length; i++) {
            var line = delivered[i], current = byIndex[line.catalogIndex];
            if (!current || current.item !== line.itemName
                    || current.displayname !== line.displayName
                    || current.icon !== line.icon
                    || current.price !== line.unitPrice) return false;
        }
        return true;
    }

    function sanitizeSavedCartBusiness(business, payload, authority) {
        if (!exactKeys(business,['success','v','cart','adjusted'])
                || business.success !== true || business.v !== 1
                || typeof business.adjusted !== 'boolean'
                || !authority || !Array.isArray(authority.catalog)) return null;
        var cart = sanitizeCartSnapshot(business.cart,authority.catalog,MAX_CART_LINES);
        var requested = normalizeCartPayload(payload.cart,0,MAX_CART_LINES);
        if (!cart || !requested) return null;
        var catalog = catalogMap(authority.catalog), expected = {}, positions = {};
        for (var i = 0; i < requested.length; i++) {
            if (Object.prototype.hasOwnProperty.call(expected,requested[i].idx)) return null;
            expected[requested[i].idx] = requested[i];
            positions[requested[i].idx] = i;
        }
        var previous = -1;
        for (var j = 0; j < cart.length; j++) {
            var line = cart[j], bound = expected[line.idx], current = catalog[line.idx];
            if (!bound || !current || positions[line.idx] <= previous
                    || line.qty > bound.qty || line.qty > current.maxQuantity) return null;
            previous = positions[line.idx];
        }
        var adjusted = !cartEquals(cart,requested);
        if (business.adjusted !== adjusted) return null;
        return {success:true,v:1,cart:cart,adjusted:adjusted};
    }

    function sanitizeCheckoutBusiness(business, cmd, payload, authority) {
        if (!exactKeys(business,['success','v','newBalance','delivered','cart','purchased',
                'purchasedToken','catalog']) || business.success !== true || business.v !== 1
                || !isFiniteNumber(business.newBalance) || business.newBalance < 0
                || !Array.isArray(business.cart) || business.cart.length !== 0
                || !validToken(business.purchasedToken) || !authority) return null;
        var expected = expectedLines(authority.catalog,authority.cart);
        var lines = sanitizeLines(business.delivered,expected,authority.balance);
        var purchased = sanitizePurchased(business.purchased);
        var catalog = sanitizeCatalog(business.catalog);
        if (!lines || !purchased || !catalog || !catalogMatchesDelivered(catalog,lines)
                || business.purchasedToken !== authority.purchasedToken
                || !purchasedEqual(purchased,authority.purchased)) return null;
        if (cmd === 'checkoutCommit') {
            if (!authority.preview || payload.expectedCheckoutToken !== authority.preview.checkoutToken
                    || JSON.stringify(lines) !== JSON.stringify(authority.preview.purchaseLines)
                    || business.newBalance !== authority.preview.projectedBalance) return null;
        } else if (business.newBalance !== authority.balance-sumLineTotals(lines)) return null;
        return {success:true,v:1,newBalance:business.newBalance,delivered:lines,cart:[],
            purchased:purchased,purchasedToken:business.purchasedToken,catalog:catalog};
    }

    function sanitizeClaimBusiness(business, payload, authority) {
        if (!exactKeys(business,['success','catalog','purchased','purchasedToken'])
                || business.success !== true || !authority || !validToken(business.purchasedToken)
                || business.purchasedToken === authority.purchasedToken
                || payload.expectedPurchasedToken !== authority.purchasedToken
                || payload.purchasedIdx < 0 || payload.purchasedIdx >= authority.purchased.length) return null;
        // wire v1 三重绑定：authority 在该 index 的 fingerprint 必须 exact echo。
        if (authority.purchased[payload.purchasedIdx].rowFingerprint
                !== payload.expectedRowFingerprint) return null;
        var catalog = sanitizeCatalog(business.catalog);
        var purchased = sanitizePurchased(business.purchased);
        var drop = {}; drop[payload.purchasedIdx] = true;
        var expected = rebasePurchasedView(authority.purchased, drop);
        if (!catalog || !purchased || !expected || !purchasedEqual(purchased,expected)) return null;
        return {success:true,catalog:catalog,purchased:purchased,purchasedToken:business.purchasedToken};
    }

    function sanitizeClaimBatchBusiness(business, payload, authority) {
        if (!exactKeys(business,['success','v','batchOperationId','policy','replayed',
                'committedPurchasedToken','resultRows','purchased','purchasedToken','catalog'])
                || business.success !== true || business.v !== 1
                || business.batchOperationId !== payload.batchOperationId
                || business.policy !== 'atomic' || typeof business.replayed !== 'boolean'
                || !validToken(business.committedPurchasedToken)
                || !validToken(business.purchasedToken) || !authority) return null;
        var resultRows = business.resultRows;
        if (!Array.isArray(resultRows) || resultRows.length !== payload.rows.length) return null;
        for (var i = 0; i < resultRows.length; i++) {
            if (!exactKeys(resultRows[i],['rowFingerprint','status'])
                    || resultRows[i].status !== 'claimed'
                    || resultRows[i].rowFingerprint !== payload.rows[i]) return null;
        }
        var catalog = sanitizeCatalog(business.catalog);
        var purchased = sanitizePurchased(business.purchased);
        if (!catalog || !purchased) return null;
        if (business.replayed === false) {
            // fresh：从 Web 自己冻结的 authority view 删除请求 fingerprints、
            // 重排 index/ordinal，与输出逐字段比较。
            if (business.committedPurchasedToken !== business.purchasedToken
                    || business.purchasedToken === payload.expectedPurchasedToken) return null;
            var indexByFingerprint = {}, drop = {}, previous = -1;
            for (var v = 0; v < authority.purchased.length; v++) {
                indexByFingerprint[authority.purchased[v].rowFingerprint] = v;
            }
            for (var r = 0; r < payload.rows.length; r++) {
                var hit = indexByFingerprint[payload.rows[r]];
                if (hit === undefined || hit <= previous) return null;
                previous = hit;
                drop[hit] = true;
            }
            var expected = rebasePurchasedView(authority.purchased, drop);
            if (!expected || !purchasedEqual(purchased,expected)) return null;
        } else {
            // replay：当前 view/token 必须与发起 replay 前 Web authority 相同；
            // immutable resultRows 只用于展示首次结果。
            if (business.purchasedToken !== authority.purchasedToken
                    || !purchasedEqual(purchased,authority.purchased)) return null;
        }
        return {success:true,v:1,batchOperationId:business.batchOperationId,
            policy:'atomic',replayed:business.replayed,
            committedPurchasedToken:business.committedPurchasedToken,
            resultRows:cloneJson(resultRows),purchased:purchased,
            purchasedToken:business.purchasedToken,catalog:catalog};
    }

    // ShopTask emits this small receipt only after validating the full Flash result.
    // All directory and purchase rows used for display come from the next bulkQuery.
    function sanitizeDeferredReceipt(cmd, payload, business) {
        if (business.success !== true || business.refreshDeferred !== true
                || !validToken(business.purchasedToken)) return null;
        var keys = ['success','refreshDeferred','purchasedToken'];
        if (cmd === 'checkoutCommit' || cmd === 'checkout') {
            keys.push('newBalance');
            if (!isFiniteNumber(business.newBalance) || business.newBalance < 0) return null;
        } else if (cmd === 'claimBatch') {
            keys.push('batchOperationId','replayed');
            if (business.batchOperationId !== payload.batchOperationId
                    || typeof business.replayed !== 'boolean') return null;
        } else if (cmd !== 'claim') return null;
        return exactKeys(business,keys) ? cloneJson(business) : null;
    }

    function sanitizeResponse(cmd, payload, response, authority) {
        var business = businessPart(response);
        if (!business) return null;
        if (business.success === false) return sanitizeFailure(business);
        if (business.refreshDeferred === true) return sanitizeDeferredReceipt(cmd,payload,business);
        if (cmd === 'bulkQuery') return sanitizeBulkBusiness(business);
        if (cmd === 'saveCart') return sanitizeSavedCartBusiness(
            business,payload,authority);
        if (cmd === 'tooltip') {
            var hasDocument = Object.prototype.hasOwnProperty.call(business,'document');
            if (!exactKeys(business,['success','descHTML','introHTML','itemName','displayname','iconName'],['document'])
                    || business.success !== true || typeof business.descHTML !== 'string'
                    || typeof business.introHTML !== 'string' || !authority
                    || hasDocument && (business.document === null
                        || typeof business.document !== 'object'
                        || Array.isArray(business.document))) return null;
            var byIndex = catalogMap(authority.catalog || []), expected = byIndex[payload.idx];
            return expected && business.itemName === expected.item
                && business.displayname === expected.displayname && business.iconName === expected.icon
                ? cloneJson(business) : null;
        }
        if (cmd === 'checkoutPreview') return sanitizePreviewBusiness(business,payload,authority);
        if (cmd === 'checkoutCommit' || cmd === 'checkout')
            return sanitizeCheckoutBusiness(business,cmd,payload,authority);
        if (cmd === 'claim') return sanitizeClaimBusiness(business,payload,authority);
        if (cmd === 'claimBatch') return sanitizeClaimBatchBusiness(business,payload,authority);
        return null;
    }

    var KShopProtocol = {
        MAX_CART_LINES:MAX_CART_LINES,
        normalizeRequest:normalizeRequest,
        sanitizeResponse:sanitizeResponse,
        sanitizeCatalog:sanitizeCatalog,
        sanitizePurchased:sanitizePurchased,
        NAVIGATION_WATCHDOG_MS:NAVIGATION_WATCHDOG_MS,
        parseProcurementNavigationInit:parseProcurementNavigationInit,
        createReturnCraftingRecipeMessage:createReturnCraftingRecipeMessage,
        validateReturnCraftingRecipeFailure:validateReturnCraftingRecipeFailure,
        sanitizeBulkSnapshot:function(response) {
            return sanitizeBulkBusiness(businessPart(response) || response);
        }
    };

    function isValidBulkSnapshot(response) {
        return !!KShopProtocol.sanitizeBulkSnapshot(response);
    }

    function KShopWriteCoordinator(options) {
        options = options || {};
        this._request = options.request;
        this._getCart = options.getCart || function() { return []; };
        this._acceptSavedCart = options.acceptSavedCart || function() {};
        this._getPurchasedToken = options.getPurchasedToken || function() { return ''; };
        this._applyBulkSnapshot = options.applyBulkSnapshot || function() {};
        this._onStateChange = options.onStateChange || function() {};
        this._onSaveFailure = options.onSaveFailure || function() {};
        this._setTimer = options.setTimer || function(callback, delay) { return setTimeout(callback, delay); };
        this._clearTimer = options.clearTimer || function(timer) { clearTimeout(timer); };
        this._debounceMs = Math.max(0, Number(options.debounceMs) || 700);
        this._timer = null;
        this._revision = 0;
        this._savedRevision = 0;
        this._saveInFlight = null;
        this._exclusive = null;
        this._reconciling = null;
        this._reconcileBlocked = null;
        this._closing = false;
        this._closeCallback = null;
        this._opened = false;
    }

    KShopWriteCoordinator.prototype.open = function() {
        this.forceClose();
        this._opened = true;
        this._revision = 0;
        this._savedRevision = 0;
        this._emitState();
    };

    KShopWriteCoordinator.prototype.forceClose = function() {
        if (this._timer) this._clearTimer(this._timer);
        this._timer = null;
        this._saveInFlight = null;
        this._exclusive = null;
        this._reconciling = null;
        this._reconcileBlocked = null;
        this._closing = false;
        this._closeCallback = null;
        this._opened = false;
        this._emitState();
    };

    KShopWriteCoordinator.prototype.acceptAuthoritativeCart = function() {
        this._revision += 1;
        this._savedRevision = this._revision;
        this._emitState();
    };

    KShopWriteCoordinator.prototype.canEditCart = function() {
        return this._opened && !this._closing && !this._exclusive && !this._reconciling && !this._reconcileBlocked;
    };

    KShopWriteCoordinator.prototype.markCartChanged = function() {
        if (!this.canEditCart()) return false;
        this._revision += 1;
        this._scheduleAutoSave();
        this._emitState();
        return true;
    };

    KShopWriteCoordinator.prototype.checkout = function(expectedCheckoutToken, callback) {
        if (!this._beginExclusive('checkoutCommit')) return false;
        var self = this;
        this._ensureSaved(function(saveResult) {
            if (!saveResult.success) {
                self._finishExclusive(saveResult, callback);
                return;
            }
            self._requestTrade('checkoutCommit', {
                v: 1,
                expectedCheckoutToken: String(expectedCheckoutToken || '')
            }, callback);
        });
        return true;
    };

    KShopWriteCoordinator.prototype.claim = function(purchasedIdx, expectedRowFingerprint, callback) {
        if (!this._beginExclusive('claim')) return false;
        var self = this;
        this._ensureSaved(function(saveResult) {
            if (!saveResult.success) {
                self._finishExclusive(saveResult, callback);
                return;
            }
            self._requestTrade('claim', {
                v: 1,
                purchasedIdx: purchasedIdx,
                expectedPurchasedToken: String(self._getPurchasedToken() || ''),
                expectedRowFingerprint: String(expectedRowFingerprint || '')
            }, callback);
        });
        return true;
    };

    // 整批原子收尾：冻结有序 fingerprints（顺序是 operation identity）；
    // unknown 只走 bulkQuery 对账，绝不自动重放写命令。
    KShopWriteCoordinator.prototype.claimBatch = function(batchOperationId, rows, callback) {
        if (!this._beginExclusive('claimBatch')) return false;
        var self = this;
        this._ensureSaved(function(saveResult) {
            if (!saveResult.success) {
                self._finishExclusive(saveResult, callback);
                return;
            }
            self._requestTrade('claimBatch', {
                v: 1,
                batchOperationId: String(batchOperationId || ''),
                expectedPurchasedToken: String(self._getPurchasedToken() || ''),
                rows: rows.slice()
            }, callback);
        });
        return true;
    };

    KShopWriteCoordinator.prototype._requestTrade = function(cmd, payload, callback) {
        var self = this;
        this._request(cmd, payload, function(response, delivery, callId) {
            if (delivery === 'not_sent') {
                self._finishExclusive(response, callback);
                return;
            }
            if (response && response.refreshDeferred === true) {
                var receipt = sanitizeDeferredReceipt(cmd, payload, response);
                if (receipt) {
                    self._startReconcile(cmd, receipt, function() { self._finishExclusive(); }, callback);
                    return;
                }
                response = {success:false,error:'invalid_response'};
            }
            if (self._isDefinitive(cmd, response)) {
                self._finishExclusive(response, callback);
            } else {
                self._startReconcile(cmd, response, function(result) {
                    self._finishExclusive(result, callback);
                }, null, callId);
            }
        });
    };

    KShopWriteCoordinator.prototype.close = function(callback) {
        if (!this._opened || this._closing) return false;
        this._closing = true;
        this._closeCallback = typeof callback === 'function' ? callback : function() {};
        if (this._timer) this._clearTimer(this._timer);
        this._timer = null;
        this._emitState();
        this._continueClose();
        return true;
    };

    KShopWriteCoordinator.prototype.retryReconcile = function() {
        var blocked = this._reconcileBlocked;
        if (!blocked) return false;
        this._reconcileBlocked = null;
        this._startReconcile(blocked.origin, blocked.originalResponse, blocked.continuation, null, blocked.callId);
        return true;
    };

    KShopWriteCoordinator.prototype.debugState = function() {
        return this._stateSnapshot();
    };

    KShopWriteCoordinator.prototype._scheduleAutoSave = function() {
        var self = this;
        if (this._timer) this._clearTimer(this._timer);
        this._timer = this._setTimer(function() {
            self._timer = null;
            if (!self._opened || self._closing || self._exclusive || self._reconciling || self._reconcileBlocked) return;
            if (!self._saveInFlight) self._sendSave('autosave', function(result) {
                if (!result.success && !self._closing && !self._exclusive) self._onSaveFailure(result);
            });
        }, this._debounceMs);
    };

    KShopWriteCoordinator.prototype._beginExclusive = function(kind) {
        if (!this._opened || this._closing || this._exclusive || this._reconciling || this._reconcileBlocked) return false;
        this._exclusive = kind;
        if (this._timer) this._clearTimer(this._timer);
        this._timer = null;
        this._emitState();
        return true;
    };

    KShopWriteCoordinator.prototype._finishExclusive = function(result, callback) {
        this._exclusive = null;
        if (typeof callback === 'function') callback(result || { success: false, error: 'unknown' });
        this._emitState();
        this._continueClose();
    };

    KShopWriteCoordinator.prototype._ensureSaved = function(callback) {
        var self = this;
        if (this._timer) this._clearTimer(this._timer);
        this._timer = null;
        if (this._saveInFlight) {
            this._saveInFlight.waiters.push(function(result) {
                if (!result.success) callback(result);
                else self._ensureSaved(callback);
            });
            return;
        }
        if (this._savedRevision >= this._revision) {
            callback({ success: true, synced: true });
            return;
        }
        this._sendSave('sync', function(result) {
            if (!result.success) callback(result);
            else self._ensureSaved(callback);
        });
    };

    KShopWriteCoordinator.prototype._sendSave = function(purpose, callback) {
        var self = this;
        if (this._saveInFlight) {
            if (typeof callback === 'function') this._saveInFlight.waiters.push(callback);
            return;
        }
        if (this._savedRevision >= this._revision) {
            if (typeof callback === 'function') callback({ success: true, synced: true });
            return;
        }

        var entry = {
            revision: this._revision,
            cart: cloneCart(this._getCart()),
            purpose: purpose,
            waiters: typeof callback === 'function' ? [callback] : []
        };
        this._saveInFlight = entry;
        this._emitState();
        this._request('saveCart', { cart: entry.cart }, function(response, delivery) {
            if (self._saveInFlight !== entry) return;
            self._saveInFlight = null;
            if (response && response.success === true) {
                if (self._revision === entry.revision
                        && cartEquals(self._getCart(),entry.cart)) {
                    self._acceptSavedCart(cloneCart(response.cart),response.adjusted === true);
                }
                self._savedRevision = Math.max(self._savedRevision, entry.revision);
                self._drainWaiters(entry.waiters, response);
                if (self._savedRevision < self._revision && !self._exclusive && !self._closing) self._scheduleAutoSave();
                self._emitState();
                self._continueClose();
            } else if (delivery === 'not_sent' || isAdmissionRejection(response)) {
                self._drainWaiters(entry.waiters, response);
                self._emitState();
            } else {
                self._startReconcile('saveCart', response, function(result) {
                    self._drainWaiters(entry.waiters, result);
                    if (result.success) self._continueClose();
                    else self._finishClose(result);
                });
            }
        });
    };

    KShopWriteCoordinator.prototype._startReconcile = function(origin, originalResponse, continuation, onCommitted, callId) {
        var self = this;
        if (this._reconciling) return;
        var probe = { origin: origin, originalResponse: originalResponse };
        this._reconciling = probe;
        this._emitState();
        function blockRefresh(error) {
            if (self._reconciling !== probe) return;
            self._reconciling = null;
            self._reconcileBlocked = {
                origin: origin, originalResponse: originalResponse,
                continuation: continuation, lastError: error, callId: callId
            };
            self._emitState();
        }
        function acceptSnapshot(response) {
            if (self._reconciling !== probe) return;
            if (!isValidBulkSnapshot(response)) {
                blockRefresh(response && response.success === false
                    ? response : { success:false, error:'invalid_response' });
                return;
            }

            var preserveCart = origin === 'saveCart';
            // A fresh list cannot determine whether an asset transaction committed.
            // A delayed or unrelated receipt must not clear this operation's lock.
            var requiresProof = !preserveCart && !isUnsentStaleTrade(originalResponse)
                && !isStaleBinding(originalResponse)
                && !(originalResponse && originalResponse.refreshDeferred === true);
            var proof = response.settlement;
            if (requiresProof && (!proof || proof.callId !== callId || proof.cmd !== origin)) {
                blockRefresh({success:false, error:'commit_pending'});
                return;
            }
            try {
                self._applyBulkSnapshot(response, { reason: origin, preserveCart: preserveCart });
            } catch (error) {
                blockRefresh({success:false, error:'display_refresh_failed'});
                return;
            }
            if (self._reconciling !== probe) return;
            self._reconciling = null;
            if (preserveCart) {
                if (cartEquals(response.cart, self._getCart())) {
                    self._savedRevision = self._revision;
                    self._emitState();
                    continuation({ success: true, reconciled: true, snapshot: response });
                } else {
                    self._emitState();
                    continuation({success:false, error:'cart_not_saved',
                        cause:originalResponse && originalResponse.error || 'unknown', originalResponse:originalResponse,
                        reconciled:true, snapshot:response});
                }
            } else {
                self._revision += 1;
                self._savedRevision = self._revision;
                self._emitState();
                if (!requiresProof) continuation(originalResponse);
                else if (proof.status === 'confirmed') {
                    continuation({success:true, reconciled:true, refreshDeferred:true,
                        newBalance:response.kpoints, purchasedToken:response.purchasedToken, snapshot:response});
                } else {
                    continuation({success:false, error:'not_committed', reconciled:true, snapshot:response});
                }
            }
        }
        // The read proceeds even if rendering the confirmed receipt throws.
        try {
            if (typeof onCommitted === 'function') onCommitted(originalResponse);
        } finally {
            if (this._reconciling === probe) this._request('bulkQuery', {}, acceptSnapshot);
        }
    };

    KShopWriteCoordinator.prototype._isDefinitive = function(cmd, response) {
        if (!response || typeof response.success !== 'boolean') return false;
        if (response.success) {
            if (cmd === 'checkoutCommit') return response.v === 1 && isFiniteNumber(response.newBalance)
                && Array.isArray(response.delivered) && Array.isArray(response.cart) && Array.isArray(response.purchased)
                && Array.isArray(response.catalog)
                && typeof response.purchasedToken === 'string' && response.purchasedToken.length > 0;
            if (cmd === 'claim') return Array.isArray(response.purchased)
                && Array.isArray(response.catalog)
                && typeof response.purchasedToken === 'string' && response.purchasedToken.length > 0;
            if (cmd === 'claimBatch') return response.v === 1
                && typeof response.batchOperationId === 'string' && response.batchOperationId.length > 0
                && response.policy === 'atomic' && typeof response.replayed === 'boolean'
                && typeof response.committedPurchasedToken === 'string'
                && response.committedPurchasedToken.length > 0
                && Array.isArray(response.resultRows) && Array.isArray(response.purchased)
                && Array.isArray(response.catalog)
                && typeof response.purchasedToken === 'string' && response.purchasedToken.length > 0;
            return false;
        }
        // An unadmitted write needs a fresh binding, but has no settlement to query.
        if (isUnsentStaleTrade(response)) return false;
        if (isAdmissionRejection(response)) return true;
        if (response.error === 'not_committed' || response.error === 'shop_receipt_invalid') return true;
        if (cmd === 'checkoutCommit') return response.error === 'insufficient_kpoints'
            || response.error === 'inventory_full' || response.error === 'stale_state';
        // destination_full 与 inventory_full 同为容量类零写拒绝（singleAcquire 的 require
        // 预检在任何 mutate 前 return false），必须直接定论，避免白走一轮 bulkQuery 对账。
        if (cmd === 'claim') return response.error === 'inventory_full'
            || response.error === 'destination_full'
            || response.error === 'acquire_failed'
            || response.error === 'unsupported_version';
        if (cmd === 'claimBatch') return ['unsupported_version','invalid_payload',
            'invalid_operation_id','row_duplicate','row_order_invalid',
            'purchased_identity_collision','inventory_full','destination_full',
            'acquire_failed','operation_conflict','batch_receipt_ledger_full',
            'batch_lane_quarantined'].indexOf(response.error) >= 0;
        return false;
    };

    KShopWriteCoordinator.prototype._continueClose = function() {
        if (!this._closing || !this._closeCallback) return;
        if (this._exclusive || this._reconciling || this._reconcileBlocked) return;
        var self = this;
        var callback = this._closeCallback;
        this._ensureSaved(function(result) {
            if (!self._closing || self._closeCallback !== callback) return;
            self._finishClose(result);
        });
    };

    KShopWriteCoordinator.prototype._finishClose = function(result) {
        if (!this._closing || !this._closeCallback) return;
        var callback = this._closeCallback;
        this._closeCallback = null;
        if (!result.success) {
            this._closing = false;
            this._emitState();
        }
        callback(result.success ? {success:true} : result);
    };

    KShopWriteCoordinator.prototype._drainWaiters = function(waiters, result) {
        for (var i = 0; i < waiters.length; i++) waiters[i](result);
    };

    KShopWriteCoordinator.prototype._stateSnapshot = function() {
        var recovery = this._reconciling || this._reconcileBlocked;
        return {
            opened: this._opened,
            closing: this._closing,
            exclusive: this._exclusive,
            saveInFlight: !!this._saveInFlight,
            reconciling: !!this._reconciling,
            reconcileBlocked: !!this._reconcileBlocked,
            tradePending: !!(recovery && recovery.origin !== 'saveCart'),
            refreshDeferred: !!(recovery && recovery.originalResponse && recovery.originalResponse.refreshDeferred === true),
            dirty: this._savedRevision < this._revision,
            revision: this._revision,
            savedRevision: this._savedRevision,
            canEditCart: this.canEditCart(),
            canStartWrite: this._opened && !this._closing && !this._exclusive && !this._reconciling && !this._reconcileBlocked
        };
    };

    KShopWriteCoordinator.prototype._emitState = function() {
        this._onStateChange(this._stateSnapshot());
    };

    return {
        KShopRequestMux: KShopRequestMux,
        KShopWriteCoordinator: KShopWriteCoordinator,
        KShopProtocol: KShopProtocol,
        cartEquals: cartEquals,
        isValidBulkSnapshot: isValidBulkSnapshot
    };
});
