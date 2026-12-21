import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validateWeaponBalanceRecord, type WeaponBalanceAuditRecord } from "@cf7-balance-tool/core";
import {
  buildWeaponAcquisitionIndex, parseWeaponBalanceAuditLedgerFromXml, parseWeaponBalanceItemsFromXml,
  serializeWeaponBalanceAuditLedgerXml, validateWeaponBalanceEvidence
} from "../src/index.js";

const repo = fileURLToPath(new URL("../../../../../", import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(repo, file), "utf8");
const ledger = parseWeaponBalanceAuditLedgerFromXml(read("tools/cf7-balance-tool/records/weapon-balance-audit.xml"));
const guns = parseWeaponBalanceItemsFromXml(read("data/items/武器_长枪_发射器.xml"));

function check(name: string, patch: Partial<WeaponBalanceAuditRecord> = {}) {
  const item = guns.find(g => g.itemName === name && g.profileKey === "data")!;
  const auditRecord = { ...ledger.records.find(r => r.auditRef === item.profile.auditRef)!, ...patch };
  const result = validateWeaponBalanceRecord(item.profile, { ...item, ledger, auditRecord });
  return { item, auditRecord, result, codes: result.issues.map(issue => issue.code) };
}

describe("土豆炮专项计价", () => {
  it("keeps the real price in v1 and doubles only the budget, with linked movement evidence", () => {
    const { item, auditRecord, result } = check("土豆炮");
    expect(result.valid).toBe(true);
    expect(item.profile).toMatchObject({ magPrice: 2500, shotgun: 7, weightLayers: 2 });
    expect(item.profile).not.toHaveProperty("ammoBudgetMultiplier");
    expect(item.effectiveData).toMatchObject({ power: 2050, velocity: 18, diffusion: 12, split: 1, capacity: 2,
      interval: 500, bullet: "小榴弹", clipname: "榴弹弹药" });
    expect(auditRecord.ammoBudgetMultiplier).toBe(2);
    expect(result.metrics!.residualRatio).toBeCloseTo(-0.0083, 4);
    const index = buildWeaponAcquisitionIndex(repo);
    expect(validateWeaponBalanceEvidence(item.itemName, auditRecord, index, item).valid).toBe(true);
    const roundtrip = parseWeaponBalanceAuditLedgerFromXml(serializeWeaponBalanceAuditLedgerXml(ledger));
    expect(roundtrip.records.filter(r => r.ammoBudgetMultiplier !== undefined)).toEqual([auditRecord]);
  });
  it("rejects missing, excessive, wrong-type and unearned compensation", () => {
    const { auditRecord } = check("土豆炮");
    for (const ammoBudgetMultiplier of [undefined, 1, 2.2, 4]) {
      expect(check("土豆炮", { ammoBudgetMultiplier }).codes).toContain("grenade_ammo_budget_invalid");
    }
    expect(check("土豆炮", { shotgun: 4 }).codes).toContain("cluster_shotgun_invalid");
    const budgetBreakdown = auditRecord.budgetBreakdown.filter(e => e.code !== "mechanic.close-range-risk");
    expect(check("土豆炮", { budgetBreakdown }).codes).toContain("close_range_budget_invalid");
    for (const name of ["Milkor MGL榴弹发射器", "中国湖榴弹发射器"]) {
      expect(check(name).result.valid).toBe(true);
      expect(check(name, { ammoBudgetMultiplier: 2 }).codes).toContain("grenade_budget_not_applicable");
      expect(check(name, { budgetBreakdown: auditRecord.budgetBreakdown }).codes).toContain("grenade_budget_not_applicable");
    }
  });
});
