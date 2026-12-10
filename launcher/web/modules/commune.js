/** 公社防具 — 陈旧工厂档案风格合成界面，独立于通用工作台。
 *  左页：会议纪要（"经蓉都公社各工作组研究决定…"），点选条目画红圈圈阅；
 *  右页：生产指标档案（红头标题 + 图标环绕简介 + 官话 + 物资调拨清单
 *  审计通过/未通过 + 此致敬礼 + 生产大队红圈印章），内容溢出滚动。
 *  物品简介直接用产物 description（跟随物品数据改动）。
 *  协议走 CraftingRuntime mux，snapshot/preview/commit 语义与烹饪一致。 */
var CommunePanel = (function() {
    'use strict';
    var _host = null;
    var _el = null, _statusEl = null, _minutesEl = null, _docEl = null,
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
    var NUMERALS = ['一','二','三','四','五','六','七','八','九','十',
        '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十'];

    function mount(shellEl, deps) {
        _host = deps;
        _generation++; _previewSeq++;
        _snapshot = null; _recipes = []; _selectedIndex = -1;
        _selectedRecipe = null; _preview = null;
        _craftCount = 1; _busy = false; _previewBusy = false; _procurementBusy = false; _commitFeedback = null;
        _searchQuery = '';
        if (_draftStore) _draftStore.clear();
        _pendingRestore = null;
        if (_host && _host.returnContext && _host.returnContext.category === '公社防具') {
            _pendingRestore = _host.returnContext;
        } else if (_host && Number(_host.preferredIndex) >= 0) {
            _pendingRestore = {
                recipeIndex: Number(_host.preferredIndex),
                craftCount: Number(_host.preferredCount) || 1,
                scrollTop: 0,
                detailScrollTop: 0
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
                renderMinutes();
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
        _el.className = 'comm-panel';
        _el.setAttribute('data-feedback-host', '');
        _el.setAttribute('data-feedback-theme', 'paper');

        var header = document.createElement('header');
        header.className = 'comm-header';
        header.setAttribute('data-feedback-anchor', '');
        var brand = document.createElement('div');
        brand.className = 'comm-brand';
        brand.innerHTML = '<span class="comm-kicker">蓉都公社生产大队</span><h1>公社防具</h1>';
        _statusEl = document.createElement('div');
        _statusEl.className = 'comm-status';
        _statusEl.textContent = '同步中';
        var searchWrap = document.createElement('div');
        searchWrap.className = 'comm-search-wrap';
        _searchInputEl = document.createElement('input');
        _searchInputEl.type = 'search';
        _searchInputEl.className = 'comm-search-input';
        _searchInputEl.placeholder = '搜条目 (/)';
        _searchInputEl.value = _searchQuery;
        _searchInputEl.setAttribute('aria-label', '按名称筛选公社防具目录');
        _searchInputEl.setAttribute('data-browser-native', '1');
        _searchClearEl = document.createElement('button');
        _searchClearEl.type = 'button';
        _searchClearEl.className = 'comm-search-clear';
        _searchClearEl.textContent = '×';
        _searchClearEl.setAttribute('aria-label', '清空搜索');
        _searchClearEl.hidden = !_searchQuery;
        _searchInputEl.addEventListener('input', function() {
            _searchQuery = _searchInputEl.value || '';
            _searchClearEl.hidden = !_searchQuery;
            renderMinutes();
        });
        _searchInputEl.addEventListener('keydown', function(event) {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Escape') {
                event.stopPropagation();
                if (_searchQuery) {
                    _searchQuery = '';
                    _searchInputEl.value = '';
                    _searchClearEl.hidden = true;
                    renderMinutes();
                } else {
                    _searchInputEl.blur();
                }
            }
        });
        _searchClearEl.addEventListener('click', function() {
            _searchQuery = '';
            _searchInputEl.value = '';
            _searchClearEl.hidden = true;
            renderMinutes();
            _searchInputEl.focus();
        });
        searchWrap.appendChild(_searchInputEl);
        searchWrap.appendChild(_searchClearEl);
        var metrics = document.createElement('div');
        metrics.className = 'comm-metrics';
        _moneyEl = document.createElement('span');
        _moneyEl.className = 'comm-metric';
        _kpointsEl = document.createElement('span');
        _kpointsEl.className = 'comm-metric kpoints';
        metrics.appendChild(_moneyEl); metrics.appendChild(_kpointsEl);
        _closeButton = document.createElement('button');
        _closeButton.type = 'button';
        _closeButton.className = 'comm-close';
        _closeButton.textContent = '×';
        _closeButton.setAttribute('aria-label', '关闭公社防具');
        _closeButton.setAttribute('data-audio-cue', 'back');
        _closeButton.addEventListener('click', function() {
            if (_host && _host.requestClose) _host.requestClose('header');
        });
        header.appendChild(brand); header.appendChild(_statusEl);
        header.appendChild(searchWrap);
        header.appendChild(metrics); header.appendChild(_closeButton);

        var body = document.createElement('div');
        body.className = 'comm-body';
        _minutesEl = document.createElement('article');
        _minutesEl.className = 'comm-minutes';
        _docEl = document.createElement('article');
        _docEl.className = 'comm-doc';
        _veilEl = document.createElement('div');
        _veilEl.className = 'comm-veil';
        _docEl.appendChild(_veilEl);
        body.appendChild(_minutesEl); body.appendChild(_docEl);
        _el.appendChild(header); _el.appendChild(body);
        renderMinutes(); renderDoc();
    }

    function refresh() {
        if (_statusEl) {
            _statusEl.textContent = '同步中';
            _statusEl.setAttribute('data-state', 'loading');
        }
        var generation = _generation;
        var callId = _host.request('snapshot', {category:'公社防具'}, function(response) {
            if (generation !== _generation || !_el) return;
            if (!response || !response.success) {
                setStatus('读取失败', 'error');
                toast(errorMessage(response && response.error), 'error', {code:response && response.error, domain:'commune'});
                renderDoc(); return;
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
                    if (_draftStore) _draftStore.set('公社防具', _selectedIndex, _craftCount, 99);
                    _preview = null;
                }
            } else if (_selectedRecipe) {
                var found = findRecipe(_selectedRecipe.recipeIndex);
                if (!found) {
                    _previewSeq++; _previewBusy = false;
                    _selectedRecipe = null; _selectedIndex = -1; _preview = null;
                } else _selectedRecipe = found;
            }
            renderMinutes(); renderDoc();
            if (restoreApplied && _minutesEl && restore.scrollTop > 0) {
                _minutesEl.scrollTop = restore.scrollTop;
            }
            if (_selectedRecipe) {
                requestPreview(restoreApplied && restore.detailScrollTop > 0 ? restore.detailScrollTop : null);
            }
        });
        if (!callId) {
            setStatus('发送失败', 'error');
            toast('合成通道不可用，请关闭后重试。', 'error', {code:'not_sent', domain:'commune'});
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
            var displayName = String((recipe && recipe.output && recipe.output.displayName) || recipe.title || '').toLowerCase();
            if (displayName.indexOf(q) !== -1) out.push(recipe);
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
        if (_selectedRecipe && _selectedRecipe.recipeIndex === recipe.recipeIndex) {
            if (!_previewBusy && (!_preview || Number(_preview.craftCount) !== _craftCount)) {
                requestPreview();
            }
            return;
        }
        if (_selectedRecipe && _draftStore) {
            _draftStore.set('公社防具', _selectedIndex, _craftCount, 99);
        }
        _previewSeq++; _previewBusy = false;
        _selectedIndex = Number(recipeIndex);
        _selectedRecipe = recipe;
        _craftCount = (recipe.batchEligible === true && _draftStore)
            ? _draftStore.get('公社防具', _selectedIndex, 99)
            : 1;
        _preview = null; _commitFeedback = null;
        renderMinutes(); renderDoc(); requestPreview();
    }

    function deselect() {
        _previewSeq++; _previewBusy = false;
        _selectedIndex = -1; _selectedRecipe = null;
        _preview = null; _commitFeedback = null;
        renderMinutes(); renderDoc();
    }

    function requestPreview(restoreDetailScroll) {
        if (!_selectedRecipe || _busy) return;
        var seq = ++_previewSeq;
        _previewBusy = true; renderDoc();
        var generation = _generation;
        var recipeIndex = _selectedIndex, craftCount = _craftCount;
        var callId = _host.request('preview', {category:'公社防具', recipeIndex:recipeIndex,
            craftCount:craftCount}, function(response) {
            if (generation !== _generation || seq !== _previewSeq || !_el) return;
            _previewBusy = false;
            if (_selectedIndex !== recipeIndex || _craftCount !== craftCount) return;
            if (!response || !response.success) {
                var errMsg = errorMessage(response && response.error);
                _preview = null;
                _commitFeedback = errMsg;
                toast(errMsg, 'error', {code:response && response.error, domain:'commune'});
            } else {
                _preview = response;
            }
            renderDoc(restoreDetailScroll);
        });
        if (!callId && seq === _previewSeq) {
            _previewBusy = false;
            _preview = null;
            _commitFeedback = errorMessage('disconnected');
            renderDoc();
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
            renderDoc();
        }
        return true;
    }

    function commit() {
        if (_busy || _previewBusy || _procurementBusy || isRemoteBuying()
                || !_preview || !_preview.canCommit || !_preview.craftToken || !_selectedRecipe) return;
        _busy = true; _commitFeedback = null; renderDoc();
        var generation = _generation;
        var craftedName = (_selectedRecipe.output && _selectedRecipe.output.displayName) || _selectedRecipe.title;
        _host.request('commit', {category:'公社防具',
            expectedCraftToken:_preview.craftToken}, function(response) {
            if (generation !== _generation || !_el) return;
            _busy = false;
            if (response && response.success) {
                var modSuffix = (response.returnedMods && response.returnedMods.length)
                    ? '（已自动卸下返还插件至材料栏）' : '';
                var toastText = (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                    && typeof CraftingWorkshopSession.formatCraftedToast === 'function')
                    ? CraftingWorkshopSession.formatCraftedToast('已下线 ', response.crafted, craftedName)
                    : ('已下线 ' + ((response.crafted && response.crafted.displayName) || craftedName)
                        + (response.crafted && response.crafted.itemKind !== 'equipment'
                            && Number(response.crafted.quantity) > 0
                            ? (' ×' + Math.floor(Number(response.crafted.quantity))) : ''));
                toast(toastText + modSuffix, 'success', {silent:true});
                cue('success');
                _commitFeedback = null;
                _preview = null;
                refresh(); return;
            }
            var errMsg = errorMessage(response && response.error);
            cue('rejected');
            toast(errMsg, 'error', {silent:true, code:response && response.error, domain:'commune'});
            _commitFeedback = errMsg;
            _preview = null;
            renderDoc();
            requestPreview();
        });
    }

    function mountIcon(hostEl, iconName, cls) {
        var wrap = document.createElement('span');
        wrap.className = 'comm-iconwrap pending';
        wrap.innerHTML = _host.iconHtml(iconName, cls);
        var imgs = wrap.querySelectorAll('img');
        if (!imgs.length) {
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

    // ── 左页：会议纪要 ──
    function renderMinutes() {
        if (!_minutesEl) return;
        var prevScroll = _minutesEl.scrollTop || 0;
        releaseTooltipTree(_minutesEl);
        _minutesEl.innerHTML = '';
        var head = document.createElement('div');
        head.className = 'comm-minutes-head';
        head.innerHTML = '<b>蓉都公社生产会议纪要</b>'
            + '<small>蓉公产〔七〕第 04 号</small>';
        _minutesEl.appendChild(head);
        var lead = document.createElement('p');
        lead.className = 'comm-minutes-lead';
        lead.textContent = '经蓉都公社各工作组研究决定，针对以下防御用具进行扩大生产：';
        _minutesEl.appendChild(lead);
        var list = document.createElement('div');
        list.className = 'comm-minutes-list';
        var visible = visibleRecipes();
        if (!_recipes.length && _snapshot) {
            var empty = document.createElement('div');
            empty.className = 'comm-empty';
            empty.textContent = '本会期暂无排产条目。';
            list.appendChild(empty);
        } else if (!visible.length && _recipes.length) {
            var filteredEmpty = document.createElement('div');
            filteredEmpty.className = 'comm-empty';
            filteredEmpty.textContent = '未找到匹配“' + _searchQuery.trim() + '”的条目。';
            list.appendChild(filteredEmpty);
        }
        for (var i = 0; i < visible.length; i++) {
            var recipe = visible[i];
            var origIdx = _recipes.indexOf(recipe);
            var item = document.createElement('button');
            item.type = 'button';
            item.className = 'comm-item ' + availabilityClass(recipe.availability)
                + (_selectedRecipe && _selectedRecipe.recipeIndex === recipe.recipeIndex
                    ? ' active' : '');
            item.setAttribute('data-audio-cue', 'activate');
            var num = document.createElement('span');
            num.className = 'comm-item-num';
            num.textContent = NUMERALS[origIdx >= 0 ? origIdx : i] || String((origIdx >= 0 ? origIdx : i) + 1);
            var name = document.createElement('span');
            name.className = 'comm-item-name';
            name.textContent = recipe.output.displayName || recipe.title;
            var state = document.createElement('span');
            state.className = 'comm-item-state';
            state.textContent = availabilityLabel(recipe);
            // 圈阅红圈
            var circle = document.createElement('span');
            circle.className = 'comm-item-circle';
            circle.setAttribute('aria-hidden', 'true');
            item.appendChild(num); item.appendChild(name);
            item.appendChild(state); item.appendChild(circle);
            _host.bindTooltip(item, recipe.output);
            item.addEventListener('click', bindRecipe(recipe.recipeIndex));
            list.appendChild(item);
        }
        _minutesEl.appendChild(list);
        _minutesEl.scrollTop = prevScroll;
        function bindRecipe(recipeIndex) {
            return function() { selectRecipe(recipeIndex); };
        }
    }

    // ── 右页：生产指标档案 ──
    function renderDoc(restoreDetailScroll) {
        if (!_docEl) return;
        var prevPaper = _docEl.querySelector('.comm-paper');
        var prevDetailScroll = restoreDetailScroll != null ? restoreDetailScroll
            : (prevPaper ? prevPaper.scrollTop : 0);
        releaseTooltipTree(_docEl);
        _docEl.innerHTML = '';
        _docEl.appendChild(_veilEl);
        _veilEl.innerHTML = '';
        var pending = !!(_selectedRecipe && _previewBusy && !_preview);
        _veilEl.classList.toggle('on', pending);
        _el.classList.toggle('comm-pending', pending);
        if (pending) {
            var note = document.createElement('div');
            note.className = 'comm-veil-note';
            note.textContent = '正在核算指标…';
            _veilEl.appendChild(note);
        }

        var paper = document.createElement('div');
        paper.className = 'comm-paper';
        _docEl.appendChild(paper);

        if (!_selectedRecipe) {
            var idle = document.createElement('div');
            idle.className = 'comm-doc-idle';
            idle.innerHTML = '<p>—— 请在左侧纪要中圈选排产条目 ——</p>';
            paper.appendChild(idle);
            return;
        }
        renderDocBody(paper);
        if (prevDetailScroll > 0) paper.scrollTop = prevDetailScroll;
    }

    function renderDocBody(paper) {
        var recipe = _selectedRecipe;
        var index = _recipes.indexOf(recipe);

        var summary = (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
            && typeof CraftingWorkshopSession.projectOutputSummary === 'function')
            ? CraftingWorkshopSession.projectOutputSummary(recipe, _preview, _craftCount, {
                unitWord: '件',
                ownedWord: '现存',
                previewBusy: _previewBusy
            }) : {
                isMultiUnit: false,
                totalQuantity: recipe.batchEligible ? _craftCount : 1,
                yieldLabel: '本次产出 ' + (recipe.batchEligible ? _craftCount : 1) + ' 件',
                ownedText: recipe.owned && typeof recipe.owned.total === 'number'
                    ? ('现存 ' + recipe.owned.total + ' 件') : ''
            };

        var head = document.createElement('header');
        head.className = 'comm-doc-head';
        head.innerHTML = '<b>七年计划防御用具产线——'
            + escapeHtml(recipe.output.displayName || recipe.title)
            + '生产指标</b>'
            + '<small>蓉公产字〔七计〕第 ' + pad2(index + 1) + ' 号</small>';
        paper.appendChild(head);

        var yieldBar = document.createElement('div');
        yieldBar.className = 'comm-doc-yield';
        var yieldMain = document.createElement('span');
        yieldMain.className = 'comm-yield-main';
        yieldMain.textContent = summary.yieldLabel;
        yieldBar.appendChild(yieldMain);
        if (summary.ownedText) {
            var yieldOwned = document.createElement('span');
            yieldOwned.className = 'comm-yield-owned';
            yieldOwned.textContent = summary.ownedText;
            yieldBar.appendChild(yieldOwned);
        }
        paper.appendChild(yieldBar);

        // 简介段：图标左浮，文字环绕（沿用物品 description，缺失时用兜底官话）
        var intro = document.createElement('div');
        intro.className = 'comm-doc-intro';
        var figure = document.createElement('span');
        figure.className = 'comm-doc-figure';
        mountIcon(figure, recipe.output.icon, 'comm-icon-lg');
        _host.bindTooltip(figure, recipe.output);
        var cap = document.createElement('span');
        cap.className = 'comm-doc-figcap';
        cap.textContent = '图：' + recipe.output.displayName;
        figure.appendChild(cap);
        intro.appendChild(figure);
        var desc = document.createElement('p');
        desc.textContent = (typeof recipe.output.description === 'string'
            && recipe.output.description)
            ? recipe.output.description
            : '本品列入公社防御用具序列，由产线统一轧制、检验、入库。';
        intro.appendChild(desc);
        paper.appendChild(intro);

        var official = document.createElement('p');
        official.className = 'comm-doc-official';
        official.textContent = '为坚决落实公社扩大再生产指示精神，保障一线防御供给，'
            + '现就本品投产所需物资调拨指标通知如下。请各工作组按清单据实核发，'
            + '逐条审计、照章执行，不得挪用。';
        paper.appendChild(official);

        var listTitle = document.createElement('div');
        listTitle.className = 'comm-doc-list-title';
        var listTitleLabel = document.createElement('span');
        listTitleLabel.textContent = '物资调拨清单：';
        listTitle.appendChild(listTitleLabel);
        if (_preview && hasMissingMaterials(_preview) && canRemoteBuy()) {
            var remoteWrap = document.createElement('span');
            remoteWrap.className = 'comm-remote-wrap';
            var remoteHint = document.createElement('span');
            remoteHint.className = 'comm-remote-hint';
            remoteHint.textContent = '可远程代购（+30% 免跑腿费）';
            remoteWrap.appendChild(remoteHint);
            remoteWrap.appendChild(buildRemoteBuyButton('comm-proc-btn comm-remote-buy-btn', function(ev) {
                ev.stopPropagation();
                _host.openRemoteBuy({
                    recipe: _selectedRecipe,
                    craftCount: _craftCount,
                    opener: ev.currentTarget,
                    onStateChange: renderDoc,
                    onCommitted: function() { _preview = null; _commitFeedback = null; refresh(); },
                    onNeedSync: function() { _preview = null; refresh(); }
                });
            }));
            listTitle.appendChild(remoteWrap);
        }
        paper.appendChild(listTitle);
        var list = document.createElement('div');
        list.className = 'comm-doc-list';
        if (_preview) {
            renderDocMaterials(list, _preview);
        } else if (_previewBusy) {
            var loading = document.createElement('p');
            loading.className = 'comm-doc-note';
            loading.textContent = '指标核算中……';
            list.appendChild(loading);
        } else {
            var wait = document.createElement('p');
            wait.className = 'comm-doc-note';
            wait.textContent = recipe.canCraftOne
                ? '等待核算结果……' : availabilityLabel(recipe);
            list.appendChild(wait);
        }
        paper.appendChild(list);
        var modNotice = (_preview && typeof CraftingWorkshopSession !== 'undefined'
            && CraftingWorkshopSession && typeof CraftingWorkshopSession.formatReturnedMods === 'function')
            ? CraftingWorkshopSession.formatReturnedMods(_preview.returnedMods) : null;
        if (modNotice && modNotice.summaryText) {
            var modEl = document.createElement('p');
            modEl.className = 'comm-doc-note mod-return';
            modEl.textContent = modNotice.summaryText;
            paper.appendChild(modEl);
        }
        var noticeText = _commitFeedback || previewBlockingNote();
        if (noticeText) {
            var feedback = document.createElement('p');
            feedback.className = 'comm-doc-note warn';
            feedback.textContent = noticeText;
            paper.appendChild(feedback);
        }

        var salute = document.createElement('div');
        salute.className = 'comm-doc-salute';
        salute.innerHTML = '<p>此致</p><p class="indent">敬礼！</p>';
        paper.appendChild(salute);

        var foot = document.createElement('div');
        foot.className = 'comm-doc-foot';
        var sign = document.createElement('div');
        sign.className = 'comm-doc-sign';
        sign.innerHTML = '<b>蓉都公社生产大队</b><small>七年计划执行办公室</small>';
        foot.appendChild(sign);
        foot.appendChild(buildSeal());
        var actions = document.createElement('div');
        actions.className = 'comm-doc-actions';
        if (recipe.batchEligible) {
            actions.appendChild(buildStepper());
        }
        var cost = document.createElement('div');
        cost.className = 'comm-cost';
        cost.textContent = costText(recipe);
        actions.appendChild(cost);
        var remoteBuying = isRemoteBuying();
        var confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.className = 'comm-confirm';
        var idleLabel = recipe.batchEligible
            ? (summary.isMultiUnit
                ? ('投产 ' + _craftCount + ' 批（得 ' + summary.totalQuantity + ' 件）')
                : (_craftCount > 1 ? ('投产 ' + summary.totalQuantity + ' 件（确认）') : '投产（确认合成）'))
            : '投产（确认合成）';
        confirm.textContent = _busy ? '投产中…' : remoteBuying ? '代购中…' : _previewBusy ? '核算中…' : idleLabel;
        var committable = !!_preview && _preview.canCommit && !_busy && !_previewBusy
            && !_procurementBusy && !remoteBuying;
        confirm.disabled = !committable;
        if (!committable) {
            confirm.setAttribute('aria-disabled', 'true');
            if (noticeText) confirm.title = noticeText;
        }
        confirm.setAttribute('data-audio-cue', 'activate');
        confirm.addEventListener('click', commit);
        actions.appendChild(confirm);
        foot.appendChild(actions);
        paper.appendChild(foot);
    }

    // 红圈印章：圆环 + 环形文字 + 五角星
    function buildSeal() {
        var seal = document.createElement('div');
        seal.className = 'comm-seal';
        seal.setAttribute('aria-hidden', 'true');
        seal.innerHTML =
            '<svg viewBox="0 0 100 100" width="86" height="86">'
            + '<defs><path id="comm-seal-arc" '
            + 'd="M 50 50 m -33 0 a 33 33 0 1 1 66 0 a 33 33 0 1 1 -66 0"/></defs>'
            + '<circle cx="50" cy="50" r="45" fill="none" '
            + 'stroke="#b03430" stroke-width="2.5"/>'
            + '<text fill="#b03430" font-size="10.5" '
            + 'font-family="SimSun,serif" letter-spacing="1.5">'
            + '<textPath href="#comm-seal-arc" startOffset="2%">'
            + '蓉都公社生产大队·监制</textPath></text>'
            + '<text x="50" y="60" text-anchor="middle" fill="#b03430" '
            + 'font-size="24">★</text>'
            + '</svg>';
        return seal;
    }

    function buildStepper() {
        var stepper = document.createElement('div');
        stepper.className = 'comm-count';
        var minus = document.createElement('button');
        minus.type = 'button'; minus.textContent = '−';
        minus.setAttribute('aria-label', '减少一件');
        minus.disabled = _craftCount <= 1 || _busy || _procurementBusy || isRemoteBuying();
        minus.addEventListener('click', function() { setCraftCount(_craftCount - 1); });
        var input = document.createElement('input');
        input.className = 'comm-count-input';
        input.type = 'text'; input.inputMode = 'numeric';
        input.value = String(_craftCount);
        input.disabled = _busy || _procurementBusy || isRemoteBuying();
        input.setAttribute('aria-label', '投产数量');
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
        plus.setAttribute('aria-label', '增加一件');
        plus.disabled = _craftCount >= maxCount() || _busy || _procurementBusy || isRemoteBuying();
        plus.addEventListener('click', function() { setCraftCount(_craftCount + 1); });
        stepper.appendChild(minus); stepper.appendChild(input); stepper.appendChild(plus);
        return stepper;
    }

    function openProcurement(material, source, opener) {
        if (_busy || _procurementBusy || isRemoteBuying() || !_selectedRecipe
                || !_host || typeof _host.openProcurementShop !== 'function') return;
        _procurementBusy = true;
        renderDoc();
        var paper = _docEl ? _docEl.querySelector('.comm-paper') : null;
        var ok = _host.openProcurementShop({
            recipe: _selectedRecipe,
            material: material,
            source: source,
            opener: opener,
            returnState: {
                craftCount: _craftCount,
                scrollTop: _minutesEl ? _minutesEl.scrollTop : 0,
                detailScrollTop: paper ? paper.scrollTop : 0,
                searchQuery: _searchQuery
            },
            onSettled: function() {
                _procurementBusy = false;
                renderDoc();
            }
        });
        if (!ok) {
            _procurementBusy = false;
            renderDoc();
        }
    }

    function renderDocMaterials(list, preview) {
        var infra = preview.infrastructure instanceof Array ? preview.infrastructure : [];
        for (var i = 0; i < infra.length; i++) {
            var row = infra[i];
            var line = document.createElement('div');
            line.className = 'comm-req infra ' + (row.met ? 'met' : 'unmet');
            var nameEl = document.createElement('span');
            nameEl.className = 'comm-req-name';
            nameEl.textContent = row.name + (row.appliance ? '·' + row.appliance : '');
            var mark = document.createElement('span');
            mark.className = 'comm-req-mark';
            mark.textContent = row.met ? '审计通过' : '审计未通过';
            line.appendChild(nameEl); line.appendChild(mark);
            list.appendChild(line);
        }
        var directShop = !!(_host && typeof _host.hasDirectShopNavigation === 'function'
            && _host.hasDirectShopNavigation());
        var materials = preview.materials || [];
        for (var m = 0; m < materials.length; m++) {
            var material = materials[m];
            var node = document.createElement('div');
            node.className = 'comm-req ' + (material.enough ? 'met' : 'unmet');
            var iconNode = document.createElement('span');
            iconNode.className = 'comm-req-icon';
            mountIcon(iconNode, material.icon, 'comm-icon-sm');
            var nameNode = document.createElement('span');
            nameNode.className = 'comm-req-name';
            var proc = (!material.enough && typeof CraftingWorkshopSession !== 'undefined'
                && CraftingWorkshopSession && typeof CraftingWorkshopSession.projectMaterialProcurement === 'function')
                ? CraftingWorkshopSession.projectMaterialProcurement(material, directShop) : null;
            nameNode.textContent = material.displayName
                + (material.consumed ? '' : '（不消耗）')
                + ' ×' + material.required + '（现存 ' + material.owned
                + (proc && proc.deficitText ? '，' + proc.deficitText : '') + '）';
            node.appendChild(iconNode); node.appendChild(nameNode);
            if (proc && proc.actions && proc.actions.length) {
                var actWrap = document.createElement('span');
                actWrap.className = 'comm-req-actions';
                for (var ai = 0; ai < proc.actions.length; ai++) {
                    (function(material, act) {
                        var btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = 'comm-proc-btn';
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
                        actWrap.appendChild(btn);
                    })(material, proc.actions[ai]);
                }
                node.appendChild(actWrap);
            }
            var markNode = document.createElement('span');
            markNode.className = 'comm-req-mark';
            markNode.textContent = material.enough ? '审计通过' : '审计未通过';
            node.appendChild(markNode);
            _host.bindTooltip(node, material);
            list.appendChild(node);
        }
    }

    function availabilityLabel(recipe) {
        switch (recipe.availability) {
            case 'ready': return '具备投产条件';
            case 'infrastructure_locked': return '缺设备';
            case 'level_locked': return '等级不足';
            case 'mod_return_failed': return '插件无法返还';
            case 'material_missing': return '物资不足';
            case 'insufficient_money': return '经费不足';
            case 'insufficient_kpoint': return 'K点不足';
            case 'inventory_full': return '库房已满';
            default: return '暂缓排产';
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
        return '当前暂不满足投产条件，请检查物资、经费与背包空间。';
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
        if (value === _craftCount) { renderDoc(); return; }
        _craftCount = value;
        if (_selectedRecipe && _draftStore) _draftStore.set('公社防具', _selectedIndex, _craftCount, 99);
        if (_preview) _preview = Object.assign({}, _preview, {canCommit:false, craftToken:''});
        _commitFeedback = null;
        renderDoc(); requestPreview();
    }

    function costText(recipe) {
        var money = Number(recipe.baseCost && recipe.baseCost.money || 0);
        var kpoints = Number(recipe.baseCost && recipe.baseCost.kpoints || 0);
        var parts = [];
        if (money > 0) parts.push('经费 ' + _host.formatNumber(money * _craftCount));
        if (kpoints > 0) parts.push('K点 ' + _host.formatNumber(kpoints * _craftCount));
        return parts.length ? '核算：' + parts.join('　') : '免收经费';
    }

    function pad2(value) { return value < 10 ? '0' + value : String(value); }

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
        var messages = {category_not_found:'未找到公社防具分类。', recipe_not_found:'配方已变化。',
            item_not_found:'未找到该物资或产物。', level_locked:'角色等级与逆向等级不足。',
            infrastructure_locked:'设备未就绪，需要先在基地建造。',
            material_missing:'所需物资不足。', batch_not_supported:'该产物只能逐件生产。',
            mod_return_failed:'已装插件无法安全返还。请换用未装插件的装备，或在战备箱备好后启用直扣。',
            stale_snapshot:'排产目录已更新，请重新同步。'};
        return messages[error] || (typeof PlayerCopy !== 'undefined' && PlayerCopy
            ? PlayerCopy.text(error, {domain:'commune', fallback:'生产操作失败，请重试。'})
            : '生产操作失败，请重试。');
    }

    function toast(message, severity, opts) { if (_host && _host.toast) _host.toast(message, severity, opts); }
    function cue(name) { if (_host && _host.cue) _host.cue(name); }
    // 工作台合同：节点脱离 DOM 前释放域内 tooltip binding。
    function releaseTooltipTree(node) {
        if (node && _host && _host.releaseTooltipTree) _host.releaseTooltipTree(node);
    }
    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
