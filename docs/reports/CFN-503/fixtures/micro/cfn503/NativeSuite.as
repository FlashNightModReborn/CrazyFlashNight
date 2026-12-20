// Isolated CFN-503 measurements. No production imports, save, socket or patch.
import flash.display.*;

class cfn503.NativeSuite {
    private static var rt:Object;

    public static function run(identity:Object):Void {
        var calibration:MovieClip = _root.attachMovie("CFN503Timeline", "__cfn503Calibration", 2);
        var calibratedDepth:Number = calibration.man.getDepth();
        calibration.man.__cfn503Calibration = true;
        rt = {identity:identity, sequence:0, frame:0, tokenSerial:0,
              phase:"script", calibratedDepth:calibratedDepth, contexts:[], closed:false, constructContext:null};
        _root.__cfn503Probe = rt;
        rt.onConstruct = function(mc:MovieClip):Object {
            return cfn503.NativeSuite.construct(mc);
        };
        rt.onCallback = function(mc:MovieClip, channel:String):Void {
            cfn503.NativeSuite.callback(mc, channel);
        };
        rt.driveLoad = function(ctx:Object):Void {
            cfn503.NativeSuite.drive(ctx, "load");
        };
        Object.registerClass("CFN503Leaf", cfn503.Probe);
        Object.registerClass("CFN503PhaseDriver", cfn503.PhaseDriver);
        emit(null, "suite_begin", {version:System.capabilities.version, player:System.capabilities.version,
             os:System.capabilities.os, playerType:System.capabilities.playerType,
             calibrated_static_depth:calibratedDepth, profile:identity.micro_profile,
             claim:"isolated_measurements_only", timeout_frames:30});
        var definitions:Array = cfn503.Cases.get();
        var index:Number;
        for (index = 0; index < definitions.length; index++) {
            if (identity.micro_profile == "smoke" && definitions[index].profile != "smoke") {
                continue;
            }
            var ctx:Object = prepare(definitions[index], index);
            rt.contexts.push(ctx);
            schedule(ctx, index);
        }
        rt.constructContext = null;
        var clock:MovieClip = _root.createEmptyMovieClip("__cfn503Clock", 1000000);
        clock.onEnterFrame = function():Void {
            _root.__cfn503Probe.frame++;
            _root.__cfn503Probe.phase = "enterFrame_clock";
        };
        var monitor:MovieClip = _root.createEmptyMovieClip("__cfn503Monitor", 1);
        monitor.onEnterFrame = function():Void {
            cfn503.NativeSuite.monitor();
        };
        rt.clock = clock;
        rt.monitor = monitor;
        rt.phase = "after_script";
    }

