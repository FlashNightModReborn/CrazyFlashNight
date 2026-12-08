#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import XLSX from "xlsx";

import {
  applyXmlBatchUpdates,
  applyWeaponBalanceSyncPlansToXml,
  assertWeaponBalanceSyncCoverage,
  buildWeaponBalanceSyncPlansFromXml,
  checkWeaponBaseFireIntervals,
  DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER,
  discoverXmlFiles,
  loadProjectContext,
  loadXmlDocument,
  buildWeaponAcquisitionIndex,
  mergeWeaponBalanceSyncPlanIntoLedger,
  parseWeaponBalanceAuditLedgerFromXml,
  parseWeaponBalanceItemsFromXml,
  previewXmlBatchUpdates,
  runXmlRoundtripCheck,
  scanProjectFields,
  serializeWeaponBalanceAuditLedgerXml,
  validateWeaponBalanceEvidence
} from "@cf7-balance-tool/xml-io";
import type { XmlBatchOptions, XmlBatchUpdate } from "@cf7-balance-tool/xml-io";
import {
  computeWeaponRow,
  computeArmorRow,
  computeMeleeRow,
  computeExplosivesRow,
  computePhysicalDamage,
  computeMagicDamage,
  computeWeaponPrice,
  computeArmorPrice,
  computeSynthesis,
  computeDungeonReward,
  computePotionRow,
  computeMonsterRow,
  solveWeaponPower,
  solveWeaponPowerForWeightedDPS,
  validateWeaponBalanceRecord,
} from "@cf7-balance-tool/core";

interface CliOptions {
  attribute?: string;
  file?: string;
  filter?: string;
  inPlace: boolean;
  input?: string;
  input2?: string;
  limit?: number;
  metric?: string;
  output?: string;
  outputDir?: string;
  path?: string;
  project?: string;
  sort?: string;
  target?: string;
  value?: string;
  ledger?: string;
  write: boolean;
}

interface BatchCommandContext {
  inputPath: string;
  projectConfigPath: string;
  projectRoot: string;
  updates: XmlBatchUpdate[];
  batchOptions: XmlBatchOptions;
}

function main(): void {
  const args = process.argv.slice(2);
  const [group, action] = args;

  if (group === "project" && action === "scan") {
    runProjectScan(args.slice(2));
    return;
  }

  if (group === "project" && action === "fields") {
    runFieldScan(args.slice(2));
    return;
  }

  if (group === "project" && action === "roundtrip-check") {
    runProjectRoundtripCheck(args.slice(2));
    return;
  }

  if (group === "project" && action === "batch-preview") {
    runProjectBatchPreview(args.slice(2));
    return;
  }

  if (group === "project" && action === "batch-set") {
    runProjectBatchSet(args.slice(2));
    return;
  }

  if (group === "xml" && action === "get") {
    runXmlGet(args.slice(2));
    return;
  }

  if (group === "xml" && action === "set") {
    runXmlSet(args.slice(2));
    return;
  }

  if (group === "calibrate") {
    runCalibrate(args.slice(1));
    return;
  }

  if (group === "calc") {
    runCalc(args.slice(1));
    return;
  }

  if (group === "query") {
    runQuery(args.slice(1));
    return;
  }

  if (group === "diff") {
    runDiff(args.slice(1));
    return;
  }

  if (group === "validate") {
    runValidate(args.slice(1));
    return;
  }

  if (group === "import-excel") {
    runImportExcel(args.slice(1));
    return;
  }

  if (group === "export") {
    runExport(args.slice(1));
    return;
  }

  if (group === "solve") {
    runSolve(args.slice(1));
    return;
  }

  if (group === "balance-check") {
    runBalanceCheck(args.slice(1));
    return;
  }

  if (group === "balance-sync") {
    runBalanceSync(args.slice(1));
    return;
  }

  printHelp();
  process.exitCode = 1;
}

function runProjectScan(args: string[]): void {
  const options = parseOptions(args);
  const projectConfigPath = resolveProjectConfigPath(options.project);
  const files = discoverXmlFiles(projectConfigPath);

  emitJson(
    {
      projectConfigPath,
      totals: {
        files: files.length
      },
      files
    },
    options.output
  );
}

function runFieldScan(args: string[]): void {
  const options = parseOptions(args);
  const projectConfigPath = resolveProjectConfigPath(options.project);
  const report = scanProjectFields(projectConfigPath);

  emitJson(report, options.output);
}

function runProjectRoundtripCheck(args: string[]): void {
  const options = parseOptions(args);
  const projectConfigPath = resolveProjectConfigPath(options.project);
  const files = discoverXmlFiles(projectConfigPath);
  const report = runXmlRoundtripCheck(files.map((file) => file.absolutePath));

  emitJson(
    {
      projectConfigPath,
      ...report
    },
    options.output
  );
}

function runProjectBatchPreview(args: string[]): void {
  const context = resolveBatchCommandContext(args);
  const result = previewXmlBatchUpdates(context.updates, context.batchOptions);

  emitJson(
    {
      projectConfigPath: context.projectConfigPath,
      inputPath: context.inputPath,
      ...result
    },
    parseOptions(args).output
  );
}

function runProjectBatchSet(args: string[]): void {
  const context = resolveBatchCommandContext(args);
  const result = applyXmlBatchUpdates(context.updates, context.batchOptions);

  const options = parseOptions(args);

  emitJson(
    {
      projectConfigPath: context.projectConfigPath,
      inputPath: context.inputPath,
      ...result
    },
    options.output
  );

  // Append changelog entry
  const changelogPath = path.resolve(context.projectRoot, "reports/changelog.jsonl");
  appendChangelog(changelogPath, {
    action: "batch-set",
    inputFile: context.inputPath,
    summary: {
      total: context.updates.length,
      applied: (result as { applied?: number }).applied ?? context.updates.length,
    },
    outputDir: options.outputDir ?? null,
  });
}

function runXmlGet(args: string[]): void {
  const options = parseOptions(args);
  const filePath = resolveRequiredFilePath(options.file);
  const xmlPath = requireOption(options.path, "--path");
  const document = loadXmlDocument(filePath);
  const value = options.attribute
    ? document.getAttribute(xmlPath, options.attribute)
    : document.getNodeText(xmlPath);

  if (value === undefined) {
    throw new Error(`XML value not found: ${xmlPath}`);
  }

  emitJson(
    {
      file: filePath,
      xmlPath,
      attribute: options.attribute ?? null,
      value
    },
    options.output
  );
}

function runXmlSet(args: string[]): void {
  const options = parseOptions(args);
  const filePath = resolveRequiredFilePath(options.file);
  const xmlPath = requireOption(options.path, "--path");
  const nextValue = requireOption(options.value, "--value");
  const document = loadXmlDocument(filePath);

  if (options.attribute) {
    document.setAttribute(xmlPath, options.attribute, nextValue);
  } else {
    document.setNodeText(xmlPath, nextValue);
  }

  const serialized = document.serialize();

  if (options.inPlace) {
    document.save(filePath);
    process.stdout.write(`${filePath}\n`);
    return;
  }

  if (options.output) {
    const outputPath = path.resolve(process.cwd(), options.output);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, serialized, "utf8");
    process.stdout.write(`${outputPath}\n`);
    return;
  }

  process.stdout.write(serialized);
}

function resolveBatchCommandContext(args: string[]): BatchCommandContext {
  const options = parseOptions(args);
  const projectConfigPath = resolveProjectConfigPath(options.project);
  const projectContext = loadProjectContext(projectConfigPath);
  const inputPath = path.resolve(process.cwd(), requireOption(options.input, "--input"));
  const updates = loadBatchUpdates(inputPath).map((update) => ({
    ...update,
    filePath: resolveBatchFilePath(update.filePath, inputPath, projectContext.projectRoot)
  }));
  const baseDir = resolveCommonBaseDir([
    projectContext.projectRoot,
    projectContext.resolvedDirs.items,
    projectContext.resolvedDirs.mods,
    projectContext.resolvedDirs.enemies
  ]);
  const batchOptions = createBatchOptions(options, baseDir);

  return {
    inputPath,
    projectConfigPath,
    projectRoot: projectContext.projectRoot,
    updates,
    batchOptions
  };
}

function createBatchOptions(options: CliOptions, baseDir?: string): XmlBatchOptions {
  return {
    ...(baseDir ? { baseDir } : {}),
    ...(options.inPlace ? { inPlace: true } : {}),
    ...(options.outputDir ? { outputDir: options.outputDir } : {})
  };
}

