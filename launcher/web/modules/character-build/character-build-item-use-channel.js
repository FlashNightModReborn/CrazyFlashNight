/** Character-build integration for explicit backpack use and RewardInbox entry. */
(function(root, factory) {
    'use strict';
    var cooldown = typeof module !== 'undefined' && module.exports
        ? require('./character-build-cooldown-channel.js')
        : root && root.CharacterBuildCooldownChannel;
    var choices = typeof module !== 'undefined' && module.exports
        ? require('./character-build-choice-rewards.js') : root && root.CharacterBuildChoiceRewards;
    var reveal = typeof module !== 'undefined' && module.exports
        ? require('./character-build-item-use-reveal.js') : root && root.CharacterBuildItemUseReveal;
    var eligibility = typeof module !== 'undefined' && module.exports
        ? require('./character-build-candidate-eligibility.js') : root && root.CharacterBuildCandidateEligibility;
    var api = factory(cooldown, choices, reveal, eligibility);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.CharacterBuildItemUseChannel = api;
})(typeof window !== 'undefined' ? window : globalThis, function(Cooldown, Choices, Reveal, Eligibility) {
    'use strict';

    function finiteWhole(value) {
        value = Number(value);
        return isFinite(value) && value >= 0 && Math.floor(value) === value
            ? value : null;
    }
    function resultMessage(response, receipt, pending, details) {
        response = response || {};
        receipt = receipt || {};
        if (pending && pending.recovered) return '上次暂存操作已确认，正在刷新背包和领取记录。';
        pending = pending || {};
        var candidate = pending.candidate || {};
        var itemName = String(candidate.name || '').trim();
        var subject = itemName ? '「' + itemName + '」' : '所选物品';
        if (receipt.kind === 'choiceOpen') return '配给候选已保留，请选择一套；稍后也可从“自选礼包”继续。';
        if (receipt.kind === 'choiceSelect') {
            // 内联结果（简单结果不开揭晓页）：消息本身携带授予内容。
            return Reveal && typeof Reveal.formatGrantMessage === 'function' && Reveal.formatGrantMessage(details)
                || '配给已领取：技能直接授予，主动技能请在技能页装备；物品优先入包，溢出部分留在暂存。';
        }
        if (pending.command === 'open' || pending.command === 'openMany') {
            var summary = response.inboxSummary || receipt.inboxSummary || {};
            var inboxRemaining = finiteWhole(summary.remainingCount);
            var opened = finiteWhole(response.consumed != null
                ? response.consumed : receipt.consumed);
            return '已打开'                + (pending.command === 'openMany' && opened !== null
                    ? opened + ' 个' : '') + subject + '；物资优先入包，溢出部分留在暂存'
                + (inboxRemaining !== null ? '（当前 ' + inboxRemaining + ' 件）' : '') + '。';
        }
        var lane = finiteWhole(response.selectedLane != null
            ? response.selectedLane : receipt.selectedLane);
        var remaining = finiteWhole(response.remaining != null
            ? response.remaining : receipt.remaining);
        return '已服用' + subject
            + (lane !== null ? '；通道 ' + String(lane + 1) + ' 进入冷却' : '')
            + (remaining !== null ? '（背包剩余 ' + remaining + '）' : '') + '。';
    }
    function resumeSelection(candidate, view) {
        var raw = candidate && candidate.raw || {};
        var action = candidate && candidate.useAction || raw.useAction || {};
        var source = raw.useAction && raw.useAction.source || {};
        var item = raw.item || candidate && candidate.presentation || {};
        var physicalSlot = finiteWhole(raw.physicalSlot != null
            ? raw.physicalSlot : candidate && candidate.physicalSlot);
        var itemName = String(source.itemName || item.name || '').trim();
        if (String(action.command || '') !== 'consume'
                || physicalSlot === null || !itemName) return null;
        return {
            physicalSlot:physicalSlot,
            itemName:itemName,
            focusMode:view && typeof view.captureItemUseFocus === 'function'
                ? view.captureItemUseFocus() : '',
            requestKey:''
        };
    }
    function install(controller) {
        if (!controller) throw new Error('CharacterBuildItemUseChannel requires a controller');
        Choices.install(controller);
        if (Reveal && typeof Reveal.install === 'function') Reveal.install(controller);

        controller._itemUseStateChanged = function(_, reason) {
            this._choiceRewardsStateChanged(this._itemUse.debugState().state);
            this._stateChanged(this._session.getState(),
                'item_use_' + String(reason || 'state'),
                this._session.debugState());
        };
        controller._itemUseInboxChanged = function(inbox) {
            this._rewardAuthority = inbox && inbox.authority || null;
            if (this._view) this._view.setInboxSummary(inbox && inbox.summary);
        };
        controller._itemUseCooldownChanged = function(lanes) {
            var previousReady = Cooldown.readyCount(this._itemUseCooldownLanes);
            if (!Cooldown.render(this, lanes)) return false;
            if (previousReady === 0
                    && Cooldown.readyCount(this._itemUseCooldownLanes) > 0) {
                this._refreshItemUseCandidatesForReadyLane();
            }
            return true;
        };
        controller._refreshItemUseCandidatesForReadyLane = function() {
            if (!this._view || !this._session || !this._itemUse
                    || this._session.getState() !== 'idle'
                    || this._itemUse.debugState().state !== 'idle') return false;
            var viewState = this._view.debugState
                ? this._view.debugState() : null;
            if (!viewState || viewState.candidateScope !== 'backpack'
                    || viewState.selectedSlotKey) return false;
            var candidates = this._view.getCandidates
                ? this._view.getCandidates() : [];
            var needsRefresh = false;
            for (var index = 0; index < candidates.length; index++) {
                if (Cooldown.blockedByFullCooldown(candidates[index])) {
                    needsRefresh = true;
                    break;
                }
            }
            if (!needsRefresh) return false;
            var resume = Cooldown.blockedByFullCooldown(this._selectedCandidate)
                ? resumeSelection(this._selectedCandidate, this._view) : null;
            this._itemUseResumeSelection = resume;
            this._candidateCache = null;
            var refreshed = !!(this._view.showBackpackOverview
                && this._view.showBackpackOverview());
            if (!refreshed) this._itemUseResumeSelection = null;
            return refreshed;
        };
        controller._itemUseCooldownFromSnapshot = function(snapshot) {
            return Cooldown.fromSnapshot(this, snapshot);
        };
        controller._noteItemUseCooldownLane = function(lane) {
            return Cooldown.note(this, lane);
        };
        controller._startItemUseCooldownPolling = function() {
            return Cooldown.start(this);
        };
        controller._stopItemUseCooldownPolling = function() {
            return Cooldown.stop(this);
        };
        controller._bindItemUse = function() {
            var generation = this._session.getSessionGeneration();
            if (!this._panelInstanceId || !generation) return false;
            var key = this._panelInstanceId + ':' + String(generation);
            var fresh = key !== this._itemUseBindKey;
            if (!this._itemUse.bind(this._panelInstanceId, generation)) return false;
            this._itemUseBindKey = key;
            if (this._view) this._view.setItemUseState(
                this._itemUse.debugState().state);
            if (fresh) {
                this._itemUse.refreshInbox();
                this._refreshChoiceRewards();
                this._startItemUseCooldownPolling();
            }
            return true;
        };
        controller._useCandidate = function(candidate) {
            if (!candidate || this._session.getState() !== 'idle') return false;
            var resume = resumeSelection(candidate, this._view);
            this._itemUseResumeSelection = resume;
            var callId = this._itemUse.invoke(candidate);
            if (!callId) this._itemUseResumeSelection = null;
            return !!callId;
        };
        controller._openRewardInbox = function() {
            var self = this;
            var inbox = this._itemUse.inbox();
            if (inbox && inbox.summary && inbox.summary.recoveryRequired === true) {
                return !!this._itemUse.openLegacyInbox(function(_, accepted) {
                    var current = self._itemUse.inbox();
                    if (accepted && current.authority && self._ports.requestClose) {
                        self._rewardAuthority = current.authority;
                        self._ports.requestClose('navigate_reward_inbox');
                    } else if (self._ports.toast) self._ports.toast('上次领取尚待恢复，请重试。');
                });
            }
            if (this._ports.openStorageSource) {
                return !!this._ports.openStorageSource('stash');
            }
            if (this._ports.toast) this._ports.toast('暂存入口尚未就绪，请重试。');
            return false;
        };
        controller._itemUseSettled = function(response, committed, pending) {
            var self = this;
            if (pending && pending.recovered) {
                this._candidateCache = null;
                this._refreshChoiceRewards();
                this._session.refreshSnapshot(function(snapshot, accepted) {
                    if (accepted && self._view) self._applySnapshot(snapshot.payload, false);
                });
                if (this._ports.toast) this._ports.toast(committed ? resultMessage(null, null, pending)
                    : '上次暂存操作未保存，可重新操作。');
                return;
            }
            if (!committed) {
                this._itemUseResumeSelection = null;
                // A definitive rejection may have compensated a full-save candidate,
                // replacing inventory refs and advancing the live loadout revision.
                // Refresh authority before another equip/close; never replay item use.
                this._candidateCache = null;
                var failMsg = Eligibility && typeof Eligibility.itemUseErrorCopy === 'function'
                    ? Eligibility.itemUseErrorCopy(response && response.error)
                    : '物品使用失败，请重试。';
                this._session.refreshSnapshot(function(snapshot, accepted) {
                    if (accepted && self._view) self._applySnapshot(snapshot.payload, false);
                    if (self._view && self._view.showActionNotice) self._view.showActionNotice('error', failMsg);
                });
                if (this._view && this._view.showActionNotice) this._view.showActionNotice('error', failMsg);
                if (this._ports.toast) this._ports.toast(failMsg, 'error');
                return;
            }
            var receipt = response && response.receipt || response || {};
            var inbox = this._itemUse && typeof this._itemUse.inbox === 'function'
                ? this._itemUse.inbox() : null;
            var revealResult = Reveal && typeof Reveal.fromSettlement === 'function'
                ? Reveal.fromSettlement(this._choiceRewards && this._choiceRewards.snapshot,
                    receipt, pending,
                    response && response.inboxSummary || inbox && inbox.summary || null)
                : null;
            if (receipt.kind === 'choiceOpen') {
                if (this._choiceRewards) this._choiceRewards.grantedNote = '';
                this._refreshChoiceRewards(receipt.offerId);
            }
            if (receipt.kind === 'choiceSelect') {
                this._refreshChoiceRewards(null, true);
                // 配给是玩家在卡片上看着选的（完全知情）：commit 即收敛回来源上下文，
                // 授予内容走内联状态条/toast，无待关闭层。
                if (this._choiceRewards && this._choiceRewards.page
                        && this._choiceRewards.page.isActive()) {
                    this._choiceRewards.page.close('claimed');
                }
            }
            if (!pending || pending.command !== 'consume') {
                this._itemUseResumeSelection = null;
            }
            var selectedLane = finiteWhole(response && response.selectedLane != null
                ? response.selectedLane : receipt.selectedLane);
            if (pending && pending.command === 'consume' && selectedLane !== null) {
                this._noteItemUseCooldownLane(selectedLane);
                this._startItemUseCooldownPolling();
            }
            if (response && response.inboxSummary) {
                this._itemUseInboxChanged({
                    summary:response.inboxSummary,
                    authority:response.rewardAuthority || this._rewardAuthority
                });
            }
            if (response && response.rewardAuthority) {
                this._rewardAuthority = response.rewardAuthority;
            }
            this._candidateCache = null;
            // 内容物揭晓受协议冻结面阻塞，且知情结果本就不需要独立页：
            // 全部结算走内联消息（状态条/toast/配给页 grantedNote），无待关闭层。
            // 揭晓层渲染器休眠待协议扩展（character-build-item-use-reveal.js 头部）。
            if (receipt.kind === 'choiceSelect' && this._choiceRewards) {
                this._choiceRewards.grantedNote = resultMessage(response, receipt, pending, revealResult);
            }
            var refreshCallId = this._session.refreshSnapshot(function(snapshot, accepted) {
                if (accepted && self._view) self._applySnapshot(snapshot.payload, false);
                else self._itemUseResumeSelection = null;
                var message = resultMessage(response, receipt, pending, revealResult);
                if (self._view && self._view.showItemUseResult) {
                    self._view.showItemUseResult(message);
                }
                if (self._ports.toast) {
                    self._ports.toast(message);
                }
            });
            if (!refreshCallId) {
                this._itemUseResumeSelection = null;
                var fallbackMessage = resultMessage(response, receipt, pending, revealResult);
                if (this._view && this._view.showItemUseResult) {
                    this._view.showItemUseResult(fallbackMessage);
                }
                if (this._ports.toast) {
                    this._ports.toast(fallbackMessage
                        + ' 背包将在下次同步时刷新。');
                }
            }
        };
        return controller;
    }

    return {install:install, resultMessage:resultMessage};
});
