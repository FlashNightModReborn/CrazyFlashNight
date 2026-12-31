"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const opener = require("./run-unattended");
const preview = require("./verify-journey");
const commit = require("./verify-commit-journey");
const { createCursor } = require("./log-cursor");
const { initialization, interaction } = require("./preview-origin");

// Mirrors the existing Host redaction surface, including the discarded cmd/event
// fields. Never use the unredacted Web object as live verifier evidence.
const ref = s => "sha256_" + crypto.createHash("sha256").update(s).digest("hex").slice(0, 24);
const source = { sourceKind: "inventory", slot: 7, containerId: "背包", expectedLeaseRef: ref("old") };
const sourceKey = ref("inventory:背包:7:old");
const session = { panelInstanceId: "panel.1", viewSessionId: "view.1" };
const ids = " panelInstanceId=panel.1 viewSessionId=view.1";
const auto = "snapshot_initialization";
const user = "user_selection";
const flash = data => "[EquipmentTuningTask] -> Flash: " + JSON.stringify({
  task: "cmd", v: 1, writeEpoch: 0, ...session, ...data,
});
const opening = [
  "event=equipment_tuning_panel_bound panelInstanceId=panel.1",
  flash({ action: "equipmentTuningSnapshot", source, callId: 1, requestCallId: "snap" }),
  "event=equipment_tuning_snapshot_confirmed callId=snap" + ids + " sourceKeyRef=" + sourceKey
    + " stateRef=" + ref("state") + " writeEpoch=0",
];

function diagnostic(event, call, intent, token, key = sourceKey) {
  return "[WebDebug] scope=equipment_tuning event=" + event
    + " cmd=" + (event === "other" ? "equipmentTuningPreview" : "other")
    + " callId=" + call + " sourceKeyRef=" + key + " intentKeyRef=" + ref(intent)
    + (token == null ? "" : " tokenPresent=" + token)
    + (event === "commit_adopted" ? " transactionIdPresent=true requiresReconcile=false" : "")
    + " payload=redacted len=450";
}

function proof(stage, origin, call, operation, intent, eligible = true) {
  return diagnostic("other", call, JSON.stringify(["tuning.origin.v1", stage, origin,
    "panel.1", "view.1", "snap", call, operation, intent, eligible]));
}

function sequence(origin, tier = false, write = false, options = {}) {
  const key = options.key || "tier.1";
  const commitFid = options.commitFid || 4;
  const operation = tier ? "install_tier" : "enhance";
  const intent = tier ? "install_tier|" + key + "|" : "enhance|6";
  const call = options.call || (origin === auto ? "initial" : "manual");
  const token = ref("token." + call);
  const fid = options.fid || (origin === auto ? 2 : 3);
  const tuple = ids + " sourceKeyRef=" + sourceKey + " operation=" + operation
    + " candidateKey=" + (tier ? key : "-") + " intentKeyRef=" + ref(intent);
  const lines = [
    tier ? diagnostic("candidate_hit", "other", intent, !!options.hasToken)
      : proof("scheduled", origin, "snap", operation, intent),
    proof("preview_issued", origin, call, operation, intent),
    diagnostic("preview_issued", call, intent, false),
    flash({ action: "equipmentTuningPreview", source, callId: fid, requestCallId: call,
      operation, ...(tier ? { candidateKey: key } : { targetLevel: 6 }) }),
    "event=equipment_tuning_preview_settled webCallId=" + call + " flashCallId=" + fid
      + " requestCallId=" + call + " tokenRef=" + token + tuple + " outcome=success remainingPending=0",
    proof("preview_adopted", origin, call, operation, intent),
    diagnostic("preview_adopted", call, intent, true),
  ];
  if (!tier && origin === user) lines.unshift(proof("editing", user, "snap", "enhance", ""));
  if (write) lines.push(
    proof("commit_issued", origin, "save", operation, intent),
    diagnostic("commit_issued", "save", intent, true),
    flash({ action: "equipmentTuningCommit", callId: commitFid, requestCallId: "save",
      expectedTuningTokenRef: token, writeEpoch: 1 }),
    "event=equipment_tuning_commit_settled webCallId=save flashCallId=" + commitFid + " requestCallId=save"
      + " previewWebCallId=" + call + " tokenRef=" + token + tuple
      + " outcome=success writeEpoch=1 writeState=idle remainingPending=0 stateRef=" + ref("new")
      + " snapshotPresent=true transactionIdPresent=true",
    proof("commit_adopted", origin, "save", operation, intent),
    diagnostic("commit_adopted", "save", intent, true),
    diagnostic("inventory_refresh_settled", "save", intent, false, ref("inventory:背包:7:new")),
  );
  return lines;
}

