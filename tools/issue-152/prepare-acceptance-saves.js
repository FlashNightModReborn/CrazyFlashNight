"use strict";

// 2026-10-21 验收包冻结。只核对归档种子，不打开当前角色目录。
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const guards = require("../prepare-loot-target-full-save");
const scenarios = [
  { slot: "cf7_agent_152_a28", name: "152A·主线28·有摩托", main: 28, motorcycle: 1 },
  { slot: "cf7_agent_152_b29", name: "152B·主线29·有摩托", main: 29, motorcycle: 1 },
  { slot: "cf7_agent_152_c68", name: "152C·主线68·有摩托", main: 68, motorcycle: 1 },
  { slot: "cf7_agent_152_d69", name: "152D·主线69·有摩托", main: 69, motorcycle: 1 },
  { slot: "cf7_agent_152_e69", name: "152E·主线69·无载具", main: 69, motorcycle: 0 }
];
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex").toUpperCase();

function assertFixture(data, scenario) {
  assert(guards.isValidSaveData(data), "不符合现有 3.0 存档形状");
  assert.equal(data["0"][0], scenario.name);
  assert.equal(data["0"][2], 500000);
  assert.equal(data["0"][9], 1000);
  assert.equal(data["3"], scenario.main);
  assert.equal(data.tasks.task_chains_progress["主线"], scenario.main);
  assert.equal(data.tasks.tasks_finished["21"], 1, "书架历险需完成任务 21");
  assert.equal(data.tasks.tasks_finished["28"] === 1, scenario.main >= 29);
  assert.equal(data.tasks.tasks_finished["68"] === 1, scenario.main >= 69);
  assert.equal(data.infrastructure["摩托车"], scenario.motorcycle);
  assert.equal(data.infrastructure["自行车"], 0);
  assert.equal(data.infrastructure["越野车"], 0);
  assert.equal(Object.keys(data.inventory["背包"]).length, 0);
  assert.equal(Object.keys(data.collection["材料"]).length, 0);
  assert.equal(data.collection["情报"]["黑龙令"], 4);
  assert(data["5"].some(row => row[0] === "解密" && row[1] >= 5 && row[4] === true), "Lee 第五页需启用5级解密");
  assert.deepEqual(data.ext, {});
  assert.deepEqual(data.tasks.tasks_to_do, []);
  assert(!data["5"].some(row => row[0] === "口才" && row[4] === true), "验收余额按无口才折扣计算");
}

function readArchive(file) {
  const stat = fs.lstatSync(file);
  assert(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= 16 * 1024 * 1024
    && fs.realpathSync.native(file) === file, "归档必须是独立普通文件");
  const bytes = fs.readFileSync(file);
  return { hash: sha(bytes), data: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
}

function verify(bundle) {
  const { data: manifest } = readArchive(path.join(bundle, "manifest.json"));
  assert.equal(manifest.schema, "issue152-human-acceptance.v1");
  assert.equal(manifest.candidate, "tmp/runtime-candidates/v2/c-issue152-20261021");
  assert.deepEqual(manifest.slots.map(entry => entry.slot), scenarios.map(entry => entry.slot));
  const slots = scenarios.map((scenario, index) => {
    const { hash, data } = readArchive(path.join(bundle, "seeds", scenario.slot + ".json"));
    assert.equal(hash, manifest.slots[index].sha256, "冻结种子变动");
    assert(!Object.hasOwn(data, "_store"), "现行绑定存档不能替代冻结种子");
    assertFixture(data, scenario);
    return { slot: scenario.slot, sha256: hash };
  });
  return { success: true, scope: "archived_seeds_only", currentSlotsInspected: false, slots };
}

if (require.main === module) {
  try {
    assert.deepEqual(process.argv.slice(2), ["--verify"], "冻结包只支持 --verify，已停用 --prepare");
    console.log(JSON.stringify(verify(path.resolve(__dirname, "../../tmp/issue-152-acceptance"))));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { verify, scenarios };
