import org.flashNight.arki.unit.UnitComponent.Targetcache.FactionManager;
import org.flashNight.neur.Server.CombatMotionTelemetry;

/**
 * 特殊位移的目标身份、地面路径与提交。时间轴保留方向、索敌和攻击策略。
 * 坐标与普通移动器一致，Z 表示脚点，_y 可以包含跳跃高度。
 */
class org.flashNight.arki.spatial.move.GroundTargetMotion {
    private static function finite(n:Number):Boolean {
        return typeof n == "number" && isFinite(n);
    }

    private static function onMap(x:Number, z:Number):Boolean {
        return typeof x == "number" && typeof z == "number" && isFinite(x) && isFinite(z)
            && finite(_root.Xmin) && finite(_root.Xmax) && _root.Xmin < _root.Xmax
            && finite(_root.Ymin) && finite(_root.Ymax) && _root.Ymin < _root.Ymax
            && x >= _root.Xmin && x <= _root.Xmax && z >= _root.Ymin && z <= _root.Ymax;
    }

    private static function openPoint(x:Number, z:Number):Boolean {
        return onMap(x, z) && typeof _root.collisionLayer.hitTest == "function"
            && !_root.collisionLayer.hitTest(x, z, true);
    }

    private static function targetOf(unit:MovieClip, action:MovieClip):MovieClip {
        var world:MovieClip = _root.gameworld;
        if (!world || !unit || unit._parent !== world || world[unit._name] !== unit
                || !finite(unit.hp) || !(unit.hp > 0) || !finite(unit._y)) return undefined;
        var target:MovieClip = world[unit.攻击目标];
        if (!openPoint(unit._x, unit.Z轴坐标)) {
            if (action) action.motionReject = "invalid-origin";
            return undefined;
        }
        if (action && action.motionReject !== undefined) delete action.motionReject;
        if (!target || target === unit || target._parent !== world || world[target._name] !== target
                || !finite(target.hp) || !(target.hp > 0)
                || !openPoint(target._x, target.Z轴坐标)) return undefined;
        return target;
    }

    public static function targetID(target:MovieClip):Number {
        if (!target) return NaN;
        // 使用当前游戏世界的字典。其数值身份在同名 MovieClip 重建时会改变。
        return _global.org.flashNight.naki.DataStructures.Dictionary.getStaticUID(target);
    }

    // 移动按原动作的两条轴段依次执行。先检查整个实际路径，再调用移动器。
    private static function openSegment(x0:Number, z0:Number, x1:Number, z1:Number):Boolean {
        if (!openPoint(x1, z1)) return false;
        var dx:Number = x1 - x0;
        var dz:Number = z1 - z0;
        // 所有调用均传入单轴段。提前保存层与步距，逐样点只计算变化的轴。
        if (dx != 0 && dz != 0) return false;
        var distance:Number = dx == 0 ? dz : dx;
        var samples:Number = Math.ceil(Math.abs(distance) / 2);
        if (samples > 384) return false;
        if (samples <= 1) return true;
        var step:Number = distance / samples;
        var layer:MovieClip = _root.collisionLayer;
        var i:Number;
        if (dx == 0) {
            for (i = 1; i < samples; i++) {
                if (layer.hitTest(x0, z0 + i * step, true)) return false;
            }
        } else {
            for (i = 1; i < samples; i++) {
                if (layer.hitTest(x0 + i * step, z0, true)) return false;
            }
        }
        return true;
    }

    private static function clearTarget(action:MovieClip):Void {
        action.追踪编号 = NaN;
        action.motionTargetName = undefined;
        action.敌方目标 = undefined;
    }

    private static function forgetTarget(action:MovieClip):Void {
        clearTarget(action);
        action.motionWorld = action.motionActor = action.motionAction = NaN;
    }

    public static function beginContext(action:MovieClip):Number {
        if (!action) return NaN;
        forgetTarget(action);
        var world:MovieClip = _root.gameworld;
        var unit:MovieClip = action._parent;
        if (!world || !unit || unit._parent !== world || world[unit._name] !== unit
                || unit[action._name] !== action || !finite(unit.hp) || !(unit.hp > 0)
                || !finite(unit._y)) return NaN;
        action.motionWorld = targetID(world);
        action.motionActor = targetID(unit);
        action.motionAction = targetID(action);
        return action.motionAction;
    }

    public static function isActionCurrent(action:MovieClip, owner:Number):Boolean {
        if (!action || !finite(owner)) return false;
        var unit:MovieClip = action._parent;
        var world:MovieClip = _root.gameworld;
        return world != null && unit != null
            && owner === action.motionAction && owner === action.__dictUID
            && finite(action.motionWorld) && world.__dictUID === action.motionWorld
            && finite(action.motionActor) && unit.__dictUID === action.motionActor
            && unit._parent === world && world[unit._name] === unit && unit[action._name] === action
            && finite(unit.hp) && unit.hp > 0 && finite(unit._y);
    }

