// #43. Only this parent has the WebView2 bridge. The player gets a private
// port, a catalog key and gain. It cannot become the keyboard/pointer owner.
var StageSwf = (function () {
    'use strict';
    var idle = null;
    function prepare() {
        if (!idle && !leaving && document.body) idle = create(null,null,null,null);
    }
    function create(parent, movie, volume, receive, shadow, preview) {
        if (!parent && movie && idle) {
            var ready=idle;
            idle=null;
            ready.play(movie,volume,receive,shadow);
            return ready;
        }
        var frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('allow', 'autoplay');
        frame.setAttribute('aria-hidden','true');
        frame.inert = true;
        frame.tabIndex = -1;
        frame.style.pointerEvents = 'none';
        frame.style.border = '0';
        if (preview===true) frame.style.cssText += ';width:100%;height:100%;';
        if (!parent) frame.style.cssText += ';position:absolute;left:-1100px;width:1024px;height:576px;';
        var channel = new MessageChannel(), port = channel.port1;
        port.onmessage = function (e) { if (port) receive(e.data); };
        frame.onload = function () {
            frame.onload = null;
            if (port) frame.contentWindow.postMessage(movie ? {movie:movie,volume:volume,shadow:shadow===true,preview:preview===true} : {event:'prepare'}, '*', [channel.port2]);
        };
        frame.src = 'https://cfn-assets.local/_swf2es/runner.html';
        (parent || document.body).appendChild(frame);
        return {
            play:function (key, gain, callback, shadows) {
                receive=callback;
                port.postMessage({event:'play',movie:key,volume:gain,shadow:shadows===true});
            },
            send:function (msg, transfer) { if (port) port.postMessage(msg,transfer); },
            stop:function () {
                if (!port) return;
                port.postMessage({event:'stop'});
                port.close();
                port = null;
                frame.onload = null;
                frame.remove();
            }
        };
    }

    var lastOrder=0, active, web = window.chrome && window.chrome.webview;
    function dispose() {
        var s = active;
        if (!s) return;
        active = null;
        if (s.player) s.player.stop();
        web.releaseBuffer(s.shared);
        if (!leaving) prepare();
    }
    function report(s, event, frame, error) {
        if (s === active) Bridge.send({type:'stageMotion',instance:s.id,event:event,frame:frame||0,
            error:event === 'failed' ? String(error||'').slice(0,96) : ''});
    }
    function motion(e) {
        var d = e.additionalData;
        if (!d || d.type !== 'stageMotion') return;
        // Shared buffers and ordinary messages use different delivery queues.
        // A stop or newer offer can arrive before an old buffer after a hidden
        // document wakes. Never start or displace a live player in that case.
        var shared=e.getBuffer();
        if (!Number.isSafeInteger(d.order) || d.order<=lastOrder || leaving) {
            web.releaseBuffer(shared);
            return;
        }
        lastOrder=d.order;
        dispose();
        var s=active={id:d.instance, order:d.order, data:d, shared:shared, last:0};
        report(s,'bound',0);
    }
    function play(s) {
        var d=s.data;
        var dest = new Uint32Array(s.shared);
        s.player = create(null,d.movie,d.volume,function (m) {
            if (s !== active) return;
            if (m.event !== 'frame') { report(s,m.event,m.frame,m.error); return; }
            if (!(m.pixels instanceof ArrayBuffer) || m.pixels.byteLength !== 1024*576*4
                || s.pixels || dest.length !== 1024*576) { report(s,'failed',0,'buffer'); return; }
            var src = new Uint32Array(m.pixels);
            // GL returns bottom-up premultiplied RGBA. HUD consumes top-down PArgb.
            for (var y=0; y<576; y++) {
                var dst = (575-y)*1024;
                for (var x=0; x<1024; x++) {
                    var v = src[y*1024+x];
                    dest[dst+x] = (v & 0xff00ff00) | ((v >> 16) & 255) | ((v & 255) << 16);
                }
            }
            s.pixels = m.pixels;
            s.last = m.frame;
            report(s,'frame',m.frame);
            // Prime the next transition while this movie runs. An immediate
            // replacement can use it without waiting for stop + a fresh GL context.
            // The glitch lasts only 600 ms. Creating a second GL context
            // during that burst can consume half its frames. Warm on dispose instead.
            if (m.frame===1 && d.movie!=='故障转场') prepare();
        },d.shadow);
    }
    if (web) {
        web.addEventListener('sharedbufferreceived',motion);
        Bridge.on('stageMotion',function (m) {
            var s=active;
            if (m.event==='stop' && Number.isSafeInteger(m.order)) lastOrder=Math.max(lastOrder,m.order);
            if (!s || s.id !== m.instance || s.order !== m.order) return;
            if (m.event==='stop') { dispose(); return; }
            if (m.event==='play' && !s.player) {
                try { play(s); } catch (err) { report(s,'failed',0,err.message); }
                return;
            }
            if (s.pixels && m.event === 'tick' && m.target > s.last) {
                s.player.send({event:'tick',target:m.target,pixels:s.pixels},[s.pixels]);
                s.pixels = null;
            }
        });
        var leaving=false;
        window.addEventListener('load',prepare,{once:true});
        window.addEventListener('pagehide',function () {
            leaving=true;
            dispose();
            if (idle) idle.stop();
            idle=null;
        });
    }
    return { create:create };
})();
