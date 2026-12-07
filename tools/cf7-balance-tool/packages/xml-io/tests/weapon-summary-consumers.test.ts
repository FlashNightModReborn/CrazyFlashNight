import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildWeaponSummaryConsumerCorpus, checkWeaponSummaryConsumers } from "../src/weapon-summary-consumers.js";

describe("real runtime consumers accept every current weapon summary", () => {
  it("joins source-pinned AS2/XML projections, ledger fractional cases and strict negative boundaries", () => {
    const repo = fileURLToPath(new URL("../../../../../", import.meta.url));
    const corpus = buildWeaponSummaryConsumerCorpus(repo);
    const result = checkWeaponSummaryConsumers(repo, corpus);
    expect(result.failures, JSON.stringify(result, null, 2)).toEqual([]);
    expect(corpus.production.length).toBeGreaterThan(0);
    expect(corpus.fractionalContract.every(row => !Number.isInteger(row.summary.weightLayers))).toBe(true);
  }, 60000);
});
