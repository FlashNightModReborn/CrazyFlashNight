"use strict";

const assert = require("node:assert/strict");
const { decode, windows, screen, screenSteady, defaultGrid, validateActor, summarize } = require("./report-humanoid-ai");

const live = 1,
  hard = 2,
  lock = 4,
  alert = 8,
  reach = 16,
  retreat = 32,
  disabled = 64;
const shot = 128,
  attack = 256,
  hit = 512,
  gap = 1024,
  drag = 2048;
const enemy = (n) => [Array(n).fill(live | shot)];
const range = live | reach;
const team = [
  [range | retreat, range | retreat, range | lock, range | lock, 0, 0, 0, 0],
  [live | hard, live | hard, live | hard, live | attack, live | drag, live | hit, live | gap, 0],
];
const result = windows(team, enemy(8));
assert.equal(result.longest, 2, "retreat does not remove a physically available actor");
assert.equal(result.longestInRange, 2);
assert.equal(result.combat, 6);
assert.equal(result.pressure, 6);
assert.equal(result.movementDelay, 1);
assert.equal(result.gaps, 1);
assert.equal(result.firstAct, 3);
assert.equal(result.hitFrames, 1);
assert.equal(result.firstRange, 0);
assert.equal(result.firstActiveAct, 3);
assert.equal(result.firstRangeAct, null, "teammate's reach cannot validate another actor's attack");
assert.equal(result.firstPressureHit, 5);
assert.equal(result.acts, 1, "an old hit is not a new attack or a shot");
assert.equal(result.ready, 5);
assert.equal(result.locked, 1);
assert.equal(result.activeActs, 1);
assert.equal(result.silent, 4);
assert.equal(windows([[live | hard, live | disabled, live | lock]], enemy(3)).longest, null);
assert.equal(windows([[live | hard]], enemy(1)).hard, 1);
assert.equal(windows([[live | alert]], [[live]]).longest, 1);
assert.equal(windows([[live | alert | shot | attack]], [[live]]).acts, 1);
assert.equal(windows([[live]], [[live]]).longest, null);
assert.throws(() => windows([[live]], enemy(2)));
assert.throws(() => decode({ tape: "00" }));
assert.deepEqual(decode({ tape: "001801101" }), [live, live | drag, live | attack]);
const pause = [live | shot, ...Array(11).fill(live)];
const after = [
  Array(10)
    .fill(live)
    .concat([live | shot, live]),
];
assert.deepEqual(windows(after, [pause]).recovery, [2]);
assert.equal(windows([Array(12).fill(live)], [pause]).censored, 1);
const base = [720000, 40000, 12000, 35000, 650000];
const item = {
  run: "abc",
  source: "ally",
  omitted: 0,
  scans: [
    [2, 3, 150, 900000, 0, 910, 5400, 21000, 0, 30000, 30000, 465000, 1, 50000],
    [6, 5, 200, 875000, 10000, 960, 6000, 23000, 100000, 140000, 105000, 465000, 1, 50000],
  ],
};
const stats = screen(
  [item],
  [
    base,
    [800000, 40000, 12000, 35000, 650000],
    [880000, 40000, 12000, 35000, 650000],
    [890000, 40000, 12000, 35000, 650000],
  ]
);
assert.equal(stats.observed, 2);
assert.equal(stats.groups.length, 2);
assert.equal(stats.groups[1].first[0][1][0].offset, 6);
assert.throws(() => screen([item], [[720000, 80000, 12000, 35000, 650000]]));
assert.equal(defaultGrid().length, 162);
const state = { cooldownsClear: true, definitionSignature: "a" };
const fixture = {
  arm: "full",
  merc: false,
  actor: "A",
  driver: "auto",
  ticks: 1,
  seed: 1894 + 31,
  warnings: 2,
  events: 8,
  light: 2,
  responded: 2,
  held: 1,
  kept: 0,
  continueChecks: 0,
  warningCrossings: 0,
  avoidedCrossings: 0,
  omittedScans: 0,
  scans: item.scans,
};
for (const k of "stagger health source damage control partial unknown other pinned stale defense special critical hook chain attribute poison".split(
  " "
))
  fixture[k] = 0;
