import org.flashNight.arki.pause.PauseManager;
import org.flashNight.arki.audio.AudioBridge;
import org.flashNight.arki.interaction.NativeInteractionContext;
import org.flashNight.arki.dialogue.NativeDialogueService;
import org.flashNight.arki.key.KeyManager;
import org.flashNight.arki.input.IsolatedInputPolicy;

/**
 * 旧过场的统一暂停责任与生命周期。素材仍可裸写暂停/自行卸载。
 * 每次装载使用不复用的根实例名；会话身份只用普通对象，避免 AVM1 同路径重绑。
 * 回调由类方法创建，不能捕获会被卸载的 asLoader 帧脚本局部变量。
 */
class org.flashNight.arki.scene.CutsceneService {
    private static var _installed:Boolean = false;
    private static var _sequence:Number = 0;
    private static var _shellSequence:Number = 0;
    private static var _shellDepth:Number;
    private static var _holder:MovieClip = null;
    private static var _active:Object = null;
    private static var _film:Object = null;
    private static var _retired:Array = null;
    private static var _watch:MovieClip = null;
    private static var _readKey:Function = Key.isDown;
    private static var _consumedSkipKey:Number = NaN;

    // 逐个核对过根时间轴与嵌套脚本：没有必须顺序执行的中途业务事件。
    // 只开放这些素材的原尾帧；帧数变化须重新审查，不猜测新素材的结束位置。
    private static var _skipTails:Object = {
        movie_avp_1_3: 171, movie_avp_1_5: 239,
        movie_avp_1_7: 344, movie_avp_1_14: 210,
        movie_gk_1_1: 214, movie_gk_8_2: 147,
        movie_gk_9_4: 109, movie_gk_11_4: 191,
        movie_gk_15_5: 169, movie_gk_17_1: 156,
        movie_gk_21_4: 163, movie_gk_21_5: 96,
        movie_gk_22_5: 143, movie_gk_24_1: 170,
        故障转场: 19, 电子战过场: 102
    };

    // 已核对的旧素材会在首帧裸写 true，部分 XML 没有 Pause 字段。
    // 未登记且未显式请求暂停的素材，继续使用原壳的 loadMovie 路径。
    private static var _legacyPause:Object = {
        movie_avp_1_3: true, movie_avp_1_5: true,
        movie_avp_1_7: true, movie_avp_1_14: true,
        movie_gk_1_1: true, movie_gk_8_2: true,
        movie_gk_9_4: true, movie_gk_11_4: true,
        movie_gk_15_5: true, movie_gk_17_1: true,
        movie_gk_21_4: true, movie_gk_21_5: true,
        movie_gk_22_5: true, movie_gk_24_1: true
    };

    public static function pauseDiagnostics():Object {
        var first:Object = _retired[0];
        return {activeLease:_active.leaseId, preparing:_active.preparing === true,
            retired:_retired == null ? 0 : _retired.length, firstRetiredLease:first.leaseId,
            firstCleanupPhase:first.cleanupPhase};
    }

    private static function install():Void {
        if (_installed) return;
        _installed = true;
        _retired = [];
        NativeInteractionContext.onSceneTeardown(onSceneTeardown);
    }

    private static function assetName(path:String):String {
        var clean:String = path.split("?")[0].split("#")[0];
        clean = clean.split("\\").join("/");
        var parts:Array = clean.split("/");
        var name:String = String(parts[parts.length - 1]);
        if (name.substr(-4).toLowerCase() == ".swf") name = name.substr(0, name.length - 4);
        return name;
    }

    public static function isMotionMovie(name:String):Boolean {
        return _skipTails.hasOwnProperty(name) && typeof _skipTails[name] == "number";
    }

    public static function requiresPause(path:String, requestPause:Boolean):Boolean {
        if (requestPause) return true;
        if (path == null || path == "") return false;
        var name:String = assetName(path);
        return name == "修理大学章节" || _legacyPause[name] === true;
    }

    // 只确认本次请求的本地接管。异步 Host 接纳、首帧和自然结束各有独立边界。
    public static function play(path:String, requestPause:Boolean, entryGate:Object):Boolean {
        install();
        cancelActive();
        if (path == undefined || path == "") return false;
        var name:String = assetName(path);
        var paused:Boolean = requiresPause(path, requestPause);
        if (path == "flashswf/movies/" + name + ".swf" && isMotionMovie(name)) {
            var s:Object = beginMotion(path, name, paused, entryGate);
            if (s != null) return s.fallbackAccepted === true
                || (isActive(s) && (!paused || s.leaseId != null));
        }
        return playLegacy(path, requestPause, entryGate);
    }

