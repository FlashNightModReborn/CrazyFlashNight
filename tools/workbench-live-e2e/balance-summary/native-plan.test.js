"use strict";

// Synthetic save-arithmetic/fixture tests. These are NOT native receipts and are
// never written to an acceptance run directory or used to claim runtime success.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Plan = require("./native-plan");
const { parseArgs, parseFrozenCoherence, runNative } = require("./run-native");
const Generic = require("../kshop/generic-opener");
const { assertOwnershipConserved } = require("./audit-save");
const root = path.resolve(__dirname, "..", "..", "..");
const corpusPath = process.env.CF7_BALANCE_SUMMARY_CORPUS || path.join(root, "tmp/cfn428/consumer-corpus.json");
assert.ok(fs.existsSync(corpusPath), "generate the real weapon-summary-consumers corpus before this test");
const plan = Plan.buildPlan(root, corpusPath);
const clone = (value) => JSON.parse(JSON.stringify(value));

function seed() {
  const player = Array(14).fill(0); player[0] = "fixture"; player[3] = 35;
  return { version: "3.0", lastSaved: "2026-12-07 00:00:00", "0": player,
    "1": Array(28).fill(null), "3": 14, "4": [[], 0],
    "5": [["铁匠", 4, false, "被动", false]], "7": [0, 0, 0, 0, 0],
    inventory: { 背包: {}, 战备箱: {}, 仓库: {}, 装备栏: {}, 药剂栏: {} },
    collection: { 材料: {}, 情报: {} }, infrastructure: {},
    tasks: { tasks_to_do: [], tasks_finished: {}, task_chains_progress: {} },
    pets: { 宠物信息: [0, 0, 0, 0, 0], 宠物领养限制: 5 },
    shop: { 商城已购买物品: [], 商城购物车: [] },
    ext: { rewardInbox: { preserved: "synthetic marker" } } };
}

function arithmeticFixture() {
  const before = Plan.transformFixture(seed(), plan);
  const after = clone(before);
  const recipe = plan.crafting[0];
  const materials = recipe.requirements.map((row) => ({ name: row.name,
    required: row.quantity, consumed: row.kind !== "information_collection" }));
  for (const row of recipe.requirements) {
    if (row.kind === "material_collection") after.collection.材料[row.name] -= row.quantity;
    else if (row.kind === "equipment") {
      let remaining = row.quantity;
      for (const container of [after.inventory.背包, after.inventory.战备箱]) {
        for (const [slot, item] of Object.entries(container)) {
          if (remaining && item.name === row.name) { delete container[slot]; remaining--; }
        }
      }
      assert.equal(remaining, 0);
    } else throw new Error("primary arithmetic fixture expected simple equipment/material requirements");
  }
  let slot = 0; while (after.inventory.背包[String(slot)]) slot++;
  const output = { name: recipe.name, value: { level: plan.fixture.enhancement, mods: [] }, lastUpdate: 12345 };
  after.inventory.背包[String(slot)] = output;
  const cost = { money: Math.floor(recipe.price * 0.95), kpoints: Math.floor(recipe.kprice * 0.95) };
  const acceptedPlan = { outputDelivery: { storageKind: "bag", mode: "insert", physicalSlot: slot }, cost };
  const preview = { success: true, canCommit: true, acceptedPlan, materials,
    balance: { money: before["0"][2], kpoints: before["0"][9] }, cost };
  after["0"][2] -= cost.money; after["0"][9] -= cost.kpoints;
  const commit = { success: true, operation: "commit", acceptedPlan: clone(acceptedPlan),
    crafted: { name: recipe.name, quantity: 1, enhancementLevel: plan.fixture.enhancement },
    outputReceipt: { confirmProjection: { lastUpdate: output.lastUpdate } },
    balance: { money: after["0"][2], kpoints: after["0"][9] } };
  return { before, after, preview, commit };
}

