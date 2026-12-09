/**
 * PetTeamController — 伙伴 / 战宠 / 机械三 tab 统一的战队双栏工作台控制器（Phase B 重写）。
 *
 * 视图地图（设计 §3.1，profile = catalog-decision）：
 *  - roster（默认）：左栏名册网格（EntityTile 卡：体力 + 经验双 meter、排序 / 筛选、
 *    「＋ 领养」入口、世界内候选卡置顶），
 *    右栏决策面（详情 / 出战 · 休息 / 恢复体力 / 快捷进阶开关 / 「培养 →」）；
 *  - store（领养）：左栏分类 tabs + 可领养目录 + 骨架，右栏候选预览 + CommitBar（唯一主 CTA 确认领养）；
 *  - advance（培养）：SecondaryPage 覆盖 body（两栏：左栏 属性信息 / 当前实时战斗属性，
 *    仅展示已就绪出战实例的真实数值，未出战/刷新中/不可用明确呈现状态，不显示 Lv.1/满级预测条；
 *    右栏 托管长枪候选 / 进阶方案纵向滚动列；出战 · 恢复 · 强化 · 删除在 header）。
 *
 * AS2 为数据权威，JS 纯展示层：panel='pets'；cmd 全集为
 * snapshot / pet_lib / adopt_list / adopt / deploy / restore_stamina / level_up /
 * delete / advance / expand_slot / equip_weapon / withdraw_weapon / weapon_tooltip，
 * 以及世界内招募通道 world_adopt；
 * callId 请求-响应、_pendingReq、_session 迟到回包守卫语义原样保留。
 */
