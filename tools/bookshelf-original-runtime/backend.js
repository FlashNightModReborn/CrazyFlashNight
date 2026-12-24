import {createCodegen} from '@swf2es/codegen';
import {Avm1, Player, bindActivation, bindKeyboard, bindTextInput} from '@swf2es/player';
import {RenderView} from '@swf2es/player/scene';
import {createOriginalStorage} from '../../launcher/web/modules/bookshelf/original/storage.js';
import {ownAudioContexts} from './audio-owner.js';
export {createOriginalStorage};

const ROOT = 'https://cf7-originals.local/swf2es/';
export async function mountOriginal({data, info, session, container, onError, onBack, signal, isPaused = () => false}) {
    let player, avm1, view, audio, storage, raf = 0, disposed = false, paused = true, busy = 0, last = 0;
    let failed = false, storageFailed = false, closeResult;
    const unbind = [], menu = document.createElement('div');
    const fail = (code) => { if (!failed && !disposed) { failed = true; onError(code); } };
    const live = () => { if (disposed || signal.aborted) throw new Error('session_expired'); };
    const dispose = ({save = true} = {}) => {
        if (disposed) return closeResult || Promise.resolve({error:storageFailed ? 'storage_unavailable' : undefined});
        disposed = true;
        let cleanupFailed = false;
        const attempt = action => { try { action(); } catch { cleanupFailed = true; } };
        attempt(() => cancelAnimationFrame(raf));
        for (const release of unbind.splice(0).reverse()) attempt(release);
        attempt(() => menu.remove());
        if (!save) attempt(() => storage?.close());
        // saveSharedObjects/destroy is not a durable receipt. The adapter reports every rejected write.
        attempt(() => player?.setActive(false));
        // setActive applies on a microtask; destroy can stop it before that task runs.
        attempt(() => avm1?.releaseKeys()); attempt(() => player?.destroy());
        let closing;
        attempt(() => storage?.close()); attempt(() => { closing = audio?.close(); }); attempt(() => view?.destroy());
        attempt(() => container.replaceChildren());
        const result = () => ({error:storageFailed ? 'storage_unavailable' : cleanupFailed ? 'cleanup_failed' : undefined});
        closeResult = Promise.resolve(closing).then(result, () => { cleanupFailed = true; return result(); });
        return closeResult;
    };
    const abort = () => dispose({save:false});
    signal.addEventListener('abort', abort, {once:true});
    unbind.push(() => signal.removeEventListener('abort', abort));
    try {
        if (info.chapter !== 1 || info.language !== 'cn' || info.backends?.swf2es !== 'candidate') throw new Error('backend_unqualified');
        let browserStorage;
        try { browserStorage = window.localStorage; } catch { throw new Error('storage_unavailable'); }
        storage = createOriginalStorage({storage:browserStorage, documentPath:location.pathname, session,
            onFailure:code => { storageFailed = true; fail(code); }});
        audio = ownAudioContexts(window, true, fail);
        const [manifestResponse, compilerResponse] = await Promise.all([
            fetch(ROOT + 'manifest.json', {signal, cache:'no-store'}), fetch(ROOT + 'codegen.wasm', {signal, cache:'no-store'})
        ]);
        if (!manifestResponse.ok || !compilerResponse.ok) throw new Error('backend_unavailable');
        const manifest = await manifestResponse.json(), bytes = new Uint8Array(data);
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2,'0')).join('');
        if (manifest.version !== '0.1.66' || digest !== manifest.movieSha256 || digest !== info.movieSha256
                || !/^[0-9a-f]{64}$/.test(manifest.moduleKey)) throw new Error('backend_identity_mismatch');
        const codegen = await createCodegen(await WebAssembly.compile(await compilerResponse.arrayBuffer())); live();
        let hits = 0, missed = false;
        const moduleCache = {holdsAvm1:true, minBytes:0,
            get:async key => {
                if (key !== manifest.moduleKey) { missed = true; fail('aot_module_missing'); return undefined; }
                hits++; return {module:'', log:'', lengths:[0,0], url:ROOT + 'cf1-cn.mjs'};
            }, put:async () => {}, delete:async () => { missed = true; fail('aot_module_invalid'); }};
        avm1 = new Avm1(codegen, {url:info.movieIdentityUrl, base:info.baseUrl, storage, moduleCache,
            navigate:null, fileHost:null, sendToUrl:false, fsCommand:() => {}, onUncaught:() => fail('script_failed'),
            // CF1 is self-contained. The Host still rejects every unlisted URL as a second boundary.
            fetch:async () => { throw new Error('resource_denied'); }});
        player = new Player(bytes, null, avm1);
        const canvas = document.createElement('canvas'); canvas.tabIndex = 0;
        canvas.style.cssText = 'display:block;outline:none';
        container.replaceChildren(canvas);
        const resize = () => { const scale = Math.min(container.clientWidth/player.width, container.clientHeight/player.height);
            canvas.style.width = player.width*scale + 'px'; canvas.style.height = player.height*scale + 'px'; };
        const observer = new ResizeObserver(resize); observer.observe(container); resize();
        unbind.push(() => observer.disconnect());
        view = new RenderView({canvas, width:player.width, height:player.height, background:player.background, drawer:'gpu'});
        view.setViewport(player.originX, player.originY, player.width, player.height);
        avm1.drawer = view;
        await player.start(); live();
        if (!hits || missed || failed) throw new Error('aot_module_missing');
        const textInput = bindTextInput(player, canvas, container);
        let inputs = [];
        const bindInputs = () => { if (!inputs.length) { inputs.push(bindKeyboard(player, container)); inputs.push(view.bindPointer(player)); } };
        const releaseInputs = () => {
            let failure;
            for (const release of inputs.splice(0)) { try { release(); } catch (error) { failure = error; } }
            for (let button = 0; button < 3; button++) {
                try { player.pointer?.handle('up', {x:-1,y:-1,button,buttons:0,canceled:true}); } catch (error) { failure = error; }
            }
            if (failure) throw failure;
        };
        unbind.push(releaseInputs, () => textInput.destroy(), bindActivation(player, window, container));
        player.setActive(false);
        const key = event => { if (event.code === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onBack(); }
            else if (!paused) player.audio?.resume?.(); };
        container.addEventListener('keydown', key, true); unbind.push(() => container.removeEventListener('keydown', key, true));
        const closeMenu = () => menu.remove();
        const closeOutsideMenu = event => { if (!menu.contains(event.target)) closeMenu(); };
        const showMenu = event => {
            event.preventDefault(); if (paused || disposed) return;
            const box = canvas.getBoundingClientRect(), x = (event.clientX-box.left)/box.width*player.width + player.originX;
            const y = (event.clientY-box.top)/box.height*player.height + player.originY;
            menu.replaceChildren(); menu.style.cssText = 'position:fixed;z-index:2;background:#222;color:white;padding:4px;max-height:90%;overflow:auto';
            menu.style.left = Math.min(event.clientX, innerWidth-180) + 'px'; menu.style.top = Math.min(event.clientY, innerHeight-160) + 'px';
            for (const item of player.contextMenu({x,y,button:2,buttons:0})) {
                const button = document.createElement('button'); button.textContent = (item.checked ? '✓ ' : '') + item.caption;
                button.disabled = !item.enabled; button.style.cssText = 'display:block;width:100%;text-align:left';
                button.onclick = () => { closeMenu(); if (!disposed && !paused) item.select(); }; menu.appendChild(button);
            }
            document.body.appendChild(menu);
        };
        canvas.addEventListener('contextmenu', showMenu); window.addEventListener('pointerdown', closeOutsideMenu);
        unbind.push(() => {canvas.removeEventListener('contextmenu', showMenu);window.removeEventListener('pointerdown', closeOutsideMenu);});
        const draw = () => { textInput.sync(); view.background = player.background; view.highlight = player.focusHighlight(); view.render(player.stage); };
        const frame = now => {
            if (disposed || signal.aborted || failed || paused) return;
            try { const started = performance.now(); player.advance(last ? now-last : 1000/player.frameRate, busy); last = now; draw(); busy = performance.now()-started; }
            catch { fail('script_failed'); return; }
            raf = requestAnimationFrame(frame);
        };
        draw();
        const pause = async () => {
                if (disposed) return; paused = true; cancelAnimationFrame(raf);
                let failure;
                for (const action of [releaseInputs, () => player.setActive(false), () => avm1.releaseKeys(), closeMenu]) {
                    try { action(); } catch (error) { failure = error; }
                }
                try { await audio.pause(); } catch (error) { failure = error; }
                if (failure) throw failure;
        };
        return {dispose, pause,
            // Read-only local diagnostics; not a parent message or native Host capability.
            inspectLifecycle() { return {disposed, paused, keysDown:[1,2,4,37,38,39,40,69,82].filter(code => avm1.input.keyIsDown(code))}; },
            async play() {
                live(); if (failed) throw new Error('player_failed');
                if (isPaused()) return pause();
                await audio.play(); live(); if (isPaused()) return pause();
                paused = false; last = 0; bindInputs(); player.setActive(true); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); canvas.focus();
            }
        };
    } catch (error) { const result = await dispose({save:false}); if (result.error) throw new Error(result.error); throw error; }
}
