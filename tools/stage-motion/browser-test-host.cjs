'use strict';
// Explicit Linux/CI overrides keep the Windows Edge qualification entry intact.
const path = require('node:path');
const repo = path.resolve(__dirname, '../..');
const { chromium } = require(process.env.CFN_PLAYWRIGHT_MODULE || path.join(repo, 'launcher/perf/node_modules/playwright'));
module.exports = {
    runtime: process.env.CFN_STAGE_RUNTIME_DIR || path.join(repo, 'flashswf/_swf2es'),
    launch: () => chromium.launch({headless: true,
        ...(process.env.CFN_BROWSER_EXECUTABLE ? {executablePath: process.env.CFN_BROWSER_EXECUTABLE} : {channel: 'msedge'}),
        args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required',
            ...(process.env.CFN_STAGE_SOFTWARE_GL === '1' ? ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] : [])]}),
};
