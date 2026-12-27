import fs from "node:fs";
import path from "node:path";
import { XMLParser, XMLValidator } from "fast-xml-parser";

import {
  WEAPON_BALANCE_BUDGET_CODES,
  computeWeaponPrice,
  hasIndependentGoldPrice,
  type WeaponBalanceAuditRecord
} from "@cf7-balance-tool/core";
import type { ResolvedWeaponItemProfile } from "./weapon-balance.js";

export type WeaponPriceEvidenceContext = Pick<ResolvedWeaponItemProfile,
  "itemName" | "profileKey" | "itemUse" | "itemPrice" | "runtimeInputs"> &
  Partial<Pick<ResolvedWeaponItemProfile,
    "itemWeapontype" | "hasSubweapon" | "effectiveData" | "effectiveLifecycle" | "mechanicalInputs">>;

export interface WeaponAcquisitionIndex {
  repositoryRoot: string;
  craftingFilesByItem: ReadonlyMap<string, readonly string[]>;
  goldShopFilesByItem: ReadonlyMap<string, readonly string[]>;
  goldShopRefsByItem: ReadonlyMap<string, readonly string[]>;
  kshopFilesByItem: ReadonlyMap<string, readonly string[]>;
  rewardFiles: ReadonlySet<string>;
  catalogFiles: ReadonlySet<string>;
}

export interface WeaponBalanceEvidenceIssue {
  severity: "error" | "warning";
  code: string;
  path: string;
  message: string;
}

export interface WeaponBalanceEvidenceValidationResult {
  valid: boolean;
  displayEligible: boolean;
  issues: WeaponBalanceEvidenceIssue[];
}

/** 构建现役合成、金币商店和 K 点商店的精确物品名索引。 */
export function buildWeaponAcquisitionIndex(
  repositoryRoot: string
): WeaponAcquisitionIndex {
  const root = path.resolve(repositoryRoot);
  const shops = listedJsonFiles(root, "data/shops", "shops");
  const kshops = listedJsonFiles(root, "data/kshop", "kshop");
  const recipes = listedJsonFiles(root, "data/crafting", "list", ".json");
  return {
    repositoryRoot: root,
    ...indexNpcShopShelves(root, shops),
    craftingFilesByItem: indexCatalogs(root, recipes, extractCraftingNames),
    kshopFilesByItem: indexCatalogs(root, kshops, extractKshopNames),
    rewardFiles: new Set([
      ...listedJsonFiles(root, "data/task", "task"),
      ...listedJsonFiles(root, "data/achievement", "achievement")
    ]),
    catalogFiles: new Set([...shops, ...kshops, ...recipes])
  };
}

function indexNpcShopShelves(root: string, shops: string[]) {
  const goldShopFilesByItem = new Map<string, string[]>();
  const goldShopRefsByItem = new Map<string, string[]>();
  const shopIds = new Set<string>();
  for (const file of shops) {
    const shop = readJson(root, file);
    if (!isObject(shop)) throw new Error(`${file}: invalid NPC shop`);
    const modern = shop.schema !== undefined;
    if (modern && (shop.schema !== "npc-shop.v2" || typeof shop.shopId !== "string" || !shop.shopId)) {
      throw new Error(`${file}: invalid NPC shop schema or identity`);
    }
    const catalogs = modern ? [[String(shop.shopId), shop.catalog] as const] : Object.entries(shop);
    if (!catalogs.length) throw new Error(`${file}: missing NPC shop`);
    for (const [id, catalog] of catalogs) {
      if (!id || shopIds.has(id) || !isObject(catalog) || (!modern && !Object.keys(catalog).length)) {
        throw new Error(`${file}: invalid or duplicate NPC shop ${id}`);
      }
      shopIds.add(id);
      for (const [slot, entry] of Object.entries(catalog)) {
        const name = typeof entry === "string" ? entry : isObject(entry) ? entry.name : undefined;
        if (typeof name !== "string" || !/^(0|[1-9]\d*)$/.test(slot)) continue;
        addReference(goldShopFilesByItem, name, file);
        addReference(goldShopRefsByItem, name, `${file}#${modern ? "catalog" : id}.${slot}`);
      }
    }
  }
  return { goldShopFilesByItem, goldShopRefsByItem };
}

/**
 * 校验 displayEligible attestation 所引用的仓库证据。
 * 领域 validator 与本结果必须同时通过，玩家投影才可进入显示层。
 */
