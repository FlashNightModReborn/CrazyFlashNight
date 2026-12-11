/**
 * 文件：org/flashNight/arki/audio/SoundEffectManager.as
 * 说明：音效管理器，通过 AudioBridge 将播放指令发送到 launcher 的 native 音频引擎。
 *
 * 归一化规则：Flash 侧原始音量值在此合成 global × BGM 的 0.0-1.0 gain，
 * AudioBridge 只接受 H1 冻结范围。SoundEffectManager 是唯一业务归一化点。
 *
 * BGM 优先级状态机（3 级）：
 *   默认:     stage > jukebox > scene
 *   override: jukebox > stage > scene
 */

import org.flashNight.arki.audio.AudioBridge;
import org.flashNight.gesh.xml.LoadXml.BaseXMLLoader;

class org.flashNight.arki.audio.SoundEffectManager {

    private var globalVolume:Number;
    private var bgmVolume:Number;
    private var currentBGMBaseVolume:Number;
    private var currentFadeDuration:Number;
    private var currentBGMUrl:String;
    private var _pendingBGMUrl:String;
    private var _pendingBGMRequestId:String;

    public var bgmList:Object;
    private var bgmListPath:String = "sounds/bgm_list.xml";

    // ── 优先级状态 ──
    private var _bgmSource:String;          // "scene" | "stage" | "jukebox" | null
    private var _currentAlbum:String;       // 当前播放曲目所属专辑
    private var _currentLoop:Boolean;       // 当前播放的 loop 状态（用于快照 suppressed）
    private var _sceneIsAlbumMode:Boolean;  // 当前场景 BGM 是否通过 album 模式进入（区分单曲 vs 专辑）
    private var _jukeboxOverride:Boolean;   // 是否覆盖关卡BGM
    private var _jukeboxActive:Boolean;     // 点歌器是否有选中的曲目
    private var _jukeboxTitle:String;       // 点歌器选中的曲目 title
    private var _jukeboxLoop:Boolean;       // 点歌器是否循环
    private var _trueRandom:Boolean;        // true=真随机, false=伪随机(默认,不重复)
    private var _lastRandomTitle:String;    // 上一次随机选取的曲目
    private var _playMode:String;           // "singleLoop" | "albumLoop" | "playOnce"
    private var _jukeboxAlbum:String;       // 点歌器当前曲目所属专辑（用于 albumLoop）
    // 已确认播放请求的来源凭据；恢复期间保留，但不用于重放或宣称正在播放。
    // 只有当前 AudioBridge tuple 下的原生 EOF 可以消费它。
    private var _confirmedBgmPlayback:Object;

    // ── 专辑索引 ──
    private var _albumIndex:Object;         // album → [{title, weight}, ...]

    // ── BGM 序列（有序曲目，按地图/substage 选曲）──
    private var _sequences:Object;          // sequenceId → {id, mode, tracks:[title,...]}
    private var _sequenceCursor:Object;     // "source|sequenceId" → 下一次 advance 的索引
    private var _currentSequence:String;    // 当前实际生效的序列；普通单曲/专辑为 null
    private var _currentSequenceTitle:String; // 当前序列曲目标题
    private var _currentSequenceIndex:Number; // 当前序列曲目索引
    private var _sequenceTimer:Number;        // 当前序列曲目的结束定时器
    private var _sequenceTimerToken:Number;   // 定时器代次，防止旧回调生效

    // ── 被压制意图 ──
    private var _suppressedScene:Object;    // {type:"single"|"album", title, album, loop, defaultTitle}
    private var _suppressedStage:Object;    // {title, loop}

    public function SoundEffectManager() {
        globalVolume = 50;
        bgmVolume = 80;
        currentBGMBaseVolume = 100;
        currentFadeDuration = 20;
        currentBGMUrl = null;
        _pendingBGMUrl = null;
        _pendingBGMRequestId = null;
        bgmList = new Object();

        _bgmSource = null;
        _currentAlbum = null;
        _jukeboxOverride = false;
        _jukeboxActive = false;
        _jukeboxTitle = null;
        _jukeboxLoop = true;
        _trueRandom = false;
        _lastRandomTitle = null;
        _playMode = "singleLoop";
        _jukeboxAlbum = null;
        _confirmedBgmPlayback = null;
        _albumIndex = {};
        _sequences = {};
        _sequenceCursor = {};
        _currentSequence = null;
        _currentSequenceTitle = null;
        _currentSequenceIndex = -1;
        _sequenceTimer = null;
        _sequenceTimerToken = 0;
        _suppressedScene = null;
        _suppressedStage = null;

        loadBGMList();
        // 默认音量由 Launcher 侧 Program.cs 在 AudioEngine.Init 后直接设（不依赖 socket）
    }

