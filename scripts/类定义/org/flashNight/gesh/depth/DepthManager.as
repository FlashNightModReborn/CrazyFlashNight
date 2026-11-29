import org.flashNight.gesh.depth.WorldDepthSpace;
import org.flashNight.aven.Coordinator.EventCoordinator;

/**
 * WorldY 写入权威。深度 = 带下界 + 量化桶 * 容量 + 独占 ID。
 * 冷路径校验父域与显示生命，热路径只核对缓存下标和普通 Object 身份。
 */
class org.flashNight.gesh.depth.DepthManager {
    public static var instance:DepthManager;
    private static var nativeSwap:Function = MovieClip.prototype.swapDepths;
    private static var nativeRemove:Function = MovieClip.prototype.removeMovieClip;

    private var _mcs:Array;
    private var _names:Array;
    private var _owners:Array;
    private var _ids:Array;
    private var _baseD:Array;
    private var _curD:Array;
    private var _sortYs:Array;
    private var _count:Number;
    private var _idxMap:Object;
    private var _freeIDs:Array;
    private var _freeCount:Number;
    private var _nextID:Number;

    private var _space:WorldDepthSpace;
    private var _bandLow:Number;
    private var _bandHigh:Number;
    private var _N:Number;
    private var _S:Number;
    private var _yMin:Number;
    private var _yMax:Number;
    private var _calibrated:Boolean;
    private var _disposed:Boolean;

    private var _degraded:Array;
    private var _retiringLeases:Array;
    private var _retiringManaged:Number;
    private var _retiringCursor:Number;
    private var _freeEpoch:Number;
    private var _promotionEpoch:Number;
    private var _promotionCursor:Number;
    private var _promotionRemaining:Number;
    private var _lastSweepFrame:Number;

    public var peakRegistered:Number;
    public var peakDegraded:Number;
    public var capacityDegradeCount:Number;
    public var sweepCount:Number;
    public var sweptDeadCount:Number;
    public var calibrationFailureCount:Number;
    public var invalidPlacementCount:Number;

    public function DepthManager(container:MovieClip, bandLow:Number, bandHigh:Number,
        maxEntities:Number, addressSpace:WorldDepthSpace) {
        if (bandLow === undefined) bandLow = WorldDepthSpace.WORLD_LOW;
        if (bandHigh === undefined) bandHigh = WorldDepthSpace.WORLD_HIGH;
        if (maxEntities === undefined) maxEntities = WorldDepthSpace.WORLD_CAPACITY;
        if (typeof container != "movieclip" || container._name === undefined
                || (bandLow | 0) !== bandLow || (bandHigh | 0) !== bandHigh
                || bandLow < 0 || bandHigh > WorldDepthSpace.MAX_DEPTH
                || (maxEntities | 0) !== maxEntities || maxEntities < 1
                || bandHigh - bandLow + 1 < maxEntities) {
            throw new Error("Invalid WorldY depth band");
        }
        if (addressSpace === undefined) addressSpace = container.__worldDepthSpace;
        if (addressSpace === undefined) addressSpace = new WorldDepthSpace(container);
        if (!addressSpace.isOpen() || container.__worldDepthSpace !== addressSpace) {
            throw new Error("WorldY address space belongs to another world");
        }
        _space = addressSpace;
        _bandLow = bandLow;
        _bandHigh = bandHigh;
        _N = maxEntities;
        _calibrated = false;
        _disposed = false;
        _mcs = new Array(_N);
        _names = new Array(_N);
        _owners = new Array(_N);
        _ids = new Array(_N);
        _baseD = new Array(_N);
        _curD = new Array(_N);
        _sortYs = new Array(_N);
        _freeIDs = new Array(_N);
        _count = 0;
        _freeCount = 0;
        _nextID = 0;
        _idxMap = {};
        _idxMap.__proto__ = null;
        _degraded = [];
        _retiringLeases = [];
        _retiringManaged = 0;
        _retiringCursor = 0;
        _freeEpoch = 0;
        _promotionEpoch = 0;
        _promotionCursor = 0;
        _promotionRemaining = 0;
        peakRegistered = peakDegraded = capacityDegradeCount = sweepCount = sweptDeadCount = 0;
        calibrationFailureCount = invalidPlacementCount = 0;
    }