test("plan resolves real recipes and base summaries without a hard-coded census", () => {
  const corpus = Plan.readJson(corpusPath);
  assert.equal(plan.nativeStatus, "NOT_RUN");
  for (const recipe of plan.crafting) {
    const source = Plan.readJson(path.join(root, recipe.sourceFile))[recipe.recipeIndex];
    assert.equal(source.recipeId, recipe.recipeId); assert.equal(source.name, recipe.name);
    const row = corpus.production.find((entry) => entry.itemName === recipe.name && entry.profileKey === "data");
    assert.deepEqual(recipe.summary, row.summary);
  }
  assert.ok(Number.isInteger(plan.crafting[3].summary.weightLayers));
  assert.ok(plan.crafting.slice(0, 3).every((row) => !Number.isInteger(row.summary.weightLayers)));
  assert.equal(plan.fractionalInventory.length, corpus.production.filter((row) =>
    row.profileKey === "data" && !Number.isInteger(row.summary.weightLayers)).length);
  assert.equal(JSON.stringify(Plan.buildPlan(root, corpusPath)), JSON.stringify(plan));
});

test("fixture changes a private clone, preserves external domains, and stages a real battle-box gap", () => {
  const original = seed(), checkpoint = clone(original);
  const fixture = Plan.transformFixture(original, plan);
  assert.deepEqual(original, checkpoint);
  assert.equal(Generic.isValidSaveData(fixture), true);
  assert.deepEqual(fixture.pets, original.pets); assert.deepEqual(fixture.ext, original.ext);
  assert.equal(fixture["3"], original["3"]);
  assert.deepEqual(fixture["5"][0], ["铁匠", 1, false, "被动", true]);
  assert.equal(Object.values(fixture.inventory.背包).filter((item) => item.name === "HSR10").length, 0);
  assert.equal(Object.values(fixture.inventory.战备箱).filter((item) => item.name === "HSR10").length, 2);
  assert.equal(Object.values(fixture.inventory.背包).some((item) => item.name === plan.primary), false);
  assert.ok(Object.keys(fixture.inventory.背包).length < 45);
});

test("locked battle-box seeds are rejected without advancing story progress", () => {
  const value = seed(); value["3"] = 13;
  assert.throws(() => Plan.transformFixture(value, plan), /seed must already unlock/);
  assert.equal(value["3"], 13);
});

test("one controlled craft balances material/money/output/instance state", () => {
  const { before, after, preview, commit } = arithmeticFixture();
  const checked = Plan.verifyCraftSave(before, after, preview, commit);
  assert.equal(checked.output.name, "HSR10tac"); assert.equal(checked.output.value.level, 7);
  assert.equal(checked.acceptedPlanPreserved, true);
  Plan.assertRestartInventory(after, clone(after));
});

for (const [name, mutate] of [
  ["duplicate output", (f) => { f.after.inventory.背包["49"] = clone(f.after.inventory.背包[String(f.commit.acceptedPlan.outputDelivery.physicalSlot)]); }],
  ["unconsumed material", (f) => { f.after.collection.材料["战术导轨"]++; }],
  ["extra currency loss", (f) => { f.after["0"][2]--; }],
  ["receipt balance mismatch", (f) => { f.commit.balance.money++; }],
  ["accepted plan drift", (f) => { f.commit.acceptedPlan.cost.money++; }],
  ["wrong output enhancement", (f) => { f.after.inventory.背包[String(f.commit.acceptedPlan.outputDelivery.physicalSlot)].value.level--; }],
  ["wrong output lastUpdate", (f) => { f.after.inventory.背包[String(f.commit.acceptedPlan.outputDelivery.physicalSlot)].lastUpdate++; }],
  ["unrelated weapon mod mutation", (f) => { Object.values(f.after.inventory.背包).find((row) => row.name === "MK48").value.mods.push("污染"); }],
  ["unrelated weapon relocation", (f) => {
    const slot = Object.keys(f.after.inventory.背包).find((key) => f.after.inventory.背包[key].name === "MK48");
    f.after.inventory.背包["48"] = f.after.inventory.背包[slot]; delete f.after.inventory.背包[slot];
  }],
  ["partner custody drift", (f) => { f.after.pets.extra = "unexpected"; }],
  ["stash drift", (f) => { f.after.ext.rewardInbox.preserved = "changed"; }],
]) test("save verifier rejects " + name, () => {
  const fixture = arithmeticFixture(); mutate(fixture);
  assert.throws(() => Plan.verifyCraftSave(fixture.before, fixture.after, fixture.preview, fixture.commit));
});

test("restart readback catches same-count equipment corruption and currency drift", () => {
  const { after } = arithmeticFixture(), restarted = clone(after);
  Object.values(restarted.inventory.背包).find((row) => row.name === "MK48").value.level++;
  assert.throws(() => Plan.assertRestartInventory(after, restarted));
  const changedMoney = clone(after); changedMoney["0"][9]++;
  assert.throws(() => Plan.assertRestartInventory(after, changedMoney));
});

