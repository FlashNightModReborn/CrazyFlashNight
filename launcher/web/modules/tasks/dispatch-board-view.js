(function(global) {
    'use strict';

    var _cfg;
    var _pane;
    var _session = 0;
    var _boardId = '';
    var _skin = 'first-defense';
    var _entries = [];
    var _selectedTaskId = null;
    var _detail = null;
    var _recruitRoute = [];
    var _recruitDeleteArmed = false;
    var _recruitLoadout = {};
    var _recruitSkills = {};
    var _recruitQuickSkills = [];

    var SKINS = {
        'first-defense': {
            eyebrow: 'FIRST DEFENSE LINE',
            title: '第一防线前线调度板',
            subtitle: '公开登记 · 按单行动 · 按线接应'
        }
    };

    function install(config) {
        _cfg = config || {};
        _pane = _cfg.paneEl;
        if (_pane) {
            _pane.addEventListener('click', onClick);
            _pane.addEventListener('change', onChange);
        }
    }

    function open(initData) {
        _session++;
        _boardId = String(initData && initData.boardId || 'first_defense');
        _skin = String(initData && initData.skin || 'first-defense');
        _entries = [];
        _selectedTaskId = null;
        _detail = null;
        renderShell(true);

        var requestSession = _session;
        _cfg.send('dispatchBoardSnapshot', { boardId: _boardId }, function(data) {
            if (requestSession !== _session) return;
            if (!data || !data.success) {
                renderError('调度目录暂时无法读取');
                return;
            }
            _entries = data.entries || [];
            renderShell(false);
            if (_entries.length) selectTask(_entries[0].taskId);
        });
    }

    function close() {
        _session++;
        _entries = [];
        _selectedTaskId = null;
        _detail = null;
        _recruitRoute = [];
        _recruitDeleteArmed = false;
        _recruitLoadout = {};
        _recruitSkills = {};
        _recruitQuickSkills = [];
        if (_pane) _pane.innerHTML = '';
    }

    function renderShell(loading) {
        if (!_pane) return;
        var meta = SKINS[_skin] || SKINS['first-defense'];
        _pane.setAttribute('data-board-skin', _skin);
        _pane.innerHTML = '' +
            '<div class="dispatch-shell">' +
                '<header class="dispatch-header">' +
                    '<div class="dispatch-heading">' +
                        '<span class="dispatch-eyebrow">' + esc(meta.eyebrow) + '</span>' +
                        '<strong class="dispatch-title">' + esc(meta.title) + '</strong>' +
                        '<span class="dispatch-subtitle">' + esc(meta.subtitle) + '</span>' +
                    '</div>' +
                    '<div class="dispatch-header-status"><span class="dispatch-live-dot"></span>线路在线</div>' +
                    '<button class="dispatch-close" type="button" title="关闭" aria-label="关闭">✕</button>' +
                '</header>' +
                '<div class="dispatch-body">' +
                    '<aside class="dispatch-index">' +
                        '<div class="dispatch-index-head"><span>行动与战例</span><b>' + (loading ? '…' : _entries.length) + '</b></div>' +
                        '<div class="dispatch-entry-list">' + (loading ? loadingHtml() : entriesHtml()) + '</div>' +
                        '<div class="dispatch-protocol">目标、路线、接应和报酬全部公开登记。未上板的行动不计入防线调度。</div>' +
                    '</aside>' +
                    '<main class="dispatch-detail">' +
                        (loading ? '<div class="dispatch-detail-empty">正在同步前线记录…</div>' : emptyDetailHtml()) +
                    '</main>' +
                '</div>' +
            '</div>';
    }

    function loadingHtml() {
        return '<div class="dispatch-entry-loading"><i></i><i></i><i></i></div>';
    }

    function entriesHtml() {
        if (!_entries.length) return '<div class="dispatch-entry-empty">当前没有已经登记的行动</div>';
        var html = '';
        for (var i = 0; i < _entries.length; i++) {
            var entry = _entries[i] || {};
            var selected = String(entry.taskId) === String(_selectedTaskId);
            var stateClass = entry.replay ? ' is-replay' : (entry.active ? ' is-active' : ' is-available');
            html += '<button type="button" class="dispatch-entry' + stateClass + (selected ? ' selected' : '') + '" data-task-id="' + attr(entry.taskId) + '">' +
                '<span class="dispatch-entry-pin" aria-hidden="true"></span>' +
                '<span class="dispatch-entry-kind">' + esc(entry.replay ? '复盘案例' : (entry.active ? '执行中' : '待登记')) + '</span>' +
                '<strong>' + esc(entry.title || ('任务 ' + entry.taskId)) + '</strong>' +
                '<span class="dispatch-entry-route">' + esc(entry.stageName || '路线待确认') + '</span>' +
                '<span class="dispatch-entry-order">NO.' + padOrder(entry.order, i + 1) + '</span>' +
            '</button>';
        }
        return html;
    }

    function emptyDetailHtml() {
        if (!_entries.length) {
            return '<div class="dispatch-detail-empty"><strong>线路安静</strong><span>新的求援和行动记录会在登记后出现在这里。</span></div>';
        }
        return '<div class="dispatch-detail-empty">从左侧选择一项委托</div>';
    }

    function renderError(message) {
        if (!_pane) return;
        var detail = _pane.querySelector('.dispatch-detail');
        var list = _pane.querySelector('.dispatch-entry-list');
        if (list) list.innerHTML = '<div class="dispatch-entry-empty">目录读取失败</div>';
        if (detail) detail.innerHTML = '<div class="dispatch-detail-empty is-error">' + esc(message) + '</div>';
    }

    function selectTask(taskId) {
        if (taskId == null || isBusy()) return;
        _recruitDeleteArmed = false;
        _selectedTaskId = taskId;
        _detail = null;
        refreshEntrySelection();
        var detailPane = _pane && _pane.querySelector('.dispatch-detail');
        if (detailPane) detailPane.innerHTML = '<div class="dispatch-detail-empty">正在调取任务简报…</div>';

        var requestSession = _session;
        var requestTaskId = taskId;
        _cfg.send('dispatchBoardDetail', { boardId: _boardId, taskId: requestTaskId }, function(data) {
            if (requestSession !== _session || String(requestTaskId) !== String(_selectedTaskId)) return;
            if (!data || !data.success || !data.detail) {
                renderDetailError((data && data.error) || 'detail_failed');
                return;
            }
            _detail = data.detail;
            _recruitRoute = _detail.kind === 'wasteland-recruit' && _detail.wasteland && Array.isArray(_detail.wasteland.route)
                ? _detail.wasteland.route.slice() : [];
            _recruitLoadout = _detail.kind === 'wasteland-recruit' ? {} : _recruitLoadout;
            _recruitSkills = {};
            _recruitQuickSkills = [];
            if (_detail.kind === 'wasteland-recruit') {
                var recruitBrief = _detail.wasteland || {}, recruitSkills = recruitBrief.skills || [];
                for (var skillIndex = 0; skillIndex < recruitSkills.length; skillIndex++)
                    _recruitSkills[recruitSkills[skillIndex].name] = Number(recruitSkills[skillIndex].level || 0);
                for (var quickIndex = 0; quickIndex < 12; quickIndex++)
                    _recruitQuickSkills.push(Array.isArray(recruitBrief.quickSkills) && typeof recruitBrief.quickSkills[quickIndex] === 'string'
                        ? recruitBrief.quickSkills[quickIndex] : '');
            }
            renderDetail();
            if (_detail.kind !== 'wasteland-recruit') requestBriefing(requestTaskId, requestSession);
        });
    }

    function refreshEntrySelection() {
        var list = _pane && _pane.querySelector('.dispatch-entry-list');
        if (!list) return;
        list.innerHTML = entriesHtml();
    }

    function renderDetail() {
        var detailPane = _pane && _pane.querySelector('.dispatch-detail');
        if (!detailPane || !_detail) return;
        if (_detail.kind === 'wasteland-recruit') { renderRecruitDetail(detailPane); return; }
        var status = _detail.replay ? '已结案，可复盘' : (_detail.active ? '已登记，可出击' : '等待前治安官登记');
        var difficulty = _detail.stageDifficulty || '';
        var infoHtml = global.MissionBriefView && global.MissionBriefView.render
            ? global.MissionBriefView.render({
                detail: _detail,
                difficulty: difficulty,
                statusLabel: status,
                limits: _detail.normalLimits || [],
                limitsHtml: _cfg.limitsHtml,
                rewardsHtml: _cfg.rewardsHtml,
                escHtml: _cfg.escHtml,
                dialogueHtml: _cfg.dialogueHtml,
                dialogueMode: _cfg.getDialogueMode(),
                dialogueButtonText: _cfg.dialogueModeButtonText(),
                rewardsTitle: _detail.replay ? '首次结案奖励' : '任务奖励'
            })
            : '<div class="dispatch-detail-empty">任务简报组件未加载</div>';
        var canEnter = _detail.canEnter === true;
        var buttonLabel = canEnter ? (_detail.replay ? '进入战例复盘' : '按登记路线出击') : (_detail.active || _detail.replay ? '关卡尚未就绪' : '先向前治安官登记');
        var actionNote = _detail.replay
            ? '复盘不会重复结算任务奖励；关卡内收益仍按关卡规则处理。'
            : (_detail.blockReason || '出击后由任务系统按登记难度验收。');
        detailPane.innerHTML = '<div class="dispatch-brief-scroll">' + infoHtml + '</div>' +
            '<footer class="dispatch-actions">' +
                '<div class="dispatch-action-note">' + esc(actionNote) + '</div>' +
                '<button class="dispatch-enter" type="button"' + (canEnter ? '' : ' disabled') + '>' + esc(buttonLabel) + '</button>' +
            '</footer>';
    }

    function recruitMap(id) {
        var maps = _detail && _detail.wasteland && _detail.wasteland.maps || [];
        for (var i = 0; i < maps.length; i++) if (String(maps[i].id) === String(id)) return maps[i];
        return null;
    }

    function recruitOptions() {
        var brief = _detail.wasteland || {};
        var source = _recruitRoute.length ? (recruitMap(_recruitRoute[_recruitRoute.length - 1]) || {}).next || [] : brief.starts || [];
        return source.filter(function(id) { return _recruitRoute.indexOf(id) < 0 && recruitMap(id); });
    }

    function recruitCost() {
        var brief = _detail.wasteland || {}, prices = brief.prices || [], cost = Number(brief.recruitFee || 0);
        for (var i = 0; i < prices.length; i++) cost += Number(prices[i].price || 0) * Number(_recruitLoadout[prices[i].name] || 0);
        var skills = brief.skills || [];
        for (i = 0; i < skills.length; i++) {
            var skill = skills[i], base = Number(skill.level || 0), target = Number(_recruitSkills[skill.name] || 0);
            if (target <= base) continue;
            cost += base === 0 ? Number(skill.learnCost || 0) + (target - 1) * Number(skill.upgradeCost || 0)
                : (target - base) * Number(skill.upgradeCost || 0);
        }
        return cost;
    }

    function recruitLoadoutHtml(brief) {
        if (brief.resume || !(brief.prices instanceof Array) || !brief.prices.length) return '';
        var html = '<div class="recruit-loadout"><div class="recruit-loadout-title">局前药品配置 <b>仅药品，不可换装</b></div>';
        for (var i = 0; i < brief.prices.length; i++) {
            var item = brief.prices[i], count = Number(_recruitLoadout[item.name] || 0);
            html += '<div class="recruit-loadout-row"><span>' + esc(item.name) + '<small>' + esc(item.price) + ' 金币/个</small></span>' +
                '<button type="button" data-recruit-drug="' + attr(item.name) + '" data-recruit-delta="-1">−</button>' +
                '<strong>' + count + '</strong>' +
                '<button type="button" data-recruit-drug="' + attr(item.name) + '" data-recruit-delta="1">+</button></div>';
        }
        return html + '</div>';
    }

    function recruitSkillsHtml(brief) {
        if (brief.resume || !(brief.skills instanceof Array) || !brief.skills.length) return '';
        var html = '<div class="recruit-skills"><div class="recruit-loadout-title">技能成长与键位 <b>学习/升级永久保留 · 调键免费</b></div>';
        for (var i = 0; i < brief.skills.length; i++) {
            var skill = brief.skills[i], base = Number(skill.level || 0), target = Number(_recruitSkills[skill.name] || 0);
            var locked = Number((brief.actor || {}).level || 1) < Number(skill.unlockLevel || 1);
            var selectedSlot = 0;
            for (var q = 0; q < 12; q++) if (_recruitQuickSkills[q] === skill.name) selectedSlot = q + 1;
            html += '<div class="recruit-skill-row"><div class="recruit-skill-name"><strong>' + esc(skill.name) + '</strong>' +
                '<small>' + (locked && base === 0 ? esc(skill.unlockLevel) + ' 级解锁' : '学习 ' + esc(skill.learnCost) + ' · 升级 ' + esc(skill.upgradeCost) + '/级') + '</small></div>' +
                '<div class="recruit-skill-level"><button type="button" data-recruit-skill="' + attr(skill.name) + '" data-recruit-delta="-1"' + (target <= base ? ' disabled' : '') + '>−</button>' +
                '<span>Lv.' + base + (target > base ? ' → ' + target : '') + '</span>' +
                '<button type="button" data-recruit-skill="' + attr(skill.name) + '" data-recruit-delta="1"' + (locked || target >= Number(skill.maxLevel || 10) ? ' disabled' : '') + '>+</button></div>' +
                '<select data-recruit-skill-key="' + attr(skill.name) + '" aria-label="' + attr(skill.name) + '键位"' + (target > 0 ? '' : ' disabled') + '><option value="0">未配置键位</option>';
            for (var slot = 1; slot <= 12; slot++) {
                var key = (brief.quickKeys || [])[slot - 1] || {slot:slot, label:String(slot)};
                html += '<option value="' + slot + '"' + (selectedSlot === slot ? ' selected' : '') + '>' + esc(key.label || key.slot) + '</option>';
            }
            html += '</select></div>';
        }
        return html + '</div>';
    }

    function renderRecruitDetail(detailPane) {
        var brief = _detail.wasteland || {};
        var actor = brief.actor || {};
        var routeNames = _recruitRoute.map(function(id) { var map = recruitMap(id); return map ? map.title : String(id); });
        var complete = brief.resume === true || _recruitRoute.length === Number(brief.routeLength || 6);
        var options = brief.resume || complete ? [] : recruitOptions();
        var optionHtml = '';
        for (var i = 0; i < options.length; i++) {
            var map = recruitMap(options[i]);
            optionHtml += '<button type="button" class="recruit-route-option" data-recruit-map="' + attr(map.id) + '">' +
                '<span>第 ' + (_recruitRoute.length + 1) + ' 段</span><strong>' + esc(map.title) + '</strong><small>' + esc(map.source.replace(/\.xml$/i, '')) + '</small></button>';
        }
        var cost = brief.resume ? 0 : recruitCost(), money = Number(brief.money || 0);
        var enabled = brief.ready === true && brief.canSwitch === true && complete && money >= cost;
        var status = brief.resume ? (_recruitDeleteArmed ? '未完成的招募将被放弃，已完成的招募会正常结算' : '继续上次招募，已完成的招募会直接结算') :
            complete ? '路线已闭合。本次费用 ' + cost + ' 金币，当前 ' + money + '；完成约三次出征后毕业。' : '请选择下一段；只能前往当前出口的合法后继。点击已选路段可从那里移除重选。';
        if (complete && money < cost) status = '金币不足：本次需要 ' + cost + '，当前 ' + money + '。';
        detailPane.innerHTML = '<div class="recruit-scroll">' +
            '<div class="recruit-heading"><span class="dispatch-eyebrow">WASTELAND RECRUITMENT</span><h2>废城独行招募</h2><p>随机新手 · 单人出战 · 20级转为可雇佣佣兵</p></div>' +
            '<div class="recruit-actor"><div><span>姓名</span><strong>' + esc(actor.name || '生成中') + '</strong></div>' +
            '<div><span>性别</span><strong>' + esc(actor.gender || '—') + '</strong></div>' +
            '<div><span>身高</span><strong>' + esc(actor.height || '—') + ' cm</strong></div>' +
            '<div><span>等级</span><strong>' + (brief.resume ? '按存档恢复' : 'Lv.' + Number(actor.level || 1)) + '</strong></div></div>' +
            '<div class="recruit-route"><div class="recruit-route-title">路线草案 <b>' + _recruitRoute.length + ' / ' + esc(brief.routeLength || 6) + '</b></div>' +
            '<ol>' + (routeNames.length ? routeNames.map(function(name, index) {
                var label = '<span>' + (index + 1) + '</span><strong>' + esc(name) + '</strong>';
                return '<li>' + (brief.resume ? label : '<button type="button" class="recruit-route-item" data-recruit-backtrack="' + index + '" title="移除此段及后续路线，从这里重选">' + label + '<small>从此重选</small></button>') + '</li>';
            }).join('') : '<li class="is-empty">尚未选择入口</li>') + '</ol></div>' +
            '<div class="recruit-options">' + optionHtml + '</div>' + recruitSkillsHtml(brief) + recruitLoadoutHtml(brief) + '</div>' +
            '<footer class="dispatch-actions"><div class="dispatch-action-note">' + esc(status) + '</div>' +
            (brief.resume ? '<button class="recruit-delete" type="button">' + (_recruitDeleteArmed ? '确认结束本局' : '结束本次招募') + '</button>' : '') +
            '<button class="dispatch-enter recruit-start" type="button"' + (enabled ? '' : ' disabled') + '>' + (brief.resume ? '继续本次招募' : '按此路线出发') + '</button></footer>';
    }

    function showRecruitSettlement(data, brief) {
        if (!data || data.success !== true || data.phase !== 'applied'
            || data.kind !== 'settle' || data.target !== brief.runSlot) return false;
        _recruitDeleteArmed = false;
        _cfg.toast('本次招募已结算');
        selectTask(_selectedTaskId);
        return true;
    }

    function doRecruitDelete() {
        if (isBusy() || !_detail || !_detail.wasteland || !_detail.wasteland.resume) return;
        if (!_recruitDeleteArmed) { _recruitDeleteArmed = true; renderDetail(); return; }
        var brief = _detail.wasteland, requestSession = _session;
        _cfg.beginOp();
        _cfg.send('wastelandRecruitDelete', { token: brief.token, runSlot: brief.runSlot }, function(data) {
            _cfg.endOp();
            if (requestSession !== _session) return;
            if (showRecruitSettlement(data, brief)) return;
            var error = data && data.error || 'unknown';
            var deleteMessage = {
                invalid_owner: '当前不在主存档状态，无法结束招募',
                invalid_target: '招募存档状态已变化，请重新读取',
                invalid_payload: '招募参数已失效，请重新打开面板后再试',
                settings_recovery_required: '游戏设置尚未同步完成，请先保存或刷新设置后再试',
                reconcile_required: '上次操作结果尚未确认，请稍后再试',
                bookshelf_unavailable: '招募服务暂不可用，请稍后再试',
                stale_token: '当前页面已过期，请重新打开面板后再试',
                context_changed: '当前存档或场景已变化，请重新打开面板后再试',
                timeout: '请求超时，请先确认状态后再试',
                client_timeout: '请求超时，请先确认状态后再试',
                automation_slot_denied: '当前模式限制切换该存档',
                busy: '另一个存档操作正在进行',
                disconnected: '连接已断开',
                save_unavailable: '存档服务暂不可用'
            }[error] || '结束招募未能完成，请稍后重试';
            _cfg.toast(deleteMessage, 'error', { code: error, domain: 'tasks' });
        });
    }

    function doRecruitStart() {
        if (isBusy() || !_detail || !_detail.wasteland) return;
        _recruitDeleteArmed = false;
        var brief = _detail.wasteland;
        if (!brief.ready || !brief.canSwitch || (!brief.resume && _recruitRoute.length !== 6)) return;
        var requestSession = _session;
        _cfg.beginOp();
        var loadout = [], prices = brief.prices || [];
        for (var i = 0; i < prices.length; i++) {
            var count = Number(_recruitLoadout[prices[i].name] || 0);
            if (count > 0) loadout.push({ name: prices[i].name, count: count });
        }
        var skills = [], skillCatalog = brief.skills || [];
        for (i = 0; i < skillCatalog.length; i++)
            skills.push({ name: skillCatalog[i].name, level: Number(_recruitSkills[skillCatalog[i].name] || 0) });
        _cfg.send('wastelandRecruitStart', { token: brief.token, route: _recruitRoute.slice(), loadout: loadout,
            skills: skills, quickSkills: _recruitQuickSkills.slice(), resume: brief.resume === true, runSlot: brief.runSlot || '' }, function(data) {
            _cfg.endOp();
            if (requestSession !== _session) return;
            if (brief.resume && showRecruitSettlement(data, brief)) return;
            var accepted = data && (data.success === true || data.phase === 'save_pending')
                && (data.kind === 'play' || data.kind === 'checkpoint');
            if (accepted) {
                if (window.BootstrapAudio) window.BootstrapAudio.cue('success');
                _cfg.closeForEnter();
                return;
            }
            var error = data && data.error || 'unknown';
            var message = {
                invalid_owner: '当前不在主存档状态，请返回主存档后再试',
                invalid_route: '路线不合法，请重新选择',
                locked: '当前无法开始招募',
                invalid_loadout: '药品配置不合法，请重新选择',
                invalid_skills: '技能等级不合法，不能降级或学习其他技能',
                invalid_quick_skills: '技能键位不合法，每个技能最多配置一个键位',
                invalid_target: '招募存档状态已变化，请重新读取',
                invalid_payload: '招募参数已失效，请重新打开面板后再试',
                level_locked: '该技能尚未到解锁等级',
                insufficient_gold: '金币不足，无法支付招募、药品和技能升级费用',
                checkpoint_unavailable: '续局存档暂不可用',
                entry_charge_failed: '费用提交失败，本次配置未保存',
                settings_recovery_required: '游戏设置尚未同步完成，请先保存或刷新设置后再试',
                reconcile_required: '上次操作结果尚未确认，请稍后再试',
                bookshelf_unavailable: '招募服务暂不可用，请稍后再试',
                config_unavailable: '招募配置尚未就绪，请稍后再试',
                stale_token: '当前页面已过期，请重新打开面板后再试',
                context_changed: '当前存档或场景已变化，请重新打开面板后再试',
                timeout: '请求超时，请先确认状态后再试',
                client_timeout: '请求超时，请先确认状态后再试',
                automation_slot_denied: '当前模式限制切换该存档',
                transition_rejected: '出发保存未完成，请稍后重试',
                save_failed: '出发保存未完成，请稍后重试',
                busy: '另一个存档操作正在进行',
                disconnected: '连接已断开',
                save_unavailable: '存档服务暂不可用'
            }[error] || '招募未能开始，请稍后重试';
            _cfg.toast(message, 'error', { code: error, domain: 'tasks' });
        });
    }

    function renderDetailError(error) {
        var detailPane = _pane && _pane.querySelector('.dispatch-detail');
        if (detailPane) detailPane.innerHTML = '<div class="dispatch-detail-empty is-error">无法读取任务简报（' + esc(error) + '）</div>';
    }

    function requestBriefing(taskId, requestSession) {
        _cfg.send('dispatchBoardBriefing', { boardId: _boardId, taskId: taskId }, function(data) {
            if (requestSession !== _session || String(taskId) !== String(_selectedTaskId)) return;
            var dialogue = _pane && _pane.querySelector('.dgn-dialogue');
            if (!dialogue) return;
            if (!data || !data.success || !data.lines || !data.lines.length) {
                dialogue.innerHTML = '<div class="tlv-dia-empty">暂无任务简报</div>';
                return;
            }
            _cfg.renderDialogue(dialogue, data.lines, data.heroPortrait, { staged: true, autoScroll: false });
        });
    }

    function doEnter() {
        if (!_detail || _detail.canEnter !== true || isBusy()) return;
        var requestSession = _session;
        var requestTaskId = _selectedTaskId;
        _cfg.beginOp();
        _cfg.send('dispatchBoardEnter', { boardId: _boardId, taskId: requestTaskId }, function(data) {
            _cfg.endOp();
            if (requestSession !== _session) return;
            if (data && data.success && data.entered) {
                // 权威结果音：出击成功（随后关面板进图，不再播 back，一动作一声）
                if (window.BootstrapAudio) window.BootstrapAudio.cue('success');
                _cfg.closeForEnter();
                return;
            }
            var error = (data && data.error) || 'unknown';
            var message = {
                task_not_active: '任务尚未登记，先与前治安官确认',
                stage_not_found: '任务关卡数据尚未就绪',
                board_mismatch: '该任务不属于当前调度板',
                disconnected: '连接已断开'
            }[error] || ('出击失败（' + error + '）');
            _cfg.toast(message, 'error');
        });
    }

    function onClick(event) {
        var target = event.target;
        var closeButton = closest(target, '.dispatch-close');
        if (closeButton) { _cfg.requestClose(); return; }

        var entryButton = closest(target, '.dispatch-entry');
        if (entryButton && _pane.contains(entryButton)) {
            selectTask(entryButton.getAttribute('data-task-id'));
            return;
        }

        var modeButton = closest(target, '[data-dialogue-mode-toggle]');
        if (modeButton && _pane.contains(modeButton)) {
            _cfg.toggleDialogueMode();
            if (_detail) {
                renderDetail();
                requestBriefing(_selectedTaskId, _session);
            }
            return;
        }

        var skillButton = closest(target, '[data-recruit-skill]');
        if (skillButton && _pane.contains(skillButton) && !isBusy() && _detail && _detail.kind === 'wasteland-recruit'
                && !_detail.wasteland.resume) {
            var skillName = skillButton.getAttribute('data-recruit-skill'), skillDelta = Number(skillButton.getAttribute('data-recruit-delta'));
            var catalog = _detail.wasteland.skills || [];
            for (var skillIndex = 0; skillIndex < catalog.length; skillIndex++) if (catalog[skillIndex].name === skillName && (skillDelta === 1 || skillDelta === -1)) {
                var baseLevel = Number(catalog[skillIndex].level || 0), currentLevel = Number(_recruitSkills[skillName] || 0);
                var locked = Number((_detail.wasteland.actor || {}).level || 1) < Number(catalog[skillIndex].unlockLevel || 1);
                var nextLevel = locked ? currentLevel : Math.max(baseLevel, Math.min(Number(catalog[skillIndex].maxLevel || 10), currentLevel + skillDelta));
                if (nextLevel !== currentLevel) { _recruitSkills[skillName] = nextLevel; renderDetail(); }
            }
            return;
        }

        var drugButton = closest(target, '[data-recruit-drug]');
        if (drugButton && _pane.contains(drugButton) && !isBusy() && _detail && _detail.kind === 'wasteland-recruit'
                && !_detail.wasteland.resume) {
            var drug = drugButton.getAttribute('data-recruit-drug'), delta = Number(drugButton.getAttribute('data-recruit-delta'));
            var validDrug = false, prices = _detail.wasteland.prices || [];
            for (var i = 0; i < prices.length; i++) if (prices[i].name === drug) validDrug = true;
            if (validDrug && (delta === 1 || delta === -1)) {
                var current = Number(_recruitLoadout[drug] || 0), next = Math.max(0, Math.min(5, current + delta));
                if (next !== current) { _recruitLoadout[drug] = next; renderDetail(); }
            }
            return;
        }

        var backtrack = closest(target, '.recruit-route-item');
        if (backtrack && _pane.contains(backtrack) && !isBusy() && _detail && _detail.kind === 'wasteland-recruit'
                && !_detail.wasteland.resume) {
            var routeIndex = Number(backtrack.getAttribute('data-recruit-backtrack'));
            if (isFinite(routeIndex) && Math.floor(routeIndex) === routeIndex && routeIndex >= 0 && routeIndex < _recruitRoute.length) {
                _recruitRoute.splice(routeIndex, _recruitRoute.length - routeIndex);
                renderDetail();
            }
            return;
        }

        var recruitOption = closest(target, '.recruit-route-option');
        if (recruitOption && _pane.contains(recruitOption) && !isBusy() && _detail && _detail.kind === 'wasteland-recruit') {
            var id = recruitOption.getAttribute('data-recruit-map');
            if (recruitOptions().indexOf(id) >= 0 && _recruitRoute.length < 6) {
                _recruitRoute.push(id);
                renderDetail();
            }
            return;
        }

        if (closest(target, '.recruit-delete')) { doRecruitDelete(); return; }
        if (closest(target, '.recruit-start')) { doRecruitStart(); return; }
        if (closest(target, '.dispatch-enter')) doEnter();
    }

    function onChange(event) {
        var select = closest(event.target, '[data-recruit-skill-key]');
        if (!select || !_pane.contains(select) || isBusy() || !_detail || _detail.kind !== 'wasteland-recruit' || _detail.wasteland.resume) return;
        var name = select.getAttribute('data-recruit-skill-key'), slot = Number(select.value), known = false;
        var catalog = _detail.wasteland.skills || [];
        for (var i = 0; i < catalog.length; i++) if (catalog[i].name === name && Number(_recruitSkills[name] || 0) > 0) known = true;
        if (!known || Math.floor(slot) !== slot || slot < 0 || slot > 12) { renderDetail(); return; }
        for (i = 0; i < 12; i++) if (_recruitQuickSkills[i] === name) _recruitQuickSkills[i] = '';
        if (slot > 0) _recruitQuickSkills[slot - 1] = name;
        renderDetail();
    }

    function isBusy() {
        return _cfg && _cfg.isBusy && _cfg.isBusy();
    }

    function closest(node, selector) {
        return node && node.closest ? node.closest(selector) : null;
    }

    function padOrder(value, fallback) {
        var number = Number(value);
        if (!isFinite(number) || number < 0) number = fallback;
        number = Math.floor(number);
        return number < 10 ? '0' + number : String(number);
    }

    function esc(value) {
        return _cfg && _cfg.escHtml ? _cfg.escHtml(value) : String(value == null ? '' : value);
    }

    function attr(value) {
        return _cfg && _cfg.escAttr ? _cfg.escAttr(value) : esc(value);
    }

    global.DispatchBoardView = {
        install: install,
        open: open,
        close: close,
        getState: function() {
            return {
                boardId: _boardId,
                skin: _skin,
                entryCount: _entries.length,
                selectedTaskId: _selectedTaskId,
                hasDetail: !!_detail,
                recruitRouteLength: _recruitRoute.length,
                recruitResume: !!(_detail && _detail.wasteland && _detail.wasteland.resume)
            };
        }
    };
})(window);