    public static function canMoveAction(action:MovieClip, owner:Number):Boolean {
        if (!isActionCurrent(action, owner)) return false;
        var unit:MovieClip = action._parent;
        if (!openPoint(unit._x, unit.Z轴坐标)) {
            action.motionReject = "invalid-origin";
            return false;
        }
        if (action.motionReject !== undefined) delete action.motionReject;
        return true;
    }

    public static function captureTarget(action:MovieClip, selected:MovieClip, owner:Number):MovieClip {
        var argc:Number = arguments.length;
        var ctx:Number = owner;
        if (argc == 1) {
            ctx = beginContext(action);
            if (!finite(ctx)) return undefined;
        } else if (argc == 3) {
            if (!isActionCurrent(action, owner)) return undefined;
            clearTarget(action);
        } else {
            return undefined;
        }
        if (!canMoveAction(action, ctx)) return undefined;
        var unit:MovieClip = action._parent;
        var world:MovieClip = _root.gameworld;
        if (argc == 1) selected = world[unit.攻击目标];
        if (!selected || selected === unit || selected._parent !== world || world[selected._name] !== selected
                || !finite(selected.hp) || !(selected.hp > 0) || !finite(selected._y)
                || (argc == 3 && !FactionManager.areUnitsEnemies(unit, selected))
                || !openPoint(selected._x, selected.Z轴坐标)) {
            if (argc == 1) clearTarget(action);
            return undefined;
        }
        action.motionTargetName = argc == 1 ? unit.攻击目标 : selected._name;
        action.追踪编号 = targetID(selected);
        action.敌方目标 = selected;
        return selected;
    }

    private static function currentTarget(action:MovieClip, owner:Number):MovieClip {
        if (!isActionCurrent(action, owner)) return undefined;
        var unit:MovieClip = action._parent;
        if (unit.攻击目标 !== action.motionTargetName) return undefined;
        var target:MovieClip = targetOf(unit, action);
        if (!target || target.__dictUID !== action.追踪编号 || !finite(target._y)) return undefined;
        return target;
    }

    private static function currentFollowTarget(action:MovieClip, owner:Number):MovieClip {
        if (!canMoveAction(action, owner)) return undefined;
        var name:String = action.motionTargetName;
        var id:Number = action.追踪编号;
        if (typeof name != "string" || name == "" || !finite(id)) return undefined;
        var unit:MovieClip = action._parent;
        var world:MovieClip = _root.gameworld;
        var target:MovieClip = world[name];
        if (!target || target === unit || target._parent !== world || world[target._name] !== target
                || target.__dictUID !== id || !finite(target.hp) || !(target.hp > 0) || !finite(target._y)
                || !FactionManager.areUnitsEnemies(unit, target)
                || !openPoint(target._x, target.Z轴坐标)) return undefined;
        return target;
    }

    public static function captureCandidates(action:MovieClip, owner:Number, list:Array):Void {
        var expected:Number = arguments.length >= 2 ? owner : action.motionAction;
        if (!isActionCurrent(action, expected)) return;
        var unit:MovieClip = action._parent;
        var world:MovieClip = _root.gameworld;
        if (arguments.length < 3) list = unit.索敌目标列表;
        var ids:Array = action.motionCandidateIDs;
        if (ids === undefined) ids = action.motionCandidateIDs = [];
        ids.length = 0;
        action.motionCandidates = list;
        if (list == null) return;
        for (var i:Number = 0; i < list.length; i++) {
            var enemy:MovieClip = list[i].敌人;
            ids[i] = enemy && enemy !== unit && enemy._parent === world && world[enemy._name] === enemy
                && finite(enemy.hp) && enemy.hp > 0 && FactionManager.areUnitsEnemies(unit, enemy)
                ? targetID(enemy) : NaN;
        }
    }

    // The selector seals this invocation's list and instance IDs before publishing aggroSet.
    public static function sealPhase(phase:Object, list:Array, target:MovieClip):Void {
        if (phase.action.motionSelection !== phase.token || !isActionCurrent(phase.action, phase.owner)) return;
        captureCandidates(phase.action, phase.owner, list);
        phase.selectedUID = target ? target.__dictUID : NaN;
        if (CombatMotionTelemetry.enabled) CombatMotionTelemetry.rankCandidates(
            phase.action.motionEvidence, list, phase.action.motionCandidateIDs);
    }

    public static function isCandidateCurrent(action:MovieClip, index:Number, owner:Number):Boolean {
        var expected:Number = arguments.length >= 3 ? owner : action.motionAction;
        if (!isActionCurrent(action, expected)) return false;
        if (!finite(index) || index < 0 || Math.floor(index) != index) return false;
        var unit:MovieClip = action._parent;
        var list:Array = action.motionCandidates;
        if (list == null || index >= list.length) return false;
        var ids:Array = action.motionCandidateIDs;
        if (ids == null || index >= ids.length) return false;
        var id:Number = ids[index];
        var enemy:MovieClip = list[index].敌人;
        var world:MovieClip = _root.gameworld;
        return finite(id) && enemy != null && enemy !== unit && id === enemy.__dictUID
            && finite(enemy.hp) && enemy.hp > 0 && enemy._parent === world && world[enemy._name] === enemy
            && FactionManager.areUnitsEnemies(unit, enemy);
    }