export function validateWeaponBalanceEvidence(
  itemName: string,
  record: WeaponBalanceAuditRecord,
  index: WeaponAcquisitionIndex,
  priceContext?: WeaponPriceEvidenceContext
): WeaponBalanceEvidenceValidationResult {
  const issues: WeaponBalanceEvidenceIssue[] = [];

  if (record.status !== "confirmed") {
    return { valid: true, displayEligible: false, issues };
  }

  record.ruleRefs.forEach((ref, refIndex) => {
    const evidencePath = validateEvidencePath(
      ref.evidenceRef,
      `weaponBalanceAudit.ruleRefs.ref[${refIndex}].evidenceRef`,
      index.repositoryRoot,
      issues
    );
    if (evidencePath?.startsWith("data/shops/") && ref.evidenceRef &&
        (ref.target === "input.weightLayers" || ref.evidenceRef.includes("#catalog.")) &&
        !index.goldShopRefsByItem.get(itemName)?.includes(ref.evidenceRef)) {
      addError(issues, "gold_shop_slot_mismatch", `weaponBalanceAudit.ruleRefs.ref[${refIndex}].evidenceRef`,
        `NPC shop evidence must point to the active shelf for ${itemName}: ${ref.evidenceRef}`);
    }
  });

  record.budgetBreakdown.forEach((entry, entryIndex) => {
    const issuePath = `weaponBalanceAudit.budgetBreakdown.entry[${entryIndex}]`;
    if (!(WEAPON_BALANCE_BUDGET_CODES as readonly string[]).includes(entry.code)) {
      addError(
        issues,
        "budget_code_unknown",
        `${issuePath}.code`,
        `unsupported weapon balance budget code ${entry.code}`
      );
    }
    const evidencePath = validateEvidencePath(
      entry.evidenceRef,
      `${issuePath}.evidenceRef`,
      index.repositoryRoot,
      issues
    );

    if (entry.code === "acquisition.crafting") {
      const matches = index.craftingFilesByItem.get(itemName) ?? [];
      if (matches.length === 0) {
        addError(
          issues,
          "crafting_output_not_found",
          issuePath,
          `no active crafting recipe has exact output name ${itemName}`
        );
      } else if (evidencePath && !matches.includes(evidencePath)) {
        addError(
          issues,
          "crafting_evidence_mismatch",
          `${issuePath}.evidenceRef`,
          `referenced file does not contain an exact ${itemName} recipe output`
        );
      }
    }

    if (entry.code === "acquisition.gold-standard") {
      const goldMatches = index.goldShopFilesByItem.get(itemName) ?? [];
      const craftingMatches = index.craftingFilesByItem.get(itemName) ?? [];
      const kshopMatches = index.kshopFilesByItem.get(itemName) ?? [];

      if (goldMatches.length === 0) {
        addError(
          issues,
          "gold_shop_item_not_found",
          issuePath,
          `no active NPC gold shop contains exact item ${itemName}`
        );
      } else if (!entry.evidenceRef || !index.goldShopRefsByItem.get(itemName)?.includes(entry.evidenceRef)) {
        addError(
          issues,
          "gold_shop_evidence_mismatch",
          `${issuePath}.evidenceRef`,
          `evidence must name the active NPC shop file and shelf for ${itemName}: ${entry.evidenceRef}`
        );
      }

      if (craftingMatches.length > 0) {
        addError(
          issues,
          "gold_standard_has_crafting_source",
          issuePath,
          `${itemName} also appears as a crafting output`
        );
      }
      if (kshopMatches.length > 0) {
        addError(
          issues,
          "gold_standard_has_kshop_source",
          issuePath,
          `${itemName} also appears in a K-point shop`
        );
      }
    }

    if (entry.code === "acquisition.kshop") {
      const matches = index.kshopFilesByItem.get(itemName) ?? [];
      if (matches.length === 0) {
        addError(
          issues,
          "kshop_item_not_found",
          issuePath,
          `no active K-point shop contains exact item ${itemName}`
        );
      } else if (evidencePath && !matches.includes(evidencePath)) {
        addError(
          issues,
          "kshop_evidence_mismatch",
          `${issuePath}.evidenceRef`,
          `referenced file does not contain exact K-point shop item ${itemName}`
        );
      }
    }

    if (entry.code === "acquisition.unverified") {
      addError(
        issues,
        "unverified_acquisition_confirmed",
        issuePath,
        "acquisition.unverified can never support a confirmed record"
      );
    }

    if (entry.code === "acquisition.high-price" ||
        (entry.code === "acquisition.gold-standard" && record.priceLayers !== undefined)) {
      validateGoldPriceEvidence(itemName, record, index, priceContext,
        entry, issuePath, issues);
    }
    if (entry.code === "mechanic.tactical-mod-lock") {
      validateTacticalModLockEvidence(itemName, record, index.repositoryRoot,
        evidencePath, issuePath, issues);
    }
    if (entry.code === "mechanic.tactical-flex-numeric") {
      validateTacticalModLockEvidence(itemName, record, index.repositoryRoot,
        evidencePath, issuePath, issues);
    }
    if (entry.code === "mechanic.tactical-free-crush") {
      validateTacticalFreeCrushEvidence(itemName, record, index.repositoryRoot,
        evidencePath, issuePath, issues);
    }
    if (entry.code === "mechanic.tactical-semi-auto-release") {
      validateTacticalSemiAutoReleaseEvidence(itemName, record, index.repositoryRoot,
        evidencePath, issuePath, issues);
    }
    if (entry.code === "mechanic.tactical-slot-b" || entry.code === "mechanic.tactical-slot-c") {
      validateTacticalSlotEvidence(itemName, record, index.repositoryRoot,
        evidencePath, entry.evidenceRef, issuePath, issues);
    }
    if (entry.code === "mechanic.close-range-risk") {
      validateCloseRangeEvidence(itemName, record, index.repositoryRoot, evidencePath, issuePath, issues);
    }
    if (entry.code === "mechanic.semi-auto") {
      validateSemiAutoEvidence(itemName, record, index.repositoryRoot,
        evidencePath, issuePath, issues);
    }
    if (entry.code === "mechanic.piercing-smg-crit") {
      validatePiercingSmgCritEvidence(record, priceContext, evidencePath, issuePath, issues);
    }
  });

  validateSpecialAttackBidirectional(record, priceContext, issues);
  validateTacticalSlotFamilyUniqueness(record, issues);

  const valid = !issues.some((issue) => issue.severity === "error");
  return {
    valid,
    displayEligible: valid && record.displayEligible,
    issues
  };
}

