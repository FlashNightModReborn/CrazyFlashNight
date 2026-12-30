"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const { performance } = require("node:perf_hooks");

const REPO = path.resolve(__dirname, "../..");
const regression = require("./regression-session");
const qualification = require("./qualification-input");
const { QUALIFICATION_SLOTS, CANDIDATE } = require("./regression-profile");
const { checkJourney } = require("./lib/follow-motion-evidence");

const TELEMETRY_SCHEMA = "cf7.combat-telemetry.v1";
const READ_INTERVAL_MS = 180;
const FIRST_BATTLE_TIMEOUT_MS = 90_000;
const POST_INPUT_MS = 10_000;
const FRESH_COMBAT_MS = 1_800;
const SWFS = [
  "scripts/asLoader.swf", "scripts/asLoaderLogic.swf", "scripts/asLoaderShared.swf",
  "flashswf/arts/things0.swf", "flashswf/arts/things-new.swf",
  ...Object.values(require("../things0/modules.json").modules).map(({ path }) => path + ".swf"),
  "flashswf/arts/new/原体融合生物.swf",
  "flashswf/arts/new/诺艾尔.swf", "flashswf/arts/new/偷吃屑鱼坟头贡品.swf",
];
const EVENT_FIELDS = [
  "seq", "kind", "systemFrame", "gameFrame", "inputFrameSeq", "keyboardEpoch",
  "actor", "actorUID", "action", "actionUID", "owner", "phase",
  "globalTarget", "localTarget", "targetUID", "eDown", "shiftDown", "tracking",
  "result", "reason", "startX", "startZ", "endX", "endZ", "hitCount",
  "candIndex", "candLen", "candScanned", "hp", "targetHp", "note", "hostMonotonicMs",
  "skill", "controlled", "target", "priorUID", "nearestUID", "highestUID", "beforeHp", "damage",
];
const FOLLOW_KINDS = new Set(["selectFollowPhase", "advanceFollowCandidate", "followAxes", "followSlash"]);
const COMBAT_KINDS = new Set(["actorReady", "advanceRush", ...FOLLOW_KINDS]);
const SHA256 = /^[0-9a-f]{64}$/iu;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function safeCode(value) {
  return typeof value === "string" && /^[a-z0-9_-]{1,80}$/iu.test(value) ? value : null;
}

function exactCounter(value) {
  if (typeof value === "string" && /^[0-9]+$/u.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function selectFields(value, fields, keepMissing = false) {
  const selected = {};
  for (const field of fields) {
    const entry = value?.[field];
    if (typeof entry === "string" || typeof entry === "boolean" || Number.isFinite(entry)) {
      selected[field] = entry;
    } else if (keepMissing) {
      selected[field] = null;
    }
  }
  return selected;
}

function parseOptions(args) {
  const fields = new Map();
  const flags = new Set(["--candidate-id", "--slot", "--out", "--skill", "--scenario"]);
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flags.has(flag) || fields.has(flag) || !value || value.startsWith("--")) {
      fail("invalid_arguments", "Expected a value for each flag.");
    }
    fields.set(flag, value);
  }
  const candidateId = fields.get("--candidate-id");
  const slot = fields.get("--slot");
  const out = fields.get("--out");
  const skill = fields.get("--skill"), scenario = fields.get("--scenario");
  if (!candidateId || !CANDIDATE.test(candidateId)) fail("invalid_candidate", "Use an immutable c-* candidate ID.");
  if (!QUALIFICATION_SLOTS.includes(slot)) fail("invalid_slot", "Use a slot from QUALIFICATION_SLOTS.");
  if (!out || !["追踪五连","兽王崩拳"].includes(skill) || !["death","shift-e","e-shift"].includes(scenario))
    fail("invalid_arguments", "Supply a skill, scenario and fresh output path.");
  return { candidateId, slot, out, skill, scenario };
}

