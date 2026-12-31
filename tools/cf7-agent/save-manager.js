'use strict';

const fs = require('fs');
const path = require('path');
const {
  assertAgentSlot,
  assertSafeSlotReadName,
  isValidAgentSlot
} = require('./player-save-guard');
const { readSlot, slotsRoot, publishClone, removeClone, settledRecord } = require('./lib/harness-save-files');

function summarizeSaveObject(slot, obj, filePath, stat) {
  const arr0 = Array.isArray(obj['0']) ? obj['0'] : [];
  const inv = obj.inventory && typeof obj.inventory === 'object' ? obj.inventory : {};
  const countItems = (bucket) => (bucket && typeof bucket === 'object' ? Object.keys(bucket).length : 0);
  return {
    slot,
    isAgentSlot: isValidAgentSlot(slot),
    roleName: typeof arr0[0] === 'string' ? arr0[0] : '',
    gender: typeof arr0[1] === 'string' ? arr0[1] : '',
    gold: Number(arr0[2]) || 0,
    level: Number(arr0[3]) || 0,
    exp: Number(arr0[4]) || 0,
    kpoints: Number(arr0[9]) || 0,
    mainProgress: obj['3'] !== undefined ? Number(obj['3']) : null,
    lastSaved: obj.lastSaved || null,
    version: obj.version || null,
    saveId: obj._store?.saveId ?? null,
    rev: obj._store?.rev ?? null,
    inventoryCounts: {
      backpack: countItems(inv['背包']),
      equipped: countItems(inv['装备栏']),
      drugs: countItems(inv['药剂栏']),
      warehouse: countItems(inv['仓库']),
      warReserve: countItems(inv['战备箱'])
    },
    sizeBytes: stat ? stat.size : undefined,
    mtimeUtc: stat ? new Date(stat.mtimeMs).toISOString() : undefined,
    filePath
  };
}

function listSaves({ projectRoot, includeBookruns = false }) {
  const savesDir = slotsRoot(projectRoot);
  const slots = [];
  const names = new Map();
  for (const folder of [path.dirname(savesDir), savesDir]) {
    if (!fs.existsSync(folder)) continue;
    for (const name of fs.readdirSync(folder)) {
      if (!name.endsWith('.json') || name.startsWith('.') || name === 'slot_catalog.json') continue;
      const slot = name.slice(0, -5);
      if (!includeBookruns && slot.startsWith('bookrun_')) continue;
      names.set(process.platform === 'win32' ? slot.toLowerCase() : slot, { slot, full: path.join(folder, name) });
    }
  }
  for (const { slot, full } of names.values()) {
    try {
      const { data, file, stat } = readSlot(projectRoot, slot);
      const summary = summarizeSaveObject(slot, data, file, stat);
      try { checkRole(data); summary.cloneable = true; }
      catch (_) { summary.cloneable = false; }
      slots.push(summary);
    } catch (err) {
      slots.push({
        slot,
        isAgentSlot: isValidAgentSlot(slot),
        corrupt: true,
        error: err.message,
        filePath: full
      });
    }
  }
  slots.sort((a, b) => a.slot.localeCompare(b.slot));
  return { savesDir, slots };
}

// A completed book contributes durable rewards and history. lastRun alone
// asks the Host to recover/delete its child, which belongs to the source role.
function checkRole(data) {
  if (data.version !== '3.0' || !Array.isArray(data[0]) || data[0].length < 14
    || !data[0][0] || !data.inventory || !data.tasks || !data.pets || !data.shop) {
    throw new Error('A complete version 3.0 character snapshot is required');
  }
  if (data.ext?.bookRun != null) throw new Error('A temporary book run cannot be used as a character');
  const seen = new Set();
  for (const state of [data.ext?.bookshelf, data.ext?.wastelandRecruit]) {
    if (state == null) continue;
    if (typeof state !== 'object' || Array.isArray(state) || state.active != null) {
      throw new Error('An active or invalid book enrollment must be resolved on the source role');
    }
    const receipt = settledRecord(state);
    if (receipt && seen.has(receipt.runId)) throw new Error('Duplicate book settlement; preserve the source role');
    if (receipt) seen.add(receipt.runId);
  }
}