function log(lines, mark = { total: 0, byteOffset: 0 }) {
  let offset = mark.byteOffset;
  return lines.map((line, i) => {
    const byteStart = offset;
    offset += Buffer.byteLength(line) + 2;
    return { line, lineNumber: mark.total + 1 + i, generation: "gen", byteStart, byteEnd: offset };
  });
}
const gate = opener.selectWorkbenchSnapshotGate(log(opening));
const initial = sequence(auto);
const init = lines => initialization(log(opening.concat(lines)), gate);
const anchor = {
  ...session, snapshotLineNumber: 3, initialization: init(initial),
  watermark: { total: 10, byteOffset: 2000, generation: "gen" },
};
const fresh = lines => log(lines, anchor.watermark);
function rejected(fn) {
  assert.throws(() => {
    const result = fn();
    if (!result || result.ok === false) throw new Error("rejected");
  }, /tuning_origin_|rejected|business_write_observed/);
}

test("first read-only enhancement, explicit idle state and two acknowledgement orders", () => {
  assert.equal(anchor.initialization.preview.origin, auto);
  assert.equal(init([proof("idle", auto, "snap", "enhance", "")]).preview, null);
  const otherOrder = initial.slice();
  otherOrder.push(otherOrder.splice(4, 1)[0]);
  assert.equal(init(otherOrder).preview.webCallId, "initial");
  for (let i = 0; i < initial.length; i++) rejected(() => init(initial.slice(0, i)));
});

