import org.flashNight.arki.item.ItemUtil;
import org.flashNight.arki.unit.Action.Skill.DrugInputService;
import org.flashNight.arki.unit.Action.Skill.ContextControlService;
import org.flashNight.arki.scene.StageReturnFlow;

/** 只读资源预检与真实输入拒绝反馈。不得调用释放许可函数（旧战技中含扣物品）。 */
class org.flashNight.arki.skill.SkillResourceService {
    private static var serial:Number = 0;
    private static var lastSound:Number = -10000;

    public static function state(value:String, reason:String, previous:Object):Object {
        if (previous != null && previous.state === value && previous.reason === reason) return previous;
        return {state:value, reason:reason};
    }
    public static function fixedCost(available:Number, minimum:Number, payment:Number, reason:String, previous:Object):Object {
        if (!isFinite(available) || !isFinite(minimum) || !isFinite(payment) || minimum < 0 || payment < 0)
            return state("unknown", "", previous);
        if (available < minimum) return state("blocked", reason, previous);
        return minimum > 0 && available - payment < minimum ? state("last", reason, previous) : state("ready", "", previous);
    }
    private static function combine(first:Object, second:Object):Object {
        if (first.state == "blocked") return first;
        if (second.state == "blocked") return second;
        if (first.state == "last") return first;
        if (second.state == "last") return second;
        return first.state == "unknown" || second.state == "unknown" ? state("unknown", "") : first;
    }
    /** Same contain authority as actual submit: backpack + all eight drug slots, plus explicit grenade fallback. */
    public static function itemState(name:String, grenadeFallback:Boolean, readItems:Object):Object {
        var key:String = name + (grenadeFallback ? ":grenade" : ":inventory");
        if (readItems != null && readItems[key] != undefined) return readItems[key];
        var result:Object = readItemState(name, grenadeFallback);
        if (readItems != null) readItems[key] = result;
        return result;
    }
    private static function readItemState(name:String, grenadeFallback:Boolean):Object {
        if (name == undefined || name == "") return state("unknown", "");
        var fallback:Number = 0;
        var grenade:Object = _root.物品栏.装备栏.getItem("手雷");
        if (grenadeFallback && grenade && grenade.name == name)
            fallback = isNaN(Number(grenade.value)) ? 1 : Math.max(0, Number(grenade.value));
        if (fallback >= 2) return state("ready", "");
        var threshold:Number = 2 - fallback;
        var quantity:Number = readQuantityCount(name, threshold);
        if ((quantity - quantity) == 0) {
            if (quantity >= threshold) return state("ready", "");
            if (fallback >= 1 || quantity >= 1) return state("last", "item");
            return state("blocked", "item");
        }
        // 装备强化度/异常值继续使用原 contain 语义；显示优化不重新定义资产校验。
        if (ItemUtil.singleContain(name, threshold) != null) return state("ready", "");
        if (fallback >= 1 || ItemUtil.singleContain(name, 1) != null) return state("last", "item");
        return state("blocked", "item");
    }
    /** 同一次显示采样只遍历一次每个容器，不构建可提交的位置映射。 */
    private static function readQuantityCount(name:String, limit:Number):Number {
        var quantity:Number;
        if (ItemUtil.isMaterial(name)) {
            quantity = _root.收集品栏.材料.getValue(name);
        } else if (ItemUtil.isInformation(name)) {
            quantity = _root.收集品栏.情报.getValue(name);
        } else {
            if (ItemUtil.isEquipment(name)) return Number.NaN;
            var total:Number = 0;
            var inventory:Object;
            var indexes:Array;
            var item:Object;
            for (var group:Number = 0; group < 2; group++) {
                inventory = group == 0 ? _root.物品栏.背包 : _root.物品栏.药剂栏;
                indexes = inventory.getIndexes();
                for (var i:Number = 0; i < indexes.length; i++) {
                    item = inventory.getItem(indexes[i]);
                    if (item.name != name) continue;
                    quantity = item.value;
                    // 非整数数量保留 contain 的逐项减法；浮点加总可能改变临界就绪状态。
                    if (typeof item.value != "number" || (quantity - quantity) != 0 || quantity < 0 || quantity % 1 != 0)
                        return Number.NaN;
                    // 背包满足后仍检查药剂栏首个同名项，保持旧 contain 的异常值边界。
                    if (total < limit) total += quantity;
                    if (total >= limit) break;
                }
            }
            return total < limit ? total : limit;
        }
        if ((quantity - quantity) != 0 || quantity < 0) return Number.NaN;
        return quantity < limit ? quantity : limit;
    }
    public static function quick(unit:Object, name:String, cost:Number, readItems:Object, previous:Object):Object {
        var result:Object = fixedCost(Number(unit.mp), cost, cost, "mp", previous);
        if ((name == "能量盾" || name == "新能量盾") && unit._name == _root.控制目标) result = combine(result, itemState("能量电池", false, readItems));
        return result;
    }
    public static function weapon(unit:Object, skill:Object, readItems:Object, previous:Object):Object {
        if (!skill || skill.isSubweaponControl === true) return state("unknown", "", previous);
        // 上下文控制没有普通战技资源事务；显示查询不调用业务许可或执行回调。
        if (skill.isContextControl === true) return state("ready", "", previous);
        // 猩红天秤等原子战技按缺口付款，零 MP 合法。不可套用配置中的固定消耗。
        if (skill.战技函数.原子释放 === true && skill.战技函数.固定资源消耗 !== true) return state("ready", "", previous);
        var cost:Number = Number(skill.消耗mp);
        var minimum:Number = cost;
        var payment:Number = cost;
        if (skill.战技函数 === _root.主动战技函数.空手.贯空天盖战技 && skill.战技函数 != undefined) {
            var equipment:Object = _root.物品栏.装备栏;
            var names:Array = ["咒针", "伸手及月"];
            if (equipment.getNameString("头部装备") == "登上明星") names.push("登上明星");
            if (equipment.getNameString("上装装备") == "贯空天盖上衣") names.push("回归枢机之光");
            var selected:String = names[Number(equipment.getItem("手部装备").value.当前战技)];
            // 旧业务先扣基础费用，之后要求剩余 >= 300，再扣 200；保持原规则，并规避 SWF v15 下 undefined >= 5 为 true 的反转。
            var cardinalCount:Number = Number(unit.回归枢机之光发射数);
            if (!(cardinalCount > 0)) cardinalCount = 0;
            if (selected == "回归枢机之光" && cardinalCount < 5) { minimum += 300; payment += 200; }
        }
        var result:Object = fixedCost(Number(unit.mp), minimum, payment, "mp", previous);
        if (skill.战技函数 != undefined && skill.战技函数 === _root.主动战技函数.长枪.调用射击发射其他弹药)
            result = combine(result, itemState(unit.其他消耗物品, true, readItems));
        // 通过技能路由调用能量盾的战技沿用相同材料门槛。
        if ((skill.名字 == "能量盾" || skill.名字 == "新能量盾") && unit._name == _root.控制目标) result = combine(result, itemState("能量电池", false, readItems));
        return result;
    }
    /** Previous is a detached display DTO; live stock and notices are always reread. */
    public static function snapshot(unit:Object, loadout:Object, previous:Object):Object {
        var readItems:Object = {};
        var oldSkills:Array = previous.skills, oldDrugs:Array = previous.drugs;
        var skills:Array = oldSkills.length == 12 ? null : [];
        var drugs:Array = oldDrugs.length == 4 ? null : [];
        var i:Number;
        var oldHint:Object;
        var hint:Object;
        for (i = 0; i < 12; i++) {
            var slot:Object = loadout.skills[i];
            oldHint = oldSkills[i];
            // Fixed native slots forbid management writes while remaining usable abilities.
            hint = slot.equipped === true && (slot.writeBlocked !== true || unit.__enemyActionRuntime.enabled === true)
                ? quick(unit, slot.skillKey, Number(slot.mp), readItems, oldHint) : state("unknown", "", oldHint);
            // combine() may select the shared same-snapshot item result instead.
            if (oldHint != null && oldHint.state === hint.state && oldHint.reason === hint.reason) hint = oldHint;
            if (skills == null && hint !== oldHint) skills = oldSkills.slice(0, i);
            if (skills != null) skills.push(hint);
        }
        for (i = 0; i < 4; i++) {
            var drug:Object = loadout.drugs[i];
            oldHint = oldDrugs[i];
            hint = drug.name == "" ? state("unknown", "", oldHint) : fixedCost(Number(drug.count), 1, 1, "item", oldHint);
            if (drugs == null && hint !== oldHint) drugs = oldDrugs.slice(0, i);
            if (drugs != null) drugs.push(hint);
        }
        if (skills == null) skills = oldSkills;
        if (drugs == null) drugs = oldDrugs;
        var notice:Object = unit.__skillResourceNotice;
        if (_root.暂停 || !(unit.hp > 0) || notice == null || getTimer() - notice.at > 600
                || notice.world !== StageReturnFlow.worldIdentity(_root.gameworld)) {
            // Retire display-only messages as well as hiding them: a coalesced pause packet
            // may arrive before the denial, so the receiver has not necessarily seen its serial.
            delete unit.__skillResourceNotice;
            notice = null;
        }
        var oldWeapon:Object = previous.weapon;
        var weaponHint:Object = weapon(unit, ContextControlService.resolve(unit, unit.攻击模式), readItems, oldWeapon);
        if (oldWeapon != null && oldWeapon.state === weaponHint.state && oldWeapon.reason === weaponHint.reason) weaponHint = oldWeapon;
        var switchBlocked:Boolean = !DrugInputService.hasBankStock(_root, 1 - Number(loadout.bank));
        var feedback:Object = null;
        if (notice != null) {
            var oldFeedback:Object = previous.feedback;
            feedback = oldFeedback != null && oldFeedback.serial === notice.serial && oldFeedback.kind === notice.kind
                && oldFeedback.slot === notice.slot && oldFeedback.reason === notice.reason ? oldFeedback
                : {serial:notice.serial, kind:notice.kind, slot:notice.slot, reason:notice.reason};
        }
        if (previous != null && previous.skills === skills && previous.drugs === drugs && previous.weapon === weaponHint
                && previous.switchBlocked === switchBlocked && previous.feedback === feedback) return previous;
        return {skills:skills, drugs:drugs, weapon:weaponHint, switchBlocked:switchBlocked, feedback:feedback};
    }
    public static function begin(unit:Object, kind:String, slot:Number):Void {
        if (unit) unit.__skillResourceAttempt = {kind:kind, slot:slot, reason:""};
    }
    /** Only called at the real rejection branch; projections never publish or play sounds. */
    public static function reject(unit:Object, reason:String):Boolean {
        var attempt:Object = unit.__skillResourceAttempt;
        if (attempt != null) attempt.reason = reason;
        return false;
    }
    public static function finish(unit:Object):Void {
        var attempt:Object = unit.__skillResourceAttempt;
        delete unit.__skillResourceAttempt;
        if (attempt == null || attempt.reason == "" || unit._name != _root.控制目标 || _root.暂停 || !(unit.hp > 0)) return;
        var now:Number = getTimer();
        unit.__skillResourceNotice = {serial:++serial, at:now, world:StageReturnFlow.worldIdentity(_root.gameworld),
            kind:attempt.kind, slot:attempt.slot, reason:attempt.reason};
        // Empty-bank navigation only flashes its seal. Resource denials share one audio budget.
        if (attempt.reason != "empty" && now - lastSound >= 1000 && typeof _root.播放音效 == "function") {
            lastSound = now;
            _root.播放音效("message_ui.wav");
        }
    }
    public static function notify(unit:Object, kind:String, slot:Number, reason:String):Void {
        begin(unit, kind, slot); reject(unit, reason); finish(unit);
    }
}
