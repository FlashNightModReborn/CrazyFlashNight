import { describe, expect, it } from "vitest";

import {
  CURRENT_WEAPON_BALANCE_WORKBOOK_SHA256,
  CURRENT_WEAPON_BALANCE_WORKBOOK_VERSION,
  buildWeaponBalanceInputDigestSource,
  computeWeaponBalanceInputDigest,
  validateWeaponBalanceRecord,
  type WeaponBalanceAuditLedger,
  type WeaponBalanceAuditRecord,
  type WeaponBalanceContainer,
  type WeaponBalanceDigestContext,
  type WeaponBalanceProfile
} from "../../src/index.js";

const context: WeaponBalanceDigestContext = {
  itemName: "测试手枪",
  profileKey: "data",
  workbookVersion: CURRENT_WEAPON_BALANCE_WORKBOOK_VERSION,
  use: "手枪",
  bullet: "普通子弹",
  clipname: "手枪弹药",
  split: 1,
  singleshoot: false,
  level: 10,
  power: 135,
  interval: 110,
  capacity: 30,
  weight: 4,
  impact: 20
};
const sourceDigest = `sha256:${"a".repeat(64)}`;

function createFixture(status: "confirmed" | "unresolved" | "invalid" = "confirmed") {
  const inputs = {
    dualWield: 2,
    pierce: 1,
    damageType: 1,
    shotgun: 1,
    magPrice: 200,
    weightLayers: 0,
    category: 1,
    formula: 1
  };
  const inputDigest = computeWeaponBalanceInputDigest(
    buildWeaponBalanceInputDigestSource(context, inputs)
  );
  const profile: WeaponBalanceProfile = {
    profileKey: "data",
    ...inputs,
    status,
    displayEligible: status === "confirmed",
    inputDigest,
    auditRef: "weapon:测试手枪:data"
  };
  const audit: WeaponBalanceAuditRecord = {
    auditRef: profile.auditRef,
    itemName: "测试手枪",
    profileKey: "data",
    ...inputs,
    status,
    displayEligible: status === "confirmed",
    inputDigest,
    sourceDigest,
    budgetBreakdown: [
      {
        code: "acquisition.gold-standard",
        delta: 0,
        ruleRef: "WBR-WL-003",
        evidenceRef: "data/shops/npcs/shop.json#测试手枪"
      }
    ],
    ruleRefs: [
      { id: "WBR-DUAL-001", target: "input.dualWield", evidenceRef: "data/items/test.xml#use" },
      { id: "WBR-PIERCE-001", target: "input.pierce", evidenceRef: "data/items/bullets_cases.xml#普通子弹" },
      { id: "WBR-DMG-001", target: "input.damageType", evidenceRef: "data/items/test.xml#damagetype" },
      { id: "WBR-SHOT-001", target: "input.shotgun", evidenceRef: "data/items/test.xml#split" },
      { id: "WBR-AMMO-001", target: "input.magPrice", evidenceRef: "data/items/消耗品_弹夹.xml#手枪弹药" },
      { id: "WBR-WL-003", target: "input.weightLayers", evidenceRef: "data/shops/npcs/shop.json#测试手枪" },
      { id: "WBR-CAT-001", target: "input.category", evidenceRef: "0.说明文件与教程/workbook.xlsx#枪械" },
      { id: "WBR-AUTH-001", target: "input.formula", evidenceRef: "0.说明文件与教程/workbook.xlsx#枪械" }
    ]
  };
  if (status !== "confirmed") audit.note = "等待人类裁定特殊机制";
  const container: WeaponBalanceContainer = {
    formulaFamily: "weapon",
    schemaVersion: 1,
    workbookVersion: CURRENT_WEAPON_BALANCE_WORKBOOK_VERSION,
    profiles: { data: profile }
  };
  const ledger: WeaponBalanceAuditLedger = {
    formulaFamily: "weapon",
    schemaVersion: 1,
    workbookVersion: CURRENT_WEAPON_BALANCE_WORKBOOK_VERSION,
    workbookSha256: CURRENT_WEAPON_BALANCE_WORKBOOK_SHA256,
    records: [audit]
  };
  return { profile, audit, container, ledger, inputDigest };
}

