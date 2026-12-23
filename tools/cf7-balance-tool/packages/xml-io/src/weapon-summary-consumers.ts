import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { XMLParser } from "fast-xml-parser";
import type { PlayerWeaponBalanceProjection } from "@cf7-balance-tool/core";
import { DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER, parseWeaponBalanceAuditLedgerFromXml } from "./weapon-balance.js";
import { buildWeaponSummaryParityReport } from "./weapon-summary-parity.js";

interface SummaryCase {
  id: string;
  itemName: string;
  profileKey: string;
  summary: PlayerWeaponBalanceProjection;
  sourceFile?: string;
  declaredStatus?: string;
  sourceMetadata?: { name: string; displayName: string | null; icon: string | null;
    majorType: string | null; use: string | null; weaponType: string | null; level: number };
}

/** The producer oracle is the source-pinned AS2 model, checked independently
 * against the existing tool projection. Contract-only rows never change status. */
export function buildWeaponSummaryConsumerCorpus(repositoryRoot: string) {
  const repo = path.resolve(repositoryRoot);
  const parity = buildWeaponSummaryParityReport(repo);
  const ledger = parseWeaponBalanceAuditLedgerFromXml(
    fs.readFileSync(path.join(repo, DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER), "utf8"));
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseTagValue: false, trimValues: true });
  const items = new Map<string, Array<Record<string, unknown>>>();
  const text = (value: unknown): string | null => typeof value === "string" ? value : null;
  const production: SummaryCase[] = parity.rows.flatMap(row => {
    if (row.as2Model.projection === null) return [];
    if (!items.has(row.sourceFile)) {
      const raw = parser.parse(fs.readFileSync(path.join(repo, row.sourceFile), "utf8")).root.item;
      items.set(row.sourceFile, Array.isArray(raw) ? raw : [raw]);
    }
    const source = items.get(row.sourceFile)![row.itemOrdinal]!;
    return [{ id: `${row.sourceFile}:${row.itemOrdinal}:${row.itemName}:${row.profileKey}`,
      itemName: row.itemName, profileKey: row.profileKey, sourceFile: row.sourceFile,
      summary: row.as2Model.projection,
      // Raw XML metadata for choosing native acceptance candidates. Null stays
      // null; this is not a replacement for the runtime identity projector.
      sourceMetadata: { name: row.itemName, displayName: text(source.displayname), icon: text(source.icon),
        majorType: text(source.type), use: text(source.use), weaponType: text(source["@_weapontype"]),
        level: row.as2Model.projection.level }
    }];
  });
  const fractionalContract: SummaryCase[] = ledger.records.filter(row => !Number.isInteger(row.weightLayers))
    .map(row => ({ id: row.auditRef, itemName: row.itemName, profileKey: row.profileKey,
      declaredStatus: row.status,
      summary: { state: "confirmed", weightLayers: row.weightLayers, formula: 1, level: 0 } }));
  if (production.length === 0) throw new Error("consumer corpus has no production summaries");
  return {
    schema: "cf7.weapon-summary-consumer-corpus.v1",
    evidenceKind: "offline_typescript_model_not_avm1",
    repositoryCommit: parity.repositoryCommit,
    producer: parity.as2Model,
    counts: { ledgerProfiles: ledger.records.length, production: production.length,
      fractionalContract: fractionalContract.length },
    parity: { projectionMismatchCount: parity.summary.projectionMismatchCount,
      balanceCheckMismatchCount: parity.summary.balanceCheckMismatchCount,
      // Keep source occurrence order, including duplicate names and data_* forms.
      // These are the producer's independently compared rows, not a new oracle.
      differences: parity.rows.filter(row => !row.equal || !row.balanceCheckEqual).map(row => ({
        itemName: row.itemName, profileKey: row.profileKey, sourceFile: row.sourceFile,
        itemOrdinal: row.itemOrdinal, occurrence: row.occurrence, auditRef: row.auditRef,
        categories: [...(!row.equal ? ["as2-tool-projection"] : []),
          ...(!row.balanceCheckEqual ? ["as2-balance-check"] : [])],
        expected: row.as2Model, actual: { tool: row.tool, balanceCheck: row.balanceCheck },
        ledger: DEFAULT_WEAPON_BALANCE_AUDIT_LEDGER
      })) },
    production, fractionalContract,
    limitations: ["Contract-only confirmed summaries do not promote unresolved ledger records.",
      "The AS2 source model is not execution of AVM1 or a deployed SWF."]
  };
}

export type WeaponSummaryConsumerCorpus = ReturnType<typeof buildWeaponSummaryConsumerCorpus>;

/** Load production public consumers, not validator reimplementations. */
export function checkWeaponSummaryConsumers(repositoryRoot: string, corpus: WeaponSummaryConsumerCorpus,
  corpusOutput?: string) {
  const require = createRequire(import.meta.url);
  const testEntry = fileURLToPath(new URL("../../../../../tools/test-balance-summary-consumers.js", import.meta.url));
  const { createConsumerProbes, assertSample, runContractChecks } = require(testEntry);
  const probes = createConsumerProbes(path.resolve(repositoryRoot));
  const failures: string[] = [];
  for (const sample of [...corpus.production, ...corpus.fractionalContract]) {
    try { assertSample(probes, sample.id, sample.summary, true); }
    catch (error) { failures.push(error instanceof Error ? error.message : String(error)); }
  }
  let boundaries = null;
  try { boundaries = runContractChecks(probes); }
  catch (error) { failures.push(error instanceof Error ? error.message : String(error)); }
  if (corpus.parity.projectionMismatchCount || corpus.parity.balanceCheckMismatchCount) {
    const first = corpus.parity.differences?.[0];
    const evidence = corpusOutput ? `${path.resolve(corpusOutput)}#/parity/differences/0`
      : "in-memory corpus.parity.differences[0] (use --corpus-output to save evidence)";
    failures.push(`producer parity mismatch: projection=${corpus.parity.projectionMismatchCount}, `
      + `balanceCheck=${corpus.parity.balanceCheckMismatchCount}; `
      + (first ? `first=${JSON.stringify(first)}; ` : "first=UNKNOWN (missing producer row); ")
      + `evidence=${evidence}; rerun: node tools/run-balance-summary-compatibility.js`);
  }
  return { schema: "cf7.weapon-summary-consumers.v1", evidenceKind: corpus.evidenceKind,
    ...corpus.counts, consumers: probes.map((probe: {name: string}) => probe.name),
    boundaryChecks: boundaries, failures, passed: failures.length === 0 };
}
