/**
 * arena-core.js — 竞技场面板 P4 工程拆分 · 共享基座：状态容器 + 跨模块工具 + 共享常量。
 *
 * 本文件由 modules/arena-panel.js 单文件 IIFE 机械拆分而来（纯移动：行为 / 协议 payload /
 * DOM id·class 契约 / QA 断言不变）。转换规则：原顶层 `var _x` 状态 → ArenaCore.state._x（本文件内
 * 以 `S._x` 访问）；跨模块函数/常量引用 → `模块全局.名字`。加载顺序由 panels-lazy-registry 的
 * arena 注册项与 arena/dev/harness.html script 区固定（与本文件守卫一致）。
 * 依赖守卫：workbench 共享层（lifecycle/focus/primitives/profile/workbench.js/components）必须在自身之前加载——沿用 P2 fail-fast 语义与报错文案（lazy closure 测试锚定）。
 */
(function() {
    'use strict';

    if (typeof Workbench === 'undefined' || typeof WorkbenchComponents === 'undefined') {
        throw new Error('arena/arena-core.js 需要先加载 workbench-lifecycle/focus/primitives/profile/workbench.js/components 共享层');
    }

    // ── 状态容器（原 arena-panel.js 顶层 `var _x` 全量平移，初始化值逐字保留）──
    var state = {};

    // ════════════════════════════════════════════════════════════════════════════
    // 状态
    // ════════════════════════════════════════════════════════════════════════════
    state._activeMode = 'standard';
    state._activeCards = []; // 当前模式的卡片集（标准=会话生成；堕落/爬升=派生；定制=入口卡）
    state._el = undefined;
    state._shellEl = undefined;
    state._scaleHandle = null;   // 沉浸全屏化：PanelScale 句柄
    state._gridViewEl = undefined;
    state._customOverviewEl = undefined;     // 定制赛总览覆盖层（壳 body 隐藏时承载入口卡，D2 总览独立）
    state._customGridEl = undefined;
    state._customResultViewEl = undefined;
    state._customEditorViewEl = undefined;
    state._moneyEl = undefined;
    // ── P2 共享工作台壳 ──
    state._shell = null;         // Workbench.DualPaneShell（catalog-decision）
    state._shellBodyEl = null;   // 壳 body（定制赛模式整体隐藏 → 总览覆盖，core.css 壳级 [hidden] 规则）
    state._modesNav = null;      // 模式 tabs（壳 header 第一个 action，team 同款注入）
    state._density = null;       // GridDensityController（目录完整/紧凑，localStorage 持久）
    state._densityToggle = null;
    state._helpAction = null;
    state._closeButton = null;
    state._browseL = null;       // 左栏视图：挑战目录
    state._browseR = null;       // 右栏视图：选中挑战 preview + 唯一确认区
    state._catalogRoot = null;
    state._catalogGridEl = null; // #arena-grid：左栏卡目录（可滚，role=listbox）
    state._decisionRoot = null;
    state._rollOneBtn = null;    // 左栏控件条「↻ 换一批」（单卡重抽，作用选中卡）
    state._rerollAllBtn = null;  // 左栏控件条「↻ 全部重抽」
    state._commitBar = null;     // WorkbenchComponents.CommitBar：决策面唯一主 CTA「⚔ 开始挑战」
    state._detailTitleEl = undefined;
    state._detailMetaEl = undefined;
    state._detailOpponentsEl = undefined;
    state._detailTabsEl = null;
    state._detailFormationEl = null;
    state._detailTab = 'formation'; // 标准模式右栏默认分页：'formation'（团队站位）| 'details'（阵容详情）
    state._cardEls = [];
    state._pendingReq = {};
    state._reqSeq = 0;
    state._session = 0;
    state._snapshot = null;
    state._busy = false;
    state._selectedCardIdx = -1; // 当前选中的卡片下标（P2 选中语义）；-1 表示未选
    state._previewOpponents = null; // 当前选中卡右栏显示的对手数据
    state._catalogScroll = {};      // 模式内滚动记忆：mode → scrollTop（切回恢复；新 session 归顶）
    state._ttCache = {};            // (name|level) → {descHTML, introHTML, displayname}
    state._initDifficulty = '';     // initData.difficulty（来自 stage-select 重定向）→ enter 时回传 AS2
    // batch preview 缓存：panel open 时并发抽当前卡片集，结果按 cardIdx 落 cache。
    // grid 摘要 + 右栏 preview 共用同一份 cache。WYSIWYG: 用户在目录上看到的对手 = enter 时实际打到的人。
    // Host 冻结 roster；纯佣兵 AS2 缓存同时绑定 calibratedRosterId，cardIndex 不再单独证明身份。
    state._previewCache = {};       // cardIdx → opponents[]（成功时填入）
    // P2（P0 裁决 3）：pending 记录从裸 reqId 升级为隔离三元组 {reqId, mode, cardKey, gen}——
    // 模式 + 稳定卡 ID + session/generation 任一漂移，迟到回包即丢弃（见 requestPreviewForCard）。
    state._previewPending = {};     // cardIdx → {reqId, mode, cardKey, gen}（dedup：pending 中不重发）
    state._previewGen = {};         // cardIdx → 单调递增 generation（每次强制重抽 +1）
    state._previewError = {};       // cardIdx → error string（失败 → 摘要显示"加载失败 ↻"）
    // 每张卡只缓存 Host 冻结计划身份；阵容显示复用 _previewCache，不存第二份 roster。
    state._previewPlan = {};        // cardIdx → {calibratedRosterId,generation,kind,faction,source}
    state._snapshotRequest = '';
    state._enterUnknown = false;    // timeout/DeliveryUnknown 不能由刷新或关窗消除
    state._enterRequest = null;     // 精确在途 enter 的迟到终态回包跨 UI 退休保留
    state._knownEnemyCount = 0;     // 只读调试摘要；不参与自动采样/合法性判断
    state._customMatch = null;  // 定制赛：赛程代码解析状态
    state._customRun = null;    // 定制赛 P2：后台 single-case 运行状态
    state._customResult = null; // 定制赛结算回开 initData 摘要
    state._customEditor = null; // 定制赛 P3a：可视化 roster 编辑状态
    state._customSelectedSide = 'blue';
    state._customEditorPage = 'config';
    state._customParamEditor = null;
    state._customSavedRosters = null;
    state._customConfirmOpen = false;
    state._customPollTimer = 0;
    state._customSampleIndex = 0;
    state._customUndo = null;
    state._customResultReturnBaseRequired = false;
    state._customSelectOpen = null;
    // ── P3 定制赛选择性收敛：共享承载机制 ──
    state._customParamPage = null;    // WorkbenchComponents.SecondaryPage：深层参数页（inert/Esc 分层/opener 归还）
    state._customEditorScope = null;  // WorkbenchFocus.FocusScope：编辑器整页视图焦点栈层
    state._customResultScope = null;  // WorkbenchFocus.FocusScope：结算页整页视图焦点栈层
    state._customParamOpener = null;  // 打开参数页的阵容行「参数」按钮（关闭后焦点归还目标）
    state._customConfirmBar = null;   // WorkbenchComponents.CommitBar：定制赛确认条主 CTA 状态投影

    var ARENA_DIFFICULTY_LABELS = [
        { maxLevel: 5,   tier: 1, label: '菜鸟' },
        { maxLevel: 10,  tier: 2, label: '拾荒者' },
        { maxLevel: 15,  tier: 3, label: '见习队员' },
        { maxLevel: 20,  tier: 4, label: '骨干老兵' },
        { maxLevel: 30,  tier: 5, label: '精英队长' },
        { maxLevel: 35,  tier: 5, label: '战线王牌' },
        { maxLevel: 40,  tier: 6, label: '兵团利刃' },
        { maxLevel: 50,  tier: 6, label: '佣兵传奇' },
        { maxLevel: 60,  tier: 6, label: '禁区噩梦' },
        { maxLevel: 100, tier: 6, label: '审判日行刑官' }
    ];

    function randomInt(lo, hi) {
        lo = Math.round(lo);
        hi = Math.round(hi);
        if (hi < lo) hi = lo;
        return lo + Math.floor(Math.random() * (hi - lo + 1));
    }

    function clampInt(v, lo, hi) { v = Math.round(v); return v < lo ? lo : (v > hi ? hi : v); }
    function roundTo(v, step) { return Math.max(step, Math.round(v / step) * step); }

    function normalizeSearchText(text) {
        return String(text || '').toLowerCase().replace(/\s+/g, '');
    }

    // ════════════════════════════════════════════════════════════════════════════
    // 工具
    // ════════════════════════════════════════════════════════════════════════════
    function showToast(text, severity, opts) {
        if (typeof Toast !== 'undefined' && Toast && typeof Toast.add === 'function') {
            var options = opts && typeof opts === 'object' ? Object.assign({}, opts) : {};
            if (!options.domain) options.domain = 'arena';
            Toast.add(text, severity || 'info', options);
        }
    }

    function hideToast() {
        if (typeof Toast !== 'undefined' && Toast && typeof Toast.dismissPanel === 'function') {
            Toast.dismissPanel();
        }
    }

    function formatMoney(n) {
        if (typeof n !== 'number') return String(n);
        return n.toLocaleString('zh-CN');
    }

    // 难度档位：按对手最高等级映射「热度」tier（1 安全 → 6 致命）+ 竞技场专属称号风格标签。
    // 标签借用主角称号的语感，但不直接读取 hero_titles.xml，避免玩家履历称号和挑战风险耦合。
    function difficultyOf(card) {
        var lm = card.levelMax;
        for (var i = 0; i < ARENA_DIFFICULTY_LABELS.length; i++) {
            if (lm <= ARENA_DIFFICULTY_LABELS[i].maxLevel) {
                return { tier: ARENA_DIFFICULTY_LABELS[i].tier, label: ARENA_DIFFICULTY_LABELS[i].label };
            }
        }
        return { tier: 6, label: ARENA_DIFFICULTY_LABELS[ARENA_DIFFICULTY_LABELS.length - 1].label };
    }

    function errorMessage(code, fallback, verb) {
        var raw = String(code || '').trim();
        if (raw && /[\u4e00-\u9fa5]/.test(raw)) return raw;
        var map = {
            insufficient_money: '金钱不足，无法支付挑战押金。',
            not_enough_money: '金钱不足，无法支付挑战押金。',
            in_combat: '当前处于战斗中，无法发起挑战。',
            stock_insufficient: '可用对手不足，请重新抽取。',
            invalid_roster: '对手阵容配置无效，请重新检查。',
            invalid_roster_level: '对手等级配置无效，请重新检查。',
            invalid_roster_parameters: '对手参数配置无效，请重新检查。',
            invalid_roster_count: '对手数量配置无效，请重新检查。',
            exceeds_unit_max_per_wave: '阵容中特殊单位超过单波上限，请重新抽取。',
            invalid_mixed_roster: '混编阵容配置无效，请重新检查。',
            roster_required: '对手阵容尚未就绪，请重新抽取。',
            roster_empty: '对手阵容为空，请重新抽取。',
            invalid_formation: '敌方站位参数无效，请重新选择或刷新后重试。',
            invalid_schedule: '赛程代码无效，请检查格式。',
            invalid_payload: '操作参数无效，请重试。',
            stale_authority: '悬赏列表已更新，请重新打开。',
            blood_tier_locked: '该档次尚未解锁，请先积累竞技场胜场。',
            stale_calibrated_roster: '阵容已更新，请重新抽取。',
            stale_arena_plan: '阵容已失效，请重新抽取后签约。',
            stale_arena_session: '角色或存档已变化，请重新打开竞技场。',
            stale_preview: '预览已失效，请重新获取阵容。',
            automatic_roster_required: '阵容尚未就绪，请重新获取后签约。',
            automatic_roster_override: '阵容与签约计划不一致，请重新获取阵容。',
            no_roster_candidates: '当前没有已解锁的可用阵容，请提升解锁进度或选择其他挑战。',
            arena_enter_pending: '上一份合约仍在确认中，请勿重复签约。',
            arena_enter_unknown: '入场结果待确认，请勿重复提交。',
            invalid_plan_identity: '签约计划已失效，请重新获取阵容。',
            preview_expired: '阵容预览已过期，请重新获取阵容。',
            roster_unit_unavailable: '当前资源包缺少阵容单位，请更新完整资源包。',
            roster_unit_locked: '对手解锁状态已变化，请重新获取阵容。',
            roster_unit_protected: '当前阵容包含受保护单位，请重新获取挑战。',
            roster_merc_unavailable: '佣兵资料暂不可用，请重新获取阵容或更新完整资源包。',
            stage_state_changed: '场景状态已变化，请回到基地后重新发起挑战。',
            unknown_or_out_of_band_roster_unit: '对手不在当前挑战的合法阵容中，请重新抽取。',
            unknown_mercenary: '佣兵资料已变化，请重新获取阵容。',
            wrong_faction_unit: '对手与挑战势力不一致，请重新获取阵容。',
            unknown_enemy: '对手尚未解锁，请先在关卡中击败对应敌人。',
            authority_snapshot_required: '竞技场数据尚未就绪，请稍后重试。',
            not_found: '未找到目标挑战或委托。',
            stage_loader_unavailable: '竞技场场景尚未就绪，请稍后重试。',
            stage_transition_unavailable: '当前无法切换至竞技场，请稍后重试。',
            stage_info_missing: '竞技场配置未就绪，请稍后重试。',
            stage_load_failed: '竞技场加载失败。',
            stage_transition_failed: '未能进入竞技场。',
            escalation_pool_empty: '该势力暂无可用对手，请重新抽取。',
            escalation_pool_unknown: '该势力对手池未就绪，请重新抽取。'
        };
        if (raw && map[raw]) return map[raw];
        var fb = fallback || '操作未完成，请重试。';
        if (typeof PlayerCopy !== 'undefined' && PlayerCopy && typeof PlayerCopy.text === 'function') {
            return PlayerCopy.text(raw, { domain: 'arena', verb: verb, fallback: fb });
        }
        return fb;
    }

    function escapeHtml(text) {
        var div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function escapeAttr(text) {
        return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    }

    // 导出：状态容器 + 被其它 arena 模块引用的工具/常量
    if (typeof window === 'undefined') throw new Error('arena/arena-core.js 需要浏览器 window 环境');
    window.ArenaCore = {
        state: state,
        randomInt: randomInt,
        clampInt: clampInt,
        roundTo: roundTo,
        normalizeSearchText: normalizeSearchText,
        showToast: showToast,
        hideToast: hideToast,
        errorMessage: errorMessage,
        formatMoney: formatMoney,
        difficultyOf: difficultyOf,
        escapeHtml: escapeHtml,
        escapeAttr: escapeAttr
    };
})();
