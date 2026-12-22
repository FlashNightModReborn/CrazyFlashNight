'use strict';

// Read-only admission for the isolated, same-display-list cache experiment.
// It never rasterizes artwork, writes a SWF, or grants native overlay ownership.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { parseXml } = require('../../fontctl/lib/xml.js');
const CONFIG = 'data/environment/foreground/retained-cache.json';
function fail(code, detail) { throw new Error(`${code}: ${detail}`); }
function hash(b) { return crypto.createHash('sha256').update(b).digest('hex'); }
function bytes(root, file) {
  if (typeof file !== 'string' || file.includes('..') || path.isAbsolute(file) || file.includes('\\')) fail('SOURCE_PATH', String(file));
  const p = path.join(root, file);
  if (!fs.existsSync(p)) fail('SOURCE_MISSING', file);
  return fs.readFileSync(p);
}
function canonical(root, file) { return Buffer.from(bytes(root, file).toString('utf8').replace(/\r\n/g, '\n')); }
function keys(row, allowed, where) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) fail('OBJECT', where);
  for (const k of Object.keys(row)) if (!allowed.includes(k)) fail('UNKNOWN_FIELD', `${where}.${k}`);
}
function text(v, where) { if (typeof v !== 'string' || !v.length || v.length > 512) fail('TEXT', where); }
function digest(v, where) { if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) fail('DIGEST', where); }
function vector(v, n, where) { if (!Array.isArray(v) || v.length !== n || v.some(x => typeof x !== 'number' || !Number.isFinite(x))) fail('VECTOR', where); }
function schema(config) {
  keys(config, ['schema', 'defaultEnabled', 'mode', 'assets', 'consumers'], 'config');
  if (config.schema !== 'cfn-retained-cache.v1' || config.defaultEnabled !== false || config.mode !== 'same-layer-cache') fail('MODE', 'only default-off same-layer candidates are admitted');
  if (!Array.isArray(config.assets) || !config.assets.length || config.assets.length > 32 || !Array.isArray(config.consumers) || !config.consumers.length || config.consumers.length > 64) fail('BUDGET', 'asset/consumer count');
  const assets = new Map(), consumers = new Set(), identities = new Set();
  for (const a of config.assets) {
    keys(a, ['id', 'semantics', 'vectorOnly', 'frames', 'sourceKind', 'source', 'sourceSha256', 'closure', 'swfContentSha256'], 'asset');
    text(a.id, 'asset.id'); text(a.source, a.id); digest(a.sourceSha256, a.id);
    if (assets.has(a.id)) fail('DUPLICATE_ASSET', a.id);
    if (a.semantics !== 'fixed-occlusion' || a.vectorOnly !== true || a.frames !== 1 || !['svg', 'xfl-symbol'].includes(a.sourceKind)) fail('SEMANTICS', a.id);
    if (!Array.isArray(a.closure) || a.closure.length > 1024) fail('CLOSURE', a.id);
    const paths = new Set();
    for (const s of a.closure) {
      keys(s, ['path', 'sha256'], a.id); text(s.path, a.id); digest(s.sha256, s.path);
      if (paths.has(s.path)) fail('DUPLICATE_SOURCE', s.path); paths.add(s.path);
    }
    if (a.sourceKind === 'svg') digest(a.swfContentSha256, a.id);
    else if (a.swfContentSha256 !== undefined) fail('SEMANTICS', `${a.id}: no SWF content claim for an authored child`);
    assets.set(a.id, a);
  }
  for (const c of config.consumers) {
    if (!c || typeof c !== 'object') fail('OBJECT', 'consumer');
    const base = ['id', 'asset', 'scope', 'matrix'];
    keys(c, base.concat(c.scope === 'cf6-layer' ? ['route', 'map', 'layerId', 'url', 'sourceDepth', 'holder'] : ['scene', 'instance', 'policy', 'declarationEvidence']), 'consumer');
    text(c.id, 'consumer.id'); text(c.asset, c.id);
    if (!assets.has(c.asset)) fail('UNKNOWN_ASSET', c.id);
    if (consumers.has(c.id)) fail('DUPLICATE_CONSUMER', c.id); consumers.add(c.id);
    vector(c.matrix, 6, c.id);
    if (!(c.matrix[0] > 0 && c.matrix[0] < 4) || c.matrix[1] !== 0 || c.matrix[2] !== 0 || c.matrix[0] !== c.matrix[3]) fail('MATRIX', c.id);
    let identity;
    if (c.scope === 'cf6-layer') {
      ['route', 'map', 'layerId', 'url'].forEach(k => text(c[k], `${c.id}.${k}`));
      vector(c.holder, 2, c.id);
      if (!['historical', 'type61'].includes(c.route) || c.layerId !== 'foreground' || !c.url.startsWith('flashswf/backgrounds/cf6/') || !c.url.endsWith('.swf') || c.url.includes('..') || !Number.isInteger(c.sourceDepth) || assets.get(c.asset).sourceKind !== 'svg') fail('CF6_IDENTITY', c.id);
      identity = `cf6|${c.route}|${c.map}|${c.layerId}|${c.url}`;
    } else if (c.scope === 'authored') {
      ['scene', 'instance'].forEach(k => text(c[k], `${c.id}.${k}`));
      if (c.policy !== 'Foreground' || assets.get(c.asset).sourceKind !== 'xfl-symbol') fail('DEPTH_AUTHORITY', c.id);
      keys(c.declarationEvidence, ['path', 'sha256', 'statement'], c.id);
      text(c.declarationEvidence.path, c.id); digest(c.declarationEvidence.sha256, c.id); text(c.declarationEvidence.statement, c.id);
      identity = `authored|${c.scene}|${c.instance}`;
    } else fail('SCOPE', c.id);
    if (identities.has(identity)) fail('DUPLICATE_IDENTITY', identity); identities.add(identity);
  }
  return assets;
}