test("both opener and verifier replay the live log, never using the prompt as a baseline", t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "tuning-gate-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "saves"));
  fs.mkdirSync(path.join(root, "logs"));
  const file = path.join(root, "logs", "launcher.log");
  fs.writeFileSync(file, "");
  const append = lines => fs.appendFileSync(file, lines.join("\r\n") + "\r\n");
  const runtime = {
    pid: 40, httpPort: 9001, verified: true, runtimeMode: "formal_runtime", startTicks: "123456",
    processPath: path.join(root, "Core.exe"), coreSha256: "a".repeat(64),
    payloadClosure: "b".repeat(64), buildIdentity: "c".repeat(64),
  };
  const cursor = createCursor(root, runtime, opener);
  const startLogWatermark = cursor.start();
  append([opener.HANDOFF_MARKER, opener.TITLE_FRAME_MARKER]);
  const openLogWatermark = cursor.poll().checkpoint();
  append(opening.concat(initial));
  const snapshot = cursor.poll();
  const evidence = opener.selectWorkbenchSnapshotGate(snapshot.after(openLogWatermark));
  const Saves = require("../cf7-agent/lib/harness-save-files");
  const fixture = require("../workbench-live-e2e/lib/json-checkpoint-fixture");
  const slot = opener.DEFAULT_AGENT_SLOT;
  const { file: input } = Saves.publishClone(root, slot, { version:"3.0" });
  const seed = fs.readFileSync(input);
  const hash = crypto.createHash("sha256").update(seed).digest("hex");
  const dir = path.join(Saves.slotsRoot(root), ".legacy-originals", slot);
  fs.mkdirSync(dir, { recursive: true });
  const backup = path.join(dir, hash.toUpperCase() + ".bak");
  const saveId = "b".repeat(32);
  const { raw, binding, originals } = fixture.imported(slot, seed, {version:"3.0"}, {
    saveId, baseRev:0, rev:1, kind:"import", baseDigest:"",
    commitId:"import." + saveId, operationId:"legacy." + saveId,
  });
  const fileName = path.join(Saves.slotsRoot(root), slot + ".json");
  for (const [name, bytes] of originals) fs.writeFileSync(path.join(dir, name), bytes);
  fs.writeFileSync(fileName, raw);
  const sha256 = crypto.createHash("sha256").update(raw).digest("hex");
  const report = {
    startLogWatermark, openLogWatermark, snapshotGate: { evidence },
    runtime: { handoffEvidence: { lineNumber: 1 }, titleFrameEvidence: { lineNumber: 2 } },
    savePreparation: { targetSlot: opener.DEFAULT_AGENT_SLOT,
      targetJson: "saves/" + opener.DEFAULT_AGENT_SLOT + ".json",
      seededTargetSha256: hash, semanticSha256: "b", role: "role", level: 10 },
  };
  const close = batch => opener.completeCloneGateBaseline(root, report,
    { binding, sha256, semanticSha256: "b", role: "role", level: 10 }, batch);
  const baseline = report.savePreparation.gateBaseline = close(snapshot);
  assert.equal(baseline.startupArchiveReceipt, null);
  fs.writeFileSync(backup, '{"version":"3.1"}');
  assert.throws(() => close(snapshot), { code: "clone_import_unconfirmed" });
  fs.writeFileSync(backup, seed);
  fs.unlinkSync(fileName);
  assert.throws(() => close(snapshot), { code: "clone_import_unconfirmed" });
  assert.deepEqual(fs.readFileSync(input), seed);
  fs.writeFileSync(fileName, raw);
  report.runtime.titleFrameEvidence.lineNumber++;
  assert.throws(() => close(snapshot), { code: "log_runtime_evidence_mismatch" });
  report.runtime.titleFrameEvidence.lineNumber--;
  const line = evidence.tuningSnapshot.lineNumber;
  const mark = opener.establishInteractionLogWatermark(line, snapshot, report);
  assert.deepEqual(mark.initialization, baseline.initialization);
  assert.equal(commit.validateGateLogHistory(report, { snapshotLineNumber: line },
    { gateBaseline: baseline }, snapshot).total, mark.total);
  append([...Array(2400).fill("noise"), ...sequence(user)]);
  const advanced = cursor.poll();
  assert.throws(() => close(advanced), /tuning_origin/);
  assert.throws(() => opener.establishInteractionLogWatermark(line, advanced, report), /tuning_origin/);
  assert.throws(() => commit.validateGateLogHistory(report, { snapshotLineNumber: line },
    { gateBaseline: baseline }, advanced), /tuning_origin/);
  assert.equal(preview.verifyPreviewEvidence(advanced.after(mark), {
    ...anchor, watermark: mark, initialization: mark.initialization,
  }).exactTuple.origin, user);
  const active = { ...anchor, watermark: mark, initialization: mark.initialization };
  const state = interaction(active);
  const next = createCursor(root, runtime, opener);
  next.start([startLogWatermark, openLogWatermark, mark]);
  next.advance(mark);
  const { records } = next.drain();
  assert.equal(preview.verifyPreviewEvidence(records, active, state).ok, true);
  assert.equal(state.events.length, 8);
  assert.equal(state.transaction.length, 4);
  assert.equal(next.drain().records.length, 0);
  append([sequence(user).at(-1)]);
  assert.throws(() => preview.verifyPreviewEvidence(next.drain().records, active, state), /tuning_origin/);
});

test("unknown, missing, duplicate, cross-session and wrong request evidence fails closed", () => {
  for (const bad of [sequence("unknown"), sequence(user), sequence(auto, true),
    initial.concat(initial), initial.concat(initial[6]), initial.slice(1),
    [initial[0], ...initial], opening.concat(initial), [sequence(user, true)[0], ...initial]]) {
    rejected(() => init(bad));
  }
  for (const [index, from, to] of [
    [2, "callId=initial", "callId=late"], [3, "panel.1", "panel.2"],
    [3, "view.1", "old.view"], [3, '"targetLevel":6', '"targetLevel":7'],
    [3, ref("old"), ref("other")], [4, "webCallId=initial", "webCallId=old"],
    [4, "flashCallId=2", "flashCallId=90"], [4, "remainingPending=0", "remainingPending=1"],
    [4, "outcome=success", "outcome=timeout"], [4, "operation=enhance", "operation=install_mod"],
    [4, sourceKey, ref("other")], [5, sourceKey, ref("other")],
    [6, ref("enhance|6"), ref("enhance|9")], [6, "tokenPresent=true", "tokenPresent=false"],
  ]) {
    const bad = initial.slice();
    bad[index] = bad[index].replace(from, to);
    assert.notEqual(bad[index], initial[index]);
    rejected(() => init(bad));
  }
});