    public function addressSpace():WorldDepthSpace {
        return _space;
    }

    public function reserveAttachment(world:MovieClip, parameters:Object):Object {
        if (!_space.isOpen() || world.__worldDepthSpace !== _space) return undefined;
        var owner:Object = _space.newOwner();
        owner.intent = {ready:false, priority:0};
        var depth:Number = _space.reserve("creation", owner);
        if (depth === undefined) {
            invalidPlacementCount++;
            return undefined;
        }
        var initial:Object = {};
        for (var key:String in parameters) {
            if (key.indexOf("__dm") !== 0 && key.indexOf("__worldDepth") !== 0 && key !== "_name")
                initial[key] = parameters[key];
        }
        initial.__dmOwner = owner;
        return {depth:depth, owner:owner, initial:initial};
    }

    public function acceptAttachment(mc:MovieClip, receipt:Object):Boolean {
        if (!_space.claim(mc, receipt.depth, receipt.owner)) {
            _space.release(receipt.depth, receipt.owner);
            return false;
        }
        receipt.owner.intent.ready = true;
        return true;
    }

    public function calibrate(yMin:Number, yMax:Number):Boolean {
        var span:Number = yMax - yMin;
        if (_disposed || !_space.isOpen() || (yMin - yMin) != 0 || (yMax - yMax) != 0 || span < 0) {
            calibrationFailureCount++;
            return false;
        }
        var scale:Number = Math.floor((_bandHigh - _bandLow + 1 - _N) / (Math.max(span, 1) * _N));
        if (scale < 1 && span !== 0) {
            calibrationFailureCount++;
            return false;
        }
        var idx:Number;
        var mc:MovieClip;
        var target:Number;
        // 每个 ID 的余数不同。预检冷调用，防止越权原生占位造成部分提交。
        for (idx = 0; idx < _count; idx++) {
            mc = _mcs[idx];
            if (!isLive(idx, mc)) continue;
            target = calculate(_sortYs[idx], yMin, yMax, scale, _baseD[idx]);
            if (!_space.isVacant(target) && !_space.isAt(mc, target)) {
                calibrationFailureCount++;
                return false;
            }
        }
        _S = scale;
        _yMin = yMin;
        _yMax = yMax;
        _calibrated = true;
        for (idx = 0; idx < _count; idx++) {
            mc = _mcs[idx];
            if (!isLive(idx, mc)) continue;
            target = calculate(_sortYs[idx], yMin, yMax, scale, _baseD[idx]);
            nativeSwap.call(mc, target);
            _curD[idx] = target;
        }
        return true;
    }

    private function calculate(sortY:Number, lo:Number, hi:Number, scale:Number, base:Number):Number {
        var y:Number = (sortY < lo) ? lo : ((sortY > hi) ? hi : sortY);
        return (((y - lo) * scale) | 0) * _N + base;
    }

    private function isLive(idx:Number, mc:MovieClip):Boolean {
        return _owners[idx].mode === "managed" && mc.__dmOwner === _owners[idx] && _space.contains(mc);
    }

    public function updateDepth(mc:MovieClip, targetY:Number):Boolean {
        if (!mc || !_calibrated) return false;
        var presentation:Object = mc.__cf6TraversalDepthOwner;
        if (presentation !== undefined && mc.__cf6TraversalOwner === presentation
                && typeof presentation.sortY == "number") targetY = presentation.sortY;
        if ((targetY - targetY) != 0) return false;

        var idx:Number = mc.__dmIdx;
        var owner:Object = mc.__dmOwner;
        if (idx === undefined || owner === undefined || _owners[idx] !== owner)
            return placeWorldY(mc, targetY);
        _sortYs[idx] = targetY;
        var lo:Number = _yMin;
        var hi:Number = _yMax;
        var y:Number = (targetY < lo) ? lo : ((targetY > hi) ? hi : targetY);
        var depth:Number = (((y - lo) * _S) | 0) * _N + _baseD[idx];
        if (depth !== _curD[idx]) {
            nativeSwap.call(mc, depth);
            _curD[idx] = depth;
        }
        return true;
    }

