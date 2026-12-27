/** Presentation-only secondary pages for NPCShop. Domain requests stay in npcshop.js. */
(function(root, factory) {
    'use strict';
    var api = factory(typeof module !== 'undefined' && module.exports
        ? require('./npcshop-runtime.js') : root.NpcShopRuntime);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.NpcShopSecondaryPages = api;
})(typeof window !== 'undefined' ? window : globalThis, function(runtime) {
    'use strict';

    function showGuideOnce(topic, message, notify) {
        var key = 'cf7.npcshop.guide.v1.' + topic;
        try {
            if (window.localStorage && window.localStorage.getItem(key) === '1') return false;
            if (window.localStorage) window.localStorage.setItem(key, '1');
        } catch (error) {}
        notify(message); return true;
    }

    function noop() {}
    function requirePort(options, name) {
        if (!options || typeof options[name] !== 'function') throw new Error('NPC secondary page requires ' + name + ' port');
        return options[name];
    }

    // 语义音效命令式入口（契约 §8）：仅本地拦截反馈使用，静态按钮走 data-audio-cue
    function cue(name) {
        var A = (typeof window !== 'undefined') ? window.BootstrapAudio : null;
        if (A && typeof A.cue === 'function') A.cue(name);
    }

    function catalogDisplayName(item) {
        return String(item && (item.displayName || item.title) || '');
    }

    function matchesSearch(item, query) {
        query = String(query || '').trim().toLowerCase();
        return !query || catalogDisplayName(item).toLowerCase().includes(query);
    }

    function createCatalogSearch(chrome, navigation, render) {
        var group = document.createElement('div');
        group.className = 'npcshop-catalog-search';
        var input = document.createElement('input');
        input.type = 'search';
        input.size = 16;
        input.className = 'workbench-search-input';
        input.placeholder = '搜索商品名称';
        input.setAttribute('aria-label', '搜索商店商品名称');
        input.setAttribute('aria-keyshortcuts', '/');
        input.setAttribute('data-browser-native', '1');
        var clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'npcshop-catalog-search-clear';
        clear.textContent = '×';
        clear.hidden = true;
        clear.setAttribute('aria-label', '清空商店商品搜索');
        group.appendChild(input);
        group.appendChild(clear);
        chrome.toolbar.insertBefore(group, chrome.toolbar.firstChild);

        var query = '', composing = false;
        function available() {
            return Panels.getActive() === 'npcshop' && !navigation.isReturning()
                && !input.closest('[hidden],[inert],[aria-hidden="true"]') && input.getClientRects().length > 0;
        }
        function update() {
            if (navigation.isReturning()) return;
            var next = input.value.trim().toLowerCase();
            clear.hidden = !input.value;
            if (query === next) return;
            query = next;
            render({preserveScroll:false});
        }
        function clearSearch() {
            input.value = '';
            update();
        }
        function consumeEscape() {
            if (!available()) return false;
            if (composing) return true;
            if (input.value) clearSearch();
            else if (document.activeElement === input) input.blur();
            else return false;
            return true;
        }
        function focusSearch(event) {
            if (event.key !== '/' || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey
                    || composing || event.isComposing || event.keyCode === 229 || !available()) return;
            if (event.target.closest && event.target.closest(
                'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[data-browser-native]')) return;
            event.preventDefault();
            input.focus({preventScroll:true});
        }
        input.addEventListener('compositionstart', function() { composing = true; });
        input.addEventListener('compositionend', function() { composing = false; update(); });
        input.addEventListener('input', function(event) {
            if (!composing && !event.isComposing) update();
        });
        input.addEventListener('keydown', function(event) {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (composing || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            consumeEscape();
        });
        clear.addEventListener('click', function() {
            input.focus({preventScroll:true});
            clearSearch();
        });
        document.addEventListener('keydown', focusSearch);

        return {
            filter:function(items, renderer) {
                renderer.options.emptyText = query
                    ? '没有匹配的商品；清空搜索查看全部' : '当前暂无商品';
                return query ? items.filter(function(item) { return matchesSearch(item, query); }) : items;
            },
            excludesTarget:function(catalog) {
                if (!query) return false;
                var target = navigation.debugState().catalogNavigation;
                if (!target || target.notFound || target.manualCleared) return false;
                return catalog.some(function(item) {
                    return Number(item.catalogIndex) === target.preferredCatalogIndex
                        && item.itemName === target.preferredItemName && !matchesSearch(item, query);
                });
            },
            setDisabled:function(disabled) { input.disabled = clear.disabled = disabled; },
            consumeEscape:consumeEscape,
            destroy:function() { document.removeEventListener('keydown', focusSearch); }
        };
    }

    function settlementViewModel(settlement, ui, formatError) {
        settlement = settlement || {};
        ui = ui || {};
        formatError = typeof formatError === 'function' ? formatError : errorMessage;
        var blockingError = settlement.blockingError || '';
        var sales = settlement.saleLines || [];
        var context = '待购和待售都只是清单；点击“确认交易”后整单才会一次生效。';
        if (blockingError === 'inventory_full') {
            context = '背包空间不足：可先整理背包与战备箱，返回后订单会自动重新核算。';
        } else if (ui.driftNotice) {
            context = String(ui.driftNotice);
        } else if (sales.some(function(line) { return line.scope === 'same_name'; })) {
            context = '同名全售只出售未强化且无插件的基础装备，强化、进阶和带插件装备会自动保护。';
        }
        return {
            status:blockingError ? formatError(blockingError) : (ui.driftNotice ? '报价已更新 · 请确认' : '整单可提交'),
            context:context,
            organizeVisible:blockingError === 'inventory_full',
            organizeDisabled:!!(ui.busy || ui.previewBusy || ui.spaceBusy),
            commitBusy:!!(ui.busy || ui.previewBusy),
            canCommit:!!settlement.canCommit && !ui.draftStale,
            commitState:blockingError || ui.draftStale ? 'blocked' : 'ready'
        };
    }

    function settlementInspection(kind, line, intent) {
        line = line || {};
        intent = intent || {};
        var sourceItem = intent.item || {};
        var item = {};
        for (var key in sourceItem) {
            if (Object.prototype.hasOwnProperty.call(sourceItem, key)) item[key] = sourceItem[key];
        }
        item.name = String(line.itemName || '');
        item.itemName = item.name;
        item.displayName = String(line.displayName || '');
        item.icon = String(line.icon || '');
        item.itemKind = String(line.itemKind || item.itemKind || '');
        var source = intent.source || {};
        if (kind === 'sale' && source.containerId === '背包') {
            return {
                viewId:'bag',
                slot:{
                    occupied:true,
                    physicalSlot:Number(source.slot),
                    slotLease:String(source.expectedLease || ''),
                    item:item
                }
            };
        }
        if (kind === 'purchase') {
            return {
                viewId:'catalog',
                slot:{occupied:true, slotLease:'', collectionKey:item.name, item:item}
            };
        }
        return {
            viewId:String(source.viewId || 'material'),
            slot:{
                occupied:true,
                slotLease:String(source.expectedLease || ''),
                collectionKey:String(source.key || line.sourceIdentity || item.name),
                item:item
            }
        };
    }

    function SettlementPresenter(options) {
        options = options || {};
        this._document = options.document;
        this._components = options.components;
        if (!this._document || !this._components || !options.host) {
            throw new Error('SettlementPresenter requires document, components, and host');
        }
        if (!options.tooltip || typeof options.tooltip.bindAsyncHover !== 'function') {
            throw new Error('SettlementPresenter requires NPC tooltip scope');
        }
        this._tooltip = options.tooltip;
        this._tooltipCache = options.tooltipCache || {};
        this._renderTooltipBasic = requirePort(options, 'renderTooltipBasic');
        this._renderTooltipRich = requirePort(options, 'renderTooltipRich');
        this._requestTooltip = requirePort(options, 'requestTooltip');
        this._ports = {
            onBack:requirePort(options, 'onBack'),
            onClose:requirePort(options, 'onClose'),
            onOrganize:requirePort(options, 'onOrganize'),
            onCommit:requirePort(options, 'onCommit'),
            onSetQuantity:requirePort(options, 'onSetQuantity'),
            onBulkSale:requirePort(options, 'onBulkSale'),
            onRemove:requirePort(options, 'onRemove'),
            onPurchaseBounds:requirePort(options, 'onPurchaseBounds'),
            onHelp:requirePort(options, 'onHelp'),
            onGuide:typeof options.onGuide === 'function' ? options.onGuide : noop,
            iconHtml:requirePort(options, 'iconHtml'),
            errorMessage:requirePort(options, 'errorMessage')
        };
        this._lineRecords = {purchase:{}, sale:{}};
        this.root = this._document.createElement('section');
        this.root.className = 'workbench-secondary-page npcshop-settlement-page';
        var root = this.root;
        this._keepImeLocal = function(event) {
            if ((event.key === 'Enter' || event.key === 'Escape')
                    && (event.isComposing || event.keyCode === 229)
                    && root.contains(event.target) && event.target.matches('.npcshop-settlement-quantity-input')) {
                event.stopImmediatePropagation();
            }
        };
        this._document.defaultView.addEventListener('keydown', this._keepImeLocal, true);
        this.root.innerHTML = '<header class="npcshop-settlement-header"><div class="workbench-secondary-actions">'
            + '<button type="button" data-trade-back data-audio-cue="back">← 返回选购</button>'
            + '<button type="button" data-trade-help aria-label="商店操作帮助">？</button></div>'
            + '<div><h2>交易结算</h2><p data-trade-context>价格与容量由游戏实时核算；确认后整单一次生效。</p></div>'
            + '<button type="button" data-trade-close data-audio-cue="back" aria-label="关闭 NPC 商店">×</button></header>'
            + '<div class="npcshop-settlement-columns"><section><h3>待购</h3><div class="npcshop-settlement-list" data-purchase-lines></div></section>'
            + '<section><h3>待售</h3><div class="npcshop-settlement-list" data-sale-lines></div></section></div>'
            + '<footer class="npcshop-settlement-summary"><div data-trade-economy></div><span data-trade-error></span>'
            + '<button type="button" data-space-organize hidden>整理空间</button>'
            + '<button type="button" data-trade-commit data-audio-cue="activate">确认交易</button></footer>';
        this.secondary = new this._components.SecondaryPage({
            root:this.root, role:'dialog', ariaLabel:'NPC 商店交易结算'
        });
        this.secondary.bindBack(this.root.querySelector('[data-trade-back]'), this._ports.onBack);
        this._helpButton = this.root.querySelector('[data-trade-help]');
        this.secondary.bindHelp(this._helpButton, this._ports.onHelp);
        this.secondary.bindClose(this.root.querySelector('[data-trade-close]'), this._ports.onClose);
        this._organizeButton = this.root.querySelector('[data-space-organize]');
        this._organizeHandler = this._ports.onOrganize;
        this._organizeButton.addEventListener('click', this._organizeHandler);
        this._columns = this.root.querySelector('.npcshop-settlement-columns');
        this._purchaseSection = this._columns.children[0];
        this._saleSection = this._columns.children[1];
        this.commitBar = new this._components.CommitBar({
            root:this.root.querySelector('.npcshop-settlement-summary'),
            statusNode:this.root.querySelector('[data-trade-error]'),
            primaryButton:this.root.querySelector('[data-trade-commit]'),
            label:'确认交易', onCommit:this._ports.onCommit
        });
        this.secondary.mount(options.host);
    }
    SettlementPresenter.prototype.open = function() {
        var lists = this.root.querySelectorAll('.npcshop-settlement-list');
        for (var i = 0; i < lists.length; i++) { lists[i].scrollTop = 0; lists[i].scrollLeft = 0; }
        return this.secondary.open();
    };
    SettlementPresenter.prototype.close = function(reason) { return this.secondary.close(reason || 'return'); };
    SettlementPresenter.prototype.isActive = function() { return this.secondary.isActive(); };
    SettlementPresenter.prototype.consumeQuantityEscape = function() {
        var active = this._document.activeElement;
        if (!this.root.contains(active) || !active.__npcshopQuantityControl) return false;
        return active.__npcshopQuantityControl.revertDraft();
    };
    SettlementPresenter.prototype.setOrganizing = function(active) { this.root.classList.toggle('organizing-space', !!active); };
    SettlementPresenter.prototype.reset = function() {
        // Quoted values are invalidated on open. Reuse keyed controls for the new draft.
        if (this._purchaseSection) this._purchaseSection.hidden = false;
        if (this._saleSection) this._saleSection.hidden = false;
        if (this._columns) this._columns.classList.remove('is-single-column');
        this.root.querySelector('[data-trade-economy]').textContent = '';
        this.root.querySelector('[data-trade-context]').textContent = '价格与容量由游戏实时核算；确认后整单一次生效。';
        this._organizeButton.hidden = true;
        this.commitBar.update({label:'核算中…', status:'', busy:true, canCommit:false, state:'busy'});
    };
    SettlementPresenter.prototype._lockLine = function(record, blocked) {
        if (record.control) record.control.setDisabled(blocked || record.quantityLocked);
        if (record.actionBlocked === blocked) return;
        record.actionBlocked = blocked;
        record.remove.disabled = blocked;
        if (record.single) record.single.disabled = blocked;
        if (record.bulk) record.bulk.disabled = blocked;
    };

    SettlementPresenter.prototype.lockExistingDraft = function(draft) {
        var purchases = Object.keys(draft.purchases), sales = Object.keys(draft.sales);
        var records = this._lineRecords;
        if (purchases.length !== Object.keys(records.purchase).length
                || sales.length !== Object.keys(records.sale).length) return false;
        for (var i = 0; i < purchases.length; i++) {
            if (!records.purchase[purchases[i]]) return false;
        }
        for (var j = 0; j < sales.length; j++) {
            var identity = sales[j], record = records.sale[identity];
            if (!record || (record.variant === 'same_name') !== (draft.sales[identity].scope === 'same_name')) return false;
        }
        for (i = 0; i < purchases.length; i++) this._lockLine(records.purchase[purchases[i]], true);
        for (j = 0; j < sales.length; j++) this._lockLine(records.sale[sales[j]], true);
        this._organizeButton.disabled = true;
        return true;
    };

    SettlementPresenter.prototype.renderLoading = function() {
        this.commitBar.update({label:'核算中…', busy:true, canCommit:false, state:'busy'});
    };
    SettlementPresenter.prototype.renderDraft = function(draft, ui) {
        var purchases = draft.purchases, sales = draft.sales;
        var purchaseLines = pendingLines(purchases, 'purchase'), saleLines = pendingLines(sales, 'sale');
        var pendingUi = Object.assign({}, ui, {unquoted:true});
        this._renderLines('purchase', purchaseLines, purchases, pendingUi);
        this._renderLines('sale', saleLines, sales, pendingUi);
        this._purchaseSection.hidden = !purchaseLines.length;
        this._saleSection.hidden = !saleLines.length;
        this._columns.classList.toggle('is-single-column', !purchaseLines.length || !saleLines.length);
        this._organizeButton.hidden = true;
        this.root.querySelector('[data-trade-economy]').textContent = '金额与容量待核算';
        this.root.querySelector('[data-trade-context]').textContent = ui.previewBusy
            ? '正在核算当前清单。' : '可调整数量或移除项目，然后重新核算。';
    };
    SettlementPresenter.prototype.renderFailure = function(errorCode, draft, message, ui) {
        this.renderDraft(draft, ui);
        this.commitBar.update({
            label:'无法结算', status:message || this._ports.errorMessage(errorCode),
            disabled:true, canCommit:false, state:'error'
        });
    };

    function pendingLines(intents, kind) {
        return Object.keys(intents).map(function(identity) {
            var intent = intents[identity], item = intent.item || {};
            return {catalogIndex:intent.catalogIndex, sourceIdentity:identity, scope:intent.scope,
                itemName:item.name || item.itemName, displayName:item.displayName || item.title || '物品',
                icon:item.icon, itemKind:item.itemKind, quantity:intent.quantity};
        });
    }
    SettlementPresenter.prototype.render = function(settlement, intents, ui) {
        if (!settlement) return false;
        intents = intents || {purchases:{}, sales:{}};
        ui = ui || {};
        var purchaseLines = settlement.purchaseLines || [];
        var saleLines = settlement.saleLines || [];
        var purchaseOnly = purchaseLines.length > 0 && saleLines.length === 0;
        var saleOnly = saleLines.length > 0 && purchaseLines.length === 0;
        if (this._purchaseSection) this._purchaseSection.hidden = saleOnly;
        if (this._saleSection) this._saleSection.hidden = purchaseOnly;
        if (this._columns) this._columns.classList.toggle('is-single-column', purchaseOnly || saleOnly);
        this._renderLines('purchase', purchaseLines, intents.purchases || {}, ui);
        this._renderLines('sale', saleLines, intents.sales || {}, ui);
        this.root.querySelector('[data-trade-economy]').innerHTML = '<b>购买 -$' + Number(settlement.buyTotal || 0).toLocaleString() + '</b>'
            + '<b>出售 +$' + Number(settlement.sellTotal || 0).toLocaleString() + '</b>'
            + '<strong>结余 $' + Number(settlement.projectedBalance || 0).toLocaleString() + '</strong>'
            + '<small>需 ' + Number(settlement.requiredSlots || 0) + ' 格 / 可用 ' + Number(settlement.availableSlots || 0) + ' 格</small>';
        var vm = settlementViewModel(settlement, ui, this._ports.errorMessage);
        this.root.querySelector('[data-trade-back]').disabled = !!ui.busy;
        this._helpButton.disabled = !!ui.busy;
        this._organizeButton.hidden = !vm.organizeVisible;
        this._organizeButton.disabled = vm.organizeDisabled;
        this.root.querySelector('[data-trade-context]').textContent = vm.context;
        if (vm.organizeVisible) this._ports.onGuide('inventory_full');
        this.commitBar.update({
            label:'确认交易', status:vm.status, busy:vm.commitBusy,
            canCommit:vm.canCommit, state:vm.commitState
        });
        return true;
    };
    SettlementPresenter.prototype._lineVariant = function(kind, line) {
        if (kind === 'purchase') return 'purchase';
        if (line.scope === 'same_name') return 'same_name';
        return line.itemKind === 'equipment' ? 'equipment' : 'sale';
    };
    SettlementPresenter.prototype._createLineRecord = function(kind, line, identity) {
        var self = this;
        var variant = this._lineVariant(kind, line);
        var record = {identity:identity, variant:variant};
        record.row = this._document.createElement('article');
        record.row.className = 'npcshop-settlement-line';
        record.row.tabIndex = 0;
        record.row.setAttribute('data-line-identity', identity);
        record.icon = this._document.createElement('span');
        record.icon.className = 'npcshop-card-icon';
        record.copy = this._document.createElement('span');
        record.copy.className = 'npcshop-settlement-copy';
        record.name = this._document.createElement('b');
        record.total = this._document.createElement('small');
        record.bound = this._document.createElement('em');
        record.copy.appendChild(record.name);
        record.copy.appendChild(record.total);
        record.copy.appendChild(record.bound);
        record.stepper = this._document.createElement('span');
        record.stepper.className = 'npcshop-stepper';
        record.remove = this._stepButton('×', function() {
            self._ports.onRemove(kind, identity);
        });
        record.remove.classList.add('remove');
        record.remove.setAttribute('aria-label', '从结算清单移除');
        if (variant === 'purchase' || variant === 'sale' || variant === 'equipment') {
            var labels = kind === 'purchase'
                ? {maxLabel:'可用', maxAriaLabel:'设为当前可直接结算上限'}
                : {maxLabel:'全部', maxAriaLabel:'设为全部可出售数量'};
            record.control = new this._components.QuantityControl({
                document:this._document,
                min:1,
                max:1,
                value:1,
                showPlusFive:true,
                showMax:true,
                showRange:true,
                maxLabel:labels.maxLabel,
                maxAriaLabel:labels.maxAriaLabel,
                onChange:function(value, reason) {
                    self._ports.onSetQuantity(kind, identity, value, reason);
                }
            });
            var input = record.control.numberInput;
            input.classList.add('npcshop-settlement-quantity-input');
            input.inputMode = 'numeric';
            input.setAttribute('data-browser-native', '1');
            input.__npcshopQuantityControl = record.control;
            input.addEventListener('keydown', function(event) {
                if (event.key === 'Enter') event.stopPropagation();
            });
            record.stepper.appendChild(record.control.root);
        }
        if (variant === 'same_name') {
            record.single = this._stepButton('只售此格', function() {
                self._ports.onBulkSale(identity, false);
            });
            record.single.classList.add('wide');
            record.stepper.appendChild(record.single);
        } else if (variant === 'equipment') {
            record.bulk = this._stepButton('同名全售', function() {
                self._ports.onBulkSale(identity, true);
            });
            record.bulk.classList.add('wide');
            record.stepper.appendChild(record.bulk);
        }
        record.stepper.appendChild(record.remove);
        record.row.appendChild(record.icon);
        record.row.appendChild(record.copy);
        record.row.appendChild(record.stepper);
        return record;
    };
    SettlementPresenter.prototype._updateLineRecord = function(record, kind, line, intent, ui) {
        var displayName = line.displayName;
        var iconKey = String(line.icon || '');
        if (record.iconKey !== iconKey) {
            record.iconKey = iconKey;
            record.icon.innerHTML = this._ports.iconHtml(iconKey, 'kshop-icon');
        }
        var blocked = !!(ui.busy || ui.previewBusy);
        if (record.displayName !== displayName) {
            record.displayName = displayName;
            record.name.textContent = displayName;
            record.row.setAttribute('aria-label', displayName + '，'
                + (kind === 'purchase' ? '待购物品' : '待售物品') + '，可查看物品说明');
            if (record.control) record.control.root.setAttribute('aria-label',
                displayName + (kind === 'purchase' ? '购买数量' : '出售数量'));
        }
        var total = Number(line.total || 0), quantity = Number(line.quantity);
        var unquoted = !!ui.unquoted;
        if (record.totalValue !== total || record.lineQuantity !== quantity || record.unitPrice !== line.unitPrice
                || record.destination !== line.destinationView || record.itemName !== line.itemName
                || record.unquoted !== unquoted || record.scope !== line.scope) {
            var priceText = (kind === 'purchase' ? '-$' : '+$') + total.toLocaleString();
            if (unquoted) priceText = '待核算';
            else if (kind === 'purchase' && line.unitPrice != null) {
                priceText += ' · $' + Number(line.unitPrice).toLocaleString() + ' / 件';
                if (line.destinationView === 'equipment') priceText += ' · 已装备手雷';
                if (line.destinationView === 'quickslot') priceText += ' · 药剂栏';
                if (line.destinationView === 'scalar') priceText += ' · 直接计入' + line.itemName;
            } else if (kind === 'sale' && line.scope === 'slot' && quantity > 0) {
                priceText += ' · 折合 $' + (total / quantity).toLocaleString(
                    undefined, {maximumFractionDigits:2}) + ' / 件';
            }
            record.total.textContent = priceText;
            record.totalValue = total; record.lineQuantity = quantity; record.unitPrice = line.unitPrice;
            record.destination = line.destinationView; record.itemName = line.itemName;
            record.unquoted = unquoted; record.scope = line.scope;
        }
        if (kind === 'purchase') {
            var purchaseLimit = Math.max(1, Math.floor(Number(
                line.purchaseLimit || intent.purchaseLimit || intent.maxQuantity || 1)));
            var current = Math.max(1, Math.floor(Number(intent.quantity || 1)));
            var effective = Math.max(0, Math.floor(Number(
                line.maxPurchasable == null ? intent.maxPurchasable : line.maxPurchasable) || 0));
            var authorityMaximum = ui.unquoted ? current : Math.max(purchaseLimit, current);
            if (ui.unquoted) effective = current;
            if (!ui.unquoted) this._ports.onPurchaseBounds(record.identity, {
                purchaseLimit:purchaseLimit,
                maxPurchasable:effective
            });
            var boundText = unquoted ? '' : '当前可直接结算 ' + effective + ' / 单笔上限 ' + purchaseLimit;
            if (record.bound.textContent !== boundText) record.bound.textContent = boundText;
            record.bound.hidden = unquoted;
            this._setLineQuantity(record, authorityMaximum, effective, current, blocked);
        } else if (record.variant === 'same_name') {
            record.bound.hidden = false;
            var summary = unquoted ? '同名普通装备，数量待核算' : '同名匹配 ' + Number(line.matchedCount || 0)
                + ' 格，售出 ' + Number(line.eligibleCount || 0) + ' 格，保护 ' + Number(line.protectedCount || 0) + ' 格';
            if (record.bound.textContent !== summary) record.bound.textContent = summary;
        } else {
            var saleMaximum = runtime.tradeQuantityLimit('sale', intent);
            record.bound.hidden = true;
            this._setLineQuantity(record, Math.max(1, saleMaximum), saleMaximum, intent.quantity, blocked);
        }
        this._lockLine(record, blocked);
        this._bindLineInspection(record, kind, line, intent);
    };
    SettlementPresenter.prototype._setLineQuantity = function(record, authorityMaximum, effective, value, blocked) {
        record.quantityLocked = authorityMaximum <= 1;
        if (record.quantityMax === authorityMaximum && record.control.getValue() === Number(value)) {
            if (record.quantityPreset === effective) return;
            if (record.control.setPresetMax(effective)) {
                record.quantityPreset = effective;
                return;
            }
        }
        record.control.update({min:1, max:authorityMaximum, presetMax:effective, sliderMax:authorityMaximum, value:value,
            disabled:blocked || record.quantityLocked});
        record.quantityMax = authorityMaximum;
        record.quantityPreset = effective;
    };

    SettlementPresenter.prototype._bindLineInspection = function(record, kind, line, intent) {
        var inspection = settlementInspection(kind, line, intent);
        var slot = inspection.slot;
        var signature = inspection.viewId + ':' + String(slot.physicalSlot) + ':'
            + String(slot.slotLease || slot.collectionKey) + ':' + slot.item.name + ':'
            + slot.item.displayName + ':' + slot.item.icon;
        if (record.tooltipSignature === signature) return;
        if (record.tooltipBinding) record.tooltipBinding.destroy();
        record.tooltipSignature = signature;
        record.tooltipBinding = bindOwnedTooltip({
            node:record.row,
            viewId:inspection.viewId,
            slot:slot,
            tooltip:this._tooltip,
            cache:this._tooltipCache,
            renderBasic:this._renderTooltipBasic,
            renderRich:this._renderTooltipRich,
            request:this._requestTooltip,
            isSuppressed:function(event) {
                var target = event && event.target;
                var tagName = target && String(target.tagName || '').toUpperCase();
                return target !== record.row
                    && (tagName === 'BUTTON' || tagName === 'INPUT'
                        || tagName === 'SELECT' || tagName === 'TEXTAREA');
            }
        });
    };
    SettlementPresenter.prototype._destroyLineRecord = function(record) {
        if (!record) return;
        if (record.tooltipBinding) record.tooltipBinding.destroy();
        record.tooltipBinding = null;
        if (record.control) record.control.destroy();
        if (record.row.parentNode) record.row.parentNode.removeChild(record.row);
    };
    SettlementPresenter.prototype._renderLines = function(kind, lines, intents, ui) {
        ui = ui || {};
        var list = this.root.querySelector(kind === 'purchase' ? '[data-purchase-lines]' : '[data-sale-lines]');
        var existing = this._lineRecords[kind], i, line, identity, record;
        // Reading scroll offsets here forces layout of every control after a pending-state change.
        // Keep the browser's scroll position when the exact bound rows already occupy the right order.
        if (lines.length && lines.length === Object.keys(existing).length) {
            var sameOrder = true;
            for (i = 0; i < lines.length; i++) {
                line = lines[i];
                identity = kind === 'purchase' ? String(line.catalogIndex) : String(line.sourceIdentity);
                record = existing[identity];
                if (!record || !intents[identity] || record.position !== i || record.variant !== this._lineVariant(kind, line)) {
                    sameOrder = false;
                    break;
                }
            }
            if (sameOrder) {
                for (i = 0; i < lines.length; i++) {
                    line = lines[i];
                    identity = kind === 'purchase' ? String(line.catalogIndex) : String(line.sourceIdentity);
                    this._updateLineRecord(existing[identity], kind, line, intents[identity], ui);
                }
                return;
            }
        }
        var previousScrollTop = list.scrollTop;
        var previousScrollLeft = list.scrollLeft;
        var next = {};
        var desiredRows = [];
        for (i = 0; i < lines.length; i++) {
            line = lines[i];
            identity = kind === 'purchase' ? String(line.catalogIndex) : String(line.sourceIdentity);
            var intent = intents[identity];
            if (!intent || next[identity]) continue;
            var variant = this._lineVariant(kind, line);
            record = existing[identity];
            if (record && record.variant !== variant) {
                this._destroyLineRecord(record);
                record = null;
            }
            if (!record) record = this._createLineRecord(kind, line, identity);
            this._updateLineRecord(record, kind, line, intent, ui);
            record.position = desiredRows.length;
            next[identity] = record;
            desiredRows.push(record.row);
        }
        for (var oldIdentity in existing) {
            if (Object.prototype.hasOwnProperty.call(existing, oldIdentity) && !next[oldIdentity]) {
                this._destroyLineRecord(existing[oldIdentity]);
            }
        }
        this._lineRecords[kind] = next;
        var empty = list.querySelector('.npcshop-settlement-empty');
        if (desiredRows.length && empty && empty.parentNode) empty.parentNode.removeChild(empty);
        for (var rowIndex = 0; rowIndex < desiredRows.length; rowIndex++) {
            var current = list.children[rowIndex] || null;
            if (current !== desiredRows[rowIndex]) list.insertBefore(desiredRows[rowIndex], current);
        }
        if (!desiredRows.length) {
            if (!empty) {
                empty = this._document.createElement('p');
                empty.className = 'npcshop-settlement-empty';
                empty.textContent = '无';
            }
            if (empty.parentNode !== list) list.appendChild(empty);
        }
        list.scrollTop = previousScrollTop;
        list.scrollLeft = previousScrollLeft;
    };
    SettlementPresenter.prototype._stepButton = function(label, handler) {
        var button = this._document.createElement('button');
        button.type = 'button'; button.textContent = label; button.addEventListener('click', handler); return button;
    };
    SettlementPresenter.prototype.destroy = function() {
        this._document.defaultView.removeEventListener('keydown', this._keepImeLocal, true);
        this._organizeButton.removeEventListener('click', this._organizeHandler);
        var kinds = ['purchase', 'sale'];
        for (var kindIndex = 0; kindIndex < kinds.length; kindIndex++) {
            var records = this._lineRecords[kinds[kindIndex]];
            for (var identity in records) {
                if (Object.prototype.hasOwnProperty.call(records, identity)) this._destroyLineRecord(records[identity]);
            }
        }
        this._lineRecords = {purchase:{}, sale:{}};
        this.commitBar.destroy();
        this.secondary.destroy();
        return true;
    };

    function helpCard(index, title, body, detail, chipA, chipB) {
        return '<article class="npcshop-help-card"><span class="npcshop-help-index">' + index + '</span><div><h3>' + title + '</h3><p>' + body
            + '</p><small>' + detail + '</small><div class="npcshop-help-flow"><i>' + chipA + '</i><b>→</b><i>' + chipB + '</i></div></div></article>';
    }
    function HelpPresenter(options) {
        options = options || {};
        if (!options.document || !options.components || !options.host) throw new Error('HelpPresenter requires document, components, and host');
        this.root = options.document.createElement('section');
        this.root.className = 'workbench-secondary-page npcshop-help-page';
        this.root.innerHTML = '<header class="npcshop-help-header"><div class="workbench-secondary-actions">'
            + '<button type="button" data-help-back data-audio-cue="back">← 返回商店</button></div>'
            + '<div><h2>商店操作帮助</h2><p>所有选择都可以在确认交易前调整或取消。</p></div>'
            + '<button type="button" data-help-close data-audio-cue="back" aria-label="关闭 NPC 商店">×</button></header>'
            + '<div class="npcshop-help-grid">'
            + helpCard('01','选购与聚焦','左栏单击商品加入待购，右栏单击背包或材料加入待售；再次单击已选卡片可聚焦该物品以便调数。对应保护关闭时，双击或右键可直接单件快捷交易。','按 / 可快速搜索商品名称（Esc 清空）；只有点击图标右上角的“×”才会取消选中，未完成交易前不会扣钱。','单击选中 / 聚焦','点 × 取消')
            + helpCard('02','调数与交易保护','「可用」按整单核价，仅填入当前商品最多可买件数。≈ 是预算估算，实际还要看容量。「全部」填满本格待售数量。','拖滑块、点 − / + 或输入数量（Enter 确认、Esc 还原）。按住 Shift 点 − / + 或按滑块方向键可调 5 件。底栏可分别开关买卖保护，报价变化需再确认。','可用只调数量','完成交易')
            + helpCard('03','同名全售','选中背包普通装备，点底栏“同名全售”。点“只售此格”可切回原格。完整布局也可悬停点选。','全售跳过强化、进阶和带插件的装备。核价前显示组数，点“×”可取消该组。','同名匹配','保护特殊装备')
            + helpCard('04','整理背包','随时可从顶栏“整理背包”在背包与战备箱之间快速转移物品。','返回后请核对清单，点击“完成交易”重新核价。商品不会直接购买到战备箱。','整理背包','返回重算')
            + '</div><footer class="npcshop-help-rules"><b>记住三件事</b><span>选择 ≠ 交易</span><span>最大数量会动态变化</span><span>移动后的待售项可能被安全移除</span>'
            + '<small>关键提示只自动出现一次；本页可随时从标题栏“？”重新打开。</small></footer>';
        this.backButton = this.root.querySelector('[data-help-back]');
        this.secondary = new options.components.SecondaryPage({root:this.root, role:'dialog', ariaLabel:'NPC 商店操作帮助'});
        this.secondary.bindBack(this.backButton, requirePort(options, 'onBack'));
        this.secondary.bindClose(this.root.querySelector('[data-help-close]'), requirePort(options, 'onClose'));
        this.secondary.mount(options.host);
    }
    HelpPresenter.prototype.open = function(returnLabel) {
        this.backButton.textContent = returnLabel || '← 返回商店';
        this.secondary.open(); this.backButton.focus(); return true;
    };
    HelpPresenter.prototype.close = function(reason) { return this.secondary.close(reason || 'return'); };
    HelpPresenter.prototype.isActive = function() { return this.secondary.isActive(); };
    HelpPresenter.prototype.destroy = function() { return this.secondary.destroy(); };

    function ownedInteraction(state) {
        state = state || {};
        if (state.refreshRequired) return {inspectable:true, actionable:false, reason:'库存同步失败，请先重试。'};
        if (state.reconcileRequired) return {inspectable:true, actionable:false, reason:'商店状态需要重新同步。'};
        if (state.returning) return {inspectable:true, actionable:false, reason:'正在重新核对商店与库存。'};
        if (state.spaceBusy) return {inspectable:true, actionable:false, reason:'正在载入或核对整理空间。'};
        if (!state.ready) return {inspectable:true, actionable:false, reason:'库存正在同步，请稍候。'};
        if (state.busyOwner) return {inspectable:true, actionable:false, reason:'库存正在处理另一项操作。'};
        if (state.transactionBusy) return {inspectable:true, actionable:false, reason:'交易正在由游戏确认。'};
        if (state.readOnly) return {inspectable:true, actionable:false, reason:'此栏仅供查看，不能加入待售。'};
        return {inspectable:true, actionable:true, reason:''};
    }

    var tradeGestures = new WeakMap();

    function bindTradeShortcuts(node, onQuickTrade) {
        var state = tradeGestures.get(node.ownerDocument);
        if (!state) {
            state = {current:null, untrackedShortcut:false};
            tradeGestures.set(node.ownerDocument, state);
        }
        function activeGesture() {
            var gesture = state.current;
            return gesture && gesture.node.isConnected ? gesture : null;
        }
        node.addEventListener('pointerdown', function(event) {
            state.current = {node:node, id:event.pointerId, button:event.button, x:event.clientX, y:event.clientY};
            state.untrackedShortcut = false;
        });
        function detectDrag(event) {
            var gesture = activeGesture();
            if (!gesture || gesture.id !== event.pointerId) return;
            if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 6) gesture.blocked = true;
        }
        node.addEventListener('pointermove', function(event) { if (event.buttons) detectDrag(event); });
        node.addEventListener('pointerup', detectDrag);
        function blockGesture() {
            var gesture = activeGesture();
            if (!gesture) gesture = state.current = {node:node};
            gesture.blocked = true;
        }
        node.addEventListener('pointerleave', function(event) {
            var gesture = activeGesture();
            if (gesture && gesture.id === event.pointerId && event.buttons) blockGesture();
        });
        node.addEventListener('pointercancel', blockGesture);
        node.addEventListener('dragstart', blockGesture);
        node.addEventListener('keydown', function(event) {
            if (!event.repeat && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
                state.current = null;
                state.untrackedShortcut = false;
            }
        });
        node.addEventListener('click', function(event) {
            var gesture = activeGesture();
            var blocked = state.untrackedShortcut || (gesture
                && (gesture.node !== node || gesture.button !== 0 || gesture.blocked || gesture.used));
            if (event.button === 0 && (event.detail === 0 || !blocked)) return;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, true);
        function shortcut(event, doubleClick) {
            if (event.target.closest && event.target.closest('button,input,select,textarea,[data-browser-native]')) return;
            event.preventDefault();
            event.stopPropagation();
            var gesture = activeGesture();
            if (state.untrackedShortcut || (doubleClick && event.button !== 0) || (!doubleClick && (event.buttons & ~2))
                    || (gesture && (gesture.node !== node || gesture.blocked || gesture.used
                        || gesture.button !== (doubleClick ? 0 : 2)))) return;
            if (gesture) gesture.used = true;
            else {
                state.untrackedShortcut = true;
                Promise.resolve().then(function() { state.untrackedShortcut = false; });
            }
            onQuickTrade(doubleClick);
        }
        node.addEventListener('dblclick', function(event) { shortcut(event, true); });
        node.addEventListener('contextmenu', function(event) { shortcut(event, false); });
    }

    function bindCatalogActivation(options) {
        options = options || {};
        var item = options.item || {};
        var atLimit = isFinite(Number(item.maxQuantity)) && Number(item.maxQuantity) <= 0;
        var reason = item.locked
            ? (item.requiredInfo ? '需要情报：' + item.requiredInfo : '尚未解锁')
            : (atLimit ? '已达持有上限' : '');
        var removeBtn = options.node && options.node.querySelector('.npcshop-intent-remove');
        if (removeBtn && typeof options.onRemove === 'function') {
            removeBtn.addEventListener('click', function(event) {
                event.stopPropagation();
                options.onRemove(item);
            });
        }
        if (options.node && !item.locked && !atLimit && typeof options.onQuickTrade === 'function') {
            bindTradeShortcuts(options.node, function(doubleClick) {
                options.onQuickTrade(item, doubleClick);
            });
        }
        return options.workbench.EntityTile.bindActivation(options.node, {
            itemName:catalogDisplayName(item),
            label:options.node.getAttribute('aria-label') || '',
            selected:!!options.selected,
            inspectable:true,
            actionable:!item.locked && !atLimit,
            reason:reason,
            reasonNode:options.node.querySelector('.item-card-interaction-reason'),
            onBlocked:function() { options.toast(reason, 'warning', {silent:true}); cue('illegal'); },
            onActivate:options.onActivate
        });
    }

    function ensureReasonNode(node) {
        var reason = node.querySelector('.workbench-entity-lock-reason');
        if (!reason) {
            reason = document.createElement('span');
            reason.className = 'workbench-entity-lock-reason';
            reason.hidden = true;
            node.appendChild(reason);
        }
        return reason;
    }

    function projectNode(workbench, node, projection, reasonNode) {
        return workbench.EntityTile.projectInteraction(node, {
            inspectable:projection.inspectable, actionable:projection.actionable,
            reason:projection.reason, reasonNode:reasonNode
        });
    }

    function bindOwnedTooltip(options) {
        var slot = options.slot;
        if (!slot || !slot.occupied) return;
        var viewId = options.viewId;
        var item = slot.item || {};
        var payload = viewId === 'bag'
            ? {source:{containerId:'背包', slot:Number(slot.physicalSlot), expectedLease:String(slot.slotLease)}}
            : {itemName:String(item.name || '')};
        return options.tooltip.bindAsyncHover(options.node, {
            cache:options.cache,
            key:viewId + ':' + String(slot.slotLease || slot.collectionKey),
            item:item,
            renderBasic:options.renderBasic,
            renderRich:options.renderRich,
            isSuppressed:options.isSuppressed,
            fetch:function(_, callback) { options.request('tooltip', payload, callback); }
        });
    }

    function tooltipBasic(item, escapeHtml, workbench) {
        return '<div class="kshop-tt-header"><b>'
            + escapeHtml(item.displayName || '物品')
            + '</b></div>' + workbench.ItemCard.balanceTooltipMetaHtml(item)
            + '<div class="kshop-tt-loading">加载中…</div>';
    }

    function tooltipRich(item, rich, tooltip, workbench) {
        return tooltip.buildItemRichHtml({
            iconHtml:tooltip.dynamicIconHtml(item.icon),
            iconUrl:tooltip.staticIconUrl(item.icon),
            introHTML:rich.introHTML || '', descHTML:rich.descHTML || '',
            document:rich.document,
            metaHTML:workbench.ItemCard.balanceTooltipMetaHtml(item),
            rootClass:'npcshop-tooltip',
            layoutType:tooltip.inferLayoutType(item.majorType || item.use)
        });
    }

    function errorMessage(error) {
        var messages = {
            shop_not_found:'未找到该 NPC 的商店。', item_not_found:'商品或待售物品已经变化。', locked:'尚未获得所需情报。', insufficient_money:'金币不足。', inventory_full:'背包空间不足。',
            destination_full:'对应收集项已达持有上限。', domain_cap:'物品数量超过可持有上限。',
            quantity_overflow:'目标堆叠的数量已达上限。', domain_rejected:'该物品不能通过商店交付。',
            access_denied:'当前角色暂不能使用这家商店，请确认剧情和关卡条件后重新进入。', stale_state:'物品状态已经变化。', invalid_price:'商品或售卖价格已经变化。', sell_forbidden:'该容器不允许出售。', insufficient_quantity:'物品数量不足。', duplicate_line:'交易清单包含重复物品。',
            invalid_payload:'交易清单包含无效数据。', invalid_quantity:'购买或出售数量无效。', nothing_to_sell:'没有可批量出售的普通装备。', target_full:'目标栏位已满。', slot_locked:'该战备箱槽位尚未解锁。',
            busy:'商店正在处理另一项交易。', reconcile_required:'交易结果需要重新同步。', malformed_response:'交易响应不完整，需要重新核算。', invalid_response:'交易响应无效，需要重新核算。',
            timeout:'商店响应超时。', client_timeout:'商店响应超时。', disconnected:'连接已断开。'
        };
        return messages[error] || (typeof PlayerCopy !== 'undefined' && PlayerCopy
            ? PlayerCopy.text(error, {domain:'npcshop', fallback:'操作失败，请重试。'})
            : '操作失败，请重试。');
    }

    function spaceStatus(state) {
        state = state || {};
        return state.returning ? '重新核对中…' : state.spaceBusy ? '准备整理空间…'
            : state.refreshRequired ? '同步失败' : state.busyOwner ? '转移中…'
            : state.ready ? '点击快速转移' : '同步中…';
    }
    function SpaceOrganizerPresenter(options) {
        options = options || {};
        if (!options.document || !options.components || !options.inventoryUI || !options.workbench || !options.host) {
            throw new Error('SpaceOrganizerPresenter requires presentation adapters and host');
        }
        this._document = options.document;
        this._components = options.components;
        this._inventoryUI = options.inventoryUI;
        this._workbench = options.workbench;
        this._densityController = options.densityController || null;
        if (!options.tooltip || typeof options.tooltip.bindAsyncHover !== 'function') {
            throw new Error('SpaceOrganizerPresenter requires NPC tooltip scope');
        }
        this._tooltip = options.tooltip;
        this._tooltipCache = options.tooltipCache || {};
        this._renderTooltipBasic = requirePort(options, 'renderTooltipBasic');
        this._renderTooltipRich = requirePort(options, 'renderTooltipRich');
        this._requestTooltip = requirePort(options, 'requestTooltip');
        this._ports = {
            getWindow:requirePort(options, 'getWindow'), getRequest:requirePort(options, 'getRequest'),
            setWindow:requirePort(options, 'setWindow'), autoTransfer:requirePort(options, 'autoTransfer'),
            onBack:requirePort(options, 'onBack'), onPageResult:requirePort(options, 'onPageResult'),
            onClose:requirePort(options, 'onClose'),
            onTransferResult:requirePort(options, 'onTransferResult'),
            iconHtml:requirePort(options, 'iconHtml'), toast:requirePort(options, 'toast')
        };
        this._state = {};
        this._interaction = ownedInteraction(this._state);
        this.root = this._document.createElement('section');
        this.root.className = 'npcshop-space-page';
        this.root.innerHTML = '<header class="npcshop-space-header"><div class="workbench-secondary-actions">'
            + '<button type="button" data-space-back data-audio-cue="back">← 返回商店</button></div>'
            + '<div><h2>整理购买空间</h2><p>点击物品即可在背包与战备箱之间快速转移；返回后交易会重新核算。</p></div>'
            + '<span data-space-status>同步中</span>'
            + '<button type="button" data-space-close data-audio-cue="back" aria-label="关闭 NPC 商店">×</button></header>'
            + '<div class="npcshop-space-columns"><section><h3>背包 <small data-space-meta="背包"></small></h3><div class="npcshop-space-grid" data-space-grid="背包"></div></section>'
            + '<section><h3>战备箱 <span data-space-pager></span><small data-space-meta="战备箱"></small></h3><div class="npcshop-space-grid battlebox" data-space-grid="战备箱"></div></section></div>';
        this.secondary = new this._components.SecondaryPage({root:this.root, role:'dialog', ariaLabel:'整理购买空间'});
        this._backButton = this.root.querySelector('[data-space-back]');
        this.secondary.bindBack(this._backButton, this._ports.onBack);
        this.secondary.bindClose(this.root.querySelector('[data-space-close]'), this._ports.onClose);
        this._grids = {
            '背包':this.root.querySelector('[data-space-grid="背包"]'),
            '战备箱':this.root.querySelector('[data-space-grid="战备箱"]')
        };
        if (this._densityController) {
            this._densityController.register(this._grids['背包']);
            this._densityController.register(this._grids['战备箱']);
        }
        var self = this;
        this.pager = new this._inventoryUI.InventoryWindowPager({
            containerId:'战备箱', containerLabel:'战备箱', columns:5,
            defaultOffset:0, defaultLimit:40, defaultCapacity:0,
            getSnapshot:function() { return self._ports.getWindow('战备箱'); },
            getRequest:function() { return self._ports.getRequest('战备箱'); },
            shortcutEnabled:function() { return self.isActive(); },
            onRequest:function(offset, limit, callback) { return self._ports.setWindow('战备箱', offset, limit, callback); },
            onResult:function(result) { self.render(self._state); self._ports.onPageResult(result); }
        });
        this.root.querySelector('[data-space-pager]').appendChild(this.pager.root);
        this.pager.attach();
        this.transferPane = new this._components.OwnedInventoryPane({
            root:this.root,
            keyOf:function(slot) { return slot && slot.physicalSlot; },
            interaction:this._interaction,
            onInteractionChange:function(projection) {
                self._interaction = projection;
                self._projectInteraction();
            },
            onQuickTransfer:function(transfer, done) { return self._ports.autoTransfer(transfer.source, transfer.target, done); },
            onQuickTransferResult:function(result) {
                self._ports.onTransferResult(result);
                self.render(self._state);
            }
        });
        this.secondary.mount(options.host);
    }
    SpaceOrganizerPresenter.prototype.open = function(backLabel) {
        if (this._backButton) this._backButton.textContent = backLabel || '← 返回商店';
        return this.secondary.open();
    };
    SpaceOrganizerPresenter.prototype.close = function(reason) { return this.secondary.close(reason || 'return'); };
    SpaceOrganizerPresenter.prototype.isActive = function() { return this.secondary.isActive(); };
    SpaceOrganizerPresenter.prototype.render = function(state) {
        if (!this.isActive()) return false;
        this._state = state || {};
        this.transferPane.setInteraction(ownedInteraction(this._state));
        this._renderGrid('背包'); this._renderGrid('战备箱');
        this.pager.setDisabled(!this._interaction.actionable); this.pager.refresh();
        this.root.querySelector('[data-space-status]').textContent = spaceStatus(this._state);
        return true;
    };
    SpaceOrganizerPresenter.prototype._renderGrid = function(containerId) {
        var self = this;
        var grid = this._grids[containerId];
        if (typeof this._tooltip.releaseTree === 'function') this._tooltip.releaseTree(grid);
        while (grid.firstChild) grid.removeChild(grid.firstChild);
        var snapshot = this._ports.getWindow(containerId);
        var slots = snapshot && snapshot.slots ? snapshot.slots : [];
        var filterApi = containerId === '背包' && typeof ItemFilter !== 'undefined' ? ItemFilter : null;
        var grouped = filterApi && typeof filterApi.groupItemsByDivider === 'function'
            ? filterApi.groupItemsByDivider(slots, {includeEmpty:true}) : null;
        var renderSlotNode = function(slot, sectionId) {
            var node = self._inventoryUI.renderOwnedSlot(containerId, slot, {iconHtml:self._ports.iconHtml, allowDiscard:false});
            if (sectionId) node.setAttribute('data-divider-category', sectionId);
            if (slot.occupied) {
                node.classList.add('npcshop-space-transferable');
                var transferAction = containerId === '背包' ? '移入战备箱' : '移入背包';
                node.setAttribute('aria-label', (node.getAttribute('aria-label') || '')
                    + '，可查看物品说明，点击' + transferAction);
                bindOwnedTooltip({
                    node:node,
                    viewId:containerId === '背包' ? 'bag' : 'battlebox',
                    slot:slot,
                    tooltip:self._tooltip,
                    cache:self._tooltipCache,
                    renderBasic:self._renderTooltipBasic,
                    renderRich:self._renderTooltipRich,
                    request:self._requestTooltip
                });
                (function(sourceContainer, sourceSlot, sourceNode) {
                    var reasonNode = ensureReasonNode(sourceNode);
                    self._workbench.EntityTile.bindActivation(sourceNode, {
                        itemName:String(sourceSlot.item && sourceSlot.item.displayName || '未知物品'),
                        label:sourceNode.getAttribute('aria-label') || '',
                        inspectable:function() { return self._interaction.inspectable; },
                        actionable:function() { return self._interaction.actionable; },
                        reason:function() { return self._interaction.reason; },
                        reasonNode:reasonNode,
                        onBlocked:function() { self._ports.toast(self._interaction.reason, 'warning'); },
                        onActivate:function() { self.transfer(sourceContainer, sourceSlot); }
                    });
                    sourceNode.__npcSpaceInteractionRefresh = function() {
                        projectNode(self._workbench, sourceNode, self._interaction, reasonNode);
                        sourceNode.classList.toggle('write-locked', !self._interaction.actionable);
                    };
                    sourceNode.__npcSpaceInteractionRefresh();
                })(containerId, slot, node);
            } else {
                self._workbench.EntityTile.applySemantics(node, {
                    itemName:'空槽', label:node.getAttribute('aria-label') || '', disabled:true
                });
            }
            grid.appendChild(node);
        };
        if (grouped && grouped.sections && grouped.sections.length) {
            for (var s = 0; s < grouped.sections.length; s++) {
                var section = grouped.sections[s];
                var header = filterApi.createSectionHeaderElement(section, this._document);
                if (header) grid.appendChild(header);
                for (var si = 0; si < section.items.length; si++) renderSlotNode(section.items[si], section.id);
            }
        } else {
            for (var i = 0; i < slots.length; i++) renderSlotNode(slots[i], '');
        }
        var meta = this.root.querySelector('[data-space-meta="' + containerId + '"]');
        if (!snapshot) meta.textContent = '同步中';
        else if (containerId === '战备箱' && Number(snapshot.accessibleCapacity) <= 0) meta.textContent = '未解锁';
        else meta.textContent = slots.filter(function(candidate) { return candidate.occupied; }).length + ' 项';
    };
    SpaceOrganizerPresenter.prototype._projectInteraction = function() {
        var nodes = this.root.querySelectorAll('.inventory-slot-card');
        for (var i = 0; i < nodes.length; i++) {
            if (nodes[i].__npcSpaceInteractionRefresh) nodes[i].__npcSpaceInteractionRefresh();
        }
    };
    SpaceOrganizerPresenter.prototype.transfer = function(containerId, slot) {
        if (!this._interaction.actionable || !slot || !slot.occupied) return false;
        var source = {containerId:containerId, slot:Number(slot.physicalSlot),
            expectedLease:String(slot.slotLease), occupied:true, item:slot.item || null};
        var target = containerId === '背包' ? '战备箱' : '背包';
        var key = containerId + ':' + String(source.slot) + ':' + String(source.expectedLease) + '>' + target;
        if (!this.transferPane.quickTransfer(source, target, {key:key})) {
            this._ports.toast('库存正在处理另一项操作。', 'warning'); return false;
        }
        this.render(this._state);
        return true;
    };
    SpaceOrganizerPresenter.prototype.destroy = function() {
        if (typeof this._tooltip.releaseTree === 'function') this._tooltip.releaseTree(this.root);
        this.pager.detach();
        this.transferPane.destroy();
        if (this._densityController && typeof this._densityController.unregister === 'function') {
            this._densityController.unregister(this._grids['背包']);
            this._densityController.unregister(this._grids['战备箱']);
        }
        this.secondary.destroy();
        return true;
    };

    function isPlainBagEquipment(viewId, slot) {
        if (viewId !== 'bag' || !slot || !slot.occupied || !slot.item) return false;
        var item = slot.item;
        if (item.itemKind !== 'equipment') return false;
        if (typeof NpcShopRuntime !== 'undefined' && NpcShopRuntime
                && typeof NpcShopRuntime.isPlainProjectedItem === 'function') {
            return NpcShopRuntime.isPlainProjectedItem(item);
        }
        if (Number(item.enhancementLevel || 0) > 1 || Number(item.level || 0) > 1) return false;
        if (item.tierSlotUsed === true || item.tier || item.hasTier || item.upgraded) return false;
        if (Number(item.modSlotUsed || 0) > 0 || Number(item.modCount || 0) > 0) return false;
        if (Array.isArray(item.modSlots) && item.modSlots.length > 0) return false;
        if (Array.isArray(item.mods) && item.mods.length > 0) return false;
        return true;
    }

    var LIVE_SLIDER_LINEAR_THRESHOLD = 200;
    var LIVE_SLIDER_LOG_STEPS = 400;

    function formatCompactQtyUnit(n, divisor, integerAt) {
        if (integerAt != null && n >= integerAt) return String(Math.floor(n / divisor));
        var scaled = Math.floor((n * 10) / divisor) / 10;
        return scaled % 1 === 0 ? String(scaled) : scaled.toFixed(1);
    }

    function intentQuantityBadgeText(kind, intent) {
        if (!intent) return '';
        if (kind === 'sale' && intent.scope === 'same_name') return '全售';
        var n = Math.max(1, Math.floor(Number(intent.quantity) || 1));
        if (n < 1000) return '×' + n;
        if (n < 10000) return formatCompactQtyUnit(n, 1000, null) + 'k';
        return formatCompactQtyUnit(n, 10000, 100000) + '万';
    }

    function computeLiveSliderMax(kind, key, line) {
        return runtime.tradeQuantityLimit(kind, line, 'live');
    }

    function liveSliderToQuantity(rawValue, sliderMax) {
        if (sliderMax <= 1) return 1;
        var raw = Number(rawValue);
        if (!isFinite(raw)) return 1;
        if (sliderMax <= LIVE_SLIDER_LINEAR_THRESHOLD) {
            return Math.max(1, Math.min(sliderMax, Math.round(raw)));
        }
        var ratio = Math.max(0, Math.min(1, raw / LIVE_SLIDER_LOG_STEPS));
        return Math.max(1, Math.min(sliderMax, Math.round(Math.exp(ratio * Math.log(sliderMax)))));
    }

    function quantityToLiveSlider(quantity, sliderMax) {
        if (sliderMax <= 1) return 1;
        var qty = Math.max(1, Math.min(sliderMax, Math.round(Number(quantity) || 1)));
        if (sliderMax <= LIVE_SLIDER_LINEAR_THRESHOLD) return qty;
        return Math.round((Math.log(qty) / Math.log(sliderMax)) * LIVE_SLIDER_LOG_STEPS);
    }

    // Budget hint only. A price, even for one unit, cannot certify delivery or a sale.
    function budgetHint(item, rate, budget, limit) {
        if (!Number.isSafeInteger(budget) || !Number.isSafeInteger(item.basePrice)
                || item.basePrice < 0 || !Number.isSafeInteger(rate) || rate < 0) return null;
        if (budget < 0) return 0;
        var low = 0, high = limit;
        while (low < high) {
            var mid = Math.ceil((low + high) / 2);
            var cost = computePurchaseLineTotal(item, mid, rate);
            if (!Number.isSafeInteger(cost)) return null;
            if (cost <= budget) low = mid;
            else high = mid - 1;
        }
        return low;
    }

    // Native arrow steps on a logarithmic track are positions, not item counts.
    function pageQuantity(st, up) {
        var next = up ? st.cap : 1;
        function include(n) {
            if (up ? n > st.quantity && n < next : n < st.quantity && n > next) next = n;
        }
        if (st.preset > 0) include(st.preset);
        for (var n = 1; n <= st.cap; n *= 10) {
            include(n); include(n * 2); include(n * 5);
        }
        return next;
    }

    function LiveTradeBar(options) {
        options = options || {};
        this._document = options.document || document;
        this._ports = {
            onClear:requirePort(options, 'onClear'),
            onDirectTrade:requirePort(options, 'onDirectTrade'),
            onToggleProtection:requirePort(options, 'onToggleProtection'),
            onToggleSaleScope:requirePort(options, 'onToggleSaleScope'),
            onPurchaseMaximum:requirePort(options, 'onPurchaseMaximum'),
            onSetQuantity:requirePort(options, 'onSetQuantity')
        };
        this._focusState = null;
        this._composing = false;
        this.root = this._document.createElement('footer');
        this.root.className = 'npcshop-live-trade-bar workbench-commit-bar';
        this.root.setAttribute('data-workbench-shell-footer', '');
        this.root.innerHTML = '<div class="npcshop-live-focus" data-live-focus>'
            + '<span class="npcshop-live-hint" data-live-hint>单击商品选中待购 · 单击背包选中待售 · 点图标右上角 × 取消 · 双击/右键快捷交易（受保护开关控制）</span>'
            + '<div class="npcshop-live-focus-body" data-live-focus-body hidden>'
            + '<span class="npcshop-live-focus-kind" data-live-focus-kind></span>'
            + '<b class="npcshop-live-focus-name" data-live-focus-name></b>'
            + '<div class="npcshop-live-focus-qty" data-live-focus-qty>'
            + '<button type="button" class="npcshop-live-quantity-step workbench-mode-btn" data-live-qty-minus aria-label="减少数量">−</button>'
            + '<input type="text" inputmode="numeric" size="5" class="npcshop-live-quantity-input" data-live-qty-input data-browser-native="1" aria-label="数量">'
            + '<button type="button" class="npcshop-live-quantity-step workbench-mode-btn" data-live-qty-plus aria-label="增加数量">+</button>'
            + '<input type="range" class="npcshop-live-qty-slider" data-live-qty-slider min="1" max="1" step="1" value="1" aria-label="拖动调整数量">'
            + '<button type="button" class="npcshop-live-qty-cap workbench-mode-btn" data-live-qty-max></button>'
            + '</div>'
            + '<span class="npcshop-live-qty-fixed" data-live-qty-fixed hidden></span>'
            + '<button type="button" class="workbench-mode-btn npcshop-sale-scope-btn" data-live-sale-scope hidden></button>'
            + '</div>'
            + '</div>'
            + '<div class="npcshop-live-trade-summary" data-live-trade-summary hidden></div>'
            + '<div class="npcshop-live-trade-actions">'
            + '<button type="button" class="workbench-mode-btn npcshop-trade-protection-btn" data-purchase-protection aria-pressed="true">购买保护：开</button>'
            + '<button type="button" class="workbench-mode-btn npcshop-trade-protection-btn" data-sale-protection aria-pressed="true">出售保护：开</button>'
            + '<button type="button" class="workbench-mode-btn npcshop-bar-clear-btn" data-live-clear data-audio-cue="back" hidden>清空</button>'
            + '<button type="button" class="workbench-mode-btn npcshop-bar-commit-btn" data-live-commit data-audio-cue="activate">完成交易</button>'
            + '</div>';
        this._hint = this.root.querySelector('[data-live-hint]');
        this._focusBody = this.root.querySelector('[data-live-focus-body]');
        this._focusKind = this.root.querySelector('[data-live-focus-kind]');
        this._focusName = this.root.querySelector('[data-live-focus-name]');
        this._qtyBox = this.root.querySelector('[data-live-focus-qty]');
        this._qtyMinus = this.root.querySelector('[data-live-qty-minus]');
        this._qtyInput = this.root.querySelector('[data-live-qty-input]');
        this._qtyPlus = this.root.querySelector('[data-live-qty-plus]');
        this._qtySlider = this.root.querySelector('[data-live-qty-slider]');
        this._qtyMax = this.root.querySelector('[data-live-qty-max]');
        this._qtyFixed = this.root.querySelector('[data-live-qty-fixed]');
        this._saleScope = this.root.querySelector('[data-live-sale-scope]');
        this._summary = this.root.querySelector('[data-live-trade-summary]');
        this._purchaseProtectionBtn = this.root.querySelector('[data-purchase-protection]');
        this._saleProtectionBtn = this.root.querySelector('[data-sale-protection]');
        this._clearBtn = this.root.querySelector('[data-live-clear]');
        this._commitBtn = this.root.querySelector('[data-live-commit]');

        var self = this;
        function applyValue(val) {
            var st = self._focusState;
            if (!st || st.disabled || !st.editable) return;
            self._ports.onSetQuantity(st.kind, st.key, val);
        }
        this._onMinus = function(event) {
            var st = self._focusState;
            if (st) applyValue(st.quantity - (event.shiftKey ? 5 : 1));
        };
        this._onPlus = function(event) {
            var st = self._focusState;
            if (st) applyValue(st.quantity + (event.shiftKey ? 5 : 1));
        };
        this._onMax = function(event) {
            var st = self._focusState;
            if (!st || st.disabled || !st.editable || self._qtyMax.disabled || event.detail > 1) return;
            if (event.detail === 0) self._returnToSlider = st;
            if (st.kind === 'purchase') self._ports.onPurchaseMaximum(st.key);
            else applyValue(st.cap);
        };
        this._onSliderKeydown = function(event) {
            var st = self._focusState;
            if (!st || st.disabled || !st.editable || event.isComposing) return;
            var next = st.quantity, step = event.shiftKey ? 5 : 1;
            switch (event.key) {
                case 'ArrowUp': case 'ArrowRight': next += step; break;
                case 'ArrowDown': case 'ArrowLeft': next -= step; break;
                case 'Home': next = 1; break;
                case 'End': next = st.cap; break;
                case 'PageUp': case 'PageDown': next = pageQuantity(st, event.key === 'PageUp'); break;
                default: return;
            }
            event.preventDefault(); event.stopPropagation(); applyValue(next);
        };
        this._onSliderInput = function() {
            var st = self._focusState;
            if (!st || st.disabled || !st.editable) return;
            var next = liveSliderToQuantity(self._qtySlider.value, st.sliderMax);
            applyValue(next);
        };
        this._onCompStart = function() { self._composing = true; };
        this._onCompEnd = function() { self._composing = false; };
        this._onInputBlur = function() {
            var st = self._focusState;
            if (!st) return;
            var raw = self._qtyInput.value;
            self._qtyInput.value = String(st.quantity);
            if (!self._composing && raw !== self._qtyInput.value) applyValue(raw);
        };
        this._qtyInput.__npcshopCancelLiveQuantity = function() {
            var st = self._focusState;
            if (self._composing || !st) return;
            self._qtyInput.value = String(st.quantity);
            self._qtyInput.blur();
        };
        this._onInputKeydown = function(event) {
            if (event.key !== 'Enter' && event.key !== 'Escape') return;
            event.stopPropagation();
            if (self._composing || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            if (event.key === 'Escape') self._qtyInput.__npcshopCancelLiveQuantity();
            else self._qtyInput.blur();
        };
        this._qtyMinus.addEventListener('click', this._onMinus);
        this._qtyPlus.addEventListener('click', this._onPlus);
        this._qtyMax.addEventListener('click', this._onMax);
        this._qtySlider.addEventListener('keydown', this._onSliderKeydown);
        this._qtySlider.addEventListener('input', this._onSliderInput);
        this._qtyInput.addEventListener('compositionstart', this._onCompStart);
        this._qtyInput.addEventListener('compositionend', this._onCompEnd);
        this._qtyInput.addEventListener('blur', this._onInputBlur);
        this._qtyInput.addEventListener('keydown', this._onInputKeydown);
        this._onToggleSaleScope = function() {
            var st = self._focusState;
            if (st && !st.disabled && st.kind === 'sale' && !self._saleScope.hidden) self._ports.onToggleSaleScope(st.key);
        };
        this._saleScope.addEventListener('click', this._onToggleSaleScope);
        this._onTogglePurchaseProtection = function() { self._ports.onToggleProtection('purchase'); };
        this._onToggleSaleProtection = function() { self._ports.onToggleProtection('sale'); };
        this._purchaseProtectionBtn.addEventListener('click', this._onTogglePurchaseProtection);
        this._saleProtectionBtn.addEventListener('click', this._onToggleSaleProtection);
        this._clearBtn.addEventListener('click', this._ports.onClear);
        this._commitBtn.addEventListener('click', this._ports.onDirectTrade);
        if (options.host) options.host.appendChild(this.root);
    }

    LiveTradeBar.prototype._renderFocus = function(state, purchases, sales, budget, disabled) {
        var focused = state.focused;
        this._saleScope.hidden = true;
        if (!focused) {
            this._returnToSlider = null;
            this._focusState = null;
            this._qtyInput.value = '';
            this._hint.hidden = false;
            this._focusBody.hidden = true;
            return;
        }
        var kind = focused.kind, key = focused.key;
        var map = kind === 'purchase' ? purchases : sales;
        var line = map && map[key];
        if (!line) {
            this._focusState = null;
            this._hint.hidden = false;
            this._focusBody.hidden = true;
            return;
        }
        var buying = kind === 'purchase';
        var item = line.item || {};
        var name = item.displayName || item.title || '物品';
        var quantity = Math.max(1, Math.floor(Number(line.quantity) || 1));
        var cap = runtime.tradeQuantityLimit(kind, line, 'live');
        var editable = runtime.canEditLiveQuantity(kind, line);
        var sliderMax = editable ? computeLiveSliderMax(kind, key, line) : 1;

        this._focusState = {kind:kind, key:key, quantity:quantity, cap:cap, sliderMax:sliderMax, editable:editable, disabled:disabled};
        this._hint.hidden = true;
        this._focusBody.hidden = false;
        this._focusKind.textContent = buying ? '待购' : '待售';
        this._focusKind.className = 'npcshop-live-focus-kind ' + (buying ? 'is-buy' : 'is-sell');
        this._focusName.textContent = name;
        this._focusName.title = name;
        if (!buying && runtime.canChangeSaleScope(line)) {
            var bulk = line.scope === 'same_name';
            this._saleScope.hidden = false;
            this._saleScope.disabled = disabled;
            this._saleScope.textContent = !bulk ? '同名全售' : line.originLost ? '取消全售' : '只售此格';
            this._saleScope.title = !bulk ? '将背包内所有同名普通装备加入待售'
                : line.originLost ? '原选格已变化，请取消全售后重新选择' : '改为只售背包第 ' + (line.source.slot + 1) + ' 格';
        }

        if (!editable) {
            this._qtyInput.value = '';
            this._qtyBox.hidden = true;
            this._qtyFixed.hidden = false;
            this._qtyFixed.textContent = (!buying && line.scope === 'same_name') ? '同名全售' : ('×' + quantity);
            return;
        }
        this._qtyFixed.hidden = true;
        this._qtyBox.hidden = false;
        var isLog = sliderMax > LIVE_SLIDER_LINEAR_THRESHOLD;
        this._qtySlider.min = isLog ? '0' : '1';
        this._qtySlider.max = isLog ? String(LIVE_SLIDER_LOG_STEPS) : String(Math.max(1, sliderMax));
        this._qtySlider.step = '1';
        var sliderVal = quantityToLiveSlider(quantity, sliderMax);
        this._qtySlider.value = String(sliderVal);
        var sMin = Number(this._qtySlider.min), sMax = Number(this._qtySlider.max);
        var pct = sMax > sMin ? Math.max(0, Math.min(100, ((sliderVal - sMin) / (sMax - sMin)) * 100)) : 100;
        this._qtySlider.style.setProperty('--npcshop-slider-progress', pct.toFixed(1) + '%');
        this._qtySlider.setAttribute('aria-label', name + (buying ? '购买数量滑块' : '出售数量滑块'));
        this._qtySlider.setAttribute('aria-valuemin', '1');
        this._qtySlider.setAttribute('aria-valuemax', String(cap));
        this._qtySlider.setAttribute('aria-valuenow', String(quantity));
        this._qtySlider.setAttribute('aria-valuetext', quantity + ' / ' + cap);
        this._qtySlider.title = '单笔上限 ' + cap + ' · 方向键调整 1 件，按住 Shift 调整 5 件';
        this._qtyMinus.title = '减少 1 件，按住 Shift 减少 5 件';
        this._qtyPlus.title = '增加 1 件，按住 Shift 增加 5 件';
        var bound = buying && state.purchaseBounds && state.purchaseBounds[key];
        var estimate = buying && !bound && budget != null
            ? budgetHint(item, state.buyRatePermille, budget, cap) : null;
        var preset = buying ? (bound ? bound.quantity : null) : cap;
        this._focusState.preset = preset;
        var label = !buying ? '全部 ' + cap : state.previewBusy ? '核价中…'
            : bound ? '可用 ' + preset : estimate == null ? '可用' : '可用 ≈' + estimate;
        var detail = !buying ? '填入本格全部可售数量。'
            : bound ? '其他条目不变，当前最多可买 ' + preset + ' 件。' + (bound.reason ? '再增加会超限。' + errorMessage(bound.reason) : '')
            : (estimate == null ? '待核价。' : '按预算估算，未计容量。') + '点击按整单核价并填入最多可买数量，不会成交。';
        this._qtyMax.textContent = label;
        this._qtyMax.title = detail + ' 单笔上限 ' + cap;
        this._qtyMax.setAttribute('aria-label', name + ' ' + label + '。' + detail);
        this._qtyMax.disabled = disabled || preset === 0 || preset === quantity;
        this._qtySlider.classList.toggle('has-preset', !!bound && preset > 0);
        if (bound && preset > 0) {
            var mark = (quantityToLiveSlider(preset, sliderMax) - sMin) / (sMax - sMin);
            this._qtySlider.style.setProperty('--npcshop-slider-bound', (100 * mark).toFixed(1) + '%');
        }
        this._qtyInput.setAttribute('aria-label', name + (buying ? '购买数量' : '出售数量'));
        this._qtyMinus.setAttribute('aria-label', name + '减少 1');
        this._qtyPlus.setAttribute('aria-label', name + '增加 1');
        if (disabled || this._document.activeElement !== this._qtyInput) {
            this._qtyInput.value = String(quantity);
        }
        this._qtyInput.disabled = disabled;
        this._qtyMinus.disabled = disabled || quantity <= 1;
        this._qtyPlus.disabled = disabled || quantity >= cap;
        this._qtySlider.disabled = disabled || sliderMax <= 1;
        // The activated preset can become disabled. Return keyboard users to a live control.
        if (!disabled && this._returnToSlider) {
            var origin = this._returnToSlider, active = this._document.activeElement;
            this._returnToSlider = null;
            if (origin.kind === kind && origin.key === key && (active === this._document.body || active === this._qtyMax)) {
                this._qtySlider.focus({preventScroll:true});
            }
        }
    };

    LiveTradeBar.prototype.consumeEditorEscape = function() {
        var active = this._document.activeElement;
        if (!active || active !== this._qtyInput || !active.__npcshopCancelLiveQuantity) return false;
        active.__npcshopCancelLiveQuantity();
        return true;
    };

    LiveTradeBar.prototype.consumeEscape = function() { return false; };

    function consumeMainEscape(bar, search) {
        return bar.consumeEditorEscape() || search.consumeEscape() || bar.consumeEscape();
    }

    function computePurchaseLineTotal(item, quantity, buyRatePermille) {
        var qty = Math.max(1, Math.floor(Number(quantity) || 1));
        var base = item && item.basePrice != null ? Number(item.basePrice) : NaN;
        var rate = buyRatePermille != null ? Number(buyRatePermille) : NaN;
        if (isFinite(base) && base >= 0 && isFinite(rate) && rate >= 0) {
            return Math.floor((base * qty * rate) / 1000);
        }
        return qty * Number(item && item.unitPrice || 0);
    }

    function projectedSaleUnitPrice(item) {
        var price = item && item.sellPrice != null ? Number(item.sellPrice) : NaN;
        return isFinite(price) && price >= 0 ? price : null;
    }

    function captureDirectQuote(payload, purchaseIntents, saleIntents, shortcutIntent, state) {
        payload = payload || {};
        var purchases = Array.isArray(payload.purchases) ? payload.purchases : [];
        var sales = Array.isArray(payload.sales) ? payload.sales : [];
        var catalog = state && Array.isArray(state.catalog) ? state.catalog : [];
        var rate = state && state.buyRatePermille != null ? state.buyRatePermille : null;
        var buyLines = {}, buyTotal = 0;
        for (var i = 0; i < purchases.length; i++) {
            var req = purchases[i], key = String(req.catalogIndex);
            var item = (shortcutIntent && shortcutIntent.kind === 'purchase' && String(shortcutIntent.key) === key)
                ? shortcutIntent.intent && shortcutIntent.intent.item
                : (purchaseIntents && purchaseIntents[key] && purchaseIntents[key].item);
            if (!item) {
                for (var c = 0; c < catalog.length; c++) {
                    if (Number(catalog[c].catalogIndex) === Number(req.catalogIndex)) { item = catalog[c]; break; }
                }
            }
            var qty = Math.max(1, Math.floor(Number(req.quantity) || 1));
            var total = computePurchaseLineTotal(item, qty, rate);
            buyLines[key] = {quantity:qty, total:total, itemName:item && item.itemName};
            buyTotal += total;
        }
        var saleLines = {}, hasUnknownSellPrice = false;
        for (var j = 0; j < sales.length; j++) {
            var sReq = sales[j] || {};
            var src = sReq.source || {};
            var sId = src.containerId === '背包' ? ('bag:' + Number(src.slot)) : ('material:' + String(src.key || ''));
            var sIntent = (shortcutIntent && shortcutIntent.kind === 'sale' && String(shortcutIntent.key) === sId)
                ? shortcutIntent.intent : (saleIntents && saleIntents[sId]);
            var sItem = sIntent && sIntent.item;
            // AS2 returns one row per seed. Its expanded quantity and proceeds are authoritative.
            var bulk = sReq.scope === 'same_name';
            var unitSell = projectedSaleUnitPrice(sItem);
            if (!bulk && unitSell == null) hasUnknownSellPrice = true;
            saleLines[sId] = {scope:sReq.scope || 'slot', itemName:sItem && sItem.name,
                quantity:bulk ? null : sReq.quantity,
                knownTotal:bulk || unitSell == null ? null : Math.floor(unitSell * sReq.quantity)};
        }
        return {purchaseCount:purchases.length, buyLines:buyLines, buyTotal:buyTotal,
            saleCount:sales.length, saleLines:saleLines, hasUnknownSellPrice:hasUnknownSellPrice};
    }

    function describeQuoteDrift(expected, preview, options) {
        if (!expected || !preview) return '';
        var pLines = Array.isArray(preview.purchaseLines) ? preview.purchaseLines : [];
        var sLines = Array.isArray(preview.saleLines) ? preview.saleLines : [];
        if (pLines.length !== expected.purchaseCount) return '待购清单项数与当前核价不一致，请核对后再确认交易。';
        var seenPurchases = new Set();
        for (var i = 0; i < pLines.length; i++) {
            var line = pLines[i], key = String(line.catalogIndex), exp = expected.buyLines[key];
            if (!exp || seenPurchases.has(key) || (exp.itemName && line.itemName !== exp.itemName)
                    || Number(line.quantity) !== exp.quantity) return '待购条目已变化，请核对最新报价后再确认交易。';
            seenPurchases.add(key);
            if (Number(line.total) !== exp.total) {
                return '商品报价已变化（原显示 $' + expected.buyTotal.toLocaleString()
                    + ' → 最新 $' + Number(preview.buyTotal || 0).toLocaleString() + '），请核对后再确认交易。';
            }
        }
        if (expected.purchaseCount > 0 && Number(preview.buyTotal || 0) !== expected.buyTotal) {
            return '商品报价已变化（原显示 $' + expected.buyTotal.toLocaleString()
                + ' → 最新 $' + Number(preview.buyTotal || 0).toLocaleString() + '），请核对后再确认交易。';
        }
        if (sLines.length !== expected.saleCount) return '待售清单与当前核价不一致，请核对后再确认交易。';
        var seenSales = new Set(), sellTotal = 0;
        for (var s = 0; s < sLines.length; s++) {
            var row = sLines[s], id = row.sourceIdentity, sale = expected.saleLines[id];
            if (!sale || seenSales.has(id) || row.scope !== sale.scope
                    || (sale.itemName && row.itemName !== sale.itemName)
                    || (sale.scope === 'slot' && Number(row.quantity) !== sale.quantity)) {
                return '待售条目已变化，请核对最新报价后再确认交易。';
            }
            seenSales.add(id);
            sellTotal += Number(row.total);
            if (sale.knownTotal != null && Number(row.total) !== sale.knownTotal) {
                return '出售报价已变化（该项 $' + sale.knownTotal.toLocaleString()
                    + ' → $' + Number(row.total).toLocaleString() + '），请核对后再确认交易。';
            }
        }
        if (sellTotal !== Number(preview.sellTotal || 0)) return '出售总额与明细不一致，请重新核价。';
        if (expected.hasUnknownSellPrice && !(options && options.allowUnknownSalePrice)) {
            return '出售价格已核定（$' + sellTotal.toLocaleString() + '），请确认后再交易。';
        }
        return '';
    }

    LiveTradeBar.prototype.update = function(state) {
        state = state || {};
        var purchaseProtection = state.purchaseProtection !== false;
        var saleProtection = state.saleProtection !== false;
        this._purchaseProtectionBtn.disabled = this._saleProtectionBtn.disabled = !!state.disabled;
        this._purchaseProtectionBtn.textContent = '购买保护：' + (purchaseProtection ? '开' : '关');
        this._purchaseProtectionBtn.setAttribute('aria-pressed', String(purchaseProtection));
        this._purchaseProtectionBtn.title = purchaseProtection
            ? '禁止右键/双击购买，完成交易前显示购买确认'
            : '允许右键/双击快捷购买';
        this._saleProtectionBtn.textContent = '出售保护：' + (saleProtection ? '开' : '关');
        this._saleProtectionBtn.setAttribute('aria-pressed', String(saleProtection));
        this._saleProtectionBtn.title = saleProtection
            ? '禁止右键/双击出售；未知售价或报价变化需再次确认'
            : '允许右键/双击快捷出售，完成交易直接结算；报价变化仍需确认';
        var purchases = state.purchases || {};
        var sales = state.sales || {};
        var buyLines = Object.keys(purchases), sellLines = Object.keys(sales);
        var buyCount = 0, buyTotal = 0, sellCount = 0, sellTotal = 0, bulkCount = 0, hasUnknownSellPrice = false;
        for (var i = 0; i < buyLines.length; i++) {
            var p = purchases[buyLines[i]];
            var pq = Math.max(1, Number(p && p.quantity) || 1);
            buyCount += pq;
            buyTotal += computePurchaseLineTotal(p && p.item, pq, state.buyRatePermille);
        }
        for (var j = 0; j < sellLines.length; j++) {
            var s = sales[sellLines[j]];
            var sq = Math.max(1, Number(s && s.quantity) || 1);
            if (s && s.scope === 'same_name') { bulkCount++; continue; }
            sellCount += sq;
            var unitSell = projectedSaleUnitPrice(s && s.item);
            if (unitSell == null) hasUnknownSellPrice = true;
            else sellTotal += Math.floor(sq * unitSell);
        }
        var hasBulk = bulkCount > 0;
        var totalLines = buyLines.length + sellLines.length;
        var blocked = !!state.disabled;
        var hasBalance = state.balance != null && isFinite(Number(state.balance));
        var balanceVal = hasBalance ? Number(state.balance) : 0;
        var authTrade = state.preview && (state.preview.buyTotal != null && state.preview.sellTotal != null ? state.preview : state.preview.trade);
        var effectiveNet = null;
        if (authTrade && authTrade.buyTotal != null && authTrade.sellTotal != null) {
            effectiveNet = Number(authTrade.sellTotal) - Number(authTrade.buyTotal);
        } else if (!sellLines.length && buyTotal > 0) {
            effectiveNet = -buyTotal;
        } else if (!buyLines.length && sellLines.length && !hasBulk && !hasUnknownSellPrice) {
            effectiveNet = sellTotal;
        } else if (buyLines.length && sellLines.length && !hasBulk && !hasUnknownSellPrice) {
            effectiveNet = sellTotal - buyTotal;
        }
        var insufficientFunds = totalLines > 0 && hasBalance && effectiveNet != null && effectiveNet < 0 && (-effectiveNet) > balanceVal;
        var focus = state.focused, current = focus && focus.kind === 'purchase' && purchases[focus.key];
        var budget = null;
        if (current && hasBalance && !hasBulk && !hasUnknownSellPrice
                && Number.isSafeInteger(balanceVal + sellTotal) && Number.isSafeInteger(buyTotal)) {
            var otherCosts = buyTotal - computePurchaseLineTotal(current.item, current.quantity, state.buyRatePermille);
            budget = balanceVal + sellTotal - otherCosts;
        }
        this._renderFocus(state, purchases, sales, budget, blocked);
        if (authTrade) {
            buyTotal = Number(authTrade.buyTotal);
            sellTotal = Number(authTrade.sellTotal);
            if (Array.isArray(authTrade.saleLines)) {
                sellCount = authTrade.saleLines.reduce(function(sum, line) { return sum + Number(line.quantity); }, 0);
            }
        }
        if (!totalLines) {
            this._summary.hidden = true;
            this._summary.innerHTML = '';
        } else {
            var parts = [];
            if (buyLines.length) parts.push('<span class="npcshop-live-buy">购 ' + buyCount + ' 件 (-$' + buyTotal.toLocaleString() + ')</span>');
            if (hasBulk && !(authTrade && Array.isArray(authTrade.saleLines))) {
                parts.push('<span class="npcshop-live-sell">' + (sellCount ? '售 ' + sellCount + ' 件 + ' : '')
                    + '同名全售 ' + bulkCount + ' 组（数量待核定）</span>');
            } else if (sellLines.length) {
                parts.push('<span class="npcshop-live-sell">售 ' + sellCount + ' 件'
                    + (hasBulk ? ' · 含全售' : '') + (!authTrade && hasUnknownSellPrice ? '（核价）' : ' (+$' + sellTotal.toLocaleString() + ')') + '</span>');
            }
            if (effectiveNet != null && (authTrade || (!buyLines.length ? sellTotal > 0 : true))) {
                var netSign = effectiveNet >= 0 ? '+' : '−';
                var netCls = 'npcshop-live-net ' + (effectiveNet < 0 ? 'negative' : 'positive') + (insufficientFunds ? ' over-budget' : '');
                parts.push('<strong class="' + netCls + '">净 ' + netSign + '$' + Math.abs(effectiveNet).toLocaleString() + '</strong>');
            }
            this._summary.innerHTML = parts.join('');
            this._summary.hidden = false;
        }
        this._clearBtn.hidden = !totalLines;
        this._clearBtn.disabled = blocked || !totalLines;
        this._commitBtn.disabled = blocked || !totalLines || insufficientFunds;
        this._commitBtn.classList.toggle('is-insufficient', insufficientFunds);
        this._commitBtn.textContent = insufficientFunds ? '金币不足'
            : (state.pendingConfirmation ? (state.confirmationLabel || '确认出售') : '完成交易');
        this._commitBtn.title = insufficientFunds
            ? ('净支出超出当前所持金币（差额 $' + (Math.abs(effectiveNet) - balanceVal).toLocaleString() + '）')
            : (state.pendingConfirmation ? '按游戏核定的最新报价交易' : '');
    };
    LiveTradeBar.prototype.destroy = function() {
        this._saleScope.removeEventListener('click', this._onToggleSaleScope);
        this._qtyMinus.removeEventListener('click', this._onMinus);
        this._qtyPlus.removeEventListener('click', this._onPlus);
        this._qtyMax.removeEventListener('click', this._onMax);
        this._qtySlider.removeEventListener('keydown', this._onSliderKeydown);
        this._qtySlider.removeEventListener('input', this._onSliderInput);
        this._qtyInput.removeEventListener('compositionstart', this._onCompStart);
        this._qtyInput.removeEventListener('compositionend', this._onCompEnd);
        this._qtyInput.removeEventListener('blur', this._onInputBlur);
        this._qtyInput.removeEventListener('keydown', this._onInputKeydown);
        this._purchaseProtectionBtn.removeEventListener('click', this._onTogglePurchaseProtection);
        this._saleProtectionBtn.removeEventListener('click', this._onToggleSaleProtection);
        this._clearBtn.removeEventListener('click', this._ports.onClear);
        this._commitBtn.removeEventListener('click', this._ports.onDirectTrade);
        if (this.root.parentNode) this.root.parentNode.removeChild(this.root);
    };

    function createOwnedView(options) {
        options = options || {};
        var documentRef = options.document;
        var inventoryUI = options.inventoryUI;
        var workbench = options.workbench;
        var components = options.components;
        var viewId = String(options.viewId || '');
        var title = String(options.title || '');
        var canSell = !!options.canSell;
        var getView = requirePort(options, 'getView');
        var getSaleIntents = requirePort(options, 'getSaleIntents');
        var iconHtml = requirePort(options, 'iconHtml');
        var saleIdentity = requirePort(options, 'saleIdentity');
        var bindOwnedTooltip = requirePort(options, 'bindOwnedTooltip');
        var interaction = requirePort(options, 'interaction');
        var toast = requirePort(options, 'toast');
        var toggleSale = requirePort(options, 'toggleSale');
        var onRemoveSale = typeof options.onRemoveSale === 'function' ? options.onRemoveSale : null;
        var onQuickBulkSale = typeof options.onQuickBulkSale === 'function' ? options.onQuickBulkSale : null;
        var onQuickTrade = typeof options.onQuickTrade === 'function' ? options.onQuickTrade : null;
        var filterApi = options.itemFilter || (typeof ItemFilter !== 'undefined' ? ItemFilter : null);
        var groupItems = viewId === 'bag' && filterApi && typeof filterApi.groupItemsByDivider === 'function'
            ? function(items) { return filterApi.groupItemsByDivider(items, {includeEmpty:true}); } : null;
        var ownedShell = null;
        ownedShell = new inventoryUI.OwnedInventoryViewShell({
            containerId:viewId,
            instanceKey:'npcshop:' + viewId,
            itemModel:'owned',
            getItems:function() {
                var view = getView(viewId);
                return view && view.slots ? view.slots : [];
            },
            keyOf:function(slot) {
                return viewId === 'bag' ? slot.physicalSlot : slot.collectionKey;
            },
            groupItems:groupItems,
            renderSectionHeader:filterApi ? filterApi.createSectionHeaderElement : null,
            onRender:viewId === 'bag' ? function(sections) {
                if (ownedShell && ownedShell.view && ownedShell.view.__sectionJumpBar) {
                    ownedShell.view.__sectionJumpBar.setSections(sections);
                }
            } : null,
            renderItem:function(slot) {
                var node = inventoryUI.renderOwnedSlot(viewId === 'bag' ? '背包' : title,
                    slot, {iconHtml:iconHtml, allowDiscard:false});
                if (!slot.occupied) return node;
                node.classList.add('npcshop-owned-card');
                if (canSell) {
                    var intents = getSaleIntents();
                    var identity = saleIdentity(viewId, slot);
                    var intent = intents[identity];
                    var selected = !!intent;
                    var covered = viewId === 'bag' && !selected && runtime.includedInBulkSale(intents, slot);
                    node.classList.toggle('selected', selected);
                    node.classList.toggle('item-card-selected', selected);
                    node.setAttribute('aria-pressed', selected ? 'true' : 'false');
                    var marker = documentRef.createElement('span');
                    marker.className = 'item-card-auxiliary item-card-selection-marker npcshop-selection-marker';
                    marker.textContent = selected
                        ? (intent.scope === 'same_name' ? '同名全售' : '待售 ×' + intent.quantity) : '';
                    if (covered) marker.textContent = '已包含在全售中';
                    marker.hidden = !selected && !covered;
                    node.appendChild(marker);
                    var qtyBadge = documentRef.createElement('span');
                    qtyBadge.className = 'npcshop-intent-qty is-sell';
                    qtyBadge.setAttribute('aria-hidden', 'true');
                    qtyBadge.textContent = intentQuantityBadgeText('sale', intent);
                    qtyBadge.hidden = !selected;
                    node.appendChild(qtyBadge);
                    var removeBtn = documentRef.createElement('button');
                    removeBtn.type = 'button';
                    removeBtn.className = 'npcshop-intent-remove';
                    removeBtn.textContent = '×';
                    removeBtn.setAttribute('aria-label', '取消待售');
                    removeBtn.hidden = !selected;
                    node.appendChild(removeBtn);
                    if (onQuickBulkSale && isPlainBagEquipment(viewId, slot)) {
                        var bulkBtn = documentRef.createElement('button');
                        bulkBtn.type = 'button';
                        bulkBtn.className = 'npcshop-same-name-btn';
                        bulkBtn.textContent = '同名全售';
                        bulkBtn.setAttribute('aria-label', '按同名全售未强化且无插件的基础装备');
                        node.appendChild(bulkBtn);
                    }
                } else {
                    node.classList.add('read-only');
                    node.setAttribute('aria-readonly', 'true');
                }
                return node;
            },
            bindItem:function(node, slot) {
                if (slot && slot.occupied) bindOwnedTooltip(node, viewId, slot);
                var item = slot && slot.item || {};
                var itemName = String(item.displayName || '未知物品');
                var reasonNode = ensureReasonNode(node);
                var removeBtn = node.querySelector('.npcshop-intent-remove');
                if (removeBtn && canSell && slot && slot.occupied && onRemoveSale) {
                    removeBtn.addEventListener('click', function(event) {
                        event.stopPropagation();
                        onRemoveSale(viewId, slot);
                    });
                }
                var bulkBtn = node.querySelector('.npcshop-same-name-btn');
                if (bulkBtn && canSell && slot && slot.occupied && onQuickBulkSale) {
                    bulkBtn.addEventListener('click', function(event) {
                        event.stopPropagation();
                        onQuickBulkSale(slot);
                    });
                }
                if (canSell && slot && slot.occupied && onQuickTrade) {
                    bindTradeShortcuts(node, function(doubleClick) {
                        if (interaction(viewId).actionable) onQuickTrade(viewId, slot, doubleClick);
                    });
                }
                workbench.EntityTile.bindActivation(node, {
                    itemName:itemName,
                    label:node.getAttribute('aria-label') || itemName,
                    selected:slot && slot.occupied && canSell
                        && !!getSaleIntents()[saleIdentity(viewId, slot)],
                    inspectable:!!slot && slot.occupied,
                    actionable:function() {
                        return !!slot && slot.occupied && interaction(viewId).actionable;
                    },
                    reason:function() {
                        return slot && slot.occupied ? interaction(viewId).reason : '';
                    },
                    reasonNode:reasonNode,
                    onBlocked:function() { toast(interaction(viewId).reason, 'warning', {silent:true}); cue('illegal'); },
                    onActivate:canSell && slot && slot.occupied
                        ? function(event) { toggleSale(viewId, slot, event); } : null
                });
                node.__npcOwnedInteractionRefresh = function() {
                    var projection = interaction(viewId);
                    if (!slot || !slot.occupied) {
                        projection = {inspectable:false, actionable:false, reason:''};
                    }
                    projectNode(workbench, node, projection, reasonNode);
                    node.classList.toggle('write-locked', !projection.actionable);
                };
                node.__npcOwnedInteractionRefresh();
            },
            title:title,
            meta:'同步中',
            emptyText:'暂无' + title,
            className:'npcshop-owned-view npcshop-' + viewId + '-view',
            gridClassName:'npcshop-owned-grid',
            allowedSlots:['R'],
            layoutMode:options.layoutMode || 'full',
            densityController:options.densityController
        });
        ownedShell.view.viewId = viewId;
        var pane = new components.OwnedInventoryPane({
            view:ownedShell.view,
            shell:ownedShell,
            getSnapshot:function() { return getView(viewId); },
            keyOf:function(slot) { return slot ? saleIdentity(viewId, slot) : ''; },
            interaction:interaction(viewId),
            onInteractionChange:function() {
                var nodes = ownedShell.view.root.querySelectorAll('.inventory-slot-card');
                for (var index = 0; index < nodes.length; index++) {
                    if (nodes[index].__npcOwnedInteractionRefresh) {
                        nodes[index].__npcOwnedInteractionRefresh();
                    }
                }
            }
        });
        return {view:pane.view, pane:pane};
    }

    function syncOwnedIntentCard(options, viewId, slot, targetNode) {
        if (viewId === 'intelligence') return;
        var view = options.getRightView(viewId);
        var renderer = view && view.ownedInventoryShell && view.ownedInventoryShell.view.renderer;
        if (!renderer || !slot) return;
        var key = String(viewId === 'bag' ? slot.physicalSlot : slot.collectionKey);
        var nodes = targetNode ? [targetNode] : renderer.root.querySelectorAll('[data-workbench-key]');
        var intents = options.getSaleIntents();
        var focused = typeof options.getFocusedIntent === 'function' ? options.getFocusedIntent() : null;
        for (var i = 0; i < nodes.length; i++) {
            if (nodes[i].getAttribute('data-workbench-key') !== key) continue;
            var identity = options.saleIdentity(viewId, slot);
            var intent = intents[identity];
            var selected = !!intent;
            var isFocused = selected && !!focused && focused.kind === 'sale' && focused.key === identity;
            var pane = options.getOwnedPane(viewId);
            if (pane) pane.setSelected(slot, selected);
            nodes[i].classList.toggle('selected', selected);
            nodes[i].classList.toggle('item-card-selected', selected);
            nodes[i].classList.toggle('npcshop-intent-focused', isFocused);
            nodes[i].setAttribute('data-intent-focused', isFocused ? 'true' : 'false');
            nodes[i].setAttribute('aria-pressed', selected ? 'true' : 'false');
            options.workbench.EntityTile.setSelected(nodes[i], selected);
            var marker = nodes[i].querySelector('.npcshop-selection-marker');
            if (marker) {
                marker.textContent = selected
                    ? (intent.scope === 'same_name' ? '同名全售' : '待售 ×' + intent.quantity) : '';
                var covered = viewId === 'bag' && !selected && runtime.includedInBulkSale(intents, slot);
                if (covered) marker.textContent = '已包含在全售中';
                marker.hidden = !selected && !covered;
            }
            var qtyBadge = nodes[i].querySelector('.npcshop-intent-qty');
            if (qtyBadge) {
                qtyBadge.textContent = intentQuantityBadgeText('sale', intent);
                qtyBadge.hidden = !selected;
            }
            var removeBtn = nodes[i].querySelector('.npcshop-intent-remove');
            if (removeBtn) removeBtn.hidden = !selected;
            return;
        }
    }

    function renderCatalogCard(options, item) {
        var intents = options.getPurchaseIntents();
        var intent = intents[String(item.catalogIndex)];
        var selected = !!intent;
        var name = catalogDisplayName(item);
        var atLimit = isFinite(Number(item.maxQuantity)) && Number(item.maxQuantity) <= 0;
        var markerText = item.locked ? '未解锁' : (atLimit ? '已达持有上限'
            : (selected ? '待购 ×' + intent.quantity : ''));
        var lockTitle = atLimit ? '已达持有上限'
            : (item.requiredInfo ? '需要情报：' + item.requiredInfo : '尚未解锁');
        var card = options.workbench.ItemCard.renderCatalog({
            skin:'npcshop', item:item, id:item.catalogIndex,
            iconHtml:options.iconHtml(item.icon, 'kshop-icon'),
            name:name,
            meta:options.itemFilter.catalogPath(item).map(function(part) {
                return part.label;
            }).join(' · '),
            priceText:'$ ' + Number(item.unitPrice || 0).toLocaleString(),
            locked:item.locked || atLimit,
            lockTitle:lockTitle,
            selected:selected,
            balanceSummary:item.balanceSummary,
            markerText:markerText
        });
        var marker = card.querySelector('.npcshop-selection-marker');
        if (marker) marker.hidden = !markerText;
        var doc = options.document || document;
        var focused = typeof options.getFocusedIntent === 'function' ? options.getFocusedIntent() : null;
        var isFocused = selected && !!focused && focused.kind === 'purchase' && focused.key === String(item.catalogIndex);
        card.classList.toggle('npcshop-intent-focused', isFocused);
        card.setAttribute('data-intent-focused', isFocused ? 'true' : 'false');
        if (!item.locked && !atLimit) {
            var qtyBadge = doc.createElement('span');
            qtyBadge.className = 'npcshop-intent-qty is-buy';
            qtyBadge.setAttribute('aria-hidden', 'true');
            qtyBadge.textContent = intentQuantityBadgeText('purchase', intent);
            qtyBadge.hidden = !selected;
            card.appendChild(qtyBadge);
            var removeBtn = doc.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'npcshop-intent-remove';
            removeBtn.textContent = '×';
            removeBtn.setAttribute('aria-label', '取消待购 ' + name);
            removeBtn.hidden = !selected;
            card.appendChild(removeBtn);
        }
        if (options.components && options.components.ProcurementHighlight) {
            options.components.ProcurementHighlight.decorateCard(
                card, item.procurement, doc);
        }
        return card;
    }

    function syncCatalogIntentCard(options, item, targetNode) {
        var renderer = options.getCatalogRenderer();
        if (!renderer || !item) return;
        var intents = options.getPurchaseIntents();
        var focused = typeof options.getFocusedIntent === 'function' ? options.getFocusedIntent() : null;
        var key = String(item.catalogIndex);
        var nodes = targetNode ? [targetNode]
            : renderer.root.querySelectorAll('[data-workbench-key]');
        for (var index = 0; index < nodes.length; index++) {
            if (nodes[index].getAttribute('data-workbench-key') !== key) continue;
            var intent = intents[key];
            var selected = !!intent;
            var isFocused = selected && !!focused && focused.kind === 'purchase' && focused.key === key;
            nodes[index].classList.toggle('selected', selected);
            nodes[index].classList.toggle('item-card-selected', selected);
            nodes[index].classList.toggle('npcshop-intent-focused', isFocused);
            nodes[index].setAttribute('data-intent-focused', isFocused ? 'true' : 'false');
            nodes[index].setAttribute('aria-pressed', selected ? 'true' : 'false');
            options.workbench.EntityTile.setSelected(nodes[index], selected);
            var marker = nodes[index].querySelector('.npcshop-selection-marker');
            var atLimit = isFinite(Number(item.maxQuantity)) && Number(item.maxQuantity) <= 0;
            var text = item.locked ? '未解锁'
                : (atLimit ? '已达持有上限' : (selected ? '待购 ×' + intent.quantity : ''));
            if (marker) {
                marker.textContent = text;
                marker.hidden = !text;
            }
            var qtyBadge = nodes[index].querySelector('.npcshop-intent-qty');
            if (qtyBadge) {
                qtyBadge.textContent = intentQuantityBadgeText('purchase', intent);
                qtyBadge.hidden = !selected;
            }
            var removeBtn = nodes[index].querySelector('.npcshop-intent-remove');
            if (removeBtn) removeBtn.hidden = !selected;
            return;
        }
    }

    function decorateCategoryButtons(toolbar, tree, itemFilter, mode) {
        if (!toolbar) return;
        var buttons = toolbar.querySelectorAll('[data-filter-path]');
        for (var i = 0; i < buttons.length; i++) {
            var path = String(buttons[i].getAttribute('data-filter-path') || '').split('/').filter(Boolean);
            var labels = [], node = tree;
            for (var depth = 0; depth < path.length; depth++) {
                node = itemFilter.nodeAt(node, [path[depth]]);
                if (!node) break;
                labels.push(node.label);
            }
            var legacyPath = mode === 'auto' ? labels : path;
            buttons[i].setAttribute('data-category', mode + ':' + (legacyPath.length ? legacyPath.join(':') : 'all'));
            buttons[i].setAttribute('data-audio-cue', 'select');
        }
    }

    function matchesCategory(state, category, itemFilter, item) {
        var sections = state && state.layout && Array.isArray(state.layout.sections) ? state.layout.sections : [];
        if (category && category.mode === 'combined') {
            var browsePath = category.path || [];
            if (!browsePath.length) return true;
            if (browsePath.length === 1) return browsePath[0] === 'set' ? itemFilter.setPath(item).length > 0 : true;
            if (browsePath[0] === 'category') return itemFilter.matchesPath(item, browsePath.slice(1), function(e) { return itemFilter.catalogPath(e); });
            if (browsePath[0] === 'set') return itemFilter.matchesPath(item, browsePath.slice(1), itemFilter.setPath);
            if (browsePath[0] === 'curated') {
                for (var i = 0; i < sections.length; i++) {
                    if (String(sections[i].id) === String(browsePath[1])) return (sections[i].entries || []).indexOf(Number(item.catalogIndex)) >= 0;
                }
            }
            return false;
        }
        var selected = category && category.mode === 'auto' ? (category.path || []) : [];
        return itemFilter.matchesPath(item, selected, function(e) { return itemFilter.catalogPath(e); });
    }

    function fullBag(snapshots) {
        if (!Array.isArray(snapshots)) return null;
        return snapshots.find(function(snapshot) {
            return snapshot && snapshot.containerId === '背包' && String(snapshot.filterKey || 'all') === 'all'
                && !snapshot.filterSpec && !snapshot.offset && Array.isArray(snapshot.slots);
        }) || null;
    }

    function selectionPayload(shopId, draft) {
        var purchases = [], sales = [];
        Object.keys(draft.purchases).sort(function(a,b) { return Number(a)-Number(b); }).forEach(function(key) {
            var line = draft.purchases[key]; purchases.push({catalogIndex:line.catalogIndex, quantity:line.quantity});
        });
        Object.keys(draft.sales).sort().forEach(function(key) {
            var line = draft.sales[key];
            if (line.scope === 'same_name') sales.push({source:line.source, scope:'same_name', policy:'plain_only'});
            else sales.push({source:line.source, quantity:line.quantity, scope:'slot'});
        });
        return {shopId:shopId, purchases:purchases, sales:sales};
    }

    function requiresTradeReview(payload, preview, sc, saleIntents, isPlain) {
        var sales = payload && Array.isArray(payload.sales) ? payload.sales : [], qty = 0;
        for (var i = 0; i < sales.length; i++) {
            if (sales[i].scope === 'same_name') return true;
            qty += Number(sales[i].quantity || 0);
        }
        var sellTotal = Number(preview && (preview.sellTotal != null ? preview.sellTotal : preview.trade && preview.trade.sellTotal) || 0);
        if (qty > 1 || sellTotal >= 50000) return true;
        var list = sc ? (sc.kind === 'sale' ? [sc.intent] : []) : Object.keys(saleIntents).map(function(k) { return saleIntents[k]; });
        for (var j = 0; j < list.length; j++) {
            var it = list[j] && list[j].item;
            if (it && it.itemKind === 'equipment' && !isPlain(it)) return true;
        }
        return false;
    }

    function rebindSaleIntents(saleIntents, views, isPlainFn) {
        var bag = views && views.bag, material = views && views.material;
        var next = {}, bulkNames = Object.create(null), dropped = 0, changed = false;
        Object.keys(saleIntents || {}).forEach(function(oldIdentity) {
            var intent = saleIntents[oldIdentity], slot = null, identity = oldIdentity;
            var previousLease = intent.source && intent.source.expectedLease, previousMax = intent.maxQuantity;
            if (intent.source && intent.source.containerId === '背包' && !bag) {
                next[oldIdentity] = intent;
                return;
            }
            if (intent.source && intent.source.containerId === '背包') {
                var slots = bag && bag.slots ? bag.slots : [];
                if (intent.scope === 'same_name') {
                    var name = intent.item && intent.item.name;
                    if (!bulkNames[name]) slot = runtime.bulkSaleSeed(slots, name, intent.source, isPlainFn);
                    if (slot) {
                        bulkNames[name] = true;
                        // Rebinding a group is safe. Rebinding the original single item is not.
                        if (slot.physicalSlot !== intent.source.slot || slot.slotLease !== previousLease) intent.originLost = true;
                    }
                } else for (var i = 0; i < slots.length; i++) {
                    if (!slots[i].occupied || String(slots[i].item && slots[i].item.name) !== String(intent.item && intent.item.name)) continue;
                    if (Number(slots[i].physicalSlot) === Number(intent.source.slot)
                            && String(slots[i].slotLease) === String(intent.source.expectedLease)
                            && Number(slots[i].item.quantity) >= Number(intent.quantity)) {
                        if (!runtime.includedInBulkSale(saleIntents, slots[i], isPlainFn)) slot = slots[i];
                        break;
                    }
                }
                if (slot) {
                    intent.maxQuantity = Number(slot.item.quantity);
                    identity = 'bag:' + Number(slot.physicalSlot);
                    intent.identity = identity;
                    intent.source = {containerId:'背包', slot:Number(slot.physicalSlot), expectedLease:String(slot.slotLease)};
                }
            } else if (!material) {
                slot = {slotLease:intent.source && intent.source.expectedLease};
            } else {
                var materialSlots = material && material.slots ? material.slots : [];
                for (var j = 0; j < materialSlots.length; j++) {
                    if (String(materialSlots[j].collectionKey) === String(intent.source && intent.source.key)) { slot = materialSlots[j]; break; }
                }
                if (slot && (!slot.occupied || !slot.item || !intent.item || String(slot.item.name) !== String(intent.item.name)
                        || Number(slot.item.quantity) < Number(intent.quantity))) slot = null;
                if (slot) {
                    intent.maxQuantity = Number(slot.item.quantity);
                    intent.source.expectedLease = String(slot.slotLease);
                }
            }
            if (slot && !next[identity]) {
                if (slot.item) intent.item = slot.item;
                next[identity] = intent;
                if (oldIdentity !== identity || previousLease !== intent.source.expectedLease
                        || previousMax !== intent.maxQuantity) changed = true;
            } else dropped++;
        });
        return {next:next, dropped:dropped, changed:changed || dropped > 0};
    }

    function buildSingleTradePayload(shopId, kind, target) {
        var payload = {shopId:shopId, purchases:[], sales:[]};
        if (kind === 'purchase') {
            if (!target || target.locked || (isFinite(Number(target.maxQuantity)) && Number(target.maxQuantity) <= 0)) return null;
            payload.purchases.push({catalogIndex:Number(target.catalogIndex), quantity:1});
            return payload;
        }
        var vid = target && target.viewId, slot = target && target.slot;
        if (!slot || !slot.occupied || vid === 'intelligence') return null;
        var src = vid === 'bag'
            ? {containerId:'背包', slot:Number(slot.physicalSlot), expectedLease:String(slot.slotLease)}
            : {viewId:'material', key:String(slot.collectionKey), expectedLease:String(slot.slotLease)};
        payload.sales.push({source:src, quantity:1, scope:'slot'});
        return payload;
    }

    function buildSingleTrade(shopId, kind, target, key) {
        var payload = buildSingleTradePayload(shopId, kind, target);
        if (!payload) return null;
        var item = kind === 'purchase' ? target : target.slot.item || {};
        var maximum = kind === 'purchase' ? item.maxQuantity : item.quantity;
        var intent = {quantity:1, maxQuantity:Math.max(1, Math.floor(Number(maximum) || 1)), item:item};
        if (kind === 'purchase') intent.catalogIndex = Number(target.catalogIndex);
        else Object.assign(intent, {identity:key, scope:'slot', source:payload.sales[0].source});
        return {kind:kind, key:key, intent:intent, payload:payload};
    }

    function syncAllIntentCards(options) {
        var catalogRenderer = options.getCatalogRenderer();
        var catalogNodes = catalogRenderer ? catalogRenderer.root.querySelectorAll('[data-workbench-key]') : [];
        for (var c = 0; c < catalogNodes.length; c++) {
            syncCatalogIntentCard(options, catalogNodes[c].__workbenchItem, catalogNodes[c]);
        }
        var rightViews = options.rightViews || {};
        for (var viewId in rightViews) {
            var view = rightViews[viewId];
            var renderer = view && view.ownedInventoryShell && view.ownedInventoryShell.view.renderer;
            var slotNodes = renderer ? renderer.root.querySelectorAll('[data-workbench-key]') : [];
            for (var s = 0; s < slotNodes.length; s++) {
                var slot = slotNodes[s].__workbenchItem;
                if (slot && slot.occupied) syncOwnedIntentCard(options, viewId, slot, slotNodes[s]);
            }
        }
    }

    return {
        SettlementPresenter:SettlementPresenter,
        HelpPresenter:HelpPresenter,
        showGuideOnce:showGuideOnce,
        SpaceOrganizerPresenter:SpaceOrganizerPresenter,
        LiveTradeBar:LiveTradeBar,
        createCatalogSearch:createCatalogSearch,
        matchesSearch:matchesSearch,
        consumeMainEscape:consumeMainEscape,
        decorateCategoryButtons:decorateCategoryButtons,
        matchesCategory:matchesCategory,
        fullBag:fullBag,
        requiresTradeReview:requiresTradeReview,
        selectionPayload:selectionPayload,
        rebindSaleIntents:rebindSaleIntents,
        buildSingleTradePayload:buildSingleTradePayload,
        buildSingleTrade:buildSingleTrade,
        computePurchaseLineTotal:computePurchaseLineTotal,
        computeLiveSliderMax:computeLiveSliderMax,
        budgetHint:budgetHint,
        intentQuantityBadgeText:intentQuantityBadgeText,
        captureDirectQuote:captureDirectQuote,
        describeQuoteDrift:describeQuoteDrift,
        syncAllIntentCards:syncAllIntentCards,
        settlementViewModel:settlementViewModel,
        settlementInspection:settlementInspection,
        spaceStatus:spaceStatus,
        ownedInteraction:ownedInteraction,
        bindCatalogActivation:bindCatalogActivation,
        createOwnedView:createOwnedView,
        syncOwnedIntentCard:syncOwnedIntentCard,
        renderCatalogCard:renderCatalogCard,
        syncCatalogIntentCard:syncCatalogIntentCard,
        ensureReasonNode:ensureReasonNode,
        projectNode:projectNode,
        bindOwnedTooltip:bindOwnedTooltip,
        tooltipBasic:tooltipBasic,
        tooltipRich:tooltipRich,
        errorMessage:errorMessage
    };
});