test("side effects after initialization invalidate both baseline and preview-only evidence", () => {
  for (const event of ["commit_issued", "commit_adopted", "inventory_refresh_settled",
    "inventory_write", "reconcile_issued", "reconcile_adopted", "response_tuple_mismatch"]) {
    const extra = diagnostic(event, "save", "bad", false);
    rejected(() => init(initial.concat(extra)));
    rejected(() => preview.verifyPreviewEvidence(fresh(sequence(user).concat(extra)), anchor));
  }
  for (const line of ["event=inventory_write", "event=equipment_tuning_commit_settled",
    "event=authority_flash_call_bound domain=inventory panel=workbench cmd=autoTransferBatch",
    "event=authority_flash_call_bound domain=inventory panel=workbench cmd=snapshot",
    flash({ action: "equipmentTuningCommit" }), "event=equipment_tuning_reconcile_settled"]) {
    rejected(() => init(initial.concat(line)));
  }
});

test("a fresh manual level or tier needs its own origin, intent, token and complete interval", () => {
  const verify = lines => preview.verifyPreviewEvidence(fresh(lines), anchor);
  assert.equal(verify(sequence(user)).exactTuple.operation, "enhance");
  assert.equal(verify(sequence(user, true)).exactTuple.candidateKey, "tier.1");
  for (const bad of [initial, sequence("unknown"), sequence(user).slice(1),
    sequence(user, true).slice(1), sequence(user).concat(sequence(user)),
    sequence(user).map(line => line.replace(ref("token.manual"), ref("token.initial")))]) {
    rejected(() => verify(bad));
  }
  const bad = fresh(sequence(user));
  bad[2].byteStart++;
  rejected(() => preview.verifyPreviewEvidence(bad, anchor));
  const unsafe = sequence(user, true);
  unsafe[1] = proof("preview_issued", user, "manual", "install_tier", "install_tier|tier.1|", false);
  rejected(() => verify(unsafe));
});

test("E2E requires a fresh user preview, separate safe confirmation, transaction and refresh", () => {
  const verify = lines => commit.verifyCommitEvidence(fresh(lines), anchor);
  const valid = sequence(user, true, true);
  assert.equal(verify(valid).exactTuple.stateRef, ref("new"));
  const refresh = "event=authority_flash_call_bound domain=inventory panel=workbench cmd=snapshot";
  const withRefresh = valid.slice();
  withRefresh.splice(-1, 0, refresh);
  assert.equal(verify(withRefresh).ok, true);
  rejected(() => verify([refresh, ...valid]));
  const state = interaction(anchor);
  for (const [i, record] of fresh(valid).entries()) {
    assert.equal(commit.verifyCommitEvidence([record], anchor, state).ok, i === valid.length - 1);
  }
  const quick = valid.slice();
  quick[7] = proof("commit_issued", user, "save", "install_tier", "install_tier|tier.1|", false);
  for (const bad of [quick, initial.concat(valid.slice(7)), valid.slice(0, -1),
    valid.map(line => line.replace("previewWebCallId=manual", "previewWebCallId=initial")),
    valid.map(line => line.replace("transactionIdPresent=true", "transactionIdPresent=false")),
    valid.map(line => line.replace(ref("token.manual"), ref("token.initial")))]) {
    rejected(() => verify(bad));
  }
});

test("an edit before the prompt and duplicate schedules or adoptions cannot sign", () => {
  const edit = sequence(user);
  rejected(() => init(initial.concat(edit[0])));
  for (const bad of [edit.slice(1), [edit[0], ...edit], [edit[0], ...edit.slice(2)],
    [edit[0], edit[1], ...edit.slice(1)], edit.concat(edit.at(-1)),
    [proof("editing", user, "snap", "enhance", "", false), ...edit.slice(1)]]) {
    rejected(() => preview.verifyPreviewEvidence(fresh(bad), anchor));
  }
});

