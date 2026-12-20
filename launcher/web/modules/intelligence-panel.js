/**
 * IntelligencePanel — 情报详情 Web 测试面板。
 *
 * 第一阶段只读取 legacy txt 数据，由 C# IntelligenceTask 返回真实字典和分页文本。
 */
var IntelligencePanel = (function() {
    'use strict';

    var _el, _refs;
    var _catalog = [];
    var _catalogByName = {};
    var _bundleByName = {};
    var _snapshot = null;
    var _reqSeq = 0;
    var _pending = {};
    var _selectedPage = 0;
    var _showPlain = true;
    var _currentItemName = '资料';
    var _currentValue = 99;
    var _decryptLevel = 10;
    var _pcName = '测试玩家';
    var _debugMode = false;
    var _runtimeMode = false;
    var _drawerCollapsed = false;
    var _pagePopupOpen = false;
    var _tooltipCache = {};
    var _tooltipScope = null;
    var _resizeObserver = null;
    var _keyHandler = null;
    var _outsideClickHandler = null;
    var _panelInstanceId = '';
    var _canReturnCharacterBuild = false;
    var _returnNavigationTimer = null;
    var _leeStory = null;
    var _cowboyTest = null;
    
    var _glossaryCatalog = [];          // 名词列表（已按 requires 过滤）
    var _glossaryLockedCount = 0;       // 因条件未满足仍隐藏的名词数
    var _glossaryPages = [];            // 当前名词已解锁页（{pageKey, blocks, unlocked:true}）
    var _glossaryLockedPages = 0;       // 当前名词仍未解锁的页数
    var _currentViewMode = 'intel';    // 'intel'、'glossary' 或 'bestiary'
    var _currentGlossaryTerm = '';
    var _glossarySnapshot = null;      // 当前名词的快照数据
    var _bestiaryCatalog = [];
    var _bestiaryCollapsed = {};
    var _currentBestiaryName = '';
    var _catalogTab = 'items';         // 右侧目录 tab：'items' 情报物品 / 'glossary' 专有名词 / 'bestiary' 怪物图集
    var _scaleHandle = null;           // 共享 PanelScale.attach 句柄（T3）；不可用时回退自有实现

    // 沉浸全屏化（2026-06-11）：设计画布从 1180×790（aspect 1.494，宽屏下左右柱箱）
    // 改为 1404×790（=790×16/9，严格 16:9 保字号密度）。
    // 2026-07-17 对齐双栏工作台家族：缩放改由共享 PanelScale.attach 驱动（写 --panel-scale），
    // 自有 fitPanelToParent/updateFitScale 仅在 PanelScale 缺失时兜底；画布保持 1404×790
    // （阅读面板非 1024×576 工作台几何，但共享同一缩放 primitive 与 --panel-scale 语义）。
    var DESIGN_WIDTH = 1404;
    var DESIGN_HEIGHT = 790;

    Panels.register('intelligence', {
        create: createDOM,
        onOpen: onOpen,
        onClose: onClose,
        onRequestClose: doClose
    });

    Bridge.on('panel_resp', function(data) {
        if (!data || data.panel !== 'intelligence') return;
        var request = _pending[data.callId];
        if (!request) return;
        delete _pending[data.callId];
        request.callback(data);
    });

    function createDOM() {
        _el = document.createElement('div');
        _el.className = 'intelligence-panel';
        // T3：以 archive skin 身份注册进双栏工作台皮肤家族（档案金独立 accent，见 panels.css token 块）
        _el.setAttribute('data-workbench-skin', 'archive');
        _el.innerHTML =
            '<div class="intel-shell" data-feedback-host data-feedback-theme="paper">' +
                '<header class="intel-header" data-feedback-anchor>' +
                    '<div class="intel-icon-wrap"><img class="intel-icon" alt=""><span class="intel-icon-placeholder">?</span></div>' +
                    '<div class="intel-heading">' +
                        '<div class="intel-name">未选择</div>' +
                        '<div class="intel-meta"></div>' +
                    '</div>' +
                    '<button class="intel-return-character-btn" type="button" hidden>← 返回装备</button>' +
                    '<div class="intel-progress-box">' +
                        '<div class="intel-progress-label">收集进度</div>' +
                        '<div class="intel-progress-value"></div>' +
                    '</div>' +
                    '<button class="intel-close-btn" type="button" title="关闭" aria-label="关闭"></button>' +
                '</header>' +
                '<main class="intel-reader">' +
                    '<div class="intel-status"></div>' +
                    '<article class="intel-content"></article>' +
                '</main>' +
                // T2（2026-07-17）：专有名词从独立左栏并入右侧目录 tab，省下的 240px 还给阅读区
                '<aside class="intel-catalog-panel" aria-label="情报目录">' +
                    '<button class="intel-catalog-toggle" type="button" title="收纳情报栏" aria-label="收纳情报栏"><span class="intel-catalog-toggle-mark"></span></button>' +
                    '<div class="intel-catalog-body">' +
                        '<div class="intel-catalog-tabs" role="tablist">' +
                            '<button class="intel-catalog-tab active" type="button" role="tab" data-tab="items" aria-selected="true">情报物品<span class="intel-catalog-count"></span></button>' +
                            '<button class="intel-catalog-tab" type="button" role="tab" data-tab="glossary" aria-selected="false">专有名词<span class="intel-glossary-count"></span></button>' +
                            '<button class="intel-catalog-tab" type="button" role="tab" data-tab="bestiary" aria-selected="false">怪物图集<span class="intel-bestiary-count"></span></button>' +
                        '</div>' +
                        '<div class="intel-catalog-list" role="tabpanel"></div>' +
                        '<div class="intel-glossary-list" role="tabpanel" hidden></div>' +
                        '<div class="intel-glossary-list intel-bestiary-list" role="tabpanel" hidden></div>' +
                    '</div>' +
                '</aside>' +
                '<footer class="intel-footer">' +
                    '<button class="intel-prev-btn" type="button" title="上一页" aria-label="上一页"><span class="intel-arrow-left"></span></button>' +
                    '<button class="intel-next-btn" type="button" title="下一页" aria-label="下一页"><span class="intel-arrow-right"></span></button>' +
                    '<div class="intel-page-jumper">' +
                        '<button class="intel-page-indicator" type="button" title="点击展开页码列表" aria-haspopup="listbox" aria-expanded="false">' +
                            '<span class="intel-page-current">1</span>' +
                            '<span class="intel-page-sep">/</span>' +
                            '<span class="intel-page-total">0</span>' +
                            '<span class="intel-page-unit">页</span>' +
                            '<span class="intel-page-chevron" aria-hidden="true"></span>' +
                        '</button>' +
                        '<div class="intel-page-strip" hidden role="listbox" aria-label="页码列表">' +
                            '<div class="intel-page-list"></div>' +
                        '</div>' +
                    '</div>' +
                    '<button class="intel-toggle-btn" type="button">密文视图</button>' +
                '</footer>' +
                // ── DEV-ONLY 浮窗：absolute 定位，作为 .intel-shell 的子节点跟随 shell 的
                //    transform:scale，这样所有视口下相对 catalog/footer 的位置都稳定。
                //    脱离 grid 流，dev/prod 模式下 reader/header/footer 几何完全一致。
                //    正式版只需在 createDOM 阶段不挂载该 aside（或 _debugMode=false 时）即可，
                //    无需移除任何 CSS 规则、无需重排 .intel-shell 的 grid template。
                '<aside class="intel-devbar" hidden role="complementary" aria-label="开发参数">' +
                    '<div class="intel-dev-label">DEV · 测试参数</div>' +
                    '<div class="intel-field-row">' +
                        '<label class="intel-field">收集值<input class="intel-value-input" type="number" min="0"></label>' +
                        '<label class="intel-field">解密等级<input class="intel-decrypt-input" type="number" min="0"></label>' +
                    '</div>' +
                    '<button class="intel-refresh-btn" type="button">刷新</button>' +
                '</aside>' +
            '</div>';

        _refs = {
            devbar: _el.querySelector('.intel-devbar'),
            valueInput: _el.querySelector('.intel-value-input'),
            decryptInput: _el.querySelector('.intel-decrypt-input'),
            refreshBtn: _el.querySelector('.intel-refresh-btn'),
            pageList: _el.querySelector('.intel-page-list'),
            pageStrip: _el.querySelector('.intel-page-strip'),
            pageCurrent: _el.querySelector('.intel-page-current'),
            pageTotal: _el.querySelector('.intel-page-total'),
            icon: _el.querySelector('.intel-icon'),
            iconPlaceholder: _el.querySelector('.intel-icon-placeholder'),
            name: _el.querySelector('.intel-name'),
            meta: _el.querySelector('.intel-meta'),
            progress: _el.querySelector('.intel-progress-value'),
            progressBox: _el.querySelector('.intel-progress-box'),
            status: _el.querySelector('.intel-status'),
            content: _el.querySelector('.intel-content'),
            pageIndicator: _el.querySelector('.intel-page-indicator'),
            toggleBtn: _el.querySelector('.intel-toggle-btn'),
            prevBtn: _el.querySelector('.intel-prev-btn'),
            nextBtn: _el.querySelector('.intel-next-btn'),
            returnCharacterBtn: _el.querySelector('.intel-return-character-btn'),
            closeBtn: _el.querySelector('.intel-close-btn'),
            catalogPanel: _el.querySelector('.intel-catalog-panel'),
            catalogToggle: _el.querySelector('.intel-catalog-toggle'),
            catalogTabs: _el.querySelectorAll('.intel-catalog-tab'),
            catalogList: _el.querySelector('.intel-catalog-list'),
            catalogCount: _el.querySelector('.intel-catalog-count'),
            glossaryList: _el.querySelector('.intel-glossary-list'),
            glossaryCount: _el.querySelector('.intel-glossary-count'),
            bestiaryList: _el.querySelector('.intel-bestiary-list'),
            bestiaryCount: _el.querySelector('.intel-bestiary-count'),
            shell: _el.querySelector('.intel-shell')
        };

        _refs.icon.addEventListener('error', function() {
            _refs.icon.removeAttribute('src');
            _refs.icon.style.display = 'none';
            _refs.iconPlaceholder.style.display = '';
        });
        _refs.valueInput.addEventListener('change', readInputsAndRefresh);
        _refs.decryptInput.addEventListener('change', readInputsAndRefresh);
        _refs.refreshBtn.addEventListener('click', readInputsAndRefresh);
        _refs.prevBtn.addEventListener('click', function() { movePage(-1); });
        _refs.nextBtn.addEventListener('click', function() { movePage(1); });
        _refs.toggleBtn.addEventListener('click', function() {
            _showPlain = !_showPlain;
            renderPage();
        });
        _refs.closeBtn.addEventListener('click', doClose);
        _refs.returnCharacterBtn.addEventListener('click', requestCharacterBuild);
        _refs.catalogToggle.addEventListener('click', toggleCatalogDrawer);

        // 显式 click toggle —— 不挂 hover，避免「只想点 prev/next」的玩家被误触发。
        // 不依赖 input 输入路径（WebView2 + ghost-input 架构下 input typing 不可靠）。
        _refs.pageIndicator.addEventListener('click', function(e) {
            e.stopPropagation();
            togglePageStrip();
        });
        _refs.pageStrip.addEventListener('click', function(e) { e.stopPropagation(); });

        Array.prototype.forEach.call(_refs.catalogTabs, function(tab) {
            tab.addEventListener('click', function(e) {
                setCatalogTab(e.currentTarget.getAttribute('data-tab'));
            });
        });

        return _el;
    }

    function setCatalogTab(tab) {
        if (tab !== 'glossary' && tab !== 'bestiary') tab = 'items';
        _catalogTab = tab;
        Array.prototype.forEach.call(_refs.catalogTabs, function(el) {
            var active = el.getAttribute('data-tab') === tab;
            el.classList.toggle('active', active);
            el.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        _refs.catalogList.hidden = tab !== 'items';
        _refs.glossaryList.hidden = tab !== 'glossary';
        _refs.bestiaryList.hidden = tab !== 'bestiary';
        if (tab === 'glossary') {
            if (_currentViewMode === 'bestiary' && _glossarySnapshot) {
                _currentViewMode = 'glossary';
                renderGlossaryContent();
            }
            requestGlossaryCatalog();
        } else if (tab === 'bestiary') {
            requestBestiaryCatalog();
        } else if (_currentViewMode === 'bestiary') {
            _currentViewMode = 'intel';
            if (_snapshot) renderSnapshot();
        }
    }

    function onOpen(el, initData) {
        clearLeeEntryRequest();
        _snapshot = null;
        _bundleByName = {};
        _selectedPage = 0;
        _showPlain = true;
        _currentViewMode = 'intel';
        _bestiaryCatalog = [];
        _bestiaryCollapsed = {};
        _currentBestiaryName = '';

        initData = initData || {};
        _panelInstanceId = typeof initData.panelInstanceId === 'string'
            ? initData.panelInstanceId : '';
        if (window.LeeStoryEntry) {
            _leeStory = new window.LeeStoryEntry({instance:_panelInstanceId,
                prepare:function(done) { return sendRequest('open_lee_story', {itemName:'黑龙令',pageKey:'5',panelInstanceId:_panelInstanceId}, done); },
                status:function(text) { if (_refs) _refs.status.textContent = text; },
                close:function() { doClose(true); }});
            _cowboyTest = new window.LeeStoryEntry({
                instance:_panelInstanceId,
                target:'cowboy-test',
                entryFlag:'cowboyEntry',
                card:{
                    kicker:'牛仔测试关卡',
                    title:'40 级主角牛仔 · 长枪实测',
                    desc:'使用 40 级主角牛仔进入靶场，初始配备 AK47 与 5 个突击步枪通用弹药，迎战若干僵尸。',
                    note:'本测试在独立临时槽位运行，不影响原角色存档与物资；结束后可随时返回原角色。',
                    buttonText:'进入测试关卡',
                    enteringText:'正在进入牛仔测试关卡…'
                },
                prepare:function(done) { return sendRequest('open_cowboy_test', {itemName:'牛仔的笔记本',pageKey:'1',panelInstanceId:_panelInstanceId}, done); },
                status:function(text) { if (_refs) _refs.status.textContent = text; },
                close:function() { doClose(true); }
            });
        }
        _canReturnCharacterBuild = initData.canReturnCharacterBuild === true
            && initData.navigationOrigin === 'character_build'
            && !!_panelInstanceId;
        _currentItemName = initData.itemName || '资料';
        _currentValue = Number(initData.value);
        if (isNaN(_currentValue)) _currentValue = 99;
        _decryptLevel = Number(initData.decryptLevel);
        if (isNaN(_decryptLevel)) _decryptLevel = 10;
        _pcName = initData.pcName || '测试玩家';
        _debugMode = initData.debug === true || initData.mode === 'dev';
        _runtimeMode = initData.mode === 'prod' || (initData.source === 'runtime' && !_debugMode);
        _tooltipCache = {};
        if (_tooltipScope) _tooltipScope.dispose();
        _tooltipScope = (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.createScope)
            ? PanelTooltip.createScope('intelligence-catalog', {profile:'dense-inspect'}) : null;
        setCatalogTab('items');
        // T3：尽早挂共享 PanelScale（必须在任何 showLoading/scheduleScaleUpdate 调用之前），
        // 否则早期 scheduleScaleUpdate 会走兑底 updateFitScale 给 _el 写死内联宽高，冻结面板几何。
        // panel-scale.js 未加载（极端场景）才回退自有 bindScaleWatcher/updateFitScale（写 --intel-scale）。
        _scaleHandle = (typeof PanelScale !== 'undefined' && PanelScale && PanelScale.attach)
            ? PanelScale.attach(_refs.shell, DESIGN_WIDTH, DESIGN_HEIGHT)
            : null;
        if (_scaleHandle) {
            // 防御：panel._el 跨 open 缓存，若历史上兑底路径写过内联几何，在此清除
            _el.style.width = '';
            _el.style.height = '';
        } else {
            bindScaleWatcher();
        }
        if (_debugMode) _el.classList.add('is-debug');
        else _el.classList.remove('is-debug');
        _refs.devbar.hidden = !_debugMode;
        _refs.returnCharacterBtn.hidden = !_canReturnCharacterBuild;
        _refs.returnCharacterBtn.disabled = false;
        _refs.returnCharacterBtn.textContent = '← 返回装备';

        _refs.valueInput.value = String(_currentValue);
        _refs.decryptInput.value = String(_decryptLevel);
        showLoading('正在读取情报目录…');

        if (typeof Icons !== 'undefined' && Icons && Icons.load) {
            Icons.load(function() { renderIcon(); renderCatalogPanel(); });
        }

        if (_runtimeMode) {
            requestState(function() {
                populateCatalog(true);
                requestSnapshot();
                requestGlossaryCatalog();
                requestBestiaryCatalog();
            });
        } else {
            requestBundle(function() {
                populateCatalog(false);
                applyCurrentItemFromBundle();
                requestGlossaryCatalog();
            });
        }
        bindKeyboardAndOutsideClick();
        scheduleScaleUpdate();
        
        // 名词目录依赖当前收集进度（collectedItems 过滤），必须在 populateCatalog
        // 之后请求；否则 collectItemValues() 返回空表，会把全部带门槛的词条误锁。
        _glossaryCatalog = [];
        _glossaryLockedCount = 0;

        // 字体包条幅：异步检测，不阻塞面板渲染。已 suppress / 全部已装时 noop。
        if (typeof FontPackBanner !== 'undefined' && FontPackBanner && FontPackBanner.checkAndShow) {
            try { FontPackBanner.checkAndShow(_el); } catch (e) { console.error(e); }
        }
    }

    function onClose() {
        clearLeeEntryRequest();
        if (_returnNavigationTimer !== null) {
            clearTimeout(_returnNavigationTimer);
            _returnNavigationTimer = null;
        }
        if (typeof PanelTooltip !== 'undefined' && PanelTooltip) PanelTooltip.hide();
        if (_tooltipScope) { _tooltipScope.dispose(); _tooltipScope = null; }
        if (_scaleHandle) { _scaleHandle.detach(); _scaleHandle = null; }
        unbindScaleWatcher();
        unbindKeyboardAndOutsideClick();
        _pagePopupOpen = false;
        _pending = {};
        _panelInstanceId = '';
        _canReturnCharacterBuild = false;
        if (typeof FontPackBanner !== 'undefined' && FontPackBanner && FontPackBanner.dispose) {
            try { FontPackBanner.dispose(); } catch (e) {}
        }
    }

    function readInputsAndRefresh() {
        if (_runtimeMode) {
            requestState(function() {
                populateCatalog(true);
                requestSnapshot();
            });
            return;
        }
        _currentValue = Number(_refs.valueInput.value);
        if (isNaN(_currentValue)) _currentValue = 0;
        _decryptLevel = Number(_refs.decryptInput.value);
        if (isNaN(_decryptLevel)) _decryptLevel = 0;
        _selectedPage = 0;
        _showPlain = true;
        if (_catalog.length) {
            applyCurrentItemFromBundle();
        } else {
            requestBundle(function() {
                populateCatalog(false);
                applyCurrentItemFromBundle();
            });
        }
    }

    function requestBundle(done) {
        sendRequest('bundle', {
            value: _currentValue,
            decryptLevel: _decryptLevel,
            pcName: _pcName
        }, function(resp) {
            if (!resp.success) {
                showError('全量情报加载失败：' + friendlyIntelError(resp.error));
                return;
            }
            ingestBundle(resp.items || []);
            if (done) done(resp);
        });
    }
    
    function requestGlossaryCatalog() {
        sendRequest('glossary_catalog', {
            values: collectItemValues(),
            decryptLevel: _decryptLevel
        }, function(resp) {
            if (!resp.success) {
                showError('名词目录加载失败');
                return;
            }
            _glossaryCatalog = resp.items || [];
            _glossaryLockedCount = Number(resp.lockedCount) || 0;
            renderGlossaryList();
        });
    }

    function requestBestiaryCatalog() {
        if (_catalogTab === 'bestiary') showLoading('正在读取怪物图集…');
        sendRequest('bestiary_catalog', {}, function(resp) {
            if (!resp.success) {
                if (_catalogTab === 'bestiary') showError('怪物图集加载失败：' + friendlyIntelError(resp.error));
                return;
            }
            _bestiaryCatalog = resp.items || [];
            _refs.bestiaryCount.textContent = _bestiaryCatalog.length ? _bestiaryCatalog.length + ' 种' : '';
            if (_currentBestiaryName && !_bestiaryCatalog.some(function(entry) {
                return entry.name === _currentBestiaryName;
            })) _currentBestiaryName = '';
            if (_catalogTab === 'bestiary') {
                _currentViewMode = 'bestiary';
                renderBestiaryList();
                renderBestiaryContent();
            }
        });
    }

    function requestState(done) {
        showLoading('正在同步情报状态…');
        sendRequest('state', {}, function(resp) {
            if (!resp.success) {
                showError('运行态情报状态加载失败：' + friendlyIntelError(resp.error));
                return;
            }
            _catalog = resp.items || [];
            _catalogByName = {};
            _bundleByName = {};
            _decryptLevel = Number(resp.decryptLevel);
            if (isNaN(_decryptLevel)) _decryptLevel = 0;
            _pcName = resp.pcName || '';
            _refs.decryptInput.value = String(_decryptLevel);
            for (var i = 0; i < _catalog.length; i++) {
                _catalogByName[_catalog[i].name] = _catalog[i];
            }
            if (done) done(resp);
        });
    }

    function requestSnapshot() {
        showLoading('正在读取情报文本…');
        var payload = { itemName: _currentItemName };
        if (!_runtimeMode) {
            payload.value = _currentValue;
            payload.decryptLevel = _decryptLevel;
            payload.pcName = _pcName;
        }
        sendRequest('snapshot', payload, function(resp) {
            if (!resp.success) {
                showError('文本加载失败：' + friendlyIntelError(resp.error));
                return;
            }
            _snapshot = resp;
            _currentValue = Number(resp.value);
            if (isNaN(_currentValue)) _currentValue = 0;
            _decryptLevel = Number(resp.decryptLevel);
            if (isNaN(_decryptLevel)) _decryptLevel = 0;
            _pcName = resp.pcName || _pcName || '';
            _refs.valueInput.value = String(_currentValue);
            _refs.decryptInput.value = String(_decryptLevel);
            if (_selectedPage >= getPages().length) _selectedPage = 0;
            renderSnapshot();
        });
    }
    
    function requestGlossarySnapshot(termName) {
        showLoading('正在读取名词释义…');
        sendRequest('glossary_snapshot', {
            termName: termName,
            values: collectItemValues(),
            decryptLevel: _decryptLevel
        }, function(resp) {
            if (!resp.success) {
                showError('名词释义加载失败');
                return;
            }
            _glossarySnapshot = resp;
            _glossaryPages = [];
            var respPages = resp.pages || [];
            for (var i = 0; i < respPages.length; i++) {
                var p = respPages[i] || {};
                _glossaryPages.push({
                    pageKey: p.pageKey || ('p' + (i + 1)),
                    blocks: p.blocks || [],
                    unlocked: p.unlocked === true,
                    encryptLevel: 0,
                    requires: p.requires || null
                });
            }
            _glossaryLockedPages = Number(resp.lockedPageCount) || 0;
            renderGlossaryContent();
        });
    }

    function ingestBundle(items) {
        _catalog = items || [];
        _catalogByName = {};
        _bundleByName = {};
        for (var i = 0; i < _catalog.length; i++) {
            _catalogByName[_catalog[i].name] = _catalog[i];
            _bundleByName[_catalog[i].name] = _catalog[i];
        }
    }

    function sendRequest(cmd, payload, cb) {
        var callId = 'intel-' + (++_reqSeq);
        _pending[callId] = {
            cmd:String(cmd || ''),
            callback:typeof cb === 'function' ? cb : function() {}
        };
        var msg = payload || {};
        msg.type = 'panel';
        msg.panel = 'intelligence';
        msg.cmd = cmd;
        msg.callId = callId;
        if (Bridge.send(msg) === false && (cmd === 'open_lee_story' || cmd === 'open_cowboy_test')) {
            var request = _pending[callId];
            delete _pending[callId];
            request.callback({success:false,error:'disconnected'});
        }
        return callId;
    }

    function clearLeeEntryRequest() {
        if (_leeStory) _leeStory.destroy();
        _leeStory = null;
        if (_cowboyTest) _cowboyTest.destroy();
        _cowboyTest = null;
    }

    function hasReturnBlockingRequest() {
        if (_leeStory && _leeStory.blocked()) return true;
        if (_cowboyTest && _cowboyTest.blocked()) return true;
        for (var callId in _pending) {
            if (!Object.prototype.hasOwnProperty.call(_pending, callId)) continue;
            var cmd = _pending[callId] && _pending[callId].cmd;
            if (cmd === 'state' || cmd === 'bundle' || cmd === 'snapshot'
                    || cmd === 'glossary_snapshot' || cmd === 'bestiary_catalog') return true;
        }
        return false;
    }

    function populateCatalog(preferProgress) {
        var current = _catalogByName[_currentItemName];
        if (_catalog.length && (!current || (preferProgress && (Number(current.value) || 0) <= 0))) {
            _currentItemName = pickDefaultItemName(preferProgress);
            current = _catalogByName[_currentItemName];
        }
        if (current && current.value != null) {
            _currentValue = Number(current.value);
            if (isNaN(_currentValue)) _currentValue = 0;
            _refs.valueInput.value = String(_currentValue);
        }
        renderCatalogPanel();
    }

    function pickDefaultItemName(preferProgress) {
        if (preferProgress) {
            for (var i = 0; i < _catalog.length; i++) {
                if ((Number(_catalog[i].value) || 0) > 0) return _catalog[i].name;
            }
        }
        return _catalog.length ? _catalog[0].name : '资料';
    }

    function applyCurrentItemFromBundle() {
        var item = _bundleByName[_currentItemName];
        if (!item) {
            showError('未找到情报条目：' + _currentItemName);
            return;
        }

        var pages = [];
        var sourcePages = item.pages || [];
        for (var i = 0; i < sourcePages.length; i++) {
            var page = sourcePages[i] || {};
            pages.push({
                pageKey: page.pageKey,
                value: Number(page.value) || 0,
                encryptLevel: Number(page.encryptLevel) || 0,
                unlocked: (Number(page.value) || 0) <= _currentValue,
                text: page.text || '',
                blocks: page.blocks || []
            });
        }

        _snapshot = {
            item: {
                name: item.name,
                iconName: item.iconName,
                index: item.index,
                maxValue: item.maxValue,
                pageCount: item.pageCount || sourcePages.length
            },
            name: item.name,
            maxValue: item.maxValue || 0,
            value: _currentValue,
            decryptLevel: _decryptLevel,
            pcName: _pcName,
            contentMode: item.contentMode || 'legacy',
            skin: item.skin || '',
            pages: pages,
            encryptRules: item.encryptRules || { replace: {}, cut: {} },
            textError: item.textError || ''
        };

        if (_selectedPage >= pages.length) _selectedPage = 0;
        renderSnapshot();
    }

    function renderSnapshot() {
        if (_currentViewMode === 'glossary') {
            renderGlossaryContent();
            return;
        }
        if (_currentViewMode === 'bestiary') {
            renderBestiaryContent();
            return;
        }
        var item = _snapshot.item || {};
        var pages = getPages();
        var unlockedPages = countUnlockedPages(pages);
        var displayLabel = item.displayName || _snapshot.displayName ||
                           (_catalogByName[_currentItemName] && _catalogByName[_currentItemName].displayName) ||
                           item.name || _snapshot.name || '未命名情报';
        _refs.name.textContent = displayLabel;
        _refs.meta.textContent = '已发现 ' + unlockedPages + ' / ' + pages.length + ' 页信息';
        _refs.progress.textContent = (_snapshot.value || 0) + ' / ' + (_snapshot.maxValue || 0);
        _refs.progressBox.style.display = '';
        _refs.content.setAttribute('data-content-mode', _snapshot.contentMode || 'legacy');
        _refs.content.setAttribute('data-skin', _snapshot.skin || 'paper');
        if (_snapshot.writerVoice) {
            _refs.content.setAttribute('data-writer-voice', _snapshot.writerVoice);
        } else {
            _refs.content.removeAttribute('data-writer-voice');
        }
        applyFontContext(_refs.content, _snapshot.skin, _snapshot.writerVoice);
        renderIcon();
        renderCatalogPanel();
        renderPageList();
        renderPage();
        scheduleScaleUpdate();
    }

    function applyFontContext(element, skin, writerVoice) {
        if (!element || !window.CF7FontCatalog
            || typeof window.CF7FontCatalog.applyRoleContext !== 'function') return;
        var presets = [];
        if (skin === 'diary') presets.push('intelligence.diary');
        var voices = {
            neat: 'intelligence.neat',
            rough: 'intelligence.rough',
            plain: 'intelligence.plain',
            weary: 'intelligence.weary'
        };
        if (voices[writerVoice]) presets.push(voices[writerVoice]);
        window.CF7FontCatalog.applyRoleContext(element, { presets: presets });
    }

    function renderIcon() {
        if (!_refs || !_refs.icon) return;
        _refs.icon.parentElement.removeAttribute('data-portrait-request');
        var iconKey = resolveIconKey(_bundleByName[_currentItemName] || _catalogByName[_currentItemName] || _currentItemName);
        var iconUrl = iconKey && typeof Icons !== 'undefined' && Icons.resolve ? Icons.resolve(iconKey) : null;
        if (iconUrl) {
            _refs.icon.src = iconUrl;
            if (typeof Icons !== 'undefined' && Icons.applyIconToImage) Icons.applyIconToImage(_refs.icon, iconKey);
            _refs.icon.style.display = '';
            _refs.iconPlaceholder.style.display = 'none';
        } else {
            _refs.icon.removeAttribute('src');
            _refs.icon.removeAttribute('data-icon-name');
            _refs.icon.removeAttribute('data-icon-animated');
            _refs.icon.style.display = 'none';
            _refs.iconPlaceholder.style.display = '';
        }
    }
    
    function renderGlossaryList() {
        if (!_refs || !_refs.glossaryList) return;
        _refs.glossaryList.innerHTML = '';
        _refs.glossaryCount.textContent = _glossaryCatalog.length ? (_glossaryCatalog.length + ' 词') : '';
        if (!_glossaryCatalog.length) {
            var empty = document.createElement('div');
            empty.className = 'intel-glossary-empty';
            empty.textContent = _glossaryLockedCount > 0 ? '收集更多情报物品以解锁名词' : '暂无可显示的名词';
            _refs.glossaryList.appendChild(empty);
            return;
        }
        for (var i = 0; i < _glossaryCatalog.length; i++) {
            var term = _glossaryCatalog[i];
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'intel-glossary-item' + (term.termName === _currentGlossaryTerm ? ' active' : '');
            btn.textContent = term.displayName || term.termName;
            btn.setAttribute('data-term', term.termName);
            btn.addEventListener('click', function(e) {
                var termName = e.currentTarget.getAttribute('data-term');
                _currentViewMode = 'glossary';
                _currentGlossaryTerm = termName;
                _selectedPage = 0;  // 名词无分页
                if (window.BootstrapAudio) window.BootstrapAudio.cue('select');  // 语义音效：名词选中
                requestGlossarySnapshot(termName);
                renderGlossaryList();  // 更新 active 状态
            });
            _refs.glossaryList.appendChild(btn);
        }
        // 收集进度不足的名词保持隐藏，但给出聚合提示，让"增加"可预期
        if (_glossaryLockedCount > 0) {
            var locked = document.createElement('div');
            locked.className = 'intel-glossary-locked';
            locked.textContent = '另有 ' + _glossaryLockedCount + ' 个名词，随情报收集逐步解锁';
            _refs.glossaryList.appendChild(locked);
        }
    }
    
    function renderGlossaryContent() {
        var term = _glossarySnapshot;
        _refs.icon.parentElement.removeAttribute('data-portrait-request');
        _refs.icon.style.display = 'none';           // 隐藏情报图标
        _refs.iconPlaceholder.style.display = 'none';
        _refs.name.textContent = term.displayName || term.termName;
        _refs.meta.textContent = '';                // 不显示发现页数
        _refs.progress.textContent = '';            // 不显示收集进度
        _refs.progressBox.style.display = 'none'; // metric 卡整体隐藏（避免只剩金边的空壳）
        _refs.content.setAttribute('data-content-mode', 'h5');
        _refs.content.setAttribute('data-skin', term.skin || 'dossier');
        if (term.writerVoice) _refs.content.setAttribute('data-writer-voice', term.writerVoice);
        else _refs.content.removeAttribute('data-writer-voice');
        applyFontContext(_refs.content, term.skin, term.writerVoice);
        if (_selectedPage >= _glossaryPages.length) _selectedPage = 0;
        renderPageList();
        renderGlossaryPage();
    }

    function renderGlossaryPage() {
        var term = _glossarySnapshot;
        var page = _glossaryPages[_selectedPage];
        _refs.content.innerHTML = '';
        if (!page) {
            _refs.content.appendChild(emptyBlock('该名词暂无可显示的内容。'));
        } else if (!page.unlocked) {
            // 锁定页：就地写明解锁所需的情报物品与进度，不显示正文
            _refs.content.appendChild(emptyBlock('本页内容尚未解锁。'));
            var reqText = describeGlossaryRequires(page.requires);
            if (reqText) {
                var reqEl = document.createElement('div');
                reqEl.className = 'intel-empty intel-glossary-req';
                reqEl.textContent = reqText;
                _refs.content.appendChild(reqEl);
            }
        } else if (typeof IntelligenceComponentRenderer !== 'undefined' && IntelligenceComponentRenderer) {
            IntelligenceComponentRenderer.render(_refs.content, page.blocks || [], {
                pcName: _pcName,
                decryptLevel: _decryptLevel,
                showPlain: true,
                encryptedView: false
            });
        }
        // 已解锁页页尾标注出处——方便玩家对照是哪件情报带来了这一页
        if (page && page.unlocked && page.requires && page.requires.length) {
            var srcEl = document.createElement('div');
            srcEl.className = 'intel-glossary-src';
            srcEl.textContent = describeGlossaryRequires(page.requires, '本页解锁依据：');
            _refs.content.appendChild(srcEl);
        }
        _refs.status.textContent = '';              // 清掉「正在读取名词释义…」加载态
        _refs.pageCurrent.textContent = String(_selectedPage + 1);
        _refs.pageTotal.textContent = String(_glossaryPages.length);
        _refs.pageIndicator.disabled = _glossaryPages.length <= 1;
        _refs.prevBtn.disabled = _selectedPage <= 0;
        _refs.nextBtn.disabled = _selectedPage >= _glossaryPages.length - 1;
        _refs.toggleBtn.disabled = true;
        _refs.toggleBtn.textContent = '明文视图';
        _refs.toggleBtn.classList.remove('is-cipher-view');
        _refs.content.scrollTop = 0;
    }

    function bestiaryRange(range, suffix) {
        var minimum = Number(range && range.min) || 0;
        var maximum = Number(range && range.max) || 0;
        return (minimum === maximum ? String(minimum) : minimum + '–' + maximum) + (suffix || '');
    }

    function bestiarySection(title, value) {
        var section = document.createElement('section');
        section.className = 'intel-bestiary-stat';
        var heading = document.createElement('h3');
        heading.textContent = title;
        var text = document.createElement('div');
        text.className = 'intel-bestiary-stat-value';
        text.textContent = value;
        section.appendChild(heading);
        section.appendChild(text);
        return section;
    }

    function renderBestiaryResistanceGroup(title, values) {
        var section = document.createElement('section');
        section.className = 'intel-bestiary-resistances';
        var heading = document.createElement('h3');
        heading.textContent = title;
        section.appendChild(heading);
        var keys = Object.keys(values || {});
        if (!keys.length) {
            section.appendChild(emptyBlock('无已记录的基础抗性。'));
            return section;
        }
        var list = document.createElement('dl');
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            var dt = document.createElement('dt');
            dt.textContent = key === '基础' || key === '能' ? '能量' : key;
            var dd = document.createElement('dd');
            dd.textContent = String(Number(values[key]) || 0) + '%';
            list.appendChild(dt);
            list.appendChild(dd);
        }
        section.appendChild(list);
        return section;
    }

    function bestiaryCategoryIndex(category) {
        var order = ['生化', '机械', '人类', '凡俗', '精英', '首领', '其他'];
        var index = order.indexOf(category || '其他');
        return index < 0 ? order.length : index;
    }

    function createBestiaryItem(entry) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'intel-glossary-item intel-bestiary-item'
            + (entry.name === _currentBestiaryName ? ' active' : '');
        btn.setAttribute('data-bestiary-name', entry.name);
        btn.setAttribute('aria-label', (entry.displayName || entry.name) + '，累计击败 ' + entry.kills + ' 次');
        var portrait = document.createElement('span');
        portrait.className = 'intel-bestiary-thumb';
        var img = document.createElement('img');
        portrait.appendChild(img);
        btn.appendChild(portrait);
        var label = document.createElement('span');
        label.className = 'intel-bestiary-label';
        label.textContent = entry.displayName || entry.name;
        var count = document.createElement('small');
        count.textContent = '击败 ' + entry.kills;
        label.appendChild(count);
        btn.appendChild(label);
        btn.addEventListener('click', function(e) {
            _currentViewMode = 'bestiary';
            _currentBestiaryName = e.currentTarget.getAttribute('data-bestiary-name');
            renderBestiaryContent();
            Array.prototype.forEach.call(_refs.bestiaryList.querySelectorAll('.intel-bestiary-item'), function(item) {
                item.classList.toggle('active', item.getAttribute('data-bestiary-name') === _currentBestiaryName);
            });
        });
        if (typeof EnemyPortraits !== 'undefined' && EnemyPortraits && EnemyPortraits.mount)
            EnemyPortraits.mount(portrait, img, { portraitRef:entry.portraitRef || entry.name, consumer:'bestiary' });
        return btn;
    }

    function renderBestiaryList() {
        if (!_refs || !_refs.bestiaryList) return;
        _refs.bestiaryList.innerHTML = '';
        _refs.bestiaryCount.textContent = _bestiaryCatalog.length ? _bestiaryCatalog.length + ' 种' : '';
        if (!_bestiaryCatalog.length) {
            var empty = document.createElement('div');
            empty.className = 'intel-glossary-empty';
            empty.textContent = '击败敌人后，会在这里记录其基础资料';
            _refs.bestiaryList.appendChild(empty);
            return;
        }
        var groups = {};
        for (var i = 0; i < _bestiaryCatalog.length; i++) {
            var entry = _bestiaryCatalog[i];
            var category = entry.category || '其他';
            if (!groups[category]) groups[category] = [];
            groups[category].push(entry);
        }
        var categories = Object.keys(groups).sort(function(left, right) {
            return bestiaryCategoryIndex(left) - bestiaryCategoryIndex(right);
        });
        for (var g = 0; g < categories.length; g++) {
            var categoryName = categories[g];
            var collapsed = _bestiaryCollapsed[categoryName] === true;
            var section = document.createElement('section');
            section.className = 'intel-bestiary-group' + (collapsed ? ' is-collapsed' : '');
            section.setAttribute('data-category', categoryName);
            var toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'intel-bestiary-group-toggle';
            toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            toggle.setAttribute('aria-controls', 'bestiary-group-' + g);
            var arrow = document.createElement('span');
            arrow.className = 'intel-bestiary-group-arrow';
            arrow.textContent = collapsed ? '▸' : '▾';
            toggle.appendChild(arrow);
            var title = document.createElement('strong');
            title.textContent = categoryName;
            toggle.appendChild(title);
            var count = document.createElement('small');
            count.textContent = groups[categoryName].length + ' 种';
            toggle.appendChild(count);
            section.appendChild(toggle);
            var items = document.createElement('div');
            items.className = 'intel-bestiary-group-items';
            items.id = 'bestiary-group-' + g;
            items.hidden = collapsed;
            for (var j = 0; j < groups[categoryName].length; j++)
                items.appendChild(createBestiaryItem(groups[categoryName][j]));
            section.appendChild(items);
            toggle.addEventListener('click', function(e) {
                var group = e.currentTarget.parentElement;
                var collapsed = group.classList.toggle('is-collapsed');
                _bestiaryCollapsed[group.getAttribute('data-category')] = collapsed;
                e.currentTarget.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                e.currentTarget.querySelector('.intel-bestiary-group-arrow').textContent = collapsed ? '▸' : '▾';
                group.querySelector('.intel-bestiary-group-items').hidden = collapsed;
            });
            _refs.bestiaryList.appendChild(section);
        }
    }

    function renderBestiaryContent() {
        var selected = null;
        for (var i = 0; i < _bestiaryCatalog.length; i++) {
            if (_bestiaryCatalog[i].name === _currentBestiaryName) { selected = _bestiaryCatalog[i]; break; }
        }
        if (!selected && _bestiaryCatalog.length) {
            selected = _bestiaryCatalog[0];
            _currentBestiaryName = selected.name;
        }
        _refs.progressBox.style.display = 'none';
        _refs.content.setAttribute('data-content-mode', 'bestiary');
        _refs.content.setAttribute('data-skin', 'dossier');
        _refs.content.removeAttribute('data-writer-voice');
        applyFontContext(_refs.content, 'dossier', '');
        _refs.status.textContent = '';
        _refs.pageCurrent.textContent = '1';
        _refs.pageTotal.textContent = '1';
        _refs.pageIndicator.disabled = true;
        _refs.prevBtn.disabled = true;
        _refs.nextBtn.disabled = true;
        _refs.toggleBtn.disabled = true;
        _refs.toggleBtn.textContent = '基础资料';
        _refs.toggleBtn.classList.remove('is-cipher-view');
        _refs.content.innerHTML = '';
        if (!selected) {
            _refs.name.textContent = '怪物图集';
            _refs.meta.textContent = '暂无已解锁怪物';
            _refs.icon.parentElement.removeAttribute('data-portrait-request');
            _refs.icon.style.display = 'none';
            _refs.iconPlaceholder.style.display = '';
            _refs.content.appendChild(emptyBlock('尚未记录敌人。击败敌人后即可查阅其基础属性。'));
            return;
        }
        _refs.name.textContent = selected.displayName || selected.name;
        _refs.meta.textContent = '累计击败 ' + (Number(selected.kills) || 0) + ' 次';
        _refs.icon.style.display = '';
        _refs.iconPlaceholder.style.display = 'none';
        if (typeof EnemyPortraits !== 'undefined' && EnemyPortraits && EnemyPortraits.mount)
            EnemyPortraits.mount(_refs.icon.parentElement, _refs.icon,
                { portraitRef:selected.portraitRef || selected.name, consumer:'bestiary' });

        var grid = document.createElement('div');
        grid.className = 'intel-bestiary-grid';
        grid.appendChild(bestiarySection('基础防御', bestiaryRange(selected.defense, '')));
        grid.appendChild(bestiarySection('基础减伤', bestiaryRange(selected.damageReduction, '%')));
        grid.appendChild(bestiarySection('累计击败', String(Number(selected.kills) || 0) + ' 次'));
        _refs.content.appendChild(grid);

        var resistanceGroups = document.createElement('div');
        resistanceGroups.className = 'intel-bestiary-resistance-groups';
        resistanceGroups.appendChild(renderBestiaryResistanceGroup('基础属性抗性', selected.attributeResistances));
        resistanceGroups.appendChild(renderBestiaryResistanceGroup('基础破击抗性', selected.impactResistances));
        _refs.content.appendChild(resistanceGroups);
        _refs.content.scrollTop = 0;
    }

    function resolveIconUrl(name) {
        var key = resolveIconKey(name);
        return key && typeof Icons !== 'undefined' && Icons && Icons.resolve ? Icons.resolve(key) : null;
    }

    function resolveIconKey(name) {
        if (typeof Icons === 'undefined' || !Icons || !Icons.resolve) return null;
        var candidates = [];
        if (name && typeof name === 'object') {
            candidates.push(name.iconName);
            candidates.push(name.icon);
            candidates.push(name.name);
        } else {
            candidates.push(name);
        }
        if ((name && name.name === '资料') || name === '资料') candidates.push('废城资料');

        var seen = {};
        for (var i = 0; i < candidates.length; i++) {
            var key = candidates[i];
            if (!key || seen[key]) continue;
            seen[key] = true;
            var url = Icons.resolve(key);
            if (url) return key;
        }
        return null;
    }

    function renderCatalogPanel() {
        if (!_refs || !_refs.catalogList) return;
        if (_tooltipScope && _tooltipScope.releaseTree) _tooltipScope.releaseTree(_refs.catalogList);
        _refs.catalogList.innerHTML = '';
        _refs.catalogCount.textContent = _catalog.length + ' 件';
        for (var i = 0; i < _catalog.length; i++) {
            _refs.catalogList.appendChild(createCatalogItem(_catalog[i]));
        }
    }

    function createCatalogItem(item) {
        var name = item.name || '';
        var label = item.displayName || name;
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'intel-catalog-item' + (name === _currentItemName ? ' active' : '') + (item.textError ? ' has-error' : '');
        btn.setAttribute('data-name', name);
        // 使用 aria-label 保留可访问性；不用 title 是为了避免 WebView2/Chromium 在 hover 长停后弹出原生 tooltip 与 PanelTooltip 重叠
        btn.setAttribute('aria-label', label + (label !== name ? ' (' + name + ')' : '') + (item.textError ? ' / ' + item.textError : ''));

        var iconWrap = document.createElement('span');
        iconWrap.className = 'intel-catalog-icon-wrap';
        var iconKey = resolveIconKey(item);
        if (iconKey) {
            var img = document.createElement('img');
            img.className = 'intel-catalog-icon';
            img.alt = '';
            if (typeof Icons !== 'undefined' && Icons.applyIconToImage) {
                Icons.applyIconToImage(img, iconKey);
            } else {
                img.src = resolveIconUrl(iconKey);
            }
            img.onerror = function() { this.style.display = 'none'; };
            iconWrap.appendChild(img);
        } else {
            var placeholder = document.createElement('span');
            placeholder.className = 'intel-catalog-icon-placeholder';
            placeholder.textContent = '?';
            iconWrap.appendChild(placeholder);
        }

        var text = document.createElement('span');
        text.className = 'intel-catalog-text';
        var labelEl = document.createElement('span');
        labelEl.className = 'intel-catalog-name';
        labelEl.textContent = label;
        var meta = document.createElement('span');
        meta.className = 'intel-catalog-meta';
        meta.textContent = countUnlockedPagesForItem(item) + ' / ' + getPageCountForItem(item) + ' 页';
        text.appendChild(labelEl);
        text.appendChild(meta);

        btn.appendChild(iconWrap);
        btn.appendChild(text);
        btn.addEventListener('click', function(e) {
            var nextName = e.currentTarget.getAttribute('data-name');
            if (!nextName) return;
            // 名词视图下点击当前情报 = 从名词返回该情报（快照仍在本地，直接重渲染即可）
            var returningFromGlossary = (_currentViewMode === 'glossary');
            var previousItemName = _currentItemName;
            if (nextName === _currentItemName && !returningFromGlossary) return;
            if (window.BootstrapAudio) window.BootstrapAudio.cue('select');  // 语义音效：目录条目选中
            _currentViewMode = 'intel';
            _currentItemName = nextName;
            var nextItem = _catalogByName[_currentItemName];
            if (nextItem && nextItem.value != null) {
                _currentValue = Number(nextItem.value);
                if (isNaN(_currentValue)) _currentValue = 0;
                _refs.valueInput.value = String(_currentValue);
            }
            _selectedPage = 0;
            _showPlain = true;
            // 只有返回进入名词视图前的同一条情报时，现有快照才仍然有效；
            // 选择其他目录项必须重新取对应快照，避免新标题配上旧正文/页数。
            if (returningFromGlossary && nextName === previousItemName && _snapshot) { renderSnapshot(); return; }
            if (!_runtimeMode && _bundleByName[_currentItemName]) applyCurrentItemFromBundle();
            else requestSnapshot();
        });
        var tooltipBinder = _tooltipScope || (typeof PanelTooltip !== 'undefined' ? PanelTooltip : null);
        if (tooltipBinder && tooltipBinder.bindAsyncHover) {
            tooltipBinder.bindAsyncHover(btn, {
                key:'intelligence:' + name,
                item:item,
                cache:_tooltipCache,
                profile:'dense-inspect',
                events:'mouse',
                anchor:_refs.catalogPanel,
                placement:'left',
                renderBasic:function(value) { return buildBasicTooltip(value, false); },
                renderRich:function(value, response) { return buildRichTooltip(value, response); },
                renderFailure:function(value) { return buildBasicTooltip(value, true); },
                fetch:function(value, callback) {
                    sendRequest('tooltip', {itemName:value.name}, callback);
                }
            });
        }
        return btn;
    }

    function countUnlockedPagesForItem(item) {
        if (item && item.unlockedCount != null) return Number(item.unlockedCount) || 0;
        var pages = item && item.pages ? item.pages : [];
        var count = 0;
        for (var i = 0; i < pages.length; i++) {
            if ((Number(pages[i].value) || 0) <= _currentValue) count++;
        }
        return count;
    }
    
    // 名词 requires 求值需要逐物品进度：{"<物品名>": <value>}。value>0 即已发现。
    function collectItemValues() {
        var map = {};
        for (var i = 0; i < _catalog.length; i++) {
            if (_catalog[i] && _catalog[i].name) map[_catalog[i].name] = Number(_catalog[i].value) || 0;
        }
        return map;
    }

    function collectedItemCount() {
        var n = 0;
        for (var i = 0; i < _catalog.length; i++) {
            if ((Number(_catalog[i].value) || 0) > 0) n++;
        }
        return n;
    }

    // 把 requires 翻成玩家可读的条件说明（含当前进度/所需进度）。
    // label 控制前缀：锁定页用"解锁条件"，已解锁页用"本页解锁依据"。
    function describeGlossaryRequires(requires, label) {
        if (!requires || !requires.length) return '';
        var parts = [];
        for (var i = 0; i < requires.length; i++) {
            var cond = requires[i] || {};
            if (cond.item) {
                var item = _catalogByName[cond.item];
                var label = (item && item.displayName) || cond.item;
                var need = Number(cond.minValue) || 1;
                var have = item ? (Number(item.value) || 0) : 0;
                parts.push('「' + label + '」进度 ' + have + '/' + need);
            } else if (cond.minCollectedItems != null) {
                parts.push('已收集情报 ' + collectedItemCount() + '/' + cond.minCollectedItems);
            } else if (cond.decryptLevel != null) {
                parts.push('解密等级 ' + _decryptLevel + '/' + cond.decryptLevel);
            }
        }
        return parts.length ? (label || '解锁条件（需全部满足）：') + parts.join('；') : '';
    }

    function getPageCountForItem(item) {
        if (item && item.pageCount != null) return Number(item.pageCount) || 0;
        return item && item.pages ? item.pages.length : 0;
    }

    function buildBasicTooltip(item, failed) {
        var label = item.displayName || item.name || '';
        var iconKey = resolveIconKey(item);
        var iconHtml = iconKey ? PanelTooltip.dynamicIconHtml(iconKey) : '';
        var iconBlock = iconHtml
            ? '<div class="kshop-tt-icon">' + iconHtml + '</div>'
            : '<div class="kshop-tt-icon"><span class="intel-catalog-icon-placeholder">?</span></div>';
        return '<div class="kshop-tt-rich intel-tt-basic">' +
            iconBlock +
            '<div class="kshop-tt-desc">' +
                '<div class="kshop-tt-header"><b>' + escHtml(label) + '</b></div>' +
                '<div class="kshop-tt-divider"></div>' +
                '<div class="kshop-tt-dim">收集品 · 情报</div>' +
                '<div class="kshop-tt-dim">已发现 ' + countUnlockedPagesForItem(item) + ' / ' + getPageCountForItem(item) + ' 页</div>' +
                (failed ? '<div class="kshop-tt-locked">注释暂不可用</div>' : '<div class="kshop-tt-loading">加载注释…</div>') +
            '</div>' +
        '</div>';
    }

    // 与商城 buildRichHtml 对齐：introHTML 已含 displayname 标题，不再重复 header；
    // 走 PanelTooltip.buildItemRichHtml 复用统一布局（icon 在 intro 上方）。
    // 情报物品 (item.type='情报') 在 AS2 端 applyIntroLayout 走 default 分支
    // → web 端用 layoutType:'narrow' 触发 BASE_NUM*RATE=120 窄面板。
    function buildRichTooltip(item, resp) {
        var iconKey = resolveIconKey(item);
        var meta = '<div class="flash-tt-dim kshop-tt-dim">已发现 ' +
                   countUnlockedPagesForItem(item) + ' / ' +
                   getPageCountForItem(item) + ' 页</div>';
        return PanelTooltip.buildItemRichHtml({
            iconHtml:        PanelTooltip.dynamicIconHtml(iconKey),
            iconUrl:         PanelTooltip.staticIconUrl(iconKey),
            iconPlaceholder: '<span class="intel-catalog-icon-placeholder">?</span>',
            introHTML:       resp.introHTML,
            descHTML:        resp.descHTML,
            document:        resp.document,
            metaHTML:        meta,
            rootClass:       'intel-tt-rich',
            layoutType:      PanelTooltip.inferLayoutType(item && item.type)
        });
    }

    function escHtml(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escAttr(s) {
        return escHtml(s);
    }

    function toggleCatalogDrawer() {
        _drawerCollapsed = !_drawerCollapsed;
        if (_drawerCollapsed) {
            _el.classList.add('is-catalog-collapsed');
            _refs.catalogToggle.title = '展开情报栏';
            _refs.catalogToggle.setAttribute('aria-label', '展开情报栏');
        } else {
            _el.classList.remove('is-catalog-collapsed');
            _refs.catalogToggle.title = '收纳情报栏';
            _refs.catalogToggle.setAttribute('aria-label', '收纳情报栏');
        }
        scheduleScaleUpdate();
    }

    function renderPageList() {
        var pages = getPages();
        _refs.pageList.innerHTML = '';
        for (var i = 0; i < pages.length; i++) {
            var page = pages[i];
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'intel-page-btn' + (i === _selectedPage ? ' active' : '') + (!page.unlocked ? ' locked' : '');
            btn.setAttribute('data-index', String(i));
            btn.textContent = String(i + 1);
            btn.title = 'PageKey ' + page.pageKey + (page.encryptLevel > 0 ? ' / E' + page.encryptLevel : '');
            btn.addEventListener('click', function(e) {
                _selectedPage = Number(e.currentTarget.getAttribute('data-index')) || 0;
                _showPlain = true;
                closePageStrip();
                renderPageList();
                renderPage();
                if (window.BootstrapAudio) window.BootstrapAudio.cue('navigate');  // 语义音效：跳页
            });
            _refs.pageList.appendChild(btn);
        }
    }

    function renderPage() {
        if (_currentViewMode === 'glossary') {
            renderGlossaryPage();
            return;
        }
        var pages = getPages();
        var page = pages[_selectedPage];
        _refs.content.innerHTML = '';

        if (!page) {
            _refs.status.textContent = '没有可显示的情报页';
            _refs.pageCurrent.textContent = '0';
            _refs.pageTotal.textContent = '0';
            _refs.pageIndicator.disabled = true;
            _refs.toggleBtn.disabled = true;
            _refs.toggleBtn.classList.remove('is-cipher-view');
            _refs.prevBtn.disabled = true;
            _refs.nextBtn.disabled = true;
            return;
        }

        _refs.pageIndicator.disabled = pages.length <= 1;
        _refs.pageCurrent.textContent = String(_selectedPage + 1);
        _refs.pageTotal.textContent = String(pages.length);
        _refs.prevBtn.disabled = _selectedPage <= 0;
        _refs.nextBtn.disabled = _selectedPage >= pages.length - 1;

        if (_snapshot.textError) {
            _refs.status.textContent = '文本加载失败：' + _snapshot.textError;
            _refs.toggleBtn.disabled = true;
            _refs.toggleBtn.textContent = '不可用';
            _refs.toggleBtn.classList.remove('is-cipher-view');
            _refs.content.appendChild(emptyBlock('该情报文本暂不可用。'));
            return;
        }

        if (!page.unlocked) {
            _refs.status.textContent = '尚未发现 · 需要收集进度达到 ' + page.value;
            _refs.toggleBtn.disabled = true;
            _refs.toggleBtn.textContent = '未解锁';
            _refs.toggleBtn.classList.remove('is-cipher-view');
            _refs.content.appendChild(emptyBlock('情报页仍处于锁定状态。'));
            return;
        }

        var canDecrypt = page.encryptLevel > 0 && (_snapshot.decryptLevel || 0) >= page.encryptLevel;
        var mustEncrypt = page.encryptLevel > (_snapshot.decryptLevel || 0);
        var isH5 = (_snapshot.contentMode === 'h5') || (page.blocks && page.blocks.length);
        var renderText = page.text || '';
        if (mustEncrypt || (page.encryptLevel > 0 && !_showPlain)) {
            renderText = encryptText(renderText, _snapshot.encryptRules || {});
        }

        if (mustEncrypt) {
            _refs.status.textContent = '信息未完全解明 · 需要解密等级 ' + page.encryptLevel;
            _refs.toggleBtn.disabled = true;
            _refs.toggleBtn.textContent = '密文视图';
            _refs.toggleBtn.classList.remove('is-cipher-view');
        } else if (canDecrypt) {
            _refs.status.textContent = _showPlain ? '信息已解明' : '当前显示未解明文本';
            _refs.toggleBtn.disabled = false;
            _refs.toggleBtn.textContent = _showPlain ? '密文视图' : '明文视图';
            _refs.toggleBtn.classList.toggle('is-cipher-view', !_showPlain);
        } else {
            _refs.status.textContent = '';
            _refs.toggleBtn.disabled = true;
            _refs.toggleBtn.textContent = '明文视图';
            _refs.toggleBtn.classList.remove('is-cipher-view');
        }

        if (isH5) {
            if (typeof IntelligenceComponentRenderer === 'undefined' || !IntelligenceComponentRenderer) {
                _refs.content.appendChild(emptyBlock('H5 情报组件渲染器未加载。'));
            } else {
                IntelligenceComponentRenderer.render(_refs.content, page.blocks || [], {
                    pcName: _snapshot.pcName || _pcName,
                    decryptLevel: _snapshot.decryptLevel || 0,
                    showPlain: _showPlain,
                    encryptedView: mustEncrypt,
                    pageEncryptLevel: page.encryptLevel || 0
                });
            }
        } else {
            appendLegacyHtml(_refs.content, renderText, _snapshot.pcName || _pcName);
        }
        if (_runtimeMode && _currentItemName === '黑龙令' && page.pageKey === '5'
                && canDecrypt && _showPlain && _panelInstanceId) {
            if (_leeStory) _leeStory.mount(_refs.content);
        }
        if (_runtimeMode && _currentItemName === '牛仔的笔记本' && page.pageKey === '1'
                && _panelInstanceId) {
            if (_cowboyTest) _cowboyTest.mount(_refs.content);
        }
        _refs.content.scrollTop = 0;
    }

    function movePage(delta) {
        var pages = getPages();
        var next = _selectedPage + delta;
        if (next < 0 || next >= pages.length) return;
        _selectedPage = next;
        _showPlain = true;
        closePageStrip();
        renderPageList();
        renderPage();
        if (window.BootstrapAudio) window.BootstrapAudio.cue('navigate');  // 语义音效：翻页
    }

    function jumpPage(targetIndex) {
        var pages = getPages();
        if (!pages.length) return;
        var clamped = Math.max(0, Math.min(pages.length - 1, targetIndex));
        if (clamped === _selectedPage) return;
        _selectedPage = clamped;
        _showPlain = true;
        closePageStrip();
        renderPageList();
        renderPage();
        if (window.BootstrapAudio) window.BootstrapAudio.cue('navigate');  // 语义音效：跳页
    }

    function getPages() {
        if (_currentViewMode === 'glossary') return _glossaryPages;
        return (_snapshot && _snapshot.pages) ? _snapshot.pages : [];
    }

    function countUnlockedPages(pages) {
        var count = 0;
        for (var i = 0; i < pages.length; i++) {
            if (pages[i] && pages[i].unlocked) count++;
        }
        return count;
    }

    function showLoading(text) {
        _refs.status.textContent = text;
        _refs.content.innerHTML = '';
        _refs.content.appendChild(emptyBlock(text));
        scheduleScaleUpdate();
    }

    function showError(text) {
        if (window.BootstrapAudio) window.BootstrapAudio.cue('rejected');  // 语义音效：读取/加载失败（bundle/state/snapshot/glossary 全走此口）
        _refs.status.textContent = text;
        _refs.content.innerHTML = '';
        var block = emptyBlock(text);
        block.className += ' error';
        _refs.content.appendChild(block);
        scheduleScaleUpdate();
    }

    function emptyBlock(text) {
        var div = document.createElement('div');
        div.className = 'intel-empty';
        div.textContent = text;
        return div;
    }

    function encryptText(raw, rules) {
        var text = raw || '';
        var replace = rules.replace || {};
        var cut = rules.cut || {};
        var keys = Object.keys(replace).sort(lengthDesc);
        for (var i = 0; i < keys.length; i++) {
            text = text.split(keys[i]).join(replace[keys[i]] == null ? '' : String(replace[keys[i]]));
        }
        keys = Object.keys(cut).sort(lengthDesc);
        for (i = 0; i < keys.length; i++) {
            var parts = text.split(keys[i]);
            if (parts.length > 1) text = parts[0] + (cut[keys[i]] == null ? '' : String(cut[keys[i]]));
        }
        return text;
    }

    function lengthDesc(a, b) {
        return b.length - a.length;
    }

    function appendLegacyHtml(target, raw, pcName) {
        raw = (raw || '').split('${PC_NAME}').join(pcName || '');
        raw = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '<br>');
        var doc = new DOMParser().parseFromString('<div>' + raw + '</div>', 'text/html');
        var root = doc.body.firstChild;
        var fragment = document.createDocumentFragment();
        copySafeChildren(root, fragment);
        // T2：legacy 纯文本包一层流容器，CSS 才能收敛行长/行高（文本节点无法被 max-width 约束）
        var flow = document.createElement('div');
        flow.className = 'intel-legacy-flow';
        flow.appendChild(fragment);
        target.appendChild(flow);
    }

    function copySafeChildren(source, target) {
        if (!source) return;
        for (var i = 0; i < source.childNodes.length; i++) {
            var node = source.childNodes[i];
            if (node.nodeType === 3) {
                target.appendChild(document.createTextNode(node.nodeValue));
            } else if (node.nodeType === 1) {
                appendSafeElement(node, target);
            }
        }
    }

    function appendSafeElement(node, target) {
        var tag = node.tagName.toLowerCase();
        var el = null;
        if (tag === 'b' || tag === 'strong') el = document.createElement('strong');
        else if (tag === 'u') el = document.createElement('u');
        else if (tag === 'i') el = document.createElement('em');
        else if (tag === 'br') el = document.createElement('br');
        else if (tag === 'font') {
            el = document.createElement('span');
            var color = node.getAttribute('color') || '';
            if (/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(color)) el.style.color = color;
        }

        if (!el) {
            copySafeChildren(node, target);
            return;
        }
        if (tag !== 'br') copySafeChildren(node, el);
        target.appendChild(el);
    }

    function friendlyIntelError(code) {
        var map = {
            not_ready: '档案数据尚未就绪，请稍候',
            not_found: '未找到对应情报条目',
            invalid_session: '界面内容已过期，请重新打开档案',
            busy: '正在处理另一项读取，请稍候'
        };
        var key = String(code || '');
        if (/[\u4e00-\u9fa5]/.test(key) && (typeof PlayerCopy === 'undefined' || !PlayerCopy || !PlayerCopy.lint(key).length)) {
            return key;
        }
        if (Object.prototype.hasOwnProperty.call(map, key)) return map[key];
        return (typeof PlayerCopy !== 'undefined' && PlayerCopy)
            ? PlayerCopy.text(key, { domain: 'intelligence', fallback: '加载失败，请重试' })
            : '请重试';
    }

    function doClose(accepted) {
        if (accepted !== true && ((_leeStory && _leeStory.blocked()) || (_cowboyTest && _cowboyTest.blocked()))) return false;
        var instance = _panelInstanceId;
        if (Bridge.send({ type: 'panel', cmd: 'close', panel: 'intelligence', panelInstanceId: instance }) === false) {
            if (typeof Toast !== 'undefined') Toast.add('启动器连接不可用，情报档案保持打开。', 'error');
            return false;
        }
        if (window.BootstrapAudio) window.BootstrapAudio.cue('back');  // 语义音效：关闭
        Panels.close(); return true;
    }

    function requestCharacterBuild() {
        if (!_canReturnCharacterBuild || !_panelInstanceId
                || !_refs || !_refs.returnCharacterBtn) return false;
        if (hasReturnBlockingRequest()) {
            if (typeof Toast !== 'undefined') {
                Toast.add('情报档案正在读取，请稍候。', 'error');
            }
            return false;
        }
        _refs.returnCharacterBtn.disabled = true;
        _refs.returnCharacterBtn.textContent = '返回中…';
        if (Bridge.send({
                type:'panel',
                panel:'intelligence',
                cmd:'close',
                panelInstanceId:_panelInstanceId,
                reason:'navigate_character_build'
            }) === false) {
            _refs.returnCharacterBtn.disabled = false;
            _refs.returnCharacterBtn.textContent = '← 返回装备';
            if (typeof Toast !== 'undefined') {
                Toast.add('启动器连接不可用，暂时无法返回装备。', 'error');
            }
            return false;
        }
        if (window.BootstrapAudio) window.BootstrapAudio.cue('back');  // 语义音效：返回装备（发送已被接受）
        _returnNavigationTimer = setTimeout(function() {
            _returnNavigationTimer = null;
            if (!_refs || !_refs.returnCharacterBtn) return;
            _refs.returnCharacterBtn.disabled = false;
            _refs.returnCharacterBtn.textContent = '← 返回装备';
            if (typeof Toast !== 'undefined') Toast.add('返回装备未完成，请重试。', 'error');
        }, 4000);
        return true;
    }

    function togglePageStrip() {
        if (_pagePopupOpen) closePageStrip();
        else openPageStrip();
    }

    function openPageStrip() {
        if (!getPages().length) return;
        if (_pagePopupOpen) return;
        _pagePopupOpen = true;
        _refs.pageStrip.hidden = false;
        _refs.pageIndicator.setAttribute('aria-expanded', 'true');
        // 把三角顶点对准 indicator 几何中心。strip 锚到 jumper 左边沿，所以
        // 三角的 X 坐标就是 indicator 中心相对 jumper 左边沿的偏移。
        var indicatorRect = _refs.pageIndicator.getBoundingClientRect();
        var jumperRect = _refs.pageIndicator.parentElement.getBoundingClientRect();
        var triangleX = indicatorRect.left + indicatorRect.width / 2 - jumperRect.left;
        _refs.pageStrip.style.setProperty('--triangle-x', triangleX.toFixed(1) + 'px');
        // 自动把 active 页号横向滚到中央
        var active = _refs.pageList.querySelector('.intel-page-btn.active');
        if (active && active.scrollIntoView) {
            active.scrollIntoView({ block: 'nearest', inline: 'center' });
        }
    }

    function closePageStrip() {
        if (!_pagePopupOpen) return;
        _pagePopupOpen = false;
        _refs.pageStrip.hidden = true;
        _refs.pageIndicator.setAttribute('aria-expanded', 'false');
    }

    function bindKeyboardAndOutsideClick() {
        unbindKeyboardAndOutsideClick();
        _keyHandler = function(e) {
            if (!_el || !document.contains(_el)) return;
            var target = e.target;
            // 任何 input/textarea/contenteditable 内不拦截（虽然当前 panel 没有这类，
            // 但保留通用兜底以防未来加搜索框等）
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
            var pages = getPages();
            if (e.key === 'ArrowLeft') { e.preventDefault(); movePage(-1); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); movePage(1); }
            else if (e.key === 'Home' && pages.length) { e.preventDefault(); jumpPage(0); }
            else if (e.key === 'End' && pages.length) { e.preventDefault(); jumpPage(pages.length - 1); }
            else if (e.key === 'PageUp' && pages.length) { e.preventDefault(); jumpPage(_selectedPage - 5); }
            else if (e.key === 'PageDown' && pages.length) { e.preventDefault(); jumpPage(_selectedPage + 5); }
            else if (e.key === 'Escape') {
                if (_pagePopupOpen) { e.preventDefault(); closePageStrip(); }
            }
        };
        _outsideClickHandler = function(e) {
            if (!_pagePopupOpen) return;
            if (_refs.pageIndicator.contains(e.target) || _refs.pageStrip.contains(e.target)) return;
            closePageStrip();
        };
        document.addEventListener('keydown', _keyHandler);
        document.addEventListener('mousedown', _outsideClickHandler, true);
    }

    function unbindKeyboardAndOutsideClick() {
        if (_keyHandler) document.removeEventListener('keydown', _keyHandler);
        if (_outsideClickHandler) document.removeEventListener('mousedown', _outsideClickHandler, true);
        _keyHandler = null;
        _outsideClickHandler = null;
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
        if (_resizeObserver) {
            _resizeObserver.disconnect();
            _resizeObserver = null;
        }
    }

    function scheduleScaleUpdate() {
        // T3：PanelScale 句柄自带监听，这里只需手动触发一次同步（内容变化不改变缩放，
        // 但保留既有调用点的语义开销为零）；PanelScale 缺失时走自有 rAF 实现。
        if (_scaleHandle) { _scaleHandle.update(); return; }
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(updateFitScale);
        } else {
            setTimeout(updateFitScale, 0);
        }
    }

    // 以下 updateFitScale/fitPanelToParent 为 PanelScale 缺失时的兜底实现（写 --intel-scale）。
    // 正常路径（overlay.html boot 加载 panel-scale.js）不会走到；_scaleHandle 存在时显式空转，
    // 防止 attach 之前排入的 rAF 回调回写内联几何。
    function updateFitScale() {
        if (_scaleHandle) return;
        if (!_el) return;
        fitPanelToParent();
        var width = _el.clientWidth || _el.offsetWidth || 0;
        var height = _el.clientHeight || _el.offsetHeight || 0;
        if (!width || !height) return;
        var scale = Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT);
        if (!isFinite(scale) || scale <= 0) scale = 1;
        _el.style.setProperty('--intel-scale', scale.toFixed(4));
    }

    function fitPanelToParent() {
        var parent = _el.parentElement;
        var parentWidth = parent ? parent.clientWidth : 0;
        var parentHeight = parent ? parent.clientHeight : 0;
        if (!parentWidth) parentWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        if (!parentHeight) parentHeight = window.innerHeight || document.documentElement.clientHeight || 0;
        if (!parentWidth || !parentHeight) return;

        var aspect = DESIGN_WIDTH / DESIGN_HEIGHT;
        var panelWidth = parentWidth;
        var panelHeight = panelWidth / aspect;
        if (panelHeight > parentHeight) {
            panelHeight = parentHeight;
            panelWidth = panelHeight * aspect;
        }
        panelWidth = Math.max(1, Math.floor(panelWidth));
        panelHeight = Math.max(1, Math.floor(panelHeight));
        if (_el.style.width !== panelWidth + 'px') _el.style.width = panelWidth + 'px';
        if (_el.style.height !== panelHeight + 'px') _el.style.height = panelHeight + 'px';
    }

    return {
        _debugRequestSnapshot: requestSnapshot,
        _debugGetState: function() {
            return {
                itemName: _currentItemName,
                value: _currentValue,
                decryptLevel: _decryptLevel,
                pageIndex: _selectedPage,
                pageCount: getPages().length,
                debug: _debugMode,
                runtime: _runtimeMode,
                hasSnapshot: !!_snapshot,
                contentMode: _snapshot ? (_snapshot.contentMode || 'legacy') : '',
                skin: _snapshot ? (_snapshot.skin || '') : '',
                catalogCount: _catalog.length,
                catalogCollapsed: _drawerCollapsed,
                pagePopupOpen: _pagePopupOpen,
                devbarVisible: _refs && _refs.devbar ? !_refs.devbar.hidden : false,
                canReturnCharacterBuild: _canReturnCharacterBuild,
                panelInstanceId: _panelInstanceId,
                pendingCount: Object.keys(_pending).length,
                returnBlockedByRead: hasReturnBlockingRequest(),
                catalogTab: _catalogTab,
                scale: (_refs && _refs.shell && Number(_refs.shell.style.getPropertyValue('--panel-scale')))
                    || Number(_el.style.getPropertyValue('--intel-scale')) || 1
            };
        },
        _debugSetPage: function(index) {
            var pages = getPages();
            _selectedPage = Math.max(0, Math.min(pages.length - 1, Number(index) || 0));
            renderPageList();
            renderPage();
        }
    };
})();
