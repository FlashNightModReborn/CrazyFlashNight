import { createCodegen } from '@swf2es/codegen';
import { Avm1, Player, Scripting, builtinLibrary, playerglobalLibrary } from '@swf2es/player';
import { RenderView } from '@swf2es/player/scene';
import { setMixerMix } from './node_modules/@swf2es/player/dist/media/sounds.js';

// Executes only in the opaque-origin sandbox. A private MessagePort is the
// entire transport. No DOM key/pointer bindings, file host or ExternalInterface.
const catalog = new Map([
    ['movie_avp_1_14', [210,'e46dea3475e1f195abe51c4eb421f137852e65bece547bf24aab200f5ddfad93']],
    ['movie_avp_1_3', [171,'8d7b39980c588f06104fb017ae6da60e092b53c418fb167c22cf731bca47f2f5']],
    ['movie_avp_1_5', [239,'a09c50f3693faeb31c2ca23ac00c60c2ed7f58c3ba37c2cc6d2a677673619b49']],
    ['movie_avp_1_7', [344,'f264c656320dabd87e5251c551759084e90dbb4fd4fc8f0783c3dda5c4f239c8']],
    ['movie_gk_11_4', [191,'f59c49e26b47f2019307fc94fd3ec90d9c2438013fd5f74f51f5a2ce3ed42851']],
    ['movie_gk_15_5', [169,'a3e3409b2e665eb2123b26edc1fc654626fda89a87a1fc1885164dfd3c687315']],
    ['movie_gk_17_1', [156,'81a43da75f09397dd2a009c5daecaf7413322fbb52f7e70fb1f94b88a47dfdc6']],
    ['movie_gk_1_1', [214,'e0f882ef8c34598d449daa3fa5afb2101702d4bbe9ab094572413a44e6d4dedc']],
    ['movie_gk_21_4', [163,'2e417d4dabaabb93610772898ba52503f0a2a74c473f82ac85ce2dce9bee1db6']],
    ['movie_gk_21_5', [96,'206a3455572269a4b5d464b35d12126542befb632bb059f2b1df73a87007ebfb']],
    ['movie_gk_22_5', [143,'ec6458f3ae1317a54ec8673616b3d8a8701b595491b11d8fc47ceddd38c89eff']],
    ['movie_gk_24_1', [170,'8fd47e9425c9b1632975dbf20eb3acef08f29e8b1225e49ff6a71358af7b09eb']],
    ['movie_gk_8_2', [147,'2113a84f3d7b9d990f4b9b77d79dbe82de794fa6b9dc82c20cee990b438c5a73']],
    ['movie_gk_9_4', [109,'595bfba5d53ce484da3079c7d3aee0b72982620ef5641baeb64dfa401e8269b2']],
    ['故障转场', [19,'6fcceef08c8a4015a778a74749e2981272676f618acc4cadb2569f05bc76cfa8']],
    ['电子战过场', [102,'d5516d2f3df459607e8567180e5f6f76bc7a83a3b26e1900d29a6358a6b45a67']],
    ['前线基地过场动画_AS3', [674,'beca053f0dfee02c8bdf7a642f985cb901fe47da1284d33b4be0b53ac7533ca0']]
]);
const width = 1024, height = 576;
let port, player, view, dead = false, animation = 0;
const resources = new Set(), abort = new AbortController();
function release(value) {
    if (!resources.delete(value)) return;
    try { value.destroy(); } catch (e) { console.warn('stage motion cleanup', String(e.message || e).slice(0,120)); }
}
function own(value) {
    resources.add(value);
    if (dead) { release(value); throw Error('cancelled'); }
    return value;
}
function makePlayer(bytes,scripting,avm1) {
    const result=own(new Player(bytes,scripting,avm1));
    // Player now owns the VM; initialization failures before this point do not.
    resources.delete(scripting);resources.delete(avm1);
    return result;
}
function close() {
    if (dead) return;
    dead = true;
    abort.abort();
    cancelAnimationFrame(animation);
    // Last-created owner first: player/VM before renderer. One failure must
    // not abandon the remaining owners, including the speculative warm seed.
    for (const value of [...resources].reverse()) release(value);
    warm=null;player=null;view=null;
    if (port) { port.onmessage=null;port.close(); }
}
function fail(e) {
    if (dead) return;
    console.error('stage motion', e);
    port.postMessage({event:'failed', error:String(e.message || e).slice(0,120)});
    close();
}
async function load(url) {
    const res = await fetch(url, {credentials:'omit',redirect:'error',signal:abort.signal});
    if (!res.ok) throw Error('asset ' + res.status);
    return res.arrayBuffer();
}
const glitch = '故障转场';
const moviesBase = 'https://cfn-assets.local/movies/';
const movieUrl = name => moviesBase + encodeURIComponent(name) + '.swf';
let warm=null;
async function validated(name) {
    const bytes=await load(movieUrl(name));
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    if (Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('') !== catalog.get(name)[1])
        throw Error('digest');
    return new Uint8Array(bytes);
}
async function code() {
    return createCodegen(await WebAssembly.compile(await load('codegen.wasm')));
}
async function makeView() {
    const renderer=own(new RenderView({width,height,resolution:1,background:0,transparent:true}));
    await renderer.drawerReady;
    if (dead) throw Error('cancelled');
    renderer.samples=4;
    return renderer;
}
const options = {fileHost:null, navigate:null, onUncaught:fail};

