import org.flashNight.arki.collision.CollisionLayerRenderer;

/**
 * 待雇 NPC 的地面路径执行器。路径由 SceneNavigation 生成，位移仍由原模板/Mover 执行。
 * issue 只授予短期方向输入；prepare/observe 只在真实行走调用内推进点和记录反馈。
 * 不跨 AI 实例保存状态，不改变速度、坐标、攻击输入，不承担战斗走位或瞬移脱困。
 */
class org.flashNight.arki.spatial.move.GroundPathFollower {
    public var status:String = "idle";
    public var reason:String = "idle";
    public var request:Object;
    public var index:Number = 0;
    public var terminalX:Number;
    public var terminalZ:Number;
    public var terminalFrame:Number = -1;

    private var _owner:Object;
    private var _self:MovieClip;
    private var _service:Object;
    private var _generation:Number;
    private var _target:MovieClip;
    private var _targetIdentity:Object;
    private var _targetX:Number;
    private var _targetZ:Number;
    private var _mode:String;
    private var _standState:String;
    private var _walkState:String;
    private var _runState:String;
    private var _issuedMask:Number = 0;
    private var _issuedFrame:Number = -1;
    private var _leaseUntil:Number = -1;
    private var _issueSerial:Number = 0;
    private var _preparedSerial:Number = -1;
    private var _preparedFrame:Number = -1;
    private var _preparedMask:Number = 0;
    private var _preparedX:Number;
    private var _preparedZ:Number;
    private var _speedX:Number;
    private var _speedZ:Number;
    private var _observedFrame:Number = -1;
    private var _observedHostFrame:Number = -1;
    private var _observedX:Number;
    private var _observedZ:Number;
    private var _blockedX:Number = 0;
    private var _blockedZ:Number = 0;

    public function GroundPathFollower(owner:Object) {
        _owner = owner;
    }

    private static function rawMask(self:MovieClip):Number {
        return (self.左行 ? 1 : 0) | (self.右行 ? 2 : 0)
            | (self.上行 ? 4 : 0) | (self.下行 ? 8 : 0);
    }

    private static function writeMask(self:MovieClip, mask:Number):Void {
        self.左行 = (mask & 1) != 0;
        self.右行 = (mask & 2) != 0;
        self.上行 = (mask & 4) != 0;
        self.下行 = (mask & 8) != 0;
    }

    // 默认敌人并不初始化操控编号；其三项模板能力必须同时匹配才接受 undefined。
    // 自定义行走/状态切换可能使用独立时钟或位移，不能仅凭最终调用 Mover 就并入。
    private static function hasDefaultMovement(self:MovieClip):Boolean {
        if (typeof self.移动 != "function") return false;
        if (self.移动 === _root.主角函数.移动) return self.操控编号 == -1;
        return self.移动 === _root.敌人函数.移动 && self.行走 === _root.敌人函数.行走
            && self.状态改变 === _root.敌人函数.状态改变
            && (self.操控编号 === undefined || self.操控编号 == -1);
    }

    private function canControl(self:MovieClip):Boolean {
        if (self == null || _owner == null || _owner.self !== self
                || self.unitAI.data !== _owner || self.unitAI.type != "Mecenary"
                || self.NPC !== true || self._name == _root.控制目标
                || self._parent !== _root.gameworld || !(self.hp > 0)
                || self.思考标签 == null || self.待机 || _root.暂停 === true
                || _root.gameworld.__stageIntroExecutionHeld === true
                || _root.gameworld.__combatAdmitted === false
                || self._warlordActionAiHeld === true || self._封印冻结 === true
                || self.__cf6TraversalOwner !== undefined || self.__cf6ElevatorPoseOwner !== undefined
                || self.__cf6VehicleOwner !== undefined || self.__d12TurretRooted === true
                || self.浮空 || self.飞行浮空 || self.倒地 || self.硬直中
                || self.flyID != null
                || (typeof self.__enemyHitMoveDriver == "function" && self.onEnterFrame === self.__enemyHitMoveDriver)
                || !hasDefaultMovement(self)
                || !isFinite(self._x) || !isFinite(self.Z轴坐标) || !isFinite(self._y)
                || Math.abs(self._y - self.Z轴坐标) > 1) return false;
        var state:String = self.状态;
        var mode:String = self.攻击模式;
        if (mode !== _mode) {
            _mode = mode;
            _standState = mode + "站立";
            _walkState = mode + "行走";
            _runState = mode + "跑";
        }
        return state == _standState || state == _walkState || state == _runState;
    }

