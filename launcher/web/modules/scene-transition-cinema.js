/* U12 电影化过场独立视觉叠层（纯 Web 渐进上线，选项 A）。
 * 资产与 10 大势力×25 张厚涂背景×86 张立绘清单见 assets/transition-cinema/manifest.json；
 * 纯视觉呈现层：不阻塞 cover/reveal 回执，不改动原 #transition-image 协议契约与 Settlement Report，
 * 并与 TransitionBreathing（「像素传输」呼吸叠层）按请求 key 互斥协作。
 * 下方 12 格白色矩形进度条满格（12/12）后自动平滑切换下一组「背景+立绘+中文地区名」并归零推进；
 * prefers-reduced-motion 下定格显示静态过场与半格进度条，不执行轮播切换。 */
(function () {
    'use strict';

    var ASSET = 'assets/transition-cinema/';
    var DEFAULT_TOTAL = 12;
    var DEFAULT_STEP_MS = 300;
    var DEFAULT_HOLD_FULL_MS = 260;
    var DEFAULT_SWITCH_FADE_MS = 180;

    var rmQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

    var shellEl = null, containerEl = null, titleEl = null, activityEl = null;
    var bgImg = null, atmoGlow = null, portraitWrap = null, portraitCanvas = null;
    var segNodes = [];

    var manifest = null, manifestPromise = null, loading = false, ready = false, failed = false;
    var active = false, stateKey = '', phase = 'cover', imageId = '', connected = true, revealAllowed = false;
    var currentBgId = '', currentPortraitKey = '', currentTitle = '';
    var filled = 0, total = DEFAULT_TOTAL, switchCount = 0;
    var cycleTimer = null, renderSeq = 0, switching = false, cycleInFlight = false;

    function clampInt(val, min, max, fallback) {
        var n = Number(val);
        if (!Number.isFinite(n)) return fallback;
        n = Math.round(n);
        return n < min ? min : n > max ? max : n;
    }

    function readTiming() {
        var cfg = window.__CINEMA_TIMING__ || {};
        return {
            total: clampInt(cfg.total, 1, 24, DEFAULT_TOTAL),
            stepMs: clampInt(cfg.stepMs, 15, 5000, DEFAULT_STEP_MS),
            holdFullMs: clampInt(cfg.holdFullMs, 15, 5000, DEFAULT_HOLD_FULL_MS),
            switchFadeMs: clampInt(cfg.switchFadeMs, 0, 2000, DEFAULT_SWITCH_FADE_MS)
        };
    }

    function randPick(arr, exclude) {
        if (!Array.isArray(arr) || arr.length === 0) return '';
        var pool = exclude && arr.length > 1 ? arr.filter(function (x) { return x !== exclude; }) : arr;
        if (pool.length === 0) pool = arr;
        return pool[Math.floor(Math.random() * pool.length)];
    }

    function loadImage(src) {
        return new Promise(function (resolve, reject) {
            var img = new Image();
            img.decoding = 'async';
            img.onload = function () {
                if (typeof img.decode === 'function') {
                    img.decode().then(function () { resolve(img); }, function () { resolve(img); });
                } else {
                    resolve(img);
                }
            };
            img.onerror = function () { reject(new Error('cinema image load failed: ' + src)); };
            img.src = src;
        });
    }

    function waitMs(ms) {
        if (ms <= 0) return Promise.resolve();
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    function el(tag, className) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        return node;
    }

    function buildDom() {
        if (!containerEl || bgImg) return;
        containerEl.innerHTML = '';
        var bgLayer = el('div', 'tc-bg-layer');
        bgImg = el('img', 'tc-bg-img');
        bgImg.alt = '';
        bgImg.draggable = false;
        bgLayer.appendChild(bgImg);

        var bgGrade = el('div', 'tc-bg-grade');
        atmoGlow = el('div', 'tc-atmo-glow');
        var barTop = el('div', 'tc-bar-top');
        var barBottom = el('div', 'tc-bar-bottom');

        var portraitStage = el('div', 'tc-portrait-stage');
        portraitWrap = el('div', 'tc-portrait-wrap');
        portraitCanvas = el('canvas', 'tc-portrait-canvas');
        portraitWrap.appendChild(portraitCanvas);
        var footBlend = el('div', 'tc-portrait-foot-blend');
        portraitStage.appendChild(portraitWrap);
        portraitStage.appendChild(footBlend);

        containerEl.appendChild(bgLayer);
        containerEl.appendChild(bgGrade);
        containerEl.appendChild(atmoGlow);
        containerEl.appendChild(barTop);
        containerEl.appendChild(barBottom);
        containerEl.appendChild(portraitStage);
    }

    function ensureSegments(count) {
        if (!activityEl) return;
        if (segNodes.length === count) return;
        segNodes.forEach(function (node) {
            if (node.parentNode === activityEl) activityEl.removeChild(node);
        });
        segNodes = [];
        for (var i = 0; i < count; i++) {
            var seg = document.createElement('i');
            seg.className = 'tc-seg';
            seg.setAttribute('aria-hidden', 'true');
            activityEl.appendChild(seg);
            segNodes.push(seg);
        }
    }

    function renderSegments(segFilled, segTotal) {
        if (!activityEl) return;
        ensureSegments(segTotal);
        var clamped = Math.max(0, Math.min(segTotal, segFilled));
        for (var j = 0; j < segTotal; j++) {
            var cls = 'tc-seg';
            if (j < clamped) {
                cls += ' is-filled';
                if (j === clamped - 1 && clamped < segTotal) cls += ' is-head';
            }
            if (segNodes[j].className !== cls) segNodes[j].className = cls;
        }
        activityEl.classList.toggle('is-full', clamped >= segTotal);
    }

    function ensureManifest() {
        if (manifest) return Promise.resolve(manifest);
        if (failed) return Promise.reject(new Error('cinema manifest previously failed'));
        if (manifestPromise) return manifestPromise;
        loading = true;
        manifestPromise = fetch(ASSET + 'manifest.json')
            .then(function (resp) {
                if (!resp.ok) throw new Error('manifest HTTP ' + resp.status);
                return resp.json();
            })
            .then(function (data) {
                if (!data || !data.backgrounds || !data.portraits || !data.sectors) {
                    throw new Error('invalid cinema manifest schema');
                }
                manifest = data;
                loading = false;
                return manifest;
            })
            .catch(function (err) {
                failed = true;
                loading = false;
                manifestPromise = null;
                throw err;
            });
        return manifestPromise;
    }

    function poolForSector(secId, bgId, excludeKey) {
        var primary = [];
        var preferred = [];
        var portraitKeys = Object.keys(manifest.portraits);
        for (var i = 0; i < portraitKeys.length; i++) {
            var k = portraitKeys[i];
            var p = manifest.portraits[k];
            if (p.sector === secId) {
                primary.push(k);
                if (Array.isArray(p.preferredBackgrounds) && p.preferredBackgrounds.indexOf(bgId) >= 0) {
                    preferred.push(k);
                }
            }
        }
        var sec = manifest.sectors[secId];
        var guests = (sec && Array.isArray(sec.guestPool) ? sec.guestPool : []).filter(function (gk) {
            return Object.hasOwn(manifest.portraits, gk);
        });

        var usePool;
        if (preferred.length > 0 && (guests.length === 0 || Math.random() < 0.78)) {
            usePool = preferred;
        } else if (primary.length > 0 && (guests.length === 0 || Math.random() < 0.8)) {
            usePool = primary;
        } else if (guests.length > 0) {
            usePool = guests;
        } else {
            usePool = portraitKeys;
        }
        return randPick(usePool, excludeKey);
    }

    function validatePick(pick) {
        if (!pick || typeof pick !== 'object') return null;
        if (!Object.hasOwn(manifest.backgrounds, pick.bgId)) return null;
        if (!Object.hasOwn(manifest.portraits, pick.portraitKey)) return null;
        return { bgId: pick.bgId, portraitKey: pick.portraitKey };
    }

    function pickInitialSlide(reqImageId) {
        if (typeof window.__CINEMA_PICK__ === 'function') {
            var hookPick = validatePick(window.__CINEMA_PICK__(manifest, {
                mode: 'initial',
                imageId: reqImageId,
                prevBgId: currentBgId,
                prevPortraitKey: currentPortraitKey
            }));
            if (hookPick) return hookPick;
        }
        var allBgIds = Object.keys(manifest.backgrounds);
        var route = manifest.imageIdRoutes && manifest.imageIdRoutes[reqImageId];
        if (route && route.mode === 'sector' && Object.hasOwn(manifest.sectors, route.sector)) {
            var secBg = randPick(manifest.sectors[route.sector].backgrounds, currentBgId);
            return { bgId: secBg, portraitKey: poolForSector(route.sector, secBg, currentPortraitKey) };
        }
        if (route && route.mode === 'character' && Object.hasOwn(manifest.portraits, route.portraitKey)) {
            var chance = typeof route.matchChance === 'number' ? route.matchChance : 0.65;
            if (Math.random() < chance) {
                var pEntry = manifest.portraits[route.portraitKey];
                var bgPool = (pEntry.preferredBackgrounds && pEntry.preferredBackgrounds.length)
                    ? pEntry.preferredBackgrounds
                    : manifest.sectors[route.sector].backgrounds;
                return { bgId: randPick(bgPool, currentBgId), portraitKey: route.portraitKey };
            }
        }
        var bgId = randPick(allBgIds, currentBgId);
        var bg = manifest.backgrounds[bgId];
        return { bgId: bgId, portraitKey: poolForSector(bg.sector, bgId, currentPortraitKey) };
    }

    function pickNextSlide(excludeBgId, excludePortraitKey) {
        if (typeof window.__CINEMA_PICK__ === 'function') {
            var hookPick = validatePick(window.__CINEMA_PICK__(manifest, {
                mode: 'cycle',
                imageId: imageId,
                prevBgId: excludeBgId,
                prevPortraitKey: excludePortraitKey
            }));
            if (hookPick) return hookPick;
        }
        var allBgIds = Object.keys(manifest.backgrounds);
        var bgId = randPick(allBgIds, excludeBgId);
        var bg = manifest.backgrounds[bgId];
        return { bgId: bgId, portraitKey: poolForSector(bg.sector, bgId, excludePortraitKey) };
    }

    function decodeSlide(bgId, portraitKey) {
        var bg = manifest.backgrounds[bgId];
        var portrait = manifest.portraits[portraitKey];
        var sec = manifest.sectors[bg.sector];
        return Promise.all([
            loadImage(ASSET + bg.file),
            loadImage(portrait.uri)
        ]).then(function (imgs) {
            return {
                bgId: bgId,
                portraitKey: portraitKey,
                bg: bg,
                portrait: portrait,
                sector: sec,
                bgImg: imgs[0],
                portraitImg: imgs[1]
            };
        });
    }

    function syncChrome() {
        if (!shellEl || !containerEl) return;
        var visible = active && !failed && ready && !containerEl.hidden;
        shellEl.classList.toggle('is-cinema', visible);
        shellEl.classList.toggle('is-cinema-error', visible && phase === 'error');
        if (visible && phase !== 'error' && currentTitle && titleEl) {
            titleEl.textContent = currentTitle;
        }
    }

    function paintSlide(slide) {
        var crop = slide.portrait.crop;
        var layout = slide.portrait.layout || {};
        var targetH = Number(layout.targetHeight) || 556;
        var targetW = Math.max(1, Math.round(targetH * (crop.w / crop.h)));
        var right = typeof layout.right === 'number' ? layout.right : 20;
        var bottom = typeof layout.bottom === 'number' ? layout.bottom : 0;

        bgImg.src = slide.bgImg.src;
        bgImg.style.filter = slide.bg.bgFilter || 'contrast(1.06) saturate(0.92) brightness(0.94)';
        atmoGlow.style.setProperty('--tc-atmo-tint', (slide.sector && slide.sector.atmoTint) || 'rgba(218, 178, 118, 0.14)');

        portraitWrap.style.width = targetW + 'px';
        portraitWrap.style.height = targetH + 'px';
        portraitWrap.style.right = right + 'px';
        portraitWrap.style.bottom = bottom + 'px';

        var dpr = 2;
        portraitCanvas.width = targetW * dpr;
        portraitCanvas.height = targetH * dpr;
        var pCtx = portraitCanvas.getContext('2d');
        pCtx.clearRect(0, 0, portraitCanvas.width, portraitCanvas.height);
        pCtx.imageSmoothingEnabled = true;
        pCtx.imageSmoothingQuality = 'high';
        pCtx.drawImage(slide.portraitImg, crop.x, crop.y, crop.w, crop.h, 0, 0, portraitCanvas.width, portraitCanvas.height);
        if (slide.sector && slide.sector.portraitGlaze) {
            pCtx.globalCompositeOperation = 'source-atop';
            pCtx.fillStyle = slide.sector.portraitGlaze;
            pCtx.fillRect(0, 0, portraitCanvas.width, portraitCanvas.height);
            pCtx.globalCompositeOperation = 'source-over';
        }
        portraitCanvas.style.filter = 'drop-shadow(-14px 12px 24px rgba(0, 0, 0, 0.72)) drop-shadow(0 0 18px rgba(0, 0, 0, 0.45))';

        currentBgId = slide.bgId;
        currentPortraitKey = slide.portraitKey;
        currentTitle = slide.bg.title;
        ready = true;
        containerEl.hidden = false;
        containerEl.classList.remove('is-switching');
        renderSegments(filled, total);
        syncChrome();
    }

    function stopTimer() {
        if (cycleTimer !== null) {
            clearTimeout(cycleTimer);
            cycleTimer = null;
        }
    }

    function canTick() {
        return active && !failed && ready && containerEl && !containerEl.hidden
            && !rmQuery.matches && !switching && !cycleInFlight
            && connected && (phase === 'cover' || phase === 'loading');
    }

    function advanceSlide(seq) {
        if (seq !== renderSeq || !canTick()) return;
        var timing = readTiming();
        cycleInFlight = true;
        switching = true;
        var nextPick = pickNextSlide(currentBgId, currentPortraitKey);
        containerEl.classList.add('is-switching');
        Promise.all([
            decodeSlide(nextPick.bgId, nextPick.portraitKey),
            waitMs(timing.switchFadeMs)
        ]).then(function (res) {
            if (!active || seq !== renderSeq) return;
            switching = false;
            cycleInFlight = false;
            containerEl.classList.remove('is-switching');
            if (rmQuery.matches || !connected || (phase !== 'cover' && phase !== 'loading')) {
                syncChrome();
                return;
            }
            switchCount += 1;
            filled = 0;
            paintSlide(res[0]);
            scheduleTick(seq);
        }).catch(function () {
            if (!active || seq !== renderSeq) return;
            switching = false;
            cycleInFlight = false;
            containerEl.classList.remove('is-switching');
            filled = 0;
            renderSegments(filled, total);
            scheduleTick(seq);
        });
    }

    function scheduleTick(seq) {
        stopTimer();
        if (!canTick() || seq !== renderSeq) return;
        var timing = readTiming();
        total = timing.total;
        var delay = filled >= total ? timing.holdFullMs : timing.stepMs;
        cycleTimer = setTimeout(function () {
            cycleTimer = null;
            if (!canTick() || seq !== renderSeq) return;
            if (filled < total) {
                filled += 1;
                renderSegments(filled, total);
                scheduleTick(seq);
                return;
            }
            advanceSlide(seq);
        }, delay);
    }

    function updateSchedule() {
        if (canTick()) {
            if (cycleTimer === null) scheduleTick(renderSeq);
        } else {
            stopTimer();
        }
    }

    function loadAndPresentInitial(reqKey, reqImageId, seq) {
        ensureManifest().then(function () {
            if (!active || stateKey !== reqKey || seq !== renderSeq) return null;
            var pick = pickInitialSlide(reqImageId);
            return decodeSlide(pick.bgId, pick.portraitKey);
        }).then(function (slide) {
            if (!slide || !active || stateKey !== reqKey || seq !== renderSeq) return;
            paintSlide(slide);
            updateSchedule();
        }).catch(function () {
            if (seq === renderSeq) syncChrome();
        });
    }

    function sync(st) {
        if (!containerEl || !shellEl) return;
        if (!(st && st.active)) {
            active = false;
            renderSeq += 1;
            stopTimer();
            switching = false;
            cycleInFlight = false;
            stateKey = '';
            phase = 'cover';
            connected = true;
            revealAllowed = false;
            containerEl.hidden = true;
            containerEl.classList.remove('is-switching');
            shellEl.classList.remove('is-cinema', 'is-cinema-error');
            if (activityEl) activityEl.classList.remove('is-full');
            return;
        }

        buildDom();
        var timing = readTiming();
        total = timing.total;
        var rm = rmQuery.matches;
        var isNewKey = st.key !== stateKey;

        stateKey = st.key;
        phase = st.phase || 'cover';
        imageId = st.imageId || '';
        connected = st.connected !== false;
        revealAllowed = st.revealAllowed === true;
        active = true;

        if (isNewKey) {
            renderSeq += 1;
            stopTimer();
            switching = false;
            cycleInFlight = false;
            switchCount = 0;
            filled = rm ? Math.max(1, Math.floor(total / 2)) : 0;
            containerEl.classList.remove('is-switching');
            renderSegments(filled, total);
            syncChrome();
            if (!failed) loadAndPresentInitial(stateKey, imageId, renderSeq);
        } else {
            if (rm) filled = Math.max(1, Math.floor(total / 2));
            renderSegments(filled, total);
            syncChrome();
            updateSchedule();
        }
    }

    window.TransitionCinema = {
        attach: function (opts) {
            shellEl = opts && opts.shell || null;
            containerEl = opts && opts.container || null;
            titleEl = opts && opts.titleEl || null;
            activityEl = opts && opts.activityEl || null;
            if (containerEl) containerEl.hidden = true;
        },
        sync: sync,
        status: function () {
            return {
                ready: ready,
                loading: loading,
                failed: failed,
                active: active,
                visible: !!(containerEl && !containerEl.hidden),
                phase: phase,
                bgId: currentBgId,
                portraitKey: currentPortraitKey,
                title: currentTitle,
                filled: filled,
                total: total,
                switchCount: switchCount,
                reducedMotion: !!rmQuery.matches
            };
        }
    };
})();
