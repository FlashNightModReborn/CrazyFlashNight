'use strict';

// Panel L1 feedback banner (toast.js) logic tests on a minimal fake DOM.
// Real CSS, geometry and skin inheritance are covered by tools/run-panel-feedback-harness.js (Edge).

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const MODULES = path.resolve(__dirname, '..', 'launcher', 'web', 'modules');
const TOAST_SOURCE = fs.readFileSync(path.join(MODULES, 'toast.js'), 'utf8');
const COPY_SOURCE = fs.readFileSync(path.join(MODULES, 'player-feedback-copy.js'), 'utf8');

let passed = 0;
function check(name, callback) {
    callback();
    passed++;
    process.stdout.write('PASS ' + name + '\n');
}

function matches(el, selector) {
    if (!el || !el.getAttribute) return false;
    if (selector[0] === '.') return el.classList.contains(selector.slice(1));
    if (selector[0] === '#') return el.id === selector.slice(1);
    const attr = /^\[([\w-]+)\]$/.exec(selector);
    if (attr) return el.hasAttribute(attr[1]);
    return el.tagName === selector.toUpperCase();
}

function createFakeElement(tag) {
    const attrs = Object.create(null);
    const classes = new Set();
    const styles = Object.create(null);
    const el = {
        tagName: String(tag || 'div').toUpperCase(),
        id: '',
        hidden: false,
        textContent: '',
        parentNode: null,
        children: [],
        offsetWidth: 1024,
        _position: 'relative',
        _rect: { left: 0, top: 0, width: 1024, height: 576, right: 1024, bottom: 576 },
        style: {
            display: '',
            setProperty(k, v) { styles[k] = String(v); },
            removeProperty(k) { delete styles[k]; },
            getPropertyValue(k) { return styles[k] || ''; }
        },
        classList: {
            add(...names) { names.forEach(n => classes.add(n)); },
            remove(...names) { names.forEach(n => classes.delete(n)); },
            contains(name) { return classes.has(name); }
        },
        get className() { return Array.from(classes).join(' '); },
        set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(n => classes.add(n)); },
        get firstChild() { return this.children[0] || null; },
        setAttribute(k, v) { attrs[k] = String(v); if (k === 'id') this.id = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
        removeAttribute(k) { delete attrs[k]; },
        appendChild(child) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = this;
            this.children.push(child);
            return child;
        },
        removeChild(child) {
            const idx = this.children.indexOf(child);
            if (idx >= 0) this.children.splice(idx, 1);
            child.parentNode = null;
            return child;
        },
        querySelectorAll(selector) {
            const out = [];
            (function walk(node) {
                node.children.forEach(child => { if (matches(child, selector)) out.push(child); walk(child); });
            })(this);
            return out;
        },
        querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
        closest(selector) {
            let node = this;
            while (node) { if (matches(node, selector)) return node; node = node.parentNode; }
            return null;
        },
        getBoundingClientRect() { return this._rect; },
        addEventListener() {}
    };
    return el;
}

function rect(left, top, width, height) {
    return { left, top, width, height, right: left + width, bottom: top + height };
}

