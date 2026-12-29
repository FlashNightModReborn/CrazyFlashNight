import org.flashNight.arki.scene.CutsceneService;
import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.audio.AudioBridge;
import org.flashNight.arki.interaction.NativeInteractionContext;

/**
 * 暂停真值流程 + 现有二进制 SWF 的真实 MovieClipLoader/时间轴收尾。
 * 使用隔离 TestLoader，不进入主游戏、不加载/写入玩家存档。
 * 动画长片除首个摇滚公园自然播放外，跳到真实尾帧执行原结束脚本。
 */
class org.flashNight.arki.scene.CutsceneServiceTest {
    private static var _passed:Number = 0;
    private static var _failed:Number = 0;
    private static var _watch:MovieClip;
    private static var _oldContext:Object;
    private static var _saved:Object;
    private static var _teardowns:Array;
    public static var sceneId:String = "cutscene.test.1";
    private static var _cases:Array;
    private static var _index:Number = -1;
    private static var _case:Object;
    private static var _ticks:Number = 0;
    private static var _phase:Number = 0;
    private static var _session:Object;
    private static var _stale:Object;
    private static var _dialogue:String;
    private static var _finished:Boolean = false;
    private static var _testedMovies:Object = {};
    private static var _testedCount:Number = 0;
    private static var _unloadCalls:Number = 0;
    private static var _watchSeen:Number = 0;
    private static var _reentrantLease:String = null;
    private static var _expectedDepth:Number;
    private static var _rootKeys:Array = ["暂停", "外部动画加载壳mc", "最上层发布文字提示", "获得翻译"];

    private static function check(value:Boolean, message:String):Void {
        if (value) { _passed++; trace("[PASS] " + message); }
        else { _failed++; trace("[FAIL] " + message); }
    }

    private static function active():Object {
        var cls:Object = CutsceneService;
        return cls["_active"];
    }

    private static function pending():Number {
        var cls:Object = CutsceneService;
        return cls["_retired"].length;
    }

    private static function setBase(value:Boolean):Void {
        PauseManager.set(value, "manual");
    }

    private static function testPauseFlows():Void {
        var a:String;
        var d:String;
        var w:String;
        setBase(false);
        a = PauseManager.leaseLegacyAnimation("animation");
        _root.暂停 = true;
        _root.暂停 = false;
        check(PauseManager.isPaused(), "legacy writes cannot lower a live movie claim");
        PauseManager.releaseLease(a);
        check(!PauseManager.isPaused(), "legacy true cannot persist after movie completion");
        PauseManager.releaseLease(a);
        check(!PauseManager.isPaused(), "repeated movie release is idempotent");

        setBase(true);
        a = PauseManager.leaseLegacyAnimation("animation");
        _root.暂停 = false;
        PauseManager.releaseLease(a);
        check(PauseManager.isPaused(), "entry manual pause survives legacy false");
        setBase(false);

        for (var first:Number = 0; first < 2; first++) {
            a = PauseManager.leaseLegacyAnimation("animation");
            d = PauseManager.lease(true, "dialogue");
            _root.暂停 = true;
            _root.暂停 = false;
            PauseManager.releaseLease(first == 0 ? d : a);
            check(PauseManager.isPaused(), "movie/dialogue OR first=" + first);
            PauseManager.releaseLease(first == 0 ? a : d);
            check(!PauseManager.isPaused(), "movie/dialogue restore first=" + first);
        }

        a = PauseManager.leaseLegacyAnimation("animation");
        setBase(true);
        _root.暂停 = false;
        PauseManager.releaseLease(a);
        check(PauseManager.isPaused(), "named manual true is authoritative during movie");
        a = PauseManager.leaseLegacyAnimation("animation");
        setBase(false);
        _root.暂停 = true;
        PauseManager.releaseLease(a);
        check(!PauseManager.isPaused(), "named manual false is authoritative during movie");

        for (var base:Number = 0; base < 2; base++) {
            for (var rewardFirst:Number = 0; rewardFirst < 2; rewardFirst++) {
                setBase(base == 1);
                a = PauseManager.leaseLegacyAnimation("animation");
                d = PauseManager.lease(true, "dialogue");
                w = PauseManager.lease(true, "webpanel");
                PauseManager.setRewardCommitPending(true);
                _root.暂停 = (base == 0);
                if (rewardFirst == 1) PauseManager.setRewardCommitPending(false);
                PauseManager.releaseLease(a);
                PauseManager.releaseLease(d);
                check(PauseManager.isPaused(), "web claim survives movie/dialogue base=" + base + " rewardFirst=" + rewardFirst);
                PauseManager.releaseLease(w);
                if (rewardFirst == 0) {
                    check(PauseManager.isPaused(), "reward pending survives all UI closes base=" + base);
                    PauseManager.setRewardCommitPending(false);
                }
                check(PauseManager.isPaused() == (base == 1), "reward final base=" + base + " rewardFirst=" + rewardFirst);
            }
        }

        setBase(false);
        a = PauseManager.leaseLegacyAnimation("animation");
        w = PauseManager.leaseLegacyAnimation("replacement");
        PauseManager.releaseLease(a);
        _root.暂停 = true;
        PauseManager.releaseLease(w);
        check(!PauseManager.isPaused(), "overlapping retired/new movies retain independent guards");
        d = PauseManager.lease(true, "dialogue");
        _root.暂停 = true;
        PauseManager.releaseLease(d);
        check(PauseManager.isPaused(), "ordinary bare pause keeps its existing contract outside movies");
        setBase(false);
    }

