import org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4SbcCannonTest;

/** Isolated real-library / Sound lifecycle fixture; no Host/SFX mock and no player saves. */
class org.flashNight.arki.audio.test.Sam4SbcAudioNativeTest {
    private static var library:MovieClip;
    private static var world:MovieClip;
    private static var actor:MovieClip;
    private static var bullet:MovieClip;
    private static var driver:MovieClip;
    private static var loader:MovieClipLoader;
    private static var listener:Object;
    private static var saved:Object;
    private static var age:Number;
    private static var passed:Number;
    private static var failed:Number;
    private static var done:Boolean;

    public static function runAllTests():Void {
        passed = failed = age = 0;
        done = false;
        saved = {world:_root.gameworld, pause:_root.暂停, timer:_root.帧计时器,
            server:_root.server, manager:_root.soundEffectManager};
        world = _root.createEmptyMovieClip("__sbc541AudioWorld", _root.getNextHighestDepth());
        actor = world.createEmptyMovieClip("actor", world.getNextHighestDepth());
        _root.gameworld = world;
        _root.暂停 = false;
        _root.帧计时器 = {帧率:30, 当前帧数:0};
        _root.server = {gameFrame:0, gameFrameAdvanced:true};
        _root.soundEffectManager = {getGlobalVolume:function():Number { return 35; }};
        library = _root.createEmptyMovieClip("__sbc541AudioLibrary", _root.getNextHighestDepth());
        library._visible = false;
        driver = _root.createEmptyMovieClip("__sbc541AudioWatch", _root.getNextHighestDepth());
        driver.onEnterFrame = function():Void {
            if (++Sam4SbcAudioNativeTest.age > 300) {
                Sam4SbcAudioNativeTest.check(false, "native library/probe timeout");
                Sam4SbcAudioNativeTest.finish();
            }
        };
        listener = {onLoadInit:function(mc:MovieClip):Void {
                if (Sam4SbcAudioNativeTest.done) return;
                mc.stop();
                Sam4SbcAudioNativeTest.beginActor();
            },
            onLoadError:function(mc:MovieClip, reason:String):Void {
                Sam4SbcAudioNativeTest.check(false, "native asset load " + reason);
                Sam4SbcAudioNativeTest.finish();
            }};
        loader = new MovieClipLoader();
        loader.addListener(listener);
        var loaded:Boolean = loader.loadClip("../flashswf/arts/new/Antigravity专用素材.swf", library);
        check(loaded, "load exact production Antigravity artifact");
        if (!loaded) finish();
    }

    private static function check(value:Boolean, label:String):Void {
        if (value) passed++;
        else { failed++; trace("[TEST_FAIL] Sam4SbcAudioNativeTest " + label); }
    }

    private static function beginActor():Void {
        var started:Boolean = Sam4SbcCannonTest.beginNativeAudioProbe(actor, actorComplete);
        check(started, "main-movie unit resolves exported audio anchor and both sounds");
        if (!started) finish();
    }

    private static function actorComplete(success:Boolean):Void {
        if (done) return;
        check(success, "unit charge/roll stop-pause-resume lifecycle");
        bullet = library.attachMovie("SBC穿刺铀制炮弹", "nativeSbcBall", library.getNextHighestDepth());
        check(bullet != null, "actual SBC projectile symbol exists");
        if (bullet == null) { finish(); return; }
        bullet.stop();
        var started:Boolean = Sam4SbcCannonTest.beginNativeAudioProbe(bullet, bulletComplete);
        check(started, "resource-movie projectile resolves local audio linkages");
        if (!started) finish();
    }

    private static function bulletComplete(success:Boolean):Void {
        if (done) return;
        check(success, "projectile charge/roll stop-pause-resume lifecycle");
        finish();
    }

    private static function finish():Void {
        if (done) return;
        done = true;
        delete driver.onEnterFrame;
        loader.removeListener(listener);
        // An abnormal timeout must also end the nested test driver and its pause lease.
        Sam4SbcCannonTest.cancelNativeAudioProbe();
        if (bullet != null) bullet.removeMovieClip();
        if (library != null) library.removeMovieClip();
        if (world != null) world.removeMovieClip();
        if (driver != null) driver.removeMovieClip();
        _root.gameworld = saved.world;
        _root.暂停 = saved.pause;
        _root.帧计时器 = saved.timer;
        _root.server = saved.server;
        _root.soundEffectManager = saved.manager;
        trace("--- Sam4SbcAudioNativeTest: " + passed + "/" + (passed+failed)
            + " passed, " + failed + " failed ---");
        _root.sbc541AudioComplete();
    }
}
