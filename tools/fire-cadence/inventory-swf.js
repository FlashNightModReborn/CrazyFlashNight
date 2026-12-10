#!/usr/bin/env node
'use strict';
// Non-executing evidence only: class/function definitions and UTF-8 byte strings.
// Neither a matching string nor a defined function proves a reachable call.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {parseSwf} = require('../swf-metadata');
const args = process.argv.slice(2);
function option(name, fallback) {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  if (!args[at + 1] || args[at + 1].startsWith('--')) throw new Error(name + ' requires a path');
  return args[at + 1];
}
if (!args.includes('--output')) throw new Error('Usage: node tools/fire-cadence/inventory-swf.js --output <evidence-directory> [--repo <repository>]');
const repo = path.resolve(option('--repo', path.resolve(__dirname, '../..')));
const output = path.resolve(option('--output'));
const baseline = execFileSync('git', ['rev-parse', 'HEAD'], {cwd:repo, encoding:'utf8'}).trim();
const paths = execFileSync('git', ['ls-tree', '-r', '--name-only', '-z', 'HEAD'], {cwd:repo, encoding:'utf8', maxBuffer:64*1024*1024})
  .split('\0').filter(p => /\.swf$/i.test(p)).sort();
const terms = ['ShootCore','ShootInitCore','WeaponFireCore','EnhancedCooldownWheel','CooldownWheel',
  'WeaponSpreadRuntime','WeaponAmmoRuntime','LongGunSubWeaponCore','EnemyDualGunService',
  'interval','射击速度','发射间隔毫秒','发射计划帧数','__pendingFireInterval','_lastShotTimes','armRateLimit',
  'keepshooting','_semiLock_','_gunslingerChain_','fillrate','每帧补弹数','setInterval',
  '子弹区域shoot','子弹区域shoot传递','发射技能枪弹','初始化并开始射击','手枪射击间隔帧',
  'gameFrame','gameFrameAdvanced','XM214','M134'];
const buffers = terms.map(term => ({term, bytes:Buffer.from(term, 'utf8')}));
const relevantName = /(?:shoot|fire|cadence|cooldown|weapon|recoil|xm214|m134|射击|发射|联弹|换弹|暖机|枪)/i;
const rows = [], missing = [], errors = [];
const counts = Object.fromEntries(terms.map(term => [term, {files:0, occurrences:0}]));
for (const relative of paths) {
  const full = path.join(repo, relative);
  if (!fs.existsSync(full)) { missing.push(relative); continue; }
  const raw = fs.readFileSync(full);
  const signature = raw.toString('ascii',0,3);
  const row = {path:relative, bytes:raw.length, sha256:crypto.createHash('sha256').update(raw).digest('hex'), signature};
  rows.push(row);
  if (signature !== 'FWS' && signature !== 'CWS') {
    row.status = 'unsupported-or-non-swf';
    row.note = relative === 'flashswf/gk-1-s.swf' ? 'Known historical UTF-16 configuration; body deliberately omitted.' : 'Not parsed or searched; no runtime inference.';
    continue;
  }
  let body;
  try {
    body = signature === 'FWS' ? raw.subarray(8) : zlib.inflateSync(raw.subarray(8));
    const rectBytes = Math.ceil((5 + (body[0] >> 3) * 4) / 8);
    if (body.length < rectBytes + 4) throw new Error('Truncated frame header');
    row.swfVersion = raw[3];
    row.declaredUncompressedBytes = raw.readUInt32LE(4);
    row.frameRate = body.readUInt16LE(rectBytes) / 256;
    row.frameCount = body.readUInt16LE(rectBytes + 2);
    row.stringMatches = [];
    for (const {term,bytes} of buffers) {
      let offset=0, count=0, offsets=[];
      while ((offset=body.indexOf(bytes, offset)) !== -1) {
        count++;
        if (offsets.length < 16) offsets.push(offset);
        offset += bytes.length;
      }
      if (count) {
        row.stringMatches.push({term,count,firstOffsetsInUncompressedBody:offsets,offsetsTruncated:count>offsets.length});
        counts[term].files++; counts[term].occurrences += count;
      }
    }
    const metadata = parseSwf(raw);
    row.parserVersion = metadata.parserVersion;
    row.classes = metadata.classes;
    row.imports = metadata.imports;
    row.functionDefinitionCount = metadata.functions.length;
    row.relevantFunctionDefinitions = metadata.functions.filter(f => relevantName.test(f.name));
    row.status = 'parsed';
  } catch (error) {
    row.status = 'parse-error';
    row.error = error.message;
    errors.push({path:relative,error:error.message});
  }
}
const summary = {schema:'cfn-fire-cadence-swf-static.v1',baseline,
  trackedSwf:paths.length,materializedSwf:rows.length,missingSwf:missing.length,
  parsed:rows.filter(r=>r.status==='parsed').length,parseErrors:errors.length,
  unsupportedOrNonSwf:rows.filter(r=>r.status==='unsupported-or-non-swf').length,
  filesWithMatches:rows.filter(r=>r.stringMatches && r.stringMatches.length).length,
  functionDefinitions:rows.reduce((n,r)=>n+(r.functionDefinitionCount||0),0),
  relevantFunctionDefinitions:rows.reduce((n,r)=>n+(r.relevantFunctionDefinitions||[]).length,0),
  terms:counts,errors,limits:[
    'SWF bytes are frozen repository assets, not rebuilt candidate artifacts.',
    'UTF-8 substring occurrences can be constant-pool, property, debug, dead code or non-action data.',
    'swf-metadata resolves AVM1 DefineFunction/DefineFunction2 definitions and class initialization ownership; it does not resolve call targets, activation, timeline reachability or load order.',
    'Action records in tags unsupported by the shared parser are not promoted to function or call evidence.',
    'Missing, non-SWF and unsupported signatures are listed explicitly; no full runtime closure claim.'
  ]};
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(path.join(output,'swf-static.json'),JSON.stringify({summary,files:rows,missing},null,2)+'\n');
fs.writeFileSync(path.join(output,'swf-summary.json'),JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify(summary,null,2));
