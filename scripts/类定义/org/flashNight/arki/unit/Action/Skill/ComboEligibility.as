/**
 * #396 D3：固定玩法资格，不读取当前总开关/逐招偏好/学习状态来改写“原生有指令”。
 * 学习、模式、MP、CD、按键消费及 attach 成功仍由原释放入口裁决。
 * 1=冷兵器普通指令，2=空手普通指令，0=原生回避/脱困指令（不计层）。
 * 不用技能名称/Type 的模糊匹配扩大准入；未列的技能默认无资格。
 */
class org.flashNight.arki.unit.Action.Skill.ComboEligibility {
    private static var commands:Object = {
        迅斩:1, 瞬步斩:1, 凶斩:1, 火舞旋风:1, 拔刀术:1,
        剑气释放:1, 双剑气:1, 疾影剑气:1, 飞沙走石:1,
        贯穿突刺:1, 疾影突进:1, 飞跃砸击:1, 蓄力重劈:1,
        百万突刺:1, 百裂刺:1, 迷踪连刺:1, 回旋刃:1,
        幻影剑舞:1, 疾影剑舞:1, 狂暴切割:1,
        月光斩:1, 疾影上挑:1, 外斩劈裂:1, 全垒打:1, 无双击:1,
        次元斩:1, 追地祀:1, 粉碎切割:1, 狂乱龙卷:1, 双旋轮切:1, 疾空旋风破:1,
        猎影十字:1, 交叉斩:1, 空坠强袭:1, 疾影十字:1,
        十六夜月华:1, 双龙连斩:1, 迅捷连斩:1, 日曜三段突:1, 千山破晓钟:1,
        波动拳:2, 燃烧指节:2, 能量喷泉:2, 连环踢:2, 回旋踢:2,
        // 空手普通指令只登记现存原生指令：20 级以上（旋风腿/虎拳/兽王崩拳）已于
        // 2026-12-13 取消搓招，只能快捷栏直放，按 D3「直放不计层」自然无资格。
        寸拳:2, 震地:2, 气动波:2, 踩人:2, 日字冲拳:2, 组合拳:2,
        诛杀步:0, 后撤步:0, 见切:0, 疾影后撤:0, 交叠:0, 重架:0, 微风拂柳:0
    };

    /** 只收敛真实动作标签/技能别名；不同兵器模组的不同动作保留历史记账名。 */
    public static function canonicalName(skill:String):String {
        if (skill == "能量喷泉1段") return "能量喷泉";
        if (skill == "气功波") return "气动波";
        if (skill == "径庭拳" || skill == "黑闪") return "径庭拳/黑闪";
        return skill;
    }

    /** 本双流派清册中的固有搓招身份，与玩家当前开关/等级无关；不枚举枪械/普攻跳跃派生。 */
    public static function hasNativeCommand(skill:String):Boolean {
        return typeof commands[canonicalName(skill)] == "number";
    }

    public static function commandStyle(skill:String):String {
        var kind:Number = commands[canonicalName(skill)];
        if (kind == 1) return "blade";
        if (kind == 2) return "fist";
        return "";
    }

    /**
     * 显式快捷栏普通技能白名单。
     * 地震：武术-内力，真实多段普通输出；没有搓招指令。
     * 升龙拳：快捷栏技能容器与 J+K 被动“上勾拳”是两个动作；前者没有搓招入口。
     * 龙吼/投技/超能力不从“无指令”推断为空手流派，暂不扩大资格。
     */
    public static function shortcutStyle(skill:String):String {
        skill = canonicalName(skill);
        if (skill == "地震" || skill == "升龙拳") return "fist";
        return "";
    }

    /** 引爆技永不经过普通计层入口；闪现、小跳不在名单内。 */
    public static function detonationStyle(skill:String):String {
        skill = canonicalName(skill);
        if (skill == "龙斩" || skill == "六连" || skill == "空间斩") return "blade";
        if (skill == "龟派气功" || skill == "径庭拳/黑闪" || skill == "一瞬千击" || skill == "觉醒震地") return "fist";
        return "";
    }
}
