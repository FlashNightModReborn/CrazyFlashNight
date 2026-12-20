import org.flashNight.arki.unit.UnitAI.combat.strategies.ApproachLaneStrategy;
import org.flashNight.neur.StateMachine.FSM_Status;
import org.flashNight.neur.StateMachine.FSM_StateMachine;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitAI.combat.MovementResolver;
import org.flashNight.arki.unit.UnitAI.combat.WeaponEvaluator;
import org.flashNight.arki.unit.UnitAI.combat.strategies.EngageMovementStrategy;
import org.flashNight.arki.unit.UnitComponent.Targetcache.*;
import org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.spatial.move.Mover;

/**
 * 佣兵战斗模块 — 作为子状态机嵌入根机 HeroCombatBehavior
 *
 * 内部状态：Chasing (default) / Engaging
 * 退出条件：由根机 Gate 检测目标死亡/消失
 *
 * 动作决策：完全由 ActionArbiter 统一管线驱动
 */
class org.flashNight.arki.unit.UnitAI.behavior.HeroCombatModule extends FSM_StateMachine {

    private var _lastTargetCheckFrame:Number = -999;

    // 战术走位策略
    private var _movement:EngageMovementStrategy;
    private var _approach:ApproachLaneStrategy;

    // Input Composer 状态
    private var _stutterPhase:Number;  // stutter-step 走打交替: 0=走, 1=打
    private var _noFireTicks:Number;   // 连续无攻击输出的 tick 数（starvation guard）
    private var _lastReengageHoldLogFrame:Number;

    // 确定性随机源（可复现行为）
    private var _rng:LinearCongruentialEngine;

    // 火焰效果没有统一的命中距离。实际持续消耗而目标无损时，
    // 只为同一目标争取一次有限的接近机会，不改变武器数据和攻击门。
    // 返回 0=原流程，1=借用追击输入，2=回到交战短暂站定。
    private var _fireGap:Object;

    private function _sampleFireGap(self:MovieClip, t:MovieClip, frame:Number):Number {
        var gun:Object = self.长枪;
        var used:Number = Number(gun.value.shot);
        var kind:String = data.arbiter.getExecutor().getCurrentBodyType();
        var age:Number = frame - self._btFrame;
        if (!((self.是否为佣兵 === true || self.__mercArenaOpponent === true)
            && self.操控编号 == -1 && self._name != _root.控制目标
            && self.攻击模式 == "长枪" && gun.name === "吉他喷火器"
            && self.长枪属性.bullet === "火焰" && gun.value.weaponMode != "机枪"
            && used >= 0 && used <= self.长枪弹匣容量 && !self.man.换弹标签
            && kind != "skill" && kind != "preBuff" && kind != "reload"
            && self.状态 != "技能" && self.状态 != "战技" && !data.standby
            && data.absdiff_x <= data.xrange && data.absdiff_z <= data.zrange
            && self.hp满血值 > 0 && self.hp > self.hp满血值 * 0.6
            && !(age >= 0 && age <= 1 && self._btCount > 0)
            && data.arbiter.getRetreatUrgency() < 0.25
            && t.dispatcher != null && t.hp > 0 && self.hp > 0
            && t._parent === self._parent && self._parent === _root.gameworld
            && t !== self && self.攻击目标 === t._name
            && ((self.是否为敌人 === true && t.是否为敌人 === false)
                || (self.是否为敌人 === false && t.是否为敌人 === true))
            && !t.NPC && !t.无敌 && !t.man.无敌标签 && !t.防止无限飞
            && (t.shield == null || (typeof t.shield.isEmpty == "function" && t.shield.isEmpty() === true))
            && Math.abs(t._y - t.Z轴坐标) <= 1 && Math.abs(self._y - self.Z轴坐标) <= 1
            && TargetCacheManager.getEnemyCount(self, 1) == 1)) {
            _fireGap = null;
            return 0;
        }

        var w:Object = _fireGap;
        if (w != null && (w.target !== t || w.identity !== t.dispatcher || w.item !== gun
                || t.hp != w.hp || self.hp != w.ownHp || used < w.used
                || frame < w.last || frame - w.last > 4
                || Math.abs(t._x - w.x) > 16 || Math.abs(t.Z轴坐标 - w.z) > 8)) {
            w = null;
            _fireGap = null;
        }
        if (w == null) {
            if (data.absdiff_x >= 440) {
                _fireGap = {target:t, identity:t.dispatcher, item:gun, hp:t.hp, ownHp:self.hp,
                    x:t._x, z:t.Z轴坐标, first:-1, last:frame, used:used, spent:0, phase:0};
            }
            return 0;
        }
        if (frame == w.last) return 0;
        w.last = frame;
        if (w.phase == 0) {
            if (data.absdiff_x < 440) {
                _fireGap = null;
                return 0;
            }
            // 孤立的两段输入不能拼成一段持续失效。换弹回卷在上面单独复位。
            if (w.first >= 0 && frame - w.recent > 16) {
                w.first = -1;
                w.spent = 0;
            }
            if (used > w.used) {
                if (w.first < 0) w.first = frame;
                w.spent += used - w.used;
                w.used = used;
                w.recent = frame;
            }
            if (w.first < 0 || frame - w.first < 56 || w.spent < 6 || frame - w.recent > 12) return 0;
            w.phase = 1;
            w.limit = frame + 88;
        }
        if (w.phase == 1) {
            if (data.absdiff_x <= 350) {
                w.phase = 2;
                w.limit = frame + 36;
            } else if (frame < w.limit) {
                return 1;
            } else {
                w.phase = 3;
            }
        }
        if (w.phase == 2) {
            if (frame < w.limit) return 2;
            w.phase = 3;
        }
        return 0;
    }

