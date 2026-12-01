/** Pure quick-loadout lookup, eligibility and write planning. */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.SkillsLoadout = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
    'use strict';

    function slotByNumber(snapshot, number) {
        var slots = snapshot && snapshot.loadout || [];
        for (var i = 0; i < slots.length; i++) {
            if (Number(slots[i].slot) === Number(number)) return slots[i];
        }
        return null;
    }

    function moveBlockReason(source, target, writeBlocked) {
        if (!source || !target || Number(source.slot) === Number(target.slot) || !source.skillKey) return 'invalid_skill';
        if (source.stateHealth !== 'ok' || source.writeBlocked || target.writeBlocked
                || (target.skillKey && target.stateHealth !== 'ok') || writeBlocked === true) return 'slot_locked';
        return '';
    }

    function canArm(entry, options) {
        options = options || {};
        return !!(entry && entry.equippable === true && entry.stateHealth === 'ok' && !entry.writeBlocked
            && !options.writesDisabled && (options.easyMode === true || !entry.equippedSlots || !entry.equippedSlots.length));
    }

    function equipPlan(entry, slot, options) {
        options = options || {};
        if (!canArm(entry, options) || !slot || slot.writeBlocked
                || (slot.skillKey && (slot.stateHealth !== 'ok' || slot.skillKey === entry.skillKey))) {
            return {allowed:false, reason:'slot_locked'};
        }
        return {
            allowed:true,
            direct:true,
            replacingSkill:!!slot.skillKey,
            payload:{skillKey:entry.skillKey, slot:Number(slot.slot), expectedRevision:Number(options.revision)}
        };
    }

    function equipTargetLabel(entry, slot) {
        return entry.skillKey + ' → 槽 ' + slot.slot + (slot.skillKey ? '（替换 ' + slot.skillKey + '）' : '');
    }

    function unequipPlan(slot, options) {
        options = options || {};
        if (!slot || !slot.skillKey || slot.writeBlocked || options.writeBlocked === true) {
            return {allowed:false, reason:'slot_locked'};
        }
        return {
            allowed:true,
            direct:true,
            payload:{slot:Number(slot.slot), expectedRevision:Number(options.revision)}
        };
    }

    function helpDetail(canReturnTrainer) {
        return '管理技能\n• 单击技能或已占用的快捷槽可检视技能。点击“装备到快捷槽”后，核对目标槽提示，再点击或按 Enter 装备；Esc 取消选槽。\n• 可把技能拖到有效快捷槽；快捷槽可互相拖动，移动或交换技能。\n• 拖到另一个技能格可交换列表顺序。\n• 右键快捷槽、点击槽内 × 或将快捷槽拖回技能库可卸载。\n• 快捷槽用 ← / → 浏览，Alt + ← / → 与相邻槽交换。\n• 技能库用方向键浏览，Home / End 跳到首尾，Alt + ↑ / ↓ 可交换列表顺序。纯被动技能可以启用或停用。'
            + '\n\n查找与布局\n• 形态、配置和流派都可直接筛选，也可以组合使用。\n• 按 / 可以展开名称搜索。\n• 完整/紧凑只改变技能库；下方 12 格快捷技能保持固定。'
            + (canReturnTrainer === true ? '\n• “返回研习”只在本次教师入口中可用。' : '');
    }

    return {
        slotByNumber:slotByNumber,
        moveBlockReason:moveBlockReason,
        canArm:canArm,
        equipPlan:equipPlan,
        equipTargetLabel:equipTargetLabel,
        unequipPlan:unequipPlan,
        helpDetail:helpDetail
    };
});
