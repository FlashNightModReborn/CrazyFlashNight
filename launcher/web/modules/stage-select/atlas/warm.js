import { rights } from './reader.js';
import * as T from '../../../assets/stage-diorama/base-gate/vendor/three.module.js';

// Estimate the set for each landing using the authored camera, never a test or player's history.
function predict(list, lazy, cameras) {
    const scores = new Map(),
        pred = new Map(),
        f = new T.Frustum(),
        pv = new T.Matrix4();
    for (const [id, p] of Object.entries(cameras)) {
        const h = (p.span * 0.86) / 2;
        const cam = new T.OrthographicCamera(-p.span * 0.5, p.span * 0.5, h, -h, 0.1, 1800);
        cam.position.fromArray(p.position);
        cam.lookAt(...p.target);
        cam.updateMatrixWorld(true);
        f.setFromProjectionMatrix(pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
        const direct = [],
            around = [];
        for (const k of [...lazy, ...list]) {
            if (k.s.ids.includes(id) || (k.id === 'BRingLinks' && id === 'stage_0_12')) direct.push(k);
            else if (!k.s.lazy && f.intersectsBox(k.bounds) && (!k.blocks || k.blocks.some((b) => f.intersectsBox(b))))
                around.push(k);
        }
        const set = [...direct, ...around];
        if (!set.length) continue;
        pred.set(id, set);
        for (const k of set) scores.set(k, (scores.get(k) || 0) + 1);
    }
    const common = list
        .filter((k) => (scores.get(k) || 0) >= Math.max(2, Math.floor(pred.size * 0.28)))
        .sort((a, b) => scores.get(b) - scores.get(a) || b.s.cost.bytes - a.s.cost.bytes);
    return { pred, common };
}
export function warmer(code, manifest, list, lazy, api, control) {
    const mobile = (navigator.deviceMemory || 8) <= 4;
    const enabled = navigator.connection?.saveData !== true && [...list, ...lazy].every((k) => k.s.cost);
    const state = (api.background = {
        enabled,
        active: '',
        hits: [],
        started: 0,
        uploaded: 0,
        failed: 0,
        prepared: [],
        budget: (mobile ? 48 : 114) * 1048576
    });
    if (!enabled) return { poke() {}, motion() {}, hint() {}, dispose() {} };
    const prefix = 'stage_' + { F: 10, D: 34, I: 18, B: 0 }[code] + '_';
    const cameras = Object.fromEntries(
        Object.entries({ ...manifest.cameras, ...manifest.entry }).filter(([id]) => id.startsWith(prefix))
    );
    const { pred, common } = predict(
        list,
        lazy.filter((o) => !o.s.episode || !o.s.when),
        cameras
    );
    // Favor shared road pieces and a costly hub reached by multiple viewpoints.
    // This is an art recommendation, limited to desktop. Eligibility still depends on current memory budget.
    const order = { B: ['BLinks', 'BEdge', 'B11', 'BRingLinks'], D: ['DFringe', 'DLinks', 'D8'] }[code];
    if (!mobile && order) {
        const pref = order.map((id) => list.find((k) => k.id === id)).filter(Boolean);
        common.splice(0, common.length, ...new Set([...pref, ...common]));
    }
    const attempted = new Set(),
        evicted = new Set();
    let hovered = '',
        lastAim = 0,
        still = performance.now(),
        tick = 0,
        idle = 0,
        closed = false,
        lastPose = '';
    const room = () => !closed && !document.hidden && api.far && control.idle() && !state.active;
    function clear() {
        clearTimeout(tick);
        tick = 0;
        if (idle) window.cancelIdleCallback?.(idle);
        idle = 0;
    }
    function delay() {
        const now = performance.now();
        return Math.max(0, still + (hovered ? 100 : 360) - now, hovered ? lastAim + 115 - now : 0);
    }
    function poke() {
        if (tick || idle || !room()) return;
        tick = setTimeout(
            () => {
                tick = 0;
                if (!room()) return;
                if (window.requestIdleCallback)
                    idle = requestIdleCallback(
                        () => {
                            idle = 0;
                            step();
                        },
                        { timeout: 120 }
                    );
                else step();
            },
            Math.max(hovered ? 12 : 26, Math.ceil(delay()))
        );
    }
    function step() {
        if (!room()) return;
        if (delay() > 1 || window.StageSelectDiorama?.stats()?.moving) {
            poke();
            return;
        }
        const s = window.StageSelectDiorama?.stats();
        if (!s?.active) return;
        if (!s || s.state !== 'ready' || s.pending) {
            poke();
            return;
        }
        if (s.editing) return;
        const wanted = (pred.get(hovered) || []).filter(
            (k) =>
                !k.s.episode ||
                (hovered && k.s.ids.includes(hovered) && !k.s.when && rights(hovered) >= (k.s.level || 2))
        );
        const have = control.resident();
        let size = have.reduce((a, b) => a + b.s.cost.decoded, 0);
        // Hover must be stable. Only discard off-screen detail that this landing will not use.
        if (hovered && performance.now() - lastAim >= 110) {
            const main = wanted.filter(
                (k) => k.s.ids.includes(hovered) || (k.id === 'BRingLinks' && hovered === 'stage_0_12')
            );
            const missing = main.filter((k) => !k.near && !k.busy && !k.error);
            const required = missing.reduce((s, k) => s + k.s.cost.decoded, 0);
            if (
                required > 0 &&
                required <= state.budget &&
                (size + required > state.budget || have.length + missing.length > control.limit)
            ) {
                const victims = have
                    .filter((k) => !main.includes(k) && !k.want)
                    .sort(
                        (a, b) =>
                            Number(wanted.includes(a)) - Number(wanted.includes(b)) ||
                            b.s.cost.decoded - a.s.cost.decoded
                    );
                if (victims.reduce((s, v) => s - v.s.cost.decoded, size) + required <= state.budget) {
                    for (const v of victims) {
                        if (!control.evict(v)) continue;
                        evicted.add(v);
                        size -= v.s.cost.decoded;
                        have.splice(have.indexOf(v), 1);
                        if (size + required <= state.budget && have.length + missing.length <= control.limit) break;
                    }
                }
            }
            // A second explicit hint may request previously evicted data. Passive prefetch never pulls it back.
            for (const k of missing) if (evicted.delete(k)) attempted.delete(k);
        }
        state.estimate = size;
        const accept = (k) =>
            !k.near && !k.busy && !k.error && !attempted.has(k) && k.s.cost.decoded + size <= state.budget;
        const priority = have.length < control.limit && wanted.find(accept);
        {
            // Very large atlases can hold up input during upload. Keep them decoded until the user signals a destination.
            const filter = (t, k) => t.image.width * t.image.height <= 4200000 || wanted.includes(k);
            const gpu = (priority ? wanted : wanted.concat(have)).find(
                (k) => k.near && k.textures?.some((t) => filter(t, k))
            );
            if (gpu) {
                const tex = gpu.textures.splice(
                    gpu.textures.findIndex((t) => filter(t, gpu)),
                    1
                )[0];
                try {
                    control.upload(tex);
                    state.uploaded++;
                } catch (e) {
                    state.failed++;
                }
                poke();
                return;
            }
        }
        if (!priority && have.length >= control.limit - 2) return;
        // Keep enough budget for the hovered building even when a large shared road set is resident.
        const allowance = state.budget - (mobile ? 11 : code === 'B' ? 15 : code === 'D' ? 18 : 20) * 1048576;
        const next =
            priority ||
            common.find(
                (k) =>
                    accept(k) &&
                    (size + k.s.cost.decoded <= allowance || (!size && k.s.cost.decoded < state.budget * 0.85))
            );
        if (!next) return;
        attempted.add(next);
        state.active = next.id;
        state.started++;
        control
            .load(next)
            .catch(() => {
                if (!closed) state.failed++;
            })
            .then(() => {
                if (closed) return;
                if (next.near) state.prepared.push(next.id);
                state.active = '';
                state.estimate = control.resident().reduce((a, b) => a + b.s.cost.decoded, 0);
                poke();
            });
    }
    function motion(camera, span) {
        const pose = camera.position.toArray().join() + camera.quaternion.toArray().join() + span;
        if (pose === lastPose) return;
        lastPose = pose;
        still = performance.now();
        clear();
        poke();
    }
    function hint(id) {
        if (id === hovered) return;
        hovered = id;
        lastAim = performance.now();
        clear();
        poke();
    }
    function visible() {
        clear();
        if (!document.hidden) {
            still = performance.now();
            poke();
        }
    }
    document.addEventListener('visibilitychange', visible);
    return {
        motion,
        hint,
        poke,
        dispose() {
            closed = true;
            clear();
            document.removeEventListener('visibilitychange', visible);
        }
    };
}
