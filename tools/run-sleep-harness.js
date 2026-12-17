#!/usr/bin/env node
'use strict';
// 睡眠调时浏览器夹具：真实时间运行 harness.html?qa=1&auto（三分辨率），可选采集场景截图。
// usage: node tools/run-sleep-harness.js [--browser edge|chrome] [--viewport 1366x768] [--shots <dir>] [--headed]
const fs = require('fs');
const http = require('http');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const playwrightModule = path.join(projectRoot, 'launcher', 'perf', 'node_modules', 'playwright');
const VIEWPORTS = ['1024x576', '1366x768', '1920x1080'];
const SHOTS = [
    ['dawn', 'now=21:10&t=06:00'],
    ['dusk', 'now=09:43&t=19:00'],
    ['midnight', 'now=20:30&t=00:00&curves=1&bed=deluxe&keepsake=1'],
    ['with-last', 'now=09:43&t=02:30&last=02:30&bed=deluxe&keepsake=1'],
    ['deep-curves', 'now=12:00&t=22:30&curves=1'],
    ['nightvision', 'now=12:00&t=23:00&curves=1&nv=1&bed=deluxe'],
    ['frozen', 'now=09:43&t=21:00&paused=1'],
    ['mode-switch', 'now=09:43&paused=1&selectMode=flowing'],
    ['always-day', 'now=07:00&cycle=off'],
    ['always-day-ro', 'now=07:00&cycle=off&modeSwitch=0'],
    ['university', 'now=09:43&t=12:00&bed=university'],
    ['typing', 'now=09:43&typing=18:3'],
    ['journey', 'now=09:43&t=21:00&journey=1']
];

function parseArgs(argv) {
    const args = { browser: 'edge', viewports: VIEWPORTS.slice(), shots: '', headed: false };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--browser') args.browser = argv[++i];
        else if (argv[i] === '--viewport') args.viewports = [argv[++i]];
        else if (argv[i] === '--shots') args.shots = path.resolve(argv[++i]);
        else if (argv[i] === '--headed') args.headed = true;
        else { console.error('unknown arg: ' + argv[i]); process.exit(2); }
    }
    return args;
}

function findBrowser(name) {
    const candidates = name === 'chrome' ? [
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe')
    ] : [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    ];
    const found = candidates.find(file => fs.existsSync(file));
    if (!found) throw new Error('Cannot find ' + name + ' executable.');
    return found;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };

function startServer(onResult) {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/__sleep_qa') { onResult(url.searchParams.get('result')); res.writeHead(204); res.end(); return; }
        const file = path.resolve(projectRoot, '.' + decodeURIComponent(url.pathname));
        if (!file.startsWith(projectRoot) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
        fs.createReadStream(file).pipe(res);
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const { chromium } = require(fs.existsSync(playwrightModule) ? playwrightModule : 'playwright');
    let pending = null;
    const server = await startServer(result => { if (pending) pending(result); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({ executablePath: findBrowser(args.browser), headless: !args.headed });
    const summary = [];
    let failed = false;
    try {
        for (const viewport of args.viewports) {
            const [width, height] = viewport.split('x').map(Number);
            const page = await browser.newPage({ viewport: { width, height } });
            const pageErrors = [], failedRequests = [];
            page.on('pageerror', error => pageErrors.push(error.message));
            page.on('requestfailed', request => failedRequests.push(request.url()));
            await page.route('https://cfn-fonts.local/**', route => route.fulfill({ status: 204, body: '' }));
            const result = new Promise((resolve, reject) => {
                pending = resolve;
                setTimeout(() => reject(new Error('QA timeout at ' + viewport)), 120000);
            });
            await page.goto(origin + '/launcher/web/modules/sleep/dev/harness.html?qa=1&auto', { waitUntil: 'load' });
            const payload = JSON.parse(await result);
            const brokenImages = await page.evaluate(() => Array.from(document.images)
                .filter(img => img.currentSrc && (!img.complete || img.naturalWidth === 0)).map(img => img.currentSrc));
            const ok = payload.ok && !pageErrors.length && !failedRequests.length && !brokenImages.length;
            failed = failed || !ok;
            summary.push({ viewport, ok, checks: payload.checks.length, error: payload.error || null, pageErrors, failedRequests, brokenImages,
                lastChecks: payload.checks.slice(-3) });
            await page.close();
        }
        if (args.shots) {
            fs.mkdirSync(args.shots, { recursive: true });
            for (const viewport of args.viewports) {
                const [width, height] = viewport.split('x').map(Number);
                for (const [name, query] of SHOTS) {
                    const page = await browser.newPage({ viewport: { width, height } });
                    await page.route('https://cfn-fonts.local/**', route => route.fulfill({ status: 204, body: '' }));
                    await page.goto(origin + '/launcher/web/modules/sleep/dev/harness.html?shot=1&' + query, { waitUntil: 'load' });
                    await page.waitForFunction(() => window.__shotReady === true, null, { timeout: 15000 });
                    const file = path.join(args.shots, name + '-' + viewport + '.png');
                    await page.screenshot({ path: file });
                    summary.push({ shot: file });
                    await page.close();
                }
                const reduced = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
                await reduced.goto(origin + '/launcher/web/modules/sleep/dev/harness.html?shot=1&now=09:43&t=21:00&journey=1', { waitUntil: 'load' });
                await reduced.waitForFunction(() => window.__shotReady === true, null, { timeout: 15000 });
                const file = path.join(args.shots, 'journey-reduced-' + viewport + '.png');
                await reduced.screenshot({ path: file });
                summary.push({ shot: file });
                await reduced.close();
            }
        }
    } finally {
        await browser.close();
        server.close();
    }
    process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
    if (failed) process.exit(1);
}

main().catch(error => { console.error(error && error.stack || String(error)); process.exit(1); });