    private static function playLegacy(path:String, requestPause:Boolean, entryGate:Object):Boolean {
        var holder:MovieClip = getHolder();
        if (holder == undefined || holder._name == undefined || path == undefined || path == "") return false;
        var name:String = assetName(path);
        // Chapters share the managed lifetime/input gate, while retaining their own page controls.
        var bookChapter:Boolean = name == "修理大学章节";
        if (!bookChapter && !requestPause && _legacyPause[name] !== true) {
            holder._visible = true;
            holder.loadMovie(path);
            return true;
        }

        // 保留原素材的 root / parent 拓扑。被 unload 的壳不能再作 MCL 目标的父层。
        // 独占根实例与壳交换深度，播放结束时还原，壳的占位图形保持隐藏。
        holder = replaceHolder(holder);
        if (holder == null) return false;
        var clipName:String = "__cutscene_" + (++_sequence);
        var session:Object = {
            name: clipName, holder: holder, holderName: holder._name, layerDepth: holder.getDepth(),
            target: null, path: path, preparing: true, bookChapter: bookChapter,
            tailFrame: bookChapter ? 1 : _skipTails[name], skipAllowed: false, skipRequested: false,
            skipKey: NaN, skipWasDown: true, escWasDown: true, enterWasDown: true, enterHoldFrames: 0,
            spaceSkips: name.indexOf("movie_avp_") == 0,
            sceneId: NativeInteractionContext.getSceneId(), terminal: false,
            initialized: false, leaseId: PauseManager.leaseLegacyAnimation("animation"),
            entryGate:entryGate, loader: new MovieClipLoader(), cleanupPhase: 0
        };
        _active = session;
        if (entryGate != null) entryGate.awaitPaint = true;
        session.listener = makeListener(session);
        session.loader.addListener(session.listener);
        ensureWatch();
        return isActive(session) && session.leaseId != null;
    }

    // The host only paints pixels. Pause, key edges, dialogue priority and scene lifetime stay here.
    private static function beginMotion(path:String, name:String, paused:Boolean, entryGate:Object):Object {
        var server:Object = _root.server;
        if (!paused && name != "故障转场") return null;
        if (server.isSocketConnected !== true || typeof server.sendTaskWithCallback != "function") return null;
        if (_root.gameCommands == undefined) _root.gameCommands = {};
        _root.gameCommands["stageMotionPresented"] = function(p:Object):Void {
            org.flashNight.arki.scene.CutsceneService.motionPresented(p);
        };
        _root.gameCommands["stageMotionClick"] = function(p:Object):Void {
            org.flashNight.arki.scene.CutsceneService.motionClick(p);
        };
        _root.gameCommands["stageMotionClosed"] = function(p:Object):Void {
            org.flashNight.arki.scene.CutsceneService.motionClosed(p);
        };
        var volume:Number = Number(_root.soundEffectManager.getGlobalVolume());
        if (!(volume >= 0 && volume <= 100)) volume = 50;
        var s:Object = {motion:true, entryGate:entryGate, paused:paused, path:path, sceneId:NativeInteractionContext.getSceneId(),
            movie:name, tailFrame:_skipTails[name], spaceSkips:name.indexOf("movie_avp_") == 0, spaceWasDown:true,
            deadlineMs:Math.ceil(_skipTails[name] * 1000 / 30) + 6500,
            presentationId:"motion:" + (++_sequence), name:"__motion_" + _sequence, began:getTimer(),
            terminal:false, admitted:false, skipAllowed:paused, skipKey:NaN, skipWasDown:true,
            escWasDown:true, enterWasDown:true, enterHoldFrames:0};
        if (paused) {
            s.leaseId = PauseManager.lease(true, "stage_motion");
            if (entryGate != null) entryGate.awaitPaint = true;
        }
        _active = s;
        ensureWatch();
        var data:Object = {v:2, movie:name, shadow:name == "movie_gk_11_4" && _root.是否阴影 == true, presentationId:s.presentationId, sceneId:s.sceneId,
            paused:paused, volume:Math.round(volume)};
        try {
            server.sendTaskWithCallback("panel_request", {panel:"stage-motion", source:"stage_cutscene",
                cmd:"open", initData:data}, null, motionAdmission(s), 3000);
        } catch (err) { endMotion(s, true, true); }
        return s;
    }

    private static function motionAdmission(s:Object):Function {
        return function(reply:Object):Void {
            if (!CutsceneService.isActive(s) || s.admitted) return;
            if (reply.success === true && reply.accepted === true && reply.presentationId === s.presentationId
                    && reply.sceneId === s.sceneId) s.admitted = true;
            else CutsceneService.endMotion(s, true, true);
        };
    }