/** 战术补偿必须由当前物品的实际改装政策证明，名称和文案不作证据。 */
function validateTacticalModLockEvidence(
  itemName: string,
  record: WeaponBalanceAuditRecord,
  repositoryRoot: string,
  evidencePath: string | undefined,
  issuePath: string,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  if (!evidencePath) return;
  const items: Record<string, unknown>[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!isObject(value)) return;
    if (value.name === itemName && value.type === "武器") items.push(value);
    Object.values(value).forEach(collect);
  };
  try {
    const source = fs.readFileSync(path.join(repositoryRoot, evidencePath), "utf8");
    collect(new XMLParser({ ignoreAttributes: false, trimValues: true }).parse(source));
  } catch {
    addError(issues, "tactical_mod_lock_evidence_invalid", issuePath,
      "tactical mod-lock evidence must be a readable current item XML");
    return;
  }
  const item = items.length === 1 ? items[0] : undefined;
  if (!item || !isObject(item.data)) {
    addError(issues, "tactical_mod_lock_item_mismatch", issuePath,
      `evidence must contain exactly one weapon definition named ${itemName}`);
    return;
  }
  const variant = record.profileKey === "data" ? {} : item[record.profileKey];
  const tags = (value: unknown): string[] => typeof value === "string"
    ? value.split(",").map(tag => tag.trim()).filter(Boolean) : [];
  const allowed = tags(item.allowedModTags);
  const inherent = tags(item.inherentTags);
  const blocked = tags(item.blockedTags);
  const requiredBlocked = ["导轨基座", "枪口", "弹匣", "下导轨", "瞄具", "枪机",
    "外部紧固", "表面涂层", "弹药", "机匣内构", "核心模块", "枪管"];
  const modslot = isObject(variant) ? (variant.modslot ?? item.data.modslot) : undefined;
  if (!["长枪", "手枪", "手枪2"].includes(String(item.use)) ||
      allowed.length !== 1 || allowed[0] !== "等级校正" ||
      !["电力", "NOAH"].every(tag => inherent.includes(tag)) ||
      !requiredBlocked.every(tag => blocked.includes(tag)) ||
      blocked.includes("等级校正") ||
      !(typeof modslot === "number" || typeof modslot === "string") || Number(modslot) !== 1) {
    addError(issues, "tactical_mod_lock_policy_mismatch", issuePath,
      "tactical +1 requires one level-correction slot, 电力/NOAH bases and the closed ordinary-mod policy");
  }
}

/** 半自动补偿必须由现役 XML 的 singleshoot=true 且 capacity>1 证明（单发 capacity=1 排除）。 */
function validateSemiAutoEvidence(
  itemName: string,
  record: WeaponBalanceAuditRecord,
  repositoryRoot: string,
  evidencePath: string | undefined,
  issuePath: string,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  if (!evidencePath) return;
  const items: Record<string, unknown>[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!isObject(value)) return;
    if (value.name === itemName && value.type === "武器") items.push(value);
    Object.values(value).forEach(collect);
  };
  try {
    const source = fs.readFileSync(path.join(repositoryRoot, evidencePath), "utf8");
    collect(new XMLParser({ ignoreAttributes: false, trimValues: true }).parse(source));
  } catch {
    addError(issues, "semi_auto_evidence_invalid", issuePath,
      "semi-auto evidence must be a readable current item XML");
    return;
  }
  const item = items.length === 1 ? items[0] : undefined;
  if (!item || !isObject(item.data)) {
    addError(issues, "semi_auto_item_mismatch", issuePath,
      `evidence must contain exactly one weapon definition named ${itemName}`);
    return;
  }
  const variant = record.profileKey === "data" ? {} : item[record.profileKey];
  const merged = { ...item.data, ...(isObject(variant) ? variant : {}) };
  const ss = merged.singleshoot;
  const cap = Number(merged.capacity);
  const isSemi = ss === true || String(ss).trim().toLowerCase() === "true";
  if (!isSemi || !Number.isFinite(cap) || cap <= 1) {
    addError(issues, "semi_auto_policy_mismatch", issuePath,
      "semi-auto +1 requires singleshoot=true and capacity>1");
  }
}

function validateCloseRangeEvidence(
  itemName: string, record: WeaponBalanceAuditRecord, repositoryRoot: string,
  evidencePath: string | undefined, issuePath: string, issues: WeaponBalanceEvidenceIssue[]
): void {
  const weapon = loadSingleWeaponItemFromEvidence(itemName, repositoryRoot, evidencePath, issuePath,
    "close_range_evidence_invalid", "close_range_item_mismatch", issues);
  if (!weapon) return;
  const { item, merged: data } = weapon;
  if (item.use !== "长枪" || item["@_weapontype"] !== "发射器" || data.bullet !== "小榴弹" ||
      data.clipname !== "榴弹弹药" || data.split !== 1 || data.capacity !== 2 ||
      data.velocity !== 18 || data.diffusion !== 12) {
    addError(issues, "close_range_mechanics_mismatch", issuePath,
      "近战风险补偿要求小榴弹、两发、速度 18、扩散 12，换弹种或弹道需重新裁定");
  }
  const parser = new XMLParser({ trimValues: true });
  try {
    const items = parser.parse(fs.readFileSync(path.join(repositoryRoot, "data/items/消耗品_弹夹.xml"), "utf8"));
    const bullets = parser.parse(fs.readFileSync(path.join(repositoryRoot, "data/items/bullets_cases.xml"), "utf8"));
    const ammo = items.root.item.filter((entry: { name: string }) => entry.name === "榴弹弹药");
    const shell = bullets.bullets.bullet.filter((entry: { name: string }) => entry.name === "小榴弹");
    if (ammo.length !== 1 || ammo[0].price !== record.magPrice || shell.length !== 1 ||
        shell[0].movement?.func !== "freeFall" || shell[0].attribute?.unitBullet != null) {
      addError(issues, "grenade_ammo_evidence_mismatch", issuePath,
        "必须核对榴弹弹药实价与小榴弹独立自由落体配置");
    }
  } catch {
    addError(issues, "grenade_ammo_evidence_invalid", issuePath, "弹药或弹种 XML 无法核对");
  }
}

function loadSingleWeaponItemFromEvidence(
  itemName: string,
  repositoryRoot: string,
  evidencePath: string | undefined,
  issuePath: string,
  invalidCode: string,
  mismatchCode: string,
  issues: WeaponBalanceEvidenceIssue[]
): { item: Record<string, unknown>; merged: Record<string, unknown>; effectiveLifecycle: unknown } | undefined {
  if (!evidencePath) return undefined;
  const items: Record<string, unknown>[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!isObject(value)) return;
    if (value.name === itemName && value.type === "武器") items.push(value);
    Object.values(value).forEach(collect);
  };
  try {
    const source = fs.readFileSync(path.join(repositoryRoot, evidencePath), "utf8");
    collect(new XMLParser({ ignoreAttributes: false, trimValues: true }).parse(source));
  } catch {
    addError(issues, invalidCode, issuePath, "evidence must be a readable current weapon XML");
    return undefined;
  }
  const item = items.length === 1 ? items[0] : undefined;
  if (!item || !isObject(item.data)) {
    addError(issues, mismatchCode, issuePath,
      `evidence must contain exactly one weapon definition named ${itemName}`);
    return undefined;
  }
  return { item, merged: item.data, effectiveLifecycle: item.lifecycle };
}

