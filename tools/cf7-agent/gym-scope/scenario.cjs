'use strict';
const { setTimeout: sleep } = require('node:timers/promises');
const assert = require('node:assert/strict');
const { mark, collect } = require('./ledger.cjs');

async function scenario(call, slot, report, record, variant) {
  const act = (act, args = {}) => call('world_act', { act, ...args });
  const key = (key) => act('tap_key', { key, durationFrames: 4 });
  const fire = (durationFrames) => act('hold_mask', { mask: 16, durationFrames });
  const ledger = (limit = 100) => call('combat_hit_ledger', { offset: 0, limit });
  const snapshot = async () => {
    const v = (await call('world_snapshot', { includePlayer: false })).data;
    assert.equal(v.slot, slot);
    return v;
  };
  const waitFor = async (read, ok, name, max = 12000, gap = 180) => {
    const started = Date.now();
    let last;
    do {
      const v = await read();
      if (ok(v)) return v;
      if (v?.hero) last = v;
      await sleep(gap);
    } while (Date.now() - started < max);
    if (last) {
      const h = last.hero;
      report.timeout = { name, frame: last.frame, mode: h.attackMode, state: h.state,
        direction: h.direction, x: h.x, z: h.z, paused: last.paused, reloading: h.reloading,
        pose: h.gunPose, weapon: h.combatResources?.longGun?.name };
    }
    throw Error('timeout waiting for ' + name);
  };
  const until = (ok, name, ...opt) => waitFor(snapshot, ok, name, ...opt);
  const note = (label, v) => {
    const h = v.hero,
      c = h.combatResources,
      p = h.gunPose;
    assert(h.present && !v.paused && v.scene.stageFlag === '健身房');
    const x = {
      label,
      at: Date.now(),
      frame: v.frame,
      x: h.x,
      z: h.z,
      mode: h.attackMode,
      state: h.state,
      scope: p.scope,
      reason: p.reason,
      shot: c.longGun.shot,
      hand: c.weapons[0].shot,
      mainCommits: p.commitsMain,
      offHand: c.weapons[1].shot,
      mask: h.virtualMask,
    };
    report.events.push(x);
    record(label, v.frame, h.attackMode, p.scope, p.reason, x.shot);
    return x;
  };
  const room = await snapshot();
  assert.equal(room.scene.stageFlag, '房间');
  await until((v) => !v.paused && v.frame > room.frame + 65, 'ready room');
  await call('panel_open', { panel: 'map', timeoutMs: 12000 });
  const gym = await waitFor(
    async () =>
      (await call('web_snapshot', { maxElements: 450 })).elements.find(
        (e) => e.tag === 'button' && e.data?.['hotspot-id'] === 'gym' && !e.disabled
      ),
    (e) => !!e,
    'gym button',
    11000,
    350
  );
  await call('web_act', { action: 'click', ref: gym.ref });
  const first = await until((v) => v.scene.stageFlag === '健身房' && !v.paused && v.hero.present, 'gym', 18000);
  await until((v) => v.frame > first.frame + 70 && !v.paused, 'settle');
  // Authored gym bag at (1189.35,486.75). Move normally on the empty floor.
  const move = async (x) => {
    await act('move_to', { x, z: 487, tolerance: 8, run: false, maxFrames: 155 });
    return until(
      (v) => !v.hero.navActive && Math.abs(v.hero.x - x) < 20 && Math.abs(v.hero.z - 487) < 21,
      'stance'
    );
  };
  const stance = async (x) => {
    let now = await move(x);
    // A tap and weapon swap in the same input frame can lose the turn. Approach
    // from the left with normal movement; verify the settled stance before firing.
    if (now.hero.direction !== '右') {
      await move(x - 55);
      now = await move(x);
    }
    assert.equal(now.hero.direction, '右', 'approach direction');
  };
  await stance(909);
  const ready = async (mode) => {
    const v = await until(
      (q) =>
        !q.paused &&
        q.hero.attackMode === mode &&
        q.hero.state === mode + '站立' &&
        q.hero.gunPose.ready &&
      !q.hero.reloading &&
      q.hero.direction === '右',
      mode
    );
    assert.equal(v.hero.direction, '右');
    if (mode === '长枪') {
      assert.equal(v.hero.combatResources.longGun.name, 'M134');
      assert.equal(
        v.hero.combatResources.primaryBullet,
        '纵向机枪联弹-' + (variant === 'pierce' ? '次级穿刺子弹' : '加强普通子弹')
      );
    }
    return v;
  };
  await key('key:52');
  note('ready', await ready('长枪'));
  // Host capture can briefly pause on a resolution change. Keep that wall time
  // inside the measurement; only take gameplay checkpoints on resumed frames.
  const afterFrames = (frame, count, gap = 550) =>
    until((v) => !v.paused && v.frame >= frame + count, 'frame ' + (frame + count),
      Math.max(15000, count * 160), gap);
  const phases = (report.phases = []);
  async function phase(name, useScope, switchAt, hold, duration) {
    let origin = await ready('长枪');
    const near = name === 'near';
    if (useScope && !near) {
      await key('quick_skill_3');
      origin = await until(
        (v) =>
          v.hero.gunPose.scope &&
          v.hero.gunPose.reason === 'scope-auto' &&
          v.hero.state === '长枪站立' &&
          !v.paused,
        'scope acquisition',
        5500
      );
    }
    const start = note(name + '.start', origin);
    assert.equal(start.scope, useScope);
    if (near) assert(Math.abs(start.x - 1113) < 20 && Math.abs(start.z - 487) < 21, 'near stance');
    const before = mark(await ledger(1));
    const span = { name, from: Date.now(), startFrame: start.frame };
    phases.push(span);
    await fire(duration + 32);
    try {
      const engaged = note(name + '.firing', await afterFrames(start.frame, Math.min(90, duration - 30), 240));
      assert.equal(engaged.scope, useScope);
      assert.notEqual(engaged.shot, start.shot, 'no long gun ammunition change');
      if (switchAt) {
        const prior = note(name + '.preSwitch', await afterFrames(start.frame, switchAt, 250));
        assert.equal(prior.scope, switchAt < 300, 'wrong switch timing');
        if (!hold) await act('release_all');
        span.switchAt = Date.now();
        await key('key:51');
        const dual = note(name + '.switched', await ready('双枪'));
        span.dualFrame = dual.frame;
        if (hold) {
          // The ammo counter can return to zero between two samples. Retain
          // a bounded intermediate observation and check the new rig's receipt.
          const middle = note(name + '.earlyHand', await afterFrames(dual.frame, 7, 100));
          const shot = note(name + '.hand', await afterFrames(dual.frame, 20, 150));
          const held = [dual, middle, shot];
          assert(
            held.every((s) => s.mode === '双枪' && (s.mask & 16)) &&
              held.some((s) => s.hand !== prior.hand) && held.some((s) => s.mainCommits > 0),
            'missing held dual ammo change or main-hand emission receipt'
          );
        }
      }
      const end = note(name + '.end', await afterFrames(start.frame, duration, 250));
      if (useScope && !switchAt)
        assert.equal(end.scope, report.profile === 'contact', 'unexpected scope state');
      if (switchAt) assert.equal(end.mode, '双枪');
      span.to = end.at;
      span.endFrame = end.frame;
    } finally {
      await act('release_all');
    }
    await sleep(650);
    if (report.profile === 'contact') {
      // Outside the performance window. Retain only shots emitted in this phase.
      const observed = await snapshot();
      span.observedFrame = observed.frame;
      span.shots = (observed.hero.scopeShots || []).filter(
        (s) => s.frame > start.frame && s.frame <= observed.frame
      );
    }
    span.ledger = await collect(before, (offset) => call('combat_hit_ledger', { offset, limit: 100 }));
    span.ledgerPage = await ledger(100);
    // The near sample is diagnostic. A zero delta must stay visible for #532.
    span.contact = span.ledger.segments > 0 ? 'POSITIVE_DAMAGE' : 'NO_POSITIVE_DAMAGE';
    if (!near) assert(span.ledger.segments > 0, 'no positive new bag damage');
    record('observed', name, span.ledger);
    return start.frame;
  }
  if (report.profile === 'contact') {
    // One activation, same bag. Stop firing and let the ledger settle before moving.
    await phase('control', true, 0, false, 96);
    await stance(1113);
    await phase('near', true, 0, false, 96);
  } else {
    await phase('off', false, 0, false, 194);
    await sleep(1700);
    const seq =
      report.profile === 'short' || report.profile === 'crit'
        ? [['expiry', 0, false, 423]]
        : [
            ['expiry', 0, false, 423],
            ['held', 242, true, 416],
            ['late', 406, false, 470],
          ];
    for (let i = 0; i < seq.length; i++) {
      const [name, sw, hold, duration] = seq[i];
      const frame = await phase(name, true, sw, hold, duration);
      if (i + 1 === seq.length) break;
      const f = await afterFrames(frame, 953, 1800);
      if (f.hero.attackMode !== '长枪') await key('key:52');
    }
  }
  await sleep(1200);
  const last = note('end', await snapshot());
  assert.equal(last.mask, 0);
}
module.exports = { scenario };
