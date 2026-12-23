/** Headless owner of the existing detailed Buff bar order and primary timers. */
class org.flashNight.arki.hud.PlayerHudBuffProjection {
    private static var MAX_MODS_PER_BUFF:Number = 8;
    private static var MAX_MODS_PER_SNAPSHOT:Number = 64;
    private var manager:Object;
    private var entries:Array;
    private var generation:Number;
    private var snapshotRows:Array;
    private var metadataCost:Number = 0;
    private var detailsEnabled:Boolean = false;
    private var visualsEnabled:Boolean = false;
    private var modsRemaining:Number = 0;
    public function PlayerHudBuffProjection() { entries = []; generation = 0; snapshotRows = []; }
    private var deckDetails:Boolean = false;
    public function setDeckDetails(value:Boolean):Void {
        if (deckDetails != value) { deckDetails = value; snapshotRows = []; }
    }
    public function setDetailsEnabled(value:Boolean):Void {
        value = value === true;
        if (detailsEnabled === value) return;
        detailsEnabled = value;
        snapshotRows = [];
    }
    public function setVisualsEnabled(value:Boolean):Void {
        value = value === true;
        if (visualsEnabled === value) return;
        visualsEnabled = value;
        snapshotRows = [];
        overloadRows = null;
        overloadBase = null;
        overloadOwner = null;
    }
    public function initialize(value:Object):Void {
        if (value === manager) return;
        deinitialize();
        manager = value;
        generation++;
        if (manager == null) return;
        var initial:Array = manager.getAllMetaBuffs();
        for (var i:Number = 0; i < initial.length; i++) addIcon(String(initial[i].__regId), initial[i]);
        manager.eventDispatcher.subscribe("add", addIcon, this);
        manager.eventDispatcher.subscribe("remove", removeIcon, this);
    }
    public function deinitialize():Void {
        var dispatcher:Object = manager.eventDispatcher;
        if (dispatcher != null && !dispatcher.isDestroyed()) {
            dispatcher.unsubscribe("add", addIcon, this);
            dispatcher.unsubscribe("remove", removeIcon, this);
        }
        manager = null;
        entries.length = 0;
        metadataCost = 0;
        snapshotRows = [];
        overloadRows = null;
        overloadBase = null;
        overloadOwner = null;
    }
    public function update():Void { }
    public function addIcon(id:String, buff:Object):Void {
        // Cold binding enumerates MetaBuffs only. Apply the same rule to live
        // add events so internal numeric Pods cannot appear as anonymous cards.
        if (typeof buff.isPod == "function" && buff.isPod()) return;
        for (var i:Number = 0; i < entries.length; i++) if (entries[i].id == id) return;
        var info:Object = readInfo(buff);
        var fallbackIcon:String = inferFallbackIcon(id, buff, info);
        var presentation:Object = readPresentation(buff);
        var cost:Number = (info == null ? 0 : info.name.length + info.description.length + 64) +
            presentation.activeLabel.length + presentation.inactiveLabel.length;
        // Bound optional display metadata independently of the transport's 128 KiB ceiling.
        // Existing entries retain their metadata and slot identity under pressure.
        if (metadataCost + cost > 4096) {
            info = null;
            presentation.activeLabel = "";
            presentation.inactiveLabel = "";
            cost = 0;
        }
        metadataCost += cost;
        var group:Object = null;
        if (presentation.groupId.length > 0)
            group = {id:generation + ":" + presentation.groupId, primary:presentation.primary};
        entries.push({id:id, wireId:generation + ":" + id, buff:buff, info:info, fallbackIcon:fallbackIcon, cost:cost,
            group:group, activation:presentation.activation, mods:presentation.mods,
            activeLabel:presentation.activeLabel, inactiveLabel:presentation.inactiveLabel});
    }
    private function readIcon(entry:Object):String {
        var explicit:String = bounded(entry.buff.hudInfo.icon, 64);
        return explicit.length > 0 ? explicit : entry.fallbackIcon;
    }
    private function inferFallbackIcon(id:String, buff:Object, info:Object):String {
        var role:String = buff.hudInfo != null ? buff.hudInfo.role : null;
        if (role == "poison") return "debuff_poison";
        if (role == "eres") return "buff_res_energy";

        if (id == "poison") return "debuff_poison";
        if (id.indexOf("剑圣腕刃") >= 0) return "buff_set_blademaster_wrist";
        if (id.indexOf("剑圣装甲鞋") >= 0) return "buff_speed_move";
        if (id.indexOf("debuff_剑圣扫描标记") == 0) return "debuff_scan_mark";
        if (id.indexOf("debuff_蜘蛛网") == 0 || id.indexOf("debuff_伸手及月") == 0) return "debuff_slow_root";
        if (id.indexOf("狮子之力") >= 0) return "buff_skill_lion_might";
        if (id.indexOf("灰蛊霰弹蚀刻_") == 0) return "debuff_etch_bomb";
        if (id.indexOf("破韧易伤聚合器_") == 0 || id.indexOf("debuff_cf6Elder:") == 0 || id.indexOf("debuff_titanium61:") == 0) return "debuff_vulnerable";
        if (id.indexOf("摇滚") >= 0 || id.indexOf("音符") >= 0) return "buff_music_rhythm";
        if (id.indexOf("光剑天秤") >= 0) return "buff_atk_damage";
        if (id.indexOf("skill.meleeBrace") == 0) return "buff_def_toughness";
        if (id.indexOf("skill.crocStrike") == 0) return "buff_atk_unarmed";
        if (id.indexOf("尸母暴怒") >= 0) return "buff_enemy_rage";
        if (id.indexOf("unified61:core") == 0) return "buff_set_unified61_assist";
        if (id.indexOf("unified61:buffer") == 0) return "buff_set_unified61_shield";
        if (id.indexOf("技能_能量盾抗性") == 0) return "buff_res_energy";
        if (id.indexOf("铁布衫") == 0) return "buff_def_armor";
        if (id.indexOf("兴奋剂") == 0) return "buff_speed_move";
        if (id.indexOf("霸体减伤") >= 0) return "buff_def_superarmor";
        if (id.indexOf("debuff_麻痹") == 0) return "debuff_paralysis";
        if (id.indexOf("debuff_灼烧") == 0) return "debuff_burn";
        if (id.indexOf("debuff_冰冻") == 0) return "debuff_freeze";
        if (id.indexOf("毒涂装") >= 0) return "buff_weapon_poison_coat";
        if (id.indexOf("潜行") >= 0) return "buff_stealth_aim";

        if (typeof buff.getChildBuffCount == "function" && typeof buff.getChildBuff == "function") {
            var childCount:Number = Math.min(8, Number(buff.getChildBuffCount()));
            var allRes:Boolean = childCount > 0;
            var allResDown:Boolean = childCount > 0;
            var firstResKey:String = "";
            var multiRes:Boolean = false;
            var firstProp:String = "";
            var firstCalc:String = "";
            var firstVal:Number = 0;

            for (var i:Number = 0; i < childCount; i++) {
                var child:Object = buff.getChildBuff(i);
                if (child == null || typeof child.getTargetProperty != "function") {
                    allRes = false;
                    continue;
                }
                var prop:String = bounded(child.getTargetProperty(), 48);
                var calc:String = typeof child.getCalculationType == "function" ? bounded(child.getCalculationType(), 24) : "";
                var val:Number = typeof child.getValue == "function" ? Number(child.getValue()) : 0;
                if (firstProp.length == 0 && prop.length > 0) {
                    firstProp = prop;
                    firstCalc = calc;
                    firstVal = val;
                }
                if (prop.indexOf("魔法抗性.") == 0) {
                    var suffix:String = prop.substr(5);
                    if (firstResKey.length == 0) firstResKey = suffix;
                    else if (firstResKey != suffix) multiRes = true;
                    var isDown:Boolean = (calc == "multiply" || calc == "mult_negative" || calc == "mult_positive")
                        ? (val < 1)
                        : ((calc == "add" || calc == "percent" || calc == "add_negative" || calc == "add_positive") ? (val < 0) : false);
                    if (!isDown) allResDown = false;
                } else {
                    allRes = false;
                }
            }

            if (allRes) {
                if (allResDown) return "debuff_res_down";
                if (multiRes) return "buff_res_all";
                if (firstResKey == "基础") return "buff_res_energy";
                if (firstResKey == "电") return "buff_res_electric";
                if (firstResKey == "热") return "buff_res_heat";
                if (firstResKey == "冷") return "buff_res_cold";
                if (firstResKey == "波") return "buff_res_wave";
                if (firstResKey == "蚀") return "buff_res_erosion";
                if (firstResKey == "毒") return "buff_res_poison";
                if (firstResKey == "冲") return "buff_res_impact";
                return "buff_res_all";
            }

            if (firstProp.length > 0) {
                var isNeg:Boolean = (firstCalc == "multiply" || firstCalc == "mult_positive" || firstCalc == "mult_negative")
                    ? (firstVal < 1)
                    : (firstVal < 0);
                if (firstProp == "伤害加成" || firstProp == "攻击力" || firstProp == "攻击") return "buff_atk_damage";
                if (firstProp == "空手攻击力") return "buff_atk_unarmed";
                if (firstProp == "刀属性.power" || firstProp == "长枪属性.power" || firstProp == "手枪属性.power" || firstProp == "手枪2属性.power") return "buff_atk_weapon_power";
                if (firstProp == "暴击率") return "buff_crit_rate";
                if (firstProp == "防御力") return isNeg ? "debuff_def_down" : "buff_def_armor";
                if (firstProp == "韧性系数" || firstProp == "韧性加成") return "buff_def_toughness";
                if (firstProp == "damageTakenMultiplier") {
                    var isVuln:Boolean = (firstCalc == "add" || firstCalc == "percent" || firstCalc == "add_positive") ? (firstVal > 0) : (firstVal > 1);
                    return isVuln ? "debuff_vulnerable" : "buff_def_superarmor";
                }
                if (firstProp == "行走X速度" || firstProp == "移动速度" || firstProp == "起跳速度") return isNeg ? "debuff_slow_root" : "buff_speed_move";
                if (firstProp == "躲闪率" || firstProp == "闪避加成") return "buff_evasion";
            }
        }

        var pol:String = (info != null) ? info.polarity : (buff.hudInfo != null ? buff.hudInfo.polarity : null);
        if (pol == "harm" || id.indexOf("debuff_") == 0) return "debuff_vulnerable";
        return "buff_generic_compound";
    }
    private function bounded(value, limit:Number):String {
        if (typeof value != "string") return "";
        var result:String = value.substr(0, limit);
        var last:Number = result.charCodeAt(result.length - 1);
        if (last > 55295 && last < 56320) result = result.substr(0, result.length - 1);
        return result;
    }
    private function readPresentation(buff:Object):Object {
        var source:Object = buff.hudPresentation;
        var activation:Object = source.activation;
        if (activation != null && (typeof activation.isActive != "function" ||
            typeof activation.getRemaining != "function" || typeof activation.getDuration != "function")) activation = null;
        return {groupId:bounded(source.groupId, 64), primary:source.primary === true,
            activation:activation, mods:source.mods === true,
            activeLabel:bounded(source.activeLabel, 16), inactiveLabel:bounded(source.inactiveLabel, 16)};
    }
    private function readStacks(buff:Object):Number {
        var stacks:Number = Number(buff.hudInfo.stacks);
        if (!isFinite(stacks) || stacks < 1 || stacks > 999 || stacks != Math.floor(stacks)) return 0;
        return stacks;
    }
    private function readInfo(buff:Object):Object {
        var source:Object = buff.hudInfo;
        var name:String = bounded(source.name, 32);
        var description:String = bounded(source.description, 96);
        var polarity:String = source.polarity;
        if (polarity != "benefit" && polarity != "harm") polarity = "neutral";
        var stacks:Number = readStacks(buff);
        if (name.length == 0 && typeof buff.getChildBuffCount == "function") {
            var properties:String = "";
            var count:Number = Math.min(4, buff.getChildBuffCount());
            for (var i:Number = 0; i < count; i++) {
                var child:Object = buff.getChildBuff(i);
                if (typeof child.getTargetProperty != "function") continue;
                var property:String = bounded(child.getTargetProperty(), 24);
                if (property == "damageTakenMultiplier") property = "受到的伤害";
                if (property == "行走X速度") property = "移动速度";
                if (property.length > 0) properties += (properties.length > 0 ? "、" : "") + property;
            }
            name = count == 1 && properties.length > 0 ? bounded(properties, 32) : "复合状态";
            description = properties.length > 0 ? bounded("影响属性：" + properties + "。强度以当前角色属性为准。", 96) : "由效果条件维持的状态。";
        }
        if (name.length == 0) return null;
        return {name:name, description:description, polarity:polarity, stacks:stacks};
    }
    public function removeIcon(id:String):Void {
        for (var i:Number = 0; i < entries.length; i++) {
            if (entries[i].id == id) { metadataCost -= entries[i].cost; entries.splice(i, 1); return; }
        }
    }
    private function readIncarnation(entry:Object):String {
        if (typeof entry.buff.getId != "function") return entry.wireId;
        var id:String = bounded(entry.buff.getId(), 48);
        return id.length > 0 ? id : entry.wireId;
    }
    private function readActivation(entry:Object):Object {
        var component:Object = entry.activation;
        if (component == null) return null;
        var active:Boolean = component.isActive() === true;
        var remain:Number = active ? Number(component.getRemaining()) : 0;
        var total:Number = Number(component.getDuration());
        if (!isFinite(remain) || remain < 0) remain = 0;
        if (!isFinite(total) || total < 0) total = 0;
        var result:Object = {active:active, remaining:remain, total:total};
        if (entry.activeLabel.length > 0) result.activeLabel = entry.activeLabel;
        if (entry.inactiveLabel.length > 0) result.inactiveLabel = entry.inactiveLabel;
        return result;
    }
    private function readMods(entry:Object):Array {
        if (!entry.mods || typeof entry.buff.getId != "function" ||
            typeof manager.getInjectedPodIds != "function" || typeof manager.getBuffById != "function") return null;
        var ids:Array = manager.getInjectedPodIds(entry.buff.getId());
        if (ids.length > MAX_MODS_PER_BUFF || ids.length > modsRemaining) return null;
        var result:Array = [];
        for (var i:Number = 0; i < ids.length; i++) {
            var pod:Object = manager.getBuffById(String(ids[i]));
            if (pod == null || typeof pod.getTargetProperty != "function" ||
                typeof pod.getCalculationType != "function" || typeof pod.getValue != "function") return null;
            if (typeof pod.isActive == "function" && !pod.isActive()) continue;
            var property:String = bounded(pod.getTargetProperty(), 32);
            var calc:String = bounded(pod.getCalculationType(), 24);
            var value:Number = Number(pod.getValue());
            if (property.length == 0 || calc.length == 0 || !isFinite(value)) return null;
            result.push({property:property, calc:calc, value:value});
        }
        modsRemaining -= result.length;
        return result;
    }
    private function sameDetail(previous, current):Boolean {
        if (previous === current) return true;
        if (previous == null || current == null) return previous == null && current == null;
        if (typeof previous != "object" || typeof current != "object") return false;
        if (previous instanceof Array || current instanceof Array) {
            if (!(previous instanceof Array) || !(current instanceof Array) || previous.length != current.length) return false;
            for (var i:Number = 0; i < current.length; i++) if (!sameDetail(previous[i], current[i])) return false;
            return true;
        }
        var count:Number = 0;
        var name:String;
        for (name in current) {
            if (!current.hasOwnProperty(name)) continue;
            if (!previous.hasOwnProperty(name) || !sameDetail(previous[name], current[name])) return false;
            count++;
        }
        for (name in previous) if (previous.hasOwnProperty(name)) count--;
        return count == 0;
    }
    private var overloadRows:Array;
    private var overloadBase:Array;
    private var overloadOwner:Object;
    private var overloadRemaining:Number;
    private var overloadEnergy:Number;

