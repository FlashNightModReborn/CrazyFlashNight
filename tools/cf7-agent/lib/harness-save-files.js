'use strict';

// Node never issues an archive binding. A new business-only seed goes through
// LegacySaveImporter. Only the Host may assign saveId, revision and digest.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const AGENT_SLOT_REGEX = /^cf7_agent_[A-Za-z0-9_-]{1,64}$/;

function isValidAgentSlot(slot) {
  return typeof slot === 'string' && AGENT_SLOT_REGEX.test(slot);
}

function assertAgentSlot(slot, context = 'slot') {
  if (!isValidAgentSlot(slot)) {
    throw new Error(`Invalid agent ${context}: "${slot}". Must match ${AGENT_SLOT_REGEX.toString()}`);
  }
}

function assertSafeSlotReadName(slot) {
  if (typeof slot !== 'string' || !slot.trim() || !/^[\w-]{1,128}$/.test(slot)
    || /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9]|slot_catalog)$/i.test(slot)) {
    throw new Error(`Unsafe slot name: "${slot}"`);
  }
}

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
const check = (ok, message) => { if (!ok) throw new Error(message); };
const bytesLimit = 16 * 1024 * 1024;
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

function stat(file, directory = false) {
  const s = fs.lstatSync(file, { throwIfNoEntry: false });
  if (s) {
    check((directory ? s.isDirectory() : s.isFile() && s.nlink === 1)
      && samePath(fs.realpathSync.native(file), path.resolve(file)), 'Unexpected linked or non-regular save path: ' + file);
  }
  return s;
}

function folder(root, parts, create = false) {
  let dir = path.resolve(root);
  check(stat(dir, true), 'Missing project root');
  for (const part of parts) {
    dir = path.join(dir, part);
    if (!stat(dir, true) && create) {
      try { fs.mkdirSync(dir); } catch (err) { if (err.code !== 'EEXIST') throw err; }
      check(stat(dir, true), 'Missing save directory');
    }
  }
  return dir;
}

function readFile(file) {
  const s = stat(file);
  check(s && s.size > 0 && s.size <= bytesLimit, 'Missing, empty or oversized save file: ' + file);
  return fs.readFileSync(file);
}

// Check the compact envelope against the original UTF-8 payload. Re-serializing
// the business object here would change key order or number spelling.
function readSnapshot(file, slot) {
  const bytes = readFile(file);
  return { data: parseSnapshot(bytes, slot), bytes };
}

function parseSnapshot(bytes, slot) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= bytesLimit, 'Missing or oversized save bytes');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const data = JSON.parse(text);
  check(data && typeof data === 'object' && !Array.isArray(data), 'Invalid save object');
  if (Object.hasOwn(data, '_store')) {
    const h = data._store;
    const prefix = /^\{"_store":(\{.*?),"digest":"([A-F0-9]{64})"\},/.exec(text);
    check(bytes[0] === 0x7b && h && h.v === 1 && h.slot === slot
      && typeof h.saveId === 'string' && /^[0-9a-f]{32}$/.test(h.saveId)
      && h.saveId !== '0'.repeat(32) && Number.isSafeInteger(h.rev) && h.rev > 0
      && h.baseRev === h.rev - 1 && prefix && prefix[2] === h.digest
      && hash(prefix[1] + '}{' + text.slice(prefix[0].length)) === h.digest, 'Invalid JSON save binding: ' + slot);
  }
  return data;
}

// Only Host-confirmed receipts can be matched against an independently
// digest-checked snapshot. A log marker alone never proves persistence.
const BINDING = ['slot', 'saveId', 'baseRev', 'commitId', 'kind', 'operationId', 'attempt', 'rev', 'digest'];

function commitFields(value) {
  return Object.fromEntries(BINDING.map(key => [key, value[key]]));
}

function isCommit(value, slot) {
  return !!value && value.slot === slot && typeof value.saveId === 'string'
    && /^[0-9a-f]{32}$/.test(value.saveId) && value.saveId !== '0'.repeat(32)
    && Number.isSafeInteger(value.rev) && value.rev > 0 && value.baseRev === value.rev - 1
    && Number.isSafeInteger(value.attempt) && value.attempt > 0
    && ['commitId', 'operationId', 'kind'].every(key => typeof value[key] === 'string' && value[key].trim())
    && typeof value.digest === 'string' && /^[A-F0-9]{64}$/.test(value.digest);
}