    private function currentRequest():Boolean {
        var r:Object = request;
        if (r == null || r.owner !== _owner || r.status != "ready"
                || _owner.__navigationRequest !== r || _owner.__navigationGeneration !== _generation
                || r.generation !== _generation || r.service !== _service || r.scene !== _service
                || _root.gameworld.__navigationService !== _service
                || !_service.isCurrent(r, _generation, CollisionLayerRenderer.revision)
                || _owner.target !== _target) return false;
        if (_target != null) {
            var z:Number = isNaN(_target.Z轴坐标) ? _target._y : _target.Z轴坐标;
            if (_target.__navigationDoorIdentity !== _targetIdentity
                    || _target._parent !== _root.gameworld || _target._x !== _targetX || z !== _targetZ) return false;
        }
        return true;
    }

    // 只撤销仍属于本实例、且未被他人改变的四向键。相同数值的外部写入无法凭 mask 识别，
    // 因此准入还要求当前 AI 普通对象身份、默认移动方法及上方全部控制权门成立。
    private function release(self:MovieClip, state:String, why:String):Boolean {
        var cleared:Boolean = false;
        if (self != null && self.__groundNavigation === this) {
            // 操控编号/外部 owner 已转移时，相同数值也不能证明按键仍归旧 AI。
            if (self.unitAI.data === _owner && self.unitAI.type == "Mecenary"
                    && self._name != _root.控制目标
                    && self.__cf6TraversalOwner === undefined && self.__cf6ElevatorPoseOwner === undefined
                    && self.__cf6VehicleOwner === undefined && self.__d12TurretRooted !== true
                    && self._warlordActionAiHeld !== true && self._封印冻结 !== true
                    && hasDefaultMovement(self) && rawMask(self) == _issuedMask) {
                writeMask(self, 0);
                cleared = true;
            }
            delete self.__groundNavigation;
        }
        status = state;
        reason = why;
        _self = null;
        _leaseUntil = -1;
        _preparedFrame = -1;
        _blockedX = _blockedZ = 0;
        return cleared;
    }

    private function yieldInput(self:MovieClip, raw:Number, allowed:Number, state:String, why:String):Number {
        return release(self, state, why) ? 0 : (raw & allowed);
    }

    public function start(self:MovieClip, route:Object, frame:Number):Boolean {
        if (_self != null) stop(_self, "replaced");
        status = "invalid";
        reason = "request-invalid";
        if (self == null || !hasDefaultMovement(self)) {
            reason = "movement-unsupported";
            return false;
        }
        if (!canControl(self)) {
            reason = "control-unavailable";
            return false;
        }
        if (!isFinite(frame) || frame < 0 || route == null
                || route.owner !== _owner || route.status != "ready"
                || !(route.path instanceof Array) || !(route.path.length > 0)) return false;
        if (self.__groundNavigation != null && self.__groundNavigation !== this) {
            status = "interrupted";
            reason = "navigation-owned";
            return false;
        }
        var target:MovieClip = _owner.target;
        if (target != null && (typeof target.__navigationDoorIdentity != "object"
                || target.__navigationDoorIdentity == null)) {
            reason = "target-identity-missing";
            return false;
        }
        request = route;
        _service = route.service;
        _generation = route.generation;
        _target = target;
        if (target != null) {
            _targetIdentity = target.__navigationDoorIdentity;
            _targetX = target._x;
            _targetZ = isNaN(target.Z轴坐标) ? target._y : target.Z轴坐标;
        } else {
            _targetIdentity = null;
            _targetX = _targetZ = undefined;
        }
        if (!currentRequest()) return false;
        if (!isFinite(route.sx) || !isFinite(route.sz)
                || Math.abs(self._x - route.sx) > 0.05 || Math.abs(self.Z轴坐标 - route.sz) > 0.05) {
            reason = "start-moved";
            return false;
        }
        var end:Object = route.path[route.path.length - 1];
        if (!isFinite(route.gx) || !isFinite(route.gz) || end.x !== route.gx || end.y !== route.gz) {
            reason = "goal-invalid";
            return false;
        }
        index = 0;
        terminalFrame = -1;
        _self = self;
        _issuedMask = rawMask(self);
        _issuedFrame = -1;
        _leaseUntil = -1;
        _issueSerial = 0;
        _preparedSerial = -1;
        _preparedFrame = _observedFrame = -1;
        _observedHostFrame = -1;
        _blockedX = _blockedZ = 0;
        status = "moving";
        reason = "ready";
        self.__groundNavigation = this;
        return true;
    }

