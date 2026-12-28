// The SWF sees the same stable local tree on every development machine.
// Only the projector may resolve the resulting relative paths to actual files.
export const ROOT = 'file:///C:/resources/';
export const MOVIE = 'CRAZYFLASHER7MercenaryEmpire.swf';
export const MOVIE_URL = ROOT + MOVIE + '?cf7R1PassiveInput=1';
export const ORIGIN = 'https://cf7-dev.local';
const PORTS = 'launcher_ports.json';

export function resourcePath(url) {
  // The old CFX library also resolves ../sounds relative to the virtual SWF.
  // Rebase only that resource tree, never read an absolute OS path.
  if (typeof url !== 'string') return null;
  if (url.startsWith('file:///C:/sounds/')) url = ROOT + url.slice('file:///C:/'.length);
  if (!url.startsWith(ROOT)) return null;
  // Decode once per path segment. Encoded separators must not add a new segment.
  try {
    const raw = url.slice(ROOT.length).split(/[?#]/, 1)[0];
    // AS2 level and art catalogs contain literal Windows separators. Split
    // before decoding so %5C still cannot introduce a new path segment.
    const parts = raw.split(/[\\/]/).map(decodeURIComponent);
    if (parts.some(part => !part || /[\\/:*?"<>|\x00-\x1f]/.test(part) ||
        part === '..' || part === '.' || /[. ]$/.test(part))) return null;
    if (raw !== PORTS && !/\.(swf|xml|csv|txt|png|jpe?g|gif|json|mp3)$/i.test(parts.at(-1))) return null;
    return '/res/' + parts.map(encodeURIComponent).join('/');
  } catch {
    return null;
  }
}

export async function readAsset(path, signal) {
  const res = await fetch(path, {
    method: 'GET', credentials: 'omit', mode: 'same-origin', redirect: 'error',
    cache: 'no-store', referrerPolicy: 'no-referrer', signal
  });
  return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
}

export function assetHost(read, socket, counts, fail, classifyDenied = null) {
  return async function load(req, signal) {
    const path = req.method === 'GET' ? resourcePath(req.url) : null;
    const local = String(req.url).startsWith('file:');
    let bytes = null;
    if (path) {
      try {
        bytes = await read(path, signal);
        if (signal?.aborted) return { bytes: null, status: 0, headers: [], local };
        if (path === '/res/' + PORTS) {
          // The launcher supplies the real ports. Never fall through to arbitrary localhost probes.
          const ports = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
          for (const p of [ports.httpPort, ports.socketPort]) {
            if (!Number.isInteger(p) || p < 1 || p > 65535) throw Error('Invalid endpoint');
          }
          socket.allow(ports.socketPort);
        }
      } catch {
        bytes = null;
        if (path === '/res/' + PORTS && !signal?.aborted) fail('port descriptor unavailable');
      }
    }
    if (bytes) {
      counts.loaded++;
      counts.bytes += bytes.byteLength;
    } else if (path) counts.missing++;
    else {
      counts.blocked++;
      if (classifyDenied) classifyDenied(req);
    }
    return { status: local ? 0 : 403, bytes, headers: [], local };
  };
}

export function encode(bytes) {
  let text = '';
  for (let p = 0; p < bytes.length; p += 0x4000) {
    text += String.fromCharCode(...bytes.subarray(p, p + 0x4000));
  }
  return btoa(text);
}

export function decode(encoded) {
  if (typeof encoded !== 'string' || encoded.length % 4 !== 0) throw Error('Invalid binary data');
  const text = atob(encoded);
  const result = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) result[i] = text.charCodeAt(i);
  return result;
}

// swf2es' storage interface is synchronous. Return only after the host confirms
// the operation. Empty content is a valid migration marker, distinct from absent.
export function sharedStorage(host, failed) {
  function call(op, key, value) {
    try {
      if (op === 'Read') {
        const encoded = host.Read(key);
        if (encoded === '') return null;
        if (encoded === '-') return new Uint8Array();
        return decode(encoded);
      }
      const ok = op === 'Write' ? host.Write(key, encode(value)) : host.Remove(key);
      if (ok !== true) throw Error('Storage not confirmed');
    } catch {
      failed(op);
      throw Error('Isolated storage operation failed');
    }
  }
  return {
    get: key => call('Read', key),
    set: (key, bytes) => call('Write', key, bytes),
    remove: key => call('Remove', key)
  };
}

// The browser has no general network path. The host validates peer, port and
// process ownership independently. No XML parsing or NUL framing happens here.
export function socketBridge(post, counts, observe = null) {
  const live = new Map();
  let next = 1, allowed = 0, disposed = false;
  // Local observer receives an already forwarded message. It must never
  // interrupt the wire protocol or retry a send on a lost observation.
  function tap(bytes, id) {
    try { observe?.(bytes, id); } catch { /* optional presentation */ }
  }
  function release(id) {
    if (live.delete(id)) { tap(null, id); post({ type: 'socket-close', id }); }
  }
  return {
    allow(port) { allowed = port; },
    connect(host, port, events) {
      if (disposed || !allowed || port !== allowed || !['localhost', '127.0.0.1'].includes(host)) {
        throw Error('Endpoint not admitted');
      }
      const id = next++;
      live.set(id, { events, open: false });
      try {
        post({ type: 'socket-open', id, host, port });
      } catch (error) {
        live.delete(id);
        throw error;
      }
      return {
        send(bytes) {
          if (!live.get(id)?.open) throw Error('Inactive endpoint');
          post({ type: 'socket-send', id, data: encode(bytes) });
          counts.sent++;
          tap(bytes, id);
        },
        close() { release(id); }
      };
    },
    receive({ type, id, data }) {
      const row = live.get(id);
      if (!row) return;
      if (type === 'socket-open') {
        if (row.open) return;
        row.open = true;
        counts.connected++;
        row.events.open();
      } else if (type === 'socket-data' && row.open) {
        let bytes;
        try { bytes = decode(data); }
        catch {
          release(id);
          row.events.error('Invalid host data');
          return;
        }
        counts.received++;
        row.events.data(bytes, true);
      } else if (type === 'socket-error' || type === 'socket-close') {
        live.delete(id);
        tap(null, id);
        if (type === 'socket-error') row.events.error('Local connection failed');
        else row.events.close();
      }
    },
    destroy() {
      disposed = true;
      for (const id of live.keys()) release(id);
    }
  };
}

// Counters only. No URL, player slot, query, body or file name is retained.
// The asset bridge makes the same decision with and without these diagnostics.
export function blockedCategory(request) {
  if (request.method !== 'GET') return 'method';
  if (typeof request.url !== 'string') return 'invalid';
  const url = request.url;
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::[0-9]+)?(?:\/|$)/i.test(url)) return 'loopback';
  if (/^https?:/i.test(url)) return 'web';
  if (url.startsWith('file:///C:/resources/') || url.startsWith('file:///C:/sounds/')) return 'localDenied';
  if (url.startsWith('file:')) return 'otherFile';
  return 'other';
}
