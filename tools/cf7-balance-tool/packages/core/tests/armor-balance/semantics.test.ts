import { describe, expect, it } from "vitest";

import {
  ARMOR_MAGIC_DAMAGE_TYPES,
  computeArmorRow,
  parseArmorMagicDefence,
  resolveArmorType,
  validateArmorMagicDefence
} from "../../src/index.js";

describe("armor type and magic defence semantics", () => {
  it("resolves ArmorType from XML <use> and rejects unknown slots", () => {
    expect(resolveArmorType("手部装备")).toBe("glove");
    expect(resolveArmorType(" 颈部装备 ")).toBe("necklace");
    for (const use of ["头部装备", "上装装备", "下装装备", "脚部装备"]) {
      expect(resolveArmorType(use)).toBe("standard");
    }
    expect(() => resolveArmorType("主手武器", "item.use")).toThrow(/item\.use/);
    expect(() => resolveArmorType("")).toThrow(/不支持的防具部位/);
  });

  it("parses empty, single-element, and multi-element magicdefence linearly", () => {
    expect(parseArmorMagicDefence(undefined, "md")).toEqual({
      rawEntries: {},
      allAttributeValue: 0,
      effectiveByType: {},
      totalScore: 0,
      maxSingleEffective: 0,
      maxSingleKey: undefined
    });

    const hardenedFist = parseArmorMagicDefence(
      { 基础: 10, 蚀: 10, 冷: 10, 热: 10, 电: 10, "#text": "" },
      "硬化巨拳.data.magicdefence"
    );
    expect(hardenedFist.totalScore).toBe(50);
    expect(hardenedFist.maxSingleEffective).toBe(10);
    expect(hardenedFist.allAttributeValue).toBe(0);
    expect(hardenedFist.effectiveByType).toEqual({
      基础: 10,
      蚀: 10,
      冷: 10,
      热: 10,
      电: 10
    });
  });

  it("expands positive 全属性 across all 8 runtime magic damage types to eliminate the 1x vs 8x loophole", () => {
    const viaAllAttr = parseArmorMagicDefence({ 全属性: 20 }, "all");
    const explicitEight = parseArmorMagicDefence(
      Object.fromEntries(ARMOR_MAGIC_DAMAGE_TYPES.map((key) => [key, 20])),
      "eight"
    );

    expect(viaAllAttr.totalScore).toBe(160);
    expect(viaAllAttr.totalScore).toBe(explicitEight.totalScore);
    expect(viaAllAttr.effectiveByType).toEqual(explicitEight.effectiveByType);
    expect(viaAllAttr.maxSingleEffective).toBe(20);

    // Matches DressupInitializer runtime composition: 全属性 adds onto specific overrides
    const mixed = parseArmorMagicDefence({ 全属性: 30, 冲: -20, 电: -10 }, "mixed");
    expect(mixed.effectiveByType.冲).toBe(10);
    expect(mixed.effectiveByType.电).toBe(20);
    expect(mixed.effectiveByType.基础).toBe(30);
    expect(mixed.totalScore).toBe(210);
    expect(mixed.maxSingleEffective).toBe(30);

    // Negative 全属性 is not expanded in DressupInitializer (checks > 0 only)
    const negativeAll = parseArmorMagicDefence({ 全属性: -80 }, "negAll");
    expect(negativeAll.allAttributeValue).toBe(-80);
    expect(negativeAll.totalScore).toBe(-80);
    expect(negativeAll.maxSingleEffective).toBe(0);
  });

  it("rejects malformed or non-finite magicdefence entries", () => {
    expect(() => parseArmorMagicDefence("20", "md")).toThrow(/需要对象/);
    expect(() => parseArmorMagicDefence({ 毒: "abc" }, "md")).toThrow(/需要有限数值/);
  });

  it("validates per-element cap independently while enforcing C31 全属性 rules", () => {
    // 硬化巨拳 5x10 (Lv18, maxCap=28.6): sum=50 > 28.6, but each element 10 <= 28.6 -> PASS
    const fistAfter = parseArmorMagicDefence(
      { 基础: 10, 蚀: 10, 冷: 10, 热: 10, 电: 10 },
      "硬化巨拳.data.magicdefence"
    );
    expect(() =>
      validateArmorMagicDefence({
        itemName: "硬化巨拳",
        use: "手部装备",
        magicDefMaxCap: 28.6,
        breakdown: fistAfter
      })
    ).not.toThrow();

    // Single element over cap -> FAIL naming offending key
    const overSingle = parseArmorMagicDefence({ 电: 30, 热: 10 }, "over");
    expect(() =>
      validateArmorMagicDefence({
        itemName: "超标护甲",
        use: "上装装备",
        magicDefMaxCap: 28.6,
        breakdown: overSingle
      })
    ).toThrow(/电=30/);

    // 全属性 <= 15 allowed on upper/lower body if within maxCap
    const validAll = parseArmorMagicDefence({ 全属性: 15 }, "fenrirChest");
    expect(() =>
      validateArmorMagicDefence({
        itemName: "芬里尔胸甲",
        use: "上装装备",
        magicDefMaxCap: 37,
        breakdown: validAll
      })
    ).not.toThrow();

    // 全属性 > 15 on chest/legs -> FAIL
    expect(() =>
      validateArmorMagicDefence({
        itemName: "超标胸甲",
        use: "下装装备",
        magicDefMaxCap: 37,
        breakdown: parseArmorMagicDefence({ 全属性: 16 }, "overAll")
      })
    ).toThrow(/封顶 15/);

    // 全属性 on head/hand/foot/necklace -> FAIL
    for (const slot of ["头部装备", "手部装备", "脚部装备", "颈部装备"]) {
      expect(() =>
        validateArmorMagicDefence({
          itemName: "非上下身全抗",
          use: slot,
          magicDefMaxCap: slot === "颈部装备" ? 0 : 37,
          breakdown: parseArmorMagicDefence({ 全属性: 10 }, "badSlot")
        })
      ).toThrow(/仅允许上装装备\/下装装备/);
    }

    // Combined 全属性 + explicit element exceeding maxCap -> FAIL
    expect(() =>
      validateArmorMagicDefence({
        itemName: "叠加超标胸甲",
        use: "上装装备",
        magicDefMaxCap: 28.6,
        breakdown: parseArmorMagicDefence({ 全属性: 15, 毒: 15 }, "combo")
      })
    ).toThrow(/毒=30/);

    // Negative 全属性 rejected in formula mode
    expect(() =>
      validateArmorMagicDefence({
        itemName: "负全抗",
        use: "上装装备",
        magicDefMaxCap: 37,
        breakdown: parseArmorMagicDefence({ 全属性: -10 }, "neg")
      })
    ).toThrow(/负向全属性抗性/);

    // Necklace: magicDefMaxCap = 0 blocks any positive resist, allows debuff
    expect(() =>
      validateArmorMagicDefence({
        itemName: "正向抗性项链",
        use: "颈部装备",
        magicDefMaxCap: 0,
        breakdown: parseArmorMagicDefence({ 基础: 10 }, "neckPos")
      })
    ).toThrow(/基础=10/);
    expect(() =>
      validateArmorMagicDefence({
        itemName: "负向抗性项链",
        use: "颈部装备",
        magicDefMaxCap: 0,
        breakdown: parseArmorMagicDefence({ 毒: -10 }, "neckNeg")
      })
    ).not.toThrow();
  });

  it("integrates glove ArmorType with computeArmorRow for 硬化巨拳 and 火凤手甲", () => {
    const fistMd = parseArmorMagicDefence(
      { 基础: 10, 蚀: 10, 冷: 10, 热: 10, 电: 10 },
      "硬化巨拳.data.magicdefence"
    );
    const fistM0 = computeArmorRow({
      level: 18,
      defence: 175,
      hp: 175,
      mp: 30,
      damageBonus: 0,
      weaponBonus: 0,
      weight: 11,
      punchBonus: 85,
      magicDefence: fistMd.totalScore,
      extraWeightLayers: 0,
      type: resolveArmorType("手部装备")
    });
    expect(fistM0.currentScore).toBe(945);
    expect(fistM0.balanceScore).toBe(470);

    const fistM3 = computeArmorRow({
      level: 18,
      defence: 175,
      hp: 175,
      mp: 30,
      damageBonus: 0,
      weaponBonus: 0,
      weight: 11,
      punchBonus: 85,
      magicDefence: fistMd.totalScore,
      extraWeightLayers: 3,
      type: resolveArmorType("手部装备")
    });
    expect(fistM3.currentScore).toBe(945);
    expect(Math.abs(fistM3.currentScore / fistM3.weightedScore - 1)).toBeLessThan(0.05);

    // 火凤手甲 (Lv26, w=1.5, M=2, def=170, hp=70, mp=60, dmg=25, knifepower=90) fits within ±5% under glove formula
    const phoenixGlove = computeArmorRow({
      level: 26,
      defence: 170,
      hp: 70,
      mp: 60,
      damageBonus: 25,
      weaponBonus: 90,
      weight: 1.5,
      punchBonus: 0,
      magicDefence: 10,
      extraWeightLayers: 2,
      type: resolveArmorType("手部装备")
    });
    expect(phoenixGlove.currentScore).toBeCloseTo(863.4375, 4);
    expect(Math.abs(phoenixGlove.currentScore / phoenixGlove.weightedScore - 1)).toBeLessThan(0.05);
  });
});