// Cold entry belongs to the checkpoint confirmed before restart. A background
// save after entering the world may already have advanced the on-disk head.
function matchesAdmission(save, receipt) {
  return !!receipt && save?.source === 'json' && save.slot === receipt.slot
    && save.decision === 'snapshot' && save.kind === 'Snapshot' && !!save.admitted
    && ['saveId', 'rev', 'commitId', 'digest'].every(key =>
      receipt[key] != null && save.admitted[key] === receipt[key]);
}

function sameCommit(left, right) {
  return !!left && !!right && BINDING.every(key => left[key] === right[key]);
}

// Non-regression for two observations of the same run. For a direct history
// link, isPreviousCommit must independently prove the base digest.
function advancesCommit(before, after) {
  return isCommit(before, before?.slot) && isCommit(after, before.slot) && before.saveId === after.saveId
    && (after.rev > before.rev || sameCommit(before, after));
}

function isImportedSeed(binding, slot) {
  return isCommit(binding, slot) && binding.kind === 'import' && binding.rev === 1
    && binding.attempt === 1 && binding.commitId === 'import.' + binding.saveId
    && binding.operationId === 'legacy.' + binding.saveId;
}

function parseArchiveReceipt(record, slot) {
  if (!record || typeof record.line !== 'string') return null;
  const body = record.line.replace(/^\d{2}:\d{2}:\d{2}\.\d{3}\s+/, '');
  const marker = '[ArchiveTask] Current JSON ';
  if (!body.startsWith(marker)) return null;
  let proof;
  try { proof = JSON.parse(body.slice(marker.length)); } catch (_error) { return null; }
  if (!isCommit(proof, slot) || proof.status !== 'confirmed' || proof.error !== '') return null;
  return { lineNumber: record.lineNumber, ...commitFields(proof) };
}

// Host heads never share a path with inputs from a previous launcher. All
// consumers (including tools outside this package) use this same checked root.
const slotParts = ['saves', 'slots-v1'];
function slotsRoot(projectRoot) {
  return folder(projectRoot, slotParts);
}

function slotPaths(projectRoot, slot, create = false) {
  assertSafeSlotReadName(slot);
  const current = folder(projectRoot, slotParts, create);
  const legacy = path.dirname(current);
  const peer = folder(projectRoot, ['tmp', 'swf2es-dev', 'profile', 'saves']);
  const owner = isValidAgentSlot(slot)
    ? path.join(folder(projectRoot, ['tmp', 'agent-harness', 'clones'], create), slot + '.jsonl') : null;
  const history = folder(projectRoot, [...slotParts, '.history', slot]);
  const originals = folder(projectRoot, [...slotParts, '.legacy-originals', slot]);
  const handoff = folder(projectRoot, ['saves', '.runtime-handoff', slot]);
  const json = dir => path.join(dir, slot + '.json');
  return { slot, current, legacy, peer, owner, history, originals, handoff,
    source: json(legacy), primary: json(current), peerFile: json(peer) };
}

// LegacySaveImporter records exact source bytes, never a JSON re-serialization.
function cloneSeedIndex(seed) {
  check(typeof seed === 'string' && /^[A-F0-9]{64}$/.test(seed), 'Invalid clone seed digest');
  return JSON.stringify({ fpJson: seed, esJson: '-', fpSol: '-', esSol: '-', handoff: '-' });
}

function cloneSeedStamp(seed) {
  return hash(cloneSeedIndex(seed));
}

