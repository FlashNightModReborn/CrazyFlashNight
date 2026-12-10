/** 烹饪厨房 — 纸质感菜谱界面，独立于合成工作台。
 *  左列：纸条（红线白纸黑字，每张纸条 = 一本菜谱，按配方 book 字段分组）；
 *  中右：摊开的蓝色横线白纸书本。不选纸条时书页空白；
 *  选中纸条后左页钉一张厨具照片（黑底 + 白边 + 黑外框，按选中/首道
 *  菜品所需厨具加载 assets/cooking/<厨具名>.svg|png），右页摆出该菜谱
 *  的菜品小照片；点菜品弹出配方纸卡，材料与厨具条件满足打黑勾、
 *  不满足打红叉，附份数与确认烹饪。
 *  协议仍走 CraftingRuntime mux，snapshot/preview/commit 语义与其他品类一致。 */
var CookingPanel = (function() {
    'use strict';
    var _host = null;
    var _el = null, _statusEl = null, _booksEl = null, _stageEl = null,
        _stageCaptionEl = null, _rightEl = null, _popEl = null,
        _closeButton = null, _moneyEl = null, _kpointsEl = null,
        _searchInputEl = null, _searchClearEl = null;
    var _snapshot = null, _books = [], _selectedBook = '', _selectedIndex = -1,
        _selectedRecipe = null, _cardOpen = false,
        _preview = null, _craftCount = 1;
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
        _snapshot = null; _books = []; _selectedBook = '';
        _selectedIndex = -1; _selectedRecipe = null; _cardOpen = false;
        _preview = null;
        _craftCount = 1; _busy = false; _previewBusy = false; _procurementBusy = false; _commitFeedback = null;
        _searchQuery = '';
        if (_draftStore) _draftStore.clear();
        _pendingRestore = null;
        if (_host && _host.returnContext && _host.returnContext.category === '烹饪') {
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
        _selectedBook = ''; _selectedIndex = -1; _selectedRecipe = null; _pendingRestore = null;
        _cardOpen = false;
        _busy = false; _previewBusy = false; _procurementBusy = false;
        if (_draftStore) _draftStore.clear();
    }

    function consumeEscape(activeEl) {
        if (_searchInputEl && (activeEl === _searchInputEl || _searchQuery)) {
            if (_searchQuery) {
                _searchQuery = '';
                _searchInputEl.value = '';
                if (_searchClearEl) _searchClearEl.hidden = true;
                renderRight();
            }
            if (activeEl === _searchInputEl && typeof _searchInputEl.blur === 'function') {
                _searchInputEl.blur();
            }
            return true;
        }
        if (_cardOpen) {
            closeRecipe();
            return true;
        }
        return false;
    }

    function buildDOM() {
        _el = document.createElement('div');
        _el.className = 'cooking-panel';
        _el.setAttribute('data-feedback-host', '');
        _el.setAttribute('data-feedback-theme', 'paper');

        var header = document.createElement('header');
        header.className = 'cooking-header';
        header.setAttribute('data-feedback-anchor', '');
        var brand = document.createElement('div');
        brand.className = 'cooking-brand';
        brand.innerHTML = '<span class="cooking-kicker">基地厨房</span><h1>烹饪</h1>';
        _statusEl = document.createElement('div');
        _statusEl.className = 'cooking-status';
        _statusEl.textContent = '同步中';
        var searchWrap = document.createElement('div');
        searchWrap.className = 'cooking-search-wrap';
        _searchInputEl = document.createElement('input');
        _searchInputEl.type = 'search';
        _searchInputEl.className = 'cooking-search-input';
        _searchInputEl.placeholder = '搜菜名 (/)';
        _searchInputEl.value = _searchQuery;
        _searchInputEl.setAttribute('aria-label', '按菜名筛选全部菜谱');
        _searchInputEl.setAttribute('data-browser-native', '1');
        _searchClearEl = document.createElement('button');
        _searchClearEl.type = 'button';
        _searchClearEl.className = 'cooking-search-clear';
        _searchClearEl.textContent = '×';
        _searchClearEl.setAttribute('aria-label', '清空菜谱搜索');
        _searchClearEl.hidden = !_searchQuery;
        _searchInputEl.addEventListener('input', function() {
            _searchQuery = _searchInputEl.value || '';
            _searchClearEl.hidden = !_searchQuery;
            renderRight();
        });
        _searchInputEl.addEventListener('keydown', function(event) {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Escape') {
                event.stopPropagation();
                if (_searchQuery) {
                    _searchQuery = '';
                    _searchInputEl.value = '';
                    _searchClearEl.hidden = true;
                    renderRight();
                } else {
                    _searchInputEl.blur();
                }
            }
        });
        _searchClearEl.addEventListener('click', function() {
            _searchQuery = '';
            _searchInputEl.value = '';
            _searchClearEl.hidden = true;
            renderRight();
            _searchInputEl.focus();
        });
        searchWrap.appendChild(_searchInputEl);
        searchWrap.appendChild(_searchClearEl);
        var metrics = document.createElement('div');
        metrics.className = 'cooking-metrics';
        _moneyEl = document.createElement('span');
        _moneyEl.className = 'cooking-metric';
        _kpointsEl = document.createElement('span');
        _kpointsEl.className = 'cooking-metric kpoints';
        metrics.appendChild(_moneyEl); metrics.appendChild(_kpointsEl);
        _closeButton = document.createElement('button');
        _closeButton.type = 'button';
        _closeButton.className = 'cooking-close';
        _closeButton.textContent = '×';
        _closeButton.setAttribute('aria-label', '关闭烹饪厨房');
        _closeButton.setAttribute('data-audio-cue', 'back');
        _closeButton.addEventListener('click', function() {
            if (_host && _host.requestClose) _host.requestClose('header');
        });
        header.appendChild(brand); header.appendChild(_statusEl);
        header.appendChild(searchWrap);
        header.appendChild(metrics); header.appendChild(_closeButton);

        var body = document.createElement('div');
        body.className = 'cooking-body';
        _booksEl = document.createElement('nav');
        _booksEl.className = 'cooking-slips';
        _booksEl.setAttribute('aria-label', '菜谱');

        var book = document.createElement('div');
        book.className = 'cooking-book';
        _stageEl = document.createElement('div');
        _stageEl.className = 'cooking-page left';
        var photo = document.createElement('div');
        photo.className = 'cooking-photo';
        var photoFrame = document.createElement('div');
        photoFrame.className = 'cooking-photo-frame';
        photo.appendChild(photoFrame);
        _stageCaptionEl = document.createElement('div');
        _stageCaptionEl.className = 'cooking-photo-caption';
        photo.appendChild(_stageCaptionEl);
        _stageEl.appendChild(photo);
        _rightEl = document.createElement('section');
        _rightEl.className = 'cooking-page right';
        book.appendChild(_stageEl); book.appendChild(_rightEl);
        _popEl = document.createElement('div');
        _popEl.className = 'cooking-pop-host';
        book.appendChild(_popEl);

        body.appendChild(_booksEl); body.appendChild(book);
        _el.appendChild(header); _el.appendChild(body);
        renderBooks(); renderStage(); renderRight();
    }

    function refresh() {
        if (_statusEl) {
            _statusEl.textContent = '同步中';
            _statusEl.setAttribute('data-state', 'loading');
        }
        var generation = _generation;
        var callId = _host.request('snapshot', {category:'烹饪'}, function(response) {
            if (generation !== _generation || !_el) return;
            if (!response || !response.success) {
                setStatus('读取失败', 'error');
                toast(errorMessage(response && response.error), 'error', {code:response && response.error, domain:'cooking'});
                renderRight(); return;
            }
            _snapshot = response;
            applyBalance(response.balance);
            setStatus(response.note || '就绪', 'ready');
            groupBooks(response.recipes || []);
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
                    _selectedBook = restore.selectedBook || String(restoredRecipe.book || '散页菜谱');
                    _selectedIndex = Number(restoredRecipe.recipeIndex);
                    _selectedRecipe = restoredRecipe;
                    _cardOpen = true;
                    _craftCount = restoredRecipe.batchEligible === true
                        ? Math.max(1, Math.min(99, Math.floor(Number(restore.craftCount) || 1)))
                        : 1;
                    if (_draftStore) _draftStore.set('烹饪', _selectedIndex, _craftCount, 99);
                    _preview = null;
                }
            } else {
                if (_selectedBook && !_books.some(function(book) { return book.name === _selectedBook; })) {
                    _previewSeq++; _previewBusy = false;
                    _selectedBook = '';
                    _selectedIndex = -1; _selectedRecipe = null;
                    _cardOpen = false; _preview = null;
                }
                if (_selectedRecipe) {
                    var found = findRecipe(_selectedRecipe.recipeIndex);
                    if (!found) {
                        _previewSeq++; _previewBusy = false;
                        _selectedRecipe = null; _selectedIndex = -1;
                        _cardOpen = false; _preview = null;
                    }
                    else _selectedRecipe = found;
                }
            }
            renderBooks(); renderStage(); renderRight();
            if (restoreApplied && _rightEl && restore.scrollTop > 0) {
                _rightEl.scrollTop = restore.scrollTop;
            }
            if (_selectedRecipe && _cardOpen) {
                requestPreview(restoreApplied && restore.detailScrollTop > 0 ? restore.detailScrollTop : null);
            }
        });
        if (!callId) {
            setStatus('发送失败', 'error');
            toast('合成通道不可用，请关闭后重试。', 'error', {code:'not_sent', domain:'cooking'});
        }
    }

    function groupBooks(recipes) {
        var order = [], index = {};
        _books = [];
        for (var i = 0; i < recipes.length; i++) {
            var recipe = recipes[i];
            var name = String(recipe.book || '散页菜谱');
            if (index[name] == null) {
                index[name] = _books.length;
                order.push(name);
                _books.push({name:name, recipes:[]});
            }
            _books[index[name]].recipes.push(recipe);
        }
    }

    function findRecipe(recipeIndex) {
        if (!_snapshot || !_snapshot.recipes) return null;
        for (var i = 0; i < _snapshot.recipes.length; i++) {
            if (Number(_snapshot.recipes[i].recipeIndex) === Number(recipeIndex)) {
                return _snapshot.recipes[i];
            }
        }
        return null;
    }

    function bookRecipes() {
        var q = String(_searchQuery || '').trim().toLowerCase();
        if (q) {
            var all = _snapshot && _snapshot.recipes ? _snapshot.recipes : [];
            var matched = [];
            for (var j = 0; j < all.length; j++) {
                var r = all[j];
                var disp = String((r && r.output && r.output.displayName) || r.title || '').toLowerCase();
                if (disp.indexOf(q) !== -1) matched.push(r);
            }
            return matched;
        }
        for (var i = 0; i < _books.length; i++) {
            if (_books[i].name === _selectedBook) return _books[i].recipes;
        }
        return [];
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
        var tip = remoteBuyText('REMOTE_BUY_TOOLTIP',
            '从已解锁金币 NPC 商店远程补齐可购材料（另收 30% 免跑腿费）');
        btn.title = tip;
        btn.setAttribute('aria-label', '从已解锁金币 NPC 商店远程补齐可购材料，另收 30% 免跑腿费');
        btn.disabled = _busy || _previewBusy || _procurementBusy || isRemoteBuying();
        btn.addEventListener('click', onClick);
        return btn;
    }

    function selectBook(name) {
        if (_busy || _procurementBusy || isRemoteBuying()) return;
        _previewSeq++; _previewBusy = false;
        if (_selectedBook === name) {
            // 再点当前纸条：收回纸条，书本翻回空白页。
            _selectedBook = '';
            _selectedIndex = -1; _selectedRecipe = null;
            _cardOpen = false;
            _preview = null; _commitFeedback = null;
            renderBooks(); renderStage(); renderRight();
            return;
        }
        if (_selectedRecipe && _draftStore) {
            _draftStore.set('烹饪', _selectedIndex, _craftCount, 99);
        }
        _selectedBook = name;
        _selectedIndex = -1; _selectedRecipe = null; _cardOpen = false;
        _preview = null; _commitFeedback = null;
        renderBooks(); renderStage(); renderRight();
    }

    // 收卡只关配方纸：菜品保持选中、厨具照片留在左页。
    function closeRecipe() {
        if (!_cardOpen || _busy || _procurementBusy || isRemoteBuying()) return;
        if (_selectedRecipe && _draftStore) {
            _draftStore.set('烹饪', _selectedIndex, _craftCount, 99);
        }
        _previewSeq++; _previewBusy = false;
        _cardOpen = false; _commitFeedback = null;
        renderRight();
    }

    // 取消选中菜品（换纸条时调用）：照片也撤下。
    function deselectRecipe() {
        _previewSeq++; _previewBusy = false;
        _selectedIndex = -1; _selectedRecipe = null;
        _cardOpen = false; _preview = null; _commitFeedback = null;
        renderStage(); renderRight();
    }

    function selectRecipe(recipeIndex) {
        if (_busy || _procurementBusy || isRemoteBuying()) return;
        var recipe = findRecipe(recipeIndex);
        if (!recipe) return;
        if (_selectedRecipe && _selectedRecipe.recipeIndex === recipe.recipeIndex) {
            // Batch 1：同菜再次点击保持选中与份数草稿；若卡收着则重新展开，不静默取消选中或清零份数。
            if (!_cardOpen) {
                _cardOpen = true;
                if (!_preview || Number(_preview.craftCount) !== _craftCount) {
                    renderRight();
                    requestPreview();
                } else {
                    renderRight();
                }
            } else if (!_previewBusy && (!_preview || Number(_preview.craftCount) !== _craftCount)) {
                requestPreview();
            }
            return;
        }
        if (_selectedRecipe && _draftStore) {
            _draftStore.set('烹饪', _selectedIndex, _craftCount, 99);
        }
        _previewSeq++; _previewBusy = false;
        _selectedIndex = Number(recipeIndex);
        _selectedRecipe = recipe;
        if (!_selectedBook && recipe.book) {
            _selectedBook = String(recipe.book);
            renderBooks();
        }
        _cardOpen = true;
        _craftCount = (recipe.batchEligible === true && _draftStore)
            ? _draftStore.get('烹饪', _selectedIndex, 99)
            : 1;
        _preview = null; _commitFeedback = null;
        renderStage(); renderRight(); requestPreview();
    }

    function requestPreview(restoreDetailScroll) {
        if (!_selectedRecipe || _busy) return;
        var seq = ++_previewSeq;
        _previewBusy = true; renderRight();
        var generation = _generation;
        var recipeIndex = _selectedIndex, craftCount = _craftCount;
        var callId = _host.request('preview', {category:'烹饪', recipeIndex:recipeIndex,
            craftCount:craftCount}, function(response) {
            if (generation !== _generation || seq !== _previewSeq || !_el) return;
            _previewBusy = false;
            if (_selectedIndex !== recipeIndex || _craftCount !== craftCount) return;
            if (!response || !response.success) {
                // 核算失败：保留配方卡并内联展示原因，同时给 L1 报错浮条，不让卡片凭空消失。
                var errMsg = errorMessage(response && response.error);
                _preview = null;
                _commitFeedback = errMsg;
                toast(errMsg, 'error', {code:response && response.error, domain:'cooking'});
            } else {
                _preview = response;
            }
            renderRight(restoreDetailScroll);
        });
        if (!callId && seq === _previewSeq) {
            _previewBusy = false;
            _preview = null;
            _commitFeedback = errorMessage('disconnected');
            renderRight();
        }
    }

    function onBattleBoxChanged() {
        if (_busy || !_el) return false;
        _previewSeq++;
        _commitFeedback = null;
        if (_selectedRecipe && _cardOpen) {
            if (_preview) _preview = Object.assign({}, _preview, {canCommit:false, craftToken:''});
            requestPreview();
        } else {
            _preview = null;
            _previewBusy = false;
            renderRight();
        }
        return true;
    }

    function commit() {
        if (_busy || _previewBusy || _procurementBusy || isRemoteBuying()
                || !_preview || !_preview.canCommit || !_preview.craftToken || !_selectedRecipe) return;
        _busy = true; _commitFeedback = null; renderRight();
        var generation = _generation;
        var craftedName = (_selectedRecipe.output && _selectedRecipe.output.displayName) || _selectedRecipe.title;
        _host.request('commit', {category:'烹饪',
            expectedCraftToken:_preview.craftToken}, function(response) {
            if (generation !== _generation || !_el) return;
            _busy = false;
            if (response && response.success) {
                var modSuffix = (response.returnedMods && response.returnedMods.length)
                    ? '（已自动卸下返还插件至材料栏）' : '';
                var toastText = (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                    && typeof CraftingWorkshopSession.formatCraftedToast === 'function')
                    ? CraftingWorkshopSession.formatCraftedToast('已烹饪 ', response.crafted, craftedName)
                    : ('已烹饪 ' + ((response.crafted && response.crafted.displayName) || craftedName)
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
            toast(errMsg, 'error', {silent:true, code:response && response.error, domain:'cooking'});
            _commitFeedback = errMsg;
            _preview = null;
            renderRight();
            requestPreview();
        });
    }

    function renderBooks() {
        if (!_booksEl) return;
        _booksEl.innerHTML = '';
        for (var i = 0; i < _books.length; i++) {
            var book = _books[i];
            var slip = document.createElement('button');
            slip.type = 'button';
            slip.className = 'cooking-slip'
                + (book.name === _selectedBook ? ' active' : '');
            slip.setAttribute('data-audio-cue', 'activate');
            slip.setAttribute('aria-pressed', book.name === _selectedBook ? 'true' : 'false');
            var nameEl = document.createElement('span');
            nameEl.className = 'cooking-slip-name';
            nameEl.textContent = book.name;
            var count = document.createElement('span');
            count.className = 'cooking-slip-count';
            count.textContent = book.recipes.length + ' 道';
            slip.appendChild(nameEl); slip.appendChild(count);
            slip.addEventListener('click', bindBook(book.name));
            _booksEl.appendChild(slip);
        }
        function bindBook(name) {
            return function() { selectBook(name); };
        }
    }

    function displayRecipe() {
        // 只在做菜详情（已点选菜品）时展示厨具照片，只抽纸条不贴照片。
        return _selectedRecipe;
    }

    function stageAppliance(recipe) {
        // 菜品的第一个基建条件决定厨具；无门槛的菜默认炒锅。
        var rows = recipe && recipe.infrastructure instanceof Array
            ? recipe.infrastructure : [];
        for (var i = 0; i < rows.length; i++) {
            if (rows[i].appliance) return String(rows[i].appliance);
        }
        if (_preview && _preview.infrastructure instanceof Array
                && _selectedRecipe && recipe === _selectedRecipe) {
            for (var j = 0; j < _preview.infrastructure.length; j++) {
                if (_preview.infrastructure[j].appliance) {
                    return String(_preview.infrastructure[j].appliance);
                }
            }
        }
        return recipe ? '炒锅' : '';
    }

    function renderStage() {
        if (!_stageEl) return;
        var frame = _stageEl.querySelector('.cooking-photo-frame');
        if (!frame) return;
        var recipe = displayRecipe();
        var appliance = stageAppliance(recipe);
        frame.innerHTML = '';
        _stageEl.setAttribute('data-appliance', appliance);
        if (!appliance) {
            _stageCaptionEl.textContent = '';
            _stageEl.classList.add('blank');
            return;
        }
        _stageEl.classList.remove('blank');
        // 整张照片加载完才揭开：先压隐整个相框，svg/png 就位后一起淡入。
        var photo = _stageEl.querySelector('.cooking-photo');
        if (photo) photo.classList.add('loading');
        var reveal = function() {
            if (photo) photo.classList.remove('loading');
        };
        var img = document.createElement('img');
        img.className = 'cooking-photo-img';
        img.alt = appliance;
        img.draggable = false;
        // 资产接口：assets/cooking/<厨具名>.svg → 失败回落 .png → 再回落占位件
        img.addEventListener('load', reveal);
        img.addEventListener('error', function onError() {
            img.removeEventListener('error', onError);
            img.remove();
            var fallback = document.createElement('img');
            fallback.className = img.className;
            fallback.alt = appliance;
            fallback.draggable = false;
            fallback.addEventListener('load', reveal);
            fallback.addEventListener('error', function() {
                fallback.remove();
                mountCookwarePlaceholder(frame, appliance);
                reveal();
            });
            fallback.src = 'assets/cooking/' + encodeURIComponent(appliance) + '.png';
            frame.appendChild(fallback);
        });
        img.src = 'assets/cooking/' + encodeURIComponent(appliance) + '.svg';
        frame.appendChild(img);
        _stageCaptionEl.textContent = appliance;
    }

    function mountCookwarePlaceholder(frame, appliance) {
        var placeholder = document.createElement('div');
        placeholder.className = 'cooking-photo-placeholder';
        placeholder.innerHTML = '<i></i><b>' + escapeHtml(appliance) + '</b>';
        frame.appendChild(placeholder);
    }

    function availabilityLabel(recipe) {
        switch (recipe.availability) {
            case 'ready': return '可做';
            case 'infrastructure_locked': return '缺厨具';
            case 'level_locked': return '等级不足';
            case 'mod_return_failed': return '插件无法返还';
            case 'material_missing': return '缺材料';
            case 'insufficient_money': return '金币不足';
            case 'insufficient_kpoint': return 'K点不足';
            case 'inventory_full': return '栏位不足';
            default: return '暂不可做';
        }
    }

    function renderRight(restoreDetailScroll) {
        if (!_rightEl || !_popEl) return;
        var prevRightScroll = _rightEl.scrollTop || 0;
        var prevCardBody = _popEl.querySelector('.cooking-recipe-body');
        var prevDetailScroll = restoreDetailScroll != null ? restoreDetailScroll
            : (prevCardBody ? prevCardBody.scrollTop : 0);
        releaseTooltipTree(_rightEl);
        releaseTooltipTree(_popEl);
        _rightEl.innerHTML = '';
        _popEl.innerHTML = '';
        renderDishList();
        _rightEl.scrollTop = prevRightScroll;
        if (_selectedRecipe && _cardOpen) {
            // 核算期只压幕布不弹卡；preview 到手才整体弹出，无中间态。
            if (_preview) renderRecipeCard();
            else if (_previewBusy) renderPreviewVeil();
            else renderRecipeCard();
            var nextCardBody = _popEl.querySelector('.cooking-recipe-body');
            if (nextCardBody && prevDetailScroll > 0) nextCardBody.scrollTop = prevDetailScroll;
        }
        _el.classList.toggle('cooking-pending',
            !!(_selectedRecipe && _cardOpen && _previewBusy && !_preview));
    }

    function renderDishList() {
        var searching = !!String(_searchQuery || '').trim();
        var recipes = bookRecipes();
        var grid = document.createElement('div');
        grid.className = 'cooking-dish-grid';
        if (!_selectedBook && !searching) {
            grid.classList.add('empty');
            _rightEl.appendChild(grid);
            return;
        }
        if (!recipes.length) {
            var empty = document.createElement('div');
            empty.className = 'cooking-empty';
            empty.textContent = searching
                ? ('未找到匹配“' + _searchQuery.trim() + '”的菜品。')
                : (_snapshot ? '这本菜谱还没有可做的菜。' : '同步中…');
            grid.appendChild(empty);
        }
        for (var i = 0; i < recipes.length; i++) {
            var recipe = recipes[i];
            var card = document.createElement('button');
            card.type = 'button';
            card.className = 'cooking-dish-photo ' + availabilityClass(recipe.availability)
                + (_selectedRecipe && _selectedRecipe.recipeIndex === recipe.recipeIndex
                    ? ' active' : '');
            card.setAttribute('data-audio-cue', 'activate');
            var thumb = document.createElement('span');
            thumb.className = 'cooking-dish-thumb';
            thumb.innerHTML = _host.iconHtml(recipe.output.icon, 'cooking-icon');
            _host.bindTooltip(card, recipe.output);
            var name = document.createElement('span');
            name.className = 'cooking-dish-name';
            name.textContent = recipe.title;
            var state = document.createElement('span');
            state.className = 'cooking-dish-state';
            state.textContent = availabilityLabel(recipe);
            card.appendChild(thumb); card.appendChild(name); card.appendChild(state);
            card.addEventListener('click', bindDish(recipe.recipeIndex));
            grid.appendChild(card);
        }
        _rightEl.appendChild(grid);
        function bindDish(recipeIndex) {
            return function() { selectRecipe(recipeIndex); };
        }
    }

    function availabilityClass(availability) {
        return availability === 'ready' ? 'is-ready' : 'is-blocked';
    }

    // 核算期的幕布：罩住书本挡住点击，不弹卡，不出现中间态内容。
    function renderPreviewVeil() {
        var veil = document.createElement('div');
        veil.className = 'cooking-recipe-pop veil';
        var note = document.createElement('div');
        note.className = 'cooking-veil-note';
        note.textContent = '正在核算…';
        veil.appendChild(note);
        _popEl.appendChild(veil);
    }

    function renderRecipeCard() {
        var recipe = _selectedRecipe;
        var pop = document.createElement('div');
        pop.className = 'cooking-recipe-pop';
        var card = document.createElement('div');
        card.className = 'cooking-recipe-card';
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-label', '配方：' + recipe.title);

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'cooking-pop-close';
        close.textContent = '×';
        close.setAttribute('aria-label', '收起配方');
        close.setAttribute('data-audio-cue', 'back');
        close.addEventListener('click', closeRecipe);
        card.appendChild(close);

        var head = document.createElement('div');
        head.className = 'cooking-recipe-head';
        var thumb = document.createElement('span');
        thumb.className = 'cooking-dish-thumb sm';
        thumb.innerHTML = _host.iconHtml(recipe.output.icon, 'cooking-icon');
        _host.bindTooltip(thumb, recipe.output);
        var summary = (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
            && typeof CraftingWorkshopSession.projectOutputSummary === 'function')
            ? CraftingWorkshopSession.projectOutputSummary(recipe, _preview, _craftCount, {
                unitWord: '份',
                ownedWord: '现有',
                previewBusy: _previewBusy
            }) : {
                isMultiUnit: false,
                totalQuantity: recipe.batchEligible ? _craftCount : 1,
                shortYieldText: '本次产出 ' + (recipe.batchEligible ? _craftCount : 1) + ' 份',
                ownedText: recipe.owned ? ('现有 ' + recipe.owned.total + ' 份') : ''
            };
        var titleBlock = document.createElement('div');
        titleBlock.className = 'cooking-recipe-title';
        var title = document.createElement('b');
        title.textContent = (recipe.output && recipe.output.displayName) || recipe.title;
        var owned = document.createElement('small');
        owned.textContent = summary.shortYieldText
            + (summary.ownedText ? (' · ' + summary.ownedText) : (' · 现有 ' + recipe.owned.total + ' 份'));
        titleBlock.appendChild(title); titleBlock.appendChild(owned);
        head.appendChild(thumb); head.appendChild(titleBlock);
        card.appendChild(head);

        var body = document.createElement('div');
        body.className = 'cooking-recipe-body';
        if (_preview) {
            if (hasMissingMaterials(_preview) && canRemoteBuy()) {
                var remoteBar = document.createElement('div');
                remoteBar.className = 'cooking-remote-bar';
                var remoteHint = document.createElement('span');
                remoteHint.className = 'cooking-remote-hint';
                remoteHint.textContent = remoteBuyText('REMOTE_BUY_SHORT_HINT', '缺料可远程代购（+30% 免跑腿费）');
                remoteBar.appendChild(remoteHint);
                remoteBar.appendChild(buildRemoteBuyButton('cooking-proc-btn cooking-remote-buy-btn', function(ev) {
                    ev.stopPropagation();
                    _host.openRemoteBuy({
                        recipe: _selectedRecipe,
                        craftCount: _craftCount,
                        opener: ev.currentTarget,
                        onStateChange: renderRight,
                        onCommitted: function() { _preview = null; _commitFeedback = null; refresh(); },
                        onNeedSync: function() { _preview = null; refresh(); }
                    });
                }));
                body.appendChild(remoteBar);
            }
            renderRequirements(body, _preview);
            if (_previewBusy) {
                var recalc = document.createElement('div');
                recalc.className = 'cooking-recipe-note';
                recalc.textContent = '正在核算…';
                body.appendChild(recalc);
            }
        } else {
            var wait = document.createElement('div');
            wait.className = 'cooking-recipe-note';
            wait.textContent = recipe.canCraftOne
                ? '等待核算结果…' : availabilityLabel(recipe);
            body.appendChild(wait);
        }
        var modNotice = (_preview && typeof CraftingWorkshopSession !== 'undefined'
            && CraftingWorkshopSession && typeof CraftingWorkshopSession.formatReturnedMods === 'function')
            ? CraftingWorkshopSession.formatReturnedMods(_preview.returnedMods) : null;
        if (modNotice && modNotice.summaryText) {
            var modEl = document.createElement('div');
            modEl.className = 'cooking-recipe-note mod-return';
            modEl.textContent = modNotice.summaryText;
            body.appendChild(modEl);
        }
        var blockingText = previewBlockingNote();
        var noticeText = _commitFeedback || blockingText;
        if (noticeText) {
            var feedback = document.createElement('div');
            feedback.className = 'cooking-recipe-note warn';
            feedback.textContent = noticeText;
            body.appendChild(feedback);
        }
        card.appendChild(body);

        var footer = document.createElement('div');
        footer.className = 'cooking-recipe-footer';
        if (recipe.batchEligible) {
            var stepper = document.createElement('div');
            stepper.className = 'cooking-count';
            var minus = document.createElement('button');
            minus.type = 'button'; minus.textContent = '−';
            minus.setAttribute('aria-label', summary.isMultiUnit ? '减少一批' : '减少一份');
            minus.disabled = _craftCount <= 1 || _busy || _procurementBusy || isRemoteBuying();
            minus.addEventListener('click', function() { setCraftCount(_craftCount - 1); });
            var input = document.createElement('input');
            input.className = 'cooking-count-input';
            input.type = 'text'; input.inputMode = 'numeric';
            input.value = String(_craftCount);
            input.disabled = _busy || _procurementBusy || isRemoteBuying();
            input.setAttribute('aria-label', summary.isMultiUnit ? '烹饪批数' : '烹饪份数');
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
            plus.disabled = _craftCount >= maxCount() || _busy || _procurementBusy || isRemoteBuying();
            plus.addEventListener('click', function() { setCraftCount(_craftCount + 1); });
            stepper.appendChild(minus); stepper.appendChild(input); stepper.appendChild(plus);
            footer.appendChild(stepper);
        }
        var cost = document.createElement('div');
        cost.className = 'cooking-cost';
        cost.textContent = costText(recipe);
        footer.appendChild(cost);
        var remoteBuying = isRemoteBuying();
        var confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.className = 'cooking-confirm';
        var idleLabel = recipe.batchEligible
            ? (summary.isMultiUnit
                ? ('烹饪（得 ' + summary.totalQuantity + ' 份）')
                : (_craftCount > 1 ? ('确认烹饪 ' + summary.totalQuantity + ' 份') : '确认烹饪'))
            : '确认烹饪';
        confirm.textContent = _busy ? '烹饪中…' : remoteBuying ? '代购中…' : _previewBusy ? '核算中…' : idleLabel;
        var committable = !!_preview && _preview.canCommit && !_busy && !_previewBusy
            && !_procurementBusy && !remoteBuying;
        confirm.disabled = !committable;
        if (!committable) {
            confirm.setAttribute('aria-disabled', 'true');
            if (noticeText) confirm.title = noticeText;
        }
        confirm.setAttribute('data-audio-cue', 'activate');
        confirm.addEventListener('click', commit);
        footer.appendChild(confirm);
        card.appendChild(footer);

        // 点纸卡外的书本区域收回配方。
        pop.addEventListener('click', function(event) {
            if (event.target === pop) closeRecipe();
        });
        pop.appendChild(card);
        _popEl.appendChild(pop);
    }

    function openProcurement(material, source, opener) {
        if (_busy || _procurementBusy || isRemoteBuying() || !_selectedRecipe
                || !_host || typeof _host.openProcurementShop !== 'function') return;
        _procurementBusy = true;
        renderRight();
        var cardBody = _popEl ? _popEl.querySelector('.cooking-recipe-body') : null;
        var ok = _host.openProcurementShop({
            recipe: _selectedRecipe,
            material: material,
            source: source,
            opener: opener,
            returnState: {
                selectedBook: _selectedBook,
                craftCount: _craftCount,
                scrollTop: _rightEl ? _rightEl.scrollTop : 0,
                detailScrollTop: cardBody ? cardBody.scrollTop : 0,
                searchQuery: _searchQuery
            },
            onSettled: function() {
                _procurementBusy = false;
                renderRight();
            }
        });
        if (!ok) {
            _procurementBusy = false;
            renderRight();
        }
    }

    function renderRequirements(body, preview) {
        var infra = preview.infrastructure instanceof Array ? preview.infrastructure : [];
        for (var i = 0; i < infra.length; i++) {
            var row = infra[i];
            var node = document.createElement('div');
            node.className = 'cooking-req infra ' + (row.met ? 'met' : 'unmet');
            var spacer = document.createElement('span');
            spacer.className = 'cooking-req-icon';
            var label = document.createElement('span');
            label.className = 'cooking-req-name';
            label.textContent = row.name + (row.appliance ? '·' + row.appliance : '');
            var mark = document.createElement('span');
            mark.className = 'cooking-req-mark ' + (row.met ? 'ok' : 'no');
            mark.textContent = row.met ? '✓' : '✗';
            node.appendChild(spacer); node.appendChild(label); node.appendChild(mark);
            body.appendChild(node);
        }
        var directShop = !!(_host && typeof _host.hasDirectShopNavigation === 'function'
            && _host.hasDirectShopNavigation());
        var materials = preview.materials || [];
        for (var m = 0; m < materials.length; m++) {
            var material = materials[m];
            var line = document.createElement('div');
            line.className = 'cooking-req ' + (material.enough ? 'met' : 'unmet');
            var iconNode = document.createElement('span');
            iconNode.className = 'cooking-req-icon';
            iconNode.innerHTML = _host.iconHtml(material.icon, 'cooking-icon-sm');
            var nameNode = document.createElement('span');
            nameNode.className = 'cooking-req-name';
            var proc = (!material.enough && typeof CraftingWorkshopSession !== 'undefined'
                && CraftingWorkshopSession && typeof CraftingWorkshopSession.projectMaterialProcurement === 'function')
                ? CraftingWorkshopSession.projectMaterialProcurement(material, directShop) : null;
            nameNode.textContent = material.displayName
                + (material.consumed ? '' : '（不消耗）');
            var count = document.createElement('span');
            count.className = 'cooking-req-value';
            count.textContent = material.owned + '/' + material.required
                + (proc && proc.deficitText ? '（' + proc.deficitText + '）' : '');
            line.appendChild(iconNode); line.appendChild(nameNode);
            if (proc && proc.actions && proc.actions.length) {
                var actWrap = document.createElement('span');
                actWrap.className = 'cooking-req-actions';
                for (var ai = 0; ai < proc.actions.length; ai++) {
                    (function(material, act) {
                        var btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = 'cooking-proc-btn';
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
                line.appendChild(actWrap);
            }
            line.appendChild(count);
            var mark2 = document.createElement('span');
            mark2.className = 'cooking-req-mark ' + (material.enough ? 'ok' : 'no');
            mark2.textContent = material.enough ? '✓' : '✗';
            line.appendChild(mark2);
            _host.bindTooltip(line, material);
            body.appendChild(line);
        }
    }

    function previewBlockingNote() {
        if (!_preview || _preview.canCommit) return '';
        if (_preview.blockingError) return errorMessage(_preview.blockingError);
        if (_preview.enoughSpace === false) return errorMessage('inventory_full');
        if (_preview.enoughMoney === false) return errorMessage('insufficient_money');
        if (_preview.enoughKpoints === false) return errorMessage('insufficient_kpoint');
        if (_preview.levelAllowed === false) return errorMessage('level_locked');
        if (_preview.enoughMaterials === false) return errorMessage('material_missing');
        return '当前暂不满足烹饪条件，请检查材料、费用与背包空间。';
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
        if (value === _craftCount) { renderRight(); return; }
        _craftCount = value;
        if (_selectedRecipe && _draftStore) _draftStore.set('烹饪', _selectedIndex, _craftCount, 99);
        if (_preview) _preview = Object.assign({}, _preview, {canCommit:false, craftToken:''});
        _commitFeedback = null;
        // 重核期间保留旧 preview（清空旧 token 防止误提交）：卡不塌、支持连续微调。
        renderRight(); requestPreview();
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
        var messages = {category_not_found:'未找到烹饪分类。', recipe_not_found:'菜谱已变化。',
            item_not_found:'未找到该材料或菜品。', level_locked:'角色等级与逆向等级不足。',
            infrastructure_locked:'厨具未就绪，需要先在基地建造对应烹饪设备。',
            batch_not_supported:'该菜品只能逐份烹饪。',
            mod_return_failed:'已装插件无法安全返还。请换用未装插件的装备，或在战备箱备好后启用直扣。',
            stale_snapshot:'菜谱目录已更新，请重新同步。'};
        return messages[error] || (typeof PlayerCopy !== 'undefined' && PlayerCopy
            ? PlayerCopy.text(error, {domain:'cooking', fallback:'烹饪操作失败，请重试。'})
            : '烹饪操作失败，请重试。');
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
            book:_selectedBook, selectedIndex:_selectedIndex, cardOpen:_cardOpen,
            craftCount:_craftCount, busy:_busy, previewBusy:_previewBusy,
            procurementBusy:_procurementBusy, searchQuery:_searchQuery,
            books:_books.map(function(book) { return book.name; })
        }; }
    };
})();
