#!/usr/bin/env node
"use strict";

// Prepare a disposable, full-backpack save for the map-loot target_full path.
// Publish one unbound business-only seed in a new cf7_agent_* slot. The Host owns the first revision.

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const LegacyHttpClient = require("./lib/legacy-http-client");
const Saves = require("./cf7-agent/lib/harness-save-files");
const { prepareSeed } = require("./cf7-agent/save-manager");
const { isValidAgentSlot } = require("./cf7-agent/player-save-guard");

const DEFAULT_SEED_SLOT = "crazyflasher7_saves";
const DEFAULT_TARGET_SLOT = "cf7_agent_loot_target_full_v1";
const REWARD_ROOT_ACCEPTANCE_FIXTURE = "reward-root-partial-v1";
const REWARD_ROOT_FIXTURE_PACK = "感恩节礼包";
const REWARD_ROOT_FIXTURE_SLOT = 49;
const REWARD_ROOT_FIXTURE_CHARACTER_NAME = "A1奖励根事务验收档";
const SAFE_SLOT_RE = /^[A-Za-z0-9_-]+$/;
const SLOT_COUNT = 50;

class PrepareError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = "PrepareError";
    this.code = code;
    this.details = details || null;
    this.isUsageError = ["unknown_argument", "missing_argument_value", "conflicting_verification_modes"].includes(code);
  }
}

function fail(code, message, details) {
  throw new PrepareError(code, message, details);
}

function projectRoot() {
  return path.resolve(__dirname, "..");
}

function parseArgs(argv) {
  const args = {
    seedSlot: DEFAULT_SEED_SLOT,
    slot: DEFAULT_TARGET_SLOT,
    fixture: null,
    verifyOnly: false,
    verifyContentOnly: false,
    root: projectRoot(),
    help: false,
  };
  function valueAfter(index, option) {
    if (index + 1 >= argv.length || String(argv[index + 1]).startsWith("--")) {
      fail("missing_argument_value", option + " requires a value");
    }
    return argv[index + 1];
  }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--seed-slot") args.seedSlot = valueAfter(index++, token);
    else if (token === "--slot") args.slot = valueAfter(index++, token);
    else if (token === "--fixture") args.fixture = valueAfter(index++, token);
    else if (token === "--root") args.root = valueAfter(index++, token);
    else if (token === "--verify-only") args.verifyOnly = true;
    else if (token === "--verify-content-only") args.verifyContentOnly = true;
    else if (token === "--help" || token === "-h") args.help = true;
    else fail("unknown_argument", "unknown argument: " + token);
  }
  if (args.verifyOnly && args.verifyContentOnly) {
    fail("conflicting_verification_modes", "--verify-only and --verify-content-only are mutually exclusive");
  }
  args.root = path.resolve(args.root);
  return args;
}

function printHelp() {
  console.log([
    "Usage: node tools/prepare-loot-target-full-save.js [options]",
    "",
    "Creates a new cf7_agent_* JSON seed and fills backpack slots 0..49.",
    "Close the game and Launcher. Existing saves and legacy artifacts are never replaced.",
    "",
    "Options:",
    "  --seed-slot <slot>  Read-only source JSON. Default: " + DEFAULT_SEED_SLOT,
    "  --slot <slot>       Dedicated target. Default: " + DEFAULT_TARGET_SLOT,
    "  --fixture <name>    Optional exact fixture: " + REWARD_ROOT_ACCEPTANCE_FIXTURE,
    "  --verify-only       Verify the original unpublished seed and its ownership record.",
    "  --verify-content-only  Check the current Host-bound JSON content without writing.",
    "  --root <path>       Project root (mainly useful for isolated tests).",
  ].join("\n"));
}

