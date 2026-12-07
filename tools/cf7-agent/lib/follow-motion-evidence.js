"use strict";

const integer = (value) => {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
};
const number = value => (typeof value === "number" || (typeof value === "string" && value.trim() !== ""))
  && Number.isFinite(Number(value)) ? Number(value) : NaN;
const bit = value => value === true || value === "true" ? true
  : value === false || value === "false" ? false : null;
// AVM1 Dictionary.getStaticUID allocates decreasing negative numbers.
const id = value => {
  if (typeof value === "string" && /^-?\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value !== 0 ? value : null;
};
const same = (left, right) => id(left) !== null && id(left) === id(right);
const keys = {
  death: [[false, false], [false, false]],
  "shift-e": [[false, true], [true, false]],
  "e-shift": [[true, false], [false, true]],
};

function checkJourney(events, gate, plan) {
  const fail = reason => ({ status: "INCONCLUSIVE", reason });
  if (!keys[plan.scenario] || !["追踪五连", "兽王崩拳"].includes(plan.skill)
      || !gate.actor || !id(gate.actorUID) || !(integer(gate.epoch) > 0) || !(integer(gate.inputFrame) > 0)
      || integer(gate.gameFrame) === null || integer(gate.seq) === null) return fail("invalid_gate");
  const owned = events.filter(e => bit(e.controlled) === true && e.actor === gate.actor
    && same(e.actorUID, gate.actorUID) && e.skill === plan.skill
    && same(e.owner, e.actionUID) && same(e.keyboardEpoch, gate.epoch)
    && integer(e.seq) > gate.seq && integer(e.inputFrameSeq) > gate.inputFrame
    && integer(e.gameFrame) > gate.gameFrame);
  const starts = owned.filter(e => e.kind === "selectFollowPhase" && e.phase === "p1"
    && integer(e.inputFrameSeq) <= gate.inputFrame + 30);
  if (starts.length !== 1) return fail("unique_fresh_player_action_required");
  const first = starts[0];
  if (same(first.actionUID, gate.actionUID)) return fail("preexisting_action");
  const rows = owned.filter(e => same(e.actionUID, first.actionUID) && e.seq >= first.seq);
  const phases = rows.filter(e => e.kind === "selectFollowPhase");
  if (phases.length !== 2 || phases[1].phase !== "p2"
      || !(integer(phases[1].gameFrame) > integer(first.gameFrame))
      || !(integer(phases[1].inputFrameSeq) > integer(first.inputFrameSeq))) return fail("two_ordered_phases_required");
  const expected = keys[plan.scenario];
  for (let i = 0; i < 2; i++) {
    const e = phases[i], [interact, shift] = expected[i];
    if (bit(e.eDown) !== interact || bit(e.shiftDown) !== shift
        || bit(e.tracking) !== !shift) return fail("phase_input_or_tracking");
    if (e.result !== "LOCKED" || !id(e.targetUID) || !e.target || e.localTarget !== e.target
        || !(number(e.targetHp) > 0) || e.note !== (interact ? "血量/倒序" : "距离/顺序"))
      return fail("phase_target_or_order");
    const ranked = interact ? e.highestUID : (i === 0 ? e.nearestUID : e.priorUID);
    if (!same(e.targetUID, ranked)) return fail("wrong_phase_target");
  }
  if (rows.some(e => e.kind === "actionEnd" && e.result === "INTERRUPTED")) return fail("interrupted");
  const ends = rows.filter(e => e.kind === "actionEnd" && e.result === "COMPLETED" && e.seq > phases[1].seq);
  if (ends.length !== 1) return fail("missing_completion");
  const end = ends[0], seen = rows.filter(e => e.seq <= end.seq);
  const moving = seen.filter(e => ["followAxes", "followSlash"].includes(e.kind) && e.result === "MOVED"
    && [e.startX,e.startZ,e.endX,e.endZ].map(number).every(Number.isFinite)
    && (number(e.startX) !== number(e.endX) || number(e.startZ) !== number(e.endZ)));
  const hits = seen.filter(e => e.kind === "settlement" && e.result === "HIT" && number(e.hitCount) > 0
    && number(e.beforeHp) > number(e.targetHp) && number(e.damage) > 0);
  const movedTo = (phase, uid) => moving.some(e => e.phase === phase && same(e.targetUID, uid));
  const hitOn = (phase, uid) => hits.some(e => e.phase === phase && same(e.targetUID, uid));
  let recovery;
  if (plan.scenario === "death") {
    const killed = hits.find(e => same(e.targetUID, first.targetUID) && number(e.targetHp) <= 0);
    const expired = killed && seen.find(e => e.seq >= killed.seq && e.seq < phases[1].seq
      && e.kind === "advanceFollowCandidate" && ["TARGET_DEAD", "TARGET_GONE"].includes(e.result)
      && same(e.targetUID, first.targetUID));
    recovery = expired && seen.find(e => e.seq > expired.seq && e.seq < phases[1].seq
      && e.kind === "advanceFollowCandidate" && e.result === "RECOVERED" && id(e.targetUID)
      && !same(e.targetUID, first.targetUID) && number(e.targetHp) > 0 && number(e.candScanned) > 0);
    if (!recovery || !same(recovery.targetUID, phases[1].targetUID)
        || !moving.some(e => e.seq > recovery.seq && same(e.targetUID, recovery.targetUID))
        || !hits.some(e => e.seq > recovery.seq && same(e.targetUID, recovery.targetUID)))
      return fail("death_recovery_movement_and_damage_required");
  } else {
    const trackingIndex = expected[0][1] ? 1 : 0, tracking = phases[trackingIndex];
    if (moving.some(e => e.phase === phases[1-trackingIndex].phase)
        || !movedTo(tracking.phase, tracking.targetUID) || !hitOn(tracking.phase, tracking.targetUID))
      return fail("phase_movement_and_damage_required");
    if (plan.scenario === "shift-e" && same(first.targetUID, phases[1].targetUID))
      return fail("distinct_high_hp_reselection_required");
  }
  return { status:"PASS", actor:gate.actor, actorUID:id(gate.actorUID), actionUID:id(first.actionUID),
    phaseSeqs:phases.map(e => e.seq), targets:phases.map(e => id(e.targetUID)), recoverySeq:recovery?.seq,
    movementSeqs:moving.map(e => e.seq), damageSeqs:hits.map(e => e.seq), completionSeq:end.seq };
}

// Native AVM1 stores seq as text. The Host converts it to an integer at its public boundary.
function checkAssetLog(text) {
  const cases = new Set();
  let current;
  for (const line of text.split(/\r?\n/u)) {
    const match = /^FOLLOW_ASSET_(START|EVENT|END) (.+)$/u.exec(line);
    if (!match) continue;
    const row = JSON.parse(match[2]);
    if (match[1] === "START") {
      if (current) throw new Error("Unfinished asset journey");
      current = { start: row, events: [] };
    } else if (!current) {
      throw new Error("Unbound asset event");
    } else if (match[1] === "EVENT") {
      if (integer(row.seq) !== current.events.length + 1) throw new Error("Missing asset event");
      current.events.push({ ...row, seq: integer(row.seq) });
    } else {
      const start = current.start;
      const key = start.skill + "/" + start.scenario;
      const gate = { actor: start.actor, actorUID: start.actorUID, epoch: start.epoch,
        inputFrame: start.frame, gameFrame: start.frame, seq: 0 };
      const finding = checkJourney(current.events, gate, start);
      if (cases.has(key) || row.skill !== start.skill || row.scenario !== start.scenario
          || row.ok !== true || finding.status !== "PASS") {
        throw new Error(key + ": " + (finding.reason || "invalid native case"));
      }
      cases.add(key);
      current = undefined;
    }
  }
  if (current || cases.size !== 6) throw new Error("Expected all six completed native asset journeys");
  return [...cases];
}

if (require.main === module) {
  const trace = require("node:fs").readFileSync(process.argv[2], "utf8");
  for (const name of checkAssetLog(trace)) process.stdout.write(name + " PASS\n");
}

module.exports = { checkJourney, checkAssetLog };
