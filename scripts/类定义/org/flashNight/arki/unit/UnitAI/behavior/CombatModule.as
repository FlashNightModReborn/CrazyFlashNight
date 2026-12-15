import org.flashNight.neur.StateMachine.FSM_Status;
import org.flashNight.neur.StateMachine.FSM_StateMachine;
import org.flashNight.naki.RandomNumberEngine.*;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.unit.UnitComponent.Targetcache.*;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.spatial.move.Mover;

/**
 * 战斗模块 — 作为子状态机嵌入根机 EnemyBehavior
 *
 * 内部状态：Chasing (default) / Idle / Wandering
 * 退出条件：由根机 Gate 检测目标死亡/消失，本模块不主动退出
 *
 * 关键设计：
 *   - Idle/Wandering 保留 data.target 引用，仅发布 aggroClear
 *     → 根机 Gate 可持续监测目标血量，目标死亡时即时退出
 *   - chase_enter 同步外部 攻击目标 变更（如被击触发仇恨）
 *   - 重入时通过 machine-level onEnter 强制重置到 Chasing
 */
class org.flashNight.arki.unit.UnitAI.behavior.CombatModule extends FSM_StateMachine {

    public static var IDLE_BASIC_TIME:Number = 5;
    public static var WANDER_BASIC_TIME:Number = 10;

    // 保持距离恰等于严格攻击门时，连续站定后只尝试一轮正常步行。
    // 不直接调用攻击，不越过碰撞检查，不修改 X/Z 范围。
    private static function _stepAtEqualRange(self:MovieClip, t:MovieClip, d:Object):Boolean {
        var frame:Number = AIEnvironment.getFrame();
        var speed:Number = self.行走X速度;
        if (!(d.absdiff_x == d.xrange && d.xrange == d.xdistance && d.absdiff_z == 0
            && !d.standby && self.unitAI.type == "Enemy" && self._name != _root.控制目标
            && (self.操控编号 == undefined || self.操控编号 == -1)
            && self.状态 == self.攻击模式 + "站立" && !self.射击中 && !self.man.换弹标签
            && !self.左行 && !self.右行 && !self.上行 && !self.下行
            && speed > 0 && speed * 4 < d.xrange
            && t.dispatcher != null && t.hp > 0 && self.hp > 0
            && t._parent === self._parent && self._parent === _root.gameworld
            && t !== self && self.攻击目标 === t._name
            && ((self.是否为敌人 === true && t.是否为敌人 === false)
                || (self.是否为敌人 === false && t.是否为敌人 === true))
            && !t.NPC && !t.无敌 && !t.man.无敌标签 && !t.防止无限飞
            && (t.shield == null || (typeof t.shield.isEmpty == "function" && t.shield.isEmpty() === true))
            && Math.abs(t._y - t.Z轴坐标) <= 1 && Math.abs(self._y - self.Z轴坐标) <= 1
            && TargetCacheManager.getEnemyCount(self, 1) == 1)) {
            self.__equalRangeWatch = null;
            return false;
        }
        var w:Object = self.__equalRangeWatch;
        if (w == null || w.target !== t || w.identity !== t.dispatcher
                || w.hp != t.hp || w.ownHp != self.hp || frame < w.last || frame - w.last > 4
                || w.x != d.x || w.z != d.z || w.y != d.y
                || w.tx != d.tx || w.tz != d.tz || w.ty != d.ty) {
            self.__equalRangeWatch = {target:t, identity:t.dispatcher, hp:t.hp, ownHp:self.hp,
                x:d.x, z:d.z, y:d.y, tx:d.tx, tz:d.tz, ty:d.ty, first:frame, last:frame};
            return false;
        }
        if (frame == w.last) return false;
        w.last = frame;
        if (frame - w.first < 56 || w.tried === true) return false;
        var dir:Number = d.diff_x < 0 ? -1 : 1;
        for (var i:Number = 1; i <= 4; i++) {
            if (!Mover.isDirectionWalkable(self, dir, 0, speed * i)) return false;
        }
        w.tried = true;
        self.左行 = dir < 0;
        self.右行 = dir > 0;
        return true;
    }

