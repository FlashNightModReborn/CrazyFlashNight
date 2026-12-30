/**
 * MercTeamController — 佣兵 tab 的双栏工作台控制器（Phase C 重写，结构对齐 pet-panel.js）。
 *
 * 视图地图（设计 §3.2，profile = catalog-decision）：
 *  - roster（默认）：左栏名册（K-A 起单栏宽行卡 buildMercRowCard：小纸娃娃头像 +
 *    名称/元信息 + 装备带 11 槽 + 右侧直操——Phase J 起技能带下卡，对齐旧版
 *    「技能不上卡」，技能详情由右栏 / 培养页承担；世界内雇佣候选置顶带「候选」
 *    标识；名册网格挂 GridDensityController panelId='team-merc'，compact 收成
 *    [小头像 + 名称/等级 + 迷你装备行] 宽行），右栏决策面（中号纸娃娃、名称/等级/状态、
 *    关键属性摘要、出战 · 休息（阵亡→复活 · 复活币×1）、「培养 →」）；
 *  - hire（雇佣市场）：左栏等级定位 chips + 无缝下滑佣兵池（触底加载、哨兵行、按等级升序；
 *    网格挂同一 GridDensityController；卡与名册同 buildMercRowCard 骨架，右侧区改价格牌），
 *    右栏候选预览对齐培养页
 *    信息量（纸娃娃 / 性格特质六维 / 战斗技能全量 / 装备格只读 / 价格）+ CommitBar 唯一主 CTA「确认雇佣」；
 *  - detail（培养）：SecondaryPage 覆盖 body（两栏：左栏纸娃娃整列 + 内嵌 inspection 相机
 *    （K-B-2 起控件横排置顶于造型预览 section 内顶缘，视口全宽展示；
 *    滚轮 / 拖拽 / 键盘缩放平移，transform 只作用 exact Canvas，退出培养页即停用清零），
 *    右栏纵向滚动列依次 性格特质 → 战斗技能 → 装备调配 11 槽（2026-08-23 起槽 6..15 可写托管，手雷槽 16 只读）；出战/复活、解雇在 header）。
 *
 * 协议零改动（AS2 为数据权威，JS 纯展示层）：panel='mercs'；cmd 全集保持
 * snapshot / hire_list / hire / deploy / dismiss / revive / equip_tooltip，
 * 以及世界内雇佣通道 world_hire（消息与错误码映射照原样）；
 * callId 请求-响应、_pendingReq、_session 迟到回包守卫语义原样保留。
 */
