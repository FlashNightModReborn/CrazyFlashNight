/** 合成工作台 — 左侧配方目录，右侧 Flash 权威预览与一次性提交。 */
var CraftingPanel = (function() {
    'use strict';
    var _shellEl, _shell, _catalogView, _detailView, _catalogRenderer, _detailPresenter;
    var _mode = 'recipes', _materials = null, _materialRequestSeq = 0;
    var _materialSnapshotIntentGeneration = 0, _materialSessionVersion = 0,
        _materialSnapshotId = '';
    var _category = '', _snapshot = null, _preview = null, _stalePreview = null, _previewCheckpoint = null, _selectedIndex = -1, _craftCount = 1;
    var _recipeDraftCounts = {};
    var _busy = false, _previewBusy = false, _planBusy = false, _queuedCommitIntent = null,
        _organizerBusy = false, _organizerMounted = false, _remoteBuyBusy = false,
        _dedicatedRemoteBuyModal = null;
    var _planFocusRecipeId = '', _planFocusAction = '', _planFeedback = null, _commitError = '';
    var _needsReconcile = false, _needsRefresh = false, _reconcileEpoch = 0, _generation = 0;
    var _previewFlight = null, _previewQueued = null, _checkpointRetryIntent = null;
    var _scaleHandle = null, _retryButton = null, _organizerButton = null, _craftableToggle = null, _tooltipCache = {};
    var _inspector = null, _tooltipScope = null;
    var _filterTree = null, _filterNavigator = null, _filterPath = [];
    var _craftableOnly = false, _useBattleBox = false;
    var _searchQuery = '', _searchInputEl = null, _searchClearEl = null, _boundSearchKeyDown = null;
    var _densityController = null, _helpAction = null, _densityToggle = null;
    var _returnCharacterBuildButton = null, _returnNavigationTimer = null;
    var _returnMaterialsButton = null, _materialRecipeReturn = null, _manualBarReturnMaterial = null;
    var _nestedReturnStack = [], _nestedReturnButton = null, _switchModeButton = null, _recipeReturnContext = null, _pendingShopReturn = null;
    var _panelInstanceId = '', _canReturnCharacterBuild = false;
    var _cookingActive = false, _chemistryActive = false, _communeActive = false,
        _bartendingActive = false, _armoryActive = false, _ironspearActive = false;
    var _recipeSnapshotGeneration = 0, _recipeSnapshotCallId = '',
        _recipeSnapshotIntent = null;
    var _materialShopNavigation = null, _materialShopNavigationTimer = null,
        _materialShopNavigationGeneration = 0, _materialShopNavigationSequence = 0;
    var _procurementNavigation = null, _procurementNavigationTimer = null,
        _procurementNavigationGeneration = 0, _procurementNavigationSequence = 0;
    var _nestedRecipeNavigation = null, _nestedRecipeNavigationGeneration = 0;
    var _config = (typeof window !== 'undefined' && window.__CRAFTING_CONFIG__) || {};
    var ORGANIZER_DEPS = [
        'modules/inventory-runtime.js',
        'modules/grade-presentation.js',
        'modules/inventory-ui.js',
        'modules/inventory-workbench-config.js',
        'modules/inventory-workbench-quick-transfer.js',
        'modules/inventory-workbench-owned-view.js',
        'modules/inventory-workbench-stash-source.js',
        'modules/inventory-workbench-storage-source.js',
        'modules/inventory-workbench-storage-controls.js',
        'modules/inventory-storage-workbench.js',
        'modules/crafting-inventory-organizer.js'
    ];
    var _mux = new CraftingRuntime.RequestMux({
        send:function(message) { return Bridge.send(message); },
        timeoutMs:_config.requestTimeoutMs,
        sessionNonce:_config.sessionNonce
    });
    Bridge.on('panel_resp', handleMaterialShopNavigationFailure);
    Bridge.on('panel_resp', handleProcurementShopNavigationFailure);

    Panels.register('crafting', {
        create:createDOM,
        onOpen:onOpen,
        onRebind:onRebind,
        onClose:cleanup,
        onRequestClose:requestClose,
        onForceClose:function() { cleanup(); toast('连接断开，工作台已关闭', 'error', {persistAfterClose:true}); }
    });

    function createDOM() {
        _shellEl = document.createElement('div');
        _shellEl.className = 'panel-scale-shell crafting-scale-shell';
        return _shellEl;
    }

    function buildDOM() {
        disposeFilterNavigator();
        if (_materials) { _materials.destroy(); _materials = null; }
        if (_densityController) { _densityController.destroy(); _densityController = null; }
        if (_helpAction) { _helpAction.destroy(); _helpAction = null; }
        if (_detailPresenter) { _detailPresenter.destroy(); _detailPresenter = null; }
        if (_shell) _shell.destroy();
        Workbench.clearElement(_shellEl);
        _shell = new Workbench.DualPaneShell({
            profile:_mode === 'materials' ? 'archive-reference' : 'catalog-decision',
            title:_mode === 'materials' ? '材料档案' : (_category || '合成工作台'),
            subtitle:'',
            status:'同步中',
            leftLabel:_mode === 'materials' ? '材料目录' : '配方目录',
            rightLabel:_mode === 'materials' ? '来源与用途' : '合成详情',
            flowLabel:_mode === 'materials' ? '检索' : '核算'
        });
        var root = _shell.getRoot();
        root.classList.add('crafting-panel');
        root.setAttribute('data-workbench-skin', 'crafting');
        root.setAttribute('data-crafting-view', _mode);
        // 品类换肤钩子：配方模式按品类着色；材料档案与品类无关，置空回落默认工作台色。
        root.setAttribute('data-crafting-category',
            _mode === 'materials' ? '' : (_category || ''));
        _shellEl.appendChild(root);
        if (_mode === 'materials') setMaterialsMetric('loading');

        _retryButton = document.createElement('button');
        _retryButton.type = 'button'; _retryButton.className = 'workbench-mode-btn warning';
        _retryButton.textContent = '重新核对'; _retryButton.addEventListener('click', reconcile);
        _shell.addHeaderAction(_retryButton);
        _organizerButton = null;
        if (_mode !== 'materials') {
            _organizerButton = document.createElement('button');
            _organizerButton.type = 'button'; _organizerButton.className = 'workbench-mode-btn crafting-organizer-btn';
            _organizerButton.textContent = '背包 / 战备箱';
            _organizerButton.setAttribute('aria-label', '切换到背包—战备箱整理；返回后会重新核算当前配方');
            _organizerButton.addEventListener('click', openOrganizer);
            _shell.addHeaderAction(_organizerButton);
        }
        _returnMaterialsButton = null;
        if (_mode === 'recipes' && _materialRecipeReturn) {
            _returnMaterialsButton = document.createElement('button');
            _returnMaterialsButton.type = 'button';
            _returnMaterialsButton.className =
                'workbench-mode-btn crafting-return-materials-btn';
            _returnMaterialsButton.textContent = '← 返回材料';
            _returnMaterialsButton.setAttribute(
                'aria-label', '返回材料档案并重新选中来源材料');
            _returnMaterialsButton.setAttribute('data-audio-cue', 'back');
            _returnMaterialsButton.addEventListener('click', returnToMaterials);
            _shell.addHeaderAction(_returnMaterialsButton);
        }
        _nestedReturnButton = null;
        if (_mode === 'recipes') {
            _nestedReturnButton = document.createElement('button');
            _nestedReturnButton.type = 'button';
            _nestedReturnButton.className = 'workbench-mode-btn crafting-nested-return-btn';
            _nestedReturnButton.setAttribute('data-audio-cue', 'back');
            _nestedReturnButton.hidden = !_nestedReturnStack.length;
            _nestedReturnButton.addEventListener('click', returnFromNestedRecipe);
            _shell.addHeaderAction(_nestedReturnButton);
            updateNestedReturnButton();
        }
        _switchModeButton = null;
        if (_mode === 'recipes' && !_materialRecipeReturn) {
            _switchModeButton = document.createElement('button');
            _switchModeButton.type = 'button';
            _switchModeButton.className = 'workbench-mode-btn crafting-switch-mode-btn';
            _switchModeButton.textContent = '材料档案';
            _switchModeButton.setAttribute('aria-label', '切换到材料档案查询来源与用途');
            _switchModeButton.setAttribute('data-audio-cue', 'navigate');
            _switchModeButton.addEventListener('click', openMaterialsFromRecipes);
            _shell.addHeaderAction(_switchModeButton);
        } else if (_mode === 'materials' && _recipeReturnContext) {
            _switchModeButton = document.createElement('button');
            _switchModeButton.type = 'button';
            _switchModeButton.className = 'workbench-mode-btn crafting-switch-mode-btn';
            _switchModeButton.textContent = '← 返回合成';
            _switchModeButton.setAttribute('aria-label', '返回之前的合成配方并保留筛选状态');
            _switchModeButton.setAttribute('data-audio-cue', 'back');
            _switchModeButton.addEventListener('click', returnToSavedRecipes);
            _shell.addHeaderAction(_switchModeButton);
        }
        _densityToggle = null;
        _densityController = new Workbench.GridDensityController({
            panelId:_mode === 'materials' ? 'crafting-materials' : 'crafting-recipes',
            defaultMode:_mode === 'materials' ? 'compact' : 'full'
        });
        root.setAttribute('data-layout-mode', _densityController.mode);
        _densityToggle = _densityController.createToggle(function(mode) {
            root.setAttribute('data-layout-mode', mode);
        });
        _shell.addHeaderAction(_densityToggle);
        _returnCharacterBuildButton = null;
        if (_canReturnCharacterBuild) {
            _returnCharacterBuildButton = document.createElement('button');
            _returnCharacterBuildButton.type = 'button';
            _returnCharacterBuildButton.className =
                'workbench-mode-btn crafting-return-character-btn';
            _returnCharacterBuildButton.textContent = '← 返回装备';
            _returnCharacterBuildButton.setAttribute(
                'aria-label', '返回角色构筑装备并重新读取当前装备');
            _returnCharacterBuildButton.setAttribute('data-audio-cue', 'back');
            _returnCharacterBuildButton.addEventListener(
                'click', requestCharacterBuild);
            _shell.addHeaderAction(_returnCharacterBuildButton);
        }
        _helpAction = new WorkbenchComponents.HelpAction({
            shell:_shell,
            spec:_mode === 'materials' ? {
            kind:'crafting-materials-help',
            ariaLabel:'查看材料档案帮助',
            title:'材料档案帮助',
            message:'浏览与筛选\n• 完整档案可沿“类型”或“用途”树逐层浏览；一种材料可能出现在多条路径，但结果只显示一张卡。\n• 搜索框、“已持有”和“有用途”会与当前树路径组合筛选；排序可切换档案顺序、持有数、名称或用途数，新开档案恢复档案顺序。\n• “持有种类”统计整个材料目录，不随搜索、筛选或排序变化。\n• 紧凑模式以图标为主，完整模式同时显示类型、持有量、来源数和用途数。',
            detail:'查看来源与用途\n• 右侧分开显示“档案摘要”和随存档变化的“已发现来源”；尚未发现不等于没有来源。\n• 选择左侧材料后，按档案顺序列出掉落敌人、关卡、任务或商店；同一敌人或关卡的每条掉落配置都会单独显示。\n• 敌人显示名义概率，关卡显示默认分支基准概率，两者都不是本次实际概率。\n• “会用在哪里”列出引用该材料的合成项目及每份需求。方向键在网格移动；Esc 会先关闭排序菜单、清空已聚焦的搜索，再在分类树内返回一级。',
            actions:[{id:'close', label:'知道了', primary:true, audioCue:'back'}]
        } : {
            kind:'crafting-help',
            ariaLabel:'查看合成工作台帮助',
            title:'合成工作台帮助',
            message:'选择配方后，右侧会显示材料、费用、容量与产物预览。顶部搜索框按名称即时筛选（按 / 聚焦、Esc 清空），切换配方或搜索会保留各自的批量份数。批量配方可用 − / +、“最大”、数字输入或滑杆选择 1–99 份，核算期间仍可继续调整。',
            detail:'缺料采购与补齐\n• 缺少材料时，可点所需材料旁的“补齐材料”一键从已解锁金币商店代购可买项（另收 30% 免跑腿费），也可点单行来源或扳手直达商店或子配方，返回后自动恢复原筛选与份数。\n\n插件保护与操作\n• 消耗装备时优先使用无插件原件；若使用带插件装备，预览会提示并在制作时自动卸下返还至材料栏（无法返还的旧插件会阻断制作以保护原件）。\n• 待合成标记两侧的 − / + 可设 0–99 件，商店与 K 点商城会高亮仍需购买的材料；“只看可合成”筛选当前目录，“背包 / 战备箱”返回后自动重算。\n• 数字输入按 Enter 确认、Esc 撤回；滑杆支持方向键、Shift + 方向键（5 份）、Page Up / Page Down 与 Home / End。',
            actions:[{id:'close', label:'知道了', primary:true, audioCue:'back'}]
        }});
        var close = document.createElement('button');
        close.type = 'button'; close.className = 'workbench-close-btn'; close.textContent = '×';
        close.setAttribute('aria-label', _mode === 'materials' ? '关闭材料档案' : '关闭合成工作台');
        close.setAttribute('data-audio-cue', 'back');
        close.addEventListener('click', function() { requestClose('header'); });
        _shell.addHeaderAction(close);

        if (_mode === 'materials') {
            _catalogRenderer = null;
            _craftableToggle = null;
            _materials = CraftingMaterials.create({
                iconHtml:iconHtml,
                staticIconUrl:staticIconUrl,
                bindTooltip:bindTooltip,
                releaseTooltipTree:releaseTooltipTree,
                onSelect:requestMaterialDetail,
                onSelectionChange:function() { invalidateMaterialUseIntent(true); },
                onOpenRecipe:function(use, opener) {
                    return requestMaterialUseSnapshot('recipe', use, opener);
                },
                onInspectUse:function(use, opener) {
                    return requestMaterialUseSnapshot('inspect', use, opener);
                },
                onOpenShop:function(source, opener) {
                    return requestMaterialShopNavigation(source, opener);
                },
                onRetry:function() { refreshMaterialsSnapshot(); },
                densityController:_densityController
            });
            _catalogView = _materials.catalogView;
            _detailView = _materials.detailView;
        } else {
            _catalogView = createCatalogView();
            _detailView = createDetailView();
        }
        _shell.setDefault('L', _catalogView); _shell.setDefault('R', _detailView);
        _shell.mountInitial(_catalogView, _detailView);
        refreshControls();
    }

    function createCatalogView() {
        var root = document.createElement('div'); root.className = 'workbench-view crafting-catalog-view';
        var chrome = new Workbench.ViewChrome({title:'配方目录', kicker:_category, meta:'同步中'});
        _filterNavigator = new ItemFilter.FilterNavigator({
            tree:ItemFilter.build([]), path:[], presentation:'drilldown', allLabel:'全部配方',
            ariaLabel:'合成产物分类', visualStyle:'catalog', breadcrumbHost:chrome.breadcrumbHost,
            onChange:onFilterChange
        });
        var toolbar = document.createElement('div'); toolbar.className = 'crafting-catalog-toolbar';
        var searchWrap = document.createElement('div');
        searchWrap.className = 'crafting-search-wrap';
        _searchInputEl = document.createElement('input');
        _searchInputEl.type = 'search';
        _searchInputEl.className = 'crafting-search-input';
        _searchInputEl.placeholder = '搜产物名 (/)';
        _searchInputEl.value = _searchQuery;
        _searchInputEl.setAttribute('aria-label', '按产物名称筛选配方');
        _searchInputEl.setAttribute('data-browser-native', '1');
        _searchClearEl = document.createElement('button');
        _searchClearEl.type = 'button';
        _searchClearEl.className = 'crafting-search-clear';
        _searchClearEl.textContent = '×';
        _searchClearEl.setAttribute('aria-label', '清空配方搜索');
        _searchClearEl.hidden = !_searchQuery;
        _searchInputEl.addEventListener('input', function() {
            _searchQuery = _searchInputEl.value || '';
            _searchClearEl.hidden = !_searchQuery;
            applyCatalogFilter();
        });
        _searchInputEl.addEventListener('keydown', function(event) {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Escape') {
                event.stopPropagation();
                if (_searchQuery) {
                    _searchQuery = '';
                    _searchInputEl.value = '';
                    _searchClearEl.hidden = true;
                    applyCatalogFilter();
                } else {
                    _searchInputEl.blur();
                }
            }
        });
        _searchClearEl.addEventListener('click', function() {
            _searchQuery = '';
            _searchInputEl.value = '';
            _searchClearEl.hidden = true;
            applyCatalogFilter();
            _searchInputEl.focus();
        });
        searchWrap.appendChild(_searchInputEl);
        searchWrap.appendChild(_searchClearEl);
        var controls = document.createElement('div');
        controls.className = 'crafting-catalog-controls';
        _craftableToggle = document.createElement('button');
        _craftableToggle.type = 'button';
        _craftableToggle.className = 'item-filter-option item-filter-control crafting-craftable-toggle';
        _craftableToggle.setAttribute('aria-pressed', 'false');
        _craftableToggle.innerHTML = '<span>只看可合成</span><small>0</small>';
        _craftableToggle.addEventListener('click', toggleCraftableOnly);
        controls.appendChild(searchWrap);
        controls.appendChild(_craftableToggle);
        toolbar.appendChild(_filterNavigator.root); toolbar.appendChild(controls);
        chrome.setToolbar(toolbar);
        _catalogRenderer = new Workbench.GridRenderer({
            className:'crafting-catalog-grid', emptyText:'当前筛选无可用配方；返回上级分类或关闭“只看可合成”',
            keyOf:function(item) { return item.recipeIndex; },
            renderItem:renderRecipeCard,
            bindItem:bindRecipeCard
        });
        if (_densityController) _densityController.register(_catalogRenderer);
        root.appendChild(chrome.root); root.appendChild(_catalogRenderer.root);
        return {instanceKey:'crafting:catalog', instancePolicy:'singletonByBinding', allowedSlots:['L'],
            viewKind:'catalog', root:root, chrome:chrome,
            mount:function(container) { container.appendChild(root); },
            unmount:function() { if (root.parentNode) root.parentNode.removeChild(root); },
            render:renderCatalog};
    }

    function createDetailView() {
        _detailPresenter = new CraftingDetailPresenter.Presenter({
            document:document,
            iconHtml:iconHtml,
            bindTooltip:bindTooltip,
            releaseTooltips:releaseTooltipTree,
            renderMaterialRow:renderMaterialRow,
            onInspect:openInspector,
            onQuantityChange:setCraftCount,
            onQuantityDraftChange:onQuantityDraftChange,
            onToggleBattleBox:toggleUseBattleBox,
            onRemoteBuyMaterials:requestRemoteBuyPreview,
            onPlanToggle:toggleSelectedPlan,
            onPlanAdjust:adjustSelectedPlan,
            onCommit:commitCraft,
            onRender:renderDetail
        });
        return _detailPresenter.getView();
    }

    function renderRecipeCard(recipe) {
        var ready = recipe.canCraftOne === true;
        var node = document.createElement('button'); node.type = 'button';
        node.className = 'crafting-recipe-card ' + (ready ? 'craftable' : 'blocked');
        node.setAttribute('data-availability', recipe.availability || 'material_missing');
        var output = recipe.output || {};
        var icon = document.createElement('span'); icon.className = 'crafting-card-icon';
        icon.innerHTML = iconHtml(output.icon, 'kshop-icon');
        var copy = document.createElement('span'); copy.className = 'crafting-card-copy';
        var name = document.createElement('b'); name.textContent = output.displayName || '未命名产物';
        var title = document.createElement('span'); title.textContent = recipe.title || '';
        var meta = document.createElement('small');
        var cost = recipe.baseCost || {};
        meta.textContent = '材料 ' + Number(recipe.materialCount || 0) + ' · ' + costText(cost);
        copy.appendChild(name); copy.appendChild(title); copy.appendChild(meta);
        var availability = document.createElement('span');
        availability.className = 'crafting-card-availability ' + (ready ? 'ready' : 'blocked');
        availability.textContent = ready ? '可合成' : availabilityText(recipe.availability);
        availability.setAttribute('aria-label', ready ? '当前资源可合成 1 份' : errorMessage(recipe.availability));
        var owned = document.createElement('span');
        owned.className = 'crafting-card-owned';
        owned.textContent = formatNumber(recipe.owned && recipe.owned.total);
        owned.setAttribute('data-owned', String(Number(recipe.owned && recipe.owned.total || 0)));
        owned.setAttribute('aria-label', ownedSummaryText(recipe.owned));
        var planned = document.createElement('span');
        planned.className = 'crafting-card-planned';
        planned.hidden = !(Number(recipe.plannedCrafts) > 0);
        planned.textContent = '标 ' + Number(recipe.plannedCrafts || 0);
        node.setAttribute('aria-label', String(output.displayName || '未命名产物')
            + '，当前持有 ' + Number(recipe.owned && recipe.owned.total || 0)
            + (Number(recipe.plannedCrafts) > 0
                ? '，已标记 ' + Number(recipe.plannedCrafts) + ' 份' : '')
            + '，' + (ready ? '可合成' : availabilityText(recipe.availability)));
        node.appendChild(icon); node.appendChild(copy); node.appendChild(owned);
        node.appendChild(planned); node.appendChild(availability); return node;
    }

    function bindRecipeCard(node, recipe) {
        node.addEventListener('click', function() { selectRecipe(Number(recipe.recipeIndex)); });
        bindTooltip(node, recipe.output || {});
    }

    function renderCatalog(renderOptions) {
        var recipes = _snapshot && _snapshot.recipes ? _snapshot.recipes : [];
        var visible = filteredRecipes(recipes);
        var craftableCount = recipes.filter(function(recipe) { return recipe.canCraftOne === true; }).length;
        if (_catalogView) _catalogView.chrome.setMeta(recipes.length
            ? '可合成 ' + craftableCount + ' / ' + recipes.length + ' · 显示 ' + visible.length
            : '同步中');
        if (_craftableToggle) {
            _craftableToggle.classList.toggle('active', _craftableOnly);
            _craftableToggle.setAttribute('aria-pressed', _craftableOnly ? 'true' : 'false');
            var count = _craftableToggle.querySelector('small'); if (count) count.textContent = String(craftableCount);
        }
        if (_catalogRenderer) {
            _catalogRenderer.setSelectedKey(_selectedIndex >= 0 ? String(_selectedIndex) : null);
            _catalogRenderer.render(visible, renderOptions);
        }
    }

    function rebuildFilterTree() {
        var recipes = _snapshot && _snapshot.recipes ? _snapshot.recipes : [];
        var categoryTree = ItemFilter.build(recipes, function(recipe) { return ItemFilter.catalogPath(recipe.output || {}); });
        var setTree = ItemFilter.buildSetTree(recipes.map(function(recipe) { return recipe.output || {}; }));
        _filterTree = setTree.children.length ? ItemFilter.branchTree([
            {id:'category', label:'类别', tree:categoryTree},
            {id:'set', label:'套装', tree:setTree}
        ], recipes.length) : categoryTree;
        _filterPath = ItemFilter.validPath(_filterTree, _filterPath);
        if (_filterNavigator) _filterNavigator.setModel(_filterTree, _filterPath);
    }

    function filteredRecipes(recipes) {
        var q = String(_searchQuery || '').trim().toLowerCase();
        return recipes.filter(function(recipe) {
            var path = _filterPath || [], item = recipe.output || {}, matches = true;
            if (path[0] === 'category') matches = ItemFilter.matchesPath(item, path.slice(1), ItemFilter.catalogPath);
            else if (path[0] === 'set') matches = path.length === 1
                ? ItemFilter.setPath(item).length > 0
                : ItemFilter.matchesPath(item, path.slice(1), ItemFilter.setPath);
            else if (path.length) matches = ItemFilter.matchesPath(item, path, ItemFilter.catalogPath);
            if (matches && q) {
                var disp = String((item && item.displayName) || recipe.title || '').toLowerCase();
                matches = disp.indexOf(q) !== -1;
            }
            return matches
                && (!_craftableOnly || recipe.canCraftOne === true);
        });
    }

    function onFilterChange(path) {
        if (_busy || _previewBusy || _planBusy || _organizerBusy || _remoteBuyBusy
                || _procurementNavigation || _nestedRecipeNavigation) return;
        _filterPath = path.slice();
        cue('select');
        applyCatalogFilter();
    }

    function toggleCraftableOnly() {
        if (_busy || _previewBusy || _planBusy || _organizerBusy || _remoteBuyBusy
                || _procurementNavigation || _nestedRecipeNavigation) return;
        _craftableOnly = !_craftableOnly;
        if (Workbench && Workbench.PanelPrefs && _category) {
            Workbench.PanelPrefs.write('crafting', 'craftableOnly:' + _category, _craftableOnly);
        }
        cue('toggle');
        applyCatalogFilter();
    }

    function battleBoxAccessible() {
        return !!(_snapshot && _snapshot.battleBoxAccessible === true);
    }

    function hasPendingQuantityDraft() {
        return !!(_detailPresenter && typeof _detailPresenter.hasPendingQuantityDraft === 'function'
            && _detailPresenter.hasPendingQuantityDraft());
    }

    function onQuantityDraftChange() {
        if (_queuedCommitIntent) _queuedCommitIntent = null;
        renderDetail();
        refreshControls();
    }

    function queuedCommitMatchesCurrent() {
        return !!_queuedCommitIntent
            && _queuedCommitIntent.generation === _generation
            && _queuedCommitIntent.category === _category
            && _queuedCommitIntent.recipeIndex === _selectedIndex
            && _queuedCommitIntent.craftCount === _craftCount
            && !!_queuedCommitIntent.useBattleBox === (_useBattleBox && battleBoxAccessible());
    }

    function canQueueCommitNow(selected) {
        if (_category === '调酒') return false;
        return !_busy && _previewBusy && !_planBusy && !_organizerBusy
            && !_procurementNavigation && !_nestedRecipeNavigation
            && !_needsReconcile && !_needsRefresh && !!selected
            && !hasPendingQuantityDraft()
            && !queuedCommitMatchesCurrent()
            && !!(_stalePreview && Number(_stalePreview.recipeIndex) === _selectedIndex
                && String(_stalePreview.category || '') === _category
                && (_stalePreview.useBattleBox === true) === (_useBattleBox && battleBoxAccessible()));
    }

    function toggleUseBattleBox() {
        if (_busy || _planBusy || _organizerBusy || _remoteBuyBusy || _procurementNavigation
                || _nestedRecipeNavigation || _needsReconcile || _needsRefresh
                || !battleBoxAccessible()) return false;
        _useBattleBox = !_useBattleBox;
        _commitError = '';
        _preview = null;
        _stalePreview = null;
        _queuedCommitIntent = null;
        clearPreviewCheckpoint();
        cue('toggle');
        renderDetail();
        requestPreview();
        return true;
    }

    function applyCatalogFilter() {
        var visible = filteredRecipes(_snapshot && _snapshot.recipes ? _snapshot.recipes : []);
        if (!visible.some(function(recipe) { return Number(recipe.recipeIndex) === _selectedIndex; })) {
            selectRecipeDraft(visible.length ? Number(visible[0].recipeIndex) : -1);
            _preview = null; _stalePreview = null; _queuedCommitIntent = null; clearPreviewCheckpoint();
            renderCatalog({preserveScroll:false}); renderDetail({preserveScroll:false});
            if (_selectedIndex >= 0) requestPreview(); else refreshControls();
            return;
        }
        renderCatalog({preserveScroll:false});
    }

    function recipeDraftKey(category, recipeIndex) {
        return String(category || '') + '\0' + String(recipeIndex);
    }

    function restoredCraftCountFor(recipeIndex) {
        var recipe = findRecipe(recipeIndex);
        if (!recipe || recipe.batchEligible !== true) return 1;
        var saved = Number(_recipeDraftCounts[recipeDraftKey(_category, recipeIndex)]);
        return isFinite(saved) && saved >= 1 ? Math.max(1, Math.min(99, Math.floor(saved))) : 1;
    }

    function selectRecipeDraft(recipeIndex) {
        if (_selectedIndex >= 0 && _category) {
            _recipeDraftCounts[recipeDraftKey(_category, _selectedIndex)] = _craftCount;
        }
        _selectedIndex = recipeIndex;
        _craftCount = restoredCraftCountFor(recipeIndex);
    }

    function selectRecipe(recipeIndex) {
        if (_busy || _planBusy || _organizerBusy || _remoteBuyBusy || _procurementNavigation || _nestedRecipeNavigation
                || _needsReconcile || recipeIndex < 0) return;
        if (recipeIndex === _selectedIndex) {
            if (_catalogRenderer) _catalogRenderer.setSelectedKey(String(recipeIndex));
            if (!_previewBusy && !previewMatchesCurrent()) {
                requestPreview();
            } else {
                refreshControls();
            }
            return;
        }
        _queuedCommitIntent = null;
        selectRecipeDraft(recipeIndex);
        _preview = null; _stalePreview = null; _commitError = ''; clearPreviewCheckpoint();
        if (_catalogRenderer) _catalogRenderer.setSelectedKey(String(recipeIndex));
        cue('select');
        renderDetail({preserveScroll:false}); requestPreview();
    }

    function requestPreview() {
        if (_selectedIndex < 0 || !_category) return false;
        var intent = {
            generation:_generation,
            category:_category,
            recipeIndex:_selectedIndex,
            craftCount:_craftCount,
            technique:CraftingRuntime.standardRecipeTechnique(findRecipe(_selectedIndex)),
            useBattleBox:_useBattleBox && battleBoxAccessible(),
            revision:authorityRevision(_snapshot),
            reconcileEpoch:_reconcileEpoch,
            isReconcileProbe:_needsReconcile
        };
        if (_previewFlight && samePreviewIntent(_previewFlight, intent)) {
            // The latest desired value returned to the in-flight intent, so a
            // superseded queued value must not run afterward and invalidate it.
            _previewQueued = null;
            renderDetail();
            refreshControls();
            return true;
        }
        if (_previewQueued && samePreviewIntent(_previewQueued, intent)) return true;
        _previewQueued = intent;
        _previewBusy = true;
        renderDetail();
        refreshControls();
        dispatchPreviewIntent();
        return true;
    }

    function dispatchPreviewIntent() {
        if (_previewFlight || !_previewQueued) return false;
        var intent = _previewQueued;
        _previewQueued = null;
        _previewFlight = intent;
        var previewPayload = {
            category:intent.category,
            recipeIndex:intent.recipeIndex,
            craftCount:intent.craftCount
        };
        if (intent.technique) previewPayload.technique = intent.technique;
        if (intent.useBattleBox) previewPayload.useBattleBox = true;
        request('preview', previewPayload, function(response) {
            completePreviewIntent(intent, response);
        });
        return true;
    }

    function completePreviewIntent(intent, response) {
        if (_previewFlight !== intent) return;
        _previewFlight = null;
        var isCurrent = intent.generation === _generation
            && intent.category === _category
            && intent.recipeIndex === _selectedIndex
            && intent.craftCount === _craftCount
            && sameJson(intent.technique || null, CraftingRuntime.standardRecipeTechnique(findRecipe(_selectedIndex)))
            && !!intent.useBattleBox === (_useBattleBox && battleBoxAccessible())
            && intent.reconcileEpoch === _reconcileEpoch
            && (!_needsReconcile || intent.isReconcileProbe)
            && sameIntentRevision(intent.revision, authorityRevision(_snapshot));
        var exactResponse = !response.success || responseMatchesPreviewIntent(response, intent);

        // Superseded read replies are deliberately silent: they cannot change
        // the checkpoint, controls, focus, scroll, balance or player messaging.
        if (!isCurrent || !exactResponse) {
            if (!queuedCommitMatchesCurrent()) _queuedCommitIntent = null;
            if (_previewQueued) {
                dispatchPreviewIntent();
            } else {
                _previewBusy = false;
                _queuedCommitIntent = null;
                renderDetail();
                refreshControls();
            }
            return;
        }

        _previewBusy = !!_previewQueued;
        var retryRestoredPreview = false;
        if (response.success) {
            _preview = response;
            _stalePreview = response;
            rememberPreview(response, intent.recipeIndex, intent.craftCount);
            _needsReconcile = false;
            _needsRefresh = false;
            applyBalance(response.balance);
        } else if (requiresReconcile(response)) {
            _preview = null;
            _stalePreview = null;
            _queuedCommitIntent = null;
            clearPreviewCheckpoint();
            enterNeedsReconcile();
            toast(errorMessage(response.error), 'warning', {code:response.error, domain:'crafting'});
        } else if (requiresAuthorityRefresh(response)) {
            _preview = null;
            _stalePreview = null;
            _queuedCommitIntent = null;
            clearPreviewCheckpoint();
            _needsRefresh = true;
            toast(errorMessage(response.error), 'warning', {code:response.error, domain:'crafting'});
        } else {
            _queuedCommitIntent = null;
            if (!_needsReconcile && !restorePreviewCheckpoint(intent.recipeIndex)) {
                _preview = null;
            } else if (_preview && !previewMatchesCurrent()
                    && !samePreviewIntent(_checkpointRetryIntent, intent)) {
                _checkpointRetryIntent = Object.assign({}, intent);
                retryRestoredPreview = true;
            }
            toast(errorMessage(response.error), 'error', {code:response.error, domain:'crafting'});
        }
        var shouldAutoCommit = false;
        if (!retryRestoredPreview && !_previewQueued && !_needsReconcile && !_needsRefresh) {
            if (queuedCommitMatchesCurrent() && !hasPendingQuantityDraft() && response.success
                    && response.canCommit === true && response.craftToken) {
                shouldAutoCommit = true;
            }
            _queuedCommitIntent = null;
        } else if (retryRestoredPreview || _needsReconcile || _needsRefresh || !response.success) {
            _queuedCommitIntent = null;
        }
        renderDetail();
        refreshControls();
        if (retryRestoredPreview) {
            requestPreview();
        } else if (_previewQueued && !_needsReconcile && !_needsRefresh) {
            _previewBusy = true;
            dispatchPreviewIntent();
        } else if (isCurrent && exactResponse && !response.success
                && requiresAuthorityRefresh(response)) {
            refreshSnapshot(intent.recipeIndex, intent.craftCount);
        } else if (shouldAutoCommit) {
            commitCraft();
        }
    }

    function renderDetail(renderOptions) {
        if (!_detailPresenter) return;
        renderOptions = renderOptions || {};
        var recipe = findRecipe(_selectedIndex);
        var selected = !!recipe && _selectedIndex >= 0;
        var preview = _preview;
        var displayPreview = preview || (selected && !_needsReconcile
            && (_previewBusy || _busy || _needsRefresh) ? _stalePreview : null);
        var output = displayPreview && displayPreview.output;
        var previewCurrent = previewMatchesCurrent();
        var cost = displayPreview && displayPreview.cost || {};
        var balance = (displayPreview && displayPreview.balance) || (_snapshot && _snapshot.balance) || {};
        var moneyCost = Number(cost.money || 0);
        var kpointsCost = Number(cost.kpoints || 0);
        var moneyBal = balance.money != null && isFinite(Number(balance.money)) ? Number(balance.money) : null;
        var kpointsBal = balance.kpoints != null && isFinite(Number(balance.kpoints)) ? Number(balance.kpoints) : null;
        var moneyShort = moneyCost > 0 && moneyBal !== null && moneyBal < moneyCost;
        var kpointsShort = kpointsCost > 0 && kpointsBal !== null && kpointsBal < kpointsCost;
        var moneyAfterText = moneyCost > 0 && moneyBal !== null
            ? (moneyShort ? ('缺 ' + formatNumber(moneyCost - moneyBal)) : ('→ 余 ' + formatNumber(moneyBal - moneyCost))) : '';
        var kpointsAfterText = kpointsCost > 0 && kpointsBal !== null
            ? (kpointsShort ? ('缺 ' + formatNumber(kpointsCost - kpointsBal)) : ('→ 余 ' + formatNumber(kpointsBal - kpointsCost))) : '';
        var canCommit = !_busy && !_previewBusy && !_planBusy && !_organizerBusy && !_remoteBuyBusy
            && !_procurementNavigation && !_nestedRecipeNavigation
            && !_needsReconcile && !_needsRefresh && !hasPendingQuantityDraft()
            && previewCurrent && preview.canCommit === true && !!preview.craftToken;
        var manualBar = _category === '调酒';
        if (manualBar) canCommit = canOpenManualBar(recipe);
        var queuedCommit = _previewBusy && queuedCommitMatchesCurrent();
        var canQueueCommit = canQueueCommitNow(selected);
        var commitStatus = manualBar && canCommit && preview.canCommit
            ? (_craftCount > 1 ? '已核算 ' + _craftCount + ' 份，吧台每次手动调制 1 份。' : '材料已核对，请到吧台手动调制。')
            : detailCommitStatus(selected, preview, previewCurrent);
        var commitState = _commitError ? 'error'
            : canCommit ? 'ready'
            : _needsReconcile || _needsRefresh || preview && preview.blockingError ? 'error'
                : _previewBusy || _busy ? 'busy' : 'blocked';
        var previewState = _needsReconcile || _needsRefresh ? 'error'
            : _previewBusy ? 'updating'
                : previewCurrent ? 'ready' : preview ? 'stale' : selected ? 'waiting' : 'empty';
        var recipeOutput = recipe && recipe.output || {};
        var outputSummary = (selected && typeof CraftingWorkshopSession !== 'undefined'
            && CraftingWorkshopSession && typeof CraftingWorkshopSession.projectOutputSummary === 'function')
            ? CraftingWorkshopSession.projectOutputSummary(recipe, previewCurrent ? preview : null, _craftCount, {
                unitWord: '份',
                ownedWord: '持有',
                previewBusy: _previewBusy
            }) : null;
        var multiUnitBatch = !!(recipe && recipe.batchEligible && outputSummary && outputSummary.isMultiUnit);
        var idleCommitLabel = recipe && recipe.batchEligible
            ? (multiUnitBatch
                ? ('确认合成 ' + _craftCount + ' 批（得 ' + outputSummary.totalQuantity + ' 份）')
                : ('确认合成 ' + _craftCount + ' 份'))
            : '确认合成';

        _detailPresenter.render({
            preserveScroll:renderOptions.preserveScroll !== false,
            selected:selected,
            title:(output && output.displayName) || recipeOutput.displayName || '合成详情',
            kicker:'',
            meta:detailMetaText(_snapshot),
            emptyText:_previewBusy ? '正在计算材料与容量…' : '正在准备合成预览',
            previewState:previewState,
            pending:_previewBusy,
            output:output || null,
            outputMeta:output ? outputMetaSegments(output, recipe && recipe.owned, outputSummary) : [],
            recipeId:recipe && recipe.recipeId || '',
            plannedCrafts:Number(recipe && recipe.plannedCrafts) || 0,
            planLabel:_planBusy ? '同步中…'
                : '待合成 ×' + Number(recipe && recipe.plannedCrafts || 0),
            planPressed:Number(recipe && recipe.plannedCrafts) > 0,
            planDisabled:_planBusy || _busy || _previewBusy || _organizerBusy || _remoteBuyBusy
                || !!_procurementNavigation || !!_nestedRecipeNavigation
                || _needsReconcile || _needsRefresh,
            planAriaLabel:Number(recipe && recipe.plannedCrafts) > 0
                ? '取消标记 ' + String(recipeOutput.displayName || '当前配方')
                : '标记待合成 ' + String(recipeOutput.displayName || '当前配方'),
            planDecrementAriaLabel:'减少一件待合成标记；当前 '
                + Number(recipe && recipe.plannedCrafts || 0) + ' 件',
            planIncrementAriaLabel:'增加一件待合成标记；当前 '
                + Number(recipe && recipe.plannedCrafts || 0) + ' 件',
            planStatus:_planFeedback && recipe
                    && _planFeedback.recipeId === String(recipe.recipeId || '')
                ? _planFeedback.text : '',
            planStatusKind:_planFeedback && recipe
                    && _planFeedback.recipeId === String(recipe.recipeId || '')
                ? _planFeedback.kind : 'idle',
            materials:displayPreview && displayPreview.materials || [],
            battleBoxAccessible:battleBoxAccessible(),
            useBattleBox:_useBattleBox && battleBoxAccessible(),
            battleBoxToggleDisabled:_busy || _planBusy || _organizerBusy || _remoteBuyBusy
                || !!_procurementNavigation || !!_nestedRecipeNavigation
                || _needsReconcile || _needsRefresh,
            remoteBuyBusy:_remoteBuyBusy,
            remoteBuyDisabled:_busy || _previewBusy || _planBusy || _organizerBusy || _remoteBuyBusy
                || !!_procurementNavigation || !!_nestedRecipeNavigation
                || _needsReconcile || _needsRefresh || hasPendingQuantityDraft() || !previewCurrent,
            moneyText:formatNumber(cost.money),
            moneyAfterText:moneyAfterText,
            moneyShort:moneyShort,
            kpointsText:formatNumber(cost.kpoints),
            kpointsAfterText:kpointsAfterText,
            kpointsShort:kpointsShort,
            enoughSpace:!!(displayPreview && displayPreview.enoughSpace),
            batchEligible:!!(recipe && recipe.batchEligible === true),
            craftCount:_craftCount,
            presetMax:displayPreview ? Number(displayPreview.maxCraftCount) || 0 : 0,
            quantityDisabled:_busy || _planBusy || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation
                || !!_nestedRecipeNavigation
                || _needsReconcile || _needsRefresh,
            canCommit:canCommit,
            canQueueCommit:canQueueCommit,
            commitQueued:queuedCommit,
            commitBusy:_busy || _previewBusy || _planBusy || _remoteBuyBusy || !!_procurementNavigation
                || !!_nestedRecipeNavigation,
            returnedModsNotice:(preview && typeof CraftingWorkshopSession !== 'undefined'
                && CraftingWorkshopSession && typeof CraftingWorkshopSession.formatReturnedMods === 'function')
                ? (function() {
                    var modInfo = CraftingWorkshopSession.formatReturnedMods(preview.returnedMods);
                    return modInfo && typeof modInfo.summaryText === 'string' ? modInfo.summaryText : '';
                })() : '',
            commitLabel:manualBar ? '去吧台调制' : _busy ? '提交中…' : queuedCommit ? '核算后合成…'
                : idleCommitLabel,
            commitStatus:commitStatus,
            commitState:commitState,
            commitAriaLabel:manualBar ? '去吧台手动调制'
                : (multiUnitBatch
                    ? ('确认合成 ' + _craftCount + ' 批，共获得 ' + outputSummary.totalQuantity + ' 份')
                    : ('确认合成 ' + _craftCount + ' 份')),
            commitTitle:manualBar ? '去吧台手动调制' : idleCommitLabel
        });
        restorePlanButtonFocus(recipe);
    }

    function restorePlanButtonFocus(recipe) {
        if (!_planFocusRecipeId || _planBusy || !recipe
                || String(recipe.recipeId || '') !== _planFocusRecipeId) {
            if (recipe && String(recipe.recipeId || '') !== _planFocusRecipeId) {
                _planFocusRecipeId = '';
                _planFocusAction = '';
            }
            return;
        }
        var action = _planFocusAction === 'decrement' || _planFocusAction === 'increment'
            ? _planFocusAction : 'toggle';
        var button = _detailView && _detailView.root
            ? _detailView.root.querySelector('[data-plan-action="' + action + '"]') : null;
        if (button && button.disabled && action !== 'toggle') {
            button = _detailView.root.querySelector('[data-plan-action="toggle"]');
        }
        if (!button || button.disabled || typeof button.focus !== 'function') return;
        try { button.focus({preventScroll:true}); } catch (error) { button.focus(); }
        _planFocusRecipeId = '';
        _planFocusAction = '';
    }

    function openInspector(output, gender, returnFocusTarget) {
        if (!_shell || typeof CraftingInspector === 'undefined' || !CraftingInspector.open) return false;
        if (typeof PanelTooltip !== 'undefined') PanelTooltip.hide();
        _inspector = CraftingInspector.open({
            shell: _shell,
            output: output,
            gender: typeof gender === 'string' ? gender : _snapshot && _snapshot.gender,
            manifestUrl: _config.inspectorManifestUrl,
            onClose: function() {
                _inspector = null;
                if (returnFocusTarget && returnFocusTarget.isConnected !== false
                        && document.documentElement.contains(returnFocusTarget)
                        && typeof returnFocusTarget.focus === 'function') {
                    returnFocusTarget.focus();
                }
            }
        });
        return !!_inspector;
    }

    function toggleSelectedPlan(event) {
        var recipe = findRecipe(_selectedIndex);
        var current = Number(recipe && recipe.plannedCrafts || 0);
        return setSelectedPlan(current > 0 ? 0 : 1, event);
    }

    function adjustSelectedPlan(delta, event) {
        var recipe = findRecipe(_selectedIndex);
        var current = Number(recipe && recipe.plannedCrafts || 0);
        return setSelectedPlan(current + Number(delta || 0), event);
    }

    function setSelectedPlan(next, event) {
        var recipe = findRecipe(_selectedIndex);
        var procurement = _snapshot && _snapshot.procurement;
        if (_mode !== 'recipes' || !recipe || !recipe.recipeId || !procurement
                || _planBusy || _busy || _previewBusy || _organizerBusy
                || _procurementNavigation || _nestedRecipeNavigation
                || _needsReconcile || _needsRefresh) return false;
        next = Math.max(0, Math.min(99, Math.floor(Number(next) || 0)));
        if (next === Number(recipe.plannedCrafts || 0)) return false;
        var expectedRevision = Number(procurement.revision);
        if (!Number.isInteger(expectedRevision) || expectedRevision < 0) return false;
        _planFocusRecipeId = event && event.currentTarget === document.activeElement
            ? String(recipe.recipeId) : '';
        _planFocusAction = _planFocusRecipeId && event.currentTarget
            ? String(event.currentTarget.getAttribute('data-plan-action') || 'toggle') : '';
        _planFeedback = {recipeId:String(recipe.recipeId), kind:'pending',
            text:'保存中…'};
        _planBusy = true;
        renderDetail();
        refreshControls();
        var preferred = _selectedIndex, preferredCount = _craftCount;
        var issuing = true;
        var callId = request('setPlan', {
            recipeId:String(recipe.recipeId),
            plannedCrafts:next,
            expectedRevision:expectedRevision
        }, function(response) {
            var dispatched = !issuing;
            _planBusy = false;
            if (response.success) {
                if (_snapshot && _snapshot.procurement) {
                    _snapshot.procurement.revision = Number(response.revision);
                }
                var currentRecipe = findRecipe(preferred);
                if (currentRecipe && currentRecipe.recipeId === response.recipeId) {
                    currentRecipe.plannedCrafts = Number(response.plannedCrafts);
                }
                var savedCount = Number(response.plannedCrafts) || 0;
                _planFeedback = {recipeId:String(response.recipeId), kind:'success',
                    text:savedCount > 0
                        ? '已保存，商城按此数量高亮。'
                        : '已取消标记。'};
                toast(savedCount > 0 ? '待合成数量已设为 ' + savedCount + '；相关商店材料将高亮。'
                    : '已取消待合成标记。', 'success');
                renderCatalog({preserveScroll:true, forceItemRender:true});
                renderDetail();
                refreshControls();
                return;
            }
            if (isWriteAmbiguous(response, dispatched)
                    || requiresAuthorityRefresh(response)) {
                _needsRefresh = true;
                _planFeedback = {recipeId:String(recipe.recipeId), kind:'pending',
                    text:'正在核对标记结果…'};
                toast(isWriteAmbiguous(response, dispatched)
                    ? '标记结果尚未确认，正在重新同步。'
                    : errorMessage(response.error), 'warning', {code:response.error, domain:'crafting'});
                refreshSnapshot(preferred, preferredCount);
                return;
            }
            _planFeedback = {recipeId:String(recipe.recipeId), kind:'error',
                text:'标记未保存：' + errorMessage(response.error)};
            toast(errorMessage(response.error), 'error', {code:response.error, domain:'crafting'});
            renderDetail();
            refreshControls();
        });
        issuing = false;
        if (!callId) {
            _planBusy = false;
            _planFeedback = {recipeId:String(recipe.recipeId), kind:'error',
                text:'标记未保存：启动器连接不可用。'};
            renderDetail();
            refreshControls();
            return false;
        }
        return true;
    }

    function setCraftCount(value) {
        var recipe = findRecipe(_selectedIndex);
        if (_busy || _planBusy || _organizerBusy || _remoteBuyBusy || _procurementNavigation
                || _nestedRecipeNavigation
                || _needsReconcile || _needsRefresh
                || !recipe || recipe.batchEligible !== true) return false;
        var next = Math.max(1, Math.min(99, Math.floor(Number(value) || 1)));
        if (next === _craftCount) return false;
        _queuedCommitIntent = null;
        _craftCount = next;
        if (_selectedIndex >= 0 && _category) {
            _recipeDraftCounts[recipeDraftKey(_category, _selectedIndex)] = next;
        }
        requestPreview();
        return true;
    }

    function ownedSummaryText(owned) {
        owned = owned || {};
        var parts = [];
        function add(label, value) {
            value = Number(value || 0);
            if (value > 0) parts.push(label + ' ' + formatNumber(value));
        }
        add('背包', owned.bag);
        add('快捷栏', owned.drug);
        add('已装备', owned.equipped);
        add('战备箱', owned.battleBox);
        add('材料栏', owned.material);
        add('情报栏', owned.information);
        return '当前总持有 ' + formatNumber(owned.total)
            + (parts.length ? '（' + parts.join(' · ') + '）' : '');
    }

    function ownedInlineText(owned) {
        owned = owned || {};
        var parts = [];
        function add(label, value) {
            value = Number(value || 0);
            if (value > 0) parts.push(label + ' ' + formatNumber(value));
        }
        add('背包', owned.bag);
        add('快捷栏', owned.drug);
        add('已装备', owned.equipped);
        add('战备箱', owned.battleBox);
        add('材料栏', owned.material);
        add('情报栏', owned.information);
        return '持有 ' + formatNumber(owned.total)
            + (parts.length ? '（' + parts.join(' · ') + '）' : '');
    }

    function outputMetaSegments(output, owned, summary) {
        output = output || {};
        var equipment = output.itemKind === 'equipment';
        var segments = [];
        if (equipment) {
            segments.push({kind:'level', text:'需求等级 ' + Number(output.requiredLevel || 0)});
        } else if (summary && summary.isMultiUnit) {
            segments.push({kind:'quantity',
                text:summary.craftCount > 1
                    ? ('单次 ×' + summary.unitQuantity + ' · 产出 ×' + summary.totalQuantity)
                    : ('单次产出 ×' + summary.unitQuantity)});
        } else {
            var qty = summary ? summary.totalQuantity : Number(output.quantity || output.value || 1);
            segments.push({kind:'quantity', text:'产出 ×' + qty});
        }
        segments.push({kind:'owned', text:ownedInlineText(owned)});
        var enhancement = Number(output.enhancementLevel || 1);
        if (equipment && enhancement > 1) {
            segments.push({kind:'enhancement', text:'强化 +' + enhancement});
        }
        return segments;
    }

    function detailMetaText(snapshot) {
        var note = snapshot && snapshot.note ? String(snapshot.note) : '';
        return note || '提交前会再次校验材料与费用';
    }

    function samePreviewIntent(left, right) {
        return !!left && !!right
            && left.generation === right.generation
            && left.category === right.category
            && left.recipeIndex === right.recipeIndex
            && left.craftCount === right.craftCount
            && sameJson(left.technique || null, right.technique || null)
            && !!left.useBattleBox === !!right.useBattleBox
            && left.reconcileEpoch === right.reconcileEpoch
            && left.isReconcileProbe === right.isReconcileProbe
            && sameIntentRevision(left.revision, right.revision);
    }

    function authorityRevision(value) {
        if (!value || typeof value !== 'object') return null;
        var keys = ['revision', 'stateRevision', 'snapshotRevision'];
        for (var i = 0; i < keys.length; i++) {
            if (!Object.prototype.hasOwnProperty.call(value, keys[i])) continue;
            var revision = Number(value[keys[i]]);
            if (isFinite(revision)) return revision;
        }
        return null;
    }

    function sameIntentRevision(left, right) {
        if (left == null || right == null) return left == null && right == null;
        return Number(left) === Number(right);
    }

    function matchesExpectedRevision(expected, actual) {
        return expected == null || actual != null && Number(expected) === Number(actual);
    }

    function responseMatchesPreviewIntent(response, intent) {
        return !!response
            && String(response.category || '') === intent.category
            && Number(response.recipeIndex) === intent.recipeIndex
            && Number(response.craftCount) === intent.craftCount
            && sameJson(response.technique || null, intent.technique || null)
            && (response.useBattleBox === true) === !!intent.useBattleBox
            && matchesExpectedRevision(intent.revision, authorityRevision(response));
    }

    function previewMatchesCurrent() {
        if (!_preview) return false;
        return responseMatchesPreviewIntent(_preview, {
            category:_category,
            recipeIndex:_selectedIndex,
            craftCount:_craftCount,
            technique:CraftingRuntime.standardRecipeTechnique(findRecipe(_selectedIndex)),
            useBattleBox:_useBattleBox && battleBoxAccessible(),
            revision:authorityRevision(_snapshot)
        });
    }

    function detailCommitStatus(selected, preview, previewCurrent) {
        if (!selected) return '请先选择配方';
        if (_needsReconcile) return '状态需要重新核对，暂不可提交';
        if (_needsRefresh) return '配方状态已变化，正在重新同步';
        if (_nestedRecipeNavigation) return '正在定位嵌套合成配方';
        if (_busy) return '正在提交，请稍候';
        if (_planBusy) return '正在同步待合成标记';
        if (hasPendingQuantityDraft()) return '请先按 Enter 确认或 Esc 取消份数修改';
        if (_previewBusy && queuedCommitMatchesCurrent()) {
            return '核算完成后将自动合成 ' + _craftCount + ' 份';
        }
        if (_previewBusy) return '正在核算 ' + _craftCount + ' 份；仍可调整数量';
        if (!preview) return '正在准备预览';
        if (!previewCurrent) {
            return '上次核算为 ' + Number(preview.craftCount || 1)
                + ' 份；当前 ' + _craftCount + ' 份尚未核算';
        }
        if (_commitError) return _commitError;
        return preview.canCommit
            ? '可合成 ' + _craftCount + ' 份'
            : errorMessage(preview.blockingError);
    }

    function appendMaterialMetric(note, current, required, valueClass) {
        var currentNode = document.createElement('span');
        currentNode.className = valueClass + ' is-current';
        currentNode.textContent = current;
        var separator = document.createElement('span');
        separator.className = 'crafting-material-status-separator';
        separator.textContent = '/';
        var requiredNode = document.createElement('span');
        requiredNode.className = valueClass + ' is-required';
        requiredNode.textContent = required;
        note.appendChild(currentNode);
        note.appendChild(separator);
        note.appendChild(requiredNode);
    }

    function renderMaterialStatus(note, material, procurement) {
        var owned = Math.max(0, Number(material.owned) || 0);
        var required = Math.max(0, Number(material.required) || 0);
        var usesBattleBox = String(material.storageKind || '').indexOf('battlebox') >= 0;
        if (material.itemKind !== 'equipment' || material.isQuantity) {
            note.className = 'crafting-material-status is-quantity';
            appendMaterialMetric(note, formatNumber(owned), formatNumber(required),
                'crafting-material-quantity-value');
            if (material.consumed === false) {
                var retained = document.createElement('span');
                retained.className = 'crafting-material-retained';
                retained.textContent = ' · 保留';
                note.appendChild(retained);
            } else if (usesBattleBox) {
                var battleBoxTag = document.createElement('span');
                battleBoxTag.className = 'crafting-material-retained';
                battleBoxTag.textContent = ' · 含战备箱';
                note.appendChild(battleBoxTag);
            }
            note.setAttribute('data-material-status', material.enough ? 'ready' : 'quantity-shortage');
            var quantityText = '数量：持有 ' + formatNumber(owned)
                + '，需要 ' + formatNumber(required);
            if (material.consumed === false) quantityText += '；该材料不消耗';
            else if (usesBattleBox) quantityText += '；含已解锁战备箱材料';
            note.setAttribute('aria-label', quantityText);
            return quantityText;
        }

        var totalOwned = procurement ? Math.max(0, Number(procurement.totalOwned) || 0) : owned;
        var requiredEnhancement = procurement
            ? Math.max(0, Number(procurement.requiredEnhancement) || 0) : required;
        if (!requiredEnhancement) requiredEnhancement = Math.max(1, required || 1);
        var totalMaxEnhancement = procurement
            ? Math.max(0, Number(procurement.totalMaxEnhancement) || 0)
            : Math.max(0, Number(material.maxEnhancement) || 0);
        var needsEnhancement = procurement
            ? procurement.needsEnhancement === true
            : totalMaxEnhancement < requiredEnhancement;

        note.className = 'crafting-material-status is-equipment';
        if (material.enough) {
            note.classList.add('is-ready');
            note.textContent = usesBattleBox ? '装备满足 · 含战备箱' : '装备满足';
            note.setAttribute('data-material-status', 'ready');
            var readyText = usesBattleBox
                ? '已持有符合强化要求的装备（含战备箱直扣）'
                : '已持有符合强化要求的装备';
            note.setAttribute('aria-label', readyText);
            return readyText;
        }
        if (totalOwned <= 0) {
            note.classList.add('is-missing');
            note.textContent = '缺少装备';
            note.setAttribute('data-material-status', 'equipment-missing');
            note.setAttribute('aria-label', '未持有所需装备');
            return '未持有所需装备';
        }
        if (needsEnhancement || totalMaxEnhancement < requiredEnhancement) {
            note.classList.add('is-enhancement');
            appendMaterialMetric(note, '+' + totalMaxEnhancement, '+' + requiredEnhancement,
                'crafting-material-enhancement-value');
            note.setAttribute('data-material-status', 'enhancement-shortage');
            var enhancementText = '强化度：当前最高 +' + totalMaxEnhancement
                + '，要求 +' + requiredEnhancement;
            note.setAttribute('aria-label', enhancementText);
            return enhancementText;
        }
        note.classList.add('is-relocate');
        var relocation = typeof WorkbenchComponents !== 'undefined'
            && WorkbenchComponents.ProcurementHighlight
            && typeof WorkbenchComponents.ProcurementHighlight.relocation === 'function'
            ? WorkbenchComponents.ProcurementHighlight.relocation(procurement) : null;
        note.textContent = relocation ? relocation.shortText : '合成前需要移回背包';
        note.setAttribute('data-material-status', 'equipment-relocate');
        note.setAttribute('data-relocation-source', relocation
            ? relocation.source : 'unknown');
        var relocationText = relocation ? relocation.detail
            : '这里只是合成前指引，不会自动移动装备；请将所需装备移回背包后再合成';
        note.setAttribute('aria-label', relocationText);
        return relocationText;
    }

    function buildAnnotationTooltipHtml(value) {
        return '<div class="crafting-simple-tooltip">'
            + escapeHtml(String(value || '')).replace(/\r?\n/g, '<br>') + '</div>';
    }

    function bindAnnotationTooltip(node, value, key, placement) {
        if (!node || !value || typeof PanelTooltip === 'undefined') return;
        var tooltipBinder = _tooltipScope || PanelTooltip;
        if (!tooltipBinder || typeof tooltipBinder.bindAsync !== 'function') return;
        node.removeAttribute('title');
        node.setAttribute('data-crafting-tooltip', String(value));
        tooltipBinder.bindAsync(node, {
            profile:'simple-tooltip',
            key:'crafting-annotation:' + String(key || value),
            item:String(value),
            renderBasic:buildAnnotationTooltipHtml,
            placement:placement || 'left'
        });
    }

    function renderMaterialRow(material) {
        var row = document.createElement('div'); row.className = 'crafting-material-row ' + (material.enough ? 'ok' : 'bad');
        row.setAttribute('data-material-name', String(material.name || ''));
        var iconSource = document.createElement('span');
        iconSource.innerHTML = iconHtml(material.icon, 'kshop-icon');
        var icon = iconSource.firstElementChild;
        if (!icon) {
            icon = document.createElement('span');
            icon.className = 'kshop-icon-placeholder';
        }
        icon.classList.add('crafting-material-icon');
        var copy = document.createElement('span'); copy.className = 'crafting-material-copy';
        var name = document.createElement('b'); name.textContent = material.displayName || '未命名材料';
        var note = document.createElement('small');
        var procurement = material.procurement || null;
        var noteTooltipText = renderMaterialStatus(note, material, procurement);
        copy.appendChild(name); copy.appendChild(note);
        var sourceActions = null;
        if (!material.enough && Array.isArray(material.craftingSources)
                && material.craftingSources.length) {
            sourceActions = document.createElement('span');
            sourceActions.className = 'crafting-material-source-actions';
            material.craftingSources.forEach(function(source) {
                if (!source) return;
                var craftingButton = document.createElement('button');
                craftingButton.type = 'button';
                craftingButton.className = 'workbench-mode-btn crafting-material-shop-btn '
                    + 'crafting-material-crafting-btn';
                craftingButton.setAttribute('data-procurement-source', 'crafting');
                craftingButton.setAttribute('data-crafting-category', String(source.category || ''));
                craftingButton.setAttribute('data-crafting-recipe-index', String(source.recipeIndex));
                craftingButton.setAttribute('data-crafting-recipe-id', String(source.recipeId || ''));
                craftingButton.textContent = '🔧︎';
                var pending = nestedRecipeTargetMatches(_nestedRecipeNavigation, material, source);
                var canNavigate = canRequestNestedRecipe(material, source);
                craftingButton.disabled = !canNavigate;
                if (pending) craftingButton.setAttribute('aria-busy', 'true');
                var targetLabel = String(source.category || '') + ' · '
                    + String(source.title || material.displayName || material.name || '目标配方');
                craftingButton.setAttribute('aria-label', pending
                    ? '正在定位合成配方：' + targetLabel
                    : '前往合成：' + String(material.displayName || material.name)
                        + '，' + targetLabel);
                craftingButton.addEventListener('click', function() {
                    requestNestedRecipeNavigation(material, source, craftingButton);
                });
                bindAnnotationTooltip(craftingButton,
                    (pending ? '正在定位 · ' : '前往合成 · ') + targetLabel,
                    'crafting-source:' + String(source.recipeId || '')
                        + ':' + String(source.recipeIndex));
                sourceActions.appendChild(craftingButton);
            });
            if (!sourceActions.childNodes.length) sourceActions = null;
        }
        var procurementSummary = typeof WorkbenchComponents !== 'undefined'
            && WorkbenchComponents.ProcurementHighlight
            ? WorkbenchComponents.ProcurementHighlight.summary(procurement) : null;
        if (procurementSummary && !(material.enough && procurementSummary.kind === 'relocate')) {
            row.classList.add(procurementSummary.kind === 'obtain'
                ? 'procurement-needed' : 'procurement-relocate');
            note.classList.add('crafting-material-procurement-note');
            var fullProcurementText = procurementSummary.shortText
                + (procurementSummary.detail ? '\n' + procurementSummary.detail : '');
            if (procurementSummary.kind === 'relocate'
                    && note.getAttribute('data-material-status') === 'equipment-relocate') {
                noteTooltipText = procurementSummary.detail;
            } else noteTooltipText += '\n' + fullProcurementText;
            if (procurementSummary.kind === 'obtain') {
                if (!sourceActions) {
                    sourceActions = document.createElement('span');
                    sourceActions.className = 'crafting-material-source-actions';
                }
                (procurement.sources || []).forEach(function(source) {
                    if (!source) return;
                    if (source.kind === 'npcshop') {
                        var shopButton = document.createElement('button');
                        shopButton.type = 'button';
                        shopButton.className = 'workbench-mode-btn crafting-material-shop-btn';
                        shopButton.setAttribute('data-procurement-source', 'npcshop');
                        var canNavigate = canRequestRecipeShopNavigation(material, source);
                        var directNavigation = hasDirectRecipeShopNavigation();
                        var destination = String(source.label || source.shopId || '金币商店');
                        var shopStateText = canNavigate ? '前往购买'
                            : directNavigation ? '核算中…' : '需摩托车';
                        shopButton.setAttribute('data-shop-label', destination);
                        shopButton.setAttribute('data-shop-state', canNavigate ? 'ready'
                            : directNavigation ? 'pending' : 'locked');
                        shopButton.textContent = destination.charAt(0).toUpperCase();
                        var shopImage = document.createElement('img');
                        shopImage.alt = '';
                        shopImage.setAttribute('aria-hidden', 'true');
                        shopButton.appendChild(shopImage);
                        shopButton.disabled = !canNavigate;
                        shopButton.setAttribute('aria-label', canNavigate
                            ? '前往 ' + destination
                                + ' 购买 ' + String(material.displayName || material.name)
                            : directNavigation
                                ? destination + ' 商店来源正在核算，请稍候'
                                : '需要摩托车或越野车基建，才能直接前往 '
                                    + destination + ' 购买 '
                                    + String(material.displayName || material.name));
                        shopButton.addEventListener('click', function() {
                            requestRecipeShopNavigation(material, source, shopButton);
                        });
                        bindAnnotationTooltip(shopButton, destination + ' · ' + shopStateText,
                            'shop:' + String(source.shopId || destination));
                        if (typeof ShopPortraits !== 'undefined' && ShopPortraits
                                && typeof ShopPortraits.mount === 'function') {
                            try {
                                var portraitMount = ShopPortraits.mount(
                                    shopButton, shopImage, source.shopId);
                                if (portraitMount && typeof portraitMount.catch === 'function') {
                                    portraitMount.catch(function() {});
                                }
                            } catch (ignore) {}
                        }
                        sourceActions.appendChild(shopButton);
                    } else if (source.kind === 'kshop') {
                        var kshopButton = document.createElement('button');
                        kshopButton.type = 'button';
                        kshopButton.className = 'workbench-mode-btn crafting-material-shop-btn';
                        kshopButton.setAttribute('data-procurement-source', 'kshop');
                        var canOpenKShop = canRequestRecipeShopNavigation(material, source);
                        var directKShopNavigation = hasDirectRecipeShopNavigation();
                        var kshopStateText = canOpenKShop ? '前往购买'
                            : directKShopNavigation ? '核算中…' : '需摩托车';
                        kshopButton.setAttribute('data-shop-label', 'K 点商城');
                        kshopButton.setAttribute('data-shop-state', canOpenKShop ? 'ready'
                            : directKShopNavigation ? 'pending' : 'locked');
                        kshopButton.classList.add('crafting-material-kshop-btn');
                        kshopButton.textContent = 'K';
                        kshopButton.disabled = !canOpenKShop;
                        kshopButton.setAttribute('aria-label', canOpenKShop
                            ? '前往 K 点商城购买 '
                                + String(material.displayName || material.name)
                            : directKShopNavigation
                                ? 'K 点商城来源正在核算，请稍候'
                                : '需要摩托车或越野车基建，才能直接前往 K 点商城');
                        kshopButton.addEventListener('click', function() {
                            requestRecipeShopNavigation(material, source, kshopButton);
                        });
                        bindAnnotationTooltip(kshopButton, 'K 点商城 · ' + kshopStateText,
                            'shop:kshop');
                        sourceActions.appendChild(kshopButton);
                    }
                });
                if (!sourceActions.childNodes.length) sourceActions = null;
            } else if (procurementSummary.kind === 'relocate'
                    && Number(procurement && procurement.battleBoxOwned || 0) > 0) {
                if (!sourceActions) {
                    sourceActions = document.createElement('span');
                    sourceActions.className = 'crafting-material-source-actions';
                }
                var relocateBtn = document.createElement('button');
                relocateBtn.type = 'button';
                relocateBtn.className = 'workbench-mode-btn crafting-material-relocate-btn';
                relocateBtn.textContent = '去取出';
                relocateBtn.setAttribute('aria-label', '打开战备箱取出 ' + String(material.displayName || material.name));
                relocateBtn.setAttribute('data-audio-cue', 'navigate');
                relocateBtn.addEventListener('click', function() {
                    openOrganizer(collectBattleBoxGaps());
                });
                sourceActions.appendChild(relocateBtn);
            }
        }
        row.appendChild(icon); row.appendChild(copy);
        if (sourceActions) row.appendChild(sourceActions);
        if (material.enough) {
            var mark = document.createElement('span');
            mark.className = 'crafting-material-mark';
            mark.textContent = '✓';
            row.appendChild(mark);
        }
        bindAnnotationTooltip(note, noteTooltipText, 'material:' + String(material.name || ''));
        bindTooltip(row, material); return row;
    }

    function canOpenManualBar(recipe) {
        return !!recipe && _mode === 'recipes' && _category === '调酒'
            && typeof BartendingPanel !== 'undefined' && !(_busy || _previewBusy || _planBusy
                || _organizerBusy || _remoteBuyBusy || _procurementNavigation || _nestedRecipeNavigation
                || _needsReconcile || _needsRefresh || hasPendingQuantityDraft()) && previewMatchesCurrent();
    }

    // Keep the same Host panel owner. A view transition retires the generic read token;
    // only the bar's manually matched mix can acquire a token for serving a drink.
    function openManualBar(recipe) {
        var el = _shellEl, instance = _panelInstanceId;
        var ref = {category:_category, recipeIndex:_selectedIndex, recipeId:recipe.recipeId,
            craftCount:_craftCount, useBattleBox:_useBattleBox && battleBoxAccessible(),
            mixState:{inspectedIndex:_selectedIndex}};
        var material = _materialRecipeReturn && {materialName:_materialRecipeReturn.materialName,
            canReturnCharacterBuild:_canReturnCharacterBuild};
        cleanup();
        if (_shell) { _shell.destroy(); _shell = null; }
        return onOpen(el, {category:ref.category, panelInstanceId:instance, preferredRecipeIndex:ref.recipeIndex,
            preferredCraftCount:ref.craftCount}, {barReference:ref, materialReturn:material});
    }

    function commitCraft(event) {
        if (event && event.detail > 1) return;
        if (hasPendingQuantityDraft()) return;
        if (_category === '调酒') {
            var recipe = findRecipe(_selectedIndex);
            if (canOpenManualBar(recipe)) openManualBar(recipe);
            return;
        }
        if (_previewBusy) {
            if (canQueueCommitNow(findRecipe(_selectedIndex))) {
                _queuedCommitIntent = {
                    generation:_generation,
                    category:_category,
                    recipeIndex:_selectedIndex,
                    craftCount:_craftCount,
                    useBattleBox:_useBattleBox && battleBoxAccessible()
                };
                _commitError = '';
                renderDetail();
                refreshControls();
            }
            return;
        }
        if (_busy || _planBusy || _remoteBuyBusy || _procurementNavigation
                || _nestedRecipeNavigation
                || _needsReconcile || _needsRefresh || !previewMatchesCurrent()
                || !_preview.canCommit || !_preview.craftToken || !_preview.acceptedPlan) return;
        _queuedCommitIntent = null;
        _busy = true; _commitError = ''; refreshControls(); renderDetail();
        var preferred = _selectedIndex, preferredCount = _craftCount;
        var expectedAcceptedPlan = _preview.acceptedPlan;
        var expectedReturnedMods = Array.isArray(_preview.returnedMods) ? _preview.returnedMods : null;
        var issuing = true;
        var callId = request('commit', {category:_category, expectedCraftToken:_preview.craftToken}, function(response) {
            var dispatched = !issuing;
            _busy = false;
            // 权威结果音在响应回调播放，附带的 toast 保持静默（契约 §5.3/§6）
            if (response.success) {
                var actualReturnedMods = Array.isArray(response.returnedMods) ? response.returnedMods : null;
                if (!sameJson(response.acceptedPlan, expectedAcceptedPlan)
                        || !sameJson(actualReturnedMods, expectedReturnedMods)) {
                    enterNeedsReconcile();
                    toast('合成结果与预览不一致，正在确认实际结果。', 'warning', {silent:true});
                    cue('unknown');
                    requestPreview(); return;
                }
                var modSuffix = (actualReturnedMods && actualReturnedMods.length)
                    ? '（已自动卸下返还插件至材料栏）' : '';
                var toastText = (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                    && typeof CraftingWorkshopSession.formatCraftedToast === 'function')
                    ? CraftingWorkshopSession.formatCraftedToast('已合成 ', response.crafted, '')
                    : ('已合成 ' + response.crafted.displayName
                        + (response.crafted.itemKind !== 'equipment' && Number(response.crafted.quantity) > 0
                            ? (' ×' + Math.floor(Number(response.crafted.quantity))) : ''));
                toast(toastText + modSuffix, 'success', {silent:true});
                cue('success');
                if (_detailPresenter && _detailPresenter.root && typeof Workbench !== 'undefined'
                        && Workbench && typeof Workbench.triggerMotionClass === 'function') {
                    Workbench.triggerMotionClass(_detailPresenter.root, 'wb-commit-settled');
                }
                _preview = null; clearPreviewCheckpoint(); refreshSnapshot(preferred, preferredCount); return;
            }
            if (isWriteAmbiguous(response, dispatched)) {
                enterNeedsReconcile(); toast('提交结果尚未确认，正在重新同步。', 'warning', {silent:true});
                cue('unknown');
                requestPreview();
            } else if (requiresAuthorityRefresh(response)) {
                toast(errorMessage(response.error), 'error', {silent:true, code:response.error, domain:'crafting'}); cue('rejected'); _preview = null; clearPreviewCheckpoint();
                _needsRefresh = true; refreshSnapshot(preferred, preferredCount); return;
            } else {
                _commitError = errorMessage(response.error);
                toast(_commitError, 'error', {silent:true, code:response.error, domain:'crafting'}); cue('rejected');
            }
            renderDetail(); refreshControls();
        });
        issuing = false;
        if (!callId) { _busy = false; renderDetail(); refreshControls(); }
    }

    function remoteBuySelectionMatches(payload, recipeId) {
        var recipe = findRecipe(_selectedIndex);
        return _mode === 'recipes' && recipe && recipe.recipeId === recipeId
            && _category === payload.category && _selectedIndex === payload.recipeIndex
            && _craftCount === payload.craftCount && previewMatchesCurrent()
            && (_useBattleBox && battleBoxAccessible()) === (payload.useBattleBox === true)
            && sameJson(_preview.technique, payload.technique);
    }

    function requestRemoteBuyPreview() {
        if (_busy || _previewBusy || _planBusy || _organizerBusy || _remoteBuyBusy
                || _procurementNavigation || _nestedRecipeNavigation
                || _needsReconcile || _needsRefresh || !_category || _selectedIndex < 0
                || !previewMatchesCurrent()) return false;
        var recipe = findRecipe(_selectedIndex);
        if (!recipe) return false;
        var payload = {
            v:1,
            category:_category,
            recipeIndex:_selectedIndex,
            craftCount:_craftCount
        };
        if (_preview && _preview.technique) payload.technique = _preview.technique;
        if (_useBattleBox && battleBoxAccessible()) payload.useBattleBox = true;
        _remoteBuyBusy = true; renderDetail(); refreshControls();
        var generation = _generation;
        var recipeId = recipe.recipeId;
        var callId = request('remoteBuyPreview', payload, function(response) {
            if (generation !== _generation) return;
            _remoteBuyBusy = false;
            if (!remoteBuySelectionMatches(payload, recipeId)) {
                renderDetail(); refreshControls(); return;
            }
            if (!response || !response.success) {
                toast(errorMessage(response && response.error), 'error', {code:response && response.error, domain:'crafting'});
                cue('rejected');
                renderDetail(); refreshControls();
                return;
            }
            renderDetail(); refreshControls();
            openRemoteBuyModal(response, payload, recipeId);
        });
        if (!callId) { _remoteBuyBusy = false; renderDetail(); refreshControls(); return false; }
        return true;
    }

    function formatRemoteBuyDetailLines(quote) {
        var lines = [];
        var buyList = quote.purchasableItems || [];
        var cantList = quote.unpurchasableItems || [];
        if (buyList.length) {
            lines.push('【可远程代购清单】');
            for (var i = 0; i < buyList.length; i++) {
                var item = buyList[i];
                lines.push('・' + item.displayName + ' ×' + formatNumber(item.quantity)
                    + '（' + item.shopLabel + ' · 单价 ' + formatNumber(item.unitPrice)
                    + ' 金币，小计 ' + formatNumber(item.lineTotal) + ' 金币）');
            }
            lines.push('');
            var rateNote = quote.buyRatePermille !== 1000
                ? '（含当前商店倍率 ' + (quote.buyRatePermille / 10).toFixed(1).replace(/\.0$/, '') + '%）'
                : '';
            lines.push('材料原价小计：' + formatNumber(quote.baseTotal) + ' 金币' + rateNote);
            lines.push('免跑腿费（+30% 向上取整）：' + formatNumber(quote.errandFee) + ' 金币');
            lines.push('合计需支付：' + formatNumber(quote.totalCost) + ' 金币（当前持有 '
                + formatNumber(quote.balance) + ' 金币）');
        }
        if (cantList.length) {
            if (lines.length) lines.push('');
            lines.push('【无法远程购买的缺失材料】');
            for (var j = 0; j < cantList.length; j++) {
                var cant = cantList[j];
                lines.push('・' + cant.displayName + '（缺 ' + formatNumber(cant.missingQty) + '）：'
                    + cant.reasonLabel);
            }
        }
        return lines.join('\n');
    }

    function remoteBuyModalMessage(quote) {
        var buyList = (quote && quote.purchasableItems) || [];
        var cantList = (quote && quote.unpurchasableItems) || [];
        if (!buyList.length) {
            return '当前缺失材料均无法从已解锁金币 NPC 商店购买，请查看下方原因说明。';
        }
        if (!quote.canAfford) {
            return '材料与 30% 免跑腿费合计需要 ' + formatNumber(quote.totalCost)
                + ' 金币，当前持有金币不足。';
        }
        if (cantList.length) {
            return '将为您从已解锁 NPC 商店代购以上可买材料（其余不可购项保留缺口）。';
        }
        return '将为您从已解锁 NPC 商店补齐全部缺失材料，并按材料价格另收 30% 免跑腿费。';
    }

    function openRemoteBuyModal(quote, previewPayload, recipeId) {
        if (!_shell || typeof _shell.openModal !== 'function') return;
        var message = remoteBuyModalMessage(quote);
        var actions = quote.canCommit === true
            ? [
                {id:'cancel', label:'取消'},
                {id:'confirm', label:'确认支付 ' + formatNumber(quote.totalCost) + ' 金币',
                    primary:true, audioCue:'activate',
                    onSelect:function() { commitRemoteBuy(quote, previewPayload, recipeId); }}
            ]
            : [{id:'close', label:'知道了', primary:true}];
        var modal = _shell.openModal({
            kind:quote.canCommit ? 'confirm' : 'notice',
            kicker:'合成材料代购 · 免跑腿服务',
            title:'补齐所需材料',
            message:message,
            detail:formatRemoteBuyDetailLines(quote),
            actions:actions
        });
        var detailNode = modal && modal.dialog && modal.dialog.querySelector('.workbench-modal-detail');
        if (detailNode) detailNode.style.whiteSpace = 'pre-line';
    }

    function commitRemoteBuy(quote, previewPayload, recipeId) {
        if (_busy || _previewBusy || _planBusy || _organizerBusy || _remoteBuyBusy
                || _procurementNavigation || _nestedRecipeNavigation || _needsReconcile || _needsRefresh
                || !quote || !quote.quoteToken || !remoteBuySelectionMatches(previewPayload, recipeId)) return;
        _remoteBuyBusy = true; _commitError = ''; refreshControls(); renderDetail();
        var preferred = previewPayload.recipeIndex, preferredCount = previewPayload.craftCount;
        var commitPayload = {
            v:1,
            category:previewPayload.category,
            recipeIndex:previewPayload.recipeIndex,
            craftCount:previewPayload.craftCount,
            expectedQuoteToken:quote.quoteToken
        };
        if (previewPayload.technique) commitPayload.technique = previewPayload.technique;
        if (previewPayload.useBattleBox) commitPayload.useBattleBox = true;
        var issuing = true;
        var callId = request('remoteBuyCommit', commitPayload, function(response) {
            var dispatched = !issuing;
            _remoteBuyBusy = false;
            if (response && response.success) {
                toast('已补齐 ' + response.purchasedItems.length + ' 项材料，花费 '
                    + formatNumber(response.totalCost) + ' 金币', 'success', {silent:true});
                cue('success');
                _preview = null; clearPreviewCheckpoint();
                refreshSnapshot(preferred, preferredCount);
                return;
            }
            if (isWriteAmbiguous(response, dispatched)) {
                enterNeedsReconcile();
                toast('补齐材料结果尚未确认，正在重新同步。', 'warning', {silent:true});
                cue('unknown');
                requestPreview();
            } else if (requiresAuthorityRefresh(response)) {
                toast(errorMessage(response && response.error), 'error', {silent:true, code:response && response.error, domain:'crafting'});
                cue('rejected');
                _preview = null; clearPreviewCheckpoint(); _needsRefresh = true;
                refreshSnapshot(preferred, preferredCount);
                return;
            } else {
                toast(errorMessage(response && response.error), 'error', {silent:true, code:response && response.error, domain:'crafting'});
                cue('rejected');
            }
            renderDetail(); refreshControls();
        });
        issuing = false;
        if (!callId) { _remoteBuyBusy = false; renderDetail(); refreshControls(); }
    }

    function refreshSnapshot(preferredIndex, preferredCount) {
        if (!_category) return false;
        _shell.setStatus('同步中', 'loading');
        if (_retryButton) _retryButton.disabled = true;
        var generation = _generation, previousIndex = _selectedIndex;
        return !!request('snapshot', {category:_category}, function(response) {
            if (generation !== _generation || _mode !== 'recipes') return;
            if (!response.success) {
                if (requiresReconcile(response)) {
                    _preview = null; clearPreviewCheckpoint(); enterNeedsReconcile(); _needsRefresh = false;
                } else if (!_needsReconcile) _needsRefresh = true;
                toast(errorMessage(response.error), 'error', {code:response.error, domain:'crafting'}); renderDetail(); refreshControls(); return;
            }
            var wasInitial = !_snapshot;
            _snapshot = response; _needsRefresh = false; applyBalance(response.balance);
            var shopReturn = _pendingShopReturn;
            _pendingShopReturn = null;
            if (shopReturn) {
                var returnMatch = (response.recipes || []).find(function(recipe) {
                    return recipe && Number(recipe.recipeIndex) === shopReturn.recipeIndex
                        && String(recipe.recipeId || '') === shopReturn.recipeId;
                });
                if (returnMatch) {
                    preferredIndex = Number(returnMatch.recipeIndex);
                    preferredCount = shopReturn.craftCount;
                    _useBattleBox = shopReturn.useBattleBox === true;
                    _filterPath = Array.isArray(shopReturn.filterPath) ? shopReturn.filterPath.slice() : [];
                    _craftableOnly = shopReturn.craftableOnly === true;
                    _searchQuery = String(shopReturn.searchQuery || '');
                } else {
                    shopReturn = null;
                    _filterPath = []; _craftableOnly = false; _searchQuery = ''; _useBattleBox = false;
                    preferredIndex = NaN; preferredCount = 1;
                }
                if (_searchInputEl) _searchInputEl.value = _searchQuery;
                if (_searchClearEl) _searchClearEl.hidden = !_searchQuery;
            } else if (wasInitial && Workbench && Workbench.PanelPrefs && _category) {
                var savedCraftableOnly = Workbench.PanelPrefs.read('crafting', 'craftableOnly:' + _category, false) === true;
                if (savedCraftableOnly && (response.recipes || []).some(function(r) { return r && r.canCraftOne === true; })) {
                    _craftableOnly = true;
                }
            }
            rebuildFilterTree();
            if (!battleBoxAccessible()) _useBattleBox = false;
            var recipes = response.recipes || [], visible = filteredRecipes(recipes);
            var next = Number(preferredIndex);
            if (isNaN(next) || next < 0 || !visible.some(function(recipe) { return Number(recipe.recipeIndex) === next; })) {
                next = visible.length ? Number(visible[0].recipeIndex) : -1;
            }
            var selectionChanged = next !== previousIndex;
            _selectedIndex = next;
            var selectedRecipe = findRecipe(next);
            _craftCount = selectedRecipe && selectedRecipe.batchEligible === true
                ? Math.max(1, Math.min(99, Math.floor(Number(preferredCount) || 1))) : 1;
            _preview = null; _stalePreview = null; _queuedCommitIntent = null; clearPreviewCheckpoint();
            renderCatalog({preserveScroll:!selectionChanged});
            renderDetail({preserveScroll:!selectionChanged});
            if (shopReturn) {
                var catScrollEl = _catalogView && _catalogView.root && _catalogView.root.querySelector
                    ? (_catalogView.root.querySelector('.workbench-pane-body, [data-scroll-region], .crafting-catalog-grid') || _catalogView.root) : null;
                if (catScrollEl && shopReturn.scrollTop > 0) catScrollEl.scrollTop = shopReturn.scrollTop;
                if (_detailPresenter && _detailPresenter.scroller && shopReturn.detailScrollTop > 0) {
                    _detailPresenter.scroller.scrollTop = shopReturn.detailScrollTop;
                }
            }
            if (next >= 0) requestPreview(); else refreshControls();
        });
    }

    function refreshMaterialsSnapshot(preferredName) {
        if (_materialShopNavigation) return false;
        invalidateMaterialUseIntent(true);
        _shell.setStatus('同步中', 'loading');
        setMaterialsMetric('loading');
        if (_materials && typeof _materials.setCatalogLoading === 'function') {
            _materials.setCatalogLoading();
        }
        if (_retryButton) _retryButton.disabled = true;
        _previewBusy = true;
        var generation = _generation;
        var snapshotIntent = ++_materialSnapshotIntentGeneration;
        ++_materialRequestSeq;
        var requestedVersion = _materialSessionVersion || 2;
        return !!request('materials', {v:requestedVersion}, function(response) {
            if (generation !== _generation || snapshotIntent !== _materialSnapshotIntentGeneration
                    || _mode !== 'materials') return;
            _previewBusy = false;
            if (!response.success) {
                _needsRefresh = true;
                setMaterialsMetric('error');
                if (_materials) _materials.setCatalogError(errorMessage(response.error));
                toast(errorMessage(response.error), 'error', {code:response.error, domain:'crafting'});
                refreshControls();
                return;
            }
            var responseVersion = Number(response.v);
            if ((responseVersion !== 1 && responseVersion !== 2)
                    || _materialSessionVersion && responseVersion !== _materialSessionVersion) {
                _needsRefresh = true;
                setMaterialsMetric('error');
                if (_materials) _materials.setCatalogError('界面与游戏版本不一致，请关闭后重新打开。');
                toast('界面与游戏版本不一致，请关闭后重新打开。', 'error', {code:'version_mismatch', domain:'crafting'});
                refreshControls();
                return;
            }
            if (!_materialSessionVersion) _materialSessionVersion = responseVersion;
            _materialSnapshotId = responseVersion === 2 ? String(response.snapshotId || '') : '';
            _snapshot = response;
            _needsRefresh = false;
            if (_materials) _materials.setSnapshot(response, preferredName);
            setMaterialsMetric('ready', response.materials);
            refreshControls();
        });
    }

    function requestMaterialDetail(itemName) {
        if (_materialShopNavigation || _mode !== 'materials'
                || !itemName || !_materialSessionVersion) return false;
        invalidateMaterialUseIntent(true);
        var generation = _generation;
        var snapshotIntent = _materialSnapshotIntentGeneration;
        var snapshotId = _materialSnapshotId;
        var requestSeq = ++_materialRequestSeq;
        _previewBusy = true;
        refreshControls();
        var payload = {v:_materialSessionVersion, itemName:String(itemName)};
        if (_materialSessionVersion === 2) payload.snapshotId = snapshotId;
        return !!request('materialDetail', payload, function(response) {
            if (generation !== _generation || requestSeq !== _materialRequestSeq
                    || snapshotIntent !== _materialSnapshotIntentGeneration
                    || snapshotId !== _materialSnapshotId || _mode !== 'materials') return;
            _previewBusy = false;
            if (!_materials || _materials.getSelectedName() !== String(itemName)) {
                refreshControls();
                return;
            }
            if (!response.success) {
                var requiresCatalogRefresh = response.error === 'stale_snapshot';
                if (requiresCatalogRefresh) _needsRefresh = true;
                if (_materials) _materials.setDetailError(
                    errorMessage(response.error), !requiresCatalogRefresh);
                toast(errorMessage(response.error), 'error', {code:response.error, domain:'crafting'});
            } else if (_materials) {
                if (!_materials.setDetail(response)) {
                    _needsRefresh = true;
                    _materials.setDetailError('材料详情与当前目录不一致，请重新同步。', false);
                    toast('材料详情与当前目录不一致，请重新同步。', 'warning');
                }
            }
            refreshControls();
        });
    }

    function materialUseTuple(use) {
        return {
            category:String(use && use.category || ''),
            recipeIndex:Number(use && use.recipeIndex),
            productName:String(use && use.productName || ''),
            displayName:String(use && use.displayName || ''),
            itemKind:String(use && use.itemKind || ''),
            recipeOrigin:use && use.recipeOrigin === 'craft_source' ? 'craft_source' : 'use',
            sourceKey:use && use.recipeOrigin === 'craft_source' ? String(use.sourceKey || '') : ''
        };
    }

    function materialUseTargetIsCurrent(kind, tuple) {
        if (!_materials || !tuple) return false;
        if (kind === 'inspect') {
            return _materials.isCurrentUse(tuple.category, tuple.recipeIndex, tuple.productName);
        }
        return typeof _materials.isCurrentRecipeTarget === 'function'
            && _materials.isCurrentRecipeTarget(tuple.category, tuple.recipeIndex,
                tuple.productName, tuple.recipeOrigin, tuple.sourceKey);
    }

    function invalidateMaterialUseIntent(clearViewState) {
        _recipeSnapshotGeneration++;
        if (_recipeSnapshotCallId && _mux && typeof _mux.cancel === 'function') {
            _mux.cancel(_recipeSnapshotCallId);
        }
        _recipeSnapshotCallId = '';
        _recipeSnapshotIntent = null;
        if (clearViewState !== false && _materials
                && typeof _materials.clearUseAction === 'function') {
            _materials.clearUseAction();
        }
        refreshControls();
    }

    function requestMaterialUseSnapshot(kind, use, opener) {
        kind = kind === 'inspect' ? 'inspect' : 'recipe';
        var tuple = materialUseTuple(use);
        if (_materialShopNavigation || _mode !== 'materials'
                || _materialSessionVersion !== 2 || !_materials
                || !_panelInstanceId || !tuple.category || tuple.recipeIndex < 0
                || Math.floor(tuple.recipeIndex) !== tuple.recipeIndex || !tuple.productName
                || kind === 'inspect' && tuple.itemKind !== 'equipment'
                || kind === 'recipe' && (!_materials.canOpenCrafting
                    || !_materials.canOpenCrafting())
                || !materialUseTargetIsCurrent(kind, tuple)) {
            return false;
        }
        invalidateMaterialUseIntent(true);
        var intent = {
            generation:++_recipeSnapshotGeneration,
            lifecycleGeneration:_generation,
            panelInstanceId:_panelInstanceId,
            materialSnapshotId:_materialSnapshotId,
            materialSnapshotIntentGeneration:_materialSnapshotIntentGeneration,
            selectedName:_materials.getSelectedName(),
            kind:kind,
            use:tuple,
            opener:opener,
            callId:''
        };
        _recipeSnapshotIntent = intent;
        if (!_materials.setUseActionPending(tuple, kind)) {
            _recipeSnapshotIntent = null;
            return false;
        }
        refreshControls();
        var snapshotPayload = {category:tuple.category};
        if (kind === 'recipe') snapshotPayload.materialSnapshotId = intent.materialSnapshotId;
        var callId = request('snapshot', snapshotPayload, function(response, entry) {
            completeMaterialUseSnapshot(intent, response, entry && entry.callId);
        });
        if (_recipeSnapshotIntent === intent) {
            intent.callId = String(callId || '');
            _recipeSnapshotCallId = intent.callId;
            if (!callId) {
                failMaterialUseIntent(intent, '最新配方请求未发送；请重试。');
            }
        }
        return !!callId;
    }

    function materialShopNavigationError(error) {
        var messages = {
            invalid_payload:'商店入口数据无效；请重新同步材料档案。',
            stale_source:'材料来源已经变化；请重新同步后再试。',
            navigation_unavailable:'商店导航暂不可用；请重试。',
            access_denied:'请先解锁商人并确认角色与关卡适用；远程访问还需自行车或更高级载具。',
            source_not_settled:'材料档案仍在同步；请稍后重试。',
            admission_failed:'商店暂时无法打开；请重试。',
            timeout:'打开商店超时；请重试。',
            busy:'另一项面板导航正在进行；请稍后重试。'
        };
        return messages[String(error || '')] || (typeof PlayerCopy !== 'undefined' && PlayerCopy
            ? PlayerCopy.text(error, {domain:'crafting', verb:'前往商店', fallback:'暂时无法前往商店；请重试。'})
            : '暂时无法前往商店；请重试。');
    }

    function procurementNavigationError(error) {
        if (String(error || '') === 'access_denied') {
            return '请先解锁商人并确认角色与关卡适用；配方采购还需摩托车或越野车。';
        }
        return materialShopNavigationError(error);
    }

    function requestMaterialShopNavigation(source, opener) {
        source = source || {};
        var selectedName = _materials && _materials.getSelectedName
            ? _materials.getSelectedName() : '';
        var restoreOpenerFocus = document.activeElement === opener;
        if (_materialShopNavigation || _mode !== 'materials'
                || _materialSessionVersion !== 2 || !_materials || !_panelInstanceId
                || _previewBusy || _busy || _organizerBusy || _needsRefresh
                || !_materials.canOpenShop || !_materials.canOpenShop()
                || _recipeSnapshotIntent || source.kind !== 'shop'
                || source.shopAccessMode !== 'full'
                || source.shopAccessReason !== 'indexed_live_match'
                || String(source.itemName || '') !== String(selectedName || '')
                || !_materialSnapshotId || !source.sourceKey
                || !_materials.isShopNavigationTrigger(opener, source.sourceKey)
                || !_materials.setShopNavigationPending(source.sourceKey)) return false;
        var callId = 'craft-material-shop-' + (++_materialShopNavigationSequence);
        var message = CraftingRuntime.createMaterialShopNavigationMessage({
            callId:callId,
            panelInstanceId:_panelInstanceId,
            materialSnapshotId:_materialSnapshotId,
            materialName:selectedName,
            shopId:source.shopId,
            catalogIndex:source.catalogIndex
        });
        if (!message) {
            _materials.setShopNavigationError(source.sourceKey,
                materialShopNavigationError('invalid_payload'));
            refreshControls();
            return false;
        }
        var intent = {
            generation:++_materialShopNavigationGeneration,
            lifecycleGeneration:_generation,
            panelInstanceId:_panelInstanceId,
            materialSnapshotId:_materialSnapshotId,
            materialName:selectedName,
            sourceKey:String(source.sourceKey),
            shopId:String(source.shopId),
            catalogIndex:Number(source.catalogIndex),
            callId:callId,
            opener:opener,
            restoreOpenerFocus:restoreOpenerFocus,
            startedAt:Date.now()
        };
        _materialShopNavigation = intent;
        refreshControls();
        var sent = false;
        try { sent = Bridge.send(message) !== false; }
        catch (_) { sent = false; }
        if (!sent) {
            failMaterialShopNavigation(intent, 'navigation_unavailable');
            return false;
        }
        if (_materialShopNavigation === intent) {
            var elapsed = Math.max(0, Date.now() - intent.startedAt);
            _materialShopNavigationTimer = setTimeout(function() {
                if (_materialShopNavigation === intent) {
                    failMaterialShopNavigation(intent, 'timeout');
                }
            }, Math.max(0, CraftingRuntime.NAVIGATION_WATCHDOG_MS - elapsed));
        }
        return true;
    }

    function materialShopNavigationIsCurrent(intent) {
        return !!intent && _materialShopNavigation === intent
            && intent.generation === _materialShopNavigationGeneration
            && intent.lifecycleGeneration === _generation
            && intent.panelInstanceId === _panelInstanceId
            && intent.materialSnapshotId === _materialSnapshotId
            && _mode === 'materials'
            && _materials && _materials.getSelectedName() === intent.materialName
            && (!Panels.getActive || Panels.getActive() === 'crafting');
    }

    function handleMaterialShopNavigationFailure(data) {
        var intent = _materialShopNavigation;
        if (!materialShopNavigationIsCurrent(intent)
                || !CraftingRuntime.validateMaterialShopNavigationFailure(data, {
                    callId:intent.callId,
                    panelInstanceId:intent.panelInstanceId
                })) return false;
        return failMaterialShopNavigation(intent, data.error);
    }

    function failMaterialShopNavigation(intent, error) {
        if (!materialShopNavigationIsCurrent(intent)) return false;
        var activeBeforeFailure = document.activeElement;
        if (_materialShopNavigationTimer !== null) {
            clearTimeout(_materialShopNavigationTimer);
            _materialShopNavigationTimer = null;
        }
        _materialShopNavigation = null;
        if (_materials) _materials.setShopNavigationError(
            intent.sourceKey, materialShopNavigationError(error));
        refreshControls();
        if (intent.restoreOpenerFocus && intent.opener && intent.opener.isConnected
                && _materials && _materials.isShopNavigationTrigger(
                    intent.opener, intent.sourceKey)
                && (activeBeforeFailure === intent.opener
                    || activeBeforeFailure === document.body
                    || activeBeforeFailure === document.documentElement)) {
            try { intent.opener.focus({preventScroll:true}); }
            catch (_) { intent.opener.focus(); }
        }
        return false;
    }

    function retireMaterialShopNavigation(clearViewState) {
        _materialShopNavigationGeneration++;
        if (_materialShopNavigationTimer !== null) {
            clearTimeout(_materialShopNavigationTimer);
            _materialShopNavigationTimer = null;
        }
        _materialShopNavigation = null;
        if (clearViewState !== false && _materials
                && typeof _materials.clearShopNavigation === 'function') {
            _materials.clearShopNavigation();
        }
    }

    function canRequestRecipeShopNavigation(material, source) {
        var recipe = findRecipe(_selectedIndex);
        var demand = material && material.procurement;
        var direct = hasDirectRecipeShopNavigation();
        if (_mode !== 'recipes' || _procurementNavigation || _nestedRecipeNavigation
                || _materialShopNavigation
                || !recipe || !recipe.recipeId || !material || !demand || !direct
                || _busy || _previewBusy || _planBusy || _organizerBusy || _remoteBuyBusy
                || _needsReconcile || _needsRefresh || !_panelInstanceId
                || !source || (source.kind !== 'npcshop' && source.kind !== 'kshop')
                || Number(demand.obtainMissing) <= 0
                || !Array.isArray(demand.sources)
                || !demand.sources.some(function(candidate) {
                    if (!candidate || candidate.kind !== source.kind
                            || Number(candidate.catalogIndex)
                                !== Number(source.catalogIndex)) return false;
                    return source.kind === 'npcshop'
                        ? candidate.shopId === source.shopId
                        : candidate.entryId === source.entryId
                            && String(candidate.category || '')
                                === String(source.category || '');
                })) return false;
        if (source.kind === 'kshop'
                && (typeof source.entryId !== 'string' || !source.entryId)) return false;
        return true;
    }

    function hasDirectRecipeShopNavigation() {
        return !!(_snapshot && _snapshot.procurement
            && _snapshot.procurement.directShopNavigation === true);
    }

    function requestRecipeShopNavigation(material, source, opener) {
        var recipe = findRecipe(_selectedIndex);
        if (!canRequestRecipeShopNavigation(material, source)) {
            toast('商店来源仍在核算，请稍候再试。', 'warning');
            renderDetail();
            refreshControls();
            return false;
        }
        var intent = {
            generation:++_procurementNavigationGeneration,
            lifecycleGeneration:_generation,
            panelInstanceId:_panelInstanceId,
            category:_category,
            recipeIndex:Number(recipe.recipeIndex),
            recipeId:String(recipe.recipeId),
            materialName:String(material.name || ''),
            shopKind:String(source.kind),
            shopId:String(source.shopId || ''),
            entryId:String(source.entryId || ''),
            kshopCategory:String(source.category || ''),
            catalogIndex:Number(source.catalogIndex),
            opener:opener,
            stage:'navigation',
            requestCallId:'',
            navigationCallId:'craft-procurement-shop-'
                + (++_procurementNavigationSequence)
        };
        if (!intent.materialName || intent.catalogIndex < 0
                || intent.shopKind === 'npcshop' && !intent.shopId
                || intent.shopKind === 'kshop' && !intent.entryId) return false;
        var messageFactory = intent.shopKind === 'kshop'
            ? CraftingRuntime.createProcurementKShopNavigationMessage
            : CraftingRuntime.createProcurementShopNavigationMessage;
        var message = messageFactory({
            callId:intent.navigationCallId,
            panelInstanceId:intent.panelInstanceId,
            materialName:intent.materialName,
            shopId:intent.shopId,
            catalogIndex:intent.catalogIndex,
            entryId:intent.entryId,
            kshopCategory:intent.kshopCategory,
            recipeId:intent.recipeId,
            category:intent.category,
            recipeIndex:intent.recipeIndex
        });
        if (!message) return false;
        if (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.saveReturnContext === 'function') {
            var catalogScroll = _catalogView && _catalogView.root && _catalogView.root.querySelector
                ? (_catalogView.root.querySelector('.workbench-pane-body, [data-scroll-region], .crafting-catalog-grid') || _catalogView.root) : null;
            var detailScroll = _detailPresenter && _detailPresenter.scroller ? _detailPresenter.scroller : null;
            CraftingWorkshopSession.saveReturnContext({
                category: _category,
                recipeId: String(recipe.recipeId),
                recipeIndex: Number(recipe.recipeIndex),
                returnSource: intent.shopKind === 'kshop' ? 'kshop_return' : 'npcshop_return',
                craftCount: _craftCount,
                useBattleBox: _useBattleBox && battleBoxAccessible(),
                scrollTop: catalogScroll ? catalogScroll.scrollTop : 0,
                detailScrollTop: detailScroll ? detailScroll.scrollTop : 0,
                searchQuery: _searchQuery,
                craftableOnly: _craftableOnly,
                filterPath: _filterPath
            });
        }
        _procurementNavigation = intent;
        renderDetail();
        refreshControls();
        var sent = false;
        try { sent = Bridge.send(message) !== false; }
        catch (_) { sent = false; }
        if (!sent) return failProcurementNavigation(intent, 'navigation_unavailable');
        _procurementNavigationTimer = setTimeout(function() {
            if (procurementNavigationIsCurrent(intent)) {
                failProcurementNavigation(intent, 'timeout');
            }
        }, CraftingRuntime.NAVIGATION_WATCHDOG_MS);
        return true;
    }

    function requestDedicatedProcurementNavigation(options) {
        options = options || {};
        var recipe = options.recipe || null;
        var material = options.material || null;
        var source = options.source || null;
        var demand = material && material.procurement;
        var direct = options.directShopNavigation === true;
        if (_mode !== 'recipes' || _procurementNavigation || _nestedRecipeNavigation
                || _materialShopNavigation || !_panelInstanceId
                || !recipe || !recipe.recipeId || !material || !demand || !source
                || (source.kind !== 'npcshop' && source.kind !== 'kshop')) {
            return false;
        }
        if (!direct) {
            toast('需要摩托车或越野车基建，才能直接前往商店采购。', 'warning');
            return false;
        }
        var intent = {
            dedicated: true,
            onSettled: typeof options.onSettled === 'function' ? options.onSettled : null,
            generation: ++_procurementNavigationGeneration,
            lifecycleGeneration: _generation,
            panelInstanceId: _panelInstanceId,
            category: String(options.category || _category || ''),
            recipeIndex: Number(recipe.recipeIndex),
            recipeId: String(recipe.recipeId),
            materialName: String(material.name || ''),
            shopKind: String(source.kind),
            shopId: String(source.shopId || ''),
            entryId: String(source.entryId || ''),
            kshopCategory: String(source.category || ''),
            catalogIndex: Number(source.catalogIndex),
            opener: options.opener || null,
            stage: 'navigation',
            requestCallId: '',
            navigationCallId: 'craft-procurement-shop-' + (++_procurementNavigationSequence)
        };
        if (!intent.materialName || intent.catalogIndex < 0
                || (intent.shopKind === 'npcshop' && !intent.shopId)
                || (intent.shopKind === 'kshop' && !intent.entryId)) return false;
        var messageFactory = intent.shopKind === 'kshop'
            ? CraftingRuntime.createProcurementKShopNavigationMessage
            : CraftingRuntime.createProcurementShopNavigationMessage;
        var message = messageFactory({
            callId: intent.navigationCallId,
            panelInstanceId: intent.panelInstanceId,
            materialName: intent.materialName,
            shopId: intent.shopId,
            catalogIndex: intent.catalogIndex,
            entryId: intent.entryId,
            kshopCategory: intent.kshopCategory,
            recipeId: intent.recipeId,
            category: intent.category,
            recipeIndex: intent.recipeIndex
        });
        if (!message) return false;
        if (options.returnState && typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.saveReturnContext === 'function') {
            CraftingWorkshopSession.saveReturnContext(Object.assign({}, options.returnState, {
                category: intent.category,
                recipeId: intent.recipeId,
                recipeIndex: intent.recipeIndex,
                returnSource: intent.shopKind === 'kshop' ? 'kshop_return' : 'npcshop_return',
                useBattleBox: _useBattleBox
            }));
        }
        _procurementNavigation = intent;
        var sent = false;
        try { sent = Bridge.send(message) !== false; }
        catch (_) { sent = false; }
        if (!sent) return failProcurementNavigation(intent, 'navigation_unavailable');
        _procurementNavigationTimer = setTimeout(function() {
            if (procurementNavigationIsCurrent(intent)) {
                failProcurementNavigation(intent, 'timeout');
            }
        }, CraftingRuntime.NAVIGATION_WATCHDOG_MS);
        return true;
    }

    function procurementNavigationIsCurrent(intent) {
        if (!intent || _procurementNavigation !== intent
                || intent.generation !== _procurementNavigationGeneration
                || intent.lifecycleGeneration !== _generation
                || intent.panelInstanceId !== _panelInstanceId
                || _mode !== 'recipes' || _category !== intent.category
                || (Panels.getActive && Panels.getActive() !== 'crafting')) return false;
        if (intent.dedicated) return true;
        var recipe = findRecipe(_selectedIndex);
        return _selectedIndex === intent.recipeIndex
            && !!(recipe && recipe.recipeId === intent.recipeId);
    }

    function handleProcurementShopNavigationFailure(data) {
        var intent = _procurementNavigation;
        var validateFailure = intent && intent.shopKind === 'kshop'
            ? CraftingRuntime.validateProcurementKShopNavigationFailure
            : CraftingRuntime.validateProcurementShopNavigationFailure;
        if (!procurementNavigationIsCurrent(intent) || intent.stage !== 'navigation'
                || !validateFailure(data, {
                    callId:intent.navigationCallId,
                    panelInstanceId:intent.panelInstanceId
                })) return false;
        return failProcurementNavigation(intent, data.error);
    }

    function failProcurementNavigation(intent, error) {
        if (!procurementNavigationIsCurrent(intent)) return false;
        if (intent.requestCallId && _mux && typeof _mux.cancel === 'function') {
            _mux.cancel(intent.requestCallId);
        }
        if (_procurementNavigationTimer !== null) {
            clearTimeout(_procurementNavigationTimer);
            _procurementNavigationTimer = null;
        }
        _procurementNavigation = null;
        if (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.clearReturnContext === 'function') {
            CraftingWorkshopSession.clearReturnContext();
        }
        toast(procurementNavigationError(error), 'error', {code:error, domain:'crafting'});
        if (intent.dedicated) {
            if (typeof intent.onSettled === 'function') intent.onSettled(false, error);
            return false;
        }
        renderDetail();
        refreshControls();
        return false;
    }

    function retireProcurementNavigation() {
        _procurementNavigationGeneration++;
        var intent = _procurementNavigation;
        if (intent && intent.requestCallId && _mux && typeof _mux.cancel === 'function') {
            _mux.cancel(intent.requestCallId);
        }
        if (_procurementNavigationTimer !== null) {
            clearTimeout(_procurementNavigationTimer);
            _procurementNavigationTimer = null;
        }
        _procurementNavigation = null;
    }

    function nestedRecipeTargetMatches(intent, material, source) {
        return !!intent && !!material && !!source
            && intent.materialName === String(material.name || '')
            && intent.targetCategory === String(source.category || '')
            && intent.targetRecipeIndex === Number(source.recipeIndex)
            && intent.targetRecipeId === String(source.recipeId || '');
    }

    function previewContainsNestedSource(materialName, source) {
        if (!_preview || !previewMatchesCurrent() || !Array.isArray(_preview.materials)) return false;
        return _preview.materials.some(function(material) {
            return material && material.enough !== true
                && String(material.name || '') === String(materialName || '')
                && Array.isArray(material.craftingSources)
                && material.craftingSources.some(function(candidate) {
                    return candidate
                        && String(candidate.category || '') === String(source.category || '')
                        && Number(candidate.recipeIndex) === Number(source.recipeIndex)
                        && String(candidate.recipeId || '') === String(source.recipeId || '')
                        && String(candidate.title || '') === String(source.title || '');
                });
        });
    }

    function canRequestNestedRecipe(material, source) {
        var recipe = findRecipe(_selectedIndex);
        return _mode === 'recipes' && !!recipe && !!recipe.recipeId
            && !!material && material.enough !== true && !!source
            && !_nestedRecipeNavigation && !_procurementNavigation && !_materialShopNavigation
            && !_busy && !_previewBusy && !_planBusy && !_organizerBusy && !_remoteBuyBusy
            && !_needsReconcile && !_needsRefresh && !!_panelInstanceId
            && previewContainsNestedSource(material.name, source);
    }

    function requestNestedRecipeNavigation(material, source, opener) {
        if (!canRequestNestedRecipe(material, source)) {
            toast('合成来源仍在核算，请稍候再试。');
            return false;
        }
        var currentRecipe = findRecipe(_selectedIndex);
        var intent = {
            generation:++_nestedRecipeNavigationGeneration,
            lifecycleGeneration:_generation,
            panelInstanceId:_panelInstanceId,
            sourceCategory:_category,
            sourceRecipeIndex:_selectedIndex,
            sourceRecipeId:String(currentRecipe.recipeId || ''),
            materialName:String(material.name || ''),
            targetCategory:String(source.category || ''),
            targetRecipeIndex:Number(source.recipeIndex),
            targetRecipeId:String(source.recipeId || ''),
            targetTitle:String(source.title || ''),
            opener:opener,
            callId:''
        };
        if (intent.targetCategory === _category) {
            return completeSameCategoryNestedRecipe(intent);
        }
        _nestedRecipeNavigation = intent;
        renderDetail();
        refreshControls();
        var callId = request('snapshot', {category:intent.targetCategory}, function(response) {
            completeNestedRecipeSnapshot(intent, response);
        });
        intent.callId = callId || '';
        if (!callId) return failNestedRecipeNavigation(intent,
            '启动器连接不可用，暂时无法读取目标配方。');
        return true;
    }

    function nestedRecipeNavigationIsCurrent(intent) {
        var recipe = findRecipe(_selectedIndex);
        return !!intent && _nestedRecipeNavigation === intent
            && intent.generation === _nestedRecipeNavigationGeneration
            && intent.lifecycleGeneration === _generation
            && intent.panelInstanceId === _panelInstanceId
            && _mode === 'recipes' && _category === intent.sourceCategory
            && _selectedIndex === intent.sourceRecipeIndex
            && recipe && String(recipe.recipeId || '') === intent.sourceRecipeId
            && previewContainsNestedSource(intent.materialName, {
                category:intent.targetCategory,
                recipeIndex:intent.targetRecipeIndex,
                recipeId:intent.targetRecipeId,
                title:intent.targetTitle
            })
            && (!Panels.getActive || Panels.getActive() === 'crafting');
    }

    function exactNestedRecipe(response, intent) {
        if (!response || response.success !== true || Number(response.v) !== 1
                || String(response.category || '') !== intent.targetCategory
                || !Array.isArray(response.recipes)) return null;
        var matches = response.recipes.filter(function(recipe) {
            return recipe && Number(recipe.recipeIndex) === intent.targetRecipeIndex
                && String(recipe.recipeId || '') === intent.targetRecipeId
                && recipe.output
                && String(recipe.output.name || '') === intent.materialName;
        });
        return matches.length === 1 ? matches[0] : null;
    }

    function saveNestedRecipeOrigin(intent) {
        var sourceRecipe = findRecipe(intent.sourceRecipeIndex);
        _nestedReturnStack.push({
            category:intent.sourceCategory,
            recipeIndex:intent.sourceRecipeIndex,
            title:sourceRecipe && sourceRecipe.output ? sourceRecipe.output.displayName : intent.sourceCategory,
            craftCount:_craftCount,
            searchQuery:_searchQuery, filterPath:_filterPath.slice(), craftableOnly:_craftableOnly
        });
        _filterPath = [];
        _craftableOnly = false;
        _searchQuery = '';
    }

    function completeSameCategoryNestedRecipe(intent) {
        if (!previewContainsNestedSource(intent.materialName, {
                category:intent.targetCategory,
                recipeIndex:intent.targetRecipeIndex,
                recipeId:intent.targetRecipeId,
                title:intent.targetTitle
            })) return false;
        var target = exactNestedRecipe(_snapshot, intent);
        if (!target) {
            toast('配方已变化，未执行定位；请重新核对。');
            return false;
        }
        saveNestedRecipeOrigin(intent);
        updateNestedReturnButton();
        _selectedIndex = intent.targetRecipeIndex;
        _craftCount = restoredCraftCountFor(_selectedIndex);
        _preview = null;
        _stalePreview = null;
        _queuedCommitIntent = null;
        _planFeedback = null;
        clearPreviewCheckpoint();
        rebuildFilterTree();
        renderCatalog({preserveScroll:false});
        renderDetail({preserveScroll:false});
        cue('select');
        if (!focusExactRecipeCard(intent.targetRecipeIndex)) {
            _needsRefresh = true;
            refreshControls();
            return false;
        }
        requestPreview();
        return true;
    }

    function completeNestedRecipeSnapshot(intent, response) {
        if (!nestedRecipeNavigationIsCurrent(intent)) return false;
        if (!response || response.success !== true) {
            return failNestedRecipeNavigation(intent, '目标配方读取失败：'
                + errorMessage(response && response.error));
        }
        if (!exactNestedRecipe(response, intent)) {
            return failNestedRecipeNavigation(intent,
                '配方已变化，未执行跳转；请重新核对。');
        }
        saveNestedRecipeOrigin(intent);
        _nestedRecipeNavigationGeneration++;
        _nestedRecipeNavigation = null;
        _category = intent.targetCategory;
        _snapshot = response;
        _selectedIndex = intent.targetRecipeIndex;
        _craftCount = restoredCraftCountFor(_selectedIndex);
        _preview = null;
        _stalePreview = null;
        _queuedCommitIntent = null;
        _previewFlight = null;
        _previewQueued = null;
        clearPreviewCheckpoint();
        _busy = false;
        _previewBusy = false;
        _planBusy = false;
        _organizerBusy = false;
        _organizerMounted = false;
        _needsReconcile = false;
        _needsRefresh = false;
        _reconcileEpoch = 0;
        _planFocusRecipeId = '';
        _planFocusAction = '';
        _planFeedback = null;
        _tooltipCache = {};
        buildDOM();
        rebuildFilterTree();
        applyBalance(response.balance);
        renderCatalog({preserveScroll:false});
        renderDetail({preserveScroll:false});
        cue('select');
        if (!focusExactRecipeCard(intent.targetRecipeIndex)) {
            _needsRefresh = true;
            refreshControls();
            return false;
        }
        requestPreview();
        return true;
    }

    function failNestedRecipeNavigation(intent, message) {
        if (!nestedRecipeNavigationIsCurrent(intent)) return false;
        _nestedRecipeNavigationGeneration++;
        _nestedRecipeNavigation = null;
        toast(message || '目标配方定位失败，请重试。');
        renderDetail();
        refreshControls();
        if (intent.opener && intent.opener.isConnected
                && typeof intent.opener.focus === 'function') {
            try { intent.opener.focus({preventScroll:true}); }
            catch (_) { intent.opener.focus(); }
        }
        return false;
    }

    function retireNestedRecipeNavigation() {
        _nestedRecipeNavigationGeneration++;
        var intent = _nestedRecipeNavigation;
        if (intent && intent.callId && _mux && typeof _mux.cancel === 'function') {
            _mux.cancel(intent.callId);
        }
        _nestedRecipeNavigation = null;
    }

    function materialUseIntentIsCurrent(intent, responseCallId) {
        if (!intent || _recipeSnapshotIntent !== intent
                || intent.generation !== _recipeSnapshotGeneration
                || intent.lifecycleGeneration !== _generation
                || intent.panelInstanceId !== _panelInstanceId
                || intent.materialSnapshotId !== _materialSnapshotId
                || intent.materialSnapshotIntentGeneration !== _materialSnapshotIntentGeneration
                || _mode !== 'materials' || _materialSessionVersion !== 2 || !_materials
                || _materials.getSelectedName() !== intent.selectedName
                || !materialUseTargetIsCurrent(intent.kind, intent.use)
                || !_materials.isUseActionTrigger(intent.opener, intent.use, intent.kind)) return false;
        if (intent.callId && responseCallId && intent.callId !== responseCallId) return false;
        return !Panels.getActive || Panels.getActive() === 'crafting';
    }

    function exactRecipeFromSnapshot(response, intent) {
        if (!response || response.success !== true || Number(response.v) !== 1
                || String(response.category || '') !== intent.use.category
                || !Array.isArray(response.recipes)) return null;
        var matches = response.recipes.filter(function(recipe) {
            return recipe && Number(recipe.recipeIndex) === intent.use.recipeIndex;
        });
        if (matches.length !== 1 || !matches[0].output
                || String(matches[0].output.name || '') !== intent.use.productName) return null;
        return matches[0];
    }

    function completeMaterialUseSnapshot(intent, response, responseCallId) {
        if (!materialUseIntentIsCurrent(intent, responseCallId)) return;
        if (!intent.callId && responseCallId) intent.callId = responseCallId;
        _recipeSnapshotCallId = '';
        if (!response || response.success !== true) {
            if (response && response.error === 'access_denied') {
                failMaterialUseIntent(intent,
                    '需要摩托车或越野车，才能从材料档案前往合成。');
                return;
            }
            if (response && response.error === 'stale_snapshot') {
                failMaterialUseIntent(intent, '材料档案已变化；请返回材料后重试。');
                return;
            }
            failMaterialUseIntent(intent, '最新配方读取失败：'
                + errorMessage(response && response.error) + ' 请重试。');
            return;
        }
        var recipe = exactRecipeFromSnapshot(response, intent);
        if (!recipe) {
            failMaterialUseIntent(intent, '配方已变化，未执行跳转；请重试。');
            return;
        }
        if (intent.kind === 'inspect') {
            completeMaterialUseInspector(intent, response, recipe);
            return;
        }
        if (_shell && _shell.hasModal && _shell.hasModal()) {
            failMaterialUseIntent(intent, '请先关闭当前弹窗，再前往合成。');
            return;
        }
        commitMaterialRecipeRoute(intent, response);
    }

    function failMaterialUseIntent(intent, message) {
        if (!intent || _recipeSnapshotIntent !== intent) return false;
        _recipeSnapshotGeneration++;
        _recipeSnapshotCallId = '';
        _recipeSnapshotIntent = null;
        if (_materials && _mode === 'materials') {
            _materials.setUseActionError(intent.use, intent.kind, message);
        }
        refreshControls();
        return false;
    }

    function completeMaterialUseInspector(intent, response, recipe) {
        if (intent.use.itemKind !== 'equipment' || recipe.output.itemKind !== 'equipment'
                || !_materials.isUseActionTrigger(intent.opener, intent.use, 'inspect')) {
            failMaterialUseIntent(intent, '装备入口已变化，未打开检视；请重试。');
            return false;
        }
        if (_shell && _shell.hasModal && _shell.hasModal()) {
            failMaterialUseIntent(intent, '请先关闭当前弹窗，再查看装备。');
            return false;
        }
        if (typeof intent.opener.focus === 'function') intent.opener.focus();
        var opened = false;
        try { opened = openInspector(recipe.output, response.gender, intent.opener); }
        catch (_) { opened = false; }
        if (!opened) {
            failMaterialUseIntent(intent, '装备检视暂不可用；请重试。');
            return false;
        }
        _recipeSnapshotGeneration++;
        _recipeSnapshotCallId = '';
        _recipeSnapshotIntent = null;
        _materials.completeUseAction(intent.use, 'inspect');
        refreshControls();
        return true;
    }

    function commitMaterialRecipeRoute(intent, response) {
        // This is a same-owner view transition. Deliberately preserve the
        // existing panelInstanceId and CharacterBuild return capability.
        _materialRecipeReturn = {
            materialName:String(intent.selectedName || '')
        };
        _recipeSnapshotGeneration++;
        _recipeSnapshotCallId = '';
        _recipeSnapshotIntent = null;
        _materialRequestSeq++;
        _materialSnapshotIntentGeneration++;
        _materialSessionVersion = 0;
        _materialSnapshotId = '';
        _mode = 'recipes';
        _category = intent.use.category;
        _searchQuery = '';
        _snapshot = response;
        _selectedIndex = intent.use.recipeIndex;
        _craftCount = 1;
        _preview = null;
        _stalePreview = null;
        _queuedCommitIntent = null;
        _previewFlight = null;
        _previewQueued = null;
        clearPreviewCheckpoint();
        _busy = false;
        _previewBusy = false;
        _planBusy = false;
        _organizerBusy = false;
        _organizerMounted = false;
        _needsReconcile = false;
        _needsRefresh = false;
        _reconcileEpoch = 0;
        _filterPath = [];
        _craftableOnly = false;
        _tooltipCache = {};
        buildDOM();
        rebuildFilterTree();
        applyBalance(response.balance);
        renderCatalog({preserveScroll:false});
        renderDetail({preserveScroll:false});
        if (!focusExactRecipeCard(intent.use.recipeIndex)) {
            _needsRefresh = true;
            refreshControls();
            return false;
        }
        requestPreview();
        return true;
    }

    function returnToMaterials() {
        if (_mode !== 'recipes' || !_materialRecipeReturn
                || !_materialRecipeReturn.materialName) return false;
        if (_busy || _previewBusy || _planBusy || _organizerBusy || _organizerMounted
                || _procurementNavigation || _nestedRecipeNavigation
                || _needsReconcile || _needsRefresh) {
            toast('合成状态正在确认，请稍候返回材料。');
            return false;
        }
        var preferredName = _materialRecipeReturn.materialName;
        _materialRecipeReturn = null;
        _generation++;
        _recipeSnapshotGeneration++;
        _recipeSnapshotCallId = '';
        _recipeSnapshotIntent = null;
        _materialRequestSeq++;
        _materialSnapshotIntentGeneration++;
        _materialSessionVersion = 0;
        _materialSnapshotId = '';
        _mode = 'materials';
        _category = '';
        _snapshot = null;
        _preview = null;
        _stalePreview = null;
        _queuedCommitIntent = null;
        _selectedIndex = -1;
        _craftCount = 1;
        _previewFlight = null;
        _previewQueued = null;
        clearPreviewCheckpoint();
        _busy = false;
        _previewBusy = false;
        _planBusy = false;
        _organizerBusy = false;
        _organizerMounted = false;
        _needsReconcile = false;
        _needsRefresh = false;
        _reconcileEpoch = 0;
        _filterPath = [];
        _craftableOnly = false;
        _tooltipCache = {};
        buildDOM();
        refreshMaterialsSnapshot(preferredName);
        return true;
    }

    function focusExactRecipeCard(recipeIndex) {
        if (!_catalogRenderer || !_catalogRenderer.root) return false;
        var cards = _catalogRenderer.root.querySelectorAll('[data-workbench-key]');
        var target = null;
        for (var index = 0; index < cards.length; index++) {
            if (Number(cards[index].getAttribute('data-workbench-key')) === Number(recipeIndex)) {
                target = cards[index];
                break;
            }
        }
        if (!target) return false;
        if (typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({block:'nearest', inline:'nearest'});
        }
        if (typeof target.focus === 'function') target.focus();
        return document.activeElement === target;
    }

    function reconcile() {
        if (_mode === 'materials') {
            refreshMaterialsSnapshot(_materials && _materials.getSelectedName());
            return;
        }
        if (_needsRefresh) refreshSnapshot(_selectedIndex, _craftCount);
        else if (_selectedIndex >= 0) requestPreview();
        else refreshSnapshot();
    }

    function updateNestedReturnButton() {
        if (!_nestedReturnButton) return;
        var top = _nestedReturnStack.length ? _nestedReturnStack[_nestedReturnStack.length - 1] : null;
        _nestedReturnButton.hidden = !top;
        if (top) {
            _nestedReturnButton.textContent = '← 返回：' + String(top.title || '上级配方');
            _nestedReturnButton.setAttribute('aria-label', '返回上级配方：' + String(top.title || top.category));
        }
    }

    function returnFromNestedRecipe() {
        if (!_nestedReturnStack.length || _busy || _previewBusy || _planBusy || _organizerBusy || _remoteBuyBusy
                || _procurementNavigation || _nestedRecipeNavigation) return false;
        var entry = _nestedReturnStack.pop();
        _filterPath = entry.filterPath;
        _craftableOnly = entry.craftableOnly;
        _searchQuery = entry.searchQuery;
        updateNestedReturnButton();
        if (entry.category === _category) {
            _selectedIndex = entry.recipeIndex;
            _craftCount = entry.craftCount || 1;
            _preview = null;
            _stalePreview = null;
            _queuedCommitIntent = null;
            clearPreviewCheckpoint();
            rebuildFilterTree();
            renderCatalog({preserveScroll:false});
            renderDetail({preserveScroll:false});
            focusExactRecipeCard(entry.recipeIndex);
            requestPreview();
            return true;
        }
        _category = entry.category;
        _selectedIndex = entry.recipeIndex;
        _craftCount = entry.craftCount || 1;
        _preview = null;
        _stalePreview = null;
        _queuedCommitIntent = null;
        clearPreviewCheckpoint();
        buildDOM();
        refreshSnapshot(entry.recipeIndex, entry.craftCount || 1);
        return true;
    }

    function openMaterialsFromRecipes() {
        if (_mode !== 'recipes' || _busy || _previewBusy || _planBusy || _organizerBusy || _remoteBuyBusy
                || _procurementNavigation || _nestedRecipeNavigation || _needsReconcile || _needsRefresh) return false;
        _recipeReturnContext = {
            category:_category,
            selectedIndex:_selectedIndex,
            craftCount:_craftCount,
            searchQuery:_searchQuery,
            filterPath:_filterPath.slice(),
            craftableOnly:_craftableOnly
        };
        _generation++;
        _materialRequestSeq++;
        _materialSnapshotIntentGeneration++;
        _mode = 'materials';
        _snapshot = null;
        _preview = null;
        _stalePreview = null;
        _queuedCommitIntent = null;
        _previewFlight = null;
        _previewQueued = null;
        _previewBusy = false;
        clearPreviewCheckpoint();
        buildDOM();
        refreshMaterialsSnapshot();
        return true;
    }

    function returnToSavedRecipes() {
        if (_mode !== 'materials' || !_recipeReturnContext || _materialShopNavigation) return false;
        var saved = _recipeReturnContext;
        _recipeReturnContext = null;
        _generation++;
        _materialRequestSeq++;
        _materialSnapshotIntentGeneration++;
        _mode = 'recipes';
        _category = saved.category;
        _searchQuery = saved.searchQuery;
        _filterPath = saved.filterPath.slice();
        _craftableOnly = !!saved.craftableOnly;
        _snapshot = null;
        _preview = null;
        _stalePreview = null;
        _queuedCommitIntent = null;
        _previewFlight = null;
        _previewQueued = null;
        _previewBusy = false;
        clearPreviewCheckpoint();
        buildDOM();
        refreshSnapshot(saved.selectedIndex, saved.craftCount);
        return true;
    }

    function collectBattleBoxGaps() {
        var preview = _preview || _stalePreview;
        var rows = preview && Array.isArray(preview.materials) ? preview.materials : [];
        var gaps = [];
        for (var i = 0; i < rows.length; i++) {
            var mat = rows[i], proc = mat && mat.procurement;
            if (!mat || !proc || Number(proc.relocateMissing || 0) <= 0
                    || Number(proc.battleBoxOwned || 0) <= 0) continue;
            gaps.push({
                name:String(mat.name || ''),
                displayName:String(mat.displayName || mat.name || ''),
                missing:Math.min(Number(proc.relocateMissing || 0), Number(proc.battleBoxOwned || 0))
            });
        }
        return gaps;
    }

    function openOrganizer(gapItems) {
        if (_busy || _previewBusy || _planBusy || _procurementNavigation
                || _nestedRecipeNavigation || _organizerBusy
                || _needsReconcile || _needsRefresh || !_category) return false;
        var resolvedGaps = Array.isArray(gapItems) ? gapItems : collectBattleBoxGaps();
        _organizerBusy = true; renderDetail(); refreshControls();
        var generation = _generation;
        return !!request('snapshot', {category:_category}, function(response) {
            if (generation !== _generation || _mode !== 'recipes') return;
            if (!response.success) {
                _organizerBusy = false;
                if (requiresReconcile(response)) {
                    _preview = null; clearPreviewCheckpoint(); enterNeedsReconcile();
                }
                toast(errorMessage(response.error), 'error', {code:response.error, domain:'crafting'}); renderDetail(); refreshControls(); return;
            }
            _preview = null; clearPreviewCheckpoint();
            loadOrganizer(generation, resolvedGaps);
        });
    }

    function loadOrganizer(generation, gapItems) {
        var pending = null;
        try {
            pending = typeof LazyLoader !== 'undefined' && LazyLoader
                && typeof LazyLoader.load === 'function'
                ? LazyLoader.load(ORGANIZER_DEPS) : null;
        } catch (error) {
            failOrganizerMount(error, generation);
            return false;
        }
        if (!pending || typeof pending.then !== 'function') {
            failOrganizerMount(new Error('organizer dependency load returned a non-thenable'), generation);
            return false;
        }
        pending.then(function() {
            if (generation !== _generation || !Panels.getActive
                    || Panels.getActive() !== 'crafting') return;
            suspendForOrganizer();
            var mounted = typeof CraftingInventoryOrganizer !== 'undefined'
                && CraftingInventoryOrganizer.mount(_shellEl, {
                    kind:'crafting-organizer',
                    panel:'crafting',
                    panelInstanceId:_panelInstanceId,
                    gapItems:Array.isArray(gapItems) ? gapItems : [],
                    onReturn:restoreFromOrganizer
                });
            if (!mounted) {
                failOrganizerMount(new Error('organizer mount was rejected'), generation);
                return;
            }
            _organizerMounted = true;
            _organizerBusy = false;
        }).catch(function(error) {
            failOrganizerMount(error, generation);
        });
        return true;
    }

    function suspendForOrganizer() {
        disposeFilterNavigator();
        if (_helpAction) { _helpAction.destroy(); _helpAction = null; }
        if (_detailPresenter) { _detailPresenter.destroy(); _detailPresenter = null; }
        if (_tooltipScope) { _tooltipScope.dispose(); _tooltipScope = null; }
        if (_shell) { _shell.destroy(); _shell = null; }
        Workbench.clearElement(_shellEl);
    }

    function restoreFromOrganizer() {
        if (!_organizerMounted && !_organizerBusy) return false;
        _organizerMounted = false;
        _organizerBusy = false;
        _preview = null;
        clearPreviewCheckpoint();
        _tooltipScope = typeof PanelTooltip !== 'undefined' && PanelTooltip.createScope
            ? PanelTooltip.createScope('crafting', {profile:'dense-inspect'}) : null;
        buildDOM();
        refreshSnapshot(_selectedIndex, _craftCount);
        return true;
    }

    function recoverOrganizerMountFailure() {
        if (!Panels.getActive || Panels.getActive() !== 'crafting') return false;
        if (!_shell) {
            _tooltipScope = typeof PanelTooltip !== 'undefined' && PanelTooltip.createScope
                ? PanelTooltip.createScope('crafting', {profile:'dense-inspect'}) : null;
            buildDOM();
            refreshSnapshot(_selectedIndex, _craftCount);
        } else {
            renderDetail();
            refreshControls();
        }
        return true;
    }

    function failOrganizerMount(error, generation) {
        if (generation !== _generation) return;
        _organizerBusy = false;
        _organizerMounted = false;
        if (typeof console !== 'undefined' && console.error) {
            console.error('[CraftingPanel] organizer mount failed:', error);
        }
        var closeAccepted = false;
        try {
            closeAccepted = Bridge.send({type:'panel', cmd:'close', panel:'crafting',
                panelInstanceId:_panelInstanceId}) !== false;
        } catch (_) {
            closeAccepted = false;
        }
        if (!closeAccepted) {
            recoverOrganizerMountFailure();
            toast('背包整理资源加载失败；启动器连接不可用，合成工作台保持打开，可重试。', 'error');
            return false;
        }
        toast('背包整理资源加载失败，合成工作台已安全关闭。', 'error', {persistAfterClose:true});
        Panels.close();
        return true;
    }

    function findRecipe(index) {
        var recipes = _snapshot && _snapshot.recipes ? _snapshot.recipes : [];
        for (var i = 0; i < recipes.length; i++) if (Number(recipes[i].recipeIndex) === Number(index)) return recipes[i];
        return null;
    }

    function applyBalance(balance) {
        balance = balance || {};
        _shell.setMetric('money', '金币', formatNumber(balance.money));
        _shell.setMetric('kpoints', 'K 点', formatNumber(balance.kpoints));
    }

    function setMaterialsMetric(kind, materials) {
        if (!_shell || _mode !== 'materials') return;
        var value = '— / —', ariaLabel = kind === 'loading'
            ? '持有种类，正在同步' : '持有种类，暂不可用';
        if (kind === 'ready') {
            var seen = Object.create(null), ownedKinds = 0;
            (materials || []).forEach(function(material) {
                var name = material && String(material.name || '');
                if (!name || seen[name]) return;
                seen[name] = true;
                if (Number(material.owned || 0) > 0) ownedKinds++;
            });
            var total = Object.keys(seen).length;
            value = ownedKinds + ' / ' + total;
            ariaLabel = '持有种类，' + ownedKinds + ' / ' + total;
        }
        var valueNode = _shell.setMetric('ownedKinds', '持有种类', value);
        var metric = valueNode && valueNode.parentNode;
        if (metric) {
            metric.setAttribute('aria-label', ariaLabel);
            metric.setAttribute('data-metric-state', kind === 'ready' ? 'ready'
                : kind === 'loading' ? 'loading' : 'error');
        }
    }

    function refreshControls() {
        if (!_shell) return;
        if (_mode === 'materials') {
            if (_materialShopNavigation) _shell.setStatus('正在打开 NPC 商店', 'loading');
            else if (_needsRefresh) _shell.setStatus('需要重新同步', 'error');
            else if (_previewBusy) _shell.setStatus('正在读取材料档案', 'loading');
            else if (_snapshot) _shell.setStatus('材料索引已同步', 'idle');
            else _shell.setStatus('同步中', 'loading');
            if (_retryButton) {
                _retryButton.textContent = '重新同步';
                _retryButton.style.display = _needsRefresh ? '' : 'none';
                _retryButton.disabled = _previewBusy || !!_materialShopNavigation;
            }
            if (_returnCharacterBuildButton && _returnNavigationTimer === null) {
                _returnCharacterBuildButton.disabled = !!_recipeSnapshotIntent
                    || !!_materialShopNavigation;
            }
            if (_helpAction && _helpAction.button) {
                _helpAction.button.disabled = !!_materialShopNavigation;
            }
            if (_densityToggle) {
                var densityButtons = _densityToggle.querySelectorAll('button');
                for (var densityIndex = 0; densityIndex < densityButtons.length; densityIndex++) {
                    densityButtons[densityIndex].disabled = !!_materialShopNavigation;
                }
            }
            return;
        }
        if (_needsReconcile) _shell.setStatus('需要重新核对', 'error');
        else if (_needsRefresh) _shell.setStatus('需要重新同步', 'error');
        else if (_nestedRecipeNavigation) _shell.setStatus('正在定位合成配方', 'loading');
        else if (_procurementNavigation) _shell.setStatus('正在前往商店', 'loading');
        else if (_organizerBusy) _shell.setStatus('正在打开战备箱', 'loading');
        else if (_planBusy) _shell.setStatus('正在同步标记', 'loading');
        else if (_remoteBuyBusy) _shell.setStatus('材料代购中', 'loading');
        else if (_busy || _previewBusy) _shell.setStatus('核算中', 'loading');
        else if (_snapshot) _shell.setStatus('已同步', 'idle');
        else _shell.setStatus('同步中', 'loading');
        if (_retryButton) {
            _retryButton.textContent = _needsReconcile ? '重新核对' : '重新同步';
            _retryButton.style.display = _needsReconcile || _needsRefresh ? '' : 'none';
            _retryButton.disabled = _previewBusy || _remoteBuyBusy || !!_procurementNavigation
                || !!_nestedRecipeNavigation;
        }
        if (_organizerButton) _organizerButton.disabled = _busy || _previewBusy || _planBusy
            || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation || !!_nestedRecipeNavigation
            || _needsReconcile || _needsRefresh;
        if (_nestedReturnButton) {
            _nestedReturnButton.disabled = _busy || _previewBusy || _planBusy
                || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation || !!_nestedRecipeNavigation;
        }
        if (_switchModeButton) {
            _switchModeButton.disabled = _busy || _previewBusy || _planBusy
                || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation || !!_nestedRecipeNavigation
                || _needsReconcile || _needsRefresh;
        }
        if (_returnMaterialsButton) {
            _returnMaterialsButton.disabled = _busy || _previewBusy || _planBusy
                || _organizerBusy || _organizerMounted || _remoteBuyBusy
                || !!_procurementNavigation || !!_nestedRecipeNavigation
                || _needsReconcile || _needsRefresh;
        }
        if (_returnCharacterBuildButton && _returnNavigationTimer === null) {
            _returnCharacterBuildButton.disabled = _busy || _previewBusy || _planBusy
                || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation || !!_nestedRecipeNavigation
                || _needsReconcile || _needsRefresh;
        }
        if (_filterNavigator) _filterNavigator.setDisabled(_busy || _previewBusy || _planBusy
            || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation || !!_nestedRecipeNavigation
            || _needsReconcile || _needsRefresh);
        if (_craftableToggle) _craftableToggle.disabled = _busy || _previewBusy || _planBusy
            || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation || !!_nestedRecipeNavigation
            || _needsReconcile || _needsRefresh;
        if (_searchInputEl) {
            _searchInputEl.disabled = _busy || _planBusy || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation
                || !!_nestedRecipeNavigation || _needsReconcile || _needsRefresh;
            if (_searchInputEl.value !== _searchQuery) _searchInputEl.value = _searchQuery;
        }
        if (_searchClearEl) {
            _searchClearEl.disabled = _busy || _planBusy || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation
                || !!_nestedRecipeNavigation || _needsReconcile || _needsRefresh;
            _searchClearEl.hidden = !_searchQuery;
        }
        if (_helpAction && _helpAction.button) {
            _helpAction.button.disabled = !!_procurementNavigation || !!_nestedRecipeNavigation;
        }
        if (_densityToggle) {
            var recipeDensityButtons = _densityToggle.querySelectorAll('button');
            for (var recipeDensityIndex = 0;
                    recipeDensityIndex < recipeDensityButtons.length;
                    recipeDensityIndex++) {
                recipeDensityButtons[recipeDensityIndex].disabled = _busy || _planBusy
                    || _organizerBusy || _remoteBuyBusy || !!_procurementNavigation
                    || !!_nestedRecipeNavigation;
            }
        }
    }

    function onOpen(el, initData, localRoute) {
        _generation++;
        retireMaterialShopNavigation(false);
        retireProcurementNavigation();
        retireNestedRecipeNavigation();
        _recipeSnapshotGeneration++;
        _recipeSnapshotCallId = '';
        _recipeSnapshotIntent = null;
        _materialRequestSeq++;
        _materialSnapshotIntentGeneration++;
        _materialSessionVersion = 0;
        _materialSnapshotId = '';
        if (_tooltipScope) _tooltipScope.dispose();
        _tooltipScope = typeof PanelTooltip !== 'undefined' && PanelTooltip.createScope
            ? PanelTooltip.createScope('crafting', {profile:'dense-inspect'}) : null;
        initData = initData || {};
        _materialRecipeReturn = null;
        _mode = initData.view === 'materials' ? 'materials' : 'recipes';
        _panelInstanceId = typeof initData.panelInstanceId === 'string'
            ? initData.panelInstanceId : '';
        _canReturnCharacterBuild = _mode === 'materials'
            && initData.canReturnCharacterBuild === true
            && initData.navigationOrigin === 'character_build'
            && !!_panelInstanceId;
        var nextCategory = _mode === 'materials'
            ? '' : (typeof initData.category === 'string' ? initData.category : '');
        var isShopReturn = initData && (initData.source === 'npcshop_return' || initData.source === 'kshop_return');
        if (nextCategory !== _category || isShopReturn) { _filterPath = []; _craftableOnly = false; _searchQuery = ''; }
        _useBattleBox = false;
        _category = nextCategory;
        var rawPreferredIndex = initData ? initData.preferredRecipeIndex : undefined;
        var hasValidPreferredIndex = typeof rawPreferredIndex === 'number' && isFinite(rawPreferredIndex)
            && Math.floor(rawPreferredIndex) === rawPreferredIndex && rawPreferredIndex >= 0;
        var preferredIndex = hasValidPreferredIndex ? rawPreferredIndex : NaN;
        var preferredCount = initData && Number(initData.preferredCraftCount);
        var restoredReturn = localRoute && localRoute.barReference || null;
        _manualBarReturnMaterial = restoredReturn && localRoute.materialReturn || null;
        if (isShopReturn && _mode === 'recipes' && hasValidPreferredIndex
                && typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.consumeReturnContext === 'function') {
            restoredReturn = CraftingWorkshopSession.consumeReturnContext(
                _category, preferredIndex, initData.source);
        } else if (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.clearReturnContext === 'function') {
            CraftingWorkshopSession.clearReturnContext();
        }
        if (isShopReturn && !restoredReturn) {
            preferredIndex = NaN;
            preferredCount = 1;
        }
        _snapshot = null; _preview = null; _stalePreview = null; clearPreviewCheckpoint(); _selectedIndex = -1;
        _busy = false; _previewBusy = false; _planBusy = false; _queuedCommitIntent = null;
        _nestedReturnStack = []; _recipeReturnContext = null; _pendingShopReturn = restoredReturn;
        _planFocusRecipeId = ''; _planFocusAction = ''; _planFeedback = null;
        _previewFlight = null; _previewQueued = null;
        _craftCount = 1; _organizerBusy = false; _organizerMounted = false; _remoteBuyBusy = false;
        _needsReconcile = false; _needsRefresh = false; _reconcileEpoch = 0; _tooltipCache = {};
        function mountDedicatedPanel(panelApi, flagSetter, extraDeps) {
            flagSetter(true);
            if (_scaleHandle) _scaleHandle.detach();
            _scaleHandle = typeof PanelScale !== 'undefined' ? PanelScale.attach(_shellEl, 1024, 576) : null;
            if (!_mux.openSession({ ownerPanel:'crafting', panelInstanceId:_panelInstanceId })) return false;
            Workbench.clearElement(_shellEl);
            var bbBtn = null, commitInFlight = false, directShopNavigation = false;
            var previewQueue = (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                    && typeof CraftingWorkshopSession.PreviewQueue === 'function')
                ? new CraftingWorkshopSession.PreviewQueue({
                    send: function(intent, onDone) {
                        var payload = {
                            category: intent.category,
                            recipeIndex: intent.recipeIndex,
                            craftCount: intent.craftCount
                        };
                        if (intent.useBattleBox) payload.useBattleBox = true;
                        if (intent.technique) payload.technique = intent.technique;
                        return request('preview', payload, onDone);
                    }
                })
                : null;
            var previewSeq = 0, latestAcceptedSeq = 0;
            var lastAcceptedToken = '', lastAcceptedUseBb = false, lastAcceptedIntent = null;
            function syncDedicatedBbBtn() {
                if (!bbBtn) return;
                bbBtn.setAttribute('aria-pressed', _useBattleBox ? 'true' : 'false');
                bbBtn.classList.toggle('active', _useBattleBox);
                bbBtn.disabled = commitInFlight || _remoteBuyBusy || !!_dedicatedRemoteBuyModal
                    || !!_procurementNavigation;
                bbBtn.textContent = _useBattleBox ? '战备箱直扣：开' : '战备箱直扣';
            }
            function removeDedicatedBbBtn() {
                if (bbBtn && bbBtn.parentNode) bbBtn.parentNode.removeChild(bbBtn);
                bbBtn = null;
            }
            function ensureDedicatedBbBtn() {
                if (bbBtn || !_shellEl) return;
                var closeEl = _shellEl.querySelector('header button[aria-label*="关闭"], header .workbench-close-btn, header button:last-child');
                var hdr = closeEl && closeEl.parentNode || _shellEl.querySelector('header');
                if (!hdr) return;
                bbBtn = document.createElement('button');
                bbBtn.type = 'button';
                bbBtn.className = 'workbench-mode-btn crafting-battlebox-toggle';
                bbBtn.setAttribute('data-crafting-battlebox-toggle', '1');
                bbBtn.setAttribute('aria-label', '合成时允许自动扣取战备箱已解锁物品');
                bbBtn.title = '开启后允许本次预览与合成自动扣取战备箱已解锁物品';
                syncDedicatedBbBtn();
                bbBtn.addEventListener('click', function() {
                    if (commitInFlight || _remoteBuyBusy || !!_dedicatedRemoteBuyModal
                            || !!_procurementNavigation
                            || (typeof panelApi.isCommitting === 'function' && panelApi.isCommitting())) return;
                    _useBattleBox = !_useBattleBox;
                    if (previewQueue) previewQueue.invalidateToken();
                    previewSeq++;
                    latestAcceptedSeq = 0;
                    lastAcceptedToken = '';
                    lastAcceptedUseBb = _useBattleBox;
                    lastAcceptedIntent = null;
                    syncDedicatedBbBtn();
                    if (typeof panelApi.onBattleBoxChanged === 'function') {
                        panelApi.onBattleBoxChanged(_useBattleBox);
                    }
                });
                if (closeEl && closeEl.parentNode === hdr) hdr.insertBefore(bbBtn, closeEl);
                else hdr.appendChild(bbBtn);
            }
            function openDedicatedRemoteBuyModal(quote, previewPayload, opts) {
                if (_dedicatedRemoteBuyModal) {
                    _dedicatedRemoteBuyModal.close('replace', false);
                }
                if (!_shellEl || !quote) return;
                var opener = (opts && opts.opener)
                    || (typeof document !== 'undefined' ? document.activeElement : null);
                var layer = document.createElement('div');
                layer.className = 'workbench-modal-layer crafting-dedicated-modal-layer';
                layer.setAttribute('data-crafting-dedicated-remote-modal', '1');
                var backdrop = document.createElement('div');
                backdrop.className = 'workbench-modal-backdrop';
                var dialog = document.createElement('section');
                dialog.className = 'workbench-modal';
                dialog.setAttribute('role', 'dialog');
                dialog.setAttribute('aria-modal', 'true');
                dialog.setAttribute('data-modal-kind', quote.canCommit === true ? 'confirm' : 'notice');
                dialog.setAttribute('tabindex', '-1');
                var kicker = document.createElement('div');
                kicker.className = 'workbench-modal-kicker';
                kicker.textContent = '合成材料代购 · 免跑腿服务';
                var title = document.createElement('h2');
                title.className = 'workbench-modal-title';
                title.textContent = (opts && opts.recipe && opts.recipe.title ? opts.recipe.title + ' · ' : '')
                    + '补齐所需材料';
                var message = document.createElement('div');
                message.className = 'workbench-modal-message';
                message.textContent = remoteBuyModalMessage(quote);
                var detail = document.createElement('div');
                detail.className = 'workbench-modal-detail';
                detail.textContent = formatRemoteBuyDetailLines(quote);
                var actions = document.createElement('div');
                actions.className = 'workbench-modal-actions';
                var primaryBtn = null;
                var modalHandle = null;
                function closeModal(reason, restoreFocus) {
                    if (modalHandle && _dedicatedRemoteBuyModal !== modalHandle) return;
                    if (layer.parentNode) layer.parentNode.removeChild(layer);
                    _dedicatedRemoteBuyModal = null;
                    syncDedicatedBbBtn();
                    if (reason !== 'cleanup' && opts && typeof opts.onStateChange === 'function') {
                        opts.onStateChange();
                    }
                    if (restoreFocus !== false && opener
                            && (opener.isConnected === undefined ? !!opener.parentNode : !!opener.isConnected)
                            && typeof opener.focus === 'function') {
                        opener.focus();
                    }
                }
                modalHandle = { layer:layer, close:closeModal };
                if (quote.canCommit === true) {
                    var cancelBtn = document.createElement('button');
                    cancelBtn.type = 'button';
                    cancelBtn.className = 'workbench-modal-action';
                    cancelBtn.setAttribute('data-action', 'cancel');
                    cancelBtn.textContent = '取消';
                    cancelBtn.addEventListener('click', function() {
                        cue('back');
                        closeModal('cancel', true);
                    });
                    actions.appendChild(cancelBtn);
                    var confirmBtn = document.createElement('button');
                    confirmBtn.type = 'button';
                    confirmBtn.className = 'workbench-modal-action primary';
                    confirmBtn.setAttribute('data-action', 'confirm');
                    confirmBtn.setAttribute('data-audio-cue', 'activate');
                    confirmBtn.textContent = '确认支付 ' + formatNumber(quote.totalCost) + ' 金币';
                    confirmBtn.addEventListener('click', function() {
                        closeModal('confirm', false);
                        commitDedicatedRemoteBuy(quote, previewPayload, opts);
                    });
                    actions.appendChild(confirmBtn);
                    primaryBtn = confirmBtn;
                } else {
                    var closeBtn = document.createElement('button');
                    closeBtn.type = 'button';
                    closeBtn.className = 'workbench-modal-action primary';
                    closeBtn.setAttribute('data-action', 'close');
                    closeBtn.textContent = '知道了';
                    closeBtn.addEventListener('click', function() {
                        cue('back');
                        closeModal('close', true);
                    });
                    actions.appendChild(closeBtn);
                    primaryBtn = closeBtn;
                }
                dialog.appendChild(kicker);
                dialog.appendChild(title);
                dialog.appendChild(message);
                if (detail.textContent) dialog.appendChild(detail);
                dialog.appendChild(actions);
                backdrop.appendChild(dialog);
                backdrop.addEventListener('click', function(event) {
                    if (event && event.target === backdrop) {
                        cue('back');
                        closeModal('backdrop', true);
                    }
                });
                layer.appendChild(backdrop);
                layer.addEventListener('keydown', function(event) {
                    if (event && event.key === '/') event.stopPropagation();
                });
                _shellEl.appendChild(layer);
                _dedicatedRemoteBuyModal = modalHandle;
                syncDedicatedBbBtn();
                if (opts && typeof opts.onStateChange === 'function') opts.onStateChange();
                if (primaryBtn && typeof primaryBtn.focus === 'function') primaryBtn.focus();
            }
            function commitDedicatedRemoteBuy(quote, previewPayload, opts) {
                if (commitInFlight || _remoteBuyBusy || !!_procurementNavigation
                        || !quote || !quote.quoteToken) return;
                _remoteBuyBusy = true;
                if (previewQueue) previewQueue.invalidateToken();
                lastAcceptedToken = '';
                latestAcceptedSeq = 0;
                lastAcceptedIntent = null;
                syncDedicatedBbBtn();
                if (opts && typeof opts.onStateChange === 'function') opts.onStateChange();
                var commitPayload = {
                    v:1,
                    category:previewPayload.category,
                    recipeIndex:previewPayload.recipeIndex,
                    craftCount:previewPayload.craftCount,
                    expectedQuoteToken:quote.quoteToken
                };
                if (previewPayload.technique) commitPayload.technique = previewPayload.technique;
                if (previewPayload.useBattleBox) commitPayload.useBattleBox = true;
                var issuing = true;
                var generation = _generation;
                var callId = request('remoteBuyCommit', commitPayload, function(response) {
                    var dispatched = !issuing;
                    if (generation !== _generation) return;
                    _remoteBuyBusy = false;
                    syncDedicatedBbBtn();
                    if (response && response.success) {
                        var count = Array.isArray(response.purchasedItems)
                            ? response.purchasedItems.length : 0;
                        toast('已补齐 ' + count + ' 项材料，花费 '
                            + formatNumber(response.totalCost) + ' 金币', 'success', {silent:true});
                        cue('success');
                        if (opts && typeof opts.onCommitted === 'function') opts.onCommitted(response);
                        else if (typeof panelApi.refresh === 'function') panelApi.refresh();
                        return;
                    }
                    if (isWriteAmbiguous(response, dispatched)) {
                        toast('补齐材料结果尚未确认，正在重新同步。', 'warning', {silent:true});
                        cue('unknown');
                        if (opts && typeof opts.onNeedSync === 'function') opts.onNeedSync();
                        else if (typeof panelApi.refresh === 'function') panelApi.refresh();
                        return;
                    }
                    if (requiresAuthorityRefresh(response)) {
                        toast(errorMessage(response && response.error), 'error', {silent:true, code:response && response.error, domain:'crafting'});
                        cue('rejected');
                        if (opts && typeof opts.onNeedSync === 'function') opts.onNeedSync();
                        else if (typeof panelApi.refresh === 'function') panelApi.refresh();
                        return;
                    }
                    toast(errorMessage(response && response.error), 'error', {silent:true, code:response && response.error, domain:'crafting'});
                    cue('rejected');
                    if (opts && typeof opts.onStateChange === 'function') opts.onStateChange();
                });
                issuing = false;
                if (!callId) {
                    _remoteBuyBusy = false;
                    syncDedicatedBbBtn();
                    if (opts && typeof opts.onStateChange === 'function') opts.onStateChange();
                }
            }
            function openDedicatedRemoteBuy(opts) {
                if (commitInFlight || _remoteBuyBusy || !!_dedicatedRemoteBuyModal
                        || !!_procurementNavigation
                        || (typeof panelApi.isCommitting === 'function' && panelApi.isCommitting())
                        || !opts || !opts.recipe) return false;
                var craftCount = Math.max(1, Math.floor(Number(opts.craftCount) || 1));
                var previewPayload = {
                    v:1,
                    category:_category,
                    recipeIndex:Number(opts.recipe.recipeIndex),
                    craftCount:craftCount
                };
                if (opts.technique) previewPayload.technique = opts.technique;
                if (_useBattleBox && !!bbBtn) previewPayload.useBattleBox = true;
                _remoteBuyBusy = true;
                syncDedicatedBbBtn();
                if (opts && typeof opts.onStateChange === 'function') opts.onStateChange();
                var generation = _generation;
                var callId = request('remoteBuyPreview', previewPayload, function(response) {
                    if (generation !== _generation) return;
                    _remoteBuyBusy = false;
                    syncDedicatedBbBtn();
                    if (!response || !response.success) {
                        toast(errorMessage(response && response.error), 'error', {code:response && response.error, domain:'crafting'});
                        cue('rejected');
                        if (opts && typeof opts.onStateChange === 'function') opts.onStateChange();
                        return;
                    }
                    if (opts && typeof opts.onStateChange === 'function') opts.onStateChange();
                    openDedicatedRemoteBuyModal(response, previewPayload, opts);
                });
                if (!callId) {
                    _remoteBuyBusy = false;
                    syncDedicatedBbBtn();
                    if (opts && typeof opts.onStateChange === 'function') opts.onStateChange();
                    return false;
                }
                return true;
            }
            function dedicatedRequest(cmd, payload, cb) {
                var nextPayload = payload && typeof payload === 'object' ? Object.assign({}, payload) : payload;
                if (cmd === 'preview' && nextPayload) {
                    if (_useBattleBox) nextPayload.useBattleBox = true; else delete nextPayload.useBattleBox;
                    if (previewQueue) {
                        var intent = {
                            category: nextPayload.category || _category,
                            recipeIndex: Number(nextPayload.recipeIndex),
                            craftCount: Number(nextPayload.craftCount) || 1,
                            useBattleBox: _useBattleBox,
                            technique: nextPayload.technique || null,
                            techniqueSig: nextPayload.technique ? JSON.stringify(nextPayload.technique) : ''
                        };
                        lastAcceptedIntent = null;
                        return previewQueue.request(intent, function(response) {
                            if (response && response.success) {
                                lastAcceptedIntent = intent;
                            } else {
                                lastAcceptedIntent = null;
                            }
                            if (typeof cb === 'function') cb(response);
                        });
                    }
                    var mySeq = ++previewSeq;
                    var myUseBb = _useBattleBox;
                    latestAcceptedSeq = 0;
                    lastAcceptedToken = '';
                    var previewCallId = request(cmd, nextPayload, function(response) {
                        if (mySeq !== previewSeq || myUseBb !== _useBattleBox) return;
                        if (response && response.success) {
                            if (Object.prototype.hasOwnProperty.call(response, 'useBattleBox')
                                    && (response.useBattleBox === true) !== myUseBb) {
                                lastAcceptedToken = '';
                                latestAcceptedSeq = 0;
                                if (typeof cb === 'function') cb({success:false, error:'stale_state'});
                                return;
                            }
                            lastAcceptedToken = typeof response.craftToken === 'string' ? response.craftToken : '';
                            lastAcceptedUseBb = myUseBb;
                            latestAcceptedSeq = mySeq;
                        } else {
                            lastAcceptedToken = '';
                            latestAcceptedSeq = 0;
                        }
                        if (typeof cb === 'function') cb(response);
                    });
                    return previewCallId;
                }
                if (cmd === 'commit') {
                    var token = nextPayload && typeof nextPayload.expectedCraftToken === 'string'
                        ? nextPayload.expectedCraftToken : '';
                    var tokenValid = !_remoteBuyBusy && !_dedicatedRemoteBuyModal && (previewQueue
                        ? (!commitInFlight && !previewQueue.isBusy() && !!lastAcceptedIntent
                            && previewQueue.matchesAccepted(token, lastAcceptedIntent)
                            && lastAcceptedIntent.useBattleBox === _useBattleBox)
                        : (!commitInFlight && latestAcceptedSeq === previewSeq && !!token
                            && token === lastAcceptedToken && lastAcceptedUseBb === _useBattleBox));
                    if (!tokenValid) {
                        if (typeof cb === 'function') {
                            setTimeout(function() { cb({success:false, error:'stale_state'}); }, 0);
                        }
                        return null;
                    }
                    commitInFlight = true;
                    if (previewQueue) previewQueue.invalidateToken();
                    lastAcceptedToken = '';
                    latestAcceptedSeq = 0;
                    lastAcceptedIntent = null;
                    syncDedicatedBbBtn();
                    var commitCallId = request(cmd, nextPayload, function(response) {
                        commitInFlight = false;
                        syncDedicatedBbBtn();
                        if (typeof cb === 'function') cb(response);
                    });
                    if (!commitCallId) {
                        commitInFlight = false;
                        syncDedicatedBbBtn();
                        if (typeof cb === 'function') {
                            setTimeout(function() { cb({success:false, error:'disconnected'}); }, 0);
                        }
                    }
                    return commitCallId;
                }
                return request(cmd, nextPayload, function(response) {
                    if (cmd === 'snapshot' && response && response.success) {
                        directShopNavigation = !!(response.procurement && response.procurement.directShopNavigation === true);
                        if (response.battleBoxAccessible === true) {
                            ensureDedicatedBbBtn();
                        } else {
                            removeDedicatedBbBtn();
                            if (_useBattleBox) {
                                _useBattleBox = false;
                                if (previewQueue) previewQueue.invalidateToken();
                                previewSeq++;
                                lastAcceptedToken = '';
                                lastAcceptedUseBb = false;
                                lastAcceptedIntent = null;
                            }
                        }
                    }
                    if (typeof cb === 'function') cb(response);
                });
            }
            var deps = Object.assign({
                request:dedicatedRequest, toast:toast, cue:cue, iconHtml:iconHtml,
                formatNumber:formatNumber, requestClose:requestClose,
                bindTooltip:bindTooltip, releaseTooltipTree:releaseTooltipTree,
                preferredIndex: isFinite(preferredIndex) && preferredIndex >= 0 ? preferredIndex : -1,
                preferredCount: isFinite(preferredCount) && preferredCount >= 1 ? preferredCount : 1,
                returnContext: restoredReturn,
                applyReturnBattleBox: function(useBb) {
                    var nextBb = useBb === true && !!bbBtn;
                    if (_useBattleBox === nextBb) return;
                    _useBattleBox = nextBb;
                    if (previewQueue) previewQueue.invalidateToken();
                    previewSeq++;
                    latestAcceptedSeq = 0;
                    lastAcceptedToken = '';
                    lastAcceptedUseBb = _useBattleBox;
                    lastAcceptedIntent = null;
                    syncDedicatedBbBtn();
                },
                hasDirectShopNavigation: function() { return directShopNavigation; },
                isProcurementNavigating: function() { return !!_procurementNavigation; },
                isRemoteBuying: function() { return _remoteBuyBusy; },
                openRemoteBuy: openDedicatedRemoteBuy,
                openProcurementShop: function(opts) {
                    if (commitInFlight || _remoteBuyBusy || !!_dedicatedRemoteBuyModal
                            || _procurementNavigation) return false;
                    return requestDedicatedProcurementNavigation(Object.assign({
                        category: _category,
                        directShopNavigation: directShopNavigation
                    }, opts || {}));
                }
            }, extraDeps || {});
            if (typeof Workbench !== 'undefined' && Workbench && Workbench.KeyHints
                    && typeof Workbench.KeyHints.sync === 'function') {
                Workbench.KeyHints.sync();
            }
            panelApi.mount(_shellEl, deps);
            return true;
        }
        if (_mode === 'recipes' && _category === '烹饪' && typeof CookingPanel !== 'undefined' && CookingPanel != null) {
            return mountDedicatedPanel(CookingPanel, function(v) { _cookingActive = v; });
        }
        if (_mode === 'recipes' && _category === '化学生产' && typeof ChemistryPanel !== 'undefined' && ChemistryPanel != null) {
            return mountDedicatedPanel(ChemistryPanel, function(v) { _chemistryActive = v; });
        }
        if (_mode === 'recipes' && _category === '调酒' && typeof BartendingPanel !== 'undefined' && BartendingPanel != null) {
            return mountDedicatedPanel(BartendingPanel, function(v) { _bartendingActive = v; });
        }
        if (_mode === 'recipes' && (_category === '武器合成' || _category === '饰品合成'
                || _category === '进阶防具' || _category === '基础防具')
                && typeof ArmoryPanel !== 'undefined' && ArmoryPanel != null) {
            return mountDedicatedPanel(ArmoryPanel, function(v) { _armoryActive = v; }, { category:_category });
        }
        if (_mode === 'recipes' && _category === '铁枪会' && typeof IronspearPanel !== 'undefined' && IronspearPanel != null) {
            return mountDedicatedPanel(IronspearPanel, function(v) { _ironspearActive = v; });
        }
        if (_mode === 'recipes' && _category === '公社防具' && typeof CommunePanel !== 'undefined' && CommunePanel != null) {
            return mountDedicatedPanel(CommunePanel, function(v) { _communeActive = v; });
        }
        buildDOM();
        if (_scaleHandle) _scaleHandle.detach();
        _scaleHandle = typeof PanelScale !== 'undefined' ? PanelScale.attach(_shellEl, 1024, 576) : null;
        if (!_mux.openSession({
                ownerPanel:'crafting',
                panelInstanceId:_panelInstanceId
            })) return false;
        if (_mode === 'recipes' && typeof document !== 'undefined'
                && typeof document.addEventListener === 'function') {
            _boundSearchKeyDown = function(event) {
                if (!_shellEl || !event || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
                if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
                    if (typeof Panels !== 'undefined' && Panels && typeof Panels.getActive === 'function'
                            && Panels.getActive() !== 'crafting') return;
                    if (_mode !== 'recipes' || _organizerMounted
                            || (_shell && typeof _shell.hasModal === 'function' && _shell.hasModal())) return;
                    var target = event.target;
                    var active = document.activeElement;
                    var tag = active && active.tagName ? active.tagName.toLowerCase() : '';
                    if (tag === 'input' || tag === 'textarea' || tag === 'select'
                            || (active && active.isContentEditable)
                            || (target && target.closest && target.closest(
                                'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[data-browser-native]'))) return;
                    if (_searchInputEl && !_searchInputEl.disabled
                            && !(_searchInputEl.closest && _searchInputEl.closest('[hidden],[inert],[aria-hidden="true"]'))) {
                        event.preventDefault();
                        _searchInputEl.focus();
                        if (typeof _searchInputEl.select === 'function') _searchInputEl.select();
                    }
                }
            };
            document.addEventListener('keydown', _boundSearchKeyDown);
        }
        if (_mode === 'materials') refreshMaterialsSnapshot(localRoute && localRoute.materialName);
        else refreshSnapshot(preferredIndex, preferredCount);
    }

    function onRebind(el, initData) {
        // Same-name opens replace the Host capability. Invalidate lazy work,
        // previews, organizer ownership and response callbacks before admitting
        // the replacement category/material view on the existing panel host.
        cleanup();
        return onOpen(el, initData);
    }

    function cleanup() {
        _generation++; _materialRequestSeq++; _materialSnapshotIntentGeneration++;
        if (_cookingActive) {
            _cookingActive = false;
            if (typeof CookingPanel !== 'undefined' && CookingPanel != null
                    && typeof CookingPanel.unmount === 'function') {
                CookingPanel.unmount();
            }
        }
        if (_chemistryActive) {
            _chemistryActive = false;
            if (typeof ChemistryPanel !== 'undefined' && ChemistryPanel != null
                    && typeof ChemistryPanel.unmount === 'function') {
                ChemistryPanel.unmount();
            }
        }
        if (_communeActive) {
            _communeActive = false;
            if (typeof CommunePanel !== 'undefined' && CommunePanel != null
                    && typeof CommunePanel.unmount === 'function') {
                CommunePanel.unmount();
            }
        }
        if (_bartendingActive) {
            _bartendingActive = false;
            if (typeof BartendingPanel !== 'undefined' && BartendingPanel != null
                    && typeof BartendingPanel.unmount === 'function') {
                BartendingPanel.unmount();
            }
        }
        if (_armoryActive) {
            _armoryActive = false;
            if (typeof ArmoryPanel !== 'undefined' && ArmoryPanel != null
                    && typeof ArmoryPanel.unmount === 'function') {
                ArmoryPanel.unmount();
            }
        }
        if (_ironspearActive) {
            _ironspearActive = false;
            if (typeof IronspearPanel !== 'undefined' && IronspearPanel != null
                    && typeof IronspearPanel.unmount === 'function') {
                IronspearPanel.unmount();
            }
        }
        retireMaterialShopNavigation(false);
        retireProcurementNavigation();
        retireNestedRecipeNavigation();
        invalidateMaterialUseIntent(true);
        _materialSessionVersion = 0; _materialSnapshotId = ''; _mux.closeSession();
        if (_returnNavigationTimer !== null) {
            clearTimeout(_returnNavigationTimer);
            _returnNavigationTimer = null;
        }
        _previewFlight = null; _previewQueued = null;
        if (_organizerMounted && typeof CraftingInventoryOrganizer !== 'undefined') {
            CraftingInventoryOrganizer.teardown();
        }
        if (_scaleHandle) { _scaleHandle.detach(); _scaleHandle = null; }
        if (_shell) _shell.closeModal();
        if (_dedicatedRemoteBuyModal) _dedicatedRemoteBuyModal.close('cleanup', false);
        _inspector = null;
        _busy = false; _previewBusy = false; _planBusy = false; _organizerBusy = false; _remoteBuyBusy = false;
        _useBattleBox = false;
        _planFocusRecipeId = ''; _planFocusAction = ''; _planFeedback = null;
        _organizerMounted = false; _snapshot = null; _preview = null; _stalePreview = null; _queuedCommitIntent = null;
        _recipeDraftCounts = {};
        _nestedReturnStack = []; _nestedReturnButton = null; _switchModeButton = null; _recipeReturnContext = null; _pendingShopReturn = null;
        clearPreviewCheckpoint(); _needsReconcile = false; _needsRefresh = false; _reconcileEpoch = 0;
        disposeFilterNavigator(); _craftableToggle = null;
        if (_boundSearchKeyDown) {
            if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
                document.removeEventListener('keydown', _boundSearchKeyDown);
            }
            _boundSearchKeyDown = null;
        }
        _searchInputEl = null; _searchClearEl = null; _searchQuery = '';
        if (_materials) { _materials.destroy(); _materials = null; }
        if (_densityController) { _densityController.destroy(); _densityController = null; }
        if (_helpAction) { _helpAction.destroy(); _helpAction = null; }
        if (_detailPresenter) { _detailPresenter.destroy(); _detailPresenter = null; }
        if (_tooltipScope) { _tooltipScope.dispose(); _tooltipScope = null; }
        _returnCharacterBuildButton = null;
        _returnMaterialsButton = null;
        _materialRecipeReturn = null;
        _manualBarReturnMaterial = null;
        _densityToggle = null;
        _panelInstanceId = '';
        _canReturnCharacterBuild = false;
    }

    function disposeFilterNavigator() {
        if (_filterNavigator && typeof _filterNavigator.destroy === 'function') _filterNavigator.destroy();
        _filterNavigator = null;
    }

    function requestClose(reason) {
        if (_queuedCommitIntent) {
            _queuedCommitIntent = null;
            renderDetail();
            refreshControls();
        }
        if (_organizerMounted && typeof CraftingInventoryOrganizer !== 'undefined') {
            return CraftingInventoryOrganizer.requestClose(reason);
        }
        if (_shell && _shell.hasModal()) {
            return _shell.closeModal(typeof reason === 'string' ? reason : 'close');
        }
        if (_dedicatedRemoteBuyModal) {
            _dedicatedRemoteBuyModal.close(typeof reason === 'string' ? reason : 'close', true);
            return true;
        }
        if (_remoteBuyBusy) {
            toast('材料代购正在确认，请稍候。', 'warning');
            return;
        }
        if (reason === 'escape' && _mode === 'recipes') {
            var activeDedicated = _armoryActive ? (typeof ArmoryPanel !== 'undefined' ? ArmoryPanel : null)
                : _cookingActive ? (typeof CookingPanel !== 'undefined' ? CookingPanel : null)
                : _chemistryActive ? (typeof ChemistryPanel !== 'undefined' ? ChemistryPanel : null)
                : _communeActive ? (typeof CommunePanel !== 'undefined' ? CommunePanel : null)
                : _ironspearActive ? (typeof IronspearPanel !== 'undefined' ? IronspearPanel : null)
                : _bartendingActive ? (typeof BartendingPanel !== 'undefined' ? BartendingPanel : null)
                : null;
            if (activeDedicated && typeof activeDedicated.consumeEscape === 'function'
                    && activeDedicated.consumeEscape(document.activeElement)) return true;
        }
        if (reason === 'escape' && _mode === 'recipes' && _searchInputEl
                && (document.activeElement === _searchInputEl || _searchQuery)) {
            if (_searchQuery) {
                _searchQuery = '';
                _searchInputEl.value = '';
                if (_searchClearEl) _searchClearEl.hidden = true;
                applyCatalogFilter();
            }
            if (document.activeElement === _searchInputEl && typeof _searchInputEl.blur === 'function') {
                _searchInputEl.blur();
            }
            return true;
        }
        if (reason === 'escape' && _mode === 'recipes' && hasPendingQuantityDraft()) {
            _detailPresenter.revertQuantityDraft();
            renderDetail();
            refreshControls();
            return true;
        }
        if (reason === 'escape' && _mode === 'recipes' && _nestedReturnStack.length > 0
                && !(_busy || _previewBusy || _planBusy || _organizerBusy
                    || _procurementNavigation || _nestedRecipeNavigation)) {
            return returnFromNestedRecipe();
        }
        if (_cookingActive && typeof CookingPanel !== 'undefined' && CookingPanel != null
                && typeof CookingPanel.isBusy === 'function' && CookingPanel.isBusy()) {
            toast('厨房正在处理烹饪，请稍候。', 'warning'); return;
        }
        if (_chemistryActive && typeof ChemistryPanel !== 'undefined' && ChemistryPanel != null
                && typeof ChemistryPanel.isBusy === 'function' && ChemistryPanel.isBusy()) {
            toast('工坊正在处理合成，请稍候。', 'warning'); return;
        }
        if (_communeActive && typeof CommunePanel !== 'undefined' && CommunePanel != null
                && typeof CommunePanel.isBusy === 'function' && CommunePanel.isBusy()) {
            toast('产线正在处理投产，请稍候。', 'warning'); return;
        }
        if (_bartendingActive && typeof BartendingPanel !== 'undefined' && BartendingPanel != null
                && typeof BartendingPanel.isBusy === 'function' && BartendingPanel.isBusy()) {
            toast('吧台正在调制，请稍候。', 'warning'); return;
        }
        if (_armoryActive && typeof ArmoryPanel !== 'undefined' && ArmoryPanel != null
                && typeof ArmoryPanel.isBusy === 'function' && ArmoryPanel.isBusy()) {
            toast('产线正在处理投产，请稍候。', 'warning'); return;
        }
        if (_ironspearActive && typeof IronspearPanel !== 'undefined' && IronspearPanel != null
                && typeof IronspearPanel.isBusy === 'function' && IronspearPanel.isBusy()) {
            toast('工位正在处理订单，请稍候。', 'warning'); return;
        }
        if (reason === 'escape' && _mode === 'materials' && _materials
                && typeof _materials.consumeEscape === 'function'
                && _materials.consumeEscape(document.activeElement)) return true;
        if (_busy || _planBusy || _organizerBusy || _procurementNavigation
                || _nestedRecipeNavigation) {
            toast('工作台状态正在确认，请稍候。', 'warning'); return;
        }
        if (_bartendingActive && _manualBarReturnMaterial) {
            var back = _manualBarReturnMaterial, el = _shellEl, instance = _panelInstanceId;
            cleanup();
            return onOpen(el, {view:'materials', panelInstanceId:instance,
                canReturnCharacterBuild:back.canReturnCharacterBuild, navigationOrigin:back.canReturnCharacterBuild ? 'character_build' : ''},
                {materialName:back.materialName});
        }
        if (Bridge.send({type:'panel', cmd:'close', panel:'crafting',
                panelInstanceId:_panelInstanceId}) === false) {
            toast('启动器连接不可用，工作台保持打开。', 'error');
            return false;
        }
        // Bridge acceptance only means the close intent reached Host.  Host still owns
        // exact-instance admission and commit, and will retire this owner with panel_cmd close.
        // Keeping the source mounted here preserves retry/focus when admission loses a race.
        return true;
    }

    function requestCharacterBuild() {
        if (!_canReturnCharacterBuild || !_panelInstanceId
                || !_returnCharacterBuildButton) return false;
        if (_busy || _previewBusy || _planBusy || _organizerBusy || _needsReconcile || _needsRefresh
                || _recipeSnapshotIntent || _materialShopNavigation || _procurementNavigation
                || _nestedRecipeNavigation) {
            toast('材料档案正在确认状态，请稍候。', 'warning');
            return false;
        }
        _returnCharacterBuildButton.disabled = true;
        _returnCharacterBuildButton.textContent = '返回中…';
        if (Bridge.send({
                type:'panel',
                panel:'crafting',
                cmd:'close',
                panelInstanceId:_panelInstanceId,
                reason:'navigate_character_build'
            }) === false) {
            _returnCharacterBuildButton.disabled = false;
            _returnCharacterBuildButton.textContent = '← 返回装备';
            toast('启动器连接不可用，暂时无法返回装备。', 'error');
            return false;
        }
        _returnNavigationTimer = setTimeout(function() {
            _returnNavigationTimer = null;
            if (!_returnCharacterBuildButton) return;
            _returnCharacterBuildButton.disabled = false;
            _returnCharacterBuildButton.textContent = '← 返回装备';
            toast('返回装备未完成，请重试。', 'error');
        }, 4000);
        return true;
    }

    function request(cmd, payload, callback) {
        payload = payload || {};
        if (!Object.prototype.hasOwnProperty.call(payload, 'v')) payload.v = 1;
        return _mux.request(cmd, payload, callback);
    }

    function bindTooltip(node, item) {
        if (!node || !item || !item.name || typeof PanelTooltip === 'undefined') return;
        var tooltipBinder = _tooltipScope || PanelTooltip;
        tooltipBinder.bindAsyncHover(node, {
            cache:_tooltipCache, key:'craft:' + item.name, item:item,
            renderBasic:function(value) {
                return '<div class="kshop-tt-header"><b>' + escapeHtml(value.displayName || '未命名物品') + '</b></div>'
                    + '<div class="kshop-tt-loading">加载中…</div>';
            },
            renderRich:function(value, rich) {
                return PanelTooltip.buildItemRichHtml({
                    iconHtml:PanelTooltip.dynamicIconHtml(value.icon),
                    iconUrl:PanelTooltip.staticIconUrl(value.icon),
                    introHTML:rich.introHTML || '', descHTML:rich.descHTML || '',
                    document:rich && rich.document,
                    rootClass:'crafting-tooltip', layoutType:PanelTooltip.inferLayoutType(value.majorType || value.use)
                });
            },
            fetch:function(_, callback) { request('tooltip', {itemName:String(item.name)}, callback); }
        });
    }

    function releaseTooltipTree(root) {
        if (!root) return 0;
        if (_tooltipScope && typeof _tooltipScope.releaseTree === 'function') {
            return _tooltipScope.releaseTree(root);
        }
        if (typeof PanelTooltip !== 'undefined' && PanelTooltip
                && typeof PanelTooltip.releaseTree === 'function') {
            return PanelTooltip.releaseTree(root);
        }
        return 0;
    }

    function rememberPreview(response, recipeIndex, craftCount) {
        _previewCheckpoint = {category:_category, recipeIndex:Number(recipeIndex), craftCount:Number(craftCount), preview:response};
        _checkpointRetryIntent = null;
    }

    function restorePreviewCheckpoint(recipeIndex) {
        var checkpoint = _previewCheckpoint;
        if (!checkpoint || checkpoint.category !== _category || checkpoint.recipeIndex !== Number(recipeIndex)) return false;
        _preview = checkpoint.preview; applyBalance(_preview.balance); return true;
    }

    function clearPreviewCheckpoint() {
        _previewCheckpoint = null;
        _checkpointRetryIntent = null;
    }

    function requiresReconcile(response) {
        return !!(response && response.requiresReconcile) || (response && response.error) === 'reconcile_required';
    }

    function sameJson(left, right) {
        if (left === right) return true;
        if (Array.isArray(left) || Array.isArray(right)) {
            return Array.isArray(left) && Array.isArray(right)
                && left.length === right.length && left.every(function(value, index) {
                    return sameJson(value, right[index]);
                });
        }
        if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
        var leftKeys = Object.keys(left).sort(), rightKeys = Object.keys(right).sort();
        return leftKeys.length === rightKeys.length && leftKeys.every(function(key, index) {
            return key === rightKeys[index] && sameJson(left[key], right[key]);
        });
    }

    function enterNeedsReconcile() {
        if (!_needsReconcile) _reconcileEpoch++;
        _needsReconcile = true;
        _queuedCommitIntent = null;
    }

    function isTransportUncertain(response) {
        var error = response && response.error;
        return error === 'timeout' || error === 'client_timeout' || error === 'disconnected'
            || error === 'malformed_response' || error === 'invalid_response';
    }

    function isWriteAmbiguous(response, dispatched) {
        return requiresReconcile(response) || (dispatched && isTransportUncertain(response));
    }

    function requiresAuthorityRefresh(response) {
        var error = response && response.error;
        return error === 'category_not_found' || error === 'recipe_not_found' || error === 'item_not_found'
            || error === 'stale_state' || error === 'material_missing' || error === 'insufficient_money'
            || error === 'insufficient_kpoint' || error === 'inventory_full' || error === 'level_locked'
            || error === 'batch_not_supported';
    }

    function costText(cost) {
        var parts = [];
        if (Number(cost.money || 0)) parts.push(formatNumber(cost.money) + ' 金币');
        if (Number(cost.kpoints || 0)) parts.push(formatNumber(cost.kpoints) + ' K 点');
        return parts.length ? parts.join(' / ') : '无货币消耗';
    }
    function availabilityText(code) {
        var labels = {ready:'可合成', mod_return_failed:'插件无法返还', infrastructure_locked:'基建不足', level_locked:'等级不足', material_missing:'材料不足',
            insufficient_money:'金币不足', insufficient_kpoint:'K点不足', inventory_full:'空间不足'};
        return labels[code] || '暂不可合成';
    }
    function iconHtml(iconName, cls) {
        if (typeof iconName !== 'string' || !iconName) {
            return '<span class="kshop-icon-placeholder"></span>';
        }
        var html = typeof Icons !== 'undefined' && Icons.html
            ? Icons.html(iconName, cls || 'kshop-icon', ' onerror="this.style.display=\'none\'"') : '';
        return html || '<span class="kshop-icon-placeholder"></span>';
    }
    function staticIconUrl(iconName) {
        return typeof iconName === 'string' && iconName
            && typeof Icons !== 'undefined' && Icons.resolveStatic
            ? (Icons.resolveStatic(iconName) || '') : '';
    }
    function formatNumber(value) { var number = Number(value || 0); return isNaN(number) ? '0' : number.toLocaleString(); }
    function escapeHtml(value) { return String(value == null ? '' : value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
    function toast(message, severity, opts) { if (typeof Toast !== 'undefined') Toast.add(message, severity, opts); }
    // 语义音效命令式入口（契约 §8）：仅本地校验 / 权威结果路径使用，静态元素走 data-audio-cue
    function cue(name) {
        var A = window.BootstrapAudio;
        if (A && typeof A.cue === 'function') A.cue(name);
    }
    function errorMessage(error) {
        var messages = {category_not_found:'未找到该合成分类。', invalid_category:'未找到该合成分类。', recipe_not_found:'配方已变化。', item_not_found:'未找到该材料或配方物品。',
            level_locked:'角色等级与逆向等级不足。', material_missing:'所需材料不足。',
            infrastructure_locked:'基建等级不足。', insufficient_money:'金币不足。',
            insufficient_kpoint:'K 点不足。', inventory_full:'背包空间不足。', stale_state:'物品状态已变化，请重新核对。',
            nothing_purchasable:'当前没有可从商店购买的缺失材料。', invalid_price:'商品定价异常，请稍后重试。',
            domain_cap:'该物品已达持有上限。', quantity_overflow:'该物品的堆叠数量已达上限。',
            domain_rejected:'该物品无法通过远程采购交付。', invalid_plan:'无法核对交付位置，请刷新后重试。',
            future_drug_loadout_version:'当前版本无法读取药剂栏配置。', authority_unavailable:'物品容器尚未就绪。',
            commit_failed:'补齐材料未完成，请重新核对资产。',
            batch_not_supported:'该配方包含装备产物或装备素材，只能逐份合成。',
            mod_return_failed:'已装插件无法安全返还。请换用未装插件的装备，或在战备箱备好后启用直扣。',
            busy:'正在处理另一项合成，请稍候。', reconcile_required:'上次提交结果需要重新核对。',
            stale_snapshot:'材料目录已更新，请重新同步。',
            malformed_response:'合成响应不完整，请重试。', timeout:'合成响应超时。', client_timeout:'合成响应超时。', disconnected:'连接已断开。'};
        var fallback = _mode === 'materials' ? '材料档案读取失败，请重试。' : '合成操作失败，请重试。';
        return messages[error] || (typeof PlayerCopy !== 'undefined' && PlayerCopy
            ? PlayerCopy.text(error, {domain:'crafting', fallback:fallback})
            : fallback);
    }

    return {debugState:function() { return {mode:_mode, category:_category, selectedIndex:_selectedIndex, craftCount:_craftCount,
        cookingActive:_cookingActive,
        cooking:_cookingActive && typeof CookingPanel !== 'undefined' && CookingPanel
            && typeof CookingPanel.debugState === 'function' ? CookingPanel.debugState() : null,
        chemistryActive:_chemistryActive,
        chemistry:_chemistryActive && typeof ChemistryPanel !== 'undefined' && ChemistryPanel
            && typeof ChemistryPanel.debugState === 'function' ? ChemistryPanel.debugState() : null,
        communeActive:_communeActive,
        commune:_communeActive && typeof CommunePanel !== 'undefined' && CommunePanel
            && typeof CommunePanel.debugState === 'function' ? CommunePanel.debugState() : null,
        bartendingActive:_bartendingActive,
        bartending:_bartendingActive && typeof BartendingPanel !== 'undefined' && BartendingPanel
            && typeof BartendingPanel.debugState === 'function' ? BartendingPanel.debugState() : null,
        armoryActive:_armoryActive,
        armory:_armoryActive && typeof ArmoryPanel !== 'undefined' && ArmoryPanel
            && typeof ArmoryPanel.debugState === 'function' ? ArmoryPanel.debugState() : null,
        ironspearActive:_ironspearActive,
        ironspear:_ironspearActive && typeof IronspearPanel !== 'undefined' && IronspearPanel
            && typeof IronspearPanel.debugState === 'function' ? IronspearPanel.debugState() : null,
        filterPath:_filterPath.slice(), craftableOnly:_craftableOnly, searchQuery:_searchQuery,
        useBattleBox:_useBattleBox && battleBoxAccessible(),
        battleBoxAccessible:battleBoxAccessible(),
        craftableCount:_snapshot && _snapshot.recipes ? _snapshot.recipes.filter(function(recipe) { return recipe.canCraftOne === true; }).length : 0,
        busy:_busy, previewBusy:_previewBusy, planBusy:_planBusy,
        queuedCommit:_queuedCommitIntent ? {
            recipeIndex:_queuedCommitIntent.recipeIndex,
            craftCount:_queuedCommitIntent.craftCount,
            useBattleBox:!!_queuedCommitIntent.useBattleBox
        } : null,
        organizerBusy:_organizerBusy,
        organizerMounted:_organizerMounted,
        needsReconcile:_needsReconcile, needsRefresh:_needsRefresh, reconcileEpoch:_reconcileEpoch,
        previewFlight:_previewFlight ? {recipeIndex:_previewFlight.recipeIndex, craftCount:_previewFlight.craftCount} : null,
        previewQueued:_previewQueued ? {recipeIndex:_previewQueued.recipeIndex, craftCount:_previewQueued.craftCount} : null,
        checkpointRetry:_checkpointRetryIntent ? {
            recipeIndex:_checkpointRetryIntent.recipeIndex,
            craftCount:_checkpointRetryIntent.craftCount
        } : null,
        previewCheckpoint:_previewCheckpoint ? {category:_previewCheckpoint.category,
            recipeIndex:_previewCheckpoint.recipeIndex, craftCount:_previewCheckpoint.craftCount} : null,
        gender:_snapshot && _snapshot.gender,
        inspector:_inspector && _inspector.debugState ? _inspector.debugState() : null,
        materials:_materials && _materials.debugState ? _materials.debugState() : null,
        detail:_detailPresenter && _detailPresenter.debugState ? _detailPresenter.debugState() : null,
        materialSessionVersion:_materialSessionVersion,
        materialSnapshotId:_materialSnapshotId,
        materialSnapshotIntentGeneration:_materialSnapshotIntentGeneration,
        recipeSnapshot:_recipeSnapshotIntent ? {
            generation:_recipeSnapshotIntent.generation,
            callId:_recipeSnapshotIntent.callId,
            kind:_recipeSnapshotIntent.kind,
            category:_recipeSnapshotIntent.use.category,
            recipeIndex:_recipeSnapshotIntent.use.recipeIndex,
            productName:_recipeSnapshotIntent.use.productName,
            recipeOrigin:_recipeSnapshotIntent.use.recipeOrigin,
            sourceKey:_recipeSnapshotIntent.use.sourceKey,
            selectedName:_recipeSnapshotIntent.selectedName
        } : null,
        materialShopNavigation:_materialShopNavigation ? {
            generation:_materialShopNavigation.generation,
            callId:_materialShopNavigation.callId,
            materialSnapshotId:_materialShopNavigation.materialSnapshotId,
            materialName:_materialShopNavigation.materialName,
            shopId:_materialShopNavigation.shopId,
            catalogIndex:_materialShopNavigation.catalogIndex,
            sourceKey:_materialShopNavigation.sourceKey
        } : null,
        procurementNavigation:_procurementNavigation ? {
            generation:_procurementNavigation.generation,
            stage:_procurementNavigation.stage,
            recipeId:_procurementNavigation.recipeId,
            materialName:_procurementNavigation.materialName,
            shopId:_procurementNavigation.shopId,
            catalogIndex:_procurementNavigation.catalogIndex,
            entryId:_procurementNavigation.entryId,
            kshopCategory:_procurementNavigation.kshopCategory,
            navigationCallId:_procurementNavigation.navigationCallId
        } : null,
        nestedRecipeNavigation:_nestedRecipeNavigation ? {
            generation:_nestedRecipeNavigation.generation,
            sourceCategory:_nestedRecipeNavigation.sourceCategory,
            sourceRecipeIndex:_nestedRecipeNavigation.sourceRecipeIndex,
            sourceRecipeId:_nestedRecipeNavigation.sourceRecipeId,
            materialName:_nestedRecipeNavigation.materialName,
            targetCategory:_nestedRecipeNavigation.targetCategory,
            targetRecipeIndex:_nestedRecipeNavigation.targetRecipeIndex,
            targetRecipeId:_nestedRecipeNavigation.targetRecipeId,
            callId:_nestedRecipeNavigation.callId
        } : null,
        materialRecipeReturn:_materialRecipeReturn ? {
            materialName:_materialRecipeReturn.materialName
        } : null,
        canReturnCharacterBuild:_canReturnCharacterBuild,
        panelInstanceId:_panelInstanceId,
        mux:_mux.debugState()}; }};
})();
