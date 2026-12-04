'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const V = require('../launcher/web/modules/bookshelf-viewmodel.js');
const R = require('../launcher/web/modules/bookshelf-runtime.js');
const {books} = require('../data/books/catalog.json');
const {maps} = require('../data/stages/books/cf6-sting.json');

const defaultPrefs = {
    v: 1, tab: 'books', selectedBookId: null, selectedAdventureId: null, selectedSlotId: null,
    archiveSort: 'recent', largeBusts: false, languages: {}
};
const ready = {phase: 'editing', canSwitch: true, unlocked: true, activeSlot: 'origin',
    slots: [{slot: 'origin', name: '阿安'}, {slot: 'survivor', name: '白狼'}]};
const historical = 'remake:cf6-historical';
const type61 = 'remake:cf6-type61';
const campus = 'remake:repair-campus';
const legacy = 'original:cf6';
const cf6Pending = {
    ...ready, pendingBookId: 'cf6-sting', pendingRun: 'bookrun_cf6', pendingRouteId: 'type61',
    checkpoints: ['TUTORIAL', 'A06', 'A17']
};
const model = input => V.buildViewModel({books, snapshot: ready, ...input});
const adventure = input => model(input).adventures.detail;
const leeResult = input => model({leeResult: true, ...input}).leeResult;
const leeTrial = input => model({mode: 'lee-trial', ...input}).leeTrial;

function storageWith(key, value) {
    const data = new Map(key ? [[key, JSON.stringify(value)]] : []);
    return {
        getItem(name) { return data.get(name) ?? null; },
        setItem(name, content) { data.set(name, content); }
    };
}

function freeze(value) {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
    }
    return value;
}

test('CommonJS and browser exports work without a document or ambient storage', () => {
    const sandbox = {window: {BookshelfRuntime: R}};
    for (const property of ['document', 'localStorage']) {
        Object.defineProperty(sandbox.window, property, {get() { throw new Error(property); }});
    }
    vm.runInNewContext(fs.readFileSync(require.resolve('../launcher/web/modules/bookshelf-viewmodel.js'), 'utf8'), sandbox);
    const browser = sandbox.window.BookshelfViewModel;
    assert.deepEqual(Array.from(browser.TABS), V.TABS);
    assert.equal(browser.buildViewModel({books, snapshot: ready, selectedAdventureId: type61}).adventures.detail.actions.primary.target,
        'cf6-sting.type61');
    assert.equal(V.DEFAULT_TAB, 'books');
    assert.deepEqual(V.TABS, ['books', 'adventures', 'archives']);
    assert.equal(V.UI_PREFS_KEY, 'cf7.bookshelf.ui.v1');
    assert.equal(V.READING_KEY, 'cf7.bookshelf.reading.v1');
});

test('CF6 map labels match all 21 shipped titles and preserve unknown IDs', () => {
    assert.deepEqual(V.CF6_MAP_LABELS, Object.fromEntries(maps.map(map => [map.id, map.title])));
    for (const {id, title} of maps) {
        assert.deepEqual(V.formatCheckpointMap(id), {id, name: title, label: (id === 'TUTORIAL' ? '训练房' : id) + ' · ' + title});
    }
    for (const id of ['A21', 'a01', 'constructor', '__proto__', '']) {
        assert.deepEqual(V.formatCheckpointMap(id), {id, name: id, label: id});
    }
});

test('elapsed time truncates to centiseconds and rejects missing or out-of-range values', () => {
    for (const [ms, expected] of [[1, '0:00.00'], [99, '0:00.09'], [62039, '1:02.03'], [86399999, '1439:59.99']]) {
        assert.equal(V.formatRunTime(ms), expected);
    }
    for (const ms of [undefined, null, '1000', NaN, -100, Infinity, 0, 86400000]) assert.equal(V.formatRunTime(ms), '未记录');
});

test('UI preferences round trip known fields and original language choices', () => {
    const storage = storageWith();
    const value = {...defaultPrefs, tab: 'archives', selectedBookId: 'sail-twins', selectedAdventureId: type61,
        selectedSlotId: 'Player_01', archiveSort: 'name', largeBusts: true, languages: {1: 'cn', 6: 'en'}};
    assert.deepEqual(V.saveUiPrefs(storage, {...value, unknown: true}), value);
    assert.deepEqual(JSON.parse(storage.getItem(V.UI_PREFS_KEY)), value);
    assert.deepEqual(V.loadUiPrefs(storage), value);
});

