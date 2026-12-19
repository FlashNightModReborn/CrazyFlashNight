'use strict';
// Execute original ServerManager AS2 method bodies after type erasure. This is
// source-level evidence, not an AVM1/CS6/socket/Windows pointer timing result.
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const childProcess = require('node:child_process');
const {createSource} = require('../player-stat-refresh/source');
const source = createSource(path.resolve(__dirname, '../..'));
const file = 'scripts/类定义/org/flashNight/neur/Server/ServerManager.as';
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const mutation = process.argv.find(value => value.startsWith('--mutate='))?.slice(9);
const mutations = {
    freshness: ['age > 3', 'false', 'positive sample expires'],
    owner: ['sample.owner !== owner', 'false', 'exact owner and ordinary world stamp'],
    world: ['sample.world !== stamp', 'false', 'exact owner and ordinary world stamp'],
    sequence: ['sequence <= sample.sequence', 'false', 'duplicate/reordered packets'],
};

function fixture() {
    const owner = {}, output = {}, sent = [], faults = [];
    const world = {__stageReturnWorldIdentity: {}, tx: 100, ty: 50, scale: 2,
        globalToLocal(point) { point.x = (point.x - this.tx) / this.scale; point.y = (point.y - this.ty) / this.scale; }};
    const cell = {bound: true, passiveActive: true, gateOpen: true, connectionIncarnation: 1,
        snapshot: {keyboardEpoch: 4}, neutralWords: [], noEdges: []};
    const state = {session: 'a'.repeat(32), connection: 1, worldPointerCancelTicket: 0, inputFrameSeq: 1};
    const globals = {_root: {gameworld: world, 暂停: false}, _inputCell: cell, _inputWire: state,
        _worldAim: null, _worldAimRequest: 0, _worldAimScope: 0, _authoredWorldDrag: null,
        currentFrame: 10, length: value => String(value ?? '').length,
        sendSocketMessage(wire) { sent.push(wire); return true; },
        faultInput(reason) { faults.push(reason); }};
    const names = ['inputUInt', 'canAcceptAuthoredWorldPointer', 'sampleWorldAim',
        'revokeWorldAim', 'stageWorldAim', 'onInputWire', 'closeInputSnapshot', 'stageWorldPointerCancel'];
    let declarations = names.map(name => 'var ' + name + '=' + source.extract(file, 'function ' + name + '(') + ';').join('\n');
    const wireFile=file.replace('ServerManager.as','WorldAimWire.as');
    declarations+='\nvar WorldAimWire={accept:'+source.extract(wireFile,'function accept(')+
        ',readPoint:'+source.extract(wireFile,'function readPoint(')+'};';
    if (mutation) {
        const [before, after] = mutations[mutation] || [];
        assert.ok(before && declarations.includes(before), 'negative-control mutation anchor exists');
        declarations = declarations.replace(before, after);
    }
    const api = vm.runInNewContext('(function(){' + declarations + '\nreturn {' +
        names.map(name => name + ':' + name).join(',') + '};})()', globals);
    const sample = () => api.sampleWorldAim(owner, world, output);
    const request = () => sent.at(-1).split('|');
    const reply = (options = {}) => {
        const req = options.request || request();
        const fields = ['I1', 'WorldAim', req[2], req[3], req[4], req[5], req[6],
            options.sequence ?? 1, options.pointerEpoch ?? 3, options.geometry ?? 7,
            options.valid ?? 1, options.x ?? 512 * 256, options.y ?? 288 * 256].map(String);
        if (options.mutate) options.mutate(fields);
        api.onInputWire(fields.join('|'));
    };
    return {owner, world, output, cell, state, globals, sent, faults, api, sample, request, reply};
}

