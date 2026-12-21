#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { arenaStageParameters } = require('./lib/arena-stage-parameters');
const { isNoahUnit, isBanditUnit, isZombieUnit, isOldModelRobot } = require('./lib/arena-faction-rules');

const ROOT = path.resolve(__dirname, '..');
const readJson = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const units = readJson('data/units/units.json');
const byType = new Map(units.map(unit => ['兵种' + unit.id, unit]));
const meta = readJson('data/arena/meta_teams.json');
const generated = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'launcher/web/modules/arena-meta-rosters.js'), 'utf8'), generated);
const web = generated.window.ArenaMetaRosters;
let passed = 0;
let failed = 0;

function test(name, run) {
    try {
        run();
        passed++;
        console.log('PASS ' + name);
    } catch (error) {
        failed++;
        console.error('FAIL ' + name + ': ' + error.message);
    }
}

const protectedType = type => !!(byType.get(type) && byType.get(type).NPC);
const protectedMember = member => protectedType(member.type)
    || !!((member.parameters || member.Parameters || {}).NPC);

test('sector 24 solo formation stays local to the stage', () => {
    const source = { motoIndependent: true, avoidRearWrecks: true, motoEscortDelay: 84 };
    assert.deepStrictEqual(arenaStageParameters(source), { avoidRearWrecks: true, motoEscortDelay: 84 });
    assert.strictEqual(source.motoIndependent, true);
    assert.strictEqual(arenaStageParameters({ motoIndependent: true }), undefined);
});

test('arena projection keeps unit parameters and drops story focus metadata', () => {
    const raw = {
        focusHudRole: 'protect', focusHudLabel: '黑龙', focusHudSuccessor: '步战',
        NPC: true, focusHudColor: 'red', empty: {}, off: false, blank: '', zero: 0,
        list: [null, { focusHudRole: 'boss' }, { 称号: '教主', focusHudLabel: '首领' }, []],
        wrapper: { list: [{ focusHudSuccessor: '步战' }] }
    };
    assert.deepStrictEqual(arenaStageParameters(raw), {
        NPC: true, focusHudColor: 'red', empty: {}, off: false, blank: '', zero: 0,
        list: [null, { 称号: '教主' }, []]
    });
    assert.strictEqual(raw.focusHudRole, 'protect');
    assert.strictEqual(arenaStageParameters({ wrapper: { focusHudRole: 'boss' } }), undefined);
    assert.strictEqual(arenaStageParameters({}), undefined);
});

test('generated rosters, parameter presets and custom match codes contain no story HUD tags', () => {
    for (const file of ['data/arena/meta_teams.json', 'launcher/web/modules/arena-meta-rosters.js',
            'launcher/web/modules/arena-unit-param-presets.js', 'launcher/web/modules/arena-custom-presets.js']) {
        const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
        assert(!/focusHud(?:Label|Role|Successor)/.test(text), file);
    }
});

test('Host faction/escalation source contains no protected NPC', () => {
    for (const [faction, roster] of Object.entries(meta.rosters)) {
        for (const unit of roster.units) {
            assert(!protectedMember(unit), faction + '/' + unit.type);
        }
    }
});

test('Web faction pools match the clean Host source', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(web.factions)), meta.rosters);
    for (const roster of Object.values(web.factions)) {
        assert(roster.units.every(unit => !protectedMember(unit)));
    }
});

test('story provenance retains all three protected sisters with their protection flag', () => {
    const teamId = '诺亚前线基地深处第二层/终结者占领的研究院.xml#9.0';
    for (const teams of [meta.teams]) {
        const team = teams.find(item => item.id === teamId);
        assert(team, 'missing story team');
        assert.deepStrictEqual(Array.from(team.members, member => member.type), ['兵种218', '兵种219', '兵种220']);
        assert(team.members.every(member => member.npc === true), 'missing NPC protection metadata');
    }
});

test('every retained member projects its effective NPC protection', () => {
    for (const teams of [meta.teams]) {
        for (const team of teams) {
            for (const member of team.members) {
                assert.strictEqual(member.npc === true, protectedMember(member), team.id + '/' + member.type);
            }
        }
    }
});

test('combat sisters and existing nonhostile combat candidates remain available', () => {
    const rockTypes = new Set(meta.rosters['摇滚公园'].units.map(unit => unit.type));
    for (const type of ['兵种50', '兵种51', '兵种52']) assert(rockTypes.has(type), type);
    const neutralCombat = meta.rosters['黑铁会'].units.find(unit => unit.type === '兵种90');
    assert(neutralCombat && neutralCombat.isHostile === false, 'nonhostile is not NPC protection');
    const calibrated = readJson('data/arena/arena_calibrated_rosters.json').rosters
        .find(roster => roster.id === 'roster-85b57b64c404023b');
    assert(calibrated && calibrated.members.every(member => !protectedMember(member)));
});

