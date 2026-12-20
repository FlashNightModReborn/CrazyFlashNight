/* U12 电影化过场独立视觉叠层（纯 Web 渐进上线 + 剧情初遇黑影剪影/隐藏控制）。
 * 资产、24 名主/支线人物、初遇阈值（encounter）见 assets/transition-cinema/manifest.json；
 * 纯视觉呈现层：
 * 1) 切图帧同步以纯黑遮幕（#transition-cinema）遮盖原 #transition-image，待 WebP 解码完毕再由纯黑快速淡入（160ms），
 *    彻底杜绝「先闪原图再切新图」；
 * 2) 若玩家尚未在主线/大学线推进到角色初遇节点，beforeMode="hide" 的角色不入池，
 *    beforeMode="silhouette" 的 Boss/关键人物以纯黑电影感逆光剪影出场，不剧透立绘真容；
 * 3) 下方 12 格白色进度条满格（12/12）自动淡切下一组「背景+立绘+中文地区名」并归零；进入可撤幕阶段（revealAllowed）时快速扫满全部 12 格并亮白停留一拍后再淡出。 */
(function () {
    'use strict';

    var ASSET = 'assets/transition-cinema/';
    var DEFAULT_TOTAL = 12;
    var DEFAULT_STEP_MS = 220;
    var DEFAULT_HOLD_FULL_MS = 240;
    var DEFAULT_SWITCH_FADE_MS = 160;
    var DEFAULT_REVEAL_STEP_MS = 28;
    var DEFAULT_REVEAL_MIN_MS = 90;
    var DEFAULT_REVEAL_MAX_MS = 320;
    var DEFAULT_REVEAL_HOLD_MS = 140;
    var PREPARE_TIMEOUT_MS = 1500;

    var rmQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

    var shellEl = null, containerEl = null, stageEl = null, titleEl = null, activityEl = null;
    var bgImg = null, atmoGlow = null, portraitWrap = null, portraitCanvas = null;
    var segNodes = [];

    var manifest = null, manifestPromise = null, loading = false, ready = false, failed = false;
    var active = false, stateKey = '', phase = 'cover', imageId = '', connected = true, revealAllowed = false;
    var currentBgId = '', currentPortraitKey = '', currentPortraitMode = 'none', currentTitle = '';
    var filled = 0, total = DEFAULT_TOTAL, switchCount = 0;
    var cycleTimer = null, renderSeq = 0, switching = false, cycleInFlight = false;
    var finishing = false, finishRaf = 0, finishTimer = null, finishResolve = null;
    var inferredMainFloor = 0, latestProgress = null, preparePromise = Promise.resolve();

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
            switchFadeMs: clampInt(cfg.switchFadeMs, 0, 2000, DEFAULT_SWITCH_FADE_MS),
            revealStepMs: clampInt(cfg.revealStepMs, 1, 500, DEFAULT_REVEAL_STEP_MS),
            revealMinMs: clampInt(cfg.revealMinMs, 0, 2000, DEFAULT_REVEAL_MIN_MS),
            revealMaxMs: clampInt(cfg.revealMaxMs, 0, 3000, DEFAULT_REVEAL_MAX_MS),
            revealHoldMs: clampInt(cfg.revealHoldMs, 0, 2000, DEFAULT_REVEAL_HOLD_MS)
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
        stageEl = el('div', 'tc-stage');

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

        stageEl.appendChild(bgLayer);
        stageEl.appendChild(bgGrade);
        stageEl.appendChild(atmoGlow);
        stageEl.appendChild(barTop);
        stageEl.appendChild(barBottom);
        stageEl.appendChild(portraitStage);
        containerEl.appendChild(stageEl);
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

    function updateInferredFloor(reqImageId) {
        if (reqImageId === '黑铁众' && inferredMainFloor < 26) inferredMainFloor = 26;
        else if (reqImageId === '诺亚方舟1' && inferredMainFloor < 42) inferredMainFloor = 42;
    }

    function resolveProgress(st) {
        var hook = window.__CINEMA_PROGRESS__;
        if (typeof hook === 'function') {
            var res = hook(st);
            if (res && typeof res === 'object') return res;
        } else if (hook && typeof hook === 'object') {
            return hook;
        }
        if (st && st.progress && typeof st.progress === 'object') return st.progress;
        if (latestProgress && typeof latestProgress === 'object') return latestProgress;
        return { chains: { '主线': inferredMainFloor }, finishedTasks: [], defeatedUnits: [] };
    }

    function evaluatePortrait(portraitKey, prog) {
        if (!manifest || !Object.hasOwn(manifest.portraits, portraitKey)) return 'hidden';
        var entry = manifest.portraits[portraitKey];
        var enc = entry.encounter || { beforeMode: 'always', minMain: 0 };
        if (enc.beforeMode === 'always') return 'unlocked';

        var chains = (prog && prog.chains) || {};
        var mainVal = Number(chains['主线']) || 0;
        var unlocked = false;

        if (enc.minChains && typeof enc.minChains === 'object') {
            var reqKeys = Object.keys(enc.minChains);
            unlocked = reqKeys.length > 0 && reqKeys.every(function (k) {
                return (Number(chains[k]) || 0) >= enc.minChains[k];
            });
        } else {
            if (typeof enc.minMain === 'number' && mainVal >= enc.minMain) {
                unlocked = true;
            }
            if (!unlocked && enc.anyChains && typeof enc.anyChains === 'object') {
                unlocked = Object.keys(enc.anyChains).some(function (k) {
                    return (Number(chains[k]) || 0) >= enc.anyChains[k];
                });
            }
        }
        if (!unlocked && Array.isArray(enc.anyDefeated) && enc.anyDefeated.length > 0
                && prog && Array.isArray(prog.defeatedUnits) && prog.defeatedUnits.length > 0) {
            for (var di = 0; di < enc.anyDefeated.length; di++) {
                if (prog.defeatedUnits.indexOf(enc.anyDefeated[di]) >= 0) {
                    unlocked = true;
                    break;
                }
            }
        }
        if (unlocked) return 'unlocked';
        return enc.beforeMode === 'silhouette' ? 'silhouette' : 'hidden';
    }

    function poolForSector(secId, bgId, excludeKey, prog) {
        var primary = [];
        var preferred = [];
        var portraitKeys = Object.keys(manifest.portraits);
        for (var i = 0; i < portraitKeys.length; i++) {
            var k = portraitKeys[i];
            var p = manifest.portraits[k];
            if (p.sector !== secId) continue;
            if (evaluatePortrait(k, prog) === 'hidden') continue;
            primary.push(k);
            if (Array.isArray(p.preferredBackgrounds) && p.preferredBackgrounds.indexOf(bgId) >= 0) {
                preferred.push(k);
            }
        }
        var sec = manifest.sectors[secId];
        var guests = (sec && Array.isArray(sec.guestPool) ? sec.guestPool : []).filter(function (gk) {
            return Object.hasOwn(manifest.portraits, gk) && evaluatePortrait(gk, prog) !== 'hidden';
        });

        var usePool;
        if (preferred.length > 0 && (guests.length === 0 || Math.random() < 0.78)) {
            usePool = preferred;
        } else if (primary.length > 0 && (guests.length === 0 || Math.random() < 0.8)) {
            usePool = primary;
        } else if (guests.length > 0) {
            usePool = guests;
        } else {
            return '';
        }
        return randPick(usePool, excludeKey);
    }

    function validatePick(pick) {
        if (!pick || typeof pick !== 'object') return null;
        if (!Object.hasOwn(manifest.backgrounds, pick.bgId)) return null;
        if (pick.portraitKey === '') return { bgId: pick.bgId, portraitKey: '' };
        if (!Object.hasOwn(manifest.portraits, pick.portraitKey)) return null;
        return { bgId: pick.bgId, portraitKey: pick.portraitKey };
    }

    function activeBgIds(list) {
        if (!Array.isArray(list)) return [];
        return list.filter(function (id) {
            var bg = manifest && manifest.backgrounds && manifest.backgrounds[id];
            return bg && bg.disabled !== true;
        });
    }

    function sectorHasVisiblePortrait(secId, prog) {
        var sec = manifest && manifest.sectors && manifest.sectors[secId];
        if (!sec || sec.disabled === true) return false;
        var keys = Object.keys(manifest.portraits || {});
        for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            if (manifest.portraits[k].sector === secId && evaluatePortrait(k, prog) !== 'hidden') {
                return true;
            }
        }
        var guests = Array.isArray(sec.guestPool) ? sec.guestPool : [];
        for (var gi = 0; gi < guests.length; gi++) {
            var gk = guests[gi];
            if (Object.hasOwn(manifest.portraits, gk) && evaluatePortrait(gk, prog) !== 'hidden') {
                return true;
            }
        }
        return false;
    }

    function eligibleBgIds(list, prog) {
        var activeList = activeBgIds(list);
        var filtered = activeList.filter(function (id) {
            var bg = manifest.backgrounds[id];
            return bg && sectorHasVisiblePortrait(bg.sector, prog);
        });
        return filtered.length > 0 ? filtered : activeList;
    }

    function pickInitialSlide(reqImageId, prog) {
        if (typeof window.__CINEMA_PICK__ === 'function') {
            var hookPick = validatePick(window.__CINEMA_PICK__(manifest, {
                mode: 'initial',
                imageId: reqImageId,
                prevBgId: currentBgId,
                prevPortraitKey: currentPortraitKey,
                progress: prog
            }));
            if (hookPick) return hookPick;
        }
        var allBgIds = eligibleBgIds(Object.keys(manifest.backgrounds), prog);
        var route = manifest.imageIdRoutes && manifest.imageIdRoutes[reqImageId];
        if (route && route.mode === 'sector' && Object.hasOwn(manifest.sectors, route.sector)) {
            var secObj = manifest.sectors[route.sector];
            var secBgs = secObj && !secObj.disabled ? activeBgIds(secObj.backgrounds) : [];
            if (secBgs.length > 0 && sectorHasVisiblePortrait(route.sector, prog)) {
                var secBg = randPick(secBgs, currentBgId);
                return { bgId: secBg, portraitKey: poolForSector(route.sector, secBg, currentPortraitKey, prog) };
            }
        }
        if (route && route.mode === 'character' && Object.hasOwn(manifest.portraits, route.portraitKey)) {
            var chance = typeof route.matchChance === 'number' ? route.matchChance : 0.65;
            if (Math.random() < chance && evaluatePortrait(route.portraitKey, prog) !== 'hidden') {
                var pEntry = manifest.portraits[route.portraitKey];
                var prefBgs = activeBgIds(pEntry.preferredBackgrounds);
                var bgPool = prefBgs.length ? prefBgs : activeBgIds(manifest.sectors[route.sector].backgrounds);
                if (bgPool.length > 0) {
                    return { bgId: randPick(bgPool, currentBgId), portraitKey: route.portraitKey };
                }
            }
        }
        var bgId = randPick(allBgIds, currentBgId);
        var bg = manifest.backgrounds[bgId];
        return { bgId: bgId, portraitKey: poolForSector(bg.sector, bgId, currentPortraitKey, prog) };
    }

    function pickNextSlide(excludeBgId, excludePortraitKey, prog) {
        if (typeof window.__CINEMA_PICK__ === 'function') {
            var hookPick = validatePick(window.__CINEMA_PICK__(manifest, {
                mode: 'cycle',
                imageId: imageId,
                prevBgId: excludeBgId,
                prevPortraitKey: excludePortraitKey,
                progress: prog
            }));
            if (hookPick) return hookPick;
        }
        var allBgIds = eligibleBgIds(Object.keys(manifest.backgrounds), prog);
        var bgId = randPick(allBgIds, excludeBgId);
        var bg = manifest.backgrounds[bgId];
        return { bgId: bgId, portraitKey: poolForSector(bg.sector, bgId, excludePortraitKey, prog) };
    }

    function decodeSlide(bgId, portraitKey, prog) {
        var bg = manifest.backgrounds[bgId];
        var sec = manifest.sectors[bg.sector];
        var mode = portraitKey ? evaluatePortrait(portraitKey, prog) : 'hidden';
        if (mode === 'hidden') portraitKey = '';
        var portrait = portraitKey ? manifest.portraits[portraitKey] : null;
        var tasks = [loadImage(ASSET + bg.file)];
        if (portrait) tasks.push(loadImage(portrait.uri));
        return Promise.all(tasks).then(function (imgs) {
            return {
                bgId: bgId,
                portraitKey: portraitKey || '',
                portraitMode: portrait ? mode : 'none',
                bg: bg,
                portrait: portrait,
                sector: sec,
                bgImg: imgs[0],
                portraitImg: imgs[1] || null
            };
        });
    }

    function syncChrome() {
        if (!shellEl || !containerEl) return;
        var isOn = active && !failed;
        shellEl.classList.toggle('is-cinema', isOn);
        shellEl.classList.toggle('is-cinema-error', isOn && phase === 'error');
        if (isOn && phase === 'error') {
            shellEl.classList.remove('is-cinema-entering');
        }
        if (isOn && ready && phase !== 'error' && currentTitle && titleEl) {
            titleEl.textContent = currentTitle;
        }
    }

    function paintSlide(slide) {
        bgImg.src = slide.bgImg.src;
        bgImg.style.filter = slide.bg.bgFilter || 'contrast(1.06) saturate(0.92) brightness(0.94)';
        var sectorTint = (slide.sector && slide.sector.atmoTint) || 'rgba(218, 178, 118, 0.14)';
        atmoGlow.style.setProperty('--tc-atmo-tint', sectorTint);

        if (slide.portrait && slide.portraitImg && slide.portraitMode !== 'none') {
            var crop = slide.portrait.crop;
            var layout = slide.portrait.layout || {};
            var targetH = Number(layout.targetHeight) || 556;
            var targetW = Math.max(1, Math.round(targetH * (crop.w / crop.h)));
            var right = typeof layout.right === 'number' ? layout.right : 20;
            var bottom = typeof layout.bottom === 'number' ? layout.bottom : 0;

            portraitWrap.hidden = false;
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

            if (slide.portraitMode === 'silhouette') {
                // 多遍叠绘闭合矢量立绘内部半透明接缝，再 source-in 压成纯黑剪影并用宽距背光轮廓光晕托底，避免面部/服饰线条透出
                pCtx.drawImage(slide.portraitImg, crop.x, crop.y, crop.w, crop.h, 0, 0, portraitCanvas.width, portraitCanvas.height);
                pCtx.drawImage(slide.portraitImg, crop.x, crop.y, crop.w, crop.h, 0, 0, portraitCanvas.width, portraitCanvas.height);
                pCtx.globalCompositeOperation = 'source-in';
                var grad = pCtx.createLinearGradient(0, 0, 0, portraitCanvas.height);
                grad.addColorStop(0, '#07090e');
                grad.addColorStop(0.65, '#040508');
                grad.addColorStop(1, '#020305');
                pCtx.fillStyle = grad;
                pCtx.fillRect(0, 0, portraitCanvas.width, portraitCanvas.height);
                pCtx.globalCompositeOperation = 'source-over';
                portraitCanvas.style.filter =
                    'drop-shadow(0 0 10px rgba(226, 232, 244, 0.28)) ' +
                    'drop-shadow(0 0 22px ' + sectorTint + ') ' +
                    'drop-shadow(-10px 10px 22px rgba(0, 0, 0, 0.90))';
            } else {
                if (slide.sector && slide.sector.portraitGlaze) {
                    pCtx.globalCompositeOperation = 'source-atop';
                    pCtx.fillStyle = slide.sector.portraitGlaze;
                    pCtx.fillRect(0, 0, portraitCanvas.width, portraitCanvas.height);
                    pCtx.globalCompositeOperation = 'source-over';
                }
                portraitCanvas.style.filter =
                    'drop-shadow(-14px 12px 24px rgba(0, 0, 0, 0.72)) drop-shadow(0 0 18px rgba(0, 0, 0, 0.45))';
            }
            currentPortraitMode = slide.portraitMode;
        } else {
            portraitWrap.hidden = true;
            currentPortraitMode = 'none';
        }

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

    function stopFinish() {
        if (finishRaf) {
            cancelAnimationFrame(finishRaf);
            finishRaf = 0;
        }
        if (finishTimer !== null) {
            clearTimeout(finishTimer);
            finishTimer = null;
        }
        var res = finishResolve;
        finishResolve = null;
        var was = finishing;
        finishing = false;
        if (was && res) res(false);
    }

    function canTick() {
        return active && !failed && ready && containerEl && !containerEl.hidden
            && !rmQuery.matches && !switching && !cycleInFlight && !finishing
            && connected && (phase === 'cover' || phase === 'loading' || (phase === 'reveal' && !revealAllowed));
    }

    function advanceSlide(seq, stProgress) {
        if (seq !== renderSeq || !canTick()) return;
        var timing = readTiming();
        cycleInFlight = true;
        switching = true;
        var prog = resolveProgress({ imageId: imageId, progress: stProgress });
        var nextPick = pickNextSlide(currentBgId, currentPortraitKey, prog);
        containerEl.classList.add('is-switching');
        Promise.all([
            decodeSlide(nextPick.bgId, nextPick.portraitKey, prog),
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
            filled = 1;
            paintSlide(res[0]);
            if (shellEl && shellEl.classList.contains('is-cinema-entering')) {
                void containerEl.offsetWidth;
                shellEl.classList.remove('is-cinema-entering');
            }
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
            advanceSlide(seq, latestProgress);
        }, delay);
    }

    function updateSchedule() {
        if (canTick()) {
            if (cycleTimer === null) scheduleTick(renderSeq);
        } else {
            stopTimer();
        }
    }

    function loadAndPresentInitial(reqKey, reqImageId, prog, seq) {
        var work = ensureManifest().then(function () {
            if (!active || stateKey !== reqKey || seq !== renderSeq) return null;
            var pick = pickInitialSlide(reqImageId, prog);
            return decodeSlide(pick.bgId, pick.portraitKey, prog);
        }).then(function (slide) {
            if (!slide || !active || stateKey !== reqKey || seq !== renderSeq) return;
            paintSlide(slide);
            updateSchedule();
        }).catch(function () {
            if (seq !== renderSeq) return;
            if (failed && containerEl && shellEl) {
                containerEl.hidden = true;
                shellEl.classList.remove('is-cinema', 'is-cinema-entering', 'is-cinema-error');
            } else {
                syncChrome();
            }
        });
        preparePromise = Promise.race([work, waitMs(PREPARE_TIMEOUT_MS)]);
        return preparePromise;
    }

    function revealIn() {
        if (!shellEl || !containerEl || !active || failed) return;
        if (!shellEl.classList.contains('is-cinema-entering')) return;
        void containerEl.offsetWidth;
        shellEl.classList.remove('is-cinema-entering');
    }

    function finishReveal() {
        if (!active || failed || !ready || !containerEl || containerEl.hidden) {
            return Promise.resolve(true);
        }
        stopFinish();
        stopTimer();
        if (switching || cycleInFlight) {
            renderSeq += 1;
            switching = false;
            cycleInFlight = false;
            containerEl.classList.remove('is-switching');
        }
        revealIn();
        var timing = readTiming();
        total = timing.total;
        if (rmQuery.matches) {
            filled = total;
            renderSegments(filled, total);
            return Promise.resolve(true);
        }

        finishing = true;
        var expectedSeq = renderSeq;
        var startFilled = Math.max(1, Math.min(total, filled));
        var remaining = Math.max(0, total - startFilled);
        var maxMs = Math.max(timing.revealMinMs, timing.revealMaxMs);
        var sweepMs = remaining > 0
            ? clampInt(remaining * timing.revealStepMs, timing.revealMinMs, maxMs, maxMs)
            : 0;
        var holdMs = timing.revealHoldMs;
        if (filled !== startFilled) {
            filled = startFilled;
            renderSegments(filled, total);
        }

        return new Promise(function (resolve) {
            finishResolve = resolve;
            var startAt = 0;

            function completeHold() {
                finishRaf = 0;
                if (!finishing || !active || expectedSeq !== renderSeq) {
                    stopFinish();
                    return;
                }
                filled = total;
                renderSegments(filled, total);
                if (holdMs <= 0) {
                    var done = finishResolve;
                    finishResolve = null;
                    finishing = false;
                    if (done) done(true);
                    return;
                }
                finishTimer = setTimeout(function () {
                    finishTimer = null;
                    var done = finishResolve;
                    finishResolve = null;
                    var ok = finishing && active && expectedSeq === renderSeq;
                    finishing = false;
                    if (done) done(ok);
                }, holdMs);
            }

            if (sweepMs <= 0 || remaining <= 0) {
                completeHold();
                return;
            }

            function step(now) {
                finishRaf = 0;
                if (!finishing || !active || expectedSeq !== renderSeq) {
                    stopFinish();
                    return;
                }
                if (!startAt) startAt = now;
                var elapsed = Math.max(0, now - startAt);
                var p = Math.min(1, elapsed / sweepMs);
                var nextFilled = startFilled + Math.max(1, Math.round(p * remaining));
                if (nextFilled > total) nextFilled = total;
                if (nextFilled > filled) {
                    filled = nextFilled;
                    renderSegments(filled, total);
                }
                if (p >= 1 || filled >= total) {
                    completeHold();
                    return;
                }
                finishRaf = requestAnimationFrame(step);
            }

            finishRaf = requestAnimationFrame(step);
        });
    }

    function sync(st) {
        if (!containerEl || !shellEl) return Promise.resolve();
        if (!(st && st.active)) {
            active = false;
            renderSeq += 1;
            stopFinish();
            stopTimer();
            switching = false;
            cycleInFlight = false;
            stateKey = '';
            phase = 'cover';
            connected = true;
            revealAllowed = false;
            preparePromise = Promise.resolve();
            containerEl.hidden = true;
            containerEl.classList.remove('is-switching');
            shellEl.classList.remove('is-cinema', 'is-cinema-entering', 'is-cinema-error');
            if (activityEl) activityEl.classList.remove('is-full');
            return preparePromise;
        }

        buildDom();
        updateInferredFloor(st.imageId);
        if (st.progress && typeof st.progress === 'object') latestProgress = st.progress;

        var timing = readTiming();
        total = timing.total;
        var rm = rmQuery.matches;
        var isNewKey = st.key !== stateKey;

        stateKey = st.key;
        phase = st.phase || 'cover';
        imageId = st.imageId || '';
        connected = st.connected !== false;
        revealAllowed = st.revealAllowed === true;
        active = !failed;

        if (failed) {
            stopFinish();
            containerEl.hidden = true;
            shellEl.classList.remove('is-cinema', 'is-cinema-entering', 'is-cinema-error');
            return Promise.resolve();
        }

        if (isNewKey) {
            renderSeq += 1;
            stopFinish();
            stopTimer();
            switching = false;
            cycleInFlight = false;
            ready = false;
            switchCount = 0;
            filled = rm ? Math.max(1, Math.floor(total / 2)) : 1;
            // 同步首帧即置纯黑遮盖，杜绝原过场图先闪出后再切图的撕裂感
            containerEl.hidden = false;
            containerEl.classList.remove('is-switching');
            shellEl.classList.add('is-cinema');
            shellEl.classList.toggle('is-cinema-entering', !rm && phase !== 'error');
            shellEl.classList.toggle('is-cinema-error', phase === 'error');
            renderSegments(filled, total);
            var prog = resolveProgress(st);
            return loadAndPresentInitial(stateKey, imageId, prog, renderSeq);
        }

        if (finishing && phase === 'reveal' && revealAllowed && connected) {
            syncChrome();
            return preparePromise;
        }
        stopFinish();
        if (rm) filled = Math.max(1, Math.floor(total / 2));
        renderSegments(filled, total);
        syncChrome();
        updateSchedule();
        return preparePromise;
    }

    window.TransitionCinema = {
        attach: function (opts) {
            shellEl = opts && opts.shell || null;
            containerEl = opts && opts.container || null;
            titleEl = opts && opts.titleEl || null;
            activityEl = opts && opts.activityEl || null;
            if (containerEl) containerEl.hidden = true;
            ensureManifest().catch(function () {});
        },
        sync: sync,
        revealIn: revealIn,
        finishReveal: finishReveal,
        evaluatePortrait: function (portraitKey, progress) {
            return evaluatePortrait(portraitKey, progress || resolveProgress({ imageId: imageId }));
        },
        poolForSector: function (secId, bgId, progress) {
            return poolForSector(secId, bgId, '', progress || resolveProgress({ imageId: imageId }));
        },
        status: function () {
            return {
                ready: ready,
                loading: loading,
                failed: failed,
                active: active,
                finishing: finishing,
                visible: !!(containerEl && !containerEl.hidden),
                entering: !!(shellEl && shellEl.classList.contains('is-cinema-entering')),
                phase: phase,
                bgId: currentBgId,
                portraitKey: currentPortraitKey,
                portraitMode: currentPortraitMode,
                title: currentTitle,
                filled: filled,
                total: total,
                switchCount: switchCount,
                reducedMotion: !!rmQuery.matches
            };
        }
    };
})();
