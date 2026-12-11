/**
 * Toast module - 全站 L1 瞬时反馈总线（上下文感知：面板期浮条 / 离场刘海回执）。
 *
 * 面板打开期间 NativeHudOverlay 会被 SW_HIDE 挂起，面板内的回执必须在面板里可见。本模块按上下文分流：
 * - 面板打开态（且未声明 opts.persistAfterClose）：渲染唯一 #panel-feedback-banner。
 *   · 承载（host 模式）：挂进当前活跃面板中最后一个可见的 [data-feedback-host]（DualPaneShell 根默认声明），
 *     继承该面板皮肤 token 与 PanelScale 缩放；贴住其中 [data-feedback-anchor]（工作台顶栏）的下沿，
 *     呈现为“从顶栏垂下的反馈刘海”。
 *   · 兜底（root 模式）：没有声明承载的面板挂在 #panel-container，按活跃面板真实矩形与实际缩放定位。
 *   · 单行 upsert、pointer-events:none、四态语义色轨 + 线性图标、纯 textContent 防 XSS；
 *     同文案同级别连续触发折叠为 ×N；同来源（opts.sourceKey）后到消息直接替换；
 *     不同来源的低级别消息不得在最短曝光期内顶掉更高级别的消息（排队，只保留最新一条）。
 * - 无面板打开或 opts.persistAfterClose === true：经 Bridge.send('panel-toast') 直接交给 Host →
 *   NativeHud NotchWidget（ADR D6 离场回执；不是“Web 先显示、关窗后再显示”）。
 *
 * 文案：正文经 PlayerCopy.sanitize 兜底——混入原始错误码时整句替换为玩家文案；
 * 也可只传 {code, domain} 由 PlayerCopy 生成文案。错误码只进入 debugState / 诊断通道。
 *
 * 调用签名（向后兼容）：
 *   Toast.add(message, severity, opts)
 *   Toast.add(message, {severity, silent, ...})          // 旧的对象式第二参
 *   Toast.add({text|code, domain, severity, sourceKey, silent, durationMs, persistAfterClose})
 *
 * severity 音效契约（契约 §6）：
 * - 'error'   → BootstrapAudio.cue('rejected')
 * - 'warning' → BootstrapAudio.cue('illegal')
 * - 'success' → BootstrapAudio.cue('success')
 * - 'info' / 缺省 / opts.silent === true → 静默（已有显式结果音的路径不传或传 silent:true）。
 */