    private static function prepare(definition:Object, index:Number):Object {
        var ctx:Object = {definition:definition, valid:true, fired:false,
            ended:false, unload_count:0, load_count:0, ide_unload_count:0, parent_unload_count:0,
            issues:[], timer_id:null, actor:null, observer:null,
            currentOwner:null, oldToken:null, newRef:null};
        ctx.unit = _root.createEmptyMovieClip("__cfn503Case" + index, 1000 + index);
        ctx.unit.__cfn503Context = ctx;
        rt.constructContext = ctx;
        emit(ctx, "case_begin", {control_role:definition.control_role,
             requested_phase:definition.requested_phase, operation:definition.operation});
        var initialStatic:Boolean = definition.initial_static;
        if (definition.variant == "stable_host") {
            ctx.holder = ctx.unit.createEmptyMovieClip("man", 0);
            ctx.holder.__cfn503Context = ctx;
            ctx.action = ctx.holder.attachMovie(initialStatic ? "CFN503Timeline" : "CFN503Leaf", "pose", 0);
            ctx.oldRef = initialStatic ? ctx.action.man : ctx.action;
            ctx.stableOuter = ctx.holder;
        } else {
            ctx.holder = ctx.unit.attachMovie(initialStatic ? "CFN503Timeline" : "CFN503BlankFirst", "unit", 10);
            if (initialStatic) {
                ctx.oldRef = ctx.holder.man;
            } else {
                ctx.oldRef = ctx.holder.attachMovie("CFN503Leaf", "man", 0);
                paint(ctx.oldRef, 0x30B040, 0);
            }
        }
        ctx.holder.__cfn503Context = ctx;
        if (typeof(ctx.action) == "movieclip") { ctx.action.__cfn503Context = ctx; }
        ctx.oldToken = ctx.oldRef.__cfn503Token;
        ctx.currentOwner = ctx.oldToken;
        ctx.staticDepth = initialStatic ? ctx.oldRef.getDepth() : rt.calibratedDepth;
        check(ctx, "holder_created", typeof(ctx.holder) == "movieclip");
        check(ctx, "token_captured", typeof(ctx.oldToken) == "object" && ctx.oldToken.id > 0);
        if (initialStatic) {
            check(ctx, "placement_has_negative_depth", ctx.staticDepth < 0);
        }
        if (definition.operation == "remove_instance") {
            var capturedToken:Object = ctx.oldToken;
            ctx.oldRef.onUnload = function():Void {
                ctx.unload_count++;
                cfn503.NativeSuite.emit(ctx, "instance_unload", {
                    captured_token:capturedToken.id,
                    this_token:this.__cfn503Token.id,
                    current_owner:ctx.currentOwner.id,
                    may_write_current_owner:ctx.currentOwner === capturedToken});
            };
        }
        if (definition.operation == "remove_parent") {
            ctx.holder.onUnload = function():Void {
                ctx.parent_unload_count++;
                cfn503.NativeSuite.emit(ctx, "parent_instance_unload", {
                    captured_old_token:ctx.oldToken.id,
                    current_owner:ctx.currentOwner.id,
                    parent_path:String(this), callback_count:ctx.parent_unload_count});
            };
        }
        if (definition.variant == "callback_disabled") {
            ctx.oldRef.onUnload = null;
        }
        ctx.savedCallback = function(stage:String):Void {
            var allowed:Boolean = ctx.currentOwner === ctx.oldToken;
            cfn503.NativeSuite.emit(ctx, "captured_callback", {
                stage:stage, captured_token:ctx.oldToken.id,
                current_owner:ctx.currentOwner.id, may_write_current_owner:allowed,
                old_ref_current_token:ctx.oldRef.__cfn503Token.id,
                performs_mutation:false});
        };
        snapshot(ctx, "before");
        return ctx;
    }

    private static function schedule(ctx:Object, index:Number):Void {
        var phase:String = ctx.definition.requested_phase;
        if (phase == "script") {
            drive(ctx, "script");
            return;
        }
        if (phase == "load") {
            rt.constructContext = ctx;
            ctx.actor = _root.attachMovie("CFN503PhaseDriver", "__cfn503Load" + index,
                700000 + index, {__driveContext:ctx});
            return;
        }
        if (phase == "enterFrame") {
            ctx.actor = _root.createEmptyMovieClip("__cfn503Actor" + index, 600000 + index);
            ctx.actor.onEnterFrame = function():Void {
                delete this.onEnterFrame;
                cfn503.NativeSuite.drive(ctx, "enterFrame_handler_A");
            };
            ctx.observer = _root.createEmptyMovieClip("__cfn503Observer" + index, 500000 + index);
            ctx.observer.onEnterFrame = function():Void {
                delete this.onEnterFrame;
                cfn503.NativeSuite.emit(ctx, "between_handlers", {
                    actor_already_fired:ctx.fired,
                    unload_count:ctx.unload_count,
                    ide_unload_count:ctx.ide_unload_count,
                    load_count:ctx.load_count});
                cfn503.NativeSuite.snapshot(ctx, "between_handlers_snapshot");
            };
            return;
        }
        var interval:Number = phase == "setInterval0" ? 0 : 33;
        ctx.timer_id = setInterval(function():Void {
            clearInterval(ctx.timer_id);
            ctx.timer_id = null;
            cfn503.NativeSuite.drive(ctx, phase);
        }, interval);
    }

    public static function drive(ctx:Object, phase:String):Void {
        if (ctx == null || ctx.fired || rt.closed) { return; }
        ctx.fired = true;
        ctx.startedFrame = rt.frame;
        ctx.startedAtMs = getTimer();
        rt.phase = phase;
        rt.constructContext = ctx;
        emit(ctx, "stimulus", {operation:ctx.definition.operation,
            trigger_phase:phase, old_token:ctx.oldToken.id});
        if (ctx.definition.experiment == "E01") {
            coexist(ctx);
        } else if (ctx.definition.experiment == "E02") {
            rebuild(ctx);
        } else if (ctx.definition.experiment == "E03") {
            transition(ctx);
        } else {
            unload(ctx);
        }
        snapshot(ctx, "after");
        if (ctx.definition.experiment == "E02") { ctx.savedCallback("same_stack"); }
        rt.constructContext = null;
        rt.phase = "after_" + phase;
    }

