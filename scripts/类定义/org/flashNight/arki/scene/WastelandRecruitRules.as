import org.flashNight.gesh.object.PersistedSnapshot;

/** 可复现的招募角色、路线、关卡和掉落规则；不读写玩家或存档。 */
class org.flashNight.arki.scene.WastelandRecruitRules {
    private static var MALE_NAMES:Array = ["林岳", "陈锋", "周野", "韩川", "许沉", "陆航", "赵启", "高远", "郑铎", "罗铮", "唐骁", "魏岚"];
    private static var FEMALE_NAMES:Array = ["林溪", "陈雨", "周宁", "韩梅", "许晴", "陆遥", "赵楠", "高月", "郑秋", "罗琳", "唐薇", "魏雪"];

    private static function whole(value, low:Number, high:Number):Boolean {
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
        return {name:names[integer(state, 0, names.length - 1)], gender:female ? "女" : "男",
            height:integer(state, female ? 150 : 160, female ? 185 : 200),
            face:integer(state, 0, 1), hair:integer(state, 0, 76), level:1, experience:0};
    }
    public static function draft(seed:Number):Object { return actorForSeed(seed); }
    public static function createRun(route:Array, slot:String, origin:String, startedAt:Number, seed:Number):Object {
        if (!org.flashNight.arki.scene.WastelandRecruitDefinition.validRoute(route)
                || typeof slot != "string" || slot.indexOf("bookrun_") != 0 || slot.length > 128
                || typeof origin != "string" || origin == "" || origin == slot || !whole(startedAt, 1, 9007199254740991)) return null;
        if (!validSeed(seed)) seed = 1 + Math.floor(Math.random() * 2147483645);
        return {v:2, bookId:org.flashNight.arki.scene.WastelandRecruitDefinition.BOOK_ID,
            slot:slot, originSlot:origin, seed:seed, startedAt:startedAt, outcome:"active",
            route:route.slice(), actor:actorForSeed(seed), nextMapIndex:0, graduate:false, debug:false};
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
                || run.actor == null || typeof run.actor.name != "string" || run.actor.name.length < 1
                || run.actor.name.length > 24 || (run.actor.gender !== "男" && run.actor.gender !== "女")
                || !whole(run.actor.height, 150, 200) || !whole(run.actor.face, 0, 1)
                || !whole(run.actor.hair, 0, 76) || run.actor.level !== 1 || run.actor.experience !== 0
                || !whole(run.nextMapIndex, 0, run.route.length) || typeof run.graduate != "boolean") return false;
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
    private static function lootFor(state:Object, level:Number):String {
        var config:Object = org.flashNight.arki.scene.WastelandRecruitDefinition.get();
        var pool:Array = [];
        for (var t:Number = 0; t < config.lootTiers.length && config.lootTiers[t].maxLevel <= level; t++)
            pool = pool.concat(config.lootTiers[t].items);
        return pool.length == 0 ? "" : pool[integer(state, 0, pool.length - 1)];
    }
    public static function stage(run:Object, index:Number):Object {
        if (!validRun(run) || !whole(index, 0, run.route.length - 1)) return null;
        var config:Object = org.flashNight.arki.scene.WastelandRecruitDefinition.get();
        var map:Object = org.flashNight.arki.scene.WastelandRecruitDefinition.map(run.route[index]);
        var target:Number = config.targetLevels[index];
        var enemyLevel:Number = Math.max(1, target - 2);
        var state:Object = {value:(run.seed + (index + 1) * 7919) % 2147483646 + 1};
        var totalExperience:Number = experienceTo(target) - (index == 0 ? 0 : experienceTo(config.targetLevels[index - 1]));
        var waves:Array = [];
        for (var w:Number = 0; w < 3; w++) {
            var enemies:Array = [];
            var count:Number = Math.min(5, 2 + Math.floor(index / 2) + (w == 2 ? 1 : 0));
            for (var e:Number = 0; e < count; e++) enemies.push({Type:map.enemies[integer(state, 0, map.enemies.length - 1)],
                Level:enemyLevel, Quantity:1, Interval:900, Delay:e * 900, SpawnIndex:"right", Parameters:{掉落物:[]}});
            var experience:Number = w == 2 ? totalExperience - Math.floor(totalExperience / 3) * 2 : Math.floor(totalExperience / 3);
            var money:Number = 80 + target * 30 + integer(state, 0, 60);
            var drops:Array = [
                {名字:"经验值", 概率:100, 最小数量:experience, 最大数量:experience, 总数:experience},
                {名字:"金币", 概率:100, 最小数量:money, 最大数量:money, 总数:money},
                {名字:"普通hp药剂", 概率:100, 最小数量:1, 最大数量:1, 总数:1}
            ];
            var equipment:String = lootFor(state, enemyLevel);
            if (equipment != "") drops.push({名字:equipment, 概率:20, 最小数量:1, 最大数量:1, 总数:1});
            drops.push({名字:w % 2 == 0 ? "普通mp药剂" : "手枪通用弹药", 概率:35, 最小数量:1, 最大数量:2, 总数:2});
            enemies[enemies.length - 1].Parameters.掉落物 = drops;
            waves.push({WaveInformation:{Duration:0, FinishRequirement:0}, EnemyGroup:{Enemy:enemies}});
        }
        return {BasicInformation:{Background:"flashswf/backgrounds/" + map.background, EndFrame:"房间",
                BGM:{Command:"play", Title:"Bulletproof", Loop:true}},
            Wave:{SubWave:waves}, Event:[{EventName:"Start", Message:"废城独行 · " + (index + 1) + "/" + config.routeLength
                + " · " + map.title + "。清场后从已开放的出口前进；到达20级即可完成招募。"}],
            Instances:{Instance:[]}, Pickups:{Pickup:[]}};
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
            equipment:{head:String(equipment.头部装备 || ""), body:String(equipment.上装装备 || ""),
                hand:String(equipment.手部装备 || ""), leg:String(equipment.下装装备 || ""),
                foot:String(equipment.脚部装备 || ""), neck:String(equipment.颈部装备 || ""),
                primary:String(equipment.长枪 || ""), secondary1:String(equipment.手枪 || ""),
                secondary2:String(equipment.手枪2 || ""), melee:String(equipment.刀 || ""),
                gerenade:String(equipment.手雷 || "")}};
    }
}