test("CLI never falls into a write mode implicitly", async () => {
  assert.equal(parseArgs(["--corpus", corpusPath]).execute, undefined);
  assert.throws(() => parseArgs(["--corpus", corpusPath, "--execute", "--plan-only"]));
  assert.throws(() => parseArgs(["--corpus", corpusPath, "--slot"]));
  if (process.platform !== "win32") {
    await assert.rejects(runNative(root, {}, plan), /requires Windows/);
  }
});

test("full runtime verifier output requires successful frozen-source binding, never integrity-only", () => {
  const value = { schema: "cf7-runtime-bundle-verification.v2", passed: true,
    state: "frozen-source", errors: [] };
  const format = (report) => JSON.stringify(report, null, 2) + "\r\n[RuntimeBundleV2] OK state=" + report.state + "\r\n";
  assert.deepEqual(parseFrozenCoherence(format(value)), value);
  for (const state of ["coherent", "integrity-only", "invalid"]) {
    assert.throws(() => parseFrozenCoherence(format({ ...value, state })));
  }
  assert.throws(() => parseFrozenCoherence(format({ ...value, passed: false })));
  assert.throws(() => parseFrozenCoherence(JSON.stringify(value)));
});

test("custody/stash audit follows one raw instance across inventory, merc, pet, stash and back", () => {
  const before = seed(); delete before.ext.rewardInbox;
  const item = { name: "HSR10tac", value: { level: 7, mods: ["unit-test-mod"], shot: 4, subweaponShot: 2 }, lastUpdate: 7788 };
  before.inventory.背包["0"] = clone(item);
  const inMerc = clone(before); delete inMerc.inventory.背包["0"];
  const merc = Array(20).fill(null); merc[19] = { 装备托管: { version: 1, loadoutRevision: 1,
    slots: { "14": { version: 1, item: clone(item) } } } };
  inMerc["4"] = [[merc], 1];
  assertOwnershipConserved(before, inMerc);
  const inPet = clone(before); delete inPet.inventory.背包["0"];
  inPet.pets.宠物信息 = [[66, 30, 0, 0, 0, { 托管长枪: { version: 1, item: clone(item) } }]];
  assertOwnershipConserved(before, inPet);
  const inStash = clone(before); delete inStash.inventory.背包["0"];
  inStash.ext.rewardInbox = { v: 2, entries: [{ entryId: "test.e1", item: clone(item) }] };
  assertOwnershipConserved(before, inStash);
  assertOwnershipConserved(inStash, before);
  inPet.pets.宠物信息[0][5].托管长枪.item.value.shot++;
  assert.throws(() => assertOwnershipConserved(before, inPet));
  const duplicate = clone(inMerc); duplicate.inventory.背包["0"] = clone(item);
  assert.throws(() => assertOwnershipConserved(before, duplicate));
});

test("ownership audit refuses unknown stash versions instead of dropping that authority", () => {
  const before = seed(); before.ext.rewardInbox = { v: 99, entries: [] };
  assert.throws(() => assertOwnershipConserved(before, clone(before)), /migrated v2/);
});

test("ownership audit rejects malformed roster containers rather than silently skipping custody", () => {
  const before = seed(); delete before.ext.rewardInbox;
  const mercs = clone(before); mercs["4"][0] = {};
  assert.throws(() => assertOwnershipConserved(mercs, clone(mercs)), /healthy merc/);
  const pets = clone(before); pets.pets.宠物信息 = {};
  assert.throws(() => assertOwnershipConserved(pets, clone(pets)), /healthy partner/);
});

test("transfer audit preserves uncounted shop, legacy and choice rights exactly", () => {
  const before = seed(); before.ext.rewardInbox = { v: 2, entries: [],
    legacy: { batches: [{ retained: 1 }] }, choiceOffers: { pending: ["one"] } };
  for (const mutate of [
    (after) => { after.shop.商城已购买物品.push("unexpected"); },
    (after) => { after.ext.rewardInbox.legacy.batches = []; },
    (after) => { after.ext.rewardInbox.choiceOffers.pending = []; },
  ]) {
    const after = clone(before); mutate(after);
    assert.throws(() => assertOwnershipConserved(before, after));
  }
});
