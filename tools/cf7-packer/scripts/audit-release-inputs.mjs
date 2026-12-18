#!/usr/bin/env node
/** Tree-level release inventory. No commit-by-commit archaeology or source mutation. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import { collect, filterFiles, loadConfig, parseConfig, validateGitRef } from '../packages/core/dist/index.js';

const tool = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = loadConfig(path.join(tool, 'pack.config.yaml'));
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--base') throw new Error('用法: node scripts/audit-release-inputs.mjs --base <commit>');
validateGitRef(args[1]);
const git = (...args) => execFileSync('git', args, { cwd: config.source.repoRoot, encoding: 'utf8',
    timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
const head = git('rev-parse', 'HEAD').trim();
const base = git('rev-parse', '--verify', args[1] + '^{commit}').trim();
const tree = git('rev-parse', head + '^{tree}').trim();
const treePaths = ref => git('ls-tree', '-rz', '--name-only', ref).split('\0').filter(Boolean);
const currentPaths = treePaths(head);
const previousPaths = treePaths(base);
const currentTracked = new Set(currentPaths);
const previousTracked = new Set(previousPaths);
const previousConfig = parseConfig(parseYaml(git('show', base + ':tools/cf7-packer/pack.config.yaml')), tool);
const select = (paths, rules) => filterFiles(paths, rules).included.map(entry => entry.path);
const selected = select(currentPaths, config);
const selectedSet = new Set(selected);
const previousSelected = new Set(select(previousPaths, previousConfig));
const previousPolicyOnCurrentTree = new Set(select(currentPaths, previousConfig));
const disk = (await collect({ ...config, source: { ...config.source, requireClean: false } })).files;
const stat = relative => {
    try { const s = fs.lstatSync(path.join(config.source.repoRoot, relative)); return s.isFile() ? s.size : null; }
    catch { return null; }
};
const entries = paths => paths.map(relative => ({ path: relative, bytes: stat(relative) }));
const summary = paths => {
    const rows = entries(paths);
    return { files: rows.length, bytesAvailable: rows.reduce((sum, e) => sum + (e.bytes ?? 0), 0),
        missingOnDisk: rows.filter(e => e.bytes === null).map(e => e.path) };
};
const changes = { A: 0, M: 0, D: 0 };
const changedRelease = [];
const diff = git('diff', '--no-renames', '--name-status', '-z', base, head).split('\0').filter(Boolean);
for (let i = 0; i < diff.length; i += 2) {
    const status = diff[i]; const relative = diff[i + 1];
    changes[status] = (changes[status] ?? 0) + 1;
    if (selectedSet.has(relative) || previousSelected.has(relative)) changedRelease.push({ status, path: relative });
}
const manifest = fs.readFileSync(path.join(config.source.repoRoot, 'runtime/cf7-runtime-manifest.tsv'));
const consensus = fs.readFileSync(path.join(config.source.repoRoot, 'config/build/runtime-release-consensus.json'));
const runtime = Object.fromEntries(manifest.toString('utf8').split(/\r?\n/).map(line => line.split('\t')).filter(row => row.length === 2));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const typicalSteamPrefix = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\CRAZYFLASHER7StandAloneStarter\\resources\\';
const removedByPolicy = [...previousPolicyOnCurrentTree].filter(relative => !selectedSet.has(relative));
const addedByPolicy = selected.filter(relative => !previousPolicyOnCurrentTree.has(relative));
const dirty = git('diff', '--name-only', '-z', 'HEAD', '--').split('\0').filter(p => selectedSet.has(p));
console.log(JSON.stringify({
    schema: 'cf7-release-input-audit.v1', base, head, tree,
    configSha256: hash(fs.readFileSync(path.join(tool, 'pack.config.yaml'))),
    comparison: 'git diff --no-renames --name-status; whole trees, no 300-file API truncation',
    trackedFiles: currentPaths.length, changedFiles: changes, changedRelease,
    selected: summary(selected),
    removedByPolicy: { ...summary(removedByPolicy), entries: entries(removedByPolicy) },
    addedByPolicy: entries(addedByPolicy),
    addedSinceBase: selected.filter(relative => !previousTracked.has(relative)),
    removedSinceBase: [...previousSelected].filter(relative => !currentTracked.has(relative)),
    worktreeOnlySelected: entries(select(disk, config).filter(relative => !currentTracked.has(relative))),
    modifiedSelected: dirty,
    bytePolicy: 'daily JSON/XML raw copy; Tooltip generated from selected inputs',
    derivedContracts: {
        tooltip: 'tools/tooltip-catalog.cjs preparePackage + packaged receipt',
        bookshelf: 'tools/import-bookshelf-library.py --check + bookshelf-library.v1 payload hashes',
        warlord: 'tools/build-runtime.mjs + verify-runtime.mjs --root <packaged module>',
        asLoader: 'snapshot/class ownership here; trusted compile origin / PlanOnly on Windows',
        arena: 'tools/derive-arena-{meta-teams,factions,custom-presets,unit-catalog,unit-param-presets}.js --check',
    },
    runtime: { ...runtime, manifestSha256: hash(manifest), consensusSha256: hash(consensus) },
    windowsPathProjection: { prefix: typicalSteamPrefix, advisoryOnly: true,
        longest: [...selected].sort((a, b) => b.length - a.length).slice(0, 10)
            .map(relative => ({ path: relative, projectedCharacters: typicalSteamPrefix.length + relative.length })) },
    evidenceBoundary: 'source/selector inventory; not ZIP, installed game, CS6 freshness or Runtime promotion',
}, null, 2));
