'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const contractPath = path.join(root, 'launcher/contracts/save-snapshot.v3.json');
const contract = JSON.parse(fs.readFileSync(contractPath, 'utf8'));

function fail(message) {
  throw new Error('Invalid save-snapshot.v3 contract: ' + message);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isUniqueStringList(value, label) {
  if (!Array.isArray(value) || value.length === 0) fail(label + ' must be a non-empty array');
  if (value.some((v) => !isNonEmptyString(v))) fail(label + ' contains invalid string');
  if (new Set(value).size !== value.length) fail(label + ' contains duplicates');
}

// Validate core contract invariants so broken JSON never generates broken artifacts.
if (contract.schema !== 'cf7.save-snapshot.v3') fail('schema mismatch');
if (contract.version !== '3.0') fail('version must be "3.0"');
if (!Number.isSafeInteger(contract.maxSafeInteger) || contract.maxSafeInteger !== 9007199254740991) {
  fail('maxSafeInteger must be 9007199254740991');
}
for (const key of ['a0', 'a1', 'a4', 'a5', 'a7', 'petsInfo']) {
  const n = contract.arrayMinLengths && contract.arrayMinLengths[key];
  if (!Number.isInteger(n) || n < 0) fail('arrayMinLengths.' + key + ' must be a non-negative integer');
}
if (!Number.isInteger(contract.drugLoadoutMaxVersion) || contract.drugLoadoutMaxVersion < 1) {
  fail('drugLoadoutMaxVersion must be a positive integer');
}
isUniqueStringList(contract.bookSections, 'bookSections');
isUniqueStringList(contract.bookIds, 'bookIds');
isUniqueStringList(contract.bookshelfBookIds, 'bookshelfBookIds');
if (!isNonEmptyString(contract.wastelandBookId) || !contract.bookIds.includes(contract.wastelandBookId)) {
  fail('wastelandBookId must be listed in bookIds');
}
if (contract.bookshelfBookIds.some((id) => !contract.bookIds.includes(id))) {
  fail('bookshelfBookIds must be a subset of bookIds');
}
isUniqueStringList(contract.cf6RouteIds, 'cf6RouteIds');
isUniqueStringList(contract.bookRunOutcomes, 'bookRunOutcomes');
isUniqueStringList(contract.inventoryContainers, 'inventoryContainers');
isUniqueStringList(contract.equipmentSlots, 'equipmentSlots');

const requiredGrowthKeys = ['money', 'level', 'exp', 'skillPoints', 'worth', 'kpoints', 'mainProgress', 'petAdoptLimit'];
for (const key of requiredGrowthKeys) {
  const bound = contract.growthBounds && contract.growthBounds[key];
  if (!bound || !isNonEmptyString(bound.path) || !Number.isInteger(bound.min) || bound.min < 0 || typeof bound.safeInteger !== 'boolean') {
    fail('growthBounds.' + key + ' is malformed');
  }
}

if (!Array.isArray(contract.namedMaps) || contract.namedMaps.length === 0) fail('namedMaps must be non-empty');
const namedMapPaths = contract.namedMaps.map((entry) => entry.path);
isUniqueStringList(namedMapPaths, 'namedMaps.path');
for (const required of ['ext.bookRun.actor.skills', 'ext.wastelandRecruit.active.actor.skills']) {
  if (!namedMapPaths.includes(required)) fail('namedMaps missing required path: ' + required);
}

if (!Array.isArray(contract.knownEmptyArrays) || contract.knownEmptyArrays.length === 0) {
  fail('knownEmptyArrays must be non-empty');
}
const knownEmptyArrayPaths = contract.knownEmptyArrays.map((entry) => entry.path);
isUniqueStringList(knownEmptyArrayPaths, 'knownEmptyArrays.path');

const validLayers = new Set(['L0', 'L1', 'L2', 'L3']);
const validKinds = new Set([
  'item', 'mod', 'enemy', 'skill', 'hairstyle', 'stage',
  'taskChain', 'questId', 'free_text', 'equipmentSlot', 'unknown',
]);
const validFallbacks = new Set(['drop', 'preserve', 'manual']);
const validDropModes = new Set(['splice', 'clear', 'key']);

function validateLayerRule(rule, label) {
  if (!rule || !validLayers.has(rule.layer) || !validKinds.has(rule.kind)
    || !validFallbacks.has(rule.fallbackWhenDictMiss) || !validDropModes.has(rule.dropMode)) {
    fail(label + ' has invalid layer/kind/fallback/dropMode');
  }
}

if (!contract.fieldLayering || !Array.isArray(contract.fieldLayering.rules) || contract.fieldLayering.rules.length === 0) {
  fail('fieldLayering.rules must be non-empty');
}
validateLayerRule(contract.fieldLayering.default, 'fieldLayering.default');

const seenRuleIds = new Set();
let hasExtL0Rule = false;
for (const rule of contract.fieldLayering.rules) {
  if (!isNonEmptyString(rule.id) || seenRuleIds.has(rule.id)) fail('duplicate or empty rule id: ' + rule.id);
  seenRuleIds.add(rule.id);
  validateLayerRule(rule, 'fieldLayering.rules[' + rule.id + ']');
  const m = rule.match;
  if (!m || (m.mode !== 'exact' && m.mode !== 'prefix') || !Array.isArray(m.segments) || m.segments.length === 0) {
    fail('fieldLayering.rules[' + rule.id + '].match is invalid');
  }
  if (m.mode === 'prefix' && m.minLength !== undefined && (!Number.isInteger(m.minLength) || m.minLength < m.segments.length)) {
    fail('fieldLayering.rules[' + rule.id + '].match.minLength is invalid');
  }
  for (const seg of m.segments) {
    if (typeof seg === 'string') {
      if (seg.length === 0) fail('empty segment in ' + rule.id);
    } else if (Array.isArray(seg)) {
      isUniqueStringList(seg, 'fieldLayering.rules[' + rule.id + '].match.segments');
    } else {
      fail('unsupported segment matcher in ' + rule.id);
    }
  }
  if (m.mode === 'prefix' && m.segments.length === 1 && m.segments[0] === 'ext'
    && rule.layer === 'L0' && rule.fallbackWhenDictMiss === 'manual') {
    hasExtL0Rule = true;
  }
}
if (!hasExtL0Rule) fail('fieldLayering must classify $.ext as L0 manual');

// Fingerprint all semantic contract keys in fixed order; formatting changes do not alter the digest.
const semanticKeys = [
  'schema',
  'version',
  'maxSafeInteger',
  'arrayMinLengths',
  'growthBounds',
  'drugLoadoutMaxVersion',
  'bookSections',
  'bookIds',
  'bookshelfBookIds',
  'wastelandBookId',
  'cf6RouteIds',
  'bookRunOutcomes',
  'inventoryContainers',
  'equipmentSlots',
  'namedMaps',
  'knownEmptyArrays',
  'fieldLayering',
];
const fingerprint = crypto
  .createHash('sha256')
  .update(JSON.stringify(Object.fromEntries(semanticKeys.map((k) => [k, contract[k]]))))
  .digest('hex');

const csStrings = (items) => items.map((s) => JSON.stringify(s)).join(', ');

const csLayerEnum = { L0: 'SaveFieldLayer.L0', L1: 'SaveFieldLayer.L1', L2: 'SaveFieldLayer.L2', L3: 'SaveFieldLayer.L3' };
const csKindEnum = {
  item: 'SaveFieldKind.Item',
  mod: 'SaveFieldKind.Mod',
  enemy: 'SaveFieldKind.Enemy',
  skill: 'SaveFieldKind.Skill',
  hairstyle: 'SaveFieldKind.Hairstyle',
  stage: 'SaveFieldKind.Stage',
  taskChain: 'SaveFieldKind.TaskChain',
  questId: 'SaveFieldKind.QuestId',
  free_text: 'SaveFieldKind.FreeText',
  equipmentSlot: 'SaveFieldKind.EquipmentSlot',
  unknown: 'SaveFieldKind.Unknown',
};
const csFallbackEnum = {
  drop: 'SaveFieldFallback.Drop',
  preserve: 'SaveFieldFallback.Preserve',
  manual: 'SaveFieldFallback.Manual',
};
const csDropModeEnum = {
  splice: 'SaveFieldDropMode.Splice',
  clear: 'SaveFieldDropMode.Clear',
  key: 'SaveFieldDropMode.Key',
};

function expandSegment(seg) {
  if (seg === '*') return null;
  if (seg === '$inventoryContainers') return contract.inventoryContainers;
  if (Array.isArray(seg)) return seg;
  return [seg];
}

function csSegmentArray(segments) {
  const rendered = segments.map((seg) => {
    const expanded = expandSegment(seg);
    if (expanded === null) return 'null';
    return 'new[] { ' + csStrings(expanded) + ' }';
  });
  return 'new string[][] { ' + rendered.join(', ') + ' }';
}

function csFieldRuleExpr(rule) {
  return `new SaveFieldRule(${csLayerEnum[rule.layer]}, ${csKindEnum[rule.kind]}, ${csFallbackEnum[rule.fallbackWhenDictMiss]}, ${csDropModeEnum[rule.dropMode]})`;
}

const csRuleEntries = contract.fieldLayering.rules
  .map((rule) => {
    const isExact = rule.match.mode === 'exact' ? 'true' : 'false';
    const minLength = rule.match.mode === 'exact'
      ? rule.match.segments.length
      : (rule.match.minLength !== undefined ? rule.match.minLength : rule.match.segments.length);
    return `            new FieldLayeringRuleSpec(${JSON.stringify(rule.id)}, ${isExact}, ${minLength}, ${csSegmentArray(rule.match.segments)}, ${csFieldRuleExpr(rule)}),`;
  })
  .join('\n');

const csharp = `// Generated by tools/generate-save-contract.js; edit launcher/contracts/save-snapshot.v3.json.
using System;

namespace CF7Launcher.Save
{
    internal sealed class FieldLayeringRuleSpec
    {
        internal readonly string Id;
        internal readonly bool ExactLength;
        internal readonly int MinLength;
        internal readonly string[][] SegmentChoices;
        internal readonly SaveFieldRule Rule;

        internal FieldLayeringRuleSpec(string id, bool exactLength, int minLength, string[][] segmentChoices, SaveFieldRule rule)
        {
            Id = id;
            ExactLength = exactLength;
            MinLength = minLength;
            SegmentChoices = segmentChoices;
            Rule = rule;
        }

        internal bool Matches(string[] path)
        {
            if (path == null) return false;
            if (ExactLength ? path.Length != MinLength : path.Length < MinLength) return false;
            for (int i = 0; i < SegmentChoices.Length; i++)
            {
                string[] choices = SegmentChoices[i];
                if (choices == null) continue;
                bool hit = false;
                for (int j = 0; j < choices.Length; j++)
                {
                    if (path[i] == choices[j])
                    {
                        hit = true;
                        break;
                    }
                }
                if (!hit) return false;
            }
            return true;
        }
    }

    internal static class SaveSnapshotContract
    {
        internal const string SchemaId = ${JSON.stringify(contract.schema)};
        internal const string Version = ${JSON.stringify(contract.version)};
        internal const string ContractFingerprint = ${JSON.stringify(fingerprint)};
        internal const long MaxSafeInteger = ${contract.maxSafeInteger}L;

        internal const int A0MinLength = ${contract.arrayMinLengths.a0};
        internal const int A1MinLength = ${contract.arrayMinLengths.a1};
        internal const int A4MinLength = ${contract.arrayMinLengths.a4};
        internal const int A5MinLength = ${contract.arrayMinLengths.a5};
        internal const int A7MinLength = ${contract.arrayMinLengths.a7};
        internal const int PetsInfoMinLength = ${contract.arrayMinLengths.petsInfo};

        internal const int MoneyMin = ${contract.growthBounds.money.min};
        internal const int LevelMin = ${contract.growthBounds.level.min};
        internal const int ExpMin = ${contract.growthBounds.exp.min};
        internal const int SkillPointsMin = ${contract.growthBounds.skillPoints.min};
        internal const int WorthMin = ${contract.growthBounds.worth.min};
        internal const int KpointsMin = ${contract.growthBounds.kpoints.min};
        internal const int MainProgressMin = ${contract.growthBounds.mainProgress.min};
        internal const int PetAdoptLimitMin = ${contract.growthBounds.petAdoptLimit.min};

        internal const int DrugLoadoutMaxVersion = ${contract.drugLoadoutMaxVersion};
        internal const string WastelandBookId = ${JSON.stringify(contract.wastelandBookId)};

        internal static readonly string[] BookSections = { ${csStrings(contract.bookSections)} };
        internal static readonly string[] BookIds = { ${csStrings(contract.bookIds)} };
        internal static readonly string[] BookshelfBookIds = { ${csStrings(contract.bookshelfBookIds)} };
        internal static readonly string[] Cf6RouteIds = { ${csStrings(contract.cf6RouteIds)} };
        internal static readonly string[] BookRunOutcomes = { ${csStrings(contract.bookRunOutcomes)} };
        internal static readonly string[] InventoryContainers = { ${csStrings(contract.inventoryContainers)} };
        internal static readonly string[] EquipmentSlots = { ${csStrings(contract.equipmentSlots)} };
        internal static readonly string[] NamedMapPaths = { ${csStrings(namedMapPaths)} };
        internal static readonly string[] KnownEmptyArrayPaths = { ${csStrings(knownEmptyArrayPaths)} };

        internal static readonly SaveFieldRule DefaultFieldRule = ${csFieldRuleExpr(contract.fieldLayering.default)};

        internal static readonly FieldLayeringRuleSpec[] FieldLayeringRules =
        {
${csRuleEntries}
        };

        internal static SaveFieldRule ClassifyFieldRule(string[] path)
        {
            if (path == null) return DefaultFieldRule;
            for (int i = 0; i < FieldLayeringRules.Length; i++)
            {
                if (FieldLayeringRules[i].Matches(path))
                    return FieldLayeringRules[i].Rule;
            }
            return DefaultFieldRule;
        }
    }
}
`;

// Strictly AS2-compliant class: no package/const/int/quoted-object-literals; written with single UTF-8 BOM.
const as2 = `// Generated by tools/generate-save-contract.js; edit launcher/contracts/save-snapshot.v3.json.
class org.flashNight.neur.Server.SaveSnapshotContract {
    public static var SCHEMA_ID:String = ${JSON.stringify(contract.schema)};
    public static var VERSION:String = ${JSON.stringify(contract.version)};
    public static var CONTRACT_FINGERPRINT:String = ${JSON.stringify(fingerprint)};
    public static var MAX_SAFE_INTEGER:Number = ${contract.maxSafeInteger};

    public static var A0_MIN_LENGTH:Number = ${contract.arrayMinLengths.a0};
    public static var A1_MIN_LENGTH:Number = ${contract.arrayMinLengths.a1};
    public static var A4_MIN_LENGTH:Number = ${contract.arrayMinLengths.a4};
    public static var A5_MIN_LENGTH:Number = ${contract.arrayMinLengths.a5};
    public static var A7_MIN_LENGTH:Number = ${contract.arrayMinLengths.a7};
    public static var PETS_INFO_MIN_LENGTH:Number = ${contract.arrayMinLengths.petsInfo};

    public static var MONEY_MIN:Number = ${contract.growthBounds.money.min};
    public static var LEVEL_MIN:Number = ${contract.growthBounds.level.min};
    public static var EXP_MIN:Number = ${contract.growthBounds.exp.min};
    public static var SKILL_POINTS_MIN:Number = ${contract.growthBounds.skillPoints.min};
    public static var WORTH_MIN:Number = ${contract.growthBounds.worth.min};
    public static var KPOINTS_MIN:Number = ${contract.growthBounds.kpoints.min};
    public static var MAIN_PROGRESS_MIN:Number = ${contract.growthBounds.mainProgress.min};
    public static var PET_ADOPT_LIMIT_MIN:Number = ${contract.growthBounds.petAdoptLimit.min};

    public static var DRUG_LOADOUT_MAX_VERSION:Number = ${contract.drugLoadoutMaxVersion};
    public static var WASTELAND_BOOK_ID:String = ${JSON.stringify(contract.wastelandBookId)};

    public static var BOOK_SECTIONS:Array = [${csStrings(contract.bookSections)}];
    public static var BOOK_IDS:Array = [${csStrings(contract.bookIds)}];
    public static var BOOKSHELF_BOOK_IDS:Array = [${csStrings(contract.bookshelfBookIds)}];
    public static var CF6_ROUTE_IDS:Array = [${csStrings(contract.cf6RouteIds)}];
    public static var BOOK_RUN_OUTCOMES:Array = [${csStrings(contract.bookRunOutcomes)}];
    public static var INVENTORY_CONTAINERS:Array = [${csStrings(contract.inventoryContainers)}];
    public static var EQUIPMENT_SLOTS:Array = [${csStrings(contract.equipmentSlots)}];
    public static var NAMED_MAP_PATHS:Array = [${csStrings(namedMapPaths)}];
    public static var KNOWN_EMPTY_ARRAY_PATHS:Array = [${csStrings(knownEmptyArrayPaths)}];
}
`;

const tsRulesData = contract.fieldLayering.rules.map((rule) => {
  const exactLength = rule.match.mode === 'exact';
  const minLength = exactLength
    ? rule.match.segments.length
    : (rule.match.minLength !== undefined ? rule.match.minLength : rule.match.segments.length);
  const segmentChoices = rule.match.segments.map((seg) => expandSegment(seg));
  return {
    id: rule.id,
    exactLength,
    minLength,
    segmentChoices,
    rule: {
      layer: rule.layer,
      kind: rule.kind,
      fallbackWhenDictMiss: rule.fallbackWhenDictMiss,
      dropMode: rule.dropMode,
    },
  };
});

const ts = `// Generated by tools/generate-save-contract.js; edit launcher/contracts/save-snapshot.v3.json.
export type Layer = 'L0' | 'L1' | 'L2' | 'L3';

export type FieldKind =
  | 'item'
  | 'mod'
  | 'enemy'
  | 'skill'
  | 'hairstyle'
  | 'stage'
  | 'taskChain'
  | 'questId'
  | 'free_text'
  | 'equipmentSlot'
  | 'unknown';

export type DropMode = 'splice' | 'clear' | 'key';

export interface FieldRule {
  layer: Layer;
  kind: FieldKind;
  fallbackWhenDictMiss: 'drop' | 'preserve' | 'manual';
  dropMode?: DropMode;
}

export interface GeneratedFieldLayeringRule {
  readonly id: string;
  readonly exactLength: boolean;
  readonly minLength: number;
  readonly segmentChoices: readonly (readonly string[] | null)[];
  readonly rule: Readonly<FieldRule>;
}

export const SAVE_CONTRACT_SCHEMA = ${JSON.stringify(contract.schema)} as const;
export const SAVE_CONTRACT_VERSION = ${JSON.stringify(contract.version)} as const;
export const CONTRACT_FINGERPRINT = ${JSON.stringify(fingerprint)} as const;
export const INVENTORY_CONTAINERS: readonly string[] = ${JSON.stringify(contract.inventoryContainers)};
export const EQUIPMENT_SLOTS: readonly string[] = ${JSON.stringify(contract.equipmentSlots)};

export const DEFAULT_FIELD_RULE: Readonly<FieldRule> = ${JSON.stringify(contract.fieldLayering.default)};

export const FIELD_LAYERING_RULES: readonly GeneratedFieldLayeringRule[] = ${JSON.stringify(tsRulesData, null, 2)};
`;

const outputs = [
  ['launcher/src/Save/SaveSnapshotContract.Generated.cs', Buffer.from(csharp, 'utf8')],
  [
    'scripts/类定义/org/flashNight/neur/Server/SaveSnapshotContract.as',
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(as2, 'utf8')]),
  ],
  ['tools/cf7-save-repair/src/layering.generated.ts', Buffer.from(ts, 'utf8')],
];

