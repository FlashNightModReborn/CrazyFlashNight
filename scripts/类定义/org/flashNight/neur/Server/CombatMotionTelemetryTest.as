import org.flashNight.neur.Server.CombatMotionTelemetry;

class org.flashNight.neur.Server.CombatMotionTelemetryTest {
    private static var _passed:Number = 0;
    private static var _failed:Number = 0;

    private static function check(value:Boolean, label:String):Void {
        if (value) {
            _passed++;
        } else {
            _failed++;
            trace("FAIL CombatMotionTelemetry " + label);
        }
    }

    private static function recordSample(kind:String, action:MovieClip, unit:MovieClip, target:MovieClip, note:String):Void {
        CombatMotionTelemetry.record(kind, action, unit, target, "moved", "", 1.234, -2, 3, NaN,
            0, 0, NaN, 2, "follow", note);
    }

    private static function hasAllowedFields(row:Object):Boolean {
        var allowed:String = "|seq|kind|systemFrame|gameFrame|inputFrameSeq|keyboardEpoch|actor|actorUID"
            + "|action|actionUID|owner|phase|globalTarget|localTarget|targetUID|eDown|shiftDown|tracking"
            + "|result|reason|startX|startZ|endX|endZ|hitCount|candIndex|candLen|candScanned|hp|targetHp|note|target|controlled|skill|damage|beforeHp|priorUID|nearestUID|highestUID|";
        for (var field:String in row) {
            if (row.hasOwnProperty(field)
                && (allowed.indexOf("|" + field + "|") < 0 || String(row[field]).length > 160)) return false;
        }
        return true;
    }

