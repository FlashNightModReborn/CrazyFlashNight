#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const CloneSaveGuard = require("../workbench-live-e2e/lib/clone-save-guard");
const LauncherObservation = require("../workbench-live-e2e/lib/launcher-observation");
const SharedEvidence = require("../workbench-live-e2e/lib/evidence-artifact");
const { assertSchemaInstance } = require("./lib/schema-registry");
const { verifyCloneOrigin, isCommit } = require("../cf7-agent/lib/harness-save-files");
const { readArenaSource, pveSessionSlot } = require("./lib/isolated-save");
const { sha256OfValue } = require("./lib/arena-calibration-core");
const {
  atomicWriteJson,
  canonicalJson,
  readJson,
  sha256Bytes,
} = require("../workbench-live-e2e/kshop/common");

const ROOT = path.resolve(__dirname, "..", "..");
const OWNED_RELATIVE = path.join("tmp", "workbench-live-e2e", "arena-pve");

function fail(message) { throw new Error(message); }

function parseArgs(argv) {
  const options = { packet: null, plan: null, reportOne: null, reportTwo: null,
    outputDir: null, countOne: null, levelOne: null,
    countTwo: null, levelTwo: null, statementOne: null, statementTwo: null, submittedAt: null,
    check: false, help: false };
  function take(index, flag) {
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) fail(`${flag} requires a value`);
    return value;
  }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--packet") options.packet = path.resolve(take(index++, token));
    else if (token === "--plan") options.plan = path.resolve(take(index++, token));
    else if (token === "--report-one") options.reportOne = path.resolve(take(index++, token));
    else if (token === "--report-two") options.reportTwo = path.resolve(take(index++, token));
    else if (token === "--output-dir") options.outputDir = path.resolve(take(index++, token));
    else if (token === "--count-one") options.countOne = Number(take(index++, token));
    else if (token === "--level-one") options.levelOne = Number(take(index++, token));
    else if (token === "--count-two") options.countTwo = Number(take(index++, token));
    else if (token === "--level-two") options.levelTwo = Number(take(index++, token));
    else if (token === "--statement-one") options.statementOne = take(index++, token);
    else if (token === "--statement-two") options.statementTwo = take(index++, token);
    else if (token === "--submitted-at") options.submittedAt = take(index++, token);
    else if (token === "--check") options.check = true;
    else if (token === "--help" || token === "-h") options.help = true;
    else fail(`unknown argument: ${token}`);
  }
  return options;
}

function usage() {
  return "Usage: node tools/arena-calibration/finalize-human-pve.js --packet <pve-packet.json> --plan <private-plan.json> --report-one <report.json> [--report-two <separate-session-report.json>] --output-dir <dir> --count-one <n> --level-one <n> --count-two <n> --level-two <n> --statement-one <text> --statement-two <text> [--submitted-at <ISO-8601>]";
}

function hashFile(filePath) {
  const bytes = fs.readFileSync(filePath);
  return { bytes: bytes.length, sha256: `sha256:${sha256Bytes(bytes)}` };
}

function sameRuntime(required, actual) {
  const fields = ["runtimeMode", "coreSha256", "buildIdentity", "payloadClosure"];
  return fields.every((field) => String(required[field] || "").toUpperCase()
    === String(actual[field] || "").toUpperCase());
}

function assertReport(report, reportPath, plan, order) {
  const matches = report.controlledEncounters?.filter(row => row.order === order) || [];
  const encounter = matches[0];
  const planned = plan.encounters[order - 1];
  if (!report || report.schema !== "arena-calibration.human-pve-live-session.v1"
      || report.packetId !== plan.packetId || report.packetHash !== plan.packetHash
      || report.planHash !== plan.planHash || report.seedSlot !== plan.seedSlot
      || matches.length !== 1 || report.startOrder > order
      || report.targetSlot !== pveSessionSlot(plan.targetSlot, report.startOrder)
      || report.clonePreparation?.transformId !== "business-snapshot-v1"
      || !sameRuntime(plan.runtimeIdentityRequired, report.runtimeIdentity)
      || !encounter || encounter.order !== order
      || encounter.encounterId !== planned.encounterId
      || encounter.matchCodeSha256 !== planned.matchCodeSha256
      || !encounter.finalConfirmation || encounter.finalConfirmation.automaticStartClick !== false
      || !encounter.screenshot || !/^([a-f0-9]{64})$/.test(encounter.screenshot.sha256)
      || !report.seedInvariant || report.seedInvariant.unchanged !== true
      || `sha256:${report.seedInvariant.sha256}` !== plan.playerBuild.saveSha256
      || !report.shutdown || report.shutdown.responseSucceeded !== true
      || !report.cloneLifecycle || !report.cloneLifecycle.collateral
      || report.cloneLifecycle.collateral.setSha256
        !== report.cloneLifecycle.collateralBefore.setSha256
      || report.cloneLifecycle.collateral.setSha256
        !== report.cloneLifecycle.collateralEnd.setSha256) {
    fail(`human PVE report ${order} is incomplete or detached: ${reportPath}`);
  }
  if (report.status !== "human_run_finished_cleanup" || report.operatorCommand !== "finish") {
    fail("PVE encounter lacks an explicit finish cleanup receipt");
  }
  return encounter;
}

