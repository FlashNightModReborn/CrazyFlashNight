/** NPC 金币商店 — 主页面选择待购/待售并按保护偏好执行权威原子结算。 */
var NpcShop = (function() {
    'use strict';
    var _shellEl, _shell, _catalogView, _catalogRenderer, _categoryToolbar, _categoryNavigator;
    var _rightViews = {}, _ownedPanes = {}, _viewButtons = {}, _viewChoiceGroup, _activeRight = 'bag';
    var _state = null, _shopId = '', _busy = false;
    var _scaleHandle = null, _retryButton, _organizeHeaderBtn, _liveTradeBar = null, _helpButton, _helpAction;
    var _purchaseIntents = {}, _saleIntents = {}, _focusedIntent = null;
    var _tradeProtection = {purchase:true, sale:true};
    var _previewBusy = false, _previewEpoch = 0, _pendingDirectQuote = null, _purchaseBounds = null;
    var _tooltipCache = {}, _tooltipScope = null;
    var _layoutMode = 'full', _densityController = null, _layoutToggle = null;
    var _spacePresenter = null, _spaceBusy = false, _spaceMutated = false, _spaceFromSettlement = false;
    var _helpPresenter = null, _bagFilterControl = null;
    var _keeper = null;
    var _config = (typeof window !== 'undefined' && window.__NPCSHOP_CONFIG__) || {};
    var _runtimeConfig = {};
    for (var _configKey in _config) {
        if (Object.prototype.hasOwnProperty.call(_config, _configKey)) {
            _runtimeConfig[_configKey] = _config[_configKey];
        }
    }
    var emitDiagnostic = NpcShopRuntime.createDiagnosticEmitter({
        local:_config.diagnostic,
        send:function(message) { return Bridge.send(message); }
    });
    _runtimeConfig.diagnostic = emitDiagnostic;
    var _ownerChannels = NpcShopRuntime.createOwnerChannels(
        function(message) { return Bridge.send(message); }, _runtimeConfig);
    var _mux = _ownerChannels.business, _inventoryMux = _ownerChannels.inventory;
    var _owner = _ownerChannels.owner;
    var _inventoryState = {opened:false, ready:false, busyOwner:null, refreshRequired:false};
    var _inventoryAdapter = NpcShopRuntime.createPhysicalInventoryAdapter({
        inventoryRuntime:InventoryRuntime, request:requestInventory, owner:_owner,
        onStateChange:function(state) {
            _inventoryState = state;
            renderOwnedViews();
            renderSpaceOrganizer();
            refreshControls();
        },
        onApplied:function(result) {
            var bag = result.success && result.surface && NpcShopSecondaryPages.fullBag(result.surface.snapshots);
            if (bag) rebindSaleIntentsFromViews({bag:bag});
            renderOwnedViews(); refreshControls();
        }
    });
    var _inventoryCoordinator = _inventoryAdapter.coordinator;
    var _materialNavigation = NpcShopMaterialNavigation.create({
        runtime:NpcShopRuntime, bridge:Bridge, panels:Panels, workbench:Workbench,
        itemFilter:ItemFilter, getOwner:function() { return _owner; }, getState:function() { return _state; },
        getCatalogRenderer:function() { return _catalogRenderer; }, isReturnBlocked:returnNavigationBlocked,
        refreshSnapshot:refreshSnapshot,
        refreshControls:refreshControls
    });
    Panels.register('npcshop', {
        create:createDOM,
        onOpen:onOpen,
        onRebind:function(el, initData) { cleanup(); return onOpen(el, initData); },
        onClose:cleanup,
        onRequestClose:requestClose,
        onForceClose:function() { cleanup(); toast('连接断开，NPC 商店已关闭', 'error', {persistAfterClose:true}); }
    });
    function createDOM() {
        _shellEl = document.createElement('div');
        _shellEl.className = 'panel-scale-shell npcshop-scale-shell';
        return _shellEl;
    }
    function buildDOM() {
        loadTradeProtection();
        disposeFilterNavigators();
        disposeSharedComponents();
        if (_shell) _shell.destroy();
        Workbench.clearElement(_shellEl);
        _rightViews = {}; _ownedPanes = {}; _viewButtons = {};
        _shell = new Workbench.DualPaneShell({profile:'catalog-decision', title:_shopId, status:'同步中', leftLabel:'商品', rightLabel:'背包'});
        var root = _shell.getRoot();
        root.classList.add('npcshop-panel');
        ['pointerdown','click','contextmenu','keydown','input'].forEach(function(type) {
            root.addEventListener(type, resolveCardClick, true);
        });
        root.setAttribute('data-workbench-skin', 'npcshop');
        // 独立视觉（烹饪式路线）：frame 携带阵营主题变量，立绘底板压入商品目录槽；壳宽仍为 1024 设计画布
        _keeper = typeof NpcShopKeeper !== 'undefined' ? NpcShopKeeper.create({shopId:_shopId, shell:_shell}) : null;
        if (_keeper) _keeper.root.appendChild(root);
        _shellEl.appendChild(_keeper ? _keeper.root : root);
        _viewChoiceGroup = new WorkbenchComponents.ChoiceGroup({
            document:document,
            ariaLabel:'NPC 商店右栏视图',
            value:'bag',
            choices:[
                {value:'bag', label:'背包', className:'workbench-mode-btn npcshop-view-btn', dataAttribute:'data-view-id'},
                {value:'material', label:'材料', className:'workbench-mode-btn npcshop-view-btn', dataAttribute:'data-view-id'},
                {value:'intelligence', label:'情报', className:'workbench-mode-btn npcshop-view-btn', dataAttribute:'data-view-id'}
            ],
            onChange:switchRightView
        });
        _viewButtons.bag = _viewChoiceGroup.getButton('bag');
        _viewButtons.material = _viewChoiceGroup.getButton('material');
        _viewButtons.intelligence = _viewChoiceGroup.getButton('intelligence');
        _shell.addHeaderAction(_viewChoiceGroup.root);
        _organizeHeaderBtn = document.createElement('button');
        _organizeHeaderBtn.type = 'button';
        _organizeHeaderBtn.className = 'workbench-mode-btn npcshop-organize-btn';
        _organizeHeaderBtn.textContent = '整理背包';
        _organizeHeaderBtn.setAttribute('data-audio-cue', 'open');
        _organizeHeaderBtn.addEventListener('click', function() { openSpaceOrganizer(true); });
        _shell.addHeaderAction(_organizeHeaderBtn);
        if (_densityController) _densityController.destroy();
        _densityController = new Workbench.GridDensityController({panelId:'npcshop'});
        _layoutMode = _densityController.mode;
        _layoutToggle = _densityController.createToggle(function(mode) { _layoutMode = mode; });
        _shell.addHeaderAction(_layoutToggle);
        _helpAction = new WorkbenchComponents.HelpAction({shell:_shell, spec:{
            ariaLabel:'商店操作帮助', onOpen:openHelpPage
        }});
        _helpButton = _helpAction.button; _helpButton.classList.add('npcshop-help-btn');
        _materialNavigation.createReturnAction(_shell);
        _retryButton = document.createElement('button');
        _retryButton.type = 'button'; _retryButton.className = 'workbench-mode-btn warning npcshop-retry-btn'; _retryButton.textContent = '重新同步';
        _retryButton.addEventListener('click', refreshSnapshot); _shell.addHeaderAction(_retryButton);
        var close = document.createElement('button');
        close.type = 'button'; close.className = 'workbench-close-btn'; close.textContent = '×'; close.setAttribute('aria-label', '关闭 NPC 商店');
        close.setAttribute('data-audio-cue', 'back');
        close.addEventListener('click', function() { requestClose('button'); });
        _shell.addHeaderAction(close);
        _catalogView = createCatalogView();
        _rightViews.bag = createOwnedView({viewId:'bag', title:'背包', canSell:true, layoutMode:_layoutMode});
        _rightViews.material = createOwnedView({viewId:'material', title:'材料', canSell:true, layoutMode:_layoutMode});
        _rightViews.intelligence = createOwnedView({viewId:'intelligence', title:'情报', canSell:false, layoutMode:_layoutMode});
        _shell.setDefault('L', _catalogView); _shell.setDefault('R', _rightViews.bag);
        _shell.mountInitial(_catalogView, _rightViews.bag);
        _liveTradeBar = new NpcShopSecondaryPages.LiveTradeBar({
            document:document, host:root,
            onClear:clearAllIntents, onDirectTrade:quickDirectTrade,
            onToggleProtection:toggleTradeProtection, onToggleSaleScope:toggleSaleScope,
            onPurchaseMaximum:usePurchaseMaximum,
            onSetQuantity:function(kind, id, qty) { setIntentQuantity(kind, id, qty, 'live'); }
        });
        switchRightView(_activeRight); refreshControls();
    }
    function loadTradeProtection() {
        var prefs = Workbench.PanelPrefs;
        if (!prefs) return;
        var purchase = prefs.read('npcshop', 'purchaseProtection', true);
        var sale = prefs.read('npcshop', 'saleProtection', true);
        _tradeProtection = {purchase:purchase !== false, sale:sale !== false};
    }
    function toggleTradeProtection(kind) {
        if (kind !== 'purchase' && kind !== 'sale') return false;
        // An old quote must never bypass a newly enabled purchase confirmation.
        _pendingDirectQuote = null;
        _tradeProtection[kind] = !_tradeProtection[kind];
        if (Workbench.PanelPrefs) Workbench.PanelPrefs.write('npcshop', kind + 'Protection', _tradeProtection[kind]);
        refreshControls();
        return _tradeProtection[kind];
    }
    function createCatalogView() {
        var root = document.createElement('div'); root.className = 'workbench-view npcshop-catalog-view';
        var chrome = new Workbench.ViewChrome({title:'商品目录', meta:'同步中'});
        _categoryNavigator = new ItemFilter.SectionJumpBar({
            document:document,
            className:'npcshop-category-tabs',
            ariaLabel:'商店商品分类跳转',
            onJump:function(sectionId) {
                if (_materialNavigation.isReturning()) return;
                _materialNavigation.clearTarget(true);
                if (_catalogRenderer) _catalogRenderer.scrollToSection(sectionId);
                _categoryNavigator.setActive(sectionId);
            }
        });
        _categoryToolbar = _categoryNavigator.root;
        chrome.setToolbar(_categoryToolbar);
        var search = NpcShopSecondaryPages.createCatalogSearch(chrome, _materialNavigation, renderCatalog);
        _catalogRenderer = new Workbench.GridRenderer({
            className:'npcshop-catalog-grid', emptyText:'当前暂无商品',
            keyOf:function(item) { return item.catalogIndex; }, renderItem:renderCatalogCard, bindItem:bindCatalogCard,
            groupItems:function(items) { return ItemFilter.groupItemsByDivider(items, {includeEmpty:false}); },
            renderSectionHeader:ItemFilter.createSectionHeaderElement,
            onRender:function(sections) { if (_categoryNavigator) _categoryNavigator.setSections(sections); }
        });
        if (_densityController) _densityController.register(_catalogRenderer);
        root.appendChild(chrome.root);
        _materialNavigation.attachBanner(root);
        root.appendChild(_catalogRenderer.root);
        return {
            instanceKey:'npcshop:catalog', instancePolicy:'singletonByBinding', allowedSlots:['L'], viewKind:'catalog',
            root:root, chrome:chrome, search:search,
            mount:function(container) { container.appendChild(root); },
            unmount:function() { if (root.parentNode) root.parentNode.removeChild(root); },
            render:renderCatalog
        };
    }

    function ownedInteraction(viewId) {
        return NpcShopSecondaryPages.ownedInteraction({
            ready:!!_state && _inventoryState.ready, busyOwner:_inventoryState.busyOwner,
            refreshRequired:_inventoryState.refreshRequired, transactionBusy:_busy,
            reconcileRequired:_owner.needsReconcile, spaceBusy:_spaceBusy,
            returning:_materialNavigation.isReturning(), readOnly:viewId === 'intelligence'
        });
    }
    function createOwnedView(options) {
        options = options || {};
        var viewId = options.viewId;
        var result = NpcShopSecondaryPages.createOwnedView({
            document:document, inventoryUI:InventoryUI, workbench:Workbench, components:WorkbenchComponents,
            itemFilter:ItemFilter,
            viewId:viewId, title:options.title, canSell:options.canSell, layoutMode:options.layoutMode,
            densityController:_densityController, getView:getView,
            getSaleIntents:function() { return visibleDraft().sales; }, iconHtml:iconHtml,
            saleIdentity:saleIdentity, bindOwnedTooltip:bindOwnedTooltip,
            interaction:ownedInteraction, toast:toast, toggleSale:toggleSale,
            onRemoveSale:function(vid, slot) { removeIntentOnMain('sale', saleIdentity(vid, slot)); },
            onQuickBulkSale:quickBulkSale,
            onQuickTrade:function(vid, slot, dbl) { quickSingleTrade('sale', {viewId:vid, slot:slot}, dbl); }
        });
        _ownedPanes[viewId] = result.pane;
        if (viewId === 'bag') installBagToolbar(result.view);
        return result.view;
    }

    function installBagToolbar(view) {
        var toolbar = document.createElement('div'); toolbar.className = 'npcshop-bag-toolbar';
        _bagFilterControl = new ItemFilter.SectionJumpBar({
            document:document,
            className:'npcshop-bag-jump',
            ariaLabel:'商店背包分类跳转',
            onJump:function(sectionId) {
                if (_materialNavigation.isReturning()) return;
                var bag = _rightViews.bag;
                if (bag && bag.renderer) bag.renderer.scrollToSection(sectionId);
                _bagFilterControl.setActive(sectionId);
            }
        });
        view.__sectionJumpBar = _bagFilterControl;
        toolbar.appendChild(_bagFilterControl.root);
        if (view.ownedInventoryShell) view.ownedInventoryShell.setToolbar(toolbar, _bagFilterControl); else view.chrome.setToolbar(toolbar);
    }

    function intentCardPorts() {
        return {workbench:Workbench, components:WorkbenchComponents, document:document,
            itemFilter:ItemFilter, iconHtml:iconHtml, rightViews:_rightViews, saleIdentity:saleIdentity,
            getCatalogRenderer:function() { return _catalogRenderer; }, getPurchaseIntents:function() { return visibleDraft().purchases; },
            getRightView:function(id) { return _rightViews[id]; }, getOwnedPane:function(id) { return _ownedPanes[id]; },
            getSaleIntents:function() { return visibleDraft().sales; }, getFocusedIntent:getFocusedIntent};
    }
    function visibleDraft() { return _cardClick ? _cardClick.view : cartDraft(); }
    function getFocusedIntent() { return _cardClick ? _cardClick.focus : ensureValidFocus(); }
    function focusIntent(kind, key) { _focusedIntent = (kind && key != null) ? {kind:kind, key:String(key)} : null; }
    function ensureValidFocus() {
        if (_focusedIntent) {
            var fmap = _focusedIntent.kind === 'purchase' ? _purchaseIntents : _saleIntents;
            if (fmap && Object.prototype.hasOwnProperty.call(fmap, _focusedIntent.key)) return _focusedIntent;
        }
        var pKeys = Object.keys(_purchaseIntents);
        if (pKeys.length) { _focusedIntent = {kind:'purchase', key:pKeys[pKeys.length - 1]}; return _focusedIntent; }
        var sKeys = Object.keys(_saleIntents);
        if (sKeys.length) { _focusedIntent = {kind:'sale', key:sKeys[sKeys.length - 1]}; return _focusedIntent; }
        _focusedIntent = null; return null;
    }
    function renderCatalogCard(item) { return NpcShopSecondaryPages.renderCatalogCard(intentCardPorts(), item); }
    function syncCatalogIntentCard(item, node) { NpcShopSecondaryPages.syncCatalogIntentCard(intentCardPorts(), item, node); }
    function syncOwnedIntentCard(viewId, slot, node) { NpcShopSecondaryPages.syncOwnedIntentCard(intentCardPorts(), viewId, slot, node); }
    function syncAllIntentCards() { NpcShopSecondaryPages.syncAllIntentCards(intentCardPorts()); }

    var _cardClick = null, _draftRevision = 0, _keepCartOnRefresh = false;

    // The first mouse click paints a candidate only. Browser click counts, not a timeout,
    // disambiguate it. A different action accepts the single click before reading the draft.
    function selectCard(event, kind, key, addition) {
        var focus = {kind:kind, key:key};
        if (event && event.detail === 1) {
            var view = cartDraft();
            var side = kind === 'purchase' ? 'purchases' : 'sales';
            if (addition) {
                view[side] = Object.assign({}, view[side]);
                view[side][key] = addition;
            }
            _cardClick = {node:event.currentTarget, view:view, focus:focus, addition:addition};
        } else {
            acceptCard(focus, addition);
        }
        syncAllIntentCards(); refreshControls();
    }
    function acceptCard(focus, addition) {
        if (addition) {
            var map = focus.kind === 'purchase' ? _purchaseIntents : _saleIntents;
            map[focus.key] = addition;
            _draftRevision++;
        }
        _focusedIntent = focus;
        cue(addition ? 'activate' : 'select');
    }
    function resolveCardClick(event) {
        var pick = _cardClick;
        if (!pick) return;
        var sameCard = pick.node.contains(event.target) && !event.target.closest('button,input,select,textarea');
        if (event.type === 'pointerdown' && event.button === 0 && sameCard) return;
        _cardClick = null;
        if (event.type === 'click' && sameCard && event.detail >= 2) {
            syncAllIntentCards();
        } else {
            acceptCard(pick.focus, pick.addition);
        }
        refreshControls();
    }
    function togglePurchase(item, event) {
        if (event && event.detail >= 2) return;
        if (_materialNavigation.isReturning() || _busy || _previewBusy || _owner.needsReconcile || !item || item.locked) return;
        var maximum = Number(item.maxQuantity);
        if (isFinite(maximum) && maximum <= 0) { toast((item.itemKind === 'intelligence' || item.majorType === '情报') ? '该情报已达持有上限。' : '该商品已达持有上限。', 'warning', {silent:true}); cue('illegal'); return; }
        var key = String(item.catalogIndex), cap = isFinite(maximum) && maximum >= 1 ? Math.floor(maximum) : 1;
        if (_purchaseIntents[key]) { selectCard(event, 'purchase', key); return; }
        if (!NpcShopRuntime.canAddIntent(_purchaseIntents, key, NpcShopRuntime.MAX_PURCHASE_LINES)) {
            toast('本单最多购买 ' + NpcShopRuntime.MAX_PURCHASE_LINES + ' 种商品，请先移除一种。', 'warning');
            return;
        }
        selectCard(event, 'purchase', key, {catalogIndex:Number(item.catalogIndex), quantity:1, maxQuantity:cap, item:item});
    }
    function removeIntentOnMain(kind, identity) {
        if (_materialNavigation.isReturning() || _busy || _previewBusy || _owner.needsReconcile) return;
        var map = kind === 'purchase' ? _purchaseIntents : _saleIntents;
        if (!map[identity]) return;
        delete map[identity]; _draftRevision++;
        ensureValidFocus();
        syncAllIntentCards(); refreshControls(); cue('back');
    }
    function clearAllIntents() {
        if (_materialNavigation.isReturning() || _busy || _previewBusy || _owner.needsReconcile || !selectionCount()) return;
        _purchaseIntents = {}; _saleIntents = {}; _focusedIntent = null; _draftRevision++;
        syncAllIntentCards(); refreshControls(); cue('back');
    }
    function toggleSaleScope(key) {
        if (_materialNavigation.isReturning() || _busy || _previewBusy || _owner.needsReconcile
                || inventoryWriteUnavailable() || _shell.hasModal()) return;
        var line = _saleIntents[key];
        if (!NpcShopRuntime.canChangeSaleScope(line)) return;
        if (line.scope === 'slot') { applyBulkSale(line); return; }
        if (line.originLost) { removeIntentOnMain('sale', key); return; }
        if (!NpcShopRuntime.selectSingleSale(line)) return;
        _draftRevision++;
        syncAllIntentCards(); refreshControls(); cue('activate');
    }

    function quickBulkSale(slot) { applyBulkSale(slot); }
    function applyBulkSale(slot) {
        var sales = _saleIntents;
        var revision = _draftRevision, owner = _owner.panelInstanceId, epoch = _previewEpoch;
        function eligible() {
            return owner === _owner.panelInstanceId && epoch === _previewEpoch && revision === _draftRevision
                && !_materialNavigation.isReturning() && !_busy && !_previewBusy && !_owner.needsReconcile
                && !inventoryWriteUnavailable();
        }
        if (!eligible() || !slot || !slot.item) return;
        function apply(snapshot) {
            if (!eligible()) return;
            if (!snapshot) { toast('无法读取完整背包，请重新同步。', 'warning'); return; }
            var result = NpcShopRuntime.withBulkSale(sales, slot, snapshot.slots);
            if (result.error) { toast(result.error, 'warning'); return; }
            _saleIntents = result.sales;
            var addedKey = Object.keys(_saleIntents).find(function(k) { return _saleIntents[k].scope === 'same_name' && _saleIntents[k].item && _saleIntents[k].item.name === slot.item.name; });
            if (addedKey) focusIntent('sale', addedKey); else ensureValidFocus();
            _draftRevision++; syncAllIntentCards(); refreshControls();
            showGuideOnce('bulk_sale', '同名全售会扫描整个背包，并自动保护强化、进阶和带插件的装备。');
            cue('activate');
        }
        var view = getView('bag');
        if (NpcShopSecondaryPages.fullBag([view])) apply(view);
        else requestInventory('snapshot', {v:1, requests:[{containerId:'背包', offset:0, limit:50, filterKey:'all'}]},
            function(res) { apply(res && res.success && NpcShopSecondaryPages.fullBag(res.snapshots)); });
    }

    function saleIdentity(viewId, slot) {
        return viewId === 'bag' ? 'bag:' + Number(slot.physicalSlot) : 'material:' + String(slot.collectionKey);
    }

    function toggleSale(viewId, slot, event) {
        if (event && event.detail >= 2) return;
        if (_materialNavigation.isReturning() || _busy || _previewBusy || _owner.needsReconcile
                || !_inventoryState.ready || _inventoryState.busyOwner
                || _inventoryState.refreshRequired || !slot || !slot.occupied || viewId === 'intelligence') return;
        var identity = saleIdentity(viewId, slot);
        if (_saleIntents[identity]) { selectCard(event, 'sale', identity); return; }
        if (viewId === 'bag' && NpcShopRuntime.includedInBulkSale(_saleIntents, slot)) {
            toast('此格已包含在同名全售中。请先选中标有“全售”的装备，在底栏切换或取消。'); return;
        }
        if (!NpcShopRuntime.canAddIntent(_saleIntents, identity, NpcShopRuntime.MAX_SALE_INTENTS)) {
            toast('本单最多出售 ' + NpcShopRuntime.MAX_SALE_INTENTS + ' 组，请先移除一组。', 'warning'); return;
        }
        var max = Math.max(1, Math.floor(Number(slot.item && slot.item.quantity) || 1));
        selectCard(event, 'sale', identity, {
            identity:identity, quantity:max, maxQuantity:max, scope:'slot', item:slot.item || {},
            source:viewId === 'bag'
                ? {containerId:'背包', slot:Number(slot.physicalSlot), expectedLease:String(slot.slotLease)}
                : {viewId:'material', key:String(slot.collectionKey), expectedLease:String(slot.slotLease)}
        });
    }

    function renderCatalog(renderOptions) {
        if (!_catalogRenderer) return;
        var catalog = _state && _state.catalog ? _state.catalog : [];
        var filtered = _catalogView.search.filter(catalog, _catalogRenderer);
        _catalogRenderer.render(filtered, renderOptions);
        if (_catalogView) _catalogView.chrome.setMeta(_state ? filtered.length + ' / ' + catalog.length + ' 件商品' : '同步中');
        if (!_catalogView.search.excludesTarget(catalog)) _materialNavigation.applyPresentation();
        if (_keeper) _keeper.warmIcons(function() { if (_catalogRenderer && _state) { renderCatalog({forceItemRender:true}); renderOwnedViews(); refreshControls(); } });
    }

    function renderOwnedViews() {
        for (var key in _rightViews) {
            var view = _rightViews[key]; if (!view) continue;
            var data = getView(key); var occupied = data && data.slots ? data.slots.filter(function(slot) { return slot.occupied; }).length : 0;
            var total = data && data.filterItemCount != null ? Number(data.filterItemCount) : occupied;
            var meta = _state ? (occupied === total ? occupied : occupied + ' / ' + total) + ' 项' : '同步中';
            if (view.ownedInventoryPane) view.ownedInventoryPane.update(data, {meta:meta});
            else { view.render(); view.chrome.setMeta(meta); }
        }
    }
    function cartDraft() { return {purchases:_purchaseIntents, sales:_saleIntents}; }
    function selectionPayload(draft) { return NpcShopSecondaryPages.selectionPayload(_shopId, draft || cartDraft()); }
    function selectionCount(draft) { draft = draft || cartDraft(); return Object.keys(draft.purchases).length + Object.keys(draft.sales).length; }
    function inventoryWriteUnavailable() { return !_inventoryState.ready || !!_inventoryState.busyOwner || !!_inventoryState.refreshRequired; }
    function resetPreviewCycle() {
        _cardClick = null; _previewEpoch++; _previewBusy = false; _pendingDirectQuote = null;
        _purchaseBounds = null;
    }
    function handlePreviewError(response, shortcut) {
        var error = String(response && response.error || 'invalid_response');
        if ((response && response.requiresReconcile) || error === 'reconcile_required') {
            _owner.enterNeedsReconcile(); refreshControls(); refreshSnapshot(shortcut === true); return;
        }
        if (['stale_state','shop_not_found','item_not_found','locked','invalid_price','invalid_quantity',
                'insufficient_quantity','nothing_to_sell','sell_forbidden'].indexOf(error) >= 0) {
            handleError(response); refreshSnapshot(shortcut === true); return;
        }
        handleError(response);
    }
    function setIntentQuantity(kind, identity, quantity, reason) {
        var line = (kind === 'purchase' ? _purchaseIntents : _saleIntents)[identity];
        if (_materialNavigation.isReturning() || !line || _busy || _previewBusy || _spaceBusy
                || _owner.needsReconcile || inventoryWriteUnavailable()) return;
        if (!NpcShopRuntime.canEditLiveQuantity(kind, line)) return;
        if (!NpcShopRuntime.setDraftQuantity(kind, line, quantity, reason || 'live')) return;
        var bounds = reason === 'maximum' && currentPurchaseBounds();
        _draftRevision++;
        // Peers changed budget. Only the edited line still has exactly the same peers.
        if (bounds) _purchaseBounds = {epoch:_previewEpoch, revision:_draftRevision, rows:{[identity]:bounds[identity]}};
        if (kind === 'purchase') syncCatalogIntentCard(line.item);
        else syncAllIntentCards();
        refreshControls();
    }
    function openHelpPage() {
        if (_materialNavigation.isReturning() || _busy || _inventoryState.busyOwner) return;
        if (!_helpPresenter) createHelpPage();
        _helpPresenter.open('← 返回商店');
        _shell.getRoot().classList.add('npcshop-helping');
        refreshControls();
    }

    function closeHelpPage() {
        if (_helpPresenter) _helpPresenter.close('return');
        if (_shell) _shell.getRoot().classList.remove('npcshop-helping');
        refreshControls();
        if (_helpButton) _helpButton.focus();
    }

    function createHelpPage() {
        _helpPresenter = new NpcShopSecondaryPages.HelpPresenter({
            document:document, components:WorkbenchComponents, host:_shell.getRoot(),
            onBack:closeHelpPage, onClose:requestPanelCloseFromSecondary
        });
    }

    function showGuideOnce(topic, message) { return NpcShopSecondaryPages.showGuideOnce(topic, message, toast); }
    function openSpaceOrganizer() {
        if (_materialNavigation.isReturning() || _busy || _previewBusy || _owner.needsReconcile) return;
        resetPreviewCycle();
        if (!_spacePresenter) createSpaceOrganizer();
        _spacePresenter.open('← 返回商店');
        _spaceBusy = true; _spaceMutated = false; refreshControls();
        if (_inventoryState.opened && _inventoryState.ready && !_inventoryState.refreshRequired) {
            _spaceBusy = false; renderSpaceOrganizer(); refreshControls();
        } else refreshInventory(function(result) {
            _spaceBusy = false; renderSpaceOrganizer(); refreshControls();
            if (!result.success) toast('库存同步失败，暂时无法整理空间。', 'warning', {code:result && result.error, domain:'inventory'});
        });
    }

    function createSpaceOrganizer() {
        _spacePresenter = new NpcShopSecondaryPages.SpaceOrganizerPresenter({
            document:document, components:WorkbenchComponents, inventoryUI:InventoryUI, workbench:Workbench,
            densityController:_densityController, host:_shell.getRoot(),
            getWindow:function(c) { return _inventoryCoordinator.getWindow(c); },
            getRequest:function(c) { return _inventoryCoordinator.getRequest(c); },
            setWindow:function(c, o, l, cb) { return _inventoryCoordinator.setWindow(c, o, l, cb); },
            autoTransfer:function(source, target, done) { return _inventoryCoordinator.autoTransfer(source, target, done); },
            onBack:function() { closeSpaceOrganizer(); return false; }, onClose:requestPanelCloseFromSecondary,
            onPageResult:function(r) { if (!r.success) toast('战备箱翻页失败。', 'warning', {code:r && r.error, domain:'inventory'}); },
            onTransferResult:function(r) {
                if (r && r.success) _spaceMutated = true; else toast(errorMessage(r && r.error), 'error', {code:r && r.error, domain:'npcshop'});
                refreshControls();
            },
            tooltip:_tooltipScope || PanelTooltip, tooltipCache:_tooltipCache,
            renderTooltipBasic:buildTooltipBasic, renderTooltipRich:buildTooltipRich,
            requestTooltip:request, iconHtml:iconHtml, toast:toast
        });
    }

    function renderSpaceOrganizer() {
        if (_spacePresenter) _spacePresenter.render(Object.assign({}, _inventoryState, {spaceBusy:_spaceBusy}));
    }

    function closeSpaceOrganizer() {
        if (!_spacePresenter || !_spacePresenter.isActive() || _inventoryState.busyOwner) return;
        _spaceBusy = true; renderSpaceOrganizer(); refreshControls();
        var inventoryCallId = requestInventory('snapshot', {
            v:1,
            requests:[{containerId:'背包', offset:0, limit:50, filterKey:'all'}]
        }, function(inventoryResponse) {
            var fullBag = inventoryResponse && inventoryResponse.success && NpcShopSecondaryPages.fullBag(inventoryResponse.snapshots);
            if (!fullBag) {
                _spaceBusy = false; renderSpaceOrganizer(); refreshControls();
                toast('完整背包同步失败，暂时无法返回商店。', 'warning');
                return;
            }
            var snapshotIntent = _owner.captureSnapshot();
            request('snapshot', {shopId:_shopId}, function(response) {
                _spaceBusy = false;
                if (!_owner.isCurrentSnapshot(snapshotIntent)) { renderSpaceOrganizer(); refreshControls(); return; }
                if (!response.success) { handleWriteError(response); return; }
                rebindSaleIntentsFromViews({
                    bag:fullBag,
                    material:response.views && response.views.material
                });
                _spacePresenter.close('return');
                applyState(response); syncAllIntentCards();
                if (_spaceMutated) toast('背包与战备箱已整理。');
            });
        });
        if (!inventoryCallId) {
            _spaceBusy = false; renderSpaceOrganizer(); refreshControls();
            toast('完整背包同步失败，暂时无法返回商店。', 'warning');
        }
    }

    function rebindSaleIntentsFromViews(views) {
        var result = NpcShopSecondaryPages.rebindSaleIntents(_saleIntents, views, NpcShopRuntime.isPlainProjectedItem);
        _saleIntents = result.next;
        if (result.changed) { _cardClick = null; _draftRevision++; }
        ensureValidFocus();
        if (result.dropped) toast('有 ' + result.dropped + ' 项待售物品已变化，已从清单移除。');
    }

    function currentPurchaseBounds() {
        return _purchaseBounds && _purchaseBounds.epoch === _previewEpoch
            && _purchaseBounds.revision === _draftRevision && !(_cardClick && _cardClick.addition)
            ? _purchaseBounds.rows : null;
    }
    function usePurchaseMaximum(key) {
        var item = _purchaseIntents[key];
        if (!item || !NpcShopRuntime.canEditLiveQuantity('purchase', item) || _shell.hasModal()
                || _busy || _previewBusy || _spaceBusy || _materialNavigation.isReturning()
                || _owner.needsReconcile || inventoryWriteUnavailable()) return;
        function fill() {
            var focus = getFocusedIntent(), rows = currentPurchaseBounds(), bound = rows && rows[key];
            if (!focus || focus.kind !== 'purchase' || focus.key !== key || item !== _purchaseIntents[key]) return;
            if (!bound) { handlePreviewError({error:'invalid_response'}); return; }
            if (!bound.quantity) {
                toast('当前可用 0 件。' + errorMessage(bound.reason)
                    + (bound.reason === 'inventory_full' ? '可从顶栏整理背包。' : '请调整清单。'), 'warning');
                return;
            }
            if (item.quantity === bound.quantity) return;
            setIntentQuantity('purchase', key, bound.quantity, 'maximum');
        }
        var known = currentPurchaseBounds();
        if (known && known[key]) fill();
        else requestTradePreview(selectionPayload(), null, fill);
    }
    // Both intents share one in-flight request and one owner. Only the checkout callback can commit.
    function requestTradePreview(payload, shortcutIntent, onReady) {
        if (_materialNavigation.isReturning() || _busy || _previewBusy || _spaceBusy
                || _owner.needsReconcile || inventoryWriteUnavailable()) return;
        var sizeError = NpcShopRuntime.tradeRequestError(payload);
        if (sizeError) { toast(sizeError, 'warning'); cue('rejected'); return; }
        var epoch = ++_previewEpoch, draftRev = _draftRevision, owner = _owner.panelInstanceId;
        _pendingDirectQuote = null;
        _purchaseBounds = null;
        _previewBusy = true; refreshControls();
        function receive(preview) {
            if (epoch !== _previewEpoch || owner !== _owner.panelInstanceId || !_previewBusy) return;
            _previewBusy = false;
            if (draftRev !== _draftRevision) { refreshControls(); return; }
            if (!preview || !preview.success) {
                refreshControls(); handlePreviewError(preview || {}, !!shortcutIntent); return;
            }
            if (!shortcutIntent && payload.purchases.length) {
                _purchaseBounds = {epoch:epoch, revision:draftRev,
                    rows:NpcShopRuntime.purchaseBounds(preview, _purchaseIntents, _saleIntents)};
            }
            refreshControls();
            onReady(preview, epoch, draftRev);
        }
        if (!request('tradePreview', payload, receive)) receive({success:false,error:'disconnected'});
    }
    function executeDirectTrade(payload, clearIntents, shortcutIntent) {
        var expectedQuote = NpcShopSecondaryPages.captureDirectQuote(payload, _purchaseIntents, _saleIntents, shortcutIntent, _state);
        requestTradePreview(payload, shortcutIntent, function(preview, epoch, draftRev) {
            var drift = NpcShopSecondaryPages.describeQuoteDrift(expectedQuote, preview, {
                allowUnknownSalePrice:!_tradeProtection.sale
            });
            if (!preview.canCommit) {
                var blk = String(preview.blockingError || 'invalid_payload');
                toast(blk === 'inventory_full' ? '背包空间不足，请先点击顶栏“整理背包”腾出空位。' : errorMessage(blk), 'warning', {code:blk, domain:'npcshop'});
                cue('rejected');
                return;
            }
            if (typeof preview.tradeToken !== 'string' || !preview.tradeToken
                    || preview.purchaseLines.length !== expectedQuote.purchaseCount
                    || preview.saleLines.length !== expectedQuote.saleCount) {
                handlePreviewError({error:'invalid_response'}, !!shortcutIntent); return;
            }
            var quote = {preview:preview, draftRev:draftRev, epoch:epoch, clearIntents:clearIntents,
                shortcutIntent:shortcutIntent, confirmationLabel:expectedQuote.purchaseCount
                    ? (expectedQuote.saleCount ? '确认交易' : '确认购买') : '确认出售'};
            if (!drift) { commitDirectQuote(quote); return; }
            if (shortcutIntent) {
                // An independent shortcut may have an empty or completely unrelated cart.
                var line = (preview.purchaseLines[0] || preview.saleLines[0]);
                PanelTooltip.hide();
                _shell.openModal({
                    kind:'npcshop-shortcut-confirm', kicker:'快捷交易', title:quote.confirmationLabel,
                    message:'「' + (line.displayName || '物品') + '」×' + line.quantity
                        + '，核定金额 $' + Number(line.total).toLocaleString(),
                    detail:drift,
                    actions:[
                        {id:'cancel', label:'取消', audioCue:'back'},
                        {id:'confirm', label:quote.confirmationLabel, primary:true, audioCue:'activate',
                            onSelect:function() { commitDirectQuote(quote); }}
                    ]
                });
            } else {
                _pendingDirectQuote = quote;
                refreshControls();
                toast(drift, 'warning');
            }
            cue('rejected');
        });
    }
    function commitDirectQuote(pending) {
        if (pending.epoch !== _previewEpoch || pending.draftRev !== _draftRevision
                || _materialNavigation.isReturning() || _busy || _previewBusy
                || _owner.needsReconcile || inventoryWriteUnavailable()) return;
        // Consume locally before dispatch. Late callbacks and repeated confirmations are inert.
        resetPreviewCycle();
        write('tradeCommit', {shopId:_shopId, expectedTradeToken:pending.preview.tradeToken}, function(response) {
            if (!response.success) { handleWriteError(response, !!pending.shortcutIntent, true); cue('rejected'); return; }
            var trade = response.trade || {};
            if (pending.clearIntents && pending.draftRev === _draftRevision) {
                _purchaseIntents = {}; _saleIntents = {}; _focusedIntent = null; _draftRevision++;
            }
            applyState(response); refreshInventory();
            toast('交易完成：购买 $' + Number(trade.buyTotal || 0).toLocaleString() + '，出售 $' + Number(trade.sellTotal || 0).toLocaleString(), 'success', {silent:true});
            cue('success');
        });
    }
    function confirmPurchase(payload) {
        var names = payload.purchases.map(function(line) {
            var intent = _purchaseIntents[String(line.catalogIndex)] || {};
            var item = intent.item || {};
            return '「' + String(item.displayName || item.title || '商品') + '」×'
                + Math.max(1, Math.floor(Number(line.quantity) || 1));
        });
        var draftRev = _draftRevision, epoch = _previewEpoch, owner = _owner.panelInstanceId;
        _shell.openModal({
            kind:'npcshop-purchase-confirm', kicker:'购买保护', title:'确认购买',
            message:'是否要购买 ' + names.join('、') + '？',
            detail:'确认后将按游戏核定的最新价格、余额和背包容量结算。',
            actions:[
                {id:'cancel', label:'取消', audioCue:'back'},
                {id:'confirm', label:'确认购买', primary:true, audioCue:'activate', onSelect:function() {
                    if (draftRev !== _draftRevision || epoch !== _previewEpoch || owner !== _owner.panelInstanceId) return;
                    executeDirectTrade(payload, true);
                }}
            ]
        });
    }
    function quickDirectTrade(event) {
        if ((event && event.detail > 1) || _busy || _previewBusy || _shell.hasModal()) return;
        PanelTooltip.hide();
        if (_pendingDirectQuote) { commitDirectQuote(_pendingDirectQuote); return; }
        if (!selectionCount()) return;
        var payload = selectionPayload();
        if (_tradeProtection.purchase && payload.purchases.length) { confirmPurchase(payload); return; }
        executeDirectTrade(payload, true);
    }
    function quickSingleTrade(kind, target, fromDblClick) {
        if (fromDblClick && _cardClick) {
            _cardClick = null;
            syncAllIntentCards(); refreshControls();
        }
        if (_materialNavigation.isReturning() || _busy || _previewBusy || _owner.needsReconcile || inventoryWriteUnavailable()
                || _shell.hasModal()) return;
        if (_tradeProtection[kind]) {
            toast((kind === 'purchase' ? '购买' : '出售') + '保护已开启，请单击加入清单后使用“完成交易”。', 'warning');
            cue('rejected');
            return;
        }
        var key = kind === 'purchase' ? String(target && target.catalogIndex) : saleIdentity(target && target.viewId, target && target.slot);
        var shortcut = NpcShopSecondaryPages.buildSingleTrade(_shopId, kind, target, key);
        if (shortcut) executeDirectTrade(shortcut.payload, false, shortcut);
    }

    function bindCatalogCard(node, item) {
        var tooltipBinder = _tooltipScope || PanelTooltip;
        tooltipBinder.bindAsyncHover(node, {
            cache: _tooltipCache,
            key: 'catalog:' + item.itemName,
            item: item,
            renderBasic: buildTooltipBasic,
            renderRich: buildTooltipRich,
            fetch: function(item, callback) {
                request('tooltip', {itemName: item.itemName}, callback);
            }
        });
        function blockReturnNavigationMutation(event) {
            _materialNavigation.consumeMutation(event);
        }
        node.addEventListener('click', blockReturnNavigationMutation, true);
        node.addEventListener('keydown', blockReturnNavigationMutation, true);
        NpcShopSecondaryPages.bindCatalogActivation({
            workbench:Workbench, node:node, item:item, toast:toast,
            selected:!!_purchaseIntents[String(item.catalogIndex)],
            onActivate:function(event) { togglePurchase(item, event); },
            onRemove:function(entry) { removeIntentOnMain('purchase', String(entry.catalogIndex)); },
            onQuickTrade:function(entry, dbl) { quickSingleTrade('purchase', entry, dbl); }
        });
    }
    function bindOwnedTooltip(node, viewId, slot) {
        var tooltipBinder = _tooltipScope || PanelTooltip;
        NpcShopSecondaryPages.bindOwnedTooltip({
            node:node, viewId:viewId, slot:slot, tooltip:tooltipBinder, cache:_tooltipCache,
            renderBasic:buildTooltipBasic, renderRich:buildTooltipRich, request:request
        });
    }
    function buildTooltipBasic(item) { return NpcShopSecondaryPages.tooltipBasic(item, escapeHtml, Workbench); }
    function buildTooltipRich(item, rich) { return NpcShopSecondaryPages.tooltipRich(item, rich, PanelTooltip, Workbench); }

    function switchRightView(viewId) {
        if (!_rightViews[viewId]) viewId = 'bag';
        // 视图/页签切换：仅真实切换时播音（初始化与重复点击当前页签静默）
        if (viewId !== _activeRight) cue('select');
        _activeRight = viewId;
        _shell.moveView('R', _rightViews[viewId]);
        var labels = {bag:'背包',material:'材料',intelligence:'情报'};
        _shell.setSlotLabel('R', labels[viewId] || '背包');
        if (_viewChoiceGroup) _viewChoiceGroup.update({value:viewId});
        else for (var key in _viewButtons) _viewButtons[key].classList.toggle('active', key === viewId);
    }

    function onOpen(el, initData) {
        initData = initData || {};
        var parsedInit = NpcShopRuntime.parseInitData(initData);
        if (!parsedInit) return false;
        _materialNavigation.configure(parsedInit, initData);
        disposeSharedComponents();
        if (_tooltipScope) _tooltipScope.dispose();
        _tooltipScope = typeof PanelTooltip !== 'undefined' && PanelTooltip.createScope
            ? PanelTooltip.createScope('npcshop', {profile:'dense-inspect'}) : null;
        _shopId = typeof initData.shopId === 'string' ? initData.shopId : '';
        _state = null; _busy = false; _purchaseIntents = {}; _saleIntents = {}; _focusedIntent = null;
        _spaceBusy = false; _spaceMutated = false; _helpButton = null;
        resetPreviewCycle();
        _activeRight = 'bag'; _tooltipCache = {};
        buildDOM(); if (_scaleHandle) _scaleHandle.detach();
        _scaleHandle = typeof PanelScale !== 'undefined' ? PanelScale.attach(_shellEl, 1024, 576) : null;
        if (!_inventoryAdapter.resetSession()) return false;
        if (!_owner.open(initData.panelInstanceId)) return false;
        refreshSnapshot();
    }

    function refreshSnapshot(keepCart) {
        if (keepCart === true) _keepCartOnRefresh = true;
        if (_materialNavigation.isReturning() || !_shopId || _busy) return false;
        _materialNavigation.beginSnapshot();
        refreshInventory();
        _shell.setStatus('同步中', 'loading'); var snapshotIntent = _owner.captureSnapshot();
        return !!request('snapshot', {shopId:_shopId}, function(response, entry) {
            if (!_owner.isCurrentSnapshot(snapshotIntent)) {
                emitDiagnostic(NpcShopRuntime.createSnapshotDiagnostic(
                    'snapshot_stale', response, entry, _owner.panelInstanceId));
                return;
            }
            if (response.success) {
                _owner.acceptAuthorityState();
                if (!_keepCartOnRefresh) { _purchaseIntents = {}; _saleIntents = {}; _focusedIntent = null; }
                _keepCartOnRefresh = false;
                resetPreviewCycle(); applyState(response);
                emitDiagnostic(NpcShopRuntime.createSnapshotDiagnostic(
                    'snapshot_adopted', response, entry, _owner.panelInstanceId));
            }
            else {
                emitDiagnostic(NpcShopRuntime.createSnapshotDiagnostic(
                    'snapshot_rejected', response, entry, _owner.panelInstanceId));
                _owner.enterNeedsReconcile();
                _materialNavigation.rejectSnapshot();
                handleError(response); refreshControls();
            }
        });
    }

    function applyState(response) {
        _state = response; _busy = false; _owner.acceptAuthorityState();
        if (response.views && response.views.material) rebindSaleIntentsFromViews({material:response.views.material});
        _materialNavigation.acceptSnapshot();
        _materialNavigation.prepareState(response);
        var title = response.layout && response.layout.title ? response.layout.title : _shopId;
        _shell.setTitle(title, (_keeper && _keeper.faction ? _keeper.faction + ' · ' : '') + 'NPC 物品商店'); _shell.setMetric('money', '金币', Number(response.balance || 0).toLocaleString());
        renderCatalog(); renderOwnedViews(); refreshControls();
    }

    function request(cmd, payload, callback) { payload = payload || {}; payload.v = 1; return _mux.request(cmd, payload, callback); }
    function requestInventory(cmd, payload, callback) { return _inventoryMux.request(cmd, payload || {}, callback); }
    function refreshInventory(callback) { return _inventoryAdapter.refresh(callback); }
    function write(cmd, payload, callback) {
        if (_materialNavigation.isReturning() || _busy || _owner.needsReconcile
                || inventoryWriteUnavailable()) {
            toast(_owner.needsReconcile || _inventoryState.refreshRequired || !_inventoryState.ready
                ? '请先重新同步商店状态。' : '正在处理上一项交易。', 'warning');
            return false; }
        _busy = true; refreshControls();
        return !!request(cmd, payload, function(response) { _busy = false; refreshControls(); callback(response); });
    }
    function handleWriteError(response, shortcut, silentToast) {
        var error = response && response.error;
        if ((response && response.requiresReconcile) || error === 'timeout' || error === 'client_timeout'
                || error === 'reconcile_required' || error === 'malformed_response') {
            _owner.enterNeedsReconcile(); refreshControls(); refreshSnapshot(shortcut === true); return;
        }
        if (error === 'stale_state') { toast('物品状态已经变化，正在重新同步。', 'warning', silentToast ? {silent:true, code:error, domain:'npcshop'} : {code:error, domain:'npcshop'}); refreshSnapshot(shortcut === true); return; }
        handleError(response, silentToast ? {silent:true} : null);
    }
    function handleError(response, opts) { var code = response && response.error; toast(NpcShopSecondaryPages.errorMessage(code), 'error', opts && opts.silent ? {code:code, domain:'npcshop', silent:true} : {code:code, domain:'npcshop'}); }
    function refreshControls() {
        if (!_shell) return;
        if (_pendingDirectQuote && (_pendingDirectQuote.epoch !== _previewEpoch
                || _pendingDirectQuote.draftRev !== _draftRevision)) _pendingDirectQuote = null;
        var returning = _materialNavigation.isReturning();
        var needsInventoryRetry = !!_inventoryState.refreshRequired;
        if (returning) _shell.setStatus('正在返回材料档案', 'loading');
        else if (_owner.needsReconcile) _shell.setStatus('需要重新同步', 'error');
        else if (needsInventoryRetry) _shell.setStatus('库存需要重新同步', 'error');
        else if (_busy || _previewBusy || _spaceBusy || _inventoryState.busyOwner) _shell.setStatus('交易核算中', 'loading');
        else if (_state) _shell.setStatus('', 'idle'); else _shell.setStatus('同步中', 'loading');
        if (_retryButton) {
            _retryButton.style.display = _owner.needsReconcile || needsInventoryRetry ? '' : 'none';
            _retryButton.disabled = returning;
        }
        if (_organizeHeaderBtn) _organizeHeaderBtn.disabled = returning || !_state || _busy || _previewBusy || _spaceBusy || _owner.needsReconcile;
        var draftBlocked = returning || _busy || _previewBusy || _owner.needsReconcile;
        var visible = visibleDraft();
        var quote = _cardClick && _cardClick.addition ? null : _pendingDirectQuote;
        if (_liveTradeBar) _liveTradeBar.update({
            purchases:visible.purchases, sales:visible.sales,
            focused:getFocusedIntent(),
            balance:_state && _state.balance,
            buyRatePermille:_state && _state.buyRatePermille,
            disabled:draftBlocked || inventoryWriteUnavailable(),
            preview:quote && quote.preview, purchaseBounds:currentPurchaseBounds(), previewBusy:_previewBusy,
            pendingConfirmation:!!quote,
            confirmationLabel:quote && quote.confirmationLabel,
            purchaseProtection:_tradeProtection.purchase, saleProtection:_tradeProtection.sale
        });
        var rmBtns = _shell.getRoot().querySelectorAll('.npcshop-intent-remove');
        for (var rm = 0; rm < rmBtns.length; rm++) rmBtns[rm].disabled = draftBlocked;
        if (_helpButton) _helpButton.disabled = returning || _busy || !!_inventoryState.busyOwner;
        if (_bagFilterControl) _bagFilterControl.setDisabled(returning || !!_inventoryState.refreshRequired || !!_inventoryState.busyOwner);
        if (_viewChoiceGroup) _viewChoiceGroup.update({disabled:returning || _busy});
        else for (var key in _viewButtons) _viewButtons[key].disabled = returning || _busy;
        for (var paneKey in _ownedPanes) _ownedPanes[paneKey].setInteraction(ownedInteraction(paneKey));
        if (_categoryNavigator) _categoryNavigator.setDisabled(returning);
        if (_catalogView) _catalogView.search.setDisabled(returning);
        if (_layoutToggle) {
            var layoutButtons = _layoutToggle.querySelectorAll('button');
            for (var layoutIndex = 0; layoutIndex < layoutButtons.length; layoutIndex++) {
                layoutButtons[layoutIndex].disabled = returning;
            }
        }
        _materialNavigation.syncControls(_catalogRenderer && _catalogRenderer.root);
    }

    function returnNavigationBlocked() {
        return !_materialNavigation.hasTarget() || !_state
            || _busy || _previewBusy || _spaceBusy || !!_inventoryState.busyOwner
            || !_inventoryState.ready || !!_inventoryState.refreshRequired
            || _owner.needsReconcile
            || !!(_helpPresenter && _helpPresenter.isActive())
            || !!(_spacePresenter && _spacePresenter.isActive())
            || !!(_shell && _shell.hasModal && _shell.hasModal());
    }

    function cleanup() {
        _keepCartOnRefresh = false;
        _materialNavigation.cleanup();
        if (_scaleHandle) { _scaleHandle.detach(); _scaleHandle = null; }
        _inventoryAdapter.close(); _owner.close(); if (_keeper) { _keeper.destroy(); _keeper = null; }
        if (_shell) _shell.closeModal();
        disposeSharedComponents();
        _busy = false; resetPreviewCycle(); _state = null;
        _purchaseIntents = {}; _saleIntents = {}; _focusedIntent = null; _draftRevision++;
        _helpButton = null;
        disposeFilterNavigators();
        if (_densityController) { _densityController.destroy(); _densityController = null; }
        _layoutToggle = null;
        if (_tooltipScope) { _tooltipScope.dispose(); _tooltipScope = null; }
    }
    function disposeFilterNavigators() {
        if (_catalogView) _catalogView.search.destroy();
        if (_categoryNavigator && typeof _categoryNavigator.destroy === 'function') _categoryNavigator.destroy();
        if (_bagFilterControl && typeof _bagFilterControl.destroy === 'function') _bagFilterControl.destroy();
        _categoryNavigator = null;
        _categoryToolbar = null;
        _bagFilterControl = null;
    }
    function disposeSharedComponents() {
        if (_liveTradeBar) _liveTradeBar.destroy();
        if (_helpAction) _helpAction.destroy();
        if (_spacePresenter) _spacePresenter.destroy();
        if (_helpPresenter) _helpPresenter.destroy();
        if (_viewChoiceGroup) _viewChoiceGroup.destroy();
        for (var key in _ownedPanes) _ownedPanes[key].destroy();
        _liveTradeBar = null; _helpAction = null; _spacePresenter = null; _helpPresenter = null;
        _viewChoiceGroup = null; _ownedPanes = {};
    }
    function requestClose(reason) {
        reason = NpcShopRuntime.isCloseReason(reason) ? reason : 'button';
        if (_helpPresenter && _helpPresenter.isActive()) { closeHelpPage(); return true; }
        if (_spacePresenter && _spacePresenter.isActive()) {
            closeSpaceOrganizer(); return true;
        }
        if (_shell && _shell.hasModal()) { _shell.closeModal(reason); return true; }
        if (reason === 'escape' && NpcShopSecondaryPages.consumeMainEscape(_liveTradeBar, _catalogView.search)) return true;
        return commitPanelClose(reason);
    }
    // 面板级关闭的独立 commit 路径（契约 §5.5）：二级页 × 绕过层级检查直接关整个面板，
    // 不得复用 requestClose（会被 presenter/modal 检查拦截成只关二级页）。
    function commitPanelClose(reason) {
        if (_materialNavigation.isReturning()) {
            toast('正在返回材料档案，请稍候。', 'warning'); return false;
        }
        if (_busy) { toast('交易正在确认，请稍候。', 'warning'); return false; }
        var closeMessage = _owner.closeMessage(reason);
        if (!closeMessage || Bridge.send(closeMessage) === false) {
            toast('启动器连接不可用，NPC 商店保持打开。', 'error');
            return false;
        }
        return true;
    }
    function requestPanelCloseFromSecondary() {
        return commitPanelClose('button');
    }

    function getView(viewId) {
        if (viewId === 'bag') {
            var authoritative = _inventoryCoordinator.getWindow('背包');
            if (authoritative) return authoritative;
        }
        return _state && _state.views ? _state.views[viewId] : null;
    }
    function iconHtml(iconName, cls) {
        var html = typeof Icons !== 'undefined' && Icons.html ? Icons.html(iconName, cls || 'kshop-icon', ' onerror="this.style.display=\'none\'"') : '';
        return html || '<span class="kshop-icon-placeholder"></span>';
    }
    function escapeHtml(value) { return String(value == null ? '' : value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
    function toast(message, severity, opts) { if (typeof Toast !== 'undefined') Toast.add(message, severity, opts); }
    // 语义音效命令式入口（契约 §8）：仅本地可拒绝 / 权威结果路径使用，静态元素走 data-audio-cue
    function cue(name) {
        var A = window.BootstrapAudio;
        if (A && typeof A.cue === 'function') A.cue(name);
    }
    function errorMessage(error) { return NpcShopSecondaryPages.errorMessage(error); }
    return {debugState:function() {
        var navigation = _materialNavigation.debugState();
        var draft = visibleDraft(), focus = getFocusedIntent();
        return {shopId:_shopId, activeRight:_activeRight, busy:_busy, needsReconcile:_owner.needsReconcile,
            reconcileEpoch:_owner.reconcileEpoch, panelInstanceId:_owner.panelInstanceId,
            purchaseCount:Object.keys(draft.purchases).length, saleCount:Object.keys(draft.sales).length,
            tradeProtection:{purchase:_tradeProtection.purchase, sale:_tradeProtection.sale},
            focusedIntent:focus ? {kind:focus.kind, key:focus.key} : null,
            helping:!!(_helpPresenter && _helpPresenter.isActive()), organizingSpace:!!(_spacePresenter && _spacePresenter.isActive()),
            catalogNavigation:navigation.catalogNavigation,
            returnNavigation:navigation.returnNavigation,
            returnNavigationError:navigation.returnNavigationError,
            inventory:_inventoryCoordinator.debugState(),
            inventorySurface:_inventoryAdapter.getReceipt(),
            mux:_mux.debugState()};
    }};
})();
