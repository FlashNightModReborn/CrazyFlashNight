'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const { isValidAgentSlot, snapshotPlayerSaves, verifyPlayerSavesUnchanged } = require('../player-save-guard');
const { listSaves, cloneSave, inspectSave, deleteAgentSave } = require('../save-manager');
const { HarnessOrchestrator } = require('../harness-orchestrator');
const { startStdioServer } = require('../harness-mcp');

function makeTempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf7-ah-node-'));
  fs.writeFileSync(path.join(dir, 'crossdomain.xml'), '<cross-domain-policy/>', 'utf8');
  const savesDir = path.join(dir, 'saves');
  fs.mkdirSync(savesDir, { recursive: true });

  const sampleSave = {
    version: '3.0',
    lastSaved: '2026-11-16 11:54:30',
    '0': ['玩家一号', '男', 1000, 10, 500, 175, 5, '新人', 10000, 200, [], 0, [], ''],
    '1': Array(28).fill(null),
    '3': 4, '4': [0, 0], '5': [], '7': [0, 0, 0, 0, 0],
    tasks: { tasks_to_do: [], tasks_finished: {}, task_chains_progress: { 主线: 4 } },
    pets: { 宠物信息: [[], [], [], [], []], 宠物领养限制: 5 },
    shop: { 商城已购买物品: [], 商城购物车: [] },
    collection: { 材料: {}, 情报: {} }, infrastructure: {}, ext: {},
    inventory: {
      '背包': {
        '0': { name: 'TTI Glock 19', value: { level: 1 }, lastUpdate: 1700000000000 }
      },
      '装备栏': {},
      '药剂栏': {},
      '仓库': {},
      '战备箱': {}
    }
  };
  fs.writeFileSync(path.join(savesDir, 'cf7_player_real.json'), JSON.stringify(sampleSave), 'utf8');
  return dir;
}

