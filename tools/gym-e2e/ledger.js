'use strict';

const Saves = require('../cf7-agent/lib/harness-save-files');
const SharedEvidence = require('../workbench-live-e2e/lib/evidence-artifact');
const { soleSlotJson } = require('../workbench-live-e2e/lib/clone-save-guard');
const { TARGET_SLOT } = require('./preflight');

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const BONUS_FIELDS = Object.freeze(['hp', 'mp', 'unarmed', 'defense', 'innerPower']);

function count(value, label) {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0 || number > MAX_SAFE) {
        throw new Error('gym save ledger field invalid: ' + label);
    }
    return number;
}

function project(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data['0'])
            || data['0'].length <= 9 || !Array.isArray(data['7'])
            || data['7'].length < BONUS_FIELDS.length) {
        throw new Error('gym save ledger shape invalid');
    }
    const actor = data['0'];
    const bonus = data['7'];
    const bonuses = {};
    BONUS_FIELDS.forEach((field, index) => { bonuses[field] = count(bonus[index], field); });
    return Object.freeze({
        money:count(actor[2], 'money'),
        level:count(actor[3], 'level'),
        experience:count(actor[4], 'experience'),
        skillPoints:count(actor[6], 'skillPoints'),
        kpoint:count(actor[9], 'kpoint'),
        bonuses:Object.freeze(bonuses)
    });
}

function capture(root, slot) {
    if (slot !== TARGET_SLOT) throw new Error('Gym may only inspect its own dedicated slot');
    const { data, file, bytes } = Saves.readSlot(root, slot);
    if (!Saves.isCommit(data._store, slot)) throw new Error('Gym JSON has no current Host binding');
    return { path:file, bytes:bytes.length, sha256:SharedEvidence.sha256Bytes(bytes),
        binding:Saves.commitFields(data._store), values:project(data) };
}

function requireExactHead(ledger, artifacts) {
    const file = soleSlotJson(artifacts.set || artifacts, TARGET_SLOT, 'current');
    if (!file || file.bytes !== ledger.bytes || file.sha256 !== ledger.sha256) {
        throw new Error('Gym dedicated JSON differs from its stable artifact set or a SOL appeared');
    }
}

function proveTraining(before, after, artifacts, settled, records) {
    requireExactHead(after, artifacts);
    const current = after.binding;
    const result = settled.result;
    if (!Saves.isCommit(before.binding, TARGET_SLOT) || !Saves.isCommit(current, TARGET_SLOT)
            || current.saveId !== before.binding.saveId || current.rev <= before.binding.rev
            || current.kind !== 'asset' || !/^gym\.session\.[A-Za-z0-9._~-]{1,116}$/.test(current.operationId)
            || current.operationId === before.binding.operationId
            || result?.saved !== true || result.phase !== 'applied'
            || result.sessionToken !== 'sha256:' + SharedEvidence.sha256Text(current.operationId)) {
        throw new Error('Gym settlement does not match a fresh checkpoint of this training');
    }
    const proofs = records.map(record => Saves.parseArchiveReceipt(record, TARGET_SLOT))
        .filter(receipt => receipt?.operationId === current.operationId);
    if (!proofs.length || proofs.some(receipt => !Saves.sameCommit(receipt, current))) {
        throw new Error('Gym checkpoint has no unambiguous Host confirmation');
    }
    // Keep the operation redacted like the passive Gym transcript.
    return { ...current, operationId:result.sessionToken, hostLine:proofs[0].lineNumber,
        bytes:after.bytes, sha256:after.sha256 };
}

function requireSameHead(before, after) {
    if (!Saves.sameCommit(before.binding, after.binding)
            || before.sha256 !== after.sha256 || before.bytes !== after.bytes) {
        throw new Error('Gym checkpoint changed across restart');
    }
}

function sameValues(left, right) {
    return SharedEvidence.canonicalJson(left && left.values)
        === SharedEvidence.canonicalJson(right && right.values);
}

module.exports = { BONUS_FIELDS, capture, project, sameValues, proveTraining,
    requireExactHead, requireSameHead };
