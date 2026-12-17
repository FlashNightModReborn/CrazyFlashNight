"use strict";

// 只生成当前项目的标定清单，不选择运行时、不启动游戏、不创建存档。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { parseArgs } = require("node:util");
const { normalizeManifest, sha256OfValue } = require("./lib/arena-calibration-core");
const { verifyManifestIntegrity } = require("./lib/gate-f-campaign");

const root = path.resolve(__dirname, "../..");
const load = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8").replace(/^\uFEFF/, ""));
const slots = {
  头部装备: "head",
  上装装备: "body",
  手部装备: "hand",
  下装装备: "leg",
  脚部装备: "foot",
  颈部装备: "neck",
  长枪: "primary",
  手枪: "secondary1",
  手枪2: "secondary2",
  刀: "melee",
  手雷: "grenade",
};
const squad = { boy: [278], king: [279], pig: [277], all: [277, 278, 279] };
const rear = [277, 279, 278];
const recordedHp = { 277: 688, 278: 902, 279: 635 };

// 只改本次陪练清单。相同的单手枪搭配耐打目标，保留两个等级的威力差异。
function singleGlock(unit, level) {
  assert.equal(unit.parameters.手枪, "Glock 18", "feeder loadout drift");
  unit.level = level;
  Object.assign(unit.parameters, {
    手枪2: "",
    长枪: "",
    刀: "",
    手雷: "",
    头部装备: "钛合金61式头部装甲",
    上装装备: "钛合金61式胸甲",
    手部装备: "钛合金61式手甲",
    下装装备: "钛合金61式腿甲",
    脚部装备: "钛合金61式装甲鞋",
  });
}
function unique(data, id) {
  const matches = data.filter((row) => row.id === id);
  assert.equal(matches.length, 1, "missing or ambiguous definition " + id);
  return matches[0];
}
// 从核验通过的历史条件直接生成复测清单。重放输入，不复制上一局的生命、冷却、结果或运行身份。
// 同一条件若多次入选则提高重复数。避免同批出现多个无法唯一配对的对照。回执中仍保留原始局号。
function retestCases(priority, batches, repeat, profile = "retest") {
  assert(priority.retest.length > 0, "no separable firing decisions in the supplied receipts");
  const lookup = new Map(batches.map((b) => [b.batch, b]));
  const groups = new Map();
  for (const pick of priority.retest) {
    const [batch] = pick.run.split("/");
    const src = lookup.get(batch);
    assert(
      src &&
        src.manifest.batchId === batch &&
        src.manifest.arenaMode === "calibration" &&
        src.manifest.blueBench === null
    );
    const take = (run, caseId, arm) => {
      const team = src.teams.filter((t) => t.side === pick.side && t.run === run && t.caseId === caseId);
      assert.equal(team.length, 1, "missing selected trial");
      const t = team[0];
      assert(t.arm === arm && t.drivers.split("+").every((v) => v === "auto"));
      const c = src.manifest.cases.find((v) => v.caseId === caseId);
      assert(c && c.spawnDistance === t.requestedDistance && t.distance >= 360 && t.distance <= 750);
      const normalized = (units) => units.map(({ sourceId, ...u }) => u);
      return {
        pair: t.pair,
        config: {
          timeoutFrames: c.timeoutFrames,
          spawnDistance: t.distance,
          blueFormation: c.blueFormation,
          redFormation: c.redFormation,
          formationSpacing: c.formationSpacing,
          blueRoster: normalized(c.blueRoster),
          redRoster: normalized(c.redRoster),
        },
      };
    };
    const a = take(pick.referenceRun, pick.control, "legacy"),
      b = take(pick.run, pick.caseId, "budget");
    assert.equal(a.pair, b.pair, "different pressure controls");
    const key = sha256OfValue([pick.side, a.config, b.config]);
    if (!groups.has(key)) groups.set(key, { side: pick.side, ctrl: a.config, test: b.config, runs: [] });
    groups.get(key).runs.push(pick.run);
  }
  const cases = [];
  let index = 0;
  for (const g of groups.values()) {
    const prefix = "rt" + String(++index).padStart(3, "0");
    const order = g.side === "blue" ? ["budget", "legacy"] : ["legacy", "budget"];
    for (const arm of order) {
      const origin = arm === "budget" ? g.test : g.ctrl,
        caseId = prefix + "-" + arm;
      const team = (side) =>
        origin[side + "Roster"].map((u, i) => ({
          ...u,
          sourceId: caseId + "-" + side + (i + 1) + "-u" + u.type.slice(2),
        }));
      cases.push({
        ...origin,
        caseId,
        blueRoster: team("blue"),
        redRoster: team("red"),
        repeat: repeat * g.runs.length,
        tags: ["humanoid", profile],
        plannerReason: "Observed divergence: " + g.runs.join(", "),
      });
    }
  }
  return cases;
}
function plan({ batch, profile = "quick", distance, repeat = 1, evidence = [], formation }) {
  assert(/^[a-z0-9][a-z0-9_-]{0,54}$/.test(batch || ""), "provide a new --batch id");
  assert(
    [
      "quick",
      "matrix",
      "pulse",
      "safety",
      "auto",
      "holdout",
      "mixed",
      "motion",
      "lane",
      "track",
      "opener",
      "squad",
      "coordination",
      "glock",
      "reach",
      "caution",
      "retest",
      "steady-retest",
    ].includes(profile),
    "unsupported profile"
  );
  assert(Number.isInteger(repeat) && repeat >= 1 && repeat <= 100, "repeat must be 1..100");
  // 以 ArenaCalibrationService 的场地与出生边距为准。不能把夹取到同一落点的条件当成多个尺度。
  if (distance !== undefined)
    assert(
      Number.isInteger(distance) && distance >= 360 && distance <= 750,
      "distance must be 360..750 in the current calibration arena"
    );
  const units = load("data/units/units.json"),
    mercs = load("data/merc/mercenaries.json");
  const buildCommit = execFileSync("git", ["-C", root, "rev-parse", "--verify", "HEAD"], {
    encoding: "utf8",
    windowsHide: true,
  }).trim();
  assert.equal(unique(units, 26).spritename, "主角-男");
  if (formation !== undefined)
    assert(
      ["squad", "coordination"].includes(profile) && ["line", "column", "wedge"].includes(formation),
      "formation requires a team comparison"
    );
  const cases = [];
  assert(
    Array.isArray(evidence) && ["retest", "steady-retest"].includes(profile) === (evidence.length > 0),
    "provide evidence only for retest or steady-retest"
  );
  function append(key, subject, arm, blue, range, limit, uid, driver, hp, trial, teamRoute = null) {
    const caseId = key + "-" + arm + "-" + (blue ? "m" : "n");
    function feeder(id, input, index) {
      const m = unique(mercs, id);
      const p = {
        名字: m.name,
        身高: m.height,
        脸型: m.face,
        发型: m.hair,
        性别: m.gender,
        用户ID: m.id,
        aiPressureRole: "opponent",
        aiPressureArm: "budget",
      };
      if (input !== "auto") p.aiPressureInput = input;
      for (const [slot, name] of Object.entries(slots)) p[slot] = m.equipment[name] || "";
      return {
        type: "兵种26",
        sourceId: caseId + (blue ? "-red" : "-blue") + index + "-u26",
        level: 30,
        parameters: p,
      };
    }
    const feed = [feeder(uid, driver, 1)];
    if (profile === "mixed") feed.push(feeder(5557, "pulse", 2));
    function autonomousCarrier() {
      const u = feeder(subject, "auto", 1);
      u.sourceId = caseId + (blue ? "-blue1-u26" : "-red1-u26");
      u.level = unique(mercs, subject).level;
      Object.assign(u.parameters, { aiPressureArm: arm, aiMotionStage: trial.stage, aiMotionPolicy: trial.policy });
      return u;
    }
    const team = trial
      ? [autonomousCarrier()]
      : (subject === "rear" ? rear : squad[subject]).map((id, i) => {
          const npc = unique(units, id);
          assert(
            npc.spritename === "主角-男" && npc.NPC === false && npc.is_hostile && npc.level === 60,
            "challenge roster drift"
          );
          return {
            type: "兵种" + id,
            level: npc.level,
            sourceId: caseId + (blue ? "-blue" : "-red") + (i + 1) + "-u" + id,
            parameters: {
              aiPressureArm: arm,
              ...(teamRoute ? { aiMotionStage: "lane", aiMotionPolicy: teamRoute } : {}),
            },
            ...(hp ? { hpPermille: typeof hp === "number" ? hp : hp[id] } : {}),
          };
        });
    cases.push({
      caseId,
      blueRoster: blue ? team : feed,
      redRoster: blue ? feed : team,
      repeat,
      timeoutFrames: limit,
      spawnDistance: distance ?? range,
      blueFormation: blue && formation ? formation : "line",
      redFormation: !blue && formation ? formation : "line",
      formationSpacing: subject === "rear" ? 90 : 54,
      tags: ["humanoid", profile],
      plannerReason: profile === "reach" ? "Observe equipped gun and actual first shot" : "Paired pressure comparison",
    });
    return feed[0];
  }
  if (profile === "retest" || profile === "steady-retest") {
    assert.equal(distance, undefined, "retests preserve observed distances");
    const { readBatch, summarize } = require("./report-humanoid-ai");
    const closed = evidence.map(readBatch);
    assert(
      closed.every((b) => b.batch !== batch),
      "use a fresh batch id"
    );
    const report = summarize(closed);
    const priority = profile === "retest" ? report.priority : report.steadyPriority;
    cases.push(...retestCases(priority, closed, repeat, profile));
  } else if (profile === "caution") {
    for (const [id, range] of [
      [5557, 730],
      [265, 695],
    ])
      for (const blue of [false, true]) {
        const order = ["watch", "arc", "live"];
        for (const policy of blue ? order.reverse() : order)
          append("guard" + id + policy, 255, "budget", blue, range, 510, id, "hold", undefined, {
            policy,
            stage: "lane",
          });
      }
  } else if (profile === "glock") {
    for (const level of [30, 99])
      for (const driver of ["hold", "track"])
        for (const blue of [false, true]) {
          const order = ["legacy", "budget", "live"];
          for (const route of blue ? order.reverse() : order) {
            const feed = append(
              "g" + level + driver + route, "rear", route === "legacy" ? "legacy" : "budget",
              blue, 720, 300, 5524, driver, recordedHp, undefined, route === "live" ? "live" : null
            );
            singleGlock(feed, level);
          }
        }
  } else if (profile === "reach") {
    assert.equal(distance, undefined, "reach uses fixed firing boundaries");
    for (const id of [5556, 5561, 5629, 5569, 5571, 5634, 5651]) {
      const feed = append("gun" + id, id, "budget", false, 750, 145, 5524, "idle", undefined, {
        policy: "live", stage: "lane",
      });
      singleGlock(feed, 99);
    }
    for (const gap of [600, 601, 750]) {
      singleGlock(append("boy" + gap, "boy", "budget", false, gap, 155, 5524, "idle", undefined, undefined, "live"), 99);
    }
    // 场地锚点最高 750。后排两次间隔 90，实测出生横距另由报告核对。
    for (const [gap, blue] of [[719, false], [720, false], [721, false], [720, true]]) {
      singleGlock(append("rear" + (gap + 180), "rear", "budget", blue, gap, 156, 5524, "idle", recordedHp, undefined, "live"), 99);
    }
  } else if (profile === "squad" || profile === "coordination") {
    for (const driver of ["hold", "track"])
      for (const blue of [false, true]) {
        const order =
          profile === "coordination" ? ["legacy", "budget", "solo", "live"] : ["legacy", "budget", "live"];
        for (const route of blue ? order.reverse() : order)
          append(
            "squad" + driver + route,
            "all",
            route === "legacy" ? "legacy" : "budget",
            blue,
            625,
            540,
            5524,
            driver,
            undefined,
            undefined,
            ["live", "solo"].includes(route) ? route : null
          );
      }
  } else if (profile === "opener") {
    for (const id of [5587, 5596, 255, 5635])
      for (const driver of ["hold", "track"])
        for (const blue of [false, true])
          for (const policy of blue ? ["live", "watch"] : ["watch", "live"])
            append("o" + id + driver + policy, id, "budget", blue, 625, 510, 5524, driver, undefined, {
              policy,
              stage: "lane",
            });
  } else if (profile === "lane" || profile === "track") {
    for (const id of [5587, 5596, 255, 5635])
      for (const blue of [false, true]) {
        const order = ["watch", "step", "arc", "late", "wide"];
        for (const policy of blue ? order.reverse() : order)
          append(
            "z" + id + policy,
            id,
            "budget",
            blue,
            715,
            510,
            5524,
            profile === "track" ? "track" : "hold",
            undefined,
            { policy, stage: "lane" }
          );
      }
  } else if (profile === "motion") {
    for (const id of [5587, 5596])
      for (const stage of ["evade", "approach", "entry"])
        for (const blue of [false, true]) {
          // 既有斜退对照先保留旧退意，接近和临门错步使用当前预算。反转试验顺序。
          const policies = stage === "evade" ? ["watch", "side", "press"] : ["watch", "back", "side", "press"];
          for (const policy of blue ? policies.reverse() : policies)
            append(
              "m" + id + stage + policy,
              id,
              stage === "evade" ? "legacy" : "budget",
              blue,
              680,
              520,
              5524,
              "hold",
              undefined,
              { policy, stage }
            );
        }
  } else if (profile === "mixed") {
    for (const [key, id, range, limit] of [
      ["mix", "boy", 640, 510],
      ["multi", "all", 750, 540],
    ])
      for (const blue of [false, true])
        for (const mode of blue ? ["budget", "snapshot", "legacy"] : ["legacy", "snapshot", "budget"])
          append(key, id, mode, blue, range, limit, 5524, "hold");
  } else if (profile === "quick") {
    for (const [id, blue, range] of [
      ["boy", false, 470],
      ["pig", true, 720],
      ["all", false, 750],
    ])
      for (const arm of blue ? ["budget", "legacy"] : ["legacy", "budget"])
        append(id, id, arm, blue, range, 360, 5524, "hold");
  } else {
    const profiles =
      profile === "safety"
        ? [
            ["lowboy", "boy", 470, 5524, 560],
            ["lowking", "king", 470, 5524, 680],
            ["lowpig", "pig", 470, 5524, 480],
            ["heavy", "boy", 700, 265],
            ["split", "boy", 750, 5557],
            ["crit", "king", 650, 5520],
          ]
        : Object.keys(squad).map((id) => [
            id,
            id,
            profile === "pulse" ? 575 : profile === "holdout" ? 640 : profile === "auto" ? 460 : 470,
            profile === "holdout" ? 23248 : 5524,
          ]);
    const arms = profile === "matrix" ? ["legacy", "budget", "respond", "full"] : ["legacy", "budget"];
    for (const [key, id, d, uid, hp] of profiles)
      for (const blue of [false, true])
        for (const arm of blue ? arms.slice().reverse() : arms)
          append(
            key,
            id,
            arm,
            blue,
            d,
            profile === "safety" ? 360 : profile === "holdout" ? 520 : profile === "auto" ? 390 : 540,
            uid,
            profile === "pulse" ? "pulse" : profile === "auto" ? "auto" : "hold",
            hp
          );
  }
  assert(
    cases.every((c) => c.spawnDistance >= 360 && c.spawnDistance <= 750),
    "profile would clip the spawn distance"
  );
  const manifest = normalizeManifest({
    batchId: batch,
    buildCommit,
    planner: { name: "humanoid-pressure", version: 1 },
    arenaMode: "calibration",
    repeat,
    timeoutFrames: 540,
    blueBench: null,
    cases,
  });
  verifyManifestIntegrity(manifest, "Humanoid pressure");
  return manifest;
}
if (require.main === module) {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      batch: { type: "string" },
      profile: { type: "string" },
      distance: { type: "string" },
      repeat: { type: "string" },
      formation: { type: "string" },
    },
  });
  if (o.distance !== undefined) o.distance = Number(o.distance);
  if (o.repeat !== undefined) o.repeat = Number(o.repeat);
  console.log(JSON.stringify(plan({ ...o, evidence: positionals }), null, 2));
}
module.exports = { plan, retestCases };