function resolveMergedWeaponFields(
  item: Record<string, unknown>,
  profileKey: string
): { merged: Record<string, unknown>; effectiveLifecycle: unknown } {
  const baseData = isObject(item.data) ? item.data : {};
  const variant = profileKey === "data" ? {} : item[profileKey];
  const merged = { ...baseData, ...(isObject(variant) ? variant : {}) };
  const effectiveLifecycle = isObject(variant) && variant.lifecycle !== undefined
    ? variant.lifecycle
    : item.lifecycle;
  return { merged, effectiveLifecycle };
}

function inferWeaponType(item: Record<string, unknown>, evidencePath: string | undefined): string {
  const explicit = typeof item.weapontype === "string" ? item.weapontype.trim() : "";
  if (explicit) return explicit;
  const base = evidencePath ? path.basename(evidencePath, ".xml") : "";
  const parts = base.split("_");
  return parts.length >= 3 ? parts[parts.length - 1] ?? "" : "";
}

/** 战术版免费破击槽（WBR-WL-018）：必须封闭改装、物理底盘、实际配置破击且满足定向准入资格。 */
function validateTacticalFreeCrushEvidence(
  itemName: string,
  record: WeaponBalanceAuditRecord,
  repositoryRoot: string,
  evidencePath: string | undefined,
  issuePath: string,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  validateTacticalModLockEvidence(itemName, record, repositoryRoot, evidencePath, issuePath, issues);
  const loaded = loadSingleWeaponItemFromEvidence(
    itemName, repositoryRoot, evidencePath, issuePath,
    "tactical_free_crush_evidence_invalid", "tactical_free_crush_item_mismatch", issues
  );
  if (!loaded) return;
  const { merged } = resolveMergedWeaponFields(loaded.item, record.profileKey);
  const dt = String(merged.damagetype ?? "").trim();
  const mt = String(merged.magictype ?? "").trim();
  const wt = inferWeaponType(loaded.item, evidencePath);
  const use = String(loaded.item.use ?? "").trim();
  const fullHpCrit = String(merged.criticalhit ?? "").trim() === "满血暴击";
  const allowedTags = new Set(["立场", "装甲", "机械", "生化", "凡俗", "精英", "首领"]);
  if (record.damageType !== 1 || dt !== "破击" || !allowedTags.has(mt)) {
    addError(issues, "tactical_free_crush_policy_mismatch", issuePath,
      `tactical free crush requires damageType=1, damagetype=破击 and supported magictype (got dt=${dt || "<empty>"}, mt=${mt || "<empty>"})`);
    return;
  }
  if (mt === "首领" && !fullHpCrit) {
    addError(issues, "tactical_free_crush_eligibility_mismatch", issuePath,
      "首领 free crush requires native criticalhit=满血暴击");
  }
  if (mt === "精英" && !fullHpCrit && !(["手枪", "手枪2"].includes(use) && ["手枪", "冲锋枪"].includes(wt))) {
    addError(issues, "tactical_free_crush_eligibility_mismatch", issuePath,
      "精英 free crush requires native criticalhit=满血暴击 or pistol-slot 手枪/冲锋枪");
  }
  if (mt === "凡俗" && !["机枪", "压制机枪"].includes(wt)) {
    addError(issues, "tactical_free_crush_eligibility_mismatch", issuePath,
      "凡俗 free crush is restricted to 机枪/压制机枪");
  }
}

/** 战术版半自动解除迁移层（WBR-WL-019）：必须封闭改装、当前已解除 singleshoot、capacity>1 且 interval<=360。 */
function validateTacticalSemiAutoReleaseEvidence(
  itemName: string,
  record: WeaponBalanceAuditRecord,
  repositoryRoot: string,
  evidencePath: string | undefined,
  issuePath: string,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  validateTacticalModLockEvidence(itemName, record, repositoryRoot, evidencePath, issuePath, issues);
  const loaded = loadSingleWeaponItemFromEvidence(
    itemName, repositoryRoot, evidencePath, issuePath,
    "tactical_semi_auto_release_evidence_invalid", "tactical_semi_auto_release_item_mismatch", issues
  );
  if (!loaded) return;
  const { merged } = resolveMergedWeaponFields(loaded.item, record.profileKey);
  const ss = merged.singleshoot;
  const isSemi = ss === true || String(ss).trim().toLowerCase() === "true";
  const cap = Number(merged.capacity);
  const interval = Number(merged.interval);
  if (isSemi || !Number.isFinite(cap) || cap <= 1 || !Number.isFinite(interval) || interval > 360) {
    addError(issues, "tactical_semi_auto_release_policy_mismatch", issuePath,
      `semi-auto release requires singleshoot!=true, capacity>1 and interval<=360 (got ss=${String(ss)}, cap=${cap}, interval=${interval})`);
  }
}

function parseTacticalSlotKind(evidenceRef: string | undefined): string | undefined {
  if (!evidenceRef) return undefined;
  const match = /#slot=([a-z0-9-]+)(?:$|&|,)/i.exec(evidenceRef);
  return match?.[1]?.toLowerCase();
}

function tacticalSlotFamily(kind: string): string {
  if (kind.startsWith("silencer-")) return "silencer";
  return kind;
}

