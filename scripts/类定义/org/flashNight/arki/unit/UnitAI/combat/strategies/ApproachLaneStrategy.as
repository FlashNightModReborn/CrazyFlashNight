import org.flashNight.arki.unit.UnitComponent.Targetcache.TargetCacheManager;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.spatial.move.Mover;

/**
 * 追击中的错线与回切。只建议 Z 轴按键，不改变 X、攻防、姿态、仲裁或动画。
 * 一段追击最多绕一次。错开和回切之间有停留带，回切后不再次甩开。
 * 避免把跑速当成对角线总速，地面模板会分别处理 X/Z。
 */
class org.flashNight.arki.unit.UnitAI.combat.strategies.ApproachLaneStrategy {
    private var _targetName:String;
    private var _stance:String;
    private var _direction:Number;
    private var _initialZ:Number;
    private var _started:Number;
    private var _previous:Number;
    private var _finished:Boolean;

    // 1 外移、2 保持轴差、3 回到原追击线、4 危险时避免立即切回。只供本次移动合成及标定回读。
    public var phase:Number;
    public var reason:Number;
    public var reach:Number;
    public var band:Number;
    public var returnAt:Number;
    public var stepX:Number;
    public var stepZ:Number;
    public var margin:Number;
    public var observed:Number;

    public function ApproachLaneStrategy() {
        reset();
    }

    public function reset():Void {
        _targetName = _stance = null;
        _direction = 0;
        _started = _previous = -1;
        _finished = false;
        phase = 0;
    }

    private function _release(original:Number, code:Number):Number {
        reason = code;
        if (_started >= 0) _finished = true;
        return original;
    }

    // 缓存快路可能先返回距离阈值以外的对象，因此在过滤器内复核脚点和世界归属。
    // 只保护当前跟进、对准同一目标的远程同伴，不看名字、关卡、角色来源和目标将来的输入。
    private static function _linedShooter(ally:MovieClip, lead:MovieClip, frames:Number):Boolean {
        if (ally == null || ally === lead || ally._parent !== lead._parent
                || ally.是否为敌人 !== lead.是否为敌人 || !AIEnvironment.controlsHumanoid(ally)
                || ally.浮空 || ally.倒地 || ally.man.换弹标签 || !(Math.abs(ally._x - lead._x) <= 240)) return false;
        var mode:String = ally.攻击模式;
        if (mode != "长枪" && mode != "手枪" && mode != "手枪2" && mode != "双枪") return false;
        var firing:Boolean = AIEnvironment.isShooting(ally);
        if (!firing && ally.状态 != mode + "跑" && ally.状态 != mode + "行走"
                && ally.状态 != mode + "站立") return false;
        var target:MovieClip = lead.unitAI.data.target;
        var d:Object = ally.unitAI.data;
        if (target == null || d == null || d.target !== target || d.standby
                || !(d.xrange > 0 && d.zrange > 0)
                || !(Math.abs(ally.Z轴坐标 - target.Z轴坐标) <= Math.min(16, d.zrange))) return false;
        var dx:Number = ally._x - target._x;
        var front:Number = lead._x - target._x;
        if (!(dx * front > 0 && Math.abs(dx) >= Math.abs(front) - 24)) return false;
        var gap:Number = Math.abs(dx) - d.xrange;
        if (gap <= 0) return true;
        if (firing && !ally.移动射击) return false;
        // 后排起步经常用步速，不应按满跑速度把远处的同伴算成即将开火。
        var speed:Number = ally.状态 == mode + "跑" && !firing ? ally.跑X速度 : ally.行走X速度;
        return speed > 0 && speed <= 50 && gap <= speed * frames;
    }