    public function CombatModule(_data:UnitAIData) {
        // machine-level onEnter: 重入时强制重置到 Chasing
        // onEnter 阶段 ChangeState = _csInit（pointer-only）
        // 首次进入：Chasing 是 default，自转换被拒绝，无副作用
        // 重入：从 Idle/Wandering 重置到 Chasing
        super(null, function() {
            this.ChangeState("Chasing");
        }, null);

        // C3d: data 必须在 AddStatus 之前设定
        this.data = _data;

        // 子状态
        this.AddStatus("Chasing", new FSM_Status(this.chase, this.chase_enter, null));
        this.AddStatus("Idle", new FSM_Status(null, this.idle_enter, null));
        this.AddStatus("Wandering", new FSM_Status(null, this.wander_enter, null));

        // 内部 Gate 转换
        // Chasing → Idle / Wandering（战术暂停）
        this.transitions.push("Chasing", "Idle", function() {
            return this.actionCount >= _data.idle_threshold;
        }, true);
        this.transitions.push("Chasing", "Wandering", function() {
            return this.actionCount >= _data.wander_threshold;
        }, true);
        // Idle / Wandering → Chasing（恢复追击，替代原来经 Thinking 绕回的路径）
        this.transitions.push("Idle", "Chasing", function() {
            return this.actionCount >= _data.think_threshold;
        }, true);
        this.transitions.push("Wandering", "Chasing", function() {
            return this.actionCount >= _data.think_threshold;
        }, true);
    }

    // ═══════ 追击 ═══════

    public function chase_enter():Void {
        var self:MovieClip = data.self;

        // 同步外部 攻击目标 变更（如 HitUpdater 在 idle 期间触发仇恨）
        var extTarget:String = self.攻击目标;
        if (extTarget && extTarget != "无") {
            var resolved = AIEnvironment.resolveUnit(extTarget);
            if (resolved != null && resolved.hp > 0 && resolved != data.target) {
                data.target = resolved;
            }
        }
        // 确保 aggroSet 发布（idle/wander 期间已 aggroClear）
        if (data.target != null) {
            self.dispatcher.publish("aggroSet", self, data.target);
        }

        // 原有的友军数量 / threshold 计算
        var 友军数量 = TargetCacheManager.getAllyCount(self, 5);
        if (友军数量 <= 1) {
            data.idle_threshold = 999999;
            data.wander_threshold = 999999;
        } else {
            var temp = 友军数量 <= 5 ? 4 : (友军数量 <= 10 ? 3 : 2);
            var engine:LinearCongruentialEngine = LinearCongruentialEngine.instance;
            data.idle_threshold = CombatModule.IDLE_BASIC_TIME + engine.random(temp * self.停止机率);
            data.wander_threshold = CombatModule.WANDER_BASIC_TIME + engine.random(temp * self.随机移动机率);
        }
    }

