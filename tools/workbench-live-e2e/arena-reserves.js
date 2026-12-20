#!/usr/bin/env node
'use strict';
// Real isolated candidate, real AS2 snapshot. No player slot, input replay or injected enter response.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { HarnessOrchestrator, resolveRuntimeExecutable } = require('../cf7-agent/harness-orchestrator');
const { assertAgentSlot } = require('../cf7-agent/player-save-guard');
const root = path.resolve(__dirname, '../..');
const fixture = 'rank10-reserves-v1';
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

function prepareSlot(slot, sample) {
  assertAgentSlot(slot);
  const dir = path.join(root, 'saves');
  const source = path.join(dir, 'cf7_agent_cfn520_template.json');
  assert(!fs.lstatSync(dir).isSymbolicLink() && fs.lstatSync(source).isFile(), 'Expected local test template');
  const data = readJson(source);
  assert(data['0'][2] >= 150000 && data['0'][3] === 99, 'Fixture requires level 99 and a full deposit');
  if (sample) {
    // Block both exact presets while preserving the visible beast and its stage group.
    const excluded = new Set(['敌人-拼命之王', '敌人-EXUSIAI指挥官']);
    const units = readJson(path.join(root, 'data/units/units.json'));
    const entries = units.map(u => u.spritename).filter(s => s && !excluded.has(s));
    data.others.击杀统计.byType = Object.fromEntries(entries.map(s => [s, 1]));
  }
  fs.writeFileSync(path.join(dir, slot + '.json'), JSON.stringify(data), { flag: 'wx' });
}

async function waitFor(read, ms, message) {
  const deadline = Date.now() + ms;
  do {
    const ok = await read();
    if (ok) return ok;
    await sleep(300);
  } while (Date.now() < deadline);
  throw new Error(message);
}

// Read only the selected public tier and its actual UI. No hidden opponents in the report.
function tierTen() {
  if (!window.ArenaPanel || !window.Panels || Panels.getActive() !== 'arena') return null;
  const state = ArenaPanel.getState();
  const cards = ArenaPanel.getCards();
  const i = cards.findIndex(c => c.mode === 'standard' && c.index === 10 && !c.isHiddenChallenge);
  if (i < 0 || !state.previewPlans[i] || state.previewPendingCount) return null;
  const plan = state.previewPlans[i], card = cards[i], rows = state.previewCache[i];
  const button = document.querySelector('.arena-detail-confirm');
  return { index: i, selected: state.selectedCardIdx === i, enabled: !!button && !button.disabled,
    kind: plan.kind, source: plan.source, equivalent: plan.equivalentCount, known: state.knownEnemyCount,
    deposit: card.deposit, reward: card.reward, money: state.snapshot.money, generation: plan.generation,
    meta: document.getElementById('arena-detail-meta').textContent,
    members: rows.map(o => ({type:o.type, level:o.level, group:o.sourceGroupId,
      source:o.sourceGroupName, parameters:o.parameters})) };
}

