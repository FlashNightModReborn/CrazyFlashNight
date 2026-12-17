"use strict";

// 只解码已经发生的事实。不读取文件，不生成随机数，也不把样本外的行为当作实测。
const assert = require("node:assert/strict");
const LIVE = 1,
  HARD = 2,
  LOCK = 4,
  WARNING = 8,
  IN_RANGE = 16,
  RETREAT = 32;
const DISABLED = 64,
  FIRE = 128,
  INSTANCE = 256,
  HIT = 512,
  GAP = 1024;
const ACT = FIRE | INSTANCE;
function decode(a) {
  assert.equal(a.tape.length % 3, 0, "incomplete frame");
  assert.match(a.tape, /^(?:[0-9a-f]{3})+$/);
  const frames = [];
  for (let i = 0; i < a.tape.length; i += 3) frames.push(parseInt(a.tape.slice(i, i + 3), 16));
  return frames;
}

// 独立看双方帧钟，不能按撤退状态、目标选择或最终胜负事后筛除可行动者。
// 续压窗为这帧或此前 7 帧敌方有射击提交，或己方仍收到新预警。命中只单记。
function windows(own, enemy) {
  const n = own[0].length;
  assert(n > 0 && enemy.length && [...own, ...enemy].every((t) => t.length === n), "unaligned tapes");
  const out = {
    recorded: n,
    gaps: 0,
    combat: 0,
    pressure: 0,
    hard: 0,
    locked: 0,
    ready: 0,
    inRange: 0,
    retreating: 0,
    allRetreating: 0,
    movementDelay: 0,
    acts: 0,
    hitFrames: 0,
    firstAct: null,
    firstHit: null,
    firstPressure: null,
    firstRange: null,
    firstReady: null,
    firstActiveAct: null,
    firstRangeAct: null,
    firstPressureHit: null,
    activeActs: 0,
    silent: 0,
    longest: 0,
    longestInRange: 0,
    recovery: [],
    censored: 0,
  };
  let shot = -Infinity,
    silent = 0,
    closed = 0,
    since = null,
    lastPressure = false;
  for (let i = 0; i < n; i++) {
    const mine = own.map((t) => t[i]),
      theirs = enemy.map((t) => t[i]);
    const live = mine.filter((b) => b & LIVE);
    const gap = [...mine, ...theirs].some((b) => b & GAP);
    const act = live.some((b) => b & ACT);
    if (act) {
      if (out.firstAct === null) out.firstAct = i;
      out.acts++;
    }
    const hit = mine.some((b) => b & HIT);
    if (hit) {
      if (out.firstHit === null) out.firstHit = i;
      out.hitFrames++;
    }
    if (gap || !live.length || !theirs.some((b) => b & LIVE)) {
      if (gap) out.gaps++;
      shot = -Infinity;
      lastPressure = false;
      silent = closed = 0;
      if (since !== null) out.censored++;
      since = null;
      continue;
    }
    out.combat++;
    if (out.firstRange === null && live.some((b) => b & IN_RANGE)) out.firstRange = i;
    if (out.firstRangeAct === null && live.some((b) => b & IN_RANGE && b & ACT)) out.firstRangeAct = i;
    if (live.some((b) => b & 2048)) out.movementDelay++;
    if (theirs.some((b) => b & FIRE)) shot = i;
    const pressure = i - shot < 8 || live.some((b) => b & WARNING);
    const ready = live.filter((b) => !(b & (HARD | LOCK | DISABLED)));
    if (lastPressure && !pressure) since = i;
    if (since !== null) {
      if (pressure) {
        out.censored++;
        since = null;
      } else if (act) {
        out.recovery.push(i - since);
        since = null;
      }
    }
    lastPressure = pressure;
    if (live.some((b) => b & RETREAT)) out.retreating++;
    if (live.every((b) => b & RETREAT)) out.allRetreating++;
    if (pressure) {
      if (out.firstPressure === null) out.firstPressure = i;
      if (out.firstActiveAct === null && act) out.firstActiveAct = i;
      if (out.firstPressureHit === null && hit) out.firstPressureHit = i;
      out.pressure++;
      if (live.every((b) => b & HARD)) out.hard++;
      else if (!ready.length) out.locked++;
      else {
        if (out.firstReady === null) out.firstReady = i;
        out.ready++;
        if (ready.some((b) => b & IN_RANGE)) out.inRange++;
        if (act) out.activeActs++;
      }
    }
    if (pressure && ready.length && !act) {
      out.silent++;
      silent++;
      closed = ready.some((b) => b & IN_RANGE) ? closed + 1 : 0;
      out.longest = Math.max(out.longest, silent);
      out.longestInRange = Math.max(out.longestInRange, closed);
    } else silent = closed = 0;
  }
  if (since !== null) out.censored++;
  assert.equal(out.ready + out.hard + out.locked, out.pressure);
  assert.equal(out.activeActs + out.silent, out.ready);
  // 没有有效观察窗是缺测，不能作为“零沉默”计分。
  if (!out.ready) out.longest = null;
  if (!out.inRange) out.longestInRange = null;
  return out;
}

