"use strict";

// One cursor per verified Launcher lifetime. Only this module can issue a live
// snapshot. A second Node process must replay and check the opener's boundaries.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { TextDecoder } = require("util");

function requireLog(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code, phase: "logs" });
}

function digest(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function runtimeKey(runtime) {
  const fields = ["coreSha256", "buildIdentity", "payloadClosure"];
  requireLog(runtime && runtime.verified === true
    && Number.isInteger(runtime.pid) && runtime.pid > 0
    && Number.isInteger(runtime.httpPort) && runtime.httpPort > 0
    && /^[1-9]\d+$/.test(runtime.startTicks || "")
    && /^(formal_runtime|isolated_candidate)$/.test(runtime.runtimeMode)
    && path.isAbsolute(runtime.processPath || "")
    && fields.every(key => /^[a-f0-9]{64}$/i.test(runtime[key] || "")),
  "log_runtime_unverified");
  return digest(JSON.stringify([runtime.pid, runtime.httpPort, runtime.startTicks,
    runtime.runtimeMode, runtime.processPath, ...fields.map(key => runtime[key].toUpperCase())]));
}

function createCursor(root, runtime, guards, previous) {
  const logs = path.join(root, "logs");
  const file = path.join(logs, "launcher.log");
  const identity = runtimeKey(runtime);
  if (previous) {
    requireLog(previous.sealed === true && previous.pid !== runtime.pid
      && BigInt(previous.startTicks) < BigInt(runtime.startTicks), "log_restart_not_fresh");
  }
  let fileId;
  let generation;
  let offset = 0;
  let total = 0;
  let floor = 0;
  let pending = Buffer.alloc(0);
  let closed = false;
  let observedSize = 0n;
  const hash = crypto.createHash("sha256");
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const records = [];
  const marks = new Map();

  function inspect(stat) {
    guards.assertRegularFileLstat(stat, file, "logs");
    requireLog(stat.ino > 0n && stat.size <= BigInt(Number.MAX_SAFE_INTEGER), "log_identity_unavailable");
    const id = [stat.dev, stat.ino, stat.birthtimeNs].join(":");
    if (!fileId) {
      fileId = id;
      generation = digest(JSON.stringify([root, file, identity, id]));
    }
    requireLog(id === fileId, "log_file_replaced");
    requireLog(stat.size >= observedSize && stat.size >= BigInt(offset), "log_truncated");
    observedSize = stat.size;
    return Number(stat.size);
  }

  function inspectPath() {
    guards.assertCanonicalDirectoryChain(root, logs, "logs");
    requireLog(fs.realpathSync.native(file) === file, "log_noncanonical");
    inspect(fs.lstatSync(file, { bigint: true }));
  }

  // Concurrent growth is normal. Freeze one read ceiling and leave later
  // appends for the next poll. A fault poisons this cursor, including on exit.
  function withFile(fn) {
    requireLog(!closed, "log_cursor_closed");
    closed = true;
    inspectPath();
    const fd = fs.openSync(file, "r");
    try {
      fn(fd, inspect(fs.fstatSync(fd, { bigint: true })));
      inspect(fs.fstatSync(fd, { bigint: true }));
      inspectPath();
    } finally {
      fs.closeSync(fd);
    }
    closed = false;
  }

  function scan(fd, start, end, accept) {
    if (end === start) return;
    const block = Buffer.allocUnsafe(Math.min(65536, end - start));
    for (let pos = start; pos < end;) {
      const size = fs.readSync(fd, block, 0, Math.min(block.length, end - pos), pos);
      requireLog(size > 0, "log_gap_after_watermark");
      accept(block.subarray(0, size));
      pos += size;
    }
  }

  // Split bytes at LF, never decode a partial scalar or count an unfinished line.
  function append(block, retain) {
    hash.update(block);
    const base = offset - pending.length;
    const bytes = pending.length ? Buffer.concat([pending, block]) : block;
    offset += block.length;
    let start = 0;
    for (let end; (end = bytes.indexOf(10, start)) !== -1; start = end + 1) {
      const stop = end > start && bytes[end - 1] === 13 ? end - 1 : end;
      let line = utf8.decode(bytes.subarray(start, stop));
      if (total === 0) line = line.replace(/^\uFEFF/, "");
      total++;
      if (retain) records.push(Object.freeze({
        line, lineNumber: total, generation, byteStart: base + start, byteEnd: base + end + 1,
      }));
    }
    pending = Buffer.from(bytes.subarray(start));
  }

  function boundary() {
    requireLog(!pending.length, "log_incomplete_boundary");
    const mark = Object.freeze({
      generation, fileId, pid: runtime.pid, startTicks: runtime.startTicks,
      byteOffset: offset, total, sha256: hash.copy().digest("hex"),
      capturedAt: new Date().toISOString(),
    });
    marks.set(total, mark);
    return mark;
  }

  function match(mark) {
    const issued = mark && marks.get(mark.total);
    requireLog(issued && ["generation", "fileId", "pid", "startTicks", "byteOffset", "sha256"]
      .every(key => issued[key] === mark[key]), "log_watermark_mismatch");
  }

  function start(checkpoints = []) {
    requireLog(!fileId, "log_generation_started");
    withFile((fd, size) => {
      // Fresh launches count the old bytes for absolute positions only. Never
      // import an event from a previous runtime, even if no rotation occurred.
      if (!checkpoints.length) scan(fd, 0, size, bytes => append(bytes, false));
      for (const [i, mark] of checkpoints.entries()) {
        requireLog(mark && mark.generation === generation && Number.isSafeInteger(mark.byteOffset)
          && mark.byteOffset >= offset && mark.byteOffset <= size, "log_checkpoint_range");
        scan(fd, offset, mark.byteOffset, bytes => append(bytes, i > 0));
        if (i === 0) floor = total;
        boundary();
        match(mark);
      }
    });
    if (!checkpoints.length) floor = total;
    return boundary();
  }

  function poll() {
    requireLog(fileId, "log_not_started");
    withFile((fd, size) => scan(fd, offset, size, bytes => append(bytes, true)));
    const bytesRead = offset;
    const count = total;
    return Object.freeze({
      total, generation, byteOffset: offset, pendingBytes: pending.length,
      capturedAt: new Date().toISOString(),
      checkpoint() {
        requireLog(!closed && offset === bytesRead, "log_stale_snapshot");
        return boundary();
      },
      after(mark) {
        match(mark);
        requireLog(mark.total >= floor && mark.total <= count, "log_gap_after_watermark");
        return records.slice(mark.total - floor, count - floor);
      },
    });
  }

  function advance(mark) {
    match(mark);
    requireLog(mark.total === total && mark.byteOffset === offset, "log_stale_watermark");
    records.length = 0;
    floor = total;
    marks.clear();
    marks.set(total, mark);
  }

  // After the prompt, pass each completed line to the verifier exactly once.
  // Keep only an incomplete UTF-8 tail here, including across empty polls.
  function drain() {
    const snapshot = poll();
    const batch = records.splice(0);
    floor = total;
    marks.clear();
    return { snapshot, records: batch };
  }

  function assertRuntime(current) {
    requireLog(runtimeKey(current) === identity, "log_runtime_changed");
  }

  // One independent prefix check at hand-off/seal catches truncate + regrow
  // between observations. This is never part of the polling loop.
  function finish(sealed = false) {
    const last = boundary();
    withFile((fd, size) => {
      if (sealed) requireLog(size === offset, "log_changed_after_exit");
      const replay = crypto.createHash("sha256");
      scan(fd, 0, offset, bytes => replay.update(bytes));
      requireLog(replay.digest("hex") === last.sha256, "log_prefix_changed");
    });
    closed = true;
    if (sealed) requireLog(observedSize === BigInt(offset), "log_changed_after_exit");
    return { ...last, sealed, root, file, runtimeSha256: identity };
  }

  return { start, poll, advance, drain, assertRuntime, finish };
}

module.exports = { createCursor };