    public function updateDepthBatch(mcs:Array, ys:Array, yOffset:Number, count:Number):Number {
        if (!_calibrated) return 0;
        var owners:Array = _owners;
        var sortYs:Array = _sortYs;
        var baseD:Array = _baseD;
        var curD:Array = _curD;
        var lo:Number = _yMin;
        var hi:Number = _yMax;
        var scale:Number = _S;
        var capacity:Number = _N;
        var i:Number = 0;
        var end:Number = yOffset + count;
        var accepted:Number = 0;
        while (yOffset < end) {
            var mc:MovieClip = mcs[i++];
            var y:Number = ys[yOffset++];
            if (!mc) continue;
            var presentation:Object = mc.__cf6TraversalDepthOwner;
            if (presentation !== undefined && mc.__cf6TraversalOwner === presentation
                    && typeof presentation.sortY == "number") y = presentation.sortY;
            if ((y - y) != 0) continue;

            var idx:Number = mc.__dmIdx;
            var owner:Object = mc.__dmOwner;
            if (idx === undefined || owner === undefined || owners[idx] !== owner) {
                if (placeWorldY(mc, y)) accepted++;
                continue;
            }
            sortYs[idx] = y;
            y = (y < lo) ? lo : ((y > hi) ? hi : y);
            var depth:Number = (((y - lo) * scale) | 0) * capacity + baseD[idx];
            if (depth !== curD[idx]) {
                nativeSwap.call(mc, depth);
                curD[idx] = depth;
            }
            accepted++;
        }
        return accepted;
    }

    private function placeWorldY(mc:MovieClip, y:Number):Boolean {
        var owner:Object = _space.ownerFor(mc);
        if (owner === undefined || owner.mode === "retiring" || owner.mode === "released"
                || (owner.policy !== undefined && owner.policy !== "WorldY")) {
            invalidPlacementCount++;
            return false;
        }
        var idx:Number = indexOfOwner(owner);
        if (idx !== undefined) {
            _mcs[idx] = mc;
            mc.__dmIdx = idx;
            _sortYs[idx] = y;
            var depth:Number = calculate(y, _yMin, _yMax, _S, _baseD[idx]);
            if (depth !== _curD[idx]) {
                nativeSwap.call(mc, depth);
                _curD[idx] = depth;
            }
            return true;
        }
        if (owner.mode === "degraded") {
            if (!_space.owns(mc, owner, owner.depth)) return false;
            owner.sortY = y;
            return true;
        }
        if (_count >= _N) sweepOnce(WorldDepthSpace.serviceFrame());
        if (_count < _N) {
            if (register(mc, owner, y)) return true;
            invalidPlacementCount++;
            return false;
        }
        if (degrade(mc, owner, y)) return true;
        invalidPlacementCount++;
        return false;
    }

    private function register(mc:MovieClip, owner:Object, y:Number):Boolean {
        var name:String = mc._name;
        var previous:Number = _idxMap[name];
        if (previous !== undefined && _owners[previous] !== owner) {
            if (isLive(previous, _mcs[previous])) return false;
            retire(_owners[previous], _curD[previous]);
            confirmExit(_owners[previous]);
        }
        var id:Number = (_freeCount > 0) ? _freeIDs[_freeCount - 1] : _nextID;
        var base:Number = _bandLow + id;
        var depth:Number = calculate(y, _yMin, _yMax, _S, base);
        if (!_space.isVacant(depth) && !_space.isAt(mc, depth)) return false;
        nativeSwap.call(mc, depth);
        if (!_space.isAt(mc, depth)) return false;
        var oldLease:Number = owner.depth;
        if (owner.mode === "degraded") forgetDegraded(owner);
        if (_freeCount > 0) _freeIDs[--_freeCount] = undefined;
        else _nextID++;
        var idx:Number = _count++;
        _mcs[idx] = mc;
        _names[idx] = name;
        _owners[idx] = owner;
        _ids[idx] = id;
        _baseD[idx] = base;
        _curD[idx] = depth;
        _sortYs[idx] = y;
        _idxMap[name] = idx;
        mc.__dmIdx = idx;
        _global.ASSetPropFlags(mc, "__dmIdx", 1, 0);
        owner.idx = idx;
        owner.mode = "managed";
        owner.policy = "WorldY";
        delete owner.sortY;
        if (oldLease !== undefined) _space.release(oldLease, owner);
        if (_count > peakRegistered) peakRegistered = _count;
        return true;
    }