const check = (delta) => validateActor({ ...fixture, ...delta }, { aiPressureArm: "full" }, 60, state);
check({});
const volley = [8, 5, 200, 660000, 10000, 18000, 90000, 310000, 100000, 200000, 60000, 450000, 54000, 24000, 500000];
const guarded = { warnings: 3, steady: 1, steadyScans: [volley], omittedSteady: 0, held: 2 };
check(guarded);
for (const [index, value] of [[1, 11], [3, 559999], [4, 40001], [5, 20001], [6, 140001], [7, 650001],
  [10, 120000], [12, 58000], [13, 55000]]) {
  const modified = [...volley];
  modified[index] = value;
  assert.throws(() => check({ ...guarded, steadyScans: [modified] }));
}
const volleyResult = screenSteady([{ run: "r1", source: "rear", ...guarded }]);
assert.equal(volleyResult.sets, 96);
assert.equal(volleyResult.groups.length, 2);
assert.equal(volleyResult.observed, 1);
assert.equal(volleyResult.groups.reduce((n, g) => n + g.choices.length, 0), 96);
assert.equal(screenSteady([{ run: "v14", source: "old" }]).observed, 0);
const rifleWindow = { fires: 2, unobservedFire: 0, fireWindows: [[10, "长枪", "R", 900, 842, 4, 1, 2]] };
check(rifleWindow);
check({ reloadGaps: [[232, 86]], omittedReloadGaps: 0 });
assert.throws(() => check({ reloadGaps: [[232, 0]], omittedReloadGaps: 0 }));
assert.throws(() => check({ reloadGaps: [[232, 86], [216, 20]], omittedReloadGaps: 0 }));
assert.throws(() => check({ reloadGaps: [[232, 86]] }));
check({ enter: 1, rejoined: 1, firstRejoin: 108 });
check({ enter: 1, rejoined: 0, firstRejoin: 0 });
assert.throws(() => check({ enter: 1, rejoined: 2, firstRejoin: 60 }));
assert.throws(() => check({ enter: 1, rejoined: 1, firstRejoin: 0 }));
assert.throws(() => check({ enter: 1, rejoined: 1 }));
assert.throws(() => check({ ...rifleWindow, fires: 3 }));
assert.throws(() => check({ ...rifleWindow, fireWindows: [[10, "双枪", "P", 900, 842, 4, 1, 2]] }));
assert.throws(() => check({ preparations: [[10, "兴奋剂", "chase", 701, 52, 8]] }));
for (const change of [
  { seed: 123 },
  { light: 1 },
  { held: 3 },
  { responded: 0 },
  { omittedScans: 1 },
  { merc: true },
  { driver: "hold" },
])
  assert.throws(() => check(change));
console.log(
  "PASS: decision thresholds, receipt counters, movement-only delay, first differences and aligned team windows"
);

const { plan } = require("./plan-humanoid-ai");
const matrix = plan({ batch: "test-hai", profile: "matrix" });
assert.equal(matrix.cases.length, 32);
for (const entry of matrix.cases) {
  const units = [...entry.blueRoster, ...entry.redRoster];
  const feeder = units.filter((x) => x.type === "兵种26");
  assert.equal(feeder.length, 1);
  assert.equal(feeder[0].parameters.aiPressureInput, "hold");
  assert.equal(feeder[0].level, 30);
  for (const x of units.filter((x) => x.type !== "兵种26")) {
    assert.equal(x.level, 60);
    assert.deepEqual(Object.keys(x.parameters), ["aiPressureArm"]);
    assert(!x.hpPermille);
  }
}
for (const [profile, n] of [
  ["quick", 6],
  ["auto", 16],
  ["pulse", 16],
  ["safety", 24],
  ["holdout", 16],
])
  assert.equal(plan({ batch: "test-" + profile, profile }).cases.length, n);
for (const p of [{ profile: "unknown" }, { distance: 1050 }, { repeat: 0 }, { batch: "../" }])
  assert.throws(() => plan({ batch: "test-hi", ...p }));
console.log("PASS: reproducible in-project pressure manifests and separation of trial identities");

const checkPair = {
  batch: "demo",
  closure: "same",
  audits: [],
  teams: ["legacy", "budget", "full"].map((arm) => ({
    arm,
    run: arm + "-run",
    drivers: "auto",
    pair: "a",
    ready: 5,
  })),
  observed: [
    { ...item, arm: "budget" },
    { ...item, arm: "full" },
  ],
};
assert.equal(summarize([checkPair]).pairs[0].budget, "budget-run");
assert.equal(summarize([checkPair], "budget", "full").pairs[0].full, "full-run");
assert.throws(() => summarize([checkPair], "budget", "budget"));
assert.throws(() => summarize([checkPair], "legacy", "unknown"));
for (const testCase of plan({ batch: "test-default" }).cases) {
  for (const unit of [...testCase.redRoster, ...testCase.blueRoster]) {
    assert(["legacy", "budget"].includes(unit.parameters.aiPressureArm));
  }
}
console.log("PASS: live policy, precompiled experimental arms and dynamic report selection");

const mixed = plan({ batch: "mixed-fixture", profile: "mixed" });
assert.equal(mixed.cases.length, 12);
for (const entry of mixed.cases) {
  const feed = [...entry.blueRoster, ...entry.redRoster].filter((u) => u.type === "兵种26");
  assert.deepEqual(
    feed.map((u) => u.parameters.aiPressureInput),
    ["hold", "pulse"]
  );
}
check({ light: 2, warnings: 3, recentHazard: 1 });
assert.throws(() => check({ light: 2, warnings: 3, recentHazard: 2 }));