function assertSafeArgs(args) {
  if (!isValidAgentSlot(args.slot)) {
    fail("unsafe_target_slot", "target slot must be a dedicated cf7_agent_* slot and can never be a live save slot");
  }
  if (!SAFE_SLOT_RE.test(String(args.seedSlot || "")) || String(args.seedSlot).includes("..")) {
    fail("unsafe_seed_slot", "seed slot must contain only letters, digits, underscore, or hyphen");
  }
  if (args.seedSlot.toLowerCase() === args.slot.toLowerCase()) {
    fail("seed_equals_target", "seed slot must differ from the dedicated target slot");
  }
  if (args.fixture != null && args.fixture !== REWARD_ROOT_ACCEPTANCE_FIXTURE) {
    fail("unsupported_fixture", "unsupported exact fixture: " + args.fixture);
  }
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isValidSaveData(data) {
  if (!isPlainObject(data) || data.version !== "3.0" || typeof data.lastSaved !== "string" || !data.lastSaved) return false;
  if (!Array.isArray(data["0"]) || data["0"].length < 14 || data["0"][0] == null || Number.isNaN(Number(data["0"][3]))) return false;
  if (!Array.isArray(data["1"]) || data["1"].length < 28 || !Array.isArray(data["4"]) || data["4"].length < 2 || !Array.isArray(data["5"]) || !Array.isArray(data["7"]) || data["7"].length < 5) return false;
  if (!isPlainObject(data.inventory) || !isPlainObject(data.inventory["背包"]) || !isPlainObject(data.collection) || !isPlainObject(data.infrastructure)) return false;
  if (!isPlainObject(data.tasks) || !Array.isArray(data.tasks.tasks_to_do) || !isPlainObject(data.tasks.tasks_finished) || !isPlainObject(data.tasks.task_chains_progress)) return false;
  if (!isPlainObject(data.pets) || !Array.isArray(data.pets["宠物信息"]) || data.pets["宠物信息"].length < 5 || data.pets["宠物领养限制"] == null) return false;
  return isPlainObject(data.shop) && Array.isArray(data.shop["商城已购买物品"]) && Array.isArray(data.shop["商城购物车"]);
}

function isLegalInventoryEntry(value) {
  return isPlainObject(value)
    && typeof value.name === "string" && value.name.trim() !== ""
    && Object.prototype.hasOwnProperty.call(value, "value");
}

function exactScenarioAssertions(data) {
  const inspected = inspectBackpack(data);
  return {
    numericAntibioticStackPresent: inspected.donors.some((entry) => (
      entry.name === "抗生素"
      && typeof entry.value === "number"
      && Number.isFinite(entry.value)
      && entry.value > 0
    )),
    darkGuitarAbsent: !inspected.donors.some((entry) => entry.name === "黑暗吉他"),
  };
}

function assertExactScenario(data) {
  const assertions = exactScenarioAssertions(data);
  if (!assertions.numericAntibioticStackPresent) {
    fail("antibiotic_stack_missing", "exact target_full requires an existing positive numeric 抗生素 stack");
  }
  if (!assertions.darkGuitarAbsent) {
    fail("dark_guitar_already_present", "exact target_full requires 黑暗吉他 to be absent before map loot");
  }
  return assertions;
}

function sha256Buffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function saveJsonPath(root, slot) {
  return path.join(root, "saves", String(slot) + ".json");
}

function readValidSave(root, slot, code, read = Saves.readSlot) {
  try {
    const { file, data, bytes } = read(root, slot);
    if (!isValidSaveData(data) || (data._store && !Saves.isCommit(data._store, slot))) {
      throw new Error("invalid character schema or save identity");
    }
    return { file, data, sha256: sha256Buffer(bytes) };
  } catch (error) {
    fail(code, "could not validate JSON for " + slot, { cause: error.message });
  }
}

function localTimestamp(date) {
  const value = date || new Date();
  const pad = (number) => String(number).padStart(2, "0");
  return value.getFullYear() + "-" + pad(value.getMonth() + 1) + "-" + pad(value.getDate())
    + " " + pad(value.getHours()) + ":" + pad(value.getMinutes()) + ":" + pad(value.getSeconds());
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function inspectBackpack(data) {
  const bag = data.inventory && data.inventory["背包"];
  if (!isPlainObject(bag)) fail("invalid_backpack", "save inventory.背包 must be an object");
  const occupied = [];
  const donors = [];
  Object.keys(bag).forEach((key) => {
    if (!/^(0|[1-9]\d*)$/.test(key)) fail("invalid_backpack_slot", "backpack contains a non-numeric slot key: " + key);
    const slot = Number(key);
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) {
      fail("invalid_backpack_slot", "backpack contains an out-of-range slot: " + key);
    }
    if (!isLegalInventoryEntry(bag[key])) fail("invalid_inventory_entry", "backpack slot " + key + " is not a legal inventory entry");
    occupied.push(slot);
    donors.push(bag[key]);
  });
  occupied.sort((a, b) => a - b);
  return { bag, occupied, donors };
}

function fillBackpack(data, nowMs) {
  const before = inspectBackpack(data);
  const empty = [];
  for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
    if (!Object.prototype.hasOwnProperty.call(before.bag, String(slot))) empty.push(slot);
  }
  if (empty.length && !before.donors.length) {
    fail("no_legal_donor", "cannot fill an empty backpack without an existing legal inventory entry");
  }
  const base = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();
  const inserted = [];
  empty.forEach((slot, index) => {
    const clone = deepClone(before.donors[index % before.donors.length]);
    clone.lastUpdate = base + index + 1;
    before.bag[String(slot)] = clone;
    inserted.push(slot);
  });
  const after = inspectBackpack(data);
  const uniqueInsertedUpdates = new Set(inserted.map((slot) => after.bag[String(slot)].lastUpdate)).size === inserted.length;
  return {
    beforeOccupied: before.occupied,
    insertedSlots: inserted,
    afterOccupied: after.occupied,
    assertions: {
      sourceEntriesLegal: before.donors.every(isLegalInventoryEntry),
      filledOnlyPreviouslyEmptySlots: inserted.every((slot) => !before.occupied.includes(slot)),
      insertedLastUpdatesIndependent: uniqueInsertedUpdates,
      slots0To49Full: after.occupied.length === SLOT_COUNT && after.occupied.every((slot, index) => slot === index),
    },
  };
}