function isInside(root, file) {
  const relative = path.relative(root, file);
  return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function outputPaths(requested) {
  const root = fs.realpathSync(path.dirname(path.resolve(requested)));
  const resolved = path.resolve(requested);
  const parent = fs.realpathSync(path.dirname(resolved));
  const out = path.join(parent, path.basename(resolved));
  const trace = path.join(parent, path.parse(out).name + ".telemetry.jsonl");
  if (!isInside(root, out) || !isInside(root, trace) || out.toLowerCase() === trace.toLowerCase()
      || /[:. ]$/u.test(path.basename(out)) || path.basename(out).includes(":")) {
    fail("invalid_output", "Choose a fresh run.json path inside the harness directory.");
  }
  for (const file of [out, trace]) {
    if (fs.lstatSync(file, { throwIfNoEntry: false })) fail("output_exists", "Choose a fresh report and telemetry filename.");
  }
  return { out, trace };
}

function plannedInputs({ skill, scenario }) {
  // These are the actual default bindings in the isolated qualification saves.
  const trigger = skill === "追踪五连" ? "f" : "space";
  const key = scenario === "death" ? "qseq:" + trigger + "@180"
    : scenario === "shift-e" ? "qseq:shift+" + trigger + "@350;e@1600"
    : "qseq:e+" + trigger + "@350;shift@1600";
  const durationMs = scenario === "death" ? 180 : 1950;
  if (!(qualification.isGesture(key) || qualification.isSequence(key, durationMs)))
    fail("unsupported_qualification_token", "Invalid qualification timeline.");
  return [{key,durationMs,skill,scenario}];
}

function checkoutIdentity() {
  const git = (...args) => execFileSync("git", ["--no-optional-locks", ...args], {
    cwd: REPO, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
  });
  const sourceSha = git("rev-parse", "HEAD").toString("ascii").trim();
  const excludeSaves = ":(exclude,glob,icase)**/*.sol";
  const trackedDiff = git("diff", "--binary", "--no-ext-diff", "--no-textconv", "HEAD", "--", ".", excludeSaves);
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z", "--",
    "launcher", "scripts", "tools", "flashswf", "data", excludeSaves).toString("utf8").split("\0").filter(Boolean);
  const additions = untracked.map((relative) => {
    const file = path.join(REPO, relative);
    const stat = fs.lstatSync(file);
    const digest = stat.isSymbolicLink() ? sha256(fs.readlinkSync(file)) : sha256(fs.readFileSync(file));
    return [relative, digest];
  });
  const sourceDiff = trackedDiff.length || additions.length
    ? sha256(Buffer.concat([trackedDiff, Buffer.from("\0" + JSON.stringify(additions))]))
    : null;
  return { source_sha: sourceSha, source_diff_sha256: sourceDiff };
}

function swfManifest(root) {
  return Object.fromEntries(SWFS.map((relative) => {
    const file = path.join(root, relative);
    try {
      const resolved = fs.realpathSync(file);
      if (!isInside(root, resolved) || !fs.statSync(resolved).isFile()) return [relative, null];
      return [relative, sha256(fs.readFileSync(resolved))];
    } catch {
      return [relative, null];
    }
  }));
}

function newReport(options) {
  return {
    schema: "cfn422.local-validation-run.v1",
    run_id: crypto.randomUUID(),
    started_at_utc: new Date().toISOString(),
    case_id: "CFN422-T20",
    case_scope: "Option C trusted combat input and telemetry",
    evidence_kind: "candidate_agent_runtime",
    source_sha: null,
    source_diff_sha256: null,
    candidate_id: options.candidateId,
    build_identity: null,
    payload_closure: null,
    flash_version: null,
    host_exe_sha256: null,
    swf_manifest: null,
    slot: options.slot,
    save_attempt: null,
    scene: { map: null, collision_resource: null, actors: [], equipment: null, skill_level: null, bindings: null },
    input_source: "trusted_runtime",
    skill: options.skill, scenario: options.scenario,
    result: "NOT_RUN",
    raw_trace: null,
    video_or_capture: { reason: "The observation grant disallows persistence and export. Only public metadata is retained." },
    limitation: "Foreground candidate qualification. The recorded settlement is scoped to the authored attack and slot attempt.",
    tier1: { status: "NOT_RUN", gestures: [] },
    tier2: { status: "NOT_RUN", pipe_snapshot_verified: false, as2_sample_observed: false },
    shutdown: { status: "NOT_STARTED" },
  };
}

