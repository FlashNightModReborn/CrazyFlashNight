/** Pure structured equipment comparison helper for Character Build and Merc Loadout.
 *  Consumes ONLY authoritative compareStats & projection metadata emitted by AS2/Host
 *  (zero formula recomputation) and uses canonical TooltipConstants terminology. */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.CF7 = root.CF7 || {};
        root.CF7.EquipmentCompare = api;
        root.EquipmentCompare = api;
    }
})(typeof window !== 'undefined' ? window : globalThis, function() {
    'use strict';

    var STAT_SPECS = [
        { key: 'power', label: '威力', kind: 'number', better: 'high', suffix: '' },
        { key: 'defence', label: '防御', kind: 'number', better: 'high', suffix: '' },
        { key: 'damage', label: '伤害加成', kind: 'number', better: 'high', suffix: '' },
        { key: 'hp', label: 'HP', kind: 'number', better: 'high', suffix: '' },
        { key: 'mp', label: 'MP', kind: 'number', better: 'high', suffix: '' },
        { key: 'gunpower', label: '枪械加成', kind: 'number', better: 'high', suffix: '' },
        { key: 'knifepower', label: '冷兵器加成', kind: 'number', better: 'high', suffix: '' },
        { key: 'punch', label: '空手加成', kind: 'number', better: 'high', suffix: '' },
        { key: 'force', label: '内力加成', kind: 'number', better: 'high', suffix: '' },
        { key: 'capacity', label: '弹夹容量', kind: 'number', better: 'high', suffix: '' },
        { key: 'interval', label: '射击间隔', kind: 'number', better: 'low', suffix: 'ms' },
        { key: 'criticalhit', label: '暴击', kind: 'number', better: 'high', suffix: '%' },
        { key: 'vampirism', label: '吸血', kind: 'number', better: 'high', suffix: '%' },
        { key: 'accuracy', label: '命中加成', kind: 'number', better: 'high', suffix: '' },
        { key: 'evasion', label: '挡拆加成', kind: 'number', better: 'high', suffix: '' },
        { key: 'toughness', label: '韧性加成', kind: 'number', better: 'high', suffix: '%' },
        { key: 'weight', label: '重量', kind: 'number', better: 'low', suffix: 'kg' },
        { key: 'reqLevel', label: '等级限制', kind: 'number', better: 'neutral', suffix: '' },
        { key: 'bullet', label: '子弹威力', kind: 'number', better: 'high', suffix: '' }
    ];

    var ALLOWED_KEYS = Object.create(null);
    for (var s = 0; s < STAT_SPECS.length; s++) ALLOWED_KEYS[STAT_SPECS[s].key] = STAT_SPECS[s];

    var MAX_REQ_LEVEL = 2147483647;

    function own(obj, key) {
        return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
    }

    function finiteNum(value) {
        if (typeof value !== 'number' || !isFinite(value)) return null;
        return value;
    }

    function fmtNum(value) {
        var rounded = Math.round(value * 100) / 100;
        if (Math.abs(rounded) < 1e-9) return '0';
        return String(rounded);
    }

    function isValidCompareStats(stats) {
        if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return false;
        var keys = Object.keys(stats);
        if (!keys.length || keys.length > STAT_SPECS.length) return false;
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            var spec = ALLOWED_KEYS[key];
            if (!spec) return false;
            var val = stats[key];
            if (key === 'reqLevel') {
                if (typeof val !== 'number' || !isFinite(val) || Math.floor(val) !== val
                        || val < 0 || val > MAX_REQ_LEVEL) return false;
            } else {
                if (typeof val !== 'number' || !isFinite(val)) return false;
            }
        }
        return true;
    }

    function unwrapItem(obj) {
        if (!obj || typeof obj !== 'object') return null;
        if (obj.presentation && typeof obj.presentation === 'object') return obj.presentation;
        if (obj.item && typeof obj.item === 'object') return obj.item;
        return obj;
    }

    function itemName(obj) {
        if (!obj || typeof obj !== 'object') return '';
        var p = unwrapItem(obj) || obj;
        return String(p.displayName || p.displayname || obj.name || p.name || '').trim();
    }

    function statsOf(obj) {
        var p = unwrapItem(obj);
        if (p && p.compareStats && typeof p.compareStats === 'object') return p.compareStats;
        if (obj && obj.compareStats && typeof obj.compareStats === 'object') return obj.compareStats;
        if (obj && obj.raw && obj.raw.item && obj.raw.item.compareStats) return obj.raw.item.compareStats;
        return null;
    }

    function enhancementOf(obj) {
        var p = unwrapItem(obj);
        var raw = p && p.enhancementLevel != null ? p.enhancementLevel
            : (p && p.level != null ? p.level : 0);
        var n = Math.floor(Number(raw) || 0);
        return n > 0 ? n : 0;
    }

    function modInfoOf(obj) {
        var p = unwrapItem(obj);
        if (!p) return null;
        var hasCap = own(p, 'modSlotCapacity') && finiteNum(Number(p.modSlotCapacity)) !== null;
        var hasUsed = own(p, 'modSlotUsed') && finiteNum(Number(p.modSlotUsed)) !== null;
        if (!hasCap && !hasUsed) return null;
        var cap = hasCap ? Math.max(0, Math.floor(Number(p.modSlotCapacity) || 0)) : 0;
        var used = hasUsed ? Math.max(0, Math.floor(Number(p.modSlotUsed) || 0)) : 0;
        return { used: used, capacity: Math.max(cap, used) };
    }

    function tierUsedOf(obj) {
        var p = unwrapItem(obj);
        if (!p || !own(p, 'tierSlotUsed')) return null;
        return p.tierSlotUsed === true;
    }

    /**
     * Compare currently equipped item vs candidate item.
     * Returns null when candidate is absent or has neither compareStats nor structural diffs.
     */
    function compare(currentObj, candidateObj, options) {
        options = options || {};
        if (!candidateObj) return null;
        var maxDeltas = Math.max(1, Math.min(8, Math.floor(Number(options.maxDeltas) || 5)));
        var curStats = statsOf(currentObj);
        var candStats = statsOf(candidateObj);
        var hasCurrent = !!currentObj;
        var curName = hasCurrent ? (itemName(currentObj) || '当前装备') : '空槽';
        var candName = itemName(candidateObj) || '候选装备';

        var deltas = [];
        var comparedStatCount = 0;
        if (candStats && (!hasCurrent || curStats)) {
            for (var i = 0; i < STAT_SPECS.length && deltas.length < maxDeltas; i++) {
                var spec = STAT_SPECS[i];
                var hasCur = !!(curStats && own(curStats, spec.key));
                var hasCand = !!(candStats && own(candStats, spec.key));
                if (!hasCand) continue;

                var curVal = hasCur ? finiteNum(curStats[spec.key]) : null;
                var candVal = hasCand ? finiteNum(candStats[spec.key]) : null;
                if (candVal === null) continue;

                if (!hasCurrent) {
                    comparedStatCount++;
                    if (Math.abs(candVal) < 1e-9) continue;
                    deltas.push({
                        key: spec.key,
                        label: spec.label,
                        text: fmtNum(candVal) + spec.suffix,
                        tone: spec.better === 'neutral' ? 'neutral' : 'up'
                    });
                    continue;
                }

                // Never synthesize 0 for an omitted authoritative stat on either side.
                if (curVal === null) continue;
                comparedStatCount++;
                var diff = Math.round((candVal - curVal) * 100) / 100;
                if (Math.abs(diff) < 1e-9) continue;

                var tone = 'neutral';
                if (spec.better === 'high') tone = diff > 0 ? 'up' : 'down';
                else if (spec.better === 'low') tone = diff < 0 ? 'up' : 'down';

                var sign = diff > 0 ? '+' : '';
                var detailText = spec.better === 'neutral'
                    ? (fmtNum(curVal) + '→' + fmtNum(candVal) + spec.suffix)
                    : (sign + fmtNum(diff) + spec.suffix);
                deltas.push({
                    key: spec.key,
                    label: spec.label,
                    diff: diff,
                    from: curVal,
                    to: candVal,
                    text: detailText,
                    tone: tone
                });
            }
        }

        var notes = [];
        var curEnh = hasCurrent ? enhancementOf(currentObj) : 0;
        var candEnh = enhancementOf(candidateObj);
        if (hasCurrent && curEnh !== candEnh) {
            notes.push({
                kind: 'enhancement',
                text: '强化 +' + curEnh + ' → +' + candEnh,
                tone: candEnh > curEnh ? 'up' : 'down'
            });
        } else if (!hasCurrent && candEnh > 0) {
            notes.push({ kind: 'enhancement', text: '强化 +' + candEnh, tone: 'up' });
        }

        var curTier = hasCurrent ? tierUsedOf(currentObj) : null;
        var candTier = tierUsedOf(candidateObj);
        if (hasCurrent && curTier !== null && candTier !== null && curTier !== candTier) {
            notes.push({
                kind: 'tier',
                text: candTier ? '进阶：未装 → 已装' : '进阶：已装 → 未装',
                tone: candTier ? 'up' : 'warn'
            });
        } else if (!hasCurrent && candTier === true) {
            notes.push({ kind: 'tier', text: '已装进阶', tone: 'up' });
        }

        var curMod = hasCurrent ? modInfoOf(currentObj) : null;
        var candMod = modInfoOf(candidateObj);
        if (hasCurrent && curMod && candMod
                && (curMod.used !== candMod.used || curMod.capacity !== candMod.capacity)) {
            notes.push({
                kind: 'mods',
                text: '插件 ' + curMod.used + '/' + curMod.capacity + ' → ' + candMod.used + '/' + candMod.capacity,
                tone: candMod.used > curMod.used ? 'up' : (candMod.used < curMod.used ? 'warn' : 'neutral')
            });
        } else if (!hasCurrent && candMod && (candMod.used > 0 || candMod.capacity > 0)) {
            notes.push({
                kind: 'mods',
                text: '插件 ' + candMod.used + '/' + candMod.capacity,
                tone: 'neutral'
            });
        }

        if (options.compareEmergency === true
                || options.currentEmergency != null || options.candidateEmergency != null) {
            var describeEmergency = function(cfg, supported) {
                if (cfg && typeof cfg === 'object' && typeof cfg.enabled === 'boolean') {
                    var status = String(cfg.status || (cfg.enabled ? 'authorized' : 'disabled'));
                    var itemKey = typeof cfg.itemKey === 'string' ? cfg.itemKey.trim() : '';
                    if (cfg.enabled && status === 'authorized') {
                        return { state: 'authorized', itemKey: itemKey,
                            text: '已授权' + (itemKey ? '(' + itemKey + ')' : '') };
                    }
                    if (cfg.enabled && status === 'empty') {
                        return { state: 'empty', itemKey: itemKey, text: '已启用(槽位空)' };
                    }
                    if (cfg.enabled && (status === 'item_changed' || status === 'mismatch')) {
                        return { state: 'item_changed', itemKey: itemKey, text: '已启用(药剂已变更)' };
                    }
                    return { state: 'disabled', itemKey: '', text: '未启用' };
                }
                if (supported === true) {
                    return { state: 'missing', itemKey: '', text: '支持(待同步)' };
                }
                return { state: 'unsupported', itemKey: '', text: '不支持' };
            };
            var curSupported = options.currentEmergencySupported === true;
            var candSupported = options.candidateEmergencySupported === true;
            var curE = describeEmergency(curSupported ? options.currentEmergency : null, curSupported);
            var candE = describeEmergency(candSupported ? options.candidateEmergency : null, candSupported);
            if (!hasCurrent) {
                if (candE.state !== 'unsupported') {
                    notes.push({
                        kind: 'emergency',
                        text: '61式紧急注射：' + candE.text,
                        tone: candE.state === 'authorized' ? 'up' : 'neutral'
                    });
                }
            } else if (curE.state !== candE.state || curE.itemKey !== candE.itemKey) {
                var eTone = 'neutral';
                if (candE.state === 'authorized' && curE.state !== 'authorized') eTone = 'up';
                else if (curE.state === 'authorized' && candE.state !== 'authorized') eTone = 'warn';
                else if (candE.state === 'empty' || candE.state === 'item_changed') eTone = 'warn';
                notes.push({
                    kind: 'emergency',
                    text: '61式紧急注射：' + curE.text + ' → ' + candE.text,
                    tone: eTone
                });
            }
        }

        if (!deltas.length && !notes.length) {
            if (!candStats || (hasCurrent && !curStats) || comparedStatCount === 0) return null;
            return {
                hasCurrent: hasCurrent,
                currentName: curName,
                candidateName: candName,
                deltas: [],
                notes: [{ kind: 'equal', text: '基础面板数值持平', tone: 'neutral' }]
            };
        }

        return {
            hasCurrent: hasCurrent,
            currentName: curName,
            candidateName: candName,
            deltas: deltas,
            notes: notes
        };
    }

    function renderStrip(hostEl, comparison) {
        if (!hostEl) return false;
        while (hostEl.firstChild) hostEl.removeChild(hostEl.firstChild);
        if (!comparison) {
            hostEl.hidden = true;
            return false;
        }
        var doc = hostEl.ownerDocument || document;
        var head = doc.createElement('div');
        head.className = 'equipment-compare-head';
        head.textContent = comparison.hasCurrent
            ? ('对比：' + comparison.currentName + ' → ' + comparison.candidateName)
            : ('装备预览：' + comparison.candidateName);
        hostEl.appendChild(head);

        var row = doc.createElement('div');
        row.className = 'equipment-compare-deltas';
        var i, chip;
        for (i = 0; i < comparison.deltas.length; i++) {
            var d = comparison.deltas[i];
            chip = doc.createElement('span');
            chip.className = 'equipment-compare-chip';
            chip.setAttribute('data-tone', d.tone || 'neutral');
            chip.setAttribute('data-stat-key', d.key);
            chip.textContent = d.label + ' ' + d.text;
            row.appendChild(chip);
        }
        for (i = 0; i < comparison.notes.length; i++) {
            var n = comparison.notes[i];
            chip = doc.createElement('span');
            chip.className = 'equipment-compare-chip is-note';
            chip.setAttribute('data-tone', n.tone || 'neutral');
            chip.setAttribute('data-note-kind', n.kind || 'note');
            chip.textContent = n.text;
            row.appendChild(chip);
        }
        hostEl.appendChild(row);
        hostEl.hidden = false;
        return true;
    }

    return {
        STAT_SPECS: STAT_SPECS,
        isValidCompareStats: isValidCompareStats,
        compare: compare,
        renderStrip: renderStrip
    };
});
