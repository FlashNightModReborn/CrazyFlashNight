import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { WeaponBalanceAuditRecord } from "@cf7-balance-tool/core";
import {
  buildWeaponAcquisitionIndex,
  validateWeaponBalanceEvidence,
  type WeaponPriceEvidenceContext
} from "../src/index.js";

function createRecord(
  code:
    | "acquisition.crafting"
    | "acquisition.gold-standard"
    | "acquisition.kshop"
    | "acquisition.high-price"
    | "acquisition.unverified",
  evidenceRef: string
): WeaponBalanceAuditRecord {
  const positiveLayer =
    code === "acquisition.crafting" ||
    code === "acquisition.kshop" ||
    code === "acquisition.high-price";
  const ruleRef =
    code === "acquisition.gold-standard"
      ? "WBR-WL-003"
      : code === "acquisition.unverified"
        ? "WBR-WL-005"
        : "WBR-WL-001";
  return {
    auditRef: "weapon:test:data",
    itemName: "test",
    profileKey: "data",
    dualWield: 1,
    pierce: 1,
    damageType: 1,
    shotgun: 1,
    magPrice: 200,
    weightLayers: positiveLayer ? 1 : 0,
    category: 1,
    formula: 1,
    status: "confirmed",
    displayEligible: true,
    inputDigest: "fnv1a32:00000000",
    sourceDigest: `sha256:${"0".repeat(64)}`,
    budgetBreakdown: [
      {
        code,
        delta: positiveLayer ? 1 : 0,
        ruleRef,
        evidenceRef
      }
    ],
    ruleRefs: [
      {
        id: ruleRef,
        target: "input.weightLayers",
        evidenceRef
      }
    ]
  };
}