function validateFixture(fixture = createFixture()) {
  return validateWeaponBalanceRecord(fixture.profile, {
    container: fixture.container,
    ledger: fixture.ledger,
    auditRecord: fixture.audit,
    itemName: "测试手枪",
    profileKey: "data",
    digestInput: buildWeaponBalanceInputDigestSource(context, fixture.profile),
    currentSourceDigest: sourceDigest,
    metrics: { averageDPS: 100, weightedDPS: 100 }
  });
}

describe("validateWeaponBalanceRecord strict v1", () => {
  it("validates new maintainer-signed budget codes for semi-auto, special-attack, mg-capacity, crafting-kfee, crafting-tier, and piercing-smg-crit", () => {
    const fixture = createFixture("unresolved");
    fixture.audit.weightLayers = 3.5;
    fixture.profile.weightLayers = 3.5;
    fixture.audit.budgetBreakdown = [
      { code: "acquisition.crafting", delta: 1, ruleRef: "WBR-WL-001" },
      { code: "acquisition.crafting-kfee", delta: 1, ruleRef: "WBR-WL-011" },
      { code: "mechanic.semi-auto", delta: 1, ruleRef: "WBR-WL-013" },
      { code: "mechanic.special-attack", delta: -0.5, ruleRef: "WBR-WL-014" },
      { code: "acquisition.crafting-tier", delta: 1, ruleRef: "WBR-WL-012" },
      { code: "mechanic.piercing-smg-crit", delta: 0, ruleRef: "WBR-WL-016" }
    ];
    fixture.profile.inputDigest = computeWeaponBalanceInputDigest(
      buildWeaponBalanceInputDigestSource(context, fixture.profile)
    );
    fixture.audit.inputDigest = fixture.profile.inputDigest;
    expect(validateFixture(fixture).valid).toBe(true);

    fixture.audit.budgetBreakdown[3]!.delta = 0.5;
    expect(validateFixture(fixture).issues.some((i) => i.code === "special_attack_budget_invalid")).toBe(true);

    const mgFixture = createFixture("unresolved");
    mgFixture.audit.weightLayers = 2.5;
    mgFixture.profile.weightLayers = 2.5;
    mgFixture.audit.budgetBreakdown = [
      { code: "mechanic.mg-capacity", delta: 2.5, ruleRef: "WBR-WL-007" }
    ];
    mgFixture.profile.inputDigest = computeWeaponBalanceInputDigest(
      buildWeaponBalanceInputDigestSource(context, mgFixture.profile)
    );
    mgFixture.audit.inputDigest = mgFixture.profile.inputDigest;
    expect(validateFixture(mgFixture).valid).toBe(true);
  });

  it.each([
    ["mechanic.special-attack", -0.25, "WBR-WL-014", "special_attack_budget_invalid"],
    ["mechanic.mg-capacity", 2.25, "WBR-WL-007", "mg_capacity_budget_invalid"],
    ["acquisition.crafting-premium", 3, "WBR-WL-015", "crafting_premium_budget_invalid"]
  ])("rejects unsupported layer amounts for %s", (code, delta, ruleRef, issueCode) => {
    const fixture = createFixture("unresolved");
    fixture.audit.budgetBreakdown = [{ code, delta, ruleRef }];
    expect(validateFixture(fixture).issues.map((issue) => issue.code)).toContain(issueCode);
  });

  it("limits tactical mod-lock compensation to one layer under its own rule", () => {
    const fixture = createFixture("unresolved");
    fixture.audit.budgetBreakdown = [
      {code:"mechanic.tactical-mod-lock",delta:1,ruleRef:"WBR-WL-010"},
      {code:"mechanic.early-unlock",delta:-1,ruleRef:"WBR-WL-008"}
    ];
    expect(validateFixture(fixture).valid).toBe(true);
    fixture.audit.budgetBreakdown[0]!.delta = 2;
    expect(validateFixture(fixture).issues.some(i => i.code === "tactical_mod_lock_budget_invalid")).toBe(true);
    fixture.audit.budgetBreakdown[0]!.delta = 1;
    fixture.audit.budgetBreakdown[0]!.ruleRef = "WBR-WL-001";
    expect(validateFixture(fixture).issues.some(i => i.code === "tactical_mod_lock_budget_invalid")).toBe(true);
  });
  it("records an early-unlock cost as exactly minus one layer", () => {
    const fixture = createFixture("unresolved");
    fixture.audit.budgetBreakdown = [
      {code:"acquisition.crafting",delta:1,ruleRef:"WBR-WL-001"},
      {code:"mechanic.early-unlock",delta:-1,ruleRef:"WBR-WL-008"}
    ];
    expect(validateFixture(fixture).valid).toBe(true);
    fixture.audit.budgetBreakdown[1]!.delta = 1;
    expect(validateFixture(fixture).issues.some(i => i.code === "early_unlock_budget_invalid")).toBe(true);
    fixture.audit.budgetBreakdown[1]!.delta = -1;
    fixture.audit.budgetBreakdown[1]!.ruleRef = "WBR-WL-001";
    expect(validateFixture(fixture).issues.some(i => i.code === "early_unlock_budget_invalid")).toBe(true);
  });
  it("accepts a closed confirmed ledger record without requiring a note", () => {
    const result = validateFixture();
    expect(result.valid).toBe(true);
    expect(result.displayEligible).toBe(true);
    expect(result.currentInputDigest).toMatch(/^fnv1a32:/);
    expect(result.metrics?.residualRatio).toBe(0);
  });

  it("fails closed when inline decisions diverge from ledger truth", () => {
    const fixture = createFixture();
    fixture.profile.weightLayers = 1;
    const result = validateFixture(fixture);
    expect(result.displayEligible).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "inline_ledger_field_mismatch",
        "input_digest_mismatch"
      ])
    );
  });

  it("detects ledger input and complete source digest drift", () => {
    const fixture = createFixture();
    fixture.audit.inputDigest = "fnv1a32:00000000";
    fixture.audit.sourceDigest = `sha256:${"b".repeat(64)}`;
    const result = validateFixture(fixture);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "inline_ledger_digest_mismatch",
        "ledger_input_digest_mismatch",
        "source_digest_mismatch"
      ])
    );
  });

  it("requires the external ledger join and workbook identity", () => {
    const fixture = createFixture();
    const withoutLedger = validateWeaponBalanceRecord(fixture.profile, {
      container: fixture.container,
      itemName: "测试手枪",
      profileKey: "data",
      digestInput: buildWeaponBalanceInputDigestSource(context, fixture.profile),
      currentSourceDigest: sourceDigest,
      metrics: { averageDPS: 100, weightedDPS: 100 }
    });
    expect(withoutLedger.issues.map((issue) => issue.code)).toContain(
      "audit_record_missing"
    );

    fixture.ledger.workbookSha256 = "0".repeat(64);
    const stale = validateFixture(fixture);
    expect(stale.issues.map((issue) => issue.code)).toContain(
      "ledger_workbook_sha_mapping_mismatch"
    );
  });

  it("fails closed when the runtime workbook version drifts from the ledger", () => {
    const fixture = createFixture();
    fixture.container.workbookVersion = 2;
    const result = validateFixture(fixture);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "workbook_version_unknown",
        "workbook_version_stale",
        "ledger_container_workbook_mismatch",
        "input_digest_workbook_context_mismatch"
      ])
    );
  });

  it.each(["unresolved", "invalid"] as const)(
    "%s is valid but hidden only with a non-empty decision note",
    (status) => {
      const fixture = createFixture(status);
      const valid = validateFixture(fixture);
      expect(valid.valid).toBe(true);
      expect(valid.displayEligible).toBe(false);

      delete fixture.audit.note;
      const missing = validateFixture(fixture);
      expect(missing.valid).toBe(false);
      expect(missing.issues.map((issue) => issue.code)).toContain(
        "pending_note_missing"
      );
    }
  );

  it("does not allow a pending record to request player display", () => {
    const fixture = createFixture("unresolved");
    fixture.profile.displayEligible = true;
    fixture.audit.displayEligible = true;
    const result = validateFixture(fixture);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "display_eligibility_status_mismatch",
        "ledger_display_eligibility_status_mismatch"
      ])
    );
  });

  it("rejects formula=2 even when inline, ledger and digest agree", () => {
    const fixture = createFixture();
    fixture.profile.formula = 2;
    fixture.audit.formula = 2;
    const digest = computeWeaponBalanceInputDigest(
      buildWeaponBalanceInputDigestSource(context, fixture.profile)
    );
    fixture.profile.inputDigest = digest;
    fixture.audit.inputDigest = digest;

    const result = validateFixture(fixture);
    expect(result.displayEligible).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        "formula_version_invalid",
        "ledger_formula_version_invalid"
      ])
    );
  });

  it("rejects a ledger join whose item/profile identity does not match runtime", () => {
    const fixture = createFixture();
    fixture.audit.itemName = "另一把手枪";
    fixture.audit.profileKey = "data_ice";
    const result = validateFixture(fixture);
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["audit_item_mismatch", "audit_profile_mismatch"])
    );
  });

  it("rejects budget codes outside the strict closed set", () => {
    const fixture = createFixture();
    fixture.audit.budgetBreakdown[0]!.code = "acquisition.guessed";
    const result = validateFixture(fixture);
    expect(result.valid).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain(
      "budget_code_unknown"
    );
  });

  it("keeps an independently documented gold price layer separate from zero DPS delta", () => {
    const fixture = createFixture();
    const { audit } = fixture;
    audit.priceLayers = 1;
    const shelf = "data/shops/npcs/shop.json#测试手枪";
    for (const [id, target] of [
      ["WBR-MAP-001", "pricing.layerDomains"], ["WBR-PL-001", "pricing.priceLayers"],
      ["WBR-PL-003", "pricing.priceLayers"], ["WBR-PRICE-001", "pricing.goldPrice"],
      ["WBR-PRICE-002", "pricing.priceRatio"], ["WBR-PRICE-003", "pricing.priceLayers"]
    ] as const) audit.ruleRefs.push({ id, target, evidenceRef: shelf });
    const mapping = `tools/cf7-balance-tool/docs/weapon-balance-rulebook.md#WBR-MAP-002;${audit.auditRef};priceLayers=1;dpsDelta=0`;
    const ref = { id: "WBR-MAP-002", target: "pricing.priceLayers", evidenceRef: mapping } as const;
    audit.ruleRefs.push(ref);
    expect(validateFixture(fixture).valid).toBe(true);
    const codes = () => validateFixture(fixture).issues.map(i => i.code);
    audit.budgetBreakdown[0]!.delta = 1;
    expect(codes()).toContain("price_layers_unsubstantiated");
    audit.budgetBreakdown[0]!.delta = 0;
    audit.ruleRefs.pop();
    audit.ruleRefs.push({ ...ref, evidenceRef: mapping.replace("测试手枪", "其他物品") });
    expect(codes()).toContain("price_layers_unsubstantiated");
    audit.ruleRefs.pop();
    expect(codes()).toContain("price_layers_unsubstantiated");
  });

  it("enforces strict delta bounds on acquisition codes and priceLayers isolation", () => {
    const goldFake = createFixture("confirmed");
    goldFake.audit.weightLayers = 6;
    goldFake.profile.weightLayers = 6;
    goldFake.audit.budgetBreakdown[0]!.delta = 6;
    const digest6 = computeWeaponBalanceInputDigest(
      buildWeaponBalanceInputDigestSource(context, goldFake.profile)
    );
    goldFake.profile.inputDigest = digest6;
    goldFake.audit.inputDigest = digest6;
    expect(validateFixture(goldFake).issues.map((i) => i.code)).toContain("gold_standard_budget_invalid");

    const badPrice = createFixture("confirmed");
    badPrice.audit.priceLayers = 99;
    expect(validateFixture(badPrice).issues.map((i) => i.code)).toContain("price_layers_out_of_range");

    const unsubstantiatedPrice = createFixture("confirmed");
    unsubstantiatedPrice.audit.priceLayers = 1;
    expect(validateFixture(unsubstantiatedPrice).issues.map((i) => i.code)).toContain("price_layers_unsubstantiated");
  });

  it("enforces tactical 3-slot mutex, cap, and mod-lock prerequisites", () => {
    const validFlex = createFixture("unresolved");
    validFlex.audit.weightLayers = 2;
    validFlex.profile.weightLayers = 2;
    validFlex.audit.budgetBreakdown = [
      { code: "mechanic.tactical-mod-lock", delta: 1, ruleRef: "WBR-WL-010" },
      { code: "mechanic.tactical-flex-numeric", delta: 1, ruleRef: "WBR-WL-017" },
      { code: "mechanic.tactical-slot-c", delta: 0, ruleRef: "WBR-WL-020" }
    ];
    const d2 = computeWeaponBalanceInputDigest(buildWeaponBalanceInputDigestSource(context, validFlex.profile));
    validFlex.profile.inputDigest = d2;
    validFlex.audit.inputDigest = d2;
    expect(validateFixture(validFlex).valid).toBe(true);

    // Rejects flex-numeric + free-crush
    const conflict = createFixture("unresolved");
    conflict.audit.weightLayers = 2;
    conflict.profile.weightLayers = 2;
    conflict.audit.budgetBreakdown = [
      { code: "mechanic.tactical-mod-lock", delta: 1, ruleRef: "WBR-WL-010" },
      { code: "mechanic.tactical-flex-numeric", delta: 1, ruleRef: "WBR-WL-017" },
      { code: "mechanic.tactical-free-crush", delta: 0, ruleRef: "WBR-WL-018" }
    ];
    conflict.profile.inputDigest = d2;
    conflict.audit.inputDigest = d2;
    expect(validateFixture(conflict).issues.map((i) => i.code)).toContain("tactical_numeric_crush_conflict");

    // Rejects 3 B/C mechanisms
    const overSlot = createFixture("unresolved");
    overSlot.audit.weightLayers = 1;
    overSlot.profile.weightLayers = 1;
    overSlot.audit.budgetBreakdown = [
      { code: "mechanic.tactical-mod-lock", delta: 1, ruleRef: "WBR-WL-010" },
      { code: "mechanic.tactical-slot-b", delta: 0, ruleRef: "WBR-WL-020" },
      { code: "mechanic.tactical-slot-c", delta: 0, ruleRef: "WBR-WL-020" },
      { code: "mechanic.tactical-free-crush", delta: 0, ruleRef: "WBR-WL-018" }
    ];
    const d1 = computeWeaponBalanceInputDigest(buildWeaponBalanceInputDigestSource(context, overSlot.profile));
    overSlot.profile.inputDigest = d1;
    overSlot.audit.inputDigest = d1;
    expect(validateFixture(overSlot).issues.map((i) => i.code)).toContain("tactical_slot_budget_exceeded");

    // Rejects tactical slot without mod-lock
    const noLock = createFixture("unresolved");
    noLock.audit.weightLayers = 1;
    noLock.profile.weightLayers = 1;
    noLock.audit.budgetBreakdown = [
      { code: "mechanic.tactical-semi-auto-release", delta: 1, ruleRef: "WBR-WL-019" }
    ];
    noLock.profile.inputDigest = d1;
    noLock.audit.inputDigest = d1;
    expect(validateFixture(noLock).issues.map((i) => i.code)).toContain("tactical_slot_requires_mod_lock");

    // Rejects semi-auto + semi-auto-release coexistence
    const dualSemi = createFixture("unresolved");
    dualSemi.audit.weightLayers = 3;
    dualSemi.profile.weightLayers = 3;
    dualSemi.audit.budgetBreakdown = [
      { code: "mechanic.tactical-mod-lock", delta: 1, ruleRef: "WBR-WL-010" },
      { code: "mechanic.semi-auto", delta: 1, ruleRef: "WBR-WL-013" },
      { code: "mechanic.tactical-semi-auto-release", delta: 1, ruleRef: "WBR-WL-019" }
    ];
    const d3 = computeWeaponBalanceInputDigest(buildWeaponBalanceInputDigestSource(context, dualSemi.profile));
    dualSemi.profile.inputDigest = d3;
    dualSemi.audit.inputDigest = d3;
    expect(validateFixture(dualSemi).issues.map((i) => i.code)).toContain("tactical_semi_auto_conflict");
  });
});
