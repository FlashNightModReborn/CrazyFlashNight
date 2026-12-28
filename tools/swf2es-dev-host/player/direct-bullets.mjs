// DComp only. Observe the *outgoing* immutable XMLSocket payload from the
// current advance. No replacement transport, camera interpolation or extra
// AS2 calls. This pass owns no gameplay state and makes no server decisions.
import { readAsset } from './bridge.mjs';
import { createPass } from './direct-bullets-gl.mjs';

const decoder = new TextDecoder('utf-8', { fatal: true });
const maxPacket = 4 * 1024 * 1024;
const maxCount = 1024;
const styles = 17;
function requireValue(ok) {
  if (!ok) throw Error('invalid direct bullet data');
}
function integer(token, min = 0, max = 2147483647) {
  requireValue(typeof token === 'string' && token.length <= 10 && /^(0|[1-9][0-9]*)$/.test(token));
  const v = Number(token);
  requireValue(v >= min && v <= max);
  return v;
}
function number(token, min, max) {
  requireValue(typeof token === 'string' && token.length <= 128 &&
    /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(token));
  const v = Math.fround(Number(token));
  requireValue(Number.isFinite(v) && v >= min && v <= max);
  return v;
}

// Same field order, limits and optional fields as BulletVisualWireQ2.cs.
// Only the committed Q2-R channel of VisualWireNegotiator (offer 1) can
// produce these packets. Legacy/shadow rows have no authority in this pass.
export function readFrame(bytes) {
  requireValue(bytes instanceof Uint8Array && bytes[0] === 70 && bytes.length <= maxPacket);
  const start = bytes.indexOf(5);
  if (start < 0) return null;
  const split = bytes.indexOf(1);
  requireValue(split >= 2 && split < start && split <= 390);
  // Section 1 (hit numbers), UI and input can contain arbitrary text. Decode
  // only camera and section 5, leaving all other message bodies untouched.
  const camera = decoder.decode(bytes.subarray(1, split)).split('|', 4);
  requireValue(camera.length === 3);
  const projection = [number(camera[0], -1e6, 1e6), number(camera[1], -1e6, 1e6),
    number(camera[2], 0, 20)];
  requireValue(projection[2] > 0);
  let end = start + 1;
  while (end < bytes.length && bytes[end] >= 32) end++;
  requireValue(end < bytes.length && (bytes[end] === 0 ||
    (bytes[end] >= 6 && bytes[end] <= 9) || bytes[end] === 11));
  const text = decoder.decode(bytes.subarray(start + 1, end));
  let from = text.indexOf(';');
  const header = from < 0 ? text.length : from;
  requireValue(header <= 96);
  const tokens = text.slice(0, header).split('|', 9);
  requireValue(tokens.length === 8 && tokens[0] === 'Q2' && tokens[1] === '1' &&
    tokens[6] === '0' && tokens[7] === 'R');
  const epoch = integer(tokens[2], 1), sequence = integer(tokens[3], 1);
  const frame = integer(tokens[4]), count = integer(tokens[5], 0, maxCount);
  requireValue((from >= 0) === (count > 0));
  const items = new Float32Array(count * 8);
  let sprites = 0;
  for (let i = 0; i < count; i++) {
    const next = text.indexOf(';', from + 1);
    const last = next < 0 ? text.length : next;
    requireValue((next < 0) === (i === count - 1) && last - from <= 800);
    const row = text.slice(from + 1, last).split(',', 8);
    const tag = integer(row[0], 0, 4095), style = tag % 256, mask = tag >>> 8;
    requireValue(style < styles);
    const base = i * 8;
    items[base] = style;
    if (style >= 2) sprites++;
    items[base + 1] = number(row[1], -1e6, 1e6);
    items[base + 2] = number(row[2], -1e6, 1e6);
    let cursor = 3;
    items[base + 3] = mask & 1 ? number(row[cursor++], -1e5, 1e5) : 0;
    items[base + 4] = mask & 2 ? number(row[cursor++], -1e4, 1e4) : 100;
    items[base + 5] = mask & 4 ? number(row[cursor++], -1e4, 1e4) : 100;
    items[base + 6] = mask & 8 ? number(row[cursor++], 0, 100) : 100;
    requireValue(cursor === row.length);
    from = next;
  }
  return { epoch, sequence, frame, count, camera: projection, items, sprites };
}