    public function loadBGMList():Void {
        var loader:BaseXMLLoader = new BaseXMLLoader(bgmListPath);
        var self:SoundEffectManager = this;
        loader.load(
            function(data:Object):Void {
                var BGMDefault = {
                    baseVolume: 100,
                    fadeDuration: 20
                };
                // 不清空 bgmList — catalog 可能已先到达并 merge 了 auto-discovered 曲目
                // XML 是权威源，逐条覆盖（IsRegistered 标记为 true）
                if (self.bgmList == undefined) self.bgmList = new Object();
                var musics:Object = data.music;
                for (var i in musics) {
                    var bgm = musics[i];
                    if (isNaN(bgm.fadeDuration)) bgm.fadeDuration = BGMDefault.fadeDuration;
                    if (isNaN(bgm.baseVolume)) bgm.baseVolume = BGMDefault.baseVolume;
                    if (isNaN(bgm.weight)) bgm.weight = 100;
                    // album 推导：显式声明 > 从 url 路径提取
                    if (bgm.album == undefined || bgm.album == "") {
                        bgm.album = self.deriveAlbumFromUrl(bgm.url);
                    }
                    // XML remains metadata authority, but playback qualification only
                    // comes from the Launcher catalog.  Preserve an earlier catalog
                    // projection or fail closed until the full catalog arrives.
                    SoundEffectManager.projectCatalogQualification(
                        bgm, self.bgmList[bgm.title]);
                    self.bgmList[bgm.title] = bgm;
                }
                self.loadSequenceDefinitions(data.sequence);
                self.rebuildAlbumIndex();
            },
            function():Void {
                trace("[SoundEffectManager] Error loading bgmList XML");
            }
        );
    }

    // ── BGM 序列定义 ──

    private function loadSequenceDefinitions(raw:Object):Void {
        _sequences = {};
        if (raw == undefined || raw == null) return;
        var list:Array = raw instanceof Array ? raw : [raw];
        var loaded:Number = 0;
        for (var i:Number = 0; i < list.length; i++) {
            var item:Object = list[i];
            if (item == null || typeof item != "object") continue;
            var id:String = item.id != undefined ? String(item.id)
                : (item.Id != undefined ? String(item.Id) : "");
            if (id == "") continue;
            var rawTracks:Object = item.track != undefined ? item.track : item.Track;
            if (rawTracks == undefined || rawTracks == null) continue;
            var rows:Array = rawTracks instanceof Array ? rawTracks : [rawTracks];
            var tracks:Array = [];
            for (var j:Number = 0; j < rows.length; j++) {
                var row:Object = rows[j];
                var title:String = "";
                if (row == null) continue;
                if (typeof row == "object") {
                    title = row.title != undefined ? String(row.title)
                        : (row.Title != undefined ? String(row.Title) : "");
                } else {
                    title = String(row);
                }
                if (title != "") tracks.push(title);
            }
            if (tracks.length == 0) continue;
            var mode:String = item.mode != undefined ? String(item.mode).toLowerCase() : "order";
            if (mode != "order" && mode != "random") mode = "order";
            var auto:Boolean = item.auto !== false && String(item.auto) != "false";
            _sequences[id] = {id:id, mode:mode, tracks:tracks, auto:auto};
            loaded++;
        }
        trace("[SoundEffectManager] BGM sequences loaded: " + loaded);
    }

    // ── album 索引 ──

    private function deriveAlbumFromUrl(url:String):String {
        if (url == undefined || url == null) return "unknown";
        // "sounds/TFR/file.mp3" → "TFR"
        var parts:Array = url.split("/");
        if (parts.length >= 3) return parts[1];
        if (parts.length >= 2) return parts[0];
        return "unknown";
    }

    private function rebuildAlbumIndex():Void {
        _albumIndex = {};
        for (var title:String in bgmList) {
            var bgm:Object = bgmList[title];
            if (bgm.album == undefined || bgm.album == "") continue;
            if (_albumIndex[bgm.album] == undefined) {
                _albumIndex[bgm.album] = [];
            }
            _albumIndex[bgm.album].push({title: title, weight: bgm.weight || 100});
        }
    }

    // ── Catalog 合并（Launcher 推送）──

    public function mergeCatalog(catalog:Object):Void {
        var tracks:Array = catalog.tracks;
        if (tracks == undefined) return;
        var addedCount:Number = 0;
        for (var i:Number = 0; i < tracks.length; i++) {
            var t:Object = tracks[i];
            if (t.title == undefined) continue;
            // 不覆盖已注册的（bgm_list.xml 优先）
            if (bgmList[t.title] != undefined) {
                // 仅补充 album（如果现有的没有）
                if ((bgmList[t.title].album == undefined || bgmList[t.title].album == "") && t.album != undefined) {
                    bgmList[t.title].album = t.album;
                }
                projectCatalogQualification(bgmList[t.title], t);
                continue;
            }
            bgmList[t.title] = {
                title: t.title,
                url: t.url,
                album: t.album || "unknown",
                fadeDuration: t.fade || 20,
                baseVolume: t.vol || 100,
                weight: t.weight || 100
            };
            projectCatalogQualification(bgmList[t.title], t);
            addedCount++;
        }
        rebuildAlbumIndex();
        trace("[SoundEffectManager] mergeCatalog: +" + addedCount + " tracks merged, total=" + countObj(bgmList));
    }

    public function updateCatalog(update:Object):Void {
        var added:Array = update.added;
        var removed:Array = update.removed;
        var addedCount:Number = 0;
        var removedCount:Number = 0;

        if (removed != undefined) {
            for (var r:Number = 0; r < removed.length; r++) {
                var rTitle:String = removed[r];
                if (bgmList[rTitle] != undefined) {
                    delete bgmList[rTitle];
                    removedCount++;
                }
            }
        }
        if (added != undefined) {
            for (var a:Number = 0; a < added.length; a++) {
                var t:Object = added[a];
                if (t.title == undefined) continue;
                if (bgmList[t.title] != undefined) {
                    projectCatalogQualification(bgmList[t.title], t);
                    continue;
                }
                bgmList[t.title] = {
                    title: t.title,
                    url: t.url,
                    album: t.album || "unknown",
                    fadeDuration: t.fade || 20,
                    baseVolume: t.vol || 100,
                    weight: t.weight || 100
                };
                projectCatalogQualification(bgmList[t.title], t);
                addedCount++;
            }
        }
        if (addedCount > 0 || removedCount > 0) {
            rebuildAlbumIndex();
            trace("[SoundEffectManager] updateCatalog: +" + addedCount + " -" + removedCount);
        }
    }

