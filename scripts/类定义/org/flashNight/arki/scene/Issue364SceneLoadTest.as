import org.flashNight.arki.scene.SceneManager;
import org.flashNight.arki.render.SceneLightBridge;
import org.flashNight.arki.skill.SealDomain;
import org.flashNight.gesh.depth.DepthManager;
import org.flashNight.neur.Event.EventBus;

/** The same MovieClipLoader and first-frame placement path used by StageManager. */
class org.flashNight.arki.scene.Issue364SceneLoadTest {
    private static var url:String = "../flashswf/backgrounds/elements/灯光.swf";
    private static var missing:String = "../flashswf/backgrounds/elements/issue364-test-missing.swf";
    private static var prior:Object;
    private static var world:MovieClip;
    private static var scene:SceneManager;
    private static var depth:DepthManager;
    private static var watcher:MovieClip;
    private static var owners:Array;
    private static var failedDepth:Number;
    private static var retryOwner:Object;
    private static var frames:Number;
    private static var passed:Number;
    private static var failed:Number;
    private static var retryState:Number;
    private static var removalDepth:Number;
    private static var removalFrames:Number;
    private static var removalSlotWasVacant:Boolean;
    private static var replacementDepth:DepthManager;
    private static var replacementOwner:Object;
    private static var replacementAddress:Number;
    private static var lateCompletions:Number;
    private static var lateFrames:Number;
    private static var replacementSealOwners:Array;
    public static var done:Function;

    public static function runAllTests():Void {
        passed = failed = frames = retryState = lateCompletions = 0;
        replacementSealOwners = undefined;
        prior = {world:_root.gameworld, scene:SceneManager.instance,
            depth:DepthManager.instance, timer:_root.帧计时器, lo:_root.Ymin, hi:_root.Ymax};
        SceneManager.instance = undefined;
        world = _root.createEmptyMovieClip("issue364LoadWorld", _root.getNextHighestDepth());
        _root.gameworld = world;
        _root.帧计时器 = {eventBus:EventBus.getInstance(), server:{currentFrame:0}};
        _root.Ymin = 0;
        _root.Ymax = 1200;
        SceneLightBridge.resetScene();
        scene = SceneManager.getInstance();
        scene.initGameWorld(world);
        depth = DepthManager.instance;
        replaceSealInSameFrame();
        var unkeyed:MovieClip = scene.addInstance({url:url, x:300, y:400, SortYOffset:100}, "unkeyed");
        var keyed:MovieClip = scene.addInstance({url:url, LightKey:"duplicate", x:400, y:500}, "keyed");
        var duplicate:MovieClip = scene.addInstance({url:url, LightKey:"duplicate", x:500, y:600}, "duplicate");
        owners = [unkeyed.__dmOwner, keyed.__dmOwner, duplicate.__dmOwner];
        check(unkeyed._visible === false && keyed._visible === false && duplicate._visible === false,
            "all three shells remain hidden while loading");
        var failure:MovieClip = scene.addInstance({url:missing, x:0, y:50}, "failure");
        failedDepth = failure.getDepth();
        var retry:MovieClip = scene.addInstance({x:108, y:250}, "retry");
        retryOwner = retry.__dmOwner;
        check(scene.reloadWorldClip(retry, missing, 360, failedAttempt), "explicit retry can keep a creation shell");
        watcher = _root.createEmptyMovieClip("issue364LoadWatcher", _root.getNextHighestDepth());
        watcher.onEnterFrame = Issue364SceneLoadTest.tick;
    }

    private static function failedAttempt(mc:MovieClip, ok:Boolean, detail:String):Void {
        check(!ok && detail.length > 0 && mc._name === "retry" && mc.__dmOwner === retryOwner
            && depth.addressSpace().owns(mc, retryOwner, mc.getDepth()), "failed attempt keeps its own lease for retry");
        retryState = scene.reloadWorldClip(mc, url, 360, successfulAttempt) ? 1 : -1;
    }

    private static function successfulAttempt(mc:MovieClip, ok:Boolean, detail:String):Void {
        check(ok && mc.__dmOwner === retryOwner && depth.getDepth(mc) === mc.getDepth()
            && depth.getMode(mc) === "managed" && mc._x === 108 && mc._y === 250,
            "same shell resumes WorldY with its captured owner and final geometry");
        retryState = ok ? 2 : -1;
    }