    // 每段追击只在第一次确实能错开时查询。不写队友、不共享目标、不留引用。
    private static function _keepTeamLine(data:UnitAIData, reachX:Number, closingStep:Number):Boolean {
        var lead:MovieClip = data.self;
        if (data.absdiff_z > 16 || lead.aabbCollider == null || lead.unitAI.data.target !== data.target) return false;
        // 队友须赶在近战自己的预计起手前到位，最多前看 6 轮更新。先做时间筛选，
        // 避免较近但来不及的同伴挡住另一位就绪者。回调只在本次同步查询内使用。
        var frames:Number = Math.min(24, (data.absdiff_x - reachX) * 4 / closingStep);
        var lined = _linedShooter;
        var available = function(ally:MovieClip, actor:MovieClip, delta:Number):Boolean {
            return lined(ally,actor,frames);
        };
        return TargetCacheManager.findNearestAllyWithFilter(lead, 1, available, 12, 240) != null;
    }

    public function choose(data:UnitAIData, frame:Number, forward:Number, original:Number,
                           policy:String, reserved:Boolean):Number {
        phase = 0;
        reason = 1;
        var u:MovieClip = data.self;
        var t:MovieClip = data.target;
        if (t == null || !t._name || t._parent !== u._parent || !(t.hp > 0)
                || !AIEnvironment.mayAssessFire(u) || t.element || t.NPC || t.无敌
                || typeof t.是否为敌人 != "boolean" || t.是否为敌人 === u.是否为敌人) {
            reset();
            return original;
        }
        if (_targetName !== t._name) {
            reset();
            _targetName = t._name;
        }
        if (_finished) { reason = 2; return original; }
        var mode:String = u.攻击模式;
        if (_started >= 0 && (frame <= _previous || frame - _previous > 6 || frame - _started > 72
                || mode != _stance)) return _release(original,3);
        var enemyMode:String = t.攻击模式;
        var ranged:Boolean = enemyMode == "长枪" || enemyMode == "手枪" || enemyMode == "手枪2" || enemyMode == "双枪";
        // 不为绕行改变追击方向。不接管集火、前置增益、僚机分路、绕墙或真实危险。
        if (reserved || !ranged) return _release(original,4);
        if (data.standby || u.浮空 || u.倒地 || data.shooting || u.man.换弹标签
                || u.动作A || u.动作B || Math.abs(data.y - data.z) > 1
                || data.arbiter.getExecutor().isBodyCommitted(frame) || data.arbiter.getExecutor().isAnimLocked()
                || (u.状态 != mode + "跑" && u.状态 != mode + "行走" && u.状态 != mode + "站立")) return _release(original,5);
        if (!(data.xrange > 0 && data.zrange > 0) || !(data.diff_x * forward > data.xrange)
                || !(data.absdiff_z >= 0) || frame < data._unstuckUntilFrame
                || frame < u._pureMoveUntilFrame || frame < data._retreatReengageHoldUntil) return _release(original,6);
        if (!(u.hp满血值 > 0 && u.hp > u.hp满血值 * 0.72)
                || data.arbiter.getNearbyCount() > 1 || data.arbiter.getEncirclement() > 0.2
                || !(data.arbiter.getRetreatUrgency() < 0.4)) {
            return _release(original,7);
        }
        var focus:String = AIEnvironment.getFocusTarget(u);
        if (focus && focus != "无") return _release(original,8);
        var initial:Boolean = _started < 0;
        var runX:Number = u.跑X速度;
        var runZ:Number = u.跑Y速度;
        if (!(runX > 0 && runX <= 50 && runZ > 0 && runZ <= 20)) return _release(original,9);
        var vx:Number = data.targetVX;
        var towards:Number = isNaN(vx) ? 0 : Math.max(-runX, Math.min(runX, -vx * forward));
        stepX = Math.max(runX * 0.5, runX + towards) * 4;
        stepZ = runZ * 4;
        var standardRoute:Boolean = policy == "live" || policy == "solo";
        var incoming:Object = u._aiIncoming;
        if (!data.arbiter.canAngle(data,frame)) {
            // 原追击想对线，恰好会把已经横移的自己送回刚收到的危险预警。
            // 不碰 X，不起新一轮，不接管撤退。仅在每条来袭均支持同一方向时多走一轮。
            if (!initial && standardRoute && incoming != null && original == -_direction
                    && data.absdiff_z >= 25 && original * data.diff_z > 0
                    && data.absdiff_x > reach + stepX && (data.z - _initialZ) * _direction <= 112
                    && (_direction < 0 ? data.bndUpDist : data.bndDownDist) >= 80 + stepZ) {
                margin = incoming.escapeMargin(data, frame, _direction);
                if (margin > 0 && margin <= 2*stepZ && Mover.isDirectionWalkable(u,forward,_direction,Math.min(50,stepX))) {
                    phase = 4;
                    reason = 0;
                    _finished = true;
                    return _direction;
                }
            }
            return _release(original,7);
        }
        // 只在开始时读一次已注册的追击招式，不因绕开后目标停火而反复换起手点。
        if (initial) {
            reason = 10;
            // 已经决定直接切入，不能等第一招进入冷却、可用距离变短后才往外绕。
            // 新目标和下一次进入追击会重新判断。边界、临时指令等只影响当下。
            if (!(data.absdiff_x > data.xrange + stepX * 2)) {
                _finished = true;
                return original;
            }
            if (data.absdiff_z > 90 || !(data.bndLeftDist >= 85 && data.bndRightDist >= 85)) return original;
            reach = data.arbiter.approachReach(data);
            if (!(reach >= data.xrange && data.absdiff_x > reach + stepX * 2)) {
                _finished = true;
                return original;
            }
            // 远起手已经对线，而且六轮以内可到位。主动把追线对手引开，反而会错过第一招。
            // 只保留当前的直线追击，之后照常处理来袭、撤退、换位和技能。不会为出手改变 X。
            if (standardRoute && original == 0 && data.absdiff_z <= Math.min(16, data.zrange)
                    && data.absdiff_x <= reach + stepX * 6 && data.targetObservedSince >= 0
                    && data.arbiter.hasQuietOpener(reach, data.xrange, frame - data.targetObservedSince)) {
                observed = frame - data.targetObservedSince;
                _finished = true;
                reason = 13;
                return original;
            }
            reason = 11;
            _direction = data.absdiff_z > 4 ? (data.diff_z > 0 ? -1 : 1)
                : (data.bndUpDist > data.bndDownDist ? -1 : 1);
            if ((_direction < 0 ? data.bndUpDist : data.bndDownDist) < 80 + stepZ * 2) {
                if (data.absdiff_z > 4 || (_direction < 0 ? data.bndDownDist : data.bndUpDist) < 80 + stepZ * 2) return original;
                _direction = -_direction;
            }
            if (policy == "live" && _keepTeamLine(data, reach, stepX)) {
                _finished = true;
                reason = 12;
                return original;
            }
            _initialZ = data.z;
            _started = frame;
            _stance = mode;
            band = policy == "wide" ? 56 : 36;
        }
        _previous = frame;
        reason = 0;
        var depth:Number = data.absdiff_z;
        var tight:Number = Math.min(16, data.zrange);
        var ticks:Number = Math.max(0, Math.ceil((depth - tight) / stepZ));
        var gap:Number = data.absdiff_x - reach;
        returnAt = reach + (policy == "late" ? 0 : ticks * stepX);
        if (data.absdiff_x <= returnAt || (data.z - _initialZ) * _direction > 112
                || (data.diff_z * _direction > 8 && !initial)) {
            phase = 3;
            _finished = true;
            return original;
        }
        var nextTicks:Number = Math.max(0, Math.ceil((depth + stepZ - tight) / stepZ));
        var out:Boolean = depth < band && (policy == "late" || gap > nextTicks * stepX);
        var steer:Number = out ? _direction : 0;
        if (out && (_direction < 0 ? data.bndUpDist : data.bndDownDist) < 80 + stepZ) return _release(original,11);
        // 原移动解算器仍可重定向或打断。额外探测只在准备改键时执行。
        if (steer != original && !Mover.isDirectionWalkable(u, forward, steer, Math.min(50, stepX))) return _release(original,11);
        phase = out ? 1 : 2;
        if (policy == "watch" || policy == "step") _finished = true;
        if (!_finished && standardRoute && incoming != null) incoming.watchZThrough = frame + 5;
        return policy == "watch" ? original : steer;
    }
}
