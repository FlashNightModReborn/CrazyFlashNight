import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.component.StatHandler.DamageResistanceHandler;

/**
 * HealExecutor — 血包使用评估与执行
 *
 * 从 UtilityEvaluator 提取的治疗子服务。
 * 职责：evaluateHealNeed() — 评估并执行血包使用
 *
 * 副作用：直接修改 self.血包数量、调用 AIEnvironment.useHealPack
 * （item 轨独立于 body 轨，不经过候选/评分/Boltzmann 管线）
 */
class org.flashNight.arki.unit.UnitAI.combat.HealExecutor {

    // ── 人格引用 ──
    private var p:Object;

    // ═══════ 构造 ═══════

    public function HealExecutor(personality:Object) {
        this.p = personality;
    }

    // 旧帧脚本只在“思考”时评估一次。冷却从初始化或上一次实际用包起算。
    public static function tryLegacyHeal(self:MovieClip, frame:Number):Void {
        if (!(self.血包数量 > 0 && frame - self.上次使用血包时间 > self.血包使用间隔)
            || !(self.hp > 0 && self.hp满血值 > 0 && self.血包恢复比例 > 0)) return;

        var own:Number = self.hp / DamageResistanceHandler.defenseDamageRatio(self.防御力);
        var enemy:MovieClip = AIEnvironment.resolveUnit(self.攻击目标);
        var other:Number = (enemy && enemy.hp != undefined)
            ? enemy.hp / DamageResistanceHandler.defenseDamageRatio(enemy.防御力) : NaN;
        if (isNaN(other)) other = own / 5;
        var pressure:Number = other / own;
        var percent:Number = self.血包恢复比例;
        var limit:Number = 100 + pressure * 2 - percent * (100 - percent) / 100;
        var threshold:Number = self.hp满血值 * limit / 100;
        var chance:Number = Math.min((threshold - self.hp) * 100 / self.hp满血值 * pressure, limit);
        var passed:Boolean = _root.成功率(chance);
        // 仅隔离实测记录原有抽签的结果，不消耗额外随机数。
        if (self.__storyHealProbe != null) {
            self.__storyHealProbe.chance = chance;
            self.__storyHealProbe.passed = passed;
        }
        if ((passed && self.hp满血值 > self.hp * (100 + percent / 8) / 100)
            || (AIEnvironment.isAreaSafe() && self.hp满血值 > self.hp)) {
            consume(self, frame);
        }
    }

    private static function consume(self:MovieClip, frame:Number):Void {
        var hpBefore:Number = self.hp;
        self.血包数量--;
        AIEnvironment.useHealPack(self._name);
        self.上次使用血包时间 = frame;
        AIEnvironment.toast(self.名字 + "[" + hpBefore + "/" + self.hp满血值 + "] 紧急治疗后还剩[" + self.血包数量 + "]个治疗包");
    }

    // ═══════ 血包评估 ═══════

    /**
     * evaluateHealNeed — 替换 HeroCombatBehavior.evaluateHeal
     *
     * healScore = (1 - hp/maxHP) × healEagerness × 2.0 + 紧急加成
     * healScore > 0.5 → 使用血包
     */
    public function evaluateHealNeed(data:UnitAIData):Void {
        var self:MovieClip = data.self;
        var currentFrame:Number = AIEnvironment.getFrame();

        // 技能/战技播放期：血包动作会打断技能，按"仅技能可取消技能"规则延后
        if (self.状态 == "技能" || self.状态 == "战技") return;

        // 前置条件
        if (self.血包数量 <= 0) return;
        if (currentFrame - self.上次使用血包时间 <= self.血包使用间隔) return;

        var hpRatio:Number = self.hp / self.hp满血值;
        var eagerness:Number = p.healEagerness;
        if (isNaN(eagerness)) eagerness = 0.5;

        var healScore:Number = (1 - hpRatio) * eagerness * 2.0;

        // 紧急加成：血量 < 20%
        if (hpRatio < 0.2) healScore += 1.0;

        // 安全区自动回血
        if (AIEnvironment.isAreaSafe() && self.hp满血值 > self.hp) {
            healScore += 0.6;
        }

        if (healScore > 0.5) consume(self, currentFrame);
    }
}