    private static function testMousePickupPause():Void {
        setBase(true);
        check(PauseManager.isPaused() && !PauseManager.blocksMousePickupByPause(),
            "manual pickup permission leaves simulation pause intact");
        _root.暂停 = true;
        check(PauseManager.blocksMousePickupByPause(), "bare true replaces manual intent");

        setBase(true);
        var claim:String = PauseManager.lease(true, "dialogue");
        check(PauseManager.blocksMousePickupByPause(), "dialogue blocks manual pickup");
        setBase(false);
        check(PauseManager.blocksMousePickupByPause(), "clearing manual intent does not release dialogue");
        PauseManager.releaseLease(claim);
        check(!PauseManager.isPaused() && !PauseManager.blocksMousePickupByPause(), "dialogue release restores manual false");

        setBase(true);
        claim = PauseManager.lease(true, "webpanel");
        _root.暂停 = true;
        PauseManager.releaseLease(claim);
        check(PauseManager.blocksMousePickupByPause(), "bare pause survives claim release without manual authority");

        for (var rewardFirst:Number = 0; rewardFirst < 2; rewardFirst++) {
            setBase(true);
            claim = PauseManager.leaseLegacyAnimation("animation");
            PauseManager.setRewardCommitPending(true);
            _root.暂停 = false;
            check(PauseManager.blocksMousePickupByPause(), "reward and movie both block manual pickup");
            if (rewardFirst == 1) PauseManager.setRewardCommitPending(false);
            PauseManager.releaseLease(claim);
            if (rewardFirst == 0) {
                check(PauseManager.blocksMousePickupByPause(), "reward alone still blocks pickup");
                PauseManager.setRewardCommitPending(false);
            }
            check(PauseManager.isPaused() && !PauseManager.blocksMousePickupByPause(),
                "release order preserves manual permission " + rewardFirst);
        }
        setBase(false);
    }

    private static function throwPauseWatchError():Void {
        throw new Error("synthetic_watch_error");
    }

    private static function countPauseWatchNotice():Void {
        _watchSeen++;
    }

    private static function acquireReentrantLease(nv:Boolean):Void {
        if (!nv && _reentrantLease == null) {
            _reentrantLease = PauseManager.lease(true, "reentrant_owner");
        }
    }

    private static function throwRemoveListenerError():Void {
        throw new Error("removeListener_boom");
    }

    private static function noopLoaderMethod():Void {
    }

    private static function throwUnloadClipError():Void {
        _unloadCalls++;
        throw new Error("unloadClip_boom");
    }