    private function degrade(mc:MovieClip, owner:Object, y:Number):Boolean {
        var current:Number = owner.depth;
        var depth:Number = _space.reserve("overflow", owner);
        if (depth === undefined && !_space.owns(mc, owner, current)) {
            depth = _space.reserve("creation", owner);
            if (depth === undefined) return false;
        }
        if (depth !== undefined) {
            if (!_space.claim(mc, depth, owner)) {
                _space.release(depth, owner);
                return false;
            }
            if (current !== undefined && current !== depth) _space.release(current, owner);
        }
        owner.mode = "degraded";
        owner.policy = "WorldY";
        owner.sortY = y;
        owner.degradedIndex = _degraded.length;
        _degraded.push(owner);
        capacityDegradeCount++;
        if (_degraded.length > peakDegraded) peakDegraded = _degraded.length;
        return true;
    }

    private function forgetDegraded(owner:Object):Void {
        var idx:Number = owner.degradedIndex;
        if (idx === undefined) return;
        var last:Object = _degraded.pop();
        if (last !== owner) {
            _degraded[idx] = last;
            last.degradedIndex = idx;
        }
        delete owner.degradedIndex;
    }

    public function maintain(frame:Number):Void {
        if (!_calibrated || (_degraded.length === 0 && _retiringManaged === 0 && _retiringLeases.length === 0)) return;
        if ((_count === _N || _retiringManaged > 0 || _retiringLeases.length > 0)
                && (_lastSweepFrame === undefined || frame - _lastSweepFrame >= 16)) sweepOnce(frame);
        if (_count >= _N || _degraded.length === 0) return;
        if (_promotionEpoch !== _freeEpoch) {
            _promotionEpoch = _freeEpoch;
            _promotionRemaining = _degraded.length;
        }
        var budget:Number = Math.min(_N - _count, 8);
        while (budget-- > 0 && _promotionRemaining > 0 && _degraded.length > 0) {
            _promotionRemaining--;
            if (_promotionCursor >= _degraded.length) _promotionCursor = 0;
            var owner:Object = _degraded[_promotionCursor];
            var mc:MovieClip = owner.mc;
            if (!_space.owns(mc, owner, owner.depth)) {
                retire(owner, owner.depth);
                confirmExit(owner);
            } else if (!register(mc, owner, owner.sortY)) {
                _promotionCursor++;
            }
        }
    }

    public function sweepDead():Void {
        sweepOnce(WorldDepthSpace.serviceFrame());
    }

    private function sweepOnce(frame:Number):Void {
        if (_disposed || !_space.isOpen()) return;
        if (_lastSweepFrame === frame && sweepCount > 0) return;
        _lastSweepFrame = frame;
        sweepCount++;
        var idx:Number = 0;
        while (idx < _count) {
            if (!isLive(idx, _mcs[idx])) {
                var owner:Object = _owners[idx];
                retire(owner, _curD[idx]);
                if (confirmExit(owner)) {
                    sweptDeadCount++;
                    continue;
                }
            }
            idx++;
        }
        var budget:Number = Math.min(8, _retiringLeases.length);
        while (budget-- > 0 && _retiringLeases.length > 0) {
            if (_retiringCursor >= _retiringLeases.length) _retiringCursor = 0;
            if (confirmExit(_retiringLeases[_retiringCursor])) sweptDeadCount++;
            else _retiringCursor++;
        }
    }

    private function indexOfOwner(owner:Object):Number {
        var idx:Number = owner.idx;
        return (idx !== undefined && _owners[idx] === owner) ? idx : undefined;
    }

