import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildWeaponSummaryConsumerCorpus, checkWeaponSummaryConsumers } from "../src/weapon-summary-consumers.js";
import { DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER, parseWeaponBalanceAuditLedgerFromXml,
  serializeWeaponBalanceAuditLedgerXml } from "../src/weapon-balance.js";
import { runWeaponSummaryConsumers } from "../../cli/src/weapon-summary-consumers.js";

const repo = fileURLToPath(new URL("../../../../../", import.meta.url));
function withReadOverride(file: string, text: string, body: () => void) {
  const read = fs.readFileSync;
  const spy = vi.spyOn(fs, "readFileSync").mockImplementation(((name, options) => {
    const value = read(name, options);
    return path.resolve(String(name)) === path.resolve(repo, file)
      ? (Buffer.isBuffer(value) ? Buffer.from(text) : text) : value;
  }) as typeof fs.readFileSync);
  try { body(); } finally { spy.mockRestore(); }
}

describe("real runtime consumers accept every current weapon summary", () => {
  let current: ReturnType<typeof buildWeaponSummaryConsumerCorpus>;
  beforeAll(() => { current = buildWeaponSummaryConsumerCorpus(repo); }, 60000);
  it("joins source-pinned AS2/XML projections, ledger fractional cases and strict negative boundaries", () => {
    const corpus = current;
    const result = checkWeaponSummaryConsumers(repo, corpus);
    expect(result.failures, JSON.stringify(result, null, 2)).toEqual([]);
    expect(corpus.production.length).toBeGreaterThan(0);
    expect(corpus.fractionalContract.every(row => !Number.isInteger(row.summary.weightLayers))).toBe(true);
  }, 60000);

  it("accepts legal ledger formatting without turning file bytes into product values", () => {
    const original = fs.readFileSync(path.join(repo, DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER), "utf8");
    const text = original.replace("<records>", "<records>\n<!-- 作者调整注释，不改变已确认记录 -->");
    expect(text).not.toBe(original);
    withReadOverride(DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER, text, () => {
      expect(checkWeaponSummaryConsumers(repo, buildWeaponSummaryConsumerCorpus(repo)).passed).toBe(true);
    });
  }, 60000);

  it("keeps a broken ledger red and identifies the real first item/form/source/evidence in the CLI", () => {
    // Select an existing visible row only to locate the mutation. The expected
    // rejection comes from a deliberately false source digest, not tool output.
    const target = current.production.find(row => row.profileKey !== "data") ?? current.production[0]!;
    const ledger = parseWeaponBalanceAuditLedgerFromXml(
      fs.readFileSync(path.join(repo, DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER), "utf8"));
    const row = ledger.records.find(row => row.itemName === target.itemName && row.profileKey === target.profileKey)!;
    row.sourceDigest = `sha256:${"0".repeat(64)}`;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "summary-diagnostic-"));
    const evidence = path.join(folder, "consumer-corpus.json");
    try {
    withReadOverride(DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER, serializeWeaponBalanceAuditLedgerXml(ledger), () => {
      const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      let message: string;
      try {
        expect(runWeaponSummaryConsumers(["--repo", repo, "--corpus-output", evidence])).toBe(false);
        message = output.mock.calls.map(call => String(call[0])).join("");
      } finally { output.mockRestore(); }
      const first = JSON.parse(fs.readFileSync(evidence, "utf8")).parity.differences[0];
      expect(first).toMatchObject({ itemName: target.itemName, profileKey: target.profileKey,
        sourceFile: target.sourceFile, categories: ["as2-tool-projection", "as2-balance-check"] });
      expect(first.expected.projection).not.toBeNull();
      expect(first.actual.tool.projection).toBeNull();
      expect(message!).toContain("consumer-corpus.json#/parity/differences/0");
      expect(message!).toContain("node tools/run-balance-summary-compatibility.js");
      expect(message!).toContain(target.itemName);
      expect(message!).toContain(target.profileKey);
      expect(message!).toContain(target.sourceFile);
    });
    } finally { fs.rmSync(folder, { recursive: true, force: true }); }
  }, 60000);
});
