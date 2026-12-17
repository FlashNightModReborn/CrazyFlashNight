"use strict";

// 仅离线读取已经完成的标定回执。没有启动游戏、修改装备或修改测试输入的能力。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { sha256Bytes } = require("./lib/immutable-evidence");
const { validateRawRows } = require("./run-worker-shard");
const { sha256OfValue } = require("./lib/arena-calibration-core");
const causes =
  "light steady stagger health source damage control partial unknown other pinned stale defense special critical hook chain attribute poison recentHazard".split(
    " "
  );
const { decode, windows, movement, healthWindow, routeComparison } = require("./lib/humanoid-observations");
const sum = (list, key) => list.reduce((n, v) => n + v[key], 0);

function validateActor(a, p, level, state) {
  assert.equal(a.arm, p.aiPressureArm);
  assert.equal(a.driver, p.aiPressureInput || "auto");
  assert.equal(a.merc, p.aiPressureRole === "opponent");
  if (p.名字 !== undefined) assert.equal(a.actor, p.名字, "actor name changed at spawn");
  assert(state.cooldownsClear && state.definitionSignature, "skill state incomplete");
  if (a.ticks) {
    let seed = level;
    for (let i = 0; i < a.actor.length; i++) seed = (seed * 31 + a.actor.charCodeAt(i)) & 0x7fffffff;
    assert.equal(a.seed, seed);
  }
  assert.equal(
    a.warnings,
    causes.reduce((n, k) => n + (a[k] ?? 0), 0)
  );
  const steady = a.steady ?? 0;
  const observed = a.steadyScans ?? [];
  assert.equal(steady, observed.length + (a.omittedSteady ?? 0));
  assert(a.warnings <= a.events && a.light + steady >= a.held && a.light >= a.responded);
  let previous = -1;
  for (const q of observed) {
    assert(q.length === 15 && q.every((x) => Number.isSafeInteger(x) && x >= 0));
    assert(q[0] >= previous && q[1] >= 1 && q[1] <= 10 && q[3] >= 560000 && q[4] <= 40000);
    assert(q[5] <= 20000 && q[5] <= q[6] && q[6] <= 140000 && q[7] <= 650000);
    assert(q[5] <= q[3] * 0.03 + 1 && q[6] <= q[3] * 0.22 + 1);
    assert(q[13] <= q[12] && q[12] <= q[6] && q[12] - q[13] / 2 <= 45001);
    assert(q[10] <= q[9] && q[14] <= 1000000);
    if (a.arm === "legacy" || a.arm === "respond") assert.equal(q[10], q[9]);
    else assert(Math.abs(q[10] - Math.max(0, Math.min(q[9], 210000 - 0.1 * q[14] - q[8]))) <= 2);
    previous = q[0];
  }
  if (a.rejoined !== undefined || a.firstRejoin !== undefined) {
    assert(Number.isSafeInteger(a.rejoined) && a.rejoined >= 0 && a.rejoined <= a.enter);
    assert(Number.isSafeInteger(a.firstRejoin) && a.firstRejoin >= 0);
    assert.equal(a.firstRejoin === 0, a.rejoined === 0);
  }
  if (a.reloadGaps !== undefined || a.omittedReloadGaps !== undefined) {
    assert(Array.isArray(a.reloadGaps) && a.reloadGaps.length <= 16);
    assert(Number.isSafeInteger(a.omittedReloadGaps) && a.omittedReloadGaps >= 0);
    let prior = -1;
    for (const gap of a.reloadGaps) {
      assert(gap.length === 2 && gap.every(Number.isSafeInteger) && gap[0] >= 0 && gap[0] >= prior && gap[1] > 0);
      prior = gap[0];
    }
  }
  if (a.fireWindows && a.driver === "auto") {
    let n = a.unobservedFire;
    let first = -1;
    for (const [frame, mode, gun, reach, dx, dz, band, count] of a.fireWindows) {
      assert(frame >= first && mode && gun && count > 0 && reach > 0 && dz >= 0);
      assert(band === 0 ? dx <= 600 : band === 1 ? dx >= 600 && dx <= 900 : band === 2 && dx >= 900);
      if (reach === 900) assert.equal(mode, "长枪");
      first = frame;
      n += count;
    }
    assert.equal(n, a.fires);
  }
  for (const [start, , , , , active] of a.preparations ?? []) assert(active === -1 || active === -2 || active >= start);
  assert(a.kept <= a.continueChecks && a.avoidedCrossings <= a.warningCrossings && a.warningCrossings <= a.light);
  assert.equal(a.light, a.scans.length + a.omittedScans);
  if (a.spacingBlocks) {
    assert(a.spacingChecks >= a.spacingValid && a.spacingValid >= a.spacing);
    assert.equal(a.spacingValid, a.spacing + Object.values(a.spacingBlocks).reduce((sum, value) => sum + value, 0));
    if (a.arm !== "spacing") assert.equal(a.spacingChecks, 0);
  }
  if (["legacy", "budget", "snapshot", "spacing"].includes(a.arm)) assert.equal(a.responded, 0);
  if (["legacy", "respond"].includes(a.arm)) assert.equal(a.held, 0);
  let last = -1,
    responses = 0;
  for (const q of a.scans) {
    assert(q.length === 14 && q.every((x) => Number.isSafeInteger(x) && x >= 0));
    assert(q[0] >= last && q[1] >= 1 && q[1] <= 32 && q[3] >= 720000 && q[4] <= 40000);
    assert(q[5] <= 12000 && q[6] <= 35000 && q[5] <= q[6] && q[7] <= 650000);
    assert(q[9] >= q[10] && q[12] <= 1);
    last = q[0];
    responses += q[12];
  }
  assert(responses <= a.responded && a.responded - responses <= a.omittedScans);
}

