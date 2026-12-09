import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;

/**
 * 冷兵器连携 buff（2026-12-05 叠层规则与层数引爆重做，用户裁定）。
 *
 * 叠层（2026-12-05 新规则）：
 *   每释放一个与前一次不同的搓招技能 → 层数 +1（上限 20 层），并刷新 20 秒持续时间；
 *   释放相同技能（与上一次相同）→ 只刷新持续时间，不增加层数。
 *   例：ABCDE 技能依次释放 → 层数 1、2、3、4、5；ABAB 交替每招 +1。
 *
 * 层数引爆（2026-12-05 用户裁定）：
 *   仅 35 级以上冷兵器技能（含龙斩，按解锁等级 ≥30：龙斩 30 / 六连 35 / 空间斩 50）
 *   释放成功时触发：生成一份「引爆 buff」替换常态叠层 buff——该技能期间增伤 =
 *   当前层数增伤 × 2（每层 4%，20 层 = 80%）；技能结束（含被中断）时清空全部层数。
 *   引爆期间 record() 不叠层，防中断白嫖由 skillEnd 统一清空兜底（见 空手搓招指令.as 的
 *   搓招连携释放钩子）。
 *
 * 收益：常态每层 2% 冷兵器增伤 → 刀属性.power 倍率 = 1 + 0.02 × 层数；
 *       引爆期每层 4%。
 */
class org.flashNight.arki.unit.Action.Skill.BladeCombo extends MetaBuff {
    private static var ID:String = "skill.weapon.bladeCombo";
    /** 常态每层增伤 */
    private static var RATE:Number = 0.02;
    /** 引爆期每层增伤（= 常态 × 2） */
    private static var DETONATE_RATE:Number = 0.04;
    /** 层数上限 */
    private static var MAX_STACKS:Number = 20;
    /** 持续时间（帧，30fps 下 ≈ 20 秒） */
    private static var DURATION:Number = 600;

    /** 当前层数：AS2 严格类型下必须在子类显式声明，否则编译器不认 count 属性 */
    public var count:Number;
    /** 上一次叠层的技能名：同招只续时不加层的判定依据 */
    private var lastSkill:String;
    /** 引爆态标记：引爆期间不叠层、不换实例 */
    private var detonated:Boolean;

    public function BladeCombo(stacks:Number, perStackRate:Number, isDetonate:Boolean) {
        super([new PodBuff("刀属性.power", BuffCalculationType.MULTIPLY, 1 + stacks * perStackRate)],
              [new TimeLimitComponent(DURATION)], 0);
        count = stacks;
        detonated = isDetonate;
        if (isDetonate) {
            hudInfo = {name:"冷兵器连携·引爆", polarity:"benefit", stacks:stacks, icon:"buff_combo_blade_detonate",
                description:"引爆！本技能冷兵器威力 +" + (stacks * DETONATE_RATE * 100) + "%（" + stacks + " 层增伤×2，每层 4%）。技能结束后层数清空。"};
        } else {
            hudInfo = {name:"冷兵器连携", polarity:"benefit", stacks:stacks, icon:"buff_combo_blade",
                description:"冷兵器威力 +" + (stacks * RATE * 100) + "%（" + stacks + " 层，每层 2%，上限 20 层）。连续换招叠层，同招只续时不加层。"};
        }
    }

    /**
     * 搓招/技能释放叠层入口（触发点见 空手搓招指令.as 的 记录冷兵器搓招技能 别名）。
     * 新规则：与上一次不同的技能 +1 层并刷新 20 秒；相同技能只刷新持续时间。
     * 引爆期间拒绝叠层（防止技能中途搓招改变引爆结算）。
     */
    public static function record(unit:Object, skill:String):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !skill) return;
        var old:BladeCombo = BladeCombo(manager.getBuffById(ID));
        if (old && old.detonated) return;
        if (old && old.lastSkill == skill) {
            old.getPrimaryTimer().setRemaining(DURATION);
            return;
        }
        var stacks:Number = Math.min(MAX_STACKS, (old ? old.count : 0) + 1);
        var next:BladeCombo = new BladeCombo(stacks, RATE, false);
        next.lastSkill = skill;
        manager.addBuffImmediate(next, ID);
    }

    /**
     * 层数引爆（35 级以上冷兵器技能释放成功时由 搓招连携释放钩子 调用）。
     * 用双倍增伤 buff 替换常态叠层 buff；层数清空由 skillEnd 回调统一执行 clear()。
     * @return 生效层数（0 = 无层可引爆，调用方不必挂清空回调）
     */
    public static function detonate(unit:Object):Number {
        var manager:BuffManager = unit.buffManager;
        if (!manager) return 0;
        var old:BladeCombo = BladeCombo(manager.getBuffById(ID));
        if (!old || old.detonated || old.count <= 0) return 0;
        var stacks:Number = old.count;
        manager.addBuffImmediate(new BladeCombo(stacks, DETONATE_RATE, true), ID);
        return stacks;
    }

    /**
     * 清空全部层数（技能结束 / 被中断时由 skillEnd 回调调用）。
     * 直接移除 buff 实例；下一次搓招从 0 层重新开始。
     */
    public static function clear(unit:Object):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager) return;
        if (manager.getBuffById(ID) != null) manager.removeBuff(ID);
    }
}
