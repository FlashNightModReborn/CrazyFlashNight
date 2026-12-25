import { fingerprint, readBounded, decodeGzip } from '../stage-select-desert-transport.js';

const base = new URL('../../../assets/stage-diorama/atlas/', import.meta.url);
let catalog;

// Cache only a complete manifest. Aborting a transition must not poison the next mount.
export async function loadAtlas(signal) {
    signal?.throwIfAborted();
    if (catalog) return catalog;
    const response = await fetch(new URL('manifest.json', base), { signal, cache: 'no-store' });
    if (!response.ok) throw Error('Atlas manifest HTTP ' + response.status);
    const doc = await response.json();
    if (
        doc.version !== 7 ||
        !doc.transport ||
        !doc.routes ||
        !doc.images ||
        !['B', 'F', 'D', 'I'].every((code) => doc.scenes?.[code]?.length) ||
        Object.keys(doc.cameras || {}).length !== 56
    )
        throw Error('Incomplete stage atlas');
    signal?.throwIfAborted();
    catalog = doc;
    return doc;
}

export function textureURL(doc, name) {
    if (!['fieldB.png', 'fieldF.png', 'paving.png'].includes(name)) throw Error('Unexpected ground map');
    const url = new URL(name, base);
    url.searchParams.set('sha256', doc.images[name]);
    return url.href;
}

export async function loadModel(doc, rec, background, signal) {
    const spec = doc.transport[rec.file];
    if (
        !/^(artwork|interiors|overview)\/[\w.-]+\.glb$/.test(rec.file) ||
        !spec ||
        ![spec.bytes, spec.decoded].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 32 * 1024 * 1024)
    )
        throw Error('Invalid stage asset ' + rec.file);
    const url = new URL(rec.file + '.gz', base);
    url.searchParams.set('sha256', spec.sha256);
    try {
        const response = await fetch(url, { signal, priority: background ? 'low' : 'high' });
        if (!response.ok) throw Error('HTTP ' + response.status);
        const packed = await readBounded(response.body, spec.bytes, spec.bytes, rec.file, signal);
        if ((await fingerprint(packed, signal)) !== spec.sha256) throw Error('gzip fingerprint mismatch');
        const bytes = await decodeGzip(packed, spec.decoded, signal);
        if ((await fingerprint(bytes, signal)) !== rec.sha) throw Error('GLB fingerprint mismatch');
        return bytes;
    } catch (e) {
        if (e.name === 'AbortError') throw e;
        throw Error(rec.file + ': ' + e.message);
    }
}
