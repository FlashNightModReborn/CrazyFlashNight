import org.flashNight.neur.StateMachine.FSM_Status;
import org.flashNight.neur.Navigation.SceneNavigation;
import org.flashNight.naki.RandomNumberEngine.LinearCongruentialEngine;
import org.flashNight.arki.unit.UnitAI.core.AIEnvironment;
import org.flashNight.arki.unit.UnitAI.core.BaseUnitBehavior;
import org.flashNight.arki.unit.UnitAI.core.UnitAIData;
import org.flashNight.arki.spatial.move.GroundPathFollower;
import org.flashNight.arki.collision.CollisionLayerRenderer;

/**
 * 待雇佣的目标/休息/出门策略。规划由场景队列负责，执行由真实行走链负责。
 * AI 仍随 UnitUpdateWheel 每四个有效游戏帧行动；不在这里按 16 帧持有盲走输入。
 * 证据与原生验收见 docs/CFN-516-navigation.md。研究模型不代签 FP20 行为。
 */
class org.flashNight.arki.unit.UnitAI.behavior.MecenaryBehavior extends BaseUnitBehavior {
    public static var IDLE_MIN_TIME:Number = 10;
    public static var IDLE_MAX_TIME:Number = 40;
    public static var WANDER_MIN_TIME:Number = 15;
    public static var WANDER_MAX_TIME:Number = 50;
    public static var ALIVE_MAX_TIME:Number = 900;

    // 门快照只共享同一游戏帧，动态门下次行动可见。发现成本与路径采样分开计数。
    private static var DOOR_SCAN_LIMIT:Number = 2048;
    private static var DOOR_LIMIT:Number = 64;

    private var _scene:SceneNavigation;
    private var _follower:GroundPathFollower;
    private var _request:Object;
    private var _bornFrame:Number;
    private var _retryFrame:Number = 0;
    private var _failures:Number = 0;
    private var _doors:Array;
    private var _doorCursor:Number = 0;
    private var _doorAttempts:Number = 0;
    private var _wanderAttempts:Number = 0;
    private var _doorIdentity:Object;
    private var _goalX:Number;
    private var _goalZ:Number;
    private var _disposed:Boolean = false;
    private var _controlInterrupted:Boolean = false;
    public var exitReason:String;
    public var navigationReason:String;

    public function MecenaryBehavior(_data:UnitAIData) {
        super(_data);
        _bornFrame = AIEnvironment.getGameFrame();
        data.__navigationGeneration = 0;
        _follower = new GroundPathFollower(data);
        this.AddStatus("Thinking", new FSM_Status(this.think, this.think_enter, null));
        this.AddStatus("Idle", new FSM_Status(null, this.idle_enter, null));
        this.AddStatus("Walking", new FSM_Status(this.walk, this.walk_enter, null));
        this.AddStatus("Wandering", new FSM_Status(this.wander, this.wander_enter, null));
        this.pushGateTransition("Idle", "Thinking", function():Boolean {
            return this.actionCount >= data.think_threshold;
        });
        this.pushGateTransition("Wandering", "Thinking", function():Boolean {
            // 排队/建图/冷却不消耗漫游执行时间；ready 在实际 start 后重置计数。
            return this._follower.status == "moving" && this.actionCount >= data.think_threshold;
        });
        this.pushGateTransition("Sleeping", "Thinking", this.wakeupCheck);
    }

    /** BaseUnitAI 在 FSM 之外调用；暂停、控制权和退场不借状态超时绕过。 */
    public function prepareUpdate():Boolean {
        if (_disposed) return false;
        var self:MovieClip = data.self;
        var frame:Number = AIEnvironment.getGameFrame();
        if (self.unitAI.data !== data || self.unitAI.type != "Mecenary" || self.NPC !== true
                || self._parent !== AIEnvironment.getGameworld()) {
            cancelPlan("owner-changed");
            return false;
        }
        if ((frame - frame) != 0 || self.待机 || self._name == _root.控制目标
                || (self.操控编号 != undefined && self.操控编号 != -1)
                || self.__cf6TraversalOwner !== undefined || self.__cf6ElevatorPoseOwner !== undefined
                || self.__cf6VehicleOwner !== undefined || self.__d12TurretRooted === true
                || self._warlordActionAiHeld === true || self._封印冻结 === true) {
            // 控制器接管时连 FSM 也让权，避免思考标签消失后 sleep_enter 清掉外部同值输入。
            _controlInterrupted = true;
            cancelPlan("control-unavailable");
            return false;
        }
        if (AIEnvironment.isPaused() || self.思考标签 == null) {
            cancelPlan("suspended");
            return true;
        }
        if (_controlInterrupted) {
            // Thinking/Wandering 可能没有重新入态；控制归还只在此处一次性撤销遗留方向。
            _controlInterrupted = false;
            self.左行 = self.右行 = self.上行 = self.下行 = false;
        }
        if (_scene != null && service() == null) {
            deferRetry("scene-unavailable");
            this.ChangeState("Thinking");
            return true;
        } // live layer/边界替换先使旧证明失效。
        // 到达证明在真实行走当拍生成；FSM 外消费，不能把其后的击退位置重新签成到达。
        if (_follower.status == "arrived" && data.target != null) {
            if (validDoor() && _follower.isArrivalCurrent(self)) return leave("arrived");
            deferRetry("arrival-invalidated");
            this.ChangeState("Thinking");
        }
        if (frame - _bornFrame > ALIVE_MAX_TIME) return leave("lifetime-timeout");
        // 搜索由 frameUpdate 末端逐有效帧推进；此处不将搜索降频成 AI 决策时钟。
        return true;
    }

