/* 佣兵装备动作条。沿用共享选择器的交付准入，仅同步各槽位的文案与可用性。
 * 此处不发命令，也不持有候选或背包数据。 */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.CF7 = root.CF7 || {};
        root.CF7.MercLoadoutActions = api;
        root.MercLoadoutActions = api;
    }
})(typeof window !== 'undefined' ? window : globalThis, function() {
    'use strict';
    var CORRUPT_REASON = '装备数据异常，已暂停修改；请保留存档并反馈';
    var NO_CUSTODY_REASON = '该槽位没有托管装备，无可取回';
    var NO_PRESET_REASON = '该槽位没有自带预设装备，无需屏蔽';
    var CUSTODY_SUPPRESS_REASON = '请先取回该槽托管装备，再屏蔽预设装备';

    function canToggle(state, slotInfo) {
        return state === 'suppressed' || (state === 'preset' && !!(slotInfo && slotInfo.preset));
    }

    function sync(view, commitEquip) {
        var commitBtn = view.root.querySelector('[data-build-action="commit"]');
        var unequipBtn = view.root.querySelector('[data-build-action="unequip"]');
        var suppressBtn = view.root.querySelector('[data-merc-action="suppress"]');
        if (!commitBtn || !unequipBtn) return;
        var slotKey = view._selectedSlotKey;
        var slotId = slotKey ? String(slotKey).split(':')[1] : '';
        var slotInfo = slotId && view._loadoutSlots ? view._loadoutSlots[String(slotId)] : null;
        var state = slotId ? view._slotStateOf(slotId) : '';
        if (!slotKey || !state) {
            unequipBtn.disabled = true;
            commitBtn.removeAttribute('title');
            commitBtn.removeAttribute('data-blocked-reason');
            if (suppressBtn) {
                suppressBtn.disabled = true;
                suppressBtn.textContent = '屏蔽预设';
                suppressBtn.setAttribute('data-suppress-mode', 'suppress');
                suppressBtn.setAttribute('aria-label', '先选择槽位再屏蔽或恢复自带装备');
                suppressBtn.removeAttribute('title');
                suppressBtn.removeAttribute('data-blocked-reason');
            }
            // 装备锁定：沿用共享 sync 的禁用与灰石牌样式，只把无选中槽时降级的
            // 「先选择槽位」钉回主动词，避免文案变化顶坏排版。
            var lockedMerc = view._merc;
            if (lockedMerc && lockedMerc.loadout && lockedMerc.loadout.equipLocked) {
                commitBtn.textContent = commitEquip;
                commitBtn.setAttribute('aria-label', view._operateReason);
            }
            return;
        }
        var corrupt = state === 'custody_corrupt';
        commitBtn.textContent = state === 'custody' ? '确认替换' : '确认交付';
        commitBtn.setAttribute('aria-label', state === 'custody'
            ? '确认替换该槽托管装备' : '确认交付所选装备到该槽');
        if (corrupt) {
            commitBtn.disabled = true;
            commitBtn.title = CORRUPT_REASON;
            commitBtn.setAttribute('data-blocked-reason', CORRUPT_REASON);
            view._showStatusNotice('blocked', CORRUPT_REASON);
        } else {
            commitBtn.removeAttribute('title');
            commitBtn.removeAttribute('data-blocked-reason');
        }
        unequipBtn.disabled = view._interactionState !== 'idle' || state !== 'custody';
        if (state === 'custody') {
            unequipBtn.removeAttribute('title');
            unequipBtn.removeAttribute('data-blocked-reason');
        } else {
            var reason = corrupt ? CORRUPT_REASON : NO_CUSTODY_REASON;
            unequipBtn.title = reason;
            unequipBtn.setAttribute('data-blocked-reason', reason);
        }
        if (suppressBtn) {
            var hasPreset = !!(slotInfo && slotInfo.preset);
            var isSuppressed = state === 'suppressed';
            var canToggleSuppress = view._interactionState === 'idle' && canToggle(state, slotInfo);
            suppressBtn.textContent = isSuppressed ? '恢复预设' : '屏蔽预设';
            suppressBtn.setAttribute('data-suppress-mode', isSuppressed ? 'restore' : 'suppress');
            suppressBtn.setAttribute('aria-label', isSuppressed
                ? '恢复该槽自带预设装备'
                : '屏蔽该槽自带预设装备（不进入玩家背包）');
            suppressBtn.disabled = !canToggleSuppress;
            if (canToggleSuppress) {
                suppressBtn.removeAttribute('title');
                suppressBtn.removeAttribute('data-blocked-reason');
            } else {
                var suppressReason = view._operateReason
                    || (corrupt ? CORRUPT_REASON
                        : state === 'custody' ? CUSTODY_SUPPRESS_REASON
                        : !hasPreset ? NO_PRESET_REASON : '');
                if (suppressReason) {
                    suppressBtn.title = suppressReason;
                    suppressBtn.setAttribute('data-blocked-reason', suppressReason);
                } else {
                    suppressBtn.removeAttribute('title');
                    suppressBtn.removeAttribute('data-blocked-reason');
                }
            }
        }
    }

    return { sync: sync, canToggle: canToggle, CORRUPT_REASON: CORRUPT_REASON };
});