    private static function check(ok:Boolean, detail:String):Void {
        if (ok) passed++;
        else { failed++; trace("[FAIL] Issue364SceneLoad: " + detail); }
    }

    private static function replaceSealInSameFrame():Void {
        var host:MovieClip = scene.addInstance({x:240, y:450}, "sealHost");
        var ground:MovieClip = scene.addInstance({x:240, y:450, DepthPolicy:"Ground"}, "sealGround");
        for (var cast:Number = 1; cast <= 2; cast++) {
            var state:Object = {已结束:false, 记录表:[], 任务ID:null};
            host.封印状态 = state;
            var oldHostOwner:Object = host.__dmOwner;
            var oldGroundOwner:Object = ground.__dmOwner;
            SealDomain.绑定地面退场(host, oldGroundOwner);
            check(SealDomain.销毁待替换封印(host, oldGroundOwner) && state.已结束,
                "seal replacement " + cast + " retires the captured state in the same call");
            host = scene.addInstance({x:240, y:450}, "sealHost");
            ground = scene.addInstance({x:240, y:450, DepthPolicy:"Ground"}, "sealGround");
            var replaced:Boolean = host !== undefined && ground !== undefined && host.__dmOwner !== oldHostOwner
                && ground.__dmOwner !== oldGroundOwner && depth.getMode(host) === "managed"
                && ground.getDepth() >= 1024 && ground.getDepth() < 4095;
            check(replaced, "seal replacement " + cast + " immediately takes both previous names and the correct bands");
            if (!replaced) return;
        }
        replacementSealOwners = [host.__dmOwner, ground.__dmOwner];
    }

    private static function tick():Void {
        _root.帧计时器.server.currentFrame = ++frames;
        if (depth.getMode(world.unkeyed) === "managed" && depth.getMode(world.keyed) === "managed"
                && depth.getMode(world.duplicate) === "managed" && retryState === 2 && world.failure === undefined) {
            var names:Array = ["unkeyed", "keyed", "duplicate"];
            for (var i:Number = 0; i < names.length; i++) {
                var mc:MovieClip = world[names[i]];
                var sortY:Number = i === 2 ? 600 : 500;
                var q:Number = Math.floor((mc.getDepth()-4096)/512);
                check(mc.__dmOwner === owners[i] && mc._visible && mc._x === 300+100*i
                    && mc._y === 400+100*i && depth.getDepth(mc) === mc.getDepth() && q === sortY,
                    "first visible placement of " + names[i]);
            }
            check(failedDepth !== undefined && world.getInstanceAtDepth(failedDepth) === undefined,
                "abandoned failed shell physically vacates its address");
            beginRemoval();
        } else if (retryState === -1 || frames > 210) {
            check(false, "load paths did not settle, frame=" + frames + " retry=" + retryState
                + " unkeyed=" + depth.getMode(world.unkeyed) + " keyed=" + depth.getMode(world.keyed)
                + " duplicate=" + depth.getMode(world.duplicate) + " failed=" + world.failure._name);
            beginRemoval();
        }
    }

    private static function observeLateCompletion(mc:MovieClip, ok:Boolean, detail:String):Void {
        lateCompletions++;
    }

