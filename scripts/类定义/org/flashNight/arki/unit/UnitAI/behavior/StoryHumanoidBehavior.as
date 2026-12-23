import org.flashNight.neur.StateMachine.FSM_Status;
import org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine;
import org.flashNight.arki.unit.UnitAI.core.BaseUnitBehavior;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.UnitAI.combat.MovementResolver;
import org.flashNight.arki.unit.UnitAI.combat.HealExecutor;
import org.flashNight.arki.unit.UnitAI.behavior.LegacyUnarmedSkillChance;
import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;

/** 关卡人形敌人的旧式概率决策。保留 BaseUnitAI 的所有权、时钟和休眠门。
 * 历史依据 eb05ee6800^ 的 Symbol 76 帧 95/101/105 与 单位函数_fs_佣兵ai。
 * 同一素材的佣兵、友军、斗兽与未配置单位不会因名字或外观命中。
 */
class org.flashNight.arki.unit.UnitAI.behavior.StoryHumanoidBehavior extends BaseUnitBehavior {
    private var rng:LinearCongruentialEngine;
    private var nextAttack:Number;
    private var reconsider:Boolean;
    private var resumeDecision:Boolean;
    private var nextChase:Number;
    private var chaseReview:Boolean;

    public static function isStoryEnemy(u:MovieClip):Boolean {
        return u._stageHumanoidKey != null && u.是否为敌人 === true
            && u.操控编号 == -1 && u._name != _root.控制目标 && !u.NPC && !u.element
            && u.unitAIType == null && !u.是否为佣兵 && u.佣兵数据 == null
            && !u.__mercArenaOpponent && !u._arenaCalibrationUnit && u._arenaContext == null
            && u._arenaRound == null && u._parent === _root.gameworld;
    }

    public static function usesProbability(u:MovieClip):Boolean {
        if (!isStoryEnemy(u) || u.单位键 !== u._stageHumanoidKey) return false;
        switch (u.单位键) {
            case "通缉犯.尾上世莉架": return u.单位编号 == 271;
            case "彩蛋.文天.敌": return u.单位编号 == 295;
            case "彩蛋.奇美拉.III型": return u.单位编号 == 303;
            case "彩蛋.杂交熊.I型": return u.单位编号 == 305;
            case "彩蛋.杂交熊.II型.绯红女皇": return u.单位编号 == 306;
            case "彩蛋.杂交熊.II型.武神之刃": return u.单位编号 == 307;
            case "天网.92式人狼.MG42": return u.单位编号 == 349;
        }
        return false;
    }

    public static function presetKey(u:MovieClip):String {
        if (u.单位编号 == 271 && (u.等级 == 30 || u.等级 == 40) && usesProbability(u))
            return "尾上世莉架_" + u.等级;
        return null;
    }

    public static function retreatExpired(u:MovieClip, duration:Number, spent:Number):Boolean {
        return isStoryEnemy(u) && u.hp > 0 && spent >= (duration > 0 && isFinite(duration) ? duration : 120);
    }

    public static function chance(level:Number, distance:Number, serika:Boolean):Number {
        var percent:Number = distance > 0 ? Math.max(60 * level / distance, 20) : 100;
        return Math.min(100, serika ? percent * 3 : percent);
    }

    public function StoryHumanoidBehavior(unit:UnitAIData) {
        super(unit);
        rng = LinearCongruentialEngine.getInstance();
        nextAttack = nextChase = -1;
        resumeDecision = chaseReview = false;
        reconsider = true;
        var behavior:StoryHumanoidBehavior = this;
        this.AddStatus("StoryAttack", new FSM_Status(function() { behavior.think(); }, null, null));
        this.pushGateTransition("Sleeping", "StoryAttack", this.wakeupCheck);
    }

    public function sleep_enter():Void {
        if (data.self.操控编号 == -1 && data.self._name != _root.控制目标) {
            // 动作离开旧脑挂载段时保留一次恢复机会。单纯暂停不产生新判断。
            if (data.self.思考标签 == null && !AIEnvironment.isPaused()) resumeDecision = true;
            MovementResolver.clearInput(data.self);
        }
    }

    private function selectTarget(u:MovieClip, refresh:Boolean):Boolean {
        var t:MovieClip = data.target;
        if (t != null && t.hp > 0 && t._parent === u._parent && t.是否为敌人 != u.是否为敌人
            && !isNaN(t._x) && !t.无敌 && !refresh) return true;
        var threshold:Number = u.threatThreshold;
        if (threshold > 1) threshold = rng.randomIntegerStrict(1, threshold);
        var found:MovieClip = MovieClip(TargetCacheManager.findValidEnemyForAI(u, 1, threshold));
        if (found == null || !(found.hp > 0) || found._parent !== u._parent || isNaN(found._x)) {
            if (t != null || u.攻击目标 != "无") u.dispatcher.publish("aggroClear", u);
            data.target = null;
            return false;
        }
        if (found !== t || u.攻击目标 != found._name) u.dispatcher.publish("aggroSet", u, found);
        data.target = found;
        return true;
    }