function emptyRewardInboxFeature() {
  return {
    v: 1,
    sequence: 0,
    authorityRevision: 1,
    batches: [],
    receipts: [],
    migrations: [],
    supplyKeys: [],
    activeClaimRoot: null,
    claimRootTerminal: null,
  };
}

function rewardRootAcceptanceAssertions(data) {
  const inspected = inspectBackpack(data);
  const fixedSlot = inspected.bag[String(REWARD_ROOT_FIXTURE_SLOT)];
  const packCount = inspected.donors.filter((entry) => (
    entry.name === REWARD_ROOT_FIXTURE_PACK
  )).length;
  const ext = isPlainObject(data.ext) ? data.ext : null;
  const feature = ext && isPlainObject(ext.rewardInbox) ? ext.rewardInbox : null;
  const featureKeys = feature ? Object.keys(feature).sort() : [];
  const expectedFeatureKeys = Object.keys(emptyRewardInboxFeature()).sort();
  return {
    rewardRootCharacterNameDistinct: Array.isArray(data["0"])
      && data["0"][0] === REWARD_ROOT_FIXTURE_CHARACTER_NAME,
    rewardRootBackpackInitiallyFull: inspected.occupied.length === SLOT_COUNT
      && inspected.occupied.every((slot, index) => slot === index),
    rewardRootPackAtFixedSlot: isLegalInventoryEntry(fixedSlot)
      && fixedSlot.name === REWARD_ROOT_FIXTURE_PACK
      && fixedSlot.value === 1
      && Number.isFinite(Number(fixedSlot.lastUpdate)),
    rewardRootPackUnique: packCount === 1,
    rewardRootInboxCanonicalEmpty: !!feature
      && featureKeys.length === expectedFeatureKeys.length
      && featureKeys.every((key, index) => key === expectedFeatureKeys[index])
      && feature.v === 1
      && feature.sequence === 0
      && feature.authorityRevision === 1
      && Array.isArray(feature.batches) && feature.batches.length === 0
      && Array.isArray(feature.receipts) && feature.receipts.length === 0
      && Array.isArray(feature.migrations) && feature.migrations.length === 0
      && Array.isArray(feature.supplyKeys) && feature.supplyKeys.length === 0
      && feature.activeClaimRoot === null
      && feature.claimRootTerminal === null,
  };
}

