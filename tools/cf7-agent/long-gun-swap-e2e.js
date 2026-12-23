'use strict';

// Usage: node tools/cf7-agent/long-gun-swap-e2e.js <SBC agent slot> <A-24 agent slot>
// Each slot starts with its named gun loaded and the other loaded gun in the backpack.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {assertAgentSlot} = require('./player-save-guard');
const {createMcpServer} = require('./harness-mcp');

const sbcBox = require('../sam4-weapons-assets/assembly.json').bullets.cannonball.hitbox;
const guns = [
  {name:'SBC 大炮', asset:'SBC穿刺铀制炮弹', width:sbcBox[2]-sbcBox[0], height:sbcBox[3]-sbcBox[1], hold:32},
  {name:'A-24 毁灭者', asset:'毁灭者穿刺榴弹', width:32, height:9, hold:5}
];

async function waitFor(read, match, label, timeout = 8000) {
  const end = Date.now() + timeout;
  do {
    const value = match(await read());
    if (value) return value;
    await delay(24);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}

async function run(seed, from, to) {
  const client = createMcpServer({projectRoot:path.resolve(__dirname, '../..')});
  // Short SharedObject names keep the isolated slot name in the SOL filename.
  const slot = 'cf7_agent_sw_' + randomUUID().replace(/-/g, '').slice(0, 16);
  const report = {seed, slot, from:from.name, to:to.name, shots:[]};
  const call = async (name, params = {}) => {
    const res = await client.dispatchTool('cf7_' + name, params);
    if (!res || res.ok === false || res.success === false) throw new Error(name + ': ' + JSON.stringify(res));
    return res;
  };
  const world = async (includePlayer = false) => (await call('world_snapshot', {includePlayer})).data;
  const equipName = v => v.player.player.equipment.find(e => e.slot === '长枪')?.name;
  async function ready(gun) {
    return waitFor(() => world(true), v => v.hero.state === '长枪站立' && v.hero.attackMode === '长枪'
      && equipName(v) === gun.name && !v.paused && v, 'standing with ' + gun.name);
  }
  async function shoot(gun) {
    const before = await ready(gun);
    const resources = before.hero.combatResources;
    assert.ok(Array.isArray(resources.projectiles), 'build must report live Flash projectile instances');
    const old = new Set(resources.projectiles.map(p => p.id));
    let firstId;
    await call('world_act', {act:'hold_mask', mask:16, durationFrames:gun.hold});
    const first = await waitFor(world, v => {
      const shots = v.hero.combatResources.projectiles;
      if (!firstId) firstId = shots.find(p => !old.has(p.id))?.id;
      const shot = shots.find(p => p.id === firstId);
      if (shot && Number.isFinite(shot.areaWidth) && Number.isFinite(shot.areaHeight)) return {frame:v.frame, ...shot};
    }, 'first attached projectile from ' + gun.name);
    report.shots.push({gun:gun.name, data:resources.longGunBullet, template:resources.primaryBullet, first});
    assert.equal(first.type, gun.asset);
    assert.equal(first.asset, gun.asset);
    assert.ok(Math.abs(first.areaWidth - gun.width) <= 0.2 && Math.abs(first.areaHeight - gun.height) <= 0.2,
      'wrong authored projectile collision rectangle: ' + JSON.stringify(first));
    assert.equal(resources.longGunBullet, gun.asset);
    assert.equal(resources.primaryBullet, gun.asset);
    await call('world_act', {act:'release_all'});
  }
  async function equipNext() {
    const find = pred => waitFor(() => call('web_snapshot', {maxElements:400}),
      v => v.elements.find(pred), 'equipment UI');
    await call('panel_open', {panel:'workbench', view:'build', profile:'battlebox'});
    const slotElement = await find(e => e.data?.['slot-id'] === '长枪' && e.data?.['candidate-count-state'] === 'known');
    assert.equal(slotElement.data['focus-name'], from.name);
    const click = e => call('web_act', {action:'click', ref:e.ref});
    await click(slotElement);
    await click(await find(e => e.tag === 'article' && e.text.startsWith(to.name + '预览')));
    await click(await find(e => e.tag === 'button' && e.text === '装备' && !e.disabled));
    await find(e => e.data?.['slot-id'] === '长枪' && e.data?.['focus-name'] === to.name);
    await call('panel_close');
  }
  let started = false, shotsPassed = false;
  try {
    await call('save_clone', {fromSlot:seed, toSlot:slot});
    await call('session_start', {slot, runtimeMode:'formal_runtime', allowHeadlessFallback:true});
    started = true;
    const initial = await world(true);
    assert.equal(equipName(initial), from.name);
    if (initial.hero.attackMode !== '长枪') await call('world_act', {act:'tap_key', key:'key:52', durationFrames:5});
    const standing = await ready(from);
    // The room can already report the standing pose while its spawn input fence is active.
    await waitFor(world, v => v.frame >= standing.frame + 65, 'initial room input');
    await shoot(from);
    await ready(from);
    // A fired SBC round can still create its blast after the equipment screen closes.
    // Let the control shot and its effects finish before measuring the new gun's first shot.
    const controlFrame = report.shots[0].first.frame;
    let clearSince;
    await waitFor(world, v => {
      if (v.hero.combatResources.projectiles.length) clearSince = undefined;
      else if (clearSince === undefined) clearSince = v.frame;
      return v.frame >= controlFrame + 65 && v.frame - clearSince >= 6;
    }, 'the control shot and its effects to clear');
    await equipNext();
    // Keep the same posture. Re-selecting long-gun mode here would hide the regression.
    await shoot(to);
    const after = await world();
    assert.equal(after.scene.stageFlag, initial.scene.stageFlag);
    assert.equal(after.hero.id, initial.hero.id);
    shotsPassed = true;
  } finally {
    try {
      if (started) {
        const exit = await call('session_save_and_exit', {timeoutMs:30000});
        report.exited = exit.exitedCleanly === true && exit.saveAndExitResult?.shadowConfirmed === true;
        report.playerSaveIntegrity = exit.playerSaveIntegrity;
        assert.ok(report.exited && exit.playerSaveIntegrity?.ok, 'isolated save exit or protected save verification failed');
        await call('save_delete', {slot});
      }
    } finally {
      report.passed = shotsPassed && report.exited === true && report.playerSaveIntegrity?.ok === true;
      console.log(JSON.stringify(report));
      await client.dispose();
    }
  }
}

async function main() {
  const slots = process.argv.slice(2);
  assert.equal(slots.length, 2, 'provide an isolated SBC slot and an isolated A-24 slot');
  slots.forEach(slot => assertAgentSlot(slot));
  assert.notEqual(slots[0], slots[1]);
  const failures = [];
  for (let i = 0; i < slots.length; i++) {
    try { await run(slots[i], guns[i], guns[1 - i]); }
    catch (error) { failures.push(guns[i].name + ': ' + error.message); }
  }
  if (failures.length) throw new Error(failures.join('\n'));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