    public static function selectFollowPhase(action:MovieClip, range:Number, force:Boolean,
            property:String, order:String, initial:Boolean, candidates:Boolean, skill:String):Boolean {
        if (!action) return false;
        var wantTrack:Boolean = Boolean(action.是否追踪);
        var owner:Number = initial ? beginContext(action) : action.motionAction;
        if (!isActionCurrent(action, owner)) return false;
        var unit:MovieClip = action._parent;
        if (CombatMotionTelemetry.enabled) CombatMotionTelemetry.phaseStarted(action, skill, initial ? "p1" : "p2");
        if (!finite(range) || range < 0 || !finite(unit._x) || !finite(unit.Z轴坐标)) {
            clearTarget(action);
            action.追踪目标 = undefined;
            action.是否追踪 = wantTrack;
            if (candidates) {
                action.motionCandidates = undefined;
                if (action.motionCandidateIDs != undefined) action.motionCandidateIDs.length = 0;
                action.敌人顺序 = 0;
            }
            return true;
        }
        var selected;
        var phase:Object;
        var retainObj:MovieClip = undefined;
        var retainUID:Number = NaN;
        if (candidates) {
            var effectiveForce:Boolean = Boolean(force);
            if (!initial && !effectiveForce) {
                var prevName:String = action.motionTargetName;
                var prevUID:Number = action.追踪编号;
                var world:MovieClip = _root.gameworld;
                if (typeof prevName == "string" && prevName != "" && finite(prevUID)) {
                    var prev:MovieClip = world[prevName];
                    if (prev != null && prev !== unit && prev._parent === world && world[prev._name] === prev
                            && prev.__dictUID === prevUID && finite(prev.hp) && prev.hp > 0 && finite(prev._y)
                            && FactionManager.areUnitsEnemies(unit, prev)) {
                        retainObj = prev;
                        retainUID = prevUID;
                    }
                }
            }
            if (retainObj == undefined) effectiveForce = true;
            phase = {action:action, owner:owner, token:{}, seal:sealPhase};
            action.motionSelection = phase.token;
            selected = unit.按距离索敌(range, effectiveForce, property, order, true, retainObj, phase);
        } else {
            selected = unit.按距离索敌(range, force, property, order);
        }
        if (!isActionCurrent(action, owner)) {
            if (CombatMotionTelemetry.enabled) {
                CombatMotionTelemetry.record("selectFollowPhase", action, unit, undefined,
                    "IDENTITY_REJECT", "owner-changed-in-selector", NaN, NaN, NaN, NaN,
                    NaN, NaN, NaN, NaN, initial ? "p1" : "p2", property + "/" + order);
            }
            return false;
        }

        if (candidates) {
            if (action.motionSelection !== phase.token) return false;
            delete action.motionSelection;
        }
        if ((candidates && selected && (!finite(phase.selectedUID) || selected.__dictUID !== phase.selectedUID))
                || (retainObj != null && selected === retainObj
                && (selected._parent !== _root.gameworld || _root.gameworld[selected._name] !== selected
                    || selected.__dictUID !== retainUID || !finite(selected.hp) || !(selected.hp > 0)
                    || !FactionManager.areUnitsEnemies(unit, selected)))) {
            clearTarget(action);
            action.追踪目标 = undefined;
            action.是否追踪 = wantTrack;
            action.motionCandidates = undefined;
            if (action.motionCandidateIDs != undefined) action.motionCandidateIDs.length = 0;
            action.敌人顺序 = 0;
        } else {
            action.追踪目标 = selected;
            action.是否追踪 = wantTrack && Boolean(selected);
            captureTarget(action, selected ? selected : undefined, owner);
            if (candidates) {
                action.敌人顺序 = 0;
            }
        }
        if (CombatMotionTelemetry.enabled) {
            var selTarget:MovieClip = selected ? selected : undefined;
            var selResult:String = !selected ? "SELECT_NONE"
                : (finite(action.追踪编号) ? "LOCKED" : "IDENTITY_REJECT");
            var selReason:String = action.motionReject != undefined ? String(action.motionReject)
                : (wantTrack ? (force ? "force" : "track") : "player-cancel");
            CombatMotionTelemetry.record("selectFollowPhase", action, unit, selTarget,
                selResult, selReason, unit._x, unit.Z轴坐标, NaN, NaN,
                NaN, action.敌人顺序, action.motionCandidates ? action.motionCandidates.length : 0,
                0, initial ? "p1" : "p2", property + "/" + order);
        }
        return true;
    }