// Automatic selection moved to ArenaAuthoritySession. Its original behavior
// assertions are executed against the real C# generator below, never a JS copy:
// known sprite vs protected NPC; protected source teams; mixed NPC exclusion;
// protected humanoid fallback; per-sprite caps; default-unlocked faction behavior.

test('faction rosters remove deprecated factions and enforce Noah/bandit/zombie/special-unit purity', () => {
    for (const removed of ['忍者', '日本军', '波斯军', '亡灵/僵尸', '不死军团', '凤凰眷属', '魔神']) {
        assert(!(removed in meta.rosters), 'meta.rosters must not contain ' + removed);
        assert(!(removed in web.factions), 'web.factions must not contain ' + removed);
        assert(meta.teams.every(teamItem => teamItem.faction !== removed), 'meta.teams must not classify teams into ' + removed);
    }

    const factionsMeta = readJson('data/arena/arena_factions.json').factions;
    const enabledFactions = Object.keys(factionsMeta).filter(name => factionsMeta[name].enabled);
    assert.strictEqual(enabledFactions.length, 14, 'enabled factions must be exact 14');
    assert.deepStrictEqual(
        enabledFactions.filter(name => factionsMeta[name].defaultUnlocked === true).sort(),
        ['僵尸', '堕落城'],
        'only 僵尸 and 堕落城 may be defaultUnlocked'
    );

    for (const faction of ['天网', '异形', '僵尸']) {
        const pool = (meta.rosters[faction] && meta.rosters[faction].units) || [];
        assert(pool.length >= 4, faction + ' must retain >= 4 roster units');
        const noahUnits = pool.filter(unit => isNoahUnit(byType.get(unit.type) || unit));
        assert.deepStrictEqual(noahUnits, [], faction + ' must contain zero Noah units');
    }

    for (const faction of ['军阀势力', '狂野玫瑰']) {
        const pool = (meta.rosters[faction] && meta.rosters[faction].units) || [];
        assert(pool.length >= 4, faction + ' must retain >= 4 roster units');
        const polluted = pool.filter(unit => {
            const canon = byType.get(unit.type) || unit;
            return isBanditUnit(canon) || isZombieUnit(canon);
        });
        assert.deepStrictEqual(polluted, [], faction + ' must contain zero bandit/zombie units');
    }

    const warlordPool = meta.rosters['军阀势力'].units;
    assert(warlordPool.some(unit => unit.type === '兵种445'), '军阀势力 must include 闪流步兵 (兵种445)');
    assert.strictEqual(
        warlordPool.filter(unit => ['兵种58', '兵种228', '兵种231', '兵种239'].includes(unit.type) || String(unit.spritename).includes('牛仔')).length,
        0,
        '军阀势力 must exclude 牛仔'
    );

    const snowPool = meta.rosters['雪山'].units;
    assert.strictEqual(snowPool.length, 3, '雪山 must keep exact 3 frost entries without supplementation');
    assert.strictEqual(
        snowPool.filter(unit => ['兵种60', '兵种229'].includes(unit.type) || String(unit.spritename).includes('雪女')).length,
        0,
        '雪山 must exclude 魔女'
    );

    const wantedPool = meta.rosters['通缉犯'].units;
    for (const reqType of ['兵种58', '兵种59', '兵种60']) {
        assert(wantedPool.some(unit => unit.type === reqType), '通缉犯 must include ' + reqType);
    }
    assert(wantedPool.every(unit => ['兵种58', '兵种59', '兵种60'].includes(unit.type)), '通缉犯 must exclude friendly/ancient/epic variants');
    assert(wantedPool.every(unit => unit.maxPerWave === 1), '通缉犯 units must all set maxPerWave=1');
    assert.strictEqual(new Set(wantedPool.map(unit => unit.spritename)).size, 3, '通缉犯 must span 3 distinct spritenames');

    const uniPool = meta.rosters['大学'].units;
    assert.deepStrictEqual(
        Array.from(uniPool, unit => unit.type).sort(),
        ['兵种284', '兵种367', '兵种455', '兵种457'],
        '大学 must contain exact 4 designated units'
    );
    const uniBot = uniPool.find(unit => unit.type === '兵种367');
    assert(uniBot && !uniBot.maxPerWave, '大学 旧型号机器人 must stay repeatable (no maxPerWave)');
    for (const specialType of ['兵种284', '兵种455', '兵种457']) {
        const entry = uniPool.find(unit => unit.type === specialType);
        assert(entry && entry.maxPerWave === 1, '大学 special unit ' + specialType + ' must set maxPerWave=1');
    }

    const expectedExusiaiTypes = ['兵种361', '兵种362', '兵种363', '兵种364'];
    for (const [label, poolRaw] of [
        ['meta.rosters[天网]', (meta.rosters['天网'] && meta.rosters['天网'].units) || []],
        ['web.factions[天网]', Array.from((web.factions['天网'] && web.factions['天网'].units) || [])]
    ]) {
        const oldRobots = poolRaw.filter(unit => {
            const canon = byType.get(unit.type) || unit;
            return isOldModelRobot(canon) || unit.spritename === '敌人-旧型号机器人';
        });
        assert.strictEqual(oldRobots.length, 0, label + ' must exclude 旧型号机器人: ' + JSON.stringify(oldRobots.map(u => u.type)));
        const typesPresent = new Set(poolRaw.map(unit => unit.type));
        for (const reqType of expectedExusiaiTypes) {
            assert(typesPresent.has(reqType), label + ' must include ' + reqType);
        }
    }
});

