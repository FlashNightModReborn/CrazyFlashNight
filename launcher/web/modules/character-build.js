/** Character Build transport/session/view composition; the parent owns routing and close. */
(function(root, factory) {
    'use strict';
    var session = typeof module !== 'undefined' && module.exports
        ? require('./character-build-session.js') : root && root.CharacterBuildSession;
    var view = typeof module !== 'undefined' && module.exports
        ? require('./character-build-view.js') : root && root.CharacterBuildView;
    var tuning = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-tuning.js') : root && root.CharacterBuildTuning;
    var mutation = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-mutation.js') : root && root.CharacterBuildMutation;
    var pose = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-pose.js') : root && root.CharacterBuildPose;
    var projection = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-projection.js')
        : root && root.CharacterBuildProjection;
    var candidateTooltip = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-candidate-tooltip.js') : root && root.CharacterBuildCandidateTooltip;
    var candidateDiscard = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-candidate-discard.js') : root && root.CharacterBuildCandidateDiscard;
    var transport = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-transport.js')
        : root && root.CharacterBuildTransport;
    var candidateChannel = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-candidate-channel.js')
        : root && root.CharacterBuildCandidateChannel;
    var itemUse = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-item-use.js')
        : root && root.CharacterBuildItemUse;
    var itemUseChannel = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-item-use-channel.js')
        : root && root.CharacterBuildItemUseChannel;
    var stashAuthority = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-stash-authority.js') : root && root.CharacterBuildStashAuthority;
    var eligibility = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-candidate-eligibility.js') : root && root.CharacterBuildCandidateEligibility;
    var facetCounts = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-facet-counts.js') : root && root.CharacterBuildFacetCounts;
    var debug = typeof module !== 'undefined' && module.exports
        ? require('./character-build/character-build-debug.js') : root && root.CharacterBuildDebug;
    var api = factory(
        debug, session, view, tuning, mutation, pose, projection, candidateTooltip,
        candidateDiscard, transport, candidateChannel, itemUse, itemUseChannel, stashAuthority,
        eligibility, facetCounts, root);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.CF7 = root.CF7 || {};
        root.CF7.CharacterBuild = api;
        root.CharacterBuild = api;
    }
})(typeof window !== 'undefined' ? window : globalThis,
function(Debug, SessionModule, ViewModule, TuningModule, Mutation, Pose, Projection,
        CandidateTooltipModule, CandidateDiscardModule, Transport, CandidateChannel, ItemUseModule,
        ItemUseChannel, StashAuthority, Eligibility, FacetCounts, global) {
    'use strict';
    if (!SessionModule || !SessionModule.CharacterBuildSession) throw new Error('CharacterBuildSession is required');
    if (!ViewModule || !ViewModule.CharacterBuildView) throw new Error('CharacterBuildView is required');
    if (!TuningModule || !TuningModule.CharacterBuildTuning) throw new Error('CharacterBuildTuning is required');
    if (!Mutation) throw new Error('CharacterBuildMutation is required');
    if (!Pose || !Pose.select) throw new Error('CharacterBuildPose is required');
    if (!Projection || typeof Projection.viewSnapshot !== 'function') throw new Error('CharacterBuildProjection is required');
    if (!CandidateTooltipModule || !CandidateTooltipModule.CandidateTooltip) throw new Error('CharacterBuildCandidateTooltip is required');
    if (!CandidateDiscardModule || typeof CandidateDiscardModule.install !== 'function') throw new Error('CharacterBuildCandidateDiscard is required');
    if (!Transport || typeof Transport.createRequestMux !== 'function') throw new Error('CharacterBuildTransport is required');
    if (!CandidateChannel || typeof CandidateChannel.install !== 'function') throw new Error('CharacterBuildCandidateChannel is required');
    if (!ItemUseModule || typeof ItemUseModule.Controller !== 'function') throw new Error('CharacterBuildItemUse is required');
    if (!ItemUseChannel || typeof ItemUseChannel.install !== 'function') throw new Error('CharacterBuildItemUseChannel is required');
    var MANIFEST_URL = 'assets/dressup/manifest.json';
    var manifestPromise = null;
    var copy = Transport.copy;
    var createRequestMux = Transport.createRequestMux;

    function CharacterBuildController(options) {
        options = options || {};
        var self = this;
        this._document = options.document || global.document;
        this._ports = options.ports || {};
        this._mux = options.mux || createRequestMux(options);
        this._tooltip = options.tooltip || global.PanelTooltip;
        this._session = new SessionModule.CharacterBuildSession({
            mux:this._mux,
            onState:this._stateChanged.bind(this),
            onError:this._error.bind(this),
            onCandidateAuthorityReset:function() {
                // Host revokes the previous candidate source set as soon as a
                // candidates/snapshot read is admitted, even if it later fails.
                self._candidateCache = null;
                if (self._candidateTooltip) self._candidateTooltip.invalidate();
            }
        });
        this._candidateTooltip = new CandidateTooltipModule.CandidateTooltip({
            send:options.send,
            setTimer:options.setTimer,
            clearTimer:options.clearTimer,
            timeoutMs:options.timeoutMs,
            sessionNonce:options.sessionNonce,
            router:options.router,
            mux:options.tooltipMux,
            tooltip:this._tooltip
        });
        this._initCandidateDiscard(options);
        this._mutations = new Mutation.MutationCoordinator({
            session:this._session,
            ports:this._ports,
            onApplied:function(response, intent) {
                self._applySnapshot(response.payload, true);
                if (response.changed && self._view && typeof self._view.flashSlotConfirmed === 'function') {
                    self._view.flashSlotConfirmed(intent);
                }
            }
        });
        this._itemUse = new ItemUseModule.Controller({
            send:options.send,
            setTimer:options.setTimer,
            clearTimer:options.clearTimer,
            timeoutMs:options.timeoutMs,
            sessionNonce:options.sessionNonce,
            router:options.router,
            onState:function(state, reason) {
                self._itemUseStateChanged(state, reason);
            },
            onSettled:function(response, committed, pending) {
                self._itemUseSettled(response, committed, pending);
            },
            onInbox:function(inbox) { self._itemUseInboxChanged(inbox); },
            onCooldown:function(lanes) { self._itemUseCooldownChanged(lanes); }
        });
        this._view = null;
        this._tuning = null;
        this._renderer = null;
        this._rendererState = null;
        this._snapshotPayload = null;
        this._selectedTarget = null;
        this._selectedSlotKey = '';
        this._selectedCandidate = null;
        this._candidateScope = 'backpack';
        // Deliberately one recent entry: Host authorizes candidate tooltips only
        // for its latest candidate source set. A multi-key cache would let the UI
        // redisplay rows whose rich-tooltip capability has already been replaced.
        this._candidateCache = null;
        this._mountGeneration = 0;
        this._resizeObserver = null;
        this._panelInstanceId = '';
        this._candidateRecoverySequence = 0;
        this._itemUseBindKey = '';
        this._itemUseResumeSelection = null;
        this._rewardAuthority = null;
        this._itemUseHolds = 0;
        this._itemUseReadyWaiters = [];
        this._tuningTransport = {send:options.send, timeoutMs:options.timeoutMs, sessionNonce:options.sessionNonce};
        if (global.Icons && typeof global.Icons.load === 'function') {
            global.Icons.load(function() { if (self._view && self._snapshotPayload) self._view.setSnapshot(Projection.viewSnapshot(self._snapshotPayload)); });
        }
    }

    CharacterBuildController.prototype._stateChanged = function(state, reason, debug) {
        if (this._candidateTooltip
                && (reason === 'mutation_start' || reason === 'flush_start'
                    || reason === 'finalize_start' || reason === 'finalize_retry')) {
            this._candidateTooltip.invalidate();
        }
        if (reason === 'mutation_start' || reason === 'flush_start'
                || reason === 'finalize_start' || reason === 'finalize_retry') {
            this._candidateCache = null;
        }
        var tuningLocked = !!(this._tuning && this._tuning.isLocked());
        var itemUseState = this._itemUse ? this._itemUse.debugState().state : 'closed';
        var itemUsePending = itemUseState === 'write_pending' || itemUseState === 'query_pending';
        var itemUseUnknown = itemUseState === 'needs_reconcile';
        var discardMeta = CandidateDiscardModule.statusMeta(this._discardState());
        if (this._ports.setStatus) {
            var label = discardMeta.label
                || (itemUseState === 'write_pending' ? '正在使用物品'
                : itemUseState === 'query_pending' ? '正在确认物品使用结果'
                : itemUseUnknown ? '物品使用结果待确认'
                : tuningLocked ? '正在同步装备调制'
                : reason === 'mutation_reconciled' ? '结果已确认'
                : state === 'opening' || state === 'opening_reconcile' ? '正在读取构筑'
                : state === 'write_pending' ? '正在更换装备'
                : state === 'flush_pending' ? '正在应用并保存'
                : state === 'needs_reconcile' ? '等待结果确认'
                : state === 'exit_pending' ? '正在保存并退出'
                : state === 'exit_query' ? '退出结果待确认'
                : reason === 'exit_blocked' ? '尚有改动待确认，已保留整备暂停'
                : state === 'flush_failed' ? '应用或保存失败'
                : debug && debug.liveRefreshDirty ? '属性待应用' : '已同步');
            var statusState = discardMeta.unknown || itemUseUnknown || state === 'flush_failed' || state === 'needs_reconcile' || state === 'exit_query' ? 'warning'
                : tuningLocked || discardMeta.pending || state === 'opening' || state === 'opening_reconcile' || state === 'write_pending' || state === 'flush_pending' || state === 'exit_pending' || itemUsePending ? 'busy'
                : debug && debug.liveRefreshDirty ? 'pending' : 'ready';
            var unknown = statusState === 'warning' && debug && debug.unknown;
            var statusOpts = unknown && unknown.code ? {code:unknown.code, domain:'character-build'}
                : statusState === 'pending' && debug && debug.liveRefreshDirty ? {title:'装备已调整；查看个人信息或离开整备时应用到角色属性'} : undefined;
            this._ports.setStatus(label, statusState, statusOpts);
        }
        if (this._view) {
            this._view.setInteractionState(discardMeta.locked || itemUsePending ? 'write_pending'
                : itemUseUnknown ? 'mutation_reconcile'
                : tuningLocked ? 'write_pending'
                : state === 'needs_reconcile' && debug && debug.unknown
                    && debug.unknown.kind === 'mutation' ? 'mutation_reconcile' : state);
            this._view.setItemUseState(itemUseState);
            this._view.setDiscardState(discardMeta.state);
            if (this._view.exitButton) {
                var query = state === 'exit_query';
                this._view.exitButton.hidden = !(query || (state === 'flush_failed' && debug && debug.liveRefreshDirty))
                    || discardMeta.locked || itemUsePending || itemUseUnknown || tuningLocked;
                this._view.exitButton.textContent = query ? '查询本次退出结果' : '保留已确认改动并退出';
            }
        }
        if (this._ports.setInteractionLocked) {
            var locked = tuningLocked || discardMeta.locked || itemUsePending || itemUseUnknown
                || state === 'write_pending' || state === 'needs_reconcile'
                || state === 'flush_pending' || state === 'exit_pending' || state === 'exit_query';
            this._ports.setInteractionLocked(locked, discardMeta.lockReason
                || (itemUseUnknown ? '物品使用结果尚待确认；只会查询结果，不会自动重放使用。'
                : itemUsePending ? '物品使用正在处理，完成后才能切换整备目标。'
                : tuningLocked ? this._tuning.lockReason()
                : state === 'needs_reconcile' ? '上次改动结果尚待确认，完成后才能进入收纳。'
                : state === 'write_pending' ? '正在更换装备，完成后才能进入收纳。'
                    : locked ? '构筑正在结算，完成后才能进入收纳。' : ''));
        }
        this._onItemUseSessionState(state, reason);
        if (this._tuning) this._tuning.refreshCustomization();
        if (this._ports.onSessionState) this._ports.onSessionState(state, reason, debug);
    };
    CharacterBuildController.prototype._error = function(response, command) {
        if (command === 'candidates' || command === 'tooltip') return;
        var error = response && response.error;
        var message = Eligibility && typeof Eligibility.mutationErrorCopy === 'function' ? Eligibility.mutationErrorCopy(error, command)
            : (command === 'finalize' ? '当前构筑尚未完成应用与保存，请重试关闭。' : error === 'not_sent' ? '角色构筑连接不可用。' : '角色构筑操作失败，请重试。');
        var feedback = error ? {code:error, domain:'character-build', sourceKey:'character-build.' + command} : undefined;
        var view = this._view;
        if (view && typeof view.showActionNotice === 'function') view.showActionNotice('error', message, feedback);
        if (this._ports.onLoadoutError) this._ports.onLoadoutError(command);
        if (!this._ports.toast) return;
        var rejected = (response && response.success === false) || command === 'finalize' || command === 'snapshot';
        this._ports.toast(message, rejected ? 'error' : undefined, feedback);
    };
    CharacterBuildController.prototype._loadManifest = function() {
        if (this._ports.loadManifest) return this._ports.loadManifest();
        if (!manifestPromise) {
            var path = this._ports.manifestUrl || MANIFEST_URL;
            var base = global.DressupDollRenderer.loadManifest(path);
            // Optional neutral gun art. A missing layer must not prevent
            // equipment management, candidate comparison or the base doll.
            var mods = (!this._ports.manifestUrl && typeof global.fetch === 'function')
                ? global.fetch('assets/dressup/gun-mods.json', { cache:'no-store' })
                    .then(function(r) { return r.ok ? r.json() : null; })
                    .catch(function() { return null; }) : null;
            var pending = mods ? Promise.all([base, mods]).then(function(pair) {
                if (pair[1]) pair[0].gunMods = pair[1];
                return pair[0];
            }) : base;
            manifestPromise = pending;
            pending.catch(function() {
                if (manifestPromise === pending) manifestPromise = null;
            });
        }
        return manifestPromise;
    };
    CharacterBuildController.prototype._createView = function(host) {
        if (this._view) return this._view;
        var self = this, renderRequest = null;
        this._view = new ViewModule.CharacterBuildView({
            document:this._document,
            density:this._ports.getDensity ? this._ports.getDensity() : 'full',
            candidateScope:this._candidateScope,
            onSlotSelect:function(selection) { return self._selectSlot(selection); },
            onCandidateScopeChange:function(scope, selection) {
                return self._changeCandidateScope(scope, selection);
            },
            onCandidateSelect:function(candidate) {
                self._selectedCandidate = candidate;
                if (self._view) self._view.setItemUseCandidate(candidate);
                self._renderPortrait(candidate && candidate.blocked !== true ? candidate : null);
            },
            bindCandidateTooltip:function(node, candidate, isSuppressed) {
                return self._candidateTooltip
                    ? self._candidateTooltip.bind(node, candidate, isSuppressed) : null;
            },
            fetchLoadoutTooltip:function(target, callback) {
                var callId = self._session.requestLoadoutTooltip(
                    target, function(response, accepted) {
                        callback(accepted
                            ? {success:true, payload:response.payload}
                            : response || {success:false, error:'tooltip_failed'});
                    });
                if (!callId) callback({success:false, error:'not_issued'});
                return callId;
            },
            tooltip:this._tooltip,
            onCommitCandidate:function(c) { return self._isDiscardLocked() ? false : self._mutations.equip(self._selectedTarget, c); },
            onUseCandidate:function(c) { return self._isDiscardLocked() ? false : self._useCandidate(c); },
            onDiscardCandidate:function(c) { return self._requestDiscardCandidate(c); },
            onOpenInbox:function() { return self._openRewardInbox(); },
            onSlotDropEquip:function(k, c) { return self._isDiscardLocked() ? false : self._equipDroppedCandidate(k, c); },
            onTune:function(k) { return self._isDiscardLocked() ? false : self._enterTuning(k); },
            onUnequip:function(k) { var t = k ? self._targetFromSlotKey(k) : self._selectedTarget; return self._isDiscardLocked() || !t ? false : self._mutations.unequip(t); },
            onReconcile:function() { return self._mutations.reconcile(); },
            onPersistAndExit:function() { return self._session.persistAndExit(); },
            onCustomizationDrugClick:function(slot) { return !!(self._tuning && self._tuning.handleCustomizationDrugSlot(slot)); },
            renderOwnedSlot:global.InventoryUI && global.InventoryUI.renderOwnedSlot,
            iconHtml:function(name, className) {
                var fallback = '<span class="' + (className || 'inventory-owned-icon')
                    + ' inventory-icon-fallback" aria-hidden="true">◇</span>';
                var html = global.Icons && global.Icons.html
                    ? global.Icons.html(name, className, ' onerror="this.outerHTML=\''
                        + fallback.replace(/"/g, '&quot;') + '\'"') : '';
                return html || fallback;
            },
            onStatsModeChange:function(active, statsRoot, opener) {
                return self._ports.statsMode
                    ? self._ports.statsMode(active, statsRoot, opener) : null;
            },
            onDollViewportChange:function(mode, stage, preview, reason) {
                if (reason === 'pan' || !self._renderer) return;
                if (renderRequest !== null) global.cancelAnimationFrame(renderRequest);
                renderRequest = global.requestAnimationFrame(function() {
                    renderRequest = null;
                    var canvas = self._view && self._view.getCanvas();
                    if (!canvas || !stage.contains(canvas) || !self._renderer
                            || preview.isOpen() !== (mode !== 'embedded')) return;
                    var rect = canvas.getBoundingClientRect();
                    self._renderer.setPixelRatio(Math.min(4, Math.max(1,
                        (Number(global.devicePixelRatio) || 1)
                            * Math.max(rect.width / Math.max(1, canvas.clientWidth || rect.width),
                                rect.height / Math.max(1, canvas.clientHeight || rect.height)))));
                });
            },
            onRequestClose:function(intent) {
                return self._ports.requestClose ? self._ports.requestClose(intent.reason) : false;
            }
        });
        this._view.mount(host);
        this._tuning = new TuningModule.CharacterBuildTuning({
            session:this._session,
            view:this._view,
            ports:this._ports,
            transport:this._tuningTransport,
            density:this._ports.getDensity ? this._ports.getDensity() : 'full',
            mutations:this._mutations,
            projectCandidates:Projection.viewCandidates,
            bindCandidateTooltip:this._candidateTooltip ? this._candidateTooltip.bind.bind(this._candidateTooltip) : null,
            invalidateCandidateTooltip:function() { if (self._candidateTooltip) self._candidateTooltip.invalidate(); },
            adoptSnapshot:function(payload, restore) { self._applySnapshot(payload, restore); },
            onLockChange:function() { self._stateChanged(self._session.getState(), 'tuning_state', self._session.debugState()); }
        });
        this._view.setInteractionState(this._session.getState());
        return this._view;
    };
    CharacterBuildController.prototype._ensureRenderer = function() {
        if (!this._view || this._renderer) return;
        var self = this, generation = this._mountGeneration;
        this._loadManifest().then(function(manifest) {
            if (!self._view || self._renderer || generation !== self._mountGeneration) return;
            self._renderer = global.CharacterAppearancePreview.create(self._view.getCanvas(), {
                manifest:manifest,
                animate:!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches),
                fps:24,
                ignoreCssTransforms:true
            });
            self._manifest = manifest;
            self._renderPortrait(null);
            self._resizeObserver = new global.ResizeObserver(function() {
                if (self._renderer && self._rendererState) self._renderer.render(self._rendererState);
            });
            self._resizeObserver.observe(self._view.getCanvas());
            self._view.syncDollViewport('renderer');
        }).catch(function() {
            if (generation === self._mountGeneration && self._ports.toast) {
                self._ports.toast('纸娃娃素材不可用；装备管理仍可继续，预览已降级。', 'warning');
            }
        });
    };
    CharacterBuildController.prototype._portraitState = function(candidate) {
        if (!this._manifest || !this._snapshotPayload) return null;
        var portrait = this._snapshotPayload.portrait || {};
        var equipment = copy(portrait.equipment);
        var equipmentAppearance = Pose.appearanceForPreview(
            this._snapshotPayload.equipment, candidate, this._selectedTarget);
        if (candidate && candidate.raw && candidate.raw.item && this._selectedTarget
                && this._selectedTarget.kind === 'equipment') {
            equipment[this._selectedTarget.slotKey] = String(candidate.raw.item.name || '');
        }
        var pose = Pose.select(equipment, this._selectedTarget);
        return global.CharacterAppearancePreview.buildStateFromEquipment(this._manifest, {
            gender:portrait.gender === '女' ? '女' : '男',
            equipment:equipment,
            equipmentAppearance:equipmentAppearance,
            appearance:portrait.appearance || {},
            rig:'battle',
            stateLabel:pose.stateLabel,
            attackMode:pose.attackMode,
            zoom:1.05,
            margin:18
        });
    };
    CharacterBuildController.prototype._renderPortrait = function(candidate) {
        if (!this._renderer) return false;
        this._rendererState = this._portraitState(candidate);
        var rendered = this._rendererState ? !!this._renderer.render(this._rendererState) : false;
        if (rendered && !candidate) this._flashDollSwap();
        return rendered;
    };
    // 换装扫描光（与建角页同一签名）：只在装备真实变更（非候选试穿）重绘时触发。
    CharacterBuildController.prototype._flashDollSwap = function() {
        if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var canvas = this._view && typeof this._view.getCanvas === 'function'
            ? this._view.getCanvas() : null;
        var stage = canvas && canvas.parentElement;
        if (!stage || !stage.classList || !stage.classList.contains('character-build-doll-stage')) return;
        stage.classList.remove('cb-doll-swapping');
        void stage.offsetWidth;
        stage.classList.add('cb-doll-swapping');
        stage.addEventListener('animationend', function handler() {
            stage.removeEventListener('animationend', handler);
            stage.classList.remove('cb-doll-swapping');
        });
    };
    CharacterBuildController.prototype._applySnapshot = function(
            payload, restoreSelection, deferCandidates) {
        this._snapshotPayload = payload;
        this._selectedCandidate = null;
        this._candidateCache = null;
        if (this._candidateTooltip) {
            this._candidateTooltip.reset(
                this._panelInstanceId,
                this._session.getSessionGeneration());
        }
        if (!this._view) {
            // A borrowed stash authority keeps the item-use channel alive across
            // suspend(); a late settle/snapshot must only refresh the cache, never
            // remount the hidden build surface or wake the doll renderer.
            return;
        }
        var projected = Projection.viewSnapshot(payload);
        this._createView().setSnapshot(projected);
        if (FacetCounts && FacetCounts.syncShellMetric) FacetCounts.syncShellMetric(this._ports.shell, projected.candidateFacets);
        this._itemUseCooldownFromSnapshot(projected);
        if (this._tuning) this._tuning.refreshCustomization();
        this._view.setItemUseCandidate(null);
        this._bindItemUse();
        if (this._candidateDiscard) this._candidateDiscard.bind(this._panelInstanceId, this._session.getSessionGeneration());
        this._ensureRenderer();
        this._renderPortrait(null);
        var restored = restoreSelection !== false && this._selectedSlotKey
            && this._view.restoreSlot(this._selectedSlotKey);
        if (!restored) {
            this._selectedSlotKey = '';
            this._selectedTarget = null;
            this._candidateScope = 'backpack';
            this._session.setCandidateScope(this._candidateScope);
            // Reactivation first paints the cached snapshot, then immediately asks
            // for a fresh snapshot. Only the fresh adoption may issue the neutral
            // overview read, otherwise one view mount creates duplicate traffic.
            if (deferCandidates !== true) this._view.showBackpackOverview();
        }
    };
    CharacterBuildController.prototype._targetFromSlotKey = function(slotKey) {
        var parts = String(slotKey || '').split(':'), kind = parts.shift(), id = parts.join(':');
        if (kind === 'drug') { var m = /^drug([1-8])$/.exec(id); return m ? {kind:'drug', drugSlot:Number(m[1]) - 1} : null; }
        return (kind === 'armor' || kind === 'weapon') && id ? {kind:'equipment', slotKey:id} : null;
    };
    CharacterBuildController.prototype._enterTuning = function(slotKey) {
        if (slotKey && this._view && this._selectedSlotKey !== slotKey) this._view.restoreSlot(slotKey);
        var target = slotKey ? this._targetFromSlotKey(slotKey) : Projection.tuningTarget(
            this._selectedTarget, this._candidateScope, this._selectedCandidate);
        if (!this._tuning || !target || !this._snapshotPayload) return false;
        var entered = false;
        if (!slotKey && this._selectedCandidate) {
            if (this._candidateTooltip) this._candidateTooltip.invalidate();
            entered = this._tuning.enterCandidate(
                this._selectedCandidate, target, this._panelInstanceId);
        } else {
            var item = TuningModule.findEquipment(
                this._snapshotPayload, this._selectedTarget.slotKey);
            if (!item) return false;
            if (this._candidateTooltip) this._candidateTooltip.invalidate();
            entered = this._tuning.enter(
                this._selectedTarget.slotKey, item, this._panelInstanceId);
        }
        // Tuning owns a separate read/write lifecycle and may replace the exact
        // inventory source lease. Only revoke the optimistic read after entry
        // really succeeds; a refused attempt keeps the still-valid authority.
        if (entered) this._candidateCache = null;
        return entered;
    };

    CharacterBuildController.prototype.activate = function(host, panelInstanceId) {
        if (!host || !panelInstanceId) return false;
        if (!this._view) {
            this._candidateScope = 'backpack';
            this._session.setCandidateScope(this._candidateScope);
        }
        this._panelInstanceId = String(panelInstanceId);
        this._mountGeneration++;
        var generation = this._mountGeneration, exactPanelInstanceId = this._panelInstanceId;
        this._createView(host);
        this._ensureRenderer();
        var self = this;
        if (this._session.getState() === 'closed') {
            return !!this._session.open(this._panelInstanceId, function(response, accepted) {
                if (generation !== self._mountGeneration
                        || exactPanelInstanceId !== self._panelInstanceId) return;
                if (accepted && self._view) {
                    self._applySnapshot(response.payload);
                } else if (self._session.getState() === 'closed'
                        && self._ports.onMountFailed) {
                    self._ports.onMountFailed(exactPanelInstanceId, response);
                }
            });
        }
        if (this._snapshotPayload) this._applySnapshot(
            this._snapshotPayload, false, true);
        if (this._candidateTooltip) this._candidateTooltip.invalidate();
        return !!this._session.refreshSnapshot(function(response, accepted) {
            if (generation === self._mountGeneration
                    && exactPanelInstanceId === self._panelInstanceId
                    && accepted && self._view) {
                self._applySnapshot(response.payload);
            }
        });
    };
    CharacterBuildController.prototype.suspend = function() {
        this._candidateRecoverySequence++;
        this._mountGeneration++;
        if (this._candidateTooltip) this._candidateTooltip.suspend();
        if (this._candidateDiscard) this._candidateDiscard.close();
        if (this._completeDiscardExternalWrite) this._completeDiscardExternalWrite(null, false);
        this._candidateCache = null;
        this._stopItemUseCooldownPolling();
        if (this._itemUse && this._itemUseHolds === 0) this._itemUse.close();
        this._itemUseBindKey = '';
        this._itemUseResumeSelection = null;
        this._rewardAuthority = null;
        this._session.suspendView();
        if (this._tuning) this._tuning.destroy();
        this._tuning = null;
        if (this._resizeObserver) this._resizeObserver.disconnect();
        this._resizeObserver = null;
        if (this._renderer) this._renderer.destroy();
        this._renderer = null;
        this._rendererState = null;
        this._destroyChoiceRewards();
        if (this._destroyItemUseReveal) this._destroyItemUseReveal();
        if (this._view) this._view.destroy();
        this._view = null;
        return true;
    };
    CharacterBuildController.prototype.openStats = function(opener) {
        if (!this._view || this._tuning && this._tuning.isActive()) return false;
        var self = this;
        return !!this._session.prepareStats(function(response, accepted) {
            if (!accepted || !self._view) return;
            self._view.setStats(response.payload);
            self._view.openStats(opener);
        });
    };
    CharacterBuildController.prototype.closeStats = function(reason) {
        return !!(this._view && this._view.closeStats(reason));
    };
    CharacterBuildController.prototype.consumeEscape = function() {
        if (this._tuning && this._tuning.isActive()) return this._tuning.consumeEscape();
        return !!(this._view && this._view.consumeEscape());
    };
    CharacterBuildController.prototype.setDensity = function(mode) {
        if (this._tuning) this._tuning.setDensity(mode);
        return !!(this._view && this._view.setDensity(mode));
    };
    CharacterBuildController.prototype.syncViewport = function() { if (this._view) this._view.syncDollViewport('mount'); };
    CharacterBuildController.prototype.openHelp = function() {
        if (this._tuning && this._tuning.isActive()) return this._tuning.openHelp();
        return this._ports.openModal ? !!this._ports.openModal({
            kind:'character-build-help',
            title:'角色构筑帮助',
            message:'未选择栏位时默认显示背包总览，选中装备候选会显示与当前装备的属性对比；可把装备拖到高亮栏位，或双击 / 右键候选快速装备（保留确认与保护规则）。礼包与药剂则在选中后用明确按钮打开或服用。',
            detail:'选择装备 / 药剂栏会切换到该栏位的兼容候选，右键药剂栏可快速卸下，主按钮仍用于装备或装入。背包总览中的可用物品只响应按钮或再次按 Enter，不响应双击或右键；礼包内容进入待领取页，药剂由系统选择符合规则的冷却通道。结果未知时只查询原操作，不会自动重放。',
            actions:[{id:'close', label:'知道了', primary:true, audioCue:'confirm'}]
        }) : false;
    };
    CharacterBuildController.prototype.finalize = function(callback) {
        if (this._isDiscardLocked()) {
            if (callback) callback(false, {success:false, error:'discard_pending'}, this._discardState() === 'needs_reconcile');
            return null;
        }
        var itemUseState = this._itemUse.debugState().state;
        if (itemUseState !== 'idle' && itemUseState !== 'closed') {
            if (callback) callback(false, {
                success:false, error:'item_use_pending'
            }, itemUseState === 'needs_reconcile');
            return null;
        }
        if (this._tuning && this._tuning.isActive()) {
            var self = this;
            return this._tuning.exit(function(detached) {
                if (detached) self.finalize(callback);
                else if (callback) callback(false, {success:false, error:'tuning_detach_failed'}, false);
            });
        }
        return this._session.finalize(function(response, accepted, unknown) {
            if (callback) callback(accepted, response, unknown);
        });
    };
    CharacterBuildController.prototype.canLeave = function() {
        var state = this._session.getState(), itemUseState = this._itemUse.debugState().state;
        return !this._isDiscardLocked() && (itemUseState === 'idle' || itemUseState === 'closed')
            && (state === 'idle' || state === 'flush_failed');
    };
    CharacterBuildController.prototype.prepareLeave = function(callback) {
        if (this._tuning && this._tuning.isActive()) {
            var self = this;
            return this._tuning.exit(function(detached) {
                if (detached) self.prepareLeave(callback);
                else if (callback) callback(false);
            });
        }
        return this._session.prepareLeave(function(_, accepted) {
            if (callback) callback(accepted);
        });
    };
    CharacterBuildController.prototype.canClose = function() {
        var itemUseState = this._itemUse.debugState().state;
        return !this._isDiscardLocked() && (itemUseState === 'idle' || itemUseState === 'closed')
            && !(this._tuning && this._tuning.isActive()) && this._session.canClose();
    };
    CharacterBuildController.prototype.destroy = function() {
        this._candidateRecoverySequence++;
        this.suspend();
        this._flushItemUseReadyWaiters(null);
        if (this._candidateTooltip) this._candidateTooltip.destroy();
        if (this._candidateDiscard) this._candidateDiscard.destroy();
        this._itemUse.destroy();
        this._session.destroy();
        this._mutations.destroy();
        return true;
    };
    CharacterBuildController.prototype.debugState = Debug.controllerState;

    ItemUseChannel.install(CharacterBuildController.prototype);
    CandidateChannel.install(CharacterBuildController.prototype);
    CandidateDiscardModule.install(CharacterBuildController.prototype);
    if (!StashAuthority) throw new Error('CharacterBuildController requires stash authority ports');
    StashAuthority.installBuildPorts(CharacterBuildController.prototype);
    return {
        CharacterBuildController:CharacterBuildController,
        createRequestMux:createRequestMux,
        candidateCacheTarget:CandidateChannel.candidateCacheTarget
    };
});
