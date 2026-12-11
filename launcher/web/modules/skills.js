/** Skill panel — manage loadout/passives/order and trainer preview/commit flows. */
var SkillsPanel = (function() {
    'use strict';

    var Library = typeof SkillsLibrary !== 'undefined' ? SkillsLibrary : null;
    var Trainer = typeof SkillsTrainer !== 'undefined' ? SkillsTrainer : null;
    var Loadout = typeof SkillsLoadout !== 'undefined' ? SkillsLoadout : null;
    var Interactions = typeof SkillsInteractions !== 'undefined' ? SkillsInteractions : null;
    var Presenter = typeof SkillsRender !== 'undefined' ? SkillsRender : null;
    var Diagnostics = typeof SkillsDiagnostics !== 'undefined' ? SkillsDiagnostics : null;
    if (!Library || !Trainer || !Loadout || !Interactions || !Presenter || !Diagnostics) {
        throw new Error('SkillsPanel load order: item-filter.js, skills-library.js, skills-trainer.js, skills-loadout.js, skills-interactions.js, skills-render.js, skills-diagnostics.js, then skills.js.');
    }

    var _scaleEl = null, _scaleHandle = null, _shell = null, _tooltipScope = null, _helpAction = null;
    var _leftRoot = null, _rightRoot = null, _list = null, _search = null;
    var _searchToggle = null, _searchControls = null, _searchExpanded = false, _searchComposing = false, _committedSearchQuery = '', _selectionClearedByFilter = false;
    var _filterNavigators = {}, _filterBoard = null, _filterResetButton = null;
    var _filterPaths = {manage:emptyFilterPaths(), trainer:emptyFilterPaths()};
    var _refreshButton = null, _diagnosticButton = null, _switchButton = null, _returnFocus = null;
    var _snapshot = null, _view = 'manage', _initData = null, _selectedKey = '', _armedSkillKey = '';
    var _desiredLevel = 1, _preview = null, _schemaError = '', _lastDiagnostic = null;
    var _previewTimer = null, _previewIntent = 0, _previewLoading = false, _previewError = '', _previewReceivedAt = 0;
    var _trainerExpired = false;
    var _pendingFocusKey = '';
    var _density = null, _densityToggle = null;
    var _drag = null, _dragBroker = null, _dragSourceView = null, _dragSlotSourceView = null;
    var _dragTargetView = null, _dragSlotTargetView = null, _dragOrderTargetView = null, _dragUnequipTargetView = null;
    var _switchWaitTimer = null, _switchPending = false, _switchPendingStatus = '', _switchFocusKey = '';
    var _config = (typeof window !== 'undefined' && window.__SKILLS_CONFIG__) || {};
    var _responseTrace = Diagnostics.createResponseTrace({
        send:function(message) { return Bridge.send(message); },
        now:function() { return performance.now(); },
        requestFrame:function(callback) { return requestAnimationFrame(callback); },
        cancelFrame:function(handle) { cancelAnimationFrame(handle); }
    });

    var _coordinator = new SkillRuntime.SkillCoordinator({
        send: function(message) { return Bridge.send(message); },
        timeoutMs: _config.requestTimeoutMs,
        sessionNonce: _config.sessionNonce,
        onState: onCoordinatorState,
        onSnapshot: onAuthoritativeSnapshot,
        onError: onCoordinatorError,
        onResponseReceived:function(response) { _responseTrace.received(response); },
        validateSnapshot: function(snapshot, view) { return validateSnapshot(snapshot, view || _view); }
    });

    var _renderer = Presenter.create({
        getState:function() {
            return {
                view:_view, snapshot:_snapshot, selectedKey:_selectedKey, armedSkillKey:_armedSkillKey, desiredLevel:_desiredLevel,
                preview:_preview, previewLoading:_previewLoading, previewError:_previewError,
                trainerExpired:_trainerExpired, schemaError:_schemaError, pendingFocusKey:_pendingFocusKey,
                writeBlocked:_coordinator.isWriteBlocked(), coordinatorState:_coordinator.getState(),
                filtered:hasActiveSearchOrFilter()
            };
        },
        focusKeyOf:focusKeyOf, restoreFocusKey:restoreFocusKey,
        clearElement:function(element) { Workbench.clearElement(element); },
        empty:empty, iconNode:iconNode, safeNumber:safeNumber, cooldownText:cooldownText,
        healthLabel:healthLabel, compactStateLabel:compactStateLabel, skillAriaLabel:skillAriaLabel,
        normalizeAS2Description:normalizeAS2Description, escapeHtml:escapeHtml, button:button,
        consumeDragClick:function() { return !!(_drag && _drag.consumeClick()); },
        selectSkill:selectSkill, reorderTo:reorderTo, adjacentVisibleEntry:adjacentVisibleEntry,
        bindSkillTooltip:bindSkillTooltip, selectedEntry:selectedEntry,
        copyDiagnostic:copyDiagnostic, requestClose:requestClose, writesDisabled:writesDisabled,
        featuresFor:featuresFor, openFeatures:openFeaturePage,
        writeCommand:writeCommand, stageDesiredLevel:stageDesiredLevel, setDesiredLevel:setDesiredLevel,
        setDesiredLevelState:function(level) { _desiredLevel = Number(level); },
        targetMaxLevel:targetMaxLevel,
        prepareLearnConfirmation:prepareLearnConfirmation, scheduleLearnPreview:scheduleLearnPreview,
        errorMessage:Presenter.errorMessage, clearPendingFocus:function() { _pendingFocusKey = ''; },
        onSlotClick:onSlotClick, onSlotKeyDown:onSlotKeyDown, proposeUnequip:proposeUnequip,
        canArmSkill:canArmSkill, armSkill:armSkill, cancelArmedSkill:cancelArmedSkill, equipPlan:equipPlan, entryByKey:entryByKey
    });

    var _featureEditor = Presenter.createFeatureEditor({
        getState:function() { return {shell:_shell, rightRoot:_rightRoot, helpAction:_helpAction,
            view:_view, snapshot:_snapshot, schemaError:_schemaError}; },
        featuresFor:featuresFor, button:button, empty:empty, helpSpec:skillHelpSpec,
        getCoordinatorState:function() { return _coordinator.getState(); },
        isWriteBlocked:function() { return _coordinator.isWriteBlocked(); },
        retryReconcile:function() { _coordinator.retryReconcile(); },
        requestSnapshot:requestSnapshot, requestClose:requestClose, writeCommand:writeCommand
    });
    Panels.register('skills', {
        create: createDOM,
        onOpen: onOpen,
        onRebind: onRebind,
        onClose: cleanup,
        onRequestClose: requestClose,
        onForceClose: function() { cleanup(); toast('连接已断开，技能面板已关闭。', 'error', {persistAfterClose:true}); }
    });

    function createDOM() {
        _scaleEl = document.createElement('div');
        _scaleEl.className = 'panel-scale-shell skills-scale-shell';
        _scaleEl.addEventListener('keydown', onPanelKeyDown);
        return _scaleEl;
    }

    function onOpen(el, initData) {
        _returnFocus = document.activeElement && !el.contains(document.activeElement) ? document.activeElement : null;
        beginOpen(initData || {});
    }

    function onRebind(el, initData) {
        var result = _coordinator.queueRebind(initData || {}, beginOpen);
        if (result === 'queued') {
            toast('上一个操作仍在确认，页面会稍后自动切换。', 'warning');
            refreshStateControls();
        }
    }

    function beginOpen(initData) {
        var viewFocus = _renderer.captureViewFocus(_shell) || _switchFocusKey;
        cleanupView(false);
        _tooltipScope = typeof PanelTooltip !== 'undefined' && PanelTooltip.createScope
            ? PanelTooltip.createScope('skills', {profile:'dense-inspect'}) : null;
        _initData = initData || {};
        _responseTrace.open(String(_initData.panelInstanceId || ''));
        _view = _initData.view === 'trainer' ? 'trainer' : 'manage';
        _snapshot = null;
        _selectedKey = typeof _initData.focusSkillKey === 'string' ? _initData.focusSkillKey : '';
        _desiredLevel = 1; _preview = null; _schemaError = ''; _lastDiagnostic = null; _searchExpanded = false; _searchComposing = false; _committedSearchQuery = ''; _selectionClearedByFilter = false;
        _previewLoading = false; _previewError = ''; _previewReceivedAt = 0; _trainerExpired = false; _pendingFocusKey = '';
        var opened = _coordinator.open(_initData);
        buildDOM();
        _renderer.restoreViewFocus(viewFocus);
        if (!opened) {
            _coordinator.close();
            _schemaError = '界面内容已过期，请重新打开技能面板。';
            renderAll();
            return;
        }
        if (!_scaleHandle && typeof PanelScale !== 'undefined') _scaleHandle = PanelScale.attach(_scaleEl, 1024, 576);
        if (_coordinator.getState() === 'needs_reconcile') _coordinator.retryReconcile();
        else if (_coordinator.getState() === 'idle') requestSnapshot();
        refreshStateControls();
    }

    function buildDOM() {
        if (!_shell) {
            _shell = new Workbench.DualPaneShell({profile:_view === 'trainer' ? 'library-decision' : 'library-action-strip'});
            var shellRoot = _shell.getRoot();
            shellRoot.classList.add('skills-panel');
            shellRoot.setAttribute('data-workbench-skin', 'skills');
            _scaleEl.appendChild(shellRoot);
        } else if (_shell.getRoot().getAttribute('data-skill-view') !== _view) {
            if (_view === 'trainer') _shell.setProfile('library-decision');
            else _shell.setProfile('library-action-strip');
        }
        var root = _shell.getRoot();
        root.setAttribute('data-skill-view', _view);
        Presenter.updateShellHeader(_shell, _view === 'trainer');

        _density = new Workbench.GridDensityController({panelId:'skills', compactClass:'skills-density-compact'});
        _density.register(root);
        _densityToggle = _density.createToggle();
        _densityToggle.classList.add('skills-density-toggle');
        _densityToggle.setAttribute('aria-label', '技能库布局');
        _densityToggle.title = '只切换技能库的完整卡片或紧凑瓦片；快捷技能带保持固定';
        var densityLabel = _densityToggle.querySelector('.item-grid-mode-label');
        if (densityLabel) densityLabel.textContent = '技能库';
        var fullDensity = _densityToggle.querySelector('[data-layout-mode="full"]');
        var compactDensity = _densityToggle.querySelector('[data-layout-mode="compact"]');
        if (fullDensity) { fullDensity.title = '技能库显示名称、等级与状态'; fullDensity.setAttribute('data-focus-key', 'header:full'); }
        if (compactDensity) { compactDensity.title = '技能库使用方块图标瓦片，一屏查看更多技能'; compactDensity.setAttribute('data-focus-key', 'header:compact'); }
        _shell.addHeaderAction(_densityToggle);
        if (_view === 'trainer') {
            _switchButton = button('管理技能', 'workbench-mode-btn skills-switch-manage-btn', requestManageView);
            _switchButton.title = '保留当前选择并打开技能管理';
            _shell.addHeaderAction(_switchButton);
        } else if (_initData && _initData.canReturnTrainer === true) {
            _switchButton = button('返回研习', 'workbench-mode-btn skills-switch-trainer-btn', requestTrainerView);
            _switchButton.title = '仅本次教师入口有效；返回后需要重新取得学习预览';
            _shell.addHeaderAction(_switchButton);
        } else if (Interactions.canReturnCharacterBuild(_view, _initData)) {
            _switchButton = button('← 返回构筑', 'workbench-mode-btn skills-return-character-btn', requestCharacterBuild);
            _switchButton.title = '返回角色构筑并重新读取当前装备与属性';
            _shell.addHeaderAction(_switchButton);
        }
        _helpAction = new WorkbenchComponents.HelpAction({shell:_shell, spec:skillHelpSpec()});
        _helpAction.button.classList.add('skills-help-btn');
        _helpAction.button.setAttribute('data-focus-key', 'header:help');
        _refreshButton = button('刷新', 'workbench-mode-btn skills-refresh-btn', function() {
            if (_coordinator.getState() === 'needs_reconcile') _coordinator.retryReconcile();
            else requestSnapshot();
        });
        _refreshButton.hidden = true;
        _shell.addHeaderAction(_refreshButton);
        _diagnosticButton = button('复制诊断信息', 'workbench-mode-btn skills-diagnostic-btn skills-header-diagnostic', function() {
            copyDiagnostic(_schemaError ? 'skill_data_error' : _coordinator.getState());
        });
        _diagnosticButton.hidden = true;
        _shell.addHeaderAction(_diagnosticButton);
        var closeButton = button('×', 'workbench-close-btn', function() { requestClose('header'); });
        closeButton.setAttribute('aria-label', '关闭技能面板');
        closeButton.setAttribute('data-audio-cue', 'back');
        closeButton.setAttribute('data-focus-key', 'header:close');
        _shell.addHeaderAction(closeButton);

        var leftView = createLeftView();
        var rightView = createRightView();
        _shell.mountInitial(leftView, rightView);
        renderAll();
    }

    function createLeftView() {
        _leftRoot = document.createElement('div');
        _leftRoot.className = 'workbench-view skills-library-view';
        var header = document.createElement('div'); header.className = 'skills-library-header';
        var titleRow = document.createElement('div'); titleRow.className = 'skills-library-title-row';
        var title = document.createElement('div'); title.className = 'skills-section-title';
        title.textContent = _view === 'trainer' ? '当前教师可研习技能' : '已学技能库';
        titleRow.appendChild(title);
        _filterResetButton = button('清除筛选', 'skills-filter-reset', clearSkillFilters);
        _filterResetButton.hidden = true;
        titleRow.appendChild(_filterResetButton);
        var controls = document.createElement('div'); controls.className = 'skills-library-controls skills-search-inline'; controls.id = 'skills-search-controls';
        _searchControls = controls;
        _search = document.createElement('input'); _search.type = 'search'; _search.className = 'skills-search-input';
        _search.placeholder = '搜索技能 (/)'; _search.setAttribute('aria-label', '搜索技能'); _search.setAttribute('data-browser-native', '1');
        var searchClear = button('×', 'skills-search-clear', function() { setSearchExpanded(false); if (_search) _search.focus(); });
        searchClear.setAttribute('aria-label', '清空搜索'); searchClear.hidden = true; _searchToggle = searchClear;
        var applySkillSearch = function() {
            _committedSearchQuery = _search ? String(_search.value || '') : '';
            _searchExpanded = !!_committedSearchQuery; searchClear.hidden = !_committedSearchQuery; renderList({preserveScroll:false});
        };
        _search.addEventListener('compositionstart', function() { _searchComposing = true; });
        _search.addEventListener('compositionend', function() { _searchComposing = false; applySkillSearch(); });
        _search.addEventListener('input', function(event) { if (!_searchComposing && !(event && event.isComposing)) applySkillSearch(); });
        _search.addEventListener('keydown', function(event) {
            if (event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return;
            event.preventDefault(); event.stopPropagation();
            if (_search.value) setSearchExpanded(false); else _search.blur();
        });
        controls.appendChild(_search); controls.appendChild(searchClear);
        titleRow.appendChild(controls); header.appendChild(titleRow);
        _filterBoard = document.createElement('div');
        _filterBoard.className = 'skills-filter-board';
        skillFilterDefinitions().forEach(function(definition) {
            var group = document.createElement('div');
            group.className = 'skills-filter-group';
            var startCollapsed = definition.collapsed && !(Workbench.PanelPrefs && Workbench.PanelPrefs.read('skills', 'filterExpanded:' + definition.id, false) === true);
            if (definition.collapsed) group.classList.add('collapsible');
            if (startCollapsed) group.classList.add('collapsed');
            group.setAttribute('data-skill-filter', definition.id);
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', definition.label + '筛选');
            var label = document.createElement('span');
            label.className = 'skills-filter-label';
            label.textContent = definition.label;
            if (definition.collapsed) {
                label.setAttribute('tabindex', '0');
                label.setAttribute('role', 'button');
                label.setAttribute('aria-expanded', startCollapsed ? 'false' : 'true');
                label.title = (startCollapsed ? '点击展开' : '点击收起') + '“' + definition.label + '”筛选';
            }
            group.appendChild(label);
            var value = document.createElement('span');
            value.className = 'skills-filter-value';
            value.setAttribute('aria-hidden', 'true');
            group.appendChild(value);
            var navigator = new ItemFilter.FilterNavigator({
                tree:ItemFilter.build([], definition.classifier), path:filterPathsForView()[definition.id],
                presentation:'drilldown', allLabel:'不限', ariaLabel:definition.label + '筛选',
                visualStyle:'catalog', autoDescendSingle:false,
                onChange:function(path) {
                    filterPathsForView()[definition.id] = path.slice();
                    cue('select');
                    refreshFilterReset(); refreshFilterValue(definition.id); renderList({preserveScroll:false});
                }
            });
            navigator.root.classList.add('skills-filter-navigator');
            _filterNavigators[definition.id] = navigator;
            group.appendChild(navigator.root);
            if (definition.collapsed) {
                label.addEventListener('click', function() { toggleSkillFilterCollapsed(definition.id); });
                label.addEventListener('keydown', function(event) {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        toggleSkillFilterCollapsed(definition.id);
                    }
                });
            }
            _filterBoard.appendChild(group);
        });
        header.appendChild(_filterBoard);
        _list = document.createElement('div'); _list.className = 'skills-library-list';
        _list.setAttribute('role', 'listbox');
        _list.setAttribute('aria-label', _view === 'trainer' ? '教师目录' : '技能库'); _list.tabIndex = -1;
        _leftRoot.appendChild(header); _leftRoot.appendChild(_list);
        installPointerDrag();
        return simpleView('skills:library', 'catalog', ['L'], _leftRoot);
    }

    function createRightView() {
        _rightRoot = document.createElement('div');
        _rightRoot.className = 'workbench-view skills-action-view';
        if (_view === 'trainer') _rightRoot.classList.add('skills-trainer-view');
        return simpleView('skills:actions', 'detail', ['R'], _rightRoot);
    }

    function simpleView(key, kind, slots, root) {
        return {
            instanceKey: key, instancePolicy: 'singletonByBinding', viewKind: kind, allowedSlots: slots,
            mount: function(container) { container.appendChild(root); },
            unmount: function() { if (root.parentNode) root.parentNode.removeChild(root); }
        };
    }

    function renderAll() {
        renderMetrics(); refreshFilterModel(); renderList(undefined, true); renderDetail(); refreshStateControls();
    }

    function renderMetrics() {
        var player = _snapshot && _snapshot.player || {};
        if (!_shell) return;
        if (_view !== 'trainer') return;
        _shell.setMetric('level', '等级', safeNumber(player.level));
        _shell.setMetric('sp', '技能点', safeNumber(player.skillPoints));
    }

    function activeSearchQuery() { return _searchComposing ? _committedSearchQuery : (_search ? String(_search.value || '') : ''); }
    function hasActiveSearchOrFilter() {
        var p = filterPathsForView();
        return !!(activeSearchQuery().trim() || (p && (p.form.length || p.status.length || p.school.length)));
    }
    function renderList(renderOptions, renderingAll) {
        var entries = visibleEntries(), selectionHidden = false;
        if (_view === 'trainer' && _selectedKey && _snapshot && !entries.some(function(entry) { return entry.skillKey === _selectedKey; })) {
            _selectedKey = ''; _selectionClearedByFilter = true; cancelPreviewWork(); clearPreviewState(); selectionHidden = true;
        }
        if (_armedSkillKey && !entries.some(function(entry) { return entry.skillKey === _armedSkillKey; })) {
            _armedSkillKey = ''; selectionHidden = true;
        }
        _renderer.renderList(_list, entries, renderOptions);
        if (selectionHidden && !renderingAll) { renderDetail(); refreshStateControls(); }
        var equipButton = !renderingAll && _rightRoot && _rightRoot.querySelector('[data-focus-key="action:equip"]');
        if (equipButton) equipButton.disabled = !canArmSkill(selectedEntry(), entries);
    }
    function visibleEntries() {
        return Library.visibleEntries(_snapshot, _view, activeSearchQuery(), filterPathsForView(), trainerPlayer());
    }
    function setSearchExpanded(expanded) {
        _searchExpanded = !!expanded;
        if (_searchExpanded) { if (_search) { _search.focus(); if (_search.select) _search.select(); } return; }
        var hadValue = !!((_search && _search.value) || _committedSearchQuery);
        _searchComposing = false; _committedSearchQuery = '';
        if (_search) { _search.value = ''; if (document.activeElement === _search) _search.blur(); }
        if (_searchToggle) _searchToggle.hidden = true;
        if (hadValue) renderList({preserveScroll:false});
    }

    function onPanelKeyDown(event) {
        if (!event || event.isComposing || event.keyCode === 229 || event.defaultPrevented || event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
        var target = event.target;
        var tag = target && target.tagName ? String(target.tagName).toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || (_shell && _shell.hasModal())) return;
        event.preventDefault();
        setSearchExpanded(true);
    }

    function sourceEntries() { return Library.sourceEntries(_snapshot, _view); }
    function refreshFilterModel() {
        var entries = sourceEntries(), paths = filterPathsForView();
        skillFilterDefinitions().forEach(function(definition) {
            var navigator = _filterNavigators[definition.id];
            if (!navigator) return;
            var tree = definition.buildTree ? definition.buildTree(entries) : ItemFilter.build(entries, definition.classifier);
            navigator.setModel(tree, paths[definition.id]);
            paths[definition.id] = navigator.path.slice();
            refreshFilterValue(definition.id);
        });
        refreshFilterReset();
    }

    function emptyFilterPaths() { return Library.emptyFilterPaths(); }
    function filterPathsForView() {
        var paths = _filterPaths[_view];
        if (!paths || Array.isArray(paths)) paths = _filterPaths[_view] = emptyFilterPaths();
        return paths;
    }
    function skillFilterDefinitions() { return Library.filterDefinitions(_view, trainerPlayer()); }
    function clearSkillFilters() {
        var paths = filterPathsForView();
        skillFilterDefinitions().forEach(function(definition) {
            paths[definition.id] = [];
            if (_filterNavigators[definition.id]) _filterNavigators[definition.id].setPath([], true);
            refreshFilterValue(definition.id);
        });
        refreshFilterReset(); renderList({preserveScroll:false});
    }
    function refreshFilterReset() {
        if (!_filterResetButton) return;
        var paths = filterPathsForView();
        _filterResetButton.hidden = !(paths.form.length || paths.status.length || paths.school.length);
    }
    function toggleSkillFilterCollapsed(id) {
        var group = _filterBoard && _filterBoard.querySelector('.skills-filter-group[data-skill-filter="' + id + '"]');
        if (!group || !group.classList.contains('collapsible')) return;
        var collapsed = group.classList.toggle('collapsed');
        if (Workbench.PanelPrefs) Workbench.PanelPrefs.write('skills', 'filterExpanded:' + id, !collapsed);
        var label = group.querySelector('.skills-filter-label');
        if (label) {
            label.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            label.title = (collapsed ? '点击展开' : '点击收起') + '“' + skillFilterLabel(id) + '”筛选';
        }
    }
    function refreshFilterValue(id) {
        var group = _filterBoard && _filterBoard.querySelector('.skills-filter-group[data-skill-filter="' + id + '"]');
        if (!group) return;
        var value = group.querySelector('.skills-filter-value');
        if (!value) return;
        var navigator = _filterNavigators[id];
        var label = '';
        if (navigator && navigator.path && navigator.path.length) {
            var node = ItemFilter.nodeAt(navigator.tree, navigator.path);
            label = node && node.label ? node.label : navigator.path[navigator.path.length - 1];
        }
        value.textContent = label;
        var labelEl = group.querySelector('.skills-filter-label');
        if (labelEl) {
            var base = skillFilterLabel(id) + '筛选';
            labelEl.setAttribute('aria-label', label ? base + '，当前：' + label : base);
        }
    }
    function skillFilterLabel(id) {
        var definitions = skillFilterDefinitions();
        for (var i = 0; i < definitions.length; i++) if (definitions[i].id === id) return definitions[i].label;
        return id;
    }

    function syncSelectedSkillRows() {
        if (!_list) return;
        var rows = _list.querySelectorAll('.skills-library-row[data-skill-key]');
        for (var i = 0; i < rows.length; i++) {
            var selected = rows[i].getAttribute('data-skill-key') === _selectedKey;
            rows[i].classList.toggle('selected', selected);
            rows[i].setAttribute('aria-selected', selected ? 'true' : 'false');
        }
    }
    function selectSkill(skillKey) {
        var nextKey = String(skillKey || '');
        if (nextKey) _selectionClearedByFilter = false;
        if (nextKey && nextKey === _selectedKey) {
            var sameEntry = selectedEntry();
            syncSelectedSkillRows();
            if (_view === 'trainer' && sameEntry) {
                var decision = Trainer.reselectDecision(sameEntry, _desiredLevel, trainerSkillPoints(), _preview, _previewLoading, hasFreshPreviewToken(sameEntry));
                _desiredLevel = decision.desiredLevel;
                if (decision.needsPreview) scheduleLearnPreview(sameEntry, false);
            }
            return;
        }
        _selectedKey = nextKey; clearPreviewState();
        var entry = selectedEntry();
        if (_view === 'trainer' && entry) {
            _desiredLevel = Trainer.initialDesiredLevel(entry, trainerSkillPoints());
        }
        syncSelectedSkillRows();
        cue('select');
        if (_view === 'trainer' && entry) scheduleLearnPreview(entry, false);
        else renderDetail();
    }

    function selectedEntry() { return Library.entryByKey(_snapshot, _view, _selectedKey); }
    function renderDetail() {
        if (_armedSkillKey && !canArmSkill(entryByKey(_armedSkillKey))) _armedSkillKey = '';
        _renderer.renderDetail(_rightRoot); _featureEditor.render();
    }
    function featuresFor(skillKey) {
        return _snapshot && Array.isArray(_snapshot.features)
            ? _snapshot.features.filter(function(row) { return row.skillKey === skillKey; }) : [];
    }
    function openFeaturePage(skillKey) { _featureEditor.open(skillKey); }
    function adjacentVisibleEntry(entry, delta) {
        return Library.adjacent(visibleEntries(), entry, delta);
    }
    function reorderBlockReason(entry, role) {
        return Library.reorderBlockReason(entry, role, {
            writesDisabled:writesDisabled(entry),
            easyMode:!!(_snapshot && _snapshot.player && _snapshot.player.easyMode)
        });
    }
    function reorderTo(entry, target) {
        if (!target) return;
        var reason = reorderBlockReason(entry, 'source') || reorderBlockReason(target, 'target');
        if (reason) { toast(dragRejectMessage(reason), 'warning', {silent:true}); cue('illegal'); return; }
        writeCommand('reorder', {skillKey:entry.skillKey, targetIndex:Number(target.orderIndex),
            expectedRevision:Number(_snapshot.revision)});
    }

    function trainerSkillPoints() {
        var points = Number(_snapshot && _snapshot.player && _snapshot.player.skillPoints);
        return isFinite(points) && points > 0 ? Math.floor(points) : 0;
    }
    function targetMaxLevel(entry) {
        return Trainer.affordableMaxLevel(entry, trainerSkillPoints());
    }
    function normalizedDesiredLevel(entry, level) {
        return Trainer.normalizedDesiredLevel(entry, level, trainerSkillPoints());
    }
    function syncTargetSelector(target, entry) { _renderer.syncTargetSelector(target, entry); }
    function stageDesiredLevel(level, entry, target) {
        if (!entry || writesDisabled(entry)) return;
        var normalized = normalizedDesiredLevel(entry, level);
        if (_previewTimer !== null) { clearTimeout(_previewTimer); _previewTimer = null; }
        _previewIntent++; _desiredLevel = normalized; _previewLoading = true; _previewError = '';
        syncTargetSelector(target, entry);
        var result = _rightRoot && _rightRoot.querySelector('.skills-cost-card');
        if (result) {
            result.classList.add('updating');
            if (_preview && _preview.skillKey === entry.skillKey) result.classList.add('stale');
            var status = result.querySelector('.skills-preview-update-status');
            if (!status) { status = document.createElement('div'); status.className = 'skills-preview-update-status'; result.appendChild(status); }
            status.textContent = '目标已选 Lv.' + normalized + '，松开或确认后更新消耗。';
        }
        var commit = _rightRoot && _rightRoot.querySelector('.skills-trainer-commit');
        if (commit) { commit.disabled = true; commit.textContent = '确认目标后计算 Lv.' + normalized; }
    }

    function setDesiredLevel(level, immediate) {
        var entry = selectedEntry(); if (!entry) return;
        if (writesDisabled(entry)) return;
        _desiredLevel = normalizedDesiredLevel(entry, level); _previewError = '';
        scheduleLearnPreview(entry, immediate === true);
    }

    function clearPreviewState() {
        _preview = null; _previewError = ''; _previewReceivedAt = 0;
    }

    function cancelPreviewWork() {
        if (_previewTimer !== null) { clearTimeout(_previewTimer); _previewTimer = null; }
        _previewIntent++;
        _previewLoading = false;
    }

    function scheduleLearnPreview(entry, immediate, callback) {
        var currentLevel = Number(entry && entry.currentLevel || 0);
        if (_view !== 'trainer' || _trainerExpired || !entry || writesDisabled(entry)
                || currentLevel >= Number(entry.maxLevel || 1)
                || targetMaxLevel(entry) <= currentLevel) {
            cancelPreviewWork(); renderDetail(); return false;
        }
        if (immediate && _previewError === 'stale_state' && _coordinator.getState() === 'idle') {
            clearPreviewState();
            renderDetail(); refreshStateControls();
            return requestSnapshot();
        }
        if (_previewTimer !== null) clearTimeout(_previewTimer);
        var intent = ++_previewIntent;
        if (_preview && _preview.skillKey !== entry.skillKey) clearPreviewState();
        _previewError = ''; _previewLoading = true;
        renderDetail(); refreshStateControls();
        _previewTimer = setTimeout(function() {
            _previewTimer = null;
            requestLearnPreview(entry.skillKey, intent, callback);
        }, immediate ? 0 : previewDebounceMs());
        return true;
    }

    function requestLearnPreview(skillKey, intent, callback) {
        var entry = entryByKey(skillKey);
        if (!entry || intent !== _previewIntent || _trainerExpired) return;
        var requestedLevel = _desiredLevel;
        var callId = _coordinator.requestPreview({
            skillKey: entry.skillKey,
            desiredLevel: requestedLevel,
            trainerSession: String(_initData.trainerSession || ''),
            expectedRevision: Number(_snapshot.revision)
        }, function(response) {
            if (intent !== _previewIntent) return;
            _previewLoading = false;
            if (response.error === 'trainer_session_expired') return;
            if (response.success === true && response.skillKey === _selectedKey
                    && Number(response.desiredLevel) === _desiredLevel) {
                _preview = response; _previewError = ''; _previewReceivedAt = Date.now();
            } else {
                if (response.error === 'stale_state' || !_preview || _preview.skillKey !== _selectedKey) {
                    _preview = null; _previewReceivedAt = 0;
                }
                _previewError = String(response.error || 'preview_failed');
                if (response.error === 'initial_level_must_be_one') _desiredLevel = 1;
            }
            renderDetail(); refreshStateControls();
            if (callback) callback(_preview);
        });
        if (!callId && intent === _previewIntent) {
            _previewLoading = false; _previewError = 'busy'; renderDetail(); refreshStateControls();
            if (callback) callback(null);
        }
    }

    function previewDebounceMs() { return Trainer.previewDebounceMs(_config); }
    function hasFreshPreviewToken(entry) {
        return Trainer.hasFreshPreviewToken({
            preview:_preview,
            desiredLevel:_desiredLevel,
            receivedAt:_previewReceivedAt,
            config:_config
        }, entry, Date.now());
    }
    function prepareLearnConfirmation(entry) {
        if (!entry || writesDisabled(entry) || _trainerExpired) return;
        if (hasFreshPreviewToken(entry)) {
            commitLearnPreview(entry);
            return;
        }
        var expectedLevel = _desiredLevel;
        var expectedCost = (_preview && _preview.skillKey === entry.skillKey
            && Number(_preview.desiredLevel) === expectedLevel)
            ? Number(_preview.cost) : null;
        scheduleLearnPreview(entry, true, function(preview) {
            var current = selectedEntry();
            if (!preview || !current || !hasFreshPreviewToken(current)) return;
            if (expectedCost !== null && Number(preview.cost) !== expectedCost) {
                toast('研习消耗已变化，请核对新费用后再次点击研习。', 'warning');
                return;
            }
            commitLearnPreview(current);
        });
    }

    function commitLearnPreview(entry) {
        if (!_preview || !_preview.learnToken || !entry) return;
        var token = _preview.learnToken;
        clearPreviewState();
        writeCommand('learnCommit', {expectedLearnToken:token});
    }

    function equipOptions(entry) {
        var player = trainerPlayer();
        return {writesDisabled:_view !== 'manage' || _switchPending || writesDisabled(entry),
            easyMode:!!player && player.easyMode === true, revision:_snapshot && _snapshot.revision};
    }
    function canArmSkill(entry, entries) {
        var options = equipOptions(entry);
        return Loadout.canArm(entry, options) && (entries || visibleEntries()).indexOf(entry) >= 0
            && _snapshot.loadout.some(function(slot) { return Loadout.equipPlan(entry, slot, options).allowed; });
    }
    function equipPlan(entry, slot) { return Loadout.equipPlan(entry, slot, equipOptions(entry)); }
    function armSkill(skillKey) {
        if (!canArmSkill(entryByKey(skillKey))) return;
        _armedSkillKey = skillKey;
        renderDetail();
        _renderer.focusEquipTarget();
    }
    function cancelArmedSkill() {
        if (!_armedSkillKey) return false;
        var key = _armedSkillKey;
        _armedSkillKey = '';
        renderDetail();
        if (key !== _selectedKey || !restoreFocusKey('action:equip')) restoreFocusKey('skill:' + key);
        return true;
    }

    function onSlotClick(slot) {
        if (_drag && _drag.consumeClick()) return;
        if (_armedSkillKey) proposeEquip(entryByKey(_armedSkillKey), slot);
        else if (slot.skillKey) selectSkill(slot.skillKey);
    }

    function onSlotKeyDown(event, slot) {
        if (!event.altKey || event.isComposing || event.ctrlKey || event.metaKey
                || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault(); event.stopPropagation();
        var target = loadoutSlot(Number(slot.slot) + (event.key === 'ArrowLeft' ? -1 : 1));
        if (!target) return;
        // 焦点跟随被移动的技能，连续按 Alt+方向键可继续横向调整。
        moveQuickSlot(slot, target, 'slot:' + target.slot);
    }

    function moveQuickSlot(source, target, focusKey) {
        var blockReason = Loadout.moveBlockReason(source, target, _coordinator.isWriteBlocked());
        if (blockReason) { toast(dragRejectMessage(blockReason), 'warning'); return; }
        if (focusKey) _pendingFocusKey = focusKey;
        var callId = writeCommand('moveSlot', {sourceSlot:Number(source.slot), targetSlot:Number(target.slot),
            expectedRevision:Number(_snapshot.revision)});
        if (!callId && focusKey) _pendingFocusKey = '';
    }
    function proposeEquip(entry, slot) {
        var plan = equipPlan(entry && entryByKey(entry.skillKey), slot && loadoutSlot(slot.slot));
        if (!plan.allowed) return;
        _armedSkillKey = '';
        cue('activate');
        writeCommand('equip', plan.payload);
    }
    function proposeUnequip(slot) {
        var plan = Loadout.unequipPlan(slot, {
            writeBlocked:_coordinator.isWriteBlocked(),
            revision:_snapshot && _snapshot.revision
        });
        if (!plan.allowed) return;
        cue('activate');
        writeCommand('unequip', plan.payload);
    }

    function manageHelpDetail() {
        return Loadout.helpDetail(!!(_initData && _initData.canReturnTrainer === true));
    }
    function writeCommand(cmd, payload) {
        _preview = null;
        var callId = _coordinator.write(cmd, payload, function(response) {
            if (response.error === 'trainer_session_expired') return;
            // 权威结果音在响应回调播放，附带的 toast 保持静默（契约 §5.3/§6）
            if (response.success !== true) {
                toast(Presenter.errorMessage(response.error), 'error', {silent:true, code:response.error, domain:'skills'}); cue('rejected');
                if (response.error === 'stale_state' || response.error === 'not_learned' || response.error === 'skill_not_found') requestSnapshot();
            } else { toast(response.changed === false ? '状态未变化。' : Presenter.successMessage(cmd), 'success', {silent:true}); cue('success'); }
        });
        // 本地拦截（协调器忙）保持静默 toast：调用方已播意图音（activate/toggle），避免同手势双响（契约 §5.2）
        if (!callId) toast('当前暂时不能修改技能，请稍后重试。', 'warning', {silent:true});
        return callId;
    }

    function requestSnapshot() {
        if (_coordinator.getState() !== 'idle') return false;
        return !!_coordinator.requestSnapshot(function(response) {
            if (response.error === 'trainer_session_expired') return;
            if (response.success !== true) toast(Presenter.errorMessage(response.error), 'error', response.error ? {code:response.error, domain:'skills'} : undefined);
            refreshStateControls();
        });
    }

    function onAuthoritativeSnapshot(snapshot, source, response) {
        _responseTrace.refresh(response, function() {
            if (source === 'reconcile' && _view === 'trainer' && snapshot.view === 'manage') {
                var viewFocus = _renderer.captureViewFocus(_shell);
                cleanupView(false);
                _view = 'manage';
                _initData = {panelInstanceId:_coordinator.getPanelInstanceId(), view:'manage'};
                _tooltipScope = typeof PanelTooltip !== 'undefined' && PanelTooltip.createScope
                    ? PanelTooltip.createScope('skills', {profile:'dense-inspect'}) : null;
                _responseTrace.open(_initData.panelInstanceId);
                buildDOM();
                _renderer.restoreViewFocus(viewFocus);
                toast('技能状态已核对。教师连接已失效，已返回技能管理；研习请重新与教师对话。', 'warning');
            }
            applyAuthoritativeSnapshot(snapshot);
        });
    }

    function applyAuthoritativeSnapshot(snapshot) {
        var validation = validateSnapshot(snapshot, _view);
        if (!validation.ok) {
            cancelPreviewWork(); _snapshot = null; _schemaError = validation.error; clearPreviewState();
            _lastDiagnostic = {source:'snapshot_validation', error:'invalid_snapshot', validationError:String(validation.error || '')};
            renderAll(); return;
        }
        cancelPreviewWork(); _snapshot = snapshot; _schemaError = ''; _trainerExpired = false; clearPreviewState(); _lastDiagnostic = null;
        var entries = sourceEntries();
        if (_view === 'trainer' && _selectionClearedByFilter && !_selectedKey) {
            // 当前执行目标由筛选/检索显式清空，刷新后不得自动改选另一付费目标。
        } else if (!entries.some(function(entry) { return entry.skillKey === _selectedKey; })) {
            _selectedKey = entries.length ? entries[0].skillKey : '';
            if (_view === 'trainer' && entries.length) {
                _desiredLevel = Trainer.initialDesiredLevel(entries[0], trainerSkillPoints());
            }
        } else if (_view === 'trainer' && entries.length) {
            _desiredLevel = normalizedDesiredLevel(selectedEntry(), _desiredLevel);
        }
        renderAll();
        if (_view === 'trainer') {
            var selected = selectedEntry();
            if (selected) scheduleLearnPreview(selected, true);
        }
    }

    function validateSnapshot(snapshot, view) {
        if (!snapshot || snapshot.success !== true || Number(snapshot.v) !== 1) return {ok:false,error:'技能数据格式异常，请刷新后重试。'};
        if (snapshot.view !== view) return {ok:false,error:'技能数据与当前页面不一致，请重新打开。'};
        if (!Array.isArray(snapshot.learned) || !Array.isArray(snapshot.loadout) || snapshot.loadout.length !== 12)
            return {ok:false,error:'技能列表或快捷栏数据不完整，请刷新后重试。'};
        for (var i = 0; i < snapshot.learned.length; i++) if (!validEntry(snapshot.learned[i], false))
            return {ok:false,error:'已学技能条目结构无效。'};
        for (var slot = 0; slot < snapshot.loadout.length; slot++) {
            var item = snapshot.loadout[slot];
            if (!item || Number(item.slot) !== slot + 1 || typeof item.writeBlocked !== 'boolean')
                return {ok:false,error:'快捷栏必须是按 1..12 排列的完整槽对象。'};
        }
        if (view === 'trainer') {
            if (!snapshot.trainer || !Array.isArray(snapshot.trainer.entries))
                return {ok:false,error:'教师技能目录数据不完整，请重新与教师对话。'};
            if (String(snapshot.trainer.session || '') !== String(_initData && _initData.trainerSession || ''))
                return {ok:false,error:'当前教师界面已过期，请重新与教师对话。'};
            for (var j = 0; j < snapshot.trainer.entries.length; j++) if (!validEntry(snapshot.trainer.entries[j], true))
                return {ok:false,error:'教师目录拒绝纯 skillKey 或缺字段条目。'};
        } else if (snapshot.trainer !== null) return {ok:false,error:'当前技能管理数据异常，请重新打开。'};
        if (!SkillRuntime.validateFeatures(snapshot)) return {ok:false,error:'技能子能力数据异常，请刷新后重试。'};
        return {ok:true};
    }

    function validEntry(entry, trainer) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.skillKey !== 'string'
                || typeof entry.type !== 'string' || typeof entry.description !== 'string'
                || typeof entry.stateHealth !== 'string' || typeof entry.writeBlocked !== 'boolean'
                || typeof entry.passive !== 'boolean' || typeof entry.equippable !== 'boolean') return false;
        return trainer ? typeof entry.currentLevel === 'number' && typeof entry.unlockSP === 'number'
            : typeof entry.level === 'number' && Array.isArray(entry.equippedSlots);
    }

    function onCoordinatorState(state, reason) {
        // Snapshots own list/metric refreshes. State-only changes update actions;
        // a successful snapshot has already rendered the settled controls once.
        if (_leftRoot && _rightRoot && reason !== 'write_success' && reason !== 'reconciled') renderDetail();
        refreshStateControls();
    }
    function onCoordinatorError(response, source) {
        if (handleTrainerExpired(response, source)) return;
        _lastDiagnostic = {
            source:String(source || 'unknown'), error:String(response && response.error || 'unknown'),
            callId:String(response && response.callId || ''), validationError:String(response && response.validationError || '')
        };
        if (response && response.error === 'malformed_response' && response.validationError) {
            _schemaError = response.validationError;
            renderAll();
        }
        if (source === 'write_unknown') toast('还不确定技能调整是否完成，不会重复扣除技能点；正在自动核对。', 'warning', {code:response && response.error || 'delivery_unknown', domain:'skills'});
        else if (source === 'reconcile' && response && response.error) toast('暂时无法确认操作结果，请重试。', 'error', {code:response.error, domain:'skills'});
        refreshStateControls();
    }

    function handleTrainerExpired(response, source) {
        if (_view !== 'trainer' || !response || response.error !== 'trainer_session_expired') return false;
        cancelPreviewWork(); clearPreviewState();
        _trainerExpired = true;
        _lastDiagnostic = {source:String(source || 'unknown'), error:'trainer_session_expired',
            callId:String(response.callId || ''), validationError:''};
        toast('教师连接已失效，请返回游戏后重新与教师对话。', 'warning', {code:'trainer_session_expired', domain:'skills'});
        renderDetail(); refreshStateControls();
        return true;
    }

    function refreshStateControls() {
        if (!_shell) return;
        var state = _coordinator.getState();
        var diagOpts = _lastDiagnostic && _lastDiagnostic.error ? {code:_lastDiagnostic.error, domain:'skills'} : undefined;
        if (_switchPending) _shell.setStatus(_switchPendingStatus || '正在切换页面', 'loading');
        else if (_trainerExpired) _shell.setStatus('教师连接已失效', 'error', {code:'trainer_session_expired', domain:'skills'});
        else if (_schemaError) _shell.setStatus('技能数据异常', 'error', diagOpts);
        else if (state === 'write_pending') _shell.setStatus('正在保存', 'loading');
        else if (state === 'needs_reconcile') _shell.setStatus('结果待确认', 'error', diagOpts);
        else if (state === 'idle' && _snapshot) _shell.setStatus('', 'idle');
        else if (state === 'closed') _shell.setStatus('连接已断开', 'error', diagOpts);
        else _shell.setStatus('读取中', 'loading');
        if (_refreshButton) {
            _refreshButton.hidden = !(_schemaError || state === 'needs_reconcile');
            _refreshButton.textContent = state === 'needs_reconcile' ? '确认结果' : '重试';
            _refreshButton.disabled = state === 'write_pending' || state === 'closed';
        }
        if (_diagnosticButton) {
            _diagnosticButton.hidden = !(_schemaError || state === 'needs_reconcile');
            _diagnosticButton.disabled = false;
        }
        if (_switchButton) _switchButton.disabled = _trainerExpired || _switchPending || state !== 'idle';
        skillFilterDefinitions().forEach(function(definition) {
            if (_filterNavigators[definition.id]) _filterNavigators[definition.id].setDisabled(state === 'closed');
        });
        if (_rightRoot) {
            var controls = _rightRoot.querySelectorAll('button');
            for (var i = 0; i < controls.length; i++) {
                if (state !== 'idle' && !controls[i].matches('.skills-close-allowed, .skills-slot-main')) controls[i].disabled = true;
            }
        }
    }

    function installPointerDrag() {
        _dragSourceView = {
            instanceKey:'skills:drag-source',
            exportOffer:function(entry) {
                return Interactions.skillOffer(entry, writesDisabled(entry));
            }
        };
        _dragSlotSourceView = {
            instanceKey:'skills:quick-slot-source',
            exportOffer:function(slot) { return Interactions.quickSlotOffer(slot); }
        };
        _dragTargetView = {
            instanceKey:'skills:loadout-target',
            probeAccept:function(offer, hit) {
                var entry = offer && offer.sourceRef && entryByKey(offer.sourceRef.skillKey);
                return Interactions.probeEquip(offer, hit && hit.slot, !equipPlan(entry, hit && hit.slot).allowed);
            }
        };
        _dragSlotTargetView = {
            instanceKey:'skills:quick-slot-target',
            probeAccept:function(offer, hit) {
                return Interactions.probeMove(offer, hit && hit.slot, loadoutSlot,
                    _coordinator.isWriteBlocked());
            }
        };
        _dragOrderTargetView = {
            instanceKey:'skills:order-target',
            probeAccept:function(offer, hit) {
                return Interactions.probeReorder(offer, hit && hit.entry, entryByKey, reorderBlockReason);
            }
        };
        _dragUnequipTargetView = {
            instanceKey:'skills:unequip-target',
            probeAccept:function(offer) {
                return Interactions.probeUnequip(offer, _coordinator.isWriteBlocked());
            }
        };
        _dragBroker = new Workbench.InteractionBroker({
            onIntent:function(intent, context) {
                if (intent && intent.operationId === 'reorder_skill') {
                    reorderTo(context.sourceItem, entryByKey(intent.targetRef && intent.targetRef.skillKey));
                    return;
                }
                if (intent && intent.operationId === 'move_quick_slot') {
                    moveQuickSlot(loadoutSlot(Number(intent.targetRef.sourceSlot)), loadoutSlot(Number(intent.targetRef.targetSlot)));
                    return;
                }
                if (intent && intent.operationId === 'unequip_quick_slot') {
                    var unequipSlot = loadoutSlot(Number(intent.targetRef && intent.targetRef.slot));
                    if (unequipSlot) proposeUnequip(unequipSlot);
                    return;
                }
                var slot = loadoutSlot(intent && intent.targetRef && Number(intent.targetRef.slot));
                if (slot) proposeEquip(context.sourceItem, slot);
            },
            onReject:function(result) {
                if (result && result.reason && result.reason !== 'invalid_skill') {
                    toast(dragRejectMessage(result.reason), 'warning', {silent:true}); cue('illegal');
                }
            }
        });
        _drag = new Workbench.PointerDragController({
            sourceElement:_scaleEl, broker:_dragBroker, allowInteractiveSource:true,
            threshold:6, timeoutMs:_config.dragTimeoutMs || 1400,
            getSource:function(target) {
                if (_view !== 'manage' || !_snapshot || _coordinator.isWriteBlocked()) return null;
                var row = target && target.closest ? target.closest('.skills-library-row[data-skill-key]') : null;
                if (row && _list.contains(row)) {
                    var entry = entryByKey(row.getAttribute('data-skill-key'));
                    if (!entry || writesDisabled(entry)) return null;
                    return {view:_dragSourceView, item:entry, node:row};
                }
                if (target && target.closest && target.closest('.skills-slot-clear')) return null;
                var node = target && target.closest ? target.closest('.skills-slot[data-slot]') : null;
                if (!node || !_scaleEl.contains(node)) return null;
                var slot = loadoutSlot(Number(node.getAttribute('data-slot')));
                if (!slot || !slot.skillKey || slot.stateHealth !== 'ok' || slot.writeBlocked) return null;
                return {view:_dragSlotSourceView, item:slot, node:node};
            },
            resolveTarget:function(clientX, clientY) {
                var target = document.elementFromPoint(clientX, clientY);
                var activeSlotNode = _scaleEl.querySelector('.skills-slot.dragging[data-slot]');
                if (activeSlotNode) {
                    var slotNode = target && target.closest ? target.closest('.skills-slot[data-slot]') : null;
                    if (slotNode && _scaleEl.contains(slotNode)) {
                        if (slotNode === activeSlotNode) return null;
                        var quickTarget = loadoutSlot(Number(slotNode.getAttribute('data-slot')));
                        return {view:_dragSlotTargetView, hit:{slot:quickTarget}, node:slotNode,
                            accepted:!!quickTarget && !quickTarget.writeBlocked
                                && (!quickTarget.skillKey || quickTarget.stateHealth === 'ok') && !_coordinator.isWriteBlocked()};
                    }
                    if (_leftRoot && target && _leftRoot.contains(target)) {
                        return {view:_dragUnequipTargetView, hit:{}, node:_leftRoot, accepted:!_coordinator.isWriteBlocked()};
                    }
                    return null;
                }
                var node = target && target.closest ? target.closest('.skills-library-row[data-skill-key]') : null;
                if (node && _list.contains(node)) {
                    if (node.classList.contains('dragging')) return null;
                    var sourceNode = _list.querySelector('.skills-library-row.dragging[data-skill-key]');
                    var source = sourceNode ? entryByKey(sourceNode.getAttribute('data-skill-key')) : null;
                    var entry = entryByKey(node.getAttribute('data-skill-key'));
                    var reason = reorderBlockReason(source, 'source') || reorderBlockReason(entry, 'target');
                    return {view:_dragOrderTargetView, hit:{entry:entry}, node:node,
                        accepted:!!source && !!entry && source.skillKey !== entry.skillKey && !reason};
                }
                node = target && target.closest ? target.closest('.skills-slot[data-slot]') : null;
                if (!node || !_scaleEl.contains(node)) return null;
                var slot = loadoutSlot(Number(node.getAttribute('data-slot')));
                var activeSourceNode = _list.querySelector('.skills-library-row.dragging[data-skill-key]');
                var activeSource = activeSourceNode ? entryByKey(activeSourceNode.getAttribute('data-skill-key')) : null;
                return {view:_dragTargetView, hit:{slot:slot}, node:node,
                    accepted:equipPlan(activeSource, slot).allowed};
            },
            renderGhost:function(source) {
                var ghost = document.createElement('div'); ghost.className = 'workbench-drag-ghost skills-drag-ghost';
                ghost.appendChild(iconNode(source.item.iconKey, 'skills-drag-icon'));
                var label = document.createElement('span');
                label.textContent = source.item.skillKey + (source.view === _dragSlotSourceView ? ' · 槽位 ' + source.item.slot : '');
                ghost.appendChild(label);
                return ghost;
            },
            onDragStart:function(source) {
                // 已显示的注释不会仅因 isSuppressed 自动消失；拖拽开始时主动收起，
                // 避免大尺寸技能说明遮住快捷槽落点。
                if (typeof PanelTooltip !== 'undefined' && PanelTooltip) PanelTooltip.hide();
                if (source && source.node) source.node.classList.add('dragging');
            },
            onDragEnd:function(source) {
                if (source && source.node) source.node.classList.remove('dragging');
                if (_armedSkillKey) _renderer.restoreEquipHighlights();
            }
        });
    }

    function dragRejectMessage(reason) { return Interactions.rejectMessage(reason); }
    function entryByKey(skillKey) {
        return Library.entryByKey(_snapshot, _view, skillKey);
    }
    function loadoutSlot(number) { return Loadout.slotByNumber(_snapshot, number); }
    function requestManageView() { if (requestNavigation('manage')) cue('select'); }
    function skillHelpSpec() {
        var trainer = _view === 'trainer';
        var title = trainer ? '技能研习帮助' : '技能管理帮助';
        var message = trainer
            ? '研习技能\n• 用“当前可学”或“可升级”按角色等级与技能点筛选，再从左侧选择技能。\n• 点击等级刻度、拖动滑条或直接输入目标等级。\n• 核对右侧消耗与研习后余额，点击研习按钮直接完成。'
            : '选中技能可检视说明。准备装备时，点击“装备到快捷槽”后选择目标；也可以直接拖到有效快捷槽。';
        var detail = trainer
            ? '等级规则\n• 未学与已学技能均可直接选择任意可负担目标等级，一次完成研习。\n• 可点任意可见刻度或拖动滑条；− / + 用于逐级微调。\n• 滑动时旧消耗会保留，松开后自动计算消耗且只计算最终等级。\n\n页面切换\n• “管理技能”可进入快捷技能管理。\n• 返回研习后会自动恢复当前目标并重新计算。'
            : manageHelpDetail();
        return {
            kind:'skills-help', title:title, message:message, detail:detail,
            ariaLabel:title,
            actions:[{id:'close', label:'知道了', primary:true, audioCue:'back'}]
        };
    }
    function requestTrainerView() { if (requestNavigation('trainer')) cue('select'); }
    function requestCharacterBuild() { if (requestNavigation('character_build')) cue('back'); }
    function requestNavigation(target) {
        return Interactions.requestNavigation({
            target:target, view:_view, initData:_initData,
            trainerExpired:_trainerExpired, switchPending:_switchPending,
            state:_coordinator.getState(), panelInstanceId:_coordinator.getPanelInstanceId(),
            focusSkillKey:_selectedKey, send:Bridge.send, onUnavailable:toast,
            onSent:function(wait) {
                beginSwitchWait(wait.buttonText, wait.timeoutMessage, wait.statusText);
            }
        });
    }
    function beginSwitchWait(buttonText, timeoutMessage, statusText) {
        cancelSwitchWait();
        _switchFocusKey = _renderer.captureViewFocus(_shell);
        _switchPending = true; _switchPendingStatus = statusText || '';
        if (_armedSkillKey) renderDetail();
        if (_switchButton) { _switchButton.setAttribute('data-idle-label', _switchButton.textContent);
            _switchButton.disabled = true; _switchButton.textContent = buttonText; }
        refreshStateControls();
        _switchWaitTimer = setTimeout(function() {
            _switchWaitTimer = null; _switchPending = false;
            if (_switchButton) _switchButton.textContent = _switchButton.getAttribute('data-idle-label') ||
                (_view === 'trainer' ? '管理技能' : '返回研习');
            _switchPendingStatus = ''; _switchFocusKey = '';
            refreshStateControls();
            toast(timeoutMessage, 'warning');
        }, switchWaitTimeoutMs());
    }
    function cancelSwitchWait() {
        if (_switchWaitTimer !== null) { clearTimeout(_switchWaitTimer); _switchWaitTimer = null; }
        _switchPending = false; _switchPendingStatus = ''; _switchFocusKey = '';
    }
    function switchWaitTimeoutMs() { var value = Number(_config.switchTimeoutMs);
        return isFinite(value) && value >= 50 ? value : 3000; }
    function requestClose(reason) {
        reason = typeof reason === 'string' ? reason : 'close';
        if (Interactions.consumeClose({
                reason:reason,
                shell:_shell,
                cancelArmedSkill:cancelArmedSkill,
                closeSecondary:function() { if (!_featureEditor.isActive()) return false; _featureEditor.close('escape'); return true; },
                returnToTrainer:function() {
                    if (_view !== 'manage' || !_initData || _initData.canReturnTrainer !== true) return false;
                    requestNavigation('trainer');
                    return true;
                },
                searchExpanded:Boolean((_search && _search.value) || (_search && document.activeElement === _search)),
                collapseSearch:setSearchExpanded,
                searchToggle:null,
                paths:filterPathsForView(),
                definitions:skillFilterDefinitions(),
                navigators:_filterNavigators,
                activeElement:document.activeElement
            })) return true;
        var panelInstanceId = _coordinator.getPanelInstanceId() || String(_initData && _initData.panelInstanceId || '');
        if (Bridge.send({type:'panel', panel:'skills', cmd:'close',
                panelInstanceId:panelInstanceId}) === false) {
            toast('启动器连接不可用，技能面板保持打开。', 'error');
            return false;
        }
        Panels.close();
        return true;
    }
    function cleanup() {
        cleanupView(true);
        _coordinator.close();
        if (_returnFocus && document.documentElement.contains(_returnFocus) && _returnFocus.focus) _returnFocus.focus();
        _returnFocus = null;
    }

    function cleanupView(detachScale) {
        _responseTrace.close();
        cancelSwitchWait();
        cancelPreviewWork();
        if (_drag) { _drag.destroy(); _drag = null; }
        if (_dragBroker) { _dragBroker.clearSelection(); _dragBroker = null; }
        _dragSourceView = null; _dragSlotSourceView = null;
        _dragTargetView = null; _dragSlotTargetView = null; _dragOrderTargetView = null; _dragUnequipTargetView = null;
        skillFilterDefinitions().forEach(function(definition) {
            if (_filterNavigators[definition.id]) _filterNavigators[definition.id].destroy();
        });
        _filterNavigators = {}; _filterBoard = null; _filterResetButton = null;
        _renderer.destroyView();
        _featureEditor.destroy();
        if (_density) { _density.destroy(); _density = null; }
        _densityToggle = null;
        if (_tooltipScope) { _tooltipScope.dispose(); _tooltipScope = null; }
        if (_helpAction) { _helpAction.destroy(); _helpAction = null; }
        if (_shell && detachScale === false) Presenter.releaseShellView(_shell);
        else if (_shell) { _shell.destroy(); _shell.getRoot().remove(); _shell = null; }
        _leftRoot = null; _rightRoot = null; _list = null; _search = null;
        _searchToggle = null; _searchControls = null; _searchExpanded = false; _searchComposing = false; _committedSearchQuery = ''; _selectionClearedByFilter = false;
        _refreshButton = null; _diagnosticButton = null; _switchButton = null;
        _pendingFocusKey = ''; _armedSkillKey = '';
        if (detachScale !== false && _scaleHandle) { _scaleHandle.detach(); _scaleHandle = null; }
        _snapshot = null; _preview = null; _schemaError = ''; _lastDiagnostic = null;
        _previewError = ''; _previewReceivedAt = 0; _trainerExpired = false;
    }

    function writesDisabled(entry) {
        return _trainerExpired || !_snapshot || _coordinator.isWriteBlocked() || !!(entry && (entry.writeBlocked || entry.stateHealth !== 'ok'));
    }

    function iconNode(iconKey, className) {
        var host = document.createElement('span'); host.className = className || 'skills-icon';
        var html = typeof Icons !== 'undefined' && Icons.html && iconKey
            ? Icons.html(String(iconKey), 'skills-icon-image', ' onerror="this.style.display=\'none\';this.parentNode.classList.add(\'missing\')"') : '';
        if (html) host.innerHTML = html;
        else host.classList.add('missing');
        host.addEventListener('error', function() { host.classList.add('missing'); }, true);
        var fallback = document.createElement('span'); fallback.className = 'skills-icon-fallback'; fallback.textContent = '技';
        host.appendChild(fallback); return host;
    }

    function bindSkillTooltip(node, entry, slot) {
        if (!node || typeof PanelTooltip === 'undefined' || !PanelTooltip || !PanelTooltip.bindAsyncHover) return;
        var model = entry || (slot && slot.skillKey ? {
            skillKey:slot.skillKey, iconKey:slot.iconKey, level:slot.level, maxLevel:slot.level,
            type:slot.stateHealth === 'unknown' ? '遗留快捷槽' : '技能', mp:'—', cooldownMs:NaN,
            description:slot.stateHealth === 'unknown' ? '该槽引用了当前技能表中不存在的技能；仅允许安全卸载。' : '暂无技能说明。'
        } : null);
        if (!model) return;
        var tooltipBinder = _tooltipScope || PanelTooltip;
        tooltipBinder.bindAsyncHover(node, {
            key:'skill:' + String(model.skillKey || ''), item:model,
            renderBasic:function(value) { return buildSkillTooltipHtml(value); },
            isSuppressed:function() {
                if (slot && _armedSkillKey) return true;
                var state = _drag && _drag.debugState ? _drag.debugState() : null;
                return !!(state && state.phase && state.phase !== 'idle');
            }
        });
    }

    function buildSkillTooltipHtml(entry) { return _renderer.buildSkillTooltipHtml(entry); }
    function normalizeAS2Description(value) {
        return String(value == null ? '' : value).replace(/\r\n|\r|\n/g, '<br>');
    }

    function buildDiagnosticRecord(reason, entry) {
        return Diagnostics.buildRecord({
            reason:reason, entry:entry, coordinator:_coordinator.debugState(),
            snapshot:_snapshot, view:_view, selectedKey:_selectedKey,
            trainerExpired:_trainerExpired, schemaError:_schemaError, lastError:_lastDiagnostic
        });
    }
    function redactDiagnosticValue(value) { return Diagnostics.redact(value); }
    function copyDiagnostic(reason, entry) {
        var value = JSON.stringify(buildDiagnosticRecord(reason, entry), null, 2);
        copyText(value).then(function() { toast('诊断信息已复制。', 'success'); }, function() {
            toast('无法复制诊断信息，请截图反馈。', 'warning');
        });
    }

    function copyText(value) {
        var navigatorRef = typeof navigator !== 'undefined' ? navigator : null;
        var documentRef = typeof document !== 'undefined' ? document : null;
        return Diagnostics.copyText(value, {
            copyText:_config.copyText, navigator:navigatorRef, document:documentRef
        });
    }
    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/&/g,'&amp;').replace(/</g,'&lt;')
            .replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    }

    function empty(text, kind) {
        var node = document.createElement('div'); node.className = 'skills-empty' + (kind ? ' ' + kind : ''); node.textContent = text; return node;
    }
    function button(text, className, handler) {
        var node = document.createElement('button'); node.type = 'button'; node.className = className || ''; node.textContent = text;
        if (handler) node.addEventListener('click', handler); return node;
    }
    function safeNumber(value) { var number = Number(value); return isFinite(number) ? String(number) : '—'; }
    function cooldownText(value) { var ms=Number(value); return isFinite(ms) ? (ms/1000).toFixed(ms%1000?1:0)+'s' : '—'; }
    function trainerPlayer() { return _snapshot && _snapshot.player || null; }
    function healthLabel(entry) { return Library.healthLabel(entry, _view, trainerPlayer()); }
    function compactStateLabel(entry) { return Library.compactStateLabel(entry, _view, trainerPlayer()); }
    function skillAriaLabel(entry) { return Library.ariaLabel(entry, _view, trainerPlayer()); }
    function focusKeyOf(node) { return node && node.getAttribute ? node.getAttribute('data-focus-key') || '' : ''; }
    function restoreFocusKey(key) {
        if (!key) return false;
        var nodes = _scaleEl.querySelectorAll('[data-focus-key]');
        for (var i=0;i<nodes.length;i++) if (nodes[i].getAttribute('data-focus-key') === key && !nodes[i].disabled) { nodes[i].focus(); return true; }
        return false;
    }
    function toast(message, severity, opts) { if (typeof Toast !== 'undefined' && Toast.add) Toast.add(message, severity, opts); }
    // 语义音效命令式入口（契约 §8）：仅本地拦截 / 权威结果路径使用，静态元素走 data-audio-cue
    function cue(name) {
        var A = (typeof window !== 'undefined') ? window.BootstrapAudio : null;
        if (A && typeof A.cue === 'function') A.cue(name);
    }

    return {
        debugState: function() {
            return {view:_view, selectedKey:_selectedKey, armedSkillKey:_armedSkillKey, desiredLevel:_desiredLevel, hasPreview:!!_preview,
                previewLoading:_previewLoading, previewError:_previewError, trainerExpired:_trainerExpired,
                schemaError:_schemaError, snapshotRevision:_snapshot && _snapshot.revision,
                densityMode:_density && _density.mode, loadoutConfirmationMode:'direct',
                switchPending:_switchPending, filterPaths:{
                    form:filterPathsForView().form.slice(), status:filterPathsForView().status.slice(),
                    school:filterPathsForView().school.slice()
                },
                searchExpanded:_searchExpanded, searchQuery:activeSearchQuery(),
                drag:_drag && _drag.debugState(), coordinator:_coordinator.debugState()};
        },
        validateSnapshot: function(snapshot) { return validateSnapshot(snapshot, _view); }
    };
})();
