/** Pro-grade novel, comic & facsimile reading presentation and local preferences.
 *  No player/save authority; persists solely to cf7.bookshelf.reading.v1. */
(function(root) {
    'use strict';
    var R = root.BookshelfRuntime, KEY = 'cf7.bookshelf.reading.v1';
    var ZOOM_OPTIONS = [
        {value:'page', label:'整页'},
        {value:'width', label:'适宽'},
        {value:'1', label:'100%'},
        {value:'1.5', label:'150%'},
        {value:'2', label:'200%'}
    ];
    var FONT_STEPS = [13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28];
    var DEFAULT_FONT = 17;
    var WIDTH_OPTIONS = [
        {value:'narrow', label:'标准', css:'680px'},
        {value:'wide', label:'宽版', css:'840px'},
        {value:'full', label:'铺满', css:'96%'}
    ];
    var LEADING_OPTIONS = [
        {value:'compact', label:'紧凑', css:'1.55'},
        {value:'normal', label:'适中', css:'1.72'},
        {value:'loose', label:'舒朗', css:'1.95'}
    ];
    var FAMILY_OPTIONS = [
        {value:'sans', label:'黑体', css:'"Microsoft YaHei", "Segoe UI", sans-serif'},
        {value:'serif', label:'宋体', css:'"SimSun", "NSimSun", "Songti SC", Georgia, serif'},
        {value:'kaiti', label:'楷体', css:'"KaiTi", "STKaiti", "FangSong", serif'}
    ];
    var THEME_OPTIONS = [
        {value:'paper', label:'暖纸'},
        {value:'night', label:'夜读'},
        {value:'iron', label:'暗铁'}
    ];
    var COMIC_MODE_OPTIONS = [
        {value:'single', label:'单页'},
        {value:'strip', label:'卷轴'}
    ];
    var EDGE_THRESHOLD = 180;
    var EDGE_RESET_MS = 650;
    var WHEEL_DEBOUNCE_MS = 140;
    var STRIP_WINDOW_SIZE = 30;
    var STRIP_KEEP_RADIUS = 12;

    function readStoredPositions() {
        try {
            var stored = JSON.parse(localStorage.getItem(KEY) || '{}');
            if (stored.v === 1 && stored.positions && typeof stored.positions === 'object') return stored.positions;
        } catch (error) { /* Unavailable preferences must never block reading. */ }
        return {};
    }

    function optionCss(list, value, fallback) {
        for (var i = 0; i < list.length; i++) {
            if (list[i].value === value) return list[i].css;
        }
        return fallback;
    }

    function pillButtonsHtml(list, attr) {
        return list.map(function(opt) {
            return '<button type="button" ' + attr + '="' + opt.value + '" aria-pressed="false">' + opt.label + '</button>';
        }).join('');
    }

    function Reader(host, options) {
        this.host = host; this.options = options; this.toolbar = options.toolbar; this.media = new root.BookshelfMedia();
        this.book = null; this.index = null; this.page = 1; this.generation = 0; this.pending = null;
        this.positions = readStoredPositions();
        this.scrollFrame = null; this.restoring = false; this.focused = false; this.editingPage = false; this.tocOpen = false;
        this.chapters = [];

        // Presentation settings
        this.zoomValue = 'page';
        this.fontValue = DEFAULT_FONT;
        this.themeValue = 'paper';
        this.widthValue = 'wide';
        this.leadingValue = 'normal';
        this.familyValue = 'sans';
        this.wheelTurn = true;
        this.comicMode = 'single';
        this.dimDark = true;

        // Overscroll & strip state
        this.edgeDir = 0;
        this.edgePull = 0;
        this.edgeResetTimer = 0;
        this.lastWheelTurnAt = 0;
        this.stripObserver = null;
        this.stripRange = null;
        this.stripMounted = new Map();

        this.toolbar.innerHTML = '<button type="button" class="bs-reader-back" data-reader="library" aria-label="返回藏书">‹ 返回藏书</button>'
            + '<button type="button" class="bs-toc-trigger" data-reader="toc-toggle" aria-expanded="false" aria-controls="bs-toc-panel" title="章节目录 (T)">'
            + '<span class="bs-toc-icon" aria-hidden="true">☰</span><span class="bs-toc-current" data-reader="toc-label">目录</span></button>'
            + '<div class="bs-quick-font" data-reader="quick-font" role="group" aria-label="快捷调节字号" hidden>'
            + '<button type="button" data-font-step="-1" aria-label="减小字号" title="减小字号 ([)">A-</button>'
            + '<span class="bs-quick-font-val" data-reader="quick-font-value">17px</span>'
            + '<button type="button" data-font-step="1" aria-label="增大字号" title="增大字号 (])">A+</button></div>'
            + '<div class="bs-quick-comic-mode" data-reader="quick-comic-mode" role="group" aria-label="漫画阅读模式" hidden>'
            + pillButtonsHtml(COMIC_MODE_OPTIONS, 'data-comic-mode') + '</div>'
            + '<div class="bookshelf-paging">'
            + '<button type="button" data-reader="prev" id="bookshelf-prev" aria-label="上一页" title="上一页">‹</button>'
            + '<button type="button" class="bs-page-pill" data-reader="page-pill" aria-label="点击跳转页码" title="点击输入页码跳转">'
            + '<span class="bs-page-cur" data-reader="current-page">1</span>'
            + '<span class="bs-page-sep">/</span>'
            + '<span data-reader="total" id="bookshelf-page-number">1</span></button>'
            + '<form class="bs-page-jump" data-reader="jump" hidden>'
            + '<input data-reader="page" aria-label="阅读位置" type="number" min="1" step="1">'
            + '<span class="bs-page-jump-total" data-reader="jump-total"></span></form>'
            + '<button type="button" data-reader="next" id="bookshelf-next" aria-label="下一页" title="下一页">›</button></div>'
            + '<details class="bookshelf-reading-settings" data-reader="settings"><summary>阅读设置</summary><div class="bs-settings-popover">'
            + '<div class="bs-settings-section" data-reader="novel-settings" hidden>'
            + '<div class="bs-setting-group" data-reader="font-label"><span class="bs-setting-label">正文字号</span>'
            + '<div class="bs-font-stepper" role="group" aria-label="小说字号">'
            + '<button type="button" data-font-step="-1" aria-label="减小字号">A-</button>'
            + '<span class="bs-font-readout" data-reader="font-value">17px</span>'
            + '<button type="button" data-font-step="1" aria-label="增大字号">A+</button></div></div>'
            + '<div class="bs-setting-group"><span class="bs-setting-label">版心宽度</span>'
            + '<div class="bs-seg-pills" role="group" aria-label="版心宽度">' + pillButtonsHtml(WIDTH_OPTIONS, 'data-width-opt') + '</div></div>'
            + '<div class="bs-setting-group"><span class="bs-setting-label">行距密度</span>'
            + '<div class="bs-seg-pills" role="group" aria-label="行距密度">' + pillButtonsHtml(LEADING_OPTIONS, 'data-leading-opt') + '</div></div>'
            + '<div class="bs-setting-group"><span class="bs-setting-label">书刊字体</span>'
            + '<div class="bs-seg-pills" role="group" aria-label="书刊字体">' + pillButtonsHtml(FAMILY_OPTIONS, 'data-family-opt') + '</div></div>'
            + '</div>'
            + '<div class="bs-settings-section" data-reader="comic-settings" hidden>'
            + '<div class="bs-setting-group"><span class="bs-setting-label">漫画模式</span>'
            + '<div class="bs-seg-pills" role="group" aria-label="漫画模式">' + pillButtonsHtml(COMIC_MODE_OPTIONS, 'data-comic-mode') + '</div></div>'
            + '<div class="bs-setting-group" data-reader="zoom-label"><span class="bs-setting-label">画面缩放</span>'
            + '<div class="bs-seg-pills" role="group" aria-label="漫画缩放">' + pillButtonsHtml(ZOOM_OPTIONS, 'data-zoom-opt') + '</div></div>'
            + '<div class="bs-setting-row"><span class="bs-setting-label">暗色柔光护眼</span>'
            + '<button type="button" class="bs-toggle-pill" data-reader="dim-dark" aria-pressed="true">开启</button></div>'
            + '</div>'
            + '<div class="bs-setting-group"><span class="bs-setting-label">阅读配色</span>'
            + '<div class="bs-seg-pills" role="group" aria-label="阅读配色">' + pillButtonsHtml(THEME_OPTIONS, 'data-theme-opt') + '</div></div>'
            + '<div class="bs-setting-row"><span class="bs-setting-label">滚轮翻页 / 触底切章</span>'
            + '<button type="button" class="bs-toggle-pill" data-reader="wheel-turn" aria-pressed="true">开启</button></div>'
            + '<p class="bs-settings-hint">空格/滚轮 翻屏切章 · ←/→ 或 A/D 翻页 · T 目录 · F 专注 · Ctrl+滚轮 缩放</p></div></details>'
            + '<button type="button" class="bs-reader-focus-btn" data-reader="focus" title="隐藏工具栏进入专注阅读 (F)">专注</button>';

        host.innerHTML = '<div class="bs-top-edge-bar" data-reader="top-edge" hidden>'
            + '<span class="bs-edge-text" data-reader="top-edge-text"></span>'
            + '<span class="bs-edge-meter"><i data-reader="top-edge-fill"></i></span></div>'
            + '<div class="bookshelf-reading-viewport" data-reader="viewport" tabindex="0" aria-label="阅读正文">'
            + '<div class="bookshelf-reading-content" data-reader="content"></div></div>'
            + '<button type="button" class="bs-click-zone is-prev" data-reader="zone-prev" aria-label="上一页" hidden><span>‹</span></button>'
            + '<button type="button" class="bs-click-zone is-next" data-reader="zone-next" aria-label="下一页" hidden><span>›</span></button>'
            + '<div class="bs-reader-progress" aria-hidden="true"><span class="bs-reader-progress-fill" data-reader="progress-fill"></span></div>'
            + '<div class="bs-focus-hud" data-reader="focus-hud" aria-hidden="true">'
            + '<span class="bs-focus-hud-dot" aria-hidden="true"></span>'
            + '<span class="bs-focus-hud-detail" data-reader="focus-hud-detail"></span>'
            + '<span class="bs-focus-hud-pct" data-reader="focus-hud-pct"></span></div>'
            + '<button type="button" class="bookshelf-reader-reveal" data-reader="reveal" aria-label="展开工具栏 (F)" title="展开工具栏 (F / Esc)" hidden>'
            + '<span class="bs-reveal-icon" aria-hidden="true">‹</span>'
            + '<span class="bs-reveal-label">展开工具栏 (F)</span></button>'
            + '<div class="bs-toc-overlay" data-reader="toc-drawer" hidden>'
            + '<div class="bs-toc-backdrop" data-reader="toc-backdrop"></div>'
            + '<aside class="bs-toc-panel" id="bs-toc-panel" aria-label="章节目录">'
            + '<div class="bs-toc-head"><strong>章节目录</strong><span class="bs-toc-count" data-reader="toc-count"></span>'
            + '<button type="button" class="bs-toc-close" data-reader="toc-close" aria-label="关闭目录">×</button></div>'
            + '<div class="bs-toc-list" data-reader="toc-list"></div></aside></div>';

        var self = this;
        this.viewport = this.get('viewport');
        this.content = this.get('content');

        this.viewport.ondblclick = function(e) {
            if (!self.book || self.book.format === 'novel' || self.comicMode === 'strip' || !e.target.closest('.bookshelf-page-media')) return;
            self.zoomValue = self.zoomValue === 'page' ? 'width' : 'page';
            self.syncSettingControls(); self.applySettings(); self.restore({}); self.save();
            self.showHudToast(self.zoomValue === 'width' ? '适合宽度' : '整页适配');
        };
        this.get('library').onclick = options.back || options.library;
        this.get('toc-toggle').onclick = function() { self.toggleToc(); };
        this.get('toc-backdrop').onclick = function() { self.closeToc(true); };
        this.get('toc-close').onclick = function() { self.closeToc(true); };
        this.get('focus').onclick = function() { self.setFocus(true); };
        this.get('reveal').onclick = function() { self.setFocus(false); self.get('focus').focus(); };
        this.get('prev').onclick = function() { self.go(self.page - 1); };
        this.get('next').onclick = function() { self.go(self.page + 1); };
        this.get('zone-prev').onclick = function() { self.go(self.page - 1); };
        this.get('zone-next').onclick = function() { self.go(self.page + 1); };
        this.get('page-pill').onclick = function() { self.beginPageEdit(); };
        this.get('jump').onsubmit = function(e) {
            e.preventDefault();
            var target = parseInt(self.get('page').value, 10);
            self.cancelPageEdit(false);
            if (Number.isInteger(target)) self.go(target);
        };
        this.get('page').onkeydown = function(e) {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); self.cancelPageEdit(true); }
        };
        this.get('page').onblur = function() {
            if (self.editingPage) self.cancelPageEdit(false);
        };

        // Segmented & stepper bindings
        this.toolbar.querySelectorAll('[data-zoom-opt]').forEach(function(btn) {
            btn.onclick = function() {
                var pos = self.capture();
                self.zoomValue = btn.dataset.zoomOpt;
                self.syncSettingControls(); self.applySettings(); self.restore(pos); self.save();
            };
        });
        this.toolbar.querySelectorAll('[data-theme-opt]').forEach(function(btn) {
            btn.onclick = function() {
                var pos = self.capture();
                self.themeValue = btn.dataset.themeOpt;
                self.syncSettingControls(); self.applySettings(); self.restore(pos); self.save();
            };
        });
        this.toolbar.querySelectorAll('[data-width-opt]').forEach(function(btn) {
            btn.onclick = function() {
                var pos = self.capture();
                self.widthValue = btn.dataset.widthOpt;
                self.syncSettingControls(); self.applySettings(); self.restore(pos); self.save();
            };
        });
        this.toolbar.querySelectorAll('[data-leading-opt]').forEach(function(btn) {
            btn.onclick = function() {
                var pos = self.capture();
                self.leadingValue = btn.dataset.leadingOpt;
                self.syncSettingControls(); self.applySettings(); self.restore(pos); self.save();
            };
        });
        this.toolbar.querySelectorAll('[data-family-opt]').forEach(function(btn) {
            btn.onclick = function() {
                var pos = self.capture();
                self.familyValue = btn.dataset.familyOpt;
                self.syncSettingControls(); self.applySettings(); self.restore(pos); self.save();
            };
        });
        this.toolbar.querySelectorAll('[data-font-step]').forEach(function(btn) {
            btn.onclick = function() { self.stepFont(Number(btn.dataset.fontStep)); };
        });
        this.toolbar.querySelectorAll('[data-comic-mode]').forEach(function(btn) {
            btn.onclick = function() {
                var next = btn.dataset.comicMode === 'strip' ? 'strip' : 'single';
                if (next === self.comicMode) return;
                self.comicMode = next;
                self.syncSettingControls();
                self.render({});
                self.showHudToast(next === 'strip' ? '已切换至连续卷轴模式' : '已切换至单页翻页模式');
            };
        });
        this.get('wheel-turn').onclick = function() {
            self.wheelTurn = !self.wheelTurn;
            self.syncSettingControls();
            self.updateEdgeHintCopy();
            self.save();
        };
        this.get('dim-dark').onclick = function() {
            self.dimDark = !self.dimDark;
            self.syncSettingControls();
            self.applySettings();
            self.save();
        };

        this.viewport.onscroll = function() {
            if (self.restoring || self.scrollFrame != null) return;
            self.scrollFrame = requestAnimationFrame(function() {
                self.scrollFrame = null;
                self.onViewportScrolled();
            });
        };

        this.onWheel = function(e) { self.handleWheel(e); };
        this.viewport.addEventListener('wheel', this.onWheel, {passive: false});

        this.keydown = function(e) {
            if (!self.book || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.altKey || e.ctrlKey || e.metaKey) return;
            var key = e.key;
            if (key === 'ArrowLeft' || key === 'a' || key === 'A') {
                e.preventDefault(); e.stopPropagation(); self.go(self.page - 1);
            } else if (key === 'ArrowRight' || key === 'd' || key === 'D') {
                e.preventDefault(); e.stopPropagation(); self.go(self.page + 1);
            } else if (key === ' ' || key === 'PageDown') {
                e.preventDefault(); e.stopPropagation();
                if (key === ' ' && e.shiftKey) self.pageScroll(-1);
                else self.pageScroll(1);
            } else if (key === 'PageUp') {
                e.preventDefault(); e.stopPropagation(); self.pageScroll(-1);
            } else if (key === 't' || key === 'T') {
                if (self.chapters.length > 1) { e.preventDefault(); e.stopPropagation(); self.toggleToc(); }
            } else if (key === 'f' || key === 'F') {
                e.preventDefault(); e.stopPropagation(); self.setFocus(!self.focused);
            } else if (key === '[' || key === '-') {
                e.preventDefault(); e.stopPropagation();
                if (self.book.format === 'novel') self.stepFont(-1);
                else self.stepZoom(-1);
            } else if (key === ']' || key === '=' || key === '+') {
                e.preventDefault(); e.stopPropagation();
                if (self.book.format === 'novel') self.stepFont(1);
                else self.stepZoom(1);
            }
        };
        host.addEventListener('keydown', this.keydown);
        this.toolbar.addEventListener('keydown', this.keydown);

        this.dismissSettings = function(e) {
            var details = self.get('settings');
            if (details && details.open && !details.contains(e.target)) details.open = false;
        };
        document.addEventListener('pointerdown', this.dismissSettings);

        this.resize = new ResizeObserver(function() { if (self.book) self.applySettings(); });
        this.resize.observe(this.viewport);

        var drag = null;
        this.viewport.onpointerdown = function(e) {
            if (e.button !== 0 || !self.book || self.book.format === 'novel' || self.comicMode === 'strip'
                    || !e.target.closest('.bookshelf-page-media')) return;
            self.viewport.focus({preventScroll:true});
            var ratio = self.viewport.getBoundingClientRect().width / self.viewport.clientWidth;
            drag = {x:e.clientX, y:e.clientY, left:self.viewport.scrollLeft, top:self.viewport.scrollTop, ratio:ratio};
            e.target.closest('.bookshelf-page-media').setPointerCapture(e.pointerId);
            self.viewport.classList.add('is-dragging'); e.preventDefault();
        };
        this.viewport.onpointermove = function(e) {
            if (!drag) return;
            self.viewport.scrollLeft = drag.left - (e.clientX - drag.x) / drag.ratio;
            self.viewport.scrollTop = drag.top - (e.clientY - drag.y) / drag.ratio;
        };
        this.viewport.onpointerup = this.viewport.onpointercancel = this.viewport.onlostpointercapture = function() {
            drag = null; self.viewport.classList.remove('is-dragging');
        };
    }

    Reader.readPositions = readStoredPositions;

    Reader.prototype.get = function(name) {
        return this.toolbar.querySelector('[data-reader="' + name + '"]') || this.host.querySelector('[data-reader="' + name + '"]');
    };
    Reader.prototype.getPositions = function() { return this.positions; };
    Reader.prototype.isTocOpen = function() { return !!this.tocOpen; };
    Reader.prototype.isSettingsOpen = function() { var s = this.get('settings'); return !!(s && s.open); };
    Reader.prototype.closeSettings = function() { var s = this.get('settings'); if (s) s.open = false; };
    Reader.prototype.isEditingPage = function() { return !!this.editingPage; };
    Reader.prototype.isFocused = function() { return !!this.focused; };

    Reader.prototype.openToc = function() {
        if (!this.book || this.chapters.length <= 1) return;
        this.closeSettings();
        this.cancelPageEdit(false);
        this.tocOpen = true;
        this.get('toc-drawer').hidden = false;
        this.get('toc-toggle').setAttribute('aria-expanded', 'true');
        this.highlightActiveTocItem(true);
        var active = this.get('toc-list').querySelector('[aria-current="true"]') || this.get('toc-list').querySelector('button');
        if (active) active.focus({preventScroll:true});
    };

    Reader.prototype.closeToc = function(refocus) {
        if (!this.tocOpen) return;
        this.tocOpen = false;
        this.get('toc-drawer').hidden = true;
        this.get('toc-toggle').setAttribute('aria-expanded', 'false');
        if (refocus) this.viewport.focus({preventScroll:true});
    };

    Reader.prototype.toggleToc = function() {
        if (this.tocOpen) this.closeToc(true);
        else this.openToc();
    };

    Reader.prototype.showHudToast = function(text) {
        if (!text) return;
        if (root.Toast && typeof root.Toast.add === 'function') {
            try {
                root.Toast.add(text, 'info', {
                    domain: 'bookshelf',
                    sourceKey: 'bookshelf-reader-hud',
                    durationMs: 1350
                });
            } catch (_) {}
        }
    };

    Reader.prototype.stepFont = function(delta) {
        if (!this.book || this.book.format !== 'novel') return;
        var idx = FONT_STEPS.indexOf(this.fontValue);
        if (idx < 0) idx = FONT_STEPS.indexOf(DEFAULT_FONT);
        var nextIdx = Math.max(0, Math.min(FONT_STEPS.length - 1, idx + delta));
        if (nextIdx === idx) return;
        var pos = this.capture();
        this.fontValue = FONT_STEPS[nextIdx];
        this.syncSettingControls(); this.applySettings(); this.restore(pos); this.save();
        this.showHudToast('字号 ' + this.fontValue + 'px');
    };

    Reader.prototype.stepZoom = function(delta) {
        if (!this.book || this.book.format === 'novel' || this.comicMode === 'strip') return;
        var values = ZOOM_OPTIONS.map(function(o) { return o.value; });
        var idx = values.indexOf(this.zoomValue);
        if (idx < 0) idx = 0;
        var nextIdx = Math.max(0, Math.min(values.length - 1, idx + delta));
        if (nextIdx === idx) return;
        var pos = this.capture();
        this.zoomValue = values[nextIdx];
        this.syncSettingControls();
        this.applySettings(); this.restore(pos); this.save();
        this.showHudToast('缩放 · ' + ZOOM_OPTIONS[nextIdx].label);
    };

    Reader.prototype.pageScroll = function(dir) {
        if (!this.book || !this.ready) return;
        var vp = this.viewport;
        var isSingleComic = this.book.format !== 'novel' && this.comicMode !== 'strip';
        var canScroll = vp.scrollHeight > vp.clientHeight + 4;
        if (isSingleComic && !canScroll) {
            this.go(this.page + dir);
            return;
        }
        var atBottom = vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 4;
        var atTop = vp.scrollTop <= 4;
        if (dir > 0 && atBottom && this.page < this.book.pages) {
            if (this.book.format !== 'novel' && this.comicMode === 'strip') {
                if (this.stripRange && this.stripRange.end < this.book.pages) this.go(this.stripRange.end + 1);
            } else {
                this.go(this.page + 1);
            }
            return;
        }
        if (dir < 0 && atTop && this.page > 1) {
            if (this.book.format !== 'novel' && this.comicMode === 'strip') {
                if (this.stripRange && this.stripRange.start > 1) this.go(Math.max(1, this.stripRange.start - 1));
            } else {
                this.go(this.page - 1, {scrollBottom: this.book.format === 'novel'});
            }
            return;
        }
        vp.scrollBy({top: dir * Math.round(vp.clientHeight * 0.84), behavior: 'smooth'});
    };

    Reader.prototype.resetEdgePull = function() {
        this.edgeDir = 0;
        this.edgePull = 0;
        clearTimeout(this.edgeResetTimer);
        this.edgeResetTimer = 0;
        var topBar = this.get('top-edge');
        if (topBar) topBar.hidden = true;
        var topFill = this.get('top-edge-fill');
        if (topFill) topFill.style.width = '0%';
        var botFill = this.content.querySelector('[data-reader="bot-edge-fill"]');
        if (botFill) botFill.style.width = '0%';
    };

    Reader.prototype.handleWheel = function(e) {
        if (!this.book || !this.ready || this.tocOpen) return;
        if (e.ctrlKey) {
            e.preventDefault();
            var dir = e.deltaY < 0 ? 1 : -1;
            if (this.book.format === 'novel') this.stepFont(dir);
            else this.stepZoom(dir);
            return;
        }
        if (!this.wheelTurn || Math.abs(e.deltaY) < 2) return;
        var vp = this.viewport;
        var dy = e.deltaY;
        var isNovel = this.book.format === 'novel';
        var isStrip = !isNovel && this.comicMode === 'strip';
        var canScroll = vp.scrollHeight > vp.clientHeight + 4;

        // Single-page comic/facsimile fit mode: wheel directly turns pages with crisp debounce.
        if (!isNovel && !isStrip && !canScroll) {
            e.preventDefault();
            var now = Date.now();
            if (now - this.lastWheelTurnAt < WHEEL_DEBOUNCE_MS) return;
            var next = this.page + (dy > 0 ? 1 : -1);
            if (next >= 1 && next <= this.book.pages) {
                this.lastWheelTurnAt = now;
                this.go(next);
            }
            return;
        }

        // Scrollable novel, zoomed comic, or strip boundary: edge overscroll with resistance gauge.
        var atBottom = vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 3;
        var atTop = vp.scrollTop <= 2;
        var canGoNext = isStrip ? (this.stripRange && this.stripRange.end < this.book.pages) : (this.page < this.book.pages);
        var canGoPrev = isStrip ? (this.stripRange && this.stripRange.start > 1) : (this.page > 1);

        if (dy > 0 && atBottom && canGoNext) {
            e.preventDefault();
            this.accumulateEdgePull(1, Math.min(120, Math.abs(dy)));
        } else if (dy < 0 && atTop && canGoPrev) {
            e.preventDefault();
            this.accumulateEdgePull(-1, Math.min(120, Math.abs(dy)));
        } else if (this.edgePull > 0) {
            this.resetEdgePull();
        }
    };

    Reader.prototype.accumulateEdgePull = function(dir, amount) {
        var self = this;
        if (this.edgeDir !== dir) { this.edgeDir = dir; this.edgePull = 0; }
        this.edgePull += amount;
        clearTimeout(this.edgeResetTimer);
        this.edgeResetTimer = setTimeout(function() { self.resetEdgePull(); }, EDGE_RESET_MS);
        var pct = Math.min(100, Math.round((this.edgePull / EDGE_THRESHOLD) * 100));

        if (dir < 0) {
            var topBar = this.get('top-edge');
            var topText = this.get('top-edge-text');
            var topFill = this.get('top-edge-fill');
            if (topBar && topText && topFill) {
                topBar.hidden = false;
                topText.textContent = this.book.format === 'novel' ? '继续向上滚轮返回上一章…' : '继续向上滚轮返回上一页…';
                topFill.style.width = pct + '%';
            }
        } else {
            var botFill = this.content.querySelector('[data-reader="bot-edge-fill"]');
            if (botFill) botFill.style.width = pct + '%';
        }

        if (this.edgePull >= EDGE_THRESHOLD) {
            this.resetEdgePull();
            if (this.book.format !== 'novel' && this.comicMode === 'strip' && this.stripRange) {
                var targetSlicePage = dir > 0 ? this.stripRange.end + 1 : Math.max(1, this.stripRange.start - 1);
                this.go(targetSlicePage);
                return;
            }
            var target = this.page + dir;
            if (target >= 1 && target <= this.book.pages) {
                this.go(target, dir < 0 && this.book.format === 'novel' ? {scrollBottom: true} : {});
                var chapter = this.book.format === 'novel' && this.index ? this.index.chapters[target - 1] : null;
                this.showHudToast(chapter ? '已切至 ' + chapter.title : '第 ' + target + ' 页');
            }
        }
    };

    Reader.prototype.beginPageEdit = function() {
        if (!this.book) return;
        this.closeToc(false);
        this.closeSettings();
        this.editingPage = true;
        this.get('page-pill').hidden = true;
        this.get('jump').hidden = false;
        var input = this.get('page');
        input.value = this.page;
        input.max = this.book.pages;
        this.get('jump-total').textContent = '/ ' + this.book.pages;
        input.focus(); input.select();
    };
    Reader.prototype.cancelPageEdit = function(refocusPill) {
        if (!this.editingPage) return;
        this.editingPage = false;
        this.get('jump').hidden = true;
        this.get('page-pill').hidden = false;
        if (refocusPill) this.get('page-pill').focus({preventScroll:true});
    };
    Reader.prototype.setFocus = function(focused) {
        this.focused = !!focused;
        this.closeSettings();
        this.closeToc(false);
        this.cancelPageEdit(false);
        this.get('reveal').hidden = !this.focused;
        if (this.options.focus) this.options.focus(this.focused);
        if (this.focused) {
            this.viewport.focus({preventScroll:true});
            this.showHudToast('已进入专注阅读 · 按 F 或 Esc 恢复工具栏');
        }
    };

    Reader.prototype.syncSettingControls = function() {
        var self = this;
        this.toolbar.querySelectorAll('[data-zoom-opt]').forEach(function(btn) {
            btn.setAttribute('aria-pressed', String(btn.dataset.zoomOpt === self.zoomValue));
        });
        this.toolbar.querySelectorAll('[data-theme-opt]').forEach(function(btn) {
            btn.setAttribute('aria-pressed', String(btn.dataset.themeOpt === self.themeValue));
        });
        this.toolbar.querySelectorAll('[data-width-opt]').forEach(function(btn) {
            btn.setAttribute('aria-pressed', String(btn.dataset.widthOpt === self.widthValue));
        });
        this.toolbar.querySelectorAll('[data-leading-opt]').forEach(function(btn) {
            btn.setAttribute('aria-pressed', String(btn.dataset.leadingOpt === self.leadingValue));
        });
        this.toolbar.querySelectorAll('[data-family-opt]').forEach(function(btn) {
            btn.setAttribute('aria-pressed', String(btn.dataset.familyOpt === self.familyValue));
        });
        this.toolbar.querySelectorAll('[data-comic-mode]').forEach(function(btn) {
            btn.setAttribute('aria-pressed', String(btn.dataset.comicMode === self.comicMode));
        });
        var fontText = this.fontValue + 'px';
        this.get('font-value').textContent = fontText;
        this.get('quick-font-value').textContent = fontText;
        var idx = FONT_STEPS.indexOf(this.fontValue);
        this.toolbar.querySelectorAll('[data-font-step="-1"]').forEach(function(b) { b.disabled = idx <= 0; });
        this.toolbar.querySelectorAll('[data-font-step="1"]').forEach(function(b) { b.disabled = idx >= FONT_STEPS.length - 1; });

        var wt = this.get('wheel-turn');
        wt.setAttribute('aria-pressed', String(this.wheelTurn));
        wt.textContent = this.wheelTurn ? '开启' : '关闭';

        var dd = this.get('dim-dark');
        dd.setAttribute('aria-pressed', String(this.dimDark));
        dd.textContent = this.dimDark ? '开启' : '关闭';

        var zoomGroup = this.get('zoom-label');
        if (zoomGroup) zoomGroup.hidden = !this.book || this.book.format === 'novel' || this.comicMode === 'strip';
    };

    Reader.prototype.capture = function() {
        var result = {scroll:this.viewport.scrollTop, left:this.viewport.scrollLeft};
        if (this.book && this.book.format === 'novel') {
            var paragraphs = this.content.querySelectorAll('[data-paragraph]');
            for (var i = 0; i < paragraphs.length; i++) {
                if (paragraphs[i].offsetTop > this.viewport.scrollTop + 24) break;
                result.paragraph = i; result.offset = this.viewport.scrollTop - paragraphs[i].offsetTop;
            }
        }
        return result;
    };

    Reader.prototype.save = function() {
        if (!this.book || !this.ready || !this.viewport.getClientRects().length) return;
        var position = this.capture();
        position.page = this.page;
        position.zoom = this.zoomValue;
        position.font = this.fontValue;
        position.theme = this.themeValue;
        position.width = this.widthValue;
        position.leading = this.leadingValue;
        position.family = this.familyValue;
        position.wheelTurn = this.wheelTurn;
        position.comicMode = this.comicMode;
        position.dimDark = this.dimDark;
        this.positions[this.book.id] = position;
        var clean = {};
        R.books.forEach(function(book) { if (this.positions[book.id]) clean[book.id] = this.positions[book.id]; }, this);
        try { localStorage.setItem(KEY, JSON.stringify({v:1, positions:clean})); } catch (error) { /* best effort */ }
        if (this.options.onPositionChange) this.options.onPositionChange(this.book.id, position);
    };

    Reader.prototype.restore = function(position) {
        this.restoring = true;
        if (position && position.scrollBottom) {
            this.viewport.scrollTop = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight);
            this.viewport.scrollLeft = 0;
        } else {
            var paragraph = position && Number.isInteger(position.paragraph)
                && this.content.querySelector('[data-paragraph="' + position.paragraph + '"]');
            this.viewport.scrollTop = paragraph ? paragraph.offsetTop + (Number(position.offset) || 0) : Math.max(0, Number(position && position.scroll) || 0);
            this.viewport.scrollLeft = Math.max(0, Number(position && position.left) || 0);
        }
        this.restoring = false;
    };

    Reader.prototype.applySettings = function() {
        this.host.dataset.theme = this.themeValue;
        this.host.dataset.zoom = this.zoomValue;
        this.host.dataset.comicMode = this.comicMode;
        if (this.themeValue === 'paper') this.host.setAttribute('data-feedback-theme', 'paper');
        else this.host.removeAttribute('data-feedback-theme');
        this.host.classList.toggle('is-dim-dark', this.dimDark && this.themeValue !== 'paper');

        this.content.style.setProperty('--reader-font-size', this.fontValue + 'px');
        this.content.style.setProperty('--reader-max-width', optionCss(WIDTH_OPTIONS, this.widthValue, '840px'));
        this.content.style.setProperty('--reader-line-height', optionCss(LEADING_OPTIONS, this.leadingValue, '1.72'));
        this.content.style.setProperty('--reader-font-family', optionCss(FAMILY_OPTIONS, this.familyValue, '"Microsoft YaHei", sans-serif'));

        var isSingleComic = this.book && this.book.format !== 'novel' && this.comicMode !== 'strip';
        var zPrev = this.get('zone-prev'), zNext = this.get('zone-next');
        if (zPrev && zNext) {
            zPrev.hidden = !isSingleComic || this.page <= 1;
            zNext.hidden = !isSingleComic || this.page >= (this.book ? this.book.pages : 1);
        }

        if (!isSingleComic) return;
        var node = this.content.querySelector('.bookshelf-page-media');
        if (!node) return;
        var width = Number(node.dataset.width), height = Number(node.dataset.height), zoom = this.zoomValue;
        var padding = getComputedStyle(this.content);
        var available = Math.max(1, this.viewport.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight));
        var availableHeight = Math.max(1, this.viewport.clientHeight - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom));
        var shown = zoom === 'width' ? available : zoom === 'page'
            ? Math.min(available, availableHeight * width / height) : width * Number(zoom);
        node.style.width = shown + 'px'; node.style.height = 'auto';
    };

    Reader.prototype.updateProgressIndicators = function() {
        if (!this.book) return;
        var pageNumber = this.page, total = this.book.pages;
        this.get('current-page').textContent = pageNumber.toLocaleString('en-US');
        this.get('total').textContent = total.toLocaleString('en-US');
        this.get('page').value = pageNumber;
        this.get('page').max = total;
        this.get('prev').disabled = pageNumber <= 1;
        this.get('next').disabled = pageNumber >= total;

        var scrollFraction = 0;
        if (this.book.format === 'novel' && this.viewport.scrollHeight > this.viewport.clientHeight + 4) {
            scrollFraction = Math.min(1, Math.max(0, this.viewport.scrollTop / (this.viewport.scrollHeight - this.viewport.clientHeight)));
        }
        var progressPct = total > 0
            ? Math.min(100, Math.max(0, (((pageNumber - 1) + (this.book.format === 'novel' ? scrollFraction : 1)) / total) * 100))
            : 0;
        var fill = this.get('progress-fill');
        if (fill) fill.style.width = progressPct.toFixed(2) + '%';

        var hudDetail = this.get('focus-hud-detail');
        var hudPct = this.get('focus-hud-pct');
        if (hudDetail && hudPct) {
            var unit = this.book.format === 'novel' ? '章' : '页';
            hudDetail.textContent = '第 ' + pageNumber.toLocaleString('en-US') + ' / ' + total.toLocaleString('en-US') + ' ' + unit + ' · ';
            hudPct.textContent = Math.round(progressPct) + '%';
        }
        this.highlightActiveTocItem(false);
    };

    Reader.prototype.onViewportScrolled = function() {
        if (!this.book || !this.ready) return;
        if (this.book.format !== 'novel' && this.comicMode === 'strip') {
            this.syncStripCurrentPage();
        }
        this.updateProgressIndicators();
        this.save();
    };

    Reader.prototype.syncStripCurrentPage = function() {
        var slots = this.content.querySelectorAll('.bs-strip-slot');
        if (!slots.length) return;
        var anchor = this.viewport.scrollTop + this.viewport.clientHeight * 0.34;
        var activePage = this.page;
        for (var i = 0; i < slots.length; i++) {
            var top = slots[i].offsetTop;
            if (top <= anchor) activePage = Number(slots[i].dataset.stripPage);
            else break;
        }
        if (activePage !== this.page && activePage >= 1 && activePage <= this.book.pages) {
            this.page = activePage;
            this.pruneStripSlots(activePage);
        }
    };

    Reader.prototype.pruneStripSlots = function(centerPage) {
        var self = this;
        this.stripMounted.forEach(function(slot, pageNum) {
            if (Math.abs(pageNum - centerPage) > STRIP_KEEP_RADIUS) {
                slot.textContent = '';
                slot.classList.remove('is-loaded', 'is-loading');
                var label = document.createElement('span');
                label.className = 'bs-strip-placeholder-label';
                label.textContent = 'P.' + pageNum;
                slot.appendChild(label);
                self.stripMounted.delete(pageNum);
            }
        });
    };

    Reader.prototype.show = function(book, startOptions) {
        var restart = !!(startOptions && startOptions.restart);
        if (this.book && this.book.id === book.id && !restart) return;
        this.save(); this.retire(); this.cancelPageEdit(false); this.closeToc(false);
        this.book = book; this.index = null; this.chapters = [];
        var stored = this.positions[book.id] || {};
        var position = restart ? {} : stored;
        var g = this.generation, self = this;
        this.page = restart ? 1 : (Number.isInteger(stored.page) ? Math.max(1, Math.min(book.pages, stored.page)) : 1);
        this.zoomValue = ['page','width','1','1.5','2'].includes(stored.zoom) ? stored.zoom : 'page';
        this.fontValue = FONT_STEPS.includes(stored.font) ? stored.font : DEFAULT_FONT;
        this.themeValue = ['paper','night','iron'].includes(stored.theme) ? stored.theme : 'paper';
        this.widthValue = ['narrow','wide','full'].includes(stored.width) ? stored.width : 'wide';
        this.leadingValue = ['compact','normal','loose'].includes(stored.leading) ? stored.leading : 'normal';
        this.familyValue = ['sans','serif','kaiti'].includes(stored.family) ? stored.family : 'sans';
        this.wheelTurn = stored.wheelTurn !== false;
        this.comicMode = stored.comicMode === 'strip' ? 'strip' : 'single';
        this.dimDark = stored.dimDark !== false;

        var isNovel = book.format === 'novel';
        this.get('novel-settings').hidden = !isNovel;
        this.get('comic-settings').hidden = isNovel;
        this.get('quick-font').hidden = !isNovel;
        this.get('quick-comic-mode').hidden = isNovel;
        this.syncSettingControls();
        this.host.dataset.format = book.format;
        ['prev','next'].forEach(function(key, i) {
            var label = (i ? '下一' : '上一') + (isNovel ? '章' : '页');
            self.get(key).setAttribute('aria-label', label); self.get(key).title = label;
        });
        if (book.format === 'facsimile') { this.buildContents(); this.render(position); return; }
        this.message('正在翻开《' + book.title + '》…');
        this.pending = new AbortController();
        fetch('assets/bookshelf/' + book.index, {signal:this.pending.signal}).then(function(response) {
            if (!response.ok) throw new Error('index_unavailable'); return response.json();
        }).then(function(index) {
            if (g !== self.generation) return;
            self.pending = null; self.index = R.validateIndex(book, index); self.buildContents(); self.render(position);
        }).catch(function(error) { if (g === self.generation && error.name !== 'AbortError') self.message('正文未能载入。', true); });
    };

    Reader.prototype.buildContents = function() {
        var self = this;
        this.chapters = !this.index ? [{title:'原版书页', page:1}] : this.book.format === 'novel'
            ? this.index.chapters.map(function(c, i) { return {title:c.title, page:i + 1}; })
            : this.index.chapters;
        var toggle = this.get('toc-toggle');
        toggle.hidden = this.chapters.length <= 1;
        this.get('toc-count').textContent = this.chapters.length + (this.book.format === 'novel' ? ' 章' : ' 节');

        var list = this.get('toc-list');
        list.textContent = '';
        var isNovel = this.book.format === 'novel';
        this.chapters.forEach(function(c, i) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bs-toc-item';
            btn.dataset.tocPage = String(c.page);
            var title = document.createElement('span');
            title.className = 'bs-toc-item-title';
            title.textContent = c.title;
            var meta = document.createElement('span');
            meta.className = 'bs-toc-item-meta';
            meta.textContent = isNovel ? String(i + 1).padStart(2, '0') : 'P.' + c.page;
            btn.append(title, meta);
            btn.onclick = function() {
                self.closeToc(false);
                self.go(c.page);
                self.viewport.focus({preventScroll:true});
            };
            list.appendChild(btn);
        });
        this.highlightActiveTocItem(false);
    };

    Reader.prototype.highlightActiveTocItem = function(scrollIntoView) {
        if (!this.chapters.length) return;
        var activeChapter = this.chapters[0];
        for (var i = 0; i < this.chapters.length; i++) {
            if (this.chapters[i].page <= this.page) activeChapter = this.chapters[i];
            else break;
        }
        var label = this.get('toc-label');
        if (label && activeChapter) label.textContent = activeChapter.title;
        var items = this.get('toc-list').querySelectorAll('.bs-toc-item');
        items.forEach(function(item) {
            var isCurrent = Number(item.dataset.tocPage) === activeChapter.page;
            item.setAttribute('aria-current', isCurrent ? 'true' : 'false');
            if (isCurrent && scrollIntoView) item.scrollIntoView({block:'nearest'});
        });
    };

    Reader.prototype.go = function(page, restorePosition) {
        if (!this.book || !Number.isInteger(page) || page < 1 || page > this.book.pages
                || (this.book.format !== 'facsimile' && !this.index)) return;
        this.save();
        this.page = page;
        this.render(restorePosition || {});
    };

    Reader.prototype.message = function(text, retry) {
        this.ready = false; this.content.textContent = '';
        var p = document.createElement('p'); p.className = 'bookshelf-reader-message'; p.setAttribute('role','status'); p.textContent = text;
        this.content.appendChild(p);
        if (retry) {
            var button = document.createElement('button'), self = this; button.type = 'button'; button.textContent = '重新载入';
            button.onclick = function() { if (self.index || self.book.format === 'facsimile') self.render({});
                else { var book = self.book; self.book = null; self.show(book); } };
            p.appendChild(button);
        }
    };

    Reader.prototype.pageDescriptor = function(book, pageNumber) {
        var page = book.format === 'comic' && this.index ? this.index.pages[pageNumber - 1] : null;
        var url = page ? 'assets/bookshelf/' + book.id + '/' + page.file : R.pageUrl(book.id, pageNumber);
        return {
            key: book.id + ':' + pageNumber,
            url: url,
            page: page,
            width: page ? page.width : 281,
            height: page ? page.height : 421
        };
    };

    Reader.prototype.prefetchAdjacent = function(book, pageNumber) {
        if (!book || book.format === 'novel') return;
        var offsets = [1, 2, -1];
        var items = [];
        for (var i = 0; i < offsets.length; i++) {
            var n = pageNumber + offsets[i];
            if (n >= 1 && n <= book.pages) items.push(this.pageDescriptor(book, n));
        }
        this.media.prefetchMany(items);
    };

    Reader.prototype.updateEdgeHintCopy = function() {
        var hint = this.content.querySelector('[data-reader="bot-edge-text"]');
        if (!hint || !this.book) return;
        if (this.page >= this.book.pages) hint.textContent = '已是全书末尾';
        else if (this.wheelTurn) hint.textContent = this.book.format === 'novel' ? '继续向下滚轮进入下一章' : '继续向下滚轮翻至下一页';
        else hint.textContent = '点击右侧按钮继续阅读';
    };

    Reader.prototype.disconnectStripObserver = function() {
        if (this.stripObserver) { this.stripObserver.disconnect(); this.stripObserver = null; }
        this.stripMounted.clear();
        this.stripRange = null;
    };

    Reader.prototype.render = function(position) {
        this.resetEdgePull();
        this.disconnectStripObserver();
        this.media.stop();
        var self = this, book = this.book, pageNumber = this.page, g = ++this.generation;
        this.updateProgressIndicators();
        this.message('正在载入…');
        this.applySettings();

        if (book.format === 'novel') {
            this.renderNovel(book, pageNumber, position);
            return;
        }
        if (this.comicMode === 'strip') {
            this.renderComicStrip(book, pageNumber, g);
            return;
        }
        var desc = this.pageDescriptor(book, pageNumber);
        this.media.load(desc.key, desc.url, desc.page).then(function(node) {
            if (g !== self.generation || self.book !== book) return;
            node.id = 'bookshelf-page';
            node.className = 'bookshelf-page-media';
            node.title = '双击切换整页与适合宽度；滚轮或左右方向键翻页';
            node.setAttribute('role', 'img');
            node.setAttribute('aria-label', book.title + '，第 ' + pageNumber + ' 页');
            if (node.tagName === 'IMG') node.alt = book.title + '，第 ' + pageNumber + ' 页';
            node.dataset.width = desc.width;
            node.dataset.height = desc.height;
            self.content.replaceChildren(node);
            self.applySettings();
            self.ready = true;
            self.restore(position);
            self.updateProgressIndicators();
            self.save();
            self.prefetchAdjacent(book, pageNumber);
        }).catch(function(error) {
            if (g === self.generation && error.message !== 'cancelled') self.message('这一页未能显示，请重试。', true);
        });
    };

    Reader.prototype.renderNovel = function(book, pageNumber, position) {
        var self = this;
        var chapter = this.index.chapters[pageNumber - 1];
        var article = document.createElement('article');
        article.className = 'bookshelf-prose';

        var title = document.createElement('h2');
        title.textContent = chapter.title;
        article.appendChild(title);

        var charCount = chapter.paragraphs.reduce(function(sum, p) { return sum + p.length; }, 0);
        var credit = document.createElement('p');
        credit.className = 'bookshelf-author';
        credit.textContent = this.index.author + ' · 本章约 ' + charCount.toLocaleString('en-US') + ' 字';
        article.appendChild(credit);

        chapter.paragraphs.forEach(function(text, i) {
            var p = document.createElement('p');
            p.textContent = text;
            p.dataset.paragraph = i;
            article.appendChild(p);
        });

        var source = document.createElement('p');
        source.className = 'bookshelf-source';
        source.textContent = '原文收录：AndyLaw 的闪客快打官网 · 保留作者原文';
        article.appendChild(source);

        // Inline chapter navigation & overscroll gauge footer
        var nav = document.createElement('div');
        nav.className = 'bs-chapter-nav';
        var prevCh = pageNumber > 1 ? this.index.chapters[pageNumber - 2] : null;
        var nextCh = pageNumber < book.pages ? this.index.chapters[pageNumber] : null;

        var prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'bs-chapter-nav-btn is-prev';
        prevBtn.disabled = !prevCh;
        prevBtn.textContent = prevCh ? '‹ 上一章 · ' + prevCh.title : '已是第一章';
        prevBtn.onclick = function() { if (prevCh) self.go(pageNumber - 1); };

        var edgeBox = document.createElement('div');
        edgeBox.className = 'bs-bot-edge-hint';
        var edgeText = document.createElement('span');
        edgeText.dataset.reader = 'bot-edge-text';
        var edgeMeter = document.createElement('span');
        edgeMeter.className = 'bs-edge-meter';
        var edgeFill = document.createElement('i');
        edgeFill.dataset.reader = 'bot-edge-fill';
        edgeMeter.appendChild(edgeFill);
        edgeBox.append(edgeText, edgeMeter);

        var nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'bs-chapter-nav-btn is-next';
        nextBtn.disabled = !nextCh;
        nextBtn.textContent = nextCh ? '下一章 · ' + nextCh.title + ' ›' : '已至终章';
        nextBtn.onclick = function() { if (nextCh) self.go(pageNumber + 1); };

        nav.append(prevBtn, edgeBox, nextBtn);
        article.appendChild(nav);

        this.content.replaceChildren(article);
        this.updateEdgeHintCopy();
        this.ready = true;
        this.restore(position);
        this.updateProgressIndicators();
        this.save();
    };

    Reader.prototype.renderComicStrip = function(book, pageNumber, g) {
        var self = this;
        var start = book.pages <= STRIP_WINDOW_SIZE ? 1 : Math.max(1, pageNumber - 5);
        var end = Math.min(book.pages, start + STRIP_WINDOW_SIZE - 1);
        start = Math.max(1, end - STRIP_WINDOW_SIZE + 1);
        this.stripRange = {start: start, end: end};

        var strip = document.createElement('div');
        strip.className = 'bs-comic-strip';

        if (start > 1) {
            var prevSlice = document.createElement('button');
            prevSlice.type = 'button';
            prevSlice.className = 'bs-strip-boundary-btn';
            prevSlice.textContent = '‹ 加载上一组（第 ' + Math.max(1, start - STRIP_WINDOW_SIZE) + '–' + (start - 1) + ' 页）';
            prevSlice.onclick = function() { self.go(start - 1); };
            strip.appendChild(prevSlice);
        }

        var targetSlot = null;
        for (var p = start; p <= end; p++) {
            var desc = this.pageDescriptor(book, p);
            var slot = document.createElement('figure');
            slot.className = 'bs-strip-slot';
            slot.dataset.stripPage = String(p);
            slot.style.aspectRatio = desc.width + ' / ' + desc.height;
            var label = document.createElement('span');
            label.className = 'bs-strip-placeholder-label';
            label.textContent = 'P.' + p;
            slot.appendChild(label);
            if (p === pageNumber) targetSlot = slot;
            strip.appendChild(slot);
        }

        if (end < book.pages) {
            var nextSlice = document.createElement('button');
            nextSlice.type = 'button';
            nextSlice.className = 'bs-strip-boundary-btn';
            nextSlice.textContent = '加载下一组（第 ' + (end + 1) + '–' + Math.min(book.pages, end + STRIP_WINDOW_SIZE) + ' 页） ›';
            nextSlice.onclick = function() { self.go(end + 1); };
            strip.appendChild(nextSlice);
        }

        this.content.replaceChildren(strip);
        this.applySettings();
        this.ready = true;

        this.stripObserver = new IntersectionObserver(function(entries) {
            entries.forEach(function(entry) {
                if (!entry.isIntersecting) return;
                var slot = entry.target;
                var pNum = Number(slot.dataset.stripPage);
                if (slot.classList.contains('is-loaded') || slot.classList.contains('is-loading')) return;
                slot.classList.add('is-loading');
                var d = self.pageDescriptor(book, pNum);
                self.media.loadQueued(d.key, d.url, d.page, function(decoded) {
                    if (g !== self.generation || !slot.isConnected) return;
                    var visual;
                    if (decoded.tagName === 'CANVAS') {
                        visual = document.createElement('canvas');
                        visual.width = decoded.width; visual.height = decoded.height;
                        visual.getContext('2d').drawImage(decoded, 0, 0);
                    } else {
                        visual = document.createElement('img');
                        visual.src = decoded.src;
                        visual.decoding = 'async';
                        visual.draggable = false;
                        visual.alt = book.title + '，第 ' + pNum + ' 页';
                    }
                    visual.className = 'bookshelf-page-media bs-strip-media';
                    if (pNum === self.page) visual.id = 'bookshelf-page';
                    slot.classList.remove('is-loading');
                    slot.classList.add('is-loaded');
                    slot.replaceChildren(visual);
                    self.stripMounted.set(pNum, slot);
                }, function() {
                    if (g !== self.generation || !slot.isConnected) return;
                    slot.classList.remove('is-loading');
                    var err = document.createElement('span');
                    err.className = 'bs-strip-placeholder-label';
                    err.textContent = '第 ' + pNum + ' 页载入失败';
                    slot.replaceChildren(err);
                });
            });
        }, {root: this.viewport, rootMargin: '420px 0px'});

        strip.querySelectorAll('.bs-strip-slot').forEach(function(slot) {
            self.stripObserver.observe(slot);
        });

        this.restoring = true;
        this.viewport.scrollLeft = 0;
        this.viewport.scrollTop = targetSlot ? Math.max(0, targetSlot.offsetTop - 10) : 0;
        this.restoring = false;
        this.updateProgressIndicators();
        this.save();
    };

    Reader.prototype.retire = function() {
        this.generation++; this.ready = false;
        this.resetEdgePull();
        this.disconnectStripObserver();
        this.media.stop();
        if (this.pending) this.pending.abort(); this.pending = null;
        if (this.scrollFrame != null) cancelAnimationFrame(this.scrollFrame); this.scrollFrame = null;
    };
    Reader.prototype.hide = function() { this.save(); this.retire(); this.closeToc(false); this.book = null; this.setFocus(false); };
    Reader.prototype.destroy = function() {
        this.hide();
        this.resize.disconnect();
        this.media.destroy();
        this.viewport.removeEventListener('wheel', this.onWheel);
        this.host.removeEventListener('keydown', this.keydown);
        this.toolbar.removeEventListener('keydown', this.keydown);
        this.toolbar.textContent = '';
        document.removeEventListener('pointerdown', this.dismissSettings);
        this.host.textContent = '';
        this.host = null;
    };
    root.BookshelfReader = Reader;
})(window);
