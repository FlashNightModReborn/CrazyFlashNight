import org.flashNight.arki.unit.UnitComponent.Dressup.DressupReferenceManager;
import org.flashNight.arki.unit.UnitComponent.Dressup.DressupSubscriber;
import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.StaleRefCache;
import org.flashNight.neur.Event.EventDispatcher;

/** 观测现役公共层。两个就位通道各自保留所有原始通知，出手事件是独立对照。 */
class org.flashNight.arki.unit.UnitComponent.Dressup.BladeAnchorTimingTest {
    private static var library:MovieClip, clock:MovieClip, loader:MovieClipLoader, oldWorld:MovieClip;
    private static var frame:Number, phase:Number, round:Number, failed:Number;
    private static var cases:Array, totals:Array;
    private static var rounds:Number = 8;

    private static function check(ok:Boolean, message:String):Void {
        if (!ok) { failed++; _root.dimensionSlashLog("[TEST_FAIL] BladeAnchor " + message); }
    }

    public static function runAllTests():Void {
        frame = 0; phase = -1; round = 0; failed = 0;
        totals = [];
        for (var i:Number = 0; i < 3; i++) totals.push({placement:0, ready:0, strike:0});
        oldWorld = _root.gameworld;
        library = _root.createEmptyMovieClip("__bladeTimingLibrary", _root.getNextHighestDepth());
        _root.gameworld = library;
        clock = _root.createEmptyMovieClip("__bladeTimingClock", _root.getNextHighestDepth());
        clock.onEnterFrame = function():Void { BladeAnchorTimingTest.advance(); };
        var listener:Object = {};
        listener.onLoadInit = function(asset:MovieClip):Void {
            _root.dimensionSlashLog("BLADE_ASSET " + asset._url);
            BladeAnchorTimingTest.phase = 0;
        };
        listener.onLoadError = function(mc:MovieClip, reason:String):Void {
            BladeAnchorTimingTest.check(false, "fs配置素材.swf " + reason);
            BladeAnchorTimingTest.finish();
        };
        loader = new MovieClipLoader(); loader.addListener(listener);
        loader.loadClip("flashswf/arts/new/fs配置素材.swf", library);
    }

    private static function makeCase(label:String, x:Number, facing:Number):Object {
        var actor:MovieClip = library.createEmptyMovieClip(label, library.getNextHighestDepth());
        actor._x = x + 3*round; actor._y = 110 + round; actor._xscale = facing*100;
        actor.syncRefs = {}; actor.dispatcher = new EventDispatcher();
        var man:MovieClip = actor.createEmptyMovieClip("man", 1);
        var hand:MovieClip = man.createEmptyMovieClip("hand", 1);
        var holder:MovieClip = hand.createEmptyMovieClip("holder", 1);
        holder._x = 20; holder._y = 12;
        return {label:label, actor:actor, holder:holder, facing:facing, placement:[], ready:[], strike:[]};
    }

    private static function observe(c:Object, channel:String):Void {
        var skin:MovieClip = c.actor.刀_引用;
        var pt:Object = StaleRefCache.resolve(c.actor, skin, "刀口位置3");
        c[channel].push({frame:frame, id:skin.__dressupPlacementIdentity, x:pt.x, y:pt.y});
    }

    private static function subscribe(c:Object):Void {
        DressupSubscriber.onPlacement(c.actor, "刀_引用", function():Void {
            BladeAnchorTimingTest.observe(this, "placement");
        }, c);
        DressupSubscriber.onReady(c.actor, "刀_引用", function():Void {
            BladeAnchorTimingTest.observe(this, "ready");
        }, c);
        c.actor.dispatcher.subscribeOnce("probeStrike", function():Void {
            BladeAnchorTimingTest.observe(this, "strike");
        }, c);
    }

    private static function mount(c:Object, linkage:String):MovieClip {
        var skin:MovieClip = DressupReferenceManager.attach(c.holder, linkage, "装扮", "刀_引用");
        check(skin._parent === c.holder && skin.刀口位置3._parent === skin
            && skin.__dressupPlacementIdentity != undefined, "真实武器和刀口 " + linkage);
        return skin;
    }

