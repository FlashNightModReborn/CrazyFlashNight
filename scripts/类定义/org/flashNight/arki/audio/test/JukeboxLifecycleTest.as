/** #433: production AudioBridge / SoundEffectManager lifecycle regression. */
import org.flashNight.arki.audio.AudioBridge;
import org.flashNight.arki.audio.SoundEffectManager;

class org.flashNight.arki.audio.test.JukeboxLifecycleTest {
    private static var SESSION:String = "01234567-89ab-4cde-8f01-23456789abcd";
    private static var passed:Number = 0;
    private static var failed:Number = 0;

    public static function runAllTests():Void {
        passed = 0;
        failed = 0;
        var prior:Object = _root.soundEffectManager;
        try {
            testCurrentQualification();
            testNoAvailableTrackAndPlayOnce();
            testIdentityAndRecovery();
            testVerifiedRecoveryProjection();
            testSingleLoopAndManualStop();
            testSharedSceneIndexAndSameUrl();
            testModeRecovery();
        } finally {
            _root.soundEffectManager = prior;
            AudioBridge._resetForTests();
        }
        trace("JukeboxLifecycleTest Tests Passed: " + passed);
        trace("JukeboxLifecycleTest Tests Failed: " + failed);
    }

    private static function track(title:String, availability:String, album:String):Object {
        return {title:title, url:"sounds/" + album + "/" + title + ".mp3",
            album:album, availability:availability, reason:"fixture", weight:100};
    }

    private static function fixture(rows:Array):Object {
        AudioBridge._resetForTests();
        var transport:Object = {isSocketConnected:true, tasks:[]};
        transport.sendTaskToNode = function(task:String, payload:Object, extra:Object):Boolean {
            this.tasks.push(payload);
            return task == "audio";
        };
        AudioBridge._setTransportForTests(transport);
        var manager:SoundEffectManager = new SoundEffectManager();
        _root.soundEffectManager = manager;
        ready("1", "1");
        manager.mergeCatalog({tracks:rows});
        return {manager:manager, transport:transport};
    }