var Toast = (function() {
    'use strict';

    var BANNER_ID = 'panel-feedback-banner';
    var SVG_NS = 'http://www.w3.org/2000/svg';
    var SEVERITY_RANK = { info: 0, success: 1, warning: 2, error: 3 };
    var SEVERITY_ICONS = {
        error: ['M5.2 5.2l5.6 5.6', 'M10.8 5.2l-5.6 5.6'],
        warning: ['M8 2.4l6 10.8H2z', 'M8 6.6v3', 'M8 11.5v.1'],
        success: ['M3.6 8.4l2.9 2.9 5.9-6.2'],
        info: ['M8 7.2v4.6', 'M8 4.6v.1']
    };
    var DEFAULT_DURATION_MS = {
        error: 4500,
        warning: 4500,
        success: 3200,
        info: 3200
    };
    var MIN_EXPOSURE_MS = 1200;
    var LEAVE_MS = 160;
    var PULSE_MS = 300;
    var ROOT_INSET_PX = 10;

    var _bannerEl = null;
    var _iconEl = null;
    var _textEl = null;
    var _countEl = null;
    var _hideTimer = null;
    var _leaveTimer = null;
    var _pulseTimer = null;
    var _queueTimer = null;
    var _sequence = 0;
    var _current = null;
    var _queued = null;
    var _placement = null;
    var _resizeBound = false;
    var _resizeFrame = 0;
    var _last = null;

    function now() { return Date.now(); }

    function normalizeSeverity(severity) {
        if (severity === 'error' || severity === 'warning'
                || severity === 'success' || severity === 'info') {
            return severity;
        }
        return 'info';
    }

    function toPlainText(rawHtml) {
        if (rawHtml == null) return '';
        return String(rawHtml)
            .replace(/<br\s*\/?>/gi, ' ')
            .replace(/<[^>]+>/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function copyApi() {
        return typeof PlayerCopy !== 'undefined' && PlayerCopy ? PlayerCopy : null;
    }

    function isRendered(el) {
        if (!el || el.hidden || !el.getBoundingClientRect) return false;
        if (el.style && el.style.display === 'none') return false;
        var rect = el.getBoundingClientRect();
        return !!rect && rect.width > 0 && rect.height > 0;
    }

    function lastRendered(scope, selector) {
        if (!scope || !scope.querySelectorAll) return null;
        var list = scope.querySelectorAll(selector);
        for (var i = list.length - 1; i >= 0; i--) {
            if (isRendered(list[i])) return list[i];
        }
        return null;
    }

    function activePanelElement() {
        if (typeof Panels !== 'undefined' && Panels && typeof Panels.getActiveElement === 'function') {
            var el = Panels.getActiveElement();
            if (el && isRendered(el)) return el;
        }
        return null;
    }

    function isPanelVisible() {
        if (typeof document === 'undefined' || !document) return false;
        if (typeof Panels !== 'undefined' && Panels
                && typeof Panels.isOpen === 'function' && Panels.isOpen()) {
            return true;
        }
        var container = document.getElementById('panel-container');
        if (!container) return false;
        if (container.hidden || container.style.display === 'none') return false;
        var rect = container.getBoundingClientRect ? container.getBoundingClientRect() : null;
        return !rect || (rect.width > 0 && rect.height > 0);
    }

    function isPositioned(el) {
        if (!el || typeof getComputedStyle !== 'function') return true;
        try { return getComputedStyle(el).position !== 'static'; } catch (_) { return true; }
    }

    function ownAnchor(host) {
        // 只认归属于该承载的锚点，避免嵌套承载互相抢锚。
        var list = host && host.querySelectorAll ? host.querySelectorAll('[data-feedback-anchor]') : [];
        for (var i = list.length - 1; i >= 0; i--) {
            var anchor = list[i];
            var owner = anchor.closest ? anchor.closest('[data-feedback-host]') : host;
            if ((owner === host || !owner) && isRendered(anchor)) return anchor;
        }
        return null;
    }

    function resolvePlacement() {
        if (typeof document === 'undefined' || !document) return null;
        var panel = activePanelElement();
        var scope = panel || document.getElementById('panel-content');
        var host = lastRendered(scope, '[data-feedback-host]');
        if (!host && panel && panel.hasAttribute && panel.hasAttribute('data-feedback-host')) host = panel;
        if (host && isPositioned(host)) {
            return { mode: 'host', parent: host, host: host, anchor: ownAnchor(host) };
        }
        var parent = document.getElementById('panel-container') || document.body;
        var target = panel ? (lastRendered(panel, '.panel-scale-shell') || panel)
            : lastRendered(scope, '.panel-scale-shell') || scope || parent;
        return { mode: 'root', parent: parent, host: target, anchor: target ? ownAnchor(target) : null };
    }

    function buildIcon(severity) {
        if (typeof document === 'undefined' || !document.createElementNS) return null;
        var svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('focusable', 'false');
        svg.setAttribute('aria-hidden', 'true');
        var paths = SEVERITY_ICONS[severity] || SEVERITY_ICONS.info;
        if (severity === 'info' || severity === 'success' || severity === 'error') {
            var ring = document.createElementNS(SVG_NS, 'circle');
            ring.setAttribute('cx', '8');
            ring.setAttribute('cy', '8');
            ring.setAttribute('r', '6.4');
            ring.setAttribute('class', 'panel-feedback-icon-ring');
            svg.appendChild(ring);
        }
        for (var i = 0; i < paths.length; i++) {
            var path = document.createElementNS(SVG_NS, 'path');
            path.setAttribute('d', paths[i]);
            svg.appendChild(path);
        }
        return svg;
    }

    function ensureBanner() {
        if (typeof document === 'undefined' || !document || !document.createElement) return null;
        if (!_bannerEl) _bannerEl = document.getElementById(BANNER_ID);
        if (!_bannerEl) {
            var el = document.createElement('div');
            el.id = BANNER_ID;
            el.className = 'panel-feedback-banner';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-live', 'polite');
            el.setAttribute('aria-atomic', 'true');
            el.hidden = true;
            var icon = document.createElement('span');
            icon.className = 'panel-feedback-icon';
            icon.setAttribute('aria-hidden', 'true');
            var text = document.createElement('span');
            text.className = 'panel-feedback-text';
            var count = document.createElement('span');
            count.className = 'panel-feedback-count';
            count.hidden = true;
            el.appendChild(icon);
            el.appendChild(text);
            el.appendChild(count);
            _bannerEl = el;
        }
        _iconEl = _bannerEl.querySelector('.panel-feedback-icon');
        _textEl = _bannerEl.querySelector('.panel-feedback-text');
        _countEl = _bannerEl.querySelector('.panel-feedback-count');
        if (!_countEl && _bannerEl.appendChild) {
            _countEl = document.createElement('span');
            _countEl.className = 'panel-feedback-count';
            _countEl.hidden = true;
            _bannerEl.appendChild(_countEl);
        }
        return _bannerEl;
    }

    function themeOf(host) {
        var owner = host && host.closest ? host.closest('[data-feedback-theme]') : null;
        return owner ? owner.getAttribute('data-feedback-theme') || '' : '';
    }

    function applyGeometry(el, placement) {
        if (!el || !placement) return;
        var host = placement.host;
        var anchor = placement.anchor;
        var hostRect = host && host.getBoundingClientRect ? host.getBoundingClientRect() : null;
        var align = anchor && anchor.getAttribute ? (anchor.getAttribute('data-feedback-align') || 'center') : 'center';
        el.setAttribute('data-placement', placement.mode);
        el.setAttribute('data-align', align === 'start' || align === 'end' ? align : 'center');
        el.setAttribute('data-anchored', anchor ? 'true' : 'false');
        var theme = themeOf(host);
        if (theme) el.setAttribute('data-feedback-theme', theme);
        else el.removeAttribute('data-feedback-theme');
        if (!hostRect || !(hostRect.width > 0) || !(hostRect.height > 0)) {
            el.style.removeProperty('--fb-top');
            el.style.removeProperty('--fb-left');
            el.style.removeProperty('--fb-scale');
            return;
        }
        var layoutWidth = host.offsetWidth || hostRect.width;
        var scale = layoutWidth > 0 ? hostRect.width / layoutWidth : 1;
        if (!isFinite(scale) || scale <= 0) scale = 1;
        var anchorRect = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
        var x;
        var y;
        if (anchorRect && anchorRect.width > 0) {
            y = anchorRect.bottom;
            x = align === 'start' ? anchorRect.left + 16 * scale
                : align === 'end' ? anchorRect.right - 16 * scale
                    : anchorRect.left + anchorRect.width / 2;
        } else {
            y = hostRect.top + ROOT_INSET_PX * scale;
            x = hostRect.left + hostRect.width / 2;
        }
        if (placement.mode === 'host') {
            // host 模式：坐标换回承载自身的逻辑像素（承载随 PanelScale 一起被 transform 缩放）。
            el.style.setProperty('--fb-left', Math.round((x - hostRect.left) / scale) + 'px');
            el.style.setProperty('--fb-top', Math.round((y - hostRect.top) / scale) + 'px');
            el.style.removeProperty('--fb-scale');
        } else {
            el.style.setProperty('--fb-left', Math.round(x) + 'px');
            el.style.setProperty('--fb-top', Math.round(y) + 'px');
            el.style.setProperty('--fb-scale', scale.toFixed(4));
        }
    }

    function onResize() {
        if (_resizeFrame || typeof window === 'undefined') return;
        var schedule = window.requestAnimationFrame || function(fn) { return setTimeout(fn, 16); };
        _resizeFrame = schedule(function() {
            _resizeFrame = 0;
            if (!_bannerEl || _bannerEl.hidden || !_current) return;
            _placement = resolvePlacement() || _placement;
            if (_placement && _bannerEl.parentNode !== _placement.parent) _placement.parent.appendChild(_bannerEl);
            applyGeometry(_bannerEl, _placement);
        });
    }

    function bindResize(on) {
        if (typeof window === 'undefined' || !window.addEventListener) return;
        if (on && !_resizeBound) {
            window.addEventListener('resize', onResize);
            _resizeBound = true;
        } else if (!on && _resizeBound) {
            window.removeEventListener('resize', onResize);
            _resizeBound = false;
        }
    }

    function clearTimer(name) {
        var id = name === 'hide' ? _hideTimer : name === 'leave' ? _leaveTimer
            : name === 'pulse' ? _pulseTimer : _queueTimer;
        if (id !== null) clearTimeout(id);
        if (name === 'hide') _hideTimer = null;
        else if (name === 'leave') _leaveTimer = null;
        else if (name === 'pulse') _pulseTimer = null;
        else _queueTimer = null;
    }

    function clearTimers() {
        clearTimer('hide');
        clearTimer('leave');
        clearTimer('pulse');
        clearTimer('queue');
    }

    function rank(severity) { return SEVERITY_RANK[severity] || 0; }

    function isShowing() {
        return !!(_bannerEl && !_bannerEl.hidden && _current
            && _bannerEl.classList.contains('is-visible'));
    }

    function render(entry) {
        var el = ensureBanner();
        if (!el || !_textEl) return false;
        var placement = resolvePlacement();
        if (!placement || !placement.parent) return false;
        clearTimer('hide');
        clearTimer('leave');
        clearTimer('queue');
        _queued = null;
        _sequence++;
        var seq = _sequence;
        var wasShowing = isShowing();
        if (el.parentNode !== placement.parent) placement.parent.appendChild(el);
        _placement = placement;
        applyGeometry(el, placement);

        var severity = entry.severity;
        el.setAttribute('data-severity', severity);
        el.setAttribute('role', severity === 'error' || severity === 'warning' ? 'alert' : 'status');
        el.setAttribute('aria-live', severity === 'error' || severity === 'warning' ? 'assertive' : 'polite');
        if (entry.code) el.setAttribute('data-feedback-code', entry.code);
        else el.removeAttribute('data-feedback-code');
        if (_iconEl) {
            while (_iconEl.firstChild) _iconEl.removeChild(_iconEl.firstChild);
            var icon = buildIcon(severity);
            if (icon) _iconEl.appendChild(icon);
            else _iconEl.textContent = severity === 'error' ? '✕' : severity === 'warning' ? '!'
                : severity === 'success' ? '✓' : 'i';
        }
        _textEl.textContent = entry.text;
        if (_countEl) {
            _countEl.textContent = entry.count > 1 ? '×' + entry.count : '';
            _countEl.hidden = !(entry.count > 1);
        }
        entry.shownAt = now();
        _current = entry;

        el.classList.remove('is-leaving');
        if (!wasShowing) {
            el.classList.remove('is-visible', 'is-refreshed', 'is-pulsing');
            el.hidden = false;
            // 先提交 opacity:0 起始帧，再切 is-visible，入场过渡才会真正发生。
            try { void el.offsetWidth; } catch (_) {}
            el.classList.add('is-visible');
        } else {
            el.classList.remove('is-refreshed', 'is-pulsing');
            try { void el.offsetWidth; } catch (_) {}
            el.classList.add('is-refreshed');
        }
        if (severity === 'error' || severity === 'warning') el.classList.add('is-pulsing');
        clearTimer('pulse');
        _pulseTimer = setTimeout(function() {
            _pulseTimer = null;
            if (_bannerEl && _sequence === seq) _bannerEl.classList.remove('is-pulsing', 'is-refreshed');
        }, PULSE_MS);
        bindResize(true);

        var ttl = entry.durationMs || DEFAULT_DURATION_MS[severity] || 3200;
        _hideTimer = setTimeout(function() {
            _hideTimer = null;
            if (_sequence === seq) leave();
        }, ttl);
        return true;
    }

    function leave() {
        if (!_bannerEl) return;
        clearTimer('pulse');
        _bannerEl.classList.remove('is-visible', 'is-pulsing', 'is-refreshed');
        _bannerEl.classList.add('is-leaving');
        var seq = _sequence;
        clearTimer('leave');
        _leaveTimer = setTimeout(function() {
            _leaveTimer = null;
            if (_sequence !== seq || !_bannerEl) return;
            _bannerEl.classList.remove('is-leaving');
            _bannerEl.hidden = true;
            _current = null;
            bindResize(false);
            if (_queued) render(_queued);
        }, LEAVE_MS);
    }

    function showPanelBanner(entry) {
        if (isShowing()) {
            var cur = _current;
            var sameMessage = entry.text === cur.text && entry.severity === cur.severity;
            var sameSource = !!entry.sourceKey && entry.sourceKey === cur.sourceKey;
            if (!sameMessage && !sameSource && rank(cur.severity) > rank(entry.severity)) {
                var remaining = MIN_EXPOSURE_MS - (now() - cur.shownAt);
                if (remaining > 0) {
                    _queued = entry;
                    clearTimer('queue');
                    _queueTimer = setTimeout(function() {
                        _queueTimer = null;
                        if (_queued) render(_queued);
                    }, remaining);
                    return true;
                }
            }
            if (sameMessage) entry.count = (cur.count || 1) + 1;
        }
        return render(entry);
    }

    function dismissPanel() {
        clearTimers();
        _queued = null;
        _current = null;
        bindResize(false);
        if (_bannerEl) {
            _bannerEl.classList.remove('is-visible', 'is-pulsing', 'is-refreshed', 'is-leaving');
            _bannerEl.hidden = true;
        }
    }

    function playCueForSeverity(rawSeverity, silent) {
        if (silent === true) return;
        var cueName = rawSeverity === 'error' ? 'rejected'
            : rawSeverity === 'warning' ? 'illegal'
            : rawSeverity === 'success' ? 'success' : '';
        if (!cueName) return;
        var A = typeof window !== 'undefined' ? window.BootstrapAudio : null;
        if (A && typeof A.cue === 'function') {
            A.cue(cueName);
        }
    }

    function sendHostToast(html, rawSeverity) {
        if (typeof Bridge !== 'undefined' && Bridge && typeof Bridge.send === 'function') {
            Bridge.send({
                type: 'panel-toast',
                html: html == null ? '' : String(html),
                severity: typeof rawSeverity === 'string' && rawSeverity ? rawSeverity : null
            });
            return true;
        }
        return false;
    }

    function isPlainObject(value) {
        return !!value && typeof value === 'object' && !Array.isArray(value);
    }

    function merge(base, extra) {
        var out = {};
        var key;
        if (isPlainObject(base)) for (key in base) if (Object.prototype.hasOwnProperty.call(base, key)) out[key] = base[key];
        if (isPlainObject(extra)) for (key in extra) if (Object.prototype.hasOwnProperty.call(extra, key)) out[key] = extra[key];
        return out;
    }

    function normalizeArgs(message, severity, opts) {
        if (isPlainObject(message)) {
            opts = merge(message, opts);
            severity = message.severity;
            message = message.text != null ? message.text : message.message;
        }
        if (isPlainObject(severity)) {
            opts = merge(severity, opts);
            severity = severity.severity;
        }
        return {
            message: message,
            severity: typeof severity === 'string' && severity ? severity : undefined,
            opts: isPlainObject(opts) ? opts : {}
        };
    }

    function add(rawHtml, severity, opts) {
        var args = normalizeArgs(rawHtml, severity, opts);
        opts = args.opts;
        var rawSeverity = args.severity;
        var code = opts.code ? String(opts.code) : '';
        var domain = opts.domain ? String(opts.domain) : '';
        var copy = copyApi();
        var plainText = toPlainText(args.message);
        var hostHtml = args.message;
        if (!plainText && code && copy) {
            plainText = copy.text(code, { domain: domain, verb: opts.verb });
            hostHtml = plainText;
        }
        if (copy && plainText) {
            var cleaned = copy.sanitize(plainText, { domain: domain, verb: opts.verb, code: code });
            if (cleaned.text !== plainText) hostHtml = cleaned.text;
            plainText = cleaned.text;
            code = cleaned.code || code;
        }
        var visualSeverity = rawSeverity ? normalizeSeverity(rawSeverity)
            : code && copy && copy.isKnown(code) ? copy.severity(code) : 'info';
        playCueForSeverity(rawSeverity, opts.silent === true);

        var persistAfterClose = opts.persistAfterClose === true;
        var panelOpen = isPanelVisible();
        var shownInPanel = false;
        if (panelOpen && plainText && !persistAfterClose) {
            var duration = typeof opts.durationMs === 'number' && isFinite(opts.durationMs) && opts.durationMs > 0
                ? opts.durationMs : 0;
            shownInPanel = showPanelBanner({
                text: plainText,
                severity: visualSeverity,
                sourceKey: opts.sourceKey ? String(opts.sourceKey) : '',
                code: code,
                domain: domain,
                durationMs: duration,
                count: 1
            });
        }
        var sentToHost = false;
        if (!shownInPanel || persistAfterClose) {
            sentToHost = sendHostToast(hostHtml, rawSeverity);
        }
        _last = {
            text: plainText,
            severity: visualSeverity,
            rawSeverity: rawSeverity || null,
            code: code || null,
            domain: domain || null,
            shownInPanel: shownInPanel,
            queued: !!(_queued && _queued.text === plainText),
            sentToHost: sentToHost,
            persistAfterClose: persistAfterClose,
            sequence: _sequence
        };
        return shownInPanel || sentToHost;
    }

    function debugState() {
        return {
            visible: isShowing(),
            text: _textEl ? _textEl.textContent : '',
            severity: _bannerEl ? (_bannerEl.getAttribute('data-severity') || '') : '',
            count: _current ? _current.count || 1 : 0,
            placement: _bannerEl ? (_bannerEl.getAttribute('data-placement') || '') : '',
            anchored: _bannerEl ? _bannerEl.getAttribute('data-anchored') === 'true' : false,
            code: _current ? _current.code || '' : '',
            queued: _queued ? _queued.text : '',
            sequence: _sequence,
            last: _last
        };
    }

    var api = {
        add: add,
        dismissPanel: dismissPanel,
        debugState: debugState,
        _toPlainText: toPlainText
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    return api;
})();