function installRewardRootAcceptanceFixture(data, nowMs) {
  const inspected = inspectBackpack(data);
  const full = inspected.occupied.length === SLOT_COUNT
    && inspected.occupied.every((slot, index) => slot === index);
  if (!full) {
    fail("fixture_requires_full_backpack", "reward-root fixture requires a full 0..49 backpack before installation");
  }
  if (inspected.donors.some((entry) => entry.name === REWARD_ROOT_FIXTURE_PACK)) {
    fail("fixture_pack_already_present", "reward-root fixture requires the deterministic reward pack to be absent from the seed clone");
  }
  if (!isPlainObject(data.ext)) data.ext = {};
  data["0"][0] = REWARD_ROOT_FIXTURE_CHARACTER_NAME;
  data.ext.rewardInbox = emptyRewardInboxFeature();
  const base = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();
  inspected.bag[String(REWARD_ROOT_FIXTURE_SLOT)] = {
    name: REWARD_ROOT_FIXTURE_PACK,
    value: 1,
    lastUpdate: base + SLOT_COUNT + 1,
  };
  const assertions = rewardRootAcceptanceAssertions(data);
  if (!Object.values(assertions).every(Boolean)) {
    fail("fixture_installation_failed", "reward-root fixture did not satisfy its exact assertions", assertions);
  }
  return {
    name: REWARD_ROOT_ACCEPTANCE_FIXTURE,
    rewardPackName: REWARD_ROOT_FIXTURE_PACK,
    rewardPackSlot: REWARD_ROOT_FIXTURE_SLOT,
    characterName: REWARD_ROOT_FIXTURE_CHARACTER_NAME,
    assertions,
  };
}

function exactFixtureAssertions(data, fixture) {
  if (fixture == null) return {};
  if (fixture === REWARD_ROOT_ACCEPTANCE_FIXTURE) {
    return rewardRootAcceptanceAssertions(data);
  }
  fail("unsupported_fixture", "unsupported exact fixture: " + fixture);
}

function solOwnershipSuffix(root, slot) {
  const absoluteRoot = path.resolve(root);
  const localRoot = path.relative(path.parse(absoluteRoot).root, absoluteRoot);
  return path.join("localhost", localRoot, "CRAZYFLASHER7MercenaryEmpire.swf", String(slot) + ".sol");
}

function isOwnedSolPath(root, slot, candidatePath) {
  return path.resolve(candidatePath).toLowerCase().endsWith((path.sep + solOwnershipSuffix(root, slot)).toLowerCase());
}

function findSolFiles(root, slot, sharedObjectsRoot) {
  const sharedRoot = sharedObjectsRoot || (process.env.APPDATA && path.join(process.env.APPDATA, "Macromedia", "Flash Player", "#SharedObjects"));
  if (!sharedRoot || !fs.existsSync(sharedRoot)) return [];
  const expected = String(slot) + ".sol";
  const found = [];
  const stack = [sharedRoot];
  while (stack.length) {
    const directory = stack.pop();
    let entries;
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch (_error) { continue; }
    entries.forEach((entry) => {
      const candidate = path.join(directory, entry.name);
      if (entry.isDirectory()) stack.push(candidate);
      else if (entry.isFile() && entry.name === expected && isOwnedSolPath(root, slot, candidate)) found.push(candidate);
    });
  }
  return found.sort();
}

