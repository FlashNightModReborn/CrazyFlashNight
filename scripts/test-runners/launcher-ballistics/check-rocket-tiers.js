'use strict';

// Score only a single completed native run. The runner verifies compiler freshness separately.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const log = fs.readFileSync(process.argv[2] || path.join(__dirname, '../../flashlog.txt'), 'utf8')
  .replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const markers = [...log.matchAll(/^FocusedTestRunId launcher-rocket-tiers (Start|Complete): ([0-9a-f]{32})$/gm)];
assert.equal(markers.length, 2, 'expected one start and one completion');
assert.equal(markers[0][1], 'Start');
assert.equal(markers[1][1], 'Complete');
assert.equal(markers[0][2], markers[1][2]);
const block = log.slice(markers[0].index, markers[1].index);
assert(!block.includes('[TEST_FAIL]'));
assert.match(block, /^LauncherBallisticsTest Tests Failed: 0$/m);
assert.match(block, /^LauncherBallisticsTest Tests Passed: [1-9]\d*$/m);
const records = block.split('\n').filter(line => line.startsWith('LauncherPressure ')).map(line =>
  Object.fromEntries(line.split(' ').slice(1).map(pair => {
    const [key,value] = pair.split('=');
    return [key, /^\d+$/.test(value) ? Number(value) : value];
  })));
const tier = {RPG:7, RPGstanding:7, RPG7V2:7, M3:4, M202live:4, PF98A:10};
let counted = 0;
function group(label, pattern, n, override = 0) {
  const rows = records.filter(r => r.label === label && r.pattern === pattern && r.override === override);
  const context = [label,pattern,override].join('/');
  assert.equal(rows.length, n, context);
  counted += rows.length;
  let direct = 0, effective = 0, total = 0, first = 0;
  rows.forEach((r,i) => {
    assert.equal(r.sample, i, context);
    assert.equal(r.budget, tier[label], context);
    assert.equal(r.rounds, label === 'M202live' ? 4 : 1, context);
    assert.equal(r.blasts, r.rounds, context);
    for (const key of ['direct','first','lateOnly','intercepted','hp','contacts','n']) {
      assert(Number.isInteger(r[key]) && r[key] >= 0, context + ' missing ' + key);
    }
    if (r.direct > 0) direct++;
    if (r.hp > 0 && (r.direct > 0 || r.first > 0)) effective++;
    total += r.direct;
    first += r.first;
  });
  console.log(context, 'direct', direct + '/' + n, 'first or direct', effective + '/' + n,
              'mean direct', (total/n).toFixed(2));
  return {rows, direct, effective, first};
}
function compare(label, pattern, n) {
  const prev = group(label,pattern,n,4);
  const next = group(label,pattern,n);
  assert(next.effective >= prev.effective, label + ' lost effective hits');
  assert(next.direct >= prev.direct, label + ' lost direct hits');
  // The same unopposed path, phase and spread must keep a direct hit when switching budgets.
  prev.rows.forEach((r,i) => {
    if (r.direct) assert(next.rows[i].direct, label + ' lost direct hit at sample ' + i);
  });
  if (pattern === 'pair' || pattern === 'pairStagger') {
    assert(prev.rows.some(r => r.intercepted), 'old 4 HP control must be intercepted');
    assert(next.rows.some(r => r.contacts === 6), 'must face six actual contacts');
    assert(next.rows.every(r => !r.intercepted && r.direct), '7 HP should survive the pair');
  }
}
assert.equal(group('RPG','none',7).direct,7);
assert.equal(group('RPG','one',100).direct,100);
for (const mode of ['pair','pairStagger','sync','stagger']) compare('RPG',mode,100);
for (const mode of ['sync','stagger']) {
  for (const gun of ['RPGstanding','RPG7V2']) compare(gun,mode,48);
  assert(group('PF98A',mode,100).effective >= 80, 'heavy rocket floor');
  const volley = group('M202live',mode,100);
  assert(volley.effective >= 90 && volley.first >= 200, 'four-shot volley floor');
}
assert(group('M3','one',100).effective >= 80);
assert(group('RPG','sustain',24).rows.some(r => r.intercepted), 'dense fire must remain dangerous');
assert.equal(records.length,counted);
assert(block.includes('LauncherPlan samples=' + counted + '\n'));
console.log('[OK] rocket tiers', counted, 'samples', markers[0][2]);