    public static function advanceFollowCandidate(action:MovieClip, owner:Number):Void {
        if (!isActionCurrent(action, owner)) return;
        var name:String = action.motionTargetName;
        var id:Number = action.追踪编号;
        if (typeof name != "string" || name == "" || !finite(id)) return;
        var unit:MovieClip = action._parent;
        var world:MovieClip = _root.gameworld;
        var cur:MovieClip = world[name];
        if (cur != null) {
            if (cur.__dictUID !== id) {
                if (CombatMotionTelemetry.enabled) {
                    CombatMotionTelemetry.record("advanceFollowCandidate", action, unit, cur,
                        "IDENTITY_REJECT", "uid-mismatch", NaN, NaN, NaN, NaN,
                        NaN, action.敌人顺序, action.motionCandidates ? action.motionCandidates.length : 0,
                        0, undefined, undefined);
                }
                return;
            }
            if (cur._parent !== world || world[cur._name] !== cur || !finite(cur.hp)) return;
            if (cur.hp > 0 && FactionManager.areUnitsEnemies(unit, cur)) {
                if (CombatMotionTelemetry.enabled) {
                    CombatMotionTelemetry.record("advanceFollowCandidate", action, unit, cur,
                        "KEEP_ALIVE", "alive", NaN, NaN, NaN, NaN,
                        NaN, action.敌人顺序, action.motionCandidates ? action.motionCandidates.length : 0,
                        0, undefined, undefined);
                }
                return;
            }
        }

        if (CombatMotionTelemetry.enabled) {
            CombatMotionTelemetry.record("advanceFollowCandidate", action, unit, cur,
                cur == null ? "TARGET_GONE" : (cur.hp <= 0 ? "TARGET_DEAD" : "TARGET_FRIENDLY"),
                "previous-lock", NaN, NaN, NaN, NaN, NaN, action.敌人顺序, NaN, NaN, undefined, undefined);
        }
        // 仅在原锁明确结束后才检查起点并扫描本阶段候选。
        if (!canMoveAction(action, owner)) return;
        var list:Array = action.motionCandidates;
        if (!list) {
            clearTarget(action);
            return;
        }
        var idx:Number = action.敌人顺序;
        if (!finite(idx) || Math.floor(idx) != idx || idx < -1) {
            clearTarget(action);
            return;
        }
        var ids:Array = action.motionCandidateIDs;
        var scanned:Number = 0;
        for (var i:Number = idx + 1; i < list.length; i++) {
            scanned++;
            action.敌人顺序 = i;
            if (ids == null || i >= ids.length) continue;
            var candUID:Number = ids[i];
            var cand:MovieClip = list[i].敌人;
            if (!finite(candUID) || cand == null || cand === unit || cand.__dictUID !== candUID
                    || cand._parent !== world || world[cand._name] !== cand
                    || !finite(cand.hp) || !(cand.hp > 0) || !FactionManager.areUnitsEnemies(unit, cand)) continue;
            var dispatcher:Object = unit.dispatcher;
            // 清除已结束的锁，阻止 aggroSet 订阅者重入时继续扫描。
            clearTarget(action);
            if (dispatcher != null && typeof dispatcher.publish == "function") {
                dispatcher.publish("aggroSet", unit, cand);
            }
            if (!isActionCurrent(action, owner) || action.敌人顺序 !== i || finite(action.追踪编号)) return;
            world = _root.gameworld;
            if (cand._parent !== world || world[cand._name] !== cand || cand.__dictUID !== candUID
                    || !finite(cand.hp) || !(cand.hp > 0) || !FactionManager.areUnitsEnemies(unit, cand)) {
                if (CombatMotionTelemetry.enabled) {
                    CombatMotionTelemetry.record("advanceFollowCandidate", action, unit, cand,
                        "IDENTITY_REJECT", "candidate-changed-in-aggroSet", NaN, NaN, NaN, NaN,
                        NaN, i, list.length, scanned, undefined, undefined);
                }
                return;
            }
            var locked:MovieClip = captureTarget(action, cand, owner);
            if (locked != null) action.追踪目标 = locked;
            if (CombatMotionTelemetry.enabled) {
                CombatMotionTelemetry.record("advanceFollowCandidate", action, unit, locked ? locked : cand,
                    locked != null ? "RECOVERED" : "IDENTITY_REJECT",
                    locked != null ? "candidate-locked" : String(action.motionReject || "capture-failed"),
                    unit._x, unit.Z轴坐标, NaN, NaN, NaN, i, list.length, scanned, undefined, undefined);
            }
            return;
        }
        action.敌人顺序 = list.length;
        clearTarget(action);
        if (CombatMotionTelemetry.enabled) {
            CombatMotionTelemetry.record("advanceFollowCandidate", action, unit, undefined,
                "EXHAUSTED", "no-candidate", NaN, NaN, NaN, NaN,
                NaN, action.敌人顺序, list.length, scanned, undefined, undefined);
        }
    }

    private static function zeroSpeed(action:MovieClip):Void {
        action.速度X = action.速度Z = 0;
        action.上速度 = action.下速度 = action.左速度 = action.右速度 = 0;
    }

