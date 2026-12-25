import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { XMLParser } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { parseArmorBalancePlan } from "@cf7-balance-tool/core";
import { dualArmorPriceBasis, loadDualArmorEvidence } from "../src/armor-dual-price.js";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const plan = new XMLParser({ ignoreAttributes: false }).parse(
  fs.readFileSync(new URL("../../../records/armor-balance-plan.xml", import.meta.url), "utf8"),
);
const { records } = parseArmorBalancePlan(plan);
const gear = records.filter(record => record.itemName.startsWith("3XF特勤"));
const helmet = gear.find(record => record.itemName === "3XF特勤头盔")!;
const evidence = loadDualArmorEvidence(root);

describe("3XF dual armor price evidence", () => {
  it("links each live recipe to its own product and both donors, without bypassing formula checks", () => {
    expect(gear).toHaveLength(5);
    for (const record of gear) {
      expect(record.balanceMode).toBe("formula");
      expect(record.adoptedGoldPrice).toBe(166400);
      expect(dualArmorPriceBasis(record, () => evidence)).toBe(161200);
    }
  });

  it("keeps ordinary prices independent and rejects use on a different product", () => {
    const other = records.find(record => record.itemName === "重装特勤头盔")!;
    expect(dualArmorPriceBasis(other, () => { throw Error("unexpected price override"); })).toBeUndefined();
    expect(() => dualArmorPriceBasis({ ...helmet, itemName: other.itemName }, () => evidence)).toThrow(/仅限/);
  });

  it("does not accept legacy exemptions, price layers, or a different approved price", () => {
    for (const patch of [{ balanceMode: "exception" as const }, { priceLayers: 1 },
      { adoptedGoldPrice: 166401 }, { budgetBreakdown: [] }, { sourceFile: "data/items/防具_0-19级.xml" }]) {
      expect(() => dualArmorPriceBasis({ ...helmet, ...patch }, () => evidence)).toThrow(/ABR-PRICE-005/);
    }
  });

  const recipe = evidence.recipes.find(r => r.name === helmet.itemName)!;
  const verify = (rows: typeof evidence.recipes) => dualArmorPriceBasis(helmet, () => ({ ...evidence, recipes: rows }));

  it("rejects missing, ambiguous, misdirected, or paid recipes", () => {
    for (const rows of [[], [recipe, recipe], [{ ...recipe, name: "3XF特勤军靴" }],
      [{ ...recipe, recipeId: "craft.commune-armor.020" }], [{ ...recipe, kprice: 1 }], [{ ...recipe, price: 0 }]]) {
      expect(() => verify(rows)).toThrow(/配方/);
    }
  });

  it("requires both exact same-slot armors once each, including when a substitute has the same price", () => {
    const rest = recipe.materials.filter(part => !part.startsWith("3XF士兵头盔#"));
    for (const materials of [rest, [...rest, "3XF士兵军靴#1"], [...rest, "3XF士兵头盔#2"],
      [...rest, "特战队员头部装备#1"], [...recipe.materials, "3XF士兵头盔#1"], [...recipe.materials, "增效剂#1"]]) {
      expect(() => verify([{ ...recipe, materials }])).toThrow(/ABR-PRICE-005/);
    }
  });

  it("rejects stale catalog evidence even with the original recipe unchanged", () => {
    for (const patch of [{ use: "脚部装备" }, { price: 1 }, { type: "武器" }]) {
      const items = new Map(evidence.items);
      items.set("3XF士兵头盔", { ...items.get("3XF士兵头盔")!, ...patch });
      expect(() => dualArmorPriceBasis(helmet, () => ({ ...evidence, items }))).toThrow(/ABR-PRICE-005/);
    }
  });
});