// 旧式无人值守入口与隔离 Worker 使用相同的实战 JSONL、不同的回执。
// 只接收有完整材料指纹的计算对照。无画面探针不能作为 Worker 呈现证据。
function checkProofKind(rec) {
  if (rec.schema === "arena-worker.shard-receipt.v1") {
    assert(rec.executionMode === "arena_worker" && rec.evidenceKind === "worker_live_execution");
    return;
  }
  assert.equal(rec.schema, "cf7.humanoid-unattended-evidence.v1");
  assert(rec.executionMode === "arena_unattended" && rec.evidenceKind === "no_wgc_gameplay");
  assert.equal(rec.workerId, "guardian");
  assert(rec.entryConfirmed === true && rec.transportPoisoned === false && rec.wgcPresented === false);
  assert(rec.runtimeIdentity.verified && rec.independentSaveCheck.unchanged === true);
  const scan = rec.independentSaveCheck;
  assert(Number.isSafeInteger(scan.nonAgentFiles) && scan.nonAgentFiles > 0);
  assert(
    (scan.wideClean === true && scan.timestampOnly === false) ||
      (scan.timestampOnly === true && scan.wideClean === false && scan.markerVersion === 1)
  );
  // 端口撤销与进程退出可能不同步。两个进程的最终检查必须独立完成。
  assert(typeof rec.shutdown.stoppedAtPortCheck === "boolean" && rec.shutdown.processCheckAfterExit === true);
  assert(rec.shutdown.hostExited === true && rec.shutdown.flashExited === true);
  assert.equal(rec.finalClosure, rec.resourceClosure.closureHash);
  for (const digest of [rec.finalClosure, rec.unattendedSha256, rec.beforeSha256, rec.afterSha256]) {
    assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  }
}

