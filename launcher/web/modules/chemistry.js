/** 化学生产 — 蓝图风格合成界面，独立于通用工作台。
 *  铺底深蓝 + 白色虚线方格（蓝图底纹）。左区两列合成目录；
 *  选中后右区蓝图展开：所需材料按次序竖排在目录右侧，先横后斜的
 *  亮白线汇聚到右侧大图标的合成结果（与目录同款图标放大）；
 *  右下角放确认合成。所有图标在 img load 完成前不显示。
 *  协议走 CraftingRuntime mux，snapshot/preview/commit 语义与烹饪一致。 */
var ChemistryPanel = (function() {
    'use strict';
    var _host = null;
    var _el = null, _statusEl = null, _listEl = null, _blueprintEl = null,
        _wiresEl = null, _matsEl = null, _resultEl = null, _footEl = null,
        _veilEl = null, _closeButton = null, _moneyEl = null, _kpointsEl = null,
        _searchInputEl = null, _searchClearEl = null;
    var _snapshot = null, _recipes = [], _selectedIndex = -1,
        _selectedRecipe = null, _preview = null, _craftCount = 1;
    var _busy = false, _previewBusy = false, _procurementBusy = false, _generation = 0, _previewSeq = 0;
    var _commitFeedback = null;
    var _searchQuery = '';
    var _draftStore = (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
        && typeof CraftingWorkshopSession.DraftStore === 'function')
        ? new CraftingWorkshopSession.DraftStore() : null;
    var _pendingRestore = null;
    var _boundKeyDown = null;

    function mount(shellEl, deps) {
        _host = deps;
        _generation++; _previewSeq++;
        _snapshot = null; _recipes = []; _selectedIndex = -1;
        _selectedRecipe = null; _preview = null;
        _craftCount = 1; _busy = false; _previewBusy = false; _procurementBusy = false; _commitFeedback = null;
        _searchQuery = '';
        if (_draftStore) _draftStore.clear();
        _pendingRestore = null;
        if (_host && _host.returnContext && _host.returnContext.category === '化学生产') {
            _pendingRestore = _host.returnContext;
        } else if (_host && Number(_host.preferredIndex) >= 0) {
            _pendingRestore = {
                recipeIndex: Number(_host.preferredIndex),
                craftCount: Number(_host.preferredCount) || 1,
                scrollTop: 0
            };
        }
        buildDOM();
        if (shellEl) shellEl.appendChild(_el);
        _boundKeyDown = function(event) {
            if (!_el || !event || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
            if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
                if (typeof Panels !== 'undefined' && Panels && typeof Panels.getActive === 'function'
                        && Panels.getActive() !== 'crafting') return;
                var target = event.target;
                var active = document.activeElement;
                var tag = active && active.tagName ? active.tagName.toLowerCase() : '';
                if (tag === 'input' || tag === 'textarea' || tag === 'select'
                        || (active && active.isContentEditable)
                        || (target && target.closest && target.closest(
                            'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[data-browser-native]'))) return;
                if (_searchInputEl && !_searchInputEl.disabled
                        && !(_searchInputEl.closest && _searchInputEl.closest('[hidden],[inert],[aria-hidden="true"]'))) {
                    event.preventDefault();
                    _searchInputEl.focus();
                    if (typeof _searchInputEl.select === 'function') _searchInputEl.select();
                }
            }
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('keydown', _boundKeyDown);
        }
        refresh();
    }

    function unmount() {
        _generation++; _previewSeq++;
        if (_boundKeyDown) {
            if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
                document.removeEventListener('keydown', _boundKeyDown);
            }
            _boundKeyDown = null;
        }
        releaseTooltipTree(_el);
        if (_el && _el.parentNode) _el.parentNode.removeChild(_el);
        _el = null; _host = null; _snapshot = null; _preview = null;
        _searchInputEl = null; _searchClearEl = null;
        _selectedIndex = -1; _selectedRecipe = null; _pendingRestore = null;
        _busy = false; _previewBusy = false; _procurementBusy = false;
        if (_draftStore) _draftStore.clear();
    }

    function consumeEscape(activeEl) {
        if (_searchInputEl && (activeEl === _searchInputEl || _searchQuery)) {
            if (_searchQuery) {
                _searchQuery = '';
                _searchInputEl.value = '';
                if (_searchClearEl) _searchClearEl.hidden = true;
                renderList();
            }
            if (activeEl === _searchInputEl && typeof _searchInputEl.blur === 'function') {
                _searchInputEl.blur();
            }
            return true;
        }
        return false;
    }

    function buildDOM() {
        _el = document.createElement('div');
        _el.className = 'chem-panel';
        _el.setAttribute('data-feedback-host', '');

        var header = document.createElement('header');
        header.className = 'chem-header';
        header.setAttribute('data-feedback-anchor', '');
        var brand = document.createElement('div');
        brand.className = 'chem-brand';
        brand.innerHTML = '<span class="chem-kicker">基地工坊</span><h1>化学生产</h1>';
        _statusEl = document.createElement('div');
        _statusEl.className = 'chem-status';
        _statusEl.textContent = '同步中';
        var searchWrap = document.createElement('div');
        searchWrap.className = 'chem-search-wrap';
        _searchInputEl = document.createElement('input');
        _searchInputEl.type = 'search';
        _searchInputEl.className = 'chem-search-input';
        _searchInputEl.placeholder = '搜产物名 (/)';
        _searchInputEl.value = _searchQuery;
        _searchInputEl.setAttribute('aria-label', '按名称筛选化学生产目录');
        _searchInputEl.setAttribute('data-browser-native', '1');
        _searchClearEl = document.createElement('button');
        _searchClearEl.type = 'button';
        _searchClearEl.className = 'chem-search-clear';
        _searchClearEl.textContent = '×';
        _searchClearEl.setAttribute('aria-label', '清空搜索');
        _searchClearEl.hidden = !_searchQuery;
        _searchInputEl.addEventListener('input', function() {
            _searchQuery = _searchInputEl.value || '';
            _searchClearEl.hidden = !_searchQuery;
            renderList();
        });
        _searchInputEl.addEventListener('keydown', function(event) {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Escape') {
                event.stopPropagation();
                if (_searchQuery) {
                    _searchQuery = '';
                    _searchInputEl.value = '';
                    _searchClearEl.hidden = true;
                    renderList();
                } else {
                    _searchInputEl.blur();
                }
            }
        });
        _searchClearEl.addEventListener('click', function() {
            _searchQuery = '';
            _searchInputEl.value = '';
            _searchClearEl.hidden = true;
            renderList();
            _searchInputEl.focus();
        });
        searchWrap.appendChild(_searchInputEl);
        searchWrap.appendChild(_searchClearEl);
        var metrics = document.createElement('div');
        metrics.className = 'chem-metrics';
        _moneyEl = document.createElement('span');
        _moneyEl.className = 'chem-metric';
        _kpointsEl = document.createElement('span');
        _kpointsEl.className = 'chem-metric kpoints';
        metrics.appendChild(_moneyEl); metrics.appendChild(_kpointsEl);
        _closeButton = document.createElement('button');
        _closeButton.type = 'button';
        _closeButton.className = 'chem-close';
        _closeButton.textContent = '×';
        _closeButton.setAttribute('aria-label', '关闭化学生产');
        _closeButton.setAttribute('data-audio-cue', 'back');
        _closeButton.addEventListener('click', function() {
            if (_host && _host.requestClose) _host.requestClose('header');
        });
        header.appendChild(brand); header.appendChild(_statusEl);
        header.appendChild(searchWrap);
        header.appendChild(metrics); header.appendChild(_closeButton);

        var body = document.createElement('div');
        body.className = 'chem-body';
        _listEl = document.createElement('div');
        _listEl.className = 'chem-list';
        _listEl.setAttribute('aria-label', '合成目录');

        _blueprintEl = document.createElement('div');
        _blueprintEl.className = 'chem-blueprint';
        _wiresEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        _wiresEl.setAttribute('class', 'chem-wires');
        _wiresEl.setAttribute('aria-hidden', 'true');
        _matsEl = document.createElement('div');
        _matsEl.className = 'chem-materials';
        _resultEl = document.createElement('div');
        _resultEl.className = 'chem-result';
        _footEl = document.createElement('div');
        _footEl.className = 'chem-foot';
        _veilEl = document.createElement('div');
        _veilEl.className = 'chem-veil';
        _blueprintEl.appendChild(_wiresEl); _blueprintEl.appendChild(_matsEl);
        _blueprintEl.appendChild(_resultEl); _blueprintEl.appendChild(_footEl);
        _blueprintEl.appendChild(_veilEl);

        body.appendChild(_listEl); body.appendChild(_blueprintEl);
        _el.appendChild(header); _el.appendChild(body);
        renderList(); renderBlueprint();
    }

    function refresh() {
        if (_statusEl) {
            _statusEl.textContent = '同步中';
            _statusEl.setAttribute('data-state', 'loading');
        }
        var generation = _generation;
        var callId = _host.request('snapshot', {category:'化学生产'}, function(response) {
            if (generation !== _generation || !_el) return;
            if (!response || !response.success) {
                setStatus('读取失败', 'error');
                toast(errorMessage(response && response.error), 'error', {code:response && response.error, domain:'chemistry'});
                renderBlueprint(); return;
            }
            _snapshot = response;
            applyBalance(response.balance);
            setStatus(response.note || '就绪', 'ready');
            _recipes = response.recipes || [];
            var restore = _pendingRestore;
            _pendingRestore = null;
            var restoreApplied = false;
            if (restore && restore.recipeIndex >= 0) {
                var restoredRecipe = findRecipe(restore.recipeIndex);
                var idOk = restoredRecipe && ((!restore.returnSource && !restore.recipeId)
                    || String(restoredRecipe.recipeId || '') === String(restore.recipeId || ''));
                if (idOk) {
                    restoreApplied = true;
                    _searchQuery = String(restore.searchQuery || '');
                    if (_searchInputEl) _searchInputEl.value = _searchQuery;
                    if (_searchClearEl) _searchClearEl.hidden = !_searchQuery;
                    if (restore.useBattleBox === true && _host && typeof _host.applyReturnBattleBox === 'function') {
                        _host.applyReturnBattleBox(true);
                    }
                    _selectedIndex = Number(restoredRecipe.recipeIndex);
                    _selectedRecipe = restoredRecipe;
                    _craftCount = restoredRecipe.batchEligible === true
                        ? Math.max(1, Math.min(99, Math.floor(Number(restore.craftCount) || 1)))
                        : 1;
                    if (_draftStore) _draftStore.set('化学生产', _selectedIndex, _craftCount, 99);
                    _preview = null;
                }
            } else if (_selectedRecipe) {
                var found = findRecipe(_selectedRecipe.recipeIndex);
                if (!found) {
                    _previewSeq++; _previewBusy = false;
                    _selectedRecipe = null; _selectedIndex = -1; _preview = null;
                } else _selectedRecipe = found;
            }
            renderList(); renderBlueprint();
            if (restoreApplied && _listEl && restore.scrollTop > 0) {
                _listEl.scrollTop = restore.scrollTop;
            }
            if (_selectedRecipe) requestPreview();
        });
        if (!callId) {
            setStatus('发送失败', 'error');
            toast('合成通道不可用，请关闭后重试。', 'error', {code:'not_sent', domain:'chemistry'});
        }
    }

    function findRecipe(recipeIndex) {
        for (var i = 0; i < _recipes.length; i++) {
            if (Number(_recipes[i].recipeIndex) === Number(recipeIndex)) {
                return _recipes[i];
            }
        }
        return null;
    }

    function visibleRecipes() {
        var q = String(_searchQuery || '').trim().toLowerCase();
        if (!q) return _recipes;
        var out = [];
        for (var i = 0; i < _recipes.length; i++) {
            var recipe = _recipes[i];
            var displayName = outputDisplayName(recipe).toLowerCase();
            var title = String((recipe && recipe.title) || '').toLowerCase();
            if (displayName.indexOf(q) !== -1 || title.indexOf(q) !== -1) out.push(recipe);
        }
        return out;
    }

    function isRemoteBuying() {
        return !!(_host && typeof _host.isRemoteBuying === 'function' && _host.isRemoteBuying());
    }

    function canRemoteBuy() {
        return !!(_host && typeof _host.openRemoteBuy === 'function');
    }

    function hasMissingMaterials(preview) {
        if (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.hasMissingMaterials === 'function') {
            return CraftingWorkshopSession.hasMissingMaterials(preview);
        }
        return !!(preview && Array.isArray(preview.materials)
            && preview.materials.some(function(item) { return item && item.enough === false; }));
    }

    function remoteBuyText(prop, fallback) {
        return (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
            && CraftingWorkshopSession[prop]) || fallback;
    }

    function outputDisplayName(recipe) {
        if (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.resolveOutputDisplayName === 'function') {
            return CraftingWorkshopSession.resolveOutputDisplayName(recipe);
        }
        return String((recipe && recipe.output && (recipe.output.displayName || recipe.output.name))
            || (recipe && recipe.title) || '');
    }

    function outputSummary(recipe, preview, craftCount) {
        if (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.projectOutputSummary === 'function') {
            return CraftingWorkshopSession.projectOutputSummary(recipe, preview, craftCount, {
                unitWord: '份',
                ownedWord: '现有',
                previewBusy: _previewBusy
            });
        }
        var out = recipe && recipe.output || {};
        var equip = out.itemKind === 'equipment';
        var batch = !equip && !!(recipe && recipe.batchEligible === true);
        var batches = batch ? Math.max(1, Math.floor(Number(craftCount) || 1)) : 1;
        var unit = equip ? 1 : (Number(out.quantity) > 0 && Math.floor(Number(out.quantity)) === Number(out.quantity)
            ? Number(out.quantity) : 1);
        var previewMatches = !!(preview && preview.output && !_previewBusy
            && (preview.craftCount == null ? batches === 1 : Number(preview.craftCount) === batches));
        var total = equip ? 1 : (previewMatches && Number(preview.output.quantity) > 0
            ? Number(preview.output.quantity) : unit * batches);
        var ownedTotal = recipe && recipe.owned && typeof recipe.owned.total === 'number'
            ? recipe.owned.total : null;
        var multi = !equip && unit > 1;
        var shortYieldText = equip ? '本次产出 1 份' : (multi
            ? (batches > 1 ? ('本次产出 ' + total + ' 份（' + unit + ' 份/次 × ' + batches + '）')
                : ('本次产出 ' + total + ' 份（' + unit + ' 份/次）'))
            : ('本次产出 ' + total + ' 份'));
        var ownedText = ownedTotal != null ? ('现有 ' + ownedTotal + ' 份') : '';
        return {
            isEquipment: equip, batchEligible: batch, craftCount: batches,
            unitQuantity: unit, totalQuantity: total, ownedTotal: ownedTotal,
            isMultiUnit: multi, unitBadgeText: multi ? ('×' + unit) : '',
            totalBadgeText: '×' + total, shortYieldText: shortYieldText, ownedText: ownedText
        };
    }

    function formatToast(prefix, crafted, fallbackName) {
        if (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.formatCraftedToast === 'function') {
            return CraftingWorkshopSession.formatCraftedToast(prefix, crafted, fallbackName);
        }
        var name = (crafted && crafted.displayName) || fallbackName || '';
        var qty = (crafted && crafted.itemKind !== 'equipment' && Number(crafted.quantity) > 0)
            ? Math.floor(Number(crafted.quantity)) : null;
        return prefix + name + (qty != null ? (' ×' + qty) : '');
    }

    function buildRemoteBuyButton(cls, onClick) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = cls;
        btn.setAttribute('data-crafting-remote-buy', 'true');
        btn.setAttribute('data-audio-cue', 'activate');
        btn.textContent = isRemoteBuying()
            ? remoteBuyText('REMOTE_BUY_BUSY_LABEL', '核算中…')
            : remoteBuyText('REMOTE_BUY_LABEL', '补齐材料');
        btn.title = remoteBuyText('REMOTE_BUY_TOOLTIP',
            '从已解锁金币 NPC 商店远程补齐可购材料（另收 30% 免跑腿费）');
        btn.setAttribute('aria-label', '从已解锁金币 NPC 商店远程补齐可购材料，另收 30% 免跑腿费');
        btn.disabled = _busy || _previewBusy || _procurementBusy || isRemoteBuying();
        btn.addEventListener('click', onClick);
        return btn;
    }

    function selectRecipe(recipeIndex) {
        if (_busy || _procurementBusy || isRemoteBuying()) return;
        var recipe = findRecipe(recipeIndex);
        if (!recipe) return;
        // Batch 1：同卡再次点击保持选中、数量、有效预览与滚动位置，不静默取消或置 1。
        if (_selectedRecipe && _selectedRecipe.recipeIndex === recipe.recipeIndex) {
            if (!_previewBusy && (!_preview || Number(_preview.craftCount) !== _craftCount)) {
                requestPreview();
            }
            return;
        }
        if (_selectedRecipe && _draftStore) {
            _draftStore.set('化学生产', _selectedIndex, _craftCount, 99);
        }
        _previewSeq++; _previewBusy = false;
        _selectedIndex = Number(recipeIndex);
        _selectedRecipe = recipe;
        _craftCount = (recipe.batchEligible === true && _draftStore)
            ? _draftStore.get('化学生产', _selectedIndex, 99)
            : 1;
        _preview = null; _commitFeedback = null;
        renderList(); renderBlueprint(); requestPreview();
    }

    function deselect() {
        _previewSeq++; _previewBusy = false;
        _selectedIndex = -1; _selectedRecipe = null;
        _preview = null; _commitFeedback = null;
        renderList(); renderBlueprint();
    }

    function requestPreview() {
        if (!_selectedRecipe || _busy) return;
        var seq = ++_previewSeq;
        _previewBusy = true; renderBlueprint();
        var generation = _generation;
        var recipeIndex = _selectedIndex, craftCount = _craftCount;
        var callId = _host.request('preview', {category:'化学生产', recipeIndex:recipeIndex,
            craftCount:craftCount}, function(response) {
            if (generation !== _generation || seq !== _previewSeq || !_el) return;
            _previewBusy = false;
            if (_selectedIndex !== recipeIndex || _craftCount !== craftCount) return;
            if (!response || !response.success) {
                var errMsg = errorMessage(response && response.error);
                _preview = null;
                _commitFeedback = errMsg;
                toast(errMsg, 'error', {code:response && response.error, domain:'chemistry'});
            } else {
                _preview = response;
            }
            renderBlueprint();
        });
        if (!callId && seq === _previewSeq) {
            _previewBusy = false;
            _preview = null;
            _commitFeedback = errorMessage('disconnected');
            renderBlueprint();
        }
    }

    function onBattleBoxChanged() {
        if (_busy || isRemoteBuying() || !_el) return false;
        _previewSeq++;
        _commitFeedback = null;
        if (_selectedRecipe) {
            if (_preview) _preview = Object.assign({}, _preview, {canCommit:false, craftToken:''});
            requestPreview();
        } else {
            _preview = null;
            _previewBusy = false;
            renderBlueprint();
        }
        return true;
    }

    function commit() {
        if (_busy || _previewBusy || _procurementBusy || isRemoteBuying()
                || !_preview || !_preview.canCommit || !_preview.craftToken || !_selectedRecipe) return;
        _busy = true; _commitFeedback = null; renderBlueprint();
        var generation = _generation;
        var craftedName = outputDisplayName(_selectedRecipe);
        _host.request('commit', {category:'化学生产',
            expectedCraftToken:_preview.craftToken}, function(response) {
            if (generation !== _generation || !_el) return;
            _busy = false;
            if (response && response.success) {
                var modSuffix = (response.returnedMods && response.returnedMods.length)
                    ? '（已自动卸下返还插件至材料栏）' : '';
                toast(formatToast('已合成 ', response.crafted, craftedName) + modSuffix, 'success', {silent:true});
                cue('success');
                _commitFeedback = null;
                _preview = null;
                refresh(); return;
            }
            var errMsg = errorMessage(response && response.error);
            cue('rejected');
            toast(errMsg, 'error', {silent:true, code:response && response.error, domain:'chemistry'});
            _commitFeedback = errMsg;
            _preview = null;
            renderBlueprint();
            requestPreview();
        });
    }

    // ── 图标：img load 完成前隐藏，失败退占位框 ──
    function mountIcon(hostEl, iconName, cls) {
        var wrap = document.createElement('span');
        wrap.className = 'chem-iconwrap pending';
        wrap.innerHTML = _host.iconHtml(iconName, cls);
        var imgs = wrap.querySelectorAll('img');
        if (!imgs.length) {
            // 无图占位：直接亮出虚线占位框
            wrap.classList.remove('pending');
            wrap.classList.add('empty');
        }
        var pending = imgs.length, revealed = false;
        function done() {
            if (revealed) return;
            revealed = true;
            wrap.classList.remove('pending');
            wrap.classList.add('loaded');
        }
        for (var i = 0; i < imgs.length; i++) {
            var img = imgs[i];
            if (img.complete && img.naturalWidth > 0) {
                if (--pending === 0) done();
            } else {
                img.addEventListener('load', function() {
                    if (--pending === 0) done();
                });
                img.addEventListener('error', function() {
                    if (--pending === 0) done();
                });
            }
        }
        if (imgs.length && pending === 0) done();
        hostEl.appendChild(wrap);
        return wrap;
    }

    // ── 左：两列合成目录 ──
    function renderList() {
        if (!_listEl) return;
        var prevScroll = _listEl.scrollTop || 0;
        releaseTooltipTree(_listEl);
        _listEl.innerHTML = '';
        var visible = visibleRecipes();
        if (!_recipes.length && _snapshot) {
            var empty = document.createElement('div');
            empty.className = 'chem-empty';
            empty.textContent = '这个分类还没有可合成的配方。';
            _listEl.appendChild(empty);
        } else if (!visible.length && _recipes.length) {
            var filteredEmpty = document.createElement('div');
            filteredEmpty.className = 'chem-empty';
            filteredEmpty.textContent = '未找到匹配“' + _searchQuery.trim() + '”的配方。';
            _listEl.appendChild(filteredEmpty);
        }
        for (var i = 0; i < visible.length; i++) {
            var recipe = visible[i];
            var cell = document.createElement('button');
            cell.type = 'button';
            cell.className = 'chem-cell ' + availabilityClass(recipe.availability)
                + (_selectedRecipe && _selectedRecipe.recipeIndex === recipe.recipeIndex
                    ? ' active' : '');
            cell.setAttribute('data-audio-cue', 'activate');
            var icon = document.createElement('span');
            icon.className = 'chem-cell-icon';
            mountIcon(icon, recipe.output.icon, 'chem-icon');
            var cellSummary = outputSummary(recipe, null, 1);
            var cellNameText = outputDisplayName(recipe);
            var name = document.createElement('span');
            name.className = 'chem-cell-name';
            name.textContent = cellNameText;
            var state = document.createElement('span');
            state.className = 'chem-cell-state';
            state.textContent = availabilityLabel(recipe);
            if (cellSummary.unitBadgeText) {
                var qtyBadge = document.createElement('span');
                qtyBadge.className = 'chem-cell-qty';
                qtyBadge.textContent = cellSummary.unitBadgeText;
                cell.appendChild(qtyBadge);
            }
            if (recipe.title && recipe.title !== cellNameText) cell.title = recipe.title;
            cell.appendChild(icon); cell.appendChild(name); cell.appendChild(state);
            _host.bindTooltip(cell, recipe.output);
            cell.addEventListener('click', bindRecipe(recipe.recipeIndex));
            _listEl.appendChild(cell);
        }
        _listEl.scrollTop = prevScroll;
        function bindRecipe(recipeIndex) {
            return function() { selectRecipe(recipeIndex); };
        }
    }

    // ── 右：蓝图（材料列 + 汇聚线 + 结果大图 + 确认） ──
    function renderBlueprint() {
        if (!_blueprintEl) return;
        releaseTooltipTree(_matsEl);
        releaseTooltipTree(_resultEl);
        _matsEl.innerHTML = ''; _resultEl.innerHTML = '';
        _footEl.innerHTML = ''; _veilEl.innerHTML = '';
        _wiresEl.innerHTML = '';
        _veilEl.classList.toggle('on', !!(_selectedRecipe && _previewBusy && !_preview));
        _el.classList.toggle('chem-pending', !!(_selectedRecipe && _previewBusy && !_preview));

        if (!_selectedRecipe) return;

        if (_preview) {
            renderResult();
            renderMaterials(_preview);
            layoutArc();
            renderFoot();
            // 结果图标有入场缩放，等动画落地再量连线端点。
            var generation = _generation;
            setTimeout(function() {
                if (generation === _generation && _el) drawWires();
            }, 320);
        } else if (_previewBusy) {
            var note = document.createElement('div');
            note.className = 'chem-veil-note';
            note.textContent = '正在核算…';
            _veilEl.appendChild(note);
        } else {
            var idle = document.createElement('div');
            idle.className = 'chem-blueprint-note';
            idle.textContent = _selectedRecipe.canCraftOne
                ? '等待核算结果…' : availabilityLabel(_selectedRecipe);
            _matsEl.appendChild(idle);
        }
        var modNotice = (_preview && typeof CraftingWorkshopSession !== 'undefined'
            && CraftingWorkshopSession && typeof CraftingWorkshopSession.formatReturnedMods === 'function')
            ? CraftingWorkshopSession.formatReturnedMods(_preview.returnedMods) : null;
        if (modNotice && modNotice.summaryText) {
            var modEl = document.createElement('div');
            modEl.className = 'chem-blueprint-note mod-return';
            modEl.textContent = modNotice.summaryText;
            _resultEl.appendChild(modEl);
        }
        var noticeText = _commitFeedback || previewBlockingNote();
        if (noticeText && !_previewBusy) {
            var feedback = document.createElement('div');
            feedback.className = 'chem-blueprint-note warn';
            feedback.textContent = noticeText;
            _matsEl.appendChild(feedback);
        }
    }

    function openProcurement(material, source, opener) {
        if (_busy || _procurementBusy || isRemoteBuying() || !_selectedRecipe
                || !_host || typeof _host.openProcurementShop !== 'function') return;
        _procurementBusy = true;
        renderBlueprint();
        var ok = _host.openProcurementShop({
            recipe: _selectedRecipe,
            material: material,
            source: source,
            opener: opener,
            returnState: {
                craftCount: _craftCount,
                scrollTop: _listEl ? _listEl.scrollTop : 0,
                searchQuery: _searchQuery
            },
            onSettled: function() {
                _procurementBusy = false;
                renderBlueprint();
            }
        });
        if (!ok) {
            _procurementBusy = false;
            renderBlueprint();
        }
    }

    function renderMaterials(preview) {
        var directShop = !!(_host && typeof _host.hasDirectShopNavigation === 'function'
            && _host.hasDirectShopNavigation());
        var materials = preview.materials || [];
        // 分组：药剂/成品(storageKind drug|bag) 与 材料(material_collection) 分弧段，
        // 情报类并入材料组。
        var sorted = materials.slice().sort(function(a, b) {
            return matGroup(a) - matGroup(b);
        });
        for (var m = 0; m < sorted.length; m++) {
            var material = sorted[m];
            var node = document.createElement('div');
            node.className = 'chem-mat ' + (material.enough ? 'met' : 'unmet');
            node.setAttribute('data-group', String(matGroup(material)));
            node.setAttribute('data-arc', '1');
            var mainRow = document.createElement('div');
            mainRow.className = 'chem-mat-main';
            var iconNode = document.createElement('span');
            iconNode.className = 'chem-mat-icon';
            mountIcon(iconNode, material.icon, 'chem-icon-sm');
            var nameNode = document.createElement('span');
            nameNode.className = 'chem-mat-name';
            nameNode.textContent = material.displayName
                + (material.consumed ? '' : '（不消耗）');
            var proc = (!material.enough && typeof CraftingWorkshopSession !== 'undefined'
                && CraftingWorkshopSession && typeof CraftingWorkshopSession.projectMaterialProcurement === 'function')
                ? CraftingWorkshopSession.projectMaterialProcurement(material, directShop) : null;
            var count = document.createElement('span');
            count.className = 'chem-mat-count';
            count.textContent = material.owned + '/' + material.required;
            var markNode = document.createElement('span');
            markNode.className = 'chem-mat-mark ' + (material.enough ? 'ok' : 'no');
            markNode.textContent = material.enough ? '✓' : '✗';
            mainRow.appendChild(iconNode); mainRow.appendChild(nameNode);
            mainRow.appendChild(count); mainRow.appendChild(markNode);
            node.appendChild(mainRow);
            if (proc && ((proc.actions && proc.actions.length) || proc.deficitText)) {
                var subRow = document.createElement('div');
                subRow.className = 'chem-mat-proc';
                if (proc.deficitText) {
                    var defEl = document.createElement('span');
                    defEl.className = 'chem-mat-deficit';
                    defEl.textContent = proc.deficitText;
                    subRow.appendChild(defEl);
                }
                if (proc.actions && proc.actions.length) {
                    for (var ai = 0; ai < proc.actions.length; ai++) {
                        (function(material, act) {
                            var btn = document.createElement('button');
                            btn.type = 'button';
                            btn.className = 'chem-proc-btn';
                            btn.setAttribute('data-procurement-source', act.kind);
                            btn.textContent = act.buttonText;
                            btn.disabled = !act.enabled || _busy || _procurementBusy || isRemoteBuying();
                            if (act.reason) btn.title = act.reason;
                            btn.setAttribute('aria-label', act.enabled
                                ? ('前往' + act.label + '采购 ' + material.displayName)
                                : (act.reason + '，无法前往' + act.label));
                            btn.setAttribute('data-audio-cue', 'activate');
                            btn.addEventListener('click', function(ev) {
                                ev.stopPropagation();
                                openProcurement(material, act.source, btn);
                            });
                            subRow.appendChild(btn);
                        })(material, proc.actions[ai]);
                    }
                }
                node.appendChild(subRow);
            }
            _host.bindTooltip(node, material);
            _matsEl.appendChild(node);
        }
        // 基建条件排在弧的最下段（group 2）。
        var infra = preview.infrastructure instanceof Array ? preview.infrastructure : [];
        for (var i = 0; i < infra.length; i++) {
            var row = infra[i];
            var line = document.createElement('div');
            line.className = 'chem-mat infra ' + (row.met ? 'met' : 'unmet');
            line.setAttribute('data-group', '2');
            line.setAttribute('data-arc', '1');
            var nameEl = document.createElement('span');
            nameEl.className = 'chem-mat-name';
            nameEl.textContent = row.name + (row.appliance ? '·' + row.appliance : '');
            var mark = document.createElement('span');
            mark.className = 'chem-mat-mark ' + (row.met ? 'ok' : 'no');
            mark.textContent = row.met ? '✓' : '✗';
            line.appendChild(nameEl); line.appendChild(mark);
            _matsEl.appendChild(line);
        }
    }

    // 0=药剂/成品，1=材料（含情报类并入）。storageKind 由 preview 权威投影。
    function matGroup(material) {
        var kind = material && material.storageKind;
        return (kind === 'drug' || kind === 'bag') ? 0 : 1;
    }

    // 环绕布局：材料行右缘落在以结果图标为圆心的弧上，组间留角距。
    function layoutArc() {
        var rows = _matsEl.querySelectorAll('.chem-mat[data-arc]');
        var figure = _resultEl.querySelector('.chem-result-figure');
        if (!rows.length || !figure) return;
        var base = _blueprintEl.getBoundingClientRect();
        var scale = _blueprintEl.offsetWidth
            ? base.width / _blueprintEl.offsetWidth : 1;
        if (!isFinite(scale) || scale <= 0) scale = 1;
        var target = figure.getBoundingClientRect();
        var cx = (target.left + target.width / 2 - base.left) / scale;
        var cy = (target.top + target.height / 2 - base.top) / scale;
        // 半径受限于左边距与材料行宽（行向左展开）
        var rowW = rows[0].offsetWidth || 204;
        var R = Math.max(150, Math.min(300, cx - rowW - 40));
        var step = 24, groupGap = 16;
        var n = rows.length, groups = 0, lastGroup = null;
        for (var g = 0; g < n; g++) {
            var grp = rows[g].getAttribute('data-group');
            if (grp !== lastGroup) { if (lastGroup !== null) groups++; lastGroup = grp; }
        }
        var total = (n - 1) * step + groups * groupGap;
        var maxArc = 120;
        if (total > maxArc) {
            // 行太多时压缩角距，保持不过顶/底
            var shrink = (maxArc - groups * groupGap) / Math.max(1, (n - 1));
            step = Math.max(10, shrink);
            total = (n - 1) * step + groups * groupGap;
        }
        var theta = total / 2; // 首行在最上（θ>0 向上）
        lastGroup = null;
        for (var i = 0; i < n; i++) {
            var row = rows[i];
            var grp2 = row.getAttribute('data-group');
            if (lastGroup !== null && grp2 !== lastGroup) theta -= groupGap;
            lastGroup = grp2;
            var rad = theta * Math.PI / 180;
            var rightX = cx - R * Math.cos(rad);
            var midY = cy - R * Math.sin(rad);
            row.style.left = (rightX - rowW) + 'px';
            row.style.top = (midY - row.offsetHeight / 2) + 'px';
            theta -= step;
        }
    }

    function renderResult() {
        var recipe = _selectedRecipe;
        var summary = outputSummary(recipe, _preview, _craftCount);
        var dispName = outputDisplayName(recipe);
        var figure = document.createElement('div');
        figure.className = 'chem-result-figure';
        mountIcon(figure, recipe.output.icon, 'chem-icon-lg');
        var qtyTag = document.createElement('span');
        qtyTag.className = 'chem-result-qty';
        qtyTag.textContent = summary.totalBadgeText;
        figure.appendChild(qtyTag);
        _host.bindTooltip(figure, recipe.output);
        _resultEl.appendChild(figure);
        var name = document.createElement('div');
        name.className = 'chem-result-name';
        name.textContent = dispName;
        _resultEl.appendChild(name);
        if (recipe.title && recipe.title !== dispName) {
            var recipeSub = document.createElement('div');
            recipeSub.className = 'chem-result-recipe';
            recipeSub.textContent = recipe.title;
            _resultEl.appendChild(recipeSub);
        }
        var yieldEl = document.createElement('div');
        yieldEl.className = 'chem-result-yield';
        yieldEl.textContent = summary.shortYieldText;
        _resultEl.appendChild(yieldEl);
        var owned = document.createElement('div');
        owned.className = 'chem-result-owned';
        owned.textContent = summary.ownedText || ('现有 ' + (recipe.owned ? recipe.owned.total : 0) + ' 份');
        _resultEl.appendChild(owned);
        if (_preview && hasMissingMaterials(_preview) && canRemoteBuy()) {
            var remoteHint = document.createElement('div');
            remoteHint.className = 'chem-blueprint-note remote-hint';
            remoteHint.textContent = '缺料可点右下「补齐材料」远程代购（+30% 免跑腿费）';
            _resultEl.appendChild(remoteHint);
        }
    }

    function renderFoot() {
        var recipe = _selectedRecipe;
        var summary = outputSummary(recipe, _preview, _craftCount);
        var remoteBuying = isRemoteBuying();
        if (recipe.batchEligible) {
            var stepper = document.createElement('div');
            stepper.className = 'chem-count';
            var minus = document.createElement('button');
            minus.type = 'button'; minus.textContent = '−';
            minus.setAttribute('aria-label', summary.isMultiUnit ? '减少一批' : '减少一份');
            minus.disabled = _craftCount <= 1 || _busy || _procurementBusy || remoteBuying;
            minus.addEventListener('click', function() { setCraftCount(_craftCount - 1); });
            var input = document.createElement('input');
            input.className = 'chem-count-input';
            input.type = 'text'; input.inputMode = 'numeric';
            input.value = String(_craftCount);
            input.disabled = _busy || _procurementBusy || remoteBuying;
            input.setAttribute('aria-label', summary.isMultiUnit ? '合成批数' : '合成份数');
            input.addEventListener('change', function() {
                setCraftCount(Number(input.value));
            });
            input.addEventListener('keydown', function(event) {
                if (event.isComposing || event.keyCode === 229) return;
                if (event.key === 'Enter') { input.blur(); }
                else if (event.key === 'Escape') {
                    event.stopPropagation();
                    input.value = String(_craftCount); input.blur();
                }
            });
            var plus = document.createElement('button');
            plus.type = 'button'; plus.textContent = '+';
            plus.setAttribute('aria-label', summary.isMultiUnit ? '增加一批' : '增加一份');
            plus.disabled = _craftCount >= maxCount() || _busy || _procurementBusy || remoteBuying;
            plus.addEventListener('click', function() { setCraftCount(_craftCount + 1); });
            stepper.appendChild(minus); stepper.appendChild(input); stepper.appendChild(plus);
            _footEl.appendChild(stepper);
        }
        var cost = document.createElement('div');
        cost.className = 'chem-cost';
        cost.textContent = costText(recipe);
        _footEl.appendChild(cost);
        if (_preview && hasMissingMaterials(_preview) && canRemoteBuy()) {
            _footEl.appendChild(buildRemoteBuyButton('chem-proc-btn chem-remote-buy-btn', function(ev) {
                ev.stopPropagation();
                _host.openRemoteBuy({
                    recipe: _selectedRecipe,
                    craftCount: _craftCount,
                    opener: ev.currentTarget,
                    onStateChange: renderBlueprint,
                    onCommitted: function() { _preview = null; _commitFeedback = null; refresh(); },
                    onNeedSync: function() { _preview = null; refresh(); }
                });
            }));
        }
        var confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.className = 'chem-confirm';
        var idleLabel = recipe.batchEligible
            ? (summary.isMultiUnit
                ? ('确认合成（得 ' + summary.totalQuantity + ' 份）')
                : (_craftCount > 1 ? ('确认合成 ' + summary.totalQuantity + ' 份') : '确认合成'))
            : '确认合成';
        if (recipe.batchEligible && (summary.isMultiUnit || _craftCount > 1)) {
            confirm.classList.add('is-yield-label');
        }
        confirm.textContent = _busy ? '合成中…' : remoteBuying ? '代购中…' : _previewBusy ? '核算中…' : idleLabel;
        confirm.setAttribute('aria-label', recipe.batchEligible
            ? ('确认合成 ' + outputDisplayName(recipe) + '，本次获得 ' + summary.totalQuantity + ' 份')
            : ('确认合成 ' + outputDisplayName(recipe)));
        var committable = !!_preview && _preview.canCommit && !_busy && !_previewBusy
            && !_procurementBusy && !remoteBuying;
        confirm.disabled = !committable;
        if (!committable) {
            confirm.setAttribute('aria-disabled', 'true');
            var blockNote = _commitFeedback || previewBlockingNote();
            if (blockNote) confirm.title = blockNote;
        }
        confirm.setAttribute('data-audio-cue', 'activate');
        confirm.addEventListener('click', commit);
        _footEl.appendChild(confirm);
    }

    // 汇聚线：材料行右缘 → 水平 → 斜向 → 结果图标左缘中点
    function drawWires() {
        _wiresEl.innerHTML = '';
        var rows = _matsEl.querySelectorAll('.chem-mat[data-arc]');
        var figure = _resultEl.querySelector('.chem-result-figure');
        if (!rows.length || !figure) return;
        var base = _blueprintEl.getBoundingClientRect();
        // PanelScale 会把 rect 放大成屏幕像素；viewBox 是布局像素，必须归一化。
        var scale = _blueprintEl.offsetWidth
            ? base.width / _blueprintEl.offsetWidth : 1;
        if (!isFinite(scale) || scale <= 0) scale = 1;
        function lx(px) { return (px - base.left) / scale; }
        function ly(py) { return (py - base.top) / scale; }
        var target = figure.getBoundingClientRect();
        var tx = lx(target.left) - 6;
        var ty = ly(target.top + target.height / 2);
        var w = _blueprintEl.clientWidth, h = _blueprintEl.clientHeight;
        _wiresEl.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        _wiresEl.setAttribute('width', w); _wiresEl.setAttribute('height', h);
        var ns = 'http://www.w3.org/2000/svg';
        for (var i = 0; i < rows.length; i++) {
            var rect = rows[i].getBoundingClientRect();
            var sx = lx(rect.right);
            var sy = ly(rect.top + rect.height / 2);
            var elbowX = sx + 26;
            var path = document.createElementNS(ns, 'path');
            path.setAttribute('d',
                'M ' + sx + ' ' + sy + ' H ' + elbowX + ' L ' + tx + ' ' + ty);
            path.setAttribute('class', 'chem-wire'
                + (rows[i].classList.contains('unmet') ? ' dim' : ''));
            _wiresEl.appendChild(path);
        }
    }

    function availabilityLabel(recipe) {
        switch (recipe.availability) {
            case 'ready': return '可合成';
            case 'infrastructure_locked': return '缺设备';
            case 'level_locked': return '等级不足';
            case 'mod_return_failed': return '插件无法返还';
            case 'material_missing': return '缺材料';
            case 'insufficient_money': return '金币不足';
            case 'insufficient_kpoint': return 'K点不足';
            case 'inventory_full': return '栏位不足';
            default: return '暂不可合成';
        }
    }

    function availabilityClass(availability) {
        return availability === 'ready' ? 'is-ready' : 'is-blocked';
    }

    function previewBlockingNote() {
        if (!_preview || _preview.canCommit) return '';
        if (_preview.blockingError) return errorMessage(_preview.blockingError);
        if (_preview.enoughSpace === false) return errorMessage('inventory_full');
        if (_preview.enoughMoney === false) return errorMessage('insufficient_money');
        if (_preview.enoughKpoints === false) return errorMessage('insufficient_kpoint');
        if (_preview.levelAllowed === false) return errorMessage('level_locked');
        if (_preview.enoughMaterials === false) return errorMessage('material_missing');
        return '当前暂不满足合成条件，请检查材料、费用与背包空间。';
    }

    function maxCount() {
        if (_preview && Number.isInteger(_preview.maxCraftCount)) {
            return Math.max(1, _preview.maxCraftCount);
        }
        return 99;
    }

    function setCraftCount(next) {
        if (_busy || _procurementBusy || isRemoteBuying()) return;
        var value = Math.floor(Number(next));
        if (isNaN(value)) value = 1;
        value = Math.max(1, Math.min(maxCount(), value));
        if (value === _craftCount) { renderBlueprint(); return; }
        _craftCount = value;
        if (_selectedRecipe && _draftStore) _draftStore.set('化学生产', _selectedIndex, _craftCount, 99);
        if (_preview) _preview = Object.assign({}, _preview, {canCommit:false, craftToken:''});
        _commitFeedback = null;
        renderBlueprint(); requestPreview();
    }

    function costText(recipe) {
        var money = Number(recipe.baseCost && recipe.baseCost.money || 0);
        var kpoints = Number(recipe.baseCost && recipe.baseCost.kpoints || 0);
        var parts = [];
        if (money > 0) parts.push('金币 ' + _host.formatNumber(money * _craftCount));
        if (kpoints > 0) parts.push('K点 ' + _host.formatNumber(kpoints * _craftCount));
        return parts.length ? '费用：' + parts.join('　') : '免加工费';
    }

    function applyBalance(balance) {
        if (!balance) return;
        _moneyEl.textContent = '金币 ' + _host.formatNumber(balance.money);
        _kpointsEl.textContent = 'K点 ' + _host.formatNumber(balance.kpoints);
    }

    function setStatus(text, state) {
        _statusEl.textContent = text;
        _statusEl.setAttribute('data-state', state);
    }

    function errorMessage(error) {
        var messages = {category_not_found:'未找到化学生产分类。', recipe_not_found:'配方已变化。',
            item_not_found:'未找到该材料或产物。', level_locked:'角色等级与逆向等级不足。',
            infrastructure_locked:'设备未就绪，需要先在基地建造。',
            batch_not_supported:'该产物只能逐份合成。',
            mod_return_failed:'已装插件无法安全返还。请换用未装插件的装备，或在战备箱备好后启用直扣。',
            stale_snapshot:'配方目录已更新，请重新同步。'};
        return messages[error] || (typeof PlayerCopy !== 'undefined' && PlayerCopy
            ? PlayerCopy.text(error, {domain:'chemistry', fallback:'合成操作失败，请重试。'})
            : '合成操作失败，请重试。');
    }

    function toast(message, severity, opts) { if (_host && _host.toast) _host.toast(message, severity, opts); }
    function cue(name) { if (_host && _host.cue) _host.cue(name); }
    // 工作台合同：节点脱离 DOM 前释放域内 tooltip binding。
    function releaseTooltipTree(node) {
        if (node && _host && _host.releaseTooltipTree) _host.releaseTooltipTree(node);
    }

    return {
        mount:mount,
        unmount:unmount,
        refresh:refresh,
        consumeEscape:consumeEscape,
        onBattleBoxChanged:onBattleBoxChanged,
        isCommitting:function() { return _busy; },
        isBusy:function() { return _busy || _previewBusy || _procurementBusy || isRemoteBuying(); },
        debugState:function() { return {
            selectedIndex:_selectedIndex,
            craftCount:_craftCount, busy:_busy, previewBusy:_previewBusy,
            procurementBusy:_procurementBusy, searchQuery:_searchQuery,
            recipes:_recipes.length
        }; }
    };
})();