function verifySources(paths, head) {
  // The Host owns SOL selection. A present JSON input or handoff must still
  // agree with the exact manifest bound to this generation.
  const inputs = { fpJson: paths.source, esJson: paths.peerFile, handoff: path.join(paths.handoff, 'state.json') };
  const child = /^bookrun_[0-9a-f]{24}$/.test(paths.slot);
  const mapKey = /^(?:fp|es)\.(?:TUTORIAL|A(?:0[1-9]|1\d|20))$/;
  if (child) {
    for (const [side, root] of [['fp', paths.legacy], ['es', paths.peer]]) {
      const folder = path.join(root, 'book-checkpoints', paths.slot);
      if (!stat(path.join(root, 'book-checkpoints'), true) || !stat(folder, true)) continue;
      for (const name of fs.readdirSync(folder).filter(name => /\.ckpt$/i.test(name))) {
        const key = side + '.' + name.slice(0, -5);
        check(mapKey.test(key) && name.endsWith('.ckpt'), 'Unexpected legacy checkpoint');
        inputs[key] = path.join(folder, name);
      }
    }
  }
  const stamp = head.legacyStamp;
  let index;
  if (stamp !== undefined) {
    check(typeof stamp === 'string' && /^[A-F0-9]{64}$/.test(stamp), 'Invalid source stamp');
    const bytes = readFile(path.join(paths.originals, stamp + '.json'));
    check(bytes.length <= (child ? 8192 : 512) && hash(bytes) === stamp, 'Changed source manifest');
    index = JSON.parse(bytes.toString('utf8'));
    const keys = Object.keys(index);
    check(keys.slice(0, 5).join(',') === 'fpJson,esJson,fpSol,esSol,handoff'
      && keys.slice(5).every(key => child && mapKey.test(key) && index[key] !== '-'), 'Unexpected source manifest');
    for (const digest of new Set(Object.values(index))) {
      if (digest === '-') continue;
      check(typeof digest === 'string' && /^[A-F0-9]{64}$/.test(digest)
        && hash(readFile(path.join(paths.originals, digest + '.bak'))) === digest, 'Changed source backup');
    }
  }
  for (const [key, file] of Object.entries(inputs)) {
    if (stat(file)) check(index?.[key] === hash(readFile(file)), 'Changed legacy source: ' + key);
  }
}

function entered({ history, originals, handoff }) {
  return !!(stat(history, true) || stat(originals, true) || stat(handoff, true));
}

function readSlot(projectRoot, slot) {
  const paths = slotPaths(projectRoot, slot);
  const { current, legacy, peer, source, primary, owner } = paths;
  for (const dir of [current, legacy, peer]) {
    check(!stat(path.join(dir, slot + '.tombstone')) && !stat(path.join(dir, slot + '.json.deleted')),
      'Deleted save slot: ' + slot);
  }
  const bound = !!stat(primary);
  const file = bound ? primary : source;
  const { data, bytes } = readSnapshot(file, slot);
  const record = owner && stat(owner) ? ownership(owner, slot) : null;
  if (bound) {
    const h = data._store;
    check(isCommit(h, slot) && h.kind !== 'delete', 'Missing or deleted save binding: ' + slot);
    if (stat(paths.history, true)) {
      for (const name of fs.readdirSync(paths.history)) {
        if (!name.endsWith('.json')) continue;
        const prior = /^([0-9a-f]{32})\.([1-9][0-9]*)\.json$/.exec(name);
        check(prior && (prior[1] === h.saveId ? Number(prior[2]) < h.rev : h.previous),
          'History is ahead of the current save or belongs to another generation');
      }
    }
    if (record) {
      check(!h.previous && (h.rev > 1 || isImportedSeed(h, slot))
        && h.legacyStamp === cloneSeedStamp(record.seed) && stat(source),
        'Detached clone or changed seed identity');
      check(!record.receipt || record.receipt.saveId === h.saveId, 'Clone identity changed');
    }
    verifySources(paths, h);
  } else {
    // Never interpret a surviving input as the result of a previous save.
    check(!data._store && !entered(paths) && !record?.receipt && !stat(paths.peerFile),
      'Missing bound primary or ambiguous legacy slot: ' + slot);
    if (record) check(hash(bytes) === record.seed, 'Clone has changed; retaining all files');
  }
  return { data, bytes, file, stat: stat(file) };
}

// A caller may name an input path from an older plan. Resolve it through
// the slot, never through a backup or a second copy of a migrated role.
function readSeedSource(file) {
  const requested = path.resolve(file);
  const { root, dir, name, ext } = path.parse(requested);
  const parts = path.relative(root, dir).split(path.sep);
  const archive = parts.map(part => part.toLowerCase()).lastIndexOf('saves');
  if (archive < 0) return { file: requested, bytes: readFile(requested), projectRoot: null };
  check(parts.slice(Math.max(0, archive - 3), archive).join('/').toLowerCase() !== 'tmp/swf2es-dev/profile',
    'Select the character through the project archive, not a legacy player profile');
  const projectRoot = path.join(root, ...parts.slice(0, archive));
  const current = slotsRoot(projectRoot);
  const explicitHead = samePath(dir, current);
  check(ext.toLowerCase() === '.json' && (explicitHead || samePath(dir, path.dirname(current)))
    && !parts.some(part => /^\.(?:history|legacy-originals|runtime-handoff)$/i.test(part)),
    'Archive seeds must name the character file, not a sidecar');
  const snapshot = readSlot(projectRoot, name);
  check(!explicitHead || samePath(requested, snapshot.file), 'Missing requested archive head');
  return { file: snapshot.file, bytes: snapshot.bytes, projectRoot };
}

