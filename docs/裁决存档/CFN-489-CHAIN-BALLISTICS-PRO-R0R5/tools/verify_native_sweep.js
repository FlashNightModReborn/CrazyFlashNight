#!/usr/bin/env node
'use strict';

// Mechanical numeric/sort validation only. This does NOT compile AS2, execute
// AVM1, validate CS6 name resolution, or qualify game-frame/native performance.
// Only the closed test-only CFN489SweepKernel class is accepted as input.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function argumentsFor(argv) {
  const args = {source: path.resolve(__dirname, '../native/CFN489SweepKernel.as')};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source' || argv[i] === '--out') {
      if (!argv[i + 1]) throw new Error(`Missing value for ${argv[i]}`);
      args[argv[i].slice(2)] = path.resolve(argv[++i]);
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  if (!args.out) throw new Error('Usage: node tools/verify_native_sweep.js --out <receipt.json> [--source <CFN489SweepKernel.as>]');
  return args;
}

function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function run(args) {
  const bytes = fs.readFileSync(args.source);
  if (bytes.subarray(0, 3).toString('hex') !== 'efbbbf' ||
      bytes.subarray(3, 6).toString('hex') === 'efbbbf') {
    throw new Error('Native test source must have exactly one initial UTF-8 BOM');
  }
  const source = bytes.toString('utf8').replace(/^\uFEFF/, '');
  const declaration = 'class org.flashNight.dev.CFN489SweepKernel';
  if (!source.includes(declaration)) throw new Error('Unexpected input class');
  const translated = source
    .replace(declaration, 'class CFN489SweepKernel')
    .replace(/public static function /g, 'static ')
    .replace(/:\s*(Number|Object|Array|Boolean|Void|String)\b/g, '');
  const Kernel = new Function(translated + '\nreturn CFN489SweepKernel;')();
  let state = 489;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const result = {
    schema: 'CFN489-native-sweep-transpile-v1',
    status: 'RUNNING',
    source_file: path.basename(args.source),
    source_sha256: digest(bytes),
    translated_sha256: digest(translated),
    node: process.version,
    seed: 489,
    generator: 'uint32 LCG 1664525*x+1013904223; fixed numeric synthetic inputs',
    planned_scenes: 60,
    units_cycle: [0, 1, 5, 12, 64],
    frames_per_scene: 28,
    targets_per_frame: 20,
    frames_verified: 0,
    queries_verified: 0,
    positive_queries: 0,
    empty_queries: 0,
    max_precise_candidates: 0,
    mismatches: 0,
    sorting_and_prefix_checks: 0,
    native_compilation: 'NOT_RUN',
    native_execution: 'NOT_RUN',
    performance_qualification: 'NOT_RUN',
    scope: 'AS2 test source with type/name syntax mechanically erased; JavaScript numeric and heap/index logic only.',
    independent_reference: 'referenceCount uses per-unit age coordinates and does not call query or a shared intersection helper.',
    limitations: [
      'JavaScript execution cannot validate AVM1 coercions, object lifetime, CS6 syntax or bytecode.',
      'Inputs are finite numeric fixed world lines and static target boxes.',
      'Per-unit life is supplied; this verifier does not revalidate wall, ground or range clipping.',
      'No production source, game state, save, SWF or native runtime is modified.'
    ],
    command: 'node tools/verify_native_sweep.js --out evidence/native-sweep-transpile.json'
  };
  let current = null;
  try {
    for (let sceneIndex = 0; sceneIndex < result.planned_scenes; sceneIndex++) {
      const n = result.units_cycle[sceneIndex % result.units_cycle.length];
      const scene = {births: [], x: [], y: [], z: [], vx: [], vy: [], vz: [], life: [], radius: 12.5, zRange: 25};
      for (let unit = 0; unit < n; unit++) {
        scene.births.push(random() * 9);
        scene.x.push(random() * 20 - 10);
        scene.y.push(125);
        scene.z.push(200);
        scene.vx.push((random() < 0.5 ? -1 : 1) * (1 + random() * 150));
        scene.vy.push(random() * 40 - 20);
        scene.vz.push(random() * 20 - 10);
        scene.life.push(5 + random() * 20);
      }
      const scratch = Kernel.createScratch(Math.max(1, n));
      for (let frame = 1; frame <= result.frames_per_scene; frame++) {
        current = {scene_index: sceneIndex, frame, scene};
        Kernel.prepare(scene, frame - 1, frame, scratch);
        result.frames_verified++;
        let prefix = -1e300;
        for (let i = 0; i < scratch.count; i++) {
          if (i && scratch.left[scratch.order[i - 1]] > scratch.left[scratch.order[i]]) {
            throw new Error('Swept-X heap result is not sorted');
          }
          prefix = Math.max(prefix, scratch.right[scratch.order[i]]);
          if (scratch.prefixRight[i] !== prefix) throw new Error('prefixMaxRight mismatch');
          result.sorting_and_prefix_checks++;
        }
        for (let target = 0; target < result.targets_per_frame; target++) {
          const x = random() * 1000 - 500;
          const z = 100 + random() * 200;
          const box = {left: x - 5 - random() * 100, right: x + 5 + random() * 100, top: z - 180, bottom: z};
          current = {scene_index: sceneIndex, frame, target_index: target, scene, box, target_z: z};
          const indexed = Kernel.query(scene, box, z, scratch);
          const direct = Kernel.referenceCount(scene, box, z, frame - 1, frame);
          result.queries_verified++;
          result.max_precise_candidates = Math.max(result.max_precise_candidates, scratch.lastPrecisionCalls);
          if (indexed !== direct) {
            current.indexed = indexed;
            current.direct = direct;
            throw new Error('Indexed query differs from independent age reference');
          }
          if (direct) result.positive_queries++;
          else result.empty_queries++;
        }
      }
    }
    result.status = 'PASS_NUMERIC_TRANSCRIPTION_ONLY';
  } catch (error) {
    result.status = 'FAIL_NUMERIC_TRANSCRIPTION';
    result.mismatches++;
    result.failure = {message: String(error), input: current};
  }
  fs.mkdirSync(path.dirname(args.out), {recursive: true});
  fs.writeFileSync(args.out, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({status: result.status, frames: result.frames_verified,
    queries: result.queries_verified, positive_queries: result.positive_queries,
    mismatches: result.mismatches, native: result.native_execution, output: args.out}));
  process.exitCode = result.mismatches ? 1 : 0;
}

try {
  run(argumentsFor(process.argv.slice(2)));
} catch (error) {
  console.error(String(error));
  process.exitCode = 1;
}
