import org.flashNight.neur.Server.SaveSnapshotContract;

/** Pure checks for the snapshot shape consumed by the save reader. */
class org.flashNight.neur.Server.SaveSnapshotSchema {
    public static function validate(mydata:Object):Boolean {
        if (mydata == undefined) return false;
        if (mydata.version != SaveSnapshotContract.VERSION || mydata._store !== undefined) return false;
        if (mydata.ext != null && !mapShape(mydata.ext)) return false;
        if (mydata.others != null && !mapShape(mydata.others)) return false;
        var stats:Object = mydata.others == null ? null : mydata.others.击杀统计;
        if (stats != null && (!mapShape(stats) || (stats.byType != null && !mapShape(stats.byType))
                || (stats.dropPRD != null && !mapShape(stats.dropPRD)))) return false;
        if (mydata.lastSaved == undefined) return false;

        // 数组槽位（unpackGameState 消费的最大索引+1）
        if (!(mydata[0] instanceof Array) || mydata[0].length < SaveSnapshotContract.A0_MIN_LENGTH) return false;
        if (mydata[0][0] == undefined || mydata[0][0] == null || String(mydata[0][0]).length == 0) return false;
        if (!validateGrowthData(mydata[0])) return false;
        if (!(mydata[1] instanceof Array) || mydata[1].length < SaveSnapshotContract.A1_MIN_LENGTH) return false;
        if (!savedGrowthNumber(mydata[3], SaveSnapshotContract.MAIN_PROGRESS_MIN, true)) return false;
        if (!(mydata[4] instanceof Array) || mydata[4].length < SaveSnapshotContract.A4_MIN_LENGTH) return false;
        if (!(mydata[5] instanceof Array)) return false;
        if (!(mydata[7] instanceof Array) || mydata[7].length < SaveSnapshotContract.A7_MIN_LENGTH) return false;

        // 对象字段
        if (!container(mydata.inventory) || mydata.inventory instanceof Array) return false;
        if (!container(mydata.inventory.背包)) return false;
        if (!mapShape(mydata.inventory.装备栏)) return false;
        if (!container(mydata.inventory.药剂栏)) return false;
        if (!container(mydata.inventory.仓库)) return false;
        if (!container(mydata.inventory.战备箱)) return false;
        if (!container(mydata.collection) || mydata.collection instanceof Array) return false;
        if (!mapShape(mydata.collection.材料)) return false;
        if (!mapShape(mydata.collection.情报)) return false;
        if (!mapShape(mydata.infrastructure)) return false;

        // 尾部字段校验 — 每个 loadFromMydata 消费的子字段都必须存在
        if (!container(mydata.tasks) || mydata.tasks instanceof Array) return false;
        if (!container(mydata.tasks.tasks_to_do)) return false;
        if (!mapShape(mydata.tasks.tasks_finished)) return false;
        if (!mapShape(mydata.tasks.task_chains_progress)) return false;
        if (!container(mydata.pets) || mydata.pets instanceof Array) return false;
        if (!container(mydata.pets.宠物信息)) return false;
        if (!savedGrowthNumber(mydata.pets.宠物领养限制, SaveSnapshotContract.PET_ADOPT_LIMIT_MIN, true)) return false;
        if (!container(mydata.shop) || mydata.shop instanceof Array) return false;
        if (!container(mydata.shop.商城已购买物品)) return false;
        if (!container(mydata.shop.商城购物车)) return false;

        return true;
    }

    /**
     * 累计 XP 与已提交等级是独立事实。延迟成长允许 XP 超过多档阈值；
     * Lee/Cowboy 等固定角色也允许高等级、零 XP。校验不可据等级改写 XP。
     * Lv/XP/SP、金钱及虚拟币为安全整数；身价是既有 Base*Lv 派生量，仅要求有限非负整数。
     * 兼容旧档数字字符串，不按等级推导 SP，也不强制存储身价与等级相等。
     */
    public static function validateGrowthData(character:Array):Boolean {
        if (!(character instanceof Array) || character.length < 10) return false;
        return savedGrowthNumber(character[2], SaveSnapshotContract.MONEY_MIN, true)
            && savedGrowthNumber(character[9], SaveSnapshotContract.KPOINTS_MIN, true)
            && savedGrowthNumber(character[3], SaveSnapshotContract.LEVEL_MIN, true)
            && savedGrowthNumber(character[4], SaveSnapshotContract.EXP_MIN, true)
            && savedGrowthNumber(character[6], SaveSnapshotContract.SKILL_POINTS_MIN, true)
            && savedGrowthNumber(character[8], SaveSnapshotContract.WORTH_MIN, false);
    }

    // 旧 AMF 投影可能把空字典写成 []。非空数组不能猜成映射，也不能丢弃它的命名属性。
    private static function mapShape(value:Object):Boolean {
        return container(value) && (!(value instanceof Array) || (value.length == 0 && isEmptyOwnObject(value)));
    }