function readSeedFile(file) {
  return readSeedSource(file).bytes;
}

function inspectDestination(projectRoot, slot, create) {
  assertAgentSlot(slot);
  const paths = slotPaths(projectRoot, slot, create);
  const { current, legacy, peer, peerFile } = paths;
  check(!stat(peerFile) && !stat(path.join(peer, slot + '.tombstone')),
    'Conflicting legacy slot; retain both sources');
  const prefix = slot.toLowerCase() + '.';
  for (const dir of [current, legacy]) {
    if (!stat(dir, true)) continue;
    for (const name of fs.readdirSync(dir)) {
      check(!name.toLowerCase().startsWith(prefix) || name === slot + '.json', 'Slot has additional files: ' + slot);
    }
  }
  for (const parts of [['saves', '.history'], ['saves', '.legacy-originals'],
    ['saves', 'book-checkpoints'], [...slotParts, 'book-checkpoints']]) {
    check(!stat(folder(projectRoot, [...parts, slot]), true), 'Unexpected slot artifacts: ' + slot);
  }
  return paths;
}

function vacant(paths) {
  return !stat(paths.primary) && !stat(paths.source) && !stat(paths.owner) && !entered(paths);
}

// Read-only assertion for fixture preparation and post-cleanup checks.
function assertVacantClone(projectRoot, slot) {
  check(vacant(inspectDestination(projectRoot, slot, false)), 'Destination slot already exists: ' + slot);
}

function withOfflineSlot(projectRoot, slot, action) {
  assertAgentSlot(slot);
  const lock = path.join(folder(projectRoot, slotParts, true), '.writer.lock');
  stat(lock);
  // On Windows JsonSaveStore holds this file with FileShare.None for its lifetime.
  // Never unlink its lock file or modify its contents.
  const fd = fs.openSync(lock, 'a+');
  try {
    return action(inspectDestination(projectRoot, slot, true));
  } finally {
    fs.closeSync(fd);
  }
}

function publishClone(projectRoot, slot, data) {
  check(!Object.hasOwn(data, '_store'), 'Only unbound business data can be imported');
  const bytes = Buffer.from(JSON.stringify(data));
  check(bytes.length <= bytesLimit, 'Oversized clone');
  return withOfflineSlot(projectRoot, slot, paths => {
    check(vacant(paths), 'Destination slot already exists: ' + slot);
    const { source, owner } = paths;
    const record = JSON.stringify({ v: 1, slot, seed: hash(bytes) }) + '\n';
    // Reserve the name first, then publish complete bytes atomically without
    // replacing any file that appeared after the initial inventory.
    fs.writeFileSync(owner, record, { flag: 'wx' });
    try {
      const stage = owner + '.' + crypto.randomUUID() + '.tmp';
      fs.writeFileSync(stage, bytes, { flag: 'wx' });
      try { fs.linkSync(stage, source); } finally { fs.unlinkSync(stage); }
    } catch (e) {
      if (!stat(source) && readFile(owner).toString() === record) fs.unlinkSync(owner);
      throw e;
    }
    return { file: source, stat: stat(source) };
  });
}

function ownership(file, slot) {
  const rows = readFile(file).toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  const first = rows[0];
  check(first?.v === 1 && first.slot === slot && /^[A-F0-9]{64}$/.test(first.seed)
    && Object.keys(first).length === 3, 'Invalid clone ownership');
  for (const row of rows.slice(1)) {
    check(row?.saveId === rows[1].saveId && /^[0-9a-f]{32}$/.test(row.saveId)
      && /^[A-F0-9]{64}$/.test(row.digest) && Object.keys(row).length === 2, 'Invalid clone receipt');
  }
  return { seed: first.seed, receipt: rows.length > 1 ? rows.at(-1) : null };
}

