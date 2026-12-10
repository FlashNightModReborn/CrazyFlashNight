#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const perfRoot = path.join(projectRoot, 'launcher', 'perf');
const playwrightModule = path.join(perfRoot, 'node_modules', 'playwright');

function parseArgs(argv) {
    const args = {
        browser: 'edge',
        viewport: '1366x768',
        caseId: '',
        headed: false
    };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--browser') {
            args.browser = argv[i + 1] || 'edge';
            i += 1;
        } else if (arg === '--viewport') {
            args.viewport = argv[i + 1] || '1366x768';
            i += 1;
        } else if (arg === '--case') {
            args.caseId = argv[i + 1] || '';
            i += 1;
        } else if (arg === '--headed') {
            args.headed = true;
        } else if (arg === '--help' || arg === '-h') {
            printHelp(0);
            return null;
        } else {
            printHelp(1, 'unknown arg: ' + arg);
            return null;
        }
    }
    return args;
}

function printHelp(exitCode, error) {
    if (error) console.error(error);
    console.error('usage: node tools/run-jukebox-harness.js [--browser edge|chrome|chromium] [--viewport 1366x768] [--case <id>] [--headed]');
    process.exit(exitCode);
}

function findBrowser(name) {
    const candidates = (name === 'chromium' ? [
        process.env.CF7_CHROMIUM_PATH,
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser'
    ] : name === 'chrome' ? [
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe')
    ] : [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null
    ]).filter(Boolean);
    for (let i = 0; i < candidates.length; i += 1) {
        if (candidates[i] && fs.existsSync(candidates[i])) return candidates[i];
    }
    throw new Error('Cannot find ' + name + ' executable.');
}

function parseViewport(value) {
    const match = String(value || '').match(/^(\d+)x(\d+)$/);
    return {
        width: match ? Number(match[1]) : 1366,
        height: match ? Number(match[2]) : 768
    };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (!args) return;
    // 本地仍优先使用 perf 锁定依赖；云端可经 Node 标准解析（例如 NODE_PATH）复用预装 Playwright。
    const { chromium } = require(fs.existsSync(playwrightModule) ? playwrightModule : 'playwright');
    const executablePath = findBrowser(args.browser);
    const viewport = parseViewport(args.viewport);
    const harnessPath = path.join(projectRoot, 'launcher', 'web', 'modules', 'jukebox', 'dev', 'harness.html');
    const query = new URLSearchParams({ qa: '1', viewport: args.viewport });
    if (args.caseId) query.set('case', args.caseId);
    const url = 'file:///' + harnessPath.replace(/\\/g, '/') + '?' + query.toString();

    const browser = await chromium.launch({
        executablePath,
        headless: !args.headed
    });
    const page = await browser.newPage({ viewport });
    const failedRequests = [];
    const pageErrors = [];
    const consoleLogs = [];
    page.on('requestfailed', request => {
        const failure = request.failure();
        failedRequests.push(request.url() + ' :: ' + (failure && failure.errorText || 'failed'));
    });
    page.on('pageerror', error => pageErrors.push(error && error.message ? error.message : String(error)));
    page.on('console', msg => consoleLogs.push(msg.type() + ': ' + msg.text()));
    await page.route('https://cfn-fonts.local/**', route => route.fulfill({
        status: 204,
        headers: { 'access-control-allow-origin': '*' },
        body: ''
    }));

    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__qaResult && window.__qaResult.qa, null, { timeout: 20000 }).catch(async err => {
        const state = await page.evaluate(() => window.__qaResult);
        console.error('QA result state:', JSON.stringify(state, null, 2));
        console.error('Console logs:', consoleLogs.join('\n'));
        throw err;
    });
    const result = await page.evaluate(() => window.__qaResult.qa);
    const brokenImages = await page.evaluate(() => Array.from(document.images)
        .filter(img => img.currentSrc && (!img.complete || img.naturalWidth === 0))
        .map(img => img.currentSrc));
    await browser.close();

    const payload = {
        browser: args.browser,
        executablePath,
        viewport: args.viewport,
        qa: result,
        failedRequests,
        brokenImages,
        pageErrors,
        consoleLogs
    };
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    if (!result || result.failed || failedRequests.length || brokenImages.length || pageErrors.length) {
        process.exit(1);
    }
}

main().catch(error => {
    console.error(error && error.stack ? error.stack : String(error));
    process.exit(1);
});