    public static function motionPresented(p:Object):Void {
        var s:Object = _active;
        if (s == null || s.motion !== true || s.painted || p == null
                || s.presentationId !== p.presentationId || s.sceneId !== p.sceneId
                || s.sceneId !== NativeInteractionContext.getSceneId()) return;
        // 首帧可先于 open 的异步回包到达。已显示后不得因迟到拒绝而重播。
        s.painted = true;
        s.admitted = true;
        resolveEntry(s, "painted");
    }

    public static function motionClick(p:Object):Void {
        var s:Object = _active;
        if (s.motion !== true || !s.admitted || !s.spaceSkips || s.hintKey == null
                || s.presentationId !== p.presentationId || s.sceneId !== p.sceneId
                || s.sceneId !== NativeInteractionContext.getSceneId() || NativeDialogueService.hasActiveSession()
                || IsolatedInputPolicy.forbidsLegacyDrivers()
                || (_root.GameInput.passiveActive === true && !_root.GameInput.isInputAdmitted())) return;
        s.skipRequested = true;
        endMotion(s, true, false);
    }

    // Keep the translated, remappable skip hint in the same surface as the image.
    private static function setMotionHint(s:Object, text:String):Void {
        if (s.terminal || _root.server.isSocketConnected !== true) return;
        try {
            _root.server.sendTaskWithCallback("panel_request", {panel:"stage-motion", source:"stage_cutscene",
                cmd:"hint", initData:{v:2, presentationId:s.presentationId, sceneId:s.sceneId, hint:text}},
                null, function(reply:Object):Void {}, 3000);
        } catch (hintErr) {}
    }

    public static function motionClosed(p:Object):Void {
        var s:Object = _active;
        if (s.motion !== true || s.presentationId !== p.presentationId || s.sceneId !== p.sceneId) return;
        s.ended = p.reason === "ended" && s.admitted;
        s.cancelled = p.reason === "cancel" || p.reason === "replaced";
        endMotion(s, false, p.reason === "unavailable" && !s.painted);
    }

    private static function endMotion(s:Object, cancel:Boolean, fallback:Boolean):Void {
        if (!isActive(s)) return;
        s.terminal = true;
        _active = null;
        clearSkipHint(s);
        if (cancel && _root.server.isSocketConnected === true) {
            try {
                _root.server.sendTaskWithCallback("panel_request", {panel:"stage-motion", source:"stage_cutscene",
                    cmd:"cancel", initData:{v:2, presentationId:s.presentationId, sceneId:s.sceneId}},
                    null, function(reply:Object):Void {}, 3000);
            } catch (cancelErr) {}
        }
        // 旧 Host、未送达的首帧回执、提前跳过和现有播放看门狗都在这里收敛。
        // 在归还影片租约前续接 Start，避免对白尚未取得暂停时战斗先走一帧。
        try {
            if (s.cancelled || s.sceneId !== NativeInteractionContext.getSceneId()) {
                resolveEntry(s, "cancelled");
            } else if (fallback && !s.painted) {
                try {
                    s.fallbackAccepted = playLegacy(s.path, s.paused, s.entryGate);
                } catch (fallbackError) {
                    s.fallbackAccepted = false;
                }
                if (!s.fallbackAccepted) resolveEntry(s, "failed");
            } else {
                resolveEntry(s, "terminal");
            }
        } finally {
            if (s.paused) PauseManager.releaseLease(s.leaseId);
        }
        // The isolated AVM1 cannot run the tutorial's game-root tail action.
        if (s.movie == "movie_gk_1_1" && (s.ended || s.skipRequested)
                && s.sceneId === NativeInteractionContext.getSceneId() && typeof _root.最上层发布文字提示 == "function") {
            _root.最上层发布文字提示("按Enter或点击对话框进行对话");
        }
    }

    private static function getHolder():MovieClip {
        var holder:MovieClip = _root.外部动画加载壳mc;
        if (holder == undefined || holder._name == undefined) {
            // 根时间轴重新布置 authored 实例时，先撤去已失效的显式别名再解析。
            delete _root.外部动画加载壳mc;
            holder = _root.外部动画加载壳mc;
        }
        if ((holder == undefined || holder._name == undefined) && _holder != null && _holder._name != undefined) {
            holder = _holder;
            _root.外部动画加载壳mc = holder;
        }
        if ((holder == undefined || holder._name == undefined) && !isNaN(_shellDepth)) {
            holder = _root.createEmptyMovieClip("__cutsceneShell_" + (++_shellSequence), _root.getNextHighestDepth());
            holder.swapDepths(_shellDepth);
            _root.外部动画加载壳mc = holder;
        }
        _holder = holder;
        return holder;
    }