    private function countObj(obj:Object):Number {
        var n:Number = 0;
        for (var k:String in obj) n++;
        return n;
    }

    private static function projectCatalogQualification(
            target:Object,
            projection:Object):Void {
        if (target == null) return;
        var availability:String = projection != null
                && typeof projection.availability == "string"
            ? String(projection.availability)
            : "unavailable";
        if (availability != "available"
                && availability != "probing"
                && availability != "unavailable") {
            availability = "unavailable";
        }
        target.availability = availability;
        target.reason = projection != null && typeof projection.reason == "string"
            ? String(projection.reason)
            : "catalog_not_qualified";
    }

    private static function isCatalogTrackAvailable(track:Object):Boolean {
        return track != null && track.availability === "available";
    }

    public static function _projectCatalogQualificationForTest(
            target:Object,
            projection:Object):Void {
        projectCatalogQualification(target, projection);
    }

    public static function _isCatalogTrackAvailableForTest(track:Object):Boolean {
        return isCatalogTrackAvailable(track);
    }

    // ══════════════════════════════════════════════════════════
    // ██  核心播放方法：优先级状态机
    // ══════════════════════════════════════════════════════════

    /**
     * 带优先级的 BGM 播放入口。所有外部调用应通过此方法。
     * @param title   bgmList 中的曲目标题
     * @param source  "scene" | "stage" | "jukebox"
     * @param loop    是否循环
     * @param volume  基础音量（可选，null 用 bgm 默认值）
     */
    public function playBGMWithSource(title:String, source:String, loop:Boolean, volume:Number,
            sequenceId:String):Void {
        var bgm:Object = bgmList[title];
        if (bgm == null) {
            trace("[BGM] source=" + source + " title=" + title + " result=not_found");
            return;
        }
        if (source == "jukebox" && !isCatalogTrackAvailable(bgm)) {
            trace("[BGM] source=jukebox title=" + title
                + " result=reject_by_catalog_qualification");
            return;
        }

        // ── 优先级检查 ──
        if (source == "stage") {
            if (_jukeboxOverride && _jukeboxActive) {
                // jukebox 覆盖模式下拒绝 stage
                _suppressedStage = {title: title, loop: loop};
                trace("[BGM] source=stage title=" + title + " result=reject_by_jukebox_override");
                // jukebox 可能被 transition stopBGM 中断, 需要恢复播放
                if (currentBGMUrl == null && _pendingBGMUrl == null) {
                    playBGMWithSource(_jukeboxTitle, "jukebox", _jukeboxLoop, null);
                }
                return;
            }
            // stage 可以打断 jukebox（非 override 模式）和 scene
            // 快照 jukebox 意图（如果 jukebox 正在播放）
            // jukeboxPlay 时已经快照了 scene，这里无需重复
        } else if (source == "scene") {
            // scene 请求到达意味着已离开战斗，无条件清除过期的 stage 快照
            _suppressedStage = null;
            if (_jukeboxActive) {
                // 更新 suppressed scene（记录最新的场景意图）
                _suppressedScene = {type: "single", title: title, loop: loop};
                trace("[BGM] source=scene title=" + title + " result=reject_by_jukebox");
                // ★ 自动恢复：刚被 stop 后 jukebox 需要重新开始播放
                if (currentBGMUrl == null && _pendingBGMUrl == null) {
                    playBGMWithSource(_jukeboxTitle, "jukebox", _jukeboxLoop, null);
                }
                return;
            }
            if (_bgmSource == "stage") {
                trace("[BGM] source=scene title=" + title + " result=reject_in_battle");
                return;
            }
        } else if (source == "jukebox") {
            if (_bgmSource == "stage" && !_jukeboxOverride) {
                trace("[BGM] source=jukebox title=" + title + " result=reject_in_battle");
                return;
            }
        }

        // ── 执行播放 ──
        var requestId:String = doPlayBGM(title, loop, volume, source, sequenceId);
        if (requestId != null) {
            // Priority/source fields are the latest intent. Audible/UI playback is not
            // published until this exact request receives completionState=started.
            _bgmSource = source;
            _currentAlbum = bgm.album;
            _currentLoop = loop;
            if (sequenceId != null && sequenceId != "") {
                _currentSequence = sequenceId;
            } else {
                clearSequenceState();
            }
            // 其它调用不改变 _sceneIsAlbumMode（由 playAlbumBGM 调用）
            if (source == "scene") _sceneIsAlbumMode = false;
            trace("[BGM] source=" + source + " title=" + title
                + " result=requested requestId=" + requestId);
        } else if (bgm.url == currentBGMUrl) {
            // 同一曲目已在播放：更新 source/sequence 归属，避免重新起播。
            if (_confirmedBgmPlayback != null) _confirmedBgmPlayback.source = source;
            if (_currentLoop != loop) {
                AudioBridge.setBGMLooping(loop);
                _currentLoop = loop;
            }
            if (sequenceId != null && sequenceId != "") {
                _currentSequence = sequenceId;
            } else {
                clearSequenceState();
            }
            if (source != _bgmSource) {
                _bgmSource = source;
                _currentAlbum = bgm.album;
                _currentLoop = loop;
                if (source == "scene") _sceneIsAlbumMode = false;
                trace("[BGM] source=" + source + " title=" + title + " result=source_updated");
            }
        }
    }

