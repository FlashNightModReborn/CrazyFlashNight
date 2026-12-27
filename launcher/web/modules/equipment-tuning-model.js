/** Pure equipment-tuning state, intent and catalog rules. */
(function(root, factory) {
    'use strict';
    var itemFilter = typeof module !== 'undefined' && module.exports
        ? require('./item-filter.js') : root && root.ItemFilter;
    var api = factory(itemFilter);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.EquipmentTuningModel = api;
})(typeof window !== 'undefined' ? window : globalThis, function(ItemFilter) {
    'use strict';

    var MAX_VISIBLE_MOD_SLOT_CAPACITY = 64;
    var LOADOUT_SLOT_KEYS = {
        '头部装备':true, '上装装备':true, '下装装备':true,
        '手部装备':true, '脚部装备':true, '颈部装备':true,
        '长枪':true, '手枪':true, '手枪2':true, '刀':true, '手雷':true
    };

    function wireRef(slot) {
        return {sourceKind:'inventory', containerId:'背包',
            slot:Number(slot.physicalSlot != null ? slot.physicalSlot : slot.slot),
            expectedLease:String(slot.slotLease != null ? slot.slotLease : slot.expectedLease)};
    }
    function sameRef(a, b) { return a && b && a.containerId === b.containerId && Number(a.slot) === Number(b.slot); }
    function refKey(ref) {
        return ref ? String(ref.containerId || '') + ':' + Number(ref.slot) + ':' + String(ref.expectedLease || '') : '';
    }

    /**
     * Character-build tuning source prototype. Inventory remains lease-bound; loadout is a
     * distinct authority shape bound to the exact 11-slot whitelist and loadout revision.
     * Returning null is intentional fail-closed behavior and does not mutate the input.
     */
    function normalizeTuningSource(source) {
        if (!source || typeof source !== 'object') return null;
        if (source.sourceKind === 'inventory') {
            var slot = Number(source.slot);
            var lease = typeof source.expectedLease === 'string' ? source.expectedLease : '';
            if (source.containerId !== '背包' || !isFinite(slot)
                    || Math.floor(slot) !== slot || slot < 0 || !lease
                    || source.sessionGeneration != null || source.slotKey != null
                    || source.expectedLoadoutRevision != null) return null;
            return {
                sourceKind:'inventory',
                containerId:'背包',
                slot:slot,
                expectedLease:lease
            };
        }
        if (source.sourceKind === 'loadout') {
            var slotKey = typeof source.slotKey === 'string' ? source.slotKey : '';
            var generation = Number(source.sessionGeneration);
            var revision = Number(source.expectedLoadoutRevision);
            if (LOADOUT_SLOT_KEYS[slotKey] !== true || !isFinite(generation)
                    || Math.floor(generation) !== generation || generation <= 0
                    || !isFinite(revision)
                    || Math.floor(revision) !== revision || revision < 0
                    || source.containerId != null || source.slot != null
                    || source.expectedLease != null) return null;
            return {
                sourceKind:'loadout',
                sessionGeneration:generation,
                slotKey:slotKey,
                expectedLoadoutRevision:revision
            };
        }
        return null;
    }

    function tuningSourceKey(source) {
        var normalized = normalizeTuningSource(source);
        if (!normalized) return '';
        return normalized.sourceKind === 'loadout'
            ? 'loadout:' + normalized.sessionGeneration + ':' + normalized.slotKey
            : 'inventory:' + normalized.containerId + ':' + normalized.slot;
    }

    function diagnosticAuthoritySourceKey(source) {
        var normalized = normalizeTuningSource(source);
        if (!normalized) return '';
        return normalized.sourceKind === 'loadout'
            ? 'loadout:' + normalized.sessionGeneration + ':' + normalized.slotKey
                + ':' + normalized.expectedLoadoutRevision
            : 'inventory:' + normalized.containerId + ':' + normalized.slot
                + ':' + normalized.expectedLease;
    }

    function sameLoadoutIdentity(left, right) {
        left = normalizeTuningSource(left);
        right = normalizeTuningSource(right);
        return !!left && !!right
            && left.sourceKind === 'loadout' && right.sourceKind === 'loadout'
            && left.sessionGeneration === right.sessionGeneration
            && left.slotKey === right.slotKey;
    }

    function tuningSourceSupports(source, operation) {
        var normalized = normalizeTuningSource(source);
        return !!normalized && isOperation(operation);
    }

    function tuningSnapshotRequest(source) {
        var normalized = normalizeTuningSource(source);
        return normalized ? {source:normalized} : null;
    }

    // Only the current, exact UI selection may consume this Host-validated preview.
    // A changed source, unexpected removal or incorrect refund invalidates the action.
    function matchesModPlan(preview, intent, snapshot) {
        var before = preview && preview.before && preview.before.source;
        var after = preview && preview.after && preview.after.source;
        var equipment = snapshot && snapshot.equipment;
        if (!intent || !equipment || !before || !after || !before.equipment || !after.equipment
                || !intent.sourceFence || preview.operation !== intent.operation
                || diagnosticAuthoritySourceKey(snapshot.source) !== intent.sourceFence
                || diagnosticAuthoritySourceKey(before.source) !== intent.sourceFence
                || diagnosticAuthoritySourceKey(after.source) !== intent.sourceFence
                || before.equipment.name !== equipment.name || after.equipment.name !== equipment.name
                || before.equipment.lastUpdate !== equipment.lastUpdate) return false;
        var mods = equipment.mods, removed = preview.removedMods, rows = preview.materials;
        var op = intent.operation;
        var adding = op === 'install_mod' || op === 'replace_mod';
        var target = op === 'replace_mod' ? intent.replaceCandidateName : intent.candidateName;
        if (!Array.isArray(mods) || !Array.isArray(removed) || !Array.isArray(rows)
                || !sameMods(mods, before.equipment.mods)
                || rows.length !== removed.length + (adding ? 1 : 0)) return false;
        if (op === 'detach_all_mods') {
            if (!mods.length || !sameMods(mods, removed)) return false;
        } else if (op === 'detach_mod' || op === 'replace_mod') {
            if (!target || removed.indexOf(target) < 0) return false;
        } else if (op !== 'install_mod' || removed.length) return false;

        var remaining = mods.slice();
        for (var i = 0; i < removed.length; i++) {
            var index = remaining.indexOf(removed[i]);
            if (index < 0 || !hasMaterialDelta(rows, removed[i], 1)) return false;
            remaining.splice(index, 1);
        }
        if (adding) {
            if (!intent.candidateName || mods.indexOf(intent.candidateName) >= 0
                    || !hasMaterialDelta(rows, intent.candidateName, -1)) return false;
            remaining.push(intent.candidateName);
        }
        return sameMods(remaining, after.equipment.mods);
    }

    function sameMods(expected, actual) {
        return Array.isArray(actual) && expected.length === actual.length
            && expected.every(function(name, index) { return name === actual[index]; });
    }

    // The wire has no guaranteed re-install flag. Protect unclassified items and
    // explicit warnings, without treating every installed (unavailable) mod as unsafe.
    function removalNeedsReview(snapshot, removed) {
        var candidates = snapshot.modCandidates || [];
        return removed.some(function(name) {
            return !candidates.some(function(row) {
                return row.installed === true && row.itemName === name
                    && row.grade && row.grade !== 'unknown' && row.scope && row.scope !== 'unknown'
                    && !/休眠|停用|无法装回/.test(row.reason || '');
            });
        });
    }

    function modSuccessMessage(operation, removed) {
        var count = Array.isArray(removed) ? removed.length : 0;
        if (operation === 'detach_all_mods' || operation === 'detach_mod') {
            return '已卸下 ' + count + ' 个配件，已返还材料栏。';
        }
        if (operation === 'replace_mod' && count > 1) {
            return '已替换配件，另有 ' + (count - 1) + ' 个配件一同卸下，已返还材料栏。';
        }
        return '';
    }

    function hasMaterialDelta(materials, itemName, delta) {
        for (var i = 0; i < materials.length; i++) {
            if (materialDeltaEquals(materials[i], itemName, delta)) return true;
        }
        return false;
    }

    function materialDeltaEquals(row, itemName, delta) {
        return !!row && String(row.itemName || '') === String(itemName || '')
            && Number(row.delta) === Number(delta);
    }
    function normalizeConversionCandidates(candidates, source, sourceItem) {
        var out = [], seen = {}, sourceUse = String(sourceItem && sourceItem.use || '');
        var sourceLevel = Number(sourceItem && sourceItem.enhancementLevel);
        for (var i = 0; i < candidates.length; i++) {
            var slot = candidates[i], item = slot && slot.item, ref = slot && wireRef(slot);
            if (!slot || !slot.occupied || !item || item.itemKind !== 'equipment' || !ref
                    || sameRef(source, ref) || String(item.use || '') !== sourceUse) continue;
            var targetLevel = Number(item.enhancementLevel);
            if (isFinite(sourceLevel) && isFinite(targetLevel) && sourceLevel === targetLevel) continue;
            var key = refKey(ref);
            if (seen[key]) continue;
            seen[key] = true; out.push(slot);
        }
        return out;
    }

    function previewIntentKey(operation, payload) {
        payload = payload || {};
        if (operation === 'enhance') return 'enhance|' + Math.floor(Number(payload.targetLevel || 0));
        if (operation === 'convert') {
            var target = payload.target || {};
            return 'convert|' + String(target.containerId || '') + '|' + Number(target.slot) + '|'
                + String(target.expectedLease || '');
        }
        return String(operation || '') + '|' + String(payload.candidateKey || '')
            + '|' + String(payload.replaceCandidateKey || '');
    }
    function isOperation(value) { return /^(enhance|convert|install_tier|install_mod|replace_mod|detach_mod|detach_all_mods)$/.test(value); }
    function isOperationGroup(value) { return /^(enhance|convert|install_tier|install_mod)$/.test(value); }
    function nextEnhancementLevel(snapshot) {
        var enhance = snapshot && snapshot.enhance || {};
        var current = Number(enhance.currentLevel || snapshot.equipment && snapshot.equipment.level || 0);
        var max = Math.min(enhancementAvailableMax(snapshot), enhancementHardMax(snapshot));
        return Math.min(max, current + 1);
    }
    function operationLabel(value) {
        var labels = {enhance:'强化预览',convert:'强化度转换',install_tier:'装备进阶',install_mod:'安装配件',
            replace_mod:'替换配件',detach_mod:'卸下配件',detach_all_mods:'卸下全部配件'};
        return labels[value] || '调制预览';
    }
    function errorMessage(error, response) {
        var shortage = response && response.materialShortage;
        if (error === 'insufficient_material' && shortage && shortage.itemName === '强化石') {
            return '强化石不足：本次需要 ' + exactQuantity(shortage.required) + '，持有 '
                + exactQuantity(shortage.owned) + '，还差 ' + exactQuantity(shortage.missing) + '。';
        }
        var labels = {invalid_payload:'请求字段无效。',stale_state:'装备或材料状态已变化，请重新选择。',
            stale_lease:'装备位置已变化，请重新选择。',
            material_missing:'材料不足。',insufficient_material:'材料不足。',material_insufficient:'材料不足。',
            target_invalid:'转换目标无效。',invalid_target:'转换目标无效。',same_slot:'不能选择同一件装备。',
            type_mismatch:'只能在相同类型装备之间转换。',different_use:'只能在相同类型装备之间转换。',
            level_cap:'已达到当前强化上限。',already_max_level:'已达到当前强化上限。',
            tier_locked:'进阶顺序尚未满足。',tier_already_installed:'该装备已完成此阶进阶。',invalid_transition:'进阶顺序尚未满足。',
            level_locked:'调制后的装备需要更高角色等级。',
            inventory_full:'背包已满，请先整理空位后再试。',backpack_full:'背包已满，请先整理空位后再试。',
            target_full:'目标空间不足，请先整理空位后再试。',
            slot_full:'配件槽位已满，请先卸下或替换已有配件。',mod_slot_full:'配件槽位已满，请先卸下或替换已有配件。',
            duplicate_mod:'该配件已安装在装备上，不可重复安装。',mod_conflict:'该配件与已有配件冲突。',
            mod_incompatible:'该配件不适用于当前装备。',
            mod_unavailable:'该配件当前不可安装。',mod_not_installed:'目标配件已不在装备上。',
            busy:'正在处理另一项调制，请稍候。',write_busy:'上一项调制还在进行，请稍候。',
            invalid_equipment:'该物品不能调制。',not_tunable:'该物品不支持装备调制。',
            invalid_mods:'装备的配件数据无效。',unknown_candidate:'候选项已失效，请刷新。',
            token_invalid:'调制预览已失效，请重新预览。',token_expired:'调制预览已过期，请重新预览。',
            view_session_expired:'调制界面已过期，请重新进入。',commit_failed:'调制提交结果尚未确认，请先刷新确认；不会重复消耗材料。',
            transaction_rolled_back:'调制提交未生效，原装备与材料保持不变。',
            timeout:'调制响应超时，还不确定是否完成；请先刷新确认，不要重复操作。',
            client_timeout:'调制响应超时，还不确定是否完成；请先刷新确认，不要重复操作。',
            disconnected:'连接已断开。',not_sent:'请求未送达游戏。',
            malformed_response:'调制响应不完整。',reconcile_required:'上次提交结果需要重新确认；不会重复消耗材料。',
            needs_reconcile:'上次提交结果尚未确认，请先刷新确认；不会重复消耗材料。',
            material_quantity_quarantined:'材料数量超出可表示范围，已在存档中隔离保留原值；请备份存档并联系维护者修复。',
            inventory_projection_failed:'同类装备读取失败，请重试。',
            inventory_projection_unavailable:'当前无法读取同类装备。'};
        if (Object.prototype.hasOwnProperty.call(labels, error)) return labels[error];
        if (typeof PlayerCopy !== 'undefined' && PlayerCopy) {
            return PlayerCopy.text(error, {domain:'equipment-tuning', fallback:'调制操作失败，请重试。'});
        }
        return '调制操作失败，请重试。';
    }

    function candidateForItem(candidates, itemName) {
        candidates = candidates || [];
        for (var i = 0; i < candidates.length; i++) {
            if (String(candidates[i] && candidates[i].itemName || '') === String(itemName || '')) {
                return candidates[i];
            }
        }
        return null;
    }
    function candidateForTier(candidates, tierName) {
        candidates = candidates || [];
        for (var i = 0; i < candidates.length; i++) {
            if (String(candidates[i] && candidates[i].tierName || '') === String(tierName || '')) {
                return candidates[i];
            }
        }
        return null;
    }
    function exactQuantity(value) {
        if (typeof InventoryUI !== 'undefined' && InventoryUI.exactQuantity) return InventoryUI.exactQuantity(value);
        return String(Math.max(0, Math.floor(Number(value) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }
    function materialCount(materials, itemName) {
        if (materials instanceof Array) {
            for (var i = 0; i < materials.length; i++) {
                if (String(materials[i] && materials[i].itemName || '') === String(itemName || '')) {
                    return Math.max(0, Math.floor(Number(materials[i].count) || 0));
                }
            }
            return 0;
        }
        return Math.max(0, Math.floor(Number(materials && materials[itemName]) || 0));
    }
    function materialDeltaFor(materials, itemName) {
        materials = materials || [];
        for (var i = 0; i < materials.length; i++) {
            if (String(materials[i] && materials[i].itemName || '') === String(itemName || '')) {
                return materials[i];
            }
        }
        return null;
    }
    function enhancementAvailableMax(snapshot) {
        var enhance = snapshot && snapshot.enhance || {};
        var current = Number(enhance.currentLevel || snapshot && snapshot.equipment && snapshot.equipment.level || 0);
        return Number(enhance.availableMaxLevel != null ? enhance.availableMaxLevel
            : (enhance.maxLevel != null ? enhance.maxLevel : current));
    }
    function enhancementHardMax(snapshot) {
        var enhance = snapshot && snapshot.enhance || {};
        var equipment = snapshot && snapshot.equipment || {};
        var available = enhancementAvailableMax(snapshot);
        return Number(enhance.hardMaxLevel != null ? enhance.hardMaxLevel
            : (equipment.hardMaxLevel != null ? equipment.hardMaxLevel : available));
    }
    function candidateInstalled(candidates, candidateKey) {
        candidates = candidates || [];
        for (var i = 0; i < candidates.length; i++) {
            if (String(candidates[i] && candidates[i].candidateKey || '') === String(candidateKey || '')) {
                return candidates[i].installed === true;
            }
        }
        return false;
    }
    function modSlotCapacityProjection(equipment, installedCount) {
        if (!equipment
                || !Object.prototype.hasOwnProperty.call(
                    equipment,
                    'modSlotCapacity'
                )) {
            return {state:'absent', value:null};
        }
        var capacity = equipment.modSlotCapacity;
        if (typeof capacity !== 'number' || !isFinite(capacity)
                || Math.floor(capacity) !== capacity || capacity < 0
                || capacity > MAX_VISIBLE_MOD_SLOT_CAPACITY
                || installedCount > capacity) {
            return {state:'malformed', value:null};
        }
        return {state:'known', value:capacity};
    }
    function compactQuantity(value) {
        if (typeof InventoryUI !== 'undefined' && InventoryUI.compactQuantity) return InventoryUI.compactQuantity(value);
        var quantity = Math.max(0, Math.floor(Number(value) || 0));
        if (quantity < 10000) return String(quantity);
        var unitValue = quantity >= 100000000 ? 100000000 : 10000;
        var scaled = quantity / unitValue;
        var compact = scaled < 10 ? Math.floor(scaled * 10) / 10 : Math.floor(scaled);
        return String(compact).replace(/\.0$/, '') + (unitValue === 100000000 ? '亿' : '万');
    }
    function modStatus(candidate) {
        if (candidate && candidate.available === true) return {id:'available', label:'可安装', order:0};
        var reason = String(candidate && candidate.reason || '');
        if (reason === 'material_missing' || reason === '材料不足') return {id:'material_missing', label:'材料不足', order:1};
        return {id:'blocked', label:'条件不符', order:2};
    }

    function validLoadoutCommit(response, operation) {
        if (!response || response.success !== true || !response.snapshot) return false;
        if (!Array.isArray(response.materials)
                || !Array.isArray(response.inventorySnapshots)) return false;
        return operation === 'convert' && response.noOp !== true
            ? response.inventorySnapshots.length === 1
            : response.inventorySnapshots.length === 0;
    }
    function modOwnership(candidate) {
        return Number(candidate && candidate.owned || 0) > 0
            ? {id:'owned', label:'已拥有', order:0}
            : {id:'unowned', label:'未拥有', order:1};
    }
    function defaultModFilterPath() {
        return ['ownership', 'owned'];
    }
    function normalizeModSymbol(value) {
        value = String(value || 'diamond-outline');
        return /^(triangle|square|circle|diamond|star)-(solid|outline)$/.test(value)
            ? value : 'diamond-outline';
    }
    function modSegment(candidate, field, labelField, fallbackId, fallbackLabel, order) {
        var id = String(candidate && candidate[field] || fallbackId);
        return {id:id, label:String(candidate && candidate[labelField] || fallbackLabel), order:Number(order) || 0};
    }
    function buildModFilterTree(candidates) {
        candidates = candidates || [];
        var gradeOrder = {low:0, medium:1, high:2, special:3, unknown:9};
        return ItemFilter.branchTree([
            {id:'ownership', label:'持有', tree:ItemFilter.build(candidates, function(candidate) {
                return [modOwnership(candidate)];
            })},
            {id:'grade', label:'档级', tree:ItemFilter.build(candidates, function(candidate) {
                var value = modSegment(candidate, 'grade', 'gradeLabel', 'unknown', '未知档级', gradeOrder[String(candidate.grade || 'unknown')]);
                return [value];
            })},
            {id:'scope', label:'用途', tree:ItemFilter.build(candidates, function(candidate) {
                return [modSegment(candidate, 'scope', 'scopeLabel', 'unknown', '未分类', 0)];
            })},
            {id:'role', label:'定位', tree:ItemFilter.build(candidates, function(candidate) {
                return [modSegment(candidate, 'role', 'roleLabel', 'utility', '结构与功能', 0)];
            })},
            {id:'status', label:'状态', tree:ItemFilter.build(candidates, function(candidate) { return [modStatus(candidate)]; })}
        ], candidates.length);
    }
    function modMatchesFilter(candidate, path) {
        path = path || [];
        if (path.length < 2) return true;
        var value = String(path[1]);
        if (path[0] === 'ownership') return modOwnership(candidate).id === value;
        if (path[0] === 'grade') return String(candidate.grade || 'unknown') === value;
        if (path[0] === 'scope') return String(candidate.scope || 'unknown') === value;
        if (path[0] === 'role') return String(candidate.role || 'utility') === value;
        if (path[0] === 'status') return modStatus(candidate).id === value;
        return true;
    }
    function commitLabel(preview) {
        preview = preview || {};
        if (preview.operation !== 'enhance') {
            var labels = {convert:'互换强化度', install_tier:'确认进阶', install_mod:'安装配件',
                replace_mod:'替换配件', detach_mod:'卸下配件', detach_all_mods:'卸下全部配件'};
            return labels[preview.operation] || '确认调制';
        }
        var after = preview.after && preview.after.source && preview.after.source.equipment;
        var target = after ? Number(after.level || 0) : 0;
        var cost = 0, materials = preview.materials || [];
        for (var i = 0; i < materials.length; i++) {
            if (String(materials[i].itemName || '') === '强化石') cost += Math.max(0, -Number(materials[i].delta || 0));
        }
        return '强化至 +' + target + (cost > 0 ? ' · ' + cost + ' 强化石' : '');
    }

    var UNKNOWN_MOD_DISPLAY = '未知配件';

    function isPresentationText(value) {
        return typeof value === 'string' && value.trim().length > 0
            && value.trim().toLowerCase() !== 'undefined';
    }

    function modPresentationForItem(candidates, itemName) {
        candidates = candidates instanceof Array ? candidates : [];
        for (var index = 0; index < candidates.length; index++) {
            var candidate = candidates[index];
            if (!candidate || candidate.itemName !== itemName) continue;
            if (!isPresentationText(candidate.displayName)
                    || !isPresentationText(candidate.icon)) break;
            return {
                displayName:candidate.displayName,
                icon:candidate.icon,
                known:true
            };
        }
        return {displayName:UNKNOWN_MOD_DISPLAY, icon:'', known:false};
    }

    function equipmentDiff(left, right, modCandidates) {
        var parts = [];
        var levelBefore = Number(left.level || 0), levelAfter = Number(right.level || 0);
        if (levelBefore !== levelAfter) parts.push('+' + levelBefore + ' → +' + levelAfter);
        if (left.tier !== right.tier) parts.push((left.tier || '—') + ' → ' + (right.tier || '—'));
        var beforeMods = left.mods || [];
        var afterMods = right.mods || [];
        var removed = beforeMods.filter(function(m) { return afterMods.indexOf(m) < 0; });
        var added = afterMods.filter(function(m) { return beforeMods.indexOf(m) < 0; });
        if (removed.length) parts.push('卸下 ' + removed.map(function(itemName) {
            return modPresentationForItem(modCandidates, itemName).displayName;
        }).join('、'));
        if (added.length) parts.push('安装 ' + added.map(function(itemName) {
            return modPresentationForItem(modCandidates, itemName).displayName;
        }).join('、'));
        return parts.join(' · ');
    }

    var STATS_LOWER_IS_BETTER = {weight:true, interval:true, diffusion:true, reloadPenalty:true};
    var STATS_NEUTRAL = {level:true};

    // preview before/after 装备投影的 stats 行（{key,label,value}）按 key 联结为 diff 行；
    // 只输出发生变化的行，单端缺失记 null（渲染为 —），极性区分增益/劣化/中性
    function statsDeltaRows(beforeStats, afterStats) {
        beforeStats = beforeStats instanceof Array ? beforeStats : [];
        afterStats = afterStats instanceof Array ? afterStats : [];
        var beforeMap = Object.create(null);
        var index;
        for (index = 0; index < beforeStats.length; index++) {
            beforeMap[String(beforeStats[index].key)] = beforeStats[index];
        }
        var rows = [];
        var emitted = Object.create(null);
        for (index = 0; index < afterStats.length; index++) {
            var afterRow = afterStats[index];
            var key = String(afterRow.key);
            emitted[key] = true;
            var beforeRow = beforeMap[key];
            var beforeValue = beforeRow ? Number(beforeRow.value) : null;
            var afterValue = Number(afterRow.value);
            if (beforeValue !== null && beforeValue === afterValue) continue;
            rows.push(buildStatDeltaRow(key, afterRow.label, beforeValue, afterValue));
        }
        for (index = 0; index < beforeStats.length; index++) {
            var removedKey = String(beforeStats[index].key);
            if (emitted[removedKey]) continue;
            rows.push(buildStatDeltaRow(removedKey, beforeStats[index].label,
                Number(beforeStats[index].value), null));
        }
        return rows;
    }

    function buildStatDeltaRow(key, label, beforeValue, afterValue) {
        var delta = (afterValue == null ? 0 : afterValue) - (beforeValue == null ? 0 : beforeValue);
        var direction = 'neutral';
        if (delta !== 0 && !STATS_NEUTRAL[key]) {
            var higherBetter = !STATS_LOWER_IS_BETTER[key];
            direction = ((delta > 0) === higherBetter) ? 'better' : 'worse';
        }
        return {key:key, label:String(label || key),
            before:beforeValue, after:afterValue, delta:delta, direction:direction};
    }

    function evaluateModDropTarget(candidate, target) {
        if (!candidate || typeof candidate !== 'object') {
            return {accepted:false, reason:'unknown_candidate'};
        }
        var candidateKey = String(candidate.candidateKey || '');
        if (!candidateKey) return {accepted:false, reason:'unknown_candidate'};
        if (candidate.installed === true) {
            return {accepted:false, reason:'already_installed'};
        }
        if (Math.max(0, Math.floor(Number(candidate.owned) || 0)) <= 0) {
            return {accepted:false, reason:'material_missing'};
        }
        if (!target || typeof target !== 'object') {
            return {accepted:false, reason:'target_invalid'};
        }
        var slotState = String(target.slotState || '');
        if (slotState === 'empty') {
            if (candidate.available === true) {
                return {
                    accepted:true,
                    operation:'install_mod',
                    candidateKey:candidateKey,
                    candidateName:String(candidate.itemName || ''),
                    replaceCandidateKey:'',
                    replaceCandidateName:''
                };
            }
            return {
                accepted:false,
                reason:String(candidate.reason || 'mod_unavailable')
            };
        }
        if (slotState === 'installed') {
            var installedKey = String(target.installedCandidateKey || '');
            if (!installedKey) return {accepted:false, reason:'target_invalid'};
            if (installedKey === candidateKey) {
                return {accepted:false, reason:'already_installed'};
            }
            var replaceableFrom = candidate.replaceableFrom instanceof Array
                ? candidate.replaceableFrom : [];
            if (replaceableFrom.indexOf(installedKey) >= 0) {
                return {
                    accepted:true,
                    operation:'replace_mod',
                    candidateKey:candidateKey,
                    candidateName:String(candidate.itemName || ''),
                    replaceCandidateKey:installedKey,
                    replaceCandidateName:String(target.installedItemName || '')
                };
            }
            return {accepted:false, reason:'不能替换该槽位已安装的配件'};
        }
        return {accepted:false, reason:'target_invalid'};
    }

    function candidateHasModDropTarget(candidate, targets) {
        if (!(targets instanceof Array)) return false;
        for (var i = 0; i < targets.length; i++) {
            if (evaluateModDropTarget(candidate, targets[i]).accepted) return true;
        }
        return false;
    }

    return {
        wireRef:wireRef,
        sameRef:sameRef,
        refKey:refKey,
        normalizeTuningSource:normalizeTuningSource,
        tuningSourceKey:tuningSourceKey,
        diagnosticAuthoritySourceKey:diagnosticAuthoritySourceKey,
        sameLoadoutIdentity:sameLoadoutIdentity,
        validLoadoutCommit:validLoadoutCommit,
        tuningSourceSupports:tuningSourceSupports,
        tuningSnapshotRequest:tuningSnapshotRequest,
        loadoutSlotKeys:Object.keys(LOADOUT_SLOT_KEYS),
        matchesModPlan:matchesModPlan,
        removalNeedsReview:removalNeedsReview,
        modSuccessMessage:modSuccessMessage,
        hasMaterialDelta:hasMaterialDelta,
        materialDeltaEquals:materialDeltaEquals,
        evaluateModDropTarget:evaluateModDropTarget,
        candidateHasModDropTarget:candidateHasModDropTarget,
        normalizeConversionCandidates:normalizeConversionCandidates,
        previewIntentKey:previewIntentKey,
        isOperation:isOperation,
        isOperationGroup:isOperationGroup,
        nextEnhancementLevel:nextEnhancementLevel,
        operationLabel:operationLabel,
        errorMessage:errorMessage,
        candidateForItem:candidateForItem,
        candidateForTier:candidateForTier,
        exactQuantity:exactQuantity,
        materialCount:materialCount,
        materialDeltaFor:materialDeltaFor,
        enhancementAvailableMax:enhancementAvailableMax,
        enhancementHardMax:enhancementHardMax,
        candidateInstalled:candidateInstalled,
        modSlotCapacityProjection:modSlotCapacityProjection,
        MAX_VISIBLE_MOD_SLOT_CAPACITY:MAX_VISIBLE_MOD_SLOT_CAPACITY,
        compactQuantity:compactQuantity,
        modStatus:modStatus,
        modOwnership:modOwnership,
        defaultModFilterPath:defaultModFilterPath,
        normalizeModSymbol:normalizeModSymbol,
        buildModFilterTree:buildModFilterTree,
        modMatchesFilter:modMatchesFilter,
        commitLabel:commitLabel,
        UNKNOWN_MOD_DISPLAY:UNKNOWN_MOD_DISPLAY,
        modPresentationForItem:modPresentationForItem,
        equipmentDiff:equipmentDiff,
        statsDeltaRows:statsDeltaRows
    };
});
