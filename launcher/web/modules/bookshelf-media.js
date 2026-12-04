/** One active video decoder; bounded page cache & bidirectional image prefetch.
 *  Closing, switching mode, or turning pages retires all stale callbacks. */
(function(root) {
    'use strict';
    var SINGLE_CACHE_CAP = 8;
    var STRIP_CACHE_CAP = 12;

    function Media() {
        this.cache = new Map();
        this.cancel = null;
        this.prefetchNodes = new Set();
        this.queue = [];
        this.queueActiveCancel = null;
        this.queueRunning = false;
        this.generation = 0;
    }

    Media.prototype.stopPrefetch = function() {
        this.prefetchNodes.forEach(function(node) {
            node.onload = node.onerror = null;
            node.removeAttribute('src');
        });
        this.prefetchNodes.clear();
    };

    Media.prototype.stopQueue = function() {
        this.queue.length = 0;
        if (this.queueActiveCancel) {
            var fn = this.queueActiveCancel;
            this.queueActiveCancel = null;
            fn();
        }
        this.queueRunning = false;
    };

    Media.prototype.stop = function() {
        this.generation++;
        this.stopPrefetch();
        this.stopQueue();
        if (this.cancel) this.cancel();
        this.cancel = null;
    };

    Media.prototype._trimCache = function(cap) {
        while (this.cache.size > cap) {
            this.cache.delete(this.cache.keys().next().value);
        }
    };

    Media.prototype._decode = function(key, url, page, generation, cap, onCancelSetter) {
        var self = this;
        if (this.cache.has(key)) {
            var cached = this.cache.get(key);
            this.cache.delete(key);
            this.cache.set(key, cached);
            return Promise.resolve(cached);
        }
        return new Promise(function(resolve, reject) {
            var video = page && page.storage === 'video-frame';
            var node = document.createElement(video ? 'video' : 'img'), done = false;
            var timer = setTimeout(function() { finish(new Error('media_timeout')); }, 15000);
            function release(error) {
                clearTimeout(timer);
                node.onload = node.onerror = node.onloadeddata = node.onseeked = null;
                if (video) {
                    node.pause(); node.removeAttribute('src'); node.load();
                } else if (error) {
                    node.removeAttribute('src');
                }
            }
            function finish(error, result) {
                if (done) return;
                done = true;
                release(error || generation !== self.generation);
                if (generation === self.generation && onCancelSetter) onCancelSetter(null);
                if (error || generation !== self.generation) {
                    reject(error || new Error('cancelled'));
                    return;
                }
                self.cache.set(key, result);
                self._trimCache(cap);
                resolve(result);
            }
            if (onCancelSetter) onCancelSetter(function() { finish(new Error('cancelled')); });
            node.onerror = function() { finish(new Error('media_unavailable')); };
            if (video) {
                node.muted = true; node.playsInline = true; node.preload = 'auto';
                var painted = false;
                function draw() {
                    if (done || painted || node.seeking || node.readyState < 2) return;
                    painted = true;
                    var crop = page.crop;
                    if (crop[0] + crop[2] > node.videoWidth || crop[1] + crop[3] > node.videoHeight) {
                        finish(new Error('invalid_crop'));
                        return;
                    }
                    var canvas = document.createElement('canvas');
                    canvas.width = crop[2]; canvas.height = crop[3];
                    canvas.getContext('2d').drawImage(node, crop[0], crop[1], crop[2], crop[3], 0, 0, crop[2], crop[3]);
                    canvas.dataset.frame = String(page.frame);
                    finish(null, canvas);
                }
                node.onloadeddata = function() {
                    node.onloadeddata = null;
                    node.onseeked = draw;
                    node.currentTime = page.time_seconds + 0.05;
                };
            } else {
                node.decoding = 'async'; node.draggable = false;
                node.onload = function() { finish(null, node); };
            }
            node.src = url;
        });
    };

    Media.prototype.load = function(key, url, page) {
        this.stop();
        var self = this, generation = this.generation;
        return this._decode(key, url, page, generation, SINGLE_CACHE_CAP, function(cancelFn) {
            self.cancel = cancelFn;
        });
    };

    /** Serialized queue for continuous comic strip mode (strictly 1 active decoder). */
    Media.prototype.loadQueued = function(key, url, page, onReady, onError) {
        var self = this, generation = this.generation;
        if (this.cache.has(key)) {
            var cached = this.cache.get(key);
            this.cache.delete(key);
            this.cache.set(key, cached);
            Promise.resolve().then(function() {
                if (generation === self.generation && onReady) onReady(cached);
            });
            return;
        }
        // Avoid duplicate queueing for the same key.
        if (this.queue.some(function(item) { return item.key === key; })) return;
        this.queue.push({key: key, url: url, page: page, generation: generation, onReady: onReady, onError: onError});
        this._pumpQueue();
    };

    Media.prototype._pumpQueue = function() {
        if (this.queueRunning || !this.queue.length) return;
        var self = this;
        var item = this.queue.shift();
        if (item.generation !== this.generation) {
            this._pumpQueue();
            return;
        }
        this.queueRunning = true;
        this._decode(item.key, item.url, item.page, item.generation, STRIP_CACHE_CAP, function(cancelFn) {
            self.queueActiveCancel = cancelFn;
        }).then(function(result) {
            if (item.generation === self.generation && item.onReady) item.onReady(result);
        }).catch(function(err) {
            if (item.generation === self.generation && err && err.message !== 'cancelled' && item.onError) item.onError(err);
        }).finally(function() {
            if (item.generation === self.generation) {
                self.queueRunning = false;
                self.queueActiveCancel = null;
                self._pumpQueue();
            }
        });
    };

    Media.prototype.prefetch = function(key, url, page) {
        this.prefetchMany([{key: key, url: url, page: page}]);
    };

    Media.prototype.prefetchMany = function(items) {
        this.stopPrefetch();
        if (!Array.isArray(items) || !items.length) return;
        var self = this, generation = this.generation;
        var count = 0;
        for (var i = 0; i < items.length && count < 3; i++) {
            var entry = items[i];
            if (!entry || !entry.key || !entry.url || this.cache.has(entry.key)
                    || (entry.page && entry.page.storage === 'video-frame')) continue;
            count++;
            (function(item) {
                var node = document.createElement('img');
                node.decoding = 'async'; node.draggable = false;
                self.prefetchNodes.add(node);
                node.onload = function() {
                    node.onload = node.onerror = null;
                    self.prefetchNodes.delete(node);
                    if (generation !== self.generation) return;
                    if (!self.cache.has(item.key)) {
                        self.cache.set(item.key, node);
                        self._trimCache(SINGLE_CACHE_CAP);
                    }
                };
                node.onerror = function() {
                    node.onload = node.onerror = null;
                    node.removeAttribute('src');
                    self.prefetchNodes.delete(node);
                };
                node.src = item.url;
            })(entry);
        }
    };

    Media.prototype.destroy = function() { this.stop(); this.cache.clear(); };
    root.BookshelfMedia = Media;
})(window);