test('UI preferences sanitize malformed fields, versions and unavailable storage', () => {
    assert.deepEqual(V.loadUiPrefs(), defaultPrefs);
    assert.deepEqual(V.loadUiPrefs(storageWith(V.UI_PREFS_KEY, {v: 2, tab: 'archives'})), defaultPrefs);
    assert.deepEqual(V.loadUiPrefs({getItem: () => '{'}), defaultPrefs);
    assert.deepEqual(V.loadUiPrefs({get getItem() { throw new Error('denied'); }}), defaultPrefs);
    const broken = {v: 1, tab: 'other', selectedBookId: '../dust', selectedAdventureId: ' ', selectedSlotId: 15,
        archiveSort: 'up', largeBusts: 'false', languages: {0: 'cn', 1: 'en', 4: 'en', 6: 'jp', bad: 'cn'}};
    const cleaned = {...defaultPrefs, languages: {4: 'en'}};
    assert.deepEqual(V.loadUiPrefs(storageWith(V.UI_PREFS_KEY, broken)), cleaned);
    assert.deepEqual(V.saveUiPrefs({setItem() { throw new Error('quota'); }}, broken), cleaned);
    assert.deepEqual(V.saveUiPrefs(undefined, null), defaultPrefs);
});

test('reading progress decodes existing Reader positions with page and chapter labels', () => {
    const storage = storageWith(V.READING_KEY, {v: 1, positions: {
        dust: {page: 1, scroll: 50}, babylon: {page: 15}, guardian: {page: 1226}, 'sail-twins': {page: 14, paragraph: 6},
        'crazy-flasher': {page: 1}, obsolete: {page: 2}
    }});
    storage.setItem = () => assert.fail('reading progress is read-only');
    const progress = V.loadReadingProgress(storage, books);
    assert.deepEqual(Object.keys(progress), ['dust', 'babylon', 'guardian', 'sail-twins']);
    assert.deepEqual(progress.dust, {started: true, completed: false, page: 1, pages: 15, percent: 7,
        shortLabel: '读至第 1 / 15 页', resumeLabel: '继续阅读 · 第 1 页'});
    assert.deepEqual(progress.babylon, {started: true, completed: true, page: 15, pages: 15, percent: 100,
        shortLabel: '已读完 · 15 页', resumeLabel: '重新翻阅'});
    assert.equal(progress.guardian.completed, false);
    assert.equal(progress.guardian.percent, 99);
    assert.deepEqual(progress['sail-twins'], {started: true, completed: false, page: 14, pages: 28, percent: 50,
        shortLabel: '读至第 14 / 28 章', resumeLabel: '继续阅读 · 第 14 章'});
});

test('invalid reading positions stay unread and older out-of-range positions clamp to the last chapter', () => {
    const unread = {started: false, completed: false, page: 1, pages: 15, percent: 0,
        shortLabel: '未读', resumeLabel: '开始阅读'};
    for (const storage of [storageWith(), storageWith(V.READING_KEY, {v: 2, positions: {dust: {page: 2}}}),
        storageWith(V.READING_KEY, {v: 1, positions: []}), {getItem() { throw new Error('denied'); }}]) {
        assert.deepEqual(V.loadReadingProgress(storage, books).dust, unread);
    }
    for (const page of [-1, 0, '7', 2.5]) {
        const storage = storageWith(V.READING_KEY, {v: 1, positions: {dust: {page}}});
        assert.deepEqual(V.loadReadingProgress(storage, books).dust, unread);
    }
    const storage = storageWith(V.READING_KEY, {v: 1, positions: {'sail-twins': {page: 29}}});
    assert.deepEqual(V.loadReadingProgress(storage, books)['sail-twins'], {started: true, completed: true, page: 28, pages: 28,
        percent: 100, shortLabel: '已读完 · 28 章', resumeLabel: '重新翻阅'});
    assert.deepEqual(V.loadReadingProgress(storage), {});
});

test('the catalog flattens to three fixed remakes and six ordered originals', () => {
    const series = books.find(book => book.id === 'crazy-flasher');
    const {remakes, originals} = V.buildAdventures(books);
    assert.deepEqual(remakes, [
        {id: campus, kind: 'remake', chapter: 1, bookId: 'repair-campus', routeId: null, title: '修理大学',
            subtitle: '七图肉鸽历险 · 1 级 Andy Law', tag: '第 1 章重制', cover: series.chapters[0].cover, available: true},
        {id: historical, kind: 'remake', chapter: 6, bookId: 'cf6-sting', routeId: 'historical', title: '毒刺行动 · 史实路线',
            subtitle: '二十图推进 · 60 级 Andy', tag: '第 6 章重制', cover: series.chapters[5].cover, available: true},
        {id: type61, kind: 'remake', chapter: 6, bookId: 'cf6-sting', routeId: 'type61', title: '毒刺行动 · 61 计划',
            subtitle: '假想重演 · 35 级成长', tag: '第 6 章重制 · 假想线', cover: series.chapters[5].cover, available: true}
    ]);
    assert.deepEqual(originals, series.chapters.map((chapter, i) => ({id: 'original:' + chapter.id, kind: 'original', chapter: i + 1,
        title: i === 0 ? '闪客快打 1 · 修理大学' : '闪客快打 ' + (i + 1),
        subtitle: i === 0 ? '原版怀旧 · 独立游玩' : '正版合集原版 · 中/英双语',
        languages: chapter.original.languages, cover: chapter.cover, hasRemake: chapter.remake.available})));
    assert.notEqual(originals[0].languages, series.chapters[0].original.languages);
});