// Read-only collision check, including executable and SWF2ES locations.
// Keep isOwnedSolPath narrower for historical consumers that can move files.
function legacyConflicts(root, slot, sharedObjectsRoot) {
  const absolute = path.resolve(root);
  const drive = path.parse(absolute).root;
  const suffix = path.relative(drive, absolute);
  const locations = [sharedObjectsRoot || (process.env.APPDATA && path.join(process.env.APPDATA,
    "Macromedia", "Flash Player", "#SharedObjects")), path.join(root, "tmp", "swf2es-dev", "profile", "SharedObjects")];
  const files = new Set();
  for (const shared of locations) {
    if (!shared || !fs.existsSync(shared)) continue;
    for (const hash of fs.readdirSync(shared, { withFileTypes: true })) {
      if (!hash.isDirectory()) continue;
      const scoped = path.join(shared, hash.name, "localhost");
      for (const dir of /^[A-Za-z]:/.test(drive)
        ? [path.join(scoped, suffix), path.join(scoped, drive[0], suffix)] : [path.join(scoped, suffix)]) {
        if (!fs.existsSync(dir)) continue;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
          const name = entry.name.toLowerCase();
          if (name !== slot.toLowerCase() + ".sol" && name !== slot.toLowerCase() + ".sol.intent") continue;
          const parent = entry.parentPath || entry.path;
          if (/^CRAZYFLASHER7MercenaryEmpire\.(swf|exe)$/i.test(path.basename(parent)))
            files.add(relativeOrAbsolute(root, path.join(parent, entry.name)));
        }
      }
    }
  }
  return [...files].sort();
}

function relativeOrAbsolute(root, filePath) {
  const relative = path.relative(root, filePath);
  return !relative.startsWith("..") && !path.isAbsolute(relative) ? relative.replace(/\\/g, "/") : filePath;
}

function statusSlots(status) {
  let value = status;
  if (value && isPlainObject(value.result)) value = value.result;
  else if (value && isPlainObject(value.status)) value = value.status;
  else if (value && isPlainObject(value.data)) value = value.data;
  if (!isPlainObject(value)) fail("runtime_status_incomplete", "running Launcher returned no usable agent-control status");
  const candidates = [
    value.save && value.save.slot,
    value.saveRuntime && value.saveRuntime.savePath,
    value.slot,
    value.currentSlot,
  ].filter((entry) => entry != null).map(String);
  if (!candidates.length) {
    fail("runtime_status_incomplete", "running Launcher status did not expose an active or selected save slot", value);
  }
  return candidates;
}

function slotReferenceKeys(value, root) {
  const text = String(value).trim();
  const pathLike = path.isAbsolute(text) || /[\\/]/.test(text) || /\.json$/i.test(text);
  const slotName = pathLike ? path.basename(text, path.extname(text)) : text;
  const keys = new Set(["slot:" + slotName.toLowerCase()]);
  if (root) {
    const absolute = pathLike ? path.resolve(root, text) : saveJsonPath(root, text);
    keys.add("path:" + path.resolve(absolute).replace(/\//g, "\\").toLowerCase());
  }
  return keys;
}

function assertTargetSlotNotInUse(status, targetSlot, root) {
  const slots = statusSlots(status);
  const targetKeys = slotReferenceKeys(targetSlot, root);
  const targetInUse = slots.some((slot) => {
    for (const key of slotReferenceKeys(slot, root)) {
      if (targetKeys.has(key)) return true;
    }
    return false;
  });
  if (targetInUse) {
    fail("target_slot_in_use", "dedicated target slot is already selected by a running Launcher or Flash instance", { slots, targetSlot });
  }
  return slots;
}

function requestJson(port, method, pathname, body, timeoutMs, legacyHttpContext) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? "" : JSON.stringify(body);
    let authorizationHeaders;
    try {
      authorizationHeaders = LegacyHttpClient.authorizationHeadersFor(
        legacyHttpContext,
        pathname
      );
    } catch (error) {
      reject(error);
      return;
    }
    const request = http.request({
      hostname: "localhost", port, method, path: pathname, timeout: timeoutMs || 1500,
      headers: Object.assign(
        body == null
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(payload)
            },
        authorizationHeaders
      ),
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (_error) { /* caller decides whether this is a safe status */ }
        resolve({ statusCode: response.statusCode, text, json });
      });
    });
    request.on("timeout", () => request.destroy(new Error("request timed out")));
    request.on("error", reject);
    request.end(payload);
  });
}

