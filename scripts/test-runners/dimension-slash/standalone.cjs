// The release projector has no debugger trace. Receive the same fixture rows on loopback.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const fixture = 'tmp-dimension-slash-host.swf';
const fixturePath = process.argv[3] || path.join(root, fixture);
const assets = new Set([fixture, 'scripts/asLoader.swf', 'scripts/asLoaderShared.swf', 'flashswf/arts/things0.swf', 'flashswf/arts/new/things0_weapon.swf',
    'flashswf/arts/新版人物文字信息.swf', 'flashswf/arts/new/fs配置素材.swf']);

async function run() {
    const trace = fs.readFileSync(process.argv[2] || path.join(root, 'scripts/flashlog.txt'), 'utf8');
    const complete = [...trace.matchAll(/^FocusedTestRunId dimension-slash Complete: ([0-9a-f]{32})\r?$/gm)];
    if (complete.length !== 1) throw Error('Expected one completed CS6 fixture run.');
    const runId = complete[0][1];
    const nonce = randomUUID();
    let acceptRows, rejectRows;
    const result = new Promise((resolve, reject) => { acceptRows = resolve; rejectRows = reject; });
    const server = http.createServer(async (req, res) => {
        try {
            const name = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname.slice(1));
            if (req.method === 'GET' && assets.has(name)) {
                const bytes = fs.readFileSync(name === fixture ? fixturePath : path.join(root, name));
                res.writeHead(200, {'Content-Type':'application/x-shockwave-flash', 'Content-Length':bytes.length});
                res.end(bytes);
                return;
            }
            if (req.method !== 'POST' || name !== 'blade-probe-result') {
                res.writeHead(404).end();
                return;
            }
            const chunks = [];
            let size = 0;
            for await (const chunk of req) {
                size += chunk.length;
                if (size > 65536) { res.writeHead(413).end(); return; }
                chunks.push(chunk);
            }
            const report = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
            if (report.get('nonce') !== nonce) { res.writeHead(403).end(); return; }
            res.writeHead(200, {'Content-Type':'application/x-www-form-urlencoded'}).end('received=1');
            acceptRows(report.get('rows') || '');
        } catch (error) {
            res.writeHead(500).end();
            rejectRows(error);
        }
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const url = 'http://127.0.0.1:' + server.address().port + '/' + fixture + '?bladeProbeNonce=' + nonce;
    const player = spawn(path.join(root, 'Adobe Flash Player 20.exe'), [url], {cwd: root, windowsHide: true, stdio: 'ignore'});
    player.once('error', rejectRows);
    player.once('exit', () => rejectRows(Error('Projector exited before returning results.')));
    const timeout = setTimeout(() => rejectRows(Error('No results from the standalone projector within 90 seconds.')), 90000);
    try {
        const rows = (await result).split(/\r?\n/);
        console.log(rows.join('\n'));
        const required = ['FocusedTestRunId dimension-slash Start: ' + runId,
            'DimensionSlashAssetTest Cases: 11', 'DimensionSlashAssetTest Tests Failed: 0',
            'BladeAnchorTimingTest Cases: 3', 'BladeAnchorTimingTest Tests Failed: 0',
            'FocusedTestRunId dimension-slash Complete: ' + runId];
        if (required.some(line => rows.filter(row => row === line).length !== 1)
                || !rows.some(row => /^DimensionSlashFlash player=WIN 20,.* type=StandAlone /.test(row))
                || rows.some(row => row.includes('[TEST_FAIL]'))) {
            throw Error('Standalone report has invalid identity or failed assertions.');
        }
    } finally {
        clearTimeout(timeout);
        server.close();
        // The acknowledged fixture asks its own projector to exit. Bound cleanup to this child.
        const cleanup = setTimeout(() => { if (player.exitCode === null) player.kill(); }, 1500);
        cleanup.unref();
    }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