test('unavailable remakes remain discoverable and a catalog without the series yields no adventures', () => {
    const {remakes, originals} = V.buildAdventures(R.books);
    assert.deepEqual(remakes.map(entry => [entry.id, entry.available]), [[campus, true], [historical, false], [type61, false]]);
    assert.equal(originals.at(-1).hasRemake, false);
    assert.equal(adventure({books: R.books, selectedAdventureId: type61}).actions.primary.label, '尚未制作');
    assert.equal(adventure({books: R.books, selectedAdventureId: type61}).actions.primary.disabled, true);
    assert.deepEqual(V.buildAdventures(books.slice(0, 4)), {remakes: [], originals: []});
});

function hub(adventureId) { return {forced: true, mode: 'hub', tab: 'adventures', adventureId}; }

for (const [name, snapshot, isLeeResult, expected] of [
    ['Lee result has priority even without a snapshot', null, true, {forced: true, mode: 'lee-result'}],
    ['no snapshot', undefined, false, {forced: false}],
    ['explicit Lee entry', {leeEntry: true}, false, {forced: true, mode: 'lee-trial'}],
    ['Lee entry must be boolean true', {leeEntry: 'yes'}, false, {forced: false}],
    ['Lee run', {inRun: true, bookId: 'lee-trial'}, false, {forced: true, mode: 'lee-trial'}],
    ['CF6 historical run', {inRun: true, bookId: 'cf6-sting', routeId: 'historical'}, false, hub(historical)],
    ['CF6 Type61 run wins over pending and Lee entry', {inRun: true, bookId: 'cf6-sting', routeId: 'type61', leeEntry: true, pendingRun: 'old'}, false, hub(type61)],
    ['other in-progress run', {inRun: true, bookId: 'repair-campus'}, false, hub(campus)],
    ['CF6 Type61 checkpoint run', cf6Pending, false, hub(type61)],
    ['CF6 pending route defaults to historical', {...cf6Pending, pendingRouteId: undefined}, false, hub(historical)],
    ['other pending run', {pendingRun: 'old', pendingBookId: 'unknown'}, false, hub(campus)],
    ['pending Lee is not a forced route', {leeEntry: true, pendingRun: 'old', pendingBookId: 'lee-trial'}, false, {forced: false}],
    ['ordinary snapshot', ready, false, {forced: false}]
]) {
    test('initial deep link: ' + name, () => assert.deepEqual(V.resolveDeepLink(snapshot, isLeeResult), expected));
}

test('Escape dismisses overlays, then focus, then the current mode', () => {
    const both = {mode: 'reading', readerSettingsOpen: true, readerFocused: true};
    assert.equal(V.resolveEscapeAction({...both, hasModal: true, readerTocOpen: true}), 'close-modal');
    assert.equal(V.resolveEscapeAction({...both, readerTocOpen: true}), 'close-reader-toc');
    assert.equal(V.resolveEscapeAction(both), 'close-reader-settings');
    assert.equal(V.resolveEscapeAction({mode: 'reading', readerFocused: true}), 'exit-reader-focus');
    assert.equal(V.resolveEscapeAction({mode: 'reading'}), 'exit-reader');
    assert.equal(V.resolveEscapeAction({mode: 'original', readerTocOpen: true, readerSettingsOpen: true, readerFocused: true}), 'exit-original');
    for (const mode of ['hub', 'lee-trial', 'lee-result', undefined]) assert.equal(V.resolveEscapeAction({mode}), 'close-panel');
    assert.equal(V.resolveEscapeAction(), 'close-panel');
});

const profiles = freeze({
    activeSlot: 'active',
    slots: [{slot: 'Slot_B', name: '旧名 B'}, {slot: 'active', name: '铁斧'}, {slot: 'Slot_A', name: '旧名 A'},
        {slot: 'legacy', name: '战士'}, {slot: 'old', name: '毛毛'}, {slot: 'unnamed', name: ''}],
    slotProfiles: {
        Slot_B: {characterName: '白狼', displayName: 'Night Fox', lastPlayed: '2025-01-02T00:00:00Z', lastModified: '2026-01-01T00:00:00Z',
            corrupt: true, gender: '男', appearance: {face: '脸', equipment: {body: '上衣'}}, mainProgress: '任务一', storyProgress: 0, difficulty: '平衡模式'},
        Slot_A: {displayName: '阿蓝', lastModified: '2025-01-02T00:00:00Z'},
        active: {displayName: 'active', characterName: '铁斧', lastPlayed: 'invalid'},
        old: {lastModified: '1968-01-01T00:00:00Z', hasShadow: false}
    }
});