(function() {
    'use strict';

    // ── 依赖 fail-fast：缺共享层直接报错，不做半初始化 ──
    if (typeof TeamShared === 'undefined'
            || typeof Workbench === 'undefined'
            || typeof WorkbenchComponents === 'undefined'
            || typeof PanelScale === 'undefined'
            || typeof EnemyPortraits === 'undefined') {
        throw new Error('pet-panel.js 需要先加载 team/team-shared.js、workbench 共享层、panel-scale.js 与 portrait-resolver.js');
    }

    var DESIGN_W = 1024;
    var DESIGN_H = 576;
    var RESTORE_COST = 1000;        // 恢复体力展示花费（权威扣费在 AS2）
    var CANDIDATE_SLOT = -2;        // 世界内招募候选的选中哨兵（真实 slotIndex ≥ 0，-1 为未选中）

    // 语义音效命令式入口（契约 §8）：仅本地拦截路径使用，其余走 data-audio-cue 与 Toast severity
    function cue(name) {
        var A = window.BootstrapAudio;
        if (A && typeof A.cue === 'function') A.cue(name);
    }

    var ROSTER_META = {
        partner:    { noun: '伙伴', measure: '位' },
        pet:        { noun: '战宠', measure: '只' },
        mechanical: { noun: '机械', measure: '台' }
    };
    var SORT_OPTIONS = [
        { value: 'default',     label: '出战优先' },
        { value: 'level_desc',  label: '等级 ↓' },
        { value: 'level_asc',   label: '等级 ↑' },
        { value: 'stamina_asc', label: '体力 ↑' },
        { value: 'name',        label: '名称' }
    ];
    var FILTER_OPTIONS = [
        { value: 'all',         label: '全部' },
        { value: 'deployed',    label: '仅出战' },
        { value: 'resting',     label: '仅休息' },
        { value: 'low_stamina', label: '体力不足' }
    ];
    // 只有这些命令可能改变 AS2 权威。读请求在对账期仍可发出；
    // 写请求则必须等 fresh snapshot 收敛，不能猜测首次请求是否已提交。
    var MUTATION_COMMANDS = {
        adopt: true,
        world_adopt: true,
        deploy: true,
        advance: true,
        expand_slot: true,
        rename: true,
        change_dog_form: true,
        restore_stamina: true,
        equip_weapon: true,
        withdraw_weapon: true,
        level_up: true,
        delete: true
    };

    // ── 状态 ──
    var _el = null, _scaleEl = null, _scaleHandle = null;
    var _shell = null, _helpAction = null, _density = null, _densityToggle = null;
    var _tooltipScope = null, _itemTooltipScope = null, _itemTooltipCache = {};
    var _sortDropdown = null, _filterDropdown = null;
    var _closeButton = null;

    var _pets = [];
    var _snapshot = null;
    var _petLib = null;
    // _pendingReq 注册表随传输层下沉，由 TeamShared.createPanelRequester 实例内部持有
    var _reqSeq = 0;
    var _session = 0;
    var _panelInstanceId = '';
    var _snapshotRequestSeq = 0;
    var _latestSnapshotRequest = 0;
    // 未知写的因果锁跨 close/rebind 保留；replacement 不能把“未知”当作“未执行”。
    // epoch 只由新的未知写推进，同 epoch 且当前 session/instance 发出的 fresh snapshot 才能解锁。
    var _reconcileRequired = false;
    var _reconcileEpoch = 0;
    var _reconcileOriginInstanceId = '';
    var _reconcileMutationCmd = '';
    var _reconcileHireCandidate = null;
    var _busy = false;
    var _pendingFocusedBtn = null;
    var _rosterType = 'partner';
    var _hireCandidate = null;      // 世界内招募候选（NPC 处，置顶在 roster 顶部的卡；null=普通管理）
    var _sortMode = 'default';
    var _filterMode = 'all';
    var _searchQuery = '';
    var _selectionClearedByFilter = false;
    var _searchInput = null;
    var _firstSnapshot = true;
    var _loadError = '';

    var _view = 'roster';           // roster | store
    var _selectedSlot = -1;         // -1 未选中；CANDIDATE_SLOT 候选；否则 slotIndex
    var _storeCategoryIdx = 0;
    var _storeData = [];
    var _storeCategories = [];
    var _storeCache = {};           // 分类缓存：rosterType:catIdx → { adoptable, categories }
    var _adoptPetId = null;         // store 右栏选中候选
    var _commitError = null;        // 领养失败的可读原因（truthy 期间 renderStorePreview 保留 CommitBar error 投影）
    var _adoptListSeq = 0;          // adopt_list 请求序号：同 session 连切分类时只接受最新回包

    // DOM refs / 视图对象
    var _rosterLeftRoot = null, _rosterRightRoot = null;
    var _storeLeftRoot = null, _storeRightRoot = null;
    var _gridEl = null, _rosterScrollEl = null, _detailEl = null;
    var _adoptEntryBtn = null, _expandSlotBtn = null, _storeBackBtn = null;
    var _storeTabsEl = null, _storeGridEl = null, _storeScrollEl = null, _storePreviewEl = null;
    var _rosterL = null, _rosterR = null, _storeL = null, _storeR = null;
    var _commitBar = null;
    var _advancePage = null, _advanceBodyEl = null, _advanceTitleEl = null, _advanceChipsEl = null;
    var _advanceLeftEl = null, _advanceRightEl = null;
    var _advanceActionBar = null, _advanceStoneBadge = null;
    var _advDeployBtn = null, _advRestoreBtn = null, _advLevelupBtn = null,
        _advBatchBtn = null, _advMaxBtn = null, _advDeleteBtn = null;
    var _advanceActionState = null;
    var _advanceSlot = -1;
    var _managedGunScope = 'compatible';
    var _managedGunSelectedKey = '';
    // 候选浏览器实例（TeamShared.createCandidateBrowser）：ChoiceGroup 与候选网格
    // 密度登记由组件内部持有；scope/选中 key 由上面两个变量跨重建保持
    var _managedGunBrowser = null;

    function meta() { return ROSTER_META[_rosterType] || ROSTER_META.pet; }

    // ═══════════════════════════════════════════════════════════
    // DOM 创建 / 生命周期
    // ═══════════════════════════════════════════════════════════
    function createDOM(container) {
        _el = document.createElement('div');
        _el.className = 'team-child team-pet-child';
        _scaleEl = document.createElement('div');
        _scaleEl.className = 'panel-scale-shell team-pet-scale-shell';
        _el.appendChild(_scaleEl);
        container.appendChild(_el);
        return _el;
    }

    function onOpen(el, initData) {
        initData = initData || {};
        _session++;
        _panelInstanceId = String(initData.panelInstanceId || '');
        _rosterType = initData.rosterType || _rosterType;
        _hireCandidate = initData.hireCandidate || null;
        clearPendingRequests();
        _busy = false;
        _snapshot = null;
        _pets = [];
        _selectedSlot = _hireCandidate ? CANDIDATE_SLOT : -1;
        _selectionClearedByFilter = false;
        _adoptPetId = null;
        _commitError = null;
        _storeCategoryIdx = 0;
        _storeData = [];
        _storeCategories = [];
        _storeCache = {};
        _firstSnapshot = true;
        _loadError = '';

        teardownView(false);
        _tooltipScope = (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.createScope)
            ? PanelTooltip.createScope('team-pet', {profile:'simple-tooltip'}) : null;
        _itemTooltipScope = (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.createScope)
            ? PanelTooltip.createScope('team-pet-items', {profile:'dense-inspect'}) : null;
        _itemTooltipCache = {};
        buildShell(initData);
        buildRosterViews();
        _shell.mountInitial(_rosterL, _rosterR);
        if (_scaleHandle) { _scaleHandle.detach(); _scaleHandle = null; }
        _scaleHandle = PanelScale.attach(_scaleEl, DESIGN_W, DESIGN_H);
        if (_reconcileRequired) projectReconcileState();
        else _shell.setStatus('读取中', Workbench.WorkbenchState.LOADING);
        renderRosterGrid();
        renderDetail();
        requestSnapshot(_reconcileRequired ? _reconcileEpoch : 0);
        if (!_petLib) requestPetLib();
    }

    function onClose() {
        clearPendingRequests();
        _busy = false;
        _snapshot = null;
        _pets = [];
        _selectedSlot = -1;
        _panelInstanceId = '';
        _searchQuery = '';
        _searchInput = null;
        teardownView(true);
    }

    function requestClose() {
        if (guardBusy()) return;
        if (window.TeamPanelHost && TeamPanelHost.requestClose) {
            TeamPanelHost.requestClose();
            return;
        }
        // 战宠只是 team 的嵌套视图；旧文档若缺少外层关闭能力，保持
        // fail-closed，不能只在 Web 本地消失而让 Host 继续持有 team。
        TeamShared.toast('关闭通道不可用，请重新打开战队面板。', 'error');
    }

    // 视图 teardown：销毁壳 / 组件 / tooltip 域，清空 DOM 引用；幂等。
    function teardownView(detachScale) {
        if (_sortDropdown) { _sortDropdown.destroy(); _sortDropdown = null; }
        if (_filterDropdown) { _filterDropdown.destroy(); _filterDropdown = null; }
        if (_density) { _density.destroy(); _density = null; }
        _densityToggle = null;
        if (_advancePage) { _advancePage.destroy(); _advancePage = null; }
        if (_managedGunBrowser) { _managedGunBrowser.destroy(); _managedGunBrowser = null; }
        _managedGunScope = 'compatible';
        _managedGunSelectedKey = '';
        _advanceBodyEl = null; _advanceTitleEl = null; _advanceChipsEl = null; _advanceSlot = -1;
        _advanceLeftEl = null; _advanceRightEl = null;
        _advanceActionBar = null; _advanceStoneBadge = null;
        _advDeployBtn = null; _advRestoreBtn = null; _advLevelupBtn = null;
        _advBatchBtn = null; _advMaxBtn = null; _advDeleteBtn = null;
        _advanceActionState = null;
        if (_commitBar) { _commitBar.destroy(); _commitBar = null; }
        if (_helpAction) { _helpAction.destroy(); _helpAction = null; }
        if (_tooltipScope) { _tooltipScope.dispose(); _tooltipScope = null; }
        if (_itemTooltipScope) { _itemTooltipScope.dispose(); _itemTooltipScope = null; }
        _itemTooltipCache = {};
        if (_shell) { _shell.destroy(); _shell = null; }
        _closeButton = null;
        _rosterL = null; _rosterR = null; _storeL = null; _storeR = null;
        _rosterLeftRoot = null; _rosterRightRoot = null;
        _storeLeftRoot = null; _storeRightRoot = null;
        _gridEl = null; _rosterScrollEl = null; _detailEl = null;
        _adoptEntryBtn = null; _expandSlotBtn = null; _storeBackBtn = null;
        _storeTabsEl = null; _storeGridEl = null; _storeScrollEl = null; _storePreviewEl = null;
        _view = 'roster';
        if (_scaleEl) Workbench.clearElement(_scaleEl);
        if (detachScale !== false && _scaleHandle) { _scaleHandle.detach(); _scaleHandle = null; }
    }

    // ═══════════════════════════════════════════════════════════
    // 壳与 header（tab 条 → 密度切换 → 帮助 → 关闭）
    // ═══════════════════════════════════════════════════════════
    function buildShell(initData) {
        var noun = meta().noun;
        _shell = new Workbench.DualPaneShell({
            profile: 'catalog-decision',
            title: noun + '管理',
            subtitle: '',
            status: '读取中',
            leftLabel: '名册',
            rightLabel: '决策',
            flowLabel: noun,
            eyebrow: '战队',
            // 官方 opt-out（WB129 合规）：pane 自带单行控件条承担标签职能，关闭壳级 L/R marker
            slotMarkers: false
        });
        var root = _shell.getRoot();
        root.classList.add('team-workbench');
        root.setAttribute('data-workbench-skin', 'team');
        root.setAttribute('data-team-roster', _rosterType);
        _scaleEl.appendChild(root);

        // header actions 顺序固定：tab 条（team 壳层传入，必须是第一个）→ 密度切换 → 帮助 → 关闭
        if (initData.tabNav) _shell.addHeaderAction(initData.tabNav);

        _density = new Workbench.GridDensityController({ panelId: 'team-pet', compactClass: 'team-grid-compact' });
        _densityToggle = _density.createToggle();
        _densityToggle.setAttribute('aria-label', noun + '卡片布局');
        var densityLabel = _densityToggle.querySelector('.item-grid-mode-label');
        if (densityLabel) densityLabel.textContent = '布局';
        _shell.addHeaderAction(_densityToggle);

        _helpAction = new WorkbenchComponents.HelpAction({ shell: _shell, spec: helpSpec() });

        _closeButton = button('×', 'workbench-close-btn', requestClose);
        _closeButton.setAttribute('aria-label', '关闭战队面板');
        _closeButton.setAttribute('data-audio-cue', 'back');
        _shell.addHeaderAction(_closeButton);
    }

    function helpSpec() {
        var noun = meta().noun;
        return {
            kind: 'workbench-help',
            kicker: '战队',
            title: noun + '管理帮助',
            ariaLabel: noun + '管理帮助',
            message: '名册支持排序（出战优先 / 等级 / 体力 / 名称）与筛选（全部 / 仅出战 / 仅休息 / 体力不足）。'
                + '点选卡片后，右栏可出战 · 休息、恢复体力、切换已解锁的快捷进阶（淬毒 / 发型等）；'
                + '「培养 →」进入进阶页，下方固定操作栏支持 +1 / +5 / 升至最高连续强化，顶栏左端「‹ 返回名册」与 Esc 逐层返回，最右端「×」关闭整个战队面板。',
            detail: '「＋ 领养' + noun + '」打开领养目录：左侧按分类浏览，右侧确认价格与余额后提交唯一「确认领养」。'
                + '条件不满足（主线 / 等级 / 唯一 / 栏位 / 余额）会写明原因且不可提交。'
                + '世界内招募候选以「候选」卡置顶，契约金满足即可在右栏确认招募。'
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
        var noun = meta().noun;

        _rosterLeftRoot = document.createElement('div');
        _rosterLeftRoot.className = 'workbench-view team-pet-view';
        // Phase F 排版收紧 + Phase G1 壳级 marker opt-out：pane 内不再重复大标题，
        // chrome 收敛为单行控件条（排序 / 筛选 / 领养入口 / 扩容）
        var paneHeader = document.createElement('div');
        paneHeader.className = 'team-pane-header';
        var tools = document.createElement('div');
        tools.className = 'team-pane-tools';

        _sortDropdown = TeamShared.createDropdown({
            label: '排序',
            options: SORT_OPTIONS,
            activeValue: _sortMode,
            ariaLabel: noun + '名册排序',
            onSelect: function(value) { _sortMode = value; renderRosterGrid(); }
        });
        tools.appendChild(_sortDropdown.root);
        _filterDropdown = TeamShared.createDropdown({
            label: '筛选',
            options: FILTER_OPTIONS,
            activeValue: _filterMode,
            ariaLabel: noun + '名册筛选',
            onSelect: function(value) { _filterMode = value; renderRosterGrid(); }
        });
        tools.appendChild(_filterDropdown.root);

        _adoptEntryBtn = button('＋ 领养' + noun, 'team-pane-btn team-goto-store', enterStore);
        _adoptEntryBtn.setAttribute('data-tone', 'primary');
        _adoptEntryBtn.setAttribute('aria-label', '打开领养' + noun + '目录');
        tools.appendChild(_adoptEntryBtn);
        _expandSlotBtn = button('扩容 · 5万金', 'team-pane-btn team-expand-slot', function() { onExpandSlot(this); });
        _expandSlotBtn.setAttribute('data-tone', 'primary');
        _expandSlotBtn.title = '花费 50,000 金币扩充 1 个共用栏位（伙伴 / 战宠 / 机械共享）';
        _expandSlotBtn.setAttribute('aria-label', '花费 50,000 金币扩充 1 个共用栏位（伙伴 / 战宠 / 机械共享）');
        tools.appendChild(_expandSlotBtn);
        _searchInput = document.createElement('input');
        _searchInput.type = 'search';
        _searchInput.className = 'team-roster-search';
        _searchInput.placeholder = '搜名称';
        _searchInput.setAttribute('aria-label', '按名称搜索' + noun + '名册');
        _searchInput.setAttribute('data-browser-native', '1');
        var searchComposing = false;
        var applySearch = function() {
            var next = String(_searchInput.value || '').trim().toLowerCase();
            if (next === _searchQuery) return;
            _searchQuery = next;
            renderRosterGrid();
        };
        _searchInput.addEventListener('compositionstart', function() { searchComposing = true; });
        _searchInput.addEventListener('compositionend', function() { searchComposing = false; applySearch(); });
        _searchInput.addEventListener('input', function(event) {
            if (!searchComposing && !(event && event.isComposing)) applySearch();
        });
        _searchInput.addEventListener('keydown', function(event) {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (searchComposing || event.isComposing || event.keyCode === 229) return;
            if (_searchInput.value) {
                event.preventDefault();
                _searchInput.value = '';
                applySearch();
            } else {
                _searchInput.blur();
            }
        });
        tools.appendChild(_searchInput);
        paneHeader.appendChild(tools);
        _rosterLeftRoot.appendChild(paneHeader);

        _rosterScrollEl = document.createElement('div');
        _rosterScrollEl.className = 'team-scroll team-pet-roster-scroll';
        _rosterScrollEl.setAttribute('data-scroll-region', '');
        _gridEl = document.createElement('div');
        _gridEl.className = 'team-entity-grid team-pet-grid';
        // 名册网格是单选列表容器：卡内嵌「出战/恢复」真按钮，APG 明确 listbox/option 不包容
        // 嵌套交互控件——投 role=list + 卡 role=listitem（选中态 aria-current，见 fixupCardA11y）；
        // 空位 tile 是无语义真 button
        _gridEl.setAttribute('role', 'list');
        _gridEl.setAttribute('aria-label', noun + '名册');
        _rosterScrollEl.appendChild(_gridEl);
        _rosterLeftRoot.appendChild(_rosterScrollEl);
        _density.register(_gridEl);

        _rosterRightRoot = document.createElement('div');
        _rosterRightRoot.className = 'workbench-view team-pet-view';
        _detailEl = document.createElement('div');
        _detailEl.className = 'team-scroll team-pet-detail';
        _detailEl.setAttribute('data-scroll-region', '');
        _rosterRightRoot.appendChild(_detailEl);

        _rosterL = simpleView('team-pet:roster', 'catalog', ['L'], _rosterLeftRoot, renderRosterGrid);
        _rosterR = simpleView('team-pet:decision', 'detail', ['R'], _rosterRightRoot, renderDetail);
    }

    function buildStoreViews() {
        var noun = meta().noun;

        _storeLeftRoot = document.createElement('div');
        _storeLeftRoot.className = 'workbench-view team-pet-view';
        // Phase F 排版收紧：store 页头并条——返回钮 + 分类 tabs 同一行 chrome（去掉大标题）
        var paneHeader = document.createElement('div');
        paneHeader.className = 'team-pane-header';
        _storeBackBtn = button('‹ 返回名册', 'team-pane-btn team-back-roster', backToRoster);
        _storeBackBtn.setAttribute('aria-label', '返回' + noun + '名册');
        paneHeader.appendChild(_storeBackBtn);
        _storeTabsEl = document.createElement('div');
        _storeTabsEl.className = 'team-store-tabs';
        _storeTabsEl.setAttribute('role', 'group');
        _storeTabsEl.setAttribute('aria-label', '领养分类');
        paneHeader.appendChild(_storeTabsEl);
        _storeLeftRoot.appendChild(paneHeader);

        _storeScrollEl = document.createElement('div');
        _storeScrollEl.className = 'team-scroll team-store-scroll';
        _storeScrollEl.setAttribute('data-scroll-region', '');
        _storeGridEl = document.createElement('div');
        _storeGridEl.className = 'team-entity-grid team-store-grid';
        // 同名册网格（外审二轮 P2-4）：listbox→list，目录卡 role=listitem
        _storeGridEl.setAttribute('role', 'list');
        _storeGridEl.setAttribute('aria-label', '领养' + noun + '目录');
        _storeScrollEl.appendChild(_storeGridEl);
        _storeLeftRoot.appendChild(_storeScrollEl);
        // 领养目录与名册共享同一持久化密度状态。store 是懒创建视图，register
        // 会立即套用当前 mode，随后顶部完整/紧凑切换也会同步更新两个网格。
        _density.register(_storeGridEl);

        _storeRightRoot = document.createElement('div');
        _storeRightRoot.className = 'workbench-view team-pet-view team-store-decision';
        _storePreviewEl = document.createElement('div');
        _storePreviewEl.className = 'team-scroll team-store-preview';
        _storePreviewEl.setAttribute('data-scroll-region', '');
        _storeRightRoot.appendChild(_storePreviewEl);
        _commitBar = new WorkbenchComponents.CommitBar({
            label: '确认领养',
            status: '选择左侧目标后确认',
            disabled: true,
            onCommit: onCommitAdopt
        });
        _commitBar.primaryButton.setAttribute('data-tone', 'primary');
        _commitBar.mount(_storeRightRoot);

        _storeL = simpleView('team-pet:store-catalog', 'catalog', ['L'], _storeLeftRoot, renderStoreGrid);
        _storeR = simpleView('team-pet:store-commit', 'detail', ['R'], _storeRightRoot, renderStorePreview);
    }

    // ═══════════════════════════════════════════════════════════
    // 通信（协议零改动：panel='pets' + callId 请求-响应 + session 守卫）
    // ═══════════════════════════════════════════════════════════
    // 传输层 2026-08-23 起沉为 TeamShared.createPanelRequester（__TEAM_PET_CONFIG__.requestTimeoutMs
    // 覆盖、Bridge.send !== false 即受理、超时合成 client_timeout、迟到回包不复活，语义不变）；
    // reconcile 对账锁仍是本 controller 私有状态机（mutationCallback / 写门），不进共享层。
    var _requester = TeamShared.createPanelRequester({
        panel: 'pets',
        callIdPrefix: 'pet_',
        configKeys: ['__TEAM_PET_CONFIG__'],
        strictSendAccept: false,
        getSession: function() { return _session; },
        getInstanceId: function() { return _panelInstanceId; }
    });

    function clearPendingRequests() {
        _requester.clearPending();
    }



    function isMutationCommand(cmd) {
        return MUTATION_COMMANDS[String(cmd || '')] === true;
    }

    function isUnknownMutationResponse(data) {
        if (!data) return true;
        if (data.success === true) return false;
        return data.requiresReconcile === true
            || data.error === 'timeout'
            || data.error === 'delivery_unknown'
            || data.error === 'client_timeout';
    }

    function projectReconcileState() {
        if (!_shell || !_reconcileRequired) return;
        var root = _shell.getRoot && _shell.getRoot();
        if (root) root.setAttribute('data-team-reconcile', 'true');
        _shell.setStatus('还不确定上次操作是否完成，正在核对；暂不可操作',
            Workbench.WorkbenchState.WARNING);
    }

    function enterReconcile(instance, requestSession, cmd) {
        if (requestSession !== _session || _panelInstanceId !== instance) return 0;
        _reconcileRequired = true;
        _reconcileEpoch++;
        _reconcileOriginInstanceId = instance;
        _reconcileMutationCmd = cmd;
        _reconcileHireCandidate = cmd === 'world_adopt' ? _hireCandidate : null;
        projectReconcileState();
        TeamShared.toast('还不确定上次操作是否完成，不会重复扣除；正在重新核对。', 'warning', { code: 'delivery_unknown', domain: 'pet' });
        return _reconcileEpoch;
    }

    function clearReconcile(epoch) {
        if (!_reconcileRequired || epoch !== _reconcileEpoch) return false;
        var reconciledCmd = _reconcileMutationCmd;
        var reconciledHireCandidate = _reconcileHireCandidate;
        _reconcileRequired = false;
        _reconcileOriginInstanceId = '';
        _reconcileMutationCmd = '';
        _reconcileHireCandidate = null;
        if (_shell && _shell.getRoot) {
            var root = _shell.getRoot();
            if (root) root.removeAttribute('data-team-reconcile');
        }
        // fresh snapshot 已确认权威名册；未知 world_adopt 使用过的世界候选不再有效。
        // controller 与 Team 外层都只消费触发该 epoch 的 exact 引用，避免误清 replacement 新候选。
        if (reconciledCmd === 'world_adopt' && reconciledHireCandidate) {
            if (_hireCandidate === reconciledHireCandidate) {
                _hireCandidate = null;
                if (_selectedSlot === CANDIDATE_SLOT) _selectedSlot = defaultSelectSlot();
            }
            if (window.TeamPanelHost
                    && typeof TeamPanelHost.consumeHireCandidate === 'function') {
                TeamPanelHost.consumeHireCandidate(reconciledHireCandidate);
            }
        }
        return true;
    }

    function mutationCallback(cmd, instance, requestSession, cb, request) {
        return function(data) {
            if (cmd === 'level_up' && data && data.success === true) {
                var quote = request && request.levelQuote;
                if (!quote || data.slotIndex !== request.slotIndex || data.levelUpToken !== quote.token
                        || data.oldLevel !== quote.fromLevel || data.newLevel !== quote.toLevel
                        || data.levelsGained !== quote.toLevel - quote.fromLevel || data.stoneCost !== quote.stoneCost) {
                    data = {type:'panel_resp', panel:'pets', cmd:cmd, callId:data.callId, panelInstanceId:instance,
                        success:false, error:'malformed_response', requiresReconcile:true};
                }
            }
            var reconcileEpoch = 0;
            if (isMutationCommand(cmd) && isUnknownMutationResponse(data)) {
                reconcileEpoch = enterReconcile(instance, requestSession, cmd);
                if (reconcileEpoch && data) data.petReconcileRequired = true;
            }
            try {
                cb(data);
            } finally {
                if (reconcileEpoch && _reconcileRequired
                        && reconcileEpoch === _reconcileEpoch
                        && requestSession === _session
                        && _panelInstanceId === instance) {
                    requestSnapshot(reconcileEpoch);
                }
            }
        };
    }

    function sendPanelMsg(cmd, extra, cb) {
        var callId = 'pet_' + (++_reqSeq) + '_' + Date.now();
        var instance = _panelInstanceId;
        var requestSession = _session;
        var deliver = cb ? mutationCallback(cmd, instance, requestSession, cb, extra) : null;
        // 对账锁存期间的写请求在本层短路（reconcile_required），不发给权威；
        // 锁存状态机仍为本 controller 私有，共享传输层不参与。
        if (isMutationCommand(cmd) && _reconcileRequired) {
            if (deliver) setTimeout(function() {
                if (requestSession !== _session || _panelInstanceId !== instance) return;
                deliver({ type:'panel_resp', panel:'pets', cmd:cmd, callId:callId,
                    panelInstanceId:instance, success:false,
                    error:'reconcile_required', clientSynthetic:true });
            }, 0);
            projectReconcileState();
            return '';
        }
        return _requester.send(cmd, extra, deliver);
    }

    function requestPetLib() {
        sendPanelMsg('pet_lib', null, function(data) {
            if (data && data.success && data.petLib) {
                _petLib = data.petLib;
                // snapshot 先到、pet_lib 后到时由本回调收尾渲染（与 snapshot 路径同一就绪序列）
                if (_snapshot) renderAfterDataReady();
            } else {
                _petLib = [];
                TeamShared.toast('宠物分类目录不可用，未知项已归入战宠', 'warning');
                if (_snapshot) renderAfterDataReady();
            }
        });
    }

    function isValidSnapshotResponse(data) {
        return !!(data && data.success === true && data.snapshot
            && typeof data.snapshot === 'object'
            && Array.isArray(data.snapshot.pets));
    }

    var _awaitingPostWriteSnapshot = false;

    function requestSnapshot(reconcileEpoch) {
        var snapSession = _session;
        var snapInstance = _panelInstanceId;
        var snapRequest = ++_snapshotRequestSeq;
        _latestSnapshotRequest = snapRequest;
        var expectedReconcileEpoch = Number(reconcileEpoch) > 0
            ? Number(reconcileEpoch) : (_reconcileRequired ? _reconcileEpoch : 0);
        sendPanelMsg('snapshot', null, function(data) {
            if (snapSession !== _session || snapInstance !== _panelInstanceId
                    || snapRequest !== _latestSnapshotRequest) return;
            if (!isValidSnapshotResponse(data)) {
                var reconcilePrefix = _reconcileRequired
                    ? '上次操作尚未核对完成，暂不可操作；' : '';
                var snapCode = data && data.error ? data.error : 'malformed_response';
                _loadError = reconcilePrefix + '获取' + meta().noun + '数据失败：'
                    + petErrorText(data && data.error ? data : { error: 'malformed_response' }, '游戏没有正确回应，请刷新后重试');
                if (_shell) _shell.setStatus('读取失败', Workbench.WorkbenchState.ERROR, { code: snapCode, domain: 'pet' });
                TeamShared.toast(_loadError, 'error', { code: snapCode, domain: 'pet' });
                renderRosterGrid();
                return;
            }
            _awaitingPostWriteSnapshot = false;
            _snapshot = data.snapshot;
            _pets = data.snapshot.pets || [];
            // 旧 snapshot 的 expectedReconcileEpoch=0，或者属于旧 epoch，因而永远不能解开新的未知写。
            if (_reconcileRequired && expectedReconcileEpoch === _reconcileEpoch) {
                clearReconcile(expectedReconcileEpoch);
            }
            // 当前托管物与背包 lease 都可能随权威快照变化；富注释只在同一快照内复用。
            _itemTooltipCache = {};
            // 领养失败的对账回包：此刻数据才真的重新同步，给保留中的 CommitBar error 补后缀
            if (_commitError && _commitBar && _view === 'store') {
                _commitBar.update({ busy: false, state: 'error',
                    status: _commitError + ' · 数据已重新同步，请重新确认' });
            }
            if (!_petLib) { renderRosterGrid(); return; }   // 等 pet_lib 收尾（骨架保持）
            renderAfterDataReady();
        });
    }

    // snapshot + petLib 双数据就绪后的统一渲染序列（snapshot 回调与迟到的 pet_lib 回调共用）
    function renderAfterDataReady() {
        _firstSnapshot = false;
        _loadError = '';
        if (!_selectionClearedByFilter && _selectedSlot !== CANDIDATE_SLOT) {
            var sel = findPetBySlot(_selectedSlot);
            if (!sel || rosterTypeForPet(sel.petId) !== _rosterType) {
                _selectedSlot = _hireCandidate ? CANDIDATE_SLOT : defaultSelectSlot();
            }
        }
        updateHeaderMetrics();
        if (_shell) _shell.setStatus('就绪', Workbench.WorkbenchState.READY);
        renderRosterGrid();
        renderDetail();
        renderAdvance();
        if (_view === 'store') { renderStoreGrid(); renderStorePreview(); }
    }

    function requestAdoptList(catIdx, cb) {
        var reqRoster = _rosterType;
        var cacheKey = reqRoster + ':' + catIdx;
        var reqSession = _session;
        // 乱序回包守卫：连切分类时同 session 可能有多个请求在飞（缓存命中也自增序号），
        // 只接受最新一次写回 _storeData / _storeCategoryIdx，迟到回包直接丢弃
        var reqAdoptSeq = ++_adoptListSeq;
        if (_storeCache[cacheKey]) {  // 命中缓存：零延迟
            _storeData = _storeCache[cacheKey].adoptable;
            _storeCategories = _storeCache[cacheKey].categories || _storeCategories;
            if (cb) cb(true);
            return;
        }
        sendPanelMsg('adopt_list', { categoryIndex: catIdx, rosterType: reqRoster }, function(data) {
            if (reqSession !== _session || reqRoster !== _rosterType) return;
            if (reqAdoptSeq !== _adoptListSeq) return;   // 已有更新的请求 / 缓存命中接管
            if (!data.success) {
                TeamShared.toast('获取领养列表失败：' + petErrorText(data, '响应超时，请稍后重试'), 'error', data.error ? { code: data.error, domain: 'pet' } : undefined);
                if (cb) cb(false);
                return;
            }
            _storeData = data.adoptable || [];
            if (data.categories) _storeCategories = data.categories;
            if (typeof data.selectedCategoryIndex === 'number') _storeCategoryIdx = data.selectedCategoryIndex;
            cacheKey = reqRoster + ':' + _storeCategoryIdx;
            _storeCache[cacheKey] = { adoptable: _storeData, categories: _storeCategories };
            if (cb) cb(true);
        });
    }

    // ═══════════════════════════════════════════════════════════
    // roster 视图：名册网格
    // ═══════════════════════════════════════════════════════════
    function renderRosterGrid() {
        if (!_gridEl) return;
        var candidateShown = _hireCandidate && String(_hireCandidate.name || '').toLowerCase().indexOf(_searchQuery) >= 0;
        var selectionHidden = _selectedSlot === CANDIDATE_SLOT && _searchQuery && !candidateShown;
        var prevScroll = _rosterScrollEl ? _rosterScrollEl.scrollTop : 0;
        var focusSlot = null;
        if (typeof document !== 'undefined' && document.activeElement && _gridEl.contains(document.activeElement)) {
            var focusCard = document.activeElement.closest ? document.activeElement.closest('.team-pet-card') : null;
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
        } else if (!_snapshot || !_petLib) {
            if (_firstSnapshot) appendSkeleton(_gridEl);
        } else {
            if (candidateShown) _gridEl.appendChild(buildCandidateCard(_hireCandidate));
            var order = visibleOrder();
            if ((_searchQuery || _filterMode !== 'all') && _selectedSlot >= 0)
                selectionHidden = !order.some(function(i) { return _pets[i].slotIndex === _selectedSlot; });
            if (order.length === 0 && !candidateShown) {
                _gridEl.appendChild(rosterEmptyState());
            } else {
                for (var k = 0; k < order.length; k++) {
                    _gridEl.appendChild(buildPetCard(_pets[order[k]]));
                }
                appendSlotEmptyTiles();
            }
        }
        if (selectionHidden) {
            _selectedSlot = -1;
            _selectionClearedByFilter = true;
            renderDetail();
        }
        if (_rosterScrollEl) _rosterScrollEl.scrollTop = prevScroll;
        if (focusSlot != null) {
            var again = _gridEl.querySelector('.team-pet-card[data-slot="' + focusSlot + '"]');
            if (again) again.focus();
        }
    }

    function appendSkeleton(grid) {
        for (var i = 0; i < 8; i++) {
            var cell = document.createElement('div');
            cell.className = 'team-skel-card';
            grid.appendChild(cell);
        }
    }

    function rosterEmptyState() {
        var noun = meta().noun;
        if (_filterMode !== 'all' || _searchQuery) {
            return TeamShared.buildEmptyState({
                kind: 'filtered',
                statement: _searchQuery ? ('没有匹配的' + noun) : ('没有符合当前筛选条件的' + noun),
                nextStep: _searchQuery ? '清空搜索关键词或改回「全部」' : '调整筛选条件或改回「全部」'
            });
        }
        // H2-5 人文向文案：statement 按 tab 名词变化，nextStep 指回领养入口
        return TeamShared.buildEmptyState({
            kind: 'empty',
            statement: noun + '名册空空如也',
            nextStep: '点「＋ 领养' + noun + '」，迎接第一' + meta().measure + '同行的' + noun
        });
    }

    // 空闲栏位卡（旧 pet-panel「领养空位」复原）：实体卡（含候选卡）之后按全局容量
    // maxSlots - 当前实体数 渲染剩余空位 tile，点击 → 领养目录（复用 enterStore）。
    // snapshot 无 maxSlots 字段时不渲染；筛选态不渲染（避免与筛选结果/筛选空态混淆）。
    function appendSlotEmptyTiles() {
        if (_filterMode !== 'all' || _searchQuery) return;
        var maxSlots = _snapshot && typeof _snapshot.maxSlots === 'number' ? _snapshot.maxSlots : 0;
        if (maxSlots <= 0) return;
        var entityCount = (_pets ? _pets.length : 0) + (_hireCandidate ? 1 : 0);
        var emptyCount = maxSlots - entityCount;
        for (var i = 0; i < emptyCount; i++) _gridEl.appendChild(buildSlotEmptyTile());
    }

    function buildSlotEmptyTile() {
        var noun = meta().noun;
        var tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'team-slot-empty';
        // 领养入口真 button：名册网格 listbox→list 后不再投 option，保留原生按钮无语义角色（入口永不被选中）
        tile.setAttribute('aria-label', '共用空栏位：前往领养' + noun);
        tile.title = '伙伴 / 战宠 / 机械共用空位：前往领养' + noun;
        var plus = document.createElement('span');
        plus.className = 'team-slot-plus';
        plus.textContent = '＋';
        plus.setAttribute('aria-hidden', 'true');
        tile.appendChild(plus);
        var label = document.createElement('span');
        label.className = 'team-slot-label';
        label.textContent = noun + '空位';
        tile.appendChild(label);
        tile.addEventListener('click', enterStore);
        return tile;
    }

    function errorEmptyState(statement, onRetry) {
        var node = TeamShared.buildEmptyState({
            kind: 'error',
            statement: statement,
            nextStep: '检查连接后重试'
        });
        node.appendChild(button('重试', 'team-pane-btn team-empty-retry', onRetry));
        return node;
    }

    function visibleOrder() {
        if (!_pets) _pets = [];
        var order = [];
        for (var oi = 0; oi < _pets.length; oi++) {
            var p = _pets[oi];
            if (rosterTypeForPet(p.petId) !== _rosterType) continue;
            if (_filterMode === 'deployed' && !p.deployed) continue;
            if (_filterMode === 'resting' && p.deployed) continue;
            if (_filterMode === 'low_stamina' && p.stamina > 5) continue;
            if (_searchQuery && String(p.name || '').toLowerCase().indexOf(_searchQuery) < 0) continue;
            order.push(oi);
        }
        order.sort(function(a, b) {
            var pa = _pets[a], pb = _pets[b];
            switch (_sortMode) {
                case 'level_desc': return (pb.level || 0) - (pa.level || 0);
                case 'level_asc':  return (pa.level || 0) - (pb.level || 0);
                case 'stamina_asc': return (pa.stamina || 0) - (pb.stamina || 0);
                case 'name': return String(pa.name).localeCompare(String(pb.name), 'zh');
                default: // 出战优先 → 等级降序
                    if (!!pa.deployed !== !!pb.deployed) return pa.deployed ? -1 : 1;
                    return (pb.level || 0) - (pa.level || 0);
            }
        });
        return order;
    }

    function buildPetCard(pet) {
        var card = document.createElement('div');
        card.className = 'team-entity-card team-pet-card';
        card.setAttribute('data-slot', pet.slotIndex);

        card.appendChild(iconFrame('assets/pets/pet_' + pet.petId + '.png', portraitContext(pet)));
        card.appendChild(cardFrame());

        var body = document.createElement('div');
        body.className = 'team-entity-body';
        var name = document.createElement('div');
        name.className = 'team-entity-name';
        // Phase J 视觉对齐：等级 inline 回名称行（「名 + Lv」同排，对齐旧版卡片语言），
        // 图标右下数字角标退役；节点保留 append 供 compact 密度角标使用（见下方 levelBadge）
        // Phase K 打磨：名字文本包 .team-pet-name-text（flex 下可缩 + ellipsis 只裁名字），
        // Lv 固定不缩——长名不再把 Lv 一起裁掉
        var nameText = document.createElement('span');
        nameText.className = 'team-pet-name-text';
        nameText.textContent = pet.name;
        name.appendChild(nameText);
        var lvInline = document.createElement('span');
        lvInline.className = 'team-pet-lv';
        lvInline.textContent = 'Lv.' + pet.level;
        name.appendChild(lvInline);
        body.appendChild(name);
        // K-B-1：meta 文字行（Lv · 体力 x/y）退役——Phase J 起等级由名内 inline Lv 承担、
        // 体力/经验数值随下方卡内 meter 行（label + track + 数值）回卡。
        var maxSt = pet.maxStamina || 200;
        // H2-2：full 卡体力 + 经验双 meter（对齐旧版卡片与右栏决策面信息量；
        // 满级经验条投 max 紫；compact 密度整个 body 隐藏，不受影响）
        // Phase J 视觉对齐：卡内 meter 回升为「label（体力/经验）+ track + 右对齐数值」行
        // （旧版分段仪表带标签数值语言；经验百分比、满级投 MAX；
        //   Phase K 起体力数值精简为当前值整数，上限在右栏决策面 / tooltip 仍有）
        var meters = document.createElement('div');
        meters.className = 'team-entity-meters';
        // Phase K 打磨：卡内体力数值精简为当前值整数（对齐旧版卡语言；
        // 上限细节在右栏决策面与 tooltip 仍有），数值列定宽后两条 track 等长
        meters.appendChild(cardMeterRow('体力', staminaTone(pet.stamina), ratioOf(pet.stamina, maxSt),
            String(Math.round(pet.stamina))));
        if (isMaxLevel(pet)) {
            meters.appendChild(cardMeterRow('经验', 'max', 1, 'MAX'));
        } else {
            meters.appendChild(cardMeterRow('经验', 'xp', ratioOf(pet.xp, pet.xpNeeded),
                Math.round(ratioOf(pet.xp, pet.xpNeeded) * 100) + '%'));
        }
        body.appendChild(meters);
        card.appendChild(body);

        // I2：卡内直操动作行（full 密度投 bottom 动作行；compact 由 CSS 隐藏保持纯检视）
        card.appendChild(buildCardActions(pet));

        // I3：同族角标对——状态字牌左上（出战中 / 体力耗尽可共存），满级金角标右上，
        // 满级出战卡两徽标成对同线（同 inset 8px、同几何，仅角色色区分）
        var badges = statusBadge(pet);
        for (var bi = 0; bi < badges.length; bi++) card.appendChild(badges[bi]);
        var maxB = maxBadge(pet);
        if (maxB) card.appendChild(maxB);
        // G2 等级数字角标：full 密度 Phase J 起退役（等级由名内 inline Lv 承担），
        // 节点仅为 compact 密度右下角数字角标保留（SHARED compact 规则显影）
        //（H2-1 起 full/compact 满级同为金色系，compact 金数字角标与整卡金框同源）
        card.appendChild(levelBadge(pet.level));
        if (isMaxLevel(pet)) card.setAttribute('data-level-max', 'true');

        Workbench.EntityTile.bindActivation(card, {
            itemName: pet.name,
            label: cardLabel(pet),
            role: 'listitem',
            selected: pet.slotIndex === _selectedSlot,
            onActivate: function() { selectPet(pet.slotIndex); }
        });
        fixupCardA11y(card, pet.slotIndex === _selectedSlot);
        if (pet.slotIndex === _selectedSlot) card.setAttribute('data-state', 'selected');
        card.addEventListener('dblclick', function(event) {
            if (event.target && event.target.closest && event.target.closest('button')) return;
            openAdvance(pet.slotIndex);
        });
        bindCardTip(card, function() { return cardTipText(pet); });
        return card;
    }

    // I2 卡内直操动作行（full 卡底部）：出战/休息 + 恢复体力（「恢复·1000金」花费文案），
    // 与右栏决策面同 handler / blocked 投影 / pending；嵌套按钮纪律见 bindCardActionNesting
    function buildCardActions(pet) {
        var row = document.createElement('div');
        row.className = 'team-entity-actions';
        var maxSt = pet.maxStamina || 200;

        var deployBtn = button(pet.deployed ? '休息' : '出战', 'team-action-btn team-card-act team-act-deploy', null);
        deployBtn.setAttribute('data-tone', 'deploy');
        deployBtn.setAttribute('aria-label', (pet.deployed ? '休息：' : '出战：') + pet.name);
        var deployReason = '';
        if (_snapshot && _snapshot.isCombatMap && !pet.deployed) deployReason = '战斗中无法调整出战阵容';
        else if (pet.stamina <= 0 && !pet.deployed) deployReason = '体力耗尽，无法出战';
        setActionBlocked(deployBtn, deployReason);
        deployBtn.addEventListener('click', function() {
            if (guardBlocked(this)) return;
            onToggleDeploy(pet.slotIndex, this);
        });
        row.appendChild(deployBtn);

        var restoreBtn = button('恢复·' + RESTORE_COST + '金', 'team-action-btn team-card-act team-act-restore', null);
        restoreBtn.setAttribute('data-tone', 'restore');
        restoreBtn.setAttribute('aria-label', '恢复：' + pet.name + '（' + RESTORE_COST + ' 金币）');
        var restoreReason = '';
        if (pet.stamina >= maxSt) restoreReason = '体力已满';
        else if (_snapshot && (_snapshot.gold || 0) < RESTORE_COST) restoreReason = '金币不足（需 ' + RESTORE_COST + '）';
        setActionBlocked(restoreBtn, restoreReason);
        if (!restoreReason) restoreBtn.title = '消耗 ' + RESTORE_COST + ' 金币恢复体力至满值';
        restoreBtn.addEventListener('click', function() {
            if (guardBlocked(this)) return;
            onRestoreStamina(pet.slotIndex, this);
        });
        row.appendChild(restoreBtn);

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

    // 世界内招募候选卡（旧 Symbol 2035 宠物分支的 web 等价）：置顶在现役上方，
    // 只展示 图标/名字/等级/契约金 + 「候选」标识；门控在右栏决策面按实时 snapshot 复算。
    function buildCandidateCard(cand) {
        var card = document.createElement('div');
        card.className = 'team-entity-card team-pet-card team-pet-card-candidate';
        card.setAttribute('data-slot', String(CANDIDATE_SLOT));

        card.appendChild(iconFrame('assets/pets/pet_' + cand.petId + '.png', portraitContext(cand)));
        card.appendChild(cardFrame());

        var body = document.createElement('div');
        body.className = 'team-entity-body';
        var name = document.createElement('div');
        name.className = 'team-entity-name';
        // Phase K：与现役卡同名结构（.team-pet-name-text 独占，flex 名称行下保持 ellipsis）
        var nameText = document.createElement('span');
        nameText.className = 'team-pet-name-text';
        nameText.textContent = cand.name;
        name.appendChild(nameText);
        body.appendChild(name);
        var metaLine = document.createElement('div');
        metaLine.className = 'team-entity-meta';
        metaLine.textContent = 'Lv.' + cand.level + ' · 契约金 ' + TeamShared.fmtMoney(cand.goldPrice);
        body.appendChild(metaLine);
        card.appendChild(body);

        var badge = document.createElement('span');
        badge.className = 'team-entity-badge';
        badge.setAttribute('data-tone', 'info');
        badge.textContent = '候选';
        card.appendChild(badge);

        Workbench.EntityTile.bindActivation(card, {
            itemName: cand.name,
            label: '招募候选 ' + cand.name + '，Lv.' + cand.level,
            role: 'listitem',
            selected: _selectedSlot === CANDIDATE_SLOT,
            onActivate: function() { selectPet(CANDIDATE_SLOT); }
        });
        fixupCardA11y(card, _selectedSlot === CANDIDATE_SLOT);
        if (_selectedSlot === CANDIDATE_SLOT) card.setAttribute('data-state', 'selected');
        bindCardTip(card, function() {
            return '招募候选 ' + cand.name + ' · Lv.' + cand.level + ' · 契约金 ' + TeamShared.fmtMoney(cand.goldPrice);
        });
        return card;
    }

    function selectPet(slot) {
        if (guardBusy()) return;
        _selectionClearedByFilter = false;
        _selectedSlot = slot;
        var cards = _gridEl.querySelectorAll('.team-pet-card');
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
        // 优先出战中的首个，否则等级最高
        var best = null;
        for (var i = 0; i < _pets.length; i++) {
            var p = _pets[i];
            if (rosterTypeForPet(p.petId) !== _rosterType) continue;
            if (best === null) { best = p; continue; }
            if (!!p.deployed !== !!best.deployed) { if (p.deployed) best = p; continue; }
            if ((p.level || 0) > (best.level || 0)) best = p;
        }
        return best ? best.slotIndex : -1;
    }

    // 出战 / 恢复后按「筛选 + 排序」双重归属决定刷新粒度：
    // 位次未变 → refreshCard 原位更新（不跳动、不动滚动）；被剔除或位次变化 → 静默整排。
    function reflowCardAfterMutation(slotIndex) {
        var petIdx = findPetIndexBySlot(slotIndex);
        if (petIdx < 0) { renderRosterGrid(); return; }
        var order = visibleOrder();
        var newPos = -1;
        for (var k = 0; k < order.length; k++) { if (order[k] === petIdx) { newPos = k; break; } }
        if (newPos < 0) { renderRosterGrid(); return; }
        var oldCard = _gridEl.querySelector('.team-pet-card[data-slot="' + slotIndex + '"]');
        if (!oldCard) { renderRosterGrid(); return; }
        var cards = _gridEl.querySelectorAll('.team-pet-card[data-slot]');
        var oldPos = -1, realPos = -1;
        for (var j = 0; j < cards.length; j++) {
            if (cards[j].getAttribute('data-slot') === String(CANDIDATE_SLOT)) continue;
            realPos++;
            if (cards[j] === oldCard) { oldPos = realPos; break; }
        }
        if (oldPos === newPos) refreshCard(slotIndex);
        else renderRosterGrid();
    }

    // 局部刷新单张卡片（出战 / 恢复后，不整页重排）
    function refreshCard(slotIndex) {
        var idx = findPetIndexBySlot(slotIndex);
        if (idx < 0) return;
        var old = _gridEl.querySelector('.team-pet-card[data-slot="' + slotIndex + '"]');
        if (!old) return;
        // 换卡会销毁旧节点：先记下焦点落点（卡本体或卡内哪个动作），
        // 替换后恢复到新卡等价控件，避免焦点掉 body（对齐 renderRosterGrid 的焦点恢复）
        var focusSelector = null, focusOnCard = false;
        if (typeof document !== 'undefined' && document.activeElement && old.contains(document.activeElement)) {
            var active = document.activeElement;
            if (active === old) {
                focusOnCard = true;
            } else if (active.closest && active.closest('.team-act-deploy')) {
                focusSelector = '.team-act-deploy';
            } else if (active.closest && active.closest('.team-act-restore')) {
                focusSelector = '.team-act-restore';
            } else {
                focusOnCard = true;   // 卡内其他落点：退回卡本体
            }
        }
        var fresh = buildPetCard(_pets[idx]);
        // 原位替换前先释放旧卡上的 EntityTile / tooltip 绑定，避免域内 detached 绑定累积
        Workbench.releaseElementBindings(old);
        old.parentNode.replaceChild(fresh, old);
        if (focusSelector) {
            var focusBtn = fresh.querySelector(focusSelector);
            if (focusBtn) focusBtn.focus();
        } else if (focusOnCard) {
            fresh.focus();
        }
    }

    // ═══════════════════════════════════════════════════════════
    // roster 视图：右栏决策面
    // ═══════════════════════════════════════════════════════════
    function renderDetail() {
        if (!_detailEl) return;
        Workbench.clearElement(_detailEl);
        if (_selectedSlot === CANDIDATE_SLOT && _hireCandidate) { renderCandidateDetail(); return; }
        var noun = meta().noun;
        var pet = findPetBySlot(_selectedSlot);
        if (!pet || rosterTypeForPet(pet.petId) !== _rosterType) {
            _detailEl.appendChild(TeamShared.buildEmptyState({
                kind: 'empty',
                statement: '选择左侧一只' + noun + '查看详情',
                nextStep: _selectionClearedByFilter ? '调整筛选后重新选择' + noun
                    : _hireCandidate ? '或选择置顶「候选」卡确认招募' : '出战 · 恢复 · 培养都在这里完成'
            }));
            return;
        }

        _detailEl.appendChild(detailHead(pet.name, 'Lv.' + pet.level,
            'assets/pets/pet_' + pet.petId + '.png', statusChips(pet), portraitContext(pet)));

        var meters = document.createElement('div');
        meters.className = 'team-detail-meters';
        var maxSt = pet.maxStamina || 200;
        meters.appendChild(meterRow('体力', staminaTone(pet.stamina), ratioOf(pet.stamina, maxSt),
            pet.stamina + '/' + maxSt));
        var levelLimit = _snapshot ? (_snapshot.levelLimit || 100) : 100;
        if (pet.level >= levelLimit) {
            meters.appendChild(meterRow('经验', 'max', 1, 'MAX'));
        } else {
            meters.appendChild(meterRow('经验', 'xp', ratioOf(pet.xp, pet.xpNeeded),
                Math.round(ratioOf(pet.xp, pet.xpNeeded) * 100) + '%'));
        }
        _detailEl.appendChild(meters);

        var summary = combatSummary(pet);
        if (summary) _detailEl.appendChild(summary);

        renderDogForms(pet, _detailEl);

        // 动作行：出战 · 休息切换 / 恢复体力 / 培养
        var actions = document.createElement('div');
        actions.className = 'team-detail-action-row';

        var deployBtn = button(pet.deployed ? '休息' : '出战', 'team-action-btn team-act-deploy', null);
        deployBtn.setAttribute('data-tone', 'deploy');
        deployBtn.setAttribute('aria-label', (pet.deployed ? '休息 ' : '出战 ') + pet.name);
        var deployReason = '';
        if (_snapshot && _snapshot.isCombatMap && !pet.deployed) deployReason = '战斗中无法调整出战阵容';
        else if (pet.stamina <= 0 && !pet.deployed) deployReason = '体力耗尽，无法出战';
        setActionBlocked(deployBtn, deployReason);
        deployBtn.addEventListener('click', function() {
            if (guardBlocked(this)) return;
            onToggleDeploy(pet.slotIndex, this);
        });
        actions.appendChild(deployBtn);

        var restoreBtn = button('恢复 · ' + RESTORE_COST + '金', 'team-action-btn team-act-restore', null);
        restoreBtn.setAttribute('data-tone', 'restore');
        restoreBtn.setAttribute('aria-label', '恢复体力 ' + pet.name + '（' + RESTORE_COST + ' 金币）');
        var restoreReason = '';
        if (pet.stamina >= maxSt) restoreReason = '体力已满';
        else if (_snapshot && (_snapshot.gold || 0) < RESTORE_COST) restoreReason = '金币不足（需 ' + RESTORE_COST + '）';
        setActionBlocked(restoreBtn, restoreReason);
        if (!restoreReason) restoreBtn.title = '消耗 ' + RESTORE_COST + ' 金币恢复体力至满值';
        restoreBtn.addEventListener('click', function() {
            if (guardBlocked(this)) return;
            onRestoreStamina(pet.slotIndex, this);
        });
        actions.appendChild(restoreBtn);

        var advanceBtn = button('培养 →', 'team-action-btn team-act-advance', function() {
            openAdvance(pet.slotIndex);
        });
        advanceBtn.setAttribute('data-tone', 'primary');
        advanceBtn.setAttribute('aria-label', '培养 ' + pet.name);
        advanceBtn.title = '进阶养成 / 强化 / 删除 / 完整文案';
        actions.appendChild(advanceBtn);
        _detailEl.appendChild(actions);

        // 快捷进阶开关（已解锁、可反复开关 / 循环的方案：淬毒、发型…）
        var quickBox = document.createElement('div');
        quickBox.className = 'team-quick-toggles';
        var managedGun = managedGunReadout(pet);
        if (managedGun) quickBox.appendChild(managedGunDetailPill(managedGun, pet));
        renderQuickToggles(pet, quickBox, !!managedGun);
        _detailEl.appendChild(quickBox);
    }

    function renderDogForms(pet, container) {
        if (!Array.isArray(pet.dogForms) || pet.dogForms.length !== 3) return;
        var group = document.createElement('div');
        group.className = 'team-dog-form-picker';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', '犬种形态');
        var note = document.createElement('p');
        note.className = 'team-dog-form-note';
        var currentDescription = '';
        pet.dogForms.forEach(function(option) {
            var selected = option.value === pet.dogForm;
            if (selected) currentDescription = String(option.description || '');
            var btn = button(String(option.label || '') + (selected ? ' · 当前' : ''), 'team-action-btn team-act-dog-form', null);
            btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
            btn.setAttribute('data-dog-form', String(option.value));
            var reason = pet.canChangeDogForm !== true ? '仅在基地整备时可以切换犬种' : '';
            setActionBlocked(btn, reason);
            btn.addEventListener('click', function() {
                if (selected || guardBlocked(this) || guardMutation()) return;
                beginOp(btn);
                sendPanelMsg('change_dog_form', { slotIndex: pet.slotIndex, dogForm: option.value }, function(data) {
                    if (finishMutationOp(btn, data)) return;
                    if (data.success) {
                        TeamShared.toast(data.refreshDeferred ? '犬种已保存，换场景后刷新' : '已切换为' + option.label, data.refreshDeferred ? 'warning' : 'success');
                        requestSnapshot();
                    } else {
                        TeamShared.toast(data.error === 'cannot_change_form_here' ? '仅在基地整备时可以切换犬种' : '切换失败，请刷新后重试', 'error');
                        requestSnapshot();
                    }
                });
            });
            group.appendChild(btn);
        });
        container.appendChild(group);
        note.textContent = '基地免费切换 · 成长保留 · 切换不回血。' + currentDescription;
        container.appendChild(note);
    }

    function renderCandidateDetail() {
        var cand = _hireCandidate;
        var noun = meta().noun;
        var chips = [];
        var candChip = document.createElement('span');
        candChip.className = 'team-detail-chip';
        candChip.textContent = '招募候选';
        chips.push(candChip);
        _detailEl.appendChild(detailHead(cand.name, 'Lv.' + cand.level,
            'assets/pets/pet_' + cand.petId + '.png', chips, portraitContext(cand)));

        var price = document.createElement('div');
        price.className = 'team-cand-price';
        var gold = _snapshot ? (_snapshot.gold || 0) : 0;
        price.textContent = '契约金 ' + TeamShared.fmtMoney(cand.goldPrice)
            + ' · 余额 ' + TeamShared.fmtMoney(gold);
        _detailEl.appendChild(price);

        var block = '';
        var totalPets = _pets ? _pets.length : 0;
        // snapshot 未到达前按「加载中」禁用（对齐 adoptGate 的未就绪模式）：
        // 首开一瞬 gold 按 0 算会误挂「金币不足」，snapshot 到达后重渲自愈
        if (!_snapshot) block = '数据加载中…';
        else if (_snapshot.maxSlots > 0 && totalPets >= _snapshot.maxSlots) block = noun + '栏位已满，请先删除部分' + noun;
        else if (gold < cand.goldPrice) block = '金币不足';

        var actions = document.createElement('div');
        actions.className = 'team-detail-action-row';
        var recruitBtn = button('确认招募', 'team-action-btn team-act-recruit', null);
        recruitBtn.setAttribute('data-tone', 'primary');
        recruitBtn.setAttribute('aria-label', '确认招募 ' + cand.name);
        setActionBlocked(recruitBtn, block);
        recruitBtn.addEventListener('click', function() {
            if (guardBlocked(this)) return;
            onWorldAdopt(this);
        });
        actions.appendChild(recruitBtn);
        _detailEl.appendChild(actions);

        var note = document.createElement('div');
        note.className = 'team-cand-note';
        note.textContent = '招募成功后关闭面板并返回场景。';
        _detailEl.appendChild(note);
    }

    // 选中宠的快捷进阶：仅渲染「已解锁的可反复开关 / 循环」方案；
    // 一次性进阶 / 强化 / 删除 / 完整文案均在「培养」页，不在此重复。
    function renderQuickToggles(pet, box, suppressEmpty) {
        var ss = pet.schemeStatus || {};
        var schemes = _snapshot ? _snapshot.schemes : null;
        var count = 0;
        for (var nm in ss) {
            if (!ss.hasOwnProperty(nm)) continue;
            var st = ss[nm];
            if (!st || !st.repeatable || !st.purchased) continue;
            var tk = st.toggleKind;
            if (tk !== 'binary' && tk !== 'cycle') continue;

            var perMap = schemes && schemes[nm] && schemes[nm].type === '开关' && schemes[nm].gold > 0;
            var pill = document.createElement('button');
            pill.type = 'button';
            pill.className = 'team-qadv team-qadv-' + tk + (tk === 'binary' && st.toggleOn ? ' team-qadv-on' : '');
            pill.setAttribute('aria-pressed', tk === 'binary' && st.toggleOn ? 'true' : 'false');
            if (tk === 'binary') {
                pill.title = st.toggleOn
                    ? ('点击关闭「' + nm + '」' + (perMap ? '（省每图 ' + TeamShared.fmtMoney(schemes[nm].gold) + ' 金）' : ''))
                    : ('点击开启「' + nm + '」' + (perMap ? '（开启后每图 ' + TeamShared.fmtMoney(schemes[nm].gold) + ' 金）' : ''));
                pill.setAttribute('aria-label', (st.toggleOn ? '关闭 ' : '开启 ') + nm);
                pill.innerHTML = '<span class="team-qadv-name">' + TeamShared.escapeHtml(nm)
                    + '</span><span class="team-qadv-switch"></span>';
            } else {
                pill.title = '点击切换「' + nm + '」';
                pill.setAttribute('aria-label', '切换 ' + nm + '（当前 ' + (st.toggleValue || '无') + '）');
                pill.innerHTML = '<span class="team-qadv-name">' + TeamShared.escapeHtml(nm)
                    + '</span><span class="team-qadv-value">' + TeamShared.escapeHtml(st.toggleValue || '') + '</span>';
            }
            (function(schemeName, slot) {
                pill.addEventListener('click', function() { onAdvance(schemeName, this, slot, '已更新'); });
            })(nm, pet.slotIndex);
            box.appendChild(pill);
            count++;
        }
        if (count === 0 && !suppressEmpty) {
            var hint = document.createElement('div');
            hint.className = 'team-qadv-empty';
            hint.textContent = '暂无可快捷切换的进阶 · 点「培养 →」查看养成方案';
            box.appendChild(hint);
        }
    }

    // 托管长枪只读投影：卡片、详情与培养页都只消费 AS2 的 managedLongGun
    // 权威快照。defaultWeaponView 同样由物品投影生成，Web 不维护枪名→图标映射。
    function managedGunReadout(pet) {
        var state = pet && pet.managedLongGun;
        if (!state || !state.supported) return null;
        if (state.custodyCorrupt) {
            return {
                mode: '异常', name: '托管武器', icon: '', enhancementLevel: 0,
                tone: TeamShared.custodyBadgeSpec('custody_corrupt').tone, title: '托管武器数据异常，已暂停修改', item: null
            };
        }
        var weapon = state.weapon;
        if (weapon) {
            var managedName = weapon.displayName || weapon.name || '未知长枪';
            return {
                mode: '托管', name: managedName, icon: weapon.icon || weapon.name || '',
                enhancementLevel: Number(weapon.enhancementLevel) || 0,
                tone: TeamShared.custodyBadgeSpec('custody').tone, title: '当前托管玩家长枪：' + managedName,
                item: weapon
            };
        }
        var defaultView = state.defaultWeaponView || {};
        var defaultName = defaultView.displayName || defaultView.name || state.defaultWeapon || 'L85A1';
        return {
            mode: '预设', name: defaultName,
            icon: defaultView.icon || defaultView.name || state.defaultWeapon || '',
            enhancementLevel: Number(defaultView.enhancementLevel) || 0,
            tone: TeamShared.custodyBadgeSpec('preset').tone, title: '未托管玩家武器，出战使用预设长枪：' + defaultName,
            item: defaultView
        };
    }

    function managedGunIconCell(readout) {
        var cell = document.createElement('span');
        cell.className = 'merc-equip-cell team-managed-gun-icon-cell';
        cell.setAttribute('aria-hidden', 'true');
        var iconHtml = (readout.icon && typeof Icons !== 'undefined' && Icons && typeof Icons.html === 'function')
            ? Icons.html(readout.icon, '', ' onerror="this.style.display=\'none\'"') : '';
        if (iconHtml) cell.innerHTML = iconHtml;
        else {
            var fallback = document.createElement('span');
            fallback.className = 'merc-equip-fallback';
            fallback.textContent = String(readout.name || '枪').charAt(0);
            cell.appendChild(fallback);
        }
        if (readout.enhancementLevel > 0) {
            var badge = document.createElement('span');
            badge.className = 'merc-equip-badge';
            badge.textContent = readout.enhancementLevel;
            cell.appendChild(badge);
        }
        return cell;
    }

    function managedGunDetailPill(readout, pet) {
        var pill = document.createElement('div');
        pill.className = 'team-qadv team-managed-gun-readout';
        pill.setAttribute('data-managed-gun-tone', readout.tone);
        pill.setAttribute('role', 'group');
        pill.setAttribute('aria-label', '托管长枪：' + readout.mode + '，' + readout.name);
        pill.appendChild(managedGunIconCell(readout));
        var label = document.createElement('span');
        label.className = 'team-qadv-name';
        label.textContent = '托管长枪';
        var value = document.createElement('span');
        value.className = 'team-qadv-value';
        value.textContent = readout.mode + ' · ' + readout.name;
        pill.appendChild(label);
        pill.appendChild(value);
        bindManagedGunTooltip(pill, pet, readout.item, null, '当前' + readout.mode + '长枪', '');
        return pill;
    }

    function bindManagedGunTooltip(node, pet, item, source, contextLabel, warningText) {
        if (!node || !pet || !item || !_itemTooltipScope
                || typeof PanelTooltip === 'undefined' || !PanelTooltip) return;
        node.removeAttribute('title');
        node.classList.add('team-item-inspectable');
        if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '0');

        var sourceKey = source
            ? String(source.containerId || '') + ':' + String(source.slot) + ':'
                + String(source.expectedLease || '')
            : 'current';
        var cacheKey = _session + ':' + pet.slotIndex + ':' + sourceKey + ':'
            + String(item.name || '') + ':' + String(item.enhancementLevel || 0);
        _itemTooltipScope.bindAsync(node, {
            key: cacheKey,
            item: item,
            cache: _itemTooltipCache,
            renderBasic: function(projection) {
                var name = projection.displayName || projection.name || '未知长枪';
                var type = projection.weaponType || projection.use || '长枪';
                var warning = warningText
                    ? '<div class="team-managed-gun-tt-warning">' + TeamShared.escapeHtml(warningText) + '</div>' : '';
                return '<div class="kshop-tt-header"><b>' + TeamShared.escapeHtml(name)
                    + '</b></div><div class="kshop-tt-divider"></div>'
                    + '<span class="kshop-tt-dim">类型</span> ' + TeamShared.escapeHtml(type)
                    + '<br><span class="kshop-tt-dim">位置</span> '
                    + TeamShared.escapeHtml(contextLabel || '托管长枪')
                    + warning + '<div class="kshop-tt-loading">正在读取完整装备属性…</div>';
            },
            renderRich: function(projection, data) {
                var iconKey = data.iconName || projection.icon || projection.name || '';
                var iconHtml = typeof PanelTooltip.dynamicIconHtml === 'function'
                    ? PanelTooltip.dynamicIconHtml(iconKey) : '';
                var iconUrl = typeof PanelTooltip.staticIconUrl === 'function'
                    ? PanelTooltip.staticIconUrl(iconKey) : '';
                var layoutType = typeof PanelTooltip.inferLayoutType === 'function'
                    ? PanelTooltip.inferLayoutType(data.itemType || projection.majorType || projection.use)
                    : 'narrow';
                var html = PanelTooltip.buildItemRichHtml({
                    iconHtml: iconHtml,
                    iconUrl: iconUrl,
                    introHTML: data.introHTML || '',
                    descHTML: data.descHTML || '',
                    document: data.document,
                    rootClass: 'kshop-tt-rich-context merc-tt-rich team-managed-gun-tt-context',
                    layoutType: layoutType
                });
                if (warningText) {
                    html += '<div class="team-managed-gun-tt-warning">'
                        + TeamShared.escapeHtml(warningText) + '</div>';
                }
                return html;
            },
            renderFailure: function(projection) {
                var name = projection.displayName || projection.name || '未知长枪';
                return '<div class="kshop-tt-header"><b>' + TeamShared.escapeHtml(name)
                    + '</b></div><div class="kshop-tt-divider"></div>'
                    + '<div class="kshop-tt-loading">完整装备属性暂时读取失败；移开后重新悬停即可重试。</div>';
            },
            fetch: function(_, callback) {
                var extra = {slotIndex: pet.slotIndex};
                if (source) extra.source = source;
                sendPanelMsg('weapon_tooltip', extra, callback);
            }
        });
    }

    function updateHeaderMetrics() {
        if (!_shell) return;
        var noun = meta().noun;
        var subtitle = '读取中';
        if (_snapshot) {
            subtitle = '出战 ' + (_snapshot.currentDeployCount || 0) + '/' + (_snapshot.maxDeploy || 0)
                + ' · 栏位 ' + (_pets ? _pets.length : 0) + '/' + (_snapshot.maxSlots || 0);
        }
        _shell.setTitle(noun + '管理', subtitle);
        var subtitleEl = _shell.getRoot && _shell.getRoot().querySelector('.workbench-subtitle');
        if (subtitleEl) subtitleEl.title = '伙伴 / 战宠 / 机械共享同一总栏位上限';
        if (!_snapshot) return;
        _shell.setMetric('gold', '金币', TeamShared.fmtMoney(_snapshot.gold));
        _shell.setMetric('kpoint', 'K点', TeamShared.fmtMoney(_snapshot.kpoint));
        if (typeof _snapshot.stones === 'number') {
            _shell.setMetric('stones', '灵石', TeamShared.fmtMoney(_snapshot.stones));
        }
    }

    // ═══════════════════════════════════════════════════════════
    // store 视图：领养目录 + CommitBar
    // ═══════════════════════════════════════════════════════════
    function enterStore() {
        if (guardBusy()) return;
        if (_view === 'store' || !_shell) return;
        if (!_storeL) buildStoreViews();
        _view = 'store';
        _adoptPetId = null;
        _commitError = null;   // 进商店即新 browse 会话，旧领养失败投影随之失效
        _shell.moveView('L', _storeL);
        _shell.moveView('R', _storeR);
        renderStoreContent();
    }

    function backToRoster() {
        if (guardBusy()) return;   // pointer-events 锁不挡键盘，busy 期 Enter 可触达本 handler
        if (_view !== 'store' || !_shell) return;
        _view = 'roster';
        _adoptPetId = null;
        _commitError = null;   // 出商店即新 browse 会话，旧领养失败投影随之失效
        _shell.moveView('L', _rosterL);
        _shell.moveView('R', _rosterR);
    }

    function renderStoreContent() {
        var cached = !!_storeCache[_rosterType + ':' + _storeCategoryIdx];
        if (!cached) {
            if (_storeTabsEl) Workbench.clearElement(_storeTabsEl);
            if (_storeGridEl) {
                Workbench.clearElement(_storeGridEl);
                appendSkeleton(_storeGridEl);
            }
            if (_shell) _shell.setStatus('读取中', Workbench.WorkbenchState.LOADING);
        }
        var storeSession = _session;
        requestAdoptList(_storeCategoryIdx, function(ok) {
            if (storeSession !== _session) return;
            if (!ok) {
                if (_shell) _shell.setStatus('读取失败', Workbench.WorkbenchState.ERROR);
                if (_storeGridEl) {
                    Workbench.clearElement(_storeGridEl);
                    _storeGridEl.appendChild(errorEmptyState('获取领养列表失败', function() {
                        renderStoreContent();
                    }));
                }
                return;
            }
            if (_shell) _shell.setStatus('就绪', Workbench.WorkbenchState.READY);
            renderStoreTabs();
            renderStoreGrid();
            renderStorePreview();
        });
    }

    function renderStoreTabs() {
        if (!_storeTabsEl) return;
        Workbench.clearElement(_storeTabsEl);
        var categories = _storeCategories || [];
        for (var c = 0; c < categories.length; c++) {
            var originalIndex = typeof categories[c].index === 'number' ? categories[c].index : c;
            var tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'team-store-tab' + (originalIndex === _storeCategoryIdx ? ' team-store-tab-active' : '');
            tab.textContent = categories[c].name;
            tab.setAttribute('data-index', originalIndex);
            tab.setAttribute('aria-pressed', originalIndex === _storeCategoryIdx ? 'true' : 'false');
            tab.setAttribute('aria-label', '领养分类 ' + categories[c].name);
            tab.addEventListener('click', function() {
                var ci = parseInt(this.getAttribute('data-index'), 10);
                if (ci === _storeCategoryIdx) return;
                if (guardBusy()) return;
                _storeCategoryIdx = ci;
                renderStoreContent();
            });
            _storeTabsEl.appendChild(tab);
        }
    }

    function renderStoreGrid() {
        if (!_storeGridEl || _view !== 'store') return;
        Workbench.clearElement(_storeGridEl);
        if (!_storeData || _storeData.length === 0) {
            // 请求在途（无数据且当前分类无缓存）投骨架而非空态：消除 enterStore 首进
            // attach 渲染闪一帧「暂无可领养」的假空态；真空分类回包后缓存已建，仍走空态
            if (!_storeCache[_rosterType + ':' + _storeCategoryIdx]) { appendSkeleton(_storeGridEl); return; }
            _storeGridEl.appendChild(TeamShared.buildEmptyState({
                kind: 'empty',
                statement: '该分类下暂无可领养' + meta().noun,
                nextStep: '切换其他分类看看'
            }));
            return;
        }
        for (var i = 0; i < _storeData.length; i++) {
            _storeGridEl.appendChild(buildStoreCard(_storeData[i]));
        }
    }

    function buildStoreCard(item) {
        var gate = adoptGate(item);
        var taskLocked = isMainlineLocked(item);

        var card = document.createElement('div');
        card.className = 'team-entity-card team-pet-card team-store-card';
        card.setAttribute('data-pet-id', item.petId);
        if (taskLocked) card.setAttribute('data-mainline-locked', 'true');
        var storeIcon = taskLocked ? 'assets/pets/pet_locked.png' : 'assets/pets/pet_' + item.petId + '.png';
        card.appendChild(iconFrame(storeIcon, portraitContext(item, { locked: taskLocked })));
        card.appendChild(cardFrame());

        var body = document.createElement('div');
        body.className = 'team-entity-body';
        var name = document.createElement('div');
        name.className = 'team-entity-name';
        // Phase K：与现役卡同名结构（.team-pet-name-text 独占，flex 名称行下保持 ellipsis）
        var nameText = document.createElement('span');
        nameText.className = 'team-pet-name-text';
        nameText.textContent = item.name;
        name.appendChild(nameText);
        body.appendChild(name);
        // 「唯一」是身份属性：独立于经济信息占一条属性轨，也不复用左上状态徽标。
        // 完整态保留该轨；紧凑态由 card body 一并隐藏，tooltip / aria / 右栏继续承接语义。
        if (item.unique) {
            var flags = document.createElement('div');
            flags.className = 'team-store-flags';
            var uniqueMark = document.createElement('span');
            uniqueMark.className = 'team-store-unique-chip';
            uniqueMark.textContent = '唯一';
            uniqueMark.setAttribute('aria-label', '唯一战宠');
            flags.appendChild(uniqueMark);
            body.appendChild(flags);
        }
        var metaLine = document.createElement('div');
        metaLine.className = 'team-entity-meta';
        var price = document.createElement('span');
        price.className = 'team-store-price';
        price.textContent = priceText(item);
        metaLine.appendChild(price);
        body.appendChild(metaLine);
        card.appendChild(body);

        Workbench.EntityTile.bindActivation(card, {
            itemName: item.name,
            label: item.name + '，' + priceText(item) + (item.unique ? '，唯一' : ''),
            role: 'listitem',
            selected: item.petId === _adoptPetId,
            actionable: true,   // 选候选是本地 browse（零写入）；门控由右栏 CommitBar 阻断
            reason: gate,
            onActivate: function() { selectStoreItem(item.petId); }
        });
        fixupCardA11y(card, item.petId === _adoptPetId);
        if (item.petId === _adoptPetId) card.setAttribute('data-state', 'selected');
        else if (gate) card.setAttribute('data-state', 'blocked');
        bindCardTip(card, function() {
            return item.name + ' · ' + priceText(item) + (item.unique ? ' · 唯一' : '')
                + (gate ? ' · ' + gate : ' · 可领养');
        });
        return card;
    }

    function selectStoreItem(petId) {
        if (guardBusy()) return;    // commit 飞行中禁止改选：重渲会冲掉 CommitBar busy 投影
        _commitError = null;        // 用户改选：旧领养失败 error 投影随之失效
        _adoptPetId = petId;
        var cards = _storeGridEl.querySelectorAll('.team-store-card');
        for (var i = 0; i < cards.length; i++) {
            var sel = cards[i].getAttribute('data-pet-id') === String(petId);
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
        renderStorePreview();
    }

    function renderStorePreview() {
        if (!_storePreviewEl || !_commitBar || _view !== 'store') return;
        if (_commitError) return;   // 领养失败 error 投影保留到用户改选 / 重新提交，不被常规重渲冲掉
        Workbench.clearElement(_storePreviewEl);
        var item = findStoreItem(_adoptPetId);
        if (!item) {
            _storePreviewEl.appendChild(TeamShared.buildEmptyState({
                kind: 'empty',
                statement: '选择左侧目标查看价格与确认领养',
                nextStep: '价格、余额与条件在提交前再次核对'
            }));
            if (!_busy) _commitBar.update({ status: '未选择目标', disabled: true, state: '', busy: false });
            return;
        }

        var chips = [];
        if (item.unique) {
            var chip = document.createElement('span');
            chip.className = 'team-detail-chip';
            chip.textContent = '唯一';
            chips.push(chip);
        }
        // 主线未解锁时，右侧必须与左卡使用同一视觉防剧透投影。locked context
        // 令 resolver 在占位图后立即返回，不请求 manifest 或现代透明头像。
        var taskLocked = isMainlineLocked(item);
        var previewIcon = taskLocked ? 'assets/pets/pet_locked.png' : 'assets/pets/pet_' + item.petId + '.png';
        var previewHead = detailHead(item.name, priceText(item), previewIcon, chips,
            portraitContext(item, { locked: taskLocked }));
        if (taskLocked) previewHead.setAttribute('data-mainline-locked', 'true');
        _storePreviewEl.appendChild(previewHead);

        var req = document.createElement('div');
        req.className = 'team-store-req';
        var reqs = [];
        if (item.unlockTask > 0) reqs.push('需主线 ' + item.unlockTask);
        if (item.unlockLevel > 0) reqs.push('需 Lv.' + item.unlockLevel);
        if (!reqs.length) reqs.push('无解锁条件');
        req.textContent = reqs.join(' · ');
        _storePreviewEl.appendChild(req);

        var gate = adoptGate(item);
        if (_busy) return;   // commit 飞行中：预览内容已重渲，CommitBar busy 投影保持不覆盖
        if (gate) {
            _commitBar.update({ status: gate, canCommit: false, state: 'blocked', busy: false });
        } else {
            // Phase K 打磨：ready 态改短文案——价格已在右栏 detailHead 副题、
            // 余额在 header metrics，CommitBar 不复述（长文本与 CTA/滚动区挤碰遮挡）
            _commitBar.update({ status: '可确认领养', canCommit: true, state: 'ready', busy: false });
        }
    }

    // CommitBar 唯一主 CTA：busy 到回包；成功 → 刷新 snapshot 并回名册；
    // 失败 → status error 保留到用户改选 / 重新提交 + 重拉 snapshot 对账，绝不自动重放。
    function onCommitAdopt() {
        if (guardMutation()) return;
        if (_adoptPetId == null) return;
        _commitError = null;   // 重新提交：旧失败 error 投影失效
        var item = findStoreItem(_adoptPetId);
        if (!item) return;
        var gate = adoptGate(item);
        if (gate) { TeamShared.toast(gate, 'warning'); renderStorePreview(); return; }
        beginOp(null);   // 与其他操作同锁：data-team-busy 投影同样覆盖领养 commit 飞行期
        _commitBar.update({ busy: true, status: '领养确认中', state: 'busy' });
        sendPanelMsg('adopt', { petId: _adoptPetId }, function(data) {
            if (finishMutationOp(null, data)) return;
            if (data.success) {
                if (_snapshot) { _snapshot.gold = data.gold; _snapshot.kpoint = data.kpoint; }
                _storeCache = {};   // 领养改变拥有态 / 价格，失效缓存
                TeamShared.toast('领养成功！', 'success');
                _adoptPetId = null;
                var slotsFull = !!(_snapshot && _snapshot.maxSlots > 0 && ((_pets ? _pets.length : 0) + 1 >= _snapshot.maxSlots));
                if (slotsFull) {
                    if (_commitBar) _commitBar.update({ busy: false, status: '栏位已满，返回名册', state: 'ready' });
                    backToRoster();
                    requestSnapshot();
                } else {
                    updateHeaderMetrics();
                    if (_commitBar) _commitBar.update({ busy: false, status: '已领养 · 可继续挑选或返回名册', disabled: true, state: '' });
                    requestSnapshot();
                    renderStoreContent();
                }
            } else {
                var msg = '领养失败：' + petErrorText(data, '领养未完成，请重试');
                _commitError = msg;   // error 投影保留到用户改选 / 重新提交
                TeamShared.toast(msg, 'error', data.error ? { code: data.error, domain: 'pet' } : undefined);
                // 先只呈现失败原因；「数据已重新同步」后缀由对账 snapshot 回包后再补，文案不抢跑
                if (_commitBar) _commitBar.update({ busy: false, state: 'error', status: msg });
                requestSnapshot();   // 对账重拉
            }
        });
    }

    // ═══════════════════════════════════════════════════════════
    // advance 培养页（SecondaryPage 覆盖 body）
    // ═══════════════════════════════════════════════════════════
    function openAdvance(slotIndex) {
        if (guardBusy()) return;
        var pet = findPetBySlot(slotIndex);
        if (!pet) return;
        if (_advanceSlot !== slotIndex) {
            _managedGunScope = 'compatible';
            _managedGunSelectedKey = '';
        }
        _advanceSlot = slotIndex;
        if (!_advancePage) buildAdvancePage();
        rebuildAdvanceActionBar();
        renderAdvance();
        _advancePage.open({ initialFocus: _advanceRightEl });
    }

    function clearAdvanceActionBar() {
        _advanceActionState = null;
        if (_advanceActionBar) Workbench.clearElement(_advanceActionBar);
        _advanceStoneBadge = null;
        _advDeployBtn = null; _advRestoreBtn = null; _advLevelupBtn = null;
        _advBatchBtn = null; _advMaxBtn = null; _advDeleteBtn = null;
    }

    function rebuildAdvanceActionBar() {
        if (!_advanceActionBar) return;
        clearAdvanceActionBar();

        var levelupGroup = document.createElement('div');
        levelupGroup.className = 'team-advance-levelup-group';

        _advLevelupBtn = button('', 'team-action-btn team-act-levelup', null);
        _advLevelupBtn.setAttribute('data-tone', 'primary');
        _advLevelupBtn.setAttribute('data-advance-action', 'levelup');
        _advLevelupBtn.addEventListener('click', function() {
            if (!_advancePage || !_advancePage.isActive() || this !== _advLevelupBtn) return;
            if (guardBlocked(this) || !_advanceActionState || !_advanceActionState.pet) return;
            onLevelUp(this, _advanceActionState.pet, _advanceActionState.singleTarget, _advanceActionState.singleCost);
        });
        levelupGroup.appendChild(_advLevelupBtn);

        _advBatchBtn = button('', 'team-action-btn team-act-levelup-batch', null);
        _advBatchBtn.setAttribute('data-tone', 'primary');
        _advBatchBtn.setAttribute('data-advance-action', 'levelup-batch');
        _advBatchBtn.hidden = true;
        _advBatchBtn.addEventListener('click', function() {
            if (!_advancePage || !_advancePage.isActive() || this !== _advBatchBtn) return;
            if (guardBlocked(this) || !_advanceActionState || !_advanceActionState.pet || !_advanceActionState.batchTarget) return;
            onLevelUp(this, _advanceActionState.pet, _advanceActionState.batchTarget, _advanceActionState.batchCost);
        });
        levelupGroup.appendChild(_advBatchBtn);

        _advMaxBtn = button('', 'team-action-btn team-act-levelup-max', null);
        _advMaxBtn.setAttribute('data-tone', 'primary');
        _advMaxBtn.setAttribute('data-advance-action', 'levelup-max');
        _advMaxBtn.hidden = true;
        _advMaxBtn.addEventListener('click', function() {
            if (!_advancePage || !_advancePage.isActive() || this !== _advMaxBtn) return;
            if (guardBlocked(this) || !_advanceActionState || !_advanceActionState.pet || !_advanceActionState.maxTarget) return;
            onLevelUp(this, _advanceActionState.pet, _advanceActionState.maxTarget, _advanceActionState.maxCost);
        });
        levelupGroup.appendChild(_advMaxBtn);

        _advanceStoneBadge = document.createElement('span');
        _advanceStoneBadge.className = 'team-advance-stone-badge';
        levelupGroup.appendChild(_advanceStoneBadge);
        _advanceActionBar.appendChild(levelupGroup);

        var actions = document.createElement('div');
        actions.className = 'team-advance-actions';
        _advDeployBtn = button('', 'team-action-btn team-act-deploy', null);
        _advDeployBtn.setAttribute('data-tone', 'deploy');
        _advDeployBtn.setAttribute('data-advance-action', 'deploy');
        _advDeployBtn.addEventListener('click', function() {
            if (!_advancePage || !_advancePage.isActive() || this !== _advDeployBtn) return;
            if (guardBlocked(this) || !_advanceActionState || !_advanceActionState.pet) return;
            onToggleDeploy(_advanceActionState.pet.slotIndex, this);
        });
        actions.appendChild(_advDeployBtn);

        _advRestoreBtn = button('', 'team-action-btn team-act-restore', null);
        _advRestoreBtn.setAttribute('data-tone', 'restore');
        _advRestoreBtn.setAttribute('data-advance-action', 'restore');
        _advRestoreBtn.addEventListener('click', function() {
            if (!_advancePage || !_advancePage.isActive() || this !== _advRestoreBtn) return;
            if (guardBlocked(this) || !_advanceActionState || !_advanceActionState.pet) return;
            onRestoreStamina(_advanceActionState.pet.slotIndex, this);
        });
        actions.appendChild(_advRestoreBtn);

        var dangerSep = document.createElement('span');
        dangerSep.className = 'team-advance-danger-sep';
        dangerSep.setAttribute('aria-hidden', 'true');
        actions.appendChild(dangerSep);

        _advDeleteBtn = button('删除', 'team-action-btn team-act-delete', function() {
            if (!_advancePage || !_advancePage.isActive() || this !== _advDeleteBtn) return;
            if (_advanceActionState && _advanceActionState.pet) confirmDelete(_advanceActionState.pet);
        });
        _advDeleteBtn.setAttribute('data-tone', 'danger');
        _advDeleteBtn.setAttribute('data-advance-action', 'delete');
        actions.appendChild(_advDeleteBtn);
        _advanceActionBar.appendChild(actions);
    }

    function buildAdvancePage() {
        var rootEl = document.createElement('section');
        rootEl.className = 'team-advance';
        _advancePage = new WorkbenchComponents.SecondaryPage({
            root: rootEl,
            className: 'team-advance-page',
            ariaLabel: meta().noun + '培养',
            host: _shell.getRoot(),
            onClose: function() {
                clearAdvanceActionBar();
                if (_managedGunBrowser) {
                    _managedGunBrowser.destroy();
                    _managedGunBrowser = null;
                }
                _managedGunScope = 'compatible';
                _managedGunSelectedKey = '';
                renderRosterGrid();
                renderDetail();
            }
        });

        var header = document.createElement('div');
        header.className = 'team-advance-header';
        var back = button('‹ 返回名册', 'team-pane-btn team-advance-back', null);
        back.setAttribute('aria-label', '返回名册');
        back.title = '返回名册（Esc）';
        _advancePage.bindBack(back);
        header.appendChild(back);
        _advanceTitleEl = document.createElement('div');
        _advanceTitleEl.className = 'team-advance-title';
        header.appendChild(_advanceTitleEl);
        _advanceChipsEl = document.createElement('div');
        _advanceChipsEl.className = 'team-detail-chip-row team-advance-chips';
        header.appendChild(_advanceChipsEl);
        var escHint = document.createElement('span');
        escHint.className = 'team-advance-esc-hint';
        escHint.textContent = 'Esc 返回名册';
        escHint.setAttribute('aria-hidden', 'true');
        header.appendChild(escHint);
        // 契约 §5.5：培养页 × = 关闭整个战队面板（主 header × 被二级页抑制，
        // 页内必须投影面板级关闭）；面板 teardown 统一销毁本页，故回调恒返回
        // false 阻止 SecondaryPage 先行自动关闭，busy/通道不可用由 requestClose 自反馈。
        // #382：header 仅保留导航（左端返回名册）与面板级关闭（最右端 ×），业务动作全部迁入下方稳定操作栏。
        var advanceClose = button('×', 'workbench-close-btn team-pet-advance-close', null);
        advanceClose.setAttribute('aria-label', '关闭战队面板');
        advanceClose.title = '关闭整个战队面板';
        advanceClose.setAttribute('data-audio-cue', 'back');
        _advancePage.bindClose(advanceClose, function() { requestClose(); return false; });
        header.appendChild(advanceClose);
        rootEl.appendChild(header);

        // #382 固定培养操作栏：会话内节点跨刷新稳定不重建、不位移、不丢焦；
        // 关闭培养页时销毁旧按钮，防止删除重领同槽后的残留按钮引用触发写入。
        _advanceActionBar = document.createElement('div');
        _advanceActionBar.className = 'team-advance-actionbar';
        _advanceActionBar.setAttribute('role', 'toolbar');
        _advanceActionBar.setAttribute('aria-label', '培养与管理操作');
        rootEl.appendChild(_advanceActionBar);

        // H1 两栏：body 是 grid 容器（自身不滚动）；左右栏各自窄轨纵滚，右栏为进阶方案主滚动区
        _advanceBodyEl = document.createElement('div');
        _advanceBodyEl.className = 'team-advance-body team-pet-advance-body';
        _advanceLeftEl = document.createElement('div');
        _advanceLeftEl.className = 'team-scroll team-pet-advance-left';
        _advanceLeftEl.setAttribute('data-scroll-region', '');
        _advanceBodyEl.appendChild(_advanceLeftEl);
        _advanceRightEl = document.createElement('div');
        _advanceRightEl.className = 'team-scroll team-pet-advance-right';
        _advanceRightEl.setAttribute('data-scroll-region', '');
        _advanceRightEl.setAttribute('tabindex', '0');
        _advanceBodyEl.appendChild(_advanceRightEl);
        rootEl.appendChild(_advanceBodyEl);
    }

    function renderAdvance() {
        if (!_advancePage || !_advanceBodyEl) return;
        if (!_advLevelupBtn) rebuildAdvanceActionBar();
        var pet = findPetBySlot(_advanceSlot);
        if (!pet) {
            if (_advancePage.isActive()) _advancePage.close('pet-gone');
            return;
        }
        var prevLeftScroll = _advanceLeftEl ? _advanceLeftEl.scrollTop : 0;
        var prevRightScroll = _advanceRightEl ? _advanceRightEl.scrollTop : 0;
        var activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        var activeAction = activeEl && _advancePage.root && _advancePage.root.contains(activeEl)
            ? activeEl.getAttribute('data-advance-action') : null;

        var noun = meta().noun;
        _advanceTitleEl.textContent = pet.name + ' Lv.' + pet.level;

        Workbench.clearElement(_advanceChipsEl);
        var chips = statusChips(pet);
        for (var c = 0; c < chips.length; c++) _advanceChipsEl.appendChild(chips[c]);

        // 原位更新稳定培养操作栏：保持按钮节点身份与坐标恒定，不清空重建。
        var levelLimit = _snapshot ? (_snapshot.levelLimit || 100) : 100;
        var ownedStones = (_snapshot && typeof _snapshot.stones === 'number') ? _snapshot.stones : null;
        var levelCosts = Array.isArray(pet.levelUpCosts) ? pet.levelUpCosts : null;
        var quoteToken = String(pet.levelUpToken || '');

        if (_advanceStoneBadge) {
            _advanceStoneBadge.textContent = ownedStones !== null ? ('灵石 ' + ownedStones) : '灵石 --';
            _advanceStoneBadge.hidden = ownedStones === null;
        }

        var nextActionState = {
            pet: pet,
            singleTarget: pet.level + 1,
            singleCost: 1,
            batchTarget: 0,
            batchCost: 0,
            maxTarget: 0,
            maxCost: 0
        };

        // 1) 主强化 +1（恒在固定首槽）
        _advLevelupBtn.setAttribute('data-quote-token', quoteToken);
        _advLevelupBtn.setAttribute('aria-label', '强化 ' + pet.name);
        if (pet.level >= levelLimit) {
            _advLevelupBtn.textContent = '已满级';
            setActionBlocked(_advLevelupBtn, '已达等级上限');
        } else {
            var xpNeededForCost = pet.xpNeeded || 0;
            var stoneCost = (levelCosts && levelCosts.length > 0)
                ? Number(levelCosts[0])
                : (pet.level * 2 + Math.floor(xpNeededForCost / 10000));
            if (!isFinite(stoneCost) || stoneCost < 1) stoneCost = 1;
            nextActionState.singleCost = stoneCost;
            _advLevelupBtn.textContent = '强化 · 灵石×' + stoneCost;
            if (_awaitingPostWriteSnapshot) {
                setActionBlocked(_advLevelupBtn, '正在同步升级后的最新状态…');
            } else if (ownedStones !== null && ownedStones < stoneCost) {
                setActionBlocked(_advLevelupBtn, '战宠灵石不足（需 ' + stoneCost + '）');
            } else {
                setActionBlocked(_advLevelupBtn, '');
                _advLevelupBtn.title = '消耗战宠灵石：' + stoneCost + '  |  经验：' + (pet.xp || 0) + '/' + (xpNeededForCost || '--');
            }
        }

        // 2) +5 预设槽（紧跟 +1 右侧）
        var showBatch = pet.level < levelLimit && levelCosts && levelCosts.length > 1;
        _advBatchBtn.setAttribute('data-quote-token', quoteToken);
        var batchN = 0;
        if (showBatch) {
            batchN = Math.min(5, levelCosts.length);
            var batchCost = 0;
            for (var bi = 0; bi < batchN; bi++) batchCost += Number(levelCosts[bi]) || 1;
            nextActionState.batchTarget = pet.level + batchN;
            nextActionState.batchCost = batchCost;
            _advBatchBtn.hidden = false;
            _advBatchBtn.textContent = '强化 +' + batchN + ' · 灵石×' + batchCost;
            _advBatchBtn.setAttribute('aria-label', '强化 ' + pet.name + ' 连升 ' + batchN + ' 级（战宠灵石 ×' + batchCost + '）');
            if (_awaitingPostWriteSnapshot) {
                setActionBlocked(_advBatchBtn, '正在同步升级后的最新状态…');
            } else if (ownedStones !== null && ownedStones < batchCost) {
                setActionBlocked(_advBatchBtn, '战宠灵石不足（需 ' + batchCost + '）');
            } else {
                setActionBlocked(_advBatchBtn, '');
                _advBatchBtn.title = '一次连升 ' + batchN + ' 级至 Lv.' + (pet.level + batchN) + '，消耗战宠灵石 ' + batchCost;
            }
        } else {
            _advBatchBtn.hidden = true;
            setActionBlocked(_advBatchBtn, '');
        }

        // 3) 升至最高预设槽（紧跟 +5 右侧，不影响 +1/+5 位置）
        var showMax = false;
        _advMaxBtn.setAttribute('data-quote-token', quoteToken);
        if (showBatch && ownedStones !== null) {
            var maxSteps = 0, maxCost = 0;
            for (var mi = 0; mi < levelCosts.length; mi++) {
                var sc = Number(levelCosts[mi]) || 1;
                if (maxCost + sc > ownedStones) break;
                maxCost += sc;
                maxSteps++;
            }
            if (maxSteps > 1 && maxSteps !== batchN) {
                showMax = true;
                nextActionState.maxTarget = pet.level + maxSteps;
                nextActionState.maxCost = maxCost;
                var reachCap = (pet.level + maxSteps) >= levelLimit;
                _advMaxBtn.hidden = false;
                _advMaxBtn.textContent = (reachCap ? '升至满级' : ('升至 Lv.' + (pet.level + maxSteps))) + ' · 灵石×' + maxCost;
                _advMaxBtn.setAttribute('aria-label', '将 ' + pet.name + ' 升至 Lv.' + (pet.level + maxSteps) + '（战宠灵石 ×' + maxCost + '）');
                if (_awaitingPostWriteSnapshot) {
                    setActionBlocked(_advMaxBtn, '正在同步升级后的最新状态…');
                } else {
                    setActionBlocked(_advMaxBtn, '');
                    _advMaxBtn.title = '按当前灵石一次升至 Lv.' + (pet.level + maxSteps) + '，消耗战宠灵石 ' + maxCost;
                }
            }
        }
        if (!showMax) {
            _advMaxBtn.hidden = true;
            setActionBlocked(_advMaxBtn, '');
        }

        // 4) 低频工具与危险区（右端隔离）
        _advDeployBtn.textContent = pet.deployed ? '休息' : '出战';
        _advDeployBtn.setAttribute('aria-label', (pet.deployed ? '休息 ' : '出战 ') + pet.name);
        var deployReason = '';
        if (_snapshot && _snapshot.isCombatMap && !pet.deployed) deployReason = '战斗中无法调整出战阵容';
        else if (pet.stamina <= 0 && !pet.deployed) deployReason = '体力耗尽，无法出战';
        setActionBlocked(_advDeployBtn, deployReason);
        if (!deployReason) _advDeployBtn.title = pet.deployed ? '令此' + noun + '休息' : '派此' + noun + '出战';

        var maxSt = pet.maxStamina || 200;
        _advRestoreBtn.textContent = '恢复 · ' + RESTORE_COST + '金';
        _advRestoreBtn.setAttribute('aria-label', '恢复体力 ' + pet.name + '（' + RESTORE_COST + ' 金币）');
        var restoreReason = '';
        if (pet.stamina >= maxSt) restoreReason = '体力已满';
        else if (_snapshot && (_snapshot.gold || 0) < RESTORE_COST) restoreReason = '金币不足（需 ' + RESTORE_COST + '）';
        setActionBlocked(_advRestoreBtn, restoreReason);
        if (!restoreReason) _advRestoreBtn.title = '花费 ' + RESTORE_COST + ' 金币恢复全部体力';

        _advDeleteBtn.setAttribute('aria-label', '删除 ' + pet.name);
        _advDeleteBtn.title = '永久删除此' + noun;

        _advanceActionState = nextActionState;

        // 若焦点所在预设钮刚好隐藏，回落到稳定主强化钮，避免失焦回 body。
        if ((activeAction === 'levelup-max' && !showMax)
                || (activeAction === 'levelup-batch' && !showBatch)) {
            if (_advLevelupBtn && typeof _advLevelupBtn.focus === 'function') {
                try { _advLevelupBtn.focus({ preventScroll: true }); } catch (_) { _advLevelupBtn.focus(); }
            }
        }

        // body 两栏：左栏属性信息 / 战斗属性；右栏托管长枪候选 / 进阶方案。
        if (_managedGunBrowser) {
            _managedGunBrowser.destroy();
            _managedGunBrowser = null;
        }
        Workbench.clearElement(_advanceLeftEl);
        Workbench.clearElement(_advanceRightEl);

        var statSection = advanceSection('属性信息');
        var statGrid = document.createElement('div');
        statGrid.className = 'team-stats-grid';
        statGrid.appendChild(statRow('等级', 'Lv.' + pet.level + ' / ' + levelLimit, 'level'));
        statGrid.appendChild(meterRow('体力', staminaTone(pet.stamina), ratioOf(pet.stamina, maxSt),
            pet.stamina + '/' + maxSt));
        if (pet.level >= levelLimit) {
            statGrid.appendChild(meterRow('经验', 'max', 1, '已满级'));
        } else {
            var curXp = pet.xp || 0, needXp = pet.xpNeeded || 0;
            statGrid.appendChild(meterRow('经验', 'xp', ratioOf(curXp, needXp),
                curXp + '/' + (needXp || '--')));
        }
        statSection.appendChild(statGrid);
        if (pet.level < levelLimit && (pet.xpNeeded || 0) > 0) {
            var xpSub = document.createElement('div');
            xpSub.className = 'team-stat-sub';
            xpSub.textContent = '还需 ' + Math.max(0, (pet.xpNeeded || 0) - (pet.xp || 0)).toLocaleString() + ' 经验升级';
            statSection.appendChild(xpSub);
        } else if (pet.level >= levelLimit) {
            var maxSub = document.createElement('div');
            maxSub.className = 'team-stat-sub';
            maxSub.textContent = 'Lv.' + pet.level + ' 已达等级上限';
            statSection.appendChild(maxSub);
        }
        _advanceLeftEl.appendChild(statSection);

        // 当前实时战斗属性（消费 AS2 snapshot.liveCombat 只读投影；不再渲染 Lv.1/满级预测条）
        var combatSection = advanceSection('战斗属性');
        var liveState = resolveLiveCombat(pet);
        if (liveState.status === 'ready') {
            var combatGrid = document.createElement('div');
            combatGrid.className = 'team-stats-grid team-live-combat-grid';
            combatGrid.setAttribute('data-live-status', 'ready');
            renderCombatStats(liveState, combatGrid);
            combatSection.appendChild(combatGrid);
            var note = document.createElement('div');
            note.className = 'team-stat-sub';
            note.textContent = '当前出战实体实时读数（随场景难度与当前状态变化）；空手攻击力不含持枪/兵器实际伤害。';
            combatSection.appendChild(note);
        } else {
            combatSection.appendChild(buildLiveCombatPlaceholder(liveState, false));
        }
        _advanceLeftEl.appendChild(combatSection);

        if (pet.managedLongGun && pet.managedLongGun.supported) {
            _advanceRightEl.appendChild(renderManagedLongGun(pet));
        }

        // J2：进阶方案区整体卡化——section 头带计数「进阶方案 · N」，容器撑满右栏高度；
        // 方案少时列表下一行补中性提示（纯文案零协议），0 方案给居中版空态（H2-5 同版式）
        var promoCount = countPromotions(pet);
        var promoSection = advanceSection('进阶方案 · ' + promoCount);
        promoSection.classList.add('team-promo-section');
        if (promoCount === 0) {
            promoSection.appendChild(TeamShared.buildEmptyState({
                kind: 'empty',
                statement: '该' + noun + '暂无进阶方案',
                nextStep: '更多进阶方案随等级与图鉴解锁'
            }));
        } else {
            var promoList = document.createElement('div');
            promoList.className = 'team-promos';
            renderPromotions(pet, promoList);
            promoSection.appendChild(promoList);
            if (promoCount < 3) {
                var promoMore = document.createElement('div');
                promoMore.className = 'team-promos-more';
                promoMore.textContent = '更多进阶方案随等级与图鉴解锁';
                promoSection.appendChild(promoMore);
            }
        }
        _advanceRightEl.appendChild(promoSection);
        if (_advanceLeftEl) _advanceLeftEl.scrollTop = prevLeftScroll;
        if (_advanceRightEl) _advanceRightEl.scrollTop = prevRightScroll;
    }

    // 可解析进阶方案数（petDef.promotions 中 snapshot.schemes 命中的条数，与 renderPromotions 口径一致）
    function countPromotions(pet) {
        var petDef = getPetLibDef(pet.petId);
        if (!petDef || !petDef.promotions) return 0;
        var n = 0;
        for (var i = 0; i < petDef.promotions.length; i++) {
            if (_snapshot && _snapshot.schemes && _snapshot.schemes[petDef.promotions[i]]) n++;
        }
        return n;
    }

    // 当前实时战斗属性逐项渲染：仅消费已验证的 liveState（无 Lv.1/满级伪精确端点与预测条）。
    function renderCombatStats(liveState, gridEl) {
        if (!liveState || liveState.status !== 'ready') return false;
        var rows = liveCombatRows(liveState);
        for (var i = 0; i < rows.length; i++) {
            gridEl.appendChild(statRow(rows[i].label, rows[i].value, rows[i].key));
        }
        return true;
    }

    function statRow(label, valueText, statKey) {
        var cell = document.createElement('div');
        cell.className = 'team-stat';
        if (statKey) cell.setAttribute('data-stat-key', statKey);
        var head = document.createElement('div');
        head.className = 'team-stat-head';
        var lab = document.createElement('span');
        lab.className = 'team-stat-label';
        lab.textContent = label;
        var val = document.createElement('span');
        val.className = 'team-stat-value';
        val.textContent = valueText;
        head.appendChild(lab);
        head.appendChild(val);
        cell.appendChild(head);
        return cell;
    }

    function renderManagedLongGun(pet) {
        var state = pet.managedLongGun || {};
        var section = advanceSection('托管长枪 · ' + (state.rankLabel || '初始'));
        section.classList.add('team-managed-gun-section');

        var policy = document.createElement('div');
        policy.className = 'team-managed-gun-policy';
        if ((state.rank || 0) === 0) {
            policy.textContent = '冲锋枪 / 突击步枪 · 有效需求等级 ≤ ' + (state.levelLimit || pet.level);
        } else if ((state.rank || 0) === 1) {
            policy.textContent = '任意长枪 · 有效需求等级 ≤ ' + (state.levelLimit || pet.level) + '（中阶上限 30）';
        } else {
            policy.textContent = '任意长枪 · 有效需求等级不得高于战宠等级';
        }
        section.appendChild(policy);

        var current = document.createElement('div');
        current.className = 'team-managed-gun-current';
        var weapon = state.weapon;
        var title = document.createElement('div');
        title.className = 'team-managed-gun-name';
        var metaEl = document.createElement('div');
        metaEl.className = 'team-managed-gun-meta';
        if (state.custodyCorrupt) {
            current.classList.add('team-managed-gun-error');
            title.textContent = '托管武器数据异常';
            metaEl.textContent = '已暂停修改：不会删除或覆盖原始存档数据，请保留存档并反馈。';
        } else if (weapon) {
            title.textContent = weapon.displayName || weapon.name || '已托管长枪';
            var weaponBits = [];
            if (weapon.weaponType) weaponBits.push(weapon.weaponType);
            if ((weapon.enhancementLevel || 0) > 0) weaponBits.push('强化 +' + weapon.enhancementLevel);
            if ((weapon.modSlotUsed || 0) > 0) weaponBits.push('插件 ' + weapon.modSlotUsed);
            if (weapon.frozenShot != null) weaponBits.push('交付弹耗 ' + weapon.frozenShot);
            metaEl.textContent = weaponBits.join(' · ') || '已保存交付时的武器状态';
        } else {
            title.textContent = '预设武器 · ' + (state.defaultWeapon || 'L85A1');
            metaEl.textContent = '未交付玩家武器；出战时自动使用预设，不占背包。';
        }
        var currentInfo = document.createElement('div');
        currentInfo.className = 'team-managed-gun-candidate-info';
        currentInfo.appendChild(title);
        currentInfo.appendChild(metaEl);
        current.appendChild(currentInfo);

        if (weapon && !state.custodyCorrupt) {
            var withdrawBtn = button('取回', 'team-promo-btn team-managed-gun-action', null);
            var withdrawReason = state.combatLocked ? '战斗地图中无法调整托管武器' : '';
            setActionBlocked(withdrawBtn, withdrawReason);
            withdrawBtn.addEventListener('click', function() {
                if (guardBlocked(this)) return;
                onWithdrawManagedWeapon(pet, this);
            });
            current.appendChild(withdrawBtn);
        }
        section.appendChild(current);
        var currentReadout = managedGunReadout(pet);
        if (!state.custodyCorrupt && currentReadout && currentReadout.item) {
            bindManagedGunTooltip(currentInfo, pet, currentReadout.item, null,
                currentReadout.mode === '托管' ? '战宠托管位' : '战宠预设位', '');
        }

        if (!weapon && !state.custodyCorrupt) {
            // 候选浏览器 2026-08-23 起沉为 TeamShared.createCandidateBrowser（与佣兵装备托管共用）：
            // DOM 结构 / 兼容·背包双视图 / 单选确认 / 密度挂接 / 独立滚动区逐点保持；
            // scope 与选中 key 仍由本 controller 变量跨重建保持（onScopeChange/onSelectionChange 回写）。
            var browser = TeamShared.createCandidateBrowser({
                candidates: state.candidates || [],
                scope: _managedGunScope,
                selectedKey: _managedGunSelectedKey,
                scopeAriaLabel: '托管长枪候选范围',
                scopeChoices: [
                    { value: 'compatible', label: '兼容', ariaLabel: '只显示当前阶位可交付的长枪', eligibleOnly: true },
                    { value: 'backpack', label: '背包', ariaLabel: '显示背包中的全部长枪' }
                ],
                listAriaLabel: '可交付长枪候选',
                scrollRegion: 'managed-long-gun-candidates',
                commitLabel: '交付所选长枪',
                combatLockedReason: state.combatLocked ? '战斗地图中无法调整托管武器' : '',
                texts: {
                    unknownItem: '未知长枪',
                    noSelection: '未选择长枪',
                    pickHint: '从下方候选中选择一把长枪',
                    emptyScope: '当前范围没有候选',
                    emptyNone: '背包中暂无长枪。',
                    emptyFiltered: '当前阶位没有可交付长枪；切换到“背包”可查看锁定原因。',
                    eligible: '可交付',
                    selectFirst: '请先选择可交付长枪',
                    lockFallback: '该武器当前不可托管'
                },
                keyOf: managedGunCandidateKey,
                bitsOf: managedGunCandidateBits,
                lockTextOf: managedGunLockText,
                bindTip: function(row, candidate) {
                    bindManagedGunTooltip(row, findPetBySlot(_advanceSlot), candidate.item || {},
                        candidate.source, '背包候选',
                        candidate.eligible ? '' : managedGunLockText(candidate));
                },
                density: _density,
                onScopeChange: function(scope) { _managedGunScope = scope; },
                onSelectionChange: function(key) { _managedGunSelectedKey = key; },
                onCommit: function(candidate, btn) { onEquipManagedWeapon(pet, candidate, btn); }
            });
            section.appendChild(browser.root);
            _managedGunBrowser = browser;
        }

        var note = document.createElement('div');
        note.className = 'team-stat-sub team-managed-gun-note';
        note.textContent = '交付时冻结弹量、强化与插件；战宠换弹不消耗主角弹匣，取回时仍是交付时状态。';
        section.appendChild(note);
        return section;
    }

    function managedGunCandidateKey(candidate) {
        var source = candidate && candidate.source || {};
        return String(source.containerId || '') + ':' + String(source.slot) + ':'
            + String(source.expectedLease || '');
    }

    function managedGunCandidateBits(candidate) {
        var item = candidate.item || {};
        var bits = [];
        if (item.weaponType) bits.push(item.weaponType);
        if (candidate.requirementLevel > 0) bits.push('需求 Lv.' + candidate.requirementLevel);
        if ((item.enhancementLevel || 0) > 0) bits.push('强化 +' + item.enhancementLevel);
        if ((item.modSlotUsed || 0) > 0) bits.push('插件 ' + item.modSlotUsed);
        return bits;
    }

    function managedGunLockText(candidate) {
        if (candidate.lockReason === 'weapon_type_locked') return '初阶仅支持冲锋枪与突击步枪';
        if (candidate.lockReason === 'weapon_level_locked') {
            return '武器需求 Lv.' + (candidate.requirementLevel || '?')
                + '，当前可托管上限 Lv.' + (candidate.levelLimit || '?');
        }
        if (candidate.lockReason === 'not_long_gun') return '仅支持长枪';
        return '该武器当前不可托管';
    }

    function renderPromotions(pet, listEl) {
        var noun = meta().noun;
        var petDef = getPetLibDef(pet.petId);
        if (!petDef || !petDef.promotions || petDef.promotions.length === 0) {
            var empty = document.createElement('div');
            empty.className = 'team-promo-empty';
            empty.textContent = '该' + noun + '暂无进阶方案';
            listEl.appendChild(empty);
            return;
        }

        for (var i = 0; i < petDef.promotions.length; i++) {
            var schemeName = petDef.promotions[i];
            var scheme = (_snapshot && _snapshot.schemes) ? _snapshot.schemes[schemeName] : null;
            if (!scheme) continue;

            var status = (pet.schemeStatus && pet.schemeStatus[schemeName]) ? pet.schemeStatus[schemeName] : null;
            var isMaxed = status ? !!status.completed : false;
            var levelOk = status ? !status.locked : (pet.level >= (scheme.unlockLevel || 0));
            var repeatable = status ? !!status.repeatable : false;
            var purchased = status ? !!status.purchased : false;
            var freeToggle = repeatable && purchased;
            var canAfford = freeToggle || (_snapshot && _snapshot.gold >= (scheme.gold || 0)) || (scheme.gold || 0) === 0;

            var promoEl = document.createElement('div');
            promoEl.className = 'team-promo';
            if (isMaxed) promoEl.classList.add('team-promo-maxed');
            else if (!levelOk) promoEl.classList.add('team-promo-locked');

            var statusText = '';
            var actionNode = null;

            if (isMaxed) {
                statusText = '已完成';
                actionNode = button('已完成', 'team-promo-btn', null);
                actionNode.disabled = true;
                actionNode.title = '已完成全部进阶';
            } else if (!levelOk) {
                statusText = (status && status.lockReason === 'prereq') ? '需先完成前置方案' : ('需 Lv.' + (scheme.unlockLevel || 0) + ' 解锁');
                actionNode = button('未解锁', 'team-promo-btn', null);
                actionNode.disabled = true;
                actionNode.title = statusText;
            } else if (freeToggle) {
                var tk = status ? status.toggleKind : null;
                var perMap = (scheme.type === '开关' && scheme.gold > 0);
                if (tk === 'binary') {
                    var on = !!status.toggleOn;
                    if (on) promoEl.classList.add('team-promo-on');
                    statusText = on
                        ? (perMap ? ('运行中 · 每图消耗 ' + TeamShared.fmtMoney(scheme.gold) + ' 金') : '已启用')
                        : (perMap ? ('已关闭 · 开启后每图 ' + TeamShared.fmtMoney(scheme.gold) + ' 金') : '已停用');
                    actionNode = button('', 'team-toggle' + (on ? ' team-toggle-on' : ''), null);
                    actionNode.setAttribute('aria-pressed', on ? 'true' : 'false');
                    actionNode.setAttribute('aria-label', (on ? '关闭 ' : '开启 ') + schemeName);
                    actionNode.title = '点击' + (on ? '关闭' : '开启');
                    actionNode.innerHTML = '<span class="team-toggle-track"></span><span class="team-toggle-label">'
                        + (on ? '运行中' : '已关闭') + '</span>';
                    bindPromoAction(actionNode, schemeName);
                } else if (tk === 'cycle') {
                    statusText = '点击切换';
                    var wrap = document.createElement('span');
                    wrap.className = 'team-promo-cycle';
                    var valueChip = document.createElement('span');
                    valueChip.className = 'team-promo-value-chip';
                    valueChip.textContent = status.toggleValue || '';
                    wrap.appendChild(valueChip);
                    var cycleBtn = button('切换', 'team-promo-btn', null);
                    cycleBtn.setAttribute('aria-label', '切换 ' + schemeName);
                    bindPromoAction(cycleBtn, schemeName);
                    wrap.appendChild(cycleBtn);
                    actionNode = wrap;
                } else {
                    statusText = '可切换';
                    actionNode = button(scheme.buttonText || '执行', 'team-promo-btn', null);
                    bindPromoAction(actionNode, schemeName);
                }
            } else if (!canAfford && scheme.gold > 0) {
                promoEl.classList.add('team-promo-locked');
                statusText = '金币不足';
                actionNode = button(TeamShared.fmtMoney(scheme.gold) + '金 ' + (scheme.buttonText || '执行'), 'team-promo-btn', null);
                setActionBlocked(actionNode, '金币不足（需 ' + TeamShared.fmtMoney(scheme.gold) + '）');
                actionNode.addEventListener('click', function() { guardBlocked(this); });
            } else {
                statusText = scheme.gold > 0 ? TeamShared.fmtMoney(scheme.gold) + ' 金币' : '免费';
                actionNode = button(scheme.buttonText || '执行', 'team-promo-btn', null);
                bindPromoAction(actionNode, schemeName);
            }

            var info = document.createElement('div');
            info.className = 'team-promo-info';
            var nameEl = document.createElement('div');
            nameEl.className = 'team-promo-name';
            nameEl.textContent = schemeName;
            var desc = document.createElement('div');
            desc.className = 'team-promo-desc';
            desc.textContent = (status && status.desc) || scheme.desc || '';
            var cost = document.createElement('div');
            cost.className = 'team-promo-cost';
            cost.textContent = statusText;
            info.appendChild(nameEl);
            info.appendChild(desc);
            info.appendChild(cost);
            promoEl.appendChild(info);
            var actionBox = document.createElement('div');
            actionBox.className = 'team-promo-action';
            if (actionNode) actionBox.appendChild(actionNode);
            promoEl.appendChild(actionBox);
            listEl.appendChild(promoEl);
        }
    }

    function bindPromoAction(node, schemeName) {
        node.addEventListener('click', function() { onAdvance(schemeName, this, _advanceSlot); });
    }

    // ═══════════════════════════════════════════════════════════
    // 操作处理（协议与现役逐条一致；按钮 pending + blocked 可读原因）
    // ═══════════════════════════════════════════════════════════
    function onToggleDeploy(slotIndex, btn) {
        if (guardMutation()) return;
        var pet = findPetBySlot(slotIndex);
        if (!pet) return;
        beginOp(btn);
        sendPanelMsg('deploy', { slotIndex: slotIndex }, function(data) {
            if (finishMutationOp(btn, data)) return;
            if (data.success) {
                pet.deployed = data.deployed;
                // 出战/休息切换后立即失效旧 liveCombat，绝不复用上一次的实时数值冒充当前；
                // 新出战时主动请求 snapshot 读取已就绪场景实例（若尚未 flush 则展示 pending 并支持手动刷新）。
                pet.liveCombat = data.deployed
                    ? { status: 'pending', reason: 'initializing' }
                    : { status: 'not_deployed' };
                if (_snapshot) _snapshot.currentDeployCount = data.currentDeployCount;
                updateHeaderMetrics();
                reflowCardAfterMutation(slotIndex);
                // 选中候选卡时右栏招募门控也随操作后数据重算（卡内直操不影响选中态）
                if (_selectedSlot === slotIndex || _selectedSlot === CANDIDATE_SLOT) renderDetail();
                renderAdvance();
                TeamShared.toast(pet.deployed ? '已出战' : '已休息', 'success');
                if (data.deployed) requestSnapshot();
            } else {
                TeamShared.toast('操作失败：' + petErrorText(data, '切换出战状态未完成，请重试'), 'error', data && data.error ? { code: data.error, domain: 'pet' } : undefined);
            }
        });
    }

    function onRestoreStamina(slotIndex, btn) {
        if (guardMutation()) return;
        var pet = findPetBySlot(slotIndex);
        if (!pet) return;
        if (pet.stamina >= (pet.maxStamina || 200)) return;
        beginOp(btn);
        sendPanelMsg('restore_stamina', { slotIndex: slotIndex }, function(data) {
            if (finishMutationOp(btn, data)) return;
            if (data.success) {
                pet.stamina = data.stamina;
                if (_snapshot) _snapshot.gold = data.gold;
                updateHeaderMetrics();
                reflowCardAfterMutation(slotIndex);
                // 卡内直操扣金币后，选中候选卡时右栏招募门控的余额判断需重算
                if (_selectedSlot === slotIndex || _selectedSlot === CANDIDATE_SLOT) renderDetail();
                renderAdvance();
                TeamShared.toast('体力已恢复至 ' + data.stamina, 'success');
            } else {
                var msg = data.error === 'insufficient_gold' ? '金币不足，需要1000金币'
                    : data.error === 'stamina_full' ? '体力已满'
                    : data.error === 'in_combat' ? '战斗中无法恢复体力'
                    : petErrorText(data, '恢复失败，请重试');
                TeamShared.toast(msg, 'error', data && data.error ? { code: data.error, domain: 'pet' } : undefined);
            }
        });
    }

    function onLevelUp(btn, pet, targetLevel, cost) {
        if (guardMutation() || _awaitingPostWriteSnapshot) return;
        if (pet !== findPetBySlot(_advanceSlot) || !pet.levelUpToken) {
            requestSnapshot();
            return;
        }
        beginOp(btn);
        var req = {slotIndex:pet.slotIndex, targetLevel:targetLevel,
            levelQuote:{token:pet.levelUpToken, fromLevel:pet.level, toLevel:targetLevel, stoneCost:cost}};
        sendPanelMsg('level_up', req, function(data) {
            if (finishMutationOp(btn, data)) return;
            if (data.success) {
                _awaitingPostWriteSnapshot = true;
                if (_advanceActionBar && typeof Workbench !== 'undefined' && Workbench
                        && typeof Workbench.triggerMotionClass === 'function') {
                    Workbench.triggerMotionClass(_advanceActionBar, 'wb-commit-settled');
                }
                renderAdvance();
                requestSnapshot();   // 等级变化牵动门槛，需重拉
                var levelSuffix = data.refreshDeferred ? '；出战实体将在下次重建时更新等级' : '';
                var gained = Number(data.levelsGained) || 1;
                var lead = gained > 1
                    ? (meta().noun + '连升 ' + gained + ' 级（Lv.' + data.newLevel + '）！战宠灵石 -' + data.stoneCost)
                    : (meta().noun + '升级！战宠灵石 -' + data.stoneCost);
                TeamShared.toast(lead + levelSuffix, 'success');
            } else {
                var msg;
                if (data.error === 'stale_level_quote') {
                    msg = '战宠或强化费用已变化，请核对刷新后的报价。';
                    _awaitingPostWriteSnapshot = true;
                    renderAdvance();
                    requestSnapshot();
                } else if (data.error === 'level_maxed') msg = '已达等级上限';
                else if (data.error === 'insufficient_stones') msg = '战宠灵石不足，需要' + (data.cost || '?') + '个';
                else if (data.error === 'invalid_count' || data.error === 'invalid_target_level') msg = '目标等级超出范围';
                else if (data.error === 'in_combat') msg = '战斗中无法升级';
                else msg = petErrorText(data, '升级失败，请重试');
                TeamShared.toast(msg, 'error', data && data.error ? { code: data.error, domain: 'pet' } : undefined);
            }
        });
    }

    function onEquipManagedWeapon(pet, candidate, btn) {
        if (guardMutation()) return;
        beginOp(btn);
        sendPanelMsg('equip_weapon', {
            slotIndex: pet.slotIndex,
            source: candidate.source
        }, function(data) {
            if (finishMutationOp(btn, data)) return;
            if (data.success) {
                var suffix = data.refreshDeferred ? '；出战实体将在下次重建时生效' : '';
                TeamShared.toast('武器已交付，弹量、强化与插件已冻结' + suffix, 'success');
            } else {
                TeamShared.toast('交付失败：' + managedGunErrorText(data), 'error', data && data.error ? { code: data.error, domain: 'pet' } : undefined);
            }
            // 成功会改变所有背包 lease；失败也可能由 stale_state 引起，统一重拉权威快照。
            requestSnapshot();
        });
    }

    function onWithdrawManagedWeapon(pet, btn) {
        if (guardMutation()) return;
        beginOp(btn);
        sendPanelMsg('withdraw_weapon', { slotIndex: pet.slotIndex }, function(data) {
            if (finishMutationOp(btn, data)) return;
            if (data.success) {
                var suffix = data.refreshDeferred ? '；出战实体将在下次重建时切回预设武器' : '';
                TeamShared.toast('托管武器已按交付状态放回背包' + suffix, 'success');
            } else {
                TeamShared.toast('取回失败：' + managedGunErrorText(data), 'error', data && data.error ? { code: data.error, domain: 'pet' } : undefined);
            }
            requestSnapshot();
        });
    }

    function isSafePlayerReason(value) {
        if (typeof value !== 'string' || !value.trim()) return false;
        if (!/[\u3400-\u9fff]/.test(value)) return false;
        if (typeof PlayerCopy !== 'undefined' && PlayerCopy && PlayerCopy.lint(value).length > 0) return false;
        return true;
    }

    function petErrorText(data, fallback) {
        var reason = data && data.reason;
        if (isSafePlayerReason(reason)) return reason;
        var code = String((data && data.error) || (typeof data === 'string' ? data : '') || '');
        var map = {
            invalid_pet_id: '目标信息已失效，请刷新后重试',
            pet_not_found: '找不到该目标，请刷新后重试',
            invalid_slot: '目标栏位已变化，请刷新后重试',
            invalid_pet: '目标状态已变化，请刷新后重试',
            empty_slot: '该栏位已为空',
            slots_full: '栏位已满，请先扩充或清理栏位',
            already_owned: '已经拥有该目标',
            insufficient_gold: '金币不足',
            insufficient_kpoint: 'K 点不足',
            level_locked: '等级不足',
            task_locked: '主线进度尚未满足条件',
            deploy_limit_reached: '出战名额已满，请先让其他成员休息',
            stamina_depleted: '体力不足，请先恢复体力',
            cannot_deploy_in_combat: '战斗中无法调整出战状态',
            deploy_failed: '切换出战状态未完成，请重试',
            invalid_scheme: '进阶方案不可用，请刷新后重试',
            scheme_not_found: '找不到该进阶方案',
            scheme_not_allowed: '当前不支持该进阶方案',
            already_completed: '已完成该进阶',
            condition_failed: '尚未满足进阶条件',
            max_slots_reached: '已达最大栏位数',
            stamina_full: '体力已满',
            in_combat: '战斗中无法执行此操作',
            level_maxed: '已达等级上限',
            insufficient_stones: '战宠灵石不足',
            npc_gone: 'NPC 已离开，招募取消',
            disconnected: '连接已断开',
            timeout: '游戏响应超时，还不确定操作是否完成；正在重新核对，不会重复扣费',
            client_timeout: '等待游戏响应超时，还不确定操作是否完成；正在重新核对，不会重复扣费',
            delivery_unknown: '还不确定操作是否完成，正在重新核对；不会重复扣费'
        };
        if (Object.prototype.hasOwnProperty.call(map, code)) return map[code];
        var fb = fallback || '操作未完成，请重试';
        if (typeof PlayerCopy !== 'undefined' && PlayerCopy && PlayerCopy.isKnown(code)) {
            return PlayerCopy.text(code, { domain: 'pet', fallback: fb });
        }
        return fb;
    }

    function managedGunErrorText(data) {
        var code = String(data && data.error || '');
        var map = {
            combat_locked: '战斗地图中无法调整武器',
            inventory_full: '背包没有空位',
            stale_state: '背包状态已变化，请重试',
            weapon_already_managed: '请先取回当前托管武器',
            no_managed_weapon: '当前没有托管武器',
            weapon_type_locked: '当前阶位尚未开放该枪种',
            weapon_level_locked: '武器需求等级超过当前上限',
            not_long_gun: '只能交付长枪',
            invalid_weapon: '武器状态无法保存，请重试',
            custody_corrupt: '托管武器数据异常，已暂停修改',
            inventory_unavailable: '背包尚未就绪',
            commit_failed: '装备变更未完成，原有武器保持不变',
            rollback_failed: '装备恢复异常，已暂停修改，请保留存档并反馈',
            busy: '上一项武器操作尚未结束',
            timeout: '游戏响应超时，还不确定操作是否完成；正在重新核对，物品不会丢失',
            delivery_unknown: '还不确定操作是否完成，正在重新核对；物品不会丢失',
            client_timeout: '等待游戏响应超时，还不确定操作是否完成；正在重新核对，物品不会丢失'
        };
        if (Object.prototype.hasOwnProperty.call(map, code)) return map[code];
        return petErrorText(data, '操作未完成，请重试');
    }

    function confirmDelete(pet) {
        if (guardMutation()) return;
        if (!_shell) return;
        var xpNeeded = pet.xpNeeded || 0;
        var refund = Math.floor(Math.sqrt(pet.level) * 0.8 * xpNeeded / 10000);
        if (isNaN(refund) || refund < 0) refund = 0;
        var managed = pet.managedLongGun;
        var weaponName = managed && managed.weapon
            ? (managed.weapon.displayName || managed.weapon.name || '托管武器') : '';
        var deleteDetail = '返还战宠灵石：' + refund + ' 个';
        if (weaponName) {
            deleteDetail += '；先将“' + weaponName + '”原样放回背包。背包无空位时不会删除。';
        }
        _shell.openModal({
            kind: 'confirm',
            kicker: meta().noun + '培养',
            title: '确认删除',
            message: '确认永久删除 ' + pet.name + '（Lv.' + pet.level + '）吗？此操作不可撤销。',
            detail: deleteDetail,
            actions: [
                { id: 'cancel', label: '取消', audioCue: 'back' },
                { id: 'confirm', label: '确认删除', primary: true, danger: true, audioCue: 'destructive',
                    onSelect: function() { doDelete(pet.slotIndex); } }
            ]
        });
    }

    function doDelete(slotIndex) {
        if (guardMutation()) return;
        beginOp(null);
        sendPanelMsg('delete', { slotIndex: slotIndex }, function(data) {
            if (finishMutationOp(null, data)) return;
            if (data.success) {
                var refundText = data.stoneRefund > 0 ? '，返还战宠灵石 ' + data.stoneRefund + ' 个' : '';
                var deleteSuffix = data.refreshDeferred ? '；被删除战宠的场景残影将在下次换场时清理' : '';
                if (_advancePage && _advancePage.isActive()) _advancePage.close('deleted');
                _selectedSlot = -1;
                TeamShared.toast('已删除' + meta().noun + refundText + deleteSuffix, 'success');
                requestSnapshot();
            } else {
                TeamShared.toast('删除失败：' + managedGunErrorText(data), 'error', data && data.error ? { code: data.error, domain: 'pet' } : undefined);
                if (data.weaponReturned) requestSnapshot();
            }
        });
    }

    // slotIndex 省略时取培养页当前宠；右栏快捷开关显式传选中 slot
    function onAdvance(schemeName, btn, slotIndex, okMsg) {
        if (guardMutation()) return;
        var slot = (slotIndex != null) ? slotIndex : _advanceSlot;
        var pet = findPetBySlot(slot);
        if (!pet) return;
        beginOp(btn);
        sendPanelMsg('advance', { slotIndex: pet.slotIndex, scheme: schemeName }, function(data) {
            if (finishMutationOp(btn, data)) return;
            if (data.success) {
                if (_snapshot) { _snapshot.gold = data.gold; _snapshot.kpoint = data.kpoint; }
                updateHeaderMetrics();
                requestSnapshot();
                var advanceSuffix = data.refreshDeferred ? '；出战实体将在下次重建时更新进阶属性' : '';
                TeamShared.toast((okMsg || '进阶成功！') + advanceSuffix, 'success');
            } else {
                TeamShared.toast('进阶失败：' + petErrorText(data, '进阶未完成，请重试'), 'error', data && data.error ? { code: data.error, domain: 'pet' } : undefined);
            }
        });
    }

    // 世界内招募（NPC 处，旧 Symbol 2035 宠物分支的 web 等价）：world_adopt 走 pets 通道，
    // AS2 用 _pendingHireNpc 读权威、扣费、写 宠物信息、加载宠物 + 删 NPC。回 hired:true → 关面板。
    function onWorldAdopt(btn) {
        if (_selectedSlot !== CANDIDATE_SLOT || !_hireCandidate || guardMutation()) return;
        beginOp(btn);
        sendPanelMsg('world_adopt', {}, function(data) {
            if (finishMutationOp(btn, data)) return;
            if (data && data.success && data.hired) {
                if (data.refreshDeferred) {
                    TeamShared.toast('招募已完成；场景战宠将在下次换场时同步', 'success');
                }
                // 所有权已经提交；即使场景投影延后也不重放招募，关面板交还 Flash。
                requestClose();
                return;
            }
            var err = String((data && data.error) || '');
            var adoptMap = {
                insufficient_gold: '金币不足',
                slots_full: '战宠栏位已满，请先删除部分战宠',
                npc_gone: 'NPC 已离开，招募取消',
                disconnected: '连接已断开'
            };
            var msg = Object.prototype.hasOwnProperty.call(adoptMap, err)
                ? adoptMap[err]
                : ('招募失败：' + petErrorText(data, '招募未完成，请重试'));
            TeamShared.toast(msg, 'error', err ? { code: err, domain: 'pet' } : undefined);
        });
    }

    function onExpandSlot(btn) {
        if (guardMutation()) return;
        if (_snapshot && (_snapshot.gold || 0) < 50000) {
            cue('illegal');
            TeamShared.toast('金币不足，扩充共用栏位需要 50,000 金币', 'warning', { silent: true });
            return;
        }
        if (!_shell) { doExpandSlot(btn); return; }
        var curCount = _pets ? _pets.length : 0;
        var curMax = _snapshot ? (_snapshot.maxSlots || 0) : 0;
        var gold = _snapshot ? (_snapshot.gold || 0) : 0;
        _shell.openModal({
            kind: 'confirm',
            kicker: '共用栏位扩容',
            title: '确认扩充栏位',
            message: '将花费 50,000 金币扩充 1 个共用栏位。',
            detail: '伙伴 / 战宠 / 机械共享同一总栏位上限（当前 ' + curCount + '/' + curMax + '，余额 ' + TeamShared.fmtMoney(gold) + ' 金币）。',
            actions: [
                { id: 'cancel', label: '取消', audioCue: 'back' },
                { id: 'confirm', label: '确认扩容', primary: true, audioCue: 'activate',
                    onSelect: function() { doExpandSlot(btn); } }
            ]
        });
    }

    function doExpandSlot(btn) {
        if (guardMutation()) return;
        beginOp(btn);
        sendPanelMsg('expand_slot', null, function(data) {
            if (finishMutationOp(btn, data)) return;
            if (data.success) {
                if (_snapshot) { _snapshot.gold = data.gold; _snapshot.maxSlots = data.maxSlots; }
                updateHeaderMetrics();
                renderRosterGrid();
                renderDetail();   // 扩容解除「栏位已满」blocked：右栏（含候选招募门控）同步重渲
                TeamShared.toast('共用栏位已扩充至 ' + data.maxSlots, 'success');
            } else {
                var msg = '扩充失败，请重试';
                if (data.error === 'max_slots_reached') msg = '已达最大格子数（' + (data.maxSlots || '') + '）';
                else if (data.error === 'insufficient_gold' || data.error === '金币不足') msg = '金币不足，无法开格子';
                else if (data.error) msg = '扩充失败：' + petErrorText(data, '扩充未完成，请重试');
                TeamShared.toast(msg, 'error', data.error ? { code: data.error, domain: 'pet' } : undefined);
            }
        });
    }

    // 操作锁 + 按钮 pending（TeamShared.setPending 投影）；
    // busy 期间壳根挂 data-team-busy（旧版 .pet-busy 指针锁的 workbench 等价，供皮肤层投影）
    function beginOp(btn) {
        _busy = true;
        _pendingFocusedBtn = (btn && typeof document !== 'undefined' && document.activeElement === btn) ? btn : null;
        if (btn) TeamShared.setPending(btn, true);
        if (_shell) {
            _shell.getRoot().setAttribute('data-team-busy', 'true');
            _shell.setStatus('处理中', Workbench.WorkbenchState.PENDING);
        }
    }
    function endOp(btn) {
        _busy = false;
        var restoreBtn = (_pendingFocusedBtn && _pendingFocusedBtn === btn) ? _pendingFocusedBtn : null;
        _pendingFocusedBtn = null;
        if (btn) TeamShared.setPending(btn, false);
        if (restoreBtn && typeof document !== 'undefined' && !restoreBtn.disabled && !restoreBtn.hidden
                && document.contains(restoreBtn)) {
            var curActive = document.activeElement;
            if (!curActive || curActive === document.body || curActive === document.documentElement
                    || (_advancePage && _advancePage.root && curActive === _advancePage.root)) {
                try { restoreBtn.focus({ preventScroll: true }); } catch (_) { restoreBtn.focus(); }
            }
        }
        if (_shell) {
            _shell.getRoot().removeAttribute('data-team-busy');
            if (_reconcileRequired) {
                projectReconcileState();
                return;
            }
            if (!_loadError) {
                _shell.setStatus(_snapshot ? '就绪' : '读取中',
                    _snapshot ? Workbench.WorkbenchState.READY : Workbench.WorkbenchState.LOADING);
            }
        }
    }

    function finishMutationOp(btn, data) {
        endOp(btn);
        if (!data || data.petReconcileRequired !== true) return false;
        if (_commitBar && _view === 'store') {
            _commitBar.update({ busy: false, state: 'error',
                status: '还不确定上次领养是否完成，暂不可操作，正在重新核对' });
        }
        projectReconcileState();
        return true;
    }

    function guardMutation() {
        if (guardBusy()) return true;
        if (!_reconcileRequired) return false;
        projectReconcileState();
        TeamShared.toast('正在确认上次操作结果，请稍候再试。', 'warning');
        return true;
    }

    // busy 守卫反馈（设计 §4：操作锁期间的用户动作不允许可点外观 + silent no-op）：
    // 所有用户动作处理器入口统一走本守卫给壳级可读状态；纯内部程序化路径仍直接判 _busy 静默返回
    function guardBusy() {
        if (!_busy) return false;
        if (_shell) _shell.setStatus('操作进行中，请稍候…', Workbench.WorkbenchState.PENDING);
        return true;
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

    function iconFrame(src, portraitOptions) {
        var icon = document.createElement('div');
        icon.className = 'team-entity-icon';
        var img = document.createElement('img');
        icon.appendChild(img);
        portraitOptions = portraitOptions || {};
        portraitOptions.legacyUrl = src;
        EnemyPortraits.mount(icon, img, portraitOptions);
        return icon;
    }

    // L 角标框挂载点（战术军械皮肤签名；纯装饰由 CSS 绘制，aria 隐藏、pointer-events:none）
    function cardFrame() {
        var frame = document.createElement('span');
        frame.className = 'team-card-frame';
        frame.setAttribute('aria-hidden', 'true');
        return frame;
    }

    function detailHead(name, sub, iconSrc, chips, portraitOptions) {
        var head = document.createElement('div');
        head.className = 'team-detail-head';
        var portrait = document.createElement('div');
        portrait.className = 'team-portrait';
        var img = document.createElement('img');
        portrait.appendChild(img);
        portraitOptions = portraitOptions || {};
        portraitOptions.legacyUrl = iconSrc;
        EnemyPortraits.mount(portrait, img, portraitOptions);
        head.appendChild(portrait);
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

    function statusChips(pet) {
        var chips = [];
        var state = document.createElement('span');
        state.className = 'team-detail-chip' + (pet.deployed ? ' team-chip-deployed' : '');
        state.textContent = pet.deployed ? '出战中' : '休息中';
        chips.push(state);
        if (pet.stamina <= 0) {
            var exhausted = document.createElement('span');
            exhausted.className = 'team-detail-chip team-chip-danger';
            exhausted.textContent = '体力耗尽';
            chips.push(exhausted);
        }
        return chips;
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

    function meterRow(label, tone, ratioValue, valueText) {
        var row = document.createElement('div');
        row.className = 'team-meter-row';
        var lab = document.createElement('span');
        lab.className = 'team-meter-label';
        lab.textContent = label;
        row.appendChild(lab);
        row.appendChild(meterNode(tone, ratioValue));
        var val = document.createElement('span');
        val.className = 'team-meter-val';
        val.textContent = valueText;
        row.appendChild(val);
        return row;
    }

    // Phase J 卡内 meter 行（pet full 卡；旧版分段仪表「标签 + 数值」语言回升）：
    // 与详情页 meterRow 同构——label（10px muted）+ track（卡内 8px）+ 右对齐数值
    // （chip 角色词类名走 9px 字号豁免，tabular-nums 等宽数字）；
    // 列轨由 .team-card-meter-row 自适应（卡宽比详情面窄，不用 34/1fr/64 固定轨）
    function cardMeterRow(label, tone, ratioValue, valueText) {
        var row = document.createElement('div');
        row.className = 'team-card-meter-row';
        var lab = document.createElement('span');
        lab.className = 'team-card-meter-label';
        lab.textContent = label;
        row.appendChild(lab);
        row.appendChild(meterNode(tone, ratioValue));
        var val = document.createElement('span');
        val.className = 'team-card-meter-chip';
        val.textContent = valueText;
        row.appendChild(val);
        return row;
    }

    function isFiniteNum(v) {
        return typeof v === 'number' && isFinite(v);
    }

    function formatLiveSpeed(state) {
        if (!state || !isFiniteNum(state.speed) || state.speed < 0) return '--';
        return state.speed.toFixed(1) + ' ' + (state.speedUnit || 'm/s');
    }

    // 统一归一化 AS2 liveCombat 只读投影：仅接受已出战且全字段有限的 ready 读数；
    // 未出战/刷新中/不可用绝不回退旧 live 值或伪精确 combat 插值表。
    function resolveLiveCombat(pet) {
        if (!pet || !pet.deployed) {
            return { status: 'not_deployed', reason: 'not_deployed' };
        }
        var lc = pet.liveCombat;
        if (!lc || typeof lc !== 'object') {
            return { status: 'unavailable', reason: 'missing_projection' };
        }
        if (lc.status === 'ready'
                && isFiniteNum(lc.hp) && lc.hp >= 0
                && isFiniteNum(lc.maxHp) && lc.maxHp > 0
                && isFiniteNum(lc.unarmedAttack)
                && isFiniteNum(lc.defense)
                && isFiniteNum(lc.speed) && lc.speed >= 0) {
            return {
                status: 'ready',
                hp: Math.floor(lc.hp),
                maxHp: Math.floor(lc.maxHp),
                unarmedAttack: Math.floor(lc.unarmedAttack),
                defense: Math.floor(lc.defense),
                speed: lc.speed,
                speedUnit: lc.speedUnit || 'm/s'
            };
        }
        if (lc.status === 'not_deployed') {
            return { status: 'not_deployed', reason: 'not_deployed' };
        }
        if (lc.status === 'pending') {
            return { status: 'pending', reason: lc.reason || 'initializing' };
        }
        return { status: 'unavailable', reason: lc.reason || 'unavailable' };
    }

    function liveCombatRows(state) {
        return [
            { key: 'hp',            label: '当前 HP',   value: state.hp.toLocaleString() },
            { key: 'maxHp',         label: '最大 HP',   value: state.maxHp.toLocaleString() },
            { key: 'unarmedAttack', label: '空手攻击力', value: state.unarmedAttack.toLocaleString() },
            { key: 'defense',       label: '最终防御力', value: state.defense.toLocaleString() },
            { key: 'speed',         label: '移动速度',   value: formatLiveSpeed(state) }
        ];
    }

    function liveCombatStatusCopy(state) {
        if (state.status === 'not_deployed') {
            return {
                title: '未出战 · 暂无实时属性',
                detail: '出战并加载完成后将读取当前出战实体的真实 HP、空手攻击力、防御力与速度。',
                canRefresh: false
            };
        }
        if (state.status === 'pending') {
            if (state.reason === 'refresh_deferred') {
                return {
                    title: '属性待刷新',
                    detail: '最新升级/进阶/装备变更尚未同步到出战实体，下次重建或换图后更新。',
                    canRefresh: true
                };
            }
            return {
                title: '正在刷新实时属性',
                detail: '出战实体正在初始化，可稍候点击刷新读取最终属性。',
                canRefresh: true
            };
        }
        return {
            title: '暂无实时属性',
            detail: '当前场景未找到已就绪的出战实体（可能尚未生成、已退场或本场景限制同行）。',
            canRefresh: true
        };
    }

    function buildLiveCombatPlaceholder(state, compact) {
        var copy = liveCombatStatusCopy(state);
        var box = document.createElement('div');
        box.className = 'team-combat-state' + (compact ? ' team-combat-state-compact' : '');
        box.setAttribute('data-live-status', state.status);
        if (state.reason) box.setAttribute('data-live-reason', state.reason);

        var head = document.createElement('div');
        head.className = 'team-combat-state-head';
        var title = document.createElement('span');
        title.className = 'team-combat-state-title';
        title.textContent = copy.title;
        head.appendChild(title);
        if (copy.canRefresh) {
            var refreshBtn = button('刷新', 'team-pane-btn team-combat-refresh', function() {
                if (guardBusy()) return;
                requestSnapshot();
            });
            refreshBtn.setAttribute('aria-label', '刷新当前实时属性');
            head.appendChild(refreshBtn);
        }
        box.appendChild(head);

        var detail = document.createElement('div');
        detail.className = 'team-combat-state-detail';
        detail.textContent = copy.detail;
        box.appendChild(detail);
        return box;
    }

    function combatSummary(pet) {
        var state = resolveLiveCombat(pet);
        if (state.status !== 'ready') {
            return buildLiveCombatPlaceholder(state, true);
        }
        var rows = liveCombatRows(state);
        var grid = document.createElement('div');
        grid.className = 'team-combat-summary';
        grid.setAttribute('data-live-status', 'ready');
        for (var i = 0; i < rows.length; i++) {
            var cell = document.createElement('div');
            cell.className = 'team-combat-cell';
            cell.setAttribute('data-stat-key', rows[i].key);
            var lab = document.createElement('span');
            lab.className = 'team-combat-label';
            lab.textContent = rows[i].label;
            var val = document.createElement('span');
            val.className = 'team-combat-value';
            val.textContent = rows[i].value;
            cell.appendChild(lab);
            cell.appendChild(val);
            grid.appendChild(cell);
        }
        return grid;
    }

    function advanceSection(title) {
        var sec = document.createElement('section');
        sec.className = 'team-advance-section';
        var h = document.createElement('h3');
        h.className = 'team-advance-section-title';
        h.textContent = title;
        sec.appendChild(h);
        return sec;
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
    function findPetBySlot(slot) {
        if (slot < 0) return null;
        for (var i = 0; i < _pets.length; i++) { if (_pets[i].slotIndex === slot) return _pets[i]; }
        return null;
    }
    function findPetIndexBySlot(slot) {
        if (slot < 0) return -1;
        for (var i = 0; i < _pets.length; i++) { if (_pets[i].slotIndex === slot) return i; }
        return -1;
    }
    function findStoreItem(petId) {
        if (petId == null) return null;
        for (var i = 0; i < _storeData.length; i++) { if (_storeData[i].petId === petId) return _storeData[i]; }
        return null;
    }
    function hasPet(petId) {
        for (var i = 0; i < _pets.length; i++) { if (_pets[i].petId === petId) return true; }
        return false;
    }
    function getPetLibDef(petId) {
        if (!_petLib) return null;
        for (var i = 0; i < _petLib.length; i++) { if (_petLib[i].id === petId) return _petLib[i]; }
        return null;
    }
    function portraitContext(item, extra) {
        item = item || {};
        var def = getPetLibDef(item.petId);
        var context = {
            consumer: 'team',
            portraitRef: item.portraitRef || item.identifier || (def && (def.portraitRef || def.identifier)),
            identifier: item.identifier || (def && def.identifier),
            portraitVariant: item.portraitVariant || null,
            schemeStatus: item.schemeStatus || null
        };
        if (extra) {
            for (var key in extra) {
                if (extra.hasOwnProperty(key)) context[key] = extra[key];
            }
        }
        return context;
    }
    function rosterTypeForPet(petId) {
        var def = getPetLibDef(petId);
        return def && def.rosterType ? def.rosterType : 'pet';
    }

    function ratioOf(cur, max) {
        cur = Number(cur) || 0; max = Number(max) || 0;
        if (max <= 0) return 0;
        var p = cur / max;
        return p < 0 ? 0 : (p > 1 ? 1 : p);
    }
    function staminaTone(stamina) {
        if (stamina <= 0) return 'depleted';
        if (stamina <= 5) return 'low';
        return 'stamina';
    }
    function isMaxLevel(pet) {
        var levelLimit = _snapshot ? (_snapshot.levelLimit || 100) : 100;
        return pet.level >= levelLimit;
    }
    // I3 徽标拆分：状态字牌（左上：出战中 / 体力耗尽 danger，两字牌可共存不互斥）与
    // 满级金角标（右上 data-badge-kind=max）独立投影；满级出战卡两徽标成对同线不互挡。
    // 蓝底 MAX 字牌保持退役（H2-1），满级视觉仍与 compact 金框/金数字角标同源
    function statusBadge(pet) {
        var badges = [];
        if (pet.deployed) badges.push(buildStatusBadge('出战中', ''));
        if (pet.stamina <= 0) badges.push(buildStatusBadge('体力耗尽', 'danger'));
        return badges;
    }
    function buildStatusBadge(text, tone) {
        var badge = document.createElement('span');
        badge.className = 'team-entity-badge';
        if (tone) badge.setAttribute('data-tone', tone);
        badge.textContent = text;
        return badge;
    }
    function maxBadge(pet) {
        if (!isMaxLevel(pet)) return null;
        var badge = document.createElement('span');
        badge.className = 'team-entity-badge';
        badge.setAttribute('data-badge-kind', 'max');
        badge.textContent = 'MAX';
        return badge;
    }
    // G2 compact 等级角标（对齐物品格数量角标语言）：纯数字文本 + aria-label 完整「等级 N」
    function levelBadge(level) {
        var badge = document.createElement('span');
        badge.className = 'team-entity-lv-badge';
        badge.textContent = String(level);
        badge.setAttribute('aria-label', '等级 ' + level);
        return badge;
    }
    function cardLabel(pet) {
        var gun = managedGunReadout(pet);
        return pet.name + '，Lv.' + pet.level
            + (pet.deployed ? '，出战中' : '')
            + (pet.stamina <= 0 ? '，体力耗尽' : '')
            + (gun ? '，托管长枪' + gun.mode + '，' + gun.name : '');
    }
    function cardTipText(pet) {
        var maxSt = pet.maxStamina || 200;
        var xpText = isMaxLevel(pet) ? 'MAX' : (Math.round(ratioOf(pet.xp, pet.xpNeeded) * 100) + '%');
        var gun = managedGunReadout(pet);
        return pet.name + ' · Lv.' + pet.level
            + ' · 体力 ' + pet.stamina + '/' + maxSt
            + ' · 经验 ' + xpText
            + (pet.deployed ? ' · 出战中' : ' · 休息中')
            + (pet.stamina <= 0 ? ' · 体力耗尽' : '')
            + (gun ? ' · 托管长枪 ' + gun.mode + ' · ' + gun.name : '');
    }

    function effectivePrice(item) {
        if (_snapshot && _snapshot.priceOverrides && _snapshot.priceOverrides[item.petId] != null) {
            return _snapshot.priceOverrides[item.petId];
        }
        return item.price || 0;
    }
    function priceText(item) {
        var effPrice = effectivePrice(item);
        var text = '';
        if (effPrice > 0) text += TeamShared.fmtMoney(effPrice) + ' 金';
        if ((item.kprice || 0) > 0) { if (text) text += ' / '; text += TeamShared.fmtMoney(item.kprice) + ' K'; }
        if (!text) text = '免费';
        return text;
    }
    function isMainlineLocked(item) {
        return !!(item && item.unlockTask > 0 && _snapshot
            && item.unlockTask > (_snapshot.playerTask || 0));
    }
    // 领养门控（展示层复算；权威裁决仍在 AS2）：'' 可领养，否则可读原因
    function adoptGate(item) {
        var effPrice = effectivePrice(item);
        if (!_snapshot) return '数据未就绪';
        if (item.unlockTask > 0 && item.unlockTask > (_snapshot.playerTask || 0)) return '需主线 ' + item.unlockTask;
        if (item.unlockLevel > (_snapshot.playerLevel || 0)) return '需 Lv.' + item.unlockLevel;
        if (item.unique && hasPet(item.petId)) return '已拥有';
        if (_pets.length >= (_snapshot.maxSlots || 0)) return meta().noun + '栏已满';
        if (effPrice > 0 && (_snapshot.gold || 0) < effPrice) return '金币不足';
        if ((item.kprice || 0) > 0 && (_snapshot.kpoint || 0) < item.kprice) return 'K点不足';
        return '';
    }

    // ═══════════════════════════════════════════════════════════
    // 导出
    // ═══════════════════════════════════════════════════════════
    function switchRoster(rosterType, hireCandidate) {
        if (guardBusy()) return false;
        if (!ROSTER_META[rosterType]) rosterType = 'partner';
        if (_advancePage && _advancePage.isActive()) _advancePage.close('roster-switch');
        if (_view === 'store') {
            backToRoster();
            _storeCategoryIdx = 0;
            _storeData = [];
            _storeCategories = [];
            _adoptPetId = null;
            _commitError = null;
        }
        _rosterType = rosterType;
        _searchQuery = '';
        if (_searchInput) _searchInput.value = '';
        _adoptListSeq++;
        _awaitingPostWriteSnapshot = false;
        _hireCandidate = hireCandidate || null;
        var noun = meta().noun;
        if (_searchInput) _searchInput.setAttribute('aria-label', '按名称搜索' + noun + '名册');
        if (_shell && _shell.getRoot) {
            var root = _shell.getRoot();
            root.setAttribute('data-team-roster', _rosterType);
            var flowEl = root.querySelector('.workbench-flow-label');
            if (flowEl) flowEl.textContent = noun;
        }
        if (_densityToggle) _densityToggle.setAttribute('aria-label', noun + '卡片布局');
        if (_adoptEntryBtn) {
            _adoptEntryBtn.textContent = '＋ 领养' + noun;
            _adoptEntryBtn.setAttribute('aria-label', '打开领养' + noun + '目录');
        }
        if (_gridEl) _gridEl.setAttribute('aria-label', noun + '名册');
        if (_storeBackBtn) _storeBackBtn.setAttribute('aria-label', '返回' + noun + '名册');
        if (_storeGridEl) _storeGridEl.setAttribute('aria-label', '领养' + noun + '目录');
        if (_helpAction) _helpAction.update(helpSpec());
        _selectedSlot = _hireCandidate ? CANDIDATE_SLOT : defaultSelectSlot();
        _selectionClearedByFilter = false;
        updateHeaderMetrics();
        renderRosterGrid();
        renderDetail();
        return true;
    }

    function resetToList() {
        if (_advancePage && _advancePage.isActive()) _advancePage.close('reset');
        backToRoster();
    }

    // 测试 / 调试用
    if (typeof window !== 'undefined') {
        window.PetPanel = {
            getState: function() {
                return {
                    view: _view,
                    rosterType: _rosterType,
                    pets: _pets.length,
                    selected: _selectedSlot,
                    busy: _busy,
                    reconcileRequired: _reconcileRequired,
                    reconcileEpoch: _reconcileEpoch,
                    reconcileOriginInstanceId: _reconcileOriginInstanceId,
                    panelInstanceId: _panelInstanceId,
                    sort: _sortMode,
                    filter: _filterMode
                };
            }
        };
    }
    function consumeEscape() {
        if (_shell && typeof _shell.hasModal === 'function' && _shell.hasModal()) {
            _shell.closeModal('escape');
            return true;
        }
        if (_sortDropdown && typeof _sortDropdown.consumeEscape === 'function' && _sortDropdown.consumeEscape()) return true;
        if (_filterDropdown && typeof _filterDropdown.consumeEscape === 'function' && _filterDropdown.consumeEscape()) return true;
        if (_searchQuery) {
            _searchQuery = '';
            if (_searchInput) _searchInput.value = '';
            renderRosterGrid();
            return true;
        }
        if (_helpAction && typeof _helpAction.isOpen === 'function' && _helpAction.isOpen()
                && typeof _helpAction.close === 'function') {
            _helpAction.close();
            return true;
        }
        if (_advancePage && _advancePage.isActive()) {
            if (guardBusy()) return true;
            _advancePage.close('escape');
            return true;
        }
        if (_view === 'store') {
            if (guardBusy()) return true;
            backToRoster();
            return true;
        }
        return false;
    }

    window.PetTeamController = {
        create: createDOM,
        onOpen: onOpen,
        onClose: onClose,
        switchRoster: switchRoster,
        requestClose: requestClose,
        consumeEscape: consumeEscape,
        resetToList: resetToList,
        isBusy: function() { return _busy; }
    };
})();
