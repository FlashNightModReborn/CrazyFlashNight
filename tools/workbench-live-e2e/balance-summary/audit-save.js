#!/usr/bin/env node
"use strict";

// Read-only local custody/stash audit. A conserved multiset is not proof that an
// operation happened; pair this output with real native query/write receipts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Generic = require("../kshop/generic-opener");
const CloneGuard = require("../lib/clone-save-guard");
const { readJson } = require("./native-plan");

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort()
    .map((key) => [key, canonical(value[key])]));
  return value;
}

function ownedAssets(save) {
  const equipment = [], quantities = {}, locations = [];
  function add(item, location) {
    assert.ok(item && typeof item.name === "string" && item.name.length, "malformed owned item: " + location);
    if (typeof item.value === "number") {
      assert.ok(Number.isSafeInteger(item.value) && item.value > 0);
      quantities[item.name] = (quantities[item.name] || 0) + item.value;
      assert.ok(Number.isSafeInteger(quantities[item.name]));
    } else {
      assert.ok(item.value && typeof item.value === "object" && !Array.isArray(item.value), "invalid equipment at " + location);
      assert.ok(Number.isInteger(item.value.level) && item.value.level >= 1 && Array.isArray(item.value.mods));
      assert.ok(Number.isFinite(item.lastUpdate));
      equipment.push(JSON.stringify(canonical(item)));
    }
    locations.push({ location, name: item.name, item });
  }
  for (const [container, slots] of Object.entries(save.inventory || {})) {
    for (const [slot, item] of Object.entries(slots || {})) if (item) add(item, "inventory/" + container + "/" + slot);
  }
  for (const [collection, values] of Object.entries(save.collection || {})) {
    for (const [name, value] of Object.entries(values || {})) {
      assert.ok(Number.isSafeInteger(value) && value >= 0, "malformed collection quantity");
      if (value) add({ name, value }, "collection/" + collection + "/" + name);
    }
  }
  assert.ok(Array.isArray(save["4"]) && Array.isArray(save["4"][0]), "healthy merc roster array required");
  const mercs = save["4"][0];
  for (let index = 0; index < mercs.length; index++) {
    const custody = mercs[index]?.[19]?.装备托管;
    if (custody == null) continue;
    assert.equal(custody.version, 1, "unsupported merc custody");
    assert.ok(custody.slots && typeof custody.slots === "object");
    for (const [slot, record] of Object.entries(custody.slots)) {
      assert.equal(record.version, 1); add(record.item, "merc/" + index + "/" + slot);
    }
  }
  assert.ok(save.pets && Array.isArray(save.pets.宠物信息), "healthy partner roster array required");
  const pets = save.pets.宠物信息;
  for (let index = 0; index < pets.length; index++) {
    const custody = pets[index]?.[5]?.托管长枪;
    if (custody == null) continue;
    assert.equal(custody.version, 1, "unsupported partner custody");
    add(custody.item, "pet/" + index);
  }
  const stash = save.ext && save.ext.rewardInbox;
  if (stash != null) {
    assert.equal(stash.v, 2, "audit a migrated v2 reward stash; do not silently omit legacy ownership");
    assert.ok(Array.isArray(stash.entries), "stash entries must be an array");
    const ids = new Set();
    for (const entry of stash.entries) {
      assert.ok(typeof entry.entryId === "string" && !ids.has(entry.entryId), "duplicate/invalid stash identity");
      ids.add(entry.entryId); add(entry.item, "stash/" + entry.entryId);
    }
  }
  return { equipment: equipment.sort(), quantities: canonical(quantities), locations,
    money: save["0"][2], kpoints: save["0"][9] };
}

function assertOwnershipConserved(before, after) {
  const left = ownedAssets(before), right = ownedAssets(after);
  assert.deepEqual(right.equipment, left.equipment, "owned equipment instance changed/lost/duplicated across custody or stash");
  assert.deepEqual(right.quantities, left.quantities, "owned stack quantity changed across transfer");
  assert.equal(right.money, left.money); assert.equal(right.kpoints, left.kpoints);
  assert.deepEqual(after.shop && after.shop.商城已购买物品, before.shop && before.shop.商城已购买物品,
    "unclaimed shop rights changed outside this transfer audit");
  assert.deepEqual(after.ext?.rewardInbox?.legacy, before.ext?.rewardInbox?.legacy,
    "legacy reward rights changed outside this transfer audit");
  assert.deepEqual(after.ext?.rewardInbox?.choiceOffers, before.ext?.rewardInbox?.choiceOffers,
    "choice reward rights changed outside this transfer audit");
  return { status: "OWNERSHIP_CONSERVED", equipmentCount: right.equipment.length,
    stackKinds: Object.keys(right.quantities).length,
    limitation: "Does not prove an operation occurred, authority was reconciled, or raw UI responses were valid." };
}

function main(argv) {
  const mode = argv[0], args = {};
  for (let i = 1; i < argv.length; i += 2) {
    assert.ok(["--slot", "--out", "--before", "--after"].includes(argv[i]) && argv[i + 1], "invalid arguments");
    args[argv[i].slice(2)] = argv[i + 1];
  }
  const root = path.resolve(__dirname, "..", "..", "..");
  if (mode === "capture") {
    CloneGuard.assertDedicatedSlot(args.slot);
    assert.ok(process.env.APPDATA && args.out, "capture requires APPDATA and --out under repository tmp/");
    const Observation = require("../lib/launcher-observation");
    Observation.assertExclusiveLauncherProcess(Observation.queryLauncherCoreProcesses(), null);
    const output = path.resolve(args.out), relative = path.relative(path.join(root, "tmp"), output);
    assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative), "output must be under repository tmp/");
    const artifacts = CloneGuard.captureSlotArtifactSet({ root, appData: process.env.APPDATA, slot: args.slot, requireJson: true });
    const observation = { schema: "cfn428.save-observation.v1", evidenceKind: "read_only_save_observation",
      slot: args.slot, artifacts,
      protectedSaves: Generic.captureSaveUniverse(root, process.env.APPDATA, args.slot),
      save: readJson(path.join(root, "saves", args.slot + ".json")) };
    observation.owned = ownedAssets(observation.save);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(observation, null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ status: "CAPTURED", output, slot: args.slot }));
  } else if (mode === "check") {
    assert.ok(args.before && args.after, "check requires --before and --after observations");
    const before = readJson(path.resolve(args.before)), after = readJson(path.resolve(args.after));
    assert.equal(before.schema, "cfn428.save-observation.v1"); assert.equal(after.schema, before.schema);
    assert.equal(after.slot, before.slot);
    CloneGuard.assertDedicatedSlot(before.slot);
    const protectedSaves = Generic.assertSaveUniverseInvariant(before.protectedSaves, after.protectedSaves);
    console.log(JSON.stringify({ ...assertOwnershipConserved(before.save, after.save), protectedSaves }));
  } else throw new Error("usage: audit-save.js capture --slot cf7_agent_... --out tmp/...json | check --before ... --after ...");
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { ownedAssets, assertOwnershipConserved };