test('archives merge authoritative profiles, keep distinct aliases, and fall back per row', () => {
    const items = V.buildArchiveEntries(profiles);
    const wolf = items.find(entry => entry.slot === 'Slot_B');
    assert.deepEqual(wolf, {...profiles.slotProfiles.Slot_B, name: '旧名 B', slot: 'Slot_B', primaryName: '白狼', alias: 'Night Fox',
        hasRichProfile: true, isActive: false, stamp: '2025-01-02T00:00:00Z'});
    assert.equal(items[0].alias, '', 'the physical filename is not shown as a second name');
    assert.equal(items.find(entry => entry.slot === 'Slot_A').primaryName, '阿蓝');
    assert.equal(items.find(entry => entry.slot === 'unnamed').primaryName, 'unnamed');
    assert.deepEqual(items.find(entry => entry.slot === 'legacy'), {
        slot: 'legacy', name: '战士', primaryName: '战士', alias: '', isActive: false, hasRichProfile: false,
        characterName: '战士', displayName: '战士', corrupt: false, appearance: null, gender: null, mainProgress: null, storyProgress: null,
        difficulty: null, lastPlayed: null, lastModified: null, stamp: null
    });
    assert.equal(items.find(entry => entry.slot === 'old').hasRichProfile, false);
    assert.equal(V.buildArchiveEntries(ready)[0].hasRichProfile, false);
    assert.deepEqual(V.buildArchiveEntries(null), []);
});

test('archive query searches names, aliases and identities case-insensitively', () => {
    for (const query of ['  NIGHT FOX ', 'SLOT_B', '  白狼', '旧名 b  ']) {
        assert.deepEqual(V.buildArchiveEntries(profiles, {query}).map(entry => entry.slot), ['Slot_B']);
    }
    assert.equal(V.buildArchiveEntries(profiles, {query: ' '}).length, profiles.slots.length);
    assert.deepEqual(V.buildArchiveEntries(profiles, {query: '找不到'}), []);
});

test('archives sort by active and date, Chinese names, or physical slot order', () => {
    assert.deepEqual(V.buildArchiveEntries(profiles, {sort: 'recent'}).slice(0, 4).map(entry => entry.slot), ['active', 'Slot_A', 'Slot_B', 'old']);
    assert.deepEqual(V.buildArchiveEntries(profiles, {sort: 'name'}).filter(entry => entry.slot.startsWith('Slot')).map(entry => entry.slot),
        ['Slot_A', 'Slot_B']);
    assert.deepEqual(V.buildArchiveEntries(profiles, {sort: 'slot'}).map(entry => entry.slot), ['Slot_A', 'Slot_B', 'active', 'legacy', 'old', 'unnamed']);
});

test('default hub counts the four readable books, nine adventures, and all archives', () => {
    const view = model();
    assert.equal(view.mode, 'hub');
    assert.equal(view.activeTab, 'books');
    assert.deepEqual(view.tabs.map(({id, count}) => [id, count]), [['books', 4], ['adventures', 9], ['archives', 2]]);
    assert.deepEqual(view.books.items.map(item => item.typeLabel), ['原版复刻', '原版复刻', '长篇漫画', '长篇小说']);
    assert.equal(view.books.selected.id, 'dust');
    assert.equal(view.books.actions.primary.label, '开始阅读');
    assert.equal(view.books.actions.secondary, null);
    assert.equal(view.adventures.selected.id, campus);
    assert.equal(view.leeTrial, null);
    assert.equal(view.leeResult, null);
    assert.equal(view.banner.visible, false);
    assert.equal(V.buildViewModel().adventures.detail, null);
});

test('entry routing overrides saved defaults while explicit display choices stay selectable', () => {
    const prefs = {...defaultPrefs, tab: 'archives', selectedAdventureId: historical, selectedBookId: 'guardian',
        selectedSlotId: 'survivor', largeBusts: true};
    const resting = model({prefs});
    assert.equal(resting.activeTab, 'archives');
    assert.equal(resting.adventures.selected.id, historical);
    assert.equal(resting.archives.selected.slot, 'survivor');
    assert.equal(resting.archives.largeBusts, true);
    const arrival = model({prefs, snapshot: cf6Pending});
    assert.equal(arrival.activeTab, 'adventures');
    assert.equal(arrival.adventures.selected.id, type61);
    const browse = model({prefs, snapshot: cf6Pending, activeTab: 'books', selectedAdventureId: historical});
    assert.equal(browse.activeTab, 'books');
    assert.equal(browse.books.selected.id, 'guardian');
    assert.equal(browse.adventures.selected.id, historical);
    assert.equal(model({mode: 'original'}).escapeAction, 'exit-original');
});

