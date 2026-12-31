'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const contract = require('../../launcher/contracts/settings-authority.v2.json');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fresh = (file, text) => fs.writeFileSync(file, text, {flag:'wx'});
const fileSha = file => fs.existsSync(file) ? sha(fs.readFileSync(file)) : null;
const receiptError = 'settings_receipt_schema_unsupported';
const cases = [
  {name:'published', canonical:true},
  {name:'noncanonical', zoom:1.24},
  {name:'prior-control', prior:true, canonical:true},
  {name:'future', prior:true, schema:77, error:receiptError},
  {name:'future-noncanonical', prior:true, schema:77, zoom:1.24, error:receiptError},
  {name:'fractional-schema', prior:true, schema:1.2, error:receiptError},
  {name:'missing', missing:true},
  {name:'malformed', malformed:true, error:'snapshot_unavailable'}
];

// Same minimal role as SettingsRecoveryGateTests.Snapshot, using the tracked
// 14-field cold vector. The live writer's extra default must stay absent.
function image({zoom = 1.2, schema = 1}) {
  const {s, k} = contract.vector;
  const settings = Object.fromEntries(s.map((v, i) => [contract.settings[i],
    contract.booleanIndexes.includes(i) ? !!v : i === 6 ? zoom : i === 13 ? contract.playModes[v] : v]));
  const keys = k.map((code, i) => ['label', contract.keys[i], code]);
  return {
    version:'3.0', lastSaved:'2026-01-01 00:00:00',
    0:['测试角色','男',1000,10,500,170,5,'无',10000,0,keys,0,[],''],
    1:Array(28).fill(0), 2:null, 3:0, 4:[[],0], 5:[], 6:null, 7:[0,0,0,0,0],
    // Match ArchiveBootstrapTest.checkAmmo. Compare the full item and all paid
    // counters against the actual JSON bytes, then require read-only restarts.
    inventory:{背包:[], 药剂栏:[], 仓库:[], 战备箱:[], 装备栏:{长枪:{
      name:'TTI Benelli M4', lastUpdate:123, value:{level:1, mods:[], shot:-3, ownedAmmoFixture:true,
        ammoState:{v:1, capacity:7, chamber:1, ghost:2, reward:0, reserve:4,
          reserveName:'00号鹿弹', paidNormal:7, paidChamber:0}}
    }}},
    collection:{材料:{}, 情报:{}}, infrastructure:{},
    tasks:{tasks_to_do:[], tasks_finished:{}, task_chains_progress:{}},
    pets:{宠物信息:[[],[],[],[],[]], 宠物领养限制:5}, shop:{商城已购买物品:[], 商城购物车:[]},
    others:{设置:settings}, ext:{settingsReceipt:{schema, future:'preserve', saveOwnerId:'owner.before'}}
  };
}

// An isolated prior-format file, never a claimed publication. The prior-control
// fixture must also yield the golden projection from this exact encoding.
function priorBytes(slot, data) {
  const header = {slot, saveId:crypto.randomBytes(16).toString('hex'), baseRev:0,
    commitId:'seed', kind:'create', operationId:'seed', attempt:1, v:1, rev:1, patch:''};
  header.digest = sha(JSON.stringify(header) + data).toUpperCase();
  return '{"_store":' + JSON.stringify(header) + ',' + data.slice(1);
}

function check(spec, slot, expectedHash, observation) {
  const expected = !spec.error;
  const {bootstrap:b, replacement:r} = observation;
  assert.equal(observation.sourceBeforeSha256, expectedHash);
  assert.equal(observation.sourceAfterSha256, expectedHash);
  assert.equal(observation.cachedBefore, false);
  assert.equal(observation.allowed, expected);
  assert.equal(observation.error, spec.error ?? null);
  assert.equal(observation.mayWrite, expected);
  assert.equal(observation.cachedAfter, expected);
  for (const meta of [b, r]) {
    assert.equal(meta.slot, slot);
    assert.equal(meta.writeAdmission, expected ? 'allowed' : 'blocked_by_operation');
    assert.ok(meta.saveOwnerId && meta.saveOwnerId !== 'owner.before' && meta.authorityEpoch);
    assert.ok(meta.recoveryMapping == null);
  }
  assert.notEqual(r.saveOwnerId, b.saveOwnerId);
  assert.notEqual(r.authorityEpoch, b.authorityEpoch);
  assert.equal(r.rawCanonical, null);
  assert.equal(r.recoveryConfirmation, 'none');
  assert.equal(b.recoveryConfirmation, spec.canonical ? 'cold_read_current' : 'none');
  if (spec.canonical) assert.equal(sha(b.rawCanonical), contract.vector.settingsDigest);
  else assert.equal(b.rawCanonical, null);
}

function invoke(exe, args, log) {
  const child = spawnSync(exe, args, {encoding:'utf8', timeout:30000, windowsHide:true});
  fresh(log, (child.stdout || '') + (child.stderr || '') + (child.error || ''));
  if (child.error) throw child.error;
  return child.status;
}