test("a nonzero Host pending count requires an exact tooltip pair before the idle adoption", () => {
  const tooltip = flash({ action: "equipmentTuningTooltip", source, callId: 9, requestCallId: "tip" });
  const reply = "[XmlSocket:JSON] task=equipment_tuning_response command=tooltip callId=9"
    + " success=true payload=redacted len=128";
  function overlap(write) {
    const items = sequence(user, true, write);
    items[4] = items[4].replace("remainingPending=0", "remainingPending=1");
    items.splice(5, 0, reply);
    return [tooltip, ...items];
  }
  for (const write of [false, true]) {
    const verify = lines => (write ? commit.verifyCommitEvidence : preview.verifyPreviewEvidence)(fresh(lines), anchor);
    const valid = overlap(write);
    assert.equal(verify(valid).ok, true);
    for (const bad of [valid.slice(1), valid.filter(x => x !== reply),
      valid.concat(reply), valid.filter(x => x !== reply).concat(reply),
      valid.map(x => x.replace("command=tooltip callId=9", "command=tooltip callId=10")),
      valid.map(x => x.replace("success=true", "success=false")),
      valid.map(x => x.replace("remainingPending=1", "remainingPending=2")),
      [tooltip.replace("view.1", "other"), ...valid.slice(1)],
      [tooltip.replace(ref("old"), ref("other")), ...valid.slice(1)]]) {
      rejected(() => verify(bad));
    }
  }
});

// 2026-12-25 human trace, #571. Original event positions, Flash IDs, tier
// order and token presence. Regenerate session IDs/references; pad unrelated
// rows rather than checking in a player's log or save. Original failure: 8684.
function recordedABA() {
  const watermark = { ...anchor.watermark, total: 5575 };
  const rows = Array(9220 - watermark.total).fill("noise");
  function at(indices, lines) {
    assert.equal(indices.length, lines.length);
    indices.forEach((n, i) => { rows[n - watermark.total - 1] = lines[i]; });
  }
  at([8273,8274,8275,8279,8282,8283,8284],
    sequence(user, true, false, { key: "tier.0", fid: 6, call: "preview.6" }));
  at([8684,8685,8686,8690,8692,8693,8694],
    sequence(user, true, false, { key: "tier.1", fid: 7, call: "preview.7", hasToken: true }));
  at([8699,8700,8701,8705,8709,8710,8711,8717,8718,8722,8726,8728,8729,8740],
    sequence(user, true, true, { key: "tier.0", fid: 8, call: "preview.8", hasToken: true, commitFid: 9 }));
  at([8734], ["event=authority_flash_call_bound domain=inventory panel=workbench cmd=snapshot"]);
  return { rows, live: { ...anchor, watermark } };
}

test("human A -> B -> A across 3645 lines signs only the final visit, regardless of poll boundaries", () => {
  const { rows, live } = recordedABA();
  const records = log(rows, live.watermark);
  const result = commit.verifyCommitEvidence(records, live);
  assert.equal(result.ok, true);
  assert.deepEqual(result.supersededPreviews.map(p => [p.candidateKey, p.flashCallId]),
    [["tier.0", 6], ["tier.1", 7]]);
  assert.equal(result.exactTuple.previewWebCallId, "preview.8");
  assert.equal(result.exactTuple.tokenRef, ref("token.preview.8"));
  assert.equal(result.evidence.candidateHitLine, 8699);
  assert.equal(result.evidence.hostCommitSettledLine, 8726);
  assert.equal(result.evidence.inventoryRefreshSettledLine, 8740);
  const state = interaction(live);
  let partial;
  for (const r of records) {
    partial = commit.verifyCommitEvidence([r], live, state);
    assert.equal(partial.ok, r.lineNumber >= 8740);
  }
  assert.deepEqual(partial, result);
  // Host logs settlement after posting the response; Web adoption can arrive first.
  const reversed = rows.slice();
  for (const n of [8282, 8692, 8709]) {
    const i = n - live.watermark.total - 1;
    reversed.splice(i, 3, reversed[i + 1], reversed[i + 2], reversed[i]);
  }
  assert.deepEqual(commit.verifyCommitEvidence(log(reversed, live.watermark), live).exactTuple, result.exactTuple);
  const previewOnly = records.filter(r => r.lineNumber < 8717);
  const watched = preview.verifyPreviewEvidence(previewOnly, live);
  assert.equal(watched.exactTuple.webCallId, "preview.8");
  assert.equal(watched.supersededPreviews.length, 2);
  rejected(() => preview.verifyPreviewEvidence(records, live));
  rejected(() => init(initial.concat(rows)));
});

