'use strict';
const assert = require('assert');
const R = require('../launcher/web/modules/sleep-runtime.js');
const P = require('../launcher/web/modules/panel-runtime.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
let passed = 0;
function check(value, label) { assert(value, label); passed++; }
check(R.format(0) === '00:00' && R.format(1439) === '23:59', 'midnight and end of day');
check(R.wrap(-1) === 1439 && R.wrap(1440) === 0, 'minute adjustments wrap');
// D3/D4：单一 24 小时盘，一圈 = 一天，正午在顶、子夜在底、清晨在左、黄昏在右。
check(R.dialAngle(720) === 0 && R.dialAngle(0) === 180 && R.dialAngle(360) === 270 && R.dialAngle(1080) === 90, '24h dial: noon top, midnight bottom, dawn left, dusk right');
check(R.minutesAtAngle(0) === 720 && R.minutesAtAngle(90) === 1080 && R.minutesAtAngle(180) === 0 && R.minutesAtAngle(270) === 360, 'one full turn is one day');
check(R.minutesAtAngle(R.dialAngle(1397)) === 1410 && R.minutesAtAngle(R.dialAngle(1387)) === 1380 && R.minutesAtAngle(R.dialAngle(1397), 5) === 1395, 'drag snaps to nearest 30 minutes, Shift to 5');
check(R.minutesAtAngle(359.9) === 720 && R.minutesAtAngle(179.9) === 0, 'snapping wraps across noon and midnight');
let fullTurn = true;
for (let m = 0; m < 1440; m += 30) fullTurn = fullTurn && R.minutesAtAngle(R.dialAngle(m)) === m;
check(fullTurn, 'every half-hour round-trips through the dial angle');
check(R.angleDelta(359, 1) === 2 && R.angleDelta(1, 359) === -2, 'continuous angular delta across top');
// D5：按在指针上是抓取（零位移不改值），其他位置是跳转。
check(R.dialPick(1397, R.dialAngle(1397)).grab && R.dialPick(1397, R.dialAngle(1397)).minutes === 1397, 'tapping the hand keeps 23:17');
check(!R.dialPick(1397, R.dialAngle(360)).grab && R.dialPick(1397, R.dialAngle(362)).minutes === 360, 'tapping elsewhere jumps with half-hour snap');
check(R.dialPick(1397, R.dialAngle(372), true).minutes === 370, 'Shift tap snaps to five minutes');
check(R.stepMinutes(1397, 1, 30) === 1410 && R.stepMinutes(1397, -1, 30) === 1380 && R.stepMinutes(1430, 1, 30) === 0, 'nudge steps land on the grid and wrap');
check(R.stepMinutes(390, 1, 5) === 395 && R.stepMinutes(0, -1, 30) === 1410, 'fine nudge and backward wrap');
check(R.visualPhase(0).day === 0 && R.visualPhase(720).day === 1, 'midnight and noon moods');
check(R.visualPhase(300).day < R.visualPhase(330).day && R.visualPhase(1050).day > R.visualPhase(1140).day, 'sunrise and sunset are gradual');
const palette = require('../launcher/web/assets/sleep/palette.js');
const tokens = fs.readFileSync(path.resolve(__dirname, '../launcher/web/css/sleep/tokens.css'), 'utf8');
function token(key) {
    const match = new RegExp('--sleep-' + key + ':#([0-9a-f]{3,6});', 'i').exec(tokens);
    assert(match, 'missing authored palette: ' + key);
    const hex = match[1].length === 3 ? [...match[1]].map(c => c + c).join('') : match[1];
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
}
check(palette.v === 2 && Object.keys(palette.colors).every(key => palette.colors[key].length === 3
    && palette.colors[key].every(value => Number.isFinite(value) && value >= 0 && value <= 255)), 'generated palette contains only finite RGB values');
check(JSON.stringify(palette.colors.bg) === JSON.stringify(token('bg')), 'palette module matches CSS authority');
// 稳定骨架：主要文字与主按钮对比度不随目标时刻变化。
check(R.contrast(token('ink'), token('bg')) >= 7 && R.contrast(token('muted'), token('bg')) >= 4.5 && R.contrast(token('muted'), token('surface')) >= 4.5, 'skeleton text stays readable');
check(R.contrast(token('primary-ink'), token('primary-bg')) >= 4.5, 'primary action label readable');
check(R.contrast(token('card-day-ink'), token('card-day-paper')) >= 4.5 && R.contrast(token('card-night-ink'), token('card-night-paper')) >= 4.5, 'period card labels readable on original card paper');
let smoothSky = true, bodiesExclusive = true, bodiesInRange = true;
for (let m = 0; m < 1440; m++) {
    const a = R.skyAt(m, palette.colors), b = R.skyAt(m + 1, palette.colors);
    smoothSky = smoothSky && a.top.every((v, i) => Math.abs(v - b.top[i]) <= 8) && a.bottom.every((v, i) => Math.abs(v - b.bottom[i]) <= 8);
    bodiesExclusive = bodiesExclusive && !(a.sun.alpha > 0 && a.moon.alpha > 0);
    bodiesInRange = bodiesInRange && [a.sun, a.moon].every(body => body.x >= -1 && body.x <= 1 && body.y >= 0 && body.y <= 1 && body.alpha >= 0 && body.alpha <= 1);
}
check(smoothSky, 'window sky has no hard colour jumps across 1440 minutes');
check(bodiesExclusive, 'sun and moon are never shown together');
check(bodiesInRange, 'sun and moon stay on their own bounded orbit (never cut by a half-disc)');
check(R.skyAt(720, palette.colors).sun.alpha === 1 && R.skyAt(0, palette.colors).moon.alpha === 1, 'noon shows the sun, midnight the moon');
check(R.skyAt(0, palette.colors).lamp > .9 && R.skyAt(720, palette.colors).lamp === 0, 'desk lamp lights at night only');
check(R.followMood(.5, 0, 0, 1800) === .5 && Math.abs(R.followMood(.9, 0, 10000, 1800) - .9) < .056, 'mood follow keeps bounded speed');
// 宽容解析与逐位键入。
check(R.parseTimeText('6', 0) === 360 && R.parseTimeText('18', 0) === 1080, 'bare hour fills oclock');
check(R.parseTimeText('630', 0) === 390 && R.parseTimeText('1830', 0) === 1110, 'compact digits split hour and minute');
check(R.parseTimeText('6:3', 0) === 363 && R.parseTimeText('18：30', 0) === 1110 && R.parseTimeText('6.30', 0) === 390, 'loose separators');
check(R.parseTimeText('25:00', 0) === null && R.parseTimeText('2360', 0) === null && R.parseTimeText('24', 0) === null && R.parseTimeText('abc', 0) === null && R.parseTimeText('', 0) === null, 'invalid text rejected');
check(R.parseTimeText('+8h', 583) === R.wrap(583 + 480) && R.parseTimeText('+8', 583) === 1063, 'relative hours');
check(R.parseTimeText('+90m', 583) === R.wrap(583 + 90) && R.parseTimeText('+1:30', 583) === R.wrap(583 + 90), 'relative minutes and compound');
check(R.parseTimeText('+8h', 1400) === 440 && R.parseTimeText('+12:99', 0) === null, 'relative wraps midnight and rejects minute overflow');
// D10：首位数字立即进入缓冲（界面回显缓冲原文）；满 4 位纯数字可直接落定。
let buffer = R.typeBuffer('', '1');
check(buffer === '1' && !R.bufferComplete(buffer), 'first digit is echoed immediately');
buffer = ['8', '3', '0'].reduce(R.typeBuffer, buffer);
check(buffer === '1830' && R.bufferComplete(buffer), 'four digits complete the entry');
check(R.typeBuffer('18', 'x') === '18' && R.typeBuffer('18', '+') === '18' && R.typeBuffer('', '+') === '+' && R.typeBuffer('183', 'Backspace') === '18', 'buffer filters keys and supports backspace');
check(R.typeBuffer('+8', 'h') === '+8h' && R.typeBuffer('123456', '7') === '123456', 'relative suffix accepted, length bounded');
// D8：默认草稿。
check(R.defaultDraft(583, null) === 1140 && R.defaultDraft(100, null) === 360 && R.defaultDraft(1200, null) === 360, 'default draft picks next dawn or dusk');
check(R.defaultDraft(330, null) === 1140 && R.defaultDraft(1100, null) === 360, 'dawn/dusk less than one hour away is skipped');
check(R.defaultDraft(1436, 1435) === 360, 'D8: last 23:55 reopened at 23:56 does not default to sleeping 23h59m');
check(R.defaultDraft(583, 795) === 795 && R.defaultDraft(583, 600) === 1140 && R.defaultDraft(583, 540) === 1140, 'last only defaults when at least one hour away in either direction');
// D9：时长、次日判断。
check(R.sleepDuration(583, 1140) === 557 && R.sleepDuration(1200, 360) === 600 && R.sleepDuration(583, 583) === 0, 'sleep duration crosses midnight; equal target is zero');
check(R.crossesMidnight(1200, 360) && R.crossesMidnight(1430, 0) && !R.crossesMidnight(583, 1140) && !R.crossesMidnight(583, 583), 'next-day marker only when sleep passes 24:00');
check(R.formatDuration(557) === '9 小时 17 分' && R.formatDuration(480) === '8 小时' && R.formatDuration(45) === '45 分钟', 'duration wording');
// D7：四张时段卡 + 右侧固定第 5 槽位“上次”（无记录时 empty 占位，重复时标 duplicate 供面板避免双亮）。
let cards = R.periodCards(583, null);
check(cards.length === 5 && cards.map(card => card.id).join() === 'dawn,day,dusk,night,last', 'four period cards plus fixed last slot, no +8h');
check(cards.slice(0, 4).map(card => card.time).join() === '06:00,12:00,19:00,21:00', 'period card times unchanged');
check(cards[4].secondary && cards[4].empty && cards[4].minutes === null && cards[4].time === '--:--' && !cards[4].duplicate && !cards[4].isNow, 'last slot is empty placeholder when no history');
check(new Set(cards.slice(0, 4).map(card => card.minutes)).size === 4, 'four period card targets are unique');
const withLast = R.periodCards(583, 795);
check(withLast.length === 5 && withLast[4].id === 'last' && withLast[4].secondary && !withLast[4].empty && withLast[4].minutes === 795 && withLast[4].time === '13:15' && !withLast[4].duplicate && !withLast[4].isNow, 'last appended as secondary with formatted time');
const dupLast = R.periodCards(583, 1140);
check(dupLast.length === 5 && !dupLast[4].empty && dupLast[4].duplicate === true && dupLast[4].minutes === 1140, 'D7: last equal to a period card is flagged duplicate');
const nearLast = R.periodCards(583, 600);
check(nearLast.length === 5 && !nearLast[4].empty && nearLast[4].minutes === 600 && !nearLast[4].isNow, 'last within one hour of now stays visible in fifth slot');
check(R.periodCards(360, null)[0].isNow && !R.periodCards(583, null).some(card => card.isNow), 'card equal to now is flagged');
check(R.periodCards(795, 795)[4].isNow === true, 'last equal to now is flagged isNow');
for (let now = 0; now < 1440; now += 7) {
    const list = R.periodCards(now, (now * 13) % 1440);
    assert(list.length === 5 && new Set(list.slice(0, 4).map(card => card.minutes)).size === 4, 'five cards and unique primary targets at ' + now);
    const matchesPrimary = list.slice(0, 4).some(card => card.minutes === list[4].minutes);
    assert(list[4].duplicate === matchesPrimary, 'duplicate flag matches primary overlap at ' + now);
}
passed++;
// 模式与夜色解读。
const base = {v:1, token:'sleep.test.1', operation:'snapshot', phase:'editing', success:true, changed:false,
    currentMinutes:360, targetMinutes:360, cycleEnabled:true, cyclePaused:false, canSleep:true, reason:''};
check(R.modeOf(base) === 'flowing' && R.modeOf({...base, cyclePaused:true}) === 'frozen' && R.modeOf({...base, cycleEnabled:false}) === 'always_day', 'mode derived from existing settings');
check(R.modeOf({...base, cyclePaused:true, mode:'flowing'}) === 'flowing' && R.modeOf({...base, mode:'frozen'}) === 'frozen' && R.modeOf({...base, mode:'always_day'}) === 'always_day', 'modeOf prefers explicit player preference mode');
check(R.modeOf({...base, cyclePaused:true, mode:'bogus'}) === 'frozen', 'modeOf falls back to flags when explicit mode is invalid');
check(R.coarsePeriod(720) === 'day' && R.coarsePeriod(1140) === 'dusk' && R.coarsePeriod(1200) === 'evening' && R.coarsePeriod(1350) === 'deep' && R.coarsePeriod(90) === 'late' && R.coarsePeriod(360) === 'dawn', 'coarse period table');
const allCopy = [0, 90, 200, 360, 720, 1100, 1200, 1350].map(m => R.nightReading(base, m));
check(allCopy.every(r => r.source === 'table' && r.risk && r.headline && r.wake && r.detail), 'fallback reading without curves');
check(allCopy.every(r => !/更强|变强|更凶/.test(r.risk + r.detail) && r.risk.indexOf('×') < 0), 'copy never claims enemies get stronger; multiplier only in detail');
check(R.nightReading(base, 1350).risk.indexOf('伸手不见五指') === 0 && R.nightReading(base, 720).risk.indexOf('视野开阔') === 0, 'deep night and daytime copy');
const light = [], bonus = [], vision = [];
const keys = [[0, 0], [2, .4], [3, 2.8], [5, 4.5], [7, 7], [17, 7], [19.5, 2.5], [21, 0], [24, 0]];
for (let i = 0; i < 48; i++) {
    const h = i / 2; let k = 0; while (keys[k + 1][0] <= h && k < keys.length - 2) k++;
    const a = keys[k], b = keys[k + 1], l = a[1] + (b[1] - a[1]) * (h - a[0]) / (b[0] - a[0]);
    light.push(l); bonus.push(l <= 2.5 ? 1 + Math.min(1, (2.5 - l) / 2.5) : 1); vision.push(false);
}
const curves = {...base, lightCurve:light, bonusCurve:bonus, nightVisionCurve:vision, bonusThreshold:2.5};
check(R.curveIndex(1259) === 42 && R.curveIndex(1439) === 0 && R.curveIndex(14) === 0 && R.curveIndex(15) === 1, 'target looked up at nearest half-hour');
check(R.nightReading(curves, 1350).period === 'deep' && R.nightReading(curves, 1350).bonus === 2 && R.nightReading(curves, 1350).detail.indexOf('×2') >= 0, 'curves: full bonus reads as deep night with exact multiplier in detail');
check(R.nightReading(curves, 1230).period === 'evening' && R.nightReading(curves, 60).period === 'late', 'curves: rising and falling bonus');
check(R.nightReading(curves, 720).period === 'day' && R.nightReading(curves, 1110).period === 'dusk' && R.nightReading(curves, 1110).bonus === 1, 'curves: daylight and pre-bonus dusk');
check(R.nightReading({...curves, bonusCurve:bonus.map(() => 1), nightVisionCurve:light.map(l => l <= 2.5)}, 1350).risk.indexOf('夜视仪') === 0, 'curves: night vision replaces the opportunity sentence');
check(R.formatMultiplier(1.6) === '×1.6' && R.formatMultiplier(2) === '×2' && R.formatMultiplier(1.25) === '×1.25', 'multiplier formatting');
// 严格状态边界：既有拒绝保持不变；可选扩展字段校验后保留，畸形者剥离。
check(R.normalizeState(base) !== null, 'valid editing');
check(R.normalizeState({...base, cycleEnabled:false, canSleep:false, reason:'cycle_disabled'}) !== null, 'disabled clock snapshot');
check(R.normalizeState({...base, phase:'expired', success:false, canSleep:false, reason:'context_changed'}) !== null, 'expired authority proof');
check(R.normalizeState({...base, operation:'commit', phase:'applied', changed:true, canSleep:false}) !== null, 'complete applied proof');
for (const patch of [{v:2}, {token:'other.1'}, {currentMinutes:1440}, {targetMinutes:'360'}, {changed:true}, {success:'true'},
    {operation:'commit'}, {cycleEnabled:false}, {canSleep:false}, {reason:'wrong'}, {phase:'applied', changed:true, canSleep:false, targetMinutes:361}]) {
    check(R.normalizeState({...base, ...patch}) === null, 'invalid state rejected ' + JSON.stringify(patch));
    check(R.normalizeState({...curves, bed:'deluxe', keepsake:true, ...patch}) === null, 'optional fields do not rescue invalid state ' + JSON.stringify(patch));
}
const extended = R.normalizeState({...curves, bed:'deluxe', keepsake:true, mode:'frozen', modeChanged:true, modeSaved:false, supportsModeSwitch:true});
check(extended.lightCurve.length === 48 && extended.bonusCurve.length === 48 && extended.nightVisionCurve.length === 48
    && extended.bonusThreshold === 2.5 && extended.bed === 'deluxe' && extended.keepsake === true
    && extended.mode === 'frozen' && extended.modeChanged === true && extended.modeSaved === false && extended.supportsModeSwitch === true, 'well-formed optional fields kept');
check(extended.lightCurve !== light, 'normalized state is a defensive copy');
const malformed = R.normalizeState({...base, lightCurve:[1, 2], bonusCurve:light.map(() => 'x'), nightVisionCurve:light.map(() => 1),
    bonusThreshold:'2.5', bed:'palace', keepsake:'yes', mode:'nightmare', modeChanged:1, modeSaved:'true', supportsModeSwitch:'yes'});
check(malformed !== null && ['lightCurve', 'bonusCurve', 'nightVisionCurve', 'bonusThreshold', 'bed', 'keepsake', 'mode', 'modeChanged', 'modeSaved', 'supportsModeSwitch'].every(key => !(key in malformed)), 'malformed optional fields stripped without rejecting state');
check(R.normalizeState({...base, lightCurve:light.map((v, i) => i === 3 ? NaN : v)}).lightCurve === undefined
    && R.normalizeState({...base, bonusCurve:bonus.map((v, i) => i === 3 ? -1 : v)}).bonusCurve === undefined, 'non-finite or negative samples stripped');
check(R.normalizeState({...base, bed:'university'}).bed === 'university' && R.normalizeState({...base, bed:'normal', keepsake:false}).keepsake === false, 'bed sources accepted');
check(R.nightReading(R.normalizeState({...base, lightCurve:light}), 1350).source === 'table', 'partial curves fall back to the coarse table');
const router = new P.PanelResponseRouter();
let sent, replies = 0;
const mux = new R.RequestMux({panelInstanceId:'sleep.panel.1', router, send:message => { sent = message; return true; }});
mux.request('snapshot', {v:1, token:base.token}, () => replies++);
check(JSON.stringify(sent.payload) === JSON.stringify({v:1, token:base.token}) && sent.cmd === 'snapshot' && sent.domain === 'sleep', 'request payload unchanged');
const response = {...base, type:'panel_resp', panel:'sleep', domain:'sleep', cmd:'snapshot', callId:sent.callId, panelInstanceId:'old.panel'};
router.handleResponse(response); check(replies === 0, 'old panel response ignored');
router.handleResponse({...response, panelInstanceId:'sleep.panel.1'}); check(replies === 1, 'exact response accepted');
router.handleResponse({...response, panelInstanceId:'sleep.panel.1'}); check(replies === 1, 'duplicate reply ignored');
let commitReply = null;
mux.request('commit', {v:1, token:base.token, targetMinutes:720, mode:'frozen'}, r => { commitReply = r; });
router.handleResponse({...base, type:'panel_resp', panel:'sleep', domain:'sleep', cmd:'commit', operation:'commit', phase:'applied',
    changed:true, canSleep:false, currentMinutes:720, targetMinutes:720, mode:'flowing', callId:sent.callId, panelInstanceId:'sleep.panel.1'});
check(commitReply && commitReply.error === 'malformed_response' && commitReply.requiresReconcile === true, 'RequestMux rejects applied commit whose mode disagrees with payload');
mux.request('snapshot', {v:1, token:base.token}, () => replies++); const late = sent.callId; mux.destroy();
router.handleResponse({...response, callId:late, panelInstanceId:'sleep.panel.1'}); check(replies === 1, 'destroyed session ignores late response');
// 面板源码回归：删除 12 小时数字/分针、+8 小时、±1h/±5 铜条与独立输入框；回车不提交。
const panelSource = fs.readFileSync(path.resolve(__dirname, '../launcher/web/modules/sleep-panel.js'), 'utf8');
check(!/minute-hand|data-adjust|plus8|\+8 小时|sleep-halfday|<input/.test(panelSource), 'removed duplicate controls and 12h hands');
check(!/keydown[\s\S]{0,200}event\.key === 'Enter'[\s\S]{0,120}submit\(\)/.test(panelSource) && !/\.focus\(\);?\s*}\s*\/\/ *enter/i.test(panelSource), 'Enter never routes to submit');
check(/\(event\.key === 'Enter'\)|key === 'Enter'\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); if \(typing\) applyTyping\(\); return; \}/.test(panelSource), 'Enter in the time control only applies typed time');
const cssSource = fs.readFileSync(path.resolve(__dirname, '../launcher/web/css/sleep-panel.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
check(!/border-image/.test(cssSource) && /aspect-ratio:1056 \/ 1509/.test(cssSource), 'original cards keep native aspect, no border-image stretching');
console.log('Sleep runtime: ' + passed + ' passed');
const root = path.resolve(__dirname, '..'), art = path.join(root, 'launcher/web/assets/sleep');
const manifest = JSON.parse(fs.readFileSync(path.join(art, 'manifest.json'), 'utf8'));
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
assert.deepStrictEqual(fs.readdirSync(art).sort(), ['manifest.json', ...Object.keys(manifest.files)].sort(), 'exact sleep art closure');
assert.strictEqual(manifest.sourceHashEncoding, 'utf8-lf', 'explicit canonical text source hashing');
for (const [file, hash] of Object.entries(manifest.sources)) {
    const canonical = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
    assert.strictEqual(crypto.createHash('sha256').update(canonical, 'utf8').digest('hex'), hash, 'source changed: ' + file);
}
for (const [file, info] of Object.entries(manifest.files)) { assert.strictEqual(sha(path.join(art, file)), info.sha256, 'art changed: ' + file); assert.strictEqual(fs.statSync(path.join(art, file)).size, info.bytes); }
const moon = fs.readFileSync(path.join(art, 'moon.svg'), 'utf8');
assert(manifest.recipes['moon.svg'].filter.include.length === 5 && !/#111111"[^>]*\/>\s*<\/g>\s*<\/svg>/.test(moon), 'moon recipe excludes card background');
assert(!/rect[^>]*width="1056/.test(moon) && !/沙漏/.test(moon), 'moon carries no card background or hourglass');
console.log('Sleep original-art closure: ' + Object.keys(manifest.files).filter(name => name.endsWith('.svg')).length + ' SVG assets and generated palette verified');
