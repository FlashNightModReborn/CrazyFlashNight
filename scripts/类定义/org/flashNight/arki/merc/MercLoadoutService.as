import org.flashNight.arki.item.BaseItem;
import org.flashNight.arki.item.InventoryPanelService;
import org.flashNight.arki.item.itemCollection.ArrayInventory;
import org.flashNight.arki.unit.UnitComponent.Initializer.DressupInitializer;
import org.flashNight.gesh.object.ObjectUtil;
import org.flashNight.neur.Event.EventBus;

/**
 * 佣兵装备托管领域服务（一期）。
 *
 * 设计契约：docs/佣兵装备托管-设计-2026-08-23.md。
 * 三层装备权威：merc[6..15] 固有预设（终身不变）、merc[19].装备托管 版本化冻结域、
 * 出战生成时逐槽取「托管有效克隆 ?? 预设字符串」。
 *
 * 核心不变量（复制 ManagedLongGunService 模式）：
 *  - 交付时从背包移除完整 BaseItem 存档快照；托管期间权威快照保持只读。
 *  - 出战单位始终持有快照克隆，战斗变化（弹量/插件/形态）不得回写托管权威。
 *  - 取回始终返还交付瞬间的冻结物品。
 *  - 托管转移是所有权位置变化，不发布玩家资产 gain/loss 回执。
 *  - 损坏/未知版本托管记录占据该槽：出战安全回退预设，交付/替换/取回全部
 *    fail-closed（custody_corrupt），恢复走存档修复通道。
 */
class org.flashNight.arki.merc.MercLoadoutService {
    private static var CUSTODY_KEY:String = "装备托管";
    private static var EQUIP_LOCK_KEY:String = "装备锁定";
    private static var SLOT_MIN:Number = 6;
    private static var SLOT_MAX:Number = 15;
    // merc[6..15] → 槽名（use 匹配规则与 CharacterBuildService.equipmentUseMatchesSlot 同口径）
    private static var SLOT_USE_KEYS:Array = [
        "头部装备", "上装装备", "手部装备", "下装装备", "脚部装备",
        "颈部装备", "长枪", "手枪", "手枪2", "刀"
    ];
    private static var _busy:Boolean = false;

    /** 仅 merc[6..15] 可写；16 手雷槽属纯经济消耗模型，一期不开放。 */
    public static function isWritableSlot(slot):Boolean {
        var s:Number = Number(slot);
        if (isNaN(s) || s != Math.floor(s)) return false;
        return s >= SLOT_MIN && s <= SLOT_MAX;
    }

    /** 槽下标 → use 槽名；非法槽返回 null。 */
    public static function slotUseKey(slot):String {
        if (!isWritableSlot(slot)) return null;
        return String(SLOT_USE_KEYS[Number(slot) - SLOT_MIN]);
    }

    /** 解雇守卫：slots 有任何键（含损坏记录）或屏蔽域结构损坏即视为存在托管；正常屏蔽不阻塞解雇。 */
    public static function hasAnyCustody(merc:Array):Boolean {
        var custody:Object = readCustody(merc);
        if (custody == null) return false;
        // 结构异常的托管域按损坏占位处理：阻塞解雇，避免未知版本数据
        // 随「回池→深拷贝→再雇佣」复制通道丢失或复制。
        if (Number(custody.version) != 1) return true;
        var slots:Object = custody.slots;
        if (slots == undefined || typeof slots != "object") return true;
        if (custody.suppressedSlots != undefined && typeof custody.suppressedSlots != "object") {
            return true;
        }
        for (var key:String in slots) {
            if (slots[key] != null) return true;
        }
        return false;
    }

    /** 某可写槽位的自带预设是否处于屏蔽态（托管记录占槽时优先按托管态处理）。 */
    public static function isSlotSuppressed(merc:Array, slot):Boolean {
        if (!isWritableSlot(slot)) return false;
        var slotNum:Number = Number(slot);
        if (readSlotRecord(merc, slotNum) != null) return false;
        var custody:Object = readCustody(merc);
        if (custody == null || !isHealthyCustody(custody)) return false;
        var suppressed:Object = custody.suppressedSlots;
        if (suppressed == undefined || typeof suppressed != "object") return false;
        return suppressed[String(slotNum)] === true;
    }

    /** 解雇回池前清空屏蔽设置，避免上一次雇主的屏蔽偏好污染可雇佣池。 */
    public static function clearSuppressedSlots(merc:Array):Void {
        var custody:Object = readCustody(merc);
        if (custody == null || !isHealthyCustody(custody)) return;
        if (custody.suppressedSlots != undefined) {
            delete custody.suppressedSlots;
        }
    }

