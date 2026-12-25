"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { test } = require("node:test");
const guards = require("./run-unattended");
const { createCursor } = require("./log-cursor");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "tuning-cursor-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const logs = path.join(root, "logs");
  fs.mkdirSync(logs);
  const file = path.join(logs, "launcher.log");
  fs.writeFileSync(file, "\uFEFFold\r\n\r\n");
  const runtime = {
    verified: true, runtimeMode: "formal_runtime", processPath: path.join(root, "Core.exe"),
    pid: 123, startTicks: "638999999999999999", httpPort: 9123,
    coreSha256: "a".repeat(64), buildIdentity: "b".repeat(64), payloadClosure: "c".repeat(64),
  };
  const open = (patch, previous) => createCursor(root, { ...runtime, ...patch }, guards, previous);
  const cursor = open();
  const start = cursor.start();
  const append = bytes => fs.appendFileSync(file, bytes);
  return { root, file, cursor, start, append, open, runtime };
}

test("a stale descriptor permits cold start only after ESRCH and an empty Core inventory", async t => {
  const { root } = fixture(t);
  const file = path.join(root, "launcher_ports.json");
  const ports = JSON.stringify({ pid: 111, httpPort: 1222, socketPort: 1223 });
  fs.writeFileSync(file, ports);
  let reason = "ESRCH";
  let owners = [];
  t.mock.method(process, "kill", (pid, signal) => {
    assert.equal(pid, 111);
    assert.equal(signal, 0);
    throw Object.assign(new Error(reason), { code: reason });
  });
  t.mock.method(require("child_process"), "spawnSync", () => ({ status: 0, stdout: JSON.stringify(owners) }));
  assert.equal(await guards.discoverPort(root), null);
  assert.equal(fs.readFileSync(file, "utf8"), ports);
  owners = [{ pid: 222 }];
  await assert.rejects(guards.discoverPort(root), { code: "unverified_launcher_process_present" });
  owners = [];
  reason = "EPERM";
  await assert.rejects(guards.discoverPort(root), /legacy_http_ports_pid_not_running/);
  fs.writeFileSync(file, "{}");
  await assert.rejects(guards.discoverPort(root), /legacy_http_ports_shape_invalid/);
});

test("read only new bytes, including a burst above the old window", t => {
  const { file, cursor, start, append } = fixture(t);
  assert.equal(start.total, 2);
  const observed = [];
  const read = fs.readSync;
  t.mock.method(fs, "readSync", (...args) => {
    const count = read(...args);
    observed.push([args[4], count]);
    return count;
  });
  append("甲".repeat(21845) + "乙\r\n" + "noise\n".repeat(3001));
  const batch = cursor.poll();
  const records = batch.after(start);
  assert.equal(records.length, 3002);
  assert.equal(records[0].line, "甲".repeat(21845) + "乙");
  assert.equal(records[0].byteStart, start.byteOffset);
  records.forEach((r, i) => {
    assert.equal(r.generation, start.generation);
    assert.equal(r.lineNumber, i + 3);
    if (i) assert.equal(r.byteStart, records[i - 1].byteEnd);
  });
  const end = records.at(-1).byteEnd;
  assert.equal(end, fs.statSync(file).size);
  cursor.poll();
  assert.deepEqual(observed, [[start.byteOffset, 65536], [start.byteOffset + 65536, end - start.byteOffset - 65536]]);
});

test("UTF-8 scalars, CRLF and unfinished evidence across appends", t => {
  const { cursor, append, start } = fixture(t);
  for (const byte of Buffer.from("装备😀\r")) {
    append(Buffer.from([byte]));
    const partial = cursor.poll();
    assert.deepEqual(partial.after(start), []);
    assert.throws(() => partial.checkpoint(), /incomplete_boundary/);
  }
  append("\nnext");
  assert.equal(cursor.poll().after(start)[0].line, "装备😀");
  append("!\n");
  assert.equal(cursor.poll().after(start)[1].line, "next!");
  append("partial");
  cursor.poll();
  assert.throws(() => cursor.finish(true), /incomplete_boundary/);
});

test("opener replay verifies every prefix, interval, generation and retirement", t => {
  const { cursor, open, append, start } = fixture(t);
  append("handoff\n");
  const pre = cursor.poll().checkpoint();
  append("snapshot\n");
  const end = cursor.poll().checkpoint();
  const proof = cursor.finish();
  for (const patch of [{ total: 9 }, { byteOffset: pre.byteOffset - 1 },
    { fileId: "wrong" }, { sha256: end.sha256 }, { generation: "other" }]) {
    assert.throws(() => open().start([start, { ...pre, ...patch }, end]));
  }
  assert.throws(() => open().start([start, end, pre]), /checkpoint_range/);
  assert.throws(() => open({ startTicks: "639000000000000000" }).start([start]));
  assert.throws(() => open({ verified: false }), /unverified/);
  const next = open();
  next.start(JSON.parse(JSON.stringify([start, pre, end, proof])));
  append("before prompt\n");
  const batch = next.poll();
  assert.deepEqual(batch.after(pre).map(r => r.line), ["snapshot", "before prompt"]);
  assert.throws(() => batch.after({ ...pre, byteOffset: 0 }));
  assert.throws(() => guards.freshLogRecords(start, { total: 2, lines: [] }));
  const prompt = batch.checkpoint();
  assert.throws(() => next.advance(pre), /stale_watermark/);
  next.advance(prompt);
  assert.throws(() => next.poll().after(start));
  assert.deepEqual(next.poll().after(prompt), []);
});

for (const variant of ["truncate", "replace", "regrow", "missing"]) {
  test("reject same-process " + variant, t => {
    const { file, append, cursor } = fixture(t);
    append("appended\n");
    cursor.poll();
    if (variant === "truncate") fs.truncateSync(file, 1);
    if (variant === "missing") fs.unlinkSync(file);
    if (variant === "replace") {
      fs.renameSync(file, file + ".1");
      fs.copyFileSync(file + ".1", file);
    }
    if (variant === "regrow") fs.writeFileSync(file, "0".repeat(50) + "\n");
    assert.throws(() => { cursor.poll(); cursor.finish(true); });
    assert.throws(() => cursor.poll(), /closed/);
  });
}

for (const rotate of [true, false]) {
  test("seal exit before restart, rotation=" + rotate, t => {
    const { file, cursor, start, append, open, runtime } = fixture(t);
    append("commit\n");
    cursor.poll();
    append("archive\n");
    const last = cursor.poll();
    assert.equal(last.after(start)[1].lineNumber, 4);
    assert.throws(() => cursor.assertRuntime({ ...runtime, startTicks: "638999999999999998" }), /runtime_changed/);
    const seal = cursor.finish(true);
    assert.equal(seal.sha256, crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
    assert.throws(() => cursor.poll(), /closed/);
    if (rotate) fs.renameSync(file, file + ".1");
    append("next process\n");
    assert.throws(() => open({}, seal), /restart_not_fresh/);
    const fresh = { pid: 456, startTicks: "639000000000000001" };
    assert.throws(() => open(fresh, { ...seal, sealed: false }));
    const next = open(fresh, seal);
    const begin = next.start();
    assert.notEqual(begin.generation, seal.generation);
    assert.equal(begin.total, rotate ? 1 : 5);
    assert.throws(() => next.poll().after(start));
    append("readback\n");
    assert.deepEqual(next.poll().after(begin).map(r => r.line), ["readback"]);
  });
}