const { movement } = require("./report-humanoid-ai");
const events = [1, 17, 257, 513];
const request = { aiMotionStage: "evade", aiMotionPolicy: "press" };
const experiment = {
  arm: "legacy",
  driver: "auto",
  ticks: 2,
  motion: {
    policy: "press",
    stage: "evade",
    trials: 1,
    changes: 1,
    omitted: 0,
    rows: [
      [0, 4, 3, 2, 7 | 128 | 256 | 32, 60, 40, 380, 40, 150, 25, 990, 50, -1, 1, 1, 1, 1, 1],
      [3, 8, 0, 2, 1, 90, 52, 380, 40, 150, 25, 985, 44, 0, 0, 0, 0, 0, 0],
    ],
  },
};
const got = movement(experiment, request, events);
assert.equal(got.going, 1);
assert.equal(got.first.nextGap, 140);
assert.equal(got.first.nextRange, 1);
assert.equal(got.first.nextHit, 3);
assert.equal(got.first.nextAct, 2);
assert.equal(movement(experiment, request, [1, 1025, 257, 513]).first.nextAct, null);
assert.throws(() => movement({ ...experiment, motion: null }, request, events));
assert.throws(() => movement(experiment, { ...request, aiMotionPolicy: "watch" }, events));
for (const [index, value] of [
  [2, 1],
  [4, 7],
  [14, 0],
  [17, 2],
  [3, 0],
  [15, -1],
]) {
  const copy = structuredClone(experiment);
  copy.motion.rows[0][index] = value;
  assert.throws(() => movement(copy, request, events));
}
const controls = plan({ batch: "motion-check", profile: "motion" });
assert.equal(controls.cases.length, 44);
for (const entry of controls.cases) {
  const actors = [...entry.blueRoster, ...entry.redRoster];
  const test = actors.filter((u) => u.parameters.aiMotionPolicy);
  const feed = actors.filter((u) => !u.parameters.aiMotionPolicy);
  assert.equal(test.length, 1);
  assert.equal(test[0].parameters.aiPressureRole, "opponent");
  assert([5587, 5596].includes(test[0].parameters.用户ID));
  assert.equal(
    test[0].parameters.aiPressureArm,
    test[0].parameters.aiMotionStage === "evade" ? "legacy" : "budget"
  );
  assert.equal(feed[0].parameters.aiPressureInput, "hold");
  assert.equal(feed[0].level, 30);
}
console.log("PASS: direction policies, preserved permissions, input vs. displacement and future response");

const { prioritize, prioritizeSteady } = require("./report-humanoid-ai");
const series = ["a", "b", "c", "d"].map((x, i) => ({
  actor: "N",
  side: "red",
  truncated: i === 3,
  legacy: "r" + x,
  budget: "s" + x,
}));
const teams = series.flatMap((p, i) =>
  [p.legacy, p.budget].map((run) => ({ run, caseId: run, side: "red", durationMs: [90, 10, 1, 1][i] }))
);
const obs = series.map((p, i) => ({
  ...item,
  arm: "budget",
  run: p.budget,
  side: "red",
  omitted: i === 2 ? 1 : 0,
}));
const select = prioritize(series, teams, obs, "legacy", "budget", defaultGrid());
assert.equal(prioritizeSteady(series, teams, obs, "legacy", "budget").eligible, 0);
const steadyRows = obs.map((o, i) => ({ ...o, steadyScans: [volley], omittedSteady: i === 2 ? 1 : 0 }));
const steadySelection = prioritizeSteady(series, teams, steadyRows, "legacy", "budget");
assert.equal(steadySelection.eligible, 2);
assert.equal(steadySelection.selectedMs, 20);
assert.deepEqual(steadySelection.retest.map((o) => o.run), ["sb"]);
assert.throws(() => plan({ batch: "missing-evidence", profile: "steady-retest" }));
assert.equal(select.eligible, 2);
assert.equal(select.excluded, 2);
assert.deepEqual(
  select.retest.map((x) => x.run),
  ["sb"]
);
assert.equal(select.historicMs, 200);