    private static function coexist(ctx:Object):Void {
        var variant:String = ctx.definition.variant;
        if (variant == "rename_static") {
            ctx.oldRef._name = "__retiredMan" + ctx.oldToken.id;
        } else if (variant == "swap_static_depth") {
            ctx.oldRef.swapDepths(7);
        }
        snapshot(ctx, "before_goto");
        if (ctx.definition.operation == "pending_attach") {
            ctx.holder.gotoAndStop(2);
            snapshot(ctx, "after_goto_before_attach");
        }
        ctx.newRef = ctx.holder.attachMovie("CFN503Leaf",
            variant == "different_name" ? "dynamicMan" : "man", 0);
        paint(ctx.newRef, 0x30B040, 80);
        ctx.currentOwner = ctx.newRef.__cfn503Token;
        check(ctx, "dynamic_created", typeof(ctx.newRef) == "movieclip");
    }

    private static function rebuild(ctx:Object):Void {
        var variant:String = ctx.definition.variant;
        if (variant == "rename_old") {
            ctx.oldRef._name = "__retiredMan" + ctx.oldToken.id;
        }
        ctx.currentOwner = null;
        emit(ctx, "retire_logical", {retired_token:ctx.oldToken.id, authority:null});
        ctx.oldRef.removeMovieClip();
        emit(ctx, "remove_requested", {target_token:ctx.oldToken.id,
            physical_removal_confirmed:false});
        var name:String = variant == "different_name" ? "newMan" : "man";
        var depth:Number = variant == "replacement_depth_one" ? 1 : 0;
        ctx.newRef = ctx.holder.attachMovie("CFN503Leaf", name, depth);
        paint(ctx.newRef, 0x30B040, 80);
        ctx.currentOwner = ctx.newRef.__cfn503Token;
        snapshot(ctx, "after_rebuild_before_late_callback");
        if (variant == "unguarded_old_ref") {
            emit(ctx, "destructive_negative_control", {
                target:"saved_movieclip_reference", captured_token:ctx.oldToken.id,
                reference_current_token:ctx.oldRef.__cfn503Token.id});
            ctx.oldRef.removeMovieClip();
        } else if (variant == "verified_slot" || variant == "foreign_slot") {
            var expected:Object = variant == "verified_slot" ? ctx.currentOwner : ctx.oldToken;
            var atSlot:MovieClip = ctx.holder.getInstanceAtDepth(depth);
            var matched:Boolean = atSlot.__cfn503Token === expected;
            emit(ctx, "slot_guard", {expected_token:expected.id,
                slot_token:atSlot.__cfn503Token.id, allowed:matched});
            if (matched) {
                ctx.currentOwner = null;
                atSlot._name = "__retiredSlot" + expected.id;
                atSlot.removeMovieClip();
                emit(ctx, "verified_slot_remove_requested", {expected_token:expected.id});
            }
        }
    }

    private static function transition(ctx:Object):Void {
        var operation:String = ctx.definition.operation;
        var variant:String = ctx.definition.variant;
        if (operation == "pose_reuse") {
            ctx.newRef = ctx.oldRef;
            ctx.newRef.gotoAndStop(1);
            emit(ctx, "pose_reuse", {captured_token:ctx.oldToken.id,
                current_token:ctx.newRef.__cfn503Token.id,
                token_same:ctx.oldToken === ctx.newRef.__cfn503Token});
            return;
        }
        var destinationStatic:Boolean = operation == "dynamic_to_static" || operation == "static_to_static";
        if (variant == "stable_host") {
            var outerRef:MovieClip = ctx.stableOuter;
            ctx.action._name = "__retiredPose" + ctx.oldToken.id;
            ctx.action.removeMovieClip();
            ctx.action = outerRef.attachMovie(destinationStatic ? "CFN503Timeline" : "CFN503Leaf", "pose", 0);
            ctx.action.__cfn503Context = ctx;
            ctx.newRef = destinationStatic ? ctx.action.man : ctx.action;
            if (!destinationStatic) { paint(ctx.newRef, 0x30B040, 80); }
            ctx.currentOwner = ctx.newRef.__cfn503Token;
            emit(ctx, "stable_host_scope", {outer_name:outerRef._name,
                outer_depth:outerRef.getDepth(), child_parent:String(ctx.newRef._parent),
                asset_parent_contract_qualified:false});
            return;
        }
        if (variant == "rename") { ctx.oldRef._name = "__retiredMan" + ctx.oldToken.id; }
        if (!ctx.definition.initial_static) {
            ctx.oldRef.removeMovieClip();
            emit(ctx, "remove_requested", {target_token:ctx.oldToken.id,
                physical_removal_confirmed:false});
        }
        if (destinationStatic) {
            ctx.holder.gotoAndStop(3);
            ctx.newRef = ctx.holder.man;
        } else {
            ctx.holder.gotoAndStop(2);
            ctx.newRef = ctx.holder.attachMovie("CFN503Leaf", "man", 0);
            paint(ctx.newRef, 0x30B040, 80);
        }
        ctx.currentOwner = ctx.newRef.__cfn503Token;
    }

