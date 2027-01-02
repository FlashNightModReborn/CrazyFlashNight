// The renderer supplies complete opaque world images. All gameplay, FX, overlays
// and audio remain on their existing paths. No extra VM ticks or socket observer.
export async function openGpuWorld(canvas, port, signal, fail, log, api = globalThis, metrics = null) {
  if (typeof api.MediaStreamTrackGenerator !== 'function' || typeof api.VideoFrame !== 'function' ||
      typeof port.registerTextureStream !== 'function') throw Error('GPU world transport unavailable');
  const track = new api.MediaStreamTrackGenerator({ kind: 'video' });
  const writer = track.writable.getWriter();
  let closed = false, broken = false, sequence = 0, pending = 0, skipped = 0, requests = 0;
  const fault = () => {
    if (closed || broken) return;
    broken = true;
    fail('GPU world delivery failed');
  };
  const close = () => {
    if (closed) return;
    closed = true;
    try { writer.abort().catch(() => {}); } finally { track.stop(); }
  };
  writer.closed.then(fault, fault);
  signal.addEventListener('abort', close, { once: true });
  try {
    if (signal.aborted) throw Error('Retired GPU world');
    await port.registerTextureStream('cf7world', track);
    if (closed) throw Error('Retired GPU world');
  } catch (error) { close(); throw error; }
  log('event=gpu_world_track registered=true alpha=true opaque=true');
  return {
    get requested() { return requests; },
    get skipped() { return skipped; },
    get pts() { return sequence; },
    // Check before rendering ordinary draws. Never consume the reserved
    // third slot or acknowledge a required layout without a real write.
    get saturated() { return pending >= 2; },
    defer() { skipped++; },
    submit(required, now) {
      if (closed || broken) throw Error('No GPU world');
      // Coalesce ordinary draws while the media stream is backpressured. Keep
      // one more slot for an explicit repaint. Never acknowledge a skipped paint.
      if (pending >= (required ? 3 : 2)) { skipped++; return false; }
      const stamp = Math.max(sequence + 1, Math.round(now * 1000));
      const makeAt = metrics ? performance.now() : 0;
      const frame = new api.VideoFrame(canvas, { timestamp: stamp });
      try {
        if (metrics) metrics.add('make', performance.now() - makeAt);
        if (frame.format !== 'RGBA' || frame.displayWidth !== canvas.width ||
            frame.displayHeight !== canvas.height) {
          log('event=gpu_world_invalid_frame format=' + frame.format);
          throw Error('Unexpected world frame');
        }
        if (!sequence) log('event=gpu_world_first format=RGBA size=' + canvas.width + 'x' + canvas.height);
        const writeAt = metrics ? performance.now() : 0;
        const sent = writer.write(frame);
        sequence = stamp;
        pending++; requests++;
        if (metrics) {
          metrics.add('write', performance.now() - writeAt);
          metrics.enqueued(pending);
          sent.then(() => {
            metrics.enqueued(--pending);
            metrics.add('settle', performance.now() - writeAt);
          }, () => { metrics.enqueued(--pending); fault(); });
        } else sent.then(() => { pending--; }, () => { pending--; fault(); });
      } finally { frame.close(); }
      return true;
    }
  };
}
