/* 有界离线夹具。按钮明确启动验证；生产 lazy closure 不加载本文件。 */
(function() {
    'use strict';
    var params = new URLSearchParams(location.search);
    if (!params.has('qa') && !params.has('shot')) return;
    var delay = function(ms) { return new Promise(function(resolve) { setTimeout(resolve, ms); }); };
    var frame = function() { return new Promise(requestAnimationFrame); };
    var report = [];
    function check(condition, text) { if (!condition) throw new Error(text); report.push(text); }
    function $(id) { return document.getElementById(id); }
    function status() { return SleepPanel.debugState(); }
    function key(node, name, options) {
        var event = new KeyboardEvent('keydown', Object.assign({key:name, bubbles:true, cancelable:true}, options || {}));
        node.dispatchEvent(event); return event;
    }
    function typeTime(text, enter) {
        var node = $('sleep-time'); node.focus();
        text.split('').forEach(function(ch) { key(node, ch); });
        if (enter !== false) key(node, 'Enter');
    }
    function dialPoint(minutes, radius) {
        var svg = $('sleep-dial'), a = SleepRuntime.dialAngle(minutes) * Math.PI / 180;
        var p = new DOMPoint(220 + radius * Math.sin(a), 220 - radius * Math.cos(a)).matrixTransform(svg.getScreenCTM());
        return {x:p.x, y:p.y};
    }
    function pointer(type, at, options) {
        $('sleep-dial').dispatchEvent(new PointerEvent(type, Object.assign({bubbles:true, cancelable:true, pointerId:7, button:0, buttons:1,
            isPrimary:true, clientX:at.x, clientY:at.y}, options || {})));
    }
    function tap(minutes, radius) { var at = dialPoint(minutes, radius || 187); pointer('pointerdown', at); pointer('pointerup', at); }
    async function settle() {
        var deadline = performance.now() + 5000;
        while (status().moodAnimating) { if (performance.now() > deadline) throw new Error('窗景动画未收敛'); await frame(); }
    }
    async function open() {
        await window.__open();
        var deadline = performance.now() + 5000;
        while (!window.SleepPanel || status().phase !== 'editing') {
            if (performance.now() > deadline) throw new Error('床铺状态未载入');
            await delay(25);
        }
        await frame();
        report.push('床铺状态已载入');
    }
    function rect(node) { return node.getBoundingClientRect(); }
    function inside(inner, outer) { return inner.left >= outer.left - 1 && inner.top >= outer.top - 1 && inner.right <= outer.right + 1 && inner.bottom <= outer.bottom + 1; }
    function texts(selector) { return Array.prototype.map.call(document.querySelectorAll(selector), function(node) { return node.textContent; }); }
    function hitTest(node, label) {
        var r = rect(node);
        var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        check(hit === node || (hit && node.contains(hit)), label + ' 可在中心点直接点击命中');
    }
    async function run() {
        report = [];
        try { localStorage.removeItem('cf7.sleep.lastTargetMinutes.v1'); } catch (_) {}
        window.__closeFails = false; window.__cycleEnabled = true; window.__cyclePaused = false; window.__supportsModeSwitch = true; window.__fault = null; window.__ext = {}; window.__time = 583;
        await open();
        var original = window.__time, writes = window.__commits;
        var panel = document.querySelector('.sleep-panel');
        check(getComputedStyle(document.querySelector('.sleep-body')).pointerEvents !== 'none', '.sleep-body 未被 pointer-events:none 屏蔽');
        check(status().draft === 1140, '默认草稿落在距此刻 ≥1 小时的下一个黄昏');
        check(document.querySelectorAll('#sleep-skyring path').length === 48, '外圈天穹带四十八段');
        var allCards = Array.prototype.slice.call(document.querySelectorAll('.sleep-card'));
        check(allCards.map(function(card) { return card.dataset.card; }).join() === 'dawn,day,dusk,night,last', '四张时段卡 + 右侧固定第 5 槽位“上次”');
        check(status().cards.length === 4 && status().cards.map(function(card) { return card.id; }).join() === 'dawn,day,dusk,night', '首次仅四张主时段卡带有目标时间');
        var emptyLast = document.querySelector('[data-card="last"]');
        check(!document.querySelector('[data-card="plus8"]') && !$('sleep-last') && emptyLast.dataset.empty === 'true' && emptyLast.disabled && emptyLast.querySelector('.sleep-card-time').textContent === '--:--', '无“+8 小时”，首次“上次”槽位为暗态 --:-- 占位');
        check(status().cards.filter(function(card) { return card.pressed; }).length === 1 && document.querySelector('[data-card="dusk"]').getAttribute('aria-pressed') === 'true', '只有与草稿同目标的一张卡被选中');
        check(status().primary === '休息到 19:00' && $('sleep-status').textContent.indexOf('共睡 9 小时 17 分') >= 0, '主按钮写明后果且显示时长');
        // 真实命中检测：防止样式遮挡或 pointer-events 继承导致点不动。
        Array.prototype.forEach.call(document.querySelectorAll('.sleep-card:not(:disabled)'), function(card) { hitTest(card, '时段卡 ' + card.dataset.card); });
        Array.prototype.forEach.call(document.querySelectorAll('[data-mode-option]'), function(btn) { hitTest(btn, '模式按钮 ' + btn.dataset.modeOption); });
        hitTest($('sleep-time'), '时刻控件');
        hitTest($('sleep-detail-toggle'), '详情按钮');
        hitTest($('sleep-cancel'), '取消按钮');
        hitTest($('sleep-close'), '关闭按钮');
        var numerals = texts('.sleep-dial-numbers text');
        check(numerals.join() === '0,3,6,9,12,15,18,21' && !$('sleep-minute-hand') && !$('sleep-hour-hand'), '只有 24 小时刻度，无 12 小时数字与分针');
        var top = document.querySelector('.sleep-dial-numbers text:nth-child(5)'), bottom = document.querySelector('.sleep-dial-numbers text:nth-child(1)');
        check(top.textContent === '12' && Number(top.getAttribute('y')) < Number(bottom.getAttribute('y')), '正午在顶、子夜在底');
        // D4：指针、此刻点与睡眠弧共用同一坐标。
        var handAngle = Number(/rotate\(([-\d.]+)deg\)/.exec($('sleep-hand').style.transform)[1]);
        check(Math.abs(handAngle - SleepRuntime.dialAngle(1140)) < .01, '指针角度与 24 小时坐标一致');
        var dot = $('sleep-now-dot'), expectDot = [220 + 187 * Math.sin(SleepRuntime.dialAngle(583) * Math.PI / 180), 220 - 187 * Math.cos(SleepRuntime.dialAngle(583) * Math.PI / 180)];
        check(Math.abs(Number(dot.getAttribute('cx')) - expectDot[0]) < .05 && Math.abs(Number(dot.getAttribute('cy')) - expectDot[1]) < .05, '此刻点落在同一坐标');
        check($('sleep-arc').getAttribute('d').indexOf('M' + expectDot[0].toFixed(2) + ' ' + expectDot[1].toFixed(2)) === 0, '睡眠弧从此刻点出发');
        // D3：外圈点击跳转、拖动一圈即一天。
        tap(720); check(status().draft === 720, '点击外圈任意处直接跳到该时刻');
        var start = dialPoint(720, 187); pointer('pointerdown', start);
        [780, 900, 1080].forEach(function(m) { pointer('pointermove', dialPoint(m, 187)); });
        check(status().draft === 1080 && status().dragging, '拖动四分之一圈 = 6 小时');
        [1260, 0, 180, 360, 540, 700].forEach(function(m) { pointer('pointermove', dialPoint(m, 187)); });
        pointer('pointerup', dialPoint(700, 187));
        check(status().draft === 690 && !status().dragging, '一整圈回到同一天的位置（吸附半小时）');
        pointer('pointerdown', dialPoint(720, 187)); pointer('pointermove', dialPoint(727, 187), {shiftKey:true}); pointer('pointerup', dialPoint(727, 187), {shiftKey:true});
        check(status().draft === 725, 'Shift 拖动精调到 5 分钟');
        tap(720, 60); check(status().draft === 725, '点击中央窗景不改时间');
        // D5：轻点指针本身不改值。
        typeTime('2317'); check(status().draft === 1397, '四位数字键入直接落定');
        tap(1397); check(status().draft === 1397, '零位移轻点指针不把 23:17 吸成整点');
        // D6：回车只应用时间，不转移焦点、不提交。
        typeTime('18:30', false);
        check($('sleep-time').textContent === '18:30' && status().typing === '18:30' && status().primaryDisabled && status().primary === '先按回车确认时间', '键入中禁止提交并提示回车');
        key($('sleep-time'), 'Enter');
        check(status().draft === 1110 && document.activeElement === $('sleep-time'), '回车应用 18:30 且焦点留在时刻控件');
        key($('sleep-time'), 'Enter'); key(document.activeElement, 'Enter');
        check(window.__commits === writes && status().phase === 'editing', '连续回车不会触发入睡');
        // D10：首位数字实时回显。
        key($('sleep-time'), '1');
        check($('sleep-time').textContent === '1' && $('sleep-time').classList.contains('is-typing'), '首位数字立即回显');
        key($('sleep-time'), 'Backspace'); check($('sleep-time').textContent === '' || status().typing === '', '退格清除缓冲');
        key($('sleep-time'), '2'); key($('sleep-time'), 'Escape');
        check(status().typing === '' && $('sleep-time').textContent === '18:30', 'Esc 撤销键入并恢复草稿');
        key($('sleep-time'), '7'); window.__emit({type:'panel_esc', reason:'escape'});
        check(status().phase === 'editing' && status().typing === '', '键入中的第一次 Esc 只撤销字段编辑');
        typeTime('+8h'); check(status().draft === SleepRuntime.wrap(583 + 480), '宽容解析 +8h');
        typeTime('6:30'); check(status().draft === 390, '宽容解析 6:30');
        typeTime('25:99');
        check(status().invalid && status().primaryDisabled && !$('sleep-error').hidden, '非法时间阻止提交并给出提示');
        key($('sleep-time'), 'Escape'); check(!status().invalid && !status().primaryDisabled && status().draft === 390, 'Esc 后恢复可提交');
        // D9：目标等于此刻禁用；跨午夜标明次日。
        typeTime('0943'); check(status().primaryDisabled && $('sleep-status').textContent.indexOf('此刻') >= 0, '目标等于此刻时禁用提交');
        typeTime('0600');
        check(status().primary === '休息到 次日 06:00' && !$('sleep-nextday').hidden, '跨午夜写明次日');
        // 精调：方向键/滚轮按网格步进。
        window.__cues.length = 0; await delay(70);
        key($('sleep-time'), 'ArrowUp'); check(status().draft === 390, '↑ 调半小时');
        key($('sleep-time'), 'ArrowUp', {shiftKey:true}); check(status().draft === 395, 'Shift+↑ 精调 5 分');
        $('sleep-time').dispatchEvent(new WheelEvent('wheel', {deltaY:120, bubbles:true, cancelable:true})); check(status().draft === 390, '滚轮向下回到网格');
        check(window.__cues.indexOf('toggle') >= 0, '拨动有机械音提示');
        // 时段卡：单击预览、方向键切换，焦点链 卡 → 时刻 → 主按钮。
        document.querySelector('[data-card="dawn"]').click();
        check(status().draft === 360 && window.__cues.indexOf('select') >= 0 && window.__commits === writes, '单击时段卡只预览不提交');
        document.querySelector('[data-card="dawn"]').focus(); key(document.activeElement, 'ArrowRight');
        check(document.activeElement.dataset.card === 'day' && status().draft === 720, '方向键在时段卡间切换并预览');
        key(document.activeElement, 'ArrowDown'); check(document.activeElement === $('sleep-time'), '↓ 从时段卡进入时刻控件');
        key(document.activeElement, 'ArrowRight'); check(document.activeElement === $('sleep-confirm'), '→ 从时刻控件进入主按钮');
        key(document.activeElement, 'ArrowUp'); check(document.activeElement === $('sleep-time'), '主按钮 ↑ 回到时刻控件');
        key(document.activeElement, 'ArrowLeft'); check(document.activeElement.dataset.card === 'day', '← 从时刻控件回到时段卡');
        // 文案：按时段切换，不宣称敌人变强；倍率只在详情。
        check($('sleep-eyebrow').textContent.indexOf('床铺 · ') >= 0, '眉题随床铺与时段变化');
        typeTime('1900'); check($('sleep-risk').textContent.indexOf('天色将暗') >= 0, '黄昏文案');
        typeTime('2230'); check($('sleep-risk').textContent.indexOf('伸手不见五指') >= 0 && $('sleep-eyebrow').textContent.indexOf('睡到深夜') >= 0, '深夜文案与眉题');
        check($('sleep-risk').textContent.indexOf('×') < 0 && $('sleep-detail').textContent.indexOf('×2') >= 0 && getComputedStyle($('sleep-detail')).visibility === 'hidden', '精确倍率只在详情中');
        $('sleep-detail-toggle').click(); check(getComputedStyle($('sleep-detail')).visibility === 'visible', '详情可按需展开');
        check(texts('.sleep-panel p, .sleep-panel strong').join('').indexOf('更强') < 0, '不出现“敌人更强”');
        // 窗景：日月正立、独立轨道、不出窗框。
        typeTime('1200'); await settle();
        var sun = $('sleep-sun'), moon = $('sleep-moon');
        check(Number(sun.style.opacity) > .9 && Number(moon.style.opacity) === 0, '正午只见太阳');
        check(!sun.hasAttribute('transform') && !moon.hasAttribute('transform') && !sun.closest('[transform*="rotate"]'), '日月不随盘旋转，始终正立');
        typeTime('0000'); await settle();
        check(Number(moon.style.opacity) > .9 && Number(sun.style.opacity) === 0, '子夜只见月亮');
        var win = document.querySelector('.sleep-window-frame').getBBox(), mx = Number(moon.getAttribute('x')), my = Number(moon.getAttribute('y'));
        check(mx >= win.x && mx + 34 <= win.x + win.width && my >= win.y && my + 34 <= win.y + win.height, '月亮完整位于窗内不被硬切');
        typeTime('2100');
        check(status().moodAnimating, '窗景平滑追随目标时刻');
        await settle(); check(status().stage === 1260, '窗景收敛到目标时刻');
        // 布局。
        var root = rect(panel), confirm = rect($('sleep-confirm'));
        check(root.left >= -1 && root.top >= -1 && root.right <= innerWidth + 1 && root.bottom <= innerHeight + 1, '面板在当前画布内');
        check(document.elementFromPoint(confirm.x + confirm.width / 2, confirm.y + confirm.height / 2).id === 'sleep-confirm', '主按钮可命中');
        check(document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight, '无页面滚动溢出');
        var controls = rect(document.querySelector('.sleep-controls'));
        check(Array.prototype.every.call(document.querySelectorAll('.sleep-card, .sleep-time, .sleep-reading, .sleep-status'), function(node) { return inside(rect(node), controls); }), '右栏内容不越界');
        check(Array.prototype.every.call(document.querySelectorAll('.sleep-card'), function(card) {
            return inside(rect(card.querySelector('.sleep-card-label')), rect(card)) && inside(rect(card.querySelector('.sleep-card-time')), rect(card));
        }), '时段卡文字在卡内');
        var header = rect(document.querySelector('.sleep-header'));
        var modeRect = rect($('sleep-mode')), nowRect = rect(document.querySelector('.sleep-now')), closeRect = rect($('sleep-close'));
        check(inside(modeRect, header) && inside(nowRect, header) && inside(closeRect, header) && modeRect.right <= nowRect.left + 1 && nowRect.right <= closeRect.left + 1, '顶栏模式切换、此刻与关闭不越界不重叠');
        check(Array.prototype.every.call(document.querySelectorAll('.sleep-card'), function(card) {
            var r = rect(card);
            return Math.abs(r.width / r.height - 1056 / 1509) < .015;
        }), '原版卡框与“上次”占位均保持原比例');
        check(inside(rect($('sleep-dial')), rect(document.querySelector('.sleep-watch-space'))), '天穹盘不被截断');
        // 减少动态偏好。
        var nativeMatchMedia = window.matchMedia, preference = new EventTarget(); preference.matches = false;
        window.matchMedia = function(query) { return query === '(prefers-reduced-motion: reduce)' ? preference : nativeMatchMedia.call(window, query); };
        try {
            $('sleep-cancel').click(); await open();
            preference.matches = true; preference.dispatchEvent(new Event('change'));
            typeTime('0630'); check(!status().moodAnimating && status().stage === 390, '减少动态偏好下窗景直接落到终态');
            $('sleep-cancel').click();
        } finally { window.matchMedia = nativeMatchMedia; }
        check(window.__time === original && window.__commits === writes, '所有草稿操作不写时钟');
        check(status().phase === 'closed', '取消关闭面板');
        // 入睡：单次提交、0.8 秒旅程、醒来提示、关闭失败保留面板。
        await open(); typeTime('0630'); window.__closeFails = true; window.__cues.length = 0;
        $('sleep-confirm').click(); await delay(120);
        check(window.__time === 390 && window.__commits === writes + 1, '主按钮单次提交目标时间');
        check(panel = document.querySelector('.sleep-panel'), '面板仍在');
        check(panel.classList.contains('is-journey') && status().journey, '入睡旅程快进时间');
        check($('sleep-wake').textContent === '已是 06:30 · 晨光初现' && $('sleep-eyebrow').textContent.indexOf('恒昼') < 0, '醒来提示写明时刻与天色');
        check(window.__cues.indexOf('activate') >= 0 && window.__cues.indexOf('success') >= 0, '入睡与醒来有音效');
        await delay(1300);
        check(status().phase === 'applied' && !$('sleep-error').hidden, '关闭投递失败保留面板与可见错误');
        window.__closeFails = false; $('sleep-confirm').click();
        check(status().phase === 'closed' && window.__commits === writes + 1, '重试关闭不重放入睡');
        // 点击跳过旅程。
        window.__time = 583; await open(); typeTime('2100'); $('sleep-confirm').click(); await delay(60);
        $('sleep-curtain').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
        check(status().phase === 'closed' && window.__commits === writes + 2, '点击幕布立即跳过旅程');
        // D8：上次设定刚过去时不作默认；距此刻 ≥1 小时才作为默认；第 5 槽位持久化且重复时不双亮。
        check(localStorage.getItem('cf7.sleep.lastTargetMinutes.v1') === '1260', '上次设定 21:00 已写入 localStorage');
        window.__time = 1260; await open();
        var lastCard = document.querySelector('[data-card="last"]');
        check(status().draft === 360 && lastCard.disabled && lastCard.dataset.now === 'true' && lastCard.querySelector('.sleep-card-time').textContent === '21:00',
            '上次 21:00 与此刻重合：不作默认、“上次”槽位禁用标为此刻');
        $('sleep-cancel').click(); window.__time = 583; await open();
        lastCard = document.querySelector('[data-card="last"]');
        check(status().draft === 1260 && lastCard.dataset.duplicate === 'true' && lastCard.getAttribute('aria-pressed') === 'false'
            && document.querySelector('[data-card="night"]').getAttribute('aria-pressed') === 'true'
            && document.querySelectorAll('.sleep-card[aria-pressed="true"]').length === 1,
            '上次 21:00 与“入夜”同目标：第 5 槽位保留但不双亮，距此刻 ≥1 小时时默认沿用');
        $('sleep-cancel').click();
        // 未知结果：只读核对，不重复写。
        await open(); typeTime('1905'); window.__fault = 'unknown_applied'; $('sleep-confirm').click(); await delay(40);
        check(status().phase === 'unknown' && window.__cues.indexOf('unknown') >= 0, '未知提交进入核对');
        check(document.querySelector('[data-card="dawn"]').disabled && $('sleep-time').getAttribute('aria-disabled') === 'true', '核对期间冻结草稿');
        var queries = window.__queries; $('sleep-confirm').click(); await delay(1400);
        check(window.__queries === queries + 1 && window.__commits === writes + 3 && status().phase === 'closed', '查询旧结果后关闭且不重复提交');
        // 上次设定作为第 5 槽位（与四张卡不同且跨重开记住）。
        check(localStorage.getItem('cf7.sleep.lastTargetMinutes.v1') === '1145', '19:05 已持久化到 localStorage');
        window.__time = 583; await open();
        lastCard = document.querySelector('[data-card="last"]');
        check(lastCard.dataset.empty !== 'true' && Number(lastCard.dataset.preset) === 1145
            && lastCard.querySelector('.sleep-card-time').textContent === '19:05'
            && lastCard.dataset.duplicate !== 'true' && lastCard.getAttribute('aria-pressed') === 'true'
            && status().draft === 1145, '“上次 19:05”占第 5 槽位并作为默认');
        hitTest(lastCard, '上次槽位');
        document.querySelector('[data-card="day"]').click(); check(status().draft === 720, '切到白昼');
        lastCard.click(); check(status().draft === 1145, '单击“上次”回到 19:05');
        // 双击快捷时段卡直接入睡。
        document.querySelector('[data-card="dawn"]').dispatchEvent(new MouseEvent('dblclick', {bubbles:true, cancelable:true}));
        await delay(60);
        check(window.__commits === writes + 4 && window.__time === 360, '双击时段卡直接提交入睡');
        $('sleep-curtain').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
        check(status().phase === 'closed' && localStorage.getItem('cf7.sleep.lastTargetMinutes.v1') === '360', '双击入睡后跳过关闭并更新“上次”');
        // 模式：旧 Host 降级只读；新 Host 支持床上三态切换。
        window.__time = 420; window.__cycleEnabled = false; window.__supportsModeSwitch = false; await open();
        check(!$('sleep-notice').hidden && status().primary === '知道了' && !status().primaryDisabled && $('sleep-mode-name').textContent === '恒昼', '旧 Host 恒昼降级只读并指向设置');
        check(document.querySelector('[data-card="dawn"]').disabled && $('sleep-notice').textContent.indexOf('游戏设置 › 画面与战斗') >= 0, '恒昼下调时控件不可用但有出口');
        check(status().draft === window.__time && $('sleep-arc').hasAttribute('hidden') && $('sleep-eyebrow').textContent.indexOf('恒昼') >= 0, '恒昼盘面如实显示此刻，不预览夜晚');
        $('sleep-confirm').click(); check(status().phase === 'closed' && window.__commits === writes + 4, '“知道了”关闭面板不写时钟');
        // 新 Host：恒昼 → 流动（解锁控件并提交）。
        window.__supportsModeSwitch = true; window.__cycleEnabled = false; await open();
        check(document.querySelector('[data-mode-option="always_day"]').getAttribute('aria-checked') === 'true' && $('sleep-notice').textContent.indexOf('上方') >= 0, '新 Host 恒昼提示可在上方切换');
        document.querySelector('[data-mode-option="flowing"]').click();
        check(status().draftMode === 'flowing' && !document.querySelector('[data-card="dusk"]').disabled && status().primary.indexOf('切为流动 · 休息到 ') === 0, '从恒昼切回流动立即解锁时段卡');
        typeTime('0700'); check(status().primary === '切换为流动' && !status().primaryDisabled, '恒昼切回流动且时刻不变时主按钮为“切换为流动”');
        document.querySelector('[data-card="dusk"]').click();
        $('sleep-confirm').click(); await delay(60);
        check(window.__commits === writes + 5 && window.__cycleEnabled === true && window.__cyclePaused === false && window.__time === 1140, '确认后同步切换为流动并入睡');
        $('sleep-curtain').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
        // 仅切模式（不改时刻）+ 保存失败提示 + 不覆盖“上次”。
        var savedLast = localStorage.getItem('cf7.sleep.lastTargetMinutes.v1');
        window.__time = 583; await open();
        document.querySelector('[data-mode-option="frozen"]').click();
        typeTime('0943'); check(status().primary === '切换为定格' && !status().primaryDisabled, '仅切模式时目标等于此刻仍可提交');
        window.__fault = 'mode_save_fail'; window.__closeFails = true;
        $('sleep-confirm').click(); await delay(60);
        check(window.__commits === writes + 6 && window.__cyclePaused === true && window.__time === 583
            && $('sleep-status').textContent.indexOf('尚未保存') >= 0
            && localStorage.getItem('cf7.sleep.lastTargetMinutes.v1') === savedLast, '仅切模式保存失败给出提示且不覆盖“上次”');
        await delay(750); window.__closeFails = false; $('sleep-confirm').click();
        // 定格态写明“之后定格”；定格 → 恒昼不覆盖“上次”。
        await open();
        check(document.querySelector('[data-mode-option="frozen"]').getAttribute('aria-checked') === 'true' && /· 之后定格$/.test(status().primary), '定格模式主按钮写明之后定格');
        document.querySelector('[data-mode-option="always_day"]').click();
        check(status().primary === '切换为恒昼' && !status().primaryDisabled && document.querySelector('[data-card="dawn"]').disabled, '切向恒昼时锁定调时并显示“切换为恒昼”');
        $('sleep-confirm').click(); await delay(60);
        check(window.__commits === writes + 7 && window.__cycleEnabled === false && window.__cyclePaused === false
            && localStorage.getItem('cf7.sleep.lastTargetMinutes.v1') === savedLast, '切为恒昼清除暂停标志且不覆盖“上次”');
        $('sleep-curtain').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
        // settings_unavailable：明确拒绝且保留编辑态。
        window.__cycleEnabled = true; window.__cyclePaused = false; await open();
        document.querySelector('[data-mode-option="frozen"]').click();
        window.__fault = 'settings_unavailable';
        $('sleep-confirm').click(); await delay(40);
        check(status().phase === 'editing' && !$('sleep-error').hidden && $('sleep-error').textContent.indexOf('暂不可保存') >= 0, 'settings_unavailable 明确拒绝并保留编辑态');
        $('sleep-cancel').click();
        check($('sleep-mode') === null, '关闭后回收节点');
        await open(); check(document.querySelector('[data-mode-option="flowing"]').getAttribute('aria-checked') === 'true', '流动模式');
        // 可选扩展字段：存在则读取，畸形则剥离。
        $('sleep-cancel').click(); window.__ext = Object.assign({bed:'deluxe', keepsake:true}, __curves(false)); await open();
        typeTime('2230'); check(status().readingSource === 'curves' && status().period === 'deep' && $('sleep-detail').textContent.indexOf('×2') >= 0, '下发曲线驱动夜色解读');
        check(!!document.querySelector('[data-keepsake="true"]') && document.querySelector('[data-bed="deluxe"]'), '精制床与定情信物按下发值绘制');
        $('sleep-cancel').click(); window.__ext = Object.assign({bed:'deluxe', keepsake:true}, __curves(true)); await open();
        typeTime('2300'); check($('sleep-risk').textContent.indexOf('夜视仪') >= 0, '夜视仪生效时文案说明加成褪去');
        $('sleep-cancel').click(); window.__ext = {bed:'deluxe', keepsake:false}; await open();
        check(!document.querySelector('[data-keepsake]'), '未解锁时不提前展示定情信物');
        $('sleep-cancel').click(); window.__ext = {bed:'university'}; await open();
        check(!!document.querySelector('.sleep-shelf') && $('sleep-eyebrow').textContent.indexOf('大学宿舍') === 0, '大学宿舍中性小景');
        $('sleep-cancel').click(); window.__ext = {}; window.__fault = 'malformed_ext'; await open();
        check(status().phase === 'editing' && status().readingSource === 'table' && status().bed === null && !status().keepsake, '畸形扩展字段被剥离而不拒绝整份状态');
        $('sleep-cancel').click();
        // 旧回包不污染新草稿。
        await open(); window.__fault = 'late'; typeTime('1215'); $('sleep-confirm').click(); Panels.close(); await open(); await delay(220);
        check(status().phase === 'editing', '关闭重开后旧回包不污染新草稿');
        return report;
    }
    async function shot() {
        var deadline = performance.now() + 8000;
        while (!window.SleepPanel || status().phase !== 'editing') { if (performance.now() > deadline) break; await delay(25); }
        if (params.has('selectMode')) {
            var modeBtn = document.querySelector('[data-mode-option="' + params.get('selectMode') + '"]');
            if (modeBtn) modeBtn.click();
        }
        if (params.has('t')) typeTime(params.get('t').replace(':', ''));
        if (params.has('typing')) typeTime(params.get('typing'), false);
        if (params.has('journey')) { window.__closeFails = true; $('sleep-confirm').click(); await delay(params.has('reduced') ? 300 : 520); }
        else await settle();
        await delay(150);
        window.__shotReady = true;
    }
    if (params.has('shot')) { shot(); return; }
    var toolbar = document.createElement('aside');
    toolbar.style.cssText = 'position:fixed;left:4px;bottom:4px;z-index:2147483000;pointer-events:auto;background:#fff;color:#111;padding:4px;font:12px sans-serif;max-width:640px';
    toolbar.innerHTML = '<button id="sleep-qa-run">运行睡眠界面检查</button><button id="sleep-qa-open">重新打开夹具</button><output id="sleep-qa-result">等待检查</output>';
    document.body.appendChild(toolbar);
    $('sleep-qa-open').onclick = function() { window.__closeFails = false; window.__cycleEnabled = true; window.__open(); };
    $('sleep-qa-run').onclick = async function() {
        var runner = this, output = $('sleep-qa-result'); runner.disabled = true; output.textContent = '检查中…';
        try {
            await run();
            output.textContent = '通过 ' + report.length + ' 项 · ' + innerWidth + '×' + innerHeight;
            output.dataset.result = JSON.stringify({ok:true, viewport:[innerWidth, innerHeight], checks:report});
        } catch (error) { output.textContent = '失败：' + error.message; output.dataset.result = JSON.stringify({ok:false, error:error.message, checks:report}); }
        finally {
            runner.disabled = false;
            if (params.has('auto')) fetch('/__sleep_qa?result=' + encodeURIComponent(output.dataset.result)).catch(function() {});
        }
    };
    if (params.has('auto')) (async function() {
        var deadline = performance.now() + 10000;
        while (!window.SleepPanel || SleepPanel.debugState().phase === 'closed' || SleepPanel.debugState().phase === 'loading') {
            if (performance.now() > deadline) break;
            await delay(50);
        }
        $('sleep-qa-run').click();
    })();
})();
