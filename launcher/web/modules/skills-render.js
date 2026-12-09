/** Skills workbench DOM presenter. Authority state and writes stay in skills.js. */
(function(root, factory) {
    'use strict';
    var trainer = typeof module !== 'undefined' && module.exports
        ? require('./skills-trainer.js') : root && root.SkillsTrainer;
    var loadout = typeof module !== 'undefined' && module.exports
        ? require('./skills-loadout.js') : root && root.SkillsLoadout;
    var api = factory(trainer, loadout);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.SkillsRender = api;
})(typeof window !== 'undefined' ? window : globalThis, function(Trainer, Loadout) {
    'use strict';
    if (!Trainer) throw new Error('SkillsRender requires SkillsTrainer.');

    function successMessage(cmd) {
        return {learnCommit:'技能研习完成。',equip:'快捷栏已更新。',unequip:'技能已卸载。',
            moveSlot:'快捷槽顺序已更新。',setPassive:'被动状态已更新。',setFeature:'子能力状态已更新。',reorder:'技能顺序已更新。'}[cmd] || '技能状态已更新。';
    }
    function errorMessage(error) {
        var messages = {invalid_payload:'无法完成技能操作，请重试。',unsupported_cmd:'暂不支持该操作。',
            skill_not_found:'技能已不存在。',not_learned:'该技能尚未学习。',stale_state:'技能状态已变化，请刷新。',
            trainer_session_expired:'当前教师已无法继续研习，请重新与教师对话。',level_locked:'角色等级不足。',insufficient_sp:'技能点不足。',
            max_level:'技能已满级。',initial_level_must_be_one:'未学技能只能先学习 1 级。',skill_table_full:'技能表已满。',
            slot_empty:'源快捷槽为空。',
            already_equipped:'普通模式下该技能已经装备。',not_equippable:'该技能不可装备。',corrupt_skill_state:'技能数据异常，暂时无法修改。',
            service_not_ready:'技能功能尚未准备好，请稍后重试。',reconcile_required:'还不确定上次操作是否完成，不会重复扣除；请先确认结果。',busy:'技能功能正忙，请稍后重试。',
            commit_pending:'奖励正在保存，请稍后再试。',commit_failed:'本次技能修改未完成，请重试。',
            malformed_response:'技能数据异常，请重试。',timeout:'技能响应超时，还不确定是否完成；请先查看结果，不要重复操作。',
            client_timeout:'技能响应超时，还不确定是否完成；请先查看结果，不要重复操作。',disconnect:'连接已断开。'};
        var key = String(error || '');
        if (Object.prototype.hasOwnProperty.call(messages, key)) return messages[key];
        if (typeof PlayerCopy !== 'undefined' && PlayerCopy && PlayerCopy.isKnown(key)) {
            return PlayerCopy.text(key, {domain:'skills', fallback:'技能操作失败。'});
        }
        return '技能操作失败。';
    }

    function updateShellHeader(shell, trainer) {
        shell.setTitle(trainer ? '技能研习' : '我的技能',
            trainer ? '选择技能，查看说明后研习' : '技能库与快捷技能带');
        shell.setSlotLabel('L', trainer ? '教师目录' : '技能库');
        shell.setSlotLabel('R', trainer ? '研习操作' : '快捷技能带');
        var rail = shell.getRoot().querySelector('.workbench-flow-rail');
        var label = rail.querySelector('.workbench-flow-label');
        if (trainer && !label) {
            label = document.createElement('span');
            label.className = 'workbench-flow-label'; label.textContent = '研习';
            rail.appendChild(label);
        } else if (!trainer && label) label.remove();
    }

    function releaseShellView(shell) {
        if (shell.hasModal()) shell.closeModal('rebind');
        ['L', 'R'].forEach(function(slot) {
            var host = shell.getHost(slot), view = host.currentView;
            host.unmount();
            if (view) shell.unregisterView(view);
        });
        var root = shell.getRoot();
        Workbench.clearElement(root.querySelector('.workbench-header-actions'));
        Workbench.clearElement(root.querySelector('.workbench-metrics'));
    }

    function create(ports) {
        if (!ports || typeof ports.getState !== 'function') {
            throw new Error('SkillsRender requires explicit state and intent ports.');
        }

        var libraryFocus = null, pendingLibraryKey = '';
        var loadoutFocus = null, loadoutFocusKey = '';

        function state() { return ports.getState(); }

        function clearElement(element) {
            if (typeof ports.clearElement === 'function') {
                ports.clearElement(element);
                return;
            }
            while (element && element.firstChild) element.removeChild(element.firstChild);
        }

        function captureViewFocus(shell) {
            var active = document.activeElement;
            if (!shell || !shell.getRoot().contains(active)) return '';
            var key = ports.focusKeyOf(active);
            return /^(skill:|header:)/.test(key) ? key : 'library';
        }

        function restoreViewFocus(key) {
            if (!key || (key.indexOf('header:') === 0 && ports.restoreFocusKey(key))) return;
            pendingLibraryKey = key.indexOf('skill:') === 0 ? key : 'skill:' + state().selectedKey;
            libraryFocus.root.focus({preventScroll:true});
        }

        function scrollFocusIntoView(node) {
            if (node) node.scrollIntoView({block:'nearest', inline:'nearest'});
        }

        function renderList(list, entries, renderOptions) {
            if (!list) return;
            if (!libraryFocus) {
                libraryFocus = new WorkbenchFocus.RovingGridFocus({
                    root:list, keyAttribute:'data-focus-key', itemSelector:'.skills-library-row',
                    columns:function() {
                        return window.getComputedStyle(list).gridTemplateColumns.trim().split(/\s+/).length;
                    },
                    onActiveChange:function(key, node, reason) {
                        if (reason === 'keyboard') scrollFocusIntoView(node);
                    }
                });
            }
            renderOptions = renderOptions || {};
            var preserveScroll = renderOptions.preserveScroll !== false;
            var previousScrollTop = preserveScroll ? list.scrollTop : 0;
            var previousScrollLeft = preserveScroll ? list.scrollLeft : 0;
            var current = state();
            var hadFocus = list.contains(document.activeElement);
            function finishListRender() {
                list.scrollTop = previousScrollTop;
                list.scrollLeft = previousScrollLeft;
                var hasItems = libraryFocus.refresh({preferredKey:pendingLibraryKey || 'skill:' + current.selectedKey, focus:hadFocus});
                if (hadFocus && !hasItems) list.focus({preventScroll:true});
                if (hadFocus && hasItems) scrollFocusIntoView(libraryFocus.getActiveNode());
                if (hasItems) pendingLibraryKey = '';
            }
            clearElement(list);
            if (current.schemaError) {
                list.appendChild(ports.empty('技能数据暂时无法读取，请重试。', 'error'));
                finishListRender();
                return;
            }
            if (!entries.length) {
                list.appendChild(ports.empty(current.snapshot ? '没有符合条件的技能' : '正在读取技能状态…'));
                finishListRender();
                return;
            }
            entries.forEach(function(entry) {
                var row = document.createElement('div'); row.className = 'skills-library-row';
                row.setAttribute('role', 'option'); row.setAttribute('data-skill-key', entry.skillKey);
                row.setAttribute('data-focus-key', 'skill:' + entry.skillKey);
                row.setAttribute('aria-selected', entry.skillKey === current.selectedKey ? 'true' : 'false');
                if (entry.skillKey === current.selectedKey) row.classList.add('selected');
                if (entry.writeBlocked || entry.stateHealth !== 'ok') row.classList.add('corrupt');
                var icon = ports.iconNode(entry.iconKey, 'skills-row-icon');
                var copy = document.createElement('span'); copy.className = 'skills-row-copy';
                var name = document.createElement('b'); name.textContent = entry.skillKey;
                var meta = document.createElement('span');
                meta.textContent = entry.currentLevel != null
                    ? '当前 Lv.' + ports.safeNumber(entry.currentLevel) + ' / ' + ports.safeNumber(entry.maxLevel)
                    : 'Lv.' + ports.safeNumber(entry.level) + ' / ' + ports.safeNumber(entry.maxLevel);
                var type = document.createElement('small'); type.textContent = entry.type || '未知类型';
                copy.appendChild(name); copy.appendChild(meta); copy.appendChild(type);
                var badge = document.createElement('span'); badge.className = 'skills-row-badge';
                badge.textContent = ports.healthLabel(entry);
                var tileLevel = document.createElement('span'); tileLevel.className = 'skills-tile-level';
                tileLevel.textContent = 'Lv.' + ports.safeNumber(entry.currentLevel != null ? entry.currentLevel : entry.level);
                var tileState = document.createElement('span'); tileState.className = 'skills-tile-state';
                tileState.textContent = ports.compactStateLabel(entry);
                row.appendChild(icon); row.appendChild(copy); row.appendChild(badge); row.appendChild(tileLevel); row.appendChild(tileState);
                row.setAttribute('aria-label', ports.skillAriaLabel(entry));
                row.addEventListener('click', function() {
                    if (ports.consumeDragClick()) return;
                    ports.selectSkill(entry.skillKey);
                });
                row.addEventListener('keydown', function(event) {
                    if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey) return;
                    if (current.view === 'manage' && event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                        event.preventDefault();
                        event.stopImmediatePropagation();
                        ports.reorderTo(entry, ports.adjacentVisibleEntry(entry, event.key === 'ArrowDown' ? 1 : -1));
                    } else if (!event.altKey && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault(); ports.selectSkill(entry.skillKey);
                    }
                });
                ports.bindSkillTooltip(row, entry);
                list.appendChild(row);
            });
            finishListRender();
        }

        function renderDetail(root) {
            if (!root) return;
            var current = state();
            var focusKey = current.pendingFocusKey || ports.focusKeyOf(document.activeElement);
            destroyLoadoutFocus();
            clearElement(root);
            if (current.trainerExpired) {
                root.appendChild(renderTrainerExpired());
                ports.restoreFocusKey(focusKey);
                return;
            }
            if (current.schemaError) {
                root.appendChild(ports.empty('技能数据暂时无法读取，请重试。', 'error'));
                return;
            }
            var entry = ports.selectedEntry();
            if (current.view === 'trainer') {
                if (!entry) root.appendChild(ports.empty(current.snapshot
                    ? (current.filtered ? '当前筛选已隐藏原选择，请从左侧重新选择研习目标' : '从左侧选择研习目标')
                    : '正在读取技能…'));
                else {
                    root.appendChild(renderTrainerSummary(entry));
                    root.appendChild(renderTrainerActions(entry));
                }
            } else {
                var armed = current.armedSkillKey && ports.entryByKey(current.armedSkillKey);
                var targetStatus = armed && document.createElement('div');
                root.appendChild(renderManageActions(entry, armed, targetStatus));
                if (current.snapshot) root.appendChild(renderLoadout(armed, targetStatus));
                else root.appendChild(ports.empty('正在读取技能…'));
            }
            ports.restoreFocusKey(focusKey);
            if (current.pendingFocusKey && current.coordinatorState === 'idle') ports.clearPendingFocus();
        }

        function renderTrainerSummary(entry) {
            var summary = document.createElement('section'); summary.className = 'skills-trainer-summary';
            summary.appendChild(ports.iconNode(entry.iconKey || entry.skillKey, 'skills-trainer-summary-icon'));
            var copy = document.createElement('div'); copy.className = 'skills-trainer-summary-copy';
            var kicker = document.createElement('span'); kicker.className = 'skills-trainer-kicker'; kicker.textContent = '研习目标';
            var title = document.createElement('h2'); title.textContent = entry.skillKey;
            var meta = document.createElement('div'); meta.className = 'skills-detail-meta';
            meta.textContent = (entry.type || '未知类型') + ' · 当前 Lv.' + ports.safeNumber(entry.currentLevel) + '/'
                + ports.safeNumber(entry.maxLevel) + ' · MP ' + ports.safeNumber(entry.mp)
                + ' · CD ' + ports.cooldownText(entry.cooldownMs);
            copy.appendChild(kicker); copy.appendChild(title); copy.appendChild(meta); summary.appendChild(copy);
            var description = document.createElement('div'); description.className = 'skills-trainer-description';
            var rawDescription = entry.description || '暂无技能说明。';
            if (typeof PanelTooltip !== 'undefined' && PanelTooltip && PanelTooltip.convertAS2Html) {
                description.innerHTML = PanelTooltip.convertAS2Html(ports.normalizeAS2Description(rawDescription));
            } else description.textContent = rawDescription;
            summary.appendChild(description);
            if (entry.writeBlocked || entry.stateHealth !== 'ok') {
                var warning = document.createElement('div'); warning.className = 'skills-corrupt-warning';
                var warningText = document.createElement('span'); warningText.textContent = '技能数据异常，暂时无法研习。';
                var diagnostic = ports.button('复制诊断信息', 'skills-inline-diagnostic skills-diagnostic-btn', function() {
                    ports.copyDiagnostic('skill_data_error', entry);
                });
                warning.appendChild(warningText); warning.appendChild(diagnostic); summary.appendChild(warning);
            }
            ports.bindSkillTooltip(summary, entry);
            return summary;
        }

        function renderTrainerExpired() {
            var expired = document.createElement('section'); expired.className = 'skills-trainer-expired';
            var marker = document.createElement('div'); marker.className = 'skills-trainer-expired-mark'; marker.textContent = '!';
            var title = document.createElement('h2'); title.textContent = '教师连接已失效';
            var message = document.createElement('p');
            message.textContent = '本次研习权限已经结束。为避免误操作，页面已停止计算和研习；请返回游戏后重新与教师对话。';
            var hint = document.createElement('small'); hint.textContent = '已选择的技能和筛选仍保留在当前画面中，未扣除技能点。';
            var actions = document.createElement('div'); actions.className = 'skills-trainer-expired-actions';
            var diagnostic = ports.button('复制诊断信息', 'skills-action-btn skills-close-allowed', function() {
                ports.copyDiagnostic('trainer_session_expired', ports.selectedEntry());
            });
            var close = ports.button('返回游戏并重新对话', 'skills-action-btn primary skills-close-allowed', ports.requestClose);
            close.setAttribute('data-focus-key', 'trainer:expired-close');
            actions.appendChild(diagnostic); actions.appendChild(close);
            expired.appendChild(marker); expired.appendChild(title); expired.appendChild(message);
            expired.appendChild(hint); expired.appendChild(actions);
            return expired;
        }

        function renderSelectionContext(entry, label) {
            var context = document.createElement('div'); context.className = 'skills-selection-context';
            var kicker = document.createElement('span'); kicker.textContent = label || '当前技能';
            var title = document.createElement('b'); title.textContent = entry.skillKey;
            var meta = document.createElement('small'); meta.className = 'skills-detail-meta';
            var level = entry.currentLevel != null ? entry.currentLevel : entry.level;
            meta.textContent = (entry.type || '未知类型') + ' · Lv.' + ports.safeNumber(level) + '/'
                + ports.safeNumber(entry.maxLevel) + ' · MP ' + ports.safeNumber(entry.mp)
                + ' · CD ' + ports.cooldownText(entry.cooldownMs);
            context.appendChild(kicker); context.appendChild(title); context.appendChild(meta);
            if (entry.writeBlocked || entry.stateHealth !== 'ok') {
                var warning = document.createElement('div'); warning.className = 'skills-corrupt-warning';
                var warningText = document.createElement('span'); warningText.textContent = '技能数据异常，暂时无法修改。';
                var diagnostic = ports.button('复制诊断信息', 'skills-inline-diagnostic skills-diagnostic-btn', function(event) {
                    event.stopPropagation(); ports.copyDiagnostic('skill_data_error', entry);
                });
                warning.appendChild(warningText); warning.appendChild(diagnostic); context.appendChild(warning);
            }
            ports.bindSkillTooltip(context, entry);
            return context;
        }

        function inlineSummaryText(value) {
            return String(value == null ? '' : value)
                .replace(/<[^>]*>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
        }

        function renderManageActions(entry, armed, targetStatus) {
            var current = state();
            var actions = document.createElement('section'); actions.className = 'skills-detail-actions';
            if (entry) actions.appendChild(renderSelectionContext(entry, '当前检视'));
            if (armed) {
                targetStatus.className = 'skills-manage-desc';
                targetStatus.setAttribute('role', 'status');
                targetStatus.textContent = armed.skillKey + ' · 选择目标槽位';
                actions.appendChild(targetStatus);
                var cancel = ports.button('取消选槽', 'skills-action-btn', ports.cancelArmedSkill);
                cancel.setAttribute('data-focus-key', 'action:cancel-equip');
                actions.appendChild(cancel);
                return actions;
            }
            if (!entry) {
                var hint = document.createElement('div'); hint.className = 'skills-action-hint';
                hint.textContent = '单击技能或快捷槽检视技能。';
                actions.appendChild(hint);
                return actions;
            }
            var summaryText = inlineSummaryText(entry.description);
            if (summaryText) {
                var desc = document.createElement('div'); desc.className = 'skills-manage-desc';
                desc.textContent = summaryText;
                desc.title = summaryText;
                ports.bindSkillTooltip(desc, entry);
                actions.appendChild(desc);
            }
            if (entry.passive && !entry.equippable) {
                var passive = ports.button(entry.enabled ? '停用被动' : '启用被动', 'skills-action-btn primary', function() {
                    ports.writeCommand('setPassive', {skillKey:entry.skillKey, enabled:!entry.enabled,
                        expectedRevision:Number(current.snapshot.revision)});
                });
                passive.disabled = ports.writesDisabled(entry); passive.setAttribute('data-audio-cue', 'toggle');
                passive.setAttribute('data-focus-key', 'action:passive'); actions.appendChild(passive);
            } else if (entry.equippable) {
                var equip = ports.button('装备到快捷槽', 'skills-action-btn primary', function() { ports.armSkill(entry.skillKey); });
                equip.setAttribute('aria-label', '装备' + entry.skillKey + '到快捷槽');
                equip.setAttribute('data-focus-key', 'action:equip');
                equip.disabled = !ports.canArmSkill(entry);
                actions.appendChild(equip);
            }
            if (ports.featuresFor(entry.skillKey).length) {
                var features = ports.button('子能力设置', 'skills-action-btn', function() {
                    ports.openFeatures(entry.skillKey);
                });
                features.disabled = ports.writesDisabled(entry);
                features.setAttribute('data-focus-key', 'action:features');
                features.setAttribute('aria-label', '调整' + entry.skillKey + '的子能力');
                actions.appendChild(features);
            }
            return actions;
        }

        function renderTrainerActions(entry) {
            var current = state();
            var desiredLevel = current.desiredLevel;
            var currentLevel = Number(entry.currentLevel || 0), skillMax = Number(entry.maxLevel || 1);
            var max = Number(ports.targetMaxLevel(entry));
            var section = document.createElement('section'); section.className = 'skills-trainer-actions';
            var matchingPreview = Trainer.previewMatches(current.preview, entry, desiredLevel) ? current.preview : null;
            var target = document.createElement('div'); target.className = 'skills-trainer-target';
            var heading = document.createElement('div'); heading.className = 'skills-trainer-section-heading';
            heading.textContent = currentLevel >= skillMax ? '技能等级' : '目标等级'; target.appendChild(heading);
            var stepper = document.createElement('div'); stepper.className = 'skills-level-stepper';
            var rangeShell = null;
            var label = document.createElement('span');
            label.textContent = currentLevel >= skillMax ? 'Lv.' + currentLevel + '（已满级）' : 'Lv.' + currentLevel + ' →';
            stepper.appendChild(label);
            if (currentLevel >= skillMax) {
                var full = document.createElement('output'); full.textContent = 'Lv.' + skillMax; stepper.appendChild(full);
            } else if (max <= currentLevel) {
                var unavailable = document.createElement('output');
                unavailable.textContent = currentLevel <= 0 ? '当前 SP 不足以学习' : '当前 SP 不足以升级';
                stepper.appendChild(unavailable);
            } else {
                var minus = ports.button('−', 'skills-level-btn', function() {
                    ports.setDesiredLevel(state().desiredLevel - 1);
                });
                var value = document.createElement('input'); value.type = 'number'; value.className = 'skills-level-value';
                value.min = String(currentLevel + 1); value.max = String(max); value.step = '1'; value.value = String(desiredLevel);
                value.inputMode = 'numeric'; value.setAttribute('aria-label', '目标等级');
                value.setAttribute('data-focus-key', 'trainer:level-value'); value.disabled = ports.writesDisabled(entry);
                var plus = ports.button('+', 'skills-level-btn', function() {
                    ports.setDesiredLevel(state().desiredLevel + 1);
                });
                minus.setAttribute('data-focus-key', 'trainer:level-minus');
                plus.setAttribute('data-focus-key', 'trainer:level-plus');
                minus.disabled = ports.writesDisabled(entry) || desiredLevel <= currentLevel + 1;
                plus.disabled = ports.writesDisabled(entry) || desiredLevel >= max;
                stepper.appendChild(minus); stepper.appendChild(value); stepper.appendChild(plus);
                rangeShell = document.createElement('div'); rangeShell.className = 'skills-level-range-shell';
                var range = document.createElement('input'); range.type = 'range'; range.className = 'skills-level-range';
                range.min = String(currentLevel + 1); range.max = String(max); range.step = '1'; range.value = String(desiredLevel);
                range.setAttribute('aria-label', '选择目标等级');
                range.setAttribute('aria-valuetext', '目标等级 ' + desiredLevel);
                range.setAttribute('data-focus-key', 'trainer:level-range'); range.disabled = ports.writesDisabled(entry);
                range.addEventListener('input', function() { ports.stageDesiredLevel(range.value, entry, target); });
                range.addEventListener('change', function() { ports.setDesiredLevel(range.value, true); });
                value.addEventListener('input', function() {
                    var typed = Number(value.value);
                    if (isFinite(typed) && Math.floor(typed) === typed && typed >= currentLevel + 1 && typed <= max) {
                        ports.stageDesiredLevel(typed, entry, target);
                    }
                });
                value.addEventListener('change', function() { ports.setDesiredLevel(value.value, true); });
                value.addEventListener('keydown', function(event) {
                    if (event.key === 'Enter') { event.preventDefault(); ports.setDesiredLevel(value.value, true); }
                    else if (event.key === 'Escape') { event.preventDefault(); value.value = String(state().desiredLevel); }
                });
                rangeShell.appendChild(range);
                var marks = document.createElement('div'); marks.className = 'skills-level-marks';
                Trainer.targetMarkLevels(currentLevel + 1, max).forEach(function(level) {
                    var mark = ports.button(String(level), 'skills-level-mark', function() { ports.setDesiredLevel(level, true); });
                    var position = max === currentLevel + 1 ? 100 : (level - currentLevel - 1) * 100 / (max - currentLevel - 1);
                    mark.style.setProperty('--skills-level-mark-position', position + '%');
                    mark.setAttribute('data-level', String(level)); mark.setAttribute('tabindex', '-1');
                    mark.setAttribute('aria-label', '目标等级 ' + level); mark.disabled = ports.writesDisabled(entry);
                    marks.appendChild(mark);
                });
                rangeShell.appendChild(marks);
            }
            target.appendChild(stepper);
            if (rangeShell) { target.appendChild(rangeShell); syncTargetSelector(target, entry); }
            if (max > currentLevel) {
                var presets = document.createElement('div'); presets.className = 'skills-target-presets';
                var presetVerb = currentLevel <= 0 ? '学至' : '升至';
                var presetLabel = max < skillMax ? presetVerb + '可负担最高级' : presetVerb + '满级';
                var toMax = ports.button(presetLabel, 'skills-target-preset', function() { ports.setDesiredLevel(max, true); });
                toMax.setAttribute('data-focus-key', 'trainer:level-max');
                toMax.disabled = ports.writesDisabled(entry) || desiredLevel === max;
                presets.appendChild(toMax); target.appendChild(presets);
            }
            section.appendChild(target);

            var gate = document.createElement('div'); gate.className = 'skills-trainer-gate';
            if (matchingPreview && !matchingPreview.canCommit && matchingPreview.blockingError) gate.classList.add('blocked');
            gate.textContent = '解锁 Lv.' + ports.safeNumber(entry.unlockLevel) + ' · 初学 '
                + ports.safeNumber(entry.unlockSP) + ' 点 · 升级 ' + ports.safeNumber(entry.upgradeSP) + ' 点/级';
            if (currentLevel < skillMax) {
                var verb = currentLevel <= 0 ? '学' : '升';
                gate.textContent += max > currentLevel
                    ? ' · 当前可' + verb + '至 Lv.' + ports.safeNumber(max)
                    : ' · 当前技能点不足以' + (currentLevel <= 0 ? '学习' : '升级');
            }
            section.appendChild(gate);

            var result = document.createElement('div'); result.className = 'skills-preview-result skills-cost-card';
            var previousPreview = current.preview && current.preview.skillKey === entry.skillKey ? current.preview : null;
            if (currentLevel >= skillMax) {
                result.classList.add('ok'); appendCostRow(result, '研习状态', '技能已达到最高等级');
            } else if (max <= currentLevel) {
                result.classList.add('blocked'); appendCostRow(result, '研习状态', currentLevel <= 0 ? '当前技能点不足以学习' : '当前技能点不足以升级');
            } else if (matchingPreview) {
                appendPreviewSummary(result, matchingPreview, entry, false);
                if (current.previewLoading) {
                    result.classList.add('updating');
                    appendPreviewUpdateStatus(result, '正在计算 Lv.' + desiredLevel + ' 消耗…', false);
                } else if (current.previewError) {
                    appendPreviewUpdateStatus(result, '消耗刷新失败：' + ports.errorMessage(current.previewError), true);
                    appendPreviewRetry(result, entry);
                }
            } else if (previousPreview) {
                result.classList.add('stale'); appendPreviewSummary(result, previousPreview, entry, true);
                if (current.previewLoading) appendPreviewUpdateStatus(result, '正在更新目标 Lv.' + desiredLevel + ' 的消耗…', false);
                else if (current.previewError) {
                    appendPreviewUpdateStatus(result, 'Lv.' + desiredLevel + ' 更新失败：' + ports.errorMessage(current.previewError), true);
                    appendPreviewRetry(result, entry);
                }
            } else if (current.previewLoading) {
                result.classList.add('loading'); appendCostRow(result, '本次消耗', '正在计算 Lv.' + desiredLevel + '…');
            } else if (current.previewError) {
                result.classList.add('blocked');
                var error = document.createElement('div'); error.className = 'skills-preview-message';
                error.textContent = '暂时无法计算研习消耗：' + ports.errorMessage(current.previewError);
                result.appendChild(error); appendPreviewRetry(result, entry);
            } else appendCostRow(result, '本次消耗', '准备计算…');
            section.appendChild(result);

            var footer = document.createElement('div'); footer.className = 'skills-trainer-footer';
            var commitText = '正在准备研习…', commitEnabled = false;
            if (currentLevel >= skillMax) commitText = '该技能已满级';
            else if (max <= currentLevel) commitText = currentLevel <= 0 ? '技能点不足，无法学习' : '技能点不足，无法升级';
            else if (current.previewLoading) commitText = '正在更新 Lv.' + ports.safeNumber(desiredLevel) + ' 的消耗…';
            else if (current.previewError) commitText = '暂时无法研习';
            else if (matchingPreview && matchingPreview.canCommit && matchingPreview.learnToken) {
                commitText = '研习至 Lv.' + ports.safeNumber(desiredLevel) + ' · ' + ports.safeNumber(matchingPreview.cost) + ' 点';
                commitEnabled = !ports.writesDisabled(entry);
            } else if (matchingPreview) commitText = ports.errorMessage(matchingPreview.blockingError);
            var commit = ports.button(commitText, 'skills-action-btn primary skills-trainer-commit', function() {
                ports.prepareLearnConfirmation(entry);
            });
            commit.disabled = !commitEnabled; commit.setAttribute('data-focus-key', 'trainer:commit'); commit.setAttribute('data-audio-cue', 'activate');
            footer.appendChild(commit); section.appendChild(footer);
            return section;
        }

        function syncTargetSelector(target, entry) {
            if (!target || !entry) return;
            var desiredLevel = state().desiredLevel;
            var currentLevel = Number(entry.currentLevel || 0), max = Number(ports.targetMaxLevel(entry)), min = currentLevel + 1;
            var range = target.querySelector('.skills-level-range'), value = target.querySelector('.skills-level-value');
            if (value && document.activeElement !== value) value.value = String(desiredLevel);
            if (range) {
                range.value = String(desiredLevel);
                var progress = max <= min ? 100 : (desiredLevel - min) * 100 / (max - min);
                range.style.setProperty('--skills-level-progress', progress + '%');
                range.setAttribute('aria-valuenow', String(desiredLevel));
                range.setAttribute('aria-valuetext', '目标等级 ' + desiredLevel);
            }
            var marks = target.querySelectorAll('.skills-level-mark');
            for (var i = 0; i < marks.length; i++) {
                marks[i].classList.toggle('selected', Number(marks[i].getAttribute('data-level')) === desiredLevel);
            }
        }

        function appendCostRow(parent, label, value, strong) {
            var row = document.createElement('div'); row.className = 'skills-cost-row';
            var name = document.createElement('span'); name.textContent = label;
            var amount = document.createElement(strong ? 'strong' : 'b'); amount.textContent = value;
            row.appendChild(name); row.appendChild(amount); parent.appendChild(row);
        }

        function appendRequirement(parent, label, passed) {
            var item = document.createElement('span'); item.className = passed ? 'ok' : 'blocked';
            item.textContent = (passed ? '✓ ' : '× ') + label; parent.appendChild(item);
        }

        function appendPreviewSummary(parent, preview, entry, stale) {
            var snapshot = state().snapshot || {};
            var player = snapshot.player || {};
            var skillPoints = Number(player.skillPoints || 0);
            var cost = Number(preview.cost || 0), remaining = skillPoints - cost;
            parent.classList.add(stale ? 'stale' : (preview.canCommit ? 'ok' : 'blocked'));
            appendCostRow(parent, stale ? '上次消耗 · Lv.' + ports.safeNumber(preview.desiredLevel) : '本次消耗',
                ports.safeNumber(cost) + ' 技能点', true);
            appendCostRow(parent, stale ? '上次研习后余额' : '研习后余额', remaining >= 0
                ? ports.safeNumber(skillPoints) + ' → ' + ports.safeNumber(remaining)
                : '还差 ' + ports.safeNumber(-remaining) + ' 技能点');
            if (stale) return;
            var requirements = document.createElement('div'); requirements.className = 'skills-trainer-requirements';
            appendRequirement(requirements, '等级要求 Lv.' + ports.safeNumber(entry.unlockLevel),
                Number(player.level) >= Number(entry.unlockLevel));
            appendRequirement(requirements, '技能点充足', skillPoints >= cost);
            parent.appendChild(requirements);
            if (!preview.canCommit) {
                var blocked = document.createElement('div'); blocked.className = 'skills-preview-message';
                blocked.textContent = ports.errorMessage(preview.blockingError); parent.appendChild(blocked);
            }
        }

        function appendPreviewUpdateStatus(parent, message, failed) {
            var status = document.createElement('div');
            status.className = 'skills-preview-update-status' + (failed ? ' error' : '');
            status.textContent = message; parent.appendChild(status);
        }

        function appendPreviewRetry(parent, entry) {
            var retry = ports.button('重新计算', 'skills-action-btn skills-preview-retry', function() {
                ports.scheduleLearnPreview(entry, true);
            });
            retry.disabled = ports.writesDisabled(entry);
            retry.setAttribute('data-focus-key', 'trainer:preview-retry');
            parent.appendChild(retry);
        }

        function renderLoadout(armed, targetStatus) {
            var current = state();
            var section = document.createElement('section'); section.className = 'skills-loadout-section';
            var heading = document.createElement('div'); heading.className = 'skills-section-title';
            heading.textContent = '快捷技能'; section.appendChild(heading);
            var grid = document.createElement('div'); grid.className = 'skills-loadout-grid';
            grid.setAttribute('role', 'group'); grid.setAttribute('aria-label', '快捷技能槽位');
            var slots = current.snapshot && current.snapshot.loadout || [];
            var hoveredTarget = '', focusedTarget = '';
            function showTarget() {
                var label = hoveredTarget || focusedTarget || (armed.skillKey + ' · 选择目标槽位');
                targetStatus.textContent = label;
                targetStatus.title = label;
            }
            slots.forEach(function(slot) {
                var card = document.createElement('div'); card.className = 'skills-slot';
                card.setAttribute('data-slot', String(slot.slot));
                card.setAttribute('data-state-health', slot.stateHealth || 'invalid');
                if (!slot.skillKey) card.classList.add('empty');
                var movable = slot.skillKey && slot.stateHealth === 'ok' && !slot.writeBlocked;
                if (movable) card.classList.add('movable');
                if (slot.skillKey && slot.skillKey === current.selectedKey) card.classList.add('selected');
                if (slot.writeBlocked || slot.stateHealth === 'duplicate') card.classList.add('corrupt');
                var main = ports.button('', 'skills-slot-main', function() { ports.onSlotClick(slot); });
                main.setAttribute('data-focus-key', 'slot:' + slot.slot);
                main.title = '槽位 ' + slot.slot + ' · ' + (slot.keyLabel || '无按键') + ' · ' + (slot.skillKey || '空槽')
                    + (slot.skillKey ? ' · 点击检视，右键或点击 × 卸载' : '')
                    + (movable ? ' · 可拖动调整，Alt+←/→ 与相邻槽交换' : '');
                var number = document.createElement('span'); number.className = 'skills-slot-number'; number.textContent = String(slot.slot);
                var key = document.createElement('span'); key.className = 'skills-slot-key'; key.textContent = slot.keyLabel || '';
                var icon = ports.iconNode(slot.iconKey, 'skills-slot-icon');
                var level = document.createElement('span'); level.className = 'skills-slot-level';
                level.textContent = slot.skillKey && Number(slot.level) > 0 ? 'Lv.' + String(slot.level) : '';
                var name = document.createElement('span'); name.className = 'skills-slot-name'; name.textContent = slot.skillKey || '空槽';
                main.appendChild(number); main.appendChild(key); main.appendChild(icon); main.appendChild(level); main.appendChild(name);
                main.setAttribute('aria-label', '槽位 ' + slot.slot + '，按键 ' + (slot.keyLabel || '未设置') + '，'
                    + (slot.skillKey ? slot.skillKey + '；按 Enter 检视' : '空槽') + (movable
                        ? '；Alt 加左右方向键与相邻槽交换' : ''));
                if (armed) {
                    main.disabled = !ports.equipPlan(armed, slot).allowed;
                    if (!main.disabled) {
                        var label = Loadout.equipTargetLabel(armed, slot);
                        card.classList.add('workbench-drop-active');
                        card.setAttribute('data-skill-equip-target', '');
                        main.title = label;
                        main.setAttribute('aria-label', '装备' + label);
                        card.addEventListener('pointerenter', function() { hoveredTarget = label; showTarget(); });
                        card.addEventListener('pointerleave', function() { hoveredTarget = ''; showTarget(); });
                        main.addEventListener('focus', function() { focusedTarget = label; showTarget(); });
                        main.addEventListener('blur', function() { focusedTarget = ''; showTarget(); });
                    }
                }
                main.addEventListener('keydown', function(event) { ports.onSlotKeyDown(event, slot); });
                if (slot.skillKey) {
                    main.addEventListener('contextmenu', function(event) {
                        event.preventDefault();
                        ports.proposeUnequip(slot);
                    });
                }
                card.appendChild(main);
                if (slot.skillKey) {
                    var clear = ports.button('×', 'skills-slot-clear', function(event) {
                        event.stopPropagation(); ports.proposeUnequip(slot);
                    });
                    clear.setAttribute('aria-label', '卸载槽位 ' + slot.slot + ' 的 ' + slot.skillKey);
                    clear.setAttribute('data-focus-key', 'slot-clear:' + slot.slot);
                    clear.disabled = current.writeBlocked || slot.writeBlocked; card.appendChild(clear);
                }
                if (slot.skillKey) ports.bindSkillTooltip(card, ports.entryByKey(slot.skillKey), slot);
                grid.appendChild(card);
            });
            section.appendChild(grid);
            loadoutFocus = new WorkbenchFocus.RovingGridFocus({root:grid, columns:slots.length,
                itemSelector:'.skills-slot-main', keyAttribute:'data-focus-key', activeKey:loadoutFocusKey});
            return section;
        }

        function destroyLoadoutFocus() {
            if (!loadoutFocus) return;
            loadoutFocusKey = loadoutFocus.getActiveKey() || loadoutFocusKey;
            loadoutFocus.destroy(); loadoutFocus = null;
        }

        function focusEquipTarget() {
            var selectedTarget = loadoutFocus && loadoutFocus.getActiveNode();
            if (selectedTarget) selectedTarget.focus({preventScroll:true});
            else ports.restoreFocusKey('action:cancel-equip');
        }

        function restoreEquipHighlights() {
            if (!loadoutFocus) return;
            loadoutFocus.root.querySelectorAll('[data-skill-equip-target]').forEach(function(node) {
                node.classList.add('workbench-drop-active');
            });
        }

        function destroyView() {
            if (libraryFocus) libraryFocus.destroy();
            libraryFocus = null; pendingLibraryKey = '';
            destroyLoadoutFocus(); loadoutFocusKey = '';
        }

        function buildSkillTooltipHtml(entry) {
            if (!entry) return '';
            var level = entry.currentLevel != null ? entry.currentLevel : entry.level;
            var meta = (entry.type || '未知类型') + ' · Lv.' + ports.safeNumber(level) + '/'
                + ports.safeNumber(entry.maxLevel) + ' · MP ' + ports.safeNumber(entry.mp)
                + ' · CD ' + ports.cooldownText(entry.cooldownMs);
            var intro = '<div class="skills-tt-title"><b>' + ports.escapeHtml(entry.skillKey || '未知技能') + '</b></div>'
                + '<div class="skills-tt-meta">' + ports.escapeHtml(meta) + '</div>'
                + '<div class="skills-tt-state">' + ports.escapeHtml(ports.healthLabel(entry)) + '</div>';
            return PanelTooltip.buildItemRichHtml({
                iconHtml:PanelTooltip.dynamicIconHtml(entry.iconKey || entry.skillKey, 'skills-tt-icon'),
                introWebHTML:intro,
                descHTML:ports.normalizeAS2Description(entry.description || '暂无技能说明。'),
                rootClass:'skills-tooltip', layoutType:'wide', splitMode:'auto'
            });
        }

        return {
            renderList:renderList,
            renderDetail:renderDetail,
            captureViewFocus:captureViewFocus, restoreViewFocus:restoreViewFocus, destroyView:destroyView,
            focusEquipTarget:focusEquipTarget, restoreEquipHighlights:restoreEquipHighlights,
            syncTargetSelector:syncTargetSelector,
            buildSkillTooltipHtml:buildSkillTooltipHtml
        };
    }

    /** Contextual feature view. Domain state and mutation remain explicit intent ports. */
    function createFeatureEditor(ports) {
        var _featurePage = null, _featureKey = '', _featureList = null, _featureStatus = null,
            _featureRetry = null, _featureFocusId = '';
        function featureHelpSpec() {
            return {kind:'skills-features-help', title:'子能力设置', ariaLabel:'子能力设置帮助',
                message:'子能力随父技能等级解锁，首次解锁默认开启。你可以分别关闭不需要的效果。',
                detail:'父技能停用时，其子能力一起暂停；重新启用和升级不会重置你的选择。\n设置随角色存档保存。幽灵装填关闭后，剩余付费幽灵弹退回对应弹药余额，重新开启不会凭空补弹。',
                actions:[{id:'close',label:'知道了',primary:true,audioCue:'back'}]};
        }
        function openFeaturePage(skillKey) {
            var current = ports.getState(), _shell = current.shell,
                _view = current.view, _helpAction = current.helpAction, _rightRoot = current.rightRoot;
            if (!_shell || _view !== 'manage' || !ports.featuresFor(skillKey).length) return;
            _featureKey = skillKey; _featureFocusId = '';
            var root = _shell.getRoot();
            if (!_featurePage) {
                _featurePage = new WorkbenchComponents.SecondaryPage({document:document, role:'dialog',
                    ariaLabel:'子能力设置', className:'skills-feature-page',
                    onClose:function(reason) {
                        _featureFocusId = '';
                        if (_helpAction) _helpAction.update(ports.helpSpec());
                        if (reason !== 'destroy' && _rightRoot) {
                            var opener = _rightRoot.querySelector('[data-focus-key="action:features"]');
                            if (opener && !opener.disabled) opener.focus({preventScroll:true});
                        }
                    }});
                _featurePage.mount(root);
                var header = document.createElement('header'); header.className = 'skills-feature-header';
                var back = ports.button('← 返回技能', 'skills-action-btn', function() {});
                _featurePage.bindBack(back); header.appendChild(back);
                var title = document.createElement('h2'); title.className = 'skills-feature-title'; title.id = 'skills-feature-title'; header.appendChild(title);
                _featurePage.root.setAttribute('aria-labelledby',title.id);
                var help = ports.button('?', 'workbench-mode-btn workbench-help-btn', function(event) { _helpAction.open(event.currentTarget); });
                help.setAttribute('aria-label', '子能力设置帮助'); header.appendChild(help);
                var close = ports.button('×', 'workbench-close-btn', function() { ports.requestClose('header'); });
                close.setAttribute('aria-label', '关闭技能面板'); header.appendChild(close);
                _featurePage.root.appendChild(header);
                _featureList = document.createElement('div'); _featureList.className = 'skills-feature-list';
                _featureList.setAttribute('data-scroll-region',''); _featureList.setAttribute('tabindex','0');
                _featureList.setAttribute('aria-label','子能力列表'); _featurePage.root.appendChild(_featureList);
                var footer = document.createElement('footer'); footer.className = 'skills-feature-footer';
                _featureStatus = document.createElement('p'); _featureStatus.setAttribute('role','status'); footer.appendChild(_featureStatus);
                _featureRetry = ports.button('确认结果', 'skills-action-btn', function() {
                    if (ports.getCoordinatorState() === 'needs_reconcile') ports.retryReconcile(); else ports.requestSnapshot();
                });
                footer.appendChild(_featureRetry); _featurePage.root.appendChild(footer);
            }
            _featurePage.root.querySelector('h2').textContent = skillKey + ' · 子能力';
            _helpAction.update(featureHelpSpec());
            _featureList.scrollTop = 0;
            _featurePage.open({opener:root.querySelector('[data-focus-key="action:features"]'),
                initialFocus:_featurePage.root.querySelector('button'),
                underlay:[root.querySelector('.workbench-body'),root.querySelector('.workbench-header')].filter(Boolean)});
            renderFeaturePage();
        }
        function renderFeaturePage() {
            var current = ports.getState(), _snapshot = current.snapshot, _schemaError = current.schemaError;
            if (!_featurePage || !_featurePage.isActive()) return;
            var scroll = _featureList.scrollTop;
            var focusId = document.activeElement && document.activeElement.getAttribute('data-feature-id') || _featureFocusId;
            Workbench.clearElement(_featureList);
            var intro = document.createElement('p'); intro.className = 'skills-feature-intro';
            intro.textContent = '随父技能等级解锁，可分别开启或关闭；升级保留你的选择。'; _featureList.appendChild(intro);
            var rows = ports.featuresFor(_featureKey);
            rows.forEach(function(row) {
                var section = document.createElement('section'); section.className = 'skills-feature-row';
                var copy = document.createElement('div'); var title = document.createElement('h3'); title.textContent = row.label;
                var description = document.createElement('p'); description.textContent = row.description;
                var stateText = !row.unlocked ? '父技能 Lv.' + row.minLevel + ' 解锁'
                    : row.writeBlocked ? '配置异常，暂时无法修改'
                    : (row.enabled && !row.effectiveEnabled) ? '随父技能停用' : '';
                copy.appendChild(title);copy.appendChild(description);
                if (stateText) {
                    var stateEl = document.createElement('small'); stateEl.className = 'skills-feature-state';
                    stateEl.textContent = stateText;
                    copy.appendChild(stateEl);
                }
                section.appendChild(copy);
                var toggle = ports.button('', 'skills-feature-toggle', function() {
                    _featureFocusId = row.id;
                    ports.writeCommand('setFeature', {featureId:row.id,enabled:!row.enabled,expectedRevision:Number(_snapshot.revision)});
                });
                var track = document.createElement('span'); track.className = 'skills-switch-track'; track.setAttribute('aria-hidden', 'true');
                var thumb = document.createElement('span'); thumb.className = 'skills-switch-thumb'; track.appendChild(thumb);
                var toggleLabel = document.createElement('span'); toggleLabel.className = 'skills-switch-label';
                toggleLabel.textContent = row.enabled ? '开' : '关';
                toggle.appendChild(track); toggle.appendChild(toggleLabel);
                toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(row.enabled));
                toggle.setAttribute('aria-label', (row.enabled ? '关闭' : '开启') + row.label);
                toggle.title = row.enabled ? '点击关闭“' + row.label + '”' : '点击开启“' + row.label + '”';
                toggle.setAttribute('data-feature-id',row.id);
                toggle.setAttribute('data-audio-cue','toggle');
                toggle.disabled = !row.unlocked || row.writeBlocked || ports.isWriteBlocked();
                section.appendChild(toggle);_featureList.appendChild(section);
            });
            if (!rows.length) _featureList.appendChild(ports.empty('当前没有可配置的子能力。'));
            var state = ports.getCoordinatorState();
            _featureStatus.textContent = state === 'write_pending' ? '正在更新子能力…'
                : state === 'needs_reconcile' ? '修改结果待确认，请先核对。' : '设置随角色存档保存；父技能总开关继续有效。';
            _featureRetry.hidden = state !== 'needs_reconcile' && !_schemaError;
            _featureRetry.disabled = state === 'write_pending' || state === 'closed';
            _featureList.scrollTop = scroll;
            if (focusId) {
                var focused = _featureList.querySelector('[data-feature-id="' + focusId + '"]');
                if (focused && !focused.disabled) { focused.focus({preventScroll:true}); _featureFocusId = ''; }
            }
        }

        return {open:openFeaturePage, render:renderFeaturePage,
            isActive:function() { return !!(_featurePage && _featurePage.isActive()); },
            close:function(reason) { if (_featurePage) _featurePage.close(reason); },
            destroy:function() {
                if (_featurePage) _featurePage.destroy();
                _featurePage = _featureList = _featureStatus = _featureRetry = null;
                _featureKey = _featureFocusId = '';
            }};
    }

    return {create:create, createFeatureEditor:createFeatureEditor,
        updateShellHeader:updateShellHeader, releaseShellView:releaseShellView,
        successMessage:successMessage, errorMessage:errorMessage};
});
