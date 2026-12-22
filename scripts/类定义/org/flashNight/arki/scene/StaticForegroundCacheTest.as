import org.flashNight.arki.scene.StaticForegroundCache;
import org.flashNight.gesh.path.PathManager;
import flash.display.BitmapData;

/** Real AVM1 component test. Run only through run-static-foreground-cache-tests.ps1.
 * Actual A03 SWF covers onLoadInit/frame/cache readback; simple solid geometry
 * covers native same-path replacement and retained sibling compositing separately.
 * A true property readback does not prove a Flash raster allocation or speed-up.
 */
class org.flashNight.arki.scene.StaticForegroundCacheTest {
    private static var passed:Number, failed:Number, finished:Boolean;
    private static var saved:Object, fixture:Object, driver:MovieClip, driverOwner:Object, started:Number, phase:Number, turns:Number, owned:Boolean;
    private static var worldName:String = "__retainedForegroundCacheNativeWorld";
    private static var driverName:String = "__retainedForegroundCacheNativeDriver";
    private static function check(value:Boolean, message:String):Void {
        if (value) passed++; else { failed++; trace("[FAIL] StaticForegroundCache: " + message); }
    }
    private static function rectangle(mc:MovieClip, color:Number):Void {
        mc.beginFill(color); mc.moveTo(0, 0); mc.lineTo(40, 0);
        mc.lineTo(40, 40); mc.lineTo(0, 40); mc.lineTo(0, 0); mc.endFill();
    }
    private static function makeWorld():Object {
        var world:MovieClip = _root.createEmptyMovieClip(worldName, _root.getNextHighestDepth());
        var owner:Object = {}; world.__stageReturnWorldIdentity = owner; _root.gameworld = world;
        var effects:MovieClip = world.createEmptyMovieClip("效果", 20);
        var holder:MovieClip = effects.createEmptyMovieClip("foreground", 10);
        holder._x = 189.44; holder._y = 0.9387;
        var art:MovieClip = holder.createEmptyMovieClip("art", 1);
        var row:Object = {holder:holder, ready:false, remaining:1, spec:{id:"foreground", role:"foreground",
            url:"flashswf/backgrounds/cf6/CF6_A03_foreground.swf", x:189.44, y:0.9387,
            width:2068.3947, height:305.0667, depth:10}};
        row.loads = [{target:art, ready:false, row:row}];
        var session:Object = {world:world, owner:owner, failed:false, mapId:"A03", assetScale:128/75,
            runIdentity:{routeId:"historical"}, layers:[row], pending:1};
        world.__cf6Mechanism = session;
        return {world:world, owner:owner, holder:holder, art:art, row:row, session:session, assetReady:false, assetLoads:0};
    }
    private static function renewSession(f:Object):Void {
        // Model a new ordinary CF6 session after teardown, never clear the retired token.
        f.session = {world:f.world, owner:f.owner, failed:false, mapId:"A03", assetScale:128/75,
            runIdentity:{routeId:"historical"}, layers:[f.row], pending:1};
        f.world.__cf6Mechanism = f.session;
    }
    private static function scaleArt(mc:MovieClip):Void {
        mc._xscale = mc._yscale = 100 * 128 / 75; mc.stop();
    }
    public static function runAllTests():Void {
        passed = 0; failed = 0; finished = false; phase = 0; turns = 0; started = getTimer();
        fixture = undefined; driver = undefined; owned = false; driverOwner = {};
        saved = {world:_root.gameworld, slot:_root.savePath, flags:_root.cheatFlags, paused:_root.暂停};
        if (_root[worldName] !== undefined || _root[driverName] !== undefined) {
            check(false, "owned fixture name is already occupied"); finish(); return;
        }
        _root.cheatFlags = {}; owned = true; StaticForegroundCache.setEnabled(false);
        StaticForegroundCache.update();
        check(!StaticForegroundCache.status().enabled && !StaticForegroundCache.status().loading, "default off starts no catalogue load");
        _root.savePath = "real-slot-negative-control"; StaticForegroundCache.setEnabled(true);
        check(!StaticForegroundCache.status().enabled && !StaticForegroundCache.status().loading, "non-isolated save slot cannot enable experiment");
        _root.savePath = "cf7_agent_retained_cache_native";
        fixture = makeWorld(); StaticForegroundCache.setEnabled(true);
        check(StaticForegroundCache.status().loading && fixture.art.cacheAsBitmap !== true, "async catalogue load preserves original cache value");
        var url:String = PathManager.resolvePath(fixture.row.spec.url);
        check(url !== null && url !== undefined, "real A03 resource resolves through production PathManager");
        if (url === null || url === undefined) { finish(); return; }
        var listener:Object = {ticket:fixture};
        listener.onLoadInit = function(mc:MovieClip):Void {
            org.flashNight.arki.scene.StaticForegroundCacheTest.assetLoaded(this.ticket, mc);
        };
        listener.onLoadError = function(mc:MovieClip, code:String, status:Number):Void {
            org.flashNight.arki.scene.StaticForegroundCacheTest.assetFailed(this.ticket, code);
        };
        var loader:MovieClipLoader = new MovieClipLoader();
        fixture.loader = loader; fixture.listener = listener; loader.addListener(listener);
        driver = _root.createEmptyMovieClip(driverName, _root.getNextHighestDepth());
        driver.__retainedCacheTestOwner = driverOwner;
        driver.onEnterFrame = function():Void { org.flashNight.arki.scene.StaticForegroundCacheTest.tick(); };
        if (!loader.loadClip(url, fixture.art)) { check(false, "MovieClipLoader refused actual A03 URL"); finish(); }
    }
    public static function assetLoaded(ticket:Object, mc:MovieClip):Void {
        if (finished || ticket !== fixture || ticket.world.__stageReturnWorldIdentity !== ticket.owner) return;
        StaticForegroundCache.offerCf6(ticket.session, ticket.row, mc);
        if (ticket.assetLoads++ === 0) check(mc.cacheAsBitmap !== true, "onLoadInit cannot cache before the original row readiness authority");
        scaleArt(mc); ticket.art = mc; ticket.row.loads[0].target = mc; ticket.row.loads[0].ready = true;
        ticket.row.remaining = 0; ticket.row.ready = true; ticket.assetReady = true;
    }
    public static function assetFailed(ticket:Object, code:String):Void {
        if (finished || ticket !== fixture) return;
        check(false, "real A03 load failed: " + code); finish();
    }
    public static function tick():Void {
        if (finished) return;
        if (getTimer() - started > 18000) { check(false, "native asynchronous fixture timed out"); finish(); return; }
        if (StaticForegroundCache.status().failure !== "") { check(false, "production catalogue failure: " + StaticForegroundCache.status().failure); finish(); return; }
        try {
            if (phase === 0) {
                if (!fixture.assetReady || !StaticForegroundCache.status().ready) return;
                StaticForegroundCache.offerCf6(fixture.session, fixture.row, fixture.art);
                runLifecycleChecks(); phase = 1;
            } else if (phase === 1) {
                if (!fixture.assetReady) return;
                StaticForegroundCache.offerCf6(fixture.session, fixture.row, fixture.art);
                worldReplacementChecks(); phase = 2; turns = 0;
            } else if (++turns >= 2) {
                checkPixels(); finish();
            }
        } catch (error) { check(false, "native test exception: " + error); finish(); }
    }
    private static function runLifecycleChecks():Void {
        var f:Object = fixture, art:MovieClip = f.art;
        check(StaticForegroundCache.status().ready, "real JSON catalogue loaded and validated");
        check(art._currentframe === 1 && art._totalframes === 1 && art._framesloaded === 1, "actual A03 SWF reports one loaded frame");
        check(art.cacheAsBitmap === true && StaticForegroundCache.status().active === 1, "actual A03 cache property reads back true");
        check(art._parent === f.holder && art.getDepth() === 1 && art._visible && art._alpha === 100, "cache acquisition keeps display ownership and opacity");
        check(f.session.pending === 1, "candidate does not consume original loading tickets");
        _root.cheatFlags.retainedForegroundCache = false;
        check(art.cacheAsBitmap === true, "flag-only disable waits for existing update");
        StaticForegroundCache.update();
        check(art.cacheAsBitmap === false, "existing update restores prior cache value");
        check(art.__staticForegroundCacheLease === undefined && StaticForegroundCache.status().active === 0, "disable removes its lease marker");
        StaticForegroundCache.setEnabled(true);
        check(art.cacheAsBitmap === true, "same isolated session can re-enable");
        _root.暂停 = true; StaticForegroundCache.update();
        check(art._currentframe === 1 && art.cacheAsBitmap === true, "pause adds no animation or ownership transfer");
        _root.暂停 = saved.paused;
        f.row.spec.clip = [0, 0, 40, 40]; StaticForegroundCache.update();
        check(art.cacheAsBitmap === false, "new clipping semantics revoke a live lease");
        delete f.row.spec.clip; StaticForegroundCache.offerCf6(f.session, f.row, art);
        check(art.cacheAsBitmap === true, "explicit ready offer can reacquire reviewed metadata");
        f.session.failed = true; StaticForegroundCache.update();
        check(art.cacheAsBitmap === false, "session failure restores original vector rendering");
        f.session.failed = false; StaticForegroundCache.offerCf6(f.session, f.row, art);
        StaticForegroundCache.endCf6({});
        check(art.cacheAsBitmap === true, "foreign teardown cannot release this session");
        StaticForegroundCache.endCf6(f.session);
        check(art.cacheAsBitmap === false, "exact session teardown restores old value");
        renewSession(f);
        art.cacheAsBitmap = true; StaticForegroundCache.offerCf6(f.session, f.row, art);
        check(art.__staticForegroundCacheLease === undefined && StaticForegroundCache.status().active === 0, "preexisting true cache is not acquired");
        StaticForegroundCache.setEnabled(false);
        check(art.cacheAsBitmap === true, "disable preserves a foreign true cache");
        art.cacheAsBitmap = false; StaticForegroundCache.setEnabled(true); art.removeMovieClip();
        var replacement:MovieClip = f.holder.createEmptyMovieClip("art", 1); rectangle(replacement, 0xFF0000); scaleArt(replacement);
        replacement.__samePathProbe = {};
        check(art.__samePathProbe === replacement.__samePathProbe, "old native art reference actually resolves the replacement marker");
        replacement.cacheAsBitmap = true; StaticForegroundCache.endCf6(f.session);
        check(replacement.cacheAsBitmap === true && replacement.__staticForegroundCacheLease === undefined, "actual same-path art replacement is not restored by old lease");
        renewSession(f);
        // Reload the actual SWF before the world-generation test. Synthetic art
        // cannot satisfy production's real loaded-URL and load-entry checks.
        replacement.cacheAsBitmap = false; f.art = replacement; f.assetReady = false;
        f.row.ready = false; f.row.remaining = 1; f.row.loads[0].ready = false;
        if (!f.loader.loadClip(PathManager.resolvePath(f.row.spec.url), replacement)) {
            check(false, "second actual A03 load refused"); finish();
        }
    }
    private static function worldReplacementChecks():Void {
        var f:Object = fixture;
        var acquired:Boolean = f.art.__staticForegroundCacheLease !== undefined && StaticForegroundCache.status().active === 1;
        f.loader.removeListener(f.listener);
        var oldOwner:Object = f.owner, oldPath:String = String(f.world);
        var oldWorld:MovieClip = f.world;
        f.world.removeMovieClip(); fixture = makeWorld(); f = fixture;
        rectangle(f.art, 0xFF0000); scaleArt(f.art); f.row.ready = true; f.art.cacheAsBitmap = true;
        StaticForegroundCache.endWorld(oldOwner); StaticForegroundCache.setEnabled(false);
        check(acquired && f.art.cacheAsBitmap === true && f.art.__staticForegroundCacheLease === undefined, "actual same-path world replacement survives stale teardown");
        check(String(f.world) === oldPath, "replacement genuinely reuses the native world path");
        check(f.owner !== oldOwner, "replacement has a different plain world generation");
        check(oldWorld.__stageReturnWorldIdentity === f.owner, "old native world reference actually resolves the new generation");
        f.art.cacheAsBitmap = true;
        var front:MovieClip = f.holder.createEmptyMovieClip("frontSibling", 2); rectangle(front, 0x0000FF);
        // This direct native property fixture is separate from real A03 production admission.
        // Its synthetic timeline deliberately fails the production loaded-URL guard.
    }
    private static function checkPixels():Void {
        var f:Object = fixture, pixels:BitmapData = new BitmapData(40, 40, true, 0);
        try {
            pixels.draw(f.holder);
            check(pixels.getPixel(10, 10) === 0x0000FF && f.art.cacheAsBitmap === true, "retained cache stays below the actual higher-depth sibling");
            check(f.art._parent === f.holder && f.art.getDepth() === 1, "native pixel fixture keeps original parent and depth");
            f.art.cacheAsBitmap = false; pixels.fillRect(pixels.rectangle, 0); pixels.draw(f.holder);
            check(pixels.getPixel(10, 10) === 0x0000FF && f.art.cacheAsBitmap === false, "cache disable preserves source-over sibling color");
            check(f.art._visible && f.art._alpha === 100, "teardown never hides original art");
        } finally { pixels.dispose(); }
    }
    private static function finish():Void {
        if (finished) return; finished = true;
        if (owned) StaticForegroundCache.setEnabled(false);
        if (fixture !== undefined && fixture.loader !== undefined) fixture.loader.removeListener(fixture.listener);
        if (fixture !== undefined && fixture.world.__stageReturnWorldIdentity === fixture.owner) fixture.world.removeMovieClip();
        if (driver !== undefined && driver._parent === _root && driver.__retainedCacheTestOwner === driverOwner) { delete driver.onEnterFrame; driver.removeMovieClip(); }
        if (saved !== undefined) {
            _root.gameworld = saved.world; _root.savePath = saved.slot; _root.cheatFlags = saved.flags; _root.暂停 = saved.paused;
        }
        trace("StaticForegroundCacheTest Tests Passed: " + passed);
        trace("StaticForegroundCacheTest Tests Failed: " + failed);
        if (typeof _root.staticForegroundCacheTestsComplete === "function") _root.staticForegroundCacheTestsComplete();
    }
}