function createHarness(options) {
    options = options || {};
    let panelOpen = options.panelOpen !== false;
    const bridgeSent = [];
    const audioCues = [];
    const timers = new Map();
    let nextTimerId = 1;
    let clock = 1000;

    const body = createFakeElement('body');
    const container = createFakeElement('div');
    container.id = 'panel-container';
    container.hidden = !panelOpen;
    const content = createFakeElement('div');
    content.id = 'panel-content';
    container.appendChild(content);
    body.appendChild(container);

    // 先打开再关闭的缓存面板：display:none、零矩形，但仍在 DOM 中排在前面。
    const cachedPanel = createFakeElement('div');
    cachedPanel.style.display = 'none';
    cachedPanel._rect = rect(0, 0, 0, 0);
    const cachedShell = createFakeElement('div');
    cachedShell.setAttribute('data-feedback-host', '');
    cachedShell._rect = rect(0, 0, 0, 0);
    cachedPanel.appendChild(cachedShell);
    content.appendChild(cachedPanel);

    // 当前活跃面板：缩放壳 1.25x，工作台壳为承载，顶栏为锚点。
    const activePanel = createFakeElement('div');
    activePanel._rect = rect(120, 60, 1280, 720);
    const shell = createFakeElement('div');
    shell.className = 'workbench-shell';
    if (options.host !== false) shell.setAttribute('data-feedback-host', '');
    if (options.theme) shell.setAttribute('data-feedback-theme', options.theme);
    shell.offsetWidth = 1024;
    shell._rect = rect(120, 60, 1280, 720);
    const header = createFakeElement('header');
    header.setAttribute('data-feedback-anchor', '');
    header._rect = rect(120, 60, 1280, 60); // 逻辑高度 48px
    shell.appendChild(header);
    activePanel.appendChild(shell);
    content.appendChild(activePanel);

    const document = {
        body,
        createElement: tag => createFakeElement(tag),
        createElementNS: (ns, tag) => createFakeElement(tag),
        getElementById(id) {
            let found = null;
            (function walk(node) {
                if (found) return;
                if (node.id === id) { found = node; return; }
                node.children.forEach(walk);
            })(body);
            return found;
        }
    };

    const windowObj = {
        BootstrapAudio: { cue(name) { audioCues.push(name); } },
        addEventListener() {},
        removeEventListener() {}
    };

    const sandbox = {
        window: windowObj,
        document,
        Date: { now: () => clock },
        getComputedStyle: el => ({ position: el._position || 'relative' }),
        Panels: {
            isOpen() { return panelOpen; },
            getActiveElement() { return options.noPanelsApi ? null : activePanel; }
        },
        Bridge: { send(msg) { bridgeSent.push(msg); return true; } },
        setTimeout(fn, ms) { const id = nextTimerId++; timers.set(id, { fn, ms }); return id; },
        clearTimeout(id) { timers.delete(id); },
        console
    };
    if (options.noPanelsApi) delete sandbox.Panels.getActiveElement;
    vm.createContext(sandbox);
    if (options.withCopy !== false) vm.runInContext(COPY_SOURCE, sandbox);
    vm.runInContext(TOAST_SOURCE + '\nthis.__Toast = Toast;', sandbox);

    return {
        Toast: sandbox.__Toast,
        container, shell, cachedShell, header,
        bridgeSent, audioCues, timers,
        banner() { return document.getElementById('panel-feedback-banner'); },
        advance(ms) { clock += ms; },
        runTimersUpTo(ms) {
            clock += ms;
            Array.from(timers.entries()).forEach(([id, entry]) => {
                if (timers.has(id) && entry.ms <= ms) { timers.delete(id); entry.fn(); }
            });
        },
        runAllTimers() {
            for (let guard = 0; guard < 10 && timers.size; guard++) {
                Array.from(timers.entries()).forEach(([id, entry]) => {
                    if (timers.has(id)) { timers.delete(id); clock += entry.ms; entry.fn(); }
                });
            }
        }
    };
}

check('panel-open error mounts inside the active skin host, anchored under the header', function() {
    const h = createHarness();
    h.Toast.add('<FONT COLOR="#FF5555">背包已满（50/50）<BR>请先整理背包</FONT>', 'error');
    const state = h.Toast.debugState();
    assert.strictEqual(state.visible, true);
    assert.strictEqual(state.severity, 'error');
    assert.strictEqual(state.text, '背包已满（50/50） 请先整理背包');
    assert.strictEqual(state.placement, 'host');
    assert.strictEqual(state.anchored, true);
    assert.strictEqual(state.last.shownInPanel, true);
    assert.deepStrictEqual(h.bridgeSent, []);
    assert.deepStrictEqual(h.audioCues, ['rejected']);
    const banner = h.banner();
    assert.strictEqual(banner.parentNode, h.shell, 'banner inherits the active workbench skin');
    assert.notStrictEqual(banner.parentNode, h.cachedShell, 'display:none cached panel must not be picked');
    assert.strictEqual(banner.getAttribute('role'), 'alert');
    assert.strictEqual(banner.getAttribute('aria-live'), 'assertive');
    // 逻辑坐标：顶栏下沿 48px、水平居中 512px，不再写死 52px 或另算缩放。
    assert.strictEqual(banner.style.getPropertyValue('--fb-top'), '48px');
    assert.strictEqual(banner.style.getPropertyValue('--fb-left'), '512px');
    assert.strictEqual(banner.style.getPropertyValue('--fb-scale'), '');
    assert.ok(banner.querySelector('.panel-feedback-icon').children.length > 0, 'line SVG icon rendered');
});

check('cached display:none panels are skipped even without Panels.getActiveElement', function() {
    const h = createHarness({ noPanelsApi: true });
    h.Toast.add('提示', 'info');
    assert.strictEqual(h.banner().parentNode, h.shell);
});