    private function leave(reason:String):Boolean {
        var self:MovieClip = data.self;
        exitReason = reason;
        var synced:Boolean = _root._agentHarnessActive === true && reason == "arrived"
            && self.Z轴坐标 !== _follower.terminalZ;
        cancelPlan(reason);
        self.__navigationExitReason = reason;
        // 退场后 MC 已被释放。只在隔离验收会话按场景保留计数，不保留引用。
        if (_root._agentHarnessActive === true) {
            var world:MovieClip = self._parent;
            var counts:Object = world.__mercExitCounts;
            if (counts == null) {
                counts = {arrived:0, timeout:0, standSync:0};
                world.__mercExitCounts = counts;
                _global.ASSetPropFlags(world, ["__mercExitCounts"], 1, false);
            }
            if (reason == "arrived") {
                counts.arrived++;
                if (synced) counts.standSync++;
            } else if (reason == "lifetime-timeout") counts.timeout++;
        }
        // timeout 单独记因，永远不计为到达；保留原 30 秒存活/删除策略。
        self.删除可雇用单位();
        return false;
    }

    private function service():SceneNavigation {
        _scene = SceneNavigation.forWorld(AIEnvironment.getGameworld(), AIEnvironment.getCollisionLayer(),
            CollisionLayerRenderer.revision, AIEnvironment.getXmin(), AIEnvironment.getYmin(),
            AIEnvironment.getXmax(), AIEnvironment.getYmax());
        return _scene;
    }

    private static function doors(scene:SceneNavigation, frame:Number):Array {
        if (scene == null) return [];
        // 缓存由场景普通对象持有，不能用静态 MC 引用把已退场场景留在常驻类上。
        var cache:Object = scene;
        if (cache.__mercDoorFrame == frame) return cache.__mercDoorList;
        var found:Array = [];
        var world:MovieClip = AIEnvironment.getGameworld();
        var scanned:Number = 0;
        for (var key:String in world) {
            if (++scanned > DOOR_SCAN_LIMIT) break;
            var door:MovieClip = world[key];
            if (key != "出生地" && door.是否从门加载主角 && door._parent === world) {
                found[found.length] = door;
                if (found.length == DOOR_LIMIT) break;
            }
        }
        cache.__mercDoorFrame = frame;
        cache.__mercDoorList = found;
        cache.__mercDoorScanLimited = scanned > DOOR_SCAN_LIMIT || found.length == DOOR_LIMIT;
        return found;
    }

    private function cancelPlan(reason:String):Void {
        navigationReason = reason;
        data.__navigationGeneration++;
        _follower.stop(data.self, reason);
        if (_request != null) _request.service.cancel(_request);
        _request = null;
        data.__navigationRequest = null;
    }

    private function validDoor():Boolean {
        var target:MovieClip = data.target;
        if (target == null || target._parent !== AIEnvironment.getGameworld()
                || !target.是否从门加载主角 || target.__navigationDoorIdentity !== _doorIdentity) return false;
        var z:Number = target.Z轴坐标;
        if (isNaN(z)) z = target._y;
        return target._x == _goalX && z == _goalZ;
    }