// 以回执和双方全部出生坐标确定实际阵型。保留原请求值，防止早期越界清单被误读成不同实距。
function spawnAudit(row, entry) {
  const requested = entry.spawnDistance;
  const actual = row.spawnDistance;
  assert.equal(row.requestedSpawnDistance, requested, "spawn request mismatch");
  assert(Number.isSafeInteger(actual) && actual > 0 && Number.isFinite(row.redX) && Number.isFinite(row.blueX));
  assert.equal(Math.round(row.redX - row.blueX), actual, "spawn anchors disagree");
  const sidePoints = (side) => {
    const points = row[side + "SpawnPositions"];
    assert(points.length > 0 && points.length === entry[side + "Roster"].length);
    assert.equal(row[side + "Formation"], entry[side + "Formation"]);
    return points.map((p, index) => {
      assert(p.side === side && p.index === index && Number.isFinite(p.x) && Number.isFinite(p.y));
      return [p.x, p.y];
    });
  };
  const blue = sidePoints("blue"),
    red = sidePoints("red");
  const gaps = blue.flatMap(([x]) => red.map(([u]) => Math.abs(u - x)));
  const nearestX = Math.min(...gaps),
    farthestX = Math.max(...gaps);
  if (entry.redFormation === "line" && entry.blueFormation === "line") {
    assert.equal(blue[0][0], Math.round(row.blueX));
    assert.equal(red[0][0], Math.round(row.redX));
    assert.equal(nearestX, actual, "front rows disagree with spawn distance");
  }
  return { requested, actual, clipped: requested !== actual, nearestX, farthestX, blue, red };
}

