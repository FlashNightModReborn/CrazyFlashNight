"use strict";

// Exercise the actual evidence consumers, not a copied summary validator.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

// The historical KShop closure evaluates a hard-coded build inventory on import.
// It is unrelated to this pure consumer and currently differs from runtime-inputs.v2.
// Load the *unchanged complete production source*, isolating only that unused
// dependency. Any attempted closure use throws; these tests never attest a live
// bootstrap, artifact chain, runtime identity, or native execution.
function loadKshopConsumer() {
  const file = require.resolve("../kshop/evidence-verifier");
  const localRequire = Module.createRequire(file);
  const forbiddenClosure = new Proxy({}, { get() {
    throw new Error("Pure summary test must not access ProductionClosure");
  } });
  const loaded = { exports: {} };
  const compile = vm.runInThisContext(Module.wrap(fs.readFileSync(file, "utf8")), { filename: file });
  compile(loaded.exports, (name) => name === "./production-closure" ? forbiddenClosure : localRequire(name),
    loaded, file, path.dirname(file));
  return loaded.exports.validateInventoryItem;
}
const consumers = {
  equipment: require("../equipment/protocol").validateInventoryItem,
  kshop: loadKshopConsumer(),
};

function item(summary) {
  const value = {
    name: "HSR10tac", displayName: "HSR10战术版", icon: "HSR10tac",
    majorType: "武器", use: "长枪", actionType: "", weaponType: "战斗步枪",
    setId: "", setName: "", setOrder: 0, itemKind: "equipment", quantity: 1,
    enhancementLevel: 7, maxEnhancementLevel: 13, isMaxEnhancement: false,
    tierSlotAvailable: true, tierSlotUsed: false, modSlotCapacity: 3,
    modSlotUsed: 0, modSlots: [], modMeta: null, rarity: "蓝",
  };
  if (arguments.length) value.balanceSummary = summary;
  return value;
}
const summary = (weightLayers) => ({ state: "confirmed", weightLayers, formula: 1, level: 1 });

for (const [name, validate] of Object.entries(consumers)) {
  test(`${name}: absent summary remains valid`, () => {
    const value = item();
    assert.equal(validate(value, "issue428"), value);
  });
  for (const value of [-1000000, -1, -0.5, -0.25, 0, 0.5, 1, 1.5, 2, 2.1, 2.3, 3.5, 1000000]) {
    test(`${name}: legal finite real ${value}`, () => {
      const projected = item(summary(value));
      assert.equal(validate(projected, "issue428"), projected);
      assert.equal(projected.balanceSummary.weightLayers, value);
    });
  }
  for (const [label, value] of [
    ["below integer", -1000001], ["above integer", 1000001],
    ["below", -1000000.25], ["above", 1000000.25], ["nan", NaN],
    ["infinity", Infinity], ["negative infinity", -Infinity], ["string", "1.5"],
    ["boolean", true], ["null", null], ["object", {}], ["array", []],
  ]) {
    test(`${name}: rejects ${label} weight`, () => assert.throws(() => validate(item(summary(value)), "issue428")));
  }
  for (const [label, change] of [
    ["explicit null", () => null], ["missing weight", (s) => { delete s.weightLayers; return s; }],
    ["extra field", (s) => ({ ...s, auditRef: "private" })],
    ["state", (s) => ({ ...s, state: "unresolved" })],
    ["formula", (s) => ({ ...s, formula: 2 })], ["formula string", (s) => ({ ...s, formula: "1" })],
    ["negative level", (s) => ({ ...s, level: -1 })],
    ["fractional level", (s) => ({ ...s, level: 0.5 })],
    ["oversize level", (s) => ({ ...s, level: 2147483648 })],
    ["string level", (s) => ({ ...s, level: "1" })],
  ]) {
    test(`${name}: rejects ${label}`, () => assert.throws(() => validate(item(change(summary(1))), "issue428")));
  }
  test(`${name}: summary repair grants no item identity or quantity bypass`, () => {
    const value = item(summary(1)); value.quantity = 2;
    assert.throws(() => validate(value, "issue428"));
    const spoof = item(summary(1)); spoof.displayIssue = "balance_summary_invalid";
    assert.throws(() => validate(spoof, "issue428"));
  });
  if (process.env.CF7_BALANCE_SUMMARY_CORPUS) {
    test(`${name}: every producer corpus row through the production evidence consumer`, () => {
      const corpus = JSON.parse(fs.readFileSync(process.env.CF7_BALANCE_SUMMARY_CORPUS, "utf8"));
      assert.ok(corpus.production.length > 0 && Array.isArray(corpus.fractionalContract));
      for (const row of corpus.production.concat(corpus.fractionalContract)) {
        const projected = item(row.summary);
        assert.equal(validate(projected, "corpus:" + row.id), projected);
        assert.deepEqual(projected.balanceSummary, row.summary);
      }
    });
  }
}

module.exports = { consumers, item, summary };
