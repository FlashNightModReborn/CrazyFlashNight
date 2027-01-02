'use strict';
// Exact production AS2 functions executed in Node with in-memory ports.
// Not evidence of AVM1, SOL durability, WebView2/Host integration or CS6 compilation.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {createSource} = require('../player-stat-refresh/source');
const root = path.resolve(__dirname, '../..');
const baseline = '9ea2a04af6b508eedc337e793954f28b1d137cc8';
const canonicalPath = 'scripts/类定义/org/flashNight/neur/Server/SettingsCanonical.as';
const savePath = 'scripts/类定义/org/flashNight/neur/Server/SaveManager.as';
const panelPath = 'scripts/类定义/org/flashNight/arki/ui/GameSettingsPanelService.as';
const authorityPath = 'scripts/类定义/org/flashNight/neur/Server/SettingsAuthority.as';
const schema = JSON.parse(fs.readFileSync(path.join(root, 'launcher/contracts/settings-authority.v2.json'), 'utf8'));
const source = createSource(root);
const results = [];
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const noop = () => {};
function check(name, run) {
    try { run(); } catch (error) { error.message = name + ': ' + error.message; throw error; }
    results.push({name, status:'passed'});
}
// AVM1 treats null and empty strings as NaN on Number conversion.
const as2Number = value => value == null || typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
const as2NaN = value => Number.isNaN(as2Number(value));
function legacySettings() {
    const value = {};
    schema.vector.s.forEach((encoded, i) => {
        value[schema.settings[i]] = schema.booleanIndexes.includes(i) ? encoded === 1
            : i === 6 ? encoded / 10 : i === 13 ? schema.playModes[encoded] : encoded;
    });
    return value;
}
const savedKeys = schema.keys.map((id, i) => [id, id, schema.vector.k[i]]);
const wireKeys = schema.keys.map((id, i) => ({id, keyCode:schema.vector.k[i]}));
function buildCanonical(reader = source) {
    return reader.methods(canonicalPath, ['integer', 'isBooleanIndex', 'encode'], {
        Array, Number:as2Number, isNaN:as2NaN, Math,
        SettingsCanonicalSchema:{SETTING_IDS:schema.settings, KEY_IDS:schema.keys,
            BOOLEAN_INDEXES:schema.booleanIndexes, PLAY_MODES:schema.playModes,
            LEVEL_UP_POLICIES:schema.levelUpPolicies}
    });
}
const canonical = buildCanonical();
const oldSettings = legacySettings();
const immediate = {...oldSettings, levelUpPolicy:'immediate'};
const deferred = {...oldSettings, levelUpPolicy:'transition'};
const oldBytes = canonical.encode(oldSettings, savedKeys, true);
const immediateBytes = canonical.encode(immediate, savedKeys, true);
const deferredBytes = canonical.encode(deferred, savedKeys, true);
const sha256 = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

check('legacy_receipt_bytes_and_digest_are_unchanged', () => {
    assert.equal(Buffer.byteLength(oldBytes, 'utf8'), schema.vector.payloadBytes);
    assert.equal(sha256(oldBytes), schema.vector.settingsDigest);
    assert.equal(canonical.encode(oldSettings, wireKeys, false), oldBytes);
});
check('policy_is_explicitly_in_v2_bytes_in_both_wire_shapes', () => {
    assert(immediateBytes.startsWith('cf7.settings.payload.v2|'));
    assert(immediateBytes.includes('|s14=0|'));
    assert(deferredBytes.includes('|s14=1|'));
    assert.notEqual(sha256(immediateBytes), sha256(oldBytes));
    assert.notEqual(sha256(deferredBytes), sha256(immediateBytes));
    assert.equal(canonical.encode(immediate, wireKeys, false), immediateBytes);
    assert.equal(canonical.encode(deferred, wireKeys, false), deferredBytes);
});
for (const [name, value] of [['missing',undefined], ['null',null], ['bool',true], ['number',1],
    ['old_alias','deferred'], ['object',{}], ['array',[]], ['empty','']]) {
    check('canonical_rejects_own_invalid_policy_' + name, () => {
        assert.equal(canonical.encode({...oldSettings, levelUpPolicy:value}, savedKeys, true), null);
    });
}
check('canonical_never_drops_unknown_fields_or_fills_missing_fields', () => {
    assert.equal(canonical.encode({...immediate, futurePolicy:true}, savedKeys, true), null);
    assert.equal(canonical.encode({...immediate, growthPolicy:{effective:'immediate',reason:'immediate'}}, savedKeys, true), null);
    assert.equal(canonical.encode({...deferred, reason:'battle'}, savedKeys, true), null);
    const missing = {...immediate}; delete missing.jukeboxPlayMode;
    assert.equal(canonical.encode(missing, savedKeys, true), null);
    assert.equal(canonical.encode({...oldSettings, futurePolicy:true}, savedKeys, true), null);
});