    private function currentOwner(mc:MovieClip, expectedOwner:Object):Object {
        if (!_space.contains(mc)) return undefined;
        var owner:Object = mc.__dmOwner;
        if (owner.space !== _space || (expectedOwner !== undefined && expectedOwner !== owner)) return undefined;
        return owner;
    }

    public function renameMovieClip(mc:MovieClip, newName:String, expectedOwner:Object):Boolean {
        var owner:Object = currentOwner(mc, expectedOwner);
        if (owner === undefined || owner.mode === "retiring" || !_space.canRename(mc, newName)) return false;
        if (newName === mc._name) return true;
        var idx:Number = indexOfOwner(owner);
        var conflict:Number = _idxMap[newName];
        if (conflict !== undefined && _owners[conflict] !== owner) {
            if (isLive(conflict, _mcs[conflict])) return false;
            var stale:Object = _owners[conflict];
            retire(stale, _curD[conflict]);
            confirmExit(stale);
            idx = indexOfOwner(owner);
        }
        var previous:String = mc._name;
        var parent:MovieClip = mc._parent;
        mc._name = newName;
        mc = parent[newName];
        if (mc.__dmOwner !== owner) return false;
        owner.name = newName;
        owner.mc = mc;
        if (idx !== undefined) {
            if (_idxMap[previous] === idx) delete _idxMap[previous];
            _idxMap[newName] = idx;
            _names[idx] = newName;
            _mcs[idx] = mc;
            mc.__dmIdx = idx;
        }
        return true;
    }

    public function placeFixed(mc:MovieClip, expectedOwner:Object, policy:String, fixedDepth:Number):Boolean {
        var owner:Object = currentOwner(mc, expectedOwner);
        if (owner === undefined || owner.mode === "retiring" || owner.mode === "released") return false;
        if (fixedDepth !== undefined && _space.fixedBand(fixedDepth) !== policy) return false;
        var oldDepth:Number = owner.depth;
        if (owner.policy === policy && _space.owns(mc, owner, oldDepth)
                && (fixedDepth === undefined || oldDepth === fixedDepth)) return true;
        var idx:Number = indexOfOwner(owner);
        if (idx !== undefined && !_space.isAt(mc, _curD[idx])) return false;
        var depth:Number = fixedDepth === undefined ? _space.reserve(policy, owner) : fixedDepth;
        if (depth === undefined) return false;
        if (!_space.claim(mc, depth, owner)) {
            _space.release(depth, owner);
            return false;
        }
        if (oldDepth !== undefined && oldDepth !== depth) _space.release(oldDepth, owner);
        if (idx !== undefined) evict(idx);
        forgetDegraded(owner);
        moveToResident(mc, owner);
        owner.policy = policy;
        return true;
    }

    public function removeMovieClip(mc:MovieClip, expectedOwner:Object):Boolean {
        var owner:Object = currentOwner(mc, expectedOwner);
        if (owner === undefined || owner.mode === "retiring") return false;
        var idx:Number = indexOfOwner(owner);
        if (idx !== undefined) {
            if (!_space.isAt(mc, _curD[idx])) return false;
            var depth:Number = _space.reserve("creation", owner);
            if (depth === undefined) return false;
            if (!_space.claim(mc, depth, owner)) {
                _space.release(depth, owner);
                return false;
            }
            evict(idx);
        } else if (owner.mode === "degraded" && _space.owns(mc, owner, owner.depth)) {
            forgetDegraded(owner);
        } else return false;
        moveToResident(mc, owner);
        return true;
    }

    public function destroyMovieClip(mc:MovieClip, expectedOwner:Object):Boolean {
        if (expectedOwner === undefined) return false;
        var owner:Object = currentOwner(mc, expectedOwner);
        if (owner === undefined || owner.mode === "retiring") return false;
        var idx:Number = indexOfOwner(owner);
        var depth:Number = idx !== undefined ? _curD[idx] : owner.depth;
        if (depth === undefined) depth = mc.getDepth();
        if (!_space.isAt(mc, depth)) return false;
        owner.removing = true;
        retire(owner, depth);
        nativeRemove.call(mc);
        delete owner.removing;
        return confirmExit(owner);
    }

