#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const root = path.resolve(__dirname, '..');
const playwrightPath = process.env.CF7_PLAYWRIGHT_PATH
  || path.join(root, 'launcher', 'perf', 'node_modules', 'playwright');

function edgeExecutable() {
  const candidates = [
    process.env.CF7_SETTINGS_BROWSER_PATH,
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null
  ].filter(Boolean);
  return candidates.find(candidate => fs.existsSync(candidate));
}

function contentType(file) {
  const ext = path.extname(file).toLowerCase();
  return ({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
    '.css':'text/css; charset=utf-8','.md':'text/markdown; charset=utf-8',
    '.json':'application/json; charset=utf-8','.png':'image/png','.jpg':'image/jpeg',
    '.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.woff2':'font/woff2'})[ext]
    || 'application/octet-stream';
}

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname)
        .replace(/^\/+/, '');
      const file = path.resolve(root, pathname);
      const relative = path.relative(root, file);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        response.writeHead(403); response.end(); return;
      }
      fs.readFile(file, (error, data) => {
        if (error) { response.writeHead(404); response.end(); return; }
        response.writeHead(200, {'Content-Type':contentType(file),'Cache-Control':'no-store'});
        response.end(data);
      });
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function near(actual, expected, label, tolerance) {
  tolerance = tolerance == null ? 1 : tolerance;
  assert(Math.abs(actual - expected) <= tolerance,
    label + ': expected ' + expected + ', got ' + actual);
}

async function runPerformanceControls(page, viewport, screenshotDir) {
  let checked = 0;
  const selector = key => '[data-performance-key="' + key + '"]';
  const performanceWrites = () => page.evaluate(() => window.__settingsHarness.sent.filter(message =>
    message.cmd === 'host_set' && /^performance/.test(message.payload.key)));
  const savedState = () => page.evaluate(() => window.__settingsHarness.model.hostPrefs.performance);
  const waitSaved = () => page.waitForFunction(() => {
    const message = document.querySelector('.settings-performance-message');
    return message && message.textContent.includes('关闭设置后再核对实际画质');
  });

  await page.click('.settings-tab[data-tab="visual"]');
  await page.locator('.settings-performance').scrollIntoViewIfNeeded();
  const layout = await page.evaluate(() => {
    const group = document.querySelector('.settings-performance');
    const content = document.querySelector('.settings-content');
    const box = group.getBoundingClientRect();
    return {
      clientWidth:content.clientWidth, scrollWidth:content.scrollWidth,
      controls:Array.from(group.querySelectorAll('select,button')).map(node => {
        const rect = node.getBoundingClientRect();
        return {left:rect.left,right:rect.right,width:rect.width,height:rect.height};
      }),
      left:box.left, right:box.right
    };
  });
  assert(layout.scrollWidth <= layout.clientWidth + 1, 'performance fields must not add horizontal overflow');
  assert(layout.controls.every(control => control.left >= layout.left - 1 && control.right <= layout.right + 1
    && control.height >= 20 && control.width >= 20));
  assert.strictEqual(await page.locator('.settings-performance-undo').isDisabled(), true);
  assert.strictEqual(await page.locator('.settings-performance-apply').isDisabled(), true);
  checked++;

  const beforeDraft = await page.evaluate(() => window.__settingsHarness.sent.length);
  await page.selectOption(selector('preset'), 'performance');
  await page.selectOption(selector('maxRenderHeight'), '540');
  await page.selectOption(selector('mode'), 'fixed');
  await page.locator('.settings-performance-reset').click();
  assert.strictEqual(await page.inputValue(selector('preset')), 'performance');
  assert.strictEqual(await page.inputValue(selector('maxRenderHeight')), '540');
  assert.strictEqual(await page.inputValue(selector('mode')), 'auto');
  assert.strictEqual(await page.evaluate(() => window.__settingsHarness.sent.length), beforeDraft,
    'editing and restoring performance recommendations must remain a local draft');
  assert.strictEqual(await page.locator('.settings-footer .primary').isDisabled(), true,
    'performance drafts must not make the AS2 save action dirty');
  checked++;

  await page.locator(selector('preset')).focus();
  await page.keyboard.press('Tab');
  assert.strictEqual(await page.evaluate(() => document.activeElement.getAttribute('data-performance-key')), 'mode');
  await page.keyboard.press('Tab');
  assert.strictEqual(await page.evaluate(() => document.activeElement.getAttribute('data-performance-key')), 'maxRenderHeight');
  checked++;

  await page.selectOption(selector('preset'), 'quality');
  await page.selectOption(selector('mode'), 'fixed');
  const untouched = await page.evaluate(() => ({settings:window.__settingsHarness.model.settings,
    tutorial:window.__settingsHarness.model.hostPrefs.tutorialsAutoOpen}));
  await page.evaluate(() => window.__settingsHarness.failNextPerformanceSave());
  await page.locator('.settings-performance-apply').click();
  await page.waitForSelector('.settings-performance-message[data-state="error"]');
  assert.deepStrictEqual((await savedState()).current, {preset:'balanced',mode:'auto',maxRenderHeight:0});
  assert.strictEqual(await page.inputValue(selector('preset')), 'quality');
  assert.strictEqual(await page.inputValue(selector('mode')), 'fixed');
  assert.strictEqual(await page.inputValue(selector('maxRenderHeight')), '540');
  assert.strictEqual(await page.locator('.settings-performance-apply').isEnabled(), true);
  checked++;

  await page.locator('.settings-performance-apply').click();
  await waitSaved();
  const write = (await performanceWrites()).pop();
  assert.deepStrictEqual(write.payload, {v:1,key:'performance',value:{preset:'quality',mode:'fixed',maxRenderHeight:540}});
  assert.deepStrictEqual(await savedState(), {v:1,current:write.payload.value,
    previous:{preset:'balanced',mode:'auto',maxRenderHeight:0}});
  assert.deepStrictEqual(await page.evaluate(() => ({settings:window.__settingsHarness.model.settings,
    tutorial:window.__settingsHarness.model.hostPrefs.tutorialsAutoOpen})), untouched);
  assert.strictEqual(await page.locator('.settings-performance-apply').isDisabled(), true);
  if (screenshotDir) await page.screenshot({path:path.join(screenshotDir,
    viewport.width + 'x' + viewport.height + '-visual-performance.png')});
  checked++;

  await page.selectOption(selector('maxRenderHeight'), '720');
  await page.evaluate(() => window.__settingsHarness.failNextPerformanceSave());
  await page.locator('.settings-performance-apply').click();
  await page.waitForSelector('.settings-performance-message[data-state="error"]');
  assert.deepStrictEqual(await savedState(), {v:1,current:{preset:'quality',mode:'fixed',maxRenderHeight:540},
    previous:{preset:'balanced',mode:'auto',maxRenderHeight:0}});
  assert.strictEqual(await page.locator('.settings-performance-undo').isEnabled(), true,
    'save rollback must retain the last successful undo point');
  checked++;

  await page.selectOption(selector('mode'), 'auto');
  await page.selectOption(selector('maxRenderHeight'), '720');
  await page.locator('.settings-performance-undo').click();
  await waitSaved();
  assert.deepStrictEqual((await performanceWrites()).pop().payload, {v:1,key:'performanceUndo',value:true});
  assert.deepStrictEqual(await savedState(), {v:1,current:{preset:'balanced',mode:'auto',maxRenderHeight:0},previous:null});
  assert.strictEqual(await page.locator('.settings-performance-undo').isDisabled(), true);
  assert.deepStrictEqual(await page.evaluate(() => window.__settingsHarness.model.settings), untouched.settings);
  checked++;

  await page.selectOption(selector('preset'), 'quality');
  await page.selectOption(selector('maxRenderHeight'), '540');
  await page.selectOption(selector('mode'), 'fixed');
  await page.locator('.settings-performance-apply').click();
  await waitSaved();
  await page.evaluate(() => window.__settingsHarness.reopen());
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  await page.click('.settings-tab[data-tab="visual"]');
  assert.strictEqual(await page.inputValue(selector('preset')), 'quality');
  assert.strictEqual(await page.inputValue(selector('mode')), 'fixed');
  assert.strictEqual(await page.inputValue(selector('maxRenderHeight')), '540');
  assert.strictEqual(await page.locator('.settings-performance-undo').isEnabled(), true);
  checked++;

  // Malformed success reconciles once while preserving unrelated game drafts.
  await page.click('.settings-tab[data-tab="common"]');
  await page.locator('.settings-audio-grid input[type="range"]').first().evaluate(input => {
    input.value = '42'; input.dispatchEvent(new Event('input', {bubbles:true}));
  });
  await page.click('.settings-tab[data-tab="visual"]');
  await page.selectOption(selector('mode'), 'auto');
  const beforeMalformed = (await performanceWrites()).length;
  await page.evaluate(() => window.__settingsHarness.malformNextPerformanceResponse());
  await page.locator('.settings-performance-apply').click();
  await page.waitForFunction(() => {
    const control = document.querySelector('[data-performance-key="mode"]');
    return control && control.value === 'auto' && !control.disabled
      && document.querySelector('.settings-status').textContent.includes('已与游戏状态同步');
  });
  assert.strictEqual((await performanceWrites()).length, beforeMalformed + 1);
  assert.strictEqual((await savedState()).current.mode, 'auto');
  await page.click('.settings-tab[data-tab="common"]');
  assert.strictEqual(await page.locator('.settings-audio-grid input[type="range"]').first().inputValue(), '42');
  assert.strictEqual(await page.locator('.settings-footer .primary').isEnabled(), true);
  assert.strictEqual(await page.evaluate(() => window.__settingsHarness.model.settings.setGlobalVolume), 80);
  checked++;

  // Timeout plus failed snapshot keeps the latch and draft until a fresh successful read.
  await page.click('.settings-tab[data-tab="visual"]');
  await page.selectOption(selector('mode'), 'fixed');
  const beforeTimeout = (await performanceWrites()).length;
  await page.evaluate(() => {
    window.__settingsHarness.dropNextResponse('host_set');
    window.__settingsHarness.failNextSnapshot();
  });
  await page.locator('.settings-performance-apply').click();
  await page.waitForFunction(() => document.querySelector('.settings-status').textContent.includes('修改仍保持锁定'));
  assert.strictEqual(await page.locator('.settings-performance').count(), 0);
  assert.strictEqual((await performanceWrites()).length, beforeTimeout + 1);
  await page.locator('.settings-empty button').click();
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  assert.strictEqual(await page.inputValue(selector('mode')), 'fixed');
  await page.click('.settings-tab[data-tab="common"]');
  assert.strictEqual(await page.locator('.settings-audio-grid input[type="range"]').first().inputValue(), '42');
  assert.strictEqual((await performanceWrites()).length, beforeTimeout + 1);
  checked++;

  // Replaced document rejects stale response.
  await page.click('.settings-tab[data-tab="visual"]');
  await page.selectOption(selector('mode'), 'auto');
  await page.evaluate(() => window.__settingsHarness.holdNextResponse('host_set'));
  await page.locator('.settings-performance-apply').click();
  await page.evaluate(() => window.__settingsHarness.reopen());
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  await page.click('.settings-tab[data-tab="visual"]');
  await page.selectOption(selector('preset'), 'performance');
  await page.evaluate(() => window.__settingsHarness.releaseResponse());
  assert.strictEqual(await page.inputValue(selector('preset')), 'performance');
  assert.strictEqual(await page.locator('.settings-performance-apply').isEnabled(), true);
  checked++;

  // Malformed performance state degrades cleanly without locking other Host controls.
  const validState = await savedState();
  await page.evaluate(() => {
    window.__settingsHarness.model.hostPrefs.performance.current.maxRenderHeight = '540';
    window.__settingsHarness.reopen();
  });
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  await page.click('.settings-tab[data-tab="visual"]');
  assert.strictEqual(await page.locator('[data-performance-key]').count(), 0);
  assert((await page.locator('.settings-performance-message').textContent()).includes('暂不可用'));
  await page.click('.settings-tab[data-tab="prefs"]');
  assert.strictEqual(await page.locator('[data-host-key="tutorialsAutoOpen"]').isEnabled(), true);
  await page.evaluate(state => {
    window.__settingsHarness.model.hostPrefs.performance = state;
    window.__settingsHarness.reopen();
  }, validState);
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  await page.click('.settings-tab[data-tab="visual"]');
  checked++;

  // Other Host preferences finishing across tab switches retain performance draft.
  await page.selectOption(selector('preset'), 'performance');
  await page.selectOption(selector('maxRenderHeight'), '720');
  const beforeOtherHost = (await performanceWrites()).length;
  await page.evaluate(() => window.__settingsHarness.holdNextResponse('host_set'));
  await page.click('.settings-tab[data-tab="prefs"]');
  await page.locator('[data-host-key="introEnabled"]').click();
  await page.click('.settings-tab[data-tab="keys"]');
  await page.click('.settings-tab[data-tab="prefs"]');
  await page.evaluate(() => window.__settingsHarness.releaseResponse());
  assert.strictEqual(await page.locator('[data-host-key="introEnabled"]').isChecked(), false);
  await page.click('.settings-tab[data-tab="visual"]');
  assert.strictEqual(await page.inputValue(selector('preset')), 'performance');
  assert.strictEqual(await page.inputValue(selector('maxRenderHeight')), '720');
  assert.strictEqual((await performanceWrites()).length, beforeOtherHost);
  checked++;

  await page.click('.settings-tab[data-tab="prefs"]');
  await page.evaluate(() => window.__settingsHarness.dropNextResponse('host_set'));
  await page.locator('[data-host-key="introEnabled"]').click();
  await page.waitForFunction(() => {
    const checkbox = document.querySelector('[data-host-key="introEnabled"]');
    return checkbox && checkbox.checked
      && document.querySelector('.settings-status').textContent.includes('已与游戏状态同步');
  });
  await page.click('.settings-tab[data-tab="visual"]');
  assert.strictEqual(await page.inputValue(selector('preset')), 'performance');
  assert.strictEqual(await page.inputValue(selector('maxRenderHeight')), '720');
  assert.strictEqual(await page.locator('.settings-performance-apply').isEnabled(), true);
  assert.strictEqual((await performanceWrites()).length, beforeOtherHost);
  checked++;
  await page.evaluate(() => window.__settingsHarness.reopen());
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  return checked;
}