    private static function unload(ctx:Object):Void {
        var operation:String = ctx.definition.operation;
        ctx.currentOwner = null;
        emit(ctx, "retire_logical", {retired_token:ctx.oldToken.id, authority:null});
        if (operation == "goto_implicit") {
            ctx.holder.gotoAndStop(2);
        } else if (operation == "remove_parent") {
            ctx.holder.removeMovieClip();
        } else {
            ctx.oldRef.removeMovieClip();
        }
        emit(ctx, "remove_requested", {target_token:ctx.oldToken.id,
            operation:operation, physical_removal_confirmed:false});
        if (operation == "reentry") {
            var middle:MovieClip = ctx.holder.attachMovie("CFN503Leaf", "man", 0);
            var middleToken:Object = middle.__cfn503Token;
            ctx.currentOwner = middleToken;
            middle.removeMovieClip();
            ctx.newRef = ctx.holder.attachMovie("CFN503Leaf", "man", 0);
            paint(ctx.newRef, 0x30B040, 80);
            ctx.currentOwner = ctx.newRef.__cfn503Token;
            emit(ctx, "same_phase_reentry", {first_token:ctx.oldToken.id,
                second_token:middleToken.id, third_token:ctx.currentOwner.id});
        }
    }

    public static function construct(mc:MovieClip):Object {
        var ctx:Object = rt.constructContext;
        if (ctx == null) { ctx = mc._parent.__cfn503Context; }
        if (ctx == null) { ctx = mc._parent._parent.__cfn503Context; }
        mc.__cfn503Context = ctx;
        var token:Object = {id:++rt.tokenSerial};
        mc.__cfn503Token = token;
        paint(mc, 0xC03030, mc._x);
        emit(ctx, "construct", {token:token.id, object:describe(mc)});
        return token;
    }

    public static function callback(mc:MovieClip, channel:String):Void {
        if (rt == null || rt.closed) { return; }
        if (mc.__cfn503Calibration === true) { return; }
        var ctx:Object = mc.__cfn503Context;
        if (ctx == null) {
            emit(null, "orphan_callback_context", {channel:channel, object:describe(mc)});
            return;
        }
        if (channel == "class_unload") { ctx.unload_count++; }
        if (channel == "class_load") { ctx.load_count++; }
        if (channel == "ide_unload") { ctx.ide_unload_count++; }
        emit(ctx, channel, {object:describe(mc), current_owner:ctx.currentOwner.id,
            saved_old_token:ctx.oldToken.id,
            may_write_current_owner:ctx.currentOwner === mc.__cfn503Token,
            instrumentation_phase:rt.phase});
    }

    private static function paint(mc:MovieClip, color:Number, x:Number):Void {
        if (typeof(mc) != "movieclip") { return; }
        mc._x = x;
        mc._y = 0;
        mc.clear();
        mc.beginFill(color, 100);
        mc.moveTo(0, 0); mc.lineTo(32, 0); mc.lineTo(32, 32);
        mc.lineTo(0, 32); mc.lineTo(0, 0); mc.endFill();
    }

    private static function describe(mc:MovieClip):Object {
        if (typeof(mc) != "movieclip") { return {kind:typeof(mc)}; }
        var point:Object = {x:0, y:0};
        mc.localToGlobal(point);
        var bounds:Object = mc.getBounds(mc._parent);
        return {kind:typeof(mc), path:String(mc), name:mc._name,
            parent:String(mc._parent), depth:mc.getDepth(), frame:mc._currentframe,
            x:mc._x, y:mc._y, visible:mc._visible,
            token:mc.__cfn503Token.id, global_x:point.x, global_y:point.y,
            xmin:bounds.xMin, xmax:bounds.xMax, ymin:bounds.yMin, ymax:bounds.yMax};
    }

