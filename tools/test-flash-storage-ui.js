#!/usr/bin/env node
'use strict';
// Executes the production quota controller/renderers in a minimal DOM. No parser/transaction reimplementation.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'launcher/web/bootstrap-main.js'), 'utf8');
const start = source.indexOf('  // ── Flash 本地存储配额状态');
const end = source.indexOf('  function applyFontPackStatus(', start);
assert(start >= 0 && end > start, 'production quota block markers');
function element() {
    const classes = new Set();
    return { hidden: false, textContent: '', dataset: {}, style: {}, disabled: false,
        classList: { add: (...xs) => xs.forEach(x => classes.add(x)), remove: (...xs) => xs.forEach(x => classes.delete(x)),
            contains: x => classes.has(x), toggle: (x, on) => on ? classes.add(x) : classes.delete(x) },
        setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k]; }, appendChild() {} };
}
function controller() {
    const sent = [], cues = [], events = [], timers = new Map();
    let nextTimer = 1;
    const c = vm.createContext({ storageAlertEl: element(), storageAlertTitleEl: element(),
        storageAlertDetailEl: element(), storageAlertFixBtn: element(),
        setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
        clearTimeout: id => { timers.delete(id); },
        send: msg => { sent.push(msg); return true; }, playUiCue: x => cues.push(x), channelEvent: x => events.push(x) });
    vm.runInContext(source.slice(start, end), c);
    return { c, sent, cues, events, timers,
        fireTimers() { for (const [id, t] of [...timers.entries()]) { timers.delete(id); t.fn(); } },
        query() { assert(c.requestFlashStorageStatus()); return sent.at(-1).requestId; },
        reply(msg, isSet = false) { c.applyFlashStorageResponse(msg, isSet); },
        state() { return c._flashStorageStatus; } };
}
const known = (requestId, limitKb = 1024) => ({ ok: true, requestId, quotaKnown: true, limitKb, unlimited: limitKb === -2,
    limitBytes: limitKb === -2 ? null : limitKb * 1024, usedBytes: 40000, usedFiles: 2, source: 'local_settings',
    status: 'ok', needsAttention: false, canModifyNow: true });
let assertions = 0;
function test(name, fn) { fn(); assertions++; console.log('PASS ' + name); }

