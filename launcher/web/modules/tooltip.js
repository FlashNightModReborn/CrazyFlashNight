/**
 * PanelTooltip — 通用面板内 tooltip 模块
 *
 * 提供三种交互 profile:
 *   1. simple-tooltip — 短提示，可使用传统复合 hover
 *   2. dense-inspect — 密集格检视；浮层不命中，稳定停留后由 owner 接管滚轮
 *   3. pinned-inspector — 显式打开的固定检视器，可独立滚动、关闭
 * showAtMouse / showAnchored 是定位入口，showPinned 是固定检视入口；profile 决定交互合同。
 *
 * 内容由调用方负责生成 HTML 字符串，本模块只管 DOM、定位和生命周期。
 * 包含 AS2 TextField HTML → 浏览器 HTML 转换工具函数 convertAS2Html()。
 */
var PanelTooltip = (function() {
    'use strict';

    // 宿主交互 profile。simple 保留传统复合 hover；dense 把浮层从命中链移除，
    // 长内容在稳定停留后由原 owner 接管滚轮；pinned 是显式打开、可独立滚动和关闭的
    // 非模态检视器。profile 是交互合同，不是视觉皮肤。
    var PROFILE_SIMPLE = 'simple-tooltip';
    var PROFILE_DENSE = 'dense-inspect';
    var PROFILE_PINNED = 'pinned-inspector';
    var DEFAULT_INSPECTION_DELAY = 320;
    var DEFAULT_INSPECTION_MOVE_TOLERANCE = 8;
    var DEFAULT_INSPECTION_SPEED = 0.45;
    var INSPECTION_EDGE_GRACE = 2;

    var LAYOUT_TIERS = {
        wholeSideWidth: 1,
        noSubOneWidthShrink: 1,
        unclampSingleSideHeight: 1,
        balanceWidth: 2,
        compactRows: 3,
        compactIntro: 3,
        twoColumnSide: 4
    };
    var LAYOUT_PRESETS = {legacy339: 0, tier12: 2, tier13: 3, tier14: 4};
    var _layoutPreset = 'tier14';
    var _layoutOptions = optionsForPreset(_layoutPreset);
    var _layoutExplicit = false;
    var _sideColumns = 1;
    var _introOriginalNodes = new WeakMap();

    function optionsForPreset(name) {
        var options = {};
        Object.keys(LAYOUT_TIERS).forEach(function(key) {
            options[key] = LAYOUT_TIERS[key] <= LAYOUT_PRESETS[name];
        });
        return options;
    }

    function getLayoutOptions() {
        return Object.assign({}, _layoutOptions);
    }

    function applyLayoutOptions() {
        if (!_el) return;
        _el.setAttribute('data-layout-preset', _layoutPreset);
        ['noSubOneWidthShrink', 'compactRows', 'compactIntro'].forEach(function(key) {
            var attr = 'data-tt-' + key.replace(/[A-Z]/g, function(c) { return '-' + c.toLowerCase(); });
            if (_layoutOptions[key]) _el.setAttribute(attr, '');
            else _el.removeAttribute(attr);
        });
        if (_layoutOptions.wholeSideWidth || _layoutOptions.balanceWidth) {
            _el.setAttribute('data-tt-measure-side', '');
        } else {
            _el.removeAttribute('data-tt-measure-side');
        }
        refreshReadingGeometry();
        if (_visible && _lastAnchor) positionAnchored(_lastAnchor);
        else if (_visible && _lastEvt) positionAtMouse(_lastEvt);
    }

    function setLayoutPreset(name) {
        if (!Object.prototype.hasOwnProperty.call(LAYOUT_PRESETS, name)) return false;
        _layoutExplicit = true;
        _layoutPreset = name;
        _layoutOptions = optionsForPreset(name);
        applyLayoutOptions();
        return true;
    }

    function setLayoutOptions(partial) {
        if (!partial) return getLayoutOptions();
        Object.keys(LAYOUT_TIERS).forEach(function(key) {
            if (typeof partial[key] === 'boolean') _layoutOptions[key] = partial[key];
        });
        _layoutExplicit = true;
        _layoutPreset = Object.keys(LAYOUT_PRESETS).find(function(name) {
            var preset = optionsForPreset(name);
            return Object.keys(preset).every(function(key) { return preset[key] === _layoutOptions[key]; });
        }) || 'custom';
        applyLayoutOptions();
        return getLayoutOptions();
    }

    var _el = null;
    var _visible = false;
    // Optional ownership token used by async/focus bindings. It prevents a
    // stale callback from one tile from replacing another tile's tooltip.
    var _owner = null;
    var _profile = PROFILE_SIMPLE;
    var _inspectionState = 'idle';
    var _pinned = false;
    // pinned 检视器 header 展示的实体名（showPinned opts.title）；非 pinned show 清空
    var _pinnedTitle = '';

    // anchored 模式的生命周期句柄
    var _outsideListener = null;
    var _autoTimer = null;

    // 最近一次定位上下文：用于 updateContent 异步数据到达后重新测量。
    // pointer 不直接存原 event 引用——浏览器复用 event 对象、跨帧不安全；anchored
    // 则保留稳定的 DOM anchor，内容/字体/图片尺寸变化后仍可重新夹紧到视口。
    var _lastEvt = null;
    var _lastAnchor = null;

    // ── show generation counter ──
    // 每次 show* / hide 单调自增。scheduleReposition 注册的延迟回调（fonts.ready /
    // raf×2 / img.onload / setTimeout）闭包捕获 gen 值，fire 时 alive() 比对当前 gen
    // 才执行。防止"前一次 show 注册的回调在 hide+下一次 show 之间 fire，把新 tooltip
    // 拉到旧坐标"。img.onload 即便元素已脱离 DOM 也会触发，所以仅靠 _visible 不够。
    var _showGen = 0;
    // 显式追踪 80ms 兜底定时器，hide() 时主动清掉避免空转
    var _repositionTimer = null;
    // ── 淡出（2026-10 二轮，用户口径 0.5s）──
    //
    // hide() 不再立刻 display:none：给外层容器整体做 opacity→0 的 500ms 过渡，
    // 收尾定时器才真正隐藏。为什么淡出作用于容器而不是逐层：子注释框各自的淡入
    // 动画仍在播放，容器 alpha 是唯一能把所有层乘算到同一个终点的因子 ——
    // 于是"主框 500ms 先到位、子框更慢揭示"与"所有层同一刻消失"两条合同同时成立。
    // 与 C# NativeTooltipWidget 的共享淡出时钟 + 每层 alpha 快照等价。
    // ⚠️ 跨端常量：值同 tooltip-document.js FADE_MAIN_MS 与 C# FadeOutMs。
    var FADE_OUT_MS = 500;
    var _fadeTimer = null;
    // simple/pinned profile 可让 tooltip 自身参与交互。当前展示 owner 通过这一条全局
    // interaction bridge 接收 enter/leave；dense profile 的 handler 明确拒绝接管。
    var _interactionOwner = null;
    var _interactionHandlers = null;
    // 兼容仍手工调用 showAtMouse() 的 simple 旧面板：hideHover() 提供短暂过桥时间，
    // 进入 tooltip 后暂停，离开再收起；dense 消费者不使用这条手工编排路径。
    var _hoverHideTimer = null;
    var _hoverHidePending = false;
    var _hoverHideOwner = null;
    var _tooltipHovered = false;
    // 对允许复合 hover 的 profile，mouseenter 不足以证明用户主动进入浮层：tooltip 因异步内容重排、缩放或换 owner
    // 移到静止指针下时，Chromium 也可能迟到派发 enter。只有真实 move 的命中目标是
    // 当前 tooltip，才授予复合 hover 资格；延迟关闭时再用 elementFromPoint 复核。
    var _lastHoverPointer = null;

    function clearHoverHide() {
        if (_hoverHideTimer) clearTimeout(_hoverHideTimer);
        _hoverHideTimer = null;
        _hoverHidePending = false;
        _hoverHideOwner = null;
    }

    function pauseHoverHide() {
        if (_hoverHideTimer) clearTimeout(_hoverHideTimer);
        _hoverHideTimer = null;
    }

    function pointerTargetsTooltip() {
        if (!_el || !_visible || !_tooltipHovered || !_lastHoverPointer
                || _lastHoverPointer.showGen !== _showGen) return false;
        var hit = null;
        if (document && typeof document.elementFromPoint === 'function') {
            hit = document.elementFromPoint(_lastHoverPointer.clientX, _lastHoverPointer.clientY);
        }
        return !!(hit && (hit === _el || _el.contains(hit)));
    }

    function resetTooltipHover(notifyInteraction) {
        var wasHovered = _tooltipHovered;
        _tooltipHovered = false;
        _lastHoverPointer = null;
        if (!wasHovered || !notifyInteraction) return;
        var interaction = activeInteraction();
        if (interaction && interaction.leave) interaction.leave(null);
    }

    function confirmTooltipHover(event) {
        if (!_el || !_visible || !event || !isFinite(Number(event.clientX))
                || !isFinite(Number(event.clientY))) return false;
        var target = event.target;
        if (!target || (target !== _el && !_el.contains(target))) return false;
        var clientX = Number(event.clientX);
        var clientY = Number(event.clientY);
        // Chromium 的真实 mouse 会依次派发 pointermove 与兼容 mousemove。pointermove
        // 已完成同一坐标的 hit-test 后，兼容事件只需复用结论，避免重复触发几何查询；
        // interaction.enter 仍由下面的 _tooltipHovered 守卫保证每轮只调用一次。
        if (event.type === 'mousemove' && _tooltipHovered && _lastHoverPointer
                && _lastHoverPointer.input === 'pointer'
                && _lastHoverPointer.showGen === _showGen
                && _lastHoverPointer.clientX === clientX
                && _lastHoverPointer.clientY === clientY) return true;
        var hit = document.elementFromPoint(clientX, clientY);
        if (!hit || (hit !== _el && !_el.contains(hit))) return false;
        _lastHoverPointer = {
            clientX:clientX,
            clientY:clientY,
            showGen:_showGen,
            input:event.type === 'pointermove' ? 'pointer' : 'mouse'
        };
        if (_tooltipHovered) return true;
        var interaction = activeInteraction();
        if (interaction && interaction.enter && interaction.enter(event) === false) {
            _lastHoverPointer = null;
            return false;
        }
        _tooltipHovered = true;
        // 不取消过桥计时：140ms 到点仍做一次最终 hit-test。实际仍在浮层上时
        // 计时回调只保留 pending，之后 mouseleave 会重新安排收起。
        return true;
    }

    function trackHoverPointer(event) {
        if (!_visible || !event || !isFinite(Number(event.clientX)) || !isFinite(Number(event.clientY))) return;
        if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
        var target = event.target;
        var targetsTooltip = !!(_el && target && (target === _el || _el.contains(target)));
        if (targetsTooltip) return;
        _lastHoverPointer = {
            clientX:Number(event.clientX),
            clientY:Number(event.clientY),
            showGen:_showGen
        };
        if (!_tooltipHovered) return;
        _tooltipHovered = false;
        var interaction = activeInteraction();
        if (interaction && interaction.leave) interaction.leave(event);
        scheduleHoverHide();
    }

    function scheduleHoverHide() {
        pauseHoverHide();
        if (!_hoverHidePending) return;
        _hoverHideTimer = setTimeout(function() {
            _hoverHideTimer = null;
            if (!_hoverHidePending) return;
            if (pointerTargetsTooltip()) return;
            resetTooltipHover(true);
            var owner = _hoverHideOwner;
            _hoverHidePending = false;
            _hoverHideOwner = null;
            hide(owner);
        }, 140);
    }

    function normalizeProfile(value) {
        return value === PROFILE_DENSE || value === PROFILE_PINNED
            ? value : PROFILE_SIMPLE;
    }

    function notifyInteractionDismissed() {
        var handlers = activeInteraction();
        if (handlers && handlers.dismiss) handlers.dismiss();
    }

    function setInteraction(owner, handlers) {
        if (_interactionOwner != null && (_interactionOwner !== owner
                || _interactionHandlers !== handlers)) notifyInteractionDismissed();
        _interactionOwner = owner;
        _interactionHandlers = handlers || null;
    }

    function clearInteraction(owner) {
        if (owner != null && _interactionOwner !== owner) return;
        notifyInteractionDismissed();
        _interactionOwner = null;
        _interactionHandlers = null;
    }

    function activeInteraction() {
        return _interactionOwner != null && _interactionOwner === _owner ? _interactionHandlers : null;
    }

    var _readingNode = null;
    var _readingKind = '';

    function scrollableViewport() {
        if (!_el) return null;
        return _visible && _readingNode && _readingNode.scrollHeight > _readingNode.clientHeight + 1
            ? _readingNode : null;
    }

    function inspectionLabel(state) {
        if (state === 'pending') return '停留或 Alt + 滚轮，阅读完整说明';
        if (state === 'inspect') return '已进入检视 · 滚轮阅读 · Esc 退出';
        return '';
    }

    function ensureInspectionStatus() {
        if (!_el || _profile !== PROFILE_DENSE || _inspectionState === 'scan'
                || _inspectionState === 'idle') return null;
        var status = _el.querySelector('.panel-tooltip-inspection-status');
        if (!status) {
            status = document.createElement('div');
            status.className = 'panel-tooltip-inspection-status';
            status.setAttribute('aria-live', 'polite');
            status.innerHTML = '<span class="panel-tooltip-inspection-copy"></span>'
                + '<span class="panel-tooltip-inspection-meter" aria-hidden="true"></span>';
            _el.insertBefore(status, _el.firstChild);
        }
        var copy = status.querySelector('.panel-tooltip-inspection-copy');
        if (copy) copy.textContent = inspectionLabel(_inspectionState);
        return status;
    }

    function setInspectionState(state, remainingMs) {
        _inspectionState = state || 'idle';
        if (!_el) return false;
        _el.setAttribute('data-inspection-state', _inspectionState);
        if (remainingMs != null && isFinite(Number(remainingMs))) {
            _el.style.setProperty('--panel-tooltip-inspection-remaining',
                Math.max(1, Number(remainingMs)) + 'ms');
        } else {
            _el.style.removeProperty('--panel-tooltip-inspection-remaining');
        }
        var oldStatus = _el.querySelector('.panel-tooltip-inspection-status');
        var hadStatus = !!oldStatus;
        if ((_inspectionState === 'scan' || _inspectionState === 'idle') && oldStatus) {
            oldStatus.parentNode.removeChild(oldStatus);
            oldStatus = null;
        } else {
            oldStatus = ensureInspectionStatus();
        }
        return hadStatus !== !!oldStatus;
    }

    function configureProfile(profile, state) {
        _profile = normalizeProfile(profile);
        _pinned = _profile === PROFILE_PINNED;
        if (!_pinned) _pinnedTitle = '';
        if (!_el) return;
        _el.setAttribute('data-tooltip-profile', _profile);
        if (_pinned) {
            _el.setAttribute('role', 'dialog');
            _el.setAttribute('aria-modal', 'false');
            _el.setAttribute('aria-label', '物品检视器');
            setInspectionState('pinned');
        } else {
            _el.setAttribute('role', 'tooltip');
            _el.removeAttribute('aria-modal');
            _el.removeAttribute('aria-label');
            setInspectionState(state || (_profile === PROFILE_DENSE ? 'scan' : 'idle'));
        }
    }

    function replaceTooltipContent(html) {
        if (!_el) return;
        if (_profile !== PROFILE_PINNED) {
            _el.innerHTML = html && html.indexOf('flash-tt-rich') >= 0
                ? '<div class="panel-tooltip-reading-body">' + html + '</div>' : html;
            ensureInspectionStatus();
            return;
        }
        var shell = _el.querySelector('.panel-tooltip-inspector-shell');
        var body = shell && shell.querySelector('.panel-tooltip-inspector-body');
        if (!body) {
            _el.innerHTML = '';
            shell = document.createElement('section');
            shell.className = 'panel-tooltip-inspector-shell';
            var header = document.createElement('header');
            header.className = 'panel-tooltip-inspector-header';
            var title = document.createElement('span');
            title.className = 'panel-tooltip-inspector-title';
            // header 是滚进长文后唯一常驻的位置，展示实体名而非静态状态文案；
            // Esc 提示降级为独立 chip，不挤占标题宽度。
            title.textContent = _pinnedTitle || '物品检视';
            var hint = document.createElement('span');
            hint.className = 'panel-tooltip-inspector-keycap';
            hint.textContent = 'Esc';
            hint.setAttribute('aria-hidden', 'true');
            var close = document.createElement('button');
            close.type = 'button';
            close.className = 'panel-tooltip-inspector-close';
            close.setAttribute('aria-label', '退出物品检视（Esc）');
            close.textContent = '×';
            close.addEventListener('click', function(event) {
                event.preventDefault();
                event.stopPropagation();
                hide(_owner);
            });
            header.appendChild(title);
            header.appendChild(hint);
            header.appendChild(close);
            body = document.createElement('div');
            body.className = 'panel-tooltip-inspector-body';
            shell.appendChild(header);
            shell.appendChild(body);
            _el.appendChild(shell);
        }
        body.innerHTML = html;
    }

    function scrollReadingBy(delta, consumeAtBoundary) {
        var desc = scrollableViewport();
        if (!desc || !isFinite(Number(delta)) || Number(delta) === 0) return false;
        var before = desc.scrollTop;
        desc.scrollTop += Number(delta);
        return consumeAtBoundary || desc.scrollTop !== before;
    }

    function layoutReading(previousKind, previousOffset) {
        if (!_el || !_visible) return;
        var oldNode = _readingNode;
        if (previousKind == null) {
            previousKind = _readingKind;
            previousOffset = oldNode ? oldNode.scrollTop : 0;
        }
        var rich = _el.querySelector('.flash-tt-rich');
        var body = _el.querySelector('.panel-tooltip-reading-body');
        var desc = _el.querySelector('.flash-tt-desc, .kshop-tt-desc');
        _sideColumns = 1;
        var node = desc, kind = 'description';
        if (_pinned) {
            node = _el.querySelector('.panel-tooltip-inspector-body');
            kind = 'pinned';
        } else if (rich && body) {
            var stage = _el.closest && _el.closest('[data-tooltip-viewport]');
            var bounds = stage && stage.getBoundingClientRect();
            var stageScale = stage ? bounds.width / stage.clientWidth || 1 : 1;
            var vw = stage ? stage.clientWidth : window.innerWidth;
            var width = Math.max(1, vw - 2 * VIEWPORT_INSET);
            var viewportHeight = stage ? stage.clientHeight : window.innerHeight;
            var height = Math.max(1, viewportHeight - 2 * VIEWPORT_INSET
                - (_profile === PROFILE_DENSE ? 30 : 0)); // 状态条最大高度 23px，底部间距 7px。
            if (viewportHeight < 660) _el.setAttribute('data-tt-short-viewport', '');
            else _el.removeAttribute('data-tt-short-viewport');
            _el.style.setProperty('--tt-reading-width', width + 'px');
            _el.setAttribute('data-reading-target', 'measure');
            rich.classList.remove('flash-tt-rich--stacked');
            var side = rich.querySelector('.flash-tt-side');
            var intro = rich.querySelector('.flash-tt-intro-panel');
            var rail = rich.querySelector('.flash-tt-rail');
            unwrapSideColumns(side);
            resetIntroRows(intro);
            var rowGroups = collectSideRows(side);
            var railStyle = rail && getComputedStyle(rail);
            var railMargins = rail
                ? (parseFloat(railStyle.marginRight) || 0)
                    + (_layoutPreset !== 'legacy339' ? (parseFloat(railStyle.marginLeft) || 0) : 0)
                : 0;
            var railWidth = rail ? rail.offsetWidth + railMargins : 0;
            var richGap = parseFloat(getComputedStyle(rich).columnGap) || 0;
            var mainWidth = railWidth + (intro ? intro.offsetWidth : 0) + richGap;
            var mainExactWidth = (rail ? rail.getBoundingClientRect().width / stageScale + railMargins : 0)
                + (intro ? intro.getBoundingClientRect().width / stageScale : 0) + richGap;
            var clearTotalW = activeClearWidth(vw, stage, bounds, stageScale);
            var viewportSideAvail = Math.floor(width - mainWidth);
            var sideBudgetAvail = clearTotalW != null
                ? Math.min(viewportSideAvail, Math.max(scaledWidth(200), Math.floor(clearTotalW - Math.ceil(mainExactWidth))))
                : viewportSideAvail;
            var measureSuffix = function() { return Math.max(0, body.offsetHeight - rich.offsetHeight); };
            var layoutSide = side && (_layoutOptions.wholeSideWidth || _layoutOptions.balanceWidth);
            if (layoutSide) {
                sizeSide(side, desc, rowGroups, sideBudgetAvail,
                    function() { return Math.max(1, height - measureSuffix()); });
            } else {
                applyDescWidth();
                packSideRows(rowGroups);
            }
            var naturalWidth = mainWidth + (side ? side.offsetWidth : desc ? desc.offsetWidth : 0);
            var stacked = naturalWidth > width;
            rich.classList.toggle('flash-tt-rich--stacked', stacked);
            if (stacked) packSideRows(rowGroups);
            if (_layoutOptions.compactIntro && intro && rich.getAttribute('data-layout') !== 'narrow'
                    && !rich.classList.contains('flash-tt-rich--merge')) packIntroRows(intro);
            var suffixHeight = measureSuffix();
            var mainHeight = Math.max(intro ? intro.offsetHeight : 0, rail ? rail.offsetHeight : 0);
            var heightBudget = Math.max(1, height - suffixHeight);
            if (_layoutOptions.twoColumnSide && side && !stacked && mainHeight <= heightBudget) {
                var maxTooltipW = Math.min(width, Math.max(scaledWidth(860), Math.round(width * 0.82)));
                if (clearTotalW != null) maxTooltipW = Math.min(maxTooltipW, clearTotalW);
                _sideColumns = packSideColumns(side, rowGroups, heightBudget, Math.floor(maxTooltipW - Math.ceil(mainExactWidth)));
                suffixHeight = measureSuffix();
                heightBudget = Math.max(1, height - suffixHeight);
            }
            if (stacked || mainHeight + suffixHeight > height || (!side && !desc)) {
                node = body;
                kind = 'whole';
            } else if (side) {
                node = side;
                kind = 'side';
                height = heightBudget;
                if (!_layoutOptions.unclampSingleSideHeight && side.children.length === 1) {
                    height = Math.min(height, 520, window.innerHeight * 0.7);
                }
            } else {
                height = heightBudget;
            }
            _el.style.setProperty('--tt-reading-height', height + 'px');
        }
        _readingKind = node ? kind : '';
        _readingNode = node;
        _el.setAttribute('data-reading-target', _readingKind);
        // A classic scrollbar can reduce the final column width by a few pixels.
        if (rowGroups) packSideRows(rowGroups);
        if (oldNode && oldNode !== node) {
            oldNode.removeAttribute('data-tooltip-reading-viewport');
            oldNode.classList.remove('flash-tt-desc--scrollable');
            oldNode.removeAttribute('aria-label');
            oldNode.scrollTop = 0;
        }
        if (node) node.scrollTop = previousKind === kind ? (previousOffset || 0) : 0;
        var scrollable = !!scrollableViewport();
        _el.classList.toggle('panel-tooltip-scrollable', scrollable);
        if (node) {
            node.setAttribute('data-tooltip-reading-viewport', kind);
            node.classList.toggle('flash-tt-desc--scrollable', scrollable);
            if (scrollable) node.setAttribute('aria-label', '完整物品说明，可用滚轮或 PageUp、PageDown 滚动');
            else node.removeAttribute('aria-label');
        }
    }

    function refreshReadingGeometry() {
        if (!_visible) return;
        var couldScroll = _el.classList.contains('panel-tooltip-scrollable');
        layoutReading();
        var interaction = activeInteraction();
        if (couldScroll !== !!scrollableViewport() && interaction && interaction.contentChanged) interaction.contentChanged();
    }

    // ── COMMON native_interaction tooltip document 适配 ──
    //
    // document 语义/归一化/HTML 渲染由同目录 tooltip-document.js 承载（浏览器全局
    // PanelTooltipDocument，Node 可 require）。本模块只负责把 document 接到既有
    // show/update/bindAsync 管线：owner、scope、_showGen、迟到回包拒绝、定位与
    // 滚动语义不变，document 不产生第二套生命周期状态。
    //
    // 加载：tooltip-document.js 与 tooltip.js 同目录部署；init() 时按本文件
    // script URL 推导同目录路径注入。注入失败/尚未就绪时 document 入口安全回落
    // （buildDocumentHtml → '' → 调用方回落 legacy HTML 路径）。

    var _documentModuleSrc = null;
    var _documentModuleRequested = false;

    function docApi() {
        if (typeof PanelTooltipDocument !== 'undefined' && PanelTooltipDocument) {
            return PanelTooltipDocument;
        }
        if (typeof window !== 'undefined' && window.PanelTooltipDocument) {
            return window.PanelTooltipDocument;
        }
        return null;
    }

    function ensureDocumentModule() {
        if (docApi() || _documentModuleRequested) return;
        if (typeof document === 'undefined' || !document.createElement) return;
        var src = _documentModuleSrc;
        if (!src && document.querySelectorAll) {
            // 兜底：currentScript 不可用（少数注入形态）时扫 script[src$="tooltip.js"]
            var scripts = document.querySelectorAll('script[src]');
            for (var i = 0; i < scripts.length; i++) {
                var s = scripts[i].src || '';
                if (/tooltip\.js([?#].*)?$/.test(s)) {
                    src = s.replace(/tooltip\.js([?#].*)?$/, 'tooltip-document.js');
                    break;
                }
            }
        }
        if (!src) return;
        _documentModuleRequested = true;
        try {
            var el = document.createElement('script');
            el.src = src;
            el.async = true;
            el.onerror = function() {};
            var host = document.head || document.documentElement;
            if (host && host.appendChild) host.appendChild(el);
        } catch (e) { }
    }

    function normalizedDocumentOf(input) {
        var api = docApi();
        if (!api || typeof api.normalize !== 'function') return null;
        try { return api.normalize(input); } catch (e) { return null; }
    }

    function buildDocumentHtml(input, opts) {
        var api = docApi();
        if (!api || typeof api.buildHtml !== 'function') return '';
        try { return api.buildHtml(input, opts || {}); } catch (e) { return ''; }
    }

    // document.profile（simple/dense/pinned）→ 宿主交互 profile；
    // opts.profile 显式传入时面板场景优先。
    function profileForDocument(doc, override) {
        if (override) return normalizeProfile(override);
        if (doc && doc.profile === 'dense') return PROFILE_DENSE;
        if (doc && doc.profile === 'pinned') return PROFILE_PINNED;
        return PROFILE_SIMPLE;
    }

    function copyShowOpts(opts) {
        var copy = {};
        if (opts) {
            for (var key in opts) {
                if (Object.prototype.hasOwnProperty.call(opts, key)) copy[key] = opts[key];
            }
        }
        return copy;
    }

    // native_interaction 直连入口：host 转发 tooltip.show payload 时使用。
    // e 为 {clientX, clientY}——payload.x/y 是 Flash 逻辑锚点，坐标换算由调用方
    // （host 转发层）完成，本模块不在这里承担缩放换算。
    function showDocumentAtMouse(document_, e, owner, opts) {
        var doc = normalizedDocumentOf(document_);
        if (!doc) return false;
        var html = buildDocumentHtml(doc, opts);
        if (!html) return false;
        var o = copyShowOpts(opts);
        o.profile = profileForDocument(doc, o.profile);
        if (o.profile === PROFILE_PINNED && o.title == null && doc.title) o.title = doc.title;
        return showAtMouse(html, e, owner, o);
    }

    function showDocumentAnchored(document_, anchorEl, opts) {
        var doc = normalizedDocumentOf(document_);
        if (!doc) return false;
        var html = buildDocumentHtml(doc, opts);
        if (!html) return false;
        var o = copyShowOpts(opts);
        o.profile = profileForDocument(doc, o.profile);
        if (o.profile === PROFILE_PINNED && o.title == null && doc.title) o.title = doc.title;
        return showAnchored(html, anchorEl, o);
    }

    function showDocumentPinned(document_, anchorEl, opts) {
        var doc = normalizedDocumentOf(document_);
        if (!doc) return false;
        var html = buildDocumentHtml(doc, opts);
        if (!html) return false;
        var o = copyShowOpts(opts);
        if (o.title == null && doc.title) o.title = doc.title;
        return showPinned(html, anchorEl, o);
    }

    // 同一 show 内的 document 内容刷新（对应 native-tooltip "同 requestId 重复
    // show = 内容/锚点刷新"语义）；owner 不匹配或不可见时按 updateContent 拒绝。
    function updateContentDocument(document_, owner, opts) {
        var html = buildDocumentHtml(document_, opts);
        if (!html) return false;
        return updateContent(html, owner);
    }

    function init() {
        ensureDocumentModule();
        _el = document.getElementById('panel-tooltip');
        if (_el) {
            var initialPreset = _el.getAttribute('data-layout-preset');
            if (!_layoutExplicit && Object.prototype.hasOwnProperty.call(LAYOUT_PRESETS, initialPreset)) {
                _layoutPreset = initialPreset;
                _layoutOptions = optionsForPreset(initialPreset);
            }
            applyLayoutOptions();
            _el.setAttribute('role', 'tooltip');
            _el.setAttribute('aria-hidden', _visible ? 'false' : 'true');
            // enter 只能表示几何命中发生变化；必须等 move 真正落在浮层上才确认交互。
            // PointerEvent 环境直接消费 pointermove，让 pen 不依赖 UA 是否派发
            // 兼容 mousemove；同时保留 mousemove 给旧浏览器与现有调用方。
            if (typeof window !== 'undefined' && typeof window.PointerEvent === 'function') {
                _el.addEventListener('pointermove', confirmTooltipHover);
            }
            _el.addEventListener('mousemove', confirmTooltipHover);
            _el.addEventListener('mouseleave', function(event) {
                if (!_tooltipHovered) return;
                _tooltipHovered = false;
                _lastHoverPointer = null;
                var interaction = activeInteraction();
                if (interaction && interaction.leave) interaction.leave(event);
                scheduleHoverHide();
            });
            _el.addEventListener('wheel', function(event) {
                if (scrollReadingBy(event.deltaY, _profile === PROFILE_PINNED)) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            }, {passive:false});
            if (typeof window !== 'undefined' && typeof window.PointerEvent === 'function') {
                document.addEventListener('pointermove', trackHoverPointer, true);
                document.addEventListener('pointerdown', notePointerInput, true);
            } else {
                document.addEventListener('mousemove', trackHoverPointer, true);
                document.addEventListener('mousedown', notePointerInput, true);
            }
            document.addEventListener('keydown', noteKeyboardInput, true);
            window.addEventListener('blur', function() {
                if (_pointerAsyncBinding && typeof _pointerAsyncBinding.onInspectionInterrupt === 'function') {
                    _pointerAsyncBinding.onInspectionInterrupt('blur');
                }
            });
            document.addEventListener('scroll', function(event) {
                if (_pointerAsyncBinding && typeof _pointerAsyncBinding.onAnchorScroll === 'function') {
                    _pointerAsyncBinding.onAnchorScroll(event && event.target);
                }
            }, true);
            window.addEventListener('resize', function() {
                if (!_visible) return;
                refreshReadingGeometry();
                if (_lastAnchor) positionAnchored(_lastAnchor);
                else if (_lastEvt) positionAtMouse(_lastEvt);
            });
        }
    }

    /** 获取 tooltip DOM 元素 */
    function getElement() { return _el; }

    /** 是否正在显示 */
    function isVisible(owner) {
        return _visible && (arguments.length === 0 || owner == null || _owner === owner);
    }

    // ── 内部清理 ──
    function cleanupHandlers() {
        if (_outsideListener) {
            document.removeEventListener('click', _outsideListener);
            _outsideListener = null;
        }
        if (_autoTimer) {
            clearTimeout(_autoTimer);
            _autoTimer = null;
        }
    }

    // ── hover 模式 ──

    /** hover 模式：在鼠标位置显示 tooltip，设置内容；opts.placement 可选区域定侧偏好 */
    function showAtMouse(html, e, owner, opts) {
        if (!_el) return false;
        opts = opts || {};
        var requestedProfile = normalizeProfile(opts.profile);
        // 固定检视器只由显式 close / outside-click / 下一次 showPinned 替换。普通 hover
        // 即使来自另一个 binding，也不能在用户阅读时偷偷改写检视内容。
        if (_pinned && requestedProfile !== PROFILE_PINNED) return false;
        cleanupHandlers();
        clearHoverHide();
        resetTooltipHover(true);
        clearInteraction();
        _showGen++;                  // 让上一次 show 注册的延迟 reposition 全部失效
        _owner = owner == null ? null : owner;
        configureProfile(requestedProfile,
            requestedProfile === PROFILE_DENSE ? 'scan' : 'idle');
        if (requestedProfile === PROFILE_PINNED) {
            _pinnedTitle = typeof opts.title === 'string' ? opts.title : '';
        }
        resetPlacementState(opts.placement);
        replaceTooltipContent(html);
        cancelFadeOut();
        _el.style.display = 'block';
        _el.setAttribute('aria-hidden', 'false');
        _visible = true;
        _lastAnchor = null;
        _lastEvt = e ? {
            clientX: e.clientX,
            clientY: e.clientY,
            anchor: opts.anchor || e.currentTarget || e.target || null
        } : null;
        // 双面板模式：结合当前锚点无碰撞走廊宽与文本估宽排版；
        // 内容只在 show/updateContent/resize 时变化，鼠标移动不重算。
        layoutReading('', 0);
        if (_lastEvt) {
            positionAtMouse(_lastEvt);
            // Safety net：覆盖 async 加载源（字体 swap / icon 图加载 / 外部资源）
            var pointerPosition = _lastEvt;
            scheduleReposition(function() { if (_lastEvt) positionAtMouse(_lastEvt); }, _showGen);
        }
        return true;
    }

    // 多 tier 重新定位：每层覆盖不同 async 源。
    //   Tier 0: document.fonts.ready —— 字体 swap 是首次悬浮错位的主因；
    //           subsequent hover 时这个 Promise 已 resolved，几乎零成本。
    //   Tier 1: 双 raf —— 覆盖 layout/paint 两帧，处理 transform/CSSOM 稳定
    //   Tier 2: img.onload —— icon 图首次加载完成后再 reposition
    //   Tier 3: 80ms setTimeout —— 极端外部资源延迟兜底
    //
    // alive(gen) 守卫：每个回调必须同时满足 _visible && _showGen === gen 才 fire。
    // _visible 单独不够——hide()+showAtMouse() 之间，旧回调会把新 tooltip 错位到旧坐标。
    // img.onload 即使 img 已被 innerHTML 替换、脱离 DOM，仍可能触发，所以 gen 守卫是
    // 唯一可靠的"哪个 show 注册的"标识。
    function scheduleReposition(reposition, gen) {
        function alive() { return _visible && _showGen === gen; }
        function run() {
            if (alive()) { refreshReadingGeometry(); reposition(); }
        }
        // Tier 0: 字体 ready
        if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
            document.fonts.ready.then(run);
        }
        // Tier 1: 双 raf
        requestAnimationFrame(function() {
            if (!alive()) return;
            requestAnimationFrame(run);
        });
        // Tier 2: img.onload —— icon 异步加载
        var imgs = _el.querySelectorAll('img');
        for (var i = 0; i < imgs.length; i++) {
            var img = imgs[i];
            if (img.complete) continue;
            img.addEventListener('load', run, { once: true });
            img.addEventListener('error', run, { once: true });
        }
        // Tier 3: 80ms 兜底
        // updateContent 时会再次调用，覆盖前一次的 timer 避免叠加。hide() 也会清掉。
        if (_repositionTimer) clearTimeout(_repositionTimer);
        _repositionTimer = setTimeout(function() {
            _repositionTimer = null;
            run();
        }, 80);
    }

    // ── AS2 TooltipLayout port — desc 宽度估算 ──
    //
    // 公式 / 常量来自：scripts/类定义/org/flashNight/gesh/tooltip/TooltipLayout.as
    //   + scripts/类定义/org/flashNight/gesh/tooltip/TooltipConstants.as
    //
    // 1) htmlScoresBoth — 字符权重扫描得 {total, maxLine, lineCount}
    //    ASCII=1, CJK=2, Space=0.5, <BR>/换行 flushLine
    // 2) estimateMainWidth — 默认沿用 sqrt 公式，但阅读宽度不超过 280；
    //    总显示权重超过 900（约 450 个汉字）或默认窄栏实际折行超过 18 行才扩到 420。
    //
    // ⚠️ 跨语言常量同步：以下数值与 TooltipConstants.as 一一对应，AS2 端改了 web 端必须同步：
    //   TT_PIX_PER_UNIT     ↔ TooltipConstants.PIX_PER_UNIT          (6.0)
    //   TT_LINE_HEIGHT      ↔ TooltipConstants.LINE_HEIGHT            (15)
    //   TT_RATIO_MIN/MAX    ↔ RATIO_MIN / RATIO_MAX                  (0.618 / 1.5)
    //   TT_RATIO_SCORE_CAP  ↔ RATIO_SCORE_CAP                         (300)
    //   TT_MAX_LINES        ↔ MAX_RENDERED_LINES                      (32)
    //   TT_LINE_GUTTER      ↔ LINE_GUTTER                             (20)
    //   TT_MIN_W          ↔ MIN_W                                    (150)
    // 阅读宽度门槛与 NativeTooltipLayout 保持一致，不再沿用 AS2 的 MAX_W=650。
    var TT_PIX_PER_UNIT = 6.0;
    var TT_LINE_HEIGHT = 15;
    var TT_RATIO_MIN = 0.618, TT_RATIO_MAX = 1.5, TT_RATIO_SCORE_CAP = 300;
    var TT_MAX_LINES = 32, TT_LINE_GUTTER = 20, TT_MIN_W = 150;
    var TT_DEFAULT_W = 280, TT_MAX_W = 420;
    var TT_BALANCE_MAX_W = 560;
    var TT_EXPAND_SCORE = 900, TT_EXPAND_LINES = 18;

    function htmlScoresBoth(s, plainText) {
        if (!s) return { total: 0, maxLine: 0, lineCount: 1 };
        var i = 0, n = s.length;
        var total = 0, lineScore = 0, maxLine = 0, lineCount = 1;
        while (i < n) {
            var c = s.charCodeAt(i);
            if (!plainText && c === 60) {  // '<'
                var c1 = s.charCodeAt(i + 1);
                var c2 = s.charCodeAt(i + 2);
                if ((c1 === 66 || c1 === 98) && (c2 === 82 || c2 === 114)) {
                    // <BR ...> / <br ...>
                    if (lineScore > maxLine) maxLine = lineScore;
                    lineScore = 0; lineCount++;
                }
                while (i < n && s.charCodeAt(i) !== 62) i++;
                i++;
                continue;
            }
            if (c === 10 || c === 13) {
                if (lineScore > maxLine) maxLine = lineScore;
                lineScore = 0; lineCount++;
                i++; continue;
            }
            var w;
            if (c === 32 || c === 9) w = 0.5;
            else if (c < 128) w = 1;
            else if (c >= 0x4E00 && c <= 0x9FFF) w = 2;
            else if (c >= 0x3000 && c <= 0x33FF) w = 2;
            else if (c >= 0xFF00 && c <= 0xFFEF) w = 2;
            else if (c < 256) w = 1;
            else w = 2;
            total += w;
            lineScore += w;
            i++;
        }
        if (lineScore > maxLine) maxLine = lineScore;
        return { total: total, maxLine: maxLine, lineCount: lineCount };
    }

    function estimateMainWidth(scores, renderedLineCount) {
        if (scores.total <= 0) return TT_MIN_W;
        if (scores.total > TT_EXPAND_SCORE
                || Math.max(scores.lineCount, renderedLineCount || 0) > TT_EXPAND_LINES) {
            if (_layoutOptions.balanceWidth) {
                return Math.max(TT_DEFAULT_W, Math.min(TT_MAX_W, scores.maxLine * TT_PIX_PER_UNIT + 28));
            }
            return TT_MAX_W;
        }
        var t = scores.total / TT_RATIO_SCORE_CAP;
        if (t > 1) t = 1;
        var ss = t * t * (3 - 2 * t);
        var r = TT_RATIO_MIN + ss * (TT_RATIO_MAX - TT_RATIO_MIN);
        var sqrtW = Math.sqrt(r * scores.total * TT_PIX_PER_UNIT * TT_LINE_HEIGHT);
        var wFloor = scores.total * TT_PIX_PER_UNIT / TT_MAX_LINES;
        if (sqrtW < wFloor) sqrtW = wFloor;
        if (scores.maxLine > 0) {
            var maxLineW = scores.maxLine * TT_PIX_PER_UNIT + TT_LINE_GUTTER;
            if (sqrtW > maxLineW) sqrtW = maxLineW;
        }
        return Math.max(TT_MIN_W, Math.min(sqrtW, TT_DEFAULT_W));
    }

    function overlayScale() {
        var value = parseFloat(getComputedStyle(document.documentElement)
            .getPropertyValue('--cf7-overlay-scale'));
        return isFinite(value) && value > 0 ? value : 1;
    }

    function textScale() {
        var scale = overlayScale();
        return _layoutOptions.noSubOneWidthShrink ? Math.max(1, scale) : scale;
    }

    function scaledWidth(value) {
        return Math.max(1, Math.round(value * textScale()));
    }

    function renderedTextLineCount(panel) {
        if (!panel) return 0;
        var style = getComputedStyle(panel);
        var lineHeight = parseFloat(style.lineHeight);
        if (!(lineHeight > 0)) return 0;
        var verticalPadding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        return Math.max(1, Math.round((panel.scrollHeight - verticalPadding) / lineHeight));
    }

    function markRowPairs(rows, fits, fullClass, canPairWith) {
        var paired = false;
        for (var i = 0; i < rows.length; i++) {
            if (i + 1 < rows.length && fits(rows[i], i) && fits(rows[i + 1], i + 1)
                    && (!canPairWith || canPairWith(rows[i], rows[i + 1], i))) {
                rows[i].classList.remove(fullClass);
                rows[++i].classList.remove(fullClass);
                paired = true;
            } else {
                rows[i].classList.add(fullClass);
            }
        }
        return paired;
    }

    function leadingIndentCount(text) {
        if (!text) return 0;
        var count = 0;
        for (var i = 0; i < text.length; i++) {
            var ch = text.charAt(i);
            if (ch === ' ' || ch === '\u00a0') count++;
            else if (ch === '\u3000') count += 2;
            else break;
        }
        return count;
    }

    function isModInfoHeadingOrParent(rows, index) {
        var row = rows[index];
        var raw = row ? (row.textContent || '') : '';
        var trimmed = raw.trim();
        if (!trimmed || trimmed.charAt(0) === '【' || /[：:]$/.test(trimmed)) return true;
        var indent = leadingIndentCount(raw);
        var next = index + 1 < rows.length ? rows[index + 1] : null;
        if (next && next.classList.contains('flash-tt-attach-row--child')
                && !next.querySelector('.flash-tt-attach-name')) {
            if (leadingIndentCount(next.textContent || '') > indent) return true;
        }
        return false;
    }

    function resetIntroRows(intro) {
        var source = intro && intro.querySelector('.flash-tt-intro-lines');
        var original = source && _introOriginalNodes.get(source);
        if (!original) return;
        source.classList.remove('flash-tt-intro-lines--2col');
        source.replaceChildren.apply(source, original);
        _introOriginalNodes.delete(source);
    }

    function packIntroRows(intro) {
        var source = intro.querySelector('.flash-tt-intro-lines');
        if (!source || !/[：:]/.test(source.textContent) || !source.querySelector('br')) return;
        // Legacy Web HTML can contain block components and controls. Only split styled inline text.
        if (source.querySelector(':not(span, b, strong, i, em, u, s, br, svg, svg *)')) return;
        var halfW = Math.floor((source.parentNode.clientWidth - scaledWidth(6)) / 2);
        var original = Array.from(source.childNodes);
        var range = document.createRange();
        range.selectNodeContents(source);
        var lines = [];
        function addLine() {
            var line = document.createElement('span');
            line.className = 'flash-tt-intro-line';
            line.appendChild(range.cloneContents());
            lines.push(line);
        }
        source.querySelectorAll('br').forEach(function(br) {
            range.setEndAfter(br);
            addLine();
            range.setEnd(source, original.length);
            range.setStartAfter(br);
        });
        if (!range.collapsed) addLine();
        source.classList.add('flash-tt-intro-lines--measuring');
        source.replaceChildren.apply(source, lines);
        var paired = markRowPairs(lines, function(line) {
            var text = line.textContent.trim();
            return /[：:]/.test(text) && !/^(固有结构|禁止挂点)/.test(text)
                && parseFloat(getComputedStyle(line).width) <= halfW;
        }, 'flash-tt-intro-line--full');
        source.classList.remove('flash-tt-intro-lines--measuring');
        if (paired) {
            _introOriginalNodes.set(source, original);
            source.classList.add('flash-tt-intro-lines--2col');
        } else {
            source.replaceChildren.apply(source, original);
        }
    }

    function collectSideRows(side) {
        if (!side) return [];
        var groups = [];
        side.querySelectorAll('.flash-tt-attach-rows').forEach(function(group) {
            var kind = group.getAttribute('data-row-kind');
            if (kind !== 'modinfo' && kind !== 'upgrades' && kind !== 'acquisition') return;
            group.classList.remove('flash-tt-attach-rows--2col');
            var rows = Array.from(group.children);
            rows.forEach(function(row) { row.classList.remove('flash-tt-attach-row--full'); });
            if (_layoutOptions.compactRows) groups.push({group: group, kind: kind, rows: rows, widths: null});
        });
        return groups;
    }

    function packSideRows(groups) {
        if (!groups.length) return;
        var minWidth = 300 * textScale();
        var gap = scaledWidth(8);
        groups.forEach(function(info) {
            var group = info.group;
            var innerW = group.clientWidth;
            if (innerW < minWidth) {
                group.classList.remove('flash-tt-attach-rows--2col');
                info.rows.forEach(function(row) { row.classList.remove('flash-tt-attach-row--full'); });
                return;
            }
            if (!info.widths) {
                group.classList.remove('flash-tt-attach-rows--2col');
                group.classList.add('flash-tt-attach-rows--measuring');
                info.widths = new Map();
                info.rows.forEach(function(row) {
                    if (!row.classList.contains('flash-tt-attach-row--child') || row.querySelector('br')) return;
                    if (info.kind === 'modinfo' && row.querySelector('.flash-tt-attach-name')) return;
                    info.widths.set(row, parseFloat(getComputedStyle(row).width));
                });
                group.classList.remove('flash-tt-attach-rows--measuring');
            }
            var indent = parseFloat(getComputedStyle(group).getPropertyValue('--tt-attach-row-indent')) || 0;
            var halfW = Math.floor((innerW - indent - gap) / 2);
            var paired = markRowPairs(info.rows, function(row, idx) {
                if (!(info.widths.get(row) <= halfW)) return false;
                if (info.kind === 'modinfo' && isModInfoHeadingOrParent(info.rows, idx)) return false;
                return true;
            }, 'flash-tt-attach-row--full', info.kind === 'modinfo' ? function(a, b) {
                return leadingIndentCount(a.textContent || '') === leadingIndentCount(b.textContent || '');
            } : null);
            group.classList.toggle('flash-tt-attach-rows--2col', paired);
        });
    }

    function setSideWidth(side, width, groups) {
        side.style.width = width + 'px';
        packSideRows(groups);
    }

    function scoreSide(panels) {
        var score = {total: 0, maxLine: 0, lineCount: (panels.length - 1) * 2};
        panels.forEach(function(panel) {
            var current = htmlScoresBoth(panel.innerText, true);
            score.total += current.total;
            score.lineCount += current.lineCount;
            score.maxLine = Math.max(score.maxLine, current.maxLine);
        });
        return score;
    }

    function requiredAcquisitionWidth(side) {
        var required = 0;
        side.classList.add('flash-tt-side--measuring-acquisition');
        side.querySelectorAll('.flash-tt-sub-panel--acquisition').forEach(function(panel) {
            var style = getComputedStyle(panel);
            var chrome = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
                + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
            panel.querySelectorAll('.flash-tt-attach-row, .flash-tt-sub-title').forEach(function(row) {
                var rowStyle = getComputedStyle(row);
                required = Math.max(required, parseFloat(rowStyle.width) + parseFloat(rowStyle.marginLeft) + chrome);
            });
        });
        side.classList.remove('flash-tt-side--measuring-acquisition');
        return Math.ceil(required);
    }

    function sizeSide(side, desc, groups, availableSideWidth, getHeightBudget) {
        var panels = Array.from(side.children);
        if (!panels.length) return;
        var scores = _layoutOptions.wholeSideWidth ? scoreSide(panels) : htmlScoresBoth((desc || side).innerHTML);
        var minBase = _layoutOptions.wholeSideWidth && (panels.length > (desc ? 1 : 0) || scores.total >= 120)
            ? 200 : TT_MIN_W;
        // If the readable minimum cannot fit beside the intro, the caller switches to stacked.
        var sideMaxAvail = Math.max(scaledWidth(minBase), availableSideWidth);
        var normalCap = Math.min(scaledWidth(TT_MAX_W), sideMaxAvail);
        var effectiveMax = _layoutOptions.balanceWidth
            ? Math.min(scaledWidth(TT_BALANCE_MAX_W), sideMaxAvail) : normalCap;
        var width = Math.min(normalCap, scaledWidth(Math.max(minBase, estimateMainWidth(scores))));
        var required = requiredAcquisitionWidth(side);
        side.style.width = Math.max(width, Math.min(effectiveMax, required)) + 'px';
        var lineHeight = parseFloat(getComputedStyle(panels[0]).lineHeight) || TT_LINE_HEIGHT;
        var renderedLines = _layoutOptions.wholeSideWidth ? Math.round(side.offsetHeight / lineHeight)
            : desc ? renderedTextLineCount(desc) : panels.reduce(function(count, panel) {
                return count + renderedTextLineCount(panel);
            }, 0);
        width = Math.max(width, Math.min(normalCap, scaledWidth(estimateMainWidth(scores, renderedLines))),
            Math.min(effectiveMax, required));
        setSideWidth(side, width, groups);
        if (!_layoutOptions.balanceWidth || width >= effectiveMax || side.offsetHeight <= getHeightBudget()) return;
        setSideWidth(side, effectiveMax, groups);
        if (side.offsetHeight > getHeightBudget()) return;
        var low = width, high = effectiveMax;
        var tolerance = scaledWidth(16);
        for (var probe = 0; probe < 4 && high - low > tolerance; probe++) {
            var mid = Math.floor((low + high) / 2);
            setSideWidth(side, mid, groups);
            if (side.offsetHeight > getHeightBudget()) low = mid;
            else high = mid;
        }
        setSideWidth(side, high, groups);
    }

    function unwrapSideColumns(side) {
        if (!side || !side.classList.contains('flash-tt-side--2col')) return;
        Array.from(side.children).forEach(function(column) {
            while (column.firstChild) side.insertBefore(column.firstChild, column);
            column.remove();
        });
        side.classList.remove('flash-tt-side--2col');
        side.style.removeProperty('--tt-side-column-gap');
    }

    function packSideColumns(side, groups, heightBudget, twoColBudgetW) {
        var panels = Array.from(side.children);
        var singleColH = side.offsetHeight;
        if (panels.length < 2 || singleColH <= heightBudget || twoColBudgetW < scaledWidth(540)) return 1;
        var singleWidth = side.style.width;
        var gap = scaledWidth(_layoutOptions.compactRows ? 4 : 6);
        var colW = Math.min(scaledWidth(380), Math.floor((twoColBudgetW - gap) / 2));
        setSideWidth(side, colW, groups);
        var heights = panels.map(function(panel) { return panel.offsetHeight; });
        var total = heights.reduce(function(sum, h) { return sum + h; }, 0);
        var prefix = 0, bestCut = 1, bestHeight = Infinity, bestLeftHeavy = false, bestDiff = Infinity;
        for (var cut = 1; cut < panels.length; cut++) {
            prefix += heights[cut - 1];
            var h1 = prefix + (cut - 1) * gap;
            var h2 = total - prefix + (panels.length - cut - 1) * gap;
            var height = Math.max(h1, h2), diff = Math.abs(h1 - h2), leftHeavy = h1 >= h2;
            if (height < bestHeight || height === bestHeight
                    && (leftHeavy === bestLeftHeavy ? diff < bestDiff : leftHeavy)) {
                bestCut = cut;
                bestHeight = height;
                bestLeftHeavy = leftHeavy;
                bestDiff = diff;
            }
        }
        if (bestHeight > heightBudget && bestHeight >= singleColH - scaledWidth(48)) {
            side.style.width = singleWidth;
            packSideRows(groups);
            return 1;
        }
        side.style.width = (2 * colW + gap) + 'px';
        side.style.setProperty('--tt-side-column-gap', gap + 'px');
        side.classList.add('flash-tt-side--2col');
        [panels.slice(0, bestCut), panels.slice(bestCut)].forEach(function(items) {
            var column = document.createElement('div');
            column.className = 'flash-tt-side-col';
            side.appendChild(column);
            items.forEach(function(panel) { column.appendChild(panel); });
        });
        return 2;
    }

    // 侧栏宽度：有描述栏时整列与描述栏同宽（子框 stretch 到同一宽度）；只有
    // role:"sub" 子框时按内容估算一次，避免列宽缩成最长行或撑满整条 tooltip。
    // 任一子框被内容强制横向撑开时，以最宽子框为准整体加宽，避免出现无法操作的横滚动条。
    function requiredSubPanelWidth(side) {
        if (!side) return 0;
        var panels = side.querySelectorAll('.flash-tt-sub-panel');
        var required = 0;
        for (var i = 0; i < panels.length; i++) {
            var panel = panels[i];
            // 先由调用方把侧栏夹到预期宽度；scrollWidth 才是内容所需宽度。
            // offsetWidth 单独包含 unconstrained 布局结果，不能直接当成内容需求。
            var chromeWidth = panel.offsetWidth - panel.clientWidth;
            var width = panel.scrollWidth + chromeWidth;
            if (width > required) required = width;
        }
        return required;
    }

    function applySideWidth(side) {
        if (!side || side.querySelector('.flash-tt-desc')) return;
        var scores = htmlScoresBoth(side.innerHTML);
        var w = scaledWidth(estimateMainWidth(scores));
        side.style.width = w + 'px';
        var renderedLines = 0;
        var subPanels = side.querySelectorAll('.flash-tt-sub-panel');
        for (var i = 0; i < subPanels.length; i++)
            renderedLines += renderedTextLineCount(subPanels[i]);
        var expandedW = scaledWidth(estimateMainWidth(scores, renderedLines));
        if (expandedW > w) {
            w = expandedW;
            side.style.width = w + 'px';
        }
        var required = requiredSubPanelWidth(side);
        if (required > w) w = required;
        side.style.width = w + 'px';
    }

    // 给 desc 写 inline width（侧栏整列同宽）；无 desc 时只给纯子框侧栏估宽。
    function applyDescWidth() {
        var rich = _el.querySelector('.flash-tt-rich');
        if (!rich) return;
        // pinned-inspector 的 desc 由 CSS 锁 width:100%（壳内整宽阅读面）；内容估算
        // 写出的 inline width 会打穿它，让右缘悬空并随物品逐个跳动。
        if (_profile === PROFILE_PINNED) return;
        var side = rich.querySelector('.flash-tt-side');
        // legacy buildItemRichHtml 的 desc 仍是 rich 的直系子元素（没有侧栏），
        // 这里按 rich 全域找 desc，两条路径共用同一套宽度估算。
        var descPanel = rich.querySelector('.flash-tt-desc');
        if (!descPanel) {
            applySideWidth(side);
            return;
        }
        var scores = htmlScoresBoth(descPanel.innerHTML);
        var w = scaledWidth(estimateMainWidth(scores));
        (side || descPanel).style.width = w + 'px';
        var expandedW = scaledWidth(estimateMainWidth(scores, renderedTextLineCount(descPanel)));
        if (expandedW > w) {
            w = expandedW;
            (side || descPanel).style.width = w + 'px';
        }
        // 侧栏先取 desc 的实际 border-box，再在这个约束下测量不可折行子框；
        // 只有内容确实溢出时才加宽整列，不能把子框初始铺满宽度当成需求。
        var sideW = (side || descPanel).offsetWidth || w;
        if (side) side.style.width = sideW + 'px';
        var required = requiredSubPanelWidth(side);
        if (required > sideW) {
            sideW = required;
            if (!side) descPanel.style.width = sideW + 'px';
        }
        if (side) side.style.width = sideW + 'px';
    }

    /** hover 模式：跟随鼠标移动 */
    function followMouse(e, owner) {
        if (!_el || !_visible || (owner != null && _owner !== owner)) return;
        _lastEvt = {
            clientX: e.clientX,
            clientY: e.clientY,
            // 优先保留 show 时确定的锚点——它可能携带调用方的容器级 anchor 覆盖，
            // 不能被每次 move 的 currentTarget 冲掉。
            anchor: (_lastEvt && _lastEvt.anchor) || e.currentTarget || e.target || null
        };
        positionAtMouse(_lastEvt);
    }

    // Web tooltip 的几何契约与 AS2 视觉契约分离：内容仍复用 TooltipComposer，
    // 但浮层作为一个整体围绕触发元素放置。初始位置不得覆盖触发元素或当前鼠标热点；
    // 空间不足时按 left -> right -> top -> bottom 选择最小碰撞候选，再夹紧视口。
    var POINTER_EXCLUSION = 16;
    var ANCHOR_GAP = 10;
    var VIEWPORT_INSET = 8;
    var _lastPlacement = null;
    // 侧向稳定性（2026-08 角色构筑"忽左忽右"修复）：
    //   _placementHint   — 调用方区域定侧偏好（bindAsync options.placement /
    //                      showAtMouse/showAnchored opts.placement），仅作首轮候选；
    //   _lockedPlacement — 本次 show 已锁定的 placement。同一次 show 内，锁定侧在主轴
    //                      方向仍可行时直接沿用，不再为逐像素的鼠标移动、basic→rich
    //                      内容替换或字体/图片迟到的尺寸抖动重新打分；仅当原侧已放不下
    //                      （主轴方向必须夹紧）才解锁并全量重打分。每次 show*/hide 重置。
    var PLACEMENT_EPS = 0.5;
    var _placementHint = null;
    var _lockedPlacement = null;

    function clamp(value, minimum, maximum) {
        return Math.max(minimum, Math.min(value, maximum));
    }

    function clampToPixelInset(value, extent, size, scale) {
        var max = Math.max(VIEWPORT_INSET, extent - size - VIEWPORT_INSET);
        var firstPixel = Math.ceil(VIEWPORT_INSET * scale) / scale;
        var lastPixel = Math.floor(max * scale) / scale;
        return firstPixel <= lastPixel ? clamp(value, firstPixel, lastPixel) : clamp(value, VIEWPORT_INSET, max);
    }

    function overlapArea(a, b) {
        var width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        var height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        return width * height;
    }

    function rectAt(x, y, width, height) {
        return {left:x, top:y, right:x + width, bottom:y + height, width:width, height:height};
    }

    function anchorRectOf(anchor, pointer) {
        if (anchor && anchor.isConnected !== false && typeof anchor.getBoundingClientRect === 'function') {
            return anchor.getBoundingClientRect();
        }
        var x = Number(pointer && pointer.clientX) || 0;
        var y = Number(pointer && pointer.clientY) || 0;
        return {left:x, right:x, top:y, bottom:y, width:0, height:0};
    }

    // 锚点感知的无碰撞单侧走廊宽度：保证 Tier 1–4 扩宽与双侧列不会把浮层撑破
    // 锚点左右两翼空间而被视口 clamp 推回鼠标/当前格上方；legacy339 与 pinned 不启用。
    function activeClearWidth(vw, stage, bounds, scale) {
        if (_pinned || _layoutPreset === 'legacy339') return null;
        if (!(_layoutOptions.wholeSideWidth || _layoutOptions.balanceWidth || _layoutOptions.twoColumnSide)) return null;
        if (!_lastAnchor && !_lastEvt) return null;
        var pointer = _lastAnchor ? null : _lastEvt;
        var anchorEl = _lastAnchor || (_lastEvt && _lastEvt.anchor) || null;
        var anchorRect = anchorRectOf(anchorEl, pointer);
        if (stage && bounds) {
            anchorRect = rectAt((anchorRect.left - bounds.left) / scale, (anchorRect.top - bounds.top) / scale,
                anchorRect.width / scale, anchorRect.height / scale);
        }
        var leftClear = Math.floor(anchorRect.left - ANCHOR_GAP - VIEWPORT_INSET);
        var rightClear = Math.floor(vw - VIEWPORT_INSET - anchorRect.right - ANCHOR_GAP);
        var clear = Math.max(leftClear, rightClear);
        return clear > 0 ? clear : 0;
    }

    function normalizePlacement(value) {
        return (value === 'left' || value === 'right' || value === 'top' || value === 'bottom')
            ? value : null;
    }

    function resetPlacementState(hint) {
        _placementHint = normalizePlacement(hint);
        _lockedPlacement = null;
    }

    // 四个候选的公式单一来源：打分、锁定、偏好三条路径共用，避免公式漂移。
    function placementCandidate(name, anchorRect, tw, th) {
        switch (name) {
            case 'left':   return {name:'left',   x:anchorRect.left - tw - ANCHOR_GAP, y:anchorRect.top, width:tw, height:th};
            case 'right':  return {name:'right',  x:anchorRect.right + ANCHOR_GAP,     y:anchorRect.top, width:tw, height:th};
            case 'top':    return {name:'top',    x:anchorRect.left, y:anchorRect.top - th - ANCHOR_GAP, width:tw, height:th};
            case 'bottom': return {name:'bottom', x:anchorRect.left, y:anchorRect.bottom + ANCHOR_GAP,   width:tw, height:th};
            default: return null;
        }
    }

    // 可行性只要求主轴方向不依赖视口夹紧（需要夹紧 = 该侧已放不下，应解锁重选）；
    // 副轴允许夹紧——垂直/水平微调不改变侧向语义，与打分路径的 clamp 结果一致，
    // 也避免边界槽位因 1px 抖动每帧解锁重打分。
    function placementFeasible(candidate, vw, vh) {
        if (!candidate) return false;
        if (candidate.name === 'left') return candidate.x >= VIEWPORT_INSET - PLACEMENT_EPS;
        if (candidate.name === 'right') return candidate.x + candidate.width <= vw - VIEWPORT_INSET + PLACEMENT_EPS;
        if (candidate.name === 'top') return candidate.y >= VIEWPORT_INSET - PLACEMENT_EPS;
        return candidate.y + candidate.height <= vh - VIEWPORT_INSET + PLACEMENT_EPS;   // bottom
    }

    function candidateScore(candidate, anchorRect, pointerRect, vw, vh, priority) {
        var rect = rectAt(candidate.x, candidate.y, candidate.width, candidate.height);
        var overflow = Math.max(0, VIEWPORT_INSET - rect.left)
            + Math.max(0, VIEWPORT_INSET - rect.top)
            + Math.max(0, rect.right - (vw - VIEWPORT_INSET))
            + Math.max(0, rect.bottom - (vh - VIEWPORT_INSET));
        return overflow * 1000000
            + overlapArea(rect, pointerRect) * 10000
            + overlapArea(rect, anchorRect) * 100
            + Number(candidate.shift || 0) * 10
            + priority;
    }

    function positionFloating(pointer, anchor, anchored) {
        // 默认调用方使用屏幕坐标。固定画布内的调用方要先扣除留边，再换算到画布坐标。
        var stage = _el.closest ? _el.closest('[data-tooltip-viewport]') : null;
        var bounds = stage && stage.getBoundingClientRect();
        var scale = stage ? bounds.width / stage.clientWidth || 1 : 1;
        var vw = stage ? stage.clientWidth : window.innerWidth;
        var vh = stage ? stage.clientHeight : window.innerHeight;
        var rich = _el.querySelector('.flash-tt-rich');
        var tooltipRect = _el.getBoundingClientRect();
        var tw = tooltipRect.width / scale || 1;
        var th = tooltipRect.height / scale || 1;
        var anchorRect = anchorRectOf(anchor, pointer);
        var pointerX = Number(pointer && pointer.clientX);
        var pointerY = Number(pointer && pointer.clientY);
        if (stage) {
            anchorRect = rectAt((anchorRect.left - bounds.left) / scale, (anchorRect.top - bounds.top) / scale,
                anchorRect.width / scale, anchorRect.height / scale);
            pointerX = (pointerX - bounds.left) / scale;
            pointerY = (pointerY - bounds.top) / scale;
        }
        if (!isFinite(pointerX)) pointerX = (anchorRect.left + anchorRect.right) / 2;
        if (!isFinite(pointerY)) pointerY = (anchorRect.top + anchorRect.bottom) / 2;
        var pointerRadius = anchored ? 0 : POINTER_EXCLUSION;
        var pointerRect = {
            left:pointerX - pointerRadius, right:pointerX + pointerRadius,
            top:pointerY - pointerRadius, bottom:pointerY + pointerRadius
        };
        var candidates = [
            placementCandidate('left', anchorRect, tw, th),
            placementCandidate('right', anchorRect, tw, th),
            placementCandidate('top', anchorRect, tw, th),
            placementCandidate('bottom', anchorRect, tw, th)
        ];
        var best = null;
        // 1) 锁定侧优先：同一次 show 内主轴方向仍可行就原位保留，不为逐像素的鼠标
        //    移动或 basic→rich / 字体迟到的尺寸抖动重新打分（"忽左忽右"根因）。
        var lockedCandidate = placementCandidate(_lockedPlacement, anchorRect, tw, th);
        if (lockedCandidate && placementFeasible(lockedCandidate, vw, vh)) {
            best = lockedCandidate;
        } else {
            if (lockedCandidate) _lockedPlacement = null;   // 原侧已放不下，解锁重选
            // 2) 调用方区域定侧偏好（如角色构筑装备槽恒放纸娃娃一侧）：可行即采用。
            var hintedCandidate = placementCandidate(_placementHint, anchorRect, tw, th);
            if (hintedCandidate && placementFeasible(hintedCandidate, vw, vh)) {
                best = hintedCandidate;
            } else {
                // 3) 全量打分：仅首轮定位或锁定侧/偏好失效时执行。
                for (var i = 0; i < candidates.length; i++) {
                    var candidate = candidates[i];
                    var rawX = candidate.x, rawY = candidate.y;
                    candidate.x = clamp(rawX, VIEWPORT_INSET, Math.max(VIEWPORT_INSET, vw - tw - VIEWPORT_INSET));
                    candidate.y = clamp(rawY, VIEWPORT_INSET, Math.max(VIEWPORT_INSET, vh - th - VIEWPORT_INSET));
                    candidate.shift = Math.abs(candidate.x - rawX) + Math.abs(candidate.y - rawY);
                    candidate.score = candidateScore(candidate, anchorRect, pointerRect, vw, vh, i);
                    if (!best || candidate.score < best.score) best = candidate;
                }
            }
            _lockedPlacement = best.name;
        }
        var x = clamp(best.x, VIEWPORT_INSET, Math.max(VIEWPORT_INSET, vw - tw - VIEWPORT_INSET));
        var y = clamp(best.y, VIEWPORT_INSET, Math.max(VIEWPORT_INSET, vh - th - VIEWPORT_INSET));
        // 格子右缘通常带小数；直接继承会让整个浮层的文字落在亚像素上。
        // 按 stage transform 与设备 DPI 的实际乘积对齐物理像素，位移不超过一个设备像素。
        var deviceScale = (stage ? scale : 1) * (window.devicePixelRatio || 1);
        if (!isFinite(deviceScale) || deviceScale <= 0) deviceScale = 1;
        x = Math.round(x * deviceScale) / deviceScale;
        y = Math.round(y * deviceScale) / deviceScale;
        // Pixel alignment at the viewport edge must round toward the available area.
        if (rich && !_pinned && _layoutPreset !== 'legacy339') {
            x = clampToPixelInset(x, vw, tw, deviceScale);
            y = clampToPixelInset(y, vh, th, deviceScale);
        }
        _el.style.left = x + 'px';
        _el.style.top = y + 'px';
        _el.setAttribute('data-placement', best.name);
        // 整组落到触发点左侧（右侧放不下）时把主框翻到右缘、侧栏去左侧，主框始终
        // 贴着触发物；尺寸不变，无需重新测量。
        if (rich) rich.setAttribute('data-side', best.name === 'left' ? 'left' : 'right');
        var finalRect = rectAt(x, y, tw, th);
        _lastPlacement = {
            placement:best.name,
            pointerOverlap:anchored ? 0 : overlapArea(finalRect, pointerRect),
            anchorOverlap:overlapArea(finalRect, anchorRect),
            insideViewport:finalRect.left >= VIEWPORT_INSET - 1 && finalRect.top >= VIEWPORT_INSET - 1
                && finalRect.right <= vw - VIEWPORT_INSET + 1 && finalRect.bottom <= vh - VIEWPORT_INSET + 1
        };
    }

    function positionAtMouse(e) {
        if (!_el || !e) return;
        positionFloating(e, e.anchor || null, false);
    }

    // anchor rect 和 getBoundingClientRect() 都在 transform 后的 viewport CSS px 域。
    function positionAnchored(anchorEl) {
        if (!_el || !anchorEl || typeof anchorEl.getBoundingClientRect !== 'function') return;
        positionFloating(null, anchorEl, true);
    }

    // ── anchored 模式 ──

    /**
     * anchored 模式：锚定到指定元素旁显示 tooltip
     * @param {string} html - 内容 HTML
     * @param {Element} anchorEl - 锚定元素
     * @param {Object} [opts] - 选项
     * @param {number} [opts.autoClose=8000] - 自动关闭延迟 ms，0 禁用
     * @param {boolean} [opts.outsideClick=true] - 点击外部关闭
     * @param {string} [opts.placement] - 可选区域定侧偏好（left/right/top/bottom），可行时本次 show 恒定该侧
     */
    function showAnchored(html, anchorEl, opts) {
        if (!_el) return false;
        opts = opts || {};
        var autoClose = opts.autoClose !== undefined ? opts.autoClose : 8000;
        var outsideClick = opts.outsideClick !== false;
        var owner = opts.owner == null ? null : opts.owner;
        var requestedProfile = normalizeProfile(opts.profile);
        if (_pinned && requestedProfile !== PROFILE_PINNED) return false;

        cleanupHandlers();
        clearHoverHide();
        resetTooltipHover(true);
        clearInteraction();
        _showGen++;                  // anchored 也是新一轮 show，失效上一次的延迟回调
        _owner = owner;
        configureProfile(requestedProfile,
            requestedProfile === PROFILE_DENSE ? 'scan' : 'idle');
        if (requestedProfile === PROFILE_PINNED) {
            _pinnedTitle = typeof opts.title === 'string' ? opts.title : '';
        }
        resetPlacementState(opts.placement);
        replaceTooltipContent(html);
        cancelFadeOut();
        _el.style.display = 'block';
        _el.setAttribute('aria-hidden', 'false');
        _visible = true;
        _lastEvt = null;
        _lastAnchor = anchorEl || null;
        // contract 跟 showAtMouse 对齐：split-mode rich tooltip 也写 inline width，避免
        // anchored 调用方传 rich html 时 desc 退回 CSS max-width:650 横铺。
        // 注意：anchored 不跑 positionAtMouse 的 desc marginTop/height 公式（依赖 mouseY），
        // desc 高度由内容自然撑开。
        layoutReading('', 0);

        // 定位：使用 transform 后的物理尺寸，并覆盖字体/图片迟到导致的尺寸变化。
        if (_lastAnchor) {
            var anchoredElement = _lastAnchor;
            positionAnchored(anchoredElement);
            scheduleReposition(function() { positionAnchored(anchoredElement); }, _showGen);
        }

        // outside-click 关闭
        if (outsideClick) {
            _outsideListener = function(ev) {
                if (_el.contains(ev.target) || (anchorEl && anchorEl.contains(ev.target))) return;
                hide(owner);
            };
            setTimeout(function() {
                if (_outsideListener) document.addEventListener('click', _outsideListener);
            }, 0);
        }

        // 自动关闭
        if (autoClose > 0) {
            _autoTimer = setTimeout(function() { hide(owner); }, autoClose);
        }
        return true;
    }

    /**
     * 显式固定检视器：稳定锚点、无自动关闭、可滚动，Esc / 关闭按钮 / 外部点击退出。
     * opts.title 可选：header 常驻展示的实体名（调用方传 displayName），缺省“物品检视”。
     */
    function showPinned(html, anchorEl, opts) {
        opts = opts || {};
        var pinnedOptions = {};
        for (var key in opts) {
            if (Object.prototype.hasOwnProperty.call(opts, key)) pinnedOptions[key] = opts[key];
        }
        pinnedOptions.profile = PROFILE_PINNED;
        pinnedOptions.autoClose = 0;
        if (!Object.prototype.hasOwnProperty.call(pinnedOptions, 'outsideClick')) {
            pinnedOptions.outsideClick = true;
        }
        return showAnchored(html, anchorEl, pinnedOptions);
    }

    /**
     * 更新已显示的 tooltip 内容（用于异步数据到达后刷新）。
     *
     * 关键：除了换 innerHTML，还要重跑 applyDescWidth + positionAtMouse +
     * scheduleReposition。否则新换的 .flash-tt-desc 没有 inline width，
     * 退回 CSS max-width: 650 兜底，desc 横向被撑宽到 ~680px，desc 高度变矮，
     * 排版会错位（K商城首次悬浮表现：先 placeholder，async 数据回来后 desc 宽错）。
     *
     * hover 模式下用 _lastEvt 复定位；anchored 模式保留 anchor，并在 basic→rich
     * 更新后重新测量物理尺寸、夹紧视口。
     */
    function updateContent(html, owner) {
        if (!_el || !_visible || (owner != null && _owner !== owner)) return false;
        var previousKind = _readingKind;
        var previousOffset = _readingNode ? _readingNode.scrollTop : 0;
        replaceTooltipContent(html);
        layoutReading(previousKind, previousOffset);
        var interaction = activeInteraction();
        if (interaction && interaction.contentChanged) interaction.contentChanged();
        if (_lastEvt) {
            // 沿用当前 _showGen——updateContent 是同一次 show 的内容刷新，不是新 show。
            // 旧 scheduleReposition 注册的延迟回调依然 alive，新 schedule 添加针对新
            // DOM 的额外回调；都用同一个 _lastEvt 跑 positionAtMouse，幂等。
            var pointerPosition = _lastEvt;
            positionAtMouse(pointerPosition);
            scheduleReposition(function() { if (_lastEvt) positionAtMouse(_lastEvt); }, _showGen);
        } else if (_lastAnchor) {
            var anchoredElement = _lastAnchor;
            positionAnchored(anchoredElement);
            scheduleReposition(function() { positionAnchored(anchoredElement); }, _showGen);
        }
        return true;
    }

    /**
     * 收起淡出：容器整体 opacity→0，FADE_OUT_MS 后才真正 display:none。
     * 期间浮层不接指针（否则会挡住刚腾出的触发物），并把本次收尾挂在 _showGen 上：
     * 淡出中重新 show 会让本定时器作废，内联样式由 show 路径的 cancelFadeOut 复位。
     * wasVisible=false（本来就没在展示）走确定性硬隐藏，不起动画也不占定时器。
     */
    function startFadeOut(wasVisible) {
        if (!_el) return;
        if (!wasVisible || _el.style.display === 'none') {
            if (_fadeTimer) { clearTimeout(_fadeTimer); _fadeTimer = null; }
            _el.style.display = 'none';
            _el.setAttribute('aria-hidden', 'true');
            return;
        }
        _el.setAttribute('aria-hidden', 'true');   // 可访问性语义立刻结束，不等动画
        _el.style.pointerEvents = 'none';
        _el.style.transition = 'opacity ' + FADE_OUT_MS + 'ms linear';
        void _el.offsetWidth;                      // 强制样式结算，transition 才对本帧生效
        _el.style.opacity = '0';
        var gen = _showGen;
        if (_fadeTimer) clearTimeout(_fadeTimer);
        _fadeTimer = setTimeout(function() {
            _fadeTimer = null;
            if (_showGen !== gen) return;          // 已有新会话：它自己负责显隐
            _el.style.display = 'none';
        }, FADE_OUT_MS + 20);
    }

    /** 展示路径复位淡出残留（transition/opacity/pointer-events 都交回 CSS）。 */
    function cancelFadeOut() {
        if (_fadeTimer) { clearTimeout(_fadeTimer); _fadeTimer = null; }
        if (!_el) return;
        _el.style.transition = '';
        _el.style.opacity = '';
        _el.style.pointerEvents = '';
    }

    /** 隐藏 tooltip 并清理所有句柄 */
    function hide(owner) {
        if (owner != null && _owner !== owner) return false;
        // 无 owner 的调用是面板/业务层的确定性 dismiss。除关闭视觉层外还要撤销
        // bindAsync 的两个输入 owner，避免 selection、drag 或 inspector 关闭后旧 owner
        // 被下一次 pointer leave 恢复。bindAsync 内部始终携带私有 owner token。
        if (owner == null) releaseAllAsyncOwners();
        var wasVisible = _visible;
        cleanupHandlers();
        clearHoverHide();
        // display:none 时浏览器不保证再派发 mouseleave；显式归零避免下一次手工
        // hideHover() 把已经消失的旧浮层误判为仍在 hover。
        resetTooltipHover(true);
        clearInteraction(owner);
        _visible = false;
        _readingNode = null;
        _readingKind = '';
        _sideColumns = 1;
        _owner = null;
        _pinned = false;
        _showGen++;                  // 让所有未 fire 的 reposition 回调失效
        _lastEvt = null;
        _lastAnchor = null;
        resetPlacementState(null);
        configureProfile(PROFILE_SIMPLE, 'idle');
        if (_repositionTimer) {
            clearTimeout(_repositionTimer);
            _repositionTimer = null;
        }
        startFadeOut(wasVisible);
        return true;
    }

    /**
     * hover 模式的延迟隐藏。给指针 140ms 从触发物跨入 tooltip；进入后保持展示，
     * 离开 tooltip 才继续收起。面板关闭/重渲染等确定性生命周期仍应调用 hide()。
     */
    function hideHover(owner) {
        if (!_visible || (owner != null && _owner !== owner)) return false;
        clearHoverHide();
        _hoverHidePending = true;
        _hoverHideOwner = owner == null ? null : owner;
        scheduleHoverHide();
        return true;
    }

    // ── AS2 HTML 转换 ──

    /**
     * 将 AS2 TextField HTML 标记转为浏览器兼容 HTML（真·标签+属性白名单，防 XSS）。
     * 覆盖 AS2 htmlText 常用子集：<FONT COLOR/SIZE/FACE>、<B>/<I>/<U>、<BR>、<P ALIGN>。
     *   - COLOR：仅 #RGB/#RRGGBB 十六进制；SIZE：1~96 的整数 px；FACE：白名单字符的 font-family。
     *   - P ALIGN：left/right/center/justify → text-align。
     * 实现（2026-06-09 安全加固）：用浏览器解析器把输入解析成【惰性】DOM（不加载资源/不执行脚本），
     *   再按白名单逐节点重建——未列入白名单的标签（<IMG>/<A>/<SCRIPT>…）只保留纯文本，事件属性
     *   （onerror/onclick…）与未知属性一律丢弃，文本节点全转义。
     *   起因：旧版只做正则标签替换，未知标签原样进 innerHTML；而对话/物品文本含 $PC→存档角色名等
     *   玩家可控输入，`<img src=x onerror=...>` 可在 WebView 执行脚本。真白名单从结构上杜绝注入。
     * 刻意【不】支持（留待对话框整体迁 web 的富文本阶段）：
     *   <A HREF>（asfunction: 无法在 web 执行 + 安全面）、<IMG>（外链/立绘）、<TEXTFORMAT>、<LI>。
     */
    function convertAS2Html(s) {
        if (!s) return '';
        s = String(s);
        if (typeof DOMParser === 'undefined') return escapeAS2Text(s);   // 无解析器退路：纯文本转义（不渲染但安全）
        var doc;
        try { doc = new DOMParser().parseFromString(s, 'text/html'); }
        catch (e) { return escapeAS2Text(s); }
        return (doc && doc.body) ? sanitizeAS2Children(doc.body) : '';
    }

    // 文本节点转义（进 innerHTML 前防破坏结构 / 实体注入）
    function escapeAS2Text(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function sanitizeAS2Children(node) {
        var out = '', kids = node.childNodes;
        for (var i = 0; i < kids.length; i++) out += sanitizeAS2Node(kids[i]);
        return out;
    }
    function sanitizeAS2Node(node) {
        if (node.nodeType === 3) return escapeAS2Text(node.nodeValue);   // 文本节点 → 转义
        if (node.nodeType !== 1) return '';                              // 注释/CDATA/其他 → 丢
        var tag = node.tagName ? node.tagName.toLowerCase() : '';
        var inner = sanitizeAS2Children(node);
        switch (tag) {
            case 'b': case 'strong': return '<b>' + inner + '</b>';
            case 'i': case 'em':     return '<i>' + inner + '</i>';
            case 'u':                return '<u>' + inner + '</u>';
            case 'br':               return '<br>';
            case 'p': {
                var al = as2AlignStyle(node.getAttribute('align'));
                return al ? '<p style="text-align:' + al + '">' + inner + '</p>' : '<p>' + inner + '</p>';
            }
            case 'font': case 'span': {
                var style = as2FontStyle(node);
                return style ? '<span style="' + style + '">' + inner + '</span>' : '<span>' + inner + '</span>';
            }
            default: return inner;   // 未知/危险标签：丢标签、留已 sanitize 的内容
        }
    }
    // FONT 属性白名单 + 严格校验（DOM getAttribute 返回值已解码实体；仅校验通过的安全值进 style）
    function as2FontStyle(node) {
        var style = [];
        var color = node.getAttribute('color');
        if (color && /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(color)) style.push('color:' + color);
        var size = node.getAttribute('size');
        if (size != null && size !== '') {
            var px = parseInt(size, 10);
            if (!isNaN(px) && px > 0 && px <= 96) style.push('font-size:' + px + 'px');
        }
        var face = node.getAttribute('face');
        if (face) {
            var f = face.replace(/[^\w一-龥 \-]/g, '').replace(/\s+/g, ' ');   // 仅字母/数字/中文/空格/连字符
            var mapped = f && window.CF7FontCatalog && typeof window.CF7FontCatalog.legacyFamily === 'function'
                ? window.CF7FontCatalog.legacyFamily(f)
                : null;
            if (mapped) style.push('font-family:' + mapped);
        }
        return style.join(';');
    }
    function as2AlignStyle(v) {
        v = (v || '').toLowerCase();
        return (v === 'left' || v === 'right' || v === 'center' || v === 'justify') ? v : '';
    }

    // ── HTML score 估算（对齐 AS2 StringUtils.htmlScoresBoth.total）──
    //
    // 用于 split/merge 决策。简化复刻 AS2 的字符权重：
    //   ASCII=1, CJK=2, Space=0.5, Newline=0；HTML 标签剥离，HTML 实体粗略当 1 字符。
    // 不追像素精度——目的是让 web split 决策跟 AS2 ≥95% 一致。
    function htmlTextScore(html) {
        if (!html) return 0;
        var s = String(html)
            .replace(/<[^>]+>/g, '')   // 剥 HTML 标签
            .replace(/&(?:#\d+|[a-zA-Z]+);/g, ' ');  // HTML 实体粗略当 1 字符
        var score = 0;
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if (c === 10 || c === 13) continue;                  // \r\n
            else if (c === 32 || c === 9) score += 0.5;          // space/tab
            else if (c < 128) score += 1;                         // ASCII
            else if (c >= 0x4E00 && c <= 0x9FFF) score += 2;      // CJK Unified
            else if (c >= 0x3000 && c <= 0x33FF) score += 2;      // CJK 标点/符号
            else if (c >= 0xFF00 && c <= 0xFFEF) score += 2;      // Fullwidth
            else if (c < 256) score += 1;                         // Latin-1
            else score += 2;                                       // 其他双宽
        }
        return score;
    }

    // 对齐 AS2 TooltipLayout.shouldSplitSmart + TooltipComposer.renderItemTooltipSmart
    // 后置 MERGE_MAX_INTRO_LINES 检查。常量同源 scripts/类定义/org/flashNight/gesh/tooltip/
    // TooltipConstants.as：SPLIT_THRESHOLD=96, SMART_TOTAL_MULTIPLIER=2, SMART_DESC_DIVISOR=2,
    // MERGE_MAX_INTRO_LINES=20。常量任一端改了要两边同步。
    //
    // 两段决策：
    //   1) AS2 shouldSplitSmart —— 总量 + desc 量同时过线 → split
    //   2) merge 二次兜底 —— 即便 shouldSplitSmart 选择 merge，合并行数 > 20 仍强制
    //      split。AS2 端用 measureRenderedLines 实测；web 无 Flash TextField，用
    //      "合并 total score / 单格 charsPerLine" 估算 wrapped 行数。merge 模式
    //      panel 宽度锁 BASE_NUM=200px，PIX_PER_UNIT=6 → 单行约 33 score。
    var SPLIT_THRESHOLD = 96;
    var SMART_TOTAL_MULT = 2;
    var SMART_DESC_DIV = 2;
    var MERGE_MAX_INTRO_LINES = 20;
    // BASE_NUM(200) / PIX_PER_UNIT(6) ≈ 33 score 单元/行（200px 宽下的近似容量）
    var MERGE_CHARS_PER_LINE = 33;
    function shouldSplitWeb(descHtml, introHtml) {
        var descScore = htmlTextScore(descHtml);
        var introScore = htmlTextScore(introHtml);
        var smartSplit = (descScore + introScore > SPLIT_THRESHOLD * SMART_TOTAL_MULT)
            && (descScore > SPLIT_THRESHOLD / SMART_DESC_DIV);
        if (smartSplit) return true;
        // merge 二次兜底：估算合并后 wrapped 行数；> 20 行强制 split，避免 200px
        // 窄面板被拉成长条遮挡视线。
        var mergedLines = (descScore + introScore) / MERGE_CHARS_PER_LINE;
        if (mergedLines > MERGE_MAX_INTRO_LINES) return true;
        return false;
    }

    // ── 共享物品 tooltip 渲染器 ──
    //
    // kshop / intelligence / arena 三家都用 TooltipComposer 的 introHTML + descHTML 双段输出。
    // 结构对齐 AS2 端 TooltipLayout：
    //   - split 模式（默认 auto）：左 intro-panel（icon 在上 + 属性文字）+ 右 desc
    //   - merge 模式（短注释自动触发）：仅 intro-panel，desc 拼到 intro 末尾（对齐 AS2
    //     setVisibility("main", false) + desc 通过 <BR> 拼入 intro）
    //
    //   <div class="flash-tt-rich kshop-tt-rich [flash-tt-rich--merge] {rootClass}">
    //     <div class="flash-tt-intro-panel">
    //       {iconBlock}
    //       <div class="flash-tt-intro">{intro}{metaHTML}[merged desc]</div>
    //     </div>
    //     [<div class="flash-tt-desc">{desc}</div>]   ← merge 模式时无此栏
    //   </div>
    //   {suffix}
    //
    // opts:
    //   iconHtml       - 可选，已渲染的可信图标 HTML（如 Icons.html），用于动态图标
    //   iconUrl        - 已 resolved 的 URL；为空且 iconPlaceholder 未提供则不渲图标
    //   iconPlaceholder- iconUrl 缺失时的占位 HTML（如 '?' 字符 span）
    //   introHTML      - AS2 原始 HTML（自动 convertAS2Html）
    //   introWebHTML   - 可选，调用方已转义动态值的可信 Web HTML；用于保留 Web 专用 class
    //   descHTML       - 同上
    //   metaHTML       - 可选附加到 intro 段末尾的 HTML（如"已发现 X/Y 页"）
    //   rootClass      - 附加到 .flash-tt-rich 的额外类（per-panel 视觉 override）
    //   suffix         - 在根 div 之后追加（kshop 的 lock banner 走这里）
    //   splitMode      - 'auto'(默认) / 'split'(强制双栏) / 'merge'(强制单栏)
    //   layoutType     - 'wide'(默认) / 'narrow' — 对齐 AS2 TooltipLayout.applyIntroLayout 的两条分支：
    //                    'wide'   = 武器/护甲/技能/药水分支 (introBg=BASE_NUM=200, icon~185)
    //                    'narrow' = default 分支 (introBg=BASE_NUM*RATE=120, icon~111)
    //                    在 .flash-tt-rich 上写 data-layout="narrow"，CSS 局部覆盖 token。
    //                    判断规则参考 ItemUseTypes.TYPE_WEAPON/TYPE_ARMOR/TYPE_SKILL/POTION，
    //                    其他类型物品 (消耗品/材料/收集品/情报/…) 由 caller 显式传 'narrow'。
    //   document       - 可选，COMMON native_interaction tooltip document（或完整
    //                    tooltip.show payload）。存在且归一化成功 → 走 document 渲染
    //                    （intro/desc 字段不再消费；iconHtml/metaHTML/suffix/rootClass/
    //                    layoutType/splitMode 等 chrome 参数继续生效，icon 缺省解析
    //                    document.icon）。document 无效或模块未就绪 → 回落下方原路径。
    function buildItemRichHtml(opts) {
        opts = opts || {};
        if (opts.document != null) {
            var docHtml = buildDocumentHtml(opts.document, opts);
            if (docHtml) return docHtml;
            // document 无效 → 回落 legacy intro/desc 路径，行为与未传 document 一致
        }
        var iconBlock = '';
        if (opts.iconHtml) {
            iconBlock = '<div class="flash-tt-icon kshop-tt-icon">' + opts.iconHtml + '</div>';
        } else if (opts.iconUrl) {
            iconBlock = '<div class="flash-tt-icon kshop-tt-icon"><img src="' + opts.iconUrl +
                '" onerror="this.parentNode.style.display=\'none\'"></div>';
        } else if (opts.iconPlaceholder) {
            iconBlock = '<div class="flash-tt-icon kshop-tt-icon">' + opts.iconPlaceholder + '</div>';
        }
        // 图标栏底部扩展槽（如装备调制的候选试算 diff）；调用方提供已转义的 HTML
        if (opts.iconFootHTML) {
            iconBlock += '<div class="flash-tt-icon-foot">' + opts.iconFootHTML + '</div>';
        }
        var meta  = opts.metaHTML || '';
        var rootClass = opts.rootClass ? ' ' + opts.rootClass : '';

        // 决策 split / merge：auto 模式按 AS2 shouldSplitSmart 规则
        var splitMode = opts.splitMode || 'auto';
        var doSplit;
        if (splitMode === 'split') doSplit = true;
        else if (splitMode === 'merge') doSplit = false;
        else doSplit = shouldSplitWeb(opts.descHTML, opts.introWebHTML || opts.introHTML);

        var intro = opts.introWebHTML != null
            ? String(opts.introWebHTML)
            : (opts.introHTML ? convertAS2Html(opts.introHTML) : '');
        var desc  = opts.descHTML  ? convertAS2Html(opts.descHTML)  : '';

        // desc 是空时也无所谓 split 不 split；强制走 merge
        if (!desc) doSplit = false;

        var introContent;
        if (doSplit) {
            introContent = (intro ? '<span class="flash-tt-intro-lines">' + intro + '</span>' : '') + meta;
        } else {
            // merge 模式：把 desc 拼到 intro 末尾，对齐 AS2 用 <BR> 分隔的合并方式
            var sep = (intro || meta) && desc ? '<br><br>' : '';
            introContent = intro + meta + sep + desc;
        }

        var introInner = introContent
            ? '<div class="flash-tt-intro kshop-tt-intro">' + introContent + '</div>'
            : '';
        var introPanel = (iconBlock || introInner)
            ? '<div class="flash-tt-intro-panel kshop-tt-intro-panel">' + iconBlock + introInner + '</div>'
            : '';

        var mergeClass = doSplit ? '' : ' flash-tt-rich--merge';
        // layoutType 写到 data-layout 上，CSS 局部覆盖 --tt-intro-w / --tt-icon-size 等 token。
        // 默认 'wide' 不输出 attr（沿用 .flash-tt-rich 基础 token）。
        var layoutAttr = (opts.layoutType === 'narrow') ? ' data-layout="narrow"' : '';
        var html = '<div class="flash-tt-rich kshop-tt-rich' + mergeClass + rootClass + '"' + layoutAttr + '>' +
            introPanel +
            (doSplit && desc ? '<div class="flash-tt-desc kshop-tt-desc">' + desc + '</div>' : '') +
        '</div>';
        // 后缀统一包一层底条：rich 模式下外层 #panel-tooltip 透明，裸 suffix 会
        // 直接浮在背后面板内容上（如 K商城锁定 banner）。视觉由 .flash-tt-suffix 承担。
        if (opts.suffix) html += '<div class="flash-tt-suffix kshop-tt-suffix">' + opts.suffix + '</div>';
        return html;
    }

    function dynamicIconHtml(iconKey, className, attrs) {
        if (!iconKey || typeof Icons === 'undefined' || !Icons || !Icons.html) return '';
        try {
            return Icons.html(iconKey, className || '', attrs || ' onerror="this.style.display=\'none\'"');
        } catch (e) {
            return '';
        }
    }

    // 异步 tooltip 只有两个可恢复来源：当前物理指针 owner 与当前键盘焦点 owner。
    // DOM 同时只有一个 activeElement，桌面 hover 也只有一个当前 owner；保留任意长度
    // 的“最近活跃栈”会让鼠标点击产生的旧焦点在空白处复活，且没有真实输入状态依据。
    var _pointerAsyncBinding = null;
    var _keyboardAsyncBinding = null;
    var _inputModality = 'keyboard';
    var _allAsyncBindings = [];
    var _tooltipScopes = [];
    var _scopeSequence = 0;

    function removeFromArray(array, value) {
        var index = array.indexOf(value);
        if (index >= 0) array.splice(index, 1);
    }

    function noBinding() {
        return {
            destroy: function() { return false; },
            refresh: function() {},
            canRestorePointer: function() { return false; },
            canRestoreKeyboard: function() { return false; }
        };
    }

    function isNodeConnected(node) {
        if (!node) return false;
        if (typeof node.isConnected === 'boolean') return node.isConnected;
        var root = document && document.documentElement;
        return !!(root && (node === root || root.contains(node)));
    }

    /**
     * Panel 级 tooltip 所有权域。面板关闭时只需 dispose 一次，域内所有 tile 的
     * listener、异步回包和可恢复状态都会同时失效，避免调用方手工逐节点清理。
     */
    function createScope(label, options) {
        options = options || {};
        var scope = {
            id: 'tooltip-scope-' + (++_scopeSequence),
            label: String(label || 'panel'),
            profile: normalizeProfile(options.profile),
            disposed: false,
            bindings: [],
            isActive: function() { return !scope.disposed; },
            bindAsync: function(node, options) {
                if (scope.disposed) return noBinding();
                var scopedOptions = {};
                options = options || {};
                for (var key in options) {
                    if (Object.prototype.hasOwnProperty.call(options, key)) scopedOptions[key] = options[key];
                }
                if (!Object.prototype.hasOwnProperty.call(scopedOptions, 'profile')) {
                    scopedOptions.profile = scope.profile;
                }
                scopedOptions.scope = scope;
                return bindAsync(node, scopedOptions);
            },
            bindAsyncHover: function(node, options) {
                return scope.bindAsync(node, options);
            },
            releaseTree: function(root) {
                return releaseTree(root, scope);
            },
            dispose: function() {
                if (scope.disposed) return false;
                scope.disposed = true;
                if (_pointerAsyncBinding && _pointerAsyncBinding.scope === scope) _pointerAsyncBinding = null;
                if (_keyboardAsyncBinding && _keyboardAsyncBinding.scope === scope) _keyboardAsyncBinding = null;
                var bindings = scope.bindings.slice();
                for (var i = bindings.length - 1; i >= 0; i--) bindings[i].destroy();
                scope.bindings = [];
                removeFromArray(_tooltipScopes, scope);
                return true;
            }
        };
        _tooltipScopes.push(scope);
        return scope;
    }

    /** 在 DOM subtree 被替换前释放绑定；scope 可选，用于避免误伤别的面板。 */
    function releaseTree(root, scope) {
        if (!root) return 0;
        var released = 0;
        function releaseNode(node) {
            var binding = node && node.__panelTooltipBinding;
            if (!binding || (scope && binding.scope !== scope)) return;
            if (binding.destroy()) released++;
        }
        releaseNode(root);
        if (root.querySelectorAll) {
            var descendants = root.querySelectorAll('*');
            for (var i = 0; i < descendants.length; i++) releaseNode(descendants[i]);
        }
        return released;
    }

    function debugState() {
        var detached = 0;
        for (var i = 0; i < _allAsyncBindings.length; i++) {
            if (!_allAsyncBindings[i].isConnected()) detached++;
        }
        var activeCount = 0;
        if (_pointerAsyncBinding) activeCount++;
        if (_keyboardAsyncBinding && _keyboardAsyncBinding !== _pointerAsyncBinding) activeCount++;
        return {
            activeBindingCount: activeCount,
            pointerOwnerActive: !!_pointerAsyncBinding,
            keyboardOwnerActive: !!_keyboardAsyncBinding,
            inputModality: _inputModality,
            bindingCount: _allAsyncBindings.length,
            detachedBindingCount: detached,
            activeScopeCount: _tooltipScopes.length,
            lastPlacement: _lastPlacement,
            profile: _profile,
            inspectionState: _inspectionState,
            pinned: _pinned,
            layoutOptions: getLayoutOptions(), sideColumns: _sideColumns,
            readingTarget: _readingKind, contentHeight: _readingNode ? _readingNode.scrollHeight : 0,
            viewportHeight: _readingNode ? _readingNode.clientHeight : 0, offset: _readingNode ? _readingNode.scrollTop : 0,
            scrollable: !!scrollableViewport()
        };
    }

    function claimPointerBinding(binding) {
        var previous = _pointerAsyncBinding;
        if (previous && previous !== binding && previous.onPointerSuperseded) {
            previous.onPointerSuperseded();
        }
        _pointerAsyncBinding = binding || null;
    }

    function releasePointerBinding(binding) {
        if (_pointerAsyncBinding === binding) _pointerAsyncBinding = null;
    }

    function claimKeyboardBinding(binding) {
        if (_keyboardAsyncBinding && _keyboardAsyncBinding !== binding
                && _keyboardAsyncBinding.suspendDescription) {
            _keyboardAsyncBinding.suspendDescription();
        }
        _keyboardAsyncBinding = binding || null;
    }

    function releaseKeyboardBinding(binding) {
        if (_keyboardAsyncBinding === binding) _keyboardAsyncBinding = null;
    }

    function restoreOwnedBinding(excluded) {
        var pointer = _pointerAsyncBinding;
        if (pointer && pointer !== excluded) {
            if (pointer.canRestorePointer()) {
                if (pointer.restorePointer()) return true;
            } else {
                _pointerAsyncBinding = null;
            }
        }
        var keyboard = _keyboardAsyncBinding;
        if (keyboard && keyboard !== excluded) {
            if (keyboard.canRestoreKeyboard()) {
                if (keyboard.restoreKeyboard()) return true;
            } else {
                if (keyboard.suspendDescription) keyboard.suspendDescription();
                _keyboardAsyncBinding = null;
            }
        }
        return false;
    }

    function noteKeyboardInput(event) {
        var key = event && event.key;
        if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta'
                || key === 'CapsLock' || key === 'NumLock' || key === 'ScrollLock') return;
        _inputModality = 'keyboard';
        if (key === 'Escape' && _pinned && _visible) {
            var pinnedOwner = _owner;
            if (hide(pinnedOwner)) {
                event.preventDefault();
                event.stopPropagation();
            }
        } else if (key === 'Escape' && _visible && _profile === PROFILE_DENSE
                && _inspectionState === 'inspect'
                && _pointerAsyncBinding
                && typeof _pointerAsyncBinding.canRestorePointer === 'function'
                && _pointerAsyncBinding.canRestorePointer()) {
            // 指针驱动的 dense 检视：Esc 只退出检视回到 scan（浮层继续跟随指针），
            // 并在 capture 阶段就地消费——否则冒泡到面板层会变成“读说明时 Esc
            // 关掉整个面板”。键盘 focus 路径不经过这里：owner 节点自己的 keydown
            // 全权处理（直接关闭 tooltip），canRestorePointer 保证只在指针仍停留
            // 在 owner 上时本分支才接管。
            notifyInteractionDismissed();
            event.preventDefault();
            event.stopPropagation();
        }
    }

    function notePointerInput() {
        _inputModality = 'pointer';
        var keyboard = _keyboardAsyncBinding;
        if (keyboard && keyboard.revokeKeyboardFromPointer) {
            keyboard.revokeKeyboardFromPointer();
        }
    }

    function releaseAllAsyncOwners() {
        var pointer = _pointerAsyncBinding;
        var keyboard = _keyboardAsyncBinding;
        _pointerAsyncBinding = null;
        _keyboardAsyncBinding = null;
        if (pointer && pointer.abandonInputOwners) pointer.abandonInputOwners();
        if (keyboard && keyboard !== pointer && keyboard.abandonInputOwners) {
            keyboard.abandonInputOwners();
        }
    }

    /**
     * 异步 entity tooltip 通用绑定。
     *
     * pointer 与键盘焦点是两个并行输入源：pointer 活跃时跟随鼠标；pointer 离开后
     * 只允许恢复仍匹配 document.activeElement 的 keyboard owner。鼠标/笔点击形成的
     * DOM focus 不会取得 keyboard owner。每个绑定持有独立 owner，迟到回包、
     * Icons.load 回调和 teardown 都不能覆盖其他 tile。
     *
     * options:
     *   - key: string | function(event, node) -> string   缓存键
     *   - resolveItem: function(event, node) -> item      可选，解析对应的 item
     *   - item: any                                       静态 item（resolveItem 的替代）
     *   - cache: Object                                   可选外部缓存对象（按 key 存 fetch 结果）
     *   - renderBasic: function(item) -> html             未缓存/加载中显示的内容
     *   - renderRich: function(item, data) -> html        fetch 成功后显示的内容
     *   - renderFailure: function(item, response) -> html 可选，读取失败但仍可重试
     *   - fetch: function(item, callback(response))       发起异步请求，成功后调 callback
     *   - isSuppressed: function(event) -> boolean        可选，拖拽等场景抑制 tooltip
     *   - placement: 'left'|'right'|'top'|'bottom'        可选，区域定侧偏好；该侧可行时
     *                                                     本次 show 恒定放该侧，不可行回退打分
     *   - anchor: Element | function(event, node) -> Element  可选，定位锚点覆盖（如整个
     *                                                     槽位容器）；事件与所有权仍归属 node
     *   - profile: 'simple-tooltip'|'dense-inspect'|'pinned-inspector'
     *                                                     默认 simple；密集格使用 dense
     *   - inspectionDelay: number                          dense 稳定停留门槛，默认 320ms
     *   - inspectionMoveTolerance: number                  重新计时的位移阈值，默认 8px
     *   - inspectionSpeed: number                          重新计时的速度阈值，默认 0.45px/ms
     *   - events: 'pointer' | 'mouse'                     默认 pointer；mouse 兼容旧代码
     *   - document: 'prefer' | 'only' | true(='prefer')    可选；响应对象带有效
     *                                                     COMMON document 字段时切换
     *                                                     document 渲染。prefer=无效
     *                                                     回落 renderRich；only=无效
     *                                                     document 走 renderFailure。
     *                                                     缺省关闭，旧调用方零感知。
     *   - renderDocument: function(item, doc, response) -> html|null
     *                                                     可选 document 渲染器（保留
     *                                                     metaHTML/suffix/rootClass 等
     *                                                     面板 chrome 时用）；缺省
     *                                                     buildDocumentHtml(doc)。返回
     *                                                     空 → prefer 回落 renderRich。
     */
    function bindAsync(node, options) {
        if (!node || !options) return noBinding();
        var scope = options.scope || null;
        if (scope && scope.disposed) return noBinding();
        if (node.__panelTooltipBinding && typeof node.__panelTooltipBinding.destroy === 'function') {
            node.__panelTooltipBinding.destroy();
        }
        var cache = options.cache || {};
        var owner = {};
        var binding = null;
        var activePointers = {};
        var tooltipHovered = false;
        var leaveTimer = null;
        var keyboardDismissed = false;
        var disposed = false;
        var activeKey = null;
        var activeItem = null;
        var lastPointerEvent = null;
        var pending = {};
        var requestSequence = 0;
        var profile = normalizeProfile(options.profile);
        var inspectionDelay = Number(options.inspectionDelay);
        if (!isFinite(inspectionDelay) || inspectionDelay < 0) {
            inspectionDelay = DEFAULT_INSPECTION_DELAY;
        }
        var inspectionMoveTolerance = Number(options.inspectionMoveTolerance);
        if (!isFinite(inspectionMoveTolerance) || inspectionMoveTolerance <= 0) {
            inspectionMoveTolerance = DEFAULT_INSPECTION_MOVE_TOLERANCE;
        }
        var inspectionSpeed = Number(options.inspectionSpeed);
        if (!isFinite(inspectionSpeed) || inspectionSpeed <= 0) {
            inspectionSpeed = DEFAULT_INSPECTION_SPEED;
        }
        var inspectionTimer = null;
        var inspectionStartedAt = 0;
        var inspectionOrigin = null;
        var inspecting = false;
        var inspectionInterrupted = false;
        var edgeDirection = 0, edgeTicks = 0;
        var tooltipElement = getElement();
        var tooltipId = tooltipElement && tooltipElement.id ? tooltipElement.id : 'panel-tooltip';
        var describedByAtBind = node.getAttribute('aria-describedby');
        var describedByHadTooltip = describedByAtBind
            ? describedByAtBind.split(/\s+/).indexOf(tooltipId) >= 0 : false;

        function resolveKey(e) {
            if (typeof options.key === 'function') return String(options.key(e, node) || '');
            return String(options.key);
        }

        function resolveItem(e) {
            if (typeof options.resolveItem === 'function') return options.resolveItem(e, node);
            return options.item;
        }

        // 定位锚点覆盖：默认锚到 node 本身；调用方可锚到容器级元素（如整个槽位 grid），
        // 让注释贴容器边缘放置，既不随格内位置跳动，也不会盖住相邻触发物截获鼠标。
        function resolveTooltipAnchor(e) {
            if (typeof options.anchor === 'function') return options.anchor(e, node) || node;
            return options.anchor || node;
        }

        function suppressed(e) {
            if (typeof options.isSuppressed === 'function') return !!options.isSuppressed(e);
            return false;
        }

        // 嵌套绑定纪律：事件目标落在拥有自己 bindAsync 绑定的后代内时，祖先绑定不接手。
        // pointermove 会冒泡——卡级 tip（如 merc 名册卡）内的装备/技能格（格级 tip）若不
        // 拦截，卡级 onMove 每帧抢回 pointer owner 把格级 tooltip 顶掉（Phase K-A 根因，
        // 已用 tmp/probe-merc-tooltip.js 实证）。pointerenter 的 target 恒为 node 本身，
        // 不会命中此守卫；后代格子的 enter 随后正常接管。
        function nestedBindingOwns(e) {
            var target = e && e.target;
            if (!target || target === node || !node.contains(target)) return false;
            var cur = target;
            while (cur && cur !== node) {
                if (cur.__panelTooltipBinding) return true;
                cur = cur.parentNode;
            }
            return false;
        }

        function pointerIdOf(e) {
            return (e && typeof e.pointerId === 'number') ? e.pointerId : 'mouse';
        }

        function pointerSnapshot(e) {
            return {
                clientX: e && Number(e.clientX) || 0,
                clientY: e && Number(e.clientY) || 0,
                pointerId: e && typeof e.pointerId === 'number' ? e.pointerId : undefined,
                pointerType: e && e.pointerType || 'mouse',
                target: e && e.target || node,
                currentTarget: node,
                capturedAt: Date.now()
            };
        }

        function clearInspectionTimer() {
            if (inspectionTimer) clearTimeout(inspectionTimer);
            inspectionTimer = null;
        }

        function projectOwnerInspection(state) {
            if (!node || !node.setAttribute) return;
            if (node.classList) {
                node.classList.remove('panel-tooltip-inspection-owner',
                    'panel-tooltip-inspection-pending', 'panel-tooltip-inspection-active');
            }
            if (state === 'pending' || state === 'inspect') {
                node.setAttribute('data-tooltip-inspection', state);
                if (node.classList) {
                    node.classList.add('panel-tooltip-inspection-owner',
                        state === 'pending'
                            ? 'panel-tooltip-inspection-pending'
                            : 'panel-tooltip-inspection-active');
                }
            } else {
                node.removeAttribute('data-tooltip-inspection');
            }
        }

        function projectTooltipInspection(state, remainingMs) {
            var geometryChanged = setInspectionState(state, remainingMs);
            if (!geometryChanged || !isVisible(owner)) return;
            if (_lastEvt) positionAtMouse(_lastEvt);
            else if (_lastAnchor) positionAnchored(_lastAnchor);
        }

        function resetInspectionProjection() {
            clearInspectionTimer();
            inspecting = false;
            inspectionStartedAt = 0;
            inspectionOrigin = null;
            edgeDirection = edgeTicks = 0;
            projectOwnerInspection('scan');
            if (isVisible(owner) && profile === PROFILE_DENSE) projectTooltipInspection('scan');
        }

        function interruptInspection() {
            inspectionInterrupted = true;
            resetInspectionProjection();
        }

        function activateInspection(force) {
            if (profile !== PROFILE_DENSE || !isVisible(owner)
                    || (!force && (inspectionInterrupted || !inspectionStartedAt
                        || !canOwnPointer(lastPointerEvent, true)))) return false;
            if (!scrollableViewport()) {
                resetInspectionProjection();
                return false;
            }
            clearInspectionTimer();
            inspectionInterrupted = false;
            inspecting = true;
            edgeDirection = edgeTicks = 0;
            projectOwnerInspection('inspect');
            projectTooltipInspection('inspect');
            return true;
        }

        function refreshInspectionDwell() {
            clearInspectionTimer();
            if (profile !== PROFILE_DENSE || inspecting || inspectionInterrupted
                    || !inspectionStartedAt || !isVisible(owner)
                    || !canOwnPointer(lastPointerEvent, true)) return;
            // basic 态尚未溢出时不播空进度；rich 回包替换 DOM 后 contentChanged 会按
            // 最近一次稳定停留起点补算剩余时间。
            if (!scrollableViewport()) {
                projectOwnerInspection('scan');
                projectTooltipInspection('scan');
                return;
            }
            var elapsed = Math.max(0, Date.now() - inspectionStartedAt);
            var remaining = Math.max(0, inspectionDelay - elapsed);
            if (remaining <= 0) {
                activateInspection(false);
                return;
            }
            projectOwnerInspection('pending');
            projectTooltipInspection('pending', remaining);
            inspectionTimer = setTimeout(function() {
                inspectionTimer = null;
                activateInspection(false);
            }, remaining);
        }

        function beginInspectionDwell() {
            if (profile !== PROFILE_DENSE) return;
            inspectionInterrupted = false;
            inspectionStartedAt = Date.now();
            inspectionOrigin = lastPointerEvent;
            inspecting = false;
            refreshInspectionDwell();
        }

        function noteInspectionMotion(previous, current) {
            if (profile !== PROFILE_DENSE || !previous || !current || inspecting) return;
            var origin = inspectionOrigin || previous;
            var distance = Math.hypot(current.clientX - origin.clientX, current.clientY - origin.clientY);
            var step = Math.hypot(current.clientX - previous.clientX, current.clientY - previous.clientY);
            var elapsed = Math.max(1, Number(current.capturedAt) - Number(previous.capturedAt));
            if (distance >= inspectionMoveTolerance
                    && (step / elapsed >= inspectionSpeed
                        || distance >= inspectionMoveTolerance * 3)) {
                beginInspectionDwell();
            }
        }

        function onInspectionContentChanged() {
            if (profile !== PROFILE_DENSE || !isVisible(owner)) return;
            edgeDirection = edgeTicks = 0;
            if (inspecting && !scrollableViewport()) resetInspectionProjection();
            else refreshInspectionDwell();
        }

        function onOwnerWheel(event) {
            if (profile !== PROFILE_DENSE || !isVisible(owner) || !canOwnPointer(event, false)
                    || event.defaultPrevented || event.cancelable === false || event.ctrlKey
                    || event.metaKey || event.shiftKey) return;
            var delta = Number(event.deltaY);
            if (!isFinite(delta) || !delta || Math.abs(event.deltaX) > Math.abs(delta)) return;
            var desc = scrollableViewport();
            // A wheel gesture started during scan belongs to the list. Wait for a new dwell.
            if (!inspecting && (!desc || !event.altKey)) {
                if (!inspectionInterrupted) beginInspectionDwell();
                return;
            }
            if (!desc) return;
            if (!inspecting) {
                if (event.altKey) {
                    inspectionInterrupted = false;
                    if (!inspectionStartedAt) inspectionStartedAt = Date.now();
                }
                if (!activateInspection(false)) return;
                desc = scrollableViewport();
                if (!desc) return;
            }
            if (event.deltaMode === 1) delta *= 24;
            else if (event.deltaMode === 2) delta *= Math.max(40, window.innerHeight * 0.8);
            var direction = delta < 0 ? -1 : 1;
            var room = direction < 0 ? desc.scrollTop : desc.scrollHeight - desc.clientHeight - desc.scrollTop;
            if (room <= 0.5) {
                if (edgeDirection !== direction) { edgeDirection = direction; edgeTicks = 0; }
                if (edgeTicks >= INSPECTION_EDGE_GRACE) return;
                edgeTicks++;
            } else {
                edgeDirection = edgeTicks = 0;
                desc.scrollTop += delta;
            }
            event.preventDefault();
            event.stopPropagation();
        }

        function hasActivePointer() {
            for (var key in activePointers) {
                if (activePointers[key]) return true;
            }
            return false;
        }

        function clearLeaveTimer() {
            if (!leaveTimer) return;
            clearTimeout(leaveTimer);
            leaveTimer = null;
        }

        function hasDocumentFocus() {
            var activeElement = document && document.activeElement;
            return !!(activeElement && (activeElement === node || node.contains(activeElement)));
        }

        function baseLive() {
            return !disposed && !(scope && scope.disposed) && isNodeConnected(node);
        }

        function canOwnPointer(e, includeGrace) {
            if (!baseLive() || _pointerAsyncBinding !== binding) return false;
            if (!hasActivePointer() && !tooltipHovered && !(includeGrace && leaveTimer)) return false;
            return !suppressed(e || lastPointerEvent);
        }

        function canOwnKeyboard(e) {
            return baseLive() && _keyboardAsyncBinding === binding && !keyboardDismissed
                && hasDocumentFocus() && !suppressed(e);
        }

        function isLive() {
            if (!baseLive()) {
                releasePointerBinding(binding);
                releaseKeyboardBinding(binding);
                removeTooltipDescription();
                return false;
            }
            // DOM 替换不会可靠地产生 focusout。恢复前只信任真实 activeElement，
            // 不维护另一份 focusWithin 布尔状态。
            if (_keyboardAsyncBinding === binding && !hasDocumentFocus()) {
                releaseKeyboardBinding(binding);
                removeTooltipDescription();
            }
            return canOwnPointer(lastPointerEvent, true)
                || canOwnKeyboard({target:node, currentTarget:node});
        }

        function addTooltipDescription() {
            var tokens = (node.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
            if (tokens.indexOf(tooltipId) < 0) tokens.push(tooltipId);
            node.setAttribute('aria-describedby', tokens.join(' '));
        }

        function removeTooltipDescription() {
            if (describedByHadTooltip) return;
            var tokens = (node.getAttribute('aria-describedby') || '').split(/\s+/).filter(function(token) {
                return token && token !== tooltipId;
            });
            if (tokens.length) node.setAttribute('aria-describedby', tokens.join(' '));
            else node.removeAttribute('aria-describedby');
        }

        var documentMode = options.document === true ? 'prefer'
            : (options.document === 'prefer' || options.document === 'only'
                ? options.document : null);

        // rich 内容分派：document 模式开启且响应带有效 document 时优先/仅走
        // document 渲染；其余走原 renderRich。返回 null = 本次无可渲染 rich 内容。
        function richHtmlFor(item, data) {
            if (documentMode && data && data.document != null) {
                var doc = normalizedDocumentOf(data.document);
                var html = null;
                if (doc) {
                    html = (typeof options.renderDocument === 'function')
                        ? options.renderDocument(item, doc, data)
                        : buildDocumentHtml(doc);
                }
                if (html) return html;
                if (documentMode === 'only') return null;
            }
            return (typeof options.renderRich === 'function')
                ? options.renderRich(item, data) : null;
        }

        function renderRichIfCurrent(key, response) {
            if (!isLive() || activeKey !== key || !isVisible(owner)) return;
            var html = richHtmlFor(activeItem, response);
            if (html == null) {
                // document:'only' 且 document 无效 → 失败渲染；document 关闭且
                // 缺 renderRich 的旧调用方维持原空转语义（不调 renderFailure）。
                if (documentMode === 'only') renderFailureIfCurrent(key, response);
                return;
            }
            updateContent(html, owner);
        }

        function renderFailureIfCurrent(key, response) {
            if (!isLive() || activeKey !== key || !isVisible(owner)
                    || typeof options.renderFailure !== 'function') return;
            updateContent(options.renderFailure(activeItem, response), owner);
        }

        function requestRich(key, item) {
            if (cache[key] || pending[key] || typeof options.fetch !== 'function') return;
            var requestId = ++requestSequence;
            pending[key] = requestId;
            try {
                options.fetch(item, function(response) {
                    if (disposed || pending[key] !== requestId) return;
                    delete pending[key];
                    if (!response || response.success !== true) {
                        renderFailureIfCurrent(key, response);
                        return;
                    }
                    cache[key] = response;
                    if (typeof Icons === 'undefined' || !Icons || !Icons.load) {
                        renderRichIfCurrent(key, response);
                        return;
                    }
                    Icons.load(function() { renderRichIfCurrent(key, response); });
                });
            } catch (error) {
                if (pending[key] === requestId) delete pending[key];
                throw error;
            }
        }

        function suspendOtherKeyboardDescription() {
            var keyboard = _keyboardAsyncBinding;
            if (keyboard && keyboard !== binding && keyboard.suspendDescription) {
                keyboard.suspendDescription();
            }
        }

        function showCurrent(event, source, freshPointer) {
            var pointerSource = source === 'pointer';
            if (pointerSource) {
                if (!canOwnPointer(event, false)) return false;
                suspendOtherKeyboardDescription();
            } else {
                var pointer = _pointerAsyncBinding;
                if (pointer && pointer.canRestorePointer && pointer.canRestorePointer()) return false;
                if (pointer) _pointerAsyncBinding = null;
                if (!canOwnKeyboard(event)) return false;
                addTooltipDescription();
            }
            var key = resolveKey(event);
            var item = resolveItem(event);
            activeKey = key;
            activeItem = item;
            var html;
            if (cache[key]) {
                // 缓存命中与异步回包走同一 document/renderRich 分派
                html = richHtmlFor(item, cache[key]);
                if (html == null) {
                    html = typeof options.renderBasic === 'function'
                        ? options.renderBasic(item) : '';
                }
            } else {
                html = typeof options.renderBasic === 'function'
                    ? options.renderBasic(item) : '';
            }
            var tooltipAnchor = resolveTooltipAnchor(event);
            var shown;
            if (pointerSource) shown = showAtMouse(html, lastPointerEvent || event, owner, {
                placement: options.placement, anchor: tooltipAnchor, profile: profile
            });
            else shown = showAnchored(html, tooltipAnchor, {
                autoClose: 0, outsideClick: false, owner: owner,
                placement: options.placement, profile: profile
            });
            if (!shown) {
                // pinned inspector 打开时普通 hover/focus 会被 show* 拒绝；输入 owner 也必须
                // 同步撤销，不能留下一个等待 140ms leave grace 的隐形 binding。
                if (pointerSource) releasePointerBinding(binding);
                else {
                    releaseKeyboardBinding(binding);
                    removeTooltipDescription();
                }
                return false;
            }
            setInteraction(owner, {
                enter:onTooltipEnter,
                leave:onTooltipLeave,
                contentChanged:onInspectionContentChanged,
                dismiss:interruptInspection
            });
            requestRich(key, item);
            if (profile === PROFILE_DENSE) {
                if (pointerSource) {
                    if (freshPointer === true) beginInspectionDwell();
                    else if (!inspectionInterrupted && (inspecting || inspectionStartedAt > 0)) {
                        if (inspecting) activateInspection(false);
                        else refreshInspectionDwell();
                    } else resetInspectionProjection();
                } else {
                    activateInspection(true);
                }
            }
            return true;
        }

        function hideOwnedTooltip() {
            clearInteraction(owner);
            return hide(owner);
        }

        function clearPointerState() {
            clearLeaveTimer();
            resetInspectionProjection();
            activePointers = {};
            tooltipHovered = false;
            lastPointerEvent = null;
            releasePointerBinding(binding);
        }

        function clearCurrentAndRestore() {
            activeKey = null;
            activeItem = null;
            if (hideOwnedTooltip()) restoreOwnedBinding(null);
        }

        function finishPointerLeave() {
            leaveTimer = null;
            // enter 事件可能来自浮层重排到静止指针之下；只有同一 show generation
            // 内由真实 move 确认、且最终 hit-test 仍落在 tooltip，才保留复合 hover。
            if (tooltipHovered && !pointerTargetsTooltip()) {
                tooltipHovered = false;
                resetTooltipHover(false);
            }
            if (hasActivePointer() || tooltipHovered) return;
            // 迟到的 A timer 不能在 pointer B 已接管后隐藏 B 或把 keyboard A
            // 提前覆盖回来；A 仍保留为 keyboard owner，等 B 的真实终态统一恢复。
            if (_pointerAsyncBinding !== binding) {
                lastPointerEvent = null;
                return;
            }
            releasePointerBinding(binding);
            lastPointerEvent = null;
            if (_keyboardAsyncBinding === binding
                    && showCurrent({target:node, currentTarget:node}, 'keyboard')) return;
            clearCurrentAndRestore();
        }

        function schedulePointerLeave() {
            clearLeaveTimer();
            leaveTimer = setTimeout(finishPointerLeave, 140);
        }

        function onTooltipEnter() {
            if (profile === PROFILE_DENSE) return false;
            if (disposed || !isVisible(owner) || _pointerAsyncBinding !== binding
                    || !isLive()) return false;
            clearLeaveTimer();
            tooltipHovered = true;
            claimPointerBinding(binding);
            return true;
        }

        function onTooltipLeave() {
            if (disposed) return;
            tooltipHovered = false;
            if (!hasActivePointer()) schedulePointerLeave();
        }

        function onEnter(e) {
            if (disposed) return;
            if (suppressed(e)) {
                clearPointerState();
                clearCurrentAndRestore();
                return;
            }
            clearLeaveTimer();
            keyboardDismissed = false;
            var pointerId = pointerIdOf(e);
            activePointers[pointerId] = true;
            claimPointerBinding(binding);
            lastPointerEvent = pointerSnapshot(e);
            showCurrent(e, 'pointer', true);
        }

        function onMove(e) {
            if (disposed) return;
            if (nestedBindingOwns(e)) return;   // 冒泡自嵌套绑定后代：不抢 owner
            var pointerId = pointerIdOf(e);
            if (!activePointers[pointerId]) return;
            var previousPointerEvent = lastPointerEvent;
            lastPointerEvent = pointerSnapshot(e);
            if (suppressed(e)) {
                clearPointerState();
                clearCurrentAndRestore();
                return;
            }
            claimPointerBinding(binding);
            if (!isVisible(owner)) showCurrent(e, 'pointer', true);
            else {
                if (inspectionInterrupted) beginInspectionDwell();
                else noteInspectionMotion(previousPointerEvent, lastPointerEvent);
                followMouse(e, owner);
            }
        }

        function onLeave(e) {
            var pointerId = pointerIdOf(e);
            if (!activePointers[pointerId]) return;
            delete activePointers[pointerId];
            if (hasActivePointer()) return;
            resetInspectionProjection();
            schedulePointerLeave();
        }

        function onPointerCancel(e) {
            var pointerId = pointerIdOf(e);
            delete activePointers[pointerId];
            if (hasActivePointer()) return;
            clearPointerState();
            clearCurrentAndRestore();
        }

        function onFocusIn(e) {
            if (disposed || (e.relatedTarget && node.contains(e.relatedTarget))) return;
            if (nestedBindingOwns(e)) return;   // 焦点落在嵌套绑定后代：由后代自己处理
            if (_inputModality !== 'keyboard') {
                releaseKeyboardBinding(binding);
                removeTooltipDescription();
                return;
            }
            if (suppressed(e)) {
                clearPointerState();
                releaseKeyboardBinding(binding);
                removeTooltipDescription();
                clearCurrentAndRestore();
                return;
            }
            keyboardDismissed = false;
            claimKeyboardBinding(binding);
            var pointer = _pointerAsyncBinding;
            if (pointer && pointer.canRestorePointer && pointer.canRestorePointer()) {
                if (pointer === binding) addTooltipDescription();
                else removeTooltipDescription();
                return;
            }
            if (pointer) _pointerAsyncBinding = null;
            showCurrent(e, 'keyboard');
        }

        function onFocusOut(e) {
            if (e.relatedTarget && node.contains(e.relatedTarget)) return;
            keyboardDismissed = false;
            resetInspectionProjection();
            releaseKeyboardBinding(binding);
            removeTooltipDescription();
            if (canOwnPointer(lastPointerEvent, false)) {
                showCurrent(lastPointerEvent || e, 'pointer');
                return;
            }
            clearCurrentAndRestore();
        }

        function onKeyDown(e) {
            if (e.key === 'Escape') {
                // 只消费当前由本 binding 展示的 tooltip。DOM focus 可能由鼠标点击
                // 留在一个已隐藏 owner，或 keyboard A 正被 pointer B 覆盖；这两种
                // 情况必须把 Escape 交给面板/模态层，不能截断上层关闭语义。
                if (!isVisible(owner)) return;
                keyboardDismissed = true;
                clearPointerState();
                releaseKeyboardBinding(binding);
                removeTooltipDescription();
                clearCurrentAndRestore();
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (suppressed(e)) {
                clearPointerState();
                releaseKeyboardBinding(binding);
                removeTooltipDescription();
                clearCurrentAndRestore();
                return;
            }
            if (!keyboardDismissed && _inputModality === 'keyboard'
                    && hasDocumentFocus()) {
                claimKeyboardBinding(binding);
                var pointer = _pointerAsyncBinding;
                if (!pointer || !(pointer.canRestorePointer && pointer.canRestorePointer())) {
                    var switchingFromPointer = !!pointer;
                    if (pointer) _pointerAsyncBinding = null;
                    if (switchingFromPointer || !isVisible(owner)) showCurrent(e, 'keyboard');
                    else addTooltipDescription();
                } else if (pointer === binding) {
                    addTooltipDescription();
                }
            }
            if (!isVisible(owner)) return;
            var desc = scrollableViewport();
            if (!desc) return;
            var beforeScroll = desc.scrollTop;
            var page = Math.max(40, Math.floor(desc.clientHeight * 0.8));
            if (e.key === 'PageDown') desc.scrollTop += page;
            else if (e.key === 'PageUp') desc.scrollTop -= page;
            else if (e.altKey && e.key === 'ArrowDown') desc.scrollTop += 40;
            else if (e.altKey && e.key === 'ArrowUp') desc.scrollTop -= 40;
            else return;
            if (profile === PROFILE_DENSE) activateInspection(true);
            if (profile !== PROFILE_SIMPLE || beforeScroll !== desc.scrollTop) {
                e.preventDefault();
                e.stopPropagation();
            }
        }

        var hasPointerEvent = typeof window !== 'undefined' && typeof window.PointerEvent === 'function';
        var useMouse = options.events === 'mouse' || (!hasPointerEvent && options.events !== 'pointer');
        var enterEvent = useMouse ? 'mouseenter' : 'pointerenter';
        var moveEvent = useMouse ? 'mousemove' : 'pointermove';
        var leaveEvent = useMouse ? 'mouseleave' : 'pointerleave';
        var cancelEvent = useMouse ? null : 'pointercancel';
        node.addEventListener(enterEvent, onEnter);
        node.addEventListener(moveEvent, onMove);
        node.addEventListener(leaveEvent, onLeave);
        if (cancelEvent) node.addEventListener(cancelEvent, onPointerCancel);
        node.addEventListener('focusin', onFocusIn);
        node.addEventListener('focusout', onFocusOut);
        node.addEventListener('keydown', onKeyDown);
        node.addEventListener('wheel', onOwnerWheel, {passive:false});

        binding = {
            scope: scope,
            profile: profile,
            onPointerSuperseded: function() {
                interruptInspection();
            },
            onInspectionInterrupt: function() {
                interruptInspection();
            },
            onAnchorScroll: function(scrollTarget) {
                if (!scrollTarget) return;
                if (_el && (_el === scrollTarget || (typeof _el.contains === 'function' && _el.contains(scrollTarget)))) {
                    return;
                }
                if (scrollTarget === document || scrollTarget === window
                        || (typeof scrollTarget.contains === 'function' && scrollTarget.contains(node))) {
                    interruptInspection();
                }
            },
            canRestorePointer: function() {
                return !!lastPointerEvent && canOwnPointer(lastPointerEvent, false);
            },
            restorePointer: function() {
                return showCurrent(lastPointerEvent, 'pointer');
            },
            canRestoreKeyboard: function() {
                return canOwnKeyboard({target:node, currentTarget:node});
            },
            restoreKeyboard: function() {
                return showCurrent({target:node, currentTarget:node}, 'keyboard');
            },
            suspendDescription: function() {
                removeTooltipDescription();
            },
            revokeKeyboardFromPointer: function() {
                releaseKeyboardBinding(binding);
                removeTooltipDescription();
                if (canOwnPointer(lastPointerEvent, false)) return;
                clearCurrentAndRestore();
            },
            abandonInputOwners: function() {
                keyboardDismissed = true;
                clearPointerState();
                releaseKeyboardBinding(binding);
                removeTooltipDescription();
                clearInteraction(owner);
            },
            destroy: function() {
                if (disposed) return false;
                disposed = true;
                requestSequence++;
                pending = {};
                clearLeaveTimer();
                resetInspectionProjection();
                tooltipHovered = false;
                clearInteraction(owner);
                node.removeEventListener(enterEvent, onEnter);
                node.removeEventListener(moveEvent, onMove);
                node.removeEventListener(leaveEvent, onLeave);
                if (cancelEvent) node.removeEventListener(cancelEvent, onPointerCancel);
                node.removeEventListener('focusin', onFocusIn);
                node.removeEventListener('focusout', onFocusOut);
                node.removeEventListener('keydown', onKeyDown);
                node.removeEventListener('wheel', onOwnerWheel, {passive:false});
                activePointers = {};
                releasePointerBinding(binding);
                releaseKeyboardBinding(binding);
                activeKey = null;
                activeItem = null;
                removeTooltipDescription();
                removeFromArray(_allAsyncBindings, binding);
                if (scope) removeFromArray(scope.bindings, binding);
                if (hideOwnedTooltip()) restoreOwnedBinding(binding);
                if (node.__panelTooltipBinding === binding) node.__panelTooltipBinding = null;
                return true;
            },
            refresh: function() {
                if (canOwnPointer(lastPointerEvent, false)) showCurrent(lastPointerEvent, 'pointer');
                else if (canOwnKeyboard({target:node, currentTarget:node})) {
                    showCurrent({target:node, currentTarget:node}, 'keyboard');
                }
            },
            isConnected: function() { return isNodeConnected(node); }
        };
        node.__panelTooltipBinding = binding;
        _allAsyncBindings.push(binding);
        if (scope) scope.bindings.push(binding);
        return binding;
    }

    // Compatibility alias retained for existing panel modules while the name
    // migrates from a pointer-only description to the neutral input contract.
    function bindAsyncHover(node, options) { return bindAsync(node, options); }

    function staticIconUrl(iconKey) {
        if (!iconKey || typeof Icons === 'undefined' || !Icons || !Icons.resolve) return null;
        try {
            return Icons.resolve(iconKey);
        } catch (e) {
            return null;
        }
    }

    // 根据 AS2 端 TooltipLayout.applyIntroLayout 的 case 判断布局类型。
    // - wide  分支匹配 TYPE_WEAPON='武器' / TYPE_ARMOR='防具' / TYPE_SKILL='技能' / POTION='药剂'
    // - narrow 分支是 default fallthrough，覆盖一切其他类型（消耗品/材料/收集品/情报/...）
    // AS2 端 K商城 / 情报 / 竞技场 layoutType 推导：
    //   (data.type == TYPE_CONSUMABLE) ? data.use : data.type
    // web 这里 caller 传过来的 type 字段语义对齐 AS2 data.type（消耗品时传 use）。
    //
    // typeField 为 null/undefined/空串时说明 caller 的 item 数据缺字段——会静默走
    // 'narrow' 让 icon 突然变小。dev 模式下一次性 warn 帮助排查，行为不变（保持 AS2
    // fallthrough 对齐）。同一个未识别 type 只 warn 一次，避免 hover 刷屏。
    var _layoutTypeWarnSeen = {};
    function inferLayoutType(typeField) {
        if (typeField === '武器' || typeField === '防具' ||
            typeField === '技能' || typeField === '药剂') {
            return 'wide';
        }
        if ((typeField == null || typeField === '')
            && typeof console !== 'undefined' && !_layoutTypeWarnSeen['__empty__']) {
            _layoutTypeWarnSeen['__empty__'] = 1;
            console.warn('[PanelTooltip] inferLayoutType: typeField 为空，fallback narrow');
        }
        return 'narrow';
    }

    // tooltip-document.js 同目录路径推导：必须在模块求值时取 currentScript
    //（脚本执行完即失效）；取不到时 ensureDocumentModule 还有 script[src] 扫描兜底。
    try {
        if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) {
            _documentModuleSrc = String(document.currentScript.src)
                .replace(/[^\/]*([?#].*)?$/, 'tooltip-document.js');
        }
    } catch (e) { _documentModuleSrc = null; }

    if (document.readyState === 'loading') window.addEventListener('load', init);
    else init();

    return {
        getElement: getElement,
        isVisible: isVisible,
        showAtMouse: showAtMouse,
        followMouse: followMouse,
        showAnchored: showAnchored,
        showPinned: showPinned,
        updateContent: updateContent,
        hide: hide,
        hideHover: hideHover,
        createScope: createScope,
        releaseTree: releaseTree,
        debugState: debugState,
        setLayoutPreset: setLayoutPreset,
        setLayoutOptions: setLayoutOptions,
        getLayoutOptions: getLayoutOptions,
        bindAsync: bindAsync,
        bindAsyncHover: bindAsyncHover,
        convertAS2Html: convertAS2Html,
        buildItemRichHtml: buildItemRichHtml,
        dynamicIconHtml: dynamicIconHtml,
        staticIconUrl: staticIconUrl,
        // 决策辅助（暴露给调用方在请求 AS2 注释前/后预判 split/merge / layout）
        htmlTextScore: htmlTextScore,
        shouldSplitWeb: shouldSplitWeb,
        inferLayoutType: inferLayoutType,
        // COMMON native_interaction tooltip document 入口（委托 tooltip-document.js）
        normalizeDocument: normalizedDocumentOf,
        buildDocumentHtml: buildDocumentHtml,
        showDocumentAtMouse: showDocumentAtMouse,
        showDocumentAnchored: showDocumentAnchored,
        showDocumentPinned: showDocumentPinned,
        updateContentDocument: updateContentDocument,
        profiles: {
            simple: PROFILE_SIMPLE,
            dense: PROFILE_DENSE,
            pinned: PROFILE_PINNED
        }
    };
})();
