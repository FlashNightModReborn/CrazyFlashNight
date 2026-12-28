// Optional post-window WebGL2 timer. Keep only numeric observations.
// Elapsed GPU command-stream intervals may include idle gaps between draws.
export function gpuSample(gl, log, signal, durationMs, api = globalThis) {
  let ext, done = false, alarm = null, drain = null;
  const pending = [], times = [];
  let issued = 0, skipped = 0;
  const abort = () => end('cancelled');
  const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
  function end(status) {
    if (done) return;
    done = true;
    signal.removeEventListener('abort', abort);
    api.clearTimeout(alarm);
    api.clearTimeout(drain);
    for (const q of pending) try { gl.deleteQuery(q); } catch { /* lost */ }
    pending.length = 0;
    if (signal.aborted) return;
    const n = times.length;
    const stats = { status, width, height, issued, skipped, n };
    if (status === 'measured') {
      if (n < 8 || !times.some(v => v > 0)) stats.status = 'insufficient';
      else {
        times.sort((a,b) => a-b);
        const at = p => times[Math.ceil(n*p)-1];
        Object.assign(stats, { meanUs: Math.round(times.reduce((a,b) => a+b,0)/n),
          p50Us: at(.5), p95Us: at(.95), maxUs: times.at(-1) });
      }
    }
    log('event=dev_gpu_window ' + JSON.stringify(stats));
  }
  try {
    ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!ext) { end('unavailable'); return null; }
    if (gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) { end('occupied'); return null; }
    gl.getParameter(ext.GPU_DISJOINT_EXT);
  } catch { end('unsupported'); return null; }
  signal.addEventListener('abort', abort, { once: true });
  function collect() {
    if (gl.isContextLost()) return end('lost');
    if (width !== gl.drawingBufferWidth || height !== gl.drawingBufferHeight) return end('resize');
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return end('disjoint');
    while (pending.length && gl.getQueryParameter(pending[0],gl.QUERY_RESULT_AVAILABLE)) {
      const q = pending[0], value = gl.getQueryParameter(q,gl.QUERY_RESULT);
      gl.deleteQuery(q);
      pending.shift();
      if (!Number.isSafeInteger(value) || value < 0) return end('invalid');
      times.push(Math.round(value/1000));
    }
    return true;
  }
  let closing = false;
  const until = api.performance.now() + durationMs;
  alarm = api.setTimeout(function finish() {
    if (done) return;
    closing = true;
    try {
      if (!collect()) return;
      if (!pending.length) return end('measured');
      if (api.performance.now() - until >= 1500) return end('timeout');
      drain = api.setTimeout(finish, 25);
    } catch { end('failed'); }
  }, durationMs);
  // start/stop never call the renderer. A failure cannot retry a game draw.
  return {
    begin() {
      if (done || closing || api.performance.now() >= until) return null;
      try {
        if (!collect()) return null;
        if (issued >= 400 || pending.length >= 8) { skipped++; return null; }
        if (gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) { end('occupied'); return null; }
        const q = gl.createQuery();
        if (!q) { end('empty'); return null; }
        pending.push(q);
        gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        issued++;
        return q;
      } catch { end('failed'); return null; }
    },
    finish(q) {
      if (!q || done) return;
      try { gl.endQuery(ext.TIME_ELAPSED_EXT); }
      catch { end('failed'); }
    }
  };
}
