"use strict";

// Synthetic roots only. Includes numeric role keys and an imported book settlement.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fixture = require("../lib/json-checkpoint-fixture");
const { publishClone, verifyCloneSeed } = require("../../cf7-agent/lib/harness-save-files");
const Evidence = require("../lib/evidence-artifact");
const Lifecycle = require("./candidate-lifecycle");
const Common = require("./common");

function runSaveChecks(test) {
  const withFixture = (action) => () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-material-save-"));
    try {
      const resourcesRoot = path.join(root, "isolated");
      const appData = path.join(root, "appdata");
      const evidenceRunDir = path.join(root, Common.OWNED_BASE_RELATIVE, "runs", "fixture");
      const slot = "cf7_agent_a5_material_shop_run_test";
      const seed = "cf7_agent_a5_material_shop_seed_test";
      const itemName = "食用油";
      const source = Common.SOURCE_FIXTURE_SLOT;
      const lastRun = "bookrun_" + "a".repeat(24);
      const state = {
        version: "3.0", 0: ["fixture", 0, 600, ...Array(11).fill(0)], 1: [],
        inventory: {}, collection: { 材料: { [itemName]: 0 } }, tasks: {}, shop: {}, pets: {},
        ext: { bookshelf: { lastRun, history: [{ runId: lastRun, outcome: "victory" }] } },
      };
      for (const folder of [appData, evidenceRunDir, path.join(root, "saves", "slots-v1"),
        path.join(resourcesRoot, "logs")]) fs.mkdirSync(folder, { recursive: true });
      const original = fixture(source, state).raw;
      const input = path.join(root, "saves", "slots-v1", source + ".json");
      fs.writeFileSync(input, original);
      const importSeed = () => Lifecycle.importSeed(root, resourcesRoot, source, seed,
        Evidence.sha256Bytes(fs.readFileSync(input)));
      const log = path.join(resourcesRoot, "logs", "launcher.log");
      const capture = stage => Lifecycle.captureSaveStateArtifact({ stage, slot, itemName,
        appData, resourcesRoot, evidenceRoot: root, evidenceRunDir, runId: "fixture" });
      const replay = record => Lifecycle.verifySaveStateArtifact(evidenceRunDir,
        record, record.stage, slot, itemName);
      const prepared = () => {
        const descriptor = importSeed();
        const { data } = verifyCloneSeed(resourcesRoot, seed);
        assert.deepEqual(fs.readFileSync(input), original);
        assert.notEqual(descriptor.destinationSha256, descriptor.sourceSha256);
        assert.equal(data._store, undefined);
        assert.equal(data.ext.bookshelf.lastRun, undefined);
        assert.deepEqual(data.ext.bookshelf.history, state.ext.bookshelf.history);
        const inputFile = publishClone(resourcesRoot, slot, data).file;
        const baseline = replay(capture("baseline"));
        assert.deepEqual(baseline.projection, { money: 600, owned: 0 });
        data[0][2] -= 300;
        data.collection.材料[itemName]++;
        const committed = fixture.imported(slot, fs.readFileSync(inputFile), data);
        const file = path.join(resourcesRoot, "saves", "slots-v1", slot + ".json");
        const originals = path.join(path.dirname(file), ".legacy-originals", slot);
        fs.mkdirSync(originals, { recursive:true });
        for (const [name, bytes] of committed.originals) fs.writeFileSync(path.join(originals, name), bytes);
        fs.writeFileSync(file, committed.raw);
        return { data, file, committed };
      };
      action({ input, state, source, slot, seed, resourcesRoot, importSeed, prepared, capture, replay, log });
    } finally {
      if (path.dirname(root) === path.resolve(os.tmpdir())
          && path.basename(root).startsWith("cf7-material-save-")) fs.rmSync(root, { recursive: true });
    }
  };
  test("source, isolated baseline, exact commit and read-only restart stay distinct",
    withFixture(({ prepared, log, capture, replay, importSeed }) => {
      const { committed } = prepared();
      assert.throws(importSeed, { code: "material_shop_seed_destination_exists" });
      fs.writeFileSync(log, "08:11:02.001 " + committed.line + "\n");
      const archive = replay(capture("archive"));
      assert.deepEqual(archive.projection, { money: 300, owned: 1 });
      fs.writeFileSync(log, "restarted\n");
      const restart = replay(capture("restart"));
      assert.equal(restart.receipt.commitRecord, null);
      assert.deepEqual(archive.parsed, restart.parsed);
      assert.ok(Lifecycle.matchesRestart(archive, restart));
      assert.equal(archive.semanticSha256, restart.semanticSha256);
    }));
  test("restart accepts only the proved first automatic successor of this archive",
    withFixture(({ prepared, log, capture, replay, slot, resourcesRoot }) => {
      const { committed, data, file } = prepared();
      fs.writeFileSync(log, committed.line + "\n");
      const archive = replay(capture("archive"));
      const history = fs.readFileSync(path.join(resourcesRoot, "saves", slot + ".json"));
      const auto = fixture.imported(slot, history, data, {
        kind: "background", rev: 3, baseRev: 2, baseDigest: committed.binding.digest,
        commitId: "fixture.3", operationId: "fixture.3",
      });
      fs.writeFileSync(file, auto.raw);
      fs.writeFileSync(log, auto.line + "\n");
      const restart = replay(capture("restart"));
      assert.ok(Lifecycle.matchesRestart(archive, restart));
      restart.receipt.commitRecord = null;
      assert.equal(Lifecycle.matchesRestart(archive, restart), false);
      restart.receipt.commitRecord = { lineNumber: 1, line: auto.line };
      restart.parsed._store.baseDigest = "E".repeat(64);
      assert.equal(Lifecycle.matchesRestart(archive, restart), false);
    }));
  test("missing, mismatched and truncated confirmations cannot seal a save",
    withFixture(({ prepared, log, capture, replay, slot }) => {
      const { committed } = prepared();
      fs.writeFileSync(log, "");
      assert.throws(() => capture("archive"), { code: "exact_file_invalid" });
      for (const line of ["ready\n", fixture(slot + "_other").line + "\n", committed.line,
        committed.line.replace("confirmed", "rejected") + "\n",
        committed.line.replace("fixture.2", "fixture.3") + "\n"]) {
        fs.writeFileSync(log, line);
        assert.throws(() => capture("archive"), { code: "material_shop_checkpoint_unconfirmed" });
      }
      fs.writeFileSync(log, committed.line + "\n");
      const archive = capture("archive");
      archive.commitRecord.line = archive.commitRecord.line.replace("fixture.2", "fixture.3");
      delete archive.evidenceSha256;
      archive.evidenceSha256 = Evidence.sha256Text(Evidence.canonicalJson(archive));
      assert.throws(() => replay(archive), { code: "material_shop_checkpoint_unconfirmed" });
    }));
  test("same-size money edit fails raw Host digest verification",
    withFixture(({ prepared, log, capture }) => {
      const { committed, file } = prepared();
      fs.writeFileSync(log, committed.line + "\n");
      fs.writeFileSync(file, committed.raw.toString().replace(",300,", ",301,"));
      assert.throws(() => capture("archive"), { code: "material_shop_save_state_json_invalid" });
    }));
  test("removing a committed role cannot replay its surviving input as a restart",
    withFixture(({ prepared, capture }) => {
      const { file } = prepared();
      fs.unlinkSync(file);
      assert.throws(() => capture("restart"), { code: "material_shop_save_state_json_invalid" });
    }));
  test("a live book run cannot be imported into an empty slot",
    withFixture(({ state, input, source, importSeed, resourcesRoot, seed }) => {
      state.ext.bookshelf.active = { runId: state.ext.bookshelf.lastRun };
      fs.writeFileSync(input, fixture(source, state).raw);
      assert.throws(importSeed, /active or invalid book/);
      assert.equal(fs.existsSync(path.join(resourcesRoot, "saves", seed + ".json")), false);
    }));
}

module.exports = runSaveChecks;
if (require.main === module) runSaveChecks(require("node:test"));