function readBatch(folder) {
  const get = (name) => fs.readFileSync(path.join(folder, name));
  const manifestBytes = get("manifest.json"),
    bytes = get("results.jsonl");
  const rec = JSON.parse(get("receipt.json").toString("utf8"));
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  checkProofKind(rec);
  assert(rec.status === "completed" && !rec.errors.length && rec.resourcesUnchanged && rec.runtimeUnchanged);
  assert(rec.runtimeIdentity.verified && rec.runtimeIdentity.runtimeMode === "isolated_candidate");
  assert(rec.saveProtection.unchanged && rec.shutdown.hostExited && rec.shutdown.flashExited);
  assert.equal(rec.manifestSha256, sha256Bytes(manifestBytes));
  assert.equal(rec.resultSha256, sha256Bytes(bytes));
  assert.equal(rec.manifestHash, manifest.manifestHash);
  const rows = validateRawRows(bytes, manifest, rec, true);
  assert.equal(rows.length, rec.expectedRunCount);
  assert.equal(rows.length, rec.rows);
  const cases = new Map(manifest.cases.map((v) => [v.caseId, v]));
  const audits = [],
    teams = [],
    observed = [],
    spawns = new Map();
  for (const row of rows) {
    assert(
      ["finished", "timeout"].includes(row.status) && !row.errors.length,
      "technical rows must be reviewed first"
    );
    const entry = cases.get(row.caseId);
    const spawn = spawnAudit(row, entry);
    const key = sha256OfValue(spawn);
    const count = spawns.get(key) ?? { ...spawn, runs: 0 };
    count.runs++;
    spawns.set(key, count);
    // runId 只在当前批次内唯一。相同 caseId 的复测必须单独保留。
    const run = row.batchId + "/" + row.runId;
    const sides = {};
    for (const side of ["red", "blue"]) {
      const result = row[side + "UnitResults"];
      const roster = entry[side + "Roster"];
      sides[side] = roster.map((u) => {
        const same = (x) => x.sourceId === u.sourceId;
        const skills = row.skillStateAudit[side].filter(same),
          units = result.filter(same);
        assert.equal(skills.length, 1);
        assert.equal(units.length, 1);
        const skill = skills[0],
          unit = units[0],
          a = skill.pressure;
        assert(
          skill.observed && a && skill.unit === u.type && unit.level === u.level,
          "use explicit humanoid arms on both sides"
        );
        validateActor(a, u.parameters, u.level, skill.state);
        const frame = decode(a);
        assert(frame.length + a.omittedFrames <= row.frames);
        const { scans, steadyScans, tape, motion, hpFrames, hpTrail, ...summary } = a;
        const early = healthWindow(a, frame);
        if (early) summary.openingHP = early;
        const direction = movement(a, u.parameters, frame);
        if (direction) summary.motion = direction;
        const metadata = {
          batch: row.batchId,
          run,
          caseId: entry.caseId,
          side,
          sourceId: u.sourceId,
          type: u.type,
          level: u.level,
          maxHp: unit.startMaxHp,
          remain: unit.remainHp,
          alive: unit.alive,
          skills: sha256OfValue(skill.state.definitionSignature),
        };
        audits.push({ ...metadata, ...summary });
        if (a.driver === "auto")
          observed.push({
            arm: a.arm, run, side, source: u.sourceId, scans, omitted: a.omittedScans,
            steadyScans, omittedSteady: a.omittedSteady,
          });
        return { frame, a, metadata, u, summary };
      });
    }
    for (const side of ["red", "blue"]) {
      const self = sides[side],
        opp = sides[side === "red" ? "blue" : "red"];
      const cards = self.map((x) => x.a);
      const arm = [...new Set(cards.map((a) => a.arm))].join("/");
      const result = windows(
        self.map((x) => x.frame),
        opp.map((x) => x.frame)
      );
      const counts = {};
      for (const name of [
        "ticks",
        "retreat",
        "enter",
        "instances",
        "hits",
        "fires",
        "warnings",
        "events",
        "light",
        "held",
        "responded",
        "warningCrossings",
        "avoidedCrossings",
        "repeated",
        "cover",
        "coverBlocked",
        "coverReleased",
        "continueChecks",
        "kept",
        "sustained",
        "omittedFrames",
        "omittedScans",
      ])
        counts[name] = sum(cards, name);
      counts.steady = cards.reduce((n, a) => n + (a.steady ?? 0), 0);
      const strip = ({ metadata: m, u, a }) => {
        const { aiPressureArm, ...params } = u.parameters;
        return {
          type: m.type,
          level: m.level,
          maxHp: m.maxHp,
          skills: m.skills,
          actor: a.actor,
          seed: a.seed,
          defense: a.def,
          actualMaxHp: a.actualMaxHp,
          params,
          hpPermille: u.hpPermille || 1000,
        };
      };
      // 对手策略、双方出生、人格、装备、技能表、阵营、队列距离和阵型一致才可配对。
      const facts = {
        batch: row.batchId,
        side,
        spawn,
        own: self.map(strip),
        opp: opp.map(strip),
        oppArms: opp.map((x) => x.a.arm),
        repeat: row.repeatIndex,
        spawnDistance: entry.spawnDistance,
        timeout: entry.timeoutFrames,
        blue: entry.blueFormation,
        red: entry.redFormation,
        spacing: entry.formationSpacing,
        closure: rec.resourceClosure.closureHash,
      };
      const pair = sha256OfValue(facts);
      // 走位对照只允许一个主体和一个对手。独立保留双方策略，单独剔除主体的走位选项。
      let route;
      if (self.length === 1 && opp.length === 1 && self[0].summary.motion) {
        const own = facts.own[0];
        const { aiMotionPolicy, ...params } = own.params;
        const key = sha256OfValue({ ...facts, arm, own: [{ ...own, params }] });
        route = {
          key,
          policy: aiMotionPolicy,
          driver: opp[0].a.driver,
          distance: spawn.actual,
          motion: self[0].summary.motion,
          hp: self[0].summary.openingHP,
          otherHP: opp[0].summary.openingHP,
          maxHp: own.maxHp,
          opponentTruncated: opp[0].a.omittedFrames > 0,
        };
      }
      // 队伍用显式 live 清单与同条件的两组纯预警样本对照。不复用一对一的选手配对。
      let liveTeam;
      const routeName = self[0].summary.motion?.policy;
      if (
        self.length > 1 &&
        opp.length === 1 &&
        ["live", "solo"].includes(routeName) &&
        self.every((x) => x.summary.motion?.policy === routeName)
      ) {
        const own = facts.own.map((x) => {
          const { aiMotionPolicy, aiMotionStage, ...params } = x.params;
          return { ...x, params };
        });
        liveTeam = {
          routeName,
          controlKey: sha256OfValue({ ...facts, own }),
          driver: opp[0].a.driver,
          members: self.map((x) => ({
            actor: x.a.actor,
            trials: x.summary.motion.trials,
            changes: x.summary.motion.changes,
            omitted: x.summary.motion.omitted,
            keptLine: x.summary.motion.checks[12] ?? 0,
          })),
        };
      }
      teams.push({
        batch: row.batchId,
        run,
        caseId: entry.caseId,
        side,
        arm,
        pair,
        route,
        liveTeam,
        distance: spawn.actual,
        requestedDistance: spawn.requested,
        actors: cards.map((a) => a.actor).join("+"),
        opponents: opp.map((x) => x.a.actor).join("+"),
        drivers: cards.map((a) => a.driver).join("+"),
        status: row.status,
        winner: row.winner,
        frames: row.frames,
        durationMs: row.durationMs,
        ...counts,
        ...result,
      });
    }
  }
  return {
    batch: rec.batchId,
    executionMode: rec.executionMode,
    sha256: rec.resultSha256,
    closure: rec.resourceClosure.closureHash,
    wallMs: rec.wallDurationMs,
    rows: rows.length,
    teams,
    audits,
    observed,
    spawns: [...spawns.values()],
    manifest,
  };
}