    // 主角-文天的旧炮身在第 2 帧仍要读 [14] 的容量和按枪名索引的弹数。
    private static function missingCannonData(u:MovieClip):Boolean {
        return u.单位编号 == 295 && u._stageHumanoidKey === "彩蛋.文天.敌"
            && u.单位键 === u._stageHumanoidKey && u.刀 && u.长枪
            && (u.长枪属性数组 == null || u.长枪属性数组[14] == null
                || !(u.长枪属性数组[14][0] > 0) || u.长枪射击次数 == null
                || isNaN(u.长枪射击次数[u.长枪]));
    }

    private function chooseWeapon(u:MovieClip, frame:Number):Void {
        if (data.shooting || data.reloadTag) return;
        var mode:String = u.攻击模式;
        // 单一武器不向不存在的枪槽发切换请求。文天保留旧版近战判定及思考间隔。
        var desired:String;
        if (u.刀 && !u.长枪) desired = "兵器";
        else if (u.长枪 && !u.刀) desired = "长枪";
        else if (u.刀 && u.长枪) {
            var delay:Number = _root.佣兵思考时间间隔;
            if (!(delay > 0)) delay = 45;
            if (!isNaN(u.上次思考时间) && (frame - u.上次思考时间 <= delay || !rng.successRate(30))) return;
            u.上次思考时间 = frame + rng.randomInteger(0, delay);
            desired = mode != "兵器" && rng.successRate(Math.min(10000 / (3 * Math.max(1, data.absdiff_x)), 60))
                ? "兵器" : "长枪";
        }
        if (desired != null && desired != mode) u.攻击模式切换(desired);
    }

    // 每个可用技能等概率，单遍蓄水池采样，不分配临时候选表。
    public function pickSkill(u:MovieClip, distance:Number, now:Number):Object {
        var list:Array = u.已学技能表;
        var picked:Object = null;
        var count:Number = 0;
        for (var i:Number = 0; i < list.length; i++) {
            var sk:Object = list[i];
            if (!(sk.技能等级 > 0 && distance >= sk.距离min && distance <= sk.距离max)
                || (!isNaN(sk.上次使用时间) && now - sk.上次使用时间 <= sk.冷却 * 1000)
                || !AIEnvironment.canOfferSkill(u, sk)) continue;
            if (++count == 1 || rng.randomInteger(1, count) == 1) picked = sk;
        }
        return picked;
    }

    // 收招后站立可能只持续一帧。让行走控制块等到本轮 AI 看过现场，避免沿用上一招的 A。
    public function holdBladeRestart():Boolean {
        if (!resumeDecision) return false;
        var probe:Object = data.self.__storyHealProbe;
        if (probe != null && probe.heldSince == null) probe.heldSince = AIEnvironment.getFrame();
        return true;
    }

