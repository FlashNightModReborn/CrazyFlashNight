import { describe, expect, it } from "vitest";

import {
  WEAPON_BALANCE_RULE_CATALOG,
  WEAPON_BALANCE_RULE_IDS,
  isWeaponBalanceRuleTargetAllowed
} from "../../src/index.js";

describe("weapon balance rule catalog", () => {
  it("contains the 72 stable WBR ids from the current rulebook", () => {
    expect(WEAPON_BALANCE_RULE_CATALOG).toHaveLength(72);
    expect(WEAPON_BALANCE_RULE_IDS.size).toBe(72);
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-AUTH-001");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-FIRE-003");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-009");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-010");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-011");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-016");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-017");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-018");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-019");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-020");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-WL-021");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-AMMO-003");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-SHOT-004");
    expect(WEAPON_BALANCE_RULE_IDS).toContain("WBR-PRICE-004");
  });

  it("requires domain-compatible explicit targets", () => {
    expect(
      isWeaponBalanceRuleTargetAllowed("WBR-DUAL-001", "input.dualWield")
    ).toBe(true);
    expect(
      isWeaponBalanceRuleTargetAllowed("WBR-DUAL-001", "input.pierce")
    ).toBe(false);
    expect(
      isWeaponBalanceRuleTargetAllowed(
        "WBR-DUAL-001",
        "input.dualWieldUnexpectedSuffix"
      )
    ).toBe(false);
  });
});
