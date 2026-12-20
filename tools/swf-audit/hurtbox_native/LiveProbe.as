// Explicit E03 observer for an authorized isolated native test entry only.
// Include in that entry; call sample at the real phase being inspected.
// No onEnterFrame, timer, updateFromUnitArea call, damage or gameplay mutation.
_root.cfn514Live = {};
_root.cfn514Live.active = false;
_root.cfn514Live.tokens = [];
_root.cfn514Live.nextIdentity = 0;
_root.cfn514Live.sequence = 0;
_root.cfn514Live.samples = 0;
_root.cfn514Live.maxSamples = 1800;
_root.cfn514Live.encode = function(value):String {
    return String(value).split("%").join("%25").split("\t").join("%09")
        .split("\r").join("%0D").split("\n").join("%0A").split("=").join("%3D");
};
_root.cfn514Live.emit = function(kind:String, fields:Array):Void {
    var probe:Object = _root.cfn514Live;
    probe.sequence++;
    var line:String = "CFN514\trun=" + probe.runId + "\tseq=" + probe.sequence + "\tkind=" + kind
        + "\ttick=" + _root.帧计时器.当前帧数;
    for (var i:Number = 0; i < fields.length; i += 2) line += "\t" + fields[i] + "=" + probe.encode(fields[i + 1]);
    trace(line);
    if (typeof(probe.sink) == "function") probe.sink(line);
};
_root.cfn514Live.identity = function(mc:Object):Number {
    if (mc == undefined || (typeof(mc) != "object" && typeof(mc) != "movieclip")) return 0;
    var probe:Object = _root.cfn514Live;
    if (mc.__cfn514Token.runId != probe.runId) {
        probe.nextIdentity++;
        mc.__cfn514Token = {runId: probe.runId, id: probe.nextIdentity};
        probe.tokens.push({clip: mc, token: mc.__cfn514Token});
    }
    // Capture a scalar now; never compare MovieClip references after replacement.
    return mc.__cfn514Token.id;
};
_root.cfn514Live.clip = function(fields:Array, mc:MovieClip, prefix:String):Void {
    var probe:Object = _root.cfn514Live;
    fields.push(prefix + "Id", probe.identity(mc), prefix + "Present", typeof(mc.getRect) == "function");
    if (typeof(mc.getRect) != "function") return;
    var matrix:Object = mc.transform.matrix;
    var rect:Object = mc.getRect(_root.gameworld);
    fields.push(prefix + "Target", mc._target, prefix + "Frame", mc._currentframe,
        prefix + "Rotation", mc._rotation, prefix + "XScale", mc._xscale, prefix + "YScale", mc._yscale,
        prefix + "A", matrix.a, prefix + "B", matrix.b, prefix + "C", matrix.c, prefix + "D", matrix.d,
        prefix + "Tx", matrix.tx, prefix + "Ty", matrix.ty,
        prefix + "XMin", rect.xMin, prefix + "XMax", rect.xMax, prefix + "YMin", rect.yMin, prefix + "YMax", rect.yMax);
};
_root.cfn514Live.start = function(runId:String, variant:String, caseId:String, sourceCommit:String, sink:Function):Void {
    var probe:Object = _root.cfn514Live;
    if (probe.active || (variant != "baseline" && variant != "candidate")) return;
    probe.runId = runId;
    probe.variant = variant;
    probe.caseId = caseId;
    probe.sourceCommit = sourceCommit;
    probe.sink = sink;
    probe.sequence = 0;
    probe.samples = 0;
    probe.active = true;
    probe.emit("live-start", ["case", caseId, "variant", variant, "sourceCommit", sourceCommit,
        "playerVersion", System.capabilities.version, "movieUrl", _root._url,
        "identityScope", "run-local-ordinary-object-token", "maxSamples", probe.maxSamples]);
};
_root.cfn514Live.sample = function(unit:MovieClip, phase:String, observation:Object):Void {
    var probe:Object = _root.cfn514Live;
    if (!probe.active) return;
    if (probe.samples >= probe.maxSamples) { probe.finish("INCONCLUSIVE", "sample-budget-exhausted"); return; }
    probe.samples++;
    var fields:Array = ["case", probe.caseId, "variant", probe.variant, "phase", phase,
        "worldId", probe.identity(_root.gameworld), "unitId", probe.identity(unit),
        "unitTarget", unit._target, "unitFrame", unit._currentframe, "state", unit.状态,
        "unitType", unit.兵种, "unitName", unit.名字, "unitHeight", unit.身高, "unitLevel", unit.等级,
        "unitXScale", unit._xscale, "unitYScale", unit._yscale, "unitRotation", unit._rotation,
        "direction", unit.方向, "unitX", unit._x, "unitY", unit._y, "unitZ", unit.Z轴坐标,
        "hp", unit.hp, "rigid", unit.刚体, "rage", unit.狂暴模式,
        "magicDamageType", unit.魔法伤害属性, "invincible", unit.无敌,
        "cacheLeft", unit.aabbCollider.left, "cacheRight", unit.aabbCollider.right,
        "cacheTop", unit.aabbCollider.top, "cacheBottom", unit.aabbCollider.bottom,
        "attackKind", observation.attackKind, "projectileId", observation.projectileId,
        "projectileName", observation.projectileName,
        "sourceZ", observation.sourceZ, "muzzleWorldY", observation.muzzleWorldY,
        "movedThisFrame", observation.movedThisFrame, "refreshOwner", observation.refreshOwner,
        "refreshObserved", observation.refreshObserved,
        "observedHit", observation.observedHit, "hpBefore", observation.hpBefore,
        "hpAfter", observation.hpAfter, "observedDamage", observation.observedDamage,
        "immunityReason", observation.immunityReason, "dodgeState", observation.dodgeState,
        "damageDodgeStatus", observation.damageDodgeStatus, "damageResultNull", observation.damageResultNull,
        "bulletZ", observation.bulletZ, "bulletY", observation.bulletY, "shooterId", observation.shooterId,
        "cacheIndex", observation.cacheIndex, "cacheLength", observation.cacheLength,
        "cachedLeftKey", observation.cachedLeftKey, "cachedRightPrefixKey", observation.cachedRightPrefixKey];
    fields.push("moveName", unit.近战招式, "damageType", unit.伤害类型, "hostile", unit.是否为敌人);
    if (phase == "projectile-scan" || phase.indexOf("reject-") == 0) {
        fields.push("bulletLeft", observation.bulletLeft, "bulletRight", observation.bulletRight,
            "bulletTop", observation.bulletTop, "bulletBottom", observation.bulletBottom,
            "zDiff", observation.zDiff, "zLimit", observation.zLimit, "scanL", observation.scanL,
            "scanR", observation.scanR, "scanIndex", observation.scanIndex);
    }
    probe.clip(fields, unit.man, "man");
    probe.clip(fields, unit.area, "area");
    probe.emit("live-sample", fields);
};
_root.cfn514Live.finish = function(status:String, reason:String):Void {
    var probe:Object = _root.cfn514Live;
    if (!probe.active) return;
    if (status != "PASS" && status != "FAIL" && status != "SKIPPED") status = "INCONCLUSIVE";
    probe.emit("live-complete", ["case", probe.caseId, "variant", probe.variant, "status", status,
        "samples", probe.samples, "reason", reason]);
    probe.active = false;
    for (var i:Number = 0; i < probe.tokens.length; i++) {
        var item:Object = probe.tokens[i];
        // Same-path MovieClip rebinding must not delete a replacement's token.
        if (item.clip.__cfn514Token === item.token) delete item.clip.__cfn514Token;
    }
    probe.tokens = [];
    probe.sink = undefined;
};