// Only normal input, scoped to a single, positively acknowledged standard challenge.
// Never repeat a submission or act outside the test slot. Stop on death or scene exit.
async function observeBattle(harness, slot, log, first) {
  const deadline = Date.now() + 360000;
  let lastSpawn = first.arena.spawned, lastFrame = -1, lastSwitch = -100, peak = first.arena.alive;
  let lastHit = -100, lastMedicine = -100, lastSkill = -100, lastReload = -100;
  let progressFrame = -1, defeated = 0, previousInput = '';
  while (Date.now() < deadline) {
    await sleep(180);
    const reply = await harness.worldSnapshot({});
    assert(reply.ok && reply.data && reply.data.slot === slot, 'Lost dedicated slot');
    const {frame, hero, units, arena, paused, money} = reply.data;
    if (!arena || !hero || !hero.present || hero.hp <= 0) {
      log('战斗停止', {frame, arena, hp:hero?.hp, money});
      break;
    }
    if (lastFrame === frame) continue;
    lastFrame = frame;
    peak = Math.max(peak, arena.alive);
    const targets = (units || []).filter(u => u.faction === 'enemy' && u.hp > 0);
    if (progressFrame < 0 || defeated !== arena.spawned - arena.alive) {
      progressFrame = frame;
      defeated = arena.spawned - arena.alive;
    }
    log('战斗取样', {frame, money, arena, paused, hp:hero.hp, mode:hero.attackMode,
      state:hero.state, mask:hero.virtualMask, spent:hero.gunPose?.mainSpent,
      x:hero.x, z:hero.z, direction:hero.direction, targets:targets.length, reloading:hero.reloading});
    assert.equal(arena.total, 24);
    assert(!arena.blocked && arena.spawned >= lastSpawn && arena.spawned <= 24);
    assert.equal(arena.pending, 24 - arena.spawned);
    assert(arena.alive >= 0 && peak <= 12);
    assert.equal(arena.victoryFrozen, arena.pending > 0);
    if (arena.spawned > lastSpawn) {
      log('补刷', {frame, previous:lastSpawn, arena});
      lastSpawn = arena.spawned;
    }
    if (arena.spawned === 24 && !arena.victoryFrozen) {
      log('替补全部生成并解除判胜冻结', {frame, peak, arena, money});
      return;
    }
    if (paused || !targets.length || hero.reloading || frame - lastSwitch < 14) continue;
    let keys = [], durationFrames = 5;
    const stalled = frame - progressFrame;
    if (hero.hp < hero.maxHp * 0.6 && frame - lastMedicine > 55) {
      keys = ['drug_1']; lastMedicine = frame;
    } else if (hero.attackMode !== '长枪' && frame - lastSwitch > 60 && stalled < 180) {
      // The test template maps key 4 to the long gun. The old switch_weapon shortcut
      // no longer cycles modes in the player template. Use the actual harness key.
      keys = ['key:52']; lastSwitch = frame; durationFrames = 14;
    } else if (stalled > 90 && hero.attackMode === '长枪' && frame - lastReload > 165) {
      keys = ['reload']; lastReload = frame;
    } else if (stalled > 180 && frame - lastSkill > 45) {
      const skill = [7, 6, 4, 3, 2][Math.floor(stalled / 50) % 5];
      keys = ['quick_skill_' + skill]; lastSkill = frame; durationFrames = 6;
    } else {
      const cost = u => Math.abs(u.z - hero.z) * 4 + Math.abs(u.x - hero.x);
      const target = targets.sort((a,b) => cost(a) - cost(b))[0];
      const dx = target.x - hero.x, dz = target.z - hero.z;
      if (Math.abs(dz) > 22) keys.push(dz > 0 ? 'down' : 'up');
      if (stalled > 100 && stalled % 100 < 45)
        keys.push(hero.x > 900 ? 'left' : 'right');
      else if (Math.abs(dx) > 450 || (dx > 15 && hero.direction === '左') || (dx < -15 && hero.direction === '右'))
        keys.push(dx > 0 ? 'right' : 'left');
      if ((stalled < 100 || stalled % 100 >= 45) && (Math.abs(dz) < 40 || frame - lastHit > 15)) {
        keys.push('attack'); lastHit = frame;
      }
    }
    // hold_keys adds to the current mask. Release the previous direction before changing
    // combinations so left+right or a held trigger cannot latch across a whole fight.
    const combo = keys.join('+');
    if (previousInput && previousInput !== combo) {
      const released = await harness.worldAct({act:'release_all'});
      assert(released.ok, 'Cannot release previous harness input');
    }
    previousInput = combo;
    if (keys.length) {
      const result = await harness.worldAct({act:'hold_keys', keys, durationFrames});
      assert(result.ok, 'Battle input refused: ' + result.error);
    }
  }
  throw Error('Full refill not witnessed. Last spawn count: ' + lastSpawn);
}