    /**
     * 专辑模式播放：从 album 中加权随机选取一首。
     * @param album        专辑名
     * @param source       "scene" | "stage" | "jukebox"
     * @param loop         是否循环
     * @param defaultTitle 当专辑为空时的回退曲目（可选）
     */
    public function playAlbumBGM(album:String, source:String, loop:Boolean, defaultTitle:String):Void {
        // 同区域检查：不换歌
        if (_currentAlbum == album
                && (currentBGMUrl != null || _pendingBGMUrl != null)
                && _bgmSource == source) {
            return;
        }

        // 在调用 playBGMWithSource 之前，先检查是否会被 jukebox 拒绝
        // 如果会被拒绝，直接在这里记录 album 级别的 suppressed 意图
        if (source == "scene" && _jukeboxActive) {
            _suppressedStage = null; // scene 到达 = 已离开战斗
            _suppressedScene = {type: "album", album: album, loop: loop, defaultTitle: defaultTitle};
            trace("[BGM] source=scene album=" + album + " result=reject_by_jukebox (album preserved)");
            // 自动恢复 jukebox（如果刚被 stop）
            if (currentBGMUrl == null) {
                playBGMWithSource(_jukeboxTitle, "jukebox", _jukeboxLoop, null);
            }
            return;
        }

        var tracks:Array = _albumIndex[album];
        if (tracks == undefined || tracks.length == 0) {
            // 专辑无曲目，回退到默认单曲
            if (defaultTitle != undefined && defaultTitle != null && defaultTitle != "") {
                playBGMWithSource(defaultTitle, source, loop, null);
            }
            return;
        }

        var selectedTitle:String = weightedRandom(tracks);
        playBGMWithSource(selectedTitle, source, loop, null);
        // playBGMWithSource 会设 _sceneIsAlbumMode=false，这里覆盖回 true
        if (source == "scene") _sceneIsAlbumMode = true;
    }

    /**
     * 序列播放：从有序曲目表选一首交给现有单曲通道。
     * index 显式选择（越界按序列长度回绕）；省略 index 时 advance=true 取游标下一首，
     * mode=random 随机一首，order 从第一首开始。同一 source 的序列已经在播时，
     * 未显式指定 index/advance 会保持当前曲目，不重新随机或打断。
     * auto 序列由单曲结束事件续播下一首，此时原生 loop 固定为 false。
     */
    public function playSequenceBGM(sequenceId:String, source:String, loop:Boolean,
            index:Number, advance:Boolean):Void {
        var seq:Object = _sequences[sequenceId];
        if (seq == null) {
            // 允许把序列 ID 误写成单曲标题时保持旧调用可用。
            if (sequenceId != null && sequenceId != "") {
                playBGMWithSource(sequenceId, source, loop, null);
            }
            return;
        }
        var tracks:Array = seq.tracks;
        var len:Number = tracks.length;
        if (len == 0) return;
        var hasIndex:Boolean = typeof index == "number" && !isNaN(index) && isFinite(index);
        var active:Boolean = _currentSequence == sequenceId
            && _bgmSource == source
            && (currentBGMUrl != null || _pendingBGMUrl != null);
        // 同一 source 的同一序列仍在播放：默认保持当前曲目，不重新随机、不打断。
        // 显式 Index 或 Advance=true 才允许换曲。
        if (active && !hasIndex && advance !== true) {
            trace("[BGM] sequence=" + sequenceId + " source=" + source
                + " result=preserved");
            return;
        }
        clearSequenceTimer();
        var key:String = String(source) + "|" + sequenceId;
        var selected:Number = 0;
        if (hasIndex) {
            selected = Math.floor(index) % len;
            if (selected < 0) selected += len;
        } else if (advance === true && _sequenceCursor[key] !== undefined) {
            selected = Number(_sequenceCursor[key]) % len;
            if (isNaN(selected) || selected < 0) selected = 0;
        } else if (seq.mode == "random") {
            selected = Math.floor(Math.random() * len);
        }
        _sequenceCursor[key] = (selected + 1) % len;
        var title:String = String(tracks[selected]);
        _currentSequenceTitle = title;
        _currentSequenceIndex = selected;
        var nativeLoop:Boolean = seq.auto === true ? true : loop;
        trace("[BGM] sequence=" + sequenceId + " index=" + selected
            + " title=" + title + " source=" + source);
        playBGMWithSource(title, source, nativeLoop, null, sequenceId);
        scheduleSequenceTimer(sequenceId, title);
    }

    private function scheduleSequenceTimer(sequenceId:String, title:String):Void {
        clearSequenceTimer();
        var seq:Object = _sequences[sequenceId];
        if (seq == null || seq.auto !== true) return;
        var bgm:Object = bgmList[title];
        if (bgm == null) return;
        var duration:Number = Number(bgm.duration);
        if (isNaN(duration) || !isFinite(duration) || duration <= 0) return;
        var token:Number = _sequenceTimerToken;
        var self:SoundEffectManager = this;
        _sequenceTimer = setTimeout(function():Void {
            self.onSequenceTimer(token);
        }, Math.round(duration * 1000));
    }

