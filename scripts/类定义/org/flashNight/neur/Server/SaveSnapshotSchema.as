/** Pure checks for the snapshot shape consumed by the save reader. */
class org.flashNight.neur.Server.SaveSnapshotSchema {
    public static function validate(mydata:Object):Boolean {
        if (mydata == undefined) return false;
        if (mydata.version != "3.0") return false;
        if (mydata.lastSaved == undefined) return false;

        // 数组槽位（unpackGameState 消费的最大索引+1）
        if (!(mydata[0] instanceof Array) || mydata[0].length < 14) return false;
        if (mydata[0][0] == undefined || mydata[0][0] == null || String(mydata[0][0]).length == 0) return false;
        if (!validateGrowthData(mydata[0])) return false;
        if (!(mydata[1] instanceof Array) || mydata[1].length < 28) return false;
        if (mydata[3] == undefined) return false;
        if (!(mydata[4] instanceof Array) || mydata[4].length < 2) return false;
        if (!(mydata[5] instanceof Array)) return false;
        if (!(mydata[7] instanceof Array) || mydata[7].length < 5) return false;

        // 对象字段
        if (mydata.inventory == undefined) return false;
        if (mydata.inventory.背包 == undefined) return false;
        if (mydata.inventory.装备栏 == undefined) return false;
        if (mydata.inventory.药剂栏 == undefined) return false;
        if (mydata.inventory.仓库 == undefined) return false;
        if (mydata.inventory.战备箱 == undefined) return false;
        if (mydata.collection == undefined) return false;
        if (mydata.collection.材料 == undefined) return false;
        if (mydata.collection.情报 == undefined) return false;
        if (mydata.infrastructure == undefined) return false;

        // 尾部字段校验 — 每个 loadFromMydata 消费的子字段都必须存在
        if (mydata.tasks == undefined) return false;
        if (mydata.tasks.tasks_to_do == undefined) return false;
        if (mydata.tasks.tasks_finished == undefined) return false;
        if (mydata.tasks.task_chains_progress == undefined) return false;
        if (mydata.pets == undefined) return false;
        if (mydata.pets.宠物信息 == undefined) return false;
        if (mydata.pets.宠物领养限制 == undefined) return false;
        if (mydata.shop == undefined) return false;
        if (mydata.shop.商城已购买物品 == undefined) return false;
        if (mydata.shop.商城购物车 == undefined) return false;

        return true;
    }

    /**
     * 累计 XP 与已提交等级是独立事实。延迟成长允许 XP 超过多档阈值；
     * Lee/Cowboy 等固定角色也允许高等级、零 XP。校验不可据等级改写 XP。
     * Lv/XP/SP 为安全整数；身价是既有 Base*Lv 派生量，仅要求有限非负整数。
     * 兼容旧档数字字符串，不按等级推导 SP，也不强制存储身价与等级相等。
     */
    public static function validateGrowthData(character:Array):Boolean {
        if (!(character instanceof Array) || character.length < 9) return false;
        return savedGrowthNumber(character[3], 1, true) && savedGrowthNumber(character[4], 0, true)
            && savedGrowthNumber(character[6], 0, true) && savedGrowthNumber(character[8], 0, false);
    }

    private static function savedGrowthNumber(value, minimum:Number, safeInteger:Boolean):Boolean {
        if (typeof value != "number" && typeof value != "string") return false;
        // 空串/纯空白不是资产零值；显式拒绝，不能依赖不同运行时的 Number 空值转换。
        if (typeof value == "string" && isNaN(parseFloat(value))) return false;
        var numeric:Number = Number(value);
        return !isNaN(numeric) && isFinite(numeric) && numeric >= minimum
            && (safeInteger !== true || numeric <= 9007199254740991) && Math.floor(numeric) == numeric;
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
}
