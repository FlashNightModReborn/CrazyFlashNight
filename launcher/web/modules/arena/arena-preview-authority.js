/**
 * arena-preview-authority.js — Host 冻结计划的请求、隔离与展示投影。
 * 自动阵容/角色/合法性由 ArenaAuthoritySession 决策；Web 不读取采样目录或构造 roster。
 * 纯佣兵仍由 AS2 抽取，Host 以同一 calibratedRosterId 绑定其预览与入场。
 */
(function() {
    'use strict';

    if (typeof window === 'undefined' || !window.ArenaCore) {
        throw new Error('arena/arena-preview-authority.js 需要先加载 arena/arena-core.js');
    }
    var S = ArenaCore.state;

    function sendCustomRequest(cmd, payload, cb) {
        var reqId = 'arena_custom_' + (++S._reqSeq) + '_' + S._session;
        S._pendingReq[reqId] = function(data) {
            if (typeof cb === 'function') cb(data || {});
        };
        payload = payload || {};
        payload.type = 'panel';
        payload.panel = 'arena';
        payload.cmd = cmd;
        payload.callId = reqId;
        Bridge.send(payload);
    }

    // Automatic and custom_pve both use cmd=enter. Keep one write lifecycle:
    // reads/close may retire the projection, but cannot forget an unresolved write.
    function sendEnterRequest(payload, options) {
        if (S._busy || S._enterRequest || S._enterUnknown) return false;
        options = options || {};
        var reqId = 'arena_ent_' + (++S._reqSeq) + '_' + S._session;
        var enterSession = S._session;
        function refresh() {
            if (enterSession === S._session && typeof options.onStateChange === 'function') options.onStateChange();
        }
        function markUnknown() {
            S._enterUnknown = true;
            S._busy = true;
            if (enterSession !== S._session) return;
            refresh();
            if (S._shell) S._shell.setStatus('结果待确认', Workbench.WorkbenchState.PENDING);
            ArenaCore.showToast(ArenaCore.errorMessage('arena_enter_unknown'), 'warning', {
                silent: true, code: 'arena_enter_unknown', verb: '发起挑战'
            });
        }
        var enterTimer = setTimeout(function() {
            if (!S._enterRequest || S._enterRequest.callId !== reqId) return;
            markUnknown();
        }, 12000);
        var onEnter = function(data) {
            if (!S._enterRequest || S._enterRequest.callId !== reqId) return;
            clearTimeout(enterTimer);
            if (!data || typeof data.success !== 'boolean' || data.requiresReconcile
                    || data.error === 'arena_enter_unknown' || data.error === 'arena_enter_pending'
                    || (data.success && data.closePanel !== true)
                    || (data.success === false && (typeof data.error !== 'string' || !data.error.trim()))) {
                S._pendingReq[reqId] = onEnter;
                markUnknown();
                return;
            }
            S._enterRequest = null;
            S._enterUnknown = false;
            S._busy = false;
            // Exact terminal proof resolves only its write after UI retirement.
            // It cannot close a replacement arena instance or a different panel.
            if (enterSession !== S._session) {
                if (typeof Panels.getActive === 'function' && Panels.getActive() === 'arena') requestSnapshot();
                return;
            }
            refresh();
            if (S._shell) S._shell.setStatus('就绪', Workbench.WorkbenchState.IDLE);
            if (typeof options.onTerminal === 'function') options.onTerminal(data);
            if (data.success) ArenaShell.requestClose({ dismissReturnStack: true });
        };
        S._busy = true;
        S._enterUnknown = false;
        S._enterRequest = { callId: reqId, session: enterSession, callback: onEnter };
        S._pendingReq[reqId] = onEnter;
        refresh();
        if (S._shell) S._shell.setStatus('提交中', Workbench.WorkbenchState.PENDING);
        var message = Object.assign({}, payload, { type: 'panel', panel: 'arena', cmd: 'enter', callId: reqId });
        try {
            if (Bridge.send(message) === false) markUnknown();
        } catch (error) {
            markUnknown();
        }
        return reqId;
    }

    function requestSnapshot() {
        var reqId = 'arena_snap_' + (++S._reqSeq) + '_' + S._session;
        var session = S._session;
        S._snapshotRequest = reqId;
        S._pendingReq[reqId] = function(data) {
            // 在写任何 UI 状态前隔离旧会话、旧批次的回包。
            if (session !== S._session || S._snapshotRequest !== reqId) return;
            if (!data || !data.success || !data.snapshot) {
                if (data && (data.requiresReconcile || data.error === 'arena_enter_unknown'
                        || data.error === 'arena_enter_pending')) {
                    S._enterUnknown = true;
                    S._busy = true;
                }
                if (S._shell) S._shell.setStatus('读取失败', Workbench.WorkbenchState.ERROR,
                    data && data.error ? { code: data.error, domain: 'arena' } : undefined);
                ArenaChallengeBrowser.updateCardStates();
                return;
            }
            S._snapshot = data.snapshot;
            setKnownEnemies(S._snapshot.knownEnemies);
            if (S._activeMode !== 'custom') {
                ArenaChallengeBrowser.rebuildForMode(ArenaShell.modeAvailable(S._activeMode) ? S._activeMode : 'standard');
            }
            ArenaShell.refreshModeTabs();
            ArenaChallengeBrowser.updateMoneyDisplay(S._snapshot.money);
            ArenaChallengeBrowser.updateCardStates();
            if (S._shell && !S._enterUnknown) S._shell.setStatus('就绪', Workbench.WorkbenchState.READY);
            if (!S._enterUnknown) batchRequestPreview();
        };
        Bridge.send({ type: 'panel', panel: 'arena', cmd: 'snapshot', callId: reqId });
    }

    function batchRequestPreview() {
        if (S._activeMode === 'custom') {
            ArenaCustomEditor.refreshCustomMatchCard();
            return;
        }
        for (var i = 0; i < S._activeCards.length; i++) requestPreviewForCard(i);
    }

    function previewFailed(cardIdx, error) {
        delete S._previewCache[cardIdx];
        delete S._previewPlan[cardIdx];
        S._previewError[cardIdx] = ArenaCore.errorMessage(error, '抽取失败，请重新获取阵容。');
        ArenaChallengeBrowser.renderCardSummary(cardIdx);
        ArenaChallengeBrowser.updateCardStates();
        if (S._selectedCardIdx === cardIdx) {
            S._previewOpponents = null;
            S._detailOpponentsEl.innerHTML = '<div class="arena-opponents-error">'
                + ArenaCore.escapeHtml(S._previewError[cardIdx]) + '</div>';
        }
    }

    function requestPreviewForCard(cardIdx) {
        if (S._enterUnknown || S._enterRequest || S._previewPending[cardIdx] !== undefined) return;
        var card = S._activeCards[cardIdx];
        if (!card || card.isCustom) return;
        // generation 使用面板存活期间的单调请求序列；切模式清 cardIdx 缓存不会复用旧世代。
        var generation = ++S._reqSeq;
        var reqId = 'arena_prev_' + generation + '_' + S._session;
        var isolate = { reqId: reqId, session: S._session, mode: S._activeMode,
            cardKey: ArenaChallengeBrowser.stableCardKey(card), gen: generation };
        S._previewGen[cardIdx] = generation;
        S._previewPending[cardIdx] = isolate;
        delete S._previewError[cardIdx];
        delete S._previewCache[cardIdx];
        delete S._previewPlan[cardIdx];
        var sumEl = document.getElementById('arena-opp-summary-' + cardIdx);
        if (sumEl) {
            sumEl.className = 'arena-card-opponents arena-card-opponents-loading';
            sumEl.textContent = '抽取中…';
            sumEl.onclick = null;
        }

        S._pendingReq[reqId] = function(data) {
            var cur = S._previewPending[cardIdx];
            var liveCard = S._activeCards[cardIdx];
            if (!cur || cur.reqId !== reqId || cur.gen !== generation || S._session !== isolate.session
                    || S._activeMode !== isolate.mode || !liveCard
                    || ArenaChallengeBrowser.stableCardKey(liveCard) !== isolate.cardKey) return;
            delete S._previewPending[cardIdx];
            if (!data || !data.success) {
                previewFailed(cardIdx, data && data.error);
                return;
            }
            if (!Array.isArray(data.opponents) || !data.opponents.length
                    || typeof data.calibratedRosterId !== 'string' || !data.calibratedRosterId
                    || data.generation !== generation) {
                previewFailed(cardIdx, 'stale_preview');
                return;
            }
            // 只增强肖像展示；不改成员身份、数量、顺序、参数或提交内容。
            var opponents = data.opponents.map(function(opponent) {
                var projected = Object.assign({}, opponent);
                return hydrateCatalogDressupOpponent(projected, projected);
            });
            S._previewPlan[cardIdx] = { calibratedRosterId: data.calibratedRosterId,
                generation: generation, kind: data.kind || 'merc',
                faction: data.faction || '', source: data.source || '', equivalentCount: data.equivalentCount };
            S._previewCache[cardIdx] = opponents;
            markCardMonster(cardIdx, data.kind === 'monster' || data.kind === 'mixed' ? data.faction : null);
            ArenaChallengeBrowser.renderCardSummary(cardIdx);
            ArenaChallengeBrowser.updateCardStates();
            if (S._selectedCardIdx === cardIdx) {
                S._previewOpponents = opponents;
                ArenaChallengeBrowser.renderDetailMeta(liveCard, opponents);
                ArenaChallengeBrowser.renderOpponents(opponents);
            }
        };
        Bridge.send({ type: 'panel', panel: 'arena', cmd: 'preview', callId: reqId,
            cardIndex: (card.mode === 'standard' || card.mode === 'hidden') && typeof card.previewIndex === 'number'
                ? card.previewIndex : cardIdx,
            cardId: card.id, generation: generation });
    }

    function normalizeLegacyMercGender(value) {
        value = value === undefined || value === null ? '' : String(value);
        return value === '男' || value === '主角-男' || value === '1' ? '男' : '女';
    }

    function cloneEquipment(equipment) {
        var out = {};
        equipment = equipment && typeof equipment === 'object' ? equipment : {};
        Object.keys(equipment).forEach(function(slot) {
            if (equipment[slot] !== undefined && equipment[slot] !== null && String(equipment[slot]).trim()) {
                out[slot] = String(equipment[slot]);
            }
        });
        return out;
    }

    function catalogDressupActor(unit) {
        var catalog = window.ArenaUnitCatalog && window.ArenaUnitCatalog.units;
        if (!catalog || !unit) return null;
        for (var i = 0; i < catalog.length; i++) {
            var candidate = catalog[i];
            if (!candidate || String(candidate.type || '') !== String(unit.type || '')) continue;
            var portrait = candidate.portrait;
            if (!portrait || portrait.kind !== 'dressup' || !portrait.actor) return null;
            var actor = portrait.actor;
            var gender = normalizeLegacyMercGender(actor.gender);
            return { gender: gender,
                face: actor.face == null ? (gender === '女' ? '女变装-基本脸型' : '男变装-基本脸型') : String(actor.face),
                hair: actor.hair == null ? '' : String(actor.hair), equipment: cloneEquipment(actor.equipment) };
        }
        return null;
    }

    function hydrateCatalogDressupOpponent(opponent, sourceUnit) {
        if (!opponent || opponent.rosterKind !== 'humanoid' || opponent.portraitKind === 'dressup') return opponent;
        var actor = catalogDressupActor(sourceUnit);
        if (!actor) return opponent;
        opponent.portraitKind = 'dressup';
        opponent.portrait = { kind: 'dressup', actor: actor };
        opponent.gender = actor.gender;
        opponent.face = actor.face;
        opponent.hair = actor.hair;
        opponent.equipment = cloneEquipment(actor.equipment);
        return opponent;
    }

    // 仅供界面调试摘要计数；解锁资格由 Host 决策，Web 不据此采样或改写计划。
    function setKnownEnemies(list) {
        S._knownEnemyCount = new Set((list || []).filter(function(value) { return !!value; })).size;
    }

    function rosterDisplaySpritename(unit) {
        var sprite = String(unit && unit.spritename || '');
        if ((unit && unit.humanoid === true || /主角/.test(sprite)) && (sprite === '主角-男' || sprite === '主角-女')) {
            var gender = String(unit && unit.gender || '').trim();
            if (gender === '女') return '主角-女';
            if (gender === '男') return '主角-男';
        }
        return sprite.replace(/^敌人-/, '');
    }

    function markCardMonster(cardIdx, faction) {
        var cardEl = S._cardEls[cardIdx];
        if (!cardEl) return;
        var card = S._activeCards[cardIdx];
        var isFallen = !!(card && card.isFallen);
        cardEl.classList.toggle('arena-card-monster', !!faction || isFallen);
        if (card && (card.isHiddenChallenge || isFallen)) return;
        var capEl = cardEl.querySelector('.arena-card-opponents-cap');
        if (capEl) capEl.textContent = faction ? '⚠ ' + faction : '对手阵容';
    }

    window.ArenaPreviewAuthority = {
        sendCustomRequest: sendCustomRequest,
        sendEnterRequest: sendEnterRequest,
        requestSnapshot: requestSnapshot,
        batchRequestPreview: batchRequestPreview,
        requestPreviewForCard: requestPreviewForCard,
        setKnownEnemies: setKnownEnemies,
        rosterDisplaySpritename: rosterDisplaySpritename
    };
})();
