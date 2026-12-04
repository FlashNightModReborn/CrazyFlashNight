(function(root, factory) {
    'use strict';
    if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./bookshelf-runtime.js'));
    else root.BookshelfViewModel = factory(root.BookshelfRuntime);
})(typeof window !== 'undefined' ? window : globalThis, function(BookshelfRuntime) {
    'use strict';

    const TABS = Object.freeze(['books', 'adventures', 'archives']);
    const DEFAULT_TAB = TABS[0];
    const UI_PREFS_KEY = 'cf7.bookshelf.ui.v1';
    const READING_KEY = 'cf7.bookshelf.reading.v1';
    const CF6_MAP_LABELS = Object.freeze({
        TUTORIAL: '行动前训练', A01: '外围入口', A02: '废车场', A03: '室内第一段', A04: '室内第二段',
        A05: '室内深处', A06: '蛮斧刽子手', A07: '公路突围', A08: '抵达设施', A09: '设施外围',
        A10: '第一段升降战', A11: '实验区入口', A12: '实验区推进', A13: '第二段升降与盾兵战',
        A14: '实验设施深部', A15: '深部推进', A16: '大头战前整备', A17: '大头机器人与护卫',
        A18: 'Wings混合遭遇', A19: '终战前混合精英', A20: '元老终战 · 人形与机器人'
    });
    const ARCHIVE_SORTS = ['recent', 'name', 'slot'];
    const TYPE_LABELS = {facsimile: '原版复刻', comic: '长篇漫画', novel: '长篇小说'};
    const REMAKES = [
        {id: 'remake:repair-campus', kind: 'remake', chapter: 1, bookId: 'repair-campus', routeId: null,
            title: '修理大学', subtitle: '七图肉鸽历险 · 1 级 Andy Law', tag: '第 1 章重制'},
        {id: 'remake:cf6-historical', kind: 'remake', chapter: 6, bookId: 'cf6-sting', routeId: 'historical',
            title: '毒刺行动 · 史实路线', subtitle: '二十图推进 · 60 级 Andy', tag: '第 6 章重制'},
        {id: 'remake:cf6-type61', kind: 'remake', chapter: 6, bookId: 'cf6-sting', routeId: 'type61',
            title: '毒刺行动 · 61 计划', subtitle: '假想重演 · 35 级成长', tag: '第 6 章重制 · 假想线'}
    ];
    const REMAKE_COPY = {
        'remake:repair-campus': {
            description: '从 1 级 Andy Law 开始，挑选配给，学习技能，挑战修理大学。本次旅程不支持中途续玩。',
            note: '首次通关或刷新个人纪录：45 SP；其他通关：5 SP。未通关或中途离开不发奖励。按未暂停的游戏时间计时；剧情、商店和暂停不计入成绩。'
        },
        'remake:cf6-historical': {
            description: '操作 60 级 Andy，沿二十张地图推进，选择枪械、技能与补给，完成毒刺行动。每次进入新地图都会保存，战败后可在原角色书架选图重试。',
            note: '装备、金币、K 点和技能成长只用于本次旅程；本路线不提供 SP 奖励。战斗结束后恢复原角色。'
        },
        'remake:cf6-type61': {
            description: '从35级普通61装甲起步，在假想重演中修复统合装甲，搭配枪械、插件和技能。Boss 与电梯为地狱强度。每次进入新地图都会保存，战败后可在原角色书架选图重试。',
            note: '装备、金币、K 点和技能成长只用于本次旅程。结束后恢复原角色，通关不向原角色发放额外 SP。'
        }
    };
    const LEE_TITLE = 'Lee · 攻入黑龙堂';
    const LEE_RESULT_LABELS = {victory: '闯堂之战 · 完成', failure: '闯堂之战 · 失利', defeat: '闯堂之战 · 失利',
        retreat: '闯堂之战 · 撤离', abandoned: '闯堂之战 · 中止'};
    const TRIAL_OUTCOMES = {victory: '胜利', failure: '倒地', defeat: '倒地', retreat: '撤退', abandoned: '放弃'};
    const RUN_OUTCOMES = {victory: '通关', failure: '挑战失败', defeat: '挑战失败', retreat: '主动撤退', abandoned: '中途结束'};
    const RECORD_DATE = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
    });
    const compareNames = new Intl.Collator('zh-CN').compare;

    function list(value) { return Array.isArray(value) ? value : []; }
    function isDictionary(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
    function own(value, key) { return value && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined; }

    function formatCheckpointMap(mapId) {
        const name = own(CF6_MAP_LABELS, mapId);
        return name ? {id: mapId, name, label: (mapId === 'TUTORIAL' ? '训练房 · ' : mapId + ' · ') + name}
            : {id: mapId, name: mapId, label: mapId};
    }

    function formatRunTime(ms) {
        if (typeof ms !== 'number' || !(ms > 0 && ms < 86400000)) return '未记录';
        return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
            + '.' + String(Math.floor(ms / 10) % 100).padStart(2, '0');
    }

    function readVersioned(storage, key) {
        try {
            const value = JSON.parse(storage.getItem(key));
            return isDictionary(value) && value.v === 1 ? value : null;
        } catch (error) {
            return null;
        }
    }

    function selectedId(value, pattern) {
        return typeof value === 'string' && value === value.trim() && pattern.test(value) ? value : null;
    }

    function normalizeUiPrefs(prefs = {}) {
        const languages = Object.fromEntries(Object.entries(isDictionary(prefs.languages) ? prefs.languages : {})
            .filter(([chapter, code]) => /^[1-6]$/.test(chapter) && (code === 'cn' || (chapter !== '1' && code === 'en'))));
        return {
            v: 1,
            tab: TABS.includes(prefs.tab) ? prefs.tab : DEFAULT_TAB,
            selectedBookId: selectedId(prefs.selectedBookId, /^[a-z0-9-]+$/),
            selectedAdventureId: selectedId(prefs.selectedAdventureId, /^(remake|original):[a-z0-9-]+$/),
            selectedSlotId: selectedId(prefs.selectedSlotId, /^[A-Za-z0-9_-]{1,128}$/),
            archiveSort: ARCHIVE_SORTS.includes(prefs.archiveSort) ? prefs.archiveSort : 'recent',
            largeBusts: prefs.largeBusts === true,
            languages
        };
    }

    function loadUiPrefs(storage) {
        return normalizeUiPrefs(readVersioned(storage, UI_PREFS_KEY) || {});
    }

    function saveUiPrefs(storage, prefs) {
        const value = normalizeUiPrefs(prefs || {});
        try {
            storage.setItem(UI_PREFS_KEY, JSON.stringify(value));
        } catch (error) { /* Preferences are best effort. */ }
        return value;
    }

    function readingProgressFor(book, position) {
        const pages = book.pages;
        if (!Number.isInteger(position?.page) || position.page < 1) {
            return {started: false, completed: false, page: 1, pages, percent: 0,
                shortLabel: '未读', resumeLabel: '开始阅读'};
        }
        const page = Math.min(position.page, pages);
        const completed = page === pages;
        const unit = book.format === 'novel' ? '章' : '页';
        return {
            started: true, completed, page, pages,
            percent: completed ? 100 : Math.min(99, Math.round(page * 100 / pages)),
            shortLabel: completed ? `已读完 · ${pages} ${unit}` : `读至第 ${page} / ${pages} ${unit}`,
            resumeLabel: completed ? '重新翻阅' : `继续阅读 · 第 ${page} ${unit}`
        };
    }

    function loadReadingProgress(storage, books) {
        const positions = readVersioned(storage, READING_KEY)?.positions;
        return Object.fromEntries(list(books).filter(book => book.pages > 0).map(book => [book.id,
            readingProgressFor(book, isDictionary(positions) ? own(positions, book.id) : null)]));
    }

    function buildAdventures(books) {
        const series = list(books).find(book => book.id === 'crazy-flasher');
        const chapters = [1, 2, 3, 4, 5, 6].map(n => list(series?.chapters).find(ch => ch.id === 'cf' + n));
        const remakes = REMAKES.filter(item => chapters[item.chapter - 1]).map(item => {
            const ch = chapters[item.chapter - 1];
            return {...item, cover: ch.cover, available: ch.remake?.available === true};
        });
        const originals = [];
        chapters.forEach((ch, index) => {
            if (!ch?.original) return;
            const n = index + 1;
            originals.push({
                id: 'original:cf' + n, kind: 'original', chapter: n,
                title: n === 1 ? '闪客快打 1 · 修理大学' : '闪客快打 ' + n,
                subtitle: n === 1 ? '原版怀旧 · 独立游玩' : '正版合集原版 · 中/英双语',
                languages: list(ch.original.languages).slice(), cover: ch.cover, hasRemake: ch.remake?.available === true
            });
        });
        return {remakes, originals};
    }

    function remakeId(bookId, routeId) {
        return bookId === 'cf6-sting' ? (routeId === 'type61' ? 'remake:cf6-type61' : 'remake:cf6-historical')
            : 'remake:repair-campus';
    }

    function resolveDeepLink(snapshot, leeResult) {
        if (leeResult) return {forced: true, mode: 'lee-result'};
        if (!snapshot) return {forced: false};
        if (snapshot.leeEntry === true && !snapshot.inRun && !snapshot.pendingRun) return {forced: true, mode: 'lee-trial'};
        if (snapshot.inRun && snapshot.bookId === 'lee-trial') return {forced: true, mode: 'lee-trial'};
        if (snapshot.inRun) return {forced: true, mode: 'hub', tab: 'adventures', adventureId: remakeId(snapshot.bookId, snapshot.routeId)};
        if (snapshot.pendingRun && snapshot.pendingBookId !== 'lee-trial') {
            return {forced: true, mode: 'hub', tab: 'adventures', adventureId: remakeId(snapshot.pendingBookId, snapshot.pendingRouteId)};
        }
        return {forced: false};
    }

    function resolveEscapeAction({hasModal, readerTocOpen, readerSettingsOpen, readerFocused, mode} = {}) {
        if (hasModal) return 'close-modal';
        if (mode === 'reading' && readerTocOpen) return 'close-reader-toc';
        if (mode === 'reading' && readerSettingsOpen) return 'close-reader-settings';
        if (mode === 'reading' && readerFocused) return 'exit-reader-focus';
        if (mode === 'reading') return 'exit-reader';
        if (mode === 'original') return 'exit-original';
        return 'close-panel';
    }

    function archiveDate(entry) {
        const stamp = Date.parse(entry.stamp);
        return Number.isNaN(stamp) ? -Infinity : stamp;
    }

    function buildArchiveEntries(snapshot, {query, sort = 'recent'} = {}) {
        const filter = typeof query === 'string' ? query.trim().toLowerCase() : '';
        const entries = list(snapshot?.slots).map(s => {
            const candidate = own(snapshot.slotProfiles, s.slot);
            const profile = isDictionary(candidate) ? candidate : null;
            const primaryName = profile?.characterName || profile?.displayName || s.name || s.slot;
            const alias = profile?.displayName && profile.displayName !== primaryName && profile.displayName !== s.slot
                ? profile.displayName : '';
            const lastPlayed = profile?.lastPlayed ?? null;
            const lastModified = profile?.lastModified ?? null;
            return {
                slot: s.slot, name: s.name, primaryName, alias, isActive: snapshot.activeSlot === s.slot,
                hasRichProfile: !!profile && profile.hasShadow !== false, characterName: profile ? profile.characterName ?? null : s.name,
                displayName: profile ? profile.displayName ?? null : s.name, corrupt: profile?.corrupt === true,
                appearance: profile?.appearance ?? null, gender: profile?.gender ?? null, mainProgress: profile?.mainProgress ?? null,
                storyProgress: profile?.storyProgress ?? null, difficulty: profile?.difficulty ?? null,
                lastPlayed, lastModified, stamp: lastPlayed || lastModified || null
            };
        }).filter(entry => !filter || [entry.primaryName, entry.alias, entry.name, entry.slot]
            .some(value => typeof value === 'string' && value.toLowerCase().includes(filter)));
        return entries.sort((a, b) => {
            if (sort === 'slot') return a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0;
            if (sort === 'recent') {
                const order = Number(b.isActive) - Number(a.isActive) || archiveDate(b) - archiveDate(a);
                if (order) return order;
            }
            return compareNames(a.primaryName, b.primaryName);
        });
    }

    function action(label, cmd, target, disabled = false, tone = 'primary') {
        return {visible: true, disabled, label, cmd, target, tone};
    }

    function interactionLock({snapshot, busy, returning, transition, recovery, readFailed}) {
        if (returning || transition) return '正在恢复原角色，请稍候。';
        if (busy) return '仍有操作尚未完成，请稍候。';
        if (recovery || snapshot?.phase === 'save_pending' || snapshot?.outcomePending) return '正在确认保存结果，请先核对上次操作。';
        if (readFailed) return '角色状态读取失败，请重新读取。';
        if (!snapshot) return '正在读取角色状态，请稍候。';
        if (!snapshot.canSwitch) return '当前无法切换角色或开始历险。';
        return '';
    }

    function buildBanner({snapshot, transition, returning, recovery, readFailed, errorMessage, busy}) {
        if (transition?.phase === 'error') {
            return {visible: true, tone: 'danger', message: '返回场景暂时未能载入。可重试返回，奖励不会重复领取。',
                action: 'transition-retry', actionLabel: '重试返回', actionDisabled: !!transition.actionPending || transition.connected === false};
        }
        if (returning) return {visible: true, tone: 'info', message: '正在恢复原角色。可以查看本局结果，请稍候…', action: null};
        if (recovery) return {visible: true, tone: 'warning', message: errorMessage || '暂未确认操作结果，请先核对结果。',
            action: 'reconcile', actionLabel: '核对结果', actionDisabled: !!busy};
        if (readFailed || errorMessage) return {visible: true, tone: 'danger', message: errorMessage || '角色状态读取失败，请重新读取。',
            action: 'read', actionLabel: '重新读取', actionDisabled: !!busy};
        if (snapshot?.phase === 'save_pending' || snapshot?.outcomePending) {
            return {visible: true, tone: 'warning', message: '正在确认保存结果。核对完成前，请保留当前角色。',
                action: 'read', actionLabel: '重新读取', actionDisabled: !!busy};
        }
        return {visible: false, tone: 'info', message: '', action: null};
    }

    function select(items, key, value) { return items.find(item => item[key] === value) || items[0] || null; }

    function buildBooks(books, readingProgress, selectedBookId) {
        const items = books.filter(book => book.pages > 0).map(book => ({...book, typeLabel: own(TYPE_LABELS, book.format) || '',
            progress: own(readingProgress, book.id) || readingProgressFor(book)}));
        const selected = select(items, 'id', selectedBookId);
        const progress = selected?.progress;
        const primary = selected ? {...action(progress.resumeLabel, 'read', selected.id),
            page: progress.completed ? 1 : progress.page, restart: progress.completed} : null;
        const secondary = progress?.started && !progress.completed && progress.page > 1
            ? {...action('从头阅读', 'read', selected.id, false, 'secondary'), page: 1, restart: true} : null;
        return {items, selected, actions: {primary, secondary}};
    }

    function buildRecords(snapshot, entry, reloaded = false) {
        const cf6 = entry.bookId === 'cf6-sting';
        const type61 = entry.routeId === 'type61';
        const records = cf6 ? (type61 ? (reloaded ? snapshot?.cf6Type61ReloadRecords : snapshot?.cf6Type61Records)
            : (reloaded ? snapshot?.cf6ReloadRecords : snapshot?.cf6Records)) : snapshot?.records;
        const history = list(records?.history).filter(record => record.bookId === entry.bookId);
        const pending = snapshot?.returningResult;
        const lastRecorded = history[0];
        const recent = !cf6 && pending?.bookId === entry.bookId && (!lastRecorded || pending.runId !== lastRecorded.runId)
            ? pending : lastRecorded;
        const reasons = {first_clear: '首次通关', personal_best: '刷新个人纪录', clear: cf6 ? (type61 ? '61计划通关' : '史实路线通关') : '通关奖励',
            debug: '调试局，不计成绩', incomplete: '未通关，无奖励', pending: '奖励确认中'};
        const last = recent ? {
            runId: recent.runId,
            outcomeLabel: (recent.reason === 'pending' ? '本局' : '上一局') + ' · ' + (own(RUN_OUTCOMES, recent.outcome) || '中途结束'),
            timeLabel: '有效用时 ' + formatRunTime(recent.elapsedMs),
            rewardLabel: recent.reason === 'pending' ? reasons.pending : recent.sp > 0 ? '+' + recent.sp + ' SP · 已入账' : '本局无 SP 奖励',
            reasonLabel: recent.debug ? reasons.debug : own(reasons, recent.reason) || ''
        } : null;
        return {
            title: cf6 ? (reloaded ? '读档局战绩' : '连续游玩战绩') : '修理大学挑战记录',
            summary: records ? '个人最佳 ' + formatRunTime(records.bestMs) + '　·　累计通关 ' + (records.clears || 0) + ' 次' : '',
            last,
            emptyLabel: last ? '' : reloaded ? '尚无读档局战绩。' : cf6
                ? '当前没有可显示的' + (type61 ? '61计划' : '史实路线') + '战绩。'
                : '尚无详细战绩。旧档最佳用时继续保留，新挑战将在这里记录。',
            historyLabel: history.length ? `最近挑战记录 · ${history.length} 局（最多保留 20 局）` : '',
            history: history.map(record => {
                const completed = new Date(record.completedAt);
                return {runId: record.runId,
                    outcomeLabel: (own(RUN_OUTCOMES, record.outcome) || '中途结束') + (record.debug ? ' · 调试' : ''),
                    timeLabel: formatRunTime(record.elapsedMs), rewardLabel: record.sp > 0 ? '+' + record.sp + ' SP' : '—',
                    completedAtLabel: record.completedAt > 0 && Number.isFinite(completed.getTime()) ? RECORD_DATE.format(completed) : '未记录'};
            })
        };
    }

    function pendingAdventure(snapshot, runtime) {
        if (snapshot?.inRun || !snapshot?.pendingRun || snapshot.pendingBookId === 'lee-trial') return null;
        const entry = REMAKES.find(item => item.id === remakeId(snapshot.pendingBookId, snapshot.pendingRouteId));
        const bookId = snapshot.pendingBookId || entry.bookId;
        const checkpoints = bookId === 'cf6-sting' ? list(snapshot.checkpoints).map(formatCheckpointMap) : [];
        return {
            runId: snapshot.pendingRun, bookId, routeId: entry.routeId, adventureId: entry.id,
            title: bookId === entry.bookId ? entry.title : '上次旅程',
            chapter: runtime?.chapterNumberForBook?.(bookId) || (bookId === entry.bookId ? entry.chapter : null),
            checkpoints, canResume: checkpoints.length > 0
        };
    }

    function jumpToPending(pending) {
        return pending ? action('前往' + pending.title, 'select-adventure', pending.adventureId, false, 'secondary') : null;
    }

    function buildOriginalDetail(entry, snapshot, lock, languages) {
        const selectedLanguage = entry.languages.includes(languages[entry.chapter]) ? languages[entry.chapter] : entry.languages[0] || null;
        const blockReason = lock || (snapshot?.inRun ? '请先返回原角色，再游玩原版。'
            : snapshot?.pendingRun ? '请先处理上次旅程，再游玩原版。' : '');
        return {
            entry, blockReason, selectedLanguage,
            languages: entry.languages.map(code => ({code, label: code === 'cn' ? '中文' : 'English', selected: code === selectedLanguage})),
            description: entry.chapter === 1 ? '重温 Andy 的校园往事。随时返回章节，重新载入会从头开始。'
                : '读取本机正版合集中的游戏，体验原有剧情与战斗。' + (entry.chapter >= 3 ? '存档与当前角色独立。' : ''),
            note: '独立游玩 · 不提供配给与 SP 奖励',
            actions: {primary: action('游玩原版', 'original', entry.chapter, !!blockReason), danger: null, jumpToPending: null}
        };
    }

    function buildRemakeDetail(entry, snapshot, lock, pending, checkpointId, runtime) {
        const detail = {entry, ...REMAKE_COPY[entry.id], blockReason: lock, checkpoints: [], selectedCheckpoint: null, checkpointHint: '',
            actions: {primary: null, danger: null, jumpToPending: null}};
        const buttons = detail.actions;
        if (snapshot?.inRun) {
            buttons.primary = action(snapshot.bookId === 'cf6-sting' ? '暂离，返回原角色' : '结束旅程，返回原角色',
                'return', snapshot.originSlot, !!lock);
        } else if (pending?.bookId === 'cf6-sting') {
            if (entry.id !== pending.adventureId) {
                detail.blockReason = '请前往「' + pending.title + '」继续或结算本局。';
                buttons.primary = action('进入重制版', 'play', null, true);
                buttons.jumpToPending = jumpToPending(pending);
            } else {
                detail.checkpoints = pending.checkpoints;
                const selected = pending.checkpoints.find(map => map.id === checkpointId) || pending.checkpoints.at(-1);
                detail.selectedCheckpoint = selected || null;
                buttons.danger = action('结束并结算本局', 'confirm-settle', snapshot.pendingRun, !!lock, 'danger');
                if (selected) {
                    detail.checkpointHint = '将从「' + selected.label + '」的入场状态重新开始（各图首次入场存档，重玩该图不会覆盖）。';
                    buttons.primary = action('从「' + selected.name + '」继续', 'checkpoint', selected.id, !!lock);
                } else {
                    detail.blockReason = lock || '本局暂无可用的入场存档。';
                    buttons.primary = action('暂无可用的入场存档', 'checkpoint', null, true);
                }
            }
        } else if (snapshot?.pendingRun) {
            buttons.primary = action('核对上次旅程', 'settle', snapshot.pendingRun, !!lock);
        } else {
            const target = runtime?.playTarget?.(entry.bookId, entry.routeId) || null;
            const unavailable = !entry.available ? '尚未制作' : snapshot && !snapshot.unlocked ? '完成地铁站主线后开放' : '';
            detail.blockReason = lock || unavailable || (target ? '' : '这段历险暂时无法开始。');
            buttons.primary = action(unavailable || '进入重制版', 'play', target, !!detail.blockReason);
        }
        return detail;
    }

    function buildArchives(snapshot, {query, sort, largeBusts}, selectedSlotId, lock, pending) {
        const totalCount = list(snapshot?.slots).length;
        const items = buildArchiveEntries(snapshot, {query, sort});
        const selected = select(items, 'slot', selectedSlotId);
        let blockReason = lock;
        if (selected?.isActive) blockReason = '当前正在使用这个角色。';
        else if (selected?.corrupt) blockReason = '请先从启动入口修复这个角色档案。';
        else if (!blockReason && snapshot?.inRun) blockReason = '请先返回原角色，再切换角色。';
        else if (!blockReason && snapshot?.pendingRun) blockReason = '请先处理上次旅程，再切换角色。';
        return {
            totalCount, filteredCount: items.length, items, selected, largeBusts,
            emptyState: items.length ? null : totalCount ? '没有符合搜索条件的角色档案。' : lock || '暂无角色档案。',
            detail: {entry: selected, blockReason, actions: {
                primary: selected ? action(selected.isActive ? '当前在场角色' : '切换至此角色', 'switch', selected.slot, !!blockReason) : null,
                jumpToPending: jumpToPending(pending)
            }}
        };
    }

    function leeRecord(snapshot) {
        return snapshot?.returningResult?.bookId === 'lee-trial' ? snapshot.returningResult : null;
    }

    function buildLeeResult(snapshot, input, lock) {
        const record = leeRecord(snapshot) || (!snapshot?.inRun && !snapshot?.pendingRun ? snapshot?.lastTrialRecord : null);
        const outcome = record ? record.outcome : snapshot?.runOutcome;
        const settled = !!snapshot && !snapshot.inRun && !snapshot.pendingRun && !input.recovery && !input.returning && !input.transition;
        const label = settled ? '返回游戏' : snapshot?.pendingRun && !snapshot.inRun ? '核对本局结果' : '返回原角色';
        return {
            title: LEE_TITLE, eyebrow: '黑龙令 · 尘封往事', closeLabel: '关闭挑战结果', seal: '闯堂', kicker: '本次挑战', settled,
            outcomeLabel: own(LEE_RESULT_LABELS, outcome) || '正在整理本局记录',
            description: outcome === 'victory' ? '黑龙堂的这一夜，已留下你的足迹。' : outcome === 'failure' || outcome === 'defeat'
                ? '此番闯堂止步于此。调整招式，再来一战。' : '这一段往事暂且合上。',
            timeLabel: record ? '战斗用时　' + formatRunTime(record.elapsedMs) : '',
            saveLabel: settled ? '挑战记录与招式配置已保存，已回到原角色。再次挑战可从黑龙令第 5 页进入。'
                : '正在保存本局记录与招式配置，恢复原角色。',
            actions: {primary: settled ? action(label, 'close', null, !!lock)
                : snapshot?.inRun ? action(label, 'return', snapshot.originSlot, !!lock)
                : action(label, 'settle', snapshot?.pendingRun || null, !!lock)}
        };
    }

    function buildLeeTrial(snapshot, lock) {
        const record = leeRecord(snapshot) || snapshot?.lastTrialRecord;
        const description = '扮演35级的 Lee，重走孤身攻入黑龙堂的一夜。突破守卫与机关，走到黑龙堂主面前。本篇与原角色的物资、成长独立，结束后返回原角色。';
        const blocked = !!lock || snapshot?.pendingBookId === 'cf6-sting';
        return {
            title: LEE_TITLE,
            description: description + (record ? ' 上次结果：' + (own(TRIAL_OUTCOMES, record.outcome) || '未完成') + '。' : ''),
            controls: '沿用当前按键设置，可从装备 → 技能调整招式快捷栏。',
            actions: {primary: snapshot?.inRun ? action('结束本篇，返回原角色', 'return', snapshot.originSlot, blocked)
                : snapshot?.pendingRun ? action('核对上次旅程', 'settle', snapshot.pendingRun, blocked)
                : action('重走黑龙堂', 'play', 'lee-trial', blocked || !snapshot?.leeEntry)}
        };
    }

    // Supply the catalog, snapshot and saved reading progress as data. Live tab and selection
    // inputs override the entry link, which in turn takes priority over persisted preferences.
    function buildViewModel(input = {}, runtime = input.runtime || BookshelfRuntime) {
        const {snapshot, busy, returning, transition, readingProgress} = input;
        const prefs = normalizeUiPrefs(input.prefs || {});
        const deepLink = resolveDeepLink(snapshot, input.leeResult || input.mode === 'lee-result');
        const requestedMode = ['lee-trial', 'reading', 'original'].includes(input.mode) ? input.mode : 'hub';
        const mode = deepLink.mode && deepLink.mode !== 'hub' ? deepLink.mode : requestedMode;
        const tab = input.activeTab ?? input.tab;
        const activeTab = TABS.includes(tab) ? tab : deepLink.tab || prefs.tab;
        const lock = interactionLock(input);
        const catalog = list(input.books);
        const books = buildBooks(catalog, readingProgress, input.selectedBookId ?? prefs.selectedBookId);
        const pendingSummary = pendingAdventure(snapshot, runtime);
        const {remakes, originals} = buildAdventures(catalog);
        const remakeItems = remakes.map(entry => ({...entry, records: buildRecords(snapshot, entry),
            ...(entry.bookId === 'cf6-sting' ? {reloadRecords: buildRecords(snapshot, entry, true)} : {})}));
        const selected = select(remakeItems.concat(originals), 'id', input.selectedAdventureId ?? deepLink.adventureId ?? prefs.selectedAdventureId);
        const detail = !selected ? null : selected.kind === 'original'
            ? buildOriginalDetail(selected, snapshot, lock, input.languages || prefs.languages)
            : buildRemakeDetail(selected, snapshot, lock, pendingSummary, input.selectedCheckpointId, runtime);
        const adventures = {remakes: remakeItems, originals, selected, pendingSummary, detail};
        const archives = buildArchives(snapshot, {query: input.archiveQuery, sort: input.archiveSort ?? prefs.archiveSort,
            largeBusts: input.largeBusts ?? prefs.largeBusts}, input.selectedSlotId ?? prefs.selectedSlotId, lock, pendingSummary);
        const hasPending = !!snapshot?.pendingRun;
        const badge = snapshot?.inRun ? '进行中' : pendingSummary?.canResume ? '可续玩' : hasPending ? '待核对' : '';
        const badgeTone = snapshot?.inRun ? 'info' : pendingSummary?.canResume ? 'success' : hasPending ? 'warning' : null;
        return {
            mode, activeTab,
            tabs: [
                {id: 'books', label: '藏书', count: books.items.length, badge: '', badgeTone: null},
                {id: 'adventures', label: '历险', count: remakeItems.length + originals.length, badge, badgeTone},
                {id: 'archives', label: '角色档案', count: archives.totalCount, badge: '', badgeTone: null}
            ],
            canCommit: !lock,
            canClose: !(busy || returning || transition || input.recovery || snapshot?.phase === 'save_pending'
                || snapshot?.outcomePending || (snapshot && snapshot.exitRequired && snapshot.inRun)),
            escapeAction: resolveEscapeAction({...input, mode}),
            banner: buildBanner(input), books, adventures, archives,
            leeResult: mode === 'lee-result' ? buildLeeResult(snapshot, input, lock) : null,
            leeTrial: mode === 'lee-trial' ? buildLeeTrial(snapshot, lock) : null
        };
    }

    return {TABS, DEFAULT_TAB, UI_PREFS_KEY, READING_KEY, CF6_MAP_LABELS, formatCheckpointMap, formatRunTime,
        loadUiPrefs, saveUiPrefs, loadReadingProgress, buildAdventures, resolveDeepLink, resolveEscapeAction, buildArchiveEntries, buildViewModel};
});