    /** 无托管对象返回 0（旧档兼容，同 价格倍率 先例）。 */
    public static function getLoadoutRevision(merc:Array):Number {
        var custody:Object = readCustody(merc);
        if (custody == null) return 0;
        var revision:Number = Number(custody.loadoutRevision);
        if (isNaN(revision) || revision < 0) return 0;
        return revision;
    }

    /**
     * 数据侧装备锁：mercenaries.json 顶层 equiplocked 经 MercLibrary.buildMercData
     * 写入 merc[19].装备锁定。为 true 时该佣兵交付/替换/取回全部 fail-closed
     * （equip_locked），面板据此整区锁定。缺键即不锁，不追溯改动前已雇佣的旧档。
     */
    public static function isEquipLocked(merc:Array):Boolean {
        if (merc == undefined || merc.length < 20) return false;
        var meta:Object = merc[19];
        if (meta == undefined || typeof meta != "object") return false;
        return meta[EQUIP_LOCK_KEY] == true;
    }

    /**
     * §2 资格 policy：装备实例 + use 匹配槽名（手枪2 接受手枪）+ type 武器/防具
     * + 需求等级 <= 佣兵自身等级（merc[0]）。无性别/兵种门（代码库不存在该维度）。
     */
    public static function evaluateItemForSlot(merc:Array, slot, item:Object):Object {
        if (!isWritableSlot(slot)) return fail("slot_locked");
        if (item == null || typeof item.getData != "function"
                || typeof item.value != "object" || item.value == null) {
            return fail("invalid_item");
        }
        var data:Object = item.getData();
        if (data == null) return fail("invalid_item");
        var itemUse:String = data.use == undefined ? "" : String(data.use);
        if (!useMatchesSlot(itemUse, slotUseKey(slot))) return fail("slot_mismatch");
        var itemType:String = data.type == undefined ? "" : String(data.type);
        if (itemType != "武器" && itemType != "防具") return fail("not_equipment");
        var requirement:Number = data.data == undefined ? NaN : Number(data.data.level);
        if (isNaN(requirement) || !isFinite(requirement) || requirement < 1) {
            return fail("invalid_item");
        }
        requirement = Math.ceil(requirement);
        var mercLevel:Number = Number(merc[0]);
        if (requirement > mercLevel) {
            return {
                success:false,
                error:"level_locked",
                requirementLevel:requirement,
                mercLevel:mercLevel
            };
        }
        return {success:true, requirementLevel:requirement};
    }

