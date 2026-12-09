/** 基地收藏室 —— 2D 深钛黑铁终端面板编排器。
 *  纯派生视图状态归 BookshelfViewModel；持久化、事务与恢复权威归 Host / AS2。 */
(function() {
    'use strict';
    var R = window.BookshelfRuntime;
    var VM = window.BookshelfViewModel;
    var BOOK_EDITORIAL = {
        dust: {
            cover: 'assets/bookshelf/dust/01.svg',
            coverClass: 'is-facsimile',
            tagline: '末日城邦尘都的旧闻影印册，完整保留原版图文十五页。',
            synopsis: '收录于基地档案柜的《尘都诡谈》原版影印复刻本，呈现末日都市的早期设定与氛围插图。',
            provenance: '原版藏书复刻 · 共 15 页 · 支持整页 / 适宽缩放与拖拽浏览'
        },
        babylon: {
            cover: 'assets/bookshelf/babylon/01.svg',
            coverClass: 'is-facsimile',
            tagline: '失落之城巴比伦的秘闻手记，保留原始版式与全套插画。',
            synopsis: '收录于基地档案柜的《光明巴比伦》原版影印复刻本，以原始卷册形式留存城邦秘史。',
            provenance: '原版藏书复刻 · 共 15 页 · 支持整页 / 适宽缩放与拖拽浏览'
        },
        guardian: {
            cover: 'assets/bookshelf/guardian/pages/0001.jpeg',
            coverClass: 'is-comic',
            tagline: '经典同人长篇漫画《守护之力》，全彩封面与 1,227 页分章收录。',
            synopsis: '完整收录 1,227 页长篇漫画与全部章节书签，自动记忆当前页码并后台预读下一页。',
            provenance: '长篇漫画典藏 · 共 1,227 页 · 方向键翻页 · 双击切换整页/适宽'
        },
        'sail-twins': {
            cover: null,
            coverClass: 'is-novel',
            tagline: 'Forever爱牛 原作，围绕闪客世界观展开的二十八章长篇小说。',
            synopsis: '保留作者原文的二十八章长篇小说，支持字号步进调节及暖纸、夜读、暗铁三套阅读配色。',
            provenance: '长篇小说收录 · 共 28 章 · 自动记忆段落与滚动进度'
        }
    };
    var ERROR_MESSAGES = {
        busy: '上一项操作还在进行，请稍等。',
        locked: '请先完成地铁站主线，或处理上一次旅程。',
        config_unavailable: '关卡配置未能载入。请检查配置，稍后重新打开书架。',
        checkpoint_unavailable: '所选入场存档无法读取，请刷新书架或选择其他地图。',
        slot_corrupt: '这个档案需要在启动入口修复。',
        slot_needs_migration: '请先从启动入口读取一次这个旧档案。',
        slot_repairable: '这个档案需要在启动入口确认修复。',
        invalid_target: '档案状态已变化，请重新打开书架。',
        client_timeout: '游戏响应超时，还不确定操作是否完成；请先查看结果，不要重复操作。',
        not_sent: '没有连上游戏，这次操作没有发出，请稍后重试。',
        timeout: '游戏响应超时，还不确定操作是否完成；请先查看结果，不要重复操作。',
        disconnected: '游戏连接暂时不可用。',
        save_unavailable: '档案暂时不可读取。'
    };

    var shell, host, scale, mux, originalMux, token, instance, state, recovery;
    var reader, original, catalogRequest;
    var busy = false, pendingTimer = 0, generation = 0, autoReturnAttempted = false, readFailed = false;
    var errorMessage = '', leeResult = false;
    var returning = false, returnRequested = false, transition = null, returnPoll = 0;
    var transitionAck = '', transitionFrame = 0;
    var transitionEpoch = -1, transitionSequence = -1, transitionRevision = 0, transitionRetired = false;

    // UI presentation state (drives BookshelfViewModel)
    var prefs = null, rememberNavigation = null;
    var uiMode = 'hub'; // 'hub' | 'reading' | 'original'
    var userTab = null;
    var userBookId = null;
    var userAdventureId = null;
    var userSlotId = null;
    var selectedCheckpointId = null;
    var archiveQuery = '';
    var archiveSort = 'recent';
    var largeBusts = false;
    var languages = {};
    var cf6RecordsMode = 'continuous'; // 'continuous' | 'reloaded'
    var settleModalRunId = '';
    var settleModalTitle = '';
    var settleModalReturnFocus = null;
    var readingProgress = {};
    var lastInspectorKey = '';
    var lastArchiveListKey = '';
    var lastArchiveDetailGearKey = '';
    var sigObserver = null;
    var currentVm = null;
    var mountedPortraits = new Set();

    function el(id) { return host ? host.querySelector('#bookshelf-' + id) : null; }
    function q(sel) { return host ? host.querySelector(sel) : null; }

    function notify(text, type, opts) {
        if (window.Toast && typeof window.Toast.add === 'function' && text) {
            var options = opts && typeof opts === 'object' ? Object.assign({}, opts) : {};
            if (!options.domain) options.domain = 'bookshelf';
            try { window.Toast.add(text, type || 'info', options); } catch (_) {}
        }
    }

    function prefersReducedMotion() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function formatRelativeTime(stamp) {
        if (!stamp) return '—';
        var delta = Date.now() - Date.parse(stamp);
        if (!isFinite(delta) || delta < 0) return '最近记录';
        var minutes = Math.floor(delta / 60000);
        if (!minutes) return '刚刚';
        if (minutes < 60) return minutes + ' 分钟前';
        var hours = Math.floor(minutes / 60);
        return hours < 24 ? hours + ' 小时前' : Math.floor(hours / 24) + ' 天前';
    }

    function formatLocalTime(stamp) {
        if (!stamp) return '';
        var date = new Date(stamp);
        if (!isFinite(date.getTime())) return '';
        return date.toLocaleDateString('sv-SE') + ' ' + date.toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit', hour12:false});
    }

    function formatProgressLabel(entry) {
        if (entry.corrupt) return '需要修复';
        if (!entry.hasRichProfile) return '基础档案';
        var text = entry.mainProgress || '';
        var prefix = entry.primaryName + ' ';
        var level = text.indexOf(prefix) === 0 && /^Lv\.\s*\d+$/i.test(text.slice(prefix.length))
            ? text.slice(prefix.length) : text;
        var parts = [level, Number.isInteger(entry.storyProgress) ? '主线 ' + entry.storyProgress : ''].filter(Boolean);
        return parts.length ? parts.join(' · ') : '可切换';
    }

    function portraitSlotFor(entry) {
        var raw = state && state.slotProfiles && state.slotProfiles[entry.slot];
        return {
            corrupt: entry.corrupt,
            tombstoned: false,
            inconsistent: false,
            gender: entry.gender || (raw && raw.gender) || null,
            appearance: entry.appearance || (raw && raw.appearance) || null
        };
    }

    function bindAvatar(node, entry) {
        if (!node) return;
        node.dataset.initial = Array.from(entry.primaryName || entry.name || '·')[0] || '·';
        if (window.BootstrapAppearance && typeof window.BootstrapAppearance.bindPortrait === 'function') {
            window.BootstrapAppearance.bindPortrait(node, portraitSlotFor(entry), entry.primaryName || entry.name);
            mountedPortraits.add(node);
        }
    }

    function releaseAvatarsIn(root) {
        if (!root || !window.BootstrapAppearance) return;
        root.querySelectorAll('.save-avatar').forEach(function(node) {
            window.BootstrapAppearance.releasePortrait(node);
            mountedPortraits.delete(node);
        });
    }

    function persistPrefs() {
        if (!rememberNavigation) return;
        prefs = VM.saveUiPrefs(localStorage, {
            tab: userTab || (prefs && prefs.tab) || VM.DEFAULT_TAB,
            selectedBookId: userBookId || (prefs && prefs.selectedBookId) || null,
            selectedAdventureId: userAdventureId || (prefs && prefs.selectedAdventureId) || null,
            selectedSlotId: userSlotId || (prefs && prefs.selectedSlotId) || null,
            archiveSort: archiveSort,
            largeBusts: largeBusts,
            languages: languages
        });
    }

    function refreshReadingProgress() {
        readingProgress = VM.loadReadingProgress(localStorage, R.books);
    }

    function setBusy(nextBusy) {
        busy = !!nextBusy;
        clearTimeout(pendingTimer);
        pendingTimer = 0;
        var panel = q('.bookshelf-panel');
        if (!busy) {
            if (panel) panel.classList.remove('is-pending');
            return;
        }
        var g = generation;
        pendingTimer = setTimeout(function() {
            pendingTimer = 0;
            if (g === generation && busy && host) {
                var p = q('.bookshelf-panel');
                if (p) p.classList.add('is-pending');
            }
        }, 150);
    }

    function create() {
        shell = document.createElement('div');
        shell.className = 'panel-scale-shell bookshelf-shell';
        return shell;
    }

    function onPm19Ready() {
        if (!host || !currentVm || currentVm.mode !== 'hub' || currentVm.activeTab !== 'archives') return;
        updateArchiveSignatures();
    }

    function onOpen(element, data, unresolvedToken) {
        host = element;
        token = data.token;
        instance = data.panelInstanceId;
        state = null;
        recovery = unresolvedToken || '';
        busy = false;
        clearTimeout(pendingTimer);
        pendingTimer = 0;
        autoReturnAttempted = false;
        readFailed = false;
        errorMessage = '';
        generation++;
        leeResult = data.view === 'lee-result';
        returning = false;
        transition = null;
        transitionAck = '';
        transitionEpoch = -1;
        transitionSequence = -1;
        transitionRevision = 0;
        transitionRetired = false;

        prefs = VM.loadUiPrefs(localStorage);
        rememberNavigation = null;
        uiMode = 'hub';
        userTab = null;
        userBookId = null;
        userAdventureId = null;
        userSlotId = null;
        selectedCheckpointId = null;
        archiveQuery = '';
        archiveSort = prefs.archiveSort;
        largeBusts = prefs.largeBusts;
        languages = Object.assign({}, prefs.languages);
        cf6RecordsMode = 'continuous';
        settleModalRunId = '';
        settleModalTitle = '';
        settleModalReturnFocus = null;
        lastInspectorKey = '';
        lastArchiveListKey = '';
        lastArchiveDetailGearKey = '';
        currentVm = null;
        refreshReadingProgress();

        host.innerHTML = '<section class="bookshelf-panel corner-brackets" data-feedback-host>'
            + '<header class="bs-header term-heading-rule" data-feedback-anchor>'
            + '<div class="bs-brand"><span class="term-kicker" id="bookshelf-eyebrow">CF7 // BASE ARCHIVE</span>'
            + '<h1 id="bookshelf-title">基地收藏室</h1></div>'
            + '<div class="bs-tabs" id="bookshelf-tabs" role="tablist" aria-label="基地收藏室分区"></div>'
            + '<div id="bookshelf-reader-tools" class="bookshelf-reader-tools" hidden></div>'
            + '<div id="bookshelf-original-tools" class="bookshelf-original-tools" hidden></div>'
            + '<div class="bs-header-right">'
            + '<div class="bs-role-pill" id="bookshelf-role-pill"><span class="term-status-dot" id="bookshelf-role-dot" data-state="loading"></span>'
            + '<span id="bookshelf-role">读取中…</span></div>'
            + '<button type="button" class="bs-close-btn" id="bookshelf-close" aria-label="关闭书架">×</button>'
            + '</div></header>'
            + '<div class="bs-banner" id="bookshelf-banner" role="status" aria-live="polite" hidden>'
            + '<span class="bs-banner-msg" id="bookshelf-banner-msg"></span>'
            + '<button type="button" class="term-btn secondary" id="bookshelf-banner-action" hidden></button></div>'
            + '<div class="bs-main">'
            + '<div class="bs-hub" id="bookshelf-hub">'
            + '<section class="bs-stage" id="bookshelf-stage" aria-label="收藏内容"></section>'
            + '<aside class="bs-inspector" id="bookshelf-inspector" aria-label="详情与操作"></aside>'
            + '</div>'
            + '<div id="bookshelf-reader" data-feedback-host hidden></div>'
            + '<div id="bookshelf-original" hidden></div>'
            + '<div class="bs-isolated-stage" id="bookshelf-isolated" hidden></div>'
            + '</div>'
            + '<div class="bs-modal-backdrop" id="bookshelf-modal" hidden>'
            + '<div class="bs-modal" role="dialog" aria-modal="true" aria-labelledby="bookshelf-modal-title">'
            + '<h2 id="bookshelf-modal-title">结束并结算本局？</h2>'
            + '<p id="bookshelf-modal-body"></p>'
            + '<div class="bs-modal-actions">'
            + '<button type="button" class="term-btn secondary" id="bookshelf-modal-cancel">取消保留本局</button>'
            + '<button type="button" class="term-btn danger" id="bookshelf-modal-confirm">确认结算并关闭</button>'
            + '</div></div></div>'
            + '</section>';

        if (window.BootstrapSaveEquipment && typeof window.BootstrapSaveEquipment.connect === 'function') {
            window.BootstrapSaveEquipment.connect(host, 'bookshelf-archive-equipment');
        }
        if (!leeResult && window.BookshelfSignature && typeof window.BookshelfSignature.ensureLoaded === 'function') {
            window.BookshelfSignature.ensureLoaded();
            window.addEventListener('bookshelf-pm19-ready', onPm19Ready);
        }
        Bridge.on('bookshelf_transition', receiveTransition);
        Bridge.on('bookshelf_transition_complete', completeTransition);
        document.addEventListener('visibilitychange', acknowledgeTransition);

        reader = new window.BookshelfReader(el('reader'), {
            toolbar: el('reader-tools'),
            back: function() {
                refreshReadingProgress();
                uiMode = 'hub';
                userTab = 'books';
                persistPrefs();
                render();
                var card = host && host.querySelector('.bs-book-card[aria-pressed="true"]');
                if (card) card.focus({preventScroll:true});
            },
            focus: function(focused) {
                var panel = q('.bookshelf-panel');
                if (panel) panel.classList.toggle('reading-focus', focused);
            },
            onPositionChange: function() {
                refreshReadingProgress();
            }
        });

        originalMux = new R.RequestMux({
            domain: 'bookshelf-original',
            panelInstanceId: instance,
            send: function(message) { return Bridge.send(message); }
        });
        original = new window.BookshelfOriginal(el('original'), el('original-tools'), {
            prepare: function(definition, done) {
                originalMux.request('prepare', {v:1, token:token, chapter:definition.chapter, language:definition.language}, done);
            },
            release: function(session) {
                if (originalMux) originalMux.request('release', {v:1, session:session}, function() {});
            },
            back: function() {
                uiMode = 'hub';
                userTab = 'adventures';
                render();
                var cta = host && host.querySelector('[data-action-cmd="original"]');
                if (cta) cta.focus({preventScroll:true});
            }
        });

        el('close').onclick = function() { close(); };
        el('modal-cancel').onclick = function() { closeSettleModal(true); };
        el('modal-confirm').onclick = function() {
            var danger = currentVm && currentVm.adventures.detail && currentVm.adventures.detail.actions.danger;
            var runId = settleModalRunId && danger && !danger.disabled && danger.target === settleModalRunId
                ? danger.target : '';
            closeSettleModal(false);
            if (runId) commit('settle', runId);
        };
        el('modal').onclick = function(e) {
            if (e.target === el('modal')) closeSettleModal(true);
        };

        scale = PanelScale.attach(shell, 1024, 576);
        mux = new R.RequestMux({panelInstanceId:instance, send:function(message) { return Bridge.send(message); }});

        render();
        if (recovery) reconcile();
        else read();
        if (leeResult) return;

        var g = generation;
        catalogRequest = new AbortController();
        fetch('assets/bookshelf/catalog.json', {signal:catalogRequest.signal}).then(function(response) {
            if (!response.ok) throw new Error('catalog_unavailable');
            return response.json();
        }).then(function(catalog) {
            if (g !== generation) return;
            R.adoptCatalog(catalog);
            refreshReadingProgress();
            catalogRequest = null;
            render();
        }).catch(function(error) {
            if (g === generation) {
                catalogRequest = null;
                if (error.name === 'AbortError') return;
                notify('新增藏书目录未能载入，请重新打开书架。', 'warning');
            }
        });
    }

    function openSettleModal(runId, title) {
        if (!runId || !host) return;
        settleModalReturnFocus = document.activeElement;
        settleModalRunId = runId;
        settleModalTitle = title || '毒刺行动';
        el('modal-title').textContent = '结束并结算「' + settleModalTitle + '」？';
        el('modal-body').textContent = '结算将关闭本局已保存的入场存档，整理最终战绩并返回常规状态。此操作不可撤销。';
        q('.bs-header').inert = el('banner').inert = q('.bs-main').inert = true;
        el('modal').hidden = false;
        el('modal-cancel').focus();
    }

    function closeSettleModal(restoreFocus) {
        if (!settleModalRunId) return;
        settleModalRunId = '';
        settleModalTitle = '';
        if (host && el('modal')) {
            el('modal').hidden = true;
            q('.bs-header').inert = el('banner').inert = q('.bs-main').inert = false;
        }
        if (restoreFocus && settleModalReturnFocus && settleModalReturnFocus.isConnected) {
            settleModalReturnFocus.focus({preventScroll:true});
        }
        settleModalReturnFocus = null;
    }

    function request(cmd, payload) {
        if (!mux || busy) return;
        returnRequested = cmd === 'commit' && payload.kind === 'return';
        setBusy(true);
        var g = generation;
        render();
        mux.request(cmd, payload, function(result) {
            if (g !== generation) return;
            returnRequested = false;
            setBusy(false);
            receive(cmd, result);
        });
    }
    function read() { request('snapshot', {v:1, token:token}); }
    function reconcile() { if (recovery) request('query', {v:1, token:recovery}); }
    function commit(kind, target) {
        if (!currentVm || !currentVm.canCommit || !target || settleModalRunId
                || (state.inRun && state.exitRequired && kind !== 'return')) return;
        request('commit', {v:1, token:token, kind:kind, target:target});
    }

    function pollReturn(delay) {
        clearTimeout(returnPoll);
        var g = generation;
        returnPoll = setTimeout(function() {
            if (g === generation && returning && !busy) request('query', {v:1, token:recovery || token});
        }, delay || 400);
    }

    function sendTransition(cmd, key, value) {
        if (!host || !transition || transition.connected === false) return false;
        var payload = {
            type: cmd === 'transitionAction' ? 'scene_transition_action' : 'scene_transition_presented',
            requestId: transition.requestId, revision: transition.revision, generation: transition.generation
        };
        payload[key] = value;
        return Bridge.send({type:'panel', panel:'bookshelf', domain:'bookshelf', cmd:cmd, panelInstanceId:instance, payload:payload}) !== false;
    }

    function acknowledgeTransition() {
        var current = transition, g = generation;
        if (!current || !host || transitionFrame || document.hidden || current.connected === false) return;
        var kind = current.phase === 'reveal' ? (current.revealAllowed ? 'revealed' : '')
            : (current.phase === 'cover' || current.phase === 'loading') ? 'covered' : '';
        var key = current.requestId + ':' + current.revision + ':' + current.generation + ':' + kind;
        if (!kind || transitionAck === key) return;
        transitionFrame = requestAnimationFrame(function() {
            transitionFrame = requestAnimationFrame(function() {
                transitionFrame = 0;
                if (g !== generation || current !== transition || !host || document.hidden) return;
                if (sendTransition('transitionPresented', 'kind', kind)) transitionAck = key;
            });
        });
    }

    function resetTransitionAck() {
        cancelAnimationFrame(transitionFrame);
        transitionFrame = 0;
        transitionAck = '';
    }

    function receiveTransition(data) {
        if (!data || !host || data.panelInstanceId !== instance || (!returning && !returnRequested && !transition)) return;
        var sequence = /^tr:[1-9][0-9]*$/.test(data.requestId) ? Number(data.requestId.slice(3)) : NaN;
        if (!Number.isSafeInteger(sequence) || !Number.isSafeInteger(data.generation) || !Number.isSafeInteger(data.revision)
                || data.revision < 1 || data.generation < transitionEpoch
                || data.generation === transitionEpoch && (sequence < transitionSequence
                    || sequence === transitionSequence && (data.revision < transitionRevision || transitionRetired))) return;
        transitionEpoch = data.generation;
        transitionSequence = sequence;
        transitionRevision = data.revision;
        transitionRetired = false;
        transition = data;
        resetTransitionAck();
        render();
        acknowledgeTransition();
    }

    function completeTransition(data) {
        if (!data || !host || data.panelInstanceId !== instance || !transition || data.requestId !== transition.requestId
                || data.generation !== transition.generation || data.revision !== transition.revision) return;
        transitionRetired = true;
        transition = null;
        resetTransitionAck();
        render();
        if (returning) pollReturn();
    }

    function receive(cmd, result) {
        if (cmd === 'snapshot') readFailed = !result.success;
        if (result.nextToken && /^(bookshelf\.)[A-Za-z0-9._~-]+$/.test(result.nextToken)
                && (result.phase === 'applied' || result.phase === 'expired') && !result.requiresReconcile) {
            returning = false;
            clearTimeout(returnPoll);
            token = result.nextToken;
            recovery = '';
            errorMessage = '';
            read();
            return;
        }
        if (result.requiresReconcile || result.phase === 'save_pending') recovery = result.recoveryToken || recovery || token;
        else if (cmd === 'query' && (result.phase === 'applied' || result.phase === 'expired')) recovery = '';
        if (cmd === 'query' && !recovery && result.phase && !returning) { read(); return; }
        if (result.outcomePending) recovery = token;
        else if (cmd === 'query' && result.phase === 'editing' && !result.requiresReconcile) recovery = '';

        if (result.phase) {
            state = result;
        }
        if (cmd === 'snapshot' && result.success && rememberNavigation === null) {
            var entryLink = VM.resolveDeepLink(state, leeResult);
            rememberNavigation = !entryLink.forced;
            if (entryLink.forced) {
                userTab = userAdventureId = selectedCheckpointId = null;
                uiMode = 'hub';
            }
        }
        if (result.success && result.phase === 'switching') {
            errorMessage = '';
            if (result.kind === 'return') {
                returning = true;
                uiMode = 'hub';
                if (!leeResult) {
                    userTab = 'adventures';
                    if (result.returningResult && result.returningResult.bookId === 'cf6-sting') {
                        userAdventureId = result.returningRouteId === 'type61' ? 'remake:cf6-type61' : 'remake:cf6-historical';
                    } else if (result.returningResult && result.returningResult.bookId === 'repair-campus') {
                        userAdventureId = 'remake:repair-campus';
                    }
                }
                render();
                pollReturn();
            } else {
                notify('正在翻开另一段人生…', 'info', { persistAfterClose: true });
                close(true);
            }
            return;
        }
        if (result.requiresReconcile && cmd === 'snapshot') { reconcile(); return; }

        if (result.success) {
            errorMessage = '';
            if (result.phase === 'applied') recovery = '';
        } else {
            var code = result.error || '';
            errorMessage = ERROR_MESSAGES[code]
                || (typeof PlayerCopy !== 'undefined' && PlayerCopy && typeof PlayerCopy.text === 'function'
                    ? PlayerCopy.text(code, { domain: 'bookshelf', fallback: '操作未完成，请重新读取或核对结果。' })
                    : '操作未完成，请重新读取或核对结果。');
            var severity = (code === 'timeout' || code === 'client_timeout' || code === 'busy' || code === 'locked')
                ? 'warning'
                : (typeof PlayerCopy !== 'undefined' && PlayerCopy && code && PlayerCopy.isKnown(code)
                    ? PlayerCopy.severity(code, 'error') : 'error');
            notify(errorMessage, severity, code ? { code: code } : undefined);
        }

        render();
        if (returning && cmd === 'query') pollReturn(result.success ? 400 : 2000);

        if (cmd === 'snapshot' && result.success && result.phase === 'editing'
                && result.exitRequired && result.inRun && result.canSwitch && !recovery && !autoReturnAttempted) {
            autoReturnAttempted = true;
            notify(leeResult ? '正在保存本局记录并恢复原角色…'
                : result.bookId === 'cf6-sting' ? '正在返回原角色，已到达的地图仍可重试…' : '正在结束旅程，恢复原角色…', 'info');
            commit('return', result.originSlot);
        } else if (cmd === 'snapshot' && !leeResult && result.success && result.phase === 'editing'
                && !result.inRun && result.pendingRun && result.pendingBookId === 'lee-trial'
                && result.canSwitch && !recovery && !autoReturnAttempted) {
            autoReturnAttempted = true;
            commit('settle', result.pendingRun);
        }
    }

    function openBookReader(book, restart) {
        if (!book || !(book.pages > 0)) return;
        userBookId = book.id;
        uiMode = 'reading';
        persistPrefs();
        render({restart:restart});
    }

    function executeAction(act, context) {
        if (!act || act.disabled || settleModalRunId) return;
        if (act.cmd === 'read') {
            var book = R.books.find(function(b) { return b.id === act.target; });
            if (book) openBookReader(book, act.restart);
            return;
        }
        if (act.cmd === 'original') {
            uiMode = 'original';
            render();
            return;
        }
        if (act.cmd === 'select-adventure') {
            userTab = 'adventures';
            userAdventureId = act.target;
            selectedCheckpointId = null;
            persistPrefs();
            render();
            return;
        }
        if (act.cmd === 'confirm-settle') {
            openSettleModal(act.target, context && context.title);
            return;
        }
        if (act.cmd === 'close') {
            close();
            return;
        }
        if (act.cmd === 'play' || act.cmd === 'return' || act.cmd === 'settle' || act.cmd === 'checkpoint' || act.cmd === 'switch') {
            commit(act.cmd, act.target);
        }
    }

    function render(readerOptions) {
        if (!host) return;
        if (uiMode === 'original' && (!state || state.inRun || state.pendingRun || recovery || readFailed)) {
            uiMode = 'hub';
        }
        var vm = VM.buildViewModel({
            books: R.books,
            snapshot: state,
            readingProgress: readingProgress,
            prefs: prefs,
            mode: uiMode,
            leeResult: leeResult,
            activeTab: userTab,
            selectedBookId: userBookId,
            selectedAdventureId: userAdventureId,
            selectedSlotId: userSlotId,
            selectedCheckpointId: selectedCheckpointId,
            archiveQuery: archiveQuery,
            archiveSort: archiveSort,
            largeBusts: largeBusts,
            languages: languages,
            busy: busy,
            returning: returning,
            transition: transition,
            recovery: recovery,
            readFailed: readFailed,
            errorMessage: errorMessage,
            hasModal: !!settleModalRunId,
            readerTocOpen: !!(reader && reader.isTocOpen()),
            readerSettingsOpen: !!(reader && reader.isSettingsOpen()),
            readerFocused: !!(reader && reader.isFocused())
        }, R);
        currentVm = vm;

        if (settleModalRunId) {
            var danger = vm.adventures.detail && vm.adventures.detail.actions.danger;
            if (vm.mode !== 'hub' || vm.activeTab !== 'adventures' || !danger || danger.disabled
                    || danger.target !== settleModalRunId) closeSettleModal(false);
        }

        var panel = q('.bookshelf-panel');
        var isHub = vm.mode === 'hub';
        var isReading = vm.mode === 'reading';
        var isOriginal = vm.mode === 'original';
        var isLeeResult = vm.mode === 'lee-result';
        var isLeeTrial = vm.mode === 'lee-trial';

        panel.classList.toggle('is-reading', isReading);
        panel.classList.toggle('is-original', isOriginal);
        panel.classList.toggle('lee-result-panel', isLeeResult);

        // Header
        el('close').disabled = !vm.canClose;
        el('close').setAttribute('aria-label', isLeeResult ? vm.leeResult.closeLabel : '关闭书架');
        el('tabs').hidden = !isHub;
        if (isLeeResult || isLeeTrial) el('tabs').replaceChildren();
        el('reader-tools').hidden = !isReading;
        el('original-tools').hidden = !isOriginal;
        el('role-pill').hidden = isLeeResult || isReading || isOriginal;

        if (isLeeResult) {
            el('eyebrow').textContent = vm.leeResult.eyebrow;
            el('title').textContent = vm.leeResult.title;
        } else if (isLeeTrial) {
            el('eyebrow').textContent = '黑龙令 · 尘封往事';
            el('title').textContent = vm.leeTrial.title;
        } else if (isOriginal && vm.adventures.selected && vm.adventures.selected.kind === 'original') {
            el('eyebrow').textContent = 'CF7 // ORIGINAL ARCHIVE';
            el('title').textContent = vm.adventures.selected.title;
        } else if (isReading && vm.books.selected) {
            el('eyebrow').textContent = 'CF7 // READER';
            el('title').textContent = vm.books.selected.title;
        } else {
            el('eyebrow').textContent = 'CF7 // BASE ARCHIVE';
            el('title').textContent = '基地收藏室';
        }

        var roleDot = el('role-dot');
        if (state && state.role) {
            el('role').textContent = '当前：' + state.role;
            roleDot.dataset.state = (recovery || readFailed) ? 'error' : (returning || busy) ? 'loading' : 'ready';
        } else {
            el('role').textContent = readFailed ? '连接中断' : '读取中…';
            roleDot.dataset.state = readFailed ? 'error' : 'loading';
        }

        // Conditional top banner
        var banner = el('banner');
        banner.hidden = !vm.banner.visible;
        if (vm.banner.visible) {
            banner.dataset.tone = vm.banner.tone || 'info';
            el('banner-msg').textContent = vm.banner.message;
            var bAct = el('banner-action');
            bAct.hidden = !vm.banner.action;
            if (vm.banner.action) {
                bAct.textContent = vm.banner.actionLabel || '重试';
                bAct.disabled = !!vm.banner.actionDisabled;
                bAct.onclick = function() {
                    if (vm.banner.action === 'transition-retry') sendTransition('transitionAction', 'verb', 'retry');
                    else if (vm.banner.action === 'reconcile') reconcile();
                    else read();
                };
            }
        }

        // Visibility switching
        if (!isReading) reader.hide();
        el('hub').hidden = !isHub;
        el('reader').hidden = !isReading;
        el('original').hidden = !isOriginal;
        el('isolated').hidden = !(isLeeResult || isLeeTrial);

        if (isOriginal && vm.adventures.selected && vm.adventures.selected.kind === 'original') {
            var ch = vm.adventures.selected.chapter;
            original.show({chapter: ch, language: vm.adventures.detail.selectedLanguage || 'cn'});
        } else {
            original.hide();
        }
        if (isReading && vm.books.selected) reader.show(vm.books.selected, readerOptions);

        if (isLeeResult) {
            renderLeeResult(vm.leeResult);
            return;
        }
        if (isLeeTrial) {
            renderLeeTrial(vm.leeTrial);
            return;
        }
        if (!isHub) return;

        renderTabs(vm);
        if (vm.activeTab === 'books') renderBooksView(vm);
        else if (vm.activeTab === 'adventures') renderAdventuresView(vm);
        else renderArchivesView(vm);
    }

    function renderTabs(vm) {
        var bar = el('tabs');
        bar.textContent = '';
        vm.tabs.forEach(function(tab) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bs-tab';
            btn.setAttribute('role', 'tab');
            btn.dataset.tab = tab.id;
            btn.setAttribute('aria-selected', String(tab.id === vm.activeTab));
            var label = document.createElement('span');
            label.textContent = tab.label;
            btn.appendChild(label);
            if (tab.count > 0 || tab.id !== 'archives') {
                var cnt = document.createElement('span');
                cnt.className = 'bs-tab-count';
                cnt.textContent = String(tab.count);
                btn.appendChild(cnt);
            }
            if (tab.badge) {
                var badge = document.createElement('span');
                badge.className = 'bs-tab-badge';
                badge.dataset.tone = tab.badgeTone || 'info';
                badge.textContent = tab.badge;
                btn.appendChild(badge);
            }
            btn.onclick = function() {
                if (vm.activeTab === tab.id) return;
                userTab = tab.id;
                persistPrefs();
                render();
            };
            bar.appendChild(btn);
        });
    }

    function triggerInspectorSwap(key) {
        var inspector = el('inspector');
        var changed = !!lastInspectorKey && lastInspectorKey !== key;
        lastInspectorKey = key;
        if (changed && inspector && !prefersReducedMotion()) {
            inspector.classList.remove('is-switching');
            void inspector.offsetWidth;
            inspector.classList.add('is-switching');
        }
    }

    function buildBookCoverNode(book, large) {
        var ed = BOOK_EDITORIAL[book.id] || {};
        var isWideArt = large && book.id === 'guardian';
        var wrap = document.createElement('div');
        wrap.className = (large ? 'bs-inspector-cover-frame' : 'bs-book-cover') + (isWideArt ? ' is-wide-art' : '');
        wrap.dataset.bookId = book.id;
        var art = document.createElement('div');
        art.className = 'bs-book-cover-art' + (ed.coverClass ? ' ' + ed.coverClass : '');
        if (ed.cover) {
            var img = document.createElement('img');
            img.src = ed.cover;
            img.alt = '';
            img.decoding = 'async';
            art.appendChild(img);
        } else {
            var novel = document.createElement('div');
            novel.className = 'bs-novel-cover';
            novel.innerHTML = '<div class="bs-novel-emblem" aria-hidden="true"></div>'
                + '<div class="bs-novel-title"></div>'
                + '<div class="bs-novel-rule" aria-hidden="true"></div>'
                + '<div class="bs-novel-author"></div>';
            novel.querySelector('.bs-novel-title').textContent = book.title;
            novel.querySelector('.bs-novel-author').textContent = (book.subtitle || '').split('·')[0].trim() || book.subtitle;
            art.appendChild(novel);
        }
        wrap.appendChild(art);
        return wrap;
    }

    // ── 分区 1：藏书 ───────────────────────────────────────────────────────
    function renderBooksView(vm) {
        var stage = el('stage');
        stopArchiveObserver();
        releaseAvatarsIn(stage);
        if (window.BootstrapSaveEquipment) window.BootstrapSaveEquipment.release(host);
        lastArchiveListKey = '';
        lastArchiveDetailGearKey = '';
        stage.className = 'bs-stage bs-books-stage';
        stage.textContent = '';

        var head = document.createElement('div');
        head.className = 'bs-section-head';
        head.innerHTML = '<h2>典藏书册</h2><span>COLLECTION · ' + vm.books.items.length + ' VOLUMES</span>';
        stage.appendChild(head);

        var grid = document.createElement('div');
        grid.className = 'bs-book-grid';
        vm.books.items.forEach(function(book) {
            var ed = BOOK_EDITORIAL[book.id] || {};
            var isSelected = vm.books.selected && vm.books.selected.id === book.id;
            var card = document.createElement('button');
            card.type = 'button';
            card.className = 'bs-book-card';
            card.dataset.book = book.id;
            card.setAttribute('aria-pressed', String(!!isSelected));

            card.appendChild(buildBookCoverNode(book, false));

            var meta = document.createElement('div');
            meta.className = 'bs-book-meta';
            var chips = document.createElement('div');
            chips.className = 'bs-chip-row';
            var typeChip = document.createElement('span');
            typeChip.className = 'bs-chip';
            typeChip.textContent = book.typeLabel || '藏书';
            var lenChip = document.createElement('span');
            lenChip.className = 'bs-chip is-muted';
            lenChip.textContent = book.pages.toLocaleString('en-US') + (book.format === 'novel' ? ' 章' : ' 页');
            chips.append(typeChip, lenChip);

            var title = document.createElement('h3');
            title.className = 'bs-book-title';
            title.textContent = book.title;

            var tag = document.createElement('p');
            tag.className = 'bs-book-tagline';
            tag.textContent = ed.tagline || book.subtitle;

            var prog = document.createElement('div');
            prog.className = 'bs-book-progress';
            var track = document.createElement('div');
            track.className = 'bs-progress-track';
            var fill = document.createElement('span');
            fill.className = 'bs-progress-fill';
            fill.style.width = book.progress.percent + '%';
            track.appendChild(fill);
            var plabel = document.createElement('span');
            plabel.className = 'bs-progress-label' + (book.progress.started ? ' is-active' : '');
            plabel.textContent = book.progress.shortLabel;
            prog.append(track, plabel);

            meta.append(chips, title, tag, prog);
            card.appendChild(meta);

            card.onclick = function() {
                userBookId = book.id;
                persistPrefs();
                render();
            };
            card.ondblclick = function() {
                openBookReader(book, false);
            };
            grid.appendChild(card);
        });
        stage.appendChild(grid);

        renderBookInspector(vm.books);
    }

    function renderBookInspector(booksVm) {
        var inspector = el('inspector');
        releaseAvatarsIn(inspector);
        var book = booksVm.selected;
        inspector.textContent = '';
        if (!book) return;
        triggerInspectorSwap('book:' + book.id);

        var ed = BOOK_EDITORIAL[book.id] || {};
        var scroll = document.createElement('div');
        scroll.className = 'bs-inspector-scroll';

        var coverStage = document.createElement('div');
        coverStage.className = 'bs-inspector-cover-stage term-corner-tick';
        coverStage.appendChild(buildBookCoverNode(book, true));
        scroll.appendChild(coverStage);

        var title = document.createElement('h2');
        title.className = 'bs-inspector-title';
        title.textContent = book.title;
        scroll.appendChild(title);

        var chips = document.createElement('div');
        chips.className = 'bs-chip-row';
        var c1 = document.createElement('span'); c1.className = 'bs-chip'; c1.textContent = book.typeLabel || '藏书';
        var c2 = document.createElement('span'); c2.className = 'bs-chip is-bone'; c2.textContent = book.subtitle;
        chips.append(c1, c2);
        scroll.appendChild(chips);

        var copy = document.createElement('p');
        copy.className = 'bs-inspector-copy';
        copy.textContent = ed.synopsis || book.subtitle;
        scroll.appendChild(copy);

        var note = document.createElement('p');
        note.className = 'bs-inspector-note';
        note.textContent = ed.provenance || '本地藏书，随时翻阅。';
        scroll.appendChild(note);

        var progCard = document.createElement('div');
        progCard.className = 'bs-records-box';
        var pl = document.createElement('div');
        pl.className = 'bs-inspector-section-label';
        pl.textContent = '阅读进度';
        var ptext = document.createElement('p');
        ptext.className = 'bs-record-summary';
        ptext.textContent = book.progress.shortLabel;
        var track = document.createElement('div');
        track.className = 'bs-progress-track';
        var fill = document.createElement('span');
        fill.className = 'bs-progress-fill';
        fill.style.width = book.progress.percent + '%';
        track.appendChild(fill);
        progCard.append(pl, ptext, track);
        scroll.appendChild(progCard);

        var footer = document.createElement('div');
        footer.className = 'bs-inspector-footer';
        if (booksVm.actions.primary) {
            var pBtn = document.createElement('button');
            pBtn.type = 'button';
            pBtn.className = 'term-btn primary';
            pBtn.dataset.actionCmd = 'read';
            pBtn.textContent = '▸ ' + booksVm.actions.primary.label;
            pBtn.onclick = function() { executeAction(booksVm.actions.primary); };
            footer.appendChild(pBtn);
        }
        if (booksVm.actions.secondary) {
            var sBtn = document.createElement('button');
            sBtn.type = 'button';
            sBtn.className = 'term-btn secondary';
            sBtn.dataset.actionCmd = 'read-restart';
            sBtn.textContent = booksVm.actions.secondary.label;
            sBtn.onclick = function() { executeAction(booksVm.actions.secondary); };
            footer.appendChild(sBtn);
        }

        inspector.append(scroll, footer);
    }

    // ── 分区 2：历险 ───────────────────────────────────────────────────────
    function renderAdventuresView(vm) {
        var stage = el('stage');
        stopArchiveObserver();
        releaseAvatarsIn(stage);
        if (window.BootstrapSaveEquipment) window.BootstrapSaveEquipment.release(host);
        lastArchiveListKey = '';
        lastArchiveDetailGearKey = '';
        stage.className = 'bs-stage bs-adv-stage';
        stage.textContent = '';

        var adv = vm.adventures;
        var activeId = adv.selected ? adv.selected.id : '';

        // Active / pending callout strip (only when inRun or pendingSummary)
        if (state && state.inRun) {
            var runTarget = state.bookId === 'cf6-sting'
                ? (state.routeId === 'type61' ? 'remake:cf6-type61' : 'remake:cf6-historical')
                : 'remake:repair-campus';
            var runEntry = adv.remakes.find(function(r) { return r.id === runTarget; });
            var callout = document.createElement('div');
            callout.className = 'bs-adv-callout';
            callout.dataset.tone = 'info';
            var copy = document.createElement('div');
            copy.className = 'bs-adv-callout-copy';
            var runTitle = document.createElement('strong');
            runTitle.textContent = '正在进行历险：' + (runEntry ? runEntry.title : '当前旅程');
            var runNote = document.createElement('span');
            runNote.textContent = '书中装备、金币与技能成长仅属于本次旅程，可随时返回原角色。';
            copy.append(runTitle, runNote);
            callout.appendChild(copy);
            if (activeId !== runTarget) {
                var jump = document.createElement('button');
                jump.type = 'button';
                jump.className = 'term-btn secondary';
                jump.textContent = '查看本局';
                jump.onclick = function() { userAdventureId = runTarget; persistPrefs(); render(); };
                callout.appendChild(jump);
            }
            stage.appendChild(callout);
        } else if (adv.pendingSummary) {
            var ps = adv.pendingSummary;
            var pCall = document.createElement('div');
            pCall.className = 'bs-adv-callout';
            pCall.dataset.tone = ps.canResume ? 'success' : 'warning';
            var pCopy = document.createElement('div');
            pCopy.className = 'bs-adv-callout-copy';
            var latest = ps.checkpoints.length ? ps.checkpoints[ps.checkpoints.length - 1] : null;
            var st = document.createElement('strong');
            st.textContent = ps.canResume ? '可续玩存档：' + ps.title : '待核对旅程：' + ps.title;
            var sp = document.createElement('span');
            sp.textContent = ps.canResume && latest
                ? '已到达 ' + ps.checkpoints.length + ' 张地图 · 最新入场点「' + latest.label + '」'
                : '存在未结算的上次旅程，请核对后继续。';
            pCopy.append(st, sp);
            pCall.appendChild(pCopy);
            if (activeId !== ps.adventureId) {
                var pJump = document.createElement('button');
                pJump.type = 'button';
                pJump.className = 'term-btn secondary';
                pJump.textContent = '定位至此';
                pJump.onclick = function() {
                    userAdventureId = ps.adventureId;
                    selectedCheckpointId = null;
                    persistPrefs();
                    render();
                };
                pCall.appendChild(pJump);
            }
            stage.appendChild(pCall);
        }

        // Section 1: 3 Remake Cards
        var h1 = document.createElement('div');
        h1.className = 'bs-section-head';
        h1.innerHTML = '<h2>重制历险</h2><span>REMAKE OPERATIONS · ' + adv.remakes.length + '</span>';
        stage.appendChild(h1);

        var remakeGrid = document.createElement('div');
        remakeGrid.className = 'bs-remake-grid';
        adv.remakes.forEach(function(item) {
            var card = document.createElement('button');
            card.type = 'button';
            card.className = 'bs-remake-card';
            card.dataset.adventure = item.id;
            card.setAttribute('aria-pressed', String(item.id === activeId));

            var banner = document.createElement('div');
            banner.className = 'bs-remake-banner ' + (
                item.id === 'remake:repair-campus' ? 'is-campus'
                    : item.id === 'remake:cf6-type61' ? 'is-cf6-type61' : 'is-cf6-hist'
            );
            if (item.id === 'remake:repair-campus') {
                var img = document.createElement('img');
                img.src = 'assets/book-comic/prologue.png';
                img.alt = '';
                img.decoding = 'async';
                banner.appendChild(img);
            }
            var code = document.createElement('span');
            code.className = 'bs-remake-banner-code';
            code.textContent = item.id === 'remake:repair-campus' ? 'CF1 REMAKE' : item.routeId === 'type61' ? 'CF6 · TYPE-61' : 'CF6 · HIST';
            var glyph = document.createElement('span');
            glyph.className = 'bs-remake-banner-glyph';
            glyph.setAttribute('aria-hidden', 'true');
            glyph.textContent = item.id === 'remake:repair-campus' ? '01' : item.routeId === 'type61' ? '61' : '06';
            banner.append(code, glyph);

            var isPendingTarget = adv.pendingSummary && adv.pendingSummary.adventureId === item.id;
            var isRunTarget = state && state.inRun && (
                (item.bookId === 'repair-campus' && state.bookId === 'repair-campus')
                || (item.bookId === 'cf6-sting' && state.bookId === 'cf6-sting' && (state.routeId || 'historical') === item.routeId)
            );
            if (isRunTarget || isPendingTarget) {
                var live = document.createElement('span');
                live.className = 'bs-remake-live-pill';
                live.textContent = isRunTarget ? '进行中' : adv.pendingSummary.canResume ? '可续玩' : '待核对';
                banner.appendChild(live);
            }

            var body = document.createElement('div');
            body.className = 'bs-remake-body';
            var title = document.createElement('strong');
            title.textContent = item.title;
            var sub = document.createElement('small');
            sub.textContent = item.subtitle;
            var foot = document.createElement('div');
            foot.className = 'bs-remake-foot';
            var rewardTag = document.createElement('span');
            rewardTag.textContent = item.bookId === 'repair-campus' ? '首通 45 SP' : '支持选图续玩';
            var bestTag = document.createElement('span');
            bestTag.textContent = item.records && item.records.summary ? item.records.summary.split('·')[0].trim() : item.tag;
            foot.append(rewardTag, bestTag);

            body.append(title, sub, foot);
            card.append(banner, body);
            card.onclick = function() {
                userAdventureId = item.id;
                selectedCheckpointId = null;
                persistPrefs();
                render();
            };
            remakeGrid.appendChild(card);
        });
        stage.appendChild(remakeGrid);

        // Section 2: 6 Classic Originals (3×2 Disc Grid)
        var h2 = document.createElement('div');
        h2.className = 'bs-section-head';
        h2.innerHTML = '<h2>经典原版合集 · CF1–CF6</h2><span>ORIGINAL COLLECTION · 独立游玩无 SP 奖励</span>';
        stage.appendChild(h2);

        var origGrid = document.createElement('div');
        origGrid.className = 'bs-original-grid';
        adv.originals.forEach(function(item) {
            var card = document.createElement('button');
            card.type = 'button';
            card.className = 'bs-disc-card';
            card.dataset.adventure = item.id;
            card.setAttribute('aria-pressed', String(item.id === activeId));

            var thumb = document.createElement('img');
            thumb.className = 'bs-disc-thumb';
            thumb.src = 'assets/bookshelf/' + item.cover;
            thumb.alt = '';
            thumb.decoding = 'async';

            var info = document.createElement('div');
            info.className = 'bs-disc-info';
            var title = document.createElement('strong');
            title.textContent = item.title;
            var sub = document.createElement('small');
            sub.textContent = item.chapter === 1 ? '原版怀旧 · 单机内嵌' : '正版合集原版';
            var langs = document.createElement('div');
            langs.className = 'bs-disc-langs';
            item.languages.forEach(function(code) {
                var tag = document.createElement('span');
                tag.textContent = code === 'cn' ? '中文' : 'EN';
                langs.appendChild(tag);
            });
            info.append(title, sub, langs);
            card.append(thumb, info);

            card.onclick = function() {
                userAdventureId = item.id;
                persistPrefs();
                render();
            };
            origGrid.appendChild(card);
        });
        stage.appendChild(origGrid);

        renderAdventureInspector(adv);
    }

    function renderAdventureInspector(adv) {
        var inspector = el('inspector');
        releaseAvatarsIn(inspector);
        inspector.textContent = '';
        var detail = adv.detail;
        if (!detail || !detail.entry) return;
        var entry = detail.entry;
        triggerInspectorSwap('adv:' + entry.id);

        var scroll = document.createElement('div');
        scroll.className = 'bs-inspector-scroll';

        // Top hero
        var hero = document.createElement('div');
        hero.className = 'bs-adv-hero';
        var thumb = document.createElement('img');
        thumb.className = 'bs-adv-hero-thumb';
        thumb.src = 'assets/bookshelf/' + entry.cover;
        thumb.alt = '';
        thumb.decoding = 'async';

        var hMeta = document.createElement('div');
        hMeta.className = 'bs-adv-hero-meta';
        var hTitle = document.createElement('h2');
        hTitle.className = 'bs-inspector-title';
        hTitle.textContent = entry.title;
        var chips = document.createElement('div');
        chips.className = 'bs-chip-row';
        var kindChip = document.createElement('span');
        kindChip.className = 'bs-chip';
        kindChip.textContent = entry.kind === 'remake' ? '重制历险' : '经典原版';
        chips.appendChild(kindChip);
        if (entry.kind === 'remake') {
            var modeChip = document.createElement('span');
            modeChip.className = 'bs-chip ' + (entry.bookId === 'cf6-sting' ? 'is-success' : 'is-bone');
            modeChip.textContent = entry.bookId === 'cf6-sting' ? '支持选图续玩' : '首通 45 SP';
            chips.appendChild(modeChip);
        } else {
            var origChip = document.createElement('span');
            origChip.className = 'bs-chip is-muted';
            origChip.textContent = '独立存档 · 无奖励';
            chips.appendChild(origChip);
        }
        hMeta.append(hTitle, chips);
        hero.append(thumb, hMeta);
        scroll.appendChild(hero);

        // Description + Rule Note
        var desc = document.createElement('p');
        desc.className = 'bs-inspector-copy';
        desc.textContent = detail.description || '';
        scroll.appendChild(desc);

        if (detail.note) {
            var note = document.createElement('p');
            note.className = 'bs-inspector-note';
            note.textContent = detail.note;
            scroll.appendChild(note);
        }

        // Original language toggle
        if (entry.kind === 'original' && detail.languages && detail.languages.length > 1) {
            var langWrap = document.createElement('div');
            var lLabel = document.createElement('div');
            lLabel.className = 'bs-inspector-section-label';
            lLabel.textContent = '原版语言';
            var lGroup = document.createElement('div');
            lGroup.className = 'bs-lang-switch';
            lGroup.setAttribute('role', 'group');
            lGroup.setAttribute('aria-label', '原版语言');
            detail.languages.forEach(function(opt) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.lang = opt.code;
                btn.setAttribute('aria-pressed', String(opt.selected));
                btn.textContent = opt.label;
                btn.onclick = function() {
                    languages[entry.chapter] = opt.code;
                    persistPrefs();
                    render();
                };
                lGroup.appendChild(btn);
            });
            langWrap.append(lLabel, lGroup);
            scroll.appendChild(langWrap);
        }

        // CF6 Checkpoint Map Selector
        if (entry.kind === 'remake' && detail.checkpoints && detail.checkpoints.length) {
            var cpBox = document.createElement('div');
            cpBox.className = 'bs-checkpoint-box';
            var cpHead = document.createElement('div');
            cpHead.className = 'bs-inspector-section-label';
            cpHead.textContent = '选择入场存档（已到达 ' + detail.checkpoints.length + ' 张地图）';
            var cpGrid = document.createElement('div');
            cpGrid.className = 'bs-checkpoint-grid';
            cpGrid.setAttribute('role', 'group');
            cpGrid.setAttribute('aria-label', '选择入场存档');
            var latestId = detail.checkpoints[detail.checkpoints.length - 1].id;
            detail.checkpoints.forEach(function(cp) {
                var chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'bs-cp-chip';
                chip.dataset.checkpoint = cp.id;
                chip.setAttribute('aria-pressed', String(detail.selectedCheckpoint && detail.selectedCheckpoint.id === cp.id));
                var text = document.createElement('span');
                text.textContent = cp.label;
                chip.appendChild(text);
                if (cp.id === latestId) {
                    var tag = document.createElement('span');
                    tag.className = 'bs-cp-latest';
                    tag.textContent = '最新';
                    chip.appendChild(tag);
                }
                chip.onclick = function() {
                    selectedCheckpointId = cp.id;
                    render();
                };
                cpGrid.appendChild(chip);
            });
            var cpHint = document.createElement('p');
            cpHint.className = 'bs-cp-hint';
            cpHint.textContent = detail.checkpointHint || '';
            cpBox.append(cpHead, cpGrid, cpHint);
            scroll.appendChild(cpBox);
        }

        // Remake Records Box
        if (entry.kind === 'remake' && entry.available && entry.records) {
            scroll.appendChild(buildRecordsCard(entry));
        }

        // Pinned Footer CTA
        var footer = document.createElement('div');
        footer.className = 'bs-inspector-footer';
        if (detail.blockReason) {
            var reason = document.createElement('p');
            reason.className = 'bs-block-reason';
            reason.textContent = detail.blockReason;
            footer.appendChild(reason);
        }
        if (detail.actions.jumpToPending) {
            var jBtn = document.createElement('button');
            jBtn.type = 'button';
            jBtn.className = 'term-btn secondary';
            jBtn.dataset.actionCmd = 'select-adventure';
            jBtn.textContent = detail.actions.jumpToPending.label;
            jBtn.onclick = function() { executeAction(detail.actions.jumpToPending, entry); };
            footer.appendChild(jBtn);
        }
        if (detail.actions.primary) {
            var pBtn = document.createElement('button');
            pBtn.type = 'button';
            pBtn.className = 'term-btn primary';
            pBtn.dataset.actionCmd = detail.actions.primary.cmd;
            pBtn.disabled = !!detail.actions.primary.disabled;
            pBtn.textContent = '▸ ' + detail.actions.primary.label;
            pBtn.onclick = function() { executeAction(detail.actions.primary, entry); };
            footer.appendChild(pBtn);
        }
        if (detail.actions.danger) {
            var dBtn = document.createElement('button');
            dBtn.type = 'button';
            dBtn.className = 'term-btn danger';
            dBtn.dataset.actionCmd = detail.actions.danger.cmd;
            dBtn.disabled = !!detail.actions.danger.disabled;
            dBtn.textContent = detail.actions.danger.label;
            dBtn.onclick = function() { executeAction(detail.actions.danger, entry); };
            footer.appendChild(dBtn);
        }

        inspector.append(scroll, footer);
    }

    function buildRecordsCard(entry) {
        var isCf6 = entry.bookId === 'cf6-sting';
        var rec = isCf6 && cf6RecordsMode === 'reloaded' && entry.reloadRecords ? entry.reloadRecords : entry.records;
        var box = document.createElement('section');
        box.className = 'bs-records-box';
        box.setAttribute('aria-label', rec.title);

        var head = document.createElement('div');
        head.className = 'bs-records-head';
        var label = document.createElement('span');
        label.className = 'bs-inspector-section-label';
        label.style.marginBottom = '0';
        label.textContent = isCf6 ? '战绩记录' : rec.title;
        head.appendChild(label);

        if (isCf6 && entry.reloadRecords) {
            var toggle = document.createElement('div');
            toggle.className = 'bs-records-toggle';
            [
                {id:'continuous', text:'连续游玩'},
                {id:'reloaded', text:'读档局'}
            ].forEach(function(opt) {
                var b = document.createElement('button');
                b.type = 'button';
                b.setAttribute('aria-pressed', String(cf6RecordsMode === opt.id));
                b.textContent = opt.text;
                b.onclick = function() { cf6RecordsMode = opt.id; render(); };
                toggle.appendChild(b);
            });
            head.appendChild(toggle);
        }
        box.appendChild(head);

        if (rec.summary) {
            var sum = document.createElement('p');
            sum.className = 'bs-record-summary';
            sum.textContent = rec.summary;
            box.appendChild(sum);
        }
        if (rec.last) {
            var last = document.createElement('div');
            last.className = 'bs-last-run';
            var o = document.createElement('strong'); o.textContent = rec.last.outcomeLabel;
            var t = document.createElement('span'); t.className = 'bs-run-time'; t.textContent = rec.last.timeLabel;
            var r = document.createElement('span'); r.className = 'bs-run-reward'; r.textContent = rec.last.rewardLabel;
            var s = document.createElement('small'); s.textContent = rec.last.reasonLabel;
            last.append(o, t, r, s);
            box.appendChild(last);
        } else if (rec.emptyLabel) {
            var empty = document.createElement('p');
            empty.className = 'bs-inspector-copy';
            empty.textContent = rec.emptyLabel;
            box.appendChild(empty);
        }

        if (rec.history && rec.history.length) {
            var details = document.createElement('details');
            details.className = 'bookshelf-history';
            var summary = document.createElement('summary');
            summary.textContent = rec.historyLabel;
            var table = document.createElement('table');
            var thead = document.createElement('thead');
            var hr = document.createElement('tr');
            ['结果', '用时', '奖励', '时间'].forEach(function(h) {
                var th = document.createElement('th'); th.textContent = h; hr.appendChild(th);
            });
            thead.appendChild(hr);
            var tbody = document.createElement('tbody');
            rec.history.forEach(function(row) {
                var tr = document.createElement('tr');
                [row.outcomeLabel, row.timeLabel, row.rewardLabel, row.completedAtLabel].forEach(function(val) {
                    var td = document.createElement('td'); td.textContent = val; tr.appendChild(td);
                });
                tbody.appendChild(tr);
            });
            table.append(thead, tbody);
            details.append(summary, table);
            box.appendChild(details);
        }
        return box;
    }

    // ── 分区 3：角色档案（Save Manager 级工艺） ────────────────────────────
    function stopArchiveObserver() {
        if (!sigObserver) return;
        sigObserver.disconnect();
        sigObserver = null;
    }

    function updateArchiveSignatures() {
        var stage = el('stage');
        var list = host && host.querySelector('#bs-archive-list');
        if (!stage || !list) return;
        var sigReady = !!(window.BookshelfSignature && window.BookshelfSignature.isReady());
        var hasLive = !!(currentVm && currentVm.archives.items.some(function(item) { return !item.corrupt; }));
        var visible = sigReady && hasLive;
        stage.classList.toggle('has-sig', visible);
        stopArchiveObserver();
        if (visible) {
            sigObserver = new IntersectionObserver(function(entries, observer) {
                if (observer !== sigObserver) return;
                entries.forEach(function(entry) {
                    if (!entry.isIntersecting) return;
                    var row = entry.target;
                    observer.unobserve(row);
                    if (list.contains(row)) {
                        var badge = row.querySelector('.slot-sig');
                        if (badge) window.BookshelfSignature.paintSignature(badge, row.dataset.slot);
                    }
                });
            }, {root:list, rootMargin:'40px 0px'});
            list.querySelectorAll('.bs-archive-row[data-state="live"]').forEach(function(row) {
                var badge = row.querySelector('.slot-sig');
                if (badge && !badge.childElementCount) sigObserver.observe(row);
            });
        }
        paintArchiveDetailSignature(currentVm && currentVm.archives.selected);
    }

    function paintArchiveDetailSignature(entry) {
        var row = host && host.querySelector('#bs-detail-sig-row');
        var badge = host && host.querySelector('#bs-detail-sig');
        var line = host && host.querySelector('#bs-detail-sig-line');
        if (!row || !badge) return;
        var show = !!(entry && !entry.corrupt && window.BookshelfSignature && window.BookshelfSignature.isReady());
        row.hidden = !show;
        if (!show) {
            badge.dataset.signature = '';
            badge.replaceChildren();
            if (line) line.textContent = '';
            return;
        }
        var sig = window.BookshelfSignature.paintSignature(badge, entry.slot);
        if (line) line.textContent = sig ? (sig.lineName + ' · #' + (sig.seed + 1)) : '';
    }

    function renderArchivesView(vm) {
        var stage = el('stage');
        var arch = vm.archives;
        var gear = window.BootstrapSaveEquipment;
        var hasEquipment = !!(gear && arch.items.some(function(entry) {
            return !entry.corrupt && gear.pieces(entry.appearance, true).length > 0;
        }));
        var sigReady = !!(window.BookshelfSignature && window.BookshelfSignature.isReady() && arch.items.some(function(e) { return !e.corrupt; }));

        if (!stage.classList.contains('bs-archive-stage')) {
            releaseAvatarsIn(stage);
            stage.className = 'bs-stage bs-archive-stage';
            stage.innerHTML = '<div class="bs-archive-toolbar">'
                + '<div class="bs-search-wrap">'
                + '<input type="search" class="bs-search-input" id="bs-archive-search" placeholder="搜索角色名、别名或槽位…" aria-label="搜索角色档案">'
                + '<button type="button" class="bs-search-clear" id="bs-archive-clear" aria-label="清空搜索" hidden>×</button></div>'
                + '<button type="button" class="bs-tool-toggle" id="bs-archive-large" aria-pressed="false">大图浏览</button>'
                + '<select class="bs-sort-select" id="bs-archive-sort" aria-label="档案排序">'
                + '<option value="recent">最近使用</option><option value="name">角色名称</option><option value="slot">槽位顺序</option></select>'
                + '</div>'
                + '<div class="bs-archive-ledger">'
                + '<div class="bs-archive-cols" aria-hidden="true">'
                + '<span>角色与档案</span><span class="bs-col-gear">装备</span><span>进度</span><span class="bs-col-sig">指纹</span><span>最近使用</span>'
                + '</div>'
                + '<div class="bs-archive-list" id="bs-archive-list" role="listbox" aria-label="角色档案列表"></div>'
                + '</div>';
            var searchInput = stage.querySelector('#bs-archive-search');
            var clearBtn = stage.querySelector('#bs-archive-clear');
            var largeBtn = stage.querySelector('#bs-archive-large');
            var sortSelect = stage.querySelector('#bs-archive-sort');
            searchInput.oninput = function() { archiveQuery = searchInput.value; render(); };
            clearBtn.onclick = function() { archiveQuery = ''; searchInput.value = ''; render(); searchInput.focus(); };
            largeBtn.onclick = function() {
                largeBusts = !largeBusts;
                persistPrefs();
                render();
                var active = stage.querySelector('.bs-archive-row[aria-pressed="true"]');
                if (active) active.scrollIntoView({block:'nearest'});
            };
            sortSelect.onchange = function() { archiveSort = sortSelect.value; persistPrefs(); render(); };
            lastArchiveListKey = '';
        }

        stage.classList.toggle('has-gear', hasEquipment);
        stage.classList.toggle('has-sig', sigReady);
        stage.classList.toggle('is-large-busts', !!arch.largeBusts);

        var sInput = stage.querySelector('#bs-archive-search');
        if (document.activeElement !== sInput && sInput.value !== archiveQuery) sInput.value = archiveQuery;
        stage.querySelector('#bs-archive-clear').hidden = !archiveQuery;
        stage.querySelector('#bs-archive-large').setAttribute('aria-pressed', String(!!arch.largeBusts));
        stage.querySelector('#bs-archive-sort').value = archiveSort;

        var list = stage.querySelector('#bs-archive-list');
        var listKey = JSON.stringify(arch.items.map(function(e) {
            return [e.slot, e.primaryName, e.alias, e.isActive, e.corrupt, e.mainProgress, e.storyProgress, e.stamp, e.hasRichProfile, e.gender, e.appearance];
        }));
        if (listKey !== lastArchiveListKey) {
            lastArchiveListKey = listKey;
            var focusedSlot = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.slot;
            var prevScroll = list.scrollTop;
            releaseAvatarsIn(list);
            if (gear) gear.release(list);
            list.textContent = '';

            if (!arch.items.length) {
                var empty = document.createElement('p');
                empty.className = 'bs-archive-empty';
                empty.textContent = arch.emptyState || '暂无角色档案。';
                list.appendChild(empty);
            } else {
                arch.items.forEach(function(entry, idx) {
                    var row = document.createElement('button');
                    row.type = 'button';
                    row.className = 'bs-archive-row';
                    row.dataset.slot = entry.slot;
                    row.dataset.state = entry.corrupt ? 'corrupt' : 'live';
                    row.setAttribute('role', 'option');

                    var avatar = document.createElement('span');
                    avatar.className = 'save-avatar';
                    bindAvatar(avatar, entry);

                    var ident = document.createElement('span');
                    ident.className = 'bs-row-identity';
                    var nline = document.createElement('span');
                    nline.className = 'bs-row-name-line';
                    var strong = document.createElement('strong');
                    strong.textContent = entry.primaryName;
                    nline.appendChild(strong);
                    if (entry.isActive) {
                        var badge = document.createElement('span');
                        badge.className = 'bs-active-tag';
                        badge.textContent = '当前';
                        nline.appendChild(badge);
                    }
                    ident.appendChild(nline);
                    if (entry.alias) {
                        var alias = document.createElement('span');
                        alias.className = 'bs-row-alias';
                        alias.textContent = entry.alias;
                        ident.appendChild(alias);
                    }

                    var gearCol = document.createElement('span');
                    gearCol.className = 'bs-col-gear save-row-gear';
                    if (gear && !entry.corrupt) {
                        gear.pieces(entry.appearance, true).forEach(function(piece) {
                            gearCol.appendChild(gear.tile(piece, false));
                        });
                    }

                    var prog = document.createElement('span');
                    prog.className = 'bs-row-progress';
                    prog.textContent = formatProgressLabel(entry);

                    var sigCol = document.createElement('span');
                    sigCol.className = 'bs-col-sig';
                    var sigBadge = document.createElement('span');
                    sigBadge.className = 'slot-sig';
                    sigCol.appendChild(sigBadge);

                    var time = document.createElement('time');
                    time.className = 'bs-row-time';
                    time.textContent = formatRelativeTime(entry.stamp);

                    row.append(avatar, ident, gearCol, prog, sigCol, time);
                    row.onclick = function() {
                        userSlotId = entry.slot;
                        persistPrefs();
                        render();
                    };
                    row.ondblclick = function() {
                        if (currentVm && currentVm.archives.selected && currentVm.archives.selected.slot === entry.slot) {
                            executeAction(currentVm.archives.detail.actions.primary);
                        }
                    };
                    row.onkeydown = function(e) {
                        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                        e.preventDefault();
                        var nextIdx = idx + (e.key === 'ArrowDown' ? 1 : -1);
                        if (nextIdx < 0 || nextIdx >= arch.items.length) return;
                        userSlotId = arch.items[nextIdx].slot;
                        persistPrefs();
                        render();
                        var targetRow = list.children[nextIdx];
                        if (targetRow) { targetRow.focus({preventScroll:true}); targetRow.scrollIntoView({block:'nearest'}); }
                    };
                    list.appendChild(row);
                    if (focusedSlot === entry.slot) row.focus({preventScroll:true});
                });
            }
            list.scrollTop = prevScroll;
        }

        var selectedSlot = arch.selected ? arch.selected.slot : '';
        list.querySelectorAll('.bs-archive-row').forEach(function(row, idx) {
            var active = row.dataset.slot === selectedSlot;
            row.setAttribute('aria-pressed', String(active));
            row.setAttribute('aria-selected', String(active));
            row.tabIndex = active || (!selectedSlot && idx === 0) ? 0 : -1;
        });

        renderArchiveInspector(arch);
        updateArchiveSignatures();
        if (gear) gear.prepare(host);
    }

    function renderArchiveInspector(arch) {
        var inspector = el('inspector');
        var detail = arch.detail;
        var entry = detail && detail.entry;
        var gear = window.BootstrapSaveEquipment;

        if (!entry) {
            releaseAvatarsIn(inspector);
            if (gear) gear.release(inspector);
            lastArchiveDetailGearKey = '';
            inspector.innerHTML = '<div class="bs-inspector-scroll"><p class="bs-archive-empty"></p></div>';
            delete inspector.dataset.archiveSlot;
            inspector.querySelector('.bs-archive-empty').textContent = arch.emptyState || '请选择一个角色档案。';
            return;
        }

        var key = 'slot:' + entry.slot;
        var isNewDom = inspector.dataset.archiveSlot !== entry.slot || !inspector.querySelector('#bs-detail-avatar');
        if (isNewDom) {
            releaseAvatarsIn(inspector);
            if (gear) gear.release(inspector);
            lastArchiveDetailGearKey = '';
            inspector.dataset.archiveSlot = entry.slot;
            inspector.innerHTML = '<div class="bs-inspector-scroll">'
                + '<div class="bs-archive-hero">'
                + '<span class="save-avatar" id="bs-detail-avatar"></span>'
                + '<div class="bs-archive-hero-meta">'
                + '<h2 class="bs-inspector-title" id="bs-detail-name"></h2>'
                + '<span class="bs-row-alias" id="bs-detail-alias"></span>'
                + '<span class="bs-archive-progress-line" id="bs-detail-progress"></span>'
                + '<span class="bs-archive-history-line" id="bs-detail-history"></span>'
                + '</div></div>'
                + '<div class="bs-detail-sig-row" id="bs-detail-sig-row" hidden>'
                + '<span class="bs-detail-sig-kicker">存档指纹</span>'
                + '<span class="slot-sig" id="bs-detail-sig"></span>'
                + '<span class="bs-detail-sig-line" id="bs-detail-sig-line"></span></div>'
                + '<div id="bs-detail-gear-wrap" hidden>'
                + '<div class="bs-inspector-section-label">携行装备</div>'
                + '<div class="save-detail-gear" id="bs-detail-gear"></div></div>'
                + '<div class="bs-switch-brief">'
                + '<div class="bs-inspector-section-label" style="margin-bottom:0">切换说明</div>'
                + '<div class="bs-switch-flow" id="bs-switch-flow"><span id="bs-switch-from"></span><span class="bs-switch-arrow">→</span><span id="bs-switch-to"></span></div>'
                + '<p class="bs-inspector-copy" id="bs-switch-copy"></p>'
                + '</div>'
                + '<details class="bs-tech-details"><summary>槽位技术信息</summary><p id="bs-detail-slot-key"></p></details>'
                + '</div>'
                + '<div class="bs-inspector-footer" id="bs-archive-footer"></div>';
            triggerInspectorSwap(key);
        }

        bindAvatar(inspector.querySelector('#bs-detail-avatar'), entry);
        inspector.querySelector('#bs-detail-name').textContent = entry.primaryName;
        var aliasEl = inspector.querySelector('#bs-detail-alias');
        aliasEl.textContent = entry.alias || '';
        aliasEl.hidden = !entry.alias;

        var progParts = [];
        if (entry.corrupt) progParts.push('档案需要修复');
        else if (!entry.hasRichProfile) progParts.push('基础档案投影');
        else {
            var p = formatProgressLabel(entry);
            if (p) progParts.push(p);
            if (entry.difficulty) progParts.push(entry.difficulty);
        }
        inspector.querySelector('#bs-detail-progress').textContent = progParts.join(' · ');

        var localStamp = formatLocalTime(entry.stamp);
        var histEl = inspector.querySelector('#bs-detail-history');
        histEl.textContent = localStamp ? ((entry.lastPlayed ? '最近游玩 ' : '最近保存 ') + localStamp) : '';
        histEl.hidden = !histEl.textContent;

        var flowEl = inspector.querySelector('#bs-switch-flow');
        var switchCopyEl = inspector.querySelector('#bs-switch-copy');
        flowEl.hidden = !!entry.isActive;
        if (entry.isActive) {
            switchCopyEl.textContent = '当前正在使用该角色。选择列表中其他角色档案即可保存并切换。';
        } else {
            inspector.querySelector('#bs-switch-from').textContent = (state && state.role) || '当前角色';
            inspector.querySelector('#bs-switch-to').textContent = entry.primaryName;
            switchCopyEl.textContent = '自动保存当前角色进度，经过场切换至该档案。两位角色的装备、技能与任务进度各自独立保留。';
        }
        inspector.querySelector('#bs-detail-slot-key').textContent = '槽位键：' + entry.slot + (entry.hasRichProfile ? '' : '（仅基础槽位元数据）');

        var gearWrap = inspector.querySelector('#bs-detail-gear-wrap');
        var gearBox = inspector.querySelector('#bs-detail-gear');
        var pieces = (gear && !entry.corrupt) ? gear.pieces(entry.appearance, false) : [];
        var gearKey = JSON.stringify([entry.slot, pieces]);
        if (gearKey !== lastArchiveDetailGearKey) {
            lastArchiveDetailGearKey = gearKey;
            if (gear) gear.release(gearBox);
            gearBox.textContent = '';
            pieces.forEach(function(piece) { gearBox.appendChild(gear.tile(piece, true)); });
        }
        gearWrap.hidden = !pieces.length;

        var footer = inspector.querySelector('#bs-archive-footer');
        footer.textContent = '';
        if (detail.blockReason) {
            var reason = document.createElement('p');
            reason.className = 'bs-block-reason';
            reason.textContent = detail.blockReason;
            footer.appendChild(reason);
        }
        if (detail.actions.jumpToPending && state && state.pendingRun) {
            var jBtn = document.createElement('button');
            jBtn.type = 'button';
            jBtn.className = 'term-btn secondary';
            jBtn.textContent = detail.actions.jumpToPending.label;
            jBtn.onclick = function() { executeAction(detail.actions.jumpToPending); };
            footer.appendChild(jBtn);
        }
        if (detail.actions.primary) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'term-btn primary';
            btn.dataset.actionCmd = 'switch';
            btn.disabled = !!detail.actions.primary.disabled;
            btn.textContent = (entry.isActive ? '' : '▸ ') + detail.actions.primary.label;
            btn.onclick = function() { executeAction(detail.actions.primary); };
            footer.appendChild(btn);
        }
    }

    // ── 隔离态：Lee 闯堂结算 & 历史直入 ───────────────────────────────────
    function renderLeeResult(lee) {
        var box = el('isolated');
        if (box.dataset.view !== 'lee-result') {
            box.dataset.view = 'lee-result';
            box.innerHTML = '<article class="bs-lee-card">'
                + '<div class="lee-result-seal" aria-hidden="true"></div>'
                + '<p class="lee-result-kicker"></p><h2 class="lee-result-outcome"></h2>'
                + '<p class="lee-result-description"></p><p class="lee-result-time"></p>'
                + '<p class="lee-result-save"></p>'
                + '<button type="button" class="term-btn primary" data-action="lee-return"></button>'
                + '</article>';
        }
        box.querySelector('.lee-result-seal').textContent = lee.seal;
        box.querySelector('.lee-result-kicker').textContent = lee.kicker;
        box.querySelector('.lee-result-outcome').textContent = lee.outcomeLabel;
        box.querySelector('.lee-result-description').textContent = lee.description;
        var timeEl = box.querySelector('.lee-result-time');
        timeEl.textContent = lee.timeLabel;
        timeEl.hidden = !lee.timeLabel;
        box.querySelector('.lee-result-save').textContent = lee.saveLabel;
        var btn = box.querySelector('[data-action="lee-return"]');
        btn.textContent = lee.actions.primary.label;
        btn.disabled = !!lee.actions.primary.disabled;
        btn.onclick = function() { executeAction(lee.actions.primary); };
    }

    function renderLeeTrial(trial) {
        var box = el('isolated');
        if (box.dataset.view !== 'lee-trial') {
            box.dataset.view = 'lee-trial';
            box.innerHTML = '<article class="bs-lee-card">'
                + '<div class="lee-result-seal" aria-hidden="true">闯堂</div>'
                + '<p class="lee-result-kicker">黑龙令 · 尘封往事</p><h2 class="lee-result-outcome"></h2>'
                + '<p class="lee-result-description"></p>'
                + '<p class="lee-result-save" data-trial-controls></p>'
                + '<button type="button" class="term-btn primary" data-action="trial"></button>'
                + '</article>';
        }
        box.querySelector('h2').textContent = trial.title;
        box.querySelector('.lee-result-description').textContent = trial.description;
        box.querySelector('[data-trial-controls]').textContent = trial.controls;
        var btn = box.querySelector('[data-action="trial"]');
        btn.textContent = trial.actions.primary.label;
        btn.disabled = !!trial.actions.primary.disabled;
        btn.onclick = function() { executeAction(trial.actions.primary); };
    }

    // ── Esc 分层退出与面板关闭 ────────────────────────────────────────────
    function close(transitionAccepted) {
        if (!host) return false;
        if (transitionAccepted === 'escape') {
            if (uiMode === 'reading' && reader && reader.isEditingPage()) {
                reader.cancelPageEdit(true);
                return false;
            }
            var esc = VM.resolveEscapeAction({
                hasModal: !!settleModalRunId,
                readerTocOpen: !!(reader && reader.isTocOpen()),
                readerSettingsOpen: !!(reader && reader.isSettingsOpen()),
                readerFocused: !!(reader && reader.isFocused()),
                mode: currentVm ? currentVm.mode : uiMode
            });
            if (esc === 'close-modal') { closeSettleModal(true); return false; }
            if (esc === 'close-reader-toc') { reader.closeToc(true); return false; }
            if (esc === 'close-reader-settings') { reader.closeSettings(); return false; }
            if (esc === 'exit-reader-focus') { reader.setFocus(false); return false; }
            if (esc === 'exit-reader') {
                refreshReadingProgress();
                uiMode = 'hub';
                userTab = 'books';
                render();
                return false;
            }
            if (esc === 'exit-original') {
                uiMode = 'hub';
                userTab = 'adventures';
                render();
                return false;
            }
        }
        if (transitionAccepted !== true && (!currentVm || !currentVm.canClose || settleModalRunId)) return false;
        if (Bridge.send({type:'panel', panel:'bookshelf', cmd:'close', panelInstanceId:instance}) === false) return false;
        if (uiMode === 'reading' && reader) reader.hide();
        Panels.close();
        return true;
    }

    function cleanup() {
        clearTimeout(pendingTimer);
        pendingTimer = 0;
        clearTimeout(returnPoll);
        returnPoll = 0;
        returning = false;
        returnRequested = false;
        transition = null;
        resetTransitionAck();
        settleModalRunId = '';
        settleModalTitle = '';
        settleModalReturnFocus = null;
        generation++;
        Bridge.off('bookshelf_transition', receiveTransition);
        Bridge.off('bookshelf_transition_complete', completeTransition);
        document.removeEventListener('visibilitychange', acknowledgeTransition);
        window.removeEventListener('bookshelf-pm19-ready', onPm19Ready);
        stopArchiveObserver();
        if (window.BootstrapAppearance) {
            mountedPortraits.forEach(function(node) { window.BootstrapAppearance.releasePortrait(node); });
            mountedPortraits.clear();
        }
        if (host && window.BootstrapSaveEquipment && typeof window.BootstrapSaveEquipment.disconnect === 'function') {
            window.BootstrapSaveEquipment.disconnect(host);
        }
        if (mux) mux.destroy();
        if (scale) scale.detach();
        if (catalogRequest) catalogRequest.abort();
        catalogRequest = null;
        if (reader) reader.destroy();
        reader = null;
        if (original) original.destroy();
        original = null;
        if (originalMux) originalMux.destroy();
        originalMux = null;
        host = mux = scale = state = currentVm = null;
        recovery = '';
        errorMessage = '';
        busy = false;
        lastInspectorKey = '';
        lastArchiveListKey = '';
        lastArchiveDetailGearKey = '';
        if (shell) shell.textContent = '';
    }

    Panels.register('bookshelf', {
        create: create,
        onOpen: onOpen,
        onRebind: function(element, data) {
            var unresolvedToken = recovery;
            cleanup();
            onOpen(element, data, unresolvedToken);
        },
        onClose: cleanup,
        onRequestClose: close,
        onForceClose: cleanup
    });
})();