const checkMode = process.argv.includes('--check');
for (const [relative, bytes] of outputs) {
  const file = path.join(root, relative);
  if (checkMode) {
    // Git text=auto can materialize the entire generated file as CRLF on Windows.
    // Accept exact LF or exact CRLF, preserving the mandatory single UTF-8 BOM on .as.
    const actual = fs.existsSync(file) ? fs.readFileSync(file) : null;
    const crlf = Buffer.from(bytes.toString('utf8').replace(/\n/g, '\r\n'), 'utf8');
    const crlfWithBom = relative.endsWith('.as')
      ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(as2.replace(/\n/g, '\r\n'), 'utf8')])
      : crlf;
    if (!actual || (!actual.equals(bytes) && !actual.equals(crlfWithBom))) {
      throw new Error('Stale generated save contract: ' + relative);
    }
  } else {
    fs.writeFileSync(file, bytes);
  }
}

console.log(
  `save contract (${contract.schema} v${contract.version}, fp=${fingerprint.slice(0, 12)}): `
  + `${namedMapPaths.length} namedMaps, ${knownEmptyArrayPaths.length} knownEmptyArrays, `
  + `${contract.fieldLayering.rules.length} layering rules (C#/AS2/TS ${checkMode ? 'verified' : 'generated'})`
);