function readSnapshot(reply) {
  if (reply?.schema !== TELEMETRY_SCHEMA || reply.enabled !== true
      || !Array.isArray(reply.events) || !Number.isSafeInteger(reply.latestSeq) || reply.latestSeq < 0
      || !Number.isSafeInteger(reply.receivedCount) || reply.receivedCount < 0
      || !Number.isSafeInteger(reply.rejectedCount) || reply.rejectedCount < 0
      || !Number.isSafeInteger(reply.evictedCount) || reply.evictedCount < 0) {
    fail("invalid_telemetry_snapshot", "Expected a qualified telemetry snapshot with split retention and ingress counters.");
  }
  return {
    schema: reply.schema, enabled: reply.enabled, latestSeq: reply.latestSeq,
    receivedCount: reply.receivedCount, droppedCount: reply.droppedCount, rejectedCount: reply.rejectedCount, evictedCount: reply.evictedCount, oldestSeq: reply.oldestSeq,
    hostInput: reply.hostInput ? {
      ...selectFields(reply.hostInput, ["keyboardEpoch", "lastLatchedFrameSeq", "i1Bound",
        "foregroundEligible", "businessEligible", "gameKeyboardAdmitted"]),
      cancelPending: reply.hostInput.cancelTicket != null,
      textLeaseActive: reply.hostInput.currentTextLease != null,
    } : null,
    events: reply.events.map((event) => selectFields(event, EVENT_FIELDS)),
  };
}

function combatSample(event) {
  return COMBAT_KINDS.has(event.kind) && typeof event.actor === "string" && event.actor.length > 0
    && exactCounter(event.systemFrame) !== null && exactCounter(event.gameFrame) !== null
    && exactCounter(event.inputFrameSeq) > 0 && exactCounter(event.keyboardEpoch) > 0;
}

function admitted(host) {
  return host?.i1Bound === true && host.foregroundEligible === true
    && host.businessEligible === true && host.gameKeyboardAdmitted === true
    && host.cancelPending === false && host.textLeaseActive === false
    && exactCounter(host.keyboardEpoch) > 0 && exactCounter(host.lastLatchedFrameSeq) > 0;
}