// Read-only pre-launch verification. Never acquire a writer or create a directory.
function verifyCloneOrigin(projectRoot, slot, expectedSeed, expectedExitDigest) {
  assertAgentSlot(slot);
  const snapshot = readSlot(projectRoot, slot);
  const owner = path.join(folder(projectRoot, ['tmp', 'agent-harness', 'clones']), slot + '.jsonl');
  const { seed, receipt } = ownership(owner, slot);
  if (expectedSeed != null) check(seed === expectedSeed, 'Unexpected source for this clone');
  if (expectedExitDigest != null) check(receipt?.digest === expectedExitDigest
    && snapshot.data._store?.digest === expectedExitDigest, 'Current save differs from clone receipt');
  return { ...snapshot, seed };
}

function verifyCloneSeed(projectRoot, slot) {
  const snapshot = verifyCloneOrigin(projectRoot, slot);
  check(!snapshot.data._store, 'Expected the original unbound clone seed');
  return snapshot;
}

// A real non-cloned agent slot may also be exercised. Never adopt it for deletion.
function confirmClosedSlot(projectRoot, slot, proof, admitted) {
  assertAgentSlot(slot);
  const { data } = readSlot(projectRoot, slot);
  const h = data._store;
  check(h && h.kind === 'manual' && proof?.status === 'confirmed' && proof.covered === true
    && proof.slot === slot && proof.saveId === h.saveId && proof.rev === h.rev && proof.receiptRev === h.rev
    && proof.digest === h.digest && proof.commitId === h.commitId && h.commitId === h.operationId,
    'Closed slot differs from the checkpoint receipt');
  const owner = path.join(folder(projectRoot, ['tmp', 'agent-harness', 'clones']), slot + '.jsonl');
  // A successful checkpoint alone never grants permission to discard a
  // clone whose source and generation were not observed at session entry.
  if (!stat(owner) || !admitted) return;
  const { seed } = ownership(owner, slot);
  check(admitted.seed === seed && advancesCommit(admitted, h), 'Clone changed since admission');
  fs.appendFileSync(owner, JSON.stringify({ saveId: h.saveId, digest: h.digest }) + '\n');
}

// JsonSaveStore.RetirementProof is the only terminal child artifact. This is
// read-only evidence. It never authorizes the deletion of a run or a marker.
const outcomes = ['victory', 'failure', 'defeat', 'retreat', 'abandoned'];
const runName = /^bookrun_[0-9a-f]{24}$/;

function readRetirementProof(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 1024, 'Invalid retirement size');
  const proof = JSON.parse(bytes.toString('utf8'));
  const { checksum, ...body } = proof;
  const fields = ['retiredBookRun', 'runId', 'saveId', 'rev', 'digest', 'originSlot', 'parent', 'bookId', 'outcome'];
  if (proof.bookId === 'cf6-sting') {
    fields.push('routeId');
    check(['historical', 'type61'].includes(body.routeId), 'Invalid retirement route');
  }
  fields.push('checksum');
  const keys = Object.keys(proof);
  check(keys.length === fields.length && fields.every((key, i) => keys[i] === key)
    && bytes.equals(Buffer.from(JSON.stringify(proof))),
    'Non-canonical retirement marker');
  check(hash(JSON.stringify(body)) === checksum, 'Retirement checksum mismatch');
  assertSafeSlotReadName(proof.originSlot);
  check(body.retiredBookRun === 1 && typeof body.runId === 'string' && runName.test(body.runId)
    && typeof body.saveId === 'string' && /^[0-9a-f]{32}$/.test(body.saveId) && body.saveId !== '0'.repeat(32)
    && Number.isSafeInteger(body.rev) && body.rev > 0
    && typeof body.digest === 'string' && /^[A-F0-9]{64}$/.test(body.digest)
    && typeof body.parent === 'string' && /^[a-f0-9]{32}\.[1-9][0-9]{0,15}\.[A-F0-9]{64}$/.test(body.parent)
    && Number.isSafeInteger(Number(body.parent.split('.')[1])) && !body.parent.startsWith(body.saveId + '.')
    && !body.parent.startsWith('0'.repeat(32) + '.') && !/^bookrun_/i.test(body.originSlot)
    && ['cf6-sting', 'repair-campus', 'lee-trial', 'cowboy-test', 'wasteland-recruit'].includes(body.bookId)
    && outcomes.includes(body.outcome), 'Invalid retirement identity');
  return proof;
}