const SUPPORTED_TACTICAL_SLOT_KINDS = new Set([
  "reload-20",
  "vampirism-3",
  "impact-sqrt35",
  "crit-20",
  "gunshield-50",
  "flashlight-25",
  "laser",
  "silencer-km",
  "silencer-damper",
  "subweapon",
  "choke"
]);

/** 战术版 B/C 非数值机制槽双向核验（WBR-WL-020）。 */
function validateTacticalSlotEvidence(
  itemName: string,
  record: WeaponBalanceAuditRecord,
  repositoryRoot: string,
  evidencePath: string | undefined,
  evidenceRef: string | undefined,
  issuePath: string,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  validateTacticalModLockEvidence(itemName, record, repositoryRoot, evidencePath, issuePath, issues);
  const kind = parseTacticalSlotKind(evidenceRef);
  if (!kind || !SUPPORTED_TACTICAL_SLOT_KINDS.has(kind)) {
    addError(issues, "tactical_slot_kind_invalid", `${issuePath}.evidenceRef`,
      `tactical slot entry must declare #slot=<supported-kind>, got ${evidenceRef ?? "<empty>"}`);
    return;
  }
  const loaded = loadSingleWeaponItemFromEvidence(
    itemName, repositoryRoot, evidencePath, issuePath,
    "tactical_slot_evidence_invalid", "tactical_slot_item_mismatch", issues
  );
  if (!loaded) return;
  const { merged, effectiveLifecycle } = resolveMergedWeaponFields(loaded.item, record.profileKey);
  const use = String(loaded.item.use ?? "").trim();
  const wt = inferWeaponType(loaded.item, evidencePath);
  const lightParam = isObject(effectiveLifecycle) && isObject(effectiveLifecycle.attr_equipmentLight) &&
    isObject(effectiveLifecycle.attr_equipmentLight.init) && isObject(effectiveLifecycle.attr_equipmentLight.init.initParam)
    ? effectiveLifecycle.attr_equipmentLight.init.initParam : undefined;

  if (kind === "reload-20" && !(Number(merged.reloadPenalty) <= -20)) {
    addError(issues, "tactical_slot_xml_mismatch", issuePath, "slot reload-20 requires XML reloadPenalty <= -20");
  } else if (kind === "vampirism-3" && !(Number(merged.vampirism) >= 3)) {
    addError(issues, "tactical_slot_xml_mismatch", issuePath, "slot vampirism-3 requires XML vampirism >= 3");
  } else if (kind === "impact-sqrt35") {
    const imp = Number(merged.impact);
    if (!Number.isFinite(imp) || imp <= 0 || imp > 111 || !["手枪", "大威力手枪", "冲锋枪"].includes(wt)) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        `slot impact-sqrt35 requires pistol-caliber gun with compressed impact 1..111 (got wt=${wt}, impact=${imp})`);
    }
  } else if (kind === "crit-20") {
    const critRaw = String(merged.criticalhit ?? "").trim();
    const critNum = Number(critRaw);
    if (critRaw === "满血暴击" || !Number.isFinite(critNum) || critNum < 20 || critNum > 70) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        `slot crit-20 requires numeric criticalhit in 20..70 and not 满血暴击 (got ${critRaw || "<empty>"})`);
    }
  } else if (kind === "gunshield-50") {
    const hp = Number(merged.hp ?? 0);
    const mp = Number(merged.mp ?? 0);
    const def = Number(merged.defence ?? 0);
    if (use !== "长枪" || !(Number(merged.toughness) >= 50) || hp > 0 || mp > 0 || def > 0) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        "slot gunshield-50 is restricted to 长枪 with toughness>=50 and no bonus hp/mp/defence");
    }
  } else if (kind === "flashlight-25") {
    const isFlashlight = lightParam && String(lightParam.kind) === "flashlight" &&
      (lightParam.builtinDefense === true || String(lightParam.builtinDefense) === "true") &&
      Number(lightParam.evasionBonus) >= 20;
    if (!isFlashlight) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        "slot flashlight-25 requires attr_equipmentLight(kind=flashlight, builtinDefense=true, evasionBonus>=20)");
    }
  } else if (kind === "laser") {
    const isLaser = lightParam && String(lightParam.kind) === "laser" && Number(merged.bulletsize) > 0;
    if (!isLaser) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        "slot laser requires attr_equipmentLight(kind=laser) and positive bulletsize");
    }
  } else if (kind === "silencer-km") {
    if (String(merged.silence ?? "").trim() !== "300" || !(Number(merged.slay) >= 8)) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        "slot silencer-km requires XML silence=300 and slay>=8");
    }
  } else if (kind === "silencer-damper") {
    if (String(merged.silence ?? "").trim() !== "90%" || !(Number(merged.slay) >= 5)) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        "slot silencer-damper requires XML silence=90% and slay>=5");
    }
  } else if (kind === "subweapon") {
    if (loaded.item.subweapon === undefined && merged.subweapon === undefined) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        "slot subweapon requires <subweapon> in weapon XML");
    }
  } else if (kind === "choke") {
    if (wt !== "霰弹枪" || !(Number(merged.diffusion) > 0) || !(Number(merged.diffusion) <= 6)) {
      addError(issues, "tactical_slot_xml_mismatch", issuePath,
        "slot choke requires 霰弹枪 with compressed diffusion <= 6");
    }
  }
}

function validateTacticalSlotFamilyUniqueness(
  record: WeaponBalanceAuditRecord,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  const slotB = record.budgetBreakdown.find((entry) => entry.code === "mechanic.tactical-slot-b");
  const slotC = record.budgetBreakdown.find((entry) => entry.code === "mechanic.tactical-slot-c");
  if (!slotB || !slotC) return;
  const kindB = parseTacticalSlotKind(slotB.evidenceRef);
  const kindC = parseTacticalSlotKind(slotC.evidenceRef);
  if (kindB && kindC && tacticalSlotFamily(kindB) === tacticalSlotFamily(kindC)) {
    addError(issues, "tactical_slot_family_duplicate", "weaponBalanceAudit.budgetBreakdown",
      `tactical slots B and C cannot claim the same effect family (${kindB} / ${kindC})`);
  }
}