    private static function replaceHolder(old:MovieClip):MovieClip {
        _shellDepth = old.getDepth();
        var x:Number = old._x;
        var y:Number = old._y;
        var xs:Number = old._xscale;
        var ys:Number = old._yscale;
        // 卸载后的 MC 会保留 native 名称，却丢掉 script object。新壳必须换实际实例名，
        // 同名重建仍会重绑到旧状态；外部继续通过原中文成员别名访问。
        old.swapDepths(_root.getNextHighestDepth());
        old.unloadMovie();
        old.removeMovieClip();
        var holder:MovieClip = _root.createEmptyMovieClip("__cutsceneShell_" + (++_shellSequence), _root.getNextHighestDepth());
        if (holder == undefined) return null;
        holder.swapDepths(_shellDepth);
        holder._x = x;
        holder._y = y;
        holder._xscale = xs;
        holder._yscale = ys;
        holder._visible = false;
        _root.外部动画加载壳mc = holder;
        _holder = holder;
        return holder;
    }

    // 全屏影片不创建 MovieClip。拾取已由关卡完成，只持有本次演出的暂停。
    public static function playFrontlineRecord():Void {
        install();
        var server:Object = _root.server;
        if (_film != null || _active != null || _root._webPanelPauseLease != undefined
                || server.isSocketConnected !== true || typeof server.sendTaskWithCallback != "function") return;
        if (_root.gameCommands == undefined) _root.gameCommands = {};
        _root.gameCommands["stageFilmClosed"] = function(p:Object):Void {
            org.flashNight.arki.scene.CutsceneService.filmClosed(p);
        };
        var keyCode:Number = KeyManager.getKeySetting("互动键");
        if (!(keyCode > 0 && keyCode < 256)) keyCode = 69;
        var volume:Number = Number(_root.soundEffectManager.getGlobalVolume());
        if (!(volume >= 0 && volume <= 100)) volume = 50;
        var s:Object = {presentationId:"film:" + (++_sequence), sceneId:NativeInteractionContext.getSceneId(),
            leaseId:PauseManager.lease(true, "stage_film"), began:getTimer(), admitted:false, keyCode:keyCode};
        _film = s;
        ensureWatch();
        var data:Object = {v:1, film:"frontline-record", presentationId:s.presentationId,
            sceneId:s.sceneId, keyCode:keyCode, volume:Math.round(volume)};
        try {
            server.sendTaskWithCallback("panel_request", {panel:"stage-film", source:"stage_pickup",
                cmd:"open", initData:data}, null, filmAdmission(s), 5000);
        } catch (openError) { endFilm(s, true); }
    }

    private static function filmAdmission(s:Object):Function {
        return function(reply:Object):Void {
            if (CutsceneService._film !== s || s.admitted) return;
            if (reply.success !== true || reply.accepted !== true || reply.presentationId !== s.presentationId
                    || reply.sceneId !== s.sceneId) {
                CutsceneService.endFilm(s, true);
                return;
            }
            s.admitted = true;
            // Host 的 BGM 租约只恢复本次暂停的曲目，不改玩家音量或抢回换场后的新曲。
            s.bgmRequestId = AudioBridge.acquireBgmLease(null);
        };
    }

    public static function filmClosed(p:Object):Void {
        var s:Object = _film;
        if (s == null || p.presentationId !== s.presentationId || p.sceneId !== s.sceneId) return;
        if (p.reason === "skip" && (p.keyCode === s.keyCode || p.keyCode === 13 || p.keyCode === 27))
            _consumedSkipKey = p.keyCode;
        endFilm(s, false);
    }

    private static function endFilm(s:Object, cancel:Boolean):Void {
        if (s == null || _film !== s) return;
        _film = null;
        PauseManager.releaseLease(s.leaseId);
        if (s.bgmRequestId != null) AudioBridge.releaseBgmLease(s.bgmRequestId, null);
        if (cancel && _root.server.isSocketConnected === true) {
            try {
                _root.server.sendTaskWithCallback("panel_request", {panel:"stage-film", source:"stage_pickup",
                    cmd:"cancel", initData:{v:1, presentationId:s.presentationId, sceneId:s.sceneId}},
                    null, function(reply:Object):Void {}, 3000);
            } catch (cancelError) { trace("[StageFilm] cancel not delivered"); }
        }
    }

    public static function cancelActive():Void {
        if (_film != null) endFilm(_film, true);
        if (_active != null) {
            _active.cancelled = true;
            finish(_active);
        }
    }

