/**
 * 魔神图专用固定数值。
 * 命中条件：单位带 难度档、其属性条目带 难度数值、且该档位存在对应阶段块。
 * 命中后用固定值覆盖血量/空手攻击/基本防御/魔法抗性，跳过通用的等级插值与出生难度倍率；
 * 未命中的单位不改变任何属性，继续走 根据等级初始数值 的通用计算。
 */
class org.flashNight.arki.unit.MagamiFixedStats {
    private static var 第一阶段:String = "一阶段";
    private static var 第二阶段:String = "二阶段";

    public static function apply(目标:Object, 敌人属性:Object):Boolean {
        if (目标 == null || 敌人属性 == null) return false;
        var 档名:String = trimText(目标.难度档);
        if (档名 == "") return false;
        var 难度表:Object = 敌人属性.难度数值;
        if (难度表 == null) return false;
        var 档位块:Object = 难度表[档名];
        if (档位块 == null) return false;
        var 阶段名:String = resolvePhase(目标);
        var 数值块:Object = pickBlock(档位块, 阶段名);
        if (数值块 == null) return false;
        applyBlock(目标, 数值块);
        目标.固定数值档 = 档名;
        目标.固定数值阶段 = 阶段名;
        return true;
    }

    private static function resolvePhase(目标:Object):String {
        var 显式阶段:String = trimText(目标.数值阶段);
        if (显式阶段 != "") return 显式阶段;
        var 兵种名:String = String(目标.兵种);
        return 兵种名.indexOf(第二阶段) >= 0 ? 第二阶段 : 第一阶段;
    }

    /** 档位块可能是“一阶段/二阶段”容器，也可能是单阶段字段表；缺阶段块时不回退到容器本身。 */
    private static function pickBlock(档位块:Object, 阶段名:String):Object {
        var 含阶段容器:Boolean = 档位块[第一阶段] != null || 档位块[第二阶段] != null;
        if (!含阶段容器) return 档位块;
        return 档位块[阶段名];
    }

    private static function applyBlock(目标:Object, 块:Object):Void {
        var 血量:Number = toNumber(块.hp_max);
        if (!isNaN(血量)) {
            目标.hp满血值 = 血量;
            目标.hp = 血量;
        }
        var 攻击:Number = toNumber(块.空手攻击力_max);
        if (!isNaN(攻击)) {
            目标.空手攻击力 = 攻击;
            目标.基本空手攻击力 = 攻击;
        }
        var 防御:Number = toNumber(块.基本防御力_max);
        if (!isNaN(防御)) {
            var 装备防御:Number = toNumber(目标.装备防御力);
            if (isNaN(装备防御)) 装备防御 = 0;
            目标.基本防御力 = 防御;
            目标.防御力 = 防御 + 装备防御;
        }
        var 抗性:Object = 块.魔法抗性;
        if (抗性 != null) {
            if (目标.魔法抗性 == null) 目标.魔法抗性 = new Object();
            for (var 键:String in 抗性) {
                var 值:Number = toNumber(抗性[键]);
                if (!isNaN(值)) 目标.魔法抗性[键] = 值;
            }
        }
        apply光环参数(目标, 块);
    }

    /**
     * 光环 / 持续伤害参数：块里写了才覆盖，没写就保留单位第一帧脚本给的缺省。
     * 这样各档的灼烧光环（射程/伤害/间隔/击倒率/伤害类型）全部由
     * data/enemy_properties/*.xml 的 <难度数值> 决定，改数值不用动 FLA，
     * 也不用给每个单位重复写读表代码。
     */
    private static function apply光环参数(目标:Object, 块:Object):Void {
        var 数值字段:Array = ["光环射程", "光环伤害", "光环间隔", "光环击倒率"];
        for (var i:Number = 0; i < 数值字段.length; i++) {
            var 键:String = 数值字段[i];
            var 值:Number = toNumber(块[键]);
            if (!isNaN(值)) 目标[键] = 值;
        }
        var 类型:String = trimText(块.光环伤害类型);
        if (类型 != "") 目标.光环伤害类型 = 类型;
    }

    /** 空文本不能当 0：只有去掉空白后非空且可解析时才返回数字。 */
    private static function toNumber(value):Number {
        if (value == null) return NaN;
        if (typeof value == "number") return value;
        var s:String = trimText(value);
        if (s == "") return NaN;
        var n:Number = Number(s);
        return isNaN(n) ? NaN : n;
    }

    private static function trimText(value):String {
        if (value == null) return "";
        var s:String = String(value);
        while (s.length > 0 && isSpaceCode(s.charCodeAt(0))) s = s.substr(1);
        while (s.length > 0 && isSpaceCode(s.charCodeAt(s.length - 1))) s = s.substr(0, s.length - 1);
        return s;
    }

    private static function isSpaceCode(code:Number):Boolean {
        return code == 32 || code == 9 || code == 10 || code == 13;
    }
}
