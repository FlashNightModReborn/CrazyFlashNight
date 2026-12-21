#!/usr/bin/env node
'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'launcher/web');
const { chromium } = require(path.join(ROOT, 'launcher/perf/node_modules/playwright'));
const edge = [
    path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    path.join(process.env.ProgramFiles || '', 'Microsoft/Edge/Application/msedge.exe')
].find(p => p && fs.existsSync(p));
assert.ok(edge, 'Edge executable not found');

const ARTIFACTS = path.resolve(ROOT, process.env.CF7_U12_OUTPUT_DIRECTORY || 'tmp/u12-scene-transition');
fs.mkdirSync(ARTIFACTS, { recursive: true });

// Strictly enforce clean CSS ratchet on scene-transition.css
assert.deepEqual(
    require('./lib/workbench-ui-ratchet.js').scanCss(
        fs.readFileSync(path.join(WEB, 'css/scene-transition.css'), 'utf8'),
        'launcher/web/css/scene-transition.css'
    ).findings,
    [],
    'scene-transition.css must have zero workbench CSS ratchet findings'
);

const MIME = {
    '.html': 'text/html;charset=utf-8',
    '.js': 'application/javascript;charset=utf-8',
    '.css': 'text/css;charset=utf-8',
    '.json': 'application/json;charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2'
};