function isConnectionAbsent(error) {
  return error && ["ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"].includes(error.code);
}

async function queryAgentStatus(legacyHttpContext) {
  const port = legacyHttpContext.httpPort;
  let identity;
  try {
    identity = await requestJson(
      port, "POST", "/testConnection", null, null, legacyHttpContext);
  } catch (error) {
    if (isConnectionAbsent(error)) return { reachable: false, status: null, socketPort: null };
    fail("runtime_status_unavailable", "unknown listener on localhost:" + port + " could not be identified as Launcher HTTP", { cause: error.message });
  }
  const identityStatus = new URLSearchParams(identity.text.trim()).get("status");
  if (identity.statusCode < 200 || identity.statusCode >= 300 || identityStatus !== "success") {
    fail("runtime_status_unavailable", "unknown HTTP listener on localhost:" + port + " did not provide the Launcher identity endpoint", { response: identity.text.slice(0, 300) });
  }
  let socketInfo;
  try {
    socketInfo = await requestJson(
      port, "GET", "/getSocketPort", null, null, legacyHttpContext);
  } catch (error) {
    fail("runtime_status_unavailable", "Launcher HTTP on localhost:" + port + " did not declare its paired socket port", { cause: error.message });
  }
  const socketText = new URLSearchParams(socketInfo.text.trim()).get("socketPort");
  const socketPort = /^\d+$/.test(socketText || "") ? Number(socketText) : NaN;
  if (socketInfo.statusCode < 200 || socketInfo.statusCode >= 300
      || !Number.isInteger(socketPort) || socketPort < 1 || socketPort > 65535 || socketPort === port) {
    fail("runtime_status_unavailable", "Launcher HTTP on localhost:" + port + " returned an invalid paired socket port", { response: socketInfo.text.slice(0, 300) });
  }
  let task;
  try {
    task = await requestJson(
      port,
      "POST",
      "/task",
      { task: "agent_control", action: "status" },
      null,
      legacyHttpContext);
  } catch (error) {
    fail("runtime_status_unavailable", "reachable localhost:" + port + " did not provide a safe agent-control status", { cause: error.message });
  }
  if (task.statusCode >= 200 && task.statusCode < 300 && isPlainObject(task.json) && (task.json.success === true || task.json.ok === true)) {
    return { reachable: true, status: task.json, socketPort };
  }
  fail("runtime_status_unavailable", "reachable localhost:" + port + " did not provide a successful agent-control status", { task: task.text.slice(0, 300) });
}