// 三层方向证据。原意图、投给移动解算的试验方向、动作合成后的方向键。
// 坐标只按自主更新采集。出手和命中从共同帧钟读取，不用移动输入替代。
function movement(a, p, frames) {
  const m = a.motion;
  if (!m) {
    assert(!p.aiMotionStage && !p.aiMotionPolicy, "missing motion evidence");
    return;
  }
  assert.equal(m.stage, p.aiMotionStage);
  assert.equal(m.policy, p.aiMotionPolicy);
  const lane = m.stage === "lane";
  if (lane) {
    assert(a.arm === "budget" && ["watch", "step", "arc", "wide", "late", "live", "solo"].includes(m.policy));
    assert(Array.isArray(m.lane) && m.lane.length === m.trials);
    assert([12, 13, 14].includes(m.laneChecks.length) && m.laneChecks[0] === m.trials);
    if (m.policy === "solo") assert(m.laneChecks.length >= 13 && m.laneChecks[12] === 0);
    if (m.laneChecks[12]) assert(["live", "arc"].includes(m.policy));
    if (m.laneChecks[13]) assert(["live", "solo"].includes(m.policy));
    assert(m.laneChecks.every((n) => Number.isInteger(n) && n >= 0));
    assert.equal(
      m.laneChecks.reduce((n, x) => n + x, 0),
      m.rows.filter((r) => r[2] === 1).length
    );
  } else {
    assert(
      ["watch", "press", "side", "back"].includes(m.policy) && ["evade", "entry", "approach"].includes(m.stage)
    );
    assert(m.lane === undefined);
  }
  assert(["budget", "legacy"].includes(a.arm) && a.driver === "auto");
  assert(
    m.rows.length <= 192 &&
      Number.isSafeInteger(m.omitted) &&
      m.omitted >= 0 &&
      m.rows.length + m.omitted === a.ticks
  );
  let trials = 0,
    changes = 0,
    going = 0,
    holding = 0,
    leaving = 0,
    diverted = 0,
    first = null,
    last = -1,
    clock = -1;
  const phases = [0, 0, 0, 0, 0];
  for (const [index, q] of m.rows.entries()) {
    assert(q.length === 19 && q.every(Number.isSafeInteger));
    const [i, f, phase, mode, bits, x, z, tx, tz, reach, depth, hp, other, oldX, oldZ, testX, testZ, outX, outZ] =
      q;
    assert(i >= 0 && i >= last && i <= frames.length && f >= clock && f >= 0);
    assert(phase >= 0 && phase <= 3 && mode >= 0 && mode <= 2 && bits >= 0 && bits <= 4095);
    assert(q.slice(13).every((x) => Math.abs(x) <= 1));
    last = i;
    clock = f;
    const changed = oldX !== testX || oldZ !== testZ;
    assert.equal(!!(bits & 256), changed);
    if (!(bits & 128)) {
      assert(!changed);
      continue;
    }
    assert(bits & 1 && phase !== 0 && reach > 0 && depth > 0);
    if (!lane) assert((bits & 6) === 6 && mode > 0);
    const dx = tx - x,
      dir = Math.sign(dx);
    if (lane) {
      const route = m.lane[trials];
      assert(route?.length === 7 && route.every(Number.isSafeInteger));
      const [at, action, opening, band, stepX, stepZ, returnAt] = route;
      assert(
        at === index && action > 0 && action <= 4 && opening > 0 && stepX > 0 && stepZ > 0 && returnAt >= opening
      );
      if (m.policy === "live" || m.policy === "solo") assert(mode === 1 || mode === 2);
      assert.equal(band, m.policy === "wide" ? 56 : 36);
      assert(phase === 1 && oldX * dir > 0 && oldX === testX);
      if (m.policy === "watch" || action === 3) assert(!changed);
      else if (action === 2) assert.equal(testZ, 0);
      else assert(testZ !== 0);
      if (action === 4) {
        const extra = m.clearance?.[phases[4]];
        assert(extra?.length === 4 && extra.every(Number.isSafeInteger));
        assert(
          extra[0] === index &&
            extra[1] > 0 &&
            extra[1] <= 32 &&
            extra[2] >= 1 &&
            extra[2] <= 2 * stepZ + 1 &&
            extra[3] >= 0 &&
            extra[3] <= 900
        );
        assert((m.policy === "live" || m.policy === "solo") && changed && bits & 2 && oldZ === -testZ);
      }
      phases[action]++;
    } else if (m.stage === "evade") {
      assert(phase !== 1 && oldZ !== 0 && oldX * dir <= 0 && testZ === oldZ);
    } else {
      assert(phase === 1 && oldX * dir > 0 && oldZ === 0 && Math.abs(dx) >= reach - 1);
      assert(m.stage === "entry" ? Math.abs(dx) - reach <= 97 : Math.abs(dx) - reach >= 95);
    }
    if (m.policy === "watch") assert(!changed);
    else if (!lane) {
      assert(testZ !== 0);
      if (m.policy === "back") assert(testX === -dir || !dir);
      if (m.policy === "side") assert.equal(testX, 0);
      if (m.policy === "press") {
        assert(testX * dir >= 0);
        if (Math.abs(dx) > reach + 1) assert.equal(testX, dir);
        if (Math.abs(dx) < reach - 1) assert.equal(testX, 0);
      }
    }
    if (first === null)
      first = {
        i,
        f,
        phase,
        mode,
        inReach: !!(bits & 1024),
        gap: Math.abs(dx) - reach,
        depth: Math.abs(tz - z),
        hp,
        other,
        original: [oldX, oldZ],
        request: [testX, testZ],
        output: [outX, outZ],
      };
    trials++;
    if (changed) changes++;
    if (testX !== outX || testZ !== outZ) diverted++;
    if (outX * dir > 0) going++;
    else if (outX * dir < 0) leaving++;
    else holding++;
  }
  assert.equal(m.trials, trials);
  assert.equal(m.changes, changes);
  if (!lane && m.stage !== "evade") assert(trials <= 1);
  if (first) {
    // 帧钟可能在本轮决策前已采样。只统计之后的帧，缺测保留 null。
    const after = (mask) => {
      for (let i = first.i + 1; i < frames.length; i++) {
        if (frames[i] & GAP) break;
        if (frames[i] & mask) return i - first.i;
        if (!(frames[i] & LIVE)) break;
      }
      return null;
    };
    first.nextAct = after(ACT);
    first.nextHit = after(HIT);
    first.nextRange = after(IN_RANGE);
    const next = m.rows.find((v) => v[1] > first.f);
    if (next && next[4] & 1) {
      first.sampleAfter = next[1] - first.f;
      first.nextGap = Math.abs(next[7] - next[5]) - next[9];
      first.nextDepth = Math.abs(next[8] - next[6]);
    }
  }
  assert.equal(m.clearance?.length ?? 0, phases[4]);
  assert.equal(m.openLine?.length ?? 0, lane ? (m.laneChecks[13] ?? 0) : 0);
  let previousOpening = -1;
  for (const line of m.openLine ?? []) {
    assert([3, 4].includes(line.length) && line.every(Number.isSafeInteger));
    if (line.length === 4) assert(line[3] >= 8);
    const [at, opening, step] = line;
    assert(at > previousOpening && at < m.rows.length && opening > 0 && step > 0);
    const q = m.rows[at], gap = Math.abs(q[7] - q[5]) - opening;
    assert(q[2] === 1 && q[3] > 0 && q[4] & 1 && !(q[4] & (2 | 128 | 256 | 512)));
    assert(q[13] * (q[7] - q[5]) > 0 && q[14] === 0 && q[16] === 0);
    assert(opening > q[9] && Math.abs(q[6] - q[8]) <= Math.min(16, q[10]) + 1);
    // Integer feet and rounded step each contribute up to half a pixel per coordinate or step.
    assert(gap >= 2 * step - 2 && gap <= 6 * step + 4);
    previousOpening = at;
  }
  if (lane && first) {
    first.opening = m.lane[0][2];
    first.beforeWarning = !m.rows.slice(0, m.lane[0][0] + 1).some((q) => (q[4] & 2) !== 0);
  }
  return {
    stage: m.stage,
    policy: m.policy,
    trials,
    changes,
    going,
    holding,
    leaving,
    diverted,
    omitted: m.omitted,
    first,
    ...(lane
      ? {
          outward: phases[1],
          offset: phases[2],
          cut: phases[3],
          ...(phases[4] ? { clearance: phases[4] } : {}),
          ...(m.openLine?.length ? { openLine: m.openLine } : {}),
          checks: m.laneChecks,
        }
      : {}),
  };
}