    public function HeroCombatModule(_data:UnitAIData) {
        // machine-level onEnter: 重入时强制重置到 Chasing
        super(null, function() { this.ChangeState("Chasing"); }, null);
        this.data = _data;
        this._movement = new EngageMovementStrategy();
        this._stutterPhase = 0;
        this._noFireTicks = 0;
        this._lastReengageHoldLogFrame = -999;
        this._rng = LinearCongruentialEngine.getInstance();

        // 闭包捕获子状态机引用 — engage() 需要访问 HeroCombatModule 实例方法
        // FSM_Status 回调中 this = FSM_Status 无法直接访问
        var module:HeroCombatModule = this;

        this.AddStatus("Chasing", new FSM_Status(this.chase, this.chase_enter, null));
        this.AddStatus("Engaging", new FSM_Status(
            function() { module.engage(); },
            this.engage_enter,
            null
        ));

        // 内部 Gate: 距离判定
        this.transitions.push("Chasing", "Engaging", function() {
            if (AIEnvironment.getFrame() < _data._retreatReengageHoldUntil) {
                return false;
            }
            var self:MovieClip = _data.self;
            if (self.攻击模式 == "长枪") {
                var contact:Number = WeaponEvaluator.strictGunLimit(self);
                if (contact > 0) return WeaponEvaluator.withinContact(_data, self, contact);
            }
            if (self.操控编号 == -1) {
                // Gate 早于当次 chase。换敌、跑入射程或被击退时均不能沿用上次的距离。
                var live:MovieClip = _data.target;
                if (live == null || !(live.hp > 0) || live._parent !== self._parent) return false;
                var z:Number = isNaN(live.Z轴坐标) ? live._y : live.Z轴坐标;
                return Math.abs(self._x - live._x) <= _data.xrange
                    && Math.abs(self.Z轴坐标 - z) <= _data.zrange;
            }
            return _data.absdiff_z <= _data.zrange && _data.absdiff_x <= _data.xrange;
        }, true);
        this.transitions.push("Engaging", "Chasing", function() {
            // 迟滞退出：防止连招中被击退一帧就切回追击断段
            // 基础迟滞 1.2 + 勇气加成 0~0.3 → 退出阈值 1.2~1.5 倍射程
            var exitMult:Number = 1.2;
            if (_data.personality != null) {
                exitMult += (_data.personality.勇气 || 0) * 0.3;
            }
            // 近战连招中：大幅加宽退出阈值（1.7~2.0 倍）
            // 防止连招前段推人/自身被击退导致越界切回追击
            var s:MovieClip = _data.self;
            if (s.攻击模式 == "长枪") {
                var contact:Number = WeaponEvaluator.strictGunLimit(s);
                if (contact > 0) return !WeaponEvaluator.withinContact(_data, s, contact);
            }
            if (s.状态 == "空手攻击" || s.状态 == "兵器攻击") {
                exitMult += 0.5;
            }
            // 与进入门使用同一时点的距离。否则高速贴近会在两个状态间反复切换。
            if (s.操控编号 == -1) {
                var live:MovieClip = _data.target;
                if (live == null || !(live.hp > 0) || live._parent !== s._parent) return true;
                var z:Number = isNaN(live.Z轴坐标) ? live._y : live.Z轴坐标;
                return Math.abs(s._x - live._x) > _data.xrange * exitMult
                    || Math.abs(s.Z轴坐标 - z) > _data.zrange;
            }
            return _data.absdiff_z > _data.zrange || _data.absdiff_x > _data.xrange * exitMult;
        }, true);
    }

    // ═══════ 追击（射程外）═══════

    public function chase_enter():Void {
        var self:MovieClip = data.self;
        var frame:Number = AIEnvironment.getFrame();
        _movement.reset(); // 脱离交战，重置走位状态
        if (_approach != null) _approach.reset();
        // 同步外部攻击目标变更
        var extTarget:String = self.攻击目标;
        if (extTarget && extTarget != "无") {
            var resolved = AIEnvironment.resolveUnit(extTarget);
            if (resolved != null && resolved.hp > 0 && resolved != data.target) {
                data.target = resolved;
            }
        }
        if (data.target != null) {
            self.dispatcher.publish("aggroSet", self, data.target);
        }
        // 追击计时：用于检测长时间追不上目标
        data._chaseStartFrame = frame;
    }

