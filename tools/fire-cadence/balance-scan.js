'use strict';
/**
 * CFN-FIRE-CADENCE R5. Read-only deterministic cadence audit.
 * Node >=24 + Python >=3.10; no npm installation or game write is required.
 * Uses the actual ModRegistry, TagManager and EquipmentCalculator/PropertyOperators
 * method bodies, and imports the production workbook formula. The host adapters
 * below operate on XML plain data only. This is not an AVM1/animation measurement.
 *
 * node tools/fire-cadence/balance-scan.js --repo . --out tmp/fire-cadence-r5
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const zlib = require('node:zlib');
const { once } = require('node:events');

const SOURCE_BASE = 'scripts/类定义/org/flashNight/arki/item/equipment/';
const CADENCE_KEYS = new Set(['interval', 'singleshoot', 'capacity', 'reloadType', 'reloadPenalty']);
const ROOT_VARIANT_KEYS = new Set(['icon', 'displayname', 'description', 'skill', 'lifecycle']);
const FRAME_UNITS = 1000000;
const UNITS_PER_MS = 30000;
const MAX_PERIOD_UNITS = 60000000000;
const cadenceCache = new Map();

function arr(x) { return x == null ? [] : Array.isArray(x) ? x : [x]; }
function csvset(x) { return String(x || '').split(',').map(x => x.trim()).filter(Boolean); }
function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
function hash(x) { return crypto.createHash('sha256').update(x).digest('hex'); }
function numeric(x, fallback = null) { const v = Number(x); return x == null || x === '' || !Number.isFinite(v) ? fallback : v; }
function positive(x) { return typeof x === 'number' && Number.isFinite(x) && x > 0; }
function nestedHas(node, keys) {
  if (!node || typeof node !== 'object') return false;
  return Object.entries(node).some(([key, value]) => keys.has(key) || nestedHas(value, keys));
}
function walk(node, fn) {
  if (!node || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node)) { fn(key, value); walk(value, fn); }
}
function flags(bullet) {
  const text = String(bullet || '');
  const melee = text.includes('近战'), pierce = text.includes('穿刺'), explosive = text.includes('爆炸');
  const transparency = ['近战子弹', '近战联弹', '透明子弹'].includes(text);
  return { melee, pierce, explosive, transparency, vertical: text.includes('纵向'),
    chain: text.includes('联弹'), grenade: text.includes('手雷'),
    normal: !pierce && !explosive && (melee || transparency || text.includes('普通')) };
}

function loadSourceRuntime(repo, input) {
  const { loadStaticClass } = require(path.join(repo, 'tools/cf6-soldier-assets/offline/as2-source.js'));
  const context = vm.createContext({ Math, Number, isNaN, isFinite, trace() {}, length: x => x == null ? 0 : x.length });
  // The inputs are JSON trees, never MovieClips, accessors, functions or cycles.
  vm.runInContext(`ObjectUtil={
    clone:function(x){return x==null?x:JSON.parse(JSON.stringify(x));},
    cloneFast:function(x){return x==null?x:JSON.parse(JSON.stringify(x));},
    isInternalKey:function(x){return x.substr(0,2)=='__';}
  };StringUtils={trim:function(x){return String(x).trim();}};`, context);
  context.BulletTypeUtil = Object.fromEntries(Object.keys(flags('')).map(key => [
    'is' + key[0].toUpperCase() + key.slice(1), bullet => flags(bullet)[key],
  ]));
  // All selected ray converters declare an authored 射线 bullet. No live bullet
  // registry is loaded in this plain-data audit. Other projectile proofs are empty.
  context.BulletTypeUtil.isRay = bullet => String(bullet || '').includes('射线');
  context.EquipmentConfigManager = { getRifleProjectileProof: () => ({}) };
  for (const name of ['PropertyOperators', 'EquipmentCalculator', 'ModRegistry', 'TagManager', 'EquipmentLifecyclePolicy']) {
    loadStaticClass(context, path.join(repo, SOURCE_BASE + name + '.as'), name, ['BaseItem']);
  }
  context.inputText = JSON.stringify(input.mods.map(row => row.mod));
  vm.runInContext('sourceMods=JSON.parse(inputText); ModRegistry.loadModData(sourceMods);', context);
  const registry = context.ModRegistry.getModDict();
  // Materialise only absent property bags which AVM1 permits reading through.
  // Their leaf reads remain undefined; none of the scanned modifiers declares
  // damageConversion. This avoids pretending JS has AVM1 null dereference rules.
  for (const mod of Object.values(registry)) {
    if (!mod.stats) mod.stats = {};
    if (!mod.stats.override) mod.stats.override = {};
    if (!mod.rifleDamageIntent) mod.rifleDamageIntent = {};
  }
  let currentRaw;
  context.ItemUtil = { getRawItemData: () => currentRaw };
  const setRaw = raw => { currentRaw = raw; };
  const calc = (profile, names) => {
    const item = clone(profile);
    const active = context.ModRegistry.activeMods(item.name, names, registry);
    const modifiers = context.EquipmentCalculator.accumulateModifiers(active, item, registry, {}, false, item.data.criticalhit);
    if (item._hitBehaviorInvalid === true) throw new Error('invalid source hitBehavior projection: ' + item.name);
    const data = item.data;
    const originalPellets = data.split;
    const slug = (item.__nativeSlug === true || modifiers.lockOverrider.ammoConversion === 'slug') &&
      item.use === '长枪' && item.weapontype === '霰弹枪' && String(data.bullet).startsWith('横向联弹-') &&
      positive(originalPellets) && originalPellets > 1 && Number.isFinite(data.power);
    if (slug) {
      data.power = Math.round(data.power * originalPellets / 4);
      data.velocity = Math.max(80, Number(data.velocity) || 0);
    }
    // Enhancement level 1. Upgrades do not write interval/capacity/reload fields.
    context.EquipmentCalculator.applyOperatorsInOrder(data, {}, modifiers);
    if (slug) context.EquipmentCalculator.applySlugProjectile(item, item.__nativeSlug === true);
    return item;
  };
  const availability = (raw, profile, names, candidate, current) => {
    setRaw(raw);
    const item = { name: raw.name, value: { level: 1, mods: names }, getData: () => current };
    const state = context.TagManager.createModState(item, current);
    state.base = profile;
    return context.TagManager.checkModAvailability(item, current, candidate, state);
  };
  return { context, registry, calc, availability };
}

function effectiveProfiles(record) {
  const raw = clone(record.item);
  if (raw.data.modslot == null) raw.data.modslot = raw.data.level < 12 ? 3 : raw.data.level < 30 ? 2 : 1;
  const result = [];
  for (const key of Object.keys(raw).filter(key => key === 'data' || key.startsWith('data_')).sort()) {
    const profile = clone(raw);
    if (key !== 'data') {
      for (const [field, value] of Object.entries(raw[key])) {
        if (ROOT_VARIANT_KEYS.has(field)) profile[field] = clone(value);
        else profile.data[field] = clone(value);
      }
    }
    result.push({ raw, profile, profileKey: key, balance: raw.balance?.profiles?.[key] || null,
      source: record.source, active: record.active });
    if (profile.slugForm) result.push({ raw, profile: { ...clone(profile), __nativeSlug: true },
      profileKey: key + ':nativeSlug', balance: raw.balance?.profiles?.[key] || null,
      source: record.source, active: record.active, nativeVariant: true });
  }
  return result;
}

function selectedModifiers(input) {
  const relevant = [], supports = [];
  for (const { mod } of input.mods) {
    if (!csvset(mod.use).some(use => use === '长枪' || use === '手枪')) continue;
    if (nestedHas(mod.stats, CADENCE_KEYS)) relevant.push(mod.name);
    else if (nestedHas(mod, new Set(['grantsUse', 'grantsWeapontype', 'provideTags', 'modslot']))) supports.push(mod.name);
  }
  return { relevant: relevant.sort(), supports: supports.sort(), all: [...new Set([...relevant, ...supports])].sort() };
}

function enumerateLoadouts(profileInfo, runtime, selected) {
  const relevant = new Set(selected.relevant), visited = new Map();
  const queue = [[]];
  for (let i = 0; i < queue.length; i++) {
    const names = queue[i], key = [...names].sort().join('|');
    if (visited.has(key)) continue;
    const current = runtime.calc(profileInfo.profile, names);
    visited.set(key, { names, current });
    if (names.length >= current.data.modslot) continue;
    for (const name of selected.all) {
      if (names.includes(name)) continue;
      const nextKey = [...names, name].sort().join('|');
      if (visited.has(nextKey)) continue;
      if (runtime.availability(profileInfo.raw, profileInfo.profile, names, name, current) === 1) queue.push([...names, name]);
    }
  }
  // Support-only sets are not new cadence configurations. They remain traversed
  // so the output contains a valid installation witness for dependent modifiers.
  return [...visited.values()].filter(row => row.names.length === 0 || row.names.some(name => relevant.has(name)));
}

function lifecycleStatus(profile, lifecycleReviews = {}) {
  const routines = [];
  walk(profile.lifecycle, (key, value) => { if (key.endsWith('Routines')) routines.push(...arr(value).map(String)); });
  const name = profile.name;
  const review = lifecycleReviews[name];
  if (name === 'XM214-CageFrame') return { status: 'runtime_override_order_unknown', routines,
    note: 'Authored 15 ms; lifecycle writes 150 ms, but cached man interval depends on initialization order. Dynamic pellets 6..12 and extra ammo debit. No precise runtime rate/DPS.' };
  if (['近战', '压制近战'].includes(profile.weapontype)) return { status: 'nonstandard_melee_fire_path', routines,
    note: 'Melee long gun uses its own action/timeline. Standard ShootCore envelope is hypothetical.' };
  if (routines.length && review?.status !== 'source_reviewed_no_cadence_override') return {
    status: review ? 'special_lifecycle_budget_unresolved' : 'lifecycle_native_verification_required', routines,
    note: review?.note || 'Unclassified lifecycle routines: ' + routines.join(',') };
  return { status: 'standard_cadence_model', routines, note: review?.note || '' };
}

// Rational oracle for decimal milliseconds. Candidate implementation precision
// is separately tested in timer tests; this oracle uses the declared decimal input.
function rational(value) {
  let s = String(value), exp = 0;
  if (s.includes('e')) { const parts = s.split('e'); s = parts[0]; exp = Number(parts[1]); }
  const parts = s.split('.'), digits = (parts[1] || '').length;
  let n = BigInt(parts.join('')), d = 10n ** BigInt(digits);
  if (exp >= 0) n *= 10n ** BigInt(exp); else d *= 10n ** BigInt(-exp);
  return [n, d];
}
function ceilRatio(n, d) { return (n + d - 1n) / d; }
function cadence(interval, continuous, commits = 2) {
  if (!positive(interval)) return null;
  const cacheKey = interval + '/' + continuous + '/' + commits;
  if (cadenceCache.has(cacheKey)) return cadenceCache.get(cacheKey);
  const [n, d] = rational(interval), frameN = n * 30n, frameD = d * 1000n;
  // Frozen EnhancedCooldownWheel uses ms / (1000/30), not ms*30/1000.
  // Keep IEEE-754 operation order: a decimal boundary oracle is a different model.
  const oldRatio = interval / (1000 / 30), oldTrunc = oldRatio >> 0;
  const oldFrames = Math.max(1, (oldTrunc + Number(oldRatio > oldTrunc)) || 1);
  const scaled = interval * UNITS_PER_MS;
  if (!Number.isFinite(scaled) || scaled > MAX_PERIOD_UNITS) return null;
  const units = Math.ceil(scaled), representedInterval = units / UNITS_PER_MS;
  const sequence = [], decimalSequence = [], firstCount = 16;
  let prior = 0, priorDecimal = 0;
  for (let k = 1; k <= firstCount; k++) {
    const deadline = continuous ? Math.max(k, Number(ceilRatio(BigInt(k) * BigInt(units), BigInt(FRAME_UNITS)))) : k * oldFrames;
    const decimalDeadline = continuous ? Math.max(k, Number(ceilRatio(BigInt(k) * frameN, frameD))) : k * oldFrames;
    sequence.push(deadline - prior); prior = deadline;
    decimalSequence.push(decimalDeadline - priorDecimal); priorDecimal = decimalDeadline;
  }
  const gaps = Math.max(0, commits - 1);
  const newSpan = continuous ? Math.max(gaps, Number(ceilRatio(BigInt(gaps) * BigInt(units), BigInt(FRAME_UNITS)))) : gaps * oldFrames;
  const finiteWindows = {};
  for (const seconds of [1, 5, 30]) {
    const endFrame = seconds * 30 - 1;
    const oldCount = 1 + Math.floor(endFrame / oldFrames);
    const newCount = continuous ? 1 + Math.min(endFrame, Math.floor(endFrame * FRAME_UNITS / units)) : oldCount;
    finiteWindows[seconds] = { old: oldCount, new: newCount };
  }
  const result = { oldFrames, sequence, decimalSequence, oldRate: 30 / oldFrames,
    newRate: continuous ? Math.min(30, 30000000 / units) : 30 / oldFrames,
    decimalIdealRate: continuous ? Math.min(30, 1000 / interval) : 30 / oldFrames,
    units, representedInterval, representationDeltaMs: representedInterval - interval,
    quantizationErrorMs: (units - scaled) / UNITS_PER_MS,
    binary64ProductErrorBoundMs: Math.pow(2, Math.floor(Math.log2(scaled)) - 53) / UNITS_PER_MS,
    legacyDelayInRange: oldFrames <= 127, finiteWindows,
    oldSpanFrames: gaps * oldFrames, newSpanFrames: newSpan,
    firstFrameDebt: 0, saturated: interval * 30 < 1000 };
  cadenceCache.set(cacheKey, result);
  return result;
}

function modes(data) {
  if (!data.singleshoot) return [{ mode: 'continuous_auto', multiplier: 1, continuous: true, level: 0 }];
  const list = [
    { mode: 'independent_semi_tap', multiplier: 1, continuous: false, level: 0 },
    { mode: 'npc_continuous_auto', multiplier: 1, continuous: true, level: 0 },
  ];
  for (let level = 1; level <= 10; level++) {
    list.push({ mode: 'gunslinger_tap', multiplier: 1 - (level - 1) * 0.15 / 9, continuous: false, level });
    list.push({ mode: 'gunslinger_hold', multiplier: 1.5 - (level - 1) * 0.25 / 9, continuous: true, level });
  }
  return list;
}

function quantizationEffect(oldGain, newGain) {
  if (Math.abs(oldGain) < 1e-12 && Math.abs(newGain) > 1e-12) return 'old_dead_zone_removed';
  if (Math.abs(oldGain) > Math.abs(newGain) + 1e-10) return 'old_effect_overstated';
  if (Math.abs(oldGain) + 1e-10 < Math.abs(newGain)) return 'old_effect_understated';
  return 'none';
}

function formulaInput(profile, balance, interval) {
  if (!balance) return null;
  const d = profile.data;
  const result = { level: d.level, bulletPower: d.power, shootInterval: interval, magSize: d.capacity,
    magPrice: balance.magPrice, weight: d.weight, dualWieldFactor: balance.dualWield,
    pierceFactor: balance.pierce, damageTypeFactor: balance.damageType,
    shotgunValue: balance.shotgun, impact: d.impact, extraWeightLayers: balance.weightLayers,
    categoryFactor: balance.category };
  return Object.values(result).every(Number.isFinite) && positive(result.magSize) ? result : null;
}

function buildRow(info, loadout, mode, formula, sourceMods, lifecycleReviews = {}) {
  const current = loadout.current, data = current.data;
  const interval = numeric(data.interval), effective = interval == null ? null : interval * mode.multiplier;
  const split = numeric(data.split, 1), cap = numeric(data.capacity), vertical = flags(data.bullet).vertical;
  // WeaponAmmoRuntime.consume increments shot once per successful commit.
  // ShootInitCore.ammoCost is a HUD multiplier; it is not inventory consumption.
  // XM214 and XL2 perform extra lifecycle debits and are excluded below.
  const inventoryUnits = 1, displayAmmoMultiplier = vertical ? split : 1;
  const fullMagCommits = positive(cap) ? Math.ceil(cap) : null;
  const plan = cadence(effective, mode.continuous, fullMagCommits || 2);
  const life = lifecycleStatus(current, lifecycleReviews);
  const exactCadence = life.status === 'standard_cadence_model';
  const exactOldCadence = exactCadence && plan?.legacyDelayInRange;
  const bookInput = formulaInput(current, info.balance, effective);
  const book = bookInput ? formula(bookInput) : null;
  const bookReload = bookInput ? 900 * bookInput.dualWieldFactor : null;
  const oldDenom = plan && bookReload != null && fullMagCommits ? plan.oldSpanFrames * 1000 / 30 + bookReload : null;
  const newDenom = plan && bookReload != null && fullMagCommits ? plan.newSpanFrames * 1000 / 30 + bookReload : null;
  // Workbook damage is meaningful only for unchanged ordinary ammo profiles.
  // Keep the official formula number visible separately for unresolved records.
  const mechanicalChanged = ['bullet', 'split', 'damagetype', 'magictype', 'ammoConversion'].some(key => data[key] !== info.profile.data[key]);
  const damageModelAccepted = exactCadence && info.balance?.status === 'confirmed' && !mechanicalChanged;
  const baseInterval = numeric(info.profile.data.interval);
  const baseModeInterval = baseInterval == null ? null : baseInterval * mode.multiplier;
  const basePlan = cadence(baseModeInterval, mode.continuous);
  const oldPluginGain = basePlan && plan ? plan.oldRate / basePlan.oldRate - 1 : null;
  const newPluginGain = basePlan && plan ? plan.newRate / basePlan.newRate - 1 : null;
  let pluginQuantization = 'none';
  if (basePlan && plan && loadout.names.length && effective !== baseModeInterval) {
    pluginQuantization = quantizationEffect(oldPluginGain, newPluginGain);
  }
  const skillBase = mode.level ? cadence(interval * (mode.continuous ? 1.5 : 1), mode.continuous) : null;
  const priorSkill = mode.level > 1 ? cadence(interval * (mode.continuous ? 1.5 - (mode.level - 2) * 0.25 / 9 : 1 - (mode.level - 2) * 0.15 / 9), mode.continuous) : null;
  const skillStepQuantization = priorSkill && plan ? quantizationEffect(plan.oldRate / priorSkill.oldRate - 1, plan.newRate / priorSkill.newRate - 1) : 'none';
  const finiteGain = oldDenom && newDenom ? oldDenom / newDenom - 1 : null;
  const benefits = [];
  if (plan && plan.newRate / plan.oldRate >= 1.5 - 1e-10) benefits.push('recovery_ge_50pct');
  else if (plan && plan.newRate / plan.oldRate >= 1.3 - 1e-10) benefits.push('recovery_ge_30pct');
  else if (plan && plan.newRate / plan.oldRate >= 1.2 - 1e-10) benefits.push('recovery_ge_20pct');
  else if (plan && plan.newRate / plan.oldRate >= 1.1 - 1e-10) benefits.push('recovery_ge_10pct');
  if (pluginQuantization !== 'none') benefits.push(pluginQuantization);
  if (skillStepQuantization !== 'none') benefits.push('gunslinger_step_' + skillStepQuantization);
  if (plan?.saturated) benefits.push('submission_fps_saturation');
  if (vertical) benefits.push('vertical_projectile_display_units');
  if (plan && !plan.legacyDelayInRange) benefits.push('legacy_timer_out_of_range');
  if (!exactCadence) benefits.push(life.status);
  if (info.balance?.status !== 'confirmed') benefits.push('balance_unresolved');
  if (data.hitBehavior || data.processShot || current.name === '钛合金P90') benefits.push('per_shot_mechanism_review');
  const identity = current.name + '/' + info.profileKey + '/' + [...loadout.names].sort().join('+') + '/' + mode.mode + '/' + mode.level;
  return {
    identity, weapon: current.name, displayName: current.displayname || current.name, profile: info.profileKey,
    source: info.source, active: info.active, use: current.use, weaponType: current.weapontype,
    mode: mode.mode, gunslingerLevel: mode.level, mods: loadout.names.join('|'),
    modeChangedByMods: Boolean(data.singleshoot) !== Boolean(info.profile.data.singleshoot),
    installationWitness: loadout.names.join(' -> '), eligibilityEvidence: 'source-backed plain-data TagManager; native pending',
    theoreticalIntervalMs: effective, authoredIntervalMs: baseInterval, equipmentIntervalMs: interval,
    oldScheduleFrames: plan?.oldFrames ?? null, newScheduleSequence: plan?.sequence.join(',') ?? null,
    decimalOracleSequence: plan?.decimalSequence.join(',') ?? null,
    representedPeriodUnits: plan?.units ?? null, representedIntervalMs: plan?.representedInterval ?? null,
    representationDeltaMs: plan?.representationDeltaMs ?? null,
    unitCeilingErrorMs: plan?.quantizationErrorMs ?? null,
    binary64ProductErrorBoundMs: plan?.binary64ProductErrorBoundMs ?? null,
    legacyDelayInRange: plan?.legacyDelayInRange ?? null,
    oldDerivedSubmissionRate: exactOldCadence ? plan?.oldRate ?? null : null,
    newDerivedSubmissionRate: exactCadence ? plan?.newRate ?? null : null,
    standardEnvelopeOldRate: plan?.oldRate ?? null, standardEnvelopeNewRate: plan?.newRate ?? null,
    sustainedFireChangePct: exactOldCadence && plan ? 100 * (plan.newRate / plan.oldRate - 1) : null,
    standardEnvelopeChangePct: plan ? 100 * (plan.newRate / plan.oldRate - 1) : null,
    projectileAsset: data.bullet, projectileCountPerCommit: exactCadence ? split : null,
    authoredProjectileCount: split, inventoryAmmoUnitsPerCommit: exactCadence ? inventoryUnits : null,
    displayAmmoMultiplier,
    oldDerivedProjectileRate: exactOldCadence && plan ? plan.oldRate * split : null,
    newDerivedProjectileRate: exactCadence && plan ? plan.newRate * split : null,
    magazineCapacity: cap, fullMagazineCommits: exactCadence ? fullMagCommits : null,
    oldFirstMagazineSpanFrames: exactOldCadence ? plan?.oldSpanFrames ?? null : null,
    newFirstMagazineSpanFrames: exactCadence ? plan?.newSpanFrames ?? null : null,
    oldCommitsInFirst1s: exactOldCadence ? plan?.finiteWindows[1].old ?? null : null,
    newCommitsInFirst1s: exactCadence ? plan?.finiteWindows[1].new ?? null : null,
    oldCommitsInFirst5s: exactOldCadence ? plan?.finiteWindows[5].old ?? null : null,
    newCommitsInFirst5s: exactCadence ? plan?.finiteWindows[5].new ?? null : null,
    oldCommitsInFirst30s: exactOldCadence ? plan?.finiteWindows[30].old ?? null : null,
    newCommitsInFirst30s: exactCadence ? plan?.finiteWindows[30].new ?? null : null,
    workbookAverageDps: book?.averageDPS ?? null, workbookCycleDamage: book?.cycleDamage ?? null,
    workbookReloadMs: bookReload,
    oldDpsWithWorkbookReload: damageModelAccepted && exactOldCadence && oldDenom ? book.cycleDamage * 1000 / oldDenom : null,
    newDpsWithWorkbookReload: damageModelAccepted && newDenom ? book.cycleDamage * 1000 / newDenom : null,
    finiteMagazineCadenceGainPct: exactOldCadence && finiteGain != null ? finiteGain * 100 : null,
    reloadType: data.reloadType || 'magazine', reloadPenalty: numeric(data.reloadPenalty, 0),
    reloadModel: '900*dualWield workbook anchor; actual animation, tube loop, gunslinger reload and interruption not measured',
    damageModel: damageModelAccepted ? 'confirmed unchanged-ammo workbook damage + exact first-magazine cadence' : 'not certified; workbook value retained as authored formula reference only',
    oldPluginCadenceEffectPct: oldPluginGain == null ? null : oldPluginGain * 100,
    newPluginCadenceEffectPct: newPluginGain == null ? null : newPluginGain * 100,
    pluginCadenceComparison: 'cadence-only relative to same-mode unmodified profile; mode conversion and damage utility are separate',
    oldSkillCadenceGainFromL1Pct: plan && skillBase ? 100 * (plan.oldRate / skillBase.oldRate - 1) : null,
    newSkillCadenceGainFromL1Pct: plan && skillBase ? 100 * (plan.newRate / skillBase.newRate - 1) : null,
    skillStepQuantization,
    pluginQuantization, compatibility: !exactCadence ? life.status : mode.continuous ? 'candidate_fractional_path_native_pending' : 'minimum_interval_preserved',
    balanceStatus: info.balance?.status || 'missing', balanceAuditRef: info.balance?.auditRef || null,
    lifecycleRoutines: life.routines.join('|'), lifecycleNote: life.note,
    anomalyClasses: benefits.join('|'),
    evidence: [info.source, ...loadout.names.map(name => sourceMods.get(name)), SOURCE_BASE + 'EquipmentCalculator.as',
      'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/ShootCore.as'].filter(Boolean).join('|'),
  };
}

function csvLine(values) {
  return values.map(value => {
    const text = value == null ? '' : String(value);
    return /[",\n\r]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }).join(',') + '\n';
}

function verifyLifecycleReview(repo, input, registry) {
  const baseline = registry.reviewedBaseline;
  if (!/^[0-9a-f]{40}$/.test(baseline || '')) throw new Error('Lifecycle review requires a full frozen baseline SHA');
  try {
    cp.execFileSync('git', ['rev-parse', '--verify', baseline + '^{commit}'], { cwd: repo, stdio: 'pipe' });
  } catch (_) {
    throw new Error('Lifecycle review frozen baseline object unavailable: ' + baseline);
  }
  const bindings = new Set(), registrations = {}, items = new Map(input.items.map(row => [row.item.name, row]));
  const escaped = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [name, review] of Object.entries(registry.reviews)) {
    const item = items.get(name);
    if (!item) throw new Error('Lifecycle reviewed item is absent from active XML: ' + name);
    if (!Array.isArray(review.sourceFiles) || !review.sourceFiles.length) throw new Error('Lifecycle review has no source files: ' + name);
    bindings.add(item.source); // Exact XML binds registered callbacks, parameters and authored variants.
    for (const rel of review.sourceFiles) bindings.add(rel);
    const routines = new Set();
    walk(item.item, (key, value) => { if (key.endsWith('Routines')) for (const fn of arr(value)) routines.add(String(fn)); });
    if (!routines.size) throw new Error('Lifecycle reviewed item has no registered routines: ' + name);
    for (const fn of routines) {
      if (registrations[fn]) continue;
      const pattern = '_root\\.装备生命周期函数(?:\\.' + escaped(fn) + '|\\[\\s*["\']' + escaped(fn) +
        '["\']\\s*\\])\\s*=\\s*(function\\b|org\\.[\\w.]+)';
      const matches = [];
      for (const source of input.lifecycleSources) {
        // Retain string literals (bracket registration), strip comments only.
        const text = source.text.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
          (whole, literal) => literal || '');
        for (const match of text.matchAll(new RegExp(pattern, 'g'))) matches.push({ source: source.source, target: match[1] });
      }
      if (matches.length !== 1) throw new Error('Lifecycle callback registration must resolve uniquely: ' + name + '/' + fn);
      const registration = matches[0];
      registrations[fn] = registration;
      bindings.add(registration.source);
      // M249 registers existing static class methods instead of inline functions.
      if (registration.target.startsWith('org.')) {
        const parts = registration.target.split('.'); parts.pop();
        const targetSource = 'scripts/类定义/' + parts.join('/') + '.as';
        bindings.add(targetSource); registration.targetSource = targetSource;
      }
    }
  }
  const verifiedSourceSha256 = {}, checkoutLineEndings = {};
  for (const rel of [...bindings].sort()) {
    if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) throw new Error('Invalid lifecycle review source path: ' + rel);
    let frozen, current;
    try {
      frozen = cp.execFileSync('git', ['show', baseline + ':' + rel], { cwd: repo, stdio: 'pipe', maxBuffer: 4 * 1024 * 1024 });
    } catch (_) { throw new Error('Lifecycle review frozen source unavailable: ' + baseline + ':' + rel); }
    try { current = fs.readFileSync(path.join(repo, rel)); }
    catch (_) { throw new Error('Lifecycle review current source unavailable: ' + rel); }
    const currentSha256 = hash(current);
    if (!current.equals(frozen)) {
      // An ordinary Windows checkout can expand LF into CRLF in reviewed AS2.
      // Require both identical bytes after EOL folding and Git's exact checkout result.
      const foldEol = bytes => bytes.toString('latin1').replace(/\r\n/g, '\n');
      const matchesEol = foldEol(current) === foldEol(frozen);
      if (!matchesEol || !current.equals(cp.execFileSync('git', ['cat-file', '--filters', baseline + ':' + rel],
        { cwd: repo, stdio: 'pipe', maxBuffer: 4 * 1024 * 1024 }))) {
        throw new Error('Lifecycle review binding changed since frozen baseline: ' + rel);
      }
      checkoutLineEndings[rel] = { frozenSha256: hash(frozen), checkoutSha256: currentSha256 };
    }
    verifiedSourceSha256[rel] = currentSha256;
  }
  return { reviewedBaseline: baseline, currentHead: input.head,
    policy: 'Exact frozen Git blob or Git checkout bytes with EOL conversion only. Both raw hashes are recorded when they differ.',
    verifiedSourceSha256, checkoutLineEndings, registrations };
}

async function scan(repo, out) {
  fs.mkdirSync(out, { recursive: true });
  const input = JSON.parse(cp.execFileSync(process.env.PYTHON || 'python3', [path.join(__dirname, 'balance-extract.py'), '--repo', repo],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const runtime = loadSourceRuntime(repo, input), selected = selectedModifiers(input);
  const lifecycleReviewPath = path.join(repo, 'tools/fire-cadence/inventory-lifecycle-review.json');
  const lifecycleRegistry = JSON.parse(fs.readFileSync(lifecycleReviewPath, 'utf8'));
  const lifecycleReviewBinding = verifyLifecycleReview(repo, input, lifecycleRegistry);
  Object.assign(input.sourceSha256, lifecycleReviewBinding.verifiedSourceSha256);
  const { computeWeaponRow } = await import(pathToFileURL(path.join(repo, 'tools/cf7-balance-tool/packages/core/src/formulas/weapons.ts')).href);
  const sourceMods = new Map(input.mods.map(row => [row.mod.name, row.source]));
  const profiles = input.items.flatMap(effectiveProfiles);
  const jsonOutput = fs.createWriteStream(path.join(out, 'weapon-cadence-full.jsonl.gz'));
  const gzip = zlib.createGzip({ level: 6 }); gzip.pipe(jsonOutput);
  const csvOutput = fs.createWriteStream(path.join(out, 'weapon-cadence-full.csv.gz'));
  const csvGzip = zlib.createGzip({ level: 6 }); csvGzip.pipe(csvOutput);
  const baseRows = [], anomalies = [], pluginSummary = {}, skillSummary = {}, modeCounts = {}, compatibilityCounts = {};
  let count = 0, loadoutCount = 0, columns;
  const cumulative = { 10: 0, 20: 0, 30: 0, 50: 0 }, complete = { 10: 0, 20: 0, 30: 0, 50: 0 };
  let maxInterval = null;
  for (const info of profiles) {
    const loadouts = enumerateLoadouts(info, runtime, selected);
    loadoutCount += loadouts.length;
    for (const loadout of loadouts) {
      for (const mode of modes(loadout.current.data)) {
        const row = buildRow(info, loadout, mode, computeWeaponRow, sourceMods, lifecycleRegistry.reviews);
        if (!columns) { columns = Object.keys(row); csvGzip.write(csvLine(columns)); }
        if (!gzip.write(JSON.stringify(row) + '\n')) await once(gzip, 'drain');
        if (!csvGzip.write(csvLine(columns.map(key => row[key])))) await once(csvGzip, 'drain');
        count++;
        modeCounts[row.mode] = (modeCounts[row.mode] || 0) + 1;
        compatibilityCounts[row.compatibility] = (compatibilityCounts[row.compatibility] || 0) + 1;
        if (mode.level > 1) {
          const key = row.mode + '/' + row.skillStepQuantization;
          skillSummary[key] = (skillSummary[key] || 0) + 1;
        }
        for (const t of Object.keys(cumulative)) {
          if (row.standardEnvelopeChangePct != null && row.standardEnvelopeChangePct + 1e-8 >= t) cumulative[t]++;
          if (row.sustainedFireChangePct != null && row.sustainedFireChangePct + 1e-8 >= t) complete[t]++;
        }
        if (!maxInterval || row.theoreticalIntervalMs > maxInterval.theoreticalIntervalMs) maxInterval = row;
        if (!loadout.names.length && mode.level === 0) baseRows.push(row);
        if ((!loadout.names.length || loadout.names.length === 1) && (mode.level === 0 || mode.level === 10) &&
            (row.standardEnvelopeChangePct >= 20 || row.newDerivedSubmissionRate == null || !row.legacyDelayInRange || row.pluginQuantization !== 'none')) anomalies.push(row);
        if (loadout.names.length === 1 && mode.level === 0) {
          const key = loadout.names[0];
          const ps = pluginSummary[key] ||= { admittedModeRows: 0, oldDeadZones: 0, oldOverstated: 0, oldUnderstated: 0 };
          ps.admittedModeRows++;
          if (row.pluginQuantization === 'old_dead_zone_removed') ps.oldDeadZones++;
          if (row.pluginQuantization === 'old_effect_overstated') ps.oldOverstated++;
          if (row.pluginQuantization === 'old_effect_understated') ps.oldUnderstated++;
        }
      }
    }
  }
  gzip.end(); csvGzip.end();
  await Promise.all([once(jsonOutput, 'finish'), once(csvOutput, 'finish')]);
  const baseCols = Object.keys(baseRows[0] || {});
  fs.writeFileSync(path.join(out, 'weapon-cadence-base.csv'), csvLine(baseCols) + baseRows.map(row => csvLine(baseCols.map(key => row[key]))).join(''));
  fs.writeFileSync(path.join(out, 'anomalies.json'), JSON.stringify(anomalies, null, 2) + '\n');
  const subweapons = input.subweapons.map((entry, index) => {
    const plan = cadence(numeric(entry.data.cd), true);
    return { identity: entry.source + '/' + entry.owner + '/subweapon-' + index, ...entry,
      oldContinuousFrames: plan?.oldFrames ?? null, newContinuousSequence: plan?.sequence ?? null,
      oldConditionalContinuousRate: plan?.legacyDelayInRange ? plan.oldRate : null,
      newConditionalContinuousRate: plan?.newRate ?? null,
      conditionalContinuousChangePct: plan?.legacyDelayInRange ? 100 * (plan.newRate / plan.oldRate - 1) : null,
      candidateIndependentMinimumFrames: plan?.oldFrames ?? null,
      oldIndependentTiming: 'getTimer nextFireTime at input gate; no stable logic-frame DPS inferred',
      condition: 'Standard LongGunSubWeaponCore buildShootContext interval=cd, no semi/gunslinger; continuous chain only, sufficient resource, valid muzzle/action/equipment, uninterrupted logic ticks.',
      evidence: 'SOURCE_DERIVED_CONDITIONAL_ONLY_NATIVE_PENDING', actualDps: null };
  });
  fs.writeFileSync(path.join(out, 'subweapon-inventory.json'), JSON.stringify(subweapons, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'inactive-firearms.json'), JSON.stringify(input.inactiveItems, null, 2) + '\n');
  const rankGroups = new Map();
  for (const row of baseRows) {
    if (row.mode !== 'continuous_auto' || row.oldDpsWithWorkbookReload == null) continue;
    const key = row.use + '/' + row.weaponType + '/level-band-' + Math.floor(numeric(profiles.find(p => p.profile.name === row.weapon && p.profileKey === row.profile)?.profile.data.level, 0) / 10);
    if (!rankGroups.has(key)) rankGroups.set(key, []);
    rankGroups.get(key).push(row);
  }
  const ranking = [];
  for (const [group, rows] of rankGroups) {
    // Avoid host locale/ICU influencing equal-score ordering and artifact hashes.
    const identityOrder = (a, b) => a.identity === b.identity ? 0 : a.identity < b.identity ? -1 : 1;
    const before = [...rows].sort((a, b) => b.oldDpsWithWorkbookReload - a.oldDpsWithWorkbookReload || identityOrder(a, b));
    const after = [...rows].sort((a, b) => b.newDpsWithWorkbookReload - a.newDpsWithWorkbookReload || identityOrder(a, b));
    for (const row of rows) {
      const oldRank = before.indexOf(row) + 1, newRank = after.indexOf(row) + 1;
      if (oldRank !== newRank) ranking.push({ group, weapon: row.weapon, profile: row.profile, oldRank, newRank,
        oldDps: row.oldDpsWithWorkbookReload, newDps: row.newDpsWithWorkbookReload,
        note: 'same use/type/ten-level band only; acquisition, attachments, enemy defenses and utility are not ranked' });
    }
  }
  fs.writeFileSync(path.join(out, 'relative-rank-changes.json'), JSON.stringify(ranking, null, 2) + '\n');
  const sourceSha256 = input.sourceSha256;
  for (const name of ['balance-scan.js', 'balance-extract.py', 'balance-test.js', 'inventory-lifecycle-review.json', 'inventory-lifecycle.py']) {
    sourceSha256['tools/fire-cadence/' + name] = hash(fs.readFileSync(path.join(repo, 'tools/fire-cadence', name)));
  }
  sourceSha256['tools/cf6-soldier-assets/offline/as2-source.js'] = hash(fs.readFileSync(path.join(repo, 'tools/cf6-soldier-assets/offline/as2-source.js')));
  const outputSha256 = {};
  for (const name of fs.readdirSync(out).filter(name => name !== 'summary.json').sort()) {
    const full = path.join(out, name); if (fs.statSync(full).isFile()) outputSha256[name] = hash(fs.readFileSync(full));
  }
  const summary = { schemaVersion: 2, head: input.head, evidence: 'SOURCE_BACKED_PLAIN_DATA_AND_INTEGER_ORACLE_ONLY',
    avm1Executed: false, activeFirearmItems: input.items.length, inactiveFirearmItems: input.inactiveItems.length,
    effectiveProfiles: profiles.length, authoredDataProfiles: profiles.filter(p => !p.nativeVariant).length,
    relevantModifiers: selected.relevant, structuralSupportModifiers: selected.supports, legalProjectedLoadouts: loadoutCount,
    rows: count, modeCounts, compatibilityCounts, cumulativeEnvelopeRecoveryCounts: cumulative,
    cumulativeClassifiedRecoveryCounts: complete, pluginSummary, skillSummary, maxInterval, baseRows: baseRows.length,
    rankChanges: ranking.length, subweapons: input.subweapons.length,
    lifecycleReviewCount: Object.keys(lifecycleRegistry.reviews).length,
    lifecycleReviewBinding,
    fixedPoint: { frameUnits: FRAME_UNITS, unitsPerMs: UNITS_PER_MS, maxPeriodUnits: MAX_PERIOD_UNITS,
      operation: 'ceil(binary64(intervalMs * 30000)); represented-domain cumulative ceiling',
      decimalOracle: 'exact rational of String(effectiveIntervalMs); separate from binary64 multiply and fixed-point representation' },
    coverage: [
      'Every active firearm data/data_* profile, plus native slugForm variant.',
      'Every modifier writing interval/singleshoot/capacity/reloadType/reloadPenalty; all legal combinations of up to three selected cadence/support modifiers, with a source-checked installation witness.',
      'Every gunslinger level 1..10, independent taps kept on ceil minimum intervals; NPC automatic mode separate.',
      'Non-cadence attachments, arbitrary loadouts, equipment enhancement damage, character buffs and tactical reload recycling are not exhaustively modelled.',
      'Every row has the standard envelope; unknown lifecycle/melee rows leave actual rate/projectile/DPS columns null.',
      '900*dualWield is the official workbook reload anchor, not a measured timeline. Tube, quick reload and interruption actual DPS remain a native gate.',
      'Ordinary horizontal/vertical groups consume one inventory unit per commit. Vertical split multiplies displayed ammunition only. XM214/XL2 extra debit remains special/unknown.',
      'Finite 1/5/30-second windows include immediate first shot and exclude the endpoint, assume infinite ammunition and uninterrupted admission. Magazine spans start from zero phase.',
      'Legacy delays above 127 frames violate the old timer contract: ceiling envelope is reported but old-derived rate/DPS and change are null.',
      'Data and equipment/formula sources are read from this HEAD worktree; sourceSha256 binds candidate edits separately from frozen HEAD identity.',
    ],
    sourceSha256, outputSha256 };
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  return summary;
}

module.exports = { scan, loadSourceRuntime, effectiveProfiles, selectedModifiers, enumerateLoadouts, cadence, modes,
  buildRow, lifecycleStatus, formulaInput, flags, verifyLifecycleReview };
if (require.main === module) {
  const args = process.argv.slice(2);
  const value = key => { const i = args.indexOf(key); return i < 0 ? null : args[i + 1]; };
  const repo = path.resolve(value('--repo') || path.join(__dirname, '../..'));
  const out = path.resolve(value('--out') || path.join(repo, 'tmp/fire-cadence-r5'));
  scan(repo, out).then(summary => console.log(JSON.stringify({ head: summary.head, items: summary.activeFirearmItems,
    profiles: summary.effectiveProfiles, loadouts: summary.legalProjectedLoadouts, rows: summary.rows,
    output: out, avm1Executed: false }, null, 2))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