// 可选的开局生命时间线。旧证据没有这两个字段，不能据此推测谁先付出血量。
function healthWindow(a, frame) {
  const { hpFrames: n, hpTrail: trace } = a;
  if (n === undefined && trace === undefined) return;
  assert(Number.isSafeInteger(n) && n >= 0 && n <= Math.min(160, frame.length));
  assert(Array.isArray(trace) && trace.length <= n && (n === 0 ? trace.length === 0 : trace[0][0] === 0));
  let previous,
    last = -1,
    firstLoss = null,
    loss = 0,
    before = 0;
  const hit = frame.findIndex((b) => b & HIT);
  assert(!frame.slice(0, n).some((b) => b & GAP));
  for (const row of trace) {
    assert(row.length === 2 && row.every((v) => Number.isSafeInteger(v) && v >= 0));
    const [index, hp] = row;
    assert(index > last && index < n && hp !== previous);
    if (hp < previous) {
      if (firstLoss === null) firstLoss = index;
      loss += previous - hp;
      if (index < hit) before += previous - hp;
    }
    previous = hp;
    last = index;
  }
  return { frames: n, firstLoss, loss, lossBeforeHit: hit >= 0 && hit <= n && n > 0 ? before : null };
}

function healthOrder(own, other) {
  if (!own || !other) return null;
  const a = own.firstLoss ?? Infinity,
    b = other.firstLoss ?? Infinity;
  if (Math.min(a, b) >= Math.min(own.frames, other.frames)) return null;
  return a === b ? "same" : a > b ? "our" : "their";
}