    /** UI 互动下发前查询：受管动画和本次跳过的长按不传给门/拾取等场景互动。 */
    public static function blocksWorldInteraction():Boolean {
        return _root.gameworld.__entryMovieHeld === true || _film != null || (_active != null && _active.paused !== false) || (_retired != null && _retired.length > 0) || !isNaN(_consumedSkipKey);
    }

    public static function cancelPassiveInput():Void {
        _consumedSkipKey = NaN;
        if (_active != null) {
            _active.skipWasDown = false;
            _active.escWasDown = false;
            _active.spaceWasDown = true;
            _active.enterWasDown = false;
            _active.enterHoldFrames = 0;
        }
    }

    private static function onSceneTeardown():Void {
        if (_root.GameInput.passiveActive === true) cancelPassiveInput();
        cancelActive();
    }

    private static function isActive(session:Object):Boolean {
        return session != null && !session.terminal && session === _active;
    }

    private static function makeListener(session:Object):Object {
        return {
            session: session,
            onLoadComplete: function(target:MovieClip):Void {
                if (CutsceneService.isActive(this.session)) CutsceneService.bindEndHooks(this.session, target);
            },
            onLoadInit: function(target:MovieClip):Void {
                var current:Object = this.session;
                if (!CutsceneService.isActive(current)) return;
                current.initialized = true;
                current.loadedUrl = target._url;
                current.loadedFrames = target._totalframes;
                CutsceneService.traceLegacyEntry(current, "init");
                current.skipAllowed = current.tailFrame === current.loadedFrames;
                CutsceneService.bindEndHooks(current, target);
                CutsceneService.resolveEntry(current, "legacy_ready");
            },
            onLoadError: function(target:MovieClip, code:String, status:Number):Void {
                if (CutsceneService.isActive(this.session)) {
                    this.session.endReason = "load_error:" + code;
                    CutsceneService.finish(this.session);
                }
            }
        };
    }

    private static function bindEndHooks(session:Object, target:MovieClip):Void {
        bindMethod(session, target, "unloadMovie");
        bindMethod(session, target, "removeMovieClip");
        // 首帧可自定义 onUnload；onLoadInit 再绑定一次，保留它最新的处理器。
        if (session.unloadHook == undefined || target.onUnload !== session.unloadHook) {
            session.oldOnUnload = target.onUnload;
            session.ownOnUnload = target.hasOwnProperty("onUnload");
            session.unloadHook = makeOnUnload(session, session.oldOnUnload);
            target.onUnload = session.unloadHook;
        }
    }

    private static function bindMethod(session:Object, target:MovieClip, key:String):Void {
        if (target[key] === session[key + "Hook"]) return;
        session[key + "Original"] = target[key];
        session[key + "Own"] = target.hasOwnProperty(key);
        session[key + "Hook"] = makeEndMethod(session, target[key]);
        target[key] = session[key + "Hook"];
    }

    private static function makeEndMethod(session:Object, original:Function):Function {
        var hook:Function = function():Void {
            var callback:Object = arguments.callee;
            // 必须先记终态；native 卸载可能立即销毁本函数的 MovieClip 执行上下文。
            CutsceneService.finish(callback.session);
            callback.original.apply(this, arguments);
        };
        hook.session = session;
        hook.original = original;
        return hook;
    }

    private static function makeOnUnload(session:Object, previous:Function):Function {
        var hook:Function = function():Void {
            var callback:Object = arguments.callee;
            CutsceneService.finish(callback.session);
            if (callback.previous != undefined) callback.previous.call(this);
        };
        hook.session = session;
        hook.previous = previous;
        return hook;
    }

    private static function traceLegacyEntry(s:Object, phase:String):Void {
        if (s.entryGate == null || typeof _root.server.sendServerMessage != "function") return;
        try {
            _root.server.sendServerMessage("[EntryMovie] legacy_" + phase + " id=" + s.name + " path=" + s.path
                + " frame=" + _root.server.gameFrame + " paused=" + _root.暂停 + " ms=" + getTimer());
        } catch (logError) {}
    }

    private static function resolveEntry(session:Object, result:String):Void {
        var entry:Object = session.entryGate;
        if (entry == null || entry.manager == null || session.entryResolved) return;
        session.entryResolved = true;
        if (result == "failed") entry.failure = session.endReason == null ? "entry movie unavailable" : session.endReason;
        entry.manager.finishEntryAnimation(entry, result);
    }

