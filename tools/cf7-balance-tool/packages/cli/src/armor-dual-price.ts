import fs from "node:fs";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import type { ArmorBalancePlanRecord } from "@cf7-balance-tool/core";

// ABR-PRICE-005 applies only to these five same-slot restorations. A recipe
// cannot opt in merely by charging two items or declaring a high price layer.
const RULE = "ABR-PRICE-005";
const RECIPES = "data/crafting/公社防具.json";
const RESTORATIONS = new Map<string, readonly [string, string, string, string]>([
  ["3XF特勤头盔", ["016", "头部装备", "3XF士兵头盔", "特战队员头部装备"]],
  ["3XF特勤上装", ["017", "上装装备", "3XF士兵上装", "特战队员战术背心"]],
  ["3XF特勤下装", ["018", "下装装备", "3XF士兵下装", "特战队员战术裤"]],
  ["3XF特勤手套", ["019", "手部装备", "3XF士兵手套", "特战队员手套"]],
  ["3XF特勤军靴", ["020", "脚部装备", "3XF士兵军靴", "特战队员鞋子"]],
]);

interface Item { type: string; use: string; price: number; setId?: string }
interface Recipe { recipeId: string; name: string; price: number; kprice: number; materials: string[] }
interface Evidence { items: Map<string, Item | null>; recipes: Recipe[] }

export function loadDualArmorEvidence(root: string): Evidence {
  const xml = new XMLParser();
  const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8").replace(/^\uFEFF/, "");
  const list = xml.parse(read("data/crafting/list.xml")).root.list;
  if (!Array.isArray(list) || list.filter(x => x === "公社防具").length !== 1) {
    throw new Error(RULE + " 需要唯一启用的公社防具配方表");
  }
  const recipes = JSON.parse(read(RECIPES)) as Recipe[];
  if (!Array.isArray(recipes)) throw new Error(RECIPES + " 需要配方数组");
  const items = new Map<string, Item | null>();
  for (const file of xml.parse(read("data/items/list.xml")).root.items) {
    const rows = xml.parse(read("data/items/" + file)).root?.item;
    if (!rows) continue;
    for (const row of Array.isArray(rows) ? rows : [rows]) {
      // Duplicate names in unrelated catalogs are legal; reject ambiguous inputs here.
      items.set(row.name, items.has(row.name) ? null : row);
    }
  }
  return { items, recipes };
}

/** Nominal input value used only for the approved gold-price comparison.
 * The workbook price, score, stat caps, and the actual crafting fee are unchanged. */
export function dualArmorPriceBasis(
  record: ArmorBalancePlanRecord,
  load: () => Evidence,
): number | undefined {
  const spec = RESTORATIONS.get(record.itemName);
  if (!spec && !record.budgetBreakdown.some(entry => entry.ruleRef === RULE)) return undefined;
  const label = record.itemName + " / " + RULE;
  if (!spec || record.sourceFile !== "data/items/防具_20-39级.xml" || record.balanceMode !== "formula") {
    throw new Error(label + " 仅限 3XF 特勤五件的公式记录");
  }
  const [suffix, slot, first, second] = spec;
  const id = "craft.commune-armor." + suffix;
  const [entry] = record.budgetBreakdown;
  if (record.budgetBreakdown.length !== 1 || entry?.code !== "acquisition.crafting" ||
      entry.delta !== 2 || entry.ruleRef !== RULE || entry.evidenceRef !== RECIPES + "#" + id ||
      record.weightLayers !== 2 || record.priceLayers !== 0 || record.category !== 0.5 ||
      record.damageTypeFactor !== 1 || record.kpointEvidenceRef !== undefined) {
    throw new Error(label + " 合成证据或预算与核准方案不符");
  }
  const { recipes, items } = load();
  const matches = recipes.filter(r => r.recipeId === id || r.name === record.itemName);
  const [recipe] = matches;
  const product = items.get(record.itemName);
  if (matches.length !== 1 || recipe?.recipeId !== id || recipe.name !== record.itemName ||
      !Array.isArray(recipe.materials) || recipe.kprice !== 0 || recipe.price !== 5000 ||
      product?.type !== "防具" || product.use !== slot || product.setId !== "xf3_spec" ||
      product.price !== 166400 || record.adoptedGoldPrice !== product.price) {
    throw new Error(label + " 配方、成品或核准价格不符");
  }
  const required = new Set<string>([first, second]);
  let equipment = 0;
  let materials = 0;
  for (const part of recipe.materials) {
    const match = typeof part === "string" && /^([^#]+)#([1-9]\d*)$/.exec(part);
    if (!match) throw new Error(label + " 非法配方用料");
    const name = match[1]!;
    const quantity = Number(match[2]);
    const item = items.get(name);
    if (!item || !Number.isSafeInteger(item.price) || item.price <= 0 || !Number.isSafeInteger(quantity)) {
      throw new Error(label + " 用料缺失、重名或价格无效 " + name);
    }
    if (item.type === "防具" && item.use === slot && quantity === 1 && required.delete(name)) {
      equipment += item.price;
    } else if (item.type === "收集品" && item.use === "材料") {
      materials += item.price * quantity;
    } else {
      throw new Error(label + " 前置防具或材料不符 " + name);
    }
  }
  if (required.size || equipment !== 116200 || materials !== 40000) {
    throw new Error(label + " 双前置防具或材料标价发生变化，需重新核定");
  }
  return equipment + materials + recipe.price;
}