function emitJson(payload: unknown, output?: string): void {
  const serialized = JSON.stringify(payload, null, 2);

  if (output) {
    const absoluteOutputPath = path.resolve(process.cwd(), output);
    fs.mkdirSync(path.dirname(absoluteOutputPath), { recursive: true });
    fs.writeFileSync(absoluteOutputPath, serialized, "utf8");
    process.stdout.write(`${absoluteOutputPath}\n`);
    return;
  }

  process.stdout.write(`${serialized}\n`);
}

function loadBatchUpdates(inputPath: string): XmlBatchUpdate[] {
  const rawInput = fs.readFileSync(inputPath, "utf8");
  const parsed = JSON.parse(rawInput) as unknown;
  const rawUpdates = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.updates)
      ? parsed.updates
      : undefined;

  if (!rawUpdates) {
    throw new Error("Batch input must be an array or an object with an updates array.");
  }

  return rawUpdates.map((entry, index) => parseBatchUpdate(entry, index));
}

function parseBatchUpdate(entry: unknown, index: number): XmlBatchUpdate {
  if (!isRecord(entry)) {
    throw new Error(`Batch update at index ${index} must be an object.`);
  }

  const filePath = requireStringOption(entry.filePath, `updates[${index}].filePath`);
  const xmlPath = requireStringOption(entry.xmlPath, `updates[${index}].xmlPath`);
  const value = requireStringOption(entry.value, `updates[${index}].value`);
  const attribute = entry.attribute;
  const update: XmlBatchUpdate = {
    filePath,
    xmlPath,
    value
  };

  if (attribute !== undefined) {
    if (typeof attribute !== "string") {
      throw new Error(`updates[${index}].attribute must be a string when provided.`);
    }

    update.attribute = attribute;
  }

  return update;
}

function parseOptions(args: string[]): CliOptions {
  const options: CliOptions = {
    inPlace: false,
    write: false
  };

  for (let index = 0; index < args.length; index += 1) {
    const current = args[index];
    const next = args[index + 1];

    if ((current === "--attribute" || current === "--attr") && next) {
      options.attribute = next;
      index += 1;
      continue;
    }

    if (current === "--file" && next) {
      options.file = next;
      index += 1;
      continue;
    }

    if (current === "--input" && next) {
      options.input = next;
      index += 1;
      continue;
    }

    if (current === "--output" && next) {
      options.output = next;
      index += 1;
      continue;
    }

    if (current === "--output-dir" && next) {
      options.outputDir = next;
      index += 1;
      continue;
    }

    if (current === "--path" && next) {
      options.path = next;
      index += 1;
      continue;
    }

    if (current === "--project" && next) {
      options.project = next;
      index += 1;
      continue;
    }

    if (current === "--input2" && next) {
      options.input2 = next;
      index += 1;
      continue;
    }

    if (current === "--filter" && next) {
      options.filter = next;
      index += 1;
      continue;
    }

    if (current === "--sort" && next) {
      options.sort = next;
      index += 1;
      continue;
    }

    if (current === "--limit" && next) {
      options.limit = parseInt(next, 10);
      index += 1;
      continue;
    }

    if (current === "--metric") {
      if (!next || next.startsWith("--")) {
        throw new Error("--metric requires balanceDPS or weightedDPS");
      }
      options.metric = next;
      index += 1;
      continue;
    }

    if (current === "--value" && next) {
      options.value = next;
      index += 1;
      continue;
    }

    if (current === "--target" && next) {
      options.target = next;
      index += 1;
      continue;
    }

    if (current === "--ledger" && next) {
      options.ledger = next;
      index += 1;
      continue;
    }

    if (current === "--write") {
      options.write = true;
      continue;
    }

    if (current === "--in-place") {
      options.inPlace = true;
    }
  }

  return options;
}

function resolveProjectConfigPath(value?: string): string {
  if (value) {
    const directPath = path.resolve(process.cwd(), value);

    if (fs.existsSync(directPath)) {
      return directPath;
    }

    const fallbackFromValue = findProjectConfig(
      path.dirname(directPath),
      path.basename(value)
    );
    if (fallbackFromValue) {
      return fallbackFromValue;
    }

    return directPath;
  }

  const fallback = findProjectConfig(process.cwd(), "project.json");
  return fallback ?? path.resolve(process.cwd(), "project.json");
}

function resolveRequiredFilePath(value?: string): string {
  return path.resolve(process.cwd(), requireOption(value, "--file"));
}

function requireOption(value: string | undefined, flagName: string): string {
  if (!value) {
    throw new Error(`Missing required option: ${flagName}`);
  }

  return value;
}