    public function chase(closeFireGap:Boolean):Void {
        var self:MovieClip = data.self;
        var frame:Number = AIEnvironment.getFrame();
        MovementResolver.clearInput(self);

        // 目标失效守卫（T0-1：增加 hp 校验，防止追尸体）
        var t:MovieClip = data.target;
        if (t == null || isNaN(t._x) || !(t.hp > 0)) return;

        data.updateSelf();
        data.updateTarget();

        if (AIEnvironment.isAutonomousMercenary(self) && _burstExit(self, AIEnvironment.getFrame())) return;
        if (_crossLine(self, AIEnvironment.getFrame())) {
            data.arbiter.tickEvasion(UnitAIData(data));
            return;
        }

        // ── 周期性目标评估（近身感知 + 转火）──
        if (_checkTargetSwitch()) {
            data.updateTarget();
        }

        // ── 统一动作管线 ──
        // 预战buff + 换弹 + 武器评估 全部收敛到 arbiter.tick()
        // arbiter 内部按中断规则互斥，不再有覆盖冲突
        if (data.closeCombatUntil > AIEnvironment.getFrame() && self.状态 == "攻击模式切换") return;
        data.arbiter.tick(data, "chase");

        if (frame < data._retreatReengageHoldUntil
            && data.absdiff_x <= data.xrange && data.absdiff_z <= data.zrange
            && (AIEnvironment.isAIDebug() || AIEnvironment.getAILogLevel() >= 2)
            && frame - _lastReengageHoldLogFrame >= 12) {
            _lastReengageHoldLogFrame = frame;
            AIEnvironment.log("[ENG-HOLD] " + self.名字
                + " RETREAT_COOLDOWN"
                + " left=" + (data._retreatReengageHoldUntil - frame)
                + " xDist=" + Math.round(data.absdiff_x)
                + " zDist=" + Math.round(data.absdiff_z)
                + " urg=" + Math.round(data.arbiter.getRetreatUrgency() * 100)
                + " enc=" + Math.round(data.arbiter.getEncirclement() * 100));
        }

        // 动作保护期：禁止跑步切换/移动输入，避免打断技能/换弹动画
        // 技能：只有技能才能取消技能
        // 换弹：跑步/移动可能打断换弹动画导致"没子弹发呆"
        var bt:String = data.arbiter.getExecutor().getCurrentBodyType();
        if (bt == "skill" || bt == "preBuff" || self.状态 == "技能" || self.状态 == "战技"
            || self.man.换弹标签) {
            return;
        }

        // Z轴计算：统一使用 data.diff_z（基于 Z轴坐标，与碰撞层一致）
        // 不再自行用 _y 计算，避免跳跃/浮空/受击抖动导致 Z 对齐错向
        var zDiff:Number = data.diff_z;
        var absZDiff:Number = data.absdiff_z;

        // ── 近战追击兜底：仅在Z轴已对齐时输出平A，避免"空挥锁帧"阻碍对齐 ──
        // 远程追击不攻击（缩距优先，不浪费弹药）
        // 近战在射程内应立即输出，避免"切到近战后只追不打"
        var atkMode:String = self.攻击模式;
        var closingRange:Number = atkMode == "长枪" ? WeaponEvaluator.contactRange(self) : 0;
        var blind:Number = WeaponEvaluator.contactMinimum(self, closingRange);
        if (closingRange > 0 && (data.absdiff_x > closingRange || data.absdiff_x < blind || absZDiff > data.zrange)) {
            self.动作A = false;
            self.动作B = false;
        }
        if ((atkMode == "空手" || atkMode == "兵器")
            && data.absdiff_x <= data.xrange
            && absZDiff <= data.zrange) {
            if (!data.shooting && self.状态 != "技能" && self.状态 != "战技") {
                self.动作A = true;
            }
        }

        // 跑步切换：Z 轴基本对齐后再切跑，避免跑步高速导致 Z 轴抖动
        // absZDiff > 20 时保持走路（低速精确对齐），对齐后才允许跑步追击
        var closing:Boolean = self.操控编号 == -1 && !data.standby
            && (atkMode == "空手" || atkMode == "兵器" || closingRange > 0);
        if (!closing && !data.shooting && !self.man.换弹标签 && _rng.randomInteger(0, 2) == 0) {
            if (absZDiff <= 20) {
                self.状态改变(self.攻击模式 + "跑");
            }
        }

        // ── 收集移动意图 + 统一边界感知输出 ──

        // Z轴意图（5px 死区避免来回抖动）
        var wantZ:Number = 0;
        var fastLine:Boolean = AIEnvironment.isAutonomousMercenary(self) && closing && data.absdiff_x > data.xrange + self.跑X速度 * 5
            && Math.abs(data.y - data.z) <= 1 && !data.shooting;
        var runBand:Number = Math.min(16, data.zrange * 0.8);
        if (absZDiff > (fastLine ? Math.max(5, runBand) : 5)) {
            wantZ = (zDiff < 0) ? -1 : 1; // diff_z<0=自身偏下→上行(-1)
        }

        // T2-A：预测拦截 — 朝预测位置移动而非当前位置
        var leadFrames:Number = 0;
        if (!isNaN(data.targetVX) && data.targetVX != 0) {
            var spd:Number = self.跑X速度;
            if (isNaN(spd) || spd <= 0) spd = (self.行走X速度 || 5) * 2;
            leadFrames = data.absdiff_x / (spd + 1);
            if (leadFrames < 4) leadFrames = 4;
            if (leadFrames > 12) leadFrames = 12;
        }
        var predTx:Number = data.tx + (data.targetVX || 0) * leadFrames;
        // 目标突进或换向不可把追击点投到身后。过长的外推会让队友同时折返。
        if (AIEnvironment.isAutonomousMercenary(self) && self.操控编号 == -1 && (predTx - data.x) * data.diff_x <= 0) predTx = data.tx;

        // X轴意图（保持距离，朝预测位置）
        // 防发呆：keepX 不得大于 xrange，否则会停在射程外进不了 engage
        var keepX:Number = (closeFireGap === true) ? 350 : data.xdistance;
        if (keepX > data.xrange) keepX = data.xrange;
        var wantX:Number = 0;
        if (data.x > predTx + keepX) {
            wantX = -1; // 左移接近
        } else if (data.x < predTx - keepX) {
            wantX = 1;  // 右移接近
        }

        // 同点出发时后选者先横向错开一步。只改变首个可行的移动意图，绝不空等。
        if (self._splitApproach.align === true && self._splitApproach.name == t._name
                && self.操控编号 == -1 && frame - self._splitApproach.frame <= 28) {
            self._splitApproach.align = false;
            if (wantZ != 0 && wantX != 0 && absZDiff > 24 && !data.shooting
                    && Mover.isDirectionWalkable(self, 0, wantZ, 16)) wantX = 0;
        }

        // 近端盲区内优先退出空挥位置，移动仍受墙壁与障碍约束。
        if (data.absdiff_x < blind && !data.shooting) {
            wantX = data.diff_x > 0 ? -1 : 1;
        }
        var supportStep:Boolean = false;
        var preparedStep:Boolean = false;
        // 跟进者从另一侧接近。在有效 Z 范围内错开，进攻、贴边和紧急撤离不受影响。
        if (AIEnvironment.isAutonomousMercenary(self) && data.supportLane != 0 && closing && wantX * data.diff_x > 0
                && data.absdiff_x > data.xrange + self.跑X速度 * 5 && data.zrange >= 20 && !data.shooting
                && absZDiff <= 20 && data.bndUpDist > 75 && data.bndDownDist > 75
                && Math.abs(data.y - data.z) <= 1) {
            var lane:Number = data.supportLane;
            if (zDiff * lane <= -7) wantZ = 0;
            else if (Mover.isDirectionWalkable(self, wantX, lane, 24)) {
                wantZ = lane;
                supportStep = true;
            }
        }
        // 仅在本来就向前追击时短暂错线，绝不为等增益停脚、折返或沿墙硬挤。
        if ((closing || data.absdiff_x > data.xrange + 48) && wantX * data.diff_x > 0
                && !data.shooting && !self.浮空 && data.bndUpDist > 68 && data.bndDownDist > 68) {
            var coverStep:Number = data.arbiter.getPreparationStep(data, frame);
            if (coverStep != 0 && Mover.isDirectionWalkable(self, wantX, coverStep, 30)) {
                wantZ = coverStep;
                preparedStep = true;
                supportStep = false;
            }
        }
        // 对高血量对手保留少量轴差。仍须进入本人的攻击纵深，不能为绕行放弃输出。
        if (closing && !self.是否为敌人 && AIEnvironment.isAutonomousMercenary(self)
                && data.target.hp满血值 > self.hp满血值 * 1.7 && data.zrange >= 22
                && wantX * data.diff_x > 0 && data.absdiff_x < 780 && data.absdiff_x > data.xrange
                && data.bndUpDist > 72 && data.bndDownDist > 72 && !data.shooting && !self.浮空) {
            if (absZDiff >= 14 && absZDiff <= data.zrange) wantZ = 0;
            else if (absZDiff < 14 && data.absdiff_x > data.xrange + 80) {
                var flank:Number = absZDiff > 2 ? (zDiff > 0 ? -1 : 1)
                        : (data.bndUpDist > data.bndDownDist ? -1 : 1);
                if (Mover.isDirectionWalkable(self, wantX, flank, 24)) wantZ = flank;
            }
        }
        // 统一处理边界碰撞：沿墙滑行 / 角落突围 / 正常输出
        // 仅追击可以穿过用于避让的软边界，实际障碍仍由 MovementResolver 检查。
        var policy:String = AIEnvironment.approachPolicy(self);
        if (policy != null) {
            if (_approach == null) _approach = new ApproachLaneStrategy();
            var previousZ:Number = wantZ;
            var reserved:Boolean = supportStep || preparedStep || data.supportLane != 0 || closeFireGap === true;
            wantZ = _approach.choose(UnitAIData(data), frame, wantX, wantZ, policy, reserved);
            if (self._aiTrial != null && AIEnvironment.isFireTrial(self)) {
                self._aiTrial.recordLane(self, frame, wantX, previousZ, wantZ, _approach);
            }
        } else if (self._aiTrial != null && self._aiAudit.motion != null && self._aiAudit.motion.stage != "lane"
                && AIEnvironment.isFireTrial(self) && !supportStep) {
            var probe:Object = self._aiTrial.steer(data, wantX, wantZ, 1);
            wantX = probe.x;
            wantZ = probe.z;
        }
        MovementResolver.applyBoundaryAwareMovement(UnitAIData(data), self, wantX, wantZ, undefined, undefined, true, supportStep);
        // 等实际方向确定后起跑。留足一轮更新的刹停余量，避免顶墙或在近身反复切跑。
        if (closing && wantX * data.diff_x > 0 && (absZDiff <= 5 || (fastLine && (wantZ == 0 || absZDiff > 44)))
                && !data.shooting && !self.man.换弹标签
                && !self.动作A && !self.动作B && self.攻击模式 == atkMode
                && (self.状态 == atkMode + "站立" || self.状态 == atkMode + "行走")
                && (wantX < 0 ? self.左行 : self.右行)
                && Math.abs(data.y - data.z) <= 1 && self.跑X速度 > self.行走X速度
                && data.absdiff_x > data.xrange + self.跑X速度 * 4
                && Mover.isDirectionWalkable(self, wantX, wantZ, self.跑X速度 * 4)) {
            self.状态改变(atkMode + "跑");
        }
    }

