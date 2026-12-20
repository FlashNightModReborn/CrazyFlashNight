var MapPanel = (function() {
    'use strict';

    var _el, _bodyEl, _stageEl, _stageShellEl, _railEl, _canvasEl, _ringCanvasEl, _fgCanvasEl, _canvasRenderer, _contentFitEl, _sceneVisualLayerEl, _avatarLayerEl, _hotspotLayer, _hitcaptureEl, _hotspotLabelLayer, _currentRadarEl, _loadingEl, _errorEl, _errorTextEl;
    var _pageTabsEl, _pageSummaryEl, _coordinateReadoutEl, _navigationLockNoticeEl;
    var _activePage = null;
    var _reqSeq = 0;
    var _pendingReq = {};
    var _enabledLookup = {};
    var _hotspotStateLookup = {};
    var _unlockFlags = {};
    var _pageFilterState = {};
    // hittest 当前查询的 hitmap 内容签名键, 与显示的 filter 同步切换 (见 ensureHitmapForActiveFilter)。
    // 新图就绪前 query 返回 null, 窗口内点击由 hitcapture 暂存、就绪后重放 → 切层首点不失效。
    // _hitmapGeneration 给"就绪重放"做防竞态序号 (期间又切层 → 旧构建回调不再 flush)。
    var _activeHitmapKey = '';
    var _hitmapGeneration = 0;
    var _dynamicAvatarState = {};
    var _snapshotMarkers = [];
    var _snapshotTaskStageNames = [];
    var _snapshotTips = [];
    // v3 snapshot 新增字段缓存（v2 snapshot 时全部为空 = 不门控，等价默认可见）
    var _avatarVisibility = {};       // { avatarId: boolean }；缺 key = 默认可见
    var _pageStateLookup = {};
    var _visualVisibility = {};
    var _avatarAssetUrls = {};
    var _visualAssetUrls = {};
    var _currentLocationId = '';
    var _snapshotTaskChains = {};     // 仅用于 dev/qa 调试，渲染路径不读
    var _snapshotInfrastructure = {}; // 同上
    // 房间只计一次，交付与选关分别驱动各自的操作。位标记仅用于汇总图例。
    var DELIVERY = 1, STAGE = 2;
    var _taskBadge = emptyTaskBadge();
    var _snapshotVersion = 2;
    // v3 additive：AS2 关卡生命周期锁。地图仍可只读浏览，但不得发任何场景/选关动作。
    var _navigationLocked = false;
    var _navigationLockReason = '';
    var _returnBaseState = null;
    var _returnBusy = false;
    var _returnPendingToken = '';
    var _panelInstanceId = '';
    var _returnBaseButtonEl, _navigationLockTextEl;
    var _currentHotspotId = '';
    var _requestedInitialPageId = '';
    var _snapshotRequestId = '';
    var _hoverHotspotId = '';
    var _busyLookup = {};
    var _stageSelectBusyHotspotId = '';
    var _stageSelectHotspotIndex = null;
    var _stageTaskFrameIndex = null;
    var _closing = false;
    var _session = 0;
    var _stageScale = 1;
    var _stageScalePolicy = null;
    var _contentFitScale = 1;
    var _contentFitOffsetX = 0;
    var _contentFitOffsetY = 0;
    var _contentFitPadX = 0;
    var _contentFitPadY = 0;
    var _contentFitPresetId = '';
    var _contentFitPresetMeta = null;
    var _contentBounds = null;
    var _stageViewportWidth = 0;
    var _stageViewportHeight = 0;
    var _layoutRaf = 0;
    var _layoutSettleTimer = 0;
    var _layoutPendingReason = '';
    var _layoutObserver = null;
    var _resizingClassTimer = 0;
    var _windowResizeBound = false;
    var _visualViewportResizeBound = false;
    var _windowResizeHandler = null;
    var _visualViewportResizeHandler = null;
    var _debugTelemetryEnabled = false;
    var _snapshotAnnounced = false;     // 每次 onOpen 后首次 snapshot 成功播 ready, 避免刷新 spam
    var _canvasActive = false;          // 面板可见且应渲染时为 true; host 驱动关闭后置 false
    var _canvasSyncScheduled = false;   // 微任务合并: 同一同步批次多次 sync 只 setState 一次
    var _canvasRevision = 0;
    var _canvasRenderCache = {};
    // 作者预览运行在独立子文档，桥接器只返回设计快照，不连接游戏导航。
    var _authoringEnabled = typeof window !== 'undefined' && window.MapAuthoringPreview === true && window.parent !== window;
    var _authoringViewMode = _authoringEnabled && window.MapAuthoringViewMode === 'author' ? 'author' : 'player';
    function showHiddenForAuthor() { return _authoringEnabled && _authoringViewMode === 'author'; }
    var _authoringCamera = { zoom: 1, x: 0, y: 0 };
    var _authoringRasterScale = 1;
    var _lastCoordinateReadout = null;
    var _pendingCoordinatePointer = null;
    var _coordinateRaf = 0;
    var _panelAnimationEndHandler = null;
    var _panelEventListenersBound = false;
    // 分页入场编排 (第二节): applyPage 后 .is-page-entering 的摘除定时器 (animationend 不可靠兜底)
    var _pageEnteringTimer = 0;
    // 悬停视差/导航一击共用的 reduced-motion 查询 (matches 为瞬时读, 监听非必需)
    var _reduceMotionMql = (typeof window !== 'undefined' && window.matchMedia)
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    Panels.register('map', {
        create: createDOM,
        onOpen: onOpen,
        // Esc / backdrop 来自 Panels 框架，不经过 DOM click，所以 overlay 的 click 代理不会触发
        // back cue — 这里显式补一次；DOM click 路径（close btn）由代理负责，避免双响。
        onRequestClose: function() {
            var A = typeof window !== 'undefined' ? window.BootstrapAudio : null;
            if (A && typeof A.cue === 'function') A.cue('back');
            requestClose();
        },
        onClose: handleClose,
        onForceClose: onForceClose
    });

    // 图例、地点计数、操作共用几何图形，不依赖不同字体里符号的基线。
    function mapIcon(kind, path) {
        return '<svg class="map-icon map-icon-' + kind + '" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
            '<path fill="currentColor" d="' + path + '"/></svg>';
    }
    var deliveryIcon = mapIcon('delivery', 'M0 0h6v2H2v4H0z M10 0h6v6h-2V2h-4z M0 10h2v4h4v2H0z M14 10h2v6h-6v-2h4z');
    var stageIcon = mapIcon('stage', 'M0 2h4l5 6-5 6H0l5-6z M7 2h4l5 6-5 6H7l5-6z');
    var currentIcon = mapIcon('current', 'M8 2l6 6-6 6-6-6z');

    function createDOM() {
        _el = document.createElement('div');
        _el.className = 'map-panel';
        _el.setAttribute('data-feedback-host', '');
        _el.innerHTML =
            '<div class="map-panel-header" data-feedback-anchor>' +
                '<div class="map-page-tabs" id="map-page-tabs"></div>' +
                '<div class="map-coordinate-readout" id="map-coordinate-readout" aria-label="地图坐标"></div>' +
                '<div class="map-action-key" hidden>' +
                    '<span class="map-key-delivery">' + deliveryIcon + '<span>可交任务</span></span>' +
                    '<span class="map-key-stage">' + stageIcon + '<span>选关待战</span></span>' +
                    '<span class="map-key-current">' + currentIcon + '<span>当前位置</span></span>' +
                '</div>' +
                '<div class="map-page-summary" id="map-page-summary"></div>' +
                '<div class="map-navigation-lock-notice" id="map-navigation-lock-notice" hidden>' +
                    '<span id="map-navigation-lock-text" role="status" aria-live="polite"></span>' +
                    '<button id="map-return-base" class="map-return-base" type="button" data-audio-cue="confirm" hidden></button>' +
                '</div>' +
                '<button class="map-panel-close-btn" type="button" title="关闭" aria-label="关闭地图" data-audio-cue="back">' +
                    mapIcon('close', 'M2 0l6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6-6-6z') +
                '</button>' +
            '</div>' +
            '<div class="map-panel-body">' +
                '<div class="map-stage-shell" id="map-stage-shell">' +
                    '<div class="map-stage-frame" id="map-stage-frame">' +
                        // 三画布: bg=backdrop/异常层/场景 muted 底图 (z=2);
                        // ring=任务环 (z=5, 高于 content-fit(z=4) 套住头像, 低于 fg 不遮反馈; label-layer z=5 同栈 tree-order 后画仍盖 ring);
                        // fg=反馈标记/提示/未开放提示 (z=6, 顶层 feedback)
                        '<canvas class="map-stage-canvas map-stage-canvas--bg" id="map-stage-canvas" aria-hidden="true"></canvas>' +
                        '<canvas class="map-stage-canvas map-stage-canvas--ring" id="map-stage-canvas-ring" aria-hidden="true"></canvas>' +
                        // 静态氛围层 (z=3): vignette + 噪点 + accent tint, 纯静态无动画, 低于 content-fit(z=4) 内的 hitcapture
                        '<div class="map-stage-atmosphere" id="map-stage-atmosphere" aria-hidden="true"></div>' +
                        '<div class="map-stage-content-fit" id="map-stage-content-fit">' +
                            // sceneVisual DOM 层 (Phase 1B) — 常态隐藏, current/hover/focus 显示;
                            // canvas drawScenes 非 hierarchy 整层短路, hierarchy 跳过 DOM 已显示的 visualId
                            '<div class="map-scene-visual-layer" id="map-scene-visual-layer" aria-hidden="true"></div>' +
                            // avatar DOM 层 (Phase 2) — 静态 + 动态头像 (替代 canvas drawAvatars)
                            '<div class="map-avatar-layer" id="map-avatar-layer" aria-hidden="true"></div>' +
                            '<div class="map-hotspot-layer" id="map-hotspot-layer"></div>' +
                            // hitcapture (z=4) 在 hotspot-layer (z=3) 与 label-layer (z=5) 之间
                            // 唯一接收鼠标的 hotspot 命中层; .map-hotspot button 改 pointer-events:none
                            '<div class="map-hotspot-hitcapture" id="map-hotspot-hitcapture"></div>' +
                            '<div class="map-hotspot-label-layer" id="map-hotspot-label-layer"></div>' +
                            // 当前位置雷达扫针 (DOM 化, 原 fg canvas drawRadarSweep): conic + CSS rotate 6s,
                            // 定位/显隐由 syncCurrentRadar 驱动; 低于 fg canvas 的脉冲环/标记本体
                            '<div class="map-current-radar" id="map-current-radar" aria-hidden="true"></div>' +
                        '</div>' +
                        '<canvas class="map-stage-canvas map-stage-canvas--fg" id="map-stage-canvas-fg" aria-hidden="true"></canvas>' +
                        '<div class="map-stage-corner map-stage-corner--tl" aria-hidden="true"></div>' +
                        '<div class="map-stage-corner map-stage-corner--tr" aria-hidden="true"></div>' +
                        '<div class="map-stage-corner map-stage-corner--bl" aria-hidden="true"></div>' +
                        '<div class="map-stage-corner map-stage-corner--br" aria-hidden="true"></div>' +
                        '<div class="map-stage-loading" id="map-stage-loading">读取地图状态中...</div>' +
                        '<div class="map-stage-error" id="map-stage-error" style="display:none">' +
                            '<div class="map-stage-error-title">地图状态加载失败</div>' +
                            '<div class="map-stage-error-text" id="map-stage-error-text"></div>' +
                            '<div class="map-stage-error-actions">' +
                                '<button class="map-error-retry" type="button" data-audio-cue="select">重试</button>' +
                                '<button class="map-error-close" type="button" data-audio-cue="back">关闭</button>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="map-rail-shell" id="map-rail-shell"></div>' +
            '</div>';

        _bodyEl = _el.querySelector('.map-panel-body');
        _stageEl = _el.querySelector('#map-stage-frame');
        _canvasEl = _el.querySelector('#map-stage-canvas');
        _ringCanvasEl = _el.querySelector('#map-stage-canvas-ring');
        _fgCanvasEl = _el.querySelector('#map-stage-canvas-fg');
        _contentFitEl = _el.querySelector('#map-stage-content-fit');
        _sceneVisualLayerEl = _el.querySelector('#map-scene-visual-layer');
        _avatarLayerEl = _el.querySelector('#map-avatar-layer');
        _hotspotLayer = _el.querySelector('#map-hotspot-layer');
        _hitcaptureEl = _el.querySelector('#map-hotspot-hitcapture');
        _hotspotLabelLayer = _el.querySelector('#map-hotspot-label-layer');
        _currentRadarEl = _el.querySelector('#map-current-radar');
        _stageShellEl = _el.querySelector('#map-stage-shell');
        _railEl = _el.querySelector('#map-rail-shell');
        _loadingEl = _el.querySelector('#map-stage-loading');
        _errorEl = _el.querySelector('#map-stage-error');
        _errorTextEl = _el.querySelector('#map-stage-error-text');
        _pageTabsEl = _el.querySelector('#map-page-tabs');
        _pageSummaryEl = _el.querySelector('#map-page-summary');
        _navigationLockNoticeEl = _el.querySelector('#map-navigation-lock-notice');
        _navigationLockTextEl = _el.querySelector('#map-navigation-lock-text');
        _returnBaseButtonEl = _el.querySelector('#map-return-base');
        _returnBaseButtonEl.addEventListener('click', requestReturnBase);
        _coordinateReadoutEl = _el.querySelector('#map-coordinate-readout');
        _canvasRenderer = (typeof MapCanvasStageRenderer !== 'undefined')
            ? new MapCanvasStageRenderer(_canvasEl, { fgCanvas: _fgCanvasEl, ringCanvas: _ringCanvasEl, resolveAssetUrl: resolveAssetUrl })
            : null;

        if (typeof MapSceneVisualLayer !== 'undefined' && _sceneVisualLayerEl) {
            MapSceneVisualLayer.mount(_sceneVisualLayerEl, _stageEl, resolveAssetUrl, syncCanvasStage);
        }

        if (typeof MapAvatarLayer !== 'undefined' && _avatarLayerEl) {
            MapAvatarLayer.mount(_avatarLayerEl);
        }

        if (typeof MapHotspotHitcapture !== 'undefined' && _hitcaptureEl) {
            MapHotspotHitcapture.mount(_hitcaptureEl, {
                getCurrentPageId: function() { return _activeHitmapKey; },
                getCurrentPage: function() { return _activePage; },
                getVisibleLookup: function() { return buildVisibleLookup(_activePage); },
                getEnabledLookup: function() { return _snapshotVersion >= 4 ? buildVisibleLookup(_activePage) : _enabledLookup; },
                getBusyLookup: function() { return _busyLookup; },
                onHover: function(id, isHover) { setHotspotHover(id, isHover); },
                onClick: function(id) {
                    if (!_activePage) return;
                    var hotspot = findHotspotById(_activePage, id);
                    if (hotspot) requestNavigate(hotspot);
                }
            });
        }

        buildPageTabs();
        initLayoutWatcher();

        _el.querySelector('.map-panel-close-btn').addEventListener('click', function() { requestClose(); });
        _el.querySelector('.map-error-retry').addEventListener('click', function() { requestSnapshot('refresh'); });
        _el.querySelector('.map-error-close').addEventListener('click', function() { requestClose(); });
        resetCoordinateReadout();

        return _el;
    }

    function bindPanelEventListeners() {
        if (!_el || !_stageEl || _panelEventListenersBound) return;
        if (!_coordinateReadoutEl.hidden) {
            _stageEl.addEventListener('pointermove', scheduleCoordinateReadoutFromPointer);
            _stageEl.addEventListener('pointerleave', resetCoordinateReadout);
        }
        if (!_panelAnimationEndHandler) {
            _panelAnimationEndHandler = function(e) {
                if (e.target === _el && e.animationName === 'mapPanelBoot') {
                    _el.classList.remove('is-entering');
                    scheduleLayoutSync();
                    scheduleSettledLayoutSync();
                    return;
                }
                if (e.target === _stageEl && e.animationName === 'mapStageBoot') {
                    scheduleLayoutSync();
                    scheduleSettledLayoutSync();
                }
            };
        }
        _el.addEventListener('animationend', _panelAnimationEndHandler);
        _panelEventListenersBound = true;
    }

    function unbindPanelEventListeners() {
        if (!_panelEventListenersBound) return;
        if (_stageEl) {
            _stageEl.removeEventListener('pointermove', scheduleCoordinateReadoutFromPointer);
            _stageEl.removeEventListener('pointerleave', resetCoordinateReadout);
        }
        if (_el && _panelAnimationEndHandler) {
            _el.removeEventListener('animationend', _panelAnimationEndHandler);
        }
        _panelEventListenersBound = false;
    }

    function buildPageTabs() {
        var order = MapPanelData.getPageOrder();
        _pageTabsEl.innerHTML = '';

        for (var i = 0; i < order.length; i++) {
            var page = MapPanelData.getPage(order[i]);
            var btn = document.createElement('button');
            btn.className = 'map-page-tab';
            btn.type = 'button';
            btn.setAttribute('data-page-id', page.id);
            btn.setAttribute('data-audio-cue', 'select');
            // 任务地点 badge 静态挂在 tab 上，每次 applySnapshot/applyPage 由 syncPageTabBadges 刷文本/可见性
            btn.innerHTML = '<span class="map-page-tab-title">' + escHtml(page.tabLabel) + '</span>' +
                '<span class="map-page-tab-badge" aria-hidden="true" style="display:none"></span>';
            attachPageHandler(btn, page.id);
            _pageTabsEl.appendChild(btn);
        }
    }

    function attachPageHandler(btn, pageId) {
        btn.addEventListener('click', function() {
            applyPage(pageId);
        });
    }

    function onOpen(el, initData) {
        _closing = false;
        _panelInstanceId = initData && typeof initData.panelInstanceId === 'string' ? initData.panelInstanceId : '';
        _returnBaseState = null;
        _returnBusy = false;
        _returnPendingToken = '';
        _session += 1;
        _pendingReq = {};
        _enabledLookup = {};
        _hotspotStateLookup = {};
        _unlockFlags = {};
        _pageFilterState = {};
        _dynamicAvatarState = {};
        _avatarVisibility = {};
        _snapshotTaskChains = {};
        _snapshotInfrastructure = {};
        _taskBadge = emptyTaskBadge();
        _snapshotVersion = 2;
        _navigationLocked = false;
        _navigationLockReason = '';
        syncNavigationLockNotice();
        _snapshotMarkers = [];
        _snapshotTaskStageNames = [];
        _snapshotTips = [];
        _currentHotspotId = '';
        _hoverHotspotId = '';
        _busyLookup = {};
        _debugTelemetryEnabled = !!(initData && initData.dev);
        var diagnostic = _debugTelemetryEnabled || _authoringEnabled ||
            (typeof PlayerCopy !== 'undefined' && PlayerCopy.diagnosticsMode && PlayerCopy.diagnosticsMode());
        _coordinateReadoutEl.hidden = !diagnostic;
        _el.querySelector('.map-action-key').hidden = !!diagnostic;
        _snapshotAnnounced = false;
        _canvasActive = true;
        resetCoordinateReadout();
        bindPanelEventListeners();
        resetCanvasRenderCache();
        resetContentFit();
        if (_el) {
            _el.classList.remove('is-compact');
            _el.classList.remove('is-navigation-locked');
        }

        if (_el) {
            _el.classList.remove('is-entering');
            // 强制回流后加 class, 保证 CSS 动画重新播放
            void _el.offsetWidth;
            _el.classList.add('is-entering');
        }

        initLayoutWatcher();
        hideError();
        setLoading(true);
        var requestedPageId = (initData && (initData.page || initData.region)) || '';
        _requestedInitialPageId = requestedPageId;
        // 只显示本次已确认的组合。旧版在快照之前用空解锁状态先完整装配了一次，
        // 既会解码错误页面，也会让上一会话的图块短暂可见。派生资源并行读取，不阻塞 RPC。
        _activePage = null;
        _el.classList.add('is-awaiting-snapshot');
        requestSnapshot('snapshot');
        scheduleSettledLayoutSync();
        var A = typeof window !== 'undefined' ? window.BootstrapAudio : null;
        if (A && typeof A.cue === 'function') A.cue('open');
    }

    function onForceClose() {
        _returnBaseState = null;
        _returnBusy = false;
        _returnPendingToken = '';
        _panelInstanceId = '';
        // teardownLayoutWatcher 已由 Panels.close() 经 onClose 钩子触发，此处只做状态复位。
        _closing = false;
        stopCanvasStage();
        _pendingReq = {};
        _enabledLookup = {};
        _hotspotStateLookup = {};
        _unlockFlags = {};
        _pageFilterState = {};
        _dynamicAvatarState = {};
        _avatarVisibility = {};
        _snapshotTaskChains = {};
        _snapshotInfrastructure = {};
        _taskBadge = emptyTaskBadge();
        _snapshotVersion = 2;
        _navigationLocked = false;
        _navigationLockReason = '';
        syncNavigationLockNotice();
        _snapshotMarkers = [];
        _snapshotTaskStageNames = [];
        _snapshotTips = [];
        _currentHotspotId = '';
        _requestedInitialPageId = '';
        _hoverHotspotId = '';
        _busyLookup = {};
        _debugTelemetryEnabled = false;
        _stageScale = 1;
        _stageScalePolicy = null;
        resetCanvasRenderCache();
        resetContentFit();
        if (_el) {
            _el.classList.remove('is-compact');
            _el.classList.remove('is-navigation-locked');
        }
        hideError();
        setLoading(false);
    }

    function teardownLayoutWatcher() {
        if (_layoutObserver) {
            _layoutObserver.disconnect();
            _layoutObserver = null;
        }
        if (_windowResizeBound && typeof window !== 'undefined' && window.removeEventListener && _windowResizeHandler) {
            window.removeEventListener('resize', _windowResizeHandler);
        }
        _windowResizeBound = false;
        if (_visualViewportResizeBound && typeof window !== 'undefined' && window.visualViewport && window.visualViewport.removeEventListener && _visualViewportResizeHandler) {
            window.visualViewport.removeEventListener('resize', _visualViewportResizeHandler);
        }
        _visualViewportResizeBound = false;
        if (_layoutSettleTimer) {
            clearTimeout(_layoutSettleTimer);
            _layoutSettleTimer = 0;
        }
        if (_layoutRaf && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(_layoutRaf);
        }
        _layoutRaf = 0;
        if (_resizingClassTimer) {
            clearTimeout(_resizingClassTimer);
            _resizingClassTimer = 0;
        }
        if (_stageEl) _stageEl.classList.remove('is-resizing');
    }

    // 正常 onClose 钩子: 拆布局监听 + 停 canvas 渲染循环 + 解绑面板事件监听。
    function handleClose() {
        teardownLayoutWatcher();
        stopCanvasStage();
        unbindPanelEventListeners();
    }

    // 停 canvas 渲染。host 驱动关闭 (panel_cmd close / 切面板 / 选关交接) 也会经 onClose
    // 走到这里。隐藏画布 clientWidth 为 0, 但渲染器仍持上次 stage 尺寸快照, 不显式停
    // 就会在隐藏画布上一直转 RAF; stopped 标志同时挡延迟的图片 onload 回调重启循环。
    function stopCanvasStage() {
        _canvasActive = false;
        _canvasSyncScheduled = false;
        if (_canvasRenderer && _canvasRenderer.stop) _canvasRenderer.stop();
        // 只跨面板保留完整的纯几何。旧指针与待重放点击始终作废。
        if (typeof MapHittestEngine !== 'undefined') {
            if (!_authoringEnabled && MapHittestEngine.retire) MapHittestEngine.retire();
            else if (MapHittestEngine.discardAll) MapHittestEngine.discardAll();
        }
        _activeHitmapKey = '';
        _hitmapGeneration += 1;
        if (typeof MapHotspotHitcapture !== 'undefined' && MapHotspotHitcapture.clearDeferred) {
            MapHotspotHitcapture.clearDeferred();
        }
    }

    // hitmap 复合键 = page.id + '::' + 该图实际包含的 visual 集合签名 (按 z 顺序的 id 列)。
    // 用"内容签名"而非 filterId 作键, 让产生相同 visual 子集的 filter 复用同一张 hitmap：
    // 'all' 与 'hierarchy' 都退化为整页全部 visual → 同键复用, 不再各占一个 LRU 槽 (P2-2)。
    // 单楼层 filter 各自子集 → 各自一张, 不被其它楼层"抢像素"。
    function hitmapKeyFor(page, visuals) {
        var assets = typeof MapDefinitionData !== 'undefined' && MapDefinitionData.assets || {};
        var signature = [page.width, page.height];
        for (var i = 0; i < visuals.length; i++) {
            var v = visuals[i], meta = assets[v.assetUrl];
            signature.push([v.id || ('v' + i), resolveAssetUrl(v.assetUrl), meta && meta.sha256,
                v.rect, v.hotspotIds, v.filterIds]);
        }
        return page.id + '::' + JSON.stringify(signature);
    }

    function buildHitmapPage(page) {
        if (!page) return null;
        var activeFilter = getActiveFilter(page);
        var filterId = activeFilter ? activeFilter.id : '';
        var visuals = projectSceneVisuals(page, MapPanelData.getVisibleSceneVisuals(page.id, filterId));
        return {
            id: hitmapKeyFor(page, visuals),
            width: page.width,
            height: page.height,
            sceneVisuals: visuals
        };
    }

    // 按当前 filter 维度构建 hitmap。查询键 _activeHitmapKey 同步切到新 filter 的内容签名键
    // (与显示同维度); 新图就绪前 engine.query 返回 null。为不丢"切层首点":
    //   · 构建窗口内 hitcapture 把按下/释放坐标暂存 (deferred);
    //   · 本次构建就绪 (gen 仍最新) → flushDeferred 用就绪图重放该点击 → 命中即导航。
    // 同步切键 (而非"就绪后才切回旧图") 同时消除两个隐患:
    //   P2-A 旧整页图 97% 屋顶像素归楼层, all→roof 回退根本命不中屋顶 → 不做旧图回退;
    //   P2-B 查询键永远 = 最新一次 ensure 的键 = LRU 最近项, 必随其构建留在槽内 → 不会"查到被
    //        驱逐的旧键" (快速连切 roof→1F→B1 只查 B1, 中间键是否被驱逐无关)。
    function ensureHitmapForActiveFilter() {
        if (typeof MapHittestEngine === 'undefined' || !_activePage) return;
        _activeHitmapKey = '';
        var gen = (_hitmapGeneration += 1);
        // 切层/切图 = 新事务: 作废上一窗口里悬而未决的暂存点击。
        if (typeof MapHotspotHitcapture !== 'undefined' && MapHotspotHitcapture.clearDeferred) {
            MapHotspotHitcapture.clearDeferred();
        }
        if (!_activePage.sceneVisuals || !_activePage.sceneVisuals.length) return;
        var hitmapPage = buildHitmapPage(_activePage);
        if (!hitmapPage || !hitmapPage.sceneVisuals || !hitmapPage.sceneVisuals.length) return;
        _activeHitmapKey = hitmapPage.id;
        var promise = MapHittestEngine.ensurePage(hitmapPage, resolveAssetUrl);
        if (promise && promise.then) {
            promise.then(function() {
                // 仍是最新一次切换 → 重放窗口内暂存的点击 (若有且命中)。
                if (gen === _hitmapGeneration
                    && typeof MapHotspotHitcapture !== 'undefined'
                    && MapHotspotHitcapture.flushDeferred) {
                    MapHotspotHitcapture.flushDeferred();
                }
            });
        }
    }

    // 分页入场编排 (第二节): 面板打开/切页时给容器加 .is-page-entering,
    // hotspot label / filter 按钮 / rail 子项 / avatar 按 --stagger 延迟做 opacity+translateY 入场
    // (单项 ~25ms 步进, 序号封顶 6 → 总量 ~0.4s); filter 切换不经过 applyPage → 天然不触发。
    // 700ms 定时兜底摘除 (animationend 可能因元素重建漏发); reduced-motion/perf-low 由 CSS 禁用。
    function markPageEntering() {
        if (!_el) return;
        if (_pageEnteringTimer) {
            clearTimeout(_pageEnteringTimer);
            _pageEnteringTimer = 0;
        }
        _el.classList.remove('is-page-entering');
        // 强制回流后重加 class, 保证连续切页时动画重新播放
        void _el.offsetWidth;
        _el.classList.add('is-page-entering');
        _pageEnteringTimer = setTimeout(function() {
            _pageEnteringTimer = 0;
            if (_el) _el.classList.remove('is-page-entering');
        }, 700);
    }

    function applyPage(pageId) {
        if (_authoringEnabled && _activePage && _activePage.id !== pageId) _authoringCamera = { zoom: 1, x: 0, y: 0 };
        _activePage = MapPanelData.getPage(pageId);
        if (_snapshotVersion >= 4) {
            _currentHotspotId = '';
            for (var ci = 0; ci < _activePage.hotspots.length; ci += 1) {
                var currentView = _activePage.hotspots[ci];
                if (currentView.locationId === _currentLocationId && hotspotIsVisible(currentView.id)) { _currentHotspotId = currentView.id; break; }
            }
        }
        _hoverHotspotId = '';
        resetCoordinateReadout();
        ensurePageFilterState(_activePage);
        _stageEl.style.aspectRatio = _activePage.width + ' / ' + _activePage.height;
        // assembled 新地图页的 backgroundUrl 是旧 Flash 地图对照底图，右侧带旧按钮/关闭区。
        // 只允许非 assembled fallback 页把它铺到 shell；新地图页的 letterbox 区走 CSS 环境底，避免窗口缩放时露旧 UI。
        if (_stageShellEl) {
            var _bgExtUrl = pageBackgroundUrl(_activePage);
            _stageShellEl.style.backgroundImage = _bgExtUrl ? 'url("' + _bgExtUrl + '")' : '';
        }
        // 像素级 hittest 构建 (lazy):
        // 按当前 filter 维度建图 (内容签名键, 只放该 filter 可见的 visual),
        // 让判定区与显示精确一致; 切 filter 时由 setActiveFilter 重新 ensurePage。
        // 详见 map-hittest-engine.js 顶部契约 (2026-06-15 屋顶判定收缩修复)。
        // 先清空 _activeHitmapKey (无 sceneVisuals 的页无 hitmap → 保持空);
        // ensureHitmapForActiveFilter 会把它同步切到本页当前 filter 的键。
        _activeHitmapKey = '';
        ensureHitmapForActiveFilter();
        // sceneVisual DOM 层重建 (整页全部 visuals, 与 filter 无关).
        // 必须在 renderStageBackdrop → syncCanvasStage 之前, 因为 buildCanvasRenderState
        // 会 syncState 拿 domVisibleVisualIds 喂 canvasSkipVisualIds
        if (typeof MapSceneVisualLayer !== 'undefined' && _activePage) {
            MapSceneVisualLayer.syncPage(Object.assign({}, _activePage, { sceneVisuals: projectSceneVisuals(_activePage, _activePage.sceneVisuals || []) }));
        }
        // avatar DOM 层重建 (整页全部 slots, 与 filter 无关).
        // syncPage 内有 fingerprint 防重建闪烁; _dynamicAvatarState 变化时
        // dynamic slot 的 assetUrl 会变, fingerprint 不同, 触发重建.
        if (typeof MapAvatarLayer !== 'undefined' && _activePage) {
            MapAvatarLayer.syncPage(_activePage, buildAvatarLayerSlots(_activePage));
        }
        renderStageBackdrop();
        renderStageImage();
        renderSceneVisuals();
        renderAvatars();
        renderHotspots();
        renderFeedback();
        renderFilterButtons();
        updatePageTabs();
        markPageEntering();
        updatePageSummary();
        // First open can paint before ResizeObserver/rAF layout settles. Force one
        // synchronous layout pass so the first canvas state uses the visible panel size.
        syncStageLayout('apply_page_sync');
        scheduleLayoutSync();
        scheduleSettledLayoutSync();
    }

    function useAssembledVisuals(page) {
        return !!(page && page.renderMode === 'assembled');
    }
    function pageBackgroundUrl(page) {
        if (page && page.backgroundAssetUrl) return resolveAssetUrl(page.backgroundAssetUrl);
        return page && page.backgroundUrl && !useAssembledVisuals(page) ? resolveAssetUrl(page.backgroundUrl) : '';
    }

    // accent 主题 (第四节): 面板 chrome 随页面/派系换色。
    // base 页恒 base; faction/defense/school 页跟随 active filter 的 unlockGroup
    // (只读调用 MapPanelData.getFilterUnlockGroup, 不改数据文件);
    // meta filter (all/hierarchy) 无 unlockGroup → 回退页级默认 accent。
    var _ACCENT_THEME_IDS = {
        warlord:1, rock:1, blackiron:1, fallen:1,
        defense:1, restricted:1, schoolOutside:1, schoolInside:1
    };
    var _PAGE_FALLBACK_ACCENT = { base:'base', faction:'base', defense:'defense', school:'schoolOutside' };

    function syncAccentTheme() {
        if (!_el) return;
        var accent = 'base';
        if (_activePage) {
            var activeFilter = getActiveFilter(_activePage);
            var group = MapPanelData.getFilterUnlockGroup(_activePage.id, activeFilter ? activeFilter.id : '');
            accent = (group && _ACCENT_THEME_IDS[group]) ? group
                : (_PAGE_FALLBACK_ACCENT[_activePage.id] || 'base');
        }
        _el.dataset.accent = accent;
    }

    function renderStageBackdrop() {
        var activeViewMode = getActiveViewMode(_activePage);
        var activeFilter = _activePage ? getActiveFilter(_activePage) : null;
        var activeFilterId = activeFilter ? activeFilter.id : '';
        _stageEl.classList.toggle('is-assembled', useAssembledVisuals(_activePage));
        _stageEl.classList.toggle('is-layer-relation', activeViewMode === 'hierarchy');
        _stageEl.setAttribute('data-page-id', _activePage ? _activePage.id : '');
        _stageEl.setAttribute('data-active-filter', activeFilterId);
        syncAccentTheme();
        syncCanvasStage();
    }

    function renderStageImage() {
        syncCanvasStage();
    }

    function updatePageTabs() {
        var btns = _pageTabsEl.querySelectorAll('.map-page-tab');
        for (var i = 0; i < btns.length; i++) {
            var btn = btns[i];
            var isActive = _activePage && btn.getAttribute('data-page-id') === _activePage.id;
            btn.classList.toggle('is-active', isActive);
        }
        syncPageTabBadges();
    }

    // 整页是否有任一 hotspot 解锁。base 永远 true（base hotspots 全部默认 enabled）。
    function pageHasAnyEnabled(pageId) {
        if (_snapshotVersion >= 4) return !!(_pageStateLookup[pageId] && _pageStateLookup[pageId].visible === true);
        var page = MapPanelData.getPage(pageId);
        if (!page || !page.hotspots) return false;
        for (var i = 0; i < page.hotspots.length; i++) {
            if (_enabledLookup[page.hotspots[i].id]) return true;
        }
        return false;
    }

    // 整页全锁 → tab 隐藏（display:none）。在 _enabledLookup 重建后调用。
    function syncPageTabVisibility() {
        if (!_pageTabsEl) return;
        var btns = _pageTabsEl.querySelectorAll('.map-page-tab');
        for (var i = 0; i < btns.length; i++) {
            var pageId = btns[i].getAttribute('data-page-id');
            var hidden = !pageHasAnyEnabled(pageId), author = showHiddenForAuthor();
            btns[i].style.display = author || !hidden ? '' : 'none';
            if (_authoringEnabled) {
                btns[i].classList.toggle('is-authoring-hidden', author && hidden);
                btns[i].setAttribute('aria-label', MapPanelData.getPage(pageId).tabLabel + (author && hidden ? '（当前方案隐藏，仍可编辑）' : ''));
            }
        }
    }

    function emptyTaskBadge() {
        return {
            byPage: {}, byFilter: {}, byHotspot: {}, byStageHotspot: {}, byDeliveryHotspot: {},
            names: {}, recipientIds: {}, pageKinds: {}, filterKinds: {}
        };
    }

    // 按可达地点聚合。地图没有逐关的可见性判定，具体关名留给选关页。
    function rebuildTaskBadgeLookup() {
        var result = emptyTaskBadge();
        function record(id, kind, marker) {
            if (!id || !_enabledLookup[id] || !hotspotIsVisible(id)) return;
            var pageId = MapPanelData.findHotspotPageId(id);
            if (!pageId || !pageHasAnyEnabled(pageId) || (marker && marker.pageId && marker.pageId !== pageId)) return;
            var page = MapPanelData.getPage(pageId);
            if (kind === DELIVERY) {
                result.byDeliveryHotspot[id] = true;
                // 只有可见头像与宿主下发的交付位置匹配时才点名，不从任务或美术表猜人名。
                var recipient = marker.placementId && (page.staticAvatars || []).concat(page.dynamicAvatars || []).find(function(slot) {
                    return slot.hotspotId === id && slot.placementId === marker.placementId &&
                        _avatarVisibility[slot.id] === true && _avatarAssetUrls[slot.id];
                });
                if (recipient) result.recipientIds[recipient.id] = true;
                if (recipient && marker.npcName) {
                    var names = result.names[id] || (result.names[id] = []);
                    if (names.indexOf(marker.npcName) < 0) names.push(marker.npcName);
                }
            } else result.byStageHotspot[id] = true;
            var fresh = !result.byHotspot[id];
            result.byHotspot[id] = true;
            if (fresh) result.byPage[pageId] = (result.byPage[pageId] || 0) + 1;
            result.pageKinds[pageId] = (result.pageKinds[pageId] || 0) | kind;
            var counts = result.byFilter[pageId] || (result.byFilter[pageId] = {});
            var kinds = result.filterKinds[pageId] || (result.filterKinds[pageId] = {});
            (page.filters || []).forEach(function(f) {
                if (!f.hotspotIds || f.hotspotIds.indexOf(id) < 0) return;
                if (fresh) counts[f.id] = (counts[f.id] || 0) + 1;
                kinds[f.id] = (kinds[f.id] || 0) | kind;
            });
        }
        _snapshotMarkers.forEach(function(marker) {
            if (marker && marker.kind === 'taskNpc') record(marker.hotspotId, DELIVERY, marker);
        });
        if (_snapshotTaskStageNames.length) {
            var index = getStageTaskFrameIndex(), seen = Object.create(null);
            _snapshotTaskStageNames.forEach(function(name) {
                if (!Array.isArray(index[name])) return;
                index[name].forEach(function(frame) {
                    if (seen[frame]) return;
                    seen[frame] = true;
                    // 锁定的直连入口不可回落到共享同一选关页的外交别名。
                    resolveHotspotsForStageFrame(frame).forEach(function(target) {
                        record(target.hotspotId, STAGE);
                    });
                });
            });
        }
        _taskBadge = result;
    }

    function deliveryText(id, full) {
        if (!_taskBadge.byDeliveryHotspot[id]) return '';
        var names = _taskBadge.names[id] || [];
        if (!names.length) return '可交任务';
        return '找 ' + (full ? names.join('、') : names[0] + (names.length > 1 ? ' 等人' : '')) + ' 交任务';
    }

    function roomDescription(hotspot) {
        var id = hotspot.id;
        return [hotspot.label, _currentHotspotId === id ? '当前位置' : '',
            deliveryText(id, true), _taskBadge.byStageHotspot[id] ? '可前往选关查看待战目标' : '']
            .filter(Boolean).join('，');
    }

    function syncTaskKinds(btn, count, kinds, caption) {
        btn.classList.toggle('has-quest', count > 0);
        btn.classList.toggle('has-delivery', !!(kinds & DELIVERY));
        btn.classList.toggle('has-stage', !!(kinds & STAGE));
        if (count) caption += '，任务地点 ' + count + ' 处' +
            (kinds & DELIVERY ? '，可交任务' : '') + (kinds & STAGE ? '，选关待战' : '');
        btn.setAttribute('aria-label', caption);
    }

    function filterCaption(filter) {
        if (filter.id === 'all') return '全景';
        if (filter.id === 'hierarchy') return '层级对照';
        return filter.label;
    }

    // 数字 badge 渲染：1-9 显数字，>=10 显 "9+"（避免撑爆按钮）
    function formatBadgeCount(n) {
        if (!n || n <= 0) return '';
        if (n >= 10) return '9+';
        return String(n);
    }

    function badgeContent(count, kinds) {
        if (!count) return '';
        return (kinds & DELIVERY ? deliveryIcon : '') + (kinds & STAGE ? stageIcon : '') +
            '<span>' + formatBadgeCount(count) + '</span>';
    }

    // 同步顶部页签的动作与地点数。
    // 由 buildPageTabs 创建静态 span，applySnapshot/applyPage 刷新内容。
    function syncPageTabBadges() {
        if (!_pageTabsEl) return;
        var btns = _pageTabsEl.querySelectorAll('.map-page-tab');
        for (var i = 0; i < btns.length; i++) {
            var pageId = btns[i].getAttribute('data-page-id');
            var n = (_taskBadge.byPage[pageId]) || 0;
            var kinds = _taskBadge.pageKinds[pageId];
            var badge = btns[i].querySelector('.map-page-tab-badge');
            var caption = MapPanelData.getPage(pageId).tabLabel;
            if (showHiddenForAuthor() && !pageHasAnyEnabled(pageId)) caption += '（当前方案隐藏，仍可编辑）';
            syncTaskKinds(btns[i], n, kinds, caption);
            if (badge) {
                badge.innerHTML = badgeContent(n, kinds);
                badge.style.display = n ? '' : 'none';
            }
        }
    }

    // 返回首个 live page id；找不到则 fallback 到 page order 的第一个（base 兜底）
    function resolveFirstLivePageId() {
        var order = MapPanelData.getPageOrder();
        for (var i = 0; i < order.length; i++) {
            if (pageHasAnyEnabled(order[i])) return order[i];
        }
        return order[0] || '';
    }

    function updatePageSummary() {
        if (!_activePage) {
            _pageSummaryEl.textContent = '';
            return;
        }

        var hotspots = getVisibleHotspots(_activePage);
        var enabledCount = 0;
        for (var i = 0; i < hotspots.length; i++) {
            if (_enabledLookup[hotspots[i].id]) enabledCount++;
        }

        var activeFilter = getActiveFilter(_activePage);
        var prefix = activeFilter ? (filterCaption(activeFilter) + ' · ') : '';
        _pageSummaryEl.textContent = hotspots.length
            ? (prefix + '可用 ' + enabledCount + ' / ' + hotspots.length)
            : (prefix + '无场景');
    }

    function createEmptyCoordinateReadout() {
        return {
            active: false,
            pageX: null,
            pageY: null,
            hotspotId: '',
            hotspotLabel: '',
            relX: null,
            relY: null
        };
    }

    function coordinateValue(value) {
        return (typeof value === 'number' && isFinite(value)) ? roundLayoutValue(value).toFixed(1) : '--';
    }

    function coordinatePair(x, y) {
        return coordinateValue(x) + ',' + coordinateValue(y);
    }

    function cloneCoordinateReadout(state) {
        state = state || createEmptyCoordinateReadout();
        return {
            active: !!state.active,
            pageX: state.pageX,
            pageY: state.pageY,
            hotspotId: state.hotspotId || '',
            hotspotLabel: state.hotspotLabel || '',
            relX: state.relX,
            relY: state.relY
        };
    }

    function setCoordinateAttr(name, value) {
        if (!_coordinateReadoutEl) return;
        if (value === null || value === undefined || value === '') {
            _coordinateReadoutEl.removeAttribute(name);
        } else {
            _coordinateReadoutEl.setAttribute(name, String(value));
        }
    }

    function applyCoordinateReadout(state) {
        if (!_coordinateReadoutEl) return;

        _lastCoordinateReadout = state || createEmptyCoordinateReadout();
        if (!_lastCoordinateReadout.active) {
            _coordinateReadoutEl.textContent = '绝对 --,-- | 区块 -- | 相对 --,--';
            _coordinateReadoutEl.classList.add('is-empty');
            setCoordinateAttr('data-page-x', '');
            setCoordinateAttr('data-page-y', '');
            setCoordinateAttr('data-hotspot-id', '');
            setCoordinateAttr('data-rel-x', '');
            setCoordinateAttr('data-rel-y', '');
            return;
        }

        _coordinateReadoutEl.classList.remove('is-empty');
        _coordinateReadoutEl.textContent =
            '绝对 ' + coordinatePair(_lastCoordinateReadout.pageX, _lastCoordinateReadout.pageY) +
            ' | 区块 ' + (_lastCoordinateReadout.hotspotId || '--') +
            ' | 相对 ' + coordinatePair(_lastCoordinateReadout.relX, _lastCoordinateReadout.relY);
        setCoordinateAttr('data-page-x', coordinateValue(_lastCoordinateReadout.pageX));
        setCoordinateAttr('data-page-y', coordinateValue(_lastCoordinateReadout.pageY));
        setCoordinateAttr('data-hotspot-id', _lastCoordinateReadout.hotspotId || '');
        setCoordinateAttr('data-rel-x', _lastCoordinateReadout.hotspotId ? coordinateValue(_lastCoordinateReadout.relX) : '');
        setCoordinateAttr('data-rel-y', _lastCoordinateReadout.hotspotId ? coordinateValue(_lastCoordinateReadout.relY) : '');
    }

    function cancelCoordinateReadoutFrame() {
        if (!_coordinateRaf) return;
        if (typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(_coordinateRaf);
        } else {
            clearTimeout(_coordinateRaf);
        }
        _coordinateRaf = 0;
    }

    function clearPendingCoordinateReadout() {
        _pendingCoordinatePointer = null;
        cancelCoordinateReadoutFrame();
    }

    function resetCoordinateReadout() {
        clearPendingCoordinateReadout();
        applyCoordinateReadout(createEmptyCoordinateReadout());
    }

    function clientToMapPagePoint(clientX, clientY) {
        var frame = _contentFitEl || _hitcaptureEl || _stageEl;
        var rect;
        if (!_activePage || !frame) return null;
        rect = frame.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return {
            x: roundLayoutValue((clientX - rect.left) / rect.width * _activePage.width),
            y: roundLayoutValue((clientY - rect.top) / rect.height * _activePage.height)
        };
    }

    function pointInsideRect(point, rect) {
        return !!(point && rect
            && point.x >= rect.x
            && point.x <= rect.x + rect.w
            && point.y >= rect.y
            && point.y <= rect.y + rect.h);
    }

    function findCoordinateHittestHotspot(point) {
        if (typeof MapHittestEngine === 'undefined' || !MapHittestEngine || !_activeHitmapKey || !point) return null;
        if (typeof MapHittestEngine.query !== 'function') return null;

        var result = MapHittestEngine.query(_activeHitmapKey, point.x, point.y);
        var ids = result && result.hotspotIds ? result.hotspotIds : [];
        var visibleLookup = buildVisibleLookup(_activePage);
        var hotspot;
        for (var i = 0; i < ids.length; i += 1) {
            if (visibleLookup && !visibleLookup[ids[i]]) continue;
            if (!_enabledLookup[ids[i]]) continue;
            hotspot = findHotspotById(_activePage, ids[i]);
            if (hotspot && hotspot.rect) return hotspot;
        }
        return null;
    }

    // 坐标读条专用 fallback：当像素命中失败时按 hotspot rect 兜底。
    // 注意：选择策略为"面积最小"，可能与实际点击的 z-order 不一致（MapHittestEngine
    // 按 sceneVisuals 绘制顺序后画覆盖前画）。本函数仅用于开发定位读条，不进入导航路径。
    function findCoordinateRectHotspot(point) {
        var hotspots = getVisibleHotspots(_activePage);
        var best = null;
        var bestArea = Infinity;
        var hotspot;
        var area;
        for (var i = 0; i < hotspots.length; i += 1) {
            hotspot = hotspots[i];
            if (!hotspot || !hotspot.rect || !_enabledLookup[hotspot.id]) continue;
            if (!pointInsideRect(point, hotspot.rect)) continue;
            area = hotspot.rect.w * hotspot.rect.h;
            if (area < bestArea) {
                best = hotspot;
                bestArea = area;
            }
        }
        return best;
    }

    function resolveCoordinateHotspot(point) {
        return findCoordinateHittestHotspot(point) || findCoordinateRectHotspot(point);
    }

    function updateCoordinateReadoutFromClient(clientX, clientY) {
        var point = clientToMapPagePoint(clientX, clientY);
        var hotspot;
        var state;
        if (!point) {
            resetCoordinateReadout();
            return;
        }

        hotspot = resolveCoordinateHotspot(point);
        state = {
            active: true,
            pageX: point.x,
            pageY: point.y,
            hotspotId: hotspot ? hotspot.id : '',
            hotspotLabel: hotspot ? hotspot.label || '' : '',
            relX: hotspot ? roundLayoutValue(point.x - hotspot.rect.x) : null,
            relY: hotspot ? roundLayoutValue(point.y - hotspot.rect.y) : null
        };
        applyCoordinateReadout(state);
    }

    function flushCoordinateReadoutFromPointer() {
        var pending = _pendingCoordinatePointer;
        _coordinateRaf = 0;
        _pendingCoordinatePointer = null;
        if (!pending) return;
        updateCoordinateReadoutFromClient(pending.clientX, pending.clientY);
    }

    function flushPendingCoordinateReadoutForDebug() {
        cancelCoordinateReadoutFrame();
        flushCoordinateReadoutFromPointer();
    }

    function scheduleCoordinateReadoutFromPointer(event) {
        _pendingCoordinatePointer = {
            clientX: event.clientX,
            clientY: event.clientY
        };
        if (_coordinateRaf) return;
        if (typeof requestAnimationFrame === 'function') {
            _coordinateRaf = requestAnimationFrame(flushCoordinateReadoutFromPointer);
        } else {
            _coordinateRaf = setTimeout(flushCoordinateReadoutFromPointer, 16);
        }
    }

    function renderSceneVisuals() {
        syncCanvasStage();
    }

    function getVisibleSceneVisuals(page) {
        if (!page) return [];
        var activeFilter = getActiveFilter(page);
        return projectSceneVisuals(page, MapPanelData.getVisibleSceneVisuals(page.id, activeFilter ? activeFilter.id : ''));
    }
    function projectSceneVisuals(page, visuals) {
        if (_snapshotVersion < 4) return visuals;
        var visible = _visualVisibility[page.id] || {}, assets = _visualAssetUrls[page.id] || {};
        var author = showHiddenForAuthor();
        return visuals.filter(function(v) { return author || visible[v.id] === true; }).map(function(v) {
            return Object.assign({}, v, { assetUrl: assets[v.id] || (author ? v.assetUrl : '') });
        });
    }

    function syncSceneNodeStates() {
        syncCanvasStage();
    }

    function requestSnapshot(cmd) {
        hideError();
        setLoading(true);

        var reqId = 'map-' + (++_reqSeq);
        _snapshotRequestId = reqId;
        var preparing = !_activePage && MapPanelData.prepareRenderAssets && MapPanelData.prepareRenderAssets();
        var currentSession = _session;
        var returnTokenAtRead = _returnPendingToken;
        _pendingReq[reqId] = function(resp) {
            delete _pendingReq[reqId];
            if (currentSession !== _session || _snapshotRequestId !== reqId || !Panels.isOpen() || Panels.getActive() !== 'map') return;
            // 撤退提交前发出的旧读取不能覆盖随后建立的待返回状态。
            if (!_returnPendingToken || returnTokenAtRead === _returnPendingToken) {
                _returnBusy = false;
                if (applyReturnBaseState(resp.returnBase)) return;
            }
            syncNavigationLockNotice();
            if (!resp.success) {
                showError(resp.error || 'unknown_error');
                return;
            }

            // 首次打开与清单并行。若本地快照先返回，短暂等待清单，避免误入整页旧算法。
            // 加载异常或慢盘仍可使用原图。重入和过期响应不能越过会话/请求边界。
            var finished = false;
            var fallback;
            function present() {
                if (finished) return;
                finished = true;
                if (fallback) clearTimeout(fallback);
                if (currentSession !== _session || _snapshotRequestId !== reqId || _closing ||
                        !Panels.isOpen() || Panels.getActive() !== 'map') return;
                setLoading(false);
                applySnapshot(resp.snapshot || {});
                if (!_snapshotAnnounced) {
                    _snapshotAnnounced = true;
                    var A = typeof window !== 'undefined' ? window.BootstrapAudio : null;
                    if (A && typeof A.cue === 'function') A.cue('ready');
                }
            }
            if (preparing && !_activePage) {
                fallback = setTimeout(present, 100);
                preparing.then(present, present);
            } else present();
        };

        var request = {type:'panel', panel:'map', cmd:cmd, callId:reqId, panelInstanceId:_panelInstanceId};
        try {
            if (Bridge.send(request) === false && _pendingReq[reqId]) _pendingReq[reqId]({success:false, error:'disconnected'});
        } catch (sendError) {
            if (_pendingReq[reqId]) _pendingReq[reqId]({success:false, error:'disconnected'});
        }
    }

    // 导航锁定一击 (第二节): 在热点中心生成一次性 reticle 覆层 (~350ms),
    // 只动 transform/opacity, 不阻塞导航; animationend 后自移除。
    // reduced-motion / perf-low 直接不生成 (CSS 侧另有 display:none 双保险)。
    function spawnNavStrike(hotspot) {
        if (!_contentFitEl || !_activePage || !hotspot || !hotspot.rect) return;
        if (_reduceMotionMql && _reduceMotionMql.matches) return;
        if (isLowEffectsMode()) return;
        var el = document.createElement('div');
        el.className = 'map-nav-strike';
        el.setAttribute('aria-hidden', 'true');
        el.style.left = toPercent(hotspot.rect.x + hotspot.rect.w / 2, _activePage.width);
        el.style.top = toPercent(hotspot.rect.y + hotspot.rect.h / 2, _activePage.height);
        el.addEventListener('animationend', function() {
            if (el.parentNode) el.parentNode.removeChild(el);
        });
        _contentFitEl.appendChild(el);
    }

    function requestNavigate(hotspot) {
        if (!_activePage || _closing) return;

        if (_navigationLocked) {
            pushNavigationLockedReason();
            return;
        }

        if (!_enabledLookup[hotspot.id]) {
            // hotspot 按钮本身带 data-audio-cue='illegal'，overlay click 代理已播一次 cue，此处只补 toast
            pushLockedReason(hotspot.id);
            return;
        }

        if (_busyLookup[hotspot.id]) return;

        spawnNavStrike(hotspot);
        // hotspot 按钮本身带 data-audio-cue='navigate'，overlay click 代理已播一次 cue
        var reqId = 'map-nav-' + (++_reqSeq);
        var currentSession = _session;
        var navTimeout = setTimeout(function() {
            if (!_pendingReq[reqId]) return;
            delete _pendingReq[reqId];
            if (currentSession !== _session) return;
            setHotspotBusy(hotspot.id, false);
            if (typeof Toast !== 'undefined' && Toast) {
                Toast.add(normalizeError('timeout'), 'error', { code: 'timeout', domain: 'map' });
            }
        }, 10000);
        _pendingReq[reqId] = function(resp) {
            clearTimeout(navTimeout);
            delete _pendingReq[reqId];
            if (currentSession !== _session) return;

            if (!resp.success) {
                if (typeof Toast !== 'undefined') {
                    Toast.add(normalizeError(resp.error), 'error', { code: resp.error, domain: 'map' });
                }
                setHotspotBusy(hotspot.id, false);
                return;
            }

            if (resp.closePanel) {
                finishClose(true);
                return;
            }

            setHotspotBusy(hotspot.id, false);
        };

        setHotspotBusy(hotspot.id, true);
        if (Bridge.send({
            type: 'panel',
            panel: 'map',
            cmd: 'navigate',
            callId: reqId,
            targetId: hotspot.id,
            targetType: 'scene'
        }) === false) {
            clearTimeout(navTimeout);
            delete _pendingReq[reqId];
            setHotspotBusy(hotspot.id, false);
            if (typeof Toast !== 'undefined' && Toast) {
                Toast.add(normalizeError('disconnected'), 'error', { code: 'disconnected', domain: 'map' });
            }
        }
    }

    function requestOpenStageSelect(hotspot, event) {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        if (!_activePage || _closing || !hotspot) return;

        if (_navigationLocked) {
            pushNavigationLockedReason();
            return;
        }

        var entry = resolveStageSelectEntryForHotspot(hotspot);
        if (!entry) {
            if (typeof Toast !== 'undefined' && Toast) Toast.add('该区域没有对应的选关入口。', 'warning');
            return;
        }
        if (!_enabledLookup[hotspot.id]) {
            pushLockedReason(hotspot.id);
            return;
        }
        if (_stageSelectBusyHotspotId) return;

        if (typeof Bridge === 'undefined' || !Bridge || typeof Bridge.send !== 'function') {
            if (typeof Toast !== 'undefined' && Toast) Toast.add('选关面板暂不可用。', 'error');
            return;
        }

        var reqId = 'map-stage-select-' + (++_reqSeq);
        var currentSession = _session;
        var returnFrameLabel = resolveStageSelectReturnFrameLabel();
        var timeoutHandle = setTimeout(function() {
            if (!_pendingReq[reqId]) return;
            delete _pendingReq[reqId];
            if (currentSession !== _session) return;
            if (_stageSelectBusyHotspotId === hotspot.id) {
                _stageSelectBusyHotspotId = '';
                syncHotspotStates();
            }
            if (typeof Toast !== 'undefined' && Toast) {
                Toast.add('打开选关超时，请重试。', 'error', { code: 'timeout', domain: 'map' });
            }
        }, 5000);
        _pendingReq[reqId] = function(resp) {
            clearTimeout(timeoutHandle);
            delete _pendingReq[reqId];
            if (currentSession !== _session) return;

            _stageSelectBusyHotspotId = '';
            syncHotspotStates();
            if (!resp.success) {
                if (typeof Toast !== 'undefined' && Toast) {
                    Toast.add('打开选关失败：' + normalizeError(resp.error), 'error', { code: resp.error, domain: 'map' });
                }
            }
        };

        _stageSelectBusyHotspotId = hotspot.id;
        syncHotspotStates();
        Bridge.send({
            type: 'panel',
            panel: 'map',
            cmd: 'open_stage_select',
            callId: reqId,
            targetId: hotspot.id,
            targetSceneName: getHotspotSceneName(hotspot),
            frameLabel: entry.frameLabel,
            returnFrameLabel: returnFrameLabel,
            source: 'map_panel'
        });
    }

    function requestClose() {
        if (_returnBusy) return;
        finishClose(true);
    }

    function applyReturnBaseState(state) {
        if (!state || typeof state.available !== 'boolean' || typeof state.token !== 'string'
                || typeof state.acceptedToken !== 'string' || typeof state.mode !== 'string') return false;
        if (_returnPendingToken && state.acceptedToken === _returnPendingToken) {
            finishClose(true);
            return true;
        }
        _returnBaseState = state;
        _returnPendingToken = '';
        return false;
    }

    function requestReturnBase() {
        if (_returnBusy || _closing || _authoringEnabled || !_panelInstanceId) return;
        if (_returnPendingToken) {
            _returnBusy = true;
            syncNavigationLockNotice();
            requestSnapshot('refresh');
            return;
        }
        if (!_returnBaseState || _returnBaseState.available !== true) return;
        var currentSession = _session;
        var reqId = 'map-return-' + (++_reqSeq);
        _returnPendingToken = _returnBaseState.token;
        _returnBusy = true;
        syncNavigationLockNotice();
        _pendingReq[reqId] = function(resp) {
            delete _pendingReq[reqId];
            if (currentSession !== _session || !Panels.isOpen() || Panels.getActive() !== 'map'
                    || (resp.panelInstanceId && resp.panelInstanceId !== _panelInstanceId)) return;
            _returnBusy = false;
            if (resp.success === true && resp.closePanel === true) { finishClose(true); return; }
            if (applyReturnBaseState(resp.returnBase)) return;
            if (typeof Toast !== 'undefined' && Toast) Toast.add(normalizeError(resp.error || 'outcome_unknown'), 'error', { code: resp.error || 'outcome_unknown', domain: 'map' });
            syncNavigationLockNotice();
            // 超时只补一次只读查询；没有权威结果时保留查询入口，不自动重发撤退。
            if (_returnPendingToken) requestSnapshot('refresh');
        };
        try {
            if (Bridge.send({type:'panel', panel:'map', cmd:'return_base', callId:reqId,
                    panelInstanceId:_panelInstanceId, v:1, token:_returnPendingToken}) === false) {
                delete _pendingReq[reqId];
                _returnBusy = false;
                _returnPendingToken = '';
                syncNavigationLockNotice();
                if (typeof Toast !== 'undefined' && Toast) Toast.add(normalizeError('disconnected'), 'error', { code: 'disconnected', domain: 'map' });
            }
        } catch (sendError) {
            if (_pendingReq[reqId]) _pendingReq[reqId]({success:false, error:'outcome_unknown'});
        }
    }

    function pushNavigationLockedReason() {
        if (typeof Toast === 'undefined' || !Toast) return;
        Toast.add(getNavigationLockMessage(), 'warning', {silent:true});
    }

    function getNavigationLockMessage() {
        if (_returnBusy) return '正在处理返回，请稍候。';
        if (_returnPendingToken) return '返回结果尚待核对，请查询状态；也可以关闭地图。';
        if (_returnBaseState) {
            switch (_returnBaseState.mode) {
                case 'retreat': return '本次关卡尚未通关。撤退保留已获得的物资，不获得本关通关奖励。';
                case 'victory': return '本关已通关。返回后完成结算即可前往其他地点；结算奖励会安全保留。';
                case 'return': return '可以结束本次关卡并返回；重伤角色按原有流程返回医务室。';
                case 'retry_return': return '本次结算已保存，可以继续完成返回。';
                case 'entering': return '正在进入关卡，请等待入场完成。';
                case 'returning': return '正在返回，请等待场景切换完成。';
                case 'settlement_pending':
                    switch (_returnBaseState.settlementDetail) {
                        case 'save_unknown': return '上一关结算的保存结果尚未确认，请关闭地图并等待核对。';
                        case 'save_failed': return '上一关结算保存失败，请关闭地图，重试结算保存。';
                        case 'restore_failed': return '上一关结算记录未能恢复，请保留存档并导出诊断包反馈。';
                        case 'claimable': return '上一关结算仍待处理，请关闭地图，继续结算。';
                        default: return '上一关结算尚未完成，请关闭地图查看结算状态；若仍无响应，请导出诊断包反馈。';
                    }
            }
        }
        if (_navigationLockReason === 'stage_start_pending') {
            return '正在进入关卡，请勿重复操作。';
        }
        if (_navigationLockReason === 'battle_map' || _navigationLockReason === 'stage_run_active') {
            return '当前仍在战斗关卡，请先使用“返回基地”。';
        }
        return '上一关结算尚未完成，请先完成返回基地并查看结算状态。';
    }

    function syncNavigationLockNotice() {
        if (!_navigationLockNoticeEl) return;
        var show = _navigationLocked || _returnBusy || !!_returnPendingToken
            || (_returnBaseState && _returnBaseState.mode !== 'none');
        _navigationLockNoticeEl.hidden = !show;
        _navigationLockTextEl.textContent = show ? getNavigationLockMessage() : '';
        var available = !!(_returnBaseState && _returnBaseState.available && _panelInstanceId && !_authoringEnabled);
        _returnBaseButtonEl.hidden = !(available || _returnPendingToken);
        _returnBaseButtonEl.disabled = _returnBusy;
        _returnBaseButtonEl.textContent = _returnBusy ? '正在返回…' : _returnPendingToken ? '核对返回状态'
            : _returnBaseState && _returnBaseState.mode === 'retreat' ? '撤退并返回'
            : _returnBaseState && _returnBaseState.mode === 'victory' ? '返回并结算' : '返回基地';
        _el.querySelector('.map-panel-close-btn').disabled = _returnBusy;
    }

    function finishClose(notifyHost) {
        if (_closing) return;
        var closingInstanceId = _panelInstanceId;
        _returnBaseState = null;
        _returnBusy = false;
        _returnPendingToken = '';
        _closing = true;
        _pendingReq = {};
        _enabledLookup = {};
        _hotspotStateLookup = {};
        _unlockFlags = {};
        _pageFilterState = {};
        _dynamicAvatarState = {};
        _avatarVisibility = {};
        _snapshotTaskChains = {};
        _snapshotInfrastructure = {};
        _taskBadge = emptyTaskBadge();
        _snapshotVersion = 2;
        _navigationLocked = false;
        _navigationLockReason = '';
        if (_el) _el.classList.remove('is-navigation-locked');
        syncNavigationLockNotice();
        _snapshotMarkers = [];
        _snapshotTaskStageNames = [];
        _snapshotTips = [];
        _currentHotspotId = '';
        _hoverHotspotId = '';
        _busyLookup = {};
        _stageSelectBusyHotspotId = '';
        resetCoordinateReadout();
        resetCanvasRenderCache();
        // cancel cue 由调用方负责: DOM click 走 overlay click 代理, Esc/backdrop 走 onRequestClose
        // navigate 成功直闭(resp.closePanel)不播 cancel, transition cue 已足够表达
        resetContentFit();
        Panels.close();
        if (notifyHost) {
            Bridge.send({ type: 'panel', panel: 'map', cmd: 'close', panelInstanceId:closingInstanceId });
        }
        _closing = false;
    }

    function applySnapshot(snapshot) {
        if (typeof MapDefinitionData !== 'undefined' && MapDefinitionData.version >= 2 && snapshot.version !== 4) {
            showError('地图内容与运行时版本不一致，请重启游戏。'); return;
        }
        var enabledIds = snapshot.enabledHotspotIds || [];
        _unlockFlags = MapPanelData.normalizeUnlockFlags(snapshot.unlocks || {});
        _hotspotStateLookup = snapshot.version === 4 ? {} : MapPanelData.buildHotspotStates(_unlockFlags);
        _enabledLookup = {};
        _dynamicAvatarState = snapshot.dynamicAvatarState || {};
        _snapshotMarkers = snapshot.markers || [];
        _snapshotTaskStageNames = Array.isArray(snapshot.activeTaskStageNames) ? snapshot.activeTaskStageNames.slice() : [];
        _snapshotTips = snapshot.tips || [];
        _currentHotspotId = snapshot.currentHotspotId || resolveCurrentHotspotId(_snapshotMarkers) || '';
        _currentLocationId = snapshot.currentLocationId || '';
        _pageStateLookup = snapshot.pageStates || {};
        _visualVisibility = snapshot.visualVisibility || {};
        _avatarAssetUrls = snapshot.avatarAssetUrls || {};
        _visualAssetUrls = snapshot.visualAssetUrls || {};
        resetCanvasRenderCache();
        // v3 字段：v2 snapshot 没有这些 key，缺 = 默认可见（保留向后兼容）
        _snapshotVersion = Number(snapshot.version) || 2;
        _navigationLocked = snapshot.navigationLocked === true;
        _navigationLockReason = _navigationLocked
            ? String(snapshot.navigationLockReason || 'pending_stage_settlement') : '';
        if (_el) _el.classList.toggle('is-navigation-locked', _navigationLocked);
        syncNavigationLockNotice();
        _avatarVisibility = (_snapshotVersion >= 3 && snapshot.avatarVisibility) ? snapshot.avatarVisibility : {};
        _snapshotTaskChains = (_snapshotVersion >= 3 && snapshot.taskChains) ? snapshot.taskChains : {};
        _snapshotInfrastructure = (_snapshotVersion >= 3 && snapshot.infrastructure) ? snapshot.infrastructure : {};

        if (snapshot.hotspotStates) {
            mergeHotspotStates(snapshot.hotspotStates);
        }

        for (var i = 0; i < enabledIds.length; i++) {
            _enabledLookup[enabledIds[i]] = true;
        }

        if (snapshot.hotspotStates) {
            rebuildEnabledLookupFromStates();
        } else if (!enabledIds.length) {
            rebuildEnabledLookupFromStates(true);
        }

        // _enabledLookup 已就绪 → 同步 tab 可见性（整页全锁则 display:none）
        syncPageTabVisibility();
        // _enabledLookup 已就绪 → 重建任务地点 lookup（locked hotspot 自然被过滤掉，剧透防护）
        rebuildTaskBadgeLookup();
        syncPageTabBadges();

        var requestedPageId = _requestedInitialPageId;
        _requestedInitialPageId = '';
        var targetPageId = requestedPageId || snapshot.defaultPageId || resolvePageIdForHotspot(_currentHotspotId) || (_activePage ? _activePage.id : '');
        // 目标页若全锁 → 回落到首个 live page（避免打开后看到空页）
        if (targetPageId && !pageHasAnyEnabled(targetPageId) && !_authoringEnabled) {
            targetPageId = resolveFirstLivePageId();
        }
        if (targetPageId) {
            _el.classList.remove('is-awaiting-snapshot');
            applyPage(targetPageId);
            return;
        }

        renderAvatars();
        renderHotspots();
        renderFeedback();
        renderFilterButtons();
        updatePageSummary();
        scheduleLayoutSync();
        scheduleSettledLayoutSync();
    }

    function renderHotspots() {
        if (!_activePage) return;

        var hotspots = getVisibleHotspots(_activePage);
        _hotspotLayer.innerHTML = '';

        for (var i = 0; i < hotspots.length; i++) {
            var hotspot = hotspots[i];
            var rect = hotspot.rect;
            var hotspotState = getHotspotState(hotspot.id);
            var enabled = !!hotspotState.enabled;
            // 锁定 hotspot 整体不渲染（剧透防护）。彻底不可见 + 不可点；
            // 解锁原因通过 group 级 filter 按钮自身在解锁前的隐藏来表达。
            if (!hotspotIsVisible(hotspot.id)) continue;
            var btn = document.createElement('button');

            btn.className = 'map-hotspot' + (_currentHotspotId === hotspot.id ? ' is-current' : '');
            btn.type = 'button';
            btn.setAttribute('data-hotspot-id', hotspot.id);
            btn.setAttribute('data-audio-cue', enabled ? 'navigate' : 'illegal');
            btn.style.left = toPercent(rect.x, _activePage.width);
            btn.style.top = toPercent(rect.y, _activePage.height);
            btn.style.width = toPercent(rect.w, _activePage.width);
            btn.style.height = toPercent(rect.h, _activePage.height);
            btn.setAttribute('aria-disabled', enabled ? 'false' : 'true');
            btn.setAttribute('aria-label', roomDescription(hotspot) + (enabled ? '' : '，尚未开放：' + hotspotState.lockedReason));
            // Phase 2: .map-hotspot-sheen span 删除; 视觉装饰已迁 .map-scene-visual / .map-avatar.

            attachHotspotHandler(btn, hotspot);
            _hotspotLayer.appendChild(btn);
        }

        renderHotspotLabels();
        syncHotspotStates();
    }

    function attachHotspotHandler(btn, hotspot) {
        // 鼠标命中已迁移到 .map-hotspot-hitcapture (像素级 alpha 命中);
        // 按钮本身 pointer-events:none. 这里只保留键盘 a11y 路径:
        // - click: 键盘 focus + Enter 时浏览器仍派发 click 事件 (不依赖 pointer-events)
        // - focus/blur: Tab 键盘焦点 → 等价于 hover, 让 label 卡片浮起
        btn.addEventListener('click', function() {
            requestNavigate(hotspot);
        });
        btn.addEventListener('focus', function() {
            setHotspotHover(hotspot.id, true);
        });
        // 浮层按钮与房间在不同的 DOM 层。Tab 仍按房间 → 选关 → 下一房间行进。
        btn.addEventListener('keydown', function(e) {
            if (e.key !== 'Tab' || e.shiftKey || e.defaultPrevented) return;
            var action = _hotspotLabelLayer.querySelector('.map-hotspot-stage-select-btn[data-hotspot-id="' + hotspot.id + '"]');
            if (!action || action.disabled) return;
            e.preventDefault();
            action.focus({preventScroll:true});
        });
        btn.addEventListener('blur', function(e) {
            if (e.relatedTarget && e.relatedTarget.classList.contains('map-hotspot-stage-select-btn') &&
                    e.relatedTarget.getAttribute('data-hotspot-id') === hotspot.id) return;
            setHotspotHover(hotspot.id, false);
        });
    }

    function renderFilterButtons() {
        if (!_activePage || !_railEl) return;

        var filters = getPageFilters(_activePage);
        var activeFilter = getActiveFilter(_activePage);
        _railEl.innerHTML = '';

        // rail 按 filter 原 buttonRect.y 升序排列 (数据契约里保存的垂直视觉顺序)
        var ordered = filters.slice().sort(function(a, b) {
            var ay = a.buttonRect ? a.buttonRect.y : 9999;
            var by = b.buttonRect ? b.buttonRect.y : 9999;
            return ay - by;
        });

        for (var i = 0; i < ordered.length; i++) {
            var filter = ordered[i];
            var enabledCount = countEnabledIds(filter.hotspotIds || []);
            var filterMeta = getFilterMeta(_activePage.id, filter.id);
            var isLocked = !!(filterMeta && !_unlockFlags[filterMeta.unlockGroup]);
            // 锁定的 group-mapped filter 整个按钮不渲染（剧透防护）；
            // meta filter（all/hierarchy）和无 group 关联的 filter 保留。
            if (_snapshotVersion >= 4) {
                isLocked = false;
                if (!showHiddenForAuthor() && filter.id !== 'all' && filter.id !== 'hierarchy' && (filter.hotspotIds || []).length && !(filter.hotspotIds || []).some(hotspotIsVisible)) continue;
            } else if (isLocked) continue;
            var btn = document.createElement('button');
            btn.className = 'map-filter-hotspot';
            btn.type = 'button';
            btn.setAttribute('data-filter-id', filter.id);
            btn.setAttribute('data-audio-cue', isLocked ? 'illegal' : 'select');
            btn.setAttribute('aria-label', buildFilterTitle(filter, enabledCount, filterMeta, isLocked));
            btn.style.setProperty('--stagger', String(Math.min(i, 6)));
            btn.classList.toggle('is-active', !!activeFilter && activeFilter.id === filter.id);
            btn.classList.toggle('is-empty', enabledCount === 0);
            btn.classList.toggle('is-locked', isLocked);
            var authorHidden = showHiddenForAuthor() && (filter.hotspotIds || []).length > 0 && !(filter.hotspotIds || []).some(function(id) { return getHotspotState(id).visible === true; });
            btn.classList.toggle('is-authoring-hidden', authorHidden);
            if (authorHidden) btn.setAttribute('aria-label', buildFilterTitle(filter, enabledCount, filterMeta, isLocked) + '（当前方案隐藏，仍可编辑）');
            // 全景与层级对照是视图切换，不重复展示整页目标。
            var questCount = !isMetaFilterId(filter.id) && (_taskBadge.byFilter[_activePage.id] || {})[filter.id] || 0;
            var kinds = questCount && (_taskBadge.filterKinds[_activePage.id] || {})[filter.id];
            var questBadgeHtml = questCount > 0
                ? '<span class="map-filter-hotspot-badge" aria-hidden="true">' + badgeContent(questCount, kinds) + '</span>'
                : '';
            syncTaskKinds(btn, questCount, kinds, btn.getAttribute('aria-label'));
            btn.innerHTML =
                '<span class="map-filter-hotspot-chrome"></span>' +
                '<span class="map-filter-hotspot-label">' + escHtml(filterCaption(filter)) + '</span>' +
                questBadgeHtml +
                '<span class="map-filter-hotspot-meta">' + enabledCount + '/' + ((filter.hotspotIds || []).length) + '</span>';
            attachFilterHandler(btn, filter.id);
            _railEl.appendChild(btn);

            // 手风琴: 仅展开当前 active + 非 meta(all/hierarchy) + 非 locked 的 filter 子场景列表
            if (activeFilter && activeFilter.id === filter.id && !isMetaFilterId(filter.id) && !isLocked) {
                var subList = buildSceneSubList(filter);
                if (subList) _railEl.appendChild(subList);
            }
        }
        // rail 刚被整体重建，重新投影 lifecycle/busy a11y 状态。
        syncRailSceneItemStates();
    }

    function isMetaFilterId(filterId) {
        return filterId === 'all' || filterId === 'hierarchy';
    }

    function findHotspotById(page, hotspotId) {
        if (!page || !page.hotspots) return null;
        for (var i = 0; i < page.hotspots.length; i++) {
            if (page.hotspots[i].id === hotspotId) return page.hotspots[i];
        }
        return null;
    }

    function findHotspotByIdAnyPage(hotspotId) {
        var pageId = hotspotId && MapPanelData.findHotspotPageId ? MapPanelData.findHotspotPageId(hotspotId) : '';
        return pageId ? MapPanelData.findHotspot(pageId, hotspotId) : null;
    }

    function getHotspotSceneName(hotspot) {
        if (!hotspot) return '';
        if (hotspot.target && hotspot.target.sceneName) return hotspot.target.sceneName;
        return hotspot.sceneName || '';
    }

    function getStageSelectManifest() {
        if (typeof StageSelectData === 'undefined' || !StageSelectData || typeof StageSelectData.getManifest !== 'function') {
            return null;
        }
        // 地图热点永远消费默认生产选关真源，不能受临时测试 catalog 的活动状态影响。
        return typeof StageSelectData.exportManifest === 'function'
            ? StageSelectData.exportManifest() : StageSelectData.getManifest();
    }

    function getStageSelectHotspotIndex() {
        if (_stageSelectHotspotIndex) return _stageSelectHotspotIndex;
        var index = {};
        var manifest = getStageSelectManifest();
        if (!manifest) return index;

        (manifest.frames || []).forEach(function(frame) {
            if (frame.frameLabel) {
                index[frame.frameLabel] = {
                    frameLabel: frame.frameLabel,
                    source: 'frame'
                };
            }
            (frame.stageButtons || []).forEach(function(button) {
                if (button.entryKind !== 'map' || !button.rootFadeTransitionFrame) return;
                index[button.rootFadeTransitionFrame] = {
                    frameLabel: frame.frameLabel,
                    source: 'diplomacy',
                    stageName: button.stageName || '',
                    rootFadeTransitionFrame: button.rootFadeTransitionFrame
                };
            });
        });

        _stageSelectHotspotIndex = index;
        return index;
    }

    function getStageTaskFrameIndex() {
        if (_stageTaskFrameIndex) return _stageTaskFrameIndex;
        var index = {};
        var manifest = getStageSelectManifest();
        if (!manifest) return index;

        (manifest.frames || []).forEach(function(frame) {
            if (!frame || !frame.frameLabel) return;
            (frame.stageButtons || []).forEach(function(button) {
                if (!button || button.entryKind === 'map' || !button.stageName) return;
                if (!index[button.stageName]) index[button.stageName] = [];
                if (index[button.stageName].indexOf(frame.frameLabel) < 0) {
                    index[button.stageName].push(frame.frameLabel);
                }
            });
        });

        _stageTaskFrameIndex = index;
        return index;
    }

    // 优先命中直连该选关 frame 的主热点（source === 'frame'），避免共享同 frame 的外交别名热点一并误亮；
    // 仅当该 frame 无直连主热点（如黑铁会总部）时，才回退到对应外交入口。
    function resolveHotspotsForStageFrame(frameLabel) {
        var primary = [];
        var diplomacy = [];
        var pageOrder = MapPanelData.getPageOrder ? MapPanelData.getPageOrder() : [];
        for (var p = 0; p < pageOrder.length; p++) {
            var pageId = pageOrder[p];
            var page = MapPanelData.getPage(pageId);
            var hotspots = page && page.hotspots ? page.hotspots : [];
            for (var h = 0; h < hotspots.length; h++) {
                var hotspot = hotspots[h];
                var entry = resolveStageSelectEntryForHotspot(hotspot);
                if (!entry || entry.frameLabel !== frameLabel) continue;
                var target = { hotspotId: hotspot.id, pageId: pageId };
                if (entry.source === 'frame') primary.push(target);
                else diplomacy.push(target);
            }
        }
        return primary.length ? primary : diplomacy;
    }

    function resolveStageSelectEntryForHotspot(hotspot) {
        var sceneName = getHotspotSceneName(hotspot);
        if (!sceneName) return null;
        return getStageSelectHotspotIndex()[sceneName] || null;
    }

    function resolveStageSelectReturnFrameLabel() {
        var currentHotspot = findHotspotByIdAnyPage(_currentHotspotId);
        var sceneName = getHotspotSceneName(currentHotspot);
        return sceneName || '基地门口';
    }

    function buildSceneSubList(filter) {
        var ids = filter.hotspotIds || [];
        if (!ids.length) return null;
        var list = document.createElement('div');
        list.className = 'map-rail-scene-list';
        list.setAttribute('data-filter-id', filter.id);
        for (var i = 0; i < ids.length; i++) {
            var hotspotId = ids[i];
            var hotspot = findHotspotById(_activePage, hotspotId);
            if (!hotspot) continue;
            if (!hotspotIsVisible(hotspotId)) continue;
            var state = getHotspotState(hotspotId);
            var enabled = !!_enabledLookup[hotspotId];
            var isCurrent = _currentHotspotId === hotspotId;
            var stageSelectEntry = resolveStageSelectEntryForHotspot(hotspot);
            var hasQuest = !!_taskBadge.byDeliveryHotspot[hotspotId];
            var hasStage = !!_taskBadge.byStageHotspot[hotspotId];
            var row = document.createElement('div');
            row.className = 'map-rail-scene-row';
            row.setAttribute('data-hotspot-id', hotspotId);
            var item = document.createElement('button');
            item.className = 'map-rail-scene-item';
            item.type = 'button';
            item.setAttribute('data-hotspot-id', hotspotId);
            item.setAttribute('data-audio-cue', enabled ? 'navigate' : 'illegal');
            item.classList.toggle('is-current', isCurrent);
            item.classList.toggle('is-disabled', !enabled);
            if (!enabled && state.lockedReason) {
                item.setAttribute('data-locked-reason', state.lockedReason);
            }
            item.setAttribute('aria-disabled', enabled ? 'false' : 'true');
            item.setAttribute('aria-label', roomDescription(hotspot));
            item.style.setProperty('--stagger', String(Math.min(i + 2, 6)));
            // 末端任务地点：只在已解锁 + 有可交付任务时显示（剧透防护已在 rebuildTaskBadgeLookup 内做掉）
            item.classList.toggle('has-quest', hasQuest);
            var questDotHtml = hasQuest
                ? '<span class="map-rail-scene-quest" aria-hidden="true">' + deliveryIcon + '</span>'
                : '';
            item.innerHTML =
                '<span class="map-rail-scene-dot" aria-hidden="true"></span>' +
                '<span class="map-rail-scene-label">' + escHtml(hotspot.label) + '</span>' +
                questDotHtml;
            attachSceneItemHandler(item, hotspot);
            row.appendChild(item);
            if (stageSelectEntry && enabled) {
                var stageBtn = document.createElement('button');
                stageBtn.className = 'map-rail-stage-select-btn' + (hasStage ? ' is-task' : '');
                stageBtn.type = 'button';
                stageBtn.innerHTML = (hasStage ? stageIcon : '') + '选关';
                stageBtn.setAttribute('data-hotspot-id', hotspotId);
                stageBtn.setAttribute('data-stage-select-frame', stageSelectEntry.frameLabel);
                stageBtn.setAttribute('data-audio-cue', 'select');
                stageBtn.setAttribute('aria-label', (hasStage ? '打开任务指向的' : '打开') + stageSelectEntry.frameLabel + '选关');
                attachStageSelectActionHandler(stageBtn, hotspot);
                row.appendChild(stageBtn);
            }
            list.appendChild(row);
        }
        return list;
    }

    function attachSceneItemHandler(item, hotspot) {
        item.addEventListener('click', function() {
            // 复用 requestNavigate: enabled 走 transition + 导航; disabled 推 toast 原因; busy 去重
            requestNavigate(hotspot);
        });
    }

    function attachStageSelectActionHandler(item, hotspot) {
        item.addEventListener('click', function(event) {
            // 卡片浮在 hotspot 上方; 显式停止传播, 防止 overlay click 代理误把动作识别成导航
            if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
            requestOpenStageSelect(hotspot, event);
        });
    }

    function attachFilterHandler(btn, filterId) {
        btn.addEventListener('click', function() {
            if (!_activePage) return;
            var filterMeta = getFilterMeta(_activePage.id, filterId);
            var isLocked = !showHiddenForAuthor() && _snapshotVersion < 4 && !!(filterMeta && !_unlockFlags[filterMeta.unlockGroup]);
            if (isLocked) {
                // 锁定 filter 只显示原因, 不切换状态; cue 已由 overlay click 代理按 data-audio-cue='illegal' 播过
                if (filterMeta && filterMeta.lockedReason && typeof Toast !== 'undefined' && Toast && typeof Toast.add === 'function') {
                    Toast.add(filterMeta.lockedReason, 'warning', {silent:true});
                }
                return;
            }
            setActiveFilter(filterId);
        });
    }

    function renderAvatars() {
        syncCanvasStage();
    }

    function resolveStaticAvatarRect(slot) {
        if (!slot || !slot.assetUrl) return null;
        if (typeof MapAvatarSourceData === 'undefined' || !MapAvatarSourceData || !MapAvatarSourceData.getByAssetUrl) return null;
        var sourceSlot = MapAvatarSourceData.getByAssetUrl(slot.assetUrl);
        if (!sourceSlot || !sourceSlot.size) return null;
        var hotspotId = slot.hotspotId || sourceSlot.hotspotId;
        if (!hotspotId) return null;
        var hotspot = MapPanelData.findHotspot(_activePage.id, hotspotId);
        if (!hotspot || !hotspot.rect) return null;
        var relX = slot.relX !== undefined ? Number(slot.relX) : sourceSlot.relX;
        var relY = slot.relY !== undefined ? Number(slot.relY) : sourceSlot.relY;
        var w = slot.w !== undefined ? Number(slot.w) : sourceSlot.size.w;
        var h = slot.h !== undefined ? Number(slot.h) : sourceSlot.size.h;
        return {
            x: hotspot.rect.x + relX,
            y: hotspot.rect.y + relY,
            w: w,
            h: h
        };
    }

    // 当前位置雷达扫针 (DOM 化, 原 fg canvas drawRadarSweep): 与 buildCanvasFeedbackMarkers
    // 同口径取 currentLocation 锚点并过 spoiler 过滤; 页坐标 % 定位, 直径 52 页单位
    // (= 旧 canvas sweep 半径 r+18=26, r=8), 缩放/位移随 content-fit transform。
    // 锚点缺失时隐藏; reduced-motion 静止 / perf-low 隐藏均由 CSS 降级块负责。
    function syncCurrentRadar() {
        if (!_currentRadarEl) return;
        var anchor = null;
        var i;
        var marker;
        if (_activePage) {
            for (i = 0; i < _snapshotMarkers.length; i++) {
                marker = _snapshotMarkers[i];
                if (!marker || marker.kind !== 'currentLocation') continue;
                if (!shouldRenderFeedbackItem(marker)) continue;
                anchor = markerAnchor(marker);
                break;
            }
        }
        if (!anchor) {
            _currentRadarEl.classList.remove('is-visible');
            return;
        }
        _currentRadarEl.style.left = toPercent(anchor.x, _activePage.width);
        _currentRadarEl.style.top = toPercent(anchor.y, _activePage.height);
        _currentRadarEl.style.width = toPercent(52, _activePage.width);
        _currentRadarEl.style.height = toPercent(52, _activePage.height);
        _currentRadarEl.classList.add('is-visible');
    }

    function renderFeedback() {
        syncCurrentRadar();
        syncCanvasStage();
    }

    // 只调整叠放房间的文字锚点。坐标是图块内的相对位置，不参与镜头、头像或像素命中。
    var baseCaptionAnchors = {
        base_roof:[0.03, 0.33], base_garage:[0.02, 1], base_lobby:[0.03, 1],
        base_entrance:[0.22, 0.91], dormitory:[0.08, 0.23], infirmary:[0.94, 0.60],
        merc_bar:[0, 0.76], armory:[0.86, 0.95], basement1:[0.17, 0.99]
    };

    function renderHotspotLabels() {
        if (!_activePage || !_hotspotLabelLayer) return;

        var hotspots = getVisibleHotspots(_activePage);
        _hotspotLabelLayer.innerHTML = '';
        for (var i = 0; i < hotspots.length; i++) {
            var hotspot = hotspots[i];
            var hotspotState = getHotspotState(hotspot.id);
            // 锁定 hotspot 不渲染标签（剧透防护：与 renderHotspots 口径一致，
            // 锁定区域彻底无 DOM，不靠 content-fit 裁剪来隐藏 — 否则未自适应缩放时
            // 锁定地点名会以 is-muted 0.28 透明度泄露出来）
            if (!hotspotIsVisible(hotspot.id)) continue;
            var rect = hotspot.rect;
            var stageSelectEntry = resolveStageSelectEntryForHotspot(hotspot);
            var hasStage = !!_taskBadge.byStageHotspot[hotspot.id];
            var delivery = deliveryText(hotspot.id);
            var label = document.createElement('div');
            label.className = 'map-hotspot-overlay-label';
            label.setAttribute('data-hotspot-id', hotspot.id);
            label.style.setProperty('--stagger', String(Math.min(i, 6)));
            var filter = getActiveFilter(_activePage);
            var position = _activePage.id === 'base' && filter && (isMetaFilterId(filter.id) || filter.id === 'first_floor')
                ? baseCaptionAnchors[hotspot.id] : null;
            label._captionAnchor = {
                x:rect.x + (position ? rect.w * position[0] : 8),
                y:rect.y + (position ? rect.h * position[1] : rect.h - 8)
            };
            label.classList.toggle('is-delivery', !!delivery);
            label.innerHTML =
                '<span class="map-hotspot-overlay-label-head">' +
                    '<span class="map-hotspot-overlay-label-text">' + escHtml(hotspot.label || hotspot.id) + '</span>' +
                    (_currentHotspotId === hotspot.id ? '<span class="map-key-current">' + currentIcon + '在此</span>' : '') +
                    (hasStage ? '<span class="map-key-stage">待战</span>' : '') +
                '</span>' +
                (delivery ? '<span class="map-room-delivery">' + escHtml(delivery) + '</span>' : '');
            // 可选关: 加大尺寸的 "前往选关" 按钮独占一行, 避免与 hotspot 整块点击区争抢命中
            if (stageSelectEntry && hotspotState.enabled) {
                var actions = document.createElement('div');
                actions.className = 'map-hotspot-overlay-actions';
                var action = document.createElement('button');
                action.className = 'map-hotspot-stage-select-btn' + (hasStage ? ' is-task' : '');
                action.type = 'button';
                action.innerHTML = (hasStage ? stageIcon : '') + '前往选关';
                action.setAttribute('data-hotspot-id', hotspot.id);
                action.setAttribute('data-stage-select-frame', stageSelectEntry.frameLabel);
                action.setAttribute('data-audio-cue', 'select');
                action.setAttribute('aria-label', (hasStage ? '打开任务指向的' : '打开') + stageSelectEntry.frameLabel + '选关');
                attachStageSelectActionHandler(action, hotspot);
                attachOverlayKeyboard(action, hotspot);
                actions.appendChild(action);
                label.appendChild(actions);
            }
            attachHotspotLabelHoverBridge(label, hotspot);
            _hotspotLabelLayer.appendChild(label);
        }

        syncHotspotLabelStates();
    }

    // 静态排版只随镜头或内容变化。先批量读取未缩放的实际行宽，再统一写回。
    // 给人物留出间距，优先保住任务和当前位置。变换只移动标签，不移动房间。
    function layoutCaptions() {
        if (!_hotspotLabelLayer || !_stageScale || !_contentFitScale || !_stageViewportWidth) return;
        var page = _activePage;
        var occupied = buildCanvasStaticAvatars(page).concat(buildCanvasDynamicAvatars(page))
            .filter(function(a) { return !!a.assetUrl; }).map(function(a) { return a.rect; });
        var panels = Array.prototype.map.call(_hotspotLabelLayer.children, function(label) {
            var id = label.getAttribute('data-hotspot-id');
            return { el:label, anchor:label._captionAnchor, rect:MapPanelData.findHotspot(page.id, id).rect,
                priority:(_taskBadge.byHotspot[id] ? 2 : 0) + (id === _currentHotspotId ? 1 : 0),
                w:label.offsetWidth / _stageScale, h:label.offsetHeight / _stageScale };
        });
        var scale = _contentFitScale * _stageScale;
        var minX = (3 - _contentFitOffsetX) / scale, minY = (3 - _contentFitOffsetY) / scale;
        var maxX = minX + (_stageViewportWidth - 6) / scale, maxY = minY + (_stageViewportHeight - 6) / scale;
        panels.sort(function(a, b) { return b.priority - a.priority; });
        panels.forEach(function(p) {
            var a = p.anchor, r = p.rect, w = p.w, h = p.h;
            var choices = [[a.x, a.y], [a.x, a.y + 14], [a.x - w / 3, a.y],
                [r.x + r.w - w - 8, r.y + r.h - 8], [r.x + 8, r.y + h + 5],
                [r.x + r.w - w - 8, r.y + h + 5], [a.x, a.y + 30]];
            var best, score = Infinity;
            for (var i = 0; i < choices.length; i++) {
                var x = Math.max(minX, Math.min(maxX - w, choices[i][0]));
                var y = Math.max(minY, Math.min(maxY - h, choices[i][1] - h));
                var cost = 0;
                for (var j = 0; j < occupied.length; j++) {
                    var o = occupied[j];
                    var dx = Math.min(x + w, o.x + o.w + 3) - Math.max(x, o.x - 3);
                    var dy = Math.min(y + h, o.y + o.h + 3) - Math.max(y, o.y - 3);
                    if (dx > 0 && dy > 0) cost += dx * dy;
                }
                if (cost < score) {
                    best = {x:x, y:y, w:w, h:h};
                    score = cost;
                    if (!cost) break;
                }
            }
            occupied.push(best);
            p.el.style.left = toPercent(best.x, page.width);
            p.el.style.top = toPercent(best.y + h, page.height);
        });
    }

    function attachOverlayKeyboard(action, hotspot) {
        action.tabIndex = -1;
        action.addEventListener('focus', function() { setHotspotHover(hotspot.id, true); });
        action.addEventListener('blur', function() { setHotspotHover(hotspot.id, false); });
        action.addEventListener('keydown', function(e) {
            if (e.key !== 'Tab' || e.defaultPrevented) return;
            var room = _hotspotLayer.querySelector('.map-hotspot[data-hotspot-id="' + hotspot.id + '"]');
            if (!room) return;
            var next = e.shiftKey ? room : room.nextElementSibling;
            while (next && next.disabled) next = next.nextElementSibling;
            if (!next) return;
            e.preventDefault();
            next.focus({preventScroll:true});
        });
    }

    function attachHotspotLabelHoverBridge(label, hotspot) {
        label.addEventListener('mouseenter', function() {
            setHotspotHover(hotspot.id, true);
        });
        label.addEventListener('mouseleave', function() {
            setHotspotHover(hotspot.id, false);
        });
    }

    function shouldRenderFeedbackItem(item) {
        if (!item) return false;

        var pageId = item.pageId || resolvePageIdForHotspot(item.hotspotId);
        if (pageId && _activePage.id !== pageId) return false;

        var visibleLookup = buildVisibleLookup(_activePage);
        if (item.hotspotId && !visibleLookup[item.hotspotId]) return false;
        // 锁定 hotspot 不显示 feedback tip
        if (item.hotspotId && !_enabledLookup[item.hotspotId]) return false;

        return true;
    }

    function shouldRenderFlashHint(hint) {
        if (_snapshotVersion >= 4) return false;
        if (!hint) return false;
        if (hint.pageId && _activePage.id !== hint.pageId) return false;
        if (!hint.conditionId) return true;
        return MapPanelData.evaluateCondition(_unlockFlags, hint.conditionId) === !!hint.whenValue;
    }

    function resolveFeedbackAnchor(item) {
        if (!item) return null;

        if (item.point && item.point.x !== undefined && item.point.y !== undefined) {
            return item.point;
        }

        if (item.hotspotId) {
            var hotspot = MapPanelData.findHotspot(_activePage.id, item.hotspotId);
            if (hotspot && hotspot.rect) {
                return {
                    x: hotspot.rect.x + (hotspot.rect.w / 2),
                    y: hotspot.rect.y + (hotspot.rect.h / 2)
                };
            }
        }

        return null;
    }

    function normalizeNpcMarkerKey(value) {
        return String(value || '')
            .replace(/^task_npc_/, '')
            .replace(/\s+/g, '')
            .replace(/[·•]/g, '')
            .toLowerCase();
    }

    function getMarkerNpcKey(marker) {
        if (!marker) return '';
        if (_snapshotVersion >= 4) return String(marker.placementId || '');
        if (marker.placementId) return normalizeNpcMarkerKey(marker.placementId);
        if (marker.npcName) return normalizeNpcMarkerKey(marker.npcName);
        if (marker.id) return normalizeNpcMarkerKey(marker.id);
        if (marker.label) return normalizeNpcMarkerKey(marker.label);
        return '';
    }

    function getSlotNpcKeys(slot) {
        var keys = [];
        if (!slot) return keys;
        if (_snapshotVersion >= 4) return slot.placementId ? [String(slot.placementId)] : [];

        if (slot.placementId) keys.push(normalizeNpcMarkerKey(slot.placementId));
        if (slot.label && slot.hotspotId) keys.push(normalizeNpcMarkerKey(slot.label + '@' + slot.hotspotId));
        if (slot.label) keys.push(normalizeNpcMarkerKey(slot.label));
        if (slot.id) keys.push(normalizeNpcMarkerKey(slot.id));
        if (slot.assetUrl) keys.push(normalizeNpcMarkerKey(slot.assetUrl));

        return keys;
    }

    function findAvatarAnchorForMarker(marker, visibleLookup) {
        var npcKey = getMarkerNpcKey(marker);
        if (!npcKey || !_activePage) return null;

        var staticAnchor = findAnchorInSlots(npcKey, _activePage.staticAvatars, visibleLookup, resolveStaticAvatarRect);
        if (staticAnchor) return staticAnchor;

        return findAnchorInSlots(npcKey, _activePage.dynamicAvatars, visibleLookup, resolveDynamicAvatarRect);
    }

    function findAnchorInSlots(npcKey, slots, visibleLookup, rectResolver) {
        if (!slots || !slots.length) return null;

        for (var i = 0; i < slots.length; i++) {
            var slot = slots[i];
            if (slot.hotspotId && visibleLookup && !visibleLookup[slot.hotspotId]) continue;
            // 锁定 hotspot 不提供锚点
            if (slot.hotspotId && !_enabledLookup[slot.hotspotId]) continue;
            // 与 renderStaticAvatars 保持口径一致：avatar 不可见时也不给 task marker 提供锚点（避免泄剧透）
            if (slot.id && _avatarVisibility.hasOwnProperty(slot.id) && _avatarVisibility[slot.id] === false) continue;

            var keys = getSlotNpcKeys(slot);
            for (var j = 0; j < keys.length; j++) {
                if (keys[j] && keys[j] === npcKey) {
                    var rect = rectResolver(slot);
                    if (!rect) return null;
                    return {
                        x: rect.x + (rect.w / 2),
                        y: rect.y + (rect.h / 2),
                        // 交付框套住头像用: 与 renderer drawAvatar 的 r = max(w,h)/2 同口径
                        radius: Math.max(rect.w, rect.h) / 2
                    };
                }
            }
        }

        return null;
    }

    function resolveDynamicAvatarRect(slot) {
        if (!slot || !slot.hotspotId) return null;
        var hotspot = MapPanelData.findHotspot(_activePage.id, slot.hotspotId);
        if (!hotspot || !hotspot.rect) return null;
        return {
            x: hotspot.rect.x + slot.relX,
            y: hotspot.rect.y + slot.relY,
            w: slot.w,
            h: slot.h
        };
    }

    function resolveFlashHintAnchor(hint) {
        if (!hint) return null;

        if (hint.filterId) {
            var filter = MapPanelData.findFilter(_activePage.id, hint.filterId);
            if (filter && filter.buttonRect) {
                return {
                    x: filter.buttonRect.x + (filter.buttonRect.w / 2),
                    y: filter.buttonRect.y + 10
                };
            }
        }

        return resolveFeedbackAnchor(hint);
    }

    function resolveCurrentHotspotId(markers) {
        for (var i = 0; i < markers.length; i++) {
            if (markers[i] && markers[i].kind === 'currentLocation' && markers[i].hotspotId) {
                return markers[i].hotspotId;
            }
        }
        return '';
    }

    function resolvePageIdForHotspot(hotspotId) {
        return hotspotId ? MapPanelData.findHotspotPageId(hotspotId) : '';
    }

    function resolveAssetUrl(assetUrl) {
        var value = String(assetUrl || '');
        if (_authoringEnabled && window.MapAuthoringAssets && Object.prototype.hasOwnProperty.call(window.MapAuthoringAssets, value)) return window.MapAuthoringAssets[value];
        var href = '';
        var marker = '/launcher/web/';
        var idx = -1;
        if (!value || /^(?:[a-z]+:|\/|#)/i.test(value)) return value;
        if (typeof document === 'undefined' || !document.location) return value;

        href = String(document.location.href || '');
        idx = href.indexOf(marker);
        if (idx < 0) return value;

        try {
            return new URL(value, href.slice(0, idx + marker.length)).href;
        } catch (err) {
            return value;
        }
    }

    function resolveDynamicAvatarUrl(slot) {
        if (!slot) return '';
        if (_snapshotVersion >= 4) return _avatarAssetUrls[slot.id] || '';

        if (slot.kind === 'roommateGender') {
            var gender = String(_dynamicAvatarState.roommateGender || '').toLowerCase();
            if (gender === '女' || gender === 'female' || gender === 'girl' || gender === 'f') {
                return 'assets/map/roommate-female.webp';
            }
            return 'assets/map/roommate-male.webp';
        }

        return slot.assetUrl || '';
    }

    function mergeHotspotStates(hotspotStates) {
        var hotspotId;
        for (hotspotId in hotspotStates) {
            _hotspotStateLookup[hotspotId] = {
                visible: _snapshotVersion >= 4 ? hotspotStates[hotspotId].visible === true : hotspotStates[hotspotId].enabled === true,
                locationId: hotspotStates[hotspotId].locationId || '',
                enabled: hotspotStates[hotspotId].enabled !== undefined ? !!hotspotStates[hotspotId].enabled : !!_enabledLookup[hotspotId],
                unlockGroup: hotspotStates[hotspotId].unlockGroup || (_hotspotStateLookup[hotspotId] ? _hotspotStateLookup[hotspotId].unlockGroup : ''),
                lockedReason: hotspotStates[hotspotId].lockedReason || (_hotspotStateLookup[hotspotId] ? _hotspotStateLookup[hotspotId].lockedReason : '')
            };
        }
    }

    function rebuildEnabledLookupFromStates(fallbackEnabled) {
        var ids = MapPanelData.getAllHotspotIds();
        var i;
        _enabledLookup = {};

        for (i = 0; i < ids.length; i++) {
            var state = getHotspotState(ids[i], fallbackEnabled);
            _enabledLookup[ids[i]] = !!state.enabled;
        }
    }

    function getHotspotState(hotspotId, fallbackEnabled) {
        if (_hotspotStateLookup[hotspotId]) return _hotspotStateLookup[hotspotId];

        return {
            enabled: fallbackEnabled === undefined ? !!_enabledLookup[hotspotId] : !!fallbackEnabled,
            unlockGroup: '',
            lockedReason: ''
        };
    }

    function getFilterMeta(pageId, filterId) {
        var unlockGroup = MapPanelData.getFilterUnlockGroup(pageId, filterId);
        var meta = MapPanelData.getUnlockGroupMeta(unlockGroup);
        if (!meta) return null;

        return {
            unlockGroup: unlockGroup,
            lockedReason: meta.lockedReason
        };
    }

    function buildFilterTitle(filter, enabledCount, filterMeta, isLocked) {
        var title = filterCaption(filter) + ' (' + enabledCount + '/' + (filter.hotspotIds || []).length + ')';
        if (isLocked && filterMeta && filterMeta.lockedReason) {
            title += ' - ' + filterMeta.lockedReason;
        }
        return title;
    }

    function pushLockedReason(hotspotId) {
        var hotspotState = getHotspotState(hotspotId);
        if (!hotspotState.lockedReason) return;
        if (typeof Toast !== 'undefined' && Toast && typeof Toast.add === 'function') {
            Toast.add(hotspotState.lockedReason, 'warning', {silent:true});
        }
    }

    function setActiveFilter(filterId) {
        if (!_activePage) return;

        var filter = findFilter(_activePage, filterId);
        if (!filter) return;

        _pageFilterState[_activePage.id] = filter.id;
        // 切楼层 → 查询键同步切到该 filter 的内容签名键并构建其 hitmap (各自缓存, 切回即时命中)。
        // 构建窗口内点击由 hitcapture 暂存, 就绪后重放 → 切层首点不失效 (见 ensureHitmapForActiveFilter)。
        ensureHitmapForActiveFilter();
        renderStageBackdrop();
        renderAvatars();
        renderSceneVisuals();
        renderHotspots();
        renderFeedback();
        renderFilterButtons();
        updatePageSummary();
        // 在已排队的首个 Canvas 状态提交前用新楼层计算镜头，避免错用上一层尺寸烘焙。
        syncStageLayout('apply_filter_sync');
    }

    function getVisibleHotspots(page) {
        if (!page) return [];
        var activeFilter = getActiveFilter(page);
        return MapPanelData.getVisibleHotspots(page.id, activeFilter ? activeFilter.id : '').filter(function(h) { return hotspotIsVisible(h.id); });
    }
    function hotspotIsVisible(id) {
        if (showHiddenForAuthor()) return true;
        return _snapshotVersion >= 4 ? !!(_hotspotStateLookup[id] && _hotspotStateLookup[id].visible === true) : !!_enabledLookup[id];
    }

    function buildVisibleLookup(page) {
        var hotspots = getVisibleHotspots(page);
        var lookup = {};
        for (var i = 0; i < hotspots.length; i++) {
            lookup[hotspots[i].id] = true;
        }
        return lookup;
    }

    function countEnabledIds(ids) {
        var count = 0;
        for (var i = 0; i < ids.length; i++) {
            if (_enabledLookup[ids[i]]) count++;
        }
        return count;
    }

    function getPageFilters(page) {
        return page && page.filters ? page.filters : [];
    }

    function ensurePageFilterState(page) {
        if (!page) return;

        var filters = getPageFilters(page);
        if (!filters.length) {
            delete _pageFilterState[page.id];
            return;
        }

        var currentId = _pageFilterState[page.id];
        if (findFilter(page, currentId)) return;

        var fallbackId = page.defaultFilterId;
        if (!findFilter(page, fallbackId)) {
            fallbackId = filters[0].id;
        }
        _pageFilterState[page.id] = fallbackId;
    }

    function getActiveFilter(page) {
        if (!page) return null;
        ensurePageFilterState(page);
        return findFilter(page, _pageFilterState[page.id]);
    }

    function findFilter(page, filterId) {
        if (!page || !filterId) return null;

        var filters = getPageFilters(page);
        for (var i = 0; i < filters.length; i++) {
            if (filters[i].id === filterId) {
                return filters[i];
            }
        }
        return null;
    }

    function getActiveViewMode(page) {
        var activeFilter = getActiveFilter(page);
        return MapPanelData.isLayerRelationFilter(page ? page.id : '', activeFilter ? activeFilter.id : '') ? 'hierarchy' : 'default';
    }

    function getFocusHotspotId(page) {
        var visibleLookup = buildVisibleLookup(page);
        if (_hoverHotspotId && visibleLookup[_hoverHotspotId]) {
            return _hoverHotspotId;
        }
        if (_currentHotspotId && visibleLookup[_currentHotspotId]) {
            return _currentHotspotId;
        }
        return '';
    }

    function setHotspotHover(id, isHover) {
        if (!id) return;
        if (isHover) {
            _hoverHotspotId = id;
        } else if (_hoverHotspotId === id) {
            _hoverHotspotId = '';
        }
        syncHotspotStates();
        syncAvatarStates();
        syncSceneNodeStates();
    }

    function syncHotspotStates() {
        if (!_hotspotLayer) return;

        var activeViewMode = getActiveViewMode(_activePage);
        var focusHotspotId = getFocusHotspotId(_activePage);
        var buttons = _hotspotLayer.querySelectorAll('.map-hotspot');
        for (var i = 0; i < buttons.length; i++) {
            var id = buttons[i].getAttribute('data-hotspot-id') || '';
            var hotspotState = getHotspotState(id);
            var isFocused = !!focusHotspotId && focusHotspotId === id;
            var isMuted = !!focusHotspotId && !isFocused;

            var isBusy = !!_busyLookup[id];
            buttons[i].classList.toggle('is-hover', _hoverHotspotId === id);
            buttons[i].classList.toggle('is-current', _currentHotspotId === id);
            buttons[i].classList.toggle('is-busy', isBusy);
            buttons[i].classList.toggle('is-muted', isMuted);
            buttons[i].classList.toggle('is-relation', activeViewMode === 'hierarchy');
            // 锁定态保留点击反馈，requestNavigate 会显示原因且绝不发 Bridge 业务请求。
            buttons[i].disabled = isBusy;
            buttons[i].setAttribute('aria-disabled', (_navigationLocked || isBusy) ? 'true' : 'false');
        }

        syncHotspotLabelStates();
        syncRailSceneItemStates();
    }

    function syncHotspotLabelStates() {
        if (!_hotspotLabelLayer) return;

        var activeViewMode = getActiveViewMode(_activePage);
        var focusHotspotId = getFocusHotspotId(_activePage);
        var labels = _hotspotLabelLayer.querySelectorAll('.map-hotspot-overlay-label');
        for (var i = 0; i < labels.length; i++) {
            var id = labels[i].getAttribute('data-hotspot-id') || '';
            var hotspotState = getHotspotState(id);
            var isFocused = !!focusHotspotId && focusHotspotId === id;
            var isMuted = !!focusHotspotId && !isFocused;
            var isBusy = !!_busyLookup[id];

            labels[i].classList.toggle('is-hover', _hoverHotspotId === id);
            labels[i].classList.toggle('is-current', _currentHotspotId === id);
            labels[i].classList.toggle('is-task-stage', !!_taskBadge.byStageHotspot[id]);
            labels[i].classList.toggle('has-actions', _hoverHotspotId === id || _currentHotspotId === id ||
                !!_taskBadge.byStageHotspot[id] || isBusy || _stageSelectBusyHotspotId === id);
            labels[i].classList.toggle('is-busy', isBusy);
            labels[i].classList.toggle('is-muted', isMuted);
            labels[i].classList.toggle('is-disabled', !hotspotState.enabled);
            labels[i].classList.toggle('is-relation', activeViewMode === 'hierarchy');
            var action = labels[i].querySelector('.map-hotspot-stage-select-btn');
            if (action) {
                var stageSelectBusy = _stageSelectBusyHotspotId === id;
                action.classList.toggle('is-busy', stageSelectBusy);
                action.disabled = stageSelectBusy || (!!_stageSelectBusyHotspotId && !stageSelectBusy);
                action.setAttribute('aria-disabled', (_navigationLocked || action.disabled) ? 'true' : 'false');
                action.setAttribute('aria-busy', stageSelectBusy ? 'true' : 'false');
            }
        }
    }

    function syncRailSceneItemStates() {
        if (!_railEl) return;

        var items = _railEl.querySelectorAll('.map-rail-scene-item');
        for (var i = 0; i < items.length; i++) {
            var id = items[i].getAttribute('data-hotspot-id') || '';
            var isBusy = !!_busyLookup[id];
            items[i].classList.toggle('is-busy', isBusy);
            items[i].disabled = isBusy;
            items[i].setAttribute('aria-disabled', (_navigationLocked || isBusy) ? 'true' : 'false');
            items[i].setAttribute('aria-busy', isBusy ? 'true' : 'false');
        }

        var actions = _railEl.querySelectorAll('.map-rail-stage-select-btn');
        for (i = 0; i < actions.length; i++) {
            id = actions[i].getAttribute('data-hotspot-id') || '';
            var stageSelectBusy = _stageSelectBusyHotspotId === id;
            actions[i].classList.toggle('is-busy', stageSelectBusy);
            actions[i].disabled = stageSelectBusy || (!!_stageSelectBusyHotspotId && !stageSelectBusy);
            actions[i].setAttribute('aria-disabled', (_navigationLocked || actions[i].disabled) ? 'true' : 'false');
            actions[i].setAttribute('aria-busy', stageSelectBusy ? 'true' : 'false');
        }
    }

    function syncAvatarStates() {
        syncCanvasStage();
    }

    function setHotspotBusy(id, isBusy) {
        if (isBusy) {
            _busyLookup[id] = true;
        } else {
            delete _busyLookup[id];
        }
        var hotspotBtn = _hotspotLayer ? _hotspotLayer.querySelector('[data-hotspot-id="' + id + '"]') : null;
        if (hotspotBtn) hotspotBtn.classList.toggle('is-busy', !!isBusy);

        syncHotspotStates();
        syncAvatarStates();
        syncSceneNodeStates();
    }

    function setLoading(isLoading) {
        _loadingEl.style.display = isLoading ? '' : 'none';
    }

    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    function roundLayoutValue(value) {
        return Math.round(value * 100) / 100;
    }

    function roundLayoutRect(rect) {
        if (!rect) return null;
        return {
            x: roundLayoutValue(rect.x),
            y: roundLayoutValue(rect.y),
            w: roundLayoutValue(rect.w),
            h: roundLayoutValue(rect.h)
        };
    }

    function bumpCanvasRevision() {
        _canvasRevision += 1;
        return _canvasRevision;
    }

    function isLowEffectsMode() {
        return !!(typeof document !== 'undefined'
            && document.documentElement
            && document.documentElement.classList
            && document.documentElement.classList.contains('perf-low-effects'));
    }

    // applyPage 一次切页会连环触发 renderStageBackdrop/renderSceneVisuals/renderAvatars/...
    // 各调一次 syncCanvasStage; 微任务合并成一次 setState, 避免整份 render state 重建六七遍。
    // revision 仍同步自增 — QA 的 isCanvasCurrent 靠它判断画面是否追上请求。
    function syncCanvasStage() {
        if (!_canvasActive || !_canvasRenderer || !_activePage) return;
        bumpCanvasRevision();
        if (_canvasSyncScheduled) return;
        _canvasSyncScheduled = true;
        scheduleMicrotask(flushCanvasStage);
    }

    function flushCanvasStage() {
        _canvasSyncScheduled = false;
        // 微任务兑现时面板可能已关 (host 驱动关闭) — 关了就别再 setState 重启循环。
        if (!_canvasActive || !_canvasRenderer || !_activePage) return;
        if (!_canvasRenderer.isAvailable || !_canvasRenderer.isAvailable()) {
            showError('canvas_unavailable');
            return;
        }
        _canvasRenderer.setState(buildCanvasRenderState());
    }

    function scheduleMicrotask(fn) {
        if (typeof Promise !== 'undefined') {
            Promise.resolve().then(fn);
        } else {
            setTimeout(fn, 0);
        }
    }

    function buildCanvasRenderState() {
        var activeFilter = getActiveFilter(_activePage);
        var pageId = _activePage ? _activePage.id : '';
        var filterId = activeFilter ? activeFilter.id : '';
        var viewMode = getActiveViewMode(_activePage);
        var visibleKey = pageId + '|' + filterId + '|' + lookupCacheKey(_enabledLookup);
        var avatarKey = visibleKey + '|' + objectCacheKey(_avatarVisibility);
        // dynamicAvatarKey 已与 avatarKey 合并到 taskRings 的 markerKey+avatarKey 组合签名中;
        // canvas 不再需要 dynamic avatar 数据 (DOM 接管), 单独的 dynamicAvatarKey 不必维护.
        var markerKey = visibleKey + '|' + markerCacheKey(_snapshotMarkers) + '|' + (_snapshotTaskStageNames || []).join(',');
        var tipKey = visibleKey + '|' + markerCacheKey(_snapshotTips);

        // DOM scene layer 同步: 更新 visibility/.is-* 类, 返回当前 visible visualId 集合.
        // Plan C: canvas 全模式画 scene (稳态原色 / 有 focus 时其它 muted 0.42 / hierarchy 0.74);
        // DOM scene layer 负责 focus 那张的 lift+glow 高亮, canvas 通过 canvasSkipVisualIds 跳过避免双绘.
        var canvasSkipVisualIds = [];
        if (typeof MapSceneVisualLayer !== 'undefined') {
            var syncResult = MapSceneVisualLayer.syncState({
                visualVisibility: _snapshotVersion >= 4 && !showHiddenForAuthor() ? (_visualVisibility[pageId] || {}) : null,
                viewMode: viewMode,
                activeFilterId: filterId,
                currentHotspotId: _currentHotspotId,
                hoverHotspotId: _hoverHotspotId,
                busyLookup: _busyLookup
            });
            canvasSkipVisualIds = (syncResult && syncResult.domVisibleVisualIds) || [];
        }

        // Phase 2: DOM avatar layer 同步. canvas drawAvatars 已删除调用, 此处只更新 DOM.
        if (typeof MapAvatarLayer !== 'undefined' && _activePage) {
            MapAvatarLayer.syncState({
                visibleLookup: buildVisibleLookup(_activePage),
                enabledLookup: _snapshotVersion >= 4 ? null : _enabledLookup,
                avatarVisibility: showHiddenForAuthor() ? {} : _avatarVisibility,
                recipientIds: _taskBadge.recipientIds,
                allowMissingAsset: showHiddenForAuthor(),
                focusHotspotId: getFocusHotspotId(_activePage),
                currentHotspotId: _currentHotspotId,
                hoverHotspotId: _hoverHotspotId,
                busyLookup: _busyLookup
            });
        }

        return {
            revision: _canvasRevision,
            page: _activePage,
            // background 渲染模式的页面: 把底图 PNG 交给 canvas 作底层绘制 (assembled 页面恒为空)
            backgroundImageUrl: pageBackgroundUrl(_activePage),
            activeFilterId: filterId,
            activeViewMode: viewMode,
            focusHotspotId: getFocusHotspotId(_activePage),
            currentHotspotId: _currentHotspotId,
            hoverHotspotId: _hoverHotspotId,
            busyLookup: cloneLookup(_busyLookup),
            enabledLookup: cloneLookup(_enabledLookup),
            canvasSkipVisualIds: canvasSkipVisualIds,
            stageScale: _stageScale,
            stageWidth: _stageEl ? _stageEl.clientWidth : 0,
            stageHeight: _stageEl ? _stageEl.clientHeight : 0,
            contentFitScale: _contentFitScale,
            contentFitOffsetX: _contentFitOffsetX,
            contentFitOffsetY: _contentFitOffsetY,
            rasterScale: _authoringEnabled ? _authoringRasterScale : 1,
            lowEffects: isLowEffectsMode(),
            anomalyActive: !!(_activePage && _activePage.id === 'defense' && activeFilter && activeFilter.id === 'restricted'),
            sceneVisuals: getCanvasRenderSlice('sceneVisuals', visibleKey, function() {
                return buildCanvasSceneVisuals(_activePage);
            }),
            taskRings: getCanvasRenderSlice('taskRings', markerKey + '|' + avatarKey, function() {
                return buildCanvasTaskRings(_activePage);
            }),
            feedbackMarkers: getCanvasRenderSlice('feedbackMarkers', markerKey, function() {
                return buildCanvasFeedbackMarkers(_activePage);
            }),
            feedbackTips: getCanvasRenderSlice('feedbackTips', tipKey, function() {
                return buildCanvasFeedbackTips(_activePage);
            }),
            flashHints: getCanvasRenderSlice('flashHints', visibleKey, function() {
                return buildCanvasFlashHints(_activePage);
            })
        };
    }

    function cloneLookup(source) {
        var out = {};
        var key;
        source = source || {};
        for (key in source) {
            if (Object.prototype.hasOwnProperty.call(source, key)) {
                out[key] = source[key];
            }
        }
        return out;
    }

    function resetCanvasRenderCache() {
        _canvasRenderCache = {};
    }

    function getCanvasRenderSlice(name, key, builder) {
        var slot = _canvasRenderCache[name];
        if (slot && slot.key === key) return slot.value;
        slot = {
            key: key,
            value: builder()
        };
        _canvasRenderCache[name] = slot;
        return slot.value;
    }

    function lookupCacheKey(lookup) {
        var keys = [];
        var key;
        lookup = lookup || {};
        for (key in lookup) {
            if (Object.prototype.hasOwnProperty.call(lookup, key) && lookup[key]) keys.push(key);
        }
        keys.sort();
        return keys.join(',');
    }

    function objectCacheKey(source) {
        var keys = [];
        var out = [];
        var key;
        var i;
        source = source || {};
        for (key in source) {
            if (Object.prototype.hasOwnProperty.call(source, key)) keys.push(key);
        }
        keys.sort();
        for (i = 0; i < keys.length; i++) {
            out.push(keys[i] + '=' + String(source[keys[i]]));
        }
        return out.join(',');
    }

    function markerCacheKey(markers) {
        var out = [];
        var i;
        var item;
        markers = markers || [];
        for (i = 0; i < markers.length; i++) {
            item = markers[i] || {};
            out.push([
                item.id || '',
                item.kind || '',
                item.pageId || '',
                item.hotspotId || '',
                item.npcName || '',
                item.placementId || '',
                item.label || '',
                item.tone || '',
                item.point && item.point.x !== undefined ? item.point.x : '',
                item.point && item.point.y !== undefined ? item.point.y : ''
            ].join(':'));
        }
        return out.join(';');
    }

    function buildCanvasSceneVisuals(page) {
        var visuals = getVisibleSceneVisuals(page);
        var out = [];
        var i;
        var ids;
        var hasEnabledHotspot;
        var j;
        if (!page) return out;
        for (i = 0; i < visuals.length; i++) {
            ids = visuals[i].hotspotIds || [];
            hasEnabledHotspot = ids.length === 0;
            for (j = 0; j < ids.length; j++) {
                if (hotspotIsVisible(ids[j])) {
                    hasEnabledHotspot = true;
                    break;
                }
            }
            if (!hasEnabledHotspot) continue;
            out.push({
                id: visuals[i].id,
                label: visuals[i].label || visuals[i].id,
                assetUrl: visuals[i].assetUrl,
                rect: cloneRect(visuals[i].rect),
                hotspotIds: (visuals[i].hotspotIds || []).slice()
            });
        }
        return out;
    }

    function avatarFallbackChar(label) {
        var s = label ? String(label).replace(/^\s+/, '') : '';
        return s ? s.charAt(0) : '?';
    }

    // Phase 2: 把 page.staticAvatars + page.dynamicAvatars 解析成统一 slot 列表喂 MapAvatarLayer.
    // 资源 URL / rect / fallback char 全部预解析. 与 filter / hover 无关, 仅页/动态 state 影响.
    function buildAvatarLayerSlots(page) {
        var out = [];
        var i;
        var slot;
        var rect;
        var url;
        if (!page) return out;
        var staticSlots = page.staticAvatars || [];
        for (i = 0; i < staticSlots.length; i += 1) {
            slot = staticSlots[i];
            if (!slot || !slot.assetUrl) continue;
            rect = resolveStaticAvatarRect(slot);
            if (!rect) continue;
            out.push({
                id: slot.id || '',
                kind: 'static',
                label: slot.label || '',
                hotspotId: slot.hotspotId || '',
                rect: cloneRect(rect),
                assetUrl: resolveAssetUrl(_snapshotVersion >= 4 ? (_avatarAssetUrls[slot.id] || (showHiddenForAuthor() ? slot.assetUrl : '')) : slot.assetUrl),
                fallbackChar: avatarFallbackChar(slot.label)
            });
        }
        var dynamicSlots = page.dynamicAvatars || [];
        for (i = 0; i < dynamicSlots.length; i += 1) {
            slot = dynamicSlots[i];
            if (!slot) continue;
            url = resolveDynamicAvatarUrl(slot);
            if (!url && !showHiddenForAuthor()) continue;
            rect = resolveDynamicAvatarRect(slot);
            if (!rect) continue;
            out.push({
                id: slot.id || '',
                kind: 'dynamic',
                label: slot.label || '',
                hotspotId: slot.hotspotId || '',
                rect: cloneRect(rect),
                assetUrl: resolveAssetUrl(url),
                fallbackChar: avatarFallbackChar(slot.label)
            });
        }
        return out;
    }

    function buildCanvasStaticAvatars(page) {
        var visibleLookup = buildVisibleLookup(page);
        var slots = page && page.staticAvatars ? page.staticAvatars : [];
        var out = [];
        var i;
        var slot;
        var rect;
        for (i = 0; i < slots.length; i++) {
            slot = slots[i];
            if (slot.hotspotId && !visibleLookup[slot.hotspotId]) continue;
            if (slot.hotspotId && !hotspotIsVisible(slot.hotspotId)) continue;
            if (!slot.assetUrl) continue;
            if (!showHiddenForAuthor() && slot.id && _avatarVisibility.hasOwnProperty(slot.id) && _avatarVisibility[slot.id] === false) continue;
            rect = resolveStaticAvatarRect(slot);
            if (!rect) continue;
            out.push({
                id: slot.id || '',
                label: slot.label || '',
                hotspotId: slot.hotspotId || '',
                assetUrl: resolveAssetUrl(_snapshotVersion >= 4 ? (_avatarAssetUrls[slot.id] || (showHiddenForAuthor() ? slot.assetUrl : '')) : slot.assetUrl),
                rect: cloneRect(rect)
            });
        }
        return out;
    }

    function buildCanvasDynamicAvatars(page) {
        var visibleLookup = buildVisibleLookup(page);
        var slots = page && page.dynamicAvatars ? page.dynamicAvatars : [];
        var out = [];
        var i;
        var slot;
        var assetUrl;
        var rect;
        for (i = 0; i < slots.length; i++) {
            slot = slots[i];
            if (slot.hotspotId && !visibleLookup[slot.hotspotId]) continue;
            if (slot.hotspotId && !hotspotIsVisible(slot.hotspotId)) continue;
            assetUrl = resolveDynamicAvatarUrl(slot);
            if (!assetUrl && !showHiddenForAuthor()) continue;
            rect = resolveDynamicAvatarRect(slot);
            if (!rect) continue;
            out.push({
                id: slot.id || '',
                label: slot.label || '',
                hotspotId: slot.hotspotId || '',
                assetUrl: resolveAssetUrl(assetUrl),
                rect: cloneRect(rect)
            });
        }
        return out;
    }

    function buildCanvasTaskRings(page) {
        var visibleLookup = buildVisibleLookup(page);
        var seen = {};
        var out = [];
        var i;
        var marker;
        var avatarAnchor;
        var anchor;
        if (!page) return out;
        for (i = 0; i < _snapshotMarkers.length; i++) {
            marker = _snapshotMarkers[i];
            if (!marker || marker.kind !== 'taskNpc') continue;
            if (marker.pageId && marker.pageId !== page.id) continue;
            if (marker.hotspotId && !visibleLookup[marker.hotspotId]) continue;
            if (marker.hotspotId && !_taskBadge.byDeliveryHotspot[marker.hotspotId]) continue;
            avatarAnchor = findAvatarAnchorForMarker(marker, visibleLookup);
            anchor = avatarAnchor || resolveFeedbackAnchor(marker);
            if (!anchor) continue;
            var key = (marker.hotspotId || '') + '|' + anchor.x + '|' + anchor.y;
            if (seen[key]) continue;
            seen[key] = true;
            out.push({
                id: marker.id || '',
                hotspotId: marker.hotspotId || '',
                point: clonePoint(anchor),
                // >0 = 命中头像, 交付框套住头像；0 表示回退到地点小框
                avatarRadius: (avatarAnchor && avatarAnchor.radius) || 0
            });
        }
        return out;
    }

    // 当前位置若压到人物，保留房间角标和「在此」，把头像留给交付状态。
    function markerAnchor(marker) {
        var point = resolveFeedbackAnchor(marker);
        if (!point || marker.kind !== 'currentLocation') return point;
        var avatars = buildCanvasStaticAvatars(_activePage).concat(buildCanvasDynamicAvatars(_activePage));
        for (var i = 0; i < avatars.length; i++) {
            var rect = avatars[i].rect;
            if (!avatars[i].assetUrl || !rect) continue;
            var dx = point.x - rect.x - rect.w / 2, dy = point.y - rect.y - rect.h / 2;
            var clearance = Math.max(rect.w, rect.h) / 2 + 23;
            if (dx * dx + dy * dy < clearance * clearance) return null;
        }
        return point;
    }

    function buildCanvasFeedbackMarkers(page) {
        var out = [];
        var i;
        var marker;
        var anchor;
        if (!page) return out;
        for (i = 0; i < _snapshotMarkers.length; i++) {
            marker = _snapshotMarkers[i];
            if (marker && marker.kind === 'taskNpc') continue;
            if (!shouldRenderFeedbackItem(marker)) continue;
            anchor = markerAnchor(marker);
            if (!anchor) continue;
            out.push({
                id: marker.id || '',
                kind: marker.kind || '',
                hotspotId: marker.hotspotId || '',
                point: clonePoint(anchor)
            });
        }
        return out;
    }

    function buildCanvasFeedbackTips(page) {
        var out = [];
        var i;
        var tip;
        var anchor;
        if (!page) return out;
        for (i = 0; i < _snapshotTips.length; i++) {
            tip = _snapshotTips[i];
            if (!shouldRenderFeedbackItem(tip)) continue;
            anchor = resolveFeedbackAnchor(tip);
            if (!anchor) continue;
            out.push({
                id: tip.id || '',
                label: tip.label || '提示',
                tone: tip.tone || '',
                hotspotId: tip.hotspotId || '',
                point: clonePoint(anchor)
            });
        }
        return out;
    }

    function buildCanvasFlashHints(page) {
        var hints = page ? MapPanelData.getPageFlashHints(page.id) : [];
        var out = [];
        var i;
        var hint;
        var anchor;
        for (i = 0; i < hints.length; i++) {
            hint = hints[i];
            if (!shouldRenderFlashHint(hint)) continue;
            anchor = resolveFlashHintAnchor(hint);
            if (!anchor) continue;
            out.push({
                id: hint.id || '',
                label: hint.label || '未开放',
                kind: hint.kind || '',
                tone: hint.tone || '',
                point: clonePoint(anchor)
            });
        }
        return out;
    }

    function cloneRect(rect) {
        if (!rect) return null;
        return {
            x: Number(rect.x) || 0,
            y: Number(rect.y) || 0,
            w: Number(rect.w) || 0,
            h: Number(rect.h) || 0
        };
    }

    function clonePoint(point) {
        if (!point) return null;
        return {
            x: Number(point.x) || 0,
            y: Number(point.y) || 0
        };
    }

    function resetContentFit() {
        _contentFitScale = 1;
        _contentFitOffsetX = 0;
        _contentFitOffsetY = 0;
        _contentFitPadX = 0;
        _contentFitPadY = 0;
        _contentFitPresetId = '';
        _contentFitPresetMeta = null;
        _contentBounds = null;
        _stageViewportWidth = 0;
        _stageViewportHeight = 0;
        if (_contentFitEl) {
            _contentFitEl.style.transform = 'translate3d(0px, 0px, 0) scale(1)';
        }
        syncCanvasStage();
    }

    function applyContentFit(scale, offsetX, offsetY, bounds, stageWidth, stageHeight, fitMeta) {
        if (_authoringEnabled) {
            offsetX = stageWidth / 2 + (offsetX - stageWidth / 2) * _authoringCamera.zoom + _authoringCamera.x;
            offsetY = stageHeight / 2 + (offsetY - stageHeight / 2) * _authoringCamera.zoom + _authoringCamera.y;
            scale *= _authoringCamera.zoom;
        }
        _contentFitScale = scale;
        _contentFitOffsetX = offsetX;
        _contentFitOffsetY = offsetY;
        _contentFitPadX = fitMeta && isFinite(fitMeta.padX) ? roundLayoutValue(fitMeta.padX) : 0;
        _contentFitPadY = fitMeta && isFinite(fitMeta.padY) ? roundLayoutValue(fitMeta.padY) : 0;
        _contentFitPresetId = fitMeta && fitMeta.presetId ? String(fitMeta.presetId) : '';
        _contentFitPresetMeta = fitMeta ? {
            presetId: fitMeta.presetId || '',
            padXRate: roundLayoutValue(fitMeta.padXRate || 0),
            padYRate: roundLayoutValue(fitMeta.padYRate || 0),
            maxScale: roundLayoutValue(fitMeta.maxScale || 1),
            biasX: roundLayoutValue(fitMeta.biasX || 0),
            biasY: roundLayoutValue(fitMeta.biasY || 0)
        } : null;
        _contentBounds = roundLayoutRect(bounds);
        _stageViewportWidth = roundLayoutValue(stageWidth);
        _stageViewportHeight = roundLayoutValue(stageHeight);
        if (_contentFitEl) {
            _contentFitEl.style.transform =
                'translate3d(' + offsetX.toFixed(2) + 'px, ' + offsetY.toFixed(2) + 'px, 0) scale(' + scale.toFixed(4) + ')';
        }
        syncCanvasStage();
        if (_authoringEnabled) document.dispatchEvent(new CustomEvent('map-authoring-layout'));
    }

    function measureContentBounds() {
        if (!_activePage) return null;

        var rects = [];
        var hotspots = getVisibleHotspots(_activePage);
        var scenes = buildCanvasSceneVisuals(_activePage);
        var staticAvatars = buildCanvasStaticAvatars(_activePage);
        var dynamicAvatars = buildCanvasDynamicAvatars(_activePage);
        var i;

        for (i = 0; i < scenes.length; i++) rects.push(scenes[i].rect);
        for (i = 0; i < hotspots.length; i++) {
            // 仅计入实际会渲染的解锁 hotspot；锁定区域不渲染也不参与取景包围盒（剧透防护一致性）
            if (hotspotIsVisible(hotspots[i].id)) {
                rects.push(hotspots[i].rect);
            }
        }
        for (i = 0; i < staticAvatars.length; i++) rects.push(staticAvatars[i].rect);
        for (i = 0; i < dynamicAvatars.length; i++) rects.push(dynamicAvatars[i].rect);
        // 任务环、反馈标记与提示是瞬态叠加层，不参与镜头取景；否则状态推送会导致
        // 同一 page/filter 的倍率和中心跳变。它们仍在稳定场景 bounds 内正常绘制。
        // flash hint（"尚未开放"提示）锚定在锁定区域，不计入取景包围盒 —
        // 还原旧 measureContentBounds 行为（旧版 querySelector 不含 .map-feedback-hint），
        // 否则散布全图的提示会撑大包围盒，使单一解锁区无法自适应放大。

        return scaleBoundsForLayout(unionRects(rects));
    }

    function scaleBoundsForLayout(bounds) {
        var scale = _stageScale || 1;
        if (!bounds) return null;
        return {
            x: bounds.x * scale,
            y: bounds.y * scale,
            w: bounds.w * scale,
            h: bounds.h * scale
        };
    }

    function pointRect(point, w, h) {
        if (!point) return null;
        return {
            x: point.x - w / 2,
            y: point.y - h / 2,
            w: w,
            h: h
        };
    }

    function unionRects(rects) {
        var minX = Infinity;
        var minY = Infinity;
        var maxX = -Infinity;
        var maxY = -Infinity;
        var i;
        var rect;
        for (i = 0; i < rects.length; i++) {
            rect = rects[i];
            if (!rect || rect.w <= 0 || rect.h <= 0) continue;
            minX = Math.min(minX, rect.x);
            minY = Math.min(minY, rect.y);
            maxX = Math.max(maxX, rect.x + rect.w);
            maxY = Math.max(maxY, rect.y + rect.h);
        }
        if (!isFinite(minX) || !isFinite(minY) || !isFinite(maxX) || !isFinite(maxY)) return null;
        return {
            x: minX,
            y: minY,
            w: Math.max(1, maxX - minX),
            h: Math.max(1, maxY - minY)
        };
    }

    function resolveContentFitPreset(pageId, filterId) {
        var preset = {
            id: (pageId || '') + ':' + (filterId || '*'),
            pageId: pageId || '',
            filterId: filterId || '',
            padXRate: 0.055,
            padXMin: 22,
            padXMax: 54,
            padYRate: 0.07,
            padYMin: 20,
            padYMax: 48,
            maxScale: 1.36,
            biasX: 0,
            biasY: 0
        };
        var source = (typeof MapFitPresets !== 'undefined' && MapFitPresets && typeof MapFitPresets.resolve === 'function')
            ? MapFitPresets.resolve(pageId || '', filterId || '')
            : null;
        var numericKeys = ['padXRate', 'padXMin', 'padXMax', 'padYRate', 'padYMin', 'padYMax', 'maxScale', 'biasX', 'biasY'];
        var i;

        if (source) {
            if (source.id) preset.id = String(source.id);
            for (i = 0; i < numericKeys.length; i++) {
                if (isFinite(source[numericKeys[i]])) {
                    preset[numericKeys[i]] = Number(source[numericKeys[i]]);
                }
            }
        }

        preset.padXRate = clamp(preset.padXRate, 0.02, 0.12);
        preset.padYRate = clamp(preset.padYRate, 0.02, 0.12);
        preset.padXMin = clamp(preset.padXMin, 0, 96);
        preset.padXMax = Math.max(preset.padXMin, preset.padXMax);
        preset.padYMin = clamp(preset.padYMin, 0, 96);
        preset.padYMax = Math.max(preset.padYMin, preset.padYMax);
        preset.maxScale = Math.max(1, preset.maxScale);
        preset.biasX = clamp(preset.biasX, -1, 1);
        preset.biasY = clamp(preset.biasY, -1, 1);

        return preset;
    }

    function syncContentFit() {
        if (!_contentFitEl || !_stageEl || !_activePage) return;

        _contentFitEl.style.transform = 'translate3d(0px, 0px, 0) scale(1)';

        var activeFilter = getActiveFilter(_activePage);
        var fitPreset = resolveContentFitPreset(_activePage.id, activeFilter ? activeFilter.id : '');
        var policyFitMax = _stageScalePolicy && isFinite(_stageScalePolicy.contentFitMaxScale)
            ? _stageScalePolicy.contentFitMaxScale
            : fitPreset.maxScale;
        var effectiveFitMax = Math.min(fitPreset.maxScale, policyFitMax);
        var stageRect = _stageEl.getBoundingClientRect();
        var stageWidth = Math.max(0, _stageEl.clientWidth || stageRect.width);
        var stageHeight = Math.max(0, _stageEl.clientHeight || stageRect.height);
        var bounds = measureContentBounds();
        var padX;
        var padY;
        var fitScale;
        var targetWidth;
        var targetHeight;
        var offsetX;
        var offsetY;
        var slackX;
        var slackY;

        if (!stageWidth || !stageHeight) {
            resetContentFit();
            return;
        }

        if (!useAssembledVisuals(_activePage) || !bounds) {
            applyContentFit(1, 0, 0, bounds, stageWidth, stageHeight, {
                presetId: fitPreset.id,
                padX: 0,
                padY: 0,
                padXRate: fitPreset.padXRate,
                padYRate: fitPreset.padYRate,
                maxScale: fitPreset.maxScale,
                biasX: fitPreset.biasX,
                biasY: fitPreset.biasY
            });
            return;
        }

        padX = clamp(stageWidth * fitPreset.padXRate, fitPreset.padXMin, fitPreset.padXMax);
        padY = clamp(stageHeight * fitPreset.padYRate, fitPreset.padYMin, fitPreset.padYMax);
        fitScale = Math.max(
            1,
            Math.min(
                (stageWidth - (padX * 2)) / bounds.w,
                (stageHeight - (padY * 2)) / bounds.h,
                effectiveFitMax
            )
        );

        if (!isFinite(fitScale) || fitScale <= 0) {
            fitScale = 1;
        }

        targetWidth = bounds.w * fitScale;
        targetHeight = bounds.h * fitScale;
        offsetX = ((stageWidth - targetWidth) / 2) - (bounds.x * fitScale);
        offsetY = ((stageHeight - targetHeight) / 2) - (bounds.y * fitScale);
        slackX = Math.max(0, stageWidth - targetWidth - (padX * 2));
        slackY = Math.max(0, stageHeight - targetHeight - (padY * 2));
        offsetX += (slackX * 0.5) * fitPreset.biasX;
        offsetY += (slackY * 0.5) * fitPreset.biasY;

        applyContentFit(fitScale, offsetX, offsetY, bounds, stageWidth, stageHeight, {
            presetId: fitPreset.id,
            padX: padX,
            padY: padY,
            padXRate: fitPreset.padXRate,
            padYRate: fitPreset.padYRate,
            maxScale: effectiveFitMax,
            biasX: fitPreset.biasX,
            biasY: fitPreset.biasY
        });
    }

    function describeDomRect(rect) {
        if (!rect) return null;
        return {
            x: roundLayoutValue(rect.left),
            y: roundLayoutValue(rect.top),
            w: roundLayoutValue(rect.width),
            h: roundLayoutValue(rect.height)
        };
    }

    function emitLayoutDiagnostic(reason, extra) {
        if (!_debugTelemetryEnabled || !_activePage || !_stageEl || !_stageShellEl || typeof Bridge === 'undefined' || !Bridge || typeof Bridge.send !== 'function') return;

        var activeFilter = getActiveFilter(_activePage);
        var visualViewport = (typeof window !== 'undefined' && window.visualViewport) ? window.visualViewport : null;
        var payload = {
            reason: reason || 'layout_sync',
            activePageId: _activePage.id,
            activeFilterId: activeFilter ? activeFilter.id : null,
            currentHotspotId: _currentHotspotId,
            stageScale: roundLayoutValue(_stageScale),
            stageScalePolicy: _stageScalePolicy,
            contentFitScale: roundLayoutValue(_contentFitScale),
            contentFitOffsetX: roundLayoutValue(_contentFitOffsetX),
            contentFitOffsetY: roundLayoutValue(_contentFitOffsetY),
            contentFitPadX: _contentFitPadX,
            contentFitPadY: _contentFitPadY,
            activeFitPresetId: _contentFitPresetId,
            contentFitPreset: _contentFitPresetMeta,
            stageViewportWidth: _stageViewportWidth,
            stageViewportHeight: _stageViewportHeight,
            compactMode: !!(_el && _el.classList.contains('is-compact')),
            contentCoverageX: _contentBounds && _stageViewportWidth
                ? roundLayoutValue((_contentBounds.w * _contentFitScale) / _stageViewportWidth)
                : 0,
            contentCoverageY: _contentBounds && _stageViewportHeight
                ? roundLayoutValue((_contentBounds.h * _contentFitScale) / _stageViewportHeight)
                : 0,
            windowInnerWidth: (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 0,
            windowInnerHeight: (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 0,
            visualViewportWidth: visualViewport ? roundLayoutValue(visualViewport.width) : 0,
            visualViewportHeight: visualViewport ? roundLayoutValue(visualViewport.height) : 0,
            bodyClientWidth: _bodyEl ? _bodyEl.clientWidth : 0,
            bodyClientHeight: _bodyEl ? _bodyEl.clientHeight : 0,
            shellClientWidth: _stageShellEl ? _stageShellEl.clientWidth : 0,
            shellClientHeight: _stageShellEl ? _stageShellEl.clientHeight : 0,
            stageClientWidth: _stageEl ? _stageEl.clientWidth : 0,
            stageClientHeight: _stageEl ? _stageEl.clientHeight : 0,
            contentBounds: _contentBounds
        };

        if (extra) {
            var key;
            for (key in extra) {
                if (Object.prototype.hasOwnProperty.call(extra, key)) {
                    payload[key] = extra[key];
                }
            }
        }

        Bridge.send({
            type: 'debug',
            scope: 'map_layout',
            payload: payload
        });
    }

    function initLayoutWatcher() {
        if (_layoutObserver || !_el || !_bodyEl) return;

        if (typeof ResizeObserver !== 'undefined') {
            _layoutObserver = new ResizeObserver(function() {
                handleViewportLayoutChange('resize_observer');
            });
            _layoutObserver.observe(_el);
            _layoutObserver.observe(_bodyEl);
            if (_stageShellEl) _layoutObserver.observe(_stageShellEl);
            if (_railEl) _layoutObserver.observe(_railEl);
        }

        if (!_windowResizeBound && typeof window !== 'undefined' && window.addEventListener) {
            if (!_windowResizeHandler) {
                _windowResizeHandler = function() {
                    handleViewportLayoutChange('window_resize');
                };
            }
            _windowResizeBound = true;
            window.addEventListener('resize', _windowResizeHandler);
        }
        if (!_visualViewportResizeBound && typeof window !== 'undefined' && window.visualViewport && window.visualViewport.addEventListener) {
            if (!_visualViewportResizeHandler) {
                _visualViewportResizeHandler = function() {
                    handleViewportLayoutChange('visual_viewport_resize');
                };
            }
            _visualViewportResizeBound = true;
            window.visualViewport.addEventListener('resize', _visualViewportResizeHandler);
        }
    }

    function handleViewportLayoutChange(reason) {
        var layoutReason = (typeof reason === 'string' && reason) ? reason : 'external_resize';
        markStageInteracting();
        scheduleLayoutSync(layoutReason);
        scheduleSettledLayoutSync(layoutReason + ':settled');
    }

    // 滑动 / resize 期临时给 stage 打 is-resizing 类, CSS 借此关掉父级 filter graph 与 scene-node 装饰层。
    // 每次触发都 push 一次 140ms timer (略大于 settled sync 的 110ms), 停手后才清掉, 避免连续 resize 期间反复 add/remove。
    function markStageInteracting() {
        if (!_stageEl) return;
        _stageEl.classList.add('is-resizing');
        if (_resizingClassTimer) clearTimeout(_resizingClassTimer);
        _resizingClassTimer = setTimeout(function() {
            _resizingClassTimer = 0;
            if (_stageEl) _stageEl.classList.remove('is-resizing');
        }, 140);
    }

    function scheduleLayoutSync(reason) {
        if (!_activePage || !_bodyEl || !_stageEl) return;
        _layoutPendingReason = (typeof reason === 'string' && reason) ? reason : (_layoutPendingReason || 'layout_sync');
        if (_layoutRaf) return;

        _layoutRaf = (typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame
            : function(cb) { return setTimeout(cb, 16); })(function() {
                var layoutReason = _layoutPendingReason || 'layout_sync';
                _layoutRaf = 0;
                _layoutPendingReason = '';
                syncStageLayout(layoutReason);
            });
    }

    function scheduleSettledLayoutSync(reason) {
        if (!_activePage || !_bodyEl || !_stageEl) return;
        if (_layoutSettleTimer) {
            clearTimeout(_layoutSettleTimer);
        }
        _layoutSettleTimer = setTimeout(function() {
            _layoutSettleTimer = 0;
            scheduleLayoutSync((typeof reason === 'string' && reason) ? reason : 'layout_settled');
        }, 110);
    }

    function syncStageLayout(reason) {
        if (!_activePage || !_bodyEl || !_stageEl || !_stageShellEl) return;

        // shell 是 body 内 stage 的直接父容器 (与 rail 平铺), shell 的 contentBox 才是 stage 可用空间;
        // 直接读 body 会把 rail 宽度也算进去, 导致 stage 超出 shell 再回头引发横向/纵向溢出。
        var shellRect = _stageShellEl.getBoundingClientRect();
        var bodyStyle = window.getComputedStyle ? window.getComputedStyle(_bodyEl) : null;
        var bodyPaddingTop = bodyStyle ? (parseFloat(bodyStyle.paddingTop) || 0) : 0;
        var bodyPaddingBottom = bodyStyle ? (parseFloat(bodyStyle.paddingBottom) || 0) : 0;
        var bodyAvailableHeight = Math.max(0, (_bodyEl.clientHeight || 0) - bodyPaddingTop - bodyPaddingBottom);
        var availableWidth = Math.max(320, Math.floor(_stageShellEl.clientWidth || shellRect.width));
        var availableHeight = Math.max(220, Math.floor(Math.max(_stageShellEl.clientHeight || 0, shellRect.height || 0, bodyAvailableHeight)));
        var activeFilter = getActiveFilter(_activePage);
        var fitPreset = resolveContentFitPreset(_activePage.id, activeFilter ? activeFilter.id : '');
        var capability = (typeof MapFitPresets !== 'undefined' && MapFitPresets && typeof MapFitPresets.resolveCapability === 'function')
            ? MapFitPresets.resolveCapability(_activePage.id, activeFilter ? activeFilter.id : '')
            : null;
        if (typeof MapDefinitionData !== 'undefined' && MapDefinitionData.version >= 2) {
            var pageCapabilities = (MapDefinitionData.assetCapabilities || {})[_activePage.id] || {};
            capability = pageCapabilities[activeFilter ? activeFilter.id : '*'] || pageCapabilities['*'] || { sourceRatio: 1, verified: false };
        }
        _stageScalePolicy = (typeof MapScalePolicy !== 'undefined' && MapScalePolicy && typeof MapScalePolicy.resolve === 'function')
            ? MapScalePolicy.resolve({
                pageWidth: _activePage.width,
                pageHeight: _activePage.height,
                availableWidth: availableWidth,
                availableHeight: availableHeight,
                dpr: (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1,
                lowEffects: isLowEffectsMode(),
                sourceRatio: capability ? capability.sourceRatio : 1,
                fitMaxScale: fitPreset.maxScale
            })
            : null;
        _stageScale = _stageScalePolicy ? _stageScalePolicy.stageScale : Math.min(
            availableWidth / _activePage.width,
            availableHeight / _activePage.height,
            1.3
        );

        _stageEl.style.width = Math.round(_activePage.width * _stageScale) + 'px';
        _stageEl.style.height = Math.round(_activePage.height * _stageScale) + 'px';
        syncContentFit();
        layoutCaptions();
        _el.classList.toggle('is-compact', _stageScale < 0.985);
        emitLayoutDiagnostic(reason || 'layout_sync', {
            availableWidth: availableWidth,
            availableHeight: availableHeight,
            bodyAvailableHeight: roundLayoutValue(bodyAvailableHeight),
            widthScale: _stageScalePolicy ? _stageScalePolicy.widthScale : roundLayoutValue(availableWidth / _activePage.width),
            heightScale: _stageScalePolicy ? _stageScalePolicy.heightScale : roundLayoutValue(availableHeight / _activePage.height),
            stageScalePolicy: _stageScalePolicy,
            shellRect: describeDomRect(shellRect),
            stageRect: describeDomRect(_stageEl.getBoundingClientRect()),
            bodyRect: describeDomRect(_bodyEl.getBoundingClientRect())
        });
    }

    function showError(errorText) {
        setLoading(false);
        _errorTextEl.textContent = normalizeError(errorText);
        _errorEl.style.display = 'flex';
        var A = typeof window !== 'undefined' ? window.BootstrapAudio : null;
        if (A && typeof A.cue === 'function') A.cue('illegal');
    }

    function hideError() {
        _errorEl.style.display = 'none';
        _errorTextEl.textContent = '';
    }

    function normalizeError(errorText) {
        switch (String(errorText || '')) {
            case 'map_return_stale': return '关卡状态已变化，请按当前提示重试返回。';
            case 'return_in_progress': return '正在处理返回，请稍候。';
            case 'return_base_unavailable': return '当前不能返回，请按地图提示完成当前流程。';
            case 'settlement_prepare_failed': return '结算或保存尚未成功，已保留本次奖励，请稍后重试返回。';
            case 'save_failed': return '保存尚未成功，请稍后重试返回。';
            case 'transition_failed': return '场景切换未完成，请重试返回；本次奖励已保留。';
            case 'return_base_failed': return '返回尚未完成，请稍后重试。';
            case 'outcome_unknown': return '正在核对返回结果，请勿重复撤退。';
            case 'timeout': return '启动器等待地图状态响应超时。';
            case 'disconnected': return '当前未连接到游戏运行时。';
            case 'invalid_target': return '目标区域无效或暂不可达。';
            case 'map_domain_not_ready':
            case 'game_not_ready': return '游戏地图状态尚未就绪，请稍后刷新。';
            case 'map_facts_stale':
            case 'stale_facts':
            case 'invalid_session': return '地图或任务状态已变化，请刷新后重试。';
            case 'navigation_busy': return '正在切换场景，请等待当前跳转完成。';
            case 'npc_absent': return '该人物当前不在目标驻点，请查看剧情条件。';
            case 'ambiguous_placement': return '该人物当前有多个驻点，请直接在大地图中手动前往。';
            case 'world_binding_required': return '该人物对应的场景暂未开放一键前往。';
            case 'not_navigable': return '当前暂不能前往，请刷新地图查看地点和人物条件。';
            case 'stage_run_active':
            case 'combat_active': return '当前仍在战斗流程中，请先按正常流程返回。';
            case 'pending_stage_settlement': return '上一关结算尚未完成，请关闭地图查看结算状态；若仍无响应，请导出诊断包反馈。';
            case 'canvas_unavailable': return '当前运行环境不支持地图画面渲染。';
            default: return '暂时无法取得地图状态，请刷新；若持续失败，请退出启动器后重新打开。';
        }
    }

    function toPercent(value, total) {
        return ((value / total) * 100).toFixed(3) + '%';
    }

    function escHtml(s) {
        return String(s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function getDebugState() {
        var hotspots = _activePage ? getVisibleHotspots(_activePage) : [];
        var activeFilter = _activePage ? getActiveFilter(_activePage) : null;
        var visibleHotspotIds = [];
        var enabledHotspotIds = [];
        var lockedHotspotIds = [];
        var stageSelectHotspotIds = [];
        var taskStageSelectHotspotIds = [];
        var i;

        for (i = 0; i < hotspots.length; i++) {
            visibleHotspotIds.push(hotspots[i].id);
            if (_enabledLookup[hotspots[i].id]) {
                enabledHotspotIds.push(hotspots[i].id);
            } else {
                lockedHotspotIds.push(hotspots[i].id);
            }
            if (resolveStageSelectEntryForHotspot(hotspots[i])) {
                stageSelectHotspotIds.push(hotspots[i].id);
                if (_taskBadge.byStageHotspot[hotspots[i].id]) {
                    taskStageSelectHotspotIds.push(hotspots[i].id);
                }
            }
        }

        var state = {
            isOpen: Panels.isOpen(),
            activePageId: _activePage ? _activePage.id : null,
            activeFilterId: activeFilter ? activeFilter.id : null,
            title: _activePage ? _activePage.title : '',
            summary: _pageSummaryEl ? _pageSummaryEl.textContent : '',
            loadingVisible: !!(_loadingEl && _loadingEl.style.display !== 'none'),
            errorVisible: !!(_errorEl && _errorEl.style.display !== 'none'),
            errorText: _errorTextEl ? _errorTextEl.textContent : '',
            visibleHotspotIds: visibleHotspotIds,
            enabledHotspotIds: enabledHotspotIds,
            lockedHotspotIds: lockedHotspotIds,
            stageSelectHotspotIds: stageSelectHotspotIds,
            taskStageSelectHotspotIds: taskStageSelectHotspotIds,
            stageSelectBusyHotspotId: _stageSelectBusyHotspotId,
            navigationLocked: _navigationLocked,
            navigationLockReason: _navigationLockReason,
            dynamicAvatarState: _dynamicAvatarState,
            unlockFlags: _unlockFlags,
            currentHotspotId: _currentHotspotId,
            focusHotspotId: getFocusHotspotId(_activePage),
            activeViewMode: getActiveViewMode(_activePage),
            renderMode: _activePage && _activePage.renderMode ? _activePage.renderMode : 'background',
            sceneVisualCount: _activePage ? buildCanvasSceneVisuals(_activePage).length : 0,
            canvasRequestedRevision: _canvasRevision,
            stageScale: _stageScale,
            stageScalePolicy: _stageScalePolicy,
            contentFitScale: _contentFitScale,
            contentFitOffsetX: roundLayoutValue(_contentFitOffsetX),
            contentFitOffsetY: roundLayoutValue(_contentFitOffsetY),
            contentFitPadX: _contentFitPadX,
            contentFitPadY: _contentFitPadY,
            activeFitPresetId: _contentFitPresetId,
            contentFitPreset: _contentFitPresetMeta,
            contentBounds: _contentBounds,
            stageViewportWidth: _stageViewportWidth,
            stageViewportHeight: _stageViewportHeight,
            contentCoverageX: _contentBounds && _stageViewportWidth
                ? roundLayoutValue((_contentBounds.w * _contentFitScale) / _stageViewportWidth)
                : 0,
            contentCoverageY: _contentBounds && _stageViewportHeight
                ? roundLayoutValue((_contentBounds.h * _contentFitScale) / _stageViewportHeight)
                : 0,
            compactMode: !!(_el && _el.classList.contains('is-compact')),
            flashHintIds: _activePage ? MapPanelData.getPageFlashHints(_activePage.id).filter(function(item) {
                return shouldRenderFlashHint(item);
            }).map(function(item) { return item.id; }) : [],
            markerIds: (_snapshotMarkers || []).map(function(item) { return item.id; }),
            tipIds: (_snapshotTips || []).map(function(item) { return item.id; }),
            taskRings: _activePage ? buildCanvasTaskRings(_activePage) : [],
            taskBadge: _taskBadge,
            coordinateReadout: cloneCoordinateReadout(_lastCoordinateReadout)
        };
        if (_canvasRenderer && _canvasRenderer.getDebugState) {
            var canvasDebug = _canvasRenderer.getDebugState();
            var key;
            for (key in canvasDebug) {
                if (Object.prototype.hasOwnProperty.call(canvasDebug, key)) {
                    state[key] = canvasDebug[key];
                }
            }
        } else {
            state.renderer = 'canvas';
            state.canvasReady = false;
            state.canvasPendingAssets = 0;
            state.canvasDrawCount = 0;
        }
        if (typeof MapSceneVisualLayer !== 'undefined' && MapSceneVisualLayer.debugState) {
            state.sceneVisualLayer = MapSceneVisualLayer.debugState();
        }
        if (typeof MapAvatarLayer !== 'undefined' && MapAvatarLayer.debugState) {
            state.avatarLayer = MapAvatarLayer.debugState();
        }
        return state;
    }

    Bridge.on('panel_resp', function(data) {
        if (!data || data.panel !== 'map') return;
        var cb = _pendingReq[data.callId];
        if (cb) cb(data);
    });

    return {
        authoring: _authoringEnabled ? {
            setFilter: function(id) { setActiveFilter(id); },
            setDefinition: function(definition, snapshot, rasterScale, viewMode) {
                _authoringViewMode = viewMode === 'author' ? 'author' : 'player';
                _el.setAttribute('data-authoring-view', _authoringViewMode);
                if (typeof MapHittestEngine !== 'undefined') MapHittestEngine.discardAll();
                MapDefinitionData = definition;
                MapAvatarSourceData = MapAvatarSourceData.create(definition);
                MapPanelData = MapPanelData.create(definition);
                MapManifest = MapPanelData.exportManifest();
                _authoringRasterScale = Math.max(0.5, Math.min(3, Number(rasterScale) || 1));
                resetCanvasRenderCache();
                buildPageTabs();
                _requestedInitialPageId = snapshot.defaultPageId;
                applySnapshot(snapshot);
                setLoading(false);
            },
            setCamera: function(camera) {
                _authoringCamera = { zoom: Math.max(0.5, Math.min(6, Number(camera.zoom) || 1)), x: Number(camera.x) || 0, y: Number(camera.y) || 0 };
                syncStageLayout('authoring_camera');
            },
            getView: function() {
                var filter = getActiveFilter(_activePage);
                return { pageId: _activePage && _activePage.id, filterId: filter && filter.id, viewMode: _authoringViewMode,
                    visibleInScenario: !!(_activePage && pageHasAnyEnabled(_activePage.id)), scale: _stageScale * _contentFitScale,
                    offsetX: _contentFitOffsetX, offsetY: _contentFitOffsetY,
                    width: _stageEl && _stageEl.clientWidth, height: _stageEl && _stageEl.clientHeight,
                    camera: { zoom: _authoringCamera.zoom, x: _authoringCamera.x, y: _authoringCamera.y } };
            }
        } : null,
        _debugGetState: getDebugState,
        _debugApplySnapshot: applySnapshot,
        _debugSetFilter: setActiveFilter,
        _debugRequestSnapshot: requestSnapshot,
        _debugSyncLayout: syncStageLayout,
        _debugFlushCoordinateReadout: flushPendingCoordinateReadoutForDebug,
        _debugResetStageSelectHotspotIndex: function() { _stageSelectHotspotIndex = null; }
    };
})();