function requireStringOption(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} must be a non-empty string.`);
  }

  return value;
}

function findProjectConfig(startDir: string, fileName: string): string | undefined {
  let currentDir = path.resolve(startDir);

  while (true) {
    const candidate = path.join(currentDir, fileName);
    if (fs.existsSync(candidate)) {
      return candidate;
    }

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      return undefined;
    }

    currentDir = parentDir;
  }
}

function resolveBatchFilePath(filePath: string, inputPath: string, projectRoot: string): string {
  if (path.isAbsolute(filePath)) {
    return filePath;
  }

  const inputRelativePath = path.resolve(path.dirname(inputPath), filePath);
  if (fs.existsSync(inputRelativePath)) {
    return inputRelativePath;
  }

  const projectRelativePath = path.resolve(projectRoot, filePath);
  if (fs.existsSync(projectRelativePath)) {
    return projectRelativePath;
  }

  return projectRelativePath;
}

function resolveCommonBaseDir(values: Array<string | undefined>): string | undefined {
  const normalizedValues = values
    .filter((value): value is string => Boolean(value))
    .map((value) => path.resolve(value));

  const [firstValue, ...restValues] = normalizedValues;

  if (!firstValue) {
    return undefined;
  }

  let currentBase = firstValue;

  for (const value of restValues) {
    currentBase = findCommonAncestor(currentBase, value);
  }

  return currentBase;
}

function findCommonAncestor(left: string, right: string): string {
  const leftPath = splitResolvedPath(left);
  const rightPath = splitResolvedPath(right);

  if (leftPath.root.toLowerCase() !== rightPath.root.toLowerCase()) {
    return leftPath.root;
  }

  const sharedSegments: string[] = [];
  const sharedLength = Math.min(leftPath.segments.length, rightPath.segments.length);

  for (let index = 0; index < sharedLength; index += 1) {
    const leftSegment = leftPath.segments[index];
    const rightSegment = rightPath.segments[index];

    if (!leftSegment || !rightSegment || leftSegment.toLowerCase() !== rightSegment.toLowerCase()) {
      break;
    }

    sharedSegments.push(leftSegment);
  }

  return sharedSegments.length > 0
    ? path.join(leftPath.root, ...sharedSegments)
    : leftPath.root;
}

function splitResolvedPath(value: string): { root: string; segments: string[] } {
  const absolutePath = path.resolve(value);
  const parsedPath = path.parse(absolutePath);

  return {
    root: parsedPath.root,
    segments: absolutePath.slice(parsedPath.root.length).split(path.sep).filter(Boolean)
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// ─── Formula engine types ───

type FormulaCategory = "weapons" | "armor" | "melee" | "explosives" | "potions" | "monsters"
  | "physicalDamage" | "magicDamage" | "weaponPrice" | "armorPrice" | "synthesis" | "dungeonRewards";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (input: any) => any;
const FORMULA_REGISTRY: Record<FormulaCategory, AnyFn> = {
  weapons: computeWeaponRow,
  armor: computeArmorRow,
  melee: computeMeleeRow,
  explosives: computeExplosivesRow,
  potions: computePotionRow,
  monsters: computeMonsterRow,
  physicalDamage: computePhysicalDamage,
  magicDamage: computeMagicDamage,
  weaponPrice: computeWeaponPrice,
  armorPrice: computeArmorPrice,
  synthesis: computeSynthesis,
  dungeonRewards: computeDungeonReward,
};

// ─── calibrate command ───

interface CalibrationResult {
  category: string;
  row: number;
  field: string;
  cached: number;
  computed: number;
  relativeError: number;
  pass: boolean;
}

function runCalibrate(args: string[]): void {
  const options = parseOptions(args);
  const baselinePath = requireOption(options.input, "--input");
  const absolutePath = path.resolve(process.cwd(), baselinePath);
  const rawBaseline = JSON.parse(fs.readFileSync(absolutePath, "utf8")) as Record<string, unknown>;

  const THRESHOLD = 0.001;
  const results: CalibrationResult[] = [];

  const WEAPONS_MAP: Array<[string, string]> = [
    ["伤害加成", "damageBonus"], ["剧毒", "poison"], ["单段伤害", "singleShotDamage"],
    ["周期伤害", "cycleDamage"], ["平均dps", "averageDPS"], ["平均射速", "averageFireRate"],
    ["吃拐率", "hitRate"], ["吃拐系数", "hitRateCoeff"], ["冲击力系数", "impactCoeff"],
    ["裸伤dps", "nakedDPS"], ["经济加成dps", "economicDPS"], ["平衡裸伤dps", "balanceNakedDPS"],
    ["增益dps", "boostDPS"], ["平衡增益dps", "balanceBoostDPS"], ["平衡dps", "balanceDPS"],
    ["加权dps", "weightedDPS"], ["平衡周期伤害", "balanceCycleDamage"],
    ["加权周期伤害", "weightedCycleDamage"], ["周期伤害系数", "cycleDamageCoeff"],
    ["平衡基础dps", "balanceBaseDPS"], ["旧平衡dps", "oldBalanceDPS"],
    ["周期dps", "cycleDPS"], ["周期dps系数", "cycleDPSCoeff"], ["dps总公式", "dpsFormula"],
    ["推荐金币价格", "recommendedGoldPrice"], ["推荐K点价格", "recommendedKPointPrice"],
  ];
  const ARMOR_MAP: Array<[string, string]> = [
    ["当前总分", "currentScore"], ["平衡总分", "balanceScore"], ["加权总分", "weightedScore"],
    ["法抗均值上限", "magicDefAvgCap"], ["法抗最高上限", "magicDefMaxCap"],
    ["推荐金币价格", "recommendedGoldPrice"], ["推荐K点价格", "recommendedKPointPrice"],
  ];
  const MELEE_MAP: Array<[string, string]> = [
    ["推荐锋利度", "recommendedSharpness"],
    ["推荐金币价格", "recommendedGoldPrice"], ["推荐K点价格", "recommendedKPointPrice"],
  ];
  const EXPLOSIVES_MAP: Array<[string, string]> = [
    ["推荐单发威力", "recommendedPower"],
    ["推荐金币价格", "recommendedGoldPrice"], ["推荐K点价格", "recommendedKPointPrice"],
  ];
  const POTIONS_MAP: Array<[string, string]> = [
    ["恢复药强度", "recoveryStrength"], ["净化强度", "purifyStrength"],
    ["剧毒强度", "toxicStrength"], ["buff强度", "buffStrength"],
    ["当前数值", "currentValue"], ["数值上限", "valueCap"],
    ["原始推荐价格", "rawPrice"], ["推荐价格", "recommendedPrice"],
  ];
  const MONSTERS_MAP: Array<[string, string]> = [
    ["空手攻击MIN", "atkMin"], ["空手攻击MAX", "atkMax"],
    ["HP最小值", "hpMin"], ["HP最大值", "hpMax"],
    ["防御力MIX", "defMin"], ["防御力MAX", "defMax"],
    ["经验MIN", "expMin"], ["经验MAX", "expMax"],
    ["金币价格", "goldPrice"], ["K点价格", "kPointPrice"],
  ];

  // Weapons
  calibrateCategory(rawBaseline, "weapons", results, THRESHOLD, (row) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inp = row.input as any;
    if (inp["子弹威力"] == null) return undefined;
    return computeWeaponRow({
      level: inp["限制等级"], bulletPower: inp["子弹威力"], shootInterval: inp["射击间隔"],
      magSize: inp["弹容量"], magPrice: inp["弹夹价格"], weight: inp["重量"],
      dualWieldFactor: inp["双枪系数"], pierceFactor: inp["穿刺系数"],
      damageTypeFactor: inp["伤害类型系数"], shotgunValue: inp["霰弹值"],
      impact: inp["冲击力"], extraWeightLayers: inp["额外加权层数"],
    });
  }, WEAPONS_MAP);

  // Armor
  calibrateCategory(rawBaseline, "armor", results, THRESHOLD, (row) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inp = row.input as any;
    if (inp["防御"] == null) return undefined;
    const t = String(inp["类型"] ?? "");
    const name = String(inp["具体装备"] ?? "");
    const type = t.includes("手套") ? "glove" as const
      : (t === "项链" || name.includes("项链")) ? "necklace" as const
      : "standard" as const;
    return computeArmorRow({
      level: inp["限制等级"], defence: inp["防御"],
      hp: inp["HP"], mp: inp["MP"],
      damageBonus: inp["伤害加成"], weaponBonus: inp["刀/枪总加成"],
      weight: inp["重量"], punchBonus: inp["空手加成"],
      magicDefence: inp["法抗"], extraWeightLayers: inp["额外加权层数"],
      type,
    });
  }, ARMOR_MAP);

  // Melee
  calibrateCategory(rawBaseline, "melee", results, THRESHOLD, (row) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inp = row.input as any;
    if (typeof inp["限制等级"] !== "number") return undefined;
    return computeMeleeRow({
      level: inp["限制等级"], weight: inp["重量"],
      damageTypeFactor: inp["伤害类型系数"], weightLayers: inp["加权层数"],
    });
  }, MELEE_MAP);

  // Explosives (gun-type only)
  calibrateCategory(rawBaseline, "explosives", results, THRESHOLD, (row) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inp = row.input as any;
    if (typeof inp["弹夹价格"] !== "number" || row._row > 10) return undefined;
    return computeExplosivesRow({
      magPrice: inp["弹夹价格"], magSize: inp["弹容量"],
      level: inp["限制等级"], weightLayers: inp["加权层级"] ?? 0,
    });
  }, EXPLOSIVES_MAP);

  // Potions
  calibrateCategory(rawBaseline, "potions", results, THRESHOLD, (row) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inp = row.input as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cached = row.cached as any;
    if (typeof inp["玩家等级"] !== "number") return undefined;
    return computePotionRow({
      hp: cached["hp"] ?? 0, mp: cached["mp"] ?? 0,
      sustainFrames: cached["缓释持续帧"] ?? 0,
      playerLevel: inp["玩家等级"], isGroup: inp["是否群体"] ?? 0,
      purifyValue: inp["净化值"] ?? 0, toxicity: inp["剧毒性"] ?? 0,
      buffHp: inp["buff-hp"] ?? 0, buffMp: inp["buff-mp"] ?? 0,
      buffDefence: inp["buff-防御"] ?? 0, buffMagicResist: inp["buff-魔抗"] ?? 0,
      buffDamage: inp["buff-伤害"] ?? 0, buffPunch: inp["buff-空手"] ?? 0,
      buffSpeed: inp["buff-速度"] ?? 0, buffDuration: inp["buff-持续帧"] ?? 0,
    });
  }, POTIONS_MAP);

  // Monsters
  calibrateCategory(rawBaseline, "monsters", results, THRESHOLD, (row) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inp = row.input as any;
    if (typeof inp["阶段"] !== "number" || typeof inp["档次系数"] !== "number") return undefined;
    return computeMonsterRow({
      stage: inp["阶段"], tierFactor: inp["档次系数"], growthFactor: inp["成长系数"],
      atkSpeedFactor: inp["攻速系数"], atkMultiplier: inp["攻击倍率"],
      segmentFactor: inp["段数系数"], speedFactor: inp["速度系数"],
      highAtkFactor: inp["高攻低血防系数"], superArmorFactor: inp["霸体系数"],
      highDefFactor: inp["高防低血系数"],
    }, "v1");  // 校准对照的是旧工作簿缓存值，锁 v1
  }, MONSTERS_MAP);

  const passed = results.filter(r => r.pass).length;
  const failed = results.filter(r => !r.pass).length;

  emitJson({
    summary: { total: results.length, passed, failed, threshold: THRESHOLD },
    failures: results.filter(r => !r.pass),
    details: results,
  }, options.output);

  if (results.length === 0) {
    process.stderr.write("calibrate: no comparable input and cached value pairs\n");
    process.exitCode = 1;
  } else if (failed > 0) {
    process.exitCode = 1;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BaselineRowRaw = { _row: number; input: any; cached: any };

function calibrateCategory(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  baseline: any,
  category: string,
  results: CalibrationResult[],
  threshold: number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  computeFn: (row: BaselineRowRaw) => any,
  columnMap?: Array<[string, string]>,
): void {
  const rows = baseline[category] as BaselineRowRaw[] | undefined;
  if (!rows) return;

  for (const row of rows) {
    const computed = computeFn(row);
    if (!computed) continue;

    if (columnMap) {
      for (const [cnName, fieldKey] of columnMap) {
        const cachedVal = (row.cached as Record<string, unknown>)[cnName];
        if (typeof cachedVal !== "number") continue;
        const computedVal = (computed as Record<string, unknown>)[fieldKey];
        if (typeof computedVal !== "number") continue;

        const relErr = Math.abs(computedVal - cachedVal) / (Math.abs(cachedVal) + 1e-10);
        results.push({
          category, row: row._row, field: cnName,
          cached: cachedVal, computed: computedVal,
          relativeError: relErr, pass: relErr < threshold,
        });
      }
    } else {
      for (const [key, cachedVal] of Object.entries(row.cached as Record<string, unknown>)) {
        if (typeof cachedVal !== "number") continue;
        const computedVal = (computed as Record<string, unknown>)[key];
        if (typeof computedVal !== "number") continue;

        const relErr = Math.abs(computedVal - cachedVal) / (Math.abs(cachedVal) + 1e-10);
        results.push({
          category, row: row._row, field: key,
          cached: cachedVal, computed: computedVal,
          relativeError: relErr, pass: relErr < threshold,
        });
      }
    }
  }
}

// ─── calc command ───

function runCalc(args: string[]): void {
  const options = parseOptions(args);
  const category = args[0] as FormulaCategory | undefined;

  if (!category || !(category in FORMULA_REGISTRY)) {
    const categories = Object.keys(FORMULA_REGISTRY).join(", ");
    throw new Error(`Usage: calc <category> --input <file>\nCategories: ${categories}`);
  }

  const inputPath = requireOption(options.input, "--input");
  const absolutePath = path.resolve(process.cwd(), inputPath);
  const rawInput = JSON.parse(fs.readFileSync(absolutePath, "utf8")) as unknown;
  const inputs = Array.isArray(rawInput) ? rawInput : [rawInput];
  const compute = FORMULA_REGISTRY[category];

  const outputs = inputs.map((input, index) => {
    const result = compute(input as Record<string, unknown>);
    return { index, input, output: result };
  });

  emitJson({ category, count: outputs.length, results: outputs }, options.output);
}

// ─── solve command（逆问题：固定其余、求解 power 命中目标 DPS） ───

function runSolve(args: string[]): void {
  const options = parseOptions(args);
  const category = args[0];
  if (category !== "weapons") {
    throw new Error("Usage: solve weapons --input <fixed.json> [--metric balanceDPS|weightedDPS] [--target <dps>] [--output <file>]");
  }
  const inputPath = requireOption(options.input, "--input");
  const absolutePath = path.resolve(process.cwd(), inputPath);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fixed = JSON.parse(fs.readFileSync(absolutePath, "utf8")) as any;

  const metric = options.metric ?? "balanceDPS";
  if (metric !== "balanceDPS" && metric !== "weightedDPS") {
    throw new Error(`Unknown weapon solve metric ${metric}. Expected balanceDPS or weightedDPS.`);
  }
  if (metric === "weightedDPS") {
    if (options.target !== undefined) {
      throw new Error("--target is only supported with --metric balanceDPS. weightedDPS is recalculated for each power.");
    }
    const r = solveWeaponPowerForWeightedDPS(fixed);
    emitJson(r, options.output);
    return;
  }

  const target = options.target != null ? Number(options.target) : undefined;

  const r = solveWeaponPower(fixed, target);
  emitJson({
    solvedPower: Math.round(r.solvedPower),
    target: Math.round(r.target),
    averageDPS: Math.round(r.averageDPS),
    balanceDPS: Math.round(r.balanceDPS),
    weightedDPS: Math.round(r.output.weightedDPS),
    recommendedGoldPrice: r.output.recommendedGoldPrice,
    recommendedKPointPrice: r.output.recommendedKPointPrice,
    converged: r.converged,
  }, options.output);
}

// ─── balance-check command（校验门：重算 + 系数↔客观数据交叉校验） ───

function runBalanceCheck(args: string[]): void {
  const options = parseOptions(args);
  const projectConfigPath = resolveProjectConfigPath(options.project);
  const context = loadProjectContext(projectConfigPath);
  const repositoryRoot = path.dirname(path.dirname(context.resolvedDirs.items));
  const ledgerPath = resolveWeaponBalanceLedgerPath(options.ledger, repositoryRoot);
  const ledger = parseWeaponBalanceAuditLedgerFromXml(
    fs.readFileSync(ledgerPath, "utf8")
  );
  const ledgerByAuditRef = new Map(
    ledger.records.map((record) => [record.auditRef, record] as const)
  );
  const acquisitionIndex = buildWeaponAcquisitionIndex(repositoryRoot);
  const files = discoverXmlFiles(projectConfigPath).filter((file) =>
    /武器_.*\.xml$/.test(file.absolutePath)
  );
  const errors = checkListedWeaponBaseFireIntervals(context.resolvedDirs.items);
  const warnings: string[] = [];
  const checked: string[] = [];
  const auditRefJoinCounts = new Map<string, number>();
  const summaries: Array<Record<string, unknown>> = [];
  // 武器覆盖域 = 枪械文件（手枪/长枪）；武器_刀_* 归 melee 家族管辖
  const coverageFiles = files.filter((file) => /武器_(?:手枪|长枪)_.*\.xml$/.test(file.absolutePath));
  const coverageByFile: Array<Record<string, unknown>> = [];

  for (const file of files) {
    const base = path.basename(file.absolutePath);
    const fileSource = fs.readFileSync(file.absolutePath, "utf8");
    let parsedItems;
    try {
      parsedItems = parseWeaponBalanceItemsFromXml(fileSource);
    } catch (error) {
      errors.push(
        `${base}: balance parse failed: ${error instanceof Error ? error.message : String(error)}`
      );
      continue;
    }

    if (coverageFiles.includes(file)) {
      const coveredNames = new Set(parsedItems.map((item) => item.itemName));
      const uncovered: string[] = [];
      for (const block of fileSource.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/g)) {
        const nameMatch = block[0].match(/<name>([\s\S]*?)<\/name>/);
        const itemName = nameMatch?.[1]?.trim().replace(/&apos;/g, "'").replace(/&quot;/g, '"')
          .replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
        if (itemName && !coveredNames.has(itemName)) uncovered.push(itemName);
      }
      coverageByFile.push({
        file: base,
        totalItems: coveredNames.size + uncovered.length,
        coveredItems: coveredNames.size,
        uncoveredItems: uncovered
      });
      if (uncovered.length > 0) {
        errors.push(
          `${base}: coverage_gap: ${uncovered.length} weapon items lack <balance>/audit records: ${uncovered.join(", ")}`
        );
      }
    }

    for (const item of parsedItems) {
      const tag = `${base} / ${item.itemName} / ${item.profileKey}`;
      checked.push(`${item.itemName}/${item.profileKey}`);
      const auditRecord = ledgerByAuditRef.get(item.profile.auditRef);
      if (auditRecord) {
        auditRefJoinCounts.set(
          auditRecord.auditRef,
          (auditRefJoinCounts.get(auditRecord.auditRef) ?? 0) + 1
        );
      }
      const validation = validateWeaponBalanceRecord(item.record, {
        container: item.container,
        ledger,
        ...(auditRecord ? { auditRecord } : {}),
        itemName: item.itemName,
        profileKey: item.profileKey,
        digestInput: item.digestInput,
        currentInputDigest: item.currentInputDigest,
        currentSourceDigest: item.currentSourceDigest,
        runtimeInputs: item.runtimeInputs
      });
      const evidence = auditRecord
        ? validateWeaponBalanceEvidence(item.itemName, auditRecord, acquisitionIndex, item)
        : { displayEligible: false, issues: [] };
      const localErrors = [
        ...validation.issues.filter((issue) => issue.severity === "error"),
        ...evidence.issues.filter((issue) => issue.severity === "error")
      ];
      const localWarnings = [
        ...validation.issues.filter((issue) => issue.severity === "warning"),
        ...evidence.issues.filter((issue) => issue.severity === "warning")
      ];

      if (item.itemUse) {
        const expectedDualWield =
          item.itemUse === "手枪" || item.itemUse === "手枪2" ? 2 : 1;
        if (item.profile.dualWield !== expectedDualWield) {
          localErrors.push({
            severity: "error",
            code: "dual_wield_use_mismatch",
            path: `balance.profiles.${item.profileKey}.dualWield`,
            message: `dualWield=${item.profile.dualWield}, use=${item.itemUse}, expected ${expectedDualWield}`
          });
        }
      }

      errors.push(...localErrors.map((issue) => `${tag}: ${issue.code}: ${issue.message}`));
      warnings.push(
        ...localWarnings.map((issue) => `${tag}: ${issue.code}: ${issue.message}`)
      );

      const metrics = validation.metrics;
      summaries.push({
        file: base,
        itemName: item.itemName,
        profileKey: item.profileKey,
        schemaVersion: item.container.schemaVersion,
        auditStatus: item.profile.status,
        declaredDisplayEligible: item.profile.displayEligible,
        displayEligible:
          validation.displayEligible && evidence.displayEligible && localErrors.length === 0,
        auditRef: item.profile.auditRef,
        storedInputDigest: item.profile.inputDigest,
        currentInputDigest: item.currentInputDigest,
        storedSourceDigest: auditRecord?.sourceDigest ?? null,
        currentSourceDigest: item.currentSourceDigest,
        averageDPS: metrics?.averageDPS ?? null,
        weightedDPS: metrics?.weightedDPS ?? null,
        signedResidual: metrics?.residualRatio ?? null,
        signedResidualPercent:
          metrics === undefined ? null : metrics.residualRatio * 100,
        calibrationMetrics:
          metrics === undefined
            ? null
            : `averageDPS=${metrics.averageDPS.toFixed(2)}，weightedDPS=${metrics.weightedDPS.toFixed(2)}，残差=${(metrics.residualRatio * 100).toFixed(2)}%`,
        issueCodes: [...localErrors, ...localWarnings].map((issue) => issue.code)
      });
    }
  }

  for (const record of ledger.records) {
    const joinCount = auditRefJoinCounts.get(record.auditRef) ?? 0;
    if (joinCount === 0) {
      errors.push(
        `weaponBalanceAudit / ${record.auditRef}: orphan_ledger_record: no strict v1 weapon profile joined ${record.itemName}/${record.profileKey}`
      );
    } else if (joinCount > 1) {
      errors.push(
        `weaponBalanceAudit / ${record.auditRef}: duplicate_runtime_audit_join: expected exactly one runtime profile, joined ${joinCount}`
      );
    }
  }

  emitJson(
    {
      checkedCount: checked.length,
      checked,
      ledger: path.relative(repositoryRoot, ledgerPath).split(path.sep).join("/"),
      displayEligibleCount: summaries.filter(
        (summary) => summary.displayEligible === true
      ).length,
      coverage: {
        domainFiles: coverageFiles.map((file) => path.basename(file.absolutePath)),
        uncoveredItemCount: coverageByFile.reduce(
          (total, entry) => total + (entry.uncoveredItems as string[]).length,
          0
        ),
        files: coverageByFile
      },
      summaries,
      failures: errors,
      warnings,
      ok: errors.length === 0
    },
    options.output
  );
  if (errors.length) process.exitCode = 1;
}

function checkListedWeaponBaseFireIntervals(itemsDirectory: string): string[] {
  const list = loadXmlDocument(path.join(itemsDirectory, "list.xml"));
  const root = list.findNode("root");
  const entries = root ? list.childrenNamed(root, "items") : [];
  if (entries.length === 0) throw new Error("Item manifest list.xml has no <items> entries");
  return entries.flatMap((entry) => {
    const filename = list.leafText(entry);
    if (!filename || path.basename(filename) !== filename || !filename.endsWith(".xml")) {
      throw new Error(`Invalid item manifest entry: ${filename ?? "(empty)"}`);
    }
    return checkWeaponBaseFireIntervals(
      fs.readFileSync(path.join(itemsDirectory, filename), "utf8"),
      filename
    );
  });
}

// ─── balance-sync command（ledger 真源 → runtime profile + digest） ───

function runBalanceSync(args: string[]): void {
  const options = parseOptions(args);
  const projectConfigPath = resolveProjectConfigPath(options.project);
  const context = loadProjectContext(projectConfigPath);
  const repositoryRoot = path.dirname(path.dirname(context.resolvedDirs.items));
  const ledgerPath = resolveWeaponBalanceLedgerPath(options.ledger, repositoryRoot);
  const ledgerSource = fs.readFileSync(ledgerPath, "utf8");
  const ledger = parseWeaponBalanceAuditLedgerFromXml(ledgerSource);
  const files = discoverXmlFiles(projectConfigPath).filter((file) =>
    /武器_.*\.xml$/.test(file.absolutePath)
  );
  const allPlans: ReturnType<typeof applyWeaponBalanceSyncPlansToXml>["plans"] = [];
  const pendingWrites = new Map<string, string>();
  const proposedProfiles: Array<{
    file: string;
    item: ReturnType<typeof parseWeaponBalanceItemsFromXml>[number];
  }> = [];
  const fileSummaries: Array<Record<string, unknown>> = [];

  for (const file of files) {
    const original = fs.readFileSync(file.absolutePath, "utf8");
    const expectedPlans = buildWeaponBalanceSyncPlansFromXml(original, ledger);
    const applied = applyWeaponBalanceSyncPlansToXml(original, ledger);
    const expectedSignatures = expectedPlans.map(syncPlanSignature);
    const appliedSignatures = applied.plans.map(syncPlanSignature);
    if (JSON.stringify(expectedSignatures) !== JSON.stringify(appliedSignatures)) {
      throw new Error(
        `${path.basename(file.absolutePath)}: text patcher did not cover the same item/profile set as structural discovery`
      );
    }
    if (applied.plans.length === 0) continue;
    allPlans.push(...applied.plans);

    // 写盘前必须能以严格 v1 反向解析，且 profile 数量与计划一致。
    let parsedAfter;
    try {
      parsedAfter = parseWeaponBalanceItemsFromXml(applied.source);
    } catch (error) {
      throw new Error(
        `${path.basename(file.absolutePath)}: strict post-sync parse failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    const expectedProfileCount = applied.plans.reduce(
      (sum, plan) => sum + plan.profileKeys.length,
      0
    );
    if (parsedAfter.length !== expectedProfileCount) {
      throw new Error(
        `${path.basename(file.absolutePath)}: sync verification parsed ${parsedAfter.length} profiles, expected ${expectedProfileCount}`
      );
    }
    proposedProfiles.push(
      ...parsedAfter.map((item) => ({ file: path.basename(file.absolutePath), item }))
    );

    if (applied.source !== original) pendingWrites.set(file.absolutePath, applied.source);
    fileSummaries.push({
      file: path.basename(file.absolutePath),
      changed: applied.source !== original,
      items: applied.plans.map((plan) => ({
        itemName: plan.itemName,
        profileKeys: plan.profileKeys,
        inSync: plan.inSync,
        differences: plan.differences,
        proposedBalanceXml: plan.inSync ? null : plan.balanceXml
      }))
    });
  }

  assertWeaponBalanceSyncCoverage(ledger, allPlans);

  const updatedLedger = mergeWeaponBalanceSyncPlanIntoLedger(ledger, allPlans);
  const updatedByAuditRef = new Map(
    updatedLedger.records.map((record) => [record.auditRef, record] as const)
  );
  const acquisitionIndex = buildWeaponAcquisitionIndex(repositoryRoot);
  const proposedErrors: string[] = [];
  for (const proposed of proposedProfiles) {
    const item = proposed.item;
    const auditRecord = updatedByAuditRef.get(item.profile.auditRef);
    const validation = validateWeaponBalanceRecord(item.profile, {
      container: item.container,
      ledger: updatedLedger,
      ...(auditRecord ? { auditRecord } : {}),
      itemName: item.itemName,
      profileKey: item.profileKey,
      digestInput: item.digestInput,
      currentInputDigest: item.currentInputDigest,
      currentSourceDigest: item.currentSourceDigest,
      runtimeInputs: item.runtimeInputs
    });
    const tag = `${proposed.file} / ${item.itemName} / ${item.profileKey}`;
    proposedErrors.push(
      ...validation.issues
        .filter((issue) => issue.severity === "error")
        .map((issue) => `${tag}: ${issue.code}: ${issue.message}`)
    );
    if (auditRecord) {
      const evidence = validateWeaponBalanceEvidence(
        item.itemName,
        auditRecord,
        acquisitionIndex,
        item
      );
      proposedErrors.push(
        ...evidence.issues
          .filter((issue) => issue.severity === "error")
          .map((issue) => `${tag}: ${issue.code}: ${issue.message}`)
      );
    }
    if (item.itemUse) {
      const expectedDualWield =
        item.itemUse === "手枪" || item.itemUse === "手枪2" ? 2 : 1;
      if (item.profile.dualWield !== expectedDualWield) {
        proposedErrors.push(
          `${tag}: dual_wield_use_mismatch: dualWield=${item.profile.dualWield}, use=${item.itemUse}, expected ${expectedDualWield}`
        );
      }
    }
  }
  if (proposedErrors.length > 0) {
    throw new Error(
      `balance-sync proposed state failed strict validation (${proposedErrors.length}):\n${proposedErrors.join("\n")}`
    );
  }
  const updatedLedgerSource = serializeWeaponBalanceAuditLedgerXml(updatedLedger);
  const ledgerSemanticChanged = allPlans.some((plan) =>
    plan.differences.some((difference) => difference.startsWith("ledger digest drift:"))
  );
  const outOfSync = allPlans.some((plan) => !plan.inSync);

  if (options.write) {
    for (const [target, contents] of pendingWrites) atomicWriteTextFile(target, contents);
    if (ledgerSemanticChanged || updatedLedgerSource !== ledgerSource) {
      atomicWriteTextFile(ledgerPath, updatedLedgerSource);
    }
  }

  emitJson(
    {
      mode: options.write ? "write" : "check",
      ledger: path.relative(repositoryRoot, ledgerPath).split(path.sep).join("/"),
      checkedItemCount: allPlans.length,
      checkedProfileCount: allPlans.reduce(
        (sum, plan) => sum + plan.profileKeys.length,
        0
      ),
      changedFileCount: pendingWrites.size,
      ledgerDigestChanged: ledgerSemanticChanged,
      files: fileSummaries,
      ok: options.write || !outOfSync
    },
    options.output
  );
  if (!options.write && outOfSync) process.exitCode = 1;
}