    // ═══════ 交战（射程内）═══════

    public function engage_enter():Void {
        MovementResolver.clearInput(data.self);
        _stutterPhase = 0;
        _noFireTicks = 0;
    }

    public function engage():Void {
        var self:MovieClip = data.self;

        MovementResolver.clearInput(self);

        // 目标失效守卫（T0-1：增加 hp 校验，防止攻击尸体）
        var t:MovieClip = data.target;
        if (t == null || isNaN(t._x) || !(t.hp > 0)) return;

        data.updateSelf();
        data.updateTarget();

        if (AIEnvironment.isAutonomousMercenary(self) && _burstExit(self, AIEnvironment.getFrame())) return;
        if (_crossLine(self, AIEnvironment.getFrame())) {
            data.arbiter.tickEvasion(UnitAIData(data));
            return;
        }

        // ── 周期性目标评估（近身感知 + 转火）──
        if (_checkTargetSwitch()) {
            data.updateTarget();
            t = data.target;
        }

        // 交战中再次换敌也要核实接触范围。连招、技能和换弹仍归原动作处理。
        if (data.closeCombatUntil > AIEnvironment.getFrame() && self.状态 == "攻击模式切换") return;
        var modeNow:String = self.攻击模式;
        var currentLimit:Number = modeNow == "长枪" ? WeaponEvaluator.strictGunLimit(self) : 0;
        if (currentLimit > 0 && !WeaponEvaluator.withinContact(UnitAIData(data), self, currentLimit)
                && self.状态 != "技能" && self.状态 != "战技" && !self.man.换弹标签) {
            this.chase(false);
            return;
        }
        if (self.操控编号 == -1 && (modeNow == "空手" || modeNow == "兵器")
                && (data.absdiff_x > data.xrange || data.absdiff_z > data.zrange)
                && (self.状态 == modeNow + "站立" || self.状态 == modeNow + "行走" || self.状态 == modeNow + "跑")
                && !data.shooting && !self.man.换弹标签) {
            this.chase(false);
            return;
        }

        // 面朝目标
        if (data.x > data.tx) {
            self.方向改变("左");
        } else if (data.x < data.tx) {
            self.方向改变("右");
        }

        // ═══════════════════════════════════════════════════════
        // Input Composer — 4 阶段统一裁决开火/走位
        //
        // 设计原则（业界标准 Action Scheduler 模式）：
        //   同一帧内"移动意图+开火意图"统一合成，
        //   单一裁决点解决冲突，禁止下游后处理层覆盖上游决策。
        //
        // Phase 1: Arbiter → 收集开火意图
        // Phase 2: Movement → 写入移动键，返回模式代码
        // Phase 3: Compose → 按模式/能力统一裁决
        // Phase 4: Starvation Guard → 防输出饥饿
        // ═══════════════════════════════════════════════════════

        var frame:Number = AIEnvironment.getFrame();

        // ── Phase 1: Arbiter — 收集开火意图 ──
        var fireContact:Number = 0;
        if (currentLimit > 0) {
            _fireGap = null;
        } else if ((_fireGap != null || self.长枪.name === "吉他喷火器")) {
            fireContact = _sampleFireGap(self, t, frame);
            if (fireContact == 1) {
                this.chase(true);
                return;
            }
        }
        data.arbiter.tick(data, "engage");
        var wantFire:Boolean = self.动作A;
        var wantFireB:Boolean = self.动作B;

        // ── Phase 2: Movement — 战术走位（纯移动输出）──
        var bodyType:String = data.arbiter.getExecutor().getCurrentBodyType();
        var inSkill:Boolean = (bodyType == "skill" || bodyType == "preBuff"
                            || bodyType == "reload"
                            || self.状态 == "技能" || self.状态 == "战技");

        // 清除开火输入，保证走位阶段的输入隔离
        self.动作A = false;
        self.动作B = false;

        var moveMode:Number = (fireContact == 2 && !inSkill
            && data.arbiter.getRetreatUrgency() < 0.25 && data.arbiter.getEncirclement() <= 0.2)
            ? 0 : _movement.apply(UnitAIData(data), self, frame, inSkill);
        var pureMoveHold:Boolean = (!isNaN(self._pureMoveUntilFrame) && frame < self._pureMoveUntilFrame);
        var pureMoveNow:Boolean = (moveMode == 2
            && data.arbiter.getRetreatUrgency() >= 0.95
            && data.arbiter.getEncirclement() >= 0.95
            && data.arbiter.getNearbyCount() >= 4);
        if (pureMoveNow) {
            var pureMoveHoldFrames:Number = data.personality.pureMoveHoldFrames;
            if (isNaN(pureMoveHoldFrames) || pureMoveHoldFrames < 4) pureMoveHoldFrames = 8;
            self._pureMoveUntilFrame = frame + pureMoveHoldFrames;
            pureMoveHold = true;
        }
        if (pureMoveHold) {
            wantFire = false;
            wantFireB = false;
            if (!inSkill && data.arbiter.getExecutor().getCurrentBodyType() == "attack") {
                data.arbiter.getExecutor().expireBodyCommit();
            }
            if ((AIEnvironment.isAIDebug() || AIEnvironment.getAILogLevel() >= 2)
                && frame - _lastReengageHoldLogFrame >= 12) {
                _lastReengageHoldLogFrame = frame;
                AIEnvironment.log("[ENG-HOLD] " + self.名字
                    + " PURE_MOVE"
                    + " left=" + (self._pureMoveUntilFrame - frame)
                    + " xDist=" + Math.round(data.absdiff_x)
                    + " zDist=" + Math.round(data.absdiff_z)
                    + " urg=" + Math.round(data.arbiter.getRetreatUrgency() * 100)
                    + " enc=" + Math.round(data.arbiter.getEncirclement() * 100));
            }
        }

        // ── Phase 3: Compose — 统一裁决开火/走位 ──
        var moving:Boolean = (self.左行 || self.右行 || self.上行 || self.下行);

        if (pureMoveHold && !inSkill) {
            if (moving && !data.shooting) {
                self.状态改变(self.攻击模式 + "跑");
            }
        } else if (inSkill || !moving || self.移动射击 == true
            || moveMode == 0 || moveMode == 3) {
            // 无冲突：技能中/无移动/移动射击/无脉冲/贴墙 → 恢复开火意图
            self.动作A = wantFire;
            self.动作B = wantFireB;
        } else if (moveMode == 2) {
            // 硬性闪避：完全抑制开火，保持移动（动作A/B 已清零）
            if (!data.shooting) {
                self.状态改变(self.攻击模式 + "跑");
            }
        } else {
            // 正常走位脉冲 (moveMode==1)：stutter-step 走打交替
            _stutterPhase = 1 - _stutterPhase;
            if (_stutterPhase == 1) {
                // 开火帧：停步让出攻击窗口
                self.左行 = false;
                self.右行 = false;
                self.上行 = false;
                self.下行 = false;
                self.动作A = wantFire;
                self.动作B = wantFireB;
            } else {
                // 走位帧：保持移动，抑制开火（动作A/B 已清零）
                if (!data.shooting) {
                    self.状态改变(self.攻击模式 + "跑");
                }
            }
        }

        if (self.攻击模式 == "长枪" && !inSkill) {
            var limitAfter:Number = WeaponEvaluator.strictGunLimit(self);
            if (limitAfter > 0 && !WeaponEvaluator.withinContact(UnitAIData(data), self, limitAfter)) {
                self.动作A = false;
                self.动作B = false;
                return;
            }
        }
        // ── Phase 4: Starvation Guard — 防输出饥饿 ──
        // 连续 N tick 无有效攻击输出 → 强制开火窗口
        // 跳过：技能/换弹中（单位正在做有意义的动作）、硬性闪避（生存优先）
        if (!inSkill && moveMode != 2 && !pureMoveHold) {
            if (self.动作A || data.shooting == true) {
                _noFireTicks = 0;
            } else {
                _noFireTicks++;
                if (_noFireTicks >= 3) {
                    // 强制开火窗口：停步攻击
                    self.左行 = false;
                    self.右行 = false;
                    self.上行 = false;
                    self.下行 = false;
                    self.动作A = true;
                    if (self.攻击模式 === "双枪") self.动作B = true;
                    _noFireTicks = 0;
                }
            }
        }

        // 防呆兜底：管线未产出动作 + 无 commitment → 默认普攻
        // getCurrentBodyType()==null 蕴含 !isBodyCommitted()（无类型 = 无承诺）
        if (!self.动作A && data.shooting != true) {
            var st:String = self.状态;
            if (st != "技能" && st != "战技"
                && data.arbiter.getExecutor().getCurrentBodyType() == null
                && !pureMoveHold) {
                self.动作A = true;
                if (self.攻击模式 === "双枪") self.动作B = true;
            }
        }

        // 目标死亡检查
        if (t.hp <= 0 || t.hp == undefined) {
            self.dispatcher.publish("aggroClear", self);
        }
    }