test('unit catalog removes deprecated factions and enforces Noah/bandit/zombie purity', () => {
    const catalogSandbox = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'launcher/web/modules/arena-unit-catalog.js'), 'utf8'), catalogSandbox);
    const catalogUnits = Array.from((catalogSandbox.window.ArenaUnitCatalog && catalogSandbox.window.ArenaUnitCatalog.units) || []);
    assert(catalogUnits.length > 0, 'unit catalog must not be empty');
    const noahEntries = catalogUnits.filter(unit => isNoahUnit(byType.get(unit.type) || unit));
    assert.deepStrictEqual(noahEntries, [], 'death-match unit catalog must exclude every Noah unit');
    for (const removed of ['忍者', '日本军', '波斯军', '亡灵/僵尸', '不死军团', '凤凰眷属', '魔神']) {
        const leftover = catalogUnits.filter(unit => unit.faction === removed);
        assert.strictEqual(leftover.length, 0, 'catalog must not contain ' + removed + ' faction: ' + JSON.stringify(leftover.map(u => u.type)));
    }

    for (const faction of ['天网', '异形', '僵尸']) {
        const leakedNoah = catalogUnits.filter(unit => unit.faction === faction && isNoahUnit(byType.get(unit.type) || unit));
        assert.strictEqual(leakedNoah.length, 0, 'catalog ' + faction + ' must contain zero Noah units: ' + JSON.stringify(leakedNoah.map(u => u.type)));
    }

    const catalogOldSkynet = catalogUnits.filter(unit => unit.faction === '天网' && isOldModelRobot(byType.get(unit.type) || unit));
    assert.strictEqual(catalogOldSkynet.length, 0, 'catalog 天网 must exclude 旧型号机器人: ' + JSON.stringify(catalogOldSkynet.map(u => u.type)));
    for (const reqType of ['兵种361', '兵种362', '兵种363', '兵种364']) {
        const entry = catalogUnits.find(unit => unit.type === reqType);
        assert(entry && entry.faction === '天网', 'catalog must classify ' + reqType + ' under 天网');
    }
    const warlord445 = catalogUnits.find(unit => unit.type === '兵种445');
    assert(warlord445 && warlord445.faction === '军阀势力', 'catalog must classify 兵种445 under 军阀势力');
    assert.strictEqual(catalogUnits.filter(unit => unit.faction === '雪山' && ['兵种60', '兵种229'].includes(unit.type)).length, 0, 'catalog 雪山 must exclude 魔女');
    for (const reqType of ['兵种58', '兵种59', '兵种60']) {
        const entry = catalogUnits.find(unit => unit.type === reqType);
        assert(entry && entry.faction === '通缉犯', 'catalog must classify ' + reqType + ' under 通缉犯');
    }
    for (const reqType of ['兵种284', '兵种367', '兵种455', '兵种457']) {
        const entry = catalogUnits.find(unit => unit.type === reqType);
        assert(entry && entry.faction === '大学', 'catalog must classify ' + reqType + ' under 大学');
    }

    for (const faction of ['军阀势力', '狂野玫瑰']) {
        const leaked = catalogUnits.filter(unit => {
            if (unit.faction !== faction) return false;
            const canon = byType.get(unit.type) || unit;
            return isBanditUnit(canon) || isZombieUnit(canon);
        });
        assert.strictEqual(leaked.length, 0, 'catalog ' + faction + ' must contain zero bandit/zombie units: ' + JSON.stringify(leaked.map(u => u.type)));
    }
});

test('automatic eligibility runs the production Host generator and validator', () => {
    const runner = path.join(ROOT, 'tools/test-arena-authority-contract.js');
    assert(fs.existsSync(runner), 'Host contract runner is required; missing .NET is not a green skip');
    const result = require('child_process').spawnSync(process.execPath,
        [runner, '--focused', 'eligibility'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    assert.strictEqual(result.status, 0, 'production Host eligibility contract must pass');
});

console.log(`Arena combat eligibility: ${passed} passed, ${failed} failed.`);
if (failed) process.exitCode = 1;