    public static function normalizeMaps(mydata:Object):Void {
        if (mydata.ext == null || emptyMap(mydata.ext)) mydata.ext = {};
        if (emptyMap(mydata.infrastructure)) mydata.infrastructure = {};
        if (mydata.others == null || emptyMap(mydata.others)) mydata.others = {};
        if (emptyMap(mydata.others.击杀统计)) mydata.others.击杀统计 = {};
        var stats:Object = mydata.others.击杀统计;
        if (stats != null) {
            if (emptyMap(stats.byType)) stats.byType = {};
            if (emptyMap(stats.dropPRD)) stats.dropPRD = {};
        }
        if (emptyMap(mydata.inventory.装备栏)) mydata.inventory.装备栏 = {};
        if (emptyMap(mydata.collection.材料)) mydata.collection.材料 = {};
        if (emptyMap(mydata.collection.情报)) mydata.collection.情报 = {};
        if (emptyMap(mydata.tasks.tasks_finished)) mydata.tasks.tasks_finished = {};
        if (emptyMap(mydata.tasks.task_chains_progress)) mydata.tasks.task_chains_progress = {};
        var ext:Object = mydata.ext;
        if (ext != null) {
            var bookRun:Object = ext.bookRun;
            if (bookRun != null && bookRun.bookId === SaveSnapshotContract.WASTELAND_BOOK_ID
                    && bookRun.actor != null && emptyMap(bookRun.actor.skills)) {
                bookRun.actor.skills = {};
            }
            var recruit:Object = ext.wastelandRecruit;
            if (recruit != null) {
                var activeRun:Object = recruit.active;
                if (activeRun != null && activeRun.bookId === SaveSnapshotContract.WASTELAND_BOOK_ID
                        && activeRun.actor != null && emptyMap(activeRun.actor.skills)) {
                    activeRun.actor.skills = {};
                }
                if (recruit.v === 1 && recruit.graduates instanceof Array) {
                    for (var gi:Number = 0; gi < recruit.graduates.length; gi++) {
                        var grad:Object = recruit.graduates[gi];
                        if (grad != null && emptyMap(grad.skills)) grad.skills = {};
                    }
                }
            }
        }
    }

    private static function emptyMap(value:Object):Boolean {
        return value instanceof Array && value.length == 0 && isEmptyOwnObject(value);
    }

    private static function container(value:Object):Boolean {
        return value != null && typeof value == "object";
    }

    private static function savedGrowthNumber(value, minimum:Number, safeInteger:Boolean):Boolean {
        if (typeof value != "number" && typeof value != "string") return false;
        // 空串/纯空白不是资产零值；显式拒绝，不能依赖不同运行时的 Number 空值转换。
        if (typeof value == "string" && isNaN(parseFloat(value))) return false;
        var numeric:Number = Number(value);
        return !isNaN(numeric) && isFinite(numeric) && numeric >= minimum
            && (safeInteger !== true || numeric <= SaveSnapshotContract.MAX_SAFE_INTEGER) && Math.floor(numeric) == numeric;
    }

    /**
     * 兼容旧档：技能上限下调（如 #447 重力场 10→5）后，将超 MaxLevel 的已学整数等级安全钳制到 MaxLevel。
     * 不退还 SP；损坏/越界/非正整数行保留原样交由 SkillLoadoutService 诊断。
     */
    public static function normalizeLearnedSkillLevels(table:Array, defs:Object):Void {
        if (!(table instanceof Array) || defs == undefined || defs == null) return;
        var rowCount:Number = Math.min(80, table.length);
        for (var i:Number = 0; i < rowCount; i++) {
            var row = table[i];
            if (!(row instanceof Array) || row.length < 5) continue;
            var rawName = row[0];
            if (typeof rawName != "string" || rawName == "") continue;
            var meta:Object = defs[rawName];
            if (meta == undefined || meta == null) continue;
            var maxLv:Number = Number(meta.MaxLevel);
            if (isNaN(maxLv) || maxLv < 1 || maxLv > 100 || Math.floor(maxLv) != maxLv) continue;
            var lv:Number = Number(row[1]);
            if (isNaN(lv) || lv < 1 || lv > 100 || Math.floor(lv) != lv) continue;
            if (lv > maxLv) {
                row[1] = maxLv;
            }
        }
    }

    // 只处理传入数据的形状与扫描。候选、持久化、回滚和玩家上下文仍由 SaveManager 管理。
    public static function drugCapacity(feature:Object):Number {
        if (feature == null || feature.version == null) return 4;
        var version:Number = Number(feature.version);
        return !isNaN(version) && version >= 2 ? 8 : 4;
    }

    public static function drugSlot(key:String, maxExclusive:Number):Boolean {
        var index:Number = Number(key);
        return !isNaN(index) && Math.floor(index) == index && index >= 0
            && index < maxExclusive && String(index) == key;
    }

    public static function hasOnlyCanonicalDrugSlots(raw:Object, maxExclusive:Number):Boolean {
        for (var key:String in raw) {
            if (!drugSlot(key, maxExclusive)) return false;
        }
        return true;
    }

