"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { assertAgentSlot, slotsRoot } = require("../../cf7-agent/lib/harness-save-files");
const { sha256OfValue } = require("./arena-calibration-core");

const MAIN_SWF = "CRAZYFLASHER7MercenaryEmpire.swf";

function originSuffixes(swfOrigin) {
  const parsed = path.parse(swfOrigin);
  const relative = swfOrigin.slice(parsed.root.length).split(/[\\/]/).filter(Boolean);
  const variants = [["localhost", ...relative]];
  if (/^[A-Za-z]:/.test(parsed.root)) variants.push(["localhost", parsed.root[0], ...relative]);
  return variants;
}

function assertOrdinaryDirectory(directory) {
  if (fs.lstatSync(directory).isSymbolicLink()) {
    throw new Error(`save origin contains a reparse/symlink directory: ${directory}`);
  }
}

function solOriginDirectories(root, options = {}) {
  const appData = options.appData === undefined ? process.env.APPDATA : options.appData;
  if (!appData) throw new Error("APPDATA is required to verify protected Flash saves");
  const sharedRoot = path.join(path.resolve(appData), "Macromedia", "Flash Player", "#SharedObjects");
  if (!fs.existsSync(sharedRoot)) return [];
  assertOrdinaryDirectory(sharedRoot);
  const canonicalRoot = fs.realpathSync(root);
  const requestedSwf = path.resolve(options.swfOrigin || path.join(canonicalRoot, MAIN_SWF));
  const swfOrigin = fs.existsSync(requestedSwf) ? fs.realpathSync(requestedSwf) : requestedSwf;
  if (path.dirname(swfOrigin).toLowerCase() !== canonicalRoot.toLowerCase()
      || path.basename(swfOrigin).toLowerCase() !== MAIN_SWF.toLowerCase()) {
    throw new Error("SWF origin is not the canonical main SWF under the requested root");
  }
  const variants = originSuffixes(swfOrigin);
  const directories = new Set();
  for (const hashEntry of fs.readdirSync(sharedRoot, { withFileTypes: true })) {
    if (hashEntry.isSymbolicLink()) throw new Error("SharedObjects contains a reparse/symlink hash directory");
    if (!hashEntry.isDirectory()) continue;
    const hashRoot = path.join(sharedRoot, hashEntry.name);
    assertOrdinaryDirectory(hashRoot);
    for (const variant of variants) {
      const origin = path.join(hashRoot, ...variant);
      if (!fs.existsSync(origin)) continue;
      let current = hashRoot;
      for (const part of variant) {
        current = path.join(current, part);
        assertOrdinaryDirectory(current);
      }
      directories.add(origin);
    }
  }
  return [...directories].sort();
}

function listSolFilesForOrigin(root, options = {}) {
  const files = [];
  const slots = new Map();
  for (const origin of solOriginDirectories(root, options)) {
    for (const entry of fs.readdirSync(origin, { withFileTypes: true })) {
      if (!/\.sol$/i.test(entry.name)) continue;
      if (!entry.isFile() || entry.isSymbolicLink()) throw new Error(`unsupported SOL entry: ${entry.name}`);
      const slot = entry.name.slice(0, -4);
      const key = slot.toLowerCase();
      if (slots.has(key)) throw new Error(`ambiguous SOL origin for slot ${slot}: multiple exact origin files`);
      slots.set(key, true);
      files.push({ slot, filePath: path.join(origin, entry.name) });
    }
  }
  return files;
}

function findSolFiles(root, slot, options = {}) {
  if (!/^[A-Za-z0-9_-]+$/.test(slot)) throw new Error("unsafe SOL slot name");
  return listSolFilesForOrigin(root, options)
    .filter((entry) => entry.slot.toLowerCase() === slot.toLowerCase()).map((entry) => entry.filePath);
}

function fileFingerprint(root, filePath, slot, kind) {
  const bytes = fs.readFileSync(filePath);
  const relative = path.relative(root, filePath);
  const pathKey = crypto.createHash("sha256").update(path.resolve(filePath).toLowerCase(), "utf8").digest("hex").slice(0, 16);
  return {
    key: `${kind}:${slot}:${pathKey}`, kind, slot,
    path: relative.startsWith("..") ? `${kind}/${path.basename(filePath)}` : relative.replace(/\\/g, "/"),
    sha256: `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`,
    size: bytes.length,
  };
}

// Only the new role can change. Protect both the input and every SOL,
// including those with the same name as a dedicated target.
function targetPaths(root, slot) {
  assertAgentSlot(slot);
  const directory = slotsRoot(root);
  const savesDir = path.dirname(directory);
  const current = directory.toLowerCase();
  return { slot, current, savesDir, primary: path.join(current, slot.toLowerCase() + ".json"),
    writer: path.join(current, ".writer.lock"),
    handoff: path.join(savesDir.toLowerCase(), ".runtime-handoff", slot.toLowerCase(), "writer.lock") };
}

