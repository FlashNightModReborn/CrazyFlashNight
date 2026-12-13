/** Potion selection and emergency authorization controls; writes remain in the session. */
(function(root, factory) {
    'use strict';
    var api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.CharacterBuildDrugControls = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
    'use strict';
    var SUPPORTED_CHEST_NAMES = {
        '统合61式胸甲':true,
        '钛合金61式胸甲':true
    };
    var CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
    function ownKeys(value, expected) {
        return !!value && typeof value === 'object' && Object.keys(value).length === expected.length
            && expected.every(function(key) { return Object.prototype.hasOwnProperty.call(value, key); });
    }
    function integer(value, fallback) {
        return typeof value === 'number' && isFinite(value) && Math.floor(value) === value ? value : fallback;
    }
    function boundedString(value, maximum) {
        return typeof value === 'string' && value.length <= maximum && !CONTROL_CHARACTERS.test(value);
    }
    function supportsChestItem(item) {
        return !!item && typeof item === 'object'
            && SUPPORTED_CHEST_NAMES[String(item.name || '')] === true;
    }
    function validEmergencyInjection(value) {
        if (!ownKeys(value, ['v', 'enabled', 'physicalSlot', 'itemKey', 'status'])
                || value.v !== 1 || typeof value.enabled !== 'boolean'
                || integer(value.physicalSlot, -2) < -1 || integer(value.physicalSlot, -2) > 7
                || !boundedString(value.itemKey, 160)) return false;
        if (value.enabled) return value.physicalSlot >= 0 && value.itemKey.trim().length > 0
            && ['authorized', 'empty', 'item_changed'].indexOf(value.status) >= 0;
        return value.physicalSlot === -1 && value.itemKey === ''
            && (value.status === 'disabled' || value.status === 'unsupported_config');
    }
    function validChestTarget(target) {
        if (!target || typeof target !== 'object' || Array.isArray(target)) return false;
        if (target.kind === 'loadout') {
            if (target.slotKey !== '上装装备') return false;
            if (!Object.prototype.hasOwnProperty.call(target, 'expectedLoadoutRevision')) {
                return ownKeys(target, ['kind', 'slotKey']);
            }
            var rev = integer(target.expectedLoadoutRevision, -1);
            return ownKeys(target, ['kind', 'slotKey', 'expectedLoadoutRevision'])
                && rev >= 0 && rev <= 2147483647;
        }
        if (target.kind === 'backpack') {
            var slot = integer(target.slot, -1);
            var lease = String(target.expectedLease || '');
            return ownKeys(target, ['kind', 'containerId', 'slot', 'expectedLease'])
                && target.containerId === '背包'
                && slot >= 0 && slot <= 49
                && /^[A-Za-z0-9._~-]{1,128}$/.test(lease);
        }
        return false;
    }
    function chestTargetFromSource(source, loadoutRevision) {
        if (!source || typeof source !== 'object') return null;
        var kind = String(source.sourceKind || source.kind || '');
        var slotKey = String(source.slotKey || source.slot || '');
        if ((kind === 'wearer' || kind === 'loadout' || kind === 'equipment')
                && slotKey === '上装装备') {
            var rev = integer(loadoutRevision, -1);
            var loadoutTarget = {kind:'loadout', slotKey:'上装装备'};
            if (rev >= 0 && rev <= 2147483647) loadoutTarget.expectedLoadoutRevision = rev;
            return loadoutTarget;
        }
        if ((kind === 'inventory' || kind === 'backpack')
                && String(source.containerId || '') === '背包') {
            var slot = integer(source.slot, -1);
            var lease = String(source.expectedLease || '');
            return slot >= 0 && slot <= 49 && /^[A-Za-z0-9._~-]{1,128}$/.test(lease)
                ? {kind:'backpack', containerId:'背包', slot:slot, expectedLease:lease} : null;
        }
        return null;
    }
    function slotPresentation(snapshot, slot) {
        var rows = snapshot && Array.isArray(snapshot.drugs) ? snapshot.drugs : [];
        var row = rows[slot] || null;
        var bank = Math.floor(slot / 4);
        var bankLabel = bank === 0 ? 'I' : 'II';
        var fallbackKey = ['7', '8', '9', '0'][slot % 4];
        var keyLabel = row && row.keyLabel ? String(row.keyLabel) : fallbackKey;
        return {
            slot:slot,
            bank:bank,
            bankLabel:bankLabel,
            keyLabel:keyLabel,
            shortcutLabel:bankLabel + '-[' + keyLabel + ']',
            row:row
        };
    }
    function drugDefinitions(snapshot, definitions) {
        var meta = snapshot && snapshot.drugMeta || {};
        return definitions.map(function(definition) {
            var row = meta[definition.id] || null;
            return {
                id:definition.id,
                label:row && row.keyLabel
                    ? row.keyLabel : definition.label,
                physicalSlot:definition.physicalSlot,
                bank:definition.bank,
                lane:definition.lane,
                drugMeta:row
            };
        });
    }
    function switchSummary(layout) {
        if (!layout) return '';
        var key = String(layout.switchKeyLabel || '未绑定');
        var cooldown = layout.switchCooldown || {};
        if (cooldown.ready === true) return key + ' 切换';
        var seconds = Math.max(0, Number(cooldown.remainingMs) || 0) / 1000;
        return key + ' 切换 · 冷却 ' + seconds.toFixed(1) + 's';
    }
    function copyChestTarget(target) {
        if (target.kind === 'backpack') {
            return {
                kind:'backpack',
                containerId:'背包',
                slot:target.slot,
                expectedLease:target.expectedLease
            };
        }
        var copy = {kind:'loadout', slotKey:'上装装备'};
        if (Object.prototype.hasOwnProperty.call(target, 'expectedLoadoutRevision')) {
            copy.expectedLoadoutRevision = target.expectedLoadoutRevision;
        }
        return copy;
    }
    function intent(snapshot, chestTarget, enabled, target) {
        if (!snapshot || typeof enabled !== 'boolean' || !validChestTarget(chestTarget)) return null;
        var slot = enabled && target && target.kind === 'drug' ? target.drugSlot : -1;
        var row = slot >= 0 && snapshot.drugs && snapshot.drugs[slot];
        if (enabled && (!row || !row.occupied || !row.item)) return null;
        return {cmd:'configureEmergencyInjection', chestTarget:copyChestTarget(chestTarget),
            enabled:enabled, drugSlot:slot, expectedItemName:enabled ? row.item.name : ''};
    }
    function sameEmergencyState(left, right) {
        return !!left && !!right
            && left.v === right.v
            && left.enabled === right.enabled
            && left.physicalSlot === right.physicalSlot
            && left.itemKey === right.itemKey
            && left.status === right.status;
    }
    function validMutationProof(response, expected) {
        if (!response || !response.payload || !expected || !validChestTarget(expected.chestTarget)) {
            return false;
        }
        var targetCfg = response.payload.targetEmergencyInjection;
        var expectedAffected = expected.chestTarget.kind === 'backpack'
            ? expected.chestTarget.slot : -1;
        if (response.affectedBackpackSlot !== expectedAffected || !validEmergencyInjection(targetCfg)) {
            return false;
        }
        if (targetCfg.enabled !== expected.enabled || targetCfg.physicalSlot !== expected.drugSlot
                || targetCfg.itemKey !== expected.expectedItemName
                || targetCfg.status !== (targetCfg.enabled ? 'authorized' : 'disabled')) {
            return false;
        }
        if (expected.chestTarget.kind === 'loadout') {
            var wornCfg = response.payload.emergencyInjection;
            if (!validEmergencyInjection(wornCfg) || !sameEmergencyState(wornCfg, targetCfg)) {
                return false;
            }
        }
        return true;
    }
    function buildChestTargetPayload(target, stateLoadoutRevision, integerFn, tokenFn) {
        if (!validChestTarget(target)) return null;
        if (target.kind === 'loadout') {
            var hasRev = Object.prototype.hasOwnProperty.call(target, 'expectedLoadoutRevision');
            var loadoutRev = integerFn(hasRev ? target.expectedLoadoutRevision : stateLoadoutRevision, 0, 2147483647);
            return loadoutRev === null ? null : {kind:'loadout', slotKey:'上装装备', expectedLoadoutRevision:loadoutRev};
        }
        var slot = integerFn(target.slot, 0, 49);
        var lease = tokenFn(target.expectedLease);
        return slot === null || !lease ? null : {kind:'backpack', containerId:'背包', slot:slot, expectedLease:lease};
    }
    function validEmergencyAgainstDrugs(cfg, drugs) {
        if (!cfg || !cfg.enabled) return true;
        var row = drugs[cfg.physicalSlot];
        var same = row.occupied && row.item.name === cfg.itemKey;
        return cfg.status === 'authorized' ? same
            : cfg.status === 'empty' ? !row.occupied : row.occupied && !same;
    }
    function validProjectionEmergency(payload) {
        var cfg = payload.emergencyInjection;
        if (cfg && !validEmergencyAgainstDrugs(cfg, payload.drugs)) return false;
        if (payload.targetEmergencyInjection
                && !validEmergencyAgainstDrugs(payload.targetEmergencyInjection, payload.drugs)) return false;
        var wornChestRow = null;
        for (var i = 0; i < payload.equipment.length; i++) {
            var eqRow = payload.equipment[i];
            if (eqRow.slotKey === '上装装备') wornChestRow = eqRow;
            if (eqRow.occupied === true && eqRow.item && eqRow.item.emergencyInjection) {
                if (!validEmergencyAgainstDrugs(eqRow.item.emergencyInjection, payload.drugs)) return false;
            }
        }
        if (cfg) {
            var chestItem = wornChestRow && wornChestRow.occupied === true ? wornChestRow.item : null;
            if (chestItem && supportsChestItem(chestItem)) {
                if (chestItem.emergencyInjection
                        && !sameEmergencyState(cfg, chestItem.emergencyInjection)) return false;
            } else if (cfg.enabled || cfg.status !== 'disabled') {
                return false;
            }
        }
        return true;
    }
    function installSlotQuickActions(prototype, DropPolicyModule) {
        prototype._resolveSmartSlot = function(candidate) {
            return DropPolicyModule && typeof DropPolicyModule.resolveSmartSlot === 'function'
                ? DropPolicyModule.resolveSmartSlot(this.root, candidate) : null;
        };
        prototype._syncSlotFilterChip = function() {
            var chip = this.root && this.root.querySelector('[data-build-slot-filter-chip]');
            if (!chip) return false;
            var key = this._selectedSlotKey;
            if (!key) { chip.hidden = true; chip.textContent = ''; return true; }
            var slot = this.root.querySelector('[data-roving-key="' + String(key).replace(/"/g, '\\"') + '"]');
            var label = slot ? String(slot.getAttribute('data-focus-label') || '') : '';
            chip.hidden = !label;
            chip.textContent = label ? '【' + label + '】×' : '';
            chip.title = label ? '正在为【' + label + '】挑选 · 点击返回背包总览' : '';
            chip.setAttribute('aria-label', label ? '清除【' + label + '】筛选，返回背包总览' : '返回背包总览');
            chip.disabled = this._interactionState !== 'idle';
            return true;
        };
        prototype._syncCompareStrip = function() {
            var strip = this.root && this.root.querySelector('[data-build-compare-strip]');
            var cmp = typeof window !== 'undefined' && (window.EquipmentCompare || window.CF7 && window.CF7.EquipmentCompare);
            if (!strip || !cmp || typeof cmp.compare !== 'function') {
                if (strip) strip.hidden = true;
                return false;
            }
            var candidate = this._selectedCandidateKey && typeof this._candidateByKey === 'function'
                ? this._candidateByKey(this._selectedCandidateKey) : null;
            if (!candidate || candidate.useAction || (candidate.presentation && candidate.presentation.itemKind !== 'equipment')) {
                return cmp.renderStrip(strip, null);
            }
            var eligibility = candidate.raw && candidate.raw.equipmentEligibility;
            var slotId = '', slotKind = '';
            if (this._selectedSlotKey) {
                var parts = String(this._selectedSlotKey).split(':');
                slotKind = parts[0] || '';
                slotId = parts[1] || '';
            } else if (eligibility && Array.isArray(eligibility.slots) && eligibility.slots.length === 1) {
                slotId = eligibility.slots[0];
                slotKind = slotId ? 'equipment' : '';
            }
            if (slotKind === 'drug') return cmp.renderStrip(strip, null);
            var currentSlot = slotId && this._snapshot && this._snapshot.equipment
                ? (this._snapshot.equipment[slotId] || null) : null;
            var opts = { maxDeltas: 5 };
            if (slotId === '上装装备' && this._snapshot) {
                var curItem = currentSlot && (currentSlot.item || currentSlot.presentation || currentSlot);
                var candRawItem = candidate.raw && candidate.raw.item;
                var curSupported = !!(curItem && supportsChestItem(curItem));
                var candSupported = supportsChestItem(candidate.presentation || candRawItem);
                opts.compareEmergency = true;
                opts.currentEmergencySupported = curSupported;
                opts.currentEmergency = curSupported
                    ? ((curItem && curItem.emergencyInjection)
                        || (this._snapshot.emergencyInjection && typeof this._snapshot.emergencyInjection === 'object'
                            ? this._snapshot.emergencyInjection : null))
                    : null;
                opts.candidateEmergencySupported = candSupported;
                opts.candidateEmergency = candSupported
                    ? ((candRawItem && candRawItem.emergencyInjection)
                        || (candidate.presentation && candidate.presentation.emergencyInjection)
                        || null)
                    : null;
            }
            return cmp.renderStrip(strip, cmp.compare(currentSlot, candidate, opts));
        };
        prototype._hideSlotQuickBar = function() {
            var bar = this.root && this.root.querySelector('[data-slot-quickbar]');
            if (!bar) return false;
            bar.hidden = true; bar.removeAttribute('data-slot-key'); bar.innerHTML = ''; return true;
        };
        prototype._isFocusInSlotQuickBar = function() {
            var bar = this.root && this.root.querySelector('[data-slot-quickbar]');
            return !!(bar && !bar.hidden && this._document.activeElement && bar.contains(this._document.activeElement));
        };
        prototype._dismissSlotQuickBar = function(restoreFocus) {
            var bar = this.root && this.root.querySelector('[data-slot-quickbar]');
            if (!bar || bar.hidden) return false;
            var slotKey = bar.getAttribute('data-slot-key');
            bar.hidden = true; bar.removeAttribute('data-slot-key'); bar.innerHTML = '';
            if (restoreFocus && slotKey) {
                var slot = this.root.querySelector('[data-roving-key="' + String(slotKey).replace(/"/g, '\\"') + '"]');
                if (slot && typeof slot.focus === 'function') slot.focus();
            }
            return true;
        };
        prototype._installSlotQuickBar = function() {
            var self = this, column = this.root && this.root.querySelector('.character-build-loadout-column');
            var bar = this.root && this.root.querySelector('[data-slot-quickbar]');
            var chip = this.root && this.root.querySelector('[data-build-slot-filter-chip]');
            if (chip) {
                var onChipClick = function() { if (self._interactionState === 'idle') self.showBackpackOverview(); };
                chip.addEventListener('click', onChipClick);
                this._listeners.push(function() { chip.removeEventListener('click', onChipClick); });
            }
            if (!column || !bar) return false;
            function showForSlot(slot) {
                if (!slot || slot.getAttribute('data-empty') === 'true' || self._interactionState !== 'idle'
                        || self._candidateDragActive || self.root.getAttribute('data-build-subview') === 'tuning') {
                    self._hideSlotQuickBar(); return;
                }
                var slotKey = String(slot.getAttribute('data-roving-key') || '');
                if (!slotKey) return;
                var kind = String(slot.getAttribute('data-slot-kind') || '');
                var slotId = String(slot.getAttribute('data-slot-id') || '');
                var tunable = kind !== 'drug' && slot.getAttribute('data-tunable') === 'true'
                    && slot.getAttribute('data-blocked') !== 'true';
                var bagFull = self.root.getAttribute('data-backpack-full') === 'true'
                    && kind !== 'drug' && slotId !== '手雷';
                if (bar.getAttribute('data-slot-key') !== slotKey || bar.hidden) {
                    bar.setAttribute('data-slot-key', slotKey); bar.innerHTML = '';
                    var unequipBtn = self._document.createElement('button');
                    unequipBtn.type = 'button'; unequipBtn.className = 'character-build-slot-quick-btn';
                    unequipBtn.textContent = '卸下'; unequipBtn.setAttribute('data-quick-slot-action', 'unequip');
                    unequipBtn.setAttribute('data-audio-cue', 'activate');
                    if (bagFull) {
                        unequipBtn.setAttribute('data-capacity-blocked', 'true');
                        unequipBtn.title = '背包已满（50/50），无法卸下；请先整理背包';
                    }
                    bar.appendChild(unequipBtn);
                    if (tunable) {
                        var tuneBtn = self._document.createElement('button');
                        tuneBtn.type = 'button'; tuneBtn.className = 'character-build-slot-quick-btn is-tune';
                        tuneBtn.textContent = '调制'; tuneBtn.setAttribute('data-quick-slot-action', 'tune');
                        tuneBtn.setAttribute('data-audio-cue', 'navigate');
                        bar.appendChild(tuneBtn);
                    }
                }
                // Rects include PanelScale. The CSS offsets and size limits use layout pixels.
                var colRect = column.getBoundingClientRect(), slotRect = slot.getBoundingClientRect();
                var scale = colRect.width / column.offsetWidth || 1;
                var left = Math.round((slotRect.left - colRect.left) / scale);
                var top = Math.round((slotRect.bottom - colRect.top) / scale - 22);
                bar.hidden = false;
                var maxLeft = column.clientWidth - bar.offsetWidth;
                var barHeight = bar.offsetHeight;
                var maxTop = column.clientHeight - barHeight;
                if (top > maxTop) {
                    // Keep the slot center accessible when the bar has to open upward.
                    top = Math.round((slotRect.top - colRect.top) / scale) + 10 - barHeight;
                }
                bar.style.left = Math.max(0, Math.min(left, maxLeft)) + 'px';
                bar.style.top = Math.max(0, Math.min(top, maxTop)) + 'px';
            }
            function onOver(event) {
                var target = event && event.target;
                if (bar.contains(target)) return;
                var slot = target && target.closest ? target.closest('.character-build-slot') : null;
                if (slot && column.contains(slot)) showForSlot(slot); else self._hideSlotQuickBar();
            }
            function onContext(event) {
                var target = event && event.target;
                var slot = target && target.closest ? target.closest('.character-build-slot') : null;
                if (!slot || !column.contains(slot) || slot.getAttribute('data-empty') === 'true') return;
                event.preventDefault(); showForSlot(slot);
                var firstBtn = bar.querySelector('button');
                if (firstBtn && typeof firstBtn.focus === 'function') firstBtn.focus();
            }
            function onLeave() { self._hideSlotQuickBar(); }
            function onBarClick(event) {
                var btn = event && event.target && event.target.closest
                    ? event.target.closest('[data-quick-slot-action]') : null;
                if (!btn || self._interactionState !== 'idle') return;
                var slotKey = bar.getAttribute('data-slot-key'), action = btn.getAttribute('data-quick-slot-action');
                self._hideSlotQuickBar();
                if (!slotKey) return;
                if (action === 'unequip' && typeof self._onQuickUnequip === 'function') self._onQuickUnequip(slotKey);
                else if (action === 'tune' && typeof self._onQuickTune === 'function') self._onQuickTune(slotKey);
            }
            column.addEventListener('mouseover', onOver); column.addEventListener('contextmenu', onContext);
            column.addEventListener('mouseleave', onLeave); bar.addEventListener('click', onBarClick);
            var candidateList = self._candidateList;
            function onCandidateContext(event) {
                if (self._interactionState !== 'idle' || self._candidateDragActive
                        || (self._candidateDrag && self._candidateDrag.consumeClick())
                        || self.root.getAttribute('data-build-subview') === 'tuning') return;
                var target = event && event.target;
                var node = target && target.closest ? target.closest('[data-candidate-key]') : null;
                if (!node || !candidateList || !candidateList.contains(node)) return;
                var candidate = typeof self._candidateByKey === 'function'
                    ? self._candidateByKey(node.getAttribute('data-candidate-key')) : null;
                if (!candidate || candidate.blocked === true || candidate.useAction) return;
                event.preventDefault(); event.stopPropagation();
                if (self._selectCandidate(candidate.key)) self._actionView.commitCandidate(candidate);
            }
            if (candidateList) candidateList.addEventListener('contextmenu', onCandidateContext);
            var candidateScroll = candidateList && candidateList.parentNode;
            var jumpBar = null;
            if (typeof window !== 'undefined' && window.ItemFilter
                    && typeof window.ItemFilter.SectionJumpBar === 'function' && candidateScroll) {
                jumpBar = new window.ItemFilter.SectionJumpBar({
                    document:self._document,
                    className:'character-build-section-jump',
                    ariaLabel:'背包候选分类跳转',
                    onJump:function(sectionId) {
                        if (self._candidateState && typeof self._candidateState.scrollToSection === 'function') {
                            self._candidateState.scrollToSection(sectionId, candidateScroll, jumpBar.root.offsetHeight);
                        }
                    }
                });
                candidateScroll.insertBefore(jumpBar.root, candidateList);
            }
            self._candidateJumpBar = jumpBar;
            self._candidateBaseSections = [];
            var toolsHost = self.root.querySelector('[data-build-pane="candidates"] .character-build-pane-heading .character-build-pane-tools');
            var searchInput = self.root.querySelector('[data-build-candidate-search]');
            if (!searchInput && toolsHost) {
                searchInput = self._document.createElement('input');
                searchInput.type = 'search';
                searchInput.className = 'character-build-candidate-search';
                searchInput.setAttribute('data-build-candidate-search', '');
                searchInput.setAttribute('tabindex', '-1');
                searchInput.setAttribute('aria-keyshortcuts', '/');
                searchInput.placeholder = '搜候选 (/)';
                searchInput.setAttribute('aria-label', '按名称筛选候选装备');
                searchInput.setAttribute('data-browser-native', '1');
                toolsHost.insertBefore(searchInput, toolsHost.firstChild);
            }
            self._candidateSearch = searchInput;
            self._candidateSearchQuery = '';
            var searchComposing = false;
            function onCompStart() { searchComposing = true; }
            function onCompEnd() { searchComposing = false; self._applyCandidateSearch(searchInput.value); }
            function onSearchInput(event) {
                if (!searchComposing && !(event && event.isComposing)) self._applyCandidateSearch(searchInput.value);
            }
            function onSearchKey(event) {
                if (event.key !== 'Escape') return;
                event.stopPropagation();
                if (searchComposing || event.isComposing || event.keyCode === 229) return;
                if (searchInput.value) { event.preventDefault(); self._clearCandidateSearch(); }
                else searchInput.blur();
            }
            function onSlashKey(event) {
                if (!searchInput || event.key !== '/' || event.defaultPrevented
                        || event.ctrlKey || event.altKey || event.metaKey
                        || searchComposing || event.isComposing || event.keyCode === 229) return;
                if (self.root.getAttribute('data-build-subview') === 'tuning'
                        || self.root.getAttribute('data-view') === 'stats'
                        || searchInput.closest('[hidden],[inert],[aria-hidden="true"]')) return;
                if (event.target && event.target.closest && event.target.closest(
                        'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[data-browser-native]')) return;
                event.preventDefault();
                try { searchInput.focus({preventScroll:true}); } catch (_) { searchInput.focus(); }
            }
            if (searchInput) {
                searchInput.addEventListener('compositionstart', onCompStart);
                searchInput.addEventListener('compositionend', onCompEnd);
                searchInput.addEventListener('input', onSearchInput);
                searchInput.addEventListener('keydown', onSearchKey);
                self.root.addEventListener('keydown', onSlashKey);
            }
            this._listeners.push(function() {
                column.removeEventListener('mouseover', onOver); column.removeEventListener('contextmenu', onContext);
                column.removeEventListener('mouseleave', onLeave); bar.removeEventListener('click', onBarClick);
                if (candidateList) candidateList.removeEventListener('contextmenu', onCandidateContext);
                if (jumpBar) {
                    jumpBar.destroy();
                    if (jumpBar.root && jumpBar.root.parentNode) jumpBar.root.parentNode.removeChild(jumpBar.root);
                }
                self._candidateJumpBar = null;
                if (searchInput) {
                    searchInput.removeEventListener('compositionstart', onCompStart);
                    searchInput.removeEventListener('compositionend', onCompEnd);
                    searchInput.removeEventListener('input', onSearchInput);
                    searchInput.removeEventListener('keydown', onSearchKey);
                    self.root.removeEventListener('keydown', onSlashKey);
                }
            });
            return true;
        };
        prototype._resetCandidateSearch = function() {
            this._candidateSearchQuery = '';
            if (this._candidateSearch) this._candidateSearch.value = '';
        };
        prototype._restoreCandidateSearch = function(raw) {
            var str = String(raw || '');
            this._candidateSearchQuery = str.trim().toLowerCase();
            if (this._candidateSearch) this._candidateSearch.value = str;
        };
        prototype._clearCandidateSearch = function() {
            this._resetCandidateSearch();
            this._applyCandidateSearch('');
        };
        prototype._syncCandidateSections = function(info) {
            var sections = info && info.kind === 'ready' && Array.isArray(info.sections) ? info.sections : [];
            this._candidateBaseSections = sections;
            if (this._candidateJumpBar) {
                this._candidateJumpBar.setSections(sections.length > 1 ? sections : []);
            }
        };
        prototype._applyCandidateSearch = function(rawValue) {
            var query = String(rawValue || '').trim().toLowerCase();
            this._candidateSearchQuery = query;
            if (!this._candidateList) return;
            var nodes = this._candidateList.querySelectorAll('[data-candidate-key]');
            var prev = this._candidateList.querySelector('.character-build-candidate-search-empty');
            if (prev) prev.parentNode.removeChild(prev);
            var visible = 0, total = nodes.length;
            var visibleByCat = Object.create(null);
            for (var i = 0; i < total; i++) {
                var node = nodes[i], key = node.getAttribute('data-candidate-key');
                var cand = this._candidateByKey(key);
                var label = cand && cand.presentation && typeof cand.presentation.displayName === 'string'
                    ? cand.presentation.displayName : '';
                var match = !query || label.toLowerCase().indexOf(query) >= 0;
                node.hidden = !match;
                if (match) {
                    visible++;
                    var cat = node.getAttribute('data-divider-category') || '';
                    if (cat) visibleByCat[cat] = (visibleByCat[cat] || 0) + 1;
                }
                else if (key === this._selectedCandidateKey) this.clearCandidateSelection();
            }
            var headers = this._candidateList.querySelectorAll('.workbench-grid-section');
            var visibleSections = [];
            for (var h = 0; h < headers.length; h++) {
                var header = headers[h], secId = header.getAttribute('data-divider-category') || '';
                var secCount = visibleByCat[secId] || 0;
                header.hidden = secCount === 0;
                var countEl = header.querySelector('.workbench-grid-section-count');
                if (countEl) countEl.textContent = String(secCount);
                if (secCount > 0) {
                    var labelEl = header.querySelector('.workbench-grid-section-label');
                    visibleSections.push({id:secId, label:labelEl ? labelEl.textContent : secId, count:secCount});
                }
            }
            if (this._candidateJumpBar) {
                this._candidateJumpBar.setSections(visibleSections.length > 1 ? visibleSections : []);
            }
            if (this._candidateCount && this._candidateState && this._candidateState.debugState().kind === 'ready') {
                this._candidateCount.textContent = query ? (visible + ' / ' + total + ' 项') : (total + ' 项');
            }
            if (query && total > 0 && visible === 0) {
                var card = this._document.createElement('div');
                card.className = 'character-build-candidate-state character-build-candidate-search-empty';
                var st = this._document.createElement('strong');
                st.className = 'character-build-candidate-statement'; st.textContent = '没有匹配的候选装备';
                var nxt = this._document.createElement('p');
                nxt.className = 'character-build-candidate-next-step'; nxt.textContent = '清空搜索关键词或切换范围查看全部候选。';
                card.appendChild(st); card.appendChild(nxt);
                this._candidateList.appendChild(card);
            }
            if (this._candidateRoving && typeof this._candidateRoving.refresh === 'function') {
                this._candidateRoving.refresh({preferredKey:this._activeCandidateKey});
            }
        };
        prototype._syncClickTargets = function() {
            var prev = this.root.querySelectorAll('.character-build-click-target');
            for (var i = 0; i < prev.length; i++) prev[i].classList.remove('character-build-click-target');
            if (this._candidateScope !== 'backpack' || this._selectedSlotKey
                    || !this._selectedCandidateKey || typeof this._candidateDropTargets !== 'function') return;
            var cand = this._candidateByKey(this._selectedCandidateKey);
            if (!cand || cand.blocked === true) return;
            var slots = (this._candidateDropTargets(cand) || {}).slots || [];
            for (var j = 0; j < slots.length; j++) {
                var node = this.root.querySelector('[data-roving-key="' + String(slots[j]).replace(/"/g, '\\"') + '"]');
                if (node && !node.disabled && node.getAttribute('data-blocked') !== 'true') {
                    node.classList.add('character-build-click-target');
                }
            }
        };
        prototype._tryOverviewSlotClickEquip = function(key) {
            if (this._candidateScope !== 'backpack' || this._selectedSlotKey
                    || !this._selectedCandidateKey
                    || this.root.getAttribute('data-build-subview') === 'tuning'
                    || !this._candidateState || this._candidateState.debugState().kind !== 'ready'
                    || typeof this._candidateDropDecision !== 'function') return false;
            var selected = this._candidateByKey(this._selectedCandidateKey);
            var targetNode = this.root.querySelector('[data-roving-key="' + String(key || '').replace(/"/g, '\\"') + '"]');
            if (!selected || !targetNode || !this._candidateDropDecision(
                    {slotKey:String(key || ''), node:targetNode}, selected).accepted) return false;
            var A = typeof window !== 'undefined' ? window.BootstrapAudio : null;
            if (A && typeof A.cue === 'function') A.cue('activate');
            return this._onSlotDropEquip(String(key || ''), selected) !== false;
        };
    }

    return {supportsChestItem:supportsChestItem, validEmergencyInjection:validEmergencyInjection,
        validChestTarget:validChestTarget, chestTargetFromSource:chestTargetFromSource,
        buildChestTargetPayload:buildChestTargetPayload,
        validProjectionEmergency:validProjectionEmergency,
        slotPresentation:slotPresentation, validMutationProof:validMutationProof,
        sameEmergencyState:sameEmergencyState,
        drugDefinitions:drugDefinitions, switchSummary:switchSummary, intent:intent,
        installSlotQuickActions:installSlotQuickActions};
});