// 在已选实验臂观测到的路径上只做更严格的安全阈值。不能用未中弹或闪避推定可硬吃。
// 相同首次分歧是批次优先级线索，不是后续战斗等价证明。百万分比的舍入边界保留重测。
function screen(records, grid, signatures) {
  return groupThresholds(records, grid, signatures, (choice) => {
    const [minHealth, maxLoss, maxSingle, maxTotal, maxStagger] = choice;
    assert(choice.length === 5 && choice.every(Number.isSafeInteger) && minHealth >= 720000 && minHealth <= 1000000);
    assert(maxLoss > 0 && maxLoss <= 40000 && maxSingle > 0 && maxSingle <= 12000);
    assert(maxTotal > 0 && maxTotal <= 35000 && maxStagger > 0 && maxStagger <= 650000);
    return (q) =>
      (minHealth > 720000 && q[3] <= minHealth) ||
      (maxLoss < 40000 && q[4] >= maxLoss) ||
      (maxSingle < 12000 && q[5] >= maxSingle) ||
      (maxTotal < 35000 && q[6] >= maxTotal) ||
      (maxStagger < 650000 && q[7] >= maxStagger);
  });
}

// 连射按满血折算。只在已放行的样本上收紧，不混入以当前血量为分母的旧网格。
function screenSteady(records, signatures) {
  const samples = records.map((x) => ({ ...x, scans: x.steadyScans ?? [], omitted: x.omittedSteady ?? 0 }));
  const grid = [];
  for (const hp of [560000, 600000, 650000, 720000])
    for (const single of [20000, 15000])
      for (const total of [140000, 90000])
        for (const near of [45000, 30000])
          for (const credit of [50, 25, 0]) grid.push([hp, single, total, near, credit]);
  return groupThresholds(samples, grid, signatures, ([hp, single, total, near, credit]) => (q) =>
    (hp > 560000 && q[3] <= hp) ||
    (single < 20000 && q[5] >= single) ||
    (total < 140000 && q[6] >= total) ||
    ((near < 45000 || (credit < 50 && q[13] > 0)) && q[12] - (q[13] * credit) / 100 >= near - 1)
  );
}