function color(hex) {
  requireValue(/^#[0-9a-f]{6}$/i.test(hex));
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
}
export function packStyles(catalog) {
  // Both the AS2 capability order and the local image coordinates originate
  // in the host's installed v2 catalog. No game resources are embedded in JS.
  requireValue(catalog.schema === 'cf7-combat-bullet-styles.v2' &&
    catalog.styles.length === styles && catalog.atlas.path === 'data/combat_visuals/bullets-atlas.v2.png');
  const { width, height } = catalog.atlas;
  requireValue([width, height].every(n => Number.isInteger(n) && n > 0 && n <= 2048));
  const data = [];
  for (const [i, item] of catalog.styles.entries()) {
    const s = item.visual;
    requireValue(s.frameIndex === 0 && s.registrationPx.length === 2 && s.registrationPx.every(n => n === 0));
    if (i < 2) {
      requireValue(s.kind === 'triangle' && item.id === (i === 0 ? 'plain' : 'enhanced'));
      const points = s.verticesPx.flat();
      requireValue(points.length === 6);
      data.push(...points, ...color(s.fill), ...color(s.glow?.color ?? '#000000'),
        s.glow?.blurX ?? 0, s.glow?.blurY ?? 0, s.glow ? 1 : 0, 0, 0,0,0,0, 0,0,0,0);
    } else {
      requireValue(s.kind === 'sprite' && s.offsetPx.length === 2 && s.sizePx.length === 2);
      const [x, y, w, h] = s.atlasRectPx;
      requireValue([x, y, w, h].every(Number.isInteger) && w > 0 && h > 0 &&
        x >= 2 && y >= 2 && x + w <= width - 2 && y + h <= height - 2);
      data.push(0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,0,1, ...s.offsetPx, ...s.sizePx,
        x / width, y / height, (x + w) / width, (y + h) / height);
    }
  }
  requireValue(data.length === styles * 24 && data.every(v => Number.isFinite(v) && Math.abs(v) < 2048));
  return Float32Array.from(data);
}

async function loadProfiles(signal) {
  const [json, png] = await Promise.all([
    readAsset('/res/data/combat_visuals/bullet_styles.v2.json', signal),
    readAsset('/res/data/combat_visuals/bullets-atlas.v2.png', signal)
  ]);
  requireValue(json && json.length <= 1024 * 1024 && png && png.length <= 4 * 1024 * 1024);
  const catalog = JSON.parse(decoder.decode(json));
  const table = packStyles(catalog);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', png));
  requireValue(Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') === catalog.atlas.sha256);
  const image = await createImageBitmap(new Blob([png], { type: 'image/png' }),
    { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' });
  if (image.width !== catalog.atlas.width || image.height !== catalog.atlas.height) {
    image.close();
    throw Error('bullet atlas dimensions');
  }
  return { table, image };
}

export function createDirectBullets(log, load = loadProfiles, start = createPass) {
  const controller = new AbortController();
  const counts = {
    packets: 0, q2: 0, absent: 0, rejected: 0, unsafeSteps: 0,
    drawnFrames: 0, repeats: 0, triangles: 0, sprites: 0
  };
  let assets, pass, open = true;
  let batch = false, messages = 0, pending = null, current = null, drawn = null;
  let connection = 0, retired = 0, epoch = 0, sequence = 0, frame = 0;
  function summary(reason) {
    log('direct_bullets ' + reason + ' ' + Object.entries(counts).map(([k,v]) => k + '=' + v).join(' '));
  }
  load(controller.signal).then(data => {
    if (!open) return data.image.close();
    assets = data;
    log('direct_bullets catalog=ready projection=F5-Q2');
  }, () => {
    if (open) log('direct_bullets catalog=unavailable');
  });
  function clear() {
    pending = current = null;
    epoch = sequence = frame = 0;
  }
  return {
    // redraw on a disappearance too. The caller renders the whole world
    // before this pass, so a clear requires no access to the world's pixels.
    get dirty() { return !!assets && current !== drawn; },
    beginAdvance() {
      batch = true;
      messages = 0;
      pending = null;
    },
    observe(bytes, id) {
      if (!open || id <= retired || id < connection) return;
      if (!bytes) {
        retired = id;
        clear();
        return;
      }
      if (bytes[0] !== 70) return;
      if (id !== connection) {
        clear();
        connection = id;
      }
      counts.packets++;
      if (!batch) {
        current = null;
        counts.unsafeSteps++;
        return;
      }
      messages++;
      pending = null;
      try {
        const next = readFrame(bytes);
        if (!next) { counts.absent++; return; }
        requireValue(next.epoch > epoch || (next.epoch === epoch &&
          next.sequence > sequence && next.frame >= frame));
        counts.q2++;
        epoch = next.epoch;
        sequence = next.sequence;
        frame = next.frame;
        if (next.count) pending = next;
      } catch {
        counts.rejected++;
      }
    },
    endAdvance(steps) {
      batch = false;
      if (steps === 0 && messages === 0) return;
      // A catch-up call may advance multiple logical frames. Only its last
      // full snapshot could match the drawn world, and an incomplete batch
      // cannot tell us which tick is missing. Never reuse an older pose.
      if (steps === messages && steps > 0) current = pending;
      else {
        if (messages || current) counts.unsafeSteps++;
        current = null;
      }
      pending = null;
    },
    draw(view) {
      if (!open || !assets) return;
      if (!current) { drawn = null; return; }
      if (!pass) {
        pass = start(view.gl, assets);
        assets.image.close();
        assets.image = null;
      }
      pass.draw(current);
      if (drawn !== current) {
        counts.drawnFrames++;
        counts.triangles += current.count - current.sprites;
        counts.sprites += current.sprites;
        if (counts.drawnFrames === 1 || counts.drawnFrames % 300 === 0) summary('submit');
      } else counts.repeats++;
      drawn = current;
    },
    close() {
      if (!open) return;
      open = false;
      controller.abort();
      assets?.image?.close();
      pass?.close();
      clear();
      drawn = null;
      summary('close');
    }
  };
}