test("earlier A or B cannot authorize even a self-consistent stale request and response", () => {
  const { rows, live } = recordedABA();
  const idx = n => n - live.watermark.total - 1;
  for (const old of ["preview.6", "preview.7"]) {
    for (const changed of [[8722], [8726], [8722, 8726]]) {
      const bad = rows.slice();
      for (const n of changed) bad[idx(n)] = bad[idx(n)]
        .replace(ref("token.preview.8"), ref("token." + old)).replace("preview.8", old);
      assert.throws(() => commit.verifyCommitEvidence(log(bad, live.watermark), live),
        { code: "tuning_origin_commit_not_latest" });
    }
  }
  const wrongCall = rows.slice();
  wrongCall[idx(8726)] = wrongCall[idx(8726)].replace("preview.8", "preview.6");
  assert.throws(() => commit.verifyCommitEvidence(log(wrongCall, live.watermark), live),
    { code: "tuning_origin_commit_not_latest" });
});

test("every retired candidate must close once, in order, without side effects or identity reuse", () => {
  const { rows, live } = recordedABA();
  const row = n => rows[n - live.watermark.total - 1];
  for (const [line, replacement] of [
    [8284, "noise"], [8692, "noise"], [8694, "noise"], [8711, "noise"],
    [8282, row(8282).replace("success", "timeout")],
    [8685, row(8274)], [8690, row(8690).replace("view.1","view.9")],
    [8690, row(8690).replace(ref("old"), ref("changed"))],
    [8650, row(8718)], [8650, row(8734)], [8650, "event=inventory_write"],
    [8695, row(8686)], [8702, row(8284)], [8720, row(8273)], [8750, row(8273)],
    [8705, row(8705).replace('"callId":8', '"callId":6')],
    [8705, row(8705).replace("preview.8", "preview.6")],
    [8709, row(8709).replace(ref("token.preview.8"), ref("token.preview.6"))],
    [8722, row(8722).replace('"callId":9', '"callId":7')],
  ]) {
    const bad = rows.slice();
    assert.notEqual(row(line), replacement);
    bad[line - live.watermark.total - 1] = replacement;
    assert.throws(() => commit.verifyCommitEvidence(log(bad, live.watermark), live), /tuning_origin_/);
  }
  const replay = rows.slice();
  for (const i of [8709,8722,8726]) replay[i-live.watermark.total-1] =
    row(i).replace(ref("token.preview.8"), ref("token.preview.6"));
  assert.throws(() => commit.verifyCommitEvidence(log(replay, live.watermark), live),
    { code: "tuning_origin_reused_preview_token" });
});

// The Windows job supplies only synthetic harness messages passed through
// the repository's unmodified AuthorityLogFormatter. Host replies are fixtures.
if (process.env.CF7_TUNING_PROJECTION) {
  test("Edge -> Host redaction -> opener (all viewports)", () => {
    const samples = JSON.parse(fs.readFileSync(process.env.CF7_TUNING_PROJECTION, "utf8"));
    assert.equal(samples.length, 3);
    for (const { tuple, lines } of samples) {
      assert.equal(lines.length, 5);
      const [, , , panelInstanceId, viewSessionId, snap] = JSON.parse(tuple);
      const call = opener.extractLogField(lines[2], "callId");
      const key = opener.extractLogField(lines[2], "sourceKeyRef");
      assert.match(key, /^sha256_[a-f0-9]{24}$/);
      const adapt = line => line.replaceAll("panel.1", panelInstanceId)
        .replaceAll("view.1", viewSessionId).replaceAll(sourceKey, key)
        .replaceAll("=snap ", "=" + snap + " ").replaceAll('"snap"', JSON.stringify(snap))
        .replaceAll("initial", call);
      const records = log([...opening.map(adapt), ...lines.slice(0, 3),
        adapt(initial[3]), adapt(initial[4]), ...lines.slice(3)]);
      const result = initialization(records, opener.selectWorkbenchSnapshotGate(records));
      assert.equal(result.preview.origin, auto);
      assert.equal(result.preview.webCallId, call);
    }
  });
}