function groupThresholds(records, grid, signatures, reject) {
  const tested = records.filter((x) => x.scans.length);
  const groups = new Map();
  for (const choice of grid) {
    const fails = reject(choice);
    const differences = new Map();
    for (const v of tested) {
      const index = v.scans.findIndex(fails);
      if (index < 0) continue;
      const offset = v.scans[index][0];
      const old = differences.get(v.run);
      const candidate = { offset, source: v.source, index };
      if (!old || offset < old[0].offset) differences.set(v.run, [candidate]);
      else if (offset === old[0].offset) old.push(candidate);
    }
    const fingerprint = sha256OfValue([...differences]);
    if (signatures && !groups.has(fingerprint)) signatures.push(differences);
    const group = groups.get(fingerprint) || {
      fingerprint,
      runs: differences.size,
      choices: [],
      first: [...differences].slice(0, 3),
    };
    group.choices.push(choice);
    groups.set(fingerprint, group);
  }
  return {
    actors: tested.length,
    runs: new Set(tested.map((t) => t.run)).size,
    observed: tested.reduce((n, t) => n + t.scans.length, 0),
    omitted: sum(records, "omitted"),
    sets: grid.length,
    groups: [...groups.values()],
  };
}

// 以现有成对回执的局内用时为成本。只区分已观察到的首个分歧，不外推之后的结果。
function prioritize(pairs, teams, actors, reference, treatment, grid) {
  return selectTrials(pairs, teams, actors, reference, treatment, (rows, keys) => screen(rows, grid, keys));
}

function prioritizeSteady(pairs, teams, actors, reference, treatment) {
  // 缺少连射轨迹的旧回执不能当作已观测且零暴露。
  const rows = actors.map((x) => ({ ...x, omitted: Array.isArray(x.steadyScans) ? x.omittedSteady : 1 }));
  return selectTrials(pairs, teams, rows, reference, treatment, screenSteady);
}

// 每一位代表一对回执。若某个集合无法区分两组参数，它的每个子集也无法区分。
// 只枚举不超过 16 对的小批次，额外空间上限 64 KiB。费用相同时优先选择对数少的集合。
function leastCostTrials(complete, comparisons, splits) {
  const size = 1 << complete.length;
  const misses = new Uint8Array(size);
  for (let k = 0; k < comparisons.length; k++) {
    let blind = 0;
    for (let i = 0; i < complete.length; i++) if (!splits(i, k)) blind |= 1 << i;
    misses[blind] = 1;
  }
  let best = -1, cost = Infinity, count = Infinity;
  // 清除一位总会得到更小的编号。逆序走一遍就能标出所有漏检的集合。
  for (let mask = size - 1; mask >= 0; mask--) {
    let ms = 0, n = 0;
    for (let i = 0; i < complete.length; i++) {
      if (!(mask & (1 << i))) continue;
      if (misses[mask]) misses[mask ^ (1 << i)] = 1;
      else {
        ms += complete[i].durationMs;
        n++;
      }
    }
    if (!misses[mask] && (ms < cost || (ms === cost && n <= count))) {
      best = mask;
      cost = ms;
      count = n;
    }
  }
  assert(best >= 0, "uncovered observed split");
  return [...complete.keys()].filter((i) => best & (1 << i));
}

function greedyTrials(complete, comparisons, splits) {
  const remaining = new Set(comparisons.keys());
  const chosen = [];
  while (remaining.size) {
    let best = null;
    for (let id = 0; id < complete.length; id++) {
      let n = 0;
      for (const k of remaining) if (splits(id, k)) n++;
      const rate = n / complete[id].durationMs;
      if (!best || rate > best.rate || (rate === best.rate && n > best.n)) best = { id, n, rate };
    }
    assert(best && best.n > 0, "uncovered observed split");
    chosen.push(best.id);
    for (const k of remaining) if (splits(best.id, k)) remaining.delete(k);
  }
  // 删去贪心选取过程中后来变得冗余的项。结果不保证全局最小。
  for (let j = chosen.length - 1; j >= 0; j--) {
    const rest = chosen.filter((i) => i !== chosen[j]);
    if (comparisons.every((_, k) => rest.some((i) => splits(i, k)))) chosen.splice(j, 1);
  }
  return chosen;
}