    // ═══════ 目标切换（近距离感知）═══════

    /**
     * _checkTargetSwitch — 周期性检测更近的敌人
     *
     * 使用 TargetCacheManager.findNearestEnemy 感知被近身。
     * 距离比率迟滞：新目标必须显著更近才切换（避免频繁转火）。
     * 检测频率 / 迟滞阈值由人格参数驱动。
     *
     * @return Boolean 是否发生了目标切换
     */
    private function _checkTargetSwitch():Boolean {
        var self:MovieClip = data.self;
        var frame:Number = AIEnvironment.getFrame();

        // 分路后给有效目标一个短追击窗口，避免首轮周期查询立刻改回同一人。
        if (self._splitApproach != undefined) {
            var split:Object = self._splitApproach;
            var focus:String = AIEnvironment.getFocusTarget(self);
            var assigned:MovieClip = data.target;
            if (frame >= split.frame && frame - split.frame <= 28 && self.操控编号 == -1
                    && (!focus || focus == "无") && assigned.hp > 0 && !assigned.无敌
                    && split.name == assigned._name && self.攻击目标 == split.name
                    && assigned._parent === self._parent && self.是否为敌人 !== assigned.是否为敌人
                    && self._parent[split.ally].hp > 0 && data.absdiff_x > 150
                    && !(self._btCount > 0 && frame - self._btFrame <= 1)) return false;
            delete self._splitApproach;
        }

        var pickByReach:Boolean = AIEnvironment.isAutonomousMercenary(self);
        if (pickByReach) {
            // 保护玩家指令和已经起手的动作。射击允许在目标脱离弹道时转火。
            var focusOrder:String = AIEnvironment.getFocusTarget(self);
            if ((focusOrder && focusOrder != "无")
                    || self.状态 == "技能" || self.状态 == "战技" || self.man.换弹标签
                    || self.状态 == "空手攻击" || self.状态 == "兵器攻击") return false;
        }
        // 同向来敌不会产生左右包围度。手枪手仍需对真正挡在前方的活敌作出反应。
        if (pickByReach && !self.刀 && !self.长枪 && (self.手枪 || self.手枪2)
                && _watchFront(self, frame)) return true;
        // 人格参数驱动检测频率
        var p:Object = data.personality;
        var interval:Number = 12;
        if (p != null && !isNaN(p.targetSwitchInterval)) {
            interval = p.targetSwitchInterval;
        }

        if (frame - _lastTargetCheckFrame < interval) return false;
        _lastTargetCheckFrame = frame;

        // 目标采样（低成本）：最近 / 最近活跃威胁 / 最近残血
        // 说明：不做全局扫描与怪物特判，只用通用信号提升 1vN 的转火质量。
        var searchLimit:Number = 12;
        var candNearest:MovieClip = MovieClip(TargetCacheManager.findNearestEnemy(self, 1));
        var candActive:MovieClip = MovieClip(TargetCacheManager.findNearestEnemyWithFilter(
            self, 1, _filterActiveThreat,
            searchLimit, undefined
        ));
        var candLowHP:MovieClip = MovieClip(TargetCacheManager.findNearestLowHPEnemy(self, 1, searchLimit));

        var selfZ:Number = self.Z轴坐标;
        if (isNaN(selfZ)) selfZ = self._y;

        // 选出最佳候选（同战团Z过滤）
        var best:MovieClip = null;
        var bestScore:Number = -999;
        var samples:Array = [candNearest, candActive, candLowHP];
        if (pickByReach) {
            // 复用空间缓存。只增加少数同线或正在靠近主角的对手，候选有硬上限。
            var local:Array = AIEnvironment.localOpponents(self, 12, 780, 60, 0);
            var count:Number = local.length;
            var lead:MovieClip = data.player;
            for (var j:Number = 0; j < count && samples.length < 8; j++) {
                var other:MovieClip = local[j];
                if (other == null || other === data.target || other === candNearest
                        || other === candActive || other === candLowHP || !(other.hp > 0)
                        || other._parent !== self._parent || other.无敌 || other.NPC || other.element
                        || !other._name || isNaN(other._x) || typeof other.是否为敌人 != "boolean"
                        || other.是否为敌人 === self.是否为敌人) continue;
                var localZ:Number = isNaN(other.Z轴坐标) ? other._y : other.Z轴坐标;
                if (isNaN(localZ)) continue;
                if (Math.abs(selfZ - localZ) <= data.zrange ||
                        (!self.是否为敌人 && lead != null && other.攻击目标 == lead._name)) samples.push(other);
            }
        }
        for (var si:Number = 0; si < samples.length; si++) {
            var c:MovieClip = samples[si];
            if (c == null || !(c.hp > 0) || c._x == undefined) continue;
            if (pickByReach && (c._parent !== self._parent || c.无敌 || c.NPC || c.element || !c._name
                    || typeof c.是否为敌人 != "boolean" || c.是否为敌人 === self.是否为敌人)) continue;
            var cz:Number = c.Z轴坐标;
            if (isNaN(cz)) cz = c._y;
            if (pickByReach && (isNaN(cz) || isNaN(c._x))) continue;
            if (Math.abs(selfZ - cz) > 60) continue;
            var sc:Number = _scoreTarget(c, self, p);
            if (sc > bestScore) {
                bestScore = sc;
                best = c;
            }
        }

        if (best == null) return false;

        var t:MovieClip = data.target;

        // 无当前目标 → 直接获取
        if (t == null || t.hp <= 0) {
            _switchTarget(best);
            return true;
        }

        // 已是当前目标 → 跳过
        if (best == t) return false;

        // T1-B：多维目标评分（距离 + 残血优先 → 高效清场）
        var currentScore:Number = _scoreTarget(t, self, p);

        var ratio:Number = 0.5;
        if (p != null && !isNaN(p.targetSwitchRatio)) {
            ratio = p.targetSwitchRatio;
        }

        // 迟滞：新目标必须明显更优才切换（ratio 作为优势阈值）
        if (bestScore > currentScore * (1 + ratio) + (pickByReach ? 0.055 : 0)) {
            _switchTarget(best);
            return true;
        }

        return false;
    }

