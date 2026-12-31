"use strict";

// Synthetic input only. Loaded by offline tests, never by a live runner.
const { createHash } = require("node:crypto");

function fixture(slot, data = { version: "3.0", value: "persisted" }, overrides = {}) {
  const header = {
    slot, saveId: "f".repeat(32), baseRev: 1,
    commitId: "fixture.2", kind: "transition", operationId: "a".repeat(32), attempt: 1,
    v: 1, rev: 2, patch: "", baseDigest: "C".repeat(64), ...overrides,
  };
  const digest = createHash("sha256").update(JSON.stringify(header)).update(JSON.stringify(data))
    .digest("hex").toUpperCase();
  const { saveId, baseRev, commitId, kind, operationId, attempt, rev } = header;
  const binding = { slot, saveId, baseRev, commitId, kind, operationId, attempt, rev, digest };
  const raw = Buffer.from('{"_store":' + JSON.stringify({ ...header, digest }) + ","
    + JSON.stringify(data).slice(1));
  return { binding, raw, line: "[ArchiveTask] Current JSON "
    + JSON.stringify({ ...binding, status: "confirmed", error: "" }) };
}

// Compose the exact import manifest and bound head for a synthetic seed.
// Callers own all filesystem writes, exclusively inside their fixture root.
fixture.imported = function imported(slot, seed, data, overrides) {
  const { cloneSeedIndex, cloneSeedStamp } = require("../../cf7-agent/lib/harness-save-files");
  const hash = createHash("sha256").update(seed).digest("hex").toUpperCase();
  const legacyStamp = cloneSeedStamp(hash);
  return {
    ...fixture(slot, data, { ...overrides, legacyStamp }),
    originals: [[hash + ".bak", seed], [legacyStamp + ".json", cloneSeedIndex(hash)]],
  };
};

fixture.accepted = function accepted(phase, rev = 2, elapsedMs = 12) {
  return "[Router] SAFEEXIT accepted phase=" + phase + " elapsedMs=" + elapsedMs + " rev=" + rev;
};

fixture.closedExit = function closedExit(session, firstSnapshot, archive) {
  const { normalizeLogSnapshot } = require("./launcher-observation");
  const lines = firstSnapshot.records.map(record => record.line);
  lines.push("08:16:01.000 " + fixture.accepted("check", archive.disk.binding.rev));
  return { disk: { ...archive.disk },
    snapshot: normalizeLogSnapshot({ success: true, total: firstSnapshot.total + 1,
      lines: lines.slice(-firstSnapshot.requestedTailLimit) }, firstSnapshot.requestedTailLimit,
    firstSnapshot.capturedAt, session) };
};

// The pre-autosave revision comes from the confirmed exit, never the final disk.
fixture.restartReady = function restartReady(binding, session) {
  const { normalizeLogSnapshot } = require("./launcher-observation");
  const { slot, saveId, rev, commitId, digest } = binding;
  const attemptId = "attempt_fixture_restart";
  return { expectedAttemptId: attemptId, enterRequestCount: 1,
    terminalSnapshot: normalizeLogSnapshot({ success: true, total: 0, lines: [] }, 2000, session.openedAt, session),
    status: { success: true, readyForRuntimeAutomation: true, runtimeReadyBlockedBy: [],
      gameEnteredObserved: true, gameEnteredAttemptId: attemptId,
      save: { slot, attemptId, decision: "snapshot", kind: "Snapshot", source: "json",
        admitted: { saveId, rev, commitId, digest } },
      saveRuntime: { loaded: true, savePath: slot, attemptId, role: "fixture", level: 10 } } };
};

module.exports = fixture;