test('LR1 immediately replaces an expired poll without accepting the old press or pausing for 15 frames', () => {
    const f=fixture();
    f.owner.worldBoth=f.owner.worldLeft=true;
    f.sample(); const first=f.request();
    f.globals.currentFrame+=4;
    f.reply({request:first,mutate:fields=>fields.push(1,0,2)});
    assert.equal(f.sample(),false);
    assert.equal(f.sent.length,2);
    assert.equal(f.sample(),false); assert.equal(f.sent.length,2);
    f.reply({request:first,sequence:2,mutate:fields=>fields.push(1,1,2)});
    assert.equal(f.sample(),false);
    f.reply({sequence:3,mutate:fields=>fields.push(2,0,2)});
    assert.equal(f.sample(),true);assert.equal(f.output.trigger,2);
    f.globals.currentFrame++;assert.equal(f.sample(),true);assert.equal(f.output.trigger,0);
});

test('LR1 negotiates two independent lanes and a bounded turn mode with exact revocation', () => {
    const f = fixture();
    f.owner.worldLeft = f.owner.worldBoth = true;
    f.sample(); assert.equal(f.request()[7], 'LR1');
    for(const tail of [[1],[1,1],[1,3,1],[3,0,1],[1,0,3],[0,1,-1],[1,2,1,0]]) {
        f.reply({mutate: a => a.push(...tail)}); assert.equal(f.sample(), false);
    }
    const read = () => f.sample() && [f.output.trigger,f.output.secondary,f.output.turn];
    f.reply({mutate:a=>a.push(2,1,2)});
    assert.deepEqual(read(),[2,1,2]); assert.deepEqual(read(),[2,1,2]);
    f.globals.currentFrame++; assert.deepEqual(read(),[0,1,2]);
    f.reply({sequence:2,mutate:a=>a.push(1,2,1)}); assert.deepEqual(read(),[1,2,1]);
    f.globals.currentFrame++; assert.deepEqual(read(),[1,0,1]);
    f.reply({sequence:3,valid:0,x:0,y:0,mutate:a=>a.push(0,0,0)}); assert.equal(read(),false);
    const old=fixture(); old.owner.worldLeft=true; old.sample();
    old.reply({mutate:a=>a.push(1,1,1)});assert.equal(old.sample(),false);
});

test('left capability requires an exact packet, a short tap lasts one frame and cancellation wins', () => {
    const f=fixture();
    f.owner.worldLeft=true;
    f.sample();assert.equal(f.request()[7],'L1');
    f.reply();assert.equal(f.sample(),false);
    f.reply({mutate:a=>a.push('3')});assert.equal(f.sample(),false);
    f.reply({mutate:a=>a.push('2')});f.globals.currentFrame++;assert.equal(f.sample(),true);assert.equal(f.output.trigger,2);
    f.globals.currentFrame++;assert.equal(f.sample(),true);assert.equal(f.output.trigger,0);
    f.reply({sequence:2,mutate:a=>a.push('1')});assert.equal(f.sample(),true);assert.equal(f.output.trigger,1);
    f.reply({sequence:3,valid:0,x:0,y:0,mutate:a=>a.push('0')});assert.equal(f.sample(),false);
    const old=fixture();old.sample();old.reply({mutate:a=>a.push('1')});assert.equal(old.sample(),false);
});

test('manual polling uses one outstanding request and never creates a fire edge', () => {
    const f = fixture();
    assert.equal(f.sent.length, 0);
    assert.equal(f.sample(), false);
    for (let i = 0; i < 20; i++) assert.equal(f.sample(), false);
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0], 'I1|WorldAimRequest|' + 'a'.repeat(32) + '|1|4|1|1');
    f.globals.currentFrame++;
    assert.equal(f.sample(), false);
    assert.equal(f.sent.length, 1);
    assert.equal(f.cell.gateOpen, true);
    assert.deepEqual(f.cell.snapshot, {keyboardEpoch: 4});
});

