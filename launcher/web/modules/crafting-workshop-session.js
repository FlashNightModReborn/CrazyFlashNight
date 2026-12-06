/** Shared headless session primitives for crafting workshops (preview coalescing,
 *  draft count preservation, bounded shop-return restoration, procurement row
 *  projection, output yield/toast projection and #383 returned-mod formatting). */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.CraftingWorkshopSession = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
    'use strict';

    var RETURN_CONTEXT_TTL_MS = 15 * 60 * 1000;
    var _returnContext = null;

    function normalizeCount(value, maxCount) {
        var limit = Math.max(1, Math.min(99, Math.floor(Number(maxCount) || 99)));
        var next = Math.floor(Number(value));
        if (!isFinite(next) || next < 1) return 1;
        return Math.min(limit, next);
    }

    /** Single-flight + single-slot coalescing preview queue for dedicated workshops. */
    function PreviewQueue(options) {
        options = options || {};
        this._send = typeof options.send === 'function' ? options.send : function() { return null; };
        this._onBusyChange = typeof options.onBusyChange === 'function' ? options.onBusyChange : function() {};
        this._flight = null;
        this._queued = null;
        this._seq = 0;
        this._generation = 0;
        this._latestAcceptedSeq = 0;
        this._lastAcceptedToken = '';
        this._lastAcceptedKey = '';
    }

    function intentKey(intent) {
        if (!intent) return '';
        return [
            String(intent.category || ''),
            String(intent.recipeIndex),
            String(intent.craftCount),
            intent.useBattleBox ? '1' : '0',
            String(intent.techniqueSig || '')
        ].join('|');
    }

    PreviewQueue.prototype.reset = function() {
        this._generation++;
        this._seq++;
        this._flight = null;
        this._queued = null;
        this._latestAcceptedSeq = 0;
        this._lastAcceptedToken = '';
        this._lastAcceptedKey = '';
        this._onBusyChange(false);
    };

    PreviewQueue.prototype.invalidateToken = function() {
        this._seq++;
        this._latestAcceptedSeq = 0;
        this._lastAcceptedToken = '';
        this._lastAcceptedKey = '';
    };

    PreviewQueue.prototype.isBusy = function() {
        return !!(this._flight || this._queued);
    };

    PreviewQueue.prototype.matchesAccepted = function(token, intent) {
        return !!token
            && token === this._lastAcceptedToken
            && this._latestAcceptedSeq === this._seq
            && intentKey(intent) === this._lastAcceptedKey;
    };

    PreviewQueue.prototype.request = function(intent, cb) {
        var key = intentKey(intent);
        var entry = {
            generation: this._generation,
            seq: ++this._seq,
            key: key,
            intent: intent,
            cb: typeof cb === 'function' ? cb : function() {}
        };
        this._latestAcceptedSeq = 0;
        this._lastAcceptedToken = '';
        this._lastAcceptedKey = '';
        if (this._flight && this._flight.generation === entry.generation && this._flight.key === key) {
            this._flight.seq = entry.seq;
            this._flight.cb = entry.cb;
            this._queued = null;
            this._onBusyChange(true);
            return this._flight.callId || 'coalesced';
        }
        this._queued = entry;
        this._onBusyChange(true);
        if (!this._flight) return this._dispatchNext();
        return 'queued';
    };

    PreviewQueue.prototype._dispatchNext = function() {
        if (this._flight || !this._queued) {
            this._onBusyChange(this.isBusy());
            return null;
        }
        var current = this._queued;
        this._queued = null;
        this._flight = current;
        var self = this;
        var callId = this._send(current.intent, function(response) {
            if (self._flight !== current) return;
            self._flight = null;
            var stale = current.generation !== self._generation
                || current.seq !== self._seq
                || !!self._queued;
            if (!stale) {
                if (response && response.success) {
                    var reqUseBb = !!current.intent.useBattleBox;
                    if (Object.prototype.hasOwnProperty.call(response, 'useBattleBox')
                            && (response.useBattleBox === true) !== reqUseBb) {
                        self._latestAcceptedSeq = 0;
                        self._lastAcceptedToken = '';
                        self._lastAcceptedKey = '';
                        current.cb({ success: false, error: 'stale_state' }, current.intent);
                    } else {
                        self._lastAcceptedToken = typeof response.craftToken === 'string' ? response.craftToken : '';
                        self._lastAcceptedKey = current.key;
                        self._latestAcceptedSeq = current.seq;
                        current.cb(response, current.intent);
                    }
                } else {
                    self._latestAcceptedSeq = 0;
                    self._lastAcceptedToken = '';
                    self._lastAcceptedKey = '';
                    current.cb(response || { success: false, error: 'invalid_response' }, current.intent);
                }
            }
            if (self._queued) self._dispatchNext();
            else self._onBusyChange(false);
        });
        current.callId = callId;
        if (!callId) {
            this._flight = null;
            var isCurrent = current.generation === this._generation && current.seq === this._seq && !this._queued;
            if (isCurrent) {
                this._onBusyChange(false);
                current.cb({ success: false, error: 'disconnected' }, current.intent);
            } else if (this._queued) {
                this._dispatchNext();
            } else {
                this._onBusyChange(false);
            }
            return null;
        }
        return callId;
    };

    /** Per-session in-memory draft counts (cleared on panel close unless preserved by return context). */
    function DraftStore() {
        this._counts = {};
    }

    DraftStore.prototype._key = function(category, recipeIndex) {
        return String(category || '') + '\0' + String(recipeIndex);
    };

    DraftStore.prototype.set = function(category, recipeIndex, count, maxCount) {
        if (recipeIndex == null || recipeIndex < 0) return 1;
        var val = normalizeCount(count, maxCount);
        this._counts[this._key(category, recipeIndex)] = val;
        return val;
    };

    DraftStore.prototype.get = function(category, recipeIndex, maxCount) {
        if (recipeIndex == null || recipeIndex < 0) return 1;
        var raw = this._counts[this._key(category, recipeIndex)];
        return raw == null ? 1 : normalizeCount(raw, maxCount);
    };

    DraftStore.prototype.clear = function() {
        this._counts = {};
    };

    function strictNonNegativeInt(value) {
        return typeof value === 'number' && isFinite(value)
            && Math.floor(value) === value && value >= 0;
    }

    function strictPositiveInt(value) {
        return typeof value === 'number' && isFinite(value)
            && Math.floor(value) === value && value >= 1;
    }

    function resolveOutputDisplayName(recipe) {
        if (!recipe || typeof recipe !== 'object') return '';
        var out = recipe.output && typeof recipe.output === 'object' ? recipe.output : null;
        if (out && typeof out.displayName === 'string' && out.displayName) return out.displayName;
        if (out && typeof out.name === 'string' && out.name) return out.name;
        return typeof recipe.title === 'string' ? recipe.title : '';
    }

    /** Project authoritative output quantity and owned summary without leaking stale preview totals
     *  or mistaking equipment enhancementLevel/value for item quantity. */
    function projectOutputSummary(recipe, preview, craftCount, options) {
        options = options || {};
        var unitWord = typeof options.unitWord === 'string' && options.unitWord ? options.unitWord : '件';
        var ownedWord = typeof options.ownedWord === 'string' && options.ownedWord ? options.ownedWord : '现存';
        var previewBusy = options.previewBusy === true;
        var requestedCount = normalizeCount(craftCount == null ? 1 : craftCount, 99);
        var recipeOutput = recipe && recipe.output && typeof recipe.output === 'object' ? recipe.output : null;
        var previewOutput = preview && preview.output && typeof preview.output === 'object' ? preview.output : null;
        var previewRecipeMatches = !!(preview && (preview.recipeIndex == null || recipe == null
            || recipe.recipeIndex == null || Number(preview.recipeIndex) === Number(recipe.recipeIndex)));
        var previewCountMatches = !!(preview && (preview.craftCount == null
            ? requestedCount === 1 : Number(preview.craftCount) === requestedCount));
        var previewCurrent = !!(previewOutput && previewRecipeMatches && previewCountMatches && !previewBusy);
        var isEquipment = !!((previewCurrent && previewOutput.itemKind === 'equipment')
            || (recipeOutput && recipeOutput.itemKind === 'equipment'));
        var batchEligible = !isEquipment && !!(recipe && recipe.batchEligible === true);
        var effectiveBatches = batchEligible ? requestedCount : 1;

        var unitQuantity = 1;
        var hasExplicitUnitQty = false;
        if (!isEquipment) {
            if (recipeOutput && strictPositiveInt(recipeOutput.quantity)) {
                unitQuantity = recipeOutput.quantity;
                hasExplicitUnitQty = true;
            } else if (recipeOutput && recipeOutput.itemKind !== 'equipment'
                    && strictPositiveInt(recipeOutput.value)) {
                unitQuantity = recipeOutput.value;
                hasExplicitUnitQty = true;
            }
        }

        var totalQuantity = 1;
        if (!isEquipment) {
            if (previewCurrent) {
                var delivery = preview.outputDelivery && typeof preview.outputDelivery === 'object'
                    ? preview.outputDelivery : null;
                if (strictPositiveInt(previewOutput.quantity)) {
                    totalQuantity = previewOutput.quantity;
                } else if (delivery && strictPositiveInt(delivery.quantity)) {
                    totalQuantity = delivery.quantity;
                } else {
                    totalQuantity = unitQuantity * effectiveBatches;
                }
                if (!hasExplicitUnitQty && totalQuantity >= effectiveBatches
                        && totalQuantity % effectiveBatches === 0) {
                    unitQuantity = totalQuantity / effectiveBatches;
                }
            } else {
                totalQuantity = unitQuantity * effectiveBatches;
            }
        }

        var enhancementLevel = 0;
        if (isEquipment) {
            if (previewCurrent && strictPositiveInt(previewOutput.enhancementLevel)) {
                enhancementLevel = previewOutput.enhancementLevel;
            } else if (recipeOutput && strictPositiveInt(recipeOutput.enhancementLevel)) {
                enhancementLevel = recipeOutput.enhancementLevel;
            }
        }

        var ownedTotal = (recipe && recipe.owned && typeof recipe.owned === 'object'
            && strictNonNegativeInt(recipe.owned.total)) ? recipe.owned.total : null;
        var isMultiUnit = !isEquipment && unitQuantity > 1;

        var yieldLabel;
        var shortYieldText;
        if (isEquipment) {
            var enhSuffix = enhancementLevel > 1 ? ('（强化 +' + enhancementLevel + '）') : '';
            yieldLabel = '本次产出 1 ' + unitWord + enhSuffix;
            shortYieldText = '本次产出 1 ' + unitWord + (enhancementLevel > 1 ? (' +' + enhancementLevel) : '');
        } else if (isMultiUnit) {
            if (effectiveBatches > 1) {
                yieldLabel = '单次 ×' + unitQuantity + ' · 本次产出 ' + totalQuantity + ' ' + unitWord
                    + '（' + effectiveBatches + ' 批）';
                shortYieldText = '本次产出 ' + totalQuantity + ' ' + unitWord
                    + '（' + unitQuantity + ' ' + unitWord + '/次 × ' + effectiveBatches + '）';
            } else {
                yieldLabel = '单次产出 ×' + unitQuantity + ' · 本次获得 ' + totalQuantity + ' ' + unitWord;
                shortYieldText = '本次产出 ' + totalQuantity + ' ' + unitWord
                    + '（' + unitQuantity + ' ' + unitWord + '/次）';
            }
        } else {
            yieldLabel = '本次产出 ' + totalQuantity + ' ' + unitWord;
            shortYieldText = '本次产出 ' + totalQuantity + ' ' + unitWord;
        }

        var ownedText = ownedTotal != null ? (ownedWord + ' ' + ownedTotal + ' ' + unitWord) : '';
        var summaryLine = ownedText ? (yieldLabel + ' · ' + ownedText) : yieldLabel;

        return {
            isEquipment: isEquipment,
            batchEligible: batchEligible,
            craftCount: effectiveBatches,
            unitQuantity: unitQuantity,
            totalQuantity: totalQuantity,
            ownedTotal: ownedTotal,
            enhancementLevel: enhancementLevel,
            isPreviewCurrent: previewCurrent,
            isPending: previewBusy,
            isMultiUnit: isMultiUnit,
            unitWord: unitWord,
            unitBadgeText: isMultiUnit ? ('×' + unitQuantity) : '',
            totalBadgeText: '×' + totalQuantity,
            yieldLabel: yieldLabel,
            shortYieldText: shortYieldText,
            ownedText: ownedText,
            summaryLine: summaryLine
        };
    }

    /** Format commit success toast with authoritative crafted quantity for stackable items. */
    function formatCraftedToast(prefix, crafted, fallbackName) {
        var out = crafted && typeof crafted === 'object' ? crafted : null;
        var name = (out && typeof out.displayName === 'string' && out.displayName)
            || (out && typeof out.name === 'string' && out.name)
            || (typeof fallbackName === 'string' ? fallbackName : '');
        var isEquipment = !!(out && out.itemKind === 'equipment');
        var qty = (!isEquipment && out && strictPositiveInt(out.quantity)) ? out.quantity : null;
        return String(prefix || '') + name + (qty != null ? (' ×' + qty) : '');
    }

    /** Bounded one-shot return context across crafting -> npcshop/kshop -> crafting replace. */
    function saveReturnContext(ctx) {
        if (!ctx || typeof ctx.category !== 'string' || !ctx.category
                || typeof ctx.recipeId !== 'string' || !ctx.recipeId.trim()
                || !strictNonNegativeInt(ctx.recipeIndex)
                || (ctx.returnSource !== 'npcshop_return' && ctx.returnSource !== 'kshop_return')) {
            _returnContext = null;
            return null;
        }
        var mixState = null;
        if (ctx.mixState && typeof ctx.mixState === 'object') {
            var countsCopy = {};
            if (ctx.mixState.counts && typeof ctx.mixState.counts === 'object') {
                var cKeys = Object.keys(ctx.mixState.counts);
                for (var ci = 0; ci < cKeys.length; ci++) {
                    var cv = Math.floor(Number(ctx.mixState.counts[cKeys[ci]]) || 0);
                    if (cv >= 0 && cv <= 20) countsCopy[cKeys[ci]] = cv;
                }
            }
            mixState = {
                counts: countsCopy,
                ice: ctx.mixState.ice === true,
                aged: ctx.mixState.aged === true,
                shake: typeof ctx.mixState.shake === 'string' ? ctx.mixState.shake : 'none',
                revealed: ctx.mixState.revealed === true,
                filter: ctx.mixState.filter && typeof ctx.mixState.filter === 'object'
                    ? { tab: String(ctx.mixState.filter.tab || 'name'), value: String(ctx.mixState.filter.value || '') }
                    : { tab: 'name', value: '' },
                inspectedIndex: strictNonNegativeInt(ctx.mixState.inspectedIndex) ? ctx.mixState.inspectedIndex : null
            };
        }
        _returnContext = {
            category: ctx.category,
            recipeId: ctx.recipeId.trim(),
            recipeIndex: ctx.recipeIndex,
            returnSource: ctx.returnSource,
            craftCount: normalizeCount(ctx.craftCount, 99),
            useBattleBox: ctx.useBattleBox === true,
            scrollTop: Math.max(0, Number(ctx.scrollTop) || 0),
            detailScrollTop: Math.max(0, Number(ctx.detailScrollTop) || 0),
            searchQuery: typeof ctx.searchQuery === 'string' ? ctx.searchQuery : '',
            selectedBook: typeof ctx.selectedBook === 'string' ? ctx.selectedBook : '',
            craftableOnly: ctx.craftableOnly === true,
            filterPath: Array.isArray(ctx.filterPath) ? ctx.filterPath.slice() : [],
            mixState: mixState,
            savedAt: Date.now()
        };
        return _returnContext;
    }

    function peekReturnContext(category, recipeIndex, returnSource) {
        if (!_returnContext) return null;
        if (Date.now() - _returnContext.savedAt > RETURN_CONTEXT_TTL_MS) {
            _returnContext = null;
            return null;
        }
        if (typeof category !== 'string' || !category || _returnContext.category !== category) return null;
        if (!strictNonNegativeInt(recipeIndex) || _returnContext.recipeIndex !== recipeIndex) return null;
        if ((returnSource !== 'npcshop_return' && returnSource !== 'kshop_return')
                || _returnContext.returnSource !== returnSource) return null;
        return _returnContext;
    }

    function consumeReturnContext(category, recipeIndex, returnSource) {
        var match = peekReturnContext(category, recipeIndex, returnSource);
        _returnContext = null;
        return match;
    }

    function clearReturnContext() {
        _returnContext = null;
    }

    var REMOTE_BUY_LABEL = '补齐材料';
    var REMOTE_BUY_BUSY_LABEL = '核算中…';
    var REMOTE_BUY_TOOLTIP = '从已解锁金币 NPC 商店远程补齐可购材料（另收 30% 免跑腿费）';
    var REMOTE_BUY_SHORT_HINT = '缺料可远程代购（+30% 免跑腿费）';

    function hasMissingMaterials(preview) {
        if (!preview || !Array.isArray(preview.materials)) return false;
        for (var i = 0; i < preview.materials.length; i++) {
            var entry = preview.materials[i];
            if (entry && entry.enough === false) return true;
        }
        return false;
    }

    /** Project actionable procurement actions for a single material row using authoritative demand fields. */
    function projectMaterialProcurement(material, directShopNavigation) {
        if (!material || material.enough) return null;
        var demand = material.procurement || null;
        var obtainMissing = demand && typeof demand.obtainMissing === 'number' && isFinite(demand.obtainMissing)
            ? Math.max(0, Math.floor(demand.obtainMissing)) : 0;
        var relocateMissing = demand && typeof demand.relocateMissing === 'number' && isFinite(demand.relocateMissing)
            ? Math.max(0, Math.floor(demand.relocateMissing)) : 0;
        var rawSources = (obtainMissing > 0 && demand && Array.isArray(demand.sources)) ? demand.sources : [];
        var actions = [];
        for (var i = 0; i < rawSources.length; i++) {
            var src = rawSources[i];
            if (!src) continue;
            if (src.kind === 'npcshop' && src.shopId && strictNonNegativeInt(src.catalogIndex)) {
                var label = String(src.label || src.shopId || '商店');
                actions.push({
                    kind: 'npcshop',
                    source: src,
                    label: label,
                    buttonText: '前往' + label,
                    enabled: directShopNavigation === true,
                    reason: directShopNavigation === true ? '' : '需摩托车或越野车基建'
                });
            } else if (src.kind === 'kshop' && src.entryId && strictNonNegativeInt(src.catalogIndex)) {
                actions.push({
                    kind: 'kshop',
                    source: src,
                    label: 'K点商城',
                    buttonText: '前往K点商城',
                    enabled: directShopNavigation === true,
                    reason: directShopNavigation === true ? '' : '需摩托车或越野车基建'
                });
            }
        }
        var craftingSources = Array.isArray(material.craftingSources) ? material.craftingSources : [];
        var deficitText = (obtainMissing > 0 && relocateMissing > 0)
            ? ('差 ' + obtainMissing + ' 件，另需移出 ' + relocateMissing + ' 件')
            : (obtainMissing > 0
                ? ('差 ' + obtainMissing + ' 件')
                : (relocateMissing > 0 ? ('需移出 ' + relocateMissing + ' 件') : ''));
        return {
            deficit: obtainMissing,
            obtainMissing: obtainMissing,
            relocateMissing: relocateMissing,
            deficitText: deficitText,
            relocateText: relocateMissing > 0 ? ('已有 ' + relocateMissing + ' 件位于装备栏/战备箱，请先移出') : '',
            actions: actions,
            craftingSources: craftingSources,
            hasRelocate: relocateMissing > 0,
            demand: demand
        };
    }

    /** Format #383 authoritative returnedMods array for player-readable preview/commit notice. */
    function formatReturnedMods(returnedMods) {
        if (!Array.isArray(returnedMods) || !returnedMods.length) return null;
        var parts = [];
        var total = 0;
        for (var i = 0; i < returnedMods.length; i++) {
            var row = returnedMods[i];
            if (!row || typeof row !== 'object') continue;
            var qty = Math.max(1, Math.floor(Number(row.count) || 1));
            total += qty;
            var name = String(row.displayName || row.name || '插件');
            parts.push(qty > 1 ? (name + ' ×' + qty) : name);
        }
        if (!parts.length) return null;
        return {
            totalCount: total,
            items: returnedMods.slice(),
            summaryText: '消耗装备含已装插件，合成时将自动卸下并返还至材料栏：' + parts.join('、'),
            compactText: '自动返还插件（' + total + '）：' + parts.join('、')
        };
    }

    return {
        RETURN_CONTEXT_TTL_MS: RETURN_CONTEXT_TTL_MS,
        REMOTE_BUY_LABEL: REMOTE_BUY_LABEL,
        REMOTE_BUY_BUSY_LABEL: REMOTE_BUY_BUSY_LABEL,
        REMOTE_BUY_TOOLTIP: REMOTE_BUY_TOOLTIP,
        REMOTE_BUY_SHORT_HINT: REMOTE_BUY_SHORT_HINT,
        hasMissingMaterials: hasMissingMaterials,
        normalizeCount: normalizeCount,
        PreviewQueue: PreviewQueue,
        DraftStore: DraftStore,
        saveReturnContext: saveReturnContext,
        peekReturnContext: peekReturnContext,
        consumeReturnContext: consumeReturnContext,
        clearReturnContext: clearReturnContext,
        projectMaterialProcurement: projectMaterialProcurement,
        formatReturnedMods: formatReturnedMods,
        resolveOutputDisplayName: resolveOutputDisplayName,
        projectOutputSummary: projectOutputSummary,
        formatCraftedToast: formatCraftedToast
    };
});