    public static function runAllTests():Void {
        _passed = 0;
        _failed = 0;
        recordSample("disabled", undefined, undefined, undefined, "");
        var idle:Object = CombatMotionTelemetry.inspectForTest();
        check(idle.enabled === false && idle.seq === 0 && idle.queued === 0 && idle.dropped === 0
            && idle.events === null, "disabled recording leaves the queue unallocated");

        var token:String = "0123456789aBcDeF0123456789AbCdEf";
        var rejected:Array = [undefined, '{"enabled":false}', '{"enabled":true}', '{"enabled":true,"token":""}',
            '{"enabled":true,"token":"abcdef"}', '{"enabled":true,"token":"' + token.substr(0, 31) + 'g"}',
            '{"enabled":false,"token":"' + token + '"}', '{"enabled":true,"token":"' + token + '"'];
        for (var i:Number = 0; i < rejected.length; i++) {
            CombatMotionTelemetry.configureForTest(rejected[i]);
            recordSample("disabled", undefined, undefined, undefined, "");
            var closed:Object = CombatMotionTelemetry.inspectForTest();
            check(closed.enabled === false && closed.events === null && closed.seq === 0,
                "invalid or disabled config leaves telemetry off " + i);
        }
        CombatMotionTelemetry.configureForTest('{"token": "' + token + '", "enabled": true}');
        var active:Object = CombatMotionTelemetry.inspectForTest();
        check(active.enabled === true && active.events != null && active.events.length === 0,
            "valid Host config enables telemetry and allocates the queue");
        var fixture:MovieClip = _root.createEmptyMovieClip("__combatMotionTelemetryTest", _root.getNextHighestDepth());
        var unit:MovieClip = fixture.createEmptyMovieClip("actor", 1);
        var action:MovieClip = fixture.createEmptyMovieClip("action", 2);
        var target:MovieClip = fixture.createEmptyMovieClip("target", 3);
        unit.攻击目标 = "target";
        unit.hp = 500;
        action.motionTargetName = "target";
        action.是否追踪 = false;
        target.hp = 300;

        var longNote:String = "";
        for (var index:Number = 0; index < 200; index++) longNote += "x";
        recordSample(" \t ", action, unit, target, longNote);
        var unsignedRow:Object = CombatMotionTelemetry.inspectForTest().events[0];
        check(unsignedRow.kind === "unknown" && unsignedRow.note === longNote.substr(0, 160),
            "blank kind gets a value and long note is capped");
        check(!unsignedRow.hasOwnProperty("actorUID") && !unsignedRow.hasOwnProperty("actionUID")
            && !unsignedRow.hasOwnProperty("targetUID")
            && !unit.hasOwnProperty("__dictUID") && !action.hasOwnProperty("__dictUID")
            && !target.hasOwnProperty("__dictUID"), "unsigned clips remain unsigned");
        check(unsignedRow.startX === 1.23 && !unsignedRow.hasOwnProperty("endZ")
            && !unsignedRow.hasOwnProperty("candLen") && !unsignedRow.hasOwnProperty("reason"),
            "coordinates are rounded and blank or non-finite samples are omitted");

        unit.__dictUID = 101;
        action.__dictUID = 102;
        action.motionAction = 103;
        action.追踪编号 = 104;
        target.__dictUID = 105;
        recordSample(" signed ", action, unit, target, "");
        var pair:Object = CombatMotionTelemetry.inspectForTest();
        var signedRow:Object = pair.events[1];
        check(pair.seq === 2 && unsignedRow.seq === "1" && signedRow.seq === "2",
            "sequence increases as positive integer strings");
        check(hasAllowedFields(unsignedRow) && hasAllowedFields(signedRow), "only Host fields are queued");
        check(signedRow.kind === "signed" && signedRow.actorUID === 101 && signedRow.actionUID === 102
            && signedRow.owner === 103 && signedRow.targetUID === 105, "assigned UIDs are sampled");
        check(unit.__dictUID === 101 && action.__dictUID === 102 && target.__dictUID === 105,
            "assigned UIDs are unchanged");
        check(signedRow.globalTarget === "target" && signedRow.localTarget === "target"
            && signedRow.tracking === "false" && signedRow.hp === 500 && signedRow.targetHp === 300
            && unit.攻击目标 === "target" && action.是否追踪 === false && unit.hp === 500 && target.hp === 300,
            "tracking, target and HP are read-only");

        target.removeMovieClip();
        var replacement:MovieClip = fixture.createEmptyMovieClip("target", 3);
        replacement.hp = 250;
        recordSample("replacement", action, unit, replacement, "");
        recordSample("fallback", action, unit, undefined, "");
        var rows:Array = CombatMotionTelemetry.inspectForTest().events;
        check(!rows[2].hasOwnProperty("targetUID") && rows[2].targetHp === 250
            && replacement.__dictUID === undefined, "unsigned replacement does not borrow the old lock UID");
        check(rows[3].targetUID === 104 && !rows[3].hasOwnProperty("targetHp"),
            "missing target can report the saved lock UID");
        pair.events.pop();
        check(CombatMotionTelemetry.inspectForTest().queued === 4, "inspection copies the queue");

        for (var sample:Number = 4; sample < 66; sample++) {
            recordSample("scan", undefined, undefined, undefined, "");
        }
        var full:Object = CombatMotionTelemetry.inspectForTest();
        check(full.seq === 66 && full.queued === 64 && full.dropped === 2
            && full.events[0].seq === "3" && full.events[63].seq === "66",
            "queue retains the newest 64 events and counts evictions");

        var oldWorld:MovieClip = _root.gameworld;
        var oldControlled:String = _root.控制目标;
        _root.gameworld = fixture; fixture.__dictUID = 300;
        _root.控制目标 = unit._name;
        var man:MovieClip = unit.createEmptyMovieClip("man",1);
        man.__dictUID = man.motionAction = 401; man.motionWorld = fixture.__dictUID;
        CombatMotionTelemetry.enableForTest(true);
        CombatMotionTelemetry.phaseStarted(man,"追踪五连","p1");
        var shot:Object = man.motionEvidence;
        CombatMotionTelemetry.phaseStarted(man,"追踪五连","p2");
        CombatMotionTelemetry.settlement(shot,unit,replacement,true,false,400);
        CombatMotionTelemetry.settlement(shot,unit,replacement,false,false,250);
        CombatMotionTelemetry.settlement(shot,unit,replacement,false,true,250);
        rows = CombatMotionTelemetry.inspectForTest().events;
        check(rows[0].skill == "追踪五连" && rows[0].phase == "p1" && rows[0].actionUID === 401
              && rows[0].result == "HIT" && rows[0].hitCount == 1 && rows[0].damage == 150,
              "late hit keeps its firing phase and measured HP delta");
        check(rows[1].result == "MISS" && rows[1].hitCount === 0 && rows[2].result == "GEOMETRY_ONLY",
              "settled miss and geometry-only contact are distinct");
        CombatMotionTelemetry.actionFinished(man);
        check(CombatMotionTelemetry.inspectForTest().events[3].result == "COMPLETED", "authored end closes the action");
        CombatMotionTelemetry.phaseStarted(man,"兽王崩拳","p1");
        man.removeMovieClip();
        man = unit.createEmptyMovieClip("man",1); man.__dictUID = man.motionAction = 402; man.motionWorld = 300;
        CombatMotionTelemetry.phaseStarted(man,"兽王崩拳","p1");
        rows = CombatMotionTelemetry.inspectForTest().events;
        check(rows[4].result == "INTERRUPTED" && rows[4].actionUID === 401 && rows[4].skill == "兽王崩拳"
              && rows[4].controlled == "true", "replacement cannot inherit prior action completion");
        _root.gameworld = oldWorld; _root.控制目标 = oldControlled;
        fixture.removeMovieClip();
        CombatMotionTelemetry.configureForTest('{"enabled":true}');
        var disabled:Object = CombatMotionTelemetry.inspectForTest();
        check(disabled.enabled === false && disabled.events === null,
            "missing token also disables previously enabled telemetry");
        CombatMotionTelemetry.enableForTest(false);
        var reset:Object = CombatMotionTelemetry.inspectForTest();
        check(reset.enabled === false && reset.seq === 0 && reset.queued === 0 && reset.dropped === 0
            && reset.events === null, "test reset clears the queue");
        trace("CombatMotionTelemetryTest Tests Passed: " + _passed);
        trace("CombatMotionTelemetryTest Tests Failed: " + _failed);
    }
}
