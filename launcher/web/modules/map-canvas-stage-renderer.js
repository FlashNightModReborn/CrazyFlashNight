var MapCanvasStageRenderer = (function() {
    'use strict';

    // ================================================================
    // 地图舞台 Canvas 渲染器 · 三画布 + 动画循环
    //
    //   bg canvas (静态层) : backdrop / 占用地层纹理 / 网格 / filter 覆膜 /
    //                        异常层 / 场景图 / NPC 头像。仅在状态变更或补间
    //                        进行时重绘，稳态下不动 — 还原旧 DOM GPU 合成成本。
    //   ring canvas (z5) : 交付头像四角框。
    //   fg canvas (z6) : 反馈标记、提示、未开放提示。
    //
    // 层序: bg(z2) < hotspot 命中层(z3) / 标签层(z5) < fg(z6)，
    // 还原旧 feedback-layer z6 高于 hotspot-label-layer z5 的关系。
    //
    // 动画: RAF 循环只在存在动画元素（标记/任务环/提示/异常层/补间/过渡）
    // 时运行；面板隐藏（画布尺寸为 0）时自动停。
    // ================================================================

    // 跨页仅复用场景烘焙结果。约 12M 像素，尺寸变化也不能无限累积。
    var BAKED_PIXEL_BUDGET = 12 * 1024 * 1024;
    var SHARPEN_AMOUNT = 0.45;
    var SHARPEN_WORKER_URL = 'modules/workers/sharpen-worker.js';
    var TWO_PI = Math.PI * 2;
    var TWEEN_TAU = 0.052;          // 指数平滑时间常数 → ~0.14s 收敛 (旧 CSS transition 0.14s)
    var TWEEN_EPS = 0.005;
    var RETUNE_MS = 180;            // 频段重调过渡 (旧 @keyframes mapStageRetune)
    var PAGE_ENTER_MS = 220;        // 切页 filter-overlay 淡入 (旧 transition opacity 0.22s)
    var IDLE_FPS = 30;              // 仅环境动画(无交互)时的限帧目标 — 砍 idle 常驻成本
    var DYNAMIC_DPR_MAX = 1.5;      // ring/fg sparse layers do not need full backdrop DPR
    var DYNAMIC_DPR_MAX_LOW = 1.25;
    var DYNAMIC_CLEAR_PAD = 8;      // CSS px guard band for dirty-rect dynamic clears
    var TASK_PULSE_MS = 1450;       // 沿用交付框原来的周期
    var TASK_WAVE_TRAVEL = 22;      // 页面坐标，随地图镜头一起缩放
    var TASK_RING_GAP = 2;          // 红色角框贴近头像，给相邻楼层的人物留出空间

    function Renderer(bgCanvas, options) {
        options = options || {};
        this.canvas = bgCanvas || null;
        this.ctx = this.canvas && this.canvas.getContext ? this.canvas.getContext('2d') : null;
        this.fgCanvas = options.fgCanvas || null;
        this.fgCtx = this.fgCanvas && this.fgCanvas.getContext ? this.fgCanvas.getContext('2d') : null;
        // 交付框专用层 (z=5)，位于头像与反馈层之间
        this.ringCanvas = options.ringCanvas || null;
        this.ringCtx = this.ringCanvas && this.ringCanvas.getContext ? this.ringCanvas.getContext('2d') : null;
        this.resolveAssetUrl = options.resolveAssetUrl ? options.resolveAssetUrl : identity;
        this.state = null;
        this.raf = 0;
        // host 驱动关闭后置 true: ensureLoop 不再排程, 避免隐藏画布上 RAF 泄漏。
        this.stopped = false;
        this.imageCache = {};
        this.sharpenCache = {};
        this.sharpenWorker = null;
        this.sharpenWorkerInitFailed = false;
        this.sharpenPending = {};
        this.sharpenKeySeq = 0;
        this.drawCount = 0;
        this.dynamicDrawCount = 0;
        this.frameCount = 0;        // RAF 回调累计数 — QA 探测循环是否已停 (map-ui25)
        this.pendingAssets = 0;
        this.missingAssets = [];
        this.lastDynamicAvatarUrl = '';
        this.lastDrawSummary = null;
        this.lastRevision = 0;
        // 动画 / 补间状态
        this.tweens = {};
        this.bakedCache = {};
        this.bakedPixels = 0;
        this.bakedLru = [];
        this.atlas = null;
        this.previousAtlas = null;
        this.idleTimer = 0;
        this.idleRequest = 0;
        this.preparedHits = 0;
        this.preparedFailures = 0;
        this.pendingRetuneEnd = false;
        this._backdropCanvas = null; // backdrop 整层缓存 (按 页+filter+尺寸 复用)
        this._backdropKey = null;
        this._staticRenderKey = '';
        this._dynamicRenderKey = '';
        this._lastRingClearRect = null;
        this._lastFgClearRect = null;
        this._lastDynamicSummary = null;
        this.dynamicDirty = true;
        this._lastDrawTime = 0;     // idle 限帧用
        this.staticDirty = true;
        this.staticAnimating = false;
        this.retuneStart = 0;
        this.pageEnterStart = 0;
        this.lastFrameTime = 0;
        this.dt = 0;
        // prefers-reduced-motion: 命中时冻结所有循环动画 / 补间 / 过渡 (还原旧 CSS @media 降级)
        this._reduce = false;
        this.reduceMotionMql = (typeof window !== 'undefined' && window.matchMedia)
            ? window.matchMedia('(prefers-reduced-motion: reduce)')
            : null;
        bindReduceMotion(this);
    }

    function bindReduceMotion(self) {
        var mql = self.reduceMotionMql;
        if (!mql || !mql.addEventListener) return;
        if (self._reduceMotionHandler) return; // 避免重复绑定
        self._reduceMotionHandler = function() {
            self.staticDirty = true;
            self.ensureLoop();
        };
        mql.addEventListener('change', self._reduceMotionHandler);
    }

    Renderer.prototype.isAvailable = function() {
        return !!(this.canvas && this.ctx && this.fgCanvas && this.fgCtx && this.ringCanvas && this.ringCtx);
    };

    Renderer.prototype.setState = function(state) {
        var prev = this.state;
        var t = nowMs();
        var nextStaticKey = state && state.page ? buildStaticRenderKey(state) : '';
        var nextDynamicKey = state && state.page ? buildDynamicRenderKey(state) : '';
        state = state || null;
        // setState = 面板重新活跃的合法信号 — 解除 stop() 的封停。
        var wasStopped = this.stopped;
        this.stopped = false;
        if (wasStopped) {
            this.staticDirty = true;
            this.dynamicDirty = true;
            bindReduceMotion(this);
        }
        if (state && state.page) {
            if (!prev || !prev.page || prev.page.id !== state.page.id) {
                // 切页: 清补间避免跨页焦点残留, 起 filter-overlay 淡入
                this.pageEnterStart = t;
                this.retuneStart = 0;
                this.tweens = {};
                this.pendingRetuneEnd = false;
            } else if ((prev.activeFilterId || '') !== (state.activeFilterId || '') && (prev.activeFilterId || '')) {
                // 同页真正切 filter → 频段重调瞬态
                this.retuneStart = t;
            }
        }
        this.state = state;
        if (nextDynamicKey !== this._dynamicRenderKey) {
            this.dynamicDirty = true;
            this._dynamicRenderKey = nextDynamicKey;
        }
        if (nextStaticKey !== this._staticRenderKey) {
            this.staticDirty = true;
            this._staticRenderKey = nextStaticKey;
            // 不等首次 RAF 才派发读图。相机尺寸由同步布局给定，低特效仍直接读原图。
            if (state && state.page && state.page.backdropTheme === 'base' && !state.lowEffects &&
                    typeof MapPanelData !== 'undefined' && MapPanelData.getPreparedAtlas) {
                var dpr = Math.max(1, Math.min(3, getDpr() * (Number(state.rasterScale) || 1)));
                var scale = Math.min(3, dpr * state.stageScale * state.contentFitScale);
                var filter = sceneFilter('base', state.activeViewMode === 'hierarchy', !!state.focusHotspotId);
                var sheet = MapPanelData.getPreparedAtlas(scale, filter);
                if (sheet) this.loadAtlas(sheet, true);
            }
        }
        this.ensureLoop();
    };

    Renderer.prototype.requestDraw = function() {
        // 图片异步就绪回调: 静态层需重绘
        this.staticDirty = true;
        this.ensureLoop();
    };

    Renderer.prototype.ensureLoop = function() {
        var self = this;
        if (this.stopped || !this.isAvailable() || this.raf) return;
        this.raf = requestFrame(function(ts) {
            self.raf = 0;
            self.frame(ts);
        });
    };

    // host 驱动关闭 / 面板隐藏: 立刻停 RAF 循环。必须显式调用 —
    // 隐藏画布 clientWidth 为 0, 但渲染器仍持上次 stage 尺寸快照, 循环不会自停。
    // stopped 标志同时挡住延迟的图片 onload / reduced-motion 回调重启循环。
    Renderer.prototype.stop = function() {
        if (this.raf && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this.raf);
        }
        this.raf = 0;
        this.stopped = true;
        if (this.idleTimer) clearTimeout(this.idleTimer);
        if (this.idleRequest) window.cancelIdleCallback(this.idleRequest);
        this.idleTimer = this.idleRequest = 0;
        this.lastFrameTime = 0;
        this._lastDrawTime = 0;
        if (this.reduceMotionMql && this._reduceMotionHandler) {
            this.reduceMotionMql.removeEventListener('change', this._reduceMotionHandler);
            this._reduceMotionHandler = null;
        }
    };

    Renderer.prototype.frame = function(timestamp) {
        var t = (typeof timestamp === 'number' && timestamp > 0) ? timestamp : nowMs();
        this.frameCount += 1;
        // idle 限帧 — 仅环境动画(marker/任务环/异常脉冲)在动、无交互时降到 ~IDLE_FPS;
        // 交互(hover 补间 / retune / 入场 / 状态变更)期间满帧, 不影响跟手。
        var interaction = this.retuneActive(t) || this.factionEntering(t)
            || this.staticAnimating || this.staticDirty;
        if (!interaction && this._lastDrawTime
            && (t - this._lastDrawTime) < (1000 / IDLE_FPS - 1)) {
            this.ensureLoop();
            return;
        }
        this._lastDrawTime = t;
        // 循环首帧用 1/60 估算 dt, 让补间从首帧就推进 (而非 snap)
        var dt = this.lastFrameTime ? (t - this.lastFrameTime) / 1000 : (1 / 60);
        if (dt < 0) dt = 0;
        if (dt > 0.1) dt = 0.1;          // 切后台/卡顿后避免补间瞬跳
        this.dt = dt;
        this.lastFrameTime = t;
        var rendered = this.composite(t);
        if (rendered && this.needsAnimation(t)) {
            this.ensureLoop();
        } else {
            this.lastFrameTime = 0;       // 循环停 → 下次启动重新计时
        }
    };

    Renderer.prototype.composite = function(t) {
        if (!this.isAvailable() || !this.state || !this.state.page) return false;
        var m = this.syncCanvasSize();
        if (!m) return false;             // 画布尺寸 0 (面板隐藏) → 循环自然停
        this._reduce = !!(this.reduceMotionMql && this.reduceMotionMql.matches);
        // 重调的最后一个动画帧通常早于 180ms。跨过结束点时必须补一次无偏斜的底图。
        var finishRetune = this.pendingRetuneEnd;
        this.pendingRetuneEnd = this.retuneActive(t);
        var staticNeeded = finishRetune || this.staticDirty
            || this.staticAnimating
            || this.retuneActive(t)
            || this.factionEntering(t)
            || (this.state.anomalyActive && !m.lowEffects && !this._reduce);
        if (staticNeeded) {
            this.renderStatic(t, m);
            this.staticDirty = false;
            if (!this.pendingAssets && !m.lowEffects && this.state.activeFilterId === 'all' &&
                    this.state.page.id === 'base' && this.atlas && this.atlas.status === 'ready') {
                this.scheduleAdjacentViews(Math.min(3, m.dpr * m.contentScale));
            }
        }
        this.renderDynamic(t, m);
        this.updateDrawSummary(this.state, m);
        return true;
    };

    Renderer.prototype.syncCanvasSize = function() {
        var state = this.state;
        var page = state.page;
        var dpr = Math.max(1, Math.min(3, getDpr() * (Number(state.rasterScale) || 1)));
        var dynamicDpr = getDynamicDpr(dpr, !!state.lowEffects);
        // 只认画布自身布局尺寸: 面板隐藏时 clientWidth 为 0 → 返回 null → 循环停。
        // 不回退 state.stageWidth (上次 setState 的快照) — 该值在面板隐藏后仍为非 0,
        // 会让隐藏画布的 RAF 循环一直转 (host 驱动关闭后的循环泄漏根因)。
        var cssW = Math.max(0, Math.round(this.canvas.clientWidth || 0));
        var cssH = Math.max(0, Math.round(this.canvas.clientHeight || 0));
        if (cssW <= 0 || cssH <= 0) return null;
        var backW = Math.max(1, Math.round(cssW * dpr));
        var backH = Math.max(1, Math.round(cssH * dpr));
        var dynW = Math.max(1, Math.round(cssW * dynamicDpr));
        var dynH = Math.max(1, Math.round(cssH * dynamicDpr));
        if (this.canvas.width !== backW) {
            this.canvas.width = backW;
            this.staticDirty = true;
        }
        if (this.canvas.height !== backH) {
            this.canvas.height = backH;
            this.staticDirty = true;
        }
        if (this.fgCanvas.width !== dynW) {
            this.fgCanvas.width = dynW;
            this.dynamicDirty = true;
        }
        if (this.fgCanvas.height !== dynH) {
            this.fgCanvas.height = dynH;
            this.dynamicDirty = true;
        }
        if (this.ringCanvas.width !== dynW) {
            this.ringCanvas.width = dynW;
            this.dynamicDirty = true;
        }
        if (this.ringCanvas.height !== dynH) {
            this.ringCanvas.height = dynH;
            this.dynamicDirty = true;
        }
        var stageScale = state.stageScale || (cssW / (page.width || 1)) || 1;
        var contentFitScale = state.contentFitScale || 1;
        return {
            dpr: dpr,
            dynamicDpr: dynamicDpr,
            cssW: cssW,
            cssH: cssH,
            stageScale: stageScale,
            contentScale: stageScale * contentFitScale,
            offsetX: state.contentFitOffsetX || 0,
            offsetY: state.contentFitOffsetY || 0,
            lowEffects: !!state.lowEffects
        };
    };

    Renderer.prototype.renderStatic = function(t, m) {
        var ctx = this.ctx;
        var state = this.state;
        var page = state.page;

        ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);
        ctx.clearRect(0, 0, m.cssW, m.cssH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = m.lowEffects ? 'medium' : 'high';

        this.pendingAssets = 0;
        this.missingAssets = [];
        this.lastDynamicAvatarUrl = '';
        this.staticAnimating = false;

        // backdrop + 底图 — 稳态走整层缓存; retune/入场时实时画。
        // 异常层已从 backdrop 拆出 (见下) — anomaly 活跃不再让 backdrop 缓存失效。
        var backdropLive = this.retuneActive(t) || this.factionEntering(t);
        var backdropCanvas = backdropLive ? null : this.getBackdropCanvas(m);
        if (backdropCanvas) {
            ctx.drawImage(backdropCanvas, 0, 0, m.cssW, m.cssH);
        } else {
            // 实时路径: retune skew/亮度 / 入场淡入 在动, 无法缓存
            ctx.save();
            this.applyRetune(ctx, t, m);
            ctx.scale(m.stageScale, m.stageScale);
            drawBackdrop(ctx, page, state.activeFilterId || '', m.lowEffects,
                this.overlayAlpha(t));
            ctx.restore();
            if (state.backgroundImageUrl) {
                ctx.save();
                ctx.scale(m.stageScale, m.stageScale);
                this.drawBackgroundImage(ctx, state.backgroundImageUrl, page);
                ctx.restore();
            }
        }

        // 禁区异常层 — 动画层, 实时画在 (已缓存的) backdrop 之上 / 场景之下。
        // 从 drawBackdrop 拆出后, anomaly 页的 backdrop 重回整层缓存 (省掉每帧
        // 渐变/网格/纹理重栅格)。retune 期跟随 backdrop 一起 skew;
        // reduced-motion 下 t=0 冻结首帧但仍显示 (还原旧 display 行为)。
        if (state.anomalyActive && !m.lowEffects) {
            ctx.save();
            this.applyRetune(ctx, t, m);
            ctx.scale(m.stageScale, m.stageScale);
            drawAnomaly(ctx, page.width || 1031, page.height || 608, this._reduce ? 0 : t);
            ctx.restore();
        }

        // 场景 (content-fit 空间). Phase 2 起头像由 .map-avatar DOM 层接管,
        // drawAvatars 调用删除; 函数体保留作 Phase 3 死代码 (待清死代码 commit 删除).
        ctx.save();
        ctx.translate(m.offsetX, m.offsetY);
        ctx.scale(m.contentScale, m.contentScale);
        drawScenes(this, ctx, state, m);
        ctx.restore();

        ctx.filter = 'none';
        this.drawCount += 1;
        this.lastRevision = state.revision || 0;
        this.updateDrawSummary(state, m);
    };

    // backdrop 整层 (底纹/网格/纹理/派系覆膜/底图) 缓存进离屏画布。
    // 这一层在 页/filter/尺寸 不变时完全静止 — hover 补间触发的 renderStatic
    // 不必每帧重画它, 直接 drawImage 缓存即可。
    Renderer.prototype.getBackdropCanvas = function(m) {
        var state = this.state;
        var key = state.page.id + '|' + (state.activeFilterId || '') + '|'
            + m.cssW + 'x' + m.cssH + '|' + m.dpr + '|' + (m.lowEffects ? 'L' : 'N')
            + '|' + (state.backgroundImageUrl || '');
        if (this._backdropCanvas && this._backdropKey === key) return this._backdropCanvas;
        if (typeof document === 'undefined' || !document.createElement) return null;
        var cv = this._backdropCanvas || document.createElement('canvas');
        cv.width = Math.max(1, Math.round(m.cssW * m.dpr));
        cv.height = Math.max(1, Math.round(m.cssH * m.dpr));
        var c = cv.getContext('2d');
        if (!c) return null;
        c.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = m.lowEffects ? 'medium' : 'high';
        var pendBefore = this.pendingAssets;
        this.renderBackdropLayer(c, m);
        this._backdropCanvas = cv;
        // 底图未就绪 → 本次缓存不完整, 不定型 key, 下帧重建; 就绪后才定型复用
        this._backdropKey = (this.pendingAssets > pendBefore) ? null : key;
        return cv;
    };

    Renderer.prototype.renderBackdropLayer = function(targetCtx, m) {
        var state = this.state;
        var page = state.page;
        targetCtx.save();
        targetCtx.scale(m.stageScale, m.stageScale);
        drawBackdrop(targetCtx, page, state.activeFilterId || '', m.lowEffects, 1);
        targetCtx.restore();
        if (state.backgroundImageUrl) {
            targetCtx.save();
            targetCtx.scale(m.stageScale, m.stageScale);
            this.drawBackgroundImage(targetCtx, state.backgroundImageUrl, page);
            targetCtx.restore();
        }
    };

    Renderer.prototype.renderDynamic = function(t, m) {
        var state = this.state;
        var animT = this._reduce ? 0 : t;   // reduced-motion: 冻结循环动画相位
        var ringCtx = this.ringCtx;
        var ctx = this.fgCtx;
        var pulse = (this._reduce || m.lowEffects) ? 0 : phase(t, TASK_PULSE_MS);
        var ringRect = getTaskRingCssBounds(state, m, pulse);
        var fgRect = getFeedbackCssBounds(state, m);
        var ringClear = prepareDynamicClear(this, ringCtx, m, ringRect, this._lastRingClearRect);
        var fgClear = prepareDynamicClear(this, ctx, m, fgRect, this._lastFgClearRect);

        // 交付框层 (ring canvas, z=5)，只绘制四角，不覆盖人物面部
        ringCtx.setTransform(m.dynamicDpr, 0, 0, m.dynamicDpr, 0, 0);
        clearDynamicRect(ringCtx, ringClear);
        ringCtx.imageSmoothingEnabled = true;
        ringCtx.save();
        ringCtx.translate(m.offsetX, m.offsetY);
        ringCtx.scale(m.contentScale, m.contentScale);
        drawTaskRings(ringCtx, state, pulse);
        ringCtx.restore();

        // 反馈层 (fg canvas, z=6): 标记/提示/未开放提示仍在标签之上 (还原旧 feedback-layer 层序)
        ctx.setTransform(m.dynamicDpr, 0, 0, m.dynamicDpr, 0, 0);
        clearDynamicRect(ctx, fgClear);
        ctx.imageSmoothingEnabled = true;
        ctx.save();
        ctx.translate(m.offsetX, m.offsetY);
        ctx.scale(m.contentScale, m.contentScale);
        drawMarkers(ctx, state, m.lowEffects, animT);
        drawTips(ctx, state, animT);
        drawHints(ctx, state, animT);
        ctx.restore();

        this._lastRingClearRect = ringRect ? cloneCssRect(ringRect) : null;
        this._lastFgClearRect = fgRect ? cloneCssRect(fgRect) : null;
        this.dynamicDirty = false;
        this.dynamicDrawCount += 1;
        this._lastDynamicSummary = {
            dynamicDpr: m.dynamicDpr,
            ringClearMode: ringClear.mode,
            fgClearMode: fgClear.mode,
            ringClearArea: Math.round((ringClear.rect ? ringClear.rect.w * ringClear.rect.h : 0)),
            fgClearArea: Math.round((fgClear.rect ? fgClear.rect.w * fgClear.rect.h : 0))
        };
    };

    function prepareDynamicClear(renderer, ctx, m, currentRect, previousRect) {
        var force = !!renderer.dynamicDirty;
        var rect = null;
        var mode = 'none';
        if (!ctx) return { mode: mode, rect: null };
        if (force) {
            return {
                mode: 'full',
                rect: { x: 0, y: 0, w: m.cssW, h: m.cssH }
            };
        }
        rect = unionCssRects(previousRect, currentRect);
        if (rect) {
            rect = expandCssRect(rect, DYNAMIC_CLEAR_PAD, m.cssW, m.cssH);
            mode = 'dirty';
        }
        return { mode: mode, rect: rect };
    }

    function clearDynamicRect(ctx, clear) {
        if (!clear || !clear.rect) return;
        ctx.clearRect(clear.rect.x, clear.rect.y, clear.rect.w, clear.rect.h);
    }

    function getTaskRingCssBounds(state, m, pulse) {
        var rings = state.taskRings || [];
        var rects = [];
        var i;
        var ring;
        var p;
        var r;
        for (i = 0; i < rings.length; i += 1) {
            ring = rings[i];
            p = ring && ring.point;
            if (!p) continue;
            // 与绘制共用外缘。prepareDynamicClear 合并前后两帧，跨周期和切层不留残影。
            r = deliveryWaveRadius(ring, pulse) + 3;
            rects.push(pageCircleToCssRect(p, r, m));
        }
        return unionCssRectsList(rects);
    }

    function getFeedbackCssBounds(state, m) {
        var rects = [];
        var markers = state.feedbackMarkers || [];
        var tips = state.feedbackTips || [];
        var hints = state.flashHints || [];
        var i;
        var item;
        var p;
        for (i = 0; i < markers.length; i += 1) {
            item = markers[i];
            p = item && item.point;
            if (!p) continue;
            rects.push(pageCircleToCssRect(p, item.kind === 'currentLocation' && !state.lowEffects ? 36 : 16, m));
        }
        for (i = 0; i < tips.length; i += 1) {
            item = tips[i];
            p = item && item.point;
            if (!p) continue;
            rects.push(pageLabelToCssRect(p, item.label || '', 22, 34, m));
        }
        for (i = 0; i < hints.length; i += 1) {
            item = hints[i];
            p = item && item.point;
            if (!p) continue;
            rects.push(pageLabelToCssRect(p, item.label || '', 22, 34, m));
        }
        return unionCssRectsList(rects);
    }

    function pageCircleToCssRect(point, radius, m) {
        var x = m.offsetX + (point.x - radius) * m.contentScale;
        var y = m.offsetY + (point.y - radius) * m.contentScale;
        var d = radius * 2 * m.contentScale;
        return { x: x, y: y, w: d, h: d };
    }

    function pageLabelToCssRect(point, label, minHalfWidth, height, m) {
        var textHalf = Math.max(minHalfWidth, String(label || '').length * 3.6 + 12);
        var x = m.offsetX + (point.x - textHalf) * m.contentScale;
        var y = m.offsetY + (point.y - height) * m.contentScale;
        return { x: x, y: y, w: textHalf * 2 * m.contentScale, h: (height + 12) * m.contentScale };
    }

    function unionCssRectsList(rects) {
        var out = null;
        var i;
        for (i = 0; i < rects.length; i += 1) {
            out = unionCssRects(out, rects[i]);
        }
        return out;
    }

    function unionCssRects(a, b) {
        var x1;
        var y1;
        var x2;
        var y2;
        if (!a) return b ? cloneCssRect(b) : null;
        if (!b) return cloneCssRect(a);
        x1 = Math.min(a.x, b.x);
        y1 = Math.min(a.y, b.y);
        x2 = Math.max(a.x + a.w, b.x + b.w);
        y2 = Math.max(a.y + a.h, b.y + b.h);
        return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }

    function expandCssRect(rect, pad, cssW, cssH) {
        var x1 = clamp(Math.floor(rect.x - pad), 0, cssW);
        var y1 = clamp(Math.floor(rect.y - pad), 0, cssH);
        var x2 = clamp(Math.ceil(rect.x + rect.w + pad), 0, cssW);
        var y2 = clamp(Math.ceil(rect.y + rect.h + pad), 0, cssH);
        if (x2 <= x1 || y2 <= y1) return null;
        return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }

    function cloneCssRect(rect) {
        if (!rect) return null;
        return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
    }

    Renderer.prototype.applyRetune = function(ctx, t, m) {
        if (!this.retuneActive(t)) return;
        var p = clamp((t - this.retuneStart) / RETUNE_MS, 0, 1);
        var skew, bri;
        // 旧 keyframes: 0% skew0/bri1 · 20% skew-2.4/bri1.18 · 55% skew1.2/bri0.88 · 100% skew0/bri1
        if (p < 0.2) {
            skew = lerp(0, -2.4, p / 0.2);
            bri = lerp(1, 1.18, p / 0.2);
        } else if (p < 0.55) {
            skew = lerp(-2.4, 1.2, (p - 0.2) / 0.35);
            bri = lerp(1.18, 0.88, (p - 0.2) / 0.35);
        } else {
            skew = lerp(1.2, 0, (p - 0.55) / 0.45);
            bri = lerp(0.88, 1, (p - 0.55) / 0.45);
        }
        var cx = m.cssW / 2;
        var cy = m.cssH / 2;
        ctx.translate(cx, cy);
        ctx.transform(1, 0, Math.tan(skew * Math.PI / 180), 1, 0, 0);
        ctx.translate(-cx, -cy);
        ctx.filter = 'brightness(' + bri.toFixed(3) + ')';
    };

    Renderer.prototype.drawBackgroundImage = function(ctx, resolvedUrl, page) {
        var rec = this.loadRawImage(resolvedUrl);
        if (!rec || rec.status !== 'ready') return;
        var img = rec.image;
        var iw = img.naturalWidth || img.width;
        var ih = img.naturalHeight || img.height;
        if (!iw || !ih) return;
        var pw = page.width || 1031;
        var ph = page.height || 608;
        var scale = Math.max(pw / iw, ph / ih);
        var dw = iw * scale;
        var dh = ih * scale;
        // filter (contrast/saturate) 预烤进离屏画布, 免每次静态重绘走 ctx.filter 慢路径 (#15)
        var bgFilter = 'contrast(1.03) saturate(1.04)';
        var baked = getBaked(this, img, resolvedUrl + '|bg|' + bgFilter, iw, ih, bgFilter, null);
        ctx.save();
        if (baked) {
            ctx.drawImage(baked.canvas, (pw - dw) / 2, (ph - dh) / 2, dw, dh);
        } else {
            ctx.filter = bgFilter;
            ctx.drawImage(img, (pw - dw) / 2, (ph - dh) / 2, dw, dh);
        }
        ctx.restore();
    };

    Renderer.prototype.retuneActive = function(t) {
        if (this._reduce) return false;
        return this.retuneStart > 0 && (t - this.retuneStart) < RETUNE_MS;
    };

    Renderer.prototype.pageEnterActive = function(t) {
        return this.pageEnterStart > 0 && (t - this.pageEnterStart) < PAGE_ENTER_MS;
    };

    Renderer.prototype.factionEntering = function(t) {
        if (this._reduce) return false;
        return this.pageEnterActive(t)
            && !!(this.state && this.state.page && this.state.page.backdropTheme === 'faction');
    };

    Renderer.prototype.overlayAlpha = function(t) {
        if (this._reduce || !this.pageEnterActive(t)) return 1;
        var p = clamp((t - this.pageEnterStart) / PAGE_ENTER_MS, 0, 1);
        return 1 - (1 - p) * (1 - p);   // easeOut
    };

    Renderer.prototype.needsAnimation = function(t) {
        var s = this.state;
        if (!s) return false;
        if (this._reduce) return false;     // reduced-motion: 单帧静绘后停循环
        if (this.retuneActive(t) || this.factionEntering(t) || this.staticAnimating) return true;
        if (s.anomalyActive && !s.lowEffects) return true;
        if ((s.taskRings || []).length && !s.lowEffects) return true;
        if ((s.flashHints || []).length) return true;
        if ((s.feedbackTips || []).length) return true;
        if ((s.feedbackMarkers || []).length && !s.lowEffects) return true;
        return false;
    };

    // 补间: 指数平滑逼近 target; 首见即 snap (初次渲染无过渡)。
    Renderer.prototype.tween = function(key, target) {
        var tw = this.tweens[key];
        if (!tw || this._reduce) {
            // 首见即 snap; reduced-motion 下永远 snap (无过渡)
            this.tweens[key] = { v: target };
            return target;
        }
        if (this.dt <= 0) return tw.v;
        var k = 1 - Math.exp(-this.dt / TWEEN_TAU);
        tw.v += (target - tw.v) * k;
        if (Math.abs(target - tw.v) > TWEEN_EPS) {
            this.staticAnimating = true;
        } else {
            tw.v = target;
        }
        return tw.v;
    };

    Renderer.prototype.updateDrawSummary = function(state, m) {
        this.lastRevision = state.revision || 0;
        var scenes = state.sceneVisuals || [];
        // Plan C: scenePaintedCount = sceneCount - canvasSkipVisualIds 中实际命中的数 (DOM 已显示的 focus 那张).
        // canvas 全模式都画, 跳过仅为防双绘.
        var scenePaintedCount = scenes.length;
        if (state.canvasSkipVisualIds && state.canvasSkipVisualIds.length) {
            var skipCount = 0;
            for (var si = 0; si < scenes.length; si += 1) {
                if (scenes[si] && scenes[si].id
                    && state.canvasSkipVisualIds.indexOf(scenes[si].id) >= 0) {
                    skipCount += 1;
                }
            }
            scenePaintedCount = scenes.length - skipCount;
        }
        this.lastDrawSummary = {
            pageId: state.page.id,
            filterId: state.activeFilterId || '',
            sceneCount: scenes.length,
            scenePaintedCount: scenePaintedCount,
            sceneSkippedCount: scenes.length - scenePaintedCount,
            // Phase 2: canvas avatar 绘制路径已删, 这三个 count 永远 = 0;
            // 真实 DOM avatar 计数读 state.avatarLayer.{staticVisibleCount,dynamicVisibleCount}
            avatarCount: 0,
            staticAvatarCount: 0,
            dynamicAvatarCount: 0,
            taskRingCount: (state.taskRings || []).length,
            markerCount: (state.feedbackMarkers || []).length,
            tipCount: (state.feedbackTips || []).length,
            flashHintCount: (state.flashHints || []).length,
            anomalyActive: !!state.anomalyActive,
            lowEffects: !!m.lowEffects,
            dynamicDpr: m.dynamicDpr,
            dynamicDrawCount: this.dynamicDrawCount,
            dynamicClear: this._lastDynamicSummary
        };
    };

    Renderer.prototype.getDebugState = function() {
        return {
            renderer: 'canvas',
            canvasReady: this.isAvailable(),
            canvasPendingAssets: this.pendingAssets,
            performance: { atlas: this.atlas && this.atlas.status === 'ready' ? this.atlas.file : '', preparedImages: this.preparedHits, preparedFallbacks: this.preparedFailures,
                bakedPixels: this.bakedPixels, bakedEntries: this.bakedLru.length },
            canvasMissingAssets: this.missingAssets.slice(),
            canvasDrawCount: this.drawCount,
            canvasDynamicDrawCount: this.dynamicDrawCount,
            canvasFrameCount: this.frameCount,
            canvasStopped: this.stopped,
            canvasLastRevision: this.lastRevision,
            canvasLastDynamicAvatarUrl: this.lastDynamicAvatarUrl,
            canvasLastDrawSummary: this.lastDrawSummary
        };
    };

    // ================================================================
    // 图片加载 / 锐化 worker — 行为同重构前, 保持不变
    // ================================================================

    Renderer.prototype.loadImage = function(assetUrl, options) {
        var resolved = this.resolveAssetUrl(assetUrl || '');
        var rawRecord;
        var sharpenRecord;
        if (!resolved) return null;

        // 加工图和原有 Worker 来自同一算法。仅原图摘要、配方与尺寸匹配时使用。
        // 未覆盖的图块（包括创作预览）、低特效与加载失败仍走原始逻辑。
        if (options && options.sharpen && options.rect && typeof MapPanelData !== 'undefined'
                && MapPanelData.getPreparedImage && SHARPEN_AMOUNT === 0.45) {
            var preparedUrl = MapPanelData.getPreparedImage(assetUrl, options.rect);
            if (preparedUrl) {
                var bakedSource = this.loadPreparedImage(resolved, this.resolveAssetUrl(preparedUrl));
                if (bakedSource) return bakedSource;
            }
        }
        rawRecord = this.loadRawImage(resolved);
        if (!(options && options.sharpen)) return rawRecord;

        sharpenRecord = this.loadSharpenedImage(resolved);
        if (sharpenRecord && sharpenRecord.status === 'ready') return sharpenRecord;
        if (sharpenRecord && sharpenRecord.status === 'pending') this.pendingAssets += 1;
        return rawRecord;
    };

    // 只留当前和上一张图集，便于在全景和层级间切换。各图块分别按实际相机尺寸绘制。
    // 标记、遮挡顺序和当前/悬停的 DOM 图块仍由正式投影决定。
    Renderer.prototype.loadAtlas = function(meta, warmup) {
        var rec = this.atlas;
        if ((!rec || rec.hash !== meta.hash) && this.previousAtlas && this.previousAtlas.hash === meta.hash) {
            this.atlas = this.previousAtlas;
            this.previousAtlas = rec;
            rec = this.atlas;
        }
        if (!rec || rec.hash !== meta.hash) {
            this.previousAtlas = rec;
            var self = this;
            var img = new Image();
            rec = this.atlas = { hash: meta.hash, file: meta.file, status: 'pending', image: img };
            function finish(ok) {
                if ((self.atlas !== rec && self.previousAtlas !== rec) || rec.status !== 'pending') return;
                if (ok && img.naturalWidth === meta.width && img.naturalHeight === meta.height) {
                    rec.status = 'ready';
                } else {
                    rec.status = 'error';
                    self.preparedFailures++;
                }
                if (self.atlas === rec || rec.requested) self.requestDraw();
            }
            img.decoding = 'async';
            img.onerror = function() { finish(false); };
            img.onload = function() {
                if (!img.decode) { finish(true); return; }
                img.decode().then(function(){ finish(true); },function(){ finish(false); });
            };
            img.src = this.resolveAssetUrl('generated/map-render/' + meta.file + '?v=' + meta.hash.slice(0,16));
        }
        if (rec.status === 'pending' && !warmup) { rec.requested = true; this.pendingAssets++; }
        return rec;
    };

    // 首屏完毕且玩家仍停在全景时，利用空闲片段准备同倍率的层级图和单房间楼层。
    // 不绘制、不抢首帧、不在关闭后继续发请求。其余大图仍然按需加载。
    Renderer.prototype.scheduleAdjacentViews = function(scale) {
        var self = this, sheet = this.atlas;
        if (sheet.adjacent || this.idleTimer || this.idleRequest || typeof window === 'undefined' ||
                !window.requestIdleCallback || !window.cancelIdleCallback) return;
        this.idleTimer = setTimeout(function() {
            self.idleTimer = 0;
            self.idleRequest = window.requestIdleCallback(function() {
                self.idleRequest = 0;
                var state = self.state;
                if (self.stopped || !state || state.lowEffects || state.page.id !== 'base' ||
                        state.activeFilterId !== 'all' || self.atlas !== sheet || self.pendingAssets) return;
                sheet.adjacent = true;
                var next = MapPanelData.getPreparedAtlas(scale, sceneFilter('base', true, false));
                if (next && !self.previousAtlas && next.hash !== sheet.hash) {
                    self.loadAtlas(next, true);
                    self.previousAtlas = self.atlas;
                    self.atlas = sheet;
                }
                var singles = {}, pixels = 4 * 1024 * 1024;
                (state.page.filters || []).forEach(function(f) {
                    if (f.hotspotIds && f.hotspotIds.length === 1) singles[f.hotspotIds[0]] = true;
                });
                state.sceneVisuals.forEach(function(v) {
                    if (v.hotspotIds.length !== 1 || !singles[v.hotspotIds[0]]) return;
                    var meta = MapDefinitionData.assets[v.assetUrl];
                    var size = meta && meta.width * meta.height;
                    if (!(size > 0 && size <= pixels)) return;
                    var url = MapPanelData.getPreparedImage(v.assetUrl, v.rect);
                    if (!url) return;
                    pixels -= size;
                    self.loadPreparedImage(self.resolveAssetUrl(v.assetUrl), self.resolveAssetUrl(url), true);
                });
            });
        }, 450);
    };

    Renderer.prototype.loadPreparedImage = function(resolved, url, warmup) {
        var record = this.sharpenCache[resolved];
        if (!record) {
            var self = this;
            var img = new Image();
            record = { url: url, status: 'pending', image: img, prepared: true };
            this.sharpenCache[resolved] = record;
            function finish(ok) {
                if (record.status !== 'pending') return;
                if (ok && img.naturalWidth > 0) {
                    record.status = 'ready';
                    self.preparedHits++;
                } else {
                    record.status = 'failed';
                    self.preparedFailures++;
                }
                if (record.requested) self.requestDraw();
            }
            img.decoding = 'async';
            img.onerror = function() { finish(false); };
            img.onload = function() {
                if (!img.decode) { finish(true); return; }
                img.decode().then(function(){ finish(true); }, function(){ finish(false); });
            };
            img.src = url;
        }
        if (!record.prepared || record.status === 'failed') return null;
        if (record.status === 'pending' && !warmup) { record.requested = true; this.pendingAssets++; }
        return record;
    };

    Renderer.prototype.loadRawImage = function(resolved) {
        var cached;
        var img;
        var self = this;
        if (!resolved) return null;

        cached = this.imageCache[resolved];
        if (cached) {
            if (cached.status === 'pending') this.pendingAssets += 1;
            if (cached.status === 'error') this.missingAssets.push(resolved);
            return cached;
        }

        img = new Image();
        cached = {
            url: resolved,
            image: img,
            status: 'pending'
        };
        this.imageCache[resolved] = cached;
        this.pendingAssets += 1;

        img.onload = function() {
            cached.status = 'ready';
            self.requestDraw();
        };
        img.onerror = function() {
            cached.status = 'error';
            self.missingAssets.push(resolved);
            self.requestDraw();
        };
        img.src = resolved;
        if (img.decode) {
            img.decode().then(function() {
                if (cached.status === 'pending') {
                    cached.status = 'ready';
                    self.requestDraw();
                }
            })['catch'](function() {
                if (cached.status === 'pending' && img.complete && img.naturalWidth > 0) {
                    cached.status = 'ready';
                    self.requestDraw();
                }
            });
        }

        return cached;
    };

    Renderer.prototype.loadSharpenedImage = function(resolved) {
        var cached;
        var self = this;
        if (!resolved) return null;

        cached = this.sharpenCache[resolved];
        if (cached && cached.status !== 'failed') return cached;

        cached = {
            url: resolved,
            image: null,
            status: 'pending'
        };
        this.sharpenCache[resolved] = cached;

        this.getSharpenedUrl(resolved).then(function(blobUrl) {
            var img;
            if (!blobUrl) {
                cached.status = 'error';
                self.requestDraw();
                return;
            }
            img = new Image();
            cached.image = img;
            img.onload = function() {
                URL.revokeObjectURL(blobUrl);
                cached.status = 'ready';
                self.requestDraw();
            };
            img.onerror = function() {
                URL.revokeObjectURL(blobUrl);
                cached.status = 'error';
                self.requestDraw();
            };
            img.src = blobUrl;
        });

        return cached;
    };

    Renderer.prototype.getSharpenedUrl = function(assetUrl) {
        var promise;
        var self = this;
        if (!assetUrl) return Promise.resolve(null);

        if (!this.ensureSharpenWorker()) return Promise.resolve(null);

        promise = fetch(assetUrl).then(function(res) {
            if (!res.ok) throw new Error('http ' + res.status);
            return res.blob();
        }).then(function(blob) {
            return createImageBitmap(blob);
        }).then(function(bitmap) {
            return new Promise(function(resolve) {
                var w = self.ensureSharpenWorker();
                var key;
                if (!w) {
                    try { if (bitmap && bitmap.close) bitmap.close(); } catch (err) {}
                    resolve(null);
                    return;
                }
                key = 'sk' + (++self.sharpenKeySeq);
                self.sharpenPending[key] = resolve;
                try {
                    w.postMessage({
                        key: key,
                        bitmap: bitmap,
                        amount: SHARPEN_AMOUNT
                    }, [bitmap]);
                } catch (err2) {
                    delete self.sharpenPending[key];
                    try { if (bitmap && bitmap.close) bitmap.close(); } catch (err3) {}
                    resolve(null);
                }
            });
        })['catch'](function() {
            return null;
        });

        return promise;
    };

    Renderer.prototype.isSharpenSupported = function() {
        return typeof Worker !== 'undefined'
            && typeof OffscreenCanvas !== 'undefined'
            && typeof createImageBitmap === 'function'
            && typeof URL !== 'undefined'
            && typeof URL.createObjectURL === 'function'
            && typeof fetch === 'function'
            && typeof Promise === 'function';
    };

    Renderer.prototype.ensureSharpenWorker = function() {
        var self = this;
        if (this.sharpenWorker || this.sharpenWorkerInitFailed) return this.sharpenWorker;
        if (!this.isSharpenSupported()) {
            this.sharpenWorkerInitFailed = true;
            return null;
        }
        try {
            this.sharpenWorker = new Worker(this.resolveAssetUrl(SHARPEN_WORKER_URL));
            this.sharpenWorker.onmessage = function(e) {
                var msg = e.data || {};
                var resolver = self.sharpenPending[msg.key];
                if (!resolver) return;
                delete self.sharpenPending[msg.key];
                if (msg.error || !msg.blob) {
                    resolver(null);
                    return;
                }
                try {
                    resolver(URL.createObjectURL(msg.blob));
                } catch (err) {
                    resolver(null);
                }
            };
            this.sharpenWorker.onerror = function() {
                self.disableSharpenWorker();
            };
        } catch (err2) {
            this.disableSharpenWorker();
        }
        return this.sharpenWorker;
    };

    Renderer.prototype.disableSharpenWorker = function() {
        var keys;
        var i;
        this.sharpenWorkerInitFailed = true;
        keys = Object.keys(this.sharpenPending || {});
        for (i = 0; i < keys.length; i += 1) {
            try { this.sharpenPending[keys[i]](null); } catch (err) {}
        }
        this.sharpenPending = {};
        this.sharpenWorker = null;
    };

    // ================================================================
    // Backdrop (静态层)
    // ================================================================

    // 禁区异常层 (drawAnomaly) 不在此处画 — 它是动画层, 由 renderStatic 单独实时
    // 绘制在 backdrop 之上 / 场景之下。并进来会让 anomaly 活跃时整层 backdrop
    // (渐变 / 网格 / 纹理) 每帧重栅格, getBackdropCanvas 缓存失效。
    function drawBackdrop(ctx, page, activeFilterId, lowEffects, overlayAlpha) {
        var w = page.width || 1031;
        var h = page.height || 608;
        var theme = page.backdropTheme || 'default';

        fillThemeBase(ctx, theme, w, h);
        drawThemeTextures(ctx, theme, w, h);          // 占用地层纹理 (C)
        drawGrid(ctx, theme, w, h, lowEffects);       // 网格 (#3/#16)
        if (theme === 'faction') {
            drawFactionFilter(ctx, activeFilterId, w, h, lowEffects ? 0.42 : overlayAlpha);
        } else {
            drawThemeWash(ctx, theme, w, h);
        }
    }

    function fillThemeBase(ctx, theme, w, h) {
        var g = ctx.createRadialGradient(w * 0.5, h * 0.56, 10, w * 0.5, h * 0.56, Math.max(w, h) * 0.72);
        if (theme === 'base') {
            g.addColorStop(0, '#222414');
            g.addColorStop(0.62, '#14160e');
            g.addColorStop(1, '#0a0c08');
        } else if (theme === 'faction') {
            g.addColorStop(0, '#162016');
            g.addColorStop(0.6, '#0e140e');
            g.addColorStop(1, '#080a08');
        } else if (theme === 'defense') {
            g.addColorStop(0, '#342412');
            g.addColorStop(0.62, '#1c140c');
            g.addColorStop(1, '#0c0a08');
        } else if (theme === 'school') {
            g.addColorStop(0, '#162636');
            g.addColorStop(0.6, '#0e1824');
            g.addColorStop(1, '#080e16');
        } else {
            g.addColorStop(0, '#10140f');
            g.addColorStop(1, '#070807');
        }
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
    }

    // 网格透明度: 旧 CSS ::before opacity 默认 0.62 / base 0.46 / 低性能 0.34 → 相对系数
    function drawGrid(ctx, theme, w, h, lowEffects) {
        var alpha = lowEffects ? 0.55 : (theme === 'base' ? 0.74 : 1.0);
        ctx.save();
        ctx.globalAlpha = ctx.globalAlpha * alpha;
        ctx.lineWidth = 1;
        ctx.strokeStyle = theme === 'school' ? 'rgba(174,228,255,0.12)' : 'rgba(210,240,160,0.08)';
        drawGridLines(ctx, w, h, 148, 128);
        ctx.strokeStyle = theme === 'school' ? 'rgba(174,228,255,0.06)' : 'rgba(210,240,160,0.035)';
        drawGridLines(ctx, w, h, 74, 64);
        ctx.strokeStyle = theme === 'school' ? 'rgba(174,228,255,0.16)' : 'rgba(190,255,92,0.12)';
        ctx.beginPath();
        ctx.moveTo(w * 0.5, 0);
        ctx.lineTo(w * 0.5, h);
        ctx.moveTo(0, h * 0.5);
        ctx.lineTo(w, h * 0.5);
        ctx.stroke();
        ctx.restore();
    }

    function drawGridLines(ctx, w, h, xStep, yStep) {
        var x;
        var y;
        ctx.beginPath();
        if (xStep > 0) {
            for (x = 0; x <= w; x += xStep) {
                ctx.moveTo(x + 0.5, 0);
                ctx.lineTo(x + 0.5, h);
            }
        }
        if (yStep > 0) {
            for (y = 0; y <= h; y += yStep) {
                ctx.moveTo(0, y + 0.5);
                ctx.lineTo(w, y + 0.5);
            }
        }
        ctx.stroke();
    }

    // 各页占用地层纹理 (还原旧 .map-stage-backdrop--<page>::after 的条纹/切痕)
    function drawThemeTextures(ctx, theme, w, h) {
        ctx.save();
        if (theme === 'base') {
            stripes(ctx, w, h, 38, 2, 'rgba(150,118,50,0.05)', 2);            // 金属擦痕横纹
        } else if (theme === 'defense') {
            diagBand(ctx, w, h, 0.40, 118, 'rgba(200,148,86,0.16)', 3);       // 战壕切痕
            diagBand(ctx, w, h, 0.64, 122, 'rgba(186,124,64,0.13)', 2);
            diagStripes(ctx, w, h, 45, 42, 'rgba(230,180,60,0.05)', 2);       // 辐射告警斜纹
        } else if (theme === 'school') {
            ctx.strokeStyle = 'rgba(174,228,255,0.12)';                       // 档案索引细网
            ctx.lineWidth = 1;
            drawGridLines(ctx, w, h, 52, 0);
            ctx.strokeStyle = 'rgba(174,228,255,0.10)';
            drawGridLines(ctx, w, h, 0, 64);
        } else if (theme === 'faction') {
            diagBand(ctx, w, h, 0.5, 136, 'rgba(255,255,255,0.04)', 4);       // 派系边界斜线
        }
        ctx.restore();
    }

    function drawThemeWash(ctx, theme, w, h) {
        if (theme === 'base') {
            radial(ctx, w * 0.84, h * 0.14, 260, 'rgba(255,190,90,0.14)');
            radial(ctx, w * 0.1, h * 0.92, 320, 'rgba(82,58,26,0.28)');
            radial(ctx, w * 0.5, h * 0.62, 500, 'rgba(140,108,42,0.08)');
        } else if (theme === 'defense') {
            radial(ctx, w * 0.24, h * 0.84, 340, 'rgba(198,82,26,0.22)');
            radial(ctx, w * 0.5, h * 0.22, 720, 'rgba(206,174,118,0.08)');
        } else if (theme === 'school') {
            radial(ctx, w * 0.5, h * 0.5, 640, 'rgba(72,146,196,0.13)');
            radial(ctx, w * 0.14, h * 0.86, 240, 'rgba(255,202,128,0.09)');
        }
    }

    // faction 四派系占用痕覆膜 (还原旧 .map-stage-filter-overlay 的扇形射界/共振环/节点)
    function drawFactionFilter(ctx, activeFilterId, w, h, alpha) {
        var diag = Math.max(w, h);
        ctx.save();
        ctx.globalAlpha = ctx.globalAlpha * (alpha == null ? 1 : clamp(alpha, 0, 1));
        if (activeFilterId === 'warlord') {
            // 锈红扇形射界 ×2 + 军绿底覆盖 + 钢印细条纹
            conicArc(ctx, w * 0.22, h * 0.26, diag * 0.62, 190, 34, 'rgba(168,48,28,0.30)');
            conicArc(ctx, w * 0.76, h * 0.72, diag * 0.52, 330, 42, 'rgba(152,42,22,0.24)');
            overlay(ctx, 'rgba(78,96,50,0.14)', w, h);
            stripes(ctx, w, h, 44, 1, 'rgba(220,86,56,0.055)', 2);
        } else if (activeFilterId === 'rock') {
            // 紫洋红大光晕 + 共振双环 (紫 / 毒物绿)
            radial(ctx, w * 0.66, h * 0.36, 300, 'rgba(220,60,210,0.24)');
            strokeCircle(ctx, w * 0.70, h * 0.42, diag * 0.142, 'rgba(220,60,210,0.18)', 3);
            strokeCircle(ctx, w * 0.70, h * 0.42, diag * 0.184, 'rgba(110,240,160,0.14)', 3);
        } else if (activeFilterId === 'blackiron') {
            // 墨底压印 + 朱砂主节点 + 铜接口点 + 铜经络线
            overlay(ctx, 'rgba(24,16,20,0.34)', w, h);
            radial(ctx, w * 0.20, h * 0.72, 72, 'rgba(216,56,38,0.50)');
            radial(ctx, w * 0.26, h * 0.88, 60, 'rgba(216,56,38,0.42)');
            radial(ctx, w * 0.14, h * 0.80, 22, 'rgba(220,158,72,0.40)');
            radial(ctx, w * 0.22, h * 0.82, 20, 'rgba(220,158,72,0.36)');
            diagBand(ctx, w, h, 0.42, 14, 'rgba(200,148,68,0.18)', 1);
            diagBand(ctx, w, h, 0.66, -28, 'rgba(200,148,68,0.14)', 1);
        } else if (activeFilterId === 'fallen') {
            // 琥珀暖雾 + 酒红点缀 + 招牌水迹倒影
            radial(ctx, w * 0.72, h * 0.70, 360, 'rgba(224,142,54,0.26)');
            radial(ctx, w * 0.78, h * 0.74, 190, 'rgba(220,62,80,0.12)');
            radial(ctx, w * 0.64, h * 0.82, 70, 'rgba(255,190,110,0.40)');
        } else {
            // all / 无 group: 中性轻散光
            radial(ctx, w * 0.5, h * 0.5, 560, 'rgba(80,110,68,0.10)');
        }
        ctx.restore();
    }

    // 禁区异常层 · 静态等高线坍缩 + 0.77Hz 三段式呼吸脉冲 + 双环扩散
    function drawAnomaly(ctx, w, h, t) {
        var x = w * 0.72;
        var y = h * 0.22;
        var cph;
        var coreScale;
        var coreOp;
        ctx.save();
        // 静态等高线坍缩底
        radial(ctx, x, y, 170, 'rgba(150,72,220,0.26)');
        strokeCircle(ctx, x, y, 110, 'rgba(180,92,240,0.16)', 2);
        strokeCircle(ctx, x, y, 180, 'rgba(160,76,220,0.11)', 2);
        strokeCircle(ctx, x, y, 260, 'rgba(120,52,180,0.08)', 2);
        // 核心脉冲 1.3s
        cph = phase(t, 1300);
        coreScale = kf(cph, [0, 0.7, 1], [0.65, 1.0, 1.2]);
        coreOp = kf(cph, [0, 0.7, 1], [0.7, 0.14, 0]);
        radialA(ctx, x, y, 9 * coreScale, 'rgba(186,96,240,1)', coreOp);
        // 扩散环 ×2 (第二环相位 -0.43s)
        drawAnomalyRing(ctx, x, y, t, 0);
        drawAnomalyRing(ctx, x, y, t, 430);
        ctx.restore();
    }

    function drawAnomalyRing(ctx, x, y, t, delayMs) {
        var ph = phase(t + delayMs, 1300);
        var s = kf(ph, [0, 0.8, 1], [0.8, 3.4, 4]);
        var op = kf(ph, [0, 0.8, 1], [0.7, 0.08, 0]);
        strokeCircleA(ctx, x, y, 9 * s, 'rgba(186,96,240,1)', 1, op * 0.58);
    }

    // ================================================================
    // 场景 (静态层)
    // ================================================================

    // 取/建预烤离屏画布: 把 filter + 阴影一次性烤进 canvas, 之后每帧只 drawImage。
    // key 唯一标识图源、滤镜、阴影及目标像素尺寸。按像素数限制 LRU。
    // 阴影按目标设备分辨率烤 (shadowBlur 不受变换矩阵缩放), 才能与旧逐帧路径 1:1 一致。
    function getBaked(renderer, image, key, targetW, targetH, filterStr, shadow) {
        if (!image) return null;
        if (typeof document === 'undefined' || !document.createElement) return null;
        var cached = renderer.bakedCache[key];
        if (cached) {
            renderer.bakedLru.splice(renderer.bakedLru.indexOf(key), 1);
            renderer.bakedLru.push(key);
            return cached;
        }
        var tw = Math.max(1, Math.round(targetW));
        var th = Math.max(1, Math.round(targetH));
        var pad = shadow ? Math.ceil(shadow.blur + Math.abs(shadow.offsetY || 0) + 2) : 0;
        var cv = document.createElement('canvas');
        cv.width = tw + pad * 2;
        cv.height = th + pad * 2;
        var c = cv.getContext('2d');
        if (!c) return null;
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        if (shadow) {
            c.shadowColor = shadow.color;
            c.shadowBlur = shadow.blur;
            c.shadowOffsetY = shadow.offsetY || 0;
        }
        if (filterStr && filterStr !== 'none') c.filter = filterStr;
        try {
            c.drawImage(image, pad, pad, tw, th);
        } catch (err) {
            return null;
        }
        var entry = { canvas: cv, pad: pad };
        var pixels = cv.width * cv.height;
        if (pixels > BAKED_PIXEL_BUDGET) return entry;
        while (renderer.bakedLru.length && renderer.bakedPixels + pixels > BAKED_PIXEL_BUDGET) {
            var oldKey = renderer.bakedLru.shift();
            var old = renderer.bakedCache[oldKey].canvas;
            renderer.bakedPixels -= old.width * old.height;
            delete renderer.bakedCache[oldKey];
        }
        renderer.bakedPixels += pixels;
        renderer.bakedLru.push(key);
        renderer.bakedCache[key] = entry;
        return entry;
    }

    function drawScenes(renderer, ctx, state, m) {
        // 全模式都画 scene (Plan C). DOM scene layer 仍负责 focus 那张的 lift+glow 高亮,
        // canvasSkipVisualIds 跳过 DOM 已显示的 visualId 避免双绘.
        var scenes = state.sceneVisuals || [];
        var i;
        for (i = 0; i < scenes.length; i += 1) {
            drawScene(renderer, ctx, scenes[i], state, m);
        }
    }

    // Plan C: 还原原始 4 档状态机 (pre-refactor drawScene line 1116-1141 同款语义).
    //   稳态 (无 focus)              → alpha 1.0 / bri 1.0 / sat 1.0       全原色
    //   有 focus, 但本 visual 不是   → alpha 0.42 / bri 0.58 / sat 0.7    深 muted
    //   hierarchy 模式 (非 focus)    → alpha 0.74 / bri 0.74 / sat 0.8    中度 muted
    //   isFocus (current 或 hover)   → 由 DOM scene layer 绘制 lift+glow, canvas 跳过
    // canvasSkipVisualIds 由调用方 (map-panel buildCanvasRenderState) 填入 DOM 已显示的 visualId.
    function sceneFilter(theme, hierarchy, muted) {
        var baseC = theme === 'base' ? 1.05 : 1.02;
        var baseS = theme === 'base' ? 1.03 : 1.04;
        var sat = hierarchy ? 0.8 : (muted ? 0.7 : 1);
        var bri = hierarchy ? 0.74 : (muted ? 0.58 : 1);
        return 'contrast(' + baseC + ') saturate(' + (baseS * sat).toFixed(3) + ') brightness(' + bri.toFixed(3) + ')';
    }

    function drawScene(renderer, ctx, scene, state, m) {
        var rect = scene && scene.rect;
        if (!rect) return;
        // DOM 已显示的 visual 由 DOM 接管 (含 plate/img/glow + lift+scale 全部 CSS 完成);
        // canvas 跳过避免双绘. focus 视觉完全由 DOM 提供, canvas 只画 muted/原色底图.
        if (state.canvasSkipVisualIds && scene.id
            && state.canvasSkipVisualIds.indexOf
            && state.canvasSkipVisualIds.indexOf(scene.id) >= 0) return;
        var lowEffects = m.lowEffects;

        var theme = (state.page && state.page.backdropTheme) || 'default';
        var hierarchy = state.activeViewMode === 'hierarchy';
        var focusId = state.focusHotspotId || '';
        var hotspotIds = scene.hotspotIds || [];
        // muted: 当前有 focus + 本 visual 不含 focus hotspot;
        // (本 visual 含 focus 时已被 canvasSkipVisualIds 跳过 — 这里默认 muted 路径)
        // 即将悬停的 DOM 图若在解码，保留原底图直到它接管。
        var muted = !!focusId && (hotspotIds.indexOf(focusId) < 0 ||
            (!!state.currentHotspotId && state.hoverHotspotId === focusId && state.currentHotspotId !== focusId));

        var alpha = hierarchy ? 0.74 : (muted ? 0.42 : 1);
        var dx = rect.x;
        var dy = rect.y;
        var dw = rect.w;
        var dh = rect.h;

        ctx.save();
        ctx.globalAlpha = alpha;

        // 可读性衬底 (仅 base 页, 还原 .map-scene-node::before)
        if (!lowEffects && theme === 'base') {
            drawReadabilityPlate(ctx, rect, 0);
        }

        var es = Math.min(3, m.dpr * m.contentScale);
        var filterStr = sceneFilter(theme, hierarchy, muted);
        if (!lowEffects && theme === 'base' &&
                typeof MapPanelData !== 'undefined' && MapPanelData.getPreparedAtlas) {
            var atlas = MapPanelData.getPreparedAtlas(es, filterStr);
            var crop = atlas && atlas.tiles[scene.assetUrl];
            if (crop && atlas.filter === filterStr && MapPanelData.getPreparedVisual(scene.assetUrl, rect) &&
                    crop[2] === Math.round(dw * es) + 68 && crop[3] === Math.round(dh * es) + 68 &&
                    crop[0] >= 0 && crop[1] >= 0 && crop[0] + crop[2] <= atlas.width && crop[1] + crop[3] <= atlas.height) {
                var sheet = renderer.loadAtlas(atlas);
                if (sheet.status === 'ready') {
                    var tileW = crop[2] / es, tileH = crop[3] / es;
                    ctx.drawImage(sheet.image, crop[0], crop[1], crop[2], crop[3],
                        dx + dw / 2 - tileW / 2, dy + dh / 2 - tileH / 2, tileW, tileH);
                    ctx.restore();
                    return;
                }
                if (sheet.status === 'pending') {
                    ctx.fillStyle = 'rgba(200,255,76,0.06)';
                    ctx.fillRect(dx, dy, dw, dh);
                    ctx.restore();
                    return;
                }
            }
        }
        var rec = renderer.loadImage(scene.assetUrl, { sharpen: !lowEffects, rect: rect });
        var ready = rec && rec.status === 'ready';

        ctx.save();
        if (ready && lowEffects) {
            ctx.drawImage(rec.image, dx, dy, dw, dh);
        } else if (ready) {
            // filter + 阴影预烤进离屏画布: 每帧只 drawImage, 不走 ctx.filter / shadowBlur 慢路径
            var shadow = {
                color: theme === 'base' ? 'rgba(0,0,0,0.38)' : 'rgba(0,0,0,0.34)',
                blur: theme === 'base' ? 20 : 16,
                offsetY: theme === 'base' ? 12 : 10
            };
            var resolved = renderer.resolveAssetUrl(scene.assetUrl);
            var sharpEntry = renderer.sharpenCache[resolved];
            // 从终图 (锐化就绪 / 锐化永久失败回退原图) 烤; 锐化 pending 时先走老路径
            var canBake = !!(sharpEntry
                && (sharpEntry.status === 'ready' || sharpEntry.status === 'error'));
            var tw = rect.w * es;
            var th = rect.h * es;
            var shKey = shadow ? (shadow.blur + '_' + shadow.offsetY) : 'no';
            var bakeKey = resolved + '|sc|' + filterStr + '|' + shKey + '|'
                + Math.round(tw) + 'x' + Math.round(th);
            var baked = canBake ? getBaked(renderer, rec.image, bakeKey, tw, th, filterStr, shadow) : null;
            if (baked) {
                var bw = baked.canvas.width / es;
                var bh = baked.canvas.height / es;
                ctx.drawImage(baked.canvas,
                    rect.x + rect.w / 2 - bw / 2,
                    rect.y + rect.h / 2 - bh / 2, bw, bh);
            } else {
                // 锐化未就绪的过渡帧 / bake 失败兜底: 老的逐帧路径
                if (shadow) {
                    ctx.shadowColor = shadow.color;
                    ctx.shadowBlur = shadow.blur;
                    ctx.shadowOffsetY = shadow.offsetY;
                }
                ctx.filter = filterStr;
                ctx.drawImage(rec.image, dx, dy, dw, dh);
            }
        } else {
            ctx.fillStyle = 'rgba(200,255,76,0.06)';
            ctx.fillRect(dx, dy, dw, dh);
        }
        ctx.restore();

        ctx.restore();
    }

    function drawReadabilityPlate(ctx, rect, lift) {
        var pad = 7;
        var x = rect.x - pad;
        var y = rect.y - pad + lift;
        var w = rect.w + pad * 2;
        var h = rect.h + pad * 2;
        var lg;
        var rg;
        ctx.save();
        ctx.globalAlpha = ctx.globalAlpha * 0.88;
        lg = ctx.createLinearGradient(0, y, 0, y + h);
        lg.addColorStop(0, 'rgba(12,15,10,0.12)');
        lg.addColorStop(1, 'rgba(9,11,8,0.20)');
        ctx.fillStyle = lg;
        ctx.fillRect(x, y, w, h);
        rg = ctx.createRadialGradient(x + w / 2, y + h * 0.44, 0, x + w / 2, y + h * 0.44, Math.max(w, h) * 0.6);
        rg.addColorStop(0, 'rgba(18,22,14,0.34)');
        rg.addColorStop(0.58, 'rgba(10,12,9,0.14)');
        rg.addColorStop(1, 'rgba(10,12,9,0)');
        ctx.fillStyle = rg;
        ctx.fillRect(x, y, w, h);
        ctx.restore();
    }

    // Phase 3 清理: drawSceneGlow / drawAvatars / drawAvatar / fallbackChar 已删除.
    //   - drawSceneGlow: drawScene 简化后 focus glow 路径死;
    //   - drawAvatars/drawAvatar: avatar 已迁 .map-avatar DOM 层 (Phase 2);
    //   - fallbackChar: 仅 drawAvatar 使用, 一并删除.
    // 任务环 / 反馈标记 / 提示 / 未开放提示 (动态层) 仍走 canvas.

    // ================================================================
    // 任务环 / 反馈标记 / 提示 / 未开放提示 (动态层)
    // ================================================================

    function deliveryFrameRadius(ring) {
        return ring.avatarRadius > 0 ? ring.avatarRadius + TASK_RING_GAP : 11;
    }

    function deliveryWaveRadius(ring, pulse) {
        var r = deliveryFrameRadius(ring);
        // 找不到头像时只有一个小地点框，波纹随之收小。
        return r + Math.min(TASK_WAVE_TRAVEL, r) * pulse;
    }

    // 同一拍从四角框发出一道淡红波纹。先画全部波纹，让相邻人物的实框始终在上层。
    function drawTaskRings(ctx, state, pulse) {
        var rings = state.taskRings || [];
        if (!rings.length) return;
        var i, ring, p;
        var wave = 0.28 * (1 - pulse) * (1 - pulse * pulse);
        if (pulse > 0 && wave >= 1 / 255) {
            for (i = 0; i < rings.length; i++) {
                ring = rings[i];
                p = ring.point;
                if (p) drawTaskReticle(ctx, p.x, p.y, deliveryWaveRadius(ring, pulse),
                    'rgba(255,128,96,1)', 2, wave);
            }
        }
        // 实框只呼吸，不移位。发波时最亮，低特效和减少动态效果均固定在这一帧。
        var opacity = 0.88 + 0.12 * Math.cos(TWO_PI * pulse);
        for (i = 0; i < rings.length; i++) {
            ring = rings[i];
            p = ring.point;
            if (p) drawTaskReticle(ctx, p.x, p.y, deliveryFrameRadius(ring),
                'rgba(255,77,77,1)', ring.avatarRadius > 0 ? 2.6 : 2, opacity);
        }
    }

    function drawTaskReticle(ctx, x, y, r, color, width, alpha) {
        var len = clamp(r * 0.34, 6, 18);
        var x0 = x - r;
        var x1 = x + r;
        var y0 = y - r;
        var y1 = y + r;
        ctx.save();
        ctx.globalAlpha = ctx.globalAlpha * clamp(alpha == null ? 1 : alpha, 0, 1);
        ctx.strokeStyle = color;
        ctx.lineWidth = width || 2;
        ctx.beginPath();
        ctx.moveTo(x0, y0 + len); ctx.lineTo(x0, y0); ctx.lineTo(x0 + len, y0);
        ctx.moveTo(x1 - len, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + len);
        ctx.moveTo(x1, y1 - len); ctx.lineTo(x1, y1); ctx.lineTo(x1 - len, y1);
        ctx.moveTo(x0 + len, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - len);
        ctx.stroke();
        ctx.restore();
    }

    function drawMarkers(ctx, state, lowEffects, t) {
        var markers = state.feedbackMarkers || [];
        var i;
        for (i = 0; i < markers.length; i += 1) {
            drawMarker(ctx, markers[i], lowEffects, t);
        }
    }

    function drawMarker(ctx, marker, lowEffects, t) {
        var p = marker && marker.point;
        var isCurrent = marker && marker.kind === 'currentLocation';
        var r;
        var ph;
        var pulseScale;
        var pulseOp;
        if (!p) return;
        r = isCurrent ? 8 : 7;
        ctx.save();
        // 雷达扫针已迁 DOM (.map-current-radar, conic-gradient + CSS rotate) — 合成器
        // 承担 6s 旋转, fg canvas 不再为其逐帧重绘; 本层只保留外发光/脉冲环/标记本体。
        if (!lowEffects) {
            // 外发光 (box-shadow 近似)
            radialA(ctx, p.x, p.y, r + (isCurrent ? 13 : 11), 'rgba(114,230,255,1)', isCurrent ? 0.30 : 0.26);
            // 脉冲环 ::after 1.8s: scale .8→1.8, opacity .8→0
            ph = phase(t, 1800);
            pulseScale = kf(ph, [0, 0.7, 1], [0.8, 1.8, 1.8]);
            pulseOp = kf(ph, [0, 0.7, 1], [0.8, 0, 0]);
            strokeCircleA(ctx, p.x, p.y, (r + 7) * pulseScale, 'rgba(114,230,255,1)', 1, pulseOp * 0.42);
        }
        // marker 本体: 青色环 (亮边 + 淡心)
        ctx.fillStyle = 'rgba(114,230,255,0.18)';
        ctx.strokeStyle = 'rgba(114,230,255,0.94)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, TWO_PI);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    function drawTips(ctx, state, t) {
        var tips = state.feedbackTips || [];
        var i;
        for (i = 0; i < tips.length; i += 1) {
            drawTip(ctx, tips[i], t);
        }
    }

    // 提示气泡: 锚点正上方居中 + 朝下箭头 + 1.8s 上下浮动 (还原 .map-feedback-tip)
    function drawTip(ctx, tip, t) {
        var p = tip && tip.point;
        var text = tip && tip.label ? String(tip.label) : '';
        var accent = tip && tip.tone === 'accent';
        var floatY;
        var boxW;
        var boxH = 18;
        var bx;
        var by;
        if (!p || !text) return;
        floatY = -10 - 3 * (0.5 - 0.5 * Math.cos(phase(t, 1800) * TWO_PI));
        ctx.save();
        ctx.font = '10px "Consolas","Microsoft YaHei",monospace';
        boxW = ctx.measureText(text).width + 16;
        bx = p.x - boxW / 2;
        by = p.y + floatY - boxH;
        ctx.fillStyle = accent ? 'rgba(8,16,22,0.92)' : 'rgba(10,14,8,0.92)';
        ctx.strokeStyle = accent ? 'rgba(114,230,255,0.34)' : 'rgba(200,255,76,0.32)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.rect(bx, by, boxW, boxH);
        ctx.fill();
        // 朝下箭头
        ctx.beginPath();
        ctx.moveTo(p.x - 5, by + boxH);
        ctx.lineTo(p.x + 5, by + boxH);
        ctx.lineTo(p.x, by + boxH + 6);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.rect(bx, by, boxW, boxH);
        ctx.stroke();
        ctx.fillStyle = accent ? '#b7f1ff' : '#e7ffb2';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, p.x, by + boxH / 2);
        ctx.restore();
    }

    function drawHints(ctx, state, t) {
        var hints = state.flashHints || [];
        var i;
        for (i = 0; i < hints.length; i += 1) {
            drawHint(ctx, hints[i], t);
        }
    }

    // 未开放提示: 暖橙警示样式 + 1.6s 闪烁 (还原 .map-feedback-hint)
    function drawHint(ctx, hint, t) {
        var p = hint && hint.point;
        var text = hint && hint.label ? String(hint.label) : '未开放';
        var blink;
        var boxW;
        var boxH = 20;
        var bx;
        var by;
        if (!p) return;
        blink = 0.5 - 0.5 * Math.cos(phase(t, 1600) * TWO_PI);
        ctx.save();
        ctx.globalAlpha = 0.84 + 0.16 * blink;
        ctx.font = '10px "Consolas","Microsoft YaHei",monospace';
        boxW = ctx.measureText(text).width + 16;
        bx = p.x - boxW / 2;
        by = p.y - boxH - 2 * blink;
        ctx.fillStyle = 'rgba(31,10,7,0.92)';
        ctx.strokeStyle = 'rgba(255,142,96,0.46)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.rect(bx, by, boxW, boxH);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(p.x - 4, by + boxH);
        ctx.lineTo(p.x + 4, by + boxH);
        ctx.lineTo(p.x, by + boxH + 5);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.rect(bx, by, boxW, boxH);
        ctx.stroke();
        ctx.fillStyle = '#ffd3bf';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, p.x, by + boxH / 2);
        ctx.restore();
    }

    // ================================================================
    // 绘制原语
    // ================================================================

    function radial(ctx, x, y, radius, color) {
        radialA(ctx, x, y, radius, color, 1);
    }

    function radialA(ctx, x, y, radius, color, alpha) {
        var g;
        if (radius <= 0) return;
        ctx.save();
        ctx.globalAlpha = ctx.globalAlpha * clamp(alpha == null ? 1 : alpha, 0, 1);
        g = ctx.createRadialGradient(x, y, 0, x, y, radius);
        g.addColorStop(0, color);
        g.addColorStop(1, toTransparent(color));
        ctx.fillStyle = g;
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
        ctx.restore();
    }

    function overlay(ctx, color, w, h) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, w, h);
    }

    function strokeCircle(ctx, x, y, radius, color, width) {
        strokeCircleA(ctx, x, y, radius, color, width, 1);
    }

    function strokeCircleA(ctx, x, y, radius, color, width, alpha) {
        if (radius <= 0) return;
        ctx.save();
        ctx.globalAlpha = ctx.globalAlpha * clamp(alpha == null ? 1 : alpha, 0, 1);
        ctx.strokeStyle = color;
        ctx.lineWidth = width || 1;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, TWO_PI);
        ctx.stroke();
        ctx.restore();
    }

    // 锥形扇区 (扇形射界): 从 fromDeg 起 spanDeg 度内可见, 之后透明
    function conicArc(ctx, x, y, radius, fromDeg, spanDeg, color) {
        var g;
        var a0;
        ctx.save();
        if (typeof ctx.createConicGradient === 'function') {
            g = ctx.createConicGradient(fromDeg * Math.PI / 180, x, y);
            g.addColorStop(0, color);
            g.addColorStop(Math.min(0.999, spanDeg / 360), toTransparent(color));
            g.addColorStop(1, toTransparent(color));
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, TWO_PI);
            ctx.fill();
        } else {
            a0 = fromDeg * Math.PI / 180;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.arc(x, y, radius, a0, a0 + spanDeg * Math.PI / 180);
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();
    }

    // 近水平重复条纹 (deg ~= 与水平夹角)
    function stripes(ctx, w, h, gap, thick, color, deg) {
        var slope = Math.tan(deg * Math.PI / 180);
        var span = Math.abs(w * slope);
        var y;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = thick;
        ctx.beginPath();
        for (y = -span; y <= h + span; y += gap) {
            ctx.moveTo(0, y);
            ctx.lineTo(w, y + w * slope);
        }
        ctx.stroke();
        ctx.restore();
    }

    // 单条贯穿斜带 (pos: 0..1 经过点比例; deg: 角度)
    function diagBand(ctx, w, h, pos, deg, color, thick) {
        var rad = deg * Math.PI / 180;
        var cx = w * pos;
        var cy = h * pos;
        var len = w + h;
        var dx = Math.cos(rad) * len;
        var dy = Math.sin(rad) * len;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = thick;
        ctx.beginPath();
        ctx.moveTo(cx - dx, cy - dy);
        ctx.lineTo(cx + dx, cy + dy);
        ctx.stroke();
        ctx.restore();
    }

    // 等距斜向重复条纹 (告警斜纹)
    function diagStripes(ctx, w, h, deg, gap, color, thick) {
        var rad = deg * Math.PI / 180;
        var nx = Math.cos(rad);
        var ny = Math.sin(rad);
        var diag = w + h;
        var d;
        var px;
        var py;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = thick;
        ctx.beginPath();
        for (d = -diag; d <= diag; d += gap) {
            px = d * nx;
            py = d * ny;
            ctx.moveTo(px + ny * diag, py - nx * diag);
            ctx.lineTo(px - ny * diag, py + nx * diag);
        }
        ctx.stroke();
        ctx.restore();
    }

    // ================================================================
    // 工具函数
    // ================================================================

    // 周期相位 [0,1)
    function phase(t, periodMs) {
        var p = (t % periodMs) / periodMs;
        if (p < 0) p += 1;
        return p;
    }

    // 关键帧分段线性插值
    function kf(ph, stops, vals) {
        var i;
        var k;
        if (ph <= stops[0]) return vals[0];
        for (i = 1; i < stops.length; i += 1) {
            if (ph <= stops[i]) {
                k = (ph - stops[i - 1]) / (stops[i] - stops[i - 1]);
                return vals[i - 1] + (vals[i] - vals[i - 1]) * k;
            }
        }
        return vals[vals.length - 1];
    }

    function lerp(a, b, k) {
        return a + (b - a) * k;
    }

    function clamp(v, lo, hi) {
        if (v < lo) return lo;
        if (v > hi) return hi;
        return v;
    }

    function toTransparent(color) {
        return String(color).replace(/rgba?\(([^)]+)\)/, function(m, body) {
            var parts = body.split(',');
            return 'rgba(' + parts[0] + ',' + parts[1] + ',' + parts[2] + ',0)';
        });
    }

    function getDpr() {
        if (typeof window === 'undefined') return 1;
        return Math.max(1, Math.min(3, Number(window.devicePixelRatio) || 1));
    }

    function getDynamicDpr(dpr, lowEffects) {
        return Math.max(1, Math.min(dpr || 1, lowEffects ? DYNAMIC_DPR_MAX_LOW : DYNAMIC_DPR_MAX));
    }

    function buildStaticRenderKey(state) {
        if (!state || !state.page) return '';
        // Phase 2: avatar 字段从签名中删除 — drawAvatars 调用已删, avatar 数据已不进入
        // canvas 渲染热路径. 这一删除消除"hover 触发 avatar tween → renderStatic 重画"残路径.
        return [
            state.page.id || '',
            state.activeFilterId || '',
            state.activeViewMode || '',
            state.focusHotspotId || '',
            state.currentHotspotId || '',
            state.hoverHotspotId || '',
            state.stageScale || 1,
            state.stageWidth || 0,
            state.stageHeight || 0,
            state.contentFitScale || 1,
            state.contentFitOffsetX || 0,
            state.contentFitOffsetY || 0,
            state.lowEffects ? 'L' : 'N',
            state.anomalyActive ? 'A' : '',
            state.backgroundImageUrl || '',
            lookupSignature(state.busyLookup),
            itemSignature(state.sceneVisuals),
            // Plan C: canvas 全模式画, 只跳过 DOM 已显示的 focus visualId 避免双绘
            skipSignature(state.canvasSkipVisualIds)
        ].join('|');
    }

    function skipSignature(ids) {
        if (!ids || !ids.length) return '';
        var copy = ids.slice();
        copy.sort();
        return copy.join(',');
    }

    function buildDynamicRenderKey(state) {
        if (!state || !state.page) return '';
        return [
            state.page.id || '',
            state.activeFilterId || '',
            state.stageScale || 1,
            state.stageWidth || 0,
            state.stageHeight || 0,
            state.contentFitScale || 1,
            state.contentFitOffsetX || 0,
            state.contentFitOffsetY || 0,
            state.lowEffects ? 'L' : 'N',
            pointItemSignature(state.taskRings),
            pointItemSignature(state.feedbackMarkers),
            pointItemSignature(state.feedbackTips),
            pointItemSignature(state.flashHints)
        ].join('|');
    }

    function lookupSignature(lookup) {
        var keys = [];
        var key;
        lookup = lookup || {};
        for (key in lookup) {
            if (Object.prototype.hasOwnProperty.call(lookup, key) && lookup[key]) {
                keys.push(key);
            }
        }
        keys.sort();
        return keys.join(',');
    }

    function itemSignature(items) {
        var out = [];
        var i;
        var item;
        var r;
        items = items || [];
        for (i = 0; i < items.length; i += 1) {
            item = items[i] || {};
            r = item.rect || {};
            out.push([
                item.id || '',
                item.label || '',
                item.hotspotId || '',
                item.assetUrl || '',
                (item.hotspotIds || []).join(','),
                r.x || 0,
                r.y || 0,
                r.w || 0,
                r.h || 0
            ].join(':'));
        }
        return out.join(';');
    }

    function pointItemSignature(items) {
        var out = [];
        var i;
        var item;
        var p;
        items = items || [];
        for (i = 0; i < items.length; i += 1) {
            item = items[i] || {};
            p = item.point || {};
            out.push([
                item.id || '',
                item.kind || '',
                item.hotspotId || '',
                item.label || '',
                item.tone || '',
                item.avatarRadius || 0,
                p.x || 0,
                p.y || 0
            ].join(':'));
        }
        return out.join(';');
    }

    function nowMs() {
        return (typeof performance !== 'undefined' && performance.now)
            ? performance.now()
            : Date.now();
    }

    function requestFrame(cb) {
        return (typeof requestAnimationFrame === 'function')
            ? requestAnimationFrame(cb)
            : setTimeout(function() { cb(nowMs()); }, 16);
    }

    function identity(value) {
        return value;
    }

    return Renderer;
})();