function run([dotnet, destination, current, older]) {
  assert.ok(dotnet && destination && current && older, 'dotnet new-evidence-directory current-root older-root|--current-only');
  const base = path.resolve(destination), both = older !== '--current-only';
  const dll = path.join(__dirname, 'bin/Release/net10.0-windows/SettingsRecovery.Smoke.dll');
  const roots = {current:fs.realpathSync(current)};
  if (both) {
    roots.older = fs.realpathSync(older);
    assert.notEqual(roots.current.toLowerCase(), roots.older.toLowerCase(), 'Select two distinct candidates');
  }
  fs.mkdirSync(base);
  const report = {schema:'cf7-settings-candidate-compatibility.v2', status:'running', roots, cases:[],
    evidenceKind:'isolated JSON fixtures, separate candidate Core processes, no game or UI rollback'};
  const persist = () => fs.writeFileSync(path.join(base, 'report.json'), JSON.stringify(report, null, 2));
  const cores = {};
  try {
    persist();
    for (const [label, root] of Object.entries(roots)) {
      const exe = path.join(root, 'CRAZYFLASHER7MercenaryEmpire.exe');
      assert.equal(invoke(exe, ['--verify-runtime-only'], path.join(base, label+'-verify.log')), 0,
        label+' runtime integrity verification failed');
      cores[label] = fileSha(path.join(root, 'runtime', 'CRAZYFLASHER7MercenaryEmpire.Core.dll'));
      assert.ok(cores[label]);
    }
    for (const spec of cases) {
      const slot = 'cf7_set_'+crypto.randomBytes(10).toString('hex'), root = path.join(base, slot);
      const saves = path.join(root, 'json'), head = path.join(saves, slot+'.json');
      fs.mkdirSync(root);
      const row = {name:spec.name, slot, steps:[]};
      report.cases.push(row);
      function probe(label, step) {
        const rc = invoke(dotnet, [dll, roots[label], root, step], path.join(root, step+'.log'));
        const file = path.join(root, step, 'report.json');
        const observed = JSON.parse(fs.readFileSync(file, 'utf8'));
        const item = {step, pid:observed.pid, status:observed.status, path:path.relative(base, file)};
        row.steps.push(item);
        persist();
        assert.equal(observed.slot, slot);
        assert.equal(observed.step, step);
        assert.equal(observed.coreSha256, cores[label]);
        assert.ok(observed.coreMvid);
        if (label === 'older' && rc === 3 && observed.status === 'incompatible') return null;
        assert.equal(rc, 0, 'Probe failed at '+file);
        assert.equal(observed.status, 'observed');
        return observed;
      }
      if (spec.missing || spec.malformed) {
        fs.mkdirSync(saves);
        if (spec.malformed) fresh(head, '{');
      } else {
        const data = JSON.stringify(image(spec));
        fresh(path.join(root, 'image.json'), data);
        let seeded;
        if (!spec.prior || spec.error) {
          seeded = probe('current', 'seed');
          assert.equal(seeded.result.status, spec.error ? 'not_committed' : 'confirmed');
          assert.equal(seeded.result.slot, slot);
          assert.equal(seeded.sourceAfterSha256, fileSha(head));
          if (spec.error) assert.equal(seeded.sourceAfterSha256, null);
        }
        if (spec.prior) {
          if (!seeded) fs.mkdirSync(saves);
          fresh(head, priorBytes(slot, data));
        }
        const {_store, ...body} = JSON.parse(fs.readFileSync(head, 'utf8'));
        assert.equal(_store.slot, slot);
        assert.equal(_store.rev, 1);
        assert.match(_store.saveId, /^[a-f0-9]{32}$/);
        if (!spec.prior) {
          assert.equal(_store.saveId, seeded.result.saveId);
          assert.equal(_store.digest, seeded.result.digest);
        }
        assert.deepEqual(body, JSON.parse(data));
        row.saveId = _store.saveId;
        row.weapon = body.inventory.装备栏.长枪;
      }
      row.sha256 = fileSha(head);
      assert.equal(row.sha256 === null, !!spec.missing);
      // Two restarts in opposite order over the same immutable head.
      const order = both ? ['current','older','current','older','current'] : ['current','current'];
      for (const [i, label] of order.entries()) {
        const observed = probe(label, (i+1)+'-'+label);
        assert.equal(fileSha(head), row.sha256, 'Cold read modified the JSON head');
        if (!observed) continue;
        try { check(spec, slot, row.sha256, observed); }
        catch (error) {
          if (label === 'current') throw error;
          Object.assign(row.steps.at(-1), {status:'incompatible', reason:String(error)});
        }
      }
      persist();
    }
    report.status = report.cases.some(c => c.steps.some(s => s.status === 'incompatible'))
      ? 'incompatible' : both ? 'passed' : 'current_passed';
    if (report.status === 'incompatible') process.exitCode = 1;
  } catch (error) {
    report.status = 'failed';
    report.error = String(error.stack || error);
    process.exitCode = 1;
  } finally {
    report.completedUtc = new Date().toISOString();
    persist();
    console.log(report.status, base);
  }
}

if (require.main === module) run(process.argv.slice(2));
module.exports = {cases, image, priorBytes, check};
