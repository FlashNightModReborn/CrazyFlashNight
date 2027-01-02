export const WIDTH = 1024, HEIGHT = 576;
const buttons = [1, 4, 2]; // DOM button -> buttons mask
const press = new Map([[513, 0], [515, 0], [516, 2], [518, 2], [519, 1], [521, 1]]);
const release = new Map([[514, 0], [517, 2], [520, 1]]);

export function mapPoint({ x, y, width, height }) {
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const scale = Math.min(width / WIDTH, height / HEIGHT);
  // Preserve the off-stage coordinates of captured drags and releases.
  return { x: (x - width / 2) / scale + WIDTH / 2, y: (y - height / 2) / scale + HEIGHT / 2 };
}

export function pointerBridge(getPointer, paint, setHeight, setRootLayout, moveDown = false) {
  let session, seq = 0, floor = 1, command = 0, held = 0, last = null;
  const retired = new Set();

  function lift(pointer, button, point, canceled) {
    if (!(held & buttons[button])) return;
    held &= ~buttons[button];
    pointer.handle('up', { ...point, button, buttons: held, canceled });
  }
  function cancel() {
    const p = getPointer();
    if (p && last) {
      const point = { ...last, time: performance.now() };
      for (const button of [0, 1, 2]) lift(p, button, point, true);
      p.handle('leave', { ...point, buttons: 0 });
    }
    held = 0;
    last = null;
  }
  function input(msg, p) {
    const { message, flags, data } = msg;
    if (message === 675) {
      // AVM1 keeps a drag captured on leave. WM_CANCELMODE travels separately.
      p.handle('leave', last ?? { x: -1, y: -1, buttons: 0 });
      return true;
    }
    const point = mapPoint(msg);
    if (!point || !Number.isInteger(flags) || flags < 0 || flags > 127) return false;
    point.shiftKey = Boolean(flags & 4);
    point.ctrlKey = Boolean(flags & 8);
    point.time = performance.now();
    if (message === 512) {
      // A move can be the first proof of a release lost outside the window.
      const mask = (flags & 3) | ((flags & 16) >>> 2);
      for (const button of [0, 1, 2]) {
        if (!(mask & buttons[button])) lift(p, button, point, true);
      }
      p.handle('move', { ...point, buttons: held });
    } else if (press.has(message)) {
      const button = press.get(message);
      if (held & buttons[button]) {
        p.handle('move', { ...point, buttons: held });
      } else {
        held |= buttons[button];
        // The first down may enter user code and throw before input() returns.
        // Keep a release target even if the pointer has never moved.
        last = point;
        p.handle('down', { ...point, button, buttons: held });
      }
    } else if (release.has(message)) {
      const button = release.get(message);
      // A physical button can come up after the host already canceled it.
      if (held & buttons[button]) lift(p, button, point, false);
      else p.handle('move', { ...point, buttons: held });
    } else if (message === 522 && Number.isInteger(data)) {
      p.wheel({ ...point, buttons: held }, (data >> 16) / 120);
    } else if (Number.isInteger(message) && message >= 523 && message <= 526) {
      // XBUTTON and horizontal wheel have no matching Flash button event.
      p.handle('move', { ...point, buttons: held });
    } else return false;
    last = point;
    return true;
  }
  // Validate both parts before the first event. The new left press belongs to
  // the next epoch. A canceled or retired session cannot reopen through a pair.
  function validPart(w) {
    return w?.op === 'input' && w.id === undefined && w.session === undefined &&
      [w.seq, w.epoch, w.gesture, w.geometry, w.x, w.y, w.width, w.height, w.flags].every(Number.isSafeInteger) &&
      w.geometry >= 0 && w.geometry <= 0xffffffff && w.width <= 0x7fffffff && w.height <= 0x7fffffff &&
      w.x >= 0 && w.y >= 0 && w.x < w.width && w.y < w.height && w.data === 0 &&
      Number.isFinite(w.acceptedQpcMs) && w.acceptedQpcMs >= 0;
  }
  function receive(msg) {
    const { session: s, id, epoch, seq: n, op } = msg;
    if (typeof s !== 'string' || !/^[0-9a-f]{16}$/i.test(s) || typeof id !== 'string' ||
        !id.startsWith(s + '-') || !/^\d+$/.test(id.slice(17))) return false;
    const c = Number(id.slice(17));
    if (!Number.isSafeInteger(c) || c < 1 || !Number.isSafeInteger(epoch)) return false;
    if (s !== session) {
      if (op !== 'cancel' || epoch !== 1 || n !== 0 || retired.has(s)) return false;
      cancel();
      if (session) retired.add(session);
      session = s;
      command = seq = 0;
      floor = 1;
    }
    if (c <= command) return false;
    command = c;
    if (op === 'paint') {
      if (n !== 0 || epoch !== 0) return false;
      if (msg.samples !== undefined && ![0, 1, 2, 4].includes(msg.samples)) return false;
      if (setRootLayout) {
        if (setRootLayout(msg.width, msg.height, msg.renderHeight, msg.samples) !== true) return false;
      } else if (msg.renderHeight !== undefined && msg.renderHeight !== 0 &&
          setHeight?.(msg.renderHeight, msg.samples) !== true) return false;
      return paint();
    }
    if (epoch < 1 || epoch > 8388606) return false;
    if (op === 'cancel' && n === 0) {
      // A graceful retirement may repeat an earlier floor. Always release,
      // never allow that control message to admit previously stale packets.
      floor = Math.max(floor, epoch);
      cancel();
      return true;
    }
    if (moveDown && op === 'move-down') {
      const a = msg.move, b = msg.down;
      if (!validPart(a) || !validPart(b) || a.message !== 512 || b.message !== 513 ||
          a.seq <= seq || b.seq !== a.seq + 1 || b.seq !== n || n > 2147483645 ||
          a.epoch < floor || b.epoch !== a.epoch + 1 || b.epoch !== epoch || epoch > 8388605 ||
          a.gesture !== 0 || b.gesture < 1 || b.gesture > 0xffffffff ||
          a.flags < 0 || a.flags > 12 || (a.flags & ~12) !== 0 || b.flags !== (a.flags | 1) ||
          a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height ||
          a.geometry !== b.geometry) return false;
      // Reserve the edge sequence before calling user code. A partial throw is
      // unknown delivery. Only a later release may recover the owning pipe.
      seq = n;
      floor = epoch;
      const p = getPointer();
      return Boolean(p && input(a, p) && session === s && command === c && input(b, p));
    }
    if (op !== 'input' || epoch < floor || epoch > 8388605 || !Number.isSafeInteger(n) || n <= seq || n > 2147483645) return false;
    seq = n;
    floor = epoch;
    const p = getPointer();
    return Boolean(p && input(msg, p));
  }
  return { receive, cancel };
}
