/**
 * KShop catalog presentation.
 *
 * Owns taxonomy navigation, filtering and catalog card binding. Authority stays
 * in kshop.js and is exposed here through read-only state and explicit intents.
 */
(function(root, factory) {
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.KShopCatalogPresenter = api;
})(typeof window !== 'undefined' ? window : this, function() {
    'use strict';

    function isStackable(item) {
        return !!item && (item.majorType === '消耗品' || item.majorType === '收集品');
    }

    function isLocked(item, playerLevel, reverseLevel) {
        return !!item && Number(item.level) > Number(playerLevel || 0) + Number(reverseLevel || 0);
    }

    function isAtLimit(item) {
        return !!item && isFinite(Number(item.maxQuantity)) && Number(item.maxQuantity) <= 0;
    }

    function displayName(item) {
        return String(item && (item.displayname || item.displayName) || '');
    }

    function matchesSearch(item, query) {
        query = String(query || '').trim().toLowerCase();
        return !query || displayName(item).toLowerCase().includes(query);
    }

    function findCatalogItem(catalog, idx) {
        catalog = catalog || [];
        for (var i = 0; i < catalog.length; i++) {
            if (Number(catalog[i].idx) === Number(idx)) return catalog[i];
        }
        return null;
    }

    function matchesCategory(item, path, itemFilter) {
        path = path || [];
        if (!path.length) return true;
        if (path.length === 1) {
            return path[0] === 'set' ? itemFilter.setPath(item).length > 0 : true;
        }
        if (path[0] === 'category') {
            return itemFilter.matchesPath(item, path.slice(1), function(entry) {
                return itemFilter.catalogPath(entry);
            });
        }
        if (path[0] === 'set') return itemFilter.matchesPath(item, path.slice(1), itemFilter.setPath);
        if (path[0] === 'curated') return String(item && item.type || '未分组') === String(path[1]);
        return false;
    }

    function buildCategoryTree(catalog, itemFilter) {
        catalog = catalog || [];
        var automaticTree = itemFilter.build(catalog, function(item) {
            return itemFilter.catalogPath(item);
        });
        var curatedTree = itemFilter.build(catalog, function(item) {
            var group = String(item && item.type || '未分组');
            return [{id:group, label:group}];
        });
        var setTree = itemFilter.buildSetTree(catalog);
        var branches = [{id:'category', label:'类别', tree:automaticTree}];
        if (setTree.children.length) branches.push({id:'set', label:'套装', tree:setTree});
        branches.push({id:'curated', label:'专柜', tree:curatedTree});
        return itemFilter.branchTree(branches, catalog.length);
    }

    function CatalogPresenter(options) {
        options = options || {};
        this._state = options.state || {};
        this._intent = options.intent || {};
        this._path = [];
        this._tree = null;
        this._navigator = null;
        this._composition = null;
        this._iconsLoaded = false;
        this._query = '';
        this._searchComposing = false;
    }

    CatalogPresenter.prototype._catalog = function() {
        return this._state.getCatalog ? this._state.getCatalog() || [] : [];
    };

    CatalogPresenter.prototype.find = function(idx) {
        return findCatalogItem(this._catalog(), idx);
    };

    CatalogPresenter.prototype.isLocked = function(item) {
        return isLocked(item,
            this._state.getPlayerLevel ? this._state.getPlayerLevel() : 0,
            this._state.getReverseLevel ? this._state.getReverseLevel() : 0);
    };

    CatalogPresenter.prototype.createView = function(densityController) {
        var self = this;
        var composition = KShopViews.createCatalog({
            renderItem: function(item) { return self.renderCard(item); },
            bindItem: function(card) { self.bindCard(card); },
            render: function() { self.render(); },
            exportOffer: function(item) {
                if (!item || self.isLocked(item) || item.type === '非卖品' || isAtLimit(item)) return null;
                return {
                    subjectKind: 'catalogEntry',
                    sourceRef: {catalogIdx:item.idx},
                    offeredOperations: ['shop.addCartIntent']
                };
            }
        });
        this._composition = composition;
        this._navigator = new ItemFilter.FilterNavigator({
            className:'kshop-category-navigator item-filter-navigator',
            ariaLabel:'商城商品分类',
            presentation:'drilldown',
            visualStyle:'catalog',
            breadcrumbHost:composition.chrome.breadcrumbHost,
            onChange:function(path) {
                self._path = path;
                if (self._intent.clearSelection) self._intent.clearSelection();
                self.render({preserveScroll:false});
                self._decorateButtons();
            }
        });
        while (composition.categoryBar.firstChild) {
            composition.categoryBar.removeChild(composition.categoryBar.firstChild);
        }
        composition.categoryBar.appendChild(this._navigator.root);
        this._mountSearch(composition);
        if (densityController) densityController.register(composition.renderer);
        return composition.view;
    };

    CatalogPresenter.prototype._mountSearch = function(composition) {
        var self = this;
        if (this._searchShortcut) document.removeEventListener('keydown', this._searchShortcut);
        var group = document.createElement('div');
        group.className = 'kshop-catalog-search';
        var input = this._searchInput = document.createElement('input');
        input.type = 'search';
        input.size = 16;
        input.className = 'workbench-search-input';
        input.placeholder = '搜索商品名称';
        input.setAttribute('aria-label', '搜索商城商品名称');
        input.setAttribute('aria-keyshortcuts', '/');
        input.setAttribute('data-browser-native', '1');
        var clear = this._clearSearchButton = document.createElement('button');
        clear.type = 'button';
        clear.className = 'kshop-catalog-search-clear';
        clear.textContent = '×';
        clear.hidden = true;
        clear.setAttribute('aria-label', '清空商城商品搜索');
        group.appendChild(input);
        group.appendChild(clear);
        composition.chrome.toolbar.insertBefore(group, composition.categoryBar);

        input.addEventListener('compositionstart', function() { self._searchComposing = true; });
        input.addEventListener('compositionend', function() {
            self._searchComposing = false;
            self._updateSearch();
        });
        input.addEventListener('input', function(event) {
            if (!self._searchComposing && !event.isComposing) self._updateSearch();
        });
        input.addEventListener('keydown', function(event) {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (self._searchComposing || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            self.consumeEscape();
        });
        clear.addEventListener('click', function() {
            input.focus({preventScroll:true});
            self.clearSearch();
        });
        this._searchShortcut = function(event) {
            if (event.key !== '/' || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey
                    || self._searchComposing || event.isComposing || event.keyCode === 229 || !self._searchAvailable()) return;
            if (event.target.closest && event.target.closest(
                'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[data-browser-native]')) return;
            event.preventDefault();
            input.focus({preventScroll:true});
        };
        document.addEventListener('keydown', this._searchShortcut);
    };

    CatalogPresenter.prototype._searchAvailable = function() {
        var input = this._searchInput;
        return !!input && Panels.getActive() === 'kshop'
            && !input.closest('[hidden],[inert],[aria-hidden="true"]') && input.getClientRects().length > 0;
    };

    CatalogPresenter.prototype._updateSearch = function() {
        var value = this._searchInput.value;
        var query = value.trim().toLowerCase();
        this._clearSearchButton.hidden = !value;
        if (query === this._query) return;
        this._query = query;
        if (this._intent.clearSelection) this._intent.clearSelection();
        this.render({preserveScroll:false});
    };

    CatalogPresenter.prototype.clearSearch = function(render) {
        if (!this._searchInput) return;
        this._searchInput.value = '';
        if (render !== false) this._updateSearch();
        else {
            this._query = '';
            this._clearSearchButton.hidden = true;
        }
    };

    CatalogPresenter.prototype.consumeEscape = function() {
        if (!this._searchAvailable()) return false;
        if (this._searchComposing) return true;
        if (this._searchInput.value) this.clearSearch();
        else if (document.activeElement === this._searchInput) this._searchInput.blur();
        else return false;
        return true;
    };

    CatalogPresenter.prototype.isProcurementFiltered = function() {
        if (!this._query || !this._state.getProcurementIndex) return false;
        var index = this._state.getProcurementIndex();
        var target = index == null ? null : this.find(index);
        return !!target && !matchesSearch(target, this._query);
    };

    CatalogPresenter.prototype.getComposition = function() { return this._composition; };
    CatalogPresenter.prototype.getView = function() { return this._composition && this._composition.view; };
    CatalogPresenter.prototype.getGrid = function() { return this._composition && this._composition.grid; };
    CatalogPresenter.prototype.getRenderer = function() { return this._composition && this._composition.renderer; };
    CatalogPresenter.prototype.getLoading = function() { return this._composition && this._composition.loading; };

    CatalogPresenter.prototype.reset = function() {
        this._path = [];
        this._searchComposing = false;
        this.clearSearch(false);
        if (this._intent.clearSelection) this._intent.clearSelection();
    };

    CatalogPresenter.prototype.rebuildCategories = function() {
        this._tree = buildCategoryTree(this._catalog(), ItemFilter);
        this._path = ItemFilter.validPath(this._tree, this._path);
        if (this._navigator) this._navigator.setModel(this._tree, this._path);
        this._decorateButtons();
    };

    CatalogPresenter.prototype._decorateButtons = function() {
        if (!this._navigator) return;
        var buttons = this._navigator.root.querySelectorAll('[data-filter-path]');
        for (var i = 0; i < buttons.length; i++) {
            var label = buttons[i].querySelector('span');
            buttons[i].setAttribute('data-cat', label ? label.textContent.replace(/^全部/, '') || '全部' : '全部');
            buttons[i].setAttribute('data-audio-cue', 'select');
        }
    };

    CatalogPresenter.prototype.render = function(renderOptions) {
        if (!this._composition) return;
        if (typeof PanelTooltip !== 'undefined' && PanelTooltip.hide) PanelTooltip.hide();
        var catalog = this._catalog();
        var visible = [];
        for (var i = 0; i < catalog.length; i++) {
            if (matchesCategory(catalog[i], this._path, ItemFilter)
                    && matchesSearch(catalog[i], this._query)) visible.push(catalog[i]);
        }
        this._composition.renderer.options.emptyText = this._query
            ? '当前分类没有匹配商品；清空搜索或切换分类'
            : this._composition.emptyText;
        this._composition.renderer.render(visible, renderOptions);
        this.setSelected(this._state.getSelectedIdx ? this._state.getSelectedIdx() : null);
        this._composition.chrome.setMeta(visible.length + ' 件');
        if (!this._iconsLoaded && typeof Icons !== 'undefined') {
            var self = this;
            Icons.load(function() {
                self._iconsLoaded = true;
                self.render({forceItemRender:true});
                if (self._intent.iconsReady) self._intent.iconsReady();
            });
        }
        if (this._intent.renderComplete) this._intent.renderComplete();
    };

    CatalogPresenter.prototype.setSelected = function(idx) {
        if (this._composition) this._composition.renderer.setSelectedKey(idx);
    };

    CatalogPresenter.prototype.renderCard = function(item) {
        var locked = this.isLocked(item);
        var nosale = item.type === '非卖品';
        var atLimit = isAtLimit(item);
        var stackable = isStackable(item);
        var name = displayName(item);
        var actionHtml = '';
        if (!nosale && !locked && !atLimit) {
            // 不挂声明式 cue: 加购可被本地拒绝, 由 handler 按结果播 activate/illegal (契约 §5.2)
            actionHtml = '<button class="kshop-add-btn' + (stackable ? '' : ' kshop-add-single')
                + '" data-idx="' + item.idx + '" aria-label="加入购物车">'
                + (stackable ? '+' : '加入') + '</button>';
        }
        var card = Workbench.ItemCard.renderCatalog({
            skin:'kshop', item:item, id:item.idx,
            iconHtml:this._intent.iconHtml ? this._intent.iconHtml(item.icon) : '',
            name:name, meta:item.subType || item.majorType || item.type,
            price:item.price, priceLabel:'K', locked:locked || atLimit,
            lockReason:atLimit ? '已达持有上限' : ('Lv.' + item.level + ' 解锁'), nosale:nosale,
            ariaLabel:name + '，K ' + item.price,
            balanceSummary:item.balanceSummary,
            extraHtml:actionHtml
        });
        if (typeof WorkbenchComponents !== 'undefined'
                && WorkbenchComponents.ProcurementHighlight) {
            WorkbenchComponents.ProcurementHighlight.decorateCard(
                card, item.procurement, document);
        }
        return card;
    };

    CatalogPresenter.prototype.bindCard = function(card) {
        var self = this;
        var idx = Number(card.getAttribute('data-idx'));
        var item = this.find(idx);
        if (item && this._intent.bindTooltip) this._intent.bindTooltip(card, item);
        Workbench.EntityTile.bindActivation(card, {
            itemName:displayName(item),
            label:card.getAttribute('aria-label') || '',
            selected:this._state.getSelectedIdx && this._state.getSelectedIdx() === idx,
            inspectable:!!item,
            actionable:!!item && !this.isLocked(item) && item.type !== '非卖品' && !isAtLimit(item),
            disabled:!item || this.isLocked(item) || item.type === '非卖品' || isAtLimit(item),
            onBlocked:function() { self._explainBlockedCard(item); },
            onActivate:function(event) { self._activateCard(event); }
        });
        var addButton = card.querySelector('.kshop-add-btn');
        if (addButton) {
            Workbench.EntityTile.labelAction(addButton, displayName(item), '加入购物车');
            addButton.addEventListener('click', function(event) {
                if (self._intent.addFromButton) self._intent.addFromButton(event);
            });
        }
        // V3 P3: 右键快捷加购（对齐 NPC 商店，R2 仅加购不结账；不注册 dblclick 避免与单击加购重叠）
        card.addEventListener('contextmenu', function(event) {
            if (event.target && event.target.closest && event.target.closest('button')) return;
            event.preventDefault();
            event.stopPropagation();
            self._activateCard(event);
        });
    };

    CatalogPresenter.prototype._explainBlockedCard = function(item) {
        if (!item) return;
        var reason = item.type === '非卖品' ? '该商品为非卖品，暂不支持购买。'
            : isAtLimit(item) ? '该商品已达持有上限，暂时无法继续购买。'
            : this.isLocked(item) ? '需要达到 Lv.' + item.level + ' 才能购买“' + displayName(item) + '”。'
            : '';
        if (reason && this._intent.toast) this._intent.toast(reason, 'warning', {silent:true});
        var A = typeof window !== 'undefined' ? window.BootstrapAudio : null;
        if (A && typeof A.cue === 'function') A.cue('illegal');
    };

    CatalogPresenter.prototype._activateCard = function(event) {
        if (event.target.closest && event.target.closest('button')) return;
        if (this._intent.consumeDragClick && this._intent.consumeDragClick()) return;
        var item = this.find(Number(event.currentTarget.getAttribute('data-idx')));
        if (!item) return;
        if (this.isLocked(item) || item.type === '非卖品' || isAtLimit(item)) {
            this._explainBlockedCard(item);
            return;
        }
        if (this._intent.select) this._intent.select(item, event.currentTarget);
        if (!this._state.canEdit || !this._state.canEdit()) return;
        if (this._intent.dispatchAdd) this._intent.dispatchAdd(item, 'single_click');
    };

    function tradeMessage(scope, code, copyFallback) {
        if (code === 'not_sent') return '请求未发出，请在连接恢复后重试。';
        if (code === 'not_committed') return '本次交易未保存，已恢复原有物品和余额。';
        if (code === 'commit_pending') return '上一笔交易仍在确认，请稍后再核对。';
        if (code === 'shop_receipt_invalid') return '交易记录暂不可用，请保留当前存档。';
        if (scope === 'checkout') {
            if (code === 'insufficient_kpoints') return 'K点不足！';
            if (code === 'inventory_full') return '背包容量不足，整单未扣款。';
            if (code === 'destination_full') return '对应收集项已达持有上限，整单未扣款。';
            if (code === 'invalid_quantity') return '购买数量超过当前商品上限，请按目录提示调整。';
            if (code === 'stale_state') return '商品、余额或背包状态已变化，请重新核对。';
            if (code === 'busy') return '商城正在处理上一项操作，请稍后再试。';
            if (code === 'timeout' || code === 'client_timeout' || code === 'reconcile_required') return '结账结果不确定，请先核对，不会自动重试。';
            if (code === 'disconnected') return '商城连接已断开，结账不会自动重试。';
            if (typeof console !== 'undefined' && console.warn) console.warn('[KShop checkout]', code);
            return copyFallback(code, '购买', '购买失败，请重试。');
        }
        if (scope === 'claim') {
            if (code === 'inventory_full') return '物品栏已满，无法领取！';
            if (code === 'destination_full') return '对应收集项已达持有上限，暂时无法领取！';
            if (code === 'acquire_failed') return '背包空间不足，无法领取！';
            if (code === 'item_not_found') return '商品不存在或已被领取。';
            if (code === 'stale_state') return '待领取列表已变化，请重新核对。';
            if (code === 'busy') return '商城正在处理上一项操作，请稍后再试。';
            if (code === 'timeout' || code === 'client_timeout' || code === 'reconcile_required') return '领取结果不确定，请先核对，未自动领取。';
            if (code === 'disconnected') return '商城连接已断开，领取不会自动重试。';
            if (typeof console !== 'undefined' && console.warn) console.warn('[KShop claim]', code);
            return copyFallback(code, '领取', '领取失败，请重试。');
        }
        if (scope === 'claimBatch') {
            if (code === 'inventory_full') return '物品栏已满，整批未领取！';
            if (code === 'destination_full') return '对应收集项已达持有上限，整批未领取！';
            if (code === 'acquire_failed') return '背包空间不足，整批未领取！';
            if (code === 'unknown_row' || code === 'stale_state') return '待领取列表已变化，请核对后重新勾选。';
            if (code === 'row_duplicate' || code === 'row_order_invalid'
                    || code === 'invalid_payload' || code === 'invalid_operation_id'
                    || code === 'unsupported_version') return '批量请求不合法，请刷新后重新勾选。';
            if (code === 'purchased_identity_collision') return '待领取列表数据冲突，整批未领取。';
            if (code === 'operation_conflict') return '同一批次号对应了不同请求，未重复领取。';
            if (code === 'batch_receipt_ledger_full') return '批量领取账本已满，请改用单项领取。';
            if (code === 'batch_lane_quarantined') return '批量领取账本数据异常，仅批量停用，单项领取仍可用。';
            if (code === 'busy') return '商城正在处理上一项操作，请稍后再试。';
            if (code === 'timeout' || code === 'client_timeout' || code === 'reconcile_required') return '批量领取结果不确定，请先核对，未自动重试。';
            if (code === 'disconnected') return '商城连接已断开，批量领取不会自动重试。';
            if (typeof console !== 'undefined' && console.warn) console.warn('[KShop claimBatch]', code);
            return copyFallback(code, '批量领取', '批量领取失败，请重试。');
        }
        return null;
    }

    return {
        CatalogPresenter:CatalogPresenter,
        tradeMessage:tradeMessage,
        isStackable:isStackable,
        isLocked:isLocked,
        findCatalogItem:findCatalogItem,
        matchesCategory:matchesCategory,
        matchesSearch:matchesSearch,
        buildCategoryTree:buildCategoryTree
    };
});
