"use strict";

// 只生成斗兽用例，不启动游戏、不写存档。由官方 Worker 负责封存与执行。
const assert = require("node:assert/strict");
const units = require("../../data/units/units.json");
const { normalizeManifest } = require("../arena-calibration/lib/arena-calibration-core");
const types = Object.freeze({ h: "黑铁会.黑铁", m: "天网.猎杀摩托", s: "天网.T7T蜘蛛机甲" });
const distance = [600, 480, 720, 540, 660];
const core = ["mvh", "mmvh", "svh", "mmvs", "msvh", "mmsvh"];
const roster = Object.fromEntries(Object.entries(types).map(([k, key]) => {
  const rows = units.filter(unit => unit.key === key);
  assert.equal(rows.length, 1, key);
  return [k, "兵种" + rows[0].id];
}));

function unit(code, side, slot, mode) {
  const item = {
    type: roster[code],
    level: code === "h" && mode === "story" ? 37 : 35,
    sourceId: [code, side, slot].join("-")
  };
  if (code === "h" && mode === "plain") item.parameters = { 伤害类型: "物理" };
  return item;
}

// 距离按换边对轮换。默认一组 40 场，每个距离各 4 次正向和 4 次反向。
function plan(groups, sourceBindings = [], timeoutFrames = 3600) {
  return groups.flatMap(({ lineup, runs = 40, mode = "final", fixedDistance }, index) => {
    assert.ok(core.includes(lineup), "未知对局 " + lineup);
    assert.ok(Number.isSafeInteger(runs) && runs > 0 && runs % 2 === 0);
    assert.ok(["final", "story", "plain"].includes(mode));
    if (mode !== "final") assert.ok(lineup.endsWith("vh"));
    if (fixedDistance !== undefined) assert.ok(Number.isSafeInteger(fixedDistance) && fixedDistance > 0);
    const pair = lineup.split("v").map((list, side) =>
      Array.from(list, (code, slot) => unit(code, side, slot, mode)));
    return Array.from({ length: runs }, (_, i) => {
      const front = i % 2 === 0;
      return {
        caseId: "g" + index + "-" + lineup + "-" + i,
        repeat: 1, timeoutFrames,
        spawnDistance: fixedDistance ?? distance[Math.floor(i / 2) % distance.length],
        blueRoster: front ? pair[0] : pair[1],
        redRoster: front ? pair[1] : pair[0],
        tags: ["tnmotion", lineup, mode],
        plannerReason: "深入禁区双向换边，记录起距、阵容与变体，保留超时和中断",
        authorityContext: { lineup, front, mode, sourceBindings }
      };
    });
  });
}

function check() {
  const rows = plan(core.map(lineup => ({ lineup })));
  assert.equal(rows.length, 240);
  for (const lineup of core) {
    for (const d of distance) {
      const matches = rows.filter(c => c.authorityContext.lineup === lineup && c.spawnDistance === d);
      assert.equal(matches.length, 8);
      for (let i = 0; i < matches.length; i += 2) {
        assert.deepEqual(matches[i].blueRoster, matches[i + 1].redRoster);
        assert.deepEqual(matches[i].redRoster, matches[i + 1].blueRoster);
      }
    }
  }
  const extra = plan(["plain", "story"].map(mode => ({ lineup: "mmvh", runs: 2, mode })));
  const manifest = normalizeManifest({ batchId: "deep-zone-check", cases: extra, repeat: 1, timeoutFrames: 3600 });
  const [a, b, c, d] = manifest.cases;
  assert.equal(a.redRoster[0].parameters.伤害类型, "物理");
  assert.equal(b.blueRoster[0].parameters.伤害类型, "物理");
  assert.equal(c.redRoster[0].level, 37);
  assert.equal(d.blueRoster[0].level, 37);
  assert.equal(c.blueRoster[0].level, 35);
  assert.ok(!c.redRoster[0].parameters?.伤害类型);
  console.log("已核对 240 场核心对局的阵容、起距、换边及黑铁对照参数。");
}

if (require.main === module) check();
module.exports = { core, plan };