function selectTrials(pairs, teams, actors, reference, treatment, classify) {
  const byRun = new Map(teams.map((t) => [t.side + "/" + t.run, t]));
  const cases = [],
    lookup = new Map();
  for (const p of pairs) {
    if (p.truncated) continue;
    const a = byRun.get(p.side + "/" + p[reference]),
      b = byRun.get(p.side + "/" + p[treatment]);
    if (!a || !b || !(a.durationMs > 0 && b.durationMs > 0)) continue;
    const key = p.side + "/" + p[treatment];
    assert(!lookup.has(key), "ambiguous treatment");
    const c = {
      caseId: b.caseId,
      control: a.caseId,
      run: b.run,
      referenceRun: a.run,
      actor: p.actor,
      side: p.side,
      durationMs: a.durationMs + b.durationMs,
      records: [],
    };
    cases.push(c);
    lookup.set(key, c);
  }
  for (const r of actors) {
    const item = lookup.get(r.side + "/" + r.run);
    if (item) item.records.push(r);
  }
  const complete = cases.filter((c) => c.records.length > 0 && c.records.every((x) => x.omitted === 0));
  if (!complete.length) return { eligible: 0, excluded: pairs.length, retest: [] };
  const signatures = [];
  const observed = classify(complete.flatMap((c) => c.records), signatures);
  const columns = complete.map((c) => signatures.map((s) => JSON.stringify(s.get(c.run) ?? [])));
  const comparisons = [];
  for (let i = 0; i < signatures.length; i++) for (let j = 0; j < i; j++) comparisons.push([i, j]);
  const splits = (id, k) => columns[id][comparisons[k][0]] !== columns[id][comparisons[k][1]];
  const solve = complete.length <= 16 ? leastCostTrials : greedyTrials;
  const chosen = comparisons.length ? solve(complete, comparisons, splits) : [];
  const retest = chosen.map((id) => {
    const { records, ...meta } = complete[id];
    return { ...meta, distinct: new Set(columns[id]).size };
  });
  return {
    eligible: complete.length,
    excluded: pairs.length - complete.length,
    observed: observed.observed,
    sets: observed.sets,
    groups: signatures.length,
    separable: comparisons.length,
    historicMs: sum(complete, "durationMs"),
    selectedMs: sum(retest, "durationMs"),
    retest,
  };
}

function defaultGrid() {
  const grid = [];
  for (const hp of [720000, 800000, 900000])
    for (const loss of [40000, 20000, 10000])
      for (const single of [12000, 6000, 3000])
        for (const all of [35000, 20000, 10000])
          for (const impact of [650000, 450000]) grid.push([hp, loss, single, all, impact]);
  return grid;
}

