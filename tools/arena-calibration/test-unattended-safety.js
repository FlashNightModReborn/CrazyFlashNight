#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createPilotManifest, normalizeManifest } = require("./lib/arena-calibration-core");
const { writeImmutableBytes } = require("./lib/immutable-evidence");
const { captureProtectedSaveSnapshot, captureGlobalProtectionSnapshot, findSolFiles } = require("./lib/unattended-save-safety");
const { compareProtectedSaveSnapshots, defaultOutputPaths, runBatch, prepareCalibrationSave } = require("./run-unattended");
const { pveSessionSlot, publishArenaSeed, readArenaSource } = require("./lib/isolated-save");
const { slotsRoot } = require("../cf7-agent/lib/harness-save-files");
const { verifyRetainedTarget } = require("./finalize-human-pve");
const CloneGuard = require("../workbench-live-e2e/lib/clone-save-guard");
const Evidence = require("../workbench-live-e2e/lib/evidence-artifact");
const fixture = require("../workbench-live-e2e/lib/json-checkpoint-fixture");

function write(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text);
}

function origin(appData, root, hash, keepDrive = false) {
  const swf = path.join(fs.realpathSync(root), "CRAZYFLASHER7MercenaryEmpire.swf");
  const parsed = path.parse(swf);
  const parts = swf.slice(parsed.root.length).split(/[\\/]/).filter(Boolean);
  if (keepDrive && /^[A-Za-z]:/.test(parsed.root)) parts.unshift(parsed.root[0]);
  return path.join(appData, "Macromedia", "Flash Player", "#SharedObjects", hash, "localhost", ...parts);
}

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-arena-safety-"));
  try {
    const root1 = path.join(temp, "w01", "resources");
    const root2 = path.join(temp, "w02", "resources");
    const appData = path.join(temp, "appdata");
    fs.mkdirSync(root1, { recursive: true });
    fs.mkdirSync(root2, { recursive: true });
    const slot = "cf7_agent_arena_fixture";
    const sol1 = path.join(origin(appData, root1, "hash-a"), `${slot}.sol`);
    const sol2 = path.join(origin(appData, root2, "hash-a"), `${slot}.sol`);
    write(sol1, "worker 1");
    write(sol2, "worker 2");
    assert.deepStrictEqual(findSolFiles(root1, slot, { appData }), [sol1]);
    assert.deepStrictEqual(findSolFiles(root2, slot, { appData }), [sol2]);
    const duplicateSol = path.join(origin(appData, root1, "hash-b"), `${slot}.sol`);
    write(duplicateSol, "ambiguous");
    assert.throws(() => findSolFiles(root1, slot, { appData }), /ambiguous SOL origin/);
    fs.unlinkSync(duplicateSol);
    const protectedSol = path.join(path.dirname(sol1), "custom_player_slot.sol");
    write(protectedSol, "SOL-only original");
    write(path.join(root1, "saves", "custom-save.json"), "custom JSON original");
    write(path.join(root1, "saves", ".repair-backups", "custom-save", "old.broken.json"), "backup original");
    write(path.join(root1, "saves", `${slot}.json`), "owned target");
    const current = slotsRoot(root1);
    const before = captureProtectedSaveSnapshot(root1, slot, { appData });
    assert.strictEqual(before.files.length, 5, "both ordinary and dedicated inputs and SOL files stay protected");
    const suffix = "a".repeat(32);
    write(path.join(current, `${slot}.json.previous-${suffix}`), "owned previous retained");
    write(path.join(current, `${slot}.json.tmp-${suffix}`), "owned temporary retained");
    let artifacts = captureProtectedSaveSnapshot(root1, slot, { appData });
    assert.strictEqual(artifacts.files.length, 5, "known exact target durable companions are not another player's save");
    assert.strictEqual(artifacts.targetArtifacts.length, 2, "target companions remain fingerprinted evidence");
    write(path.join(current, `${slot}.json.previous-not-a-guid`), "unknown suffix protected");
    write(path.join(current, `foreign.json.previous-${suffix}`), "foreign slot backup protected");
    write(path.join(slotsRoot(root2), `${slot}.json.previous-${suffix}`), "same slot another root protected");
    const global = captureGlobalProtectionSnapshot({saveRoots:[path.join(root1,"saves"),path.join(root2,"saves")],
      sharedObjectsRoot:path.join(appData,"Macromedia","Flash Player","#SharedObjects"),
      allowedTargets:[{swfOrigin:path.join(root1,"CRAZYFLASHER7MercenaryEmpire.swf"),slot}]});
    assert.strictEqual(global.targetArtifacts.length, 2);
    assert(global.files.some(f=>f.path.includes("previous-not-a-guid")), "unknown target suffix remains protected");
    assert(global.files.some(f=>f.path.includes("foreign.json.previous-")), "foreign slot backup remains protected");
    assert(global.files.some(f=>f.path.includes(`${slot}.json.previous-`)), "another root with same slot remains protected");
    // Restore fixture additions only; production evidence/sidecars are never deleted by this checker.
    for(const file of [path.join(current,`${slot}.json.previous-not-a-guid`),path.join(current,`foreign.json.previous-${suffix}`),
      path.join(slotsRoot(root2),`${slot}.json.previous-${suffix}`)])fs.unlinkSync(file);
    write(protectedSol, "changed SOL-only bytes");
    const after = captureProtectedSaveSnapshot(root1, slot, { appData });
    assert.strictEqual(compareProtectedSaveSnapshots(before, after).length, 1);
    assert.strictEqual(fs.readFileSync(sol2, "utf8"), "worker 2");

    const seedSlot = "crazyflasher7_saves";
    const source = path.join(current, seedSlot + ".json");
    const character = { version: "3.0", lastSaved: "2026-12-01 10:00:00", 0: ["role", ...Array(13).fill(0)],
      1: Array(28).fill(null), 4: [[], []], 5: [], 7: Array(5).fill(null), inventory: {}, collection: {},
      infrastructure: {}, tasks: { tasks_to_do: [], tasks_finished: {}, task_chains_progress: {} },
      pets: { "宠物信息": Array(5).fill(null), "宠物领养限制": 0 },
      shop: { "商城已购买物品": [], "商城购物车": [] } };
    const original = fixture(seedSlot, character).raw;
    write(source, original);
    const parsed = readArenaSource(source);
    assert.deepStrictEqual(parsed.data, character);
    assert.throws(() => publishArenaSeed(root1, slot, parsed, { appData }), /target SOL/);
    assert.strictEqual(fs.readFileSync(sol1, "utf8"), "worker 1");
    assert.throws(() => prepareCalibrationSave(root1, { slot: seedSlot, seedSlot }), /Invalid agent/);
    const previousAppData = process.env.APPDATA;
    process.env.APPDATA = appData;
    try {
      const first = prepareCalibrationSave(root1, { seedSlot });
      const second = prepareCalibrationSave(root1, { seedSlot });
      assert.notStrictEqual(first.slot, second.slot);
      assert.notStrictEqual(first.seedSha256, first.sourceSha256);
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root1, first.targetJson), "utf8")), character);
      assert.throws(() => prepareCalibrationSave(root1, { slot: first.slot, seedSlot }), /already exists/);
      assert.deepStrictEqual(fs.readFileSync(source), original);
      const attached = prepareCalibrationSave(root1, { slot: first.slot, seedSlot }, true);
      assert.strictEqual(attached.wroteSeed, false);
      assert.throws(() => prepareCalibrationSave(root1, { slot: first.slot, seedSlot: first.slot }, true), /must differ/);
      assert.strictEqual(attached.seedSha256, first.seedSha256);
      const preparedSet = captureProtectedSaveSnapshot(root1, first.slot, { appData });
      assert.strictEqual(preparedSet.files.find(f => f.path === first.targetJson).sha256, first.seedSha256);
      const seed = path.join(root1, first.targetJson);
      const bytes = fs.readFileSync(seed);
      write(seed, "changed");
      const changedSet = captureProtectedSaveSnapshot(root1, first.slot, { appData });
      assert.strictEqual(compareProtectedSaveSnapshots(preparedSet, changedSet).length, 1);
      assert.throws(() => prepareCalibrationSave(root1, { slot: first.slot, seedSlot }, true));
      assert.strictEqual(fs.readFileSync(seed, "utf8"), "changed");
      write(seed, bytes);
      assert.throws(() => prepareCalibrationSave(root1, { slot: first.slot }, true), /pre-staged/);
      assert.throws(() => prepareCalibrationSave(root1, { slot: first.slot + "_none", seedSlot }, true));
      const history = path.join(current, ".history", first.slot);
      write(path.join(history, "1".repeat(32) + ".1.json"), "history");
      write(path.join(history, "unknown.json"), "extra");
      const protectedSet = captureProtectedSaveSnapshot(root1, first.slot, { appData });
      assert(protectedSet.files.some(f => f.path.includes("unknown.json")));
      assert(protectedSet.targetArtifacts.some(f => f.path.includes(".1.json")));
      const globalSet = captureGlobalProtectionSnapshot({ saveRoots: [path.join(root1, "saves")],
        sharedObjectsRoot: path.join(appData, "Macromedia", "Flash Player", "#SharedObjects"),
        allowedTargets: [{ swfOrigin: path.join(root1, "CRAZYFLASHER7MercenaryEmpire.swf"), slot: first.slot }] });
      assert(globalSet.files.some(f => f.path.includes("unknown.json")));
      assert(globalSet.targetArtifacts.some(f => f.path.includes(".1.json")));
      const handoff = path.join(root1, "saves", ".runtime-handoff", first.slot, "writer.lock");
      const oldBackup = path.join(root1, "saves", first.slot + ".json.previous-" + suffix);
      write(handoff, "");
      write(oldBackup, "legacy sidecar");
      const withHandoff = captureProtectedSaveSnapshot(root1, first.slot, { appData });
      assert(withHandoff.targetArtifacts.some(f => f.path.endsWith("/writer.lock")));
      assert(withHandoff.files.some(f => f.path.endsWith(".json.previous-" + suffix)));
      write(handoff, "unexpected");
      assert(captureProtectedSaveSnapshot(root1, first.slot, { appData }).files.some(f => f.path.endsWith("/writer.lock")));
    } finally {
      if (previousAppData == null) delete process.env.APPDATA;
      else process.env.APPDATA = previousAppData;
    }

    const pve = "cf7_agent_pve_fixture";
    assert.notStrictEqual(pveSessionSlot(pve, 1), pveSessionSlot(pve, 2));
    for (const order of [1, 2]) {
      const targetSlot = pveSessionSlot(pve, order);
      const target = publishArenaSeed(root1, targetSlot, parsed, { appData });
      const capture = () => CloneGuard.captureSlotArtifactSet({ root:root1, appData, slot:targetSlot, requireJson:true });
      const targetPrepared = capture();
      const originalBytes = fs.readFileSync(target.file);
      const expected = Evidence.sha256Bytes(originalBytes);
      const frame = fixture.imported(targetSlot, originalBytes, parsed.data);
      for (const [name, bytes] of frame.originals) write(path.join(current, ".legacy-originals", targetSlot, name), bytes);
      write(path.join(current, targetSlot + ".json"), frame.raw);
      assert.deepStrictEqual(readArenaSource(target.file).bytes, frame.raw);
      assert.deepStrictEqual(fs.readFileSync(target.file), originalBytes);
      const release = { schema:CloneGuard.RELEASE_SCHEMA, lockRelease:{ lockFileAbsent:true },
        recoveryClear:{ recoveryFileAbsent:true }, targetEnd:capture() };
      release.releaseSha256 = Evidence.sha256Text(Evidence.canonicalJson(release));
      const report = { targetSlot, cloneLifecycle:{release}, clonePreparation:{targetPrepared} };
      assert.strictEqual(verifyRetainedTarget(root1, appData, report, expected).digest, frame.binding.digest);
      assert.throws(() => verifyRetainedTarget(root1, appData, report, "0".repeat(64)), /approved role/);
      write(target.file, Buffer.concat([originalBytes, Buffer.from(" ")]));
      assert.throws(() => verifyRetainedTarget(root1, appData, report, expected));
    }

    const immutable = path.join(temp, "evidence", "raw.jsonl");
    writeImmutableBytes(immutable, "first\n");
    writeImmutableBytes(immutable, "first\n");
    assert.throws(() => writeImmutableBytes(immutable, "replacement\n"), /immutable evidence collision/);
    assert.strictEqual(fs.readFileSync(immutable, "utf8"), "first\n");
    const out1 = defaultOutputPaths(root1, "same-batch", {});
    const out2 = defaultOutputPaths(root1, "same-batch", {});
    assert.notStrictEqual(out1.runDir, out2.runDir);
    write(out1.report, "prior report");
    assert.throws(() => defaultOutputPaths(root1, "same-batch", { report: out1.report }), /refusing to overwrite/);

    const manifest = createPilotManifest({ batchId: "identity-fixture", repeat: 1 });
    const missingReason = JSON.parse(JSON.stringify(manifest));
    delete missingReason.cases[0].plannerReason;
    const canonicalMissingReason = normalizeManifest(missingReason);
    assert.strictEqual(canonicalMissingReason.cases[0].plannerReason, "");
    assert.strictEqual(normalizeManifest(canonicalMissingReason).manifestHash, canonicalMissingReason.manifestHash);
    const manifestPath = "tmp/arena-calibration/fixture.json";
    const args = { assignmentId: "assignment-1", attemptId: "attempt-1", pollMs: 1, batchTimeoutMs: 1000 };
    const exact = { success: true, workerId: "guardian", sessionEpoch: "epoch-1", ...args,
      batchId: manifest.batchId, manifestHash: manifest.manifestHash, manifestPath, state: "completed" };
    for (const field of ["batchId", "manifestHash", "manifestPath", "assignmentId", "attemptId"]) {
      const calls = [];
      await assert.rejects(() => runBatch(1, manifestPath, args, manifest, {
        arena: async (_port, action) => {
          calls.push(action);
          return { ...exact, success: false, error: "batch_already_running", [field]: "foreign" };
        },
      }), /identity mismatch/);
      assert.deepStrictEqual(calls, ["startBatch"], "foreign batch must never be polled or aborted");
    }
    const reused = await runBatch(1, manifestPath, args, manifest, {
      arena: async (_port, action) => action === "startBatch"
        ? { ...exact, success: false, error: "batch_already_running" } : exact,
    });
    assert.strictEqual(reused.status.state, "completed");
    await assert.rejects(() => runBatch(1, manifestPath, args, manifest, {
      arena: async (_port, action) => action === "startBatch" ? exact : { ...exact, sessionEpoch: "foreign" },
    }), /identity mismatch/);
    console.log(JSON.stringify({ ok: true, exactSolOrigin: true, ambiguityRejected: true,
      solOnlyAndCustomSavesProtected: true, immutableEvidence: true, exactRunningBatch: true }));
  } finally {
    assert(path.resolve(temp).startsWith(`${path.resolve(os.tmpdir())}${path.sep}cf7-arena-safety-`));
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error.stack); process.exitCode = 1; });