    private static function testPauseWatchAndCleanupResilience():Void {
        // 1. PauseManager: throwing subscriber must not poison _dispatching or block peers.
        setBase(false);
        _watchSeen = 0;
        var badSub:String = PauseManager.subscribe(throwPauseWatchError, null);
        var goodSub:String = PauseManager.subscribe(countPauseWatchNotice, null);
        PauseManager.set(true, "manual");
        PauseManager.set(false, "manual");
        PauseManager.unsubscribe(badSub);
        PauseManager.unsubscribe(goodSub);
        check(_watchSeen == 2 && !PauseManager.isPaused(), "throwing pause subscriber isolates error and keeps notifications alive");

        // 2. PauseManager: synchronous reentrant lease during release must keep effective pause true,
        // and releasing the reentrant lease later must restore false.
        _reentrantLease = null;
        var reSub:String = PauseManager.subscribe(acquireReentrantLease, null);
        var firstLease:String = PauseManager.lease(true, "initial_owner");
        PauseManager.releaseLease(firstLease);
        PauseManager.unsubscribe(reSub);
        check(_reentrantLease != null && PauseManager.isPaused() && PauseManager.diagnostics().total == 1,
            "reentrant lease during release preserves effective pause");
        PauseManager.releaseLease(_reentrantLease);
        _reentrantLease = null;
        check(!PauseManager.isPaused() && PauseManager.diagnostics().total == 0,
            "releasing reentrant lease restores unpaused state");

        // 3. CutsceneService: removeListener throw must not leak retired queue or animation lease;
        // unloadClip throw while target stays alive must hold lease without dropping queue or replaying cleanup.
        var cls:Object = CutsceneService;
        var hadRetired:Boolean = cls["_retired"] != null;
        if (!hadRetired) cls["_retired"] = [];
        var tickFn:Function = cls["tick"];
        var remLease:String = PauseManager.leaseLegacyAnimation("animation");
        var remClip:MovieClip = _root.createEmptyMovieClip("__csTestRemErr", _root.getNextHighestDepth());
        var remSession:Object = {
            name: "__csTestRemErr", leaseId: remLease, cleanupPhase: 0, terminal: true,
            listener: {},
            loader: { removeListener: throwRemoveListenerError, unloadClip: noopLoaderMethod }
        };
        cls["_retired"].push(remSession);
        tickFn();
        check(pending() == 1 && remSession.cleanupPhase == 1 && _root.__csTestRemErr == undefined,
            "removeListener throw still cleans target and queues lease retirement");
        tickFn();
        check(pending() == 0 && !PauseManager.isPaused(),
            "removeListener throw retires animation lease on next frame");

        _unloadCalls = 0;
        var holdLease:String = PauseManager.leaseLegacyAnimation("animation");
        var peerLease:String = PauseManager.leaseLegacyAnimation("animation");
        var holdClip:MovieClip = _root.createEmptyMovieClip("__csTestUnloadErr", _root.getNextHighestDepth());
        var holdSession:Object = {
            name: "__csTestUnloadErr", leaseId: holdLease, cleanupPhase: 0, terminal: true,
            listener: {},
            loader: { removeListener: noopLoaderMethod, unloadClip: throwUnloadClipError }
        };
        var peerSession:Object = {
            name: "__csTestPeerMissing", leaseId: peerLease, cleanupPhase: 0, terminal: true,
            listener: {},
            loader: { removeListener: noopLoaderMethod, unloadClip: noopLoaderMethod }
        };
        cls["_retired"].push(holdSession);
        cls["_retired"].push(peerSession);
        tickFn();
        check(holdSession.cleanupPhase == -1 && peerSession.cleanupPhase == 1 && pending() == 2 && PauseManager.isPaused(),
            "unloadClip throw keeps live target session bounded without dropping peer retired session");
        tickFn();
        check(_unloadCalls == 1 && pending() == 1 && holdSession.cleanupPhase == -1 && PauseManager.isPaused()
            && PauseManager.diagnostics().total == 1,
            "bounded failed cleanup does not replay unloadClip per frame while peer lease retires");
        holdClip.removeMovieClip();
        tickFn();
        check(holdSession.cleanupPhase == 1 && pending() == 1,
            "once stuck target leaves stage, held session advances to retirement");
        tickFn();
        check(pending() == 0 && !PauseManager.isPaused(),
            "held session retires animation lease cleanly after target disappears");
        _unloadCalls = 0;
        if (!hadRetired) cls["_retired"] = null;
        setBase(false);
    }

