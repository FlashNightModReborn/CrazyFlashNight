import org.flashNight.arki.component.Damage.DamageManager;
import org.flashNight.arki.component.Damage.DamageResult;
import org.flashNight.arki.component.Damage.UniversalDamageHandle;

/** SBC 二/三档的单次直击复合伤害；只在弹体创建冷路径安装。 */
class org.flashNight.arki.component.Damage.Sam4SbcDamageManager extends DamageManager {
    private var primary:DamageManager;
    private var fraction:Number;
    private var impact:Object;

    public function Sam4SbcDamageManager(manager:DamageManager, stage:Number) {
        super([UniversalDamageHandle.getInstance()]);
        primary = manager;
        fraction = stage == 2 ? 0.25 : (1 / 3);
        impact = {伤害类型:"魔法", 魔法伤害属性:"冲", 破坏力:0, 是否为敌人:false};
        this.execute = executeComposite;
    }

    public function executeComposite(bullet:Object, shooter:Object, target:Object, result:DamageResult):Void {
        primary.overlapRatio = overlapRatio;
        primary.dodgeState = dodgeState;
        primary.execute(bullet, shooter, target, result);
        // 主命中的插件/斩杀只运行一次。元素物体、MISS 和已被斩杀的目标不追加。
        // 真伤的盾路由与魔法不同；不把冲分量隐式升级为无视护盾的真伤。
        if (!DamageResult.hasActualHit(result) || target.element != null || !(target.hp > 0)
                || bullet.伤害类型 === "真伤") return;

        var power:Number = Math.round(bullet.子弹威力 * fraction);
        if (!(power > 0) || !isFinite(power)) return;
        var taken:Number = target.damageTakenMultiplier;
        if (taken != 1 && taken > 0) power *= taken;
        impact.破坏力 = power;
        impact.是否为敌人 = bullet.是否为敌人;

        // 复用正式抗性公式，但不再次 roll、叠射手加成/固伤/插件、反制或注入 hit。
        // 保留主命中展示元数据；总伤害随后由同一个 Calculator 进行一次护盾/HP提交。
        var direct:Number = target.损伤值;
        var color:Number = result._dmgColorId;
        var flags:Number = result._efFlags;
        var text:String = result._efText;
        UniversalDamageHandle.getInstance().handleBulletDamage(impact, shooter, target, this, result);
        target.损伤值 += direct;
        result._dmgColorId = color;
        result._efFlags = flags;
        result._efText = text;
    }
}