    public static function snapshot(ctx:Object, eventName:String):Void {
        var parent:MovieClip = ctx.holder;
        var atZero:MovieClip = parent.getInstanceAtDepth(0);
        var atOne:MovieClip = parent.getInstanceAtDepth(1);
        var byName:MovieClip = parent.man;
        // Rendering is deliberately deferred until the observation window ends;
        // no BitmapData.draw in the same-stack name/dispatch experiment.
        var renderSampled:Boolean = eventName == "settled";
        var pixelLeft = null;
        var pixelRight = null;
        if (renderSampled) {
            var image:BitmapData = new BitmapData(128, 48, true, 0);
            image.draw(ctx.unit);
            pixelLeft = image.getPixel32(12, 12);
            pixelRight = image.getPixel32(92, 12);
            image.dispose();
        }
        emit(ctx, eventName, {
            old_ref:describe(ctx.oldRef), new_ref:describe(ctx.newRef),
            by_name:describe(byName), slot_zero:describe(atZero), slot_one:describe(atOne),
            by_dynamic_name:describe(parent.dynamicMan), by_new_name:describe(parent.newMan),
            retired_name:describe(parent["__retiredMan" + ctx.oldToken.id]),
            stable_outer_name:describe(ctx.unit.man),
            old_static_slot:describe(parent.getInstanceAtDepth(ctx.staticDepth)),
            swapped_slot:describe(parent.getInstanceAtDepth(7)),
            physical_holder:describe(ctx.unit.getInstanceAtDepth(ctx.definition.variant == "stable_host" ? 0 : 10)),
            old_ref_equals_new:ctx.oldRef === ctx.newRef,
            name_equals_slot_zero:byName === atZero,
            captured_old_token:ctx.oldToken.id, current_owner:ctx.currentOwner.id,
            old_ref_current_token:ctx.oldRef.__cfn503Token.id,
            independent_tokens_equal:ctx.oldToken === ctx.currentOwner,
            unload_count:ctx.unload_count, ide_unload_count:ctx.ide_unload_count,
            parent_unload_count:ctx.parent_unload_count,
            load_count:ctx.load_count,
            render_sampled:renderSampled, render_left_argb:pixelLeft, render_right_argb:pixelRight,
            render_sample_scope:"two_reserved_rectangles_not_general_body_count",
            requested_phase:ctx.definition.requested_phase});
    }

    public static function monitor():Void {
        if (rt.closed) { return; }
        rt.phase = "enterFrame_monitor_after_handlers";
        var completed:Number = 0;
        var index:Number;
        for (index = 0; index < rt.contexts.length; index++) {
            var ctx:Object = rt.contexts[index];
            if (!ctx.ended && ctx.fired) {
                var elapsed:Number = rt.frame - ctx.startedFrame;
                if (elapsed == 1) {
                    snapshot(ctx, "next_frame");
                    if (ctx.definition.variant == "late_unguarded_old_ref") {
                        emit(ctx, "destructive_negative_control", {
                            stage:"next_frame", captured_token:ctx.oldToken.id,
                            reference_current_token:ctx.oldRef.__cfn503Token.id,
                            target:"saved_movieclip_reference"});
                        ctx.oldRef.removeMovieClip();
                        snapshot(ctx, "after_late_reference_remove");
                    }
                }
                if (elapsed >= 3) {
                    snapshot(ctx, "settled");
                    if (ctx.definition.experiment == "E02") { ctx.savedCallback("after_three_frames"); }
                    finishCase(ctx, "bounded_observation_window_complete");
                }
            }
            if (ctx.ended) { completed++; }
        }
        if (rt.frame >= 30 && completed != rt.contexts.length) {
            for (index = 0; index < rt.contexts.length; index++) {
                var pending:Object = rt.contexts[index];
                if (!pending.ended) {
                    pending.valid = false;
                    pending.issues.push("stimulus_or_observation_timeout");
                    finishCase(pending, "timeout_no_semantic_inference");
                }
            }
            completed = rt.contexts.length;
        }
        if (completed == rt.contexts.length) { complete(); }
    }