    private static function beginRemoval():Void {
        check(replacementSealOwners !== undefined && world.sealHost.__dmOwner === replacementSealOwners[0]
            && world.sealGround.__dmOwner === replacementSealOwners[1],
            "deferred unload of either previous seal leaves both replacement clips alive");
        var late:MovieClip = scene.addInstance({x:143, y:287}, "lateLoad");
        check(scene.reloadWorldClip(late, url, 287, observeLateCompletion) && late._visible === false,
            "a real external load is pending when the original world closes");
        depth.beginTeardown();
        var originalDepth:Number = world.getDepth();
        world.swapDepths(_root.getNextHighestDepth());
        removalDepth = world.getDepth();
        removalFrames = 0;
        var space:Object = world.__worldDepthSpace;
        check(removalDepth !== originalDepth && _root.getInstanceAtDepth(originalDepth) === undefined
            && _root.getInstanceAtDepth(removalDepth).__worldDepthSpace === space,
            "world moves before removal and the final root slot contains its original namespace");
        delete world.__worldDepthSpace;
        var stillOccupied:Boolean = _root.getInstanceAtDepth(removalDepth) !== undefined;
        var premature:Boolean = depth.finishTeardown();
        trace("[Issue364SceneLoad] before removal occupied=" + stillOccupied + ", cleared=" + premature);
        check(stillOccupied && !premature,
            "missing identity metadata on an occupied root slot cannot clear the namespace");
        world.__worldDepthSpace = space;
        var requested:Boolean = depth.removeWorldContainer();
        removalSlotWasVacant = _root.getInstanceAtDepth(removalDepth) === undefined;
        trace("[Issue364SceneLoad] final root depth " + removalDepth + ", vacant after remove=" + removalSlotWasVacant);
        check(requested, "native removal starts at the verified final slot");
        if (!requested) {
            world.removeMovieClip();
            finish();
            return;
        }
        if (!removalSlotWasVacant) check(!depth.finishTeardown(), "same-stack occupied slot retains its ledger");
        watcher.onEnterFrame = Issue364SceneLoadTest.settleRemoval;
    }

    private static function settleRemoval():Void {
        var vacant:Boolean = _root.getInstanceAtDepth(removalDepth) === undefined;
        if (!vacant && ++removalFrames < 16) return;
        trace("[Issue364SceneLoad] final root slot vacant=" + vacant + ", waiting frames=" + removalFrames);
        check(vacant, "the final root slot becomes vacant within the bounded observation window");
        if (vacant) {
            var replacement:MovieClip = _root.createEmptyMovieClip("issue364LoadWorld", removalDepth);
            var candidateAtSlot:Boolean = _root.getInstanceAtDepth(removalDepth) === replacement;
            var unknownCleared:Boolean = depth.finishTeardown();
            trace("[Issue364SceneLoad] before replacement stamp occupied=" + candidateAtSlot
                + ", cleared=" + unknownCleared);
            check(candidateAtSlot && !unknownCleared, "an unstamped same-name occupant is not verified");
            replacementDepth = new DepthManager(replacement, 4096, 874751, 512);
            replacementOwner = replacementDepth.addressSpace().newOwner();
            replacementAddress = replacementDepth.addressSpace().reserve("Background", replacementOwner);
            var child:MovieClip = replacement.createEmptyMovieClip("lateLoad", replacementAddress);
            child._x = 197;
            child._y = 286;
            var claimed:Boolean = replacementDepth.addressSpace().claim(child, replacementAddress, replacementOwner);
            _root.gameworld = replacement;
            check(depth.finishTeardown() && depth.finishTeardown() && claimed
                && replacementDepth.addressSpace().owns(child, replacementOwner, replacementAddress)
                && _root.getInstanceAtDepth(removalDepth).__worldDepthSpace === replacementDepth.addressSpace(),
                "a verified same-slot replacement and its lease survive old and duplicate completion");
            lateFrames = 0;
            watcher.onEnterFrame = Issue364SceneLoadTest.observeReplacement;
            return;
        }
        finish();
    }

    private static function observeReplacement():Void {
        if (++lateFrames < 24) return;
        var child:MovieClip = _root.gameworld.lateLoad;
        check(lateCompletions === 0 && child._x === 197 && child._y === 286 && child._visible
            && replacementDepth.addressSpace().owns(child, replacementOwner, replacementAddress),
            "the old external load leaves the recreated same-path target and its lease untouched");
        replacementDepth.beginTeardown();
        replacementDepth.removeWorldContainer();
        replacementDepth.finishTeardown();
        finish();
    }

    private static function finish():Void {
        delete watcher.onEnterFrame;
        watcher.removeMovieClip();
        SceneLightBridge.resetScene();
        _root.gameworld = prior.world;
        _root.帧计时器 = prior.timer;
        _root.Ymin = prior.lo;
        _root.Ymax = prior.hi;
        SceneManager.instance = prior.scene;
        DepthManager.instance = prior.depth;
        trace("Issue364SceneLoadTest Tests Passed: " + passed);
        trace("Issue364SceneLoadTest Tests Failed: " + failed);
        done();
    }
}