function isTargetDurableArtifact(full, target) {
  const file = path.resolve(full).toLowerCase();
  if (file === target.handoff) return fs.lstatSync(full).size === 0;
  if (file.startsWith(target.primary + ".")
      && /^\.(?:previous|tmp)-[a-f0-9]{32}$/.test(file.slice(target.primary.length))) return true;
  const parts = path.relative(target.current, file).split(path.sep);
  if (parts.length !== 3 || parts[1] !== target.slot.toLowerCase()) return false;
  const [folder, , name] = parts;
  return (folder === ".history" && /^[a-f0-9]{32}\.[1-9][0-9]*\.json$/.test(name))
    || (folder === ".legacy-originals" && /^[a-f0-9]{64}\.(?:json|bak)$/.test(name));
}

function recordFile(root, full, kind, allowed, files, targetArtifacts) {
  const key = path.resolve(full).toLowerCase();
  if (kind !== "flash_sol") {
    if (allowed.some(target => key === target.writer || key === target.primary)) return;
    const owner = allowed.find(target => isTargetDurableArtifact(full, target));
    if (owner) {
      targetArtifacts.push(fileFingerprint(root, full, owner.slot, "target_durable_artifact"));
      return;
    }
  }
  const slot = kind === "save_file" ? path.basename(full).split(".json")[0] : path.basename(full);
  files.push(fileFingerprint(root, full, slot, kind));
}

function captureProtectedSaveSnapshot(root, targetSlot, options = {}) {
  const allowed = [targetPaths(root, targetSlot)];
  const { savesDir } = allowed[0];
  const files = [];
  const targetArtifacts = [];
  // Walk save payloads and backups independently of the live JSON index. This
  // also covers custom slots and SOL-only slots without reading another origin.
  const walk = (directory) => {
    if (!fs.existsSync(directory)) return;
    assertOrdinaryDirectory(directory);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`unsupported save reparse entry: ${full}`);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        recordFile(root, full, "save_file", allowed, files, targetArtifacts);
      }
    }
  };
  walk(savesDir);
  for (const entry of listSolFilesForOrigin(root, options)) {
    files.push(fileFingerprint(root, entry.filePath, entry.slot, "flash_sol"));
  }
  files.sort((a, b) => a.key.localeCompare(b.key));
  return {
    capturedAt: new Date().toISOString(), targetSlot, files, targetArtifacts,
    snapshotHash: sha256OfValue(files.map(({ key, sha256, size }) => ({ key, sha256, size }))),
  };
}

// The coordinator owns this wider boundary. Workers cannot exempt each other
// by a prefix. Protect every input and its enclosing archive across both Workers.
function captureGlobalProtectionSnapshot(options) {
  if (!options || !Array.isArray(options.saveRoots) || !Array.isArray(options.allowedTargets)
      || !path.isAbsolute(options.sharedObjectsRoot || "")) throw new Error("explicit global save protection roots are required");
  const sharedRoot = path.resolve(options.sharedObjectsRoot);
  const allowed = options.allowedTargets.map((target) => {
    if (!target || !path.isAbsolute(target.swfOrigin || "") || !/^cf7_agent_[A-Za-z0-9_-]+$/.test(target.slot || "")) {
      throw new Error("global writable targets require an exact SWF origin and dedicated slot");
    }
    const parent = fs.realpathSync(path.dirname(target.swfOrigin));
    const swfOrigin = path.join(parent, path.basename(target.swfOrigin));
    if (path.basename(swfOrigin).toLowerCase() !== MAIN_SWF.toLowerCase()) throw new Error("invalid allowed SWF origin");
    const paths = targetPaths(parent, target.slot);
    if (!options.saveRoots.some(root => path.resolve(root).toLowerCase() === paths.savesDir.toLowerCase())) {
      throw new Error("Global protection requires the whole saves directory for each Worker");
    }
    return { swfOrigin, ...paths };
  });
  const files = [];
  const targetArtifacts = [];
  const seen = new Set();
  const walk = (directory, kind) => {
    if (!fs.existsSync(directory)) return;
    assertOrdinaryDirectory(directory);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`global protection found a reparse/symlink entry: ${full}`);
      if (entry.isDirectory()) walk(full, kind);
      else if (entry.isFile()) {
        if (kind === "flash_sol" && !/\.sol$/i.test(entry.name)) continue;
        const key = full.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        recordFile(directory, full, kind, allowed, files, targetArtifacts);
      }
    }
  };
  options.saveRoots.forEach((root) => {
    if (!path.isAbsolute(root)) throw new Error("global save roots must be absolute");
    walk(path.resolve(root), "shadow_file");
  });
  walk(sharedRoot, "flash_sol");
  files.sort((a, b) => a.key.localeCompare(b.key));
  return { schema: "arena-worker.global-save-snapshot.v1", capturedAt: new Date().toISOString(),
    saveRoots: options.saveRoots.map((root) => path.resolve(root)), sharedObjectsRoot: sharedRoot,
    allowedTargets: allowed.map(({ swfOrigin, slot }) => ({ swfOrigin, slot })), files, targetArtifacts,
    snapshotHash: sha256OfValue(files.map(({ key, sha256, size }) => ({ key, sha256, size }))) };
}

module.exports = { captureGlobalProtectionSnapshot, captureProtectedSaveSnapshot, findSolFiles,
  listSolFilesForOrigin, solOriginDirectories };
