/** Read-only PM19 19-bar archive fingerprint renderer for the in-game bookshelf.
 *  Reuses window.PM19Decor when present, otherwise lazily decodes assets/pm19/seed-bank.json
 *  using the exact same FNV-1a line/seed/offset mapping as launcher/web/modules/bg-gl/main.mjs. */
(function(root) {
    'use strict';
    var N = 19, HEADER_BYTES = 16, FORMAT_VERSION = 1;
    var seedValues = null, orbitMagicSum = 0, loading = null, failed = false;

    function lineCells(line) {
        var cells = [];
        for (var i = 0; i < N; i++) {
            if (line < N) cells.push(line * N + i);
            else if (line < 2 * N) cells.push(i * N + (line - N));
            else if (line === 2 * N) cells.push(i * N + i);
            else cells.push(i * N + (N - 1 - i));
        }
        return cells;
    }

    function lineName(line) {
        if (line < N) return '第 ' + (line + 1) + ' 行';
        if (line < 2 * N) return '第 ' + (line - N + 1) + ' 列';
        return line === 2 * N ? '主对角线' : '副对角线';
    }

    function fnv1a(text) {
        var h = 0x811c9dc5;
        for (var i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i);
            h = Math.imul(h, 0x01000193) >>> 0;
        }
        return h >>> 0;
    }

    function decodeSeed(buffer) {
        var bytes = new Uint8Array(buffer);
        if (bytes.byteLength < HEADER_BYTES) throw new Error('truncated_pm19');
        var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (view.getUint8(0) !== 0x50 || view.getUint8(1) !== 0x4d
                || view.getUint8(2) !== 0x31 || view.getUint8(3) !== 0x39) {
            throw new Error('invalid_pm19_magic');
        }
        if (view.getUint16(4, true) !== FORMAT_VERSION) throw new Error('unsupported_pm19_version');
        var size = view.getUint16(6, true);
        if (size !== N) throw new Error('unexpected_pm19_size');
        var expected = HEADER_BYTES + N * N * 4;
        if (bytes.byteLength !== expected) throw new Error('pm19_length_mismatch');
        var values = new Uint32Array(N * N);
        var offset = HEADER_BYTES;
        for (var i = 0; i < N * N; i++) {
            values[i] = view.getUint32(offset, true);
            offset += 4;
        }
        return values;
    }

    function isReady() {
        return !!(root.PM19Decor && root.PM19Decor.ready) || !!(seedValues && seedValues.length);
    }

    function ensureLoaded() {
        if (isReady()) return Promise.resolve(true);
        if (failed) return Promise.resolve(false);
        if (loading) return loading;
        var manifestUrl = new URL('assets/pm19/seed-bank.json', document.baseURI || location.href);
        loading = fetch(manifestUrl.href, {cache:'force-cache'}).then(function(response) {
            if (!response.ok) throw new Error('seed_bank_http_' + response.status);
            return response.json();
        }).then(function(manifest) {
            if (!manifest || manifest.format !== 'prime-magic-runtime-bank/v1'
                    || manifest.size !== N || !Array.isArray(manifest.seeds) || !manifest.seeds.length) {
                throw new Error('invalid_seed_bank');
            }
            orbitMagicSum = Number(manifest.magicSum) || 0;
            return Promise.all(manifest.seeds.map(function(entry) {
                var file = String(entry.url || '');
                var name = file.slice(file.lastIndexOf('/') + 1);
                var seedUrl = new URL(name, manifestUrl);
                return fetch(seedUrl.href, {cache:'force-cache'}).then(function(res) {
                    if (!res.ok) throw new Error('seed_http_' + res.status);
                    return res.arrayBuffer();
                }).then(decodeSeed);
            }));
        }).then(function(decoded) {
            seedValues = decoded;
            loading = null;
            try { root.dispatchEvent(new CustomEvent('bookshelf-pm19-ready')); } catch (_) {}
            return true;
        }).catch(function() {
            failed = true;
            loading = null;
            return false;
        });
        return loading;
    }

    function signature(key) {
        if (typeof key !== 'string' || !key) return null;
        if (root.PM19Decor && root.PM19Decor.ready && typeof root.PM19Decor.signature === 'function') {
            return root.PM19Decor.signature(key);
        }
        if (!seedValues || !seedValues.length) return null;
        var h = fnv1a(key);
        var seed = h % seedValues.length;
        var line = (h >>> 3) % (2 * N + 2);
        var cells = lineCells(line);
        var values = new Array(N);
        for (var i = 0; i < N; i++) values[i] = seedValues[seed][cells[i]];
        return {
            seed: seed,
            line: line,
            lineName: lineName(line),
            values: values,
            magicSum: orbitMagicSum,
            offset: (h >>> 9) % N,
            reversed: !!(h & 0x4000)
        };
    }

    function paintSignature(badge, key) {
        if (!badge) return null;
        var sig = signature(key);
        var cacheKey = sig ? key + '/' + sig.seed + '/' + sig.line : '';
        if (badge.dataset.signature === cacheKey) return sig || null;
        badge.dataset.signature = cacheKey;
        badge.replaceChildren();
        if (!sig) return null;
        badge.title = '存档指纹 · ' + sig.lineName + ' · 轨道 #' + (sig.seed + 1);
        var lo = Math.min.apply(null, sig.values), hi = Math.max.apply(null, sig.values);
        var frag = document.createDocumentFragment();
        var len = sig.values.length;
        for (var i = 0; i < len; i++) {
            var index = ((sig.offset || 0) + (sig.reversed ? -i : i) + len) % len;
            var value = sig.values[index];
            var bar = document.createElement('i');
            var fraction = hi === lo ? 0.5 : (value - lo) / (hi - lo);
            bar.style.height = (12 + 88 * fraction).toFixed(1) + '%';
            frag.appendChild(bar);
        }
        badge.appendChild(frag);
        return sig;
    }

    root.BookshelfSignature = {
        ensureLoaded: ensureLoaded,
        isReady: isReady,
        signature: signature,
        paintSignature: paintSignature
    };
})(window);