    private static function finish(session:Object):Void {
        if (session == null || session.terminal) return;
        if (session.motion === true) { endMotion(session, true, false); return; }
        session.terminal = true;
        clearSkipHint(session);
        if (_active === session) _active = null;
        restoreLayer(session);
        _retired.push(session);
        ensureWatch();
        if (!session.initialized) {
            resolveEntry(session, session.cancelled || session.endReason == "context_changed" ? "cancelled" : "failed");
        }
    }

    private static function ensureWatch():Void {
        if (_watch == null || _watch._name == undefined) {
            _watch = _root.createEmptyMovieClip("__cutsceneLifecycle", _root.getNextHighestDepth());
        }
        _watch.onEnterFrame = tick;
    }

    private static function targetFor(session:Object):MovieClip {
        // 名字永不复用，不会把新片当成旧片清理；不依赖旧 MC 引用相等。
        var target:MovieClip = _root[session.name];
        return target._name == session.name ? target : null;
    }

    private static function startLoad(session:Object):Void {
        // 根帧观察者到下一帧才创建；暂停 claim 已在 play 中预先取得。
        session.preparing = false;
        var holder:MovieClip = session.holder;
        var target:MovieClip = _root.createEmptyMovieClip(session.name, _root.getNextHighestDepth());
        if (target == undefined) { session.endReason = "create_failed"; finish(session); return; }
        target._lockroot = false;
        target._x = holder._x;
        target._y = holder._y;
        target._xscale = holder._xscale;
        target._yscale = holder._yscale;
        session.layerDepth = holder.getDepth();
        target.swapDepths(holder);
        session.target = target;
        traceLegacyEntry(session, "load");
        session.loadAccepted = session.loader.loadClip(session.path, target);
        if (!session.loadAccepted) { session.endReason = "load_rejected"; finish(session); }
    }

    // FakeStageClear 在第 35 帧读取全局暂停，直到对白结束才退出 idle 并恢复角色铭牌。
    // 它自己不能同时成为等待解除的最后一份暂停。保留加载、换场和原尾帧卸载管理。
    private static function handOffStageClearPause(session:Object):Void {
        if (session.path !== "flashswf/movies/FakeStageClear.swf" || session.leaseId == null
                || !session.initialized || !isActive(session)) return;
        var entry:Object = session.entryGate;
        if (entry != null && (entry.resumed !== true || entry.world !== _root.gameworld
                || entry.world.__playerSceneGate.wavesStarted !== true)) return;
        var lease:String = session.leaseId;
        session.leaseId = null;
        session.paused = false;
        PauseManager.releaseLease(lease);
        traceLegacyEntry(session, "pause_handoff");
    }

    private static function tick():Void {
        // 结束后仍观察本次跳过键直到松开，屏蔽 repeat，也覆盖跳过期间改键。
        if (!isNaN(_consumedSkipKey) && !_readKey(_consumedSkipKey)) _consumedSkipKey = NaN;
        var film:Object = _film;
        if (film != null && (film.sceneId !== NativeInteractionContext.getSceneId()
                || _root.server.isSocketConnected !== true
                || getTimer() - film.began > (film.admitted ? 50000 : 6000))) endFilm(film, true);
        var session:Object = _active;
        if (session.motion === true) {
            if (session.sceneId !== NativeInteractionContext.getSceneId() || _root.server.isSocketConnected !== true
                    || getTimer() - session.began > (session.admitted ? session.deadlineMs : 3500)) {
                endMotion(session, true, false);
            } else if (session.admitted && session.paused) tickSkip(session, null);
        } else if (session != null) {
            // 旧 authored 壳的迟到删除会删除原中文成员；实际实例名独占，缺别名可恢复。
            var holder:MovieClip = getHolder();
            if (session.sceneId != NativeInteractionContext.getSceneId() || session.holder._name != session.holderName
                    || holder._name != session.holderName) {
                session.endReason = "context_changed";
                finish(session);
            } else if (session.preparing) {
                startLoad(session);
            } else {
                var target:MovieClip = targetFor(session);
                if (target == null || (session.initialized && (target._url != session.loadedUrl
                        || target._totalframes < session.loadedFrames))) {
                    // 原型直接卸载、丢失 onUnload、父层卸载均由根上的观察者兜底。
                    session.endReason = "target_or_contents_missing";
                    finish(session);
                } else if (session.initialized) {
                    handOffStageClearPause(session);
                    tickSkip(session, target);
                }
            }
        }
        var remaining:Array = [];
        var retired:Array = _retired;
        _retired = [];
        for (var i:Number = 0; i < retired.length; i++) {
            session = retired[i];
            if (session.cleanupPhase == 0) {
                var cleaned:Boolean = false;
                try {
                    cleanupTarget(session);
                    cleaned = true;
                } catch (cleanupErr) {
                    session.cleanupError = String(cleanupErr);
                    if (!session.cleanupErrorLogged) {
                        session.cleanupErrorLogged = true;
                        trace("[CutsceneService] cleanup error: " + cleanupErr);
                    }
                }
                if (cleaned || targetFor(session) == null) {
                    session.cleanupPhase = 1;
                    remaining.push(session);
                } else {
                    // 目标仍在舞台且清理异常：保留原 session 与动画租约，避免静默放行后方战斗或每帧重放清理。
                    session.cleanupPhase = -1;
                    remaining.push(session);
                }
            } else if (session.cleanupPhase == 1) {
                if (session.leaseId != null) PauseManager.releaseLease(session.leaseId);
                session.leaseId = null;
                traceLegacyEntry(session, "retired");
            } else {
                if (targetFor(session) == null) session.cleanupPhase = 1;
                remaining.push(session);
            }
        }
        _retired = remaining.concat(_retired);
        if (_active == null && _film == null && _retired.length == 0 && isNaN(_consumedSkipKey)) delete _watch.onEnterFrame;
    }