    private static function testMotionCatalog(requests:Array):Void {
        var cls:Object = CutsceneService;
        var keys:Object = org.flashNight.arki.key.KeyManager;
        var policy:Object = org.flashNight.arki.input.IsolatedInputPolicy;
        var dialogue:Object = org.flashNight.arki.dialogue.NativeDialogueService;
        var saved:Object = {reader:cls["_readKey"], consumed:cls["_consumedSkipKey"], cache:keys["keySettingsCache"],
            input:_root.GameInput, present:policy["_present"], dialogue:dialogue["_session"],
            shadow:_root.是否阴影, tip:_root.最上层发布文字提示};
        _root.GameInput = {};
        policy["_present"] = false;
        dialogue["_session"] = null;
        keys["keySettingsCache"] = {互动键:69};
        var presses:Object = {};
        cls["_readKey"] = function(code:Number):Boolean { return presses[code] === true; };
        var tickFn:Function = cls["tick"];
        var tips:Array = [];
        _root.最上层发布文字提示 = function(value:String):Void { tips.push(value); };
        _root.是否阴影 = true;
        check(!CutsceneService.isMotionMovie("FakeStageClear") && !CutsceneService.isMotionMovie("修理大学章节")
            && !CutsceneService.isMotionMovie("../movie_gk_8_2"), "interactive, chapter and path aliases stay legacy");
        var names:Array = ["movie_gk_1_1", "movie_gk_8_2", "movie_gk_9_4", "movie_gk_11_4", "movie_gk_15_5",
            "movie_gk_17_1", "movie_gk_21_4", "movie_gk_21_5", "movie_gk_22_5", "movie_gk_24_1",
            "movie_avp_1_3", "movie_avp_1_5", "movie_avp_1_7", "movie_avp_1_14", "电子战过场", "故障转场"];
        for (var i:Number = 0; i < names.length; i++) {
            requests.length = 0;
            var name:String = names[i];
            CutsceneService.play("flashswf/movies/" + name + ".swf", i >= 14);
            var data:Object = requests[0].payload.initData;
            check(data.v == 2 && data.movie === name && data.paused && data.shadow === (i == 3)
                && active().spaceSkips === (i >= 10 && i < 14), "motion policy " + name);
            if (data == null) { CutsceneService.cancelActive(); continue; }
            requests[0].cb({success:true, accepted:true, presentationId:data.presentationId, sceneId:data.sceneId});
            tickFn();
            tickFn();
            check(requests.length == 2 && requests[1].payload.cmd == "hint" && requests[1].payload.initData.hint.length > 0,
                "single native skip hint " + name);
            if (i == 12) {
                active().began = getTimer() - 12050;
                tickFn();
                check(active().admitted && PauseManager.isPaused(), "AVP startup allowance exceeds fixed 12 seconds");
                active().began = getTimer() - 19000;
                tickFn();
                check(active() == null && requests[2].payload.cmd == "cancel", "AVP total timeout cancels once");
            } else if (i == 10) {
                _root.gameCommands.stageMotionClick({presentationId:data.presentationId, sceneId:"stale"});
                dialogue["_session"] = {active:true};
                tickFn();
                _root.gameCommands.stageMotionClick(data);
                check(active().admitted && requests[2].payload.initData.hint == "", "dialogue masks AVP and clears hint");
                dialogue["_session"] = null;
                tickFn();
                _root.gameCommands.stageMotionClick(data);
                check(active() == null && requests[4].payload.cmd == "cancel", "fresh AVP click releases only current movie");
            } else if (i == 11) {
                presses[32] = true;
                tickFn();
                check(active() == null && CutsceneService.blocksWorldInteraction(), "AVP Space consumes press until release");
                presses[32] = false;
                tickFn();
            } else {
                _root.gameCommands.stageMotionClick(data);
                if (i < 10) check(active().admitted, "non AVP click ignored " + name);
            }
            data.reason = "ended";
            _root.gameCommands.stageMotionClosed(data);
            _root.gameCommands.stageMotionClosed(data);
            check(active() == null && !PauseManager.isPaused() && !CutsceneService.blocksWorldInteraction(),
                "exactly one motion release " + name);
        }
        check(tips.length == 1 && tips[0] == "按Enter或点击对话框进行对话", "tutorial natural tail once");
        CutsceneService.play("flashswf/movies/movie_gk_1_1.swf", false);
        CutsceneService.cancelActive();
        check(tips.length == 1, "tutorial cancellation is silent");
        requests.length = 0;
        CutsceneService.play("flashswf/movies/movie_gk_1_1.swf", false);
        var info:Object = requests[0].payload.initData;
        requests[0].cb({success:true, accepted:true, presentationId:info.presentationId, sceneId:info.sceneId});
        tickFn();
        presses[27] = true;
        tickFn();
        presses[27] = false;
        tickFn();
        check(tips.length == 2 && active() == null, "tutorial skip tail once");

        // 与现役 GameInput 一样，短按仅保留 Down 边沿，帧末 _readKey 已为 false。
        var cell:Object = {passiveActive:true, snapshot:{systemFrame:10}, edge:-1, admitted:true};
        cell.isInputCurrent = function():Boolean { return true; };
        cell.isInputAdmitted = function():Boolean { return this.admitted; };
        cell.hasKeyDownEdge = function(vk:Number):Boolean { return vk === this.edge; };
        _root.GameInput = cell;
        var taps:Array = [69, 13, 27, 88];
        for (var tapIndex:Number = 0; tapIndex < taps.length; tapIndex++) {
            var tap:Number = taps[tapIndex];
            keys["keySettingsCache"] = {互动键:tap == 88 ? 88 : 69};
            requests.length = 0;
            CutsceneService.play("flashswf/movies/movie_gk_8_2.swf", true);
            var tapData:Object = requests[0].payload.initData;
            requests[0].cb({success:true, accepted:true, presentationId:tapData.presentationId, sceneId:tapData.sceneId});
            cell.snapshot.systemFrame++;
            cell.edge = tap;
            dialogue["_session"] = {terminal:false};
            tickFn();
            dialogue["_session"] = null;
            tickFn();
            check(active() != null, "dialogue edge cannot be reused after close " + tap);
            cell.snapshot.systemFrame++;
            cell.admitted = false;
            tickFn();
            check(active() != null, "unadmitted motion edge ignored " + tap);
            cell.admitted = true;
            cell.snapshot.systemFrame++;
            tickFn();
            check(active() == null && !PauseManager.isPaused(), "passive Down+Up skips motion once " + tap);
            cell.edge = -1;
            tickFn();
            check(!CutsceneService.blocksWorldInteraction(), "tap leaves no held key " + tap);
        }
        keys["keySettingsCache"] = {互动键:69};
        _root.GameInput = {};

        // 进图临时租约只在本地接管后归还。Host 的拒绝不得丢失本图身份或产生第二次回退。
        requests.length = 0;
        var entry:Object = {};
        var path:String = "flashswf/movies/movie_gk_8_2.swf";
        check(CutsceneService.requiresPause(path, false)
            && !CutsceneService.requiresPause("flashswf/movies/故障转场.swf", false),
            "entry hold uses implicit movie policy and keeps passive glitch passive");
        var accepted:Boolean = CutsceneService.play(path, false, entry);
        check(accepted && active().entryGate === entry && PauseManager.isPaused(), "entry lease before host reply");
        var request:Object = requests[0];
        request.cb({success:false});
        var legacy:Object = active();
        check(legacy != null && legacy.motion !== true && legacy.entryGate === entry
            && legacy.leaseId != null && PauseManager.diagnostics().total == 1,
            "rejected entry retains exactly the legacy lease and entry owner");
        request.cb({success:false});
        _root.gameCommands.stageMotionClosed(request.payload.initData);
        check(active() === legacy, "late reject and close cannot replace fallback");
        CutsceneService.cancelActive();
        tickFn();
        tickFn();
        check(active() == null && !PauseManager.isPaused(), "fallback cleanup releases entry");
        requests.length = 0;
        CutsceneService.play(path, true, entry);
        var opened:Object = requests[0].payload.initData;
        requests[0].cb({success:true, accepted:true, presentationId:opened.presentationId, sceneId:opened.sceneId});
        _root.gameCommands.stageMotionClosed({presentationId:opened.presentationId, sceneId:opened.sceneId, reason:"interrupted"});
        check(active() == null && !PauseManager.isPaused(), "painted interruption never replays legacy");
        CutsceneService.cancelActive();
        _root.是否阴影 = saved.shadow;
        _root.最上层发布文字提示 = saved.tip;
        _root.GameInput = saved.input;
        cls["_readKey"] = saved.reader;
        cls["_consumedSkipKey"] = saved.consumed;
        policy["_present"] = saved.present;
        dialogue["_session"] = saved.dialogue;
        keys["keySettingsCache"] = saved.cache;
    }