    /**
     * _scoreTarget — 多维目标优先级评分
     *
     * 维度：
     *   1) 距离（近优先）
     *   2) HP比率（残血优先，高效清场）
     *   3) 活跃威胁（正在攻击/技能的敌人更优先）
     *   4) 补刀窗口（极残血目标强优先：减少威胁源数量）
     */
    private function _scoreTarget(candidate:MovieClip, self:MovieClip, p:Object):Number {
        // 距离分（反比，归一化到 0~1）
        var dist:Number = Math.abs(self._x - candidate._x);
        var distScore:Number = 1.0 / (1.0 + dist * 0.005); // 200px→0.5, 400px→0.33

        // HP分（残血→高分，高效清场）
        var maxHP:Number = candidate.hp满血值;
        var hpRatio:Number = (maxHP > 0) ? candidate.hp / maxHP : 1;
        if (isNaN(hpRatio) || hpRatio > 1) hpRatio = 1;
        if (hpRatio < 0) hpRatio = 0;
        var hpScore:Number = 1.0 - hpRatio; // 满血=0, 残血=~1

        // 权重：经验高→残血优先，经验低→距离优先
        var wHP:Number = 0.3;
        if (p != null && !isNaN(p.经验)) {
            wHP = 0.3 + p.经验 * 0.3; // 0.3 ~ 0.6
        }
        var score:Number = distScore * (1.0 - wHP) + hpScore * wHP;

        // 活跃威胁：正在攻击/施技的敌人优先处理（降低入射伤害）
        var activeThreat:Boolean = (AIEnvironment.isShooting(candidate)
            || candidate.状态 == "技能" || candidate.状态 == "战技");
        if (activeThreat) {
            var strat:Number = (p != null && !isNaN(p.谋略)) ? p.谋略 : 0;
            score += 0.15 + strat * 0.25; // 0.15~0.40
        }

        // 补刀窗口：极残血目标强优先（减少威胁源数量）
        if (hpRatio < 0.2) {
            var fin:Number = (0.2 - hpRatio) / 0.2; // 0~1
            var exp:Number = (p != null && !isNaN(p.经验)) ? p.经验 : 0;
            score += fin * (0.25 + exp * 0.25); // 0~0.50
        }

        // 背后威胁：若候选与当前目标分居两侧且距离近，提升优先级
        // 近似"不要让敌人出现在身后"，不依赖怪物类型。
        var cur:MovieClip = data.target;
        if (cur != null && cur != candidate && cur.hp > 0 && cur._x != undefined && dist < 160) {
            var frontSide:Number = (cur._x >= self._x) ? 1 : -1;
            var candSide:Number = (candidate._x >= self._x) ? 1 : -1;
            if (candSide != frontSide) {
                score += activeThreat ? 0.25 : 0.15;
            }
        }

        if (AIEnvironment.isAutonomousMercenary(self)) {
            var plane:Number = isNaN(candidate.Z轴坐标) ? candidate._y : candidate.Z轴坐标;
            var gapZ:Number = Math.abs(self.Z轴坐标 - plane);
            var reach:Number = self.攻击模式 == "长枪" ? WeaponEvaluator.contactRange(self) : 0;
            var minimum:Number = WeaponEvaluator.contactMinimum(self, reach);
            if (!(reach > 0)) reach = data.xrange;
            var ready:Boolean = dist >= minimum && dist <= reach && gapZ <= data.zrange;
            var need:Number = Math.max(Math.max(0, gapZ - data.zrange) * 2.4, Math.max(dist - reach, minimum - dist));
            // 距离分加上调整纵深与追击成本。残血优先也要求能及时接上下一击。
            if (ready) score += 0.30 + (hpRatio < 0.3 ? 0.12 : 0);
            else if (need > 0) score *= 1 / (1 + need * 0.004);
            if (candidate.无敌) score *= 0.12;
            var hero:MovieClip = data.player;
            if (!self.是否为敌人 && hero != null && hero._parent === self._parent && hero.hp > 0
                    && candidate.攻击目标 == hero._name && Math.abs(candidate._x - hero._x) < 150
                    && Math.abs(candidate.Z轴坐标 - hero.Z轴坐标) < 42 && need < 130) {
                score += 0.22 + 0.18 * (p.谋略 || 0);
            }
        }
        return score;
    }