function validatePiercingSmgCritEvidence(
  record: WeaponBalanceAuditRecord,
  context: WeaponPriceEvidenceContext | undefined,
  evidencePath: string | undefined,
  issuePath: string,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  if (!context?.effectiveData) return;
  const wt = context.itemWeapontype ?? (evidencePath ? path.basename(evidencePath, ".xml").split("_").pop() ?? "" : "");
  const level = context.runtimeInputs.level;
  const minCrit = level >= 45 ? 40 : level >= 30 ? 30 : 20;
  const critNum = Number(context.effectiveData.criticalhit);
  if (wt !== "冲锋枪" || !(record.pierce > 1) || !Number.isFinite(critNum) || critNum < minCrit) {
    addError(issues, "piercing_smg_crit_policy_mismatch", issuePath,
      `WBR-WL-016 requires piercing 冲锋枪 with criticalhit>=${minCrit} (got wt=${wt || "<empty>"}, pierce=${record.pierce}, crit=${String(context.effectiveData.criticalhit)})`);
  }
}

function validateSpecialAttackBidirectional(
  record: WeaponBalanceAuditRecord,
  context: WeaponPriceEvidenceContext | undefined,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  if (!context?.effectiveData && !context?.mechanicalInputs) return;
  const dt = String(context.mechanicalInputs?.damagetype ?? context.effectiveData?.damagetype ?? "").trim();
  const hasSpecial = record.budgetBreakdown.some((entry) => entry.code === "mechanic.special-attack");
  const hasFreeCrush = record.budgetBreakdown.some((entry) => entry.code === "mechanic.tactical-free-crush");
  if (dt === "破击" && !hasSpecial && !hasFreeCrush) {
    addError(issues, "special_attack_budget_missing", "weaponBalanceAudit.budgetBreakdown",
      "weapon with damagetype=破击 must declare mechanic.special-attack (WBR-WL-014) or mechanic.tactical-free-crush (WBR-WL-018)");
  }
  if (hasSpecial && dt !== "破击") {
    addError(issues, "special_attack_damage_type_mismatch", "weaponBalanceAudit.budgetBreakdown",
      `mechanic.special-attack requires XML damagetype=破击 (got ${dt || "<empty>"})`);
  }
}

function hasPublishedGoldMapping(root: string, record: WeaponBalanceAuditRecord): boolean {
  const file = "tools/cf7-balance-tool/docs/weapon-balance-rulebook.md";
  const rulebook = path.join(root, file);
  // 只从固定的规则手册读取，不把台账的 evidenceRef 当作可访问的文件路径。
  if (!fs.existsSync(rulebook)) return false;
  const key = `WBR-MAP-002;${record.auditRef};priceLayers=1;dpsDelta=0`;
  return record.auditRef === `weapon:${record.itemName}:${record.profileKey}` &&
    fs.readFileSync(rulebook, "utf8").includes("`" + key + "`");
}

/** 两种金币定价均核验货位、仅购买来源及现价。DPS 加权单独按台账预算核算。 */
function validateGoldPriceEvidence(
  itemName: string,
  record: WeaponBalanceAuditRecord,
  index: WeaponAcquisitionIndex,
  context: WeaponPriceEvidenceContext | undefined,
  entry: WeaponBalanceAuditRecord["budgetBreakdown"][number],
  issuePath: string,
  issues: WeaponBalanceEvidenceIssue[]
): void {
  const requiredRules = [
    ["WBR-MAP-002", "pricing.priceLayers"],
    ["WBR-PL-001", "pricing.priceLayers"],
    ["WBR-PL-003", "pricing.priceLayers"],
    ["WBR-PRICE-001", "pricing.goldPrice"],
    ["WBR-PRICE-002", "pricing.priceRatio"],
    ["WBR-PRICE-003", "pricing.priceLayers"]
  ];
  const { evidenceRef } = entry;
  const independent = entry.code === "acquisition.gold-standard";
  const mapped = independent
    ? hasIndependentGoldPrice(record) && hasPublishedGoldMapping(index.repositoryRoot, record)
    : entry.code === "acquisition.high-price" && entry.delta === 1;
  if (record.priceLayers !== 1 || !mapped ||
      requiredRules.some(([id, target]) =>
    !record.ruleRefs.some((ref) => ref.id === id && ref.target === target))) {
    addError(issues, "high_price_mapping_unverified", issuePath,
      "gold pricing requires priceLayers=1 and explicit mapping/price rule references");
    return;
  }

  if (!evidenceRef || !index.goldShopRefsByItem.get(itemName)?.includes(evidenceRef)) {
    addError(issues, "high_price_gold_shop_mismatch", issuePath,
      `evidence must name the active NPC shop file and shelf for ${itemName}: ${evidenceRef}`);
  }
  if ((index.craftingFilesByItem.get(itemName)?.length ?? 0) > 0 ||
      (index.kshopFilesByItem.get(itemName)?.length ?? 0) > 0) {
    addError(issues, "high_price_other_acquisition", issuePath,
      `${itemName} also has crafting or K-point acquisition; gold-only pricing cannot be confirmed`);
  }
  const unreviewed = findUnreviewedItemReferences(index, itemName, independent);
  if (unreviewed.length > 0) {
    addError(issues, "high_price_unreviewed_acquisition", issuePath,
      `review named references outside the weapon definition and gold shops: ${unreviewed.join(", ")}`);
  }

  if (!context || context.itemName !== itemName || context.profileKey !== record.profileKey ||
      !["长枪", "手枪", "手枪2"].includes(context.itemUse ?? "") ||
      !Number.isFinite(context.itemPrice) || context.itemPrice <= 0 ||
      !Number.isFinite(context.runtimeInputs.level) || context.runtimeInputs.level <= 0 ||
      !Number.isFinite(record.category) || record.category <= 0 ||
      !Number.isFinite(record.damageType) || record.damageType < 1) {
    addError(issues, "high_price_context_invalid", issuePath,
      "price verification requires current item identity, price, use, effective level and audited factors");
    return;
  }
  const recommendedPrice = computeWeaponPrice({
    level: context.runtimeInputs.level,
    weightLayers: record.priceLayers,
    dualWieldFactor: context.itemUse === "长枪" ? 1 : 1.5,
    categoryFactor: record.category,
    damageTypeFactor: record.damageType
  }).goldPrice;
  const priceRatio = context.itemPrice / recommendedPrice;
  if (!Number.isFinite(priceRatio) || priceRatio < 0.8 || priceRatio > 1.25) {
    addError(issues, "high_price_outside_audit_band", issuePath,
      `price=${context.itemPrice}, recommended=${recommendedPrice}, ratio=${priceRatio}; expected 0.8..1.25`);
  }
}