const server = http.createServer((req, res) => {
    const filePath = path.resolve(WEB, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    if (!filePath.startsWith(WEB + path.sep)) {
        res.writeHead(403);
        res.end();
        return;
    }
    fs.readFile(filePath, (err, data) => {
        res.writeHead(err ? 404 : 200, {
            'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
        });
        res.end(err ? 'missing' : data);
    });
});

function snapshot(phase = 'cover', revision = 1, extra = {}) {
    return {
        type: 'scene_transition',
        version: 1,
        requestId: 'tr:1',
        revision,
        phase,
        imageId: 'Andy',
        tip: '黑铁会的体制设计并非一蹴而就，而是在历史演化中不断革新与妥协而产生的。',
        targetScene: 2,
        actionPending: false,
        connected: true,
        generation: 0,
        revealAllowed: false,
        rewardReady: false,
        ...extra
    };
}

async function setupPage(browser, options = {}) {
    const page = await browser.newPage({
        viewport: options.viewport || { width: 1024, height: 576 },
        reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference'
    });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.addInitScript(init => {
        window.outbox = [];
        window.hostListeners = [];
        window.__BREATHING_ROLL__ = () => (init.breathing ? 0 : 1);
        window.__CINEMA_ROLL__ = () => (init.disableCinema ? 1 : 0);
        if (init.timing) window.__CINEMA_TIMING__ = init.timing;
        if (init.progress) window.__CINEMA_PROGRESS__ = init.progress;
        window.chrome = {
            webview: {
                postMessage: m => outbox.push(m),
                addEventListener: (type, cb) => { if (type === 'message') hostListeners.push(cb); }
            }
        };
        window.host = p => hostListeners.forEach(cb => cb({ data: p }));
    }, options.init || {});
    await page.goto(`http://127.0.0.1:${server.address().port}/scene-transition.html`);
    return { page, errors, post: p => page.evaluate(x => window.host(x), p) };
}

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ executablePath: edge, headless: true });
    let checks = 0;

    try {
        // 1. Zero Original-Image Flash Guarantee + Fast Fade-In Check
        {
            const page = await browser.newPage({ viewport: { width: 1024, height: 576 } });
            const errors = [];
            page.on('pageerror', e => errors.push(String(e)));
            let releaseWebp;
            const webpGate = new Promise(resolve => { releaseWebp = resolve; });
            await page.route('**/assets/transition-cinema/bg/*.webp', async route => {
                await webpGate;
                await route.continue();
            });
            await page.addInitScript(() => {
                window.outbox = [];
                window.hostListeners = [];
                window.__BREATHING_ROLL__ = () => 1;
                window.__CINEMA_ROLL__ = () => 0;
                window.__CINEMA_PROGRESS__ = { chains: { '主线': 78, '大学': 15 }, finishedTasks: [] };
                window.chrome = {
                    webview: {
                        postMessage: m => outbox.push(m),
                        addEventListener: (type, cb) => { if (type === 'message') hostListeners.push(cb); }
                    }
                };
                window.host = p => hostListeners.forEach(cb => cb({ data: p }));
            });
            await page.goto(`http://127.0.0.1:${server.address().port}/scene-transition.html`);
            await page.evaluate(p => window.host(p), snapshot('cover', 1, { imageId: 'Andy' }));

            // Synchronously / frame-0 before WebP finishes decoding:
            // #transition-cinema MUST already be opaque black covering #transition-image,
            // .tc-stage & .transition-copy MUST be in entering opacity:0 state, and covered receipt MUST wait!
            await page.waitForTimeout(40);
            const preDecode = await page.evaluate(() => {
                const shell = document.querySelector('.transition-shell');
                const cinema = document.getElementById('transition-cinema');
                const stage = cinema.querySelector('.tc-stage');
                return {
                    cinemaHidden: cinema.hidden,
                    cinemaBg: getComputedStyle(cinema).backgroundColor,
                    isCinema: shell.classList.contains('is-cinema'),
                    isEntering: shell.classList.contains('is-cinema-entering'),
                    stageOpacity: stage ? getComputedStyle(stage).opacity : null,
                    coveredCount: window.outbox.filter(m => m.kind === 'covered').length
                };
            });
            assert.equal(preDecode.cinemaHidden, false, 'Matte-black cinema cover must mount synchronously before WebP decode');
            assert.equal(preDecode.isCinema, true);
            assert.equal(preDecode.isEntering, true, 'Inner stage must remain hidden at opacity:0 while decoding');
            assert.equal(preDecode.stageOpacity, '0');
            assert.equal(preDecode.coveredCount, 0, 'covered receipt must wait until cinema slide is decoded');
            checks++;

            releaseWebp();
            await page.waitForFunction(() => window.outbox.some(m => m.kind === 'covered'), null, { timeout: 10000 });
            await page.waitForFunction(() => {
                const shell = document.querySelector('.transition-shell');
                const stage = document.querySelector('.tc-stage');
                return !shell.classList.contains('is-cinema-entering') && stage && Number(getComputedStyle(stage).opacity) > 0.9;
            }, null, { timeout: 5000 });
            assert.deepEqual(errors, []);
            checks++;
            await page.close();
        }

        // 2. First-Encounter Gating (Hide vs Silhouette) & Visual Verification
        {
            // Early game (主线=0, 大学=0):
            // - Bosses (黑铁, 黑龙, 火凤, 翅虎, general, Singer, Guitar, Keyboard, 牛仔, 忍者BOSS) render as SILHOUETTE
            // - Hidden NPCs (外交部长, 前治安官, artist, 幸存老兵, 学生妹, 宝石线人, 大学校内 NPC) NEVER spawn
            // - Excluded NPCs (含 假肢仙人, Bat, soldier, fallen_city 市民, 黑仔, 诺亚同盟日常成员, The Serpent, 冷兵器商人, Tomboy, 厨师) evaluate to hidden
            const earlyProg = { chains: { '主线': 0, '大学': 0 }, finishedTasks: [] };
            const { page, errors, post } = await setupPage(browser, {
                init: {
                    timing: { total: 12, stepMs: 4000, holdFullMs: 200, switchFadeMs: 120 },
                    progress: earlyProg
                }
            });

            // 2a. Verify portrait encounter evaluation at 主线=0, 大学=0 (Tomboy, 冷兵器商人, 厨师 excluded -> hidden)
            await post(snapshot('cover', 1, { requestId: 'tr:20', imageId: '过场1' }));
            await page.waitForFunction(() => window.TransitionCinema && window.TransitionCinema.status().ready, null, { timeout: 10000 });
            const evalCheck = await page.evaluate(() => {
                const tc = window.TransitionCinema;
                return {
                    andy: tc.evaluatePortrait('Andy Law'),
                    sheriff: tc.evaluatePortrait('前治安官'),
                    kurogane: tc.evaluatePortrait('黑铁'),
                    general: tc.evaluatePortrait('general'),
                    singer: tc.evaluatePortrait('Singer'),
                    tomboy: tc.evaluatePortrait('Tomboy'),
                    meleeMerchant: tc.evaluatePortrait('冷兵器商人'),
                    chef: tc.evaluatePortrait('厨师'),
                    littleF: tc.evaluatePortrait('小F'),
                    barman: tc.evaluatePortrait('酒保'),
                    diplomat: tc.evaluatePortrait('黑铁会外交部长'),
                    peTeacher: tc.evaluatePortrait('体育老师'),
                    roommateM: tc.evaluatePortrait('室友-男'),
                    kendo: tc.evaluatePortrait('剑道社长'),
                    vanshuther: tc.evaluatePortrait('Vanshuther'),
                    ninja: tc.evaluatePortrait('忍者BOSS'),
                    prosthetic: tc.evaluatePortrait('假肢仙人'),
                    bat: tc.evaluatePortrait('Bat'),
                    soldier: tc.evaluatePortrait('soldier'),
                    researcher: tc.evaluatePortrait('researcher'),
                    shiteler: tc.evaluatePortrait('吸特乐'),
                    bartender: tc.evaluatePortrait('调酒师'),
                    heizi: tc.evaluatePortrait('黑仔'),
                    arius: tc.evaluatePortrait('Arius型'),
                    robotGirl: tc.evaluatePortrait('The Robot Girl'),
                    servent: tc.evaluatePortrait('The Servent'),
                    chazai: tc.evaluatePortrait('叉仔'),
                    paigu: tc.evaluatePortrait('排骨'),
                    abo: tc.evaluatePortrait('阿波'),
                    serpent: tc.evaluatePortrait('The Serpent'),
                    excluded: tc.evaluatePortrait('舞女')
                };
            });
            assert.deepEqual(evalCheck, {
                andy: 'unlocked',
                sheriff: 'hidden',
                kurogane: 'silhouette',
                general: 'silhouette',
                singer: 'silhouette',
                tomboy: 'hidden',
                meleeMerchant: 'hidden',
                chef: 'hidden',
                littleF: 'hidden',
                barman: 'hidden',
                diplomat: 'hidden',
                peTeacher: 'hidden',
                roommateM: 'hidden',
                kendo: 'hidden',
                vanshuther: 'hidden',
                ninja: 'silhouette',
                prosthetic: 'hidden',
                bat: 'hidden',
                soldier: 'hidden',
                researcher: 'hidden',
                shiteler: 'hidden',
                bartender: 'hidden',
                heizi: 'hidden',
                arius: 'hidden',
                robotGirl: 'hidden',
                servent: 'hidden',
                chazai: 'hidden',
                paigu: 'hidden',
                abo: 'hidden',
                serpent: 'hidden',
                excluded: 'hidden'
            });
            checks++;

            // 2b. Verify anyDefeated backup unlock at 主线=0, 大学=0 (excluded 体育老师 stays hidden)
            const defeatCheck = await page.evaluate(() => {
                const tc = window.TransitionCinema;
                const prog = {
                    chains: { '主线': 0, '大学': 0 },
                    finishedTasks: [],
                    defeatedUnits: ['敌人-摇滚公园御姐', '敌人-牛仔boss', '敌人-前治安官', '敌人-体育老师']
                };
                return {
                    singer: tc.evaluatePortrait('Singer', prog),
                    sheriff: tc.evaluatePortrait('前治安官', prog),
                    cowboy: tc.evaluatePortrait('牛仔', prog),
                    guitar: tc.evaluatePortrait('Guitar', prog),
                    keyboard: tc.evaluatePortrait('Keyboard', prog),
                    kurogane: tc.evaluatePortrait('黑铁', prog),
                    general: tc.evaluatePortrait('general', prog),
                    peTeacher: tc.evaluatePortrait('体育老师', prog)
                };
            });
            assert.deepEqual(defeatCheck, {
                singer: 'unlocked',
                sheriff: 'unlocked',
                cowboy: 'unlocked',
                guitar: 'silhouette',
                keyboard: 'silhouette',
                kurogane: 'silhouette',
                general: 'silhouette',
                peTeacher: 'hidden'
            });
            checks++;

            // 2c. Verify early-game rotation skips sectors with only hidden portraits,
            // late-game unlocks university/wasteland_outbreak, and a_corps never leaks to other sectors
            await page.evaluate(() => {
                window.__prevTiming = window.__CINEMA_TIMING__;
                window.__CINEMA_TIMING__ = { total: 1, stepMs: 15, holdFullMs: 15, switchFadeMs: 0 };
                window.__seenCinemaBgs = [];
                const img = document.querySelector('.tc-bg-img');
                if (img) {
                    window.__bgObserver = new MutationObserver(() => {
                        if (img.src) window.__seenCinemaBgs.push(img.src);
                    });
                    window.__bgObserver.observe(img, { attributes: true, attributeFilter: ['src'] });
                }
            });
            await post(snapshot('cover', 1, { requestId: 'tr:20b', imageId: '过场1' }));
            await page.waitForFunction(() => window.TransitionCinema.status().switchCount >= 8, null, { timeout: 10000 });
            const seenBgs = await page.evaluate(() => {
                if (window.__bgObserver) window.__bgObserver.disconnect();
                window.__CINEMA_TIMING__ = window.__prevTiming;
                return window.__seenCinemaBgs;
            });
            assert.ok(seenBgs.length >= 8, 'Expected at least 8 background transitions');
            const earlyBlockedBgs = [
                'university_campus.webp',
                'base_gate_hospital.webp',
                'fallen_sewer_gate.webp',
                'base_gate_waterworks.webp',
                'base_gate_bus_yard.webp',
                'base_gate_ring_road.webp',
                'commune_fort.webp',
                'constitutional_hq.webp'
            ];
            for (const blockedFile of earlyBlockedBgs) {
                assert.equal(seenBgs.some(u => u.includes(blockedFile)), false, `Early-game rotation must skip hidden-portrait background ${blockedFile}`);
            }

            const poolChecks = await page.evaluate(async () => {
                const tc = window.TransitionCinema;
                const early = { chains: { '主线': 0, '大学': 0 }, finishedTasks: [], defeatedUnits: [] };
                const late = { chains: { '主线': 78, '大学': 15 }, finishedTasks: [], defeatedUnits: [] };
                const mf = await fetch('assets/transition-cinema/manifest.json').then(r => r.json());
                const aCorpsSet = new Set(
                    Object.keys(mf.portraits).filter(k => mf.portraits[k].sector === 'a_corps')
                );
                const nonACorpsSectors = Object.keys(mf.sectors).filter(s => s !== 'a_corps');
                const leaks = [];
                for (const sec of nonACorpsSectors) {
                    const bgs = mf.sectors[sec].backgrounds || [];
                    for (let i = 0; i < 40; i++) {
                        const bg = bgs[i % bgs.length];
                        const pk = tc.poolForSector(sec, bg, late);
                        if (aCorpsSet.has(pk)) leaks.push({ sec, bg, pk });
                    }
                }
                const wastelandBgs = ['base_gate_hospital', 'fallen_sewer_gate', 'base_gate_waterworks', 'base_gate_bus_yard', 'base_gate_ring_road'];
                return {
                    earlyUni: tc.poolForSector('university', 'university_campus', early),
                    earlyWasteland: tc.poolForSector('wasteland_outbreak', 'base_gate_waterworks', early),
                    earlyCommune: tc.poolForSector('commune', 'commune_fort', early),
                    lateCommuneAll: Array.from({ length: 12 }, () => tc.poolForSector('commune', 'commune_fort', late)),
                    earlyConstitutional: tc.poolForSector('desert_polities', 'constitutional_hq', early),
                    lateConstitutional: tc.poolForSector('desert_polities', 'constitutional_hq', late),
                    lateUni: tc.poolForSector('university', 'university_campus', late),
                    lateWastelandAll: wastelandBgs.map(bg => tc.poolForSector('wasteland_outbreak', bg, late)),
                    leaks
                };
            });
            assert.equal(poolChecks.earlyUni, '', 'university must yield empty portrait before encounter');
            assert.equal(poolChecks.earlyWasteland, '', 'wasteland_outbreak must yield empty portrait before encounter');
            assert.equal(poolChecks.earlyCommune, '', 'commune must yield empty portrait before encounter');
            assert.deepEqual(poolChecks.lateCommuneAll, Array.from({ length: 12 }, () => '幸存老兵'), 'commune must always draw 幸存老兵 and never general');
            assert.equal(poolChecks.earlyConstitutional, '', 'desert_polities must yield empty portrait before encounter');
            assert.equal(poolChecks.lateConstitutional, '前治安官', 'desert_polities must draw 前治安官 once unlocked');
            assert.equal(poolChecks.lateUni, '学生妹', 'university must draw 学生妹 once unlocked');
            assert.deepEqual(poolChecks.lateWastelandAll, ['前治安官', '前治安官', '前治安官', '前治安官', '前治安官'], 'All 5 wasteland_outbreak backgrounds must draw 前治安官');
            assert.deepEqual(poolChecks.leaks, [], 'a_corps characters must never leak into other sectors');
            checks++;

            // Verify auto-pick in university / noah_skynet / blackiron never returns hidden NPCs
            const silhouetteShots = [
                { file: 'cinema-silhouette-blackiron.png', reqId: 'tr:21', bgId: 'blackiron_sanctum', portraitKey: '黑铁', tip: '黑铁会的高层堂主在正式交锋前，只会在过场传闻中留下黑色剪影。' },
                { file: 'cinema-silhouette-general.png', reqId: 'tr:22', bgId: 'warlord_citadel', portraitKey: 'general', tip: '莱昂利亚军阀最高委员仅在突破前哨与据点深处后才显露真容。' },
                { file: 'cinema-silhouette-singer.png', reqId: 'tr:23', bgId: 'fallen_street', portraitKey: 'Singer', tip: '摇滚公园的乐手们在街头主线抵达前，以黑影轮廓示人。' }
            ];
            for (const s of silhouetteShots) {
                await page.evaluate(cfg => {
                    window.__CINEMA_PICK__ = () => ({ bgId: cfg.bgId, portraitKey: cfg.portraitKey });
                }, s);
                await post(snapshot('cover', 1, { requestId: s.reqId, imageId: 'Andy', tip: s.tip }));
                await page.waitForFunction(bg => {
                    const st = window.TransitionCinema && window.TransitionCinema.status();
                    const shell = document.querySelector('.transition-shell');
                    const stage = document.querySelector('.tc-stage');
                    return st && st.visible && st.bgId === bg && !shell.classList.contains('is-cinema-entering') && stage && Number(getComputedStyle(stage).opacity) > 0.95;
                }, s.bgId, { timeout: 10000 });
                const silState = await page.evaluate(() => {
                    const st = window.TransitionCinema.status();
                    const c = document.querySelector('.tc-portrait-canvas');
                    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                    let opaque = 0, maxChannel = 0;
                    for (let i = 0; i < data.length; i += 64) {
                        if (data[i + 3] > 200) {
                            opaque++;
                            maxChannel = Math.max(maxChannel, data[i], data[i + 1], data[i + 2]);
                        }
                    }
                    return { st, opaque, maxChannel };
                });
                assert.equal(silState.st.portraitMode, 'silhouette', s.portraitKey + ' must render as silhouette before encounter');
                assert.ok(silState.opaque > 20, 'Silhouette must draw opaque pixels');
                assert.ok(silState.maxChannel <= 28, 'Silhouette interior must be pure black/obsidian without spoiled colors, got maxRGB=' + silState.maxChannel);
                await page.screenshot({ path: path.join(ARTIFACTS, s.file) });
                checks++;
            }

            // Test late-game progress via p.cinemaProgress (host projection override): general becomes unlocked in full color!
            await page.evaluate(() => {
                window.__CINEMA_PROGRESS__ = null;
                window.__CINEMA_PICK__ = () => ({ bgId: 'warlord_citadel', portraitKey: 'general' });
            });
            await post(snapshot('cover', 1, {
                requestId: 'tr:24',
                imageId: '过场1',
                tip: '主线深入并击败军阀据点后，将军在过场中解锁完整彩色立绘。',
                cinemaProgress: { chains: { '主线': 78, '大学': 15 }, finishedTasks: [] }
            }));
            await page.waitForFunction(() => {
                const st = window.TransitionCinema && window.TransitionCinema.status();
                const shell = document.querySelector('.transition-shell');
                const stage = document.querySelector('.tc-stage');
                return st && st.visible && st.bgId === 'warlord_citadel' && !shell.classList.contains('is-cinema-entering') && stage && Number(getComputedStyle(stage).opacity) > 0.95;
            }, null, { timeout: 10000 });
            const unlockedState = await page.evaluate(() => {
                const st = window.TransitionCinema.status();
                const c = document.querySelector('.tc-portrait-canvas');
                const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                let maxChannel = 0;
                for (let i = 0; i < data.length; i += 64) {
                    if (data[i + 3] > 200) maxChannel = Math.max(maxChannel, data[i], data[i + 1], data[i + 2]);
                }
                return { st, maxChannel };
            });
            assert.equal(unlockedState.st.portraitMode, 'unlocked');
            assert.ok(unlockedState.maxChannel > 80, 'Unlocked portrait must render full color pixels');
            await page.screenshot({ path: path.join(ARTIFACTS, 'cinema-unlocked-general.png') });
            checks++;

            assert.deepEqual(errors, []);
            await page.close();
        }

        // 3. Auto-Cycle ("条满则换图"), Error Recovery, Reveal Fade, Mutual Exclusivity & Report Suppression
        {
            const { page, errors, post } = await setupPage(browser, {
                init: {
                    timing: { total: 12, stepMs: 32, holdFullMs: 55, switchFadeMs: 40 },
                    progress: { chains: { '主线': 78, '大学': 15 }, finishedTasks: [] }
                }
            });
            await post(snapshot('cover', 1, { imageId: '黑铁众' }));
            await page.waitForFunction(() => {
                const st = window.TransitionCinema && window.TransitionCinema.status();
                return st && st.visible && !st.entering;
            }, null, { timeout: 10000 });
            checks++;

            const imgStyle = await page.locator('#transition-image').evaluate(el => ({
                filter: getComputedStyle(el).filter,
                opacity: getComputedStyle(el).opacity,
                width: el.getBoundingClientRect().width
            }));
            assert.deepEqual(imgStyle, { filter: 'none', opacity: '1', width: 1024 });
            checks++;

            const domCheck = await page.evaluate(() => {
                const topBar = document.querySelector('.tc-bar-top');
                const botBar = document.querySelector('.tc-bar-bottom');
                const pStage = document.querySelector('.tc-portrait-stage');
                const copy = document.querySelector('.transition-copy');
                return {
                    topBorderWidth: getComputedStyle(topBar).borderBottomWidth,
                    botBorderWidth: getComputedStyle(botBar).borderTopWidth,
                    barZ: Number(getComputedStyle(topBar).zIndex),
                    portraitZ: Number(getComputedStyle(pStage).zIndex),
                    copyZ: Number(getComputedStyle(copy).zIndex),
                    segCount: document.querySelectorAll('#transition-activity .tc-seg').length,
                    titleText: document.getElementById('transition-title').textContent
                };
            });
            assert.equal(domCheck.topBorderWidth, '0px');
            assert.equal(domCheck.botBorderWidth, '0px');
            assert.ok(domCheck.portraitZ > domCheck.barZ && domCheck.copyZ > domCheck.portraitZ);
            assert.equal(domCheck.segCount, 12);
            assert.ok(domCheck.titleText.includes('黑铁会'));
            checks++;

            const st1 = await page.evaluate(() => window.TransitionCinema.status());
            await post(snapshot('loading', 2, { imageId: '黑铁众' }));
            await page.waitForFunction(
                () => window.TransitionCinema.status().switchCount >= 1
                    && !document.getElementById('transition-cinema').classList.contains('is-switching'),
                null,
                { timeout: 10000 }
            );
            const st2 = await page.evaluate(() => window.TransitionCinema.status());
            assert.notEqual(st2.bgId, st1.bgId);
            assert.ok(st2.filled < 12);
            checks++;

            // Error pauses auto-cycle & exposes Retry/Return cleanly
            await post(snapshot('error', 3, { imageId: '黑铁众' }));
            await page.locator('#transition-actions').waitFor({ state: 'visible' });
            await page.waitForTimeout(240);
            assert.equal(await page.locator('#transition-title').textContent(), '场景加载失败');
            assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('transition-activity')).display), 'none');
            await page.screenshot({ path: path.join(ARTIFACTS, 'cinema-error.png') });
            checks++;

            // Reveal completes & clears cinema cleanly
            await post(snapshot('reveal', 4, { imageId: '黑铁众', revealAllowed: true }));
            await page.waitForFunction(() => outbox.some(m => m.kind === 'revealed'));
            assert.equal(await page.evaluate(() => window.TransitionCinema.status().active), false);
            assert.equal(await page.locator('#transition').isVisible(), false);
            assert.deepEqual(errors, []);
            checks++;
            await page.close();
        }

        // 4. Breathing Exclusivity, Opt-Out, Settlement Suppression, Reduced Motion
        {
            const b = await setupPage(browser, { init: { breathing: true } });
            await b.post(snapshot('cover', 1));
            await b.page.waitForFunction(() => window.TransitionBreathing && window.TransitionBreathing.status().ready, null, { timeout: 10000 });
            assert.equal(await b.page.locator('#transition-figure').isVisible(), true);
            assert.equal(await b.page.evaluate(() => window.TransitionCinema.status().active), false);
            assert.deepEqual(b.errors, []);
            checks++;
            await b.page.close();

            const optOut = await setupPage(browser, { init: { disableCinema: true } });
            await optOut.post(snapshot('cover', 1));
            await optOut.page.waitForFunction(() => outbox.some(m => m.kind === 'covered'));
            assert.equal(await optOut.page.evaluate(() => window.TransitionCinema.status().active), false);
            assert.deepEqual(optOut.errors, []);
            checks++;
            await optOut.page.close();

            const rep = await setupPage(browser, { init: {} });
            const frozen = {
                v: 1, runId: 'run:cinema2', stageName: '黑铁会 · 结算测试', difficulty: '简单', outcome: 'victory',
                activeFrames: 240, totalKills: 1, omittedKillTypes: 0, totalItemGains: 0, totalItemLosses: 0,
                omittedItemFlowTypes: 0, rewardRollOmissions: 0, rewardStashed: true,
                kills: [{ key: 'enemy:1', displayName: '敌人', iconName: '', doll: null, eliteLevel: 0, count: 1 }], itemFlows: []
            };
            await rep.post(snapshot('cover', 1, {
                version: 2, report: frozen, reportVisible: true, reportHandoff: false, reportReady: false
            }));
            await rep.page.waitForFunction(() => outbox.some(m => m.kind === 'covered'));
            assert.equal(await rep.page.locator('#transition-report').isVisible(), true);
            assert.equal(await rep.page.evaluate(() => window.TransitionCinema.status().active), false);
            assert.deepEqual(rep.errors, []);
            checks++;
            await rep.page.close();

            const rm = await setupPage(browser, {
                reducedMotion: true,
                init: { timing: { total: 12, stepMs: 25, holdFullMs: 25, switchFadeMs: 20 } }
            });
            await rm.post(snapshot('cover', 1, { imageId: '诺亚方舟1' }));
            await rm.page.waitForFunction(() => window.TransitionCinema && window.TransitionCinema.status().visible, null, { timeout: 10000 });
            const after = await rm.page.evaluate(() => new Promise(r => setTimeout(() => r(window.TransitionCinema.status()), 500)));
            assert.equal(after.reducedMotion, true);
            assert.equal(after.entering, false);
            assert.equal(after.filled, 6);
            assert.equal(after.switchCount, 0);
            await rm.page.evaluate(() => {
                window.__rmRevealedFilled = null;
                const origPush = window.outbox.push.bind(window.outbox);
                window.outbox.push = function (m) {
                    if (m && m.kind === 'revealed' && window.TransitionCinema) {
                        window.__rmRevealedFilled = window.TransitionCinema.status().filled;
                    }
                    return origPush(m);
                };
            });
            await rm.post(snapshot('reveal', 2, { imageId: '诺亚方舟1', revealAllowed: true }));
            await rm.page.waitForFunction(() => window.outbox.some(m => m.kind === 'revealed'), null, { timeout: 5000 });
            assert.equal(await rm.page.evaluate(() => window.__rmRevealedFilled), 12);
            assert.equal(await rm.page.locator('#transition').isVisible(), false);
            assert.deepEqual(rm.errors, []);
            checks++;
            await rm.page.close();
        }

        // 5. Full-Bar Reveal Completion Sweep ("加载满再淡出") & Mid-Sweep Cancellation
        {
            const sweep = await setupPage(browser, {
                init: {
                    timing: { total: 12, stepMs: 4000, holdFullMs: 240, revealStepMs: 28, revealMinMs: 90, revealMaxMs: 320, revealHoldMs: 420 },
                    progress: { chains: { '主线': 78, '大学': 15 }, finishedTasks: [] }
                }
            });
            await sweep.page.evaluate(() => {
                window.__cinemaRevealRecord = null;
                window.__CINEMA_PICK__ = () => ({ bgId: 'base_gate_checkpoint', portraitKey: 'Andy Law' });
                const origPush = window.outbox.push.bind(window.outbox);
                window.outbox.push = function (m) {
                    if (m && m.kind === 'revealed' && window.TransitionCinema) {
                        const st = window.TransitionCinema.status();
                        window.__cinemaRevealRecord = {
                            filled: st.filled,
                            active: st.active
                        };
                    }
                    return origPush(m);
                };
            });

            await sweep.post(snapshot('cover', 1, { requestId: 'tr:50', imageId: 'Andy' }));
            await sweep.page.waitForFunction(() => {
                const st = window.TransitionCinema && window.TransitionCinema.status();
                return st && st.visible && !st.entering;
            }, null, { timeout: 10000 });
            const initialStatus = await sweep.page.evaluate(() => window.TransitionCinema.status());
            assert.equal(initialStatus.filled, 1, 'Normal slide starts at filled=1');

            // Trigger immediate reveal while filled=1: must sweep cleanly to 12/12 before emitting revealed
            await sweep.post(snapshot('reveal', 2, { requestId: 'tr:50', imageId: 'Andy', revealAllowed: true }));
            const earlyEmitted = await sweep.page.evaluate(() => window.outbox.some(m => m.kind === 'revealed'));
            assert.equal(earlyEmitted, false, 'Must not emit revealed while progress bar has not filled to 12');

            await sweep.page.waitForFunction(() => {
                const st = window.TransitionCinema && window.TransitionCinema.status();
                const act = document.getElementById('transition-activity');
                return st && st.filled === 12 && act && act.classList.contains('is-full');
            }, null, { timeout: 5000 });
            await sweep.page.waitForTimeout(110);
            const fullCheck = await sweep.page.evaluate(() => {
                const st = window.TransitionCinema.status();
                const act = document.getElementById('transition-activity');
                return {
                    filled: st.filled,
                    isFull: !!(act && act.classList.contains('is-full')),
                    revealedYet: window.outbox.some(m => m.kind === 'revealed')
                };
            });
            assert.deepEqual(fullCheck, { filled: 12, isFull: true, revealedYet: false }, 'Progress bar must reach 12/12 full glow before fade completes');
            await sweep.page.screenshot({ path: path.join(ARTIFACTS, 'cinema-full-bar.png') });

            await sweep.page.waitForFunction(() => window.outbox.some(m => m.kind === 'revealed'), null, { timeout: 5000 });
            const rec = await sweep.page.evaluate(() => window.__cinemaRevealRecord);
            assert.deepEqual(rec, { filled: 12, active: false }, 'Cinema must reach 12/12 and deactivate cleanly before revealed receipt');
            assert.equal(await sweep.page.locator('#transition').isVisible(), false);
            checks++;

            // Mid-finishReveal cancellation by replacement cover requestId
            await sweep.page.evaluate(() => {
                window.__CINEMA_TIMING__ = { total: 12, stepMs: 4000, holdFullMs: 240, revealStepMs: 40, revealMinMs: 220, revealMaxMs: 440, revealHoldMs: 800 };
                window.__CINEMA_PICK__ = () => ({ bgId: 'blackiron_sanctum', portraitKey: '黑铁' });
            });
            await sweep.post(snapshot('cover', 1, { requestId: 'tr:51', imageId: '黑铁众' }));
            await sweep.page.waitForFunction(() => {
                const st = window.TransitionCinema && window.TransitionCinema.status();
                return st && st.visible && !st.entering;
            }, null, { timeout: 10000 });
            await sweep.post(snapshot('reveal', 2, { requestId: 'tr:51', imageId: '黑铁众', revealAllowed: true }));
            await sweep.page.waitForFunction(() => window.TransitionCinema.status().finishing === true, null, { timeout: 5000 });

            // Interrupt sweep with replacement request tr:52
            await sweep.post(snapshot('cover', 1, { requestId: 'tr:52', imageId: 'Andy' }));
            await sweep.page.waitForTimeout(600);
            await sweep.page.waitForFunction(() => {
                const st = window.TransitionCinema && window.TransitionCinema.status();
                return st && st.visible && !st.entering;
            }, null, { timeout: 10000 });
            const cancelState = await sweep.page.evaluate(() => ({
                oldRevealed: window.outbox.some(m => m.requestId === 'tr:51' && m.kind === 'revealed'),
                finishing: window.TransitionCinema.status().finishing
            }));
            assert.equal(cancelState.oldRevealed, false, 'Interrupted reveal sweep must never emit revealed');
            assert.equal(cancelState.finishing, false, 'Replacement cover must reset finishing state');
            assert.equal(await sweep.page.locator('#transition').isVisible(), true);
            assert.deepEqual(sweep.errors, []);
            checks++;
            await sweep.page.close();
        }

        console.log('Scene transition cinema checks passed: ' + checks + ' (Playwright Edge fixture)');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
    server.close();
});