test('book actions carry the resume page and a start-over action only when useful', () => {
    const storage = storageWith(V.READING_KEY, {v: 1, positions: {dust: {page: 8}, 'sail-twins': {page: 28}}});
    const progress = V.loadReadingProgress(storage, books);
    const reading = model({readingProgress: progress, mode: 'reading', readerSettingsOpen: true, readerFocused: true});
    assert.equal(reading.mode, 'reading');
    assert.equal(reading.escapeAction, 'close-reader-settings');
    assert.equal(reading.books.selected.progress, progress.dust);
    assert.deepEqual(reading.books.actions.primary, {visible: true, disabled: false, label: '继续阅读 · 第 8 页',
        cmd: 'read', target: 'dust', tone: 'primary', page: 8, restart: false});
    assert.equal(reading.books.actions.secondary.page, 1);
    assert.equal(reading.books.actions.secondary.restart, true);
    const finished = model({readingProgress: progress, selectedBookId: 'sail-twins'}).books;
    assert.equal(finished.actions.primary.label, '重新翻阅');
    assert.equal(finished.actions.primary.page, 1);
    assert.equal(finished.actions.primary.restart, true);
    assert.equal(finished.actions.secondary, null);
});

test('close respects in-flight work, unknown results and required live exit', () => {
    for (const input of [{busy: true}, {returning: true}, {transition: {phase: 'loading'}},
        {recovery: 'bookshelf.unknown', readFailed: true}, {snapshot: {...ready, phase: 'save_pending'}},
        {snapshot: {...ready, outcomePending: true}},
        {snapshot: {...ready, inRun: true, exitRequired: true}}]) assert.equal(model(input).canClose, false);
    for (const input of [{}, {readFailed: true}, {snapshot: null}, {snapshot: {...ready, exitRequired: true}},
        {snapshot: {...ready, inRun: true}}]) assert.equal(model(input).canClose, true);
});

test('banner is hidden in ordinary states and projects distinct guidance and retry actions', () => {
    for (const input of [{}, {snapshot: null}, {busy: true}, {snapshot: cf6Pending}, {transition: {phase: 'loading'}}]) {
        assert.equal(model(input).banner.visible, false);
    }
    const returning = model({returning: true, readFailed: true}).banner;
    assert.deepEqual([returning.visible, returning.tone, returning.action], [true, 'info', null]);
    for (const transition of [{phase: 'error'}, {phase: 'error', connected: false}, {phase: 'error', actionPending: true}]) {
        const error = model({transition, returning: true}).banner;
        assert.deepEqual([error.visible, error.tone, error.action, error.actionDisabled],
            [true, 'danger', 'transition-retry', transition.connected === false || !!transition.actionPending]);
    }
    const unknown = model({recovery: 'unknown', busy: true, readFailed: true}).banner;
    assert.deepEqual([unknown.visible, unknown.tone, unknown.action, unknown.actionDisabled], [true, 'warning', 'reconcile', true]);
    assert.equal(model({recovery: true, errorMessage: '正在核对上次操作。'}).banner.message, '正在核对上次操作。');
    const read = model({readFailed: true}).banner;
    assert.deepEqual([read.visible, read.tone, read.action, read.actionDisabled], [true, 'danger', 'read', false]);
    assert.equal(model({errorMessage: '未能读取档案。'}).banner.message, '未能读取档案。');
    const save = model({snapshot: {...ready, phase: 'save_pending', canSwitch: false}}).banner;
    assert.deepEqual([save.visible, save.tone, save.action], [true, 'warning', 'read']);
});

test('matching CF6 route makes furthest checkpoint primary and settlement a distinct danger action', () => {
    const view = model({snapshot: cf6Pending});
    const detail = view.adventures.detail;
    assert.equal(view.tabs[1].badge, '可续玩');
    assert.equal(view.adventures.pendingSummary.chapter, 6);
    assert.deepEqual(detail.checkpoints.map(map => map.id), cf6Pending.checkpoints);
    assert.deepEqual(detail.selectedCheckpoint, {id: 'A17', name: '大头机器人与护卫', label: 'A17 · 大头机器人与护卫'});
    assert.equal(detail.checkpointHint, '将从「A17 · 大头机器人与护卫」的入场状态重新开始（各图首次入场存档，重玩该图不会覆盖）。');
    assert.deepEqual(detail.actions.primary, {visible: true, disabled: false, label: '从「大头机器人与护卫」继续',
        cmd: 'checkpoint', target: 'A17', tone: 'primary'});
    assert.deepEqual(detail.actions.danger, {visible: true, disabled: false, label: '结束并结算本局',
        cmd: 'confirm-settle', target: cf6Pending.pendingRun, tone: 'danger'});
    assert.equal(detail.actions.jumpToPending, null);
});