function verifyRetainedTarget(root, appData, report, expectedSeed) {
  const slot = report.targetSlot;
  const lock = CloneSaveGuard.inspectCloneLock({ root, slot });
  if (lock.lockPresent || lock.recoveryPresent) fail("PVE clone is still locked or awaiting recovery");
  const release = report.cloneLifecycle.release;
  const { releaseSha256, ...payload } = release;
  if (release.schema !== CloneSaveGuard.RELEASE_SCHEMA || release.lockRelease?.lockFileAbsent !== true
      || release.recoveryClear?.recoveryFileAbsent !== true
      || releaseSha256 !== SharedEvidence.sha256Text(canonicalJson(payload))) fail("Invalid PVE clone release");
  const prepared = report.clonePreparation.targetPrepared;
  CloneSaveGuard.verifyArtifactSet(prepared);
  if (prepared.slot !== slot || prepared.artifacts.length !== 1 || prepared.artifacts[0].kind !== "json"
      || prepared.artifacts[0].sha256 !== expectedSeed) fail("PVE seed differs from the approved role");
  const files = CloneSaveGuard.captureSlotArtifactSet({ root, appData, slot, requireJson: true });
  CloneSaveGuard.assertArtifactSetInvariant(release.targetEnd, files, "pve_released_save_changed");
  const { bytes, data } = verifyCloneOrigin(root, slot, expectedSeed.toUpperCase());
  if (files.artifacts.length !== 1 || files.artifacts[0].kind !== "json"
      || sha256Bytes(bytes) !== files.artifacts[0].sha256 || !isCommit(data._store, slot)) {
    fail("PVE session must retain its released JSON and no SOL");
  }
  const { saveId, rev, digest } = data._store;
  return { slot, saveId, rev, digest, sha256: "sha256:" + files.artifacts[0].sha256 };
}

function validateLabel(count, level, statement, label) {
  if (!Number.isInteger(count) || count < 1 || count > 20
      || !Number.isInteger(level) || level < 1 || level > 100
      || typeof statement !== "string" || !statement.trim()) {
    fail(`${label} equivalence label is invalid`);
  }
  return { count, level, statement: statement.trim() };
}

