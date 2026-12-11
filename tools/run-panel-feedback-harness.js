#!/usr/bin/env node
'use strict';

/**
 * 真实 Edge 浏览器验证：L1 反馈浮条（#panel-feedback-banner）与 L2 诊断参考号。
 *
 * 覆盖真实 CSS 级联（overlay.css 未分层 reset 与 panels.css 顺序一致）、PanelScale 缩放、
 * 宿主承载与高顶栏锚定、缓存 display:none 面板隔离、9 套工作台皮肤 + paper 亮纸对比度、
 * 重复计数 ×N、原始错误码拦截、modal 层级（不压前景弹窗）与 prefers-reduced-motion。
 *
 * 用法：node tools/run-panel-feedback-harness.js [--shot-dir=<目录>]
 */

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const url = require('url');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'launcher', 'web');
const PLAYWRIGHT = path.join(ROOT, 'launcher', 'perf', 'node_modules', 'playwright');

function argValue(name) {
    const prefix = '--' + name + '=';
    const hit = process.argv.find(a => a.startsWith(prefix));
    return hit ? hit.slice(prefix.length) : null;
}

function edgeExecutable() {
    return [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    ].find(fs.existsSync);
}

const HARNESS_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Panel Feedback Harness</title>
<link rel="stylesheet" href="/css/game-ui-behavior.css">
<link rel="stylesheet" href="/css/overlay.css">
<link rel="stylesheet" href="/css/panels.css">
<link rel="stylesheet" href="/css/terminal.css">
<style>
  html, body { width:100%; height:100%; background:#05070a; overflow:hidden; }
  .tall-host { position:absolute; inset:0; background:#11151a; color:#edf0f2; }
  .tall-header { height:72px; display:flex; align-items:center; padding:0 20px; border-bottom:1px solid #343d46; background:#181e24; }
  .paper-host { position:absolute; inset:0; background:var(--bookshelf-paper); color:var(--bookshelf-ink); }
  .paper-header { height:56px; display:flex; align-items:center; padding:0 20px; border-bottom:1px solid rgba(46,40,30,.22); }
  .matrix-grid {
    display:grid; grid-template-columns:repeat(2, 1fr); gap:12px;
    padding:16px; width:1440px; background:#070a0e; box-sizing:border-box;
  }
  .matrix-card {
    position:relative; height:128px; overflow:hidden;
    border:1px solid rgba(255,255,255,.12);
  }
  .matrix-card .workbench-shell { width:100%; height:100%; }
  .matrix-card .workbench-header { height:42px; padding:4px 12px; }
  .matrix-card .panel-feedback-banner {
    position:absolute; opacity:1; transform:translate(-50%, 0);
  }
</style>
</head>
<body>
<div id="panel-container"><div id="panel-content"></div></div>
<script src="/modules/player-feedback-copy.js"></script>
<script src="/modules/toast.js"></script>
<script src="/modules/panel-scale.js"></script>
<script src="/modules/workbench-lifecycle.js"></script>
<script src="/modules/workbench-focus.js"></script>
<script src="/modules/workbench-primitives.js"></script>
<script src="/modules/workbench-profile.js"></script>
<script src="/modules/workbench.js"></script>
<script>
  window.__activePanel = null;
  window.Panels = {
    isOpen: function() { return true; },
    getActive: function() { return 'harness'; },
    getActiveElement: function() { return window.__activePanel; }
  };
  window.Bridge = { send: function() { return true; } };
</script>
</body>
</html>`;

function createServer() {
    return new Promise(resolve => {
        const server = http.createServer((req, res) => {
            const pathname = decodeURIComponent(url.parse(req.url).pathname);
            if (pathname === '/__feedback_harness__.html') {
                res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
                res.end(HARNESS_HTML);
                return;
            }
            const file = path.normalize(path.join(WEB, pathname));
            const relative = path.relative(WEB, file);
            if (relative.startsWith('..') || path.isAbsolute(relative)) {
                res.writeHead(403); res.end(); return;
            }
            fs.readFile(file, (err, data) => {
                if (err) { res.writeHead(404); res.end(); return; }
                const ext = path.extname(file).toLowerCase();
                const type = ext === '.css' ? 'text/css; charset=utf-8'
                    : ext === '.js' ? 'text/javascript; charset=utf-8'
                    : ext === '.svg' ? 'image/svg+xml'
                    : ext === '.png' ? 'image/png'
                    : ext === '.webp' ? 'image/webp'
                    : 'application/octet-stream';
                res.writeHead(200, {'Content-Type':type});
                res.end(data);
            });
        });
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

async function main() {
    const shotDir = argValue('shot-dir');
    if (shotDir) fs.mkdirSync(path.resolve(shotDir), {recursive:true});
    const {chromium} = require(PLAYWRIGHT);
    const exe = edgeExecutable();
    if (!exe) throw new Error('msedge.exe not found');
    const server = await createServer();
    const port = server.address().port;
    const browser = await chromium.launch({executablePath:exe, headless:true});
    let passed = 0;
    function check(name, cond, detail) {
        if (!cond) throw new Error('FAIL ' + name + (detail ? ': ' + JSON.stringify(detail) : ''));
        passed++;
        process.stdout.write('PASS ' + name + '\n');
    }

    try {
        const page = await browser.newPage({viewport:{width:1024, height:576}});
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        await page.goto('http://127.0.0.1:' + port + '/__feedback_harness__.html', {waitUntil:'load'});

        // 1. 构建“已缓存隐藏旧面板 + 当前活跃工作台面板（character 皮肤）”，测试真实 CSS 级联与锚定
        const baseMetrics = await page.evaluate(() => {
            const container = document.getElementById('panel-container');
            const content = document.getElementById('panel-content');
            container.setAttribute('data-panel', 'workbench');
            content.setAttribute('data-panel', 'workbench');
            // 排在前面的旧缓存面板：display:none（复现 F2 场景）
            const cached = document.createElement('div');
            cached.className = 'panel-scale-shell';
            cached.style.display = 'none';
            const cachedShell = new Workbench.DualPaneShell({profile:'character-build', title:'旧缓存'});
            cached.appendChild(cachedShell.getRoot());
            content.appendChild(cached);

            // 当前活跃面板
            const active = document.createElement('div');
            active.className = 'panel-scale-shell';
            const shell = new Workbench.DualPaneShell({profile:'character-build', title:'角色构筑'});
            shell.getRoot().setAttribute('data-workbench-skin', 'character');
            shell.setStatus('属性待应用', 'pending', {title:'装备已调整；查看个人信息或离开整备时应用到角色属性'});
            active.appendChild(shell.getRoot());
            content.appendChild(active);
            window.__activePanel = active;
            window.__activeShell = shell;
            window.__scaleHandle = PanelScale.attach(active, 1024, 576);

            Toast.add('已确认上次装备改动的结果。', 'success');
            return true;
        });
        await page.waitForTimeout(260);
        const settledBase = await page.evaluate(() => {
            const shell = window.__activeShell.getRoot();
            const banner = document.getElementById('panel-feedback-banner');
            const cs = getComputedStyle(banner);
            const hRect = shell.querySelector('.workbench-header').getBoundingClientRect();
            const bRect = banner.getBoundingClientRect();
            return {
                parentIsShell: banner.parentNode === shell,
                placement: banner.getAttribute('data-placement'),
                paddingTop: cs.paddingTop, paddingRight: cs.paddingRight,
                paddingBottom: cs.paddingBottom, paddingLeft: cs.paddingLeft,
                logicalHeight: banner.offsetHeight,
                height: bRect.height,
                opacity: Number(cs.opacity),
                headerBottom: hRect.bottom,
                bannerTop: bRect.top,
                headerCenterX: hRect.left + hRect.width / 2,
                bannerCenterX: bRect.left + bRect.width / 2,
                statusTitle: shell.querySelector('.workbench-status').title,
                zIndex: Number(cs.zIndex)
            };
        });

        check('F1 cascade: unlayered overlay reset does not wipe banner padding',
            settledBase.paddingTop === '6px' && settledBase.paddingRight === '14px'
            && settledBase.paddingBottom === '7px' && settledBase.paddingLeft === '12px'
            && settledBase.logicalHeight >= 30 && settledBase.logicalHeight <= 46
            && settledBase.opacity === 1, settledBase);

        check('F2 + anchor: banner mounts inside active skin shell (ignoring cached panel) flush under 48px header at 1024x576',
            settledBase.parentIsShell && settledBase.placement === 'host'
            && Math.abs(settledBase.bannerTop - settledBase.headerBottom) <= 1.5
            && Math.abs(settledBase.bannerCenterX - settledBase.headerCenterX) <= 1.5, settledBase);

        check('character-build status badge carries hover explanation for pending attributes',
            settledBase.statusTitle.indexOf('查看个人信息或离开整备时应用') >= 0, settledBase);

        if (shotDir) {
            await page.screenshot({path:path.join(shotDir, 'character-1024x576-success.png')});
        }

        // 2. 1920x1080 等比缩放（scale=1.875）：确认浮条随 PanelScale 同步且不偏离顶栏底线
        await page.setViewportSize({width:1920, height:1080});
        await page.waitForTimeout(80);
        await page.evaluate(() => {
            if (window.__scaleHandle) window.__scaleHandle.update();
            Toast.dismissPanel();
            Toast.add('背包空间不足，请先清理多余物品。', 'error', {code:'inventory_full', domain:'character-build'});
            Toast.add('背包空间不足，请先清理多余物品。', 'error', {code:'inventory_full', domain:'character-build'});
        });
        await page.waitForTimeout(260);
        const hiResMetrics = await page.evaluate(() => {
            const shell = window.__activeShell.getRoot();
            const banner = document.getElementById('panel-feedback-banner');
            const hRect = shell.querySelector('.workbench-header').getBoundingClientRect();
            const bRect = banner.getBoundingClientRect();
            const sRect = shell.getBoundingClientRect();
            return {
                headerBottom: hRect.bottom,
                bannerTop: bRect.top,
                headerCenterX: hRect.left + hRect.width / 2,
                bannerCenterX: bRect.left + bRect.width / 2,
                bannerWidth: bRect.width,
                shellWidth: sRect.width,
                countText: banner.querySelector('.panel-feedback-count').textContent
            };
        });
        check('1920x1080 PanelScale: banner stays flush under scaled header and folds repeat count to ×2',
            Math.abs(hiResMetrics.bannerTop - hiResMetrics.headerBottom) <= 2
            && Math.abs(hiResMetrics.bannerCenterX - hiResMetrics.headerCenterX) <= 2
            && hiResMetrics.bannerWidth < hiResMetrics.shellWidth * 0.7
            && hiResMetrics.countText === '×2', hiResMetrics);

        if (shotDir) {
            await page.screenshot({path:path.join(shotDir, 'character-1920x1080-error-x2.png')});
        }

        // 3. L2 诊断参考号 + 测试诊断模式开关 + 原始错误码拦截 + Modal 层级
        await page.setViewportSize({width:1024, height:576});
        const l2AndModal = await page.evaluate(() => {
            if (window.__scaleHandle) window.__scaleHandle.update();
            PlayerCopy.setDiagnosticsMode(false);
            window.__activeShell.setStatus('上次操作结果待确认', 'warning', {code:'timeout', domain:'character-build'});
            const refBtn = window.__activeShell.getRoot().querySelector('.workbench-status-ref');
            const normalRef = refBtn && !refBtn.hidden ? refBtn.textContent : '';
            const refPaddingLeft = refBtn ? getComputedStyle(refBtn).paddingLeft : '';

            PlayerCopy.setDiagnosticsMode(true);
            window.__activeShell.setStatus('上次操作结果待确认', 'warning', {code:'timeout', domain:'character-build'});
            const diagRef = refBtn && !refBtn.hidden ? refBtn.textContent : '';
            PlayerCopy.setDiagnosticsMode(false);

            Toast.dismissPanel();
            Toast.add('操作失败：raw_internal_error_code', 'error', {domain:'kshop'});
            const sanitizedText = document.getElementById('panel-feedback-banner').querySelector('.panel-feedback-text').textContent;

            window.__activeShell.openModal({title:'确认操作', message:'模态层应位于背景浮条之上', actions:[{id:'ok', label:'确定', primary:true}]});
            const modalZ = Number(getComputedStyle(window.__activeShell.getRoot().querySelector('.workbench-modal-layer')).zIndex);
            const bannerZ = Number(getComputedStyle(document.getElementById('panel-feedback-banner')).zIndex);
            window.__activeShell.closeModal();
            return {normalRef, diagRef, refPaddingLeft, sanitizedText, modalZ, bannerZ};
        });
        check('L2 diagnostic ref shows CB-103 normally, appends raw code in diagnostics mode, and preserves padding',
            l2AndModal.normalRef === 'CB-103'
            && l2AndModal.diagRef === 'CB-103 · timeout'
            && l2AndModal.refPaddingLeft === '7px', l2AndModal);
        check('runtime sanitizer intercepts raw snake_case code before rendering',
            !/raw_internal_error_code/.test(l2AndModal.sanitizedText) && l2AndModal.sanitizedText.indexOf('购买') >= 0, l2AndModal);
        check('modal layer z-index sits strictly above background host banner',
            l2AndModal.modalZ > l2AndModal.bannerZ, l2AndModal);

        // 4. 高顶栏（72px）与亮纸主题（paper）验证
        await page.evaluate(() => {
            Toast.dismissPanel();
            const content = document.getElementById('panel-content');
            content.innerHTML = '';
            const tall = document.createElement('div');
            tall.className = 'tall-host';
            tall.setAttribute('data-feedback-host', '');
            tall.innerHTML = '<header class="tall-header" data-feedback-anchor>基地服务 · 72px 顶栏</header>';
            content.appendChild(tall);
            window.__activePanel = tall;
            Toast.add('造型已保存。', 'success');
        });
        await page.waitForTimeout(260);
        const tallGap = await page.evaluate(() => {
            const tall = window.__activePanel;
            const b1 = document.getElementById('panel-feedback-banner');
            return Math.abs(b1.getBoundingClientRect().top - tall.querySelector('.tall-header').getBoundingClientRect().bottom);
        });
        await page.evaluate(() => {
            Toast.dismissPanel();
            const content = document.getElementById('panel-content');
            content.innerHTML = '';
            const paper = document.createElement('div');
            paper.className = 'paper-host';
            paper.setAttribute('data-feedback-host', '');
            paper.setAttribute('data-feedback-theme', 'paper');
            paper.innerHTML = '<header class="paper-header" data-feedback-anchor>档案阅读 · 亮纸主题</header>';
            content.appendChild(paper);
            window.__activePanel = paper;
            Toast.add('配方材料不足，请先采集。', 'warning');
        });
        await page.waitForTimeout(260);
        const paperMetrics = await page.evaluate(() => {
            const paper = window.__activePanel;
            const b2 = document.getElementById('panel-feedback-banner');
            const paperCs = getComputedStyle(b2);
            return {
                paperTheme: b2.getAttribute('data-feedback-theme'),
                paperColor: paperCs.color,
                paperGap: Math.abs(b2.getBoundingClientRect().top - paper.querySelector('.paper-header').getBoundingClientRect().bottom)
            };
        });
        check('72px tall-header host anchors flush below real header without overlap',
            tallGap <= 1.5, {tallGap});
        check('paper light theme switches banner to dark ink text and anchors flush below 56px header',
            paperMetrics.paperTheme === 'paper'
            && paperMetrics.paperColor === 'rgb(46, 40, 30)'
            && paperMetrics.paperGap <= 1.5, paperMetrics);

        // 5. prefers-reduced-motion 验证
        await page.emulateMedia({reducedMotion:'reduce'});
        const reduced = await page.evaluate(() => {
            const b = document.getElementById('panel-feedback-banner');
            const cs = getComputedStyle(b);
            return {transitionDuration: cs.transitionDuration, animationName: cs.animationName};
        });
        check('prefers-reduced-motion disables banner transition and animation',
            reduced.transitionDuration === '0s' && reduced.animationName === 'none', reduced);
        await page.emulateMedia({reducedMotion:'no-preference'});

        // 6. 视觉矩阵快照（9 套工作台皮肤 + paper 亮纸，覆盖 4 种严重级 + ×3）
        if (shotDir) {
            await page.setViewportSize({width:1440, height:720});
            await page.evaluate(() => {
                Toast.dismissPanel();
                document.body.innerHTML = '<div class="matrix-grid" id="matrix"></div>';
                const grid = document.getElementById('matrix');
                const specs = [
                    {skin:'character', label:'character · success', sev:'success', msg:'已确认上次装备改动的结果。', count:1},
                    {skin:'shop', label:'shop · warning ×3', sev:'warning', msg:'金币不足，无法完成本次购买。', count:3},
                    {skin:'inventory', label:'inventory · error', sev:'error', msg:'背包空间不足，请先整理空位。', count:1},
                    {skin:'npcshop', label:'npcshop · success', sev:'success', msg:'交易完成：购买 $1,200，出售 $450', count:1},
                    {skin:'crafting', label:'crafting · info', sev:'info', msg:'已按所需材料重新筛选配方。', count:1},
                    {skin:'team', label:'team · warning', sev:'warning', msg:'上次操作的结果还没确认，请先查看结果；不会重复扣除。', count:1},
                    {skin:'arena', label:'arena · success', sev:'success', msg:'赛程代码已复制到剪贴板。', count:1},
                    {skin:'archive', label:'archive · info', sev:'info', msg:'已定位到当前已解锁条目。', count:1},
                    {skin:'stage-select', label:'stage-select · error', sev:'error', msg:'进入关卡响应超时，请确认游戏状态后再试。', count:1},
                    {paper:true, label:'paper · warning', sev:'warning', msg:'所需材料不足，请先收集材料后再烹饪。', count:2}
                ];
                const ICONS = {
                    error: ['M5.2 5.2l5.6 5.6', 'M10.8 5.2l-5.6 5.6'],
                    warning: ['M8 2.4l6 10.8H2z', 'M8 6.6v3', 'M8 11.5v.1'],
                    success: ['M3.6 8.4l2.9 2.9 5.9-6.2'],
                    info: ['M8 7.2v4.6', 'M8 4.6v.1']
                };
                specs.forEach(spec => {
                    const card = document.createElement('div');
                    card.className = 'matrix-card';
                    let host;
                    if (spec.paper) {
                        host = document.createElement('div');
                        host.className = 'paper-host';
                        host.setAttribute('data-feedback-theme', 'paper');
                        host.innerHTML = '<header class="paper-header" style="height:42px">' + spec.label + '</header>';
                    } else {
                        const shell = new Workbench.DualPaneShell({profile:'catalog-decision', title:spec.label});
                        host = shell.getRoot();
                        host.setAttribute('data-workbench-skin', spec.skin);
                        if (spec.sev === 'error' || spec.sev === 'warning') {
                            shell.setStatus('上次操作待确认', spec.sev, {code:'timeout', domain:'character-build'});
                        }
                    }
                    const banner = document.createElement('div');
                    banner.className = 'panel-feedback-banner is-visible';
                    banner.setAttribute('data-placement', 'host');
                    banner.setAttribute('data-severity', spec.sev);
                    if (spec.paper) banner.setAttribute('data-feedback-theme', 'paper');
                    banner.style.setProperty('--fb-left', '50%');
                    banner.style.setProperty('--fb-top', '42px');
                    const icon = document.createElement('span');
                    icon.className = 'panel-feedback-icon';
                    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                    svg.setAttribute('viewBox', '0 0 16 16');
                    if (spec.sev !== 'warning') {
                        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
                        c.setAttribute('cx', '8'); c.setAttribute('cy', '8'); c.setAttribute('r', '6.4');
                        c.setAttribute('class', 'panel-feedback-icon-ring');
                        svg.appendChild(c);
                    }
                    ICONS[spec.sev].forEach(d => {
                        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                        p.setAttribute('d', d);
                        svg.appendChild(p);
                    });
                    icon.appendChild(svg);
                    const text = document.createElement('span');
                    text.className = 'panel-feedback-text';
                    text.textContent = spec.msg;
                    banner.appendChild(icon);
                    banner.appendChild(text);
                    if (spec.count > 1) {
                        const cnt = document.createElement('span');
                        cnt.className = 'panel-feedback-count';
                        cnt.textContent = '×' + spec.count;
                        banner.appendChild(cnt);
                    }
                    host.appendChild(banner);
                    card.appendChild(host);
                    grid.appendChild(card);
                });
            });
            await page.locator('#matrix').screenshot({path:path.join(shotDir, 'skin-matrix-10themes.png')});
        }

        check('zero uncaught page errors', errors.length === 0, errors);
        process.stdout.write('Panel feedback browser harness: ' + passed + '/' + passed + ' passed\n');
    } finally {
        await browser.close();
        server.close();
    }
}

main().catch(err => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
