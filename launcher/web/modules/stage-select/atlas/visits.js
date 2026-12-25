import { managed } from './pool.js';
import * as T from '../../../assets/stage-diorama/base-gate/vendor/three.module.js';
import { rights, navigatorFor } from './reader.js';
const layer = 6;
function release(group) {
    const items = new Set();
    group.traverse((o) => {
        if (o.isMesh) {
            items.add(o.geometry);
            if (o.isInstancedMesh) o.dispose();
            for (const m of [].concat(o.material)) {
                items.add(m);
                if (m.map) items.add(m.map);
            }
        }
    });
    for (const item of items) {
        item.dispose();
        if (item.isTexture && !managed(item)) item.source?.data?.close?.();
    }
}
function ground(root, theme) {
    root.updateMatrixWorld(true);
    const b = new T.Box3().setFromObject(root),
        s = b.getSize(new T.Vector3()),
        c = b.getCenter(new T.Vector3());
    const geo = new T.PlaneGeometry(1, 1);
    const surface = new T.ShaderMaterial({
        uniforms: {
            ext: { value: new T.Vector2(s.x, s.z) },
            tint: { value: new T.Color({ F: 0x35404a, I: 0x493931, D: 0x494034, B: 0x30404a }[theme]) }
        },
        vertexShader:
            'varying vec2 st;void main(){st=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: [
            'uniform vec2 ext;uniform vec3 tint;varying vec2 st;',
            'void main(){float k=max(ext.x,ext.y);vec2 xy=st*28.*k;vec2 d=abs(xy)-ext*.5;',
            'float edge=length(max(d,vec2(0.)))+min(max(d.x,d.y),0.);',
            'float ambient=.21+.89*exp(-2.0*length(xy/k));float shadow=smoothstep(-.012,.115,edge/k);',
            'vec2 u=xy/k*18.;vec2 gr=abs(fract(u-.5)-.5)/max(fwidth(u),vec2(.00001));float tick=1.-min(1.,min(gr.x,gr.y));',
            'float grain=fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9898,78.233)))*43758.5453);',
            'float rim=1.-smoothstep(.0007,.0021,abs(edge/k-.017));',
            'gl_FragColor=vec4(tint*(.15+.85*shadow)*ambient*(1.+.12*tick+.083*grain)+vec3(.047,.033,.018)*rim,1.);',
            '#include <colorspace_fragment>',
            '}'
        ].join('\n'),
        side: T.DoubleSide
    });
    const mat = new T.Mesh(geo, surface);
    mat.rotation.x = -Math.PI / 2;
    mat.position.set(c.x, b.min.y - 0.002, c.z);
    mat.scale.setScalar(Math.max(s.x, s.z) * 28);
    mat.raycast = () => {};
    mat.layers.set(layer);
    root.add(mat);
}
export function visits(code, root, config, manifest, api, load) {
    const cache = new Map(),
        pending = new Map(),
        host = new T.Group();
    let active = '',
        current = null,
        home = null,
        gen = 0,
        dead = false,
        requested = '',
        saved = null,
        wake = 0,
        security = 0;
    host.name = 'ObservationRooms';
    root.add(host);
    const low = (navigator.deviceMemory || 8) <= 4;
    const limit = (low ? 34 : 82) * 1048576;
    Object.assign(api, {
        way: '',
        viewList: [],
        sceneBusy: false,
        sceneError: '',
        destination: '',
        isolated: false,
        roomCache: [],
        roomBytes: 0
    });
    const routes = (id) => manifest.routes[id] || [];
    const access = (id) => {
        const v = rights(id);
        return routes(id).filter((r) => v >= (r.after ? 2 : 1));
    };
    api.listFor = access;
    api.unlockHint = (id) => rights(id) === 1 && routes(id).some((r) => r.after);
    const key = (r) => r?.model?.file || '';
    function visibility(next) {
        current = next;
        api.way = next?.id || '';
        api.isolated = !!next?.section;
        for (const [id, v] of cache) v.group.visible = !!next && id === key(next);
    }
    function prune() {
        let bytes = [...cache.values()].reduce((a, r) => a + r.bytes, 0);
        for (const [id, v] of cache) {
            if (cache.size <= (low ? 1 : 2) && bytes <= limit) break;
            if (id === key(current) || id === requested || id === key(saved?.current)) continue;
            v.group.removeFromParent();
            release(v.group);
            cache.delete(id);
            bytes -= v.bytes;
        }
        api.roomCache = [...cache.keys()];
        api.roomBytes = bytes;
    }
    function cancel(keep = '') {
        clearTimeout(wake);
        for (const [k, t] of pending)
            if (k !== keep) {
                t.abort.abort();
                pending.delete(k);
            }
    }
    function change(id) {
        const lvl = rights(id);
        if (id !== active || lvl !== security) {
            gen++;
            cancel();
            requested = '';
            api.destination = '';
            api.sceneBusy = false;
            api.sceneError = '';
            visibility(null);
            home = null;
            active = id;
            security = lvl;
            api.viewList = access(id);
            prune();
            if (!id) {
                api.undock?.();
                saved = null;
            }
            if (id && lvl && !low && !navigator.connection?.saveData) {
                const first = api
                    .listFor(id)
                    .find((r) => r.model && r.section && r.estimate > 0 && r.estimate <= 25 * 1048576);
                if (first)
                    wake = setTimeout(() => {
                        if (
                            !dead &&
                            id === active &&
                            !current &&
                            !api.sceneBusy &&
                            !api.pending &&
                            !document.hidden &&
                            !saved
                        )
                            api.prime(first.id);
                    }, 1150);
            }
        }
        api.notify?.();
        return current;
    }
    async function acquire(rec, background = false) {
        if (!rec?.model) return;
        const k = key(rec);
        if (cache.has(k)) {
            const x = cache.get(k);
            cache.delete(k);
            cache.set(k, x);
            return;
        }
        if (pending.has(k)) {
            if (!background) pending.get(k).background = false;
            return pending.get(k).job;
        }
        const abort = new AbortController(),
            sig = abort.signal;
        const job = load(rec.model, background, sig)
            .then((g) => {
                if (dead || sig.aborted) {
                    release(g);
                    throw new DOMException('Superseded', 'AbortError');
                }
                const m = rec.model;
                g.traverse((o) => {
                    if (!o.isMesh) return;
                    o.raycast = () => {};
                    o.userData.room = k;
                    if (rec.section) o.layers.set(layer);
                    if (o.material?.map) o.material.map.anisotropy = 4;
                    if (rec.section) o.material.fog = false;
                });
                if (rec.section) ground(g, code);
                g.position.fromArray(m.origin);
                g.scale.setScalar(m.scale);
                g.rotation.y = ((m.yaw || 0) * Math.PI) / 180;
                g.visible = false;
                g.name = 'Space_' + k;
                host.add(g);
                g.updateMatrixWorld(true);
                cache.set(k, { group: g, bytes: rec.estimate || 8388608 });
                prune();
            })
            .finally(() => {
                if (pending.get(k)?.abort === abort) pending.delete(k);
            });
        pending.set(k, { abort, job, background });
        return job;
    }
    api.prime = (k) => {
        if (dead || saved || api.sceneBusy || document.hidden || !active) return;
        const r = access(active).find((w) => w.id === k);
        if (!r || !r.model || pending.size || navigator.connection?.saveData) return;
        acquire(r, true).catch((e) => {
            if (e.name !== 'AbortError') console.warn('[stage-select] room prefetch', k, e);
        });
    };
    api.visit = async (k) => {
        if (dead || !active || saved || globalThis.StageSelectCameraEditor?.isOpen()) return false;
        const stage = active,
            rec = k ? access(stage).find((r) => r.id === k) : null;
        if (k && !rec) return false;
        const token = ++gen;
        if (api.sceneError) config.clearDetailWarning?.();
        if (!home) home = config.artSnapshot?.();
        const target = rec?.pose || home;
        if (!target) return false;
        cancel(key(rec));
        requested = key(rec);
        api.destination = k;
        api.sceneError = '';
        api.sceneBusy = true;
        api.notify();
        try {
            await acquire(rec);
            if (dead || stage !== active || token !== gen || (k && !access(stage).includes(rec))) return false;
            config.resetSubarea?.();
            visibility(rec);
            config.artJump(stage, target);
            config.artRefresh?.();
            api.reveal();
            if (!rec) home = null;
            return true;
        } catch (e) {
            if (token === gen && !dead && e.name !== 'AbortError') {
                api.sceneError = String(e);
                api.warn(stage + '/' + k, e, () => api.visit(k));
            }
            return false;
        } finally {
            if (token === gen && !dead) {
                requested = '';
                api.destination = '';
                api.sceneBusy = false;
                prune();
                api.notify();
            }
        }
    };
    api.syncRights = (id) => {
        if (id !== active || security === rights(id)) return;
        const entry = home;
        change(id);
        if (entry) config.artJump?.(id, entry);
        config.artApply?.();
        config.artRefresh?.();
    };
    api.leaveRoom = () => {
        ++gen;
        cancel();
        api.sceneBusy = false;
        requested = '';
        api.destination = '';
        api.sceneError = '';
        home = null;
        visibility(null);
        api.notify();
    };
    api.beginTour = () => {
        if (dead || !active) return;
        ++gen;
        cancel();
        api.sceneBusy = false;
        requested = '';
        api.destination = '';
        saved = { active, current, home };
        api.notify();
    };
    api.resumeTour = () => {
        const r = saved;
        saved = null;
        if (!r || dead || StageSelectCore.state._selectedStageId !== r.active) return;
        change(r.active);
        if (r.current && !access(r.active).includes(r.current)) return;
        home = r.home;
        visibility(r.current);
        api.notify();
    };
    config.artLayer = (camera) => {
        camera.layers.set(api.isolated ? layer : 0);
    };
    config.artStopVisits = () => {
        document.removeEventListener('visibilitychange', onHidden);
        dead = true;
        ++gen;
        cancel();
        api.closeDock();
        host.removeFromParent();
        for (const v of cache.values()) release(v.group);
        cache.clear();
        api.roomCache = [];
        api.roomBytes = 0;
        api.way = '';
        api.isolated = false;
        api.sceneBusy = false;
        api.viewList = [];
        saved = null;
    };
    const onHidden = () => {
        if (document.hidden) {
            clearTimeout(wake);
            for (const [k, row] of pending)
                if (row.background) {
                    row.abort.abort();
                    pending.delete(k);
                }
        }
    };
    document.addEventListener('visibilitychange', onHidden);
    navigatorFor(api, config);
    return change;
}
