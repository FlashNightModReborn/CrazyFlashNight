#!/usr/bin/env node
"use strict";

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const LegacyHttpAuth = require("./lib/legacy-http-auth");
const Tool = require("./prepare-loot-target-full-save.js");
const snapshotFixture = require("./workbench-live-e2e/lib/json-checkpoint-fixture");
const boundJson = (slot, data) => snapshotFixture(slot, data).raw.toString("utf8");

let checks = 0;
function equal(actual, expected, message) { assert.deepStrictEqual(actual, expected, message); checks += 1; }
function ok(value, message) { assert.ok(value, message); checks += 1; }
function rejected(callback, code) {
  assert.throws(callback, (error) => error && error.code === code);
  checks += 1;
}
async function rejectedAsync(callback, code) {
  await assert.rejects(callback, (error) => error && error.code === code);
  checks += 1;
}
function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "localhost", () => resolve(server.address().port));
  });
}
function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function fixtureSave(bag) {
  return {
    version: "3.0", lastSaved: "2026-07-19 12:00:00",
    "0": ["测试角色", 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    "1": Array(28).fill(0), "4": [0, 0], "5": [], "7": Array(5).fill(0),
    inventory: { "背包": bag || {}, "装备栏": {}, "药剂栏": {}, "仓库": {}, "战备箱": {} },
    collection: {}, infrastructure: {},
    tasks: { tasks_to_do: [], tasks_finished: {}, task_chains_progress: {} },
    pets: { "宠物信息": [[], [], [], [], []], "宠物领养限制": 1 },
    shop: { "商城已购买物品": [], "商城购物车": [] },
  };
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "cf7-loot-target-full-"));
(async () => {
try {
  const saves = path.join(root, "saves");
  const roles = require("./cf7-agent/lib/harness-save-files").slotsRoot(root);
  fs.mkdirSync(roles, { recursive: true });
  const seedPath = path.join(roles, "crazyflasher7_saves.json");
  const seed = fixtureSave({
    "1": { name: "测试步枪", value: { level: 3, mods: ["测试配件"] }, lastUpdate: 101 },
    "7": { name: "抗生素", value: 12, lastUpdate: 103 },
    "48": { name: "测试弹药", value: 20, lastUpdate: 102 },
  });
  const lastRun = "bookrun_" + "1".repeat(24);
  seed.ext = { bookshelf: { lastRun, history: [{ runId: lastRun, outcome: "victory" }] }, future: { note: "retain" } };
  const seedRaw = boundJson("crazyflasher7_saves", seed);
  fs.writeFileSync(seedPath, seedRaw, "utf8");

  const slot = Tool.DEFAULT_TARGET_SLOT;
  const targetPath = path.join(saves, slot + ".json");
  const preexisting = slot + "_used";
  const previousPath = path.join(saves, preexisting + ".json");
  const tombstone = path.join(saves, preexisting + ".tombstone");
  const previous = JSON.stringify(fixtureSave({ "0": { name: "旧物品", value: 1 } }));
  fs.writeFileSync(previousPath, previous, "utf8");
  fs.writeFileSync(tombstone, "deleted", "utf8");
  const shared = path.join(root, "fake-shared");
  const ownedSol = path.join(shared, "hash-a", Tool.solOwnershipSuffix(root, preexisting));
  fs.mkdirSync(path.dirname(ownedSol), { recursive: true });
  fs.writeFileSync(ownedSol, Buffer.from([1, 2, 3]));
  const foreignSol = path.join(shared, "hash-b", "localhost", "other", "CRAZYFLASHER7MercenaryEmpire.swf", slot + ".sol");
  fs.mkdirSync(path.dirname(foreignSol), { recursive: true });
  fs.writeFileSync(foreignSol, Buffer.from([4, 5, 6]));

  const args = { seedSlot: "crazyflasher7_saves", slot };
  const prepare = (key, source = args.seedSlot) => Tool.prepareTarget(root, { slot: key, seedSlot: source }, { sharedObjectsRoot: shared });
  rejected(() => prepare(preexisting), "target_legacy_exists");
  equal(fs.readFileSync(previousPath, "utf8"), previous, "existing JSON preserved");
  equal(fs.readFileSync(tombstone, "utf8"), "deleted", "deletion marker preserved");
  equal([...fs.readFileSync(ownedSol)], [1, 2, 3], "old SOL preserved");
  const peer = path.join(root, "tmp", "swf2es-dev", "profile");
  for (const [kind, location] of [
    ["peer", path.join(peer, "saves", slot + "_peer.json")],
    ["retired", path.join(saves, slot + "_retired.tombstone")],
    ["history", path.join(roles, ".history", slot + "_history", "prior.json")],
    ["handoff", path.join(saves, ".runtime-handoff", slot + "_handoff", "state.json")],
    ["ledger", path.join(root, "tmp", "agent-harness", "clones", slot + "_ledger.jsonl")],
  ]) {
    fs.mkdirSync(path.dirname(location), { recursive: true });
    fs.writeFileSync(location, "preserve");
    rejected(() => prepare(slot + "_" + kind), "target_publish_failed");
    equal(fs.readFileSync(location, "utf8"), "preserve", kind + " unchanged");
    ok(!fs.existsSync(path.join(saves, slot + "_" + kind + ".json")), kind + " blocks a new seed");
  }
  const alternate = path.join(peer, "SharedObjects", "SWF2ES71", Tool.solOwnershipSuffix(root, slot + "_es").replace(".swf", ".exe"));
  fs.mkdirSync(path.dirname(alternate), { recursive: true });
  fs.writeFileSync(alternate, "preserve");
  rejected(() => prepare(slot + "_es"), "target_legacy_exists");
  equal(fs.readFileSync(alternate,"utf8"), "preserve", "legacy player copy preserved");
  const invalidSeed = (key, raw, error) => {
    const file = path.join(raw.includes('"_store"') ? roles : saves, key + ".json");
    fs.writeFileSync(file, raw);
    rejected(() => prepare(slot + "_bad", key), error);
    equal(fs.readFileSync(file, "utf8"), raw, "unusable seed preserved");
    ok(!fs.existsSync(path.join(saves, slot + "_bad.json")), "bad seed produced no clone");
  };
  invalidSeed("wrong_slot", seedRaw, "invalid_seed_json");
  invalidSeed("drift", boundJson("drift", seed).replace("retain", "change"), "invalid_seed_json");
  invalidSeed("active", JSON.stringify({...seed, ext:{bookshelf:{active:{slot:lastRun}}}}), "unsafe_seed");
  invalidSeed("unresolved", JSON.stringify({...seed, ext:{bookshelf:{lastRun}}}), "unsafe_seed");
  const prepared = Tool.prepareTarget(root, { seedSlot: "crazyflasher7_saves", slot }, {
    sharedObjectsRoot: shared, nowMs: 1700000000000, now: new Date("2026-07-19T12:34:56Z"),
  });
  equal(fs.readFileSync(seedPath, "utf8"), seedRaw, "read-only JSON seed remains byte-for-byte untouched");
  equal(prepared.before.occupied, [1, 7, 48], "occupied slots are read dynamically before filling");
  equal(prepared.after.occupied, Array.from({ length: 50 }, (_, index) => index), "all 50 target slots are occupied");
  equal(prepared.insertedSlots.length, 47, "only empty slots are filled");
  ok(Object.values(prepared.assertions).every(Boolean), "all preparation assertions hold");
  rejected(() => prepare(slot), "target_publish_failed");
  ok(fs.existsSync(foreignSol), "foreign-installation SOL is never touched");
  const targetRaw = fs.readFileSync(targetPath, "utf8");
  equal(targetRaw, JSON.stringify(JSON.parse(targetRaw)), "target JSON is minified UTF-8 JSON");
  const target = JSON.parse(targetRaw);
  ok(!Object.hasOwn(target, "_store"), "a clone does not copy a source binding");
  ok(!Object.hasOwn(target.ext.bookshelf, "lastRun"), "a clone cannot retire the source's run");
  equal(target.ext.future, seed.ext.future, "unrelated extensions preserved");
  rejected(() => Tool.verifyPreparedContent(root, slot, shared), "unbound_target");
  ok(target.inventory["背包"]["0"] !== seed.inventory["背包"]["1"], "inserted entry is a deep clone, not the seed object");
  equal(target.inventory["背包"]["0"].lastUpdate, 1700000000001, "inserted item gets an independent lastUpdate");
  const verification = Tool.verifyPreparedTarget(root, slot, shared);
  ok(Object.values(verification.assertions).every(Boolean), "verify-only contract accepts prepared target");
  equal(verification.verificationScope, "pre-launch-ready", "strict verification is explicitly a pre-launch readiness gate");
  equal(verification.observations.targetSolAbsent, true, "strict verification reports the observed SOL state");
  equal(verification.assertions.numericAntibioticStackPresent, true, "exact target requires a numeric antibiotic stack");
  equal(verification.assertions.darkGuitarAbsent, true, "exact target excludes dark guitar before loot");

  const rewardFixtureSlot = "cf7_agent_reward_root_acceptance_v1";
  const rewardFixturePath = path.join(saves, rewardFixtureSlot + ".json");
  const rewardPrepared = Tool.prepareTarget(root, {
    seedSlot: "crazyflasher7_saves",
    slot: rewardFixtureSlot,
    fixture: Tool.REWARD_ROOT_ACCEPTANCE_FIXTURE,
  }, {
    sharedObjectsRoot: shared,
    nowMs: 1700000100000,
    now: new Date("2026-07-19T12:36:36Z"),
  });
  ok(Object.values(rewardPrepared.assertions).every(Boolean), "reward-root fixture satisfies all preparation assertions");
  equal(rewardPrepared.fixture.name, Tool.REWARD_ROOT_ACCEPTANCE_FIXTURE, "reward-root fixture identity is explicit");
  equal(rewardPrepared.fixture.rewardPackSlot, 49, "reward-root fixture pack occupies the frozen final slot");
  const rewardTarget = JSON.parse(fs.readFileSync(rewardFixturePath, "utf8"));
  equal(rewardTarget["0"][0], Tool.REWARD_ROOT_FIXTURE_CHARACTER_NAME,
    "fixture character name is visibly distinct from the read-only seed");
  equal(rewardTarget.inventory["背包"]["49"], {
    name: Tool.REWARD_ROOT_FIXTURE_PACK,
    value: 1,
    lastUpdate: 1700000100051,
  }, "fixture installs one deterministic reward pack without changing the inventory schema");
  equal(Object.values(rewardTarget.inventory["背包"])
    .filter((entry) => entry.name === Tool.REWARD_ROOT_FIXTURE_PACK).length,
  1, "fixture contains exactly one deterministic reward pack");
  equal(rewardTarget.ext.rewardInbox, {
    v: 1,
    sequence: 0,
    authorityRevision: 1,
    batches: [],
    receipts: [],
    migrations: [],
    supplyKeys: [],
    activeClaimRoot: null,
    claimRootTerminal: null,
  }, "fixture starts from one canonical empty Reward root lane");
  const rewardVerification = Tool.verifyPreparedTarget(root, rewardFixtureSlot,
    shared, { fixture: Tool.REWARD_ROOT_ACCEPTANCE_FIXTURE });
  ok(Object.values(rewardVerification.assertions).every(Boolean), "strict verification accepts the exact reward-root fixture before launch");
  equal(fs.readFileSync(seedPath, "utf8"), seedRaw, "reward-root preparation also leaves the seed byte-for-byte untouched");

  const changed = targetRaw.replace("retain", "change");
  fs.writeFileSync(targetPath, changed);
  rejected(() => Tool.verifyPreparedTarget(root, slot, shared), "invalid_target_json");
  fs.writeFileSync(targetPath, targetRaw);
  const collision = path.join(shared, "hash-a", Tool.solOwnershipSuffix(root,slot));
  fs.writeFileSync(collision, Buffer.from([7, 8, 9]));
  rejected(() => Tool.verifyPreparedTarget(root, slot, shared), "target_verification_failed");
  const boundPath = path.join(roles, slot + ".json");
  const imported = snapshotFixture.imported(slot, Buffer.from(targetRaw), target);
  const originals = path.join(roles, ".legacy-originals", slot);
  fs.mkdirSync(originals,{recursive:true});
  for (const [name, bytes] of imported.originals) fs.writeFileSync(path.join(originals, name), bytes);
  fs.writeFileSync(boundPath, imported.raw);
  rejected(() => Tool.verifyPreparedTarget(root, slot, shared), "invalid_target_json");
  const postLaunchVerification = Tool.verifyPreparedContent(root, slot, shared);
  equal(postLaunchVerification.verificationScope, "json-content-only", "post-launch mode declares its limited verification scope");
  equal(postLaunchVerification.observations.targetSolAbsent, false, "post-launch mode reports the legacy SOL without rejecting it");
  equal(postLaunchVerification.runtimeSolContentInspected, false, "content-only mode never implies that runtime SOL content was inspected");
  ok(!Object.prototype.hasOwnProperty.call(postLaunchVerification.assertions, "targetSolAbsent"), "SOL absence is not a required content-only assertion");
  ok(Object.values(postLaunchVerification.assertions).every(Boolean), "content-only mode checks the bound JSON");
  equal(postLaunchVerification.binding.slot, slot, "same slot binding");
  fs.writeFileSync(boundPath, imported.raw.toString("utf8").replace("retain","change"));
  equal(fs.readFileSync(targetPath, "utf8"), targetRaw, "original seed stays unchanged after import");
  rejected(() => Tool.verifyPreparedContent(root, slot, shared), "invalid_target_json");

  equal(Tool.parseArgs(["--verify-content-only"]).verifyContentOnly, true, "content-only CLI mode parses explicitly");
  equal(Tool.parseArgs(["--fixture", Tool.REWARD_ROOT_ACCEPTANCE_FIXTURE]).fixture,
    Tool.REWARD_ROOT_ACCEPTANCE_FIXTURE, "reward-root fixture CLI mode parses explicitly");
  rejected(() => Tool.parseArgs(["--verify-only", "--verify-content-only"]), "conflicting_verification_modes");

  rejected(() => Tool.assertSafeArgs({ seedSlot: "crazyflasher7_saves", slot: "crazyflasher7_saves2" }), "unsafe_target_slot");
  rejected(() => Tool.assertSafeArgs({ seedSlot: slot, slot }), "seed_equals_target");
  rejected(() => Tool.assertSafeArgs({ seedSlot: slot.toUpperCase(), slot }), "seed_equals_target");
  rejected(() => prepare("crazyflasher7_saves2"), "unsafe_target_slot");
  rejected(() => Tool.assertSafeArgs({ seedSlot: "crazyflasher7_saves", slot, fixture: "unknown" }), "unsupported_fixture");
  rejected(() => Tool.assertTargetSlotNotInUse({ save: { slot }, saveRuntime: { savePath: "another" } }, slot), "target_slot_in_use");
  rejected(() => Tool.assertTargetSlotNotInUse({ save: { slot: slot.toUpperCase() } }, slot, root), "target_slot_in_use");
  rejected(() => Tool.assertTargetSlotNotInUse({ saveRuntime: { savePath: targetPath.toUpperCase() } }, slot, root), "target_slot_in_use");
  rejected(() => Tool.assertTargetSlotNotInUse({ save: {}, saveRuntime: {} }, slot), "runtime_status_incomplete");
  const probeOrder = [];
  await rejectedAsync(() => Tool.assertTargetNotRunning(root, slot, {
    ports: [41001, 41002],
    queryAgentStatus: async (port) => {
      probeOrder.push(port);
      if (port === 41001) return { reachable: true, status: { save: { slot: "unrelated_slot" } } };
      return { reachable: true, status: { save: { slot } } };
    },
  }), "target_slot_in_use");
  equal(probeOrder, [41001, 41002], "a safe first Launcher cannot hide a later instance using the target slot");
  const safeGuard = await Tool.assertTargetNotRunning(root, slot, {
    ports: [41003, 41004, 41005],
    queryAgentStatus: async (port) => {
      if (port === 41003) return { reachable: false, status: null };
      return { reachable: true, status: { save: { slot: "safe_" + port } } };
    },
  });
  equal(safeGuard.port, 41004, "the first reachable unrelated Launcher remains the compatibility summary port");
  equal(safeGuard.slots, ["safe_41004", "safe_41005"], "all reachable unrelated Launcher slots are reported");
  equal(safeGuard.instances.map((instance) => instance.port), [41004, 41005], "unreachable ports are skipped while all reachable instances are retained");
  let rawSocketConnections = 0;
  const rawSockets = new Set();
  const rawSocketServer = net.createServer((socket) => {
    rawSocketConnections += 1;
    rawSockets.add(socket);
    socket.on("close", () => rawSockets.delete(socket));
  });
  const socketPort = await listen(rawSocketServer);
  const requestedPaths = [];
  const receivedTokens = [];
  const token = crypto.randomBytes(32).toString("base64url");
  const launcherHttp = http.createServer((request, response) => {
    requestedPaths.push(request.method + " " + request.url);
    receivedTokens.push(request.headers["x-cf7-automation-token"] || null);
    if (request.method === "POST" && request.url === "/testConnection") {
      response.writeHead(200, { "Content-Type": "application/x-www-form-urlencoded" });
      response.end("status=success");
    } else if (request.method === "GET" && request.url === "/getSocketPort") {
      response.writeHead(200, { "Content-Type": "application/x-www-form-urlencoded" });
      response.end("socketPort=" + socketPort);
    } else if (request.method === "POST" && request.url === "/task") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true, result: { save: { slot: "integration_safe_slot" } } }));
    } else {
      response.writeHead(404);
      response.end("Not Found");
    }
  });
  try {
    const httpPort = await listen(launcherHttp);
    const localAppData = path.join(root, "local-app-data");
    const credentialPath = LegacyHttpAuth.expectedCredentialPath(
      root,
      {localAppData});
    fs.mkdirSync(path.dirname(credentialPath), {recursive: true});
    fs.writeFileSync(path.join(root, "launcher_ports.json"), JSON.stringify({
      pid: process.pid,
      httpPort,
      socketPort,
      legacyHttpAuthFile: credentialPath,
    }), "utf8");
    fs.writeFileSync(credentialPath, JSON.stringify({
      v: 1,
      kind: "legacy_http_automation",
      pid: process.pid,
      processStartUtcTicks: "638900000000000000",
      lifecycleId: crypto.randomBytes(16).toString("base64url"),
      header: LegacyHttpAuth.HEADER_NAME,
      token,
      capabilities: ["legacy.task"],
    }), "utf8");
    const pairedGuard = await Tool.assertTargetNotRunning(root, slot, {
      legacyHttpOptions: {
        localAppData,
        resolveProcessStartUtcTicks:
          () => "638900000000000000",
      },
    });
    equal(pairedGuard.instances.map((instance) => instance.port), [httpPort], "the confirmed Launcher HTTP instance is scanned exactly once");
    equal(pairedGuard.skippedSocketPorts, [], "exact launcher_ports.json avoids probing the paired XMLSocket port");
    equal(rawSocketConnections, 0, "the paired non-HTTP socket is never probed as HTTP");
    equal(requestedPaths, ["POST /testConnection", "GET /getSocketPort", "POST /task"], "exact Launcher identity and authenticated status endpoints are used");
    equal(receivedTokens, [null, null, token], "only the privileged /task request carries the lifecycle credential");
  } finally {
    rawSockets.forEach((socket) => socket.destroy());
    await Promise.all([close(launcherHttp), close(rawSocketServer)]);
  }
  rejected(() => Tool.fillBackpack(fixtureSave({}), 1), "no_legal_donor");
  fs.writeFileSync(path.join(saves, "seed_without_antibiotic.json"), JSON.stringify(fixtureSave({
    "0": { name: "测试步枪", value: { level: 1 } },
  })), "utf8");
  rejected(() => Tool.prepareTarget(root, { seedSlot: "seed_without_antibiotic", slot: "cf7_agent_missing_antibiotic" }, {
    sharedObjectsRoot: shared,
  }), "antibiotic_stack_missing");
  rejected(() => Tool.assertExactScenario(fixtureSave({
    "0": { name: "加强抗生素药剂", value: 1 },
  })), "antibiotic_stack_missing");
  rejected(() => Tool.assertExactScenario(fixtureSave({
    "0": { name: "抗生素", value: 1 },
    "1": { name: "黑暗吉他", value: { level: 1 } },
  })), "dark_guitar_already_present");

  console.log(JSON.stringify({ ok: true, checks, root: "isolated-temp" }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
