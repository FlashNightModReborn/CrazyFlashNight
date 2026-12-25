/**
 * arena-challenge-browser.js — 竞技场面板 P4 工程拆分 · 挑战浏览器：三模式卡片目录 / 选中与决策栏 / 重抽 / enter / 对手渲染 / tooltip。
 *
 * 本文件由 modules/arena-panel.js 单文件 IIFE 机械拆分而来（纯移动：行为 / 协议 payload /
 * DOM id·class 契约 / QA 断言不变）。转换规则：原顶层 `var _x` 状态 → ArenaCore.state._x（本文件内
 * 以 `S._x` 访问）；跨模块函数/常量引用 → `模块全局.名字`。加载顺序由 panels-lazy-registry 的
 * arena 注册项与 arena/dev/harness.html script 区固定（与本文件守卫一致）。
 * 依赖守卫：通用 EnemyPortraits / MercPortraits + arena/arena-core.js。
 */
(function() {
    'use strict';

    if (typeof window === 'undefined' || !window.ArenaCore || !window.EnemyPortraits || !window.MercPortraits) {
        throw new Error('arena/arena-challenge-browser.js 需要先加载 EnemyPortraits、MercPortraits 与 arena/arena-core.js');
    }

    var S = ArenaCore.state; // 共享状态（原顶层 var _x）

    // 语义音效命令式入口（契约 §8）：仅本地拦截 / 权威结果路径使用，静态元素走 data-audio-cue
    function cue(name) {
        var A = window.BootstrapAudio;
        if (A && typeof A.cue === 'function') A.cue(name);
    }

    function browseTooltipScope() {
        if (S._browseTooltipScope && !S._browseTooltipScope.disposed) return S._browseTooltipScope;
        S._browseTooltipScope = (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.createScope)
            ? PanelTooltip.createScope('arena-challenge-browser', {profile:'dense-inspect'}) : null;
        return S._browseTooltipScope;
    }

    function releaseBrowseTooltips(root) {
        var scope = S._browseTooltipScope && !S._browseTooltipScope.disposed
            ? S._browseTooltipScope : null;
        if (scope && scope.releaseTree && root) scope.releaseTree(root);
    }

    function disposeTooltips() {
        if (S._oppFocusTimer) { clearTimeout(S._oppFocusTimer); S._oppFocusTimer = 0; }
        if (S._browseTooltipScope) S._browseTooltipScope.dispose();
        S._browseTooltipScope = null;
    }


    // ════════════════════════════════════════════════════════════════════════════
    // P5：标准/隐藏/势力卡都来自 C# snapshot.arenaAuthority。
    // Web 只消费角色与冻结阵容投影，提交 cardId + calibratedRosterId + generation。
    // ════════════════════════════════════════════════════════════════════════════
    var CUSTOM_MATCH_CARD = {
        id: 'custom-match-p1',
        index: 0,
        name: '定制死亡竞赛',
        isCustom: true,
        opponentCount: 0,
        levelMin: 1,
        levelMax: 60,
        deposit: 0,
        reward: 0,
        expr: ''
    };


    function simpleView(key, kind, slots, root, renderer) {
        return {
            instanceKey: key,
            instancePolicy: 'singletonByBinding',
            viewKind: kind,
            allowedSlots: slots,
            mount: function(container) { container.appendChild(root); },
            unmount: function() { if (root.parentNode) root.parentNode.removeChild(root); },
            render: renderer
        };
    }

    // 左右栏视图：左 = 模式内卡目录（控件条 + 可滚网格）；右 = 选中挑战 preview + CommitBar。
    function buildBrowseViews() {
        S._catalogRoot = document.createElement('div');
        S._catalogRoot.className = 'workbench-view arena-catalog';
        var controls = document.createElement('div');
        controls.className = 'arena-catalog-controls';
        // 目录级操作只剩「全部重抽」；「换一批」作用对象是右栏选中卡，迁右栏决策头（控件归位）
        var catalogHint = document.createElement('span');
        catalogHint.className = 'arena-catalog-hint';
        catalogHint.textContent = '左选悬赏合约，右栏核对阵容与押金后签字';
        S._catalogHintEl = catalogHint;
        controls.appendChild(catalogHint);

        S._factionFilterEl = document.createElement('input');
        S._factionFilterEl.type = 'search';
        S._factionFilterEl.id = 'arena-faction-filter';
        S._factionFilterEl.className = 'arena-faction-filter';
        S._factionFilterEl.placeholder = '筛选势力…';
        S._factionFilterEl.setAttribute('aria-label', '筛选势力');
        S._factionFilterEl.spellcheck = false;
        S._factionFilterEl.hidden = true;
        S._factionFilterEl.addEventListener('input', onFactionFilterInput);
        controls.appendChild(S._factionFilterEl);

        S._factionSortBtn = document.createElement('button');
        S._factionSortBtn.type = 'button';
        S._factionSortBtn.id = 'arena-faction-sort';
        S._factionSortBtn.className = 'arena-faction-sort';
        S._factionSortBtn.textContent = '按等级';
        S._factionSortBtn.title = '在按挑战等级与按奖金排序间切换';
        S._factionSortBtn.setAttribute('data-audio-cue', 'select');
        S._factionSortBtn.hidden = true;
        S._factionSortBtn.addEventListener('click', onFactionSortToggle);
        controls.appendChild(S._factionSortBtn);

        S._rerollAllBtn = document.createElement('button');
        S._rerollAllBtn.type = 'button';
        S._rerollAllBtn.id = 'arena-reroll-all';
        S._rerollAllBtn.className = 'arena-reroll-all';
        S._rerollAllBtn.textContent = '↻ 全部重抽';
        S._rerollAllBtn.title = '重新抽取当前模式全部卡片与对手';
        S._rerollAllBtn.setAttribute('data-audio-cue', 'toggle');
        S._rerollAllBtn.addEventListener('click', onRerollAll);
        controls.appendChild(S._rerollAllBtn);
        S._catalogRoot.appendChild(controls);

        S._catalogBodyEl = document.createElement('div');
        S._catalogBodyEl.className = 'arena-catalog-body';
        S._catalogRoot.appendChild(S._catalogBodyEl);

        S._bloodProgressEl = document.createElement('div');
        S._bloodProgressEl.id = 'arena-blood-progress';
        S._bloodProgressEl.className = 'arena-blood-progress';
        S._bloodProgressEl.hidden = true;
        S._bloodProgressEl.addEventListener('click', onBloodProgressClick);
        S._catalogBodyEl.appendChild(S._bloodProgressEl);

        S._catalogGridEl = document.createElement('div');
        S._catalogGridEl.className = 'arena-grid';
        S._catalogGridEl.id = 'arena-grid';
        S._catalogGridEl.setAttribute('role', 'listbox');
        S._catalogGridEl.setAttribute('aria-label', '挑战目录');
        S._catalogGridEl.addEventListener('keydown', onGridKeydown);
        S._catalogBodyEl.appendChild(S._catalogGridEl);
        S._density.register(S._catalogGridEl);

        S._decisionRoot = document.createElement('div');
        S._decisionRoot.className = 'workbench-view arena-decision';
        var head = document.createElement('div');
        head.className = 'arena-decision-head';
        head.innerHTML =
            '<div class="arena-detail-title-block">' +
                '<h2 class="arena-detail-title" id="arena-detail-title">--</h2>' +
                '<div class="arena-detail-meta" id="arena-detail-meta"></div>' +
            '</div>';
        S._decisionRoot.appendChild(head);
        S._detailTitleEl = head.querySelector('#arena-detail-title');
        S._detailMetaEl = head.querySelector('#arena-detail-meta');
        // 「换一批」重抽当前选中卡的对手：作用域在右栏决策面，与预览同处决策头
        S._rollOneBtn = document.createElement('button');
        S._rollOneBtn.type = 'button';
        S._rollOneBtn.id = 'arena-roll-one';
        S._rollOneBtn.className = 'arena-detail-roll';
        S._rollOneBtn.textContent = '↻ 换一批';
        S._rollOneBtn.title = '重新抽取选中挑战的对手（免费）';
        S._rollOneBtn.setAttribute('data-audio-cue', 'toggle');
        S._rollOneBtn.disabled = true;
        S._rollOneBtn.addEventListener('click', onRollAgain);
        head.appendChild(S._rollOneBtn);

        S._detailTabsEl = document.createElement('div');
        S._detailTabsEl.className = 'arena-detail-tabs';
        S._detailTabsEl.id = 'arena-detail-tabs';
        S._detailTabsEl.setAttribute('role', 'tablist');
        S._detailTabsEl.setAttribute('aria-label', '阵容视图');
        S._detailTabsEl.innerHTML =
            '<button type="button" id="arena-tab-formation" class="arena-detail-tab arena-detail-tab-active"' +
                ' role="tab" data-detail-tab="formation" aria-selected="true" aria-controls="arena-formation-stage"' +
                ' data-audio-cue="select">团队站位</button>' +
            '<button type="button" id="arena-tab-details" class="arena-detail-tab"' +
                ' role="tab" data-detail-tab="details" aria-selected="false" aria-controls="arena-opponents"' +
                ' data-audio-cue="select">阵容详情</button>';
        S._detailTabsEl.addEventListener('click', onDetailTabClick);
        S._decisionRoot.appendChild(S._detailTabsEl);

        S._detailFormationEl = document.createElement('div');
        S._detailFormationEl.className = 'arena-formation-stage';
        S._detailFormationEl.id = 'arena-formation-stage';
        S._detailFormationEl.setAttribute('role', 'tabpanel');
        S._detailFormationEl.setAttribute('aria-labelledby', 'arena-tab-formation');
        S._decisionRoot.appendChild(S._detailFormationEl);

        S._detailOpponentsEl = document.createElement('div');
        S._detailOpponentsEl.className = 'arena-opponents';
        S._detailOpponentsEl.id = 'arena-opponents';
        S._detailOpponentsEl.setAttribute('role', 'tabpanel');
        S._detailOpponentsEl.setAttribute('aria-labelledby', 'arena-tab-details');
        // 可聚焦纵向滚动区：右栏 preview 内容超出时键盘可达（壳级 data-scroll-region focus 环）
        S._detailOpponentsEl.setAttribute('data-scroll-region', '');
        S._detailOpponentsEl.setAttribute('tabindex', '0');
        S._decisionRoot.appendChild(S._detailOpponentsEl);
        S._commitBar = new WorkbenchComponents.CommitBar({
            label: '签下生死状',
            status: '选择左侧合约后签字',
            disabled: true,
            onCommit: commitSelectedChallenge
        });
        // 复用原 detail 确认键的战术橙 CTA 视觉（arena.css 同各类名规则）
        S._commitBar.primaryButton.classList.add('arena-detail-confirm');
        S._commitBar.primaryButton.setAttribute('data-audio-cue', 'activate');
        S._commitBar.mount(S._decisionRoot);

        S._browseL = simpleView('arena:catalog', 'catalog', ['L'], S._catalogRoot, function() {});
        S._browseR = simpleView('arena:decision', 'detail', ['R'], S._decisionRoot, function() {});
        renderDecisionEmpty();
    }

    function recommendedStandardCardIdx(cards) {
        var playerLevel = (S._snapshot && S._snapshot.playerLevel != null) ? Number(S._snapshot.playerLevel) : NaN;
        if (isNaN(playerLevel) || !cards || !cards.length) return -1;
        var lastPublic = -1;
        for (var i = 0; i < cards.length; i++) {
            var c = cards[i];
            if (!c || c.isCustom || c.isFallen || c.isHiddenChallenge) continue;
            lastPublic = i;
            if (playerLevel >= Number(c.levelMin) && playerLevel <= Number(c.levelMax)) return i;
        }
        return lastPublic;
    }

    function buildCards() {
        var gridEl = S._catalogGridEl;
        gridEl.innerHTML = '';
        S._cardEls = [];
        // 卡片多于单屏（>8）→ 切顶部对齐的滚动布局；否则铺满单屏。
        gridEl.classList.toggle('arena-grid-scroll', S._activeCards.length > 8);
        if (S._customGridEl) S._customGridEl.innerHTML = '';
        var recIdx = (S._activeMode === 'standard') ? recommendedStandardCardIdx(S._activeCards) : -1;
        var previousBloodSection = '';

        for (var i = 0; i < S._activeCards.length; i++) {
            var card = S._activeCards[i];
            if (S._activeMode === 'standard') {
                var bloodSection = card.bloodSection || (card.mode === 'hidden' ? 'hidden' : String(card.progressTier));
                if (bloodSection !== previousBloodSection) {
                    gridEl.appendChild(bloodSection === 'hidden'
                        ? buildHiddenTierSeparator(S._activeCards)
                        : buildBloodTierSeparator(card.progressTier));
                    previousBloodSection = bloodSection;
                }
            }
            var diff = ArenaCore.difficultyOf(card);
            if (card.isCustom) {
                var customCardEl = buildCustomMatchCard(i, card, diff);
                if (S._customGridEl) S._customGridEl.appendChild(customCardEl);
                S._cardEls.push(customCardEl);
                continue;
            }
            var isFallen = !!card.isFallen;
            var isEscalation = !!card.isEscalation;
            var isHidden = !!card.isHiddenChallenge;
            var isRecommended = (i === recIdx);
            var cardEl = document.createElement('div');
            // d{1..6} 类驱动 --d-color 难度热度（CSS .arena-card-d* → 顶部色条 + 难度标签色）。
            // 堕落卡与爬升卡同源保留 arena-card-monster，爬升另加 arena-card-escalation 分化烈焰金视觉。
            cardEl.className = 'arena-card arena-card-d' + diff.tier +
                (isFallen ? ' arena-card-monster' : '') +
                (isEscalation ? ' arena-card-escalation' : '') +
                (isHidden ? ' arena-card-hidden' : '') +
                (isRecommended ? ' arena-card-recommended' : '') +
                (i === S._selectedCardIdx ? ' arena-card-selected' : '');
            cardEl.dataset.index = i;
            if (isHidden) {
                cardEl.dataset.bloodTier = 'hidden';
            } else if (Number(card.progressTier) > 0 && isFinite(Number(card.progressTier))) {
                cardEl.dataset.bloodTier = String(Math.floor(Number(card.progressTier)));
            }
            if (S._activeMode === 'standard') {
                cardEl.dataset.bloodSection = card.bloodSection || (isHidden ? 'hidden' : String(card.progressTier));
                cardEl.dataset.bloodEligible = card.grantsBloodWin ? '1' : '0';
            }
            // P2（P0 裁决 2）：卡片 = 纯选中语义。click 选中、方向键移动选择、
            // 已选中卡 Enter/Space 触发与右栏 CommitBar 同一 commit handler；卡面不再承载按钮。
            cardEl.setAttribute('tabindex', '0');
            cardEl.setAttribute('role', 'option');
            cardEl.setAttribute('aria-selected', i === S._selectedCardIdx ? 'true' : 'false');
            // 标准卡 rank = 段位号；堕落/爬升卡 rank = 势力名（卡片身份）+ 阵容 cap 改「麾下阵容」
            var rankText = isFallen ? card.faction : (isHidden ? card.hiddenLabel : ('段位 ' + card.index));
            var rankHtml = isFallen
                ? '<span class="arena-card-rank arena-card-rank-faction">' + ArenaCore.escapeHtml(card.faction) + '</span>'
                : '<span class="arena-card-rank">' + ArenaCore.escapeHtml(isHidden ? card.hiddenLabel : ('段位 ' + card.index)) + '</span>';
            var recBadgeHtml = isRecommended ? '<span class="arena-card-rec-tag">推荐</span>' : '';
            var oppCapText = isHidden ? '配置保密' : (isFallen ? '麾下阵容' : '对手阵容');
            var diffText = isEscalation
                ? ('最高 ' + (card.maxWaves || 10) + ' 波')
                : (isHidden ? ('机密 · ×' + card.economyMultiplier) : diff.label);
            var opponentText = isHidden ? '？？' : ('×' + card.opponentCount);
            var levelText = isHidden ? '？？' : (card.levelMin + '–' + card.levelMax);
            var prizeLabel = isEscalation ? '单波奖金' : '奖金';
            var perWaveHtml = isEscalation ? '<span class="arena-prize-perwave">/波</span>' : '';
            var extraMeta = isHidden
                ? '<span class="arena-prize-mult">收益 ×' + card.economyMultiplier + '</span>'
                : '';
            cardEl.setAttribute('aria-label', rankText + '，' + diffText
                + '，押金 ' + ArenaCore.formatMoney(card.deposit) + '，' + prizeLabel + ' ' + ArenaCore.formatMoney(card.reward)
                + '，回车选中并预览');
            cardEl.innerHTML =
                '<div class="arena-card-frame"></div>' +
                '<div class="arena-card-header">' +
                    rankHtml +
                    recBadgeHtml +
                    '<span class="arena-card-icon">⚔</span>' +
                    '<span class="arena-card-diff">' + ArenaCore.escapeHtml(diffText) + '</span>' +
                '</div>' +
                '<div class="arena-card-body">' +
                    '<div class="arena-card-overview">' +
                        '<div class="arena-card-portrait' + (isHidden ? ' arena-card-portrait-hidden' : ' arena-card-portrait-loading') + '"' +
                                ' data-arena-card-portrait="' + i + '" aria-hidden="true">' +
                            '<span class="arena-card-portrait-seal">' + (isHidden ? '◆' : '⚔') + '</span>' +
                        '</div>' +
                        '<div class="arena-card-economy">' +
                            '<div class="arena-card-stats">' +
                                '<div class="arena-stat">' +
                                    '<span class="arena-stat-label">对手</span>' +
                                    '<span class="arena-stat-value">' + opponentText + '</span>' +
                                '</div>' +
                                '<div class="arena-stat">' +
                                    '<span class="arena-stat-label">等级</span>' +
                                    '<span class="arena-stat-value">' + levelText + '</span>' +
                                '</div>' +
                            '</div>' +
                            // 奖金主视觉（金色大字）/ 押金次视觉，回应"押注挑战"的风险-回报心智模型
                            '<div class="arena-card-prize">' +
                                '<div class="arena-prize-main">' +
                                    '<span class="arena-prize-label">' + prizeLabel + '</span>' +
                                    '<span class="arena-prize-value">' + ArenaCore.formatMoney(card.reward) + '</span>' +
                                    perWaveHtml +
                                    extraMeta +
                                '</div>' +
                                '<div class="arena-prize-deposit">押金 ' + ArenaCore.formatMoney(card.deposit) + '</div>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                    // 对手摘要 row：snapshot 回包后 batchRequestPreview 触发全卡并发抽签，
                    // 单卡回包后 renderCardSummary(cardIdx) 写入下方 span。
                    '<div class="arena-card-opponents-row">' +
                        '<span class="arena-card-opponents-cap">' + oppCapText + '</span>' +
                        '<span class="arena-card-opponents arena-card-opponents-loading" id="arena-opp-summary-' + i + '">抽取中…</span>' +
                    '</div>' +
                '</div>';

            cardEl.addEventListener('click', onCardSelect);
            cardEl.addEventListener('dblclick', onCardDblClick);
            gridEl.appendChild(cardEl);
            S._cardEls.push(cardEl);
        }
        applyFactionCatalogFilterSort();
    }

    function buildCustomMatchCard(index, card, diff) {
        var cardEl = document.createElement('div');
        cardEl.className = 'arena-card arena-card-custom';
        cardEl.dataset.index = index;
        cardEl.innerHTML =
            '<div class="arena-card-frame"></div>' +
            '<div class="arena-card-header">' +
                '<span class="arena-card-rank">定制赛</span>' +
                '<span class="arena-card-icon">⚔</span>' +
                '<span class="arena-card-diff">自选</span>' +
            '</div>' +
            '<div class="arena-card-body arena-custom-body">' +
                '<div class="arena-custom-title-row">' +
                    '<div>' +
                        '<div class="arena-custom-title">定制死亡竞赛</div>' +
                        '<div class="arena-custom-subtitle">怪物 vs 怪物 · 后台单局 · 无掉落无经验</div>' +
                    '</div>' +
                    '<span class="arena-opp-monster-tag">无掉落 / 无经验</span>' +
                '</div>' +
                '<div class="arena-custom-layout">' +
                    '<div class="arena-custom-playbook">' +
                        '<div class="arena-custom-section-title">当前对阵</div>' +
                        '<div class="arena-custom-summary" id="arena-custom-summary"></div>' +
                        '<div class="arena-custom-rulebar">' +
                            '<span id="arena-custom-case">--</span>' +
                            '<span id="arena-custom-status">状态：未委托</span>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                // P3：确认条 = 摘要体（随 render 重建）+ 持久动作脚（共享 CommitBar 承载主 CTA
                // 状态投影：busy/disabled/error；start 点击归 CommitBar.onCommit 单一持有）
                '<div class="arena-custom-confirm" id="arena-custom-confirm" hidden>' +
                    '<div class="arena-custom-confirm-body" id="arena-custom-confirm-body"></div>' +
                    '<div class="arena-custom-confirm-actions" id="arena-custom-confirm-actions"></div>' +
                '</div>' +
            '</div>' +
            '<div class="arena-card-actions arena-custom-footer">' +
                '<div class="arena-custom-fee">' +
                    '<span class="arena-prize-label">估算场地费</span>' +
                    '<span class="arena-prize-value" id="arena-custom-fee">--</span>' +
                '</div>' +
                '<button class="arena-custom-btn arena-custom-abort" type="button" data-audio-cue="back">中止</button>' +
                '<button class="arena-custom-btn arena-custom-edit" type="button" data-custom-action="edit" data-audio-cue="navigate">编辑配置</button>' +
                // 检查并确认 = 本地可拒绝动作（契约 §5.2）：不挂声明式 cue，由 onCustomGenerate 按结果播 activate/illegal
                '<button class="arena-card-btn-enter arena-custom-generate" type="button">检查并确认</button>' +
            '</div>';

        // 卡片随 buildCards 重建：先销毁上一张卡的 CommitBar（listener 生命周期对齐卡片）
        if (S._customConfirmBar) { S._customConfirmBar.destroy(); S._customConfirmBar = null; }
        var confirmActionsEl = cardEl.querySelector('#arena-custom-confirm-actions');
        if (confirmActionsEl && typeof WorkbenchComponents !== 'undefined' && WorkbenchComponents.CommitBar) {
            var confirmCancelBtn = document.createElement('button');
            confirmCancelBtn.className = 'arena-custom-btn';
            confirmCancelBtn.type = 'button';
            confirmCancelBtn.textContent = '返回编辑';
            confirmCancelBtn.setAttribute('data-custom-confirm-action', 'cancel');
            confirmCancelBtn.setAttribute('data-audio-cue', 'back');
            confirmActionsEl.appendChild(confirmCancelBtn);
            S._customConfirmBar = new WorkbenchComponents.CommitBar({
                label: '确认委托',
                status: '',
                disabled: true,
                onCommit: function() { ArenaCustomEditor.startCustomMatch(); }
            });
            // 战术橙实心 CTA 视觉沿用 .arena-card-btn-enter 配方（与右栏决策 CommitBar 同款消费）
            S._customConfirmBar.primaryButton.classList.add('arena-card-btn-enter');
            S._customConfirmBar.primaryButton.setAttribute('data-custom-confirm-action', 'start');
            S._customConfirmBar.primaryButton.setAttribute('data-audio-cue', 'activate');
            S._customConfirmBar.mount(confirmActionsEl);
        }

        cardEl.addEventListener('click', ArenaCustomEditor.onCustomWorkbenchClick);
        cardEl.querySelector('.arena-custom-generate').addEventListener('click', ArenaCustomEditor.onCustomGenerate);
        cardEl.querySelector('.arena-custom-abort').addEventListener('click', ArenaCustomEditor.onCustomAbort);
        return cardEl;
    }

    function resetCardRuntimeState() {
        S._previewCache = {};
        S._previewPending = {};
        S._previewGen = {};
        S._previewError = {};
        S._previewPlan = {};
        S._selectedCardIdx = -1;
        S._previewOpponents = null;
        // 选择随卡片集重建失效（P0 裁决 3：全部重抽/模式重建 → 整个决策面失效）
        renderDecisionEmpty();
    }

    function buildStandardSessionCards() {
        var source = authorityCardsForModes({ standard: true, hidden: true });
        var progression = bloodProgression();
        var cards = [];
        for (var i = 0; i < source.length; i++) {
            var card = source[i];
            card.progressTier = card.mode === 'hidden'
                ? bloodTierForHiddenLevel(card.levelMin)
                : Math.max(1, Math.min(5, Math.ceil(Number(card.index) / 2)));
            var tier = bloodTierDefinition(progression, card.progressTier);
            if (card.mode === 'hidden') {
                if (progression.wins < progression.hiddenRequiredWins) continue;
            } else if (!tier || progression.wins < tier.requiredWins) {
                continue;
            }
            card.grantsBloodWin = (typeof card.grantsBloodWin === 'boolean')
                ? card.grantsBloodWin
                : (card.progressTier >= progression.highestUnlockedTier);
            card.bloodSection = (card.mode === 'hidden') ? 'hidden' : String(card.progressTier);
            card.bloodSequence = i;
            cards.push(card);
        }
        cards.sort(function(a, b) {
            return (Number(a.mode === 'hidden') - Number(b.mode === 'hidden'))
                || (a.progressTier - b.progressTier)
                || (a.bloodSequence - b.bloodSequence);
        });
        return cards;
    }

    function bloodProgression() {
        var authority = S._snapshot && S._snapshot.arenaAuthority;
        var tiers = [];
        var source = authority && Array.isArray(authority.bloodTiers) ? authority.bloodTiers : [];
        for (var i = 0; i < source.length; i++) {
            var index = Number(source[i] && source[i].index);
            var requiredWins = Number(source[i] && source[i].requiredWins);
            if (index !== i + 1 || !isFinite(requiredWins) || requiredWins < 0) {
                tiers = [];
                break;
            }
            tiers.push({ index: index, requiredWins: Math.floor(requiredWins) });
        }
        if (!tiers.length) {
            tiers = [
                { index: 1, requiredWins: 0 }, { index: 2, requiredWins: 2 },
                { index: 3, requiredWins: 5 }, { index: 4, requiredWins: 10 },
                { index: 5, requiredWins: 20 }
            ];
        }
        var maxWins = tiers[tiers.length - 1].requiredWins;
        var rawWins = S._snapshot && S._snapshot.bloodWins;
        var wins = rawWins == null ? maxWins : Number(rawWins);
        if (!isFinite(wins) || wins < 0) wins = 0;
        wins = Math.floor(wins);
        var hiddenTier = Number(authority && authority.bloodHiddenUnlockTier) || 3;
        var hidden = bloodTierDefinition({ tiers: tiers }, hiddenTier) || tiers[Math.min(2, tiers.length - 1)];
        var highestUnlockedTier = 1;
        for (var h = 0; h < tiers.length; h++) {
            if (wins >= tiers[h].requiredWins && tiers[h].index > highestUnlockedTier) {
                highestUnlockedTier = tiers[h].index;
            }
        }
        var rawHighest = Number(authority && authority.bloodHighestUnlockedTier);
        if (isFinite(rawHighest) && rawHighest >= 1 && rawHighest <= tiers.length && Math.floor(rawHighest) === rawHighest) {
            highestUnlockedTier = rawHighest;
        }
        return {
            tiers: tiers,
            wins: wins,
            maxWins: maxWins,
            hiddenUnlockTier: hidden.index,
            hiddenRequiredWins: hidden.requiredWins,
            highestUnlockedTier: highestUnlockedTier
        };
    }

    function bloodTierDefinition(progression, index) {
        var tiers = progression.tiers || [];
        for (var i = 0; i < tiers.length; i++) {
            if (tiers[i].index === Number(index)) return tiers[i];
        }
        return null;
    }

    function bloodTierForHiddenLevel(levelMin) {
        var level = Number(levelMin) || 1;
        if (level < 10) return 1;
        if (level < 20) return 2;
        if (level < 35) return 3;
        if (level < 50) return 4;
        return 5;
    }

    var BLOOD_TIER_ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ'];

    function bloodFillPercentForWins(progression, rawWins) {
        var tiers = progression && progression.tiers ? progression.tiers : [];
        var wins = Math.max(0, Number(rawWins) || 0);
        var maxWins = Number(progression && progression.maxWins) || 0;
        if (tiers.length <= 1) return wins >= maxWins ? 100 : 0;
        var segments = tiers.length - 1;
        if (wins <= tiers[0].requiredWins) return 0;
        if (wins >= tiers[segments].requiredWins) return 100;
        for (var i = 0; i < segments; i++) {
            var low = tiers[i].requiredWins;
            var high = tiers[i + 1].requiredWins;
            if (wins >= low && wins <= high) {
                var span = Math.max(1, high - low);
                var seg = (wins - low) / span;
                return Math.round(((i + seg) / segments) * 10000) / 100;
            }
        }
        return 100;
    }

    function bloodFillPercent(progression) {
        return bloodFillPercentForWins(progression, progression ? progression.wins : 0);
    }

    function onBloodProgressClick(e) {
        if (S._activeMode !== 'standard' || !S._catalogGridEl) return;
        var tick = e.target && e.target.closest ? e.target.closest('.arena-blood-tick[data-tier]') : null;
        if (!tick || tick.disabled || !S._bloodProgressEl || !S._bloodProgressEl.contains(tick)) return;
        var tier = tick.getAttribute('data-tier');
        if (!tier) return;
        var targetSep = S._catalogGridEl.querySelector('.arena-blood-tier-separator[data-tier="' + tier + '"]');
        if (!targetSep) return;
        if (typeof targetSep.scrollIntoView === 'function') {
            targetSep.scrollIntoView({ block: 'start', behavior: 'auto' });
        }
        if (S._bloodFlashTimer) {
            clearTimeout(S._bloodFlashTimer);
            S._bloodFlashTimer = null;
        }
        var prev = S._catalogGridEl.querySelectorAll('.arena-blood-tier-flash');
        for (var i = 0; i < prev.length; i++) prev[i].classList.remove('arena-blood-tier-flash');
        targetSep.classList.add('arena-blood-tier-flash');
        S._bloodFlashTimer = setTimeout(function() {
            S._bloodFlashTimer = null;
            targetSep.classList.remove('arena-blood-tier-flash');
        }, 720);
    }

    function buildBloodTierSeparator(index) {
        var progression = bloodProgression();
        var tier = bloodTierDefinition(progression, index);
        var separator = document.createElement('div');
        separator.className = 'arena-blood-tier-separator';
        separator.dataset.tier = String(index);
        var isBloodActive = index >= progression.highestUnlockedTier;
        separator.dataset.hiddenGate = index === progression.hiddenUnlockTier ? '1' : '0';
        separator.dataset.bloodActive = isBloodActive ? '1' : '0';
        separator.setAttribute('role', 'presentation');
        var firstRank = index * 2 - 1;
        var baseUnlockText = tier && tier.requiredWins > 0 ? (tier.requiredWins + ' 胜解锁') : '初始开放';
        var bloodChipHtml = isBloodActive
            ? '<span class="arena-blood-tier-charge-chip">积血槽</span>'
            : '<span class="arena-blood-tier-done-chip">不计血槽</span>';
        var hiddenChipHtml = index === progression.hiddenUnlockTier
            ? '<span class="arena-blood-tier-hidden-chip">隐藏档开放</span>'
            : '';
        separator.innerHTML =
            '<span class="arena-blood-tier-label">' +
                '<i class="arena-blood-tier-stamp" aria-hidden="true"></i>' +
                '<em class="arena-blood-tier-tag">第 ' + index + ' 档</em>' +
                '<span class="arena-blood-tier-ranks">段位 ' + firstRank + '–' + (firstRank + 1) + '</span>' +
            '</span>' +
            '<span class="arena-blood-tier-rule" aria-hidden="true"></span>' +
            '<b class="arena-blood-tier-unlock">' +
                '<span>' + baseUnlockText + '</span>' +
                bloodChipHtml +
                hiddenChipHtml +
            '</b>';
        return separator;
    }

    function buildHiddenTierSeparator(activeCards) {
        var progression = bloodProgression();
        var total = 0;
        var eligible = 0;
        var list = activeCards || [];
        for (var i = 0; i < list.length; i++) {
            if (!list[i] || list[i].mode !== 'hidden') continue;
            total++;
            if (list[i].grantsBloodWin) eligible++;
        }
        var isBloodActive = eligible > 0;
        var bloodChipHtml = isBloodActive
            ? '<span class="arena-blood-tier-charge-chip">' + (eligible === total ? '积血槽' : '部分积血槽') + '</span>'
            : '<span class="arena-blood-tier-done-chip">不计血槽</span>';
        var separator = document.createElement('div');
        separator.className = 'arena-blood-tier-separator arena-blood-tier-separator-hidden';
        separator.dataset.tier = 'hidden';
        separator.dataset.hiddenGate = '1';
        separator.dataset.bloodActive = isBloodActive ? '1' : '0';
        separator.setAttribute('role', 'presentation');
        separator.innerHTML =
            '<span class="arena-blood-tier-label">' +
                '<i class="arena-blood-tier-stamp" aria-hidden="true"></i>' +
                '<em class="arena-blood-tier-tag">隐藏档</em>' +
                '<span class="arena-blood-tier-ranks">机密合约</span>' +
            '</span>' +
            '<span class="arena-blood-tier-rule" aria-hidden="true"></span>' +
            '<b class="arena-blood-tier-unlock">' +
                '<span>' + progression.hiddenRequiredWins + ' 胜解锁</span>' +
                bloodChipHtml +
            '</b>';
        return separator;
    }

    function renderBloodProgress() {
        var el = S._bloodProgressEl;
        if (!el) return;
        el.hidden = S._activeMode !== 'standard';
        if (el.hidden) return;
        var progression = bloodProgression();
        var current = progression.tiers[0];
        var next = null;
        for (var i = 0; i < progression.tiers.length; i++) {
            if (progression.wins >= progression.tiers[i].requiredWins) current = progression.tiers[i];
            else if (!next) next = progression.tiers[i];
        }
        var percent = bloodFillPercent(progression);
        var isFull = !next;
        var hiddenUnlocked = progression.wins >= progression.hiddenRequiredWins;
        var selectedCard = (S._selectedCardIdx >= 0 && S._activeCards) ? S._activeCards[S._selectedCardIdx] : null;
        var canPreviewGain = !isFull && !!selectedCard && !selectedCard.isCustom && selectedCard.grantsBloodWin !== false;
        var nextWinPercent = canPreviewGain
            ? bloodFillPercentForWins(progression, Math.min(progression.maxWins, progression.wins + 1))
            : percent;
        var previewHeight = canPreviewGain
            ? Math.max(0, Math.round((nextWinPercent - percent) * 100) / 100)
            : 0;
        var previewUnlockTier = (canPreviewGain && next && (progression.wins + 1) >= next.requiredWins)
            ? next.index
            : 0;
        var tierRoman = BLOOD_TIER_ROMAN[current.index - 1] || ('T' + current.index);
        var status = next
            ? ('第 ' + current.index + ' 档 · 再 ' + Math.max(0, next.requiredWins - progression.wins) + ' 胜解锁第 ' + next.index + ' 档')
            : '第 5 档 · 全部档次已解锁';
        var segments = Math.max(0, progression.tiers.length - 1);
        var ticksHtml = '';
        var collarsHtml = '';
        for (var tIdx = 0; tIdx < progression.tiers.length; tIdx++) {
            var t = progression.tiers[tIdx];
            var tickPercent = segments > 0 ? Math.round((tIdx / segments) * 10000) / 100 : 100;
            var tickState = progression.wins >= t.requiredWins
                ? 'reached'
                : (next && next.index === t.index ? 'next' : 'locked');
            var isHiddenGate = t.index === progression.hiddenUnlockTier;
            var isPreviewHit = previewUnlockTier === t.index;
            var isReached = tickState === 'reached';
            var tickLabel = isReached
                ? ('定位到第 ' + t.index + ' 档（' + (t.requiredWins > 0 ? (t.requiredWins + ' 胜解锁') : '初始开放') +
                    (isHiddenGate ? ' · 隐藏档开放' : '') + '）')
                : ('第 ' + t.index + ' 档未解锁：需 ' + t.requiredWins + ' 胜（还差 ' +
                    Math.max(1, t.requiredWins - progression.wins) + ' 胜' +
                    (isHiddenGate ? '，同步开放隐藏档' : '') + '）');
            ticksHtml += '<button type="button" class="arena-blood-tick" data-tier="' + t.index +
                '" data-state="' + tickState +
                '" data-hidden-gate="' + (isHiddenGate ? '1' : '0') +
                '" data-preview-hit="' + (isPreviewHit ? '1' : '0') +
                '" style="top:' + tickPercent + '%"' +
                (isReached ? '' : ' disabled') +
                ' title="' + ArenaCore.escapeAttr(tickLabel) + '"' +
                ' aria-label="' + ArenaCore.escapeAttr(tickLabel) + '">' +
                '<i class="arena-blood-tick-pin" aria-hidden="true"></i><em>' + t.requiredWins + '</em></button>';
            if (tIdx > 0 && tIdx < segments) {
                collarsHtml += '<i class="arena-blood-collar" data-tier="' + t.index +
                    '" data-state="' + tickState +
                    '" data-hidden-gate="' + (isHiddenGate ? '1' : '0') +
                    '" data-preview-hit="' + (isPreviewHit ? '1' : '0') +
                    '" style="top:' + tickPercent + '%"></i>';
            }
        }
        el.dataset.wins = String(progression.wins);
        el.dataset.tier = String(current.index);
        el.dataset.full = isFull ? '1' : '0';
        el.dataset.hiddenUnlocked = hiddenUnlocked ? '1' : '0';
        el.dataset.fillPercent = String(percent);
        el.dataset.previewGain = (canPreviewGain && previewHeight > 0) ? '1' : '0';
        el.dataset.previewUnlockTier = String(previewUnlockTier);
        el.title = '仅当前存档 · ' + progression.wins + ' / ' + progression.maxWins + ' 胜 · ' + status +
            ' · 仅第 ' + progression.highestUnlockedTier + ' 档（及同档以上隐藏）胜场计入血槽' +
            (hiddenUnlocked ? '（隐藏档已开放）' : ('（' + progression.hiddenRequiredWins + ' 胜开放隐藏档）'));
        el.setAttribute('role', 'progressbar');
        el.setAttribute('aria-label', '当前存档竞技场血槽');
        el.setAttribute('aria-valuemin', '0');
        el.setAttribute('aria-valuemax', String(progression.maxWins));
        el.setAttribute('aria-valuenow', String(Math.min(progression.wins, progression.maxWins)));
        el.setAttribute('aria-valuetext', progression.wins + ' 胜，' + status);
        el.innerHTML =
            '<div class="arena-blood-heading">' +
                '<b>血槽</b>' +
                '<span class="arena-blood-tier-badge">' + tierRoman + '</span>' +
            '</div>' +
            '<div class="arena-blood-gauge-body">' +
                '<div class="arena-blood-tube-wrap" aria-hidden="true">' +
                    '<span class="arena-blood-nozzle arena-blood-nozzle-top"></span>' +
                    '<div class="arena-blood-rail">' +
                        '<span class="arena-blood-fill" style="height:' + percent + '%"></span>' +
                        '<span class="arena-blood-preview" style="top:' + percent + '%;height:' + previewHeight + '%"></span>' +
                        '<span class="arena-blood-collars">' + collarsHtml + '</span>' +
                    '</div>' +
                    '<span class="arena-blood-nozzle arena-blood-nozzle-bottom"></span>' +
                '</div>' +
                '<div class="arena-blood-ticks">' + ticksHtml + '</div>' +
            '</div>' +
            '<div class="arena-blood-wins">' +
                '<strong>' + progression.wins + '</strong>' +
                '<small>/' + progression.maxWins + ' 胜</small>' +
            '</div>' +
            '<div class="arena-blood-status">' + status + '</div>';
    }

    function authorityCardsForModes(modes) {
        var authority = S._snapshot && S._snapshot.arenaAuthority;
        var source = authority && authority.schemaVersion === 1 && Array.isArray(authority.cards)
            ? authority.cards : [];
        var cards = [];
        for (var i = 0; i < source.length; i++) {
            var raw = source[i];
            if (!raw || !modes[raw.mode] || typeof raw.id !== 'string') continue;
            // 展示态与 Host snapshot 脱离，禁止反向改写权威卡片或角色。
            var card = {};
            for (var key in raw) {
                if (Object.prototype.hasOwnProperty.call(raw, key)) card[key] = raw[key];
            }
            cards.push(card);
        }
        return cards;
    }

    function syncCatalogModeChrome(mode) {
        var isCustom = (mode === 'custom');
        var isFactionMode = (mode === 'fallen' || mode === 'escalation');
        if (S._densityToggle) {
            S._densityToggle.hidden = false;
            S._densityToggle.setAttribute('data-arena-density-inactive', isCustom ? '1' : '0');
            S._densityToggle.setAttribute('aria-hidden', isCustom ? 'true' : 'false');
            var densityBtns = S._densityToggle.querySelectorAll('button');
            for (var i = 0; i < densityBtns.length; i++) {
                densityBtns[i].disabled = isCustom;
                densityBtns[i].tabIndex = isCustom ? -1 : 0;
            }
        }
        if (S._catalogHintEl) {
            if (mode === 'escalation') {
                S._catalogHintEl.textContent = '押金入场 · 单波叠奖 · 场内抉择撤离或续战';
            } else if (mode === 'fallen') {
                S._catalogHintEl.textContent = '按势力迎战固定编制小队（支持检索排序）';
            } else if (mode === 'standard') {
                S._catalogHintEl.textContent = '仅挑战当前最高档（含同档及以上隐藏）获胜可积血槽，逐档解锁合约';
            } else {
                S._catalogHintEl.textContent = '左选悬赏合约，右栏核对阵容与押金后签字';
            }
        }
        renderBloodProgress();
        S._factionFilterQuery = '';
        S._factionSortBy = 'level';
        if (S._factionFilterEl) {
            S._factionFilterEl.hidden = !isFactionMode;
            S._factionFilterEl.value = '';
        }
        if (S._factionSortBtn) {
            S._factionSortBtn.hidden = !isFactionMode;
            S._factionSortBtn.textContent = '按等级';
            S._factionSortBtn.setAttribute('data-sort', 'level');
        }
    }

    function onFactionFilterInput(e) {
        S._factionFilterQuery = ArenaCore.normalizeSearchText(e.target ? e.target.value : '');
        applyFactionCatalogFilterSort();
    }

    function onFactionSortToggle() {
        S._factionSortBy = (S._factionSortBy === 'reward') ? 'level' : 'reward';
        if (S._factionSortBtn) {
            S._factionSortBtn.textContent = S._factionSortBy === 'reward' ? '按奖金' : '按等级';
            S._factionSortBtn.setAttribute('data-sort', S._factionSortBy);
        }
        applyFactionCatalogFilterSort();
    }

    function applyFactionCatalogFilterSort() {
        if (!S._cardEls || !S._cardEls.length) return;
        var isFactionMode = (S._activeMode === 'fallen' || S._activeMode === 'escalation');
        if (!isFactionMode) {
            for (var r = 0; r < S._cardEls.length; r++) {
                if (!S._cardEls[r]) continue;
                S._cardEls[r].hidden = false;
                S._cardEls[r].style.order = '';
            }
            return;
        }
        var indices = [];
        for (var i = 0; i < S._activeCards.length; i++) indices.push(i);
        if (S._factionSortBy === 'reward') {
            indices.sort(function(a, b) {
                var ca = S._activeCards[a] || {};
                var cb = S._activeCards[b] || {};
                return (Number(cb.reward) || 0) - (Number(ca.reward) || 0) || (a - b);
            });
        }
        var orderMap = {};
        for (var oi = 0; oi < indices.length; oi++) orderMap[indices[oi]] = oi;
        var query = S._factionFilterQuery || '';
        for (var j = 0; j < S._cardEls.length; j++) {
            var cardEl = S._cardEls[j];
            var card = S._activeCards[j];
            if (!cardEl || !card || card.isCustom) continue;
            var match = !query || ArenaCore.normalizeSearchText(card.faction || '').indexOf(query) >= 0;
            cardEl.hidden = !match;
            cardEl.style.order = (S._factionSortBy === 'reward') ? String(orderMap[j]) : '';
        }
    }

    // 按模式重建卡片集与 DOM，并复位 per-card 派生状态。不发请求（caller 决定何时 batch）。
    function rebuildForMode(mode) {
        if (mode !== 'custom') ArenaResult.clearCustomPoll();
        // 模式内滚动记忆：切走前存旧模式目录滚动位置，切回后恢复（卡片重建会重置 scrollTop）；
        // 全部重抽 / 新 session 已先把记忆归 0（新窗口显式归顶）。
        if (S._catalogGridEl && S._activeMode !== mode) S._catalogScroll[S._activeMode] = S._catalogGridEl.scrollTop;
        S._activeMode = mode;
        syncCatalogModeChrome(mode);
        S._activeCards = (mode === 'fallen') ? buildFallenCards()
                     : (mode === 'escalation') ? buildEscalationCards()
                     : (mode === 'custom') ? [CUSTOM_MATCH_CARD]
                     : buildStandardSessionCards();
        // 切模式让所有卡 index 重新映射 → 旧 preview/kind/squad 缓存全部作废，避免跨模式串卡
        resetCardRuntimeState();
        // tab active 态
        var tabs = S._modesNav ? S._modesNav.querySelectorAll('.arena-mode-tab') : [];
        for (var i = 0; i < tabs.length; i++) {
            tabs[i].classList.toggle('arena-mode-tab-active', tabs[i].getAttribute('data-mode') === mode);
        }
        updateRerollAllButton();
        buildCards();       // 重建 grid DOM（_activeCards 驱动）+ 重挂卡片选中监听 + 摘要回 loading 态
        if (S._catalogGridEl) S._catalogGridEl.scrollTop = S._catalogScroll[mode] || 0;
        // 定制赛总览保持独立（D2）：壳 body 隐藏、总览覆盖 body 区，壳 header（tabs）保持可达；
        // 三挑战模式恢复双栏浏览面。
        var isCustom = (mode === 'custom');
        if (S._shellBodyEl) S._shellBodyEl.hidden = isCustom;
        if (S._customOverviewEl) S._customOverviewEl.hidden = !isCustom;
        if (isCustom) ArenaCustomEditor.refreshCustomMatchCard();
        else if (S._activeCards.length > 0 && S._selectedCardIdx < 0) selectCard(0);
        syncDetailTabVisibility();
        ArenaShell.showGridView();
        updateCardStates();
    }

    function updateRerollAllButton() {
        if (!S._rerollAllBtn) return;
        var hidden = S._activeMode === 'custom';
        S._rerollAllBtn.hidden = hidden;
        S._rerollAllBtn.disabled = hidden || S._busy;
    }

    // 堕落/爬升卡只投影 Host 权威快照；入场仍引用同一冻结计划。
    function buildFallenCards() {
        var cards = authorityCardsForModes({ fallen: true });
        cards.sort(function(a, b) { return (a.levelMin - b.levelMin) || (a.levelMax - b.levelMax); });
        return cards;
    }

    function buildEscalationCards() {
        var cards = authorityCardsForModes({ escalation: true });
        cards.sort(function(a, b) { return (a.levelMin - b.levelMin) || (a.levelMax - b.levelMax); });
        return cards;
    }

    // ════════════════════════════════════════════════════════════════════════════
    // 交互（P2：卡片 = 选中语义；commit 只从右栏确认区发起，选中卡 Enter/Space 为同一
    // handler 的快捷键别名——P0 裁决 2）
    // ════════════════════════════════════════════════════════════════════════════
    function onCardSelect(e) {
        // 摘要 ↻ 重试等嵌套控件已 stopPropagation；卡面点击 = 纯选中（本地意图，零写入）
        var idx = parseInt(e.currentTarget.getAttribute('data-index'), 10);
        selectCard(idx);
    }

    function onCardDblClick(e) {
        if (S._busy) return;
        var idx = parseInt(e.currentTarget.getAttribute('data-index'), 10);
        if (isNaN(idx)) return;
        // 双击统一只做选中并核对（防误扣押金；入场由右栏签字按钮或已选中卡 Enter/Space 触发）
        selectCard(idx);
    }

    function selectCard(idx) {
        if (S._busy) return;
        var card = S._activeCards[idx];
        if (!card || card.isCustom) return;
        if (S._selectedCardIdx === idx) return;  // 重复选中：右栏已是该卡 preview，幂等
        S._selectedCardIdx = idx;
        updateCardSelection();
        if (S._activeMode === 'standard') renderBloodProgress();
        renderDecisionForCard(idx);
    }

    // 选中态投影：class + aria-selected 双写（selected 边框走 --wb-role-selected，不覆盖 focus 环）
    function updateCardSelection() {
        for (var i = 0; i < S._cardEls.length; i++) {
            var cardEl = S._cardEls[i];
            if (!cardEl || !cardEl.classList || !cardEl.classList.contains('arena-card')) continue;
            var selected = (i === S._selectedCardIdx);
            cardEl.classList.toggle('arena-card-selected', selected);
            cardEl.setAttribute('aria-selected', selected ? 'true' : 'false');
        }
    }

    function syncDetailTabVisibility() {
        var isStandard = (S._activeMode === 'standard');
        var showFormation = isStandard && S._detailTab !== 'details';
        if (S._detailTabsEl) {
            S._detailTabsEl.hidden = !isStandard;
            var tabs = S._detailTabsEl.querySelectorAll('.arena-detail-tab');
            for (var i = 0; i < tabs.length; i++) {
                var isActive = (tabs[i].getAttribute('data-detail-tab') === (showFormation ? 'formation' : 'details'));
                tabs[i].classList.toggle('arena-detail-tab-active', isActive);
                tabs[i].setAttribute('aria-selected', isActive ? 'true' : 'false');
            }
        }
        if (S._detailFormationEl) S._detailFormationEl.hidden = !showFormation;
        if (S._detailOpponentsEl) S._detailOpponentsEl.hidden = showFormation;
    }

    function setDetailTab(tab) {
        S._detailTab = (tab === 'details') ? 'details' : 'formation';
        if (typeof PanelTooltip !== 'undefined' && PanelTooltip && typeof PanelTooltip.hide === 'function') {
            PanelTooltip.hide();
        }
        syncDetailTabVisibility();
    }

    function onDetailTabClick(e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-detail-tab]') : null;
        if (!btn || !S._detailTabsEl || !S._detailTabsEl.contains(btn)) return;
        var nextTab = btn.getAttribute('data-detail-tab');
        if (nextTab === 'formation' || nextTab === 'details') {
            setDetailTab(nextTab);
        }
    }

    function focusOpponentInDetails(oppIndex) {
        setDetailTab('details');
        if (!S._detailOpponentsEl) return;
        var rows = S._detailOpponentsEl.querySelectorAll('.arena-opp-row');
        var targetRow = S._detailOpponentsEl.querySelector('.arena-opp-row[data-opp-index="' + Number(oppIndex) + '"]');
        for (var i = 0; i < rows.length; i++) {
            rows[i].classList.remove('arena-opp-row-focus');
        }
        if (!targetRow) return;
        if (typeof targetRow.scrollIntoView === 'function') {
            try { targetRow.scrollIntoView({ block: 'nearest', behavior: 'auto' }); } catch (ignore) {}
        }
        targetRow.classList.add('arena-opp-row-focus');
        if (S._oppFocusTimer) clearTimeout(S._oppFocusTimer);
        S._oppFocusTimer = setTimeout(function() {
            S._oppFocusTimer = 0;
            if (targetRow && targetRow.classList) targetRow.classList.remove('arena-opp-row-focus');
        }, 1600);
    }

    function resolveFullBodyRenderSize() {
        var dpr = (typeof window !== 'undefined' && Number(window.devicePixelRatio)) || 1;
        var panelScale = 1;
        if (S._shellEl && typeof getComputedStyle === 'function') {
            var rawScale = Number(getComputedStyle(S._shellEl).getPropertyValue('--panel-scale'));
            if (isFinite(rawScale) && rawScale > 0) panelScale = rawScale;
        }
        return (dpr * panelScale > 1.55) ? 640 : 512;
    }

    function markFormationReady(btnEl, figureEl) {
        if (btnEl) btnEl.classList.remove('arena-stage-unit-loading');
        if (figureEl) figureEl.classList.remove('arena-stage-figure-loading');
    }

    function mountFormationUnit(opp, figureEl, imgEl, btnEl) {
        if (!figureEl || !imgEl || !opp) return Promise.resolve(null);
        figureEl.classList.remove('arena-stage-figure-fallback', 'arena-stage-figure-portrait-fallback',
            'arena-portrait-merc', 'arena-portrait-enemy',
            'merc-portrait-art', 'merc-dressup-ready', 'merc-portrait-fallback', 'merc-card-portrait-fallback');
        figureEl.classList.add('arena-stage-figure-loading');
        figureEl.style.removeProperty('--stage-foot-shift');

        if (isMercPortraitOpponent(opp)) {
            figureEl.classList.add('arena-portrait-merc');
            // 头像只有半身，按现有方形占位尺寸显示，不能拉到战斗站姿的高度。
            if (MercPortraits.standingProfile(opponentPortraitRef(opp))) {
                figureEl.classList.add('arena-stage-figure-portrait-fallback');
            }
            return Promise.resolve(MercPortraits.mount(figureEl, imgEl, dressupActorForOpponent(opp) || opp, {
                unitSprite: opponentPortraitRef(opp),
                variant: 'fullBody',
                size: resolveFullBodyRenderSize(),
                alt: ''
            })).then(function(res) {
                if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0
                    && window.ArenaFormationStage && ArenaFormationStage.refreshStageSizes) {
                    ArenaFormationStage.refreshStageSizes(
                        S._detailFormationEl, btnEl, null, imgEl.naturalWidth / imgEl.naturalHeight
                    );
                }
                markFormationReady(btnEl, figureEl);
                return res;
            });
        }

        figureEl.classList.add('arena-portrait-enemy');
        var ref = opponentPortraitRef(opp);
        var fallbackToPortrait = function() {
            if (!figureEl || figureEl.isConnected === false) return null;
            figureEl.classList.add('arena-stage-figure-portrait-fallback');
            return EnemyPortraits.mount(figureEl, imgEl, {
                consumer: 'arena',
                portraitRef: ref,
                portraitVariant: opp.portraitVariant,
                schemeStatus: opp.schemeStatus,
                legacyUrl: EnemyPortraits.fallbackUrl()
            });
        };
        if (window.EnemyFullBody && typeof EnemyFullBody.mount === 'function') {
            return EnemyFullBody.mount(figureEl, imgEl, {
                portraitRef: ref,
                onReady: function(entry) {
                    figureEl.classList.remove('arena-stage-figure-portrait-fallback');
                    var anchorX = (entry && typeof entry.footAnchorX === 'number') ? entry.footAnchorX : 0.5;
                    var shiftPct = Math.max(-28, Math.min(28, (anchorX - 0.5) * 100));
                    figureEl.style.setProperty('--stage-foot-shift', shiftPct.toFixed(2) + '%');
                    if (window.ArenaFormationStage && ArenaFormationStage.refreshStageSizes) {
                        ArenaFormationStage.refreshStageSizes(S._detailFormationEl, btnEl, entry);
                    }
                    markFormationReady(btnEl, figureEl);
                },
                onFallback: function() {
                    Promise.resolve(fallbackToPortrait()).then(function() {
                        markFormationReady(btnEl, figureEl);
                    });
                }
            });
        }
        return Promise.resolve(fallbackToPortrait()).then(function(res) {
            markFormationReady(btnEl, figureEl);
            return res;
        });
    }

    function renderStageForCurrentMode(opponents) {
        if (!S._detailFormationEl || !window.ArenaFormationStage) return;
        if (S._activeMode !== 'standard') {
            releaseBrowseTooltips(S._detailFormationEl);
            S._detailFormationEl.innerHTML = '';
            syncDetailTabVisibility();
            return;
        }
        if (window.EnemyFullBody && typeof EnemyFullBody.preload === 'function') {
            EnemyFullBody.preload();
        }
        var card = (S._selectedCardIdx >= 0) ? S._activeCards[S._selectedCardIdx] : null;
        if (card && card.isHiddenChallenge) {
            ArenaFormationStage.renderHidden(S._detailFormationEl, card, { tooltipScope: browseTooltipScope() });
        } else {
            ArenaFormationStage.renderLineup(S._detailFormationEl, opponents, {
                tooltipScope: browseTooltipScope(),
                mountUnit: mountFormationUnit,
                onSelectUnit: focusOpponentInDetails
            });
        }
        syncDetailTabVisibility();
    }

    // 右栏决策面空态（{kind, statement, nextStep} 语义）：未选卡 / 选择失效后的归宿
    function renderDecisionEmpty() {
        S._previewOpponents = null;
        if (S._detailTitleEl) S._detailTitleEl.textContent = '选择合约';
        if (S._detailMetaEl) S._detailMetaEl.innerHTML = '';
        if (S._detailFormationEl) {
            releaseBrowseTooltips(S._detailFormationEl);
            if (S._activeMode === 'standard' && window.ArenaFormationStage) {
                ArenaFormationStage.renderEmpty(S._detailFormationEl, { tooltipScope: browseTooltipScope() });
            } else {
                S._detailFormationEl.innerHTML = '';
            }
        }
        if (S._detailOpponentsEl) {
            releaseBrowseTooltips(S._detailOpponentsEl);
            S._detailOpponentsEl.innerHTML =
                '<div class="arena-decision-empty">' +
                    '<div class="arena-decision-empty-statement">从左侧悬赏板挑选一份合约</div>' +
                    '<div class="arena-decision-empty-next">阵容、风险、押金与奖金在签字前于此核对</div>' +
                '</div>';
        }
        syncDetailTabVisibility();
        updateCommitBar();
    }

    // 右栏持续 preview：复用旧 detail 视图的信息内容（标题 / meta 芯片 / 对手行）。
    // cache 命中直接渲（WYSIWYG：目录摘要里那批人）；miss 则 loading + 经 dedup 等同一回包 fan out。
    function renderDecisionForCard(idx) {
        var card = S._activeCards[idx];
        if (!card) return;

        // 标题去重：壳 header 已恒定 DEATH MATCH，右栏只留差异化身份（段位/标签/势力）
        S._detailTitleEl.textContent = card.isEscalation
            ? (card.faction + ' · 爬升挑战（最高 ' + (card.maxWaves || 10) + ' 波）')
            : card.isFallen
                ? (card.faction + ' · ' + ArenaCore.difficultyOf(card).label + ' 挑战')
                : card.isHiddenChallenge
                    ? card.hiddenLabel
                    : ('段位 ' + card.index + ' · ' + ArenaCore.difficultyOf(card).label);

        // 隐藏警报卡：配置保密（现状钉版——不可查看具体对手阵容与数量/等级明细）；
        // 经济面公开，commit 可用性由 Host 冻结计划身份决定。
        if (card.isHiddenChallenge) {
            renderDetailMeta(card, null);
            S._previewOpponents = null;
            if (S._detailFormationEl && window.ArenaFormationStage) {
                releaseBrowseTooltips(S._detailFormationEl);
                if (S._activeMode === 'standard') {
                    ArenaFormationStage.renderHidden(S._detailFormationEl, card, { tooltipScope: browseTooltipScope() });
                } else {
                    S._detailFormationEl.innerHTML = '';
                }
            }
            releaseBrowseTooltips(S._detailOpponentsEl);
            S._detailOpponentsEl.innerHTML =
                '<div class="arena-hidden-briefing">' +
                    '<div class="arena-hidden-briefing-title">机密合约 · 配置保密</div>' +
                    '<div class="arena-hidden-briefing-list">' +
                        '<div class="arena-hidden-briefing-row"><span>敌方构成</span><b>高危混编小队（已抽取锁定）</b></div>' +
                        '<div class="arena-hidden-briefing-row"><span>收益倍率</span><b>基础奖金 ×' + card.economyMultiplier + '（高风险高回报）</b></div>' +
                        '<div class="arena-hidden-briefing-row"><span>重抽限制</span><b>机密目标不支持「换一批」，签字后直接迎战</b></div>' +
                    '</div>' +
                '</div>';
            syncDetailTabVisibility();
            updateCommitBar();
            return;
        }

        renderDetailMeta(card, S._previewCache[idx] || null);
        if (S._previewCache[idx]) {
            S._previewOpponents = S._previewCache[idx];
            renderOpponents(S._previewCache[idx]);
            updateCommitBar();
            return;
        }

        S._previewOpponents = null;
        if (S._previewError[idx]) {
            // 失败态只投影原因、不自动重发：选中是高频浏览动作，自动重试会让失败态一闪而过；
            // 显式重试走目录摘要 ↻ 或左栏「换一批」（行为合同见 grid-single-fail-retry 用例）
            if (S._detailFormationEl && window.ArenaFormationStage) {
                releaseBrowseTooltips(S._detailFormationEl);
                if (S._activeMode === 'standard') {
                    ArenaFormationStage.renderError(S._detailFormationEl, S._previewError[idx], { tooltipScope: browseTooltipScope() });
                } else {
                    S._detailFormationEl.innerHTML = '';
                }
            }
            releaseBrowseTooltips(S._detailOpponentsEl);
            S._detailOpponentsEl.innerHTML = '<div class="arena-opponents-error">' + ArenaCore.escapeHtml(S._previewError[idx]) + '</div>';
            syncDetailTabVisibility();
            updateCommitBar();
            return;
        }
        if (S._detailFormationEl && window.ArenaFormationStage) {
            releaseBrowseTooltips(S._detailFormationEl);
            if (S._activeMode === 'standard') {
                ArenaFormationStage.renderLoading(S._detailFormationEl, '正在抽取对手…', { tooltipScope: browseTooltipScope() });
            } else {
                S._detailFormationEl.innerHTML = '';
            }
        }
        releaseBrowseTooltips(S._detailOpponentsEl);
        S._detailOpponentsEl.innerHTML = '<div class="arena-opponents-loading">正在抽取对手…</div>';
        syncDetailTabVisibility();
        updateCommitBar();
        ArenaPreviewAuthority.requestPreviewForCard(idx); // dedup 内部处理：pending 中则不重发，等回包 fan out 到右栏
    }

    // 决策面唯一主 CTA 的可用性投影（§5.3：提交状态与阻断原因位于非滚动 decision footer）。
    // busy / 未选 / preview 未到 / 抽取失败 / 金钱不足逐档给出可读原因；enter 飞行中 busy。
    function updateCommitBar() {
        if (!S._commitBar) return;
        var idx = S._selectedCardIdx;
        var card = (idx >= 0) ? S._activeCards[idx] : null;
        if (S._rollOneBtn) {
            // 换一批 = 单卡重抽选中卡；隐藏卡无阵容可展示、堕落/爬升与标准卡均可重抽（旧 detail 同款能力面）
            S._rollOneBtn.disabled = S._busy || !card || card.isCustom || !!card.isHiddenChallenge;
        }
        if (S._busy) {
            S._commitBar.update({ busy: true, status: S._enterUnknown ? '结果待确认，请勿重复签约…' : '合约生效中…', state: 'busy' });
            return;
        }
        if (!card || card.isCustom) {
            S._commitBar.update({ status: '选择左侧合约后签字', canCommit: false, state: '', busy: false });
            return;
        }
        if (S._previewError[idx]) {
            S._commitBar.update({ status: S._previewError[idx], canCommit: false, state: 'error', busy: false });
            return;
        }
        var opponents = S._previewCache[idx];
        if (!opponents || opponents.length === 0 || !S._previewPlan[idx]) {
            // 含「单卡重抽后新 preview 未到达」档（裁决 3：该期间该卡 commit 禁用）
            S._commitBar.update({ status: '正在抽取对手…', canCommit: false, state: '', busy: false });
            return;
        }
        var money = (S._snapshot && S._snapshot.money != null) ? S._snapshot.money : null;
        if (money != null && money < card.deposit) {
            var deficit = card.deposit - money;
            S._commitBar.update({ status: '金钱不足（押金 ' + ArenaCore.formatMoney(card.deposit) + ' · 差额 ' + ArenaCore.formatMoney(deficit) + '）', canCommit: false, state: 'blocked', busy: false });
            return;
        }
        if (card.isEscalation) {
            S._commitBar.update({
                status: '押金 ' + ArenaCore.formatMoney(card.deposit) + ' · 单波奖金 ' + ArenaCore.formatMoney(card.reward) + '（最高 ' + (card.maxWaves || 10) + ' 波）',
                canCommit: true, state: 'ready', busy: false
            });
            return;
        }
        var net = Number(card.reward) - Number(card.deposit);
        var bloodSuffix = (S._activeMode === 'standard')
            ? (card.grantsBloodWin === false ? ' · 不计血槽' : ' · 胜场+1血槽')
            : '';
        S._commitBar.update({
            status: '押金 ' + ArenaCore.formatMoney(card.deposit) + ' · 奖金 ' + ArenaCore.formatMoney(card.reward) + (net > 0 ? (' · 净赚+' + ArenaCore.formatMoney(net)) : '') + bloodSuffix,
            canCommit: true, state: 'ready', busy: false
        });
    }

    // 目录键盘语义（最小列表语义，§5 不做 roving 网格导航）：
    // 方向键上下/左右 = 线性移动选择（焦点跟随）；Enter/Space：未选中卡 = 选中（固定预览），
    // 已选中卡 = 与右栏 CommitBar 同一个 commit handler（keyboard-commit，P0 裁决 2）。
    function onGridKeydown(e) {
        if (S._busy) return;
        var cardEl = (e.target && e.target.closest) ? e.target.closest('.arena-card') : null;
        if (!cardEl || !S._catalogGridEl.contains(cardEl)) return;
        var idx = parseInt(cardEl.getAttribute('data-index'), 10);
        var card = S._activeCards[idx];
        if (!card || card.isCustom) return;
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
            e.preventDefault();
            if (idx !== S._selectedCardIdx) selectCard(idx);
            else commitSelectedChallenge();
            return;
        }
        var step = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1
                 : (e.key === 'ArrowUp' || e.key === 'ArrowLeft') ? -1 : 0;
        var next = -1;
        if (step !== 0) {
            for (var k = idx + step; k >= 0 && k < S._activeCards.length; k += step) {
                if (S._activeCards[k].isCustom) continue;
                if (S._cardEls[k] && S._cardEls[k].hidden) continue;
                next = k;
                break;
            }
        } else if (e.key === 'Home') {
            for (var h = 0; h < S._activeCards.length; h++) {
                if (!S._activeCards[h].isCustom && !(S._cardEls[h] && S._cardEls[h].hidden)) { next = h; break; }
            }
        } else if (e.key === 'End') {
            for (var en = S._activeCards.length - 1; en >= 0; en--) {
                if (!S._activeCards[en].isCustom && !(S._cardEls[en] && S._cardEls[en].hidden)) { next = en; break; }
            }
        }
        if (next < 0 || next === idx || S._activeCards[next].isCustom) return;
        e.preventDefault();
        selectCard(next);
        var nextEl = S._cardEls[next];
        if (nextEl && nextEl.focus) nextEl.focus();
    }

    // P0 裁决 2：右栏 CommitBar 主 CTA 与选中卡 Enter/Space 共用的同一 commit handler。
    // 可用性门（busy/选中/preview/金钱）已由 updateCommitBar 投影，这里同序复核（键盘路径直达）。
    function commitSelectedChallenge() {
        if (S._busy) return;
        var idx = S._selectedCardIdx;
        if (idx < 0) return;
        var card = S._activeCards[idx];
        if (!card || card.isCustom) return;
        var opponents = S._previewCache[idx];
        if (!opponents || opponents.length === 0 || !S._previewPlan[idx]) return; // preview 未到/失败：右栏已禁用并给原因
        enterChallenge(idx, card, opponents);
    }

    function onRollAgain() {
        if (S._busy || S._selectedCardIdx < 0) return;
        var idx = S._selectedCardIdx;
        var card = S._activeCards[idx];
        if (!card || card.isCustom || card.isHiddenChallenge) return;
        // 单卡重抽（P0 裁决 3）：保留卡位与选中；清 cache 即断该卡 commit 可用性，
        // 新 preview 到达前 CommitBar 停「正在抽取对手…」；迟到回包由三元组隔离丢弃。
        delete S._previewPending[idx];
        delete S._previewCache[idx];
        delete S._previewError[idx];
        delete S._previewPlan[idx];
        S._previewGen[idx] = (S._previewGen[idx] || 0) + 1;
        S._previewOpponents = null;
        if (S._detailFormationEl && window.ArenaFormationStage && S._activeMode === 'standard') {
            releaseBrowseTooltips(S._detailFormationEl);
            ArenaFormationStage.renderLoading(S._detailFormationEl, '正在重新抽取…', { tooltipScope: browseTooltipScope() });
        }
        releaseBrowseTooltips(S._detailOpponentsEl);
        S._detailOpponentsEl.innerHTML = '<div class="arena-opponents-loading">正在重新抽取…</div>';
        syncDetailTabVisibility();
        updateCommitBar();
        ArenaPreviewAuthority.requestPreviewForCard(idx);
    }

    function onRerollAll() {
        if (S._busy || S._activeMode === 'custom') return;
        // 全部重抽（P0 裁决 3）：整个决策面失效——resetCardRuntimeState 清空 selection 与
        // commit 可用性（右栏归空态）；新一批构成新窗口，目录滚动显式归顶。
        S._catalogScroll[S._activeMode] = 0;
        if (S._activeMode === 'standard') {
            resetCardRuntimeState();
            S._activeCards = [];
            buildCards();
            ArenaPreviewAuthority.requestSnapshot();
            ArenaCore.showToast('正在获取新的挑战批次', 'info');
            return;
        } else {
            resetCardRuntimeState();
            buildCards();
            ArenaShell.showGridView();
            updateCardStates();
        }
        if (S._snapshot) ArenaPreviewAuthority.batchRequestPreview();
        ArenaCore.showToast(S._activeMode === 'standard' ? '已重新抽取全部挑战' : '已重新抽取全部对手', 'info');
    }

    // 稳定卡 ID（三元组之一）：堕落/爬升卡带业务 id（fallen-势力 / esc-势力），
    // 隐藏卡用 hiddenLabel，标准公开卡用段位号。卡 index 跨重建会重映射，卡 ID 不随位置漂移。
    function stableCardKey(card) {
        if (!card) return '';
        if (card.isHiddenChallenge) return 'hidden:' + (card.hiddenLabel || card.index);
        if (card.id) return String(card.id);
        return 'std:' + card.index;
    }

    // 入场链公共函数：右栏 CommitBar / 选中卡 Enter/Space 经 commitSelectedChallenge 汇入。
    // 接口约定：opponents 由 caller 传入（= _previewCache[idx]），本函数不关心来源。
    // busy UI 反馈统一走 updateCardStates → updateCommitBar（busy 投影 + 目录控件禁用）。
    function enterChallenge(cardIdx, card, opponents) {
        if (S._busy || cardIdx < 0 || !card || !opponents || opponents.length === 0) return;
        var plan = S._previewPlan[cardIdx];
        if (!plan) return;
        if (S._snapshot && S._snapshot.money != null && S._snapshot.money < card.deposit) {
            cue('illegal'); // 本地拦截：金钱不足的越界提交（键盘路径可达，右栏 CTA 已禁用）
            ArenaCore.showToast('金钱不足！', 'warning', { silent: true, code: 'insufficient_money' });
            return;
        }

        var msg = {
            cardId: card.id,
            cardIndex: (card.mode === 'standard' || card.mode === 'hidden') && typeof card.previewIndex === 'number'
                ? card.previewIndex : cardIdx,
            // 来自 stage-select 重定向时是 "冒险"/"修罗" 等；dev 直开时是 ""。
            // AS2 ArenaPanelService 在非空时设 _root.当前关卡难度，让任务系统能匹配。
            difficulty: S._initDifficulty
        };
        // 所有自动挑战都只回传冻结身份；经济、目录、顺序和参数由 Host 解引用。
        msg.calibratedRosterId = plan.calibratedRosterId;
        msg.generation = plan.generation;
        if (S._activeMode === 'standard' && !card.isHiddenChallenge && !card.isEscalation
                && window.ArenaFormationStage
                && typeof window.ArenaFormationStage.buildEnterFormationPayload === 'function') {
            var formation = window.ArenaFormationStage.buildEnterFormationPayload(opponents);
            if (formation && formation.length) msg.formation = formation;
        }
        ArenaPreviewAuthority.sendEnterRequest(msg, {
            onStateChange: updateCardStates,
            onTerminal: function(data) {
                if (!data.success) {
                    cue('rejected');
                    var errMsg = ArenaCore.errorMessage(data.error, '挑战发起失败', '发起挑战');
                    ArenaCore.showToast(errMsg, 'error', { silent: true, code: data.error || '' });
                    // Host 派发时即消费计划。只作废明确失败的这一份，不自动重发或更换对手。
                    if (S._activeCards[cardIdx] !== card || S._previewPlan[cardIdx] !== plan) return;
                    delete S._previewPlan[cardIdx];
                    delete S._previewCache[cardIdx];
                    S._previewError[cardIdx] = errMsg + (card.isHiddenChallenge ? ' 请点「全部重抽」。' : ' 请点「换一批」。');
                    renderCardSummary(cardIdx);
                    if (S._selectedCardIdx === cardIdx) renderDecisionForCard(cardIdx);
                    updateCardStates();
                    return;
                }
                cue('success');
            }
        });
    }

    // ════════════════════════════════════════════════════════════════════════════
    // 消息处理
    // ════════════════════════════════════════════════════════════════════════════
    Bridge.on('panel_resp', function(data) {
        if (!data || data.panel !== 'arena') return;
        var cb = S._pendingReq[data.callId];
        if (cb) {
            delete S._pendingReq[data.callId];
            cb(data);
        }
    });

    function isMercPortraitOpponent(opponent) {
        if (!opponent) return false;
        return !!dressupActorForOpponent(opponent)
            || opponent.source === 'mercenary'
            || opponent.isMonster !== true;
    }

    function dressupActorForOpponent(opponent) {
        if (!opponent || opponent.portraitKind !== 'dressup') return null;
        var portrait = opponent.portrait;
        return portrait && portrait.kind === 'dressup' && portrait.actor
            && typeof portrait.actor === 'object' ? portrait.actor : null;
    }

    function opponentPortraitRef(opponent) {
        if (!opponent) return '';
        return opponent.portraitRef || opponent.spritename
            || (window.ArenaPreviewAuthority ? ArenaPreviewAuthority.rosterDisplaySpritename(opponent) : '');
    }

    // 同一挂载器服务卡片头像组与右栏明细。佣兵走纸娃娃，怪物走人工验收后的透明头像；
    // 两条链都保留各自 fail-soft 回退，不把身份猜测写回权威数据。
    function mountOpponentPortrait(host, opponent, variant, size) {
        if (!host || !opponent) return Promise.resolve(null);
        var img = host.querySelector('img');
        if (!img) {
            img = document.createElement('img');
            img.alt = '';
            img.draggable = false;
            host.insertBefore(img, host.firstChild || null);
        }
        host.classList.remove('arena-card-portrait-loading', 'arena-card-portrait-item-loading', 'arena-opp-portrait-loading');
        if (isMercPortraitOpponent(opponent)) {
            host.classList.add('arena-portrait-merc');
            host.classList.remove('arena-portrait-enemy');
            return MercPortraits.mount(host, img, dressupActorForOpponent(opponent) || opponent, {
                unitSprite: opponentPortraitRef(opponent),
                variant: variant || 'arena-detail',
                size: size || 112,
                alt: ''
            });
        }
        host.classList.add('arena-portrait-enemy');
        host.classList.remove('arena-portrait-merc', 'merc-portrait-fallback', 'merc-card-portrait-fallback');
        img.hidden = false;
        return EnemyPortraits.mount(host, img, {
            consumer: 'arena',
            portraitRef: opponentPortraitRef(opponent),
            portraitVariant: opponent.portraitVariant,
            schemeStatus: opponent.schemeStatus,
            legacyUrl: EnemyPortraits.fallbackUrl()
        });
    }

    function clearCardPortraitGroupState(host) {
        var attrs = [
            'data-portrait-ref', 'data-portrait-variant', 'data-portrait-source',
            'data-merc-portrait-source', 'data-merc-portrait-state'
        ];
        for (var i = 0; i < attrs.length; i++) host.removeAttribute(attrs[i]);
        host.classList.remove('entity-portrait-art', 'arena-portrait-enemy', 'arena-portrait-merc',
            'merc-portrait-art', 'merc-dressup-ready', 'merc-portrait-fallback', 'merc-card-portrait-fallback');
    }

    // 完整态在 72px 识别区内批量呈现最多 4 个实际对手；紧凑态由 CSS 只保留首项。
    // DOM 始终保留同一批数据，因此密度切换不会重新抽取、重建身份或触发第二次 Host 请求。
    function mountCardPortrait(cardIdx, opponents) {
        var cardEl = S._cardEls && S._cardEls[cardIdx];
        var host = cardEl && cardEl.querySelector('[data-arena-card-portrait]');
        if (!host || !opponents || !opponents.length) return;
        clearCardPortraitGroupState(host);
        host.classList.remove('arena-card-portrait-loading');
        host.innerHTML = '';
        var visible = opponents.slice(0, 4);
        host.setAttribute('data-arena-portrait-count', String(visible.length));
        var pending = [];
        for (var i = 0; i < visible.length; i++) {
            var item = document.createElement('span');
            item.className = 'arena-card-portrait-item arena-card-portrait-item-loading';
            item.setAttribute('data-arena-card-portrait-item', String(i));
            item.setAttribute('aria-hidden', 'true');
            var img = document.createElement('img');
            img.alt = '';
            img.draggable = false;
            item.appendChild(img);
            host.appendChild(item);
            pending.push(Promise.resolve(mountOpponentPortrait(item, visible[i], 'arena-card', visible.length > 1 ? 64 : 96)));
        }
        if (opponents.length > visible.length) {
            var overflow = document.createElement('span');
            overflow.className = 'arena-card-portrait-overflow';
            overflow.textContent = '+' + (opponents.length - visible.length);
            host.appendChild(overflow);
        }
        return Promise.all(pending);
    }

    function mountDetailPortraits(opponents) {
        if (!S._detailOpponentsEl) return;
        var hosts = S._detailOpponentsEl.querySelectorAll('[data-arena-opp-portrait]');
        for (var i = 0; i < hosts.length; i++) {
            var index = Number(hosts[i].getAttribute('data-arena-opp-portrait'));
            if (!isNaN(index) && opponents[index]) {
                mountOpponentPortrait(hosts[i], opponents[index], 'arena-detail', 112);
            }
        }
    }

    // 渲染单卡 grid 摘要 row：≤2 名全显，>2 名头 2 + "+N"。
    // 失败态显示 "⚠ ... ↻" 可点击重试。loading 态由 requestPreviewForCard 入口统一写。
    function renderCardSummary(cardIdx) {
        var sumEl = document.getElementById('arena-opp-summary-' + cardIdx);
        if (!sumEl) return;

        if (S._previewError[cardIdx]) {
            sumEl.className = 'arena-card-opponents arena-card-opponents-error';
            if (S._activeCards[cardIdx].isHiddenChallenge) {
                sumEl.textContent = '⚠ ' + S._previewError[cardIdx];
                sumEl.onclick = null;
                sumEl.removeAttribute('data-retry-idx');
                return;
            }
            sumEl.textContent = '⚠ ' + S._previewError[cardIdx] + ' ↻';
            sumEl.setAttribute('data-retry-idx', cardIdx);
            sumEl.onclick = onSummaryRetry; // onclick 自动 dedup 重复绑定
            return;
        }

        var opps = S._previewCache[cardIdx];
        if (!opps || opps.length === 0) {
            sumEl.className = 'arena-card-opponents arena-card-opponents-loading';
            sumEl.textContent = '抽取中…';
            sumEl.onclick = null;
            return;
        }

        sumEl.className = 'arena-card-opponents';
        sumEl.onclick = null;
        var card = S._activeCards[cardIdx];
        if (card && card.isHiddenChallenge) {
            sumEl.textContent = '配置保密';
            return;
        }
        if (card && card.isEscalation) {
            sumEl.textContent = '首波×' + card.opponentCount + ' · 逐波生成';
            var cardEl = S._cardEls[cardIdx];
            var portrait = cardEl && cardEl.querySelector('[data-arena-card-portrait]');
            if (portrait) {
                clearCardPortraitGroupState(portrait);
                portrait.classList.remove('arena-card-portrait-loading');
                portrait.innerHTML = '<span class="arena-card-portrait-seal">↗</span>';
            }
            return;
        }
        mountCardPortrait(cardIdx, opps);
        if (isRosterOpponents(opps)) {
            var stats = rosterStats(opps, card);
            var rosterParts = [];
            if (stats.groups > 0) rosterParts.push('怪物组×' + stats.groups);
            rosterParts.push('实体×' + stats.actual);
            if (opps[0] && opps[0].name) {
                rosterParts.push(opps[0].name + ' Lv' + opps[0].level + (stats.actual > 1 ? ' +' + (stats.actual - 1) : ''));
            }
            sumEl.textContent = rosterParts.join(' · ');
            return;
        }
        var MAX = 2;
        var parts = [];
        for (var i = 0; i < Math.min(MAX, opps.length); i++) {
            parts.push(opps[i].name + ' Lv' + opps[i].level);
        }
        var text = parts.join(' / ');
        if (opps.length > MAX) {
            text += ' +' + (opps.length - MAX);
        }
        sumEl.textContent = text;
    }

    function onSummaryRetry(e) {
        e.stopPropagation();
        if (S._busy) return;
        var idx = parseInt(e.currentTarget.getAttribute('data-retry-idx'), 10);
        if (isNaN(idx) || !S._activeCards[idx] || S._activeCards[idx].isHiddenChallenge) return;
        delete S._previewPending[idx]; // 强制重发：清 dedup token 让 requestPreviewForCard 重新发
        delete S._previewPlan[idx];
        delete S._previewCache[idx];
        S._previewGen[idx] = (S._previewGen[idx] || 0) + 1; // 三元组 generation 递增，旧回包隔离
        if (S._selectedCardIdx === idx) {
            if (S._detailFormationEl && window.ArenaFormationStage && S._activeMode === 'standard') {
                releaseBrowseTooltips(S._detailFormationEl);
                ArenaFormationStage.renderLoading(S._detailFormationEl, '正在抽取对手…', { tooltipScope: browseTooltipScope() });
            }
            releaseBrowseTooltips(S._detailOpponentsEl);
            S._detailOpponentsEl.innerHTML = '<div class="arena-opponents-loading">正在抽取对手…</div>';
            syncDetailTabVisibility();
            updateCommitBar();
        }
        ArenaPreviewAuthority.requestPreviewForCard(idx);
    }

    function isRosterOpponents(opponents) {
        return !!(opponents && opponents.length && opponents[0] && opponents[0].isMonster);
    }

    function rosterStats(opponents, card) {
        var stats = {
            equivalent: card && card.opponentCount,
            actual: opponents ? opponents.length : 0,
            nonhuman: 0,
            groups: 0
        };
        var seenGroups = {};
        opponents = opponents || [];
        for (var i = 0; i < opponents.length; i++) {
            if (opponents[i].rosterKind === 'humanoid') {
                continue;
            } else if (opponents[i].rosterKind === 'nonhuman') {
                stats.nonhuman++;
            }
            var gid = opponents[i].sourceGroupId;
            if (gid && !seenGroups[gid]) {
                seenGroups[gid] = true;
                stats.groups++;
            }
        }
        return stats;
    }

    function renderDetailMeta(card, opponents) {
        if (!S._detailMetaEl || !card) return;
        if (card.isHiddenChallenge) {
            S._detailMetaEl.innerHTML =
                '<span class="arena-meta-chip arena-meta-hidden">高危混编 · 配置保密</span>' +
                '<span class="arena-meta-chip arena-meta-reward">收益 ×' + card.economyMultiplier + '</span>' +
                '<span class="arena-meta-chip">禁止重抽</span>';
            return;
        }
        var html = '';
        if (isRosterOpponents(opponents)) {
            var stats = rosterStats(opponents, card);
            // 等效预算由 Host 决定，标定四人档可以只含同一组六个实体。
            var idx = S._selectedCardIdx;
            var plan = S._activeCards[idx] === card && S._previewCache[idx] === opponents && S._previewPlan[idx];
            if (plan && plan.equivalentCount > 0) stats.equivalent = plan.equivalentCount;
            html += '<span class="arena-meta-chip arena-meta-equivalent">等效 ×' + stats.equivalent + '</span>';
            html += '<span class="arena-meta-chip arena-meta-actual">实体 ×' + stats.actual + '</span>';
            if (stats.groups > 0) {
                html += '<span class="arena-meta-chip arena-meta-group">怪物组 ×' + stats.groups + '</span>';
            }
        } else {
            html += '<span class="arena-meta-chip">' + (card.isEscalation ? '首波' : '对手') + ' ×' + card.opponentCount + '</span>';
        }
        // 经济（押金/奖金）唯一归属 CommitBar 状态条：meta 只留阵容/等级/波数规则语义，消灭一处三显
        html += '<span class="arena-meta-chip">等级 ' + card.levelMin + '—' + card.levelMax + '</span>';
        if (card.isEscalation) {
            html += '<span class="arena-meta-chip arena-meta-escalation">奖池押注 · 最高 ' + (card.maxWaves || 10) + ' 波</span>';
        }
        S._detailMetaEl.innerHTML = html;
    }

    // roster 小队（M2）：无装备/技能，渲简版行（头像 + 名/级 + roster 标 + 家族注）。
    function renderMonsterOpponents(opponents) {
        var card = (S._selectedCardIdx >= 0) ? S._activeCards[S._selectedCardIdx] : null;
        renderDetailMeta(card, opponents);
        var stats = rosterStats(opponents, card);
        // 等效/实体/怪物组统计只由 meta 芯片承载（旧 roster-brief 与芯片逐字重复，已裁）
        var html = '';
        for (var i = 0; i < opponents.length; i++) {
            var opp = opponents[i];
            var tagText = opp.rosterKind === 'humanoid'
                ? '佣兵'
                : (opp.sourceGroupId
                    ? ('怪物组 ' + (opp.sourceGroupMemberIndex || 1) + '/' + (opp.sourceGroupMemberTotal || stats.nonhuman || 1))
                    : '怪物');
            var noteText = ArenaPreviewAuthority.rosterDisplaySpritename(opp);
            if (opp.sourceGroupName && opp.rosterKind !== 'humanoid') noteText += ' · ' + opp.sourceGroupName;
            html += '<div class="arena-opp-row arena-opp-row-monster" data-opp-index="' + i + '">';
            html += '<div class="arena-opp-portrait arena-opp-portrait-monster arena-opp-portrait-loading" data-arena-opp-portrait="' + i + '"><img alt="" draggable="false"></div>';
            html += '<div class="arena-opp-main">';
            html += '<div class="arena-opp-topline">';
            html += '<span class="arena-opp-name">' + ArenaCore.escapeHtml(opp.name) + '</span>';
            html += '<span class="arena-opp-level">LV. ' + opp.level + '</span>';
            html += '<span class="arena-opp-monster-tag">' + ArenaCore.escapeHtml(tagText) + '</span>';
            html += '</div>';
            html += '<div class="arena-opp-monster-note">' + ArenaCore.escapeHtml(noteText) + '</div>';
            html += '</div></div>';
        }
        releaseBrowseTooltips(S._detailOpponentsEl);
        S._detailOpponentsEl.innerHTML = html;
        renderStageForCurrentMode(opponents);
        mountDetailPortraits(opponents);
    }

    function renderOpponents(opponents) {
        var card = (S._selectedCardIdx >= 0) ? S._activeCards[S._selectedCardIdx] : null;
        if (card && card.isHiddenChallenge) {
            // 异步回包到达时也保持保密；占位不进入成员渲染或肖像链。
            renderDecisionForCard(S._selectedCardIdx);
            return;
        }
        if (card && card.isEscalation) {
            renderDetailMeta(card, null);
            releaseBrowseTooltips(S._detailOpponentsEl);
            S._detailOpponentsEl.innerHTML = '<div class="arena-hidden-briefing">'
                + '<div class="arena-hidden-briefing-title">逐波迎战 · 奖池押注</div>'
                + '<div class="arena-hidden-briefing-list">'
                + '<div class="arena-hidden-briefing-row"><span>首波规模</span><b>×' + card.opponentCount + '</b></div>'
                + '<div class="arena-hidden-briefing-row"><span>敌方成员</span><b>入场后按波次确定</b></div>'
                + '<div class="arena-hidden-briefing-row"><span>波间抉择</span><b>领取奖池离场，或继续下一波挑战</b></div>'
                + '</div></div>';
            renderStageForCurrentMode([]);
            return;
        }
        renderDetailMeta(card, opponents);
        // roster 小队：走简版渲染（无装备/技能 hover）
        if (isRosterOpponents(opponents)) {
            renderMonsterOpponents(opponents);
            return;
        }
        var html = '';
        for (var i = 0; i < opponents.length; i++) {
            var opp = opponents[i];
            html += '<div class="arena-opp-row" data-opp-index="' + i + '">';
            html += '<div class="arena-opp-portrait arena-opp-portrait-loading" data-arena-opp-portrait="' + i + '"><img alt="" draggable="false"></div>';
            html += '<div class="arena-opp-main">';
            html += '<div class="arena-opp-topline">';
            html += '<span class="arena-opp-name">' + ArenaCore.escapeHtml(opp.name) + '</span>';
            html += '<span class="arena-opp-level">LV. ' + opp.level + '</span>';
            // 战力速览：实装件数/技能数右对齐弱化呈现，辅助一眼判断威胁（取代数格子）
            html += '<span class="arena-opp-loadout">装备 ' + opp.equips.length
                + ((opp.skills && opp.skills.length) ? (' · 技能 ' + opp.skills.length) : '') + '</span>';
            html += '</div>';
            html += '<div class="arena-opp-equips">';
            // 只渲染实装槽（按槽位排序）：空槽折叠——11 槽占位墙是右栏最大噪音源；
            // 槽位身份由 hover tooltip 承载，概览计数由 topline「装备 N」承载
            var sortedEquips = opp.equips.slice().sort(function(a, b) { return a.slot - b.slot; });
            if (!sortedEquips.length) {
                html += '<span class="arena-equip-none">无装备</span>';
            }
            for (var ei = 0; ei < sortedEquips.length; ei++) {
                var eq = sortedEquips[ei];
                // 注意：raw 是完整编码字符串（含 ##tier #mods），用作 tooltip 查询和 cache key
                //       icon 是图标资产 key（多装备可共用一张图），displayname 才是用户可见名
                var raw = eq.raw || eq.name;
                var iconKey = eq.icon || eq.name;
                var displayName = eq.displayname || eq.name;
                var iconHtml = (typeof Icons !== 'undefined' && Icons.html)
                    ? Icons.html(iconKey, '', ' onerror="this.style.display=\'none\'"')
                    : '';
                iconHtml = iconHtml
                    ? iconHtml
                    : '<span class="arena-equip-fallback">' + ArenaCore.escapeHtml(displayName.charAt(0)) + '</span>';
                // 不设 title 属性：避免浏览器原生 tooltip 与 PanelTooltip 富文本重叠显示
                html += '<div class="arena-equip-cell"' +
                        ' data-eq-raw="' + ArenaCore.escapeAttr(raw) + '"' +
                        ' data-eq-displayname="' + ArenaCore.escapeAttr(displayName) + '"' +
                        ' data-eq-icon="' + ArenaCore.escapeAttr(iconKey) + '"' +
                        ' data-eq-level="' + eq.level + '">' +
                        iconHtml +
                        '<span class="arena-equip-level">' + eq.level + '</span>' +
                    '</div>';
            }
            html += '</div>'; // equips
            // 技能行：复用战队-佣兵界面技能成果（烘焙图标 + 占位字 + 等级 + hover tooltip）
            html += buildOppSkillsHtml(opp.skills);
            html += '</div>'; // arena-opp-main
            html += '</div>'; // arena-opp-row
        }
        releaseBrowseTooltips(S._detailOpponentsEl);
        S._detailOpponentsEl.innerHTML = html;
        renderStageForCurrentMode(opponents);
        mountDetailPortraits(opponents);

        var tooltipScope = browseTooltipScope();
        // 装备密集格 → dense-inspect；回包、滚轮和 owner 切换都由共享绑定管理。
        var cells = S._detailOpponentsEl.querySelectorAll('.arena-equip-cell[data-eq-raw]');
        for (var c = 0; c < cells.length; c++) {
            bindEquipmentTooltip(tooltipScope, cells[c]);
        }
        // 技能只有单行摘要，显式保留 simple-tooltip；烘焙图加载失败仍回退占位字。
        var skillCells = S._detailOpponentsEl.querySelectorAll('.arena-skill-cell[data-skill-name]');
        for (var sc = 0; sc < skillCells.length; sc++) {
            bindSkillTooltip(tooltipScope, skillCells[sc]);
        }
        var skillImgs = S._detailOpponentsEl.querySelectorAll('.arena-skill-cell-baked .arena-skill-icon');
        for (var si = 0; si < skillImgs.length; si++) {
            skillImgs[si].addEventListener('error', onSkillImgError);
        }
    }

    // ════════════════════════════════════════════════════════════════════════════
    // 对手技能渲染（复用 merc 技能图标范式：Icons.html 烘焙图 → 占位字回退 → 等级 + tooltip）
    // 优雅降级：opp.skills == null（AS2 未回传 / 未重编译）→ 整段省略；空数组 → "无技能"。
    // tooltip 数据走 data-* 属性（避免 HTML 入属性的转义陷阱），hover 时现拼富文本。
    // ════════════════════════════════════════════════════════════════════════════
    function buildOppSkillsHtml(skills) {
        if (skills == null) return '';
        var inner;
        if (!skills.length) {
            inner = '<span class="arena-opp-skills-empty">无技能</span>';
        } else {
            inner = '';
            for (var i = 0; i < skills.length; i++) inner += buildSkillCellHtml(skills[i]);
        }
        return '<div class="arena-opp-skills">' +
                '<span class="arena-opp-skills-cap">技能</span>' +
                '<div class="arena-opp-skills-flow">' + inner + '</div>' +
            '</div>';
    }

    function buildSkillCellHtml(sk) {
        var name = String(sk.name || '');
        var level = sk.level || 1;
        var imgHtml = (name && typeof Icons !== 'undefined' && Icons.html)
            ? Icons.html(name, 'arena-skill-icon')
            : '';
        var cls = 'arena-skill-cell' + (imgHtml ? ' arena-skill-cell-baked' : '');
        return '<div class="' + cls + '"' +
                ' data-skill-name="' + ArenaCore.escapeAttr(name) + '"' +
                ' data-skill-level="' + level + '"' +
                ' data-skill-type="' + ArenaCore.escapeAttr(String(sk.type || '')) + '"' +
                ' data-skill-trait="' + ArenaCore.escapeAttr(String(sk.trait || '')) + '"' +
                ' data-skill-cd="' + (sk.cooldown || 0) + '"' +
                ' data-skill-cost="' + (sk.cost || 0) + '">' +
                '<span class="arena-skill-glyph">' + ArenaCore.escapeHtml(String(sk.type || '技').charAt(0)) + '</span>' +
                imgHtml +
                '<span class="arena-skill-level">' + level + '</span>' +
            '</div>';
    }

    function bindSkillTooltip(scope, cell) {
        if (!scope || !scope.bindAsync || !cell) return;
        var model = {
            name:cell.getAttribute('data-skill-name') || '',
            level:cell.getAttribute('data-skill-level') || '1',
            type:cell.getAttribute('data-skill-type') || '',
            trait:cell.getAttribute('data-skill-trait') || '',
            cooldown:cell.getAttribute('data-skill-cd') || '0',
            cost:cell.getAttribute('data-skill-cost') || '0'
        };
        scope.bindAsync(cell, {
            key:'arena-skill:' + model.name + '|' + model.level,
            item:model,
            profile:'simple-tooltip',
            events:'mouse',
            renderBasic:function(value) {
                return '<div class="kshop-tt-rich"><div class="kshop-tt-desc">' +
                    '<div class="kshop-tt-header"><b>' + ArenaCore.escapeHtml(value.name) + '</b>' +
                        ' <span class="kshop-tt-dim">Lv.' + ArenaCore.escapeHtml(value.level) + '</span></div>' +
                    '<div class="kshop-tt-dim">' + ArenaCore.escapeHtml(value.type + (value.trait ? ' · ' + value.trait : '')) + '</div>' +
                    '<div class="kshop-tt-dim">冷却 ' + ArenaCore.escapeHtml(value.cooldown) + 's · 消耗 ' +
                        ArenaCore.escapeHtml(value.cost) + ' MP</div>' +
                '</div></div>';
            }
        });
    }

    // 烘焙图加载失败：移除 img + 去 baked 类（露出占位字 + 还原虚线样式），与 merc 一致
    function onSkillImgError(e) {
        var img = e.currentTarget;
        var cell = img.parentNode;
        if (cell) cell.classList.remove('arena-skill-cell-baked');
        if (img.parentNode) img.parentNode.removeChild(img);
    }

    // ════════════════════════════════════════════════════════════════════════════
    // 装备 Tooltip — kshop 范式：immediate basic html + async rich fetch + cache
    // ════════════════════════════════════════════════════════════════════════════
    function bindEquipmentTooltip(scope, cell) {
        if (!scope || !scope.bindAsync || !cell) return;
        var raw = cell.getAttribute('data-eq-raw');
        var displayName = cell.getAttribute('data-eq-displayname') || raw;
        var iconKey = cell.getAttribute('data-eq-icon') || '';
        var level = Number(cell.getAttribute('data-eq-level'));
        if (!raw) return;
        var key = raw + '|' + level;
        var model = {raw:raw,displayName:displayName,iconKey:iconKey,level:level,key:key};
        scope.bindAsync(cell, {
            key:key,
            item:model,
            cache:S._ttCache,
            profile:'dense-inspect',
            events:'mouse',
            renderBasic:function(value) {
                return buildBasicTooltipHtml(value.displayName, value.level, value.iconKey);
            },
            renderRich:function(value, response) {
                return buildRichTooltipHtml(response, value.iconKey);
            },
            renderFailure:function(value) {
                return buildBasicTooltipHtml(value.displayName, value.level, value.iconKey);
            },
            fetch:function(value, callback) {
                requestEquipTooltip(value.raw, value.level, value.key, callback);
            }
        });
    }

    // 基础态（loading）：仅 hover 即时显示，等 Flash 富文本回包后被 buildRichTooltipHtml 覆盖
    // 用 kshop-tt-* 类，与商城 / 情报 panel 视觉一致
    function buildBasicTooltipHtml(displayName, level, iconKey) {
        var iconHtml = PanelTooltip.dynamicIconHtml(iconKey);
        var iconBlock = iconHtml
            ? '<div class="kshop-tt-icon">' + iconHtml + '</div>'
            : '';
        return '<div class="kshop-tt-rich arena-tt-basic">' +
                iconBlock +
                '<div class="kshop-tt-desc">' +
                    '<div class="kshop-tt-header"><b>' + ArenaCore.escapeHtml(displayName) + '</b>' +
                        ' <span class="kshop-tt-dim">Lv.' + level + '</span></div>' +
                    '<div class="kshop-tt-loading">加载中…</div>' +
                '</div>' +
            '</div>';
    }

    // 富文本态：TooltipComposer 的 introHTML/descHTML 已含 displayname header，不再外加。
    // arena 显示的是玩家身上的装备（武器/护甲/技能/药剂），AS2 端全部走 applyIntroLayout 的
    // wide 分支（BASE_NUM=200），所以不传 layoutType（buildItemRichHtml 默认 wide）。
    function buildRichTooltipHtml(data, iconKey) {
        return PanelTooltip.buildItemRichHtml({
            iconHtml:  PanelTooltip.dynamicIconHtml(iconKey),
            iconUrl:   PanelTooltip.staticIconUrl(iconKey),
            introHTML: data.introHTML,
            descHTML:  data.descHTML,
            document:  data.document,
            rootClass: 'arena-tt-rich'
        });
    }

    function requestEquipTooltip(raw, level, key, callback) {
        var reqId = 'arena_tt_' + (++S._reqSeq) + '_' + S._session;
        S._pendingReq[reqId] = function(resp) {
            if (!resp || !resp.success) {
                callback(resp || {success:false,error:'tooltip_failed'});
                return;
            }
            var result = {
                success:true,
                descHTML: resp.descHTML || '',
                introHTML: resp.introHTML || '',
                document: resp.document,
                displayname: resp.displayname || '',
                itemName: resp.itemName || raw
            };
            S._ttCache[key] = result;
            callback(result);
        };
        Bridge.send({
            type: 'panel',
            panel: 'arena',
            cmd: 'equip_tooltip',
            callId: reqId,
            raw: raw,
            level: level
        });
    }

    // ════════════════════════════════════════════════════════════════════════════
    // UI 更新
    // ════════════════════════════════════════════════════════════════════════════
    function updateMoneyDisplay(money) {
        if (money == null) {
            S._moneyEl.textContent = '--';
            return;
        }
        S._moneyEl.textContent = ArenaCore.formatMoney(money);
    }

    // 卡片状态机（P2）：卡面不再承载按钮，逐卡状态只剩两个投影
    //   - 整卡灰类 arena-card-disabled：仅按 money 判断（视觉降权，不阻断选中/查看——
    //     钱不够也允许选中看阵容，commit 阻断原因由右栏 CommitBar 投影）
    //   - 选中态 arena-card-selected + aria-selected（updateCardSelection）
    // commit 可用性统一归 updateCommitBar（busy / 选中 / preview / 金钱逐档判定）。
    function updateCardStates() {
        updateRerollAllButton();
        var money = (S._snapshot && S._snapshot.money != null) ? S._snapshot.money : null;
        for (var i = 0; i < S._activeCards.length; i++) {
            if (S._activeCards[i].isCustom) {
                ArenaCustomEditor.refreshCustomMatchCard();
                continue;
            }
            var deposit = S._activeCards[i].deposit;
            setCardVisualDisabled(i, money != null && money < deposit);
        }
        updateCardSelection();
        updateCommitBar();
    }

    function setCardVisualDisabled(index, disabled) {
        var cardEl = S._cardEls[index];
        if (!cardEl) return;
        cardEl.classList.toggle('arena-card-disabled', disabled);
        if (disabled) cardEl.setAttribute('data-unaffordable', '1');
        else cardEl.removeAttribute('data-unaffordable');
    }

    // 导出：仅被其它 arena 模块 / facade 引用的名字
    window.ArenaChallengeBrowser = {
        buildBrowseViews: buildBrowseViews,
        buildCards: buildCards,
        resetCardRuntimeState: resetCardRuntimeState,
        rebuildForMode: rebuildForMode,
        buildFallenCards: buildFallenCards,
        stableCardKey: stableCardKey,
        renderCardSummary: renderCardSummary,
        renderDetailMeta: renderDetailMeta,
        renderOpponents: renderOpponents,
        setDetailTab: setDetailTab,
        focusOpponentInDetails: focusOpponentInDetails,
        disposeTooltips: disposeTooltips,
        updateMoneyDisplay: updateMoneyDisplay,
        updateCardStates: updateCardStates
    };
})();