    /** AI 每四个有效帧授权一次。这里绝不推进 waypoint 或反馈样本。 */
    public function issue(self:MovieClip, frame:Number, leaseFrames:Number):Void {
        if (status != "moving") return;
        if (self.__groundNavigation !== this || !canControl(self)) {
            release(self, "interrupted", "control-lost");
            return;
        }
        if (!currentRequest()) {
            release(self, "invalid", "request-invalid");
            return;
        }
        if (!isFinite(frame) || frame < 0 || (_issuedFrame >= 0 && (frame < _issuedFrame || frame > _leaseUntil))) {
            release(self, "interrupted", "lease-expired");
            return;
        }
        if (rawMask(self) != _issuedMask) {
            release(self, "interrupted", "input-overridden");
            return;
        }
        if (leaseFrames == undefined) leaseFrames = 8;
        if (!isFinite(leaseFrames) || leaseFrames < 1 || leaseFrames > 32 || leaseFrames != (leaseFrames | 0)) {
            release(self, "interrupted", "lease-invalid");
            return;
        }
        var point:Object = request.path[index];
        if (!isFinite(point.x) || !isFinite(point.y)) {
            release(self, "invalid", "point-invalid");
            return;
        }
        var dx:Number = point.x - self._x;
        var dz:Number = point.y - self.Z轴坐标;
        _issuedMask = (dx < 0 ? 1 : (dx > 0 ? 2 : 0)) | (dz < 0 ? 4 : (dz > 0 ? 8 : 0));
        writeMask(self, _issuedMask);
        _issuedFrame = frame;
        // 默认覆盖四帧 AI 的一轮余量；低频消费者必须显式给租期，不默默续用失去授权的方向。
        _leaseUntil = frame + leaseFrames;
        _issueSerial++;
    }

    /** 已过真实移动许可门；速度由本次模板选择，不由 AI 估算。返回仅供本次执行的四向 mask。 */
    public function prepare(self:MovieClip, raw:Number, allowed:Number,
                            speedX:Number, speedZ:Number, frame:Number):Number {
        if (status != "moving" || self.__groundNavigation !== this) return raw & allowed;
        if (!canControl(self)) return yieldInput(self, raw, allowed, "interrupted", "control-lost");
        if (!currentRequest()) return yieldInput(self, raw, allowed, "invalid", "request-invalid");
        if (raw != _issuedMask) return yieldInput(self, raw, allowed, "interrupted", "input-overridden");
        if (!isFinite(frame) || frame < _issuedFrame || frame > _leaseUntil || _issuedFrame < 0)
            return yieldInput(self, raw, allowed, "interrupted", "lease-expired");
        if (!isFinite(speedX) || !isFinite(speedZ) || !(speedX > 0) || !(speedZ > 0))
            return yieldInput(self, raw, allowed, "interrupted", "speed-unavailable");

        // 外部传送/击退等不算本路径成功，也不把跳过控制块的帧算进失败窗口。
        if (_observedFrame >= 0) {
            if (frame < _observedFrame) return yieldInput(self, raw, allowed, "interrupted", "clock-reversed");
            if (Math.abs(self._x - _observedX) > 0.05 || Math.abs(self.Z轴坐标 - _observedZ) > 0.05)
                return yieldInput(self, raw, allowed, "interrupted", "external-displacement");
            if (frame - _observedFrame > 1) _blockedX = _blockedZ = 0;
            // gameFrame 在暂停中不增长。render frame 仅用来识别观察断档，不充当失败时钟。
            var hostFrame:Number = _root.server.currentFrame;
            if (isFinite(hostFrame) && _observedHostFrame >= 0
                    && hostFrame - _observedHostFrame != frame - _observedFrame) _blockedX = _blockedZ = 0;
        }
        // 同帧重入保持本轮结果；不连跳拐点、不重复累计反馈。
        if (frame == _preparedFrame) return _preparedMask & allowed;

        var point:Object = request.path[index];
        if (!isFinite(point.x) || !isFinite(point.y))
            return yieldInput(self, raw, allowed, "invalid", "point-invalid");
        var dx:Number = point.x - self._x;
        var dz:Number = point.y - self.Z轴坐标;
        var tolX:Number = Math.max(0.05, speedX * 0.5);
        var tolZ:Number = Math.max(0.05, speedZ * 0.5);
        var reached:Boolean = Math.abs(dx) <= tolX && Math.abs(dz) <= tolZ;
        // 退场区域是最终点的策略合同，不能提前跨过路径中的关键拐点。
        if (index == request.path.length - 1) {
            var arrivalX:Number = request.arrivalX;
            var arrivalZ:Number = request.arrivalZ;
            if (typeof arrivalX == "number" && typeof arrivalZ == "number"
                    && isFinite(arrivalX) && isFinite(arrivalZ) && arrivalX > 0 && arrivalZ > 0) {
                reached = Math.abs(dx) < arrivalX && Math.abs(dz) < arrivalZ;
                // 极小的显式区域也不能在区域外仅因半步容差而停发输入。
                if (arrivalX <= tolX) tolX = arrivalX * 0.5;
                if (arrivalZ <= tolZ) tolZ = arrivalZ * 0.5;
            }
        }
        if (reached) {
            index++;
            _blockedX = _blockedZ = 0;
            if (index == request.path.length) {
                terminalX = self._x;
                terminalZ = self.Z轴坐标;
                terminalFrame = frame;
                release(self, "arrived", "path-complete");
                return 0;
            }
            point = request.path[index];
            if (!isFinite(point.x) || !isFinite(point.y))
                return yieldInput(self, raw, allowed, "invalid", "point-invalid");
            dx = point.x - self._x;
            dz = point.y - self.Z轴坐标;
        }
        var mask:Number = 0;
        if (Math.abs(dx) > tolX) mask |= dx < 0 ? 1 : 2;
        if (Math.abs(dz) > tolZ) mask |= dz < 0 ? 4 : 8;
        mask &= allowed;
        _preparedFrame = frame;
        _preparedSerial = _issueSerial;
        _preparedMask = mask;
        _preparedX = self._x;
        _preparedZ = self.Z轴坐标;
        _speedX = speedX;
        _speedZ = speedZ;
        return mask;
    }