async function assertTargetNotRunning(root, targetSlot, options) {
  const opts = options || {};
  const injectedPorts = Array.isArray(opts.ports) ? opts.ports.slice() : null;
  let exactContext = null;
  let ports = injectedPorts;
  if (ports === null) {
    const portsFile = path.join(root, "launcher_ports.json");
    if (!fs.existsSync(portsFile)) ports = [];
    else {
      exactContext = LegacyHttpClient.readExactLauncherHttpContext(
        root,
        opts.legacyHttpOptions || {});
      ports = [exactContext.httpPort];
    }
  }
  const statusQuery = typeof opts.queryAgentStatus === "function"
    ? opts.queryAgentStatus
    : (port) => {
        if (!exactContext || port !== exactContext.httpPort) {
          fail(
            "runtime_status_unavailable",
            "authenticated exact launcher_ports.json context is required",
            {port});
        }
        return queryAgentStatus(exactContext);
      };
  const instances = [];
  const pairedSocketPorts = new Set();
  const skippedSocketPorts = new Set();
  for (const port of ports) {
    if (pairedSocketPorts.has(port)) {
      skippedSocketPorts.add(port);
      continue;
    }
    const result = await statusQuery(port);
    if (!isPlainObject(result) || typeof result.reachable !== "boolean") {
      fail("runtime_status_unavailable", "Launcher status probe returned an invalid result for localhost:" + port);
    }
    if (!result.reachable) continue;
    if (Number.isInteger(result.socketPort)) pairedSocketPorts.add(result.socketPort);
    instances.push({
      port,
      socketPort: Number.isInteger(result.socketPort) ? result.socketPort : null,
      slots: assertTargetSlotNotInUse(result.status, targetSlot, root),
    });
  }
  return {
    port: instances.length ? instances[0].port : null,
    slots: Array.from(new Set(instances.reduce((all, instance) => all.concat(instance.slots), []))),
    instances,
    skippedSocketPorts: Array.from(skippedSocketPorts),
  };
}

function verifyPreparedTarget(root, slot, sharedObjectsRoot, options) {
  const opts = options || {};
  if (!isValidAgentSlot(slot)) fail("unsafe_target_slot", "verify an agent slot only");
  const prelaunch = opts.requireTargetSolAbsent !== false;
  const target = readValidSave(root, slot, "invalid_target_json", prelaunch ? Saves.verifyCloneSeed : Saves.readSlot);
  if (!prelaunch && !target.data._store) fail("unbound_target", "expected an imported JSON save");
  const solFiles = legacyConflicts(root, slot, sharedObjectsRoot);
  const targetSolAbsent = solFiles.length === 0;
  const report = {
    verificationScope: prelaunch ? "pre-launch-ready" : "json-content-only",
    runtimeSolContentInspected: false,
    targetPath: relativeOrAbsolute(root, target.file),
    before: { sha256: target.sha256 },
    after: { sha256: target.sha256 },
    binding: prelaunch ? null : Saves.commitFields(target.data._store),
    occupied: { before: [], after: [] },
    assertions: {},
    observations: { targetSolAbsent },
    solFiles,
  };
  const inspected = inspectBackpack(target.data);
  report.occupied.before = inspected.occupied;
  report.occupied.after = inspected.occupied;
  report.assertions = {
    targetValidJson: true,
    targetTombstoneAbsent: true,
    slots0To49Full: inspected.occupied.length === SLOT_COUNT && inspected.occupied.every((slotNumber, index) => slotNumber === index),
    allEntriesLegal: inspected.donors.every(isLegalInventoryEntry),
  };
  if (prelaunch) report.assertions.targetSolAbsent = targetSolAbsent;
  Object.assign(report.assertions, exactScenarioAssertions(target.data));
  Object.assign(report.assertions, exactFixtureAssertions(target.data, opts.fixture));
  if (!Object.values(report.assertions).every(Boolean)) fail("target_verification_failed", "target does not satisfy target_full save assertions", report);
  return report;
}

function verifyPreparedContent(root, slot, sharedObjectsRoot, options) {
  return verifyPreparedTarget(root, slot, sharedObjectsRoot,
    Object.assign({}, options || {}, { requireTargetSolAbsent: false }));
}