// A hidden WebView can take longer to create its first GL context than the
// entire 19-frame transition. Prime this single silent first frame offstage.
// No host messages or audio, and no timeline advances until a matching play.
async function prime() {
    const [bytes,vm,renderer]=await Promise.all([validated(glitch),code(),makeView()]);
    if (dead) throw Error('cancelled');
    const avm=own(new Avm1(vm,{...options,url:movieUrl(glitch),base:moviesBase,audio:null,onUncaught:e=>{throw e;}}));
    avm.drawer=renderer;
    const seed=makePlayer(bytes,null,avm);
    try {
        await seed.start();
        if (dead || seed.root.currentFrame!==1) throw Error('warm clock');
        const pixels=readFrame(renderer,seed);
        return {seed,renderer,pixels};
    } catch (e) { release(seed);release(renderer);throw e; }
}
function prepare() {
    const cache = new Map();
    // Keep the speculative fetch set small. Other clips load on demand.
    for (const name of ['movie_gk_21_5','movie_gk_15_5']) cache.set(name,validated(name));
    warm = {seed:prime(),cache,vm:code()};
    // Failure of a speculative load cannot play an unverified SWF.
    Promise.all([warm.seed,warm.vm,...cache.values()]).catch(()=>{});
}
async function start({movie,volume,shadow,preview}) {
    if (!catalog.has(movie) || !Number.isInteger(volume) || volume<0 || volume>100) throw Error('request');
    const [frames] = catalog.get(movie);
    const film = movie === '前线基地过场动画_AS3';
    const prepared=warm;
    warm=null;
    if (prepared) {
        const primed = await prepared.seed.catch(()=>null);
        if (dead) return;
        if (primed) {
            view=primed.renderer;
            if (movie===glitch) {
                player=primed.seed;
                playMotion(frames,primed.pixels);
                return;
            }
            release(primed.seed);
        }
    }
    const [bytes,codegen]=await Promise.all([prepared?.cache.get(movie) || validated(movie),prepared?.vm || code()]);
    if (dead) return;
    const mix = {volume:volume/100,leftToLeft:1,leftToRight:0,rightToLeft:0,rightToRight:1};
    let scripting=null, avm1=null;
    if (film) {
        scripting = own(new Scripting(codegen, {...options,url:movieUrl(movie),base:moviesBase}));
        await scripting.loadLibraries([builtinLibrary,playerglobalLibrary]);
        if (dead) return;
        setMixerMix(scripting,mix);
        if (view) release(view);
        view = own(new RenderView({width:1280,height:720,resolution:1,background:0}));
        await view.drawerReady;
        if (dead) return;
        view.samples = 4;
        scripting.drawer = view;
        document.body.appendChild(view.canvas);
    } else {
        // FlashVars exist before onClipEvent(load). AVM1 compares these to true with ==.
        const parameters = movie === 'movie_gk_11_4' ? {'是否阴影':shadow === true ? '1' : '0'} : {};
        avm1 = own(new Avm1(codegen, {...options,url:movieUrl(movie),base:moviesBase,parameters,mixer:{mix,otherSounds:()=>0,stopAll:()=>{}}}));
        // The general's first-frame actions already apply 128% and y=-20.
        // Use Flash stage units, never fit his 800x480 header to the viewport.
        if (!view) view = await makeView();
        if (dead) return;
        avm1.drawer = view;
        if (preview===true) document.body.appendChild(view.canvas);
    }
    player = makePlayer(bytes, scripting, avm1);
    if (player.swf.frameCount !== frames || player.frameRate !== 30) throw Error('timeline');
    if (film) view.background = player.background;
    await player.start();
    if (dead) return;
    if (player.audio) player.audio.onBlocked = blocked => {
        if (blocked && volume && !dead) port.postMessage({event:'blocked'});
    };
    if (film) playFilm(frames);
    else playMotion(frames);
}
function playFilm(frames) {
    let last = 0, shown = 0;
    function paint(now) {
        if (dead) return;
        try {
            if (last) player.advance(Math.max(0,now-last));
            last = now;
            const frame = player.root.currentFrame;
            if (frame !== shown) {
                view.render(player.stage);
                if (!shown || frame === frames || frame-shown > 0 && Math.floor(shown/30)!==Math.floor(frame/30))
                    port.postMessage({event:'film',frame});
                shown = frame;
            }
            if (frame === frames && !player.root.playing) {
                port.postMessage({event:'ended',frame});
                close();
            } else animation=requestAnimationFrame(paint);
        } catch(e) { fail(e); }
    }
    animation=requestAnimationFrame(paint);
}
function readFrame(renderer,movie,buffer) {
    const gl=renderer.gl;
    const pixels = new Uint8Array(buffer || new ArrayBuffer(width*height*4));
    renderer.render(movie.stage);
    const fb = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fb);
    const err = gl.getError();
    if (err !== gl.NO_ERROR) throw Error('readback '+err);
    return pixels;
}
function playMotion(frames,readyPixels=null) {
    // A hidden WebView's animation callbacks are throttled. Advance only on
    // explicit host ticks, with a single transferable frame in flight.
    let index = 1;
    const gl = view.gl;
    function paint(target,buffer) {
        if (dead) return;
        try {
            while (index < target && index < frames) {
                player.tick();
                index++;
            }
            if (index === frames) {
                // An AVM1 root cannot remove its own host. Some exports retain the tail index.
                if (![0,frames].includes(player.root.currentFrame)) throw Error('unexpected tail');
                port.postMessage({event:'ended',frame:index});
                close();
                return;
            }
            if (player.root.currentFrame !== index || gl.isContextLost()) throw Error('motion-clock');
            const pixels = index===1 && readyPixels ? readyPixels : readFrame(view,player,buffer);
            readyPixels=null;
            port.postMessage({event:'frame',frame:index,pixels:pixels.buffer},[pixels.buffer]);
        } catch(e) { fail(e); }
    }
    port.onmessage = e => {
        if (e.data.event === 'tick') paint(e.data.target,e.data.pixels);
        else if (e.data.event === 'stop') close();
    };
    paint(1);
}
window.addEventListener('pagehide',close);
window.addEventListener('message', e => {
    if (port || e.source !== parent || e.origin !== 'https://overlay.local' || e.ports.length !== 1) return;
    port = e.ports[0];
    port.onmessage = e => { if (e.data.event === 'stop') close(); };
    if (e.data.event === 'prepare') {
        prepare();
        port.onmessage = m => {
            if (m.data.event === 'stop') { close();return; }
            if (m.data.event !== 'play') return;
            port.onmessage = e => { if (e.data.event === 'stop') close(); };
            start(m.data).catch(fail);
        };
    } else start(e.data).catch(fail);
});
