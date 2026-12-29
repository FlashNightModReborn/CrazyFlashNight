// #43. The scene chooses an approved film, never a URL. PanelHost owns the actual close.
(function () {
    'use strict';
    var active = null;

    function send(s, reason, key) {
        if (s !== active) return;
        Bridge.send({ type: 'panel', panel: 'stage-film', cmd: 'filmEvent',
            panelInstanceId: s.data.panelInstanceId, presentationId: s.data.presentationId,
            reason: reason, keyCode: key || 0 });
    }
    function stop(s) {
        clearTimeout(s.deadline);
        clearTimeout(s.quiet);
        document.removeEventListener('keydown', s.keydown, true);
        window.removeEventListener('pagehide', s.pagehide);
        if (s.player) s.player.stop();
        s.root.textContent = '';
    }
    function cleanup() {
        var s = active;
        active = null;
        if (s && !s.done) stop(s);
    }
    function finish(s, reason, key) {
        if (!s || s !== active || s.done) return;
        s.done = true;
        try { stop(s); } finally { send(s, reason, key); }
    }
    function open(root, data) {
        cleanup();
        if (!data || data.film !== 'frontline-record' || data.v !== 1 ||
            !data.panelInstanceId || !data.presentationId || !Number.isInteger(data.volume)
            || data.volume < 0 || data.volume > 100) return false;
        var s = active = { root: root, data: data, done: false, presented: false };
        var skip = document.createElement('button');
        skip.className = 'stage-film-skip';
        var keyName = data.keyCode >= 48 && data.keyCode <= 90 ? String.fromCharCode(data.keyCode) + ' / ' : '';
        skip.textContent = keyName + 'Enter / Esc  跳过';
        skip.onclick = function () { finish(s, 'skip', 0); };
        function live() { return active === s && !s.done; }
        function watch(ms) {
            clearTimeout(s.deadline);
            s.deadline = setTimeout(function () { finish(s, 'failed'); }, ms);
        }
        function presented() {
            if (!live() || s.presented) return;
            s.presented = true;
            send(s, 'presented');
            watch(6000);
            s.quiet = setTimeout(function () { if (live()) skip.dataset.quiet = '1'; }, 3000);
        }
        s.keydown = function (e) {
            if (!live() || e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
            var code = e.keyCode;
            if (code !== 13 && code !== 27 && code !== data.keyCode) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.repeat) return; // never skip on the same held interaction that picked up the file
            finish(s, 'skip', code);
        };
        s.pagehide = function () { finish(s, 'failed'); };
        window.addEventListener('pagehide', s.pagehide);
        document.addEventListener('keydown', s.keydown, true);
        watch(10000);
        s.player = StageSwf.create(root,'前线基地过场动画_AS3',data.volume,function (m) {
            if (!live()) return;
            if (m.event === 'film' && m.frame > (s.frame || 0)) {
                s.frame = m.frame;
                presented();
                watch(6000);
            } else if (m.event === 'ended') {
                finish(s, m.frame === 674 && s.frame === 674 ? 'ended' : 'failed');
            } else if (m.event === 'failed' || m.event === 'blocked') {
                console.warn('stage-film', m.event, m.error || '');
                finish(s,'failed');
            }
        });
        root.appendChild(skip);
    }
    Panels.register('stage-film', {
        create: function () {
            var root = document.createElement('div');
            root.className = 'stage-film';
            return root;
        },
        onOpen: open, onRebind: open, onClose: cleanup, onForceClose: cleanup,
        onRequestClose: function (reason) { finish(active, 'skip', reason === 'escape' ? 27 : 0); }
    });
})();