// 前两对各用 6 ms，合并才能区分三组。第三对用 10 ms，两个扫描分别给出不同的首次分歧。
// 单看每毫秒覆盖量会依次选前两对。小样本应能直接找到第三对，额外的空记录也不应入选。
function costFixture(count) {
  const tests = Array.from({ length: count }, (_, k) => ({ side: "red", actor: "N", legacy: "c" + k, budget: "b" + k }));
  const clocks = tests.flatMap(({ legacy, budget }, k) =>
    [legacy, budget].map((run) => ({ side: "red", run, caseId: run, durationMs: k === 2 ? 5 : 3 }))
  );
  const single = [...item.scans[0]], total = [...item.scans[0]];
  total[1] = 6;
single[5] = 1500;
  single[6] = 2000;
  const second = [...single];
  second[0] = 6;
  const rows = tests.map((q, k) => ({
    ...item, side: q.side, run: q.budget, scans: [[single], [total], [total, second]][k] || []
  }));
  return prioritize(tests, clocks, rows, "legacy", "budget", [base,
    [720000, 40000, 1000, 35000, 650000],
    [720000, 40000, 12000, 3000, 650000],
  ]);
}
for (const n of [3, 16]) {
  const exact = costFixture(n);
  assert.equal(exact.groups, 3);
  assert.equal(exact.selectedMs, 10);
  assert.deepEqual(exact.retest.map((r) => r.run), ["b2"]);
}
assert.equal(costFixture(17).selectedMs, 12);
console.log("PASS: least-cost coverage for up to 16 complete pairs and bounded larger batches");
assert.equal(select.selectedMs, 20);
assert(!prioritize(series, teams, obs, "legacy", "budget", [base]).retest.length);
assert(
  !prioritize(
    series,
    teams,
    obs.map((o) => ({ ...o, side: "blue" })),
    "legacy",
    "budget",
    defaultGrid()
  ).eligible
);
console.log("PASS: lower-cost paired retests preserve observed divergence groups and skip truncated samples");