    public static function lockRush(action:MovieClip):Void {
        zeroSpeed(action);
        var target:MovieClip = captureTarget(action);
        if (!target) return;
        var frames:Number = action.追踪持续帧;
        var minSpeed:Number = action.速度下限;
        var cap:Number = action.速度上限;
        var dx:Number = action._parent._x - target._x;
        var dz:Number = action._parent.Z轴坐标 - target.Z轴坐标;
        if (!finite(frames) || frames <= 0 || !finite(minSpeed) || !finite(cap)
                || minSpeed < 0 || cap < minSpeed || !finite(dx) || !finite(dz)) {
            forgetTarget(action);
            return;
        }
        var speed:Number = Math.max(minSpeed, Math.min(cap, Math.abs(dx) / frames));
        var span:Number = Math.max(Math.max(Math.abs(dx), Math.abs(dz)), speed);
        var vz:Number = span > 0 ? speed * (dz / span) : 0;
        action.距离X = dx;
        action.距离Z = dz;
        action.速度X = dx >= 0 ? speed : -speed;
        action.速度Z = vz;
        action.上速度 = Math.max(0, vz);
        action.下速度 = Math.max(0, -vz);
        action.左速度 = dx >= 0 ? speed : 0;
        action.右速度 = dx < 0 ? speed : 0;
        action.锁定脚点Z = target.Z轴坐标;
    }

    public static function chaseScale(dx:Number, cap:Number, frames:Number):Number {
        if (!finite(dx) || !finite(cap) || cap < 0 || !finite(frames) || frames <= 0) return NaN;
        if (cap == 0) return 0;
        var distance:Number = Math.abs(dx);
        var scale:Number = distance / frames > cap ? cap / distance : 1 / frames;
        return isFinite(scale) ? scale : NaN;
    }

    public static function lockChase(action:MovieClip, rx:Number, rz:Number):Void {
        zeroSpeed(action);
        var target:MovieClip = captureTarget(action);
        if (!target) return;
        var dx:Number = action._parent._x - target._x;
        var dz:Number = action._parent.Z轴坐标 - target.Z轴坐标;
        var scale:Number = chaseScale(dx, action.速度上限, action.追踪持续帧);
        var vx:Number = dx * scale * rx;
        var vz:Number = dz * scale * rx * rz;
        if (!finite(vx) || !finite(vz)) {
            forgetTarget(action);
            return;
        }
        action.距离X = dx;
        action.距离Z = dz;
        action.速度X = vx;
        action.速度Z = vz;
    }

    public static function advanceRush(action:MovieClip, xSign:Number, zSign:Number,
            stopAtLockedZ:Boolean, owner:Number):Boolean {
        if (arguments.length == 1) {
            xSign = zSign = 1;
            stopAtLockedZ = true;
        }
        if (arguments.length == 1 || arguments.length == 4) owner = action.motionAction;
        if ((xSign !== 1 && xSign !== -1) || (zSign !== 1 && zSign !== -1)
                || typeof stopAtLockedZ != "boolean") return false;
        var up:Number = action.上速度;
        var down:Number = action.下速度;
        if (stopAtLockedZ) {
            var gap:Number = action._parent.Z轴坐标 - action.锁定脚点Z;
            up = Math.min(up, Math.max(0, gap));
            down = Math.min(down, Math.max(0, -gap));
        }
        var rushStartX:Number = CombatMotionTelemetry.enabled ? action._parent._x : NaN;
        var rushStartZ:Number = CombatMotionTelemetry.enabled ? action._parent.Z轴坐标 : NaN;
        var rushOk:Boolean = checkedFourWay(action, up * zSign, down * zSign,
                              action.左速度 * xSign, action.右速度 * xSign, owner);
        if (CombatMotionTelemetry.enabled) {
            CombatMotionTelemetry.record("advanceRush", action, action._parent, action.敌方目标,
                rushOk ? (action._parent._x != rushStartX || action._parent.Z轴坐标 != rushStartZ ? "MOVED" : "NO_OP") : "REJECTED",
                action.motionReject != undefined ? String(action.motionReject) : (rushOk ? "ok" : "rush-refused"),
                rushStartX, rushStartZ, action._parent._x, action._parent.Z轴坐标,
                NaN, NaN, NaN, NaN, undefined, "owner=" + owner);
        }
        return rushOk;
    }

    public static function checkedFourWay(action:MovieClip, up:Number, down:Number,
            left:Number, right:Number, owner:Number):Boolean {
        if (arguments.length == 5) owner = action.motionAction;
        if (!finite(up) || !finite(down) || !finite(left) || !finite(right)
                || !currentTarget(action, owner)) return false;
        var direction:String = left != 0 ? "左" : (right != 0 ? "右" : undefined);
        return tryCommitAxes(action._parent, left != 0 ? -left : right,
                             up != 0 ? -up : down, false, direction);
    }

    /**
     * 敌人时间轴每次进入动作时取得独立租约；不改变旧玩家追踪锁。
     * MovieClip 引用可能在同名重建后重绑，普通 owner 对象和捕获的 UID 才是身份。
     */
    public static function beginEnemyAction(action:MovieClip):Object {
        if (!action) return undefined;
        var previous:Object = action.enemyMotionOwner;
        if (previous != undefined) previous.active = false;
        var world:MovieClip = _root.gameworld;
        var unit:MovieClip = action._parent;
        if (!world || !unit || unit._parent !== world || world[unit._name] !== unit
                || unit[action._name] !== action || !finite(unit.hp) || !(unit.hp > 0)
                || !finite(unit._y)) return undefined;
        var owner:Object = {action:action, actorName:unit._name, actionName:action._name,
            worldUID:targetID(world), actorUID:targetID(unit), actionUID:targetID(action),
            state:unit.状态, active:true, busy:false};
        owner.selectedName = unit.攻击目标;
        owner.selectedUID = targetID(world[unit.攻击目标]);
        action.enemyMotionOwner = owner;
        return owner;
    }