    private function requestGoal():Void {
        var self:MovieClip = data.self;
        var z:Number = self.Z轴坐标;
        if (isNaN(z)) z = self._y;
        var navigation:SceneNavigation = service();
        if (navigation == null) { deferRetry("scene-unavailable"); return; }
        // 基地的门注册点可能在边界外。只内移导航落脚点，目标身份和退场矩形仍取真实门。
        var gx:Number = _goalX;
        var gz:Number = _goalZ;
        if (data.target != null && isFinite(gx) && isFinite(gz)) {
            var x:Number = Math.max(AIEnvironment.getXmin() + 4, Math.min(AIEnvironment.getXmax() - 4, gx));
            var y:Number = Math.max(AIEnvironment.getYmin() + 4, Math.min(AIEnvironment.getYmax() - 4, gz));
            // 无交集时保留越界端点，按 invalid_coordinates 换门，禁止伪造到达。
            if (Math.abs(x - gx) < 50 && Math.abs(y - gz) < 25) { gx = x; gz = y; }
        }
        data.__navigationGeneration++;
        _request = navigation.request(data, data.__navigationGeneration,
            self._x, z, gx, gz, self.行走X速度, self.行走Y速度);
        _request.queuedFrame = AIEnvironment.getGameFrame();
        // 保留现役门口 50×25 退场区；只由最后一段的真实执行消费，不能跨过前置拐点。
        if (data.target != null) { _request.arrivalX = 50; _request.arrivalZ = 25; }
        navigationReason = "waiting";
    }

    // 0 等待；1 可接管；-1 本次规划失败。预算耗尽与真实无路保持不同状态。
    private function pollPath():Number {
        if (_request == null) return 0;
        if (!_scene.isCurrent(_request, data.__navigationGeneration, CollisionLayerRenderer.revision)) {
            navigationReason = "request-invalidated";
            return -1;
        }
        if (_request.status == "waiting") return 0;
        if (_request.status != "ready") {
            navigationReason = _request.status + ":" + _request.reason;
            return -1;
        }
        var self:MovieClip = data.self;
        var z:Number = self.Z轴坐标;
        if (isNaN(z)) z = self._y;
        if (!_scene.isCurrent(_request, data.__navigationGeneration, CollisionLayerRenderer.revision)
                || Math.abs(self._x - _request.sx) > 0.01 || Math.abs(z - _request.sz) > 0.01) {
            navigationReason = "start-displaced-or-invalidated";
            return -1;
        }
        return 1;
    }

    private function deferRetry(reason:String):Void {
        cancelPlan(reason);
        _failures++;
        var delay:Number = 8 * _failures;
        if (delay > 64) delay = 64;
        _retryFrame = AIEnvironment.getGameFrame() + delay;
    }

    public function think_enter():Void {
        var ai:MecenaryBehavior = MecenaryBehavior(this.superMachine);
        ai.cancelPlan("thinking");
        // prepareUpdate 已取得控制权；重新规划时撤销接管结束遗留的方向，等待不是移动授权。
        data.self.左行 = data.self.右行 = data.self.上行 = data.self.下行 = false;
        data.target = null;
        ai._doors = doors(ai.service(), AIEnvironment.getGameFrame());
        ai._doorAttempts = 0;
        ai._doorCursor = ai._doors.length > 0
            ? LinearCongruentialEngine.instance.randomIntegerStrict(0, ai._doors.length - 1) : 0;
    }

    public function think():Void {
        var ai:MecenaryBehavior = MecenaryBehavior(this.superMachine);
        var frame:Number = AIEnvironment.getGameFrame();
        if (frame < ai._retryFrame) return;
        if (ai._request == null) {
            if (ai._doorAttempts >= ai._doors.length) {
                ai.ChangeState("Wandering");
                return;
            }
            var door:MovieClip = ai._doors[ai._doorCursor];
            ai._doorCursor = (ai._doorCursor + 1) % ai._doors.length;
            ai._doorAttempts++;
            if (door._parent !== AIEnvironment.getGameworld() || !door.是否从门加载主角) return;
            if (door.__navigationDoorIdentity == undefined) {
                door.__navigationDoorIdentity = {};
                _global.ASSetPropFlags(door, ["__navigationDoorIdentity"], 1, false);
            }
            data.target = door;
            ai._doorIdentity = door.__navigationDoorIdentity;
            ai._goalX = door._x;
            ai._goalZ = isNaN(door.Z轴坐标) ? door._y : door.Z轴坐标;
            ai.requestGoal();
            return;
        }
        if (!ai.validDoor()) {
            ai.deferRetry("door-invalidated");
            return;
        }
        var ready:Number = ai.pollPath();
        if (ready == 0) return;
        if (ready < 0) {
            // 被占用/非法端点不能当作等待反复请求同一扇门；预算/版本失效保留下一次机会。
            var rejectDoor:Boolean = ai._request.status == "no_path"
                || (ai._request.status == "invalid"
                    && (ai._request.reason == "blocked_endpoint" || ai._request.reason == "invalid_coordinates"));
            if (!rejectDoor) {
                ai._doorCursor = (ai._doorCursor + ai._doors.length - 1) % ai._doors.length;
                ai._doorAttempts--;
            }
            ai.deferRetry(ai.navigationReason);
            return;
        }
        var self:MovieClip = data.self;
        var age:Number = frame - ai._bornFrame;
        var engine:LinearCongruentialEngine = LinearCongruentialEngine.instance;
        var next:String;
        var z:Number = isNaN(self.Z轴坐标) ? self._y : self.Z轴坐标;
        if (Math.abs(ai._goalX - self._x) < 100 && Math.abs(ai._goalZ - z) < 50) {
            if (age <= 100) next = engine.randomCheckThird() ? "Wandering" : "Idle";
            else if (age <= 200) next = engine.successRate(33 * (200 - age) / 100) ? "Wandering" : "Idle";
            else if (age <= 300) next = "Idle";
            else next = "Walking";
        } else next = engine.randomCheckHalf() ? "Idle" : "Walking";
        ai._failures = 0;
        ai.ChangeState(next);
    }

