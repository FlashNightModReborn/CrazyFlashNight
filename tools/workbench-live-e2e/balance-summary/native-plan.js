"use strict";

// Deterministic preparation/verification only. This module never opens a runtime
// or writes saves. The native runner owns the existing CloneSaveGuard boundary.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { loadItemMeta } = require("../../lib/item-icons");

const REPRESENTATIVES = ["HSR10tac", "MK48", "Kel-Tec-P50"];
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const clone = (value) => JSON.parse(JSON.stringify(value));
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

function buildPlan(root, corpusFile) {
  const corpus = readJson(corpusFile);
  assert.ok(Array.isArray(corpus.production) && corpus.production.length, "generate the real producer corpus first");
  const byName = loadItemMeta(root, (message) => { throw new Error(message); });
  const base = new Map(corpus.production.filter((row) => row.profileKey === "data")
    .map((row) => [row.itemName, row]));
  const manifest = fs.readFileSync(path.join(root, "data/crafting/list.xml"), "utf8");
  const categories = Array.from(manifest.matchAll(/<list>\s*([^<]+)\s*<\/list>/g), (m) => m[1]);
  assert.ok(categories.length);
  const recipes = [];
  for (const category of categories) {
    const relative = "data/crafting/" + category + ".json";
    readJson(path.join(root, relative)).forEach((row, recipeIndex) => {
      if (base.has(row.name)) recipes.push({ ...row, category, recipeIndex, sourceFile: relative });
    });
  }
  function describe(row) {
    assert.ok(row, "representative must have an authored recipe");
    assert.ok(!row.technique && !row.infrastructure, "fixture only covers ordinary crafting");
    const summaryRow = base.get(row.name);
    const requirements = row.materials.map((raw) => {
      const match = /^([^#]+)#([1-9][0-9]*)$/.exec(raw);
      assert.ok(match, "unsupported requirement: " + raw);
      const meta = byName[match[1]];
      assert.ok(meta, "missing requirement metadata: " + match[1]);
      const kind = ["武器", "防具"].includes(meta.type) ? "equipment"
        : meta.use === "材料" ? "material_collection" : meta.use === "情报" ? "information_collection" : "stack";
      return { name: match[1], quantity: Number(match[2]), kind };
    });
    return { name: row.name, recipeId: row.recipeId, title: row.title,
      category: row.category, recipeIndex: row.recipeIndex, sourceFile: row.sourceFile,
      summary: summaryRow.summary, metadata: summaryRow.sourceMetadata,
      price: row.price || 0, kprice: row.kprice || 0, requirements };
  }
  const selected = REPRESENTATIVES.map((name) => describe(recipes.find((row) => row.name === name)));
  const controls = recipes.filter((row) => row.category === "武器合成"
    && Number.isInteger(base.get(row.name).summary.weightLayers)
    && !row.technique && !row.infrastructure
    && row.materials.every((raw) => /^([^#]+)#([1-9][0-9]*)$/.test(raw)));
  controls.sort((a, b) => a.materials.length - b.materials.length
    || (a.price || 0) + (a.kprice || 0) - (b.price || 0) - (b.kprice || 0)
    || a.recipeIndex - b.recipeIndex);
  assert.ok(controls.length, "old integer control missing");
  selected.push(describe(controls[0]));
  const fractional = Array.from(base.values()).filter((row) => !Number.isInteger(row.summary.weightLayers));
  const inputFiles = new Set(["data/items/list.xml", "data/crafting/list.xml"]);
  for (const row of recipes) inputFiles.add(row.sourceFile);
  for (const meta of Object.values(byName)) inputFiles.add("data/items/" + meta.source);
  const inputHashes = Object.fromEntries(Array.from(inputFiles).sort()
    .map((file) => [file, sha256(fs.readFileSync(path.join(root, file)))]));
  return { schema: "cfn428.native-plan.v1", evidenceKind: "plan_only", nativeStatus: "NOT_RUN",
    corpusSha256: sha256(fs.readFileSync(corpusFile)), inputHashes,
    crafting: selected, primary: "HSR10tac", integerControl: selected[3].name,
    fixture: { enhancement: 7, smithLevel: 1, money: 1000000, kpoints: 100000,
      requiredMainProgressExclusiveMinimum: 13, missingIngredient: "HSR10",
      missingToReadyAction: "Enable the existing battle-box material toggle" },
    fractionalInventory: fractional.map((row) => ({ name: row.itemName, summary: row.summary,
      metadata: row.sourceMetadata })),
    manualRemaining: ["merc transfer and withdraw", "T800 custody and withdraw",
      "reward stash take", "controlled unknown-write reconciliation", "isolated KShop catalog fixture"] };
}

function transformFixture(seed, plan) {
  assert.equal(seed.version, "3.0");
  assert.ok(Array.isArray(seed["0"]) && Array.isArray(seed["5"]) && seed.inventory && seed.collection);
  assert.ok(Number(seed["3"]) > plan.fixture.requiredMainProgressExclusiveMinimum,
    "seed must already unlock the battle box (main progress > 13); do not patch story progression");
  const data = clone(seed);
  data["0"][2] = plan.fixture.money;
  data["0"][9] = plan.fixture.kpoints;
  data["0"][3] = Math.max(Number(data["0"][3]) || 1,
    ...plan.crafting.map((row) => row.summary.level));
  const smith = ["铁匠", plan.fixture.smithLevel, false, "被动", true];
  let smithIndex = data["5"].findIndex((row) => Array.isArray(row) && row[0] === "铁匠");
  if (smithIndex < 0) smithIndex = data["5"].findIndex((row) => !row || !row[0]);
  if (smithIndex < 0) { assert.ok(data["5"].length < 80, "no free skill row for isolated smith fixture"); data["5"].push(smith); }
  else data["5"][smithIndex] = smith;
  // Only the target clone is transformed. Its other containers/feature state are
  // retained; bag and battle box are deliberately replaced by the reviewed plan.
  data.inventory.背包 = {};
  data.inventory.战备箱 = {};
  data.collection.材料 = data.collection.材料 || {};
  data.collection.情报 = data.collection.情报 || {};
  let bagSlot = 0, boxSlot = 0;
  const equipment = (name) => ({ name, value: { level: plan.fixture.enhancement, mods: [] }, lastUpdate: 0 });
  const addEquipment = (name, count) => {
    for (let i = 0; i < count; i++) {
      if (name === plan.fixture.missingIngredient) data.inventory.战备箱[String(boxSlot++)] = equipment(name);
      else data.inventory.背包[String(bagSlot++)] = equipment(name);
    }
  };
  for (const row of plan.fractionalInventory) {
    if (row.name !== plan.primary && row.name !== plan.fixture.missingIngredient) addEquipment(row.name, 1);
  }
  const required = new Map();
  for (const recipe of plan.crafting) for (const row of recipe.requirements) {
    const prior = required.get(row.name);
    required.set(row.name, { ...row, quantity: (prior ? prior.quantity : 0) + row.quantity });
  }
  for (const row of required.values()) {
    if (row.kind === "equipment") addEquipment(row.name,
      row.quantity + (row.name === plan.fixture.missingIngredient ? 1 : 0));
    else if (row.kind === "material_collection" || row.kind === "information_collection") {
      const collection = data.collection[row.kind === "material_collection" ? "材料" : "情报"];
      collection[row.name] = Math.max(Number(collection[row.name]) || 0, row.quantity);
    } else data.inventory.背包[String(bagSlot++)] = { name: row.name, value: row.quantity, lastUpdate: 0 };
  }
  assert.ok(bagSlot < 45 && boxSlot <= 40, "fixture must leave output capacity");
  assert.ok(!Object.values(data.inventory.背包).some((row) => row.name === plan.fixture.missingIngredient));
  return data;
}

function itemTotals(data) {
  const totals = {};
  for (const container of Object.values(data.inventory || {})) {
    if (!container || typeof container !== "object") continue;
    for (const item of Object.values(container)) {
      if (!item || typeof item.name !== "string") continue;
      totals[item.name] = (totals[item.name] || 0) + (typeof item.value === "number" ? item.value : 1);
    }
  }
  for (const collection of Object.values(data.collection || {})) {
    for (const [name, quantity] of Object.entries(collection || {})) {
      if (typeof quantity === "number") totals[name] = (totals[name] || 0) + quantity;
    }
  }
  return totals;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort()
    .map((key) => [key, canonical(value[key])]));
  return value;
}

function equipmentInstances(data, excludeName) {
  const result = {};
  for (const container of Object.values(data.inventory || {})) for (const item of Object.values(container || {})) {
    if (!item || !item.value || typeof item.value !== "object" || item.name === excludeName) continue;
    (result[item.name] || (result[item.name] = [])).push(JSON.stringify(canonical(item)));
  }
  for (const rows of Object.values(result)) rows.sort();
  return result;
}

function verifyCraftSave(before, after, preview, commit) {
  assert.equal(preview.success, true); assert.equal(preview.canCommit, true);
  assert.equal(commit.success, true); assert.equal(commit.operation, "commit");
  assert.deepEqual(commit.acceptedPlan, preview.acceptedPlan, "commit must preserve the exact accepted plan");
  assert.equal(before["0"][2], preview.balance.money, "fixture/runtime balance drift before commit");
  assert.equal(before["0"][9], preview.balance.kpoints);
  assert.equal(after["0"][2], preview.balance.money - preview.cost.money);
  assert.equal(after["0"][9], preview.balance.kpoints - preview.cost.kpoints);
  assert.equal(commit.balance.money, after["0"][2]);
  assert.equal(commit.balance.kpoints, after["0"][9]);
  const expected = itemTotals(before);
  for (const material of preview.materials) if (material.consumed) {
    expected[material.name] = (expected[material.name] || 0) - material.required;
    assert.ok(expected[material.name] >= 0);
  }
  expected[commit.crafted.name] = (expected[commit.crafted.name] || 0) + commit.crafted.quantity;
  const nonzero = (totals) => Object.fromEntries(Object.entries(totals).filter(([, count]) => count !== 0).sort());
  assert.deepEqual(nonzero(itemTotals(after)), nonzero(expected), "unexpected item loss/grant or duplicate commit");
  // Counts alone would miss mutation of another equipment's enhancement/mods/
  // tier/ammo/lastUpdate. Unconsumed instances must survive byte-semantically;
  // only the selected number of consumed instances may disappear.
  const originalEquipment = equipmentInstances(before, commit.crafted.name);
  const remainingEquipment = equipmentInstances(after, commit.crafted.name);
  for (const [name, originals] of Object.entries(originalEquipment)) {
    const remaining = (remainingEquipment[name] || []).slice();
    const consumed = preview.materials.filter((row) => row.name === name && row.consumed)
      .reduce((total, row) => total + row.required, 0);
    assert.equal(originals.length - remaining.length, consumed, "equipment instance loss: " + name);
    const available = originals.slice();
    for (const instance of remaining) {
      const index = available.indexOf(instance);
      assert.ok(index >= 0, "unrelated equipment state changed: " + name);
      available.splice(index, 1);
    }
  }
  assert.deepEqual(after.pets, before.pets, "crafting must not change partner custody");
  assert.deepEqual(after["4"], before["4"], "crafting must not change mercenary custody");
  assert.deepEqual(after.ext && after.ext.rewardInbox, before.ext && before.ext.rewardInbox,
    "this bag-output fixture must not change reward stash");
  const delivery = commit.acceptedPlan.outputDelivery;
  assert.equal(delivery.storageKind, "bag"); assert.equal(delivery.mode, "insert");
  const consumedNames = new Set(preview.materials.filter((row) => row.consumed).map((row) => row.name));
  for (const [containerName, container] of Object.entries(before.inventory)) {
    for (const [slot, item] of Object.entries(container || {})) {
      if (!item || consumedNames.has(item.name)) continue;
      assert.deepEqual(after.inventory[containerName] && after.inventory[containerName][slot], item,
        "nonparticipating inventory slot changed: " + containerName + "/" + slot);
    }
  }
  const raw = after.inventory.背包[String(delivery.physicalSlot)];
  assert.ok(raw); assert.equal(raw.name, commit.crafted.name);
  assert.equal(raw.value.level, commit.crafted.enhancementLevel);
  assert.equal(raw.lastUpdate, commit.outputReceipt.confirmProjection.lastUpdate);
  assert.deepEqual(raw.value.mods, [], "the controlled primary output has no mods");
  return { money: after["0"][2], kpoints: after["0"][9], itemTotals: nonzero(expected),
    outputSlot: delivery.physicalSlot, output: raw, acceptedPlanPreserved: true };
}

function assertRestartInventory(saved, restarted) {
  assert.deepEqual(restarted.inventory, saved.inventory, "restart changed persistent inventory");
  assert.deepEqual(restarted.collection, saved.collection, "restart changed material collections");
  assert.equal(restarted["0"][2], saved["0"][2]);
  assert.equal(restarted["0"][9], saved["0"][9]);
}

module.exports = { buildPlan, transformFixture, itemTotals, verifyCraftSave, assertRestartInventory, readJson, sha256 };