test('unknown nullable quota replaces stale numeric state without full meter or preset inference', () => {
    const t = controller();
    t.reply(known(t.query()));
    const id = t.query();
    t.reply({ ...known(id), ok: false, quotaKnown: false, limitKb: null, limitBytes: null,
        status: 'unknown', error: 'local_body_length_mismatch', needsAttention: true });
    assert.equal(t.state().limitKb, null);
    assert.equal(t.c.fmtStorageLimit(t.state()), '未知');
    assert.equal(t.c.storageAlertTitleEl.textContent, 'Flash 本地存储配额未知');
    assert(!t.c.storageAlertDetailEl.textContent.includes('已满'));
});
test('old Host parse failure cannot turn fallback 100KB into verified over-quota', () => {
    const t = controller(); t.query();
    t.reply({ ok: false, limitKb: 100, status: 'exceeded', usedBytes: 1257219, error: 'local_body_length_mismatch' });
    assert.equal(t.state().quotaKnown, false);
    assert.equal(t.state().status, 'unknown');
});
test('read in flight is retired when set starts and cannot overwrite acknowledged write', () => {
    const t = controller(); const readId = t.query();
    assert(t.c.setFlashStorageLimit(-2)); const writeId = t.sent.at(-1).requestId;
    t.reply(known(readId, 100)); assert.equal(t.state(), null);
    t.reply(known(writeId, -2), true);
    t.reply(known(readId, 100)); assert.equal(t.state().limitKb, -2);
    t.reply(known(writeId, 100), true); assert.equal(t.state().limitKb, -2); // duplicate set response
    assert.equal(t.cues.length, 1);
});
test('exact status request identity prevents late refresh overwriting a newer sample', () => {
    const t = controller(); const id1 = t.query();
    assert.equal(t.c.requestFlashStorageStatus(), false);
    t.reply(known(id1)); const id2 = t.query();
    t.reply(known(id1, 100)); assert.equal(t.state().limitKb, 1024);
    t.reply(known(id2, 10240)); assert.equal(t.state().limitKb, 10240);
});
test('failed set history survives fresh read without becoming current read failure or success receipt', () => {
    const t = controller(); t.reply(known(t.query()));
    t.c.setFlashStorageLimit(-2); const id = t.sent.at(-1).requestId;
    t.reply({ ...known(id), ok: false, error: 'partial_write_failed:IOException', writeState: 'partial' }, true);
    assert.equal(t.c._flashStorageLastSetResult.writeState, 'partial');
    t.reply(known(t.query(), -2));
    assert.equal(t.state().error, null);
    assert.equal(t.c._flashStorageLastSetResult.ok, false);
    assert.equal(t.c._flashStorageLastSetResult.writeState, 'partial');
    assert(t.c.storageAlertDetailEl.textContent.includes('当前读取上限 无限制。上次调整：'));
});
test('unknown write result remains distinct from a successful later query', () => {
    const t = controller(); t.reply(known(t.query())); t.c.setFlashStorageLimit(-2);
    t.reply({ ...known(t.sent.at(-1).requestId), ok: false, error: 'write_unconfirmed:FileCommitUnconfirmedException', writeState: 'unknown' }, true);
    t.reply(known(t.query(), -2));
    assert.equal(t.c._flashStorageLastSetResult.writeState, 'unknown');
    assert(t.c.storageAlertDetailEl.textContent.includes('不代表上次调整成功'));
});
test('legacy status may be observed once but never crosses a set request boundary', () => {
    const t = controller(); t.query(); t.reply({ ...known(undefined), quotaKnown: undefined });
    assert.equal(t.state().limitKb, 1024); t.c.setFlashStorageLimit(-2);
    t.reply(known(t.sent.at(-1).requestId, -2), true);
    t.query(); t.reply({ ...known(undefined, 100), quotaKnown: undefined });
    assert.equal(t.state().limitKb, -2);
});
test('wrong or missing set identity does not release busy or manufacture a result', () => {
    const t = controller(); t.c.setFlashStorageLimit(-2); const id = t.sent.at(-1).requestId;
    t.reply(known(id + 1, -2), true); t.reply(known(undefined, -2), true);
    assert.equal(t.c._flashStorageBusy, true); assert.equal(t.c._flashStorageLastSetResult, null);
    t.reply(known(id, -2), true); assert.equal(t.c._flashStorageBusy, false);
});
test('explicit local limit survives independent global diagnostic', () => {
    const t = controller(); t.reply({ ...known(t.query(), -2), globalError: 'global_body_length_mismatch', needsAttention: true });
    assert.equal(t.state().limitKb, -2); assert.equal(t.state().quotaKnown, true);
    assert(t.c.storageAlertDetailEl.textContent.includes('全局默认配额读取失败'));
});