async function run(mode, expectedRoot) {
  assert(['--open', '--probe', '--battle', '--normal'].includes(mode), 'Use --open, --probe, --battle or --normal');
  const probe = mode === '--probe' || mode === '--battle', sample = mode !== '--normal';
  const bin = resolveRuntimeExecutable(root, 'isolated_candidate');
  if (expectedRoot) assert.equal(path.resolve(bin.deploymentRoot), path.resolve(expectedRoot), 'Unexpected candidate');
  if (!probe) {
    // The interactive entry uses the normal Guardian singleton. Do not close or take it
    // over from another project, and don't create a save while another owner is active.
    const guard = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; $m=$null; if([Threading.Mutex]::TryOpenExisting('Global\\CF7ME_Guardian',[ref]$m)){$m.Dispose();exit 3};exit 0"
    ], {windowsHide:true});
    if (guard.status === 3) throw Error('已有游戏启动器在运行。请保存并正常退出旧窗口，然后再双击本入口。');
    assert.equal(guard.status, 0, '无法确认启动器是否空闲');
  }
  const slot = 'cf7_agent_cfn520_' + (sample ? 'fixed_' : 'normal_') + crypto.randomBytes(4).toString('hex');
  assert(slot.length <= 32, 'Slot exceeds Bootstrap limit');
  const dir = path.join(root, 'tmp', 'cfn520', slot);
  fs.mkdirSync(dir, { recursive: true });
  const log = (phase, data) => {
    fs.appendFileSync(path.join(dir, 'run.jsonl'), JSON.stringify({utc:new Date().toISOString(),phase,data})+'\n');
    console.log(phase, typeof data === 'string' ? data : '');
  };
  log('候选', bin.deploymentRoot);
  log('测试槽', slot);
  prepareSlot(slot, sample);
  if (!probe) {
    console.log('欢迎页已指定独立测试档。进入游戏后，请到竞技场打开标准挑战。');
    if (sample) console.log('首次打开先选段位 10，不重抽。核对等效 4、实体 24、押金 150000 后手动签约。');
    const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(root, 'automation/start.ps1'), '-CandidateRoot', bin.deploymentRoot
    ], {cwd:root, env:{...process.env, CF7_ARENA_ACCEPTANCE_SLOT:slot}, stdio:'inherit'});
    log('常规窗口', {exit:result.status, sample});
    assert.equal(result.status, 0, '候选启动失败，请保留此窗口中的报错');
    return;
  }
  const harness = new HarnessOrchestrator(root);
  try {
    const session = await harness.startSession({ runtimeMode:'isolated_candidate', slot,
      arenaFixture:fixture, bootTimeoutMs:90000, enterTimeoutMs:120000 });
    assert(session.ok && session.slot === slot, 'Test slot startup failed: '+ (session.enterResult?.error || session.status || 'unknown'));
    log('启动成功', { pid:session.corePid, identity:session.runtimeIdentity, slot, fixture,
      requestedNoCapture:process.env.CF7_R1_PASSIVE_PROBE_NO_WGC === '1' });
    const opened = await harness.panelOpen({panel:'arena', timeoutMs:20000});
    log('打开竞技场', {success:opened.success,error:opened.error});
    assert(opened.success, 'Arena open failed: ' + opened.error);
    const read = async () => {
      const res = await harness.webAct({action:'eval_readonly',script:'('+tierTen.toString()+')()'});
      if (!res.success) log('面板查询', {error:res.error});
      return res.success && res.result;
    };
    const ready = await waitFor(read, 40000, 'Arena previews not ready');
    await harness.webScreenshot({outputPath:path.join(dir, 'cards.png')});
    log('段位 10', ready);
    assert.equal(ready.source, 'meta-team');
    assert.equal(ready.equivalent, 4);
    assert.equal(ready.deposit, 150000);
    assert.equal(ready.reward, 300000);
    assert.equal(ready.members.length, 24);
    assert.equal(new Set(ready.members.map(x => x.group)).size, 4);
    assert(ready.members.some(x => x.type === '兵种185' && x.level === 60 && x.source === '坠毁的飞船入口'));
    const select = await harness.webAct({action:'click', selector:'.arena-card[data-index="'+ready.index+'"]'});
    assert(select.success, 'Missing tier 10 card');
    const selected = await waitFor(async () => {
      const s = await read();
      return s && s.selected && s.enabled && s;
    }, 12000, 'Confirm unavailable');
    assert.equal(selected.generation, ready.generation);
    assert.deepEqual(selected.members, ready.members);
    log('待签约', selected.meta);
    await harness.webScreenshot({outputPath:path.join(dir, 'preview.png')});
    const submit = await harness.webAct({action:'click',selector:'.arena-detail-confirm'});
    assert(submit.success, 'Confirm dispatch failed');
    log('已点击一次签约', {generation:selected.generation});
    const first = await waitFor(async () => {
      const snapshot = await harness.worldSnapshot({});
      if (!snapshot.ok || !snapshot.data) { log('快照未就绪',{error:snapshot.error}); return false; }
      const {slot:current, money, arena, frame, scene} = snapshot.data;
      assert.equal(current, slot);
      log('场景', {money,frame,scene,arena});
      return arena && arena.spawned > 0 && {money,arena};
    }, 60000, 'No native roster observed. Do not retry the same submission.');
    assert.equal(first.money, ready.money - ready.deposit);
    assert.equal(first.arena.total, 24);
    assert.equal(first.arena.spawned, 12);
    assert.equal(first.arena.pending, 12);
    assert.equal(first.arena.blocked, false);
    assert.equal(first.arena.victoryFrozen, true);
    log('首批和押金检查通过', first);
    if (mode === '--battle') await observeBattle(harness, slot, log, first);
  } finally {
    if (harness.activeSession) {
      const closed = await harness.shutdownSession({forceOnTimeout:false});
      log('退出测试', closed);
      assert(closed.ok, 'Dedicated candidate did not exit cleanly');
    }
  }
}

if (require.main === module) run(process.argv[2], process.argv[3]).catch(e => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