    private function clearSequenceTimer():Void {
        _sequenceTimerToken++;
        if (_sequenceTimer != null) {
            clearTimeout(_sequenceTimer);
            _sequenceTimer = null;
        }
    }

    private function onSequenceTimer(token:Number):Void {
        if (token != _sequenceTimerToken) return;
        _sequenceTimer = null;
        advanceSequence();
    }

    /**
     * 序列曲目结束入口。Host 的 bgmTrackEnd 命令也可调用；
     * 普通单曲/专辑/点歌器和已不在播放的序列会被忽略。
     */
    public function onBgmTrackEnd():Void {
        clearSequenceTimer();
        advanceSequence();
    }

    private function advanceSequence():Void {
        if (_currentSequence == null || _currentSequenceTitle == null) return;
        if (_bgmSource != "scene" && _bgmSource != "stage") return;
        if (_pendingBGMUrl != null || currentBGMUrl == null) return;
        var seq:Object = _sequences[_currentSequence];
        if (seq == null || seq.auto !== true) return;
        var tracks:Array = seq.tracks;
        var len:Number = tracks.length;
        if (len == 0) return;
        var source:String = _bgmSource;
        var selected:Number = _currentSequenceIndex;
        if (len > 1) {
            var attempts:Number = 0;
            do {
                selected = Math.floor(Math.random() * len);
                attempts++;
            } while (selected == _currentSequenceIndex && attempts < 12);
            if (selected == _currentSequenceIndex) selected = (selected + 1) % len;
        } else {
            selected = 0;
        }
        trace("[BGM] sequence=" + _currentSequence + " auto-next index=" + selected
            + " source=" + source);
        playSequenceBGM(_currentSequence, source, false, selected, false);
    }

    private function clearSequenceState():Void {
        clearSequenceTimer();
        _currentSequence = null;
        _currentSequenceTitle = null;
        _currentSequenceIndex = -1;
    }

    public function resetSequence(sequenceId:String, source:String):Void {
        delete _sequenceCursor[String(source) + "|" + sequenceId];
    }

    public function getSequenceTracks(sequenceId:String):Array {
        var seq:Object = _sequences[sequenceId];
        return seq == null ? null : seq.tracks.slice();
    }

    /**
     * 加权随机选取。默认伪随机（保证前后两首不重复）。
     */
    private function weightedRandom(tracks:Array):String {
        if (tracks.length == 0) return null;
        if (tracks.length == 1) return tracks[0].title;

        var maxRetries:Number = _trueRandom ? 1 : 3;
        var result:String = null;

        for (var attempt:Number = 0; attempt < maxRetries; attempt++) {
            var totalWeight:Number = 0;
            for (var i:Number = 0; i < tracks.length; i++) {
                totalWeight += tracks[i].weight;
            }
            var rand:Number = Math.random() * totalWeight;
            var cumulative:Number = 0;
            for (var j:Number = 0; j < tracks.length; j++) {
                cumulative += tracks[j].weight;
                if (rand < cumulative) {
                    result = tracks[j].title;
                    break;
                }
            }
            // 伪随机：检查不重复
            if (_trueRandom || result != _lastRandomTitle) break;
        }

        _lastRandomTitle = result;
        return result;
    }

    // ══════════════════════════════════════════════════════════
    // ██  点歌器入口
    // ══════════════════════════════════════════════════════════

    public function jukeboxPlay(title:String):Void {
        var bgmInfo:Object = bgmList[title];
        if (!isCatalogTrackAvailable(bgmInfo)) {
            trace("[BGM] source=jukebox title=" + title
                + " result=reject_by_catalog_qualification");
            return;
        }

        // 快照当前被压制的意图（使用 _currentLoop 保留原始 loop 语义）
        if (_bgmSource == "scene") {
            if (_sceneIsAlbumMode) {
                _suppressedScene = {type: "album", album: _currentAlbum, loop: _currentLoop, defaultTitle: null};
            } else {
                var currentTitle:String = findTitleByUrl(getLatestIntentUrl());
                _suppressedScene = {type: "single", title: currentTitle, loop: _currentLoop};
            }
        } else if (_bgmSource == "stage") {
            var stageTitle:String = findTitleByUrl(getLatestIntentUrl());
            _suppressedStage = {title: stageTitle, loop: _currentLoop};
        }

        _jukeboxActive = true;
        _jukeboxTitle = title;
        // 播放模式决定 loop：singleLoop 循环，其余不循环（由 trackEnd 处理续播/恢复）
        _jukeboxLoop = (_playMode == "singleLoop");
        // 记录曲目所属专辑（albumLoop 模式需要）
        _jukeboxAlbum = (bgmInfo != null) ? bgmInfo.album : null;
        playBGMWithSource(title, "jukebox", _jukeboxLoop, null);
    }

    public function jukeboxStop():Void {
        _jukeboxActive = false;
        _jukeboxTitle = null;
        _confirmedBgmPlayback = null;
        restoreSuppressed();
    }