    /**
     * 面板投影：逐槽三态（preset/custody/custody_corrupt）+ 预设/托管双向概览。
     * canOperate = !equipLocked && !combatLocked && deployState==0；slotIndex<0 的池佣兵
     * 仅 preset，canOperate=false。预设槽应用 getEquipmentDefaultLevel 默认强化，与
     * MercPanelService.buildMercSummary 口径一致。
     */
    public static function buildLoadoutProjection(merc:Array, slotIndex:Number):Object {
        var combatLocked:Boolean = _root.当前为战斗地图 == true;
        var equipLocked:Boolean = isEquipLocked(merc);
        var hasDeploySlot:Boolean = !isNaN(slotIndex) && slotIndex >= 0;
        var deployState = !hasDeploySlot ? null
            : (_root.佣兵是否出战信息 == undefined
                ? 0 : (Number(_root.佣兵是否出战信息[slotIndex]) || 0));
        var projection:Object = {
            version:1,
            loadoutRevision:getLoadoutRevision(merc),
            canOperate:hasDeploySlot && !equipLocked && !combatLocked && deployState == 0,
            equipLocked:equipLocked,
            combatLocked:combatLocked,
            deployState:deployState,
            writableSlots:[6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
            slots:{}
        };
        for (var slot:Number = SLOT_MIN; slot <= SLOT_MAX; slot++) {
            projection.slots[String(slot)] = buildSlotProjection(merc, slot);
        }
        return projection;
    }

    /**
     * 候选列表：现场签发背包快照。scope 缺省/"slot"：只列 use 匹配该槽的物品
     * （不产生跨槽「不兼容」噪声，同 T800 只列长枪口径），逐候选跑 §2 policy 盖
     * eligible 章。两种 scope 均逐候选对全部可写槽（6..15）跑 §2 policy，产出
     * eligibleSlots 数字槽号白名单，保证兼容列表也能权威支持同类跨槽拖拽。
     * scope="backpack"（二期 §4 背包总览）不按单槽 use 预过滤，空数组候选仍
     * 携带以支持置灰；slot 参数有效时仍携带该槽单槽
     * eligible/lockReason/requirementLevel 供列表相对当前锚点显示。
     * 非法 scope 值 fail-closed（invalid_scope）。
     */
    public static function buildCandidates(merc:Array, slot, scope):Object {
        var scopeKey:String = scope == undefined || String(scope) == ""
            ? "slot" : String(scope);
        if (scopeKey != "slot" && scopeKey != "backpack") return fail("invalid_scope");
        var backpackScope:Boolean = scopeKey == "backpack";
        // slot scope 维持旧 fail-closed；backpack scope 下 slot 可缺省（总览无选中槽）。
        var slotValid:Boolean = isWritableSlot(slot);
        if (!slotValid && !backpackScope) return fail("slot_locked");
        var slotNum:Number = slotValid ? Number(slot) : NaN;
        var useKey:String = slotValid ? slotUseKey(slotNum) : null;
        var snapshot:Object = InventoryPanelService.buildExternalSnapshot("背包", 0, 50);
        if (snapshot == null || !(snapshot.slots instanceof Array)) {
            return fail("inventory_unavailable");
        }
        var bag:ArrayInventory = _root.物品栏 == undefined ? null : _root.物品栏.背包;
        if (bag == null) return fail("inventory_unavailable");
        var result:Object = {
            success:true,
            scope:scopeKey,
            slot:(slotValid ? slotNum : null),
            useKey:useKey,
            loadoutRevision:getLoadoutRevision(merc),
            candidates:[]
        };
        for (var i:Number = 0; i < snapshot.slots.length; i++) {
            var slotView:Object = snapshot.slots[i];
            if (slotView == null || !slotView.occupied || slotView.item == null) continue;
            var itemUse:String = slotView.item.use == undefined ? "" : String(slotView.item.use);
            if (!backpackScope && !useMatchesSlot(itemUse, useKey)) continue;
            var item:Object = bag.getItem(String(slotView.physicalSlot));
            var candidate:Object = {
                source:{
                    containerId:"背包",
                    slot:Number(slotView.physicalSlot),
                    expectedLease:String(slotView.slotLease)
                },
                item:slotView.item
            };
            if (slotValid) {
                var check:Object = evaluateItemForSlot(merc, slotNum, item);
                candidate.eligible = check.success === true;
                candidate.lockReason = check.success === true ? "" : String(check.error);
                candidate.requirementLevel = Number(check.requirementLevel);
            }
            candidate.eligibleSlots = buildEligibleSlots(merc, item);
            result.candidates.push(candidate);
        }
        return result;
    }

    /**
     * 背包总览跨槽白名单（二期 §4）：逐可写槽（6..15）单跑 §2 policy，
     * 收集通过的数字槽号；空数组 = 全局不兼容（等级不足/非装备/无匹配槽）。
     */
    private static function buildEligibleSlots(merc:Array, item:Object):Array {
        var slots:Array = [];
        for (var slot:Number = SLOT_MIN; slot <= SLOT_MAX; slot++) {
            if (evaluateItemForSlot(merc, slot, item).success === true) {
                slots.push(slot);
            }
        }
        return slots;
    }

    /**
     * 槽位 tooltip：source 非空 = 背包候选（lease 复证 + 背包限定 + use 匹配）；
     * source 空 = 托管冻结克隆，无托管则预设字符串（应用默认强化，与
     * buildMercSummary 口径一致）。展示投影统一走 canonical buildTooltipProjection。
     */
    public static function buildSlotTooltip(merc:Array, slot, source:Object):Object {
        if (!isWritableSlot(slot)) return fail("slot_locked");
        var slotNum:Number = Number(slot);
        var useKey:String = slotUseKey(slotNum);
        var item:Object = null;
        if (source != null) {
            var checked:Object = InventoryPanelService.validateExternalSlotRef(source, false);
            if (checked == null || checked.success !== true) {
                return checked == null ? fail("stale_state") : checked;
            }
            if (String(checked.containerId) != "背包") return fail("unsupported_container");
            item = checked.item;
            var data:Object = item == null || typeof item.getData != "function"
                ? null : item.getData();
            var itemUse:String = data == null || data.use == undefined ? "" : String(data.use);
            if (!useMatchesSlot(itemUse, useKey)) return fail("slot_mismatch");
        } else {
            var record:Object = readSlotRecord(merc, slotNum);
            if (record != null) {
                if (Number(record.version) != 1) return fail("custody_corrupt");
                item = createRuntimeItem(slotNum, record.item);
                if (item == null) return fail("custody_corrupt");
            } else {
                var raw = merc[slotNum];
                if (raw == undefined || String(raw) == "" || String(raw) == "null") {
                    return fail("item_data_missing");
                }
                item = BaseItem.createFromString(String(raw));
                if (item == null) return fail("item_data_missing");
                if (!(item.value != undefined && item.value.level > 1)) {
                    item.value.level = DressupInitializer.getEquipmentDefaultLevel(
                        Number(merc[0]), resolveEffectiveNeck(merc));
                }
            }
        }
        return InventoryPanelService.buildTooltipProjection(item);
    }

    public static function deliver(mercIndex, mercId, slotKey,
                                   expectedLoadoutRevision, source):Object {
        if (_busy) return fail("busy");
        _busy = true;
        var result:Object;
        try {
            result = deliverInternal(mercIndex, mercId, slotKey,
                expectedLoadoutRevision, source);
        } finally {
            _busy = false;
        }
        return result;
    }

    public static function replace(mercIndex, mercId, slotKey,
                                   expectedLoadoutRevision, source):Object {
        if (_busy) return fail("busy");
        _busy = true;
        var result:Object;
        try {
            result = replaceInternal(mercIndex, mercId, slotKey,
                expectedLoadoutRevision, source);
        } finally {
            _busy = false;
        }
        return result;
    }

    public static function withdraw(mercIndex, mercId, slotKey,
                                    expectedLoadoutRevision):Object {
        if (_busy) return fail("busy");
        _busy = true;
        var result:Object;
        try {
            result = withdrawInternal(mercIndex, mercId, slotKey, expectedLoadoutRevision);
        } finally {
            _busy = false;
        }
        return result;
    }

    /**
     * 屏蔽或恢复佣兵自带预设装备（issue #612）。
     * 硬红线：绝不触碰玩家背包或资产事务；严禁通过任何路径将佣兵自带装备转移给玩家。
     */
    public static function setSlotSuppressed(mercIndex, mercId, slotKey,
                                             expectedLoadoutRevision, suppressed):Object {
        if (_busy) return fail("busy");
        _busy = true;
        var result:Object;
        try {
            result = setSlotSuppressedInternal(mercIndex, mercId, slotKey,
                expectedLoadoutRevision, suppressed);
        } finally {
            _busy = false;
        }
        return result;
    }

    /**
     * 出战生成解析：恒返回十键（头部装备/上装装备/手部装备/下装装备/脚部装备/
     * 颈部装备/长枪/手枪/手枪2/刀）。托管槽经 createRuntimeItem 复证成功放
     * BaseItem 克隆（DressupInitializer.loadEquipment 对非字符串值原样透传），
     * 损坏占位放预设字符串，屏蔽预设放空串 ""，其余放预设字符串；每次调用全新克隆。
     * 不返回手雷键。
     */
    public static function buildSpawnLoadout(merc:Array):Object {
        var loadout:Object = {};
        for (var slot:Number = SLOT_MIN; slot <= SLOT_MAX; slot++) {
            var resolved = merc == undefined ? undefined : merc[slot];
            var record:Object = readSlotRecord(merc, slot);
            if (record != null) {
                if (Number(record.version) == 1) {
                    var runtime:BaseItem = createRuntimeItem(slot, record.item);
                    if (runtime != null) resolved = runtime;
                }
            } else if (isSlotSuppressed(merc, slot)) {
                resolved = "";
            }
            loadout[slotUseKey(slot)] = resolved;
        }
        return loadout;
    }

    /** 每次都深克隆，避免 BaseItem.createFromObject 对 mods 归一化时触及冻结权威。 */
    public static function createRuntimeItem(slot, frozen:Object):BaseItem {
        if (frozen == null || !isWritableSlot(slot)) return null;
        var clone:Object = ObjectUtil.clone(frozen);
        var item:BaseItem = clone == null ? null : BaseItem.createFromObject(clone);
        if (item == null) return null;
        // 不能只验证「仍是有效物品」：损坏/手改存档可能把 version=1 快照替换成
        // 其它槽位装备。托管域与出战运行态都必须再次确认 use 匹配槽名。
        var data:Object = item.getData();
        var itemUse:String = data == null || data.use == undefined ? "" : String(data.use);
        return useMatchesSlot(itemUse, slotUseKey(slot)) ? item : null;
    }

    public static function freezeItem(item:Object):Object {
        if (item == null || typeof item.toObject != "function") return null;
        var frozen:Object = item.toObject();
        if (frozen == null || typeof frozen.value != "object" || frozen.value == null) return null;
        return ObjectUtil.clone(frozen);
    }

    // ═══════════════════════════════════════════════════════════
    // 写操作内部实现（公共门 → policy → 三段式事务，顺序即断言顺序）
    // ═══════════════════════════════════════════════════════════

    private static function deliverInternal(mercIndex, mercId, slotKey,
                                            expectedLoadoutRevision, source):Object {
        var ctx:Object = validateWriteContext(mercIndex, mercId, slotKey,
            expectedLoadoutRevision);
        if (ctx.success !== true) return ctx;
        var checked:Object = InventoryPanelService.validateExternalSlotRef(source, false);
        if (checked == null || checked.success !== true) {
            return checked == null ? fail("stale_state") : checked;
        }
        if (String(checked.containerId) != "背包") return fail("unsupported_container");
        var merc:Array = ctx.merc;
        var slot:Number = ctx.slot;
        var eligibility:Object = evaluateItemForSlot(merc, slot, checked.item);
        if (eligibility.success !== true) return eligibility;

        var custody:Object = ensureCustody(merc);
        if (!isHealthyCustody(custody)) return fail("custody_corrupt");
        var slots:Object = custody.slots;
        var key:String = String(slot);
        var existing:Object = slots[key];
        if (existing != null) {
            // 有效记录提示改用 replace；损坏记录占据该槽时 fail-closed。
            if (Number(existing.version) == 1
                    && createRuntimeItem(slot, existing.item) != null) {
                return fail("custody_exists");
            }
            return fail("custody_corrupt");
        }

        var frozen:Object = freezeItem(checked.item);
        if (frozen == null || createRuntimeItem(slot, frozen) == null) {
            return fail("invalid_item");
        }
        var inventory:ArrayInventory = checked.inventory;
        var srcSlot:Number = Number(checked.slot);
        var original:Object = checked.item;

        // 先把冻结权威写入托管槽，再在同一同步调用栈内移除背包原物。
        // 写失败时撤销未生效的托管记录，不会发布任何中间态事件。
        slots[key] = {version:1, item:frozen};
        if (!tryTransactionWrite(inventory, srcSlot, null)) {
            delete slots[key];
            return fail("commit_failed");
        }
        if (inventory.getItem(String(srcSlot)) != null) {
            var rollbackComplete:Boolean = tryTransactionWrite(inventory, srcSlot, original)
                && inventory.getItem(String(srcSlot)) === original;
            if (rollbackComplete) delete slots[key];
            return fail(rollbackComplete ? "commit_failed" : "rollback_failed");
        }

        // 背包移除成功后自动解除该槽可能存在的自带预设屏蔽标记，让新托管装备正常生效。
        clearSingleSuppressedSlot(custody, key);
        custody.loadoutRevision = getLoadoutRevision(merc) + 1;
        markDirty();
        publishCommittedSlot(inventory, srcSlot, "removed");
        return {
            success:true,
            operation:"deliver",
            mercIndex:ctx.index,
            slotKey:key,
            sourceSlot:srcSlot,
            loadoutRevision:Number(custody.loadoutRevision)
        };
    }

    private static function replaceInternal(mercIndex, mercId, slotKey,
                                            expectedLoadoutRevision, source):Object {
        var ctx:Object = validateWriteContext(mercIndex, mercId, slotKey,
            expectedLoadoutRevision);
        if (ctx.success !== true) return ctx;
        var checked:Object = InventoryPanelService.validateExternalSlotRef(source, false);
        if (checked == null || checked.success !== true) {
            return checked == null ? fail("stale_state") : checked;
        }
        if (String(checked.containerId) != "背包") return fail("unsupported_container");
        var merc:Array = ctx.merc;
        var slot:Number = ctx.slot;
        var eligibility:Object = evaluateItemForSlot(merc, slot, checked.item);
        if (eligibility.success !== true) return eligibility;

        var custody:Object = readCustody(merc);
        if (custody == null) return fail("no_custody");
        if (!isHealthyCustody(custody)) return fail("custody_corrupt");
        var slots:Object = custody.slots;
        var key:String = String(slot);
        var oldRecord:Object = slots[key];
        if (oldRecord == null) return fail("no_custody");
        if (Number(oldRecord.version) != 1) return fail("custody_corrupt");
        var restoredOld:BaseItem = createRuntimeItem(slot, oldRecord.item);
        if (restoredOld == null) return fail("custody_corrupt");

        var frozen:Object = freezeItem(checked.item);
        if (frozen == null || createRuntimeItem(slot, frozen) == null) {
            return fail("invalid_item");
        }
        var inventory:ArrayInventory = checked.inventory;
        var srcSlot:Number = Number(checked.slot);
        var original:Object = checked.item;

        // 旧冻结物重建后写入新物品原来的背包格（无需空位）。
        // 任一步失败都把托管还原为旧记录；背包回滚失败时保留新冻结，
        // 保证物品至少在托管域留有权威副本，不暴露半份所有权转移。
        slots[key] = {version:1, item:frozen};
        if (!tryTransactionWrite(inventory, srcSlot, restoredOld)) {
            slots[key] = oldRecord;
            return fail("commit_failed");
        }
        if (inventory.getItem(String(srcSlot)) !== restoredOld) {
            var rollbackComplete:Boolean = tryTransactionWrite(inventory, srcSlot, original)
                && inventory.getItem(String(srcSlot)) === original;
            if (rollbackComplete) slots[key] = oldRecord;
            return fail(rollbackComplete ? "commit_failed" : "rollback_failed");
        }

        custody.loadoutRevision = getLoadoutRevision(merc) + 1;
        markDirty();
        publishCommittedSlot(inventory, srcSlot, "replaced");
        return {
            success:true,
            operation:"replace",
            mercIndex:ctx.index,
            slotKey:key,
            sourceSlot:srcSlot,
            loadoutRevision:Number(custody.loadoutRevision)
        };
    }

    private static function withdrawInternal(mercIndex, mercId,
                                             slotKey, expectedLoadoutRevision):Object {
        var ctx:Object = validateWriteContext(mercIndex, mercId, slotKey,
            expectedLoadoutRevision);
        if (ctx.success !== true) return ctx;
        var merc:Array = ctx.merc;
        var slot:Number = ctx.slot;
        var custody:Object = readCustody(merc);
        if (custody == null) return fail("no_custody");
        if (!isHealthyCustody(custody)) return fail("custody_corrupt");
        var key:String = String(slot);
        var record:Object = custody.slots[key];
        if (record == null) return fail("no_custody");
        if (Number(record.version) != 1) return fail("custody_corrupt");

        var bag:ArrayInventory = _root.物品栏 == undefined ? null : _root.物品栏.背包;
        if (bag == null) return fail("inventory_unavailable");
        var vacancy:Number = bag.getFirstVacancy();
        if (isNaN(vacancy) || vacancy < 0) return fail("inventory_full");

        var restored:BaseItem = createRuntimeItem(slot, record.item);
        if (restored == null) return fail("custody_corrupt");

        if (!tryTransactionWrite(bag, vacancy, restored)) return fail("commit_failed");
        if (bag.getItem(String(vacancy)) !== restored) {
            var rollbackComplete:Boolean = tryTransactionWrite(bag, vacancy, null)
                && bag.getItem(String(vacancy)) == null;
            return fail(rollbackComplete ? "commit_failed" : "rollback_failed");
        }
        // 只有背包真实持有恢复对象后才清除托管记录，槽位自动回落预设。
        delete custody.slots[key];

        custody.loadoutRevision = getLoadoutRevision(merc) + 1;
        markDirty();
        publishCommittedSlot(bag, vacancy, "added");
        return {
            success:true,
            operation:"withdraw",
            mercIndex:ctx.index,
            slotKey:key,
            targetSlot:vacancy,
            loadoutRevision:Number(custody.loadoutRevision)
        };
    }

    private static function setSlotSuppressedInternal(mercIndex, mercId, slotKey,
                                                      expectedLoadoutRevision, suppressed):Object {
        var ctx:Object = validateWriteContext(mercIndex, mercId, slotKey,
            expectedLoadoutRevision);
        if (ctx.success !== true) return ctx;
        if (suppressed !== true && suppressed !== false) return fail("invalid_param");
        var merc:Array = ctx.merc;
        var slot:Number = ctx.slot;
        var key:String = String(slot);

        var existingCustody:Object = readCustody(merc);
        if (existingCustody != null && !isHealthyCustody(existingCustody)) {
            return fail("custody_corrupt");
        }
        var record:Object = readSlotRecord(merc, slot);
        if (record != null) {
            if (Number(record.version) == 1 && createRuntimeItem(slot, record.item) != null) {
                return fail("custody_exists");
            }
            return fail("custody_corrupt");
        }

        var currentlySuppressed:Boolean = isSlotSuppressed(merc, slot);
        if (suppressed === true) {
            if (!hasPresetItem(merc, slot)) return fail("no_preset");
            if (currentlySuppressed) return fail("already_suppressed");
            var custody:Object = ensureCustody(merc);
            if (!isHealthyCustody(custody)) return fail("custody_corrupt");
            if (custody.suppressedSlots == undefined) custody.suppressedSlots = {};
            custody.suppressedSlots[key] = true;
            custody.loadoutRevision = getLoadoutRevision(merc) + 1;
            markDirty();
            return {
                success:true,
                operation:"suppress",
                mercIndex:ctx.index,
                slotKey:key,
                suppressed:true,
                loadoutRevision:Number(custody.loadoutRevision)
            };
        }

        if (!currentlySuppressed) return fail("not_suppressed");
        clearSingleSuppressedSlot(existingCustody, key);
        existingCustody.loadoutRevision = getLoadoutRevision(merc) + 1;
        markDirty();
        return {
            success:true,
            operation:"suppress",
            mercIndex:ctx.index,
            slotKey:key,
            suppressed:false,
            loadoutRevision:Number(existingCustody.loadoutRevision)
        };
    }

    private static function hasPresetItem(merc:Array, slot:Number):Boolean {
        var raw = merc == undefined ? undefined : merc[slot];
        if (raw == undefined || String(raw) == "" || String(raw) == "null") return false;
        return BaseItem.createFromString(String(raw)) != null;
    }

    private static function clearSingleSuppressedSlot(custody:Object, key:String):Void {
        if (custody == null || custody.suppressedSlots == undefined
                || typeof custody.suppressedSlots != "object") return;
        delete custody.suppressedSlots[key];
        for (var remaining:String in custody.suppressedSlots) {
            if (custody.suppressedSlots[remaining] === true) return;
        }
        delete custody.suppressedSlots;
    }

    /**
     * 写操作公共门（顺序即断言顺序）：mercIndex 合法 → 同伴数据存在 → mercId 匹配
     * → 数据侧装备锁 → 槽位可写 → 非战斗地图 → 出战（1=merc_deployed）/阵亡（-1=merc_dead）
     * → loadoutRevision 乐观锁。lease 复证在各 Internal 内 policy 之前完成。
     */
    private static function validateWriteContext(mercIndex, mercId, slotKey,
                                                 expectedLoadoutRevision):Object {
        var index:Number = Number(mercIndex);
        if (isNaN(index) || index < 0) return fail("invalid_index");
        var merc:Array = _root.同伴数据 == undefined ? undefined : _root.同伴数据[index];
        if (merc == undefined || merc[0] == undefined) return fail("merc_not_found");
        if (String(merc[2]) != String(mercId)) return fail("merc_id_mismatch");
        if (isEquipLocked(merc)) return fail("equip_locked");
        if (!isWritableSlot(slotKey)) return fail("slot_locked");
        if (_root.当前为战斗地图 == true) return fail("combat_locked");
        var deployState:Number = _root.佣兵是否出战信息 == undefined
            ? 0 : (Number(_root.佣兵是否出战信息[index]) || 0);
        if (deployState == 1) return fail("merc_deployed");
        if (deployState == -1) return fail("merc_dead");
        if (Number(expectedLoadoutRevision) != getLoadoutRevision(merc)) {
            return fail("stale_state");
        }
        return {success:true, merc:merc, index:index, slot:Number(slotKey)};
    }

    // ═══════════════════════════════════════════════════════════
    // 托管域读写辅助
    // ═══════════════════════════════════════════════════════════

    private static function readCustody(merc:Array):Object {
        if (merc == undefined || merc.length < 20) return null;
        var meta:Object = merc[19];
        if (meta == undefined || typeof meta != "object") return null;
        var custody:Object = meta[CUSTODY_KEY];
        if (custody == undefined || typeof custody != "object") return null;
        return custody;
    }

    private static function ensureCustody(merc:Array):Object {
        var custody:Object = readCustody(merc);
        if (custody != null) return custody;
        var meta:Object = merc[19];
        if (meta == undefined || typeof meta != "object") {
            meta = {};
            merc[19] = meta;
        }
        custody = {version:1, loadoutRevision:0, slots:{}};
        meta[CUSTODY_KEY] = custody;
        return custody;
    }

    private static function isHealthyCustody(custody:Object):Boolean {
        return custody != null && Number(custody.version) == 1
            && custody.slots != undefined && typeof custody.slots == "object"
            && (custody.suppressedSlots == undefined || typeof custody.suppressedSlots == "object");
    }

    private static function readSlotRecord(merc:Array, slot:Number):Object {
        var custody:Object = readCustody(merc);
        if (custody == null) return null;
        var slots:Object = custody.slots;
        if (slots == undefined || typeof slots != "object") return null;
        var record:Object = slots[String(slot)];
        if (record == undefined || typeof record != "object") return null;
        return record;
    }

    private static function buildSlotProjection(merc:Array, slot:Number):Object {
        var view:Object = {
            state:"preset",
            preset:buildPresetProjection(merc, slot),
            custody:null
        };
        var record:Object = readSlotRecord(merc, slot);
        if (record != null) {
            var runtime:BaseItem = Number(record.version) == 1
                ? createRuntimeItem(slot, record.item) : null;
            if (runtime != null) {
                view.state = "custody";
                view.custody = buildItemBrief(runtime);
            } else {
                view.state = "custody_corrupt";
            }
        } else if (isSlotSuppressed(merc, slot) && view.preset != null) {
            view.state = "suppressed";
        }
        return view;
    }

    private static function resolveEffectiveNeck(merc:Array) {
        if (merc == undefined) return undefined;
        var record:Object = readSlotRecord(merc, 11);
        if (record != null && Number(record.version) == 1) {
            var runtime:BaseItem = createRuntimeItem(11, record.item);
            if (runtime != null) return runtime;
        }
        if (record == null && isSlotSuppressed(merc, 11)) return "";
        return merc[11];
    }

    /** 预设槽投影：应用默认强化度，与 MercPanelService.buildMercSummary 同口径。 */
    private static function buildPresetProjection(merc:Array, slot:Number):Object {
        var raw = merc == undefined ? undefined : merc[slot];
        if (raw == undefined || String(raw) == "" || String(raw) == "null") return null;
        var item:BaseItem = BaseItem.createFromString(String(raw));
        if (item == null) return null;
        var lvl:Number = (item.value != undefined && item.value.level > 1)
            ? Number(item.value.level)
            : DressupInitializer.getEquipmentDefaultLevel(Number(merc[0]), resolveEffectiveNeck(merc));
        item.value.level = lvl;
        var brief:Object = buildItemBrief(item);
        brief.raw = String(raw);
        brief.level = lvl;
        return brief;
    }

    /** 佣兵槽位保留旧身份字段，装备元数据直接采用候选背包的投影。 */
    public static function buildItemBrief(item:BaseItem):Object {
        var projection:Object = InventoryPanelService.buildItemProjection(item);
        var lvl:Number = item.value == undefined ? NaN : Number(item.value.level);
        if (isNaN(lvl) || lvl < 1) lvl = 1;
        var brief:Object = {
            name:String(item.name),
            displayname:projection == null ? String(item.name) : projection.displayName,
            icon:projection == null ? String(item.name) : projection.icon,
            level:lvl
        };
        if (projection != null && projection.itemKind == "equipment") {
            brief.rarity = projection.rarity;
            brief.tierSlotUsed = projection.tierSlotUsed;
            brief.modSlotCapacity = projection.modSlotCapacity;
            brief.modSlotUsed = projection.modSlotUsed;
            brief.modSlots = projection.modSlots;
            if (projection.compareStats != undefined) brief.compareStats = projection.compareStats;
        }
        return brief;
    }

    private static function useMatchesSlot(useName:String, useKey:String):Boolean {
        return useName == useKey || (useKey == "手枪2" && useName == "手枪");
    }

    private static function markDirty():Void {
        if (_root.存档系统 != undefined) org.flashNight.neur.Server.SaveManager.markDirtyForOwner(_root.存档系统);
    }

    /** 领域写已完成；通知失败不得把已提交的所有权转移误报为失败。 */
    private static function publishCommittedSlot(inventory:ArrayInventory,
                                                 slot:Number,
                                                 changeKind:String):Void {
        try {
            InventoryPanelService.invalidateExternalSlot("背包", slot);
        } catch (invalidationError) {
            // authority 已提交；下一次 snapshot 会按 inventory revision 重建缓存。
        }
        var recoverDispatch:Function = EventBus.getInstance().createDispatchRecoveryToken();
        try {
            inventory.publishTransactionChange(slot, changeKind);
        } catch (publishError) {
            // authority 已提交；只回退本次通知留下的内层 dispatch 槽。
            // 令牌不会抬高 depth，也不会清空可能存在的外层事件快照。
            recoverDispatch();
        }
    }

    /**
     * ArrayInventory 会把提交内部异常原子回滚并返回 false；
     * 此边界再隔离一次未来实现可能逸出的异常，确保交付/替换可撤销
     * custody，取回则继续保留 custody，不暴露半份所有权转移。
     */
    private static function tryTransactionWrite(inventory:ArrayInventory,
                                                slot:Number,
                                                item:Object):Boolean {
        if (inventory == null) return false;
        try {
            return inventory.transactionWrite(slot, item) === true;
        } catch (commitError) {
            return false;
        }
    }

    private static function fail(code:String):Object {
        return {success:false, error:code};
    }
}