    private static function testFrontlineRecord():Void {
        var oldServer:Object = _root.server;
        var oldCommands:Object = _root.gameCommands;
        var oldSound:Object = _root.soundEffectManager;
        var audioIds:Array = [];
        var transport:Object = {isSocketConnected:true};
        transport.sendTaskToNode = function(task:String, data:Object, extra:Object):Boolean {
            if (task != "audio") return false;
            audioIds.push(data.requestId);
            return true;
        };
        AudioBridge._resetForTests();
        AudioBridge._setTransportForTests(transport);
        AudioBridge.handleAudioReady({task:"audio_ready",wireRevision:2,
            audioSessionId:"01234567-89ab-4cde-8f01-23456789abcd",audioReadyGeneration:"42",
            deviceGeneration:"9",loaded:0,failed:0,overrides:0,
            capabilityDigest:"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"});
        _root.gameCommands = {};
        _root.soundEffectManager = {getGlobalVolume:function():Number { return 32; }};
        var requests:Array = [];
        _root.server = {isSocketConnected:true, sendTaskWithCallback:function(task:String, payload:Object,
                extra:Object, cb:Function, ms:Number):Void {
            requests.push({payload:payload, cb:cb});
        }};
        var cls:Object = CutsceneService;
        var tickFn:Function = cls["tick"];
        var pickup:Object = new org.flashNight.arki.scene.StageEvent({EventName:"Pickup", Parameter:"资料",
            Animation:{Film:"frontline-record"}});
        pickup.execute();
        var first:Object = requests[0].payload.initData;
        check(pickup.isDestroyed && first.film == "frontline-record" && first.volume == 32 && PauseManager.isPaused()
            && CutsceneService.blocksWorldInteraction(), "film pickup holds pause before admission");
        CutsceneService.playFrontlineRecord();
        check(requests.length == 1 && active() == null, "duplicate film cannot open a second panel or SWF");
        check(audioIds.length == 0, "no BGM pause before film admission");
        var ack:Object = {success:true, accepted:true, presentationId:first.presentationId, sceneId:first.sceneId};
        requests[0].cb(ack);
        requests[0].cb(ack);
        check(audioIds.length == 1 && audioIds[0].substr(audioIds[0].length-8) == ".acquire", "one film BGM lease per admission");
        check(cls["_film"].admitted === true, "matching admission accepted");
        var other:String = PauseManager.lease(true, "dialogue");
        _root.gameCommands.stageFilmClosed({presentationId:first.presentationId, sceneId:"old"});
        check(cls["_film"] != null, "wrong scene cannot end film");
        _root.gameCommands.stageFilmClosed(first);
        _root.gameCommands.stageFilmClosed(first);
        check(PauseManager.isPaused() && cls["_film"] == null, "duplicate film end retains other owner");
        check(audioIds.length == 2 && audioIds[1] == audioIds[0].substr(0, audioIds[0].length-8) + ".release",
            "natural end releases matching film BGM once");
        PauseManager.releaseLease(other);
        check(!PauseManager.isPaused(), "normal film end releases only movie lease");
        CutsceneService.playFrontlineRecord();
        _root.gameCommands.stageFilmClosed(first);
        check(PauseManager.isPaused(), "old film callback cannot end current film");
        var second:Object = requests[1].payload.initData;
        requests[1].cb({success:true, accepted:true, presentationId:second.presentationId, sceneId:second.sceneId});
        CutsceneService.cancelActive();
        check(audioIds.length == 4 && audioIds[3] == audioIds[2].substr(0, audioIds[2].length-8) + ".release"
            && audioIds[2] != audioIds[0], "scene cancellation releases only its own BGM");
        check(!PauseManager.isPaused() && requests[2].payload.cmd == "cancel" &&
            requests[2].payload.initData.presentationId == requests[1].payload.initData.presentationId,
            "teardown cancels exact presentation");
        CutsceneService.playFrontlineRecord();
        requests[3].cb({success:false});
        check(!PauseManager.isPaused(), "rejected admission unblocks play");
        CutsceneService.playFrontlineRecord();
        cls["_film"].began -= 6100;
        tickFn();
        check(!PauseManager.isPaused(), "admission timeout releases movie");
        CutsceneService.playFrontlineRecord();
        _root.server.isSocketConnected = false;
        tickFn();
        check(!PauseManager.isPaused() && !CutsceneService.blocksWorldInteraction(), "film disconnect releases pause and input");
        _root.server.isSocketConnected = true;
        requests.length = 0;
        CutsceneService.play("flashswf/movies/movie_gk_21_5.swf", true);
        var motion:Object = requests[0].payload.initData;
        check(requests[0].payload.panel == "stage-motion" && motion.movie == "movie_gk_21_5"
            && motion.paused && PauseManager.isPaused() && CutsceneService.blocksWorldInteraction(),
            "general acquires pause before motion admission");
        requests[0].cb({success:true, accepted:true, presentationId:motion.presentationId, sceneId:motion.sceneId});
        _root.gameCommands.stageMotionClosed({presentationId:motion.presentationId, sceneId:"stale"});
        check(active().admitted && PauseManager.isPaused(), "wrong scene cannot end motion");
        CutsceneService.play("flashswf/movies/movie_gk_15_5.swf", false);
        _root.gameCommands.stageMotionClosed(motion);
        check(requests[1].payload.cmd == "cancel" && requests[2].payload.initData.paused
            && PauseManager.isPaused(), "late end cannot release implicit park lease");
        _root.gameCommands.stageMotionClosed(requests[2].payload.initData);
        check(!PauseManager.isPaused() && !CutsceneService.blocksWorldInteraction(), "motion end releases controls");
        CutsceneService.play("flashswf/movies/故障转场.swf", false);
        check(active().motion && !PauseManager.isPaused() && !CutsceneService.blocksWorldInteraction(),
            "passive glitch does not consume world controls");
        CutsceneService.cancelActive();
        CutsceneService.play("flashswf/movies/故障转场.swf", true);
        check(PauseManager.isPaused(), "authored pause on glitch");
        _root.server.isSocketConnected = false;
        tickFn();
        check(!PauseManager.isPaused() && active() == null, "motion disconnect releases pause");
        _root.server.isSocketConnected = true;
        testMotionCatalog(requests);
        _root.server = oldServer;
        _root.gameCommands = oldCommands;
        check(audioIds.length == 4, "rejection, timeout and lost connection before admission leave music alone");
        AudioBridge._resetForTests();
        _root.soundEffectManager = oldSound;
    }