    private static function ready(generation:String, device:String):Void {
        AudioBridge.handleAudioReady({task:"audio_ready", wireRevision:2,
            audioSessionId:SESSION, audioReadyGeneration:generation,
            deviceGeneration:device, loaded:1, failed:0, overrides:0,
            capabilityDigest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"});
    }

    private static function latest(f:Object):Object {
        return f.transport.tasks[f.transport.tasks.length - 1];
    }

    private static function acknowledge(f:Object):Object {
        var request:Object = latest(f);
        var tuple:Object = AudioBridge._snapshotForTests();
        AudioBridge.handleBgmResult({wireRevision:2, requestId:request.requestId,
            audioSessionId:request.audioSessionId,
            audioReadyGeneration:request.audioReadyGeneration,
            deviceGeneration:tuple.deviceGeneration, operation:request.operation,
            completionState:"started", category:"ok", stage:"native_start",
            nativeCode:0, hresult:0, decoderBackend:"builtin", messageKey:"audio.bgm.result"});
        return request;
    }

    private static function startJukeboxTrack(f:Object, title:String, mode:String):Object {
        f.manager.setPlayMode(mode);
        f.manager.jukeboxPlay(title);
        return acknowledge(f);
    }

    private static function ended(request:Object):Object {
        var tuple:Object = AudioBridge._snapshotForTests();
        return {task:"cmd", action:"jukeboxTrackEnd", requestId:request.requestId,
            audioSessionId:tuple.audioSessionId,
            audioReadyGeneration:tuple.audioReadyGeneration,
            deviceGeneration:tuple.deviceGeneration};
    }

    private static function testCurrentQualification():Void {
        var f:Object = fixture([track("first", "available", "album"),
            track("grey", "unavailable", "album")]);
        var request:Object = startJukeboxTrack(f, "first", "albumLoop");
        f.manager.jukeboxTrackEnd(ended(request));
        check("partial-grey album repeats only available track", latest(f).path == "sounds/album/first.mp3");
        check("repeated file has new request identity", latest(f).requestId != request.requestId);

        request = acknowledge(f);
        f.manager.updateCatalog({added:[
            {title:"first", availability:"unavailable", reason:"not_ready"},
            {title:"grey", availability:"available", reason:"compatible_signal_present"}]});
        f.manager.jukeboxTrackEnd(ended(request));
        check("qualification-only delta changes next track", latest(f).path == "sounds/album/grey.mp3");
        var count:Number = f.transport.tasks.length;
        f.manager.jukeboxTrackEnd(ended(request));
        check("duplicate EOF does not advance pending next track", f.transport.tasks.length == count);
        acknowledge(f);
        f.manager.jukeboxTrackEnd(ended(request));
        check("old EOF does not advance started next track", f.transport.tasks.length == count);
    }

    private static function testNoAvailableTrackAndPlayOnce():Void {
        var f:Object = fixture([track("first", "available", "album"),
            track("default", "available", "base")]);
        f.manager.playBGMWithSource("default", "scene", true, null);
        acknowledge(f);
        var request:Object = startJukeboxTrack(f, "first", "albumLoop");
        f.manager.updateCatalog({added:[{title:"first", availability:"unavailable", reason:"not_ready"}]});
        f.manager.jukeboxTrackEnd(ended(request));
        check("all-grey restores default scene", latest(f).path == "sounds/base/default.mp3");
        check("all-grey clears jukebox selection", !f.manager._jukeboxActive);

        f = fixture([track("first", "available", "album")]);
        request = startJukeboxTrack(f, "first", "playOnce");
        f.manager._suppressedScene = {type:"single", title:"first", loop:true};
        f.manager.jukeboxTrackEnd(ended(request));
        check("same-URL playOnce starts default anew", latest(f).requestId != request.requestId);
        check("default restores original loop", latest(f).loop === true);
    }

    private static function testIdentityAndRecovery():Void {
        var f:Object = fixture([track("first", "available", "album")]);
        var request:Object = startJukeboxTrack(f, "first", "albumLoop");
        var event:Object = ended(request);
        var count:Number = f.transport.tasks.length;
        event.deviceGeneration = "2";
        f.manager.jukeboxTrackEnd(event);
        check("foreign device EOF rejected", f.transport.tasks.length == count);
        event = ended(request);
        event.audioReadyGeneration = 1;
        f.manager.jukeboxTrackEnd(event);
        check("numeric ready generation rejected", f.transport.tasks.length == count);
        event = ended(request);
        event.extra = true;
        f.manager.jukeboxTrackEnd(event);
        check("extra wire field rejected", f.transport.tasks.length == count);
        event = ended(request);
        event.requestId = "foreign";
        f.manager.jukeboxTrackEnd(event);
        check("foreign request EOF rejected", f.transport.tasks.length == count);

        var oldEvent:Object = ended(request);
        AudioBridge.handleAudioUnavailable({task:"audio_unavailable", wireRevision:2,
            audioSessionId:SESSION, audioReadyGeneration:"2", deviceGeneration:"2",
            category:"device_unavailable", messageKey:"audio.device_unavailable"});
        f.manager.jukeboxTrackEnd(oldEvent);
        check("unavailable never consumes EOF", f.transport.tasks.length == count);
        ready("2", "2");
        f.manager.jukeboxTrackEnd(oldEvent);
        check("old tuple remains rejected after recovery", f.transport.tasks.length == count);
        f.manager.setPlayMode("singleLoop");
        check("recovered source receives new loop mode", latest(f).operation == "set_loop" && latest(f).loop === true);
        f.manager.setPlayMode("albumLoop");
        count = f.transport.tasks.length;
        f.manager.jukeboxTrackEnd(ended(request));
        check("current tuple proves recovered playback end", f.transport.tasks.length == count + 1);
    }

    private static function currentBgm(request:Object):Object {
        var tuple:Object = AudioBridge._snapshotForTests();
        return {task:"audio_bgm_current", wireRevision:2, requestId:request.requestId,
            audioSessionId:tuple.audioSessionId, audioReadyGeneration:tuple.audioReadyGeneration,
            deviceGeneration:tuple.deviceGeneration};
    }

    private static function testVerifiedRecoveryProjection():Void {
        var f:Object = fixture([track("first", "available", "album"),
            track("second", "available", "album")]);
        var request:Object = startJukeboxTrack(f, "first", "albumLoop");
        var stale:Object = currentBgm(request);
        AudioBridge.handleAudioUnavailable({task:"audio_unavailable", wireRevision:2,
            audioSessionId:SESSION, audioReadyGeneration:"2", deviceGeneration:"2",
            category:"device_lost", messageKey:"audio.device_lost"});
        ready("2", "2");
        check("Ready alone does not republish an old source", f.manager.currentBGMUrl == null);
        check("old device packet cannot restore the projection",
            !AudioBridge.handleCurrentBgm(stale) && f.manager.currentBGMUrl == null);

        var foreign:Object = currentBgm(request);
        foreign.requestId = "foreign";
        AudioBridge.handleCurrentBgm(foreign);
        check("current tuple cannot restore an unmatched source", f.manager.currentBGMUrl == null);

        var proof:Object = currentBgm(request);
        var count:Number = f.transport.tasks.length;
        check("exact source restores the original track and ownership",
            AudioBridge.handleCurrentBgm(proof) && f.manager.currentBGMUrl == "sounds/album/first.mp3"
            && f.manager._bgmSource == "jukebox" && f.manager._currentAlbum == "album");
        check("projection restore does not replay the song", f.transport.tasks.length == count);
        AudioBridge.handleCurrentBgm(proof);
        check("duplicate proof leaves playback unchanged", f.transport.tasks.length == count);

        f.manager.jukeboxPlay("second");
        var successor:Object = latest(f);
        AudioBridge.handleCurrentBgm(proof);
        check("old proof cannot undo a newer pending request",
            f.manager._pendingBGMRequestId == successor.requestId && latest(f) == successor);
        f.manager.jukeboxStop();
        count = f.transport.tasks.length;
        AudioBridge.handleCurrentBgm(proof);
        check("stopped playback cannot be restored by late proof",
            f.manager.currentBGMUrl == null && f.transport.tasks.length == count);
    }

    private static function testSingleLoopAndManualStop():Void {
        var f:Object = fixture([track("first", "available", "album")]);
        var request:Object = startJukeboxTrack(f, "first", "singleLoop");
        var count:Number = f.transport.tasks.length;
        f.manager.jukeboxTrackEnd(ended(request));
        check("singleLoop does not advance", f.transport.tasks.length == count);
        f.manager.jukeboxStop();
        count = f.transport.tasks.length;
        f.manager.jukeboxTrackEnd(ended(request));
        check("manual stop invalidates EOF", f.transport.tasks.length == count);
    }

    private static function testSharedSceneIndexAndSameUrl():Void {
        var f:Object = fixture([track("scene", "unavailable", "base")]);
        f.manager.playAlbumBGM("base", "scene", true, null);
        check("scene album metadata is not filtered by jukebox qualification", latest(f).path == "sounds/base/scene.mp3");

        f = fixture([track("first", "available", "album")]);
        f.manager.playBGMWithSource("first", "scene", true, null);
        var request:Object = acknowledge(f);
        f.manager.setPlayMode("albumLoop");
        f.manager.jukeboxPlay("first");
        check("same-URL handoff updates native loop", latest(f).operation == "set_loop" && latest(f).loop === false);
        f.manager.jukeboxTrackEnd(ended(request));
        check("same-URL handoff retains confirmed request", latest(f).operation == "play" && latest(f).requestId != request.requestId);

        f = fixture([track("first", "available", "album")]);
        f.manager.playBGMWithSource("first", "scene", true, null);
        request = latest(f);
        f.manager.setPlayMode("albumLoop");
        f.manager.jukeboxPlay("first");
        check("pending same-URL handoff supersedes old request", latest(f).requestId != request.requestId && latest(f).loop === false);

        f = fixture([track("first", "available", "album"), track("stage", "available", "base")]);
        startJukeboxTrack(f, "first", "albumLoop");
        f.manager.playBGMWithSource("stage", "stage", false, null);
        request = acknowledge(f);
        var count:Number = f.transport.tasks.length;
        f.manager.jukeboxTrackEnd(ended(request));
        check("stage source cannot advance suppressed jukebox", f.transport.tasks.length == count);
    }

    private static function check(name:String, value:Boolean):Void {
        if (value) { passed++; trace("[PASS] " + name); }
        else { failed++; trace("[FAIL] " + name); }
    }

    private static function testModeRecovery():Void {
        var f:Object = fixture([track("first", "available", "album")]);
        f.manager.playBGMWithSource("first", "scene", true, null);
        acknowledge(f);
        f.manager.setPlayMode("singleLoop");
        f.manager.jukeboxPlay("first");
        f.manager.setPlayMode("albumLoop");
        f.manager.jukeboxStop();
        check("same-URL default restores its looping", latest(f).operation == "set_loop" && latest(f).loop === true);

        f = fixture([track("first", "available", "album")]);
        startJukeboxTrack(f, "first", "albumLoop");
        AudioBridge.handleAudioUnavailable({task:"audio_unavailable", wireRevision:2,
            audioSessionId:SESSION, audioReadyGeneration:"2", deviceGeneration:"2",
            category:"device_unavailable", messageKey:"audio.device_unavailable"});
        f.manager.setPlayMode("singleLoop");
        ready("2", "2");
        check("unavailable mode is applied in recovered tuple", latest(f).operation == "set_loop" && latest(f).loop === true && latest(f).audioReadyGeneration == "2");
        var count:Number = f.transport.tasks.length;
        ready("2", "2");
        check("duplicate ready does not repeat loop control", f.transport.tasks.length == count);

        f = fixture([track("first", "available", "album")]);
        startJukeboxTrack(f, "first", "albumLoop");
        AudioBridge.onTransportDisconnected();
        f.manager.setPlayMode("singleLoop");
        count = f.transport.tasks.length;
        AudioBridge.handleAudioReady({task:"audio_ready", wireRevision:2,
            audioSessionId:"12345678-9abc-4def-8012-3456789abcde", audioReadyGeneration:"1",
            deviceGeneration:"1", loaded:1, failed:0, overrides:0,
            capabilityDigest:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"});
        check("new session cannot reuse old playback provenance", f.transport.tasks.length == count && f.manager._confirmedBgmPlayback == null);

        f = fixture([track("first", "available", "album")]);
        f.manager.setPlayMode("albumLoop");
        f.manager.jukeboxPlay("first");
        var request:Object = latest(f);
        f.manager.setPlayMode("singleLoop");
        var tuple:Object = AudioBridge._snapshotForTests();
        AudioBridge.handleBgmResult({wireRevision:2, requestId:request.requestId,
            audioSessionId:request.audioSessionId, audioReadyGeneration:request.audioReadyGeneration,
            deviceGeneration:tuple.deviceGeneration, operation:"play", completionState:"started",
            category:"ok", stage:"native_start", nativeCode:0, hresult:0,
            decoderBackend:"builtin", messageKey:"audio.bgm.result"});
        check("delayed started keeps latest loop mode", f.manager._currentLoop === true && latest(f).loop === true);
    }
}
