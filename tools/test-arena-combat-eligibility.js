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
    for (const teams of [meta.teams, web.teams]) {
        const team = teams.find(item => item.id === teamId);
        assert(team, 'missing story team');
        assert.deepStrictEqual(Array.from(team.members, member => member.type), ['兵种218', '兵种219', '兵种220']);
        assert(team.members.every(member => member.npc === true), 'missing NPC protection metadata');
    }
});

test('every retained member projects its effective NPC protection', () => {
    for (const teams of [meta.teams, web.teams]) {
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

// Execute the production sampler with deterministic randomness. Only rendering
// and the transport are stubbed; team selection, expansion and filtering are real.
function sampler(catalog, randomFn) {
    const state = {
        _knownEnemies: {}, _knownEnemyCount: 0,
        _snapshot: { arenaAuthority: { calibratedRosters: [] } },
        _activeCards: [{ id: 'eligibility-test', standardRole: 'monster', levelMin: 60, levelMax: 60, opponentCount: 1 }],
        _previewPending: {}, _pendingReq: {}, _cardKind: {}, _monsterSquad: {},
        _previewCache: {}, _previewError: {}, _cardEls: [], _selectedCardIdx: -1,
        _detailOpponentsEl: { innerHTML: '' },
        _reqSeq: 0, _session: 1
    };
    const fixedMath = Object.create(Math);
    fixedMath.random = randomFn || (() => 0);
    const context = {
        window: { ArenaCore: { state }, ArenaMetaRosters: catalog },
        ArenaCore: { state }, Math: fixedMath,
        ArenaShell: { rostersAvailable: () => true },
        ArenaChallengeBrowser: {
            STANDARD_OPPONENT_CAP: 6, HIDDEN_MIXED_TEAM_MAX_UNITS: 8,
            renderCardSummary() {}, updateCardStates() {}, renderDetailMeta() {}, renderOpponents() {}
        },
        ArenaCustomEditor: {
            customHasParameters: value => !!value && Object.keys(value).length > 0,
            cloneCustomParameters: value => JSON.parse(JSON.stringify(value))
        },
        Bridge: { send() { throw new Error('unexpected mercenary transport'); } }
    };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'launcher/web/modules/arena/arena-preview-authority.js'), 'utf8'), context);
    const api = context.window.ArenaPreviewAuthority;
    api.setKnownEnemies(units.map(unit => unit.spritename));
    return { api, state };
}

function member(id, extra) {
    const unit = byType.get('兵种' + id);
    return Object.assign({ type: '兵种' + id, name: unit.name, spritename: unit.spritename,
        level: 60, count: 1, npc: !!unit.NPC }, extra);
}

function team(id, members) {
    return { id, sourceName: id, faction: '摇滚公园', levelMin: 60, levelMax: 60,
        avgLevel: 60, powerRating: members.length * 60, unitCount: members.length,
        distinctTypes: members.length, members };
}

test('known sprite never unlocks its protected NPC variant', () => {
    const { api } = sampler(web);
    const candidates = [member(218), member(219), member(220), member(50), member(51), member(52), member(93)];
    assert.deepStrictEqual(Array.from(api.filterKnownUnits(candidates), unit => unit.type),
        ['兵种50', '兵种51', '兵种52', '兵种93']);
});

test('standard monster cards reject protected source teams without deleting provenance', () => {
    const catalog = { factions: {}, mercenaries: [], teams: [
        team('protected-story', [member(218), member(219), member(220)]),
        team('combat', [member(50), member(51), member(52)])
    ] };
    const { api, state } = sampler(catalog);
    api.requestPreviewForCard(0);
    assert(state._monsterSquad[0]);
    assert(state._monsterSquad[0].opponents.every(unit => ['兵种50', '兵种51', '兵种52'].includes(unit.type)));
    assert.strictEqual(catalog.teams.length, 2, 'sampler must not mutate the source catalog');
});

