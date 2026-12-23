import org.flashNight.arki.unit.UnitAI.core.AIContext;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitAI.combat.DecisionTrace;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;

/**
 * SkillCandidateStrategy — 技能候选源（距离/冷却/buff 过滤）
 *
 * 从 OffenseStrategy 拆分。扫描 已学技能表 并生成通过过滤的技能候选。
 * 策略准入由 PipelineFactory 的注册表决定；追击只向已注册的技能源借用候选。
 *
 * 过滤顺序：距离范围 → 冷却时间 → 全局buff重复 → 单次施放保护
 * 优先级：解围霸体=0(emergency)，受威胁时躲避=0，其余=1
 * 候选上限：p.maxCandidates（经验驱动，2~8）
 */
class org.flashNight.arki.unit.UnitAI.combat.strategies.SkillCandidateStrategy {

    private var p:Object;
    public static var CHASE_MAX_X:Number = 380;
    public static var CHASE_MAX_Z:Number = 28;

    // 与真实追击候选共用 X 上限。这里只读当下可用的进攻动作，不消耗冷却或替角色选招。
    private static function _openX(name:String, underFire:Boolean):Number {
        if (name == "气动波" || name == "瞬步斩") return CHASE_MAX_X;
        if (name == "拔刀术" && !underFire) return 235;
        return 0;
    }

    public function openingReach(ctx:AIContext, base:Number):Number {
        var u:MovieClip = ctx.self;
        var skills:Array = u.已学技能表;
        for (var j:Number = 0; j < skills.length; j++) {
            var sk:Object = skills[j];
            var limit:Number = Math.min(_openX(sk.技能名,ctx.underFire), sk.距离max);
            if (!(limit > base && limit >= sk.距离min) || !AIEnvironment.canOfferSkill(u, sk)) continue;
            if (!isNaN(sk.上次使用时间) && ctx.nowMs - sk.上次使用时间 <= sk.冷却 * 1000) continue;
            base = limit;
            if (base >= CHASE_MAX_X) break;
        }
        return base;
    }

    public function SkillCandidateStrategy(personality:Object) {
        this.p = personality;
    }

    public function getName():String { return "Skill"; }

    /**
     * collect — 收集技能候选（距离 + 冷却 + buff 过滤）
     */
    public function collect(ctx:AIContext, data:UnitAIData, out:Array, trace:DecisionTrace):Void {
        var self:MovieClip = ctx.self;
        var skills:Array = self.已学技能表;
        if (skills == null) return;

        var nowMs:Number = ctx.nowMs;
        var xDist:Number = ctx.xDist;
        var maxC:Number = p.maxCandidates;
        if (AIEnvironment.isAutonomousMercenary(self) && p.技术 > 0.55 && ctx.context == "engage") {
            maxC = Math.max(maxC, Math.round(2 + p.技术 * 4));
        }
        var skillCommit:Number = p.skillCommitFrames;
        var hasReserve:Boolean = AIEnvironment.isAutonomousMercenary(self)
                && ctx.context == "engage" && maxC > 0 && maxC < 6 && skills.length > maxC;
        var skillCount:Number = 0;

        for (var i:Number = 0; i < skills.length && skillCount < maxC; i++) {
            var sk:Object = skills[i];
            if (ctx.context == "chase" && AIEnvironment.isAutonomousMercenary(self)) {
                var cap:Number = _openX(sk.技能名, ctx.underFire);
                if (cap > 0) {
                    if (sk.技能名 == "拔刀术" && xDist > cap) continue;
                } else if (!((sk.技能名 == "能量盾" || sk.技能名 == "新能量盾") && p.evalDepth < 4 && p.技术 >= 0.65
                            && xDist >= 220 && ctx.hpRatio > 0.4 && !ctx.isRigid)) continue;
                if (sk.技能名 == "气动波" && ctx.zDist > 16) continue;
                if (sk.技能名 == "瞬步斩" && ctx.zDist > 26) continue;
            }
            // 通用路由只能发普通技能；先过滤不适用的技能，再占候选名额。
            if (AIEnvironment.isAutonomousMercenary(self)) {
                if (!AIEnvironment.canOfferSkill(self, sk)) continue;
                if (sk.功能 == "换弹") {
                    if (ctx.attackMode == "兵器" || ctx.attackMode == "空手") continue;
                    // 中远距的副武器需要接近，翻滚可同时弥合射程缺口和补充弹量。
                    if (!(ctx.ammoRatio < 0.5) && !(AIEnvironment.isAutonomousMercenary(self) && xDist > 375
                        && (ctx.attackMode == "双枪" || ctx.attackMode == "手枪")
                        && ctx.zDist <= 24 && ctx.hpRatio > 0.5 && !ctx.isAnimLocked)) continue;
                }
                if (sk.类型 == "躲避" && !ctx.underFire && ctx.hpRatio > 0.42 && ctx.bulletThreat == 0
                    && ctx.encirclement < 0.4 && ctx.retreatUrgency < 0.35) continue;
            }
            if (xDist < sk.距离min || xDist > sk.距离max) {
                trace.reject(sk.技能名, DecisionTrace.REASON_RANGE);
                continue;
            }
            if (!isNaN(sk.上次使用时间) && (nowMs - sk.上次使用时间 <= sk.冷却 * 1000)) {
                trace.reject(sk.技能名, DecisionTrace.REASON_CD);
                continue;
            }

            // 全局buff已激活 → 排除
            var preBuffMark:Object = AIEnvironment.getPreBuffMarks()[sk.技能名];
            if (preBuffMark != null && preBuffMark.global && preBuffMark.buffId != null) {
                if (self.buffManager != null && self.buffManager.getBuffById(preBuffMark.buffId) != null) {
                    trace.reject(sk.技能名, DecisionTrace.REASON_BUFF);
                    continue;
                }
            }
            // 单次施放保护：全局buff已施放过 → 不重复
            if (preBuffMark != null && preBuffMark.global && data._usedGlobalBuffs[sk.技能名] == true) {
                trace.reject(sk.技能名, DecisionTrace.REASON_BUFF);
                continue;
            }

            // 优先级：解围霸体常驻 emergency(0)；躲避仅受威胁时为 0
            var skillPri:Number = 1;
            if (sk.功能 == "解围霸体") {
                skillPri = 0;
            } else if (AIEnvironment.isEvasion(sk)) {
                skillPri = ctx.underFire ? 0 : 1;
            }
            out.push({
                name: sk.技能名, type: "skill", priority: skillPri,
                skill: sk, commitFrames: skillCommit, score: 0
            });
            skillCount++;
            // 最多多看一项，防止接触时被推迟的增益占掉全部技能名额。
            if (hasReserve && (preBuffMark != null || sk.技能名 == "觉醒霸体" || sk.技能名 == "能量盾" || sk.技能名 == "新能量盾")) {
                maxC++;
                hasReserve = false;
            }
        }
    }
}