function telemetryReader(session, report, trace) {
  let cursor = 0;
  let lastSnapshot;
  let active = null;
  let lastCombat = null;
  let gaps = 0;
  const actors = new Set();
  return {
    async read(label, initialize = false) {
      const afterSeq = cursor;
      const limit = initialize ? 16 : 64;
      const snapshot = readSnapshot(await session.readCombatTelemetry({ afterSeq, limit }));
      if (snapshot.events.length > limit || snapshot.latestSeq < cursor) {
        fail("telemetry_cursor_regressed", "The telemetry cursor or page size broke the read contract.");
      }
      let next = cursor;
      for (const event of snapshot.events) {
        if (!Number.isSafeInteger(event.seq) || event.seq <= next || event.seq > snapshot.latestSeq) {
          fail("telemetry_sequence_invalid", "The telemetry page was not strictly ordered.");
        }
        if (!initialize && event.seq !== next + 1) gaps++;
        next = event.seq;
        if (!combatSample(event) || event.kind !== "actorReady" || String(event.controlled) !== "true") continue;
        actors.add(event.actor);
        report.tier2.as2_sample_observed = true;
        if (initialize) continue;
        const liveProgress = lastCombat !== null
          && exactCounter(event.gameFrame) > exactCounter(lastCombat.gameFrame)
          && exactCounter(event.inputFrameSeq) > exactCounter(lastCombat.inputFrameSeq)
          && exactCounter(event.keyboardEpoch) === exactCounter(lastCombat.keyboardEpoch);
        lastCombat = event;
        if (liveProgress && event.seq === snapshot.latestSeq && admitted(snapshot.hostInput)
            && exactCounter(event.keyboardEpoch) === exactCounter(snapshot.hostInput.keyboardEpoch)) {
          active = { event, host: snapshot.hostInput, observedAt: performance.now() };
        } else if (event.seq === snapshot.latestSeq && (!admitted(snapshot.hostInput)
            || exactCounter(event.keyboardEpoch) !== exactCounter(snapshot.hostInput.keyboardEpoch))) {
          active = null;
        }
      }
      if (!initialize && next < snapshot.latestSeq && snapshot.events.length === 0) {
        fail("telemetry_page_missing", "The Host advertised a sequence without returning a page.");
      }
      if (active && (!admitted(snapshot.hostInput)
          || exactCounter(snapshot.hostInput.keyboardEpoch) !== exactCounter(active.event.keyboardEpoch))) active = null;
      lastSnapshot = snapshot;
      trace.push({ label, observed_at_utc: new Date().toISOString(), afterSeq, limit, ...snapshot });
      cursor = initialize ? snapshot.latestSeq : next;
      report.scene.actors = [...actors];
      return snapshot.events;
    },
    get active() {
      if (!active || performance.now() - active.observedAt > FRESH_COMBAT_MS
          || cursor !== lastSnapshot?.latestSeq) return null;
      return active;
    },
    get cursor() { return cursor; },
    get latestSeq() { return lastSnapshot.latestSeq; },
    get gaps() { return gaps; },
    get droppedCount() { return lastSnapshot.droppedCount; },
    get rejectedCount() { return lastSnapshot.rejectedCount; },
  };
}

async function waitForBattle(reader, timeout, stopping) {
  const until = performance.now() + timeout;
  do {
    if (stopping()) fail("interrupted", "Termination requested.");
    await reader.read("pre_input_battle_gate");
    if (reader.active) return reader.active;
    await wait(READ_INTERVAL_MS);
  } while (performance.now() < until);
  fail("active_battle_unobserved", "Waiting for advancing combat frames and Host keyboard admission timed out.");
}

function inputReceipt(response) {
  const receipt = response?.receipt;
  return {
    terminal: receipt?.terminal === true,
    outcome: safeCode(receipt?.outcome),
    reason: safeCode(receipt?.reasonCode),
    auditSequence: exactCounter(receipt?.auditSequence),
    leaseState: safeCode(receipt?.leaseState),
    focusVerified: receipt?.focusVerified === true,
    reconciled: response?.reconciled === true,
  };
}

