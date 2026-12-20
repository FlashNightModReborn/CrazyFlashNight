/**
 * arena-formation-stage.js — 竞技场标准模式右栏「团队站位」2.5D 中性灰舞台。
 *
 * 职责：
 *   1. computeFormationSlots(opponents): 基于角色前后排倾向与人数计算 2.5D 错位站位
 *      （归一化坐标 nx/ny + 景深缩放 + 身高缩放），最多同台 12 名实体（对齐 AS2
 *      角斗场活体上限），超出计入 overflowCount。
 *   2. renderEmpty / renderLoading / renderError / renderHidden / renderLineup:
 *      渲染灰色摄影棚舞台、地面椭圆影子、统一朝左的全身静帧与悬浮提示，点击任意成员
 *      跳转至「阵容详情」分页并定位高亮该成员。
 *   3. 机密合约（死线警报）仅展示匿名剪影与保密印章，绝不读取/泄露真实对手。
 */
(function() {
    'use strict';

    if (typeof window === 'undefined' || !window.ArenaCore) {
        throw new Error('arena/arena-formation-stage.js 需要先加载 arena/arena-core.js');
    }

    var MAX_STAGE_UNITS = 12;
    var DEFAULT_UNIT_HEIGHT = 175;
    var REF_HUMAN_PX = 145.19;
    var STAGE_REF_WIDTH = 360;
    var STAGE_REF_HEIGHT = 296;
    var CF6_NATIVE_BODY_HEIGHT = {
        '敌人-CF6普通男僵尸': 125.76746279166667,
        '敌人-CF6女僵尸': 123.54263131978324,
        '敌人-CF6Wings': 130.3736450718499,
        '敌人-CF6特种兵': 131.81280009898865,
        '敌人-CF6持盾特种兵': 131.81280009898865,
        '敌人-CF6光头保安': 128.02282395,
        '敌人-CF6变身光头保安': 128.02282395
    };
    var _catalogHeightCache = null;

    // 1..12 人错位 2.5D 站位模板（面向左侧挑战者：较小 nx = 靠前锋线，较大 nx = 靠后支援；
    // ny 越大越靠屏幕下方且 z-index 越高）。模板索引顺序按从前排到后排排列，为后排高体型 Boss 留出上方空间。
    var SLOT_TEMPLATES = {
        1: [
            { nx: 0.50, ny: 0.88, role: 'front' }
        ],
        2: [
            { nx: 0.36, ny: 0.88, role: 'front' },
            { nx: 0.65, ny: 0.75, role: 'back' }
        ],
        3: [
            { nx: 0.28, ny: 0.89, role: 'front' },
            { nx: 0.49, ny: 0.81, role: 'front' },
            { nx: 0.72, ny: 0.71, role: 'back' }
        ],
        4: [
            { nx: 0.25, ny: 0.89, role: 'front' },
            { nx: 0.44, ny: 0.82, role: 'front' },
            { nx: 0.60, ny: 0.73, role: 'back' },
            { nx: 0.78, ny: 0.64, role: 'back' }
        ],
        5: [
            { nx: 0.24, ny: 0.89, role: 'front' },
            { nx: 0.44, ny: 0.83, role: 'front' },
            { nx: 0.35, ny: 0.73, role: 'front' },
            { nx: 0.63, ny: 0.72, role: 'back' },
            { nx: 0.79, ny: 0.62, role: 'back' }
        ],
        6: [
            { nx: 0.23, ny: 0.89, role: 'front' },
            { nx: 0.43, ny: 0.84, role: 'front' },
            { nx: 0.62, ny: 0.78, role: 'front' },
            { nx: 0.33, ny: 0.71, role: 'back' },
            { nx: 0.54, ny: 0.65, role: 'back' },
            { nx: 0.76, ny: 0.60, role: 'back' }
        ]
    };

    function baseHeightForCount(count) {
        if (count <= 1) return 186;
        if (count === 2) return 162;
        if (count === 3) return 144;
        if (count === 4) return 130;
        if (count <= 6) return 114;
        if (count <= 9) return 98;
        return 86;
    }

    function catalogHeightBySprite(spriteName) {
        if (!spriteName) return 0;
        if (!_catalogHeightCache) {
            _catalogHeightCache = Object.create(null);
            var list = window.ArenaUnitCatalog && window.ArenaUnitCatalog.units;
            if (Array.isArray(list)) {
                for (var i = 0; i < list.length; i++) {
                    var u = list[i];
                    if (u && u.spritename && Number(u.height) > 0 && !_catalogHeightCache[u.spritename]) {
                        _catalogHeightCache[u.spritename] = Number(u.height);
                    }
                }
            }
        }
        return _catalogHeightCache[spriteName] || 0;
    }

    function isMercVisual(opp) {
        if (!opp) return false;
        if (opp.portraitKind === 'dressup' && opp.portrait && opp.portrait.kind === 'dressup'
            && opp.portrait.actor && typeof opp.portrait.actor === 'object') {
            return true;
        }
        return opp.source === 'mercenary' || opp.isMonster !== true;
    }

    function portraitRefFor(opp) {
        if (!opp) return '';
        return opp.portraitRef || opp.spritename
            || (window.ArenaPreviewAuthority ? ArenaPreviewAuthority.rosterDisplaySpritename(opp) : '');
    }

    function resolveUnitHeight(opp, fallbackHeight) {
        if (opp) {
            var h = Number(opp.height);
            if (isFinite(h) && h > 0) return h;
            var cached = catalogHeightBySprite(portraitRefFor(opp));
            if (cached > 0) return cached;
        }
        var fb = Number(fallbackHeight);
        return (isFinite(fb) && fb > 0) ? fb : DEFAULT_UNIT_HEIGHT;
    }

    function as2HeightScale(ref, unitHeight) {
        var h = (typeof unitHeight === 'number' && isFinite(unitHeight) && unitHeight > 0)
            ? unitHeight : DEFAULT_UNIT_HEIGHT;
        var cf6BodyH = ref && CF6_NATIVE_BODY_HEIGHT[ref];
        if (cf6BodyH) {
            return (h * 100 * 145.192765 / (175 * cf6BodyH)) / 100;
        }
        return Math.floor(h * 100 / 175) / 100;
    }

    function resolveVisualMetrics(opp, entryOverride, imgAspectOverride) {
        var ref = portraitRefFor(opp);
        var entry = entryOverride || (!isMercVisual(opp) && window.EnemyFullBody && typeof EnemyFullBody.peek === 'function'
            ? EnemyFullBody.peek(ref)
            : null);
        if (entry && Number(entry.nativeHeight) > 0) {
            var effH = resolveUnitHeight(opp, entry.unitHeight);
            var inGameH = Number(entry.nativeHeight) * as2HeightScale(entry.portraitRef || ref, effH);
            var aspect = (entry.width > 0 && entry.height > 0) ? (entry.width / entry.height) : 0.72;
            var footX = (typeof entry.footAnchorX === 'number' && isFinite(entry.footAnchorX))
                ? entry.footAnchorX : 0.5;
            return {
                inGameHeight: inGameH,
                aspect: aspect,
                footAnchorX: footX,
                unitHeight: effH
            };
        }
        var unitH = resolveUnitHeight(opp);
        var mercAspect = (typeof imgAspectOverride === 'number' && isFinite(imgAspectOverride) && imgAspectOverride > 0)
            ? imgAspectOverride : 0.46;
        return {
            inGameHeight: REF_HUMAN_PX * (unitH / DEFAULT_UNIT_HEIGHT),
            aspect: mercAspect,
            footAnchorX: 0.5,
            unitHeight: unitH
        };
    }

    function sizeScaleForInGameHeight(inGameH) {
        var ratio = Math.max(24, Number(inGameH) || REF_HUMAN_PX) / REF_HUMAN_PX;
        return Math.max(0.42, Math.min(1.85, Math.pow(ratio, 0.78)));
    }

    function isSupportUnit(opp) {
        if (!opp) return false;
        if (opp.isMonster === true && opp.rosterKind !== 'humanoid') return false;
        var equips = opp.equips || [];
        var hasRanged = false;
        var hasMelee = false;
        for (var i = 0; i < equips.length; i++) {
            var slot = Number(equips[i] && equips[i].slot);
            if (slot === 12 || slot === 13 || slot === 14) hasRanged = true;
            else if (slot === 15) hasMelee = true;
        }
        if (opp.equipment) {
            if (opp.equipment.primary || opp.equipment.secondary1 || opp.equipment.secondary2) hasRanged = true;
            if (opp.equipment.melee) hasMelee = true;
        }
        if (hasRanged) return true;
        if (hasMelee) return false;
        return opp.rosterKind === 'humanoid' || opp.source === 'mercenary';
    }

    function buildGridTemplate(count) {
        if (SLOT_TEMPLATES[count]) return SLOT_TEMPLATES[count];
        var cols = count <= 8 ? 4 : 4;
        var rows = Math.ceil(count / cols);
        var slots = [];
        // 从前景 row (rows-1) 到背景 row (0) 生成，与模板从前到后顺序一致
        for (var r = rows - 1; r >= 0; r--) {
            var itemsInRow = (r === 0) ? (count - (rows - 1) * cols) : cols;
            var rowProgress = rows > 1 ? (r / (rows - 1)) : 1; // 0=最深处后排, 1=最前景前排
            var ny = 0.56 + rowProgress * 0.33;
            var xStagger = (r % 2 === 1) ? 0.035 : -0.025;
            for (var c = 0; c < itemsInRow; c++) {
                var frac = itemsInRow > 1 ? (c / (itemsInRow - 1)) : 0.5;
                var nx = Math.max(0.18, Math.min(0.82, 0.21 + frac * 0.58 + xStagger));
                slots.push({
                    nx: Number(nx.toFixed(4)),
                    ny: Number(ny.toFixed(4)),
                    role: rowProgress >= 0.5 ? 'front' : 'back'
                });
            }
        }
        return slots;
    }

    function computeUniformFitScale(slots, stageW, stageH) {
        var w = (typeof stageW === 'number' && stageW >= 200) ? stageW : STAGE_REF_WIDTH;
        var h = (typeof stageH === 'number' && stageH >= 180) ? stageH : STAGE_REF_HEIGHT;
        var fitScale = 1;
        for (var i = 0; i < slots.length; i++) {
            var slot = slots[i];
            var rawH = Math.max(1, Number(slot.rawHeight) || 120);
            var maxTopH = Math.max(48, slot.ny * h - 12);
            fitScale = Math.min(fitScale, maxTopH / rawH);

            var aspect = Math.min(1.9, Math.max(0.35, Number(slot.aspect) || 0.72));
            var shiftFrac = Math.max(-0.28, Math.min(0.28,
                (typeof slot.footAnchorX === 'number' ? slot.footAnchorX : 0.5) - 0.5));
            var rawW = rawH * aspect;
            var leftReach = Math.max(0.22, 0.5 - shiftFrac);
            var rightReach = Math.max(0.22, 0.5 + shiftFrac);
            var maxLeftW = Math.max(36, slot.nx * w - 8);
            var maxRightW = Math.max(36, (1 - slot.nx) * w - 8);
            if (rawW * leftReach > maxLeftW) fitScale = Math.min(fitScale, maxLeftW / (rawW * leftReach));
            if (rawW * rightReach > maxRightW) fitScale = Math.min(fitScale, maxRightW / (rawW * rightReach));
        }
        return Math.max(0.55, Math.min(1, fitScale));
    }

    function shadowWidthForSlot(targetH, aspect) {
        var clampedAspect = Math.min(1.5, Math.max(0.45, Number(aspect) || 0.72));
        return Math.max(38, Math.min(156, Math.round(targetH * clampedAspect * 0.62)));
    }

    function computeFormationSlots(opponents, stageOpts) {
        var list = Array.isArray(opponents) ? opponents : [];
        var overflowCount = Math.max(0, list.length - MAX_STAGE_UNITS);
        var onStage = list.slice(0, MAX_STAGE_UNITS);
        var count = onStage.length;
        if (!count) return { slots: [], overflowCount: 0, totalCount: 0 };

        var template = buildGridTemplate(count);
        var indexed = [];
        for (var i = 0; i < count; i++) {
            indexed.push({
                oppIndex: i,
                opp: onStage[i],
                support: isSupportUnit(onStage[i])
            });
        }
        // 前排单位优先分配前方模板槽，远程/佣兵支援优先分配后方模板槽
        indexed.sort(function(a, b) {
            if (a.support !== b.support) return a.support ? 1 : -1;
            return a.oppIndex - b.oppIndex;
        });

        var baseH = baseHeightForCount(count);
        var placements = [];
        for (var k = 0; k < count; k++) {
            var tpl = template[k] || template[template.length - 1];
            var metrics = resolveVisualMetrics(indexed[k].opp);
            var hScale = sizeScaleForInGameHeight(metrics.inGameHeight);
            var depthT = Math.max(0, Math.min(1, (tpl.ny - 0.50) / 0.39));
            var depthScale = Number((0.90 + depthT * 0.14).toFixed(3));
            var rawHeight = baseH * hScale * depthScale;
            placements.push({
                oppIndex: indexed[k].oppIndex,
                opp: indexed[k].opp,
                nx: tpl.nx,
                ny: tpl.ny,
                zIndex: Math.round(tpl.ny * 100),
                depthScale: depthScale,
                rawHeight: rawHeight,
                targetHeight: Math.round(rawHeight),
                shadowWidth: shadowWidthForSlot(rawHeight, metrics.aspect),
                inGameHeight: metrics.inGameHeight,
                unitHeight: metrics.unitHeight,
                aspect: metrics.aspect,
                footAnchorX: metrics.footAnchorX,
                role: tpl.role
            });
        }

        var fitScale = computeUniformFitScale(
            placements,
            stageOpts && stageOpts.stageWidth,
            stageOpts && stageOpts.stageHeight
        );
        for (var p = 0; p < placements.length; p++) {
            var sl = placements[p];
            sl.targetHeight = Math.max(44, Math.round(sl.rawHeight * fitScale));
            sl.shadowWidth = shadowWidthForSlot(sl.targetHeight, sl.aspect);
        }

        placements.sort(function(a, b) {
            return (a.ny - b.ny) || (a.oppIndex - b.oppIndex);
        });
        return {
            slots: placements,
            overflowCount: overflowCount,
            totalCount: list.length
        };
    }

    function buildEnterFormationPayload(opponents) {
        var layout = computeFormationSlots(opponents);
        if (!layout.slots || !layout.slots.length) return null;
        var ordered = layout.slots.slice().sort(function(a, b) {
            return a.oppIndex - b.oppIndex;
        });
        var payload = [];
        for (var i = 0; i < ordered.length; i++) {
            payload.push({
                oppIndex: ordered[i].oppIndex,
                nx: Number(ordered[i].nx.toFixed(4)),
                ny: Number(ordered[i].ny.toFixed(4))
            });
        }
        return payload;
    }

    function releaseStageTooltips(stageEl, opts) {
        if (!stageEl) return;
        if (opts && opts.tooltipScope && opts.tooltipScope.releaseTree) {
            opts.tooltipScope.releaseTree(stageEl);
        }
    }

    function renderStageNotice(stageEl, titleText, nextText, kindClass) {
        if (!stageEl) return;
        stageEl.innerHTML =
            '<div class="arena-stage-canvas arena-stage-canvas-static">' +
                '<div class="arena-stage-notice ' + (kindClass || '') + '">' +
                    '<div class="arena-stage-notice-title">' + ArenaCore.escapeHtml(titleText) + '</div>' +
                    (nextText ? '<div class="arena-stage-notice-next">' + ArenaCore.escapeHtml(nextText) + '</div>' : '') +
                '</div>' +
            '</div>';
    }

    function renderEmpty(stageEl, opts) {
        releaseStageTooltips(stageEl, opts);
        renderStageNotice(stageEl, '待选悬赏合约', '从左侧挑选一份标准合约以检视敌方团队站位', 'arena-stage-notice-empty');
    }

    function renderLoading(stageEl, text, opts) {
        releaseStageTooltips(stageEl, opts);
        renderStageNotice(stageEl, text || '正在抽取对手…', '站位阵容将于抽样完成后就位', 'arena-stage-notice-loading');
    }

    function renderError(stageEl, message, opts) {
        releaseStageTooltips(stageEl, opts);
        renderStageNotice(stageEl, '对手抽取失败', message || '请重试', 'arena-stage-notice-error');
    }

    function renderHidden(stageEl, card, opts) {
        releaseStageTooltips(stageEl, opts);
        if (!stageEl) return;
        var mult = card && card.economyMultiplier ? card.economyMultiplier : 1.5;
        var silhouettes = [
            { nx: 0.28, ny: 0.82, scale: 1.00 },
            { nx: 0.50, ny: 0.72, scale: 0.96 },
            { nx: 0.72, ny: 0.62, scale: 0.90 }
        ];
        var silHtml = '';
        for (var i = 0; i < silhouettes.length; i++) {
            var s = silhouettes[i];
            silHtml +=
                '<div class="arena-stage-classified-silhouette" style="left:' + (s.nx * 100).toFixed(1) + '%;top:' + (s.ny * 100).toFixed(1) + '%;z-index:' + Math.round(s.ny * 100) + ';">' +
                    '<span class="arena-stage-shadow" aria-hidden="true"></span>' +
                    '<span class="arena-stage-classified-body" aria-hidden="true">' +
                        '<span class="arena-stage-classified-head"></span>' +
                        '<span class="arena-stage-classified-torso"></span>' +
                    '</span>' +
                '</div>';
        }
        stageEl.innerHTML =
            '<div class="arena-stage-canvas arena-stage-canvas-classified">' +
                '<div class="arena-stage-horizon" aria-hidden="true"></div>' +
                '<div class="arena-stage-floor-grid" aria-hidden="true"></div>' +
                silHtml +
                '<div class="arena-stage-classified-seal">' +
                    '<div class="arena-stage-classified-tag">机密合约 · 配置保密</div>' +
                    '<div class="arena-stage-classified-copy">高危混编小队已锁定（收益 ×' + ArenaCore.escapeHtml(String(mult)) + '）</div>' +
                '</div>' +
            '</div>' +
            '<div class="arena-stage-footer">' +
                '<span class="arena-stage-footer-summary">配置保密 · 禁止重抽</span>' +
                '<span class="arena-stage-footer-hint">具体编队仅在开战后揭晓</span>' +
            '</div>';
    }

    function buildUnitTooltipHtml(opp) {
        if (!opp) return '';
        var name = ArenaCore.escapeHtml(opp.name || opp.spritename || '未知单位');
        var level = Number(opp.level) || 1;
        var roleTag = opp.isMonster
            ? (opp.rosterKind === 'humanoid'
                ? '佣兵单位'
                : (opp.sourceGroupName ? ('怪物组 · ' + opp.sourceGroupName) : '怪物单位'))
            : '竞技场佣兵';
        var detailLine = opp.isMonster
            ? ('模板：' + ArenaCore.escapeHtml(opp.spritename || opp.portraitRef || opp.name || ''))
            : ('装备 ' + ((opp.equips && opp.equips.length) || 0) + ' 件 · 技能 ' + ((opp.skills && opp.skills.length) || 0) + ' 项');
        return '<div class="kshop-tt-rich arena-stage-tt">' +
            '<div class="kshop-tt-desc">' +
                '<div class="kshop-tt-header"><b>' + name + '</b> <span class="kshop-tt-dim">Lv.' + level + '</span></div>' +
                '<div class="kshop-tt-divider"></div>' +
                '<div class="arena-stage-tt-line">' + ArenaCore.escapeHtml(roleTag) + '</div>' +
                '<div class="arena-stage-tt-line">' + detailLine + '</div>' +
                '<div class="arena-stage-tt-hint">点击定位至阵容详情</div>' +
            '</div>' +
        '</div>';
    }

    function bindUnitTooltip(scope, btnEl, opp) {
        if (!scope || !scope.bindAsync || !btnEl || !opp) return;
        scope.bindAsync(btnEl, {
            key: 'stage:' + (opp.name || '') + ':' + (opp.level || 1) + ':' + (opp.spritename || ''),
            item: opp,
            profile: 'simple-tooltip',
            placement: 'top',
            events: 'mouse',
            renderBasic: function(value) { return buildUnitTooltipHtml(value); },
            renderRich: function(value) { return buildUnitTooltipHtml(value); },
            renderFailure: function(value) { return buildUnitTooltipHtml(value); },
            fetch: function(value, callback) { callback(value); }
        });
    }

    function applyUniformFitToStage(stageEl) {
        if (!stageEl) return;
        var canvas = stageEl.querySelector('.arena-stage-canvas');
        if (!canvas) return;
        var unitBtns = canvas.querySelectorAll('.arena-stage-unit');
        var slots = [];
        for (var i = 0; i < unitBtns.length; i++) {
            if (unitBtns[i]._stageSlot) slots.push(unitBtns[i]._stageSlot);
        }
        if (!slots.length) return;
        var fitScale = computeUniformFitScale(slots, canvas.clientWidth, canvas.clientHeight);
        for (var j = 0; j < unitBtns.length; j++) {
            var btn = unitBtns[j];
            var slot = btn._stageSlot;
            if (!slot) continue;
            slot.targetHeight = Math.max(44, Math.round(slot.rawHeight * fitScale));
            slot.shadowWidth = shadowWidthForSlot(slot.targetHeight, slot.aspect);
            btn.style.setProperty('--stage-unit-h', slot.targetHeight + 'px');
            btn.style.setProperty('--stage-shadow-w', slot.shadowWidth + 'px');
        }
    }

    function refreshStageSizes(stageEl, btnEl, entryOverride, imgAspectOverride) {
        if (!stageEl) return;
        var canvas = stageEl.querySelector('.arena-stage-canvas');
        if (!canvas) return;
        var unitBtns = canvas.querySelectorAll('.arena-stage-unit');
        var baseH = Number(canvas._stageBaseHeight) || baseHeightForCount(unitBtns.length);
        if (btnEl && btnEl._stageSlot) {
            var slot = btnEl._stageSlot;
            var metrics = resolveVisualMetrics(slot.opp, entryOverride, imgAspectOverride);
            var hScale = sizeScaleForInGameHeight(metrics.inGameHeight);
            slot.inGameHeight = metrics.inGameHeight;
            slot.unitHeight = metrics.unitHeight;
            slot.aspect = metrics.aspect;
            slot.footAnchorX = metrics.footAnchorX;
            slot.rawHeight = baseH * hScale * slot.depthScale;
        }
        applyUniformFitToStage(stageEl);
    }

    function renderLineup(stageEl, opponents, opts) {
        opts = opts || {};
        releaseStageTooltips(stageEl, opts);
        if (!stageEl) return { count: 0, overflowCount: 0 };

        var measuredStageW = (stageEl.clientWidth > 220) ? (stageEl.clientWidth - 24) : STAGE_REF_WIDTH;
        var measuredStageH = (stageEl.clientHeight > 220) ? (stageEl.clientHeight - 48) : STAGE_REF_HEIGHT;
        var layout = computeFormationSlots(opponents, {
            stageWidth: measuredStageW,
            stageHeight: measuredStageH
        });
        if (!layout.slots.length) {
            renderEmpty(stageEl, opts);
            return { count: 0, overflowCount: 0 };
        }

        var canvas = document.createElement('div');
        canvas.className = 'arena-stage-canvas';
        canvas._stageBaseHeight = baseHeightForCount(layout.slots.length);
        if (layout.slots.length > 6) {
            canvas.setAttribute('data-unit-density', 'crowded');
        }
        var horizon = document.createElement('div');
        horizon.className = 'arena-stage-horizon';
        horizon.setAttribute('aria-hidden', 'true');
        canvas.appendChild(horizon);

        var floorGrid = document.createElement('div');
        floorGrid.className = 'arena-stage-floor-grid';
        floorGrid.setAttribute('aria-hidden', 'true');
        canvas.appendChild(floorGrid);

        var nameplatesLayer = document.createElement('div');
        nameplatesLayer.className = 'arena-stage-nameplates';
        nameplatesLayer.setAttribute('aria-hidden', 'true');

        var mountPromises = [];
        for (var i = 0; i < layout.slots.length; i++) {
            var slot = layout.slots[i];
            var opp = slot.opp;
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'arena-stage-unit arena-stage-unit-loading';
            btn._stageSlot = slot;
            btn.setAttribute('data-opp-index', String(slot.oppIndex));
            btn.setAttribute('aria-label', (opp.name || '对手') + ' Lv.' + (opp.level || 1) + '，点击查看阵容详情');
            btn.setAttribute('data-audio-cue', 'select');
            btn.style.left = (slot.nx * 100).toFixed(2) + '%';
            btn.style.top = (slot.ny * 100).toFixed(2) + '%';
            btn.style.zIndex = String(slot.zIndex);
            btn.style.setProperty('--stage-unit-h', slot.targetHeight + 'px');
            btn.style.setProperty('--stage-shadow-w', slot.shadowWidth + 'px');

            var shadow = document.createElement('span');
            shadow.className = 'arena-stage-shadow';
            shadow.setAttribute('aria-hidden', 'true');
            btn.appendChild(shadow);

            var figure = document.createElement('span');
            figure.className = 'arena-stage-figure';
            var img = document.createElement('img');
            img.alt = '';
            img.draggable = false;
            figure.appendChild(img);
            btn.appendChild(figure);

            var plate = document.createElement('span');
            plate.className = 'arena-stage-nameplate';
            plate.setAttribute('data-opp-index', String(slot.oppIndex));
            plate.style.left = (slot.nx * 100).toFixed(2) + '%';
            plate.style.top = (slot.ny * 100).toFixed(2) + '%';
            plate.style.zIndex = String(slot.zIndex);
            var plateText = (opp.name || opp.spritename || '对手') + ' · Lv.' + (opp.level || 1);
            plate.textContent = plateText;
            nameplatesLayer.appendChild(plate);

            (function(targetIdx, unitBtn, nameplateEl) {
                var hovered = false;
                var focused = false;
                function syncPlateActive() {
                    nameplateEl.classList.toggle('is-active', hovered || focused);
                }
                unitBtn.addEventListener('mouseenter', function() {
                    hovered = true;
                    syncPlateActive();
                });
                unitBtn.addEventListener('mouseleave', function() {
                    hovered = false;
                    syncPlateActive();
                });
                unitBtn.addEventListener('focus', function() {
                    try {
                        focused = !!unitBtn.matches(':focus-visible');
                    } catch (_) {
                        focused = true;
                    }
                    syncPlateActive();
                });
                unitBtn.addEventListener('blur', function() {
                    focused = false;
                    syncPlateActive();
                });
                unitBtn.addEventListener('click', function() {
                    if (typeof opts.onSelectUnit === 'function') opts.onSelectUnit(targetIdx);
                });
            })(slot.oppIndex, btn, plate);

            bindUnitTooltip(opts.tooltipScope, btn, opp);
            canvas.appendChild(btn);

            if (typeof opts.mountUnit === 'function') {
                mountPromises.push(Promise.resolve(opts.mountUnit(opp, figure, img, btn, slot)));
            }
        }
        canvas.appendChild(nameplatesLayer);

        var footer = document.createElement('div');
        footer.className = 'arena-stage-footer';
        var summaryEl = document.createElement('span');
        summaryEl.className = 'arena-stage-footer-summary';
        summaryEl.textContent = '同台参战 ' + layout.slots.length + ' / ' + layout.totalCount + ' 名';
        footer.appendChild(summaryEl);

        if (layout.overflowCount > 0) {
            var overflowBadge = document.createElement('span');
            overflowBadge.className = 'arena-stage-overflow-badge';
            overflowBadge.textContent = '+' + layout.overflowCount + ' 替补波次';
            footer.appendChild(overflowBadge);
        }

        var hintEl = document.createElement('span');
        hintEl.className = 'arena-stage-footer-hint';
        hintEl.textContent = '悬停看摘要 · 点击看详情';
        footer.appendChild(hintEl);

        stageEl.innerHTML = '';
        stageEl.appendChild(canvas);
        stageEl.appendChild(footer);
        applyUniformFitToStage(stageEl);

        return {
            count: layout.slots.length,
            overflowCount: layout.overflowCount,
            promise: Promise.all(mountPromises)
        };
    }

    window.ArenaFormationStage = {
        MAX_STAGE_UNITS: MAX_STAGE_UNITS,
        computeFormationSlots: computeFormationSlots,
        refreshStageSizes: refreshStageSizes,
        buildEnterFormationPayload: buildEnterFormationPayload,
        renderEmpty: renderEmpty,
        renderLoading: renderLoading,
        renderError: renderError,
        renderHidden: renderHidden,
        renderLineup: renderLineup
    };
})();