function settledRecord(state) {
  if (state?.lastRun == null || state.lastRun === '') return null;
  const rows = [state.lastTrialRecord, ...(state.history || [])];
  for (const route of Object.values(state.routes || {})) {
    rows.push(...(route?.history || []), ...(route?.reloaded?.history || []));
  }
  const matching = rows.filter(row => row?.runId === state.lastRun);
  check(typeof state.lastRun === 'string' && runName.test(state.lastRun)
    && matching.length === 1 && outcomes.includes(matching[0].outcome),
    'Unresolved book settlement; preserve the source role');
  return matching[0];
}

// The caller supplies a canonical marker from readRetirementProof and an
// authenticated JSON snapshot from parseSnapshot. No filesystem reads here.
function retirementMatches(proof, parentData) {
  const head = parentData?._store;
  if (!proof || !isCommit(head, proof.originSlot)
      || proof.parent !== head.saveId + '.' + head.rev + '.' + head.digest) return false;
  const name = proof.bookId === 'wasteland-recruit' ? 'wastelandRecruit' : 'bookshelf';
  const state = parentData.ext?.[name];
  if (!state || state.active != null) return false;
  try {
    const record = settledRecord(state);
    return !!record && record.runId === proof.runId && record.bookId === proof.bookId
      && record.outcome === proof.outcome && (proof.bookId !== 'cf6-sting' || proof.routeId === record.routeId);
  } catch (_) { return false; }
}

function isPreviousCommit(current, previous) {
  return isCommit(current, current?.slot) && isCommit(previous, current.slot)
    && previous.saveId === current.saveId && previous.rev === current.baseRev
    && previous.digest === current.baseDigest
    && (current.v !== 1 || previous.v !== 1
      || previous.legacyStamp === current.legacyStamp && previous.previous === current.previous);
}

// Only return candidate settlements once every predecessor back to the
// admitted role is accounted for. Missing/pruned history grants no exemption.
function verifiedCommitsSince(current, admitted, readPrevious) {
  const chain = [];
  check(advancesCommit(admitted, current._store), 'Unexpected parent identity or revision');
  while (current._store.rev > admitted.rev) {
    const head = current._store;
    chain.push(current);
    if (head.baseRev === admitted.rev) {
      check(isPreviousCommit(head, admitted), 'Parent does not descend from the admitted role');
      break;
    }
    current = readPrevious(head.saveId + '.' + head.baseRev + '.json');
    check(isPreviousCommit(head, current._store), 'Unlinked parent history');
  }
  return chain;
}

// Only track the exact owned clone that was actually admitted by this session.
// A missing import ledger, a fresh slot or a legacy role grants no exemption.
function admittedClone(projectRoot, slot) {
  try {
    const { seed, data } = verifyCloneOrigin(projectRoot, slot);
    if (isCommit(data._store, slot)) return { seed, ...commitFields(data._store) };
  } catch (_) { /* Keep the ordinary player-file baseline. */ }
  return null;
}

function retiredCloneMarkers(projectRoot, admitted, exitProof) {
  const verified = [];
  if (!isCommit(admitted, exitProof?.slot) || admitted.saveId !== exitProof.saveId
      || !/^[A-F0-9]{64}$/.test(admitted.seed)) return verified;
  try {
    const { slot, saveId, seed } = admitted;
    const { data } = verifyCloneOrigin(projectRoot, slot, seed, exitProof.digest);
    const head = data._store;
    check(head.kind === 'manual' && head.saveId === saveId && head.rev === exitProof.rev
      && head.digest === exitProof.digest && head.commitId === exitProof.commitId
      && exitProof.receiptRev === head.rev && exitProof.status === 'confirmed' && exitProof.covered === true,
      'Retirement not covered by this exit');
    const saves = slotsRoot(projectRoot);
    const history = folder(saves, ['.history', slot]);
    for (const current of verifiedCommitsSince(data, admitted, file => readSnapshot(path.join(history, file), slot).data)) {
      const head = current._store;
      for (const name of ['bookshelf', 'wastelandRecruit']) {
        const state = current.ext?.[name];
        if (!state || state.active != null) continue;
        const record = settledRecord(state);
        if (!record) continue;
        const marker = path.join(saves, record.runId + '.tombstone');
        if (!stat(marker)) continue;
        const bytes = readFile(marker);
        const proof = readRetirementProof(bytes);
        if (proof.parent !== saveId + '.' + head.rev + '.' + head.digest) continue;
        check(retirementMatches(proof, current) && proof.runId === record.runId
          && (name === 'wastelandRecruit') === (proof.bookId === 'wasteland-recruit'),
          'Retirement does not match the exact settlement');
        check(!stat(path.join(saves, proof.runId + '.json'))
          && !stat(folder(saves, ['.history', proof.runId]), true)
          && !stat(folder(saves, ['book-checkpoints', proof.runId]), true),
          'Active or incompletely retired book run');
        verified.push({ runId: proof.runId, sha256: hash(bytes).toLowerCase() });
      }
    }
  } catch (_) { return []; }
  return verified;
}