    public function think():Void {
        var u:MovieClip = data.self;
        if (!isStoryEnemy(u)) return;
        if (!(u.hp > 0) || AIEnvironment.isPaused() || u.思考标签 == null || u._封印冻结 || u._warlordActionAiHeld) {
            MovementResolver.clearInput(u);
            return;
        }
        data.updateSelf();
        var mode:String = u.攻击模式;
        var free:Boolean = u.状态 == mode + "站立" || u.状态 == mode + "行走" || u.状态 == mode + "跑";
        // 男模板容器也有思考标签。攻击中可维持原有按键节拍，动作结束再重想一次。
        if (!free || data.reloadTag || u.浮空) resumeDecision = true;
        // 敌方文天的刀招由素材自行接段，起手后松开按键，让攻击播完。
        if (data.reloadTag || u.浮空 || (!free && u.状态 != mode + "攻击")
            || (u.状态 == "兵器攻击" && u.单位编号 == 295 && usesProbability(u))) {
            MovementResolver.clearInput(u);
            return;
        }
        var frame:Number = AIEnvironment.getFrame();
        var chaseDue:Boolean = chaseReview && frame >= nextChase;
        if (free && (resumeDecision || chaseDue)) reconsider = true;
        var previous:MovieClip = data.target;
        var hasTarget:Boolean = selectTarget(u, free && reconsider);
        var contact:Boolean = hasTarget && previous !== data.target;
        if (contact) reconsider = true;

        // 同次更新内动作恢复、重获目标和旧脑抽签合并。动作锁期间不消耗待办判断。
        if (!hasTarget || contact || (free && resumeDecision)) {
            nextChase = -1;
            chaseReview = false;
        }
        if (free && u.hp < u.hp满血值 && (hasTarget ? reconsider : AIEnvironment.isAreaSafe())
            && usesProbability(u)) {
            var probe:Object = u.__storyHealProbe;
            if (probe != null) {
                probe.chance = null;
                probe.passed = null;
                probe.hp = u.hp;
                probe.stock = u.血包数量;
                probe.base = u.上次使用血包时间;
            }
            HealExecutor.tryLegacyHeal(u, frame);
            if (probe != null) {
                probe.recent.push({n:++probe.total, frame:frame, hp:probe.hp, stock:probe.stock,
                    base:probe.base, chance:probe.chance, passed:probe.passed, used:u.血包数量 < probe.stock,
                    heldSince:probe.heldSince,
                    reason:!hasTarget ? "safe" : (contact ? "contact" : (resumeDecision ? "resume" : (chaseDue ? "chase" : "attack")))});
                if (probe.recent.length > 4) probe.recent.shift();
            }
        }
        if (free && resumeDecision && u.__storyHealProbe != null) u.__storyHealProbe.heldSince = null;
        if (!hasTarget) {
            MovementResolver.clearInput(u);
            return;
        }
        data.updateTarget();
        if (reconsider && free) {
            chooseWeapon(u, frame);
            reconsider = resumeDecision = false;
            if (u.攻击模式 != mode || u.状态 == "攻击模式切换") {
                MovementResolver.clearInput(u);
                return;
            }
        }
        var range:Number = mode == "空手" ? 90 : (mode == "兵器" ? 150 : 400);
        var hold:Number = mode == "空手" ? 90 : (mode == "兵器" ? 150 : 200);
        data.xrange = u.x轴攻击范围 = range;
        data.zrange = u.y轴攻击范围 = 20;
        data.xdistance = u.x轴保持距离 = hold;
        var dx:Number = data.absdiff_x;
        var dz:Number = data.absdiff_z;
        if (dx > range || dz > 20) {
            MovementResolver.clearInput(u);
            if (!free) return;
            // 旧 Symbol 76 在追击时也从攻击段回跳。独立计时，刚进入射程仍可立即出手。
            if (frame >= nextChase) {
                chaseReview = rng.randomInteger(0, 4) == 0;
                nextChase = (nextChase >= 0 && frame - nextChase < 4 ? nextChase : frame)
                    + (chaseReview ? 10 : 6);
            }
            var mx:Number = dx > hold ? (data.diff_x > 0 ? 1 : -1) : 0;
            var mz:Number = dz > 12 ? (data.diff_z > 0 ? 1 : -1) : 0;
            // 仅向存活的敌对目标追击时沿用 Hero 的贴边通行探测，避免在 80px 裕量处折返。
            MovementResolver.applyBoundaryAwareMovement(data, u, mx, mz, undefined, undefined, true, false);
            if (!data.shooting && u.状态 != mode + "跑" && rng.randomInteger(0, 2) == 0) u.状态改变(mode + "跑");
            return;
        }
        nextChase = -1;
        chaseReview = false;
        u.左行 = u.右行 = u.上行 = u.下行 = false;
        if (data.diff_x != 0 && free) u.方向改变(data.diff_x > 0 ? "右" : "左");
        // 旧时间轴 4/5 回到攻击，1/5 重新思考。四帧调度保留余数，长时间受控不补发。
        if (frame < nextAttack) return;
        // 已给过一次正常主攻机会，缺旧接口且仍空闲时才转用现有刀槽接敌。
        if (free && mode == "长枪" && u.动作A && !data.shooting && !u.长枪射击ing && missingCannonData(u)) {
            MovementResolver.clearInput(u);
            u.上次思考时间 = frame;
            u.攻击模式切换("兵器");
            return;
        }
        var review:Boolean = rng.randomInteger(0, 4) == 0;
        if (review) reconsider = true;
        nextAttack = (frame - nextAttack < 4 && nextAttack >= 0 ? nextAttack : frame) + (review ? 10 : 6);
        var percent:Number = chance(u.等级, dx, u.单位编号 == 271);
        if (mode == "空手") percent = LegacyUnarmedSkillChance.limit(percent, u.佣兵技能概率抑制基数);
        if (free && !data.shooting && rng.successRate(percent)) {
            var now:Number = AIEnvironment.getTimerMs();
            var sk:Object = pickSkill(u, dx, now);
            if (sk != null) {
                u.动作A = u.动作B = false;
                u.技能等级 = sk.技能等级;
                AIEnvironment.routeSkill(u, sk.技能名);
                if (u.状态 == "技能" || u.状态 == "战技") {
                    resumeDecision = true;
                    sk.上次使用时间 = now;
                    return;
                }
            }
        }
        // 进了技能概率分支但没有合法技能时仍要普攻。
        u.动作A = true;
        u.动作B = mode == "双枪";
    }
}
