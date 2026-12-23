#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { parse, run } = require('./session');

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--check') {
    const result = spawnSync(process.execPath, ['--test', ...['inventory','trade','migration'].map(name =>
        path.join(__dirname, name + '.test.js'))], {stdio:'inherit', windowsHide:true});
    process.exitCode = result.status ?? 1;
} else if (args.length === 1 && args[0] === '--help') {
    console.log('node tools/cf7-agent/npcshop --check\n' +
        'node tools/cf7-agent/npcshop --live --seed cf7_agent_<seed> (--formal | --candidate=<selected-id>) [--expected-buy-rate-permille 1000]');
} else {
    const options = parse(args);
    run(options, require('./journey')).catch(error => {
        console.error(error.stack || String(error));
        process.exitCode = 1;
    });
}
