#!/usr/bin/env node
'use strict';

// Offline producer -> production Web consumers -> linked production Host tasks.
// This command never starts a Launcher or touches a save/runtime deployment.
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const options = new Map();
for (let i = 2; i < process.argv.length; i++) {
    const key = process.argv[i];
    if (!['--dotnet','--output'].includes(key) || !process.argv[i+1] || options.has(key)) {
        throw new Error('usage: run-balance-summary-compatibility [--dotnet <executable>] [--output <temporary-directory>]');
    }
    options.set(key,process.argv[++i]);
}
const output = path.resolve(options.get('--output') || path.join(repo,'tmp','balance-summary-compatibility'));
const relative = path.relative(repo,output).split(path.sep).join('/');
if (!(relative.startsWith('tmp/') || relative.startsWith('../') || path.isAbsolute(relative))) {
    throw new Error('output must be outside the game repo or under tmp/');
}
fs.mkdirSync(output,{recursive:true});
const corpus = path.join(output,'consumer-corpus.json');
const result = {schema:'cf7.balance-summary-compatibility.v1',
    evidenceKind:'offline_production_consumers_not_native_acceptance',passed:false,steps:[]};

function run(name,executable,args,cwd,extraEnv) {
    const started = new Date().toISOString();
    const child = spawnSync(executable,args,{cwd,env:{...process.env,...extraEnv},
        encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});
    const log = (child.stdout || '') + (child.stderr || '')
        + (child.error ? String(child.error) + '\n' : '');
    fs.writeFileSync(path.join(output,name+'.log'),log);
    process.stdout.write(log);
    const entry = {name,executable,args,cwd,started,finished:new Date().toISOString(),
        exitCode:child.status,signal:child.signal,passed:child.status===0 && !child.error};
    result.steps.push(entry);
    return entry.passed;
}

const webPassed = run('producer-web',process.execPath,[
    '--conditions=development','--import','tsx','packages/cli/src/weapon-summary-consumers.ts',
    '--corpus-output',corpus
],path.join(repo,'tools','cf7-balance-tool'));
const verifierPassed = webPassed && run('evidence-verifiers',process.execPath,[
    '--test','tools/workbench-live-e2e/balance-summary/verifier.test.js'
],repo,{CF7_BALANCE_SUMMARY_CORPUS:corpus});
const craftingPassed = verifierPassed && run('crafting-runtime',process.execPath,[
    'tools/test-crafting-runtime.js'
],repo);
const recoveryPassed = craftingPassed && run('kshop-recovery',process.execPath,[
    'tools/test-kshop-recovery.js'
],repo);
const nativePreparationPassed = recoveryPassed && run('native-preparation',process.execPath,[
    '--test','tools/workbench-live-e2e/balance-summary/native-plan.test.js'
],repo,{CF7_BALANCE_SUMMARY_CORPUS:corpus});
if (nativePreparationPassed) {
    result.passed = run('host',options.get('--dotnet') || 'dotnet',[
        'test',path.join(repo,'launcher/tests/BalanceSummary.Portable/BalanceSummary.Portable.csproj'),
        '--configuration','Release','--nologo','--verbosity','minimal',
        '--results-directory',path.join(output,'host-results'),
        '--logger','trx;LogFileName=balance-summary.trx'
    ],repo,{CFN428_SUMMARY_CORPUS:corpus});
}
fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({passed:result.passed,steps:result.steps.map(({name,exitCode})=>({name,exitCode})),output}));
if (!result.passed) process.exitCode=1;
