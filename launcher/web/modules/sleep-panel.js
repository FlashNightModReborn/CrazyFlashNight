/* 床铺调时：单一 24 小时天穹盘 + 时段卡 + 单一时刻控件；本地草稿只经主按钮一次提交。 */
(function() {
    'use strict';
    var R = SleepRuntime, shell, root, scale, mux, instance = '', openerToken = '', recoveryToken = '';
    var LAST_STORAGE_KEY = 'cf7.sleep.lastTargetMinutes.v1';
    var state, draft = 360, draftMode = 'flowing', phase = 'closed', busy = false, generation = 0, drag, closeTimer;
    var disposers = [], errorText = '', invalidTime = false, palette, motionPreference;
    var seeded = false, cardSignature = '', modeSignature = '', lastUsed = readStoredLast(), typing = '', journeyFrom = null, journey = null;
    var stageMinute = null, stageTarget = 360, stageFrame = 0, stageAt = 0, lastTickAt = 0, detailOpen = false;
    var CX = 220, CY = 220, BAND = 187, STAGE = 118, RING_INNER = 124, RING_OUTER = 218, JOURNEY_MS = 800;
    var WIN = {cx:220, bottom:226, half:34, rise:58, sun:40, moon:34};
    var MODES = [{id:'flowing', label:'流动'}, {id:'frozen', label:'定格'}, {id:'always_day', label:'恒昼'}];
    var errors = {
        cycle_disabled:'昼夜循环已关闭（恒昼），床铺暂时无法调时。可在上方切换昼夜模式，或在 游戏设置 › 画面与战斗 修改。',
        settings_unavailable:'当前无法同步修改昼夜设置（存档暂不可保存或设置页有未完成操作），请稍后或前往游戏设置重试。',
        context_changed:'已经离开这张床，请关闭面板后重新打开。', stale_token:'这次休息已失效，请从床铺重新打开。',
        clock_unavailable:'游戏时钟暂时不可用，请重新打开面板。', sleep_unavailable:'睡眠服务尚未准备好。',
        disconnected:'游戏连接已断开，请恢复连接后再试。', not_sent:'请求未能发送，请再试一次。',
        timeout:'尚未确认入睡结果，请先核对上次结果。', client_timeout:'尚未确认入睡结果，请先核对上次结果。',
        malformed_response:'暂时无法确认入睡结果，请先核对。', reconcile_required:'请先核对上次入睡结果。',
        panel_instance_expired:'面板已失效，请从床铺重新打开。'
    };
    var EMBLEM_MINUTES = {dawn:390, day:720, dusk:1140, night:1290};
    function readStoredLast() {
        try {
            var raw = window.localStorage.getItem(LAST_STORAGE_KEY);
            if (raw !== null && /^\d{1,4}$/.test(raw)) { var n = Number(raw); if (R.minute(n)) return n; }
        } catch (_) {}
        return null;
    }
    function writeStoredLast(value) {
        if (!R.minute(value)) return;
        try { window.localStorage.setItem(LAST_STORAGE_KEY, String(value)); } catch (_) {}
    }
    function el(id) { return root.querySelector('#sleep-' + id); }
    function listen(node, event, handler, options) {
        node.addEventListener(event, handler, options);
        disposers.push(function() { node.removeEventListener(event, handler, options); });
    }
    function cue(name) {
        try { if (window.BootstrapAudio && typeof window.BootstrapAudio.cue === 'function') window.BootstrapAudio.cue(name); } catch (_) {}
    }
    // 拨动机械音：同一手势内限频，避免拖动时连成噪声。
    function tick() { var now = Date.now(); if (now - lastTickAt < 55) return; lastTickAt = now; cue('toggle'); }
    function rgb(color) { return 'rgb(' + color.join(',') + ')'; }
    function motionReduced() { return !!(motionPreference && motionPreference.matches); }
    // 指针、此刻点与睡眠弧共用同一极坐标：正午在顶、子夜在底。
    function polar(minutes, radius) {
        var a = R.dialAngle(minutes) * Math.PI / 180;
        return [CX + radius * Math.sin(a), CY - radius * Math.cos(a)];
    }
    function pt(p) { return p[0].toFixed(2) + ' ' + p[1].toFixed(2); }
    function ringWedge(from, to, inner, outer) {
        return 'M' + pt(polar(from, outer)) + 'A' + outer + ' ' + outer + ' 0 0 1 ' + pt(polar(to, outer))
            + 'L' + pt(polar(to, inner)) + 'A' + inner + ' ' + inner + ' 0 0 0 ' + pt(polar(from, inner)) + 'Z';
    }
    function jitter(seed) { var x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); }
    function windowPath() {
        var l = WIN.cx - 60, r = WIN.cx + 60;
        return 'M' + l + ' ' + WIN.bottom + 'V176A60 60 0 0 1 ' + r + ' 176V' + WIN.bottom + 'Z';
    }
    // 宿舍窗景：按真实床铺来源绘制简化剪影；定情信物只在下发 keepsake=true 时出现。
    function furniture(bed, keepsake) {
        var desk = '<g class="sleep-desk"><rect x="196" y="284" width="96" height="6" class="sleep-wood-dark"/>'
            + '<path d="M202 290v24M286 290v24" class="sleep-leg"/>'
            + '<rect x="206" y="270" width="9" height="14" class="sleep-book-a"/><rect x="216" y="273" width="7" height="11" class="sleep-book-b"/>'
            + '<path d="M270 284h12M276 284l-8-14 10-8" class="sleep-lamp-arm"/><path d="M272 258l14 6-6 9z" class="sleep-lamp-shade"/></g>';
        if (bed === 'university') {
            return '<g class="sleep-shelf"><rect x="120" y="232" width="40" height="80" class="sleep-wood"/>'
                + '<path d="M120 258h40M120 284h40" class="sleep-wood-line"/>'
                + '<rect x="126" y="240" width="7" height="18" class="sleep-book-a"/><rect x="134" y="243" width="6" height="15" class="sleep-book-b"/>'
                + '<rect x="142" y="266" width="8" height="18" class="sleep-book-b"/><rect x="128" y="290" width="12" height="22" class="sleep-book-a"/></g>'
                + desk + '<path d="M232 270v42M232 290h22M254 290v22" class="sleep-chair"/>';
        }
        var deluxe = bed === 'deluxe';
        var ladderRungs = '';
        for (var y = 262; y < 312; y += deluxe ? 10 : 13) {
            var t = (y - 250) / 62;
            ladderRungs += '<path d="M' + (126 + 20 * t).toFixed(1) + ' ' + y + 'h15"/>';
        }
        var blanket = deluxe
            ? '<path d="M150 247c8-9 22-8 32-5 12-7 30-6 44-2 14-5 32-6 50-1 8 1 12 4 14 8z" class="sleep-blanket-deluxe"/>'
                + '<path d="M168 245l6-7M190 245l6-8M212 246l6-8M234 246l6-8M256 246l6-8" class="sleep-blanket-stripe"/>'
                + '<path d="M150 247h140" class="sleep-blanket-trim"/>'
            : '<path d="M150 247c10-8 22-11 36-5 10-6 26-8 40-2 16-5 34-3 48 0l12 7z" class="sleep-blanket"/>'
                + '<path d="M184 244c6-3 12-2 18 0M236 243c8-3 16-2 22 1" class="sleep-blanket-fold"/>';
        var gift = deluxe && keepsake
            ? '<g class="sleep-keepsake" data-keepsake="true"><path d="M320 246v8" class="sleep-keepsake-string"/>'
                + '<path d="M320 268l-7-7a4.2 4.2 0 0 1 7-5 4.2 4.2 0 0 1 7 5z" class="sleep-keepsake-heart"/></g>' : '';
        return '<g class="sleep-loft" data-bed="' + (deluxe ? 'deluxe' : 'normal') + '">' + desk
            + '<rect x="140" y="249" width="196" height="' + (deluxe ? 9 : 6) + '" class="' + (deluxe ? 'sleep-wood' : 'sleep-metal-dark') + '"/>'
            + '<rect x="146" y="243" width="186" height="6" class="sleep-linen"/>'
            + '<path d="M158 ' + (deluxe ? 258 : 255) + 'v57" class="' + (deluxe ? 'sleep-post-wood' : 'sleep-post') + '"/>'
            + '<ellipse cx="312" cy="239" rx="17" ry="7" class="sleep-pillow" transform="rotate(-8 312 239)"/>'
            + blanket + gift
            + '<g class="' + (deluxe ? 'sleep-ladder-wood' : 'sleep-ladder') + '"><path d="M126 250L146 312M141 250L161 312"/>' + ladderRungs + '</g></g>';
    }
    function dial() {
        var ticks = '', numerals = '', stars = '', i;
        for (i = 0; i < 48; i++) {
            var major = i % 6 === 0, hour = i % 2 === 0;
            ticks += '<path class="sleep-tick' + (major ? ' major' : hour ? ' hour' : '') + '" d="M' + CX + ' ' + (CY - 172) + 'V' + (CY - (major ? 157 : hour ? 162 : 166))
                + '" transform="rotate(' + i * 7.5 + ' ' + CX + ' ' + CY + ')"/>';
        }
        for (i = 0; i < 24; i += 3) {
            var p = polar(i * 60, 145);
            numerals += '<text x="' + p[0].toFixed(1) + '" y="' + p[1].toFixed(1) + '"' + (i % 6 ? '' : ' class="cardinal"') + '>' + i + '</text>';
        }
        for (i = 0; i < 16; i++) {
            stars += '<circle cx="' + (WIN.cx - 54 + jitter(i + 3) * 108).toFixed(1) + '" cy="' + (124 + jitter(i + 41) * 92).toFixed(1)
                + '" r="' + (.6 + jitter(i + 77) * .9).toFixed(2) + '"/>';
        }
        return '<svg id="sleep-dial" class="sleep-dial" viewBox="0 0 440 440" role="img" aria-label="二十四小时天穹盘：正午在顶、子夜在底。点击或拖动外圈选择醒来时刻">'
            + '<defs><radialGradient id="sleep-iron-grad" cx=".42" cy=".36" r=".7"><stop offset="0" class="sleep-stop-iron"/><stop offset="1" class="sleep-stop-iron-dark"/></radialGradient>'
            + '<linearGradient id="sleep-brass-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="sleep-stop-brass-light"/><stop offset=".55" class="sleep-stop-brass"/><stop offset="1" class="sleep-stop-brass-dim"/></linearGradient>'
            + '<linearGradient id="sleep-sky-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sleep-stop-sky-top"/><stop offset="1" class="sleep-stop-sky-bottom"/></linearGradient>'
            + '<radialGradient id="sleep-glow-grad"><stop offset="0" class="sleep-stop-lamp" stop-opacity=".6"/><stop offset="1" class="sleep-stop-lamp" stop-opacity="0"/></radialGradient>'
            + '<clipPath id="sleep-stage-clip"><circle cx="' + CX + '" cy="' + CY + '" r="' + STAGE + '"/></clipPath>'
            + '<clipPath id="sleep-window-clip"><path d="' + windowPath() + '"/></clipPath></defs>'
            + '<circle cx="' + CX + '" cy="' + (CY + 4) + '" r="217" class="sleep-dial-shadow"/>'
            + '<circle cx="' + CX + '" cy="' + CY + '" r="216" fill="url(#sleep-iron-grad)" class="sleep-bezel"/>'
            + '<circle cx="' + CX + '" cy="' + CY + '" r="212" class="sleep-rim"/><circle cx="' + CX + '" cy="' + CY + '" r="199.5" class="sleep-rim thin"/>'
            + '<g id="sleep-skyring" class="sleep-skyring"></g>'
            + '<circle cx="' + CX + '" cy="' + CY + '" r="175.5" class="sleep-rim thin"/>'
            + '<path id="sleep-arc-bed" class="sleep-arc-bed" fill="none" hidden/><path id="sleep-arc" class="sleep-arc" fill="none" hidden/>'
            + '<g class="sleep-dial-ticks">' + ticks + '</g><g class="sleep-dial-numbers">' + numerals + '</g>'
            + '<circle cx="' + CX + '" cy="' + CY + '" r="' + (RING_INNER + RING_OUTER) / 2 + '" stroke-width="' + (RING_OUTER - RING_INNER) + '" class="sleep-hit-ring"/>'
            + '<g id="sleep-stage" class="sleep-stage" clip-path="url(#sleep-stage-clip)">'
            + '<rect x="100" y="100" width="240" height="240" class="sleep-wall"/><rect x="100" y="270" width="240" height="42" class="sleep-wall-shade"/>'
            + '<rect x="100" y="312" width="240" height="30" class="sleep-floor"/><path d="M100 312H340" class="sleep-floor-line"/>'
            + '<g id="sleep-furniture"></g>'
            + '<rect id="sleep-veil" x="100" y="100" width="240" height="240" class="sleep-veil"/>'
            + '<g class="sleep-window"><g clip-path="url(#sleep-window-clip)"><rect x="150" y="110" width="140" height="120" fill="url(#sleep-sky-grad)"/>'
            + '<g id="sleep-stars" class="sleep-stars">' + stars + '</g>'
            + '<image id="sleep-sun" class="sleep-celestial" href="assets/sleep/sun.svg" width="' + WIN.sun + '" height="' + WIN.sun + '" preserveAspectRatio="xMidYMid meet"/>'
            + '<image id="sleep-moon" class="sleep-celestial" href="assets/sleep/moon.svg" width="' + WIN.moon + '" height="' + WIN.moon + '" preserveAspectRatio="xMidYMid meet"/></g>'
            + '<path d="' + windowPath() + '" class="sleep-window-frame"/><rect x="152" y="' + WIN.bottom + '" width="136" height="7" rx="1.5" class="sleep-window-sill"/></g>'
            + '<circle id="sleep-glow" cx="278" cy="272" r="62" fill="url(#sleep-glow-grad)" class="sleep-glow"/></g>'
            + '<circle cx="' + CX + '" cy="' + CY + '" r="' + (STAGE + 2.5) + '" class="sleep-stage-rim"/>'
            + '<g id="sleep-now" class="sleep-now-mark"><circle id="sleep-now-dot" class="sleep-now-dot" r="5"/><title>此刻</title></g>'
            + '<g id="sleep-hand" class="sleep-hand"><path d="M' + CX + ' 24L' + (CX - 8) + ' 9H' + (CX + 8) + 'Z" class="sleep-hand-marker"/>'
            + '<circle cx="' + CX + '" cy="' + (CY - BAND) + '" r="10" class="sleep-hand-bead"/><circle cx="' + CX + '" cy="' + (CY - BAND) + '" r="2.6" class="sleep-hand-pin"/></g>'
            + '</svg>';
    }
    // 外圈天穹带是钟面地理，不随草稿变化；载入色板后一次绘制。
    function paintSkyRing() {
        if (!palette) return;
        var segments = '';
        for (var i = 0; i < 48; i++) {
            var m = i * 30 + 15, sky = R.skyAt(m, palette);
            segments += '<path d="' + ringWedge(m - 15.4, m + 15.4, 176, 199) + '" fill="' + rgb(R.mix(sky.top, sky.bottom, .55)) + '"/>';
        }
        el('skyring').innerHTML = segments;
    }
    function paintFurniture() { el('furniture').innerHTML = furniture(state && state.bed, !!(state && state.keepsake)); }
    function placeBody(node, body, size) {
        var x = WIN.cx + body.x * WIN.half - size / 2, y = WIN.bottom - size / 2 - 6 - body.y * WIN.rise - size / 2;
        node.setAttribute('x', x.toFixed(2)); node.setAttribute('y', y.toFixed(2));
        node.style.opacity = body.alpha.toFixed(3);
    }
    // 盘内舞台：天色、日月（始终正立、独立轨道）、夜幕与台灯都由同一个显示时刻驱动。
    function setStage(value) {
        if (!palette || !root) return;
        var sky = R.skyAt(value, palette);
        root.style.setProperty('--sleep-sky-top', rgb(sky.top));
        root.style.setProperty('--sleep-sky-bottom', rgb(sky.bottom));
        el('stars').style.opacity = Math.max(0, sky.night * 1.15 - .15).toFixed(3);
        el('veil').style.opacity = (sky.night * .66).toFixed(3);
        el('glow').style.opacity = sky.lamp.toFixed(3);
        placeBody(el('sun'), sky.sun, WIN.sun); placeBody(el('moon'), sky.moon, WIN.moon);
    }
    function renderHand(value) {
        el('hand').style.transform = 'rotate(' + R.dialAngle(value).toFixed(2) + 'deg)';
    }
    function stopStage() { cancelAnimationFrame(stageFrame); stageFrame = 0; }
    function animateStage() {
        stageFrame = 0;
        if (!root || journey) return;
        var now = performance.now(), dt = Math.max(0, Math.min(50, now - stageAt)); stageAt = now;
        var delta = R.wrap(stageTarget - stageMinute + 720) - 720;
        stageMinute = Math.abs(delta) < .5 ? stageTarget : R.wrap(stageMinute + delta * (1 - Math.exp(-dt / 85)));
        setStage(stageMinute);
        if (stageMinute !== stageTarget) stageFrame = requestAnimationFrame(animateStage);
    }
    function updateStage() {
        if (!palette || journey) return;
        stageTarget = draftMode === 'always_day' ? 420 : draft;
        if (stageMinute === null || motionReduced()) { stopStage(); stageMinute = stageTarget; setStage(stageMinute); return; }
        if (!stageFrame && stageMinute !== stageTarget) { stageAt = performance.now(); stageFrame = requestAnimationFrame(animateStage); }
    }
    function paintArc() {
        var arc = el('arc'), bed = el('arc-bed'), mark = el('now');
        function show(node, yes) { if (yes) node.removeAttribute('hidden'); else node.setAttribute('hidden', ''); }
        if (!state || !R.minute(state.currentMinutes)) { show(arc, false); show(bed, false); show(mark, false); return; }
        var at = polar(state.currentMinutes, BAND), dot = el('now-dot');
        dot.setAttribute('cx', at[0].toFixed(2)); dot.setAttribute('cy', at[1].toFixed(2)); show(mark, true);
        var duration = R.sleepDuration(state.currentMinutes, draft);
        if (!duration || draftMode === 'always_day' || phase !== 'editing') { show(arc, false); show(bed, false); return; }
        var d = 'M' + pt(at) + 'A' + BAND + ' ' + BAND + ' 0 ' + (duration > 720 ? 1 : 0) + ' 1 ' + pt(polar(draft, BAND));
        arc.setAttribute('d', d); bed.setAttribute('d', d);
        show(arc, true); show(bed, true);
    }
    function create() { shell = document.createElement('div'); shell.className = 'panel-scale-shell sleep-scale-shell'; return shell; }
    function readPalette() {
        var data = window.SleepArtPalette;
        if (!data || data.v !== 2 || !data.colors) return null;
        var required = ['bg','ink','brass'];
        ['night','dawn','morning','day','dusk','evening'].forEach(function(key) { required.push('sky-' + key + '-top', 'sky-' + key + '-bottom'); });
        var valid = required.every(function(key) {
            var color = data.colors[key];
            return Array.isArray(color) && color.length === 3 && color.every(function(v) { return Number.isFinite(v) && v >= 0 && v <= 255; });
        });
        return valid ? data.colors : null;
    }
    function onOpen(host, data) {
        cleanup();
        lastUsed = readStoredLast();
        instance = data && data.panelInstanceId || ''; openerToken = data && data.token || '';
        phase = 'loading';
        root = document.createElement('section'); root.className = 'sleep-panel'; root.setAttribute('aria-labelledby', 'sleep-title');
        root.setAttribute('data-feedback-host', '');
        root.innerHTML = '<header class="sleep-header" data-feedback-anchor><h1 id="sleep-title">选择醒来的时刻</h1>'
            + '<div id="sleep-mode" class="sleep-mode" data-mode="flowing"></div>'
            + '<div class="sleep-now">此刻 <strong id="sleep-current">—</strong><span>游戏已暂停</span></div>'
            + '<button id="sleep-close" class="sleep-close" type="button" aria-label="关闭睡眠面板">×</button></header>'
            + '<div class="sleep-body"><div class="sleep-watch-space">' + dial()
            + '<p class="sleep-watch-help">点击或拖动外圈选时 · 吸附半小时 · 按住 Shift 精调到 5 分</p></div>'
            + '<div class="sleep-controls"><p id="sleep-eyebrow" class="sleep-eyebrow">床铺</p>'
            + '<div id="sleep-cards" class="sleep-cards" role="group" aria-label="选择醒来的时段"></div>'
            + '<div class="sleep-timebox"><span id="sleep-nextday" class="sleep-nextday" hidden>次日</span>'
            + '<div id="sleep-time" class="sleep-time" role="spinbutton" tabindex="0" aria-label="醒来时刻" aria-valuemin="0" aria-valuemax="1439" aria-describedby="sleep-time-hint">06:00</div>'
            + '<div class="sleep-duration"><span>共睡</span><strong id="sleep-duration">—</strong></div></div>'
            + '<p id="sleep-time-hint" class="sleep-time-hint"></p>'
            + '<div id="sleep-reading" class="sleep-reading"><p id="sleep-risk" class="sleep-risk"></p>'
            + '<button id="sleep-detail-toggle" class="sleep-detail-toggle" type="button" aria-expanded="false" aria-controls="sleep-detail">详情</button>'
            + '<p id="sleep-detail" class="sleep-detail"></p></div>'
            + '<div id="sleep-notice" class="sleep-notice" hidden><strong id="sleep-notice-title">昼夜循环已关闭 · 恒昼</strong>'
            + '<p id="sleep-notice-body">世界固定在白天，床铺暂时无法调时。想睡到夜里，请在 游戏设置 › 画面与战斗 把昼夜模式改为“流动”或“定格”，再回到床上。</p></div>'
            + '<p id="sleep-status" class="sleep-status" role="status">正在准备床铺…</p><p id="sleep-error" class="sleep-error" role="alert" hidden></p></div></div>'
            + '<footer class="sleep-footer"><p id="sleep-footnote">取消会放弃本次调整。</p><button id="sleep-cancel" class="sleep-cancel" type="button">暂不休息</button>'
            + '<button id="sleep-confirm" class="sleep-confirm" type="button">正在准备床铺…</button></footer>'
            + '<div id="sleep-curtain" class="sleep-curtain"><div class="sleep-wake-row">'
            + '<img class="sleep-hg sleep-hg-day" src="assets/sleep/hourglass-day.svg" alt="" aria-hidden="true"/><p id="sleep-wake" class="sleep-wake"></p>'
            + '<img class="sleep-hg sleep-hg-night" src="assets/sleep/hourglass-night.svg" alt="" aria-hidden="true"/></div><span class="sleep-skip">点击跳过</span></div>';
        shell.appendChild(root);
        scale = PanelScale.attach(shell, 1024, 576);
        palette = readPalette();
        motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
        listen(motionPreference, 'change', function() { updateStage(); });
        mux = new R.RequestMux({panelInstanceId:instance, send:function(message) { return Bridge.send(message); }});
        listen(el('close'), 'click', function() { requestClose(); }); listen(el('cancel'), 'click', function() { requestClose(); });
        listen(el('confirm'), 'click', submit);
        listen(el('confirm'), 'keydown', function(event) {
            if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); focusTime(); }
        });
        listen(el('cards'), 'click', function(event) {
            var button = event.target.closest('[data-preset]');
            if (button && !button.disabled) selectCard(button);
        });
        listen(el('cards'), 'dblclick', function(event) {
            var button = event.target.closest('[data-preset]');
            if (!button || button.disabled || !editable()) return;
            setDraft(Number(button.dataset.preset), 'select');
            if (!el('confirm').disabled) submit();
        });
        listen(el('cards'), 'keydown', onCardKey);
        listen(el('mode'), 'click', function(event) {
            var button = event.target.closest('[data-mode-option]');
            if (button && !button.disabled) selectMode(button.dataset.modeOption);
        });
        listen(el('mode'), 'keydown', onModeKey);
        var time = el('time');
        listen(time, 'keydown', onTimeKey);
        listen(time, 'click', function() { if (editable()) time.focus(); });
        listen(time, 'blur', function() { if (typing) settleTyping(); });
        listen(time, 'wheel', onWheel, {passive:false});
        listen(el('detail-toggle'), 'click', function() { detailOpen = !detailOpen; refresh(); });
        listen(el('dial'), 'pointerdown', beginDrag); listen(el('dial'), 'pointermove', moveDrag);
        listen(el('dial'), 'pointerup', endDrag); listen(el('dial'), 'pointercancel', cancelDrag);
        listen(el('dial'), 'lostpointercapture', function(event) { if (drag && event.pointerId === drag.id) endDrag(event); });
        listen(el('dial'), 'wheel', onWheel, {passive:false});
        listen(window, 'blur', cancelDrag);
        // 入睡演出期间点击任意处跳过。
        listen(el('curtain'), 'pointerdown', function() { if (phase === 'applied' && root.classList.contains('is-asleep')) requestClose(); });
        if (!palette) { phase = 'resource_error'; errorText = '界面资源暂未准备好，请关闭后重新打开。'; refresh(); return; }
        paintSkyRing(); paintFurniture();
        stageMinute = null;
        refresh();
        readSnapshot();
    }
    function canSwitchMode() { return phase === 'editing' && !busy && !!palette && !!state && state.supportsModeSwitch === true; }
    function editable() {
        if (phase !== 'editing' || busy || !palette || !state) return false;
        if (draftMode === 'always_day') return false;
        return state.canSleep || state.supportsModeSwitch === true;
    }
    function selectMode(nextMode) {
        if (!canSwitchMode() || !R.MODE_LABELS[nextMode] || nextMode === draftMode) return;
        var wasAlwaysDay = draftMode === 'always_day';
        draftMode = nextMode; typing = ''; invalidTime = false; errorText = '';
        if (wasAlwaysDay && nextMode !== 'always_day' && draft === state.currentMinutes) {
            draft = R.defaultDraft(state.currentMinutes, lastUsed);
        }
        cue('select');
        refresh();
    }
    function onModeKey(event) {
        if (!canSwitchMode()) return;
        var buttons = Array.prototype.slice.call(el('mode').querySelectorAll('[data-mode-option]:not(:disabled)'));
        var index = buttons.indexOf(document.activeElement);
        if (index < 0) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            var next = buttons[(index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
            next.focus(); selectMode(next.dataset.modeOption);
        } else if (event.key === 'ArrowDown') { event.preventDefault(); focusCards(); }
    }
    function focusTime() { if (el('time').getAttribute('tabindex') === '0') el('time').focus(); }
    function focusCards() {
        var pressed = root.querySelector('.sleep-card[aria-pressed="true"]:not(:disabled)') || root.querySelector('.sleep-card:not(:disabled)');
        if (pressed) pressed.focus();
    }
    function setDraft(value, sound) {
        if (!editable()) return false;
        value = R.wrap(value);
        typing = ''; invalidTime = false; errorText = '';
        if (value === draft) { refresh(); return false; }
        draft = value;
        if (sound === 'select') cue('select'); else if (sound !== false) tick();
        refresh();
        return true;
    }
    function selectCard(button) { setDraft(Number(button.dataset.preset), 'select'); }
    function nudge(direction, step) { setDraft(R.stepMinutes(draft, direction, step)); }
    function onCardKey(event) {
        var cards = Array.prototype.slice.call(root.querySelectorAll('.sleep-card:not(:disabled)'));
        var index = cards.indexOf(document.activeElement);
        if (index < 0 || !editable()) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            var next = cards[(index + (event.key === 'ArrowRight' ? 1 : -1) + cards.length) % cards.length];
            next.focus(); selectCard(next);
        } else if (event.key === 'ArrowDown') { event.preventDefault(); focusTime(); }
        else if (event.key === 'ArrowUp' && canSwitchMode()) {
            var activeMode = el('mode').querySelector('[data-mode-option][aria-checked="true"]:not(:disabled)');
            if (activeMode) { event.preventDefault(); activeMode.focus(); }
        }
    }
    function onWheel(event) {
        if (!editable()) return;
        event.preventDefault();
        if (typing) settleTyping();
        nudge(event.deltaY > 0 ? -1 : 1, event.shiftKey ? 5 : 30);
    }
    // 单一时刻控件：方向键/滚轮调节，逐位键入实时回显；回车只应用时间，不转移焦点也不提交。
    function onTimeKey(event) {
        if (!editable()) return;
        var key = event.key;
        if (key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (typing) applyTyping(); return; }
        if (key === 'Escape') { if (typing) { event.preventDefault(); event.stopPropagation(); clearTyping(); } return; }
        if (key === 'ArrowUp' || key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); nudge(key === 'ArrowUp' ? 1 : -1, event.shiftKey ? 5 : 30); return; }
        if (key === 'PageUp' || key === 'PageDown') { event.preventDefault(); nudge(key === 'PageUp' ? 1 : -1, 60); return; }
        if (key === 'ArrowLeft') { event.preventDefault(); if (typing) settleTyping(); focusCards(); return; }
        if (key === 'ArrowRight') { event.preventDefault(); if (typing) settleTyping(); if (!el('confirm').disabled) el('confirm').focus(); return; }
        if (key === ' ') { event.preventDefault(); return; }
        if (key === 'Backspace' || key.length === 1) {
            var next = R.typeBuffer(typing, key);
            if (next === typing && key !== 'Backspace') return;
            event.preventDefault(); event.stopPropagation();
            typing = next; invalidTime = false; errorText = '';
            if (R.bufferComplete(typing) && R.parseTimeText(typing, state.currentMinutes) !== null) applyTyping();
            else refresh();
        }
    }
    function applyTyping() {
        if (!typing || !editable()) return false;
        var parsed = R.parseTimeText(typing, state.currentMinutes);
        if (parsed === null) { invalidTime = true; errorText = '可输入 1830、6:30 或 +8h 这类时间。'; cue('illegal'); refresh(); return false; }
        typing = '';
        if (!setDraft(parsed)) refresh();
        return true;
    }
    function clearTyping() { typing = ''; invalidTime = false; errorText = ''; refresh(); }
    // 离开时刻控件：可识别的输入照常应用，无法识别的输入撤销，草稿保持原值。
    function settleTyping() { if (!applyTyping()) clearTyping(); }
    function pointerInfo(event) {
        var matrix = el('dial').getScreenCTM();
        if (!matrix) return null;
        var point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
        return {radius:Math.hypot(point.x - CX, point.y - CY), angle:(Math.atan2(point.x - CX, CY - point.y) * 180 / Math.PI + 360) % 360,
            x:event.clientX, y:event.clientY};
    }
    // 外圈即选时环：点击任意处直接跳转（吸附半小时）；按在指针上则抓取，零位移轻点不改值。
    function beginDrag(event) {
        if (!editable() || event.button !== 0 || drag) return;
        var info = pointerInfo(event);
        if (!info || info.radius < RING_INNER || info.radius > RING_OUTER) return;
        event.preventDefault();
        if (typing) settleTyping();
        var pick = R.dialPick(draft, info.angle, event.shiftKey);
        drag = {id:event.pointerId, start:draft, x:info.x, y:info.y, moved:false};
        try { el('dial').setPointerCapture(event.pointerId); } catch (_) {}
        root.classList.add('is-dragging');
        if (!pick.grab) setDraft(pick.minutes); else refresh();
    }
    function moveDrag(event) {
        if (!drag || event.pointerId !== drag.id || !editable()) return;
        var info = pointerInfo(event);
        if (!info) return;
        if (!drag.moved && Math.hypot(info.x - drag.x, info.y - drag.y) < 3) return;
        drag.moved = true;
        if (info.radius < 30) return;
        setDraft(R.minutesAtAngle(info.angle, event.shiftKey ? 5 : 30));
    }
    function releaseCapture(id) {
        try { if (el('dial').hasPointerCapture(id)) el('dial').releasePointerCapture(id); } catch (_) {}
    }
    function endDrag(event) {
        if (!drag || event.pointerId !== drag.id) return;
        moveDrag(event);
        var id = drag.id; drag = null; root.classList.remove('is-dragging');
        releaseCapture(id); refresh();
    }
    function cancelDrag() {
        if (!drag) return;
        var id = drag.id, start = drag.start; drag = null;
        if (root) { root.classList.remove('is-dragging'); releaseCapture(id); draft = start; refresh(); }
    }
    function cardEmblem(card) {
        if (card.empty) {
            return '<span class="sleep-card-sky is-empty" aria-hidden="true">'
                + '<svg class="sleep-card-recall" viewBox="0 0 24 24"><path d="M12 6v6l4 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'
                + '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.5 2.5"/></svg></span>';
        }
        var minuteValue = card.id === 'last' ? card.minutes : EMBLEM_MINUTES[card.id], sky = R.skyAt(minuteValue, palette);
        var body = sky.sun.alpha >= sky.moon.alpha ? {name:'sun', b:sky.sun} : {name:'moon', b:sky.moon};
        var left = 50 + body.b.x * 26, top = 66 - body.b.y * 34;
        return '<span class="sleep-card-sky" style="background:linear-gradient(' + rgb(sky.top) + ',' + rgb(sky.bottom) + ')">'
            + '<img class="sleep-card-body is-' + body.name + '" src="assets/sleep/' + body.name + '.svg" alt="" style="left:' + left.toFixed(1) + '%;top:' + top.toFixed(1) + '%"/></span>';
    }
    function renderModeControl() {
        var box = el('mode'), interactive = !!(state && state.supportsModeSwitch === true);
        var signature = interactive ? 'seg' : 'ro';
        if (signature !== modeSignature) {
            modeSignature = signature;
            if (interactive) {
                box.innerHTML = '<span class="sleep-mode-label">昼夜</span>'
                    + '<div class="sleep-mode-seg" role="radiogroup" aria-label="昼夜模式">'
                    + MODES.map(function(item) {
                        return '<button type="button" class="sleep-mode-btn" role="radio" data-mode-option="' + item.id + '" aria-checked="false">' + item.label + '</button>';
                    }).join('') + '</div><span id="sleep-mode-note" class="sleep-mode-guide"></span>';
            } else {
                box.innerHTML = '<span class="sleep-mode-label">昼夜</span><strong id="sleep-mode-name">—</strong>'
                    + '<span class="sleep-mode-guide">在 游戏设置 › 画面与战斗 切换</span>';
            }
        }
        box.dataset.mode = draftMode;
        box.dataset.interactive = interactive ? 'true' : 'false';
        var changed = !!state && draftMode !== R.modeOf(state);
        box.dataset.changed = changed ? 'true' : 'false';
        if (interactive) {
            var lock = !canSwitchMode();
            box.querySelectorAll('[data-mode-option]').forEach(function(btn) {
                var active = btn.dataset.modeOption === draftMode;
                btn.setAttribute('aria-checked', String(active));
                btn.disabled = lock;
            });
            el('mode-note').textContent = changed ? '确认后同步到设置并保存' : '将同步到游戏设置';
        } else if (el('mode-name')) {
            el('mode-name').textContent = state ? R.MODE_LABELS[R.modeOf(state)] : '—';
        }
    }
    function renderCards() {
        if (!state || !palette) return;
        var cards = R.periodCards(state.currentMinutes, lastUsed);
        var signature = cards.map(function(card) { return card.id + ':' + (card.empty ? '-' : card.minutes) + (card.isNow ? '!' : '') + (card.duplicate ? '=' : ''); }).join('|');
        if (signature === cardSignature) return;
        cardSignature = signature;
        el('cards').innerHTML = cards.map(function(card) {
            if (card.empty) {
                return '<button type="button" class="sleep-card is-last is-empty" data-card="last" data-empty="true" disabled aria-pressed="false"'
                    + ' aria-label="上次设定（暂无记录）" title="暂无上次入睡记录">'
                    + cardEmblem(card) + '<span class="sleep-card-label">上次</span><strong class="sleep-card-time">--:--</strong></button>';
            }
            var tone = card.id === 'last' ? (R.visualPhase(card.minutes).day >= .5 ? 'day' : 'night')
                : (card.id === 'dawn' || card.id === 'day' ? 'day' : 'night');
            var badge = card.id === 'last'
                ? '<svg class="sleep-card-history" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3a5 5 0 1 1-4.8 3.6M3.1 3v3.2h3.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '';
            return '<button type="button" class="sleep-card' + (card.id === 'last' ? ' is-last' : '') + '" data-card="' + card.id + '" data-tone="' + tone + '" data-preset="' + card.minutes + '"'
                + (card.isNow ? ' data-now="true"' : '') + (card.duplicate ? ' data-duplicate="true"' : '')
                + ' aria-pressed="false" aria-label="' + card.label + ' ' + card.time + (card.isNow ? '（就是此刻）' : '，单击预览，双击直接入睡') + '"'
                + ' title="' + (card.isNow ? '就是此刻' : '单击预览 · 双击直接入睡') + '">'
                + badge + cardEmblem(card) + '<span class="sleep-card-label">' + card.label + '</span><strong class="sleep-card-time">' + card.time + '</strong></button>';
        }).join('');
    }
    function savedMode() { return state ? R.modeOf(state) : 'flowing'; }
    function modeChanged() { return !!state && state.supportsModeSwitch === true && draftMode !== savedMode(); }
    function primaryState() {
        if (busy) return {text:'正在处理…', disabled:true};
        if (phase === 'unknown') return {text:'核对上次结果', disabled:false};
        if (phase === 'applied') return {text:'醒来', disabled:false};
        if (phase === 'error') return {text:'重新读取', disabled:false};
        if (phase === 'loading') return {text:'正在准备床铺…', disabled:true};
        if (phase !== 'editing' || !state) return {text:'暂时无法休息', disabled:true};
        var changed = modeChanged();
        if (draftMode === 'always_day') {
            return changed ? {text:'切换为恒昼', disabled:!!drag} : {text:'知道了', disabled:false};
        }
        if (!state.canSleep && !state.supportsModeSwitch) return {text:'知道了', disabled:false};
        if (typing) return {text:'先按回车确认时间', disabled:true};
        var label = R.MODE_LABELS[draftMode];
        if (changed && draft === state.currentMinutes) return {text:'切换为' + label, disabled:invalidTime || !!drag};
        var targetText = (R.crossesMidnight(state.currentMinutes, draft) ? '次日 ' : '') + R.format(draft);
        if (changed) return {text:'切为' + label + ' · 休息到 ' + targetText, disabled:invalidTime || !!drag};
        var text = '休息到 ' + targetText + (draftMode === 'frozen' ? ' · 之后定格' : '');
        return {text:text, disabled:invalidTime || draft === state.currentMinutes || !!drag};
    }
    function typingHint() {
        if (!typing) return '滚轮或 ↑↓ 调半小时 · Shift 精调 5 分 · 可直接键入 1830、6:30、+8h';
        var parsed = R.parseTimeText(typing, state ? state.currentMinutes : 0);
        return parsed === null ? '继续输入，或按 Esc 撤销' : '按回车设为 ' + R.format(parsed);
    }
    function statusText(reading) {
        if (phase === 'loading') return '正在准备床铺…';
        if (phase === 'unknown') return '核对结果后才能再次入睡。';
        if (phase === 'expired') return errors.context_changed;
        if (phase === 'applied') {
            var appliedMode = savedMode();
            var saveWarn = state && state.modeChanged && state.modeSaved === false ? '（模式尚未保存到存档，请在退出前手动保存。）' : '';
            if (appliedMode === 'always_day' || (state && state.modeChanged && journeyFrom === draft))
                return '昼夜模式已切换为' + R.MODE_LABELS[appliedMode] + '。' + saveWarn;
            return '一觉醒来，已是 ' + R.format(draft) + ' · ' + reading.wake + '。' + saveWarn;
        }
        if (phase === 'resource_error' || !state) return '';
        if (draftMode === 'always_day') return modeChanged() ? '确认后将关闭昼夜循环（固定白天），并同步到游戏设置。' : '昼夜循环关闭时，世界保持白天。';
        if (draft === state.currentMinutes) {
            return modeChanged() ? '时刻不变，确认后切换为' + R.MODE_LABELS[draftMode] + '模式。' : '目标就是此刻。选一个时段或拨动外圈，再休息。';
        }
        return '将于 ' + (R.crossesMidnight(state.currentMinutes, draft) ? '次日 ' : '') + R.format(draft) + ' 醒来 · 共睡 '
            + R.formatDuration(R.sleepDuration(state.currentMinutes, draft)) + '。' + (draftMode === 'frozen' ? '醒来后时间定格在这一刻。' : '');
    }
    function refresh() {
        if (!root) return;
        var disabled = !editable(), m = draftMode, reading = R.nightReading(state, draft);
        var now = state ? state.currentMinutes : null, inJourney = !!journey, changed = modeChanged();
        if (!inJourney) renderHand(m === 'always_day' && now !== null ? now : draft);
        renderModeControl(); renderCards(); paintArc();
        root.dataset.mode = m;
        root.dataset.bed = state && state.bed || 'normal';
        el('current').textContent = state ? R.format(now) : '—';
        var bed = state && R.BED_LABELS[state.bed] || '床铺';
        el('eyebrow').textContent = !state ? '床铺' : m === 'always_day' ? bed + ' · 恒昼' : phase === 'applied' ? bed + ' · ' + reading.wake : bed + ' · ' + reading.headline;
        var time = el('time');
        var shownMinute = m === 'always_day' && now !== null ? now : draft;
        time.textContent = typing || R.format(shownMinute);
        time.classList.toggle('is-typing', !!typing);
        time.classList.toggle('is-invalid', invalidTime);
        time.setAttribute('aria-valuenow', shownMinute);
        time.setAttribute('aria-valuetext', (now !== null && m !== 'always_day' && R.crossesMidnight(now, draft) ? '次日 ' : '') + R.format(shownMinute));
        time.setAttribute('aria-disabled', String(disabled));
        time.setAttribute('tabindex', disabled ? '-1' : '0');
        el('nextday').hidden = !(state && m !== 'always_day' && now !== null && R.crossesMidnight(now, draft));
        var duration = now === null ? 0 : R.sleepDuration(now, draft);
        el('duration').textContent = state && m !== 'always_day' && duration ? R.formatDuration(duration) : '—';
        el('time-hint').textContent = typingHint();
        root.querySelectorAll('.sleep-card').forEach(function(node) {
            var isEmpty = node.dataset.empty === 'true';
            node.disabled = isEmpty || disabled || (node.dataset.now === 'true' && !changed);
            var pressed = !isEmpty && m !== 'always_day' && Number(node.dataset.preset) === draft
                && !(node.dataset.card === 'last' && node.dataset.duplicate === 'true');
            node.setAttribute('aria-pressed', String(pressed));
        });
        var dayOff = !!state && m === 'always_day' && phase === 'editing';
        el('notice').hidden = !dayOff;
        if (dayOff) {
            el('notice-title').textContent = changed ? '将切换为恒昼' : '昼夜循环已关闭 · 恒昼';
            el('notice-body').textContent = changed
                ? '确认后将关闭昼夜变化，世界固定在白天，并同步到游戏设置（随存档保存）。'
                : state.supportsModeSwitch
                    ? '世界固定在白天，床铺暂时无法调时。可在上方直接切回“流动”或“定格”，再选择醒来时刻。'
                    : '世界固定在白天，床铺暂时无法调时。想睡到夜里，请在 游戏设置 › 画面与战斗 把昼夜模式改为“流动”或“定格”，再回到床上。';
        }
        el('reading').hidden = dayOff || !state || phase === 'resource_error';
        el('reading').classList.toggle('is-open', detailOpen);
        el('reading').dataset.period = reading.period;
        el('reading').dataset.source = reading.source;
        el('risk').textContent = reading.risk;
        el('detail').textContent = reading.detail;
        el('detail-toggle').setAttribute('aria-expanded', String(detailOpen));
        el('detail-toggle').disabled = false;
        el('error').textContent = errorText; el('error').hidden = !errorText;
        el('status').hidden = !!errorText;
        el('status').textContent = statusText(reading);
        el('footnote').textContent = changed ? '将同步到游戏设置（随存档保存）。取消会放弃本次调整。'
            : m === 'always_day' ? '恒昼：世界固定在白天。'
            : m === 'frozen' ? '定格：醒来后时间停在所选时刻。取消会放弃本次调整。'
            : '流动：醒来后时间照常流动。取消会放弃本次调整。';
        var primary = primaryState();
        el('confirm').textContent = primary.text;
        el('confirm').disabled = primary.disabled;
        el('cancel').disabled = el('close').disabled = busy;
        root.setAttribute('aria-busy', String(busy));
        updateStage();
    }
    function request(cmd, payload, callback) {
        var current = generation; busy = true; errorText = ''; refresh();
        mux.request(cmd, payload, function(result) { if (current !== generation || phase === 'closed') return; busy = false; callback(result); refresh(); });
    }
    function readSnapshot() {
        request('snapshot', {v:1, token:openerToken}, function(result) {
            if (result && result.requiresReconcile && result.recoveryToken) { recoveryToken = result.recoveryToken; phase = 'unknown'; receive(result, false); }
            else receive(result, false);
        });
    }
    function receive(result, fromWrite) {
        var incoming = R.normalizeState(result);
        if (incoming) {
            var bedChanged = !state || state.bed !== incoming.bed || state.keepsake !== incoming.keepsake;
            state = incoming; phase = incoming.phase; recoveryToken = incoming.token;
            if (bedChanged) paintFurniture();
            if (incoming.phase === 'editing' && !seeded) {
                seeded = true;
                draftMode = R.modeOf(incoming);
                // 恒昼时世界固定在白天：盘面如实显示此刻，不预览无法到达的夜晚。
                draft = incoming.canSleep ? R.defaultDraft(incoming.currentMinutes, lastUsed) : incoming.currentMinutes;
                stageMinute = null;
            } else {
                draft = incoming.phase === 'editing' ? draft : incoming.targetMinutes;
                if (incoming.phase !== 'editing') draftMode = R.modeOf(incoming);
            }
            if (incoming.phase === 'applied' && incoming.cycleEnabled === true
                    && !(incoming.modeChanged === true && journeyFrom === incoming.targetMinutes)) {
                lastUsed = incoming.targetMinutes;
                writeStoredLast(lastUsed);
            }
            if (incoming.phase === 'expired' && incoming.token !== openerToken) { phase = 'loading'; readSnapshot(); return; }
            if (incoming.phase === 'editing' && incoming.token !== openerToken) { phase = 'loading'; readSnapshot(); return; }
            if (phase === 'applied') finish();
            return;
        }
        var code = result && result.error || 'malformed_response';
        if (result && result.recoveryToken) recoveryToken = result.recoveryToken;
        if (result && result.requiresReconcile || fromWrite && code === 'malformed_response') { phase = 'unknown'; cue('unknown'); }
        else if (/^(stale_token|context_changed|panel_instance_expired)$/.test(code)) phase = 'expired';
        else phase = state ? 'editing' : 'error';
        errorText = errors[code] || '暂时无法完成休息，请稍后重试。';
    }
    function submit() {
        if (busy) return;
        cancelDrag();
        if (phase === 'applied') { requestClose(); return; }
        if (phase === 'unknown') { request('query', {v:1, token:recoveryToken || openerToken}, function(result) { receive(result, false); }); return; }
        if (phase === 'error') { readSnapshot(); return; }
        var changed = modeChanged();
        if (phase === 'editing' && state && draftMode === 'always_day' && !changed) { requestClose(); return; }
        if (phase !== 'editing' || !state) return;
        if (draftMode !== 'always_day' && (!editable() || invalidTime || typing || (draft === state.currentMinutes && !changed))) return;
        var target = draftMode === 'always_day' ? state.currentMinutes : draft;
        var payload = {v:1, token:state.token, targetMinutes:target};
        if (changed) payload.mode = draftMode;
        recoveryToken = state.token; journeyFrom = state.currentMinutes;
        cue('activate');
        request('commit', payload, function(result) { receive(result, true); });
    }
    // 入睡演出：指针与窗景沿入睡方向快进约 0.8 秒，幕布合拢并写出醒来时刻；点击跳过，减少动态时直接定格。
    function finish() {
        var current = generation, reduced = motionReduced();
        var appliedMode = savedMode();
        var modeOnly = appliedMode === 'always_day' || (state && state.modeChanged && journeyFrom === draft);
        var total = !reduced && !modeOnly && R.minute(journeyFrom) ? R.wrap(draft - journeyFrom) : 0;
        el('wake').textContent = modeOnly ? '已切换为' + R.MODE_LABELS[appliedMode]
            : '已是 ' + R.format(draft) + ' · ' + R.nightReading(state, draft).wake;
        stopStage();
        cue('success');
        if (total > 0) {
            var start = performance.now();
            journey = {from:journeyFrom, total:total, frame:0};
            renderHand(journeyFrom); setStage(journeyFrom);
            void root.offsetWidth;
            root.classList.add('is-journey');
            var step = function(now) {
                if (current !== generation || !journey) return;
                var t = Math.min(1, (now - start) / JOURNEY_MS), eased = 1 - Math.pow(1 - t, 3);
                var value = R.wrap(journey.from + journey.total * eased);
                renderHand(value); setStage(value);
                journey.frame = t < 1 ? requestAnimationFrame(step) : 0;
            };
            journey.frame = requestAnimationFrame(step);
        } else { var finalStage = appliedMode === 'always_day' ? 420 : draft; stageMinute = finalStage; renderHand(draft); setStage(finalStage); }
        root.classList.add('is-asleep');
        closeTimer = setTimeout(function() { if (current === generation && phase === 'applied') requestClose(); },
            total > 0 ? JOURNEY_MS + 250 : 650);
    }
    function requestClose(reason) {
        if (busy || phase === 'closed') return false;
        if (reason === 'escape' && drag) { cancelDrag(); return false; }
        if (reason === 'escape' && typing) { clearTyping(); return false; }
        var accepted = false;
        try { accepted = Bridge.send({type:'panel', cmd:'close', panel:'sleep', panelInstanceId:instance}) !== false; } catch (_) {}
        if (!accepted) {
            root.classList.remove('is-asleep');
            errorText = '关闭请求未能发送，请再试一次。'; refresh(); return false;
        }
        Panels.close(); return true;
    }
    function cleanup() {
        generation++; cancelDrag(); phase = 'closed'; busy = false;
        stopStage(); if (journey) cancelAnimationFrame(journey.frame); journey = null; motionPreference = null;
        clearTimeout(closeTimer); closeTimer = null;
        disposers.forEach(function(dispose) { dispose(); }); disposers = [];
        if (mux) mux.destroy(); if (scale) scale.detach();
        mux = scale = state = root = palette = null; instance = openerToken = recoveryToken = errorText = ''; draft = 360; draftMode = 'flowing'; invalidTime = false;
        seeded = false; cardSignature = ''; modeSignature = ''; typing = ''; journeyFrom = null; stageMinute = null; detailOpen = false;
        if (shell) shell.textContent = '';
    }
    Panels.register('sleep', {create:create, onOpen:onOpen, onRebind:onOpen, onClose:cleanup, onRequestClose:requestClose, onForceClose:cleanup});
    window.SleepPanel = {debugState:function() {
        var reading = state ? R.nightReading(state, draft) : null;
        return {phase:phase, busy:busy, draft:draft, draftMode:draftMode, dragging:!!drag, moodAnimating:!!stageFrame || !!(journey && journey.frame),
            stage:stageMinute === null ? null : Math.round(stageMinute * 100) / 100, seeded:seeded, token:state && state.token,
            mode:state ? R.modeOf(state) : null, modeChanged:modeChanged(), supportsModeSwitch:!!(state && state.supportsModeSwitch),
            bed:state && state.bed || null, keepsake:!!(state && state.keepsake), lastUsed:lastUsed,
            typing:typing, invalid:invalidTime, period:reading && reading.period, readingSource:reading && reading.source,
            primary:root ? el('confirm').textContent : '', primaryDisabled:root ? el('confirm').disabled : true,
            journey:!!journey, cards:root ? Array.prototype.map.call(root.querySelectorAll('.sleep-card[data-preset]'), function(node) {
                return {id:node.dataset.card || 'last', minutes:Number(node.dataset.preset), pressed:node.getAttribute('aria-pressed') === 'true', disabled:node.disabled, duplicate:node.dataset.duplicate === 'true'};
            }) : []};
    }};
})();