    private static function tickSkip(session:Object, target:MovieClip):Void {
        if (!isActive(session)) return;
        if (session.skipRequested) {
            // gotoAndPlay 的帧脚本可能晚于当前 enterFrame 分发，留足原尾帧执行时间。
            // 常规尾帧经结束钩子收口；停止但未卸载的尾帧由既有清理流程兜底。
            if (++session.skipWaitFrames > 2 && target._currentframe == session.tailFrame) finish(session);
            return;
        }
        var code:Number = KeyManager.getKeySetting("互动键");
        var input:Object = _root.GameInput;
        var passive:Boolean = input.passiveActive === true;
        if (!session.skipAllowed || IsolatedInputPolicy.forbidsLegacyDrivers()
                || NativeDialogueService.hasActiveSession() || !(code > 0 && code < 256)) {
            session.skipWasDown = true;
            session.escWasDown = true;
            session.spaceWasDown = true;
            session.enterWasDown = true;
            session.enterHoldFrames = 0;
            // 对白或隔离态拥有本帧，解除后不能重用该帧的按下边沿。
            if (passive) session.skipInputFrame = input.snapshot.systemFrame;
            clearSkipHint(session);
            return;
        }
        if (session.skipKey !== code) {
            session.skipKey = code;
            session.skipWasDown = true;
        }
        showSkipHint(session, code);
        if (passive) {
            if (!input.isInputCurrent(session.skipEpoch, session.skipCancelSerial, session.skipConfigInc)) {
                session.skipWasDown = false;
                session.escWasDown = false;
                session.spaceWasDown = true;
                session.enterWasDown = false;
                session.enterHoldFrames = 0;
                session.skipEpoch = input.getKeyboardEpoch();
                session.skipCancelSerial = input.cancelSerial;
                session.skipConfigInc = input.configInc;
            }
            if (!input.isInputAdmitted() || session.skipInputFrame === input.snapshot.systemFrame) return;
            // 同一快照只采一次。短按的 Down/Up 可能同批抵达，末态只用于长按计时。
            session.skipInputFrame = input.snapshot.systemFrame;
        }
        // Native Flash buttons still own physical Space for legacy playback.
        if (session.spaceSkips && (passive || session.motion === true)) {
            var spaceDown:Boolean = _readKey(32);
            var spacePressed:Boolean = passive ? input.hasKeyDownEdge(32) : (spaceDown && !session.spaceWasDown);
            session.spaceWasDown = spaceDown;
            if (spacePressed) {
                _consumedSkipKey = 32;
                session.endReason = "space_skip";
                session.skipRequested = true;
                finish(session);
                return;
            }
        }
        var down:Boolean = _readKey(code);
        var wasDown:Boolean = session.skipWasDown;
        session.skipWasDown = down;
        var interactionPressed:Boolean = passive ? input.hasKeyDownEdge(code) : (down && !wasDown);

        var escDown:Boolean = _readKey(27);
        var escWas:Boolean = session.escWasDown === true;
        session.escWasDown = escDown;
        var escPressed:Boolean = !session.bookChapter && (passive ? input.hasKeyDownEdge(27) : (escDown && !escWas));

        var enterDown:Boolean = _readKey(13);
        var enterWas:Boolean = session.enterWasDown === true;
        session.enterWasDown = enterDown;
        var enterPressed:Boolean = passive ? input.hasKeyDownEdge(13) : (enterDown && !enterWas);
        if (enterDown) session.enterHoldFrames = (session.enterHoldFrames || 0) + 1;
        else session.enterHoldFrames = 0;
        var enterHeldSkip:Boolean = !session.bookChapter && session.enterHoldFrames >= 15;

        var triggerCode:Number = NaN;
        if (interactionPressed) triggerCode = code;
        else if (escPressed) triggerCode = 27;
        else if (enterPressed || enterHeldSkip) triggerCode = 13;

        if (!isNaN(triggerCode)) {
            if (session.bookChapter && typeof target.advanceChapter == "function") {
                _consumedSkipKey = triggerCode;
                target.advanceChapter();
                return;
            }
            session.skipRequested = true;
            _consumedSkipKey = triggerCode;
            session.skipWaitFrames = 0;
            clearSkipHint(session);
            // 执行原结束脚本（包括教学提示），不能仅卸载素材或结束对白。
            if (session.motion === true) endMotion(session, true, false);
            else target.gotoAndPlay(session.tailFrame);
        }
    }