    public static function isEnemyActionCurrent(action:MovieClip, owner:Object):Boolean {
        if (!action || owner == undefined || owner.active !== true
                || action.enemyMotionOwner !== owner) return false;
        var world:MovieClip = _root.gameworld;
        var unit:MovieClip = action._parent;
        return world != null && unit != null
            && finite(owner.worldUID) && world.__dictUID === owner.worldUID
            && finite(owner.actorUID) && unit.__dictUID === owner.actorUID
            && finite(owner.actionUID) && action.__dictUID === owner.actionUID
            && unit._parent === world && world[owner.actorName] === unit
            && unit[owner.actionName] === action && unit.状态 === owner.state
            && finite(unit.hp) && unit.hp > 0 && finite(unit._y);
    }

    public static function endEnemyAction(action:MovieClip, owner:Object):Void {
        // 旧动作只撤销自己的租约，不清刚体、浮空、击退或其他动作的状态。
        if (owner == undefined) return;
        owner.active = false;
        if (action.enemyMotionOwner === owner) delete action.enemyMotionOwner;
    }

    private static function isEnemyRequestCurrent(owner:Object):Boolean {
        var action:MovieClip = owner.action;
        if (owner.busy !== true || _root.暂停 === true || !isEnemyActionCurrent(action, owner)) return false;
        var unit:MovieClip = action._parent;
        var target:MovieClip = _root.gameworld[owner.targetName];
        return unit.攻击目标 === owner.targetName && target != null && target !== unit
            && target._parent === _root.gameworld && target.__dictUID === owner.targetUID
            && _root.collisionLayer.__dictUID === owner.collisionUID
            && finite(target.hp) && target.hp > 0
            && target._x === owner.targetX && target.Z轴坐标 === owner.targetZ
            && unit._x === owner.startX && unit.Z轴坐标 === owner.startZ && unit._y === owner.startY
            && unit.方向 === owner.direction && unit.浮空 === owner.air
            && unit.飞行浮空 === owner.flying && unit.flyID === owner.flyID
            && (!owner.air || unit.起始Y === owner.airStartY);
    }

    /**
     * 旧敌人追踪：保留面向、每段当前目标和 Z→X 路径；落在目标前 keep 距离。
     * 动作帧同步请求不排队。路径/身份失败只取消该次位移，原攻击时间轴继续。
     * 每动作一个 owner，段内复用标量字段；普通移动、玩家 followAxes 不走此入口。
     */
    public static function followEnemyAxes(action:MovieClip, keep:Number, owner:Object, frame:Number):Boolean {
        // 重入不篡改外层请求。早拒绝不能沿用上一段的 ok 或目标快照。
        if (owner == undefined || owner.busy === true) return false;
        // 作者帧直接调用，不留延迟 load；同一动作的每个跟踪段至多消费一次。
        if (frame !== undefined) {
            if (action._currentframe !== frame || (owner.lastFollowFrame !== undefined && owner.lastFollowFrame >= frame)) return false;
            owner.lastFollowFrame = frame;
        }
        owner.reason = "action-stale";
        owner.targetUID = owner.targetX = owner.targetZ = undefined;
        owner.startX = owner.startZ = undefined;
        if (!isEnemyActionCurrent(action, owner)) return false;
        if (_root.暂停 === true) { owner.reason = "paused"; return false; }
        var unit:MovieClip = action._parent;
        owner.reason = "invalid-args";
        if (!finite(keep) || keep < 0 || (unit.方向 !== "左" && unit.方向 !== "右")) return false;
        owner.reason = "invalid-target";
        if (typeof unit.攻击目标 != "string" || unit.攻击目标 == "" || unit.攻击目标 == "无") return false;
        // 在任何 hitTest 前捕获请求身份和起点；采样中发生替换/受击时拒绝旧请求。
        var target:MovieClip = _root.gameworld[unit.攻击目标];
        if (!target || target === unit || target._parent !== _root.gameworld
                || _root.gameworld[target._name] !== target || !finite(target.hp) || !(target.hp > 0)
                || !finite(target._x) || !finite(target.Z轴坐标) || !finite(target._y)) return false;
        var selectedUID:Number = targetID(target);
        // 名称未变不是重新选敌的凭据；同名换形/重建不能继承旧动作的追踪权。
        if (unit.攻击目标 === owner.selectedName && selectedUID !== owner.selectedUID) {
            owner.reason = "target-replaced";
            return false;
        }
        owner.selectedName = unit.攻击目标;
        owner.selectedUID = selectedUID;
        owner.targetName = unit.攻击目标;
        owner.targetUID = selectedUID;
        owner.targetX = target._x;
        owner.targetZ = target.Z轴坐标;
        owner.startX = unit._x;
        owner.startZ = unit.Z轴坐标;
        owner.startY = unit._y;
        owner.direction = unit.方向;
        owner.air = unit.浮空;
        owner.flying = unit.飞行浮空;
        owner.flyID = unit.flyID;
        owner.airStartY = unit.起始Y;
        owner.reason = "checking";
        owner.busy = true;
        var layer:MovieClip = _root.collisionLayer;
        owner.collisionUID = targetID(layer);
        var revision:Number = _global.org.flashNight.arki.collision.CollisionLayerRenderer.revision;
        var facing:Number = owner.direction === "右" ? 1 : -1;
        var dx:Number = owner.targetX - owner.startX - facing * keep;
        var dz:Number = owner.targetZ - owner.startZ;
        var accepted:Boolean = false;
        if (CombatMotionTelemetry.enemyObserverEnabled) CombatMotionTelemetry.observeEnemyMotion("before", action, owner, undefined);
        if (!openPoint(owner.startX, owner.startZ)) {
            owner.reason = "invalid-origin";
        } else if (!openPoint(owner.targetX, owner.targetZ)) {
            owner.reason = "invalid-target";
        } else if (layer !== _root.collisionLayer
                || revision !== _global.org.flashNight.arki.collision.CollisionLayerRenderer.revision
                || !isEnemyRequestCurrent(owner)) {
            owner.reason = "request-changed";
        } else {
            owner.reason = "path-budget-or-request-rejected";
            accepted = tryCommitAxes(unit, dx, dz, false, undefined, owner);
            if (accepted) owner.reason = "ok";
        }
        owner.busy = false;
        if (CombatMotionTelemetry.enemyObserverEnabled) CombatMotionTelemetry.observeEnemyMotion("after", action, owner, accepted);
        return accepted;
    }

