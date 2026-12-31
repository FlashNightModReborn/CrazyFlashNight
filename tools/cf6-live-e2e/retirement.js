'use strict';
// Read-only checks for JsonSaveStore.RetireBookRun. Never retry settlement or delete an artifact.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Saves=require('../cf7-agent/lib/harness-save-files');
const Evidence=require('../workbench-live-e2e/lib/evidence-artifact');
const {resolveRoute}=require('./route-config');

function advance(before,after) {
    assert(Saves.advancesCommit(before,after),
        'CF6 slot changed identity, regressed, or changed bytes at the same revision');
}
const readMarker = Saves.readRetirementProof;
function verify(proof,origin,run,settled,routeId,outcome,records=[]) {
    const route=resolveRoute(routeId);
    const parent=settled?._store;
    advance(origin,parent);
    assert(parent.rev>origin.rev && Saves.retirementMatches(proof,settled),
        'wrong CF6 settlement revision');
    assert(Saves.isCommit(run,run?.slot) && /^bookrun_[a-f0-9]{24}$/.test(run.slot)
        && proof.retiredBookRun===1 && proof.runId===run.slot && proof.saveId===run.saveId
        && proof.saveId!==parent.saveId && proof.originSlot===origin.slot
        && proof.routeId===route.id && proof.bookId==='cf6-sting' && proof.outcome===outcome
        && ['victory','defeat','failure','retreat','abandoned'].includes(outcome), 'wrong CF6 retirement identity');
    const shelf=settled.ext?.bookshelf,results=shelf?.routes?.['cf6-sting.'+route.id];
    const matches=[...(results?.history||[]),...(results?.reloaded?.history||[])].filter(row=>row.runId===run.slot);
    assert(matches.length===1 && matches[0].sp===0, 'missing or ambiguous parent settlement');
    // If the child advanced since the last on-disk observation it must have an
    // independent matching Host response from this run, even if already removed.
    const child=proof.rev===run.rev?run:records.map(record=>Saves.parseArchiveReceipt(record,run.slot))
        .find(commit=>commit && commit.saveId===run.saveId && commit.rev===proof.rev && commit.digest===proof.digest);
    advance(run,child);
    assert.equal(proof.digest,child.digest,'wrong CF6 retired revision');
    return {proof,parent:Saves.commitFields(parent),child:Saves.commitFields(child)};
}

async function capture(root,session,origin,run,routeId,outcome) {
    assert(/^cf7_agent_[a-zA-Z0-9_-]+$/.test(origin.slot) && /^bookrun_[a-f0-9]{24}$/.test(run.slot));
    const saves=Saves.slotsRoot(root),marker=path.join(saves,run.slot+'.tombstone');
    if(!fs.existsSync(marker) || fs.existsSync(path.join(saves,run.slot+'.json'))
            || fs.existsSync(path.join(saves,'.history',run.slot))
            || fs.existsSync(path.join(saves,'book-checkpoints',run.slot)))return null;
    const file=Evidence.readExactRegularFile(marker,{phase:'cf6_retirement',maximumBytes:4096});
    const proof=readMarker(file.bytes);
    const head=Saves.readSlot(root,origin.slot).data;
    const [id,rev]=String(proof.parent).split('.');
    assert(id===origin.saveId && +rev>origin.rev && +rev<=head._store.rev,'invalid retired CF6 parent');
    const settled=Saves.verifiedCommitsSince(head,origin,name=>{
        const archive=path.join(saves,'.history',origin.slot,name);
        const prior=Evidence.readExactRegularFile(archive,{phase:'cf6_history',maximumBytes:16*1024*1024});
        return Saves.parseSnapshot(prior.bytes,origin.slot);
    }).find(data=>data._store.rev===+rev);
    const records=proof.rev===run.rev?[]:(await session.readTerminalLogSnapshot(2000)).records;
    return {markerSha256:file.sha256,...verify(proof,origin,run,settled,routeId,outcome,records)};
}
module.exports={advance,readMarker,verify,capture};
