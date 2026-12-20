#!/usr/bin/env node
'use strict';
// A conservative whole-file shape/BOM preflight, not an AS2 compiler. Types are
// erased only at declarations: object values and ternary operands stay intact.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const BASELINE = '4ff9a888bc7e861e2417440c0b3d43a4e13ebe4d';
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const IDENT = '[$_\\p{ID_Start}][$_\\p{ID_Continue}]*';
const TYPE = IDENT + '(?:\\s*\\.\\s*' + IDENT + ')*';
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const blank = value => value.replace(/[^\r\n]/g, ' ');

function maskLiterals(source) {
  return source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, blank);
}
function edit(source, changes) {
  for (const row of changes.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, row.start) + row.value + source.slice(row.end);
  }
  return source;
}
function replaceCode(source, pattern, replacement) {
  const mask = maskLiterals(source), changes = [];
  for (const match of mask.matchAll(pattern)) {
    changes.push({start:match.index, end:match.index + match[0].length,
      value:replacement(match, source.slice(match.index, match.index + match[0].length))});
  }
  return edit(source, changes);
}
function topLevelParts(mask, from, stopAtSemicolon) {
  const parts = [], depth = { '(':0, '[':0, '{':0 }, close = { ')':'(', ']':'[', '}':'{' };
  let start = from;
  for (let i = from; i < mask.length; i++) {
    const ch = mask[i], top = !depth['('] && !depth['['] && !depth['{'];
    if (top && (ch === ';' || ch === ')' || ch === '}')) {
      parts.push([start, i]); return {parts, end:i, terminated:ch === ';'};
    }
    if (top && ch === ',') { parts.push([start, i]); start = i + 1; }
    if (Object.hasOwn(depth, ch)) depth[ch]++;
    else if (close[ch]) depth[close[ch]]--;
  }
  if (stopAtSemicolon) throw new Error('AS2 shape bridge: unterminated member declaration');
  parts.push([start, mask.length]); return {parts, end:mask.length, terminated:false};
}
function eraseDeclaredTypes(source) {
  const mask = maskLiterals(source), changes = new Map(), types = new Set();
  const annotation = new RegExp('^\\s*(:\\s*(' + TYPE + '))', 'u');
  function at(position) {
    const found = annotation.exec(mask.slice(position));
    if (!found) return;
    const start = position + found[0].indexOf(':');
    const end = position + found[0].length;
    changes.set(start, {start, end, value:blank(source.slice(start, end))});
    types.add(found[2].replace(/\s/g, ''));
  }
  // The only top-level commas in an AS2 var statement separate declarators.
  // Nested initializers/functions are skipped, not rewritten as declarations.
  for (const match of mask.matchAll(new RegExp('\\bvar\\s+(' + IDENT + ')', 'gu'))) {
    const from = match.index + match[0].lastIndexOf(match[1]);
    for (const [start, end] of topLevelParts(mask, from, false).parts) {
      const name = new RegExp('^\\s*' + IDENT, 'u').exec(mask.slice(start, end));
      if (name) at(start + name[0].length);
    }
  }
  for (const match of mask.matchAll(new RegExp('\\bfunction(?:\\s+(?:get|set))?(?:\\s+' + IDENT + ')?\\s*\\(', 'gu'))) {
    const open = match.index + match[0].lastIndexOf('(');
    let depth = 1, close = open + 1;
    for (; close < mask.length && depth; close++) {
      if (mask[close] === '(') depth++;
      else if (mask[close] === ')') depth--;
    }
    if (depth) throw new Error('AS2 shape bridge: unterminated function parameter list');
    const parameters = mask.slice(open + 1, close - 1);
    for (const parameter of parameters.matchAll(new RegExp('(?:^|,)\\s*' + IDENT, 'gu'))) {
      at(open + 1 + parameter.index + parameter[0].length);
    }
    at(close);
  }
  for (const match of mask.matchAll(new RegExp('\\bcatch\\s*\\(\\s*' + IDENT, 'gu'))) {
    at(match.index + match[0].length);
  }
  return {source:edit(source, [...changes.values()]), annotations:changes.size, types:[...types].sort()};
}
function shape(source) {
  const erased = eraseDeclaredTypes(source);
  let text = replaceCode(erased.source, /^[ \t]*import\s+[^;\r\n]+;[ \t]*/gm, m => blank(m[0]));
  text = replaceCode(text, new RegExp('\\bclass\\s+(' + TYPE + ')', 'gu'), m => 'class ' + m[1].split('.').at(-1).trim());
  // Flash also accepts the legacy infix operator "or". Keep literal text
  // and comments intact when projecting an expression for the JS parser.
  text = replaceCode(text, /(?<=\s)or(?=\s)/g, () => '||');
  const mask = maskLiterals(text), fields = [];
  for (const match of mask.matchAll(/\b(?:public|private)\s+(static\s+)?var\s+/g)) {
    const from = match.index + match[0].length, split = topLevelParts(mask, from, true);
    if (!split.terminated) throw new Error('AS2 shape bridge: member declaration lacks semicolon');
    fields.push({start:match.index, end:split.end + 1, value:split.parts.map(([start, end]) =>
      (match[1] ? 'static ' : '') + text.slice(start, end).trim() + ';').join('\n')});
  }
  text = edit(text, fields);
  text = replaceCode(text, /\b(?:public|private)\s+(static\s+)?function\s+/g, m => m[1] ? 'static ' : '');
  return {source:text, annotations:erased.annotations, types:erased.types};
}
function readSource(file) {
  const bytes = fs.readFileSync(file);
  return {bytes, bom:bytes.subarray(0, 3).equals(BOM),
    text:new TextDecoder('utf-8', {fatal:true}).decode(bytes).replace(/^\uFEFF/, '')};
}
function expandIncludes(source, dependencies, stack = []) {
  const changes = [], mask = maskLiterals(source);
  for (const match of mask.matchAll(/^[ \t]*#include[^\r\n]*/gm)) {
    const directive = source.slice(match.index, match.index + match[0].length);
    const parsed = /^\s*#include\s+["'](\.\.\/macros\/[^"']+)["']\s*;?\s*$/.exec(directive);
    if (!parsed) throw new Error('AS2 shape bridge: include base not explicitly supported: ' + directive.trim());
    const file = path.resolve(ROOT, 'scripts/asLoader', parsed[1]);
    const macroRoot = path.join(ROOT, 'scripts/macros') + path.sep;
    if (!file.startsWith(macroRoot) || stack.includes(file)) throw new Error('Unsafe or cyclic macro include: ' + parsed[1]);
    const read = readSource(file), relative = path.relative(ROOT, file).split(path.sep).join('/');
    dependencies.set(relative, {path:relative, sha256:sha256(read.bytes), bom:read.bom});
    if (!read.bom) throw new Error('Missing UTF-8 BOM in included AS2: ' + relative);
    changes.push({start:match.index, end:match.index + match[0].length,
      value:expandIncludes(read.text, dependencies, [...stack, file])});
  }
  const expanded = edit(source, changes);
  if (/^[ \t]*#include\b/m.test(maskLiterals(expanded))) throw new Error('Unresolved AS2 include');
  return expanded;
}
function bridgeSelfTest() {
  let checks = 0;
  const sample = 'import demo.SomeClass;\nclass demo.Probe {\n' +
    'private static var a:MovieClipLoader, b:flash.geom.Matrix;\n' +
    'public static function run(owner:SomeClass, flag:Boolean):Object {\n' +
    'var left:Number=1,right:MovieClipLoader=null;\n' +
    'var result:Object={contain:SomeClass.singleContain, direct:SomeClass, label:"x:Number"};\n' +
    'try { left++; } catch(error:Error) { left--; }\n' +
    'return flag ? left : SomeClass;\n}\n}';
  const result = shape(sample);
  for (const value of ['contain:SomeClass.singleContain', 'direct:SomeClass', 'label:"x:Number"', 'flag ? left : SomeClass']) {
    assert.ok(result.source.includes(value), 'expression changed by bridge: ' + value); checks++;
  }
  assert.deepEqual(result.types, ['Boolean','Error','MovieClipLoader','Number','Object','SomeClass','flash.geom.Matrix']); checks++;
  new vm.Script(result.source); checks++;
  assert.throws(() => new vm.Script(shape(sample + '\n}').source), SyntaxError); checks++;
  assert.equal(shape('// var a:MissingType;\nvar 文本:String="var b:Number";').types.join(','), 'String'); checks++;
  assert.equal(shape('a or b or !c; // a or b\n"or or or";').source,
    'a || b || !c; // a or b\n"or or or";'); checks++;
  return checks;
}
function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) { console.log('Usage: node tools/fire-cadence/syntax-check.js [--self-test]\nChecks changed/new AS2 from frozen baseline; never compiles or runs AS2.'); return; }
  if (args.some(arg => arg !== '--self-test')) throw new Error('Unknown option; use --help');
  const selfChecks = bridgeSelfTest();
  if (args.includes('--self-test')) { console.log(JSON.stringify({suite:'as2-shape-bridge-self-test', passed:true, checks:selfChecks})); return; }
  const git = args => cp.execFileSync('git', args, {cwd:ROOT, encoding:'utf8', maxBuffer:32 * 1024 * 1024}).split('\0').filter(Boolean);
  const changed = [...new Set([...git(['diff','--name-only','-z',BASELINE]), ...git(['ls-files','--others','--exclude-standard','-z'])])].filter(file => /\.as$/i.test(file)).sort();
  const rows = [], deleted = [];
  for (const relative of changed) {
    const file = path.join(ROOT, relative);
    if (!fs.existsSync(file)) { deleted.push(relative); continue; }
    const row = {path:relative, bom:false, shape:false}, dependencies = new Map();
    try {
      const read = readSource(file); row.sha256 = sha256(read.bytes); row.bytes = read.bytes.length; row.bom = read.bom;
      if (!read.bom) throw new Error('Missing AS2 UTF-8 BOM');
      const translated = shape(expandIncludes(read.text, dependencies));
      row.erasedAnnotations = translated.annotations; row.declaredTypes = translated.types;
      new vm.Script(translated.source, {filename:relative + ' (type-erased JS shape only)'});
      row.shape = true;
    } catch (error) {
      row.failureKind = row.bom ? 'source-or-bridge-shape-unresolved' : 'encoding-or-bom';
      row.error = error.stack || String(error);
    }
    row.includes = [...dependencies.values()]; rows.push(row);
  }
  const failed = rows.filter(row => !row.bom || !row.shape).length;
  console.log(JSON.stringify({suite:'changed-as2-shape-and-bom', baseline:BASELINE, passed:failed === 0,
    files:rows.length, failed, deleted, bridgeSelfChecks:selfChecks, rows,
    evidence:'UTF-8 BOM and declaration-type-erased whole-file JavaScript parse. A shape failure can be AS2 source or bridge syntax; it is not a CS6 compiler verdict.',
    limits:['No classpath/type resolution, CS6 compilation, SWF generation or AVM1 execution.',
      'Only the existing scripts/asLoader-relative ../macros includes have an explicit resolution contract.']}, null, 2));
  if (failed) process.exitCode = 1;
}
if (require.main === module) main();
module.exports = {shape, eraseDeclaredTypes, bridgeSelfTest};
