import { describe, expect, it } from "vitest";
import {
  armorCraftingRecipeRef,
  armorItemScope,
  armorKShopFile,
  readArmorCraftingKPointCost,
  readArmorKShopPrices,
} from "../src/armor-acquisition.js";

describe("armor K-point acquisition evidence", () => {
  it("requires an exact explicit scope and keeps full coverage as the default", () => {
    expect(armorItemScope([], ["甲", "乙"])).toBeUndefined();
    expect([...armorItemScope(["--items", "甲,乙"], ["甲", "乙"])!]).toEqual(["甲", "乙"]);
    for (const request of ["甲,未知", "甲,甲", "甲,", ""]) {
      expect(() => armorItemScope(["--items", request], ["甲", "乙"])).toThrow();
    }
  });

  const kshopRef = "data/kshop/A兵团官方周边直营店.json";
  const craftRef = "data/crafting/进阶防具.json#craft.unified61.chest";
  const recipe = { recipeId: "craft.unified61.chest", name: "统合61式胸甲", price: 60000, kprice: 400 };

  it("reads retail K-shop prices and rejects crafting recipes as retail evidence", () => {
    expect(armorKShopFile(kshopRef)).toBe(kshopRef);
    expect(readArmorKShopPrices([{ item: "钛合金61式胸甲", price: 6000 }], kshopRef).get("钛合金61式胸甲")).toBe(6000);
    expect(readArmorKShopPrices([{ item: "钛合金61式胸甲", price: "6000" }], kshopRef).get("钛合金61式胸甲")).toBe(6000);
    expect(() => armorKShopFile(craftRef)).toThrow(/data\/kshop/);
    expect(() => armorKShopFile("data/kshop/../secret.json")).toThrow();
  });

  it("reads the exact paid crafting recipe kprice without confusing it with gold price", () => {
    expect(armorCraftingRecipeRef(craftRef)).toEqual({
      file: "data/crafting/进阶防具.json",
      recipeId: "craft.unified61.chest",
    });
    const matched = readArmorCraftingKPointCost([{ ...recipe, recipeId: "other", kprice: 1 }, recipe], craftRef);
    expect(matched).toEqual({ itemName: "统合61式胸甲", kprice: 400 });
  });

  it("rejects absent, duplicate, non-positive, or malformed crafting K-point recipes", () => {
    expect(() => readArmorCraftingKPointCost([recipe], "data/crafting/进阶防具.json")).toThrow(/recipeId/);
    expect(() => readArmorCraftingKPointCost([], craftRef)).toThrow(/唯一/);
    expect(() => readArmorCraftingKPointCost([recipe, recipe], craftRef)).toThrow(/重复/);
    for (const kprice of [undefined, 0, -1, 1.5, "400", Infinity, NaN]) {
      expect(() => readArmorCraftingKPointCost([{ ...recipe, kprice }], craftRef)).toThrow(/正整数/);
    }
  });

  it("rejects evidence outside supported acquisition tables", () => {
    expect(() => armorCraftingRecipeRef(kshopRef)).toThrow(/data\/crafting/);
    expect(() => armorCraftingRecipeRef("data/crafting/../../outside.json#x")).toThrow();
  });
});