    /**
     * _filterActiveThreat — TargetCacheManager.findNearestEnemyWithFilter 使用
     * 仅使用通用信号：射击中/技能/战技
     */
    private static function _filterActiveThreat(u:Object):Boolean {
        if (u == null) return false;
        return (AIEnvironment.isShooting(u) || u.状态 == "技能" || u.状态 == "战技");
    }

    private function _switchTarget(newTarget):Void {
        var self:MovieClip = data.self;
        data.target = newTarget;
        self.攻击目标 = newTarget._name;
        self.dispatcher.publish("aggroSet", self, newTarget);
    }
    private var _lastFrontScan:Number = -99;
    private var _frontName:String;
    private var _frontHealth:Number;
    private var _lastProgress:Number;
    private var _holdFront:Number = 0;

    private function _watchFront(self:MovieClip, frame:Number):Boolean {
        var t:MovieClip = data.target;
        if (t == null || !(t.hp > 0) || t._parent !== self._parent || t.是否为敌人 === self.是否为敌人
                || data.standby || frame - _lastFrontScan < 8 || frame < data.closeCombatUntil) return false;
        _lastFrontScan = frame;
        var mode:String = self.攻击模式;
        if (mode != "手枪" && mode != "手枪2" && mode != "双枪") return false;
        if (_frontName != t._name || _frontHealth != t.hp) {
            _frontName = t._name;
            _frontHealth = t.hp;
            _lastProgress = frame;
        }
        var blocked:Boolean = t.hp <= t.hp满血值 * 0.25 && frame - _lastProgress >= 32 && data.absdiff_x >= 230;
        var list:Array = AIEnvironment.localOpponents(self, 16, 425, 50, 0);
        if (list.length < 2) return false;
        var n:Number = list.length;
        var guardCount:Number = 0;
        var closeCount:Number = 0;
        var nearest:MovieClip = null;
        var guardTarget:MovieClip = null;
        var nearestCost:Number = 1e6;
        var guardCost:Number = 1e6;
        for (var i:Number = 0; i < n; i++) {
            var u:MovieClip = list[i];
            if (!(u.hp > 0) || u._parent !== self._parent || u.无敌 || u.element || u.NPC
                    || !u._name || typeof u.是否为敌人 != "boolean" || u.是否为敌人 === self.是否为敌人
                    || u.状态 == "击倒" || u.状态 == "倒地") continue;
            var delta:Number = u._x - self._x;
            var x:Number = Math.abs(delta);
            var z:Number = Math.abs((isNaN(u.Z轴坐标) ? u._y : u.Z轴坐标) - self.Z轴坐标);
            var cost:Number = x + z * 1.2;
            if (z <= 50 && x <= 195) {
                closeCount++;
                if (x <= 145 && cost < nearestCost) {
                    nearest = u;
                    nearestCost = cost;
                }
            }
            if (blocked && z <= 32 && delta * data.diff_x > 0 && x <= 425 && x + 70 <= data.absdiff_x
                    && u.状态 != "被击") {
                guardCount++;
                if (cost < guardCost) {
                    guardTarget = u;
                    guardCost = cost;
                }
            }
        }
        var pick:MovieClip = guardCount >= 2 ? guardTarget : null;
        if (closeCount >= 2 && nearest != null) {
            pick = nearest;
            if (frame >= _holdFront) {
                // 只根据角色已学、可用的近战攻击做决策，不派发额外技能或改造原有距离。
                var skills:Array = self.已学技能表;
                var now:Number = getTimer();
                var reach:Number = 80;
                var count:Number = 0;
                for (var j:Number = 0; j < skills.length; j++) {
                    var s:Object = skills[j];
                    if (!(s.距离max >= 40 && s.距离max <= 100 && s.距离min <= 35)
                            || (s.技能名 != "组合拳" && s.技能名 != "日字冲拳" && s.技能名 != "踩人" && s.技能名 != "寸拳")
                            || !AIEnvironment.canOfferSkill(self, s)
                            || (!isNaN(s.上次使用时间) && now - s.上次使用时间 <= s.冷却 * 1000)) continue;
                    reach = Math.min(reach, s.距离max);
                    count++;
                }
                if (count >= 2 && data.arbiter.tryCloseCombat(UnitAIData(data), reach, frame)) {
                    _holdFront = frame + 102;
                }
            }
        }
        if (pick == null) return false;
        _lastTargetCheckFrame = frame;
        if (pick === t) return false;
        _switchTarget(pick);
        return true;
    }

    private var _laneNext:Number = -1;
    private var _laneSource:MovieClip;
    private var _laneUntil:Number = -1;
    private var _laneRest:Number = -1;
    private var _laneSign:Number = 0;
    private var _laneX:Number = 0;
    private var _lanePlane:Number = 0;
    private var _laneIdentity:Object;
    private var _laneFacing:String;

