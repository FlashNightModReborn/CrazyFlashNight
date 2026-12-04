import org.flashNight.gesh.object.PersistedSnapshot;

/** 可复现的招募角色、路线、关卡和掉落规则；不读写玩家或存档。 */
class org.flashNight.arki.scene.WastelandRecruitRules {
    private static var MALE_NAMES:Array = ["林岳", "陈锋", "周野", "韩川", "许沉", "陆航", "赵启", "高远", "郑铎", "罗铮", "唐骁", "魏岚"];
    private static var FEMALE_NAMES:Array = ["林溪", "陈雨", "周宁", "韩梅", "许晴", "陆遥", "赵楠", "高月", "郑秋", "罗琳", "唐薇", "魏雪"];
    public static var SKILL_NAMES:Array = ["小跳", "兴奋剂", "铁布衫"];

    public static function whole(value, low:Number, high:Number):Boolean {
        return typeof value == "number" && isFinite(value) && !isNaN(value)
            && Math.floor(value) == value && value >= low && value <= high;
    }
    private static function next(state:Object):Number {
        state.value = (state.value * 48271) % 2147483647;
        return state.value / 2147483647;
    }
    private static function integer(state:Object, low:Number, high:Number):Number {
        return low + Math.floor(next(state) * (high - low + 1));
    }
    private static function validSeed(seed:Number):Boolean { return whole(seed, 1, 2147483646); }
    private static function actorForSeed(seed:Number):Object {
        if (!validSeed(seed)) seed = 1;
        var state:Object = {value:seed};
        var female:Boolean = integer(state, 0, 1) == 1;
        var names:Array = female ? FEMALE_NAMES : MALE_NAMES;
        var actor:Object = {name:names[integer(state, 0, names.length - 1)], gender:female ? "女" : "男",
            height:integer(state, female ? 150 : 160, female ? 185 : 200),
            face:integer(state, 0, 1), hair:integer(state, 0, 76), level:1, experience:0};
        ensureSkillState(actor);
        return actor;
    }
    public static function ensureSkillState(actor:Object):Void {
        if (actor.skills == undefined) actor.skills = {};
        if (actor.quickSkills == undefined) {
            actor.quickSkills = [];
            for (var i:Number = 0; i < 12; i++) actor.quickSkills.push("");
        }
    }
    public static function draft(seed:Number):Object { return actorForSeed(seed); }
    public static function createRun(route:Array, slot:String, origin:String, startedAt:Number, seed:Number, career:Object):Object {
        if (!org.flashNight.arki.scene.WastelandRecruitDefinition.validRoute(route)
                || typeof slot != "string" || slot.indexOf("bookrun_") != 0 || slot.length > 128
                || typeof origin != "string" || origin == "" || origin == slot || !whole(startedAt, 1, 9007199254740991)) return null;
        if (!validSeed(seed)) seed = 1 + Math.floor(Math.random() * 2147483645);
        var actor:Object = career != null && career.actor != null
            ? org.flashNight.gesh.object.PersistedSnapshot.cloneData(career.actor) : actorForSeed(seed);
        ensureSkillState(actor);
        if (!validActor(actor)) return null;
        var run:Object = {v:2, bookId:org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID,
            slot:slot, originSlot:origin, seed:seed, startedAt:startedAt, outcome:"active",
            route:route.slice(), actor:actor, nextMapIndex:0, graduate:false, debug:false, loadout:[]};
        if (career != null && career.equipment != null) run.mercEquipment = org.flashNight.gesh.object.PersistedSnapshot.cloneData(career.equipment);
        return run;
    }
    public static function validSkillMap(value:Object):Boolean {
        if (value == null || typeof value != "object" || value instanceof Array) return false;
        var allowed:Object = {小跳:true, 兴奋剂:true, 铁布衫:true};
        for (var name:String in value) if (allowed[name] !== true || !whole(value[name], 1, 10)) return false;
        return true;
    }
    public static function validActor(actor:Object):Boolean {
        var valid:Boolean = actor != null && typeof actor.name == "string" && actor.name.length > 0 && actor.name.length <= 24
            && (actor.gender === "男" || actor.gender === "女") && whole(actor.height, 150, 200)
            && whole(actor.face, 0, 1) && whole(actor.hair, 0, 76)
            && whole(actor.level, 1, 20) && typeof actor.experience == "number"
            && isFinite(actor.experience) && actor.experience >= 0 && actor.experience <= 9007199254740991
            && Math.floor(actor.experience) == actor.experience;
        if (!valid) return false;
        if (actor.skills == undefined && actor.quickSkills == undefined) return true;
        if (!validSkillMap(actor.skills) || !(actor.quickSkills instanceof Array) || actor.quickSkills.length != 12) return false;
        var equipped:Object = {};
        for (var i:Number = 0; i < 12; i++) {
            var name:String = actor.quickSkills[i];
            if (name === "") continue;
            if (name !== "小跳" && name !== "兴奋剂" && name !== "铁布衫") return false;
            if (!whole(actor.skills[name], 1, 10) || equipped["$" + name] === true) return false;
            equipped["$" + name] = true;
        }
        return true;
    }
    public static function sameRun(a:Object, b:Object):Boolean {
        return a != null && b != null && a.bookId === org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID
            && b.bookId === a.bookId && typeof a.slot == "string" && a.slot.indexOf("bookrun_") == 0
            && a.slot === b.slot && a.originSlot === b.originSlot && a.originSlot !== a.slot
            && validSeed(a.seed) && a.seed === b.seed && whole(a.startedAt, 1, 9007199254740991)
            && a.startedAt === b.startedAt;
    }
    public static function validRun(run:Object):Boolean {
        if (!sameRun(run, run) || !org.flashNight.arki.scene.WastelandRecruitDefinition.validRoute(run.route)
                || !validActor(run.actor) || !whole(run.nextMapIndex, 0, run.route.length) || typeof run.graduate != "boolean") return false;
        return run.outcome == "active" || run.outcome == "victory" || run.outcome == "failure"
            || run.outcome == "defeat" || run.outcome == "retreat" || run.outcome == "abandoned";
    }
    /** Host 分别从原槽和独立子槽读档。旧版首次进场会改写子槽时刻，恢复时只修正读出的副本。 */
    public static function checkpointRun(enrolled:Object, saved:Object):Object {
        if (!validRun(enrolled) || !validRun(saved) || enrolled.v !== saved.v
                || enrolled.outcome !== "active" || saved.outcome !== "active"
                || !PersistedSnapshot.sameData(enrolled.route, saved.route)
                || !PersistedSnapshot.sameData(enrolled.actor, saved.actor)) return null;
        if (sameRun(enrolled, saved)) return PersistedSnapshot.cloneData(saved);
        if (enrolled.v !== 1
                || enrolled.debug !== false || saved.debug !== false
                || enrolled.graduate !== false || saved.graduate !== false
                || saved.started !== true || saved.clockVersion !== 1
                || !whole(saved.playTimeMs, 0, 9007199254740991)
                || saved.startedAt <= enrolled.startedAt) return null;
        var restored:Object = PersistedSnapshot.cloneData(saved);
        restored.startedAt = enrolled.startedAt;
        return sameRun(enrolled, restored) ? restored : null;
    }
    private static function experienceTo(level:Number):Number {
        var total:Number = 0;
        for (var i:Number = 1; i < level; i++) total += 13 * i * i * i * i + 500;
        return total;
    }
    private static function itemLevel(name:String):Number {
        var data:Object = org.flashNight.arki.item.ItemUtil.getRawItemData(name);
        return data == null || data.data == null ? NaN : Number(data.data.level);
    }
    private static function lootFor(state:Object, levelCap:Number):String {
        var config:Object = org.flashNight.arki.scene.WastelandRecruitDefinition.get();
        var pool:Array = [], bestLevel:Number = 0, tiers:Array = config.lootTiers.concat(config.utilityLootTiers);
        for (var t:Number = 0; t < tiers.length; t++) {
            for (var i:Number = 0; i < tiers[t].items.length; i++) {
                var name:String = tiers[t].items[i], level:Number = itemLevel(name);
                if (!isFinite(level)) level = Number(tiers[t].maxLevel);
                if (level > levelCap || level < bestLevel) continue;
                if (level > bestLevel) { pool = []; bestLevel = level; }
                pool.push(name);
            }
        }
        return pool.length == 0 ? "" : pool[integer(state, 0, pool.length - 1)];
    }
    private static function enemyWithExperience(map:Object, state:Object, level:Number, spawn:Object,
            interval:Number, delay:Number, experience:Number):Object {
        var enemy:Object = {Type:map.enemies[integer(state, 0, map.enemies.length - 1)], Level:level, Quantity:1,
            Interval:interval, Delay:delay, Parameters:{掉落物:[], 最小经验值:experience, 最大经验值:experience}};
        if (spawn.spawnIndex != undefined) enemy.SpawnIndex = spawn.spawnIndex;
        if (spawn.x != undefined) enemy.x = spawn.x;
        if (spawn.y != undefined) enemy.y = spawn.y;
        return enemy;
    }
    private static function assignWaveDrops(enemies:Array, state:Object, mapIndex:Number, wave:Number, enemyLevel:Number):Void {
        var selected:Object = {}, dropCount:Number = Math.min(enemies.length, 2 + mapIndex);
        for (var i:Number = 0; i < dropCount; i++) {
            var index:Number = integer(state, 0, enemies.length - 1);
            if (selected["$" + index] === true) continue;
            selected["$" + index] = true;
            var name:String = lootFor(state, enemyLevel + 2), drops:Array = [];
            if (name != "") drops.push({名字:name, 概率:100, 最小数量:1, 最大数量:1, 总数:1});
            if (next(state) < 0.30) {
                var money:Number = 80 + (enemyLevel + 2) * 30 + integer(state, 0, 60);
                drops.push({名字:"金币", 概率:100, 最小数量:money, 最大数量:money, 总数:money});
            }
            if (next(state) < 0.25) drops.push({名字:"普通hp药剂", 概率:100, 最小数量:1, 最大数量:1, 总数:1});
            if (next(state) < 0.25) drops.push({名字:wave % 2 == 0 ? "普通mp药剂" : "手枪通用弹药",
                概率:100, 最小数量:1, 最大数量:2, 总数:2});
            enemies[index].Parameters.掉落物 = drops;
        }
    }
    public static function stage(run:Object, index:Number):Object {
        if (!validRun(run) || !whole(index, 0, run.route.length - 1)) return null;
        var config:Object = org.flashNight.arki.scene.WastelandRecruitDefinition.get();
        var map:Object = org.flashNight.arki.scene.WastelandRecruitDefinition.map(run.route[index]);
        var target:Number = config.targetLevels[index];
        var enemyLevel:Number = Math.max(1, target - 2);
        var state:Object = {value:(run.seed + (index + 1) * 7919) % 2147483646 + 1};
        var remainingExperience:Number = Math.ceil((experienceTo(target) - (index == 0 ? 0 : experienceTo(config.targetLevels[index - 1]))) / 3);
        var waveCount:Number = 4 + index, drillWave:Number = integer(state, 0, waveCount - 1);
        var drillCount:Number = next(state) < 0.45 ? 2 + index + Math.floor(drillWave / 2) : 0;
        var totalEnemies:Number = drillCount;
        var w:Number;
        for (w = 0; w < waveCount; w++) totalEnemies += 5 + index + w;
        var remainingEnemies:Number = totalEnemies, waves:Array = [];
        var spawnRefs:Array = map.spawnRefs instanceof Array && map.spawnRefs.length > 0 ? map.spawnRefs : [{spawnIndex:"right"}];
        var spawnPoints:Array = map.spawnPoints instanceof Array ? map.spawnPoints.slice() : [];
        var drillCandidates:Array = [];
        for (var pointIndex:Number = 0; pointIndex < spawnPoints.length; pointIndex++)
            if (spawnPoints[pointIndex].Identifier === "出生点-钻头") drillCandidates.push(spawnPoints[pointIndex].id);
        var drillSpawnIndex:Number = drillCandidates.length > 0 ? drillCandidates[integer(state, 0, drillCandidates.length - 1)] : spawnPoints.length;
        if (drillCount > 0 && drillCandidates.length == 0) {
            var anchor:Object = spawnRefs[integer(state, 0, spawnRefs.length - 1)];
            spawnPoints.push({id:drillSpawnIndex, x:anchor.x == undefined ? 900 : anchor.x, y:anchor.y == undefined ? 550 : anchor.y,
                Identifier:"出生点-钻头", QuantityMax:1});
        }
        for (w = 0; w < waveCount; w++) {
            var enemies:Array = [], count:Number = 5 + index + w;
            var interval:Number = Math.max(250, 900 - index * 70 - w * 40);
            for (var e:Number = 0; e < count; e++) {
                var experience:Number = Math.ceil(remainingExperience / remainingEnemies);
                enemies.push(enemyWithExperience(map, state, enemyLevel, spawnRefs[(e + w) % spawnRefs.length], interval, e * interval, experience));
                remainingExperience -= experience; remainingEnemies--;
            }
            assignWaveDrops(enemies, state, index, w, enemyLevel);
            if (w == drillWave) {
                for (var d:Number = 0; d < drillCount; d++) {
                    var drillExperience:Number = Math.ceil(remainingExperience / remainingEnemies);
                    enemies.push(enemyWithExperience(map, state, enemyLevel, {spawnIndex:drillSpawnIndex}, Math.max(200, interval - 100),
                        d * Math.max(200, interval - 100), drillExperience));
                    remainingExperience -= drillExperience; remainingEnemies--;
                }
            }
            waves.push({WaveInformation:{Duration:0, FinishRequirement:0}, EnemyGroup:{Enemy:enemies}});
        }
        var instances:Array = [];
        if (next(state) < 0.65) {
            var supplyDrops:Array = [], supplyCount:Number = 2 + integer(state, 0, 1);
            for (var supplyIndex:Number = 0; supplyIndex < supplyCount; supplyIndex++) {
                var supply:String = lootFor(state, enemyLevel + 2);
                if (supply != "") supplyDrops.push({名字:supply, 概率:100, 最小数量:1, 最大数量:1, 总数:1});
            }
            if (supplyDrops.length > 0) instances.push({id:0, x:integer(state, 500, 1300), y:integer(state, 460, 580),
                Identifier:"资源箱", Parameters:{掉落物:supplyDrops}});
        }
        return {BasicInformation:{Background:"flashswf/backgrounds/" + map.background, EndFrame:"房间",
                BGM:{Command:"play", Title:"Bulletproof", Loop:true}},
            Wave:{SubWave:waves}, Event:[{EventName:"Start", Message:"废城独行 · " + (index + 1) + "/" + config.routeLength
                + " · " + map.title + "。击杀敌人获取经验；注意钻头增援与随机补给箱。"}],
            Instances:{Instance:instances}, SpawnPoint:{Point:spawnPoints}, Pickups:{Pickup:[]}};
    }
    public static function stages(run:Object, startAt:Number):Array {
        if (!validRun(run) || !whole(startAt, 0, run.route.length - 1)) return [];
        var result:Array = [];
        for (var i:Number = startAt; i < run.route.length; i++) result.push(stage(run, i));
        return result;
    }
    public static function canGraduate(run:Object, level:Number):Boolean {
        return validRun(run) && run.outcome == "active" && run.debug !== true && whole(level, 20, 20);
    }
    public static function graduate(run:Object, outcome:String, equipment:Object):Object {
        if (!validRun(run) || run.outcome != "victory" || outcome != "victory" || run.graduate !== true
                || run.graduateLevel !== 20 || run.debug === true || run.actor == null || equipment == null) return null;
        return {id:"wasteland:" + run.slot, name:run.actor.name, level:20, height:run.actor.height,
            gender:run.actor.gender, face:run.actor.face, hair:run.actor.hair, nohybrid:true,
            skills:org.flashNight.gesh.object.PersistedSnapshot.cloneData(run.actor.skills == undefined ? {} : run.actor.skills),
            equipment:{head:String(equipment.头部装备 || ""), body:String(equipment.上装装备 || ""),
                hand:String(equipment.手部装备 || ""), leg:String(equipment.下装装备 || ""),
                foot:String(equipment.脚部装备 || ""), neck:String(equipment.颈部装备 || ""),
                primary:String(equipment.长枪 || ""), secondary1:String(equipment.手枪 || ""),
                secondary2:String(equipment.手枪2 || ""), melee:String(equipment.刀 || ""),
                gerenade:String(equipment.手雷 || "")}};
    }
}