    private static function showSkipHint(session:Object, code:Number):Void {
        if (session.hintKey === code && (session.motion === true || session.skipHint._name != undefined)) return;
        var keyName:String = KeyManager.getKeyName(code);
        if (keyName == "") keyName = String(code);
        var label:String = session.bookChapter ? "继续" : "跳过动画";
        if (_root.获得翻译 != undefined) label = _root.获得翻译(label);
        var keys:String = (code == 13 || code == 27) ? "Enter / Esc" : keyName + " / Enter / Esc";
        var text:String = session.bookChapter ? (keyName + " " + label) : (keys + " " + label);
        if (session.motion === true) {
            session.hintKey = code;
            setMotionHint(session, text);
            return;
        }
        var hint:MovieClip = session.skipHint;
        if (hint == null || hint._name == undefined) {
            hint = _watch.createEmptyMovieClip(session.name + "_skipHint", _watch.getNextHighestDepth());
            session.skipHint = hint;
            hint._x = 352;
            hint._y = 506;
            hint.beginFill(0x000000, 65);
            hint.moveTo(0, 0);
            hint.lineTo(320, 0);
            hint.lineTo(320, 34);
            hint.lineTo(0, 34);
            hint.lineTo(0, 0);
            hint.endFill();
            hint.createTextField("label", 1, 4, 5, 312, 26);
            hint.label.selectable = false;
            var format:TextFormat = new TextFormat("_sans", 16, 0xFFFFFF, true);
            format.align = "center";
            hint.label.setNewTextFormat(format);
        }
        session.hintKey = code;
        hint.label.text = text;
    }

    private static function clearSkipHint(session:Object):Void {
        if (session.motion === true && session.hintKey != null && !session.skipRequested) setMotionHint(session, "");
        if (session.skipHint != null) session.skipHint.removeMovieClip();
        session.skipHint = null;
        session.hintKey = null;
    }

    private static function restoreMethod(session:Object, target:MovieClip, key:String):Void {
        if (target[key] !== session[key + "Hook"]) return;
        if (session[key + "Own"]) target[key] = session[key + "Original"];
        else delete target[key];
    }

    private static function restoreLayer(session:Object):Void {
        var holder:MovieClip = session.holder;
        var target:MovieClip = targetFor(session);
        if (holder._name == session.holderName && _root.外部动画加载壳mc._name == session.holderName) {
            if (target != null && target.getDepth() == session.layerDepth) target.swapDepths(holder);
            else holder.swapDepths(session.layerDepth);
        }
        if (target != null) {
            target._visible = false;
            // removeMovieClip 对 authored 负深度无效；父壳重建后也要能真正清掉旧片。
            if (target.getDepth() < 0) target.swapDepths(_root.getNextHighestDepth());
        }
    }

    private static function cleanupTarget(session:Object):Void {
        try {
            session.loader.removeListener(session.listener);
        } catch (listenerErr) {
            trace("[CutsceneService] removeListener error: " + listenerErr);
        }
        var target:MovieClip = targetFor(session);
        if (target == null) return;
        restoreMethod(session, target, "unloadMovie");
        restoreMethod(session, target, "removeMovieClip");
        if (target.onUnload === session.unloadHook) {
            if (session.ownOnUnload) target.onUnload = session.oldOnUnload;
            else delete target.onUnload;
        }
        // 暂停 claim 延后到下一根帧释放，让本帧 onUnload 的旧裸写仍在保护内。
        // 取消下载也使用对应 loader，迟到 init/error 回调仅能命中 terminal 会话。
        session.loader.unloadClip(target);
        target.removeMovieClip();
    }
}
