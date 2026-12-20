'use strict';

// Run from a late-game cf7_agent_* room seed with visuals on and six free bag cells.
// The source slot is never entered. All actions target the new isolated clone.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {createMcpServer} = require('./harness-mcp');
const {assertAgentSlot, snapshotPlayerSaves, verifyPlayerSavesUnchanged} = require('./player-save-guard');

const root = path.resolve(__dirname, '../..');
const guns = ['XPML21 火箭发射器', 'XPML21 制导火箭发射器', 'A-24 毁灭者', 'XL2 激光枪', 'XL2 死亡激光枪', 'SBC 大炮'];
const asset = ['萨姆地狱火箭弹', '萨姆制导火箭弹', '毁灭者穿刺榴弹', 'XL2慢光脉冲弹', 'XL2慢光脉冲弹', 'SBC穿刺铀制炮弹'];

async function run(seed) {
  assertAgentSlot(seed);
  const slot = 'cf7_agent_s4_' + randomUUID().replace(/-/g,'').slice(0,14);
  const savePath = name => path.join(root, 'saves', name + '.json');
  const source = JSON.parse(fs.readFileSync(savePath(seed), 'utf8'));
  assert.ok(source[0][3] >= 60 && source.others.设置.是否视觉元素 !== false, 'need level 60 and visuals');
  const inv = source.inventory;
  const existing = [inv.装备栏.长枪, ...Object.values(inv.背包)].filter(Boolean);
  assert.ok(!existing.some(i => guns.includes(i.name)), 'seed already contains a test gun');
  assert.ok(!fs.existsSync(savePath(slot)));
  const client = createMcpServer({projectRoot:root});
  const baseline = snapshotPlayerSaves(root);
  const report = {slot, shots:[], passed:false};
  const call = async (method, args={}) => {
    const result = await client.dispatchTool('cf7_' + method, args);
    if (!result || result.ok === false || result.success === false)
      throw Error(method + ': ' + (result?.error || result?.note || 'failed'));
    return result;
  };
  const act = (act, fields={}) => call('world_act', {act, ...fields});
  const key = (key, durationFrames=3) => act('tap_key', {key, durationFrames});
  const world = async () => (await call('world_snapshot')).data;
  const resources = v => v.hero.combatResources;
  async function wait(read, pick, label, ms=10000) {
    const end = Date.now() + ms;
    while (Date.now()<end) {
      const result = pick(await read());
      if (result) return result;
      await delay(24);
    }
    throw Error('Timed out waiting for ' + label);
  }
  const until = (pick, label) => wait(world, pick, label);
  const element = (pick, label) => wait(() => call('web_snapshot',{maxElements:400}),
    v => v.elements.find(pick), label);
  const click = e => call('web_act', {action:'click', ref:e.ref});
  const isLongGun = e => e.data?.['slot-id']==='长枪';
  async function equip(i) {
    await call('panel_open', {panel:'workbench',view:'build',profile:'battlebox'});
    await click(await element(e => isLongGun(e) && e.data['candidate-count-state']==='known', 'long gun slot'));
    await click(await element(e => e.tag==='article' && e.text.startsWith(guns[i]+'预览'), guns[i]));
    await click(await element(e => e.tag==='button' && e.text==='装备' && !e.disabled, 'equip'));
    await element(e => isLongGun(e) && e.data['focus-name']===guns[i], 'updated slot');
    await call('panel_close');
    const v = await until(v => !v.paused && resources(v).longGun?.name===guns[i] && v, 'equipped gun');
    if (v.hero.attackMode!=='长枪') await key('key:52',5);
    await until(v => !v.paused && v.hero.state==='长枪站立' && !v.hero.reloading, 'standing');
    await delay(250);
  }
  async function shoot(i, hold, stage=0, ray=false) {
    // Facing can change between equip/charge actions. A left-facing muzzle
    // at this spawn is already outside xmin, so its pulse can die before the
    // next snapshot. Re-establish the firing lane before every shot.
    let initial = await world();
    if (initial.hero.direction !== '右') {
      await key('right',3);
      await delay(300);
      initial = await until(v => v.hero.direction==='右' && !v.hero.navActive &&
        v.hero.state==='长枪站立' && v, 'right-facing stance');
    }
    assert.ok(initial.hero.x < initial.bounds.xmax - 450, 'need a clear lane before firing');
    const before = resources(initial);
    const record = {name:guns[i], hold, before:before.longGun.shot, ray, projectiles:[], beams:0};
    report.shots.push(record);
    record.origin = [initial.hero.x, initial.hero.z, initial.hero.direction];
    let previous=before.gameFrame;
    record.maxSampleGap=0;
    const seen = new Map();
    if (i===1) await key('weapon_skill',4);
    else await act('hold_mask',{mask:16,durationFrames:hold});
    try {
      await until(v => {
        const data = resources(v);
        record.maxSampleGap = Math.max(record.maxSampleGap,data.gameFrame-previous);
        previous=data.gameFrame;
        assert.equal(v.slot,slot);
        assert.equal(data.longGun.name,guns[i]);
        assert.equal(v.hero.direction,'右','lost the firing lane during observation');
        record.beams = Math.max(record.beams,data.visibleBeams);
        for (const p of data.projectiles) {
          if (p.type!==asset[i]) continue;
          if (!seen.has(p.id)) seen.set(p.id,{id:p.id,frame:data.gameFrame,type:p.type,width:p.areaWidth,height:p.areaHeight,x:p.x,y:p.y,charge:p.charge});
          const shot = seen.get(p.id);
          if (p.trail) shot.trail=true;
          if (p.rolling) shot.rolled=true;
        }
        record.after = data.longGun.shot;
        return data.gameFrame-before.gameFrame >= hold+37 && !data.projectiles.length && !data.visibleBeams;
      }, 'shot and effect retirement');
    } finally { await act('release_all'); }
    record.projectiles = [...seen.values()];
    const spent = record.after-record.before;
    if (ray) {
      assert.ok(record.beams>0 && spent>0 && spent%2===0 && !seen.size, 'paid visible death ray, no pulse');
      return;
    }
    if (i===3 || i===4) {
      assert.ok(seen.size>=2 && spent===seen.size, 'one charge per pulse');
      for (let j=1; j<record.projectiles.length; j++) {
        assert.ok(Math.abs(record.projectiles[j-1].y-record.projectiles[j].y)>2, 'alternating authored muzzles');
      }
    } else {
      const count = i===1 ? 5 : 1;
      assert.equal(spent,count,'one ammo transaction');
      assert.equal(seen.size,count,'real projectiles');
      if (i!==5) assert.ok(record.projectiles.every(p=>p.trail), 'attached trail on every round');
      if (i===5) assert.equal(record.projectiles[0].charge,stage);
    }
  }
  let entered=false, tested=false;
  try {
    const addItems = guns.map(name=>({name,value:{level:1,mods:[],shot:0,reloadCount:0}}));
    await call('save_clone',{fromSlot:seed,toSlot:slot,patches:{addItems}});
    const start = await call('session_start',{slot,runtimeMode:'formal_runtime',
      allowHeadlessFallback:true,bootTimeoutMs:65000,enterTimeoutMs:85000});
    entered=true;
    report.session=start.sessionEpoch;
    report.coreSha256=start.runtimeIdentity.coreSha256;
    const initial=await world();
    assert.equal(initial.scene.stageFlag,'房间');
    await until(v=>v.frame>=initial.frame+65 && !v.paused,'room admission');
    await act('move_to',{x:192,z:397,run:true,tolerance:12});
    await until(v=>!v.hero.navActive && v.hero.x<220,'left side of room');
    await delay(300);
    await key('right',2);
    await until(v=>v.hero.direction==='右','right facing');
    for (const i of [0,1,2,5,3,4]) {
      await equip(i);
      if (i===5) {
        for (const [time,stage] of [[5,1],[30,2],[55,3]]) await shoot(i,time,stage);
      } else if (i===3 || i===4) {
        await key('weapon_transform');
        await delay(260);
        assert.equal(resources(await world()).longGun.rayMode,i===4);
        await shoot(i,16,0,i===4);
      } else await shoot(i,i===1?16:5);
    }
    assert.equal((await world()).hero.id,initial.hero.id);
    tested=true;
  } finally {
    try {
      if (entered) {
        const exit = await call('session_save_and_exit',{timeoutMs:45000});
        assert.ok(exit.exitedCleanly && exit.saveAndExitResult?.shadowConfirmed && exit.playerSaveIntegrity?.ok);
        report.cleanExit=true;
        if (tested) await call('save_delete',{slot});
      } else {
        const s = await client.orchestrator.status();
        if (s.launch?.launchState==='Error' && !s.flashPid && !s.launch.saveRuntime && s.launch.save?.slot===slot)
          await client.orchestrator.shutdownSession({forceOnTimeout:false});
      }
      const check = verifyPlayerSavesUnchanged(baseline);
      assert.ok(check.ok);
      report.protectedFiles=check.checkedFiles;
      report.passed=tested && report.cleanExit===true;
    } finally { console.log(JSON.stringify(report)); }
  }
}
run(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1;});
