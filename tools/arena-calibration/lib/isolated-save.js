"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const { assertAgentSlot, assertSafeSlotReadName } = require("../../cf7-agent/player-save-guard");
const { prepareSeed } = require("../../cf7-agent/save-manager");
const { slotsRoot, parseSnapshot, readSeedSource, publishClone, verifyCloneSeed } =
  require("../../cf7-agent/lib/harness-save-files");
const { isValidSaveData } = require("../../workbench-live-e2e/kshop/generic-opener");
const { findSolFiles } = require("./unattended-save-safety");
const { sha256Bytes } = require("./immutable-evidence");

function freshArenaSlot(prefix) {
  assertAgentSlot(prefix);
  const slot = prefix + "_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  assertAgentSlot(slot);
  return slot;
}

// A single session can cover both encounters. A separately launched second
// encounter must start from the same seed in an independent, never-used slot.
function pveSessionSlot(prefix, order) {
  if (![1, 2].includes(order)) throw new Error("Invalid PVE encounter order");
  assertAgentSlot(prefix);
  const slot = order === 1 ? prefix : prefix + "_2";
  assertAgentSlot(slot);
  return slot;
}

function readArenaSource(file, slot = path.basename(file, ".json")) {
  assertSafeSlotReadName(slot);
  if (/^bookrun_/i.test(slot)) throw new Error("A temporary book run is not an Arena source");
  const { file: filePath, bytes, projectRoot } = readSeedSource(file);
  if (projectRoot && path.basename(filePath, ".json") !== slot) {
    throw new Error("Arena source path and source slot differ");
  }
  const data = parseSnapshot(bytes, slot);
  if (!projectRoot && data._store) throw new Error("External fixtures must be exported business JSON");
  if (!isValidSaveData(data)) throw new Error("Arena source lacks a complete character");
  prepareSeed(data);
  return { filePath, bytes, data, sourceSha256: sha256Bytes(bytes),
    protectedRoot: projectRoot && path.dirname(slotsRoot(projectRoot)) };
}

function readArenaSlot(root, slot) {
  assertSafeSlotReadName(slot);
  return readArenaSource(path.join(path.dirname(slotsRoot(root)), slot + ".json"), slot);
}

function publishArenaSeed(root, slot, source, options = {}) {
  assertAgentSlot(slot);
  if (findSolFiles(root, slot, options).length) throw new Error("Existing Arena target SOL; use a new slot");
  // An attached launcher holds the archive lock. Only a previously prepared,
  // still-unbound seed with the exact requested business image may be used.
  if (!options.attached) publishClone(root, slot, source.data);
  const snapshot = verifyCloneSeed(root, slot);
  if (!snapshot.bytes.equals(Buffer.from(JSON.stringify(source.data)))) {
    throw new Error("Arena seed differs from the source business snapshot");
  }
  return { file: snapshot.file, seedSha256: sha256Bytes(snapshot.bytes) };
}

module.exports = { freshArenaSlot, pveSessionSlot, isValidSaveData, readArenaSource, readArenaSlot, publishArenaSeed };
