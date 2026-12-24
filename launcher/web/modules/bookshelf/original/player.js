/* Fixed, isolated document. The Host owns its closed local resource set and unchanged CSP. */
(function() {
    'use strict';
    var CHANNEL = 'bookshelf-original.v1', ORIGIN = 'https://cf7-originals.local';
    var parentOrigin = 'https://overlay.local', parts = location.hash.slice(1).split('/'), session = parts[0];
    var backend = parts.length === 1 ? 'ruffle' : parts[1], player, initializing, ready = false, disposed = false, poll, automaticPause = false, userPaused = false;
    var controller = new AbortController(), operation = Promise.resolve(), closeOperation = Promise.resolve(), closeError;
    function report(state, error) { parent.postMessage({channel:CHANNEL, session:session, backend:backend, state:state, error:error}, parentOrigin); }
    if (parent === window || location.origin !== ORIGIN || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(session)
            || parts.length > 2 || !['ruffle','swf2es'].includes(backend)) return;
    function dispose(save) {
        if (disposed) return closeOperation; disposed = true; clearInterval(poll);
        // Normal close may attempt a synchronous save. Revocation may not; neither is a durable receipt.
        var closing = [], pending = initializing, owned = player; player = null;
        try { if (owned) closing.push(Promise.resolve(owned.dispose({save:save !== false}))); }
        catch (error) { closeError = 'cleanup_failed'; }
        controller.abort();
        if (pending) closing.push(Promise.resolve(pending).then(function(late) { return late?.dispose({save:false}); }, function(error) {
            if (error?.message === 'cleanup_failed' || error?.message === 'storage_unavailable') return {error:error.message};
        }));
        closeOperation = Promise.allSettled(closing).then(function(results) {
            for (var result of results) {
                if (result.status === 'rejected') closeError = closeError || 'cleanup_failed';
                else if (result.value?.error) closeError = result.value.error;
            }
            if (closeError) report('error', closeError);
        });
        return closeOperation;
    }
    function fail(error) { if (disposed) return; report('error', error); dispose(false); }
    async function manifest() {
        var response = await fetch('/session/' + session + '/manifest.json', {cache:'no-store',signal:controller.signal});
        if (!response.ok) throw new Error('content_unavailable');
        var info = await response.json(), chapter = info.chapter, language = info.language;
        if (!Number.isInteger(chapter) || chapter < 1 || chapter > 6 || !['cn','en'].includes(language)
                || (chapter === 1 && language !== 'cn') || info.swfFileName !== 'cf' + chapter + '-' + language + '.swf'
                || info.movieUrl !== ORIGIN + '/session/' + session + '/movie.swf'
                || info.baseUrl !== ORIGIN + '/session/' + session + '/exes/') throw new Error('invalid_content');
        if (backend === 'swf2es' && (info.movieIdentityUrl !== ORIGIN + location.pathname.replace(/player\.html$/, info.swfFileName)
                || info.backends?.swf2es !== 'candidate')) throw new Error('backend_unqualified');
        return info;
    }
    function control(action) {
        operation = operation.then(async function() {
            if (disposed || !player) return;
            if (action === 'pause') { await player.pause(); if (!disposed) report('paused'); }
            else if (action === 'play') {
                await manifest(); if (disposed) return;
                var paused;
                do { paused = wantsPause(); await (paused ? player.pause() : player.play()); if (disposed) return; }
                while (paused !== wantsPause());
                report(paused ? 'paused' : 'playing');
            }
        }).catch(function(error) { fail(error.message || 'player_failed'); });
    }
    window.addEventListener('message', function(event) {
        var data = event.data;
        if (event.source !== parent || event.origin !== parentOrigin || !data || data.channel !== CHANNEL || data.session !== session) return;
        if (data.action === 'dispose') { dispose(true).then(function() { report('disposed', closeError); }); return; }
        if (disposed) return;
        if (data.action === 'pause' || data.action === 'play') { automaticPause = false; userPaused = data.action === 'pause'; if (ready) control(data.action); }
    });
    window.addEventListener('pagehide', function() { dispose(true); });
    window.addEventListener('blur', function() { if (!disposed && !userPaused) { automaticPause = true; if (ready) control('pause'); } });
    window.addEventListener('focus', function() { if (automaticPause && !userPaused) { automaticPause = false; if (ready) control('play'); } });
    function wantsPause() { return automaticPause || userPaused || document.visibilityState === 'hidden'; }
    document.addEventListener('visibilitychange', function() {
        if (disposed) return;
        if (document.visibilityState === 'hidden') { automaticPause = true; if (ready) control('pause'); }
        else if (document.hasFocus() && automaticPause && !userPaused) { automaticPause = false; if (ready) control('play'); }
    });
    async function load() {
        try {
            var info = await manifest(), movie = await fetch(info.movieUrl, {cache:'no-store',signal:controller.signal});
            if (!movie.ok) throw new Error('content_unavailable');
            var data = await movie.arrayBuffer();
            if (disposed) return;
            if (data.byteLength < 8 || data.byteLength > 24 * 1024 * 1024) throw new Error('invalid_content');
            if (backend === 'swf2es') {
                var runtime = await import('/swf2es/backend.js');
                if (disposed) return;
                initializing = runtime.mountOriginal({data:data, info:info, session:session,
                    container:document.getElementById('stage'), signal:controller.signal, onError:fail,
                    isPaused:wantsPause, onBack:function() { report('back'); }});
                var mounted = await initializing; initializing = null;
                if (disposed) { await mounted.dispose({save:false}); return; }
                player = mounted;
            } else {
                window.RufflePlayer = {config:{autoplay:'on', unmuteOverlay:'hidden', splashScreen:false, contextMenu:'on',
                    allowScriptAccess:false, allowNetworking:'internal', openUrlMode:'deny', showSwfDownload:false,
                    scale:'showAll', forceScale:true, letterbox:'on', logLevel:'warn', deviceFontRenderer:'canvas',
                    backgroundExecutionMode:'none', publicPath:ORIGIN + '/ruffle/'}};
                var script = document.createElement('script'); script.src = ORIGIN + '/ruffle/ruffle.js';
                await new Promise(function(resolve, reject) { script.onload = resolve; script.onerror = reject; document.head.appendChild(script); });
                if (disposed) return;
                var element = window.RufflePlayer.newest().createPlayer();
                player = {pause:function() {element.ruffle().suspend();}, play:function() {element.ruffle().resume();},
                    dispose:function() {try {element.ruffle().suspend();} finally {element.remove();}}};
                document.getElementById('stage').replaceChildren(element);
                var ruffle = player;
                initializing = element.ruffle().load({data:data, swfFileName:info.swfFileName, base:info.baseUrl}).then(function() { return ruffle; });
                await initializing; initializing = null;
            }
            if (disposed) { await player?.dispose({save:false}); player = null; return; }
            await manifest();
            var appliedPause;
            do {
                appliedPause = wantsPause(); await (appliedPause ? player.pause() : player.play());
                if (disposed) return;
            } while (appliedPause !== wantsPause());
            ready = true; report(appliedPause ? 'paused' : 'playing');
            // Existing read-only lease recheck includes account/permission revocation. It is not per-write Steam authorization.
            poll = setInterval(function() { manifest().catch(function() { fail('content_unavailable'); }); }, 2000);
        } catch (error) { if (!disposed) fail(error.message || 'player_failed'); }
    }
    load();
})();