test('actual production sampler maps into the current camera on every read', () => {
    const f = fixture();
    f.sample(); f.reply();
    assert.equal(f.sample(), true);
    assert.equal(f.output.x, 206);
    assert.equal(f.output.y, 119);
    assert.equal(f.output.pointerEpoch, 3);
    assert.equal(f.output.geometryVersion, 7);
    assert.equal(f.output.sequence, 1);
    assert.equal(f.sent.length, 1); // Reply cannot cause second send in same frame.
    f.world.tx = 200; f.world.scale = 1;
    assert.equal(f.sample(), true);
    assert.equal(f.output.x, 312);
    assert.deepEqual(f.faults, []);
});

test('positive sample expires from request frame, including delayed delivery', () => {
    const f = fixture();
    f.sample();
    f.globals.currentFrame += 3; f.reply();
    assert.equal(f.sample(), true);
    f.globals.currentFrame++;
    assert.equal(f.sample(), false);
    const late = fixture(); late.sample(); late.globals.currentFrame += 4; late.reply();
    assert.equal(late.sample(), false);
});

test('missing old Host capability times out with bounded backoff and no global fault', () => {
    const f = fixture(); f.sample();
    for (let frame = 11; frame <= 31; frame++) {
        f.globals.currentFrame = frame;
        assert.equal(f.sample(), false);
    }
    assert.equal(f.sent.length, 1);
    f.globals.currentFrame = 32; f.sample();
    assert.equal(f.sent.length, 2);
    assert.equal(f.cell.gateOpen, true);
    assert.deepEqual(f.faults, []);
});

test('failed local send clears projection and uses same bounded backoff', () => {
    const f = fixture();
    f.globals.sendSocketMessage = wire => { f.sent.push(wire); return false; };
    assert.equal(f.sample(), false);
    f.globals.currentFrame += 14; assert.equal(f.sample(), false);
    assert.equal(f.sent.length, 1);
    f.globals.currentFrame++; assert.equal(f.sample(), false);
    assert.equal(f.sent.length, 2);
});

test('exact owner and ordinary world stamp fence same-name MovieClip replacement', () => {
    const f = fixture(); f.sample(); const old = f.request(); f.reply();
    assert.equal(f.sample(), true);
    const nextOwner = {};
    assert.equal(f.api.sampleWorldAim(nextOwner, f.world, f.output), false);
    f.reply({request: old, sequence: 2});
    assert.equal(f.api.sampleWorldAim(nextOwner, f.world, f.output), false);
    f.api.revokeWorldAim(f.owner); // Old unload cannot retire successor.
    assert.equal(f.globals._worldAim.owner, nextOwner);
    f.world.__stageReturnWorldIdentity = {};
    assert.equal(f.api.sampleWorldAim(nextOwner, f.world, f.output), false);
    assert.equal(f.globals._worldAim.world, f.world.__stageReturnWorldIdentity);
    f.api.revokeWorldAim(nextOwner);
    assert.equal(f.globals._worldAim, null);
});

test('foreign session, connection, game epoch, request and scope cannot publish', () => {
    for (const [index, value] of [[2,'b'.repeat(32)], [3,'2'], [4,'5'], [5,'2'], [6,'2']]) {
        const f = fixture(); f.sample();
        f.reply({mutate: fields => fields[index] = value});
        assert.equal(f.sample(), false, 'field ' + index);
        assert.deepEqual(f.faults, []);
    }
});

test('HUD/geometry invalidation revokes an accepted sample while newer poll is pending', () => {
    const f = fixture(); f.sample(); const first = f.request(); f.reply();
    assert.equal(f.sample(), true);
    f.globals.currentFrame++; f.sample();
    const second = f.request();
    f.reply({request: first, sequence: 2, geometry: 8, valid: 0, x: 0, y: 0});
    assert.equal(f.sample(), false);
    f.reply({request: second, sequence: 1}); // Positive in-flight packet predates revoke.
    assert.equal(f.sample(), false);
    f.reply({request: second, sequence: 3, geometry: 8});
    assert.equal(f.sample(), true);
    assert.equal(f.output.lastReleaseSequence, 2);
});