    public function watchUnload(mc:MovieClip):Void {
        var owner:Object = currentOwner(mc);
        if (owner !== undefined && owner.unloadHandler === undefined)
            owner.unloadHandler = EventCoordinator.addUnloadCallback(mc, unloadCallback(this, owner));
    }

    private function unloadCallback(manager:DepthManager, owner:Object):Function {
        return function():Void { manager.confirmUnload(owner); };
    }

    /** onUnload 可能早于原生地址腾空。只按此前捕获的普通对象确认。 */
    public function confirmUnload(owner:Object):Void {
        if (owner.space !== _space || !_space.isOpen() || owner.mode === "released") return;
        var idx:Number = indexOfOwner(owner);
        var depth:Number = idx !== undefined ? _curD[idx] : owner.depth;
        if (owner.mode === "retiring" || depth !== undefined) {
            if (owner.mode !== "retiring") retire(owner, depth);
            confirmExit(owner);
        }
    }

    private function retire(owner:Object, depth:Number):Void {
        if (owner.mode === "retiring") return;
        owner.mode = "retiring";
        owner.retiringDepth = depth;
        forgetDegraded(owner);
        var idx:Number = indexOfOwner(owner);
        if (idx === undefined) {
            owner.retiringIndex = _retiringLeases.length;
            _retiringLeases.push(owner);
        } else {
            if (_idxMap[_names[idx]] === idx) delete _idxMap[_names[idx]];
            _retiringManaged++;
        }
        var mc:MovieClip = owner.mc;
        if (mc.__dmOwner === owner) {
            mc.__dmIdx = undefined;
            removeHijack(mc, owner);
        }
    }

    private function confirmExit(owner:Object):Boolean {
        if (owner.mode === "released") return true;
        var depth:Number = owner.retiringDepth;
        if (owner.removing || !_space.isOpen() || depth === undefined || !_space.isVacant(depth)) return false;
        var idx:Number = indexOfOwner(owner);
        if (idx !== undefined) {
            _retiringManaged--;
            evict(idx);
        } else {
            if (owner.depth === depth && !_space.release(depth, owner)) return false;
            idx = owner.retiringIndex;
            var last:Object = _retiringLeases.pop();
            if (last !== owner) {
                _retiringLeases[idx] = last;
                last.retiringIndex = idx;
            }
            delete owner.retiringIndex;
        }
        delete owner.retiringDepth;
        delete owner.mc;
        owner.mode = "released";
        return true;
    }

    private function evict(idx:Number):Void {
        var owner:Object = _owners[idx];
        var mc:MovieClip = _mcs[idx];
        if (mc.__dmOwner === owner) mc.__dmIdx = undefined;
        if (_idxMap[_names[idx]] === idx) delete _idxMap[_names[idx]];
        delete owner.idx;
        _freeIDs[_freeCount++] = _ids[idx];
        _freeEpoch++;

        var last:Number = --_count;
        if (idx !== last) {
            mc = _mcs[idx] = _mcs[last];
            owner = _owners[idx] = _owners[last];
            _names[idx] = _names[last];
            _ids[idx] = _ids[last];
            _baseD[idx] = _baseD[last];
            _curD[idx] = _curD[last];
            _sortYs[idx] = _sortYs[last];
            owner.idx = idx;
            if (owner.mode !== "retiring") {
                if (mc.__dmOwner === owner) mc.__dmIdx = idx;
                _idxMap[_names[idx]] = idx;
            }
        }
        _mcs[last] = _names[last] = _owners[last] = undefined;
        _ids[last] = _baseD[last] = _curD[last] = _sortYs[last] = undefined;
    }

    public function installHijack(mc:MovieClip):Boolean {
        var owner:Object = _space.ownerFor(mc);
        if (owner === undefined || owner.mode === "retiring"
                || (owner.policy !== undefined && owner.policy !== "WorldY")) return false;
        if (owner.hook !== undefined && mc.swapDepths === owner.hook) return true;
        if (mc.swapDepths !== nativeSwap) {
            invalidPlacementCount++;
            trace("[DepthManager] WorldY clip has its own swapDepths: " + mc._name);
            return false;
        }
        owner.policy = "WorldY";
        if (owner.hook === undefined) owner.hook = makeHijack(owner);
        mc.swapDepths = owner.hook;
        _global.ASSetPropFlags(mc, "swapDepths", 1, 0);
        return true;
    }

