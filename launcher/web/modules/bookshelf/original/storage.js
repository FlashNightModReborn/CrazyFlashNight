/* Synchronous browser acceptance only; this adapter does not claim physical disk flush. */
export function createOriginalStorage({storage, documentPath, session, onFailure = () => {}}) {
    if (!/^\/player\/(?:local|[0-9a-f]{64})\/cf[1-6]-(?:cn|en)\/player\.html$/.test(documentPath)
            || !/^[0-9a-f-]{36}$/.test(session)) throw new Error('invalid_storage_identity');
    const prefix = 'cf7.original.swf2es.v1:' + documentPath + ':';
    const ownerKey = prefix + '@owner';
    let live = true, faulted = false;
    // Upstream getLocal can catch read errors and hand back an empty object. Latch failure,
    // otherwise its next successful flush could overwrite a save that was never read.
    const fail = (error) => { if (!faulted) { faulted = true; onFailure('storage_unavailable'); } throw error; };
    const assertOwner = () => {
        if (!live || faulted || storage.getItem(ownerKey) !== session) throw new Error('storage_session_expired');
    };
    const keyOf = (key) => {
        if (typeof key !== 'string' || key.length > 2048) throw new Error('invalid_storage_key');
        return prefix + 'sol:' + encodeURIComponent(key);
    };
    try {
        // First access, quota and silent refusal are failures; never choose the upstream RAM fallback.
        storage.setItem(ownerKey, session);
        if (storage.getItem(ownerKey) !== session) throw new Error('storage_probe_failed');
    } catch (error) { live = false; fail(error); }
    return {
        get(key) {
            try {
                assertOwner();
                const text = storage.getItem(keyOf(key));
                if (text === null) return null;
                if (text.length > 4 * 1024 * 1024) throw new Error('storage_limit');
                const raw = atob(text), bytes = new Uint8Array(raw.length);
                for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
                return bytes;
            } catch (error) { return fail(error); }
        },
        set(key, bytes) {
            try {
                assertOwner();
                if (!(bytes instanceof Uint8Array) || bytes.byteLength > 2 * 1024 * 1024) throw new Error('storage_limit');
                let raw = '';
                for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
                const name = keyOf(key), value = btoa(raw);
                storage.setItem(name, value);
                if (storage.getItem(name) !== value) throw new Error('storage_write_refused');
            } catch (error) { fail(error); }
        },
        remove(key) {
            try {
                assertOwner(); const name = keyOf(key); storage.removeItem(name);
                if (storage.getItem(name) !== null) throw new Error('storage_remove_refused');
            } catch (error) { fail(error); }
        },
        close() {
            if (!live) return; live = false;
            try { if (storage.getItem(ownerKey) === session) storage.removeItem(ownerKey); }
            catch (error) { onFailure('storage_unavailable'); }
        }
    };
}
