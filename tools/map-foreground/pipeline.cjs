'use strict';
// Deterministic authoring -> optional foreground assets. Never edits Flash sources or SWFs.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { parseXml } = require('../fontctl/lib/xml.js');

const PIPELINE = 'map-foreground-v1';
const MAX_ATLAS = 2048;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TEMPLATES = new Set(['concert', 'riot', 'overpass', 'static']);
const TEMPLATE_SPRITES = {
  overpass: ['wire', 'cable', 'spar', 'grip', 'cord', 'lamp', 'glow', 'ribbon', 'spark'],
  riot: ['truss', 'pixel', 'cord', 'beam', 'head', 'lens', 'flare', 'grip', 'ribbon', 'lamp', 'glow', 'spark'],
  concert: ['truss', 'pixel', 'cord', 'beam', 'ray', 'spot', 'head', 'lens', 'flare', 'foil', 'pennant', 'badge', 'hook', 'speaker', 'diode']
};
class ForegroundError extends Error {
  constructor(code, detail) { super(`${code}: ${detail}`); this.code = code; }
}
function bad(code, detail) { throw new ForegroundError(code, detail); }
function hash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function json(value) { return Buffer.from(JSON.stringify(value, null, 2) + '\n'); }
function obj(value, required, optional, at) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('INVALID_OBJECT', at);
  for (const k of Object.keys(value)) if (!required.includes(k) && !optional.includes(k)) bad('UNKNOWN_FIELD', `${at}.${k}`);
  for (const k of required) if (!Object.hasOwn(value, k)) bad('MISSING_FIELD', `${at}.${k}`);
  return value;
}
function arr(value, min, max, at) {
  if (!Array.isArray(value) || value.length < min || value.length > max) bad('INVALID_ARRAY', at);
  return value;
}
function number(value, min, max, at, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) bad('INVALID_NUMBER', at);
  return value;
}
function string(value, max, at) {
  if (typeof value !== 'string' || value.trim() !== value || !value.length || value.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(value)) bad('INVALID_STRING', at);
  return value;
}
function id(value, at) { if (typeof value !== 'string' || !ID.test(value)) bad('INVALID_ID', at); return value; }
function relative(value, at) {
  string(value, 1024, at);
  if (value.includes('\\') || path.posix.isAbsolute(value) || value.split('/').some(x => !x || x === '.' || x === '..') || /^[A-Za-z]:/.test(value)) bad('INVALID_PATH', at);
  return value;
}
function unique(values, key, at) {
  const seen = new Set();
  for (const value of values) { const k = key(value); if (seen.has(k)) bad('DUPLICATE_ID', `${at}: ${k}`); seen.add(k); }
}
// Git may materialize CRLF on Windows. Only text has a canonical form.
// Preserve every byte of SWF/PNG assets, including accidental CRLF pairs.
function canonicalBytes(filename) {
  const bytes = fs.readFileSync(filename);
  return /\.(?:xml|json|svg|c?js)$/i.test(filename)
    ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n')) : bytes;
}
function readInput(root, rel, inputs) {
  relative(rel, 'input');
  const filename = path.resolve(root, rel);
  if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) bad('MISSING_SOURCE', rel);
  // Symlinks may not escape the declared project root.
  const real = fs.realpathSync(filename), prefix = fs.realpathSync(root) + path.sep;
  if (!real.startsWith(prefix)) bad('INVALID_PATH', rel);
  const bytes = canonicalBytes(filename);
  if (inputs) recordInput(inputs, rel, bytes);
  return bytes;
}
function recordInput(inputs, rel, bytes) {
  inputs.set(rel, { path: rel, sha256: hash(bytes), bytes: bytes.length });
}
function readJson(root, rel, inputs) {
  try { return JSON.parse(readInput(root, rel, inputs).toString('utf8').replace(/^\uFEFF/, '')); }
  catch (error) { if (error instanceof ForegroundError) throw error; bad('INVALID_JSON', `${rel}: ${error.message}`); }
}
// The historical lift frame has an embedded texture. Only these exact canonical
// source bytes are admitted for offline comparison, never for a drawable sprite.
const RETAINED_MIXED_SHA = 'e8d1bf6e602512d16363afd15da0a2007d0607aa5ceb101c02b527e791826ae9';
function svgInfo(bytes, at, retained = false) {
  const text = bytes.toString('utf8');
  const mixed = retained && hash(bytes) === RETAINED_MIXED_SHA;
  if (/<!DOCTYPE|<!ENTITY|<\s*(?:[^\s<>:]+:)?(?:script|foreignObject)\b|\bon\w+\s*=|@import/i.test(text)) bad('UNSUPPORTED_SVG', `${at}: active/external content`);
  for (const m of text.matchAll(/(?:\b(?:xlink:)?href\s*=\s*["'])([^"']*)["']/gi)) {
    if (!m[1].startsWith('#') && (!mixed || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=\s]+$/.test(m[1]))) bad('UNSUPPORTED_SVG', `${at}: external href`);
  }
  for (const m of text.matchAll(/url\(\s*([^)]+)\)/gi)) if (!/^['"]?#[A-Za-z0-9_.:-]+['"]?$/.test(m[1])) bad('UNSUPPORTED_SVG', `${at}: external url`);
  if (!mixed && /<\s*(?:[^\s<>:]+:)?(?:image|feImage)\b|data\s*:\s*image\s*\/|<\?xml-stylesheet\b/i.test(text))
    bad('UNSUPPORTED_SVG', `${at}: author vector paths, not embedded or linked pictures`);
  const tag = text.match(/<svg\b[^>]*>/i);
  if (!tag) bad('INVALID_SVG', at);
  const vb = tag[0].match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
  let box;
  if (vb) box = vb[1].trim().split(/[\s,]+/).map(Number);
  else {
    const width = tag[0].match(/\bwidth\s*=\s*["']([0-9.]+)(?:px)?["']/i);
    const height = tag[0].match(/\bheight\s*=\s*["']([0-9.]+)(?:px)?["']/i);
    if (!width || !height) bad('INVALID_SVG', `${at}: numeric viewBox or dimensions required`);
    box = [0, 0, +width[1], +height[1]];
  }
  if (box.length !== 4 || box.some(n => !Number.isFinite(n)) || box[2] <= 0 || box[3] <= 0 || box[2] > 100000 || box[3] > 100000) bad('INVALID_SVG', `${at}: bounds`);
  return { viewBox: box };
}
function validateSource(source) {
  obj(source, ['version', 'atlas', 'assets', 'profiles', 'retained'], ['consumerSources'], 'source');
  if (source.version !== 1) bad('UNSUPPORTED_VERSION', 'source.version');
  obj(source.atlas, ['width', 'height', 'legacySvg', 'legacyLayout'], [], 'atlas');
  number(source.atlas.width, 1, MAX_ATLAS, 'atlas.width', true);
  number(source.atlas.height, 1, MAX_ATLAS, 'atlas.height', true);
  relative(source.atlas.legacySvg, 'atlas.legacySvg'); relative(source.atlas.legacyLayout, 'atlas.legacyLayout');
  arr(source.assets, 0, 512, 'assets');
  for (const [i, a] of source.assets.entries()) {
    const at = `assets[${i}]`;
    obj(a, ['id', 'source', 'pixelsPerUnit', 'semantics'], ['reason', 'contentSha256', 'topAnchors', 'columns'], at);
    id(a.id, `${at}.id`); relative(a.source, `${at}.source`);
    if (!a.source.toLowerCase().endsWith('.svg')) bad('LOCAL_EXPORT_REQUIRED', `${a.source}: this build consumes SVG only; keep the native editor source and establish a separately verified local export chain. No general XFL/FLA/SWF exporter is implemented in this batch`);
    number(a.pixelsPerUnit, 0.25, 8, `${at}.pixelsPerUnit`);
    if (!['optional-decoration', 'retained-flash'].includes(a.semantics)) bad('UNSUPPORTED_SEMANTICS', `${at}.semantics`);
    if (a.columns !== undefined) number(a.columns, 1, 32, `${at}.columns`, true);
    if (a.topAnchors !== undefined) {
      arr(a.topAnchors, 1, 32, `${at}.topAnchors`);
      unique(a.topAnchors, x => x, `${at}.topAnchors`);
    }
    if (a.semantics === 'retained-flash') {
      if (a.columns !== undefined || a.topAnchors !== undefined) bad('UNSUPPORTED_SEMANTICS', at);
      if (typeof a.contentSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(a.contentSha256)) bad('INVALID_CONTENT_DIGEST', at);
    } else if (a.contentSha256 !== undefined) bad('UNKNOWN_FIELD', `${at}.contentSha256`);
    if (a.reason !== undefined) string(a.reason, 2048, `${at}.reason`);
  }
  unique(source.assets, a => a.id, 'assets');
  arr(source.profiles, 1, 256, 'profiles');
  for (const [i, p] of source.profiles.entries()) {
    const at = `profiles[${i}]`;
    obj(p, ['id', 'template'], ['items'], at); id(p.id, `${at}.id`);
    if (!TEMPLATES.has(p.template)) bad('UNSUPPORTED_TEMPLATE', `${at}.template`);
    if (p.template !== 'static') { if (p.items !== undefined) bad('UNSUPPORTED_ITEMS', at); continue; }
    arr(p.items, 1, 512, `${at}.items`);
    let layer = -1;
    for (const [j, item] of p.items.entries()) {
      const ia = `${at}.items[${j}]`;
      obj(item, ['asset', 'x', 'y', 'scale', 'parallaxX', 'parallaxY', 'layer'], [], ia);
      id(item.asset, `${ia}.asset`); number(item.x, -1000000, 1000000, `${ia}.x`); number(item.y, -1000000, 1000000, `${ia}.y`);
      number(item.scale, Number.MIN_VALUE, 1000, `${ia}.scale`); number(item.parallaxX, 0, 2, `${ia}.parallaxX`); number(item.parallaxY, 0, 2, `${ia}.parallaxY`);
      number(item.layer, 0, 511, `${ia}.layer`, true);
      if (item.layer <= layer) bad('INVALID_LAYER_ORDER', ia); layer = item.layer;
    }
  }
  unique(source.profiles, p => p.id, 'profiles');
  arr(source.retained, 0, 512, 'retained');
  for (const [i, r] of source.retained.entries()) {
    const at = `retained[${i}]`; obj(r, ['id', 'asset', 'consumers', 'reason', 'semantics'], [], at);
    id(r.id, `${at}.id`); id(r.asset, `${at}.asset`); string(r.reason, 2048, `${at}.reason`);
    if (!['fixed-occlusion', 'masked-scroll', 'world-y'].includes(r.semantics)) bad('UNSUPPORTED_SEMANTICS', at);
    arr(r.consumers, 1, 4096, `${at}.consumers`);
    for (const [j, c] of r.consumers.entries()) {
      const ca = `${at}.consumers[${j}]`;
      obj(c, ['route', 'map', 'url', 'x', 'y', 'scale', 'parent'], [], ca);
      string(c.route, 128, `${ca}.route`); string(c.map, 128, `${ca}.map`); relative(c.url, `${ca}.url`);
      number(c.x, -1000000, 1000000, `${ca}.x`); number(c.y, -1000000, 1000000, `${ca}.y`); number(c.scale, Number.MIN_VALUE, 1000, `${ca}.scale`);
      string(c.parent, 128, `${ca}.parent`);
    }
    unique(r.consumers, c => JSON.stringify([c.route, c.map, c.url]), `${at}.consumers`);
  }
  unique(source.retained, r => r.id, 'retained');
  if (source.consumerSources !== undefined) { arr(source.consumerSources, 1, 64, 'consumerSources'); source.consumerSources.forEach(p => relative(p, 'consumerSources')); unique(source.consumerSources, p => p, 'consumerSources'); }
  if (source.retained.length && !source.consumerSources?.length) bad('MISSING_CONSUMER_SOURCES', 'retained inventory requires actual runtime source files');
  return source;
}
function swfContentDigest(bytes, at) {
  if (bytes.length < 12) bad('INVALID_SWF', at);
  const signature = bytes.subarray(0, 3).toString('ascii'), length = bytes.readUInt32LE(4);
  if (!['FWS', 'CWS'].includes(signature) || length > 64 * 1024 * 1024) bad('INVALID_SWF', at);
  let body;
  try { body = signature === 'CWS' ? zlib.inflateSync(bytes.subarray(8), { maxOutputLength: 64 * 1024 * 1024 }) : bytes.subarray(8); }
  catch { bad('INVALID_SWF', `${at}: decompression`); }
  if (body.length + 8 !== length) bad('INVALID_SWF', `${at}: length`);
  let offset = Math.ceil((5 + (body[0] >>> 3) * 4) / 8) + 4;
  if (offset > body.length) bad('INVALID_SWF', `${at}: header`);
  const chunks = [body.subarray(0, offset)]; let metadata = 0, ended = false;
  while (offset < body.length) {
    const start = offset;
    if (offset + 2 > body.length) bad('INVALID_SWF', `${at}: tag header`);
    const head = body.readUInt16LE(offset); offset += 2;
    const code = head >>> 6; let size = head & 63;
    if (size === 63) { if (offset + 4 > body.length) bad('INVALID_SWF', at); size = body.readUInt32LE(offset); offset += 4; }
    if (offset + size > body.length) bad('INVALID_SWF', `${at}: tag bounds`);
    offset += size;
    if (code === 77) metadata++; else chunks.push(body.subarray(start, offset));
    if (!code) { ended = true; if (offset !== body.length) bad('INVALID_SWF', `${at}: trailing bytes`); break; }
  }
  if (!ended) bad('INVALID_SWF', `${at}: missing End`);
  return { sha256: hash(bytes), contentSha256: hash(Buffer.concat(chunks)), metadataTagsRemoved: metadata };
}
function xmlDoc(bytes, file, rootName) {
  let doc;
  try { doc = parseXml(bytes.toString('utf8'), file, { allowUnicodeNames: true }); }
  catch (error) { bad('INVALID_STAGE_XML', `${file}: ${error.message}`); }
  if (doc.name !== rootName) bad('INVALID_STAGE_XML', `${file}: expected ${rootName}`);
  return doc;
}
function children(node, name) { return node.children.filter(child => child.name === name); }
function value(node, name, file) {
  const matches = children(node, name);
  if (matches.length !== 1 || matches[0].children.length) bad('INVALID_STAGE_XML', `${file}: expected one direct ${name} value`);
  return matches[0].text.trim();
}
// StageManager uses the registered Name and the ordinal of the SubStage, not its id.
// Some registry entries launch special modes with no GameStage XML.
function stageRegistry(root) {
  const registry = new Map(), names = new Set();
  const load = (file, tag) => xmlDoc(readInput(root, file), file, tag);
  const list = load('data/stages/list.xml', 'root');
  const folders = new Set(children(list, 'stages').map(n => n.text.trim()));
  for (const folder of folders) {
    const file = `data/stages/${folder}/__list__.xml`;
    for (const info of children(load(file, 'Stages'), 'StageInfo')) {
      const name = string(value(info, 'Name', file), 128, file);
      const stagePath = relative(`data/stages/${folder}/${name}.xml`, file);
      if (names.has(name)) bad('AMBIGUOUS_STAGE', `${file}: ${name}`);
      names.add(name);
      registry.set(stagePath, name);
    }
  }
  return registry;
}
function countBindings(node) {
  return node.children.reduce((n, child) => n + countBindings(child), node.name === 'Foreground' ? 1 : 0);
}
function verifyRooms(root, source, inputs) {
  const registry = stageRegistry(root), sources = [], consumers = [];
  const profiles = new Set(source.profiles.map(p => p.id));
  // Discover XML independently of the registry so an orphaned tag cannot silently disappear.
  // Only configured files enter the receipt. Unrelated stage edits need no regeneration.
  const files = fs.readdirSync(path.join(root, 'data/stages'), { recursive: true })
    .map(p => 'data/stages/' + p.split(path.sep).join('/')).filter(p => /\.xml$/i.test(p)).sort();
  for (const file of files) {
    const bytes = readInput(root, file);
    if (!bytes.includes('<Foreground')) continue;
    const doc = xmlDoc(bytes, file, 'GameStage');
    const count = countBindings(doc);
    if (!count) continue;
    const name = registry.get(file);
    if (!name) bad('UNREGISTERED_STAGE', file);
    const stages = children(doc, 'SubStage'), start = consumers.length;
    for (const [room, stage] of stages.entries()) {
      const basics = children(stage, 'BasicInformation');
      if (basics.length > 1) bad('INVALID_STAGE_XML', `${file}: duplicate BasicInformation`);
      if (!basics.length || !children(basics[0], 'Foreground').length) continue;
      const at = `${file} room ${room}`;
      const profile = id(value(basics[0], 'Foreground', at), at);
      if (!profiles.has(profile)) bad('MISSING_PROFILE', `${at}: ${profile}`);
      const url = relative(value(basics[0], 'Background', at), at);
      if (!url.startsWith('flashswf/backgrounds/') || !url.endsWith('.swf') || url.length > 512 || /[:?#]/.test(url)) bad('INVALID_ROOM_URL', at);
      number(room, 0, 1024, at, true);
      consumers.push({ stage: name, room, url, profile, source: file });
    }
    if (consumers.length - start !== count) bad('INVALID_STAGE_XML', `${file}: misplaced Foreground`);
    recordInput(inputs, file, bytes);
    sources.push({ stage: name, path: file, subStages: stages.length });
  }
  arr(consumers, 0, 4096, 'rooms');
  return { sources, consumers };
}
function loadConsumers(root, source, inputs) {
  const actual = new Map();
  for (const file of source.consumerSources || []) {
    const doc = readJson(root, file, inputs);
    if (typeof doc.routeId !== 'string' || !Array.isArray(doc.maps)) bad('INVALID_CONSUMER_SOURCE', file);
    for (const map of doc.maps) for (const layer of map.mechanism?.layers || []) {
      if (layer.role !== 'foreground') continue;
      const at = `${file}: ${doc.routeId}/${map.id}`;
      for (const field of Object.keys(layer)) if (!['id', 'role', 'url', 'x', 'y', 'width', 'height', 'depth'].includes(field)) bad('UNSUPPORTED_CONSUMER_SEMANTICS', `${at}.${field}`);
      relative(layer.url, `${at}.url`);
      number(layer.x, -1000000, 1000000, `${at}.x`); number(layer.y, -1000000, 1000000, `${at}.y`);
      number(layer.width, 0.001, 1000000, `${at}.width`); number(layer.height, 0.001, 1000000, `${at}.height`);
      number(map.mechanism.assetScale, 0.001, 1000, `${at}.assetScale`);
      if (layer.depth !== undefined) number(layer.depth, -1000000, 1000000, `${at}.depth`, true);
      const key = JSON.stringify([doc.routeId, map.id, layer.url]);
      if (actual.has(key)) bad('AMBIGUOUS_CONSUMER', `${file}: ${key}`);
      actual.set(key, { file, role: layer.role, x: layer.x, y: layer.y, scale: map.mechanism.assetScale, width: layer.width, height: layer.height, sourceDepth: layer.depth });
    }
  }
  return actual;
}
function slices(rgba, stride, box, columns) {
  const [x, y, w, h] = box, result = [];
  for (let j = 0; j < columns; j++) {
    const left = Math.round(j * w / columns), right = Math.round((j + 1) * w / columns); let top = h, bottom = 0;
    for (let yy = 0; yy < h; yy++) for (let xx = Math.max(0, left - 2); xx < Math.min(w, right + 2); xx++) if (rgba[((yy + y) * stride + x + xx) * 4 + 3]) { top = Math.min(top, yy); bottom = Math.max(bottom, yy + 1); }
    if (!bottom) continue;
    const t = Math.max(0, top - 3), b = Math.min(h, bottom + 3); result.push([left, t, right - left, b - t]);
  }
  return result;
}
// Anchor positions are offsets from the SVG viewBox left, in source units.
// Check the actual rasterized strands. Transparent padding cannot fix a short wire.
function checkMountPixels(asset, viewBox, rgba, width, height) {
  const density = width / viewBox[2];
  for (const x of asset.topAnchors) {
    number(x, 0, viewBox[2], `${asset.id}.topAnchors`);
    const center = Math.round(x * density), radius = Math.max(1, Math.ceil(1.5 * density));
    let left = Math.max(0, center - radius), right = Math.min(width - 1, center + radius);
    for (let row = 0; row < Math.min(height, Math.ceil(asset.pixelsPerUnit * 16)); row++) {
      let first = width, last = -1;
      for (let i = left; i <= right; i++) {
        if (rgba[(row * width + i) * 4 + 3] < 64) continue;
        first = Math.min(first, i); last = i;
      }
      if (last < 0) bad('OPEN_MOUNT', `${asset.id}: no continuous strand at x=${x}, row=${row}`);
      left = Math.max(0, first - 1); right = Math.min(width - 1, last + 1);
    }
  }
}
function checkMountPosition(item, y, height, margin) {
  // MapForegroundItem.Project is affine in zoom and cameraY. HorizontalScroller
  // clamps ordinary map cameraY <= 0. Its maximum and both zoom limits suffice.
  const top = zoom => 288 + (y * zoom - 288) * item.parallaxY - height * zoom / 2;
  const worst = Math.max(top(.2), top(5));
  if (worst > -margin) bad('EXPOSED_MOUNT', `${item.asset} layer ${item.layer}: upper edge ${worst.toFixed(2)}, expected <= -${margin} stage units`);
  return worst;
}
function validateLayout(layout, width, height) {
  obj(layout, ['version', 'pixelsPerUnit', 'width', 'height', 'sprites'], [], 'legacyLayout');
  if (layout.version !== 1) bad('UNSUPPORTED_VERSION', 'legacyLayout.version');
  number(layout.width, 1, width, 'legacyLayout.width', true); number(layout.height, 1, height, 'legacyLayout.height', true);
  number(layout.pixelsPerUnit, 0.25, 8, 'legacyLayout.pixelsPerUnit');
  obj(layout.sprites, [], Object.keys(layout.sprites || {}), 'legacyLayout.sprites');
  const boxes = [];
  for (const [name, sprite] of Object.entries(layout.sprites)) {
    id(name, 'legacyLayout.sprite'); obj(sprite, ['box', 'columns'], [], `legacyLayout.${name}`);
    arr(sprite.box, 4, 4, `legacyLayout.${name}.box`); const [x, y, w, h] = sprite.box;
    sprite.box.forEach((n, i) => number(n, i < 2 ? 0 : 1, MAX_ATLAS, `legacyLayout.${name}.box[${i}]`, true));
    number(sprite.columns, 1, 32, `legacyLayout.${name}.columns`, true);
    if (x + w > layout.width || y + h > layout.height) bad('SPRITE_OUT_OF_BOUNDS', name);
    for (const other of boxes) if (!(x + w + 3 <= other.box[0] || other.box[0] + other.box[2] + 3 <= x || y + h + 3 <= other.box[1] || other.box[1] + other.box[3] + 3 <= y)) bad('SPRITE_OVERLAP', `${name}/${other.name}`);
    boxes.push({ name, box: sprite.box });
  }
}
async function build({ root, manifest = 'data/environment/foreground/source.json' }) {
  if (sharp.versions.sharp !== '0.35.6') bad('TOOLCHAIN_VERSION', `sharp ${sharp.versions.sharp}; expected 0.35.6`);
  const inputs = new Map();
  const source = validateSource(readJson(root, manifest, inputs));
  const roomConsumers = verifyRooms(root, source, inputs);
  const mounts = [];
  const margin = source.assets.some(a => a.topAnchors)
    ? number(readJson(root, 'data/combat_visuals/screen_shake.v1.json', inputs).maxTotalOffsetStagePx, 0, 64, 'shake') + 2
    : 0;
  const { width, height } = source.atlas;
  const legacyBytes = readInput(root, source.atlas.legacySvg, inputs); svgInfo(legacyBytes, source.atlas.legacySvg);
  const layout = readJson(root, source.atlas.legacyLayout, inputs); validateLayout(layout, width, height);
  const legacyPng = await sharp(legacyBytes).resize(layout.width, layout.height, { fit: 'fill' }).png({ compressionLevel: 9 }).toBuffer();
  const legacyRaw = await sharp(legacyPng).ensureAlpha().raw().toBuffer();
  const sprites = {}, geometry = new Map();
  for (const [name, sprite] of Object.entries(layout.sprites)) {
    const cuts = slices(legacyRaw, layout.width, sprite.box, sprite.columns);
    if (!cuts.length) bad('EMPTY_SPRITE', name);
    sprites[name] = { box: sprite.box, slices: cuts };
    geometry.set(name, { width: sprite.box[2] / layout.pixelsPerUnit, height: sprite.box[3] / layout.pixelsPerUnit, semantics: 'optional-decoration' });
  }
  const outputs = new Map(), assets = [], canonicalByPixels = new Map(), composites = [];
  let shelfX = 3, shelfY = layout.height + 3, rowHeight = 0;
  for (const asset of [...source.assets].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    if (geometry.has(asset.id)) bad('DUPLICATE_ID', `asset shadows legacy sprite: ${asset.id}`);
    const bytes = readInput(root, asset.source, inputs), info = svgInfo(bytes, asset.source, asset.semantics === 'retained-flash');
    const pixelWidth = Math.ceil(info.viewBox[2] * asset.pixelsPerUnit), pixelHeight = Math.ceil(info.viewBox[3] * asset.pixelsPerUnit);
    if (pixelWidth > 8192 || pixelHeight > 8192 || pixelWidth * pixelHeight > 16 * 1024 * 1024) bad('ASSET_BUDGET', asset.id);
    const png = await sharp(bytes).resize(pixelWidth, pixelHeight, { fit: 'fill' }).png({ compressionLevel: 9 }).toBuffer();
    const rgba = await sharp(png).ensureAlpha().raw().toBuffer();
    if (!rgba.some((n, i) => i % 4 === 3 && n)) bad('EMPTY_SPRITE', asset.id);
    if (asset.columns > pixelWidth) bad('INVALID_NUMBER', `${asset.id}.columns exceeds raster width`);
    if (asset.topAnchors) checkMountPixels(asset, info.viewBox, rgba, pixelWidth, pixelHeight);
    const pixelSha256 = hash(Buffer.concat([Buffer.from(`${pixelWidth},${pixelHeight}:`), rgba]));
    // Semantics is part of the dedup key: a retained layer must never become active via an alias.
    const key = `${asset.semantics}:${pixelSha256}`;
    let canonical = canonicalByPixels.get(key), output;
    if (!canonical) {
      canonical = { id: asset.id };
      canonicalByPixels.set(key, canonical);
      if (asset.semantics === 'optional-decoration') {
        if (pixelWidth + 6 > width || pixelHeight + 6 > height) bad('ATLAS_BUDGET', asset.id);
        if (shelfX + pixelWidth + 3 > width) { shelfX = 3; shelfY += rowHeight + 6; rowHeight = 0; }
        if (shelfY + pixelHeight + 3 > height) bad('ATLAS_BUDGET', `${asset.id}: increase configured height within ${MAX_ATLAS}, or use a smaller authored asset`);
        canonical.box = [shelfX, shelfY, pixelWidth, pixelHeight];
        composites.push({ rgba, box: canonical.box }); shelfX += pixelWidth + 6; rowHeight = Math.max(rowHeight, pixelHeight);
      } else { canonical.output = `prepared/${asset.id}.png`; outputs.set(canonical.output, png); }
    }
    if (asset.semantics === 'optional-decoration') {
      const cuts = asset.columns ? slices(rgba, pixelWidth, [0, 0, pixelWidth, pixelHeight], asset.columns)
        : [[0, 0, pixelWidth, pixelHeight]];
      sprites[asset.id] = { box: canonical.box, slices: cuts };
    } else output = canonical.output;
    geometry.set(asset.id, { width: info.viewBox[2], height: info.viewBox[3], semantics: asset.semantics, anchors: asset.topAnchors });
    assets.push({ id: asset.id, source: asset.source, sourceSha256: hash(bytes), ...(asset.contentSha256 ? { contentSha256: asset.contentSha256 } : {}), viewBox: info.viewBox, pixelsPerUnit: asset.pixelsPerUnit, pixelWidth, pixelHeight, pixelSha256, pngSha256: hash(png), canonical: canonical.id, semantics: asset.semantics, ...(output ? { output } : {}) });
  }
  let atlasPng;
  if (!composites.length && width === layout.width && height === layout.height) atlasPng = legacyPng;
  else {
    // Shelves never overlap. Alpha compositing here would round-trip through
    // premultiplied RGB and alter translucent pixels in previously approved art.
    const atlas = Buffer.alloc(width * height * 4);
    const copy = (rgba, [x, y, w, h]) => {
      for (let row = 0; row < h; row++) {
        rgba.copy(atlas, ((y + row) * width + x) * 4, row * w * 4, (row + 1) * w * 4);
      }
    };
    copy(legacyRaw, [0, 0, layout.width, layout.height]);
    for (const { rgba, box } of composites) copy(rgba, box);
    atlasPng = await sharp(atlas, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
  }
  const atlasSha256 = hash(atlasPng);
  const profiles = source.profiles.map(profile => {
    if (profile.template !== 'static') {
      for (const sprite of TEMPLATE_SPRITES[profile.template]) if (!sprites[sprite]) bad('MISSING_TEMPLATE_SPRITE', `${profile.template}: ${sprite}`);
      return { id: profile.id, template: profile.template };
    }
    let quads = 0;
    const items = profile.items.map(item => {
      const g = geometry.get(item.asset); if (!g) bad('MISSING_ASSET', item.asset);
      if (g.semantics !== 'optional-decoration') bad('UNSUPPORTED_SEMANTICS', `${profile.id}: ${item.asset} remains Flash-owned`);
      const width = g.width * item.scale, height = g.height * item.scale, x = item.x + width / 2, y = item.y + height / 2;
      number(width, 0.001, 1600, `${profile.id}.width`); number(height, 0.001, 1600, `${profile.id}.height`);
      number(x, -1000000, 1000000, `${profile.id}.x`); number(y, -1000000, 1000000, `${profile.id}.y`);
      if (g.anchors) {
        const worstTop = checkMountPosition(item, y, height, margin);
        mounts.push({ profile: profile.id, layer: item.layer, asset: item.asset, anchors: g.anchors, margin, worstTop });
      }
      quads += sprites[item.asset].slices.length;
      return { sprite: item.asset, x, y, width, height, parallaxX: item.parallaxX, parallaxY: item.parallaxY, layer: item.layer };
    });
    if (quads > 512) bad('QUAD_BUDGET', profile.id);
    return { id: profile.id, template: 'static', items };
  });
  const actual = loadConsumers(root, source, inputs), swfs = new Map(), retained = [];
  const declared = source.retained.flatMap(entry => entry.consumers.map(c => JSON.stringify([c.route, c.map, c.url])));
  unique(declared, key => key, 'retained consumer ownership');
  const declaredSet = new Set(declared);
  for (const key of actual.keys()) if (!declaredSet.has(key)) bad('UNDECLARED_CONSUMER', key);
  for (const entry of source.retained) {
    const asset = assets.find(a => a.id === entry.asset);
    if (!asset) bad('MISSING_ASSET', entry.asset);
    if (asset.semantics !== 'retained-flash') bad('INVALID_RETAINED_ASSET', entry.asset);
    const consumers = [];
    for (const consumer of entry.consumers) {
      const match = actual.get(JSON.stringify([consumer.route, consumer.map, consumer.url]));
      if (!match || match.role !== 'foreground' || consumer.parent !== 'gameworld.效果' || ['x', 'y', 'scale'].some(k => typeof match[k] !== 'number' || Math.abs(match[k] - consumer[k]) > 0.0002)) bad('CONSUMER_DRIFT', `${consumer.route}/${consumer.map}: ${consumer.url}`);
      if (Math.abs(match.width - asset.viewBox[2] * consumer.scale) > 0.001 || Math.abs(match.height - asset.viewBox[3] * consumer.scale) > 0.001) bad('CONSUMER_BOUNDS_DRIFT', `${consumer.route}/${consumer.map}`);
      if (!swfs.has(consumer.url)) swfs.set(consumer.url, { path: consumer.url, ...swfContentDigest(readInput(root, consumer.url, inputs), consumer.url) });
      const digest = swfs.get(consumer.url).contentSha256;
      if (digest !== asset.contentSha256) bad('RETAINED_CONTENT_DRIFT', `${consumer.url}: ${digest} differs from ${asset.id} (${asset.contentSha256})`);
      consumers.push({ ...consumer, source: match.file, width: match.width, height: match.height, ...(match.sourceDepth !== undefined ? { sourceDepth: match.sourceDepth } : {}) });
    }
    retained.push({ ...entry, consumers, decision: 'retain-flash', nativeActive: false, preparedAsset: asset.output });
  }
  // A declared retained source must have an explicit reason and actual consumer closure.
  for (const asset of assets) if (asset.semantics === 'retained-flash' && !retained.some(r => r.asset === asset.id)) bad('UNUSED_RETAINED_ASSET', asset.id);
  const catalog = { version: 1, atlasSha256, profiles, rooms: roomConsumers.consumers.map(({ source, ...room }) => room) };
  const atlasJson = json({ version: 1, width, height, sha256: atlasSha256, sprites });
  const catalogJson = json(catalog);
  if (atlasPng.length > 4194304) bad('ATLAS_FILE_BUDGET', `${atlasPng.length} > 4194304 bytes`);
  if (atlasJson.length > 131072) bad('ATLAS_MANIFEST_BUDGET', `${atlasJson.length} > 131072 bytes`);
  if (catalogJson.length > 1048576) bad('CATALOG_BUDGET', `${catalogJson.length} > 1048576 bytes`);
  outputs.set('atlas.png', atlasPng);
  outputs.set('atlas.json', atlasJson);
  outputs.set('catalog.json', catalogJson);
  const sourceGroups = new Map();
  for (const swf of swfs.values()) { const group = sourceGroups.get(swf.contentSha256) || []; group.push(swf.path); sourceGroups.set(swf.contentSha256, group); }
  const migration = {
    version: 1, pipeline: PIPELINE, scope: 'All foreground-role entries inside declared consumerSources, plus registered direct GameStage bindings discovered under data/stages and manifest assets; not a repository-wide migration approval.',
    generator: { textEol: 'LF', sharp: sharp.versions.sharp, libvips: sharp.versions.vips, librsvg: sharp.versions.rsvg, sources: ['tools/map-foreground/build.cjs', 'tools/map-foreground/pipeline.cjs', 'tools/fontctl/lib/xml.js'].map(file => ({ path: file, sha256: hash(canonicalBytes(path.resolve(__dirname, '../..', file))) })) },
    inputs: [...inputs.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    atlas: { width, height, sha256: atlasSha256, rgbaBytes: width * height * 4, sprites: Object.keys(sprites).length, legacyPngSha256: hash(legacyPng) },
    roomConsumers, mounts, assets, retained, swfs: [...swfs.values()], swfContentGroups: [...sourceGroups].map(([contentSha256, paths]) => ({ contentSha256, paths })),
    allowed: { semantics: ['optional-decoration'], templates: [...TEMPLATES], exactFrameRequired: true, maxQuads: 512, maxAtlasDimension: MAX_ATLAS },
    excluded: retained.map(r => ({ id: r.id, semantics: r.semantics, reason: r.reason, decision: r.decision })),
    unverified: ['Windows WGC exact-frame presentation', 'CS6/native Flash pixel equivalence', 'Occlusion against retained Flash pixels', 'Source-frame CPU and foreground GPU performance'],
    outputs: [...outputs].map(([file, bytes]) => ({ path: file, sha256: hash(bytes), bytes: bytes.length })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  };
  outputs.set('migration.json', json(migration));
  return { source, outputs, migration, catalog };
}
function compareOutputs(result, out, batch) {
  let allowed;
  if (batch) {
    const names = new Set(batch);
    for (const name of names) if (!result.migration.assets.some(a => a.id === name && a.semantics === 'retained-flash')) bad('INVALID_BATCH', `${name}: batches select retained preparations only`);
    allowed = new Set(result.migration.assets.filter(a => names.has(a.id)).map(a => a.output));
  }
  const changes = [];
  for (const [file, bytes] of result.outputs) {
    if (allowed && !allowed.has(file)) continue;
    const filename = path.join(out, file);
    if (!fs.existsSync(filename)) changes.push({ path: file, action: 'create' });
    else if (!canonicalBytes(filename).equals(bytes)) changes.push({ path: file, action: 'update' });
  }
  if (!batch && fs.existsSync(path.join(out, 'prepared'))) {
    let old;
    try { old = JSON.parse(fs.readFileSync(path.join(out, 'migration.json'), 'utf8')); } catch { old = null; }
    const previouslyOwned = new Map(old?.pipeline === PIPELINE && Array.isArray(old.outputs) ? old.outputs.filter(x => /^prepared\/[A-Za-z0-9._-]+\.png$/.test(x.path)).map(x => [x.path, x.sha256]) : []);
    for (const file of fs.readdirSync(path.join(out, 'prepared')).sort()) {
      const rel = `prepared/${file}`;
      if (!result.outputs.has(rel)) {
        if (!previouslyOwned.has(rel)) bad('UNTRACKED_DERIVED', rel);
        if (previouslyOwned.get(rel) !== hash(fs.readFileSync(path.join(out, rel)))) bad('MODIFIED_DERIVED', rel);
        changes.push({ path: rel, action: 'delete' });
      }
    }
  }
  return changes;
}
function writeOutputs(result, out, changes) {
  for (const change of changes) {
    const filename = path.join(out, change.path);
    if (change.action === 'delete') { fs.unlinkSync(filename); continue; }
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename + '.tmp', result.outputs.get(change.path));
    fs.renameSync(filename + '.tmp', filename);
  }
}
module.exports = { build, compareOutputs, writeOutputs, validateSource, svgInfo, swfContentDigest, ForegroundError, hash, json };
