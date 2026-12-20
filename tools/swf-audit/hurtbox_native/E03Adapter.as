// Included ONLY in a disposable, explicitly instrumented game source overlay.
// Existing world_snapshot arms one observed unit; this file has no spawn or input API.
_root.cfn514E03 = {runId:"__RUN_ID__-w1", campaignId:"__RUN_ID__", windows:__WINDOWS_JSON__, windowIndex:0,
    slot:"__SLOT__", variant:"__VARIANT__", caseId:"__CASE_ID__",
    sourceCommit:"__SOURCE_COMMIT__", unitType:"__UNIT_TYPE__", port:__PORT__, maxFrames:240,
    connected:false, connecting:false, started:false, frames:0};
_root.cfn514E03.allowed = function():Boolean {
    return org.flashNight.neur.Server.AgentHarnessService.isActive()
        && String(_root.savePath) == _root.cfn514E03.slot;
};
_root.cfn514E03.matches = function(unit:MovieClip):Boolean {
    var adapter:Object = _root.cfn514E03;
    return _root.cfn514Live.active && adapter.allowed()
        && unit.__cfn514Token.runId == adapter.runId && unit.__cfn514Token.id == adapter.unitId
        && _root.gameworld.__cfn514Token.runId == adapter.runId
        && _root.gameworld.__cfn514Token.id == adapter.worldId;
};
_root.cfn514E03.observe = function(unit:MovieClip, phase:String, observation:Object):Void {
    if (_root.cfn514E03.matches(unit)) _root.cfn514Live.sample(unit, phase, observation);
};
_root.cfn514E03.refresh = function(unit:MovieClip, phase:String):Void {
    _root.cfn514E03.observe(unit, phase, {refreshObserved:true, refreshOwner:_root.cfn514E03.refreshOwner});
};
_root.cfn514E03.hit = function(unit:MovieClip, phase:String, bullet:Object, shooter:MovieClip,
        hpBefore:Number, actualHit, damageResult:Object, dodgeState:String):Void {
    var adapter:Object = _root.cfn514E03;
    if (!adapter.matches(unit)) return;
    var observation:Object = {attackKind:bullet.子弹种类,
        projectileId:_root.cfn514Live.identity(bullet), projectileName:bullet._name,
        sourceZ:bullet.shootZ, muzzleWorldY:bullet.shootY,
        observedHit:actualHit, hpBefore:hpBefore, hpAfter:unit.hp,
        observedDamage:hpBefore - unit.hp, dodgeState:dodgeState, damageDodgeStatus:damageResult.dodgeStatus,
        damageResultNull:damageResult == undefined ? undefined : damageResult === org.flashNight.arki.component.Damage.DamageResult.NULL,
        bulletZ:bullet.Z轴坐标, bulletY:bullet._y, shooterId:_root.cfn514Live.identity(shooter)};
    _root.cfn514Live.sample(unit, phase, observation);
};
_root.cfn514E03.scan = function(unit:MovieClip, phase:String, bullet:Object, shooter:MovieClip,
        zDiff:Number, zLimit:Number, scanL:Number, scanR:Number, scanIndex:Number):Void {
    var adapter:Object = _root.cfn514E03;
    if (!_root.cfn514Live.active) return;
    if (unit == undefined) unit = _root.gameworld[adapter.unitName];
    if (!adapter.matches(unit) || shooter !== _root.gameworld[_root.控制目标]) return;
    var box:Object = bullet.aabbCollider;
    _root.cfn514Live.sample(unit, phase, {projectileId:_root.cfn514Live.identity(bullet), attackKind:bullet.子弹种类,
        sourceZ:bullet.shootZ, muzzleWorldY:bullet.shootY, bulletZ:bullet.Z轴坐标, bulletY:bullet._y,
        shooterId:_root.cfn514Live.identity(shooter), bulletLeft:box.left, bulletRight:box.right,
        bulletTop:box.top, bulletBottom:box.bottom, zDiff:zDiff, zLimit:zLimit, scanL:scanL, scanR:scanR,
        scanIndex:scanIndex, cacheIndex:adapter.lastIndex, cachedLeftKey:adapter.lastLeft,
        cachedRightPrefixKey:adapter.lastRight});
};
_root.cfn514E03.queue = function(unitMap:Array, leftKeys:Array, rightKeys:Array):Void {
    var adapter:Object = _root.cfn514E03;
    var unit:MovieClip = _root.gameworld[adapter.unitName];
    if (!adapter.matches(unit)) return;
    var index:Number = -1;
    for (var i:Number = 0; i < unitMap.length; i++) {
        if (adapter.matches(unitMap[i])) { index = i; break; }
    }
    adapter.lastIndex = index;
    adapter.lastLeft = index < 0 ? undefined : leftKeys[index];
    adapter.lastRight = index < 0 ? undefined : rightKeys[index];
    _root.cfn514Live.sample(unit, "queue-cache-ready", {cacheIndex:index, cacheLength:unitMap.length,
        cachedLeftKey:index < 0 ? undefined : leftKeys[index],
        cachedRightPrefixKey:index < 0 ? undefined : rightKeys[index], refreshObserved:false});
};
_root.cfn514E03.discover = function(world:MovieClip):Void {
    var adapter:Object = _root.cfn514E03;
    if (adapter.started || !adapter.allowed()) return;
    if (adapter.windowIndex >= adapter.windows.length) return;
    var window:Object = adapter.windows[adapter.windowIndex];
    adapter.runId = window.run_id;
    adapter.caseId = window.case_id;
    adapter.unitType = window.unit_type;
    adapter.port = window.port;
    if (!adapter.connected) {
        if (adapter.connecting) return;
        adapter.connecting = true;
        adapter.socket = new XMLSocket();
        adapter.socket.onConnect = function(ok:Boolean):Void {
            _root.cfn514E03.connected = ok;
            _root.cfn514E03.connecting = false;
            if (ok) _root.cfn514E03.discover(_root.gameworld);
            else trace("CFN514_E03_INCONCLUSIVE collector-connect-failed");
        };
        adapter.socket.onClose = function():Void {
            _root.cfn514E03.connected = false;
            _root.cfn514E03.connecting = false;
            if (_root.cfn514Live.active) _root.cfn514Live.finish("INCONCLUSIVE", "collector-disconnected");
        };
        adapter.socket.onData = function(data:String):Void {
            var owner:Object = _root.cfn514E03;
            if (data == "CFN514-ACK:" + owner.runId) {
                owner.socket.close();
                owner.connected = false;
                owner.connecting = false;
                owner.started = false;
                owner.windowIndex++;
            }
        };
        System.security.loadPolicyFile("xmlsocket://127.0.0.1:" + adapter.port);
        adapter.socket.connect("127.0.0.1", adapter.port);
        return;
    }
    var selected:MovieClip;
    var count:Number = 0;
    for (var key:String in world) {
        var candidate = world[key];
        if (typeof(candidate) == "movieclip" && candidate.兵种 == adapter.unitType
                && candidate.hp > 0 && typeof(candidate.area.getRect) == "function") {
            selected = candidate;
            count++;
        }
    }
    if (count != 1) {
        trace("CFN514_E03_INCONCLUSIVE unique-existing-unit-required count=" + count);
        return;
    }
    if (_root.__cfn514Driver != undefined) {
        trace("CFN514_E03_INCONCLUSIVE owned-driver-name-occupied");
        return;
    }
    adapter.started = true;
    adapter.frames = 0;
    _root.cfn514Live.start(adapter.runId, adapter.variant, adapter.caseId, adapter.sourceCommit,
        function(line:String):Void { _root.cfn514E03.socket.send(line); });
    adapter.unitName = selected._name;
    adapter.unitId = _root.cfn514Live.identity(selected);
    adapter.worldId = _root.cfn514Live.identity(world);
    adapter.lastX = selected._x;
    adapter.lastY = selected._y;
    _root.createEmptyMovieClip("__cfn514Driver", _root.getNextHighestDepth());
    _root.__cfn514Driver.onEnterFrame = function():Void {
        var owner:Object = _root.cfn514E03;
        var unit:MovieClip = _root.gameworld[owner.unitName];
        if (!_root.cfn514Live.active) { delete this.onEnterFrame; this.removeMovieClip(); return; }
        if (!owner.matches(unit)) {
            _root.cfn514Live.finish("INCONCLUSIVE", "unit-world-or-harness-identity-retired");
            delete this.onEnterFrame; this.removeMovieClip(); return;
        }
        owner.frames++;
        owner.observe(unit, "observer-frame", {movedThisFrame:unit._x != owner.lastX || unit._y != owner.lastY});
        owner.lastX = unit._x;
        owner.lastY = unit._y;
        if (owner.frames >= owner.maxFrames) {
            _root.cfn514Live.finish("INCONCLUSIVE", "bounded-window-complete-review-required");
            delete this.onEnterFrame; this.removeMovieClip();
        }
    };
};