    public static function runAllTests():Void {
        PauseManager.install();
        _saved = {};
        for (var i:Number = 0; i < _rootKeys.length; i++) _saved[_rootKeys[i]] = _root[_rootKeys[i]];
        _oldContext = NativeInteractionContext;
        _teardowns = [];
        _global.org.flashNight.arki.interaction.NativeInteractionContext = {
            getSceneId: function():String { return CutsceneServiceTest.sceneId; },
            onSceneTeardown: function(fn:Function):Void { CutsceneServiceTest._teardowns.push(fn); }
        };
        _root.最上层发布文字提示 = function():Void {};
        _root.获得翻译 = function(text:String):String { return text; };
        _root.createEmptyMovieClip("外部动画加载壳mc", _root.getNextHighestDepth());
        _root.外部动画加载壳mc.swapDepths(-100);
        testPauseFlows();
        testMousePickupPause();
        testPauseWatchAndCleanupResilience();
        testFrontlineRecord();
        _cases = [
            {asset:"movie_gk_15_5", mode:"dialogue_first", natural:true},
            {asset:"movie_gk_15_5", mode:"movie_first"},
            {asset:"movie_gk_15_5", mode:"base_true"},
            {asset:"movie_avp_1_3"}, {asset:"movie_avp_1_5"},
            {asset:"movie_avp_1_7"}, {asset:"movie_avp_1_14"},
            {asset:"movie_gk_1_1"}, {asset:"movie_gk_8_2"}, {asset:"movie_gk_9_4"},
            {asset:"movie_gk_11_4"}, {asset:"movie_gk_17_1"},
            {asset:"movie_gk_21_4"}, {asset:"movie_gk_21_5"},
            {asset:"movie_gk_22_5", implicit:true}, {asset:"movie_gk_24_1", implicit:true},
            {asset:"故障转场"}, {asset:"电子战过场"},
            {asset:"movie_gk_15_5", mode:"native_unload"},
            {asset:"movie_gk_15_5", mode:"onUnload_write"},
            {asset:"movie_gk_15_5", mode:"native_remove"},
            {asset:"movie_gk_15_5", mode:"replace_pending"},
            {asset:"movie_gk_15_5", mode:"cancel_pending"},
            {asset:"movie_gk_15_5", mode:"replace_loaded"},
            {asset:"movie_gk_15_5", mode:"alias_missing"},
            {asset:"movie_gk_15_5", mode:"scene"},
            {asset:"movie_gk_15_5", mode:"parent_rebuild"},
            {asset:"__cutscene_missing_fixture__", mode:"load_error"},
            {asset:"故障转场", mode:"unmanaged"}
        ];
        _watch = _root.createEmptyMovieClip("__cutsceneTest", _root.getNextHighestDepth());
        _watch.onEnterFrame = tick;
        nextCase();
    }

