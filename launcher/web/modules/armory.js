/** A兵团·武器库 — 黑白灰工业机能风合成界面，覆盖武器合成/饰品合成/进阶防具/基础防具
 *  四个类目（由 crafting.js 按 initData.category 挂载并传入 deps.category）。
 *  左栏：军械目录条目（平行四边形机能饰带 + 状态色带）；
 *  右栏：蓝图卡——底层蓝图网格 + 产物图标白线剪影作概念图，前景同图标全彩展示，
 *  下接调拨清单与投产按钮。物品简介直接用产物 description。
 *  协议走 CraftingRuntime mux，snapshot/preview/commit 语义与烹饪/公社一致。 */
var ArmoryPanel = (function() {
    'use strict';
    var _host = null;
    var _category = '';
    var _el = null, _statusEl = null, _listEl = null, _docEl = null,
        _veilEl = null, _closeButton = null, _moneyEl = null, _kpointsEl = null,
        _brandTitleEl = null;
    var _snapshot = null, _recipes = [], _selectedIndex = -1,
        _selectedRecipe = null, _preview = null, _craftCount = 1;
    var _busy = false, _previewBusy = false, _procurementBusy = false, _generation = 0, _previewSeq = 0;
    var _commitFeedback = null;
    var _searchQuery = '', _searchInputEl = null, _itemsEl = null, _countBadgeEl = null;
    var _docKey = '', _docNodes = null;
    var _draftStore = (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
        && typeof CraftingWorkshopSession.DraftStore === 'function')
        ? new CraftingWorkshopSession.DraftStore() : null;
    var _pendingRestore = null;
    var _boundKeyDown = null;

    var CATEGORY_NAMES = {
        '武器合成': '武器合成',
        '饰品合成': '饰品合成',
        '进阶防具': '进阶防具',
        '基础防具': '基础防具'
    };

    function mount(shellEl, deps) {
        _host = deps;
        _category = _host && _host.category ? _host.category : '武器合成';
        _generation++; _previewSeq++;
        _snapshot = null; _recipes = []; _selectedIndex = -1;
        _selectedRecipe = null; _preview = null;
        _craftCount = 1; _busy = false; _previewBusy = false; _procurementBusy = false; _commitFeedback = null;
        _searchQuery = '';
        _docKey = ''; _docNodes = null;
        if (_draftStore) _draftStore.clear();
        _pendingRestore = null;
        if (_host && _host.returnContext && _host.returnContext.category === _category) {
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
            } else if (event.key === 'Enter' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) {
                if (typeof Panels !== 'undefined' && Panels && typeof Panels.getActive === 'function'
                        && Panels.getActive() !== 'crafting') return;
                var enterTarget = event.target;
                var act = document.activeElement;
                var actTag = act && act.tagName ? act.tagName.toLowerCase() : '';
                if (actTag === 'input' || actTag === 'textarea' || actTag === 'select' || actTag === 'button'
                        || (act && act.isContentEditable)
                        || (enterTarget && enterTarget.closest && enterTarget.closest(
                            'input,textarea,select,button,[contenteditable]:not([contenteditable="false"]),[data-browser-native]'))) return;
                if (_docNodes && _docNodes.confirm && !_docNodes.confirm.disabled) {
                    event.preventDefault();
                    commit();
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
        _searchInputEl = null; _itemsEl = null; _countBadgeEl = null;
        _docKey = ''; _docNodes = null;
        _selectedIndex = -1; _selectedRecipe = null; _pendingRestore = null;
        _busy = false; _previewBusy = false; _procurementBusy = false;
        if (_draftStore) _draftStore.clear();
    }

    function consumeEscape(activeEl) {
        if (_searchInputEl && (activeEl === _searchInputEl || _searchQuery)) {
            if (_searchQuery) {
                _searchQuery = '';
                if (_searchInputEl) _searchInputEl.value = '';
                renderItems();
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
        _el.className = 'arm-panel';
        _el.setAttribute('data-armory-category', _category);
        _el.setAttribute('data-feedback-host', '');

        // 白线蓝图走 assets/armory-blueprints/*.svg（ffdec 提取的源素材线稿）；
        // 无素材/饰品类不出线稿，保留网格底 + 全彩图标。

        var header = document.createElement('header');
        header.className = 'arm-header';
        header.setAttribute('data-feedback-anchor', '');
        header.innerHTML =
            '<span class="arm-slashes" aria-hidden="true"></span>'
            // A兵团标志：直接引用 assets/logos/a-legion-emblem.svg 的官方徽标
            // 矢量路径（两枚错位开口三角构成 A 剪影），填当前主题色。
            + '<span class="arm-mark" aria-hidden="true"><svg viewBox="63 -3 168 146" width="34" height="34">'
            + '<path d="M227.75 140.05L65.95 139.70L134.25 23.10L177.95 98.45L157.95 98.45L134.90 55.95L96.60 123.95L218.75 124.25Z '
            + 'M147.85 0L148.00 0.10L215.30 118.20L108.45 117.30L117.85 101.75L188.30 102.40L138.40 16.10L147.80 0Z" '
            + 'fill="rgba(216,220,226,.92)"/>'
            + '</svg></span>';
        var brand = document.createElement('div');
        brand.className = 'arm-brand';
        _brandTitleEl = document.createElement('h1');
        _brandTitleEl.textContent = CATEGORY_NAMES[_category] || _category;
        brand.innerHTML = '<span class="arm-kicker">A兵团 · 武器库</span>';
        brand.appendChild(_brandTitleEl);
        _statusEl = document.createElement('div');
        _statusEl.className = 'arm-status';
        _statusEl.textContent = '同步中';
        var metrics = document.createElement('div');
        metrics.className = 'arm-metrics';
        _moneyEl = document.createElement('span');
        _moneyEl.className = 'arm-metric';
        _kpointsEl = document.createElement('span');
        _kpointsEl.className = 'arm-metric kpoints';
        metrics.appendChild(_moneyEl); metrics.appendChild(_kpointsEl);
        _closeButton = document.createElement('button');
        _closeButton.type = 'button';
        _closeButton.className = 'arm-close';
        _closeButton.textContent = '×';
        _closeButton.setAttribute('aria-label', '关闭武器库');
        _closeButton.setAttribute('data-audio-cue', 'back');
        _closeButton.addEventListener('click', function() {
            if (_host && _host.requestClose) _host.requestClose('header');
        });
        header.appendChild(brand); header.appendChild(_statusEl);
        header.appendChild(metrics); header.appendChild(_closeButton);

        var body = document.createElement('div');
        body.className = 'arm-body';
        _listEl = document.createElement('aside');
        _listEl.className = 'arm-list';
        _docEl = document.createElement('article');
        _docEl.className = 'arm-doc';
        _veilEl = document.createElement('div');
        _veilEl.className = 'arm-veil';
        _docEl.appendChild(_veilEl);
        body.appendChild(_listEl); body.appendChild(_docEl);
        _el.appendChild(header); _el.appendChild(body);
        renderList(); renderDoc();
    }

    function refresh() {
        if (_statusEl) {
            _statusEl.textContent = '同步中';
            _statusEl.setAttribute('data-state', 'loading');
        }
        var generation = _generation;
        var callId = _host.request('snapshot', {category:_category}, function(response) {
            if (generation !== _generation || !_el) return;
            if (!response || !response.success) {
                setStatus('读取失败', 'error');
                toast(errorMessage(response && response.error), 'error', {code:response && response.error, domain:'armory'});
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
                    if (restore.useBattleBox === true && _host && typeof _host.applyReturnBattleBox === 'function') {
                        _host.applyReturnBattleBox(true);
                    }
                    _selectedIndex = Number(restoredRecipe.recipeIndex);
                    _selectedRecipe = restoredRecipe;
                    _craftCount = restoredRecipe.batchEligible === true
                        ? Math.max(1, Math.min(99, Math.floor(Number(restore.craftCount) || 1)))
                        : 1;
                    if (_draftStore) _draftStore.set(_category, _selectedIndex, _craftCount, 99);
                    _preview = null;
                }
            } else if (_selectedRecipe) {
                var found = findRecipe(_selectedRecipe.recipeIndex);
                if (!found) {
                    _previewSeq++; _previewBusy = false;
                    _selectedRecipe = null; _selectedIndex = -1; _preview = null;
                } else _selectedRecipe = found;
            }
            renderList(); renderDoc();
            if (restoreApplied && _listEl && restore.scrollTop > 0) {
                _listEl.scrollTop = restore.scrollTop;
            }
            if (_selectedRecipe) {
                requestPreview(restoreApplied && restore.detailScrollTop > 0 ? restore.detailScrollTop : null);
            }
        });
        if (!callId) {
            setStatus('发送失败', 'error');
            toast('合成通道不可用，请关闭后重试。', 'error', {code:'not_sent', domain:'armory'});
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

    function outputSummary(recipe, preview, craftCount) {
        if (typeof CraftingWorkshopSession !== 'undefined' && CraftingWorkshopSession
                && typeof CraftingWorkshopSession.projectOutputSummary === 'function') {
            return CraftingWorkshopSession.projectOutputSummary(recipe, preview, craftCount, {
                unitWord: '件',
                ownedWord: '现存',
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
        var yieldLabel = equip ? '本次产出 1 件' : (multi
            ? (batches > 1 ? ('单次 ×' + unit + ' · 本次产出 ' + total + ' 件（' + batches + ' 批）')
                : ('单次产出 ×' + unit + ' · 本次获得 ' + total + ' 件'))
            : ('本次产出 ' + total + ' 件'));
        var ownedText = ownedTotal != null ? ('现存 ' + ownedTotal + ' 件') : '';
        return {
            isEquipment: equip, batchEligible: batch, craftCount: batches,
            unitQuantity: unit, totalQuantity: total, ownedTotal: ownedTotal,
            isMultiUnit: multi, unitBadgeText: multi ? ('×' + unit) : '',
            yieldLabel: yieldLabel, ownedText: ownedText,
            summaryLine: ownedText ? (yieldLabel + ' · ' + ownedText) : yieldLabel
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
            _draftStore.set(_category, _selectedIndex, _craftCount, 99);
        }
        _previewSeq++; _previewBusy = false;
        _selectedIndex = Number(recipeIndex);
        _selectedRecipe = recipe;
        _craftCount = (recipe.batchEligible === true && _draftStore)
            ? _draftStore.get(_category, _selectedIndex, 99)
            : 1;
        _preview = null; _commitFeedback = null;
        renderItems(); renderDoc(); requestPreview();
    }

    function deselect() {
        _previewSeq++; _previewBusy = false;
        _selectedIndex = -1; _selectedRecipe = null;
        _preview = null; _commitFeedback = null;
        renderItems(); renderDoc();
    }

    function requestPreview(restoreDetailScroll) {
        if (!_selectedRecipe || _busy) return;
        var seq = ++_previewSeq;
        _previewBusy = true; renderDoc();
        var generation = _generation;
        var recipeIndex = _selectedIndex, craftCount = _craftCount;
        var callId = _host.request('preview', {category:_category, recipeIndex:recipeIndex,
            craftCount:craftCount}, function(response) {
            if (generation !== _generation || seq !== _previewSeq || !_el) return;
            _previewBusy = false;
            if (_selectedIndex !== recipeIndex || _craftCount !== craftCount) return;
            if (!response || !response.success) {
                var errMsg = errorMessage(response && response.error);
                _preview = null;
                _commitFeedback = errMsg;
                toast(errMsg, 'error', {code:response && response.error, domain:'armory'});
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
        var submittedIndex = _selectedIndex;
        var submittedCount = _craftCount;
        var submittedUseBattleBox = !!(_preview && _preview.useBattleBox === true);
        _host.request('commit', {category:_category,
            expectedCraftToken:_preview.craftToken}, function(response) {
            if (generation !== _generation || !_el) return;
            _busy = false;
            if (response && response.success) {
                var modSuffix = (response.returnedMods && response.returnedMods.length)
                    ? '（已自动卸下返还插件至材料栏）' : '';
                toast(formatToast('已下线 ', response.crafted, craftedName) + modSuffix, 'success', {silent:true});
                cue('success');
                _commitFeedback = null;
                _preview = null;
                refresh(); return;
            }
            var errMsg = errorMessage(response && response.error);
            cue('rejected');
            toast(errMsg, 'error', {silent:true, code:response && response.error, domain:'armory'});
            _commitFeedback = errMsg;
            _preview = null;
            renderDoc();
            if (_selectedRecipe && _selectedIndex === submittedIndex) {
                requestPreview();
            } else if (submittedIndex >= 0 && _host && typeof _host.request === 'function') {
                var recPayload = {category:_category, recipeIndex:submittedIndex, craftCount:submittedCount};
                if (submittedUseBattleBox) recPayload.useBattleBox = true;
                _host.request('preview', recPayload, function() {});
            }
        });
    }

    function mountIcon(hostEl, iconName, cls) {
        var wrap = document.createElement('span');
        wrap.className = 'arm-iconwrap pending';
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

    // 蓝图线稿：ffdec 从源 SWF 导出的元件 SVG 去填充留白描边（tools/bake-armory-blueprints.js）。
    // 文件名即图标名（UTF-8 直存，URL 侧 encodeURIComponent）；无素材时回退到图标滤镜线稿。
    var BP_ROOT = (typeof window !== 'undefined' && window.CF7_ARMORY_BP_ROOT)
        ? String(window.CF7_ARMORY_BP_ROOT)
        : 'assets/armory-blueprints/';
    if (BP_ROOT.charAt(BP_ROOT.length - 1) !== '/') BP_ROOT += '/';

    function mountBlueprint(hostEl, iconName) {
        if (!iconName) return;
        var img = document.createElement('img');
        img.className = 'arm-bp-art';
        img.alt = '';
        img.draggable = false;
        // 无蓝图素材：不出滤镜线稿（噪点版），只留网格底
        img.addEventListener('error', function() {
            if (img.parentNode) img.parentNode.removeChild(img);
        });
        img.src = BP_ROOT + encodeURIComponent(iconName) + '.svg';
        hostEl.appendChild(img);
    }

    // ── 左栏：军械目录（#366 固定五列，抬头内联轻量搜索不占额外纵向行高）──
    function renderList() {
        if (!_listEl) return;
        var prevScroll = _listEl.scrollTop || 0;
        if (!_itemsEl || !_listEl.contains(_itemsEl)) {
            releaseTooltipTree(_listEl);
            _listEl.innerHTML = '';
            var head = document.createElement('div');
            head.className = 'arm-list-head';
            var titleWrap = document.createElement('span');
            titleWrap.className = 'arm-list-title';
            titleWrap.innerHTML = '<b>军械目录</b>';
            _countBadgeEl = document.createElement('small');
            titleWrap.appendChild(_countBadgeEl);
            head.appendChild(titleWrap);

            var searchWrap = document.createElement('div');
            searchWrap.className = 'arm-search-wrap';
            var input = document.createElement('input');
            input.type = 'search';
            input.className = 'arm-search-input';
            input.placeholder = '搜名称 (/)';
            input.value = _searchQuery;
            input.setAttribute('aria-label', '按名称筛选军械目录');
            input.setAttribute('data-browser-native', '1');
            var clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'arm-search-clear';
            clearBtn.textContent = '×';
            clearBtn.setAttribute('aria-label', '清空搜索');
            clearBtn.hidden = !_searchQuery;
            var searchComposing = false;
            var applyArmorySearch = function() {
                _searchQuery = input.value || '';
                clearBtn.hidden = !_searchQuery;
                renderItems();
            };
            input.addEventListener('compositionstart', function() { searchComposing = true; });
            input.addEventListener('compositionend', function() { searchComposing = false; applyArmorySearch(); });
            input.addEventListener('input', function(event) {
                if (searchComposing || (event && event.isComposing)) return;
                applyArmorySearch();
            });
            input.addEventListener('keydown', function(event) {
                if (searchComposing || event.isComposing || event.keyCode === 229) return;
                if (event.key === 'Escape') {
                    event.stopPropagation();
                    if (_searchQuery) {
                        _searchQuery = '';
                        input.value = '';
                        clearBtn.hidden = true;
                        renderItems();
                    } else {
                        input.blur();
                    }
                }
            });
            clearBtn.addEventListener('click', function() {
                _searchQuery = '';
                input.value = '';
                clearBtn.hidden = true;
                renderItems();
                input.focus();
            });
            searchWrap.appendChild(input);
            searchWrap.appendChild(clearBtn);
            head.appendChild(searchWrap);
            _searchInputEl = input;
            _listEl.appendChild(head);

            _itemsEl = document.createElement('div');
            _itemsEl.className = 'arm-items';
            _listEl.appendChild(_itemsEl);
        } else if (_searchInputEl && _searchInputEl.value !== _searchQuery) {
            _searchInputEl.value = _searchQuery;
            var existingClear = _listEl.querySelector('.arm-search-clear');
            if (existingClear) existingClear.hidden = !_searchQuery;
        }
        renderItems();
        _listEl.scrollTop = prevScroll;
    }

    function renderItems() {
        if (!_itemsEl) return;
        releaseTooltipTree(_itemsEl);
        _itemsEl.innerHTML = '';
        var visible = visibleRecipes();
        if (_searchQuery.trim() && _selectedRecipe
                && !visible.some(function(r) { return r.recipeIndex === _selectedRecipe.recipeIndex; })) {
            _previewSeq++; _previewBusy = false;
            _selectedIndex = -1; _selectedRecipe = null; _preview = null; _commitFeedback = null;
            renderDoc();
        } else if (!_selectedRecipe) {
            renderDoc();
        }
        if (_countBadgeEl) {
            _countBadgeEl.textContent = _searchQuery
                ? (pad2(visible.length) + '/' + pad2(_recipes.length))
                : ('ARMORY // ' + pad2(_recipes.length));
        }
        if (!_recipes.length && _snapshot) {
            var empty = document.createElement('div');
            empty.className = 'arm-empty';
            empty.textContent = '暂无可排产条目。';
            _itemsEl.appendChild(empty);
            return;
        }
        if (!visible.length && _recipes.length) {
            var filteredEmpty = document.createElement('div');
            filteredEmpty.className = 'arm-empty';
            filteredEmpty.textContent = '未找到匹配“' + _searchQuery.trim() + '”的条目。';
            _itemsEl.appendChild(filteredEmpty);
            return;
        }
        for (var i = 0; i < visible.length; i++) {
            var recipe = visible[i];
            var item = document.createElement('button');
            item.type = 'button';
            item.className = 'arm-item ' + availabilityClass(recipe.availability)
                + (_selectedRecipe && _selectedRecipe.recipeIndex === recipe.recipeIndex
                    ? ' active' : '');
            item.setAttribute('data-audio-cue', 'activate');
            item.innerHTML = '<span class="arm-item-strip" aria-hidden="true"></span>';
            var idx = document.createElement('span');
            idx.className = 'arm-item-idx';
            idx.textContent = pad2(recipe.recipeIndex + 1);
            var itemSummary = outputSummary(recipe, null, 1);
            var iconNode = document.createElement('span');
            iconNode.className = 'arm-item-icon';
            mountIcon(iconNode, recipe.output && recipe.output.icon, 'arm-icon-xs');
            var name = document.createElement('span');
            name.className = 'arm-item-name';
            name.textContent = recipe.output.displayName || recipe.title;
            var state = document.createElement('span');
            state.className = 'arm-item-state';
            state.textContent = availabilityLabel(recipe);
            item.appendChild(idx);
            if (itemSummary.unitBadgeText) {
                var qtyBadge = document.createElement('span');
                qtyBadge.className = 'arm-item-qty';
                qtyBadge.textContent = itemSummary.unitBadgeText;
                item.appendChild(qtyBadge);
            }
            item.appendChild(iconNode);
            item.appendChild(name); item.appendChild(state);
            _host.bindTooltip(item, recipe.output);
            item.addEventListener('click', bindRecipe(recipe.recipeIndex));
            _itemsEl.appendChild(item);
        }
        function bindRecipe(recipeIndex) {
            return function() { selectRecipe(recipeIndex); };
        }
    }

    // ── 右栏：蓝图卡（同配方原位更新，保持步进器/按钮节点与输入焦点稳定）──
    function syncVeil() {
        if (!_veilEl || !_el) return;
        var pending = !!(_selectedRecipe && _previewBusy && !_preview);
        _veilEl.classList.toggle('on', pending);
        _el.classList.toggle('arm-pending', pending);
        if (pending) {
            if (!_veilEl.firstChild) {
                var note = document.createElement('div');
                note.className = 'arm-veil-note';
                note.textContent = '正在核算蓝图…';
                _veilEl.appendChild(note);
            }
        } else if (_veilEl.firstChild) {
            _veilEl.textContent = '';
        }
    }

    function recipeDocKey(recipe) {
        if (!recipe) return '';
        return _category + ':' + recipe.recipeIndex + ':' + (recipe.batchEligible ? '1' : '0')
            + ':' + String(recipe.output && recipe.output.icon || '');
    }

    function renderDoc(restoreDetailScroll) {
        if (!_docEl) return;
        syncVeil();
        if (!_selectedRecipe) {
            var idleText = _searchQuery.trim()
                ? '// 当前筛选已隐藏原排产条目，请从左侧重新选择 //'
                : '// 在左侧目录中选择排产条目 //';
            if (_docKey === '__idle__' && _docNodes && _docNodes.idleTextEl && _docEl.contains(_docNodes.paper)) {
                _docNodes.idleTextEl.textContent = idleText;
                return;
            }
            releaseTooltipTree(_docEl);
            _docKey = '__idle__';
            _docNodes = null;
            _docEl.innerHTML = '';
            _docEl.appendChild(_veilEl);
            var idlePaper = document.createElement('div');
            idlePaper.className = 'arm-paper';
            var idle = document.createElement('div');
            idle.className = 'arm-doc-idle';
            var glyph = document.createElement('span');
            glyph.className = 'arm-idle-glyph';
            glyph.setAttribute('aria-hidden', 'true');
            var idleP = document.createElement('p');
            idleP.textContent = idleText;
            idle.appendChild(glyph); idle.appendChild(idleP);
            idlePaper.appendChild(idle);
            _docEl.appendChild(idlePaper);
            _docNodes = { paper: idlePaper, idleTextEl: idleP };
            return;
        }

        var nextKey = recipeDocKey(_selectedRecipe);
        var reuse = nextKey === _docKey && _docNodes && _docNodes.paper && _docEl.contains(_docNodes.paper);
        if (!reuse) {
            releaseTooltipTree(_docEl);
            _docEl.innerHTML = '';
            _docEl.appendChild(_veilEl);
            var paper = document.createElement('div');
            paper.className = 'arm-paper';
            _docEl.appendChild(paper);
            _docKey = nextKey;
            _docNodes = buildDocSkeleton(paper, _selectedRecipe);
        }
        patchDocBody(_docNodes, _selectedRecipe, restoreDetailScroll);
    }

    function buildDocSkeleton(paper, recipe) {
        var bp = document.createElement('div');
        bp.className = 'arm-blueprint';
        if (_category !== '饰品合成') {
            var ghost = document.createElement('span');
            ghost.className = 'arm-bp-ghost';
            ghost.setAttribute('aria-hidden', 'true');
            mountBlueprint(ghost, recipe.output.icon);
            bp.appendChild(ghost);
        }
        var fg = document.createElement('span');
        fg.className = 'arm-bp-fg';
        mountIcon(fg, recipe.output.icon, 'arm-icon-fg');
        var bpQty = document.createElement('span');
        bpQty.className = 'arm-bp-qty';
        bpQty.hidden = true;
        fg.appendChild(bpQty);
        _host.bindTooltip(fg, recipe.output);
        bp.appendChild(fg);
        var bpTag = document.createElement('span');
        bpTag.className = 'arm-bp-tag';
        bpTag.textContent = 'BP-' + pad2(recipe.recipeIndex + 1);
        bp.appendChild(bpTag);
        paper.appendChild(bp);

        var head = document.createElement('header');
        head.className = 'arm-doc-head';
        var headTitle = document.createElement('b');
        headTitle.textContent = recipe.output.displayName || recipe.title;
        var headSub = document.createElement('small');
        headSub.textContent = (CATEGORY_NAMES[_category] || _category) + ' 产线 · 指标单';
        head.appendChild(headTitle); head.appendChild(headSub);
        paper.appendChild(head);

        var yieldBar = document.createElement('div');
        yieldBar.className = 'arm-doc-yield';
        var yieldMain = document.createElement('span');
        yieldMain.className = 'arm-yield-main';
        var yieldOwned = document.createElement('span');
        yieldOwned.className = 'arm-yield-owned';
        yieldOwned.hidden = true;
        yieldBar.appendChild(yieldMain);
        yieldBar.appendChild(yieldOwned);
        paper.appendChild(yieldBar);

        var desc = document.createElement('p');
        desc.className = 'arm-doc-desc';
        desc.textContent = (typeof recipe.output.description === 'string' && recipe.output.description)
            ? recipe.output.description
            : '本品列入 A兵团武器库产线序列，按标准工艺单排产、检验、入库。';
        paper.appendChild(desc);

        var listTitle = document.createElement('div');
        listTitle.className = 'arm-doc-list-title';
        var listTitleLabel = document.createElement('span');
        listTitleLabel.textContent = '// 物资调拨清单';
        listTitle.appendChild(listTitleLabel);
        var remoteHost = document.createElement('span');
        remoteHost.className = 'arm-remote-wrap';
        remoteHost.hidden = true;
        listTitle.appendChild(remoteHost);
        paper.appendChild(listTitle);

        var list = document.createElement('div');
        list.className = 'arm-doc-list';
        paper.appendChild(list);

        var modNotice = document.createElement('p');
        modNotice.className = 'arm-doc-note mod-return';
        modNotice.hidden = true;
        paper.appendChild(modNotice);

        var feedback = document.createElement('p');
        feedback.className = 'arm-doc-note warn';
        feedback.hidden = true;
        paper.appendChild(feedback);

        var foot = document.createElement('div');
        foot.className = 'arm-doc-foot';
        var sign = document.createElement('div');
        sign.className = 'arm-doc-sign';
        sign.innerHTML = '<b>A兵团武器库</b><small>FAB LINE</small>';
        foot.appendChild(sign);
        var actions = document.createElement('div');
        actions.className = 'arm-doc-actions';
        var stepper = null;
        if (recipe.batchEligible) {
            stepper = buildStepper();
            actions.appendChild(stepper.root);
        }
        var cost = document.createElement('div');
        cost.className = 'arm-cost';
        actions.appendChild(cost);
        var confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.className = 'arm-confirm';
        confirm.setAttribute('data-keyhint', 'Enter');
        confirm.setAttribute('data-audio-cue', 'activate');
        confirm.addEventListener('click', commit);
        actions.appendChild(confirm);
        foot.appendChild(actions);
        paper.appendChild(foot);

        return {
            paper: paper,
            bpQty: bpQty,
            headTitle: headTitle,
            yieldMain: yieldMain,
            yieldOwned: yieldOwned,
            desc: desc,
            remoteHost: remoteHost,
            list: list,
            modNotice: modNotice,
            feedback: feedback,
            stepper: stepper,
            cost: cost,
            confirm: confirm
        };
    }

    function patchDocBody(nodes, recipe, restoreDetailScroll) {
        var prevMatScroll = restoreDetailScroll != null ? restoreDetailScroll : nodes.list.scrollTop;
        nodes.headTitle.textContent = recipe.output.displayName || recipe.title;

        var summary = outputSummary(recipe, _preview, _craftCount);
        if (nodes.yieldMain) nodes.yieldMain.textContent = summary.yieldLabel;
        if (nodes.yieldOwned) {
            if (summary.ownedText) {
                nodes.yieldOwned.textContent = summary.ownedText;
                nodes.yieldOwned.hidden = false;
            } else {
                nodes.yieldOwned.textContent = '';
                nodes.yieldOwned.hidden = true;
            }
        }
        if (nodes.bpQty) {
            if (!summary.isEquipment && (summary.isMultiUnit || summary.totalQuantity > 1)) {
                nodes.bpQty.textContent = '×' + summary.totalQuantity;
                nodes.bpQty.hidden = false;
            } else {
                nodes.bpQty.textContent = '';
                nodes.bpQty.hidden = true;
            }
        }

        nodes.remoteHost.textContent = '';
        if (_preview && hasMissingMaterials(_preview) && canRemoteBuy()) {
            nodes.remoteHost.hidden = false;
            var remoteHint = document.createElement('span');
            remoteHint.className = 'arm-remote-hint';
            remoteHint.textContent = '可远程代购（+30% 免跑腿费）';
            nodes.remoteHost.appendChild(remoteHint);
            nodes.remoteHost.appendChild(buildRemoteBuyButton('arm-proc-btn arm-remote-buy-btn', function(ev) {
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
        } else {
            nodes.remoteHost.hidden = true;
        }

        releaseTooltipTree(nodes.list);
        nodes.list.textContent = '';
        if (_preview) {
            renderDocMaterials(nodes.list, _preview);
        } else if (_previewBusy) {
            var loading = document.createElement('p');
            loading.className = 'arm-doc-note';
            loading.textContent = '指标核算中……';
            nodes.list.appendChild(loading);
        } else {
            var wait = document.createElement('p');
            wait.className = 'arm-doc-note';
            wait.textContent = recipe.canCraftOne ? '等待核算结果……' : availabilityLabel(recipe);
            nodes.list.appendChild(wait);
        }
        if (prevMatScroll > 0) nodes.list.scrollTop = prevMatScroll;

        var modReturnInfo = (_preview && typeof CraftingWorkshopSession !== 'undefined'
            && CraftingWorkshopSession && typeof CraftingWorkshopSession.formatReturnedMods === 'function')
            ? CraftingWorkshopSession.formatReturnedMods(_preview.returnedMods) : null;
        if (modReturnInfo) {
            nodes.modNotice.textContent = modReturnInfo.summaryText;
            nodes.modNotice.hidden = false;
        } else {
            nodes.modNotice.textContent = '';
            nodes.modNotice.hidden = true;
        }

        var blockingText = _previewBusy ? '' : previewBlockingNote();
        var noticeText = _commitFeedback || blockingText;
        if (noticeText) {
            nodes.feedback.textContent = noticeText;
            nodes.feedback.hidden = false;
        } else {
            nodes.feedback.textContent = '';
            nodes.feedback.hidden = true;
        }

        var remoteBuying = isRemoteBuying();
        if (nodes.stepper) {
            var lockStepper = _busy || _procurementBusy || remoteBuying;
            nodes.stepper.minus.disabled = _craftCount <= 1 || lockStepper;
            nodes.stepper.minus.setAttribute('aria-label', summary.isMultiUnit ? '减少一批' : '减少一件');
            nodes.stepper.input.disabled = lockStepper;
            nodes.stepper.input.setAttribute('aria-label', summary.isMultiUnit ? '投产批数' : '投产数量');
            if (document.activeElement !== nodes.stepper.input) {
                nodes.stepper.input.value = String(_craftCount);
            }
            nodes.stepper.plus.disabled = _craftCount >= maxCount() || lockStepper;
            nodes.stepper.plus.setAttribute('aria-label', summary.isMultiUnit ? '增加一批' : '增加一件');
        }

        nodes.cost.textContent = costText(recipe);

        var idleLabel = recipe.batchEligible
            ? (summary.isMultiUnit
                ? ('投产 ' + _craftCount + ' 批·得 ' + summary.totalQuantity + ' 件')
                : ('投产 ' + _craftCount + ' 件'))
            : '投产';
        nodes.confirm.classList.toggle('is-batch-multi', !!(recipe.batchEligible && summary.isMultiUnit));
        nodes.confirm.textContent = _busy ? '投产中…' : _procurementBusy ? '跳转中…'
            : remoteBuying ? '代购中…' : _previewBusy ? '核算中…' : idleLabel;
        var committable = !!_preview && _preview.canCommit && !_busy && !_previewBusy
            && !_procurementBusy && !remoteBuying;
        nodes.confirm.disabled = !committable;
        var itemName = recipe.output.displayName || recipe.title || '当前装备';
        nodes.confirm.setAttribute('aria-label', recipe.batchEligible
            ? (summary.isMultiUnit
                ? ('投产 ' + itemName + ' ' + _craftCount + ' 批，共获得 ' + summary.totalQuantity + ' 件')
                : ('投产 ' + itemName + ' ' + _craftCount + ' 件'))
            : ('投产 ' + itemName));
        if (!committable) {
            nodes.confirm.setAttribute('aria-disabled', 'true');
            if (noticeText) nodes.confirm.title = noticeText;
            else nodes.confirm.removeAttribute('title');
        } else {
            nodes.confirm.removeAttribute('aria-disabled');
            nodes.confirm.removeAttribute('title');
        }
    }

    function buildStepper() {
        var stepper = document.createElement('div');
        stepper.className = 'arm-count';
        var minus = document.createElement('button');
        minus.type = 'button'; minus.textContent = '−';
        minus.setAttribute('aria-label', '减少一件');
        minus.addEventListener('click', function() { setCraftCount(_craftCount - 1); });
        var input = document.createElement('input');
        input.className = 'arm-count-input';
        input.type = 'text'; input.inputMode = 'numeric';
        input.value = String(_craftCount);
        input.setAttribute('aria-label', '投产数量');
        input.setAttribute('data-browser-native', '1');
        input.addEventListener('change', function() {
            setCraftCount(input.value, true);
        });
        input.addEventListener('keydown', function(event) {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                input.blur();
            }
            else if (event.key === 'Escape') {
                event.stopPropagation();
                input.value = String(_craftCount); input.blur();
            }
        });
        var plus = document.createElement('button');
        plus.type = 'button'; plus.textContent = '+';
        plus.setAttribute('aria-label', '增加一件');
        plus.addEventListener('click', function() { setCraftCount(_craftCount + 1); });
        stepper.appendChild(minus); stepper.appendChild(input); stepper.appendChild(plus);
        return { root: stepper, minus: minus, input: input, plus: plus };
    }

    function openProcurement(material, source, opener) {
        if (_busy || _procurementBusy || isRemoteBuying() || !_selectedRecipe
                || !_host || typeof _host.openProcurementShop !== 'function') return;
        _procurementBusy = true;
        renderDoc();
        var matList = _docEl ? _docEl.querySelector('.arm-doc-list') : null;
        var ok = _host.openProcurementShop({
            recipe: _selectedRecipe,
            material: material,
            source: source,
            opener: opener,
            returnState: {
                craftCount: _craftCount,
                scrollTop: _listEl ? _listEl.scrollTop : 0,
                detailScrollTop: matList ? matList.scrollTop : 0,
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
            line.className = 'arm-req infra ' + (row.met ? 'met' : 'unmet');
            var nameEl = document.createElement('span');
            nameEl.className = 'arm-req-name';
            nameEl.textContent = row.name + (row.appliance ? '·' + row.appliance : '');
            var mark = document.createElement('span');
            mark.className = 'arm-req-mark';
            mark.textContent = row.met ? '满足' : '不足';
            line.appendChild(nameEl); line.appendChild(mark);
            list.appendChild(line);
        }
        var directShop = !!(_host && typeof _host.hasDirectShopNavigation === 'function'
            && _host.hasDirectShopNavigation());
        var materials = preview.materials || [];
        for (var m = 0; m < materials.length; m++) {
            var material = materials[m];
            var node = document.createElement('div');
            node.className = 'arm-req ' + (material.enough ? 'met' : 'unmet');
            var iconNode = document.createElement('span');
            iconNode.className = 'arm-req-icon';
            mountIcon(iconNode, material.icon, 'arm-icon-sm');
            var nameNode = document.createElement('span');
            nameNode.className = 'arm-req-name';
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
                actWrap.className = 'arm-req-actions';
                for (var ai = 0; ai < proc.actions.length; ai++) {
                    (function(material, act) {
                        var btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = 'arm-proc-btn';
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
            markNode.className = 'arm-req-mark';
            markNode.textContent = material.enough ? '满足' : (proc && proc.deficitText ? proc.deficitText : '不足');
            node.appendChild(markNode);
            _host.bindTooltip(node, material);
            list.appendChild(node);
        }
    }

    function availabilityLabel(recipe) {
        switch (recipe.availability) {
            case 'ready': return '可投产';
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

    function setCraftCount(next, fromTextInput) {
        if (_busy || _procurementBusy || isRemoteBuying()) return;
        var limit = maxCount();
        var curSummary = outputSummary(_selectedRecipe, _preview, _craftCount);
        var rawText = fromTextInput ? String(next == null ? '' : next).trim() : null;
        var rawNum = Number(next);
        if (fromTextInput && (!rawText || !/^-?[0-9]+$/.test(rawText))) {
            toast(curSummary.isMultiUnit
                ? ('请输入 1–' + limit + ' 的整数批数。')
                : ('请输入 1–' + limit + ' 的整数数量。'), 'warning');
            if (_docNodes && _docNodes.stepper) _docNodes.stepper.input.value = String(_craftCount);
            return;
        }
        var value = Math.floor(rawNum);
        if (isNaN(value)) value = 1;
        var clamped = Math.max(1, Math.min(limit, value));
        if (fromTextInput && clamped !== value) {
            toast(value > limit
                ? (curSummary.isMultiUnit
                    ? ('已调整至可投产上限 ' + limit + ' 批（共 ' + (limit * curSummary.unitQuantity) + ' 件）。')
                    : ('已调整至可投产上限 ' + limit + ' 件。'))
                : (curSummary.isMultiUnit ? '投产批数至少为 1 批。' : '投产数量至少为 1 件。'), 'warning');
        }
        if (clamped === _craftCount) {
            if (_docNodes && _docNodes.stepper) _docNodes.stepper.input.value = String(_craftCount);
            renderDoc();
            return;
        }
        _craftCount = clamped;
        if (_docNodes && _docNodes.stepper) _docNodes.stepper.input.value = String(_craftCount);
        if (_selectedRecipe && _draftStore) _draftStore.set(_category, _selectedIndex, _craftCount, 99);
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
        var messages = {category_not_found:'未找到该类目的合成清单。', recipe_not_found:'配方已变化。',
            item_not_found:'未找到该物资或产物。', level_locked:'角色等级与逆向等级不足。',
            infrastructure_locked:'设备未就绪，需要先在基地建造。',
            material_missing:'所需物资不足。', batch_not_supported:'该产物只能逐件生产。',
            mod_return_failed:'已装插件无法安全返还。请换用未装插件的装备，或在战备箱备好后启用直扣。',
            stale_snapshot:'排产目录已更新，请重新同步。'};
        return messages[error] || (typeof PlayerCopy !== 'undefined' && PlayerCopy
            ? PlayerCopy.text(error, {domain:'armory', fallback:'生产操作失败，请重试。'})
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
            category:_category,
            selectedIndex:_selectedIndex,
            craftCount:_craftCount, busy:_busy, previewBusy:_previewBusy,
            procurementBusy:_procurementBusy, searchQuery:_searchQuery,
            recipes:_recipes.length
        }; }
    };
})();