    public static function followAxes(action:MovieClip, keep:Number, minX:Number,
            maxX:Number, maxZ:Number, owner:Number):Boolean {
        // 瞬时 load 调用同步消费。跨帧调用显式传入元件放置时保存的编号。
        if (arguments.length < 6) owner = action.motionAction;
        var target:MovieClip = currentFollowTarget(action, owner);
        var unit:MovieClip = action._parent;
        if (!target || unit.飞行浮空 || (unit.方向 !== "左" && unit.方向 !== "右")
                || !finite(keep) || (minX !== undefined && !finite(minX))
                || (maxX !== undefined && !finite(maxX)) || (maxZ !== undefined && !finite(maxZ))) {
            if (CombatMotionTelemetry.enabled) {
                CombatMotionTelemetry.record("followAxes", action, unit, target,
                    "IDENTITY_REJECT", action.motionReject != undefined ? String(action.motionReject) : "invalid-target-or-args",
                    unit._x, unit.Z轴坐标, unit._x, unit.Z轴坐标, NaN, NaN, NaN, NaN, undefined, "keep=" + keep);
            }
            return false;
        }
        var axesStartX:Number = CombatMotionTelemetry.enabled ? unit._x : NaN;
        var axesStartZ:Number = CombatMotionTelemetry.enabled ? unit.Z轴坐标 : NaN;
        var facing:Number = unit.方向 === "右" ? 1 : -1;
        var d:Number = facing * (target._x - unit._x) - keep;
        if (minX !== undefined && d < minX) d = minX;
        if (maxX > 0 && d > maxX) d = maxX;
        var dz:Number = target.Z轴坐标 - unit.Z轴坐标;
        if (maxZ > 0) dz = Math.max(-maxZ, Math.min(maxZ, dz));
        var axesOk:Boolean = tryCommitAxes(unit, facing * d, dz, true, undefined);
        if (CombatMotionTelemetry.enabled) {
            CombatMotionTelemetry.record("followAxes", action, unit, target,
                axesOk ? (unit._x != axesStartX || unit.Z轴坐标 != axesStartZ ? "MOVED" : "NO_OP") : "GEOMETRY_REJECT",
                axesOk ? "ok" : (action.motionReject != undefined ? String(action.motionReject) : "path-blocked"),
                axesStartX, axesStartZ, unit._x, unit.Z轴坐标, NaN, NaN, NaN, NaN, undefined, "keep=" + keep);
        }
        return axesOk;
    }