    private static function nextCase():Void {
        _index++;
        if (_index >= _cases.length) { finishTests(); return; }
        _case = _cases[_index];
        _ticks = 0;
        _phase = 0;
        _dialogue = null;
        setBase(_case.mode == "base_true");
        _expectedDepth = _root.外部动画加载壳mc.getDepth();
        CutsceneService.play("../flashswf/movies/" + _case.asset + ".swf", _case.mode != "unmanaged" && !_case.implicit);
        _session = active();
        if (_case.mode == "unmanaged") {
            check(_session == null && !PauseManager.isPaused(), "unregistered neutral movie preserves direct load path");
        } else {
            check(_session != null && PauseManager.isPaused(), _case.asset + " acquired pause before first frame");
        }
        if (_case.mode == "cancel_pending") {
            CutsceneService.cancelActive();
            check(active() == null && _root.外部动画加载壳mc.getDepth() == _expectedDepth, "cancel before load keeps authored layer unchanged");
            _phase = 1;
        }
        if (_case.mode == "replace_pending") {
            _stale = _session;
            CutsceneService.play("../flashswf/movies/movie_gk_11_4.swf", true);
            _session = active();
            check(_stale !== _session && _stale.name != _session.name, "pending replacement gets unique display path and object session");
            _stale.listener.onLoadError(_stale.target, "test_late", 0);
            _stale.listener.onLoadInit(_session.target);
            check(active() === _session && PauseManager.isPaused(), "stale error/init cannot end replacement");
        }
    }

    private static function tick():Void {
        if (_finished) return;
        if (++_ticks > 450) {
            check(false, "case timeout " + _index + " " + _case.asset + " mode=" + _case.mode);
            CutsceneService.cancelActive();
            if (_dialogue != null) { PauseManager.releaseLease(_dialogue); _dialogue = null; }
            _phase = 2;
            _case.mode = "timed_out";
            _index = _cases.length;
        }
        if (_case.mode == "unmanaged") {
            var holder:MovieClip = _root.外部动画加载壳mc;
            if (_phase == 0 && holder._totalframes > 1) {
                check(!PauseManager.isPaused(), "neutral first frame does not introduce a pause");
                holder.gotoAndPlay(holder._totalframes);
                _phase = 1;
                _ticks = 0;
            } else if (_phase == 1 && _ticks >= 4) {
                check(!PauseManager.isPaused(), "neutral last frame preserves pause state");
                nextCase();
            }
            return;
        }
        if (_case.mode == "load_error") {
            if (active() == null && pending() == 0) {
                check(!PauseManager.isPaused(), "missing SWF releases pause and terminates its session");
                nextCase();
            }
            return;
        }
        if (_ticks == 20 && _phase == 0) {
            trace("[LOAD_DIAG] url=" + _session.target._url + " frames=" + _session.target._totalframes + " bytes=" + _session.target.getBytesLoaded() + " initialized=" + _session.initialized + " terminal=" + _session.terminal + " name=" + _session.name + " preparing=" + _session.preparing);
        }
        if (_phase == 0 && _session.terminal && pending() == 0) {
            check(false, "movie ended before initialization " + _case.asset + " holder=" + _session.holder._name + " target=" + _session.target._name + " reason=" + _session.endReason + " accepted=" + _session.loadAccepted);
            _index = _cases.length;
            finishTests();
            return;
        }
        if (_phase == 3 && _ticks >= 3) {
            check(active() === _session && _root.外部动画加载壳mc._name == _session.holderName && PauseManager.isPaused(), "lost public alias repairs without cancelling live movie");
            _session.target.gotoAndPlay(_session.target._totalframes);
            _phase = 1;
        }
        if (_phase == 0 && _session.initialized) loadedCase();
        if (_phase == 1 && active() == null && pending() == 0) endedCase();
        if (_phase == 2 && pending() == 0) nextCase();
    }