const lanePlan = plan({ batch: "lane-test", profile: "lane" });
assert.equal(lanePlan.cases.length, 40);
for (const test of lanePlan.cases) {
  const rig = [...test.redRoster, ...test.blueRoster].find((x) => x.parameters.aiMotionStage === "lane");
  assert.equal(rig.parameters.aiPressureArm, "budget");
}
const traceLane = {
  arm: "budget",
  driver: "auto",
  ticks: 2,
  motion: {
    policy: "arc",
    stage: "lane",
    trials: 2,
    changes: 1,
    omitted: 0,
    laneChecks: [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    lane: [
      [0, 1, 380, 36, 52, 20, 380],
      [1, 3, 380, 36, 52, 20, 432],
    ],
    rows: [
      [0, 4, 1, 2, 1 | 128 | 256, 60, 40, 750, 40, 150, 25, 990, 50, 1, 0, 1, 1, 1, 1],
      [3, 8, 1, 2, 1 | 128, 110, 60, 750, 40, 150, 25, 990, 50, 1, -1, 1, -1, 1, -1],
    ],
  },
};
const angleTrial = { aiMotionPolicy: "arc", aiMotionStage: "lane" };
const looked = movement(traceLane, angleTrial, events);
assert(looked.first.beforeWarning && looked.first.opening === 380 && looked.outward === 1 && looked.cut === 1);
for (const key of ["x", "at", "action", "early", "count"]) {
  const corrupt = structuredClone(traceLane);
  const { rows, lane } = corrupt.motion;
  if (key === "x") rows[0][15] = -1;
  if (key === "at") lane[0][0] = 1;
  if (key === "action") lane[1][1] = 0;
  if (key === "early") lane[1][6] = 100;
  if (key === "count") lane.pop();
  assert.throws(() => movement(corrupt, angleTrial, events));
}
console.log("PASS: attack range, pre-emptive angle, return and unchanged horizontal intent");

const { checkProofKind } = require("./report-humanoid-ai");
const hashSample = "sha256:" + "c".repeat(64);
const guardEvidence = {
  schema: "cf7.humanoid-unattended-evidence.v1",
  executionMode: "arena_unattended",
  evidenceKind: "no_wgc_gameplay",
  workerId: "guardian",
  entryConfirmed: true,
  transportPoisoned: false,
  wgcPresented: false,
  runtimeIdentity: { verified: true },
  independentSaveCheck: {
    unchanged: true,
    timestampOnly: true,
    wideClean: false,
    nonAgentFiles: 12,
    markerVersion: 1,
  },
  shutdown: { stoppedAtPortCheck: false, processCheckAfterExit: true, hostExited: true, flashExited: true },
  finalClosure: hashSample,
  resourceClosure: { closureHash: hashSample },
  unattendedSha256: hashSample,
  beforeSha256: hashSample,
  afterSha256: hashSample,
};
checkProofKind(guardEvidence);
for (const delta of [
  { executionMode: "arena_worker" },
  { schema: "arena-worker.shard-receipt.v1" },
  { transportPoisoned: true },
  { independentSaveCheck: { unchanged: true } },
  { independentSaveCheck: { ...guardEvidence.independentSaveCheck, markerVersion: 2 } },
  { shutdown: { ...guardEvidence.shutdown, hostExited: false } },
  { shutdown: { ...guardEvidence.shutdown, processCheckAfterExit: false } },
  { entryConfirmed: false },
  { unattendedSha256: null },
  { finalClosure: "bad" },
  { wgcPresented: true },
]) {
  assert.throws(() => checkProofKind({ ...guardEvidence, ...delta }));
}
assert.throws(
  () =>
    summarize([
      { ...checkPair, batch: "d1", executionMode: "arena_worker" },
      { ...checkPair, batch: "d2", executionMode: "arena_unattended" },
    ]),
  /separate execution/
);
console.log("PASS: independent unattended evidence is explicit and never pooled with worker receipts");

const { healthWindow } = require("./report-humanoid-ai");
const hpClock = [1, 1, 1, 1, 513, 1, 1];
const life = {
  hpFrames: 6,
  hpTrail: [
    [0, 180],
    [1, 170],
    [2, 173],
    [3, 170],
    [4, 148],
  ],
};
assert.deepEqual(healthWindow(life, hpClock), { frames: 6, firstLoss: 1, loss: 35, lossBeforeHit: 13 });
assert.equal(healthWindow({}, hpClock), undefined);
assert.equal(healthWindow({ hpFrames: 0, hpTrail: [] }, hpClock).lossBeforeHit, null);
assert.equal(healthWindow({ hpFrames: 2, hpTrail: [[0, 90]] }, hpClock).lossBeforeHit, null);
assert.equal(healthWindow(life, Array(8).fill(1)).lossBeforeHit, null);
assert.equal(healthWindow({ hpFrames: 4, hpTrail: [[0, 90]] }, hpClock).lossBeforeHit, 0);
for (const bad of [
  {
    hpTrail: [
      [0, 10],
      [0, 0],
    ],
  },
  { hpTrail: [[1, 10]] },
  {
    hpTrail: [
      [0, 10],
      [4, 10],
    ],
  },
  {
    hpTrail: [
      [0, 10],
      [6, 0],
    ],
  },
  { hpFrames: undefined },
  { hpFrames: 8 },
  { hpFrames: 0 },
]) {
  assert.throws(() => healthWindow({ ...life, ...bad }, hpClock));
}
assert.throws(() => healthWindow(life, [1, 1025, 1, 1, 1, 1]));
const followPlan = plan({ batch: "follow-test", profile: "track" });
assert.equal(followPlan.cases.length, 40);
for (const test of followPlan.cases) {
  assert.equal(
    [...test.redRoster, ...test.blueRoster].filter((u) => u.parameters.aiPressureInput === "track").length,
    1
  );
}
console.log("PASS: first health loss, no credit for simultaneous or missing frames, tracking input plan");

const openingPlan = plan({ batch: "opener-test", profile: "opener" });
assert.equal(openingPlan.cases.length, 32);
for (const group of openingPlan.cases) {
  const people = [...group.redRoster, ...group.blueRoster].map((t) => t.parameters);
  assert.equal(
    people.filter((p) => p.aiMotionStage === "lane" && ["watch", "live"].includes(p.aiMotionPolicy)).length,
    1
  );
  assert.equal(people.filter((p) => ["hold", "track"].includes(p.aiPressureInput)).length, 1);
}
const liveTest = structuredClone(traceLane);
liveTest.motion.policy = "live";
const sameRoute = { ...angleTrial, aiMotionPolicy: "live" };
assert.equal(movement(liveTest, sameRoute, events).first.opening, 380);
liveTest.motion.rows[0][3] = 0;
assert.throws(() => movement(liveTest, sameRoute, events));
console.log("PASS: default opener experiment and posture restrictions");

const { routeComparison } = require("./lib/humanoid-observations");
const testRoute = (policy, key = "one", hp = { firstLoss: 7, frames: 12, lossBeforeHit: 1 }) => ({
  actors: "T",
  side: "red",
  arm: "budget",
  firstHit: 5,
  run: policy + "-r1",
  route: {
    key,
    policy,
    driver: "track",
    distance: 620,
    motion: { stage: "lane", trials: 1, changes: 0, first: { nextHit: 4 } },
    hp,
    otherHP: { firstLoss: 4, frames: 10 },
    maxHp: 200,
  },
});
const pairWatch = testRoute("watch"),
  pairLive = testRoute("live", "one", { firstLoss: 4, frames: 10, lossBeforeHit: 6 });
const pairedOpener = routeComparison([pairLive, pairWatch]);
assert.equal(pairedOpener.unmatched, 0);
assert.equal(pairedOpener.pairs.length, 1);
assert.deepEqual(pairedOpener.pairs[0].beforeHitPct, [0.5, 3]);
assert.deepEqual(pairedOpener.pairs[0].firstDamage, ["our", "same"]);
assert.deepEqual(routeComparison([pairWatch, pairWatch, pairLive]), { runs: 3, unmatched: 3, pairs: [] });
assert.deepEqual(routeComparison([pairWatch, pairLive, pairLive]), { runs: 3, unmatched: 3, pairs: [] });
assert.deepEqual(routeComparison([pairWatch, testRoute("live", "two")]), { runs: 2, unmatched: 2, pairs: [] });
const incomplete = testRoute("live", "one", { firstLoss: null, frames: 4, lossBeforeHit: null });
assert.equal(routeComparison([pairWatch, incomplete]).pairs[0].firstDamage[1], null);
assert.equal(routeComparison([pairWatch, incomplete]).pairs[0].beforeHitPct[1], null);
incomplete.route.motion.omitted = 1;
assert(routeComparison([pairWatch, incomplete]).pairs[0].truncated);
console.log("PASS: one-on-one route controls, incomplete samples and ambiguous matches");

const { spawnAudit } = require("./report-humanoid-ai");
const spawnEntry = {
  blueRoster: [{}],
  redRoster: [{}, {}],
  blueFormation: "line",
  redFormation: "line",
  spawnDistance: 865,
};
const farSpawn = {
  requestedSpawnDistance: 865,
  spawnDistance: 750,
  blueX: 520,
  redX: 1270,
  blueFormation: "line",
  redFormation: "line",
  blueSpawnPositions: [{ side: "blue", index: 0, x: 520, y: 430 }],
  redSpawnPositions: [
    { side: "red", index: 0, x: 1270, y: 430 },
    { side: "red", index: 1, x: 1324, y: 430 },
  ],
};
assert.deepEqual(spawnAudit(farSpawn, spawnEntry), {
  requested: 865,
  actual: 750,
  clipped: true,
  nearestX: 750,
  farthestX: 804,
  blue: [[520, 430]],
  red: [
    [1270, 430],
    [1324, 430],
  ],
});
for (const v of [
  { requestedSpawnDistance: 850 },
  { redX: 1271 },
  { spawnDistance: null },
  { blueFormation: "stack" },
  { redSpawnPositions: [] },
  { blueSpawnPositions: [{ side: "blue", index: 0, x: 521, y: 430 }] },
])
  assert.throws(() => spawnAudit({ ...farSpawn, ...v }, spawnEntry));
const arenaSource = require("node:fs").readFileSync(
  require("node:path").join(__dirname, "../../scripts/类定义/org/flashNight/arki/merc/ArenaCalibrationService.as"),
  "utf8"
);
const constant = (name) => Number(arenaSource.match(new RegExp("CALIBRATION_" + name + ":Number = ([0-9]+);"))[1]);
const maxDistance = constant("XMAX") - constant("XMIN") - 2 * constant("SPAWN_EDGE_RESERVE");
const minDistance = Math.max(360, constant("MIN_SPAWN_DISTANCE")); // campaign-contracts.schema 的请求下界为 360。
for (const distance of [maxDistance, minDistance])
  assert(plan({ batch: "spawn-boundary", distance }).cases.every((c) => c.spawnDistance === distance));
for (const distance of [maxDistance + 1, minDistance - 1])
  assert.throws(() => plan({ batch: "spawn-clip", distance }));
console.log("PASS: requested versus observed arena distance, complete line formation and bounds");

const glock = plan({ batch: "test-glock", profile: "glock" });
assert.equal(glock.cases.length, 24);
const tiers = new Set();
for (const c of glock.cases) {
  const [squad, feeder] = c.redRoster.length === 3 ? [c.redRoster, c.blueRoster] : [c.blueRoster, c.redRoster];
  assert.equal(c.formationSpacing, 90);
  assert.equal(c.spawnDistance, 720);
  assert.deepEqual(squad.map((u) => [u.type, u.hpPermille]), [["兵种277", 688], ["兵种279", 635], ["兵种278", 902]]);
  assert(squad.every((u) => u.level === 60 && !u.parameters.aiPressureRole));
  const p = feeder[0].parameters;
  assert.equal(feeder.length, 1);
  assert.equal(p.手枪, "Glock 18");
  assert.equal(p.手枪2 + p.长枪 + p.刀 + p.手雷, "");
  assert.equal(p.上装装备, "钛合金61式胸甲");
  tiers.add(feeder[0].level + "-" + p.aiPressureInput);
}
assert.deepEqual(tiers, new Set(["30-hold", "99-hold", "30-track", "99-track"]));
const reachPlan = plan({ batch: "test-reach", profile: "reach" });
assert.equal(reachPlan.cases.length, 14);
assert.deepEqual(reachPlan.cases.slice(-4).map((c) => c.spawnDistance + c.formationSpacing * 2), [899, 900, 901, 900]);
assert.throws(() => plan({ batch: "invalid-reach", profile: "reach", distance: 610 }));
console.log("PASS: single Glock on both sides, fixed HP ratios and long-gun boundary controls");

const squadPlan = plan({ batch: "squad-test", profile: "squad" });
assert.equal(squadPlan.cases.length, 12);
let actualTeams = 0;
for (const t of squadPlan.cases) {
  const roster = t.blueRoster.length === 3 ? t.blueRoster : t.redRoster;
  assert.deepEqual(
    roster.map((u) => u.type),
    ["兵种277", "兵种278", "兵种279"]
  );
  assert(roster.every((u) => u.level === 60 && !u.parameters.aiPressureRole));
  if (roster.some((u) => u.parameters.aiMotionPolicy)) {
    assert(roster.every((u) => u.parameters.aiMotionPolicy === "live" && u.parameters.aiPressureArm === "budget"));
    actualTeams++;
  }
}
assert.equal(actualTeams, 4);
const third = {
  arm: "budget",
  run: "live-r1",
  pair: "c",
  drivers: "auto+auto+auto",
  liveTeam: { controlKey: "a", driver: "track", members: [{ actor: "pig", trials: 2, changes: 1, omitted: 0 }] },
};
const squadReport = (...plus) => summarize([{ ...checkPair, teams: [...checkPair.teams, ...plus] }]).squad;
assert.equal(squadReport(third).triples[0].budget, "budget-run");
assert.equal(squadReport(third).triples[0].live, third.run);
assert.equal(squadReport({ ...third, liveTeam: { ...third.liveTeam, controlKey: "missing" } }).unmatched, 1);
assert.equal(squadReport(third, { ...checkPair.teams[0], run: "other" }).unmatched, 1);
assert.throws(() => squadReport(third, third));
console.log("PASS: independent team control, pressure-only control and actual movement");

const { retestCases } = require("./plan-humanoid-ai");
const oldPlan = plan({ batch: "old-set", profile: "matrix", distance: 750 });
const oldCase = oldPlan.cases.find((c) => c.caseId.endsWith("-budget-n"));
const controlCase = oldPlan.cases.find((c) => c.caseId === oldCase.caseId.replace("-budget-n", "-legacy-n"));
const historic = {
  batch: oldPlan.batchId,
  manifest: oldPlan,
  teams: [controlCase, oldCase].map((c) => ({
    side: "red",
    pair: "same",
    caseId: c.caseId,
    run: oldPlan.batchId + "/" + c.caseId + "-r001",
    distance: 750,
    requestedDistance: 750,
    arm: c.redRoster[0].parameters.aiPressureArm,
    drivers: "auto",
  })),
};
const chosen = {
  caseId: oldCase.caseId,
  control: controlCase.caseId,
  run: historic.teams[1].run,
  referenceRun: historic.teams[0].run,
  side: "red",
};
const pruned = retestCases({ retest: [chosen, chosen] }, [historic], 2);
assert.equal(pruned.length, 2);
assert.equal(pruned[0].repeat, 4);
assert.equal(pruned[1].spawnDistance, 750);
assert.notEqual(pruned[1].redRoster[0].sourceId, oldCase.redRoster[0].sourceId);
assert.deepEqual(pruned[1].blueRoster[0].parameters, oldCase.blueRoster[0].parameters);
assert.throws(() => retestCases({ retest: [] }, [historic], 1));
assert.throws(() => retestCases({ retest: [{ ...chosen, side: "blue" }] }, [historic], 1));
assert.throws(() => plan({ profile: "retest", batch: "needs-evidence" }));
assert.throws(() => plan({ profile: "retest", batch: "no-override", distance: 625, evidence: ["x"] }));
assert.throws(() => plan({ batch: "no-folders", evidence: ["x"] }));
const clippedHistory = structuredClone(historic);
clippedHistory.teams.forEach((t) => {
  t.requestedDistance = 950;
});
clippedHistory.manifest.cases.forEach((c) => {
  c.spawnDistance = 950;
});
assert.equal(retestCases({ retest: [chosen] }, [clippedHistory], 1)[0].spawnDistance, 750);
historic.teams[0].pair = "different";
assert.throws(() => retestCases({ retest: [chosen] }, [historic], 1));
console.log("PASS: pruned manifest from unique verified controls, actual distance and fresh identities");

const coordination = plan({ batch: "four-arms", profile: "coordination" });
assert.equal(coordination.cases.length, 16);
const groupsByPolicy = {};
for (const t of coordination.cases) {
  const own = t.redRoster.length === 3 ? t.redRoster : t.blueRoster;
  const param = own[0].parameters;
  const key = param.aiMotionPolicy ?? param.aiPressureArm;
  assert(
    own.every(
      (u) =>
        u.parameters.aiMotionPolicy === param.aiMotionPolicy && u.parameters.aiPressureArm === param.aiPressureArm
    )
  );
  groupsByPolicy[key] = (groupsByPolicy[key] ?? 0) + 1;
}
assert.deepEqual(groupsByPolicy, { legacy: 4, budget: 4, live: 4, solo: 4 });
const fourth = { ...third, run: "solo-r1", pair: "unique", liveTeam: { ...third.liveTeam, routeName: "solo" } };
assert.equal(squadReport(third, fourth).triples[0].solo, "solo-r1");
assert.equal(squadReport(fourth).unmatched, 1);
assert.throws(() => squadReport(third, fourth, fourth));
const denied = structuredClone(traceLane);
denied.motion.policy = "solo";
denied.motion.laneChecks.push(0);
const participant = { ...angleTrial, aiMotionPolicy: "solo" };
assert.equal(movement(denied, participant, events).first.opening, 380);
const opportunity = structuredClone(denied);
opportunity.motion.laneChecks.push(0);
assert.equal(movement(opportunity, participant, events).first.opening, 380);
const direct = structuredClone(opportunity);
direct.motion.lane = [];
direct.motion.laneChecks[0] = 0;
direct.motion.laneChecks[2] = 1;
direct.motion.laneChecks[13] = 1;
direct.motion.trials = direct.motion.changes = 0;
direct.motion.openLine = [[0, 380, 52]];
for (const row of direct.motion.rows) {
  row[4] = 1;
  row[14] = row[16] = row[18] = 0;
}
assert.deepEqual(movement(direct, participant, events).openLine, [[0, 380, 52]]);
for (const corrupt of [[], [[0, 380, 30]], [[1, 380, 52]], [[0, 140, 52]], [[2, 380, 52]]])
  assert.throws(() => movement({ ...direct, motion: { ...direct.motion, openLine: corrupt } }, participant, events));
direct.motion.openLine[0].push(8);
assert.deepEqual(movement(direct, participant, events).openLine, [[0, 380, 52, 8]]);
direct.motion.openLine[0][3] = 7;
assert.throws(() => movement(direct, participant, events));
direct.motion.openLine[0][3] = 8;
direct.motion.rows[0][4] |= 512;
assert.throws(() => movement(direct, participant, events));
const invalidWindow = structuredClone(opportunity);
invalidWindow.motion.laneChecks[13] = 1;
assert.throws(() => movement(invalidWindow, participant, events));
invalidWindow.motion.laneChecks.push(0);
assert.throws(() => movement(invalidWindow, participant, events));
denied.motion.laneChecks[12] = 1;
assert.throws(() => movement(denied, participant, events));
console.log("PASS: team lane eligibility and independent four-arm alignment");

for (const formation of ["column", "wedge"]) {
  for (const c of plan({ batch: "mix-positions", profile: "coordination", formation }).cases) {
    for (const s of ["red", "blue"])
      assert.equal(c[s + "Formation"], c[s + "Roster"].length === 3 ? formation : "line");
  }
}
assert.throws(() => plan({ batch: "bad-team", profile: "coordination", formation: "invalid" }));
assert.throws(() => plan({ batch: "bad-subject", profile: "opener", formation: "line" }));
console.log("PASS: mirrored squad starts and independent initial depth");

const safetyPlan = plan({ batch: "check-sidestep", profile: "caution" });
assert.equal(safetyPlan.cases.length, 12);
for (const c of safetyPlan.cases) {
  const params = [...c.redRoster, ...c.blueRoster].map((v) => v.parameters);
  assert.equal(
    params.filter(
      (p) => p.用户ID === 255 && p.aiPressureArm === "budget" && ["watch", "arc", "live"].includes(p.aiMotionPolicy)
    ).length,
    1
  );
  assert.equal(params.filter((p) => p.aiPressureInput === "hold" && [265, 5557].includes(p.用户ID)).length, 1);
}
const clearSample = structuredClone(traceLane);
clearSample.motion.policy = "live";
clearSample.motion.lane[1][1] = 4;
clearSample.motion.rows[1][4] |= 256 | 2;
clearSample.motion.rows[1][14] = -1;
clearSample.motion.rows[1][16] = 1;
clearSample.motion.changes = 2;
clearSample.motion.clearance = [[1, 2, 11, 340]];
assert.equal(movement(clearSample, sameRoute, events).clearance, 1);
for (const corrupt of [[], [[0, 2, 11, 340]], [[1, 0, 11, 340]], [[1, 3, 50, 200]], [[1, 3, 11, 1500]]])
  assert.throws(() =>
    movement({ ...clearSample, motion: { ...clearSample.motion, clearance: corrupt } }, sameRoute, events)
  );
console.log("PASS: verify clearance events against the submitted direction and actual warning");