function buildSave(reader = source) {
    const sound = {volume:42,bgm:55,override:false,random:false,mode:'albumLoop',
        getGlobalVolume(){return this.volume;},getBGMVolume(){return this.bgm;},
        getJukeboxOverride(){return this.override;},getTrueRandom(){return this.random;},getPlayMode(){return this.mode;},
        setGlobalVolume(v){this.volume=v;},setBGMVolume(v){this.bgm=v;},
        setJukeboxOverride(v){this.override=v;},setTrueRandom(v){this.random=v;},setPlayMode(v){this.mode=v;}};
    const weather = {enableDayNightCycle:true,pauseDayNightCycle:false,useFilterRendering:true,
        setCycleEnabled(v){this.enableDayNightCycle=v;},setCyclePaused(v){this.pauseDayNightCycle=v;}};
    const r = {levelUpPolicy:'transition',等级:40,经验值:40000000,技能点数:123,身价:40000,
        soundEffectManager:sound,帧计时器:{性能等级上限:1},是否阴影:true,是否视觉元素:true,
        cameraZoomToggle:true,basicZoomScale:1.2,立绘类型:1,
        主角是否升级(){throw new Error('settings_must_not_settle_growth');},
        主角属性初始化(){throw new Error('settings_must_not_rebuild_actor');}};
    const globals = {Array,Number:as2Number,isNaN:as2NaN,Math,_root:r,_settingsMigrationPending:false,_dirtyGeneration:0,
        WeatherSystem:{getInstance:()=>weather},
        org:{flashNight:{arki:{camera:{HorizontalScroller:{refreshConfiguration:noop}}}}}};
    const methods = reader.methods(savePath,
        ['ReadRuntimeSettingsRaw', 'applySettings', 'hasPendingSettingsMigration', 'clearPendingSettingsMigration'],globals);
    return {r,methods};
}
for (const value of [undefined, null, {}, {levelUpPolicy:'corrupt'}, {levelUpPolicy:true}, {levelUpPolicy:1}]) {
    check('load_admission_resets_old_or_invalid_policy_' + JSON.stringify(value), () => {
        const f = buildSave();
        f.methods.applySettings(value);
        assert.equal(f.r.levelUpPolicy, 'immediate');
        assert.equal(f.methods.hasPendingSettingsMigration(), true);
        assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数,f.r.身价],[40,40000000,123,40000]);
    });
}
check('normal_apply_changes_only_preference_and_raw_read_has_no_default', () => {
    const f = buildSave();
    for (const policy of ['transition', 'immediate']) {
        f.methods.applySettings({...oldSettings,levelUpPolicy:policy});
        assert.equal(f.r.levelUpPolicy, policy);
        assert.equal(f.methods.hasPendingSettingsMigration(), false);
        assert.equal(f.methods.ReadRuntimeSettingsRaw().levelUpPolicy, policy);
        assert.deepEqual([f.r.等级,f.r.经验值,f.r.技能点数,f.r.身价],[40,40000000,123,40000]);
    }
    delete f.r.levelUpPolicy;
    const raw = f.methods.ReadRuntimeSettingsRaw();
    assert.equal(raw.levelUpPolicy, undefined);
    assert.equal(canonical.encode(raw, savedKeys, true), null);
});
const panel = source.methods(panelPath,
    ['hasOnly', 'isBoolean', 'isIntegerInRange', 'isNumberInRange', 'validateSettings'],
    {Array,Number:as2Number,isNaN:as2NaN,Math});