async function runViewport(browser, baseUrl, viewport, screenshotDir) {
  const page = await browser.newPage({viewport});
  const pageErrors = [];
  const failedRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message || String(error)));
  page.on('requestfailed', request => failedRequests.push(request.url()));
  await page.route('https://cfn-fonts.local/**', route => route.fulfill({status:204, body:''}));
  await page.goto(baseUrl, {waitUntil:'load'});
  await page.waitForSelector('.settings-panel .settings-rescue-strip');
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  await page.evaluate(async () => {
    const panel = document.querySelector('.settings-panel');
    const finite = panel.getAnimations().filter(animation =>
      Number.isFinite(animation.effect.getTiming().iterations));
    await Promise.all(finite.map(animation => animation.finished.catch(() => {})));
  });

  // ── 1. Page 1 ("常用" 驾驶舱) zero-scroll & 6 core controls ──
  const layout = await page.evaluate(() => {
    function rect(selector) {
      const value = document.querySelector(selector).getBoundingClientRect();
      return {x:value.x,y:value.y,width:value.width,height:value.height,bottom:value.bottom};
    }
    const mainEl = document.querySelector('.settings-content');
    return {
      content:rect('#panel-content'),
      header:rect('.settings-terminal-header'),
      tabs:rect('.settings-tabs'),
      main:rect('.settings-content'),
      panel:rect('.settings-panel'),
      common:rect('.settings-game-common'),
      rescue:rect('.settings-rescue-strip'),
      homeCheat:rect('.settings-home-cheat-bar'),
      cameraEntry:rect('.settings-camera-entry'),
      footer:rect('.settings-footer'),
      terminal:document.querySelector('.settings-panel').classList.contains('settings-terminal-shell'),
      workbench:document.querySelector('.settings-panel').classList.contains('workbench-shell'),
      brand:document.querySelector('.settings-brand-seal').textContent.trim(),
      tabLabels:Array.from(document.querySelectorAll('.settings-tab')).map(tab => tab.textContent.trim()),
      scrollTop:mainEl.scrollTop,
      scrollHeight:mainEl.scrollHeight,
      clientHeight:mainEl.clientHeight,
      scrollWidth:mainEl.scrollWidth,
      clientWidth:mainEl.clientWidth
    };
  });
  near(layout.content.x, 0, 'panel-content x');
  near(layout.content.y, 0, 'panel-content y');
  near(layout.content.width, viewport.width, 'panel-content width');
  near(layout.content.height, viewport.height, 'panel-content height');
  near(layout.panel.width, layout.content.width, 'settings panel width', 2);
  near(layout.panel.height, layout.content.height, 'settings panel height', 2);
  assert(layout.terminal, 'settings must use the launcher terminal shell');
  assert(!layout.workbench, 'settings must not inherit the workbench shell');
  assert.strictEqual(layout.brand, 'CF7:ME');
  assert.deepStrictEqual(layout.tabLabels, ['常用','画面与战斗','键位','界面与音频']);
  assert(layout.tabs.y >= layout.header.y && layout.tabs.bottom <= layout.header.bottom + 1,
    'all four tabs must share the launcher header row');
  near(layout.main.y, layout.header.bottom, 'content begins directly below the launcher header');
  assert.strictEqual(layout.scrollTop, 0);
  assert(layout.scrollHeight <= layout.clientHeight + 2,
    'common cockpit must fit in one screen without vertical scroll: ' + layout.scrollHeight + ' vs ' + layout.clientHeight);
  assert(layout.scrollWidth <= layout.clientWidth + 1, 'common cockpit must not overflow horizontally');
  assert(layout.rescue.bottom <= layout.main.bottom && layout.rescue.y >= layout.main.y);
  assert(layout.homeCheat.bottom <= layout.main.bottom + 1 && layout.homeCheat.y >= layout.main.y);
  assert(layout.cameraEntry.bottom <= layout.main.bottom + 1 && layout.cameraEntry.y >= layout.main.y);
  assert.strictEqual(await page.getByRole('button', {name:'试听界面音效'}).count(), 1);
  assert.strictEqual(await page.locator('#settings-home-cheat-input').count(), 1);
  assert.strictEqual(await page.locator('.settings-home-cheat .settings-cheat-help-open').count(), 1);
  assert.strictEqual(await page.locator('.settings-panel [title]').count(), 0);
  assert.strictEqual(await page.locator('.settings-camera-inline-viewport img').count(), 1);

  // Verify PanelTooltip appears on hover AND clears immediately on tab switch (no ghost tooltip).
  const rescueButton = page.getByRole('button', {name:'立即返回基地'});
  await rescueButton.hover();
  await page.waitForFunction(() => window.PanelTooltip && PanelTooltip.isVisible());
  assert((await page.locator('#panel-tooltip').textContent()).includes('立即跳过当前流程并返回基地'));
  await page.click('.settings-tab[data-tab="visual"]');
  assert.strictEqual(await page.evaluate(() => window.PanelTooltip && PanelTooltip.isVisible()), false,
    'switching tabs must immediately hide active tooltip');
  await page.click('.settings-tab[data-tab="common"]');

  if (screenshotDir) {
    fs.mkdirSync(screenshotDir, {recursive:true});
    await page.screenshot({path:path.join(screenshotDir, viewport.width + 'x' + viewport.height + '-common.png')});
  }

  // Test inline camera zoom live scaling and strict 16:9 aspect ratio on Page 1.
  const inlineCameraRect = await page.locator('.settings-camera-inline-viewport').boundingBox();
  assert(inlineCameraRect && Math.abs((inlineCameraRect.width / inlineCameraRect.height) - (16 / 9)) < 0.02,
    'inline camera viewport must keep exact 16:9 ratio: ' + JSON.stringify(inlineCameraRect));
  await page.locator('.settings-camera-zoom-row input[type="range"]').evaluate(input => {
    input.value = '1.8'; input.dispatchEvent(new Event('input', {bubbles:true}));
  });
  assert.strictEqual(await page.locator('.settings-camera-inline-hud').textContent(), '1.8×');
  const inlineCamMode = await page.locator('.settings-camera-inline-viewport img').getAttribute('data-preview-mode');
  assert.strictEqual(inlineCamMode, 'as2_exact');
  assert.strictEqual(await page.locator('.settings-dirty-badge').isVisible(), true);

  // Test custom in-panel close confirm modal (no native window.confirm).
  await page.locator('.settings-terminal-close').click();
  await page.waitForSelector('.settings-confirm-modal');
  await page.evaluate(async () => {
    const layer = document.querySelector('.settings-confirm-layer');
    if (layer && layer.getAnimations) {
      await Promise.all(layer.getAnimations().map(a => a.finished.catch(() => {})));
    }
  });
  assert.strictEqual(await page.evaluate(() => window.PanelTooltip && PanelTooltip.isVisible()), false,
    'opening close-confirm modal must dismiss hover tooltip');
  if (screenshotDir) {
    await page.screenshot({path:path.join(screenshotDir, viewport.width + 'x' + viewport.height + '-close-confirm.png')});
  }
  await page.keyboard.press('Escape');
  assert.strictEqual(await page.locator('.settings-confirm-modal').count(), 0);
  await page.locator('.settings-camera-reset-inline').click();
  assert.strictEqual(await page.locator('.settings-camera-inline-hud').textContent(), '1.0×');

  // ── 2. Page 2 ("画面与战斗") Live HitNumber Sandbox + Andy Law Portrait Compare ──
  await page.click('.settings-tab[data-tab="visual"]');
  await page.waitForSelector('.settings-hit-preview-canvas');
  await page.waitForFunction(() => {
    const telemetry = document.querySelector('.settings-hit-telemetry');
    return telemetry && telemetry.textContent.includes('可见行');
  });
  const hitCanvasPixels = await page.evaluate(() => {
    const canvas = document.querySelector('.settings-hit-preview-canvas');
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let nonZero = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonZero++;
    return nonZero;
  });
  assert(hitCanvasPixels > 500, 'live hit-number preview canvas must draw visible pixels: ' + hitCanvasPixels);
  if (screenshotDir) {
    await page.screenshot({path:path.join(screenshotDir, viewport.width + 'x' + viewport.height + '-visual-top.png')});
  }

  // Switch damage mode and worldRowLimit live via quick chip.
  await page.locator('.settings-hit-sandbox [data-host-segment="hitNumberMode"] [data-value="total"]').click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.hitNumberMode === 'total');
  await page.locator('.settings-limit-chips [data-limit="12"]').click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.hitNumberWorldRowLimit === 12);

  // Scroll to Andy Law portrait comparison & verify both portrait cards render real images.
  await page.locator('.settings-portrait-picker').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const canvases = document.querySelectorAll('.settings-portrait-canvas');
    if (canvases.length !== 2) return false;
    return Array.from(canvases).every(c => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let nonZero = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) nonZero++;
      return nonZero > 200;
    });
  }, {timeout:5000});
  if (screenshotDir) {
    await page.screenshot({path:path.join(screenshotDir, viewport.width + 'x' + viewport.height + '-visual-portrait.png')});
  }
  await page.locator('.settings-portrait-card[data-portrait-type="2"]').click();
  assert.strictEqual(await page.locator('.settings-portrait-card[data-portrait-type="2"]').getAttribute('aria-pressed'), 'true');
  // Discard portrait draft before testing remaining flows cleanly.
  await page.getByRole('button', {name:'放弃游戏改动'}).click();
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));

  // ── 3. Page 3 ("键位") 36 keys zero-scroll + search filter ──
  await page.click('.settings-tab[data-tab="keys"]');
  const keyState = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('.settings-key-row'));
    const gaps = rows.map(row => {
      const label = row.querySelector('.settings-key-label');
      const button = row.querySelector('.settings-key-button');
      const range = document.createRange();
      range.selectNodeContents(label);
      return button.getBoundingClientRect().left - range.getBoundingClientRect().right;
    });
    return {
      count:rows.length,
      labels:rows.map(row => row.querySelector('.settings-key-label').textContent.trim()),
      boardBottom:document.querySelector('.settings-key-board').getBoundingClientRect().bottom,
      mainBottom:document.querySelector('.settings-content').getBoundingClientRect().bottom,
      scrollHeight:document.querySelector('.settings-content').scrollHeight,
      clientHeight:document.querySelector('.settings-content').clientHeight,
      labelFont:parseFloat(getComputedStyle(rows[0].querySelector('.settings-key-label')).fontSize),
      buttonFont:parseFloat(getComputedStyle(rows[0].querySelector('.settings-key-button')).fontSize),
      maximumTextControlGap:Math.max.apply(Math, gaps)
    };
  });
  assert.strictEqual(keyState.count, 36);
  assert(!keyState.labels.some(label => !label || /^(undefined|null)$/i.test(label)));
  assert(keyState.labels.includes('药剂组切换键')
    && keyState.labels.includes('奔跑键') && keyState.labels.includes('组合键'));
  if (screenshotDir) {
    await page.screenshot({path:path.join(screenshotDir, viewport.width + 'x' + viewport.height + '-keys.png')});
  }
  assert(keyState.boardBottom <= keyState.mainBottom + 1,
    'all grouped key bindings must fit inside the default viewport: boardBottom=' + keyState.boardBottom
      + ' mainBottom=' + keyState.mainBottom);
  assert(keyState.scrollHeight <= keyState.clientHeight + 1,
    'the dense key layout must not require page scrolling: scrollHeight=' + keyState.scrollHeight
      + ' clientHeight=' + keyState.clientHeight);
  assert(keyState.labelFont >= 12 && keyState.buttonFont >= 12,
    'key labels and controls must remain readable at the 1024 design scale');
  assert(keyState.maximumTextControlGap <= 9,
    'key density must come from removing label/control whitespace, maxGap=' + keyState.maximumTextControlGap);
  await page.fill('.settings-key-search', '药剂');
  assert.strictEqual(await page.locator('.settings-key-row.is-match').count(), 1);
  assert.strictEqual(await page.locator('.settings-key-row.is-dimmed').count(), 35);
  await page.fill('.settings-key-search', '');

  // ── 4. Page 4 ("界面与音频") unified jukebox + batch item-grid density ──
  await page.click('.settings-tab[data-tab="prefs"]');
  assert.strictEqual(await page.locator('.settings-jukebox-unified').count(), 1);
  assert.strictEqual(await page.locator('.settings-theme-card').count(), 2);
  await page.locator('.settings-theme-card[data-theme-value="amber"]').click();
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('cf7-jukebox-theme')), 'amber');
  await page.getByRole('button', {name:'全部设为完整'}).click();
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('cf7.itemgrid.mode.workbench')), 'full');
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('cf7.itemgrid.mode.kshop')), 'full');
  await page.getByRole('button', {name:'全部设为紧凑'}).click();
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('cf7.itemgrid.mode.workbench')), 'compact');
  const diagToggle = page.locator('[data-web-pref-key="cf7.feedback.diagnostics"]');
  assert.strictEqual(await diagToggle.isChecked(), false);
  const sentBeforeDiag = await page.evaluate(() => window.__settingsHarness.sent.length);
  await diagToggle.click();
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('cf7.feedback.diagnostics')), '1');
  assert.strictEqual(await page.evaluate(() => window.PlayerCopy.diagnosticsMode()), true);
  assert.strictEqual(await page.evaluate(() => window.__settingsHarness.sent.length), sentBeforeDiag);
  await diagToggle.click();
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('cf7.feedback.diagnostics')), null);
  assert.strictEqual(await page.evaluate(() => window.PlayerCopy.diagnosticsMode()), false);
  if (screenshotDir) {
    await page.screenshot({path:path.join(screenshotDir, viewport.width + 'x' + viewport.height + '-prefs.png')});
    await page.locator('.settings-itemgrid-section').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(screenshotDir, viewport.width + 'x' + viewport.height + '-prefs-density.png')});
  }

  // ── 5. Full Camera Simulator Modal ──
  await page.click('.settings-tab[data-tab="common"]');
  assert.strictEqual(await page.locator('.settings-jukebox-unified').count(), 0);
  await page.getByRole('button', {name:'打开镜头预览'}).click();
  await page.waitForSelector('.settings-camera-modal');
  await page.waitForFunction(() => {
    const image = document.querySelector('.settings-camera-simulator-viewport img');
    return image && image.complete && image.naturalWidth > 0;
  });
  const modalGeometry = await page.evaluate(() => {
    const modal = document.querySelector('.settings-camera-modal').getBoundingClientRect();
    const panel = document.querySelector('.settings-panel').getBoundingClientRect();
    const imageNode = document.querySelector('.settings-camera-simulator-viewport img');
    const image = imageNode.getBoundingClientRect();
    const preview = document.querySelector('.settings-camera-simulator-viewport').getBoundingClientRect();
    const stageNode = document.querySelector('.settings-camera-simulator-stage');
    const stage = stageNode.getBoundingClientRect();
    const stageStyle = getComputedStyle(stageNode);
    const stageContentWidth = stage.width - parseFloat(stageStyle.paddingLeft) - parseFloat(stageStyle.paddingRight);
    const transform = new DOMMatrix(getComputedStyle(imageNode).transform);
    return {modalWidth:modal.width,modalHeight:modal.height,panelWidth:panel.width,panelHeight:panel.height,
      imageWidth:image.width,imageHeight:image.height,previewWidth:preview.width,previewHeight:preview.height,
      stageContentWidth:stageContentWidth,
      naturalWidth:imageNode.naturalWidth,naturalHeight:imageNode.naturalHeight,
      objectFit:getComputedStyle(imageNode).objectFit,scale:transform.a};
  });
  assert(modalGeometry.modalWidth >= modalGeometry.panelWidth * 0.96
    && modalGeometry.modalHeight >= modalGeometry.panelHeight * 0.96);
  assert(Math.abs((modalGeometry.previewWidth / modalGeometry.previewHeight) - (16 / 9)) < 0.02,
    'modal camera viewport must keep exact 16:9 ratio');
  near(modalGeometry.imageWidth, modalGeometry.previewWidth, 'entry frame fills preview width at 1.0x');
  near(modalGeometry.imageHeight, modalGeometry.previewHeight, 'entry frame fills preview height at 1.0x');
  assert(modalGeometry.previewWidth >= modalGeometry.stageContentWidth * 0.95);
  near(modalGeometry.scale, 1, 'entry frame begins at the captured baseline');
  assert.strictEqual(modalGeometry.objectFit, 'cover');
  assert.deepStrictEqual([modalGeometry.naturalWidth, modalGeometry.naturalHeight], [1024, 576]);
  assert.strictEqual(await page.locator('.settings-camera-control-field input[type="checkbox"]').isChecked(), false);
  const zoom = page.locator('.settings-camera-control-field input[type="range"]');
  await zoom.evaluate(input => { input.value = '0.6'; input.dispatchEvent(new Event('input', {bubbles:true})); });
  await page.waitForFunction(() => {
    const image = document.querySelector('.settings-camera-simulator-viewport img');
    const viewport = document.querySelector('.settings-camera-simulator-viewport');
    if (!image || !viewport) return false;
    const matrix = new DOMMatrix(getComputedStyle(image).transform);
    return Math.abs(matrix.a - 0.6) < 0.01
      && Math.abs(matrix.e) < 1 && Math.abs(matrix.f) < 1
      && image.getBoundingClientRect().width < viewport.getBoundingClientRect().width * 0.7;
  });
  await zoom.evaluate(input => { input.value = '2.2'; input.dispatchEvent(new Event('input', {bubbles:true})); });
  await page.waitForFunction(() => {
    const image = document.querySelector('.settings-camera-simulator-viewport img');
    const viewport = document.querySelector('.settings-camera-simulator-viewport');
    if (!image || !viewport) return false;
    const matrix = new DOMMatrix(getComputedStyle(image).transform);
    const vr = viewport.getBoundingClientRect();
    const localW = viewport.clientWidth;
    const localH = viewport.clientHeight;
    // AS2 HorizontalScroller at 2.2x: targetWorldX = -703 (-68.65% of W), targetWorldY = -305 (-52.95% of H)
    return Math.abs(matrix.a - 2.2) < 0.01
      && localW > 0 && localH > 0
      && Math.abs((matrix.e / localW) - (-703 / 1024)) < 0.015
      && Math.abs((matrix.f / localH) - (-305 / 576)) < 0.015
      && image.getBoundingClientRect().width > vr.width * 2;
  });
  await page.locator('.settings-camera-control-field input[type="checkbox"]').click();
  assert((await page.locator('.settings-camera-mode-hud').textContent()).trim().startsWith('动态镜头：开启'));
  await page.locator('.settings-camera-dynamic-samples .settings-seg-btn[data-value="1.5"]').click();
  await page.waitForFunction(() => {
    const image = document.querySelector('.settings-camera-simulator-viewport img');
    if (!image) return false;
    const matrix = new DOMMatrix(getComputedStyle(image).transform);
    return Math.abs(matrix.a - 3.3) < 0.02;
  });
  if (screenshotDir) {
    await page.screenshot({path:path.join(screenshotDir, viewport.width + 'x' + viewport.height + '-camera-modal.png')});
  }
  await page.keyboard.press('Escape');
  assert.strictEqual(await page.locator('.settings-camera-modal').count(), 0);
  assert.strictEqual(await page.evaluate(() => document.activeElement.classList.contains('settings-camera-open')), true);

  // ── 6. Cheat Help Modal & Challenge Mode Boundary ──
  await page.getByRole('button', {name:'作弊码帮助'}).click();
  await page.waitForSelector('.settings-cheat-doc code');
  const normalHelp = await page.locator('.settings-cheat-doc').textContent();
  assert(normalHelp.includes('#level:15'));
  assert((await page.locator('.settings-copy-command').count()) >= 30);
  await page.locator('.settings-cheat-modal-close').click();

  await page.evaluate(() => window.__settingsHarness.setChallengeMode(true));
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  await page.getByRole('button', {name:'作弊码帮助'}).click();
  await page.waitForSelector('.settings-cheat-doc code');
  const challengeHelp = await page.locator('.settings-cheat-doc').textContent();
  assert(challengeHelp.includes('hardmode') && challengeHelp.includes('easymode') && challengeHelp.includes('challengemode'));
  assert(!challengeHelp.includes('#level:15') && !challengeHelp.includes('status'));
  await page.locator('.settings-cheat-modal-close').click();

  // ── 7. Rescue Return Base & Performance + Host Prefs Recovery ──
  await page.evaluate(() => window.__settingsHarness.setChallengeMode(false));
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  const before = await page.evaluate(() => window.__settingsHarness.sent.length);
  await page.getByRole('button', {name:'立即返回基地'}).click();
  await page.waitForFunction(count => window.__settingsHarness.sent.length > count, before);
  const rescuePayload = await page.evaluate(() => {
    const messages = window.__settingsHarness.sent.filter(message => message.cmd === 'return_base');
    return messages[messages.length - 1].payload;
  });
  assert.deepStrictEqual(rescuePayload, {v:1});

  const performanceChecked = await runPerformanceControls(page, viewport, screenshotDir);

  // Older hosts do not advertise the three local options. Upgrade the mock
  // snapshot, use the actual controls, then reopen without touching key drafts.
  await page.click('.settings-tab[data-tab="keys"]');
  assert.strictEqual(await page.locator('.settings-mouse-binding').count(), 0);
  const beforeMouse = await page.evaluate(() => {
    const h = window.__settingsHarness;
    Object.assign(h.model.hostPrefs, {mouseFireMode:'both',mouseTurnMode:'aim',mouseSwap:false,disableHitTurn:false});
    h.reopen();
    return JSON.stringify(h.model.keys);
  });
  await page.waitForSelector('.settings-status[data-state="ready"]');
  await page.click('.settings-tab[data-tab="keys"]');
  assert.strictEqual(await page.locator('.settings-mouse-binding').count(),1);
  assert.strictEqual(await page.locator('.settings-key-row').count(),36);
  // #618: with every optional Host section advertised the key page may scroll,
  // but no key row may be clipped behind a non-scrollable viewport.
  assert.strictEqual(await page.locator('[data-host-key="disableHitTurn"]').count(), 0,
    'combat control preferences belong to the visual tab, not the key page');
  const fullKeyLayout = await page.evaluate(() => {
    const content = document.querySelector('.settings-content');
    const rows = Array.from(document.querySelectorAll('.settings-key-row'));
    const overflowY = getComputedStyle(content).overflowY;
    content.scrollTop = content.scrollHeight;
    const box = content.getBoundingClientRect();
    const result = {
      overflowY, scrollHeight:content.scrollHeight, clientHeight:content.clientHeight,
      scrolledTo:content.scrollTop,
      boardBottom:document.querySelector('.settings-key-board').getBoundingClientRect().bottom,
      mainBottom:box.bottom,
      lastRowsHidden:rows.slice(-3).filter(row => row.getBoundingClientRect().bottom > box.bottom + 1)
        .map(row => row.querySelector('.settings-key-label').textContent.trim())
    };
    return result;
  });
  assert(fullKeyLayout.scrollHeight <= fullKeyLayout.clientHeight + 1
      || ['auto', 'scroll'].includes(fullKeyLayout.overflowY),
    'overflowing key page must remain scrollable: ' + JSON.stringify(fullKeyLayout));
  assert(fullKeyLayout.boardBottom <= fullKeyLayout.mainBottom + 1 && fullKeyLayout.lastRowsHidden.length === 0,
    'scrolling to the end must reveal the last key rows: ' + JSON.stringify(fullKeyLayout));
  if (screenshotDir) await page.screenshot({path:path.join(screenshotDir,viewport.width+'x'+viewport.height+'-keys-full-host-bottom.png')});
  // Capturing a key near the bottom re-renders the tab; it must not jump back to the top.
  const lastKey = page.locator('.settings-key-row').last().locator('.settings-key-button');
  await lastKey.click();
  await page.waitForSelector('.settings-key-button.capturing');
  const captureView = await page.evaluate(() => {
    const content = document.querySelector('.settings-content');
    const button = document.querySelector('.settings-key-button.capturing').getBoundingClientRect();
    const box = content.getBoundingClientRect();
    return {scrollTop:content.scrollTop, visible:button.top >= box.top - 1 && button.bottom <= box.bottom + 1};
  });
  assert(captureView.scrollTop > 0 && captureView.visible,
    'key capture must keep the scrolled key visible: ' + JSON.stringify(captureView));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.settings-key-button.capturing')
    && document.querySelector('.settings-content').scrollTop > 0);
  await page.locator('.settings-content').evaluate(content => { content.scrollTop = 0; });
  await page.click('.settings-tab[data-tab="visual"]');
  const hitTurn = page.locator('[data-host-key="disableHitTurn"]');
  assert.strictEqual(await hitTurn.count(), 1, 'combat control must render on the visual tab');
  await hitTurn.scrollIntoViewIfNeeded();
  assert.strictEqual(await hitTurn.isChecked(), false);
  await hitTurn.click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.disableHitTurn === true);
  await page.waitForFunction(() => !document.querySelector('[data-host-key="disableHitTurn"]:disabled'));
  assert(await hitTurn.evaluate(el => {
    const content = document.querySelector('.settings-content');
    const card = el.closest('section').getBoundingClientRect();
    const box = content.getBoundingClientRect();
    return content.scrollWidth <= content.clientWidth + 1 && card.left >= box.left - 1 && card.right <= box.right + 1;
  }), 'combat control card must not add horizontal overflow on the visual tab');
  if (screenshotDir) await page.screenshot({path:path.join(screenshotDir,viewport.width+'x'+viewport.height+'-visual-combat-control.png')});
  await hitTurn.click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.disableHitTurn === false);
  await page.waitForFunction(() => !document.querySelector('[data-host-key="disableHitTurn"]:disabled'));
  await page.click('.settings-tab[data-tab="keys"]');
  await page.click('.settings-tab[data-tab="visual"]');
  assert.strictEqual(await page.locator('.settings-mouse-binding').count(),0);
  await page.click('.settings-tab[data-tab="keys"]');
  const binding = page.locator('.settings-mouse-binding');
  const swap = page.locator('[data-host-key="mouseSwap"]');
  const option = (key,value) => page.locator('[data-host-segment="'+key+'"] [data-value="'+value+'"]');
  assert.strictEqual(await binding.textContent(), '左键主攻击 (J) · 右键副攻击 (K)');
  await binding.evaluate(el => el.closest('section').scrollIntoView({block:'center'}));
  if (screenshotDir) await page.screenshot({path:path.join(screenshotDir,viewport.width+'x'+viewport.height+'-mouse.png')});
  assert(await binding.evaluate(el => [...el.closest('section').querySelectorAll('.settings-field,.settings-field-copy,.settings-seg-btn')]
    .every(row => row.scrollWidth <= row.clientWidth + 1)), 'mouse controls must fit without clipping');
  await swap.click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.mouseSwap === true);
  await page.waitForFunction(() => !document.querySelector('[data-host-key="mouseSwap"]:disabled, [data-host-segment="mouseSwap"] button:disabled'));
  assert.strictEqual(await binding.textContent(), '左键副攻击 (K) · 右键主攻击 (J)');
  await option('mouseFireMode','left').click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.mouseFireMode === 'left');
  await page.waitForFunction(() => !document.querySelector('[data-host-key="mouseFireMode"]:disabled, [data-host-segment="mouseFireMode"] button:disabled'));
  assert((await binding.textContent()).includes('左键主攻击'));
  await option('mouseFireMode','off').click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.mouseFireMode === 'off');
  await page.waitForFunction(() => !document.querySelector('[data-host-key="mouseFireMode"]:disabled, [data-host-segment="mouseFireMode"] button:disabled'));
  assert.strictEqual(await binding.textContent(), '键盘射击');
  await option('mouseFireMode','both').click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.mouseFireMode === 'both');
  await page.waitForFunction(() => !document.querySelector('[data-host-key="mouseFireMode"]:disabled, [data-host-segment="mouseFireMode"] button:disabled'));
  await option('mouseTurnMode','fire').click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.mouseTurnMode === 'fire');
  await page.waitForFunction(() => !document.querySelector('[data-host-key="mouseTurnMode"]:disabled, [data-host-segment="mouseTurnMode"] button:disabled'));
  await page.evaluate(() => window.__settingsHarness.reopen());
  await page.waitForSelector('.settings-status[data-state="ready"]');
  await page.click('.settings-tab[data-tab="keys"]');
  assert.strictEqual(await option('mouseTurnMode','fire').getAttribute('aria-checked'), 'true');
  assert.strictEqual(await swap.isChecked(), true);
  assert.strictEqual(await binding.textContent(), '左键副攻击 (K) · 右键主攻击 (J)');
  assert.strictEqual(await page.evaluate(() => JSON.stringify(window.__settingsHarness.model.keys)),beforeMouse);

  // A second save may have rebound these actions. Its legend should change
  // while the host preferences stay shared.
  await page.evaluate(() => {
    const h=window.__settingsHarness;
    const [a,b]=h.model.keys.slice(4,6);
    [a.keyCode,b.keyCode]=[b.keyCode,a.keyCode];
    [a.keyName,b.keyName]=[b.keyName,a.keyName];
    h.reopen();
  });
  await page.waitForSelector('.settings-status[data-state="ready"]');
  await page.click('.settings-tab[data-tab="keys"]');
  assert.strictEqual(await binding.textContent(), '左键副攻击 (J) · 右键主攻击 (K)');
  await page.evaluate(keys => {
    const h=window.__settingsHarness;
    h.model.keys=JSON.parse(keys);
    h.reopen();
  },beforeMouse);
  await page.waitForSelector('.settings-status[data-state="ready"]');

  // Verify CAS / MotionFeedback on visual tab + tutorialsAutoOpen & reconcile recovery on prefs tab
  await page.click('.settings-tab[data-tab="visual"]');
  const casToggle = page.locator('[data-host-key="casEnabled"]');
  const feedbackToggle = page.locator('[data-host-key="motionFeedbackEnabled"]');
  assert.strictEqual(await casToggle.isChecked(), true);
  assert.strictEqual(await feedbackToggle.isChecked(), false);
  await casToggle.click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.casEnabled === false);
  await feedbackToggle.click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.motionFeedbackEnabled === true);
  await page.click('.settings-tab[data-tab="common"]');
  await page.click('.settings-tab[data-tab="visual"]');
  assert.strictEqual(await casToggle.isChecked(), false);
  assert.strictEqual(await feedbackToggle.isChecked(), true);

  await page.click('.settings-tab[data-tab="prefs"]');
  const tutorialToggle = page.locator('[data-host-key="tutorialsAutoOpen"]');
  assert.strictEqual(await tutorialToggle.isChecked(), true);
  await tutorialToggle.click();
  await page.waitForFunction(() => window.__settingsHarness.model.hostPrefs.tutorialsAutoOpen === false);
  await page.evaluate(() => {
    window.__settingsHarness.dropNextResponse('host_set');
    window.__settingsHarness.failNextSnapshot();
  });
  await page.locator('[data-host-key="introEnabled"]').click();
  await page.waitForFunction(() => {
    const status = document.querySelector('.settings-status');
    return status && status.textContent.includes('修改仍保持锁定');
  }, {timeout:4000});
  assert.strictEqual(await page.locator('.settings-empty h2').textContent(), '保存入口暂不可用');
  await page.locator('.settings-empty').getByRole('button',{name:'重新同步',exact:true}).click();
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));

  // Verify graceful degradation when hitNumberPreview capability is absent
  await page.evaluate(() => {
    window.__settingsHarness.setHitPreviewEnabled(false);
    window.__settingsHarness.reopen();
  });
  await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
  await page.click('.settings-tab[data-tab="visual"]');
  assert.strictEqual(await page.locator('.settings-hit-fallback').count(), 1);
  assert.strictEqual(await page.locator('.settings-hit-preview-canvas').count(), 0);
  await page.evaluate(() => window.__settingsHarness.setHitPreviewEnabled(true));

  assert.deepStrictEqual(pageErrors, []);
  assert.deepStrictEqual(failedRequests, []);
  await page.close();
  return 89 + performanceChecked;
}

