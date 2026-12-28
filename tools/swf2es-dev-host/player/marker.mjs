// Development-only fixed physical canvas. No pixel reads, extra canvases,
// shaders or calls to Player.advance. The observer samples the same geometry.
const W = 1600, H = 900, X = 736, Y = 208, DW = 4, DH = 8;
const WHITE = new Float32Array([1, 1, 1, 1]), BLACK = new Float32Array([0, 0, 0, 1]);

export function code(sequence) {
  if (!Number.isInteger(sequence) || sequence <= 0 || sequence > 4095) throw Error('marker-range');
  const gray = sequence ^ (sequence >>> 1);
  const bytes = [0xd3, gray >>> 4, ((gray & 15) << 4) | ((~gray >>> 8) & 15), ~gray & 255];
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; ++i) crc = ((crc << 1) ^ (crc & 128 ? 7 : 0)) & 255;
  }
  return [...bytes, crc];
}

export function stamp(gl, canvas, sequence) {
  if (gl.canvas !== canvas || canvas.width !== W || canvas.height !== H ||
      gl.drawingBufferWidth !== W || gl.drawingBufferHeight !== H || gl.isContextLost()) return false;
  const bytes = code(sequence);
  // After stage resolve WebGL may have rebound the multisampled source.
  // DRAW_FRAMEBUFFER only, leaving the independent READ_FRAMEBUFFER alone.
  const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const scissor = gl.isEnabled(gl.SCISSOR_TEST), box = gl.getParameter(gl.SCISSOR_BOX);
  const mask = gl.getParameter(gl.COLOR_WRITEMASK);
  let back;
  try {
    if (draw !== null) gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    back = gl.getParameter(gl.DRAW_BUFFER0);
    if (back !== gl.BACK && back !== gl.NONE) return false;
    if (back === gl.NONE) gl.drawBuffers([gl.BACK]);
    if (!scissor) gl.enable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    // clearBufferfv honors scissor and leaves COLOR_CLEAR_VALUE untouched.
    // Combine runs to minimize GL commands. Only the 160 x 8 code is drawn.
    let first = 0, bit = 1; // high bit of fixed 0xd3 sync byte
    for (let i = 1; i <= 40; i++) {
      const current = i < 40 ? (bytes[i >> 3] >>> (7 - (i & 7))) & 1 : -1;
      if (bit === current) continue;
      gl.scissor(X + first * DW, H - Y - DH, (i - first) * DW, DH);
      gl.clearBufferfv(gl.COLOR, 0, bit ? WHITE : BLACK);
      first = i;
      bit = current;
    }
    return !gl.isContextLost();
  } finally {
    gl.colorMask(...mask);
    gl.scissor(...box);
    if (!scissor) gl.disable(gl.SCISSOR_TEST);
    if (back === gl.NONE) gl.drawBuffers([gl.NONE]);
    if (draw !== null) gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
  }
}

export function once({ gl, canvas, signal, log, redraw, finished, durationMs }) {
  const t0 = performance.now();
  let count = 0, done = false;
  const abort = () => end('shutdown');
  const timer = setTimeout(() => end('timeout'), durationMs);
  function end(reason) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    finished();
    if (signal.aborted) return;
    // A new normal render clears the last code even when the movie is static.
    // Never re-enter the current draw if the deadline elapsed mid-frame.
    queueMicrotask(() => {
      if (signal.aborted) return;
      let restored = false;
      try { restored = Boolean(redraw()); } catch { /* diagnostics stay optional */ }
      log('event=dev_world_marker state=end reason=' + reason + ' count=' + count +
          ' elapsedMs=' + Math.round(performance.now() - t0) + ' redraw=' + restored);
    });
  }
  signal.addEventListener('abort', abort, { once: true });
  log('event=dev_world_marker state=start width=1600 height=900 x=736 y=208');
  return () => {
    if (done) return;
    if (performance.now() - t0 >= durationMs) return end('timeout');
    try {
      if (!stamp(gl, canvas, count + 1)) return end('invalid-canvas');
      count++;
    } catch { end('stamp-failed'); }
  };
}
