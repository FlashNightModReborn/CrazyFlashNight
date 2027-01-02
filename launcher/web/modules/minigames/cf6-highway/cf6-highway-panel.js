/* global Panels, PanelScale, Bridge, MinigameHostBridge, Cf6HighwayKeys, Cf6HighwayAudio, Cf6HighwaySim, Cf6HighwayRender, window, document, performance, requestAnimationFrame, cancelAnimationFrame, matchMedia, fetch, Image */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.Cf6HighwayPanel = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var DESIGN_W = 1440;
    var DESIGN_H = 810;
    var STEP = 1 / 120;
    var DEFAULT_ASSETS_BASE = 'modules/minigames/cf6-highway/assets/';
    var DEFAULT_DRESSUP_BASE = 'assets/dressup/';

    function pad(v) { return String(Math.floor(v)).padStart(2, '0'); }
    function timeText(t) { return pad(t / 60) + ':' + pad(t % 60); }

    function readHostSfxEnabled() {
        var A = typeof window !== 'undefined' ? window.BootstrapAudio : null;
        if (A && typeof A.isSfxEnabled === 'function') return A.isSfxEnabled() !== false;
        return true;
    }

    function readReducedMotion() {
        if (typeof window === 'undefined') return false;
        if (window.CF7_REDUCED_PRESENTATION === true || window.CF7_LOW_EFFECTS === true || window.CF7_DISABLE_CSS_ANIMATIONS === true) {
            return true;
        }
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function resolveAssetUrl(base, rel) {
        if (typeof MinigameHostBridge !== 'undefined' && MinigameHostBridge && typeof MinigameHostBridge.resolveUrl === 'function') {
            return MinigameHostBridge.resolveUrl(base + rel);
        }
        return base + rel;
    }

    function loadImage(url) {
        return new Promise(function (resolve, reject) {
            var img = new Image();
            img.decoding = 'async';
            img.onload = function () { resolve(img); };
            img.onerror = function () { reject(new Error('Image load failed: ' + url)); };
            img.src = url;
        });
    }

    function buildMarkup(production, routeId, routeLabel, labels) {
        var routeCode = routeId === 'type61' ? 'CF6 · TYPE-61' : 'CF6 · HIST';
        var skipBtn = '<button type="button" class="cf6hw-secondary cf6hw-skip-btn" data-hw="skipHome">跳过飙车战</button>';
        var practiceBtns = production
            ? '<button type="button" class="cf6hw-secondary cf6hw-retreat-btn" data-hw="retreatHome">撤退返回基地</button>'
            : '<button type="button" class="cf6hw-secondary" data-hw="practice">从装甲车开始</button>'
              + '<button type="button" class="cf6hw-secondary" data-hw="breach">直冲大门</button>';
        var paceRow = production ? '' : (
            '<div class="cf6hw-setting"><label>车速倍率</label><input data-hw="pace" type="range" min="100" max="170" step="2" value="146"><output data-hw="paceVal">146%</output></div>'
        );
        return ''
            + '<div class="cf6hw-stage panel-scale-shell" data-hw="stage" data-route="' + routeId + '">'
            +   '<canvas class="cf6hw-canvas" data-hw="canvas" width="1440" height="810" aria-label="闪客快打6 A07 公路突围"></canvas>'
            +   '<div class="cf6hw-loading" data-hw="loading">'
            +     '<span class="cf6hw-loading-kicker">CF6 // OPERATION STING · A07</span>'
            +     '<span data-hw="loadingText">正在装配 83 号车…</span>'
            +     '<div class="cf6hw-loading-actions" data-hw="loadingActions" hidden>'
            +       '<button type="button" class="cf6hw-sub cf6hw-skip-action" data-hw="skipLoading">跳过飙车战</button>'
            +       '<button type="button" class="cf6hw-sub cf6hw-danger" data-hw="retreatLoading">撤退返回基地</button>'
            +     '</div>'
            +   '</div>'
            +   '<section class="cf6hw-home" data-hw="home" hidden>'
            +     '<header class="cf6hw-topbar">'
            +       '<div class="cf6hw-brand">'
            +         '<span class="cf6hw-kicker">CF6 // OPERATION STING · ' + routeCode + '</span>'
            +         '<div class="cf6hw-brand-row"><b>闪客快打 6 · 毒刺行动</b><span class="cf6hw-route-pill">' + routeLabel + '</span></div>'
            +       '</div>'
            +       '<div class="cf6hw-chapter-meta">'
            +         '<span class="cf6hw-meta-code">SECTOR A07</span>'
            +         '<span class="cf6hw-meta-sep"></span>'
            +         '<span>公路追击 · 紧接前情</span>'
            +       '</div>'
            +     '</header>'
            +     '<div class="cf6hw-briefing">'
            +       '<div class="cf6hw-episode">'
            +         '<span class="cf6hw-ep-code">A07</span>'
            +         '<span class="cf6hw-ep-arc">钢铁风暴</span>'
            +         '<span class="cf6hw-ep-ready"><i></i>83 号改装跑车就绪</span>'
            +       '</div>'
            +       '<h1 class="cf6hw-title">公路突围</h1>'
            +       '<p class="cf6hw-subtitle">追击逃离的 C.T. 部队，挤翻拦截装甲车，直接撞开地下研究所大门。</p>'
            +       '<div class="cf6hw-chips">'
            +         '<span class="cf6hw-chip">独立载具耐久 · 车毁免费重试</span>'
            +         '<span class="cf6hw-chip is-muted">冲卡尾杀直入过场漫画</span>'
            +       '</div>'
            +       '<nav class="cf6hw-start">'
            +         '<button type="button" class="cf6hw-primary" data-hw="go"><span>▸ 启动 83 号车 · 开始突围</span><svg viewBox="0 0 42 36" width="30" height="26"><path d="M5 4L17 18 5 32M21 4L33 18 21 32" fill="none" stroke="currentColor" stroke-width="5"/></svg></button>'
            +         (production ? skipBtn + practiceBtns : practiceBtns + skipBtn)
            +       '</nav>'
            +     '</div>'
            +     '<footer class="cf6hw-controls">'
            +       '<div class="cf6hw-keyboard"><span class="cf6hw-keys"><kbd>' + labels.up + '</kbd><kbd>' + labels.left + '</kbd><kbd>' + labels.down + '</kbd><kbd>' + labels.right + '</kbd></span><span>切线 / 侧撞</span></div>'
            +       '<div class="cf6hw-keyboard"><kbd>' + labels.fire + '</kbd><span>双联加特林</span></div>'
            +       '<div class="cf6hw-keyboard"><kbd>' + labels.boost + '</kbd><span>氮气冲撞</span></div>'
            +       '<div class="cf6hw-keyboard"><kbd class="cf6hw-esc">ESC</kbd><span>暂停 / 跳过</span></div>'
            +       '<div class="cf6hw-touch-guide">拖动连射，并排时侧撞 · 轻触氮气键冲撞</div>'
            +       '<div class="cf6hw-rule">Enter / Space 立即出发</div>'
            +     '</footer>'
            +   '</section>'
            +   '<div class="cf6hw-handoff" data-hw="handoff" hidden aria-live="polite">'
            +     '<div class="cf6hw-handoff-tag">A07 · 冲破封锁线</div>'
            +     '<div class="cf6hw-handoff-foot">'
            +       '<span class="cf6hw-handoff-note" data-hw="handoffText">已撞开地下研究所大门，正在衔接过场漫画…</span>'
            +       '<span class="cf6hw-handoff-meta" data-hw="handoffMeta"></span>'
            +     '</div>'
            +   '</div>'
            +   '<div class="cf6hw-modal" data-hw="modal" hidden>'
            +     '<section class="cf6hw-plate" role="dialog" aria-modal="true">'
            +       '<div class="cf6hw-overline" data-hw="context"></div>'
            +       '<h2 class="cf6hw-headline" data-hw="headline"></h2>'
            +       '<div class="cf6hw-result" data-hw="result" hidden><div class="cf6hw-tally"><small data-hw="award">推进用时</small><b class="cf6hw-points" data-hw="points"></b></div><div class="cf6hw-rank" data-hw="rank"></div></div>'
            +       '<div class="cf6hw-summary" data-hw="status"></div>'
            +       '<div class="cf6hw-tune" data-hw="tune">'
            +         paceRow
            +         '<div class="cf6hw-setting"><label>转向速度</label><input data-hw="steer" type="range" min="70" max="145" step="5" value="100"><output data-hw="steerVal">100%</output></div>'
            +         '<div class="cf6hw-setting"><label>松键滑行</label><input data-hw="drift" type="range" min="0" max="200" step="10" value="30"><output data-hw="driftVal">30 ms</output></div>'
            +         '<div class="cf6hw-setting"><label>巡航车宽</label><input data-hw="frame" type="range" min="32" max="44" step="1" value="38"><output data-hw="frameVal">38%</output></div>'
            +         '<div class="cf6hw-setting"><label>运镜强度</label><input data-hw="motion" type="range" min="0" max="100" step="10" value="100"><output data-hw="motionVal">100%</output></div>'
            +         '<div class="cf6hw-switches"><label><input type="checkbox" data-hw="auto">自动连射</label><label><input type="checkbox" data-hw="shake" checked>镜头震动</label><button type="button" data-hw="defaults">恢复默认</button></div>'
            +       '</div>'
            +       '<div class="cf6hw-mix" data-hw="mixPanel" hidden>'
            +         '<label>车战音效 <input type="range" data-hw="fxLevel" min="0" max="100" step="5" value="80"><output data-hw="fxOut">80%</output></label>'
            +         '<span class="cf6hw-bgm-note">背景音乐沿用游戏原生音频</span>'
            +       '</div>'
            +       '<div class="cf6hw-actions">'
            +         '<button type="button" class="cf6hw-primary" data-hw="proceed"></button>'
            +         '<button type="button" class="cf6hw-sub" data-hw="reset">重试本段</button>'
            +         '<button type="button" class="cf6hw-sub cf6hw-skip-action" data-hw="skipModal">跳过飙车战</button>'
            +         '<button type="button" class="cf6hw-sub" data-hw="againGate" hidden>再撞一次</button>'
            +         '<button type="button" class="cf6hw-sub" data-hw="back" hidden>回到标题</button>'
            +         '<button type="button" class="cf6hw-sub cf6hw-danger" data-hw="retreat">撤退返回基地</button>'
            +       '</div>'
            +       '<p class="cf6hw-foot" data-hw="foot"></p>'
            +       '<div class="cf6hw-bridge-status" data-hw="bridgeStatus" aria-live="polite"></div>'
            +     '</section>'
            +   '</div>'
            +   '<div class="cf6hw-tools" data-hw="tools" hidden>'
            +     '<button type="button" data-hw="audio" aria-label="关闭音效" title="关闭音效 (M)"><svg viewBox="0 0 24 24"><path fill="currentColor" stroke="none" d="M2 9H6L12 4V20L6 15H2Z"/><g data-hw="waves"><path d="M15 8Q19 12 15 16M18 5Q25 12 18 19"/></g><g data-hw="silent" style="display:none"><path d="M15 9L21 15M21 9L15 15"/></g></svg></button>'
            +     '<button type="button" data-hw="pause" aria-label="暂停" title="暂停 / 跳过 (Esc)" hidden><svg viewBox="0 0 24 24"><path stroke-width="5" d="M8 4V20M16 4V20"/></svg></button>'
            +   '</div>'
            +   '<button type="button" class="cf6hw-dash" data-hw="dash" hidden>氮气</button>'
            +   '<button type="button" class="cf6hw-intercept" data-hw="intercept" hidden>截雷</button>'
            + '</div>';
    }

    /**
     * 可复用运行时（生产 Panel 与 dev/harness.html 共用同一核心逻辑，零全局污染）。
     */
    function createRuntime(rootEl, initData, transport) {
        initData = initData || {};
        transport = transport || {};
        var production = initData.source === 'cf6_a07'
            || (initData.v === 1 && typeof initData.sessionId === 'string' && initData.sessionId.indexOf('cf6hw:') === 0);
        var assetsBase = initData.assetsBase || DEFAULT_ASSETS_BASE;
        var dressupBase = initData.dressupBase || DEFAULT_DRESSUP_BASE;
        var routeId = initData.routeId === 'type61' ? 'type61' : 'historical';
        var routeLabel = routeId === 'type61' ? '61 计划' : '史实路线';
        var bindings = Cf6HighwayKeys.buildBindings(initData.keys);
        var reduced = readReducedMotion();

        rootEl.innerHTML = buildMarkup(production, routeId, routeLabel, bindings.labels);

        function q(name) { return rootEl.querySelector('[data-hw="' + name + '"]'); }

        var stageEl = q('stage');
        var canvas = q('canvas');
        var disposers = [];
        function listen(target, ev, fn, opts) {
            if (!target) return;
            target.addEventListener(ev, fn, opts);
            disposers.push(function () { target.removeEventListener(ev, fn, opts); });
        }

        var disposed = false;
        var ready = false;
        var finishing = false;
        var retreatArmed = false;
        var lastActivitySent = null;
        var rafId = 0;
        var prevNow = 0;
        var bank = 0;
        var pressedKeys = new Set();
        var renderer = null;
        var scaleHandle = null;

        var audio = Cf6HighwayAudio.createAudio({}, readHostSfxEnabled());

        function reportActivity(isActive) {
            var next = !!isActive && !disposed && !finishing && !document.hidden;
            if (next === lastActivitySent) return;
            lastActivitySent = next;
            if (typeof transport.onActivity === 'function') transport.onActivity(next);
        }

        function stopLoop() {
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = 0;
            }
        }

        function ensureLoop() {
            if (disposed || rafId) return;
            var mode = sim.state.mode;
            if (document.hidden || (mode !== 'play' && mode !== 'home')) return;
            prevNow = performance.now();
            bank = 0;
            rafId = requestAnimationFrame(tick);
        }

        function syncInputToSim() {
            var dx = (bindings.isActionHeld('right', pressedKeys) ? 1 : 0)
                - (bindings.isActionHeld('left', pressedKeys) ? 1 : 0);
            var dz = (bindings.isActionHeld('down', pressedKeys) ? 1 : 0)
                - (bindings.isActionHeld('up', pressedKeys) ? 1 : 0);
            sim.setInput({
                dx: dx,
                dz: dz,
                fire: bindings.isActionHeld('fire', pressedKeys),
                boost: bindings.isActionHeld('boost', pressedKeys)
            });
        }

        function updateAudioButton() {
            var on = audio.isUserEnabled();
            var waves = q('waves');
            var silent = q('silent');
            var btn = q('audio');
            if (waves) waves.style.display = on ? '' : 'none';
            if (silent) silent.style.display = on ? 'none' : '';
            if (btn) {
                var words = on ? '关闭音效' : '开启音效';
                btn.title = words + ' (M)';
                btn.setAttribute('aria-label', words);
            }
        }

        function setBridgeStatus(text) {
            var el = q('bridgeStatus');
            if (el) el.textContent = text || '';
        }

        function setActionButtonsDisabled(disabled) {
            var names = ['go', 'skipHome', 'retreatHome', 'proceed', 'reset', 'skipModal', 'retreat', 'skipLoading', 'retreatLoading'];
            for (var i = 0; i < names.length; i++) {
                var b = q(names[i]);
                if (b) b.disabled = !!disabled;
            }
        }

        function submitTerminal(reason) {
            if (disposed || finishing) return;
            finishing = true;
            retreatArmed = false;
            reportActivity(false);
            stopLoop();
            audio.silence();
            setActionButtonsDisabled(true);
            var statusLabel = reason === 'retreat' ? '正在撤退返回基地…'
                : reason === 'skip' ? '正在跳过飙车战并进入下一段…'
                : reason === 'failed' ? '资源加载失败，正在切回游戏…'
                : '已撞开地下研究所大门，正在衔接过场漫画…';
            setBridgeStatus(statusLabel);
            var handoffTxt = q('handoffText');
            if (handoffTxt && reason === 'complete') handoffTxt.textContent = statusLabel;
            var loadTxt = q('loadingText');
            if (sim.state.mode === 'loading' && loadTxt) loadTxt.textContent = statusLabel;
            if (typeof transport.onFinish === 'function') {
                var ok = transport.onFinish(reason, {
                    score: sim.state.run ? sim.state.run.score : 0,
                    retries: sim.state.run ? sim.state.run.retries : 0
                });
                if (ok === false) {
                    handleTerminalRejected('连接暂时不可用，请点击继续重试。');
                }
            }
        }

        function handleTerminalRejected(message) {
            if (disposed) return;
            finishing = false;
            setActionButtonsDisabled(false);
            if (sim.state.mode === 'win' && production) {
                var handoff = q('handoff');
                if (handoff) handoff.hidden = true;
                var modal = q('modal');
                if (modal) modal.hidden = false;
            }
            setBridgeStatus(message || '游戏暂未确认当前请求，请重试。');
        }

        function syncModalUi() {
            var st = sim.state;
            var mode = st.mode;
            var home = mode === 'home';
            var live = mode === 'play';
            var pause = mode === 'pause';
            var won = mode === 'win';
            var lost = mode === 'wreck';
            var touch = !!(window.matchMedia && window.matchMedia('(pointer:coarse)').matches);
            var autoComicHandoff = won && production;

            stageEl.setAttribute('data-mode', mode);
            q('home').hidden = !home;
            q('mixPanel').hidden = !pause;
            q('handoff').hidden = !autoComicHandoff;
            q('modal').hidden = live || home || mode === 'loading' || autoComicHandoff;
            q('tools').hidden = !ready || !!(live && st.scene && st.scene.breakTime) || autoComicHandoff;
            q('pause').hidden = !live;
            q('dash').hidden = !(live && st.scene && !st.scene.breakTime && touch);
            q('intercept').hidden = true;
            if (ready) q('loading').hidden = true;
            q('result').hidden = !won || production;
            q('modal').classList.toggle('cf6hw-report', won && !production);

            retreatArmed = false;
            var retreatBtn = q('retreat');
            if (retreatBtn) {
                retreatBtn.textContent = '撤退返回基地';
                retreatBtn.hidden = !production || won;
            }

            if (live || home || mode === 'loading') {
                reportActivity(live && st.scene && !st.scene.end && !st.scene.breakTime);
                if (live || home) ensureLoop();
                return;
            }

            stopLoop();
            reportActivity(false);
            audio.silence();

            var run = st.run;
            var scene = st.scene;
            var hero = st.hero;
            var part = run.start === 1 ? '装甲追击' : run.start === 2 ? '直冲大门' : '0' + (st.stage + 1) + '   ' + scene.name;
            q('context').textContent = 'CF6 // A07  ·  ' + part;
            q('headline').textContent = pause ? '暂停驾驶' : lost ? '座驾损毁' : run.start === 1 ? '装甲突围完成' : '突破封锁线';
            if (won && !production) {
                q('points').textContent = timeText(run.elapsed);
                q('rank').textContent = '击破 ' + run.kills + ' · 演练 ' + sim.grade();
                q('award').textContent = run.start === 0 ? '突围用时' : run.start === 1 ? '装甲追击用时' : '破门用时';
            }
            q('status').textContent = pause
                ? '车体耐久  ' + hero.hp + ' / 100       驾驶时间  ' + timeText(run.elapsed)
                : lost
                    ? scene.cause + '    ·    已用时 ' + timeText(run.elapsed) + '    ·    重试 ' + run.retries + ' 次'
                    : production
                        ? '已撞开地下研究所大门 · 用时 ' + timeText(run.elapsed) + ' · 剩余耐久 ' + hero.hp + ' / 100'
                        : run.start === 2
                            ? '击破 ' + run.kills + '　　最高连撞 ' + run.peak + '　　撞破盾墙 ' + scene.lines + ' 排'
                            : '最高连撞 ' + run.peak + '　 切线命中 ' + run.cuts + '　 侧撞 ' + run.sides
                              + '　 压栏 ' + run.grindTime.toFixed(1) + ' 秒　 残骸击飞 ' + run.wreckHits;
            q('tune').hidden = !pause;
            q('reset').hidden = !pause;
            q('skipModal').hidden = won;
            q('againGate').hidden = production || !won || run.start !== 0;
            q('back').hidden = production;
            q('proceed').textContent = pause
                ? '继续驾驶'
                : lost
                    ? '免费重试'
                    : production
                        ? '进入过场漫画'
                        : (run.start === 0 ? '再跑一局' : '再撞一次');

            var L = bindings.labels;
            q('foot').textContent = pause
                ? '并排时按住 ' + L.up + ' 或 ' + L.down + ' 压向护栏　·　重按 ' + L.fire + ' 截雷'
                : lost
                    ? '按 R 或回车满耐久重试本段（已用时间保留），也可直接跳过。'
                    : production
                        ? '若游戏暂未响应，请点击上方「进入过场漫画」重新衔接。'
                        : '用时 ' + timeText(run.elapsed) + '　·　重试 ' + run.retries + ' 次　·　剩余耐久 '
                          + hero.hp + ' / 100　·　参考分 ' + run.score
                          + (run.start !== 2 ? '　·　截雷 ' + run.intercepts + '　·　重撞 ' + run.blows : '')
                          + (run.perfect ? '　·　无伤破甲' : '');

            if (autoComicHandoff) {
                var meta = q('handoffMeta');
                if (meta) {
                    meta.textContent = '用时 ' + timeText(run.elapsed)
                        + (run.retries ? ' · 重试 ' + run.retries + ' 次' : '')
                        + ' · 耐久 ' + hero.hp + '/100';
                }
                submitTerminal('complete');
            }
        }

        var sim = Cf6HighwaySim.createSim({
            productionMode: production,
            reducedMotion: reduced,
            fx: audio,
            onModeChange: function () {
                pressedKeys.clear();
                syncInputToSim();
                syncModalUi();
                if (renderer && ready) renderer.paint(false);
            }
        });

        function syncTuning() {
            var cfg = sim.state.cfg;
            var paceEl = q('pace');
            if (paceEl && !production) {
                cfg.pace = +paceEl.value;
                q('paceVal').value = cfg.pace + '%';
            } else {
                cfg.pace = Cf6HighwaySim.PRODUCTION_PACE;
            }
            cfg.frame = +q('frame').value;
            q('frameVal').value = cfg.frame + '%';
            cfg.steer = +q('steer').value / 100;
            q('steerVal').value = q('steer').value + '%';
            cfg.drift = +q('drift').value / 1000;
            q('driftVal').value = q('drift').value + ' ms';
            cfg.motion = +q('motion').value / 100;
            q('motionVal').value = q('motion').value + '%';
            cfg.auto = q('auto').checked;
            cfg.shake = q('shake').checked;
        }

        function setFxSlider() {
            var val = +q('fxLevel').value;
            audio.setFxLevel(val * 0.01);
            q('fxOut').value = val + '%';
        }

        q('motion').value = sim.state.cfg.motion * 100;
        q('shake').checked = sim.state.cfg.shake;
        ['pace', 'steer', 'drift', 'frame', 'motion', 'auto', 'shake'].forEach(function (k) {
            var el = q(k);
            if (el) listen(el, 'input', syncTuning);
        });
        listen(q('fxLevel'), 'input', setFxSlider);
        listen(q('defaults'), 'click', function () {
            q('fxLevel').value = 80;
            setFxSlider();
            if (q('pace')) q('pace').value = 146;
            q('steer').value = 100;
            q('drift').value = 30;
            q('frame').value = 38;
            q('motion').value = reduced ? 0 : 100;
            q('shake').checked = !reduced;
            q('auto').checked = false;
            syncTuning();
        });

        function pauseGame() {
            if (finishing) return;
            var mode = sim.state.mode;
            if (mode === 'play' && sim.state.scene && !sim.state.scene.end && !sim.state.scene.breakTime) {
                sim.setMode('pause');
                audio.click();
            } else if (mode === 'pause') {
                sim.setMode('play');
                audio.click();
            }
        }

        function proceed() {
            if (finishing || !ready) return;
            audio.wake();
            var mode = sim.state.mode;
            if (mode === 'pause') pauseGame();
            else if (mode === 'wreck') sim.retry();
            else if (mode === 'home') sim.begin(0);
            else if (mode === 'win') {
                if (production) submitTerminal('complete');
                else sim.begin(sim.state.run.start);
            }
        }

        function handleRetreatClick() {
            if (finishing) return;
            if (!retreatArmed) {
                retreatArmed = true;
                var b = q('retreat');
                if (b) b.textContent = '确认撤退返回基地';
                setBridgeStatus('再次点击「确认撤退返回基地」将放弃本段并返回书架/基地。');
                return;
            }
            submitTerminal('retreat');
        }

        listen(q('go'), 'click', proceed);
        listen(q('practice'), 'click', function () { audio.wake(); sim.begin(1); });
        listen(q('breach'), 'click', function () { audio.wake(); sim.begin(2); });
        listen(q('againGate'), 'click', function () { audio.wake(); sim.begin(2); });
        listen(q('pause'), 'click', pauseGame);
        listen(q('back'), 'click', function () { if (!production) { sim.toHome(); audio.click(); } });
        listen(q('reset'), 'click', function () { if (!finishing) sim.retry(); });
        listen(q('proceed'), 'click', proceed);
        listen(q('audio'), 'click', function () { audio.toggle(); updateAudioButton(); });
        listen(q('skipHome'), 'click', function () { submitTerminal('skip'); });
        listen(q('skipModal'), 'click', function () { submitTerminal('skip'); });
        listen(q('skipLoading'), 'click', function () { submitTerminal('skip'); });
        listen(q('retreatHome'), 'click', function () { submitTerminal('retreat'); });
        listen(q('retreatLoading'), 'click', function () { submitTerminal('retreat'); });
        listen(q('retreat'), 'click', handleRetreatClick);
        listen(q('dash'), 'pointerdown', function (e) { e.preventDefault(); sim.triggerBoostPress(0.15); });
        listen(q('intercept'), 'pointerdown', function (e) { e.preventDefault(); sim.triggerFirePress(0.14); });

        var buttons = rootEl.querySelectorAll('button');
        for (var bi = 0; bi < buttons.length; bi++) {
            (function (btn) { listen(btn, 'click', function () { btn.blur(); }); })(buttons[bi]);
        }

        var lastEscAt = 0;
        function handleKeyDown(e) {
            if (disposed || finishing) return;
            var k = e.code;
            if (sim.state.mode === 'loading' || e.metaKey || e.ctrlKey || e.altKey || !bindings.isTrackedCode(k)) return;
            if (e.target && e.target.tagName === 'INPUT' && (k.indexOf('Arrow') === 0 || k === 'Space')) return;
            if (e.target && e.target.tagName === 'BUTTON' && (k === 'Enter' || k === 'Space')) return;
            e.preventDefault();
            if (e.repeat) return;
            if (k === 'KeyM') { audio.toggle(); updateAudioButton(); return; }
            if (k === 'Escape' || k === 'KeyP') {
                if (k === 'Escape') {
                    var nowEsc = performance.now();
                    if (nowEsc - lastEscAt < 120) return;
                    lastEscAt = nowEsc;
                }
                if (sim.state.mode === 'play' || sim.state.mode === 'pause') pauseGame();
                else if (!production && (sim.state.mode === 'wreck' || sim.state.mode === 'win')) sim.toHome();
                return;
            }
            if (k === 'Enter' || k === 'NumpadEnter' || ((sim.state.mode === 'home' || sim.state.mode === 'wreck') && k === 'Space')) {
                proceed();
                return;
            }
            if (k === 'KeyR' && (sim.state.mode === 'wreck' || sim.state.mode === 'pause')) {
                sim.retry();
                return;
            }
            if (sim.state.mode !== 'play' || !sim.state.scene || sim.state.scene.end || sim.state.scene.breakTime) return;
            audio.wake();
            pressedKeys.add(k);
            syncInputToSim();
            if (bindings.isActionCode('boost', k)) sim.triggerBoostPress(0.14);
            if (bindings.isActionCode('fire', k)) sim.triggerFirePress(0.115);
        }

        function handleKeyUp(e) {
            if (disposed) return;
            if (pressedKeys.delete(e.code)) syncInputToSim();
        }

        listen(window, 'keydown', handleKeyDown);
        listen(window, 'keyup', handleKeyUp);

        var pointerId = null;
        function updatePointer(e) {
            var b = canvas.getBoundingClientRect();
            if (!b.width || !b.height) return;
            sim.setPointer({
                id: e.pointerId,
                x: ((e.clientX - b.left) / b.width) * DESIGN_W,
                z: ((e.clientY - b.top) / b.height) * DESIGN_H + 40
            }, true);
        }
        listen(canvas, 'contextmenu', function (e) { e.preventDefault(); });
        listen(canvas, 'pointerdown', function (e) {
            if (finishing || sim.state.mode !== 'play' || !sim.state.scene || sim.state.scene.end || sim.state.scene.breakTime) return;
            if (e.button === 2) { sim.triggerBoostPress(0.14); return; }
            if (e.button !== 0) return;
            audio.wake();
            pointerId = e.pointerId;
            if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
            updatePointer(e);
            sim.triggerFirePress(0.125);
        });
        listen(canvas, 'pointermove', function (e) {
            if (pointerId === e.pointerId) updatePointer(e);
        });
        function clearPointer(e) {
            if (pointerId === e.pointerId) {
                pointerId = null;
                sim.setPointer(null, false);
            }
        }
        listen(canvas, 'pointerup', clearPointer);
        listen(canvas, 'pointercancel', clearPointer);
        listen(canvas, 'lostpointercapture', clearPointer);

        function onFocusLost() {
            if (disposed) return;
            pressedKeys.clear();
            syncInputToSim();
            sim.clearInput();
            if (sim.state.mode === 'play' && sim.state.scene && !sim.state.scene.end && !sim.state.scene.breakTime) {
                sim.setMode('pause');
            } else {
                reportActivity(false);
                stopLoop();
                audio.silence();
            }
        }

        listen(window, 'blur', onFocusLost);
        listen(document, 'visibilitychange', function () {
            if (document.hidden) onFocusLost();
            else ensureLoop();
        });

        function tick(now) {
            rafId = 0;
            if (disposed) return;
            var mode = sim.state.mode;
            if (document.hidden || (mode !== 'play' && mode !== 'home')) {
                audio.silence();
                return;
            }
            var elapsed = Math.max(0, Math.min(0.1, (now - prevNow) / 1000));
            prevNow = now;
            bank += elapsed;
            while (bank >= STEP) {
                bank -= STEP;
                sim.step(STEP);
                if (sim.state.mode !== 'play' && sim.state.mode !== 'home') break;
            }
            var st = sim.state;
            var inFinale = !!(st.mode === 'play' && st.scene && st.scene.breakTime);
            var live = st.mode === 'play' && st.hero && st.scene && !st.scene.end && !st.scene.breakTime;
            reportActivity(live);
            audio.tick(live, st);
            var toolsEl = q('tools');
            if (toolsEl) toolsEl.hidden = !ready || inFinale || (st.mode === 'win' && production);
            var touch = !!(window.matchMedia && window.matchMedia('(pointer:coarse)').matches);
            if (renderer) renderer.paint(touch);
            if (touch && st.mode === 'play' && st.hero) {
                q('dash').hidden = inFinale;
                q('dash').style.opacity = st.hero.charge >= 1 || st.hero.dash > 0 ? '1' : '0.5';
                q('intercept').hidden = inFinale || !st.mines.some(sim.canCatch);
            }
            if (!disposed && (sim.state.mode === 'play' || sim.state.mode === 'home')) {
                rafId = requestAnimationFrame(tick);
            }
        }

        function applyStageFit() {
            var w = rootEl.clientWidth || window.innerWidth;
            var h = rootEl.clientHeight || window.innerHeight;
            var s = Math.min(w / DESIGN_W, h / DESIGN_H);
            if (!(s > 0)) s = 1;
            stageEl.style.transform = 'scale(' + s.toFixed(4) + ')';
            stageEl.style.left = ((w - DESIGN_W * s) / 2) + 'px';
            stageEl.style.top = ((h - DESIGN_H * s) / 2) + 'px';
            if (renderer) {
                renderer.setPixelDensity(s);
                if (ready) renderer.paint(false);
            }
        }

        function attachScale() {
            if (typeof PanelScale !== 'undefined' && PanelScale && typeof PanelScale.attach === 'function') {
                scaleHandle = PanelScale.attach(stageEl, DESIGN_W, DESIGN_H, {
                    onUpdate: function () { applyStageFit(); }
                });
            }
            listen(window, 'resize', applyStageFit);
            applyStageFit();
        }

        attachScale();
        syncTuning();
        updateAudioButton();

        // 异步加载静态图集 + 复用 dressup 皮肤 + 音效
        var manifestUrl = resolveAssetUrl(assetsBase, 'manifest.json');
        fetch(manifestUrl)
            .then(function (resp) {
                if (!resp.ok) throw new Error('manifest HTTP ' + resp.status);
                return resp.json();
            })
            .then(function (manifest) {
                if (disposed) return null;
                var imgMap = {};
                var jobs = [];
                jobs.push(loadImage(resolveAssetUrl(assetsBase, manifest.panelImage)).then(function (im) {
                    imgMap.panel = im;
                }));
                var localArt = manifest.localArt || [];
                for (var i = 0; i < localArt.length; i++) {
                    (function (key) {
                        jobs.push(loadImage(resolveAssetUrl(assetsBase, 'art/' + key + '.webp')).then(function (im) {
                            imgMap[key] = im;
                        }));
                    })(localArt[i]);
                }
                var dressupArt = manifest.dressupArt || {};
                var dKeys = Object.keys(dressupArt);
                for (var di = 0; di < dKeys.length; di++) {
                    (function (key, uri) {
                        jobs.push(loadImage(resolveAssetUrl(dressupBase, uri)).then(function (im) {
                            imgMap[key] = im;
                        }));
                    })(dKeys[di], dressupArt[dKeys[di]]);
                }
                var sfxBuffers = {};
                var sfxEntries = manifest.sfx || {};
                var sKeys = Object.keys(sfxEntries);
                for (var si = 0; si < sKeys.length; si++) {
                    (function (name, rel) {
                        jobs.push(
                            fetch(resolveAssetUrl(assetsBase, rel))
                                .then(function (r) { return r.ok ? r.arrayBuffer() : null; })
                                .then(function (ab) { if (ab) sfxBuffers[name] = ab; })
                                .catch(function () {})
                        );
                    })(sKeys[si], sfxEntries[sKeys[si]]);
                }
                return Promise.all(jobs).then(function () {
                    return { manifest: manifest, imgMap: imgMap, sfxBuffers: sfxBuffers };
                });
            })
            .then(function (loaded) {
                if (disposed || !loaded) return;
                audio.setRawBuffers(loaded.sfxBuffers);
                renderer = Cf6HighwayRender.createRenderer(canvas, loaded.manifest, loaded.imgMap, sim, bindings);
                var w = rootEl.clientWidth || DESIGN_W;
                var h = rootEl.clientHeight || DESIGN_H;
                renderer.setPixelDensity(Math.min(w / DESIGN_W, h / DESIGN_H));
                renderer.init();
                ready = true;
                sim.setMode('home');
                renderer.paint(false);
                if (typeof transport.onPrepared === 'function') transport.onPrepared();
            })
            .catch(function (err) {
                if (disposed) return;
                if (typeof console !== 'undefined' && console.error) console.error('[cf6-highway] load failed:', err);
                var loadText = q('loadingText');
                if (loadText) loadText.textContent = '载具资源装载失败，正在尝试回退…';
                var loadActions = q('loadingActions');
                if (loadActions) loadActions.hidden = false;
                if (production) submitTerminal('failed');
            });

        return {
            sim: sim,
            bindings: bindings,
            setHostSfxEnabled: function (enabled) { audio.setHostSfxEnabled(enabled); },
            handleRequestClose: function (reason) {
                if (finishing) return true;
                if (reason === 'escape') {
                    var nowEsc = performance.now();
                    if (nowEsc - lastEscAt < 120) return true;
                    lastEscAt = nowEsc;
                    if (sim.state.mode === 'play' || sim.state.mode === 'pause') {
                        pauseGame();
                        return true;
                    }
                    if (sim.state.mode === 'home') {
                        return true;
                    }
                }
                return true;
            },
            handleTerminalRejected: handleTerminalRejected,
            requestSkip: function () { submitTerminal('skip'); },
            dispose: function () {
                if (disposed) return;
                disposed = true;
                reportActivity(false);
                stopLoop();
                pressedKeys.clear();
                for (var i = disposers.length - 1; i >= 0; i--) {
                    try { disposers[i](); } catch (ignore) {}
                }
                disposers.length = 0;
                if (scaleHandle) { scaleHandle.detach(); scaleHandle = null; }
                if (renderer) { renderer.dispose(); renderer = null; }
                audio.dispose();
                rootEl.textContent = '';
            }
        };
    }

    // ── Panels.register('cf6-highway') 生产宿主适配层 ──
    var panelRoot = null;
    var activeRuntime = null;
    var activeSession = null;
    var callSeq = 0;

    function sendDomainCommand(cmd, extraPayload) {
        if (!activeSession || typeof Bridge === 'undefined' || !Bridge || typeof Bridge.send !== 'function') {
            return false;
        }
        var callId = 'cf6hw-' + Date.now().toString(36) + '-' + (++callSeq);
        var payload = Object.assign({
            v: 1,
            sessionId: activeSession.sessionId,
            slot: activeSession.slot,
            sceneId: activeSession.sceneId,
            routeId: activeSession.routeId
        }, extraPayload || {});
        if (cmd !== 'activity') activeSession.pendingCallId = callId;
        try {
            return Bridge.send({
                type: 'panel',
                panel: 'cf6-highway',
                domain: 'cf6-highway',
                cmd: cmd,
                callId: callId,
                panelInstanceId: activeSession.panelInstanceId,
                payload: payload
            }) === true;
        } catch (ignore) {
            return false;
        }
    }

    function onPanelResponse(msg) {
        if (!activeSession || !msg || msg.panel !== 'cf6-highway' || msg.domain !== 'cf6-highway') return;
        if (msg.panelInstanceId !== activeSession.panelInstanceId || msg.sessionId !== activeSession.sessionId) return;
        if (msg.callId && activeSession.pendingCallId && msg.callId !== activeSession.pendingCallId) return;
        if (msg.success !== true && activeRuntime && msg.cmd !== 'prepared') {
            activeRuntime.handleTerminalRejected('游戏暂未确认操作（' + (msg.error || 'rejected') + '），可再次点击重试。');
        }
    }

    function onAudioPrefs(msg) {
        if (!activeRuntime || !msg) return;
        if (typeof msg.sfxEnabled === 'boolean') activeRuntime.setHostSfxEnabled(msg.sfxEnabled);
    }

    function cleanupPanel() {
        if (typeof Bridge !== 'undefined' && Bridge && typeof Bridge.off === 'function') {
            Bridge.off('panel_resp', onPanelResponse);
            Bridge.off('audioPrefs', onAudioPrefs);
        }
        if (activeRuntime) {
            activeRuntime.dispose();
            activeRuntime = null;
        }
        activeSession = null;
        if (panelRoot) panelRoot.textContent = '';
    }

    function createPanel() {
        panelRoot = document.createElement('section');
        panelRoot.className = 'cf6-highway-panel';
        panelRoot.setAttribute('aria-label', '闪客快打6 A07 公路突围');
        return panelRoot;
    }

    function onOpenPanel(el, initData) {
        cleanupPanel();
        panelRoot = el;
        var data = initData && typeof initData === 'object' ? initData : {};
        var isProduction = data.source === 'cf6_a07'
            || (data.v === 1 && typeof data.sessionId === 'string' && data.sessionId.indexOf('cf6hw:') === 0);
        activeSession = isProduction ? {
            sessionId: String(data.sessionId || ''),
            slot: String(data.slot || ''),
            sceneId: String(data.sceneId || ''),
            routeId: String(data.routeId || 'historical'),
            panelInstanceId: String(data.panelInstanceId || ''),
            pendingCallId: ''
        } : null;

        if (typeof Bridge !== 'undefined' && Bridge && typeof Bridge.on === 'function') {
            Bridge.on('panel_resp', onPanelResponse);
            Bridge.on('audioPrefs', onAudioPrefs);
        }

        activeRuntime = createRuntime(el, data, {
            onPrepared: function () {
                if (activeSession) sendDomainCommand('prepared');
            },
            onActivity: function (active) {
                if (activeSession) sendDomainCommand('activity', { active: !!active });
            },
            onFinish: function (reason) {
                if (!activeSession) return true;
                return sendDomainCommand(reason);
            }
        });
        return true;
    }

    function onRebindPanel(el, initData) {
        return onOpenPanel(el, initData);
    }

    function onRequestClosePanel(reason) {
        if (activeRuntime) return activeRuntime.handleRequestClose(reason);
        return true;
    }

    if (typeof Panels !== 'undefined' && Panels && typeof Panels.register === 'function') {
        Panels.register('cf6-highway', {
            create: createPanel,
            onOpen: onOpenPanel,
            onRebind: onRebindPanel,
            onRequestClose: onRequestClosePanel,
            onClose: cleanupPanel,
            onForceClose: cleanupPanel
        });
    }

    return {
        DESIGN_W: DESIGN_W,
        DESIGN_H: DESIGN_H,
        createRuntime: createRuntime
    };
});