function finalize(options) {
  const required = ["packet", "plan", "reportOne",
    "outputDir", "statementOne", "statementTwo"];
  required.forEach((field) => { if (!options[field]) fail(`--${field.replace(/[A-Z]/g,
    (char) => `-${char.toLowerCase()}`)} is required`); });
  const labelOne = validateLabel(options.countOne, options.levelOne,
    options.statementOne, "encounter 1");
  const labelTwo = validateLabel(options.countTwo, options.levelTwo,
    options.statementTwo, "encounter 2");
  const packet = readJson(options.packet, "PVE packet");
  const plan = readJson(options.plan, "PVE runtime plan");
  const reportOne = readJson(options.reportOne, "PVE report one");
  const separate = options.reportTwo && path.resolve(options.reportTwo) !== path.resolve(options.reportOne);
  const reportTwo = separate ? readJson(options.reportTwo, "PVE report two") : reportOne;
  const { planHash, ...unsignedPlan } = plan;
  if (planHash !== sha256OfValue(unsignedPlan) || plan.playerBuild?.clonePolicy !== "business-snapshot-v1"
      || reportOne.startOrder !== 1 || (separate && reportTwo.startOrder !== 2)
      || reportOne.controlledEncounters?.length !== (separate ? 1 : 2)
      || (separate && reportTwo.controlledEncounters?.length !== 1)) fail("Invalid PVE session split or plan");
  if (packet.schema !== "arena-calibration.pve-packet.v1"
      || packet.packetId !== plan.packetId || packet.packetHash !== plan.packetHash
      || packet.encounters.length !== 2 || plan.encounters.length !== 2) {
    fail("PVE packet and runtime plan are not one exact two-encounter packet");
  }
  const encounterOne = assertReport(reportOne, options.reportOne, plan, 1);
  const encounterTwo = assertReport(reportTwo, options.reportTwo || options.reportOne, plan, 2);
  const reports = separate ? [reportOne, reportTwo] : [reportOne];
  const paths = separate ? [options.reportOne, options.reportTwo] : [options.reportOne];
  const reportHashes = paths.map(file => {
    SharedEvidence.assertOwnedRunDirectory(ROOT, path.dirname(file), OWNED_RELATIVE, "pve_finalization");
    return hashFile(file);
  });
  const source = readArenaSource(plan.sourceSavePath, plan.seedSlot);
  const sourceHash = source.sourceSha256;
  if (sourceHash !== plan.playerBuild.saveSha256) fail("source player save changed before PVE finalization");
  if (LauncherObservation.queryLauncherCoreProcesses().length) fail("PVE finalization requires zero Launcher Core processes");
  const expectedSeed = sha256Bytes(Buffer.from(JSON.stringify(source.data)));
  const retainedDedicatedSnapshots = reports.map(report =>
    verifyRetainedTarget(ROOT, process.env.APPDATA, report, expectedSeed));
  const labels = [labelOne, labelTwo].map((label, index) => ({
    encounterId: packet.encounters[index].encounterId,
    equivalentHumanoidCount: label.count,
    equivalentHumanoidLevel: label.level,
    humanStatement: label.statement,
    pressureTags: [],
    confidence: null,
    abnormalReported: null,
  }));
  const submittedAt = options.submittedAt || new Date().toISOString();
  if (Number.isNaN(Date.parse(submittedAt)) || new Date(submittedAt).toISOString() !== submittedAt) {
    fail("--submitted-at must be a canonical ISO-8601 timestamp");
  }
  const response = {
    schema: "arena-calibration.pve-equivalence-response.v1",
    packetId: packet.packetId,
    packetHash: packet.packetHash,
    calibrationObjective: "monster_group_to_humanoid_mercenary_equivalence",
    evidenceStatus: "human_equivalence_labels_complete",
    telemetryCompleteness: "equivalence_only",
    labels,
    evidenceRefs: [...reportHashes.map(report => report.sha256),
      `sha256:${encounterOne.screenshot.sha256}`, `sha256:${encounterTwo.screenshot.sha256}`],
    cleanup: {
      sourceSaveSha256: sourceHash,
      sourceSaveUnchanged: true,
      nonTargetSaveUniverseUnchanged: true,
      runtimeProcessCount: 0,
      cloneLockPresent: false,
      recoveryRecordPresent: false,
      retainedDedicatedSnapshots,
    },
    submittedAt,
    responseHash: "",
  };
  response.responseHash = sha256OfValue(Object.fromEntries(
    Object.entries(response).filter(([key]) => key !== "responseHash")));
  assertSchemaInstance(response.schema, response, "human PVE equivalence response");
  fs.mkdirSync(options.outputDir, { recursive: true });
  atomicWriteJson(path.join(options.outputDir, "pve-equivalence-response.json"), response);
  return { response, reportHashes, retainedDedicatedSnapshots };
}

function checkContract() {
  const parsed = parseArgs(["--count-one", "1", "--level-one", "10",
    "--count-two", "2", "--level-two", "20", "--statement-one", "one",
    "--statement-two", "two", "--submitted-at", "2026-08-27T12:03:54.458Z"]);
  validateLabel(parsed.countOne, parsed.levelOne, parsed.statementOne, "fixture one");
  validateLabel(parsed.countTwo, parsed.levelTwo, parsed.statementTwo, "fixture two");
  if (new Date(parsed.submittedAt).toISOString() !== parsed.submittedAt) {
    fail("submittedAt parser contract failed");
  }
  process.stdout.write(`${JSON.stringify({ ok: true, check: "finalize-human-pve-contract",
    calibrationObjective: "monster_group_to_humanoid_mercenary_equivalence" })}\n`);
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) return process.stdout.write(`${usage()}\n`);
  if (options.check) return checkContract();
  const result = finalize(options);
  process.stdout.write(`${JSON.stringify({ ok: true,
    responseHash: result.response.responseHash,
    evidenceStatus: result.response.evidenceStatus,
    telemetryCompleteness: result.response.telemetryCompleteness,
    labels: result.response.labels.map((entry) => ({ encounterId: entry.encounterId,
      equivalentHumanoidCount: entry.equivalentHumanoidCount,
      equivalentHumanoidLevel: entry.equivalentHumanoidLevel })),
    cleanup: result.response.cleanup,
  }, null, 2)}\n`);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}

module.exports = { finalize, parseArgs, validateLabel, verifyRetainedTarget };