    /** 在原 X→Z 移动之后、状态改变之前调用；只记录本次真实下发的轴。 */
    public function observe(self:MovieClip, mask:Number, frame:Number):Void {
        if (status != "moving" || frame != _preparedFrame || frame == _observedFrame
                || _preparedSerial != _issueSerial || self.__groundNavigation !== this) return;
        if (!canControl(self) || !currentRequest()) {
            release(self, "interrupted", "control-changed-during-move");
            return;
        }
        if (mask != _preparedMask || !isFinite(self._x) || !isFinite(self.Z轴坐标)) {
            release(self, "invalid", "sample-invalid");
            return;
        }
        var dx:Number = self._x - _preparedX;
        var dz:Number = self.Z轴坐标 - _preparedZ;
        // 原碰撞挤出可能比低速一步大；超过一步和 5px 底限的位移不由导航推断成功。
        if (Math.abs(dx) > Math.max(_speedX, 5) + 0.05 || Math.abs(dz) > Math.max(_speedZ, 5) + 0.05) {
            release(self, "interrupted", "unexpected-displacement");
            return;
        }
        _observedFrame = frame;
        _observedHostFrame = _root.server.currentFrame;
        _observedX = self._x;
        _observedZ = self.Z轴坐标;
        var dirX:Number = (mask & 2) != 0 ? 1 : ((mask & 1) != 0 ? -1 : 0);
        var dirZ:Number = (mask & 8) != 0 ? 1 : ((mask & 4) != 0 ? -1 : 0);
        _blockedX = dirX == 0 || dx * dirX > 0.025 ? 0 : _blockedX + 1;
        _blockedZ = dirZ == 0 || dz * dirZ > 0.025 ? 0 : _blockedZ + 1;
        if (_blockedX >= 6 || _blockedZ >= 6) release(self, "blocked", "axis-no-progress");
    }

    // 到达与下一轮 AI 消费之间仍可能被击退/转场。消费的是首次到达的快照，不能重采新位置冒充成功。
    public function isArrivalCurrent(self:MovieClip):Boolean {
        var frame:Number = _root.server.gameFrame;
        return status == "arrived" && terminalFrame >= 0 && isFinite(frame)
            && frame >= terminalFrame && frame - terminalFrame <= 8
            && self._x === terminalX && self.Z轴坐标 === terminalZ
            && canControl(self) && currentRequest();
    }

    public function stop(self:MovieClip, why:String):Void {
        release(self, "idle", why);
        request = null;
        _service = null;
        _target = null;
        _targetIdentity = null;
        _issuedFrame = _observedFrame = -1;
        terminalFrame = -1;
        index = 0;
    }
}