test('player-save-guard allows only cf7_agent_* slots and detects player save writes', () => {
  assert.equal(isValidAgentSlot('cf7_agent_verify_01'), true);
  assert.equal(isValidAgentSlot('slot_1'), false);
  assert.equal(isValidAgentSlot('crazyflasher7_saves'), false);
  assert.equal(isValidAgentSlot('cf7_player_real'), false);
  assert.equal(isValidAgentSlot('cf7_agent_../bad'), false);

  const root = makeTempProject();
  try {
    const baseline = snapshotPlayerSaves(root);
    assert.equal(verifyPlayerSavesUnchanged(baseline).ok, true);

    const cloneRes = cloneSave({
      projectRoot: root,
      fromSlot: 'cf7_player_real',
      toSlot: 'cf7_agent_test_clone',
      patches: {
        roleName: '自动化特工',
        gold: 999999,
        kpoints: 50000,
        level: 45,
        addItems: [{ name: '强化石', value: 20 }]
      }
    });
    assert.equal(cloneRes.ok, true);
    assert.equal(cloneRes.summary.gold, 999999);
    assert.equal(cloneRes.summary.kpoints, 50000);
    assert.equal(cloneRes.summary.level, 45);
    assert.equal(cloneRes.summary.roleName, '自动化特工');
    assert.equal(cloneRes.summary.inventoryCounts.backpack, 2);

    // Player save must be 100% untouched.
    assert.equal(verifyPlayerSavesUnchanged(baseline).ok, true);

    assert.throws(() => cloneSave({
      projectRoot: root,
      fromSlot: 'cf7_player_real',
      toSlot: 'cf7_player_overwrite'
    }), /Invalid agent toSlot/);

    assert.throws(() => deleteAgentSave({
      projectRoot: root,
      slot: 'cf7_player_real'
    }), /Invalid agent slot/);

    const listed = listSaves({ projectRoot: root });
    assert.equal(listed.slots.length, 2);

    const inspected = inspectSave({ projectRoot: root, slot: 'cf7_agent_test_clone' });
    assert.equal(inspected.backpack.length, 2);

    deleteAgentSave({ projectRoot: root, slot: 'cf7_agent_test_clone' });
    assert.equal(listSaves({ projectRoot: root }).slots.length, 1);

    // If player save is externally altered, guard must flag it.
    fs.writeFileSync(path.join(root, 'saves', 'cf7_player_real.json'), '{"tampered":true}', 'utf8');
    const bad = verifyPlayerSavesUnchanged(baseline);
    assert.equal(bad.ok, false);
    assert.equal(bad.violations[0].type, 'modified');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('harness-mcp handles newline-delimited and Content-Length MCP framing', async () => {
  const root = makeTempProject();
  try {
    // 1. Newline framing (standard Codex MCP stdio)
    {
      const input = new PassThrough();
      const output = new PassThrough();
      const chunks = [];
      output.on('data', (c) => chunks.push(c));

      const { server, cleanup } = startStdioServer({ projectRoot: root, input, output });
      input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n');
      input.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
      input.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'cf7_save_list', arguments: {} } }) + '\n');
      input.end();

      await new Promise((r) => setTimeout(r, 80));
      const lines = Buffer.concat(chunks).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(lines.length, 3);
      assert.equal(lines[0].result.protocolVersion, '2025-03-26');
      assert.ok(lines[1].result.tools.some((t) => t.name === 'cf7_session_start'));
      assert.ok(lines[1].result.tools.some((t) => t.name === 'cf7_world_screenshot'));
      assert.ok(lines[1].result.tools.some((t) => t.name === 'cf7_combat_hit_ledger'));
      const listRes = JSON.parse(lines[2].result.content[0].text);
      assert.equal(listRes.slots.length, 1);
      await cleanup();
      void server;
    }

    // 2. Content-Length LSP framing
    {
      const input = new PassThrough();
      const output = new PassThrough();
      const chunks = [];
      output.on('data', (c) => chunks.push(c));

      const { cleanup } = startStdioServer({ projectRoot: root, input, output });
      const msg = JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' });
      const pkt = `Content-Length: ${Buffer.byteLength(msg, 'utf8')}\r\n\r\n${msg}`;
      input.write(pkt);
      input.end();

      await new Promise((r) => setTimeout(r, 80));
      const raw = Buffer.concat(chunks).toString('utf8');
      assert.match(raw, /^Content-Length: \d+\r\n\r\n/);
      const body = JSON.parse(raw.split('\r\n\r\n')[1]);
      assert.equal(body.id, 10);
      await cleanup();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('HarnessOrchestrator.worldAct normalizes relative move_to dx/dz and timeoutFrames', async () => {
  const orch = new HarnessOrchestrator();
  const calls = [];
  orch.activeSession = {
    client: {
      async request(method, params) {
        calls.push({ method, params });
        if (method === 'world.snapshot') {
          return { ok: true, result: { ok: true, data: { hero: { present: true, x: 400, z: 250 } } } };
        }
        return { ok: true, result: { ok: true, data: params } };
      }
    }
  };
  const res = await orch.worldAct({ act: 'move_to', dx: 80, dz: -10, timeoutFrames: 90, run: true });
  assert.equal(res.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'world.snapshot');
  assert.equal(calls[1].method, 'world.act');
  assert.equal(calls[1].params.x, 480);
  assert.equal(calls[1].params.z, 240);
  assert.equal(calls[1].params.maxFrames, 90);
  assert.equal(calls[1].params.run, true);
});

test('HarnessOrchestrator.hitLedger reads the existing Host ledger without world mutation', async () => {
  const orch = new HarnessOrchestrator();
  const calls = [];
  orch.activeSession = {
    client: {
      async request(method, params) {
        calls.push({ method, params });
        return { ok: true, result: { ok: true, rows: [], offset: params.offset, limit: params.limit } };
      }
    }
  };
  const res = await orch.hitLedger({ offset: 5, limit: 20 });
  assert.equal(res.ok, true);
  assert.deepEqual(calls, [{ method: 'combat.hit_ledger', params: { offset: 5, limit: 20 } }]);
});

test('HarnessOrchestrator.worldScreenshot dispatches world.screenshot with composite and rawBgra flags', async () => {
  const orch = new HarnessOrchestrator();
  const calls = [];
  orch.activeSession = {
    client: {
      async request(method, params) {
        calls.push({ method, params });
        return { ok: true, result: { ok: true, width: 1024, height: 576, outputPath: params.outputPath } };
      }
    }
  };
  const res = await orch.worldScreenshot({ outputPath: 'tmp/nv/test.png', composite: true, saveRawBgra: true });
  assert.equal(res.ok, true);
  assert.deepEqual(calls, [{
    method: 'world.screenshot',
    params: { outputPath: 'tmp/nv/test.png', composite: true, saveRawBgra: true }
  }]);
});

// The fixture uses the compact Host byte layout, including the original JSON
// number/key order. The production CLI only emits unbound business seeds.
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createMcpServer } = require('../harness-mcp');
const { prepareDedicatedClone } = require('../../workbench-live-e2e/lib/clone-save-guard');
const { verifyCloneSeed, verifyCloneOrigin, readSlot, slotsRoot, cloneSeedIndex, cloneSeedStamp,
  assertVacantClone, verifiedCloneFiles, admittedClone, readRetirementProof } = require('../lib/harness-save-files');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
const sourceSlot = 'cf7_player_real';
const target = 'cf7_agent_mock_exit';
const fileFor = (dir, slot = target) => path.join(dir, 'saves', slot + '.json');
const headFor = (dir, slot = target) => path.join(slotsRoot(dir), slot + '.json');
const fixture = t => {
  const dir = makeTempProject();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const branch = (projectRoot, options = {}) => cloneSave({ projectRoot, fromSlot: sourceSlot, toSlot: target, ...options });
const remove = projectRoot => deleteAgentSave({ projectRoot, slot: target });

function envelope(data, slot, saveId, rev, prior = '', legacyStamp) {
  const id = rev === 1 ? 'import.' + saveId : saveId + '.' + (rev - 1) + '.42.1';
  const binding = {
    slot, saveId, baseRev: rev - 1, commitId: id, kind: rev === 1 ? 'import' : 'manual',
    operationId: rev === 1 ? 'legacy.' + saveId : id, attempt: 1, v: 1, rev, patch: ''
  };
  if (legacyStamp) binding.legacyStamp = legacyStamp;
  if (prior) binding.baseDigest = prior;
  const body = JSON.stringify(data);
  binding.digest = digest(JSON.stringify(binding) + body);
  return { binding, raw: '{"_store":' + JSON.stringify(binding) + ',' + body.slice(1) };
}

test('imported child maps are independent from the verified old source', t => {
  const root = fixture(t);
  const slot = 'bookrun_' + '5'.repeat(24);
  const old = path.join(root, 'saves', 'book-checkpoints', slot);
  const originals = path.join(slotsRoot(root), '.legacy-originals', slot);
  fs.mkdirSync(old, { recursive: true });
  fs.mkdirSync(originals, { recursive: true });
  const file = path.join(old, 'A04.ckpt'), source = Buffer.from('original');
  fs.writeFileSync(file, source);
  const index = JSON.stringify({ ...JSON.parse(cloneSeedIndex(digest('child'))), 'fp.A04': digest(source) });
  for (const bytes of ['child', source]) fs.writeFileSync(path.join(originals, digest(bytes) + '.bak'), bytes);
  fs.writeFileSync(path.join(originals, digest(index) + '.json'), index);
  fs.writeFileSync(headFor(root, slot), envelope({ ext: {} }, slot, 'a'.repeat(32), 1, '', digest(index)).raw);
  assert.equal(readSlot(root, slot).data._store.rev, 1);
  fs.writeFileSync(file, 'drift');
  assert.throws(() => readSlot(root, slot), /Changed legacy source/);
  fs.unlinkSync(file);
  assert.equal(readSlot(root, slot).data._store.rev, 1);
  fs.writeFileSync(path.join(originals, digest(source) + '.bak'), 'changed');
  assert.throws(() => readSlot(root, slot), /Changed source backup/);
});

function imported(dir) {
  const file = headFor(dir);
  const seed = fs.readFileSync(fileFor(dir));
  const body = JSON.parse(seed);
  const saveId = 'a'.repeat(32);
  function side(folder, name, bytes) {
    const place = path.join(folder === '.runtime-handoff' ? path.join(dir, 'saves') : slotsRoot(dir), folder, target);
    fs.mkdirSync(place, { recursive: true });
    fs.writeFileSync(path.join(place, name), bytes);
  }
  const index = JSON.stringify({ fpJson: digest(seed), esJson: '-', fpSol: '-', esSol: '-', handoff: '-' });
  assert.equal(index, cloneSeedIndex(digest(seed)));
  assert.equal(digest(index), cloneSeedStamp(digest(seed)));
  side('.legacy-originals', digest(seed) + '.bak', seed);
  side('.legacy-originals', digest(index) + '.json', index);
  side('.runtime-handoff', 'writer.lock', '');
  const first = envelope(body, target, saveId, 1, '', digest(index));
  side('.history', saveId + '.1.json', first.raw);
  body[0][2] += 42;
  const last = envelope(body, target, saveId, 2, first.binding.digest, digest(index));
  fs.writeFileSync(file, last.raw);
  const { rev, commitId, digest: hash } = last.binding;
  const data = { status: 'confirmed', covered: true, slot: target, saveId, rev, receiptRev: rev, digest: hash, commitId };
  return { ok: true, slot: target, commitConfirmed: true, flush: { ok: true, data } };
}

function session(dir, reply) {
  const orch = new HarnessOrchestrator(dir);
  const trace = [];
  const live = { slot: target, cloneAtEntry: admittedClone(dir, target), corePid: 0, client: {
    async request(method, options) {
      trace.push({ method, options });
      if (reply instanceof Error && options.flushSave !== false) throw reply;
      return { ok: true, result: options.flushSave === false ? { ok: true, commitConfirmed: false } : reply };
    },
    close() { trace.push('close'); }
  }};
  orch.activeSession = live;
  return { orch, live, trace };
}

test('read-only source, new identity, settled book history, main quest patch and command-line round trip', t => {
  const sourceProjectRoot = fixture(t), root = fixture(t);
  const sourceInput = fileFor(sourceProjectRoot, sourceSlot);
  const data = read(sourceInput);
  fs.mkdirSync(slotsRoot(sourceProjectRoot));
  const file = headFor(sourceProjectRoot, sourceSlot);
  fs.unlinkSync(sourceInput);
  const runId = 'bookrun_' + 'b'.repeat(24);
  data.ext = {
    bookshelf: { lastRun: runId, routes: { type61: { reloaded: { history: [{ runId, outcome: 'victory', reward: 33 }] } } } },
    wastelandRecruit: { lastRun: 'bookrun_' + 'c'.repeat(24),
      history: [{ runId: 'bookrun_' + 'c'.repeat(24), outcome: 'retreat', xp: 2 }] },
    settingsReceipt: { saveId: 'old' },
    rewardInbox: { entries: [{ item: 'present' }] }, kshopLast: { orderId: 'kept' }
  };
  const source = envelope(data, sourceSlot, 'c'.repeat(32), 1);
  fs.writeFileSync(file, source.raw);
  const cli = (command, args) => JSON.parse(execFileSync(process.execPath,
    [path.resolve(__dirname, '..', 'harness-cli.js'), command, JSON.stringify(args)],
    { cwd: root, env: { ...process.env, APPDATA: path.join(root, 'no-flash') }, encoding: 'utf8' }));
  const result = cli('save-clone', { sourceProjectRoot, fromSlot: sourceSlot, toSlot: target, patches: { mainProgress: 19 } });
  assert.ok(result.ok);
  const copy = read(fileFor(root));
  assert.equal(copy._store, undefined);
  assert.equal(copy[3], 19);
  assert.equal(copy.tasks.task_chains_progress.主线, 19);
  assert.equal(copy.ext.bookshelf.lastRun, undefined);
  assert.equal(copy.ext.wastelandRecruit.lastRun, undefined);
  assert.equal(copy.ext.settingsReceipt, undefined);
  assert.deepEqual(copy.ext.bookshelf.routes, data.ext.bookshelf.routes);
  assert.deepEqual(copy.ext.wastelandRecruit.history, data.ext.wastelandRecruit.history);
  assert.deepEqual(copy.ext.kshopLast, data.ext.kshopLast);
  assert.deepEqual(copy.ext.rewardInbox, data.ext.rewardInbox);
  assert.equal(cli('save-inspect', { slot: target }).summary.mainProgress, 19);
  assert.equal(cli('save-list', {}).slots.length, 2);
  assert.equal(cli('save-delete', { slot: target }).removed.length, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), source.raw);
  assert.deepEqual(fs.readdirSync(slotsRoot(sourceProjectRoot)), [sourceSlot + '.json']);
  assert(!fs.existsSync(sourceInput));
});

test('refuse foreign proof, temporary book, active enrollment and orphan settlement without touching destination', t => {
  const root = fixture(t);
  const file = fileFor(root, sourceSlot);
  const data = read(file);
  const bad = envelope(data, 'different_slot', 'a'.repeat(32), 1);
  fs.writeFileSync(file, bad.raw);
  assert.throws(() => branch(root), /binding/);
  fs.writeFileSync(file, envelope(data, sourceSlot, 'a'.repeat(32), 1).raw.replace('玩家一号', 'changed'));
  assert.throws(() => branch(root), /binding/);
  for (const ext of [{ bookRun: {} }, { bookshelf: { active: {} } }, { wastelandRecruit: { active: {} } },
    { bookshelf: { lastRun: 'bookrun_' + 'a'.repeat(24), history: [] } }]) {
    fs.writeFileSync(file, JSON.stringify({ ...data, ext }));
    assert.throws(() => branch(root), /book/);
    assert.equal(fs.existsSync(fileFor(root)), false);
  }
  assert.throws(() => branch(root, { fromSlot: 'bookrun_' + 'c'.repeat(24) }), /temporary/);
});

test('never overwrite an existing name, tombstone, retained history or changed seed', t => {
  for (const item of [target + '.json', target + '.json.deleted', target + '.tombstone',
    target + '.json.previous-other', '.history/' + target + '/unknown', '.runtime-handoff/' + target + '/writer.lock']) {
    const root = fixture(t);
    const pathName = path.join(root, 'saves', item);
    fs.mkdirSync(path.dirname(pathName), { recursive: true });
    fs.writeFileSync(pathName, 'retain');
    assert.throws(() => branch(root));
    assert.throws(() => remove(root));
    assert.equal(fs.readFileSync(pathName, 'utf8'), 'retain');
  }
  const root = fixture(t);
  branch(root);
  assert.throws(() => branch(root));
  fs.appendFileSync(fileFor(root), '\n');
  assert.throws(() => remove(root), /changed/);
  assert.ok(fs.existsSync(fileFor(root)));
});

test('clean exit checks the exact file, tracks its history and removes only known artifacts', async t => {
  const root = fixture(t);
  const baseline = snapshotPlayerSaves(root);
  branch(root);
  const original = verifyCloneSeed(root, target);
  assert.equal(original.seed, digest(original.bytes));
  const inputs = verifiedCloneFiles(root, target);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[1], original.file);
  const reply = imported(root);
  assert.throws(() => verifyCloneSeed(root, target));
  assert.throws(() => remove(root), /clean exit/);
  const files = verifiedCloneFiles(root, target);
  assert.deepEqual(files.slice(0, 3), [...inputs, headFor(root)]);
  assert.equal(files.length, 7);
  assert(files.every(file => path.isAbsolute(file) && fs.existsSync(file)));
  const { orch } = session(root, reply);
  const exit = await orch.saveAndExit();
  assert.equal(exit.ok, true, exit.message);
  assert.equal(orch.activeSession, null);
  assert.equal(exit.saveSummary.gold, 1042);
  assert.equal(exit.saveSummary.rev, 2);
  assert.equal(exit.saveSummary.saveId, reply.flush.data.saveId);
  assert.ok(verifyPlayerSavesUnchanged(baseline).ok);
  assert.deepEqual(fs.readFileSync(fileFor(root)), original.bytes);
  assert.equal(read(headFor(root))[0][2], 1042);
  const history = path.join(slotsRoot(root), '.history', target);
  const unknown = path.join(history, 'unknown.txt');
  fs.writeFileSync(unknown, 'retain');
  assert.throws(() => verifiedCloneFiles(root, target));
  assert.throws(() => remove(root));
  assert.equal(fs.readFileSync(unknown, 'utf8'), 'retain');
  assert.ok(fs.existsSync(fileFor(root)));
  fs.unlinkSync(unknown);
  const old = path.join(history, reply.flush.data.saveId + '.1.json');
  const first = fs.readFileSync(old);
  fs.appendFileSync(old, '\n');
  assert.throws(() => remove(root));
  assert.ok(fs.existsSync(fileFor(root)));
  fs.writeFileSync(old, first);
  assert.equal(remove(root).removed.length, 6);
  assertVacantClone(root, target);
  assert.equal(remove(root).removed.length, 0);
  assert.ok(verifyPlayerSavesUnchanged(baseline).ok);
});

test('old seed and current generation coexist and the picker exposes only current progress', t => {
  const root = fixture(t);
  assert.equal(slotsRoot(root), path.join(root, 'saves', 'slots-v1'));
  assert(!fs.existsSync(slotsRoot(root)), 'read-only path resolution must not initialize an archive');
  assertVacantClone(root, target);
  branch(root);
  assert(fs.existsSync(path.join(slotsRoot(root), '.writer.lock')));
  assert(!fs.existsSync(path.join(root, 'saves', '.writer.lock')));
  const initial = verifyCloneSeed(root, target);
  assert.equal(initial.file, fileFor(root));
  assert(!fs.existsSync(headFor(root)));
  const reply = imported(root);
  assert.throws(() => assertVacantClone(root, target));
  const candidate = verifyCloneOrigin(root, target, initial.seed);
  assert.equal(candidate.file, headFor(root));
  assert.equal(candidate.data._store.digest, reply.flush.data.digest);
  assert.deepEqual(fs.readFileSync(fileFor(root)), initial.bytes);
  const listed = listSaves({ projectRoot: root });
  assert.equal(listed.savesDir, slotsRoot(root));
  const matching = listed.slots.filter(row => row.slot === target);
  assert.equal(matching.length, 1);
  assert.equal(matching[0].filePath, headFor(root));
  assert.equal(matching[0].gold, 1042);
  const next = 'cf7_agent_another';
  const second = cloneSave({ projectRoot: root, fromSlot: target, toSlot: next });
  assert.equal(second.summary.gold, 1042);
  assert.equal(second.summary.saveId, null);
  assert.equal(verifyCloneSeed(root, next).file, fileFor(root, next));
});

test('a stale launcher can change only the input and never supplies a replacement primary', async t => {
  const root = fixture(t);
  branch(root);
  const reply = imported(root);
  const expected = fs.readFileSync(headFor(root));
  const prior = fs.readFileSync(fileFor(root));
  const { orch } = session(root, reply);
  const exit = await orch.saveAndExit();
  assert.ok(exit.ok);
  const corrupt = () => {
    assert.throws(() => verifyCloneOrigin(root, target));
    assert.throws(() => inspectSave({ projectRoot: root, slot: target }));
    assert.throws(() => remove(root));
    assert.equal(listSaves({ projectRoot: root }).slots.find(x => x.slot === target).corrupt, true);
    assert.deepEqual(fs.readFileSync(headFor(root)), expected);
  };
  fs.appendFileSync(fileFor(root), ' ');
  corrupt();
  fs.unlinkSync(fileFor(root));
  corrupt();
  fs.writeFileSync(fileFor(root), prior);
  const orig = path.join(slotsRoot(root), '.legacy-originals', target);
  for (const name of fs.readdirSync(orig)) {
    const file = path.join(orig, name);
    const before = fs.readFileSync(file);
    fs.appendFileSync(file, ' ');
    corrupt();
    fs.writeFileSync(file, before);
  }
  const handoff = path.join(root, 'saves', '.runtime-handoff', target, 'state.json');
  fs.writeFileSync(handoff, '{}');
  corrupt();
  fs.unlinkSync(handoff);
  const peer = path.join(root, 'tmp', 'swf2es-dev', 'profile', 'saves');
  fs.mkdirSync(peer, { recursive: true });
  fs.writeFileSync(path.join(peer, target + '.json'), prior);
  corrupt();
});

test('a surviving input is not progress when the primary or its binding has disappeared', async t => {
  const root = fixture(t);
  branch(root);
  const reply = imported(root);
  const original = fs.readFileSync(fileFor(root));
  const { orch } = session(root, reply);
  assert.ok((await orch.saveAndExit()).ok);
  fs.writeFileSync(headFor(root), original);
  assert.throws(() => readSlot(root, target), /binding/);
  fs.unlinkSync(headFor(root));
  assert.throws(() => readSlot(root, target), /primary/);
  assert.throws(() => remove(root));
  // Even removing the complete archive and handoff cannot turn an exit
  // receipt back into a pristine seed. Keep renamed evidence in the fixture.
  fs.renameSync(slotsRoot(root), path.join(root, 'preserved'));
  fs.renameSync(path.join(root, 'saves', '.runtime-handoff'), path.join(root, 'handoff'));
  assert.throws(() => verifyCloneSeed(root, target), /primary/);
  assert.throws(() => remove(root));
  assert.deepEqual(fs.readFileSync(fileFor(root)), original);
});

test('an intact foreign generation or another slot must never authorize clone disposal', async t => {
  const root = fixture(t);
  branch(root);
  const reply = imported(root);
  const { orch } = session(root, reply);
  assert.ok((await orch.saveAndExit()).ok);
  const data = read(headFor(root));
  const { saveId, legacyStamp } = data._store;
  delete data._store;
  for (const [slot, id] of [[target, 'b'.repeat(32)], ['cf7_agent_other', saveId]]) {
    const replacement = envelope(data, slot, id, 1, '', legacyStamp);
    fs.writeFileSync(headFor(root), replacement.raw);
    assert.throws(() => readSlot(root, target));
    assert.throws(() => remove(root));
    assert.equal(fs.readFileSync(headFor(root), 'utf8'), replacement.raw);
  }
});

test('a header belongs only in the versioned root, and a delete blocks legacy revival', t => {
  const root = fixture(t);
  const old = fileFor(root, sourceSlot);
  const body = read(old);
  fs.writeFileSync(old, envelope(body, sourceSlot, 'b'.repeat(32), 1).raw);
  assert.throws(() => branch(root), /primary/);
  fs.writeFileSync(old, JSON.stringify(body));
  fs.mkdirSync(slotsRoot(root));
  const now = headFor(root, sourceSlot);
  fs.writeFileSync(now, envelope(body, sourceSlot, 'b'.repeat(32), 1).raw);
  assert.throws(() => branch(root), /source/);
  const binding = envelope(body, sourceSlot, 'b'.repeat(32), 1).binding;
  delete binding.digest;
  binding.kind = 'delete';
  const remaining = '{"deleted":true}';
  binding.digest = digest(JSON.stringify(binding) + remaining);
  fs.writeFileSync(now, '{"_store":' + JSON.stringify(binding) + ',' + remaining.slice(1));
  assert.throws(() => branch(root), /deleted/);
  assertVacantClone(root, target);
});

test('new-root artifacts prevent publishing and the guard tracks unrelated player files in both roots', t => {
  const root = fixture(t);
  fs.mkdirSync(slotsRoot(root));
  const paths = [headFor(root), path.join(slotsRoot(root), target + '.tombstone'),
    path.join(slotsRoot(root), target + '.json.deleted'), path.join(slotsRoot(root), target + '.json.other')];
  for (const file of paths) {
    fs.writeFileSync(file, 'preserved');
    assert.throws(() => branch(root));
    assert.throws(() => remove(root));
    assert.equal(fs.readFileSync(file, 'utf8'), 'preserved');
    fs.unlinkSync(file);
  }
  const player = headFor(root, sourceSlot);
  const historical = path.join(slotsRoot(root), '.history', sourceSlot, 'predecessor.json');
  fs.mkdirSync(path.dirname(historical), { recursive: true });
  fs.writeFileSync(historical, 'original');
  fs.writeFileSync(player, 'original');
  const baseline = snapshotPlayerSaves(root);
  const changed = [player, fileFor(root, sourceSlot), historical];
  for (const file of changed) fs.appendFileSync(file, 'x');
  const guard = verifyPlayerSavesUnchanged(baseline);
  assert.deepEqual(guard.violations.map(v => v.path).sort(), changed.sort());
  for (const part of ['.history', '.legacy-originals', 'book-checkpoints']) {
    const side = path.join(slotsRoot(root), part, target);
    fs.mkdirSync(side, { recursive: true });
    assert.throws(() => branch(root));
    assert.throws(() => remove(root));
    fs.rmdirSync(side);
  }
});

test('linked heads and redirected roots are never followed by clone inspection or cleanup', t => {
  const root = fixture(t);
  fs.mkdirSync(slotsRoot(root));
  const old = fileFor(root, sourceSlot);
  const before = fs.readFileSync(old);
  const linked = headFor(root);
  fs.linkSync(old, linked);
  assert.throws(() => readSlot(root, target), /linked/);
  assert.throws(() => branch(root));
  assert.throws(() => remove(root));
  fs.unlinkSync(linked);
  fs.renameSync(slotsRoot(root), path.join(root, 'previous'));
  const destination = path.join(root, 'foreign');
  fs.mkdirSync(destination);
  const redirected = path.join(root, 'saves', 'slots-v1');
  fs.symlinkSync(destination, redirected, 'junction');
  try {
    assert.throws(() => listSaves({ projectRoot: root }), /linked/);
    assert.throws(() => branch(root), /linked/);
    assert.throws(() => remove(root), /linked/);
    assert.deepEqual(fs.readdirSync(destination), []);
    assert.deepEqual(fs.readFileSync(old), before);
  } finally {
    fs.unlinkSync(redirected);
  }
});

test('a partial offline cleanup never exposes an input in place of a committed generation', async t => {
  for (const failAt of ['input', 'primary']) {
    const root = fixture(t);
    branch(root);
    const reply = imported(root);
    const { orch } = session(root, reply);
    assert.ok((await orch.saveAndExit()).ok);
    const primary = headFor(root), input = fileFor(root);
    const stopAt = failAt === 'input' ? input : primary;
    const old = fs.readFileSync(primary);
    const seed = fs.readFileSync(input);
    const expected = [input, primary].slice(0, failAt === 'input' ? 1 : 2);
    const seen = [];
    const unlink = fs.unlinkSync;
    try {
      fs.unlinkSync = file => {
        seen.push(file);
        if (file === stopAt) throw new Error('Injected unavailable clone file');
        assert.equal(file, input);
        unlink(file);
      };
      assert.throws(() => remove(root), /Injected unavailable clone file/);
    } finally {
      fs.unlinkSync = unlink;
    }
    assert.deepEqual(seen, expected);
    assert.equal(fs.existsSync(input), failAt === 'input');
    assert.deepEqual(fs.readFileSync(primary), old);
    const originals = path.join(slotsRoot(root), '.legacy-originals', target);
    assert.deepEqual(fs.readFileSync(path.join(originals, digest(seed) + '.bak')), seed);
    assert.equal(fs.readdirSync(path.join(slotsRoot(root), '.history', target)).length, 1);
    if (failAt === 'primary') assert.throws(() => remove(root), /Detached clone/);
  }
});

test('completed same-name history prevents silent rollback even before the first exit receipt', t => {
  const root = fixture(t);
  branch(root);
  imported(root);
  const head = read(headFor(root))._store;
  const first = path.join(slotsRoot(root), '.history', target, head.saveId + '.1.json');
  fs.copyFileSync(first, headFor(root));
  assert.throws(() => readSlot(root, target), /History/);
  const source = read(fileFor(root));
  fs.writeFileSync(headFor(root), envelope(source, target, 'e'.repeat(32), 1, '', head.legacyStamp).raw);
  assert.throws(() => readSlot(root, target), /History/);
  assert(fs.existsSync(first));
});

test('a matching digest cannot bridge a changed source stamp between full history heads', t => {
  const root = fixture(t);
  const { isPreviousCommit, verifiedCommitsSince, commitFields } = require('../lib/harness-save-files');
  const data = read(fileFor(root, sourceSlot));
  const id = 'a'.repeat(32), stamp = 'B'.repeat(64);
  const first = envelope(data, target, id, 1, '', stamp).binding;
  const second = envelope(data, target, id, 2, first.digest, stamp).binding;
  const third = envelope(data, target, id, 3, second.digest, 'C'.repeat(64)).binding;
  assert(isPreviousCommit(second, first));
  assert(isPreviousCommit(second, commitFields(first)));
  assert(!isPreviousCommit(third, second));
  assert.throws(() => verifiedCommitsSince({ _store: third }, first, () => ({ _store: second })), /Unlinked/);
});

test('explicit seed paths honor the selected slot and never read archive sidecars as inputs', t => {
  const root = fixture(t);
  const { readSeedFile, readSeedSource } = require('../lib/harness-save-files');
  branch(root);
  const source = fileFor(root);
  assert.deepEqual(readSeedFile(source), fs.readFileSync(source));
  assert.throws(() => readSeedFile(headFor(root)), /Missing requested archive head/);
  const input = fs.readFileSync(source);
  const exported = path.join(root, 'export.json');
  fs.writeFileSync(exported, input);
  const reply = imported(root);
  const current = fs.readFileSync(headFor(root));
  assert.notDeepEqual(current, input);
  assert.deepEqual(readSeedFile(source), current);
  assert.deepEqual(readSeedFile(headFor(root)), current);
  assert.equal(readSeedSource(source).file, headFor(root));
  assert.deepEqual(readSeedFile(exported), input);
  assert.equal(readSeedSource(exported).projectRoot, null);
  const first = reply.flush.data.saveId + '.1.json';
  const rejected = [path.join(slotsRoot(root), '.history', target, first),
    path.join(slotsRoot(root), '.legacy-originals', target, digest(input) + '.bak'),
    path.join(root, 'saves', '.runtime-handoff', target, 'state.json')];
  for (const file of rejected) assert.throws(() => readSeedFile(file), /sidecar/);
  const other = path.join(root, 'tmp', 'swf2es-dev', 'profile', 'saves', target + '.json');
  fs.mkdirSync(path.dirname(other), { recursive: true });
  fs.writeFileSync(other, input);
  assert.throws(() => readSeedFile(other), /legacy player profile/);
  fs.unlinkSync(other);
  fs.unlinkSync(headFor(root));
  assert.throws(() => readSeedFile(source), /primary/);
});

test('an unobserved or different admission does not authorize removal after a valid exit', async t => {
  for (const changed of [false, true]) {
    const root = fixture(t);
    branch(root);
    const { orch, live } = session(root, imported(root));
    live.cloneAtEntry = changed ? { ...live.cloneAtEntry, saveId: '5'.repeat(32) } : null;
    const exit = await orch.saveAndExit();
    assert.equal(exit.ok, !changed);
    assert.throws(() => remove(root), /clean exit/);
    assert(fs.existsSync(headFor(root)));
    assert(fs.existsSync(fileFor(root)));
  }
});

test('mismatched post-exit readback cannot authorize cleanup', async t => {
  const root = fixture(t);
  branch(root);
  const reply = imported(root);
  reply.flush.data.digest = 'D'.repeat(64);
  const { orch } = session(root, reply);
  const exit = await orch.saveAndExit();
  assert.equal(exit.error, 'checkpoint_readback_failed');
  assert.ok(exit.exitedCleanly);
  assert.throws(() => remove(root), /clean exit/);
});

function coldRestart(reply) {
  const { saveId, rev, commitId, digest } = reply.flush.data;
  const attemptId = 'attempt_cold';
  return { ok: true, slot: target, status: {
    readyForRuntimeAutomation: true, gameEnteredObserved: true, gameEnteredAttemptId: attemptId,
    save: { attemptId, slot: target, source: 'json', decision: 'snapshot', kind: 'Snapshot',
      admitted: { saveId, rev, commitId, digest } },
    saveRuntime: { loaded: true, savePath: target, attemptId }
  } };
}

test('restart waits for the exact file before entering the same role', async t => {
  const root = fixture(t);
  branch(root);
  const reply = imported(root);
  const { orch, trace } = session(root, reply);
  orch.startSession = async options => {
    assert.equal(options.slot, target);
    assert.equal(options.fresh, false);
    assert.equal(orch.activeSession, null);
    assert.equal(trace.at(-1), 'close');
    assert.equal(read(headFor(root))._store.digest, reply.flush.data.digest);
    return coldRestart(reply);
  };
  const result = await orch.restart();
  assert.equal(result.ok, true);
  assert.equal(result.saveAndExit.saveSummary.saveId, reply.flush.data.saveId);
});

test('restart rejects a different slot or a fresh role before flushing', async t => {
  const root = fixture(t);
  branch(root);
  const { orch, trace } = session(root, imported(root));
  for (const options of [{ fresh: true }, { slot: target + 'b' }]) {
    assert.equal((await orch.restart(options)).error, 'restart_requires_same_slot');
  }
  assert.deepEqual(trace, []);
});

test('correct disk bytes do not prove which revision the new process loaded', async t => {
  for (const corrupt of [
    s => { delete s.save.admitted; }, s => { s.save.source = 'sol'; },
    s => { s.save.admitted.saveId = '0'.repeat(32); }, s => { s.save.admitted.rev++; },
    s => { s.save.admitted.digest = 'A'.repeat(64); }, s => { s.save.admitted.commitId += '.other'; },
    s => { s.save.attemptId = 'old'; }, s => { s.saveRuntime.loaded = false; },
    s => { s.saveRuntime.savePath += 'b'; }, s => { s.saveRuntime.attemptId = 'stale'; }
  ]) {
    const root = fixture(t);
    branch(root);
    const reply = imported(root);
    const { orch } = session(root, reply);
    orch.startSession = async () => {
      const result = coldRestart(reply);
      corrupt(result.status);
      return result;
    };
    const result = await orch.restart();
    assert.equal(result.ok, false);
    assert.equal(result.error, 'save_admission_mismatch');
    assert.equal(result.saveAndExit.ok, true);
    assert.equal(result.started.ok, true);
  }
});

test('conflicting legacy peer blocks both publication and cleanup', t => {
  const root = fixture(t);
  const saves = path.join(root, 'tmp', 'swf2es-dev', 'profile', 'saves');
  fs.mkdirSync(saves, { recursive: true });
  const marker = path.join(saves, target + '.tombstone');
  fs.writeFileSync(marker, 'retain');
  assert.throws(() => branch(root), /Conflicting/);
  assert.equal(fs.existsSync(fileFor(root)), false);
  fs.unlinkSync(marker);
  branch(root);
  const other = path.join(saves, target + '.json');
  fs.writeFileSync(other, 'retain');
  assert.throws(() => remove(root), /Conflicting/);
  assert.equal(fs.readFileSync(other, 'utf8'), 'retain');
  assert.ok(fs.existsSync(fileFor(root)));
});

test('missing, denied or timed out checkpoint leaves the original session available and blocks restart', async t => {
  const root = fixture(t);
  for (const reply of [new Error('no reply'), { ok: false, error: 'save_not_confirmed' }, { ok: true }]) {
    const { orch, live, trace } = session(root, reply);
    const server = createMcpServer({ projectRoot: root, orchestrator: orch });
    const failed = await server.dispatchTool('cf7_session_restart');
    assert.equal(failed.ok, false);
    assert.equal(orch.activeSession, live);
    assert.equal((await orch.startSession({ slot: target })).ok, false);
    assert.equal((await orch.shutdownSession()).ok, false);
    assert.equal((await server.dispatchTool('cf7_session_restart')).error, 'previous_exit_unconfirmed');
    assert.equal(trace.length, 1);
    assert.equal(trace[0].method, 'session.save_and_exit');
    const close = await server.dispatchTool('cf7_session_save_and_exit', { flushSave: false });
    assert.equal(close.ok, true);
    assert.equal(close.saveAndExitResult.commitConfirmed, false);
    assert.equal(orch.activeSession, null);
  }
});

test('workbench fixture preparation retains lock/release evidence and imports a clean role', t => {
  const root = fixture(t);
  const guard = require('../../workbench-live-e2e/lib/clone-save-guard');
  const appData = path.join(root, 'test-appdata');
  const seedSlot = 'cf7_agent_source';
  const ownedBaseRelative = 'tmp/workbench-live-e2e/harness-test';
  const runDir = path.join(root, ownedBaseRelative, 'run');
  fs.mkdirSync(appData);
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(slotsRoot(root));
  fs.writeFileSync(headFor(root, seedSlot),
    envelope(read(fileFor(root, sourceSlot)), seedSlot, 'd'.repeat(32), 1).raw);
  const lock = guard.acquireCloneLock({ root, slot: target, runDir, ownedBaseRelative });
  const preparation = prepareDedicatedClone({
    root, appData, runDir, seedSlot, targetSlot: target, ownedBaseRelative, lock,
    transformId: 'harness-test', validateSeed: () => true, validateTarget: d => !d._store,
    transformJson(data) { data[0][2] = 55; return data; }
  });
  assert.equal(preparation.targetBefore.artifacts.length, 0);
  assert.ok(guard.releaseDedicatedClone({ preparation, appData, lock }).backupsVerified);
  assert.equal(read(fileFor(root))[0][2], 55);
  assert.equal(remove(root).removed.length, 1);
});

async function retiredFixture(t, variant = '') {
  const dir = fixture(t);
  branch(dir);
  const result = imported(dir);
  const admitted = admittedClone(dir, target);
  assert.equal(admitted.rev, 2);
  const runId = 'bookrun_' + 'e'.repeat(24);
  const marker = path.join(slotsRoot(dir), runId + '.tombstone');
  if (variant === 'existing') fs.writeFileSync(marker, 'old');
  if (variant === 'preexistingChild') fs.writeFileSync(fileFor(dir, runId), 'old');
  const baseline = snapshotPlayerSaves(dir);
  const data = read(headFor(dir));
  const { legacyStamp } = data._store;
  delete data._store;
  const row = { runId, bookId: 'cf6-sting', routeId: 'type61', outcome: 'victory', sp: 0 };
  data.ext.bookshelf = { lastRun: runId, routes: { 'cf6-sting.type61': { history: [row] } } };
  if (variant === 'duplicate') data.ext.bookshelf.lastTrialRecord = row;
  const gap = variant === 'gapBeforeSettlement';
  const middle = gap ? envelope(data, target, admitted.saveId, 3, admitted.digest, legacyStamp) : null;
  const settledRev = gap ? 4 : 3;
  const settled = envelope(data, target, admitted.saveId, settledRev, middle?.binding.digest || admitted.digest, legacyStamp);
  const final = envelope(data, target, admitted.saveId, settledRev + 1,
    variant === 'chain' ? 'F'.repeat(64) : settled.binding.digest, legacyStamp);
  const archive = path.join(slotsRoot(dir), '.history', target, admitted.saveId + '.' + settledRev + '.json');
  if (variant !== 'pruned') fs.writeFileSync(archive, settled.raw);
  fs.writeFileSync(headFor(dir), final.raw);
  Object.assign(result.flush.data, { rev: settledRev + 1, receiptRev: settledRev + 1, commitId: final.binding.commitId, digest: final.binding.digest });
  const body = { retiredBookRun: 1, runId, saveId: '7'.repeat(32), rev: 1, digest: 'D'.repeat(64),
    originSlot: target, parent: admitted.saveId + '.' + settledRev + '.' + settled.binding.digest,
    bookId: row.bookId, outcome: row.outcome, routeId: row.routeId };
  if (variant === 'foreign') body.originSlot = target + '_other';
  if (variant === 'wrongParent') body.parent = '8'.repeat(32) + body.parent.slice(32);
  if (variant === 'wrongRun') body.runId = 'bookrun_' + '9'.repeat(24);
  if (variant === 'route') body.routeId = 'historical';
  if (variant === 'outcome') body.outcome = 'abandoned';
  if (variant === 'active') fs.writeFileSync(headFor(dir, runId), 'active');
  if (variant === 'history') fs.mkdirSync(path.join(slotsRoot(dir), '.history', runId), { recursive: true });
  if (variant === 'checkpoint') fs.mkdirSync(path.join(slotsRoot(dir), 'book-checkpoints', runId), { recursive: true });
  const checksum = variant === 'checksum' ? 'C'.repeat(64) : digest(JSON.stringify(body));
  fs.writeFileSync(marker, JSON.stringify({ ...body, checksum }));
  const { orch, live } = session(dir, result);
  live.cloneAtEntry = variant === 'unowned' ? null : admitted;
  const report = await orch.saveAndExit({ flushSave: variant !== 'noFlush' });
  assert.equal(report.ok, true);
  return { baseline, report, marker };
}

test('only the confirmed parent chain may admit a new retirement, which then stays protected', async t => {
  const { baseline, report, marker } = await retiredFixture(t);
  assert.equal(verifyPlayerSavesUnchanged(baseline).ok, false);
  const unverified = { ...report, cloneAtEntry: undefined,
    retiredBooks: [{ runId: path.basename(marker, '.tombstone'), sha256: digest(fs.readFileSync(marker)).toLowerCase() }] };
  assert.equal(verifyPlayerSavesUnchanged(baseline, unverified).ok, false);
  const stale = { ...report, cloneAtEntry: { ...report.cloneAtEntry, digest: '0'.repeat(64) } };
  assert.equal(verifyPlayerSavesUnchanged(baseline, stale).ok, false);
  assert.equal(verifyPlayerSavesUnchanged(baseline, report).ok, true);
  assert.equal(verifyPlayerSavesUnchanged(baseline).ok, true);
  fs.appendFileSync(marker, ' ');
  assert.equal(verifyPlayerSavesUnchanged(baseline, report).ok, false);
  fs.unlinkSync(marker);
  assert.equal(verifyPlayerSavesUnchanged(baseline, report).ok, false);
});

test('ordinary book proof has no CF6 route and must retain the exact Host shape', () => {
  const body = { retiredBookRun: 1, runId: 'bookrun_' + 'e'.repeat(24), saveId: '7'.repeat(32),
    rev: 2, digest: 'D'.repeat(64), originSlot: target, parent: '1'.repeat(32) + '.3.' + 'A'.repeat(64),
    bookId: 'wasteland-recruit', outcome: 'defeat' };
  const encode = value => Buffer.from(JSON.stringify({ ...value, checksum: digest(JSON.stringify(value)) }));
  assert.equal(readRetirementProof(encode(body)).outcome, 'defeat');
  assert.throws(() => readRetirementProof(encode({ ...body, routeId: 'historical' })));
  assert.throws(() => readRetirementProof(encode({ ...body, bookId: 'cf6-sting' })));
});

for (const kind of ['existing', 'preexistingChild', 'active', 'history', 'checkpoint', 'wrongParent', 'wrongRun',
  'foreign', 'outcome', 'duplicate', 'route', 'chain', 'pruned', 'gapBeforeSettlement', 'checksum', 'unowned', 'noFlush']) {
  test('preserve unrelated, incomplete or unverified book files: ' + kind, async t => {
    const { baseline, report, marker } = await retiredFixture(t, kind);
    const guard = verifyPlayerSavesUnchanged(baseline, report);
    assert.equal(guard.ok, false);
    assert(guard.violations.some(entry => entry.path === marker));
    assert(fs.existsSync(marker));
  });
}