function prepareSeed(data) {
  checkRole(data);
  for (const state of [data.ext?.bookshelf, data.ext?.wastelandRecruit]) {
    if (state) delete state.lastRun;
  }
  if (data.ext) delete data.ext.settingsReceipt;
  delete data._store;
}

function applyPatches(data, patches) {
  const number = (value, min = 0) => {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < min) throw new Error('Invalid numeric fixture value');
    return n;
  };
  if (!patches) return;
  const role = data[0];
  if (patches.roleName !== undefined) {
    if (typeof patches.roleName !== 'string' || !patches.roleName.trim()) throw new Error('Missing role name');
    role[0] = patches.roleName;
  }
  if (patches.gold !== undefined) role[2] = number(patches.gold);
  if (patches.money !== undefined) role[2] = number(patches.money);
  if (patches.level !== undefined) {
    role[3] = number(patches.level, 1);
    role[8] = number(1000 * role[3]);
  }
  if (patches.skillPoints !== undefined) role[6] = number(patches.skillPoints);
  if (patches.kpoints !== undefined) role[9] = number(patches.kpoints);
  if (patches.mainProgress !== undefined) {
    data[3] = number(patches.mainProgress);
    data.tasks.task_chains_progress.主线 = data[3];
  }
  const limits = { 背包: 50, 仓库: 1200, 战备箱: 400, 药剂栏: 8 };
  for (const spec of patches.addItems || []) {
    const container = spec?.container || '背包';
    if (!Object.hasOwn(limits, container) || typeof spec?.name !== 'string' || !spec.name.trim()) {
      throw new Error('Invalid fixture item or container');
    }
    const bucket = data.inventory[container];
    let next = 0;
    while (next < limits[container] && bucket[next] != null) next++;
    if (next === limits[container]) throw new Error('No free fixture slot in ' + container);
    bucket[next] = { name: spec.name, value: spec.value ?? 1, lastUpdate: Date.now() };
  }
}

function cloneSave({ projectRoot, sourceProjectRoot, fromSlot, toSlot, patches }) {
  assertSafeSlotReadName(fromSlot);
  assertAgentSlot(toSlot, 'toSlot');
  if (/^bookrun_/i.test(fromSlot)) throw new Error('Cannot clone a temporary book run');
  const { data } = readSlot(sourceProjectRoot || projectRoot, fromSlot);
  prepareSeed(data);
  applyPatches(data, patches);
  const { file, stat } = publishClone(projectRoot, toSlot, data);
  return { ok: true, fromSlot, toSlot, summary: summarizeSaveObject(toSlot, data, file, stat) };
}

function inspectSave({ projectRoot, slot }) {
  const { data, file: filePath, stat } = readSlot(projectRoot, slot);
  const inv = data.inventory || {};
  const listBucket = (name) => {
    const b = inv[name];
    if (!b || typeof b !== 'object') return [];
    return Object.entries(b).map(([key, item]) => ({
      slotKey: key,
      name: item && item.name ? item.name : null,
      value: item && item.value !== undefined ? item.value : null
    }));
  };

  return {
    ok: true,
    summary: summarizeSaveObject(slot, data, filePath, stat),
    backpack: listBucket('背包'),
    equipped: listBucket('装备栏'),
    drugs: listBucket('药剂栏'),
    tasks: data.tasks || null,
    shop: data.shop || null,
    collection: data.collection || null,
    settings: data.others ? data.others['设置'] : null
  };
}

function deleteAgentSave({ projectRoot, slot, expectedPristineSeed }) {
  return { ok: true, slot, removed: removeClone(projectRoot, slot, checkRole, expectedPristineSeed) };
}

module.exports = {
  listSaves,
  cloneSave,
  prepareSeed,
  inspectSave,
  deleteAgentSave
};