test('a retained checkpoint selection stays selected only while the same run offers it', () => {
    const snapshot = {...cf6Pending, pendingRouteId: 'historical'};
    const tutorial = adventure({snapshot, selectedCheckpointId: 'TUTORIAL'});
    assert.equal(tutorial.entry.id, historical);
    assert.equal(tutorial.actions.primary.label, '从「行动前训练」继续');
    assert.match(tutorial.checkpointHint, /训练房 · 行动前训练/);
    assert.equal(adventure({snapshot, selectedCheckpointId: 'A02'}).selectedCheckpoint.id, 'A17');
    assert.equal(adventure({snapshot: {...snapshot, pendingRouteId: ''}}).actions.primary.cmd, 'checkpoint');
});

test('an ongoing CF6 run blocks the other route and campus while offering a contextual jump', () => {
    for (const selectedAdventureId of [campus, historical]) {
        const detail = adventure({snapshot: cf6Pending, selectedAdventureId});
        assert.equal(detail.actions.primary.disabled, true);
        assert.match(detail.blockReason, /毒刺行动 · 61 计划/);
        assert.equal(detail.actions.jumpToPending.target, type61);
        assert.equal(detail.actions.jumpToPending.disabled, false);
        assert.equal(detail.actions.danger, null);
        assert.deepEqual(detail.checkpoints, []);
    }
});

test('a CF6 run with no checkpoints can still be settled, and both actions honor the lock', () => {
    const view = model({snapshot: {...cf6Pending, checkpoints: undefined}});
    assert.equal(view.tabs[1].badge, '待核对');
    assert.equal(view.adventures.detail.selectedCheckpoint, null);
    assert.equal(view.adventures.detail.actions.primary.disabled, true);
    assert.equal(view.adventures.detail.actions.danger.disabled, false);
    for (const input of [{busy: true}, {recovery: true}, {readFailed: true}, {returning: true}, {transition: {phase: 'cover'}},
        {snapshot: {...cf6Pending, canSwitch: false}}]) {
        const detail = adventure({snapshot: cf6Pending, ...input});
        assert.equal(detail.actions.primary.disabled, true);
        assert.equal(detail.actions.danger.disabled, true);
        assert.ok(detail.blockReason);
    }
});

test('live remakes prioritize return with the correct label and non-CF6 pending runs settle', () => {
    for (const [bookId, label] of [['cf6-sting', '暂离，返回原角色'], ['repair-campus', '结束旅程，返回原角色']]) {
        const view = model({snapshot: {...cf6Pending, inRun: true, bookId, originSlot: 'origin'}});
        assert.equal(view.tabs[1].badge, '进行中');
        assert.deepEqual(view.adventures.detail.actions.primary,
            {visible: true, disabled: false, label, cmd: 'return', target: 'origin', tone: 'primary'});
    }
    const view = model({snapshot: {...ready, pendingBookId: 'repair-campus', pendingRun: 'bookrun_campus'}});
    assert.equal(view.tabs[1].badge, '待核对');
    assert.deepEqual(view.adventures.detail.actions.primary, {visible: true, disabled: false, label: '核对上次旅程',
        cmd: 'settle', target: 'bookrun_campus', tone: 'primary'});
});

test('new runs respect unlock, catalog availability and the injected play target authority', () => {
    for (const [selectedAdventureId, target] of [[campus, 'repair-campus'], [historical, 'cf6-sting'], [type61, 'cf6-sting.type61']]) {
        assert.deepEqual(adventure({selectedAdventureId}).actions.primary,
            {visible: true, disabled: false, label: '进入重制版', cmd: 'play', target, tone: 'primary'});
    }
    const locked = adventure({snapshot: {...ready, unlocked: false}});
    assert.equal(locked.actions.primary.disabled, true);
    assert.equal(locked.actions.primary.label, '完成地铁站主线后开放');
    const calls = [];
    const runtime = {playTarget(...args) { calls.push(args); return null; }};
    const unavailable = V.buildViewModel({books, snapshot: ready, selectedAdventureId: type61}, runtime).adventures.detail;
    assert.deepEqual(calls, [['cf6-sting', 'type61']]);
    assert.equal(unavailable.actions.primary.disabled, true);
    assert.equal(unavailable.actions.primary.target, null);
    assert.equal(model({snapshot: cf6Pending, runtime: {chapterNumberForBook: () => 16}}).adventures.pendingSummary.chapter, 16);
});

test('original edition languages are catalog-bound and every blocked intent explains the reason', () => {
    const detail = adventure({selectedAdventureId: legacy, prefs: {...defaultPrefs, languages: {6: 'en'}}});
    assert.equal(detail.selectedLanguage, 'en');
    assert.deepEqual(detail.languages, [{code: 'cn', label: '中文', selected: false}, {code: 'en', label: 'English', selected: true}]);
    assert.deepEqual(detail.actions.primary, {visible: true, disabled: false, label: '游玩原版', cmd: 'original', target: 6, tone: 'primary'});
    assert.equal(adventure({selectedAdventureId: 'original:cf1', languages: {1: 'en'}}).selectedLanguage, 'cn');
    for (const input of [{snapshot: {...ready, inRun: true}}, {snapshot: cf6Pending}, {recovery: true},
        {readFailed: true}, {snapshot: {...ready, canSwitch: false}}, {snapshot: undefined}]) {
        const blocked = adventure({...input, selectedAdventureId: legacy});
        assert.equal(blocked.actions.primary.disabled, true);
        assert.equal(blocked.actions.primary.label, '游玩原版');
        assert.ok(blocked.blockReason);
    }
});

