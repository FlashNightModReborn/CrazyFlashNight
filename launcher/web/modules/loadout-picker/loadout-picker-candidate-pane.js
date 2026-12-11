/**
 * Loadout picker candidate-pane scope, selection, recovery and browse-summary
 * presentation.
 *
 * The pane's implicit host contract is formalized as ports at install time:
 * - syncFocusSummary(host, key) — required; projects the slot focus summary
 *   and returns the new active slot key (character-build: facet counts).
 * - texts — every notice/summary copy, defaults preserve character-build
 *   wording verbatim.
 * - classPrefix — DOM class namespace, default 'character-build'.
 * - candidateTitleSelector — tuning-restore focus target.
 * The host instance carries the picker state fields (initialized by
 * LoadoutPicker.initState) including the `_slotRovings` array that replaces
 * the former hardcoded armor/weapon/drug roving triple.
 */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.CF7 = root.CF7 || {};
        root.CF7.LoadoutPickerCandidatePane = api;
        root.LoadoutPickerCandidatePane = api;
    }
})(typeof window !== 'undefined' ? window : globalThis,
function() {
    'use strict';

    function text(value, fallback) {
        return String(value == null || value === '' ? fallback || '' : value);
    }
    function normalizeScope(value) {
        value = String(value || '');
        return value === 'backpack' ? 'backpack'
            : value === 'compatible' ? 'compatible' : '';
    }
    function closest(target, selector, root) {
        if (!target || typeof target.closest !== 'function') return null;
        var match = target.closest(selector);
        return match && (!root || root.contains(match)) ? match : null;
    }

    var DEFAULT_TEXTS = {
        scopeBackpackReading:'正在读取背包总览…',
        scopeCompatibleReading:'正在读取可用候选…',
        scopeChangeFailed:'候选范围切换未完成。',
        writePending:'正在更换装备，请稍候…',
        mutationReconcile:'还不确定操作是否完成；请先重新核对，不会重复改动装备。',
        interactionRestored:'交互已恢复。',
        focusBrowsePrefix:'浏览：',
        focusUnnamedCandidate:'未命名候选',
        focusBlockedSuffix:' · 不可装备 · 点击查看原因',
        focusOverviewSelected:'已选择 · 点击或拖到高亮栏位装备 / Space 取消',
        focusOverviewUnselected:'Enter 选择 · 可点击高亮栏位或拖拽装备',
        focusPinnedSelected:'已固定预览 · Enter 装备 / Space 取消',
        focusPinnedUnselected:'Enter 固定预览 · 双击直接装备',
        focusOverviewIdle:'背包总览 · 选中物品点高亮槽位或拖拽装备，也可点槽位筛选',
        focusCompatibleIdle:'单击预览 · 双击直接装备 · 可拖到高亮槽位',
        slotReading:'正在读取当前槽位的背包候选…',
        slotDeferredPending:'正在退出当前调制；完成后将打开目标槽位。',
        slotChangeFailed:'槽位切换未完成；当前选择与候选保持不变。',
        slotDeferCandidates:'已切换调制目标；返回候选后将读取当前槽位。',
        blockedFallback:'此候选当前不可装备。',
        blockedSuffix:' 当前装备保持不变。',
        selectionCleared:'候选预览已清除，当前装备保持不变。',
        snapshotBlockedFallback:'部分角色数据不可用；请检查候选阻断原因。',
        readyBackpack:'背包总览 · 拖到高亮槽位，或选槽位筛选',
        readyCompatible:'单击预览 · 双击或拖拽装备',
        emptyBackpack:'当前背包没有可显示的物品。',
        emptyCompatible:'当前背包没有可用于该槽位的候选。',
        recoveryPending:'装备状态已更新；正在刷新当前槽位与可用候选…',
        failureSnapshot:'装备状态刷新失败；可安全重试当前槽位，不会改动装备。',
        failureNotSent:'角色构筑连接不可用；可安全重试当前槽位，不会改动装备。',
        failureCandidates:'候选读取失败；可安全重试当前槽位，不会改动装备。',
        tuningAdjacent:'原候选已移动或不再可用，已转到相邻候选。',
        tuningReturned:'已返回调制后的同一候选。',
        tuningLost:'原候选已移动或不再可用，当前槽位已没有可恢复的候选。'
    };

    function install(prototype, ports) {
        if (!prototype) throw new Error('LoadoutPickerCandidatePane.install requires a view method target');
        ports = ports || {};
        if (typeof ports.syncFocusSummary !== 'function') {
            throw new Error('LoadoutPickerCandidatePane.install requires a syncFocusSummary port');
        }
        var syncFocusSummary = ports.syncFocusSummary;
        var classPrefix = typeof ports.classPrefix === 'string'
            && ports.classPrefix !== '' ? ports.classPrefix : 'character-build';
        var candidateTitleSelector = typeof ports.candidateTitleSelector === 'string'
            && ports.candidateTitleSelector !== ''
            ? ports.candidateTitleSelector : '#character-build-candidate-title';
        var slotSelector = '.' + classPrefix + '-slot';
        var slotCardSelector = '.' + classPrefix + '-slot-card';
        var candidateScrollSelector = '.' + classPrefix + '-candidate-scroll';
        var texts = {};
        for (var key in DEFAULT_TEXTS) {
            if (!Object.prototype.hasOwnProperty.call(DEFAULT_TEXTS, key)) continue;
            texts[key] = ports.texts && typeof ports.texts[key] === 'string'
                && ports.texts[key] !== '' ? ports.texts[key] : DEFAULT_TEXTS[key];
        }

        prototype._candidateScopePending = function() {
            return !!this._candidateState
                && this._candidateState.debugState().kind === 'loading';
        };

        prototype._syncCandidateScopeControl = function() {
            if (!this._candidateScopeGroup) return false;
            var locked = this._interactionState !== 'idle'
                || this._candidateScopePending();
            this._candidateScopeGroup.update({
                value:this._candidateScope,
                disabled:locked
            });
            var compatible = this._candidateScopeGroup.getButton('compatible');
            if (compatible) compatible.disabled = locked || !this._selectedSlotKey;
            return true;
        };

        prototype._changeCandidateScope = function(scope, force) {
            scope = normalizeScope(scope);
            if (!scope || (scope === 'compatible' && !this._selectedSlotKey)) return false;
            if (!force && scope === this._candidateScope
                    && !(scope === 'backpack' && this._selectedSlotKey)) return true;
            if (this._destroyed || this._interactionState !== 'idle'
                    || this._candidateScopePending()) return false;

            var scroll = this._candidateList.parentNode;
            var previousCandidateState = this._candidateState.debugState();
            var previous = {
                scope:this._candidateScope,
                selectedSlotKey:this._selectedSlotKey,
                requestKey:this._candidateRequestKey,
                selectedCandidateKey:this._selectedCandidateKey,
                activeCandidateKey:this._activeCandidateKey,
                candidateLoadFailed:this._candidateLoadFailed,
                candidateFailureCode:this._candidateFailureCode,
                candidateRecoveryPending:this._candidateRecoveryPending,
                kind:previousCandidateState.kind,
                candidates:this._candidateState.getCandidates(),
                scrollTop:scroll ? scroll.scrollTop : 0, search:this._candidateSearch ? this._candidateSearch.value : (this._candidateSearchQuery || '')
            };
            var previousCandidate = this._candidateByKey(previous.selectedCandidateKey);
            this._stickyNotice = null;
            this._candidateScope = scope;
            if (scope === 'backpack') {
                this._selectedSlotKey = '';
                this._syncSlotSelection();
            }
            if (scroll) scroll.scrollTop = 0;

            this._selectedCandidateKey = '';
            this._activeCandidateKey = '';
            if (this._resetCandidateSearch) this._resetCandidateSearch();
            this._candidateLoadFailed = false;
            this._candidateFailureCode = '';
            this._candidateRecoveryPending = false;
            this._syncCandidateSelection();
            this._onCandidateSelect(null, {
                slotKey:this._selectedSlotKey,
                requestKey:this._candidateRequestKey
            });
            this._candidateRequestKey = this._candidateFence + ':'
                + (scope === 'backpack' ? 'overview' : this._selectedSlotKey)
                + ':' + scope + ':' + (++this._candidateSequence);
            this._setCandidateState('loading', [], this._candidateRequestKey);
            this._showBrowsingNotice(scope === 'backpack'
                ? texts.scopeBackpackReading
                : texts.scopeCompatibleReading);
            var parts = scope === 'backpack'
                ? [] : this._selectedSlotKey.split(':');
            var selection = scope === 'backpack' ? {
                key:'backpack',
                kind:'backpack',
                id:'',
                requestKey:this._candidateRequestKey,
                candidateScope:scope
            } : {
                key:this._selectedSlotKey,
                kind:parts.shift(),
                id:parts.join(':'),
                requestKey:this._candidateRequestKey,
                candidateScope:scope
            };
            var result = this._onCandidateScopeChange(scope, selection);
            if (result === false || result == null) {
                this._candidateScope = previous.scope;
                this._selectedSlotKey = previous.selectedSlotKey;
                this._candidateRequestKey = previous.requestKey;
                this._selectedCandidateKey = previous.selectedCandidateKey;
                this._activeCandidateKey = previous.activeCandidateKey;
                this._candidateLoadFailed = previous.candidateLoadFailed;
                this._candidateFailureCode = previous.candidateFailureCode;
                this._candidateRecoveryPending = previous.candidateRecoveryPending;
                if (this._restoreCandidateSearch) this._restoreCandidateSearch(previous.search);
                this._setCandidateState(previous.kind, previous.candidates, previous.requestKey);
                if (scroll) scroll.scrollTop = previous.scrollTop;
                this._syncSlotSelection();
                if (previousCandidate) {
                    this._onCandidateSelect(previousCandidate, {
                        slotKey:previous.selectedSlotKey,
                        requestKey:previous.requestKey
                    });
                }
                this._syncCandidateScopeControl();
                this._showStatusNotice(
                    'error', texts.scopeChangeFailed);
                return false;
            }
            if (Array.isArray(result)) this.setCandidates(selection.requestKey, result);
            return true;
        };

        prototype.showBackpackOverview = function() {
            return this._changeCandidateScope('backpack', true);
        };

        prototype._setCandidateState = function(kind, candidates, requestKey) {
            if (this._candidateDrag) this._candidateDrag.cancel('candidate_render');
            var activeElement = this._document.activeElement;
            var restoreFocus = !!(activeElement && this._candidateList.contains(activeElement));
            this._candidateState.render(kind, candidates, requestKey);
            if (this._candidateSearchQuery && this._applyCandidateSearch) this._applyCandidateSearch(this._candidateSearchQuery);
            this._candidateRoving.refresh({preferredKey:this._activeCandidateKey, focus:restoreFocus});
            this._syncCandidateSelection();
            this._syncCandidateScopeControl();
            return true;
        };

        prototype._syncCandidateSelection = function() {
            this._actionView.syncCandidateSelection(this._selectedCandidateKey);
            if (typeof this._syncClickTargets === 'function') this._syncClickTargets();
            if (typeof this._syncCompareStrip === 'function') this._syncCompareStrip();
        };

        prototype._candidateByKey = function(key) {
            return this._selectedSlotKey || this._candidateScope === 'backpack'
                ? this._candidateState.getCandidate(key) : null;
        };

        prototype._syncSlotSelection = function() {
            var slots = this.root.querySelectorAll(slotSelector);
            for (var i = 0; i < slots.length; i++) {
                var selected = slots[i].getAttribute('data-roving-key') === this._selectedSlotKey;
                slots[i].setAttribute('aria-selected', selected ? 'true' : 'false');
                var card = slots[i].querySelector(slotCardSelector);
                if (card) {
                    card.classList.toggle('workbench-source-selected', selected);
                }
            }
            this._actionView.sync();
            if (typeof this._syncSlotFilterChip === 'function') this._syncSlotFilterChip();
            if (typeof this._syncCompareStrip === 'function') this._syncCompareStrip();
        };

        prototype.setInteractionState = function(state) {
            state = String(state || 'opening');
            if (state !== 'idle' && this._candidateDrag) {
                this._candidateDrag.cancel('interaction_locked');
            }
            var previous = this._interactionState;
            if (previous === 'idle' && state !== 'idle'
                    && this._tooltip && typeof this._tooltip.hide === 'function') {
                this._tooltip.hide();
            }
            var active = closest(this._document.activeElement, '[data-roving-key]', this.root);
            if (previous === 'idle' && state !== 'idle') {
                this._lockedFocusKey = active ? active.getAttribute('data-roving-key') : '';
            }
            this._interactionState = state;
            this._actionView.setState(state);
            this.root.setAttribute('aria-busy',
                state !== 'idle' && state !== 'flush_failed' ? 'true' : 'false');
            var slotRovings = this._slotRovings || [];
            for (var i = 0; i < slotRovings.length; i++) {
                slotRovings[i].refresh({preferredKey:this._activeSlotKey});
            }
            this._candidateRoving.refresh({preferredKey:this._activeCandidateKey});
            this._syncCandidateScopeControl();
            if (state === 'write_pending') {
                this._showStatusNotice(
                    'write',
                    texts.writePending);
            } else if (state === 'mutation_reconcile') {
                this._showStatusNotice(
                    'reconcile',
                    texts.mutationReconcile);
            } else if (state === 'idle' && previous !== 'idle') {
                var node = this._lockedFocusKey && this.root.querySelector(
                    '[data-roving-key="' + this._lockedFocusKey.replace(/"/g, '\\"') + '"]');
                this._lockedFocusKey = '';
                if (this._stickyNotice) {
                    this._showStatusNotice(this._stickyNotice.kind, this._stickyNotice.message);
                } else {
                    this._showBrowsingNotice(texts.interactionRestored);
                }
                if (node && !node.disabled) {
                    try { node.focus({preventScroll:true}); } catch (_) { node.focus(); }
                }
            }
            return true;
        };
        prototype._focusSlot = function(key) {
            this._activeSlotKey = syncFocusSummary(this, key);
            return true;
        };
        prototype._focusCandidate = function(key) {
            if (!key) return false;
            this._activeCandidateKey = String(key);
            var candidate = this._candidateByKey(this._activeCandidateKey);
            var overview = this._candidateScope === 'backpack'
                && !this._selectedSlotKey;
            this._candidateFocusSummary.textContent = candidate
                ? candidate.blocked === true
                    ? texts.focusBrowsePrefix + text(candidate.name, texts.focusUnnamedCandidate)
                        + texts.focusBlockedSuffix
                    : texts.focusBrowsePrefix + text(candidate.name, texts.focusUnnamedCandidate) + ' · '
                        + (overview
                            ? this._activeCandidateKey === this._selectedCandidateKey
                                ? texts.focusOverviewSelected
                                : texts.focusOverviewUnselected
                            : text(candidate.summary,
                                this._activeCandidateKey === this._selectedCandidateKey
                                    ? texts.focusPinnedSelected
                                    : texts.focusPinnedUnselected))
                : overview
                    ? texts.focusOverviewIdle
                    : texts.focusCompatibleIdle;
            return true;
        };
        prototype._selectSlot = function(key, forceRefresh) {
            if (!key) return false;
            var nextKey = String(key);
            var changed = this._selectedSlotKey !== nextKey;
            var previousCandidateState = this._candidateState.debugState();
            var previous = {
                candidateScope:this._candidateScope,
                selectedSlotKey:this._selectedSlotKey,
                selectedCandidateKey:this._selectedCandidateKey,
                activeCandidateKey:this._activeCandidateKey,
                candidateRequestKey:this._candidateRequestKey,
                candidateLoadFailed:this._candidateLoadFailed,
                candidateFailureCode:this._candidateFailureCode,
                candidateRecoveryPending:this._candidateRecoveryPending,
                candidateState:previousCandidateState.kind,
                candidates:this._candidateState.getCandidates(), search:this._candidateSearch ? this._candidateSearch.value : (this._candidateSearchQuery || '')
            };
            var previousCandidate = this._candidateByKey(previous.selectedCandidateKey);
            if (changed) this._stickyNotice = null;
            this._candidateScope = 'compatible';
            this._selectedSlotKey = nextKey;
            this._syncSlotSelection();
            if (changed || this._candidateLoadFailed || forceRefresh === true) {
                this.clearCandidateSelection();
                this._activeCandidateKey = '';
                if (this._resetCandidateSearch) this._resetCandidateSearch();
                this._candidateLoadFailed = false;
                this._candidateFailureCode = '';
                this._candidateRecoveryPending = false;
                this._candidateRequestKey = this._candidateFence + ':'
                    + this._selectedSlotKey + ':' + this._candidateScope
                    + ':' + (++this._candidateSequence);
                this._setCandidateState('loading', [], this._candidateRequestKey);
                this._showBrowsingNotice(texts.slotReading);
                var parts = this._selectedSlotKey.split(':');
                var selection = {
                    key:this._selectedSlotKey,
                    kind:parts.shift(),
                    id:parts.join(':'),
                    requestKey:this._candidateRequestKey,
                    candidateScope:this._candidateScope
                };
                var result = this._onSlotSelect(selection);
                var deferredSelection = result && result.deferSelection === true;
                var failedSelection = result && result.selectionFailed === true;
                if (result === false || result == null || deferredSelection
                        || failedSelection) {
                    this._candidateScope = previous.candidateScope;
                    this._selectedSlotKey = previous.selectedSlotKey;
                    this._selectedCandidateKey = previous.selectedCandidateKey;
                    this._activeCandidateKey = previous.activeCandidateKey;
                    this._candidateRequestKey = previous.candidateRequestKey;
                    this._candidateLoadFailed = previous.candidateLoadFailed;
                    this._candidateFailureCode = previous.candidateFailureCode;
                    this._candidateRecoveryPending = previous.candidateRecoveryPending;
                    if (this._restoreCandidateSearch) this._restoreCandidateSearch(previous.search);
                    this._setCandidateState(previous.candidateState, previous.candidates, previous.candidateRequestKey);
                    this._syncSlotSelection();
                    if (previousCandidate) {
                        this._onCandidateSelect(previousCandidate, {
                            slotKey:previous.selectedSlotKey,
                            requestKey:previous.candidateRequestKey
                        });
                    }
                    this._showStatusNotice(
                        deferredSelection ? 'pending' : 'error',
                        deferredSelection ? texts.slotDeferredPending
                            : failedSelection && result.error === 'not_sent'
                                ? texts.failureNotSent : texts.slotChangeFailed);
                    return deferredSelection;
                }
                if (result && result.deferCandidates === true) {
                    this._candidateLoadFailed = true;
                    this._showBrowsingNotice(
                        texts.slotDeferCandidates);
                }
                if (Array.isArray(result)) this.setCandidates(selection.requestKey, result);
            }
            return true;
        };
        prototype._retryCandidates = function(requestKey) {
            if (this._destroyed || !this._candidateLoadFailed
                    || requestKey !== this._candidateRequestKey
                    || this._candidateState.debugState().kind !== 'error') return false;
            return this._selectedSlotKey
                ? this._selectSlot(this._selectedSlotKey)
                : this._candidateScope === 'backpack'
                    ? this.showBackpackOverview() : false;
        };
        prototype._explainBlockedCandidate = function(candidate, context) {
            // 唯一出口是底部状态栏（aria-live）；摘要行与悬浮说明不再复读同一句。
            var reason = text(context && context.reason || candidate && (
                candidate.blockedReason || candidate.reason || candidate.summary
            ), texts.blockedFallback);
            this._showStatusNotice('blocked', reason + texts.blockedSuffix);
            return true;
        };
        prototype._selectCandidate = function(key) {
            if (!key || this._interactionState !== 'idle') return false;
            var candidate = this._candidateByKey(key);
            if (!candidate || candidate.blocked === true
                    && candidate.tunable !== true
                    && candidate.discardable !== true) return false;
            this._stickyNotice = null;
            this._selectedCandidateKey = String(key);
            this._syncCandidateSelection();
            this._onCandidateSelect(candidate, {
                slotKey:this._selectedSlotKey,
                requestKey:this._candidateRequestKey
            });
            return true;
        };
        prototype.clearCandidateSelection = function() {
            if (!this._selectedCandidateKey) return false;
            this._selectedCandidateKey = '';
            this._syncCandidateSelection();
            this._onCandidateSelect(null, {
                slotKey:this._selectedSlotKey,
                requestKey:this._candidateRequestKey
            });
            this._showBrowsingNotice(texts.selectionCleared);
            return true;
        };

        prototype.setCandidates = function(requestKey, candidates) {
            if (this._destroyed || !requestKey || requestKey !== this._candidateRequestKey
                    || (!this._selectedSlotKey
                        && this._candidateScope !== 'backpack')) return false;
            candidates = Array.isArray(candidates) ? candidates.slice() : [];
            this._candidateLoadFailed = false;
            this._candidateFailureCode = '';
            this._candidateRecoveryPending = false;
            this._selectedCandidateKey = '';
            this._activeCandidateKey = '';
            this._setCandidateState(candidates.length ? 'ready' : 'empty',
                candidates, requestKey);
            if (this._snapshot && this._snapshot.blocked) {
                this._notice.textContent = text(
                    this._snapshot.blockedReason, texts.snapshotBlockedFallback);
                this._notice.setAttribute('data-notice-kind', 'blocked');
            } else {
                this._showBrowsingNotice(candidates.length
                    ? this._candidateScope === 'backpack'
                        ? texts.readyBackpack
                        : texts.readyCompatible
                    : this._candidateScope === 'backpack'
                        ? texts.emptyBackpack
                        : texts.emptyCompatible);
            }
            return true;
        };
        prototype.beginCandidateRecovery = function(requestKey) {
            if (this._destroyed || !requestKey || requestKey !== this._candidateRequestKey
                    || (!this._selectedSlotKey
                        && this._candidateScope !== 'backpack')) return false;
            this._candidateLoadFailed = false;
            this._candidateFailureCode = 'stale_state';
            this._candidateRecoveryPending = true;
            this._setCandidateState('loading', [], requestKey);
            this._showStatusNotice(
                'pending', texts.recoveryPending);
            return true;
        };
        prototype.setCandidateFailure = function(requestKey, error) {
            if (this._destroyed || !requestKey || requestKey !== this._candidateRequestKey
                    || (!this._selectedSlotKey
                        && this._candidateScope !== 'backpack')) return false;
            this._candidateLoadFailed = true;
            this._candidateFailureCode = text(error, 'candidate_read_failed');
            this._candidateRecoveryPending = false;
            this._setCandidateState('error', [], requestKey);
            this._showStatusNotice('error', this._candidateFailureCode === 'snapshot_refresh_failed'
                ? texts.failureSnapshot
                : this._candidateFailureCode === 'not_sent'
                    ? texts.failureNotSent
                : texts.failureCandidates);
            return true;
        };
        prototype.restoreSlot = function(key, forceRefresh) {
            if (this._destroyed || !key) return false;
            var node = this.root.querySelector('[data-roving-key="' + String(key).replace(/"/g, '\\"') + '"]');
            if (!node) return false;
            this._activeSlotKey = String(key);
            this._candidateList.parentNode.scrollTop = 0;
            if (!this._selectSlot(this._activeSlotKey, forceRefresh === true)) return false;
            try { node.focus({preventScroll:true}); } catch (_) { node.focus(); }
            return true;
        };
        prototype.getCandidates = function() {
            return this._candidateState.getCandidates();
        };
        prototype.restoreCandidateTuning = function(plan, state) {
            if (this._destroyed || !plan || !state) return false;
            if (state.slotKey) {
                if (!this.restoreSlot(state.slotKey)) return false;
            } else if (state.target && state.target.kind === 'backpack') {
                // The exact overview request survives behind tuning; do not
                // start another read or invent a wearing slot on return.
                if (this._selectedSlotKey || this._candidateScope !== 'backpack'
                        || this._candidateRequestKey !== state.requestKey) return false;
            } else return false;
            var scroll = this.root.querySelector(candidateScrollSelector);
            if (scroll) scroll.scrollTop = Number(state.scrollTop) || 0;
            var candidate = plan.candidate;
            if (candidate) {
                this._activeCandidateKey = String(candidate.key || '');
                if (!this._selectCandidate(this._activeCandidateKey)) return false;
                this._candidateRoving.refresh({preferredKey:this._activeCandidateKey});
                this._candidateState.focusCandidate(this._activeCandidateKey, scroll);
                if (plan.kind === 'adjacent') this._showStatusNotice(
                    'changed', texts.tuningAdjacent);
                else this._showBrowsingNotice(texts.tuningReturned);
            } else {
                var heading = this.root.querySelector(candidateTitleSelector);
                if (heading) {
                    heading.setAttribute('tabindex', '-1');
                    try { heading.focus({preventScroll:true}); } catch (_) { heading.focus(); }
                }
                this._showStatusNotice(
                    'changed', texts.tuningLost);
            }
            return true;
        };
        return prototype;
    }

    return {install:install, normalizeScope:normalizeScope};
});