    public function jukeboxTrackEnd(message:Object):Void {
        if (!_jukeboxActive) return;
        if (_jukeboxLoop) return; // 单曲循环不会自然结束
        if (_pendingBGMRequestId != null || _confirmedBgmPlayback == null
                || _confirmedBgmPlayback.source != "jukebox"
                || !AudioBridge.isCurrentJukeboxTrackEnd(
                    message, _confirmedBgmPlayback.requestId)) return;

        // 消费在续播/恢复之前完成，重复和排队旧通知均不能再次换歌。
        _confirmedBgmPlayback = null;
        currentBGMUrl = null;

        if (_playMode == "albumLoop" && _jukeboxAlbum != null) {
            // 索引也服务场景 BGM，保留其全量元数据；此处按最新资格筛选。
            // 资格增量更新不一定重建索引，不能把旧 availability 缓存在索引里。
            var tracks:Array = availableAlbumTracks(_jukeboxAlbum);
            if (tracks.length > 0) {
                var nextTitle:String = weightedRandom(tracks);
                _jukeboxTitle = nextTitle;
                playBGMWithSource(nextTitle, "jukebox", false, null);
                trace("[BGM] albumLoop: next=" + nextTitle);
                return;
            }
        }

        // playOnce 或 albumLoop 无曲目：恢复默认
        _jukeboxActive = false;
        _jukeboxTitle = null;
        _jukeboxAlbum = null;
        restoreSuppressed();
    }

    private function availableAlbumTracks(album:String):Array {
        var result:Array = [];
        var tracks:Array = _albumIndex[album];
        if (tracks == undefined) return result;
        for (var i:Number = 0; i < tracks.length; i++) {
            var candidate:Object = tracks[i];
            if (isCatalogTrackAvailable(bgmList[candidate.title])) {
                result.push(candidate);
            }
        }
        return result;
    }

    /**
     * 兜底恢复：场景切换后调用，确保 jukebox 不因"目标场景无 BGM 配置"而丢失。
     */
    public function resumeJukeboxIfNeeded():Void {
        // 此方法在场景加载末尾调用，意味着已离开战斗
        _suppressedStage = null;
        if (_jukeboxActive && currentBGMUrl == null && _pendingBGMUrl == null) {
            playBGMWithSource(_jukeboxTitle, "jukebox", _jukeboxLoop, null);
        }
    }

    public function setJukeboxOverride(value:Boolean):Void {
        var wasOverride:Boolean = _jukeboxOverride;
        _jukeboxOverride = (value == true);
        // 从 false → true 且 jukebox 激活且当前在 stage：立即切换
        if (!wasOverride && _jukeboxOverride && _jukeboxActive && _bgmSource == "stage") {
            var stageTitle:String = findTitleByUrl(getLatestIntentUrl());
            _suppressedStage = {title: stageTitle, loop: _currentLoop};
            playBGMWithSource(_jukeboxTitle, "jukebox", _jukeboxLoop, null);
        }
        org.flashNight.arki.render.FrameBroadcaster.pushUiState("jbo:" + (_jukeboxOverride ? "1" : "0"));
    }

    public function setTrueRandom(value:Boolean):Void {
        _trueRandom = (value == true);
        trace("[BGM] trueRandom=" + _trueRandom);
        org.flashNight.arki.render.FrameBroadcaster.pushUiState("jbr:" + (_trueRandom ? "1" : "0"));
    }

    public function setPlayMode(mode:String):Void {
        if (mode != "singleLoop" && mode != "albumLoop" && mode != "playOnce") mode = "singleLoop";
        _playMode = mode;
        trace("[BGM] playMode=" + _playMode);
        org.flashNight.arki.render.FrameBroadcaster.pushUiState("jbm:" + _playMode);
        // 无条件更新 _jukeboxLoop（即使被 stage 压制，恢复时也用新值）
        if (_jukeboxActive) {
            _jukeboxLoop = (_playMode == "singleLoop");
            applyJukeboxLoop();
        }
    }

    /** 同步当前点歌意图；unavailable 时保留模式，Ready 后发送新控制请求。 */
    private function applyJukeboxLoop():Void {
        if (_jukeboxActive && _currentLoop != _jukeboxLoop
                && (_bgmSource == "jukebox" || (_confirmedBgmPlayback != null
                    && _confirmedBgmPlayback.source == "jukebox"))) {
            if (AudioBridge.setBGMLooping(_jukeboxLoop) != null) {
                _currentLoop = _jukeboxLoop;
            }
        }
    }

    public function getPlayMode():String {
        return _playMode;
    }

    public function getJukeboxOverride():Boolean {
        return _jukeboxOverride;
    }

    public function getTrueRandom():Boolean {
        return _trueRandom;
    }

    // ── suppressed 恢复 ──

    private function restoreSuppressed():Void {
        if (_suppressedStage != null) {
            var st:Object = _suppressedStage;
            _suppressedStage = null;
            playBGMWithSource(st.title, "stage", st.loop, null);
            return;
        }
        if (_suppressedScene != null) {
            var sc:Object = _suppressedScene;
            _suppressedScene = null;
            if (sc.type == "album") {
                playAlbumBGM(sc.album, "scene", sc.loop, sc.defaultTitle);
            } else {
                playBGMWithSource(sc.title, "scene", sc.loop, null);
            }
            return;
        }
        stopBGM();
    }

    private function findTitleByUrl(url:String):String {
        if (url == null || url == undefined) return null;
        for (var title:String in bgmList) {
            if (bgmList[title].url == url) return title;
        }
        return null;
    }

    /** accepted_deferred 窗口内以已相关的最新意图作为快照源。 */
    private function getLatestIntentUrl():String {
        return _pendingBGMUrl != null ? _pendingBGMUrl : currentBGMUrl;
    }

