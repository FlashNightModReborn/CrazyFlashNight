#!/usr/bin/env node
"use strict";

// Exercises the actual live input channel's selection/allowlist functions only.
// This is not a native journey or a replacement for arena-live-e2e.self-test.js.
const assert = require("assert");
const { selectReadyPlan, selectorForTarget } = require("./arena/cdp-input-channel");
let passed = 0;
function test(name, run) { run(); passed += 1; console.log("PASS " + name); }
const state = { cards: [
  { index: 1, mode: "standard" }, { index: 9, mode: "standard" },
  { index: 10, mode: "standard" }, { index: 11, mode: "hidden" },
  { index: 8, mode: "standard" },
], previewPlans: {
  0: { calibratedRosterId: "a", generation: 1, kind: "merc", source: "native", total: 1 },
  1: { calibratedRosterId: "b", generation: 2, kind: "monster", source: "meta-team", total: 24 },
  2: { calibratedRosterId: "c", generation: 3, kind: "monster", source: "calibrated-roster", total: 12 },
  3: { calibratedRosterId: "d", generation: 4, kind: "mixed", source: "", total: null },
  4: { calibratedRosterId: "e", generation: 5, kind: "mixed", source: "mercenary", total: 19 },
} };
function unavailable(action) {
  assert.throws(action, error => error && error.code === "arena_requested_branch_unavailable");
}
test("native merc selection uses the frozen plan", () => {
  assert.strictEqual(selectReadyPlan(state, "merc", 0, 0).cardIndex, 0);
});
test("uncalibrated high rank requires exact prepared 24 entity branch", () => {
  assert.strictEqual(selectReadyPlan(state, "uncalibrated", 9, 24).cardIndex, 1);
});
test("calibrated selection requires calibrated source", () => {
  assert.strictEqual(selectReadyPlan(state, "calibrated", 10, 12).cardIndex, 2);
});
test("mixed selection excludes hidden cards", () => {
  assert.strictEqual(selectReadyPlan(state, "mixed", 0, 0).cardIndex, 4);
});
test("hidden selection uses redacted identity without a count", () => {
  assert.strictEqual(selectReadyPlan(state, "hidden", 0, 0).cardIndex, 3);
});
test("wrong total never silently chooses a different branch", () => {
  unavailable(() => selectReadyPlan(state, "uncalibrated", 9, 13));
});
test("missing requested rank fails explicitly", () => {
  unavailable(() => selectReadyPlan(state, "mixed", 1, 0));
});
test("calibrated plan is not an uncalibrated substitute", () => {
  unavailable(() => selectReadyPlan(state, "uncalibrated", 10, 0));
});
test("missing proof rejects ready-looking data", () => {
  unavailable(() => selectReadyPlan({ cards: state.cards, previewPlans: {} }, "merc", 0, 0));
});
test("invalid generation rejects ready-looking data", () => {
  for (const generation of ["1", -1]) {
    const copy = JSON.parse(JSON.stringify(state)); copy.previewPlans[0].generation = generation;
    unavailable(() => selectReadyPlan(copy, "merc", 0, 0));
  }
});
test("fixed targets preserve trusted input selectors", () => {
  assert.strictEqual(selectorForTarget("confirm"), ".arena-detail-confirm");
});
test("indexed selection stays within a bounded card namespace", () => {
  assert.strictEqual(selectorForTarget("card:11"), '.arena-card[data-index="11"]');
  assert.strictEqual(selectorForTarget("card:63"), '.arena-card[data-index="63"]');
});
test("arbitrary selectors cannot enter the input channel", () => {
  for (const token of ["body", "card:-1", "card:64", "card:01", 'card:0\"] button', "toString", "__proto__", "constructor"]) {
    assert.throws(() => selectorForTarget(token), error => error && error.code === "arena_input_target_forbidden");
  }
});
console.log("Arena live input selection scope: " + passed + "/" + passed + " passed (native journey not executed).");