// 保持原路作为参照。找不到唯一参照或试验时保留计数，禁止用第一条记录补位。
// 只按输入分组，不按是否发起动作、是否受伤或最终胜负筛选。
function routeComparison(teams) {
  const groups = new Map();
  let runs = 0,
    unmatched = 0;
  for (const team of teams) {
    const r = team.route;
    if (!r) continue;
    const g = groups.get(r.key) ?? new Map();
    const rows = g.get(r.policy) ?? [];
    rows.push(team);
    g.set(r.policy, rows);
    groups.set(r.key, g);
    runs++;
  }
  const pairs = [];
  for (const [key, g] of groups) {
    const ref = g.get("watch") ?? [];
    let used = false;
    for (const [policy, rows] of g) {
      if (policy === "watch") continue;
      if (ref.length !== 1 || rows.length !== 1) {
        unmatched += rows.length;
        continue;
      }
      const a = ref[0],
        b = rows[0];
      const both = [a, b];
      const r = b.route;
      used = true;
      const truncated = both.some(
        (t) => t.gaps || t.omittedFrames || t.route.motion.omitted || t.route.opponentTruncated
      );
      pairs.push({
        key,
        actor: b.actors,
        side: b.side,
        arm: b.arm,
        stage: r.motion.stage,
        driver: r.driver,
        distance: r.distance,
        policy,
        reference: a.run,
        trial: b.run,
        truncated,
        opportunities: both.map((t) => t.route.motion.trials),
        changes: both.map((t) => t.route.motion.changes),
        firstHit: both.map((t) => t.firstHit),
        nextHit: both.map((t) => t.route.motion.first?.nextHit ?? null),
        firstDamage: both.map((t) => healthOrder(t.route.hp, t.route.otherHP)),
        beforeHitPct: both.map((t) => {
          const loss = t.route.hp?.lossBeforeHit;
          return loss != null && t.route.maxHp > 0 ? (100 * loss) / t.route.maxHp : null;
        }),
      });
    }
    if (!used) unmatched += ref.length;
  }
  return { runs, unmatched, pairs };
}
module.exports = { decode, windows, movement, healthWindow, routeComparison };
