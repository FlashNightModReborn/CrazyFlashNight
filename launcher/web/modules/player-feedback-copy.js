/**
 * PlayerCopy — 玩家可见反馈文案的唯一词典与守卫（L1 浮条 / L2 就地说明共用）。
 *
 * 合同（workbench-ui-system.md §5.1 / §5.7）：
 * - 玩家文案只描述玩家能理解的后果与下一步，不出现内部错误码、协议与架构名词；
 * - 未登记错误码按领域动词给通用句，原始错误码绝不进入正文；
 * - 原始错误码只经显式“复制诊断信息”入口（脱敏）或测试诊断模式出现；
 * - 领域可在自己的字典里给更具体的文案，本模块只做兜底与守卫，不接管业务状态。
 */
var PlayerCopy = (function() {
    'use strict';

    // 通用错误码 → 玩家文案。n=参考号（稳定，供测试玩家报告）；s=视觉级别；t=文案（{verb} 为领域动作）。
    var CODES = Object.create(null);
    function def(codes, n, s, t) {
        for (var i = 0; i < codes.length; i++) CODES[codes[i]] = {n:n, s:s, t:t};
    }
    def(['not_sent'], 101, 'error', '没有连上游戏，这次{verb}没有发出，请稍后重试。');
    def(['disconnected', 'socket_closed'], 102, 'error', '与游戏的连接已断开，请稍后重试。');
    def(['timeout', 'client_timeout'], 103, 'warning', '游戏响应超时，还不确定{verb}是否完成；请先查看结果，不要重复操作。');
    def(['delivery_unknown', 'apply_ambiguous', 'result_unknown'], 104, 'warning', '还不确定{verb}是否完成；请先查看结果，不要重复操作。');
    def(['malformed_response', 'invalid_response', 'bad_response'], 105, 'error', '游戏没有正确回应，请刷新后重试。');
    def(['read_timeout'], 135, 'warning', '读取游戏设置超时，请重新同步。');
    def(['read_failed'], 136, 'error', '暂时无法读取游戏设置，请重新同步。');
    def(['audio_preview_unconfirmed'], 137, 'warning', '试听音量尚未确认，请重新同步；也可放弃改动恢复试听。');
    def(['audio_restore_unconfirmed', 'audio_restore_failed'], 138, 'warning', '试听音量尚未恢复，请重试恢复试听。');
    def(['unsupported_version', 'protocol_mismatch', 'version_mismatch'], 106, 'error', '界面与游戏版本不一致，请重启游戏后再试。');
    def(['unsupported_cmd', 'unsupported_domain', 'unknown_cmd'], 107, 'error', '当前版本不支持这项操作，请重启游戏后再试。');
    def(['busy', 'write_busy', 'write_locked', 'in_progress'], 110, 'warning', '上一项操作还在进行，请稍等。');
    def(['stale_state', 'stale_snapshot', 'stale_revision', 'state_changed'], 111, 'warning', '内容已经变化，请刷新后重试。');
    def(['stale_session', 'stale_panel_instance', 'panel_instance_expired', 'view_session_expired',
        'invalid_session', 'stale_token', 'session_expired', 'panel_closed'], 112, 'warning', '界面内容已过期，请重新打开。');
    def(['token_invalid', 'token_expired', 'preview_expired'], 113, 'warning', '预览已过期，请重新预览。');
    def(['reconcile_required', 'needs_reconcile', 'pending_reconcile'], 114, 'warning', '上次操作的结果还没确认，请先查看结果；不会重复扣除。');
    def(['context_changed', 'scene_changed'], 115, 'warning', '场景或存档已切换，请重新打开。');
    def(['inventory_full', 'backpack_full', 'target_full', 'no_space'], 120, 'warning', '背包空间不足。');
    def(['insufficient_money', 'insufficient_gold', 'not_enough_money'], 121, 'warning', '金币不足。');
    def(['insufficient_kpoint', 'not_enough_kpoint'], 122, 'warning', 'K 点不足。');
    def(['material_missing', 'insufficient_material'], 123, 'warning', '所需材料不足。');
    def(['level_locked', 'level_too_low'], 124, 'warning', '等级不足。');
    def(['slot_locked'], 125, 'warning', '目标栏位尚未解锁。');
    def(['item_not_found', 'not_found'], 126, 'warning', '找不到该物品，可能已被移动或使用。');
    def(['infrastructure_locked'], 127, 'warning', '所需基地设施尚未就绪，请先在基地建造。');
    def(['destination_full'], 128, 'warning', '对应收集项已达持有上限。');
    def(['domain_cap', 'quantity_overflow'], 129, 'warning', '该物品已达持有或堆叠上限。');
    def(['save_failed'], 130, 'error', '保存没有完成，请重试。');
    def(['write_failed', 'commit_failed', 'apply_failed'], 131, 'error', '{verb}没有完成，物品保持原样，请重试。');
    def(['unavailable', 'not_ready'], 132, 'warning', '暂时无法{verb}，请稍后再试。');
    def(['in_combat', 'combat_locked', 'cannot_deploy_in_combat'], 133, 'warning', '战斗中无法执行这项操作。');
    def(['mod_return_failed'], 134, 'warning', '已装插件无法安全返还，请换用未装插件的装备或启用战备箱直扣。');

    // 领域 → 参考号前缀与默认动作词。
    var DOMAINS = Object.assign ? Object.assign(Object.create(null), {
        'character-build':{p:'CB', verb:'更换装备'}, inventory:{p:'IV', verb:'整理物品'},
        workbench:{p:'IV', verb:'整理物品'}, kshop:{p:'KS', verb:'购买'}, npcshop:{p:'NS', verb:'交易'},
        crafting:{p:'CR', verb:'合成'}, armory:{p:'AR', verb:'生产'}, bartending:{p:'BT', verb:'调酒'},
        chemistry:{p:'CH', verb:'合成'}, commune:{p:'CM', verb:'生产'}, cooking:{p:'CK', verb:'烹饪'},
        ironspear:{p:'IS', verb:'生产'}, loot:{p:'LT', verb:'领取'}, skills:{p:'SK', verb:'调整技能'},
        settings:{p:'ST', verb:'保存设置'}, hairdresser:{p:'HD', verb:'更换发型'},
        'plastic-surgery':{p:'PS', verb:'整形'}, garage:{p:'GR', verb:'购买载具'},
        'equipment-tuning':{p:'ET', verb:'调制'}, team:{p:'TM', verb:'调整队伍'}, merc:{p:'MC', verb:'调整佣兵'},
        pet:{p:'PT', verb:'调整战宠'}, gym:{p:'GY', verb:'训练'}, arena:{p:'AN', verb:'操作'},
        tasks:{p:'TK', verb:'领取'}, map:{p:'MP', verb:'操作'}, tablet:{p:'TB', verb:'操作'},
        modifier:{p:'MD', verb:'修改'}, intelligence:{p:'IN', verb:'打开档案'}, bookshelf:{p:'BS', verb:'操作'},
        'stage-select':{p:'SS', verb:'进入关卡'}, jukebox:{p:'JB', verb:'播放曲目'},
        meridians:{p:'MR', verb:'贯注经脉'}, 'character-create':{p:'CC', verb:'创建角色'},
        save:{p:'SV', verb:'修复存档'}
    }) : Object.create(null);

    // 玩家文案禁用词：内部架构、协议与状态机名词。与 tools/lint-player-feedback-copy.js 共用同一份表。
    var BANNED = [
        {label:'协议字段', pattern:/\b(?:lease|token|revision|epoch|callId|wire|payload|schema|snapshot|reconcile|session|mount|host)\b/i},
        {label:'跨层名词', pattern:/AS2|Host|宿主|WebView|Bridge/},
        {label:'内部状态词', pattern:/权威|快照|回包|协议|会话|挂载|实例|对账|落盘|未决|终态|写入|投递|送达未知|采信/}
    ];
    var RAW_CODE = /(^|[^A-Za-z0-9_])([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?![A-Za-z0-9_])/;
    var DIAG_KEY = 'cf7.feedback.diagnostics';

    function domainInfo(domain) {
        var key = String(domain || '');
        return Object.prototype.hasOwnProperty.call(DOMAINS, key) ? DOMAINS[key] : null;
    }

    function verbFor(ctx) {
        if (ctx && ctx.verb) return String(ctx.verb);
        var info = domainInfo(ctx && ctx.domain);
        return info ? info.verb : '操作';
    }

    function fill(template, ctx) {
        return String(template).replace(/\{verb\}/g, verbFor(ctx));
    }

    function hash(text) {
        var h = 0;
        text = String(text || '');
        for (var i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
        return h;
    }

    function genericText(ctx) {
        return fill('{verb}没有完成，请重试。', ctx);
    }

    /** 错误码 → 玩家文案。未登记错误码返回 ctx.fallback 或领域通用句，绝不返回原始错误码。 */
    function text(code, ctx) {
        ctx = ctx || {};
        var entry = CODES[String(code || '')];
        if (entry) return fill(entry.t, ctx);
        if (ctx.fallback) return String(ctx.fallback);
        return genericText(ctx);
    }

    function severity(code, fallback) {
        var entry = CODES[String(code || '')];
        return entry ? entry.s : (fallback || 'error');
    }

    function isKnown(code) { return Object.prototype.hasOwnProperty.call(CODES, String(code || '')); }

    /** 稳定短参考号，例如 KS-103；未登记错误码落在 9xx 段。 */
    function ref(code, domain) {
        var info = domainInfo(domain);
        var prefix = info ? info.p : 'GN';
        var raw = String(code || '');
        if (!raw) return '';
        var entry = CODES[raw];
        var number = entry ? entry.n : 900 + (hash(raw) % 100);
        return prefix + '-' + number;
    }

    function describe(code, ctx) {
        ctx = ctx || {};
        return {
            text:text(code, ctx),
            severity:severity(code, ctx.severity),
            ref:ref(code, ctx.domain),
            code:String(code || '')
        };
    }

    /** 脱敏诊断文本：只包含参考号、原始错误码、领域、面板与时间，不包含物品、存档或协议数据。 */
    function diagnostics(ctx) {
        ctx = ctx || {};
        var panel = ctx.panel;
        if (!panel && typeof Panels !== 'undefined' && Panels && typeof Panels.getActive === 'function') {
            panel = Panels.getActive();
        }
        var lines = [
            'CF7 诊断信息',
            '参考号: ' + (ref(ctx.code, ctx.domain) || '无'),
            '错误码: ' + (ctx.code ? String(ctx.code).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64) : '无'),
            '领域: ' + String(ctx.domain || '未知').slice(0, 32),
            '面板: ' + String(panel || '无').slice(0, 32),
            '提示: ' + String(ctx.text || '').slice(0, 160),
            '时间: ' + new Date().toISOString()
        ];
        return lines.join('\n');
    }

    function copyText(value) {
        return new Promise(function(resolve) {
            function fallback() {
                try {
                    var area = document.createElement('textarea');
                    area.value = value;
                    area.setAttribute('readonly', '');
                    area.style.position = 'fixed';
                    area.style.opacity = '0';
                    document.body.appendChild(area);
                    area.select();
                    var ok = document.execCommand('copy');
                    document.body.removeChild(area);
                    resolve(!!ok);
                } catch (_) { resolve(false); }
            }
            if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(value).then(function() { resolve(true); }, fallback);
            } else if (typeof document !== 'undefined') {
                fallback();
            } else {
                resolve(false);
            }
        });
    }

    function copyDiagnostics(ctx) { return copyText(diagnostics(ctx)); }

    /**
     * L2 诊断入口：状态为 warning/error 且携带错误码时，在状态节点后显示短参考号按钮；
     * 点击复制脱敏诊断信息。原始错误码只在测试诊断模式下追加显示；玩家正文始终是状态文案。
     * 返回按钮节点（可能为 null），由调用方保存后在下次同步时传回。
     */
    function syncStatusRef(statusEl, button, state, label, opts) {
        if (statusEl) {
            if (opts && opts.title) statusEl.title = String(opts.title);
            else statusEl.removeAttribute('title');
        }
        var code = opts && opts.code ? String(opts.code) : '';
        var show = !!(code && statusEl && (state === 'warning' || state === 'error'));
        if (!show) {
            if (button) { button.hidden = true; button.__feedbackContext = null; }
            return button || null;
        }
        var domain = opts.domain ? String(opts.domain) : '';
        var refText = ref(code, domain);
        if (!button) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'workbench-status-ref';
            button.addEventListener('click', function(event) {
                event.preventDefault();
                var context = button.__feedbackContext;
                if (!context) return;
                copyDiagnostics(context).then(function(ok) {
                    if (button.__feedbackContext !== context) return;
                    button.textContent = ok ? '已复制' : '复制失败';
                    setTimeout(function() {
                        if (button.__feedbackContext === context) button.textContent = context.label;
                    }, 1200);
                });
            });
        }
        if (statusEl.parentNode && button.parentNode !== statusEl.parentNode) {
            statusEl.parentNode.insertBefore(button, statusEl.nextSibling);
        }
        var labelText = diagnosticsMode() ? refText + ' · ' + code : refText;
        button.__feedbackContext = {code:code, domain:domain, text:String(label || ''), label:labelText};
        button.textContent = labelText;
        button.title = '复制诊断信息（反馈问题时附上）';
        button.setAttribute('aria-label', '复制诊断信息 ' + refText);
        button.setAttribute('data-state', state);
        button.hidden = false;
        return button;
    }

    function diagnosticsMode() {
        try {
            return typeof window !== 'undefined' && window.localStorage
                && window.localStorage.getItem(DIAG_KEY) === '1';
        } catch (_) { return false; }
    }

    function setDiagnosticsMode(enabled) {
        try {
            if (typeof window === 'undefined' || !window.localStorage) return false;
            if (enabled) window.localStorage.setItem(DIAG_KEY, '1');
            else window.localStorage.removeItem(DIAG_KEY);
            return true;
        } catch (_) { return false; }
    }

    /** 文案守卫：返回违规项列表（空数组表示通过）。 */
    function lint(value) {
        var textValue = String(value == null ? '' : value);
        var hits = [];
        var raw = RAW_CODE.exec(textValue);
        if (raw) hits.push({label:'原始错误码', match:raw[2]});
        for (var i = 0; i < BANNED.length; i++) {
            var m = BANNED[i].pattern.exec(textValue);
            if (m) hits.push({label:BANNED[i].label, match:m[0]});
        }
        return hits;
    }

    /**
     * 运行时兜底：正文里混入原始错误码时整句替换为玩家文案，并把错误码交给诊断通道。
     * 返回 {text, code}；禁用词只在开发态告警（由静态门负责清零），不在运行时改写。
     */
    function sanitize(value, ctx) {
        ctx = ctx || {};
        var textValue = String(value == null ? '' : value);
        var raw = RAW_CODE.exec(textValue);
        var code = ctx.code || '';
        if (raw) {
            code = code || raw[2];
            textValue = text(raw[2], ctx);
        }
        if (diagnosticsMode() && typeof console !== 'undefined' && console.warn) {
            var hits = lint(textValue);
            if (hits.length) console.warn('[PlayerCopy] 玩家文案含内部词汇：', textValue, hits);
        }
        return {text:textValue, code:code};
    }

    var api = {
        text:text,
        severity:severity,
        isKnown:isKnown,
        ref:ref,
        describe:describe,
        diagnostics:diagnostics,
        copyDiagnostics:copyDiagnostics,
        syncStatusRef:syncStatusRef,
        diagnosticsMode:diagnosticsMode,
        setDiagnosticsMode:setDiagnosticsMode,
        lint:lint,
        sanitize:sanitize,
        BANNED:BANNED,
        RAW_CODE:RAW_CODE,
        _codes:CODES,
        _domains:DOMAINS
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof window !== 'undefined') window.PlayerCopy = api;
    return api;
})();