(function() {
    'use strict';

    // ── 依赖 fail-fast：缺共享层直接报错，不做半初始化 ──
    // MercPortraits 内部仍对 DressupDollRenderer / AssetTimeline 缺失做 fail-soft；这里只守共享入口。
    if (typeof TeamShared === 'undefined'
            || typeof Workbench === 'undefined'
            || typeof WorkbenchComponents === 'undefined'
            || typeof PanelScale === 'undefined'
            || typeof MercData === 'undefined'
            || typeof MercPortraits === 'undefined') {
        throw new Error('merc-panel.js 需要先加载 team/team-shared.js、workbench 共享层、panel-scale.js、merc-data.js 与 merc-portrait-renderer.js');
    }

    var DESIGN_W = 1024;
    var DESIGN_H = 576;
    var CANDIDATE_SLOT = -2;        // 世界内雇佣候选的选中哨兵（真实 slotIndex ≥ 0，-1 为未选中）
    var LEVEL_JUMPS = [20, 40, 60, 80];
    var HIRE_SCROLL_TRIGGER = 220;  // 距底部多少 px 触发无缝加载（与现役一致）

    // mercenaries.json equiplocked → merc[19].装备锁定：AS2 权威拒绝写，Web 只投影同一原因
    var EQUIP_LOCKED_REASON = '该佣兵装备已锁定';

    // 培养页 live canvas 复用共享 MercPortraits 状态构建；卡片/右栏快照也统一走该模块。
    var DRESSUP_BODY_FIT_FIELDS = MercPortraits.BODY_FIT_FIELDS;
    var DRESSUP_BATTLE_STATE = MercPortraits.BATTLE_STATE;

    // 语义音效命令式入口（契约 §8）：仅本地拦截 / 权威结果不可知路径使用，其余走 data-audio-cue 与 Toast severity
    function cue(name) {
        var A = window.BootstrapAudio;
        if (A && typeof A.cue === 'function') A.cue(name);
    }

    // ── 状态 ──
    var _el = null, _scaleEl = null, _scaleHandle = null;
    var _shell = null, _helpAction = null, _density = null, _densityToggle = null;
    var _tooltipScope = null;
    var _closeButton = null;

    var _snapshot = null;
    var _hiredMercs = [];
    // _pendingReq 注册表随传输层下沉，由 TeamShared.createPanelRequester 实例内部持有
    var _reqSeq = 0;
    var _session = 0;
    var _panelInstanceId = '';
    var _busy = false;
    // 写结果未知时只保留一个 instance-bound 对账锁。Merc 的 deploy 是 toggle，
    // 因而 timeout 后绝不能让玩家凭旧 UI 重放；锁跨 controller close/rebind 保留，
    // replacement 只迁移 capability、不会清锁。epoch 用来拒绝未知写之前已发出的旧 snapshot。
    // _busy 只表示短时在飞操作；对账锁不得复用它，否则 snapshot 持续失败时会连 close/tab
    // 一起锁死。所有写入口显式同时检查 _busy 与 _reconcileLatch。
    var _reconcileLatch = null;
    var _reconcileEpochSeq = 0;
    var _reconcileSnapshotInFlight = null;
    var _reconcileRetryTimer = null;
    var _hireCandidate = null;      // 世界内雇佣候选（NPC 处，置顶在 roster 顶部的卡；null=普通管理）
    var _firstSnapshot = true;
    var _loadError = '';

    var _view = 'roster';           // roster | hire
    var _selectedSlot = -1;         // -1 未选中；CANDIDATE_SLOT 候选；否则 slotIndex
    var _searchQuery = '';
    var _selectionClearedByFilter = false;
    var _searchInput = null;
    var _ttCache = {};              // (raw|level) → {descHTML, introHTML, displayname, itemName}（协议缓存原样）

    // ── 佣兵装备托管（二期 2026-08-24 起 LoadoutPicker 常驻接入）：picker 视图实例 /
    // picker 绑定的佣兵 slotIndex / 候选请求序号栅栏 / 最近一次候选响应的权威 revision /
    // 最近一次写响应的背包快照对账（写在飞投影由 picker setWritePending 承担）──
    var _loadoutPicker = null;
    var _loadoutPickerMerc = -1;
    var _loadoutCandidatesSeq = 0;
    var _loadoutCandidatesRevision = 0;
    var _lastLoadoutInventory = null;

    // 雇佣市场（无缝下滑分页）
    var _hirePage = 1;
    var _hireTotalPages = 1;
    var _hireTotalCount = 0;
    var _hireMinLevel = 0;          // 等级快速定位：0=全部，>0 时首次请求带 minLevel 让 AS2 跳页
    var _hireMaxLevel = 0;          // 可见池最高等级（回包下发，用于禁用超出范围的定位钮）
    var _hireData = [];
    var _hireLoaded = false;        // 首包已返回（区分「加载中」与「真空池」）
    var _hireError = '';
    var _selectedPoolIdx = -1;

    // DOM refs / 视图对象
    var _rosterLeftRoot = null, _rosterRightRoot = null;
    var _hireLeftRoot = null, _hireRightRoot = null;
    var _gridEl = null, _rosterScrollEl = null, _detailEl = null;
    var _hireChipsEl = null, _hireGridEl = null, _hireScrollEl = null, _hireSentinelEl = null, _hirePreviewEl = null;
    var _rosterL = null, _rosterR = null, _hireL = null, _hireR = null;
    var _commitBar = null;
    var _detailPage = null, _detailBodyEl = null, _detailTitleEl = null, _detailChipsEl = null;
    var _detailActionsEl = null, _detailDressupHost = null;
    var _detailRightEl = null, _detailTabsEl = null, _detailDollViewport = null, _detailDollControls = null;
    var _detailCamera = null;       // 内嵌 inspection 瞬态相机（随 detail canvas 建销）
    var _detailSlot = -1;
    var _detailTab = 'profile';     // profile | loadout

    // 培养页保留单个 live renderer；卡片/右栏快照由共享 MercPortraits 缓存与销毁。
    var _dressupManifest = null;
    var _dressupDetailRenderer = null;
    var _dressupDetailCanvas = null;

    // ═══════════════════════════════════════════════════════════
    // DOM 创建 / 生命周期
    // ═══════════════════════════════════════════════════════════
    function createDOM(container) {
        _el = document.createElement('div');
        _el.className = 'team-child team-merc-child';
        _scaleEl = document.createElement('div');
        _scaleEl.className = 'panel-scale-shell team-merc-scale-shell';
        _el.appendChild(_scaleEl);
        container.appendChild(_el);
        return _el;
    }

    function onOpen(el, initData) {
        initData = initData || {};
        _session++;
        _panelInstanceId = String(initData.panelInstanceId || '');
        if (_reconcileLatch && _panelInstanceId
                && _reconcileLatch.panelInstanceId !== _panelInstanceId) {
            // replacement 只替换 Web capability，不改变 AS2 权威状态；未知写锁随
            // 当前 owner 迁移，直到 replacement 自己发出的 fresh snapshot 完成对账。
            _reconcileLatch.panelInstanceId = _panelInstanceId;
        }
        _hireCandidate = initData.hireCandidate || null;
        clearPendingRequests();
        clearReconcileRetry();
        _reconcileSnapshotInFlight = null;
        _busy = false;
        _snapshot = null;
        _hiredMercs = [];
        _hirePage = 1;
        _hireTotalPages = 1;
        _hireTotalCount = 0;
        _hireMinLevel = 0;
        _hireMaxLevel = 0;
        _hireData = [];
        _hireLoaded = false;
        _hireError = '';
        _selectedSlot = _hireCandidate ? CANDIDATE_SLOT : -1;
        _selectionClearedByFilter = false;
        _selectedPoolIdx = -1;
        _detailSlot = -1;
        _ttCache = {};
        _firstSnapshot = true;
        _loadError = '';

        teardownView(false);
        _tooltipScope = (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.createScope)
            ? PanelTooltip.createScope('team-merc', {profile:'simple-tooltip'}) : null;
        buildShell(initData);
        buildRosterViews();
        _shell.mountInitial(_rosterL, _rosterR);
        if (_scaleHandle) { _scaleHandle.detach(); _scaleHandle = null; }
        _scaleHandle = PanelScale.attach(_scaleEl, DESIGN_W, DESIGN_H);
        _shell.setStatus('读取中', Workbench.WorkbenchState.LOADING);
        projectReconcileLock();
        renderRosterGrid();
        renderDetail();
        requestSnapshot();
        // 预加载图标 manifest（首次打开且未加载时发起 fetch，与其他面板共享缓存）
        if (typeof Icons !== 'undefined') Icons.load(function(){});
    }

    function onClose() {
        _session++;
        _panelInstanceId = '';
        clearPendingRequests();
        clearReconcileRetry();
        _reconcileSnapshotInFlight = null;
        _busy = false;
        _snapshot = null;
        _hiredMercs = [];
        _hireData = [];
        _ttCache = {};
        // MercPortraits 的着装快照缓存跨面板会话复用；节点 token 会阻断迟到渲染。
        _selectedSlot = -1;
        _selectedPoolIdx = -1;
        _detailSlot = -1;
        _searchQuery = '';
        _searchInput = null;
        teardownView(true);
        if (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.hide) PanelTooltip.hide();
    }

    function requestClose() {
        // pending 操作期间阻止关闭，防止状态泄漏（对齐 pet 模式）；用户动作守卫给可读反馈
        if (_busy) { notifyBusy(); return; }
        if (window.TeamPanelHost && TeamPanelHost.requestClose) {
            TeamPanelHost.requestClose();
            return;
        }
        // 佣兵只是 team 的嵌套视图，不拥有外层面板关闭能力。旧文档缺少
        // TeamPanelHost 时必须保持可见并等待重新挂载，不能本地关闭后让 Host
        // 继续持有一个用户看不到的 team 实例。
        TeamShared.toast('关闭通道不可用，请重新打开战队面板。', 'error');
    }

    // 视图 teardown：销毁壳 / 组件 / tooltip 域 / 纸娃娃 live canvas，清空 DOM 引用；幂等。
    function teardownView(detachScale) {
        destroyDetailDressup();
        if (_density) { _density.destroy(); _density = null; }
        _densityToggle = null;
        if (_detailPage) { _detailPage.destroy(); _detailPage = null; }
        _detailBodyEl = null; _detailTitleEl = null; _detailChipsEl = null;
        _detailActionsEl = null; _detailDressupHost = null;
        _detailRightEl = null; _detailTabsEl = null; _detailDollViewport = null; _detailDollControls = null;
        _detailTab = 'profile';
        if (_commitBar) { _commitBar.destroy(); _commitBar = null; }
        if (_helpAction) { _helpAction.destroy(); _helpAction = null; }
        if (_tooltipScope) { _tooltipScope.dispose(); _tooltipScope = null; }
        if (_shell) { _shell.destroy(); _shell = null; }
        _closeButton = null;
        _rosterL = null; _rosterR = null; _hireL = null; _hireR = null;
        _rosterLeftRoot = null; _rosterRightRoot = null;
        _hireLeftRoot = null; _hireRightRoot = null;
        _gridEl = null; _rosterScrollEl = null; _detailEl = null;
        _hireChipsEl = null; _hireGridEl = null; _hireScrollEl = null;
        _hireSentinelEl = null; _hirePreviewEl = null;
        _view = 'roster';
        if (_scaleEl) Workbench.clearElement(_scaleEl);
        if (detachScale !== false && _scaleHandle) { _scaleHandle.detach(); _scaleHandle = null; }
    }

    // ═══════════════════════════════════════════════════════════
    // 壳与 header（tab 条 → 密度切换 → 帮助 → 关闭）
    // ═══════════════════════════════════════════════════════════
    function buildShell(initData) {
        _shell = new Workbench.DualPaneShell({
            profile: 'catalog-decision',
            title: '佣兵管理',
            subtitle: '',
            status: '读取中',
            leftLabel: '名册',
            rightLabel: '决策',
            flowLabel: '佣兵',
            eyebrow: '战队',
            // 官方 opt-out（WB129 合规）：pane 自带单行控件条承担标签职能，关闭壳级 L/R marker
            slotMarkers: false
        });
        var root = _shell.getRoot();
        root.classList.add('team-workbench');
        root.setAttribute('data-workbench-skin', 'team');
        root.setAttribute('data-team-roster', 'mercenary');
        _scaleEl.appendChild(root);

        // header actions 顺序固定：tab 条（team 壳层传入，必须是第一个）→ 密度切换 → 帮助 → 关闭
        if (initData.tabNav) _shell.addHeaderAction(initData.tabNav);

        _density = new Workbench.GridDensityController({ panelId: 'team-merc', compactClass: 'team-grid-compact' });
        _densityToggle = _density.createToggle();
        _densityToggle.setAttribute('aria-label', '佣兵名册布局');
        var densityLabel = _densityToggle.querySelector('.item-grid-mode-label');
        if (densityLabel) densityLabel.textContent = '名册';
        _shell.addHeaderAction(_densityToggle);

        _helpAction = new WorkbenchComponents.HelpAction({ shell: _shell, spec: helpSpec() });

        _closeButton = button('×', 'workbench-close-btn', requestClose);
        _closeButton.setAttribute('aria-label', '关闭战队面板');
        _closeButton.setAttribute('data-audio-cue', 'back');
        _shell.addHeaderAction(_closeButton);
    }

    function helpSpec() {
        return {
            kind: 'workbench-help',
            kicker: '战队',
            title: '佣兵管理帮助',
            ariaLabel: '佣兵管理帮助',
            message: '名册点选佣兵卡后，右栏可出战 · 休息（阵亡佣兵改为复活，消耗 1 枚复活币，余额不足会写明原因）、'
                + '查看性格特质 / 战斗技能 / 装备概要；「培养 →」进入培养页查看造型预览、六维特质、完整技能与'
                + '装备调配（选中候选装备可查看结构化属性对比，支持交付 / 替换 / 取回托管装备，也可屏蔽或恢复佣兵自带预设装备且不进入玩家背包，手雷不参与），解雇也在培养页。',
            detail: '「＋ 雇佣佣兵」打开雇佣市场：左侧按等级定位（全部 / Lv.20+ / 40+ / 60+ / 80+）并无缝下滑浏览，'
                + '右侧确认价格与余额后提交唯一「确认雇佣」。佣兵栏已满 / 金币不足 / K点不足会写明原因且不可提交；'
                + '世界内雇佣候选以「候选」卡置顶，契约金满足即可在右栏确认。'
        };
    }

    // ═══════════════════════════════════════════════════════════
    // 视图对象（壳 view host 协议）
    // ═══════════════════════════════════════════════════════════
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

    function buildRosterViews() {
        _rosterLeftRoot = document.createElement('div');
        _rosterLeftRoot.className = 'workbench-view team-merc-view';
        // Phase F 排版收紧 + Phase G1 壳级 marker opt-out：pane 内不再重复大标题，
        // chrome 收敛为单行控件条（雇佣入口）
        var paneHeader = document.createElement('div');
        paneHeader.className = 'team-pane-header';
        var tools = document.createElement('div');
        tools.className = 'team-pane-tools';
        var hireEntry = button('＋ 雇佣佣兵', 'team-pane-btn team-goto-hire', enterHire);
        hireEntry.setAttribute('data-tone', 'primary');
        hireEntry.setAttribute('aria-label', '打开雇佣市场');
        hireEntry.setAttribute('data-audio-cue', 'activate');
        tools.appendChild(hireEntry);
        _searchInput = document.createElement('input');
        _searchInput.type = 'search';
        _searchInput.className = 'team-roster-search';
        _searchInput.placeholder = '搜佣兵名称';
        _searchInput.setAttribute('aria-label', '按名称搜索佣兵名册');
        _searchInput.setAttribute('data-browser-native', '1');
        var searchComposing = false;
        var applyMercSearch = function() {
            var next = String(_searchInput.value || '').trim().toLowerCase();
            if (next === _searchQuery) return;
            _searchQuery = next;
            renderRosterGrid();
        };
        _searchInput.addEventListener('compositionstart', function() { searchComposing = true; });
        _searchInput.addEventListener('compositionend', function() { searchComposing = false; applyMercSearch(); });
        _searchInput.addEventListener('input', function(event) {
            if (!searchComposing && !(event && event.isComposing)) applyMercSearch();
        });
        _searchInput.addEventListener('keydown', function(event) {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (searchComposing || event.isComposing || event.keyCode === 229) return;
            if (_searchInput.value) {
                event.preventDefault();
                _searchInput.value = '';
                applyMercSearch();
            } else {
                _searchInput.blur();
            }
        });
        tools.appendChild(_searchInput);
        paneHeader.appendChild(tools);
        _rosterLeftRoot.appendChild(paneHeader);

        _rosterScrollEl = document.createElement('div');
        _rosterScrollEl.className = 'team-scroll team-merc-roster-scroll';
        _rosterScrollEl.setAttribute('data-scroll-region', '');
        _gridEl = document.createElement('div');
        _gridEl.className = 'team-entity-grid team-merc-grid';
        // 卡内嵌直操真按钮，APG 明确 listbox/option 不包容嵌套交互控件——
        // 容器投 role=list，EntityTile 卡为 role=listitem（选中态 aria-current，见 fixupCardA11y）
        _gridEl.setAttribute('role', 'list');
        _gridEl.setAttribute('aria-label', '佣兵名册');
        _rosterScrollEl.appendChild(_gridEl);
        _rosterLeftRoot.appendChild(_rosterScrollEl);
        _density.register(_gridEl);

        _rosterRightRoot = document.createElement('div');
        _rosterRightRoot.className = 'workbench-view team-merc-view';
        _detailEl = document.createElement('div');
        _detailEl.className = 'team-scroll team-merc-detail';
        _detailEl.setAttribute('data-scroll-region', '');
        _rosterRightRoot.appendChild(_detailEl);

        _rosterL = simpleView('team-merc:roster', 'catalog', ['L'], _rosterLeftRoot, renderRosterGrid);
        _rosterR = simpleView('team-merc:decision', 'detail', ['R'], _rosterRightRoot, renderDetail);
    }

    function buildHireViews() {
        _hireLeftRoot = document.createElement('div');
        _hireLeftRoot.className = 'workbench-view team-merc-view';
        // Phase F 排版收紧：hire 页头并条——返回钮 + 等级 chips + 升序说明同一行 chrome（去掉大标题）
        var paneHeader = document.createElement('div');
        paneHeader.className = 'team-pane-header';
        var backBtn = button('‹ 返回名册', 'team-pane-btn team-back-roster', backToRoster);
        backBtn.setAttribute('aria-label', '返回佣兵名册');
        backBtn.setAttribute('data-audio-cue', 'back');
        paneHeader.appendChild(backBtn);

        // 等级快速定位：池按等级升序，chip 跳到对应区间起点（保持无缝下滑）
        _hireChipsEl = document.createElement('div');
        _hireChipsEl.className = 'team-merc-hire-chips';
        _hireChipsEl.setAttribute('role', 'group');
        _hireChipsEl.setAttribute('aria-label', '等级定位');
        appendLevelChip(_hireChipsEl, 0, '全部');
        for (var i = 0; i < LEVEL_JUMPS.length; i++) {
            appendLevelChip(_hireChipsEl, LEVEL_JUMPS[i], 'Lv.' + LEVEL_JUMPS[i] + '+');
        }
        var sortNote = document.createElement('span');
        sortNote.className = 'team-merc-hire-note';
        sortNote.textContent = '按等级升序';
        _hireChipsEl.appendChild(sortNote);
        paneHeader.appendChild(_hireChipsEl);
        _hireLeftRoot.appendChild(paneHeader);

        _hireScrollEl = document.createElement('div');
        _hireScrollEl.className = 'team-scroll team-merc-hire-scroll';
        _hireScrollEl.setAttribute('data-scroll-region', '');
        _hireGridEl = document.createElement('div');
        _hireGridEl.className = 'team-entity-grid team-merc-hire-grid';
        // 同名册网格（外审二轮 P2-4）：listbox→list，EntityTile 卡为 role=listitem
        _hireGridEl.setAttribute('role', 'list');
        _hireGridEl.setAttribute('aria-label', '可雇佣佣兵列表');
        _hireScrollEl.appendChild(_hireGridEl);
        // H2-4：hire 与 roster 共享同一密度状态（同 panelId='team-merc'），
        // compact 时 hire 卡收为紧凑行（头像小 + 名称/等级/价格一行），full 保持现状
        _density.register(_hireGridEl);
        // 无缝下滑：滚动触底自动加载下一页（哨兵行提示进度），无分页按钮
        _hireSentinelEl = document.createElement('div');
        _hireSentinelEl.className = 'team-merc-hire-more';
        _hireSentinelEl.hidden = true;
        _hireScrollEl.appendChild(_hireSentinelEl);
        _hireScrollEl.addEventListener('scroll', onHireScroll);
        _hireLeftRoot.appendChild(_hireScrollEl);

        _hireRightRoot = document.createElement('div');
        _hireRightRoot.className = 'workbench-view team-merc-view team-merc-hire-decision';
        _hirePreviewEl = document.createElement('div');
        _hirePreviewEl.className = 'team-scroll team-merc-hire-preview';
        _hirePreviewEl.setAttribute('data-scroll-region', '');
        _hireRightRoot.appendChild(_hirePreviewEl);
        _commitBar = new WorkbenchComponents.CommitBar({
            label: '确认雇佣',
            status: '选择左侧目标后确认',
            disabled: true,
            onCommit: onCommitHire
        });
        _commitBar.primaryButton.setAttribute('data-tone', 'primary');
        _commitBar.mount(_hireRightRoot);

        _hireL = simpleView('team-merc:hire-catalog', 'catalog', ['L'], _hireLeftRoot, renderHireGrid);
        _hireR = simpleView('team-merc:hire-commit', 'detail', ['R'], _hireRightRoot, renderHirePreview);
        updateLevelChips();
    }

    function appendLevelChip(host, min, label) {
        var chip = button(label, 'team-merc-lvl-chip', null);
        chip.setAttribute('data-min', String(min));
        chip.setAttribute('aria-pressed', min === _hireMinLevel ? 'true' : 'false');
        chip.setAttribute('aria-label', '等级定位 ' + label);
        chip.addEventListener('click', function() { onLevelChip(this); });
        host.appendChild(chip);
    }

    // ═══════════════════════════════════════════════════════════
    // 通信（team panelInstanceId capability + callId 请求-响应 + session 守卫）
    // ═══════════════════════════════════════════════════════════
    // 传输层 2026-08-23 起沉为 TeamShared.createPanelRequester（__TEAM_MERC_CONFIG__ ||
    // __TEAM_PET_CONFIG__ 的 requestTimeoutMs 覆盖、Bridge.send === true 才受理、
    // 超时合成 client_timeout、迟到回包不复活，语义不变）；
    // reconcile 对账锁仍是本 controller 私有状态机（wrapPanelResponse 包装），不进共享层。
    var _requester = TeamShared.createPanelRequester({
        panel: 'mercs',
        callIdPrefix: 'merc_',
        configKeys: ['__TEAM_MERC_CONFIG__', '__TEAM_PET_CONFIG__'],
        strictSendAccept: true,
        getSession: function() { return _session; },
        getInstanceId: function() { return _panelInstanceId; }
    });

    var MUTATION_COMMANDS = {
        hire: true,
        deploy: true,
        dismiss: true,
        revive: true,
        world_hire: true,
        // 佣兵装备托管一期：写命令沿用同一 client_timeout/timeout/delivery_unknown 锁存合同
        loadout_deliver: true,
        loadout_replace: true,
        loadout_withdraw: true,
        loadout_suppress: true
    };

    function clearPendingRequests() {
        _requester.clearPending();
    }

    function isAmbiguousMutationResponse(cmd, data) {
        if (!MUTATION_COMMANDS[cmd] || !data || data.success) return false;
        return data.error === 'client_timeout'
            || data.error === 'timeout'
            || data.error === 'delivery_unknown';
    }

    // 回包投递包装（原 deliverPanelResponse 语义）：可疑写回包先建对账锁再回调，
    // 最后确保 fresh snapshot 在飞；锁存状态机私有，共享传输层不参与。
    function wrapPanelResponse(cmd, cb) {
        return function(data) {
            var epoch = 0;
            if (isAmbiguousMutationResponse(cmd, data)) {
                epoch = latchReconcile(cmd, data.error);
            }
            if (typeof cb === 'function') cb(data);
            if (epoch) ensureReconcileSnapshot(epoch);
        };
    }

    function sendPanelMsg(cmd, extra, cb) {
        return _requester.send(cmd, extra, cb ? wrapPanelResponse(cmd, cb) : cb);
    }

    function isValidSnapshotResponse(data) {
        return !!(data && data.success === true && data.snapshot
            && typeof data.snapshot === 'object'
            && !Array.isArray(data.snapshot)
            && Array.isArray(data.snapshot.hiredMercs));
    }

    function requestSnapshot() {
        var snapSession = _session;
        var snapInstance = _panelInstanceId;
        var reconcileTicket = hasActiveReconcile() ? {
            epoch: _reconcileLatch.epoch,
            panelInstanceId: snapInstance,
            session: snapSession
        } : null;
        if (reconcileTicket) _reconcileSnapshotInFlight = reconcileTicket;
        var snapshotCallId = sendPanelMsg('snapshot', null, function(data) {
            if (snapSession !== _session || snapInstance !== _panelInstanceId) return;
            if (sameReconcileTicket(_reconcileSnapshotInFlight, reconcileTicket)) {
                _reconcileSnapshotInFlight = null;
            }
            if (!isValidSnapshotResponse(data)) {
                var snapErr = data && data.success === true ? 'malformed_response' : (data && data.error || '');
                _loadError = '获取佣兵数据失败：'
                    + (data && data.success === true
                        ? '游戏没有正确回应，请刷新后重试' : mercActionErrorText(snapErr));
                if (hasActiveReconcile()) {
                    projectReconcileLock();
                    if (reconcileTicket && isCurrentReconcileTicket(reconcileTicket)) {
                        scheduleReconcileRetry(reconcileTicket);
                    }
                } else {
                    var snapOpts = snapErr ? { code: snapErr, domain: 'merc' } : undefined;
                    if (_shell) _shell.setStatus('读取失败', Workbench.WorkbenchState.ERROR, snapOpts);
                    TeamShared.toast(_loadError, 'error', snapOpts);
                }
                renderRosterGrid();
                return;
            }
            _snapshot = data.snapshot;
            _hiredMercs = _snapshot.hiredMercs || [];
            // 实例级富注释只在同一快照内复用：托管写 / 背包 lease 随权威快照变化，旧 key 一律失效
            _ttCache = {};
            _firstSnapshot = false;
            _loadError = '';
            if (reconcileTicket && isCurrentReconcileTicket(reconcileTicket)) {
                releaseReconcile(reconcileTicket);
            }
            // 默认选中：保留旧选中（若仍在），否则候选优先、再次首个佣兵
            if (!_selectionClearedByFilter && _selectedSlot !== CANDIDATE_SLOT && !findMercBySlot(_selectedSlot)) {
                _selectedSlot = _hireCandidate ? CANDIDATE_SLOT : defaultSelectSlot();
            }
            updateHeaderMetrics();
            if (_shell) {
                if (hasActiveReconcile()) projectReconcileLock();
                else _shell.setStatus('就绪', Workbench.WorkbenchState.READY);
            }
            renderRosterGrid();
            renderDetail();
            renderDetailPage();
            // 雇佣失败对账重拉后，hire 右栏余额 / 门控显示值同步刷新
            if (_view === 'hire') renderHirePreview();
        });
        if (reconcileTicket && !snapshotCallId
                && isCurrentReconcileTicket(reconcileTicket)) {
            _reconcileSnapshotInFlight = null;
        }
    }

    function hasActiveReconcile() {
        return !!(_reconcileLatch && _panelInstanceId
            && _reconcileLatch.panelInstanceId === _panelInstanceId);
    }

    function sameReconcileTicket(left, right) {
        if (!left || !right) return false;
        return left.epoch === right.epoch
            && left.panelInstanceId === right.panelInstanceId
            && left.session === right.session;
    }

    function isCurrentReconcileTicket(ticket) {
        return !!(ticket && hasActiveReconcile()
            && ticket.epoch === _reconcileLatch.epoch
            && ticket.panelInstanceId === _panelInstanceId
            && ticket.session === _session);
    }

    function latchReconcile(cmd, error) {
        if (!_panelInstanceId) return 0;
        if (!_reconcileLatch || _reconcileLatch.panelInstanceId !== _panelInstanceId) {
            _reconcileLatch = {
                panelInstanceId: _panelInstanceId,
                epoch: ++_reconcileEpochSeq,
                cmd: cmd,
                error: error,
                hireCandidate: cmd === 'world_hire' ? _hireCandidate : null
            };
        }
        projectReconcileLock();
        cue('unknown');
        TeamShared.toast('还不确定佣兵操作是否完成，不会重复扣除；正在重新核对。', 'warning', {
            silent: true,
            code: error || 'delivery_unknown',
            domain: 'merc'
        });
        return _reconcileLatch.epoch;
    }

    function projectReconcileLock() {
        if (!_shell || !hasActiveReconcile()) return;
        _shell.getRoot().setAttribute('data-team-reconcile', 'true');
        _shell.setStatus('结果待确认，正在重新同步', Workbench.WorkbenchState.PENDING);
    }

    function releaseReconcile(ticket) {
        if (!isCurrentReconcileTicket(ticket)) return false;
        var reconciledCmd = _reconcileLatch.cmd;
        var reconciledHireCandidate = _reconcileLatch.hireCandidate;
        _reconcileLatch = null;
        _reconcileSnapshotInFlight = null;
        clearReconcileRetry();
        if (_shell) {
            _shell.getRoot().removeAttribute('data-team-reconcile');
        }
        // snapshot 只确认现役名册；未知 hire 写之前的 poolIndex 与世界候选都已过期，
        // 解锁时丢弃它们，避免玩家在旧候选上下文中再次提交同一笔权威写入。
        if (reconciledCmd === 'hire') {
            _selectedPoolIdx = -1;
            _hireData = [];
            _hireLoaded = false;
            _hirePage = 1;
            _hireTotalPages = 1;
            _hireTotalCount = 0;
            _hireMinLevel = 0;
            _hireMaxLevel = 0;
            _hireError = '';
            backToRoster();
        } else if (reconciledCmd === 'world_hire') {
            // 只消费触发未知写的 exact 候选引用；replacement 若已带来新的候选，
            // 不能被旧 epoch 的对账收尾误清。Team 外层同样用该引用做一次性清退，
            // 防止切 tab 后 candidateFor() 把旧候选重新注入 controller。
            if (reconciledHireCandidate && _hireCandidate === reconciledHireCandidate) {
                _hireCandidate = null;
                if (_selectedSlot === CANDIDATE_SLOT) _selectedSlot = defaultSelectSlot();
            }
            if (reconciledHireCandidate && window.TeamPanelHost
                    && typeof TeamPanelHost.consumeHireCandidate === 'function') {
                TeamPanelHost.consumeHireCandidate(reconciledHireCandidate);
            }
        }
        return true;
    }

    function ensureReconcileSnapshot(epoch) {
        if (!hasActiveReconcile() || _reconcileLatch.epoch !== epoch) return;
        if (_reconcileSnapshotInFlight
                && isCurrentReconcileTicket(_reconcileSnapshotInFlight)) return;
        requestSnapshot();
    }

    function scheduleReconcileRetry(ticket) {
        if (!isCurrentReconcileTicket(ticket) || _reconcileRetryTimer !== null) return;
        var cfg = window.__TEAM_MERC_CONFIG__ || window.__TEAM_PET_CONFIG__ || {};
        var configured = Number(cfg.reconcileRetryMs);
        var delay = isFinite(configured) && configured >= 50 ? configured : 1500;
        _reconcileRetryTimer = setTimeout(function() {
            _reconcileRetryTimer = null;
            if (isCurrentReconcileTicket(ticket)) ensureReconcileSnapshot(ticket.epoch);
        }, delay);
    }

    function clearReconcileRetry() {
        if (_reconcileRetryTimer !== null) clearTimeout(_reconcileRetryTimer);
        _reconcileRetryTimer = null;
    }

    // ═══════════════════════════════════════════════════════════
    // roster 视图：名册网格（EntityTile 卡 + 世界内候选置顶）
    // ═══════════════════════════════════════════════════════════
    function renderRosterGrid() {
        if (!_gridEl) return;
        var candidateShown = !!(_hireCandidate && String(_hireCandidate.name || '').toLowerCase().indexOf(_searchQuery) >= 0);
        var selectionHidden = _selectedSlot === CANDIDATE_SLOT && _searchQuery && !candidateShown;
        var prevScroll = _rosterScrollEl ? _rosterScrollEl.scrollTop : 0;
        var focusSlot = null;
        if (typeof document !== 'undefined' && document.activeElement && _gridEl.contains(document.activeElement)) {
            var focusCard = document.activeElement.closest ? document.activeElement.closest('.team-merc-card') : null;
            if (focusCard) focusSlot = focusCard.getAttribute('data-slot');
        }
        Workbench.clearElement(_gridEl);

        if (_loadError) {
            _gridEl.appendChild(errorEmptyState(_loadError, function() {
                _loadError = '';
                _firstSnapshot = true;
                if (_shell) _shell.setStatus('读取中', Workbench.WorkbenchState.LOADING);
                renderRosterGrid();
                requestSnapshot();
            }));
        } else if (!_snapshot) {
            if (_firstSnapshot) appendSkeleton(_gridEl);
        } else {
            if (candidateShown) {
                _gridEl.appendChild(buildCandidateCard(_hireCandidate));
            }
            var visibleMercs = _searchQuery
                ? _hiredMercs.filter(function(m) { return String(m && m.name || '').toLowerCase().indexOf(_searchQuery) >= 0; })
                : _hiredMercs;
            if (_searchQuery && _selectedSlot >= 0) selectionHidden = !visibleMercs.some(function(m) { return m.slotIndex === _selectedSlot; });
            if (visibleMercs.length === 0) {
                if (!candidateShown) {
                    _gridEl.appendChild(_searchQuery
                        ? TeamShared.buildEmptyState({
                            kind: 'filtered',
                            statement: '没有匹配的佣兵',
                            nextStep: '清空搜索关键词查看全部佣兵'
                        })
                        : rosterEmptyState());
                }
            } else {
                for (var i = 0; i < visibleMercs.length; i++) {
                    _gridEl.appendChild(buildMercCard(visibleMercs[i]));
                }
            }
        }
        if (selectionHidden) {
            _selectedSlot = -1;
            _selectionClearedByFilter = true;
            renderDetail();
        }
        if (_rosterScrollEl) _rosterScrollEl.scrollTop = prevScroll;
        if (focusSlot != null) {
            var again = _gridEl.querySelector('.team-merc-card[data-slot="' + focusSlot + '"]');
            if (again) again.focus();
        }
    }

    function appendSkeleton(grid) {
        // K-A 单栏宽行：5 条骨架对应一屏容量（原 8 条是 4 列网格时代）
        for (var i = 0; i < 5; i++) {
            var cell = document.createElement('div');
            cell.className = 'team-skel-card';
            // 骨架是纯加载装饰：aria-hidden 移出 list 语义树
            cell.setAttribute('aria-hidden', 'true');
            grid.appendChild(cell);
        }
    }

    function rosterEmptyState() {
        // H2-5 人文向文案：statement 变化 + nextStep 指回雇佣入口（居中版式由 team.css 承担）
        var node = TeamShared.buildEmptyState({
            kind: 'empty',
            statement: '佣兵名册空空如也',
            nextStep: '点「＋ 雇佣佣兵」，迎接第一位同行的佣兵'
        });
        // list 容器内空态为纯展示：默认语义即可，不再投 role=option
        return node;
    }

    function errorEmptyState(statement, onRetry) {
        var node = TeamShared.buildEmptyState({
            kind: 'error',
            statement: statement,
            nextStep: '检查连接后重试'
        });
        // 同上：不投 role=option（重试钮自身是真 button，不借容器语义）
        node.appendChild(button('重试', 'team-pane-btn team-empty-retry', onRetry));
        return node;
    }

    // ═══════════════════════════════════════════════════════════
    // K-A 统一宽行卡（名册 / 雇佣 / 世界内候选同骨架，单栏一排一个）：
    //   [头像][信息块 名称+元信息][图标带块 装备带（Phase J 技能带下卡）][右侧区]
    // 右侧区按 mode 分野：roster = 卡内直操（出战/休息·复活 + 解雇）；
    // hire / candidate = 价格牌（选中进右栏预览，无按钮——购买走 CommitBar，
    // 候选走右栏确认雇佣）。full / compact 双态 DOM 一并投影（图标带 + 迷你
    // 装备行），显隐由 team.css 随 .team-grid-compact 切换；EntityTile 语义、
    // 嵌套按钮纪律、徽标角标对几何与原卡一致。
    // ═══════════════════════════════════════════════════════════
    function buildMercRowCard(merc, opts) {
        opts = opts || {};
        var mode = opts.mode || 'roster';   // roster | hire | candidate
        var gate = opts.gate || '';
        var card = document.createElement('div');
        card.className = 'team-entity-card team-merc-card team-merc-rowcard'
            + (mode === 'hire' ? ' team-merc-hire-card' : '')
            + (mode === 'candidate' ? ' team-merc-card-candidate' : '')
            + (mode === 'roster' && merc.dead ? ' team-merc-card-dead' : '');
        if (mode === 'hire') card.setAttribute('data-pool-idx', merc.poolIndex);
        else card.setAttribute('data-slot', mode === 'candidate' ? String(CANDIDATE_SLOT) : merc.slotIndex);

        var icon = document.createElement('div');
        icon.className = 'team-entity-icon team-merc-icon';
        icon.appendChild(createPortrait(merc, 'card'));
        card.appendChild(icon);
        card.appendChild(cardFrame());

        // 信息块：名称 + 元信息行（等级 / 性别·身高；价格不进 meta，由右侧价格牌承担）。
        // K-A 满级：MAX 金 chip 投 meta 行首顶替等级数字（宽行右上被按钮列占据，
        // 角标无落点；compact 由 SHARED 规则藏 chip、等级数字回显 + 金框/金角标承担）
        var body = document.createElement('div');
        body.className = 'team-entity-body';
        var name = document.createElement('div');
        name.className = 'team-entity-name';
        name.textContent = merc.name;
        body.appendChild(name);
        var metaLine = document.createElement('div');
        metaLine.className = 'team-entity-meta';
        if (mode === 'roster') {
            var maxChip = maxBadge(merc);
            if (maxChip) metaLine.appendChild(maxChip);
            var lvNum = document.createElement('span');
            lvNum.className = 'team-merc-lv-num';
            lvNum.textContent = 'Lv.' + merc.level;
            metaLine.appendChild(lvNum);
            metaLine.appendChild(document.createTextNode(' · ' + (merc.gender || '')
                + (merc.height ? ' · ' + merc.height + 'cm' : '')));
        } else {
            metaLine.textContent = 'Lv.' + merc.level + ' · ' + (merc.gender || '')
                + (merc.height ? ' · ' + merc.height + 'cm' : '');
        }
        body.appendChild(metaLine);
        card.appendChild(body);

        // 图标带块：装备带 11 槽（compact 由 CSS 整隐）。
        // Phase J 视觉对齐：技能带下卡——对齐旧版「技能不上卡」降噪（技能详情由右栏
        // 决策面技能流 / 培养页承担，见 buildSkillBlock），宽行只留装备带
        var bands = document.createElement('div');
        bands.className = 'team-merc-row-bands';
        bands.appendChild(buildEquipBand(merc));
        card.appendChild(bands);
        // K-A compact 迷你装备行：与 full 带同构件（buildEquipCell = 烘焙图标/占位
        // + 强化等级角标 + scope rich tooltip），仅装备、CSS 收 15px；技能不进 compact
        card.appendChild(buildMiniEquipStrip(merc));

        // 右侧区：roster 直操按钮列 / hire·candidate 价格牌
        if (mode === 'roster') card.appendChild(buildCardActions(merc));
        else card.appendChild(buildRowPriceTag(merc, mode));

        // 徽标区：状态字牌左上（roster）；候选字牌左上（candidate）；
        // MAX 金 chip 已在 meta 行（见上）；compact 等级数字角标 roster 保留
        //（hire/candidate 等级由 meta 行承担）
        if (mode === 'candidate') {
            var candBadge = document.createElement('span');
            candBadge.className = 'team-entity-badge';
            candBadge.setAttribute('data-tone', 'info');
            candBadge.textContent = '候选';
            card.appendChild(candBadge);
        } else if (mode === 'roster') {
            var badge = statusBadge(merc);
            if (badge) card.appendChild(badge);
            card.appendChild(levelBadge(merc.level));
            if (isMaxLevel(merc)) card.setAttribute('data-level-max', 'true');
        }

        // EntityTile 激活语义 + 卡级 tip（与格级 tip 共存由 PanelTooltip 嵌套守卫保证）
        if (mode === 'roster') {
            Workbench.EntityTile.bindActivation(card, {
                itemName: merc.name,
                label: cardLabel(merc),
                role: 'listitem',
                selected: merc.slotIndex === _selectedSlot,
                onActivate: function() { selectMerc(merc.slotIndex); }
            });
            fixupCardA11y(card, merc.slotIndex === _selectedSlot);
            if (merc.slotIndex === _selectedSlot) card.setAttribute('data-state', 'selected');
            card.addEventListener('dblclick', function(event) {
                if (event.target && event.target.closest && event.target.closest('button')) return;
                openDetail(merc.slotIndex);
            });
            bindCardTip(card, function() { return cardTipText(merc); });
        } else if (mode === 'hire') {
            Workbench.EntityTile.bindActivation(card, {
                itemName: merc.name,
                label: merc.name + '，' + priceText(merc),
                role: 'listitem',
                selected: merc.poolIndex === _selectedPoolIdx,
                actionable: true,   // 选候选是本地 browse（零写入）；门控由右栏 CommitBar 阻断
                reason: gate,
                onActivate: function() { selectHire(merc.poolIndex); }
            });
            fixupCardA11y(card, merc.poolIndex === _selectedPoolIdx);
            if (merc.poolIndex === _selectedPoolIdx) card.setAttribute('data-state', 'selected');
            else if (gate) card.setAttribute('data-state', 'blocked');
            bindCardTip(card, function() {
                return merc.name + ' · ' + priceText(merc) + (gate ? ' · ' + gate : ' · 可雇佣');
            });
        } else {
            Workbench.EntityTile.bindActivation(card, {
                itemName: merc.name,
                label: '雇佣候选 ' + merc.name + '，Lv.' + merc.level,
                role: 'listitem',
                selected: _selectedSlot === CANDIDATE_SLOT,
                onActivate: function() { selectMerc(CANDIDATE_SLOT); }
            });
            fixupCardA11y(card, _selectedSlot === CANDIDATE_SLOT);
            if (_selectedSlot === CANDIDATE_SLOT) card.setAttribute('data-state', 'selected');
            bindCardTip(card, function() {
                return '雇佣候选 ' + merc.name + ' · Lv.' + merc.level + ' · 契约金 ' + TeamShared.fmtMoney(merc.goldPrice);
            });
        }
        return card;
    }

    function buildMercCard(merc) { return buildMercRowCard(merc, { mode: 'roster' }); }

    // 雇佣卡：与名册卡同骨架同组件；blocked 候选仍可预览（browse 零写入），
    // 门控原因由右栏 CommitBar 投影
    function buildHireCard(merc) { return buildMercRowCard(merc, { mode: 'hire', gate: hireGate(merc) }); }

    // 世界内雇佣候选卡（旧 Symbol 2035 的 web 等价）：置顶在现役上方 + 「候选」标识；
    // 门控在右栏决策面按实时 snapshot 复算
    function buildCandidateCard(cand) { return buildMercRowCard(cand, { mode: 'candidate' }); }

    // hire / candidate 右侧价格牌（roster 右侧是直操按钮列，见 buildCardActions）：
    // 金币 / K点分币种植行（nowrap），避免「200 K」被折行拆散
    function buildRowPriceTag(merc, mode) {
        var tag = document.createElement('div');
        tag.className = 'team-merc-row-price';
        var label = document.createElement('span');
        label.className = 'team-merc-row-price-label';
        label.textContent = mode === 'candidate' ? '契约金' : '价格';
        tag.appendChild(label);
        var parts = [];
        if ((merc.goldPrice || 0) > 0) parts.push(TeamShared.fmtMoney(merc.goldPrice) + ' 金');
        if ((merc.kPrice || 0) > 0) parts.push(TeamShared.fmtMoney(merc.kPrice) + ' K');
        if (!parts.length) parts.push('免费');
        for (var i = 0; i < parts.length; i++) {
            var val = document.createElement('span');
            val.className = 'team-merc-row-price-val';
            val.textContent = parts[i];
            tag.appendChild(val);
        }
        return tag;
    }

    // 宽行卡装备带：11 槽固定图标带（复用 buildEquipCell 烘焙图标/占位回退/
    // 强化等级小角标/scope tooltip；空槽 = 虚线空格 + title 槽位名）。
    // 行内尺寸由 team.css 卡作用域收成 20px（detail / hire 预览 32px 规格不动）。
    // Phase J：同卡技能带（buildSkillBand）已随「技能不上卡」下卡删除——技能详情
    // 由右栏决策面技能流（buildSkillBlock）/ 培养页承担。
    function buildEquipBand(merc) {
        var band = document.createElement('div');
        band.className = 'team-entity-iconband team-merc-card-equips';
        var equipBySlot = {};
        if (merc.equips) {
            for (var e = 0; e < merc.equips.length; e++) equipBySlot[merc.equips[e].slot] = merc.equips[e];
        }
        var SLOTS = MercData.SLOTS, SLOT_NAMES = MercData.SLOT_NAMES;
        for (var i = 0; i < SLOTS.length; i++) {
            var slot = SLOTS[i];
            var eq = equipBySlot[slot];
            if (eq) {
                band.appendChild(buildEquipCell(eq, merc, slot));
            } else {
                var emptyCell = document.createElement('div');
                emptyCell.className = 'merc-equip-cell merc-equip-empty';
                emptyCell.title = SLOT_NAMES[slot] || '';
                band.appendChild(emptyCell);
            }
        }
        return band;
    }

    // K-A compact 迷你装备行：与 full 装备带同构件（buildEquipCell = 烘焙图标/占位
    // 回退 + 强化等级角标 + scope rich tooltip；空槽虚线 + title 槽位名），11 槽
    // 压一行、CSS 收 15px；技能不进 compact。full 密度整行由 CSS 隐藏。
    function buildMiniEquipStrip(merc) {
        var strip = document.createElement('div');
        strip.className = 'team-entity-ministrip team-merc-card-miniequips';
        var equipBySlot = {};
        if (merc.equips) {
            for (var e = 0; e < merc.equips.length; e++) equipBySlot[merc.equips[e].slot] = merc.equips[e];
        }
        var SLOTS = MercData.SLOTS, SLOT_NAMES = MercData.SLOT_NAMES;
        for (var i = 0; i < SLOTS.length; i++) {
            var slot = SLOTS[i];
            var eq = equipBySlot[slot];
            if (eq) {
                strip.appendChild(buildEquipCell(eq, merc, slot));
            } else {
                var emptyCell = document.createElement('div');
                emptyCell.className = 'merc-equip-cell merc-equip-empty';
                emptyCell.title = SLOT_NAMES[slot] || '';
                strip.appendChild(emptyCell);
            }
        }
        return strip;
    }

    // I2 卡内直操动作行（full 卡底部）：出战/休息（阵亡 → 复活 · 复活币×1）+ 解雇，
    // 与右栏决策面同 handler / blocked 投影 / pending；嵌套按钮纪律见 bindCardActionNesting
    function buildCardActions(merc) {
        var row = document.createElement('div');
        row.className = 'team-entity-actions';
        if (merc.dead) {
            var coins = _snapshot ? (_snapshot.reviveCoins || 0) : 0;
            var reviveBtn = button('复活', 'team-action-btn team-card-act team-merc-act-revive', null);
            reviveBtn.setAttribute('data-tone', 'restore');
            reviveBtn.setAttribute('aria-label', '复活：' + merc.name + '（消耗 1 枚复活币）');
            setActionBlocked(reviveBtn, coins <= 0 ? '复活币不足（商城/战利品可获得）' : '');
            if (coins > 0) reviveBtn.title = '消耗 1 枚复活币（持有 ' + coins + '）';
            reviveBtn.addEventListener('click', function() {
                if (guardBlocked(this)) return;
                onRevive(merc.slotIndex, this);
            });
            row.appendChild(reviveBtn);
        } else {
            var deployBtn = button(merc.deployed ? '休息' : '出战', 'team-action-btn team-card-act team-merc-act-deploy', null);
            deployBtn.setAttribute('data-tone', 'deploy');
            deployBtn.setAttribute('aria-label', (merc.deployed ? '休息：' : '出战：') + merc.name);
            deployBtn.addEventListener('click', function() {
                if (guardBlocked(this)) return;
                onDeploy(merc.slotIndex, this);
            });
            row.appendChild(deployBtn);
        }
        var dismissBtn = button('解雇', 'team-action-btn team-card-act team-act-delete team-merc-act-dismiss', null);
        dismissBtn.setAttribute('data-tone', 'danger');
        dismissBtn.setAttribute('aria-label', '解雇：' + merc.name);
        dismissBtn.title = '解雇后将回到雇佣市场';
        dismissBtn.addEventListener('click', function() {
            confirmDismiss(merc);
        });
        row.appendChild(dismissBtn);
        bindCardActionNesting(row);
        return row;
    }

    // 嵌套按钮纪律（EntityTile 规范）：卡内按钮是真 button、自带 tab stop 与 aria-label；
    // 点击 / Enter / Space 在按钮上不得冒泡触发卡片选中（卡片本体选中行为不变）
    function bindCardActionNesting(row) {
        row.addEventListener('click', function(event) { event.stopPropagation(); });
        row.addEventListener('keydown', function(event) {
            if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
        });
    }

    // listitem 选中态修正（外审二轮 P2-4）：共享层 EntityTile.applySemantics / setSelected 照写
    // aria-selected（真 listbox 面板仍需要），但 role=listitem 不支持该属性——team 局部在
    // bindActivation / setSelected 调用点后改投 aria-current；选中态视觉不受影响（走 data-state）
    function fixupCardA11y(card, selected) {
        if (!card) return;
        card.removeAttribute('aria-selected');
        if (selected) card.setAttribute('aria-current', 'true');
        else card.removeAttribute('aria-current');
    }

    function selectMerc(slot) {
        if (_busy) { notifyBusy(); return; }
        _selectionClearedByFilter = false;
        _selectedSlot = slot;
        var cards = _gridEl.querySelectorAll('.team-merc-card');
        for (var i = 0; i < cards.length; i++) {
            var sel = cards[i].getAttribute('data-slot') === String(slot);
            Workbench.EntityTile.setSelected(cards[i], sel);
            fixupCardA11y(cards[i], sel);
            if (sel) cards[i].setAttribute('data-state', 'selected');
            else cards[i].removeAttribute('data-state');
        }
        renderDetail();
    }

    function defaultSelectSlot() {
        // 优先出战中的首个，否则列表首个（与现役「默认选中首位」语义接近）
        var i;
        for (i = 0; i < _hiredMercs.length; i++) {
            if (_hiredMercs[i].deployed && !_hiredMercs[i].dead) return _hiredMercs[i].slotIndex;
        }
        return _hiredMercs.length ? _hiredMercs[0].slotIndex : -1;
    }

    // 局部刷新单张卡片（出战 / 复活后，不整页重排）
    function refreshCard(slotIndex) {
        var merc = findMercBySlot(slotIndex);
        if (!merc || !_gridEl) return;
        var old = _gridEl.querySelector('.team-merc-card[data-slot="' + slotIndex + '"]');
        if (!old) { renderRosterGrid(); return; }
        var fresh = buildMercCard(merc);
        // 原位替换前先释放旧卡上的 EntityTile / tooltip 绑定，避免域内 detached 绑定累积
        Workbench.releaseElementBindings(old);
        old.parentNode.replaceChild(fresh, old);
    }

    // ═══════════════════════════════════════════════════════════
    // roster 视图：右栏决策面
    // ═══════════════════════════════════════════════════════════
    function renderDetail() {
        if (!_detailEl) return;
        Workbench.clearElement(_detailEl);
        if (_selectedSlot === CANDIDATE_SLOT && _hireCandidate) { renderCandidateDetail(); return; }
        var merc = findMercBySlot(_selectedSlot);
        if (!merc) {
            _detailEl.appendChild(TeamShared.buildEmptyState({
                kind: 'empty',
                statement: '选择左侧一名佣兵查看详情',
                nextStep: _selectionClearedByFilter ? '调整筛选后重新选择佣兵'
                    : _hireCandidate ? '或选择置顶「候选」卡确认雇佣' : '出战 · 复活 · 培养都在这里完成'
            }));
            return;
        }

        _detailEl.appendChild(detailHead(merc.name,
            'Lv.' + merc.level + ' · ' + (merc.gender || '') + (merc.height ? ' · ' + merc.height + 'cm' : ''),
            statusChips(merc), merc));
        _detailEl.appendChild(buildSummary(merc));
        _detailEl.appendChild(buildRosterActions(merc));
        _detailEl.appendChild(buildSkillBlock(merc));
    }

    function renderCandidateDetail() {
        var cand = _hireCandidate;
        var chips = [];
        var candChip = document.createElement('span');
        candChip.className = 'team-detail-chip';
        candChip.textContent = '雇佣候选';
        chips.push(candChip);
        if (cand.levelGap) {
            var gapChip = document.createElement('span');
            gapChip.className = 'team-detail-chip team-chip-danger';
            gapChip.textContent = '等级过高';
            chips.push(gapChip);
        }
        _detailEl.appendChild(detailHead(cand.name, 'Lv.' + cand.level, chips, cand));

        var price = document.createElement('div');
        price.className = 'team-cand-price';
        // 余额写法对齐 hire 预览 CommitBar status：K点价 > 0 时补 K点余额
        price.textContent = '契约金 ' + TeamShared.fmtMoney(cand.goldPrice)
            + ((cand.kPrice || 0) > 0 ? ' / ' + TeamShared.fmtMoney(cand.kPrice) + ' K' : '')
            + ' · 余额 金币 ' + TeamShared.fmtMoney(_snapshot ? _snapshot.gold : 0)
            + ((cand.kPrice || 0) > 0 ? ' · K点 ' + TeamShared.fmtMoney(_snapshot ? _snapshot.kpoint : 0) : '');
        _detailEl.appendChild(price);

        var gate = candidateGate(cand);
        var actions = document.createElement('div');
        actions.className = 'team-detail-action-row';
        var recruitBtn = button('确认雇佣', 'team-action-btn team-merc-act-recruit', null);
        recruitBtn.setAttribute('data-tone', 'primary');
        recruitBtn.setAttribute('aria-label', '确认雇佣 ' + cand.name);
        setActionBlocked(recruitBtn, gate);
        recruitBtn.addEventListener('click', function() {
            if (guardBlocked(this)) return;
            onWorldHire(this);
        });
        actions.appendChild(recruitBtn);
        _detailEl.appendChild(actions);

        var note = document.createElement('div');
        note.className = 'team-cand-note';
        note.textContent = '雇佣成功后关闭面板并返回场景。';
        _detailEl.appendChild(note);
    }

    // 详情头部：中号纸娃娃 + 名称/副题 + 状态 chips（roster 右栏 / 候选 / hire 预览共用）
    function detailHead(name, sub, chips, merc) {
        var head = document.createElement('div');
        head.className = 'team-detail-head';
        var portraitHost = document.createElement('div');
        portraitHost.className = 'team-portrait team-merc-portrait-mid';
        head.appendChild(portraitHost);
        updatePortraitHost(portraitHost, merc, 'decision');
        var main = document.createElement('div');
        main.className = 'team-detail-head-main';
        var titleRow = document.createElement('div');
        titleRow.className = 'team-detail-title-row';
        var title = document.createElement('span');
        title.className = 'team-detail-title';
        title.textContent = name;
        titleRow.appendChild(title);
        var subEl = document.createElement('span');
        subEl.className = 'team-detail-subtitle';
        subEl.textContent = sub;
        titleRow.appendChild(subEl);
        main.appendChild(titleRow);
        if (chips && chips.length) {
            var chipRow = document.createElement('div');
            chipRow.className = 'team-detail-chip-row';
            for (var i = 0; i < chips.length; i++) chipRow.appendChild(chips[i]);
            main.appendChild(chipRow);
        }
        head.appendChild(main);
        return head;
    }

    // 关键属性摘要（对齐现役 selbar 信息量：性格特质要点 / 技能数 / 装备概要）
    function buildSummary(merc) {
        var box = document.createElement('div');
        box.className = 'team-merc-summary';
        var top = topTrait(merc);
        box.appendChild(summaryRow('主导特质',
            top ? (top.name + ' ' + Math.round(top.value * 100)) : (merc.personality ? '暂无特质' : '情报暂不可用')));
        var skills = merc.skills;
        box.appendChild(summaryRow('战斗技能',
            skills ? (skills.length + ' 个') : '情报暂不可用'));
        box.appendChild(summaryRow('装备',
            (merc.equips ? merc.equips.length : 0) + '/' + MercData.SLOTS.length + ' 槽'));
        return box;
    }

    function summaryRow(label, value) {
        var row = document.createElement('div');
        row.className = 'team-merc-summary-row';
        var lab = document.createElement('span');
        lab.className = 'team-merc-summary-label';
        lab.textContent = label;
        var val = document.createElement('span');
        val.className = 'team-merc-summary-val';
        val.textContent = value;
        row.appendChild(lab);
        row.appendChild(val);
        return row;
    }

    // 动作行：出战 · 休息切换（阵亡 → 复活 · 复活币×1）+「培养 →」；解雇只在培养页
    function buildRosterActions(merc) {
        var actions = document.createElement('div');
        actions.className = 'team-detail-action-row';
        if (merc.dead) {
            var coins = _snapshot ? (_snapshot.reviveCoins || 0) : 0;
            var reviveBtn = button('复活 · 复活币×1', 'team-action-btn team-merc-act-revive', null);
            reviveBtn.setAttribute('data-tone', 'restore');
            reviveBtn.setAttribute('aria-label', '复活 ' + merc.name + '（消耗 1 枚复活币）');
            setActionBlocked(reviveBtn, coins <= 0 ? '复活币不足（商城/战利品可获得）' : '');
            if (coins > 0) reviveBtn.title = '消耗 1 枚复活币（持有 ' + coins + '）';
            reviveBtn.addEventListener('click', function() {
                if (guardBlocked(this)) return;
                onRevive(merc.slotIndex, this);
            });
            actions.appendChild(reviveBtn);
        } else {
            var deployBtn = button(merc.deployed ? '休息' : '出战', 'team-action-btn team-merc-act-deploy', null);
            deployBtn.setAttribute('data-tone', 'deploy');
            deployBtn.setAttribute('aria-label', (merc.deployed ? '休息 ' : '出战 ') + merc.name);
            deployBtn.addEventListener('click', function() {
                if (guardBlocked(this)) return;
                onDeploy(merc.slotIndex, this);
            });
            actions.appendChild(deployBtn);
        }
        var trainBtn = button('培养 →', 'team-action-btn team-merc-act-train', function() {
            openDetail(merc.slotIndex);
        });
        trainBtn.setAttribute('data-tone', 'primary');
        trainBtn.setAttribute('data-audio-cue', 'activate');
        trainBtn.setAttribute('aria-label', '培养 ' + merc.name);
        trainBtn.title = '造型预览 / 性格特质 / 技能详情 / 装备调配';
        actions.appendChild(trainBtn);
        return actions;
    }

    // 战斗技能图标流（全量，区域内换行；技能不上卡——数量不可控）
    function buildSkillBlock(merc) {
        var wrap = document.createElement('div');
        var label = document.createElement('div');
        label.className = 'team-merc-skill-label';
        label.textContent = '战斗技能';
        wrap.appendChild(label);
        var flow = document.createElement('div');
        flow.className = 'team-merc-skill-flow';
        var skills = merc.skills;
        if (skills && skills.length) {
            for (var i = 0; i < skills.length; i++) flow.appendChild(buildSkillCell(skills[i]));
        } else {
            var empty = document.createElement('span');
            empty.className = 'team-merc-skill-empty';
            empty.textContent = skills ? '暂无技能' : '技能情报暂不可用';
            flow.appendChild(empty);
        }
        wrap.appendChild(flow);
        return wrap;
    }

    function statusChips(merc) {
        var chips = [];
        var state = document.createElement('span');
        if (merc.dead) {
            state.className = 'team-detail-chip team-chip-danger';
            state.textContent = '阵亡';
        } else {
            state.className = 'team-detail-chip' + (merc.deployed ? ' team-chip-deployed' : '');
            state.textContent = merc.deployed ? '出战中' : '休息中';
        }
        chips.push(state);
        return chips;
    }

    function updateHeaderMetrics() {
        if (!_shell) return;
        var subtitle = '读取中';
        if (_snapshot) {
            var deployed = 0;
            for (var i = 0; i < _hiredMercs.length; i++) { if (_hiredMercs[i].deployed) deployed++; }
            subtitle = '出战 ' + deployed + ' · 佣兵栏 ' + _hiredMercs.length + '/' + (_snapshot.maxSlots || 0);
        }
        _shell.setTitle('佣兵管理', subtitle);
        if (!_snapshot) return;
        _shell.setMetric('gold', '金币', TeamShared.fmtMoney(_snapshot.gold));
        _shell.setMetric('kpoint', 'K点', TeamShared.fmtMoney(_snapshot.kpoint));
        _shell.setMetric('revive', '复活币', String(_snapshot.reviveCoins || 0));
    }

    // ═══════════════════════════════════════════════════════════
    // hire 视图：雇佣市场（L/R 原位切换，对齐 pet store）
    // ═══════════════════════════════════════════════════════════
    function enterHire() {
        if (_busy) { notifyBusy(); return; }
        if (_view === 'hire' || !_shell) return;
        if (!_hireL) buildHireViews();
        _view = 'hire';
        _hireMinLevel = 0;
        updateLevelChips();
        _shell.moveView('L', _hireL);
        _shell.moveView('R', _hireR);
        resetHireList();
    }

    function backToRoster() {
        if (_busy) { notifyBusy(); return; }   // 旧版 navigateTo 的 busy 守卫（重写时丢失）
        if (_view !== 'hire' || !_shell) return;
        _view = 'roster';
        _selectedPoolIdx = -1;
        _shell.moveView('L', _rosterL);
        _shell.moveView('R', _rosterR);
    }

    function onLevelChip(chip) {
        if (_busy) { notifyBusy(); return; }
        if (_view !== 'hire') return;
        var min = Number(chip.getAttribute('data-min')) || 0;
        if (min === _hireMinLevel) return;
        _hireMinLevel = min;
        updateLevelChips();
        resetHireList();
    }

    // 等级定位 chip：激活态 + 超出池内最高等级的钮禁用
    function updateLevelChips() {
        if (!_hireChipsEl) return;
        var chips = _hireChipsEl.querySelectorAll('.team-merc-lvl-chip');
        for (var i = 0; i < chips.length; i++) {
            var min = Number(chips[i].getAttribute('data-min')) || 0;
            var active = min === _hireMinLevel;
            chips[i].classList.toggle('team-merc-lvl-chip-active', active);
            chips[i].setAttribute('aria-pressed', active ? 'true' : 'false');
            chips[i].disabled = (min > 0 && _hireMaxLevel > 0 && min > _hireMaxLevel);
            if (chips[i].disabled) chips[i].title = '佣兵池内暂无 Lv.' + min + ' 以上的佣兵';
            else chips[i].removeAttribute('title');
        }
    }

    // ── 雇佣列表：无缝下滑加载（滚动触底拉下一页并追加，替代分页按钮）──
    function resetHireList() {
        _hirePage = 1;
        _hireTotalPages = 1;
        _hireTotalCount = 0;
        _hireData = [];
        _hireLoaded = false;
        _hireError = '';
        _selectedPoolIdx = -1;
        if (_hireGridEl) Workbench.clearElement(_hireGridEl);
        if (_hireScrollEl) _hireScrollEl.scrollTop = 0;
        renderHirePreview();
        requestHireList(true);
    }

    function requestHireList(reset) {
        if (_busy) return;
        _busy = true;
        setHireSentinel('loading');
        if (_shell) _shell.setStatus('读取中', Workbench.WorkbenchState.LOADING);

        // minLevel 仅随 reset 请求发送（AS2 据此跳页覆盖页码）；
        // 后续触底翻页按返回页码顺延，再带 minLevel 会被反复拽回跳转页
        var req = { page: _hirePage };
        if (reset && _hireMinLevel > 0) req.minLevel = _hireMinLevel;

        sendPanelMsg('hire_list', req, function(data) {
            _busy = false;
            if (!data.success) {
                // 翻页请求失败要回退触底时的页码自增，否则下次触底再 ++ 会静默跳过一页
                if (!reset && _hirePage > 1) _hirePage--;
                setHireSentinel('idle');
                var hireListReason = mercActionErrorText(data.error);
                var hireListOpts = data.error ? { code: data.error, domain: 'merc' } : undefined;
                if (reset) {
                    _hireError = '获取雇佣市场失败：' + hireListReason;
                    _hireLoaded = true;
                    renderHireGrid();
                    if (_shell) _shell.setStatus('读取失败', Workbench.WorkbenchState.ERROR, hireListOpts);
                } else if (_shell) {
                    _shell.setStatus('就绪', Workbench.WorkbenchState.READY);
                }
                TeamShared.toast('加载失败：' + hireListReason, 'error', hireListOpts);
                return;
            }
            var hl = data.hireList;
            _hirePage = hl.page;
            _hireTotalPages = hl.totalPages;
            _hireTotalCount = hl.totalCount || 0;
            if (typeof hl.maxLevel === 'number') _hireMaxLevel = hl.maxLevel;
            _hireLoaded = true;
            updateLevelChips();
            var items = hl.hireable || [];
            if (reset) {
                _hireData = items;
                renderHireGrid();
                anchorToMinLevel();
            } else {
                appendHireCards(items);
            }
            setHireSentinel('idle');
            maybeAutoFill();
            if (_shell) _shell.setStatus('就绪', Workbench.WorkbenchState.READY);
        });
    }

    // 跳页是页粒度（AS2 只定位到所在页），页内精确定位：滚动到首个达标卡片
    function anchorToMinLevel() {
        if (_hireMinLevel <= 0) return;
        if (!_hireScrollEl || !_hireGridEl) return;
        for (var i = 0; i < _hireData.length; i++) {
            if ((_hireData[i].level || 0) >= _hireMinLevel) {
                var card = _hireGridEl.children[i];
                if (card) _hireScrollEl.scrollTop = Math.max(0, card.offsetTop - _hireScrollEl.offsetTop - 8);
                return;
            }
        }
    }

    // 经典无限滚动陷阱守卫：首屏没被内容撑满（无法产生滚动）且仍有后续页时自动续载
    function maybeAutoFill() {
        if (_busy || _view !== 'hire') return;
        if (_hirePage >= _hireTotalPages) return;
        if (_hireScrollEl && _hireScrollEl.scrollHeight <= _hireScrollEl.clientHeight + 4) {
            _hirePage++;
            requestHireList(false);
        }
    }

    function onHireScroll() {
        if (_busy || _view !== 'hire') return;
        if (_hirePage >= _hireTotalPages) return;
        if (!_hireScrollEl) return;
        if (_hireScrollEl.scrollTop + _hireScrollEl.clientHeight >= _hireScrollEl.scrollHeight - HIRE_SCROLL_TRIGGER) {
            _hirePage++;
            requestHireList(false);
        }
    }

    // 触底哨兵：加载中 / 还有更多 / 已全部加载
    function setHireSentinel(state) {
        var el = _hireSentinelEl;
        if (!el) return;
        if (_hireData.length === 0 && state !== 'loading') { el.hidden = true; return; }
        el.hidden = false;
        el.classList.toggle('team-merc-hire-more-loading', state === 'loading');
        if (state === 'loading') {
            el.textContent = '加载中...';
        } else if (_hirePage < _hireTotalPages) {
            el.textContent = '↓ 下滑加载更多（已加载 ' + _hireData.length + ' 名）';
        } else {
            el.textContent = '已全部加载（' + _hireData.length + ' 名）';
        }
    }

    function renderHireGrid() {
        if (!_hireGridEl || _view !== 'hire') return;
        Workbench.clearElement(_hireGridEl);
        if (_hireError) {
            _hireGridEl.appendChild(errorEmptyState(_hireError, function() {
                _hireError = '';
                resetHireList();
            }));
            return;
        }
        if (_hireData.length === 0) {
            // 首包在途保持空网格 + 哨兵「加载中」；只有首包真返回空池才显示空态
            if (_hireLoaded && !_busy) {
                var emptyState = TeamShared.buildEmptyState({
                    kind: 'empty',
                    statement: '暂时没有可雇佣的佣兵',
                    nextStep: '稍后再来看看'
                });
                // 同名册：list 容器内空态为纯展示，不再投 role=option
                _hireGridEl.appendChild(emptyState);
            }
            renderHirePreview();
            return;
        }
        for (var i = 0; i < _hireData.length; i++) {
            _hireGridEl.appendChild(buildHireCard(_hireData[i]));
        }
        if (!findHireByPoolIdx(_selectedPoolIdx)) _selectedPoolIdx = _hireData[0].poolIndex;
        applyHireSelection();
        renderHirePreview();
    }

    function appendHireCards(items) {
        if (!_hireGridEl || !items.length) return;
        // 追加只发生在已有分页之后；若网格被空态/错误态占据（极端分页返回），先清场
        if (_hireGridEl.querySelector('.workbench-empty-state')) Workbench.clearElement(_hireGridEl);
        for (var i = 0; i < items.length; i++) {
            _hireData.push(items[i]);
            _hireGridEl.appendChild(buildHireCard(items[i]));
        }
        if (!findHireByPoolIdx(_selectedPoolIdx)) {
            _selectedPoolIdx = _hireData[0].poolIndex;
            applyHireSelection();
            renderHirePreview();
        }
    }

    function selectHire(poolIndex) {
        if (_busy) { notifyBusy(); return; }
        _selectedPoolIdx = poolIndex;
        applyHireSelection();
        renderHirePreview();
    }

    function applyHireSelection() {
        if (!_hireGridEl) return;
        var cards = _hireGridEl.querySelectorAll('.team-merc-hire-card');
        for (var i = 0; i < cards.length; i++) {
            var sel = cards[i].getAttribute('data-pool-idx') === String(_selectedPoolIdx);
            Workbench.EntityTile.setSelected(cards[i], sel);
            fixupCardA11y(cards[i], sel);
            if (sel) {
                cards[i].setAttribute('data-state', 'selected');
            } else {
                var gate = cards[i].getAttribute('data-entity-reason');
                if (gate) cards[i].setAttribute('data-state', 'blocked');
                else cards[i].removeAttribute('data-state');
            }
        }
    }

    function renderHirePreview() {
        if (!_hirePreviewEl || !_commitBar || _view !== 'hire') return;
        Workbench.clearElement(_hirePreviewEl);
        var item = findHireByPoolIdx(_selectedPoolIdx);
        if (!item) {
            _hirePreviewEl.appendChild(TeamShared.buildEmptyState({
                kind: 'empty',
                statement: '选择左侧目标查看价格与确认雇佣',
                nextStep: '价格、余额与条件在提交前再次核对'
            }));
            _commitBar.update({ status: '未选择目标', disabled: true, state: '', busy: false });
            return;
        }

        var chips = [];
        var lvChip = document.createElement('span');
        lvChip.className = 'team-detail-chip';
        lvChip.textContent = 'Lv.' + item.level;
        chips.push(lvChip);
        _hirePreviewEl.appendChild(detailHead(item.name,
            (item.gender || '') + (item.height ? ' · ' + item.height + 'cm' : ''), chips, item));

        var price = document.createElement('div');
        price.className = 'team-merc-hire-price';
        price.textContent = '价格 ' + priceText(item);
        _hirePreviewEl.appendChild(price);

        // H2-4：右栏信息量对齐培养页（数据 hire_list payload 全有），
        // 三节渲染直接复用培养页 section 渲染器（特质六维 / 技能行 / 装备格只读），
        // 内容超出走 .team-scroll 纵向滚动，CommitBar 固定底部不动
        var traitSection = detailSection('性格特质');
        var traitsGrid = document.createElement('div');
        traitsGrid.className = 'team-merc-traits-grid';
        renderTraits(item, traitsGrid);
        traitSection.appendChild(traitsGrid);
        _hirePreviewEl.appendChild(traitSection);

        var skillSection = detailSection('战斗技能');
        var skillRows = document.createElement('div');
        skillRows.className = 'team-merc-skill-rows';
        renderSkillRows(item, skillRows);
        skillSection.appendChild(skillRows);
        _hirePreviewEl.appendChild(skillSection);

        var equipSection = detailSection('装备');
        var equipGrid = document.createElement('div');
        equipGrid.className = 'team-merc-equip-manage-grid';
        renderEquipManage(item, equipGrid);
        equipSection.appendChild(equipGrid);
        _hirePreviewEl.appendChild(equipSection);

        var gate = hireGate(item);
        if (gate) {
            _commitBar.update({ status: gate, canCommit: false, state: 'blocked', busy: false });
        } else {
            // Phase K 打磨：ready 态改短文案——价格已在右栏预览 .team-merc-hire-price 行、
            // 余额在 header metrics，CommitBar 不复述（长文本与 CTA/滚动区挤碰遮挡）
            _commitBar.update({ status: '可确认雇佣', canCommit: true, state: 'ready', busy: false });
        }
    }

    // CommitBar 唯一主 CTA：busy 到回包；成功 → 刷新 snapshot 并回名册；
    // 失败 / 超时 → status error + 重拉对账，绝不自动重放。
    // 带 mercId 让 AS2 做身份校验：列表刷新前的快速连点会携带已位移的
    // stale poolIndex（hire splice / 解雇回池重排），只靠索引会雇错人。
    function onCommitHire() {
        if (guardMutation()) return;
        if (_selectedPoolIdx < 0) return;
        var item = findHireByPoolIdx(_selectedPoolIdx);
        if (!item) return;
        var gate = hireGate(item);
        if (gate) { TeamShared.toast(gate, 'warning'); renderHirePreview(); return; }
        _busy = true;
        if (_shell) _shell.setStatus('处理中', Workbench.WorkbenchState.PENDING);
        _commitBar.update({ busy: true, status: '雇佣确认中', state: 'busy' });
        sendPanelMsg('hire', { poolIndex: item.poolIndex, mercId: item.id || '' }, function(data) {
            _busy = false;
            if (data.success) {
                if (_snapshot) {
                    _snapshot.gold = data.goldRemaining;
                    _snapshot.kpoint = data.kpointRemaining;
                }
                // 雇佣会 splice 佣兵池导致后续 poolIndex 整体位移，已加载分页全部失效；
                // 栏位未满时留在市场刷新池并同步余额，满员时自动返回名册。
                TeamShared.toast('成功雇佣 ' + data.mercName + '！', 'success');
                _selectedPoolIdx = -1;
                var slotsFull = !!(_snapshot && _snapshot.maxSlots > 0 && ((_hiredMercs ? _hiredMercs.length : 0) + 1 >= _snapshot.maxSlots));
                if (slotsFull) {
                    if (_commitBar) _commitBar.update({ busy: false, status: '佣兵栏已满，返回名册', state: 'ready' });
                    backToRoster();
                    requestSnapshot();
                    if (_shell) _shell.setStatus('就绪', Workbench.WorkbenchState.READY);
                } else {
                    updateHeaderMetrics();
                    requestSnapshot();
                    resetHireList();
                }
            } else if (data.error === 'pool_changed') {
                // 结果不可知（契约 §2 unknown）：权威池已变、本次雇佣未成交，列表刷新后需重新确认
                cue('unknown');
                TeamShared.toast('佣兵列表已变化，已为你刷新', 'warning', { silent: true, code: 'pool_changed', domain: 'merc' });
                if (_commitBar) _commitBar.update({ busy: false, state: 'error', status: '佣兵列表已变化 · 数据已重新同步' });
                resetHireList();
            } else {
                var msg = '雇佣失败：' + hireErrorText(data.error);
                TeamShared.toast(msg, 'error', data.error ? { code: data.error, domain: 'merc' } : undefined);
                if (_commitBar) _commitBar.update({ busy: false, state: 'error',
                    status: hasActiveReconcile()
                        ? '雇佣结果待确认 · 正在重新同步'
                        : msg + ' · 数据已重新同步，请重新确认' });
                requestSnapshot();   // 对账重拉
                if (_shell) {
                    if (hasActiveReconcile()) projectReconcileLock();
                    else _shell.setStatus('就绪', Workbench.WorkbenchState.READY);
                }
            }
        });
    }

    // ═══════════════════════════════════════════════════════════
    // detail 培养页（SecondaryPage 覆盖 body）
    // ═══════════════════════════════════════════════════════════
    function openDetail(slotIndex, initialTab) {
        if (_busy) { notifyBusy(); return; }
        var merc = findMercBySlot(slotIndex);
        if (!merc) return;
        var switchingMerc = _detailSlot !== slotIndex;
        _detailSlot = slotIndex;
        if (initialTab === 'loadout' || initialTab === 'profile') _detailTab = initialTab;
        else if (switchingMerc) _detailTab = 'profile';
        if (!_detailPage) buildDetailPage();
        // 先 open 后 render：renderDetailPage 对未激活页早退（不重建 DOM / 不发 manifest promise）
        if (!_detailPage.isActive()) _detailPage.open({ initialFocus: _detailRightEl });
        renderDetailPage();
    }

    function buildDetailPage() {
        var rootEl = document.createElement('section');
        rootEl.className = 'team-advance team-merc-detail-page-root';
        _detailPage = new WorkbenchComponents.SecondaryPage({
            root: rootEl,
            className: 'team-merc-detail-page',
            ariaLabel: '佣兵培养',
            host: _shell.getRoot(),
            onClose: function() {
                destroyDetailDressup();
                renderRosterGrid();
                renderDetail();
            }
        });

        var header = document.createElement('div');
        header.className = 'team-advance-header';
        var back = button('‹ 返回', 'team-pane-btn team-merc-detail-back', null);
        back.setAttribute('aria-label', '返回名册');
        back.setAttribute('data-audio-cue', 'back');
        _detailPage.bindBack(back);
        header.appendChild(back);
        _detailTitleEl = document.createElement('div');
        _detailTitleEl.className = 'team-advance-title';
        header.appendChild(_detailTitleEl);
        _detailChipsEl = document.createElement('div');
        _detailChipsEl.className = 'team-detail-chip-row team-advance-chips';
        header.appendChild(_detailChipsEl);
        _detailActionsEl = document.createElement('div');
        _detailActionsEl.className = 'team-advance-actions';
        header.appendChild(_detailActionsEl);
        // 契约 §5.5：培养页 × = 关闭整个战队面板（主 header × 被二级页抑制，
        // 页内必须投影面板级关闭）；面板 teardown 统一销毁本页，故回调恒返回
        // false 阻止 SecondaryPage 先行自动关闭，busy/通道不可用由 requestClose 自反馈。
        var detailClose = button('×', 'workbench-close-btn team-merc-detail-close', null);
        detailClose.setAttribute('aria-label', '关闭战队面板');
        detailClose.setAttribute('data-audio-cue', 'back');
        _detailPage.bindClose(detailClose, function() { requestClose(); return false; });
        header.appendChild(detailClose);
        rootEl.appendChild(header);

        // H1 两栏：body 是 grid 容器（自身不滚动）；左栏 doll 整列，右栏唯一纵向滚动列
        _detailBodyEl = document.createElement('div');
        _detailBodyEl.className = 'team-advance-body team-merc-detail-body';

        var leftCol = document.createElement('div');
        leftCol.className = 'team-merc-detail-left';
        var dollSection = detailSection('造型预览');
        dollSection.classList.add('team-merc-doll-section');
        _detailDollViewport = document.createElement('div');
        _detailDollViewport.className = 'team-merc-doll-viewport';
        _detailDollViewport.setAttribute('tabindex', '0');
        _detailDollViewport.setAttribute('role', 'region');
        _detailDollViewport.setAttribute('aria-label', '佣兵造型预览，可拖拽或使用方向键移动');
        // K-B-2：相机控件从视口右缘竖轨移到造型预览 section 内部顶部（培养页 header
        // 不挪用），视口宽度全量还给 doll 展示；横排一行（缩放/读数/全貌 + 四向平移），
        // controlsHost 仅换挂载点，相机三路清零合同不变；footer 只留操作提示。
        // Phase K 打磨：h3 标题与控件并入同一标题行（标题左 / 控件右，垂直居中），
        // 省掉控件独占的一行高度；detailSection 是通用函数不动，仅在此把 h3 移入 titlerow
        var dollTitleRow = document.createElement('div');
        dollTitleRow.className = 'team-merc-doll-titlerow';
        dollTitleRow.appendChild(dollSection.querySelector('.team-advance-section-title'));
        _detailDollControls = document.createElement('div');
        _detailDollControls.className = 'team-merc-doll-controls';
        dollTitleRow.appendChild(_detailDollControls);
        dollSection.appendChild(dollTitleRow);
        var dollMain = document.createElement('div');
        dollMain.className = 'team-merc-doll-main';
        dollMain.appendChild(_detailDollViewport);
        dollSection.appendChild(dollMain);
        var dollFooter = document.createElement('div');
        dollFooter.className = 'team-merc-doll-footer';
        var dollHint = document.createElement('div');
        dollHint.className = 'team-merc-doll-hint';
        dollHint.textContent = '拖拽移动 · 滚轮缩放 · 方向键平移 · Home 复位';
        dollFooter.appendChild(dollHint);
        dollSection.appendChild(dollFooter);
        leftCol.appendChild(dollSection);
        _detailBodyEl.appendChild(leftCol);

        var rightShell = document.createElement('div');
        rightShell.className = 'team-merc-detail-right-shell';
        _detailTabsEl = document.createElement('div');
        _detailTabsEl.className = 'team-merc-detail-tabs';
        _detailTabsEl.setAttribute('role', 'tablist');
        _detailTabsEl.setAttribute('aria-label', '佣兵培养分页');
        [{ id: 'profile', label: '档案与技能' }, { id: 'loadout', label: '装备调配' }].forEach(function(item) {
            var tabBtn = button(item.label, 'team-merc-detail-tab', function() {
                setDetailTab(item.id);
            });
            tabBtn.setAttribute('role', 'tab');
            tabBtn.setAttribute('data-detail-tab', item.id);
            tabBtn.setAttribute('aria-selected', _detailTab === item.id ? 'true' : 'false');
            tabBtn.setAttribute('data-audio-cue', 'select');
            _detailTabsEl.appendChild(tabBtn);
        });
        rightShell.appendChild(_detailTabsEl);

        _detailRightEl = document.createElement('div');
        _detailRightEl.className = 'team-scroll team-merc-detail-right';
        _detailRightEl.setAttribute('data-scroll-region', '');
        _detailRightEl.setAttribute('tabindex', '0');
        rightShell.appendChild(_detailRightEl);
        _detailBodyEl.appendChild(rightShell);
        rootEl.appendChild(_detailBodyEl);
    }

    function setDetailTab(tab) {
        tab = tab === 'loadout' ? 'loadout' : 'profile';
        if (_detailTab === tab) return;
        _detailTab = tab;
        syncDetailTabs(findMercBySlot(_detailSlot));
        if (_detailRightEl) _detailRightEl.scrollTop = 0;
    }

    function syncDetailTabs(merc) {
        if (_detailTabsEl) {
            var custodyCount = merc ? mercCustodySlots(merc).length : 0;
            var tabs = _detailTabsEl.querySelectorAll('.team-merc-detail-tab[data-detail-tab]');
            for (var i = 0; i < tabs.length; i++) {
                var id = tabs[i].getAttribute('data-detail-tab');
                var active = id === _detailTab;
                tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
                tabs[i].classList.toggle('team-merc-detail-tab-active', active);
                if (id === 'loadout') {
                    tabs[i].textContent = custodyCount > 0 ? ('装备调配 · ' + custodyCount + ' 托管') : '装备调配';
                }
            }
        }
        if (_detailRightEl) {
            var panels = _detailRightEl.querySelectorAll('.team-merc-detail-tab-panel[data-tab-panel]');
            for (var p = 0; p < panels.length; p++) {
                panels[p].hidden = panels[p].getAttribute('data-tab-panel') !== _detailTab;
            }
        }
    }

    function renderDetailPage() {
        if (!_detailPage || !_detailBodyEl) return;
        // 未激活早退：培养页关闭时不重建 DOM / 不发 manifest promise（onDeploy / onRevive /
        // requestSnapshot 的例行刷新在页面关闭时是纯浪费）；「佣兵消失 → 关页」只需在激活时
        // 判断，并入下方分支后语义不变
        if (!_detailPage.isActive()) return;
        var merc = findMercBySlot(_detailSlot);
        if (!merc) {
            // 佣兵不存在（被解雇/数据刷新）→ 关闭培养页回名册
            _detailPage.close('merc-gone');
            return;
        }
        _detailTitleEl.textContent = merc.name + ' Lv.' + merc.level;

        Workbench.clearElement(_detailChipsEl);
        var chips = statusChips(merc);
        var genderChip = document.createElement('span');
        genderChip.className = 'team-detail-chip';
        genderChip.textContent = (merc.gender || '') + (merc.height ? ' · ' + merc.height + 'cm' : '');
        chips.push(genderChip);
        for (var c = 0; c < chips.length; c++) _detailChipsEl.appendChild(chips[c]);

        // 顶部动作：出战 · 休息（阵亡 → 复活 · 复活币×1）+ 解雇（唯一入口）
        Workbench.clearElement(_detailActionsEl);
        if (merc.dead) {
            var coins = _snapshot ? (_snapshot.reviveCoins || 0) : 0;
            var reviveBtn = button('复活 · 复活币×1', 'team-action-btn team-merc-act-revive', null);
            reviveBtn.setAttribute('data-tone', 'restore');
            reviveBtn.setAttribute('data-audio-cue', 'activate');
            reviveBtn.setAttribute('aria-label', '复活 ' + merc.name + '（消耗 1 枚复活币）');
            setActionBlocked(reviveBtn, coins <= 0 ? '复活币不足（商城/战利品可获得）' : '');
            if (coins > 0) reviveBtn.title = '消耗 1 枚复活币（持有 ' + coins + '）';
            reviveBtn.addEventListener('click', function() {
                if (guardBlocked(this)) return;
                onRevive(merc.slotIndex, this);
            });
            _detailActionsEl.appendChild(reviveBtn);
        } else {
            var deployBtn = button(merc.deployed ? '休息' : '出战', 'team-action-btn team-merc-act-deploy', null);
            deployBtn.setAttribute('data-tone', 'deploy');
            deployBtn.setAttribute('data-audio-cue', 'activate');
            deployBtn.setAttribute('aria-label', (merc.deployed ? '休息 ' : '出战 ') + merc.name);
            deployBtn.addEventListener('click', function() {
                if (guardBlocked(this)) return;
                onDeploy(merc.slotIndex, this);
            });
            _detailActionsEl.appendChild(deployBtn);
        }
        var dismissBtn = button('解雇', 'team-action-btn team-act-delete team-merc-act-dismiss', function() {
            confirmDismiss(merc);
        });
        dismissBtn.setAttribute('data-tone', 'danger');
        dismissBtn.setAttribute('aria-label', '解雇 ' + merc.name);
        dismissBtn.title = '解雇后将回到雇佣市场';
        _detailActionsEl.appendChild(dismissBtn);

        // body：左栏 doll host 重建（相机随 canvas 挂接）；右栏滚动列依次 特质 → 技能 → 装备
        destroyDetailDressup();   // 先毁旧相机 / 渲染器再清 viewport，监听器不残留
        Workbench.clearElement(_detailDollViewport);
        _detailDressupHost = document.createElement('div');
        _detailDressupHost.className = 'team-merc-dressup-host';
        _detailDollViewport.appendChild(_detailDressupHost);
        // picker 预览 overlay 挂在 doll 视口：随视口清列摘下后原样挂回（绝对定位叠放顶层）
        if (_loadoutPicker && _loadoutPickerMerc === _detailSlot
                && _loadoutPicker.getOverlayNode()) {
            _detailDollViewport.appendChild(_loadoutPicker.getOverlayNode());
        }

        // 滚动痛点根治（二期 §5，与组件选型无关的确定收益）：picker 根节点先摘出
        // （保住 tooltip/拖拽/焦点绑定与候选五态），右栏列重建后原样挂回并 setMerc
        // 局部恢复 picker 状态（选中槽/scope/候选）；scrollTop 全程保持，不再弹回顶部。
        var rightScrollTop = _detailRightEl.scrollTop;
        var pickerRoot = (_loadoutPicker && _loadoutPickerMerc === _detailSlot)
            ? _loadoutPicker.root : null;
        if (!pickerRoot) destroyLoadoutPicker();
        else if (pickerRoot.parentNode) pickerRoot.parentNode.removeChild(pickerRoot);
        Workbench.clearElement(_detailRightEl);
        var profilePanel = document.createElement('div');
        profilePanel.className = 'team-merc-detail-tab-panel';
        profilePanel.setAttribute('role', 'tabpanel');
        profilePanel.setAttribute('data-tab-panel', 'profile');

        var traitSection = detailSection('性格特质');
        var traitsGrid = document.createElement('div');
        traitsGrid.className = 'team-merc-traits-grid';
        renderTraits(merc, traitsGrid);
        traitSection.appendChild(traitsGrid);
        profilePanel.appendChild(traitSection);

        var skillSection = detailSection('战斗技能');
        var skillRows = document.createElement('div');
        skillRows.className = 'team-merc-skill-rows';
        renderSkillRows(merc, skillRows);
        skillSection.appendChild(skillRows);
        profilePanel.appendChild(skillSection);
        _detailRightEl.appendChild(profilePanel);

        var loadoutPanel = document.createElement('div');
        loadoutPanel.className = 'team-merc-detail-tab-panel';
        loadoutPanel.setAttribute('role', 'tabpanel');
        loadoutPanel.setAttribute('data-tab-panel', 'loadout');

        var equipSection = detailSection('装备调配');
        var hint = document.createElement('div');
        hint.className = 'team-merc-section-hint';
        hint.textContent = '交付背包装备覆盖该槽预设，下次出战生成时生效；取回后自动回落预设。手雷为消耗品，不参与托管。';
        equipSection.appendChild(hint);
        // LoadoutPicker 常驻两栏（槽位网格 + 候选栏同区同屏）：快照/写后局部刷新不销毁，
        // picker 状态（选中槽/scope/选中候选）经 setMerc 恢复，活跃候选随新 revision 重拉
        var pickerHost = document.createElement('div');
        pickerHost.className = 'team-merc-loadout-picker-host';
        equipSection.appendChild(pickerHost);
        loadoutPanel.appendChild(equipSection);
        _detailRightEl.appendChild(loadoutPanel);
        syncDetailTabs(merc);
        if (pickerRoot) pickerHost.appendChild(pickerRoot);
        else createLoadoutPicker(pickerHost);
        _loadoutPicker.setMerc(merc);
        _detailRightEl.scrollTop = rightScrollTop;

        renderDetailDressup(merc);
    }

    function detailSection(title) {
        var sec = document.createElement('section');
        sec.className = 'team-advance-section';
        var h = document.createElement('h3');
        h.className = 'team-advance-section-title';
        h.textContent = title;
        sec.appendChild(h);
        return sec;
    }

    // 性格特质六维条（最高维度标「主导」）
    function renderTraits(merc, gridEl) {
        var traits = merc.personality;
        if (traits && traits.length) {
            var topVal = -1;
            var t;
            for (t = 0; t < traits.length; t++) {
                if (traits[t].value > topVal) topVal = traits[t].value;
            }
            for (t = 0; t < traits.length; t++) {
                var tr = traits[t];
                var isTop = tr.value >= topVal - 0.0001;
                var row = document.createElement('div');
                row.className = 'team-merc-trait' + (isTop ? ' team-merc-trait-top' : '');
                var nameEl = document.createElement('span');
                nameEl.className = 'team-merc-trait-name';
                nameEl.textContent = tr.name;
                row.appendChild(nameEl);
                row.appendChild(meterNode(isTop ? 'top' : '', tr.value));
                var val = document.createElement('span');
                val.className = 'team-merc-trait-val';
                val.textContent = String(Math.round(tr.value * 100));
                row.appendChild(val);
                if (isTop) {
                    var tag = document.createElement('span');
                    tag.className = 'team-merc-trait-tag';
                    tag.textContent = '主导';
                    row.appendChild(tag);
                }
                gridEl.appendChild(row);
            }
        } else {
            var emptyRow = document.createElement('div');
            emptyRow.className = 'team-merc-empty-row';
            emptyRow.textContent = '性格情报暂不可用';
            gridEl.appendChild(emptyRow);
        }
    }

    // 战斗技能行（完整列表；skillTipHtml + hover/focus tooltip 协议保留）
    function renderSkillRows(merc, rowsEl) {
        var skills = merc.skills;
        if (skills && skills.length) {
            for (var s = 0; s < skills.length; s++) {
                var sk = skills[s];
                var srow = document.createElement('div');
                srow.className = 'team-merc-skill-row';
                srow.appendChild(buildSkillCell(sk));
                var info = document.createElement('div');
                info.className = 'team-merc-skill-row-info';
                var nm = document.createElement('div');
                nm.className = 'team-merc-skill-row-name';
                nm.textContent = sk.name;
                var lv = document.createElement('span');
                lv.className = 'team-merc-skill-row-lv';
                lv.textContent = 'Lv.' + (sk.level || 1);
                nm.appendChild(lv);
                var desc = document.createElement('div');
                desc.className = 'team-merc-skill-row-desc';
                desc.textContent = (sk.type || '') + ' · ' + (sk.trait || '');
                info.appendChild(nm);
                info.appendChild(desc);
                srow.appendChild(info);
                var stats = document.createElement('div');
                stats.className = 'team-merc-skill-row-stats';
                stats.innerHTML = '冷却 ' + (sk.cooldown || 0) + 's<br>消耗 ' + (sk.cost || 0) + ' MP';
                srow.appendChild(stats);
                rowsEl.appendChild(srow);
            }
        } else {
            var emptyRow = document.createElement('div');
            emptyRow.className = 'team-merc-empty-row';
            emptyRow.textContent = skills ? '该佣兵尚未习得技能' : '技能情报暂不可用';
            rowsEl.appendChild(emptyRow);
        }
    }

    // 装备格只读行式渲染（hire 右栏 / 世界内候选专用）：11 槽纯展示，零徽章零按钮。
    // 培养页可写装备调配自二期（2026-08-24）起由 LoadoutPicker 常驻两栏承担
    //（createLoadoutPicker；三态徽章经 decorateSlot 钩子挂接，语义不变）。
    function renderEquipManage(merc, gridEl) {
        var SLOTS = MercData.SLOTS;
        var equipBySlot = {};
        if (merc.equips) {
            for (var e = 0; e < merc.equips.length; e++) equipBySlot[merc.equips[e].slot] = merc.equips[e];
        }
        for (var i = 0; i < SLOTS.length; i++) {
            var slot = SLOTS[i];
            var eq = equipBySlot[slot];
            var cellWrap = document.createElement('div');
            cellWrap.className = 'team-merc-equip-slot';
            if (eq) {
                cellWrap.appendChild(buildEquipCell(eq, merc, slot));
            } else {
                var emptyCell = document.createElement('div');
                emptyCell.className = 'merc-equip-cell merc-equip-empty';
                emptyCell.title = MercData.SLOT_NAMES[slot] || '';
                cellWrap.appendChild(emptyCell);
            }
            cellWrap.appendChild(buildEquipSlotInfo(slot, eq));
            gridEl.appendChild(cellWrap);
        }
    }

    // 槽位标签 + 装备名两段信息（只读行与手雷行共用）
    function buildEquipSlotInfo(slot, eq) {
        var info = document.createElement('div');
        info.className = 'team-merc-equip-slot-info';
        var label = document.createElement('span');
        label.className = 'team-merc-equip-slot-label';
        label.textContent = MercData.SLOT_NAMES[slot] || '';
        var nameEl = document.createElement('span');
        nameEl.className = 'team-merc-equip-slot-name' + (eq ? '' : ' team-merc-equip-slot-vacant');
        nameEl.textContent = eq ? ((eq.displayname || eq.name) + ' +' + eq.level) : '空';
        info.appendChild(label);
        info.appendChild(nameEl);
        return info;
    }

    // 手雷槽（16）只读行：随行尾于 picker 槽位列，不进 picker 网格（纯经济消耗、出托管范围）。
    // 挂在 picker 根内（随其 detach 跳过右栏 clearElement 的绑定释放），故自管 tooltip 生命周期。
    function renderGrenadeReadonlyRow(mount, merc) {
        if (!mount) return;
        Workbench.clearElement(mount);
        if (!merc) return;
        var eq = null;
        if (merc.equips) {
            for (var e = 0; e < merc.equips.length; e++) {
                if (merc.equips[e].slot === 16) { eq = merc.equips[e]; break; }
            }
        }
        var row = document.createElement('div');
        row.className = 'team-merc-equip-slot team-merc-equip-slot-readonly';
        row.setAttribute('data-loadout-slot', '16');
        if (eq) {
            row.appendChild(buildEquipCell(eq, merc, 16));
        } else {
            var emptyCell = document.createElement('div');
            emptyCell.className = 'merc-equip-cell merc-equip-empty';
            emptyCell.title = MercData.SLOT_NAMES[16] || '';
            row.appendChild(emptyCell);
        }
        row.appendChild(buildEquipSlotInfo(16, eq));
        mount.appendChild(row);
    }

    // ── 佣兵装备托管（一期）：写通道 ──
    // 开放槽位 = merc 数组下标 6..15（头/上装/手/下装/脚/颈/长枪/手枪/手枪2/刀）；手雷 16 出范围。
    function isWritableLoadoutSlot(slot) {
        slot = Number(slot);
        return slot >= 6 && slot <= 15;
    }

    // 可操作门（展示层复算，权威裁决在 AS2 MercLoadoutService）：'' 可写，否则可读原因
    function loadoutOperateReason(merc) {
        var loadout = merc && merc.loadout;
        if (!loadout) return '装备托管数据不可用，请重新同步';
        if (loadout.equipLocked) return EQUIP_LOCKED_REASON;
        if (loadout.canOperate) return '';
        if (loadout.combatLocked) return '战斗地图中无法调整托管装备';
        if (loadout.deployState === 1) return '出战中的佣兵无法调整装备';
        if (loadout.deployState === -1) return '阵亡佣兵无法调整装备';
        return '当前无法调整托管装备';
    }

    // 可操作门（含对账锁；旧 renderEquipManage 锁存语义平移）：'' 可写，否则可读原因
    function loadoutOperateReasonFull(merc) {
        var reason = loadoutOperateReason(merc);
        if (!reason && hasActiveReconcile()) reason = '正在确认上次操作结果，暂时无法调整装备';
        return reason;
    }

    // 槽位托管态读取（picker 动词解析共用）：preset / custody / custody_corrupt
    function loadoutSlotState(merc, slotId) {
        var info = merc && merc.loadout && merc.loadout.slots
            ? merc.loadout.slots[String(slotId)] : null;
        return info && info.state || 'preset';
    }

    // ── 佣兵装备托管（二期 2026-08-24）：LoadoutPicker 常驻接入 ──
    // 布局 = 槽位图标网格（护具 6..11 / 武装 12..15，3 列紧凑网格；手雷 16 只读随行尾）
    // + 常驻候选栏（五态 / 兼容·背包 scope / 独立滚动区）。点槽联动（requestKey 栅栏 +
    // 乐观切换回滚）、单击纸娃娃预览、双击/主按钮/拖拽提交、custody 槽落点 = 替换语义。
    // AS2 wire 命令名与载荷形状不变（panel='mercs'，loadout_candidates 增 scope 字段，
    // deliver/replace/withdraw 原样）；候选读取经 _loadoutCandidatesSeq + picker requestKey
    // 双栅栏（迟到回包不复活）。
    function createLoadoutPicker(host) {
        destroyLoadoutPicker();
        _loadoutPicker = MercLoadoutPicker.createView({
            document: document,
            overlayHost: _detailDollViewport,
            badgeOf: function(state) { return TeamShared.buildCustodyBadge(state); },
            slotNameOf: function(id) { return MercData.SLOT_NAMES[id] || String(id); },
            operateReasonOf: loadoutOperateReasonFull,
            iconHtml: function(name, className) {
                var html = (typeof Icons !== 'undefined' && Icons.html)
                    ? Icons.html(name, className || 'inventory-owned-icon',
                        ' onerror="this.style.display=\'none\'"') : '';
                return html || '<span class="' + (className || 'inventory-owned-icon')
                    + ' inventory-icon-fallback" aria-hidden="true">◇</span>';
            },
            releaseGrid: function(grid) {
                if (_tooltipScope && _tooltipScope.releaseTree) _tooltipScope.releaseTree(grid);
            },
            bindSlotTooltip: function(slot, presentation, slotId) {
                var merc = findMercBySlot(_detailSlot);
                if (merc) bindLoadoutTip(slot, presentation, merc, String(slotId), null);
            },
            bindCandidateTooltip: function(node, candidate, isSuppressed) {
                var merc = findMercBySlot(_detailSlot);
                if (!merc || !candidate || !candidate.raw) return null;
                return bindLoadoutTip(node, candidate.raw.item || {}, merc,
                    loadoutTooltipSlotId(candidate), candidate.raw.source || null);
            },
            renderGrenade: renderGrenadeReadonlyRow,
            onSlotSelect: function(selection) { return requestLoadoutCandidates(selection); },
            onCandidateScopeChange: function(scope, selection) {
                return requestLoadoutCandidates(selection);
            },
            onCandidateSelect: function(candidate) { previewLoadoutCandidate(candidate); },
            onCommit: function(candidate, slotKey) { commitLoadoutCandidate(slotKey, candidate); },
            onSlotDropEquip: function(slotKey, candidate) {
                return dropLoadoutCandidate(slotKey, candidate);
            },
            onWithdraw: function(slotId, btn) {
                var merc = findMercBySlot(_detailSlot);
                if (merc) onLoadoutWithdraw(merc, slotId, btn);
            },
            onToggleSuppress: function(slotId, nextSuppressed, btn) {
                var merc = findMercBySlot(_detailSlot);
                if (merc) onLoadoutSuppress(merc, slotId, nextSuppressed, btn);
            }
        });
        _loadoutPickerMerc = _detailSlot;
        _loadoutPicker.mount(host);
    }

    function destroyLoadoutPicker() {
        _loadoutCandidatesSeq++;   // 作废在飞候选响应（picker 销毁后迟到回包不复活）
        if (_loadoutPicker) {
            _loadoutPicker.destroy();
            _loadoutPicker = null;
        }
        _loadoutPickerMerc = -1;
    }

    // 候选 tooltip / 预览的落点槽位：选中槽优先，背包总览取白名单首个兼容槽
    //（lease 复证走 source，slotKey 仅定位佣兵槽位）
    function loadoutTooltipSlotId(candidate) {
        var selected = _loadoutPicker && _loadoutPicker.getSelectedSlotKey();
        var id = MercLoadoutChannel.slotIdFromKey(selected);
        if (id) return id;
        var slots = candidate && candidate.raw && candidate.raw.eligibleSlots;
        return Array.isArray(slots) && slots.length ? String(slots[0]) : '6';
    }

    // 候选读取通道：兼容 tab = slot scope（单槽 use 预过滤），背包 tab = backpack scope
    //（背包全部占用格逐候选带 eligibleSlots 白名单）；loadoutRevision 随响应锁存供写通道。
    // 返回 callId（异步，回包经双栅栏投递 setCandidates/setCandidateFailure）或
    // false（准入门拒 → picker 乐观切换回滚）。
    function requestLoadoutCandidates(selection) {
        var merc = findMercBySlot(_detailSlot);
        if (!merc || !_loadoutPicker) return false;
        if (guardMutation()) return false;
        if (loadoutOperateReasonFull(merc)) return false;
        var scope = selection && selection.candidateScope === 'backpack' ? 'backpack' : 'slot';
        var slotId = MercLoadoutChannel.slotIdFromKey(selection && selection.key);
        var seq = ++_loadoutCandidatesSeq;
        var requestKey = selection && selection.requestKey;
        return sendPanelMsg('loadout_candidates',
            MercLoadoutChannel.requestPayload(merc, slotId, scope),
            function(data) {
                if (seq !== _loadoutCandidatesSeq) return;
                if (!_loadoutPicker || _loadoutPickerMerc !== _detailSlot) return;
                if (!data || !data.success) {
                    _loadoutPicker.setCandidateFailure(requestKey, data && data.error);
                    return;
                }
                _loadoutCandidatesRevision = MercLoadoutChannel.revisionOf(data, merc);
                _loadoutPicker.setCandidates(requestKey,
                    MercLoadoutChannel.projectCandidates(merc, data, scope));
            }) || false;
    }

    // 提交（主按钮 / 双击）：动词由落点槽位托管态解析（preset→deliver，custody→replace，
    // 损坏占位 fail-closed）；expectedLoadoutRevision 以候选响应为准（拉取时刻权威 revision）
    function commitLoadoutCandidate(slotKey, candidate) {
        var merc = findMercBySlot(_detailSlot);
        var slotId = MercLoadoutChannel.slotIdFromKey(slotKey);
        var operation = merc && MercLoadoutChannel.operationForState(
            loadoutSlotState(merc, slotId));
        if (!merc || !candidate || !slotId || !operation) return false;
        onLoadoutWrite(merc, slotId, operation, candidate, _loadoutCandidatesRevision, null);
        return true;
    }

    // 拖拽落点提交：与主按钮同通道（custody 落点 = 替换语义）
    function dropLoadoutCandidate(slotKey, candidate) {
        return commitLoadoutCandidate(slotKey, candidate);
    }

    // 候选单击 = 纸娃娃预览联动（设计 §3.2 preview port）：经 MercPortraits 把候选临时
    // 并入渲染态（选中槽优先，背包总览取白名单首槽）；取消/提交后恢复权威投影。
    function previewLoadoutCandidate(candidate) {
        if (!_dressupDetailRenderer || !_detailPage || !_detailPage.isActive()) return;
        var merc = findMercBySlot(_detailSlot);
        if (!merc) return;
        var previewMerc = merc;
        var item = candidate && candidate.raw && candidate.raw.item;
        if (item) {
            var slotId = loadoutTooltipSlotId(candidate);
            var equips = (merc.equips || []).slice();
            var entry = {
                slot: Number(slotId),
                name: item.name || item.raw || item.displayName || '',
                displayname: item.displayName || item.name || '',
                icon: item.icon || item.name || '',
                level: Number(item.enhancementLevel) || 0
            };
            var replaced = false;
            for (var i = 0; i < equips.length; i++) {
                if (equips[i].slot === Number(slotId)) { equips[i] = entry; replaced = true; break; }
            }
            if (!replaced) equips.push(entry);
            previewMerc = {};
            for (var key in merc) {
                if (Object.prototype.hasOwnProperty.call(merc, key)) previewMerc[key] = merc[key];
            }
            previewMerc.equips = equips;
        }
        var state = buildMercDressupState(previewMerc, DRESSUP_BODY_FIT_FIELDS, 0.92, 16,
            null, 'battle', DRESSUP_BATTLE_STATE);
        if (state) _dressupDetailRenderer.render(state);
    }

    // 交付 / 替换（source 为候选响应里 lease-bound 的背包格引用；载荷形状经 channel 装配，
    // 命令名 / 字段与一期逐字一致）；picker 写在飞投影 write_pending（槽位/候选/scope 锁定）
    function onLoadoutWrite(merc, slotKey, operation, candidate, revision, btn) {
        if (guardMutation()) return;
        beginOp(btn);
        if (_loadoutPicker) _loadoutPicker.setWritePending(true);
        sendPanelMsg(MercLoadoutChannel.writeCommand(operation),
            MercLoadoutChannel.writePayload(merc, slotKey, operation, candidate, revision),
            function(data) {
                handleLoadoutWriteResponse(merc, slotKey, operation, btn, data);
            });
    }

    // 取回（无 source；revision 取当前投影，AS2 复查；直接 loadout_withdraw 不走候选）
    function onLoadoutWithdraw(merc, slotKey, btn) {
        if (guardMutation()) return;
        var revision = merc.loadout ? Number(merc.loadout.loadoutRevision) || 0 : 0;
        beginOp(btn);
        if (_loadoutPicker) _loadoutPicker.setWritePending(true);
        sendPanelMsg('loadout_withdraw',
            MercLoadoutChannel.writePayload(merc, slotKey, 'withdraw', null, revision),
            function(data) {
                handleLoadoutWriteResponse(merc, slotKey, 'withdraw', btn, data);
            });
    }

    // 屏蔽/恢复自带预设装备（无 source，绝不触碰背包；revision 取当前投影，AS2 复查）
    function onLoadoutSuppress(merc, slotKey, suppressed, btn) {
        if (guardMutation()) return;
        var revision = merc.loadout ? Number(merc.loadout.loadoutRevision) || 0 : 0;
        var op = suppressed ? 'suppress_on' : 'suppress_off';
        beginOp(btn);
        if (_loadoutPicker) _loadoutPicker.setWritePending(true);
        sendPanelMsg('loadout_suppress',
            MercLoadoutChannel.writePayload(merc, slotKey, 'suppress', null, revision,
                { suppressed: !!suppressed }),
            function(data) {
                handleLoadoutWriteResponse(merc, slotKey, op, btn, data);
            });
    }

    // 托管写统一响应：成功用响应里的 loadout + inventorySnapshot 对账（投影即刻生效、
    // 背包快照留存供核对），再重拉权威快照刷新有效装备投影；确定失败按错误码给可读原因；
    // 可疑失败（client_timeout/timeout/delivery_unknown）由锁存合同接管，不乐观改库存。
    // 二期 §5 滚动痛点根治：写成功后只局部刷新装备调配区（picker 常驻不销毁、
    // 右栏 scrollTop 保持、活跃候选随新 revision 重拉），不再整列重建/关闭候选栏。
    function handleLoadoutWriteResponse(merc, slotKey, operation, btn, data) {
        endOp(btn);
        var slotName = MercData.SLOT_NAMES[slotKey] || slotKey;
        if (data && data.success) {
            if (data.loadout) merc.loadout = data.loadout;
            if (data.inventorySnapshot) _lastLoadoutInventory = data.inventorySnapshot;
            var okText = operation === 'deliver'
                ? slotName + ' 已交付，下次出战生成时生效'
                : operation === 'replace'
                    ? slotName + ' 托管装备已替换，原托管物已放回来源背包格'
                    : operation === 'suppress_on'
                        ? slotName + ' 自带装备已屏蔽（不会进入背包），下次出战不携带'
                        : operation === 'suppress_off'
                            ? slotName + ' 自带装备已恢复，下次出战生成时生效'
                            : slotName + ' 托管装备已取回，该槽回落预设';
            if (_loadoutPicker) {
                _loadoutPicker.showActionNotice('success', okText);
                _loadoutPicker.setWritePending(false);
            }
            TeamShared.toast(okText, 'success');
            renderDetailPage();
            requestSnapshot();   // 有效装备投影与背包 lease 已随写变化，重拉权威
            return;
        }
        var opLabel = operation === 'deliver' ? '交付'
            : operation === 'replace' ? '替换'
            : operation === 'suppress_on' ? '屏蔽预设'
            : operation === 'suppress_off' ? '恢复预设' : '取回';
        var failText = opLabel + '失败：' + loadoutErrorText(data);
        if (_loadoutPicker) {
            _loadoutPicker.showActionNotice('error', failText);
            _loadoutPicker.setWritePending(false);
        }
        TeamShared.toast(failText, 'error', data && data.error ? { code: data.error, domain: 'merc' } : undefined);
        // stale_state 等确定失败同样刷新本地投影；锁存期间由对账链负责重拉
        if (hasActiveReconcile()) {
            // 锁存接管：picker 整区转 locked（对账锁可读原因），候选栏不销毁
            if (_loadoutPicker && _loadoutPickerMerc === _detailSlot) _loadoutPicker.setMerc(merc);
        } else requestSnapshot();
    }

    function mercCopyFallback(code, fallback) {
        var key = String(code || '');
        if (typeof PlayerCopy !== 'undefined' && PlayerCopy && PlayerCopy.isKnown(key)) {
            return PlayerCopy.text(key, { domain: 'merc', fallback: fallback });
        }
        return fallback;
    }

    // 雇佣错误码 → 可读文案
    function hireErrorText(code) {
        var key = String(code || '');
        var map = {
            slots_full: '佣兵栏位已满',
            insufficient_gold: '金币不足',
            insufficient_kpoint: 'K 点不足',
            merc_not_found: '该佣兵已不在雇佣市场',
            invalid_index: '雇佣目标索引无效，请刷新列表',
            pool_changed: '佣兵列表已变化，请重新确认',
            busy: '上一项操作尚未结束',
            disconnected: '游戏连接已断开',
            timeout: '游戏响应超时，还不确定雇佣是否完成；正在重新同步，不会重复扣费',
            delivery_unknown: '还不确定雇佣是否完成，正在重新同步；不会重复扣费',
            client_timeout: '等待游戏响应超时，还不确定雇佣是否完成；正在重新同步，不会重复扣费'
        };
        if (Object.prototype.hasOwnProperty.call(map, key)) return map[key];
        return mercCopyFallback(key, '雇佣未完成，请重试');
    }

    // 错误码 → 可读文案（与 AS2/Host 契约逐字对齐，含锁存三件套）
    function loadoutErrorText(data) {
        var code = String(data && data.error || '');
        var map = {
            invalid_index: '佣兵索引已失效，请重新选择',
            merc_not_found: '佣兵已不在名册中',
            merc_id_mismatch: '佣兵身份已变化，请重新选择',
            equip_locked: EQUIP_LOCKED_REASON,
            slot_locked: '该槽位不支持托管',
            combat_locked: '战斗地图中无法调整装备',
            merc_deployed: '出战中的佣兵无法调整装备',
            merc_dead: '阵亡佣兵无法调整装备',
            stale_state: '数据已变化，已为你刷新，请重试',
            unsupported_container: '仅支持背包装备',
            level_locked: '佣兵等级不足，无法装备',
            item_incompatible: '装备与槽位不匹配',
            invalid_item: '该物品无法用于佣兵托管',
            custody_exists: '该槽位已有托管装备，请改用替换或先取回托管装备',
            no_custody: '该槽位没有托管装备',
            no_preset: '该槽位没有自带预设装备',
            already_suppressed: '该槽位自带装备已处于屏蔽状态',
            not_suppressed: '该槽位自带装备尚未屏蔽',
            invalid_param: '参数无效，请刷新后重试',
            custody_corrupt: '装备数据异常，已暂停修改',
            inventory_full: '背包没有空位',
            inventory_unavailable: '背包尚未就绪',
            busy: '上一项操作尚未结束',
            commit_failed: '装备变更未完成，原有装备保持不变',
            rollback_failed: '装备恢复异常，已暂停修改，请保留存档并反馈',
            custody_not_empty: '请先取回全部托管装备',
            timeout: '游戏响应超时，还不确定装备调整是否完成；正在重新同步，物品不会丢失',
            delivery_unknown: '还不确定装备调整是否完成，正在重新同步；物品不会丢失',
            client_timeout: '等待游戏响应超时，还不确定装备调整是否完成；正在重新同步，物品不会丢失'
        };
        if (Object.prototype.hasOwnProperty.call(map, code)) return map[code];
        return mercCopyFallback(code, '操作未完成，请重试');
    }
    function mercActionErrorText(code) {
        var key = String(code || '');
        var map = {
            custody_not_empty: '请先取回全部托管装备',
            no_revive_coin: '复活币不足',
            slots_full: '佣兵已满，请先解雇腾位',
            deploy_full: '出战名额已满，请先让其他佣兵休息',
            max_deployed: '出战名额已满，请先让其他佣兵休息',
            insufficient_gold: '金币不足',
            level_gap: '低等级时无法雇佣等级过高的佣兵',
            npc_gone: 'NPC 已离开，雇佣取消',
            in_combat: '战斗中无法执行此操作',
            dead: '阵亡佣兵无法出战，请先复活',
            merc_dead: '阵亡佣兵无法出战，请先复活',
            not_dead: '该佣兵无需复活',
            busy: '正在处理另一项操作，请稍候',
            not_ready: '佣兵数据尚未就绪，请稍后重试',
            not_found: '佣兵状态已变化，请刷新后重试',
            invalid_slot: '佣兵栏位已变化，请刷新后重试',
            stale_state: '佣兵状态已变化，请刷新后重试',
            disconnected: '连接已断开',
            timeout: '等待响应超时，请先查看结果，不要重复操作',
            client_timeout: '等待响应超时，请先查看结果，不要重复操作',
            delivery_unknown: '还不确定操作是否完成，正在重新同步；不会重复扣费'
        };
        if (Object.prototype.hasOwnProperty.call(map, key)) return map[key];
        return mercCopyFallback(key, '操作未完成，请重试');
    }

    function mercCustodySlots(merc) {
        var slots = merc && merc.loadout && merc.loadout.slots;
        if (!slots) return [];
        var list = [];
        for (var s = 6; s <= 15; s++) {
            var info = slots[String(s)];
            if (info && (info.state === 'custody' || info.state === 'custody_corrupt')) {
                list.push({
                    slotId: s,
                    slotName: (MercData.SLOT_NAMES && MercData.SLOT_NAMES[s]) || ('槽位 ' + s),
                    state: info.state,
                    itemName: info.custody && (info.custody.displayname || info.custody.name) || ''
                });
            }
        }
        return list;
    }

    // 解雇：托管装备前置拦截 + 共享 modal（danger 主按钮），替代自绘 confirm overlay
    function confirmDismiss(merc) {
        if (guardMutation()) return;
        if (!_shell) return;
        var custody = mercCustodySlots(merc);
        if (custody.length > 0) {
            cue('illegal');
            var names = [];
            for (var i = 0; i < custody.length; i++) {
                names.push(custody[i].slotName + (custody[i].itemName ? '「' + custody[i].itemName + '」' : '（异常占位）'));
            }
            _shell.openModal({
                kind: 'info',
                kicker: '无法解雇',
                title: '请先取回托管装备',
                message: merc.name + ' 仍有 ' + custody.length + ' 处托管装备未取回：' + names.join('、') + '。',
                detail: '为防止背包装备丢失，请先取回全部托管装备后再解雇。',
                actions: [
                    { id: 'cancel', label: '知道了', audioCue: 'back' },
                    { id: 'goto-loadout', label: '前往装备调配', primary: true, audioCue: 'navigate',
                        onSelect: function() { openDetail(merc.slotIndex, 'loadout'); } }
                ]
            });
            return;
        }
        _shell.openModal({
            kind: 'confirm',
            // 名册卡直操解雇也触发此 modal，kicker 用中性的「佣兵管理」（不只培养页入口）
            kicker: '佣兵管理',
            title: '确认解雇',
            message: '确定要解雇 ' + merc.name + '（Lv.' + merc.level + '）吗？',
            detail: '解雇后将回到雇佣市场。',
            actions: [
                { id: 'cancel', label: '取消', audioCue: 'back' },
                { id: 'confirm', label: '确认解雇', primary: true, danger: true, audioCue: 'destructive',
                    onSelect: function() { doDismiss(merc.slotIndex); } }
            ]
        });
    }

    function doDismiss(slotIndex) {
        if (guardMutation()) return;
        beginOp(null);
        sendPanelMsg('dismiss', { mercIndex: slotIndex }, function(data) {
            endOp(null);
            if (data.success) {
                if (_detailPage && _detailPage.isActive()) _detailPage.close('dismissed');
                _selectedSlot = -1;
                TeamShared.toast('已解雇 ' + data.mercName, 'success');
                requestSnapshot();
            } else {
                TeamShared.toast('解雇失败：' + mercActionErrorText(data && data.error), 'error', data && data.error ? { code: data.error, domain: 'merc' } : undefined);
            }
        });
    }

    // ═══════════════════════════════════════════════════════════
    // 操作处理（协议与现役逐条一致；按钮 pending + blocked 可读原因）
    // ═══════════════════════════════════════════════════════════
    function syncMercLoadoutDeployState(merc) {
        if (!merc || !merc.loadout) return;
        var nextState = merc.dead ? -1 : (merc.deployed ? 1 : 0);
        merc.loadout.deployState = nextState;
        merc.loadout.canOperate = !merc.loadout.equipLocked
            && !merc.loadout.combatLocked
            && nextState === 0;
    }

    function onDeploy(slotIndex, btn) {
        if (guardMutation()) return;
        var merc = findMercBySlot(slotIndex);
        if (!merc) return;
        beginOp(btn);
        sendPanelMsg('deploy', { mercIndex: slotIndex }, function(data) {
            endOp(btn);
            if (data.success) {
                merc.deployed = data.deployed;
                syncMercLoadoutDeployState(merc);
                updateHeaderMetrics();
                refreshCard(slotIndex);
                if (_selectedSlot === slotIndex) renderDetail();
                renderDetailPage();
                TeamShared.toast(merc.deployed ? '已出战' : '已休息', 'success');
            } else {
                TeamShared.toast('操作失败：' + mercActionErrorText(data && data.error), 'error', data && data.error ? { code: data.error, domain: 'merc' } : undefined);
            }
        });
    }

    // 阵亡佣兵复活：消耗 1 枚复活币；no_revive_coin 映射「复活币不足」（与现役一致）
    function onRevive(slotIndex, btn) {
        if (guardMutation()) return;
        var merc = findMercBySlot(slotIndex);
        if (!merc) return;
        beginOp(btn);
        sendPanelMsg('revive', { mercIndex: slotIndex }, function(data) {
            endOp(btn);
            if (typeof data.reviveCoins === 'number' && _snapshot) _snapshot.reviveCoins = data.reviveCoins;
            if (!data.success) {
                TeamShared.toast('复活失败：' + mercActionErrorText(data && data.error), 'error', data && data.error ? { code: data.error, domain: 'merc' } : undefined);
                updateHeaderMetrics();
                if (_selectedSlot === slotIndex) renderDetail();
                renderDetailPage();
                return;
            }
            merc.dead = false;
            merc.deployed = false;
            syncMercLoadoutDeployState(merc);
            updateHeaderMetrics();
            refreshCard(slotIndex);
            if (_selectedSlot === slotIndex) renderDetail();
            renderDetailPage();
            TeamShared.toast('已复活 ' + data.mercName + '（剩余复活币 ' + (_snapshot ? (_snapshot.reviveCoins || 0) : 0) + '）', 'success');
        });
    }

    // 世界内雇佣（NPC 处确认）：旧 Symbol 2035 的 web 等价。world_hire 走 mercs 通道，
    // AS2 用 _pendingHireNpc 读权威、扣费、写入、spawn 于 NPC 位 + 删 NPC。回 hired:true → 关面板。
    function onWorldHire(btn) {
        if (_selectedSlot !== CANDIDATE_SLOT || !_hireCandidate || guardMutation()) return;
        beginOp(btn);
        sendPanelMsg('world_hire', {}, function(data) {
            endOp(btn);
            if (data && data.success && data.hired) {
                requestClose();   // 已 spawn + 删 NPC，关面板交还 Flash
                return;
            }
            TeamShared.toast('雇佣失败：' + mercActionErrorText(data && data.error), 'error', data && data.error ? { code: data.error, domain: 'merc' } : undefined);
        });
    }

    // 操作锁 + 按钮 pending（TeamShared.setPending 投影）；
    // data-team-busy 投影到壳根（指针锁样式由 team.css 消费，对齐旧版 .pet-busy 语义）
    function beginOp(btn) {
        _busy = true;
        if (_shell) _shell.getRoot().setAttribute('data-team-busy', 'true');
        if (btn) TeamShared.setPending(btn, true);
        if (_shell) _shell.setStatus('处理中', Workbench.WorkbenchState.PENDING);
    }
    function endOp(btn) {
        _busy = false;
        // onClose / teardown 后 shell 可能已销毁（_shell 置空），必须判空
        if (btn) TeamShared.setPending(btn, false);
        if (_shell) {
            _shell.getRoot().removeAttribute('data-team-busy');
            if (hasActiveReconcile()) {
                projectReconcileLock();
            } else {
                _shell.getRoot().removeAttribute('data-team-reconcile');
                if (!_loadError) {
                    _shell.setStatus(_snapshot ? '就绪' : '读取中',
                        _snapshot ? Workbench.WorkbenchState.READY : Workbench.WorkbenchState.LOADING);
                }
            }
        }
    }

    function guardMutation() {
        if (_busy) { notifyBusy(); return true; }
        if (!hasActiveReconcile()) return false;
        projectReconcileLock();
        TeamShared.toast('正在确认上次操作结果，请稍候再试。', 'warning');
        return true;
    }

    // busy 守卫的可读反馈（设计 §4：blocked 给可读原因，不允许可点外观 + silent no-op）。
    // 仅用户动作处理器调用；纯内部程序化路径（requestHireList / maybeAutoFill / onHireScroll）保持静默
    function notifyBusy() {
        if (_shell) _shell.setStatus('操作进行中，请稍候…', Workbench.WorkbenchState.PENDING);
    }

    // ═══════════════════════════════════════════════════════════
    // 装备 Tooltip — hover 语义原样（先出基本信息、异步 rich 回包后原位升级），
    // 生命周期由 PanelTooltip scope 托管。2026-08-23 托管一期起：在职佣兵可写槽（6..15）
    // 改走 loadout_tooltip 实例级富注释（托管槽 = 冻结克隆，预设槽由 AS2 应用默认强化口径）；
    // 雇佣池 / 世界候选（无权威 mercIndex）与手雷槽（16，出范围）沿用 equip_tooltip 协议。
    function bindEquipTip(cell, eq, merc, slot) {
        if (!_tooltipScope) return;
        if (merc && Number(merc.slotIndex) >= 0 && merc.loadout && isWritableLoadoutSlot(slot)) {
            bindLoadoutTip(cell, eq, merc, String(slot), null);
            return;
        }
        var raw = eq.raw || eq.name;
        if (!raw) return;
        var item = {
            raw: raw,
            level: Number(eq.level) || 0,
            iconKey: eq.icon || eq.name,
            displayname: eq.displayname || eq.name
        };
        _tooltipScope.bindAsync(cell, {
            profile:'dense-inspect',
            key: item.raw + '|' + item.level,
            item: item,
            cache: _ttCache,
            renderBasic: function(it) { return buildBasicTooltipHtml(it.displayname, it.level, it.iconKey); },
            renderRich: function(it, data) { return buildRichTooltipHtml(data, it.iconKey); },
            fetch: function(it, callback) { requestEquipTooltip(it, callback); }
        });
    }

    // 实例级富注释：slotKey 定位佣兵槽位（托管有效→冻结克隆，否则→预设默认强化口径）；
    // source 非空时按背包候选格复证（lease-bound）。缓存 key 绑 revision/lease，快照到达即整册失效。
    function bindLoadoutTip(cell, eq, merc, slotKey, source) {
        if (!_tooltipScope) return null;
        var raw = eq.raw || eq.name;
        if (!raw) return null;
        var revision = merc.loadout ? Number(merc.loadout.loadoutRevision) || 0 : 0;
        var sourceKey = source
            ? String(source.containerId || '') + ':' + String(source.slot) + ':'
                + String(source.expectedLease || '')
            : 'slot';
        var item = {
            raw: raw,
            level: Number(eq.level != null ? eq.level : eq.enhancementLevel) || 0,
            iconKey: eq.icon || eq.name,
            displayname: eq.displayname || eq.displayName || eq.name
        };
        return _tooltipScope.bindAsync(cell, {
            profile:'dense-inspect',
            key: 'L|' + merc.slotIndex + '|' + slotKey + '|' + revision + '|' + sourceKey + '|' + raw,
            item: item,
            cache: _ttCache,
            renderBasic: function(it) { return buildBasicTooltipHtml(it.displayname, it.level, it.iconKey); },
            renderRich: function(it, data) { return buildRichTooltipHtml(data, data.iconName || it.iconKey); },
            fetch: function(it, callback) {
                var extra = { mercIndex: merc.slotIndex, mercId: merc.id || '', slotKey: slotKey };
                if (source) extra.source = source;
                sendPanelMsg('loadout_tooltip', extra, function(resp) {
                    if (!resp || !resp.success) return;   // 失败不落缓存、不自动重试（hover 语义原样）
                    callback({
                        success: true,
                        descHTML: resp.descHTML || '',
                        introHTML: resp.introHTML || '',
                        document: resp.document,
                        displayname: resp.displayname || '',
                        itemName: resp.itemName || it.raw,
                        iconName: resp.iconName || ''
                    });
                });
            }
        });
    }

    function buildBasicTooltipHtml(displayName, level, iconKey) {
        var iconHtml = PanelTooltip.dynamicIconHtml(iconKey);
        var iconBlock = iconHtml
            ? '<div class="kshop-tt-icon">' + iconHtml + '</div>'
            : '';
        return '<div class="kshop-tt-rich merc-tt-basic">' +
                iconBlock +
                '<div class="kshop-tt-desc">' +
                    '<div class="kshop-tt-header"><b>' + TeamShared.escapeHtml(displayName) + '</b>' +
                        ' <span class="kshop-tt-dim">Lv.' + level + '</span></div>' +
                    '<div class="kshop-tt-loading">加载中...</div>' +
                '</div>' +
            '</div>';
    }

    function buildRichTooltipHtml(data, iconKey) {
        return PanelTooltip.buildItemRichHtml({
            iconHtml:  PanelTooltip.dynamicIconHtml(iconKey),
            iconUrl:   PanelTooltip.staticIconUrl(iconKey),
            introHTML: data.introHTML,
            descHTML:  data.descHTML,
            document:  data.document,
            rootClass: 'merc-tt-rich'
        });
    }

    // 雇佣池 / 世界候选 / 手雷槽的 legacy 通道：消息格式与现役逐字一致；
    // 失败不落缓存、不自动重试（hover 语义原样）
    function requestEquipTooltip(item, callback) {
        sendPanelMsg('equip_tooltip', {
            raw: item.raw,
            level: item.level
        }, function(resp) {
            if (!resp || !resp.success) return;
            callback({
                success: true,
                descHTML: resp.descHTML || '',
                introHTML: resp.introHTML || '',
                document: resp.document,
                displayname: resp.displayname || '',
                itemName: resp.itemName || item.raw
            });
        });
    }

    // ═══════════════════════════════════════════════════════════
    // 纸娃娃预览：卡片/右栏使用共享缓存图，培养页使用单个 live canvas。
    // manifest、性别/外观归一与状态构建统一由 MercPortraits 负责。
    // ═══════════════════════════════════════════════════════════
    function ensureDressupManifest() {
        if (_dressupManifest) return Promise.resolve(_dressupManifest);
        return MercPortraits.loadManifest().then(function(manifest) {
            _dressupManifest = manifest;
            return manifest;
        });
    }

    function buildMercDressupState(merc, fitFields, zoom, margin, drawFields, rig, stateLabel, vAlign) {
        if (!_dressupManifest) return null;
        return MercPortraits.buildState(merc, {
            manifest: _dressupManifest,
            fitFields: fitFields,
            drawFields: drawFields,
            rig: rig,
            stateLabel: stateLabel,
            zoom: zoom,
            margin: margin,
            vAlign: vAlign
        });
    }

    function updatePortraitHost(host, merc, variant) {
        if (!host) return;
        MercPortraits.updateHost(host, merc, {
            variant: variant || 'card',
            selector: '.merc-card-portrait',
            className: 'merc-card-portrait merc-dressup-portrait'
                + (variant === 'decision' ? ' merc-decision-portrait' : ''),
            alt: '佣兵造型'
        });
    }

    function destroyDetailDressup() {
        // 相机先毁：deactivate 内部移除 transform / 输入监听 / 控制条，退出培养页即清零
        if (_detailCamera) {
            _detailCamera.destroy();
            _detailCamera = null;
        }
        if (_dressupDetailRenderer) {
            _dressupDetailRenderer.destroy();
            _dressupDetailRenderer = null;
        }
        _dressupDetailCanvas = null;
    }

    // 培养页全身预览：战斗 rig 空手站立（修正 dialogue man pose 的武器错位），全身居中
    function renderDetailDressup(merc) {
        var host = _detailDressupHost;
        if (!host) return;
        destroyDetailDressup();
        host.classList.add('team-merc-dressup-loading');
        host.textContent = '加载造型...';
        var token = String(Date.now()) + Math.random();
        host._dressupToken = token;
        ensureDressupManifest().then(function() {
            if (host._dressupToken !== token || !_detailPage || !_detailPage.isActive()) return;
            host.textContent = '';
            host.classList.remove('team-merc-dressup-loading');
            var canvas = document.createElement('canvas');
            canvas.className = 'team-merc-dressup-canvas merc-detail-dressup-canvas';
            host.appendChild(canvas);
            _dressupDetailCanvas = canvas;
            // H1：内嵌共享瞬态相机（参照 character-build-doll-preview 的消费方式，但不迁页——
            // 相机直接挂在培养页左栏 doll 区；transform 只作用 exact canvas）。
            // 模块缺失时优雅降级为静态预览（与纸娃娃链同策略，不进 fail-fast 清单）。
            // K-B-2：相机先于渲染器创建——控件条入主后布局即终态，渲染器首帧量到的
            // 才是扣掉顶部控件条的真实视口高（后创建会按空控件条的虚高锁定画布固有尺寸）
            if (typeof WorkbenchInspectionViewport !== 'undefined' && WorkbenchInspectionViewport
                    && _detailDollViewport && _detailDollControls) {
                _detailCamera = WorkbenchInspectionViewport.create({
                    document: document,
                    viewport: _detailDollViewport,
                    target: canvas,
                    controlsHost: _detailDollControls,
                    ariaLabel: '佣兵造型预览，可拖拽或使用方向键移动',
                    defaultZoom: 1,
                    fitZoom: 1,
                    minZoom: 1,
                    maxZoom: 3,
                    zoomStep: 0.2,
                    panStep: 34,
                    fitLabel: '全貌',
                    active: true
                });
            }
            _dressupDetailRenderer = DressupDollRenderer.create(canvas, {
                manifest: _dressupManifest,
                width: 360,
                height: 380,
                fps: 24
            });
            var state = buildMercDressupState(merc, DRESSUP_BODY_FIT_FIELDS, 0.92, 16, null, 'battle', DRESSUP_BATTLE_STATE);
            if (state) _dressupDetailRenderer.render(state);
        }).catch(function() {
            if (host._dressupToken !== token) return;
            host.classList.remove('team-merc-dressup-loading');
            host.textContent = '造型素材暂不可用';
        });
    }

    // ═══════════════════════════════════════════════════════════
    // 小构件（DOM 投影）
    // ═══════════════════════════════════════════════════════════
    function button(text, className, onClick) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = className;
        b.textContent = text;
        if (typeof onClick === 'function') b.addEventListener('click', onClick);
        return b;
    }

    // L 角标框挂载点（战术军械皮肤签名；纯装饰由 CSS 绘制，aria 隐藏、pointer-events:none）
    function cardFrame() {
        var frame = document.createElement('span');
        frame.className = 'team-card-frame';
        frame.setAttribute('aria-hidden', 'true');
        return frame;
    }

    function createPortrait(merc, variant) {
        return MercPortraits.create(merc, {
            variant: variant || 'card',
            className: 'merc-card-portrait merc-dressup-portrait'
                + (variant === 'decision' ? ' merc-decision-portrait' : ''),
            alt: '佣兵造型'
        });
    }

    // 装备图标格 — 11 槽固定渲染 (slot 6-16)，培养页装备调配行内使用
    function buildEquipCell(eq, merc, slot) {
        var raw = eq.raw || eq.name;
        var iconKey = eq.icon || eq.name;
        var displayName = eq.displayname || eq.name;
        var iconHtml = (typeof Icons !== 'undefined' && Icons.html)
            ? Icons.html(iconKey, '', ' onerror="this.style.display=\'none\'"')
            : '';
        iconHtml = iconHtml
            ? iconHtml
            : '<span class="merc-equip-fallback">' + TeamShared.escapeHtml(String(displayName).charAt(0)) + '</span>';
        var cell = document.createElement('div');
        cell.className = 'merc-equip-cell';
        cell.innerHTML = iconHtml + '<span class="merc-equip-badge">' + (eq.level || 0) + '</span>';
        bindEquipTip(cell, eq, merc, slot);
        return cell;
    }

    // 技能图标：manifest 以裸技能名为键（IconBaker 烘焙时剥掉「图标-」linkage 前缀，
    // 与物品图标共用命名空间）。命中 → 烘焙图盖在占位字上（实线样式）；
    // 未命中 / 图片加载失败 → 回退类型首字占位（虚线样式），规格与装备图标一致 32px。
    function buildSkillCell(sk) {
        var cell = document.createElement('div');
        cell.className = 'merc-skill-cell';
        var iconHtml = (typeof Icons !== 'undefined' && Icons.html)
            ? Icons.html(sk.name, 'merc-skill-icon')
            : '';
        cell.innerHTML =
            '<span class="merc-skill-glyph">' + TeamShared.escapeHtml(String(sk.type || '技').charAt(0)) + '</span>' +
            iconHtml +
            '<span class="merc-skill-badge">' + (sk.level || 1) + '</span>';
        if (iconHtml) {
            cell.classList.add('merc-skill-cell-baked');
            var img = cell.querySelector('.merc-skill-icon');
            img.addEventListener('error', function() {
                img.parentNode.removeChild(img);
                cell.classList.remove('merc-skill-cell-baked'); // 露出占位字 + 还原虚线样式
            });
        }
        bindSkillTip(cell, sk);
        return cell;
    }

    function skillTipHtml(sk) {
        return '<b>' + TeamShared.escapeHtml(sk.name) + '</b> <span class="kshop-tt-dim">Lv.' + (sk.level || 1) + '</span><br>' +
            TeamShared.escapeHtml((sk.type || '') + ' · ' + (sk.trait || '')) + '<br>' +
            '<span class="kshop-tt-dim">冷却 ' + (sk.cooldown || 0) + 's · 消耗 ' + (sk.cost || 0) + ' MP</span>';
    }

    function bindSkillTip(cell, sk) {
        if (!_tooltipScope) return;
        _tooltipScope.bindAsync(cell, {
            item: sk,
            renderBasic: function() { return skillTipHtml(sk); }
        });
    }

    function meterNode(tone, ratioValue) {
        var m = document.createElement('div');
        m.className = 'team-meter';
        if (tone) m.setAttribute('data-tone', tone);
        var fill = document.createElement('div');
        fill.className = 'team-meter-fill';
        fill.style.setProperty('--team-meter-fill', String(ratioOf(ratioValue, 1)));
        m.appendChild(fill);
        return m;
    }

    // blocked 投影：aria-disabled + 可读原因（title + 点击 toast），禁用 silent no-op
    function setActionBlocked(btn, reason) {
        if (reason) {
            btn.setAttribute('aria-disabled', 'true');
            btn.setAttribute('data-blocked-reason', reason);
            btn.title = reason;
        } else {
            btn.removeAttribute('aria-disabled');
            btn.removeAttribute('data-blocked-reason');
        }
    }
    function guardBlocked(btn) {
        var reason = btn.getAttribute('data-blocked-reason');
        // 锁定/禁用拦截（契约 §2 illegal）：aria-disabled 已抑制声明式 cue，这里命令式补拦截音
        if (reason) { cue('illegal'); TeamShared.toast(reason, 'warning', { silent: true }); return true; }
        return false;
    }

    function bindCardTip(node, textOf) {
        if (!_tooltipScope) return;
        _tooltipScope.bindAsync(node, {
            item: node,
            renderBasic: function() { return TeamShared.escapeHtml(textOf()); }
        });
    }

    // ═══════════════════════════════════════════════════════════
    // 工具
    // ═══════════════════════════════════════════════════════════
    function findMercBySlot(slotIndex) {
        if (slotIndex < 0) return null;
        for (var i = 0; i < _hiredMercs.length; i++) {
            if (_hiredMercs[i].slotIndex === slotIndex) return _hiredMercs[i];
        }
        return null;
    }
    function findHireByPoolIdx(poolIndex) {
        if (poolIndex < 0) return null;
        for (var i = 0; i < _hireData.length; i++) {
            if (_hireData[i].poolIndex === poolIndex) return _hireData[i];
        }
        return null;
    }
    function topTrait(merc) {
        var traits = merc && merc.personality;
        if (!traits || !traits.length) return null;
        var top = traits[0];
        for (var i = 1; i < traits.length; i++) {
            if (traits[i].value > top.value) top = traits[i];
        }
        return top;
    }
    function ratioOf(cur, max) {
        cur = Number(cur) || 0; max = Number(max) || 0;
        if (max <= 0) return 0;
        var p = cur / max;
        return p < 0 ? 0 : (p > 1 ? 1 : p);
    }

    // I3 徽标拆分：状态字牌（左上：阵亡 danger / 出战中 energetic）与满级金角标
    // （右上 data-badge-kind=max）独立投影；满级出战卡两徽标成对同线不互挡
    function statusBadge(merc) {
        var text = '', tone = '';
        if (merc.dead) { text = '阵亡'; tone = 'danger'; }
        else if (merc.deployed) { text = '出战中'; }
        if (!text) return null;
        var badge = document.createElement('span');
        badge.className = 'team-entity-badge';
        if (tone) badge.setAttribute('data-tone', tone);
        badge.textContent = text;
        return badge;
    }
    function maxBadge(merc) {
        if (!isMaxLevel(merc)) return null;
        var badge = document.createElement('span');
        badge.className = 'team-entity-badge';
        badge.setAttribute('data-badge-kind', 'max');
        badge.textContent = 'MAX';
        return badge;
    }
    // G2：满级判定与 compact 等级角标（对齐 pet 名册：snapshot.levelLimit 缺省 100）
    function isMaxLevel(merc) {
        var levelLimit = _snapshot && _snapshot.levelLimit ? _snapshot.levelLimit : 100;
        return merc.level >= levelLimit;
    }
    function levelBadge(level) {
        var badge = document.createElement('span');
        badge.className = 'team-entity-lv-badge';
        badge.textContent = String(level);
        badge.setAttribute('aria-label', '等级 ' + level);
        return badge;
    }
    function cardLabel(merc) {
        return merc.name + '，Lv.' + merc.level
            + (merc.dead ? '，阵亡' : (merc.deployed ? '，出战中' : ''));
    }
    function cardTipText(merc) {
        var text = merc.name + ' · Lv.' + merc.level + ' · ' + (merc.gender || '')
            + (merc.dead ? ' · 阵亡' : (merc.deployed ? ' · 出战中' : ' · 休息中'));
        if (merc.skills) text += ' · 技能 ' + merc.skills.length;
        text += ' · 装备 ' + (merc.equips ? merc.equips.length : 0) + '/' + MercData.SLOTS.length;
        return text;
    }

    // 价格文本（雇佣市场 / 候选共用）：金币主价 + K点辅价
    function priceText(merc) {
        var text = '';
        if ((merc.goldPrice || 0) > 0) text += TeamShared.fmtMoney(merc.goldPrice) + ' 金';
        if ((merc.kPrice || 0) > 0) { if (text) text += ' / '; text += TeamShared.fmtMoney(merc.kPrice) + ' K'; }
        if (!text) text = '免费';
        return text;
    }

    // 雇佣门控（展示层复算；权威裁决仍在 AS2）：'' 可雇佣，否则可读原因
    function hireGate(item) {
        if (!_snapshot) return '数据未就绪';
        if (_snapshot.maxSlots > 0 && _hiredMercs.length >= _snapshot.maxSlots) return '佣兵栏已满，请先解雇腾位';
        if ((item.goldPrice || 0) > 0 && (_snapshot.gold || 0) < item.goldPrice) return '金币不足';
        if ((item.kPrice || 0) > 0 && (_snapshot.kpoint || 0) < item.kPrice) return 'K点不足';
        return '';
    }

    // 世界内候选门控：比池雇佣多一条 levelGap（低等级限高级）
    function candidateGate(cand) {
        if (!_snapshot) return '数据未就绪';
        if (_snapshot.maxSlots > 0 && _hiredMercs.length >= _snapshot.maxSlots) return '佣兵栏已满，请先解雇腾位';
        if (cand.levelGap) return '等级过高';
        if ((cand.goldPrice || 0) > 0 && (_snapshot.gold || 0) < cand.goldPrice) return '金币不足';
        if ((cand.kPrice || 0) > 0 && (_snapshot.kpoint || 0) < cand.kPrice) return 'K点不足';
        return '';
    }

    // ═══════════════════════════════════════════════════════════
    // 导出
    // ═══════════════════════════════════════════════════════════
    function resetToList() {
        if (_detailPage && _detailPage.isActive()) _detailPage.close('reset');
        backToRoster();
        // 旧版 navigateTo('list') 会重拉 snapshot：保留 team-panel 重复点当前 tab 的手动刷新名册通道
        requestSnapshot();
    }

    function consumeEscape() {
        if (_shell && typeof _shell.hasModal === 'function' && _shell.hasModal()) {
            _shell.closeModal('escape');
            return true;
        }
        if (_helpAction && typeof _helpAction.isOpen === 'function' && _helpAction.isOpen()
                && typeof _helpAction.close === 'function') {
            _helpAction.close();
            return true;
        }
        if (_detailPage && _detailPage.isActive()) {
            if (_busy) { notifyBusy(); return true; }
            _detailPage.close('escape');
            return true;
        }
        if (_view === 'hire') {
            if (_busy) { notifyBusy(); return true; }
            backToRoster();
            return true;
        }
        if (_searchQuery) {
            _searchQuery = '';
            if (_searchInput) _searchInput.value = '';
            renderRosterGrid();
            return true;
        }
        return false;
    }

    window.MercTeamController = {
        create: createDOM,
        onOpen: onOpen,
        onClose: onClose,
        requestClose: requestClose,
        consumeEscape: consumeEscape,
        resetToList: resetToList,
        isBusy: function() { return _busy; },
        // QA/harness 观测口：picker 交互态只读投影（不改任何行为）
        loadoutPickerDebug: function() { return _loadoutPicker ? _loadoutPicker.debugState() : null; }
    };
})();
