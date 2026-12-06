/**
 * Loadout picker CTA/unequip presentation and keyboard activation.
 *
 * This leaf owns no authority or transport state. It projects the session
 * state supplied by the view and delegates every action to injected
 * callbacks. Commit/tune verbs and overlay copy are ports; the defaults
 * preserve the character-build wording verbatim, and the tuning capability
 * policy stays exported for the character-build tuning chain.
 */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.CF7 = root.CF7 || {};
        root.CF7.LoadoutPickerActionView = api;
        root.LoadoutPickerActionView = api;
    }
})(typeof window !== 'undefined' ? window : globalThis, function() {
    'use strict';

    function closest(target, selector, boundary) {
        if (!target || typeof target.closest !== 'function') return null;
        var result = target.closest(selector);
        return result && boundary.contains(result) ? result : null;
    }
    function tuningCapability(item) {
        var level = Number(item && item.enhancementLevel);
        if (!item) return {available:false, code:'empty', reason:'当前槽位没有可调制装备'};
        if (item.itemKind !== 'equipment') return {
            available:false, code:'not_equipment',
            reason:item.itemKind === 'stack' && item.use === '手雷'
                ? '数量型手雷不能调制' : '该物品不属于可调制装备'
        };
        if (item.majorType !== '武器' && item.majorType !== '防具') return {
            available:false, code:'unsupported_type', reason:'仅武器与防具可以调制'
        };
        if (!isFinite(level) || Math.floor(level) !== level || level < 1) return {
            available:false, code:'invalid_level', reason:'该装备缺少有效的强化等级'
        };
        return {available:true, code:'available', reason:''};
    }

    function candidateTuningBlockReason(candidate) {
        var raw = candidate && candidate.raw || {};
        // Wearing eligibility never grants a tuning write. Each operation still
        // requires the authoritative preview/token/commit decision.
        if (raw.blockedReason === 'level_locked' || raw.blockedReason === 'incompatible_item'
                || candidate && candidate.blocked !== true && raw.disabled !== true) return '';
        var reason = String(raw.blockedReason || candidate && candidate.blockedReason || '');
        return reason && !/^[a-z0-9_]+$/i.test(reason)
            ? reason : '该候选当前不可用，不能调制';
    }

    var DEFAULT_TEXTS = {
        commitReconcile:'确认', commitNoSlot:'先选栏位', commitDrug:'装入', commitEquip:'装备',
        commitReconcileAria:'重新确认结果', commitNoSlotAria:'先选择目标栏位',
        commitDrugAria:'装入所选药剂', commitEquipAria:'装备所选候选',
        tuneAvailable:'调制', tuneCandidate:'调制候选', tuneUnavailable:'不可调制',
        tuneAriaCurrent:'调制当前装备', tuneAriaCandidatePrefix:'调制所选候选：',
        tuneNoCandidateReason:'所选候选不能调制', tuneGenericReason:'该物品不能调制', tuneBlockedReason:'当前装备状态不可用',
        discard:'丢弃', discardReconcile:'重新确认', discardPending:'正在丢弃…', discardReconciling:'正在核对…',
        discardAriaPrefix:'丢弃所选物品：', discardReconcileAria:'重新确认上次丢弃结果',
        overlayPreviewPrefix:'预览 · ', overlaySelectedPrefix:'已选 · ', overlayNameFallback:'候选', unnamedCandidate:'未命名候选'
    };

    function ActionView(options) {
        options = options || {};
        this._root = options.root; this._candidateList = options.candidateList;
        this._commitButton = this._root.querySelector('[data-build-action="commit"]');
        this._tuneButton = this._root.querySelector('[data-build-action="tune"]');
        this._discardButton = this._root.querySelector('[data-build-action="discard"]');
        this._unequipButton = this._root.querySelector('[data-build-action="unequip"]');
        this._overlayCopy = options.overlayCopy;
        this._getCandidate = options.getCandidate; this._getCandidateKey = options.getCandidateKey;
        this._getSlotKey = options.getSlotKey; this._selectCandidate = options.selectCandidate;
        this._clearCandidateSelection = options.clearCandidateSelection;
        this._onCommit = options.onCommit; this._onTune = options.onTune;
        this._onDiscard = typeof options.onDiscard === 'function' ? options.onDiscard : null;
        this._onUnequip = options.onUnequip; this._onReconcile = options.onReconcile;
        this._resolveSmartSlot = typeof options.resolveSmartSlot === 'function' ? options.resolveSmartSlot : null;
        this._onSmartCommit = typeof options.onSmartCommit === 'function' ? options.onSmartCommit : null;
        this._drugSlotKeyPrefix = typeof options.drugSlotKeyPrefix === 'string' && options.drugSlotKeyPrefix !== '' ? options.drugSlotKeyPrefix : 'drug:';
        this._texts = {};
        for (var key in DEFAULT_TEXTS) {
            if (!Object.prototype.hasOwnProperty.call(DEFAULT_TEXTS, key)) continue;
            this._texts[key] = options.texts && typeof options.texts[key] === 'string' && options.texts[key] !== '' ? options.texts[key] : DEFAULT_TEXTS[key];
        }
        this._state = 'opening'; this._discardState = 'idle';
        this._onClick = this._handleClick.bind(this); this._onKeyDown = this._handleKeyDown.bind(this);
        this._root.addEventListener('click', this._onClick); this._root.addEventListener('keydown', this._onKeyDown);
    }
    ActionView.prototype._handleClick = function(event) {
        var button = closest(event.target, '[data-build-action]', this._root);
        if (!button || button.disabled) return;
        var action = button.getAttribute('data-build-action');
        if (action === 'commit') {
            if (this._state === 'mutation_reconcile') this._onReconcile();
            else this._tryCommit(this._getCandidate());
        } else if (action === 'tune') this._onTune();
        else if (action === 'discard' && this._onDiscard) this._onDiscard(this._getCandidate());
        else if (action === 'unequip') this._onUnequip();
    };
    ActionView.prototype._tryCommit = function(candidate) {
        if (this._state !== 'idle' || !candidate || candidate.blocked === true
                || this._commitButton.disabled) return false;
        if (!this._getSlotKey() && this._resolveSmartSlot && this._onSmartCommit) {
            var smart = this._resolveSmartSlot(candidate);
            if (!smart || !smart.key) return false;
            this._onSmartCommit(smart.key, candidate);
            return true;
        }
        this._onCommit(candidate); return true;
    };
    ActionView.prototype.commitCandidate = function(candidate) { return this._tryCommit(candidate); };
    ActionView.prototype._handleKeyDown = function(event) {
        var candidate = closest(event.target, '[data-candidate-key]', this._candidateList);
        if (!candidate || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        var key = candidate.getAttribute('data-candidate-key'), selected = key === this._getCandidateKey();
        var value = this._getCandidate(key);
        if (event.key === 'Enter' && !event.repeat && selected) this._tryCommit(value);
        else if (event.key === ' ' && selected) this._clearCandidateSelection();
        else this._selectCandidate(key);
    };
    ActionView.prototype.sync = function() {
        var texts = this._texts, candidate = this._getCandidate(), slotKey = this._getSlotKey();
        var slot = slotKey && this._root.querySelector('[data-roving-key="' + String(slotKey).replace(/"/g, '\\"') + '"]');
        var reconcile = this._state === 'mutation_reconcile';
        var drug = String(slotKey).indexOf(this._drugSlotKeyPrefix) === 0;
        var smart = !reconcile && !slotKey && candidate && candidate.blocked !== true
            && this._resolveSmartSlot ? this._resolveSmartSlot(candidate) : null;
        this._commitButton.textContent = reconcile ? texts.commitReconcile
            : smart ? (smart.isDrug ? '装入【' : '装备到【') + smart.label + '】'
            : !slotKey ? texts.commitNoSlot : drug ? texts.commitDrug : texts.commitEquip;
        this._commitButton.setAttribute('aria-label', reconcile ? texts.commitReconcileAria
            : smart ? (smart.isDrug ? '装入' : '装备到') + smart.label
            : !slotKey ? texts.commitNoSlotAria : drug ? texts.commitDrugAria : texts.commitEquipAria);
        this._commitButton.disabled = reconcile ? false
            : this._state !== 'idle' || (!slotKey && !smart) || !candidate || candidate.blocked === true;
        if (this._tuneButton) {
            var occupiedEquipment = !!slot && slot.getAttribute('data-empty') !== 'true'
                && slot.getAttribute('data-slot-kind') !== 'drug';
            var candidateSelected = !!candidate;
            var tunable = candidateSelected
                ? candidate.tunable === true
                : occupiedEquipment && slot.getAttribute('data-tunable') === 'true'
                && slot.getAttribute('data-blocked') !== 'true';
            var tuningReason = candidateSelected
                ? candidate.tuningReason || texts.tuneNoCandidateReason
                : slot && slot.getAttribute('data-tuning-reason')
                || (slot && slot.getAttribute('data-blocked') === 'true'
                    ? texts.tuneBlockedReason : texts.tuneGenericReason);
            this._tuneButton.hidden = !candidateSelected && !occupiedEquipment;
            this._tuneButton.textContent = tunable
                ? candidateSelected ? texts.tuneCandidate : texts.tuneAvailable
                : texts.tuneUnavailable;
            this._tuneButton.disabled = this._state !== 'idle' || !tunable;
            this._tuneButton.setAttribute('aria-disabled', this._tuneButton.disabled ? 'true' : 'false');
            this._tuneButton.setAttribute('aria-label', tunable
                ? candidateSelected
                    ? texts.tuneAriaCandidatePrefix + String(candidate.name || texts.unnamedCandidate)
                    : texts.tuneAriaCurrent
                : tuningReason);
            if (tunable) this._tuneButton.removeAttribute('title');
            else this._tuneButton.setAttribute('title', tuningReason);
        }
        if (this._discardButton) {
            var dRec = this._discardState === 'needs_reconcile';
            var dBusy = this._discardState === 'write_pending' || this._discardState === 'reconcile_pending';
            var dOk = !!this._onDiscard && !!candidate && candidate.discardable === true;
            this._discardButton.hidden = !this._onDiscard || (!dRec && !dBusy && !dOk);
            this._discardButton.textContent = dRec ? texts.discardReconcile
                : this._discardState === 'write_pending' ? texts.discardPending
                : this._discardState === 'reconcile_pending' ? texts.discardReconciling : texts.discard;
            this._discardButton.disabled = dRec ? false : this._state !== 'idle' || dBusy || !dOk;
            this._discardButton.setAttribute('aria-disabled', this._discardButton.disabled ? 'true' : 'false');
            this._discardButton.setAttribute('aria-label', dRec ? texts.discardReconcileAria
                : dOk ? texts.discardAriaPrefix + String(candidate.name || texts.unnamedCandidate) : texts.discard);
        }
        this._unequipButton.disabled = this._state !== 'idle'
            || !slot || slot.getAttribute('data-empty') === 'true';
        var slotId = slot ? String(slot.getAttribute('data-slot-id') || '') : '';
        var fullBlocked = !this._unequipButton.disabled
            && this._root.getAttribute('data-backpack-full') === 'true'
            && !drug && slotId !== '手雷';
        if (fullBlocked) {
            this._unequipButton.setAttribute('data-capacity-blocked', 'true');
            this._unequipButton.setAttribute('title', '背包已满（50/50），无法卸下；请先整理背包');
        } else {
            this._unequipButton.removeAttribute('data-capacity-blocked');
            this._unequipButton.removeAttribute('title');
        }
    };
    ActionView.prototype.syncCandidateSelection = function(key) {
        var buttons = this._candidateList.querySelectorAll('[data-candidate-key]');
        for (var i = 0; i < buttons.length; i++) {
            var selected = buttons[i].getAttribute('data-candidate-key') === key;
            buttons[i].setAttribute('aria-selected', selected ? 'true' : 'false');
            buttons[i].classList.toggle('workbench-source-selected', selected);
        }
        this.sync();
        var candidate = this._getCandidate(key);
        var showPreviewOverlay = !!candidate && candidate.blocked !== true;
        this._overlayCopy.parentNode.hidden = !showPreviewOverlay;
        this._overlayCopy.textContent = showPreviewOverlay
            ? (this._getSlotKey() ? this._texts.overlayPreviewPrefix : this._texts.overlaySelectedPrefix)
                + String(candidate.name || this._texts.overlayNameFallback) : '';
        return candidate;
    };
    ActionView.prototype.setDiscardState = function(state) {
        this._discardState = String(state || 'idle');
        this.sync();
    };
    ActionView.prototype.setState = function(state) {
        this._state = String(state || 'opening');
        this._root.setAttribute('data-interaction-state', this._state);
        var nodes = this._root.querySelectorAll('[data-roving-key]');
        for (var i = 0; i < nodes.length; i++) {
            var disabled = this._state !== 'idle';
            if ('disabled' in nodes[i]) nodes[i].disabled = disabled;
            else if (disabled) nodes[i].setAttribute('inert', ''); else nodes[i].removeAttribute('inert');
            nodes[i].setAttribute('aria-disabled', disabled
                || nodes[i].getAttribute('data-blocked') === 'true' ? 'true' : 'false');
        }
        this.sync();
    };
    ActionView.prototype.destroy = function() {
        this._root.removeEventListener('click', this._onClick);
        this._root.removeEventListener('keydown', this._onKeyDown);
    };
    return {ActionView:ActionView, tuningCapability:tuningCapability,
        candidateTuningBlockReason:candidateTuningBlockReason};
});
