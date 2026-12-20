// Isolated E01/E02 only. No game entry, save access or production listener.
stop();
Stage.scaleMode = "noScale";
Stage.align = "TL";
_root.hbRun = "__RUN_ID__";
_root.hbPort = __PORT__;
_root.hbSequence = 0;
_root.hbTick = 0;
_root.hbSerial = 0;
_root.hbActive = false;
_root.hbState = 0;
_root.hbFailures = 0;
_root.hbAssertions = 0;
_root.hbStates = ["normal", "mirror", "restore", "thrown", "exitThrown", "missingMan", "replacement", "restoreReplacement"];
_root.hbVariants = ["legacy", "retired", "scoped", "zeroDiagnostic"];
_root.hbUnits = [];
_root.调试模式 = false;

_root.createTextField("hbStatus", 10000, 20, 20, 980, 520);
_root.hbStatus.multiline = true;
_root.hbStatus.wordWrap = true;
_root.hbStatus.textColor = 0xFFFFFF;
_root.hbStatus.text = "CFN-514 isolated native oracle. Connecting to localhost collector.\n"
    + "No production assets, saves or gameplay are modified.\n"
    + "Run: " + _root.hbRun;

_root.hbNewId = function():Number {
    _root.hbSerial++;
    return _root.hbSerial;
};
_root.hbValue = function(value):String {
    return String(value).split("%").join("%25").split("\t").join("%09")
        .split("\r").join("%0D").split("\n").join("%0A").split("=").join("%3D");
};
_root.hbLog = function(kind:String, values:Array):Void {
    _root.hbSequence++;
    var line:String = "CFN514\trun=" + _root.hbRun + "\tseq=" + _root.hbSequence
        + "\tkind=" + kind + "\ttick=" + _root.hbTick;
    for (var i:Number = 0; i < values.length; i += 2) {
        line += "\t" + values[i] + "=" + _root.hbValue(values[i + 1]);
    }
    trace(line);
    if (_root.hbConnected === true) _root.hbSocket.send(line);
};
_root.hbAppend = function(target:Array, source:Array):Void {
    for (var i:Number = 0; i < source.length; i++) target.push(source[i]);
};
_root.hbClip = function(mc:MovieClip, prefix:String, space:MovieClip):Array {
    var values:Array = [prefix + "Exists", typeof(mc.getRect) == "function"];
    if (typeof(mc.getRect) != "function") return values;
    var matrix:Object = mc.transform.matrix;
    var bounds:Object = mc.getRect(space);
    _root.hbAppend(values, [prefix + "Id", mc.__hbId, prefix + "Target", mc._target,
        prefix + "Frame", mc._currentframe, prefix + "Rotation", mc._rotation,
        prefix + "RotationReciprocal", 1 / mc._rotation,
        prefix + "XScale", mc._xscale, prefix + "YScale", mc._yscale,
        prefix + "A", matrix.a, prefix + "B", matrix.b, prefix + "C", matrix.c,
        prefix + "D", matrix.d, prefix + "Tx", matrix.tx, prefix + "Ty", matrix.ty,
        prefix + "BReciprocal", 1 / matrix.b, prefix + "CReciprocal", 1 / matrix.c,
        prefix + "XMin", bounds.xMin, prefix + "XMax", bounds.xMax,
        prefix + "YMin", bounds.yMin, prefix + "YMax", bounds.yMax]);
    return values;
};
_root.hbNear = function(a:Number, b:Number):Boolean {
    return !isNaN(a) && !isNaN(b) && isFinite(a) && isFinite(b) && Math.abs(a - b) < 0.06;
};
_root.hbAssert = function(name:String, caseId:String, passed:Boolean, detail:String):Void {
    _root.hbAssertions++;
    if (!passed) _root.hbFailures++;
    _root.hbLog("assert", ["test", name, "case", caseId, "status", passed ? "PASS" : "FAIL", "detail", detail]);
};
_root.hbSnapshot = function(unit:MovieClip, phase:String):Void {
    if (!_root.hbActive || unit.hbCase == undefined) return;
    var data:Array = ["experiment", "E02", "case", unit.hbCase, "variant", unit.hbVariant,
        "direction", unit._xscale, "unitX", unit._x, "unitY", unit._y, "state", _root.hbStates[_root.hbState],
        "unitFrame", unit._currentframe, "unitId", unit.__hbId, "phase", phase,
        "cacheLeft", unit.aabbCollider.left, "cacheRight", unit.aabbCollider.right,
        "cacheTop", unit.aabbCollider.top, "cacheBottom", unit.aabbCollider.bottom];
    _root.hbAppend(data, _root.hbClip(unit.man, "man", _root.gameworld));
    _root.hbAppend(data, _root.hbClip(unit.area, "area", _root.gameworld));
    _root.hbLog("sample", data);
};
_root.hbClipSample = function(unit:MovieClip, phase:String):Void {
    _root.hbSnapshot(unit, phase);
};
_root.hbTimeline = function(unit:MovieClip):Void {
    _root.hbSnapshot(unit, "unit-frame-script");
};
_root.hbE01Sample = function(mc:MovieClip, caseId:String, path:String, a:Number, d:Number):Void {
    var values:Array = ["experiment", "E01", "case", caseId, "phase", "after-placement",
        "path", path, "expectedA", a, "expectedD", d];
    _root.hbAppend(values, _root.hbClip(mc, "man", _root));
    _root.hbLog("sample", values);
    var matrix:Object = mc.transform.matrix;
    _root.hbAssert("matrix-diagonal", caseId,
        _root.hbNear(matrix.a, a) && _root.hbNear(matrix.d, d)
            && _root.hbNear(matrix.b, 0) && _root.hbNear(matrix.c, 0),
        "Getter rotation and scale signs are observations, not asserted decomposition rules.");
};
_root.hbRunE01 = function():Void {
    var signs:Array = [[1, 1], [-1, 1], [1, -1], [-1, -1]];
    for (var i:Number = 0; i < signs.length; i++) {
        _root.hbE01Sample(_root["e01_" + i], "timeline-" + i, "timeline", signs[i][0], signs[i][1]);
        var byProperties:MovieClip = _root.attachMovie("Man", "properties" + i, 200 + i);
        byProperties._xscale = signs[i][0] * 100;
        byProperties._yscale = signs[i][1] * 100;
        _root.hbE01Sample(byProperties, "properties-" + i, "scale-properties", signs[i][0], signs[i][1]);
        var byMatrix:MovieClip = _root.attachMovie("Man", "matrix" + i, 220 + i);
        byMatrix.transform.matrix = new flash.geom.Matrix(signs[i][0], 0, 0, signs[i][1], 0, 0);
        _root.hbE01Sample(byMatrix, "matrix-" + i, "transform.matrix", signs[i][0], signs[i][1]);
    }
    var angles:Array = [180, -180, -0];
    for (var j:Number = 0; j < angles.length; j++) {
        var byAngle:MovieClip = _root.attachMovie("Man", "angle" + j, 240 + j);
        byAngle._rotation = angles[j];
        _root.hbE01Sample(byAngle, "rotation-" + j, "rotation-property", j == 2 ? 1 : -1, j == 2 ? 1 : -1);
    }
    var nonuniform:MovieClip = _root.attachMovie("Man", "nonuniform", 260);
    nonuniform.transform.matrix = new flash.geom.Matrix(-2, 0, 0, 0.5, 0, 0);
    _root.hbE01Sample(nonuniform, "matrix-nonuniform", "transform.matrix", -2, 0.5);
};
_root.hbBegin = function():Void {
    _root.hbLog("start", ["suite", "CFN-514-E01-E02", "playerVersion", System.capabilities.version,
        "isDebugger", System.capabilities.isDebugger, "movieUrl", _root._url,
        "status", "OBSERVING", "productionGameplay", false]);
    _root.hbRunE01();
    _root.createEmptyMovieClip("gameworld", 400);
    for (var i:Number = 0; i < _root.hbVariants.length; i++) {
        for (var facing:Number = 0; facing < 2; facing++) {
            var name:String = _root.hbVariants[i] + "-" + facing;
            var unit:MovieClip = _root.gameworld.attachMovie("Unit_" + _root.hbVariants[i], name, i * 2 + facing + 1);
            unit.__hbId = _root.hbNewId();
            unit.hbCase = name;
            unit.hbVariant = _root.hbVariants[i];
            unit._x = 150 + i * 220;
            unit._y = 230 + facing * 220;
            unit._xscale = facing == 0 ? 100 : -100;
            unit.aabbCollider = new org.flashNight.arki.bullet.BulletComponent.Collider.AABBCollider(0, 0, 0, 0);
            _root.hbUnits.push(name);
        }
    }
    _root.hbActive = true;
    _root.onEnterFrame = function():Void {
        _root.hbTick++;
        for (var index:Number = 0; index < _root.hbUnits.length; index++) {
            var current:MovieClip = _root.gameworld[_root.hbUnits[index]];
            _root.hbSnapshot(current, "root-before-cache");
            current.aabbCollider.updateFromUnitArea(current);
            _root.hbSnapshot(current, "root-after-cache");
            var bounds:Object = current.area.getRect(_root.gameworld);
            var cache:Object = current.aabbCollider;
            if (_root.hbState != 5) {
                _root.hbAssert("production-cache-exact", current.hbCase,
                    _root.hbNear(cache.left, bounds.xMin) && _root.hbNear(cache.right, bounds.xMax)
                    && _root.hbNear(cache.top, bounds.yMin) && _root.hbNear(cache.bottom, bounds.yMax),
                    "Same-call comparison only; production scheduling is E03.");
            }
        }
        _root.hbStatus.text = "CFN-514 / " + System.capabilities.version + "\nRun: " + _root.hbRun
            + "\nState: " + _root.hbStates[_root.hbState] + " / tick " + _root.hbTick
            + "\nAssertions: " + _root.hbAssertions + " / failures: " + _root.hbFailures
            + "\nNative observations are sent only to the localhost collector. E03 remains required.";
        if (_root.hbTick % 4 == 0) {
            if (_root.hbState == _root.hbStates.length - 1) {
                _root.hbActive = false;
                delete _root.onEnterFrame;
                _root.hbLog("complete", ["assertions", _root.hbAssertions, "failures", _root.hbFailures,
                    "status", _root.hbFailures == 0 ? "PASS" : "FAIL", "gameplayStatus", "NOT_RUN"]);
            } else {
                _root.hbState++;
                _root.hbLog("transition", ["to", _root.hbStates[_root.hbState]]);
                for (var child:Number = 0; child < _root.hbUnits.length; child++) {
                    _root.gameworld[_root.hbUnits[child]].gotoAndStop(_root.hbStates[_root.hbState]);
                }
            }
        }
    };
};

_root.hbSocket = new XMLSocket();
_root.hbSocket.onConnect = function(connected:Boolean):Void {
    _root.hbConnected = connected;
    if (connected) _root.hbBegin();
    else _root.hbStatus.text = "INCONCLUSIVE: localhost collector unavailable. No experiment was started. Run " + _root.hbRun;
};
_root.hbSocket.onData = function(data:String):Void {
    if (data == "CFN514-ACK:" + _root.hbRun) _root.hbSocket.close();
};
System.security.loadPolicyFile("xmlsocket://127.0.0.1:" + _root.hbPort);
_root.hbSocket.connect("127.0.0.1", _root.hbPort);