check('settings_apply_requires_new_field_and_exact_enums', () => {
    for (const policy of ['immediate', 'transition']) {
        assert.equal(panel.validateSettings({...oldSettings,levelUpPolicy:policy}).levelUpPolicy, policy);
    }
    assert.equal(panel.validateSettings(oldSettings), null);
    for (const policy of [null,undefined,1,true,'deferred','',{},[]]) {
        assert.equal(panel.validateSettings({...oldSettings,levelUpPolicy:policy}), null);
    }
    assert.equal(panel.validateSettings({...immediate,effective:'transition'}), null);
    assert.equal(panel.validateSettings({...deferred,reason:'battle'}), null);
    assert.equal(panel.validateSettings({...deferred,growthPolicy:{effective:'transition',reason:'battle'}}), null);
});
check('snapshot_projects_readonly_growthPolicy_reason_without_altering_15_field_canonical_bytes', () => {
    const r = {levelUpPolicy:'transition', 当前为战斗地图:true, savePath:'slot_a',
        gameworld:{}, isChallengeMode:() => false, _saveExt:{}};
    const rules = source.methods('scripts/类定义/org/flashNight/arki/unit/PlayerGrowthRules.as',
        ['whole','isDeferred'], {_root:r, Number:as2Number, isFinite, isNaN:as2NaN, Math});
    const snapshotApi = source.methods(panelPath, ['buildSnapshot'], {
        _root:r, _revision:7, _previewLease:null, PlayerGrowthRules:rules,
        SaveManager:{getInstance:() => ({ReadRuntimeSettingsRaw:() => ({...oldSettings, levelUpPolicy:r.levelUpPolicy})})},
        readAuthoritySettings:() => ({...oldSettings, levelUpPolicy:r.levelUpPolicy}),
        projectKeyBindings:() => wireKeys, projectDefaultBindings:() => wireKeys, projectAllowedKeyCodes:() => [],
        isChallengeMode:() => r.isChallengeMode(), modeLabel:() => r.isChallengeMode() ? '挑战' : '困难',
        buildCheatHelp:() => [], buildForceControls:() => ({}),
        buildKeyMigrationNotice:() => '', buildDayNightClock:() => null,
        org:{flashNight:{arki:{unit:{PlayerGrowthRules:rules}, camera:{HorizontalScroller:{buildPreviewSnapshot:() => null}}}}}
    });
    const cases = [
        ['transition', true, false, null, {effective:'transition', reason:'battle'}, deferredBytes],
        ['transition', true, true, {bookId:'cf6-sting', slot:'slot_a'}, {effective:'transition', reason:'battle'}, deferredBytes],
        ['transition', false, false, null, {effective:'immediate', reason:'non_battle'}, deferredBytes],
        ['immediate', true, false, null, {effective:'immediate', reason:'immediate'}, immediateBytes],
        ['immediate', false, false, null, {effective:'immediate', reason:'immediate'}, immediateBytes]
    ];
    for (const [policy, battle, challenge, bookRun, expected, expectedBytes] of cases) {
        r.levelUpPolicy = policy;
        r.当前为战斗地图 = battle;
        r.isChallengeMode = () => challenge;
        r._saveExt = bookRun ? {bookRun} : {};
        const snap = snapshotApi.buildSnapshot(true);
        assert.deepEqual(clone(snap.growthPolicy), expected);
        assert.equal(Object.keys(snap.settings).length, 15);
        assert.equal(snap.settings.growthPolicy, undefined);
        assert.equal(snap.settings.reason, undefined);
        assert.equal(canonical.encode(snap.settings, wireKeys, false), expectedBytes);
    }
});