// Same normalization as the existing foreground pipeline: omit only top-level Metadata.
function swfDigest(b, file) {
  if (b.length < 16 || !['CWS', 'FWS'].includes(b.toString('ascii', 0, 3))) fail('SWF', file);
  const body = b[0] === 67 ? zlib.inflateSync(b.subarray(8)) : b.subarray(8);
  if (body.length + 8 !== b.readUInt32LE(4)) fail('SWF_LENGTH', file);
  const nbits = body[0] >> 3, first = Math.ceil((5 + 4 * nbits) / 8) + 4;
  const parts = [body.subarray(0, first)];
  let pos = first, end = false;
  while (pos + 2 <= body.length) {
    const start = pos, tag = body.readUInt16LE(pos); pos += 2;
    const code = tag >> 6; let size = tag & 63;
    if (size === 63) { if (pos + 4 > body.length) fail('SWF_TAG', file); size = body.readUInt32LE(pos); pos += 4; }
    if (pos + size > body.length) fail('SWF_TAG', file);
    pos += size;
    if (code !== 77) parts.push(body.subarray(start, pos));
    if (code === 0) { end = true; break; }
  }
  if (!end || pos !== body.length) fail('SWF_END', file);
  return hash(Buffer.concat(parts));
}
function xml(root, file) {
  // The strict shared parser does not interpret XFL namespaces or ActionScript.
  // Namespace declarations carry no geometry; scripts are independently checked
  // from the untouched source before this geometry-only projection is parsed.
  const projection = canonical(root, file).toString('utf8')
    .replace(/\sxmlns(?::[A-Za-z0-9_-]+)?="[^"]*"/g, '')
    .replace(/<Actionscript\b[^>]*>[\s\S]*?<\/Actionscript>/g, '');
  return parseXml(projection, file);
}
function descendants(node, name) {
  const out = [], stack = [node];
  while (stack.length) { const n = stack.pop(); if (n.name === name) out.push(n); for (const c of n.children || []) if (typeof c === 'object') stack.push(c); }
  return out;
}
function checkVectorXml(root, file) {
  const source = canonical(root, file).toString('utf8');
  if (/<(?:DOMBitmap\w*|BitmapFill|DOMVideoInstance|DOMComponentInstance|DOMButtonInstance|DOMTLFText|DOMDynamicText)\b|<Actionscript\b|<script\b|blendMode="(?!normal")|<filters\b/i.test(source)) fail('NON_STATIC_VECTOR', file);
  const doc = xml(root, file);
  for (const f of descendants(doc, 'DOMFrame')) if (Number(f.attributes.index || 0) !== 0 || Number(f.attributes.duration || 1) !== 1 || f.attributes.tweenType) fail('ANIMATED_SOURCE', file);
  return doc;
}
function validate(root, config) {
  const assets = schema(config), audited = [];
  for (const a of assets.values()) {
    if (hash(canonical(root, a.source)) !== a.sourceSha256) fail('SOURCE_DRIFT', a.source);
    for (const s of a.closure) if (hash(canonical(root, s.path)) !== s.sha256) fail('SOURCE_DRIFT', s.path);
    if (a.sourceKind === 'svg') {
      const svg = canonical(root, a.source).toString('utf8');
      if (/<(?:image|foreignObject|script|filter|animate\w*|set)\b|(?:href|xlink:href)\s*=\s*["'](?!#)/i.test(svg)) fail('NON_VECTOR_SOURCE', a.source);
    } else {
      const prefix = a.source.slice(0, a.source.indexOf('/LIBRARY/') + 9);
      if (!prefix.endsWith('/LIBRARY/')) fail('SOURCE_PATH', a.source);
      const expected = new Set([a.source, ...a.closure.map(s => s.path)]), seen = new Set(), queue = [a.source];
      while (queue.length) {
        const file = queue.pop(); if (seen.has(file)) continue; seen.add(file);
        if (!expected.has(file)) fail('UNLOCKED_SOURCE', file);
        const doc = checkVectorXml(root, file);
        for (const s of descendants(doc, 'DOMSymbolInstance')) queue.push(prefix + s.attributes.libraryItemName + '.xml');
      }
      if (seen.size !== expected.size) fail('UNUSED_SOURCE_LOCK', a.id);
    }
    audited.push(a.id);
  }
  const routes = new Map();
  for (const c of config.consumers) {
    if (c.scope === 'cf6-layer') {
      const routePath = `data/stages/books/${c.route === 'historical' ? 'cf6-sting' : 'cf6-type61'}.runtime.json`;
      if (!routes.has(routePath)) routes.set(routePath, JSON.parse(canonical(root, routePath)));
      const maps = routes.get(routePath).maps.filter(m => m.id === c.map);
      const layers = maps.length === 1 ? maps[0].mechanism.layers.filter(l => l.id === c.layerId && l.url === c.url) : [];
      if (layers.length !== 1 || layers[0].role !== 'foreground' || layers[0].depth !== c.sourceDepth) fail('CONSUMER_DRIFT', c.id);
      const s = layers[0], m = maps[0].mechanism;
      if (Object.keys(s).some(k => !['id', 'role', 'url', 'x', 'y', 'width', 'height', 'depth'].includes(k))) fail('UNSUPPORTED_SEMANTICS', c.id);
      if ([s.x, s.y, m.assetScale].some(v => typeof v !== 'number' || !Number.isFinite(v))
          || Math.abs(s.x - c.holder[0]) > 0.0002 || Math.abs(s.y - c.holder[1]) > 0.0002 || Math.abs(m.assetScale - c.matrix[0]) > 0.000001 || c.matrix[4] !== 0 || c.matrix[5] !== 0) fail('MATRIX_DRIFT', c.id);
      if (swfDigest(bytes(root, c.url), c.url) !== assets.get(c.asset).swfContentSha256) fail('SWF_DRIFT', c.url);
    } else {
      const file = `flashswf/levels/${c.scene}/LIBRARY/${c.scene}.xml`, raw = canonical(root, file).toString('utf8'), doc = xml(root, file);
      const instances = descendants(doc, 'DOMSymbolInstance').filter(n => n.attributes.name === c.instance);
      if (instances.length !== 1) fail('INSTANCE_IDENTITY', c.id);
      const source = assets.get(c.asset).source, symbol = source.split('/LIBRARY/')[1].slice(0, -4);
      if (instances[0].attributes.libraryItemName !== symbol) fail('SYMBOL_DRIFT', c.id);
      const matrix = descendants(instances[0], 'Matrix')[0]?.attributes || {};
      const actual = ['a', 'b', 'c', 'd', 'tx', 'ty'].map((k, i) => Number(matrix[k] ?? (i === 0 || i === 3 ? 1 : 0)));
      if (actual.some((v, i) => !Number.isFinite(v) || Math.abs(v - c.matrix[i]) > 0.000001)) fail('MATRIX_DRIFT', c.id);
      const e = c.declarationEvidence;
      if (e.path !== file || hash(canonical(root, e.path)) !== e.sha256) fail('DECLARATION_DRIFT', c.id);
      // Evidence is an exact reviewed statement, not executable injected code.
      // The live runtime additionally requires BOTH the actual declaration and
      // the finalized depth owner's policy. A source name never grants ownership.
      const code = raw.match(/<script><!\[CDATA\[([\s\S]*?)\]\]><\/script>/g)?.join('\n') || '';
      const uncommented = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      if (uncommented.split(e.statement).length !== 2 || !e.statement.includes(`this.${c.instance}`)
          || !e.statement.includes('"Foreground"')) fail('DEPTH_AUTHORITY', c.id);
    }
  }
  return { schema: 'cfn-retained-cache-check.v1', mode: config.mode, defaultEnabled: false, assets: audited.length, consumers: config.consumers.length, activeTakeovers: 0, nativeTakeovers: 0, unverified: ['CS6 compilation', 'AVM1 cache allocation and invalidation', 'Windows/WGC pixels', 'source-frame performance'] };
}
if (require.main === module) {
  const args = process.argv.slice(2); let root = path.resolve(__dirname, '../../..'), file = CONFIG;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root') root = path.resolve(args[++i]);
    else if (args[i] === '--config') file = args[++i];
    else if (args[i] !== '--check') fail('ARGUMENT', args[i]);
  }
  try { console.log(JSON.stringify(validate(root, JSON.parse(canonical(root, file))), null, 2)); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports = { schema, validate, hash, canonical, swfDigest, CONFIG };