    public function chase():Void {
        var self = data.self;

        // 目标失效守卫 — 不主动 ChangeState，root Gate 下帧处理
        var t:MovieClip = data.target;
        if (t == null || !(t.hp > 0)) {
            self.左行 = false;
            self.右行 = false;
            self.上行 = false;
            self.下行 = false;
            return;
        }

        // 与外部 攻击目标 参数保持一致
        var chaseTarget:String = self.攻击目标;
        if (chaseTarget && chaseTarget != "无" && t._name != chaseTarget) {
            var resolved = AIEnvironment.resolveUnit(chaseTarget);
            if (resolved != null && resolved.hp > 0) {
                data.target = resolved;
                t = resolved;
            }
        }

        // 更新坐标
        data.updateSelf();
        data.updateTarget();

        if ((self.__equalRangeWatch != null || (data.absdiff_x == data.xrange
                && data.xrange == data.xdistance && data.absdiff_z == 0))
                && CombatModule._stepAtEqualRange(self, t, data)) return;

        if (data.absdiff_z < data.zrange && data.absdiff_x < data.xrange) {
            // 攻击范围内
            self.左行 = false;
            self.右行 = false;
            self.上行 = false;
            self.下行 = false;
            self.dispatcher.publish("aggroSet", self, data.target);
            if (data.diff_x < 0) {
                self.方向改变("左");
            } else if (data.diff_x > 0) {
                self.方向改变("右");
            }
            if (self.__enemyActionRuntime.enabled === true) {
                // 与玩家共用同一动作请求；其他怪物保留原模板入口。
                org.flashNight.arki.unit.Action.Input.EnemyActionRuntime.request(
                    self, "basic", "ai", data.target);
            } else {
                self.状态改变(self.攻击模式 + "攻击");
            }
        } else if (!data.standby) {
            var sm = this.superMachine;
            if ((sm.getActionCount() & 1) == 0) {
                self.上行 = data.diff_z < 0;
                self.下行 = data.diff_z > 0;
                self.左行 = data.x > data.tx + data.xdistance;
                self.右行 = data.x < data.tx - data.xdistance;
            } else if (data.state != self.攻击模式 + "跑" && data.absdiff_x > data.run_threshold_x && data.absdiff_z > data.run_threshold_z) {
                if (LinearCongruentialEngine.instance.randomCheckHalf()) {
                    self.状态改变(self.攻击模式 + "跑");
                }
            }
        }
    }

    // ═══════ 停止（战术暂停）═══════

    public function idle_enter():Void {
        // 关键：保留 data.target 引用，供 root Gate 持续监测
        // 仅发布 aggroClear 让外部系统知道当前不在主动攻击
        data.self.dispatcher.publish("aggroClear", data.self);

        var self = data.self;
        self.左行 = false;
        self.右行 = false;
        self.上行 = false;
        self.下行 = false;

        // 如果主角存在但已死亡，面向主角进行监视
        if (data.player && data.player.hp <= 0) {
            data.updateSelf();
            if (data.x < data.player._x) {
                self.方向改变("右");
            } else {
                self.方向改变("左");
            }
        }

        // 根据友军数量计算随机时间
        var 友军数量 = TargetCacheManager.getAllyCount(self, 5);
        var temp = 友军数量 <= 5 ? 0 : (友军数量 <= 10 ? 1 : 2);
        data.think_threshold = CombatModule.IDLE_BASIC_TIME + LinearCongruentialEngine.instance.random(temp * CombatModule.IDLE_BASIC_TIME);
    }

    // ═══════ 随机移动（战术暂停）═══════

    public function wander_enter():Void {
        // 关键：保留 data.target 引用，同 idle_enter
        data.self.dispatcher.publish("aggroClear", data.self);
        data.updateSelf();

        var self = data.self;
        var engine:LinearCongruentialEngine = LinearCongruentialEngine.instance;

        var 友军数量 = TargetCacheManager.getAllyCount(self, 5);
        var temp = 友军数量 <= 5 ? 0 : (友军数量 <= 10 ? 1 : 2);
        data.think_threshold = CombatModule.WANDER_BASIC_TIME + engine.random(temp * CombatModule.WANDER_BASIC_TIME);

        if (data.standby) {
            self.左行 = false;
            self.右行 = false;
            self.上行 = false;
            self.下行 = false;
            return;
        }

        var randy = engine.randomIntegerStrict(AIEnvironment.getYmin(), AIEnvironment.getYmax());
        var randx = engine.randomIntegerStrict(AIEnvironment.getXmin(), AIEnvironment.getXmax());

        self.左行 = randx < data.x;
        self.右行 = !self.左行;
        self.上行 = randy < data.z;
        self.下行 = randy > data.z;
    }
}
