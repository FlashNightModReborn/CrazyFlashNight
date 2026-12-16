/**
 * EnemyFullBody — 消费方无关的敌方离线全身静帧解析与挂载模块。
 *
 * 数据真源由 tools/bake-enemy-fullbody.js 生成到
 * launcher/web/assets/enemy-fullbody/manifest.json（只读资产，不改动头像库）。
 * 竞技场「团队站位」舞台与修改器（Web/Native 同源清单）共用本解析逻辑；
 * 缺项或加载失败时 fail-soft 回调 onFallback，由消费方优雅退回头像或占位符。
 */
(function(root, factory) {
    'use strict';
    var api = factory(root);
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.EnemyFullBody = api;
    }
})(typeof window !== 'undefined' ? window : globalThis, function(root) {
    'use strict';

    var MANIFEST_SCHEMA = 'cf7.enemy-fullbody-manifest.v1';
    var DEFAULT_MANIFEST_URL = 'assets/enemy-fullbody/manifest.json';
    var ASSET_PREFIX = 'assets/enemy-fullbody/';
    var MAX_ALIAS_HOPS = 8;
    var RETRY_BASE_MS = 250;
    var RETRY_MAX_MS = 4000;

    var _manifest = null;
    var _manifestPromise = null;
    var _failureCount = 0;
    var _retryAfter = 0;
    var _mountSeq = 0;

    function configuredManifestUrl() {
        if (root && typeof root.CF7_ENEMY_FULLBODY_MANIFEST_URL === 'string' && root.CF7_ENEMY_FULLBODY_MANIFEST_URL) {
            return root.CF7_ENEMY_FULLBODY_MANIFEST_URL;
        }
        return DEFAULT_MANIFEST_URL;
    }

    function manifestBaseDir(manifestUrl) {
        var clean = String(manifestUrl || DEFAULT_MANIFEST_URL).split('?')[0].split('#')[0];
        var slash = clean.lastIndexOf('/');
        return slash >= 0 ? clean.slice(0, slash + 1) : '';
    }

    function resolveAssetUrl(url, manifestUrlOverride) {
        var raw = url == null ? '' : String(url);
        if (!raw) return '';
        var baseDir = manifestBaseDir(manifestUrlOverride || configuredManifestUrl());
        if (raw.indexOf(ASSET_PREFIX) === 0) {
            return baseDir + raw.substring(ASSET_PREFIX.length);
        }
        return raw;
    }

    function validateManifest(value) {
        if (!value || value.schema !== MANIFEST_SCHEMA || !value.entries || typeof value.entries !== 'object') {
            throw new Error('enemy-fullbody manifest schema mismatch');
        }
        return value;
    }

    function loadJson(url) {
        if (typeof fetch === 'function') {
            return fetch(url, { cache: 'no-cache', credentials: 'same-origin' }).then(function(response) {
                if (!response.ok) throw new Error('enemy-fullbody manifest HTTP ' + response.status);
                return response.json();
            });
        }
        return new Promise(function(resolve, reject) {
            if (typeof XMLHttpRequest === 'undefined') {
                reject(new Error('enemy-fullbody manifest transport unavailable'));
                return;
            }
            var xhr = new XMLHttpRequest();
            xhr.open('GET', url, true);
            xhr.onreadystatechange = function() {
                if (xhr.readyState !== 4) return;
                if (xhr.status >= 200 && xhr.status < 300) {
                    try { resolve(JSON.parse(xhr.responseText)); }
                    catch (err) { reject(err); }
                } else {
                    reject(new Error('enemy-fullbody manifest XHR ' + xhr.status));
                }
            };
            xhr.send();
        });
    }

    function loadManifest() {
        if (_manifest) return Promise.resolve(_manifest);
        if (_manifestPromise) return _manifestPromise;
        if (_retryAfter > Date.now()) return Promise.resolve(null);
        var url = configuredManifestUrl();
        _manifestPromise = loadJson(url).then(function(value) {
            _manifest = validateManifest(value);
            _failureCount = 0;
            _retryAfter = 0;
            return _manifest;
        }).catch(function() {
            _manifestPromise = null;
            _failureCount++;
            var exp = Math.min(6, Math.max(0, _failureCount - 1));
            _retryAfter = Date.now() + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, exp));
            return null;
        });
        return _manifestPromise;
    }

    function preload() {
        return loadManifest();
    }

    function resolveAlias(manifest, portraitRef) {
        if (!manifest || !portraitRef) return '';
        var current = String(portraitRef).trim();
        var seen = {};
        var hops = 0;
        while (manifest.aliases && manifest.aliases[current] && !seen[current] && hops < MAX_ALIAS_HOPS) {
            seen[current] = true;
            var next = manifest.aliases[current] && manifest.aliases[current].targetPortraitRef;
            if (!next || typeof next !== 'string') break;
            current = next;
            hops++;
        }
        if (manifest.aliases && manifest.aliases[current]) {
            return '';
        }
        return current;
    }

    function resolveEntry(manifest, portraitRef, unitKey) {
        if (!manifest) return null;
        if (unitKey && manifest.unitEntries && typeof manifest.unitEntries === 'object') {
            var unitEntry = manifest.unitEntries[String(unitKey).trim()];
            if (unitEntry && unitEntry.url) return unitEntry;
        }
        if (!manifest.entries || !portraitRef) return null;
        var resolvedRef = resolveAlias(manifest, portraitRef);
        if (!resolvedRef) return null;
        var entry = manifest.entries[resolvedRef];
        return (entry && entry.url) ? entry : null;
    }

    function peek(portraitRef, unitKey) {
        return _manifest ? resolveEntry(_manifest, portraitRef, unitKey) : null;
    }

    function isCurrent(container, token) {
        return !!container && container.getAttribute('data-fullbody-request') === token
            && (container.isConnected !== false);
    }

    function clearAttributes(container) {
        if (!container) return;
        container.removeAttribute('data-fullbody-source');
        container.removeAttribute('data-fullbody-ref');
        container.removeAttribute('data-foot-anchor-x');
        container.removeAttribute('data-fullbody-width');
        container.removeAttribute('data-fullbody-height');
        container.removeAttribute('data-fullbody-facing');
    }

    function clear(container, img) {
        if (container) {
            container.removeAttribute('data-fullbody-request');
            clearAttributes(container);
        }
        if (img) {
            img.onload = null;
            img.onerror = null;
            img.removeAttribute('src');
        }
    }

    function mount(container, img, context) {
        context = context || {};
        if (!container || !img) {
            if (typeof context.onFallback === 'function') context.onFallback('invalid_target', container);
            return Promise.resolve(null);
        }
        var requestedRef = context.portraitRef || context.identifier || '';
        var unitKey = context.unitKey || '';
        var token = 'fb_' + (++_mountSeq) + '_' + Date.now();
        container.setAttribute('data-fullbody-request', token);
        clearAttributes(container);
        img.onload = null;
        img.onerror = null;

        if (!requestedRef && !unitKey) {
            if (typeof context.onFallback === 'function') context.onFallback('empty_ref', container);
            return Promise.resolve(null);
        }

        return loadManifest().then(function(manifest) {
            if (!isCurrent(container, token)) return null;
            var entry = resolveEntry(manifest, requestedRef, unitKey);
            if (!entry) {
                clearAttributes(container);
                if (typeof context.onFallback === 'function') context.onFallback('missing', container);
                return null;
            }
            var resolvedUrl = resolveAssetUrl(entry.url);
            if (!resolvedUrl) {
                clearAttributes(container);
                if (typeof context.onFallback === 'function') context.onFallback('empty_url', container);
                return null;
            }

            return new Promise(function(resolve) {
                var settled = false;
                function finishReady() {
                    if (settled) return;
                    settled = true;
                    img.onload = null;
                    img.onerror = null;
                    if (!isCurrent(container, token)) {
                        resolve(null);
                        return;
                    }
                    img.hidden = false;
                    container.setAttribute('data-fullbody-source', 'enemy-fullbody');
                    container.setAttribute('data-fullbody-ref', entry.unitKey || entry.portraitRef || unitKey || requestedRef);
                    container.setAttribute('data-foot-anchor-x', String(entry.footAnchorX != null ? entry.footAnchorX : 0.5));
                    container.setAttribute('data-fullbody-width', String(entry.width || 0));
                    container.setAttribute('data-fullbody-height', String(entry.height || 0));
                    container.setAttribute('data-fullbody-facing', entry.facing || 'right');
                    if (typeof context.onReady === 'function') context.onReady(entry, img, container);
                    resolve({ source: 'enemy-fullbody', entry: entry });
                }
                function finishError() {
                    if (settled) return;
                    settled = true;
                    img.onload = null;
                    img.onerror = null;
                    if (!isCurrent(container, token)) {
                        resolve(null);
                        return;
                    }
                    clearAttributes(container);
                    img.removeAttribute('src');
                    if (typeof context.onFallback === 'function') context.onFallback('load_error', container);
                    resolve(null);
                }

                img.onload = finishReady;
                img.onerror = finishError;
                img.src = resolvedUrl;
                if (img.complete && Number(img.naturalWidth) > 0) {
                    finishReady();
                }
            });
        }).catch(function() {
            if (isCurrent(container, token)) {
                clearAttributes(container);
                if (typeof context.onFallback === 'function') context.onFallback('error', container);
            }
            return null;
        });
    }

    function resetForTests() {
        _manifest = null;
        _manifestPromise = null;
        _failureCount = 0;
        _retryAfter = 0;
    }

    return {
        MANIFEST_SCHEMA: MANIFEST_SCHEMA,
        loadManifest: loadManifest,
        preload: preload,
        peek: peek,
        resolveEntry: resolveEntry,
        resolveAssetUrl: resolveAssetUrl,
        mount: mount,
        clear: clear,
        _resetForTests: resetForTests
    };
});
