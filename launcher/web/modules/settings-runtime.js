/** 设置面板的纯协议、36 键校验和草稿比较。 */
(function(root, factory) {
    'use strict';
    var shared = typeof module !== 'undefined' && module.exports
        ? require('./panel-runtime.js') : root && root.PanelRuntime;
    var api = factory(shared);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.SettingsRuntime = api;
})(typeof window !== 'undefined' ? window : globalThis, function(PanelRuntime) {
    'use strict';
    if (!PanelRuntime || !PanelRuntime.PanelRequestMux) throw new Error('PanelRuntime is required');

    var COMMAND = /^(snapshot|preview|apply|cancel|save|reconcile|cheat|return_base|try_revive|host_set|hit_number_ledger|export_performance)$/;
    var CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
    var PERFORMANCE_HEIGHTS = [0,360,540,720,900,1080,1440,2160];
    var KEY_IDS = [
        '上键','下键','左键','右键','A键','B键','C键','键1','键2','键3','键4','键5',
        '药剂组切换键',
        '快捷物品栏键1','快捷物品栏键2','快捷物品栏键3','快捷物品栏键4',
        '快捷技能栏键1','快捷技能栏键2','快捷技能栏键3','快捷技能栏键4',
        '快捷技能栏键5','快捷技能栏键6','快捷技能栏键7','快捷技能栏键8',
        '快捷技能栏键9','快捷技能栏键10','快捷技能栏键11','快捷技能栏键12',
        '切换武器键','互动键','武器技能键','飞行键','武器变形键','奔跑键','组合键'
    ];

    function copy(value) { return JSON.parse(JSON.stringify(value)); }
    function validOpaque(value) { return typeof value==='string' && value.length>0 && value.length<=160 && !/[^A-Za-z0-9._~-]/.test(value); }
    function requiresAuthorityReconcile(cmd) {
        // Preview/cancel only affect the existing audio lease. A missing reply keeps
        // that lease and its explicit recovery path; it does not create a save intent.
        return cmd !== 'snapshot' && cmd !== 'preview' && cmd !== 'cancel' && cmd !== 'reconcile'
            && cmd !== 'hit_number_ledger' && cmd !== 'export_performance';
    }
    function integer(value, min, max) {
        return typeof value === 'number' && isFinite(value) && Math.floor(value) === value
            && value >= min && value <= max;
    }
    function isReserved(code) { return code === 13 || code === 108 || code === 27 || (code >= 112 && code <= 123); }
    function usableLabel(value, fallback) {
        var label = typeof value === 'string' ? value.trim() : '';
        if (!label || label.toLowerCase() === 'undefined' || label.toLowerCase() === 'null')
            return String(fallback || '');
        return label;
    }

    function exactProperties(value, names) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
        var keys = Object.keys(value);
        return keys.length === names.length && names.every(function(name) {
            return Object.prototype.hasOwnProperty.call(value, name);
        });
    }
    function normalizePerformanceConfig(value) {
        if (value && value.preset === 'custom') {
            var c = value.custom;
            if (!exactProperties(value, ['preset','mode','maxRenderHeight','custom'])
                || value.mode !== 'fixed' || PERFORMANCE_HEIGHTS.indexOf(value.maxRenderHeight) < 0
                || !exactProperties(c, ['quality','effectLevel','requestedSamples','casEnabled','casStrength','motionFeedbackEnabled'])
                || ['LOW','MEDIUM','HIGH'].indexOf(c.quality) < 0 || !integer(c.effectLevel, 0, 2)
                || [0,1,2,4].indexOf(c.requestedSamples) < 0
                || typeof c.casEnabled !== 'boolean' || typeof c.motionFeedbackEnabled !== 'boolean'
                || typeof c.casStrength !== 'number' || !isFinite(c.casStrength)
                || c.casStrength < 0 || c.casStrength > 1) return null;
            return {preset:'custom',mode:'fixed',maxRenderHeight:value.maxRenderHeight,
                custom:{quality:c.quality,effectLevel:c.effectLevel,requestedSamples:c.requestedSamples,
                    casEnabled:c.casEnabled,casStrength:c.casStrength,motionFeedbackEnabled:c.motionFeedbackEnabled}};
        }
        if (!exactProperties(value, ['preset','mode','maxRenderHeight'])
            || ['balanced','performance','quality'].indexOf(value.preset) < 0
            || ['auto','fixed'].indexOf(value.mode) < 0
            || PERFORMANCE_HEIGHTS.indexOf(value.maxRenderHeight) < 0) return null;
        return {preset:value.preset, mode:value.mode, maxRenderHeight:value.maxRenderHeight};
    }
    function normalizePerformanceState(value) {
        if (!exactProperties(value, ['v','current','previous']) || value.v !== 1) return null;
        var current = normalizePerformanceConfig(value.current);
        var previous = value.previous === null ? null : normalizePerformanceConfig(value.previous);
        if (!current || (value.previous !== null && !previous)) return null;
        return {v:1, current:current, previous:previous};
    }
    function validGpuPreference(value) {
        return ['off','auto','on','eco'].indexOf(value) >= 0;
    }
    // 只读快照与已保存偏好分开。旧 Host 不暴露这组控件，缺测也不能推断显卡或补零。
    function normalizeGraphics(prefs) {
        var value = prefs.graphics;
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || !validGpuPreference(prefs.gpuPreference) || typeof prefs.displayMonitor !== 'boolean') return null;
        function label(text) {
            return typeof text === 'string' && !CONTROL_CHARACTERS.test(text) ? usableLabel(text) || null : null;
        }
        function rate(hz) {
            return typeof hz === 'number' && isFinite(hz) && hz >= 0 ? hz : null;
        }
        var result = {
            mode:validGpuPreference(value.mode) ? value.mode : null,
            safe:value.safe === true, status:label(value.status), source:label(value.source),
            adapter:label(value.adapter), player:label(value.player),
            freshHz:rate(value.freshHz), logicHz:rate(value.logicHz),
            gaps100:integer(value.gaps100, 0, Number.MAX_SAFE_INTEGER) ? value.gaps100 : null
        };
        // Optional detail fields. Retain the original shape for earlier hosts.
        if (value.reportAvailable !== undefined) result.reportAvailable = value.reportAvailable === true;
        ['ageSec','workingSetMiB','casSharpness','repeatPct'].forEach(function(key) {
            if (value[key] !== undefined) result[key] = key === 'repeatPct' && value[key] > 100 ? null : rate(value[key]);
        });
        ['newGaps100','width','height','outputWidth','outputHeight','requestedSamples','actualSamples','effectLevel'].forEach(function(key) {
            var min = /width|height/i.test(key) ? 1 : 0;
            if (value[key] !== undefined) result[key] = integer(value[key], min, Number.MAX_SAFE_INTEGER) ? value[key] : null;
        });
        ['casApplied','feedbackEnabled'].forEach(function(key) {
            if (value[key] !== undefined) result[key] = typeof value[key] === 'boolean' ? value[key] : null;
        });
        if (value.quality !== undefined)
            result.quality = ['LOW','MEDIUM','HIGH','BEST'].indexOf(value.quality) >= 0 ? value.quality : null;
        return result;
    }
    function hasPerformanceChanges(state, draft) {
        return !!(state && draft && JSON.stringify(normalizePerformanceConfig(state.current))
            !== JSON.stringify(normalizePerformanceConfig(draft)));
    }
    function recommendedPerformanceConfig(draft) {
        var value = normalizePerformanceConfig(draft);
        if (value && value.custom) return {preset:'balanced',mode:'auto',maxRenderHeight:value.maxRenderHeight};
        if (value) value.mode = 'auto';
        return value;
    }
    function selectPerformancePreset(draft, preset, prefs) {
        if (preset !== 'custom') return normalizePerformanceConfig({
            preset:preset,mode:draft.mode,maxRenderHeight:draft.maxRenderHeight
        });
        if (prefs.customPerformanceAvailable !== true) return null;
        // Start from the preset's first stage. A manually set cap always wins.
        var saved = prefs.performance && prefs.performance.current;
        var seed = {performance:[720,'LOW',1,0.27],balanced:[1080,'MEDIUM',0,0.25],quality:[1440,'HIGH',0,0.10]}[draft.preset];
        if (saved && saved.custom) return normalizePerformanceConfig({
            preset:'custom',mode:'fixed',maxRenderHeight:draft.maxRenderHeight,custom:saved.custom
        });
        if (!seed) return null;
        return normalizePerformanceConfig({preset:'custom',mode:'fixed',maxRenderHeight:draft.maxRenderHeight || seed[0],
            custom:{quality:seed[1],effectLevel:seed[2],requestedSamples:0,casEnabled:prefs.casEnabled,
                casStrength:seed[3],motionFeedbackEnabled:prefs.motionFeedbackEnabled}});
    }
    // A compact, versioned description of the requested fixed settings only.
    // No device, save, or session state is accepted from the clipboard.
    function performanceCode(draft) {
        var value = normalizePerformanceConfig(draft);
        if (!value || !value.custom) return '';
        var c = value.custom;
        return 'CF7Q1 ' + value.maxRenderHeight + 'p ' + c.quality + ' FX' + c.effectLevel
            + ' AA' + c.requestedSamples + ' CAS' + Number(c.casEnabled) + '@' + c.casStrength
            + ' MB' + Number(c.motionFeedbackEnabled);
    }
    function parsePerformanceCode(text) {
        if (typeof text !== 'string' || text.length > 96) return null;
        var m = /^CF7Q1 (\d{1,4})p (LOW|MEDIUM|HIGH) FX(\d) AA(\d) CAS([01])@(\d(?:\.\d+)?(?:e-\d+)?) MB([01])$/.exec(text.trim());
        if (!m) return null;
        return normalizePerformanceConfig({preset:'custom',mode:'fixed',maxRenderHeight:Number(m[1]),
            custom:{quality:m[2],effectLevel:Number(m[3]),requestedSamples:Number(m[4]),casEnabled:m[5] === '1',
                casStrength:Number(m[6]),motionFeedbackEnabled:m[7] === '1'}});
    }

    function normalizeFlashPreview(value) {
        var width = value && value.width;
        var height = value && value.height;
        var aspectError = integer(width, 1, 4096) && integer(height, 1, 2304)
            ? Math.abs(width * 9 - height * 16) : Infinity;
        if (!value || typeof value !== 'object' || value.v !== 1
            || value.source !== 'entry_flash_snapshot'
            || aspectError > 16
            || typeof value.dataUrl !== 'string' || value.dataUrl.length > 8388608
            || !/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(value.dataUrl)) return null;
        return {v:1, source:value.source, width:width, height:height,
            dataUrl:value.dataUrl};
    }

    function normalizeHitNumberPreview(value) {
        if (!value || typeof value !== 'object' || value.v !== 1) return null;
        var origin = typeof value.origin === 'string' ? value.origin.trim() : '';
        if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) return null;
        var width = value.width;
        var height = value.height;
        if (!integer(width, 256, 640) || !integer(height, 144, 360)
            || Math.abs(width * 9 - height * 16) > 16) return null;
        if (!Array.isArray(value.presets) || value.presets.length < 1 || value.presets.length > 12) return null;
        var presets = [];
        var seen = {};
        for (var i = 0; i < value.presets.length; i++) {
            var row = value.presets[i];
            if (!row || typeof row !== 'object' || !validOpaque(row.id) || seen[row.id]
                || typeof row.label !== 'string' || !row.label.trim()
                || typeof row.description !== 'string'
                || !integer(row.durationMs, 500, 60000)
                || !integer(row.representativeTimeMs, 0, row.durationMs)) return null;
            seen[row.id] = true;
            presets.push({
                id:row.id,
                label:row.label.trim(),
                description:row.description.trim(),
                durationMs:row.durationMs,
                representativeTimeMs:row.representativeTimeMs
            });
        }
        return {v:1, origin:origin, width:width, height:height, presets:presets};
    }

    function finiteInRange(value, min, max) {
        return typeof value === 'number' && isFinite(value) && value >= min && value <= max;
    }

    function normalizeCameraPreview(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || typeof value.available !== 'boolean'
            || !finiteInRange(value.stageWidth, 64, 8192)
            || !finiteInRange(value.stageHeight, 64, 8192)) return null;
        if (!value.available) {
            return {available:false, stageWidth:value.stageWidth, stageHeight:value.stageHeight};
        }
        if (!finiteInRange(value.viewWidth, 1, 8192)
            || !finiteInRange(value.viewHeight, 1, 8192)
            || !finiteInRange(value.bgWidth, 1, 1000000)
            || !finiteInRange(value.bgHeight, 1, 1000000)
            || !finiteInRange(value.entryX, -1000000, 1000000)
            || !finiteInRange(value.entryY, -1000000, 1000000)
            || !finiteInRange(value.entryScale, 0.05, 20)
            || !finiteInRange(value.targetX, -1000000, 1000000)
            || !finiteInRange(value.targetY, -1000000, 1000000)
            || typeof value.facingRight !== 'boolean'
            || !finiteInRange(value.biasX, -1000000, 1000000)
            || !finiteInRange(value.biasY, -1000000, 1000000)
            || !finiteInRange(value.minZoom, 0, 20)) return null;
        var viewport = null;
        if (value.viewport !== null && value.viewport !== undefined) {
            var vp = value.viewport;
            if (!vp || typeof vp !== 'object' || Array.isArray(vp)
                || !finiteInRange(vp.x, 0, 1) || !finiteInRange(vp.y, 0, 1)
                || !finiteInRange(vp.minX, -1000000, 0) || !finiteInRange(vp.minY, -1000000, 0)
                || !finiteInRange(vp.maxX, vp.minX, 0) || !finiteInRange(vp.maxY, vp.minY, 0)) return null;
            viewport = {x:vp.x, y:vp.y, minX:vp.minX, minY:vp.minY, maxX:vp.maxX, maxY:vp.maxY};
        }
        return {
            available:true,
            stageWidth:value.stageWidth,
            stageHeight:value.stageHeight,
            viewWidth:value.viewWidth,
            viewHeight:value.viewHeight,
            bgWidth:value.bgWidth,
            bgHeight:value.bgHeight,
            entryX:value.entryX,
            entryY:value.entryY,
            entryScale:value.entryScale,
            targetX:value.targetX,
            targetY:value.targetY,
            facingRight:value.facingRight,
            biasX:value.biasX,
            biasY:value.biasY,
            minZoom:value.minZoom,
            viewport:viewport
        };
    }

    /**
     * 与 AS2 HorizontalScroller.composeFrame() 同源的稳态镜头构图投影。
     * 输出基于 transform-origin: 0 0 的 translate(tx%, ty%) scale(r) 参数，
     * 严格复现角色朝向偏置、底部 64px 状态栏扣除、场景边界钳制与小图左上角贴齐。
     */
    function computeCameraPreviewTransform(options) {
        options = options || {};
        var basic = Number(options.basicZoomScale);
        if (!isFinite(basic) || basic < 0.5 || basic > 3) basic = 1;
        var dynamicOn = options.cameraZoomToggle === true;
        var dynamicMult = dynamicOn && finiteInRange(Number(options.dynamicMultiplier), 1, 2)
            ? Number(options.dynamicMultiplier) : 1;
        var camera = normalizeCameraPreview(options.camera);
        if (!camera || !camera.available) {
            var baseline = Number(options.fallbackEntryScale);
            if (!isFinite(baseline) || baseline < 0.05 || baseline > 20) baseline = 1;
            var fallbackEffective = basic * dynamicMult;
            var fallbackRelative = fallbackEffective / baseline;
            var stageW = camera ? camera.stageWidth : 1024;
            var stageH = camera ? camera.stageHeight : 576;
            return {
                mode:'fallback',
                basicScale:basic,
                effectiveScale:fallbackEffective,
                entryScale:baseline,
                relativeScale:fallbackRelative,
                translateXPct:(1 - fallbackRelative) * 50,
                translateYPct:(1 - fallbackRelative) * 50,
                targetWorldX:0,
                targetWorldY:0,
                clampedX:false,
                clampedY:false,
                pinnedX:false,
                pinnedY:false,
                hudBandPct:(64 / stageH) * 100,
                focusScreenXPct:50,
                focusScreenYPct:50
            };
        }
        var effectiveScale = basic * dynamicMult;
        if (dynamicOn && camera.minZoom > 0 && effectiveScale < camera.minZoom) {
            effectiveScale = camera.minZoom;
        }
        var viewW = camera.viewWidth;
        var viewH = camera.viewHeight;
        var effBgW = camera.bgWidth * effectiveScale;
        var effBgH = camera.bgHeight * effectiveScale;
        var minX = Math.ceil(viewW - effBgW);
        var maxX = 0;
        var minY = Math.ceil(viewH - effBgH);
        var maxY = 0;

        var halfScale = effectiveScale * 0.5;
        var directionOffset = 100 / (halfScale > 1 ? halfScale : 1);
        var tx = viewW * 0.5 + (camera.facingRight ? -directionOffset : directionOffset) + camera.biasX;
        var ty = viewH - 100 + camera.biasY;
        if (camera.viewport) {
            tx = viewW * camera.viewport.x;
            ty = viewH * camera.viewport.y;
            minX = Math.max(minX, Math.ceil(camera.viewport.minX * effectiveScale));
            minY = Math.max(minY, Math.ceil(camera.viewport.minY * effectiveScale));
            maxX = Math.max(minX, Math.floor(camera.viewport.maxX * effectiveScale));
            maxY = Math.max(minY, Math.floor(camera.viewport.maxY * effectiveScale));
        }

        var rawX = tx - camera.targetX * effectiveScale;
        var rawY = ty - camera.targetY * effectiveScale;
        var pinnedX = !(viewW < effBgW);
        var pinnedY = !(viewH < effBgH);
        var clampedXVal = pinnedX ? 0 : (rawX < minX ? minX : (rawX > maxX ? maxX : rawX));
        var clampedYVal = pinnedY ? 0 : (rawY < minY ? minY : (rawY > maxY ? maxY : rawY));
        var targetWorldX = clampedXVal < 0 ? ((clampedXVal - 0.5) | 0) : ((clampedXVal + 0.5) | 0);
        var targetWorldY = clampedYVal < 0 ? ((clampedYVal - 0.5) | 0) : ((clampedYVal + 0.5) | 0);

        var relativeScale = effectiveScale / camera.entryScale;
        var translateXStage = targetWorldX - relativeScale * camera.entryX;
        var translateYStage = targetWorldY - relativeScale * camera.entryY;
        var hudBandPx = Math.max(0, camera.stageHeight - viewH);
        return {
            mode:'as2_exact',
            basicScale:basic,
            effectiveScale:effectiveScale,
            entryScale:camera.entryScale,
            relativeScale:relativeScale,
            translateXPct:(translateXStage / camera.stageWidth) * 100,
            translateYPct:(translateYStage / camera.stageHeight) * 100,
            targetWorldX:targetWorldX,
            targetWorldY:targetWorldY,
            clampedX:!pinnedX && (rawX < minX || rawX > maxX),
            clampedY:!pinnedY && (rawY < minY || rawY > maxY),
            pinnedX:pinnedX,
            pinnedY:pinnedY,
            hudBandPct:(hudBandPx / camera.stageHeight) * 100,
            focusScreenXPct:((targetWorldX + camera.targetX * effectiveScale) / camera.stageWidth) * 100,
            focusScreenYPct:((targetWorldY + camera.targetY * effectiveScale) / camera.stageHeight) * 100
        };
    }

    function selectCheatHelpMarkdown(text, challengeMode) {
        text = String(text || '');
        if (!challengeMode) return text;
        var startMarker = '<!-- challenge-help:start -->';
        var endMarker = '<!-- challenge-help:end -->';
        var start = text.indexOf(startMarker);
        var end = text.indexOf(endMarker);
        if (start < 0 || end <= start) return '';
        return text.substring(start + startMarker.length, end).trim();
    }

    function RequestMux(options) {
        options = options || {};
        this._mux = new PanelRuntime.PanelRequestMux({
            send:options.send,
            setTimer:options.setTimer,
            clearTimer:options.clearTimer,
            timeoutMs:Number(options.timeoutMs) >= 100 ? Number(options.timeoutMs) : 12000,
            sessionNonce:String(options.sessionNonce || '').replace(/[^A-Za-z0-9._~-]/g, '').slice(0, 48) || undefined,
            callPrefix:'settings',
            router:options.router || PanelRuntime.sharedResponseRouter,
            validateSession:function(session) { return validOpaque(session.panelInstanceId); },
            createMessage:function(context) {
                var payload = PanelRuntime.copyOwn(context.payload);
                payload.v = 1;
                return {type:'panel', panel:'settings', domain:'settings', cmd:context.entry.cmd,
                    callId:context.entry.callId, panelInstanceId:context.session.panelInstanceId,
                    payload:payload};
            },
            validateResponse:function(data, entry) {
                return data && data.type === 'panel_resp' && data.domain === 'settings'
                    && data.cmd === entry.cmd && data.callId === entry.callId
                    && data.panelInstanceId === entry.session.panelInstanceId;
            },
            transformResponse:function(data, entry) {
                if (data.v === 2) {
                    var authority = parseAuthority(data);
                    if (authority) {
                        var flat = data.snapshot ? copy(data.snapshot) : {};
                        Object.keys(data).forEach(function(key) { flat[key] = data[key]; });
                        if (authority.state) { flat.revision=authority.state.revision;flat.migrationPending=authority.state.migrationPending; }
                        flat.applied=authority.outcome.applied;flat.durable=authority.outcome.durable;
                        flat.error=data.error || authority.outcome.error;flat.authorityFacts=authority;
                        return flat;
                    }
                    return {type:'panel_resp',panel:'settings',domain:'settings',cmd:entry.cmd,callId:entry.callId,
                        panelInstanceId:entry.session.panelInstanceId,success:false,error:'malformed_response',
                        requiresReconcile:requiresAuthorityReconcile(entry.cmd),clientSynthetic:true};
                }
                if (typeof data.success === 'boolean') return data;
                return {type:'panel_resp', panel:'settings', domain:'settings', cmd:entry.cmd,
                    callId:entry.callId, panelInstanceId:entry.session.panelInstanceId,
                    success:false, error:'malformed_response', clientSynthetic:true};
            },
            createSynthetic:function(context) {
                var response = {type:'panel_resp', panel:'settings', domain:'settings',
                    cmd:context.entry.cmd, callId:context.entry.callId,
                    panelInstanceId:context.session.panelInstanceId,
                    success:false, error:context.entry.cmd==='snapshot' && context.error==='client_timeout'
                        ? 'read_timeout' : context.error, clientSynthetic:true};
                if (context.error === 'client_timeout'
                    && requiresAuthorityReconcile(context.entry.cmd)) {
                    response.requiresReconcile = true;
                }
                return response;
            }
        });
    }
    RequestMux.prototype.openSession = function(panelInstanceId) {
        return this._mux.openSession({panelInstanceId:String(panelInstanceId || '')});
    };
    RequestMux.prototype.closeSession = function() { this._mux.closeSession(); };
    RequestMux.prototype.request = function(cmd, payload, options, callback) {
        cmd = String(cmd || '');
        if (!COMMAND.test(cmd)) return null;
        options = options || {};
        return this._mux.request(cmd, payload || {}, {
            kind:options.kind || cmd,
            latestWins:options.latestWins === true,
            singleFlight:options.singleFlight !== false,
            write:requiresAuthorityReconcile(cmd),
            sendError:'not_sent'
        }, callback);
    };
    RequestMux.prototype.retirePreview = function() { this._mux.cancelKind('preview'); };
    RequestMux.prototype.handleResponse = function(data) { return this._mux.handleResponse(data); };
    RequestMux.prototype.destroy = function() { this._mux.destroy(); };
    RequestMux.prototype.debugState = function() { return this._mux.debugState(); };

    function validateKeyDraft(rows, allowedCodes, baselineKeys) {
        if (!Array.isArray(rows) || rows.length !== KEY_IDS.length)
            return {valid:false, error:'invalid_count', indexes:[]};
        var allowed = null;
        if (Array.isArray(allowedCodes)) {
            allowed = {};
            for (var a = 0; a < allowedCodes.length; a++) {
                var item = allowedCodes[a];
                var code = item && typeof item === 'object' ? item.code : item;
                if (integer(code, 0, 255)) allowed[code] = true;
            }
        }
        var seen = {}, invalid = [], reserved = [], conflicts = [];
        for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            if (!row || row.id !== KEY_IDS[i] || !integer(row.keyCode, 0, 255)) {
                invalid.push(i); continue;
            }
            if (isReserved(row.keyCode) || (allowed && allowed[row.keyCode] !== true)) {
                var baseRow = Array.isArray(baselineKeys) ? baselineKeys[i] : null;
                var unchangedLegacy = !!(baseRow && baseRow.id === row.id && baseRow.keyCode === row.keyCode);
                if (!unchangedLegacy) reserved.push(i);
            }
            if (seen[row.keyCode] !== undefined) {
                conflicts.push(seen[row.keyCode]); conflicts.push(i);
            }
            seen[row.keyCode] = i;
        }
        var error = invalid.length ? 'invalid_binding'
            : reserved.length ? 'reserved_key' : conflicts.length ? 'key_conflict' : '';
        var affected = invalid.concat(reserved, conflicts).filter(function(value, index, all) {
            return all.indexOf(value) === index;
        }).sort(function(a, b) { return a - b; });
        if (error) return {valid:false, error:error, indexes:affected};
        return {valid:true, error:'', indexes:[]};
    }

    function validateKeyCandidate(rows, index, code, allowedCodes) {
        if (!Array.isArray(rows) || rows.length !== KEY_IDS.length
            || !integer(index, 0, KEY_IDS.length - 1) || !integer(code, 0, 255))
            return {valid:false, error:'invalid_binding', indexes:integer(index, 0, KEY_IDS.length - 1) ? [index] : []};
        var allowed = null;
        if (Array.isArray(allowedCodes)) {
            allowed = {};
            for (var a = 0; a < allowedCodes.length; a++) {
                var item = allowedCodes[a];
                var candidateCode = item && typeof item === 'object' ? item.code : item;
                if (integer(candidateCode, 0, 255)) allowed[candidateCode] = true;
            }
        }
        if (isReserved(code) || (allowed && allowed[code] !== true))
            return {valid:false, error:'reserved_key', indexes:[index]};
        for (var i = 0; i < rows.length; i++) {
            if (i !== index && rows[i] && integer(rows[i].keyCode, 0, 255)
                && rows[i].keyCode === code)
                return {valid:false, error:'key_conflict', indexes:[i,index].sort(function(a,b){return a-b;})};
        }
        return {valid:true, error:'', indexes:[]};
    }

    function parseAuthority(response) {
        if (!response || response.v!==2 || !validOpaque(response.contextId) || !validOpaque(response.saveOwnerId)
            || !validOpaque(response.authorityEpoch) || typeof response.success!=='boolean' || typeof response.requiresReconcile!=='boolean'
            || ['allowed','blocked_by_operation','blocked_by_metadata','blocked_by_context'].indexOf(response.writeAdmission)<0
            || !Array.isArray(response.warnings) || !response.outcome
            || response.reconcileAvailable!==undefined && typeof response.reconcileAvailable!=='boolean') return null;
        var state=response.state, out=response.outcome;
        if (['none','not_applied','applied','unknown'].indexOf(out.applyState)<0 || typeof out.durable!=='boolean'
            || ['none','not_sent','in_flight','returned_unconfirmed','confirmed','unknown'].indexOf(out.attemptState)<0
            || ['none','archive_confirmed','cold_read_current'].indexOf(out.confirmation)<0
            || ['none','applied','not_applied','unresolved'].indexOf(out.resolution)<0
            || (out.error!==null && typeof out.error!=='string')) return null;
        if (out.applyState==='applied' ? out.applied!==true : out.applyState==='not_applied' ? out.applied!==false : out.applied!==null) return null;
        if (out.applyState==='none') {
            if (out.operationToken!==null || out.targetStateToken!==null || out.saveAttemptId!==null || out.sourceAuthorityEpoch!==null
                || out.originMutationRequestDigest!==null || out.durable || out.attemptState!=='none' || out.confirmation!=='none') return null;
        } else if (!validOpaque(out.operationToken) || !validOpaque(out.targetStateToken) || !validOpaque(out.saveAttemptId)
            || !validOpaque(out.sourceAuthorityEpoch) || !/^[0-9a-f]{64}$/.test(out.originMutationRequestDigest || '')) return null;
        if (out.durable ? (out.applyState!=='applied' || ['confirmed','not_sent'].indexOf(out.attemptState)<0 || out.confirmation==='none')
            : (out.attemptState==='confirmed' || out.confirmation!=='none')) return null;
        if (out.applyState==='unknown' && (out.durable || out.resolution!=='unresolved')
            || out.applyState==='not_applied' && (out.resolution!=='not_applied' || ['none','not_sent'].indexOf(out.attemptState)<0)
            || out.applyState==='applied' && out.resolution!=='applied') return null;
        if (state!==null && (!state || !integer(state.revision,0,9007199254740991) || !validOpaque(state.stateToken)
            || typeof state.durable!=='boolean' || typeof state.needsSaveRetry!=='boolean' || typeof state.migrationPending!=='boolean'
            || ['confirmed','unconfirmed','unknown'].indexOf(state.persistenceState)<0
            || ['none','archive_confirmed','cold_read_current'].indexOf(state.confirmation)<0
            || state.durable!==(state.persistenceState==='confirmed') || state.durable===(state.confirmation==='none'))) return null;
        if (state===null && (response.snapshot!==null || response.warnings.indexOf('current_authority_unavailable')<0)) return null;
        if (state && ((response.requiresReconcile || response.writeAdmission!=='allowed') && state.needsSaveRetry
            || out.applyState!=='none' && state.stateToken===out.targetStateToken && state.durable!==out.durable)) return null;
        return {contextId:response.contextId,saveOwnerId:response.saveOwnerId,authorityEpoch:response.authorityEpoch,
            state:copy(state),outcome:copy(out),requiresReconcile:response.requiresReconcile,
            reconcileAvailable:response.reconcileAvailable===true
                || response.reconcileAvailable===undefined && validOpaque(out.operationToken) && validOpaque(out.saveAttemptId),
            writeAdmission:response.writeAdmission,warnings:copy(response.warnings),operation:response.operation || response.cmd};
    }
    function sameAuthority(a, b) {
        return a === b || !!(a && b && a.contextId === b.contextId && a.saveOwnerId === b.saveOwnerId
            && a.authorityEpoch === b.authorityEpoch);
    }
    function reduceAuthority(previous, response) {
        var next=response && (response.authorityFacts || parseAuthority(response));
        if (!next) {
            if (previous && response && response.requiresReconcile===true) {
                next=copy(previous);next.requiresReconcile=true;next.writeAdmission='blocked_by_operation';
                if(next.state)next.state.needsSaveRetry=false;return next;
            }
            return previous;
        }
        next=copy(next);
        if (sameAuthority(previous, next)) {
            // An observation has no historical operation outcome. Do not erase the
            // exact previous result while adopting its separately observed state.
            if(next.outcome.applyState==='none' && previous.outcome.applyState!=='none')next.outcome=copy(previous.outcome);
            if (previous.state && next.state && (next.state.revision<previous.state.revision
                || next.state.stateToken===previous.state.stateToken && previous.state.durable && !next.state.durable)) next.state=copy(previous.state);
            if (previous.outcome.durable && previous.outcome.operationToken===next.outcome.operationToken && !next.outcome.durable)
                next.outcome=copy(previous.outcome);
            if (next.operation!=='reconcile' && previous.requiresReconcile)next.requiresReconcile=true;
        }
        if(next.requiresReconcile && next.state)next.state.needsSaveRetry=false;
        return next;
    }
    function persistenceView(authority, hasDraft) {
        if (!authority) return {text:'设置已同步；此版本未提供保存确认。',canApply:true,canSave:false,canReconcile:false};
        var state=authority.state, allowed=authority.writeAdmission==='allowed' && !authority.requiresReconcile;
        var confirmed=state && state.durable===true;
        var retry=state && state.needsSaveRetry===true && allowed;
        var canReconcile=authority.reconcileAvailable===true && (authority.requiresReconcile || !allowed);
        var text=authority.requiresReconcile ? (canReconcile ? '上次操作结果尚未核对；请先核对状态。' : '当前保存入口已锁定；请重新同步设置。')
            : confirmed && allowed && hasDraft ? '上次应用的设置已保存，草稿尚未应用。'
            : confirmed ? (allowed ? '当前设置已保存。' : '设置已保存；状态通知尚未完成。')
            : retry ? '设置已生效，保存尚未确认；可只重试保存。'
            : !allowed ? (canReconcile ? '当前保存入口已锁定；可查看并核对状态。' : '当前保存入口不可用；请重新同步设置。')
            : '当前设置尚未取得保存确认。';
        return {text:text,canApply:!!(allowed && state && !state.needsSaveRetry),canSave:!!retry,
            canReconcile:canReconcile};
    }
    function normalizeSnapshot(response) {
        if (response && response.v===2) {
            if(response.success!==true || !response.snapshot || !response.state || !parseAuthority(response)
                || !response.snapshot.settings || !Object.prototype.hasOwnProperty.call(response.snapshot.settings,'levelUpPolicy')) return null;
            var projected=copy(response.snapshot);projected.v=1;projected.success=true;
            projected.revision=response.state.revision;projected.migrationPending=response.state.migrationPending;
            projected.hostPrefs=response.hostPrefs;response=projected;
        }
        if (!response || response.success !== true || response.v !== 1
            || response.keySchemaVersion !== 2
            || !integer(response.revision, 0, 9007199254740991)
            || !response.settings || typeof response.settings !== 'object'
            || !Array.isArray(response.keys) || response.keys.length !== KEY_IDS.length
            || !Array.isArray(response.defaultKeys) || response.defaultKeys.length !== KEY_IDS.length
            || !Array.isArray(response.allowedKeyCodes)
            || !response.hostPrefs || typeof response.hostPrefs !== 'object'
            || typeof response.keyMigrationNotice !== 'string'
            || response.keyMigrationNotice.length > 160
            || CONTROL_CHARACTERS.test(response.keyMigrationNotice)) return null;
        var keys = [];
        for (var i = 0; i < KEY_IDS.length; i++) {
            var row = response.keys[i];
            if (!row || row.id !== KEY_IDS[i] || !integer(row.keyCode, 0, 255)) return null;
            keys.push({id:row.id, label:usableLabel(row.label, row.id), keyCode:row.keyCode,
                keyName:String(row.keyName || row.keyCode)});
            var defaultRow = response.defaultKeys[i];
            if (!defaultRow || defaultRow.id !== KEY_IDS[i]
                || !integer(defaultRow.keyCode, 0, 255)) return null;
        }
        for (var a = 0; a < response.allowedKeyCodes.length; a++) {
            var allowedRow = response.allowedKeyCodes[a];
            if (!allowedRow || !integer(allowedRow.code, 0, 255)
                || typeof allowedRow.name !== 'string') return null;
        }
        var settings = copy(response.settings);
        var hostPrefs = copy(response.hostPrefs);
        hostPrefs.imageEnhancementAvailable = typeof hostPrefs.casEnabled === 'boolean'
            && typeof hostPrefs.motionFeedbackEnabled === 'boolean';
        hostPrefs.casEnabled = typeof hostPrefs.casEnabled === 'boolean' ? hostPrefs.casEnabled : true;
        hostPrefs.motionFeedbackEnabled = hostPrefs.motionFeedbackEnabled === true;
        hostPrefs.performance = normalizePerformanceState(response.hostPrefs.performance);
        hostPrefs.graphics = normalizeGraphics(hostPrefs);
        hostPrefs.mouseAimAvailable = ['off','left','both'].indexOf(hostPrefs.mouseFireMode) >= 0
            && ['off','fire','aim'].indexOf(hostPrefs.mouseTurnMode) >= 0
            && typeof hostPrefs.mouseSwap === 'boolean';
        hostPrefs.disableHitTurnAvailable = typeof hostPrefs.disableHitTurn === 'boolean';
        hostPrefs.disableHitTurn = hostPrefs.disableHitTurn === true;
        hostPrefs.hudMotionMode = ['full','reduced','static'].indexOf(hostPrefs.hudMotionMode) >= 0 ? hostPrefs.hudMotionMode : 'full';
        return {revision:response.revision, settings:settings, keys:keys,
            defaultKeys:copy(response.defaultKeys), allowedKeyCodes:copy(response.allowedKeyCodes),
            hostPrefs:hostPrefs, challengeMode:response.challengeMode === true,
            modeLabel:String(response.modeLabel || '未知'),
            cheatHelp:Array.isArray(response.cheatHelp) ? copy(response.cheatHelp) : [],
            forceControls:response.forceControls && typeof response.forceControls === 'object'
                ? copy(response.forceControls) : {},
            cameraPreview:normalizeCameraPreview(response.cameraPreview),
            previewActive:response.previewActive === true,
            migrationPending:response.migrationPending === true,
            keyMigrationNotice:response.keyMigrationNotice,
            dayNightClock:normalizeDayNightClock(response.dayNightClock),
            growthPolicy:normalizeGrowthPolicy(response.growthPolicy)};
    }
    // Preference stays in settings; this is only the effective policy at the current scene boundary.
    function normalizeGrowthPolicy(value) {
        if (!value || (value.effective !== 'immediate' && value.effective !== 'transition')) return null;
        var normalized = {effective:value.effective};
        if (value.reason === 'battle' || value.reason === 'non_battle' || value.reason === 'immediate') {
            normalized.reason = value.reason;
        }
        return normalized;
    }
    // 只读展示；缺失或畸形时返回 null，不影响快照可用性。
    function normalizeDayNightClock(value) {
        if (!value || typeof value !== 'object') return null;
        var current = integer(value.currentMinutes, 0, 1439) ? value.currentMinutes : null;
        var frozen = integer(value.frozenMinutes, 0, 1439) ? value.frozenMinutes : null;
        return {currentMinutes:current, frozenMinutes:frozen, sceneHold:value.sceneHold === true};
    }
    // 三态模式与两个既有存档设置的双向映射；恒昼同时清除暂停，避免重开时意外定格（D12）。
    function dayNightMode(settings) {
        if (!settings || settings['开启昼夜系统'] !== true) return 'always_day';
        return settings['暂停昼夜系统'] === true ? 'frozen' : 'flowing';
    }
    function applyDayNightMode(settings, mode) {
        settings['开启昼夜系统'] = mode !== 'always_day';
        settings['暂停昼夜系统'] = mode === 'frozen';
        return settings;
    }

    function gameDraft(snapshot) {
        return {settings:copy(snapshot.settings), keys:copy(snapshot.keys)};
    }
    function applyPayload(snapshot, draft) {
        return {v:1, keySchemaVersion:2,
            expectedRevision:snapshot.revision, settings:copy(draft.settings),
            keys:draft.keys.map(function(row) { return {id:row.id, keyCode:row.keyCode}; })};
    }
    function hasGameChanges(snapshot, draft) {
        return JSON.stringify(snapshot.settings) !== JSON.stringify(draft.settings)
            || JSON.stringify(snapshot.keys.map(function(row) { return [row.id,row.keyCode]; }))
                !== JSON.stringify(draft.keys.map(function(row) { return [row.id,row.keyCode]; }));
    }
    function countGameChanges(snapshot, draft) {
        if (!snapshot || !draft) return 0;
        var count = 0;
        var keys = Object.keys(snapshot.settings || {});
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (JSON.stringify(snapshot.settings[key]) !== JSON.stringify(draft.settings[key])) count++;
        }
        var snapKeys = snapshot.keys || [];
        var draftKeys = draft.keys || [];
        for (var k = 0; k < Math.min(snapKeys.length, draftKeys.length); k++) {
            if (snapKeys[k].keyCode !== draftKeys[k].keyCode) count++;
        }
        return count;
    }
    function keyLabel(code, allowedCodes) {
        for (var i = 0; i < (allowedCodes || []).length; i++)
            if (Number(allowedCodes[i].code) === Number(code)) return String(allowedCodes[i].name || code);
        return String(code);
    }

    return {RequestMux:RequestMux, KEY_IDS:KEY_IDS.slice(), isReservedKey:isReserved,
        parseAuthority:parseAuthority,sameAuthority:sameAuthority,reduceAuthority:reduceAuthority,persistenceView:persistenceView,
        validateKeyDraft:validateKeyDraft, validateKeyCandidate:validateKeyCandidate,
        normalizeSnapshot:normalizeSnapshot, normalizeFlashPreview:normalizeFlashPreview,
        normalizeHitNumberPreview:normalizeHitNumberPreview,
        normalizeCameraPreview:normalizeCameraPreview,
        computeCameraPreviewTransform:computeCameraPreviewTransform,
        normalizePerformanceConfig:normalizePerformanceConfig,
        normalizePerformanceState:normalizePerformanceState,
        validGpuPreference:validGpuPreference,
        hasPerformanceChanges:hasPerformanceChanges,
        recommendedPerformanceConfig:recommendedPerformanceConfig,
        selectPerformancePreset:selectPerformancePreset,
        performanceCode:performanceCode, parsePerformanceCode:parsePerformanceCode,
        PERFORMANCE_HEIGHTS:PERFORMANCE_HEIGHTS.slice(),
        selectCheatHelpMarkdown:selectCheatHelpMarkdown,
        gameDraft:gameDraft, applyPayload:applyPayload, hasGameChanges:hasGameChanges,
        countGameChanges:countGameChanges,
        normalizeGrowthPolicy:normalizeGrowthPolicy, normalizeDayNightClock:normalizeDayNightClock, dayNightMode:dayNightMode, applyDayNightMode:applyDayNightMode,
        keyLabel:keyLabel, copy:copy};
});
