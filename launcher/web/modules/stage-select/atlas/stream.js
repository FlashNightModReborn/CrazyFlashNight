import { rights } from './reader.js';
import { managed } from './pool.js';
import * as T from '../../../assets/stage-diorama/base-gate/vendor/three.module.js';
import { warmer } from './warm.js';
export function bindMotion(config, renderer, render, onChange, hooks, viewport) {
    if (!config.artFrame) return;
    let stop = 0,
        previous = 0,
        run = 0,
        ratio = 1,
        prevPose = '',
        frame = 0;
    const state = config.atlas;
    state.ratio = 1;
    config.artTexture = (tex) => {
        if (!renderer.getContext().isContextLost()) renderer.initTexture(tex);
    };
    function resolution(value) {
        if (ratio === value) return;
        ratio = state.ratio = value;
        renderer.setPixelRatio(value);
        const [w, h] = viewport();
        hooks.resize?.(Math.round(w * ratio), Math.round(h * ratio));
    }
    function settle() {
        stop = 0;
        run = 0;
        if (ratio !== 1 && !document.hidden && !renderer.getContext().isContextLost()) {
            resolution(1);
            render();
            if (onChange) onChange();
        }
    }
    config.artRefresh = () => {
        if (frame || document.hidden) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            if (!renderer.getContext().isContextLost()) {
                render();
                if (onChange) onChange();
            }
        });
    };
    config.artMotion = (camera, span) => {
        const key = camera.position.toArray().join() + '/' + camera.quaternion.toArray().join() + '/' + span;
        if (key === prevPose) return;
        prevPose = key;
        const now = performance.now();
        run = now - previous < 95 ? run + 1 : 1;
        previous = now;
        if (run > 2 && config.miniCode !== 'I') {
            const target = config.miniCode === 'D' && span < 24 ? 1 : 0.75;
            resolution(target);
            clearTimeout(stop);
            stop = setTimeout(settle, 145);
        }
    };
    function resume() {
        if (!document.hidden) settle();
    }
    document.addEventListener('visibilitychange', resume);
    config.artFinish = () => {
        document.removeEventListener('visibilitychange', resume);
        if (ratio !== 1 && !renderer.getContext().isContextLost()) resolution(1);
        state.ratio = 1;
        clearTimeout(stop);
        if (frame) cancelAnimationFrame(frame);
        config.artRefresh = () => {};
        config.artRelease?.();
        config.artExtras?.();
    };
}
const meshList = (obj) => {
    const meshes = [];
    obj.traverse((o) => {
        if (o.isMesh) meshes.push(o);
    });
    return meshes;
};
export function release(data) {
    if (!data) return;
    const gs = new Set(),
        ms = new Set(),
        ts = new Set();
    data.traverse((o) => {
        if (!o.isMesh) return;
        if (o.isInstancedMesh) o.dispose();
        gs.add(o.geometry);
        for (const m of [].concat(o.material || [])) {
            ms.add(m);
            for (const v of Object.values(m)) if (v?.isTexture) ts.add(v);
        }
    });
    for (const m of ms) m.dispose();
    for (const g of gs) g.dispose();
    for (const t of ts) {
        t.dispose();
        if (!managed(t)) t.source?.data?.close?.();
    }
}
export function stream(code, root, config, sites, objects, load, prepare, api, manifest) {
    config.miniCode = code;
    api.streaming = true;
    api.pending = 0;
    api.upgraded = [];
    api.faults = [];
    api.released = 0;
    const list = [],
        lazy = [],
        memo = new Map(),
        frustum = new T.Frustum(),
        viewMatrix = new T.Matrix4();
    let disposed = false,
        stamp = 0,
        action = '',
        last = '',
        timer = 0,
        queue = [],
        workers = 0;
    root.updateMatrixWorld(true);
    for (let i = 0; i < sites.length; i++) {
        const s = sites[i],
            o = objects[i];
        if (!s.overview && !s.lazy) continue;
        const item = { s, o, id: s.id, near: null, show: false, touched: 0, want: false, busy: false };
        if (s.lazy) lazy.push(item);
        else {
            item.bounds = new T.Box3().setFromObject(o).expandByScalar(0.02);
            if (s.blocks?.length) {
                item.blocks = s.blocks.map((b) =>
                    new T.Box3(new T.Vector3().fromArray(b), new T.Vector3().fromArray(b, 3)).applyMatrix4(
                        o.matrixWorld
                    )
                );
                for (const b of item.blocks) item.bounds.union(b);
            }
            item.low = meshList(o).map((n) => ({ n, mat: n.material, g: n.geometry, t: n.material.map }));
            list.push(item);
        }
    }
    const low = (navigator.deviceMemory || 8) <= 4;
    const keep = low ? 4 : code === 'D' ? 6 : code === 'I' ? 6 : 9;
    const freeBudget = (low ? 52 : 116) * 1048576;
    let changes = 0,
        paint = 0;

    const size = (k) => k.s.cost?.decoded || 0;
    function defer() {
        if (disposed || document.hidden || paint || !list.some((k) => k.want && k.near && !k.show)) return;
        // Leave one animation frame free for the selection and first feedback.
        paint = requestAnimationFrame(() => {
            paint = requestAnimationFrame(advance);
            mark();
        });
    }
    function advance() {
        paint = 0;
        if (disposed || document.hidden) return;
        const needed = list.filter((k) => k.want && k.near && !k.show).sort((a, b) => b.priority - a.priority);
        let room = low ? 12600000 : 28500000,
            used = 0;
        for (const k of needed) {
            if (used && (used === 2 || size(k) > room)) break;
            swap(k, true);
            room -= size(k);
            used++;
        }
        if (used) {
            changes += used;
            api.promotions = changes;
            config.artRefresh?.();
        }
        if (needed.length > used) paint = requestAnimationFrame(advance);
        mark();
    }
    const warm = warmer(
        code,
        manifest,
        list,
        lazy.filter((o) => !o.s.room),
        api,
        {
            idle: () => !disposed && !action && !workers && !queue.length && !timer,
            resident: () => [...memo.values()],
            evict: (item) => {
                if (disposed || item.want || item.busy || !item.near || item.show || !memo.has(item.id)) return false;
                if (item.s.lazy) item.near.removeFromParent();
                release(item.near);
                item.near = null;
                item.high = null;
                item.textures = null;
                memo.delete(item.id);
                api.released++;
                mark();
                return true;
            },
            limit: keep,
            load: (k) => bring(k, true),
            upload: (t) => config.artTexture?.(t)
        }
    );
    config.artHint = warm.hint;
    function mark() {
        api.upgraded = list.filter((k) => k.show).map((k) => k.id);
        api.resident = [...memo.keys()];
        api.pending =
            [...list, ...lazy].filter((k) => k.busy && (!k.idling || k.want)).length +
            queue.length +
            (timer ? 1 : 0) +
            (paint ? 1 : 0);
    }
    function swap(k, value) {
        if (k.s.lazy || !k.near || k.show === value) return;
        for (let i = 0; i < k.low.length; i++) {
            const { n, mat, g, t } = k.low[i],
                hi = k.high[i];
            n.geometry = value ? hi.geometry : g;
            const tex = value ? hi.material.map : t;
            mat.map = tex;
            n.material.map = tex;
            if (n.isInstancedMesh) {
                n.computeBoundingBox();
                n.computeBoundingSphere();
            }
        }
        k.show = value;
    }
    function trim() {
        const idle = [...memo.values()].filter((r) => !r.want && !r.busy).sort((a, b) => a.touched - b.touched);
        let total = idle.reduce((n, k) => n + size(k), 0);
        while (idle.length && (idle.length > keep || total > freeBudget)) {
            const k = idle.shift();
            swap(k, false);
            if (k.s.lazy) k.near.removeFromParent();
            total -= size(k);
            release(k.near);
            k.near = null;
            k.high = null;
            k.textures = null;
            memo.delete(k.id);
            api.released++;
        }
        api.idleBytes = total;
        api.idleLimit = freeBudget;
    }
    async function bring(k, idling = false) {
        k.busy = true;
        k.idling = idling;
        workers++;
        try {
            k.abort = new AbortController();
            const obj = await load(k.s, idling, k.abort.signal);
            if (
                disposed ||
                (k.s.episode &&
                    !k.want &&
                    !(idling && !k.s.when && k.s.ids.some((id) => rights(id) >= (k.s.level || 2))))
            ) {
                release(obj);
                return;
            }
            prepare(k.s, obj);
            if (k.s.lazy) {
                k.o.add(obj);
                k.o.updateMatrixWorld(true);
                k.near = obj;
                if (k.want) config.artApply?.();
            } else {
                const high = meshList(obj);
                if (high.length !== k.low.length || high.some((o, i) => o.name !== k.low[i].n.name)) {
                    release(obj);
                    throw Error('Incompatible detail nodes ' + k.id);
                }
                k.near = obj;
                k.high = high;
                if (k.want) defer();
            }
            if (idling && !k.want)
                k.textures = [
                    ...new Set(
                        meshList(obj)
                            .map((o) => o.material.map)
                            .filter(Boolean)
                    )
                ];
            memo.set(k.id, k);
        } catch (e) {
            if (!disposed && e.name === 'AbortError') {
                if (k.want && !queue.includes(k)) queue.unshift(k);
            } else if (!disposed && idling) {
                api.background.failed++;
                console.warn('[stage-select] prefetch', k.id, e);
                if (k.want && !queue.includes(k)) queue.unshift(k);
            } else if (!disposed) {
                k.error = true;
                api.faults.push([k.id, String(e)]);
                api.warn(k.id, e);
            }
        } finally {
            workers--;
            k.abort = null;
            k.busy = false;
            k.idling = false;
            if (!disposed) {
                trim();
                drain();
                if ((!idling || k.want) && k.s.lazy) config.artRefresh?.();
                warm.poke();
            }
        }
    }
    function drain() {
        while (!disposed && !document.hidden && queue.length && workers < (!low && code === 'B' ? 6 : 4)) {
            const k = queue.shift();
            if (k.want && !k.near && !k.busy && !k.error) bring(k);
        }
        mark();
    }
    api.retryDetails = () => {
        for (const k of [...list, ...lazy]) k.error = false;
        api.faults = [];
        last = '';
        rebalance();
    };
    function rebalance() {
        timer = 0;
        const tasks = [...lazy, ...list].filter((k) => k.want && !k.busy && !k.near && !k.error);
        tasks.sort((a, b) => b.priority - a.priority);
        queue = tasks;
        trim();
        drain();
    }
    let stateMark = '';
    config.artActivate = (id, level = 0, way = '') => {
        const key = [id, level, way].join('/');
        if (stateMark === key) return;
        stateMark = key;
        // A failed high resolution fetch stays visible until retry. Re-entering the
        // location should make another attempt even if the panel remained open.
        if (id !== action && api.faults.length) {
            for (const k of [...list, ...lazy]) k.error = false;
            api.faults = [];
        }
        action = id;
        last = '';
        if (id) api.background.hits = [...memo.keys()];
        warm.hint('');
        for (const k of lazy) {
            k.want =
                !k.s.room &&
                k.s.ids.includes(id) &&
                (!k.s.episode || (level >= (k.s.level || 2) && (!k.s.when || k.s.when === way)));
            k.priority = 100;
            if (k.want) k.touched = ++stamp;
            else if (k.s.episode) {
                k.o.visible = false;
                if (k.busy) k.abort?.abort();
            }
        }
        clearTimeout(timer);
        timer = 0;
        queue = [];
        if (id)
            for (const k of list) {
                if (k.s.ids.includes(id) && !k.near && !k.busy && !k.error) {
                    k.want = true;
                    k.priority = 80;
                    k.touched = ++stamp;
                    queue.push(k);
                }
            }
        for (const k of lazy) if (k.want && !k.near && !k.busy) queue.unshift(k);
        drain();
    };
    config.artFrame = (camera, span) => {
        if (disposed) return;
        config.artMotion?.(camera, span);
        const far = api.isolated || span >= { F: 146, B: 48, D: 47, I: 141 }[code];
        api.far = far;
        warm.motion(camera, span);
        const k0 = far ? 'far' : camera.position.toArray().join() + camera.quaternion.toArray().join() + span;
        if (last === k0) return;
        last = k0;
        if (!far)
            frustum.setFromProjectionMatrix(
                viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
            );
        let need = false;
        for (const k of list) {
            const owner = k.s.ids.includes(action);
            const want =
                !far &&
                (owner ||
                    (frustum.intersectsBox(k.bounds) && (!k.blocks || k.blocks.some((b) => frustum.intersectsBox(b)))));
            k.priority = owner ? 70 : k.id.endsWith('Links') ? 40 : 15;
            k.want = want;
            if (want) k.touched = ++stamp;
            if (want && !k.near && !k.error && !k.busy) need = true;
            if (!want) swap(k, false);
        }
        clearTimeout(timer);
        timer = 0;
        if (action) for (const k of list) if (!k.want && k.busy && k.idling) k.abort?.abort();
        defer();
        if (need) timer = setTimeout(rebalance, action ? 5 : 20);
        else if (far) trim();
        mark();
    };
    function visibility() {
        if (document.hidden) {
            clearTimeout(timer);
            timer = 0;
            queue = [];
            if (paint) {
                cancelAnimationFrame(paint);
                paint = 0;
            }
            for (const k of list) if (k.busy && k.idling && !k.want) k.abort?.abort();
            mark();
        } else {
            last = '';
            rebalance();
            defer();
            warm.poke();
            config.artRefresh?.();
        }
    }
    document.addEventListener('visibilitychange', visibility);
    config.artRelease = () => {
        document.removeEventListener('visibilitychange', visibility);
        disposed = true;
        warm.dispose();
        clearTimeout(timer);
        queue = [];
        if (paint) cancelAnimationFrame(paint);
        paint = 0;
        for (const k of [...list, ...lazy]) {
            k.abort?.abort();
            k.textures = null;
        }
        for (const k of memo.values()) {
            swap(k, false);
            if (k.s.lazy) k.near.removeFromParent();
            release(k.near);
        }
        memo.clear();
        api.resident = [];
        api.pending = 0;
        api.upgraded = [];
        api.idleBytes = 0;
    };
    mark();
}