    // 只处理已经起手的同线敌人。把逼近、闪出纵深和下一次进攻放在同一次移动里。
    private function _crossLine(self:MovieClip, frame:Number):Boolean {
        if (self.是否为敌人 || !AIEnvironment.isAutonomousMercenary(self)) return false;
        var focus:String = AIEnvironment.getFocusTarget(self);
        if (focus && focus != "无") {
            _laneSource = null;
            _laneIdentity = null;
            return false;
        }
        var mode:String = self.攻击模式;
        if (data.standby || self.浮空
                || self.刚体 || self.man.刚体标签 || self.man.换弹标签 || data.shooting
                || (self.状态 != mode + "站立" && self.状态 != mode + "行走" && self.状态 != mode + "跑")
                || self.hp <= 0 || data.target == null || data.target.hp <= 0
                || data.target._parent !== self._parent || Math.abs(data.y - data.z) > 1) {
            _laneSource = null;
            _laneIdentity = null;
            return false;
        }
        var melee:Boolean = mode == "空手" || mode == "兵器" || (mode == "长枪" && WeaponEvaluator.contactRange(self) > 0);
        var source:MovieClip = _laneSource;
        if (source != null && (!(source.hp > 0) || source._parent !== self._parent || source.状态 != "近战"
                || source.是否为敌人 !== true || source.element || source._parent[source._name] !== source
                || source.方向 !== _laneFacing || source.dispatcher !== _laneIdentity)) {
            _laneSource = null;
            _laneIdentity = null;
            source = null;
        }
        if (source != null && frame >= _laneUntil) return false;
        if (source == null) {
            _laneSource = null;
            if (frame < _laneNext || frame < _laneRest) return false;
            _laneNext = frame + 6;
            var options:Array = AIEnvironment.localOpponents(self, 12, 660, 29, 0);
            var n:Number = options.length;
            var top:Number = 0;
            source = null;
            for (var j:Number = -1; j < n; ++j) {
                var u:MovieClip = j < 0 ? data.target : options[j];
                if (u.状态 != "近战" || u.是否为敌人 !== true || !(u.hp > 0) || u._parent !== self._parent
                        || u.element || u.NPC || u._parent[u._name] !== u) continue;
                var dx:Number = u._x - self._x;
                var gap:Number = Math.abs(dx);
                if (!(gap >= 80 && gap <= 660) || (dx > 0 ? u.方向 == "右" : u.方向 == "左")) continue;
                var z:Number = u.Z轴坐标;
                var dz:Number = Math.abs(z - self.Z轴坐标);
                if (!(dz <= 29)) continue;
                var tough:Boolean = u.hp满血值 > self.hp满血值 * 1.7;
                if (!tough && (gap < 140 || (u === data.target && gap < 235))) continue;
                if (u.hp < u.hp满血值 * 0.12 && gap < data.xrange && data.absdiff_z <= data.zrange) continue;
                var urgency:Number = (tough ? 3 : 1) + (u.攻击目标 == self._name ? 1 : 0) - gap / 900;
                if (urgency > top) {
                    top = urgency;
                    source = u;
                }
            }
            if (source == null) return false;
            _lanePlane = source.Z轴坐标;
            var side:Number = self.Z轴坐标 - _lanePlane;
            _laneSign = Math.abs(side) >= 4 ? (side > 0 ? 1 : -1)
                    : (data.bndUpDist > data.bndDownDist ? -1 : 1);
            if ((_laneSign > 0 ? data.bndDownDist : data.bndUpDist) < 76) _laneSign = -_laneSign;
            if ((_laneSign > 0 ? data.bndDownDist : data.bndUpDist) < 76) return false;
            _laneSource = source;
            _laneIdentity = source.dispatcher;
            _laneFacing = source.方向;
            _laneX = source._x;
            // 一次提示只开短窗口，窗口用尽即恢复常规控制，避免长动画将佣兵拖住。
            _laneUntil = frame + (Math.abs(self._x - source._x) > 320 ? 25 : 17);
            _laneRest = frame + 60;
        }
        var offset:Number = _laneSign * (self.Z轴坐标 - _lanePlane);
        var step:Number = offset < 36 ? _laneSign : 0;
        var advance:Number = 0;
        if (melee && data.absdiff_x > 75 && data.diff_x * (_laneX - self._x) > 0) {
            advance = data.diff_x > 0 ? 1 : -1;
        } else if (!melee && data.absdiff_x > data.xrange && data.diff_x * (_laneX - self._x) > 0) {
            advance = data.diff_x > 0 ? 1 : -1;
        }
        if (step == 0 && advance == 0) return false;
        if (!Mover.isDirectionWalkable(self, advance, step, 28)) {
            if (step == 0 || !Mover.isDirectionWalkable(self, 0, step, 28)) return false;
            advance = 0;
        }
        MovementResolver.applyBoundaryAwareMovement(UnitAIData(data), self, advance, step);
        if (advance != 0 && data.absdiff_x > 180 && self.状态 != mode + "跑"
                && (self.左行 || self.右行) && Mover.isDirectionWalkable(self, advance, step, self.跑X速度 * 4)) {
            self.状态改变(mode + "跑");
        }
        return true;
    }

    // 短连段结束才留出反打距离。后路被堵或需要执行集火时直接恢复常规决策。
    private function _burstExit(self:MovieClip, frame:Number):Boolean {
        if (data.standby || self.浮空 || self.倒地 || data.shooting || self.man.换弹标签
                || !(self.hp > 0) || !(data.target.hp > 0) || data.target._parent !== self._parent) return false;
        var focus:String = AIEnvironment.getFocusTarget(self);
        if (focus && focus != "无") return false;
        var dir:Number = data.arbiter.burstExitDirection(UnitAIData(data), frame);
        if (!(dir == 1 || dir == -1) || data.diff_x * dir >= 0
                || (dir > 0 ? data.bndRightDist : data.bndLeftDist) < 90
                || !Mover.isDirectionWalkable(self, dir, 0, 38)) return false;
        var lane:Number = 0;
        if (data.absdiff_z < 23 && data.bndUpDist > 68 && data.bndDownDist > 68) {
            lane = data.absdiff_z > 3 ? (data.diff_z > 0 ? -1 : 1) : (data.bndUpDist > data.bndDownDist ? -1 : 1);
            if (!Mover.isDirectionWalkable(self, dir, lane, 35)) lane = 0;
        }
        MovementResolver.applyBoundaryAwareMovement(UnitAIData(data), self, dir, lane);
        if (!(dir < 0 ? self.左行 : self.右行)) return false;
        self.动作A = false;
        self.动作B = false;
        data.arbiter.tickEvasion(UnitAIData(data));
        return true;
    }
}
