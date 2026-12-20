(function() {
    'use strict';

    // ═══════════════════════════════════════════════════════════
    // 任务面板 — 现代化升级版 (2026-06-08)
    //   · 五类筛选（主线/支线/副本/情报/其他）+ 卡片/列表双视图 + 排序 + 计数
    //   · 富物品 tooltip（hover 委托 + 缓存退避，后端 tasksTooltip 未就绪时优雅降级）
    //   · 入场/完成态动效（详见 css/task_panel.css）
    //   · detail 缓存 + 骨架屏 + 双 tab 头（事件日志占位）
    // 数据契约（AS2 TaskPanelService 透传，只读）：
    //   snapshot → { success, tasks:[{taskId,title,type,npcName,satisfied}] }
    //   detail(index) → { success, taskData:{taskId,type,title,description,
    //                     stageReq{name,difficulty}|null, itemReqs[{name,count,kind,icon}],
    //                     npcName, rewards[{name,count,icon}]} }
    //   tooltip(itemName) → { success, introHTML, descHTML, itemType, displayname, iconName? }
    //   detail 额外回 finishRemote:Boolean（可否面板远程交付）、finishNavigable:Boolean（可否一键前往NPC）
    //   finishTask(taskId) → { success, tasks:[...], error? }   写操作·交付（taskId 主键解析）
    //   deleteTask(taskId) → { success, tasks:[...], error? }   写操作·放弃（主线拒绝）
    //   navigateFinish(taskId) → { success, closePanel, error? } 前往交付（复用地图跳转，成功后关面板）
    //     · 写操作一律传 taskId（稳定主键），不传 index——AS2 splice 后 index 会偏移
    //     · 回包附带刷新后的 tasks 概要，前端走 applyWriteSnapshot 原子重渲
    //     · 远程交付门控：仅 finishRemote 任务可面板直接交付；否则按钮显示「前往NPC交付」，
    //       AS2 对非远程任务回 requires_npc（服务端硬门控）
    // ═══════════════════════════════════════════════════════════

    // ── 状态 ──
    var _el;
    var _tasks = [];            // 权威 snapshot 数组（index 对齐 AS2 tasks_to_do）
    var _activeIndex = -1;      // 当前选中的「原始」index（非过滤视图位序）
    var _filterMode = 'all';    // all | 主线 | 支线 | 副本 | 情报 | 其他
    var _sortMode = 'default';  // default | deliverable | type
    var _viewMode = 'card';     // card | list
    var _tab = 'mine';          // mine | log
    var _pendingReq = {};
    var _reqSeq = 0;
    var _session = 0;
    var _closePanelInstanceId = '';
    var _busy = false;
    var _iconsReady = false;
    var _cssLink = null;
    var _resizeObserver = null;
    var _detailCache = Object.create(null);      // taskId → taskData
    var _tooltipCache = Object.create(null);     // itemName → 成功的 {success,introHTML,descHTML,type,icon}
    var _tooltipScope = null;
    var _tooltipObserver = null;
    var _pendingAbandonId = null;                // 放弃确认弹窗待删 taskId

    // ── 事件日志/任务树（WS6）──
    //   静态目录 = build 派生 task-catalog.json（web 直读，零 AS2 传输）；
    //   动态进度 = taskTreeState 小叠加；对话回放 = replayDialogue 命令回传 AS2 SetDialogue。
    var _catalog = null;            // task-catalog.json（不可变，模块级缓存，只 fetch 一次）
    var _catalogState = 'idle';     // idle | loading | ready | error
    var _catalogWaiters = [];       // 加载中等待回调
    var _treeState = null;          // { chainsProgress, finished:{id:1}, active:{id:1} }
    var _logSelectedId = null;      // log tab 当前选中任务 id（String）
    // 对话立绘模式：rich（沉浸立绘，默认）/ brief（简略密排，隐立绘）。持久化到 localStorage。
    var _dialogueMode = (function() {
        try { return localStorage.getItem('cf7.dialogueMode') === 'brief' ? 'brief' : 'rich'; }
        catch (e) { return 'rich'; }
    })();
    function dialogueModeButtonText() {
        return _dialogueMode === 'brief' ? '完整立绘' : '缩略模式';
    }
    function applyDialogueModeToOpenViews() {
        var root = _containerEl || document;
        var btns = root.querySelectorAll('.tlv-dia-mode-btn');
        for (var b = 0; b < btns.length; b++) btns[b].textContent = dialogueModeButtonText();
        var views = root.querySelectorAll('.cf-dialogue');
        for (var i = 0; i < views.length; i++) {
            if (typeof DialogueView !== 'undefined' && DialogueView && DialogueView.setMode) DialogueView.setMode(views[i], _dialogueMode);
            else views[i].setAttribute('data-dialogue-mode', _dialogueMode);
        }
    }
    function toggleDialogueMode() {
        _dialogueMode = (_dialogueMode === 'brief') ? 'rich' : 'brief';
        try { localStorage.setItem('cf7.dialogueMode', _dialogueMode); } catch (err) {}
        applyDialogueModeToOpenViews();
    }
    // 图表视图（BALDR SKY 风任务树）
    var _logView = 'list';          // list | chart（事件日志内的子视图）
    var _chartZoom = 1;             // 1 | 0.5 | 0.25
    var _chartMode = 'detail';      // detail | chapter
    var _chartLayout = null;        // 计算后的布局缓存
    var _chartDrag = null;          // 左键拖拽平移：{x,y,sl,st}（按下时快照）
    var _chartDragMoved = false;    // 本次按下是否已成拖拽（用于抑制拖拽末尾的误点选）

    // 设计分辨率
    var DESIGN_W = 1024;
    var DESIGN_H = 576;
    var TOOLTIP_TIMEOUT_MS = 8000;

    // 产品级分类归并（链名 chain[0] → 五类）。口径：用户 2026-06-08 拍板。
    var CATEGORY_MAP = {
        '主线': '主线',
        '支线': '支线', '大学': '支线', '后勤': '支线', '将军': '支线', '引导': '支线', '废城': '支线', '铁枪会': '支线',
        '委托': '副本', '挑战': '副本', '异形': '副本',
        '情报': '情报',
        '彩蛋': '其他', '预览': '其他'
    };
    var CATEGORIES = ['all', '主线', '支线', '副本', '情报', '其他'];
    var CATEGORY_LABEL = { all: '全部', '主线': '主线', '支线': '支线', '副本': '副本', '情报': '情报', '其他': '其他' };
    var CATEGORY_ORDER = { '主线': 0, '支线': 1, '副本': 2, '情报': 3, '其他': 4 };

    // 限制词条键名 → 中文描述（迁自 AS2 _root.限制系统，关卡系统_lsy_限制系统.as:43-45）。
    // 副本视图 web 端自算 limitDetail，不回 AS2 打印限制词条明细；新增词条须两处同步。
    var LIMITATION_DESC = {
        'DisableCompanion': '无法携带同伴',
        'DisableKnockdownProtection': '被击飞和击倒状态下无法免疫攻击',
        'DisableResurrection': '无法使用复活币'
    };

    // DOM refs
    var _leftEl, _rightEl, _closeBtn, _chipsEl, _countEl, _sortEl, _viewBtn, _containerEl;
    var _treeEl, _logDetailEl;   // 事件日志/任务树（WS6）DOM refs
    var _logviewEl, _chartViewportEl, _chartCanvasEl, _chartCtrlsEl;   // 图表视图 DOM refs
    var _achViewEl;              // 成就 tab 容器（实现在 achievement-tab.js，lazy deps 先加载）
    var _dungeonViewEl;          // 副本任务 tab 容器（NPC 触发，单副本上下文）
    var _dungeonTabBtn;          // 副本任务 tab 按钮（无 NPC 上下文时隐藏）
    var _dispatchViewEl;         // 前线调度板聚合模式容器
    var _isDispatchContext = false;
    var _returnContext = null;
    var _returnRows = [];
    var _returnViewEl;

    // ── 副本任务（委托任务）tab：旧 FLA Symbol 1873(_root.委托任务界面) 的 web 等价 ──
    //   严格 NPC 领取：入口由 AS2 NPC 交互发 openWebDungeon(panel_request initData{view,taskId})；
    //   左侧仅难度档（普通/挑战），不浏览其他副本；进图写操作走 dungeonEnter（C# 准入授权，AS2 执行进关）。
    var _dungeonTaskId = null;   // 当前 NPC 提供的副本 taskId（null=无上下文，显示领取提示）
    var _dungeonMode = 'normal'; // normal | challenge（左侧难度档）
    var _dungeonDetail = null;   // dungeonDetail 回包缓存
    var _dungeonPosters = null;  // 海报 manifest basename 集合（null=未加载）

    // ═══════════════════════════════════════════════════════════
    // Panel 注册
    // ═══════════════════════════════════════════════════════════
    Panels.register('tasks', {
        create: createDOM,
        onOpen: onOpen,
        onRequestClose: requestClose,
        onClose: onClose
    });

    // ═══════════════════════════════════════════════════════════
    // DOM 创建
    // ═══════════════════════════════════════════════════════════
    function createDOM(container) {
        _el = document.createElement('div');
        _el.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;margin:0;padding:0;';

        _el.innerHTML = '' +
            '<div class="task-panel-scale-shell" data-feedback-host>' +
                '<div class="task-panel-container" data-tab="mine">' +
                    '<div class="task-panel-header" data-feedback-anchor>' +
                        '<div class="task-panel-tabs">' +
                            '<button class="task-tab active" data-tab="mine" type="button">' +
                                '<span class="task-tab-emblem"></span><span class="task-tab-label">我的任务</span>' +
                            '</button>' +
                            '<button class="task-tab" data-tab="log" type="button">' +
                                '<span class="task-tab-emblem log"></span><span class="task-tab-label">事件日志</span>' +
                            '</button>' +
                            '<button class="task-tab" data-tab="ach" type="button">' +
                                '<span class="task-tab-emblem ach"></span><span class="task-tab-label">成就</span>' +
                            '</button>' +
                            '<button class="task-tab" data-tab="dungeon" type="button">' +
                                '<span class="task-tab-emblem dungeon"></span><span class="task-tab-label">副本任务</span>' +
                            '</button>' +
                        '</div>' +
                        '<button class="task-panel-close" title="关闭" type="button"><span class="task-close-x">✕</span></button>' +
                    '</div>' +
                    '<div class="task-panel-toolbar">' +
                        '<div class="task-filter-chips" id="task-filter-chips"></div>' +
                        '<div class="task-toolbar-right">' +
                            '<span class="task-count" id="task-count"></span>' +
                            '<div class="task-dropdown" id="task-sort">' +
                                '<button class="task-dd-btn" type="button"><span class="task-dd-text">默认排序</span><span class="task-dd-caret">▾</span></button>' +
                                '<div class="task-dd-menu">' +
                                    '<button class="task-dd-opt active" data-sort="default" type="button">默认排序</button>' +
                                    '<button class="task-dd-opt" data-sort="deliverable" type="button">可交付优先</button>' +
                                    '<button class="task-dd-opt" data-sort="type" type="button">按类型</button>' +
                                '</div>' +
                            '</div>' +
                            '<button class="task-view-toggle" id="task-view-toggle" type="button" title="切换视图（卡片/列表）">▤</button>' +
                        '</div>' +
                    '</div>' +
                    '<div class="task-panel-body">' +
                        '<div class="task-panel-left view-card" id="task-panel-left"></div>' +
                        '<div class="task-panel-right" id="task-panel-right">' +
                            '<div class="task-empty-hint">请从左侧选择一个任务</div>' +
                        '</div>' +
                    '</div>' +
                    '<div class="task-panel-logview" id="task-panel-logview" data-logview="list">' +
                        '<div class="tlv-left">' +
                            '<div class="tlv-logbar">' +
                                '<div class="tlv-seg">' +
                                    '<button class="tlv-seg-btn active" data-logview="list" type="button">列表</button>' +
                                    '<button class="tlv-seg-btn" data-logview="chart" type="button">图表</button>' +
                                '</div>' +
                                '<div class="tlv-chart-ctrls" id="tlv-chart-ctrls" hidden>' +
                                    '<div class="tlv-seg">' +
                                        '<button class="tlv-seg-btn active" data-chartmode="detail" type="button">详细</button>' +
                                        '<button class="tlv-seg-btn" data-chartmode="chapter" type="button">章节</button>' +
                                    '</div>' +
                                    '<div class="tlv-seg">' +
                                        '<button class="tlv-seg-btn active" data-zoom="1" type="button">100%</button>' +
                                        '<button class="tlv-seg-btn" data-zoom="0.5" type="button">50%</button>' +
                                        '<button class="tlv-seg-btn" data-zoom="0.25" type="button">25%</button>' +
                                    '</div>' +
                                '</div>' +
                            '</div>' +
                            '<div class="tlv-tree" id="tlv-tree" tabindex="0"></div>' +
                            '<div class="tlv-chart-viewport" id="tlv-chart-viewport" hidden>' +
                                '<div class="tlv-chart-canvas" id="tlv-chart-canvas"></div>' +
                            '</div>' +
                        '</div>' +
                        '<div class="tlv-detail" id="tlv-detail"></div>' +
                    '</div>' +
                    '<div class="task-panel-achview" id="task-panel-achview"></div>' +
                    '<div class="task-panel-dungeonview" id="task-panel-dungeonview"></div>' +
                    '<div class="task-panel-dispatchview" id="task-panel-dispatchview"></div>' +
                    '<div class="task-return-view" id="task-return-view"></div>' +
                    '<div class="task-confirm-overlay" id="task-confirm-overlay" hidden>' +
                        '<div class="task-confirm-dialog">' +
                            '<div class="task-confirm-title">放弃任务</div>' +
                            '<div class="task-confirm-body" id="task-confirm-body"></div>' +
                            '<div class="task-confirm-footer">' +
                                '<button class="task-confirm-btn task-confirm-no" id="task-confirm-no" type="button">取消</button>' +
                                '<button class="task-confirm-btn task-confirm-yes" id="task-confirm-yes" type="button">确认放弃</button>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
            '</div>';

        _returnViewEl = _el.querySelector('#task-return-view');
        _returnViewEl.addEventListener('click', onReturnClick);
        _containerEl = _el.querySelector('.task-panel-container');
        _leftEl = _el.querySelector('#task-panel-left');
        _rightEl = _el.querySelector('#task-panel-right');
        _closeBtn = _el.querySelector('.task-panel-close');
        _chipsEl = _el.querySelector('#task-filter-chips');
        _countEl = _el.querySelector('#task-count');
        _sortEl = _el.querySelector('#task-sort');
        _viewBtn = _el.querySelector('#task-view-toggle');
        _treeEl = _el.querySelector('#tlv-tree');
        _logDetailEl = _el.querySelector('#tlv-detail');
        _logviewEl = _el.querySelector('#task-panel-logview');
        _chartViewportEl = _el.querySelector('#tlv-chart-viewport');
        _chartCanvasEl = _el.querySelector('#tlv-chart-canvas');
        _chartCtrlsEl = _el.querySelector('#tlv-chart-ctrls');
        _achViewEl = _el.querySelector('#task-panel-achview');
        _dungeonViewEl = _el.querySelector('#task-panel-dungeonview');
        _dungeonTabBtn = _el.querySelector('.task-tab[data-tab="dungeon"]');
        _dispatchViewEl = _el.querySelector('#task-panel-dispatchview');

        // 成就 tab 装配（achievement-tab.js 经 lazy deps 先加载；缺失时优雅降级为空 tab）。
        // claim 在途复用本面板 beginOp/endOp 的 _busy 锁——切 tab/关面板/二次点击三处口径统一。
        if (typeof TaskAchievementTab !== 'undefined') {
            TaskAchievementTab.install({
                paneEl: _achViewEl,
                send: sendPanelMsg,
                toast: toast,
                escHtml: escHtml,
                escAttr: escAttr,
                itemIconHtml: itemIconHtml,
                beginOp: beginOp,
                endOp: endOp,
                isBusy: function() { return _busy; },
                session: function() { return _session; }
            });
        }
        if (typeof DispatchBoardView !== 'undefined') {
            DispatchBoardView.install({
                paneEl: _dispatchViewEl,
                send: sendPanelMsg,
                toast: toast,
                escHtml: escHtml,
                escAttr: escAttr,
                limitsHtml: dungeonLimitChips,
                rewardsHtml: dungeonRewardsHtml,
                dialogueHtml: dialogueHtml,
                renderDialogue: renderDialogueReplay,
                getDialogueMode: function() { return _dialogueMode; },
                dialogueModeButtonText: dialogueModeButtonText,
                toggleDialogueMode: toggleDialogueMode,
                beginOp: beginOp,
                endOp: endOp,
                isBusy: function() { return _busy; },
                requestClose: requestClose,
                closeForEnter: closeForStageEnter
            });
        }

        bindStaticEvents();
        container.appendChild(_el);
        return _el;
    }

    function bindStaticEvents() {
        _closeBtn.addEventListener('click', requestClose);

        // tab 切换
        var tabs = _el.querySelectorAll('.task-tab');
        for (var i = 0; i < tabs.length; i++) {
            tabs[i].addEventListener('click', (function(tab) {
                return function() { switchTab(tab); };
            })(tabs[i].dataset.tab));
        }

        // 排序下拉
        _sortEl.querySelector('.task-dd-btn').addEventListener('click', function(e) {
            e.stopPropagation();
            _sortEl.classList.toggle('open');
        });
        var opts = _sortEl.querySelectorAll('.task-dd-opt');
        for (var j = 0; j < opts.length; j++) {
            opts[j].addEventListener('click', (function(mode, label) {
                return function() { onSelectSort(mode, label); };
            })(opts[j].dataset.sort, opts[j].textContent));
        }
        // 注：document 级 closeSortMenu 监听随面板开关增删（见 onOpen/onClose），
        // 不在此处常驻，避免关闭后仍响应全局点击。

        // 视图切换
        _viewBtn.addEventListener('click', toggleView);

        // 键盘导航（上下键在左列表切换）
        _leftEl.addEventListener('keydown', onListKeydown);

        // 详情区操作按钮（交付/放弃）——事件委托，按钮随详情每次重渲
        _rightEl.addEventListener('click', onDetailAction);

        // 放弃确认弹窗
        var confirmOverlay = _el.querySelector('#task-confirm-overlay');
        _el.querySelector('#task-confirm-yes').addEventListener('click', function(e) { onAbandonConfirm(e.currentTarget); });
        _el.querySelector('#task-confirm-no').addEventListener('click', closeAbandonConfirm);
        confirmOverlay.addEventListener('click', function(e) { if (e.target === confirmOverlay) closeAbandonConfirm(); });

        // 事件日志/任务树（WS6）：节点点击 + 详情区重播按钮（事件委托）
        _treeEl.addEventListener('click', onTreeClick);
        _logDetailEl.addEventListener('click', onLogDetailClick);

        // 副本任务 tab：难度档选择 / 开始副本 / 取消（事件委托）
        if (_dungeonViewEl) _dungeonViewEl.addEventListener('click', onDungeonViewClick);

        // 图表视图：工具栏（列表/图表切换、章节/详细、缩放）+ 六边形节点点击（事件委托）
        _el.querySelector('.tlv-logbar').addEventListener('click', onLogbarClick);
        _chartCanvasEl.addEventListener('click', onChartClick);
        // 左键拖拽平移（取代滚动条）：在视口上按下，move/up 走 document（处理拖出视口）
        _chartViewportEl.addEventListener('mousedown', onChartMouseDown);
    }

    // ═══════════════════════════════════════════════════════════
    // 生命周期
    // ═══════════════════════════════════════════════════════════
    function onOpen(el, initData) {
        _closePanelInstanceId = initData && typeof initData.panelInstanceId === 'string' ? initData.panelInstanceId : '';
        _session++;
        try { _dialogueMode = localStorage.getItem('cf7.dialogueMode') === 'brief' ? 'brief' : 'rich'; }
        catch (dialoguePreferenceError) { _dialogueMode = 'rich'; }
        _tasks = [];
        _activeIndex = -1;
        _filterMode = 'all';
        _sortMode = 'default';
        _tab = 'mine';
        _isDispatchContext = !!(initData && initData.view === 'dispatch-board');
        _returnContext = initData && initData.view === 'stage-return' ? { token: initData.token, panelInstanceId: initData.panelInstanceId } : null;
        _returnRows = [];
        _dungeonTaskId = null;      // 副本上下文每次开面板清空（仅 NPC initData 注入）
        _dungeonMode = 'normal';
        _dungeonDetail = null;
        _pendingReq = {};
        _detailCache = Object.create(null);
        _tooltipCache = Object.create(null);
        startTaskTooltipBindings();
        _busy = false;
        _iconsReady = false;
        _treeState = null;          // 进度叠加每次开面板重取（存档态可变）；_catalog 不重置（不可变）
        if (typeof TaskAchievementTab !== 'undefined') TaskAchievementTab.reset(); // 成就动态状态同口径重置（catalog 缓存保留）
        _logSelectedId = null;
        _logView = 'list';
        _chartZoom = 1;
        _chartMode = 'detail';
        _chartLayout = null;
        _chartDrag = null; _chartDragMoved = false;
        if (_chartCanvasEl) _chartCanvasEl.style.zoom = 1;   // 清洁重置：防上次 25% 残留到下次开面板
        if (_logviewEl) _logviewEl.setAttribute('data-logview', 'list');
        if (_chartCtrlsEl) _chartCtrlsEl.hidden = true;
        if (_treeEl) _treeEl.hidden = false;
        if (_chartViewportEl) _chartViewportEl.hidden = true;
        resetChartToolbarButtons();   // 重置 列表/详细/100% 分段高亮（DOM 复用→防上次 .active 残留，修「按钮停在图表」）
        closeAbandonConfirm();
        if (_containerEl) _containerEl.classList.remove('task-busy');
        if (_containerEl) _containerEl.setAttribute('data-tab', 'mine');
        if (_containerEl) _containerEl.setAttribute('data-context', _returnContext ? 'stage-return' : _isDispatchContext ? 'dispatch-board' : 'tasks');
        setActiveTabButton('mine');
        resetToolbarControls();
        _rightEl.innerHTML = '<div class="task-empty-hint">请从左侧选择一个任务</div>';
        renderSkeletonList();

        // 注入 CSS（每次打开确保已加载；onClose 移除）
        if (!document.getElementById('task-panel-css')) {
            _cssLink = document.createElement('link');
            _cssLink.id = 'task-panel-css';
            _cssLink.rel = 'stylesheet';
            _cssLink.href = 'css/task_panel.css';
            document.head.appendChild(_cssLink);
        }

        if (typeof Icons !== 'undefined' && Icons && Icons.load) {
            Icons.load(function() { _iconsReady = true; });
        }
        updateFitScale();
        bindScaleWatcher();
        document.addEventListener('click', closeSortMenu); // 仅面板打开期间生效；addEventListener 对同一引用幂等

        if (_returnContext) { requestReturnChoices(); return; }

        if (_isDispatchContext) {
            if (_dungeonTabBtn) _dungeonTabBtn.hidden = true;
            if (typeof DispatchBoardView !== 'undefined') DispatchBoardView.open(initData || {});
            else if (_dispatchViewEl) _dispatchViewEl.innerHTML = '<div class="dispatch-detail-empty is-error">调度板模块未加载</div>';
            return;
        }

        requestSnapshot();

        // 副本任务入口：NPC 交互携 {view:'dungeon', taskId} → 直接切副本 tab 加载该副本
        if (initData && initData.view === 'dungeon' && initData.taskId != null) {
            _dungeonTaskId = initData.taskId;
        }
        // 无 NPC 上下文时隐藏「副本任务」tab，避免玩家从任务按钮进入后看到空提示
        if (_dungeonTabBtn) _dungeonTabBtn.hidden = (_dungeonTaskId == null);
        if (_dungeonTaskId != null) switchTab('dungeon');
    }

    // 返回选择始终是独立的只读视图，每一行明确写出任务、交付人和目的地。
    function renderReturnChoices(message) {
        var html = '<header class="task-return-header"><div><h2>选择交付地点</h2>' +
            '<p>直接返回选中的地点，在那里领取本轮战利品；任务仍需与交付人对话完成。</p></div>' +
            '<button type="button" data-return-action="cancel" aria-label="关闭">✕</button></header>';
        html += '<div class="task-return-list" aria-busy="' + (_busy ? 'true' : 'false') + '">';
        if (message) html += '<p class="task-return-message" role="status">' + escHtml(message) + '</p>';
        for (var i = 0; i < _returnRows.length; i++) {
            var row = _returnRows[i];
            html += '<button type="button" class="task-return-choice" data-return-row="' + i + '"' +
                (_busy || !row.enabled ? ' disabled' : '') + '><span><strong>' + escHtml(row.title) + '</strong>' +
                '<small>交付人：' + escHtml(row.npcName) + '</small></span><span class="task-return-destination">' +
                escHtml(row.enabled ? '返回 ' + row.location : row.reason || '地点暂不可用') + '</span></button>';
        }
        html += '</div><footer class="task-return-footer"><span>关闭后可继续留在关卡，或选择返回原处。</span>' +
            '<button type="button" data-return-action="refresh"' + (_busy ? ' disabled' : '') + '>刷新地点</button>' +
            '<button type="button" data-return-action="cancel"' + (_busy ? ' disabled' : '') + '>暂不返回</button></footer>';
        _returnViewEl.innerHTML = html;
    }
    function requestReturnChoices() {
        if (!_returnContext || _busy) return;
        var session = _session;
        _busy = true;
        renderReturnChoices('正在确认可交付任务和地点…');
        sendPanelMsg('stageReturnSnapshot', { token: _returnContext.token }, function(data) {
            if (session !== _session || !_returnContext) return;
            _busy = false;
            _returnRows = data.success && Array.isArray(data.choices) ? data.choices : [];
            renderReturnChoices(!data.success ? '地点信息暂不可用，请刷新或关闭后重新选择。' :
                _returnRows.length ? '' : '当前没有满足全部交付条件的任务。');
        });
    }
    function onReturnClick(event) {
        if (!_returnContext || _busy) return;
        var action = event.target.closest('[data-return-action]');
        if (action) {
            if (action.dataset.returnAction === 'refresh') requestReturnChoices();
            else requestClose();
            return;
        }
        var button = event.target.closest('[data-return-row]');
        if (!button || button.disabled) return;
        var row = _returnRows[Number(button.dataset.returnRow)];
        if (!row || !row.enabled) return;
        var session = _session;
        _busy = true;
        renderReturnChoices('正在确认：' + row.title + ' → ' + row.location);
        sendPanelMsg('stageReturnConfirm', { token: _returnContext.token, taskId: row.taskId,
            npcId: row.npcId, placementId: row.placementId, locationId: row.locationId }, function(data) {
            if (session !== _session || !_returnContext) return;
            _busy = false;
            if (data.success && data.closePanel) { closeForStageEnter(); return; }
            _returnRows = [];
            renderReturnChoices('任务或交付地点已发生变化，请刷新后重新选择。');
        });
    }

    function requestClose() {
        if (_busy) return;
        // 放弃确认弹窗打开时，ESC/全局遮罩关闭应先消解弹窗（modal 栈语义），不直接拆整个面板
        if (_pendingAbandonId != null) { closeAbandonConfirm(); return; }
        if (window.BootstrapAudio) window.BootstrapAudio.cue('back');  // 语义音效：关闭（dispatch 关闭钮/ESC 同走此口）
        hideTip();
        Panels.close();
        Bridge.send({ type: 'panel', panel: 'tasks', cmd: 'close', panelInstanceId: _closePanelInstanceId });
    }

    function closeForStageEnter() {
        Panels.close();
        Bridge.send({ type: 'panel', panel: 'tasks', cmd: 'close', panelInstanceId: _closePanelInstanceId, dismissReturnStack: true });
    }

    function onClose() {
        if (typeof DispatchBoardView !== 'undefined') DispatchBoardView.close();
        _pendingReq = {};
        _busy = false;
        _isDispatchContext = false;
        _returnContext = null;
        _returnRows = [];
        _session++;
        hideTip();
        stopTaskTooltipBindings();
        closeAbandonConfirm();
        if (_containerEl) _containerEl.classList.remove('task-busy');
        if (_containerEl) _containerEl.setAttribute('data-context', 'tasks');
        endChartDrag();   // 清掉拖拽平移可能残留的 document 监听
        unbindScaleWatcher();
        document.removeEventListener('click', closeSortMenu);
        if (_cssLink && _cssLink.parentNode) {
            _cssLink.parentNode.removeChild(_cssLink);
            _cssLink = null;
        }
    }

    function switchTab(tab) {
        if (tab === _tab) return;
        if (_busy) return; // 写操作进行中不切 tab
        if (tab === 'dungeon' && _dungeonTaskId == null) return; // 无上下文时禁止切入副本 tab
        if (window.BootstrapAudio) window.BootstrapAudio.cue('select');  // 语义音效：页签切换
        _tab = tab;
        hideTip();
        closeSortMenu();
        closeAbandonConfirm();
        if (_containerEl) _containerEl.setAttribute('data-tab', tab);
        setActiveTabButton(tab);
        if (tab === 'log') enterLogTab();
        if (tab === 'ach' && typeof TaskAchievementTab !== 'undefined') TaskAchievementTab.enter();
        if (tab === 'dungeon') enterDungeonTab();
    }
    function setActiveTabButton(tab) {
        var tabs = _el.querySelectorAll('.task-tab');
        for (var i = 0; i < tabs.length; i++) {
            tabs[i].classList.toggle('active', tabs[i].dataset.tab === tab);
        }
    }

    // ═══════════════════════════════════════════════════════════
    // 缩放（设计分辨率 1024×576 → 窗口自适应）
    // ═══════════════════════════════════════════════════════════
    function scheduleScaleUpdate() {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateFitScale);
        else setTimeout(updateFitScale, 0);
    }
    function updateFitScale() {
        if (!_el) return;
        var width = _el.clientWidth || _el.offsetWidth || 0;
        var height = _el.clientHeight || _el.offsetHeight || 0;
        if (!width || !height) return;
        var scale = Math.min(width / DESIGN_W, height / DESIGN_H);
        if (!isFinite(scale) || scale <= 0) scale = 1;
        _el.style.setProperty('--task-scale', scale.toFixed(4));
    }
    function bindScaleWatcher() {
        unbindScaleWatcher();
        window.addEventListener('resize', scheduleScaleUpdate);
        if (typeof ResizeObserver !== 'undefined' && _el) {
            _resizeObserver = new ResizeObserver(scheduleScaleUpdate);
            _resizeObserver.observe(_el);
            if (_el.parentElement) _resizeObserver.observe(_el.parentElement);
        }
    }
    function unbindScaleWatcher() {
        window.removeEventListener('resize', scheduleScaleUpdate);
        if (_resizeObserver) { _resizeObserver.disconnect(); _resizeObserver = null; }
    }

    // ═══════════════════════════════════════════════════════════
    // 通信
    // ═══════════════════════════════════════════════════════════
    Bridge.on('panel_resp', function(data) {
        if (!data || data.panel !== 'tasks') return;
        var handler = _pendingReq[data.callId];
        if (handler) {
            delete _pendingReq[data.callId];
            if (typeof handler === 'function') handler(data);
        }
    });

    function sendPanelMsg(cmd, extra, cb) {
        var callId = 'task_' + (++_reqSeq) + '_' + Date.now();
        var timer = null;
        if (cb) {
            _pendingReq[callId] = function(data) {
                if (timer !== null) { clearTimeout(timer); timer = null; }
                cb(data);
            };
        }
        var msg = { type: 'panel', panel: 'tasks', cmd: cmd, callId: callId };
        if (_closePanelInstanceId) msg.panelInstanceId = _closePanelInstanceId;
        if (_returnContext) msg.panelInstanceId = _returnContext.panelInstanceId;
        if (extra) { for (var k in extra) if (extra.hasOwnProperty(k)) msg[k] = extra[k]; }
        if (Bridge.send(msg) === false) {
            if (cb && _pendingReq[callId]) {
                var failHandler = _pendingReq[callId];
                delete _pendingReq[callId];
                failHandler({ success: false, error: 'disconnected' });
            }
            return callId;
        }
        if (cb) {
            timer = setTimeout(function() {
                timer = null;
                var timeoutHandler = _pendingReq[callId];
                if (timeoutHandler) {
                    delete _pendingReq[callId];
                    timeoutHandler({ success: false, error: 'client_timeout' });
                }
            }, 15000);
        }
        return callId;
    }

    // ── Snapshot ──
    function requestSnapshot() {
        var snapSession = _session;
        sendPanelMsg('snapshot', null, function(data) {
            if (snapSession !== _session) return;
            if (!data.success) {
                _leftEl.innerHTML = '<div class="task-empty-hint">获取任务数据失败</div>';
                toast('获取任务数据失败', 'error');
                return;
            }
            _tasks = data.tasks || [];
            renderChips();
            renderCount();
            renderTaskList();
            var first = firstVisibleOriginalIndex();
            if (first >= 0) requestDetail(first);
            else _rightEl.innerHTML = '<div class="task-empty-hint">请从左侧选择一个任务</div>';
        });
    }

    // ── Detail（带 taskId 缓存）──
    function requestDetail(index) {
        var task = _tasks[index];
        if (!task) return;
        _activeIndex = index;
        highlightActiveIcon();

        var cached = _detailCache[task.taskId];
        if (cached) { renderTaskDetail(cached, task); maybeRefreshRuntime(index, task, cached); return; }

        renderSkeletonDetail();
        var snapSession = _session;
        sendPanelMsg('detail', { index: index }, function(data) {
            if (snapSession !== _session) return;
            if (_activeIndex !== index) return; // 已切走
            if (!data.success) {
                _rightEl.innerHTML = '<div class="task-empty-hint">加载任务详情失败，请重试</div>';
                toast(writeErrorMsg('加载任务详情失败', data), 'error');
                return;
            }
            if (data.taskData) _detailCache[task.taskId] = data.taskData;
            applyDetailSatisfied(task, data.taskData); // 渲染前先吸收权威完成态（徽章/按钮/列表同步纠偏）
            renderTaskDetail(data.taskData, task);
        });
    }

    // 交付/前往按钮三态（满足+远程→交付任务｜满足+可前往→前往交付｜满足+不可前往→前往NPC禁用｜未满足→禁用）。
    // 抽出供 renderTaskDetail 渲染与 patchDeliverButton 就地修补共用（DRY）。
    // label/titleText 返回原始文本（含未转义 npcName）：渲染处用 escHtml/escAttr，patch 处用 textContent/.title，均安全。
    function computeDeliverState(detail, summary) {
        var satisfied = !!(summary && summary.satisfied);
        var npc = (detail && detail.npcName) || 'NPC';
        if (!satisfied) return { enabled: false, label: '尚未满足交付条件', act: '', titleText: '' };
        if (detail.finishRemote === true) return { enabled: true, label: '交付任务', act: 'deliver', titleText: '' };
        if (detail.finishNavigable === true) return { enabled: true, label: '前往交付', act: 'navigate', titleText: '前往「' + npc + '」所在地图交付' };
        return { enabled: false, label: '前往「' + npc + '」交付', act: '', titleText: detail.finishNavigationReason || '该人物暂不可一键前往，请刷新查看地点与人物条件' };
    }

    // 就地修补交付按钮（不重渲详情，避免入场动效重放）
    function patchDeliverButton(detail, summary) {
        if (!_rightEl) return;
        var btn = _rightEl.querySelector('.task-act-deliver');
        if (!btn) return;
        var ds = computeDeliverState(detail, summary);
        btn.disabled = !ds.enabled;
        btn.setAttribute('data-act', ds.act);
        btn.textContent = ds.label;
        if (ds.titleText) btn.title = ds.titleText; else btn.removeAttribute('title');
    }

    // 详情缓存只该固化静态字段；以下【运行态】字段在缓存命中时后台复查一次并就地修补，防永久陈旧：
    //   · conditions —— cur 是实时读数（击杀/计数随游戏推进），固化后重选任务永远显示旧进度
    //   · satisfied —— conditions 可无事件翻转完成态；detail 回包带权威 taskCompleteCheck 结果
    //   · finishNavigable —— 注册表迟到/区域刚解锁导致的陈旧 false（原 maybeRefreshNavigable 语义：
    //     仅「满足+非远程+不可前往」复查；陈旧 true 由 navigateFinish 服务端 not_navigable 兜底）
    // 无 conditions 且无导航复查需求的任务保持纯缓存命中（不打 AS2），缓存仍有意义。
    function maybeRefreshRuntime(index, summary, cached) {
        if (!cached) return;
        var hasConds = (cached.conditions && cached.conditions.length > 0);
        var navStale = (summary && summary.satisfied === true &&
            cached.finishRemote !== true && cached.finishNavigable !== true);
        if (!hasConds && !navStale) return;
        var reqSession = _session;
        sendPanelMsg('detail', { index: index }, function(data) {
            if (reqSession !== _session || _activeIndex !== index) return;
            if (!data || !data.success || !data.taskData) return;
            var fresh = data.taskData;
            cached.finishNavigable = (fresh.finishNavigable === true);
            cached.finishNavigationReason = fresh.finishNavigationReason || '';
            if (fresh.conditions) cached.conditions = fresh.conditions;
            if (applyDetailSatisfied(summary, fresh)) {
                // 完成态翻转：徽章/按钮/列表角标整体过时 → 全量重渲（罕见事件，入场动效重放可接受）
                renderTaskDetail(cached, summary);
                return;
            }
            patchCondRows(cached.conditions);
            patchDeliverButton(cached, summary);
        });
    }

    // 吸收 detail 回包的权威 satisfied（旧 AS2 回包无此字段 → 布尔守卫直接跳过）。
    // 翻转时同步左侧列表/计数/筛选 chips（与 snapshot 同一渲染路径），返回是否发生翻转。
    function applyDetailSatisfied(summary, detail) {
        if (!summary || !detail || typeof detail.satisfied !== 'boolean') return false;
        if (summary.satisfied === detail.satisfied) return false;
        summary.satisfied = detail.satisfied;
        renderChips();
        renderCount();
        renderTaskList();
        highlightActiveIcon();
        return true;
    }

    // 就地修补条件进度行（不重渲详情，避免入场动效重放）。
    // 行结构静态（条数/label/target 来自任务数据），运行态只有 cur 变化。
    function patchCondRows(conditions) {
        if (!_rightEl || !conditions) return;
        var rows = _rightEl.querySelectorAll('.task-cond-row');
        for (var i = 0; i < rows.length && i < conditions.length; i++) {
            var pr = condProgress(conditions[i]);
            var countEl = rows[i].querySelector('.task-cond-count');
            var fillEl = rows[i].querySelector('.task-cond-fill');
            if (countEl) countEl.textContent = pr.cur + '/' + pr.target;
            if (fillEl) fillEl.style.width = pr.pct + '%';
            if (pr.done) rows[i].classList.add('done'); else rows[i].classList.remove('done');
        }
    }

    // 条件进度归一化（渲染与就地修补共用同一口径：target 兜底 1、cur 夹紧 [0,target]）
    function condProgress(cond) {
        cond = cond || {};
        var target = Number(cond.target) > 0 ? Number(cond.target) : 1;
        var cur = Math.min(Math.max(Number(cond.cur) || 0, 0), target);
        return { cur: cur, target: target, done: cur >= target, pct: Math.round(cur * 100 / target) };
    }

    // ═══════════════════════════════════════════════════════════
    // 写操作：交付 / 放弃
    //   · 一律按 taskId 发请求（AS2 splice 后 index 偏移，taskId 才是稳定主键）
    //   · 回包含刷新后的 tasks，走 applyWriteSnapshot 原子重渲（按 taskId 尽量保留选中）
    // ═══════════════════════════════════════════════════════════
    function onDetailAction(e) {
        var t = e.target;
        while (t && t !== _rightEl && !(t.classList && t.classList.contains('task-act-btn'))) t = t.parentNode;
        if (!t || t === _rightEl || !t.classList || !t.classList.contains('task-act-btn')) return;
        if (t.disabled || t.classList.contains('task-btn-pending')) return;
        if (t.classList.contains('task-act-deliver')) {
            if (t.getAttribute('data-act') === 'navigate') onNavigateFinish(t);
            else onDeliver(t);
        } else if (t.classList.contains('task-act-abandon')) {
            openAbandonConfirm();
        }
    }

    function onDeliver(btn) {
        if (_busy || _activeIndex < 0) return;
        var task = _tasks[_activeIndex];
        if (!task || !task.satisfied) return;     // 客户端预门控；AS2 端 taskCompleteCheck 二次硬门控
        // 远程交付门控（防御）：非远程任务即便绕过禁用态也不发请求；AS2 端 requires_npc 兜底
        var det = _detailCache[task.taskId];
        if (!det || det.finishRemote !== true) { toast('该任务需前往交付NPC处提交', 'warning'); return; }
        var taskId = task.taskId;
        beginOp(btn);
        var reqSession = _session;
        sendPanelMsg('finishTask', { taskId: taskId, instanceToken:(_tasks.filter(function(t) { return String(t.taskId) === String(taskId); })[0] || {}).instanceToken || '' }, function(data) {
            endOp(btn);
            if (reqSession !== _session) return;
            if (data && data.success) {
                // 权威结果音：远程交付（领取）成功；随后关面板露出游戏层奖励弹窗，不再播 back（一动作一声）
                if (window.BootstrapAudio) window.BootstrapAudio.cue('success');
                // 远程交付成功后必须关面板：AS2 FinishTask 会 SetDialogue(完成对话) + 弹奖励提示界面 +
                // 可能自动接取链中下一任务再弹接取对话，这些原版 UI 都在游戏层，会被独占 web 覆盖层挡住
                // （玩家看不到也无法消解奖励弹窗）。关面板把它们露出来（closePanel 语义同前往交付 / 地图 navigate）。
                hideTip();
                Panels.close();
                Bridge.send({ type: 'panel', panel: 'tasks', cmd: 'close', panelInstanceId: _closePanelInstanceId });
            } else {
                toast(writeErrorMsg('交付失败', data), 'error');
                // 失败也消费刷新后的 tasks：任务未 splice 时 applyWriteSnapshot 按 taskId 原位保留选中，
                // 顺带把过期的 satisfied/可交付徽章/计数纠正回服务端真值（如交物型任务物品已被消耗）
                if (data && data.tasks) applyWriteSnapshot(data);
            }
        });
    }

    // 前往交付：复用地图跳转把玩家送到 finish_npc 地图位置；成功后关面板（场景在游戏内淡出跳转）
    function onNavigateFinish(btn) {
        if (_busy || _activeIndex < 0) return;
        var task = _tasks[_activeIndex];
        if (!task) return;
        var det = _detailCache[task.taskId];
        if (!det || det.finishNavigable !== true) { toast(det && det.finishNavigationReason || '该人物暂不可一键前往，请刷新任务详情', 'warning'); return; }
        beginOp(btn);
        var reqSession = _session;
        sendPanelMsg('navigateFinish', { taskId: task.taskId }, function(data) {
            endOp(btn);
            if (reqSession !== _session) return;
            if (data && data.success) {
                // 跳转已在游戏内发起（closePanel 语义同地图面板 navigate）→ 关闭任务面板
                hideTip();
                Panels.close();
                Bridge.send({ type: 'panel', panel: 'tasks', cmd: 'close', panelInstanceId: _closePanelInstanceId });
            } else {
                var msg = '无法前往交付NPC';
                if (data && data.error === 'not_navigable') msg = '地点或人物条件尚未满足，请刷新任务详情';
                else if (data && data.error === 'npc_not_on_map') msg = '该任务NPC不在可跳转地图上';
                else if (data && ['map_facts_stale','stale_facts','invalid_session'].indexOf(data.error) >= 0) msg = '地图或任务状态已变化，请刷新后重试';
                else if (data && data.error === 'navigation_busy') msg = '正在切换场景，请等待当前跳转完成';
                else if (data && data.error === 'npc_absent') msg = '该人物当前不在目标驻点，请查看任务或剧情条件';
                else if (data && data.error === 'ambiguous_placement') msg = '该人物当前有多个驻点，请在大地图中手动前往';
                else if (data && data.error === 'world_binding_required') msg = '该人物的对应场景暂未开放一键前往';
                toast(msg, 'error');
            }
        });
    }

    function openAbandonConfirm() {
        if (_busy || _activeIndex < 0) return;
        var task = _tasks[_activeIndex];
        if (!task) return;
        if (task.type === '主线') { toast('主线任务无法放弃', 'warning'); return; }
        _pendingAbandonId = task.taskId;
        var body = _el.querySelector('#task-confirm-body');
        if (body) body.innerHTML = '确认放弃 <strong>' + escHtml(task.title || '') + '</strong> 吗？该任务将从列表移除，已收集/通关进度会清空，需重新接取。';
        var overlay = _el.querySelector('#task-confirm-overlay');
        if (overlay) overlay.hidden = false;
    }

    function closeAbandonConfirm() {
        // 删除请求在途时（_busy）禁止关闭弹窗：否则用户点「确认放弃」后立刻点「取消」/遮罩，
        // 弹窗虽关但删除仍会在回包后执行，造成"以为取消了却被删"。请求结束后由回调统一关闭。
        if (_busy) return;
        _pendingAbandonId = null;
        var overlay = _el && _el.querySelector('#task-confirm-overlay');
        if (overlay) overlay.hidden = true;
    }

    function onAbandonConfirm(btn) {
        if (_busy || _pendingAbandonId == null) { closeAbandonConfirm(); return; }
        var taskId = _pendingAbandonId;
        beginOp(btn);
        var reqSession = _session;
        sendPanelMsg('deleteTask', { taskId: taskId }, function(data) {
            endOp(btn);
            closeAbandonConfirm();
            if (reqSession !== _session) return;
            if (data && data.success) {
                toast('已放弃任务', 'success');
                applyWriteSnapshot(data);
            } else {
                toast(writeErrorMsg('放弃失败', data), 'error');
                if (data && data.tasks) applyWriteSnapshot(data); // 放弃失败多为状态漂移，重同步保险
            }
        });
    }

    function writeErrorMsg(prefix, data) {
        if (!data) return prefix;
        switch (data.error) {
            case 'not_satisfied':     return '尚未满足交付条件';
            case 'requires_npc':      return '该任务需前往交付NPC处提交';
            case 'stale_task_instance': return '这次任务交付已变化，请从刷新后的列表重新选择。';
            case 'insufficient_items': return '交付所需的物品不足。';
            case 'commit_pending': return '奖励正在确认保存，请稍后查看任务和暂存区。';
            case 'save_not_committed': return '本次保存未完成，任务和物品已保留，可以重试。';
            case 'save_unavailable': return '当前暂时无法保存，任务和奖励已保留。';
            case 'inventory_full': return '背包已满，无法领取任务物品，请先清理背包后重试。';
            case 'cannot_delete_main':return '主线任务无法放弃';
            case 'task_not_found':    return '任务已不存在，已刷新列表';
            case 'disconnected':      return '游戏连接已断开';
            case 'timeout':
            case 'client_timeout':    return prefix + '：操作超时，请重试';
            case 'busy':              return '正在处理另一项任务操作，请稍候';
            case 'not_ready':         return '任务数据尚未就绪，请稍后重试';
            case 'stale_state':       return '任务状态已变化，请刷新后重试';
            default:                  return prefix + '，请重试';
        }
    }

    // 写操作回包后用刷新 tasks 原子重渲；按 taskId 尽量保留原选中，不存在则选首个可见
    function applyWriteSnapshot(data) {
        if (!data || !data.tasks) return;
        var prevId = (_activeIndex >= 0 && _tasks[_activeIndex]) ? _tasks[_activeIndex].taskId : null;
        _tasks = data.tasks;
        renderChips();
        renderCount();
        renderTaskList();
        var newIdx = -1;
        if (prevId != null) {
            for (var i = 0; i < _tasks.length; i++) {
                if (String(_tasks[i].taskId) === String(prevId)) { newIdx = i; break; }
            }
        }
        _activeIndex = -1;
        if (newIdx >= 0) {
            requestDetail(newIdx);
        } else {
            var first = firstVisibleOriginalIndex();
            if (first >= 0) requestDetail(first);
            else _rightEl.innerHTML = '<div class="task-empty-hint">' + (_tasks.length ? '请从左侧选择一个任务' : '暂无任务') + '</div>';
        }
    }

    // 操作锁 + 按钮 pending（_busy 拦截 requestClose / switchTab / 并发写）
    function beginOp(btn) {
        _busy = true;
        if (_containerEl) _containerEl.classList.add('task-busy');
        if (btn) btn.classList.add('task-btn-pending');
    }
    function endOp(btn) {
        _busy = false;
        if (_containerEl) _containerEl.classList.remove('task-busy');
        if (btn) btn.classList.remove('task-btn-pending');
    }

    // ═══════════════════════════════════════════════════════════
    // 过滤 + 排序
    // ═══════════════════════════════════════════════════════════
    function categoryOf(task) {
        return CATEGORY_MAP[task && task.type] || '其他';
    }

    // 返回 [{task, idx}]（idx = _tasks 原始下标）
    function visibleTasks() {
        var view = [];
        for (var i = 0; i < _tasks.length; i++) {
            var t = _tasks[i];
            if (_filterMode !== 'all' && categoryOf(t) !== _filterMode) continue;
            view.push({ task: t, idx: i });
        }
        if (_sortMode === 'deliverable') {
            view.sort(function(a, b) {
                var sa = a.task.satisfied ? 0 : 1, sb = b.task.satisfied ? 0 : 1;
                if (sa !== sb) return sa - sb;
                return a.idx - b.idx;
            });
        } else if (_sortMode === 'type') {
            view.sort(function(a, b) {
                var ca = CATEGORY_ORDER[categoryOf(a.task)], cb = CATEGORY_ORDER[categoryOf(b.task)];
                if (ca !== cb) return ca - cb;
                return a.idx - b.idx;
            });
        }
        return view;
    }

    function firstVisibleOriginalIndex() {
        var v = visibleTasks();
        return v.length ? v[0].idx : -1;
    }

    function categoryCounts() {
        var counts = { all: _tasks.length, '主线': 0, '支线': 0, '副本': 0, '情报': 0, '其他': 0 };
        for (var i = 0; i < _tasks.length; i++) counts[categoryOf(_tasks[i])]++;
        return counts;
    }

    // ═══════════════════════════════════════════════════════════
    // 渲染：筛选 chips / 计数 / 排序 / 视图
    // ═══════════════════════════════════════════════════════════
    function renderChips() {
        var counts = categoryCounts();
        var html = '';
        for (var i = 0; i < CATEGORIES.length; i++) {
            var key = CATEGORIES[i];
            var n = counts[key];
            // 空分类（all 除外）不展示，减少噪声
            if (key !== 'all' && n === 0) continue;
            var active = key === _filterMode ? ' active' : '';
            html += '<button class="task-chip' + active + '" data-cat="' + key + '" type="button" style="animation-delay:' + (i * 0.04).toFixed(2) + 's">' +
                escHtml(CATEGORY_LABEL[key]) +
                '<span class="task-chip-count">' + n + '</span></button>';
        }
        _chipsEl.innerHTML = html;
        var chips = _chipsEl.querySelectorAll('.task-chip');
        for (var c = 0; c < chips.length; c++) {
            chips[c].addEventListener('click', (function(cat) {
                return function() { onSelectFilter(cat); };
            })(chips[c].dataset.cat));
        }
    }

    function onSelectFilter(cat) {
        if (cat === _filterMode) return;
        _filterMode = cat;
        var chips = _chipsEl.querySelectorAll('.task-chip');
        for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', chips[i].dataset.cat === cat);
        renderTaskList();
        // 当前选中任务若被过滤掉，自动切到首个可见任务；无可见任务则清空右侧详情避免残留
        if (_activeIndex < 0 || categoryNotVisible(_activeIndex)) {
            var first = firstVisibleOriginalIndex();
            if (first >= 0) {
                requestDetail(first);
            } else {
                _activeIndex = -1;
                _rightEl.innerHTML = '<div class="task-empty-hint">该分类暂无任务</div>';
            }
        }
    }
    function categoryNotVisible(idx) {
        var t = _tasks[idx];
        if (!t) return true;
        return _filterMode !== 'all' && categoryOf(t) !== _filterMode;
    }

    function onSelectSort(mode, label) {
        _sortMode = mode;
        var opts = _sortEl.querySelectorAll('.task-dd-opt');
        for (var i = 0; i < opts.length; i++) opts[i].classList.toggle('active', opts[i].dataset.sort === mode);
        _sortEl.querySelector('.task-dd-text').textContent = label;
        closeSortMenu();
        renderTaskList();
    }
    function closeSortMenu() { if (_sortEl) _sortEl.classList.remove('open'); }

    // 重开面板时把工具栏 DOM 同步到 onOpen 里被重置的 _sortMode='default'，
    // 否则下拉文字/选中项会停留在上一次（如「可交付优先」）与实际状态不符。
    function resetToolbarControls() {
        if (!_sortEl) return;
        var ddText = _sortEl.querySelector('.task-dd-text');
        if (ddText) ddText.textContent = '默认排序';
        var opts = _sortEl.querySelectorAll('.task-dd-opt');
        for (var i = 0; i < opts.length; i++) opts[i].classList.toggle('active', opts[i].dataset.sort === 'default');
        _sortEl.classList.remove('open');
    }

    function toggleView() {
        _viewMode = _viewMode === 'card' ? 'list' : 'card';
        _leftEl.classList.toggle('view-card', _viewMode === 'card');
        _leftEl.classList.toggle('view-list', _viewMode === 'list');
        _viewBtn.textContent = _viewMode === 'card' ? '▤' : '▦';
        _viewBtn.title = _viewMode === 'card' ? '切换到列表视图' : '切换到卡片视图';
        renderTaskList();
    }

    function renderCount() {
        var total = _tasks.length;
        var deliverable = 0;
        for (var i = 0; i < _tasks.length; i++) if (_tasks[i].satisfied) deliverable++;
        _countEl.innerHTML = '共 <b>' + total + '</b> 个 · 可交付 <b>' + deliverable + '</b> 个';
    }

    // ═══════════════════════════════════════════════════════════
    // 渲染：左侧任务列表（过滤 + 排序 + 卡片/列表视图）
    // ═══════════════════════════════════════════════════════════
    function renderTaskList() {
        var view = visibleTasks();
        _leftEl.innerHTML = '';
        if (view.length === 0) {
            _leftEl.innerHTML = '<div class="task-empty-hint">' +
                (_tasks.length === 0 ? '暂无任务' : '该分类暂无任务') + '</div>';
            return;
        }
        for (var i = 0; i < view.length; i++) {
            var task = view[i].task;
            var idx = view[i].idx;
            var cat = categoryOf(task);
            var btn = document.createElement('button');
            btn.className = 'task-icon';
            btn.type = 'button';
            btn.dataset.index = idx;
            btn.dataset.satisfied = task.satisfied ? '1' : '0';
            btn.style.animationDelay = Math.min(i * 0.06, 0.42).toFixed(2) + 's';
            btn.innerHTML = '' +
                '<span class="task-icon-cat" data-cat="' + escAttr(cat) + '">' + escHtml(cat) + '</span>' +
                '<div class="task-icon-left">' +
                    '<div class="task-icon-type">' + escHtml(task.type || '') + '</div>' +
                    '<div class="task-icon-name">' + escHtml(task.title || '') + '</div>' +
                '</div>' +
                '<div class="task-icon-avatar"><img src="' + avatarUrl(task.npcName) + '" onerror="this.onerror=function(){this.onerror=null;this.style.visibility=\'hidden\'};this.src=\'' + defaultAvatarUrl() + '\';" alt=""></div>' +
                '<span class="task-icon-flag" aria-hidden="true"></span>' +
                (task.satisfied ? '<img class="task-finished-overlay" src="/modules/tasks/assets/task_finished_icon.png" alt="已完成">' : '');
            btn.addEventListener('click', (function(originalIdx) {
                return function() { requestDetail(originalIdx); };
            })(idx));
            _leftEl.appendChild(btn);
        }
        highlightActiveIcon();
    }

    function highlightActiveIcon() {
        var buttons = _leftEl.querySelectorAll('.task-icon');
        for (var i = 0; i < buttons.length; i++) {
            var idx = parseInt(buttons[i].dataset.index, 10);
            buttons[i].classList.toggle('active', idx === _activeIndex);
        }
    }

    function onListKeydown(e) {
        if (_busy) return; // 写操作在途锁交互（pointer-events 不拦键盘，需显式守卫，与 switchTab 同口径）
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        var buttons = _leftEl.querySelectorAll('.task-icon');
        if (!buttons.length) return;
        var cur = -1;
        for (var i = 0; i < buttons.length; i++) {
            if (parseInt(buttons[i].dataset.index, 10) === _activeIndex) { cur = i; break; }
        }
        var next = e.key === 'ArrowDown' ? cur + 1 : cur - 1;
        if (next < 0) next = 0;
        if (next >= buttons.length) next = buttons.length - 1;
        e.preventDefault();
        buttons[next].focus();
        requestDetail(parseInt(buttons[next].dataset.index, 10));
    }

    // ═══════════════════════════════════════════════════════════
    // 渲染：右侧任务详情
    // ═══════════════════════════════════════════════════════════
    function renderTaskDetail(task, summary) {
        if (!task) {
            _rightEl.innerHTML = '<div class="task-empty-hint">无任务数据</div>';
            return;
        }
        var satisfied = summary && summary.satisfied;
        var html = '';

        // 标题 + 可交付徽章
        html += '<div class="task-detail-head">';
        html += '<div class="task-title-box">' +
            '<span class="task-title-line1">任务详情</span>' +
            '<span class="task-title-line2">' + escHtml(task.title || '') + '</span>' +
        '</div>';
        if (satisfied) {
            html += '<div class="task-deliverable" title="该任务已满足交付条件">' +
                '<div class="task-stamp">' +
                    '<span class="task-stamp-ring"></span>' +
                    '<svg class="task-stamp-check" viewBox="0 0 24 24"><path d="M5 13 L10 18 L19 6"/></svg>' +
                '</div>' +
                '<span class="task-deliverable-label">可交付</span>' +
            '</div>';
        }
        html += '</div>';

        // 描述（角标伸缩）
        html += '<div class="task-desc-box">';
        html += escHtml(task.description || '');
        html += '<span class="corner-horizontal top-left"></span><span class="corner-horizontal top-right"></span>';
        html += '<span class="corner-horizontal bottom-left"></span><span class="corner-horizontal bottom-right"></span>';
        html += '<span class="corner-vertical top-left"></span><span class="corner-vertical top-right"></span>';
        html += '<span class="corner-vertical bottom-left"></span><span class="corner-vertical bottom-right"></span>';
        html += '</div>';

        // 需求区
        html += '<div class="task-requirement-area">';
        var reqI = 0;

        if (task.stageReq) {
            html += '<div class="task-requirement" data-i="' + reqI + '">';
            html += '<div class="task-requirement-inner">';
            html += '<div class="scroll-track"></div>';
            html += '<div class="task-requirement-title stage"></div>';
            html += '<div class="task-requirement-stage-name">' + escHtml(task.stageReq.name || '') + '</div>';
            html += '</div>';
            if (task.stageReq.difficulty) {
                html += '<span class="task-difficulty-label" data-difficulty="' + escAttr(task.stageReq.difficulty) + '">' + escHtml(task.stageReq.difficulty) + '</span>';
            }
            html += '</div>';
            reqI++;
        }

        if (task.itemReqs && task.itemReqs.length > 0) {
            var kind = task.itemReqs[0].kind || 'submit';
            var titleClass = kind === 'contain' ? 'contain' : 'submit';
            html += '<div class="task-item-requirement" data-i="' + reqI + '">';
            html += '<div class="task-item-requirement-inner">';
            html += '<div class="scroll-track"></div>';
            html += '<div class="task-requirement-title ' + titleClass + '"></div>';
            html += '<div class="task-requirement-items">';
            for (var ir = 0; ir < task.itemReqs.length; ir++) {
                html += itemIconHtml(task.itemReqs[ir], undefined, ir);
            }
            html += '</div></div></div>';
            reqI++;
        }

        if (task.npcName) {
            html += '<div class="task-npc" data-i="' + reqI + '">';
            html += '<div class="task-npc-left">';
            html += '<div class="scroll-track"></div>';
            html += '<div class="task-npc-title"></div>';
            html += '<div class="task-npc-name"><span>' + escHtml(task.npcName) + '</span></div>';
            html += '</div>';
            html += '<div class="task-npc-avatar"><img src="' + avatarUrl(task.npcName) + '" onerror="this.onerror=function(){this.onerror=null;this.style.visibility=\'hidden\'};this.src=\'' + defaultAvatarUrl() + '\';" alt=""></div>';
            html += '</div>';
            reqI++;
        }

        html += '</div>'; // .task-requirement-area

        // 共享判定条件进度（conditions，可选；AS2 conditionsProgress 回 {label,cur,target}，
        // 与成就进度同口径——任务系统借成就表达力后的 UI 复用面）。
        // cur 是运行态读数：缓存命中时由 maybeRefreshRuntime 后台复查 + patchCondRows 就地刷新。
        if (task.conditions && task.conditions.length > 0) {
            html += '<div class="task-cond-area">';
            for (var ci = 0; ci < task.conditions.length; ci++) {
                var cond = task.conditions[ci] || {};
                var pr = condProgress(cond);
                html += '<div class="task-cond-row' + (pr.done ? ' done' : '') + '">' +
                    '<span class="task-cond-label">' + escHtml(cond.label || '') + '</span>' +
                    '<span class="task-cond-count">' + pr.cur + '/' + pr.target + '</span>' +
                    '<span class="task-cond-bar"><span class="task-cond-fill" style="width:' + pr.pct + '%"></span></span>' +
                    '</div>';
            }
            html += '</div>';
        }

        // 奖励
        if (task.rewards && task.rewards.length > 0) {
            html += '<div class="task-reward-section">';
            html += '<div class="task-reward-box"><span>任务奖励</span></div>';
            html += '<div class="task-reward-items">';
            for (var r = 0; r < task.rewards.length; r++) {
                html += itemIconHtml(task.rewards[r], undefined, r);
            }
            html += '</div></div>';
        }

        // 操作区（交付 / 前往 / 放弃）。配色纪律：功能按钮黑白灰，主次靠「填充 vs 描边」分层，不用橙。
        // 主操作按 finishRemote / finishNavigable 三态切换（data-act 决定点击行为）：
        //   满足+远程        → 「交付任务」直接远程交付（deliver）
        //   满足+非远程+可前往 → 「前往交付」一键跳转到 NPC 地图（navigate，复用地图跳转）
        //   满足+非远程+不可前往 → 「前往「NPC」交付」禁用（区域未解锁/战斗地图，需手动前往）
        //   未满足            → 「尚未满足交付条件」禁用
        var isMain = (summary && summary.type === '主线') || task.type === '主线';
        var ds = computeDeliverState(task, summary);
        html += '<div class="task-detail-actions">';
        html += '<button class="task-act-btn task-act-deliver" type="button" data-act="' + ds.act + '"' +
            (ds.enabled ? '' : ' disabled') +
            (ds.titleText ? ' title="' + escAttr(ds.titleText) + '"' : '') + '>' + escHtml(ds.label) + '</button>';
        html += '<button class="task-act-btn task-act-abandon" type="button"' +
            (isMain ? ' disabled title="主线任务无法放弃"' : '') + '>放弃任务</button>';
        html += '</div>';

        _rightEl.innerHTML = html;
    }

    // ═══════════════════════════════════════════════════════════
    // 事件日志 / 任务树（WS6）
    //   静态目录 task-catalog.json（build 派生，web 直读，零 AS2 传输）+ taskTreeState 进度小叠加
    //   → 渲染各链已完成/进行中节点；点节点看明细（明细来自 catalog）；「重播对话」命令回传 AS2
    //   由 _root.SetDialogue 在原版对话框播（成功关面板让对话框可见）。
    // ═══════════════════════════════════════════════════════════
    function enterLogTab() {
        var session = _session;
        _treeEl.innerHTML = '<div class="tlv-loading">加载任务树…</div>';
        if (!_logSelectedId) _logDetailEl.innerHTML = '<div class="task-empty-hint">从左侧任务树选择一个任务查看详情</div>';
        loadCatalog(function(cat) {
            if (session !== _session || _tab !== 'log') return;
            if (!cat) { _treeEl.innerHTML = '<div class="tlv-loading tlv-error">任务目录加载失败</div>'; return; }
            requestTreeState(function(state) {
                if (session !== _session || _tab !== 'log') return;
                if (!state) {
                    // 区分「桥/超时失败」与「真没记录」：失败给可重试错误态，别误导成"无任务记录"。
                    _treeState = null;
                    var errMsg = '<div class="tlv-loading tlv-error">任务进度加载失败（请重开面板重试）</div>';
                    _treeEl.innerHTML = errMsg;
                    if (_chartCanvasEl) _chartCanvasEl.innerHTML = errMsg;
                    return;
                }
                _treeState = state;
                renderActiveLogView();
            });
        });
    }

    // 加载 build 派生的静态任务目录（不可变，只 fetch 一次，模块级缓存）。
    // 测试钩子：harness 可预置 window.__TASK_CATALOG 跳过 fetch。
    function loadCatalog(cb) {
        if (_catalogState === 'ready') { cb(_catalog); return; }
        if (typeof window !== 'undefined' && window.__TASK_CATALOG) {
            _catalog = window.__TASK_CATALOG; _catalogState = 'ready'; cb(_catalog); return;
        }
        _catalogWaiters.push(cb);
        if (_catalogState === 'loading') return;
        _catalogState = 'loading';
        var flush = function(ok) {
            var ws = _catalogWaiters; _catalogWaiters = [];
            for (var i = 0; i < ws.length; i++) ws[i](ok ? _catalog : null);
        };
        try {
            fetch('modules/tasks/task-catalog.json').then(function(r) {
                if (!r.ok) throw new Error('http ' + r.status);
                return r.json();
            }).then(function(json) {
                _catalog = json; _catalogState = 'ready'; flush(true);
            })['catch'](function() {
                _catalogState = 'error'; flush(false);
            });
        } catch (e) {
            _catalogState = 'error'; flush(false);
        }
    }

    // 进度小叠加（只读存档态）：链进度 + 已完成 id 集 + 进行中 id 集。
    function requestTreeState(cb) {
        var session = _session;
        sendPanelMsg('treeState', null, function(data) {
            if (session !== _session) return;
            if (!data || !data.success) { cb(null); return; }
            cb({
                chainsProgress: data.chainsProgress || {},
                finished: toIdSet(data.finished),
                active: toIdSet(data.active)
            });
        });
    }
    function toIdSet(arr) {
        var set = Object.create(null);
        if (arr && arr.length) for (var i = 0; i < arr.length; i++) set[String(arr[i])] = 1;
        return set;
    }

    // 渲染任务树：每个有进展的链一段，节点按序号；状态 = 进行中 / 已完成。
    function renderTree() {
        if (!_catalog || !_treeState) return;
        var fin = _treeState.finished, act = _treeState.active;
        var html = '';
        var anyChain = false;

        // 有序号链（含主线），主线置顶，其余按五类序
        var names = Object.keys(_catalog.chains || {});
        names.sort(function(a, b) {
            if (a === '主线') return -1; if (b === '主线') return 1;
            return ((CATEGORY_ORDER[CATEGORY_MAP[a]] != null ? CATEGORY_ORDER[CATEGORY_MAP[a]] : 9)
                  - (CATEGORY_ORDER[CATEGORY_MAP[b]] != null ? CATEGORY_ORDER[CATEGORY_MAP[b]] : 9));
        });
        for (var n = 0; n < names.length; n++) {
            var nodes = collectChainNodes(_catalog.chains[names[n]], fin, act);
            if (!nodes.length) continue;
            anyChain = true;
            html += renderChainSection(names[n], nodes);
        }
        // 无序号链（委托等）：事件日志比原版树更包容，已完成/进行中也展示
        var uns = _catalog.chainsUnsequenced || {};
        var unames = Object.keys(uns);
        for (var u = 0; u < unames.length; u++) {
            var unodes = collectChainNodes(uns[unames[u]], fin, act);
            if (!unodes.length) continue;
            anyChain = true;
            html += renderChainSection(unames[u], unodes);
        }

        _treeEl.innerHTML = anyChain ? html : '<div class="tlv-loading">暂无已完成或进行中的任务记录</div>';
    }

    function collectChainNodes(ids, fin, act) {
        var nodes = [];
        if (!ids) return nodes;
        for (var i = 0; i < ids.length; i++) {
            var idk = String(ids[i]);
            if (act[idk]) nodes.push({ id: idk, state: 'active' });
            else if (fin[idk]) nodes.push({ id: idk, state: 'done' });
        }
        return nodes;
    }

    function renderChainSection(name, nodes) {
        var cat = CATEGORY_MAP[name] || '其他';
        var html = '<div class="tlv-chain" data-cat="' + escAttr(cat) + '">';
        html += '<div class="tlv-chain-head"><span class="tlv-chain-dot"></span>' + escHtml(name) +
            '<span class="tlv-chain-count">' + nodes.length + '</span></div>';
        html += '<div class="tlv-nodes">';
        for (var i = 0; i < nodes.length; i++) {
            var node = nodes[i];
            var t = _catalog.tasks[node.id];
            var title = (t && t.title) ? t.title : ('任务 ' + node.id);
            var sel = (node.id === _logSelectedId) ? ' selected' : '';
            html += '<button type="button" class="tlv-node ' + node.state + sel + '" data-task-id="' + escAttr(node.id) + '">' +
                '<span class="tlv-node-state"></span>' +
                '<span class="tlv-node-title">' + escHtml(title) + '</span>' +
            '</button>';
        }
        html += '</div></div>';
        return html;
    }

    function onTreeClick(e) {
        var t = e.target;
        while (t && t !== _treeEl && !(t.classList && t.classList.contains('tlv-node'))) t = t.parentNode;
        if (!t || t === _treeEl || !t.classList || !t.classList.contains('tlv-node')) return;
        var id = t.getAttribute('data-task-id');
        if (id) selectLogNode(id);
    }

    function selectLogNode(id) {
        _logSelectedId = String(id);
        var nodes = _treeEl.querySelectorAll('.tlv-node');
        for (var i = 0; i < nodes.length; i++) {
            nodes[i].classList.toggle('selected', nodes[i].getAttribute('data-task-id') === _logSelectedId);
        }
        // 图表视图：同步高亮选中六边形并滚动入视
        if (_chartCanvasEl) {
            var hexes = _chartCanvasEl.querySelectorAll('.tlv-hex'), selHex = null;
            for (var h = 0; h < hexes.length; h++) {
                var on = (hexes[h].getAttribute('data-task-id') === _logSelectedId);
                hexes[h].classList.toggle('selected', on);
                if (on) selHex = hexes[h];
            }
            if (selHex && _logView === 'chart' && selHex.scrollIntoView) {
                try { selHex.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) { selHex.scrollIntoView(); }
            }
        }
        renderLogDetail(_logSelectedId);
    }

    // 日志明细：复用 mine 详情的需求/奖励 HTML 结构（read-only，无交付/放弃），加对话回放按钮。
    function renderLogDetail(id) {
        var t = _catalog && _catalog.tasks[id];
        if (!t) { _logDetailEl.innerHTML = '<div class="task-empty-hint">无任务数据</div>'; return; }
        // 二态：进行中 / 已完成（未接取=locked 不进此面板）。
        var st = (_treeState && _treeState.active[id]) ? 'active' : ((_treeState && _treeState.finished[id]) ? 'done' : 'locked');
        // 防剧透：未接取(locked)任务绝不泄露标题/描述/需求/奖励/对话——只给占位。图表已只含已接取节点，
        // 此为纵深防御（即便经 QA 钩子/异常态选中 locked id 也不漏内容）。
        if (st === 'locked') {
            _logDetailEl.innerHTML = '<div class="task-detail-head"><div class="task-title-box">' +
                '<span class="task-title-line1">未接取</span>' +
                '<span class="task-title-line2">完成前置任务后解锁</span></div>' +
                '<div class="tlv-detail-badge locked">未接取</div></div>';
            return;
        }
        var html = '';
        html += '<div class="task-detail-head"><div class="task-title-box">' +
            '<span class="task-title-line1">' + escHtml(t.type || '任务') + '</span>' +
            '<span class="task-title-line2">' + escHtml(t.title || '') + '</span></div>';
        var stLabel = (st === 'active') ? '进行中' : '已完成';
        html += '<div class="tlv-detail-badge ' + st + '">' + stLabel + '</div></div>';

        html += '<div class="task-desc-box">' + escHtml(t.description || '') +
            '<span class="corner-horizontal top-left"></span><span class="corner-horizontal top-right"></span>' +
            '<span class="corner-horizontal bottom-left"></span><span class="corner-horizontal bottom-right"></span>' +
            '<span class="corner-vertical top-left"></span><span class="corner-vertical top-right"></span>' +
            '<span class="corner-vertical bottom-left"></span><span class="corner-vertical bottom-right"></span></div>';

        html += '<div class="task-requirement-area">';
        var reqI = 0;
        if (t.stageReq) {
            html += '<div class="task-requirement" data-i="' + reqI + '"><div class="task-requirement-inner">' +
                '<div class="scroll-track"></div><div class="task-requirement-title stage"></div>' +
                '<div class="task-requirement-stage-name">' + escHtml(t.stageReq.name || '') + '</div></div>';
            if (t.stageReq.difficulty) html += '<span class="task-difficulty-label" data-difficulty="' + escAttr(t.stageReq.difficulty) + '">' + escHtml(t.stageReq.difficulty) + '</span>';
            html += '</div>'; reqI++;
        }
        if (t.itemReqs && t.itemReqs.length) {
            var titleClass = (t.itemReqs[0].kind === 'contain') ? 'contain' : 'submit';
            html += '<div class="task-item-requirement" data-i="' + reqI + '"><div class="task-item-requirement-inner">' +
                '<div class="scroll-track"></div><div class="task-requirement-title ' + titleClass + '"></div><div class="task-requirement-items">';
            for (var ir = 0; ir < t.itemReqs.length; ir++) html += itemIconHtml(t.itemReqs[ir], undefined, ir);
            html += '</div></div></div>'; reqI++;
        }
        if (t.npcName) {
            html += '<div class="task-npc" data-i="' + reqI + '"><div class="task-npc-left"><div class="scroll-track"></div>' +
                '<div class="task-npc-title"></div><div class="task-npc-name"><span>' + escHtml(t.npcName) + '</span></div></div>' +
                '<div class="task-npc-avatar"><img src="' + avatarUrl(t.npcName) + '" onerror="this.onerror=function(){this.onerror=null;this.style.visibility=\'hidden\'};this.src=\'' + defaultAvatarUrl() + '\';" alt=""></div></div>';
            reqI++;
        }
        html += '</div>';

        if (t.rewards && t.rewards.length) {
            html += '<div class="task-reward-section"><div class="task-reward-box"><span>任务奖励</span></div><div class="task-reward-items">';
            for (var r = 0; r < t.rewards.length; r++) html += itemIconHtml(t.rewards[r], undefined, r);
            html += '</div></div>';
        }

        // 剧情对话回放（轻量内联文本）：仅显示玩家【已经历过】的对话，避免回放未到达的剧情=剧透/语义不通。
        //   接取对话：已接取(进行中 active 或 已完成 done) 才显示；
        //   完成对话：仅已完成(done) 才显示（未完成时不该出现「完成对话」——修真机发现的困惑）。
        // 对话文本仍留 AS2，点击才按需回传渲染到下方 .tlv-dialogue，不关面板，体验连续。
        var accepted = (st === 'active' || st === 'done');
        var showGet = t.hasGetConv && accepted;
        var showFinish = t.hasFinishConv && (st === 'done');
        if (showGet || showFinish) {
            html += '<div class="tlv-replay-actions">';
            if (showGet) html += '<button type="button" class="tlv-replay-btn" data-which="get" data-task-id="' + escAttr(id) + '">接取对话</button>';
            if (showFinish) html += '<button type="button" class="tlv-replay-btn" data-which="finish" data-task-id="' + escAttr(id) + '">完成对话</button>';
            html += '<button type="button" class="tlv-dia-mode-btn" data-dialogue-mode-toggle="1">' +
                dialogueModeButtonText() + '</button>';
            html += '</div>';
            html += '<div class="tlv-dialogue"></div>';
        }

        _logDetailEl.innerHTML = html;
    }

    function onLogDetailClick(e) {
        var t = e.target;
        // 简略/详细立绘切换：只切 class + 持久化，不重新拉对话（立绘 DOM 已在，自适应槽尺寸）。
        var mt = t;
        while (mt && mt !== _logDetailEl && !(mt.classList && mt.classList.contains('tlv-dia-mode-btn'))) mt = mt.parentNode;
        if (mt && mt.classList && mt.classList.contains('tlv-dia-mode-btn')) {
            toggleDialogueMode();
            return;
        }
        while (t && t !== _logDetailEl && !(t.classList && t.classList.contains('tlv-replay-btn'))) t = t.parentNode;
        if (!t || t === _logDetailEl || !t.classList || !t.classList.contains('tlv-replay-btn')) return;
        if (t.disabled || t.classList.contains('task-btn-pending')) return;
        onReplayDialogue(t.getAttribute('data-task-id'), t.getAttribute('data-which'), t);
    }

    // 重播对话（轻量内联文本）：按需回传单任务对话行，渲染到详情下方 .tlv-dialogue，不关面板。
    function onReplayDialogue(taskId, which, btn) {
        if (!taskId) return;
        var allBtns = _logDetailEl.querySelectorAll('.tlv-replay-btn');
        for (var i = 0; i < allBtns.length; i++) allBtns[i].classList.remove('active');
        if (btn) { btn.classList.add('active'); btn.classList.add('task-btn-pending'); }
        var dia = _logDetailEl.querySelector('.tlv-dialogue');
        if (dia) dia.innerHTML = '<div class="tlv-dia-empty">加载对话…</div>';
        var reqSession = _session;
        var reqSelected = _logSelectedId;
        sendPanelMsg('replayDialogue', { taskId: idForRequest(taskId), which: which || 'get' }, function(data) {
            if (btn) btn.classList.remove('task-btn-pending');
            if (reqSession !== _session || _logSelectedId !== reqSelected) return; // 已切走/换节点
            var dia2 = _logDetailEl.querySelector('.tlv-dialogue');
            if (!dia2) return;
            if (!data || !data.success || !data.lines || !data.lines.length) {
                dia2.innerHTML = '<div class="tlv-dia-empty">' + ((data && data.error === 'no_dialogue') ? '该任务无此对话' : '无法加载对话') + '</div>';
                return;
            }
            renderDialogueReplay(dia2, data.lines, data.heroPortrait);
        });
    }
    // 对话文本含 AS2 htmlText 标记（如 $PC_TITLE→HeroUtil.getHeroTitle() 回的 <FONT COLOR=...>动态称号</FONT>）。
    // 复用全项目统一的 PanelTooltip.convertAS2Html：FONT(color/size/face)→span style、B/I/U、BR、P align，
    // 且带颜色/字号/face 白名单校验（安全）。PanelTooltip 缺失时退回 escHtml（不渲染但不破坏）。
    function dialogueHtml(s) {
        if (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.convertAS2Html) return PanelTooltip.convertAS2Html(s);
        return escHtml(s);
    }
    function renderDialogueLines(lines) {
        var html = '';
        for (var i = 0; i < lines.length; i++) {
            var ln = lines[i] || {};
            html += '<div class="tlv-dia-line">';
            if (ln.speaker) {
                html += '<div class="tlv-dia-head"><span class="tlv-dia-speaker">' + dialogueHtml(ln.speaker) + '</span>';
                if (ln.sub) html += '<span class="tlv-dia-sub">' + dialogueHtml(ln.sub) + '</span>';
                html += '</div>';
            }
            html += '<div class="tlv-dia-text">' + dialogueHtml(ln.text || '') + '</div>';
            html += '</div>';
        }
        return html;
    }
    function renderDialogueReplay(container, lines, heroPortrait, options) {
        options = options || {};
        if (typeof DialogueView !== 'undefined' && DialogueView && DialogueView.render) {
            var result = DialogueView.render(container, lines, {
                renderHtml: dialogueHtml,
                heroPortrait: heroPortrait || null,
                mode: _dialogueMode,
                staged: options.staged === true,
                autoScroll: options.autoScroll === true,
                stagedDelayMs: options.stagedDelayMs,
                stagedInitialDelayMs: options.stagedInitialDelayMs
            });
            if (result && result.catch) {
                result.catch(function() {
                    container.innerHTML = renderDialogueLines(lines);
                    container.setAttribute('data-dialogue-mode', _dialogueMode);
                });
            }
            return;
        }
        container.innerHTML = renderDialogueLines(lines);
        container.classList.add('cf-dialogue');
        container.setAttribute('data-dialogue-mode', _dialogueMode);
    }
    // catalog 用 String id 键；AS2 tasks 用数字 id。回传时尽量还原数字（与 AS2 一致）。
    function idForRequest(id) {
        var n = Number(id);
        return (!isNaN(n) && String(n) === String(id)) ? n : id;
    }

    // ═══════════════════════════════════════════════════════════
    // 副本任务（委托任务）tab —— 旧 FLA Symbol 1873 的 web 等价。
    //   严格 NPC 领取：入口由 AS2 NPC 交互发 openWebDungeon → onOpen initData{view,taskId}。
    //   左侧仅难度档（普通/挑战），不浏览其他副本；进图写操作走 dungeonEnter（C# 准入授权，AS2 执行进关）。
    // ═══════════════════════════════════════════════════════════
    function loadDungeonPosters(cb) {
        if (_dungeonPosters !== null) { cb(); return; }
        fetch('assets/dungeon-posters/manifest.json').then(function(r) { return r.json(); }).then(function(j) {
            _dungeonPosters = {};
            var arr = (j && j.posters) || [];
            for (var i = 0; i < arr.length; i++) _dungeonPosters[arr[i]] = 1;
            cb();
        })['catch'](function() { _dungeonPosters = {}; cb(); });
    }
    function dungeonPosterUrl(imageurl) {
        if (!imageurl) return '';
        var base = String(imageurl).split('/').pop().replace(/\.swf$/i, '');
        if (_dungeonPosters && _dungeonPosters[base]) return 'assets/dungeon-posters/' + base + '.png';
        return '';
    }
    function enterDungeonTab() {
        if (_dungeonTaskId == null) {
            _dungeonViewEl.innerHTML = '<div class="dgn-empty"><div class="dgn-empty-icon">⚑</div>' +
                '<div class="dgn-empty-text">前往游戏世界中的 NPC 处领取副本任务</div></div>';
            return;
        }
        _dungeonViewEl.innerHTML = '<div class="dgn-loading">加载副本…</div>';
        var reqSession = _session;
        var reqTask = _dungeonTaskId;
        // 挑战追加奖励存于静态 catalog（dungeon.challenge.rewards；AS2 dungeonDetail 不回传
        // challenge.rewards）。懒加载完成后重渲补齐挑战档奖励区。
        loadCatalog(function() {
            if (reqSession === _session && _tab === 'dungeon' && _dungeonTaskId === reqTask && _dungeonDetail) renderDungeon();
        });
        loadDungeonPosters(function() {
            if (reqSession !== _session || _tab !== 'dungeon' || _dungeonTaskId !== reqTask) return;
            sendPanelMsg('dungeonDetail', { taskId: idForRequest(reqTask) }, function(data) {
                if (reqSession !== _session || _tab !== 'dungeon' || _dungeonTaskId !== reqTask) return;
                if (!data || !data.success || !data.detail) {
                    _dungeonViewEl.innerHTML = '<div class="dgn-empty"><div class="dgn-empty-text">无法加载副本信息' +
                        ((data && data.error) ? '（' + escHtml(data.error) + '）' : '') + '</div></div>';
                    return;
                }
                _dungeonDetail = data.detail;
                _dungeonMode = 'normal';
                renderDungeon();
                loadDungeonDialogue();
            });
        });
    }
    // 委托简报对话（接取前可见，去防剧透 gate）；renderDungeon 重建 .dgn-dialogue 后调本函数填回。
    function loadDungeonDialogue() {
        var dia = _dungeonViewEl.querySelector('.dgn-dialogue');
        if (!dia || _dungeonTaskId == null) return;
        var reqSession = _session;
        var reqTask = _dungeonTaskId;
        sendPanelMsg('dungeonBriefing', { taskId: idForRequest(reqTask) }, function(d2) {
            if (reqSession !== _session || _tab !== 'dungeon' || _dungeonTaskId !== reqTask) return;
            var dd = _dungeonViewEl.querySelector('.dgn-dialogue');
            if (!dd) return;
            if (!d2 || !d2.success || !d2.lines || !d2.lines.length) {
                dd.innerHTML = '<div class="tlv-dia-empty">' + ((d2 && d2.error === 'no_dialogue') ? '无委托对话' : '无法加载对话') + '</div>';
                return;
            }
            renderDialogueReplay(dd, d2.lines, d2.heroPortrait, { staged: true, autoScroll: true });
        });
    }
    function dungeonLimitChips(keys) {
        if (!keys || !keys.length) return '<span class="dgn-nolimit">无特殊限制</span>';
        var html = '';
        for (var i = 0; i < keys.length; i++) {
            html += '<span class="dgn-limit-chip">✓ ' + escHtml(LIMITATION_DESC[keys[i]] || keys[i]) + '</span>';
        }
        return html;
    }
    function dungeonRewardsHtml(rewards) {
        var html = '';
        for (var i = 0; i < rewards.length; i++) {
            var reward = rewards[i];
            var name, count, icon;
            if (reward && typeof reward === 'object') {
                name = reward.name || '';
                count = reward.count != null ? reward.count : '';
                icon = reward.icon || reward.iconName || name;
            } else {
                var parts = String(reward).split('#');
                name = parts[0];
                count = parts[1] != null ? parts[1] : '';
                icon = name;
            }
            html += '<span class="dgn-reward">' + itemIconHtml({ name: name, count: '', icon: icon }) + '<span class="dgn-reward-name">' + escHtml(name) + '</span>' +
                (count !== '' ? '<span class="dgn-reward-x">×' + escHtml(String(count)) + '</span>' : '') + '</span>';
        }
        return html;
    }
    function dungeonTiersOf(d) {
        if (!d) return [];
        if (Array.isArray(d.challenges)) return d.challenges;
        if (d.hasChallenge) {
            return [{
                id: 'challenge',
                label: '',
                subtitle: '',
                difficulty: d.challengeDifficulty || '',
                limits: Array.isArray(d.challengeLimits) ? d.challengeLimits : [],
                recommendedLevel: '',
                description: ''
            }];
        }
        return [];
    }
    function renderDungeon() {
        var d = _dungeonDetail;
        if (!d) return;
        var tiers = dungeonTiersOf(d);
        var mode = _dungeonMode;
        var activeTier = null;
        var activeTierIdx = -1;
        if (mode !== 'normal') {
            for (var ti = 0; ti < tiers.length; ti++) {
                if (tiers[ti] && tiers[ti].id === mode) {
                    activeTier = tiers[ti];
                    activeTierIdx = ti;
                    break;
                }
            }
            if (!activeTier && mode === 'challenge' && tiers.length > 0) {
                activeTier = tiers[0];
                activeTierIdx = 0;
                mode = activeTier.id;
            }
            if (!activeTier) mode = 'normal';
        }
        _dungeonMode = mode;
        var limits = activeTier ? (activeTier.limits || []) : d.normalLimits;
        var diff = activeTier ? (activeTier.difficulty || '') : d.stageDifficulty;
        var briefDetail = d;
        if (activeTier && (activeTier.recommendedLevel || activeTier.description)) {
            briefDetail = Object.assign({}, d);
            if (activeTier.recommendedLevel) briefDetail.recommendedLevel = activeTier.recommendedLevel;
            if (activeTier.description) briefDetail.description = activeTier.description;
        }
        // 挑战追加奖励：AS2 只在挑战通关结算时叠加（TaskRewardCommit concat），运行态 detail 不含；
        // 从同源 data/task/*.json 派生的静态 catalog 读取，按档位从低到高级联累加显示为独立追加区。
        var challengeRewards = null;
        if (activeTier && _catalog && _catalog.tasks) {
            var catTask = _catalog.tasks[String(_dungeonTaskId)];
            var catDgn = catTask && catTask.dungeon;
            if (catDgn && Array.isArray(catDgn.challenges) && catDgn.challenges.length > 0) {
                var catIdx = activeTierIdx;
                for (var ci = 0; ci < catDgn.challenges.length; ci++) {
                    if (catDgn.challenges[ci] && catDgn.challenges[ci].id === activeTier.id) {
                        catIdx = ci;
                        break;
                    }
                }
                if (catIdx >= 0 && catIdx < catDgn.challenges.length) {
                    var acc = [];
                    for (var ri = 0; ri <= catIdx; ri++) {
                        var tr = catDgn.challenges[ri] && catDgn.challenges[ri].rewards;
                        if (Array.isArray(tr) && tr.length) acc = acc.concat(tr);
                    }
                    if (acc.length) challengeRewards = acc;
                }
            } else if (catDgn && catDgn.challenge) {
                challengeRewards = catDgn.challenge.rewards;
            }
        }
        var poster = dungeonPosterUrl(d.imageurl);
        var kGate = (d.kDeposit <= 0) || d.affordVCoin;
        var canEnter = d.affordMoney && d.levelOk && kGate && (mode === 'normal' || activeTier !== null);

        var blockReason = '';
        if (!d.levelOk) blockReason = '等级不足（需 ' + d.restrictedLevel + ' 级）';
        else if (!d.affordMoney) blockReason = '金钱不足（需 ' + d.deposit + '）';
        else if (d.kDeposit > 0 && !d.affordVCoin) blockReason = 'K点不足（需 ' + d.kDeposit + '）';

        var normalName = d.normalLabel || '普通副本';
        var normalSub = d.normalSubtitle || d.stageDifficulty || '标准';
        var modeList = '<button class="dgn-mode' + (mode === 'normal' ? ' active' : '') + '" data-mode="normal" type="button">' +
            '<span class="dgn-mode-name">' + escHtml(normalName) + '</span><span class="dgn-mode-diff">' + escHtml(normalSub) + '</span></button>';
        for (var bi = 0; bi < tiers.length; bi++) {
            var tier = tiers[bi];
            if (!tier) continue;
            var tierName = tier.label || '进入挑战';
            var tierSub = tier.subtitle || tier.difficulty || '';
            modeList += '<button class="dgn-mode dgn-mode-challenge' + (activeTier === tier ? ' active' : '') + '" data-mode="' + escAttr(tier.id) + '" type="button">' +
                '<span class="dgn-mode-name">' + escHtml(tierName) + '</span><span class="dgn-mode-diff">' + escHtml(tierSub) + '</span></button>';
        }

        var costBits = '<span class="dgn-cost' + (d.affordMoney ? '' : ' bad') + '">契约金 ' + d.deposit + '</span>';
        if (d.kDeposit > 0) costBits += '<span class="dgn-cost' + (d.affordVCoin ? '' : ' bad') + '">K点 ' + d.kDeposit + '</span>';
        var posterBg = poster
            ? '<div class="dgn-left-poster-bg"><img src="' + escAttr(poster) + '" alt=""/></div>'
            : '<div class="dgn-left-poster-bg dgn-left-poster-none">WANTED</div>';
        var missionInfo = (typeof MissionBriefView !== 'undefined' && MissionBriefView.render)
            ? MissionBriefView.render({
                detail: briefDetail,
                difficulty: diff,
                limits: limits,
                limitsHtml: dungeonLimitChips,
                rewardsHtml: dungeonRewardsHtml,
                extraRewards: challengeRewards,
                extraRewardsTitle: '挑战追加奖励',
                escHtml: escHtml,
                dialogueHtml: dialogueHtml,
                dialogueMode: _dialogueMode,
                dialogueButtonText: dialogueModeButtonText()
            })
            : '<div class="dgn-info"><div class="dgn-name">' + escHtml(d.title || d.stageName || '副本任务') + '</div></div>';

        _dungeonViewEl.innerHTML =
            '<div class="dgn-shell">' +
                '<div class="dgn-left">' +
                    posterBg +
                    '<div class="dgn-left-title">难度选择</div>' +
                    '<div class="dgn-mode-list">' + modeList + '</div>' +
                    '<div class="dgn-cost-row">' + costBits + '</div>' +
                    '<div class="dgn-actions">' +
                        '<button class="dgn-enter-btn" id="dgn-enter" type="button"' + (canEnter ? '' : ' disabled') + (blockReason ? ' title="' + escAttr(blockReason) + '"' : '') + '>' +
                            (activeTier ? '进入挑战' : '开始副本') + '</button>' +
                        '<button class="dgn-cancel-btn" id="dgn-cancel" type="button">取消</button>' +
                    '</div>' +
                    (blockReason ? '<div class="dgn-block-reason">' + escHtml(blockReason) + '</div>' : '') +
                    (d.alreadyActive ? '<div class="dgn-active-note">该委托已在进行中</div>' : '') +
                '</div>' +
                '<div class="dgn-right">' +
                    missionInfo +
                '</div>' +
            '</div>';
    }
    function onDungeonViewClick(e) {
        var t = e.target;
        var toggleBtn = t.closest ? t.closest('[data-dialogue-mode-toggle]') : null;
        if (toggleBtn && _dungeonViewEl.contains(toggleBtn)) { toggleDialogueMode(); return; }
        var modeBtn = t.closest ? t.closest('.dgn-mode') : null;
        if (modeBtn && _dungeonViewEl.contains(modeBtn)) {
            var m = modeBtn.getAttribute('data-mode');
            if (m && m !== _dungeonMode) { _dungeonMode = m; renderDungeon(); loadDungeonDialogue(); }
            return;
        }
        if (t.closest && t.closest('#dgn-cancel')) { requestClose(); return; }
        if (t.closest && t.closest('#dgn-enter')) { doDungeonEnter(); return; }
    }
    function doDungeonEnter() {
        if (_busy || _dungeonTaskId == null || !_dungeonDetail) return;
        var mode = _dungeonMode;
        var reqSession = _session;
        var reqTask = _dungeonTaskId;
        beginOp();
        sendPanelMsg('dungeonEnter', { taskId: idForRequest(reqTask), mode: mode }, function(data) {
            endOp();
            if (reqSession !== _session) return;
            if (data && data.success && data.entered) {
                // 权威结果音：副本接受并进图成功（AS2 已扣费+AddTask）；关面板交还 Flash，不再播 back
                if (window.BootstrapAudio) window.BootstrapAudio.cue('success');
                // 进图成功：AS2 已扣费+AddTask+触发场景淡出跳转，关面板交还 Flash
                Panels.close();
                Bridge.send({ type: 'panel', panel: 'tasks', cmd: 'close', panelInstanceId: _closePanelInstanceId });
                return;
            }
            var err = (data && data.error) || 'unknown';
            var msg = ({
                insufficient_money: '金钱不足，无法支付契约金',
                insufficient_level: '等级不足，无法领取该委托',
                insufficient_kpoint: 'K点不足',
                stage_not_found: '副本关卡数据缺失',
                locked: '该副本尚未解锁，请先满足选关地图上的解锁条件',
                pending_stage_settlement: '上一关结算尚未完成，请关闭面板查看结算状态；若仍无响应，请导出诊断包反馈',
                no_challenge: '该副本无挑战模式',
                invalid_mode: '无效的副本难度档位',
                invalid_difficulty: '无效的副本难度',
                not_dungeon_task: '非副本任务',
                disconnected: '连接已断开'
            })[err] || ('进入失败（' + err + '）');
            toast(msg, 'error');
        });
    }

    // 渲染当前 log 子视图（列表 / 图表），由 enterLogTab 与切换共用
    function renderActiveLogView() {
        if (_logView === 'chart') renderChart();
        else renderTree();
    }

    // ═══════════════════════════════════════════════════════════
    // 图表视图（BALDR SKY 风任务树）
    //   数据已证实是「主干+分支」结构（237/238 单前置、跨链边多为 主线里程碑→侧链入口），
    //   故用「拓扑深度分行 + 按链分列 + 前置连线」即可，无需重型 DAG 布局算法。
    //   委托等无序号链不在图中（无前置顺序，列表视图展示）。点节点复用列表的明细+内联对话。
    // ═══════════════════════════════════════════════════════════
    var CHART_COL_W = 112, CHART_ROW_H = 64;

    // ── 任务线配色配置（写手可改）────────────────────────────────────────────
    //   三个杠杆：rim=边框/外环色(链身份主区分)、num=数字色、face=节点面色(可选,覆盖"状态面")。
    //   默认：rim+num 区分链，face 仍由状态(已完成银/进行中白/未接取暗)驱动以保可读性。
    //   阵营链(黑铁会/铁枪会)按制作组要求=黑底白字：设 face(黑)+num(白)，状态靠辉光/暗淡体现。
    //   未列出的链回落 _default。颜色取低饱和，避免抢"焦点橙(仅提交NPC)"与状态对比。
    var CHART_CHAIN_STYLE = {
        '主线': { rim: '#dcdcdc', num: '#1a1a1a' },
        '支线': { rim: '#6fa8c7', num: '#1a1a1a' },
        '大学': { rim: '#8fb87a', num: '#1a1a1a' },
        '后勤': { rim: '#c7a86f', num: '#1a1a1a' },
        '将军': { rim: '#b8788f', num: '#1a1a1a' },
        '引导': { rim: '#9a9a9a', num: '#1a1a1a' },
        '挑战': { rim: '#c77a6f', num: '#1a1a1a' },
        '预览': { rim: '#8f8fb8', num: '#1a1a1a' },
        '异形': { rim: '#7ac7b8', num: '#1a1a1a' },
        '彩蛋': { rim: '#c79f6f', num: '#1a1a1a' },
        '废城': { rim: '#a08f7a', num: '#1a1a1a' },
        '情报': { rim: '#7a9fc7', num: '#1a1a1a' },
        // 阵营链模板（数据尚无此链，预留；底黑数字白）：
        '黑铁会': { rim: '#5a5a5a', face: '#111111', num: '#ffffff' },
        '铁枪会': { rim: '#666666', face: '#141414', num: '#ffffff' },
        '_default': { rim: '#888888', num: '#1a1a1a' }
    };
    function chainStyleOf(name) { return CHART_CHAIN_STYLE[name] || CHART_CHAIN_STYLE._default; }

    function computeChartLayout(mode) {
        if (!_catalog) return null;
        var tasks = _catalog.tasks;
        var seqChains = _catalog.chains || {};
        var chainNames = Object.keys(seqChains);
        // 防剧透：图表只纳入玩家【已接取(active)/已完成(done)】的节点（与列表视图同口径）。未接取任务
        // 既不进图、也不暴露其标题/分支结构。fin/act 来自只读存档态叠加 _treeState（缺省空集→空图）。
        var fin = (_treeState && _treeState.finished) ? _treeState.finished : Object.create(null);
        var act = (_treeState && _treeState.active) ? _treeState.active : Object.create(null);
        // inChart: id → chainName（仅 sequenced 链中已接取/已完成的节点）
        var inChart = Object.create(null);
        for (var ci = 0; ci < chainNames.length; ci++) {
            var arr = seqChains[chainNames[ci]];
            for (var k = 0; k < arr.length; k++) {
                var idk0 = String(arr[k]);
                if (act[idk0] || fin[idk0]) inChart[idk0] = chainNames[ci];
            }
        }
        // 列分配：主线居中(0)，其余交替左右
        var colOf = Object.create(null);
        colOf['主线'] = 0;
        var others = chainNames.filter(function (n) { return n !== '主线'; });
        for (var oi = 0; oi < others.length; oi++) {
            colOf[others[oi]] = ((oi % 2 === 0) ? 1 : -1) * (Math.floor(oi / 2) + 1);
        }
        // 拓扑深度（最长前置链，仅图内边）
        var depthMemo = Object.create(null);
        var depthVisiting = Object.create(null);
        function depth(id) {
            if (depthMemo[id] != null) return depthMemo[id];
            if (depthVisiting[id]) return 0; // 环检测：访问中重入→记 0（任务数据应无环，仅自卫；只缓存最终值不占位污染）
            depthVisiting[id] = 1;
            var t = tasks[id], d = 0;
            if (t && t.req) for (var r = 0; r < t.req.length; r++) {
                var rk = String(t.req[r]);
                if (inChart[rk] != null) d = Math.max(d, 1 + depth(rk));
            }
            depthVisiting[id] = 0;
            depthMemo[id] = d; return d;
        }
        var allIds = Object.keys(inChart);

        // chapter 模式过滤集合：链头/链尾 + 分支点(跨链出边) + 合并点(入度≥2) + 进行中
        var keep = null;
        if (mode === 'chapter') {
            keep = Object.create(null);
            var indeg = Object.create(null), branch = Object.create(null);
            for (var a = 0; a < allIds.length; a++) {
                var t2 = tasks[allIds[a]];
                if (t2 && t2.req) for (var rr = 0; rr < t2.req.length; rr++) {
                    var rk2 = String(t2.req[rr]);
                    if (inChart[rk2] == null) continue;
                    indeg[allIds[a]] = (indeg[allIds[a]] || 0) + 1;
                    if (inChart[rk2] !== inChart[allIds[a]]) branch[rk2] = 1; // 跨链出边 = 分支点
                }
            }
            for (var cn = 0; cn < chainNames.length; cn++) {
                var carr = seqChains[chainNames[cn]];
                // 链头/链尾取【已接取(在图内)】节点的首尾——跳过未接取节点（防剧透过滤后链可能首尾内缩）。
                var visible = [];
                for (var vi = 0; vi < carr.length; vi++) { var vk = String(carr[vi]); if (inChart[vk] != null) visible.push(vk); }
                if (visible.length) { keep[visible[0]] = 1; keep[visible[visible.length - 1]] = 1; }
            }
            for (var b = 0; b < allIds.length; b++) {
                var id2 = allIds[b];
                if (branch[id2] || (indeg[id2] || 0) >= 2 || act[id2]) keep[id2] = 1;
            }
        }

        // 节点
        var nodes = [], minCol = 0, maxCol = 0;
        for (var ii = 0; ii < allIds.length; ii++) {
            var id = allIds[ii];
            if (keep && !keep[id]) continue;
            var col = colOf[inChart[id]] || 0;
            minCol = Math.min(minCol, col); maxCol = Math.max(maxCol, col);
            var st = act[id] ? 'active' : (fin[id] ? 'done' : 'locked');
            nodes.push({ id: id, chain: inChart[id], col: col, depth: depth(id), state: st });
        }
        // y：detail 用原始 depth；chapter 用 kept 子集紧凑 rank
        if (mode === 'chapter') {
            nodes.sort(function (x, y) { return x.depth - y.depth; });
            var rank = -1, lastDepth = -999;
            for (var n = 0; n < nodes.length; n++) {
                if (nodes[n].depth !== lastDepth) { lastDepth = nodes[n].depth; rank++; }
                nodes[n].row = rank;
            }
        } else {
            for (var n2 = 0; n2 < nodes.length; n2++) nodes[n2].row = nodes[n2].depth;
        }
        // 坐标
        var maxRow = 0;
        for (var p = 0; p < nodes.length; p++) {
            nodes[p].x = (nodes[p].col - minCol) * CHART_COL_W + CHART_COL_W / 2;
            nodes[p].y = nodes[p].row * CHART_ROW_H + CHART_ROW_H / 2;
            maxRow = Math.max(maxRow, nodes[p].row);
        }
        var nodeSet = Object.create(null);
        for (var q = 0; q < nodes.length; q++) nodeSet[nodes[q].id] = nodes[q];

        // 边
        var edges = [];
        if (mode === 'chapter') {
            // 最近 kept 祖先（折叠线性段）
            for (var e = 0; e < nodes.length; e++) {
                var nid = nodes[e].id, seen = Object.create(null);
                var stack = (tasks[nid] && tasks[nid].req) ? tasks[nid].req.map(String) : [];
                while (stack.length) {
                    var anc = stack.shift();
                    if (seen[anc] || inChart[anc] == null) continue;
                    seen[anc] = 1;
                    if (nodeSet[anc]) edges.push({ from: anc, to: nid, cross: inChart[anc] !== nodes[e].chain });
                    else { var at = tasks[anc]; if (at && at.req) stack = stack.concat(at.req.map(String)); }
                }
            }
        } else {
            for (var e2 = 0; e2 < nodes.length; e2++) {
                var n3 = nodes[e2], t3 = tasks[n3.id];
                if (t3 && t3.req) for (var r3 = 0; r3 < t3.req.length; r3++) {
                    var rk3 = String(t3.req[r3]);
                    if (nodeSet[rk3]) edges.push({ from: rk3, to: n3.id, cross: inChart[rk3] !== n3.chain });
                }
            }
        }
        return {
            nodes: nodes, edges: edges, nodeSet: nodeSet,
            width: (maxCol - minCol + 1) * CHART_COL_W,
            height: (maxRow + 1) * CHART_ROW_H
        };
    }

    function edgePath(a, b) {
        var x1 = a.x, y1 = a.y, x2 = b.x, y2 = b.y, my = (y1 + y2) / 2;
        return 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + my + ' ' + x2 + ',' + my + ' ' + x2 + ',' + y2;
    }
    function chartNodeLabel(t) {
        if (t && t.chain && t.chain[1] != null) return String(t.chain[1]); // 链内序号
        return (t && t.title) ? t.title.charAt(0) : '?';
    }

    function renderChart() {
        if (!_chartCanvasEl) return;
        if (!_catalog) { _chartCanvasEl.innerHTML = '<div class="tlv-loading">任务目录加载中…</div>'; return; }
        var layout = computeChartLayout(_chartMode);
        _chartLayout = layout;
        if (!layout || !layout.nodes.length) {
            _chartCanvasEl.innerHTML = '<div class="tlv-loading">暂无可展示的任务链</div>';
            return;
        }
        var W = layout.width, H = layout.height;
        var svg = '<svg class="tlv-chart-edges" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
        for (var i = 0; i < layout.edges.length; i++) {
            var ed = layout.edges[i], a = layout.nodeSet[ed.from], b = layout.nodeSet[ed.to];
            if (!a || !b) continue;
            svg += '<path class="tlv-edge' + (ed.cross ? ' cross' : '') + '" d="' + edgePath(a, b) + '"/>';
        }
        svg += '</svg>';
        var html = '';
        for (var j = 0; j < layout.nodes.length; j++) {
            var n = layout.nodes[j], t = _catalog.tasks[n.id];
            var sel = (n.id === _logSelectedId) ? ' selected' : '';
            var cs = chainStyleOf(n.chain);
            // 链配色经自定义属性下发：--hex-rim(外环) / --hex-num(数字)；face 仅链覆盖时设(否则由状态类驱动)
            var style = 'left:' + n.x + 'px;top:' + n.y + 'px;--hex-rim:' + cs.rim + ';--hex-num:' + (cs.num || '#1a1a1a') + ';';
            if (cs.face) style += '--hex-face:' + cs.face + ';';
            html += '<button type="button" class="tlv-hex ' + n.state + sel + '" data-task-id="' + escAttr(n.id) +
                '" data-cat="' + escAttr(CATEGORY_MAP[n.chain] || '其他') + '" style="' + style + '"' +
                ' title="' + escAttr(t ? (t.title || '') : '') + '"><span class="tlv-hex-label">' + escHtml(chartNodeLabel(t)) + '</span></button>';
        }
        _chartCanvasEl.style.width = W + 'px';
        _chartCanvasEl.style.height = H + 'px';
        _chartCanvasEl.innerHTML = svg + html;
        applyChartZoom();
    }

    // WebView2 = Chromium，用 CSS zoom（reflow 滚动区域，比 transform scale 省去手动算尺寸）
    function applyChartZoom() {
        if (_chartCanvasEl) _chartCanvasEl.style.zoom = _chartZoom;
    }

    function onChartClick(e) {
        if (_chartDragMoved) { _chartDragMoved = false; return; } // 刚发生拖拽平移 → 抑制本次点击，不误选节点
        var t = e.target;
        while (t && t !== _chartCanvasEl && !(t.classList && t.classList.contains('tlv-hex'))) t = t.parentNode;
        if (!t || t === _chartCanvasEl || !t.classList || !t.classList.contains('tlv-hex')) return;
        var id = t.getAttribute('data-task-id');
        if (id) selectLogNode(id);
    }

    // ── 左键拖拽平移（取代滚动条，二维画布更直观；保留滚轮，隐藏滚动条）──
    // 「点击 vs 拖拽」判定：移动超阈值才算拖拽并平移 + 抑制随后的 click（防误选节点）。
    var CHART_DRAG_THRESHOLD = 4;
    function onChartMouseDown(e) {
        if (e.button !== 0 || !_chartViewportEl) return;          // 仅左键
        _chartDrag = { x: e.clientX, y: e.clientY, sl: _chartViewportEl.scrollLeft, st: _chartViewportEl.scrollTop };
        _chartDragMoved = false;
        _chartViewportEl.classList.add('grabbing');
        document.addEventListener('mousemove', onChartMouseMove);
        document.addEventListener('mouseup', onChartMouseUp);
    }
    function onChartMouseMove(e) {
        if (!_chartDrag) return;
        var dx = e.clientX - _chartDrag.x, dy = e.clientY - _chartDrag.y;
        if (!_chartDragMoved && (Math.abs(dx) > CHART_DRAG_THRESHOLD || Math.abs(dy) > CHART_DRAG_THRESHOLD)) _chartDragMoved = true;
        if (_chartDragMoved) {
            _chartViewportEl.scrollLeft = _chartDrag.sl - dx;
            _chartViewportEl.scrollTop = _chartDrag.st - dy;
            if (e.preventDefault) e.preventDefault();
        }
    }
    function onChartMouseUp() {
        _chartDrag = null;
        if (_chartViewportEl) _chartViewportEl.classList.remove('grabbing');
        document.removeEventListener('mousemove', onChartMouseMove);
        document.removeEventListener('mouseup', onChartMouseUp);
        // 注：_chartDragMoved 不在此清，留给随后的 onChartClick 读取并自清（拖拽末尾的 click 紧跟 mouseup）
    }
    function endChartDrag() { // 生命周期清理（onClose）：确保不残留 document 监听
        _chartDrag = null; _chartDragMoved = false;
        if (_chartViewportEl) _chartViewportEl.classList.remove('grabbing');
        document.removeEventListener('mousemove', onChartMouseMove);
        document.removeEventListener('mouseup', onChartMouseUp);
    }

    function onLogbarClick(e) {
        var t = e.target;
        while (t && !(t.classList && t.classList.contains('tlv-seg-btn'))) t = t.parentNode;
        if (!t || !t.classList || !t.classList.contains('tlv-seg-btn')) return;
        if (t.getAttribute('data-logview')) { setLogView(t.getAttribute('data-logview')); return; }
        if (t.getAttribute('data-chartmode')) {
            _chartMode = t.getAttribute('data-chartmode');
            setSegActive(t);
            renderChart();
            return;
        }
        if (t.getAttribute('data-zoom')) {
            _chartZoom = Number(t.getAttribute('data-zoom')) || 1;
            setSegActive(t);
            applyChartZoom();
            return;
        }
    }
    function setSegActive(btn) {
        var seg = btn.parentNode;
        if (!seg) return;
        var btns = seg.querySelectorAll('.tlv-seg-btn');
        for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', btns[i] === btn);
    }
    // 重置工具栏三组分段按钮到默认高亮（列表/详细/100%）——onOpen 调，防 DOM 复用残留上次 .active
    function resetChartToolbarButtons() {
        if (!_el) return;
        var defaults = [['data-logview', 'list'], ['data-chartmode', 'detail'], ['data-zoom', '1']];
        for (var d = 0; d < defaults.length; d++) {
            var attr = defaults[d][0], val = defaults[d][1];
            var btns = _el.querySelectorAll('.tlv-logbar .tlv-seg-btn[' + attr + ']');
            for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', btns[i].getAttribute(attr) === val);
        }
    }
    function setLogView(view) {
        if (view !== 'list' && view !== 'chart') return;
        _logView = view;
        _logviewEl.setAttribute('data-logview', view);
        // 工具栏分段高亮
        var segBtns = _el.querySelectorAll('.tlv-logbar .tlv-seg-btn[data-logview]');
        for (var i = 0; i < segBtns.length; i++) segBtns[i].classList.toggle('active', segBtns[i].getAttribute('data-logview') === view);
        _chartCtrlsEl.hidden = (view !== 'chart');
        _treeEl.hidden = (view === 'chart');
        _chartViewportEl.hidden = (view !== 'chart');
        renderActiveLogView();
    }

    // ── 骨架屏 ──
    function renderSkeletonList() {
        var html = '';
        for (var i = 0; i < 4; i++) html += '<div class="task-skel task-skel-card"></div>';
        _leftEl.className = 'task-panel-left ' + (_viewMode === 'card' ? 'view-card' : 'view-list');
        _leftEl.innerHTML = html;
    }
    function renderSkeletonDetail() {
        _rightEl.innerHTML = '' +
            '<div class="task-skel task-skel-line w40" style="margin-top:18px"></div>' +
            '<div class="task-skel task-skel-line w70"></div>' +
            '<div class="task-skel task-skel-block"></div>' +
            '<div class="task-skel task-skel-line w40"></div>';
    }

    // ═══════════════════════════════════════════════════════════
    // 物品 tooltip（dense owner + 动态 DOM 绑定；后端 tasksTooltip 未就绪时优雅降级）
    // ═══════════════════════════════════════════════════════════
    function bindTaskItemTooltip(cell) {
        if (!cell || cell.__panelTooltipBinding || !_tooltipScope || !_tooltipScope.bindAsyncHover) return;
        var name = cell.getAttribute('data-item-name');
        if (!name) return;
        var icon = cell.getAttribute('data-item-icon') || name;
        var item = {name:name,icon:icon};
        _tooltipScope.bindAsyncHover(cell, {
            key:'tasks:' + name,
            item:item,
            cache:_tooltipCache,
            profile:'dense-inspect',
            events:'mouse',
            renderBasic:function(value) { return buildBasicTip(value.name, value.icon); },
            renderRich:function(value, response) { return buildRichTip(value.name, response, value.icon); },
            renderFailure:function(value) { return buildUnavailableTip(value.name, value.icon); },
            fetch:function(value, callback) { requestTooltip(value.name, value.icon, callback); }
        });
    }

    function bindTaskItemTree(root) {
        if (!root || !_tooltipScope) return;
        if (root.matches && root.matches('.task-item[data-item-name]')) bindTaskItemTooltip(root);
        var nodes = root.querySelectorAll ? root.querySelectorAll('.task-item[data-item-name]') : [];
        for (var i = 0; i < nodes.length; i++) bindTaskItemTooltip(nodes[i]);
    }

    function startTaskTooltipBindings() {
        stopTaskTooltipBindings();
        _tooltipScope = (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.createScope)
            ? PanelTooltip.createScope('tasks-items', {profile:'dense-inspect'}) : null;
        if (!_tooltipScope || !_el) return;
        bindTaskItemTree(_el);
        if (typeof MutationObserver === 'undefined') return;
        var observedScope = _tooltipScope;
        _tooltipObserver = new MutationObserver(function(records) {
            // disconnect() 之前已入队的回调仍可能迟到；不能让旧 session 释放或绑定新 scope。
            if (_tooltipScope !== observedScope || observedScope.disposed) return;
            for (var i = 0; i < records.length; i++) {
                for (var r = 0; r < records[i].removedNodes.length; r++) {
                    observedScope.releaseTree(records[i].removedNodes[r]);
                }
                for (var a = 0; a < records[i].addedNodes.length; a++) {
                    bindTaskItemTree(records[i].addedNodes[a]);
                }
            }
        });
        _tooltipObserver.observe(_el, {childList:true,subtree:true});
    }

    function stopTaskTooltipBindings() {
        if (_tooltipObserver) _tooltipObserver.disconnect();
        _tooltipObserver = null;
        if (_tooltipScope) _tooltipScope.dispose();
        _tooltipScope = null;
    }
    function hideTip() {
        if (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.hide) PanelTooltip.hide();
    }

    function requestTooltip(name, icon, callback) {
        var reqSession = _session;
        var callId = sendPanelMsg('tooltip', { itemName: name }, function(data) {
            if (reqSession !== _session) return;
            clearTimeout(timer);
            if (data && data.success && (data.introHTML !== undefined || data.descHTML !== undefined
                    || data.document != null)) {
                // 注：物品类型用 itemType（不能用 type——会与 panel_resp 信封的 type 字段冲突）
                callback({success:true,introHTML:data.introHTML || '',descHTML:data.descHTML || '',
                    document:data.document,
                    type:data.itemType || '',icon:data.iconName || data.icon || icon || name});
            } else {
                callback({success:false,error:data && data.error || 'tooltip_unavailable'});
            }
        });
        // 兜底超时（后端 tooltip cmd 未接线时 callId 不会回，避免永久 loading）
        var timer = setTimeout(function() {
            if (_pendingReq[callId]) {
                delete _pendingReq[callId];
                if (reqSession === _session) callback({success:false,error:'tooltip_timeout'});
            }
        }, TOOLTIP_TIMEOUT_MS);
    }

    function resolveIconUrl(name) {
        return (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.staticIconUrl)
            ? PanelTooltip.staticIconUrl(name)
            : '';
    }
    function renderTooltipIconHtml(name) {
        return (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.dynamicIconHtml)
            ? PanelTooltip.dynamicIconHtml(name)
            : '';
    }

    function buildBasicTip(name, icon) {
        var iconKey = icon || name;
        return PanelTooltip.buildItemRichHtml({
            iconHtml: renderTooltipIconHtml(iconKey),
            iconUrl: resolveIconUrl(iconKey),
            iconPlaceholder: '<span style="opacity:.5">?</span>',
            introHTML: '<b>' + plainText(name) + '</b><br><font size=\'12\' color=\'#999999\'>载入注释…</font>',
            descHTML: '',
            layoutType: 'narrow',
            rootClass: 'task-tt-rich'
        });
    }
    function buildRichTip(name, resp, icon) {
        var iconKey = (resp && resp.icon) || icon || name;
        return PanelTooltip.buildItemRichHtml({
            iconHtml: renderTooltipIconHtml(iconKey),
            iconUrl: resolveIconUrl(iconKey),
            iconPlaceholder: '<span style="opacity:.5">?</span>',
            introHTML: resp.introHTML || ('<b>' + plainText(name) + '</b>'),
            descHTML: resp.descHTML || '',
            document: resp && resp.document,
            layoutType: PanelTooltip.inferLayoutType(resp.type),
            rootClass: 'task-tt-rich'
        });
    }
    function buildUnavailableTip(name, icon) {
        var iconKey = icon || name;
        return PanelTooltip.buildItemRichHtml({
            iconHtml: renderTooltipIconHtml(iconKey),
            iconUrl: resolveIconUrl(iconKey),
            iconPlaceholder: '<span style="opacity:.5">?</span>',
            introHTML: '<b>' + plainText(name) + '</b><br><font size=\'12\' color=\'#bb7766\'>注释暂不可用</font>',
            descHTML: '',
            layoutType: 'narrow',
            rootClass: 'task-tt-rich'
        });
    }

    // ═══════════════════════════════════════════════════════════
    // 工具函数
    // ═══════════════════════════════════════════════════════════
    function escHtml(s) {
        if (s === null || s === undefined) return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function escAttr(s) { return escHtml(s); }
    function plainText(s) {
        // 用于嵌进 AS2 font 标签的安全文本（剥 < > & 标签字符）
        if (s === null || s === undefined) return '';
        return String(s).replace(/[<>]/g, '');
    }

    function itemIconHtml(itemName, count, i) {
        var name, iconKey, itemCount;
        if (itemName && typeof itemName === 'object') {
            name = itemName.name || '';
            iconKey = itemName.icon || itemName.iconName || name;
            itemCount = (count !== undefined) ? count : itemName.count;
        } else {
            name = itemName || '';
            iconKey = name;
            itemCount = count;
        }
        var imgHtml = (typeof Icons !== 'undefined' && Icons && Icons.html)
            ? Icons.html(iconKey, '', ' onerror="this.style.display=\'none\'"')
            : '';
        var delayAttr = (i !== undefined) ? ' data-i="' + i + '"' : '';
        var nameAttr = name ? ' data-item-name="' + escAttr(name) + '"' : '';
        var iconAttr = iconKey ? ' data-item-icon="' + escAttr(iconKey) + '"' : '';
        return '<div class="task-item"' + delayAttr + nameAttr + iconAttr + '>' + imgHtml +
            '<span class="task-item-count">' + escHtml(itemCount == null ? '' : String(itemCount)) + '</span></div>';
    }

    // severity 透传 Toast.add（契约 §6）：'success'/'error'/'warning' 播对应结果音，缺省静默；
    // Toast.add 面板期用 textContent、离场期经 FlashHtmlParser 提纯文本，不传 escHtml 避免 &quot; 实体泄漏。
    function toast(msg, severity, opts) {
        try { if (typeof Toast !== 'undefined' && Toast && Toast.add) Toast.add(msg, severity, opts); } catch (e) {}
    }

    var ASSETS_BASE = 'https://cfn-assets.local/portraits/profiles/';
    var DEFAULT_AVATAR = ASSETS_BASE + encodeURIComponent('无头像') + '.png';
    function avatarUrl(npcName) { return ASSETS_BASE + encodeURIComponent(npcName || '') + '.png'; }
    function defaultAvatarUrl() { return DEFAULT_AVATAR; }

    // ── 测试钩子（harness ?qa= 用，生产无副作用）──
    if (typeof window !== 'undefined') {
        window.TaskPanel = {
            getState: function() {
                return {
                    tab: _tab, filterMode: _filterMode, sortMode: _sortMode, viewMode: _viewMode,
                    activeIndex: _activeIndex, taskCount: _tasks.length,
                    visibleCount: visibleTasks().length,
                    categoryCounts: categoryCounts(),
                    context: _isDispatchContext ? 'dispatch-board' : 'tasks',
                    dispatch: (typeof DispatchBoardView !== 'undefined' && DispatchBoardView.getState) ? DispatchBoardView.getState() : null
                };
            },
            // 暴露纯函数供单元断言
            _categoryOf: categoryOf,
            _categoryMap: CATEGORY_MAP,
            // 写操作 QA 钩子（harness 也可直接点真实 DOM 按钮；这些便于断言/编排）
            _isBusy: function() { return _busy; },
            _abandonPendingId: function() { return _pendingAbandonId; },
            // 绕过按钮直发面板命令（QA 验证服务端门控，如对非远程任务发 finishTask 应回 requires_npc）
            _debugSend: function(cmd, extra, cb) { return sendPanelMsg(cmd, extra, cb); },
            // 事件日志/任务树（WS6）QA 钩子
            _logState: function() {
                return {
                    catalogState: _catalogState,
                    selectedId: _logSelectedId,
                    chainCount: _treeEl ? _treeEl.querySelectorAll('.tlv-chain').length : 0,
                    nodeCount: _treeEl ? _treeEl.querySelectorAll('.tlv-node').length : 0,
                    replayBtnCount: _logDetailEl ? _logDetailEl.querySelectorAll('.tlv-replay-btn').length : 0
                };
            },
            _selectLogNode: function(id) { selectLogNode(id); },
            // 图表视图（BALDR SKY 风）QA 钩子
            _setLogView: function(v) { setLogView(v); },
            _chartState: function() {
                return {
                    logView: _logView, zoom: _chartZoom, mode: _chartMode,
                    hexCount: _chartCanvasEl ? _chartCanvasEl.querySelectorAll('.tlv-hex').length : 0,
                    edgeCount: _chartCanvasEl ? _chartCanvasEl.querySelectorAll('.tlv-edge').length : 0,
                    selectedHex: _chartCanvasEl ? !!_chartCanvasEl.querySelector('.tlv-hex.selected') : false
                };
            },
            _setChartMode: function(m) { _chartMode = m; renderChart(); },
            _setChartZoom: function(z) { _chartZoom = z; applyChartZoom(); },
            _chainStyle: CHART_CHAIN_STYLE,   // 写手可读改的任务线配色配置
            _hexRim: function(id) { var h = _chartCanvasEl && _chartCanvasEl.querySelector('.tlv-hex[data-task-id="' + id + '"]'); return h ? h.style.getPropertyValue('--hex-rim').trim() : ''; }
        };
    }
})();