    // ══════════════════════════════════════════════════════════
    // ██  原有 API（保持兼容）
    // ══════════════════════════════════════════════════════════

    /**
     * 播放音效 — SFX 快车道（S 前缀）
     */
    public function playSound(soundId:String, source:String):Void {
        if (globalVolume == 0) return;
        AudioBridge.playSound(soundId);
    }

    /**
     * 原始 playBGM — 无优先级检查，保留向后兼容。
     * 新代码应使用 playBGMWithSource。
     */
    public function playBGM(title:String, loop:Boolean, volume:Number):Void {
        doPlayBGM(title, loop, volume, "scene", null);
    }

    /**
     * 内部播放实现，不做优先级检查。
     * @return 已发出的播放 requestId；未 ready/被覆盖/重复意图时返回 null
     */
    private function doPlayBGM(
            title:String,
            loop:Boolean,
            volume:Number,
            source:String,
            sequenceId:String):String {
        var bgm:Object = bgmList[title];
        if (bgm == null) return null;
        var url:String = bgm.url;
        if (url == null) return null;

        if (url == "stop") {
            stopBGM();
            return null;
        }

        if (currentBGMUrl == url && _pendingBGMUrl == null) return null;
        // 同文件但 source/loop 已改变时是新的意图，必须取代在途旧请求。
        // 同一意图的重复调用仍去重，避免场景帧持续重发。
        if (_pendingBGMUrl == url && _bgmSource == source && _currentLoop == loop) return null;

        if (loop !== true) loop = false;
        if (isNaN(volume) || volume < 0) volume = bgm.baseVolume;

        var finalVolume:Number = volume * bgmVolume / 100 * globalVolume / 100;
        var fadeSec:Number = bgm.fadeDuration / 30;
        // 不跳过音量=0：v2 set_gain/play volume 会明确表达静音。
        var self:SoundEffectManager = this;
        var context:Object = {
            title: title,
            url: url,
            source: source,
            sequence: sequenceId,
            album: bgm.album,
            loop: loop,
            baseVolume: volume,
            fadeDuration: bgm.fadeDuration
        };
        var requestId:String = AudioBridge.playBGM(
            url,
            loop,
            finalVolume / 100,
            fadeSec,
            function(result:Object, isLatest:Boolean):Void {
                self.onBgmPlayResult(result, context, isLatest);
            });
        if (requestId == null) return null;
        context.requestId = requestId;
        _confirmedBgmPlayback = null;
        _pendingBGMUrl = url;
        _pendingBGMRequestId = requestId;
        return requestId;
    }

    /** accepted_deferred 仅确认 admission；只有 latest started 才发布正在播放。 */
    private function onBgmPlayResult(
            result:Object,
            context:Object,
            isLatest:Boolean):Void {
        var decision:String = classifyBgmPlayResult(
            result,
            isLatest,
            _pendingBGMRequestId,
            context.requestId);
        if (decision == "deferred") {
            trace("[BGM] requestId=" + result.requestId + " result=accepted_deferred");
            return;
        }
        if (decision == "ignore") {
            trace("[BGM] requestId=" + result.requestId
                + " result=" + result.completionState + " ignored=not_latest");
            return;
        }

        _pendingBGMUrl = null;
        _pendingBGMRequestId = null;
        if (decision == "started") {
            currentBGMBaseVolume = context.baseVolume;
            currentFadeDuration = context.fadeDuration;
            currentBGMUrl = context.url;
            _confirmedBgmPlayback = {requestId: result.requestId, source: context.source,
                audioSessionId: result.audioSessionId, title: context.title,
                url: context.url, album: context.album};
            _bgmSource = context.source;
            _currentAlbum = context.album;
            _currentLoop = context.loop;
            applyJukeboxLoop();
            _currentSequence = context.sequence != null && context.sequence != ""
                ? context.sequence : null;
            if (_currentSequence == null) {
                _currentSequenceTitle = null;
                _currentSequenceIndex = -1;
                clearSequenceTimer();
            } else {
                scheduleSequenceTimer(_currentSequence, context.title);
            }
            publishBgmDisplay(context.title, context.source);
            trace("[BGM] source=" + context.source + " title=" + context.title
                + " requestId=" + result.requestId + " result=started");
        } else {
            if (context.sequence != null && context.sequence == _currentSequence) {
                clearSequenceState();
            }
            trace("[BGM] requestId=" + result.requestId
                + " result=" + result.completionState
                + " category=" + result.category);
        }
    }

    private static function classifyBgmPlayResult(
            result:Object,
            isLatest:Boolean,
            pendingRequestId:String,
            contextRequestId:String):String {
        if (result != null && result.completionState == "accepted_deferred") {
            return "deferred";
        }
        if (result == null || isLatest !== true
                || pendingRequestId !== result.requestId
                || contextRequestId !== result.requestId) {
            return "ignore";
        }
        return result.completionState == "started" ? "started" : "terminal";
    }

    public static function _classifyBgmPlayResultForTest(
            result:Object,
            isLatest:Boolean,
            pendingRequestId:String,
            contextRequestId:String):String {
        return classifyBgmPlayResult(
            result,
            isLatest,
            pendingRequestId,
            contextRequestId);
    }

    /** 停止 BGM，淡出时间不低于 1 秒。无优先级检查。 */
    public function stopBGM():Void {
        doStopBGM();
    }