    private static function loadedCase():Void {
        var target:MovieClip = _session.target;
        if (!_testedMovies[_case.asset]) { _testedMovies[_case.asset] = true; _testedCount++; }
        check(target._totalframes > 1 && target._parent === _root && target.getDepth() == _session.layerDepth && _session.layerDepth == _expectedDepth, _case.asset + " loaded existing timeline at original layer and parent");
        check(PauseManager.isPaused(), _case.asset + " first-frame legacy pause is held");
        _phase = 1;
        if (_case.mode == "dialogue_first" || _case.mode == "movie_first" || _case.mode == undefined) {
            _dialogue = PauseManager.lease(true, "dialogue");
        }
        if (_case.mode == "dialogue_first") {
            PauseManager.releaseLease(_dialogue);
            _dialogue = null;
            check(PauseManager.isPaused(), "fast E completion leaves natural Rock Park movie paused until actual end");
        }
        if (_case.mode == "replace_loaded") {
            _stale = _session;
            CutsceneService.play("../flashswf/movies/movie_gk_11_4.swf", true);
            _session = active();
            _stale.listener.onLoadInit(_session.target);
            _stale.listener.onLoadError(_stale.target, "test_late", 0);
            check(_session !== _stale && active() === _session && PauseManager.isPaused(), "loaded movie replacement isolates late callbacks and keeps pause");
            _case.mode = "replacement_final";
            _phase = 0;
            _ticks = 0;
            return;
        }
        if (_case.mode == "alias_missing") {
            delete _root.外部动画加载壳mc;
            _phase = 3;
            _ticks = 0;
            return;
        }
        if (_case.mode == "onUnload_write") {
            target.onUnload = function():Void {
                CutsceneServiceTest._unloadCalls++;
                _root.暂停 = true;
            };
            _session.listener.onLoadInit(target);
        }
        if (_case.mode == "scene") {
            for (var i:Number = 0; i < _teardowns.length; i++) _teardowns[i].call(null);
            sceneId = "cutscene.test.2";
            check(active() == null, "scene teardown marks old movie terminal before scene rotation");
        } else if (_case.mode == "parent_rebuild") {
            _root.外部动画加载壳mc.removeMovieClip();
            _root.外部动画加载壳mc = _root.createEmptyMovieClip("外部动画加载壳mc", _root.getNextHighestDepth());
        } else if (_case.mode == "native_unload") {
            // 绕过实例方法，实际调用 native 原型，验证 root ticker / onUnload 兜底。
            MovieClip.prototype.unloadMovie.call(target);
        } else if (_case.mode == "native_remove") {
            delete target.onUnload;
            target.swapDepths(_root.getNextHighestDepth());
            MovieClip.prototype.removeMovieClip.call(target);
        } else if (!_case.natural) {
            target.gotoAndPlay(target._totalframes);
        }
    }

    private static function endedCase():Void {
        if (_case.mode == "onUnload_write") check(_unloadCalls == 1, "existing onUnload handler runs exactly once under legacy guard");
        if (_dialogue != null) {
            check(PauseManager.isPaused(), _case.asset + " actual tail cannot release remaining dialogue claim");
            PauseManager.releaseLease(_dialogue);
            _dialogue = null;
        }
        check(PauseManager.isPaused() == (_case.mode == "base_true"), _case.asset + " terminal state restores original pause mode=" + _case.mode);
        check(_root[_session.name] == undefined, _case.asset + " retired unique clip is removed");
        if (_case.mode != "parent_rebuild") check(_root.外部动画加载壳mc.getDepth() == _expectedDepth, _case.asset + " blank shell returns to original layer");
        if (_case.mode == "replacement_final") check(_root[_stale.name] == undefined && _stale.terminal, "loaded replacement removes only its retired predecessor");
        if (_case.mode == "parent_rebuild") {
            _stale = _session;
            CutsceneService.play("../flashswf/movies/movie_gk_11_4.swf", true);
            var replacement:Object = active();
            _stale.listener.onLoadError(_stale.target, "test_late", 0);
            check(active() === replacement && PauseManager.isPaused(), "same parent path reconstruction cannot rebind old session to new movie");
            CutsceneService.cancelActive();
            _phase = 2;
            return;
        }
        nextCase();
    }

    private static function finishTests():Void {
        _finished = true;
        delete _watch.onEnterFrame;
        _watch.removeMovieClip();
        _root.外部动画加载壳mc.removeMovieClip();
        _global.org.flashNight.arki.interaction.NativeInteractionContext = _oldContext;
        for (var i:Number = 0; i < _rootKeys.length; i++) _root[_rootKeys[i]] = _saved[_rootKeys[i]];
        trace("CutsceneServiceTest Existing Movies Tested: " + _testedCount);
        trace("CutsceneServiceTest Tests Passed: " + _passed);
        trace("CutsceneServiceTest Tests Failed: " + _failed);
        _root.cutsceneFocusedComplete();
    }
}