    /**
     * AMF0/JSON 存档往返把空数组磨成空对象 {}：tasks_to_do 为空读回 {} 后
     * push/splice 静默失败（接/删/交任务丢操作）；宠物信息 内层空槽读回 {} 后
     * length==0 判空失效，空槽被当占用，买/领养报 slots_full。这里只把“空对象”
     * 修复为 []；带键非数组保持原样，交消费方按既有语义处理。字段集与 launcher
     * C# SaveMigrator.NormalizeTaskArray / NormalizePetSlot 的空槽修复对齐。
     * 读入时原地修复，返回是否有变更。
     */
    public static function normalizeTaskAndPetShapes(mydata:Object):Boolean {
        var changed:Boolean = false;
        var tasks:Object = mydata.tasks;
        if (tasks != undefined && tasks != null && typeof tasks == "object") {
            // UpdateTaskProgress 会把缺失的主线置零，随后完整性修复会删除后续任务。
            // 在任务系统接管前补齐旧槽；明确的 0 是有效进度。
            if (tasks.task_chains_progress != null && tasks.task_chains_progress.主线 == null
                    && savedGrowthNumber(mydata[3],0,true)) {
                tasks.task_chains_progress.主线 = mydata[3];
                changed = true;
            }
            var repairedTasks:Object = repairEmptyArrayShape(tasks.tasks_to_do);
            if (repairedTasks.changed) {
                tasks.tasks_to_do = repairedTasks.value;
                changed = true;
            }
        }
        var pets:Object = mydata.pets;
        if (pets != undefined && pets != null && typeof pets == "object"
                && pets.宠物信息 !== undefined) {
            var repairedPets:Object = repairPetsInfoShape(pets.宠物信息);
            if (repairedPets.changed) {
                pets.宠物信息 = repairedPets.info;
                changed = true;
            }
        }
        return changed;
    }

    /** 空对象 → [] 单值修复；带键非数组原样返回。 */
    public static function repairEmptyArrayShape(value:Object):Object {
        if (value != null && typeof value == "object" && !(value instanceof Array)
                && isEmptyOwnObject(value)) {
            return {value:[], changed:true};
        }
        return {value:value, changed:false};
    }

    /**
     * 宠物信息 形状修复：整层被磨成空对象时恢复默认五槽空壳（与 C#
     * NormalizePetsInfo 补齐五槽对齐）；数组层的内层空槽空对象原地修复为 []。
     */
    public static function repairPetsInfoShape(info:Object):Object {
        if (info == null || typeof info != "object") {
            return {info:info, changed:false};
        }
        if (!(info instanceof Array)) {
            if (isEmptyOwnObject(info)) return {info:defaultPetsInfo(), changed:true};
            return {info:info, changed:false};
        }
        var changed:Boolean = false;
        for (var i:Number = 0; i < info.length; i++) {
            var slot:Object = info[i];
            if (slot != null && typeof slot == "object" && !(slot instanceof Array)
                    && isEmptyOwnObject(slot)) {
                info[i] = [];
                changed = true;
            }
        }
        return {info:info, changed:changed};
    }

    private static function isEmptyOwnObject(value:Object):Boolean {
        for (var key:String in value) return false;
        return true;
    }

    public static function defaultPetsInfo():Array {
        return [[], [], [], [], []];
    }

    private static var C4_MAX_PATHS_REPORTED:Number = 16;
    public static function scanFffdRecursive(node:Object, path:Array, ctx:Object):Void {
        // 安全闸: 不能因为单个槽位的复杂度让全局耗时失控.
        if (ctx.sampled) return;
        if (ctx.fffdCount + ctx.keyHits >= 10000) return;
        if ((getTimer() - ctx.startMs) > ctx.budgetMs) {
            ctx.sampled = true;
            return;
        }

        if (typeof node == "string") {
            if (String(node).indexOf(FFFD_CHAR) >= 0) {
                ctx.fffdCount++;
                if (ctx.paths.length < C4_MAX_PATHS_REPORTED) {
                    ctx.paths.push(path.join("."));
                }
            }
            return;
        }
        if (node instanceof Array) {
            for (var i:Number = 0; i < node.length; i++) {
                path.push(String(i));
                scanFffdRecursive(node[i], path, ctx);
                path.pop();
                if (ctx.sampled) return;
            }
            return;
        }
        if (typeof node == "object" && node != null) {
            for (var k:String in node) {
                // object key 也可能含 fffd (e.g. byType / 装备栏 槽位 key)
                if (typeof k == "string" && k.indexOf(FFFD_CHAR) >= 0) {
                    ctx.keyHits++;
                    if (ctx.paths.length < C4_MAX_PATHS_REPORTED) {
                        path.push(k);
                        ctx.paths.push(path.join(".") + " (key)");
                        path.pop();
                    }
                }
                path.push(k);
                scanFffdRecursive(node[k], path, ctx);
                path.pop();
                if (ctx.sampled) return;
            }
            return;
        }
        // number / boolean / null / undefined: skip
    }

    // 单字符常量, 避免每次重新构造 String.fromCharCode (AS2 类静态字段在 ASO 缓存里复用)
    private static var FFFD_CHAR:String = String.fromCharCode(0xFFFD);
}
