"use strict";

// Edge emitted the Web messages; AuthorityLogFormatter projected them.
// Only the Flash commands and successful business responses below are fixtures.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { cases } = require("./preview-browser");
const opener = require("./run-unattended");
const origin = require("./preview-origin");
const verifier = require("./verify-journey");
const commit = require("./verify-commit-journey");
const ref = value => "sha256_" + crypto.createHash("sha256").update(value).digest("hex").slice(0, 24);

function replay({ kind, cut, records }) {
  let offset = 0;
  let fid = 0;
  const lines = [];
  const { panelInstanceId, payload: { viewSessionId, source } } = records[0];
  const sourceKey = ref(["inventory", source.containerId, source.slot, source.expectedLease].join(":"));
  const ids = " panelInstanceId=" + panelInstanceId + " viewSessionId=" + viewSessionId;
  function append(line) {
    const byteStart = offset;
    offset += Buffer.byteLength(line) + 2;
    lines.push({ generation: "fixture", lineNumber: lines.length + 1, byteStart, byteEnd: offset, line });
  }
  let heldTooltip, latest;
  function respondTooltip(id) {
    append("[XmlSocket:JSON] task=equipment_tuning_response command=tooltip callId="
      + id + " success=true payload=redacted len=128");
  }
  function project(message) {
    if (message.type === "debug") {
      assert.match(message.formatted, /^\[WebDebug\] scope=equipment_tuning /);
      append(message.formatted);
      return;
    }
    const { cmd, payload, callId } = message;
    assert.ok(["snapshot", "preview", "tooltip", "commit"].includes(cmd), cmd);
    const action = "equipmentTuning" + cmd[0].toUpperCase() + cmd.slice(1);
    const request = { ...payload, task: "cmd", action, panelInstanceId,
      writeEpoch: 0, requestCallId: callId, callId: ++fid };
    if (payload.source) {
      request.source = { ...payload.source, expectedLeaseRef: ref(payload.source.expectedLease) };
      delete request.source.expectedLease;
    }
    if (cmd === "commit") {
      request.writeEpoch = 1;
      request.expectedTuningTokenRef = ref(request.expectedTuningToken);
      delete request.expectedTuningToken;
    }
    append("[EquipmentTuningTask] -> Flash: " + JSON.stringify(request));
    if (cmd === "snapshot") {
      append("event=equipment_tuning_snapshot_confirmed callId=" + callId + ids
        + " sourceKeyRef=" + sourceKey + " stateRef=" + ref("fixture-state") + " writeEpoch=0");
    } else if (cmd === "commit") {
      assert.equal(request.expectedTuningTokenRef, latest.token);
      append("event=equipment_tuning_commit_settled webCallId=" + callId + " flashCallId=" + fid
        + " requestCallId=" + callId + " previewWebCallId=" + latest.callId + " tokenRef=" + latest.token
        + ids + " sourceKeyRef=" + sourceKey + " operation=install_tier candidateKey=" + latest.key
        + " intentKeyRef=" + latest.intent + " outcome=success writeEpoch=1 writeState=idle remainingPending=0"
        + " stateRef=" + ref("after") + " snapshotPresent=true transactionIdPresent=true");
    } else if (cmd === "tooltip") {
      if (kind === "late-tooltip") heldTooltip = fid;
      else respondTooltip(fid);
    } else {
      const op = payload.operation;
      const intent = op === "enhance" ? "enhance|" + payload.targetLevel : op + "|" + payload.candidateKey + "|";
      latest = { callId, key: payload.candidateKey, intent: ref(intent), token: ref("token." + op + "." + callId) };
      append("event=equipment_tuning_preview_settled webCallId=" + callId + " flashCallId=" + fid
        + " requestCallId=" + callId + " tokenRef=" + latest.token + ids
        + " sourceKeyRef=" + sourceKey + " operation=" + op + " candidateKey=" + (payload.candidateKey || "-")
        + " intentKeyRef=" + ref(intent) + " outcome=success remainingPending=" + (heldTooltip ? 1 : 0));
      if (heldTooltip) respondTooltip(heldTooltip);
    }
  }
  append("event=equipment_tuning_panel_bound panelInstanceId=" + panelInstanceId);
  records.slice(0, cut).forEach(project);
  const gate = opener.selectWorkbenchSnapshotGate(lines);
  const initialization = origin.initialization(lines, gate);
  assert.equal(initialization.preview.origin, "snapshot_initialization");
  const anchor = { panelInstanceId, viewSessionId, initialization, snapshotLineNumber: gate.tuningSnapshot.lineNumber,
    watermark: { total: lines.length, byteOffset: offset, generation: "fixture" } };
  records.slice(cut).forEach(project);
  const fresh = lines.slice(anchor.watermark.total);
  const state = origin.interaction(anchor);
  let result;
  if (kind === "tier-aba") {
    for (const row of fresh) result = commit.verifyCommitEvidence([row], anchor, state);
    assert.equal(result.ok, true, result.code);
    assert.deepEqual(commit.verifyCommitEvidence(fresh, anchor), result);
    assert.deepEqual(result.supersededPreviews.map(x => x.candidateKey), ["tier.test.0", "tier.test.1"]);
    assert.equal(result.exactTuple.previewWebCallId, latest.callId);
    assert.equal(result.exactTuple.tokenRef, latest.token);
    for (const earlier of result.supersededPreviews) {
      const stale = fresh.map(r => ({ ...r, line: r.line.replace(
        '"expectedTuningTokenRef":"' + latest.token + '"',
        '"expectedTuningTokenRef":"' + earlier.tokenRef + '"') }));
      assert.throws(() => commit.verifyCommitEvidence(stale, anchor), { code: "tuning_origin_commit_not_latest" });
    }
    return;
  }
  for (const row of fresh) result = verifier.verifyPreviewEvidence([row], anchor, state);
  assert.equal(result.ok, true, result.code);
  assert.deepEqual(verifier.verifyPreviewEvidence(fresh, anchor), result);
  assert.equal(result.exactTuple.origin, "user_selection");
  assert.notEqual(result.exactTuple.webCallId, initialization.preview.webCallId);
  assert.equal(result.exactTuple.tooltipEvidence.length, kind === "late-tooltip" ? 1 : 0);
  assert.equal(result.exactTuple.operation, ["mark", "slider", "rapid"].includes(kind) ? "enhance" : "install_tier");
  assert.throws(() => origin.initialization(lines, gate), /tuning_origin/);
}

if (process.env.CF7_TUNING_MATRIX) {
  const runs = JSON.parse(fs.readFileSync(process.env.CF7_TUNING_MATRIX, "utf8"));
  assert.deepEqual(runs.map(r => [r.viewport.width, r.viewport.height]), [[1024, 576], [1366, 768], [1920, 1080]]);
  for (const run of runs) {
    assert.deepEqual(run.originSamples.map(s => s.kind), cases);
    for (const sample of run.originSamples) {
      test("Edge + C# + verifier " + run.viewport.width + " " + sample.kind, () => replay(sample));
    }
  }
}