check('root fallback uses the real panel rect and transform scale when no host is declared', function() {
    const h = createHarness({ host: false });
    h.Toast.add('兜底提示', 'warning');
    const banner = h.banner();
    assert.strictEqual(banner.parentNode, h.container);
    assert.strictEqual(banner.getAttribute('data-placement'), 'root');
    assert.strictEqual(banner.style.getPropertyValue('--fb-scale'), '1.2500');
    assert.strictEqual(banner.style.getPropertyValue('--fb-top'), '120px', 'root mode still hangs under the real header');
    h.header._rect = rect(0, 0, 0, 0);
    h.Toast.dismissPanel();
    h.Toast.add('无锚点兜底', 'warning');
    assert.strictEqual(banner.style.getPropertyValue('--fb-top'), Math.round(60 + 10 * 1.25) + 'px');
});

check('host theme is projected onto the banner (paper panels)', function() {
    const h = createHarness({ theme: 'paper' });
    h.Toast.add('已保存', 'success');
    assert.strictEqual(h.banner().getAttribute('data-feedback-theme'), 'paper');
});

check('enter transition commits a start frame; leave fades before hiding', function() {
    const h = createHarness();
    h.Toast.add('短暂成功', 'success', { durationMs: 1200 });
    const banner = h.banner();
    assert.strictEqual(banner.hidden, false);
    assert.ok(banner.classList.contains('is-visible'));
    h.runTimersUpTo(1200);
    assert.ok(banner.classList.contains('is-leaving'), 'leave phase keeps node visible for the fade');
    assert.strictEqual(banner.hidden, false);
    h.runAllTimers();
    assert.strictEqual(banner.hidden, true);
    assert.strictEqual(h.Toast.debugState().visible, false);
});

check('repeated identical message folds into ×N instead of looking frozen', function() {
    const h = createHarness();
    h.Toast.add('已购买', 'success');
    h.Toast.add('已购买', 'success');
    h.Toast.add('已购买', 'success');
    assert.strictEqual(h.Toast.debugState().count, 3);
    assert.strictEqual(h.banner().querySelector('.panel-feedback-count').textContent, '×3');
    assert.strictEqual(h.container.querySelectorAll('#panel-feedback-banner').length, 1);
});

check('lower severity from another source cannot preempt an error inside min exposure', function() {
    const h = createHarness();
    h.Toast.add('购买失败：金币不足', 'error');
    h.advance(300);
    h.Toast.add('筛选已重置', 'success');
    let state = h.Toast.debugState();
    assert.strictEqual(state.text, '购买失败：金币不足');
    assert.strictEqual(state.queued, '筛选已重置');
    h.runTimersUpTo(900);
    state = h.Toast.debugState();
    assert.strictEqual(state.text, '筛选已重置');
    assert.strictEqual(state.severity, 'success');
});

check('same sourceKey replaces immediately so a recovered operation clears its old error', function() {
    const h = createHarness();
    h.Toast.add('装备没有完成', 'error', { sourceKey: 'build.equip' });
    h.advance(100);
    h.Toast.add('已确认上次操作的结果', 'success', { sourceKey: 'build.equip' });
    assert.strictEqual(h.Toast.debugState().text, '已确认上次操作的结果');
    assert.strictEqual(h.Toast.debugState().queued, '');
});

check('higher severity replaces a lower one at once', function() {
    const h = createHarness();
    h.Toast.add('已加入购物车', 'success');
    h.Toast.add('背包空间不足', 'warning');
    assert.strictEqual(h.Toast.debugState().severity, 'warning');
});

check('legacy object-as-second-argument keeps severity and silent (settings panel signature)', function() {
    const h = createHarness();
    h.Toast.add('游戏设置已保存', { severity: 'success', silent: true });
    assert.strictEqual(h.Toast.debugState().severity, 'success');
    assert.deepStrictEqual(h.audioCues, []);
    h.Toast.dismissPanel();
    h.Toast.add('设置保存失败', { severity: 'error', persistAfterClose: true });
    assert.strictEqual(h.bridgeSent.length, 1);
    assert.strictEqual(h.bridgeSent[0].severity, 'error', 'Host never receives an object as severity');
});

check('raw error codes never reach the banner text; code goes to diagnostics', function() {
    const h = createHarness();
    h.Toast.add('保存失败：key_refresh_timeout', 'error', { domain: 'settings' });
    const state = h.Toast.debugState();
    assert.ok(!/key_refresh_timeout/.test(state.text), state.text);
    assert.strictEqual(state.code, 'key_refresh_timeout');
    assert.strictEqual(h.banner().getAttribute('data-feedback-code'), 'key_refresh_timeout');
});

