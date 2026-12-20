var MapPanelHarnessQA = (function() {
    'use strict';

    function pointFor(el) {
        var rect = el.getBoundingClientRect();
        return {
            x: rect.left + (rect.width / 2),
            y: rect.top + (rect.height / 2)
        };
    }

    function hitTarget(el) {
        var point = pointFor(el);
        var hit = document.elementFromPoint(point.x, point.y);
        return {
            point: point,
            hit: hit,
            ok: !!hit && (hit === el || el.contains(hit))
        };
    }

    function assertHitTest(api, el, label) {
        api.assert(!!el, label + ' missing');
        var probe = hitTarget(el);
        api.assert(probe.ok, label + ' is covered by ' + describeEl(probe.hit));
        return probe;
    }

    function clickByHitTest(api, el, label) {
        var probe = assertHitTest(api, el, label);
        probe.hit.click();
        return probe;
    }

    function describeEl(el) {
        if (!el) return 'nothing';
        var desc = el.tagName ? el.tagName.toLowerCase() : 'node';
        if (el.id) desc += '#' + el.id;
        if (el.className && typeof el.className === 'string') {
            desc += '.' + el.className.trim().replace(/\s+/g, '.');
        }
        return desc;
    }

    function waitForReady(api) {
        return api.waitFor(function() {
            var state = window.MapPanel && MapPanel._debugGetState ? MapPanel._debugGetState() : null;
            return state && state.isOpen && !state.loadingVisible && isCanvasCurrent(state) ? state : null;
        }, 3000, 'map ready');
    }

    function isCanvasCurrent(state) {
        var summary;
        if (!state || !state.canvasReady) return true;
        summary = state.canvasLastDrawSummary;
        if (!summary || !(state.canvasDrawCount > 0)) return false;
        if (summary.pageId !== state.activePageId) return false;
        if ((summary.filterId || '') !== (state.activeFilterId || '')) return false;
        if (state.canvasRequestedRevision && state.canvasLastRevision < state.canvasRequestedRevision) return false;
        return true;
    }

    function waitForCanvasCurrent(api, label) {
        return api.waitFor(function() {
            var state = currentState();
            return isCanvasCurrent(state) ? state : null;
        }, 1500, label || 'canvas current');
    }

    function bootMap(api, host, options) {
        var patch = {
            dev: true,
            currentHotspotId: '',
            disabledIds: [],
            lockedGroups: [],
            taskNpcHotspots: [],
            activeTaskStageNames: [],
            failNavigate: false,
            navigationLocked: false,
            navigationLockReason: '',
            returnBase: null,
            returnBehavior: 'success'
        };
        var key;
        options = options || {};
        for (key in options) {
            patch[key] = options[key];
        }
        host.setState(patch);
        host.open();
        return waitForReady(api);
    }

    // hittest engine 测试用 — 不需要打开 panel; 引擎只依赖 MapPanelData (script-tag 已加载)。
    // 留 Promise 兜底, 与其它 boot 风格一致。
    function bootMapForHittest() {
        return Promise.resolve();
    }

    // 切层暂存/重放系列测试公用工具 —————————————————————————————————
    function firePointerEvent(el, type, cx, cy) {
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0, pointerId: 1 }));
    }
    function fireClickEvent(el, cx, cy) {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0 }));
    }
    function navMessageCount(host) {
        return host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
    }
    // page 坐标 → 当前 client 坐标 (用当前 rect, 即时换算)
    function pageToClient(hit, page, pageX, pageY) {
        var r = hit.getBoundingClientRect();
        return { x: r.left + pageX / page.width * r.width, y: r.top + pageY / page.height * r.height };
    }
    // 打开 base、切到 first_floor 并等其 hitmap 就绪, 采样出一个命中 base_entrance 的 page 坐标。
    // 全程停留 first_floor (同一 fit), 返回 { page, hit, pageX, pageY }。
    function prepFirstFloorEntrance(api, host) {
        return bootMap(api, host, { defaultPageId: 'base' }).then(function() {
            var page = MapPanelData.getPage('base');
            var hit = document.querySelector('.map-hotspot-hitcapture');
            api.assert(!!hit, 'hitcapture el exists');
            // 清掉前序测试遗留的缓存, 保证"出现 ready 页" == first_floor 已就绪 (而非命中陈旧条目)。
            MapHittestEngine.discardAll();
            MapPanel._debugSetFilter('first_floor');
            return api.waitFor(function() {
                var s = currentState();
                if (!s || s.activeFilterId !== 'first_floor' || !isCanvasCurrent(s)) return null;
                var dbg = MapHittestEngine.debugState();
                var k;
                for (k in dbg.pages) { if (dbg.pages[k].ready) return s; }
                return null;
            }, 3000, 'first_floor ready').then(function() {
                var rect = hit.getBoundingClientRect();
                api.assert(rect.width > 0 && rect.height > 0, 'hitcapture laid out');
                var v = null;
                (MapPanelData.getVisibleSceneVisuals('base', 'first_floor') || []).forEach(function(x) {
                    if (x.id === 'base_entrance_visual') v = x;
                });
                api.assert(!!v, 'base_entrance_visual in first_floor subset');
                var rr = v.rect;
                var pageX = -1;
                var pageY = -1;
                var px;
                var py;
                for (px = Math.floor(rr.x); px < rr.x + rr.w && pageX < 0; px += 4) {
                    for (py = Math.floor(rr.y); py < rr.y + rr.h && pageX < 0; py += 4) {
                        var c = { x: rect.left + px / page.width * rect.width, y: rect.top + py / page.height * rect.height };
                        if (MapHotspotHitcapture.queryAt(c.x, c.y) === 'base_entrance') { pageX = px; pageY = py; }
                    }
                }
                api.assert(pageX >= 0, 'found a base_entrance opaque page coord');
                return { page: page, hit: hit, pageX: pageX, pageY: pageY };
            });
        });
    }
    // 制造"未就绪窗口": discardAll 清图 + 同 filter 重新 ensure (不换 fit → 坐标稳定)。
    function reopenFirstFloorWindow() {
        MapHittestEngine.discardAll();
        MapPanel._debugSetFilter('first_floor');
    }
    function firstFloorHitmapReady() {
        var dbg = MapHittestEngine.debugState();
        var k;
        for (k in dbg.pages) { if (dbg.pages[k].ready) return true; }
        return false;
    }

    // 与 map-panel.js resolveAssetUrl 行为一致: 找 /launcher/web/ 锚点, 让 assets/... 相对 URL
    // 落到正确根; harness 页位置在 modules/map/dev/ 下, 不能直接用 document.location 作 base。
    function harnessResolveAsset(assetUrl) {
        var value = String(assetUrl || '');
        var marker = '/launcher/web/';
        var href;
        var idx;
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

    function currentState() {
        return window.MapPanel && MapPanel._debugGetState ? MapPanel._debugGetState() : null;
    }

    function getPageTab(pageId) {
        return document.querySelector('.map-page-tab[data-page-id="' + pageId + '"]');
    }

    function getFilterButton(filterId) {
        return document.querySelector('.map-filter-hotspot[data-filter-id="' + filterId + '"]');
    }

    function getHotspotOverlayLabel(hotspotId) {
        return document.querySelector('.map-hotspot-overlay-label[data-hotspot-id="' + hotspotId + '"]');
    }

    function getAvatarSrc() {
        var state = currentState();
        // Phase 2: avatar 迁 DOM 后, 动态头像 URL 来自 MapAvatarLayer.debugState();
        // canvas 旧字段 canvasLastDynamicAvatarUrl 仍兜底 (Phase 3 删).
        if (state && state.avatarLayer && state.avatarLayer.currentDynamicAvatarUrl) {
            return state.avatarLayer.currentDynamicAvatarUrl;
        }
        if (state && state.canvasLastDynamicAvatarUrl) return state.canvasLastDynamicAvatarUrl;
        return '';
    }

    function assertCanvasReady(api, label) {
        var state = currentState();
        var canvas = document.getElementById('map-stage-canvas');
        var ctx;
        var pixel;
        api.assert(!!canvas, label + ' canvas missing');
        api.assert(!!state && state.renderer === 'canvas', label + ' should use canvas renderer');
        api.assert(!!state.canvasReady, label + ' canvas renderer not ready');
        api.assert((state.canvasDrawCount || 0) > 0, label + ' canvas draw count should be > 0');
        api.assert(canvas.width > 0 && canvas.height > 0, label + ' canvas backing store should be sized');
        ctx = canvas.getContext && canvas.getContext('2d');
        api.assert(!!ctx, label + ' canvas 2d context missing');
        pixel = ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
        api.assert(pixel[3] > 0, label + ' canvas center pixel should be non-empty');
        return state;
    }

    function getVisibleStaticAvatarSlots(pageId, filterId) {
        var page = MapPanelData.getPage(pageId);
        var visibleHotspots = MapPanelData.getVisibleHotspots(pageId, filterId || '');
        var state = currentState() || {};
        var lookup = {};
        var enabledLookup = {};
        var i;
        for (i = 0; i < visibleHotspots.length; i += 1) {
            lookup[visibleHotspots[i].id] = true;
        }
        (state.enabledHotspotIds || []).forEach(function(id) {
            enabledLookup[id] = true;
        });
        return (page.staticAvatars || []).filter(function(slot) {
            var sourceSlot;
            var hotspotId;
            if (slot.hotspotId && !lookup[slot.hotspotId]) return false;
            if (slot.hotspotId && !enabledLookup[slot.hotspotId]) return false;
            if (!slot.assetUrl) return false;
            if (typeof MapAvatarSourceData === 'undefined' || !MapAvatarSourceData || !MapAvatarSourceData.getByAssetUrl) return true;
            sourceSlot = MapAvatarSourceData.getByAssetUrl(slot.assetUrl);
            if (!sourceSlot || !sourceSlot.size) return false;
            hotspotId = slot.hotspotId || sourceSlot.hotspotId;
            return !!(hotspotId && MapPanelData.findHotspot(pageId, hotspotId));
        });
    }

    function idsEqual(actual, expected) {
        if (actual.length !== expected.length) return false;
        var i;
        for (i = 0; i < actual.length; i += 1) {
            if (actual[i] !== expected[i]) return false;
        }
        return true;
    }

    function sortIds(ids) {
        return (ids || []).slice().sort();
    }

    function unionSceneVisualRect(page, hotspotId) {
        var sceneVisuals = page && page.sceneVisuals ? page.sceneVisuals : [];
        var rect = null;
        var i;

        for (i = 0; i < sceneVisuals.length; i += 1) {
            var visual = sceneVisuals[i];
            if (!visual || !visual.rect || !visual.hotspotIds || visual.hotspotIds.indexOf(hotspotId) < 0) continue;
            if (!rect) {
                rect = {
                    x: visual.rect.x,
                    y: visual.rect.y,
                    w: visual.rect.w,
                    h: visual.rect.h
                };
                continue;
            }

            var minX = Math.min(rect.x, visual.rect.x);
            var minY = Math.min(rect.y, visual.rect.y);
            var maxX = Math.max(rect.x + rect.w, visual.rect.x + visual.rect.w);
            var maxY = Math.max(rect.y + rect.h, visual.rect.y + visual.rect.h);
            rect.x = minX;
            rect.y = minY;
            rect.w = maxX - minX;
            rect.h = maxY - minY;
        }

        return rect;
    }

    function rectContainsPoint(rect, x, y) {
        return !!rect &&
            x >= rect.x &&
            x <= rect.x + rect.w &&
            y >= rect.y &&
            y <= rect.y + rect.h;
    }

    function rectCenter(rect) {
        return {
            x: rect.x + (rect.w / 2),
            y: rect.y + (rect.h / 2)
        };
    }

    function pointDistance(a, b) {
        var dx = a.x - b.x;
        var dy = a.y - b.y;
        return Math.sqrt((dx * dx) + (dy * dy));
    }

    function roundAuditValue(value) {
        return Math.round(Number(value || 0) * 10) / 10;
    }

    function buildStaticAvatarOwnershipAudit(pageId) {
        var page = MapPanelData.getPage(pageId);
        var hotspots = page && page.hotspots ? page.hotspots : [];
        var visuals = page && page.sceneVisuals ? page.sceneVisuals : [];
        var hasSourceData = typeof MapAvatarSourceData !== 'undefined'
            && MapAvatarSourceData
            && typeof MapAvatarSourceData.getByAssetUrl === 'function';

        return (page && page.staticAvatars ? page.staticAvatars : []).map(function(slot) {
            var sourceSlot = hasSourceData ? MapAvatarSourceData.getByAssetUrl(slot.assetUrl || '') : null;
            var sourceSize = sourceSlot && sourceSlot.size ? sourceSlot.size : null;
            var w = sourceSize ? (slot.w !== undefined ? Number(slot.w) : sourceSize.w) : 0;
            var h = sourceSize ? (slot.h !== undefined ? Number(slot.h) : sourceSize.h) : 0;
            var halfW = w / 2;
            var halfH = h / 2;
            var relX = sourceSlot ? (slot.relX !== undefined ? Number(slot.relX) : sourceSlot.relX) : 0;
            var relY = sourceSlot ? (slot.relY !== undefined ? Number(slot.relY) : sourceSlot.relY) : 0;
            // C 阶段后 source-data 不带 rect, 用 hotspotId+relX+relY 推导；slot 可覆盖复用头像的位置。
            var ownerHotspotId = sourceSlot ? (slot.hotspotId || sourceSlot.hotspotId) : slot.hotspotId;
            var ownerHotspot = ownerHotspotId ? MapPanelData.findHotspot(pageId, ownerHotspotId) : null;
            var center = (sourceSlot && ownerHotspot && ownerHotspot.rect) ? {
                x: ownerHotspot.rect.x + relX + halfW,
                y: ownerHotspot.rect.y + relY + halfH
            } : { x: 0, y: 0 };
            var containingHotspotIds = hotspots.filter(function(hotspot) {
                return rectContainsPoint(hotspot.rect, center.x, center.y);
            }).map(function(hotspot) {
                return hotspot.id;
            });
            var containingVisualIds = visuals.filter(function(visual) {
                return rectContainsPoint(visual.rect, center.x, center.y);
            }).map(function(visual) {
                return visual.hotspotIds && visual.hotspotIds.length ? visual.hotspotIds[0] : visual.id;
            });
            var containingIds = sortIds(Array.from(new Set(containingHotspotIds.concat(containingVisualIds))));
            var assignedHotspot = hotspots.filter(function(hotspot) {
                return hotspot.id === slot.hotspotId;
            })[0] || null;
            var assignedDistance = assignedHotspot ? pointDistance(center, rectCenter(assignedHotspot.rect)) : Infinity;
            var nearestContaining = hotspots.filter(function(hotspot) {
                return containingIds.indexOf(hotspot.id) >= 0;
            }).map(function(hotspot) {
                return {
                    id: hotspot.id,
                    distance: pointDistance(center, rectCenter(hotspot.rect))
                };
            }).sort(function(a, b) {
                return a.distance - b.distance;
            });
            var nearestHotspot = hotspots.map(function(hotspot) {
                return {
                    id: hotspot.id,
                    distance: pointDistance(center, rectCenter(hotspot.rect))
                };
            }).sort(function(a, b) {
                return a.distance - b.distance;
            })[0] || null;
            var assignedContains = containingIds.indexOf(slot.hotspotId) >= 0;
            var clearMismatchHotspotId = (!assignedContains && containingIds.length === 1) ? containingIds[0] : '';
            var ambiguousMismatchHotspotId = '';

            if (assignedContains && nearestContaining.length > 0 && nearestContaining[0].id !== slot.hotspotId && isFinite(assignedDistance)) {
                if (nearestContaining[0].distance <= assignedDistance * 0.5) {
                    ambiguousMismatchHotspotId = nearestContaining[0].id;
                }
            }

            return {
                avatarId: slot.id,
                label: slot.label || slot.id,
                assignedHotspotId: slot.hotspotId || '',
                centerX: roundAuditValue(center.x),
                centerY: roundAuditValue(center.y),
                containingHotspotIds: containingHotspotIds,
                containingVisualIds: containingVisualIds,
                containingIds: containingIds,
                assignedContains: assignedContains,
                assignedDistance: isFinite(assignedDistance) ? roundAuditValue(assignedDistance) : null,
                nearestHotspotId: nearestHotspot ? nearestHotspot.id : '',
                nearestHotspotDistance: nearestHotspot ? roundAuditValue(nearestHotspot.distance) : null,
                clearMismatchHotspotId: clearMismatchHotspotId,
                ambiguousMismatchHotspotId: ambiguousMismatchHotspotId
            };
        });
    }

    function runSuite(api, host, caseId) {
        var defs = [
            {
                id: 'map-ui1',
                title: 'default open keeps top chrome hit-testable and uses roomy stage space',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'base', roommateGender: 'male' }).then(function() {
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activePageId === 'base' && s.stageScale > 1 && s.contentFitScale >= 1.02 && isCanvasCurrent(s) ? s : null;
                        }, 1500, 'roomy layout ready').then(function(state) {
                            var closeBtn = document.querySelector('.map-panel-close-btn');
                            var schoolTab = getPageTab('school');
                            var coordReadout = document.querySelector('.map-coordinate-readout');
                            var pageSummary = document.querySelector('.map-page-summary');
                            var hitcapture = document.querySelector('.map-hotspot-hitcapture');
                            var page = MapPanelData.getPage('base');
                            var coordHotspot = MapPanelData.findHotspot('base', 'base_lobby');
                            var coordPoint;
                            var canvasState = assertCanvasReady(api, 'map-ui1');
                            assertHitTest(api, schoolTab, 'school tab');
                            assertHitTest(api, closeBtn, 'close button');
                            api.assert(!!coordReadout, 'coordinate readout exists');
                            api.assert(!!pageSummary, 'page summary exists');
                            api.assert(!!(coordReadout.compareDocumentPosition(pageSummary) & Node.DOCUMENT_POSITION_FOLLOWING), 'coordinate readout should sit before page summary');
                            api.assert(!!hitcapture, 'hitcapture exists for coordinate probe');
                            coordPoint = pageToClient(hitcapture, page, 430, 210);
                            firePointerEvent(hitcapture, 'pointermove', coordPoint.x, coordPoint.y);
                            MapPanel._debugFlushCoordinateReadout();
                            api.assert(MapPanel._debugGetState().coordinateReadout.active, 'coordinate readout should become active after pointermove');
                            api.assertEqual(coordReadout.getAttribute('data-hotspot-id'), 'base_lobby', 'coordinate hotspot should resolve base_lobby');
                            api.assert(Math.abs(parseFloat(coordReadout.getAttribute('data-page-x')) - 430) < 0.2, 'coordinate absolute x should match page point');
                            api.assert(Math.abs(parseFloat(coordReadout.getAttribute('data-page-y')) - 210) < 0.2, 'coordinate absolute y should match page point');
                            api.assert(!!(coordHotspot && coordHotspot.rect), 'coordinate reference hotspot should exist');
                            api.assert(Math.abs(parseFloat(coordReadout.getAttribute('data-rel-x')) - (430 - coordHotspot.rect.x)) < 0.2, 'coordinate relative x should use runtime hotspot origin');
                            api.assert(Math.abs(parseFloat(coordReadout.getAttribute('data-rel-y')) - (210 - coordHotspot.rect.y)) < 0.2, 'coordinate relative y should use runtime hotspot origin');
                            api.assertEqual(state.activePageId, 'base', 'default page');
                            api.assert(state.contentFitScale >= 1.02, 'roomy viewport should apply content fit scale');
                            api.assert(state.contentCoverageX >= 0.84, 'content should occupy most stage width');
                            api.assert(state.contentCoverageY >= 0.78, 'content should occupy most stage height');
                            api.assert(canvasState.canvasLastDrawSummary && canvasState.canvasLastDrawSummary.sceneCount > 0, 'base page should render canvas scene visuals');
                            return 'page=' + state.activePageId +
                                ', stageScale=' + state.stageScale.toFixed(3) +
                                ', fit=' + state.contentFitScale.toFixed(3) +
                                ', coverage=' + state.contentCoverageX.toFixed(2) + '/' + state.contentCoverageY.toFixed(2) +
                                ', coord=' + coordReadout.textContent +
                                ', canvasDraws=' + canvasState.canvasDrawCount;
                        });
                    });
                }
            },
            {
                id: 'map-ui2',
                title: 'top tabs switch page via real hit test',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'base' }).then(function() {
                        clickByHitTest(api, getPageTab('school'), 'school tab');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activePageId === 'school' ? state : null;
                        }, 1500, 'switch to school').then(function(state) {
                            return 'activePage=' + state.activePageId;
                        });
                    });
                }
            },
            {
                id: 'map-ui3',
                title: 'right rail filter remains clickable and narrows hotspots',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'faction' }).then(function() {
                        clickByHitTest(api, getFilterButton('rock'), 'rock filter');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activeFilterId === 'rock' ? state : null;
                        }, 1500, 'switch to rock').then(function(state) {
                            var page = MapPanelData.getPage('faction');
                            var expected = sortIds(page.filters[1].hotspotIds);
                            var actual = sortIds(state.visibleHotspotIds);
                            api.assert(idsEqual(actual, expected), 'rock filter visible hotspots mismatch');
                            return 'visible=' + actual.join(',');
                        });
                    });
                }
            },
            {
                id: 'map-ui4',
                title: 'base hierarchy filter enables layer relation focus mode',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'base' }).then(function() {
                        clickByHitTest(api, getFilterButton('hierarchy'), 'hierarchy filter');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activePageId === 'base' && state.activeFilterId === 'hierarchy' && isCanvasCurrent(state) ? state : null;
                        }, 1500, 'switch to hierarchy').then(function(state) {
                            var stage = document.getElementById('map-stage-frame');
                            var currentHotspot = document.querySelector('.map-hotspot.is-current');
                            var mutedHotspots = document.querySelectorAll('.map-hotspot.is-muted');
                            api.assert(stage && stage.classList.contains('is-layer-relation'), 'base hierarchy should enable layer relation mode');
                            api.assert(!!currentHotspot, 'hierarchy mode should preserve current hotspot');
                            api.assert(mutedHotspots.length > 0, 'hierarchy mode should mute non-focused hotspots');
                            api.assert(state.renderer === 'canvas' && state.canvasLastDrawSummary.sceneCount === state.sceneVisualCount, 'canvas should render all relationship scene visuals');
                            return 'focus=' + state.focusHotspotId + ', mutedHotspots=' + mutedHotspots.length + ', canvasScenes=' + state.canvasLastDrawSummary.sceneCount;
                        });
                    });
                }
            },
            {
                id: 'map-ui5',
                title: 'all pages expose assembled visuals and labeled right rail buttons',
                run: function() {
                    var pages = MapPanelData.getPageOrder();
                    return bootMap(api, host, { defaultPageId: 'base' }).then(function() {
                        var flow = Promise.resolve();

                        pages.forEach(function(pageId) {
                            flow = flow.then(function() {
                                var tab = getPageTab(pageId);
                                clickByHitTest(api, tab, pageId + ' tab');
                                return api.waitFor(function() {
                                    var state = currentState();
                                    return state && state.activePageId === pageId && isCanvasCurrent(state) ? state : null;
                                }, 1500, 'switch to ' + pageId).then(function(state) {
                                    var labels = Array.prototype.slice.call(document.querySelectorAll('.map-filter-hotspot-label')).map(function(el) {
                                        return (el.textContent || '').trim();
                                    }).filter(Boolean);
                                    api.assert(state.renderMode === 'assembled', pageId + ' should use assembled render mode');
                                    api.assert(state.renderer === 'canvas', pageId + ' should use canvas renderer');
                                    api.assert(state.sceneVisualCount > 0, pageId + ' should render composite scene visuals');
                                    api.assert(state.canvasLastDrawSummary && state.canvasLastDrawSummary.sceneCount === state.sceneVisualCount, pageId + ' canvas scene visual count mismatch');
                                    api.assert(labels.length > 0, pageId + ' filter labels missing');
                                });
                            });
                        });

                        return flow.then(function() {
                            return 'pages=' + pages.join(',');
                        });
                    });
                }
            },
            {
                id: 'map-ui6',
                title: 'school roommate avatar follows snapshot gender',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'school', roommateGender: 'male' }).then(function() {
                        return api.waitFor(function() {
                            var src = getAvatarSrc();
                            return src.indexOf('roommate-male.webp') >= 0 ? src : null;
                        }, 1500, 'male roommate avatar');
                    }).then(function() {
                        host.setState({ roommateGender: 'female', defaultPageId: 'school' });
                        host.pushSnapshot('refresh');
                        return api.waitFor(function() {
                            var src = getAvatarSrc();
                            return src.indexOf('roommate-female.webp') >= 0 ? src : null;
                        }, 1500, 'female roommate avatar');
                    }).then(function(src) {
                        return 'avatar=' + src.split('/').slice(-1)[0];
                    });
                }
            },
            {
                id: 'map-ui7',
                title: 'fullscreen roundtrip restores compact stage height and scale',
                run: function() {
                    host.setViewport('1024x576');
                    return bootMap(api, host, { defaultPageId: 'base' }).then(function() {
                        var viewportShell = document.getElementById('viewport-shell').getBoundingClientRect();
                        var body = document.querySelector('.map-panel-body');
                        var stageShell = document.getElementById('map-stage-shell');
                        var stage = document.getElementById('map-stage-frame');
                        var baseTab = getPageTab('base');
                        var closeBtn = document.querySelector('.map-panel-close-btn');
                        var tabProbe = assertHitTest(api, baseTab, 'base tab');
                        var closeProbe = assertHitTest(api, closeBtn, 'close button');
                        var state = currentState();
                        var style = window.getComputedStyle(body);
                        var stageRect = stage.getBoundingClientRect();
                        var compactShellRatio = stageShell.clientHeight / body.clientHeight;
                        api.assert(style.overflowY === 'auto', 'map body should scroll in compact viewport');
                        api.assert(!!state && state.compactMode, 'compact viewport should enable compact mode');
                        api.assert(!!state && state.stageScale < 1, 'compact viewport should scale stage below 1');
                        api.assert(!!state && state.contentFitScale >= 1, 'compact viewport should keep content-fit active');
                        api.assert(!!state && state.contentCoverageX >= 0.8, 'compact viewport should keep good horizontal content coverage');
                        api.assert(!!state && state.contentCoverageY >= 0.74, 'compact viewport should keep good vertical content coverage');
                        api.assert(compactShellRatio >= 0.8, 'compact viewport should keep stage shell vertically engaged');
                        api.assert(tabProbe.point.y >= viewportShell.top && tabProbe.point.y <= viewportShell.bottom, 'tab center fell outside viewport shell');
                        api.assert(closeProbe.point.y >= viewportShell.top && closeProbe.point.y <= viewportShell.bottom, 'close center fell outside viewport shell');
                        api.assert(stageRect.bottom <= viewportShell.bottom + 1, 'stage bottom should fit within viewport shell');
                        var compactDetail = 'overflowY=' + style.overflowY +
                            ', scroll=' + body.scrollHeight + '/' + body.clientHeight +
                            ', scale=' + state.stageScale.toFixed(3) +
                            ', fit=' + state.contentFitScale.toFixed(3) +
                            ', compactShell=' + compactShellRatio.toFixed(3);
                        var baselineCompactScale = state.stageScale;
                        host.setViewport('1920x1080');
                        return api.waitFor(function() {
                            var fullscreened = currentState();
                            return fullscreened && fullscreened.activePageId === 'base' && !fullscreened.compactMode && fullscreened.stageScale > baselineCompactScale ? fullscreened : null;
                        }, 1500, 'grow to fullscreen layout').then(function(fullscreened) {
                            api.assert(fullscreened.contentFitScale >= 1.02, 'fullscreen layout should restore roomy content fit');
                            api.assert(fullscreened.stageScale > 1.3, 'fullscreen layout should no longer stop at legacy 1.3 cap');
                            api.assert(!!fullscreened.stageScalePolicy, 'fullscreen layout should expose scale policy diagnostics');
                            api.assertEqual(fullscreened.stageScalePolicy.staticSurfaceCount, 2,
                                'static canvas budget should include visible bg + backdrop cache');
                            api.assert(fullscreened.stageScalePolicy.estimatedStaticPixelsPerSurface <=
                                fullscreened.stageScalePolicy.staticPixelBudgetPerSurface,
                                'each full-DPR static surface should stay inside its per-surface budget');
                            api.assert(fullscreened.stageScalePolicy.estimatedStaticPixels <= fullscreened.stageScalePolicy.staticPixelBudget,
                                'fullscreen scale should stay inside total static backing-store pixel budget');
                            host.setViewport('1024x576');
                            return api.waitFor(function() {
                                var downshifted = currentState();
                                var refreshedBody = document.querySelector('.map-panel-body');
                                var refreshedShell = document.getElementById('map-stage-shell');
                                if (!downshifted || downshifted.activePageId !== 'base' || !downshifted.compactMode || !refreshedBody || !refreshedShell) {
                                    return null;
                                }
                                var shellRatio = refreshedShell.clientHeight / refreshedBody.clientHeight;
                                return downshifted.stageScale >= baselineCompactScale * 0.97 && shellRatio >= compactShellRatio * 0.95
                                    ? { state: downshifted, shellRatio: shellRatio }
                                    : null;
                            }, 1500, 'return to compact layout').then(function(result) {
                                api.assert(result.state.contentFitScale >= 1, 'compact recovery should keep content fit active');
                                api.assert(result.state.contentCoverageY >= 0.74, 'compact recovery should keep vertical content coverage');
                                return compactDetail +
                                    ', fullScale=' + fullscreened.stageScale.toFixed(3) +
                                    ', returnScale=' + result.state.stageScale.toFixed(3) +
                                    ', returnShell=' + result.shellRatio.toFixed(3);
                            });
                        });
                    }).then(function(detail) {
                        host.setViewport('1600x900');
                        return detail;
                    }, function(err) {
                        host.setViewport('1600x900');
                        throw err;
                    });
                }
            },
            {
                id: 'map-ui8',
                title: 'current location feedback retargets across page snapshot jumps',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'faction', currentHotspotId: 'firing_range' }).then(function(state) {
                        var currentHotspot = document.querySelector('.map-hotspot.is-current');
                        api.assert(!!state.currentHotspotId, 'snapshot should expose currentHotspotId');
                        api.assert(getHotspotOverlayLabel('firing_range').querySelector('.map-key-current'), 'current location pin missing');
                        api.assertEqual(state.canvasLastDrawSummary.markerCount, 0, 'no radar on firing-range portrait');
                        api.assert(!!currentHotspot, 'current hotspot missing active state');
                        api.assert(currentHotspot.getAttribute('data-hotspot-id') === state.currentHotspotId, 'stage current hotspot mismatch');
                        api.assertEqual(state.currentHotspotId, 'firing_range', 'initial current hotspot should be firing_range');
                        host.setState({ defaultPageId: 'base', currentHotspotId: 'base_lobby' });
                        host.pushSnapshot('refresh');
                        return api.waitFor(function() {
                            var refreshed = currentState();
                            return refreshed && refreshed.activePageId === 'base' && refreshed.currentHotspotId === 'base_lobby' && isCanvasCurrent(refreshed) ? refreshed : null;
                        }, 1500, 'cross-page current hotspot refresh').then(function(refreshed) {
                            var refreshedCurrentHotspot = document.querySelector('.map-hotspot.is-current');
                            api.assert(getHotspotOverlayLabel('base_lobby').querySelector('.map-key-current'), 'lobby pin missing');
                            api.assertEqual(document.querySelectorAll('.map-hotspot-overlay-label .map-key-current').length, 1, 'one current room after refresh');
                            api.assert(!!refreshedCurrentHotspot, 'refreshed current hotspot missing');
                            api.assertEqual(refreshedCurrentHotspot.getAttribute('data-hotspot-id'), 'base_lobby', 'current hotspot should move to base_lobby');
                            api.assert(getPageTab('base').classList.contains('is-active'), 'base tab should become active after cross-page refresh');
                            return 'current=firing_range->' + refreshed.currentHotspotId;
                        });
                    });
                }
            },
            {
                id: 'map-ui9',
                title: 'locked groups stay spoiler-safe: hidden hotspot and no obsolete Flash hint',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'school', lockedGroups: ['schoolInside'] }).then(function(state) {
                        var hotspot = document.querySelector('.map-hotspot[data-hotspot-id="school_dormitory"]');
                        api.assert(host.buildSnapshot().hotspotStates.school_dormitory.enabled === false, 'school dormitory should be locked');
                        // 剧透防护: 锁定 hotspot 整体不渲染 (无按钮 / 无轮廓 / 无可达标签)
                        api.assert(!hotspot, 'locked hotspot must not render (spoiler protection)');
                        // v4 隐藏区域不绘制旧 Flash 提示；真实作者原因来自独立 C# 原因树。
                        api.assertEqual(state.canvasLastDrawSummary.flashHintCount, 0, 'v4 must not restore legacy Flash hints');
                        return 'lockedHotspotHidden flashHints=' + state.canvasLastDrawSummary.flashHintCount;
                    });
                }
            },
            {
                id: 'map-ui10',
                title: 'static avatar coverage matches visible slots and source metadata',
                run: function() {
                    var pages = MapPanelData.getPageOrder();
                    return bootMap(api, host, { defaultPageId: 'base' }).then(function() {
                        var flow = Promise.resolve();

                        pages.forEach(function(pageId) {
                            flow = flow.then(function() {
                                clickByHitTest(api, getPageTab(pageId), pageId + ' tab');
                                return api.waitFor(function() {
                                    var state = currentState();
                                    return state && state.activePageId === pageId && isCanvasCurrent(state) ? state : null;
                                }, 1500, 'switch to ' + pageId).then(function(state) {
                                    var visibleSlots = getVisibleStaticAvatarSlots(pageId, state.activeFilterId);
                                    var page = MapPanelData.getPage(pageId);
                                    // Phase 2: canvas drawAvatars 已删, staticAvatarCount 永远 = 0;
                                    // 头像计数读 state.avatarLayer.staticVisibleCount (DOM 层 syncState 结果)
                                    api.assertEqual(state.canvasLastDrawSummary.staticAvatarCount, 0, pageId + ' canvas static avatar count must be 0 after Phase 2 (DOM layer takes over)');
                                    api.assert(!!state.avatarLayer, pageId + ' avatarLayer debug exposed');
                                    api.assertEqual(state.avatarLayer.staticVisibleCount, visibleSlots.length, pageId + ' DOM static avatar count mismatch');
                                    if (typeof MapAvatarSourceData !== 'undefined' && MapAvatarSourceData && MapAvatarSourceData.getByAssetUrl) {
                                        visibleSlots.forEach(function(slot) {
                                            var sourceSlot = MapAvatarSourceData.getByAssetUrl(slot.assetUrl);
                                            var expectedRect;
                                            api.assert(!!sourceSlot, pageId + ' missing avatar source meta for ' + slot.id);
                                            api.assert(!!(sourceSlot && sourceSlot.size), pageId + ' avatar missing source schema for ' + slot.id);
                                            var ownerHotspotId = slot.hotspotId || sourceSlot.hotspotId;
                                            var ownerHotspot = MapPanelData.findHotspot(pageId, ownerHotspotId);
                                            api.assert(!!(ownerHotspot && ownerHotspot.rect), pageId + ' avatar owner hotspot missing for ' + slot.id);
                                            expectedRect = {
                                                x: ownerHotspot.rect.x + (slot.relX !== undefined ? Number(slot.relX) : sourceSlot.relX),
                                                y: ownerHotspot.rect.y + (slot.relY !== undefined ? Number(slot.relY) : sourceSlot.relY),
                                                w: slot.w !== undefined ? Number(slot.w) : sourceSlot.size.w,
                                                h: slot.h !== undefined ? Number(slot.h) : sourceSlot.size.h
                                            };
                                            api.assert(expectedRect.x >= 0 && expectedRect.x <= page.width, pageId + ' avatar left outside page for ' + slot.id);
                                            api.assert(expectedRect.y >= 0 && expectedRect.y <= page.height, pageId + ' avatar top outside page for ' + slot.id);
                                            api.assert(expectedRect.w > 0 && expectedRect.h > 0, pageId + ' avatar size invalid for ' + slot.id);
                                        });
                                    }
                                });
                            });
                        });

                        return flow.then(function() {
                            return 'pages=' + pages.join(',');
                        });
                    });
                }
            },
            {
                id: 'map-ui11',
                title: 'base hotspot rects stay aligned with assembled scene visuals',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'base' }).then(function() {
                        var page = MapPanelData.getPage('base');
                        var summary = [];

                        page.hotspots.forEach(function(hotspot) {
                            var unionRect = unionSceneVisualRect(page, hotspot.id);
                            api.assert(!!unionRect, 'base missing scene union for ' + hotspot.id);
                            api.assert(Math.abs(hotspot.rect.x - unionRect.x) < 0.05, 'base hotspot x drift for ' + hotspot.id);
                            api.assert(Math.abs(hotspot.rect.y - unionRect.y) < 0.05, 'base hotspot y drift for ' + hotspot.id);
                            api.assert(Math.abs(hotspot.rect.w - unionRect.w) < 0.05, 'base hotspot w drift for ' + hotspot.id);
                            api.assert(Math.abs(hotspot.rect.h - unionRect.h) < 0.05, 'base hotspot h drift for ' + hotspot.id);
                            summary.push(hotspot.id);
                        });

                        return 'hotspots=' + summary.length;
                    });
                }
            },
            {
                id: 'map-ui12',
                title: 'single Flash-style frame follows the dynamic roommate without a second badge',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'school', roommateGender: 'female' }).then(function() {
                        var page = MapPanelData.getPage('school');
                        var slot = null;
                        var dyn = page.dynamicAvatars || [];
                        for (var i = 0; i < dyn.length; i += 1) {
                            if (dyn[i].id === 'roommate') { slot = dyn[i]; break; }
                        }
                        api.assert(!!slot, 'school page missing roommate dynamic slot');

                        clickByHitTest(api, getFilterButton('all'), 'school all filter');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activeFilterId === 'all' && isCanvasCurrent(s) ? s : null;
                        }, 1500, 'switch to school all').then(function() {
                            var snapshot = host.buildSnapshot();
                            snapshot.markers = (snapshot.markers || []).concat([{
                                id: 'task_npc_室友',
                                kind: 'taskNpc',
                                npcName: '室友',
                                placementId: slot.placementId,
                                pageId: 'school',
                                hotspotId: 'school_dormitory',
                                point: { x: 130.3, y: 347.3 }
                            }]);
                            snapshot.defaultPageId = 'school';
                            MapPanel._debugApplySnapshot(snapshot);

                            return api.waitFor(function() {
                                var s = currentState();
                                return s && isCanvasCurrent(s) && s.canvasLastDrawSummary && s.canvasLastDrawSummary.taskRingCount > 0 ? s : null;
                            }, 1500, 'task ring appears').then(function(state) {
                                var hotspot = MapPanelData.findHotspot('school', slot.hotspotId);
                                api.assert(!!(hotspot && hotspot.rect), 'school_dormitory hotspot missing rect');
                                var slotX = hotspot.rect.x + slot.relX;
                                var slotY = hotspot.rect.y + slot.relY;
                                var expectedCx = slotX + slot.w / 2;
                                var expectedCy = slotY + slot.h / 2;
                                var expectedAvR = Math.max(slot.w, slot.h) / 2;
                                api.assert(state.canvasLastDrawSummary.taskRingCount === 1, 'canvas should render one task ring');
                                // 无头 harness 验证锚点 + 套头像半径: ring.point 必须命中室友头像中心,
                                // avatarRadius 必须 = 头像半径 (否则说明 npc-key 没匹配上, 回退到了 marker.point)
                                var ring = (state.taskRings || [])[0];
                                api.assert(!!ring, 'debug state should expose the task ring entry');
                                api.assert(Math.abs(ring.point.x - expectedCx) < 0.5,
                                    'ring anchor x should match roommate avatar center (got ' + ring.point.x.toFixed(2) + ', want ' + expectedCx.toFixed(2) + ')');
                                api.assert(Math.abs(ring.point.y - expectedCy) < 0.5,
                                    'ring anchor y should match roommate avatar center (got ' + ring.point.y.toFixed(2) + ', want ' + expectedCy.toFixed(2) + ')');
                                api.assert(Math.abs(ring.avatarRadius - expectedAvR) < 0.5,
                                    'ring should carry roommate avatar radius for encircle sizing (got ' + ring.avatarRadius.toFixed(2) + ', want ' + expectedAvR.toFixed(2) + ')');
                                // 层级: 任务环画布须在 content-fit (sceneVisual + avatar DOM 化) 之上,
                                // 否则被新 DOM 层全部遮盖; fg 仍是顶层反馈层.
                                var ringCanvas = document.getElementById('map-stage-canvas-ring');
                                var fitLayer = document.getElementById('map-stage-content-fit');
                                var fgCanvas = document.getElementById('map-stage-canvas-fg');
                                api.assert(!!ringCanvas, 'task ring canvas layer must exist');
                                var zRing = parseInt(window.getComputedStyle(ringCanvas).zIndex || '0', 10);
                                var zFit = parseInt(window.getComputedStyle(fitLayer).zIndex || '0', 10);
                                var zFg = parseInt(window.getComputedStyle(fgCanvas).zIndex || '0', 10);
                                api.assert(zRing > zFit, 'task ring layer must sit above content-fit (avatar/sceneVisual DOM) (ring z=' + zRing + ', content-fit z=' + zFit + ')');
                                api.assert(zFg > zRing, 'feedback layer must stay above task ring (fg z=' + zFg + ', ring z=' + zRing + ')');
                                api.assert(state.canvasLastDrawSummary.dynamicDpr <= 1.5, 'dynamic canvas DPR should be capped at 1.5');
                                // 从实际叠加画布分别检查四个角、头像内部和外扩区域。
                                var dpr = state.canvasLastDrawSummary.dynamicDpr;
                                var scale = state.stageScale * state.contentFitScale * dpr;
                                var cx = Math.round(state.contentFitOffsetX * dpr + expectedCx * scale);
                                var cy = Math.round(state.contentFitOffsetY * dpr + expectedCy * scale);
                                var size = Math.ceil((expectedAvR + 16) * scale);
                                var pixels = ringCanvas.getContext('2d').getImageData(cx - size, cy - size, size * 2, size * 2).data;
                                var corners = [0, 0, 0, 0], inside = 0, solidOutside = 0;
                                for (var y = -size; y < size; y++) for (var x = -size; x < size; x++) {
                                    var pos = ((y + size) * 2 * size + x + size) * 4;
                                    if (pixels[pos + 3] < 80) continue;
                                    var radius = Math.max(Math.abs(x), Math.abs(y)) / scale;
                                    if (radius < expectedAvR - 2) inside++;
                                    if (radius > expectedAvR + 6) solidOutside++;
                                    if (pixels[pos] > pixels[pos + 1]) corners[(x > 0 ? 1 : 0) + (y > 0 ? 2 : 0)]++;
                                }
                                api.assert(corners.every(function(n) { return n > 0; }), 'all four red corners must be present');
                                api.assertEqual(inside, 0, 'portrait interior must stay free of a check badge');
                                api.assertEqual(solidOutside, 0, 'wave must stay dimmer than the anchored frame');
                                return api.waitFor(function() {
                                    var s = currentState();
                                    var clear = s && s.canvasLastDrawSummary && s.canvasLastDrawSummary.dynamicClear;
                                    return clear && clear.ringClearMode === 'dirty' ? s : null;
                                }, 1500, 'task ring uses dirty-rect clear after first frame').then(function(s) {
                                    var clear = s.canvasLastDrawSummary.dynamicClear;
                                    return 'ringAnchor=' + expectedCx.toFixed(1) + '/' + expectedCy.toFixed(1) +
                                        ' cornerPixels=' + corners.join('/') +
                                        ' z(ring/fit/fg)=' + zRing + '/' + zFit + '/' + zFg +
                                        ' dynDpr=' + s.canvasLastDrawSummary.dynamicDpr +
                                        ' ringClear=' + clear.ringClearMode;
                                });
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui13',
                title: 'navigate dedup: double-clicking a hotspot only sends one navigate',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'base', failNavigate: true }).then(function() {
                        var btn = document.querySelector('.map-hotspot[data-hotspot-id="base_entrance"]');
                        api.assert(!!btn, 'base_entrance hotspot button missing');

                        var beforeCount = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                        var beforeRevision = (currentState() && currentState().canvasLastRevision) || 0;
                        btn.click();
                        btn.click();
                        btn.click();

                        var afterCount = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                        api.assert(afterCount - beforeCount === 1, 'expected exactly 1 navigate, got ' + (afterCount - beforeCount));
                        api.assert(btn.disabled === true, 'busy hotspot should be physically disabled');

                        host.setState({ failNavigate: false });
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.canvasLastRevision > beforeRevision ? s : null;
                        }, 1500, 'busy canvas redraw').then(function(state) {
                            return 'navigateCount=' + (afterCount - beforeCount) + ' canvasRevision=' + state.canvasLastRevision;
                        });
                    });
                }
            },
            {
                id: 'map-ui14',
                title: 'audio cue attributes routed for hotspots / tabs / filters / close',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'faction' }).then(function() {
                        var tab = document.querySelector('.map-page-tab[data-page-id="base"]');
                        api.assert(tab && tab.getAttribute('data-audio-cue') === 'select', 'page tab missing select cue');

                        var closeBtn = document.querySelector('.map-panel-close-btn');
                        api.assert(closeBtn && closeBtn.getAttribute('data-audio-cue') === 'back', 'close btn missing back cue');

                        var filter = document.querySelector('.map-filter-hotspot');
                        api.assert(filter && (filter.getAttribute('data-audio-cue') === 'select' || filter.getAttribute('data-audio-cue') === 'illegal'), 'filter btn missing cue');

                        return bootMap(api, host, { defaultPageId: 'base', disabledIds: ['base_lobby'] }).then(function() {
                            var enabledHs = document.querySelector('.map-hotspot[data-hotspot-id="base_entrance"]');
                            api.assert(enabledHs && enabledHs.getAttribute('data-audio-cue') === 'navigate', 'enabled hotspot should route navigate');

                            // v4 分开“隐藏”和“可见但不可进入”；此夹具只禁用导航，仍可点击查看原因。
                            var disabledHs = document.querySelector('.map-hotspot[data-hotspot-id="base_lobby"]');
                            api.assert(disabledHs && disabledHs.getAttribute('data-audio-cue') === 'illegal', 'visible locked hotspot should route illegal cue');

                            api.assert(!document.querySelector('.map-scene-chip'), 'scene chip strip removed; right rail owns filter/floor navigation now');
                            api.assert(!document.querySelector('.map-scene-strip'), 'scene chip strip container should not be in DOM');

                            // 单次触发断言: overlay click 代理 + 面板 playCue 不可同时响
                            var BA = window.BootstrapAudio;
                            api.assert(!!BA && typeof BA._resetCounts === 'function', 'harness BootstrapAudio counter stub required');
                            var beforeLockedClick = host.getMessages().filter(function(m) { return m.cmd === 'navigate'; }).length;
                            BA._resetCounts(); disabledHs.click();
                            api.assertEqual(BA._counts.Error || 0, 1, 'visible locked click should fire Error once');
                            api.assertEqual(host.getMessages().filter(function(m) { return m.cmd === 'navigate'; }).length, beforeLockedClick, 'visible locked click must not navigate');

                            // 1) 启用 hotspot click → 只响一次 Transition (面板 requestNavigate 已不再直接播 cue)
                            BA._resetCounts();
                            enabledHs.click();
                            api.assertEqual(BA._counts.Transition || 0, 1, 'enabled hotspot click should fire Transition exactly once');
                            api.assertEqual(BA._counts.Error || 0, 0, 'enabled hotspot click should not fire Error');

                            // 2) 关闭按钮 click → 只响一次 Cancel (finishClose 不再直播 cue)
                            BA._resetCounts();
                            document.querySelector('.map-panel-close-btn').click();
                            api.assertEqual(BA._counts.Cancel || 0, 1, 'close btn click should fire Cancel exactly once');

                            return 'cues=ok single-fire=ok spoiler-safe=ok';
                        });
                    });
                }
            },
            {
                id: 'map-ui15',
                title: 'filter rail lives outside stage frame and body has no overflow',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'base' }).then(function() {
                        var stage = document.getElementById('map-stage-frame');
                        var rail = document.getElementById('map-rail-shell');
                        var body = document.querySelector('.map-panel-body');
                        api.assert(!!stage && !!rail && !!body, 'stage / rail / body must exist');
                        api.assert(!stage.contains(rail), 'rail must not live inside stage frame');
                        api.assert(body.contains(rail) && body.contains(stage), 'rail & stage must both be body children');
                        // 过一个 rAF 让 layout 稳定
                        return new Promise(function(resolve) { requestAnimationFrame(function() { requestAnimationFrame(resolve); }); }).then(function() {
                            var overflowY = body.scrollHeight - body.clientHeight;
                            var overflowX = body.scrollWidth - body.clientWidth;
                            var shell = document.getElementById('map-stage-shell');
                            var inlineBg = shell ? (shell.style.backgroundImage || '') : '';
                            api.assert(overflowY <= 1, 'body should not overflow vertically (got ' + overflowY + 'px)');
                            api.assert(overflowX <= 1, 'body should not overflow horizontally (got ' + overflowX + 'px)');
                            api.assert(inlineBg.indexOf('page-') < 0, 'assembled map shell must not expose legacy page screenshot background');
                            var stageRect = stage.getBoundingClientRect();
                            var railRect = rail.getBoundingClientRect();
                            api.assert(railRect.left >= stageRect.right - 1, 'rail should sit to the right of stage (stage.right=' + stageRect.right.toFixed(1) + ', rail.left=' + railRect.left.toFixed(1) + ')');
                            return 'stage=' + Math.round(stageRect.width) + 'x' + Math.round(stageRect.height) + ' rail=' + Math.round(railRect.width) + 'x' + Math.round(railRect.height);
                        });
                    });
                }
            },
            {
                id: 'map-ui16',
                title: 'locked filter stays spoiler-safe: locked filter button not rendered',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'school', lockedGroups: ['schoolInside'] }).then(function() {
                        // 剧透防护: 锁定的 group-mapped filter 整个按钮不渲染 (#2)
                        var lockedBtn = getFilterButton('inside');
                        api.assert(!lockedBtn, 'locked filter button must not render (spoiler protection)');
                        // 解锁的 / meta filter 仍渲染, 且没有任何已渲染 filter 处于 locked 态
                        var visibleFilters = document.querySelectorAll('.map-filter-hotspot');
                        api.assert(visibleFilters.length > 0, 'unlocked filters should still render');
                        for (var i = 0; i < visibleFilters.length; i++) {
                            api.assert(!visibleFilters[i].classList.contains('is-locked'),
                                'no rendered filter should be in locked state: ' + visibleFilters[i].getAttribute('data-filter-id'));
                        }
                        return 'lockedFilterHidden visibleFilters=' + visibleFilters.length;
                    });
                }
            },
            {
                id: 'map-ui17',
                title: 'faction filter switch drives data-active-filter + canvas filter state',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'faction' }).then(function(state) {
                        var stage = document.getElementById('map-stage-frame');
                        api.assert(!!stage, 'stage frame must exist');
                        api.assertEqual(stage.getAttribute('data-page-id'), 'faction', 'stage data-page-id should be faction');
                        api.assertEqual(stage.getAttribute('data-active-filter'), state.activeFilterId, 'stage data-active-filter should match initial filter');
                        api.assert(state.renderer === 'canvas', 'map stage should use canvas renderer');

                        // 切换到 blackiron — 应改写 data-active-filter 并触发 canvas redraw
                        var beforeRevision = state.canvasLastRevision || 0;
                        clickByHitTest(api, getFilterButton('blackiron'), 'blackiron filter');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activeFilterId === 'blackiron' && s.canvasLastRevision > beforeRevision ? s : null;
                        }, 1500, 'switch to blackiron').then(function() {
                            var blackironState = currentState();
                            api.assertEqual(stage.getAttribute('data-active-filter'), 'blackiron', 'stage attr follows blackiron');
                            api.assertEqual(blackironState.canvasLastDrawSummary.filterId, 'blackiron', 'canvas filter summary follows blackiron');

                            // 再切回 warlord — 再次触发 canvas redraw
                            beforeRevision = blackironState.canvasLastRevision || 0;
                            clickByHitTest(api, getFilterButton('warlord'), 'warlord filter');
                            return api.waitFor(function() {
                                var s = currentState();
                                return s && s.activeFilterId === 'warlord' && s.canvasLastRevision > beforeRevision ? s : null;
                            }, 1500, 'switch to warlord').then(function() {
                                var warlordState = currentState();
                                api.assertEqual(stage.getAttribute('data-active-filter'), 'warlord', 'stage attr follows warlord');
                                api.assertEqual(warlordState.canvasLastDrawSummary.filterId, 'warlord', 'canvas filter summary follows warlord');
                                return 'activeFilter=warlord canvasRevision=' + warlordState.canvasLastRevision;
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui18',
                title: 'defense restricted filter toggles canvas anomaly state',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'defense' }).then(function() {
                        var initial = currentState();
                        api.assert(!initial.canvasLastDrawSummary.anomalyActive, 'anomaly must be inactive before restricted filter');

                        clickByHitTest(api, getFilterButton('restricted'), 'restricted filter');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activeFilterId === 'restricted' && isCanvasCurrent(s) ? s : null;
                        }, 1500, 'switch to restricted').then(function() {
                            var restrictedState = currentState();
                            api.assert(restrictedState.canvasLastDrawSummary.anomalyActive, 'canvas anomaly should activate when restricted filter selected');

                            // 切回 first_line — 异常层 deactivate
                            clickByHitTest(api, getFilterButton('first_line'), 'first_line filter');
                            return api.waitFor(function() {
                                var s = currentState();
                                return s && s.activeFilterId === 'first_line' && isCanvasCurrent(s) ? s : null;
                            }, 1500, 'switch to first_line').then(function() {
                                api.assert(!currentState().canvasLastDrawSummary.anomalyActive, 'canvas anomaly should deactivate when leaving restricted filter');
                                return 'anomaly toggle ok';
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui19',
                title: 'rail accordion: active non-meta filter expands scene sub-list, clicks nav via hotspot path',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'faction' }).then(function() {
                        // default filter is 'all' (meta) — 不应展开
                        api.assert(!document.querySelector('.map-rail-scene-list'), 'meta filter (all) must NOT render scene sub-list');

                        // 切到 warlord — 应展开 3 个子项 (warlord_base / warlord_tent / firing_range)
                        clickByHitTest(api, getFilterButton('warlord'), 'warlord filter');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activeFilterId === 'warlord' ? s : null;
                        }, 1500, 'switch to warlord').then(function() {
                            var list = document.querySelector('.map-rail-scene-list[data-filter-id="warlord"]');
                            api.assert(!!list, 'warlord filter should expand scene sub-list');
                            var items = list.querySelectorAll('.map-rail-scene-item');
                            api.assertEqual(items.length, 3, 'warlord has 3 hotspots → 3 sub-items');

                            // 验证 hotspotId + 文字 label 对齐数据
                            var firstItem = list.querySelector('.map-rail-scene-item[data-hotspot-id="warlord_base"]');
                            api.assert(!!firstItem, 'warlord_base sub-item must exist');
                            api.assert(firstItem.textContent.indexOf('军阀基地') >= 0, 'warlord_base label should be "军阀基地"');
                            api.assertEqual(firstItem.getAttribute('data-audio-cue'), 'navigate', 'enabled sub-item cue = navigate');

                            // 点击 sub-item = 触发 navigate (复用 requestNavigate 路径) 且 busy 时物理 disabled
                            host.setState({ failNavigate: true });
                            var beforeNavCount = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                            firstItem.click();
                            api.assert(firstItem.classList.contains('is-busy'), 'sub-item should enter busy state immediately after click');
                            api.assertEqual(firstItem.disabled, true, 'sub-item should be physically disabled while busy');
                            var afterNavCount = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                            api.assertEqual(afterNavCount - beforeNavCount, 1, 'sub-item click should emit exactly 1 navigate');
                            var lastMsg = host.getMessages()[host.getMessages().length - 1];
                            api.assertEqual(lastMsg.targetId, 'warlord_base', 'navigate targetId should match sub-item hotspot');
                            return api.waitFor(function() {
                                return !firstItem.disabled;
                            }, 1500, 'sub-item busy reset').then(function() {
                                host.setState({ failNavigate: false });
                                clickByHitTest(api, getFilterButton('rock'), 'rock filter');

                                // 切到 rock — 子列表应重建为 rock 的 2 个场景
                                clickByHitTest(api, getFilterButton('rock'), 'rock filter');
                                return api.waitFor(function() {
                                    var s = currentState();
                                    return s && s.activeFilterId === 'rock' ? s : null;
                                }, 1500, 'switch to rock').then(function() {
                                    api.assert(!document.querySelector('.map-rail-scene-list[data-filter-id="warlord"]'), 'warlord sub-list should collapse when leaving warlord');
                                    var rockList = document.querySelector('.map-rail-scene-list[data-filter-id="rock"]');
                                    api.assert(!!rockList, 'rock filter should expand its sub-list');
                                    api.assertEqual(rockList.querySelectorAll('.map-rail-scene-item').length, 2, 'rock has 2 hotspots → 2 sub-items');

                                    // 切到 all (meta) — 子列表应完全消失
                                    clickByHitTest(api, getFilterButton('all'), 'all filter');
                                    return api.waitFor(function() {
                                        var s = currentState();
                                        return s && s.activeFilterId === 'all' ? s : null;
                                    }, 1500, 'switch to all').then(function() {
                                        api.assert(!document.querySelector('.map-rail-scene-list'), 'meta filter (all) must NOT render sub-list');
                                        return 'subList expand/collapse ok busy=ok';
                                    });
                                });
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui20',
                title: 'rail sub-item: disabled hotspot click pushes locked reason toast, no navigate',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'base', disabledIds: ['armory'] }).then(function() {
                        // 切到 basement1 filter — armory 在其中但 disabled
                        clickByHitTest(api, getFilterButton('basement1'), 'basement1 filter');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activeFilterId === 'basement1' ? s : null;
                        }, 1500, 'switch to basement1').then(function() {
                            var disabledItem = document.querySelector('.map-rail-scene-item[data-hotspot-id="armory"]');
                            api.assert(!!disabledItem, 'armory sub-item must exist');
                            api.assert(disabledItem.classList.contains('is-disabled'), 'armory sub-item should render disabled');
                            api.assertEqual(disabledItem.getAttribute('data-audio-cue'), 'illegal', 'disabled sub-item cue = illegal');

                            var toastBefore = (window.Toast && window.Toast.messages || []).length;
                            var beforeNavCount = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                            disabledItem.click();
                            var afterNavCount = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                            api.assertEqual(afterNavCount - beforeNavCount, 0, 'disabled sub-item click must NOT emit navigate');
                            api.assert((window.Toast && window.Toast.messages || []).length > toastBefore, 'disabled sub-item click should push locked reason toast');
                            return 'disabled sub-item click blocked';
                        });
                    });
                }
            },
            {
                id: 'map-ui21',
                title: 'all filter cameras satisfy their experience profile without losing stage containment',
                run: function() {
                    var targets = {
                        focus: { minX: 0.56, maxX: 0.88, minY: 0.50, maxY: 0.84 },
                        horizontal: { minX: 0.84, maxX: 0.93, minY: 0.30, maxY: 0.56 },
                        vertical: { minX: 0.40, maxX: 0.66, minY: 0.72, maxY: 0.91 },
                        overview: { minX: 0.72, maxX: 0.93, minY: 0.72, maxY: 0.93 },
                        dense: { minX: 0.78, maxX: 0.93, minY: 0.78, maxY: 0.93 }
                    };
                    var tolerance = 0.035;
                    var probes = [
                        { pageId: 'base', filterId: 'roof', presetId: 'base:roof', profile: 'focus' },
                        { pageId: 'base', filterId: 'first_floor', presetId: 'base:*', profile: 'horizontal' },
                        { pageId: 'base', filterId: 'basement1', presetId: 'base:basement1', profile: 'focus' },
                        { pageId: 'base', filterId: 'basement2', presetId: 'base:*', profile: 'horizontal' },
                        { pageId: 'base', filterId: 'water', presetId: 'base:water', profile: 'focus' },
                        { pageId: 'base', filterId: 'all', presetId: 'base:*', profile: 'overview' },
                        { pageId: 'base', filterId: 'hierarchy', presetId: 'base:*', profile: 'overview' },
                        { pageId: 'faction', filterId: 'warlord', presetId: 'faction:warlord', profile: 'vertical' },
                        { pageId: 'faction', filterId: 'rock', presetId: 'faction:rock', profile: 'vertical' },
                        { pageId: 'faction', filterId: 'blackiron', presetId: 'faction:blackiron', profile: 'vertical' },
                        { pageId: 'faction', filterId: 'fallen', presetId: 'faction:*', profile: 'horizontal' },
                        { pageId: 'faction', filterId: 'all', presetId: 'faction:*', profile: 'overview' },
                        { pageId: 'defense', filterId: 'first_line', presetId: 'defense:first_line', profile: 'horizontal' },
                        { pageId: 'defense', filterId: 'restricted', presetId: 'defense:*', profile: 'overview' },
                        { pageId: 'defense', filterId: 'all', presetId: 'defense:*', profile: 'overview' },
                        { pageId: 'school', filterId: 'inside', presetId: 'school:*', profile: 'dense' },
                        { pageId: 'school', filterId: 'outside', presetId: 'school:outside', profile: 'focus' },
                        { pageId: 'school', filterId: 'all', presetId: 'school:*', profile: 'overview' },
                        { pageId: 'research', filterId: 'research', presetId: 'research:research', profile: 'focus' },
                        { pageId: 'research', filterId: 'all', presetId: 'research:all', profile: 'focus' }
                    ];
                    var details = [];

                    function activateProbe(probe) {
                        var state = currentState();
                        var flow = Promise.resolve();
                        function matchesProbe(candidate) {
                            return candidate &&
                                candidate.activePageId === probe.pageId &&
                                candidate.activeFilterId === probe.filterId &&
                                candidate.activeFitPresetId === probe.presetId;
                        }

                        if (!state || state.activePageId !== probe.pageId) {
                            flow = flow.then(function() {
                                var tab = getPageTab(probe.pageId);
                                api.assert(!!tab, probe.pageId + ' tab missing');
                                tab.click();
                                return api.waitFor(function() {
                                    var switched = currentState();
                                    return switched && switched.activePageId === probe.pageId ? switched : null;
                                }, 1500, 'switch to ' + probe.pageId);
                            });
                        }

                        return flow.then(function() {
                            if (matchesProbe(currentState())) {
                                return currentState();
                            }
                            var filterButton = getFilterButton(probe.filterId);
                            api.assert(!!filterButton, probe.filterId + ' filter missing');
                            filterButton.click();
                            if (window.MapPanel && typeof MapPanel._debugSyncLayout === 'function') {
                                MapPanel._debugSyncLayout('qa_filter_fit_probe');
                            }
                            return api.waitFor(function() {
                                var switched = currentState();
                                return matchesProbe(switched) ? switched : null;
                            }, 1500, 'switch to ' + probe.pageId + '/' + probe.filterId);
                        });
                    }

                    return bootMap(api, host, { defaultPageId: 'base', currentHotspotId: '' }).then(function() {
                        var flow = Promise.resolve();
                        probes.forEach(function(probe) {
                            flow = flow.then(function() {
                                return activateProbe(probe).then(function(state) {
                                    var shellRect = document.getElementById('map-stage-shell').getBoundingClientRect();
                                    var stageRect = document.getElementById('map-stage-frame').getBoundingClientRect();
                                    var target = targets[probe.profile];
                                    var experience = MapFitPresets.resolveExperience(probe.pageId, probe.filterId);
                                    var requestedPreset = MapFitPresets.resolve(probe.pageId, probe.filterId);
                                    var clarityLimited = state.contentFitPreset &&
                                        state.contentFitPreset.maxScale < requestedPreset.maxScale - 0.001;
                                    api.assertEqual(state.activeFitPresetId, probe.presetId, probe.pageId + '/' + probe.filterId + ' preset mismatch');
                                    api.assertEqual(experience.id, probe.profile, probe.pageId + '/' + probe.filterId + ' experience profile mismatch');
                                    api.assert(state.contentCoverageX >= target.minX - tolerance || clarityLimited,
                                        probe.pageId + '/' + probe.filterId + ' horizontal coverage too low without clarity debt');
                                    api.assert(state.contentCoverageX <= target.maxX + tolerance, probe.pageId + '/' + probe.filterId + ' horizontal coverage too high');
                                    api.assert(state.contentCoverageY >= target.minY - tolerance || clarityLimited,
                                        probe.pageId + '/' + probe.filterId + ' vertical coverage too low without clarity debt');
                                    api.assert(state.contentCoverageY <= target.maxY + tolerance, probe.pageId + '/' + probe.filterId + ' vertical coverage too high');
                                    api.assert(stageRect.left >= shellRect.left - 1, probe.pageId + '/' + probe.filterId + ' stage should stay inside shell (left)');
                                    api.assert(stageRect.right <= shellRect.right + 1, probe.pageId + '/' + probe.filterId + ' stage should stay inside shell (right)');
                                    api.assert(stageRect.top >= shellRect.top - 1, probe.pageId + '/' + probe.filterId + ' stage should stay inside shell (top)');
                                    api.assert(stageRect.bottom <= shellRect.bottom + 1, probe.pageId + '/' + probe.filterId + ' stage should stay inside shell (bottom)');
                                    api.assert(!!state.contentFitPreset, probe.pageId + '/' + probe.filterId + ' should expose contentFitPreset debug info');
                                    details.push(
                                        probe.pageId + '/' + probe.filterId +
                                        '=' + probe.profile + '/' + state.activeFitPresetId +
                                        ' ' + state.contentCoverageX.toFixed(2) + '/' + state.contentCoverageY.toFixed(2) +
                                        (clarityLimited ? ' debt=asset' : '') +
                                        ' pad=' + state.contentFitPadX.toFixed(2) + '/' + state.contentFitPadY.toFixed(2)
                                    );
                                });
                            });
                        });

                        return flow.then(function() {
                            return details.join(' | ');
                        });
                    });
                }
            },
            {
                id: 'map-ui22',
                title: 'school avatar ownership stays aligned with intended scene buckets',
                run: function() {
                    var expectedOwnership = {
                        pe_teacher_avatar: 'university_interior',
                        fengyouquan_avatar: 'kendo_club',
                        vanshuther_avatar: 'workshop'
                    };
                    var reviewOnly = {
                        science_prof_avatar: true,
                        arts_teacher_avatar: true
                    };

                    return bootMap(api, host, { defaultPageId: 'school' }).then(function() {
                        var audit = buildStaticAvatarOwnershipAudit('school');
                        var lookup = {};
                        var clearMismatches;
                        var reviewCandidates;
                        var id;

                        audit.forEach(function(item) {
                            lookup[item.avatarId] = item;
                        });

                        for (id in expectedOwnership) {
                            var slot = lookup[id];
                            api.assert(!!slot, 'school ownership audit missing ' + id);
                            api.assertEqual(slot.assignedHotspotId, expectedOwnership[id], id + ' hotspot ownership mismatch');
                            api.assert(slot.assignedContains, id + ' center should stay inside assigned scene bucket');
                        }
                        // Phase 2: canvas avatar 绘制路径已删; school 静态头像计数读 DOM avatarLayer
                        api.assert(currentState().avatarLayer && currentState().avatarLayer.staticVisibleCount > 0, 'school DOM avatar layer should expose static avatars');

                        clearMismatches = audit.filter(function(item) {
                            return item.clearMismatchHotspotId && !reviewOnly[item.avatarId];
                        });
                        api.assert(clearMismatches.length === 0, 'unexpected clear school avatar ownership mismatch: ' + clearMismatches.map(function(item) {
                            return item.avatarId + '->' + item.clearMismatchHotspotId;
                        }).join(','));

                        reviewCandidates = audit.filter(function(item) {
                            return item.clearMismatchHotspotId || item.ambiguousMismatchHotspotId;
                        }).map(function(item) {
                            return item.avatarId + '=' + item.assignedHotspotId + '->' + (item.clearMismatchHotspotId || item.ambiguousMismatchHotspotId);
                        });

                        return 'fixed=' + Object.keys(expectedOwnership).map(function(avatarId) {
                            return avatarId + '->' + lookup[avatarId].assignedHotspotId;
                        }).join(',') +
                            (reviewCandidates.length ? ' review=' + reviewCandidates.join(',') : '');
                    });
                }
            },
            {
                id: 'map-ui23',
                title: 'hotspot corner labels stay attached under content-fit and above avatar chrome',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'defense' }).then(function() {
                        clickByHitTest(api, getFilterButton('first_line'), 'first_line filter');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activeFilterId === 'first_line' ? state : null;
                        }, 1500, 'switch to first_line').then(function() {
                            var hotspotBtn = document.querySelector('.map-hotspot[data-hotspot-id="first_defense"]');
                            var overlayLabel;
                            var overlayStyle;
                            var labelLayer = document.getElementById('map-hotspot-label-layer');
                            var hotspotRect;
                            var labelRect;
                            api.assert(!!hotspotBtn, 'first_defense hotspot missing');
                            api.assert(!hotspotBtn.querySelector('.map-hotspot-label'), 'hotspot label should no longer live inside hotspot button');

                            // Phase 1A 后鼠标命中改由 .map-hotspot-hitcapture 像素级接管,
                            // hotspot button 已 pointer-events:none + 移除 mouseenter listener.
                            // 用 focus() 走键盘等价路径触发 hover (attachHotspotHandler 仍绑 focus → setHotspotHover).
                            hotspotBtn.focus();

                            overlayLabel = getHotspotOverlayLabel('first_defense');
                            api.assert(!!overlayLabel, 'first_defense overlay label missing');
                            overlayStyle = window.getComputedStyle(overlayLabel);
                            hotspotRect = hotspotBtn.getBoundingClientRect();
                            labelRect = overlayLabel.getBoundingClientRect();
                            api.assert(!!labelLayer && labelLayer.contains(overlayLabel), 'overlay label should render inside content-fit label layer');
                            api.assert(parseInt(window.getComputedStyle(labelLayer).zIndex || '0', 10) > 0, 'label layer should stay above canvas stage');
                            api.assert(overlayLabel.classList.contains('is-hover'), 'overlay label should track hotspot hover state');
                            api.assert(parseFloat(overlayStyle.opacity || '0') > 0.9, 'overlay label should be visible on hover');
                            api.assert(labelRect.left >= hotspotRect.left - 6, 'overlay label should not drift left of hotspot');
                            api.assert(labelRect.left <= hotspotRect.right + 6, 'overlay label should stay horizontally attached to hotspot');
                            api.assert(labelRect.bottom >= hotspotRect.top - 6, 'overlay label anchor should stay inside hotspot vertical band');
                            api.assert(labelRect.bottom <= hotspotRect.bottom + 6, 'overlay label should not drift below hotspot');
                            // label 高度约束: 不得占 hotspot 高度的一半以上, 否则矮 hotspot 会被 label 盖住上半; 给 2px 容差防 subpixel rounding
                            api.assert(labelRect.height <= (hotspotRect.height * 0.5) + 2,
                                'overlay label height (' + Math.round(labelRect.height) + 'px) should not exceed 50% of hotspot height (' + Math.round(hotspotRect.height) + 'px)');
                            return 'label=' + overlayLabel.textContent +
                                ' z=' + window.getComputedStyle(labelLayer).zIndex +
                                ' anchor=' + Math.round(labelRect.left - hotspotRect.left) + ',' + Math.round(labelRect.bottom - hotspotRect.top) +
                                ' lh/hh=' + Math.round(labelRect.height) + '/' + Math.round(hotspotRect.height);
                        });
                    });
                }
            },
            {
                id: 'map-ui24',
                title: 'stage-select shortcut opens matching stage frame without replacing hotspot navigation',
                run: function() {
                    return bootMap(api, host, { defaultPageId: 'faction', currentHotspotId: 'rock_park' }).then(function() {
                        clickByHitTest(api, getFilterButton('rock'), 'rock filter');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activeFilterId === 'rock' ? state : null;
                        }, 1500, 'switch to rock').then(function(state) {
                            api.assert(state.stageSelectHotspotIds.indexOf('rock_park') >= 0, 'rock_park should expose stage-select shortcut');
                            api.assert(state.stageSelectHotspotIds.indexOf('rock_rehearsal') < 0, 'rock_rehearsal should not expose stage-select shortcut');

                            var action = document.querySelector('.map-rail-stage-select-btn[data-hotspot-id="rock_park"]');
                            var missingAction = document.querySelector('.map-rail-stage-select-btn[data-hotspot-id="rock_rehearsal"]');
                            api.assert(!!action, 'rock_park stage-select action missing');
                            api.assert(!missingAction, 'rock_rehearsal should not render stage-select action');

                            var beforeNavCount = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                            var beforeOpenCount = host.getMessages().filter(function(m) { return m && m.cmd === 'open_stage_select'; }).length;
                            clickByHitTest(api, action, 'rock_park stage-select action');
                            var afterNavCount = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                            var openMessages = host.getMessages().filter(function(m) { return m && m.cmd === 'open_stage_select'; });
                            api.assertEqual(afterNavCount - beforeNavCount, 0, 'stage-select action must not emit navigate');
                            api.assertEqual(openMessages.length - beforeOpenCount, 1, 'stage-select action should emit one open_stage_select');
                            var msg = openMessages[openMessages.length - 1];
                            api.assertEqual(msg.targetId, 'rock_park', 'open_stage_select targetId');
                            api.assertEqual(msg.frameLabel, '基地车库', 'rock_park opens garage stage-select frame');
                            api.assertEqual(msg.returnFrameLabel, '地图-摇滚公园', 'return frame follows current map hotspot scene');
                            return api.waitFor(function() {
                                var s = currentState();
                                return s && !s.stageSelectBusyHotspotId ? s : null;
                            }, 1500, 'stage-select shortcut busy reset').then(function() {
                                return 'open_stage_select=' + msg.targetId + '->' + msg.frameLabel;
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui24-test-catalog-isolation',
                title: 'cold map hotspot cache always consumes production stage-select catalog',
                run: function() {
                    var restore = function() {
                        if (window.StageSelectData && StageSelectData.activateCatalog) {
                            StageSelectData.activateCatalog(StageSelectData.DEFAULT_CATALOG_ID);
                        }
                        if (window.MapPanel && MapPanel._debugResetStageSelectHotspotIndex) {
                            MapPanel._debugResetStageSelectHotspotIndex();
                        }
                    };
                    StageSelectData.activateCatalog(StageSelectData.WARLORD_TEST_CATALOG_ID);
                    MapPanel._debugResetStageSelectHotspotIndex();
                    var probe = bootMap(api, host, {
                        defaultPageId: 'faction',
                        currentHotspotId: 'rock_park'
                    }).then(function() {
                        clickByHitTest(api, getFilterButton('rock'), 'rock filter under test catalog');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activeFilterId === 'rock' ? state : null;
                        }, 1500, 'production hotspot cache under test catalog');
                    }).then(function(state) {
                        api.assertEqual(StageSelectData.getActiveCatalogId(), StageSelectData.WARLORD_TEST_CATALOG_ID,
                            'probe keeps test catalog active while map resolves hotspots');
                        api.assert(state.stageSelectHotspotIds.indexOf('rock_park') >= 0,
                            'production rock_park shortcut survives cold cache build');
                        api.assert(state.stageSelectHotspotIds.indexOf('rock_rehearsal') < 0,
                            'non-stage rock rehearsal remains excluded');
                        var action = document.querySelector('.map-rail-stage-select-btn[data-hotspot-id="rock_park"]');
                        api.assert(!!action, 'production stage-select shortcut remains rendered');
                        api.assertEqual(action.getAttribute('data-stage-select-frame'), '基地车库',
                            'hotspot cache contains production frame, never virtual test frame');
                        return 'test catalog ignored; production hotspot cache intact';
                    });
                    return probe.then(function(result) {
                        restore();
                        return result;
                    }, function(error) {
                        restore();
                        throw error;
                    });
                }
            },
            {
                id: 'map-return',
                title: 'combat rescue confirms closure, preserves retry, and reconciles lost replies without repeating retreat',
                run: function() {
                    function boot(mode, behavior) {
                        return bootMap(api, host, {navigationLocked:true, navigationLockReason:'stage_run_active',
                            returnBehavior:behavior || 'success', returnBase:{available:true,mode:mode,token:'map-return-1',acceptedToken:''}});
                    }
                    var before, closeBefore;
                    return boot('retreat', 'hold').then(function() {
                        var button = document.querySelector('#map-return-base');
                        api.assertEqual(button.textContent, '撤退并返回', 'alive combat names the retreat');
                        api.assert(getComputedStyle(button).backgroundColor !== 'rgba(0, 0, 0, 0)', 'map rescue resolves a global theme background outside workbench-shell');
                        api.assert((document.querySelector('#map-navigation-lock-text').textContent || '').indexOf('不获得') >= 0, 'consequence is visible before clicking');
                        before = host.getMessages().filter(function(m) { return m.cmd === 'return_base'; }).length;
                        closeBefore = host.closeCount;
                        button.focus();
                        api.assert(document.activeElement === button, 'rescue supports keyboard focus');
                        clickByHitTest(api, button, 'retreat button'); button.click();
                        host.dispatch({type:'panel_esc', reason:'escape'});
                        api.assert(Panels.isOpen(), 'map stays open until the return result arrives');
                        api.assertEqual(host.closeCount, closeBefore, 'pending return does not close Host');
                        api.assertEqual(host.getMessages().filter(function(m) { return m.cmd === 'return_base'; }).length - before, 1, 'double click sends one return');
                        return boot('victory', 'reject');
                    }).then(function() {
                        api.assertEqual(document.querySelector('#map-return-base').textContent, '返回并结算', 'victory keeps earned rewards');
                        document.querySelector('#map-return-base').click();
                        return api.waitFor(function() { return !document.querySelector('#map-return-base').disabled; }, 1500, 'rejected return');
                    }).then(function() {
                        api.assert(Panels.isOpen(), 'failed save or settlement leaves map open');
                        api.assert(!document.querySelector('#map-return-base').hidden, 'failure keeps retry available');
                        return boot('retreat', 'lost_success');
                    }).then(function() {
                        before = host.getMessages().filter(function(m) { return m.cmd === 'return_base'; }).length;
                        document.querySelector('#map-return-base').click();
                        return api.waitFor(function() { return !Panels.isOpen(); }, 2000, 'lost reply reconciliation');
                    }).then(function() {
                        api.assertEqual(host.getMessages().filter(function(m) { return m.cmd === 'return_base'; }).length - before, 1, 'lost success is queried, never replayed');
                        return bootMap(api, host, {navigationLocked:true, navigationLockReason:'pending_stage_settlement',
                            returnBase:{available:false,mode:'settlement_pending',token:'map-return-3',acceptedToken:''}});
                    }).then(function() {
                        api.assert(document.querySelector('#map-return-base').hidden, 'pending rewards do not expose another escape');
                        var lockText = document.querySelector('#map-navigation-lock-text').textContent || '';
                        api.assert(lockText.indexOf('尚未完成') >= 0 && lockText.indexOf('已保留') < 0,
                            'legacy pending payload does not claim an unconfirmed stash commit');
                        api.assert(lockText.indexOf('待领奖励') < 0,
                            'pending state never implies claimable rewards remain');
                        return [
                            ['save_unknown', '尚未确认'], ['save_failed', '保存失败'],
                            ['restore_failed', '未能恢复'], ['claimable', '继续结算']
                        ].reduce(function(chain, row) {
                            return chain.then(function() {
                                return bootMap(api, host, {navigationLocked:true,
                                    navigationLockReason:'pending_stage_settlement',
                                    returnBase:{available:false, mode:'settlement_pending',
                                        token:'map-detail-' + row[0], acceptedToken:'', settlementDetail:row[0]}});
                            }).then(function() {
                                var detailText = document.querySelector('#map-navigation-lock-text').textContent || '';
                                api.assert(detailText.indexOf(row[1]) >= 0 && detailText.indexOf('已保留') < 0,
                                    'pending detail is truthful: ' + row[0]);
                            });
                        }, Promise.resolve());
                    });
                }
            },
            {
                id: 'map-return-stale-read',
                title: 'an older snapshot cannot unlock a pending return',
                run: function() {
                    var originalDispatch = host.dispatch, held;
                    return bootMap(api, host, {navigationLocked:true, navigationLockReason:'stage_run_active', returnBehavior:'hold',
                        returnBase:{available:true,mode:'retreat',token:'map-return-1',acceptedToken:''}}).then(function() {
                        host.dispatch = function(data) {
                            if (data.cmd === 'refresh') held = data;
                            else originalDispatch.call(host, data);
                        };
                        MapPanel._debugRequestSnapshot('refresh');
                        return api.waitFor(function() { return held; }, 1500, 'held prior read');
                    }).then(function() {
                        var before = host.getMessages().filter(function(m) { return m.cmd === 'return_base'; }).length;
                        document.querySelector('#map-return-base').click();
                        originalDispatch.call(host, held);
                        api.assert(document.querySelector('#map-return-base').disabled, 'prior read cannot re-enable retreat');
                        document.querySelector('#map-return-base').click();
                        api.assertEqual(host.getMessages().filter(function(m) { return m.cmd === 'return_base'; }).length - before, 1, 'prior read cannot admit a second write');
                        host.dispatch = originalDispatch;
                        return 'older snapshot stays read-only while return is pending';
                    }, function(error) { host.dispatch = originalDispatch; throw error; });
                }
            },
            {
                id: 'map-ui24a',
                title: 'stage lifecycle lock stays readable and blocks map plus stage-select sends with feedback',
                run: function() {
                    return bootMap(api, host, {
                        defaultPageId: 'faction',
                        currentHotspotId: 'rock_park',
                        navigationLocked: true,
                        navigationLockReason: 'stage_run_active'
                    }).then(function() {
                        clickByHitTest(api, getFilterButton('rock'), 'rock filter');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activeFilterId === 'rock' ? state : null;
                        }, 1500, 'switch to locked rock').then(function(state) {
                            var notice = document.querySelector('.map-navigation-lock-notice');
                            var navItem = document.querySelector('.map-rail-scene-item[data-hotspot-id="rock_rehearsal"]');
                            var stageAction = document.querySelector('.map-rail-stage-select-btn[data-hotspot-id="rock_park"]');
                            api.assert(state.navigationLocked === true, 'debug state exposes lifecycle lock');
                            api.assertEqual(state.navigationLockReason, 'stage_run_active', 'debug state keeps lock reason');
                            api.assert(!!notice && !notice.hidden, 'lifecycle lock notice is visibly rendered');
                            api.assert((notice.textContent || '').indexOf('返回基地') >= 0, 'notice explains the recovery action');
                            api.assert(!!navItem, 'locked navigation item remains present for feedback');
                            api.assert(!!stageAction, 'locked stage-select action remains present for feedback');
                            api.assertEqual(navItem.getAttribute('aria-disabled'), 'true', 'navigation item exposes aria-disabled');
                            api.assertEqual(stageAction.getAttribute('aria-disabled'), 'true', 'stage-select action exposes aria-disabled');

                            var beforeNav = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                            var beforeOpen = host.getMessages().filter(function(m) { return m && m.cmd === 'open_stage_select'; }).length;
                            var beforeToast = (window.Toast && window.Toast.messages || []).length;
                            navItem.click();
                            stageAction.click();
                            var afterNav = host.getMessages().filter(function(m) { return m && m.cmd === 'navigate'; }).length;
                            var afterOpen = host.getMessages().filter(function(m) { return m && m.cmd === 'open_stage_select'; }).length;
                            var afterToast = (window.Toast && window.Toast.messages || []).length;
                            api.assertEqual(afterNav - beforeNav, 0, 'lifecycle lock emits zero navigate requests');
                            api.assertEqual(afterOpen - beforeOpen, 0, 'lifecycle lock emits zero open_stage_select requests');
                            api.assert(afterToast - beforeToast >= 2, 'both blocked actions provide an explicit toast');
                            return 'lock notice + two blocked action toasts, zero business sends';
                        });
                    });
                }
            },
            {
                id: 'map-ui25',
                title: 'host-driven close stops the canvas RAF loop (no hidden-canvas leak)',
                run: function() {
                    function delay(ms) {
                        return new Promise(function(resolve) { setTimeout(resolve, ms); });
                    }
                    // 开图带 currentHotspot → 必有 currentLocation marker, fg 动画循环处于运行态
                    return bootMap(api, host, { defaultPageId: 'faction', currentHotspotId: 'firing_range' }).then(function() {
                        return waitForCanvasCurrent(api, 'pre-close canvas current');
                    }).then(function() {
                        var before = currentState() || {};
                        api.assert(before.canvasReady, 'canvas renderer should be ready before close');
                        api.assert(before.canvasStopped === false, 'renderer should be running before close');
                        var openFrames = before.canvasFrameCount || 0;
                        // 确认 RAF 循环确实在推进 (有 marker → needsAnimation true)
                        return delay(260).then(function() {
                            api.assert((currentState() || {}).canvasFrameCount > openFrames, 'RAF loop should advance while panel open');
                            // host 驱动关闭: 不点关闭按钮, 直接 Panels.close()
                            // (模拟 panel_cmd close / 切面板 / 选关交接 — 不走 finishClose)
                            api.assert(!!(window.Panels && window.Panels.close), 'Panels.close must be available');
                            window.Panels.close();
                            var container = document.getElementById('panel-container');
                            if (container) container.style.display = 'none';
                            // 等 onClose 异步兑现 + 循环排空
                            return delay(140).then(function() {
                                var atClose = currentState() || {};
                                api.assert(atClose.canvasStopped === true, 'renderer must be stopped after host-driven close');
                                var closeFrames = atClose.canvasFrameCount || 0;
                                // 修复前: 隐藏画布上 RAF 持续推进; 修复后: 应冻结
                                return delay(420).then(function() {
                                    var settled = currentState() || {};
                                    if (container) container.style.display = '';
                                    var leaked = (settled.canvasFrameCount || 0) - closeFrames;
                                    api.assert(leaked === 0, 'RAF loop must not advance after close (leaked ' + leaked + ' frames)');
                                    return 'stopped=' + settled.canvasStopped + ' framesLeakedAfterClose=' + leaked;
                                });
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui26',
                title: 'task badges aggregate scene → filter → page tab (unlocked hotspots only)',
                run: function() {
                    // base 永远解锁，所以 base_lobby + merc_bar 红点必现；
                    // faction warlord 组解锁 → firing_range 红点也现，filter 计数 1，page tab 计数 1。
                    // base page tab 应聚合两个 hotspot 计数 = 2。
                    return bootMap(api, host, {
                        defaultPageId: 'base',
                        taskNpcHotspots: ['base_lobby', 'merc_bar', 'firing_range']
                    }).then(function() {
                        var state = currentState();
                        api.assert(!!state && state.taskBadge, 'taskBadge must be exposed in debug state');

                        // 末端 hotspot 级
                        api.assert(state.taskBadge.byHotspot['base_lobby'] === true, 'base_lobby should be marked');
                        api.assert(state.taskBadge.byHotspot['merc_bar'] === true, 'merc_bar should be marked');
                        api.assert(state.taskBadge.byHotspot['firing_range'] === true, 'firing_range should be marked');

                        // page tab 聚合
                        api.assertEqual(state.taskBadge.byPage['base'], 2, 'base page should aggregate 2 quest hotspots');
                        api.assertEqual(state.taskBadge.byPage['faction'], 1, 'faction page should aggregate 1 quest hotspot');

                        // DOM 验证：base 当前激活页 → scene item 末端 dot 可见
                        var baseTabBadge = document.querySelector('.map-page-tab[data-page-id="base"] .map-page-tab-badge');
                        api.assert(!!baseTabBadge && baseTabBadge.textContent === '2', 'base tab badge should show "2"');
                        api.assert(baseTabBadge.offsetParent !== null, 'base tab badge should be visible');

                        var factionTabBadge = document.querySelector('.map-page-tab[data-page-id="faction"] .map-page-tab-badge');
                        api.assert(!!factionTabBadge && factionTabBadge.textContent === '1', 'faction tab badge should show "1"');

                        // base 没有 taskNpc 的 page（defense / school）— badge 应该隐藏
                        var defenseTabBadge = document.querySelector('.map-page-tab[data-page-id="defense"] .map-page-tab-badge');
                        api.assert(defenseTabBadge && defenseTabBadge.offsetParent === null, 'defense tab badge should be hidden');

                        // filter 聚合 + scene item 末端红点：切到包含 base_lobby 的非 meta filter，确保红点不是只停在 page tab。
                        var basePage = MapPanelData.getPage('base');
                        var lobbyFilter = (basePage.filters || []).filter(function(filter) {
                            return filter.id !== 'all' && filter.id !== 'hierarchy' && (filter.hotspotIds || []).indexOf('base_lobby') >= 0;
                        })[0];
                        api.assert(!!lobbyFilter, 'base_lobby non-meta filter should exist');
                        var lobbyFilterBtn = getFilterButton(lobbyFilter.id);
                        api.assert(!!lobbyFilterBtn, 'base_lobby filter button should render');
                        api.assert(lobbyFilterBtn.classList.contains('has-quest'), 'base_lobby filter should have has-quest class');
                        api.assert(!!lobbyFilterBtn.querySelector('.map-filter-hotspot-badge'), 'base_lobby filter should render task badge');
                        clickByHitTest(api, lobbyFilterBtn, 'base_lobby task filter');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activeFilterId === lobbyFilter.id ? s : null;
                        }, 1500, 'switch to base_lobby filter').then(function() {
                        var lobbyItem = document.querySelector('.map-rail-scene-item[data-hotspot-id="base_lobby"]');
                            api.assert(!!lobbyItem, 'base_lobby scene item should render after filter opens');
                            api.assert(lobbyItem.classList.contains('has-quest'), 'base_lobby scene item should have has-quest class');
                            api.assert(!!lobbyItem.querySelector('.map-rail-scene-quest'), 'base_lobby scene item should render quest dot');

                        return 'byPage=' + JSON.stringify(state.taskBadge.byPage) +
                            ', byHotspotCount=' + Object.keys(state.taskBadge.byHotspot).length;
                        });
                    });
                }
            },
            {
                id: 'map-ui27',
                title: 'locked group hotspot does not propagate red dot (spoiler protection)',
                run: function() {
                    // warlord 组锁住 → firing_range 是 locked → 红点 marker 喂进来但应被完全过滤掉，
                    // 不允许任何层级（hotspot / filter / page）出现红点。
                    // 同时给一个 base_lobby（永解锁）作 sanity check 证明 pipeline 仍工作。
                    return bootMap(api, host, {
                        defaultPageId: 'base',
                        lockedGroups: ['warlord', 'rock', 'blackiron', 'fallen'],
                        taskNpcHotspots: ['firing_range', 'warlord_base', 'base_lobby']
                    }).then(function() {
                        var state = currentState();
                        api.assert(!!state && state.taskBadge, 'taskBadge must be exposed in debug state');

                        // sanity: base_lobby 仍然点亮
                        api.assert(state.taskBadge.byHotspot['base_lobby'] === true, 'base_lobby should still mark (unlocked)');
                        api.assertEqual(state.taskBadge.byPage['base'], 1, 'base page should still aggregate base_lobby');

                        // 关键：locked hotspots 必须被剔除
                        api.assert(!state.taskBadge.byHotspot['firing_range'], 'firing_range (locked) MUST NOT mark');
                        api.assert(!state.taskBadge.byHotspot['warlord_base'], 'warlord_base (locked) MUST NOT mark');

                        // faction page 整体不点亮（所有 warlord 子项都 locked）
                        api.assert(!state.taskBadge.byPage['faction'], 'faction page MUST NOT aggregate any locked hotspots');

                        // faction page tab badge 必须隐藏（offsetParent null = display:none）
                        var factionTabBadge = document.querySelector('.map-page-tab[data-page-id="faction"] .map-page-tab-badge');
                        api.assert(factionTabBadge && factionTabBadge.offsetParent === null, 'faction tab badge MUST be hidden when only locked hotspots have quests');

                        return 'baseQuestCount=' + state.taskBadge.byPage['base'] +
                            ', factionQuestCount=' + (state.taskBadge.byPage['faction'] || 0) +
                            ', lockedFiltered=ok';
                    });
                }
            },
            {
                id: 'map-ui28',
                title: 'delivery alone keeps both stage-select shortcuts ordinary and opens the matching frame',
                run: function() {
                    return bootMap(api, host, {
                        defaultPageId: 'faction',
                        currentHotspotId: 'rock_park',
                        taskNpcHotspots: ['rock_park']
                    }).then(function() {
                        clickByHitTest(api, getFilterButton('rock'), 'rock filter');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activeFilterId === 'rock' ? state : null;
                        }, 1500, 'switch to rock').then(function(state) {
                            api.assert(state.taskBadge.byHotspot['rock_park'] === true, 'rock_park should be a task hotspot');
                            api.assert(state.taskStageSelectHotspotIds.indexOf('rock_park') < 0, 'delivery is not a stage requirement');

                            var action = document.querySelector('.map-rail-stage-select-btn[data-hotspot-id="rock_park"]');
                            api.assert(!!action, 'rock_park task stage-select action missing');
                            api.assert(!action.classList.contains('is-task'), 'delivery must not mark rail stage action');
                            api.assertEqual(action.getAttribute('aria-label'), '打开基地车库选关', 'ordinary rail action');
                            api.assertEqual((action.textContent || '').trim(), '选关', 'rail action label is unified to "选关"');

                            var overlayAction = document.querySelector('.map-hotspot-stage-select-btn[data-hotspot-id="rock_park"]');
                            api.assert(!!overlayAction, 'rock_park overlay stage-select action missing');
                            api.assert(!overlayAction.classList.contains('is-task'), 'delivery must not mark floating stage action');
                            api.assertEqual(overlayAction.getAttribute('aria-label'), '打开基地车库选关', 'ordinary overlay action');

                            var beforeOpenCount = host.getMessages().filter(function(m) { return m && m.cmd === 'open_stage_select'; }).length;
                            clickByHitTest(api, action, 'rock_park task stage-select action');
                            var openMessages = host.getMessages().filter(function(m) { return m && m.cmd === 'open_stage_select'; });
                            api.assertEqual(openMessages.length - beforeOpenCount, 1, 'task stage-select action should emit one open_stage_select');
                            var msg = openMessages[openMessages.length - 1];
                            api.assertEqual(msg.targetId, 'rock_park', 'task open_stage_select targetId');
                            api.assertEqual(msg.frameLabel, '基地车库', 'task opens matching garage stage-select frame');
                            return 'taskOpenStageSelect=' + msg.targetId + '->' + msg.frameLabel;
                        });
                    });
                }
            },
            {
                id: 'map-ui29',
                title: 'multiple task NPCs at same hotspot collapse to a single quest mark',
                run: function() {
                    // 同一 hotspot 喂 3 个独立 marker（模拟 3 个 NPC 都有可交付任务），
                    // rebuildTaskBadgeLookup 必须在 byHotspot/byFilter/byPage 三层都折叠为 1。
                    // 第 4 个喂 basement1（在不同 filter "地下一层"）做 sanity：
                    // 确认聚合是 hotspot-level 而非 marker-level，并验证两个 filter 各计 1 不是 3+1。
                    return bootMap(api, host, {
                        defaultPageId: 'base',
                        taskNpcHotspots: ['base_lobby', 'base_lobby', 'base_lobby', 'basement1']
                    }).then(function() {
                        var state = currentState();
                        api.assert(!!state && state.taskBadge, 'taskBadge must be exposed in debug state');

                        // 4 个 taskNpc marker（host id 已唯一）+ 可能 1 个 currentLocation 兜底；
                        // 只数 task_npc_* 前缀确认 4 个都到达，再断言 byHotspot 折叠后 = 2
                        var taskMarkerIds = state.markerIds.filter(function(id) { return /^task_npc_/.test(id); });
                        api.assertEqual(taskMarkerIds.length, 4, 'all 4 task_npc markers should reach _snapshotMarkers (got ' + taskMarkerIds.join(',') + ')');
                        api.assertEqual(Object.keys(state.taskBadge.byHotspot).length, 2, 'byHotspot should collapse to 2 unique hotspots');
                        api.assert(state.taskBadge.byHotspot['base_lobby'] === true, 'base_lobby marked');
                        api.assert(state.taskBadge.byHotspot['basement1'] === true, 'basement1 marked');

                        // page tab 计数 = 2（按 hotspot 折叠，不是按 marker 计 4）
                        api.assertEqual(state.taskBadge.byPage['base'], 2, 'base page should count 2 hotspots, not 4 markers');
                        var baseTabBadge = document.querySelector('.map-page-tab[data-page-id="base"] .map-page-tab-badge');
                        api.assert(!!baseTabBadge && baseTabBadge.textContent === '2', 'base tab badge should show "2"');

                        // filter 聚合关键断言：base_lobby 所在 filter 重复 3 次依旧计 1（不是 3）
                        var basePage = MapPanelData.getPage('base');
                        var lobbyFilter = (basePage.filters || []).filter(function(filter) {
                            return filter.id !== 'all' && filter.id !== 'hierarchy'
                                && (filter.hotspotIds || []).indexOf('base_lobby') >= 0
                                && (filter.hotspotIds || []).indexOf('basement1') < 0;
                        })[0];
                        api.assert(!!lobbyFilter, 'base_lobby exclusive filter should exist');
                        api.assertEqual(state.taskBadge.byFilter['base'][lobbyFilter.id], 1, 'filter count for base_lobby exclusive filter should be 1 not 3');

                        return 'taskMarkers=' + taskMarkerIds.length +
                            ', uniqueHotspots=' + Object.keys(state.taskBadge.byHotspot).length +
                            ', byPage=' + JSON.stringify(state.taskBadge.byPage);
                    });
                }
            },
            {
                id: 'map-ui30',
                title: 'page tab badge caps at "9+" when 10 or more hotspots have quests',
                run: function() {
                    // 喂满 base 页 10 个 hotspot（base 页有 13 个 hotspot，全部 default enabled），
                    // page tab badge 必须显示 "9+" 不是 "10"；byPage 计数仍然是真实值 10。
                    var tenBaseHotspots = [
                        'base_lobby', 'base_garage', 'merc_bar', 'infirmary', 'dormitory',
                        'basement1', 'gym', 'armory', 'cafeteria', 'corridor'
                    ];
                    return bootMap(api, host, {
                        defaultPageId: 'base',
                        taskNpcHotspots: tenBaseHotspots
                    }).then(function() {
                        var state = currentState();
                        api.assertEqual(state.taskBadge.byPage['base'], 10, 'byPage raw count should be 10 (no clamp at data layer)');

                        var baseTabBadge = document.querySelector('.map-page-tab[data-page-id="base"] .map-page-tab-badge');
                        api.assert(!!baseTabBadge, 'base tab badge should render');
                        api.assertEqual(baseTabBadge.textContent, '9+', 'badge text must clamp to "9+" at >=10');

                        // 9 = 边界另一侧，不应触发 clamp
                        host.setState({ taskNpcHotspots: tenBaseHotspots.slice(0, 9) });
                        host.pushSnapshot('refresh');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.taskBadge.byPage['base'] === 9 ? s : null;
                        }, 1500, 'refresh to 9 quest hotspots').then(function() {
                            var nineBadge = document.querySelector('.map-page-tab[data-page-id="base"] .map-page-tab-badge');
                            api.assertEqual(nineBadge.textContent, '9', 'at exactly 9 should still show raw "9"');
                            return 'tenClamp=9+, nineExact=9';
                        });
                    });
                }
            },
            {
                id: 'map-ui31a',
                title: 'hittest engine: out-of-bounds + transparent corner return null; debugState reports per-visual byColor',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        var page = MapPanelData.getPage('base');
                        return MapHittestEngine.ensurePage(page, harnessResolveAsset).then(function() {
                            api.assertEqual(MapHittestEngine.query('base', -1, -1), null, 'query(-1,-1) out-of-bounds returns null');
                            api.assertEqual(MapHittestEngine.query('base', 2000, 2000), null, 'query(2000,2000) out-of-bounds returns null');
                            api.assertEqual(MapHittestEngine.query('base', 0, 0), null, 'query(0,0) top-left corner (no PNG paints there) returns null');
                            api.assertEqual(MapHittestEngine.query('base', 5, 5), null, 'query(5,5) transparent corner returns null');

                            var debug = MapHittestEngine.debugState();
                            api.assert(!!debug.pages.base, 'debugState exposes base page entry');
                            api.assert(debug.pages.base.ready === true, 'base page must be ready after ensurePage resolves');
                            api.assertEqual(debug.pages.base.visualCount, (page.sceneVisuals || []).length, 'visualCount equals sceneVisuals length');
                            api.assertEqual(debug.pages.base.byColorEntries, (page.sceneVisuals || []).length, 'byColorEntries equals sceneVisuals length (color collision check)');
                            api.assertEqual(debug.pages.base.width, 1031, 'hitmap width matches page.width');
                            api.assertEqual(debug.pages.base.height, 608, 'hitmap height matches page.height');

                            return 'visuals=' + debug.pages.base.visualCount + ', buildMs=' + debug.pages.base.buildMs;
                        });
                    });
                }
            },
            {
                id: 'map-ui31b',
                title: 'hittest engine: any non-null hit must have its rect contain the query point (z-order + alpha consistency)',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        var page = MapPanelData.getPage('base');
                        return MapHittestEngine.ensurePage(page, harnessResolveAsset).then(function() {
                            // 在 base page 网格上扫一些点; 对每个非空命中, 断言其 visualId 的 rect 必须包含该点
                            // (后画的 visual 覆盖前画的, 但任意命中点必落在该 visual 自己的 rect 内)
                            var visuals = page.sceneVisuals || [];
                            var visualById = {};
                            var i;
                            for (i = 0; i < visuals.length; i += 1) visualById[visuals[i].id] = visuals[i];

                            var nonNullHits = 0;
                            var totalProbes = 0;
                            var x;
                            var y;
                            var hit;
                            for (x = 30; x < 1030; x += 60) {
                                for (y = 30; y < 600; y += 60) {
                                    totalProbes += 1;
                                    hit = MapHittestEngine.query('base', x, y);
                                    if (!hit) continue;
                                    nonNullHits += 1;
                                    var v = visualById[hit.visualId];
                                    api.assert(!!v, 'query returned visualId ' + hit.visualId + ' which exists in sceneVisuals');
                                    // 与 engine 一致的整数化 rect (Math.round 偏移 + Math.ceil 尺寸)
                                    var vdx = Math.round(v.rect.x);
                                    var vdy = Math.round(v.rect.y);
                                    var vex = vdx + Math.ceil(v.rect.w);
                                    var vey = vdy + Math.ceil(v.rect.h);
                                    var contains = x >= vdx && x < vex && y >= vdy && y < vey;
                                    api.assert(contains, 'at (' + x + ',' + y + ') visualId ' + hit.visualId + ' int-rect [' + vdx + ',' + vdy + ',' + vex + ',' + vey + '] must contain query point');
                                    api.assert(Array.isArray(hit.hotspotIds) && hit.hotspotIds.length > 0, 'hit.hotspotIds is non-empty array');
                                    api.assert(Array.isArray(hit.filterIds), 'hit.filterIds is array');
                                }
                            }
                            api.assert(nonNullHits > 0, 'at least some grid probes must hit PNG shapes (got ' + nonNullHits + '/' + totalProbes + ')');
                            return 'probes=' + totalProbes + ', hits=' + nonNullHits;
                        });
                    });
                }
            },
            {
                id: 'map-ui31c',
                title: 'hittest engine: result.filterIds correctly reflects each visual filterIds for caller-side filter gating',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        var page = MapPanelData.getPage('base');
                        return MapHittestEngine.ensurePage(page, harnessResolveAsset).then(function() {
                            var visuals = page.sceneVisuals || [];
                            var i;
                            var v;
                            var x;
                            var y;
                            var hit;
                            var checked = 0;
                            // 对每个 visual rect 中心采样 (不一定有 PNG 形状, 但若 hit 则 filterIds 必须严格匹配数据)
                            for (i = 0; i < visuals.length; i += 1) {
                                v = visuals[i];
                                x = Math.round(v.rect.x + v.rect.w / 2);
                                y = Math.round(v.rect.y + v.rect.h / 2);
                                hit = MapHittestEngine.query('base', x, y);
                                if (!hit) continue;
                                // hit.visualId 可能是 v 自己或后画的覆盖者 — 取该 visual 的 filterIds
                                var hitVisual = null;
                                for (var j = 0; j < visuals.length; j += 1) {
                                    if (visuals[j].id === hit.visualId) { hitVisual = visuals[j]; break; }
                                }
                                api.assert(!!hitVisual, 'hit.visualId exists in sceneVisuals');
                                api.assert(hit.filterIds.length === hitVisual.filterIds.length, 'filterIds length matches data for ' + hit.visualId);
                                for (var k = 0; k < hit.filterIds.length; k += 1) {
                                    api.assert(hitVisual.filterIds.indexOf(hit.filterIds[k]) >= 0, 'filterIds element ' + hit.filterIds[k] + ' present in data for ' + hit.visualId);
                                }
                                checked += 1;
                            }
                            api.assert(checked > 0, 'at least one visual center probe must hit (got ' + checked + ')');

                            // 调用方过滤模拟: activeFilterId='roof' 时, hit.filterIds 不含 'roof' 的命中应被拒
                            var roofOk = 0;
                            var roofRejected = 0;
                            var hits = 0;
                            for (x = 30; x < 1030; x += 80) {
                                for (y = 30; y < 600; y += 80) {
                                    hit = MapHittestEngine.query('base', x, y);
                                    if (!hit) continue;
                                    hits += 1;
                                    if (hit.filterIds.indexOf('roof') >= 0) roofOk += 1; else roofRejected += 1;
                                }
                            }
                            api.assert(roofRejected > 0, 'with activeFilter=roof, some hits must be filtered out (got ' + roofRejected + '/' + hits + ')');

                            return 'centerHits=' + checked + ', gridRoofOk=' + roofOk + ', gridRoofRejected=' + roofRejected;
                        });
                    });
                }
            },
            {
                id: 'map-ui31d',
                title: 'hittest engine: query handles fractional / NaN / out-of-range coordinates without throwing',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        var page = MapPanelData.getPage('base');
                        return MapHittestEngine.ensurePage(page, harnessResolveAsset).then(function() {
                            // 浮点按 Math.round 命中; NaN 不崩 (Math.round(NaN)=NaN, 边界比较 false 返回 null)
                            var cases = [
                                { x: -0.4, y: -0.4, label: 'near-zero negative rounds to 0 (still in-bounds top-left, transparent)' },
                                { x: 0.5, y: 0.5, label: '0.5 rounds to 1' },
                                { x: 1030.4, y: 607.4, label: '1030.4 rounds to 1030 (in-bounds)' },
                                { x: 1031, y: 608, label: 'exact upper bound (out-of-bounds, exclusive)' },
                                { x: 1031.6, y: 608.6, label: 'just over (out-of-bounds)' },
                                { x: NaN, y: NaN, label: 'NaN (out-of-bounds via comparison)' }
                            ];
                            cases.forEach(function(c) {
                                var got;
                                try {
                                    got = MapHittestEngine.query('base', c.x, c.y);
                                } catch (err) {
                                    api.assert(false, 'query(' + c.x + ',' + c.y + ') threw: ' + err.message);
                                }
                                // 不管返回 null 还是命中, 不崩即过 (返回值因 PNG 内容而异, 仅断言 type)
                                api.assert(got === null || (got && typeof got.visualId === 'string'), c.label + ' returns null or valid hit object');
                            });
                            return 'all ' + cases.length + ' edge cases handled';
                        });
                    });
                }
            },
            {
                id: 'map-ui31e',
                title: 'hittest engine: top-most visual\'s alpha>32 pixels must hit itself; transparent pixels never claim it',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        var page = MapPanelData.getPage('base');
                        return MapHittestEngine.ensurePage(page, harnessResolveAsset).then(function() {
                            var visuals = page.sceneVisuals || [];
                            api.assert(visuals.length > 0, 'base page has sceneVisuals');
                            // 取最后一张 (z-top, 无覆盖者): 它在 hitmap 上的所有 alpha>32 像素都必须 hit 它自己;
                            // 任何透明像素都不能误认它 (验证 ALPHA_THRESHOLD=32 与覆盖语义)
                            var topVisual = visuals[visuals.length - 1];
                            var rect = topVisual.rect;
                            var imgUrl = harnessResolveAsset(topVisual.assetUrl);
                            return new Promise(function(resolve, reject) {
                                var img = new Image();
                                img.onload = function() { resolve(img); };
                                img.onerror = function() { reject(new Error('top visual image failed: ' + imgUrl)); };
                                img.src = imgUrl;
                            }).then(function(img) {
                                var tw = Math.ceil(rect.w);
                                var th = Math.ceil(rect.h);
                                var tmp = document.createElement('canvas');
                                tmp.width = tw; tmp.height = th;
                                var tctx = tmp.getContext('2d');
                                tctx.drawImage(img, 0, 0, tw, th);
                                var data;
                                try {
                                    data = tctx.getImageData(0, 0, tw, th).data;
                                } catch (e) {
                                    return 'skipped (canvas tainted): ' + (e.message || e);
                                }
                                var dx = Math.round(rect.x);
                                var dy = Math.round(rect.y);
                                var opaqueHits = 0;
                                var transparentClaims = 0;
                                var transparentProbes = 0;
                                var step = 12;
                                var u, v, alpha, px, py, hit;
                                for (u = 0; u < tw; u += step) {
                                    for (v = 0; v < th; v += step) {
                                        alpha = data[(v * tw + u) * 4 + 3];
                                        px = dx + u;
                                        py = dy + v;
                                        if (px < 0 || px >= page.width || py < 0 || py >= page.height) continue;
                                        hit = MapHittestEngine.query('base', px, py);
                                        if (alpha > 32) {
                                            api.assert(hit && hit.visualId === topVisual.id,
                                                'alpha=' + alpha + ' at (' + px + ',' + py + ') must hit topVisual ' + topVisual.id + ' (got ' + (hit ? hit.visualId : 'null') + ')');
                                            opaqueHits += 1;
                                        } else {
                                            transparentProbes += 1;
                                            if (hit && hit.visualId === topVisual.id) transparentClaims += 1;
                                        }
                                    }
                                }
                                api.assertEqual(transparentClaims, 0, 'no transparent pixel should claim topVisual id');
                                api.assert(opaqueHits > 0, 'must sample at least some opaque pixels (got ' + opaqueHits + ')');
                                return 'topVisual=' + topVisual.id + ' opaqueHits=' + opaqueHits + ' transparentProbes=' + transparentProbes;
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui31f',
                title: 'hittest engine: round(x)+ceil(w) boundary — right/bottom edge exclusive, no leak past',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        var page = MapPanelData.getPage('base');
                        return MapHittestEngine.ensurePage(page, harnessResolveAsset).then(function() {
                            var visuals = page.sceneVisuals || [];
                            var topVisual = visuals[visuals.length - 1];
                            var rect = topVisual.rect;
                            var dx = Math.round(rect.x);
                            var dy = Math.round(rect.y);
                            var rx = dx + Math.ceil(rect.w);
                            var by = dy + Math.ceil(rect.h);
                            var cx = Math.round(rect.x + rect.w / 2);
                            var cy = Math.round(rect.y + rect.h / 2);
                            // 越过右/下 exclusive 边界 5px 处必不命中 topVisual
                            // (可命中其它 visual 或 null, 关键是 visualId 不再是 topVisual)
                            if (rx + 5 < page.width) {
                                var pastRight = MapHittestEngine.query('base', rx + 5, cy);
                                if (pastRight) {
                                    api.assert(pastRight.visualId !== topVisual.id, 'point at (rx+5, cy) must not claim topVisual ' + topVisual.id + ' (got ' + pastRight.visualId + ')');
                                }
                            }
                            if (by + 5 < page.height) {
                                var pastBottom = MapHittestEngine.query('base', cx, by + 5);
                                if (pastBottom) {
                                    api.assert(pastBottom.visualId !== topVisual.id, 'point at (cx, by+5) must not claim topVisual (got ' + pastBottom.visualId + ')');
                                }
                            }
                            // 边界外 1px (rx, by) — exclusive 语义 (rect 不含 rx 列与 by 行)
                            // 同样不能 claim topVisual
                            var rightExact = rx < page.width ? MapHittestEngine.query('base', rx, cy) : null;
                            if (rightExact) {
                                api.assert(rightExact.visualId !== topVisual.id, 'exclusive right boundary (rx, cy) must not claim topVisual');
                            }
                            var bottomExact = by < page.height ? MapHittestEngine.query('base', cx, by) : null;
                            if (bottomExact) {
                                api.assert(bottomExact.visualId !== topVisual.id, 'exclusive bottom boundary (cx, by) must not claim topVisual');
                            }
                            return 'topVisual=' + topVisual.id + ' intRect[' + dx + ',' + dy + ',' + rx + ',' + by + '] exclusive boundary ok';
                        });
                    });
                }
            },
            {
                id: 'map-ui31g',
                title: 'hittest engine: cold-start ensurePage build latency stays under ceiling (CI tolerant)',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        var page = MapPanelData.getPage('base');
                        // cold start: 清缓存重建
                        MapHittestEngine.discardAll();
                        var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
                        return MapHittestEngine.ensurePage(page, harnessResolveAsset).then(function() {
                            var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
                            var wallMs = t1 - t0;
                            var debug = MapHittestEngine.debugState();
                            api.assert(!!debug.pages.base, 'base page rebuilt after discard');
                            var buildMs = debug.pages.base.buildMs;
                            api.assert(isFinite(buildMs) && buildMs >= 0, 'buildMs finite non-negative (got ' + buildMs + ')');
                            api.assert(isFinite(wallMs) && wallMs >= 0, 'wallMs finite non-negative');
                            // 3000ms 上限: 14 张 PNG cold fetch + 14 次 getImageData/putImageData readback;
                            // 本地 headless 基准 ~1300ms (含 http://127.0.0.1 网络耗时), CI 慢机留 2.3x margin
                            api.assert(buildMs < 3000, 'buildMs < 3000ms (got ' + buildMs.toFixed(2) + ', local baseline ~1300ms)');
                            return 'base hitmap buildMs=' + buildMs.toFixed(2) + ' wallMs=' + wallMs.toFixed(2) + ' visuals=' + debug.pages.base.visualCount;
                        });
                    });
                }
            },
            {
                id: 'map-ui31h',
                title: 'hittest engine: LRU eviction — slot=2, third page evicts oldest; hot page touch keeps it alive',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        // 清空所有 hitmap, 确保起步纯 LRU 行为。
                        // 面板引导会建复合键 (base::all) 条目, 逐 page-id discard 清不掉 → 用 discardAll。
                        MapHittestEngine.discardAll();
                        var debug = MapHittestEngine.debugState();
                        api.assertEqual(debug.lruOrder.length, 0, 'LRU empty after full discard');
                        api.assertEqual(debug.maxPages, 2, 'MAX_PAGES = 2 (base + 当前场景)');

                        var basePage = MapPanelData.getPage('base');
                        var factionPage = MapPanelData.getPage('faction');
                        var defensePage = MapPanelData.getPage('defense');

                        // 顺序 ensure base → faction: LRU = [base, faction], 都在
                        return MapHittestEngine.ensurePage(basePage, harnessResolveAsset).then(function() {
                            return MapHittestEngine.ensurePage(factionPage, harnessResolveAsset);
                        }).then(function() {
                            debug = MapHittestEngine.debugState();
                            api.assertEqual(debug.lruOrder.join(','), 'base,faction', 'after base→faction LRU=[base,faction]');
                            api.assert(!!debug.pages.base && debug.pages.base.ready, 'base ready');
                            api.assert(!!debug.pages.faction && debug.pages.faction.ready, 'faction ready');

                            // ensure 第 3 个 page → 应 evict 最旧的 base
                            return MapHittestEngine.ensurePage(defensePage, harnessResolveAsset);
                        }).then(function() {
                            debug = MapHittestEngine.debugState();
                            api.assertEqual(debug.lruOrder.join(','), 'faction,defense', 'after defense build, LRU evicts base → [faction,defense]');
                            api.assert(!debug.pages.base, 'base entry evicted from cache');
                            api.assert(!!debug.pages.faction, 'faction still cached');
                            api.assert(!!debug.pages.defense, 'defense newly cached');

                            // 再 ensure 已在 cache 的 faction → 应只 touch, 不重建, 不 evict defense
                            var factionEntryBefore = debug.pages.faction.buildMs;
                            return MapHittestEngine.ensurePage(factionPage, harnessResolveAsset).then(function() {
                                debug = MapHittestEngine.debugState();
                                api.assertEqual(debug.lruOrder.join(','), 'defense,faction', 'touch faction moves it to MRU end → [defense,faction]');
                                api.assertEqual(debug.pages.faction.buildMs, factionEntryBefore, 'faction buildMs unchanged (no rebuild on hit)');
                                api.assert(!!debug.pages.defense, 'defense still cached after touch');
                            });
                        }).then(function() {
                            // 再 ensure base → evict 现在 LRU 头部 = defense (faction 刚 touch 过)
                            return MapHittestEngine.ensurePage(basePage, harnessResolveAsset);
                        }).then(function() {
                            debug = MapHittestEngine.debugState();
                            api.assertEqual(debug.lruOrder.join(','), 'faction,base', 'after base rebuild, LRU evicts defense → [faction,base]');
                            api.assert(!!debug.pages.base && debug.pages.base.ready, 'base rebuilt and ready');
                            api.assert(!debug.pages.defense, 'defense evicted');
                            api.assert(!!debug.pages.faction, 'faction survived (was touched most recently before base)');

                            // discardAll 应清空缓存与 LRU
                            MapHittestEngine.discardAll();
                            debug = MapHittestEngine.debugState();
                            api.assertEqual(debug.lruOrder.length, 0, 'discardAll empties LRU');
                            api.assert(!debug.pages.base && !debug.pages.faction, 'discardAll clears cache');

                            return 'LRU ok: slot=2, oldest evicted, hot touch preserved, discardAll syncs';
                        });
                    });
                }
            },
            {
                id: 'map-ui31i',
                title: 'hittest engine: filter 维度建图 — 屋顶 filter 下整片屋顶可点 (回归: 旧共享整页图把屋顶像素被楼层抢走只剩左下角)',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        MapHittestEngine.discardAll();
                        var page = MapPanelData.getPage('base');
                        var roofVisual = null;
                        (page.sceneVisuals || []).forEach(function(v) {
                            if (v.id === 'base_roof_visual') roofVisual = v;
                        });
                        api.assert(!!roofVisual, 'base_roof_visual exists in sceneVisuals');
                        var rr = roofVisual.rect;

                        // 两张图: 整页全 visual (旧行为) vs 屋顶 filter 子集 (修复后面板走的路径)
                        var roofSubset = MapPanelData.getVisibleSceneVisuals('base', 'roof');
                        api.assertEqual(roofSubset.length, 1, 'roof filter 仅含 base_roof_visual 一张 visual');
                        var roofPage = { id: 'base::roof', width: page.width, height: page.height, sceneVisuals: roofSubset };

                        return MapHittestEngine.ensurePage(page, harnessResolveAsset).then(function() {
                            return MapHittestEngine.ensurePage(roofPage, harnessResolveAsset);
                        }).then(function() {
                            // 在屋顶 visual bbox 内网格采样, 用屋顶子集图判定哪些点是"屋顶不透明像素"
                            var step = 6;
                            var roofOpaque = 0;       // 屋顶子集图里归属屋顶的点 = 真·屋顶可点像素
                            var stolenInFull = 0;     // 这些点在整页共享图里被其它楼层 visual 抢走 (旧 bug: 屋顶 filter 下点不动)
                            var roofOwnedInFull = 0;  // 整页图里仍归屋顶的点
                            var foreignClaimInSubset = 0; // 屋顶子集图里出现非屋顶归属 (应为 0)
                            var x;
                            var y;
                            for (x = Math.max(0, Math.floor(rr.x)); x < Math.min(page.width, Math.ceil(rr.x + rr.w)); x += step) {
                                for (y = Math.max(0, Math.floor(rr.y)); y < Math.min(page.height, Math.ceil(rr.y + rr.h)); y += step) {
                                    var rf = MapHittestEngine.query('base::roof', x, y);
                                    if (!rf) continue;                       // 透明像素跳过
                                    if (rf.visualId !== 'base_roof_visual') { foreignClaimInSubset += 1; continue; }
                                    api.assert(rf.hotspotIds.indexOf('base_roof') >= 0, 'roof subset hit carries base_roof hotspot');
                                    roofOpaque += 1;
                                    var full = MapHittestEngine.query('base', x, y);
                                    if (full && full.visualId === 'base_roof_visual') roofOwnedInFull += 1;
                                    else stolenInFull += 1;                  // 整页图里被覆盖 → 旧实现屋顶 filter 下不可点
                                }
                            }

                            api.assertEqual(foreignClaimInSubset, 0, 'roof 子集图不应出现非屋顶归属 (got ' + foreignClaimInSubset + ')');
                            api.assert(roofOpaque > 200, 'roof filter 下屋顶可点像素应可观 (got ' + roofOpaque + ')');
                            // 回归核心: 旧共享整页图会把大量屋顶像素让给楼层 visual; 子集图全部归屋顶。
                            api.assert(stolenInFull > 0, '整页共享图必然有屋顶像素被楼层抢走, 证明旧 bug (got stolen=' + stolenInFull + '/' + roofOpaque + ')');
                            var stolenRatio = stolenInFull / roofOpaque;
                            api.assert(stolenRatio > 0.3, '被抢比例应显著 (>30%), 体现"只剩左下角" (got ' + (stolenRatio * 100).toFixed(1) + '%)');

                            MapHittestEngine.discardAll();
                            return 'roofOpaque=' + roofOpaque + ' filterClickable=' + roofOpaque
                                + ' fullClickable=' + roofOwnedInFull + ' stolenByFloors=' + stolenInFull
                                + ' (' + (stolenRatio * 100).toFixed(1) + '%)';
                        });
                    });
                }
            },
            {
                id: 'map-ui31j',
                title: 'hittest engine: isReady 契约 — 构建中 false, resolve 后 true; query 在 !ready 时返回 null',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        MapHittestEngine.discardAll();
                        var page = MapPanelData.getPage('base');
                        var key = 'base::isready-probe';
                        var probe = { id: key, width: page.width, height: page.height, sceneVisuals: (page.sceneVisuals || []).slice() };
                        api.assertEqual(MapHittestEngine.isReady(key), false, '建前 isReady=false');
                        var p = MapHittestEngine.ensurePage(probe, harnessResolveAsset);
                        // 同步态: 已发起但图片未解码, 仍未就绪 → 此刻 query 应 null (复现 P2-1 失效窗口根因)
                        api.assertEqual(MapHittestEngine.isReady(key), false, '建中 isReady=false');
                        var rr = (page.sceneVisuals || [])[0].rect;
                        var midX = Math.round(rr.x + rr.w / 2);
                        var midY = Math.round(rr.y + rr.h / 2);
                        api.assertEqual(MapHittestEngine.query(key, midX, midY), null, '建中 query 返回 null');
                        return p.then(function() {
                            api.assertEqual(MapHittestEngine.isReady(key), true, 'resolve 后 isReady=true');
                            MapHittestEngine.discardAll();
                            api.assertEqual(MapHittestEngine.isReady(key), false, 'discardAll 后 isReady=false');
                            return 'isReady 契约 OK';
                        });
                    });
                }
            },
            {
                id: 'map-ui31k',
                title: 'hittest engine: 内容签名键复用 — all 与 hierarchy 同 visual 集合 → 同键单图 (回归 P2-2 双图占满 2 槽)',
                run: function() {
                    return bootMapForHittest(api, host).then(function() {
                        MapHittestEngine.discardAll();
                        // 复刻 map-panel.js hitmapKeyFor: page.id + '::' + visual id 按 z 序拼接
                        function keyFor(pageId, filterId) {
                            var visuals = MapPanelData.getVisibleSceneVisuals(pageId, filterId);
                            var ids = visuals.map(function(v) { return v.id; });
                            return { key: pageId + '::' + ids.join('|'), visuals: visuals };
                        }
                        var allK = keyFor('base', 'all');
                        var hierK = keyFor('base', 'hierarchy');
                        var roofK = keyFor('base', 'roof');
                        api.assertEqual(hierK.key, allK.key, 'all 与 hierarchy visual 集合相同 → 同键 (复用单图)');
                        api.assert(roofK.key !== allK.key, 'roof 子集键应不同于全集键');

                        // 同键 ensurePage 两次 → 第二次命中缓存, 不重复建图
                        var pageAll = { id: allK.key, width: 1031, height: 608, sceneVisuals: allK.visuals };
                        return MapHittestEngine.ensurePage(pageAll, harnessResolveAsset).then(function() {
                            var afterAll = MapHittestEngine.debugState();
                            api.assertEqual(afterAll.lruOrder.length, 1, 'all 建图后缓存 1 条');
                            // hierarchy 走相同键 → 命中, 不新增条目, 也不挤占第二槽
                            var pageHier = { id: hierK.key, width: 1031, height: 608, sceneVisuals: hierK.visuals };
                            return MapHittestEngine.ensurePage(pageHier, harnessResolveAsset).then(function() {
                                var afterHier = MapHittestEngine.debugState();
                                api.assertEqual(afterHier.lruOrder.length, 1, 'hierarchy 复用同键 → 仍 1 条 (旧实现会变 2 条挤掉楼层图)');
                                MapHittestEngine.discardAll();
                                return 'sharedKey=' + allK.key.slice(0, 24) + '… reused (lru=1)';
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui31l',
                title: 'hittest: 时序C 窗口内完整点击(down+up)→就绪后 flush 重放导航 + 补播 transition (P2-1/P3; 旧版静默吞点)',
                run: function() {
                    return prepFirstFloorEntrance(api, host).then(function(ctx) {
                        var before = navMessageCount(host);
                        window.BootstrapAudio._resetCounts();   // 验 P3: 重放须补一次 transition

                        // 未就绪窗口内同步注入完整点击 (down+up) → 应被暂存而非静默吞掉。
                        reopenFirstFloorWindow();
                        var c = pageToClient(ctx.hit, ctx.page, ctx.pageX, ctx.pageY);
                        firePointerEvent(ctx.hit, 'pointerdown', c.x, c.y);
                        firePointerEvent(ctx.hit, 'pointerup', c.x, c.y);
                        fireClickEvent(ctx.hit, c.x, c.y);

                        api.assertEqual(navMessageCount(host), before, '窗口内点击不应立即导航 (hitmap 未就绪)');
                        api.assert(MapHotspotHitcapture.debugState().deferredPending, '点击应被暂存 (deferredPending)');
                        api.assertEqual(window.BootstrapAudio._counts.Transition || 0, 0, '窗口内尚不播 transition');

                        // 等 first_floor 构建就绪 → 面板 flushDeferred 重放 → 导航 + 补播 transition
                        return api.waitFor(function() {
                            return navMessageCount(host) > before ? true : null;
                        }, 3000, 'deferred click replayed → navigate').then(function() {
                            api.assertEqual(navMessageCount(host), before + 1, '重放恰好导航一次');
                            api.assertEqual(window.BootstrapAudio._counts.Transition || 0, 1, '重放补播 transition 恰一次 (P3)');
                            api.assert(!MapHotspotHitcapture.debugState().deferredPending, 'flush 后 deferred 清空');
                            return 'deferred replay → navigate base_entrance @page(' + ctx.pageX + ',' + ctx.pageY + ') + transition×1';
                        });
                    });
                }
            },
            {
                id: 'map-ui31m',
                title: 'hittest: hitmap 在 pointerup 前就绪不得误触; 按住中取消则不导航; 释放后才重放 (P2-1)',
                run: function() {
                    return prepFirstFloorEntrance(api, host).then(function(ctx) {
                        // —— Part A: 按下后就绪 (未释放) → 不导航; pointercancel → 始终不导航 ——
                        var before = navMessageCount(host);
                        reopenFirstFloorWindow();
                        var c = pageToClient(ctx.hit, ctx.page, ctx.pageX, ctx.pageY);
                        firePointerEvent(ctx.hit, 'pointerdown', c.x, c.y);   // 只按下, 不释放
                        api.assert(MapHotspotHitcapture.debugState().deferredPending, '按下暂存');

                        return api.waitFor(function() {
                            return firstFloorHitmapReady() ? true : null;
                        }, 3000, 'hitmap ready while held').then(function() {
                            // 面板就绪回调已跑过 flushDeferred, 但 _deferredUp 为空 → 不得导航
                            api.assertEqual(navMessageCount(host), before, '就绪但未释放 → 不导航 (P2-1 核心)');
                            api.assert(MapHotspotHitcapture.debugState().deferredPending, '仍暂存, 等待释放');
                            firePointerEvent(ctx.hit, 'pointercancel', c.x, c.y);
                            api.assert(!MapHotspotHitcapture.debugState().deferredPending, 'cancel 清暂存');
                            api.assertEqual(navMessageCount(host), before, 'cancel 后始终不导航');

                            // —— Part B: 新窗口, 按下→就绪 (不导航)→释放 → 由 up 触发重放导航 ——
                            var before2 = navMessageCount(host);
                            reopenFirstFloorWindow();
                            var c2 = pageToClient(ctx.hit, ctx.page, ctx.pageX, ctx.pageY);
                            firePointerEvent(ctx.hit, 'pointerdown', c2.x, c2.y);
                            api.assert(MapHotspotHitcapture.debugState().deferredPending,
                                'Part B 按下必须发生在未就绪窗口并进入暂存态');
                            return api.waitFor(function() {
                                return firstFloorHitmapReady() ? true : null;
                            }, 3000, 'hitmap ready while held (B)').then(function() {
                                api.assertEqual(navMessageCount(host), before2, '就绪未释放 → 仍不导航');
                                api.assert(MapHotspotHitcapture.debugState().deferredPending,
                                    'Part B hitmap 就绪后仍须保留按下，等待 pointerup');
                                firePointerEvent(ctx.hit, 'pointerup', c2.x, c2.y);   // 释放 → up 检测已就绪 → 立即重放
                                api.assertEqual(navMessageCount(host), before2 + 1, '释放后由 up 触发重放, 导航一次');
                                api.assert(!MapHotspotHitcapture.debugState().deferredPending, 'up 重放后清空');
                                return 'ready-before-up: held→cancel=no-nav; held→up=nav';
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui31n',
                title: 'hittest: 暂存用 page 坐标 — 窗口内布局位移后重放仍命中正确目标 (P2-2; 旧版存 client 坐标会丢)',
                run: function() {
                    return prepFirstFloorEntrance(api, host).then(function(ctx) {
                        var before = navMessageCount(host);
                        reopenFirstFloorWindow();
                        var c = pageToClient(ctx.hit, ctx.page, ctx.pageX, ctx.pageY);
                        firePointerEvent(ctx.hit, 'pointerdown', c.x, c.y);
                        firePointerEvent(ctx.hit, 'pointerup', c.x, c.y);
                        api.assert(MapHotspotHitcapture.debugState().deferredPending, '完整点击暂存');

                        // 模拟构建窗口内布局位移 (content-fit/舞台移动): 平移 hitcapture 元素 120px。
                        // 重放按 page 坐标判定 (布局无关) → 仍命中; 若按 client 坐标重解释则会落空。
                        ctx.hit.style.transform = 'translateX(120px)';
                        return api.waitFor(function() {
                            return navMessageCount(host) > before ? true : null;
                        }, 3000, 'replay after layout shift').then(function() {
                            ctx.hit.style.transform = '';
                            api.assertEqual(navMessageCount(host), before + 1, '位移后仍导航一次 (page 坐标稳健)');
                            return 'layout shifted 120px during window → page-coord replay still navigates';
                        }, function(err) {
                            ctx.hit.style.transform = '';
                            throw err;
                        });
                    });
                }
            },
            {
                id: 'map-ui31o',
                title: 'hittest: 触摸 tap 尾序 (down→up→pointerout→pointerleave→ready) 完整点击仍重放 (P2; Steam Deck 触摸)',
                run: function() {
                    return prepFirstFloorEntrance(api, host).then(function(ctx) {
                        var before = navMessageCount(host);
                        reopenFirstFloorWindow();
                        var c = pageToClient(ctx.hit, ctx.page, ctx.pageX, ctx.pageY);
                        // 复刻 Edge 触摸 tap 在切层窗口内的真实事件序列 (均早于 hitmap 就绪):
                        // pointerdown → pointerup → pointerout → pointerleave → click。
                        // pointerleave 不得吞掉这次"已完成"的点击。
                        firePointerEvent(ctx.hit, 'pointerdown', c.x, c.y);
                        firePointerEvent(ctx.hit, 'pointerup', c.x, c.y);
                        firePointerEvent(ctx.hit, 'pointerout', c.x, c.y);
                        firePointerEvent(ctx.hit, 'pointerleave', c.x, c.y);
                        fireClickEvent(ctx.hit, c.x, c.y);

                        api.assertEqual(navMessageCount(host), before, '窗口内点击不应立即导航');
                        api.assert(MapHotspotHitcapture.debugState().deferredPending, 'pointerleave 后完整点击仍暂存 (不被吞)');

                        return api.waitFor(function() {
                            return navMessageCount(host) > before ? true : null;
                        }, 3000, 'touch tap replayed after ready').then(function() {
                            api.assertEqual(navMessageCount(host), before + 1, '就绪后重放导航一次');
                            api.assert(!MapHotspotHitcapture.debugState().deferredPending, 'flush 后清空');
                            return 'touch tap (up→leave→ready) replayed → navigate';
                        });
                    });
                }
            },
            {
                id: 'map-ui32a',
                title: 'scene visual layer: Plan C non-hierarchy → canvas 画 muted 其它 + DOM 显 current focus',
                run: function() {
                    return bootMap(api, host, {
                        defaultPageId: 'base',
                        currentHotspotId: 'base_lobby'
                    }).then(function() {
                        return waitForCanvasCurrent(api, 'base default filter ready').then(function() {
                            var state = currentState();
                            api.assertEqual(state.activeViewMode, 'default', 'base default filter is non-hierarchy');
                            api.assert(!!state.canvasLastDrawSummary, 'canvasLastDrawSummary exists');
                            // Plan C: canvas 画所有 scene (跳过 DOM focus 那张); skipDomScenes 字段已退役.
                            api.assert(state.canvasLastDrawSummary.skipDomScenes === undefined, 'skipDomScenes field removed (Plan C)');
                            var totalScenes = state.canvasLastDrawSummary.sceneCount;
                            api.assert(totalScenes > 0, 'sceneCount (input) > 0 (assembled page)');

                            api.assert(!!state.sceneVisualLayer, 'sceneVisualLayer debug exposed');
                            api.assert(state.sceneVisualLayer.visualCount > 0, 'sceneVisualLayer has wrappers');
                            api.assert(state.sceneVisualLayer.domVisibleCount >= 1, 'DOM 至少显示 current 那一张 (got ' + state.sceneVisualLayer.domVisibleCount + ')');

                            // Plan C: canvas 画 = 输入 - DOM 已显示数 (双绘防护)
                            api.assertEqual(state.canvasLastDrawSummary.sceneSkippedCount, state.sceneVisualLayer.domVisibleCount, 'canvas 跳过数 === DOM 显示数 (双绘防护)');
                            api.assertEqual(state.canvasLastDrawSummary.scenePaintedCount, totalScenes - state.sceneVisualLayer.domVisibleCount, 'canvas painted = total - DOM visible');

                            // is-current 类必须挂在 current 那张
                            var currentDomVisual = document.querySelector('.map-scene-visual.is-current');
                            api.assert(!!currentDomVisual, 'a .map-scene-visual.is-current must exist');
                            var hotspotIdsAttr = currentDomVisual.getAttribute('data-hotspot-ids') || '';
                            api.assert(hotspotIdsAttr.indexOf('base_lobby') >= 0, 'is-current visual contains base_lobby (got ' + hotspotIdsAttr + ')');

                            return 'planC default scenePainted=' + state.canvasLastDrawSummary.scenePaintedCount + '/' + totalScenes + ' domVisible=' + state.sceneVisualLayer.domVisibleCount;
                        });
                    });
                }
            },
            {
                id: 'map-ui32b',
                title: 'scene visual layer: hierarchy mode → canvas 画非 focus muted + DOM 显 focus, 不双绘',
                run: function() {
                    return bootMap(api, host, {
                        defaultPageId: 'base',
                        currentHotspotId: 'base_roof'
                    }).then(function() {
                        // 切 hierarchy filter
                        var hierFilter = getFilterButton('hierarchy');
                        api.assert(!!hierFilter, 'base page hierarchy filter button exists');
                        clickByHitTest(api, hierFilter, 'hierarchy filter');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activeViewMode === 'hierarchy' && isCanvasCurrent(s) ? s : null;
                        }, 1500, 'switch to hierarchy mode').then(function() {
                            var state = currentState();
                            api.assertEqual(state.activeViewMode, 'hierarchy', 'view mode is hierarchy');
                            api.assert(state.canvasLastDrawSummary.skipDomScenes === undefined, 'skipDomScenes field removed (Plan C)');

                            api.assertEqual(state.sceneVisualLayer.domVisibleCount, 1, 'hierarchy 模式 DOM 仅显 focus 那一张 (got ' + state.sceneVisualLayer.domVisibleCount + ')');
                            var totalScenes = state.canvasLastDrawSummary.sceneCount;
                            // sceneSkippedCount 必须 = DOM 显示数 → canvas 跳过的就是 DOM 已画的, 0 重影
                            api.assertEqual(state.canvasLastDrawSummary.sceneSkippedCount, state.sceneVisualLayer.domVisibleCount, 'canvasSkippedCount === domVisibleCount (双绘防护)');
                            api.assertEqual(state.canvasLastDrawSummary.scenePaintedCount, totalScenes - state.sceneVisualLayer.domVisibleCount, 'canvas 画 = 输入 - 跳过');

                            var currentDomVisual = document.querySelector('.map-scene-visual.is-current');
                            api.assert(!!currentDomVisual, 'hierarchy mode 中 current 那张 DOM 仍 .is-current');
                            var hotspotIdsAttr = currentDomVisual.getAttribute('data-hotspot-ids') || '';
                            api.assert(hotspotIdsAttr.indexOf('base_roof') >= 0, 'is-current visual contains base_roof');

                            return 'hier ok domVisible=1 scenePainted=' + state.canvasLastDrawSummary.scenePaintedCount + ' totalScenes=' + totalScenes;
                        });
                    });
                }
            },
            {
                id: 'map-ui32c',
                title: 'scene visual layer: Plan C current + hover 不同位 → DOM 两张同显 + canvas 画其它 muted',
                run: function() {
                    return bootMap(api, host, {
                        defaultPageId: 'base',
                        currentHotspotId: 'base_lobby'
                    }).then(function() {
                        return waitForCanvasCurrent(api, 'base default ready').then(function() {
                            // 找另一个 enabled 的 hotspot, focus 它触发 setHotspotHover (键盘等价路径)
                            var hotspotBtn = document.querySelector('.map-hotspot[data-hotspot-id="base_entrance"]');
                            api.assert(!!hotspotBtn, 'base_entrance hotspot button exists');
                            hotspotBtn.focus();

                            return api.waitFor(function() {
                                var s = currentState();
                                if (!s || !s.sceneVisualLayer) return null;
                                // DOM 同步更新，canvas 在下一次 RAF 才提交；双绘断言必须对齐同一 revision。
                                return s.sceneVisualLayer.domVisibleCount === 2 && isCanvasCurrent(s) ? s : null;
                            }, 1500, 'two DOM visuals visible and canvas current (current + hover)').then(function() {
                                var state = currentState();
                                api.assertEqual(state.sceneVisualLayer.domVisibleCount, 2, 'DOM 显两张 (current=base_lobby + hover=base_entrance)');

                                var isCurrent = document.querySelectorAll('.map-scene-visual.is-current');
                                var isFocus = document.querySelectorAll('.map-scene-visual.is-focus');
                                api.assertEqual(isCurrent.length, 1, '一张带 .is-current (current 位)');
                                api.assertEqual(isFocus.length, 1, '一张带 .is-focus (hover 位, 非 current)');
                                api.assert(isCurrent[0] !== isFocus[0], 'current 和 hover 是不同的 DOM 节点');

                                // canvas 跳过 = DOM 显示数 (= 2), painted = total - 2; 其它 visuals 在 canvas 上画 muted 0.42
                                var totalScenes = state.canvasLastDrawSummary.sceneCount;
                                api.assertEqual(state.canvasLastDrawSummary.sceneSkippedCount, 2, 'canvas 跳过 2 张 (current + hover by DOM)');
                                api.assertEqual(state.canvasLastDrawSummary.scenePaintedCount, totalScenes - 2, 'canvas 画其余 muted');

                                return 'planC current=base_lobby hover=base_entrance domVisible=2 canvasMuted=' + (totalScenes - 2);
                            });
                        });
                    });
                }
            },
            {
                id: 'map-ui33',
                title: 'dynamic scale policy combines viewport, asset clarity and canvas pixel budgets',
                run: function() {
                    api.assert(typeof MapScalePolicy !== 'undefined' && !!MapScalePolicy.resolve, 'MapScalePolicy should be loaded');
                    var roomy = MapScalePolicy.resolve({
                        pageWidth: 1031,
                        pageHeight: 608,
                        availableWidth: 1900,
                        availableHeight: 1100,
                        dpr: 1.5,
                        sourceRatio: 2,
                        fitMaxScale: 1.36
                    });
                    var assetBound = MapScalePolicy.resolve({
                        pageWidth: 1031,
                        pageHeight: 608,
                        availableWidth: 2400,
                        availableHeight: 1400,
                        dpr: 1,
                        sourceRatio: 0.8,
                        fitMaxScale: 1.2
                    });
                    var highDprAssetBound = MapScalePolicy.resolve({
                        pageWidth: 1031,
                        pageHeight: 608,
                        availableWidth: 2400,
                        availableHeight: 1400,
                        dpr: 2,
                        sourceRatio: 1,
                        fitMaxScale: 1.2
                    });
                    var canvasBound = MapScalePolicy.resolve({
                        pageWidth: 1031,
                        pageHeight: 608,
                        availableWidth: 2400,
                        availableHeight: 1400,
                        dpr: 3,
                        sourceRatio: 4,
                        fitMaxScale: 1,
                        staticPixelBudget: 6000000
                    });
                    api.assert(roomy.stageScale > 1.3 && roomy.stageScale <= 1.75, 'roomy high-resolution asset should exceed legacy cap');
                    api.assertEqual(assetBound.limiter, 'asset', 'low-resolution asset should be clarity-bound');
                    api.assertEqual(highDprAssetBound.limiter, 'asset', 'high-DPR low-resolution asset should be clarity-bound');
                    api.assert(highDprAssetBound.stageScale <= 0.875,
                        'asset clarity budget should include physical-pixel DPR');
                    api.assert(highDprAssetBound.contentFitMaxScale === 1,
                        'high-DPR asset-bound stage should not retain extra content-fit budget');
                    api.assertEqual(canvasBound.limiter, 'canvas', 'high-DPR stage should be canvas-budget-bound');
                    api.assertEqual(canvasBound.staticSurfaceCount, 2,
                        'canvas policy should account for visible bg + backdrop cache');
                    api.assert(canvasBound.estimatedStaticPixels <= canvasBound.staticPixelBudget + 2,
                        'canvas-bound total static estimate should not exceed budget');
                    var schoolCapability = MapFitPresets.resolveCapability('school', 'outside');
                    var defenseCapability = MapFitPresets.resolveCapability('defense', 'all');
                    api.assert(schoolCapability.sourceRatio >= 1.6,
                        'school 2x export should provide at least 1.6x effective source ratio');
                    api.assert(defenseCapability.sourceRatio === 1 && defenseCapability.worstAsset.indexOf('subway') >= 0,
                        'source-only defense subway asset should remain an explicit runtime limiter');
                    return 'roomy=' + roomy.stageScale.toFixed(3) +
                        ', asset=' + assetBound.stageScale.toFixed(3) +
                        ', canvas=' + canvasBound.stageScale.toFixed(3);
                }
            },
            {
                id: 'map-ui34',
                title: 'transient task feedback does not change the active camera bounds',
                run: function() {
                    function waitForSettledCamera(label) {
                        var previous = '';
                        return api.waitFor(function() {
                            if (window.MapPanel && typeof MapPanel._debugSyncLayout === 'function') {
                                MapPanel._debugSyncLayout('qa_camera_settle');
                            }
                            var state = currentState();
                            if (!state || !state.contentBounds) return null;
                            var signature = [
                                state.contentFitScale,
                                state.contentBounds.x,
                                state.contentBounds.y,
                                state.contentBounds.w,
                                state.contentBounds.h
                            ].join('|');
                            if (signature === previous) return state;
                            previous = signature;
                            return null;
                        }, 1500, label);
                    }

                    return bootMap(api, host, { defaultPageId: 'base', taskNpcHotspots: [] }).then(function() {
                        clickByHitTest(api, getFilterButton('water'), 'water filter');
                        return api.waitFor(function() {
                            var state = currentState();
                            return state && state.activeFilterId === 'water' && isCanvasCurrent(state) ? state : null;
                        }, 1500, 'water camera ready');
                    }).then(function() {
                        return waitForSettledCamera('water camera settled');
                    }).then(function(before) {
                        var beforeBounds = before.contentBounds;
                        var beforeStageScale = before.stageScale;
                        var beforeCoverageX = before.contentCoverageX;
                        var beforeCoverageY = before.contentCoverageY;
                        var beforeRevision = before.canvasLastRevision;
                        api.assert(!!beforeBounds, 'water camera should expose content bounds');
                        host.setState({ taskNpcHotspots: ['underground_water'] });
                        host.pushSnapshot('refresh');
                        return api.waitFor(function() {
                            var state = currentState();
                            var hasTaskMarker = state && state.markerIds.some(function(id) { return /^task_npc_/.test(id); });
                            return hasTaskMarker && state.canvasLastRevision > beforeRevision ? state : null;
                        }, 1500, 'task marker refresh').then(function() {
                            return waitForSettledCamera('task marker camera settled');
                        }).then(function(after) {
                            function logical(value, scale) { return value / Math.max(0.0001, scale); }
                            api.assert(Math.abs(logical(after.contentBounds.x, after.stageScale) - logical(beforeBounds.x, beforeStageScale)) < 0.01,
                                'task marker must not change logical bounds x');
                            api.assert(Math.abs(logical(after.contentBounds.y, after.stageScale) - logical(beforeBounds.y, beforeStageScale)) < 0.01,
                                'task marker must not change logical bounds y');
                            api.assert(Math.abs(logical(after.contentBounds.w, after.stageScale) - logical(beforeBounds.w, beforeStageScale)) < 0.01,
                                'task marker must not change logical bounds width');
                            api.assert(Math.abs(logical(after.contentBounds.h, after.stageScale) - logical(beforeBounds.h, beforeStageScale)) < 0.01,
                                'task marker must not change logical bounds height');
                            api.assert(Math.abs(after.contentCoverageX - beforeCoverageX) < 0.01, 'task marker must not change horizontal coverage');
                            api.assert(Math.abs(after.contentCoverageY - beforeCoverageY) < 0.01, 'task marker must not change vertical coverage');
                            return 'water fit=' + after.contentFitScale.toFixed(3) + ' bounds stable';
                        });
                    });
                }
            },
            {
                id: 'map-ui35',
                title: 'active task stage names highlight primary stage-select hotspot without diplomacy fan-out or double count',
                run: function() {
                    return bootMap(api, host, {
                        defaultPageId: 'base',
                        currentHotspotId: 'base_lobby',
                        activeTaskStageNames: ['新手练习场']
                    }).then(function() {
                        var state = currentState();
                        api.assert(state.taskBadge.byHotspot['base_entrance'] === true, 'base_entrance should be highlighted for 新手练习场');
                        api.assert(state.taskBadge.byStageHotspot['base_entrance'] === true, 'base_entrance should be marked as stage task hotspot');
                        api.assert(!state.taskBadge.byHotspot['first_defense'] && !state.taskBadge.byHotspot['subway'] && !state.taskBadge.byHotspot['research_reception'],
                            'diplomacy aliases sharing 基地门口 must not be highlighted');
                        api.assertEqual(state.taskBadge.byPage['base'], 1, 'base page count should be 1');
                        api.assertEqual(state.taskRings.length, 0, 'a stage target must not emit any red delivery ring');
                        var label = document.querySelector('.map-hotspot-overlay-label[data-hotspot-id="base_entrance"]');
                        api.assert(!!label && label.classList.contains('is-task-stage'), 'base_entrance overlay label should stay marked is-task-stage');
                        var overlayBtn = label.querySelector('.map-hotspot-stage-select-btn');
                        api.assert(!!overlayBtn && overlayBtn.classList.contains('is-task') && (overlayBtn.textContent || '').trim() === '前往选关',
                            'overlay stage-select button should be is-task with 前往选关 label');
                        api.assertEqual(state.taskBadge.byFilter['base'] && state.taskBadge.byFilter['base']['first_floor'], 1,
                            'first_floor filter badge should be 1');
                        clickByHitTest(api, getFilterButton('first_floor'), 'first_floor filter');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.activeFilterId === 'first_floor' ? s : null;
                        }, 1500, 'switch to first_floor');
                    }).then(function() {
                        var railBtn = document.querySelector('.map-rail-stage-select-btn[data-hotspot-id="base_entrance"]');
                        api.assert(!!railBtn && railBtn.classList.contains('is-task') && (railBtn.textContent || '').trim() === '选关',
                            'rail stage-select button should stay 选关 with is-task class');

                        host.setState({ taskNpcHotspots: ['base_entrance'], activeTaskStageNames: ['新手练习场'] });
                        host.pushSnapshot('refresh');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.markerIds.some(function(id) { return /^task_npc_/.test(id); }) ? s : null;
                        }, 1500, 'dedupe refresh');
                    }).then(function(deduped) {
                        api.assertEqual(deduped.taskBadge.byPage['base'], 1, 'taskNpc and taskStage on the same hotspot must dedupe to 1');
                        var baseRings = deduped.taskRings.filter(function(r) { return r.hotspotId === 'base_entrance'; });
                        api.assertEqual(baseRings.length, 1, 'same hotspot should not emit duplicate task rings');

                        host.setState({ taskNpcHotspots: [], disabledIds: ['base_garage'], activeTaskStageNames: ['摇滚公园'] });
                        host.pushSnapshot('refresh');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && !s.taskBadge.byHotspot['base_entrance'] ? s : null;
                        }, 1500, 'locked spoiler guard refresh');
                    }).then(function(locked) {
                        api.assert(!locked.taskBadge.byHotspot['base_garage'], 'locked base_garage must not be highlighted');
                        api.assert(!locked.taskBadge.byHotspot['rock_park'], 'locked base_garage must not leak highlight onto rock_park alias');

                        host.setState({ disabledIds: [], activeTaskStageNames: [] });
                        host.pushSnapshot('refresh');
                        return api.waitFor(function() {
                            var s = currentState();
                            return s && s.enabledHotspotIds.indexOf('base_garage') >= 0 ? s : null;
                        }, 1500, 'clear refresh');
                    }).then(function(cleared) {
                        api.assertEqual(cleared.taskBadge.byPage['base'] || 0, 0, 'cleared stage task should remove page badge');
                        api.assertEqual(cleared.taskRings.length, 0, 'cleared stage task should remove canvas ring');
                        return 'stageTaskHighlight+dedupe+spoilerGuard+clear=ok';
                    });
                }
            },
            {
                id: 'map-ui36',
                title: 'mixed targets, player legend, hover and keyboard stage-select, no ghost actions',
                run: function() {
                    return bootMap(api, host, {
                        dev:false, defaultPageId:'base', currentHotspotId:'dormitory',
                        activeTaskStageNames:['新手练习场','超市废墟','郊区','郊区'],
                        taskNpcHotspots:['base_garage','base_garage']
                    }).then(function() {
                        var snapshot = host.buildSnapshot();
                        var boy = MapPanelData.getPage('base').staticAvatars.filter(function(a) { return a.id === 'boy_avatar'; })[0];
                        snapshot.markers.forEach(function(m) {
                            if (m.kind === 'taskNpc') { m.placementId = boy.placementId; m.npcName = 'Boy'; }
                        });
                        MapPanel._debugApplySnapshot(snapshot);
                        var state = currentState();
                        api.assertEqual(state.taskBadge.byPage.base, 2, 'two places, not a count of tasks');
                        api.assertEqual(state.taskRings.length, 1, 'one badge per delivery portrait');
                        api.assert(state.taskRings[0].avatarRadius > 0, 'Boy portrait must resolve');
                        api.assertEqual(state.taskBadge.names.base_garage.join(','), 'Boy', 'deduplicated recipient');
                        var garage = getHotspotOverlayLabel('base_garage'), gate = getHotspotOverlayLabel('base_entrance');
                        api.assertEqual(garage.querySelector('.map-room-delivery').textContent, '找 Boy 交任务', 'one delivery instruction without a second check');
                        api.assert(!document.querySelector('.map-panel').textContent.includes('✓'), 'no duplicate text check');
                        var key = document.querySelector('.map-action-key');
                        api.assert(key.querySelector('.map-icon-delivery') && key.querySelector('.map-icon-stage') &&
                            key.querySelector('.map-icon-current'), 'legend uses the three action shapes');
                        if (key.offsetHeight) {
                            var mid = function(el) { var b = el.getBoundingClientRect(); return b.top + b.height / 2; };
                            var center = mid(document.querySelector('.map-panel-close-btn'));
                            Array.prototype.forEach.call(document.querySelectorAll(
                                '.map-action-key > span, .map-action-key > span > *, .map-page-summary, .map-page-tab-title, .map-page-tab-badge, .map-icon-close'
                            ), function(el) {
                                if (el.offsetHeight === 0 || el.getBoundingClientRect().height === 0) return;
                                api.assert(Math.abs(mid(el) - center) < 0.65, 'top bar center mismatch ' + el.tagName + ' ' + el.textContent);
                            });
                        }
                        api.assert(!garage.classList.contains('is-task-stage'), 'no accidental garage stage');
                        api.assert(gate.textContent.indexOf('待战') >= 0 && gate.textContent.indexOf('郊区') < 0, 'no unrevealed name');
                        api.assertEqual(getComputedStyle(gate).opacity, '1', 'no dimming on task stage');
                        api.assert(getComputedStyle(gate).filter === 'none', 'no saturation drop');
                        api.assert(document.getElementById('map-coordinate-readout').hidden, 'player mode hides coordinates');
                        api.assert(!document.querySelector('.map-action-key').hidden, 'player legend exists');
                        api.assert(!getFilterButton('all').querySelector('.map-filter-hotspot-badge'), 'no duplicate all badge');
                        api.assert(!getFilterButton('hierarchy').querySelector('.map-filter-hotspot-badge'), 'no duplicate hierarchy badge');
                        api.assert(getFilterButton('first_floor').getAttribute('aria-label').indexOf('2 处') >= 0, 'place unit');
                        Array.prototype.forEach.call(document.querySelectorAll('.map-filter-hotspot'), function(b) {
                            api.assert(b.scrollWidth <= b.clientWidth + 1, 'filter overflow ' + b.dataset.filterId);
                        });
                        var room = document.querySelector('.map-hotspot[data-hotspot-id="base_roof"]');
                        var button = getHotspotOverlayLabel('base_roof').querySelector('button');
                        api.assert(!button.getClientRects().length && button.tabIndex === -1, 'idle action has no pointer or tab hit');
                        room.focus();
                        api.assert(button.getClientRects().length > 0, 'focus reveals keyboard action');
                        room.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
                        api.assert(document.activeElement === button, 'Tab from room reaches stage action');
                        button.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));
                        api.assert(document.activeElement === room, 'Shift+Tab returns to room');
                        room.blur();
                        snapshot.avatarVisibility[boy.id] = false;
                        MapPanel._debugApplySnapshot(snapshot);
                        api.assert(getHotspotOverlayLabel('base_garage').textContent.indexOf('Boy') < 0,'no hidden name');
                        snapshot.hotspotStates.base_entrance.visible = false;
                        MapPanel._debugApplySnapshot(snapshot);
                        api.assert(!currentState().taskBadge.byStageHotspot.base_entrance, 'hidden but enabled location must not leak');
                        return 'player+dual+names+visibility+focus=ok';
                    });
                }
            },
            {
                id: 'map-ui37',
                title: 'one room can be current, delivery and stage target without duplicate locations',
                run: function() {
                    return bootMap(api, host, {
                        dev:false, defaultPageId:'base', currentHotspotId:'base_garage',
                        activeTaskStageNames:['摇滚公园'], taskNpcHotspots:['base_garage']
                    }).then(function() {
                        var s = currentState(), garage = getHotspotOverlayLabel('base_garage');
                        api.assertEqual(s.taskBadge.byPage.base, 1, 'one unique room');
                        api.assertEqual(s.taskBadge.byFilter.base.first_floor, 1, 'one on the first floor');
                        api.assert(s.taskBadge.byDeliveryHotspot.base_garage && s.taskBadge.byStageHotspot.base_garage, 'both intents');
                        api.assertEqual(s.taskRings.length, 1, 'only the NPC emits a reticle');
                        var badge = getPageTab('base').querySelector('.map-page-tab-badge');
                        api.assertEqual(badge.textContent, '1', 'count one mixed room');
                        api.assert(badge.querySelector('.map-icon-delivery') && badge.querySelector('.map-icon-stage'),
                            'both action symbols shown without duplicating the place count');
                        api.assert(garage.querySelector('.map-key-current') && garage.querySelector('.map-key-stage') &&
                            garage.querySelector('.map-room-delivery') && garage.querySelector('button.is-task'), 'distinct visible cues');
                        api.assert(!document.querySelector('.map-current-radar.is-visible'), 'no radar over the central portrait');
                        api.assertEqual(s.canvasLastDrawSummary.markerCount, 0, 'no current ring over central portrait');
                        host.setState({currentHotspotId:'base_entrance', taskNpcHotspots:[], activeTaskStageNames:[]});
                        host.pushSnapshot('refresh');
                        return api.waitFor(function() {
                            var next = currentState();
                            return next && next.currentHotspotId === 'base_entrance' && isCanvasCurrent(next) ? next : null;
                        }, 1500, 'move to clear room').then(function(next) {
                            api.assert(document.querySelector('.map-current-radar.is-visible'), 'clear room retains radar');
                            api.assertEqual(next.canvasLastDrawSummary.markerCount, 1, 'clear room keeps current marker');
                            api.assertEqual(next.taskRings.length, 0, 'old delivery highlight cleared');
                            return 'current+delivery+stage at one location, clear room radar restored';
                        });
                    });
                }
            },
            {
                id: 'map-ui38',
                title: 'delivery wave expands and fades, clears its last frame, and respects motion settings',
                run: function() {
                    // 固定渲染时刻，避免把机器帧率和开图瞬间的相位当成波纹是否正常的依据。
                    function canvas() {
                        var c = document.createElement('canvas');
                        c.width = c.height = 128;
                        return c;
                    }
                    var layer = canvas();
                    var renderer = new MapCanvasStageRenderer(canvas(), { ringCanvas:layer, fgCanvas:canvas() });
                    var ring = { point:{x:64,y:64}, avatarRadius:22 };
                    renderer.state = { taskRings:[ring] };
                    var m = { dynamicDpr:1, cssW:128, cssH:128, contentScale:1, offsetX:0, offsetY:0 };
                    function sample(ms) {
                        renderer.renderDynamic(ms, m);
                        var pixels = layer.getContext('2d').getImageData(0, 0, 128, 128).data;
                        var reach = 0, wave = 0, core = 0;
                        for (var i = 0; i < layer.width * layer.height; i++) {
                            var alpha = pixels[i * 4 + 3];
                            if (!alpha) continue;
                            var x = i % layer.width, y = Math.floor(i / layer.width);
                            var radius = Math.max(Math.abs(x - 63.5), Math.abs(y - 63.5));
                            if (radius > 26) {
                                reach = Math.max(reach, radius);
                                wave = Math.max(wave, alpha);
                            } else core = Math.max(core, alpha);
                        }
                        return {reach:reach, wave:wave, core:core};
                    }
                    try {
                        var early = sample(360), late = sample(900);
                        api.assert(early.reach > 27 && late.reach > early.reach, 'wave must travel outward');
                        api.assert(early.wave < early.core && early.wave > late.wave && late.wave > 0, 'wave must fade behind the primary corners');
                        api.assert(early.core > 180 && late.core > 180, 'primary frame stays visible');
                        api.assertEqual(sample(1450).reach, 0, 'no trail at the cycle boundary');
                        api.assertEqual(sample(1810).reach, early.reach, '1.45 s period');
                        renderer._reduce = true;
                        var reduced = sample(900);
                        api.assert(reduced.core > 0 && !reduced.wave && !renderer.needsAnimation(900), 'reduced motion is static');
                        renderer._reduce = false;
                        m.lowEffects = renderer.state.lowEffects = true;
                        var low = sample(360);
                        api.assert(low.core > 0 && !low.wave && !renderer.needsAnimation(360), 'low effects is static');
                        m.lowEffects = renderer.state.lowEffects = false;
                        sample(900);
                        renderer.state.taskRings = [];
                        var empty = sample(940);
                        api.assert(!empty.core && !empty.wave, 'removed task clears both layers of the frame');
                        return 'reach=' + early.reach + '→' + late.reach + ', alpha=' + early.wave + '→' + late.wave;
                    } finally {
                        renderer.stop();
                    }
                }
            }
        ];

        if (caseId) {
            defs = defs.filter(function(item) { return item.id === caseId; });
        }

        var results = [];
        var flow = Promise.resolve();
        defs.forEach(function(def) {
            flow = flow.then(function() {
                return api.runCase(def.id, def.title, def.run);
            }).then(function(result) {
                results.push(result);
            });
        });

        return flow.then(function() {
            return MinigameHarness.normalizeBundle(results);
        });
    }

    function runScenario(api, host, scenario) {
        if (scenario === 'school-female') {
            host.setState({ defaultPageId: 'school', roommateGender: 'female' });
            host.open();
            return waitForReady(api).then(function(state) {
                return 'page=' + state.activePageId + ', avatar=' + getAvatarSrc().split('/').slice(-1)[0];
            });
        }

        if (scenario === 'compact') {
            host.setViewport('1366x768');
            host.open();
            return waitForReady(api).then(function() {
                return 'compact viewport ready';
            });
        }

        if (scenario === 'faction-rock') {
            host.setState({ defaultPageId: 'faction' });
            host.open();
            return waitForReady(api).then(function() {
                clickByHitTest(api, getFilterButton('rock'), 'rock filter');
                return api.waitFor(function() {
                    var state = currentState();
                    return state && state.activeFilterId === 'rock' ? state : null;
                }, 1500, 'switch to rock');
            }).then(function(state) {
                return 'activeFilter=' + state.activeFilterId;
            });
        }

        host.open();
        return waitForReady(api).then(function(state) {
            return 'page=' + state.activePageId;
        });
    }

    function collectDump(host) {
        var shell = document.getElementById('viewport-shell');
        var ownershipAudit = {};
        MapPanelData.getPageOrder().forEach(function(pageId) {
            ownershipAudit[pageId] = buildStaticAvatarOwnershipAudit(pageId);
        });
        return {
            hostState: host.getState(),
            sentMessages: host.getMessages(),
            mapState: currentState(),
            avatarSrc: getAvatarSrc(),
            avatarOwnershipAudit: ownershipAudit,
            toastMessages: window.Toast && window.Toast.messages ? window.Toast.messages.slice() : [],
            viewport: host.getViewport(),
            shellRect: shell ? shell.getBoundingClientRect() : null
        };
    }

    return {
        runSuite: runSuite,
        runScenario: runScenario,
        collectDump: collectDump
    };
})();