    private static function fire(c:Object, yOffset:Number):Void {
        var skin:MovieClip = c.actor.刀_引用;
        // 用实际主唱光剑的两种刀口偏移制造当帧姿态写入，初始素材坐标与两者都不同。
        check(skin.刀口位置3._x == -6 && Math.abs(skin.刀口位置3._y - 88.05) < 0.06, "主唱光剑原始注册点");
        skin.刀口位置3._y = yOffset;
        c.actor._x += 29; // 在挂载以后、出手以前移动角色，排除旧世界坐标。
        c.shotFrame = frame; c.id = skin.__dressupPlacementIdentity;
        c.x = c.actor._x + c.facing*(20-6);
        c.y = c.actor._y + 12 + yOffset;
        // 独立核对实物注册点与预设几何；公共层走它自己的父链转换。
        var truth:Object = {x:0,y:0};
        skin.刀口位置3.localToGlobal(truth);
        library.globalToLocal(truth);
        check(Math.abs(truth.x-c.x) < 0.1 && Math.abs(truth.y-c.y) < 0.1, "独立世界坐标 " + c.label);
        c.actor.dispatcher.publish("probeStrike", c.actor);
        c.actor.dispatcher.publish("probeStrike", c.actor); // 同一逻辑出手的重复通知
    }

    private static function exactOnce(c:Object, channel:String):Boolean {
        var events:Array = c[channel], e:Object = events[0];
        return events.length == 1 && e.frame === c.shotFrame && e.id === c.id
            && Math.abs(e.x-c.x) < 0.1 && Math.abs(e.y-c.y) < 0.1;
    }

    private static function readings(c:Object, channel:String):String {
        var values:Array = [];
        for (var i:Number = 0; i < c[channel].length; i++) {
            var e:Object = c[channel][i];
            values.push(e.frame + "@" + e.x + "," + e.y + (e.id === c.id ? "/current" : "/old"));
        }
        return values.length + "[" + values.join("|") + "]";
    }

    private static function advance():Void {
        frame++;
        if (frame > 300) { check(false,"timeout"); finish(); return; }
        if (phase < 0) return;
        if (phase == 0) {
            cases = [makeCase("mountFirst",300,1), makeCase("subscribeFirst",460,-1), makeCase("sameFrameSwap",620,-1)];
            mount(cases[0], "刀-主唱光剑");
            phase = 1; return;
        }
        if (phase == 1) {
            for (var i:Number = 0; i < cases.length; i++) subscribe(cases[i]);
            mount(cases[1], "刀-主唱光剑");
            var swap:Object = cases[2];
            var oldSkin:MovieClip = mount(swap, "刀-电感切割刃");
            var previous:Object = oldSkin.__dressupPlacementIdentity;
            StaleRefCache.snapshot(swap.actor, oldSkin, "刀口位置3");
            var newSkin:MovieClip = mount(swap, "刀-主唱光剑");
            check(previous !== newSkin.__dressupPlacementIdentity, "同名挂点换装更换实例身份");
            fire(cases[0],102); fire(cases[1],216); fire(swap,102);
            phase = 2; return;
        }
        if (phase == 2) { phase = 3; return; } // 留出完整的下一帧，计入迟到或重复的通知。
        for (var j:Number = 0; j < cases.length; j++) {
            var c:Object = cases[j];
            if (exactOnce(c,"placement")) totals[j].placement++;
            if (exactOnce(c,"ready")) totals[j].ready++;
            if (exactOnce(c,"strike")) totals[j].strike++;
            check(exactOnce(c,"strike"), "出手时实读且恰好一次 " + c.label);
            _root.dimensionSlashLog("ANCHOR " + c.label + " run=" + (round+1) + " shot=" + c.shotFrame + " expected=" + c.x + "," + c.y
                + " placement=" + readings(c,"placement") + " ready=" + readings(c,"ready") + " strike=" + readings(c,"strike"));
            c.actor.dispatcher.destroy(); c.actor.removeMovieClip();
        }
        if (++round == rounds) { finish(); return; }
        phase = 0;
    }

    private static function finish():Void {
        for (var i:Number = 0; i < totals.length; i++) {
            _root.dimensionSlashLog("ANCHOR_TOTAL " + ["mountFirst","subscribeFirst","sameFrameSwap"][i] + " rounds=" + round
                + " placementExactOnce=" + totals[i].placement + " readyExactOnce=" + totals[i].ready + " strikeExactOnce=" + totals[i].strike);
        }
        delete clock.onEnterFrame; clock.removeMovieClip(); library.removeMovieClip();
        _root.gameworld = oldWorld;
        _root.dimensionSlashLog("BladeAnchorTimingTest Cases: " + (round == rounds ? 3 : 0));
        _root.dimensionSlashLog("BladeAnchorTimingTest Tests Failed: " + failed);
        _root.bladeTimingComplete();
    }
}