function ownedFiles({ history, originals, handoff, slot }, seed, head) {
  const files = [];
  function exact(dir, expected) {
    check(stat(dir, true) && fs.readdirSync(dir).length === expected.length, 'Unexpected clone sidecars: ' + dir);
    for (const [name, verify] of expected) {
      const file = path.join(dir, name);
      check(verify(file), 'Unrecognized clone artifact: ' + name);
      files.push(file);
    }
  }
  const images = cloneSeedIndex(seed);
  exact(originals, [
    [seed + '.bak', file => hash(readFile(file)) === seed],
    [hash(images) + '.json', file => readFile(file).toString() === images]
  ]);
  exact(handoff, [['writer.lock', file => stat(file)?.size === 0 && fs.readFileSync(file).length === 0]]);
  check(stat(history, true), 'Missing clone history');
  const count = fs.readdirSync(history).length;
  check(count === Math.min(5, head.rev - 1), 'Incomplete clone history');
  let next = head;
  for (let i = 1; i <= count; i++) {
    const rev = head.rev - i;
    const file = path.join(history, head.saveId + '.' + rev + '.json');
    const prior = readSnapshot(file, slot).data._store;
    check(isPreviousCommit(next, prior),
      'History does not belong to the confirmed clone');
    files.push(file);
    next = prior;
  }
  return files;
}

// Read-only inventory for directory-level guards. The caller still needs
// separate exit/cleanup authority. No missing files or wildcard exemptions.
function verifiedCloneFiles(projectRoot, slot) {
  const paths = inspectDestination(projectRoot, slot, false);
  const { data, seed } = verifyCloneOrigin(projectRoot, slot);
  const files = [paths.owner, paths.source];
  if (data._store) files.push(paths.primary, ...ownedFiles(paths, seed, data._store));
  return files;
}

function removeClone(projectRoot, slot, checkRole, expectedPristineSeed) {
  assertAgentSlot(slot);
  return withOfflineSlot(projectRoot, slot, paths => {
    if (vacant(paths)) return [];
    const { primary, source, owner, history, originals, handoff } = paths;
    check(stat(owner), 'Refusing to delete an unowned agent slot: ' + slot);
    const { seed, receipt } = ownership(owner, slot);
    const { data } = readSlot(projectRoot, slot);
    checkRole(data);
    if (expectedPristineSeed != null) {
      check(!data._store && seed === expectedPristineSeed, 'Only the original unbound clone may be discarded');
    }
    const files = [];
    if (data._store) {
      check(receipt?.digest === data._store.digest && receipt.saveId === data._store.saveId,
        'No matching clean exit for this clone');
      files.push(...ownedFiles(paths, seed, data._store));
    }
    // The entire inventory is validated before removing the first byte. No
    // wildcard or recursive cleanup, including for historical SOLs and tombstones.
    // Drop the import input first. A failed primary removal leaves a bound
    // head and its entire provenance, never a surviving seed without a head.
    fs.unlinkSync(source);
    if (data._store) {
      fs.unlinkSync(primary);
      for (const file of files) fs.unlinkSync(file);
      for (const dir of [history, originals, handoff]) fs.rmdirSync(dir);
    }
    fs.unlinkSync(owner);
    return data._store ? [primary, source, ...files] : [source];
  });
}

module.exports = {
  AGENT_SLOT_REGEX, isValidAgentSlot, assertAgentSlot, assertSafeSlotReadName,
  slotsRoot, readSeedSource, readSeedFile, assertVacantClone, verifiedCloneFiles, cloneSeedIndex, cloneSeedStamp,
  parseSnapshot, readSlot, publishClone, verifyCloneOrigin, verifyCloneSeed, confirmClosedSlot, removeClone,
  parseArchiveReceipt, isImportedSeed, isCommit, sameCommit, matchesAdmission, advancesCommit, commitFields,
  readRetirementProof, settledRecord, retirementMatches, isPreviousCommit, verifiedCommitsSince, admittedClone, retiredCloneMarkers
};