/**
 * 保守检查具名获取引用：XML/JSON 精确叶值，AS 源码文本。
 * 定义自身、派生字典及资产索引不是获取路径；其余命中须人工语义复核，
 * 不因它看似 NPC 预装就自动放行。动态拼接/通用随机池仍须规则证据说明。
 */
function findUnreviewedItemReferences(
  index: WeaponAcquisitionIndex, itemName: string, independent: boolean
): string[] {
  const { repositoryRoot } = index;
  const reviewed = new Set([
    ...(index.goldShopFilesByItem.get(itemName) ?? []),
    ...(index.kshopFilesByItem.get(itemName) ?? []),
    ...(index.craftingFilesByItem.get(itemName) ?? [])
  ]);
  const matches: string[] = [];
  const escapedItemName = itemName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const quotedItemName = new RegExp(`(["'])${escapedItemName}\\1`);
  const xmlParser = new XMLParser({ ignoreAttributes: false, trimValues: true });
  const scan = (directory: string): void => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const absolute = path.join(directory, entry.name);
      const relative = toRepositoryPath(repositoryRoot, absolute);
      if (relative === "data/dictionaries" || relative === "data/unused") continue;
      if (entry.isDirectory()) { scan(absolute); continue; }
      const ext = path.extname(entry.name).toLowerCase();
      // 资产索引、展示字典以及纯 NPC/佣兵持枪预装（WBR-PL-003）不是玩家获取路径；
      // 保留 data/arena/arena_drop_rules.xml 等掉落/奖励配置的严格扫描。
      if (![".xml", ".json", ".as"].includes(ext) || reviewed.has(relative) ||
          relative === "data/items/asset_source_map.xml" || relative === "data/tooltip/tooltip-catalog.json" ||
          relative === "data/arena/meta_teams.json" || relative === "data/merc/mercenaries.json") continue;
      const source = fs.readFileSync(absolute, "utf8").replace(/^\uFEFF/, "");
      if (ext === ".as") {
        // AS2 专项测试类只由 TestLoader 运行，不是正式获取入口；其他脚本仍逐名检查。
        // 钛合金QJZ171 与 QJZ171 是独立物品，不能用子串把变体行为记到原枪名下。
        const focusedTest = relative.startsWith("scripts/类定义/") &&
          /(?:^|\/)[^/]+Test\.as$/.test(relative);
        // 已复核的炮塔持枪音效身份比较。只排除这一对声明和读取，新增引用仍须复核。
        if (independent && itemName === "混沌使者" && relative === "scripts/类定义/CfxAncientTurretPatch.as") {
          const other = source
            .replace(/^\s*static var CHAOS:String = "混沌使者";\s*$/m, "")
            .replace(/^\s*return nm == CfxAncientTurretPatch\.CHAOS \|\| dr == "枪-长枪-混沌使者";\s*$/m, "");
          if (quotedItemName.test(other) || /\bCHAOS\b/.test(other)) matches.push(relative);
        } else if (!focusedTest && quotedItemName.test(source)) matches.push(relative);
        continue;
      }
      const parsed: unknown = ext === ".json" ? JSON.parse(source) : xmlParser.parse(source);
      if (!index.catalogFiles.has(relative) && isUnlistedCatalog(relative, parsed)) continue;
      const hasEncodedRewards = index.rewardFiles.has(relative) ||
        /^data\/rag\/agent_saves\/[^/]+\/(agent_tasks|task_reward_overrides)\.json$/.test(relative);
      if (relative.startsWith("data/gun-atlas/")) omitGunArtIdentity(relative, parsed, itemName);
      if (containsItemName(parsed, itemName, relative.startsWith("data/items/"), hasEncodedRewards)) {
        matches.push(relative);
      }
    }
  };
  for (const directory of ["data", "config", "scripts"]) scan(path.join(repositoryRoot, directory));
  return matches.sort();
}

// The gun atlas repeats the owning item in its generated art metadata. Strip
// only those scalar fields on this private parse. Leave other fields, nested
// objects, unknown filenames and future schemas in the acquisition scan.
function omitGunArtIdentity(file: string, value: unknown, itemName: string): void {
  if (!isObject(value) || value.schemaVersion !== "1.0.0") return;
  const isSkin = (id: unknown) => typeof id === "string" && /^枪-(长枪|手枪|短枪)-.+/.test(id);
  const omitMembers = (members: unknown): void => {
    if (!Array.isArray(members)) return;
    for (const member of members) {
      if (isObject(member) && isSkin(member.dressupId) && member.primaryItem === itemName) {
        delete member.primaryItem;
      }
    }
  };
  if (file === "data/gun-atlas/reload-families.v1.json" && isObject(value.families)) {
    for (const family of Object.values(value.families)) if (isObject(family)) omitMembers(family.members);
  } else if (file === "data/gun-atlas/svg-feasibility.v1.json" && Array.isArray(value.packages)) {
    for (const pkg of value.packages) if (isObject(pkg)) omitMembers(pkg.dressups);
  } else if (file === "data/gun-atlas/atlas.v1.json" && isObject(value.itemsIndex) && isObject(value.dressups)) {
    const item = value.itemsIndex[itemName];
    if (!isObject(item) || item.itemName !== itemName || !isSkin(item.baseDressup)) return;
    delete item.itemName;
    const omitSubweapon = (flags: unknown): void => {
      if (isObject(flags) && flags.subweaponName === itemName) delete flags.subweaponName;
    };
    if (isObject(item.forms)) {
      for (const form of Object.values(item.forms)) if (isObject(form)) omitSubweapon(form.gameplayFlags);
    }
    for (const [id, skin] of Object.entries(value.dressups)) {
      if (!isSkin(id) || !isObject(skin) || skin.dressupId !== id || !isObject(skin.identity)) continue;
      if (Array.isArray(skin.identity.items)) skin.identity.items = skin.identity.items.filter(name => name !== itemName);
      if (skin.identity.primaryItem !== itemName) continue;
      delete skin.identity.primaryItem;
      if (skin.identity.primaryDisplayName === itemName) delete skin.identity.primaryDisplayName;
      omitSubweapon(skin.gameplayFlags);
    }
  }
}