async function exerciseInput(session, reader, gesture, report, stopping) {
  const active = await waitForBattle(reader, FIRST_BATTLE_TIMEOUT_MS, stopping);
  if (stopping()) fail("interrupted", "Termination requested.");
  const cursor = reader.cursor;
  const baselineFrame = exactCounter(active.host.lastLatchedFrameSeq);
  const epoch = exactCounter(active.event.keyboardEpoch);
  const finding = {
    ...gesture, status: "NOT_RUN", beforeSeq: cursor,
    battleGate: { eventSeq: active.event.seq, systemFrame: active.event.systemFrame,
      gameFrame: active.event.gameFrame, inputFrameSeq: active.event.inputFrameSeq, keyboardEpoch: epoch,
      hostLastLatchedFrameSeq: baselineFrame },
    receipt: null, observedEvents: [], temporallyMatchedSeqs: [],
  };
  report.tier1.gestures.push(finding);
  const gapsBefore = reader.gaps;
  const rejectedBefore = reader.rejectedCount;
  let dispatchFailure;
  try {
    const response = await session.pressKey({ targetKind: "launcher", key: gesture.key,
      durationMs: gesture.durationMs, reason: "CFN-422 authored action qualification" });
    finding.receipt = inputReceipt(response);
    finding.attempt = response?.capture?.observation?.attemptId ?? null;
    if (finding.attempt !== report.save_attempt) fail("attempt_changed", "The guarded action was bound to a different attempt.");
  } catch (error) {
    dispatchFailure = error;
    finding.error = safeCode(error.code) || "dispatch_error";
  }

  try {
    const until = performance.now() + POST_INPUT_MS;
    do {
      const events = await reader.read(gesture.key);
      finding.observedEvents.push(...events.map((event) => selectFields(event, EVENT_FIELDS, true)));
      for (const event of events) {
        if (combatSample(event) && exactCounter(event.keyboardEpoch) === epoch
            && exactCounter(event.inputFrameSeq) > baselineFrame) {
          finding.temporallyMatchedSeqs.push(event.seq);

        }
      }
      if (stopping() || performance.now() >= until) break;
      await wait(READ_INTERVAL_MS);
    } while (true);
  } catch (error) {
    finding.telemetryError = safeCode(error.code) || "telemetry_read_error";
    if (!dispatchFailure) throw error;
  } finally {
    finding.throughSeq = reader.cursor;
    finding.latestSeqAtEnd = reader.latestSeq;
    finding.sequenceGaps = reader.gaps - gapsBefore;
    finding.rejectedIngress = reader.rejectedCount - rejectedBefore;
  }

  const receipt = finding.receipt;
  const dispatched = !dispatchFailure && receipt?.terminal && receipt.outcome === "input_dispatched"
    && receipt.focusVerified && receipt.leaseState === "consumed";
  finding.business = checkJourney(finding.observedEvents, {seq:cursor, epoch, inputFrame:baselineFrame,
    actor:active.event.actor, actorUID:active.event.actorUID, gameFrame:exactCounter(active.event.gameFrame)}, gesture);
  const complete = finding.sequenceGaps === 0 && finding.rejectedIngress === 0 && finding.throughSeq === finding.latestSeqAtEnd;
  finding.status = dispatched ? (complete ? finding.business.status : "INCONCLUSIVE") : "FAIL";
  finding.tier1Dispatched = Boolean(dispatched);
  if (!dispatched) fail("guarded_dispatch_unverified", "A guarded gesture lacks a verified dispatch receipt.");
}

function updateIdentity(report, identity) {
  if (!identity || identity.runtimeMode !== "isolated_candidate"
      || !SHA256.test(identity.coreSha256 || "") || !SHA256.test(identity.buildIdentity || "")
      || !SHA256.test(identity.payloadClosure || "")) {
    fail("candidate_identity_unverified", "The isolated candidate identity is incomplete.");
  }
  report.build_identity = identity.buildIdentity.toLowerCase();
  report.payload_closure = identity.payloadClosure.toLowerCase();
  report.host_exe_sha256 = identity.coreSha256.toLowerCase();
}