    private static function tryCommitAxes(unit:MovieClip, dx:Number, dz:Number,
            xFirst:Boolean, direction:String, enemyRequest:Object):Boolean {
        var x:Number = unit._x;
        var z:Number = unit.Z轴坐标;
        var y:Number = unit._y + dz;
        var endX:Number = x + dx;
        var endZ:Number = z + dz;
        var syncY:Boolean = dz != 0 && unit.浮空;
        var startY:Number;
        if (syncY) {
            if (!finite(unit.起始Y)) return false;
            startY = unit.起始Y + dz;
            if (!finite(startY)) return false;
        }
        if (!onMap(endX, endZ) || !finite(y) || !finite(z - unit._y)
                || Math.abs(dx) > 768 || Math.abs(dz) > 768
                || typeof unit.area.getRect != "function" || typeof unit.aabbCollider.updateFromUnitArea != "function"
                || (direction !== undefined && typeof unit.方向改变 != "function")) return false;
        var depth:Object = _global.org.flashNight.gesh.depth.DepthManager.instance;
        if (dz != 0 && typeof depth.updateDepth != "function") return false;
        var layer:MovieClip = _root.collisionLayer;
        var revision:Number = _global.org.flashNight.arki.collision.CollisionLayerRenderer.revision;
        var midX:Number = xFirst ? endX : x;
        var midZ:Number = xFirst ? z : endZ;
        if ((midX != x || midZ != z) && !openSegment(x, z, midX, midZ)) return false;
        if ((endX != midX || endZ != midZ) && !openSegment(midX, midZ, endX, endZ)) return false;
        if (layer !== _root.collisionLayer || revision !== _global.org.flashNight.arki.collision.CollisionLayerRenderer.revision) return false;
        if (enemyRequest !== undefined && !isEnemyRequestCurrent(enemyRequest)) return false;
        // 现役 DepthManager 按显式 y 排序。它是提交中唯一可拒绝的投影，
        // 在敌人坐标、起始 Y 与碰撞框写入前执行一次，原玩家路线保持原顺序。
        if (enemyRequest !== undefined && dz != 0 && depth.updateDepth(unit, y) !== true) {
            enemyRequest.reason = "depth-rejected";
            return false;
        }

        if (direction !== undefined) unit.方向改变(direction);
        if (dx != 0) unit._x = endX;
        if (dz != 0) {
            unit.Z轴坐标 = endZ;
            unit._y = y;
            if (syncY) unit.起始Y = startY;
            if (enemyRequest === undefined) depth.updateDepth(unit, y);
        }
        if (dx != 0 || dz != 0 || direction !== undefined) unit.aabbCollider.updateFromUnitArea(unit);
        return true;
    }

    public static function counterBlink(action:MovieClip, offset:Number):Void {
        var unit:MovieClip = action._parent;
        var target:MovieClip = targetOf(unit);
        if (!target || unit.飞行浮空 || (unit.方向 != "左" && unit.方向 != "右")) return;
        var distance:Number = Math.abs(target._x - unit._x) + offset;
        var x:Number = unit._x + (unit.方向 == "左" ? -distance : distance);
        var z:Number = target.Z轴坐标;
        if (!openPoint(x, z)) return;
        var dz:Number = z - unit.Z轴坐标;
        unit._x = x;
        unit.Z轴坐标 = z;
        unit._y += dz;
        if (unit.浮空 && isFinite(unit.起始Y)) unit.起始Y += dz;
        unit.swapDepths(z);
        unit.aabbCollider.updateFromUnitArea(unit);
    }

    public static function followSlash(action:MovieClip, offset:Number, owner:Number):Void {
        if (!action || !finite(offset)) return;
        var target:MovieClip = currentFollowTarget(action, owner);
        var unit:MovieClip = action._parent;
        if (!target || (unit.方向 != "左" && unit.方向 != "右")) {
            if (CombatMotionTelemetry.enabled) {
                CombatMotionTelemetry.record("followSlash", action, unit, target,
                    "IDENTITY_REJECT", action.motionReject != undefined ? String(action.motionReject) : "invalid-target",
                    unit._x, unit.Z轴坐标, unit._x, unit.Z轴坐标, NaN, NaN, NaN, NaN, undefined, "offset=" + offset);
            }
            return;
        }
        var slashStartX:Number = CombatMotionTelemetry.enabled ? unit._x : NaN;
        var slashStartZ:Number = CombatMotionTelemetry.enabled ? unit.Z轴坐标 : NaN;
        var left:Boolean = unit.方向 == "左";
        var x:Number = target._x + (left ? offset : -offset);
        var z:Number = target.Z轴坐标;
        if (!openSegment(unit._x, unit.Z轴坐标, x, unit.Z轴坐标) || !openSegment(x, unit.Z轴坐标, x, z)) {
            if (CombatMotionTelemetry.enabled) {
                CombatMotionTelemetry.record("followSlash", action, unit, target,
                    "GEOMETRY_REJECT", "path-blocked",
                    slashStartX, slashStartZ, unit._x, unit.Z轴坐标, NaN, NaN, NaN, NaN, undefined, "offset=" + offset);
            }
            return;
        }
        var dx:Number = left ? unit._x - x : x - unit._x;
        var dz:Number = z - unit.Z轴坐标;
        if (dx != 0) unit.移动(unit.方向, dx);
        if (dz != 0 && Math.abs(unit._x - x) <= 0.05) unit.移动(dz < 0 ? "上" : "下", Math.abs(dz));
        if (CombatMotionTelemetry.enabled) {
            CombatMotionTelemetry.record("followSlash", action, unit, target,
                unit._x != slashStartX || unit.Z轴坐标 != slashStartZ ? "MOVED" : "NO_OP",
                "ok", slashStartX, slashStartZ, unit._x, unit.Z轴坐标,
                NaN, NaN, NaN, NaN, undefined, "offset=" + offset);
        }
    }
}