// Only recognize the loaders' own catalog shapes here. Other files retain the generic reference check.
function isUnlistedCatalog(file: string, value: unknown): boolean {
  if (file.startsWith("data/shops/npcs/") && file.endsWith(".json") && isObject(value)) {
    return value.schema === "npc-shop.v2" || (value.schema === undefined && Object.values(value).every(isObject));
  }
  if (!Array.isArray(value) || !file.endsWith(".json")) return false;
  if (file.startsWith("data/kshop/")) return value.every(row => isObject(row) && typeof row.item === "string");
  return file.startsWith("data/crafting/") && value.every(row => isObject(row) && typeof row.name === "string");
}

function containsItemName(value: unknown, itemName: string, skipDefinition: boolean, hasEncodedRewards: boolean): boolean {
  if (value === itemName) return true;
  if (Array.isArray(value)) return value.some((part) => containsItemName(part, itemName, skipDefinition, hasEncodedRewards));
  if (!isObject(value)) return false;
  if (skipDefinition && value.name === itemName && value.type === "武器") return false;
  return Object.entries(value).some(([field, part]) => {
    if (hasEncodedRewards && (field === "rewards" || field === "extra_rewards") && Array.isArray(part)) {
      // ItemUtil.getRequirementFromTask splits on ## when present, otherwise on #.
      if (part.some(entry => typeof entry === "string" &&
          entry.split(entry.includes("##") ? "##" : "#", 1)[0] === itemName)) return true;
    }
    return containsItemName(part, itemName, skipDefinition, hasEncodedRewards);
  });
}

function validateEvidencePath(
  evidenceRef: string | undefined,
  issuePath: string,
  repositoryRoot: string,
  issues: WeaponBalanceEvidenceIssue[]
): string | undefined {
  if (!evidenceRef?.trim()) {
    addError(
      issues,
      "evidence_ref_missing",
      issuePath,
      "display-eligible records require a repository evidence path"
    );
    return undefined;
  }

  const pathPart = evidenceRef.split("#", 1)[0]?.trim();
  if (!pathPart) {
    addError(
      issues,
      "evidence_ref_path_missing",
      issuePath,
      "evidenceRef must begin with a repository-relative file path"
    );
    return undefined;
  }

  const resolved = path.resolve(repositoryRoot, pathPart.replaceAll("/", path.sep));
  const relative = path.relative(repositoryRoot, resolved);
  if (
    path.isAbsolute(pathPart) ||
    relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    addError(
      issues,
      "evidence_ref_outside_repository",
      issuePath,
      "evidenceRef must resolve to a file inside the repository"
    );
    return undefined;
  }

  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    addError(
      issues,
      "evidence_ref_not_found",
      issuePath,
      `evidence file does not exist: ${pathPart}`
    );
    return undefined;
  }

  return toRepositoryPath(repositoryRoot, resolved);
}

function readJson(root: string, file: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(root, file), "utf8").replace(/^\uFEFF/, ""));
}

function listedJsonFiles(root: string, directory: string, tag: string, suffix = ""): string[] {
  const manifest = `${directory}/list.xml`;
  const source = fs.readFileSync(path.join(root, manifest), "utf8");
  if (XMLValidator.validate(source) !== true) throw new Error(`${manifest}: invalid XML`);
  const entries: unknown = new XMLParser({ parseTagValue: false }).parse(source).root?.[tag];
  return (Array.isArray(entries) ? entries : [entries]).map((entry: unknown) => {
    if (typeof entry !== "string" || !entry || entry.includes("\\") || entry.includes(":") ||
        entry.split("/").some(part => !part || part === ".." || part === ".") ||
        !(entry + suffix).endsWith(".json")) throw new Error(`${manifest}: invalid <${tag}> entry`);
    return `${directory}/${entry}${suffix}`;
  });
}

function addReference(index: Map<string, string[]>, name: string, reference: string): void {
  const existing = index.get(name);
  if (!existing) index.set(name, [reference]);
  else if (!existing.includes(reference)) existing.push(reference);
}

function indexCatalogs(root: string, files: string[], extractNames: (value: unknown) => string[]) {
  const result = new Map<string, string[]>();
  for (const file of files) {
    for (const name of extractNames(readJson(root, file))) addReference(result, name, file);
  }
  return result;
}

function extractCraftingNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (isObject(entry) ? entry.name : undefined))
    .filter((name): name is string => typeof name === "string");
}

function extractKshopNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (isObject(entry) ? entry.item : undefined))
    .filter((name): name is string => typeof name === "string");
}

function toRepositoryPath(repositoryRoot: string, absolutePath: string): string {
  return path.relative(repositoryRoot, absolutePath).split(path.sep).join("/");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function addError(
  issues: WeaponBalanceEvidenceIssue[],
  code: string,
  issuePath: string,
  message: string
): void {
  issues.push({ severity: "error", code, path: issuePath, message });
}