function display(t) {
    const ids = ['display-options-slot', 'display-options', 'display-options-home', 'display-close', 'display-sfx', 'display-ambient',
        'display-pm19-pause', 'display-motion-note', 'display-storage-pill', 'display-storage-usage', 'display-storage-fill',
        'display-storage-row', 'display-storage-note'];
    const elems = Object.fromEntries(ids.map(id => [id, element()]));
    const buttons = [100, 1024, 10240, -2].map(kb => Object.assign(element(), { 'data-limit-kb': String(kb) }));
    elems['display-storage-row'].querySelectorAll = () => buttons;
    const container = { innerHTML: '', querySelector: id => elems[id.slice(1)] };
    let module, listener;
    const getState = () => ({ status: t.state(), busy: t.c._flashStorageBusy,
        error: t.state() && t.state().error, lastSetResult: t.c._flashStorageLastSetResult });
    const app = { registerModule: (name, value) => { module = value; }, tryCloseModal() {},
        onMessage: () => () => {}, onFlashStorageChange: f => { listener = f; return () => {}; },
        getFlashStorageState: getState, formatFlashStorageSize: t.c.fmtStorageSize, formatFlashStorageLimit: t.c.fmtStorageLimit,
        formatFlashStorageError: t.c.formatFlashStorageError, refreshFlashStorageStatus() {} };
    const ctx = vm.createContext({ window: { BootstrapApp: app }, document: { getElementById: id => elems[id] } });
    vm.runInContext(fs.readFileSync(path.join(root, 'launcher/web/modules/display.js'), 'utf8'), ctx);
    module.mount(container);
    return { elems, buttons, update: () => listener(getState()) };
}
test('display unknown uses neutral meter and clears every highlighted preset', () => {
    const t = controller(); t.reply(known(t.query())); const d = display(t);
    assert.equal(d.buttons[1]['aria-pressed'], 'true');
    t.reply({ ...known(t.query()), ok: false, quotaKnown: false, limitKb: null, status: 'unknown' }); d.update();
    assert.equal(d.elems['display-storage-pill'].textContent, '配额未知');
    assert.equal(d.elems['display-storage-fill'].style.width, '0%');
    assert(d.buttons.every(x => x['aria-pressed'] === 'false'));
    assert(!d.elems['display-storage-usage'].textContent.includes('/ 100'));
});
test('display low headroom differs from exceeded and read success retains failed set description', () => {
    const t = controller(); t.reply({ ...known(t.query()), status: 'low_headroom', needsAttention: true }); const d = display(t);
    assert.equal(d.elems['display-storage-pill'].textContent, '余量偏低');
    t.c.setFlashStorageLimit(-2);
    t.reply({ ...known(t.sent.at(-1).requestId), ok: false, error: 'write_unconfirmed:FileCommitUnconfirmedException', writeState: 'unknown' }, true);
    t.reply(known(t.query(), -2)); d.update();
    assert(d.elems['display-storage-note'].textContent.includes('上次调整：'));
    assert(d.elems['display-storage-note'].textContent.includes('尚未确认'));
});
test('dropped status response times out and allows a fresh read-only retry without accepting stale reply', () => {
    const t = controller(); const id1 = t.query();
    assert.equal(t.c.requestFlashStorageStatus(), false);
    t.fireTimers();
    const id2 = t.query();
    assert.notEqual(id2, id1);
    t.reply(known(id1, 100)); assert.equal(t.state(), null);
    t.reply(known(id2, 10240)); assert.equal(t.state().limitKb, 10240);
});
test('dropped or mismatched set response times out to unknown without auto-retrying writes', () => {
    const t = controller(); t.reply(known(t.query(), 100));
    t.c.setFlashStorageLimit(10240); const id = t.sent.at(-1).requestId;
    t.reply(known(id + 99, 10240), true);
    assert.equal(t.c._flashStorageBusy, true);
    const sendsBefore = t.sent.length;
    t.fireTimers();
    assert.equal(t.c._flashStorageBusy, false);
    assert.equal(t.sent.length, sendsBefore);
    assert.equal(t.c._flashStorageLastSetResult.ok, false);
    assert.equal(t.c._flashStorageLastSetResult.writeState, 'unknown');
    assert.equal(t.c._flashStorageLastSetResult.error, 'write_unconfirmed:timeout');
    assert.equal(t.cues.at(-1), 'playError');
    // Subsequent read-only refresh works while retaining unknown write result.
    t.reply(known(t.query(), 100));
    assert.equal(t.state().limitKb, 100);
    assert.equal(t.c._flashStorageLastSetResult.writeState, 'unknown');
});
test('post-commit readback mismatch is rendered as unconfirmed error instead of confirm cue', () => {
    const t = controller(); t.reply(known(t.query(), 100));
    t.c.setFlashStorageLimit(10240); const id = t.sent.at(-1).requestId;
    t.reply({ ...known(id, 100), ok: false, error: 'readback_mismatch', writeState: 'unknown', needsAttention: true }, true);
    assert.equal(t.cues.at(-1), 'playError');
    assert.equal(t.c._flashStorageLastSetResult.ok, false);
    assert.equal(t.c._flashStorageLastSetResult.writeState, 'unknown');
    assert.equal(t.state().limitKb, 100);
    assert(t.c.storageAlertDetailEl.textContent.includes('回读结果与目标不一致'));
});
console.log(JSON.stringify({ suite: 'flash-storage-ui', evidence: 'production JavaScript in Node VM + minimal DOM', passed: assertions }));
