'use strict';

// Independently score a complete native trace. This never launches Flash or reads saves.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const log = fs.readFileSync(process.argv[2] || path.join(__dirname, '../../flashlog.txt'), 'utf8')
  .replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const markers = [...log.matchAll(/^FocusedTestRunId launcher-ballistics (Start|Complete): ([0-9a-f]{32})$/gm)];
assert.equal(markers.length, 2, 'need exactly one run');
assert.equal(markers[0][1], 'Start');
assert.equal(markers[1][1], 'Complete');
assert.equal(markers[0][2], markers[1][2], 'different run IDs');
const block = log.slice(markers[0].index, markers[1].index);
assert(!block.includes('[TEST_FAIL]'));
assert.match(block, /^LauncherBallisticsTest Tests Failed: 0$/m);
assert.match(block, /^LauncherBallisticsTest Tests Passed: [1-9]\d*$/m);
function records(prefix) {
  return block.split('\n').filter(s => s.startsWith(prefix + ' ')).map(s =>
    Object.fromEntries(s.split(' ').slice(1).map(pair => {
      const [k, v] = pair.split('=');
      return [k, /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v];
    })));
}
function effective(r) { return r.hp > 0 && (r.direct > 0 || r.first > 0); }

const shots = records('LauncherShot');
const pressure = records('LauncherPressure');
assert.equal(records('LauncherDepth').length, 9);
assert.equal(shots.length, 1251);
assert.equal(pressure.length, 1306);
assert(shots.every(r => r.count === 1), 'expected a single explosion per grenade');
assert(pressure.every(r => r.blasts === (r.label === 'M202' ? 4 : 1) && r.rounds === r.blasts));
for (const [gun, v] of [['M79', 19], ['MGL', 20], ['CL', 19]]) {
  const scores = [];
  for (const d of [450, 600, 650, 700, 750]) {
    const a = d === 450 ? 0 : -30;
    const group = shots.filter(r => r.gun === gun && r.v === v && r.d === d && r.h === 126 && Math.abs(r.a - a) <= 5);
    assert.equal(group.length, 11, gun + ' missing angles at ' + d);
    assert.equal(new Set(group.map(r => r.a)).size, 11);
    const hits = group.filter(effective).length;
    assert(hits >= 8, gun + ' insufficient direct or first blast coverage at ' + d);
    scores.push(d + '=' + hits + '/11');
  }
  console.log(gun, 'direct or first blast', scores.join(' '));
}

function group(label, pattern, count, override = 0) {
  const rows = pressure.filter(r => r.label === label && r.pattern === pattern && r.override === override);
  assert.equal(rows.length, count, label + ' ' + pattern);
  assert(rows.every((r, i) => r.sample === i), 'missing or repeated sample');
  return rows;
}
// Keep a positive interception control. A disconnected enemy cache must not score a pass.
assert(group('RPG', 'one', 24, 1).some(r => r.intercepted && !effective(r)), 'missing old RPG interception');
assert(group('M202', 'stagger', 24, 1).some(r => r.intercepted), 'missing old M202 interception');
for (const [gun, min] of [['RPG', 80], ['M202', 90], ['PF98A', 80], ['NLAW', 90], ['MGL', 90]]) {
  const unopposed = group(gun, 'none', 7);
  assert(unopposed.every(effective), gun + ' unopposed control');
  for (const mode of gun === 'RPG' ? ['one'] : ['sync', 'stagger']) {
    const rows = group(gun, mode, 100);
    const hits = rows.filter(effective).length;
    const first = rows.reduce((sum, r) => sum + r.first, 0) / rows.length;
    console.log(gun, mode, 'direct or first blast', hits + '/100', 'mean first blast hits', first);
    assert(hits >= min, gun + ' ' + mode + ' below ' + min + '/100');
    if (gun === 'M202') assert(first >= 2, 'M202 requires two first blast hits on average');
  }
}
console.log('[OK] launcher-ballistics sampled thresholds', markers[0][2]);
