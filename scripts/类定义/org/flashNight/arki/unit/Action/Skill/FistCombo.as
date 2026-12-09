import org.flashNight.arki.component.Buff.*;
import org.flashNight.arki.component.Buff.Component.TimeLimitComponent;

/**
 * 空手连携 buff（2026-12-05 新增，用户裁定；叠层方式与 BladeCombo 同规则）。
 *
 * 叠层：每释放一个与前一次不同的空手搓招技能 → 层数 +1（上限 20 层）并刷新 20 秒；
 *       相同技能只刷新持续时间不叠层。触发：空手搓招（搓招监控，门控 攻击模式=="空手"）。
 *
 * 常态无加成：本 buff 不携带任何 PodBuff 效果，纯层数记录。
 *
 * 增伤消耗（2026-12-05 用户裁定名单）：仅释放以下空手技能时按现有层数增伤，
 *   每层 1% 空手伤害加成，技能结束（含被中断）后层数清空：
 *   龟派气功(35)、径庭拳/黑闪(35)、觉醒震地(50)、一瞬千击(25)、闪现(15)。
 *   引爆/增伤期 record() 不叠层；防中断白嫖由 skillEnd 统一清空兜底。
 */
class org.flashNight.arki.unit.Action.Skill.FistCombo extends MetaBuff {
    private static var ID:String = "skill.fist.combo";
    /** 增伤期每层加成 */
    private static var RATE:Number = 0.01;
    /** 层数上限 */
    private static var MAX_STACKS:Number = 20;
    /** 持续时间（帧，30fps 下 ≈ 20 秒） */
    private static var DURATION:Number = 600;

    /** 当前层数：AS2 严格类型下必须在子类显式声明，否则编译器不认 count 属性 */
    public var count:Number;
    /** 上一次叠层的技能名：同招只续时不加层的判定依据 */
    private var lastSkill:String;
    /** 增伤态标记：增伤期间不叠层、不换实例 */
    private var detonated:Boolean;

    /**
     * @param stacks        层数
     * @param isDetonate    true = 增伤态（每层 1% 空手攻击力）；false = 常态（无加成）
     */
    public function FistCombo(stacks:Number, isDetonate:Boolean) {
        super(isDetonate
              ? [new PodBuff("空手攻击力", BuffCalculationType.MULTIPLY, 1 + stacks * RATE)]
              : [],
              [new TimeLimitComponent(DURATION)], 0);
        count = stacks;
        detonated = isDetonate;
        if (isDetonate) {
            hudInfo = {name:"空手连携·爆发", polarity:"benefit", stacks:stacks, icon:"buff_combo_fist_burst",
                description:"空手威力 +" + (stacks * RATE * 100) + "%（" + stacks + " 层，每层 1%）。技能结束后层数清空。"};
        } else {
            hudInfo = {name:"空手连携", polarity:"benefit", stacks:stacks, icon:"buff_combo_fist",
                description:"常态无加成（" + stacks + " 层，上限 20 层）。释放空手强力技时按层数增伤（每层 1%），技能结束后清空。连续换招叠层，同招只续时不加层。"};
        }
    }

    /**
     * 空手搓招叠层入口（触发点见 空手搓招指令.as 搓招监控的 空手 门控）。
     * 规则与 BladeCombo.record 一致：不同技能 +1 层并续时；相同技能只续时。
     */
    public static function record(unit:Object, skill:String):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager || !skill) return;
        var old:FistCombo = FistCombo(manager.getBuffById(ID));
        if (old && old.detonated) return;
        if (old && old.lastSkill == skill) {
            old.getPrimaryTimer().setRemaining(DURATION);
            return;
        }
        var stacks:Number = Math.min(MAX_STACKS, (old ? old.count : 0) + 1);
        var next:FistCombo = new FistCombo(stacks, false);
        next.lastSkill = skill;
        manager.addBuffImmediate(next, ID);
    }

    /**
     * 空手强力技释放成功时由 搓招连携释放钩子 调用：生成每层 1% 的增伤 buff。
     * 层数清空由 skillEnd 回调统一执行 clear()。
     * @return 生效层数（0 = 无层可消耗，调用方不必挂清空回调）
     */
    public static function detonate(unit:Object):Number {
        var manager:BuffManager = unit.buffManager;
        if (!manager) return 0;
        var old:FistCombo = FistCombo(manager.getBuffById(ID));
        if (!old || old.detonated || old.count <= 0) return 0;
        var stacks:Number = old.count;
        manager.addBuffImmediate(new FistCombo(stacks, true), ID);
        return stacks;
    }

    /** 清空全部层数（技能结束 / 被中断时由 skillEnd 回调调用）。 */
    public static function clear(unit:Object):Void {
        var manager:BuffManager = unit.buffManager;
        if (!manager) return;
        if (manager.getBuffById(ID) != null) manager.removeBuff(ID);
    }
}