function prepareTarget(root, args, options) {
  const opts = options || {};
  assertSafeArgs(args);
  const seed = readValidSave(root, args.seedSlot, "invalid_seed_json");
  const clone = deepClone(seed.data);
  try { prepareSeed(clone); }
  catch (error) { fail("unsafe_seed", error.message); }
  const conflicts = legacyConflicts(root, args.slot, opts.sharedObjectsRoot);
  if (conflicts.length) fail("target_legacy_exists", "choose a new slot", { conflicts });
  const fill = fillBackpack(clone, opts.nowMs);
  const fixture = args.fixture === REWARD_ROOT_ACCEPTANCE_FIXTURE
    ? installRewardRootAcceptanceFixture(clone, opts.nowMs)
    : args.fixture == null ? null : exactFixtureAssertions(clone, args.fixture);
  const exactAssertions = assertExactScenario(clone);
  clone.lastSaved = localTimestamp(opts.now || new Date());
  // publishClone holds the offline writer gate, checks primary/peer/history, and creates a no-replace seed.
  try { Saves.publishClone(root, args.slot, clone); }
  catch (error) { fail("target_publish_failed", error.message); }
  const verification = verifyPreparedTarget(root, args.slot, opts.sharedObjectsRoot,
    { fixture: args.fixture });
  return {
    targetPath: verification.targetPath,
    seedPath: relativeOrAbsolute(root, seed.file),
    before: { sha256: null, occupied: fill.beforeOccupied },
    after: { sha256: verification.after.sha256, occupied: fill.afterOccupied },
    insertedSlots: fill.insertedSlots,
    fixture,
    assertions: Object.assign({
      seedUnchanged: readValidSave(root, args.seedSlot, "invalid_seed_json").sha256 === seed.sha256,
      targetJsonMinifiedUtf8: verification.after.sha256 === sha256Buffer(Buffer.from(JSON.stringify(clone))),
    }, fill.assertions, exactAssertions, fixture == null ? {} : fixture.assertions,
    verification.assertions),
    verification,
  };
}

async function run(args) {
  assertSafeArgs(args);
  if (args.verifyOnly) {
    const verification = verifyPreparedTarget(args.root, args.slot, null,
      { fixture: args.fixture });
    return { ok: true, mode: "verify-only", targetSlot: args.slot, seedSlot: args.seedSlot, runtimeGuard: null, ...verification };
  }
  if (args.verifyContentOnly) {
    const verification = verifyPreparedContent(args.root, args.slot, null,
      { fixture: args.fixture });
    return { ok: true, mode: "verify-content-only", targetSlot: args.slot, seedSlot: args.seedSlot, runtimeGuard: null, ...verification };
  }
  const runtimeGuard = await assertTargetNotRunning(args.root, args.slot);
  const prepared = prepareTarget(args.root, args);
  const report = { ok: true, mode: "prepare", targetSlot: args.slot, seedSlot: args.seedSlot, runtimeGuard, ...prepared };
  if (!Object.values(report.assertions).every(Boolean)) fail("post_write_assertion_failed", "prepared target failed a required assertion", report);
  return report;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) return printHelp();
  console.log(JSON.stringify(await run(args)));
}

module.exports = {
  DEFAULT_SEED_SLOT,
  DEFAULT_TARGET_SLOT,
  REWARD_ROOT_ACCEPTANCE_FIXTURE,
  REWARD_ROOT_FIXTURE_PACK,
  REWARD_ROOT_FIXTURE_SLOT,
  REWARD_ROOT_FIXTURE_CHARACTER_NAME,
  PrepareError,
  assertSafeArgs,
  assertExactScenario,
  assertTargetNotRunning,
  assertTargetSlotNotInUse,
  fillBackpack,
  exactScenarioAssertions,
  findSolFiles,
  legacyConflicts,
  installRewardRootAcceptanceFixture,
  isLegalInventoryEntry,
  isOwnedSolPath,
  isValidSaveData,
  parseArgs,
  prepareTarget,
  rewardRootAcceptanceAssertions,
  solOwnershipSuffix,
  verifyPreparedContent,
  verifyPreparedTarget,
};

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(JSON.stringify({ ok: false, code: error.code || "unhandled_error", message: error.message, details: error.details || null }));
    process.exit(error.isUsageError ? 2 : 1);
  });
}
