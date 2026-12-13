/**
 * Standalone owned-inventory workbench（背包—仓库 / 背包—战备箱）。
 * This panel never enters the shop lifecycle. InventoryPanelService remains the
 * authority; the Web layer only renders leased windows and emits operation intents.
 */
var InventoryStorageWorkbench = (function() {
    'use strict';
    var _el, _shell, _backpackView, _rightView, _ownedPanes = {}, _tuningView, _pager, _retryButton, _backpackSortControls, _rightSortControls;
    var _quickBarView, _quickDepositButton, _quickWithdrawButton, _quickCommitButton, _quickCancelButton, _quickStatusNode;
    var _broker, _dragControllers = [], _dragOffer = null, _equipmentInspector = null, _tuningScope = null, _loadoutTuning = null, _state = {opened:false, ready:false, busyOwner:null, refreshRequired:false};
    var _tooltipCache = {}, _tooltipScope = null, _tooltipSuppressed = false, _lastBackpackFocus = null;
    var _layoutMode = 'full', _densityController = null, _openGeneration = 0, _profile = 'battlebox';
    var _viewMode = 'storage', _ownerPanel = '', _panelInstanceId = '', _tuningOrigin = false, _rightContainerId = '战备箱';
    var _rightLimit = 40, _renderedWindows = {}, _renderedQueries = {};
    var _ports = {}, _sources = null, _storageControls = null, _inventoryState = _state;
    var _runtimeConfig = (typeof window !== 'undefined' && window.__INVENTORY_WORKBENCH_CONFIG__) || {};
    var _mux = new PanelRuntime.PanelRequestMux({
        send: function(message) { return Bridge.send(message); },
        timeoutMs: _runtimeConfig.requestTimeoutMs,
        sessionNonce: _runtimeConfig.sessionNonce,
        callPrefix: 'inventory-workbench',
        router: PanelRuntime.sharedResponseRouter,
        onProtocolError: function(message) {
            if (typeof console !== 'undefined' && console.warn) console.warn(message);
        },
        validateSession:function(session) {
            return !!session && /^(workbench|crafting|kshop|npcshop)$/.test(String(session.ownerPanel || ''))
                && /^[A-Za-z0-9._~-]{1,128}$/.test(String(session.panelInstanceId || '')); },
        createMessage: function(context) {
            return {type:'panel', domain:'inventory', panel:context.session.ownerPanel,
                panelInstanceId:context.session.panelInstanceId, cmd:context.entry.cmd,
                callId:context.entry.callId, payload:context.payload || {}};
        },
        validateResponse: function(data, entry) {
            return data && data.type === 'panel_resp' && data.domain === 'inventory'
                && data.callId === entry.callId && data.cmd === entry.cmd && data.panel === entry.session.ownerPanel
                && data.panelInstanceId === entry.session.panelInstanceId;
        },
        createSynthetic: function(context) {
            return {type:'panel_resp', domain:'inventory', panel:context.session.ownerPanel,
                panelInstanceId:context.session.panelInstanceId, cmd:context.entry.cmd, callId:context.entry.callId,
                success:false, error:context.error === 'not_sent' ? 'disconnected' : context.error,
                clientSynthetic:true};
        }
    });
    var _coordinator = new InventoryRuntime.InventoryCoordinator({
        request: requestInventory,
        requests: [
            {containerId:'背包', offset:0, limit:50},
            {containerId:'战备箱', offset:0, limit:40}
        ],
        onStateChange:function(state) { _inventoryState = state; syncSourceState(); }
    });
    var _quickTransfer = new InventoryWorkbenchQuickTransfer.QuickTransferController({
        rightContainerId:_rightContainerId,
        limit:50,
        getAuthorityState:function() { return _state; },
        getGeneration:function() { return _openGeneration; },
        isGenerationCurrent:function(generation) { return generation === _openGeneration; },
        getSlot:findCurrentSlot,
        slotRef:slotRef,
        keyOf:function(id,row) { return id + ':' + (row.entryId || row.physicalSlot); },
        slotId:function(row) { return row.entryId || row.physicalSlot; },
        autoTransfer:function(source, target, done) { return source.kind === 'stash' ? _sources.take([source], null, function(result) { reportStashResult(result); done(result); }) : _coordinator.autoTransfer(source, target, done); },
        autoTransferBatch:function(sources, target, done) { return _sources && _sources.getSource() === 'stash' ? _sources.take(sources, null, function(result) { reportStashResult(result); done(result); }) : _coordinator.autoTransferBatch(sources, target, done); },
        onChange:function() {
            clearSelection(); hideTooltip(); renderInventories(); refreshControls();
        },
        onNotice:function(reason) {
            var messages = {
                not_ready:'库存尚未就绪。', in_flight:'请等待当前快速转移完成。',
                deposit_source:'批量存入模式：请点击背包中的物品。',
                withdraw_source:'批量取出模式：请点击右侧来源中的物品。',
                busy:'库存正在处理另一项操作。', already_in_flight:'该物品正在转移，无法取消。',
                queue_full:'本批最多选择 ' + (_rightContainerId === 'stash' ? 32 : 50) + ' 项。',
                no_mode:'请先选择批量存入或批量取出。',
                nothing_selected:'请先选择至少一件物品。', selection_cleared:'来源已切换，未执行的选择已清空。',
                withdraw_only:'暂存物资只支持取出。', invalid_quantity:'请填写所选物品范围内的整数数量。', mode_not_supported:'当前来源不支持该批量模式。'
            };
            blockedCue();
            toast(messages[reason] || '库存正在处理另一项操作。', 'warning', {silent:true});
        },
        onError:function(result) {
            var error = result && result.error, opts = error ? {code:error, domain:'inventory'} : undefined;
            if (error === 'stash_blocked') return;
            if (error === 'target_full') toast('目标容器已满，快速转移已停止。', 'error', opts);
            else if (error === 'slot_locked') toast('目标容器尚未解锁，快速转移已停止。', 'error', opts);
            else if (result && result.reconciled) toast('库存状态已变化；已重新同步并停止队列。', 'warning', opts);
            else toast(errorMessage(error), 'error', opts);
        }
    });
    var _tutorialPage = null;
    var tuningFeatureAvailable = InventoryWorkbenchOwnedView.isTuningFeatureAvailable;
    function ensureTuningFeature() {
        if (_tuningScope && _tuningView) return true;
        if (!tuningFeatureAvailable()) return false;
        _tuningScope = new InventoryTuningScope.Transition({
            coordinator:_coordinator, initialFocus:_lastBackpackFocus,
            getRoot:function() { return _backpackView && _backpackView.renderer.root; }
        });
        if (typeof InventoryWorkbenchLoadoutTuning !== 'undefined' && _ports.acquireLoadoutSession) {
            _loadoutTuning = InventoryWorkbenchLoadoutTuning.create({
                document:document, acquireLoadoutSession:_ports.acquireLoadoutSession,
                beginWrite:function(owner) { return _coordinator.beginExternalWrite(owner); },
                completeWrite:function(op, snapshots, cb, refresh) { return completeExternalWrite(op, snapshots, cb, refresh); },
                iconHtml:iconHtml, toast:toast
            });
        }
        var tuningOptions = {
            instanceKey:'equipment-tuning:' + _profile,
            send:function(message) { return Bridge.send(message); },
            timeoutMs:_runtimeConfig.requestTimeoutMs,
            sessionNonce:_runtimeConfig.sessionNonce,
            beginWrite:function(owner) { return _coordinator.beginExternalWrite(owner); },
            completeWrite:function(operation, needsRefresh, callback, snapshots) {
                return completeExternalWrite(operation, snapshots, callback, needsRefresh);
            },
            refreshInventory:function(callback) {
                return _coordinator.debugState().refreshRequired
                    ? _coordinator.retryRefresh(callback) : _coordinator.refresh(callback);
            },
            resolveSlot:function(containerId, physicalSlot) { return findCurrentSlot(containerId, physicalSlot); },
            onStateChange:function() { applyTuningSourceSlotState(); refreshControls(); },
            densityController:_densityController,
            loadConversionCandidates:loadTuningConversionCandidates, bindSourceTooltip:bindTuningSourceTooltip,
            openInspector:openEquipmentInspector, closeInspector:closeEquipmentInspector, toast:toast
        };
        _tuningView = EquipmentTuningView.create(_loadoutTuning ? _loadoutTuning.decorateOptions(tuningOptions) : tuningOptions);
        _tuningScope.attach();
        if (_loadoutTuning && _backpackView) _loadoutTuning.attach({backpackView:_backpackView, tuningView:_tuningView, viewMode:_viewMode});
        return true;
    }
    function buildProfileDOM(config, initialView, context) {
        if (typeof Workbench === 'undefined') throw new Error('Workbench runtime is required');
        if (!config || !context || !context.shell || !context.root
                || (initialView !== 'storage' && initialView !== 'tuning')) {
            throw new Error('Inventory workbench initData rejected');
        }
        if (_pager) _pager.detach();
        for (var oldDrag = 0; oldDrag < _dragControllers.length; oldDrag++) _dragControllers[oldDrag].destroy();
        if (_broker) _broker.clearSelection();
        disposeInventoryControls();
        disposeOwnedPanes();
        closeEquipmentInspector();
        if (_loadoutTuning) { _loadoutTuning.destroy(); _loadoutTuning = null; }
        if (_tuningView) { _tuningView.destroy(); _tuningView = null; }
        if (_tuningScope) { _tuningScope.destroy(); _tuningScope = null; }
        _shell = context.shell; _el = context.root; _ports = context;
        _backpackView = null; _rightView = null; _pager = null; _renderedWindows = {}; _renderedQueries = {}; _lastBackpackFocus = null;
        _backpackSortControls = null; _rightSortControls = null; _quickBarView = null; _broker = null; _dragControllers = [];
        _quickDepositButton = null; _quickWithdrawButton = null; _quickCommitButton = null; _quickCancelButton = null; _quickStatusNode = null;
        _quickTransfer.reset();
        _profile = config.profile; _viewMode = initialView;
        _ownerPanel = String(context.ownerPanel || ''); _panelInstanceId = String(context.panelInstanceId || '');
        _rightContainerId = config.rightContainerId; _rightLimit = config.rightLimit;
        if (_sources) _sources.destroy();
        _sources = InventoryWorkbenchStorageSource.create({coordinator:_coordinator,onChange:syncSourceState});
        _storageControls = InventoryWorkbenchStorageControls.create({
            document:document,components:WorkbenchComponents,shell:function() { return _shell; },
            clearOverflow:function(ref) { var started = _sources.take([ref], null, reportStashResult, true); if (started) clearSelection(); return started; },
            state:function() { return _state; },view:function() { return _viewMode; },
            coordinator:_coordinator,slotRef:slotRef,render:renderInventories,toast:toast,error:errorMessage,
            beforeAction:function() { exitQuickMode(); clearSelection(); hideTooltip(); },
            cancelPendingActivate:cancelPendingActivate, clearSelection:clearSelection, hideTooltip:hideTooltip, getView:inventoryView
        });
        _quickTransfer.configure({rightContainerId:_rightContainerId,sourceKind:'container',limit:50});
        _densityController = context.densityController || null;
        if (!_densityController) throw new Error('Inventory workbench density controller is required');
        _layoutMode = _densityController.mode;
        if (initialView === 'tuning' && !ensureTuningFeature()) {
            throw new Error('Inventory tuning feature dependencies are unavailable');
        }
        var backpackRequest = {containerId:'背包', offset:0, limit:50, filterKey:'all'};
        if (!_coordinator.configureRequests([
            initialView === 'tuning'
                ? _tuningScope.prepareInitial(backpackRequest, initialView)
                : backpackRequest,
            {containerId:_rightContainerId, offset:0, limit:_rightLimit, filterKey:'all'}
        ])) throw new Error('Inventory workbench request profile rejected: ' + _profile);
        _el.setAttribute('data-inventory-profile', _profile);
        _el.setAttribute('data-workbench-view', _viewMode);
        installQuickTransferActions();
        _el.setAttribute('data-layout-mode', _layoutMode);
        _retryButton = document.createElement('button');
        _retryButton.type = 'button'; _retryButton.className = 'workbench-mode-btn warning';
        _retryButton.textContent = '重试同步'; _retryButton.style.display = 'none';
        _retryButton.addEventListener('click', retryRefresh);
        if (_ports.addHeaderAction) _ports.addHeaderAction(_retryButton);
        _backpackView = createInventoryView('背包', '背包', _layoutMode);
        _backpackView.renderer.root.addEventListener('focusin', function(event) {
            var tile = event.target && event.target.closest ? event.target.closest('[data-workbench-key]') : null;
            if (tile) _lastBackpackFocus = {key:String(tile.getAttribute('data-workbench-key')), role:event.target.closest('.inventory-discard-btn') ? 'discard' : 'tile'};
        });
        mountRightSource(config, true);
        _backpackView.chrome.setToolbar(createInventoryToolbar('背包', null));
        if (_viewMode === 'tuning') _tuningView.openSession(_panelInstanceId);
        if (!_shell.mountInitial(_backpackView, _viewMode === 'tuning' ? _tuningView : _rightView)) {
            throw new Error('Inventory workbench initial view configuration rejected');
        }
        if (_ports.onViewChanged) _ports.onViewChanged(_viewMode);
        installInteractions();
        if (_tuningScope) _tuningScope.attach();
        if (_loadoutTuning) _loadoutTuning.attach({backpackView:_backpackView, tuningView:_tuningView, viewMode:_viewMode});
    }
    function mountRightSource(config, initial) {
        var built = InventoryWorkbenchOwnedView.createPagedView({config:config, inventoryUI:InventoryUI,
            createView:createInventoryView, layoutMode:_layoutMode, source:_sources,
            shortcutEnabled:shortcutsEnabled,
            beforeChange:function() { exitQuickMode(); clearSelection(); hideTooltip(); },
            onResult:function(result) { renderInventories(); if (!result || !result.success) toast(errorMessage(result && result.error), 'error', result && result.error ? {code:result.error, domain:'inventory'} : undefined); }
        });
        _rightView = built.view; _pager = built.pager;
        _rightView.chrome.setToolbar(createInventoryToolbar(_rightContainerId, _pager));
        if (!initial && !_shell.moveView('R', _rightView)) throw new Error('Storage source mount rejected');
    }
    function switchSource(next, options, callback) {
        if (!_sources || _viewMode !== 'storage' || _state.busyOwner || _state.refreshRequired
                || _quickTransfer.isBusy() || next === 'stash' && !_state.ready) return false;
        if (_sources.getSource() === next) { if (callback) callback(true); return true; }
        exitQuickMode(); clearSelection(); hideTooltip();
        var generation = _openGeneration;
        return _sources.switchSource(next, options || {}, function(success) {
            if (generation !== _openGeneration) return;
            if (!success) { if (callback) callback(false); return; }
            var oldId = _rightContainerId, oldView = _rightView, oldPane = _ownedPanes[oldId];
            if (_pager) _pager.detach();
            for (var i = 0; i < _dragControllers.length; i++) _dragControllers[i].destroy(); _dragOffer = null;
            if (_rightSortControls) _rightSortControls.destroy();
            var base = _ports.profileConfig;
            _rightContainerId = next === 'stash' ? 'stash' : base.rightContainerId;
            _rightLimit = next === 'stash' ? 32 : base.rightLimit;
            mountRightSource({title:next === 'stash' ? '暂存物资' : base.title,
                rightContainerId:_rightContainerId, rightLimit:_rightLimit,
                pageColumns:base.pageColumns, rightCapacity:next === 'stash' ? 0 : base.rightCapacity}, false);
            _shell.unregisterView(oldView); if (_tooltipScope) _tooltipScope.releaseTree(oldView.root);
            if (oldPane) oldPane.destroy(); delete _ownedPanes[oldId];
            _renderedWindows = {}; _renderedQueries = {}; _tooltipCache = {};
            _quickTransfer.configure({rightContainerId:_rightContainerId, sourceKind:next, limit:next === 'stash' ? 32 : 50});
            installInteractions(); _pager.attach();
            _el.setAttribute('data-storage-source', next);
            _shell.setSlotLabel('R', next === 'stash' ? '暂存物资' : base.title);
            syncSourceState();
            if (callback) callback(true);
        });
    }
    function reportStashResult(r) { var b = r && r.success && ((r.data && r.data.blocked) || r.blocked); toast(InventoryWorkbenchOwnedView.stashResultMessage(r), !r || !r.success ? 'error' : b && b.length ? 'warning' : 'success', (!r || !r.success) && r && r.error ? {code:r.error, domain:'inventory'} : undefined); }
    function switchView(nextView, preferredSlot, callback) {
        var onComplete = typeof callback === 'function' ? callback : function() {};
        var completed = false;
        function complete(success) {
            if (!completed) { completed = true; onComplete(!!success); }
        }
        if (!_tuningOrigin || !_shell || !_rightView
                || (nextView !== 'storage' && nextView !== 'tuning')) return false;
        if (nextView === 'tuning' && !ensureTuningFeature()) {
            toast('装备调制资源尚未就绪。', 'warning');
            complete(false);
            return false;
        }
        if (_state.busyOwner || _quickTransfer.isBusy()) {
            toast('库存或装备调制还在进行，请稍候切换。', 'warning');
            complete(false);
            return false;
        }
        if (_viewMode === 'tuning' && (!_tuningView.canClose() || _loadoutTuning && !_loadoutTuning.canClose())) {
            toast('装备调制还在确认结果，请稍候切换。', 'warning');
            complete(false);
            return false;
        }
        if (nextView === _viewMode) {
            var tuningState = _tuningView && _tuningView.debugState();
            var scopeState = _tuningScope && _tuningScope.debugState();
            var ready = nextView === 'storage'
                || tuningState && tuningState.mux && tuningState.mux.active
                || scopeState && scopeState.hasReturnState && finishViewSwitch('tuning');
            if (!ready) toast('无法恢复背包装备调制，请重新打开。', 'error');
            complete(ready);
            return !!ready;
        }
        if (_viewMode === 'tuning' && nextView === 'storage') {
            var started = _tuningView.detachSession(function(detached) {
                if (!detached) {
                    toast('未能结束调制状态，仍停留在调制视图。', 'warning');
                    complete(false);
                    return;
                }
                if (!_tuningScope.leave(function(result) {
                    if (result && result.success && finishViewSwitch('storage')) {
                        _tuningScope.restore();
                        complete(true);
                        return;
                    }
                    _tuningView.openSession(_panelInstanceId);
                    if (result && result.success) _tuningScope.resume();
                    toast('背包视图恢复失败，当前装备保持安全；请刷新后重试。', 'warning');
                    complete(false);
                })) {
                    _tuningView.openSession(_panelInstanceId);
                    toast('当前无法恢复背包视图，请稍候重试。', 'warning');
                    complete(false);
                }
            });
            if (!started) {
                toast('当前无法结束调制状态，请稍候重试。', 'warning');
                complete(false);
            }
            return started;
        }
        var entering = _tuningScope.enter(function(result) {
            if (!result || !result.success) {
                toast('无法载入可调制装备；仍停留在库存视图。', 'error');
                complete(false);
                return;
            }
            if (!finishViewSwitch('tuning', preferredSlot)) {
                _tuningScope.leave(function(restored) {
                    if (restored && restored.success) _tuningScope.restore();
                });
                complete(false);
            } else {
                complete(true);
            }
        });
        if (!entering) {
            toast('当前无法切换装备调制，请稍候重试。', 'warning');
            complete(false);
        }
        return entering;
    }
    function finishViewSwitch(nextView, preferredSlot) {
        exitQuickMode();
        for (var i = 0; i < _dragControllers.length; i++) _dragControllers[i].cancel();
        clearSelection();
        hideTooltip();
        if (nextView === 'tuning') {
            if (!_tuningView.openSession(_panelInstanceId) || !_shell.moveView('R', _tuningView)) {
                _tuningView.closeSession();
                toast('无法打开装备调制，请重试。', 'error');
                return false;
            }
        } else {
            if (!_shell.moveView('R', _rightView)) return false;
        }
        _viewMode = nextView;
        _el.setAttribute('data-workbench-view', _viewMode);
        if (_loadoutTuning) _loadoutTuning.onViewMode(_viewMode);
        if (_ports.onViewChanged) _ports.onViewChanged(_viewMode);
        renderInventories();
        refreshControls();
        if (_viewMode === 'tuning') {
            if (preferredSlot && preferredSlot.occupied && preferredSlot.item
                    && preferredSlot.item.itemKind === 'equipment') {
                _tuningView.handleInventorySelection(preferredSlot);
            } else maybeSelectFirstTunable();
        }
        return true;
    }
    function maybeSelectFirstTunable() {
        if (_viewMode !== 'tuning' || !_tuningView || !_state.ready) return false;
        var debug = _tuningView.debugState();
        if (debug.source) return false;
        var snapshot = _coordinator.getWindow('背包');
        var slots = snapshot && snapshot.slots || [];
        for (var i = 0; i < slots.length; i++) {
            if (slots[i].occupied && slots[i].item && slots[i].item.itemKind === 'equipment') {
                return _tuningView.handleInventorySelection(slots[i]);
            }
        }
        return false;
    }
    function loadTuningConversionCandidates(sourceItem, sourceRef, callback) {
        callback = typeof callback === 'function' ? callback : function() {};
        var useName = String(sourceItem && sourceItem.use || '');
        var major = ItemFilter.majorDefinition(sourceItem && sourceItem.majorType).id;
        if (!useName || (major !== 'weapon' && major !== 'armor')) {
            callback({success:false, error:'invalid_equipment'});
            return false;
        }
        return _coordinator.readProjection({
            containerId:'背包', offset:0, limit:50,
            filterKey:major, filterSpec:{branch:'category', major:major, use:useName},
            scope:'equipment'
        }, function(result) {
            if (!result || result.success !== true || !result.snapshot) {
                callback({success:false, error:result && result.error || 'inventory_projection_failed'});
                return;
            }
            var slots = result.snapshot.slots || [], candidates = [];
            for (var i = 0; i < slots.length; i++) {
                var slot = slots[i], item = slot && slot.item;
                if (!slot || !slot.occupied || !item || item.itemKind !== 'equipment'
                        || String(item.use || '') !== useName
                        || (sourceRef && sourceRef.sourceKind === 'inventory' && Number(slot.physicalSlot) === Number(sourceRef.slot))) continue;
                candidates.push(slot);
            }
            callback({success:true, candidates:candidates, count:candidates.length});
        });
    }
    function openEquipmentInspector(item, gender, role) {
        if (!_shell || _viewMode !== 'tuning' || !item || (gender !== '男' && gender !== '女')
                || typeof EquipmentInspector === 'undefined' || !EquipmentInspector.open) return false;
        closeEquipmentInspector();
        hideTooltip();
        var controller = null;
        controller = EquipmentInspector.open({
            shell:_shell,
            item:InventoryWorkbenchOwnedView.primitiveProjection(item),
            gender:gender,
            kind:'equipment-inspector',
            kicker:role === 'conversion-target' ? '交换目标检视' : '当前装备检视',
            closeLabel:'返回调制',
            context:'equipment-tuning',
            onClose:function() {
                if (_equipmentInspector === controller) _equipmentInspector = null;
                refreshControls();
            }
        });
        _equipmentInspector = controller;
        refreshControls();
        return !!controller;
    }
    function closeEquipmentInspector() {
        if (!_equipmentInspector) return false;
        var controller = _equipmentInspector;
        _equipmentInspector = null;
        if (controller.close) controller.close();
        else if (controller.destroy) controller.destroy();
        return true;
    }
    function installQuickTransferActions() {
        _quickBarView = InventoryWorkbenchQuickTransfer.createCommandBar({
            document:document,
            rightContainerId:_rightContainerId,
            onMode:setQuickMode,
            onCancel:exitQuickMode,
            onCommit:commitQuickTransfer
        });
        _quickStatusNode = _quickBarView.statusNode;
        _quickDepositButton = _quickBarView.depositButton;
        _quickWithdrawButton = _quickBarView.withdrawButton;
        _quickCancelButton = _quickBarView.cancelButton;
        _quickCommitButton = _quickBarView.commitButton;
        var body = _el && _el.querySelector('.workbench-body');
        if (!body) throw new Error('Inventory quick-transfer bar requires the workbench body');
        body.appendChild(_quickBarView.root);
        if (_storageControls) _storageControls.attach(_quickBarView, {controller:_quickTransfer, rightId:function() { return _rightContainerId; }});
        updateQuickTransferUI();
    }
    function inventoryView(id) { return id === '背包' ? _backpackView : id === _rightContainerId ? _rightView : null; }
    function createInventoryToolbar(containerId, pager) {
        var view = inventoryView(containerId);
        var toolbar = InventoryWorkbenchOwnedView.createToolbar({
            document:document, inventoryUI:InventoryUI, containerId:containerId, pager:pager, view:view,
            beforeFilter:function() { exitQuickMode(); clearSelection(); hideTooltip(); },
            onPageSearch:_storageControls.onPageSearch,
            allowAuthority:containerId !== 'stash',
            setFilter:function(id, key, callback) { return id === 'stash' ? _sources.setFilterSpec(id, {major:key}, callback) : _coordinator.setFilter(id, key, callback); },
            setFilterSpec:function(id, spec, callback) { return _sources.setFilterSpec(id, spec, callback); },
            getRequest:function(id) { return _sources.getRequest(id); },
            getSnapshot:sourceWindow,
            render:renderInventories, confirmSort:confirmSort, toast:toast
        });
        if (containerId === '背包') _backpackSortControls = toolbar.controls;
        else {
            _rightSortControls = toolbar.controls;
            if (_ports.requestStorageSource) {
                var button = document.createElement('button');
                button.type = 'button'; button.className = 'workbench-mode-btn inventory-source-action';
                button.textContent = containerId === 'stash' ? '返回' + _ports.profileConfig.title : '暂存物资';
                button.addEventListener('click', function() { _ports.requestStorageSource(containerId === 'stash' ? 'container' : 'stash', button); });
                view.chrome.titleRow.appendChild(button);
            }
        }
        return toolbar.root;
    }
    function createInventoryView(containerId, title, layoutMode) {
        var result = InventoryWorkbenchOwnedView.createView({
            inventoryUI:InventoryUI, components:WorkbenchComponents,
            containerId:containerId, title:title, layoutMode:layoutMode,
            densityController:_densityController,
            getSnapshot:sourceWindow,
            getAuthorityState:function() { return _state; },
            slotRef:slotRef, bindSlot:bindSlot, iconHtml:iconHtml,
            keyOf:function(row) { return row.entryId || row.physicalSlot; },
            sourceQuantity:function(id,row) { return _storageControls.quantityFor(id,row); },
            samePhysicalSlot:InventoryRuntime.samePhysicalSlot,
            onInteractionChange:function(id) { reprojectOwnedView(id); }
        });
        _ownedPanes[containerId] = result.pane;
        return result.view;
    }
    function reprojectOwnedView(containerId) {
        var view = inventoryView(containerId);
        var nodes = view ? view.root.querySelectorAll('.inventory-slot-card') : [];
        for (var i = 0; i < nodes.length; i++) if (nodes[i].__inventoryInteractionRefresh) nodes[i].__inventoryInteractionRefresh();
    }
    function bindSlot(containerId, node, slot, getInteraction) {
        if (slot.occupied) bindSlotTooltip(node, containerId, slot);
        var itemName = slot.occupied && slot.item
            ? String(slot.item.displayName || '未知物品') : '空槽';
        var reasonNode = InventoryWorkbenchOwnedView.ensureReasonNode(node);
        Workbench.EntityTile.bindActivation(node, {
            itemName:itemName,
            label:node.getAttribute('aria-label') || itemName,
            selected:_broker.isSelectedNode(node),
            inspectable:function() { return getInteraction().inspectable; },
            actionable:function() { return getInteraction().actionable; },
            reason:function() { return getInteraction().reason; },
            reasonNode:reasonNode,
            onBlocked:function() { toast(getInteraction().reason, 'warning'); },
            onActivate:function(event, context) {
                if (consumeDragClick()) return;
                if (_viewMode === 'tuning' && containerId === '背包') {
                    if (_state.busyOwner || _state.refreshRequired) return;
                    if (!slot.occupied || !slot.item || slot.item.itemKind !== 'equipment') { toast('装备调制只接受背包内武器与防具。', 'warning'); return; }
                    clearSelection();
                    _tuningView.handleInventorySelection(slot);
                    return;
                }
                if (handleQuickTransferClick(event, containerId, slot)) return;
                if (_state.busyOwner || _state.refreshRequired) return;
                if (event && event.type === 'click' && event.detail >= 2) { cancelPendingActivate(); return; }
                var view = inventoryView(containerId);
                if (_broker.isSelectedNode(node)) clearSelection();
                else if (_broker.debugState().selectedInstanceKey) {
                    if (slot.occupied && event && event.type === 'click') {
                        cancelPendingActivate();
                        _pendingActivateTimer = setTimeout(function() {
                            _pendingActivateTimer = 0;
                            if (_broker && _broker.debugState().selectedInstanceKey) _broker.activateSelected(view, {item:slot, node:node}, context.origin);
                        }, 180);
                    } else _broker.activateSelected(view, {item:slot, node:node}, context.origin);
                } else if (slot.occupied) _broker.select(view, slot, node);
            }
        });
        var discardButton = node.querySelector('.inventory-discard-btn');
        var discardReason = discardButton
            ? InventoryWorkbenchOwnedView.ensureActionReasonNode(discardButton) : null;
        if (discardButton) {
            Workbench.EntityTile.labelAction(discardButton, itemName, '丢弃整槽');
            discardButton.addEventListener('click', function(event) {
                event.stopPropagation();
                var interaction = InventoryWorkbenchOwnedView.authorityInteraction(_state, false);
                if (!interaction.actionable) { blockedCue(); toast(interaction.reason, 'warning', {silent:true}); return; }
                confirmDiscard(containerId, slot);
            });
        }
        node.__inventoryInteractionRefresh = function() {
            var interaction = getInteraction();
            InventoryWorkbenchOwnedView.projectNode(Workbench.EntityTile, node, interaction, reasonNode);
            node.classList.toggle('write-locked', !interaction.actionable);
            if (discardButton) InventoryWorkbenchOwnedView.projectNode(Workbench.EntityTile, discardButton,
                InventoryWorkbenchOwnedView.authorityInteraction(_state, false), discardReason);
        };
        node.__inventoryInteractionRefresh();
    }
    function installInteractions() {
        _dragOffer = null;
        _broker = new Workbench.InteractionBroker({
            onIntent:function(intent) {
                if (intent.sourceRef && intent.sourceRef.kind === 'stash') {
                    if (!_sources.take([intent.sourceRef], intent.targetRef, reportStashResult)) toast('暂存操作尚未完成。', 'warning');
                    return;
                }
                var done = function(result) {
                    renderInventories();
                    if (result.success) toast(result.operation === 'merge' ? '物品已合并。' : result.operation === 'swap' ? '物品已交换。' : '物品已移动。', 'success');
                    else toast(errorMessage(result.error) + (result.reconciled ? '（库存已刷新）' : ''), 'error', result.error ? {code:result.error, domain:'inventory'} : undefined);
                };
                var started = intent.operationId === 'inventory.autoTransfer'
                    ? (intent.targetRef && intent.targetRef.containerId && _coordinator.autoTransfer(intent.sourceRef, intent.targetRef.containerId, done))
                    : _coordinator.transfer(intent, done);
                if (!started) toast('库存正在处理另一项操作。', 'warning');
            },
            onReject:function(result) {
                var reason = result && result.reason;
                if (reason === 'same_slot') { clearSelection(); return; }
                if (result && result.origin !== 'drag') blockedCue();
                var text = InventoryWorkbenchOwnedView.rejectMessage(reason);
                if (text) toast(text, 'warning');
            },
            onSelectionChange:function(selection) {
                if (_storageControls) _storageControls.setSelection(selection);
                _tooltipSuppressed = !!selection;
                if (_tooltipSuppressed) hideTooltip();
            }
        });
        _dragControllers = [];
        var views = [_backpackView, _rightView];
        for (var i = 0; i < views.length; i++) installDragForView(views[i]);
    }
    function installDragForView(view) {
        _dragControllers.push(new Workbench.PointerDragController({
            sourceElement:view.renderer.root, selectOnPointerDown:false, broker:_broker, timeoutMs:_runtimeConfig.dragTimeoutMs || 1400,
            getSource:function(target) {
                if (_viewMode === 'tuning' || _quickTransfer.getMode() || !_state.ready || _state.busyOwner || _state.refreshRequired) return null;
                var hit = view.renderer.itemFromTarget(target);
                return hit && hit.item && hit.item.occupied ? {view:view, item:hit.item, node:hit.node} : null;
            },
            resolveTarget:resolveDropTarget,
            renderGhost:function(source) {
                var item = source.item.item || {}, ghost = document.createElement('div');
                ghost.className = 'workbench-drag-ghost inventory-drag-ghost';
                ghost.innerHTML = iconHtml(item.icon || '', 'kshop-row-icon') + '<span>' + escapeHtml(item.displayName || '未知物品') + '</span>';
                return ghost;
            },
            onDragStart:function(source) {
                _tooltipSuppressed = true; hideTooltip();
                _dragOffer = source && source.view && source.view.exportOffer ? source.view.exportOffer(source.item) : null;
                InventoryWorkbenchOwnedView.setDragCategoryVisual(_backpackView, source && source.item && source.item.item);
            },
            onDragEnd:function() {
                _tooltipSuppressed = false; _dragOffer = null;
                InventoryWorkbenchOwnedView.setDragCategoryVisual(_backpackView, null);
            }
        }));
    }
    function resolveDropTarget(clientX, clientY) {
        return InventoryWorkbenchOwnedView.resolveDropTarget(clientX, clientY, [_backpackView, _rightView], _dragOffer, document);
    }
    function consumeDragClick() {
        for (var i = 0; i < _dragControllers.length; i++) if (_dragControllers[i].consumeClick()) return true;
        return false;
    }
    function handleQuickTransferClick(event, containerId, slot) {
        var quantity = _storageControls.quantityFor(containerId, slot);
        if (event && event.ctrlKey && quantity !== undefined && !_quickTransfer.getMode()) {
            event.preventDefault(); event.stopPropagation();
            _quickTransfer.enqueue(containerId, slot, false, quantity); return true;
        }
        return _quickTransfer.acceptClick(event, {
            profile:_profile, viewMode:_viewMode, containerId:containerId, slot:slot, slots:inventoryView(containerId).adapter.items()
        });
    }
    function setQuickMode(mode) {
        return _quickTransfer.setMode(mode);
    }
    function commitQuickTransfer() { return _quickTransfer.commit(); }
    function exitQuickMode() { return _quickTransfer.exit(); }
    function findCurrentSlot(containerId, key) { return _sources ? _sources.getRow(containerId,key) : null; }
    function sourceWindow(id) { return _sources ? _sources.getWindow(id) : _coordinator.getWindow(id); }
    function syncSourceState() {
        _state = _sources ? _sources.state(_inventoryState) : _inventoryState;
        renderInventories(); refreshControls();
    }
    function updateQuickTransferUI() {
        var quick = _quickTransfer.debugState();
        if (_el) {
            if (quick.mode) _el.setAttribute('data-quick-transfer-mode', quick.mode);
            else _el.removeAttribute('data-quick-transfer-mode');
        }
        if (_quickBarView) _quickBarView.update(quick, {visible:_viewMode === 'storage'});
    }
    function applyQuickTransferSlotState() {
        var views = {'背包':_backpackView}; views[_rightContainerId] = _rightView;
        InventoryWorkbenchOwnedView.projectQuickSelection(_el, views, _quickTransfer.debugState());
    }
    function renderInventories() {
        if (!_backpackView || !_rightView) return;
        renderView(_backpackView);
        renderView(_rightView);
        if (_pager) _pager.refresh();
        applyQuickTransferSlotState();
        applyTuningSourceSlotState();
    }
    function applyTuningSourceSlotState() {
        var tuningState = _viewMode === 'tuning' && _tuningView ? _tuningView.debugState() : null;
        if (_backpackView && typeof EquipmentTuningSourceMarker !== 'undefined') {
            EquipmentTuningSourceMarker.projectInventory(_backpackView.root, tuningState);
        }
        if (_loadoutTuning) _loadoutTuning.onTuningState(tuningState);
    }
    function renderView(view) {
        var snapshot = sourceWindow(view.containerId);
        var query = String(view.__pageSearchQuery || '');
        if ((_renderedQueries[view.containerId] || '') !== query) {
            _renderedWindows[view.containerId] = null;
            _renderedQueries[view.containerId] = query;
        }
        if (_renderedWindows[view.containerId] === snapshot) return false;
        _renderedWindows[view.containerId] = snapshot; // GridRenderer 只清理被替换的格子，保留复用格子的注释绑定。
        if (view.ownedInventoryPane) {
            var pres = InventoryWorkbenchOwnedView.presentationFor(view.containerId, snapshot);
            if (query) pres = Object.assign({}, pres, {emptyText:'本页没有匹配“' + query + '”的物品'});
            view.ownedInventoryPane.update(snapshot, pres);
        }
        return true;
    }
    function refreshControls() {
        if (!_el) return;
        var blocked = !_state.ready || !!_state.busyOwner || !!_state.refreshRequired;
        var slotInteraction = InventoryWorkbenchOwnedView.authorityInteraction(_state, true);
        for (var paneKey in _ownedPanes) _ownedPanes[paneKey].setInteraction(slotInteraction);
        var discardButtons = _el.querySelectorAll('.inventory-discard-btn');
        for (var d = 0; d < discardButtons.length; d++) discardButtons[d].style.display = _viewMode === 'tuning' ? 'none' : '';
        if (_pager) _pager.setDisabled(blocked);
        if (_backpackSortControls) {
            _backpackSortControls.setDisabled(blocked);
            _backpackSortControls.setAuthorityDisabled(blocked || _viewMode === 'tuning');
        }
        if (_rightSortControls) {
            _rightSortControls.setDisabled(blocked);
            var rightSnapshot = sourceWindow(_rightContainerId);
            _rightSortControls.setAuthorityDisabled(blocked
                || !rightSnapshot || Number(rightSnapshot.accessibleCapacity) <= 0);
        }
        if (_retryButton) {
            _retryButton.style.display = _state.refreshRequired || _state.needsReconcile || _state.repairLabel ? '' : 'none';
            _retryButton.textContent = _state.repairLabel || (_state.needsReconcile ? '核对领取结果' : '重试同步');
        }
        if (_storageControls) _storageControls.update();
        var sourceButtons = _el.querySelectorAll('.inventory-source-action');
        for (var b = 0; b < sourceButtons.length; b++) sourceButtons[b].disabled = blocked || _quickTransfer.isBusy();
        var quickBlocked = _viewMode === 'tuning' || !_state.ready || !!_state.refreshRequired
            || (!!_state.busyOwner && _state.busyOwner !== 'inventory.autoTransfer'
                && _state.busyOwner !== 'inventory.autoTransferBatch');
        var quickState = _quickTransfer.debugState();
        if (_quickDepositButton) {
            _quickDepositButton.hidden = _rightContainerId === 'stash';
            _quickDepositButton.disabled = quickBlocked || quickState.committing;
        }
        if (_quickWithdrawButton) _quickWithdrawButton.disabled = quickBlocked || quickState.committing;
        if (_quickCommitButton) {
            _quickCommitButton.disabled = quickBlocked || !quickState.mode
                || quickState.pending < 1 || quickState.committing;
        }
        if (_ports.refreshHeader) _ports.refreshHeader();
        updateQuickTransferUI();
        if (!_shell) return;
        if (_state.refreshRequired) _shell.setStatus('同步失败', 'warning');
        else if (_state.busyOwner) _shell.setStatus('处理中', 'busy');
        else if (_state.ready) _shell.setStatus('已同步', 'ready');
        else _shell.setStatus('同步中', 'busy');
    }
    function confirmDiscard(id,slot) { return _storageControls.discard(id,slot); }
    function confirmSort(id,method,label) { return _storageControls.sort(id,method,label); }
    function bindTuningSourceTooltip(node, item, source, isSuppressed) { var slot = InventoryWorkbenchOwnedView.resolveExactSourceSlot(item, source, findCurrentSlot); return node && slot ? bindSlotTooltip(node, '背包', slot, isSuppressed) : null; }
    function bindSlotTooltip(node, containerId, slot, extraSuppression) {
        return InventoryWorkbenchOwnedView.bindTooltip({node:node, containerId:containerId, slot:slot,
            tooltip:_tooltipScope || PanelTooltip, richTooltip:PanelTooltip, cache:_tooltipCache,
            escapeHtml:escapeHtml,
            isSuppressed:function() { return _tooltipSuppressed || typeof extraSuppression === 'function' && extraSuppression(); },
            fetch:function(callback) {
                if (containerId === 'stash') return _sources.tooltip(slot, callback);
                return requestInventory('tooltip', {v:1, source:slotRef(containerId, slot)}, function(response) {
                    if (isOpen()) callback(response);
                });
            }
        });
    }
    function activate(context, requestedView) {
        var generation = ++_openGeneration;
        context = context || {};
        var profileConfig = context.profileConfig, ownerPanel = String(context.ownerPanel || ''),
            panelInstanceId = String(context.panelInstanceId || '');
        if (!profileConfig || (requestedView !== 'storage' && requestedView !== 'tuning')
                || !/^(workbench|crafting|kshop|npcshop)$/.test(ownerPanel)
                || !/^[A-Za-z0-9._~-]{1,128}$/.test(panelInstanceId)) return false;
        _ownerPanel = ownerPanel; _panelInstanceId = panelInstanceId;
        if (requestedView === 'tuning' && !EquipmentTuningRuntime.safeToken(_panelInstanceId)) {
            toast('界面内容已过期，请重新打开装备调制。', 'warning');
            return false;
        }
        // battlebox 就是玩家正常装备调制入口，不接受 Host/debug capability 制造无调制分支。
        _tuningOrigin = profileConfig.profile === 'battlebox';
        if (_tooltipScope) _tooltipScope.dispose(); _tooltipScope = typeof PanelTooltip !== 'undefined' && PanelTooltip.createScope ? PanelTooltip.createScope('inventory-storage', {profile:'dense-inspect'}) : null;
        buildProfileDOM(profileConfig, requestedView, context);
        _quickTransfer.reset();
        _tooltipCache = {};
        if (!_mux.openSession({ownerPanel:_ownerPanel, panelInstanceId:_panelInstanceId})) return false;
        if (_pager) { _pager.detach(); _pager.attach(); }
        clearSelection();
        // 不跨存档记忆剧情容器页码；换到解锁更少的存档时必须从合法首页重新取 lease。
        if (_backpackSortControls) _backpackSortControls.setFilterKey('all');
        if (_rightSortControls) _rightSortControls.setFilterKey('all');
        // Panels 的共享 required-assets 门已保证 Icons manifest 先于任何 panel onOpen 就绪；
        // 这里仅负责 inventory session，避免每个物品面板各自复制一套图标加载竞态。
        openInventory(generation);
        return true;
    }
    function openInventory(generation) {
        // Panels 在 onOpen 返回后才写 active id，因此启动只看本模块 generation；
        // coordinator 的异步回包仍同时校验 generation + isOpen。
        if (generation !== _openGeneration) return;
        _coordinator.open(function(result) {
            if (generation !== _openGeneration || !isOpen()) return;
            renderInventories();
            if (!result.success) toast(errorMessage(result.error), 'error', result.error ? {code:result.error, domain:'inventory'} : undefined);
            else maybeSelectFirstTunable();
        });
    }
    function openHelp() {
        if (!_shell) return false;
        if (_viewMode === 'tuning' && _tuningView)
            return _tuningView.openHelp(function(spec) { return _shell.openModal(spec); });
        if (typeof GuidanceTutorials === 'undefined') return !!_shell.openModal(InventoryWorkbenchOwnedView.storageHelpSpec(_rightContainerId));
        _tutorialPage = GuidanceTutorials.openSecondary(_el,_tutorialPage,
            {domain:'workbench',title:'物品与战备箱教程',backLabel:'返回物品',helpSpec:InventoryWorkbenchOwnedView.storageHelpSpec(_rightContainerId)});
        return _tutorialPage.isActive();
    }
    function cleanup() {
        _tutorialPage = typeof GuidanceTutorials !== 'undefined' ? GuidanceTutorials.disposeSecondary(_tutorialPage) : null;
        _openGeneration += 1;
        if (_pager) _pager.detach();
        for (var i = 0; i < _dragControllers.length; i++) _dragControllers[i].destroy(); _dragOffer = null;
        clearSelection();
        hideTooltip();
        if (_tooltipScope) { _tooltipScope.dispose(); _tooltipScope = null; }
        closeEquipmentInspector();
        _quickTransfer.reset();
        if (_sources) _sources.destroy(); _sources = null;
        if (_storageControls) _storageControls.destroy(); _storageControls = null;
        _coordinator.close();
        _mux.closeSession();
        if (_loadoutTuning) { _loadoutTuning.destroy(); _loadoutTuning = null; }
        if (_tuningView) { _tuningView.destroy(); _tuningView = null; }
        if (_tuningScope) { _tuningScope.destroy(); _tuningScope = null; }
        disposeInventoryControls();
        disposeOwnedPanes();
        _densityController = null; _renderedWindows = {}; _renderedQueries = {}; _ownerPanel = ''; _panelInstanceId = ''; _ports = {};
        _quickBarView = null; _quickDepositButton = null; _quickWithdrawButton = null; _quickCommitButton = null; _quickCancelButton = null; _quickStatusNode = null;
        _el = null; _shell = null;
    }
    function disposeInventoryControls() {
        if (_backpackSortControls && typeof _backpackSortControls.destroy === 'function') _backpackSortControls.destroy();
        if (_rightSortControls && typeof _rightSortControls.destroy === 'function') _rightSortControls.destroy();
        _backpackSortControls = null; _rightSortControls = null;
    }
    function disposeOwnedPanes() { for (var key in _ownedPanes) _ownedPanes[key].destroy(); _ownedPanes = {}; }
    function prepareExit(reason, callback) {
        callback = typeof callback === 'function' ? callback : function() {};
        if (typeof GuidanceTutorials !== 'undefined' && GuidanceTutorials.consumeEscape(_tutorialPage,reason,callback)) return false;
        if (_state.busyOwner || _quickTransfer.isBusy()) {
            toast(_viewMode === 'tuning' ? '装备调制还在确认结果，请稍候关闭。' : '物品操作尚未完成，请稍候关闭。', 'warning');
            callback(false, 'blocked'); return false;
        }
        if (_viewMode === 'tuning' && (_tuningView && !_tuningView.canClose() || _loadoutTuning && !_loadoutTuning.canClose())) {
            toast('装备调制还在确认结果，请稍候关闭。', 'warning');
            callback(false, 'blocked'); return false;
        }
        if (reason === 'escape' && exitQuickMode()) { callback(false, 'consumed'); return true; }
        exitQuickMode();
        if (_viewMode === 'tuning' && _tuningView) {
            if (reason !== 'switch' && _ports.canFinalizeClose && !_ports.canFinalizeClose()) {
                toast('装备修改仍在确认，请稍候关闭。', 'warning'); callback(false, 'blocked'); return false;
            }
            var started = _tuningView.detachSession(function(detached) {
                if (detached) callback(true, 'ready');
                else { toast('未能结束调制状态，面板保持打开。', 'warning'); callback(false, 'blocked'); }
            });
            if (!started) { toast('当前无法结束调制状态，请稍候重试。', 'warning'); callback(false, 'blocked'); }
            return started;
        }
        callback(true, 'ready'); return true;
    }
    function prepareLeave(nextView, callback) {
        if (nextView !== 'build') return false;
        return prepareExit('switch', callback);
    }
    function retryRefresh() {
        if (_sources && _sources.getSource() === 'stash') { _sources.retry(reportStashResult); return; }
        if (_tuningView && _tuningView.retryInventoryRefresh()) return;
        if (!_coordinator.retryRefresh(function(result) {
            renderInventories();
            if (!result.success) toast(errorMessage(result.error), 'error', result.error ? {code:result.error, domain:'inventory'} : undefined);
        })) toast('当前无法重试同步。', 'warning');
    }
    function beginExternalWrite(owner) {
        return _coordinator.beginExternalWrite(owner);
    }
    function completeExternalWrite(operation, snapshots, callback, needsRefresh) {
        return snapshots ? _coordinator.completeExternalSnapshots(operation, snapshots, callback)
            : _coordinator.completeExternalWrite(operation, !!needsRefresh, callback);
    }
    function refreshExternalInventory(callback) {
        var state = _coordinator.debugState();
        if (state.busyOwner) return false;
        if (!state.refreshRequired) {
            if (callback) callback({success:true, refreshed:false}); return state.opened && state.ready;
        }
        return _coordinator.retryRefresh(function(result) {
            renderInventories(); if (callback) callback(result);
        });
    }
    function requestInventory(cmd, payload, callback) {
        return _mux.request(cmd, payload || {}, {sendError:'not_sent'}, callback);
    }
    function slotRef(containerId, slot, quantity) { return _sources.slotRef(containerId,slot,quantity); }
    function shortcutsEnabled(event) {
        if (!isOpen() || (_shell && _shell.hasModal())) return false;
        var target = event.target;
        return !(target && target.closest && target.closest('input,textarea,select,[contenteditable="true"],[data-browser-native]'));
    }
    var _pendingActivateTimer = 0;
    function cancelPendingActivate() { if (_pendingActivateTimer) { clearTimeout(_pendingActivateTimer); _pendingActivateTimer = 0; } }
    function clearSelection() { cancelPendingActivate(); if (_broker) _broker.clearSelection(); }
    function hideTooltip() { if (typeof PanelTooltip !== 'undefined') PanelTooltip.hide(); }
    function isOpen() { return _ports.isPanelActive ? _ports.isPanelActive() : false; }
    function toast(message, severity, opts) { if (typeof Toast !== 'undefined') Toast.add(message, severity, opts); }
    function blockedCue() {
        if (typeof BootstrapAudio !== 'undefined' && BootstrapAudio
                && typeof BootstrapAudio.cue === 'function') BootstrapAudio.cue('illegal');
    }
    function escapeHtml(value) { return String(value == null ? '' : value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
    function iconHtml(iconName, cls) {
        return InventoryWorkbenchOwnedView.iconHtml(iconName, cls, typeof Icons === 'undefined' ? null : Icons);
    }
    function errorMessage(error) { return InventoryWorkbenchOwnedView.errorMessage(error); }
    return {
        activate:activate, deactivate:cleanup, switchView:switchView, switchSource:switchSource,
        getSource:function() { return _sources ? _sources.getSource() : 'container'; },
        consumeEscape:function() {
            if (GuidanceTutorials.consumeEscape(_tutorialPage,'escape',function() {})) return true;
            if (_viewMode === 'tuning' && _tuningView
                    && typeof _tuningView.consumeEscape === 'function'
                    && _tuningView.consumeEscape()) return true;
            if (_broker && _broker.debugState().selectedInstanceKey) { clearSelection(); return true; }
            return exitQuickMode();
        },
        prepareLeave:prepareLeave, prepareClose:prepareExit, beginExternalWrite:beginExternalWrite,
        completeExternalWrite:completeExternalWrite, refreshExternalInventory:refreshExternalInventory, openHelp:openHelp,
        getHeaderState:function() {
            var tuning = _tuningView ? _tuningView.getInteractionProjection() : null;
            var loadoutBusy = _viewMode === 'tuning' && _loadoutTuning && !_loadoutTuning.canClose();
            return {
                view:_viewMode,
                disabled:!_state.ready || !!_state.busyOwner || !!_state.refreshRequired
                    || _viewMode === 'tuning' && tuning && tuning.blocked || loadoutBusy,
                reason:_viewMode === 'tuning' && tuning && tuning.reason
                    ? tuning.reason
                    : loadoutBusy ? '装备配置尚未确认，请稍候。'
                        : _state.refreshRequired ? '库存同步失败，请先重试同步。'
                            : _state.busyOwner ? '库存操作尚未完成，请稍候。' : ''
            };
        },
        getView:function() { return _viewMode; },
        debugState:function() {
            var right = sourceWindow(_rightContainerId);
            return {
                profile:_profile, view:_viewMode, hostOwner:_ownerPanel, panelInstanceId:_panelInstanceId,
                rightContainerId:_rightContainerId, storageSource:_sources ? _sources.getSource() : 'container',
                coordinator:_coordinator.debugState(),
                rightAccessibleCapacity:right ? Number(right.accessibleCapacity) : null,
                battleboxAccessibleCapacity:_profile === 'battlebox' && right ? Number(right.accessibleCapacity) : null,
                tuning:_tuningView ? _tuningView.debugState() : null,
                tuningScope:_tuningScope ? _tuningScope.debugState() : null,
                loadoutTuning:_loadoutTuning ? _loadoutTuning.debugState() : null,
                equipmentInspector:_equipmentInspector && _equipmentInspector.debugState
                    ? _equipmentInspector.debugState() : null,
                modConfirmationMode:typeof EquipmentTuningConfirmation !== 'undefined'
                    && EquipmentTuningConfirmation.shared
                    ? EquipmentTuningConfirmation.shared.read() : 'safe',
                page:_pager ? _pager.getState() : null,
                quickTransfer:_quickTransfer.debugState()
            };
        }
    };
})();