check('code-only spec renders dictionary copy with domain verb', function() {
    const h = createHarness();
    h.Toast.add({ code: 'not_sent', domain: 'kshop', severity: 'error' });
    assert.strictEqual(h.Toast.debugState().text, '没有连上游戏，这次购买没有发出，请稍后重试。');
    assert.deepStrictEqual(h.audioCues, ['rejected']);
});

check('works without PlayerCopy loaded (dev harness pages)', function() {
    const h = createHarness({ withCopy: false });
    h.Toast.add('普通提示');
    assert.strictEqual(h.Toast.debugState().text, '普通提示');
});

check('silent option suppresses audio cue while keeping visual severity', function() {
    const h = createHarness();
    h.Toast.add('已有操作在进行中，请稍候', 'warning', { silent: true });
    assert.strictEqual(h.Toast.debugState().severity, 'warning');
    assert.deepStrictEqual(h.audioCues, []);
});

check('info and omitted severity stay visually calm and audio-silent', function() {
    const h = createHarness();
    h.Toast.add('普通提示信息');
    assert.strictEqual(h.Toast.debugState().severity, 'info');
    h.Toast.add('显式信息', 'info');
    assert.deepStrictEqual(h.audioCues, []);
});

check('dismissPanel hides banner and clears pending timers and queue', function() {
    const h = createHarness();
    h.Toast.add('阻断提示', 'error');
    h.Toast.add('次要提示', 'info');
    assert.ok(h.timers.size > 0);
    h.Toast.dismissPanel();
    assert.strictEqual(h.Toast.debugState().visible, false);
    assert.strictEqual(h.Toast.debugState().queued, '');
    assert.strictEqual(h.timers.size, 0);
});

check('persistAfterClose routes directly to Host panel-toast even while panel is open', function() {
    const h = createHarness();
    h.Toast.add('已整容并扣费', 'success', { persistAfterClose: true, silent: true });
    const state = h.Toast.debugState();
    assert.strictEqual(state.last.shownInPanel, false);
    assert.strictEqual(state.last.sentToHost, true);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(h.bridgeSent[0])), {
        type: 'panel-toast', html: '已整容并扣费', severity: 'success'
    });
});

check('panel-closed state routes to Host panel-toast', function() {
    const h = createHarness({ panelOpen: false });
    h.Toast.add('关闭后的外部回执', 'info');
    assert.strictEqual(h.Toast.debugState().last.sentToHost, true);
    assert.strictEqual(h.bridgeSent[0].html, '关闭后的外部回执');
});

check('HTML tag stripping prevents raw markup from leaking into banner text', function() {
    const h = createHarness();
    h.Toast.add('<img src=x onerror=alert(1)>无法卸下<br/><b>请先清理</b>', 'error');
    assert.strictEqual(h.Toast.debugState().text, '无法卸下 请先清理');
});

check('PlayerCopy: unknown codes fall back to domain copy and stable 9xx references', function() {
    const Copy = require(path.join(MODULES, 'player-feedback-copy.js'));
    assert.strictEqual(Copy.text('mystery_failure', { domain: 'crafting' }), '合成没有完成，请重试。');
    assert.strictEqual(Copy.text('constructor', { domain: 'loot', fallback: '领取失败' }), '领取失败');
    assert.strictEqual(Copy.isKnown('toString'), false);
    assert.ok(!/mystery_failure/.test(Copy.text('mystery_failure')));
    assert.strictEqual(Copy.ref('timeout', 'kshop'), 'KS-103');
    assert.ok(/^GN-9\d\d$/.test(Copy.ref('mystery_failure')));
    assert.strictEqual(Copy.ref('mystery_failure'), Copy.ref('mystery_failure'));
    assert.deepStrictEqual(Copy.lint('正在等待 Host 确认写入').map(h => h.label).sort(), ['内部状态词', '协议字段', '跨层名词'].sort());
    assert.deepStrictEqual(Copy.lint('金币不足，请先出售物品。'), []);
    const diag = Copy.diagnostics({ code: 'timeout', domain: 'kshop', panel: 'kshop', text: '超时' });
    assert.ok(/KS-103/.test(diag) && /timeout/.test(diag));
});

process.stdout.write('Panel toast: ' + passed + '/' + passed + ' passed\n');