test('records format campus receipts and keep continuous and reloaded CF6 histories route-local', () => {
    const record = (bookId, runId, elapsedMs, extras) => ({bookId, runId, elapsedMs, outcome: 'victory', reason: 'clear', ...extras});
    const h = record('cf6-sting', 'hist', 5000, {completedAt: Date.UTC(2026, 2, 1, 1, 5)});
    const c = record('repair-campus', 'campus', 7000, {sp: 45, reason: 'first_clear'});
    const snapshot = {...ready, records: {bestMs: 7000, clears: 4, history: [h, c]},
        cf6Records: {history: [h]}, cf6ReloadRecords: {history: [record('cf6-sting', 'histReload', 8000)]},
        cf6Type61Records: {history: [record('cf6-sting', 'type61', 9000, {debug: true, completedAt: 9e15})]},
        cf6Type61ReloadRecords: {history: [record('cf6-sting', 'type61Reload', 12000)]},
        returningResult: record('repair-campus', 'pending', 8000, {reason: 'pending', sp: 5})};
    const [campusItem, hist, planned] = model({snapshot}).adventures.remakes;
    assert.equal(campusItem.records.summary, '个人最佳 0:07.00　·　累计通关 4 次');
    assert.equal(campusItem.records.last.outcomeLabel, '本局 · 通关');
    assert.equal(campusItem.records.last.rewardLabel, '奖励确认中');
    assert.equal(campusItem.records.historyLabel, '最近挑战记录 · 1 局（最多保留 20 局）');
    assert.deepEqual(campusItem.records.history.map(row => [row.runId, row.rewardLabel]), [['campus', '+45 SP']]);
    assert.equal(campusItem.reloadRecords, undefined);
    assert.equal(hist.records.last.reasonLabel, '史实路线通关');
    assert.equal(hist.records.history[0].completedAtLabel, '03/01 09:05');
    assert.equal(hist.reloadRecords.last.runId, 'histReload');
    assert.equal(planned.records.last.reasonLabel, '调试局，不计成绩');
    assert.equal(planned.records.history[0].outcomeLabel, '通关 · 调试');
    assert.equal(planned.records.history[0].completedAtLabel, '未记录');
    assert.equal(planned.reloadRecords.last.reasonLabel, '61计划通关');
    assert.equal(planned.reloadRecords.last.runId, 'type61Reload');
    assert.match(model().adventures.remakes[2].records.emptyLabel, /61计划/);
    assert.match(model().adventures.remakes[1].reloadRecords.emptyLabel, /尚无读档/);
});

test('archive selection, filtering and empty states retain the correct counts', () => {
    const input = {tab: 'archives', snapshot: {...ready, ...profiles}, selectedSlotId: 'active', archiveSort: 'slot', archiveQuery: '白狼'};
    const view = model(input);
    assert.equal(view.activeTab, 'archives');
    assert.equal(view.tabs[2].count, 6);
    assert.deepEqual([view.archives.totalCount, view.archives.filteredCount, view.archives.selected.slot], [6, 1, 'Slot_B']);
    assert.equal(view.archives.detail.entry, view.archives.selected);
    assert.equal(view.archives.emptyState, null);
    assert.match(model({...input, archiveQuery: '找不到'}).archives.emptyState, /搜索条件/);
    assert.match(model({snapshot: {...ready, slots: []}}).archives.emptyState, /暂无/);
    assert.match(model({snapshot: null}).archives.emptyState, /正在读取/);
});

test('archive switch blocks current, corrupt, locked and in-use roles with player-facing explanations', () => {
    const current = model().archives.detail;
    assert.equal(current.actions.primary.label, '当前在场角色');
    assert.equal(current.actions.primary.disabled, true);
    const selectedSlotId = 'survivor';
    const available = model({selectedSlotId}).archives.detail;
    assert.deepEqual(available.actions.primary, {visible: true, disabled: false, label: '切换至此角色',
        cmd: 'switch', target: selectedSlotId, tone: 'primary'});
    for (const input of [{snapshot: {...ready, slotProfiles: {survivor: {corrupt: true}}}}, {snapshot: {...ready, canSwitch: false}},
        {snapshot: cf6Pending}, {snapshot: {...ready, inRun: true}}, {recovery: true}, {readFailed: true}]) {
        const blocked = model({selectedSlotId, ...input}).archives.detail;
        assert.equal(blocked.actions.primary.disabled, true);
        assert.ok(blocked.blockReason);
        assert.doesNotMatch(blocked.blockReason, /slot|token|reconcile|lease/i);
    }
    const blocked = model({selectedSlotId, snapshot: cf6Pending}).archives.detail;
    assert.equal(blocked.actions.jumpToPending.target, type61);
    assert.equal(blocked.actions.jumpToPending.cmd, 'select-adventure');
});