function buildAuthority(rawCanonical, confirmation, admission = 'allowed') {
    const metadata = {contextId:'ctx.fixture',saveOwnerId:'owner.fixture',originNamespaceDigest:'origin.fixture',
        writeAdmission:admission,rawCanonical,recoveryConfirmation:confirmation};
    const globals = {Array,Number:as2Number,isNaN:as2NaN,Math,SettingsCanonical:canonical,
        PersistedSnapshot:{clone,cloneArrayData:clone},
        _metadata:undefined,_owner:undefined,_slot:undefined,_epoch:undefined,_settings:undefined,_keys:undefined,
        _canonical:undefined,_stateToken:undefined,_revision:0,_ordinal:0,_preview:null,_operation:null,
        _mutationInProgress:false,_authorityUnknown:false,_confirmedToken:undefined,_confirmation:'none',
        _recoveryObserved:false,_hostHold:null};
    const methods = source.methods(authorityPath,
        ['SettingsAuthority','contextId','ownerId','originDigest','mint','capture','installRecovery','sample','requiresSave','writeAdmission','state','readCommitted','operation'],globals);
    methods.SettingsAuthority(metadata, {}, 'cf7_agent_growth_policy', 'epoch.current');
    return methods;
}
for (const confirmation of ['none', 'cold_read_current']) {
    check('legacy_cold_receipt_cannot_confirm_migrated_projection_' + confirmation, () => {
        const authority = buildAuthority(oldBytes, confirmation);
        assert.equal(authority.capture(immediate, savedKeys), true);
        authority.installRecovery('json');
        assert.equal(authority.writeAdmission(), 'allowed');
        assert.equal(authority.state(true).durable, false);
        assert.equal(authority.state(true).confirmation, 'none');
        assert.equal(authority.state(true).migrationPending, true);
        assert.equal(authority.operation(), null);
        assert.equal(authority.readCommitted().canonical, immediateBytes);
    });
}
check('unchanged_old_receipt_remains_verifiable_without_migration', () => {
    const authority = buildAuthority(oldBytes, 'cold_read_current');
    assert.equal(authority.capture(oldSettings, savedKeys), true);
    authority.installRecovery('json');
    assert.equal(authority.state(false).durable, true);
    assert.equal(authority.state(false).confirmation, 'cold_read_current');
});
check('current_receipt_requires_exact_policy_and_admitted_json_origin', () => {
    const confirmed = buildAuthority(immediateBytes, 'cold_read_current');
    assert.equal(confirmed.capture(immediate, savedKeys), true);
    confirmed.installRecovery('json');
    assert.equal(confirmed.state(false).durable, true);
    assert.equal(confirmed.capture(deferred, savedKeys), true);
    assert.equal(confirmed.state(false).durable, false);
    const wrongPolicy = buildAuthority(immediateBytes, 'cold_read_current');
    wrongPolicy.capture(deferred, savedKeys); wrongPolicy.installRecovery('json');
    assert.equal(wrongPolicy.state(false).durable, false);
    const shadow = buildAuthority(immediateBytes, 'cold_read_current');
    shadow.capture(immediate, savedKeys); shadow.installRecovery('sol');
    assert.equal(shadow.state(false).durable, false);
});
check('migration_does_not_bypass_existing_unresolved_write_gate', () => {
    const authority = buildAuthority(oldBytes, 'none', 'blocked_by_operation');
    authority.capture(immediate, savedKeys); authority.installRecovery('json');
    assert.equal(authority.writeAdmission(), 'blocked_by_operation');
    assert.equal(authority.state(true).durable, false);
});

// Freeze original production functions rather than recreating their old behavior.
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn488-settings-baseline-'));
const negative = {};
try {
    for (const relative of [canonicalPath,savePath]) {
        fs.mkdirSync(path.dirname(path.join(temporary,relative)),{recursive:true});
        fs.writeFileSync(path.join(temporary,relative),cp.execFileSync('git',['show',baseline+':'+relative],
            {cwd:root,maxBuffer:1024*1024}));
    }
    const oldSource = createSource(temporary);
    const oldCanonical = buildCanonical(oldSource);
    check('frozen_encoder_accepts_legacy_but_rejects_new_policy', () => {
        assert.equal(oldCanonical.encode(oldSettings,savedKeys,true),oldBytes);
        negative.oldEncoderRejectsNewPolicy = oldCanonical.encode(immediate,savedKeys,true) === null;
        assert.equal(negative.oldEncoderRejectsNewPolicy,true);
    });
    check('frozen_missing_settings_has_no_policy_reset', () => {
        const f=buildSave(oldSource);f.methods.applySettings(undefined);
        negative.oldMissingSettingsLeavesPriorPolicy=f.r.levelUpPolicy;
        assert.equal(negative.oldMissingSettingsLeavesPriorPolicy,'transition');
    });
} finally {fs.rmSync(temporary,{recursive:true,force:true});}
const evidence={schema:'cfn488.settings-contract.v1',baseline,
    boundary:'Production AS2 source functions in Node; in-memory settings/authority ports. No AVM1, SOL durability, Host or native compilation claim.',
    negativeControl:negative,canonical:{legacy:{bytes:Buffer.byteLength(oldBytes),sha256:sha256(oldBytes)},
        immediate:{bytes:Buffer.byteLength(immediateBytes),sha256:sha256(immediateBytes)},
        transition:{bytes:Buffer.byteLength(deferredBytes),sha256:sha256(deferredBytes)}},
    passed:results.length,failed:0,sources:[...new Map(source.evidence.map(x=>[x.path+'|'+x.marker,x])).values()],results};
const jsonIndex=process.argv.indexOf('--json');
if(jsonIndex!==-1)fs.writeFileSync(path.resolve(process.argv[jsonIndex+1]),JSON.stringify(evidence,null,2)+'\n');
process.stdout.write(JSON.stringify(evidence,null,2)+'\n');