async function runRejectedApplyViewport(browser,url,viewport) {
  const page=await browser.newPage({viewport});
  try {
    await page.goto(url+'&authority=2');
    const apply=page.getByRole('button',{name:'应用并保存',exact:true});
    const volume=page.locator('.settings-audio-grid input[type="range"]').first();
    const writes=()=>page.evaluate(()=>window.__settingsHarness.sent.filter(x=>x.cmd==='apply'||x.cmd==='save').map(x=>x.cmd));
    const snapshotCount=()=>page.evaluate(()=>window.__settingsHarness.sent.filter(x=>x.cmd==='snapshot').length);
    const refreshed=async count=>{
      await page.waitForFunction(n=>window.__settingsHarness.sent.filter(x=>x.cmd==='snapshot').length>n
        && !document.querySelector('.settings-status[data-state="loading"]'),count,{timeout:4000});
      assert.equal(await snapshotCount(),count+1);
    };
    await page.waitForFunction(()=>document.querySelector('.settings-status[data-state="ready"]'));
    const initial=await snapshotCount(), original=await volume.inputValue();
    const draft=original==='42'?'43':'42';
    await page.evaluate(()=>window.__settingsHarness.rejectBusyApply());
    await volume.evaluate((input,n)=>{
      input.value=n;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
    },draft);
    await apply.click();
    await refreshed(initial);
    assert.deepEqual(await writes(),['apply']);
    assert.equal(await volume.inputValue(),draft);
    assert.equal(String(await page.evaluate(()=>window.__settingsHarness.model.settings.setGlobalVolume)),original);
    assert(await apply.isEnabled());
    await page.evaluate(()=>{const h=window.__settingsHarness;h.model.revision++;h.model.settings.setGlobalVolume=79;});
    await apply.click();
    await refreshed(initial+1);
    assert.deepEqual(await writes(),['apply','apply']);
    assert.equal(await volume.inputValue(),'79');
    assert(await apply.isDisabled());
    // A different owner can have an identical revision and identical settings.
    await page.evaluate(()=>window.__settingsHarness.rejectBusyApply(true));
    await volume.evaluate(input=>{input.value='48';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await apply.click();
    await refreshed(initial+2);
    assert.equal(await volume.inputValue(),'79');
    assert(await apply.isDisabled());
    assert.deepEqual(await writes(),['apply','apply','apply']);
    // Discard in the same task, before the debounced preview can be sent.
    const sent=await volume.evaluate(input=>{
      const n=window.__settingsHarness.sent.length;
      input.value='41';input.dispatchEvent(new Event('input',{bubbles:true}));
      Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='放弃游戏改动').click();
      return n;
    });
    await page.waitForTimeout(220);
    assert.deepEqual(await page.evaluate(n=>window.__settingsHarness.sent.slice(n).map(x=>x.cmd),sent),['cancel']);
    assert.equal(await volume.inputValue(),'79');
    // A refused write followed by a failed read stays locked but can be refreshed manually.
    const before=await snapshotCount();
    await page.evaluate(()=>{const h=window.__settingsHarness;h.rejectBusyApply();h.failNextSnapshot();});
    await volume.evaluate(input=>{input.value='38';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await apply.click();
    await refreshed(before);
    assert(await apply.isDisabled());
    assert.equal(await page.getByRole('button',{name:'核对状态',exact:true}).count(),0);
    const discard=page.getByRole('button',{name:'放弃游戏改动',exact:true});
    const retry=page.getByRole('button',{name:'重新同步',exact:true});
    assert(await retry.isEnabled({timeout:2000}));
    assert(await discard.isDisabled());
    await retry.click();
    await refreshed(before+1);
    assert.equal(await volume.inputValue(),'38');
    assert(await apply.isEnabled());
    assert.deepEqual(await writes(),['apply','apply','apply','apply']);
    assert((await page.locator('.settings-status').textContent()).includes('已保留未应用'));
    for(const action of [discard,apply]) {
      const n=await page.evaluate(()=>{
        const h=window.__settingsHarness;h.holdNextResponse('preview');h.setDurable(true);
        return h.sent.length;
      });
      await volume.evaluate(input=>{input.value='31';input.dispatchEvent(new Event('input',{bubbles:true}));});
      await page.waitForFunction(n=>window.__settingsHarness.sent.slice(n)
        .some(x=>x.cmd==='preview' && x.payload.globalVolume===31),n);
      await action.click();
      await page.waitForFunction(expected=>document.querySelector('.settings-status[data-state="ready"]')
        && !document.querySelector('.settings-content').inert
        && document.querySelector('.settings-audio-grid input[type="range"]').value===expected,
        action===discard?'79':'31');
      assert(await discard.isDisabled());
      const status=await page.locator('.settings-status').textContent();
      await page.evaluate(()=>window.__settingsHarness.releaseResponse());
      assert(await discard.isDisabled());
      assert.equal(await page.locator('.settings-status').textContent(),status);
    }
    assert.deepEqual(await writes(),['apply','apply','apply','apply','apply']);
    assert.equal(await volume.inputValue(),'31');
    // Delay the actual reply. A second pointer edit must not be accepted and silently lost.
    for(const cmd of ['cancel','apply']) {
      await page.evaluate(k=>window.__settingsHarness.holdNextResponse(k),cmd);
      await volume.evaluate(input=>{input.value='57';input.dispatchEvent(new Event('input',{bubbles:true}));});
      await (cmd==='apply'?apply:discard).click();
      assert.equal(await page.evaluate(()=>window.__settingsHarness.sent.at(-1).cmd),cmd);
      assert(await apply.isDisabled() && await discard.isDisabled());
      const rect=await volume.boundingBox();
      await page.mouse.click(rect.x+rect.width-18,rect.y+rect.height/2);
      assert.equal(await volume.inputValue(),'57');
      assert(await page.locator('.settings-content').evaluate(el=>el.inert));
      await page.evaluate(()=>window.__settingsHarness.releaseResponse());
      await page.waitForFunction(()=>!document.querySelector('.settings-content').inert);
      assert.equal(await volume.inputValue(),cmd==='apply'?'57':'31');
    }
    // A timed-out host preference also refreshes the snapshot. Never overlap an Apply.
    const beforeHost=await volume.evaluate(input=>{
      const h=window.__settingsHarness;
      h.holdNextResponse('host_set');
      const n=h.sent.length;
      input.value='72';
      input.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('[data-host-key="sfxEnabled"]').click();
      return n;
    });
    assert.deepEqual(await page.evaluate(n=>window.__settingsHarness.sent.slice(n)
      .map(x=>[x.cmd,x.payload.globalVolume || x.payload.key]),beforeHost),[['preview',72],['host_set','sfxEnabled']]);
    assert(await apply.isDisabled() && await discard.isDisabled());
    await page.evaluate(()=>window.__settingsHarness.releaseResponse());
    assert(await apply.isEnabled());
    assert.equal(await volume.inputValue(),'72');
    // Keyboard capture listens on window, outside the inert content area.
    await page.click('.settings-tab[data-tab="keys"]');
    const key=page.locator('.settings-key-button').first();
    const originalKey=await key.textContent();
    await key.click();
    await page.locator('.settings-terminal-close').click();
    await page.waitForSelector('.settings-confirm-modal');
    await page.keyboard.press('x');
    assert.equal(await key.textContent(),'等待…');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.settings-confirm-modal',{state:'detached'});
    await page.keyboard.press('Escape');
    assert.equal(await key.textContent(),originalKey);
    return 11;
  } finally { await page.close(); }
}

async function runAuthorityViewport(browser,url,viewport,screenshotDir) {
  const page=await browser.newPage({viewport});
  try {
    await page.goto(url+'&authority=2');
    const persist=page.locator('.settings-persistence-status');
    await page.waitForFunction(()=>document.querySelector('.settings-status[data-state="ready"]'));
    assert(!(await persist.textContent()).includes('已保存'));
    const changeVolume=async value=>page.locator('.settings-audio-grid input[type="range"]').first().evaluate((input,n)=> {
      input.value=String(n);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
    },value);
    await page.evaluate(()=>window.__settingsHarness.setDurable(false));
    await changeVolume(42);await page.getByRole('button',{name:'应用并保存',exact:true}).click();
    await page.getByRole('button',{name:'只重试保存',exact:true}).waitFor({state:'visible'});
    assert((await persist.textContent()).includes('保存尚未确认'));
    assert(await page.getByRole('button',{name:'应用并保存',exact:true}).isDisabled());
    await page.evaluate(()=>window.__settingsHarness.reopen());
    await page.getByRole('button',{name:'只重试保存',exact:true}).waitFor({state:'visible'});
    await changeVolume(72);await page.evaluate(()=>window.__settingsHarness.setDurable(true));
    await page.getByRole('button',{name:'只重试保存',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.settings-persistence-status').textContent==='上次应用的设置已保存，草稿尚未应用。');
    assert.equal(await page.locator('.settings-audio-grid input[type="range"]').first().inputValue(),'72');
    assert.equal(await page.evaluate(()=>window.__settingsHarness.model.settings.setGlobalVolume),42);
    assert.equal(await page.evaluate(()=>window.__settingsHarness.sent.filter(x=>x.cmd==='apply').length),1);
    await page.evaluate(()=> {window.__settingsHarness.setMetadataBlocked(true);window.__settingsHarness.reopen();});
    await page.waitForFunction(()=>document.querySelector('.settings-persistence-status').textContent.includes('状态通知尚未完成'));
    assert(await page.getByRole('button',{name:'应用并保存',exact:true}).isDisabled());
    await page.evaluate(()=>window.__settingsHarness.setMetadataBlocked(false));
    await page.getByRole('button',{name:'核对状态',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.settings-persistence-status').textContent==='当前设置已保存。');
    await page.waitForFunction(()=>document.querySelector('.settings-status[data-state="ready"]'));
    await page.evaluate(()=> {window.__settingsHarness.setDurable(false);window.__settingsHarness.dropNextResponse('apply');});
    await changeVolume(30);await page.getByRole('button',{name:'应用并保存',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.settings-empty h2')?.textContent==='上次保存结果待确认');
    await page.waitForFunction(()=>document.querySelector('.settings-persistence-status').textContent.includes('尚未核对')
      && !document.querySelector('.settings-status[data-state="loading"]'),null,{timeout:4000});
    assert((await persist.textContent()).includes('尚未核对'));
    await page.getByRole('button',{name:'核对状态',exact:true}).click();
    await page.getByRole('button',{name:'只重试保存',exact:true}).waitFor({state:'visible'});
    assert.equal(await page.evaluate(()=>window.__settingsHarness.sent.filter(x=>x.cmd==='apply').length),2);
    if(screenshotDir)await page.screenshot({path:path.join(screenshotDir,viewport.width+'x'+viewport.height+'-authority-unconfirmed.png')});
    return 15;
  } finally { await page.close(); }
}

async function runGrowthViewport(browser, url, viewport, screenshotDir) {
  const page = await browser.newPage({viewport});
  let checked = 0;
  const selector = '[data-game-setting="levelUpPolicy"]';
  const showGrowth = async () => {
    await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
    await page.click('.settings-tab[data-tab="visual"]');
    await page.locator('.settings-growth-policy').scrollIntoViewIfNeeded();
  };
  try {
    await page.goto(url + '&authority=2');
    await showGrowth();
    assert.strictEqual(await page.inputValue(selector), 'immediate');
    const layout = await page.locator('.settings-content').evaluate(content =>
      ({client:content.clientWidth, scroll:content.scrollWidth}));
    assert(layout.scroll <= layout.client + 1, 'growth policy must not add horizontal overflow');
    const text = await page.locator('.settings-growth-policy').textContent();
    assert(text.includes('本场景当前生效：即时升级') && !text.includes('当前为非战斗场景'));
    assert(text.includes('战斗关卡中按你的选择生效') && text.includes('非战斗场景仍即时升级'));
    assert(text.includes('不触发升级回满') && text.includes('健身房训练与 61 计划清房配额仍即时到账'));
    assert(text.includes('旧读档逻辑可能裁剪溢出经验'));
    assert(!text.includes('挑战及书中肉鸽'));
    checked++;

    const before = await page.evaluate(() => window.__settingsHarness.sent.length);
    await page.selectOption(selector, 'transition');
    assert.strictEqual(await page.evaluate(() => window.__settingsHarness.sent.length), before);
    assert.strictEqual(await page.evaluate(() => window.__settingsHarness.model.settings.levelUpPolicy), 'immediate');
    assert.strictEqual(await page.locator('.settings-footer .primary').isEnabled(), true);
    const draftText = await page.locator('.settings-growth-policy').textContent();
    assert(draftText.includes('本场景当前生效：即时升级') && !draftText.includes('当前为非战斗场景'));
    checked++;

    await page.locator('.settings-footer .primary').click();
    await page.waitForFunction(() => window.__settingsHarness.model.settings.levelUpPolicy === 'transition'
      && document.querySelector('.settings-status[data-state="ready"]'));
    const writes = await page.evaluate(() => window.__settingsHarness.sent.filter(message =>
      !['snapshot', 'preview'].includes(message.cmd)));
    assert.deepStrictEqual(writes.map(message => message.cmd), ['apply']);
    assert.strictEqual(writes[0].payload.settings.levelUpPolicy, 'transition');
    assert.strictEqual(writes[0].payload.growthPolicy, undefined);
    assert((await page.locator('.settings-growth-policy').textContent()).includes('本场景当前生效：过图升级'));
    checked++;

    await page.evaluate(() => window.__settingsHarness.setChallengeMode(true));
    await showGrowth();
    assert.strictEqual(await page.inputValue(selector), 'transition');
    assert((await page.locator('.settings-growth-policy').textContent()).includes('本场景当前生效：过图升级'));
    await page.evaluate(() => window.__settingsHarness.setChallengeMode(false));
    await page.evaluate(() => window.__settingsHarness.setBattleScene(false));
    await showGrowth();
    assert.strictEqual(await page.inputValue(selector), 'transition');
    const nonBattleText = await page.locator('.settings-growth-policy').textContent();
    assert(nonBattleText.includes('本场景当前生效：即时升级（当前为非战斗场景，进入战斗关卡后按过图升级生效）'));
    const nonBattleLayout = await page.locator('.settings-content').evaluate(content =>
      ({client:content.clientWidth, scroll:content.scrollWidth}));
    assert(nonBattleLayout.scroll <= nonBattleLayout.client + 1, 'non-battle growth policy reason must not add horizontal overflow');
    assert.strictEqual(await page.evaluate(() => window.__settingsHarness.model.settings.levelUpPolicy), 'transition');
    if (screenshotDir) await page.screenshot({path:path.join(screenshotDir,
      viewport.width + 'x' + viewport.height + '-growth-non-battle-immediate.png')});
    checked++;

    const beforeReturn = await page.evaluate(() => window.__settingsHarness.sent.length);
    await page.selectOption(selector, 'immediate');
    assert.strictEqual(await page.evaluate(() => window.__settingsHarness.sent.length), beforeReturn);
    await page.locator('.settings-footer .primary').click();
    await page.waitForFunction(() => window.__settingsHarness.model.settings.levelUpPolicy === 'immediate'
      && document.querySelector('.settings-status[data-state="ready"]'));
    assert.strictEqual(await page.evaluate(() => window.__settingsHarness.sent.filter(message => message.cmd === 'apply').length), 2);
    const backImmediateText = await page.locator('.settings-growth-policy').textContent();
    assert(backImmediateText.includes('本场景当前生效：即时升级') && !backImmediateText.includes('当前为非战斗场景'));
    checked++;

    const reopenWithoutPolicy = () => page.evaluate(() => {
      delete window.__settingsHarness.model.settings.levelUpPolicy;
      window.__settingsHarness.reopen();
    });
    // v2 must fail closed. A legacy v1 snapshot can still lack the growth field.
    await reopenWithoutPolicy();
    await page.waitForFunction(() => document.querySelector('.settings-status[data-state="error"]'));
    assert.strictEqual(await page.locator('.settings-empty h2').textContent(), '设置暂不可用');
    assert(await page.getByRole('button',{name:'应用并保存',exact:true}).isDisabled());
    assert.strictEqual(await page.evaluate(() => window.__settingsHarness.sent.filter(x => x.cmd === 'apply').length), 2);
    checked++;
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector('.settings-status[data-state="ready"]'));
    await reopenWithoutPolicy();
    await showGrowth();
    assert.strictEqual(await page.locator(selector).count(), 0);
    assert((await page.locator('.settings-growth-policy').textContent()).includes('当前版本不支持升级策略设置'));
    assert.strictEqual(await page.evaluate(() => Object.hasOwn(window.__settingsHarness.model.settings, 'levelUpPolicy')), false);
    checked++;
    return checked;
  } finally { await page.close(); }
}

// Use the shipping overlay stylesheet order and real wheel input. Assigning
// scrollTop in a test can move an overflow:hidden panel that players cannot scroll.
async function runTabWheel(browser, url, viewport) {
  const page = await browser.newPage({viewport});
  try {
    await page.route('https://cfn-fonts.local/**', route => route.fulfill({status:204,body:''}));
    const overlay = fs.readFileSync(path.join(root, 'launcher/web/overlay.html'), 'utf8');
    const styles = [...overlay.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)]
      .map(m => '<link rel="stylesheet" href="/launcher/web/' + m[1] + '">').join('\n');
    assert(styles.includes('settings-panel.css') && styles.includes('overlay.css'));
    await page.route('**/settings/dev/harness.html*', async route => {
      const response = await route.fetch();
      const html = (await response.text()).replace(/<link rel="stylesheet"[^>]+>/g, '')
        .replace('</head>', styles + '</head>');
      await route.fulfill({response, body:html});
    });
    await page.goto(url);
    await page.waitForSelector('.settings-status[data-state="ready"]');
    await page.evaluate(() => {
      const h = window.__settingsHarness;
      Object.assign(h.model.hostPrefs, {mouseFireMode:'both',mouseTurnMode:'aim',mouseSwap:false,disableHitTurn:false});
      h.reopen();
    });
    await page.waitForSelector('.settings-status[data-state="ready"]');
    for (const tab of ['common','visual','prefs','keys']) {
      await page.click('.settings-tab[data-tab="' + tab + '"]');
      const panel = page.locator('.settings-content');
      // Common normally fits. Exercise its overflow fallback with less room.
      await panel.evaluate((el, tab) => {
        el.closest('.settings-terminal-shell').style.bottom = tab === 'common' ? '140px' : '';
      }, tab);
      const before = await panel.evaluate(el => ({
        top:el.scrollTop, range:el.scrollHeight-el.clientHeight, overflow:getComputedStyle(el).overflowY
      }));
      assert.strictEqual(before.top, 0, tab + ' must start at its top');
      assert(['auto','scroll'].includes(before.overflow), tab + ' clips at the footer: ' + JSON.stringify(before));
      if (before.range > 1) {
        const box = await panel.boundingBox();
        await page.mouse.move(box.x + 12, box.y + box.height / 2);
        await page.mouse.wheel(0, 5000);
        await page.waitForFunction(() => {
          const el = document.querySelector('.settings-content');
          return el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
        }, null, {timeout:3000});
      }
      assert(await panel.evaluate(el => {
        const footer = document.querySelector('.settings-footer').getBoundingClientRect();
        return el.lastElementChild.getBoundingClientRect().bottom <= footer.top + 2
          && el.scrollWidth <= el.clientWidth + 1;
      }), tab + ' last section must be reachable above the footer');
    }
    return 4;
  } finally { await page.close(); }
}

async function main() {
  if (!fs.existsSync(playwrightPath)) throw new Error('Missing launcher/perf Playwright dependency');
  const executablePath = edgeExecutable();
  if (!executablePath) throw new Error('Microsoft Edge not found; set CF7_SETTINGS_BROWSER_PATH for a cloud Chromium run');
  const browserLabel = process.env.CF7_SETTINGS_BROWSER_PATH ? path.basename(executablePath) : 'Edge';
  const screenshotArg = process.argv.indexOf('--screenshot-dir');
  const screenshotDir = screenshotArg >= 0
    ? path.resolve(root, process.argv[screenshotArg + 1] || 'tmp/settings-panel-review') : null;
  if (screenshotDir) fs.mkdirSync(screenshotDir, {recursive:true});
  const {chromium} = require(playwrightPath);
  const server = await startServer();
  const address = server.address();
  const url = 'http://127.0.0.1:' + address.port + '/launcher/web/modules/settings/dev/harness.html?clean=1';
  const browser = await chromium.launch({executablePath, headless:true});
  let passed = 0;
  try {
    for (const viewport of [{width:1024,height:576},{width:1600,height:900}]) {
      passed += await runTabWheel(browser, url, viewport);
      process.stdout.write('[PASS] settings wheel '+viewport.width+'x'+viewport.height+' (4/4)\n');
      const count = await runViewport(browser, url, viewport, screenshotDir);
      passed += count;
      process.stdout.write('[PASS] settings ' + browserLabel + ' ' + viewport.width + 'x' + viewport.height + ' (' + count + '/' + count + ')\n');
      const rejectedCount=await runRejectedApplyViewport(browser,url,viewport);
      passed+=rejectedCount;
      process.stdout.write('[PASS] apply rejection and preview '+browserLabel+' '+viewport.width+'x'+viewport.height+' ('+rejectedCount+'/'+rejectedCount+')\n');
      const authorityCount=await runAuthorityViewport(browser,url,viewport,screenshotDir);
      passed+=authorityCount;
      process.stdout.write('[PASS] settings v2 '+browserLabel+' '+viewport.width+'x'+viewport.height+' ('+authorityCount+'/'+authorityCount+')\n');
      const growthCount = await runGrowthViewport(browser, url, viewport, screenshotDir);
      passed += growthCount;
      process.stdout.write('[PASS] settings growth '+browserLabel+' '+viewport.width+'x'+viewport.height+' ('+growthCount+'/'+growthCount+')\n');
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
  process.stdout.write('Settings visual harness: ' + passed + '/' + passed + ' passed\n');
}

main().catch(error => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
});
