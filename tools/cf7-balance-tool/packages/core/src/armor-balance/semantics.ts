import type { ArmorType } from "../formulas/armor.js";

/**
 * 与 AS2 运行时 MagicDamageTypes.as 及 DressupInitializer.as#L1020-L1027 一致的 8 种魔法伤害属性。
 * 装备上正向 `<全属性>` 会在运行时加到这 8 项中；计分与单项上限复核据此展开，避免 1× vs 8× 语义漏洞。
 */
export const ARMOR_MAGIC_DAMAGE_TYPES = [
  "基础",
  "电",
  "热",
  "冷",
  "波",
  "蚀",
  "毒",
  "冲"
] as const;

export type ArmorMagicDamageType = (typeof ARMOR_MAGIC_DAMAGE_TYPES)[number];

export const ALL_ATTRIBUTE_MAGIC_DEFENCE_KEY = "全属性";

/** 工作簿「防具」C31：全属性抗性上下身各 15 点封顶。 */
export const ALL_ATTRIBUTE_MAGIC_DEFENCE_CAP = 15;

export const ALL_ATTRIBUTE_ALLOWED_USES: ReadonlySet<string> = new Set([
  "上装装备",
  "下装装备"
]);

const STANDARD_ARMOR_USES: ReadonlySet<string> = new Set([
  "头部装备",
  "上装装备",
  "下装装备",
  "脚部装备"
]);

/**
 * 按物品 `<use>` 派生工作簿「防具」页公式类别：
 * - 手部装备 → glove（空手免除 0.5Q 惩罚；伤害/刀枪偏科阈值放宽至 0.7Q / 0.3Q，对齐 D12 与 R15）
 * - 颈部装备 → necklace（平衡总分不含重量，法抗上限为 0，对齐 R17-R18）
 * - 头/上装/下装/脚部 → standard
 */
export function resolveArmorType(use: string, field = "use"): ArmorType {
  const normalized = use.trim();
  if (normalized === "手部装备") return "glove";
  if (normalized === "颈部装备") return "necklace";
  if (STANDARD_ARMOR_USES.has(normalized)) return "standard";
  throw new Error(`${field}: 不支持的防具部位 "${normalized}"`);
}

export interface ArmorMagicDefenceBreakdown {
  /** XML 原始魔抗条目（不含 #text） */
  rawEntries: Record<string, number>;
  /** 原始 `<全属性>` 数值（缺失时为 0） */
  allAttributeValue: number;
  /**
   * 展开后的有效单项抗性：
   * - 正向 `<全属性>` 叠加到 8 种常规魔法伤害属性；
   * - 负向 `<全属性>` 运行时不展开（DressupInitializer 仅判断 > 0），保留原值供审计与门禁识别。
   */
  effectiveByType: Record<string, number>;
  /** 合并计入当前总分的线性法抗分数（对齐防具!C31“分数合并计算”） */
  totalScore: number;
  /** 单项有效正向法抗最大值（无正向抗性时为 0） */
  maxSingleEffective: number;
  /** 达到 maxSingleEffective 的属性键（无正向抗性时为 undefined） */
  maxSingleKey: string | undefined;
}

export function parseArmorMagicDefence(
  value: unknown,
  field: string
): ArmorMagicDefenceBreakdown {
  if (value === undefined || value === null || value === "") {
    return {
      rawEntries: {},
      allAttributeValue: 0,
      effectiveByType: {},
      totalScore: 0,
      maxSingleEffective: 0,
      maxSingleKey: undefined
    };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${field}: 需要对象`);
  }

  const rawEntries: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (key === "#text") continue;
    rawEntries[key] = readOptionalFiniteNumber(raw, `${field}.${key}`);
  }

  const allAttributeValue = rawEntries[ALL_ATTRIBUTE_MAGIC_DEFENCE_KEY] ?? 0;
  const effectiveByType: Record<string, number> = {};

  for (const [key, amount] of Object.entries(rawEntries)) {
    if (key === ALL_ATTRIBUTE_MAGIC_DEFENCE_KEY) continue;
    effectiveByType[key] = amount;
  }

  if (allAttributeValue > 0) {
    for (const damageType of ARMOR_MAGIC_DAMAGE_TYPES) {
      effectiveByType[damageType] =
        (effectiveByType[damageType] ?? 0) + allAttributeValue;
    }
  }

  let totalScore = 0;
  let maxSingleEffective = 0;
  let maxSingleKey: string | undefined;

  for (const [key, amount] of Object.entries(effectiveByType)) {
    totalScore += amount;
    if (amount > maxSingleEffective) {
      maxSingleEffective = amount;
      maxSingleKey = key;
    }
  }
  if (allAttributeValue < 0) {
    totalScore += allAttributeValue;
  }

  return {
    rawEntries,
    allAttributeValue,
    effectiveByType,
    totalScore,
    maxSingleEffective,
    maxSingleKey
  };
}

export interface ValidateArmorMagicDefenceParams {
  itemName: string;
  use: string;
  magicDefMaxCap: number;
  breakdown: ArmorMagicDefenceBreakdown;
}

/**
 * 校验工作簿「防具」C31 与 ABR-RESIST-001：
 * 1. 正向 `<全属性>` 仅限上装/下装且 ≤ 15；负向 `<全属性>` 运行时不生效，formula 模式拒绝；
 * 2. 每种有效单项抗性独立校验 ≤ magicDefMaxCap（项链为 0），不再拿合并总和去撞单项上限。
 */
export function validateArmorMagicDefence(
  params: ValidateArmorMagicDefenceParams
): void {
  const { itemName, use, magicDefMaxCap, breakdown } = params;
  const normalizedUse = use.trim();
  const epsilon = 1e-6;

  if (breakdown.allAttributeValue < -epsilon) {
    throw new Error(
      `${itemName}: 负向全属性抗性 ${formatCompact(breakdown.allAttributeValue)} 在运行时不会展开生效（DressupInitializer 仅处理全属性 > 0）`
    );
  }

  if (breakdown.allAttributeValue > epsilon) {
    if (!ALL_ATTRIBUTE_ALLOWED_USES.has(normalizedUse)) {
      throw new Error(
        `${itemName}: 全属性抗性 ${formatCompact(breakdown.allAttributeValue)} 仅允许上装装备/下装装备（防具!C31），当前部位为 ${normalizedUse}`
      );
    }
    if (breakdown.allAttributeValue > ALL_ATTRIBUTE_MAGIC_DEFENCE_CAP + epsilon) {
      throw new Error(
        `${itemName}: 全属性抗性 ${formatCompact(breakdown.allAttributeValue)} 超过上下身封顶 ${ALL_ATTRIBUTE_MAGIC_DEFENCE_CAP}（防具!C31）`
      );
    }
  }

  for (const [key, effectiveValue] of Object.entries(breakdown.effectiveByType)) {
    if (effectiveValue > magicDefMaxCap + epsilon) {
      throw new Error(
        `${itemName}: 单项有效法抗 ${key}=${formatCompact(effectiveValue)} 超过上限 ${formatCompact(magicDefMaxCap)}（ABR-RESIST-001）`
      );
    }
  }
}

function readOptionalFiniteNumber(value: unknown, field: string): number {
  if (value === undefined || value === null || value === "") return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${field}: 需要有限数值`);
  }
  return parsed;
}

function formatCompact(value: number): string {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}