    public function walk_enter():Void {
        var ai:MecenaryBehavior = MecenaryBehavior(this.superMachine);
        if (ai._request != null && ai.validDoor()
                && ai._follower.start(data.self, ai._request, AIEnvironment.getGameFrame())) {
            ai._follower.issue(data.self, AIEnvironment.getGameFrame());
        } else ai.navigationReason = "start-rejected:" + ai._follower.reason;
    }

    public function walk():Void {
        var ai:MecenaryBehavior = MecenaryBehavior(this.superMachine);
        if (!ai.validDoor() || ai._request == null) {
            ai.deferRetry("walking-invalidated");
            ai.ChangeState("Thinking");
            return;
        }
        if (ai._follower.status == "arrived") return; // prepareUpdate 在 FSM 外验证并消费。
        if (ai._follower.status != "moving") {
            ai.deferRetry("execution-" + ai._follower.status);
            ai.ChangeState("Thinking");
            return;
        }
        ai._follower.issue(data.self, AIEnvironment.getGameFrame());
    }

    public function idle_enter():Void {
        var ai:MecenaryBehavior = MecenaryBehavior(this.superMachine);
        ai.cancelPlan("idle");
        data.self.左行 = data.self.右行 = data.self.上行 = data.self.下行 = false;
        data.think_threshold = LinearCongruentialEngine.instance.randomIntegerStrict(IDLE_MIN_TIME, IDLE_MAX_TIME);
    }

    public function wander_enter():Void {
        var ai:MecenaryBehavior = MecenaryBehavior(this.superMachine);
        ai.cancelPlan("wander");
        data.target = null;
        ai._wanderAttempts = 0;
        data.think_threshold = LinearCongruentialEngine.instance.randomIntegerStrict(WANDER_MIN_TIME, WANDER_MAX_TIME);
    }

    public function wander():Void {
        var ai:MecenaryBehavior = MecenaryBehavior(this.superMachine);
        var frame:Number = AIEnvironment.getGameFrame();
        if (frame < ai._retryFrame) return;
        if (ai._follower.status == "moving") {
            ai._follower.issue(data.self, frame);
            return;
        }
        if (ai._follower.status == "arrived") {
            ai.ChangeState("Idle");
            return;
        }
        if (ai._request == null) {
            if (ai._wanderAttempts == 10) {
                ai.ChangeState("Idle");
                return;
            }
            var engine:LinearCongruentialEngine = LinearCongruentialEngine.instance;
            ai._goalX = engine.randomIntegerStrict(AIEnvironment.getXmin(), AIEnvironment.getXmax());
            ai._goalZ = engine.randomIntegerStrict(AIEnvironment.getYmin(), AIEnvironment.getYmax());
            ai._wanderAttempts++;
            ai.requestGoal();
            return;
        }
        if (ai._follower.status == "blocked" || ai._follower.status == "invalid"
                || ai._follower.status == "interrupted") {
            ai.deferRetry("wander-" + ai._follower.status);
            return;
        }
        var ready:Number = ai.pollPath();
        if (ready == 0) return;
        if (ready < 0) { ai.deferRetry(ai.navigationReason); return; }
        if (!ai._follower.start(data.self, ai._request, frame)) {
            ai.deferRetry("start-rejected:" + ai._follower.reason);
            return;
        }
        ai._failures = 0;
        ai.actionCount = 0;
        ai._follower.issue(data.self, frame);
    }

    public function sleep_enter():Void {
        var ai:MecenaryBehavior = MecenaryBehavior(this.superMachine);
        if (ai._follower != null) ai.cancelPlan("sleeping");
        data.self.左行 = data.self.右行 = data.self.上行 = data.self.下行 = false;
    }

    public function destroy():Void {
        if (_disposed) return;
        _disposed = true;
        cancelPlan("destroyed");
        _doors = null;
        _scene = null;
        _follower = null;
        super.destroy();
    }
}