    public function snapshotFor(unit:Object):Array {
        var rows:Array = snapshotWithOverload(unit);
        var ref:Object = unit.__communeHeatOwner;
        if (ref == null || ref.heatDisposed || !ref.magicBuffActive || ref.heatItem !== unit.刀
            || ref.heatVersion !== unit.version || ref.自机 !== unit || rows.length >= 256) return rows;
        var total:Number = Number(ref.magicBuffFrames);
        var left:Number = Number(ref.magicBuffEndFrame) - Number(_root.帧计时器.当前帧数);
        if (!isFinite(total) || total <= 0 || !isFinite(left) || left < 0) return rows;
        // 仅投影装备热窗。旧周期在 now > end 时清除，最后一帧仍然生效。
        var hot:Object = {id:"公社爆燃钻矛", timed:true, total:total, remaining:Math.min(total, Math.max(1, left)),
            info:{name:"灼热运转", description:"公社爆燃钻矛正在散热，兵器攻击转为魔法·热。",
                polarity:"benefit", stacks:0}};
        if (visualsEnabled) hot.icon = "buff_weapon_commune_heat";
        return rows.concat([hot]);
    }
    private function snapshotWithOverload(unit:Object):Array {
        var base:Array = snapshot();
        var ref:Object = unit.__deadHandOwner;
        if (!ref || ref.已卸载 || !ref.超载模式 || ref.武器条目 !== unit.刀 || ref.版本号 !== unit.version || base.length >= 256) {
            overloadRows = null; overloadBase = null; overloadOwner = null;
            return base;
        }
        var left:Number = Math.max(0, ref.超载结束帧 - Number(_root.帧计时器.当前帧数));
        var energy:Number = ref.超载能量;
        if (!isFinite(left) || !isFinite(energy)) return base;
        if (overloadOwner === ref && overloadBase === base && overloadRemaining === left && overloadEnergy === energy) return overloadRows;
        overloadOwner = ref; overloadBase = base; overloadRemaining = left; overloadEnergy = energy;
        var overloadRow:Object = {id:"死者之手", timed:true, total:ref.超载持续帧数, remaining:left,
            info:{name:"死者之手 · 超载", description:"剩余能量 " + energy + "/" + ref.超载上限 + "。再次发动战技可释放终结雷电。",
                polarity:"benefit", stacks:0}};
        if (visualsEnabled) overloadRow.icon = "buff_weapon_deadhand_overload";
        overloadRows = base.concat([overloadRow]);
        return overloadRows;
    }