function syncPlanSignature(plan: {
  itemName: string;
  profileKeys: string[];
}): string {
  return `${plan.itemName}\u0000${plan.profileKeys.join("\u0000")}`;
}

function resolveWeaponBalanceLedgerPath(
  option: string | undefined,
  repositoryRoot: string
): string {
  return option
    ? path.resolve(process.cwd(), option)
    : path.join(repositoryRoot, ...DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER.split("/"));
}

function atomicWriteTextFile(target: string, contents: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.balance-sync-${process.pid}-${Date.now()}.tmp`
  );
  try {
    fs.writeFileSync(temp, contents, "utf8");
    fs.renameSync(temp, target);
  } finally {
    if (fs.existsSync(temp)) fs.rmSync(temp, { force: true });
  }
}

// ─── query command ───

type BaselineCategory = "weapons" | "armor" | "melee" | "explosives" | "potions" | "monsters";

const BASELINE_CATEGORIES: Record<BaselineCategory, {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  compute: (row: BaselineRowRaw) => any;
  nameField: string;
  columnMap: Array<[string, string]>;
}> = {
  weapons: {
    compute: (row) => {
      const inp = row.input;
      if (inp["子弹威力"] == null) return undefined;
      return computeWeaponRow({
        level: inp["限制等级"], bulletPower: inp["子弹威力"], shootInterval: inp["射击间隔"],
        magSize: inp["弹容量"], magPrice: inp["弹夹价格"], weight: inp["重量"],
        dualWieldFactor: inp["双枪系数"], pierceFactor: inp["穿刺系数"],
        damageTypeFactor: inp["伤害类型系数"], shotgunValue: inp["霰弹值"],
        impact: inp["冲击力"], extraWeightLayers: inp["额外加权层数"],
      });
    },
    nameField: "具体武器",
    columnMap: [
      ["伤害加成", "damageBonus"], ["剧毒", "poison"], ["单段伤害", "singleShotDamage"],
      ["周期伤害", "cycleDamage"], ["平均dps", "averageDPS"], ["平衡dps", "balanceDPS"],
      ["加权dps", "weightedDPS"], ["推荐金币价格", "recommendedGoldPrice"], ["推荐K点价格", "recommendedKPointPrice"],
    ],
  },
  armor: {
    compute: (row) => {
      const inp = row.input;
      if (inp["防御"] == null) return undefined;
      const t = String(inp["类型"] ?? "");
      const name = String(inp["具体装备"] ?? "");
      const type = t.includes("手套") ? "glove" as const
        : (t === "项链" || name.includes("项链")) ? "necklace" as const
        : "standard" as const;
      return computeArmorRow({
        level: inp["限制等级"], defence: inp["防御"], hp: inp["HP"], mp: inp["MP"],
        damageBonus: inp["伤害加成"], weaponBonus: inp["刀/枪总加成"],
        weight: inp["重量"], punchBonus: inp["空手加成"],
        magicDefence: inp["法抗"], extraWeightLayers: inp["额外加权层数"], type,
      });
    },
    nameField: "具体装备",
    columnMap: [
      ["当前总分", "currentScore"], ["平衡总分", "balanceScore"],
      ["加权总分", "weightedScore"], ["法抗均值上限", "magicDefAvgCap"],
      ["推荐金币价格", "recommendedGoldPrice"], ["推荐K点价格", "recommendedKPointPrice"],
    ],
  },
  melee: {
    compute: (row) => {
      const inp = row.input;
      if (typeof inp["限制等级"] !== "number") return undefined;
      return computeMeleeRow({
        level: inp["限制等级"], weight: inp["重量"],
        damageTypeFactor: inp["伤害类型系数"], weightLayers: inp["加权层数"],
      });
    },
    nameField: "C",
    columnMap: [
      ["推荐锋利度", "recommendedSharpness"],
      ["推荐金币价格", "recommendedGoldPrice"], ["推荐K点价格", "recommendedKPointPrice"],
    ],
  },
  explosives: {
    compute: (row) => {
      const inp = row.input;
      if (typeof inp["弹夹价格"] !== "number" || row._row > 10) return undefined;
      return computeExplosivesRow({
        magPrice: inp["弹夹价格"], magSize: inp["弹容量"],
        level: inp["限制等级"], weightLayers: inp["加权层级"] ?? 0,
      });
    },
    nameField: "C",
    columnMap: [
      ["推荐单发威力", "recommendedPower"],
      ["推荐金币价格", "recommendedGoldPrice"], ["推荐K点价格", "recommendedKPointPrice"],
    ],
  },
  potions: {
    compute: (row) => {
      const inp = row.input;
      const cached = row.cached;
      if (typeof inp["玩家等级"] !== "number") return undefined;
      return computePotionRow({
        hp: cached["hp"] ?? 0, mp: cached["mp"] ?? 0,
        sustainFrames: cached["缓释持续帧"] ?? 0,
        playerLevel: inp["玩家等级"], isGroup: inp["是否群体"] ?? 0,
        purifyValue: inp["净化值"] ?? 0, toxicity: inp["剧毒性"] ?? 0,
        buffHp: inp["buff-hp"] ?? 0, buffMp: inp["buff-mp"] ?? 0,
        buffDefence: inp["buff-防御"] ?? 0, buffMagicResist: inp["buff-魔抗"] ?? 0,
        buffDamage: inp["buff-伤害"] ?? 0, buffPunch: inp["buff-空手"] ?? 0,
        buffSpeed: inp["buff-速度"] ?? 0, buffDuration: inp["buff-持续帧"] ?? 0,
      });
    },
    nameField: "C",
    columnMap: [
      ["恢复药强度", "recoveryStrength"], ["当前数值", "currentValue"],
      ["数值上限", "valueCap"], ["推荐价格", "recommendedPrice"],
    ],
  },
  monsters: {
    compute: (row) => {
      const inp = row.input;
      if (typeof inp["阶段"] !== "number" || typeof inp["档次系数"] !== "number") return undefined;
      return computeMonsterRow({
        stage: inp["阶段"], tierFactor: inp["档次系数"], growthFactor: inp["成长系数"],
        atkSpeedFactor: inp["攻速系数"], atkMultiplier: inp["攻击倍率"],
        segmentFactor: inp["段数系数"], speedFactor: inp["速度系数"],
        highAtkFactor: inp["高攻低血防系数"], superArmorFactor: inp["霸体系数"],
        highDefFactor: inp["高防低血系数"],
      }, "v1");
    },
    nameField: "C",
    columnMap: [
      ["空手攻击MIN", "atkMin"], ["空手攻击MAX", "atkMax"],
      ["HP最小值", "hpMin"], ["HP最大值", "hpMax"],
      ["金币价格", "goldPrice"], ["K点价格", "kPointPrice"],
    ],
  },
};

function runQuery(args: string[]): void {
  const options = parseOptions(args);
  const category = args[0] as BaselineCategory | undefined;

  if (!category || !(category in BASELINE_CATEGORIES)) {
    const cats = Object.keys(BASELINE_CATEGORIES).join(", ");
    throw new Error(`Usage: query <category> --input <baseline.json> [--filter <expr>] [--sort <field>] [--limit <n>]\nCategories: ${cats}`);
  }

  const baselinePath = requireOption(options.input, "--input");
  const absolutePath = path.resolve(process.cwd(), baselinePath);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawBaseline = JSON.parse(fs.readFileSync(absolutePath, "utf8")) as any;
  const config = BASELINE_CATEGORIES[category];
  const rows = rawBaseline[category] as BaselineRowRaw[] | undefined;
  if (!rows) {
    emitJson({ category, count: 0, items: [] }, options.output);
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let items: Array<{ row: number; name: string; computed: any }> = [];
  for (const row of rows) {
    const computed = config.compute(row);
    if (!computed) continue;
    const name = String(row.input[config.nameField] ?? `row${row._row}`);
    items.push({ row: row._row, name, computed });
  }

  // Filter: --filter "field>value" or "field<value" or "field=value"
  if (options.filter) {
    const m = options.filter.match(/^(\w+)([><=!]+)(.+)$/);
    if (m) {
      const [, field, op, rawVal] = m as unknown as [string, string, string, string];
      const val = parseFloat(rawVal);
      items = items.filter((item) => {
        const v = (item.computed as Record<string, unknown>)[field];
        if (typeof v !== "number") return false;
        switch (op) {
          case ">": return v > val;
          case ">=": return v >= val;
          case "<": return v < val;
          case "<=": return v <= val;
          case "=": case "==": return Math.abs(v - val) < 1e-10;
          case "!=": return Math.abs(v - val) >= 1e-10;
          default: return true;
        }
      });
    }
  }

  // Sort: --sort "field" or "--sort -field" (descending)
  if (options.sort) {
    const desc = options.sort.startsWith("-");
    const sortField = desc ? options.sort.slice(1) : options.sort;
    items.sort((a, b) => {
      const va = (a.computed as Record<string, unknown>)[sortField];
      const vb = (b.computed as Record<string, unknown>)[sortField];
      if (typeof va !== "number" || typeof vb !== "number") return 0;
      return desc ? vb - va : va - vb;
    });
  }

  // Limit
  if (options.limit && options.limit > 0) {
    items = items.slice(0, options.limit);
  }

  // Build summary with column map for readable output
  const output = items.map((item) => {
    const summary: Record<string, unknown> = { row: item.row, name: item.name };
    for (const [cnName, fieldKey] of config.columnMap) {
      summary[cnName] = (item.computed as Record<string, unknown>)[fieldKey];
    }
    return summary;
  });

  emitJson({ category, count: output.length, items: output }, options.output);
}

// ─── diff command ───

function runDiff(args: string[]): void {
  const options = parseOptions(args);
  const category = args[0] as BaselineCategory | undefined;

  if (!category || !(category in BASELINE_CATEGORIES)) {
    const cats = Object.keys(BASELINE_CATEGORIES).join(", ");
    throw new Error(`Usage: diff <category> --input <baseline1.json> --input2 <baseline2.json>\nCategories: ${cats}`);
  }

  const path1 = path.resolve(process.cwd(), requireOption(options.input, "--input"));
  const path2 = path.resolve(process.cwd(), requireOption(options.input2, "--input2"));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseline1 = JSON.parse(fs.readFileSync(path1, "utf8")) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseline2 = JSON.parse(fs.readFileSync(path2, "utf8")) as any;

  const config = BASELINE_CATEGORIES[category];
  const rows1 = (baseline1[category] as BaselineRowRaw[] | undefined) ?? [];
  const rows2 = (baseline2[category] as BaselineRowRaw[] | undefined) ?? [];

  // Build index by row number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const map1 = new Map<number, any>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const map2 = new Map<number, any>();

  for (const row of rows1) {
    const computed = config.compute(row);
    if (computed) map1.set(row._row, { name: String(row.input[config.nameField] ?? `row${row._row}`), computed });
  }
  for (const row of rows2) {
    const computed = config.compute(row);
    if (computed) map2.set(row._row, { name: String(row.input[config.nameField] ?? `row${row._row}`), computed });
  }

  const allRows = new Set([...map1.keys(), ...map2.keys()]);
  const diffs: Array<{
    row: number;
    name: string;
    changes: Array<{ field: string; before: number | null; after: number | null; delta: number | null; relChange: number | null }>;
  }> = [];

  for (const rowNum of [...allRows].sort((a, b) => a - b)) {
    const entry1 = map1.get(rowNum);
    const entry2 = map2.get(rowNum);
    if (!entry1 && !entry2) continue;

    const name = (entry2 ?? entry1).name as string;
    const changes: Array<{ field: string; before: number | null; after: number | null; delta: number | null; relChange: number | null }> = [];

    for (const [cnName, fieldKey] of config.columnMap) {
      const v1 = entry1 ? (entry1.computed as Record<string, unknown>)[fieldKey] : undefined;
      const v2 = entry2 ? (entry2.computed as Record<string, unknown>)[fieldKey] : undefined;
      const n1 = typeof v1 === "number" ? v1 : null;
      const n2 = typeof v2 === "number" ? v2 : null;
      if (n1 === null && n2 === null) continue;
      if (n1 !== null && n2 !== null && Math.abs(n1 - n2) < 1e-10) continue;

      const delta = n1 !== null && n2 !== null ? n2 - n1 : null;
      const relChange = n1 !== null && n2 !== null && Math.abs(n1) > 1e-10 ? (n2 - n1) / n1 : null;
      changes.push({ field: cnName, before: n1, after: n2, delta, relChange });
    }

    if (changes.length > 0) {
      diffs.push({ row: rowNum, name, changes });
    }
  }

  emitJson({
    category,
    input1: path1,
    input2: path2,
    changedItems: diffs.length,
    diffs,
  }, options.output);
}

// ─── validate command ───

interface ValidationIssue {
  row: number;
  name: string;
  field: string;
  value: number;
  threshold: number;
  severity: "warning" | "error";
  message: string;
}

function runValidate(args: string[]): void {
  const options = parseOptions(args);
  const baselinePath = requireOption(options.input, "--input");
  const absolutePath = path.resolve(process.cwd(), baselinePath);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawBaseline = JSON.parse(fs.readFileSync(absolutePath, "utf8")) as any;

  const issues: ValidationIssue[] = [];

  // Validate armor: currentScore should not exceed weightedScore by more than 20%
  validateArmorBalance(rawBaseline, issues);

  // Validate weapons: check for extreme DPS outliers
  validateWeaponBalance(rawBaseline, issues);

  // Validate potions: currentValue should not exceed valueCap
  validatePotionBalance(rawBaseline, issues);

  const errors = issues.filter(i => i.severity === "error").length;
  const warnings = issues.filter(i => i.severity === "warning").length;

  emitJson({
    summary: { total: issues.length, errors, warnings },
    issues,
  }, options.output);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function validateArmorBalance(baseline: any, issues: ValidationIssue[]): void {
  const rows = baseline.armor as BaselineRowRaw[] | undefined;
  if (!rows) return;
  const config = BASELINE_CATEGORIES.armor;

  for (const row of rows) {
    const computed = config.compute(row);
    if (!computed) continue;
    const name = String(row.input[config.nameField] ?? `row${row._row}`);
    const current = computed.currentScore as number;
    const weighted = computed.weightedScore as number;

    if (weighted > 0 && current > weighted * 1.2) {
      issues.push({
        row: row._row, name, field: "currentScore",
        value: current, threshold: weighted * 1.2,
        severity: "warning",
        message: `当前总分(${current.toFixed(1)})超出加权总分(${weighted.toFixed(1)})的120%`,
      });
    }
    if (weighted > 0 && current > weighted * 1.5) {
      issues.push({
        row: row._row, name, field: "currentScore",
        value: current, threshold: weighted * 1.5,
        severity: "error",
        message: `当前总分(${current.toFixed(1)})严重超出加权总分(${weighted.toFixed(1)})的150%`,
      });
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function validateWeaponBalance(baseline: any, issues: ValidationIssue[]): void {
  const rows = baseline.weapons as BaselineRowRaw[] | undefined;
  if (!rows) return;
  const config = BASELINE_CATEGORIES.weapons;

  for (const row of rows) {
    const computed = config.compute(row);
    if (!computed) continue;
    const name = String(row.input[config.nameField] ?? `row${row._row}`);
    const avg = computed.averageDPS as number;
    const balance = computed.balanceDPS as number;

    if (balance > 0 && avg > balance * 1.3) {
      issues.push({
        row: row._row, name, field: "averageDPS",
        value: avg, threshold: balance * 1.3,
        severity: "warning",
        message: `平均DPS(${avg.toFixed(1)})超出平衡DPS(${balance.toFixed(1)})的130%`,
      });
    }
    if (balance > 0 && avg < balance * 0.5) {
      issues.push({
        row: row._row, name, field: "averageDPS",
        value: avg, threshold: balance * 0.5,
        severity: "warning",
        message: `平均DPS(${avg.toFixed(1)})低于平衡DPS(${balance.toFixed(1)})的50%`,
      });
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function validatePotionBalance(baseline: any, issues: ValidationIssue[]): void {
  const rows = baseline.potions as BaselineRowRaw[] | undefined;
  if (!rows) return;
  const config = BASELINE_CATEGORIES.potions;

  for (const row of rows) {
    const computed = config.compute(row);
    if (!computed) continue;
    const name = String(row.input[config.nameField] ?? `row${row._row}`);
    const current = computed.currentValue as number;
    const cap = computed.valueCap as number;

    if (cap > 0 && current > cap * 1.1) {
      issues.push({
        row: row._row, name, field: "currentValue",
        value: current, threshold: cap * 1.1,
        severity: "warning",
        message: `当前数值(${current.toFixed(1)})超出数值上限(${cap.toFixed(1)})的110%`,
      });
    }
  }
}

// ─── import-excel command ───

/** Sheet name → baseline category mapping */
const SHEET_CATEGORY_MAP: Record<string, BaselineCategory> = {
  "枪械": "weapons", "武器": "weapons", "weapons": "weapons",
  "防具": "armor", "armor": "armor",
  "近战": "melee", "melee": "melee",
  "爆炸类": "explosives", "explosives": "explosives",
  "药剂": "potions", "potions": "potions",
  "怪物": "monsters", "monsters": "monsters",
};

function runImportExcel(args: string[]): void {
  const options = parseOptions(args);
  const inputPath = requireOption(options.input, "--input");
  const absolutePath = path.resolve(process.cwd(), inputPath);

  const workbook = XLSX.readFile(absolutePath);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseline: Record<string, any[]> = {};
  let totalRows = 0;

  for (const sheetName of workbook.SheetNames) {
    const category = SHEET_CATEGORY_MAP[sheetName] ?? sheetName.toLowerCase();
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const jsonRows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet);
    if (jsonRows.length === 0) continue;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows: any[] = [];
    for (let i = 0; i < jsonRows.length; i++) {
      const raw = jsonRows[i]!;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const input: Record<string, any> = {};
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cached: Record<string, any> = {};

      // Columns prefixed with "cached:" go to cached, else input
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (key.startsWith("cached:")) {
          cached[key.slice(7)] = value;
        } else if (key === "_row") {
          // preserve _row if in the sheet
        } else {
          input[key] = value;
        }
      }

      rows.push({
        _row: typeof raw["_row"] === "number" ? raw["_row"] : i + 2,
        input,
        cached,
      });
    }

    baseline[category] = rows;
    totalRows += rows.length;
  }

  process.stderr.write(
    `Imported ${totalRows} rows from ${Object.keys(baseline).length} sheets\n`
  );

  emitJson(baseline, options.output);
}

// ─── export command ───

function runExport(args: string[]): void {
  const options = parseOptions(args);
  const inputPath = requireOption(options.input, "--input");
  const absolutePath = path.resolve(process.cwd(), inputPath);
  const outputPath = requireOption(options.output, "--output");
  const absoluteOutput = path.resolve(process.cwd(), outputPath);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawBaseline = JSON.parse(fs.readFileSync(absolutePath, "utf8")) as Record<string, any[]>;

  const ext = path.extname(absoluteOutput).toLowerCase();

  if (ext === ".csv") {
    exportCsv(rawBaseline, absoluteOutput);
  } else {
    exportExcel(rawBaseline, absoluteOutput);
  }

  process.stdout.write(`${absoluteOutput}\n`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function flattenBaselineRow(row: any): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const flat: Record<string, any> = { _row: row._row };
  if (row.input) {
    for (const [k, v] of Object.entries(row.input)) {
      flat[k] = v;
    }
  }
  if (row.cached) {
    for (const [k, v] of Object.entries(row.cached)) {
      flat[`cached:${k}`] = v;
    }
  }
  return flat;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function exportExcel(baseline: Record<string, any[]>, outputPath: string): void {
  const workbook = XLSX.utils.book_new();
  let totalRows = 0;

  for (const [category, rows] of Object.entries(baseline)) {
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const flatRows = rows.map(flattenBaselineRow);
    const sheet = XLSX.utils.json_to_sheet(flatRows);
    XLSX.utils.book_append_sheet(workbook, sheet, category);
    totalRows += rows.length;
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  XLSX.writeFile(workbook, outputPath);
  process.stderr.write(`Exported ${totalRows} rows to Excel\n`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function exportCsv(baseline: Record<string, any[]>, outputPath: string): void {
  // For CSV, concatenate all categories with an extra "category" column
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allRows: Record<string, any>[] = [];

  for (const [category, rows] of Object.entries(baseline)) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      allRows.push({ category, ...flattenBaselineRow(row) });
    }
  }

  const sheet = XLSX.utils.json_to_sheet(allRows);
  const csv = XLSX.utils.sheet_to_csv(sheet);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, csv, "utf8");
  process.stderr.write(`Exported ${allRows.length} rows to CSV\n`);
}

function printHelp(): void {
  process.stdout.write(
    [
      "CF7 Balance Tool CLI",
      "",
      "Commands:",
      "  project scan [--project <file>] [--output <file>]",
      "  project fields [--project <file>] [--output <file>]",
      "  project roundtrip-check [--project <file>] [--output <file>]",
      "  project batch-preview --input <file> [--project <file>] [--output <file>] [--output-dir <dir>] [--in-place]",
      "  project batch-set --input <file> [--project <file>] [--output <file>] (--output-dir <dir> | --in-place)",
      "  xml get --file <file> --path <xmlPath> [--attr <name>] [--output <file>]",
      "  xml set --file <file> --path <xmlPath> --value <value> [--attr <name>] [--output <file>] [--in-place]",
      "  calibrate --input <baseline.json> [--output <file>]",
      "  calc <category> --input <file> [--output <file>]",
      "  query <category> --input <baseline.json> [--filter <expr>] [--sort <field>] [--limit <n>] [--output <file>]",
      "  diff <category> --input <baseline1.json> --input2 <baseline2.json> [--output <file>]",
      "  validate --input <baseline.json> [--output <file>]",
      "  import-excel --input <file.xlsx> [--output <baseline.json>]",
      "  export --input <baseline.json> --output <file.xlsx|file.csv>",
      "  solve weapons --input <fixed.json> [--metric balanceDPS] [--target <dps>] [--output <file>]",
      "  solve weapons --input <fixed.json> --metric weightedDPS [--output <file>]",
      "  balance-check [--project <file>] [--output <file>]",
      "  balance-sync [--project <file>] [--ledger <file>] [--write] [--output <file>]",
      "",
      "Formula categories (calc): weapons, armor, melee, explosives, potions, monsters,",
      "  physicalDamage, magicDamage, weaponPrice, armorPrice, synthesis, dungeonRewards",
      "",
      "Baseline categories (query/diff): weapons, armor, melee, explosives, potions, monsters",
      "",
      "Filter examples: --filter 'averageDPS>2000' --sort '-averageDPS' --limit 10",
    ].join("\n")
  );
}

// ─── changelog ───

interface ChangelogEntry {
  timestamp: string;
  action: string;
  inputFile: string;
  summary: Record<string, unknown>;
  outputDir: string | null;
}

function appendChangelog(changelogPath: string, entry: Omit<ChangelogEntry, "timestamp">): void {
  const record: ChangelogEntry = {
    timestamp: new Date().toISOString(),
    ...entry,
  };
  fs.mkdirSync(path.dirname(changelogPath), { recursive: true });
  fs.appendFileSync(changelogPath, JSON.stringify(record) + "\n", "utf8");
}

main();