    private function makeHijack(expectedOwner:Object):Function {
        var manager:DepthManager = this;
        return function(y:Number):Void {
            if (this.__dmOwner === expectedOwner && typeof y == "number") manager.updateDepth(this, y);
        };
    }

    public function removeHijack(mc:MovieClip, expectedOwner:Object):Void {
        var owner:Object = currentOwner(mc, expectedOwner);
        if (owner !== undefined && owner.hook !== undefined && mc.swapDepths === owner.hook) delete mc.swapDepths;
    }

    public function getDepth(mc:MovieClip, expectedOwner:Object):Number {
        var owner:Object = currentOwner(mc, expectedOwner);
        var idx:Number = indexOfOwner(owner);
        if (owner.mode === "managed" && idx !== undefined) return _curD[idx];
        if (owner.mode === "degraded" && _space.owns(mc, owner, owner.depth)) return owner.depth;
        return undefined;
    }

    public function getMode(mc:MovieClip):String {
        var mode:String = currentOwner(mc).mode;
        return mode === "managed" || mode === "degraded" || mode === "retiring" ? mode : "unmanaged";
    }

    public function size():Number {
        return _count;
    }

    public function degradedCount():Number {
        return _degraded.length;
    }

    private function moveToResident(mc:MovieClip, owner:Object):Void {
        removeHijack(mc, owner);
        owner.mode = "resident";
        delete owner.sortY;
    }

    public function clear():Boolean {
        if (!_space.isOpen() || _retiringManaged > 0 || _retiringLeases.length > 0) return false;
        var staged:Array = [];
        var idx:Number;
        for (idx = 0; idx < _count; idx++) {
            var mc:MovieClip = _mcs[idx];
            if (!isLive(idx, mc) || !_space.isAt(mc, _curD[idx])) break;
            var depth:Number = _space.reserve("creation", _owners[idx]);
            if (depth === undefined) break;
            staged[idx] = depth;
        }
        if (idx === _count) {
            for (idx = 0; idx < _count; idx++) {
                if (!_space.claim(_mcs[idx], staged[idx], _owners[idx])) break;
            }
            if (idx === _count) {
                while (_count > 0) {
                    idx = _count - 1;
                    moveToResident(_mcs[idx], _owners[idx]);
                    evict(idx);
                }
                while (_degraded.length > 0) {
                    var owner:Object = _degraded[_degraded.length - 1];
                    if (owner.mc.__dmOwner === owner) moveToResident(owner.mc, owner);
                    forgetDegraded(owner);
                }
                return true;
            }
            while (idx-- > 0) nativeSwap.call(_mcs[idx], _curD[idx]);
        }
        for (idx = 0; idx < staged.length; idx++) _space.release(staged[idx], _owners[idx]);
        return false;
    }

    public function dispose():Boolean {
        if (_disposed) return true;
        if (!_space.isOpen()) {
            _space.close();
            return finishTeardown();
        }
        if (!clear()) return false;
        _calibrated = false;
        _disposed = true;
        return true;
    }

    public function beginTeardown():Void {
        _calibrated = false;
        for (var idx:Number = 0; idx < _count; idx++) removeHijack(_mcs[idx], _owners[idx]);
        for (idx = 0; idx < _degraded.length; idx++) removeHijack(_degraded[idx].mc, _degraded[idx]);
        _space.close();
    }

    public function removeWorldContainer():Boolean {
        return _space.removeWorld();
    }

    public function finishTeardown():Boolean {
        if (_disposed) return true;
        if (!_space.clear()) return false;
        _disposed = true;
        _calibrated = false;
        _count = 0;
        _mcs = _names = _owners = _ids = _baseD = _curD = _sortYs = _freeIDs = [];
        _idxMap = null;
        _degraded = [];
        _retiringLeases = [];
        return true;
    }
}
