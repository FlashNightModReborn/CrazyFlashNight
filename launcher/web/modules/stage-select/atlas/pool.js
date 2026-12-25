const shared = new Map(),
    owned = new WeakSet();
export function managed(tex) {
    return owned.has(tex);
}
export function shareMaps(gltf, keys, api) {
    if (!keys?.length) return;
    const seen = new Set();
    gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        for (const mat of [].concat(o.material)) {
            const tex = mat.map;
            if (!tex || seen.has(tex)) continue;
            seen.add(tex);
            const id = gltf.parser.associations.get(tex)?.textures,
                tag = keys[id];
            if (!tag || !tex.source?.data) continue;
            const key = [tag, tex.colorSpace, tex.wrapS, tex.wrapT, tex.minFilter, tex.magFilter, tex.flipY].join('|');
            let entry = shared.get(key);
            if (!entry) {
                entry = { source: tex.source, refs: 0 };
                shared.set(key, entry);
            } else if (tex.source !== entry.source) {
                if (tex.source.data !== entry.source.data) tex.source.data.close?.();
                tex.source = entry.source;
                api.reusedMaps = (api.reusedMaps || 0) + 1;
            }
            entry.refs++;
            owned.add(tex);
            const release = () => {
                tex.removeEventListener('dispose', release);
                if (--entry.refs === 0) {
                    entry.source.data?.close?.();
                    shared.delete(key);
                }
                api.mapPool = shared.size;
            };
            tex.addEventListener('dispose', release);
            api.mapPool = shared.size;
        }
    });
}
