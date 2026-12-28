import { WIDTH, HEIGHT } from './pointer.mjs';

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

export function presentation(view) {
  const gl = view.gl;
  const [w, h] = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const side = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  const limit = fittedScale(Math.min(side, w), Math.min(side, h));
  let changed = true, dpr, renderHeight = 0, expectedWidth = 0, expectedHeight = 0;
  const resize = () => { changed = true; };
  const observer = new ResizeObserver(resize);
  observer.observe(document.documentElement, { box: 'device-pixel-content-box' });
  window.addEventListener('resize', resize);
  return {
    setHeight(height) {
      if (!Number.isInteger(height) || height < 1 || height > 4096) return false;
      if (height !== renderHeight) {
        renderHeight = height;
        changed = true;
      }
      return true;
    },
    sync(quality) {
      let invalidate = false;
      if (changed || dpr !== window.devicePixelRatio) {
        changed = false;
        dpr = window.devicePixelRatio;
        // innerWidth rounds fractional CSS pixels on high-DPI Windows.
        const box = document.documentElement.getBoundingClientRect();
        const scale = fittedScale(Math.round(box.width * dpr), Math.round(box.height * dpr), limit, renderHeight);
        expectedWidth = scale ? Math.round(WIDTH * scale) : 0;
        expectedHeight = scale ? Math.round(HEIGHT * scale) : 0;
        if (scale && (expectedWidth !== Math.round(WIDTH * view.resolution) ||
                      expectedHeight !== Math.round(HEIGHT * view.resolution))) {
          view.resize(WIDTH, HEIGHT, scale);
          invalidate = true;
        }
      }
      const samples = samplesFor(quality);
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
      return height === renderHeight && expectedWidth > 0 && expectedHeight > 0 &&
        expectedWidth === gl.drawingBufferWidth && expectedHeight === gl.drawingBufferHeight;
    },
    dispose() {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    }
  };
}