test('Lee result presents saved, live and pending outcomes with the existing player copy', () => {
    const lastTrialRecord = {bookId: 'lee-trial', outcome: 'victory', elapsedMs: 61070};
    const saved = leeResult({snapshot: {...ready, lastTrialRecord}});
    assert.equal(saved.title, 'Lee · 攻入黑龙堂');
    assert.equal(saved.outcomeLabel, '闯堂之战 · 完成');
    assert.equal(saved.description, '黑龙堂的这一夜，已留下你的足迹。');
    assert.equal(saved.timeLabel, '战斗用时　1:01.07');
    assert.equal(saved.saveLabel, '挑战记录与招式配置已保存，已回到原角色。再次挑战可从黑龙令第 5 页进入。');
    assert.deepEqual(saved.actions.primary, {visible: true, disabled: false, label: '返回游戏', cmd: 'close', target: null, tone: 'primary'});
    const live = leeResult({snapshot: {...ready, inRun: true, bookId: 'lee-trial', originSlot: 'origin', runOutcome: 'defeat', lastTrialRecord}});
    assert.equal(live.outcomeLabel, '闯堂之战 · 失利');
    assert.equal(live.description, '此番闯堂止步于此。调整招式，再来一战。');
    assert.equal(live.timeLabel, '');
    assert.equal(live.actions.primary.cmd, 'return');
    assert.equal(live.actions.primary.target, 'origin');
    const snapshot = {...ready, pendingRun: 'bookrun_lee', returningResult: {...lastTrialRecord, outcome: 'retreat'}};
    const pending = leeResult({snapshot});
    assert.equal(pending.outcomeLabel, '闯堂之战 · 撤离');
    assert.equal(pending.actions.primary.label, '核对本局结果');
    assert.equal(pending.actions.primary.cmd, 'settle');
    assert.equal(pending.actions.primary.target, 'bookrun_lee');
    assert.equal(leeResult({snapshot, returning: true}).actions.primary.disabled, true);
    assert.equal(leeResult({snapshot: null}).outcomeLabel, '正在整理本局记录');
    for (const input of [{busy: true}, {returning: true}, {transition: {phase: 'error'}}, {recovery: true}, {readFailed: true},
        {snapshot: {...ready, canSwitch: false}}, {snapshot: null}]) assert.equal(leeResult(input).actions.primary.disabled, true);
    for (const view of [saved, live, pending]) assert.doesNotMatch(JSON.stringify(view), /基地收藏室|觉醒|隐藏结局|SP|调试/);
});

test('Lee trial keeps the entry, return and previous-trial handling from the existing scene', () => {
    const entry = model({snapshot: {...ready, leeEntry: true, lastTrialRecord: {outcome: 'failure'}}});
    assert.equal(entry.mode, 'lee-trial');
    assert.match(entry.leeTrial.description, /上次结果：倒地。$/);
    assert.equal(entry.leeTrial.controls, '沿用当前按键设置，可从装备 → 技能调整招式快捷栏。');
    assert.deepEqual(entry.leeTrial.actions.primary, {visible: true, disabled: false, label: '重走黑龙堂', cmd: 'play', target: 'lee-trial', tone: 'primary'});
    const run = model({snapshot: {...ready, inRun: true, bookId: 'lee-trial', originSlot: 'origin'}}).leeTrial;
    assert.equal(run.actions.primary.label, '结束本篇，返回原角色');
    assert.equal(run.actions.primary.target, 'origin');
    const old = leeTrial({snapshot: {...ready, pendingRun: 'bookrun_lee', pendingBookId: 'lee-trial'}});
    assert.equal(old.actions.primary.cmd, 'settle');
    assert.equal(old.actions.primary.target, 'bookrun_lee');
    assert.equal(leeTrial({snapshot: cf6Pending}).actions.primary.disabled, true);
    assert.equal(leeTrial({snapshot: null}).actions.primary.disabled, true);
});

test('frozen input and repeated calls produce the same snapshot projection', () => {
    const input = freeze({books: structuredClone(books), snapshot: structuredClone(cf6Pending), prefs: {...defaultPrefs},
        archiveQuery: '阿', selectedCheckpointId: 'A06'});
    const before = JSON.stringify(input);
    assert.deepEqual(V.buildViewModel(input), V.buildViewModel(input));
    assert.equal(JSON.stringify(input), before);
});