async function runQualification(options, report, trace, stopping, createSession = regression.createSession) {
  let session;
  let reader;
  let projectRoot;
  try {
    const inputs = plannedInputs(options);
    Object.assign(report, checkoutIdentity());
    projectRoot = fs.realpathSync(REPO);
    report.swf_manifest = swfManifest(projectRoot);
    if (stopping()) fail("interrupted", "Termination requested.");
    session = await createSession({ candidateId: options.candidateId, slot: options.slot });
    updateIdentity(report, session.preparation?.candidateIdentity);
    reader = telemetryReader(session, report, trace);
    await reader.read("tier2_handshake", true);
    report.tier2.pipe_snapshot_verified = true;

    const capture = await session.capture("launcher");
    const attempt = capture?.observation?.attemptId;
    if (typeof attempt !== "string" || !/^[A-Za-z0-9_-]{22,128}$/u.test(attempt)) {
      fail("missing_qualification_attempt", "The Launcher observation lacks a bound save attempt.");
    }
    report.save_attempt = attempt;
    report.save_attempt_generation = capture.observation.attemptGeneration ?? null;
    report.video_or_capture.launcher_frame_sha256 = SHA256.test(capture.frame?.contentHash || "")
      ? capture.frame.contentHash : null;
    process.stderr.write("Waiting for a fresh controlled actor and admitted keyboard in the isolated session.\n");
    for (const gesture of inputs) await exerciseInput(session, reader, gesture, report, stopping);
    if (stopping()) fail("interrupted", "Termination requested.");
    report.tier1.status = "PASS";
    report.result = report.tier1.gestures.every((finding) => finding.status === "PASS") ? "PASS" : "INCONCLUSIVE";
  } catch (error) {
    const code = safeCode(error.code) || "qualification_error";
    report.error = code;
    const blocked = !session || ["active_battle_unobserved", "interrupted", "missing_qualification_attempt",
      "unsupported_for_surface", "capability_denied", "unsupported_qualification_token"].includes(code);
    report.result = blocked ? "BLOCKED" : "FAIL";
    report.tier1.status = report.tier1.gestures.some((finding) => finding.status === "FAIL")
      ? "FAIL" : (blocked ? "BLOCKED" : "INCONCLUSIVE");
  } finally {
    if (session) {
      try {
        const done = await session.finish();
        const completion = done?.completion;
        if (completion?.runtimeMode !== "isolated_candidate" || completion.terminalReceipt?.terminal !== true
            || completion.terminalReceipt.reasonCode !== "shutdown_requested"
            || !(exactCounter(completion.guardianProcessId) > 0)
            || completion.buildIdentity?.toLowerCase() !== report.build_identity
            || completion.payloadClosure?.toLowerCase() !== report.payload_closure
            || completion.coreSha256?.toLowerCase() !== report.host_exe_sha256) {
          fail("shutdown_receipt_unverified", "The normal-exit receipt did not match the candidate identity.");
        }
        report.shutdown = { status: "PASS", processId: completion.guardianProcessId, reason: "shutdown_requested" };
      } catch (error) {
        report.shutdown = { status: "FAIL", error: safeCode(error.code) || "finish_error" };
        report.result = "FAIL";
      }
    }
    if (session) {
      const after = swfManifest(projectRoot);
      report.swf_changes = SWFS.filter((file) => after[file] !== report.swf_manifest[file]);
      report.swf_missing = SWFS.filter((file) => report.swf_manifest[file] === null);
      if (report.result === "PASS" && (report.swf_changes.length || report.swf_missing.length)) {
        report.result = "INCONCLUSIVE";
      }
    }
    report.tier2.status = report.tier2.as2_sample_observed && report.tier2.pipe_snapshot_verified
      ? "PASS" : (report.tier2.pipe_snapshot_verified ? "INCONCLUSIVE" : "BLOCKED");
    if (reader && report.tier2.pipe_snapshot_verified) {
      report.tier2.latest_seq = reader.latestSeq;
      report.tier2.sequence_gaps = reader.gaps;
      report.tier2.host_dropped_count = reader.droppedCount;
    }
  }
}

const USAGE = "Usage: node tools/cf7-agent/follow-motion-e2e.js --candidate-id <c-...> --slot cf7_agent_review1110 --out <run.json> --skill <追踪五连|兽王崩拳> --scenario <death|shift-e|e-shift>";

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    process.stdout.write(USAGE + "\n");
    return;
  }
  const options = parseOptions(args);
  const paths = outputPaths(options.out);
  const report = newReport(options);
  const trace = [];
  let cancelled = false;
  const stop = () => { cancelled = true; };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    await runQualification(options, report, trace, () => cancelled);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    const bytes = trace.length ? trace.map((entry) => JSON.stringify(entry)).join("\n") + "\n" : "";
    fs.writeFileSync(paths.trace, bytes, { encoding: "utf8", flag: "wx" });
    report.raw_trace = { path: paths.trace, sha256: sha256(Buffer.from(bytes)), snapshots: trace.length };
    report.finished_at_utc = new Date().toISOString();
    fs.writeFileSync(paths.out, JSON.stringify(report, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  }
  process.stdout.write(report.result + " " + paths.out + "\n");
  if (report.result !== "PASS") process.exitCode = 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write((safeCode(error.code) || "harness_error") + "\n" + USAGE + "\n");
    process.exitCode = 1;
  });
}

module.exports = { parseOptions, plannedInputs, newReport, telemetryReader, runQualification };