test('duplicate/reordered packets and backward pointer identities remain rejected', () => {
    const f = fixture(); f.sample(); f.reply({sequence: 3});
    f.globals.currentFrame++; f.sample();
    for (const opts of [{sequence:3}, {sequence:2}, {sequence:4,pointerEpoch:2}, {sequence:4,geometry:6}]) {
        f.reply(opts);
        assert.equal(f.globals._worldAim.sequence, 3);
        assert.equal(f.globals._worldAim.pendingRequest, 2);
    }
});

test('pause, game gate and authored drag revoke the query instead of reusing coordinates', () => {
    for (const change of [f => { f.globals._root.暂停 = true; },
        f => { f.cell.gateOpen = false; }, f => { f.globals._authoredWorldDrag = {}; },
        f => { f.state.cancel = {}; }, f => { f.state.worldPointerCancel = {}; }]) {
        const f = fixture(); f.sample(); f.reply(); assert.equal(f.sample(), true);
        change(f); assert.equal(f.sample(), false); assert.equal(f.globals._worldAim, null);
    }
});

test('input close and world-pointer cancellation retire the exact local cache', () => {
    const f = fixture(); f.sample(); f.reply();
    f.api.closeInputSnapshot(f.cell, 4);
    assert.equal(f.globals._worldAim, null);
    const g = fixture(); g.sample(); g.reply();
    g.api.stageWorldPointerCancel(g.state, ['I1','WorldPointerCancel',g.state.session,'1','2','5']);
    assert.equal(g.globals._worldAim, null);
});

test('invalid grammar/coordinates are refused without granting a new gameplay authority', () => {
    for (const [index, value] of [[7,'0'], [8,'01'], [9,'NaN'], [10,'2'], [11,'262144'], [12,'147456'], [11,'-1']]) {
        const f = fixture(); f.sample(); f.reply({mutate: fields => fields[index] = value});
        assert.equal(f.sample(), false, index + ':' + value);
        assert.equal(f.cell.gateOpen, true);
    }
    const f = fixture(); f.sample(); f.reply({valid:0,x:5,y:0});
    assert.equal(f.globals._worldAim.sequence, 0);
});

test('missing stamp, retired world and nonfinite camera transform cannot yield a point', () => {
    const f = fixture(); delete f.world.__stageReturnWorldIdentity;
    assert.equal(f.sample(), false); assert.equal(f.sent.length, 0);
    const g = fixture(); g.sample(); g.reply();
    g.globals._root.gameworld = {};
    assert.equal(g.sample(), false);
    const h = fixture(); h.sample(); h.reply(); h.world.scale = 0;
    assert.equal(h.sample(), false); assert.equal(h.output.valid, false);
});

test('revoked session and epoch cannot consume a late positive response', () => {
    const f = fixture(); f.sample(); const old = f.request();
    f.api.revokeWorldAim(f.owner);
    f.cell.snapshot.keyboardEpoch++;
    f.sample(); f.reply({request:old});
    assert.equal(f.sample(), false);
    assert.equal(f.globals._worldAim.epoch, 5);
});

let failed = 0;
for (const [name, fn] of tests) {
    try { fn(); console.log('PASS ' + name); }
    catch (error) { failed++; console.error('FAIL ' + name + '\n' + error.stack); }
}
console.log(JSON.stringify({suite:'CFN-107-world-aim-source',passed:tests.length-failed,failed,
    evidence:'production-AS2-method-bodies/type-erasure; not AVM1 or Host execution',
    source:source.evidence[0]}));
if (failed) process.exitCode = 1;
if (!failed && process.argv.includes('--negative-controls')) {
    for (const [name, rule] of Object.entries(mutations)) {
        const run = childProcess.spawnSync(process.execPath, [__filename, '--mutate=' + name], {encoding:'utf8'});
        assert.equal(run.status, 1, 'negative control must fail: ' + name);
        assert.ok((run.stdout + run.stderr).includes('FAIL ' + rule[2]), 'specific oracle catches ' + name);
        console.log('PASS negative-control ' + name + ' rejected by ' + rule[2]);
    }
}