function teamRoutes(teams, groups) {
  const live = teams.filter((t) => t.liveTeam && t.liveTeam.routeName !== "solo");
  const singles = new Map();
  for (const t of teams) {
    if (t.liveTeam?.routeName !== "solo") continue;
    assert(!singles.has(t.liveTeam.controlKey), "ambiguous solo team");
    singles.set(t.liveTeam.controlKey, t);
  }
  const result = [];
  const seen = new Set();
  for (const t of live) {
    const info = t.liveTeam,
      key = info.controlKey;
    assert(!seen.has(key), "ambiguous live team");
    seen.add(key);
    const pool = groups.get(key) || [];
    const old = pool.filter((q) => q.arm === "legacy"),
      budget = pool.filter((q) => q.arm === "budget");
    if (old.length !== 1 || budget.length !== 1) continue;
    const triple = [old[0], budget[0], t];
    const solo = singles.get(key);
    singles.delete(key);
    result.push({
      key,
      side: t.side,
      distance: t.distance,
      driver: info.driver,
      legacy: old[0].run,
      budget: budget[0].run,
      live: t.run,
      ...(solo ? { solo: solo.run, soloMembers: solo.liveTeam.members } : {}),
      truncated:
        triple.some((v) => v.omittedFrames || v.gaps) ||
        info.members.some((u) => u.omitted) ||
        !!(solo && (solo.omittedFrames || solo.gaps || solo.liveTeam.members.some((u) => u.omitted))),
      entries: triple.map((v) => v.enter),
      firstHit: triple.map((v) => v.firstHit),
      underPressure: triple.map((v) => v.activeActs),
      members: info.members,
    });
  }
  return { unmatched: live.length - result.length + singles.size, triples: result };
}
function summarize(batches, reference = "legacy", treatment = "budget") {
  const allowed = ["legacy", "budget", "respond", "full", "spacing", "snapshot"];
  assert(
    allowed.includes(reference) && allowed.includes(treatment) && reference !== treatment,
    "choose two distinct arms"
  );
  assert(
    batches.length && new Set(batches.map((b) => b.batch)).size === batches.length,
    "duplicate or missing batch"
  );
  assert.equal(new Set(batches.map((b) => b.closure)).size, 1, "separate resource revisions");
  assert.equal(new Set(batches.map((b) => b.executionMode)).size, 1, "separate execution environments");
  const actors = batches.flatMap((b) => b.observed).filter((a) => a.arm === treatment);
  const teams = batches.flatMap((b) => b.teams);
  const byPair = new Map();
  for (const t of teams) {
    if (!t.drivers.split("+").every((d) => d === "auto")) continue;
    const g = byPair.get(t.pair) || [];
    g.push(t);
    byPair.set(t.pair, g);
  }
  const pairs = [];
  for (const [key, g] of byPair) {
    const first = g.filter((t) => t.arm === reference),
      next = g.filter((t) => t.arm === treatment);
    // 同一条件有多轮时按清单批次、重复序号分别复核，不对不唯一的对照擅自配对。
    if (first.length !== 1 || next.length !== 1) continue;
    const a = first[0],
      b = next[0];
    pairs.push({
      key,
      actor: b.actors,
      side: b.side,
      distance: b.distance,
      requestedDistance: b.requestedDistance,
      [reference]: a.run,
      [treatment]: b.run,
      observed: a.ready > 0 && b.ready > 0,
      truncated: !!(a.omittedFrames || b.omittedFrames || a.gaps || b.gaps),
      retreatUpdates: [a.retreat, b.retreat],
      retreatEntries: [a.enter, b.enter],
      longest: [a.longest, b.longest],
      activeWindow: [a.ready, b.ready],
      firstAct: [a.firstAct, b.firstAct],
      firstRange: [a.firstRange, b.firstRange],
      firstHit: [a.firstHit, b.firstHit],
      commits: [a.fires, b.fires],
      instances: [a.instances, b.instances],
      hits: [a.hits, b.hits],
    });
  }
  return {
    schema: "cf7.humanoid-pressure.v1",
    reference,
    treatment,
    batches: batches.map(({ batch, executionMode, sha256, closure, wallMs, rows, spawns }) => ({
      batch,
      executionMode,
      sha256,
      closure,
      wallMs,
      rows,
      spawns,
    })),
    teams,
    pairs,
    movement: routeComparison(teams),
    squad: teamRoutes(teams, byPair),
    actors: batches.flatMap((b) => b.audits),
    screen: screen(actors, defaultGrid()),
    steadyScreen: screenSteady(actors),
    steadyPriority: prioritizeSteady(pairs, teams, actors, reference, treatment),
    priority: prioritize(pairs, teams, actors, reference, treatment, defaultGrid()),
  };
}

if (require.main === module) {
  const { positionals: folders, values } = require("node:util").parseArgs({
    allowPositionals: true,
    options: {
      reference: { type: "string", default: "legacy" },
      treatment: { type: "string", default: "budget" },
    },
  });
  if (!folders.length)
    throw new Error(
      "Usage: node tools/arena-calibration/report-humanoid-ai.js [--reference legacy] [--treatment budget] <evidence-directory> [...]"
    );
  console.log(JSON.stringify(summarize(folders.map(readBatch), values.reference, values.treatment), null, 2));
}
module.exports = {
  readBatch,
  summarize,
  spawnAudit,
  healthWindow,
  validateActor,
  windows,
  screen,
  screenSteady,
  defaultGrid,
  decode,
  movement,
  prioritize,
  prioritizeSteady,
  checkProofKind,
};
