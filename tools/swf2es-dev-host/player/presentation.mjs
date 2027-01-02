import { WIDTH, HEIGHT } from './pointer.mjs';

// Only query the context that rendered the movie. A masked WebGL renderer
// or a separate canvas says nothing about this player's actual device.
export function playerRenderer(gl) {
  try {
    if (gl.isContextLost()) return null;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return null;
    const value = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    if (typeof value !== 'string' || !/^[ -~]{1,256}$/.test(value)) return null;
    const name = value.trim();
    return !name || /^(?:unknown|null|WebKit WebGL|WebGL)$/i.test(name) ? null : name;
  } catch { return null; }
}

// The movie, ActionScript and input always use stage units. Rasterize those
// units into the fitted area of the actual WebView, excluding the black bars.
export function fittedScale(width, height, limit = Infinity, renderHeight = 0) {
  if (!(width > 0 && height > 0)) return null;
  // The budget refers to the full client, including letterbox bars. Keep
  // pointer coordinates, CSS extent and the 1024 x 576 movie stage untouched.
  const ratio = renderHeight > 0 ? Math.min(1, renderHeight / height) : 1;
  return Math.min(Math.min(width / WIDTH, height / HEIGHT) * ratio, limit);
}

export function samplesFor(quality) {
  if (quality === 'LOW') return 1;
  return quality === 'MEDIUM' ? 2 : 4;
}

// Read the actual WebGL stage allocation only at initial/ordered raster paints.
// 0.1.78 view.samples exposes the request, not driver rounding. Missing internals
// must stay unknown. A temporary renderbuffer binding must always be restored.
export function stageSamples(view) {
  try {
    const gl = view.gl, backend = view.webgl;
    if (!backend || gl.isContextLost()) return null;
    if (backend.samples === 1 && gl.getContextAttributes()?.antialias === false) return 1;
    const ms = backend.stage?.stageMsaa;
    if (!ms?.color || ms.width !== gl.drawingBufferWidth || ms.height !== gl.drawingBufferHeight ||
        !gl.isRenderbuffer(ms.color)) return null;
    const previous = gl.getParameter(gl.RENDERBUFFER_BINDING);
    try {
      gl.bindRenderbuffer(gl.RENDERBUFFER, ms.color);
      const count = gl.getRenderbufferParameter(gl.RENDERBUFFER, gl.RENDERBUFFER_SAMPLES);
      return Number.isInteger(count) && count > 0 && count <= 64 ? count : null;
    } finally { gl.bindRenderbuffer(gl.RENDERBUFFER, previous); }
  } catch { return null; }
}

export function presentation(view, gpuRoot = false) {
  const gl = view.gl;
  const [w, h] = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const side = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  const limit = fittedScale(Math.min(side, w), Math.min(side, h));
  let changed = true, dpr, renderHeight = 0, sampleOverride = 0, expectedWidth = 0, expectedHeight = 0;
  const resize = () => { changed = true; };
  // A hidden technical HWND has no relationship to the Guardian's physical
  // viewport. The first ordinary paint takes over from the prewarm extent.
  let clientWidth = WIDTH, clientHeight = HEIGHT;
  const observer = gpuRoot ? null : new ResizeObserver(resize);
  if (observer) {
    observer.observe(document.documentElement, { box: 'device-pixel-content-box' });
    window.addEventListener('resize', resize);
  }
  return {
    setRootLayout(width, height, budget, samples = 0) {
      if (![0, 1, 2, 4].includes(samples)) return false;
      if (!gpuRoot || !Number.isInteger(width) || !Number.isInteger(height) ||
          width < 1 || height < 1 || width > 16384 || height > 16384 ||
          !Number.isInteger(budget) || budget < 0 || budget > 4096) return false;
      clientWidth = width;
      clientHeight = height;
      if (budget) { renderHeight = budget; sampleOverride = samples; }
      changed = true;
      return true;
    },
    get rootWidth() { return clientWidth; },
    get rootHeight() { return clientHeight; },
    setHeight(height, samples = 0) {
      if (![0, 1, 2, 4].includes(samples)) return false;
      if (!Number.isInteger(height) || height < 1 || height > 4096) return false;
      sampleOverride = samples;
      if (height !== renderHeight) {
        renderHeight = height;
        changed = true;
      }
      return true;
    },
    sync(quality) {
      let invalidate = false;
      if (changed || (!gpuRoot && dpr !== window.devicePixelRatio)) {
        changed = false;
        if (!gpuRoot) {
          dpr = window.devicePixelRatio;
          // innerWidth rounds fractional CSS pixels on high-DPI Windows.
          const box = document.documentElement.getBoundingClientRect();
          clientWidth = Math.round(box.width * dpr);
          clientHeight = Math.round(box.height * dpr);
        }
        const scale = fittedScale(clientWidth, clientHeight, limit, renderHeight);
        expectedWidth = scale ? Math.round(WIDTH * scale) : 0;
        expectedHeight = scale ? Math.round(HEIGHT * scale) : 0;
        if (scale && (expectedWidth !== Math.round(WIDTH * view.resolution) ||
                      expectedHeight !== Math.round(HEIGHT * view.resolution))) {
          view.resize(WIDTH, HEIGHT, scale);
          invalidate = true;
        }
      }
      const samples = sampleOverride || samplesFor(quality);
      if (view.quality !== quality || view.samples !== samples) {
        view.quality = quality;
        view.samples = samples;
        invalidate = true;
      }
      return invalidate;
    },
    // Validate the actual drawing buffer separately from a successful API call.
    // The consumer still needs its own fresh-frame fence after this ACK.
    matchesHeight(height) {
      return (height === renderHeight || (gpuRoot && height === 0)) && expectedWidth > 0 && expectedHeight > 0 &&
        expectedWidth === gl.drawingBufferWidth && expectedHeight === gl.drawingBufferHeight;
    },
    dispose() {
      observer?.disconnect();
      if (observer) window.removeEventListener('resize', resize);
    }
  };
}