test('mixed real-team fallback excludes protected nonhuman members', () => {
    const humanUnit = units.find(unit => /主角/.test(unit.spritename) && !unit.NPC);
    const human = member(humanUnit.id, { humanoid: true });
    const { api } = sampler({ factions: {}, mercenaries: [], teams: [
        team('protected-mixed', [human, member(218)]),
        team('combat-mixed', [human, member(50)])
    ] });
    const squad = api.sampleMixedSquadForTests({ levelMin: 60, levelMax: 60, opponentCount: 2 });
    assert(squad && squad.teamId === 'combat-mixed');
    assert(squad.opponents.every(unit => unit.type !== '兵种218'));
});

test('synthetic fallback cannot recycle a protected humanoid template', () => {
    const humanUnit = units.find(unit => /主角/.test(unit.spritename) && !unit.NPC);
    const human = member(humanUnit.id, { humanoid: true, npc: true });
    const monster = Object.assign(member(50), { minLevel: 60, maxLevel: 60, weight: 1 });
    const { api } = sampler({ factions: { test: { units: [monster] } }, mercenaries: [],
        teams: [team('protected-template', [human])] });
    assert.strictEqual(api.sampleSyntheticMixedSquadForTests({ levelMin: 60, levelMax: 60, opponentCount: 2 }), null);
});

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

test('weighted faction sampling enforces maxPerWave per spritename and defaultUnlocked bypass', () => {
    const draws = [0.6, 0.6, 0.75, 0.9, 0.1];
    let drawIdx = 0;
    const { api, state } = sampler(web, () => {
        const val = draws[drawIdx % draws.length];
        drawIdx++;
        return val;
    });
    const runFallen = (idx, card) => {
        delete state._cardKind[idx];
        delete state._monsterSquad[idx];
        delete state._previewError[idx];
        state._activeCards[idx] = Object.assign({ isFallen: true }, card);
        api.requestPreviewForCard(idx);
        return state._monsterSquad[idx];
    };

    const wantedSquad = runFallen(0, { id: 'fallen-通缉犯', faction: '通缉犯', levelMin: 45, levelMax: 60, opponentCount: 5 });
    assert(wantedSquad && wantedSquad.opponents.length === 3, '通缉犯 must clamp to 3 distinct opponents');
    assert.strictEqual(new Set(wantedSquad.opponents.map(o => o.spritename)).size, 3, '通缉犯 must not duplicate spritename in one wave');

    // Run repeated draws biased toward special units to prove each special sprite never exceeds 1 per wave.
    for (let trial = 0; trial < 5; trial++) {
        drawIdx = trial;
        const uniSquad = runFallen(0, { id: 'fallen-大学', faction: '大学', levelMin: 16, levelMax: 30, opponentCount: 4 });
        assert(uniSquad && uniSquad.opponents.length === 4, '大学 must sample 4 opponents');
        const spCounts = {};
        for (const opp of uniSquad.opponents) spCounts[opp.spritename] = (spCounts[opp.spritename] || 0) + 1;
        for (const sp of ['敌人-Tomboy', '敌人-Codex黑仔', '敌人-体育老师']) {
            assert((spCounts[sp] || 0) <= 1, '大学 special unit ' + sp + ' must appear at most once per wave');
        }
    }

    api.setKnownEnemies([]);
    assert(runFallen(0, { id: 'fallen-僵尸', faction: '僵尸', levelMin: 35, levelMax: 50, opponentCount: 5, defaultUnlocked: true }).opponents.length === 5,
        '僵尸 must sample when knownEnemies=[] with defaultUnlocked');
    assert(runFallen(0, { id: 'fallen-堕落城', faction: '堕落城', levelMin: 45, levelMax: 60, opponentCount: 5, defaultUnlocked: true }).opponents.length === 5,
        '堕落城 must sample when knownEnemies=[] with defaultUnlocked');
    assert.strictEqual(runFallen(0, { id: 'fallen-军阀势力', faction: '军阀势力', levelMin: 45, levelMax: 60, opponentCount: 5, defaultUnlocked: false }), undefined,
        '军阀势力 must still require knownEnemies');
});

console.log(`Arena combat eligibility: ${passed} passed, ${failed} failed.`);
if (failed) process.exitCode = 1;
