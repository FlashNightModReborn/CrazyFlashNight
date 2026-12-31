'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const {
  AGENT_SLOT_REGEX, isValidAgentSlot, assertAgentSlot, assertSafeSlotReadName, retiredCloneMarkers, slotsRoot
} = require('./lib/harness-save-files');

function findFlashSharedObjectDirs() {
  const appData = process.env.APPDATA;
  if (!appData) return [];
  const root = path.join(appData, 'Macromedia', 'Flash Player', '#SharedObjects');
  if (!fs.existsSync(root)) return [];

  const result = [];
  for (const profileEntry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!profileEntry.isDirectory()) continue;
    const profileDir = path.join(root, profileEntry.name);
    for (const host of ['localhost', '127.0.0.1']) {
      const hostDir = path.join(profileDir, host);
      if (fs.existsSync(hostDir) && fs.statSync(hostDir).isDirectory()) {
        result.push(hostDir);
      }
    }
  }
  return result;
}

function hashFile(filePath) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(filePath));
  return h.digest('hex');
}

function walkProtectedFiles(dir, predicate, out) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkProtectedFiles(full, predicate, out);
    } else if (entry.isFile()) {
      if (predicate(entry.name, full)) {
        const st = fs.statSync(full);
        out[full] = {
          size: st.size,
          mtimeMs: Math.trunc(st.mtimeMs),
          sha256: hashFile(full)
        };
      }
    }
  }
}

/**
 * Captures an exact byte/metadata baseline of every non-`cf7_agent_*` save file in `<projectRoot>/saves`
 * and every Flash Player SOL. The harness no longer writes SOLs, including agent ones.
 */
function snapshotPlayerSaves(projectRoot) {
  const absRoot = path.resolve(projectRoot);
  const files = {};

  const current = slotsRoot(absRoot);
  const savesDir = path.dirname(current);
  walkProtectedFiles(
    savesDir,
    (name, full) => {
      const bound = full.startsWith(current + path.sep);
      const parts = path.relative(bound ? current : savesDir, full).split(path.sep);
      if (parts.length === 1) {
        if (bound && name === '.writer.lock') return false;
        return !(name.endsWith('.json') && isValidAgentSlot(name.slice(0, -5)));
      }
      const owned = bound ? ['.history', '.legacy-originals'] : ['.runtime-handoff'];
      return !(owned.includes(parts[0]) && isValidAgentSlot(parts[1]));
    },
    files
  );

  for (const solDir of findFlashSharedObjectDirs()) {
    walkProtectedFiles(
      solDir,
      name => name.toLowerCase().endsWith('.sol'),
      files
    );
  }

  return {
    capturedAtUtc: new Date().toISOString(),
    projectRoot: absRoot,
    fileCount: Object.keys(files).length,
    files
  };
}

function verifyPlayerSavesUnchanged(baseline, closedSession) {
  if (!baseline || !baseline.files) {
    throw new Error('Invalid baseline passed to verifyPlayerSavesUnchanged');
  }
  const current = snapshotPlayerSaves(baseline.projectRoot);
  const violations = [];
  const allowed = new Map();
  const result = closedSession?.saveAndExitResult;
  if (closedSession?.ok === true && closedSession.exitedCleanly && result?.ok === true
      && result.commitConfirmed === true && result.flush?.ok === true
      && isValidAgentSlot(closedSession.slot) && result.slot === closedSession.slot
      && result.slot === closedSession.cloneAtEntry?.slot) {
    const saves = slotsRoot(current.projectRoot);
    const markers = retiredCloneMarkers(current.projectRoot, closedSession.cloneAtEntry, result.flush.data);
    for (const { runId, sha256 } of markers) {
      if (!/^bookrun_[0-9a-f]{24}$/.test(runId)) continue;
      const file = path.join(saves, runId + '.tombstone');
      const related = name => path.relative(saves, name).toLowerCase().split(path.sep)
        .some(part => part === runId || part.startsWith(runId + '.'));
      if (Object.keys(baseline.files).some(related)
          || Object.keys(current.files).some(name => name !== file && related(name))) continue;
      if (current.files[file]?.sha256 === sha256) allowed.set(file, current.files[file]);
    }
  }

  for (const [filePath, prev] of Object.entries(baseline.files)) {
    const now = current.files[filePath];
    if (!now) {
      violations.push({ type: 'deleted', path: filePath, prev });
      continue;
    }
    if (now.sha256 !== prev.sha256 || now.size !== prev.size) {
      violations.push({ type: 'modified', path: filePath, prev, now });
    }
  }

  for (const [filePath, now] of Object.entries(current.files)) {
    if (!baseline.files[filePath] && !allowed.has(filePath)) {
      violations.push({ type: 'created', path: filePath, now });
    }
  }

  if (violations.length === 0 && allowed.size) {
    // A newly accepted marker becomes an ordinary protected file on later checks.
    for (const [name, entry] of allowed) baseline.files[name] = entry;
    baseline.fileCount = Object.keys(baseline.files).length;
  }
  return {
    ok: violations.length === 0,
    checkedFiles: baseline.fileCount,
    violations
  };
}

module.exports = {
  AGENT_SLOT_REGEX,
  isValidAgentSlot,
  assertAgentSlot,
  assertSafeSlotReadName,
  findFlashSharedObjectDirs,
  snapshotPlayerSaves,
  verifyPlayerSavesUnchanged
};
