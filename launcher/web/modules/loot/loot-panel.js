/** Map-chest loot facade. AS2 owns authority; this file only coordinates runtime, model and view. */
var LootPanel = (function() {
    'use strict';

    var _el, _view, _lifecycle, _mux, _model;
    var _inventoryMux, _inventoryCoordinator, _organizer;
    var _inventoryState = {opened:false,ready:false,busyOwner:null,refreshRequired:false};
    var _organizerActive = false, _organizerReturning = false, _organizerDestroying = false;
    var _init, _identity, _generation = 0, _claimAll = false;
    var _transportInstanceId = '';
    var _preview = null, _activeSession = null;
    var _reportPaintGeneration = -1;
    var _claimAllTimer = null, _terminalCloseTimer = null, _closingVisual = false;
    var _claimAllQueue = [], _claimAllBlockedSlots = {}, _claimAllBlockedReason = '', _claimAllError = '';
    var _materials = {items:null,busy:false,error:'',requestedRevision:null,dirty:false};
    var _runtimeConfig = typeof window !== 'undefined' && window.__LOOT_PANEL_CONFIG__ || {};
    // Bounded lifecycle observability for the settlement/report path. Every record
    // is normalized by LootRuntime.createDiagnosticMessage before Bridge.send, so
    // diagnostics can never leak player-facing strings or break panel behavior.
    var _emitDiagnostic = LootRuntime.createDiagnosticEmitter({
        local:typeof _runtimeConfig.diagnostic === 'function'
            ? _runtimeConfig.diagnostic : null,
        send:function(message) { return Bridge.send(message); }
    });

    // Stamps the exact panel/document identity onto a record for the open that
    // produced it; records arriving after a rebind keep their original generation.
    function emitDiagnostic(record, identity, generation, report) {
        if (!record || typeof record !== 'object') return;
        record.domain = 'loot';
        record.generation = generation;
        record.source = identity && identity.source || '';
        record.panelInstanceId = identity && identity.panelInstanceId
            || _transportInstanceId;
        record.chestSessionId = identity && identity.chestSessionId || '';
        record.lootContainerId = identity && identity.lootContainerId || '';
        record.containerEpoch = identity && identity.containerEpoch || 0;
        if (record.report === undefined)
            record.report = report && report.runId || '';
        _emitDiagnostic(record);
    }

    Panels.register('loot', {
        create:createDOM,
        onOpen:onOpen,
        onPreview:onPreview,
        onRebind:onRebind,
        onClose:cleanup,
        onRequestClose:requestClose,
        // Panels.close() already performed visual detach before this narrow notification hook.
        onForceClose:function() {
            toast('连接已分离；箱内物品已保留，请重新打开战利品面板。', 'error', {persistAfterClose:true});
        }
    });

    function createDOM() {
        _el = document.createElement('div');
        _el.className = 'panel-scale-shell loot-scale-shell';
        return _el;
    }

    function onPreview(el, report) {
        var normalized = LootView.normalizeSettlementReport(report);
        if (!normalized || normalized.rewardStashed !== true) return false;
        return onOpen(el, {v:1, panelInstanceId:'transition.pending',
            chestSessionId:'transition.pending', lootContainerId:'transition.pending',
            containerEpoch:1, capacity:8, columns:4, displayName:'关卡结算',
            sourceKind:'stage_settlement', report:normalized}, true);
    }

    function onOpen(el, initData, preview) {
        var normalized = LootView.normalizeInitData(initData);
        var reuse = !preview && _preview && _view && normalized
            && normalized.sourceKind === 'stage_settlement'
            && JSON.stringify(normalized.report) === JSON.stringify(_init.report);
        if (!reuse) {
            cleanup();
            if (_runtimeConfig.externalScale) _runtimeConfig.sceneReady = false;
        }
        var generation = reuse ? _generation : ++_generation;
        _emitDiagnostic.reset();
        _el = el;
        _el.inert=false;
        _transportInstanceId = initData && typeof initData.panelInstanceId === 'string'
            && /^[A-Za-z0-9._~-]+$/.test(initData.panelInstanceId)
            && initData.panelInstanceId.length <= 128 ? initData.panelInstanceId : '';
        _init = normalized;
        if (!_init) {
            emitDiagnostic({event:'init_received', outcome:'rejected',
                error:'invalid_init'}, null, generation, null);
            toast('战利品箱启动身份无效，未读取任何奖励。', 'error');
            _terminalCloseTimer = setTimeout(function() {
                if (generation === _generation) finishVisualClose('invalid_init');
            }, 0);
            return;
        }

        _identity = {
            panelInstanceId:_init.panelInstanceId,
            chestSessionId:_init.chestSessionId,
            lootContainerId:_init.lootContainerId,
            containerEpoch:_init.containerEpoch,
            source:_init.sourceKind
        };
        emitDiagnostic({event:'init_received', outcome:'received',
            kills:_init.report ? _init.report.kills.length : -1,
            flows:_init.report ? _init.report.itemFlows.length : -1},
            _identity, generation, _init.report);
        if (!preview) bindModel(generation);
        if (reuse) {
            _preview = null;
            _view.init = _init;
            _view.identity = _identity;
            _view.options.init = _init;
            _view.options.identity = _identity;
            _view.options.transitionPreview = false;
            _view.clearPreviewEnterState();
            setupOrganizer(_activeSession, generation);
            openModel(generation);
            return true;
        }
        _preview = preview ? {report:_init.report} : null;
        mountView(generation);
        return !!_view;
    }

    function bindModel(generation) {
        _mux = new LootRuntime.RequestMux({
            identity:_identity,
            send:function(message) { return Bridge.send(message); },
            timeoutMs:_runtimeConfig.requestTimeoutMs,
            sessionNonce:_runtimeConfig.sessionNonce,
            router:PanelRuntime.sharedResponseRouter,
            onProtocolError:function(message) {
                if (typeof console !== 'undefined' && console.warn) console.warn(message);
            },
            onDiagnostic:function(record) {
                emitDiagnostic(record, _identity, generation, _init && _init.report);
            }
        });
        _mux.openSession();
        _model = new LootState.Coordinator({
            identity:_identity,
            capacity:_init.capacity,
            backpackLimit:50,
            settlementReport:_init.report,
            recoverableRootOperationId:_init.recoverableRootOperationId,
            recoverableRootStatus:_init.recoverableRootStatus,
            recoveryRequired:_init.recoveryRequired,
            recoveryOnly:_init.recoveryOnly,
            rewardRootAdmissionEnabled:_init.rootAdmissionEnabled,
            request:function(cmd, fields, options, callback) {
                return _mux.request(cmd, fields, options, callback);
            },
            onChange:function() {
                if (generation !== _generation) return;
                render();
                var state = _model && _model.debugState();
                if (state && state.phase === 'terminal') scheduleTerminalClose(generation);
                else if (state && state.phase === 'suspended')
                    scheduleSuspendedClose(generation);
            }
        });
    }

    function mountView(generation) {
        _view = new LootView.View({
            hostElement:_el,
            init:_init,
            identity:_identity,
            runtimeConfig:_runtimeConfig,
            externalScale:_runtimeConfig.externalScale === true,
            transitionPreview:!!_preview,
            getProjection:projection,
            canWrite:canWrite,
            isOpen:isOpen,
            toast:toast,
            onClaim:function(slot) { claimSlot(slot); },
            onPrimary:primaryAction,
            onRequestClose:requestClose,
            onRequestAbandon:requestAbandon,
            onReconcile:reconcile,
            onOpenOrganizer:function() { openOrganizer(true); },
            requestTooltip:requestTooltip,
            requestReportTooltip:requestReportTooltip,
            diagnostic:function(record) {
                emitDiagnostic(record, _identity, generation, _init && _init.report);
            }
        });

        _lifecycle = new WorkbenchLifecycle.PanelLifecycle({
            mount:function(host, mountSession) { _view.mount(host, mountSession); },
            activate:function(context, session) { activate(session, generation); },
            deactivate:function() {
                stopClaimAll();
                if (_view) _view.deactivate();
                if (_model) _model.forceDetach();
            }
        });
        try {
            _lifecycle.mount(_el);
            _lifecycle.activate({generation:generation});
        } catch (error) {
            var failedInstanceId = _transportInstanceId;
            emitDiagnostic({event:'mount_failed', outcome:'failed',
                error:'mount_failed'}, _identity, generation, _init && _init.report);
            cleanup();
            _transportInstanceId = failedInstanceId;
            toast('战利品工作台无法装载；箱内物品已保留，请重新互动后打开战利品面板。', 'error', {persistAfterClose:true});
            _terminalCloseTimer = setTimeout(function() { finishVisualClose('mount_failed'); }, 0);
        }
    }

    function activate(session, generation) {
        _activeSession = session;
        session.defer(function() {
            if (_mux) { _mux.destroy(); _mux=null; }
        });
        session.defer(function() { if (_model) _model.destroy(); });
        _view.activate(session);
        if (_model) setupOrganizer(session,generation);
        _claimAll = false;
        resetClaimAllOutcome();
        _closingVisual = false;
        if (!_model) {
            _view.render({phase:'opening',remainingCount:null},null,false,false);
            _view.closeButton.disabled = false;
            _view.shell.setStatus('正在返回基地','busy');
            return;
        }
        openModel(generation);
    }

    function openModel(generation) {
        _model.open(function(ok,response) {
            if (generation !== _generation) return;
            var adoptedPhase=_model?_model.debugState().phase:'';
            emitDiagnostic({event:'report_adopted',
                outcome:ok&&adoptedPhase!=='reconcile_required'?'adopted':'rejected',
                error:ok?'':String(response&&response.error||'rejected'),
                detail:'phase:'+adoptedPhase},
                _identity, generation, _init && _init.report);
            if (!ok) toast(LootView.errorMessage(response && response.error), 'error', response && response.error ? {code:response.error, domain:'loot'} : undefined);
            else if (_init.sourceKind==='reward_inbox'
                    &&_model.debugState().phase==='reconcile_required') reconcile();
            else requestMaterials();
        });
    }

    function projection() { return _model && _model.projection(); }
    function canWrite() {
        return _model && _model.debugState().phase === 'active' && !_claimAll
            && !_organizerActive && !_organizerReturning
            && (_init.sourceKind !== 'reward_inbox'
                || _init.rootAdmissionEnabled === true);
    }

    function setupOrganizer(session,generation) {
        // Register rollback before constructing any secondary runtime so partial mount failures
        // cannot leave another shared-router handler behind.
        session.defer(destroyOrganizerRuntime);
        _inventoryMux = new LootOrganizer.RequestMux({
            panelInstanceId:_identity.panelInstanceId,
            send:function(message) { return Bridge.send(message); },
            timeoutMs:_runtimeConfig.requestTimeoutMs,
            sessionNonce:String(_runtimeConfig.sessionNonce || 'loot')
                + '.inventory.' + String(generation),
            router:PanelRuntime.sharedResponseRouter,
            onProtocolError:function(message) {
                if (typeof console !== 'undefined' && console.warn) console.warn(message);
            }
        });
        _inventoryMux.openSession();
        _inventoryCoordinator = new InventoryRuntime.InventoryCoordinator({
            request:requestInventory,
            requests:[
                {containerId:'背包',offset:0,limit:50,filterKey:'all'},
                {containerId:'战备箱',offset:0,limit:40,filterKey:'all'}
            ],
            onStateChange:function(state) {
                if (generation !== _generation || _organizerDestroying) return;
                _inventoryState=state;
                renderOrganizer();
                render();
            }
        });
        _organizer = new LootOrganizer.Presenter({
            document:document,
            components:WorkbenchComponents,
            inventoryUI:InventoryUI,
            workbench:Workbench,
            tooltip:PanelTooltip,
            host:_view.getOrganizerHost(),
            getWindow:function(containerId) {
                return _inventoryCoordinator && _inventoryCoordinator.getWindow(containerId);
            },
            getRequest:function(containerId) {
                return _inventoryCoordinator && _inventoryCoordinator.getRequest(containerId);
            },
            setWindow:function(containerId,offset,limit,callback) {
                return _inventoryCoordinator
                    && _inventoryCoordinator.setWindow(containerId,offset,limit,callback);
            },
            autoTransfer:function(source,target,done) {
                return _inventoryCoordinator
                    && _inventoryCoordinator.autoTransfer(source,target,done);
            },
            onRequestDiscard:requestOrganizerDiscard,
            onBack:function() { requestOrganizerReturn(); return false; },
            onHelp:function(event) {
                if (_view) _view.openHelp(event && event.currentTarget);
            },
            onClose:function() { requestOrganizerReturn(true); return false; },
            onRetry:retryOrganizerInventory,
            onPageResult:function(result) {
                if (!result || !result.success) toast('战备箱翻页失败。','error');
            },
            onTransferResult:function(result) {
                if (result && result.success) toast('物品已转移。','success');
                else toast(inventoryErrorMessage(result),'error', result && result.error ? {code:result.error, domain:'loot'} : undefined);
            },
            iconHtml:iconHtml,
            toast:toast
        });
    }

    function requestInventory(cmd,payload,callback) {
        return _inventoryMux ? _inventoryMux.request(cmd,payload || {},callback) : null;
    }

    function organizerState() {
        return {
            opened:!!_inventoryState.opened,
            ready:!!_inventoryState.ready,
            busyOwner:_inventoryState.busyOwner || null,
            refreshRequired:!!_inventoryState.refreshRequired,
            returning:_organizerReturning
        };
    }

    function renderOrganizer() {
        if (_organizer) _organizer.render(organizerState());
    }
    function requestTooltip(slot, callback) {
        if (!_model) return false;
        return _model.tooltip(slot, callback);
    }

    function requestReportTooltip(reference, callback) {
        if (!_model || !_init || _init.sourceKind !== 'stage_settlement') return false;
        var generation=_generation, model=_model;
        return model.reportTooltip(reference,function(response) {
            if (generation!==_generation || model!==_model || !isOpen()) return;
            callback(response);
        });
    }

    function requestMaterials() {
        var state=_model&&_model.debugState();
        if (!_init||_init.sourceKind!=='stage_settlement'||!_mux||!state
                ||state.phase!=='active') return false;
        if (_materials.busy) {
            _materials.dirty=true;
            return false;
        }
        _materials.busy=true;
        _materials.error='';
        _materials.requestedRevision=state.authorityRevision;
        _materials.dirty=false;
        render();
        var accepted=_mux.request('materials',{
            expectedAuthorityRevision:state.authorityRevision
        },{kind:'materials',singleFlight:true,latestWins:true},function(response) {
            _materials.busy=false;
            var current=_model&&_model.debugState();
            if (_materials.dirty||current&&current.phase==='active'
                    &&current.authorityRevision!==_materials.requestedRevision) {
                _materials.dirty=false;
                requestMaterials();
                return;
            }
            if (response&&response.success&&Array.isArray(response.materials)) {
                _materials.items=response.materials;
                _materials.error='';
            } else {
                _materials.error='材料存量读取失败；奖励领取不受影响。';
            }
            render();
        });
        if (!accepted) {
            _materials.busy=false;
            _materials.error='材料存量暂时无法读取；奖励领取不受影响。';
            render();
            return false;
        }
        return true;
    }

    function claimSlot(slot, quiet) {
        if (!slot || !slot.occupied || !_model || _organizerActive || _organizerReturning
                || _claimAll && !quiet) return false;
        if (_init && _init.sourceKind === 'reward_inbox'
                && _init.rootAdmissionEnabled !== true) {
            if (!quiet) toast('当前为兼容只读模式，暂不支持新的领取操作。', 'warning');
            return false;
        }
        var retainedReason=_claimAllBlockedReason,retainedSlots=_claimAllBlockedSlots;
        resetClaimAllOutcome();
        var accepted=_model.claim(slot,function(success,response){
            if (!success && !quiet) toast(writeFailureMessage(response),'error', response && response.error ? {code:response.error, domain:'loot'} : undefined);
            else if (success) {
                if (!quiet) toast(_init&&_init.sourceKind==='stage_settlement'
                    ? '奖励已由游戏确认领取。' : '战利品已由游戏确认领取。','success');
                requestMaterials();
            }
        });
        if (!accepted) {
            _claimAllBlockedReason=retainedReason;
            _claimAllBlockedSlots=retainedSlots;
            if (!quiet) toast('当前无法领取，请先完成正在进行的操作。', 'warning');
            render();
        }
        return accepted;
    }

    function startClaimAll() {
        var state=_model&&_model.debugState(),current=projection();
        if (!state||state.phase!=='active'||state.remainingCount<=0||_claimAll
                ||_organizerActive||_organizerReturning
                ||_init&&_init.sourceKind==='reward_inbox'
                    &&_init.rootAdmissionEnabled!==true) return false;
        var slots=current&&current.loot&&current.loot.slots||[];
        resetClaimAllOutcome();
        for (var i=0;i<slots.length;i++)
            if (slots[i].occupied) _claimAllQueue.push(Number(slots[i].physicalSlot));
        if (!_claimAllQueue.length) return false;
        _claimAll=true;
        if (_view) _view.clearSelection();
        render();
        drainClaimAll();
        return true;
    }
    function claimAllBatchAdvanced(checkpoint) {
        var state=_model&&_model.debugState(),current=projection();
        var applied=state?state.authorityRevision-checkpoint.authorityRevision:0;
        if (!state||state.phase!=='active'||applied<1
                ||applied>checkpoint.physicalSlots.length
                ||state.remainingCount!==checkpoint.remainingCount-applied) return null;
        var slots=current&&current.loot&&current.loot.slots||[];
        var bySlot={},retained=[];
        for (var i=0;i<slots.length;i++) bySlot[String(slots[i].physicalSlot)]=slots[i];
        for (i=0;i<checkpoint.physicalSlots.length;i++) {
            var physicalSlot=checkpoint.physicalSlots[i],slot=bySlot[String(physicalSlot)];
            if (!slot) return null;
            if (slot.occupied) {
                if (slot.slotLease!==checkpoint.slotLeases[i]) return null;
                retained.push(physicalSlot);
            }
        }
        return checkpoint.physicalSlots.length-retained.length===applied
            ? {applied:applied,retained:retained}:null;
    }
    function claimAllCapacityError(error) {
        var allowed={
            target_full:true,inventory_full:true,capacity_reached:true,cap_reached:true
        };
        return Object.prototype.hasOwnProperty.call(allowed,String(error||''));
    }
    function claimAllRewardRootOutcome(checkpoint,response) {
        if (!_init||_init.sourceKind!=='reward_inbox'||!response) return null;
        var state=_model&&_model.debugState(),current=projection();
        var root=state&&state.rewardRoot&&state.rewardRoot.exact;
        if (!state||state.phase!=='active'||!root||!current
                ||root.rootOperationId!==String(response.rootOperationId||'')
                ||current.lastAppliedOperationId!==root.rootOperationId
                ||state.authorityRevision<checkpoint.authorityRevision) return null;
        var committed=root.rootStatus==='committed'
            &&(root.resultKind==='all_applied'||root.resultKind==='partial_applied');
        var noEffect=root.rootStatus==='terminal_failure'
            &&root.resultKind==='no_effect_capacity';
        var applied=Number(root.appliedCount);
        if (!committed&&!noEffect||applied<0||Math.floor(applied)!==applied
                ||applied>checkpoint.physicalSlots.length
                ||committed&&applied<1||noEffect&&applied!==0
                ||state.remainingCount!==checkpoint.remainingCount-applied) return null;
        var slots=current&&current.loot&&current.loot.slots||[];
        var bySlot={},retained=[];
        for (var i=0;i<slots.length;i++) bySlot[String(slots[i].physicalSlot)]=slots[i];
        for (i=0;i<checkpoint.physicalSlots.length;i++) {
            var physicalSlot=checkpoint.physicalSlots[i],slot=bySlot[String(physicalSlot)];
            if (!slot) return null;
            // Reward 根每次 durable child 落盘都会轮换全窗 lease；根结果与槽位空/非空
            // 投影共同证明进展，不能再要求被容量保留项沿用请求前 lease。
            if (slot.occupied) retained.push(physicalSlot);
        }
        if (checkpoint.physicalSlots.length-retained.length!==applied) return null;
        var result=root.result||{},blocked=result.blockedEntries||[];
        var remaining=result.remainingEntryIds||[];
        if (root.resultKind==='all_applied') return !retained.length
                &&!blocked.length&&!remaining.length
            ? {applied:applied,retained:retained,blockReason:''}:null;
        if (!retained.length||blocked.length!==retained.length
                ||remaining.length!==retained.length) return null;
        var blockReason='';
        for (i=0;i<blocked.length;i++) {
            var error=String(blocked[i]&&blocked[i].error||'');
            if (!claimAllCapacityError(error)) return null;
            if (!blockReason||error==='target_full'||error==='inventory_full')
                blockReason=error;
        }
        return {applied:applied,retained:retained,blockReason:blockReason};
    }
    function claimAllBatchCapacityRejected(response,checkpoint) {
        var error=response&&response.error||'';
        var capacityErrors={
            target_full:true,inventory_full:true,capacity_reached:true,cap_reached:true
        };
        if (!response||response.success!==false
                ||!Object.prototype.hasOwnProperty.call(capacityErrors,String(error))
                ||response.authorityRevision!==checkpoint.authorityRevision
                ||response.remainingCount!==checkpoint.remainingCount
                ||String(response.lastAppliedOperationId||'')!==checkpoint.lastAppliedOperationId)
            return false;
        var state=_model&&_model.debugState(),current=projection();
        if (!state||state.phase!=='active'
                ||state.authorityRevision!==checkpoint.authorityRevision
                ||state.remainingCount!==checkpoint.remainingCount) return false;
        var slots=current&&current.loot&&current.loot.slots||[];
        var bySlot={};
        for (var i=0;i<slots.length;i++) bySlot[String(slots[i].physicalSlot)]=slots[i];
        for (i=0;i<checkpoint.physicalSlots.length;i++) {
            var slot=bySlot[String(checkpoint.physicalSlots[i])];
            if (!slot||!slot.occupied||slot.slotLease!==checkpoint.slotLeases[i]) return false;
        }
        return true;
    }
    function findLootSlot(physicalSlot) {
        var current=projection(),slots=current&&current.loot&&current.loot.slots||[];
        for (var i=0;i<slots.length;i++)
            if (Number(slots[i].physicalSlot)===Number(physicalSlot)) return slots[i];
        return null;
    }
    function scheduleClaimAllDrain() {
        _claimAllTimer=setTimeout(function(){
            _claimAllTimer=null;
            drainClaimAll();
        },0);
    }
    function claimAllBlockedCount() { return Object.keys(_claimAllBlockedSlots).length; }
    function claimAllBlocksCoverRemaining(state) {
        var current=projection(),slots=current&&current.loot&&current.loot.slots||[];
        var occupied=0;
        for (var i=0;i<slots.length;i++) {
            if (!slots[i].occupied) continue;
            occupied++;
            if (!Object.prototype.hasOwnProperty.call(
                    _claimAllBlockedSlots,String(slots[i].physicalSlot))) return false;
        }
        return occupied===state.remainingCount&&occupied===claimAllBlockedCount();
    }
    function resetClaimAllOutcome() {
        _claimAllQueue=[];
        _claimAllBlockedSlots={};
        _claimAllBlockedReason='';
    }
    function drainClaimAll() {
        if (!_claimAll||!_model) return;
        var state=_model.debugState();
        if (state.phase==='reconcile_required'||state.phase==='terminal') {
            stopClaimAll();
            return;
        }
        if (state.phase!=='active') return;
        var batch=[];
        while (_claimAllQueue.length&&batch.length<50) {
            var physicalSlot=_claimAllQueue.shift(),candidate=findLootSlot(physicalSlot);
            if (candidate&&candidate.occupied
                    &&!Object.prototype.hasOwnProperty.call(
                        _claimAllBlockedSlots,String(candidate.physicalSlot))) batch.push(candidate);
        }
        if (!batch.length) {
            // “全部收取”是一个完整主动作：最后一批 claim 的权威 ACTIVE 投影已证明
            // remainingCount=0 后，继续提交既有 lootClose(abandon=false)，让 AS2 生成
            // CONSUMED tombstone。视觉层仍只在 terminal 回包后关闭，不能把本地空网格
            // 当成终态，也不能绕过 Host 的 exact close / pause-release 链。
            var blockedCount=claimAllBlockedCount();
            var completedWithBlocks=state.remainingCount>0&&blockedCount>0
                &&claimAllBlocksCoverRemaining(state);
            stopClaimAll(completedWithBlocks);
            if (state.remainingCount===0) commitClose(false);
            else if (completedWithBlocks) {
                requestMaterials();
                toast('已收取所有可放入物品；仍有 '
                +state.remainingCount+' 个物品因背包或容量限制保留。','success');
            } else {
                _claimAllError = '箱内仍有未遍历物品，已停止全部收取，请人工核对。';
                toast(_claimAllError,'error');
                render();
            }
            return;
        }
        var checkpoint={
            authorityRevision:state.authorityRevision,
            remainingCount:state.remainingCount,
            physicalSlots:batch.map(function(slot){return Number(slot.physicalSlot);}),
            slotLeases:batch.map(function(slot){return String(slot.slotLease);}),
            lastAppliedOperationId:String(projection().lastAppliedOperationId||'')
        };
        if (!_model.claimBatch(batch,function(success,response){
            var rewardRootOutcome=claimAllRewardRootOutcome(checkpoint,response);
            if (!success) {
                var error=response&&response.error||'';
                if (rewardRootOutcome&&rewardRootOutcome.retained.length) {
                    for (var rootBlockedIndex=0;
                            rootBlockedIndex<rewardRootOutcome.retained.length;
                            rootBlockedIndex++) {
                        _claimAllBlockedSlots[String(
                            rewardRootOutcome.retained[rootBlockedIndex])]=
                            rewardRootOutcome.blockReason;
                    }
                    if (!_claimAllBlockedReason)
                        _claimAllBlockedReason=rewardRootOutcome.blockReason;
                    scheduleClaimAllDrain();
                    return;
                }
                if (claimAllBatchCapacityRejected(response,checkpoint)) {
                    for (var blockedIndex=0;blockedIndex<checkpoint.physicalSlots.length;
                            blockedIndex++) {
                        _claimAllBlockedSlots[String(checkpoint.physicalSlots[blockedIndex])]=
                            String(error);
                    }
                    if (!_claimAllBlockedReason) _claimAllBlockedReason=String(error);
                    scheduleClaimAllDrain();
                    return;
                }
                stopClaimAll();
                if (/^(target_full|inventory_full|capacity_reached|cap_reached)$/.test(String(error)))
                    _claimAllError = '背包空间不足且状态校验未通过，已停止全部收取，请核对后重试。';
                else _claimAllError = writeFailureMessage(response);
                toast(_claimAllError,'error');
                render();
                return;
            }
            // A syntactically valid success is insufficient for a batch loop. Require exact
            // authority/remaining deltas and an exact requested-slot projection before issuing
            // another write; otherwise a future protocol drift could replay claims forever.
            var advance=_init&&_init.sourceKind==='reward_inbox'
                ? rewardRootOutcome : claimAllBatchAdvanced(checkpoint);
            if (!advance) {
                stopClaimAll();
                _claimAllError = '领取结果没有变化，已停止全部收取，请人工核对。';
                toast(_claimAllError,'error');
                render();
                return;
            }
            if (advance.retained.length) {
                for (var retainedIndex=0;retainedIndex<advance.retained.length;retainedIndex++) {
                    _claimAllBlockedSlots[String(advance.retained[retainedIndex])]=
                        advance.blockReason||'target_full';
                }
                if (!_claimAllBlockedReason)
                    _claimAllBlockedReason=advance.blockReason||'target_full';
            }
            scheduleClaimAllDrain();
        })) {
            stopClaimAll();
            toast('当前无法继续全部收取，请先完成正在进行的操作。','warning');
        }
    }
    function stopClaimAll(preserveOutcome) {
        _claimAll=false;
        _claimAllQueue=[];
        if (_claimAllTimer!=null) {
            clearTimeout(_claimAllTimer);
            _claimAllTimer=null;
        }
        if (!preserveOutcome) {
            _claimAllBlockedSlots={};
            _claimAllBlockedReason='';
            _claimAllError='';
        }
        render();
    }

    function openOrganizer(force) {
        var state=_model&&_model.debugState();
        var capacityBlocked=state&&(LootView.isInventoryCapacityBlock(state.blockReason)
            ||LootView.isInventoryCapacityBlock(_claimAllBlockedReason));
        var directAccess=force===true;
        if (!state||state.phase!=='active'||state.pending||_claimAll
                ||!capacityBlocked&&!directAccess
                ||!_organizer||!_inventoryCoordinator) return false;
        if (_organizerActive) return true;
        if (!_organizer.open()) {
            toast('整理背包页面无法打开。', 'error');
            return false;
        }
        _organizerActive=true;
        _organizerReturning=false;
        render();
        _inventoryCoordinator.open(function(result) {
            if (!_organizerActive) return;
            renderOrganizer();
            if (!result || !result.success)
                toast('库存同步失败；请重试后再返回战利品。','error');
        });
        return true;
    }

    function retryOrganizerInventory() {
        if (!_organizerActive||!_inventoryCoordinator||_inventoryState.busyOwner
                ||!_inventoryState.refreshRequired||_organizerReturning) return false;
        return _inventoryCoordinator.retryRefresh(function(result) {
            if (!_organizerActive) return;
            if (!result || !result.success) toast('库存同步仍未完成，请重试。','error');
        });
    }

    function requestOrganizerReturn(closePanel) {
        if (!_organizerActive||!_organizer||!_inventoryCoordinator) return false;
        if (_organizerReturning) {
            toast('正在重新核对当前箱子，请稍候。', 'warning');
            return false;
        }
        if (_inventoryState.busyOwner) {
            toast('库存操作或结果核对仍在进行，完成前不能返回战利品。', 'warning');
            return false;
        }
        if (_inventoryState.refreshRequired) {
            toast('库存状态尚未重新同步，请先重试。', 'warning');
            return false;
        }
        if (!_inventoryState.ready) {
            toast('库存尚未同步完成，请稍候。', 'warning');
            return false;
        }
        _organizerReturning=true;
        renderOrganizer();
        render();
        var accepted=_model&&_model.refresh(function(success,response) {
            if (!_organizerActive) return;
            if (!success) {
                _organizerReturning=false;
                renderOrganizer();
                render();
                var state=_model&&_model.debugState();
                if (state&&state.phase==='active')
                    toast('当前箱子重新同步失败；仍停留在整理页，不会再次提交领取。','error');
                return;
            }
            _claimAllBlockedSlots={};
            _claimAllBlockedReason='';
            _claimAllQueue=[];
            _organizer.close('return');
            _organizerActive=false;
            _organizerReturning=false;
            _inventoryCoordinator.close();
            render();
            requestMaterials();
            toast('库存与当前箱子已重新同步，可以继续领取。','success');
            if (closePanel) requestClose();
        });
        if (!accepted) {
            _organizerReturning=false;
            renderOrganizer();
            render();
            toast('当前箱子暂时无法重新同步；仍停留在整理页。','error');
            return false;
        }
        return true;
    }

    function requestOrganizerDiscard(slot) {
        if (!_organizerActive||_organizerReturning||!_inventoryCoordinator
                ||!_inventoryState.ready||_inventoryState.busyOwner
                ||_inventoryState.refreshRequired||!slot||!slot.occupied) return false;
        return _view.openDiscard(slot,function() {
            if (!_organizerActive||_organizerReturning||!_inventoryCoordinator
                    ||!_inventoryState.ready||_inventoryState.busyOwner
                    ||_inventoryState.refreshRequired) return;
            var source={
                containerId:'背包',slot:Number(slot.physicalSlot),
                expectedLease:String(slot.slotLease)
            };
            if (!_inventoryCoordinator.discard(source,function(result) {
                if (!_organizerActive) return;
                renderOrganizer();
                if (result&&result.success) toast('物品已丢弃。','success');
                else toast(inventoryErrorMessage(result),'error', result && result.error ? {code:result.error, domain:'loot'} : undefined);
            })) toast('库存正在处理另一项操作。', 'warning');
        });
    }

    function primaryAction() {
        if (_preview) { requestClose('footer');return; }
        var state=_model&&_model.debugState();
        if (!state) return;
        if (_organizerActive||_organizerReturning) return;
        if (state.phase==='reconcile_required') { reconcile();return; }
        if (state.phase!=='active') return;
        if (_view&&_view.isStashedReport) { requestClose('footer');return; }
        if (state.remainingCount===0) commitClose(false);
        else if (LootView.isInventoryCapacityBlock(state.blockReason)
                ||LootView.isInventoryCapacityBlock(_claimAllBlockedReason)) openOrganizer();
        else if (_init&&_init.sourceKind==='reward_inbox'
                &&_init.rootAdmissionEnabled!==true)
            toast('当前为兼容只读模式，暂不支持新的领取操作。', 'warning');
        else startClaimAll();
    }

    function requestClose(reason) {
        if (_view&&_view.hasModal()) { _view.closeModal('cancel');return; }
        if (_preview) {
            if (typeof _runtimeConfig.closePreview === 'function') _runtimeConfig.closePreview();
            return;
        }
        if (_organizerActive) { requestOrganizerReturn(reason === 'escape' ? undefined : true);return; } // 契约 §5.5：Esc 只返回战利品视图；×/backdrop/toggle 重同步后直接关面板
        var state=_model&&_model.debugState();
        if (!state||state.phase==='opening') {
            toast('正在读取箱子内容，请稍候。', 'warning');
            return;
        }
        if (state.phase==='write_pending'||_claimAll) {
            toast('领取或关闭正在由游戏确认，请稍候。', 'warning');
            return;
        }
        if (state.phase==='reconcile_required') {
            toast('还不确定上一次操作是否完成，不会重复领取；请先重新核对，再安全返回游戏。', 'warning');
            return;
        }
        if (state.phase==='terminal') { finishVisualClose('terminal');return; }
        if (state.phase==='suspended') { finishVisualClose('suspended');return; }
        if (state.phase!=='active') return;
        if (state.remainingCount===0) { commitClose(false);return; }
        commitClose(false);
    }

    function requestAbandon() {
        if (_view&&_view.hasModal()) return;
        if (_init&&_init.sourceKind==='reward_inbox') {
            toast('待领取恢复批次不能永久放弃；关闭会保留剩余内容。', 'warning');
            return;
        }
        var state=_model&&_model.debugState();
        if (!state||state.phase!=='active'||state.remainingCount<=0||_claimAll
                ||_organizerActive||_organizerReturning) {
            toast('当前不能永久放弃；请先完成正在进行的操作或结果核对。', 'warning');
            return;
        }
        if (_view) _view.openAbandon(state.remainingCount,function(){commitClose(true);});
    }

    function commitClose(abandon) {
        if (!_model||!_model.close(abandon,function(success,response){
            if (!success) toast(writeFailureMessage(response),'error', response && response.error ? {code:response.error, domain:'loot'} : undefined);
        })) toast('当前无法关闭战利品界面，请先完成结果核对。', 'warning');
    }
    function writeFailureMessage(response) {
        var state=_model&&_model.debugState();
        if (state&&state.phase==='reconcile_required')
            return '本次操作结果尚未由游戏中的实际结果确认，请先重新核对；不会自动重试。';
        return LootView.errorMessage(response&&response.error);
    }
    function reconcile() {
        if (_organizerActive||_organizerReturning) {
            toast('请先完成库存整理与当前箱子重新同步。', 'warning');
            return;
        }
        if (!_model||!_model.query(function(success,response){
            if (!success) toast(LootView.errorMessage(response&&response.error||'stale_reconcile'),'error',{code:response&&response.error||'stale_reconcile',domain:'loot'});
            else toast('已取得包含上一次操作的最新状态。','success');
        })) toast('当前没有可执行的结果查询，或查询仍在进行。', 'warning');
    }
    function render() {
        if (!_view||!_model) return;
        var state=_model.debugState();
        if (_claimAllBlockedReason) state.blockReason=_claimAllBlockedReason;
        state.claimAllBlockedReason=_claimAllBlockedReason;
        state.claimAllBlockedCount=claimAllBlockedCount();
        state.claimAllError=_claimAllError;
        _view.setMaterials(_materials.items,_materials.busy,_materials.error);
        _view.render(state,projection(),_claimAll,_organizerActive||_organizerReturning);
        if (_runtimeConfig.externalScale && !_runtimeConfig.sceneReady && state.phase === 'active')
            _view.shell.setStatus('奖励已就绪 · 正在返回基地','busy');
        if (_init.sourceKind==='stage_settlement' && _init.report && _init.report.rewardStashed===true
            && state.phase==='active' && _reportPaintGeneration!==_generation && !_closingVisual) {
            var generation=_generation, view=_view, identity=_identity, runId=_init.report.runId;
            _reportPaintGeneration=generation;
            requestAnimationFrame(function() { requestAnimationFrame(function() {
                if (generation!==_generation || _view!==view || _closingVisual || !isOpen()
                    || !view.reportSection || !view.reportSection.isConnected) return;
                Bridge.send({type:'scene_transition_report_presented',version:1,
                    panelInstanceId:identity.panelInstanceId,chestSessionId:identity.chestSessionId,
                    lootContainerId:identity.lootContainerId,containerEpoch:identity.containerEpoch,runId:runId});
            }); });
        }
    }

    function scheduleTerminalClose(generation) {
        scheduleAuthorityClose(generation,'terminal');
    }
    function scheduleSuspendedClose(generation) {
        scheduleAuthorityClose(generation,'suspended');
    }
    function scheduleAuthorityClose(generation,reason) {
        if (_terminalCloseTimer!=null) return;
        _terminalCloseTimer=setTimeout(function(){
            _terminalCloseTimer=null;
            if (generation===_generation) finishVisualClose(reason);
        },0);
    }
    function finishVisualClose(reason) {
        if (_closingVisual) return;
        _closingVisual=true;
        var panelInstanceId=_identity&&_identity.panelInstanceId
            ||_init&&_init.panelInstanceId||_transportInstanceId||'';
        var preserveForRewardReturn=_init&&_init.sourceKind==='reward_inbox'
            &&(reason==='terminal'||reason==='suspended');
        var preserveForWorldResume=_runtimeConfig.externalScale && _init&&_init.sourceKind==='stage_settlement'
            &&(reason==='terminal'||reason==='suspended');
        if (preserveForWorldResume) {
            _el.inert=true;
            if (_view) _view.shell.setStatus('正在返回游戏…','busy');
        }
        if (!preserveForRewardReturn && !preserveForWorldResume) Panels.close();
        var message={type:'panel',cmd:'close',panel:'loot',reason:String(reason||'closed')};
        if (panelInstanceId) message.panelInstanceId=panelInstanceId;
        Bridge.send(message);
    }

    function onRebind(el,initData) { return onOpen(el,initData); }
    function restoreTransitionReport(message) {
        var fields=['type','version','panelInstanceId','chestSessionId','lootContainerId','containerEpoch','runId','viewState'];
        if (!message||Object.keys(message).length!==fields.length||fields.some(function(k){return !Object.hasOwn(message,k);})
            ||message.type!=='scene_transition_report_restore'||message.version!==1
            ||!_view||!_identity||!_init||_init.sourceKind!=='stage_settlement'
            ||!_init.report||_init.report.rewardStashed!==true||_closingVisual||!isOpen()
            ||!_model||_model.debugState().phase!=='active'
            ||message.panelInstanceId!==_identity.panelInstanceId||message.chestSessionId!==_identity.chestSessionId
            ||message.lootContainerId!==_identity.lootContainerId||message.containerEpoch!==_identity.containerEpoch
            ||message.runId!==_init.report.runId) return;
        var viewState=LootView.normalizeReportPresentation(message.viewState);
        if(!viewState||!_view.restoreReportPresentation(viewState))return;
        var generation=_generation,view=_view,identity=_identity,runId=_init.report.runId;
        requestAnimationFrame(function(){requestAnimationFrame(function(){
            if(generation!==_generation||_view!==view||_closingVisual||!isOpen()
                ||!view.reportSection||!view.reportSection.isConnected||!_model||_model.debugState().phase!=='active')return;
            Bridge.send({type:'scene_transition_report_presented',version:2,
                panelInstanceId:identity.panelInstanceId,chestSessionId:identity.chestSessionId,
                lootContainerId:identity.lootContainerId,containerEpoch:identity.containerEpoch,runId:runId,viewState:viewState});
        });});
    }
    Bridge.on('scene_transition_report_restore',restoreTransitionReport);
    function destroyOrganizerRuntime() {
        if (_organizerDestroying) return;
        _organizerDestroying=true;
        if (_organizer) {
            try { _organizer.destroy(); }
            catch (error) {
                if (typeof console !== 'undefined'&&console.error) console.error(error);
            }
        }
        if (_inventoryCoordinator) _inventoryCoordinator.close();
        if (_inventoryMux) _inventoryMux.destroy();
        _organizer=null;
        _inventoryCoordinator=null;
        _inventoryMux=null;
        _inventoryState={opened:false,ready:false,busyOwner:null,refreshRequired:false};
        _organizerActive=false;
        _organizerReturning=false;
        _organizerDestroying=false;
    }
    function cleanup() {
        _preview=null;
        _activeSession=null;
        _generation++;
        stopClaimAll();
        if (_terminalCloseTimer!=null) {
            clearTimeout(_terminalCloseTimer);
            _terminalCloseTimer=null;
        }
        if (_lifecycle) {
            try { _lifecycle.destroy('panel_close'); }
            catch (error) {
                if (typeof console !== 'undefined' && console.error) console.error(error);
            }
            _lifecycle=null;
        } else {
            destroyOrganizerRuntime();
            if (_model) _model.forceDetach();
            if (_mux) _mux.destroy();
        }
        if (_view) _view.destroy();
        if (_el) while (_el.firstChild) _el.removeChild(_el.firstChild);
        _view=null;
        _mux=null;
        _model=null;
        _identity=null;
        _init=null;
        _transportInstanceId='';
        _closingVisual=false;
        _organizerActive=false;
        _organizerReturning=false;
        _materials={items:null,busy:false,error:'',requestedRevision:null,dirty:false};
        resetClaimAllOutcome();
    }

    function isOpen() {
        return Panels.getActive ? Panels.getActive()==='loot' : Panels.isOpen();
    }
    function toast(message,severity,opts) {
        if (typeof Toast!=='undefined'&&Toast.add) Toast.add(message,severity,opts);
    }
    function iconHtml(name,cls) {
        return typeof Icons!=='undefined'&&Icons.html ? Icons.html(name,cls||'') : '';
    }
    function inventoryErrorMessage(result) {
        var error=result&&result.error||'inventory_failed';
        if (result&&result.refreshError) return '库存整理结果无法重新核对，请重试同步。';
        if (error==='target_full'||error==='backpack_full'||error==='inventory_full') return '目标容器没有可用空间。';
        if (error==='slot_locked') return '目标栏位尚未解锁，请先扩容战备箱或切换容器。';
        if (error==='stale_lease'||error==='stale_state') return '物品状态已变化，请重新同步。';
        if (error==='client_timeout'||error==='disconnected') return '还不确定整理是否完成，正在重新核对，不会重复操作。';
        if (typeof PlayerCopy!=='undefined'&&PlayerCopy&&PlayerCopy.isKnown(error)) {
            return PlayerCopy.text(error,{domain:'loot',fallback:'库存操作未完成，请重试。'});
        }
        return '库存操作未完成，请重试。';
    }

    return {
        debugState:function() {
            var state=_model?_model.debugState():{phase:'closed'};
            var viewState=_view?_view.debugState():{};
            state.claimAll=_claimAll;
            state.claimAllBlockedReason=_claimAllBlockedReason;
            state.claimAllBlockedSlots=Object.keys(_claimAllBlockedSlots).map(Number);
            state.claimAllQueueLength=_claimAllQueue.length;
            state.hasLifecycle=!!_lifecycle;
            state.hasMux=!!_mux;
            state.hasDrag=!!viewState.hasDrag;
            state.settlementEnter=viewState.settlementEnter||null;
            state.reportAssets=viewState.reportAssets||null;
            state.organizerActive=_organizerActive;
            state.organizerReturning=_organizerReturning;
            state.inventory=_inventoryCoordinator?_inventoryCoordinator.debugState()
                : {opened:false,ready:false,busyOwner:null,refreshRequired:false};
            state.organizer=_organizer?_organizer.debugState():{active:false};
            state.materials={busy:_materials.busy,error:_materials.error,
                count:_materials.items?_materials.items.length:null,
                requestedRevision:_materials.requestedRevision,dirty:_materials.dirty};
            return state;
        },
        requestClose:requestClose,
        reportPresentation:function(){return _view && _view.reportPresentation();},
        hasModal:function(){return !!(_view && _view.hasModal());},
        isPreview:function(){return !!_preview;},
        updatePreview:function(state){
            if (!_preview || !_view) return;
            var becameVisible = !!(state.visible && _preview.hidden);
            _view.closeButton.disabled=!!state.pending || state.connected===false;
            _view.closeButton.setAttribute('aria-disabled',_view.closeButton.disabled?'true':'false');
            _view.closeButton.setAttribute('aria-busy',state.pending?'true':'false');
            if (_view.focusScope) {
                if (becameVisible) _view.ensureInitialFocus();
                else if (!state.visible) _view.focusScope.deactivate();
            }
            _preview.hidden=!state.visible;
            _view.shell.setStatus(state.connected===false?'等待连接':state.rejected?'奖励界面暂未打开':'正在返回基地',
                state.connected===false||state.rejected?'warning':'busy');
            _view.commitBar.update({label:_view.isStashedReport?'完成结算':'全部收取',
                disabled:!_view.isStashedReport||_view.closeButton.disabled,busy:!!state.pending,state:'busy',
                status:state.connected===false?'连接暂时中断，等待恢复':state.rejected?'奖励界面暂未能打开，可先关闭报告。'
                    :_view.isStashedReport?'奖励已存入暂存区，正在接通物品整理。':'正在接通奖励，请稍候。'});
            _view.syncPreviewEnterState(state, becameVisible);
        },
        sceneReady:function(){
            _runtimeConfig.sceneReady=true;
            if (_view && _model && _model.debugState().phase==='active')
                _view.shell.setStatus('结算状态已同步','ready');
        },
        setVisible:function(visible){
            if (!_view || !_view.focusScope) return;
            if (visible) {
                _view.ensureInitialFocus();
                _view.setSurfaceVisible(true);
            } else {
                _view.setSurfaceVisible(false);
                _view.focusScope.deactivate();
            }
        },
        reconcile:reconcile,
        exactInitData:LootView.normalizeInitData
    };
})();
