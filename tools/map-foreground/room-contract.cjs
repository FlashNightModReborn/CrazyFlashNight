'use strict';
// Test oracle for the XML -> catalog relation. It does not call the generator
// or derive expected rooms from its output. Historical required bindings are
// a subset, never a maximum room count or a whitelist for future authors.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseXml } = require('../fontctl/lib/xml.js');

const requiredRooms = [
  { stage: '堕落城的骚动', room: 0, url: 'flashswf/backgrounds/gk15_5_BG.swf', profile: 'riot' },
  { stage: '深入禁区', room: 3, url: 'flashswf/backgrounds/deep-zone/gk24_dz_4_BG.swf', profile: 'overpass' },
  { stage: '大学城周边', room: 0, url: 'flashswf/backgrounds/gk12_1_BG.swf', profile: 'campus-checkpoint' },
  { stage: '摇滚公园', room: 4, url: 'flashswf/backgrounds/gk15_5_BG.swf', profile: 'concert' }
];
const children = (node, name) => node.children.filter(child => child.name === name);
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/^\uFEFF/, '');
const xml = (root, file) => parseXml(read(root, file), file, { allowUnicodeNames: true });
function value(node, name, at, optional = false) {
  const found = children(node, name);
  assert.ok(found.length === 1 || optional && found.length === 0, `${at}: expected ${optional ? 'at most' : 'exactly'} one ${name}`);
  if (!found.length) return undefined;
  assert.equal(found[0].children.length, 0, `${at}: ${name} must be a value`);
  return found[0].text.trim();
}
function roomsIn(root, file) {
  return children(xml(root, file), 'SubStage').map((node, room) => {
    const basics = children(node, 'BasicInformation'), at = `${file} room ${room}`;
    assert.equal(basics.length, 1, `${at}: expected one BasicInformation`);
    return { room, url: value(basics[0], 'Background', at), profile: value(basics[0], 'Foreground', at, true) };
  });
}
function currentRooms(root) {
  const registered = new Map();
  for (const folder of new Set(children(xml(root, 'data/stages/list.xml'), 'stages').map(n => n.text.trim()))) {
    const file = `data/stages/${folder}/__list__.xml`;
    for (const row of children(xml(root, file), 'StageInfo')) {
      const name = value(row, 'Name', file);
      registered.set(`data/stages/${folder}/${name}.xml`, name);
    }
  }
  const result = [];
  for (const relative of fs.readdirSync(path.join(root, 'data/stages'), { recursive: true }).sort()) {
    if (!/\.xml$/i.test(relative)) continue;
    const file = 'data/stages/' + relative.split(path.sep).join('/');
    if (!/<Foreground\b/.test(read(root, file).replace(/<!--[\s\S]*?-->/g, ''))) continue;
    assert.ok(registered.has(file), `${file}: foreground binding needs a registered stage`);
    for (const row of roomsIn(root, file)) if (row.profile !== undefined) {
      result.push({ stage: registered.get(file), ...row });
    }
  }
  return result;
}
const identity = row => JSON.stringify([row.stage, row.room]);
function assertRoomProjection(root, catalog) {
  const rows = currentRooms(root), expected = new Map(rows.map(row => [identity(row), row]));
  assert.equal(expected.size, rows.length, 'duplicate XML room identity');
  const seen = new Set();
  for (const row of catalog.rooms) {
    const key = identity(row);
    assert.ok(!seen.has(key), `${key}: duplicate catalog room`); seen.add(key);
    assert.ok(expected.has(key), `${key}: catalog room has no XML binding`);
    assert.deepEqual(row, expected.get(key), `${key}: catalog differs from current XML; rerun node tools/map-foreground/build.cjs --check`);
  }
  for (const key of expected.keys()) assert.ok(seen.has(key), `${key}: XML binding is missing from catalog`);
}
function assertRequiredRooms(catalog) {
  for (const expected of requiredRooms) {
    const found = catalog.rooms.filter(row => identity(row) === identity(expected));
    assert.equal(found.length, 1, `${identity(expected)}: historical required binding is missing or duplicated`);
    assert.deepEqual(found[0], expected, `${identity(expected)}: historical required binding changed`);
  }
}
module.exports = { currentRooms, roomsIn, assertRoomProjection, assertRequiredRooms };
