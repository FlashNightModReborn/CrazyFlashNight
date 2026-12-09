/**
 * Exact backpack-candidate discard transport, destructive confirmation spec and
 * unknown-write reconciliation for Character Build.
 *
 * Mirrors character-build-candidate-tooltip.js on the fenced inventory domain:
 * every request carries `{kind:'character_build_candidate', sessionGeneration}`
 * so Host verifies exact panel instance, active CharacterBuild idle state and
 * latest accepted candidate source set before forwarding to InventoryTask.
 */
(function(root, factory) {
    'use strict';
    var runtime = typeof module !== 'undefined' && module.exports
        ? require('../panel-runtime.js')
        : root && root.PanelRuntime;
    var api = factory(runtime);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.CF7 = root.CF7 || {};
        root.CF7.CharacterBuildCandidateDiscard = api;
        root.CharacterBuildCandidateDiscard = api;
    }
})(typeof window !== 'undefined' ? window : globalThis, function(PanelRuntime) {
    'use strict';

    if (!PanelRuntime || !PanelRuntime.PanelRequestMux) {
        throw new Error('character-build-candidate-discard.js requires PanelRuntime');
    }

    var AMBIGUOUS_ERRORS = {
        client_timeout:true,
        timeout:true,
        delivery_unknown:true,
        not_sent:true,
        disconnected:true,
        malformed_response:true,
        reconcile_required:true
    };

    var ERROR_COPY = {
        stale_state:'背包状态已变化，请重新选择后再丢弃。',
        write_busy:'构筑或库存正在处理另一项操作，请稍候再试。',
        busy:'库存正在处理另一项操作，请稍候再试。',
        reconcile_required:'上次背包操作结果尚待核对，请先点击「重新确认」。',
        discard_forbidden:'仅可丢弃背包中的未穿戴物品。',
        commit_failed:'物品丢弃未完成，原物品保持不变，请重试。',
        invalid_source:'所选物品来源无效，请重新选择后再试。',
        invalid_payload:'丢弃请求参数无效，请重新选择后再试。',
        panel_instance_expired:'界面内容已过期，请重新打开角色构筑。',
        loadout_unavailable:'角色构筑服务尚未就绪，请稍后重试。',
        inventory_unavailable:'背包服务尚未就绪，请稍后重试。',
        disconnected:'与游戏的连接已中断，无法确认丢弃结果。',
        not_sent:'背包连接不可用，请稍后重试。'
    };

    function ownKeys(value, expected) {
        if (!value || typeof value !== 'object' || Array.isArray(value)
                || Object.keys(value).length !== expected.length) return false;
        for (var i = 0; i < expected.length; i++) {
            if (!Object.prototype.hasOwnProperty.call(value, expected[i])) return false;
        }
        return true;
    }

    function opaque(value) {
        value = typeof value === 'string' ? value : '';
        return value && value.length <= 128 && /^[A-Za-z0-9._~-]+$/.test(value)
            ? value : '';
    }

    function whole(value, minimum, maximum) {
        value = Number(value);
        return isFinite(value) && Math.floor(value) === value
            && value >= minimum && value <= maximum ? value : null;
    }

    function sourceOf(candidate) {
        var raw = candidate && candidate.raw;
        var source = raw && raw.source;
        var slot = source && whole(source.slot, 0, 49);
        var lease = source && String(source.expectedLease || '');
        if (!source || !ownKeys(source, ['containerId', 'slot', 'expectedLease'])
                || source.containerId !== '背包'
                || slot === null
                || !/^[A-Za-z0-9._-]{1,128}$/.test(lease)) return null;
        if (raw && raw.physicalSlot != null && whole(raw.physicalSlot, 0, 49) !== slot) {
            return null;
        }
        return {containerId:'背包', slot:slot, expectedLease:lease};
    }

    function hasValidBackpackSnapshots(snapshots) {
        if (!Array.isArray(snapshots) || snapshots.length < 1) return false;
        for (var i = 0; i < snapshots.length; i++) {
            var snap = snapshots[i];
            if (snap && snap.containerId === '背包' && Array.isArray(snap.slots)) {
                return true;
            }
        }
        return false;
    }

    function isAmbiguous(response) {
        return !response
            || response.requiresReconcile === true
            || AMBIGUOUS_ERRORS[String(response.error || '')] === true;
    }

    function errorCopy(error) {
        return ERROR_COPY[String(error || '')] || '物品丢弃失败，请重试。';
    }

    function buildConfirmSpec(candidate, onConfirm) {
        var item = (candidate && candidate.raw && candidate.raw.item)
            || (candidate && candidate.presentation) || {};
        var displayName = String(item.displayName || (candidate && candidate.name) || '该物品');
        var quantity = whole(item.quantity, 1, 9007199254740991) || 1;
        var highlights = [];
        var enhancement = whole(item.enhancementLevel, 1, 999);
        if (enhancement !== null) highlights.push('强化 +' + enhancement);
        if (item.tierSlotUsed === true) highlights.push('已进阶');
        var modUsed = whole(item.modSlotUsed, 1, 99);
        if (modUsed !== null) highlights.push('已装 ' + modUsed + ' 件插件');
        return {
            kind:'discard',
            title:'丢弃 ' + displayName + '？',
            message:'将丢弃整组，共 ' + quantity + ' 件。',
            detail:highlights.length
                ? '注意：该物品包含 ' + highlights.join(' / ') + '。丢弃后无法找回。'
                : '丢弃后无法找回。',
            actions:[
                {id:'cancel', label:'取消', audioCue:'back'},
                {
                    id:'discard',
                    label:'确认丢弃',
                    danger:true,
                    audioCue:'destructive',
                    onSelect:function() {
                        if (typeof onConfirm === 'function') onConfirm();
                    }
                }
            ]
        };
    }

    function createMux(options) {
        options = options || {};
        return new PanelRuntime.PanelRequestMux({
            send:options.send,
            setTimer:options.setTimer,
            clearTimer:options.clearTimer,
            timeoutMs:options.timeoutMs,
            sessionNonce:options.sessionNonce,
            callPrefix:'character-candidate-discard',
            router:options.router || PanelRuntime.sharedResponseRouter,
            validateSession:function(session) {
                return !!opaque(session.panelInstanceId)
                    && whole(session.sessionGeneration, 1, 2147483647) !== null;
            },
            createMessage:function(context) {
                var cmd = context.entry.cmd;
                var session = context.session;
                var contextEnvelope = {
                    kind:'character_build_candidate',
                    sessionGeneration:session.sessionGeneration
                };
                if (cmd === 'discard') {
                    var source = sourceOf({raw:{source:context.payload && context.payload.source}});
                    if (!source) return null;
                    return {
                        type:'panel',
                        panel:'workbench',
                        domain:'inventory',
                        cmd:'discard',
                        callId:context.entry.callId,
                        panelInstanceId:session.panelInstanceId,
                        payload:{
                            v:1,
                            source:source,
                            context:contextEnvelope
                        }
                    };
                }
                if (cmd === 'snapshot') {
                    return {
                        type:'panel',
                        panel:'workbench',
                        domain:'inventory',
                        cmd:'snapshot',
                        callId:context.entry.callId,
                        panelInstanceId:session.panelInstanceId,
                        payload:{
                            v:1,
                            requests:[{containerId:'背包', offset:0, limit:50}],
                            context:contextEnvelope
                        }
                    };
                }
                return null;
            },
            validateResponse:function(data, entry, session) {
                return !!data && data.type === 'panel_resp'
                    && data.panel === 'workbench'
                    && data.domain === 'inventory'
                    && data.cmd === entry.cmd
                    && data.callId === entry.callId
                    && String(data.panelInstanceId || '') === session.panelInstanceId
                    && typeof data.success === 'boolean';
            },
            createSynthetic:function(context) {
                return {
                    type:'panel_resp',
                    panel:'workbench',
                    domain:'inventory',
                    cmd:context.entry.cmd,
                    callId:context.entry.callId,
                    panelInstanceId:context.session.panelInstanceId,
                    success:false,
                    error:context.error,
                    clientSynthetic:true,
                    requiresReconcile:context.entry.write === true
                };
            }
        });
    }

    function Controller(options) {
        options = options || {};
        this._mux = options.mux || createMux(options);
        this._onState = typeof options.onState === 'function'
            ? options.onState : function() {};
        this._onSettled = typeof options.onSettled === 'function'
            ? options.onSettled : function() {};
        this._state = 'closed';
        this._panelInstanceId = '';
        this._sessionGeneration = null;
        this._pending = null;
        this._destroyed = false;
    }

    Controller.prototype._emit = function(reason) {
        this._onState(this._state, reason || '', this.debugState());
    };

    Controller.prototype.bind = function(panelInstanceId, sessionGeneration) {
        panelInstanceId = opaque(panelInstanceId);
        sessionGeneration = whole(sessionGeneration, 1, 2147483647);
        if (this._destroyed || !panelInstanceId || sessionGeneration === null) return false;
        if (this._panelInstanceId === panelInstanceId
                && this._sessionGeneration === sessionGeneration
                && this._state !== 'closed') {
            return true;
        }
        this._mux.closeSession();
        this._panelInstanceId = panelInstanceId;
        this._sessionGeneration = sessionGeneration;
        this._pending = null;
        if (!this._mux.openSession({
            panelInstanceId:panelInstanceId,
            sessionGeneration:sessionGeneration
        })) return false;
        this._state = 'idle';
        this._emit('bound');
        return true;
    };

    Controller.prototype.discard = function(candidate) {
        if (this._destroyed) return null;
        if (this._state === 'needs_reconcile') return this.reconcile();
        if (this._state !== 'idle') return null;
        var source = sourceOf(candidate);
        if (!source) {
            this._onSettled({success:false, error:'invalid_source'}, false, null);
            return null;
        }
        this._pending = {
            candidate:candidate,
            source:source
        };
        this._state = 'write_pending';
        this._emit('discard_start');
        var self = this;
        var callId = this._mux.request('discard', {source:source}, {
            kind:'discard', singleFlight:true, write:true
        }, function(response) {
            self._settleDiscard(response);
        });
        if (!callId) {
            var pending = this._pending;
            this._pending = null;
            this._state = 'idle';
            this._emit('discard_not_sent');
            this._onSettled({success:false, error:'not_sent'}, false, pending);
        }
        return callId;
    };

    Controller.prototype._settleDiscard = function(response) {
        var pending = this._pending;
        if (!pending) return;
        var committed = !!(response && response.success === true
            && response.operation === 'discard'
            && hasValidBackpackSnapshots(response.snapshots));
        var malformedSuccess = !!(response && response.success === true && !committed);
        if (malformedSuccess || (!committed && isAmbiguous(response))) {
            this._state = 'needs_reconcile';
            this._emit('discard_unknown');
            this.reconcile();
            return;
        }
        this._pending = null;
        this._state = 'idle';
        this._emit(committed ? 'discard_committed' : 'discard_rejected');
        this._onSettled(
            response || {success:false, error:'malformed_response'},
            committed,
            pending);
    };

    Controller.prototype.reconcile = function() {
        if (this._destroyed || this._state !== 'needs_reconcile') return null;
        var pending = this._pending;
        this._state = 'reconcile_pending';
        this._emit('discard_reconcile_start');
        var self = this;
        var callId = this._mux.request('snapshot', {}, {
            kind:'discard_reconcile', singleFlight:true
        }, function(response) {
            if (self._state !== 'reconcile_pending') return;
            if (!response || response.success !== true
                    || !hasValidBackpackSnapshots(response.snapshots)) {
                self._state = 'needs_reconcile';
                self._emit('discard_reconcile_failed');
                return;
            }
            self._pending = null;
            self._state = 'idle';
            self._emit('discard_reconciled');
            self._onSettled({
                success:false,
                reconciled:true,
                snapshots:response.snapshots
            }, false, pending);
        });
        if (!callId) {
            this._state = 'needs_reconcile';
            this._emit('discard_reconcile_failed');
        }
        return callId;
    };

    Controller.prototype.close = function() {
        if (this._destroyed) return false;
        this._mux.closeSession();
        this._panelInstanceId = '';
        this._sessionGeneration = null;
        this._pending = null;
        this._state = 'closed';
        this._emit('closed');
        return true;
    };

    Controller.prototype.destroy = function() {
        if (this._destroyed) return false;
        this.close();
        this._mux.destroy();
        this._destroyed = true;
        return true;
    };

    Controller.prototype.debugState = function() {
        return {
            state:this._state,
            panelInstanceId:this._panelInstanceId,
            sessionGeneration:this._sessionGeneration,
            pending:this._pending ? {
                slot:this._pending.source.slot,
                expectedLease:this._pending.source.expectedLease
            } : null,
            mux:this._mux.debugState ? this._mux.debugState() : null
        };
    };

    function statusMeta(state) {
        state = String(state || 'closed');
        var pending = state === 'write_pending' || state === 'reconcile_pending';
        var unknown = state === 'needs_reconcile';
        return {
            state:state,
            pending:pending,
            unknown:unknown,
            locked:pending || unknown,
            label:state === 'write_pending' ? '正在丢弃物品'
                : state === 'reconcile_pending' ? '正在核对背包状态'
                : unknown ? '丢弃结果待确认' : '',
            lockReason:unknown ? '上次丢弃结果尚待核对；只会读取背包核对，不会自动重放丢弃。'
                : pending ? '物品丢弃正在处理，完成后才能切换整备目标。' : ''
        };
    }

    function install(proto) {
        proto._initCandidateDiscard = function(options) {
            var self = this;
            this._candidateDiscard = new Controller({
                send:options.send, setTimer:options.setTimer, clearTimer:options.clearTimer,
                timeoutMs:options.timeoutMs, sessionNonce:options.sessionNonce,
                router:options.router, mux:options.discardMux,
                onState:function(state, reason) { self._candidateDiscardStateChanged(state, reason); },
                onSettled:function(response, committed, pending) { self._candidateDiscardSettled(response, committed, pending); }
            });
            this._discardExternalWrite = null;
        };
        proto._discardState = function() {
            return this._candidateDiscard ? this._candidateDiscard.debugState().state : 'closed';
        };
        proto._isDiscardLocked = function() {
            var state = this._discardState();
            return state !== 'idle' && state !== 'closed';
        };
        proto._candidateDiscardStateChanged = function(state, reason) {
            if (reason === 'discard_start') {
                this._candidateCache = null;
                if (this._candidateTooltip) this._candidateTooltip.invalidate();
            }
            this._stateChanged(
                this._session.getState(),
                'discard_' + String(reason || state || 'state'),
                this._session.debugState());
        };
        proto._completeDiscardExternalWrite = function(snapshots, needsRefresh) {
            var extWrite = this._discardExternalWrite;
            this._discardExternalWrite = null;
            if (extWrite && this._ports.completeExternalWrite) {
                this._ports.completeExternalWrite(
                    extWrite, snapshots || null, null, needsRefresh === true);
            }
        };
        proto._requestDiscardCandidate = function(candidate) {
            if (!this._candidateDiscard) return false;
            var discardState = this._discardState();
            if (discardState === 'needs_reconcile') return !!this._candidateDiscard.reconcile();
            var itemUseState = this._itemUse ? this._itemUse.debugState().state : 'closed';
            if (discardState !== 'idle' || this._session.getState() !== 'idle'
                    || (itemUseState !== 'idle' && itemUseState !== 'closed')
                    || (this._tuning && this._tuning.isLocked())) {
                return false;
            }
            var source = sourceOf(candidate);
            if (!source || !this._ports.openModal) return false;
            var self = this;
            var spec = buildConfirmSpec(candidate, function() {
                var currentItemUse = self._itemUse ? self._itemUse.debugState().state : 'closed';
                var currentSource = sourceOf(self._selectedCandidate);
                if (self._session.getState() !== 'idle'
                        || (currentItemUse !== 'idle' && currentItemUse !== 'closed')
                        || self._discardState() !== 'idle'
                        || (self._tuning && self._tuning.isLocked())
                        || !currentSource || currentSource.slot !== source.slot
                        || currentSource.expectedLease !== source.expectedLease) {
                    var staleMsg = errorCopy('stale_state');
                    if (self._view && self._view.showActionNotice) self._view.showActionNotice('error', staleMsg);
                    if (self._ports.toast) self._ports.toast(staleMsg, 'warning');
                    return;
                }
                var extWrite = self._ports.beginExternalWrite
                    ? self._ports.beginExternalWrite('character-build-discard') : null;
                if (self._ports.beginExternalWrite && !extWrite) {
                    var busyMsg = errorCopy('write_busy');
                    if (self._view && self._view.showActionNotice) self._view.showActionNotice('error', busyMsg);
                    if (self._ports.toast) self._ports.toast(busyMsg, 'warning');
                    return;
                }
                self._discardExternalWrite = extWrite;
                if (!self._candidateDiscard.discard(self._selectedCandidate)) {
                    self._completeDiscardExternalWrite(null, false);
                }
            });
            return !!this._ports.openModal(spec);
        };
        proto._candidateDiscardSettled = function(response, committed, pending) {
            var reconciled = !!(response && response.reconciled === true);
            this._completeDiscardExternalWrite(
                response && response.snapshots ? response.snapshots : null,
                !committed && !reconciled);
            this._candidateCache = null;
            if (this._candidateTooltip) this._candidateTooltip.invalidate();
            var itemName = pending && pending.candidate && pending.candidate.name
                ? String(pending.candidate.name) : '';
            var message = committed ? (itemName ? '已丢弃「' + itemName + '」。' : '物品已丢弃。')
                : reconciled ? '背包状态已重新核对，请确认物品是否已丢弃。'
                : errorCopy(response && response.error);
            var kind = committed ? 'success' : reconciled ? 'warning' : 'error';
            var self = this;
            var notify = function() {
                if (self._view && self._view.showActionNotice) self._view.showActionNotice(kind, message);
                if (self._ports.toast) self._ports.toast(message, kind);
            };
            var refreshCallId = this._session.refreshSnapshot(function(snapshot, accepted) {
                if (accepted && self._view) self._applySnapshot(snapshot.payload, true);
                notify();
            });
            if (!refreshCallId) notify();
        };
    }

    return {
        Controller:Controller,
        createMux:createMux,
        sourceOf:sourceOf,
        buildConfirmSpec:buildConfirmSpec,
        errorCopy:errorCopy,
        isAmbiguous:isAmbiguous,
        statusMeta:statusMeta,
        install:install
    };
});