describe("weapon balance project evidence", () => {
  function tacticalFixture(root: string, overrides: Record<string, string> = {}) {
    const fields = {
      name: "测试战术枪", type: "武器", use: "手枪",
      allowedModTags: "等级校正", inherentTags: "电力,NOAH",
      blockedTags: "导轨基座,枪口,弹匣,下导轨,瞄具,枪机,外部紧固,表面涂层,弹药,机匣内构,核心模块,枪管",
      data: "<modslot>1</modslot>", ...overrides
    };
    const relative = "data/items/武器_test.xml";
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `<root><item>${Object.entries(fields).map(([key, value]) =>
      `<${key}>${value}</${key}>`).join("")}</item></root>`, "utf8");
    const record = createRecord("acquisition.gold-standard", relative);
    record.itemName = "测试战术枪";
    record.weightLayers = 1;
    record.budgetBreakdown = [{code:"mechanic.tactical-mod-lock", delta:1,
      ruleRef:"WBR-WL-010", evidenceRef:relative}];
    record.ruleRefs = [{id:"WBR-WL-010",target:"input.weightLayers",evidenceRef:relative}];
    return record;
  }

  it("confirms tactical compensation from the actual closed mod policy without a price layer", () => {
    withFixtureRepository(root => {
      const record = tacticalFixture(root);
      expect(validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root)))
        .toEqual({valid:true, displayEligible:true, issues:[]});
      expect(record.priceLayers).toBeUndefined();
    });
  });

  it.each([
    {allowedModTags:"等级校正,弹匣"},
    {allowedModTags:""},
    {inherentTags:"NOAH"},
    {inherentTags:"电力"},
    {data:"<modslot>2</modslot>"},
    {data:"<modslot>0</modslot>"},
    {blockedTags:"枪口,弹匣"},
    {blockedTags:"导轨基座,枪口,弹匣,下导轨,瞄具,枪机,外部紧固,表面涂层,弹药,机匣内构,核心模块,枪管,等级校正"}
  ])("rejects tactical compensation after mod-policy drift: %j", overrides => {
    withFixtureRepository(root => {
      const record = tacticalFixture(root, overrides);
      const result = validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root));
      expect(result.displayEligible).toBe(false);
      expect(result.issues.map(issue => issue.code)).toContain("tactical_mod_lock_policy_mismatch");
    });
  });

  it("checks the exact tactical weapon and the effective variant slot", () => {
    withFixtureRepository(root => {
      const record = tacticalFixture(root, {data_2:"<modslot>2</modslot>"});
      record.profileKey = "data_2";
      expect(validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root))
        .issues.map(issue => issue.code)).toContain("tactical_mod_lock_policy_mismatch");
      record.itemName = "另一个战术枪";
      expect(validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root))
        .issues.map(issue => issue.code)).toContain("tactical_mod_lock_item_mismatch");
    });
  });

  function highPriceFixture(root: string) {
    writeJson(root, "data/shops/npcs/Pig.json", { schema: "npc-shop.v2", shopId: "Pig", catalog: { "53": "QJZ171" } });
    const record = createRecord("acquisition.high-price", "data/shops/npcs/Pig.json#catalog.53");
    record.itemName = "QJZ171";
    record.priceLayers = 1;
    record.category = 2;
    for (const [id, target] of [
      ["WBR-MAP-002", "pricing.priceLayers"], ["WBR-PL-001", "pricing.priceLayers"],
      ["WBR-PL-003", "pricing.priceLayers"], ["WBR-PRICE-001", "pricing.goldPrice"],
      ["WBR-PRICE-002", "pricing.priceRatio"], ["WBR-PRICE-003", "pricing.priceLayers"]
    ] as const) record.ruleRefs.push({ id, target, evidenceRef: "data/shops/npcs/Pig.json" });
    const context: WeaponPriceEvidenceContext = {
      itemName: "QJZ171", profileKey: "data", itemUse: "长枪", itemPrice: 460000,
      runtimeInputs: { level: 37, power: 888, interval: 240, capacity: 60, weight: 24, impact: 4 }
    };
    return { record, context };
  }

  it("requires a published mapping, current shelf, fair price and no extra sources for zero-delta gold", () => {
    withFixtureRepository((root) => {
      const { record, context } = highPriceFixture(root);
      const shelf = "data/shops/npcs/Pig.json#catalog.80";
      writeJson(root, "data/shops/npcs/Pig.json", { schema: "npc-shop.v2", shopId: "Pig", catalog: { "80": "混沌使者" } });
      record.itemName = context.itemName = "混沌使者";
      record.category = 1.5;
      context.itemPrice = 510000;
      context.runtimeInputs.level = 55;
      const gold = createRecord("acquisition.gold-standard", shelf);
      record.auditRef = "weapon:混沌使者:data";
      record.weightLayers = 0;
      record.budgetBreakdown = gold.budgetBreakdown;
      record.ruleRefs[0] = gold.ruleRefs[0]!;
      const file = "tools/cf7-balance-tool/docs/weapon-balance-rulebook.md";
      const key = "WBR-MAP-002;weapon:混沌使者:data;priceLayers=1;dpsDelta=0";
      record.ruleRefs.push({ id: "WBR-MAP-001", target: "pricing.layerDomains", evidenceRef: shelf });
      record.ruleRefs.find(r => r.id === "WBR-MAP-002")!.evidenceRef = file + "#" + key;
      record.ruleRefs.find(r => r.id === "WBR-PL-003")!.evidenceRef = shelf;
      const codes = () => validateWeaponBalanceEvidence(record.itemName, record,
        buildWeaponAcquisitionIndex(root), context).issues.map(i => i.code);
      expect(codes()).toContain("high_price_mapping_unverified");
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), "`" + key + "`");
      expect(codes()).toEqual([]);
      context.itemPrice = 100;
      expect(codes()).toContain("high_price_outside_audit_band");
      context.itemPrice = 510000;
      const turret = path.join(root, "scripts/类定义/CfxAncientTurretPatch.as");
      const sound = 'static var CHAOS:String = "混沌使者";\n' +
        'return nm == CfxAncientTurretPatch.CHAOS || dr == "枪-长枪-混沌使者";\n';
      fs.mkdirSync(path.dirname(turret), { recursive: true });
      fs.writeFileSync(turret, sound);
      expect(codes()).toEqual([]);
      for (const grant of ['give("混沌使者");', 'give(CfxAncientTurretPatch.CHAOS);']) {
        fs.writeFileSync(turret, sound + grant);
        expect(codes()).toContain("high_price_unreviewed_acquisition");
      }
      fs.writeFileSync(turret, sound);
      writeJson(root, "data/shops/npcs/Pig.json", { schema: "npc-shop.v2", shopId: "Pig", catalog: { "54": "混沌使者" } });
      expect(codes()).toContain("high_price_gold_shop_mismatch");
      writeJson(root, "data/tasks/reward.json", { rewards: [["混沌使者", 1]] });
      expect(codes()).toContain("high_price_unreviewed_acquisition");
    });
  });

  it("confirms independent gold price mapping against current acquisition and price", () => {
    withFixtureRepository((root) => {
      const { record, context } = highPriceFixture(root);
      writeJson(root, "data/items/test.json", { item: { name: "QJZ171", type: "武器" } });
      expect(validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root), context))
        .toEqual({ valid: true, displayEligible: true, issues: [] });
      const cheap = validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root),
        { ...context, itemPrice: 280000 });
      expect(cheap.issues.map((issue) => issue.code)).toContain("high_price_outside_audit_band");
      const expensive = validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root),
        { ...context, itemPrice: 600000 });
      expect(expensive.displayEligible).toBe(false);
      delete record.priceLayers;
      expect(validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root), context)
        .issues.map((issue) => issue.code)).toContain("high_price_mapping_unverified");
    });
  });

  it("uses price dual wield 1.5, independently of DPS dual wield 2", () => {
    withFixtureRepository((root) => {
      const { record, context } = highPriceFixture(root);
      record.dualWield = 2;
      context.itemUse = "手枪";
      context.itemPrice = 370000; // 1.5 yields ratio 1.202; DPS divisor 2 would incorrectly reject.
      expect(validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root), context).valid)
        .toBe(true);
    });
  });

  it.each([
    ["data/crafting/武器合成.json", [{ name: "QJZ171" }], "high_price_other_acquisition"],
    ["data/kshop/shop.json", [{ item: "QJZ171" }], "high_price_other_acquisition"],
    ["data/tasks/reward.json", { rewards: [["QJZ171", 1]] }, "high_price_unreviewed_acquisition"],
    ["data/items/gift.json", { name: "赠品包", type: "消耗品", items: ["QJZ171"] }, "high_price_unreviewed_acquisition"]
  ] as const)("rejects other or unreviewed acquisition at %s", (file, value, code) => {
    withFixtureRepository((root) => {
      const { record, context } = highPriceFixture(root);
      writeJson(root, file, value);
      const result = validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root), context);
      expect(result.displayEligible).toBe(false);
      expect(result.issues.map((issue) => issue.code)).toContain(code);
    });
  });

  it("distinguishes generated gun identities from acquisition in the same files", () => {
    withFixtureRepository(root => {
      const { record, context } = highPriceFixture(root);
      const check = () => validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root), context);
      const name = "QJZ171", id = "枪-长枪-Codex-QJZ171";
      const member = { dressupId: id, primaryItem: name };
      const gameplayFlags = { subweaponName: name };
      const files = {
        "atlas.v1.json": {
          itemsIndex: { [name]: { itemName: name, baseDressup: id, forms: { data: { gameplayFlags } } } },
          dressups: { [id]: { dressupId: id, gameplayFlags,
            identity: { primaryItem: name, primaryDisplayName: name, items: [name] } } }
        },
        "reload-families.v1.json": { families: { belt: { members: [member] } } },
        "svg-feasibility.v1.json": { packages: [{ dressups: [member] }] }
      };
      for (const [file, data] of Object.entries(files)) {
        const location = "data/gun-atlas/" + file;
        const metadata = { schemaVersion: "1.0.0", ...data };
        writeJson(root, location, metadata);
        expect(check().issues).toEqual([]);
        for (const extra of [{ rewards: [[name, 1]] }, { schemaVersion: "2.0.0" }]) {
          writeJson(root, location, { ...metadata, ...extra });
          expect(check().issues).toContainEqual(expect.objectContaining({
            code: "high_price_unreviewed_acquisition", message: expect.stringContaining(file)
          }));
        }
        writeJson(root, location, metadata);
      }
      writeJson(root, "data/gun-atlas/new.json", { schemaVersion: "1.0.0", ...files["atlas.v1.json"] });
      expect(check().issues).toContainEqual(expect.objectContaining({
        code: "high_price_unreviewed_acquisition", message: expect.stringContaining("new.json")
      }));
    });
  });

  it("accepts the display catalog, recipe input and task requirements while retaining other generated reward checks", () => {
    withFixtureRepository(root => {
      const { record, context } = highPriceFixture(root);
      const check = () => validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root), context);
      writeJson(root, "data/tooltip/tooltip-catalog.json", {
        items: { QJZ171: { name: "QJZ171" } },
        recipes: { 钛合金QJZ171: { materials: [{ name: "QJZ171" }] } }
      });
      writeJson(root, "data/crafting/武器合成.json", [{ name: "钛合金QJZ171", materials: ["QJZ171#1"] }]);
      writeJson(root, "data/task/active.json", { tasks: [{ finish_submit_items: ["QJZ171#1"], rewards: ["钛合金QJZ171#1"] }] });
      writeJson(root, "data/task/retired.json", { tasks: [{ rewards: ["QJZ171#1"] }] });
      expect(check().issues).toEqual([]);
      writeJson(root, "data/rewards/choice-rewards.runtime.json", { bundles: [{ items: [{ name: "QJZ171" }] }] });
      expect(check().issues).toContainEqual(expect.objectContaining({
        code: "high_price_unreviewed_acquisition", message: expect.stringContaining("choice-rewards.runtime.json")
      }));
    });
  });

  it.each([
    ["data/task/active.json", { tasks: [{ rewards: ["QJZ171#1"] }] }],
    ["data/task/active.json", { tasks: [{ challenge: { rewards: ["QJZ171#2#二阶"] } }] }],
    ["data/task/active.json", { tasks: [{ rewards: ["QJZ171##2"] }] }],
    ["data/achievement/active.json", { achievements: [{ rewards: ["QJZ171#1"] }] }],
    ["data/rag/agent_saves/test/agent_tasks.json", { tasks: [{ rewards: ["QJZ171#1"] }] }],
    ["data/rag/agent_saves/test/task_reward_overrides.json", { "7": { extra_rewards: ["QJZ171#1"] } }]
  ] as const)("requires review for a game-format reward in %s (%j)", (file, value) => {
    withFixtureRepository(root => {
      const { record, context } = highPriceFixture(root);
      writeJson(root, file, value);
      const result = validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root), context);
      expect(result.displayEligible).toBe(false);
      expect(result.issues).toContainEqual(expect.objectContaining({
        code: "high_price_unreviewed_acquisition", message: expect.stringContaining(file)
      }));
    });
  });

  it("binds purchase evidence to both the loaded NPC shop and the exact shelf", () => {
    withFixtureRepository(root => {
      const { record, context } = highPriceFixture(root);
      const file = "data/shops/npcs/Pig.json";
      const check = () => validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root), context);
      writeJson(root, file, { schema: "npc-shop.v2", shopId: "Pig", catalog: { "53": { name: "QJZ171" } } });
      expect(check().issues).toEqual([]);
      writeJson(root, file, { schema: "npc-shop.v2", shopId: "Pig", catalog: { "53": "另一把枪", "54": "QJZ171" } });
      expect(check().issues.map(i => i.code)).toContain("high_price_gold_shop_mismatch");
      record.budgetBreakdown[0]!.evidenceRef = file + "#catalog.54";
      expect(check().issues.map(i => i.code)).toContain("gold_shop_slot_mismatch");
      record.ruleRefs[0]!.evidenceRef = file + "#catalog.54";
      expect(check().issues).toEqual([]);
      record.budgetBreakdown[0]!.evidenceRef = file;
      expect(check().issues.map(i => i.code)).toContain("high_price_gold_shop_mismatch");
      record.budgetBreakdown[0]!.evidenceRef = file + "#catalog.54";
      writeJson(root, "data/shops/npcs/Blue.json", { schema: "npc-shop.v2", shopId: "Blue", catalog: { "54": "QJZ171" } });
      writeList(root, "shops", "shops", ["npcs/Blue.json"]);
      expect(check().issues.map(i => i.code)).toContain("high_price_gold_shop_mismatch");
    });
  });

  it("only counts listed K shops and crafting outputs", () => {
    withFixtureRepository(root => {
      const { record, context } = highPriceFixture(root);
      const check = () => validateWeaponBalanceEvidence(record.itemName, record, buildWeaponAcquisitionIndex(root), context);
      writeJson(root, "data/kshop/archive.json", [{ item: "QJZ171" }]);
      writeJson(root, "data/crafting/archive.json", [{ name: "QJZ171" }]);
      expect(check().issues).toEqual([]);
      writeList(root, "kshop", "kshop", ["archive.json"]);
      expect(check().issues.map(i => i.code)).toContain("high_price_other_acquisition");
      writeList(root, "kshop", "kshop", ["shop.json"]);
      writeList(root, "crafting", "list", ["archive"]);
      expect(check().issues.map(i => i.code)).toContain("high_price_other_acquisition");
    });
  });

  it("preserves legacy shop identities and distinct same-item shelves", () => {
    withFixtureRepository(root => {
      const { record, context } = highPriceFixture(root);
      const file = "data/shops/npcs/Pig.json";
      writeJson(root, file, { Pig: { "53": "QJZ171", "56": { name: "QJZ171" } }, Blue: { "53": "另一把枪" } });
      const index = buildWeaponAcquisitionIndex(root);
      expect(index.goldShopRefsByItem.get("QJZ171")).toEqual([file + "#Pig.53", file + "#Pig.56"]);
      record.budgetBreakdown[0]!.evidenceRef = file + "#Pig.56";
      record.ruleRefs[0]!.evidenceRef = file + "#Pig.53";
      expect(validateWeaponBalanceEvidence("QJZ171", record, index, context).displayEligible).toBe(true);
      record.budgetBreakdown[0]!.evidenceRef = file + "#Blue.53";
      expect(validateWeaponBalanceEvidence("QJZ171", record, index, context).displayEligible).toBe(false);
    });
  });

  it("rejects an incomplete listed shop or duplicate active shop identity", () => {
    withFixtureRepository(root => {
      const file = "data/shops/npcs/Blue.json";
      writeList(root, "shops", "shops", ["npcs/Pig.json", "npcs/Blue.json"]);
      expect(() => buildWeaponAcquisitionIndex(root)).toThrow(/Blue\.json/);
      writeJson(root, file, { schema: "npc-shop.v2", shopId: "Pig", catalog: {} });
      expect(() => buildWeaponAcquisitionIndex(root)).toThrow(/duplicate NPC shop/);
    });
  });

  it("rejects the wrong vendor or missing live price context despite valid mapping", () => {
    withFixtureRepository((root) => {
      const { record, context } = highPriceFixture(root);
      writeJson(root, "data/shops/npcs/other.json", { catalog: { "53": "另一把枪" } });
      record.budgetBreakdown[0]!.evidenceRef = "data/shops/npcs/other.json";
      expect(validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root), context)
        .issues.map((issue) => issue.code)).toContain("high_price_gold_shop_mismatch");
      expect(validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root))
        .issues.map((issue) => issue.code)).toContain("high_price_context_invalid");
    });
  });

  it("keeps exact AS2 item identities distinct and excludes dedicated focused fixtures", () => {
    withFixtureRepository((root) => {
      const { record, context } = highPriceFixture(root);
      const writeAs = (file: string, source: string) => {
        const absolute = path.join(root, file);
        fs.mkdirSync(path.dirname(absolute), { recursive: true });
        fs.writeFileSync(absolute, source, "utf8");
      };
      writeAs("scripts/类定义/Initializer/TitaniumSetRuntime.as", 'if (weapon.name == "钛合金QJZ171") {}');
      writeAs("scripts/类定义/Initializer/test/TitaniumSetRuntimeTest.as", 'weapon.name = "QJZ171";');
      writeAs("scripts/类定义/org/flashNight/arki/scene/Cf6EconomyRulesTest.as", 'weapon.name = "QJZ171";');
      writeJson(root, "data/unused/old_items/legacy.json", { item: { name: "QJZ171", type: "武器" } });
      writeJson(root, "data/arena/meta_teams.json", { teams: [{ primary: "QJZ171" }] });
      writeJson(root, "data/merc/mercenaries.json", { mercs: [{ primary: "QJZ171" }] });
      expect(validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root), context).valid)
        .toBe(true);
      // 斗兽掉落表仍须进入复核，不能随 NPC 配装一并放行。
      const dropFile = path.join(root, "data/arena/arena_drop_rules.xml");
      fs.writeFileSync(dropFile, "<root><drop>QJZ171</drop></root>", "utf8");
      expect(validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root), context)
        .issues.map((issue) => issue.code)).toContain("high_price_unreviewed_acquisition");
      fs.rmSync(dropFile);
      // 正式脚本即使自称test，仍要进入复核；单双引号都必须识别。
      for (const source of ['grant("QJZ171", 1);', "grant('QJZ171', 1);"]) {
        writeAs("scripts/逻辑/Test.as", source);
        expect(validateWeaponBalanceEvidence("QJZ171", record, buildWeaponAcquisitionIndex(root), context)
          .issues.map((issue) => issue.code)).toContain("high_price_unreviewed_acquisition");
      }
    });
  });

  it("verifies an exact crafting output and repository evidence path", () => {
    withFixtureRepository((root) => {
      writeJson(root, "data/crafting/武器合成.json", [
        { name: "测试步枪", materials: [] }
      ]);
      writeJson(root, "data/shops/npcs/shop.json", {
        schema: "npc-shop.v2",
        catalog: {}
      });
      writeJson(root, "data/kshop/shop.json", []);

      const index = buildWeaponAcquisitionIndex(root);
      const result = validateWeaponBalanceEvidence(
        "测试步枪",
        createRecord(
          "acquisition.crafting",
          "data/crafting/武器合成.json#name=测试步枪"
        ),
        index
      );

      expect(result).toEqual({ valid: true, displayEligible: true, issues: [] });
    });
  });

  it("rejects gold-standard when the item also has crafting and K-shop paths", () => {
    withFixtureRepository((root) => {
      writeJson(root, "data/crafting/武器合成.json", [{ name: "多源步枪" }]);
      writeJson(root, "data/shops/npcs/shop.json", {
        schema: "npc-shop.v2",
        shopId: "shop",
        catalog: { "0": "多源步枪" }
      });
      writeList(root, "shops", "shops", ["npcs/shop.json"]);
      writeJson(root, "data/kshop/shop.json", [{ item: "多源步枪" }]);

      const index = buildWeaponAcquisitionIndex(root);
      const result = validateWeaponBalanceEvidence(
        "多源步枪",
        createRecord(
          "acquisition.gold-standard",
          "data/shops/npcs/shop.json#catalog.0"
        ),
        index
      );
      const codes = result.issues.map((issue) => issue.code);

      expect(result.displayEligible).toBe(false);
      expect(codes).toEqual(
        expect.arrayContaining([
          "gold_standard_has_crafting_source",
          "gold_standard_has_kshop_source"
        ])
      );
    });
  });

  it("rejects a missing or non-repository evidence file", () => {
    withFixtureRepository((root) => {
      writeJson(root, "data/crafting/武器合成.json", [{ name: "测试步枪" }]);
      const index = buildWeaponAcquisitionIndex(root);
      const record = createRecord(
        "acquisition.crafting",
        "data/crafting/不存在.json#name=测试步枪"
      );
      const result = validateWeaponBalanceEvidence("测试步枪", record, index);

      expect(result.issues.map((issue) => issue.code)).toContain(
        "evidence_ref_not_found"
      );
    });
  });

  it("verifies acquisition.kshop against the exact item and evidence file", () => {
    withFixtureRepository((root) => {
      writeJson(root, "data/kshop/exact.json", [{ item: "K点手枪" }]);
      writeJson(root, "data/kshop/other.json", [{ item: "别的手枪" }]);
      writeList(root, "kshop", "kshop", ["exact.json", "other.json"]);
      const index = buildWeaponAcquisitionIndex(root);

      const exact = validateWeaponBalanceEvidence(
        "K点手枪",
        createRecord("acquisition.kshop", "data/kshop/exact.json#item=K点手枪"),
        index
      );
      expect(exact).toEqual({ valid: true, displayEligible: true, issues: [] });

      const mismatch = validateWeaponBalanceEvidence(
        "K点手枪",
        createRecord("acquisition.kshop", "data/kshop/other.json#item=别的手枪"),
        index
      );
      expect(mismatch.issues.map((issue) => issue.code)).toContain(
        "kshop_evidence_mismatch"
      );
    });
  });

  it("fails confirmed unverified/high-price records closed", () => {
    withFixtureRepository((root) => {
      writeJson(root, "data/kshop/evidence.json", [{ item: "测试步枪" }]);
      const index = buildWeaponAcquisitionIndex(root);
      const evidenceRef = "data/kshop/evidence.json#item=测试步枪";

      const unverified = validateWeaponBalanceEvidence(
        "测试步枪",
        createRecord("acquisition.unverified", evidenceRef),
        index
      );
      expect(unverified.issues.map((issue) => issue.code)).toContain(
        "unverified_acquisition_confirmed"
      );

      const highPrice = validateWeaponBalanceEvidence(
        "测试步枪",
        createRecord("acquisition.high-price", evidenceRef),
        index
      );
      expect(highPrice.issues.map((issue) => issue.code)).toContain(
        "high_price_mapping_unverified"
      );
    });
  });

  it("rejects evidence budget codes outside the closed set", () => {
    withFixtureRepository((root) => {
      writeJson(root, "data/kshop/evidence.json", [{ item: "测试步枪" }]);
      const index = buildWeaponAcquisitionIndex(root);
      const record = createRecord(
        "acquisition.kshop",
        "data/kshop/evidence.json#item=测试步枪"
      );
      record.budgetBreakdown[0]!.code = "acquisition.guessed";
      const result = validateWeaponBalanceEvidence("测试步枪", record, index);
      expect(result.issues.map((issue) => issue.code)).toContain(
        "budget_code_unknown"
      );
    });
  });

  it("enforces bidirectional special-attack, piercing-smg-crit, and tactical 3-slot XML evidence", () => {
    withFixtureRepository((root) => {
      // 1. Physical weapon faking special-attack & native crush omitting WBR-WL-014
      const phys = tacticalFixture(root, { use: "长枪", data: "<modslot>1</modslot><level>50</level>" });
      phys.budgetBreakdown.push({
        code: "mechanic.special-attack", delta: 0, ruleRef: "WBR-WL-014", evidenceRef: "data/items/武器_test.xml"
      });
      const physCtx: WeaponPriceEvidenceContext = {
        itemName: phys.itemName, profileKey: "data", itemUse: "长枪", itemPrice: 10000,
        runtimeInputs: { level: 50, power: 100, interval: 100, capacity: 30, weight: 5, impact: 50 },
        effectiveData: { damagetype: "", magictype: "" }
      };
      expect(validateWeaponBalanceEvidence(phys.itemName, phys, buildWeaponAcquisitionIndex(root), physCtx)
        .issues.map((i) => i.code)).toContain("special_attack_damage_type_mismatch");

      const unloggedCrush = tacticalFixture(root, { use: "长枪", data: "<modslot>1</modslot><damagetype>破击</damagetype><magictype>首领</magictype>" });
      const crushCtx: WeaponPriceEvidenceContext = {
        ...physCtx, effectiveData: { damagetype: "破击", magictype: "首领" }
      };
      expect(validateWeaponBalanceEvidence(unloggedCrush.itemName, unloggedCrush, buildWeaponAcquisitionIndex(root), crushCtx)
        .issues.map((i) => i.code)).toContain("special_attack_budget_missing");

      // 2. Tactical gunshield-50 rejected on pistol, accepted on long gun without hp/mp/defence
      const pistolShield = tacticalFixture(root, {
        use: "手枪", data: "<modslot>1</modslot><toughness>50</toughness>"
      });
      pistolShield.budgetBreakdown.push({
        code: "mechanic.tactical-slot-b", delta: 0, ruleRef: "WBR-WL-020",
        evidenceRef: "data/items/武器_test.xml#slot=gunshield-50"
      });
      expect(validateWeaponBalanceEvidence(pistolShield.itemName, pistolShield, buildWeaponAcquisitionIndex(root))
        .issues.map((i) => i.code)).toContain("tactical_slot_xml_mismatch");

      const longShield = tacticalFixture(root, {
        use: "长枪", data: "<modslot>1</modslot><toughness>50</toughness><reloadPenalty>-20</reloadPenalty>"
      });
      longShield.budgetBreakdown.push(
        { code: "mechanic.tactical-slot-b", delta: 0, ruleRef: "WBR-WL-020", evidenceRef: "data/items/武器_test.xml#slot=gunshield-50" },
        { code: "mechanic.tactical-slot-c", delta: 0, ruleRef: "WBR-WL-020", evidenceRef: "data/items/武器_test.xml#slot=reload-20" }
      );
      expect(validateWeaponBalanceEvidence(longShield.itemName, longShield, buildWeaponAcquisitionIndex(root)).valid)
        .toBe(true);

      // 3. Tactical semi-auto-release requires singleshoot!=true and interval<=360
      const released = tacticalFixture(root, {
        use: "长枪", data: "<modslot>1</modslot><capacity>8</capacity><interval>290</interval><singleshoot>false</singleshoot>"
      });
      released.weightLayers = 2;
      released.budgetBreakdown.push({
        code: "mechanic.tactical-semi-auto-release", delta: 1, ruleRef: "WBR-WL-019",
        evidenceRef: "data/items/武器_test.xml#baseline=3e15cf81e73"
      });
      expect(validateWeaponBalanceEvidence(released.itemName, released, buildWeaponAcquisitionIndex(root)).valid)
        .toBe(true);

      const tooSlow = tacticalFixture(root, {
        use: "长枪", data: "<modslot>1</modslot><capacity>8</capacity><interval>650</interval><singleshoot>false</singleshoot>"
      });
      tooSlow.weightLayers = 2;
      tooSlow.budgetBreakdown.push({
        code: "mechanic.tactical-semi-auto-release", delta: 1, ruleRef: "WBR-WL-019",
        evidenceRef: "data/items/武器_test.xml#baseline=3e15cf81e73"
      });
      expect(validateWeaponBalanceEvidence(tooSlow.itemName, tooSlow, buildWeaponAcquisitionIndex(root))
        .issues.map((i) => i.code)).toContain("tactical_semi_auto_release_policy_mismatch");

      // 4. Tactical free crush eligibility checks
      const illegalBoss = tacticalFixture(root, {
        use: "长枪", data: "<modslot>1</modslot><damagetype>破击</damagetype><magictype>首领</magictype>"
      });
      illegalBoss.budgetBreakdown.push({
        code: "mechanic.tactical-free-crush", delta: 0, ruleRef: "WBR-WL-018",
        evidenceRef: "data/items/武器_test.xml#slot=crush-boss"
      });
      expect(validateWeaponBalanceEvidence(illegalBoss.itemName, illegalBoss, buildWeaponAcquisitionIndex(root))
        .issues.map((i) => i.code)).toContain("tactical_free_crush_eligibility_mismatch");
    });
  });
});

function withFixtureRepository(run: (root: string) => void): void {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-balance-evidence-"));
  try {
    writeJson(root, "data/shops/npcs/Pig.json", { schema: "npc-shop.v2", shopId: "Pig", catalog: {} });
    writeList(root, "shops", "shops", ["npcs/Pig.json"]);
    writeJson(root, "data/kshop/shop.json", []);
    writeList(root, "kshop", "kshop", ["shop.json"]);
    writeJson(root, "data/crafting/武器合成.json", []);
    writeList(root, "crafting", "list", ["武器合成"]);
    writeJson(root, "data/task/active.json", { tasks: [] });
    writeList(root, "task", "task", ["active.json"]);
    writeJson(root, "data/achievement/active.json", { achievements: [] });
    writeList(root, "achievement", "achievement", ["active.json"]);
    run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function writeList(root: string, directory: string, tag: string, entries: string[]): void {
  const xml = entries.map(entry => `<${tag}>${entry}</${tag}>`).join("");
  fs.writeFileSync(path.join(root, "data", directory, "list.xml"), `<root>${xml}</root>`, "utf8");
}

function writeJson(root: string, relativePath: string, value: unknown): void {
  const target = path.join(root, ...relativePath.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(value), "utf8");
}
