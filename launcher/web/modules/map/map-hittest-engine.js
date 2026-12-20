var MapHittestEngine = (function() {
    'use strict';

    // ================================================================
    // 像素级命中。每个逻辑像素存一个图块编号，0 表示空白，叠层顺序与显示一致。
    // 有匹配的蒙版时按位合成，未命中时只从原图读取一次相同尺寸的 alpha。
    // query 只查整数表，调用方继续过滤当前 visible / enabled。
    //
    //   坐标契约 (铁律):
    //     - 临时 canvas 尺寸: Math.ceil(rect.w/h)
    //     - 写入主 hitmap 偏移: Math.round(rect.x/y)
    //     - query: Math.round(pageX/Y)
    //     - 命中阈值: alpha > ALPHA_THRESHOLD (抗锯齿边缘忽略)
    //
    //   hitmap 按 (page, filter 可见 visual 子集) 维度构建 — 只放当前 filter 可见的
    //   sceneVisuals。pageId 由调用方传入复合键 = page.id + '::' + 子集内容签名 (visual id
    //   按 z 顺序拼接, 见 map-panel.js hitmapKeyFor)。产生相同 visual 子集的 filter 自动复用
    //   同一张 hitmap (如 'all' 与 'hierarchy' 都是整页全集 → 同键, 不重复占 LRU 槽)。
    //   缘由 (2026-06-15 修): hitmap 单层 color-picking 每像素只记一个归属, 后画覆盖先画。
    //   若整页全部 visuals 共用一张, 楼层重叠处只剩"最后画的"那个可点; 屋顶 (index 0 最先画)
    //   被其后 9 个楼层 visual (大厅占 67%/酒吧 25%…) 覆盖, 切屋顶 filter 时这些像素归属被
    //   过滤掉 → 屋顶只剩独占的左下角可点。改为子集维度建图后判定区与显示精确一致。
    //   filter 仍由调用方在 query 后用 visible/enabled 兜底 (锁关等), 但不再承担"切楼层"职责。
    //   切层构建窗口: 查询键同步切到新子集键, 未就绪时 query 返回 null; 调用方 (map-panel.js +
    //   hitcapture) 用 isReady 把窗口内点击暂存、就绪后重放 → 切层首点不失效。不做"回退旧图":
    //   旧整页图里目标楼层像素多被其它楼层占据, 回退命不中 (见上)。
    // ================================================================

    var ALPHA_THRESHOLD = 32;
    var MAX_VISUALS = 0xFFFFFE;     // 16M-2, 远超实际 36/page 需求

    // 同时保留最近两份可见组合。普通页面 1031×608，每张约 612 KiB。
    var MAX_PAGES = 2;

    var cache = {};
    // _lru 末尾 = 最近用. ensurePage 命中或新建都把 pageId 上移到末尾,
    // 新建后 cache.size > MAX_PAGES 时 shift 最旧的 evict.
    var _lru = [];
    var lastError = null;

    // 图块顺序与编号严格对应。0 留给透明像素。
    function colorKeyFor(i) { return i + 1; }

    function createOffscreen(w, h) {
        if (typeof OffscreenCanvas !== 'undefined') {
            try { return new OffscreenCanvas(w, h); } catch (e) { /* fallthrough */ }
        }
        if (typeof document !== 'undefined' && document.createElement) {
            var cv = document.createElement('canvas');
            cv.width = w;
            cv.height = h;
            return cv;
        }
        return null;
    }

    function loadImage(url) {
        return new Promise(function(resolve, reject) {
            var img = new Image();
            img.onload = function() { resolve(img); };
            img.onerror = function() { reject(new Error('hittest: failed to load ' + url)); };
            img.src = url;
        });
    }

    function decodeImage(img) {
        if (img && typeof img.decode === 'function') {
            return img.decode().then(function() { return img; }, function() { return img; });
        }
        return Promise.resolve(img);
    }

    function readMask(visual, width, height) {
        if (typeof MapPanelData === 'undefined' || !MapPanelData.getPreparedVisual) return null;
        var row = MapPanelData.getPreparedVisual(visual.assetUrl, visual.rect);
        if (!row || !row.mask) return null;
        try {
            var bits = atob(row.mask);
            return bits.length === Math.ceil(width * height / 8) ? bits : null;
        } catch (ignore) { return null; }
    }

    function loadVisual(visual, resolveAssetUrl) {
        var rect = visual.rect;
        if (!rect) return null;
        var w = Math.ceil(rect.w), h = Math.ceil(rect.h);
        if (w <= 0 || h <= 0) return null;
        var bits = readMask(visual, w, h);
        if (bits) return { bits: bits };
        var resolved = resolveAssetUrl ? resolveAssetUrl(visual.assetUrl) : visual.assetUrl;
        return loadImage(resolved).then(decodeImage).then(function(img) {
            var tmp = createOffscreen(w, h);
            var tc = tmp && tmp.getContext('2d', { willReadFrequently: true });
            if (!tc) throw new Error('hittest: canvas unavailable');
            tc.drawImage(img, 0, 0, w, h);
            return { rgba: tc.getImageData(0, 0, w, h).data };
        })['catch'](function(err) {
            lastError = String(err && err.message || err);
            return null;
        });
    }

    function composite(entry, index, mask, rect) {
        var tw = Math.ceil(rect.w), th = Math.ceil(rect.h);
        var dx = Math.round(rect.x), dy = Math.round(rect.y);
        var left = Math.max(0, -dx), right = Math.min(tw, entry.width - dx);
        var top = Math.max(0, -dy), bottom = Math.min(th, entry.height - dy);
        var bits = mask.bits, rgba = mask.rgba, key = colorKeyFor(index);
        for (var y = top; y < bottom; y++) {
            var src = y * tw + left, dst = (y + dy) * entry.width + dx + left;
            for (var x = left; x < right; x++, src++, dst++) {
                if (bits ? (bits.charCodeAt(src >> 3) & (1 << (src & 7))) : rgba[src * 4 + 3] > ALPHA_THRESHOLD) {
                    entry.ids[dst] = key;
                }
            }
        }
    }

    function buildPage(page, resolveAssetUrl) {
        var visuals = (page && page.sceneVisuals) || [];
        var w = (page && page.width) || 1031;
        var h = (page && page.height) || 608;

        if (visuals.length > MAX_VISUALS) {
            return Promise.reject(new Error('hittest: too many visuals (' + visuals.length + ' > ' + MAX_VISUALS + ')'));
        }

        var Index = visuals.length <= 255 ? Uint8Array : (visuals.length <= 65535 ? Uint16Array : Uint32Array);
        var byColor = {};
        var i;
        for (i = 0; i < visuals.length; i += 1) {
            byColor[colorKeyFor(i)] = {
                visualId: visuals[i].id || ('v' + i),
                hotspotIds: (visuals[i].hotspotIds || []).slice(),
                filterIds: (visuals[i].filterIds || []).slice()
            };
        }

        var pageEntry = {
            ready: false,
            promise: null,
            width: w,
            height: h,
            ids: new Index(w * h),
            precomputed: 0,
            incomplete: false,
            byColor: byColor,
            visualCount: visuals.length,
            buildMs: 0
        };
        cache[page.id] = pageEntry;

        var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();

        var loaders = visuals.map(function(v) { return loadVisual(v, resolveAssetUrl); });
        pageEntry.promise = Promise.all(loaders).then(function(masks) {
            if (cache[page.id] !== pageEntry) return;
            for (var idx = 0; idx < masks.length; idx++) {
                if (!masks[idx]) { pageEntry.incomplete = true; continue; }
                if (masks[idx].bits) pageEntry.precomputed++;
                composite(pageEntry, idx, masks[idx], visuals[idx].rect);
            }
            pageEntry.ready = true;
            var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            pageEntry.buildMs = t1 - t0;
        });

        return pageEntry.promise;
    }

    function touchLru(pageId) {
        var idx = _lru.indexOf(pageId);
        if (idx >= 0) _lru.splice(idx, 1);
        _lru.push(pageId);
    }

    // 新建后驱逐多余条目. 命中既有 entry 不需驱逐 (size 不变).
    // building 中的 entry (ready=false) 同样可被 evict — 其 Promise 不取消, 写入 detached entry,
    // cache[id] 已删, 下次 ensurePage 会重建; 浪费一次 build 但不卡命中路径.
    function evictIfNeeded() {
        while (_lru.length > MAX_PAGES) {
            var evictId = _lru.shift();
            if (cache[evictId]) delete cache[evictId];
        }
    }

    function ensurePage(page, resolveAssetUrl) {
        if (!page || !page.id) return Promise.reject(new Error('hittest: page or page.id missing'));
        var entry = cache[page.id];
        if (entry && entry.promise && !entry.incomplete) {
            touchLru(page.id);
            return entry.promise;
        }
        touchLru(page.id);
        var promise = buildPage(page, resolveAssetUrl);
        evictIfNeeded();
        return promise;
    }

    function query(pageId, pageX, pageY) {
        var entry = cache[pageId];
        if (!entry || !entry.ready) return null;
        var px = Math.round(pageX);
        var py = Math.round(pageY);
        if (px < 0 || px >= entry.width || py < 0 || py >= entry.height) return null;
        return entry.byColor[entry.ids[py * entry.width + px]] || null;
    }

    // 该键对应 hitmap 是否已构建就绪 (可被 query 命中). 调用方据此决定是否需要
    // 等待异步构建完成, 还是可立即原子切换查询键 (零失效窗口)。
    function isReady(pageId) {
        var entry = cache[pageId];
        return !!(entry && entry.ready);
    }

    // 关窗时取消未完成/不完整的构建。已完成的纯几何只按完整内容键复用。
    function retire() {
        _lru = _lru.filter(function(key) {
            if (cache[key] && cache[key].ready && !cache[key].incomplete) return true;
            delete cache[key];
            return false;
        });
    }

    function discardAll() {
        cache = {};
        _lru = [];
    }

    function debugState() {
        var pages = {};
        var k;
        for (k in cache) {
            if (Object.prototype.hasOwnProperty.call(cache, k)) {
                pages[k] = {
                    ready: cache[k].ready,
                    width: cache[k].width,
                    height: cache[k].height,
                    visualCount: cache[k].visualCount,
                    packedMasks: cache[k].precomputed,
                    indexBytes: cache[k].ids.byteLength,
                    byColorEntries: Object.keys(cache[k].byColor).length,
                    buildMs: Math.round(cache[k].buildMs * 100) / 100
                };
            }
        }
        return {
            pages: pages,
            alphaThreshold: ALPHA_THRESHOLD,
            lastError: lastError,
            lruOrder: _lru.slice(),   // 末尾 = 最近用
            maxPages: MAX_PAGES
        };
    }

    return {
        ensurePage: ensurePage,
        query: query,
        isReady: isReady,
        retire: retire,
        discardAll: discardAll,
        debugState: debugState
    };
})();

if (typeof window !== 'undefined') {
    window.MapHittestEngine = MapHittestEngine;
}