    public function snapshot():Array {
        var previous:Array = snapshotRows;
        var rows:Array = previous.length == entries.length ? null : [];
        modsRemaining = MAX_MODS_PER_SNAPSHOT;
        for (var i:Number = 0; i < entries.length; i++) {
            var entry:Object = entries[i];
            var timer:Object = entry.buff.getPrimaryTimer();
            var total:Number = timer == null ? 0 : Number(timer.getTotal());
            var remain:Number = timer == null ? 0 : Number(timer.getRemaining());
            if (!isFinite(total) || total < 0) total = 0;
            if (!isFinite(remain)) remain = 0;
            remain = Math.max(0, remain);
            var timed:Boolean = timer != null;
            var incarnation:String = "";
            var activation:Object = null;
            var mods:Array = null;
            if (detailsEnabled) {
                incarnation = readIncarnation(entry);
                activation = readActivation(entry);
                mods = readMods(entry);
            }
            var row:Object = previous[i];
            var detailsChanged:Boolean = detailsEnabled && row != null &&
                (row.incarnation !== incarnation || !sameDetail(row.group, entry.group) ||
                !sameDetail(row.activation, activation) || !sameDetail(row.mods, mods));
            var stacks:Number = entry.info == null ? 0 : readStacks(entry.buff);
            var stacksChanged:Boolean = entry.info != null && row != null &&
                (row.info == null || row.info.stacks !== stacks);
            var icon:String = visualsEnabled ? readIcon(entry) : "";
            var prevIcon:String = row != null && row.icon != null ? row.icon : "";
            var iconChanged:Boolean = visualsEnabled && row != null && prevIcon !== icon;
            if (row == null || row.id !== entry.wireId || row.timed !== timed ||
                row.total !== total || row.remaining !== remain || detailsChanged || stacksChanged || iconChanged) {
                // Copy only after the first changed row. The old array and its rows
                // stay immutable for pending packets and forced resynchronization.
                if (rows == null) rows = previous.slice(0, i);
                row = {id:entry.wireId, timed:timed, total:total, remaining:remain};
                if (visualsEnabled && icon.length > 0) row.icon = icon;
                if (entry.info != null) {
                    row.info = {name:entry.info.name, description:entry.info.description,
                        polarity:entry.info.polarity, stacks:stacks};
                }
                if (deckDetails) {
                    var origin:Object = entry.buff.hudInfo.source;
                    if (origin != null && (origin.kind == "drug" || origin.kind == "inventory" || origin.kind == "skill")) row.source = origin;
                    if (entry.buff.hudInfo.role == "eres") row.role = "eres";
                }
                if (detailsEnabled) {
                    row.incarnation = incarnation;
                    if (entry.group != null) row.group = entry.group;
                    if (activation != null) row.activation = activation;
                    if (mods != null) row.mods = mods;
                }
            }
            if (rows != null) rows.push(row);
        }
        if (rows != null) snapshotRows = rows;
        return snapshotRows;
    }
}