    /**
     * 场景过渡时调用。jukebox override 激活时保持 jukebox 连续播放, 不中断。
     */
    public function stopBGMForTransition():Void {
        if (_jukeboxOverride && _jukeboxActive) {
            trace("[BGM] stopBGMForTransition: skip (jukebox override active)");
            return;
        }
        doStopBGM();
    }

    /**
     * 带来源的停止：stage 发出的 stop 在 override 模式下不能停掉 jukebox。
     */
    public function stopBGMWithSource(source:String):Void {
        if (source == "stage" && _jukeboxOverride && _jukeboxActive) {
            trace("[BGM] stopBGM source=stage result=reject_by_jukebox_override");
            return;
        }
        doStopBGM();
    }

    private function doStopBGM():Void {
        var fadeSec:Number = currentFadeDuration / 30;
        if (fadeSec < 1) fadeSec = 1;
        var requestId:String = AudioBridge.stopBGM(
            fadeSec,
            function(result:Object, isLatest:Boolean):Void {
                if (!isLatest) return;
                if (result.completionState == "stopped") {
                    org.flashNight.arki.render.FrameBroadcaster.pushUiState("bgm:");
                }
                trace("[BGM] stop requestId=" + result.requestId
                    + " result=" + result.completionState
                    + " category=" + result.category);
            });
        _pendingBGMUrl = null;
        _pendingBGMRequestId = requestId;
        _confirmedBgmPlayback = null;
        // Intent clears immediately so later priority decisions cannot revive it. The
        // UI stopped state waits for the correlated stopped result, except fail-closed
        // unavailable/disconnect reset below.
        currentBGMUrl = null;
        _bgmSource = null;
        _currentAlbum = null;
        clearSequenceState();
        if (requestId == null) {
            _pendingBGMRequestId = null;
            org.flashNight.arki.render.FrameBroadcaster.pushUiState("bgm:");
        }
    }

    private function publishBgmDisplay(title:String, source:String):Void {
        org.flashNight.arki.render.FrameBroadcaster.pushUiState("bgm:" + title);
        org.flashNight.arki.render.FrameBroadcaster.pushUiState("jbs:" + source);
    }

    /** 仅等 Host 确认的现行源恢复投影，不重启曲目或改播放方式。 */
    public function onCurrentAudioBgm(requestId:String, audioSessionId:String):Void {
        var playback:Object = _confirmedBgmPlayback;
        if (playback == null || _pendingBGMRequestId != null || currentBGMUrl != null
                || playback.requestId !== requestId
                || playback.audioSessionId !== audioSessionId) return;

        currentBGMUrl = playback.url;
        _bgmSource = playback.source;
        _currentAlbum = playback.album;
        publishBgmDisplay(playback.title, playback.source);
    }

    /** Audio tuple loss makes prior playback/pending state unprovable and non-replayable. */
    public function onAudioBridgeReset(reason:String):Void {
        _pendingBGMUrl = null;
        _pendingBGMRequestId = null;
        currentBGMUrl = null;
        _bgmSource = null;
        _currentAlbum = null;
        clearSequenceState();
        org.flashNight.arki.render.FrameBroadcaster.pushUiState("bgm:");
        trace("[BGM] bridge reset reason=" + reason);
    }

    /** Ready 只更新同 session 的现行模式，单独的源确认才恢复标题。 */
    public function onAudioBridgeReady(audioSessionId:String):Void {
        if (_confirmedBgmPlayback != null
                && _confirmedBgmPlayback.audioSessionId != audioSessionId) {
            _confirmedBgmPlayback = null;
        }
        applyJukeboxLoop();
    }

    /**
     * 场景跳转时调用, 清除残留的 stage 上下文. 不停止当前播放.
     * _suppressedStage 无条件清除(覆盖 jukebox override 下 _bgmSource="jukebox" 但
     * _suppressedStage 残留的情况); _bgmSource 仅在 "stage" 时重置.
     */
    public function notifyLeaveBattle():Void {
        var hadStage:Boolean = (_suppressedStage != null || _bgmSource == "stage");
        _suppressedStage = null;
        if (_bgmSource == "stage") {
            _bgmSource = null;
            clearSequenceState();
        }
        if (hadStage) {
            trace("[BGM] notifyLeaveBattle: stage context cleared");
        }
    }

    public function stopAll():Void {
        stopBGM();
    }

    public function setGlobalVolume(value:Number):Void {
        if (isNaN(value) || value > 100 || value < 0) return;
        globalVolume = value;
        var finalVolume:Number = currentBGMBaseVolume * bgmVolume / 100
            * globalVolume / 100;
        AudioBridge.setBGMVolume(finalVolume / 100);
        org.flashNight.arki.render.FrameBroadcaster.pushUiState("vg:" + Math.round(value));
    }

    public function getGlobalVolume():Number {
        return globalVolume;
    }

    public function setBGMVolume(value:Number):Void {
        if (isNaN(value) || value > 100 || value < 0) return;
        bgmVolume = value;
        var finalVolume:Number = currentBGMBaseVolume * bgmVolume / 100
            * globalVolume / 100;
        AudioBridge.setBGMVolume(finalVolume / 100);
        org.flashNight.arki.render.FrameBroadcaster.pushUiState("vb:" + Math.round(value));
    }

    public function getBGMVolume():Number {
        return bgmVolume;
    }
}
