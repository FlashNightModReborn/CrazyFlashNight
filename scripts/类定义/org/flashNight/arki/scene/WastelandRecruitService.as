import org.flashNight.gesh.object.PersistedSnapshot;
import org.flashNight.arki.merc.MercLibrary;
import org.flashNight.arki.item.BaseItem;

/** 招募局的运行时边界；毕业写入只发生在书架返回原角色后的事务内。 */
class org.flashNight.arki.scene.WastelandRecruitService {
    public static function isBook(bookId:String):Boolean {
        return bookId === org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID;
    }
    public static function current():Object {
        var run:Object = _root._saveExt.bookRun;
        return isBook(run.bookId) && run.slot === String(_root.savePath) ? run : null;
    }
    public static function skillAllowed(name:String):Boolean {
        return current() == null;
    }
    public static function recruitSkills(actor:Object):Array {
        var result:Array = [];
        if (actor == null) return result;
        org.flashNight.arki.scene.WastelandRecruitRules.ensureSkillState(actor);
        var names:Array = org.flashNight.arki.scene.WastelandRecruitRules.SKILL_NAMES;
        for (var i:Number = 0; i < names.length; i++) {
            var name:String = names[i], meta:Object = _root.技能表对象[name];
            if (meta == null) continue;
            var current:Number = Number(actor.skills[name] || 0);
            var learnCost:Number = Number(meta.UnlockSP) * 100, upgradeCost:Number = Number(meta.UpgradeSP) * 100;
            result.push({name:name, level:current, maxLevel:Number(meta.MaxLevel), unlockLevel:Number(meta.UnlockLevel),
                learnCost:learnCost, upgradeCost:upgradeCost, nextCost:current == 0 ? learnCost : upgradeCost,
                unlocked:Number(actor.level) >= Number(meta.UnlockLevel)});
        }
        return result;
    }
    private static function invalidSkill(reason:String):Object { return {success:false,error:"invalid_skills",detail:reason}; }
    private static function invalidQuickSkill(reason:String):Object { return {success:false,error:"invalid_quick_skills",detail:reason}; }
    public static function planSkills(actor:Object, requested:Object, quick:Object):Object {
        if (actor == null || !(requested instanceof Array) || requested.length != 3
                || !(quick instanceof Array) || quick.length != 12) return invalidSkill("payload");
        org.flashNight.arki.scene.WastelandRecruitRules.ensureSkillState(actor);
        if (!org.flashNight.arki.scene.WastelandRecruitRules.validActor(actor)) return invalidSkill("actor");
        var names:Array = org.flashNight.arki.scene.WastelandRecruitRules.SKILL_NAMES;
        var desired:Object = {}, seen:Object = {}, nextSkills:Object = {}, cost:Number = 0;
        for (var i:Number = 0; i < requested.length; i++) {
            var entry:Object = requested[i];
            if (entry == null || typeof entry.name != "string" || seen["$" + entry.name] === true) return invalidSkill("entry");
            for (var field:String in entry) if (field !== "name" && field !== "level") return invalidSkill("fields:" + field);
            var known:Boolean = false;
            for (var n:Number = 0; n < names.length; n++) if (entry.name === names[n]) known = true;
            if (!known) return invalidSkill("name:" + entry.name);
            seen["$" + entry.name] = true;
            var meta:Object = _root.技能表对象[entry.name];
            if (meta == null || !org.flashNight.arki.scene.WastelandRecruitRules.whole(Number(meta.MaxLevel), 1, 10)
                    || !org.flashNight.arki.scene.WastelandRecruitRules.whole(Number(meta.UnlockLevel), 1, 20)
                    || !org.flashNight.arki.scene.WastelandRecruitRules.whole(Number(meta.UnlockSP), 0, 1000000)
                    || !org.flashNight.arki.scene.WastelandRecruitRules.whole(Number(meta.UpgradeSP), 0, 1000000)) return invalidSkill("metadata:" + entry.name);
            var current:Number = Number(actor.skills[entry.name] || 0), target:Number = Number(entry.level);
            if (!org.flashNight.arki.scene.WastelandRecruitRules.whole(target, 0, Number(meta.MaxLevel)) || target < current) return invalidSkill("level:" + entry.name);
            if (target > current && Number(actor.level) < Number(meta.UnlockLevel)) return {success:false,error:"level_locked"};
            if (target > 0) {
                if (current == 0) cost += Number(meta.UnlockSP) * 100 + (target - 1) * Number(meta.UpgradeSP) * 100;
                else cost += (target - current) * Number(meta.UpgradeSP) * 100;
                nextSkills[entry.name] = target;
            }
            desired[entry.name] = target;
        }
        for (i = 0; i < names.length; i++) if (seen["$" + names[i]] !== true) return invalidSkill("missing:" + names[i]);
        var nextQuick:Array = [], equipped:Object = {};
        for (i = 0; i < 12; i++) {
            if (typeof quick[i] != "string") return invalidQuickSkill("type:" + i);
            var quickName:String = quick[i];
            if (quickName !== "") {
                if (!org.flashNight.arki.scene.WastelandRecruitRules.whole(Number(desired[quickName]), 1, 10)
                        || equipped["$" + quickName] === true) return invalidQuickSkill("binding:" + i + ":" + quickName);
                equipped["$" + quickName] = true;
            }
            nextQuick.push(quickName);
        }
        return {success:true, cost:cost, skills:nextSkills, quickSkills:nextQuick};
    }
    public static function actorSkillLoadout(actor:Object):Object {
        if (actor == null) return null;
        org.flashNight.arki.scene.WastelandRecruitRules.ensureSkillState(actor);
        if (!org.flashNight.arki.scene.WastelandRecruitRules.validActor(actor)) return null;
        var rows:Array = new Array(80);
        for (var i:Number = 0; i < 80; i++) rows[i] = ["",0,false,"",true];
        var names:Array = org.flashNight.arki.scene.WastelandRecruitRules.SKILL_NAMES, rowIndex:Number = 0;
        for (i = 0; i < names.length; i++) {
            var name:String = names[i], level:Number = Number(actor.skills[name] || 0);
            if (level == 0) continue;
            var meta:Object = _root.技能表对象[name];
            if (meta == null || meta.Equippable !== true || typeof meta.Type != "string"
                    || !org.flashNight.arki.scene.WastelandRecruitRules.whole(level, 1, Number(meta.MaxLevel))) return null;
            var equipped:Boolean = false;
            for (var q:Number = 0; q < 12; q++) if (actor.quickSkills[q] === name) equipped = true;
            rows[rowIndex++] = [name,level,equipped,meta.Type,equipped];
        }
        return {skills:rows, passives:{}, quickSkills:actor.quickSkills.slice()};
    }
    public static function buildRuntimeSkills(skillState:Object):Array {
        var result:Array = [];
        if (!org.flashNight.arki.scene.WastelandRecruitRules.validSkillMap(skillState)
                || _root.主角函数 == null || !(_root.主角函数.人形怪技能表 instanceof Array)) return result;
        var catalog:Array = _root.主角函数.人形怪技能表, names:Array = org.flashNight.arki.scene.WastelandRecruitRules.SKILL_NAMES;
        for (var i:Number = 0; i < names.length; i++) {
            var name:String = names[i], level:Number = Number(skillState[name] || 0);
            if (level == 0) continue;
            var found:Boolean = false;
            for (var j:Number = 0; j < catalog.length; j++) if (catalog[j].技能名 === name) {
                var skill:Object = PersistedSnapshot.cloneData(catalog[j]);
                skill.技能等级 = level;
                delete skill.上次使用时间;
                result.push(skill); found = true; break;
            }
            if (!found) return [];
        }
        return result;
    }
    public static function initializeActor(run:Object):Boolean {
        var actor:Object = run.actor;
        _root.角色名 = actor.name; _root.性别 = actor.gender; _root.身高 = actor.height;
        _root.脸型 = _root.脸型库[actor.face]; _root.发型 = _root.发型库[actor.hair];
        _root.等级 = Number(actor.level || 1); _root.经验值 = Number(actor.experience || 0); _root.技能点数 = 0;
        _root.金钱 = 0; _root.虚拟币 = 0; _root.身价 = _root.基础身价值 * _root.等级; _root.difficultyMode = 0;
        if (run.mercEquipment != null) {
            for (var slot:String in run.mercEquipment) {
                var equipmentName:String = String(run.mercEquipment[slot] || "");
                if (equipmentName != "") _root.物品栏.装备栏.add(slot, BaseItem.create(equipmentName, 1));
            }
        } else {
            _root.物品栏.装备栏.add("上装装备", BaseItem.create("白色中山上装", 1));
            _root.物品栏.装备栏.add("下装装备", BaseItem.create("Andy工装裤", 1));
            _root.物品栏.装备栏.add("手枪", BaseItem.create("PPK", 1));
        }
        if (run.loadout instanceof Array) {
            for (var loadoutIndex:Number = 0; loadoutIndex < run.loadout.length; loadoutIndex++) {
                var supply:Object = run.loadout[loadoutIndex];
                if (supply != null && Number(supply.count) > 0) {
                    var supplyItem:BaseItem = BaseItem.create(String(supply.name), Number(supply.count), 1);
                    if (supplyItem != null) _root.物品栏.背包.add(-1, supplyItem, null);
                }
            }
        }
        var loadout:Object = actorSkillLoadout(actor);
        if (loadout == null) return false;
        _root.主角技能表 = loadout.skills; _root.主角被动技能 = loadout.passives;
        for (var quick:Number = 1; quick <= 12; quick++) _root["快捷技能栏" + quick] = loadout.quickSkills[quick - 1];
        org.flashNight.arki.skill.SkillLoadoutService.refreshFeaturePreferences();
        return true;
    }
    private static function growthCap():Number {
        var limit:Number = org.flashNight.arki.unit.PlayerGrowthRules.currentLimit();
        return org.flashNight.arki.unit.PlayerGrowthRules.whole(limit) && limit > 0 && limit < 20 ? limit : 20;
    }
    public static function shouldFinishAtCap():Boolean {
        var run:Object = current();
        if (run == null) return false;
        var level:Number = Number(_root.等级);
        if (org.flashNight.arki.unit.PlayerGrowthRules.isDeferred()) {
            var reachable:Number = org.flashNight.arki.unit.PlayerGrowthRules.reachableLevel(level, Number(_root.经验值), growthCap());
            if (org.flashNight.arki.unit.PlayerGrowthRules.whole(reachable)) level = reachable;
        }
        return org.flashNight.arki.scene.WastelandRecruitRules.canGraduate(run, level);
    }
    public static function noteAdvance():Void {
        var run:Object = current();
        if (run == null || run.outcome != "active") return;
        var next:Number = Number(run.nextMapIndex) + 1;
        if (next >= run.route.length) next = run.route.length - 1;
        run.nextMapIndex = next;
        _root.存档系统.markDirty();
    }
    public static function captureOutcome(run:Object):Void {
        if (!isBook(run.bookId) || run.slot !== String(_root.savePath)) return;
        if (typeof _root.提交经验成长 == "function") _root.提交经验成长(true);
        var level:Number = Number(_root.等级);
        var experience:Number = Math.max(0, Number(_root.经验值));
        var settled:Number = org.flashNight.arki.unit.PlayerGrowthRules.reachableLevel(level, experience, growthCap());
        if (org.flashNight.arki.unit.PlayerGrowthRules.whole(settled) && settled > level) level = settled;
        run.actor.level = level;
        run.actor.experience = experience;
        run.graduate = run.outcome == "victory" && run.debug !== true && run.actor.level === 20;
        var equipment:Object = {};
        var slots:Array = ["头部装备", "上装装备", "手部装备", "下装装备", "脚部装备", "颈部装备", "长枪", "手枪", "手枪2", "刀", "手雷"];
        for (var i:Number = 0; i < slots.length; i++) {
            var item:Object = _root.物品栏.装备栏.getItem(slots[i]);
            equipment[slots[i]] = item == null ? "" : String(item.name);
        }
        run.mercEquipment = equipment;
        if (run.graduate) run.graduateLevel = 20;
        if (run.outcome == "victory") captureLoot(run);
    }
    private static function inventorySnapshot():Object {
        var result:Object = {stacks:{}, gear:[]};
        var containers:Array = [_root.物品栏.背包, _root.物品栏.药剂栏];
        for (var c:Number = 0; c < containers.length; c++) {
            var inventory:Object = containers[c];
            if (inventory == null || typeof inventory.getIndexes != "function") continue;
            var indexes:Array = inventory.getIndexes();
            for (var i:Number = 0; i < indexes.length; i++) {
                var item:Object = inventory.getItem(indexes[i]);
                if (item == null || item.name == undefined) continue;
                if (typeof item.value == "number") {
                    result.stacks[item.name] = Number(result.stacks[item.name] || 0) + Number(item.value);
                } else if (typeof item.value == "object") {
                    result.gear.push({name:String(item.name), signature:String(item.name) + "#" + String(item.value.level), value:org.flashNight.gesh.object.PersistedSnapshot.cloneData(item.value)});
                }
            }
        }
        var collections:Array = [_root.收集品栏.材料, _root.收集品栏.情报];
        for (c = 0; c < collections.length; c++) {
            if (collections[c] == null || typeof collections[c].toObject != "function") continue;
            var values:Object = collections[c].toObject();
            for (var name:String in values) result.stacks[name] = Number(result.stacks[name] || 0) + Number(values[name]);
        }
        return result;
    }
    public static function noteStartingItems(run:Object):Void {
        if (!isBook(run.bookId) || run.startingItems != null) return;
        run.startingItems = inventorySnapshot();
    }
    private static function captureLoot(run:Object):Void {
        if (run.startingItems == null) { run.lootItems = []; run.lootMoney = 0; return; }
        var current:Object = inventorySnapshot(), rewards:Array = [];
        for (var name:String in current.stacks) {
            var acquired:Number = Number(current.stacks[name]) - Number(run.startingItems.stacks[name] || 0);
            var count:Number = Math.floor(acquired / 4);
            if (count > 0) rewards.push({name:name, value:count});
        }
        for (var i:Number = 0; i < current.gear.length; i++) {
            var gear:Object = current.gear[i], starting:Boolean = false;
            for (var j:Number = 0; j < run.startingItems.gear.length; j++) {
                if (run.startingItems.gear[j].signature === gear.signature) { starting = true; break; }
            }
            if (!starting && (run.seed + i) % 4 == 0) rewards.push({name:gear.name, value:gear.value});
        }
        run.lootItems = rewards;
        run.lootMoney = Math.max(0, Math.floor(Number(_root.金钱) / 4));
    }
    public static function captureCareer(run:Object):Void {
        if (!isBook(run.bookId) || run.actor == null || run.mercEquipment == null) return;
        if (_root._saveExt.wastelandRecruit == null) _root._saveExt.wastelandRecruit = {v:1, graduates:[]};
        if (_root._saveExt.wastelandRecruit.v !== 1 || !(_root._saveExt.wastelandRecruit.graduates instanceof Array)) return;
        _root._saveExt.wastelandRecruit.career = {
            actor:org.flashNight.gesh.object.PersistedSnapshot.cloneData(run.actor),
            equipment:org.flashNight.gesh.object.PersistedSnapshot.cloneData(run.mercEquipment)
        };
    }
    public static function recruitPrices():Array {
        var names:Array = ["普通hp药剂", "普通mp药剂", "抗生素", "肾上腺素", "净化药剂"];
        var result:Array = [];
        for (var i:Number = 0; i < names.length; i++) {
            var data:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(names[i]);
            if (data != null && Number(data.price) > 0) result.push({name:names[i], price:Number(data.price)});
        }
        return result;
    }
    public static function validLoadout(value:Object):Boolean {
        if (!(value instanceof Array) || value.length > 5) return false;
        var allowed:Object = {普通hp药剂:true, 普通mp药剂:true, 抗生素:true, 肾上腺素:true, 净化药剂:true};
        var seen:Object = {};
        for (var i:Number = 0; i < value.length; i++) {
            var entry:Object = value[i];
            if (entry == null || allowed[entry.name] !== true || seen["$" + entry.name] === true
                    || !org.flashNight.arki.scene.WastelandRecruitRules.whole(entry.count, 0, 5)) return false;
            seen["$" + entry.name] = true;
        }
        return true;
    }
    public static function loadoutCost(run:Object, newCareer:Boolean):Number {
        if (run == null || !validLoadout(run.loadout)) return NaN;
        var cost:Number = newCareer ? 1000 : 0;
        for (var i:Number = 0; i < run.loadout.length; i++) {
            var entry:Object = run.loadout[i], data:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(entry.name);
            if (data == null || !(Number(data.price) > 0)) return NaN;
            cost += Number(data.price) * Number(entry.count);
        }
        return cost;
    }
    public static function graduateDefinition(run:Object):Object {
        return run == null ? null : org.flashNight.arki.scene.WastelandRecruitRules.graduate(run, run.outcome, run.mercEquipment);
    }
    /** 只读预检：判断当前毕业生表是否还能接纳该毕业定义（重复 ID 允许幂等接受，满 64 拒绝）。 */
    public static function canAcceptGraduate(feature:Object, raw:Object):Boolean {
        if (raw == null) return false;
        if (feature == null) return true;
        if (feature.v !== 1 || !(feature.graduates instanceof Array)) return false;
        for (var i:Number = 0; i < feature.graduates.length; i++) {
            if (feature.graduates[i].id === raw.id) return true;
        }
        return feature.graduates.length < 64;
    }
    public static function settleGraduate(run:Object):Boolean {
        var raw:Object = graduateDefinition(run);
        if (raw == null) return false;
        if (_root._saveExt.wastelandRecruit == null) _root._saveExt.wastelandRecruit = {v:1, graduates:[]};
        var feature:Object = _root._saveExt.wastelandRecruit;
        if (feature.v !== 1 || !(feature.graduates instanceof Array)) return false;
        var duplicate:Boolean = false;
        for (var i:Number = 0; i < feature.graduates.length; i++) {
            if (feature.graduates[i].id === raw.id) { duplicate = true; break; }
        }
        if (!duplicate) {
            if (feature.graduates.length >= 64) return false;
            feature.graduates.push(PersistedSnapshot.cloneData(raw));
        }
        MercLibrary.refreshPool(undefined, undefined);
        _root.发布消息(duplicate ? "该幸存者已在可雇佣列表中。" : "招募完成：" + raw.name + "，20级，已加入可雇佣列表。可从佣兵面板雇佣。");
        return true;
    }
    public static function savedDefinitions():Array {
        var feature:Object = _root._saveExt.wastelandRecruit;
        var result:Array = [];
        if (feature == null || feature.v !== 1 || !(feature.graduates instanceof Array)) return result;
        var seen:Object = {};
        for (var i:Number = 0; i < feature.graduates.length && result.length < 64; i++) {
            var raw:Object = feature.graduates[i];
            if (raw == null || typeof raw.id != "string" || raw.id.indexOf("wasteland:bookrun_") != 0
                    || raw.id.length > 148 || seen["$" + raw.id] === true || typeof raw.name != "string"
                    || raw.name.length < 1 || raw.name.length > 24 || raw.level !== 20
                    || (raw.gender !== "男" && raw.gender !== "女") || typeof raw.height != "number"
                    || raw.height < 150 || raw.height > 200 || Math.floor(raw.height) != raw.height
                    || typeof raw.face != "number" || raw.face < 0 || raw.face > 1
                    || typeof raw.hair != "number" || raw.hair < 0 || raw.hair > 76
                    || (raw.skills != undefined && !org.flashNight.arki.scene.WastelandRecruitRules.validSkillMap(raw.skills))
                    || raw.equipment == null || typeof raw.equipment != "object") continue;
            seen["$" + raw.id] = true;
            result.push(PersistedSnapshot.cloneData(raw));
        }
        return result;
    }
}
