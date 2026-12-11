/** 理发店 — AS2 权威目录、本地纸娃娃预览、单一 commit 写入口。 */
var HairdresserPanel = (function() {
    'use strict';

    var DESIGN_W = 1024;
    var DESIGN_H = 576;
    var BALD_IDENTIFIER = '光头';
    var CATALOG_DENSITY_KEY = 'cf7.hairdresser.catalog-density';
    var GENDER_TABS = ['全部', '男式', '女式'];
    var NEUTRAL_SUMMARY = '试戴与当前已保存发型一致。';
    var _config = (typeof window !== 'undefined' && window.__HAIRDRESSER_CONFIG__) || {};
    var _manifestUrl = _config.manifestUrl || 'assets/dressup/manifest.json';
    var _manifest = null;
    var _manifestPromise = null;
    var _manifestError = '';
    var _manifestLoading = false;

    var _shellEl = null;
    var _rootEl = null;
    var _catalogEl = null;
    var _emptyEl = null;
    var _currentCardEl = null;
    var _genderTabsEl = null;
    var _densityEl = null;
    var _summaryEl = null;
    var _previewModeEl = null;
    var _canvasEl = null;
    var _fallbackEl = null;
    var _previewNameEl = null;
    var _currentEl = null;
    var _countEl = null;
    var _genderEl = null;
    var _faceEl = null;
    var _statusEl = null;
    var _errorEl = null;
    var _retryButton = null;
    var _commitButton = null;
    var _cancelButton = null;
    var _closeButton = null;
    var _scaleHandle = null;
    var _renderer = null;
    var _tooltipScope = null;
    var _tooltipCache = {};

    var _snapshot = null;
    var _selectedIndex = -1;
    var _density = loadCatalogDensity();
    var _genderTab = '全部';
    var _previewMode = 'bust';
    var _portrait = null;
    var _previewMissingItems = [];
    var _busy = false;
    var _snapshotBusy = false;
    var _needsReconcile = false;
    var _needsRefresh = false;
    var _reconcileExpected = '';
    var _reconcileOutcome = '';
    var _hostReconcileFlags = null;
    var _errorText = '';
    var _statusText = '正在同步发型目录…';
    var _statusState = 'loading';
    var _generation = 0;
    var _previewIssue = '';
    var _previewFields = [];
    var _resolvedFaceKey = '';
    var _resolvedHairKey = '';
    var _lastRendererMeta = null;

    var _mux = new HairdresserRuntime.RequestMux({
        send: function(message) { return Bridge.send(message); },
        timeoutMs: _config.requestTimeoutMs,
        sessionNonce: _config.sessionNonce
    });

    Panels.register('hairdresser', {
        create: createDOM,
        onOpen: onOpen,
        onClose: cleanup,
        onRequestClose: requestClose,
        onForceClose: function() {
            cleanup();
            toast('连接已断开，理发店已关闭。', 'error', {persistAfterClose:true});
        }
    });

    function makeNode(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function makeButton(className, text, ariaLabel) {
        var button = makeNode('button', className, text);
        button.type = 'button';
        if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
        return button;
    }

    function createDOM() {
        _shellEl = makeNode('div', 'panel-scale-shell hairdresser-scale-shell appearance-service-shell');
        _shellEl.setAttribute('data-feedback-host', '');
        return _shellEl;
    }

    function buildDOM() {
        while (_shellEl.firstChild) _shellEl.removeChild(_shellEl.firstChild);

        _rootEl = makeNode('section', 'hairdresser-panel appearance-service-panel');
        _rootEl.setAttribute('aria-labelledby', 'hairdresser-title');
        _rootEl.setAttribute('data-state', 'loading');

        var header = makeNode('header', 'hairdresser-header appearance-service-header');
        header.setAttribute('data-feedback-anchor', '');
        var heading = makeNode('div', 'hairdresser-heading appearance-service-heading');
        heading.appendChild(makeNode('span', 'hairdresser-kicker appearance-service-kicker', '基地服务 / 免费造型'));
        var title = makeNode('h1', '', '理发店');
        title.id = 'hairdresser-title';
        heading.appendChild(title);
        _currentEl = makeNode('p', 'hairdresser-current appearance-service-current', '当前发型：同步中');
        heading.appendChild(_currentEl);
        header.appendChild(heading);

        _statusEl = makeNode('p', 'hairdresser-header-status appearance-service-status', _statusText);
        _statusEl.setAttribute('role', 'status');
        _statusEl.setAttribute('aria-live', 'polite');
        header.appendChild(_statusEl);

        _closeButton = makeButton('hairdresser-close appearance-service-close', '×', '关闭理发店');
        _closeButton.addEventListener('click', requestClose);
        header.appendChild(_closeButton);
        _rootEl.appendChild(header);

        var body = makeNode('div', 'hairdresser-body appearance-service-body');
        body.appendChild(buildPreviewPane());
        body.appendChild(buildCatalogPane());
        _rootEl.appendChild(body);
        _rootEl.appendChild(buildFooter());
        _shellEl.appendChild(_rootEl);
    }

    function buildPreviewPane() {
        var pane = makeNode('section', 'hairdresser-preview-pane appearance-service-preview-pane');
        pane.setAttribute('aria-labelledby', 'hairdresser-preview-title');
        var titleRow = makeNode('div', 'hairdresser-section-title appearance-service-section-title');
        var title = makeNode('h2', '', '本地试戴');
        title.id = 'hairdresser-preview-title';
        titleRow.appendChild(title);
        _previewModeEl = makeNode('div', 'hairdresser-preview-mode');
        _previewModeEl.setAttribute('role', 'group');
        _previewModeEl.setAttribute('aria-label', '预览模式');
        [['bust', '脸部特写'], ['full', '全身']].forEach(function(pair) {
            var button = makeButton('hairdresser-preview-mode-option', pair[1]);
            button.setAttribute('data-preview-mode', pair[0]);
            button.setAttribute('aria-pressed', pair[0] === _previewMode ? 'true' : 'false');
            button.addEventListener('click', function() { setPreviewMode(pair[0], true); });
            _previewModeEl.appendChild(button);
        });
        // portrait 到达前一律隐藏；旧 asLoader 不回传 portrait 时永远不出现。
        _previewModeEl.hidden = true;
        titleRow.appendChild(_previewModeEl);
        titleRow.appendChild(makeNode('span', 'hairdresser-local-badge appearance-service-badge', '仅本地试戴'));
        pane.appendChild(titleRow);

        var stage = makeNode('div', 'hairdresser-preview-stage appearance-service-preview-stage');
        _canvasEl = makeNode('canvas', 'hairdresser-preview-canvas appearance-service-preview-canvas');
        _canvasEl.width = 360;
        _canvasEl.height = 330;
        _canvasEl.setAttribute('aria-label', '当前选中发型的角色脸部预览');
        stage.appendChild(_canvasEl);
        _fallbackEl = makeNode('p', 'hairdresser-preview-fallback appearance-service-preview-fallback', '');
        _fallbackEl.hidden = true;
        _fallbackEl.setAttribute('role', 'status');
        stage.appendChild(_fallbackEl);
        _previewNameEl = makeNode('div', 'hairdresser-preview-name appearance-service-preview-name', '请选择发型');
        stage.appendChild(_previewNameEl);
        pane.appendChild(stage);

        var facts = makeNode('dl', 'hairdresser-preview-facts appearance-service-preview-facts');
        facts.appendChild(makeNode('dt', '', '角色'));
        _genderEl = makeNode('dd', '', '—');
        facts.appendChild(_genderEl);
        facts.appendChild(makeNode('dt', '', '脸型'));
        _faceEl = makeNode('dd', '', '—');
        facts.appendChild(_faceEl);
        pane.appendChild(facts);
        return pane;
    }

    function buildCatalogPane() {
        var pane = makeNode('section', 'hairdresser-catalog-pane appearance-service-pane');
        pane.setAttribute('aria-labelledby', 'hairdresser-catalog-title');
        var titleRow = makeNode('div', 'hairdresser-section-title appearance-service-section-title');
        var title = makeNode('h2', '', '发型目录');
        title.id = 'hairdresser-catalog-title';
        titleRow.appendChild(title);
        _countEl = makeNode('span', 'hairdresser-catalog-count appearance-service-count', '同步中');
        titleRow.appendChild(_countEl);
        pane.appendChild(titleRow);

        _currentCardEl = makeNode('div', 'hairdresser-current-card');
        pane.appendChild(_currentCardEl);

        var toolbar = makeNode('div', 'hairdresser-catalog-toolbar');
        _genderTabsEl = makeNode('div', 'hairdresser-gender-tabs');
        _genderTabsEl.setAttribute('role', 'tablist');
        _genderTabsEl.setAttribute('aria-label', '按性别分组显示目录');
        GENDER_TABS.forEach(function(tab) {
            var button = makeButton('hairdresser-gender-tab', '');
            button.setAttribute('role', 'tab');
            button.setAttribute('data-gender-tab', tab);
            button.setAttribute('aria-selected', tab === _genderTab ? 'true' : 'false');
            button.tabIndex = tab === _genderTab ? 0 : -1;
            button.appendChild(makeNode('span', '', tab));
            button.appendChild(makeNode('small', '', ''));
            button.addEventListener('click', function() { setGenderTab(tab, true); });
            button.addEventListener('keydown', onGenderTabKeyDown);
            _genderTabsEl.appendChild(button);
        });
        toolbar.appendChild(_genderTabsEl);
        _densityEl = makeNode('div', 'hairdresser-density');
        _densityEl.setAttribute('role', 'group');
        _densityEl.setAttribute('aria-label', '目录显示密度');
        [['compact', '紧凑'], ['full', '完整']].forEach(function(pair) {
            var button = makeButton('hairdresser-density-option', pair[1]);
            button.setAttribute('data-density-option', pair[0]);
            button.setAttribute('aria-pressed', pair[0] === _density ? 'true' : 'false');
            button.addEventListener('click', function() { setCatalogDensity(pair[0], true); });
            _densityEl.appendChild(button);
        });
        toolbar.appendChild(_densityEl);
        pane.appendChild(toolbar);

        _catalogEl = makeNode('div', 'hairdresser-catalog');
        _catalogEl.setAttribute('role', 'listbox');
        _catalogEl.setAttribute('aria-label', '可选发型目录');
        _catalogEl.setAttribute('aria-busy', 'true');
        _catalogEl.setAttribute('data-density', _density);
        _catalogEl.addEventListener('click', onCatalogClick);
        _catalogEl.addEventListener('keydown', onCatalogKeyDown);
        pane.appendChild(_catalogEl);

        _emptyEl = makeNode('div', 'hairdresser-empty', '当前没有可用发型。');
        _emptyEl.hidden = true;
        pane.appendChild(_emptyEl);
        // tooltip 锚条：紧凑格全名提示恒锚到目录列左缘，提示层落在预览列上，
        // 不遮挡正在浏览的候选格（与建角候选注释同一锚定思路）。
        var anchor = makeNode('div', 'hairdresser-tt-anchor', '');
        anchor.setAttribute('aria-hidden', 'true');
        pane.appendChild(anchor);
        return pane;
    }

    function buildFooter() {
        var footer = makeNode('footer', 'hairdresser-footer appearance-service-footer');
        var messages = makeNode('div', 'hairdresser-messages appearance-service-messages');
        _errorEl = makeNode('p', 'hairdresser-error appearance-service-error', '');
        _errorEl.setAttribute('role', 'alert');
        _errorEl.hidden = true;
        messages.appendChild(_errorEl);
        _summaryEl = makeNode('p', 'hairdresser-summary', NEUTRAL_SUMMARY);
        messages.appendChild(_summaryEl);
        var hint = makeNode('p', 'hairdresser-hint appearance-service-hint',
            '点击目录仅预览效果；点击确认后才会更换发型。');
        messages.appendChild(hint);
        footer.appendChild(messages);

        var actions = makeNode('div', 'hairdresser-actions appearance-service-actions');
        _retryButton = makeButton('hairdresser-button secondary hairdresser-retry appearance-service-button', '重新同步');
        _retryButton.hidden = true;
        _retryButton.addEventListener('click', retry);
        actions.appendChild(_retryButton);
        _cancelButton = makeButton('hairdresser-button secondary hairdresser-cancel appearance-service-button', '取消', '取消并关闭理发店');
        _cancelButton.addEventListener('click', requestClose);
        actions.appendChild(_cancelButton);
        _commitButton = makeButton('hairdresser-button primary hairdresser-commit appearance-service-button', '确认更换');
        _commitButton.addEventListener('click', commitSelection);
        actions.appendChild(_commitButton);
        footer.appendChild(actions);
        return footer;
    }

    var _closePanelInstanceId = '';
    function onOpen(el, initData) {
        _closePanelInstanceId = initData && typeof initData.panelInstanceId === 'string' ? initData.panelInstanceId : '';
        _generation++;
        _snapshot = null;
        _selectedIndex = -1;
        _genderTab = '全部';
        _previewMode = 'bust';
        _portrait = null;
        _previewMissingItems = [];
        _busy = false;
        _snapshotBusy = false;
        _needsReconcile = false;
        _needsRefresh = false;
        _reconcileExpected = '';
        _reconcileOutcome = '';
        _hostReconcileFlags = null;
        _errorText = '';
        _statusText = '正在同步发型目录…';
        _statusState = 'loading';
        _previewIssue = '';
        _previewFields = [];
        _resolvedFaceKey = '';
        _resolvedHairKey = '';
        _lastRendererMeta = null;
        buildDOM();
        ensureCatalogTooltipScope();
        if (_scaleHandle) _scaleHandle.detach();
        _scaleHandle = typeof PanelScale !== 'undefined'
            ? PanelScale.attach(_shellEl, DESIGN_W, DESIGN_H) : null;
        _mux.openSession();
        ensureManifest();
        refreshSnapshot(false);
    }

    function cleanup() {
        _generation++;
        _mux.closeSession();
        if (_scaleHandle) {
            _scaleHandle.detach();
            _scaleHandle = null;
        }
        destroyPreviewRenderer();
        disposeCatalogTooltip();
        _snapshot = null;
        _selectedIndex = -1;
        _portrait = null;
        _previewMode = 'bust';
        _previewMissingItems = [];
        _busy = false;
        _snapshotBusy = false;
        _needsReconcile = false;
        _needsRefresh = false;
        _reconcileExpected = '';
    }

    function ensureManifest() {
        if (_manifest) {
            renderPreview();
            return Promise.resolve(_manifest);
        }
        if (_manifestPromise) return _manifestPromise;
        if (typeof DressupDollRenderer === 'undefined') {
            _manifestError = '纸娃娃预览组件未加载';
            renderPreview();
            return Promise.resolve(null);
        }
        _manifestLoading = true;
        _manifestError = '';
        var generation = _generation;
        _manifestPromise = DressupDollRenderer.loadManifest(_manifestUrl).then(function(manifest) {
            _manifest = manifest;
            _manifestLoading = false;
            _manifestPromise = null;
            if (generation === _generation) {
                // 目录可能已先用文字兜底块渲染，manifest 到达后重挂真实图标。
                renderCatalog();
                renderPreview();
            }
            return manifest;
        }, function(error) {
            _manifestLoading = false;
            _manifestPromise = null;
            _manifestError = error && error.message ? error.message : '预览资源加载失败';
            if (generation === _generation) {
                renderCatalog();
                renderPreview();
            }
            throw error;
        });
        // The readable in-panel fallback is the consumer of this failure.
        _manifestPromise.catch(function() {});
        return _manifestPromise;
    }

    function validateSnapshot(response) {
        if (!response || response.success !== true || response.v !== 1) return null;
        if (typeof response.gender !== 'string'
            || !response.gender
            || typeof response.face !== 'string'
            || typeof response.currentHair !== 'string'
            || !Array.isArray(response.catalog)) {
            return null;
        }
        var catalog = [];
        for (var i = 0; i < response.catalog.length; i++) {
            var row = response.catalog[i];
            if (!row || typeof row.identifier !== 'string' || typeof row.name !== 'string') {
                return null;
            }
            catalog.push({
                identifier: row.identifier,
                name: row.name,
                sourceIndex: i
            });
        }
        return {
            gender: response.gender,
            face: response.face,
            currentHair: response.currentHair,
            catalog: catalog,
            portrait: normalizePortrait(response.portrait)
        };
    }

    // portrait 是可选附加投影（旧 asLoader 不回传）：缺省静默降级为仅胸像；
    // 形状不合格同样按缺失处理，绝不抛错阻断目录。槽名→物品名映射逐键严验。
    function normalizePortrait(value) {
        if (!value || typeof value !== 'object') return null;
        var equipment = value.equipment;
        if (!equipment || typeof equipment !== 'object') return null;
        var normalized = {};
        var slots = Object.keys(equipment);
        for (var i = 0; i < slots.length; i++) {
            var itemName = equipment[slots[i]];
            if (typeof itemName !== 'string' || !itemName) return null;
            normalized[slots[i]] = itemName;
        }
        return {
            equipment: normalized,
            hair: typeof value.hair === 'string' ? value.hair : '',
            face: typeof value.face === 'string' ? value.face : ''
        };
    }

    function refreshSnapshot(reconciling) {
        if (_snapshotBusy || _busy) return null;
        _snapshotBusy = true;
        if (!reconciling) _needsRefresh = false;
        _errorText = '';
        setStatus(reconciling ? '正在核对刚才的更换结果…' : '正在同步发型目录…', 'loading');
        var generation = _generation;
        var callbackRan = false;
        var callId = _mux.request('snapshot', {v: 1}, function(response) {
            callbackRan = true;
            if (generation !== _generation) return;
            _snapshotBusy = false;
            var snapshot = validateSnapshot(response);
            if (!snapshot) {
                var error = response && response.success === false
                    ? response.error : 'malformed_response';
                _needsRefresh = true;
                _errorText = errorMessage(error);
                setStatus(reconciling
                    ? '还没确认上次更换结果，请先查看结果。'
                    : '目录同步失败，请重试。', 'error');
                refreshControls();
                return;
            }

            _snapshot = snapshot;
            _portrait = snapshot.portrait;
            if (!_portrait) _previewMode = 'bust';
            _needsRefresh = false;
            _errorText = '';
            if (reconciling && _reconcileExpected) {
                var expected = _reconcileExpected;
                var applied = snapshot.currentHair === expected;
                // Host flags are diagnostics only. The fresh authoritative value
                // is the sole applied/not-applied decision input.
                _hostReconcileFlags = {
                    reconciled: response.reconciled === true,
                    writeApplied: response.writeApplied === true
                };
                _reconcileOutcome = applied ? 'applied' : 'not_applied';
                _needsReconcile = false;
                _reconcileExpected = '';
                _selectedIndex = firstCatalogIndex(snapshot.currentHair);
                setStatus(applied
                    ? '已确认发型更换成功。'
                    : '刚才的更换没有生效，发型保持原样，可重新选择。',
                    applied ? 'ready' : 'warning');
            } else {
                _selectedIndex = firstCatalogIndex(snapshot.currentHair);
                setStatus(snapshot.catalog.length
                    ? '目录已同步，可在本地试戴。'
                    : '目录已同步，但当前没有可用发型。',
                    snapshot.catalog.length ? 'ready' : 'empty');
            }
            renderCatalog();
            renderPreview();
            refreshControls();
        });
        if (!callId && !callbackRan) {
            _snapshotBusy = false;
            _needsRefresh = true;
            _errorText = '理发店尚未准备就绪，请稍后重试。';
            setStatus('目录同步失败，请重试。', 'error');
        }
        refreshControls();
        return callId;
    }

    function firstCatalogIndex(identifier) {
        var rows = _snapshot ? _snapshot.catalog : [];
        for (var i = 0; i < rows.length; i++) {
            if (rows[i].identifier === identifier) return i;
        }
        return rows.length ? 0 : -1;
    }

    function selectedRow() {
        var rows = _snapshot ? _snapshot.catalog : [];
        return _selectedIndex >= 0 && _selectedIndex < rows.length
            ? rows[_selectedIndex] : null;
    }

    // ── 目录展示：名称拆分 / 性别分组 / 图标 ──────────────────────────

    // 「发型-男式-黑暴走头」→ 名称「黑暴走头」+ meta「男式发型」；与建角同款剥前缀逻辑。
    function hairDisplayParts(row) {
        var raw = String(row && (row.name || row.identifier) || '未命名发型').replace(/^\s+|\s+$/g, '');
        var match = raw.match(/^发型[-－_\s]*(男式|女式)[-－_\s]*(.*)$/);
        if (match) {
            return {
                raw: raw,
                name: (match[2] || match[1] + '发型').replace(/^\s+|\s+$/g, ''),
                meta: match[1] + '发型'
            };
        }
        var name = raw.replace(/^发型[-－_\s]*/, '').replace(/^\s+|\s+$/g, '');
        return {raw: raw, name: name || raw, meta: '发型'};
    }

    // 性别只从目录名称前缀确定性解析（发型-男式-* / 发型-女式-*，其余中性）。
    // 这是纯展示分组：不排序、不去重、不改 wire 顺序与重复行。
    function hairGenderGroup(name) {
        var match = String(name || '').match(/^发型[-－_\s]*(男式|女式)/);
        return match ? match[1] : '中性';
    }

    // 中性项（如光头）没有性别归属，随每个性别页签显示。
    function rowVisibleInTab(tab, row) {
        if (tab === '全部') return true;
        var group = hairGenderGroup(row.name || row.identifier);
        return group === '中性' || group === tab;
    }

    function visibleCatalogIndexes() {
        var rows = _snapshot ? _snapshot.catalog : [];
        var visible = [];
        for (var i = 0; i < rows.length; i++) {
            if (rowVisibleInTab(_genderTab, rows[i])) visible.push(i);
        }
        return visible;
    }

    function countVisibleInTab(tab) {
        var rows = _snapshot ? _snapshot.catalog : [];
        var count = 0;
        for (var i = 0; i < rows.length; i++) {
            if (rowVisibleInTab(tab, rows[i])) count++;
        }
        return count;
    }

    function resolveHairIconEntry(identifier) {
        if (!_manifest || !_manifest.skinKeys) return null;
        var entry = _manifest.skinKeys[identifier];
        if ((!entry || !entry.export) && _manifest.appearance && _manifest.appearance.hairById) {
            var map = _manifest.appearance.hairById;
            var mapped = Object.prototype.hasOwnProperty.call(map, identifier) ? map[identifier] : '';
            entry = mapped ? _manifest.skinKeys[mapped] : null;
        }
        return entry && entry.export ? entry : null;
    }

    function makeIconFallback(row) {
        var fallback = makeNode('span', 'hairdresser-style-icon-fallback',
            row && /光头/.test(row.name || row.identifier) ? '无' : '发');
        fallback.setAttribute('aria-hidden', 'true');
        return fallback;
    }

    // 目录图标：manifest skinKeys 取 PNG；光头无 PNG 属预期，加载失败一律降级文字块。
    function hairIconVisual(row) {
        var frame = makeNode('span', 'hairdresser-style-icon');
        var entry = row && resolveHairIconEntry(row.identifier);
        var imageFrame = entry && entry.frames && entry.frames.length ? entry.frames[0] : null;
        var uri = imageFrame && imageFrame.uri || entry && entry.export && entry.export.uri;
        if (uri) {
            var image = document.createElement('img');
            image.className = 'hairdresser-style-icon-image';
            image.alt = '';
            image.setAttribute('aria-hidden', 'true');
            image.loading = 'lazy';
            image.decoding = 'async';
            try { image.src = new URL(uri, _manifest.__baseUrl || document.baseURI).href; }
            catch (e) { image.src = uri; }
            image.addEventListener('error', function() {
                while (frame.firstChild) frame.removeChild(frame.firstChild);
                frame.appendChild(makeIconFallback(row));
            });
            frame.appendChild(image);
        } else {
            frame.appendChild(makeIconFallback(row));
        }
        return frame;
    }

    // ── 紧凑格全名 tooltip：生产 overlay 已全局加载 PanelTooltip（tooltip.js）；
    // harness 等无该模块的环境退化为原生 title，绝不强行引入。
    function ensureCatalogTooltipScope() {
        if (_tooltipScope || typeof PanelTooltip === 'undefined' || !PanelTooltip
            || typeof PanelTooltip.createScope !== 'function') return;
        _tooltipScope = PanelTooltip.createScope('hairdresser-catalog',
            {profile: PanelTooltip.profiles ? PanelTooltip.profiles.dense : 'dense-inspect'});
    }

    function disposeCatalogTooltip() {
        if (_tooltipScope && typeof _tooltipScope.dispose === 'function') _tooltipScope.dispose();
        _tooltipScope = null;
        _tooltipCache = {};
        if (typeof PanelTooltip !== 'undefined' && PanelTooltip && typeof PanelTooltip.hide === 'function') {
            PanelTooltip.hide();
        }
    }

    function catalogTooltipAnchor() {
        return _rootEl ? _rootEl.querySelector('.hairdresser-tt-anchor') : null;
    }

    function bindCatalogTooltip(button, key, text) {
        if (_tooltipScope && typeof _tooltipScope.bindAsync === 'function') {
            _tooltipCache[key] = {success: true};
            _tooltipScope.bindAsync(button, {
                key: key,
                item: String(text || ''),
                cache: _tooltipCache,
                anchor: catalogTooltipAnchor,
                renderBasic: function(value) {
                    var node = document.createElement('div');
                    node.textContent = value;
                    return '<div class="hairdresser-simple-tooltip">' + node.innerHTML + '</div>';
                },
                renderRich: function(value) {
                    var node = document.createElement('div');
                    node.textContent = value;
                    return '<div class="hairdresser-simple-tooltip">' + node.innerHTML + '</div>';
                },
                placement: 'left',
                profile: PanelTooltip.profiles ? PanelTooltip.profiles.dense : 'dense-inspect'
            });
            return;
        }
        button.title = text;
    }

    // ── 目录网格渲染 ──────────────────────────────────────────────────

    function renderCatalog() {
        if (!_catalogEl) return;
        if (_tooltipScope && typeof _tooltipScope.releaseTree === 'function') {
            _tooltipScope.releaseTree(_catalogEl);
        }
        while (_catalogEl.firstChild) _catalogEl.removeChild(_catalogEl.firstChild);
        _catalogEl.setAttribute('data-density', _density);
        var rows = _snapshot ? _snapshot.catalog : [];
        var visible = visibleCatalogIndexes();
        for (var position = 0; position < visible.length; position++) {
            var index = visible[position];
            var row = rows[index];
            var display = hairDisplayParts(row);
            var button = makeButton('hairdresser-style-card', '');
            button.setAttribute('role', 'option');
            button.setAttribute('data-index', String(index));
            button.setAttribute('aria-label', '第 ' + (index + 1) + ' 项，' + display.raw);
            button.setAttribute('aria-posinset', String(position + 1));
            button.setAttribute('aria-setsize', String(visible.length));
            button.appendChild(hairIconVisual(row));
            var copy = makeNode('span', 'hairdresser-style-copy');
            copy.appendChild(makeNode('b', '', display.name));
            copy.appendChild(makeNode('small', 'hairdresser-style-identifier', row.identifier));
            copy.appendChild(makeNode('small', 'hairdresser-style-meta',
                '#' + padOrdinal(index + 1) + ' · ' + display.meta));
            button.appendChild(copy);
            var marker = makeNode('span', 'hairdresser-style-marker', '');
            marker.setAttribute('aria-hidden', 'true');
            button.appendChild(marker);
            bindCatalogTooltip(button, 'hair:' + index + ':' + row.identifier, display.raw);
            _catalogEl.appendChild(button);
        }
        _catalogEl.setAttribute('aria-busy', _snapshotBusy ? 'true' : 'false');
        if (_countEl) _countEl.textContent = rows.length + ' 款';
        if (_emptyEl) _emptyEl.hidden = rows.length !== 0;
        renderCurrentCard();
        refreshGenderTabs();
        refreshDensityControl();
        refreshCatalogSelection();
    }

    // 当前发型槽卡：图标 + 短名 + 「当前」徽标，始终对照已存档发型（非试戴）。
    function renderCurrentCard() {
        if (!_currentCardEl) return;
        while (_currentCardEl.firstChild) _currentCardEl.removeChild(_currentCardEl.firstChild);
        if (!_snapshot) {
            _currentCardEl.setAttribute('aria-label', '当前发型，同步中');
            _currentCardEl.appendChild(makeNode('span', 'hairdresser-current-card-empty', '当前发型：同步中'));
            return;
        }
        var identifier = _snapshot.currentHair;
        var rows = _snapshot.catalog;
        var row = null;
        for (var i = 0; i < rows.length; i++) {
            if (rows[i].identifier === identifier) {
                row = rows[i];
                break;
            }
        }
        var display = hairDisplayParts(row || {identifier: identifier, name: identifier || '未设置'});
        _currentCardEl.setAttribute('aria-label', '当前发型，' + display.raw);
        _currentCardEl.appendChild(hairIconVisual(row || {identifier: identifier, name: display.raw}));
        var copy = makeNode('span', 'hairdresser-current-card-copy');
        copy.appendChild(makeNode('small', '', '当前发型 · ' + display.meta));
        copy.appendChild(makeNode('b', '', display.name));
        _currentCardEl.appendChild(copy);
        _currentCardEl.appendChild(makeNode('span', 'hairdresser-current-card-badge', '当前'));
    }

    // ── 性别页签与密度开关 ────────────────────────────────────────────

    function setGenderTab(tab, user) {
        if (GENDER_TABS.indexOf(tab) < 0) return false;
        var changed = _genderTab !== tab;
        _genderTab = tab;
        // 试戴选中不随页签切换丢失：被过滤的选中项只是不渲染卡片，
        // _selectedIndex 与预览保持不变，roving tabindex 落到可见首项。
        if (changed) renderCatalog();
        else refreshGenderTabs();
        if (changed && user && window.BootstrapAudio) window.BootstrapAudio.cue('select');
        return true;
    }

    function refreshGenderTabs() {
        if (!_genderTabsEl) return;
        var locked = _busy || _snapshotBusy || _needsReconcile;
        var buttons = _genderTabsEl.querySelectorAll('[data-gender-tab]');
        for (var i = 0; i < buttons.length; i++) {
            var tab = buttons[i].getAttribute('data-gender-tab');
            var active = tab === _genderTab;
            buttons[i].setAttribute('aria-selected', active ? 'true' : 'false');
            buttons[i].tabIndex = active ? 0 : -1;
            buttons[i].disabled = locked;
            var count = buttons[i].querySelector('small');
            if (count) count.textContent = _snapshot ? String(countVisibleInTab(tab)) : '';
        }
    }

    function onGenderTabKeyDown(event) {
        var next = GENDER_TABS.indexOf(_genderTab);
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next++;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next--;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = GENDER_TABS.length - 1;
        else return;
        event.preventDefault();
        next = (next + GENDER_TABS.length) % GENDER_TABS.length;
        setGenderTab(GENDER_TABS[next], true);
        var button = _genderTabsEl.querySelector('[data-gender-tab="' + GENDER_TABS[next] + '"]');
        if (button) button.focus();
    }

    function loadCatalogDensity() {
        try {
            var raw = window.localStorage.getItem(CATALOG_DENSITY_KEY);
            if (raw === 'full' || raw === 'compact') return raw;
        } catch (e) {}
        // 77 项目录默认紧凑图标格，一屏尽量全显；完整档给图标+短名+meta。
        return 'compact';
    }

    function setCatalogDensity(mode, user) {
        if (mode !== 'compact' && mode !== 'full') return false;
        var changed = _density !== mode;
        _density = mode;
        try { window.localStorage.setItem(CATALOG_DENSITY_KEY, mode); } catch (e) {}
        if (changed) renderCatalog();
        else refreshDensityControl();
        if (changed && user && window.BootstrapAudio) window.BootstrapAudio.cue('select');
        return true;
    }

    function refreshDensityControl() {
        if (!_densityEl) return;
        var locked = _busy || _snapshotBusy || _needsReconcile;
        var buttons = _densityEl.querySelectorAll('[data-density-option]');
        for (var i = 0; i < buttons.length; i++) {
            var mode = buttons[i].getAttribute('data-density-option');
            buttons[i].setAttribute('aria-pressed', mode === _density ? 'true' : 'false');
            buttons[i].disabled = locked;
        }
    }

    function refreshCatalogSelection() {
        if (!_catalogEl || !_snapshot) return;
        var buttons = _catalogEl.querySelectorAll('.hairdresser-style-card');
        var currentHair = _snapshot.currentHair;
        var locked = _busy || _snapshotBusy || _needsReconcile;
        var tabStopAssigned = false;
        for (var i = 0; i < buttons.length; i++) {
            var index = Number(buttons[i].getAttribute('data-index'));
            var row = _snapshot.catalog[index];
            if (!row) continue;
            var selected = index === _selectedIndex;
            var current = row.identifier === currentHair;
            buttons[i].classList.toggle('selected', selected);
            buttons[i].classList.toggle('current', current);
            buttons[i].setAttribute('aria-selected', selected ? 'true' : 'false');
            buttons[i].disabled = locked;
            var marker = buttons[i].querySelector('.hairdresser-style-marker');
            if (marker) {
                // 紧凑格只容得下单字徽标；语义不变（当前=已存档发型，试戴=本地选中）。
                marker.textContent = current
                    ? (_density === 'compact' ? '当' : '当前')
                    : selected ? (_density === 'compact' ? '试' : '试戴') : '';
                marker.classList.toggle('trial', !current && selected);
            }
            if (selected && !tabStopAssigned) {
                buttons[i].tabIndex = 0;
                tabStopAssigned = true;
            } else {
                buttons[i].tabIndex = -1;
            }
        }
        // 选中项被当前页签过滤掉时，roving tabindex 落到可见首项。
        if (!tabStopAssigned && buttons.length) buttons[0].tabIndex = 0;
    }

    function onCatalogClick(event) {
        var node = event.target;
        while (node && node !== _catalogEl && !node.hasAttribute('data-index')) {
            node = node.parentNode;
        }
        if (!node || node === _catalogEl || node.disabled) return;
        var index = Number(node.getAttribute('data-index'));
        if (!isFinite(index) || index < 0 || !_snapshot || index >= _snapshot.catalog.length) return;
        selectCatalogIndex(index, false);
    }

    // 列数感知：与渲染出的网格实际列数对齐（getComputedStyle 优先，
    // 取不到时按密度卡边值估算——紧凑 36px 格 + 2px 缝 + 两侧 9px padding）。
    function computedCatalogColumns() {
        if (!_catalogEl) return 1;
        try {
            var template = window.getComputedStyle(_catalogEl).gridTemplateColumns;
            if (template && template !== 'none') {
                var columns = template.split(/\s+/).filter(Boolean).length;
                if (columns > 0) return columns;
            }
        } catch (e) {}
        var width = _catalogEl.clientWidth || _catalogEl.getBoundingClientRect().width || 300;
        return _density === 'compact'
            ? Math.max(1, Math.floor((width - 18) / 38))
            : Math.max(1, Math.floor(width / 280));
    }

    function onCatalogKeyDown(event) {
        var node = event.target;
        if (!node || !node.hasAttribute('data-index') || node.disabled || !_snapshot) return;
        // 键盘导航在当前页签的可见子集内进行；data-index 仍是目录绝对序号。
        var buttons = Array.prototype.slice.call(
            _catalogEl.querySelectorAll('.hairdresser-style-card'));
        var position = buttons.indexOf(node);
        if (position < 0 || !buttons.length) return;
        var columns = computedCatalogColumns();
        var next = position;
        if (event.key === 'ArrowRight') next++;
        else if (event.key === 'ArrowLeft') next--;
        else if (event.key === 'ArrowDown') next += columns;
        else if (event.key === 'ArrowUp') next -= columns;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = buttons.length - 1;
        else return;
        next = Math.max(0, Math.min(buttons.length - 1, next));
        event.preventDefault();
        selectCatalogIndex(Number(buttons[next].getAttribute('data-index')), true);
    }

    // 键盘越界导航只滚动目录格，不带动整个面板跳动（preventScroll + 手动贴边）。
    function revealCatalogOption(option) {
        if (!_catalogEl || !option) return;
        var hostRect = _catalogEl.getBoundingClientRect();
        var optionRect = option.getBoundingClientRect();
        if (optionRect.top < hostRect.top) _catalogEl.scrollTop -= hostRect.top - optionRect.top + 6;
        else if (optionRect.bottom > hostRect.bottom) _catalogEl.scrollTop += optionRect.bottom - hostRect.bottom + 6;
    }

    // 换装反馈：试戴重绘后一道扫描光掠过预览舞台，遮住合成硬切；reduced-motion 由 CSS 关闭。
    function flashPreviewSwap() {
        var stage = _rootEl && _rootEl.querySelector('.appearance-service-preview-stage');
        if (!stage) return;
        stage.classList.remove('appearance-service-swap-flash');
        void stage.offsetWidth;
        stage.classList.add('appearance-service-swap-flash');
    }

    function selectCatalogIndex(index, focus) {
        if (!_snapshot || index < 0 || index >= _snapshot.catalog.length) return;
        if (window.BootstrapAudio) window.BootstrapAudio.cue('select');  // audio: hairstyle/option picked (click + arrow keys share this funnel)
        _selectedIndex = index;
        _reconcileOutcome = '';
        _errorText = '';
        setStatus(_snapshot.catalog[index].identifier === _snapshot.currentHair
            ? '这是当前已保存的发型。'
            : '本地试戴中；确认前不会更改角色发型。', 'ready');
        refreshCatalogSelection();
        renderPreview();
        flashPreviewSwap();
        refreshControls();
        if (focus && _catalogEl) {
            var nextButton = _catalogEl.querySelector('.hairdresser-style-card[data-index="' + index + '"]');
            if (nextButton) {
                try { nextButton.focus({preventScroll: true}); } catch (e) { nextButton.focus(); }
                revealCatalogOption(nextButton);
            }
        }
    }

    function hasRenderableSkin(manifest, key) {
        var entry = key && manifest && manifest.skinKeys ? manifest.skinKeys[key] : null;
        return !!(entry && entry.export);
    }

    function resolveAppearanceKey(manifest, field, rawValue) {
        if (hasRenderableSkin(manifest, rawValue)) return rawValue;
        var appearance = manifest && manifest.appearance ? manifest.appearance : {};
        var byId = field === 'face' ? appearance.faceById : appearance.hairById;
        var mapped = byId && Object.prototype.hasOwnProperty.call(byId, rawValue)
            ? byId[rawValue] : '';
        if (field === 'hair' && mapped === BALD_IDENTIFIER) return BALD_IDENTIFIER;
        return hasRenderableSkin(manifest, mapped) ? mapped : '';
    }

    function renderPreview() {
        if (!_canvasEl || !_fallbackEl || !_previewNameEl) return;
        var row = selectedRow();
        _lastRendererMeta = null;
        _resolvedFaceKey = '';
        _resolvedHairKey = '';
        _previewFields = [];
        _previewIssue = '';
        _previewMissingItems = [];
        _previewNameEl.textContent = row
            ? (row.name || row.identifier) : '请选择发型';
        if (_genderEl) _genderEl.textContent = _snapshot ? _snapshot.gender : '—';
        if (_faceEl) _faceEl.textContent = _snapshot ? _snapshot.face : '—';

        if (!row || !_snapshot) {
            clearCanvas();
            setPreviewFallback('目录中没有可预览的发型。', true);
            return;
        }
        if (!_manifest) {
            clearCanvas();
            _previewIssue = _manifestError ? 'manifest_error' : 'manifest_loading';
            setPreviewFallback(_manifestError
                ? '预览资源暂不可用，仍可通过名称选择发型。'
                : '预览资源加载中，名称选择仍然可用。', true);
            return;
        }
        if (_snapshot.gender !== '男' && _snapshot.gender !== '女') {
            clearCanvas();
            _previewIssue = 'gender_unsupported';
            setPreviewFallback(
                '当前角色性别没有可用的纸娃娃预览；发型目录与确认操作仍然可用。',
                true
            );
            return;
        }

        _resolvedFaceKey = resolveAppearanceKey(_manifest, 'face', _snapshot.face);
        var mappedHair = resolveAppearanceKey(_manifest, 'hair', row.identifier);
        var bald = row.identifier === BALD_IDENTIFIER || mappedHair === BALD_IDENTIFIER;
        _resolvedHairKey = bald ? '' : mappedHair;
        _previewFields = bald ? ['脸型'] : ['脸型', '发型'];

        if (!_resolvedFaceKey) _previewIssue = 'face_missing';
        else if (!bald && !_resolvedHairKey) _previewIssue = 'hair_missing';
        if (_previewMode === 'full' && _portrait) renderFullBodyPreview(bald);
        else renderBustPreview(bald);
    }

    // 胸像（默认路径）：对话 rig、脸型+发型、zoom 1.08、margin 22，fallback 语义不变。
    function renderBustPreview(bald) {
        if (_canvasEl) _canvasEl.setAttribute('aria-label', '当前选中发型的角色脸部预览');
        var appearance = {};
        if (_resolvedFaceKey) appearance['脸型'] = _resolvedFaceKey;
        if (!bald && _resolvedHairKey) appearance['发型'] = _resolvedHairKey;

        if (!_renderer) {
            _renderer = DressupDollRenderer.create(_canvasEl, {
                manifest: _manifest,
                animate: false,
                strictFields: true,
                fitFields: ['脸型', '发型'],
                drawFields: ['脸型', '发型'],
                margin: 22,
                zoom: 1.08,
                onRender: function(meta) {
                    _lastRendererMeta = copyRendererMeta(meta);
                    updatePreviewFallback();
                }
            });
        } else {
            _renderer.setManifest(_manifest);
            _renderer.setAnimationEnabled(false);
        }

        var state = DressupDollRenderer.buildStateFromEquipment(_manifest, {
            gender: _snapshot.gender,
            appearance: appearance,
            rig: 'dialogue',
            strictFields: true,
            fitFields: _previewFields,
            drawFields: _previewFields,
            margin: 22,
            zoom: 1.08
        });
        var meta = _renderer.render(state);
        _lastRendererMeta = copyRendererMeta(meta);
        updatePreviewFallback();
    }

    // 全身：共享 CharacterAppearancePreview（战斗 rig、七站姿合并取景、maxScale 12），
    // 数据源为 portrait.equipment + 当前脸型/性别 + 试戴中的发型。
    function renderFullBodyPreview(bald) {
        if (_canvasEl) _canvasEl.setAttribute('aria-label', '当前选中发型与现役装备的角色全身预览');
        if (typeof CharacterAppearancePreview === 'undefined' || !CharacterAppearancePreview) {
            clearCanvas();
            _previewIssue = 'component_missing';
            setPreviewFallback('全身预览组件未加载；脸部特写与目录选择仍然可用。', true);
            return;
        }
        var appearance = {};
        if (_resolvedFaceKey) appearance['脸型'] = _resolvedFaceKey;
        if (!bald && _resolvedHairKey) appearance['发型'] = _resolvedHairKey;

        if (!_renderer) {
            _renderer = CharacterAppearancePreview.create(_canvasEl, {
                manifest: _manifest,
                animate: false,
                onRender: function(meta) {
                    _lastRendererMeta = copyRendererMeta(meta);
                    updatePreviewFallback();
                }
            });
        } else {
            _renderer.setManifest(_manifest);
            _renderer.setAnimationEnabled(false);
        }

        var equipment = _portrait.equipment;
        var items = _manifest.items || {};
        Object.keys(equipment).forEach(function(slot) {
            if (equipment[slot] && !items[equipment[slot]]) _previewMissingItems.push(equipment[slot]);
        });
        var state = CharacterAppearancePreview.buildStateFromEquipment(_manifest, {
            gender: _snapshot.gender,
            equipment: equipment,
            appearance: appearance,
            rig: 'battle',
            stateLabel: '空手站立',
            margin: 12,
            zoom: 1.0
        });
        // 场景化偏离：理发店是发型试戴场景，共享预览的“头盔遮发”会让试戴结果不可见，
        // 这里强制绘制试戴发型；整形/角色构筑的头盔语义不受影响（共享组件本体未改）。
        if (state.hairHidden) {
            state.hairHidden = false;
            if (!bald && _resolvedHairKey) state.keyMap['发型'] = _resolvedHairKey;
            else delete state.keyMap['发型'];
        }
        var meta = _renderer.render(state);
        _lastRendererMeta = copyRendererMeta(meta);
        updatePreviewFallback();
    }

    // 两种模式使用不同的渲染器包装（对话胸像 rig / 战斗全身 rig）：切换即销毁重建，
    // 避免旧实例迟到的图片 onload 回调在新模式上重绘。
    function destroyPreviewRenderer() {
        if (_renderer) {
            _renderer.destroy();
            _renderer = null;
        }
    }

    function setPreviewMode(mode, user) {
        if (mode !== 'bust' && mode !== 'full') return false;
        // 旧 asLoader 无 portrait：永远停留胸像，切换控件也不会显示。
        if (mode === 'full' && !_portrait) return false;
        if (_previewMode === mode) {
            refreshPreviewModeControl();
            return true;
        }
        _previewMode = mode;
        // 切换预览模式不重置本地试戴，选中序号保持原样。
        destroyPreviewRenderer();
        renderPreview();
        flashPreviewSwap();
        refreshPreviewModeControl();
        if (user && window.BootstrapAudio) window.BootstrapAudio.cue('select');
        return true;
    }

    function refreshPreviewModeControl() {
        if (!_previewModeEl) return;
        _previewModeEl.hidden = !_portrait;
        var locked = _busy || _snapshotBusy || _needsReconcile;
        var buttons = _previewModeEl.querySelectorAll('[data-preview-mode]');
        for (var i = 0; i < buttons.length; i++) {
            var active = buttons[i].getAttribute('data-preview-mode') === _previewMode;
            buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
            buttons[i].disabled = locked;
        }
    }

    function copyRendererMeta(meta) {
        if (!meta) return null;
        return {
            holders: meta.holders,
            totalHolders: meta.totalHolders,
            strictFields: meta.strictFields,
            animated: meta.animated,
            missing: meta.missing,
            hairHidden: meta.hairHidden === true,
            pendingImages: meta.pendingImages,
            failedImages: meta.failedImages
        };
    }

    function updatePreviewFallback() {
        if (_previewIssue === 'face_missing') {
            setPreviewFallback('当前脸型缺少可读预览资源；发型名称仍可正常选择。', true);
            return;
        }
        if (_previewIssue === 'hair_missing') {
            setPreviewFallback('这款发型缺少可读预览资源；仍可按名称确认选择。', true);
            return;
        }
        if (_previewIssue === 'component_missing') {
            setPreviewFallback('全身预览组件未加载；脸部特写与目录选择仍然可用。', true);
            return;
        }
        if (_previewMode === 'full' && _previewMissingItems.length) {
            setPreviewFallback(
                '全身预览有 ' + _previewMissingItems.length
                    + ' 件装备素材暂未能显示；试戴发型与确认操作不受影响。',
                true
            );
            return;
        }
        if (_lastRendererMeta && _lastRendererMeta.failedImages > 0) {
            _previewIssue = 'asset_failed';
            setPreviewFallback('预览图片加载失败；发型名称与确认操作仍然可用。', true);
            return;
        }
        if (_previewIssue === 'asset_failed') _previewIssue = '';
        setPreviewFallback('', false);
    }

    function setPreviewFallback(message, visible) {
        if (!_fallbackEl) return;
        _fallbackEl.textContent = message || '';
        _fallbackEl.hidden = !visible;
        if (visible) {
            _fallbackEl.id = 'hairdresser-preview-fallback';
            if (_canvasEl) _canvasEl.setAttribute('aria-describedby', _fallbackEl.id);
        } else if (_canvasEl) {
            _canvasEl.removeAttribute('aria-describedby');
        }
    }

    function clearCanvas() {
        if (!_canvasEl) return;
        var context = _canvasEl.getContext('2d');
        if (context) context.clearRect(0, 0, _canvasEl.width, _canvasEl.height);
    }

    function commitSelection() {
        var row = selectedRow();
        if (!row || !_snapshot || _busy || _snapshotBusy || _needsReconcile
            || row.identifier === _snapshot.currentHair) {
            return;
        }
        if (window.BootstrapAudio) window.BootstrapAudio.cue('activate');  // audio: commit intent（过了本地门才响）
        // The frozen v1 write identity is the identifier string. Duplicate
        // catalog rows stay visible and ordered, but share the same saved value.
        var expected = row.identifier;
        var expectedCurrent = _snapshot.currentHair;
        _busy = true;
        _needsRefresh = false;
        _errorText = '';
        _reconcileOutcome = '';
        setStatus('正在确认更换，请稍候…', 'busy');
        refreshControls();
        var generation = _generation;
        var issuing = true;
        var callbackRan = false;
        var callId = _mux.request('commit', {
            v: 1,
            hairIdentifier: expected,
            expectedCurrentHair: expectedCurrent
        }, function(response) {
            callbackRan = true;
            if (generation !== _generation) return;
            var dispatched = !issuing;
            _busy = false;
            if (isValidCommitSuccess(response, expected)) {
                _snapshot.currentHair = response.currentHair;
                _errorText = '';
                setStatus('发型已更换并保存。', 'ready');
                if (window.BootstrapAudio) window.BootstrapAudio.cue('success');  // audio: authoritative commit ok
                // A definitive authoritative write completes this short flow.
                // Reuse the normal close lifecycle so Host pending cleanup,
                // focus restoration and the close envelope keep one owner.
                requestClose(true);   // 已播 success，关闭不再播 back（一动作一声）
                return;
            }
            if (response && response.success === true) {
                response = {
                    success: false,
                    error: 'malformed_response',
                    requiresReconcile: true
                };
            }
            if (isWriteAmbiguous(response, dispatched)) {
                if (window.BootstrapAudio) window.BootstrapAudio.cue('unknown');  // audio: 超时/reconcile-required，结果不可知
                _needsReconcile = true;
                _reconcileExpected = expected;
                _errorText = '';
                setStatus('还不确定更换是否完成，正在查看最新结果；不会重复操作。', 'reconcile');
                refreshControls();
                refreshSnapshot(true);
                return;
            }
            var error = response && response.error;
            _errorText = errorMessage(error);
            _needsRefresh = error === 'hair_not_found' || error === 'stale_state'
                || error === 'catalog_invalid' || error === 'pricing_unsupported';
            if (window.BootstrapAudio) window.BootstrapAudio.cue('rejected');  // audio: 权威明确失败
            setStatus('更换没有完成，发型保持原样，请稍后重试。', 'error');
            refreshControls();
        });
        issuing = false;
        if (!callId && !callbackRan) {
            _busy = false;
            _errorText = '理发店尚未准备就绪，请稍后重试。';
            if (window.BootstrapAudio) window.BootstrapAudio.cue('illegal');  // audio: 本地未能发出（会话未就绪）
            setStatus('更换没有发出，请稍后重试。', 'error');
            refreshControls();
        }
    }

    function isValidCommitSuccess(response, expected) {
        return !!response && response.success === true && response.v === 1
            && response.operation === 'commit'
            && typeof response.currentHair === 'string'
            && response.currentHair === expected;
    }

    function isWriteAmbiguous(response, dispatched) {
        if (response && response.requiresReconcile === true) return true;
        var error = response && response.error;
        if (error === 'reconcile_required') return true;
        return dispatched && (error === 'timeout' || error === 'client_timeout'
            || error === 'disconnected' || error === 'malformed_response'
            || error === 'invalid_response');
    }

    function retry() {
        if (_busy || _snapshotBusy) return;
        if (_manifestError) ensureManifest();
        refreshSnapshot(_needsReconcile && !!_reconcileExpected);
    }

    function requestClose(silent) {
        if (_busy) {
            toast('发型更换结果正在确认，请稍候。', 'warning');
            return false;
        }
        // audio: 关闭/取消；commit 成功路径显式传 true 保持静默（已播 success，一动作一声），
        // 避免作为 click 回调直接传入 MouseEvent 时被 truthy 误判为静音。
        if (silent !== true && window.BootstrapAudio) window.BootstrapAudio.cue('back');
        Panels.close();
        Bridge.send({type: 'panel', cmd: 'close', panel: 'hairdresser', panelInstanceId: _closePanelInstanceId});
        return true;
    }

    function setStatus(message, state) {
        _statusText = message;
        _statusState = state || 'ready';
        if (_statusEl) {
            _statusEl.textContent = _statusText;
            _statusEl.setAttribute('data-state', _statusState);
        }
        refreshControls();
    }

    function refreshControls() {
        if (!_rootEl) return;
        var row = selectedRow();
        var sameAsCurrent = !!(row && _snapshot && row.identifier === _snapshot.currentHair);
        var locked = _busy || _snapshotBusy || _needsReconcile;
        var rows = _snapshot ? _snapshot.catalog : [];
        var state = _busy ? 'busy'
            : _needsReconcile ? 'reconcile'
            : _errorText ? 'error'
            : _snapshotBusy ? 'loading'
            : rows.length === 0 && _snapshot ? 'empty' : 'ready';
        _rootEl.setAttribute('data-state', state);
        _rootEl.setAttribute('aria-busy', (_busy || _snapshotBusy) ? 'true' : 'false');
        if (_statusEl) {
            _statusEl.textContent = _statusText;
            _statusEl.setAttribute('data-state', _statusState);
        }
        if (_currentEl) {
            _currentEl.textContent = '当前发型：'
                + (_snapshot ? displayNameForIdentifier(_snapshot.currentHair) : '同步中');
        }
        if (_catalogEl) _catalogEl.setAttribute('aria-busy', _snapshotBusy ? 'true' : 'false');
        if (_errorEl) {
            _errorEl.textContent = _errorText;
            _errorEl.hidden = !_errorText;
        }
        if (_retryButton) {
            _retryButton.hidden = !(_needsRefresh || (_needsReconcile && !_snapshotBusy));
            _retryButton.disabled = _busy || _snapshotBusy;
            _retryButton.textContent = _needsReconcile ? '查看结果' : '重新同步';
        }
        if (_commitButton) {
            _commitButton.disabled = locked || !row || sameAsCurrent;
            _commitButton.textContent = _busy ? '确认中…'
                : _needsReconcile ? '待确认结果'
                : sameAsCurrent ? '当前发型' : '确认更换';
        }
        if (_cancelButton) _cancelButton.disabled = _busy;
        if (_closeButton) _closeButton.disabled = _busy;
        refreshSummary();
        refreshGenderTabs();
        refreshDensityControl();
        refreshPreviewModeControl();
        refreshCatalogSelection();
    }

    // 变更摘要：试戴与当前不同时给出「当前：X → 试戴：Y」（短名）；
    // 一致时回到中性文案。既有状态行/错误行职责不变。
    function refreshSummary() {
        if (!_summaryEl) return;
        var row = selectedRow();
        var changed = !!(row && _snapshot && row.identifier !== _snapshot.currentHair);
        if (!changed) {
            _summaryEl.textContent = NEUTRAL_SUMMARY;
            _summaryEl.classList.remove('active');
            return;
        }
        _summaryEl.textContent = '当前：' + displayShortName(_snapshot.currentHair)
            + ' → 试戴：' + hairDisplayParts(row).name;
        _summaryEl.classList.add('active');
    }

    function displayShortName(identifier) {
        var rows = _snapshot ? _snapshot.catalog : [];
        for (var i = 0; i < rows.length; i++) {
            if (rows[i].identifier === identifier) return hairDisplayParts(rows[i]).name;
        }
        return identifier || '未设置';
    }

    function displayNameForIdentifier(identifier) {
        var rows = _snapshot ? _snapshot.catalog : [];
        for (var i = 0; i < rows.length; i++) {
            if (rows[i].identifier === identifier) return rows[i].name || identifier;
        }
        return identifier || '未设置';
    }

    function padOrdinal(value) {
        return value < 10 ? '0' + value : String(value);
    }

    function toast(message, severity, opts) {
        if (typeof Toast !== 'undefined' && Toast.add) Toast.add(message, severity, opts);
    }

    function errorMessage(error) {
        var messages = {
            not_sent: '没有连上游戏，这次更换发型没有发出，请稍后重试。',
            disconnected: '与游戏的连接已断开，请稍后重试。',
            timeout: '游戏响应超时，还不确定更换是否完成；请先查看结果，不要重复操作。',
            client_timeout: '游戏响应超时，还不确定更换是否完成；请先查看结果，不要重复操作。',
            malformed_response: '游戏没有正确回应，请刷新后重试。',
            invalid_response: '游戏没有正确回应，请刷新后重试。',
            reconcile_required: '上次更换结果还没确认，请先查看结果。',
            busy: '理发店正在处理上一项操作，请稍等。',
            hair_not_found: '该发型已不在最新目录中，请重新同步。',
            stale_state: '当前发型已被其他操作修改，请重新同步后再选择。',
            catalog_invalid: '游戏中的发型目录不可用。',
            pricing_unsupported: '当前目录包含暂不支持的收费项目。',
            invalid_payload: '发型选择无效。',
            actor_unavailable: '当前角色暂不可用。',
            save_unavailable: '存档系统暂不可用。',
            refresh_unavailable: '角色装扮暂时无法刷新。',
            unsupported_version: '界面与游戏版本不一致，请重启游戏后再试。',
            unsupported_cmd: '理发店不支持该操作。'
        };
        return messages[error] || (typeof PlayerCopy !== 'undefined' && PlayerCopy
            ? PlayerCopy.text(error, {domain:'hairdresser', fallback:'更换发型没有完成，请稍后重试。'})
            : '更换发型没有完成，请稍后重试。');
    }

    return {
        debugState: function() {
            var row = selectedRow();
            return {
                catalogCount: _snapshot ? _snapshot.catalog.length : 0,
                catalog: _snapshot ? _snapshot.catalog.map(function(item) {
                    return {
                        identifier: item.identifier,
                        name: item.name,
                        sourceIndex: item.sourceIndex
                    };
                }) : [],
                gender: _snapshot ? _snapshot.gender : '',
                face: _snapshot ? _snapshot.face : '',
                currentHair: _snapshot ? _snapshot.currentHair : '',
                selectedIndex: _selectedIndex,
                selectedIdentifier: row ? row.identifier : '',
                density: _density,
                genderTab: _genderTab,
                previewMode: _previewMode,
                portraitReady: !!_portrait,
                previewMissingItems: _previewMissingItems.slice(0),
                busy: _busy,
                snapshotBusy: _snapshotBusy,
                needsReconcile: _needsReconcile,
                needsRefresh: _needsRefresh,
                reconcileExpected: _reconcileExpected,
                reconcileOutcome: _reconcileOutcome,
                hostReconcileFlags: _hostReconcileFlags,
                statusState: _statusState,
                errorText: _errorText,
                manifestReady: !!_manifest,
                manifestLoading: _manifestLoading,
                manifestError: _manifestError,
                previewIssue: _previewIssue,
                previewFields: _previewFields.slice(0),
                resolvedFaceKey: _resolvedFaceKey,
                resolvedHairKey: _resolvedHairKey,
                rendererOptions: {strictFields: true, animate: false},
                rendererMeta: _lastRendererMeta,
                mux: _mux.debugState()
            };
        }
    };
})();