    private static function finishCase(ctx:Object, reason:String):Void {
        ctx.ended = true;
        emit(ctx, "case_end", {status:ctx.valid ? "PASS" : "INCONCLUSIVE",
            status_scope:"fixture_stimulus_and_observation_only",
            reason:reason, issues:ctx.issues, stimulus_fired:ctx.fired,
            unload_count:ctx.unload_count, ide_unload_count:ctx.ide_unload_count,
            parent_unload_count:ctx.parent_unload_count,
            no_unload_observed_in_window:ctx.unload_count == 0 && ctx.ide_unload_count == 0,
            callback_permanent_absence_proven:false,
            elapsed_ms:getTimer() - ctx.startedAtMs});
    }

    private static function complete():Void {
        var index:Number;
        var validCount:Number = 0;
        for (index = 0; index < rt.contexts.length; index++) {
            var ctx:Object = rt.contexts[index];
            if (ctx.valid) { validCount++; }
            if (ctx.timer_id != null) { clearInterval(ctx.timer_id); }
            delete ctx.actor.onEnterFrame;
            delete ctx.observer.onEnterFrame;
        }
        delete rt.clock.onEnterFrame;
        delete rt.monitor.onEnterFrame;
        emit(null, "suite_end", {status:validCount == rt.contexts.length ? "PASS" : "INCONCLUSIVE", case_count:rt.contexts.length,
            valid_measurements:validCount, inconclusive:rt.contexts.length - validCount,
            fixture_finished:true, production_qualified:false});
        rt.closed = true;
        if (typeof(_root.cfn503Flush) == "function") { _root.cfn503Flush(); }
        // Owned fixture objects remain inspectable in the test player until it is
        // closed by the existing owned-host protocol. No hidden cleanup success.
    }

    private static function check(ctx:Object, name:String, passed:Boolean):Void {
        if (!passed) {
            ctx.valid = false;
            ctx.issues.push(name);
        }
        emit(ctx, "fixture_check", {check:name, passed:passed});
    }

    public static function emit(ctx:Object, eventName:String, fields:Object):Void {
        if (rt.closed) { return; }
        var definition:Object = ctx.definition;
        var message:Object = {schema_version:1, run_id:rt.identity.run_id,
            build_id:rt.identity.build_id, source_commit:rt.identity.source_commit,
            fixture_digest:rt.identity.fixture_digest,
            experiment:ctx == null ? "META" : definition.experiment,
            case_id:ctx == null ? "suite" : definition.case_id,
            variant:ctx == null ? "micro" : definition.variant,
            event:eventName, frame:rt.frame, phase:rt.phase,
            sequence:++rt.sequence, fields:fields};
        if (typeof(_root.cfn503Record) == "function") {
            _root.cfn503Record(message);
            if (rt.identity.trace_enabled === true) { trace("CFN503|" + encode(message)); }
        } else {
            trace("CFN503|" + encode(message));
        }
    }

    private static function quote(value:String):String {
        var result:String = '"';
        var index:Number;
        for (index = 0; index < value.length; index++) {
            var character:String = value.charAt(index);
            var code:Number = value.charCodeAt(index);
            if (character == '"') { result += '\\"'; }
            else if (character == '\\') { result += '\\\\'; }
            else if (code == 10) { result += '\\n'; }
            else if (code == 13) { result += '\\r'; }
            else if (code == 9) { result += '\\t'; }
            else if (code < 32) {
                var hex:String = code.toString(16);
                result += '\\u00' + (hex.length == 1 ? '0' : '') + hex;
            } else { result += character; }
        }
        return result + '"';
    }

    private static function encode(value):String {
        if (value == null || value == undefined) { return "null"; }
        var kind:String = typeof(value);
        if (kind == "string") { return quote(value); }
        if (kind == "number") { return isFinite(value) ? String(value) : "null"; }
        if (kind == "boolean") { return value ? "true" : "false"; }
        var result:String;
        var separator:String = "";
        var key:String;
        if (value instanceof Array) {
            result = "[";
            var index:Number;
            for (index = 0; index < value.length; index++) {
                result += separator + encode(value[index]); separator = ",";
            }
            return result + "]";
        }
        result = "{";
        for (key in value) {
            result += separator + quote(key) + ":" + encode(value[key]); separator = ",";
        }
        return result + "}";
    }
}
