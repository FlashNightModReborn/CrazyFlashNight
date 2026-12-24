/**
 * Arena Panel QA Suite
 *
 * 测试覆盖（39 项，含 no-merc 纸娃娃投影、冻结计划身份与血槽分档）：
 *   - panel-open: Panel 能正确打开，DualPaneShell（catalog-decision）挂载 + 渲染社群档位卡片 + 死线警报隐藏卡
 *   - snapshot-render: snapshot 到达后金钱显示正确（壳 header metric），卡片状态正确
 *   - enter-success: 选中卡 → 右栏 preview（cache 命中）→ CommitBar 主 CTA 入场（协议带 cardIndex）
 *   - enter-fail-money: 金钱不足时可选中查看但 CommitBar 禁用并给出阻断原因
 *   - close-btn: 壳 header 关闭按钮发送 close 命令
 *   - esc-close: ESC 触发关闭
 *   - force-close: force_close 正确处理
 *   - card-count: 满 20 胜时确认 10 张公开标准卡 + 2 张死线警报隐藏卡都存在且数据正确
 *   - blood-progression: 0/2/5/10/20 胜阈值、纵向血槽、独立隐藏档分区、实际档次分割线、多行/滚动与权威 previewIndex
 *   - hidden-mixed-enter: 隐藏警报只收保密占位，入场回传冻结 ID，右栏保持保密
 *   - standard-mixed-card: 公开标准卡固定 mixed 分支可抽出佣兵模板 + 怪物组（右栏 preview 断言）
 *   - roll-again: 右栏决策头「换一批」重发选中卡 preview 并刷新右栏渲染
 *   - preview-switch-race: 换一批飞行中改选他卡，迟到回包不污染新选中卡 preview（三元组隔离）
 *   - equip-tooltip: hover 装备发送 equip_tooltip，回包后 cache，第二次 hover 不再发请求
 *   - grid-batch-preview: panel open 后全部自动卡并发 Host preview，每张卡目录摘要都脱离 loading
 *   - keyboard-commit: Enter/Space 和 CommitBar 同卡同参数，每次提交均绑定当次预览
 *   - grid-cache-consistency: 「换一批」后目录摘要与新对手数据一致
 *   - grid-money-disable: 金钱不足时选中高押金卡 → CommitBar 禁用 + 原因，卡仍可被选中查看
 *   - grid-single-fail-retry: 单卡 preview 失败 → 摘要显示"加载失败 ↻" → 点击 ↻ 触发重发 → CommitBar 恢复
 *   - custom-match-p1: 定制赛 tab、赛程代码解析、calibration case 摘要
 *   - custom-match-p2: 定制赛开始委托、关闭 webpanel、结算回开结果态且不走正式 enter
 *   - custom-match-pve: 定制赛玩家 vs 怪物走标准 enter，不走后台 custom_start
 *   - custom-secondary-page: P3 参数页 SecondaryPage（inert/焦点移入/Tab 环）、Esc 逐层
 *     （DOM keydown + 宿主 panel_esc 双通道）、opener 焦点归还、确认条共享 CommitBar
 *     ready/busy 投影、结算页焦点栈层
 *   - fallen-mode-cards: 堕落 tab 渲染、14 张势力卡精确集合/排序/字段派生、FALLEN_MIN_UNITS=3 过滤、Host 响应展示及特殊单位样本不丢失
 *   - fallen-detail-commit: 堕落卡右栏 preview（标题/meta/怪物行）、换一批请求新计划、commit payload 只带冻结身份
 *   - fallen-partial-known: 部分已知 fixture（摇滚公园）精确出 摇滚公园 + 默认解锁 僵尸/堕落城 共 3 张卡（零其他势力污染）
 *   - escalation-mode-flow: 爬升 tab、isEscalation 卡派生（maxWaves/押注经济）、右栏 preview、commit payload（冻结ID，不含pool或波数）
 *   - known-empty-standard-only: knownEnemies 全未知 → 标准模式仍全 merc+隐藏警报失败态，堕落/爬升仅出默认解锁 僵尸/堕落城 2 卡
 *   - enter-fail-toast: enter 明确失败后保留反馈，重新获取计划才可签约
 *   - keyboard-baseline: 原生 button 语义/focus 可达/无正 tabindex/选中卡键盘提交路径/Web 层不消费 Esc
 *   - overflow-1024: 1024×576 逻辑画布下壳 header/双栏/右栏 preview 零横向溢出
 *   - long-text-clipping: 长中文文案（爬升标题/meta 芯片/势力 rank/摘要）按 ellipsis 裁剪且不失控外溢
 *
 * 执行模型（2026-08-07 P1b 整改）：
 *   用例串行执行，且每个用例前置复位 panel/host 状态（resetCaseEnvironment），
 *   保证全量跑与 --case 单跑初始条件一致。历史教训：Promise.all 并发时 22 个
 *   open/setFixture 互相覆盖（最后写入者赢），且用例内层 {pass:false} 曾被
 *   harness-base runCase 当作成功上报（detail 打成 [object Object]）——全量跑假绿。
 *   现在内层 pass:false 会转成 rejection，如实记 FAIL。
 *
 * P2 改写（2026-08-07 批次合同 §2 裁决）：
 *   grid-direct-enter 按裁决 2 改写为 keyboard-commit（卡片不再承载直入按钮）；
 *   detail 整页视图退役，fallen/escalation 等 detail 断言改锚右栏 preview
 *   （#arena-detail-title/#arena-detail-meta/#arena-opponents 元素 id 保持）；
 *   「全部重抽」留左栏控件条（#arena-reroll-all）；「换一批」随选中语义迁右栏决策头（#arena-roll-one）；
 *   唯一主 CTA = 右栏 CommitBar（.workbench-commit-primary.arena-detail-confirm）。
 */
var ArenaHarnessQA = (function() {
    'use strict';

    var CASES = [
        { id: 'panel-open',           title: 'Panel 打开并渲染标准卡片' },
        { id: 'snapshot-render',      title: 'Snapshot 更新 UI 状态' },
        { id: 'enter-success',        title: 'Enter 成功链路（detail 路径）' },
        { id: 'enter-fail-money',     title: '金钱不足时禁用挑战' },
        { id: 'close-btn',            title: '关闭按钮' },
        { id: 'close-btn-layered',    title: '子层内关闭按钮直接关面板（§5.5）' },
        { id: 'esc-close',            title: 'ESC 关闭' },
        { id: 'force-close',          title: 'Force Close' },
        { id: 'card-count',           title: '卡片数据完整性' },
        { id: 'blood-progression',    title: '当前存档血槽阈值、独立隐藏档与分档布局' },
        { id: 'hidden-mixed-enter',   title: '死线警报隐藏卡混编 roster 入场' },
        { id: 'standard-mixed-card',  title: '公开标准卡固定 mixed' },
        { id: 'standard-formation-stage', title: '标准模式右栏团队站位分页与模式限定' },
        { id: 'no-merc-meta-dressup', title: '无佣兵时元战队主角纸娃娃回退' },
        { id: 'no-merc-synthetic-dressup', title: '无佣兵时合成主角纸娃娃回退' },
        { id: 'roll-again',           title: '换一批重发 preview' },
        { id: 'reroll-all',           title: '全部重抽重发自动卡 preview' },
        { id: 'preview-switch-race',  title: '迟到 preview 回包被丢弃' },
        { id: 'equip-tooltip',        title: '装备 hover 发起 tooltip 请求 + cache' },
        { id: 'grid-batch-preview',   title: 'Panel 打开后统一 preview + 隐藏保密占位' },
        { id: 'calibrated-roster-authority', title: '标定组合仅提交 session id，Host 保持阵容权威' },
        { id: 'keyboard-commit',      title: '键盘提交 = 右栏同一 commit handler（P0 裁决 2）' },
        { id: 'grid-cache-consistency', title: '换一批后目录摘要同步更新' },
        { id: 'grid-money-disable',   title: '金钱不足 CommitBar 灰 / 卡仍可选中' },
        { id: 'grid-single-fail-retry', title: '单卡失败显示 ↻ + 重试' },
        { id: 'custom-match-p1',      title: '定制赛 P1 赛程代码入口' },
        { id: 'custom-match-p2',      title: '定制赛 P2 后台 single-case 委托' },
        { id: 'custom-match-pve',     title: '定制赛 PVE 玩家 vs 怪物' },
        { id: 'custom-match-feedback', title: '定制赛校验文案与浮条位置' },
        { id: 'custom-secondary-page', title: '定制赛 P3 参数页 SecondaryPage/焦点栈/CommitBar' },
        { id: 'fallen-mode-cards',    title: '堕落模式 tab 与势力卡派生' },
        { id: 'fallen-detail-commit', title: '堕落卡 detail/换一批/commit' },
        { id: 'fallen-partial-known', title: '堕落模式部分已知出卡集合' },
        { id: 'escalation-mode-flow', title: '爬升模式卡片与 commit payload' },
        { id: 'known-empty-standard-only', title: '全未知时默认解锁卡仍可用' },
        { id: 'enter-fail-toast',     title: 'Enter 失败 toast 反馈' },
        { id: 'keyboard-baseline',    title: '键盘基线（focus/语义/Esc 归属）' },
        { id: 'overflow-1024',        title: '1024×576 零横向溢出' },
        { id: 'long-text-clipping',   title: '长中文文案裁剪不失控' }
    ];

    function runSuite(api, host, onlyCase) {
        var tests = CASES;
        if (onlyCase) {
            tests = tests.filter(function(c) { return c.id === onlyCase; });
            if (tests.length === 0) {
                return Promise.resolve(MinigameHarness.normalizeBundle([
                    { id: onlyCase, title: 'unknown case', pass: false, detail: 'case not found' }
                ]));
            }
        }
        // 串行执行 + 每用例前置复位：全部用例共享同一 panel/host 全局态，
        // 并发会让 open/setFixture/setKnownEnemies 互相覆盖（最后写入者赢）。
        var results = [];
        var chain = Promise.resolve();
        tests.forEach(function(tc) {
            chain = chain.then(function() {
                resetCaseEnvironment(host);
                return runCaseIsolated(api, host, tc);
            }).then(function(r) {
                results.push(r);
            });
        });
        return chain.then(function() {
            return MinigameHarness.normalizeBundle(results);
        });
    }

    // 单用例执行：内层 {pass:false, detail} 转成 rejection，让 harness-base 如实记 FAIL。
    function runCaseIsolated(api, host, tc) {
        return api.runCase(tc.id, tc.title, function() {
            return runCase(api, host, tc.id).then(function(result) {
                if (result && result.pass === false) {
                    throw new Error(result.detail || (tc.id + ' failed'));
                }
                return (result && typeof result.detail === 'string') ? result.detail : '';
            });
        });
    }

    // 用例前置复位：对齐 --case 单跑的初始条件（面板重开 = 新 session = 新 snapshot）。
    // arena 的 reopen 是 rebind no-op（不重发 snapshot），所以必须先 Panels.close()
    // 让本用例的 host.open() 走完整 onOpen，本用例自设的 fixture/knownEnemies 才生效。
    function resetCaseEnvironment(host) {
        if (window.Panels && Panels.getActive && Panels.getActive()) {
            try { Panels.close(); } catch (e) {}
        }
        host.setFixture('normal');
        if (host.resetKnownEnemies) host.resetKnownEnemies();
        if (host.resetCalibratedRosters) host.resetCalibratedRosters();
        if (host.resetBloodWins) host.resetBloodWins();
        host.resetPreviewState();
        host.enterMessages = [];
        host.sentMessages = [];
        host.nextEnterError = '';
        if (host.resetCustomState) host.resetCustomState();
    }

    function runCase(api, host, id) {
        switch (id) {
            case 'panel-open':              return casePanelOpen(api, host);
            case 'snapshot-render':         return caseSnapshotRender(api, host);
            case 'enter-success':           return caseEnterSuccess(api, host);
            case 'enter-fail-money':        return caseEnterFailMoney(api, host);
            case 'close-btn':               return caseCloseBtn(api, host);
            case 'close-btn-layered':       return caseCloseBtnLayered(api, host);
            case 'esc-close':               return caseEscClose(api, host);
            case 'force-close':             return caseForceClose(api, host);
            case 'card-count':              return caseCardCount(api, host);
            case 'blood-progression':       return caseBloodProgression(api, host);
            case 'hidden-mixed-enter':      return caseHiddenMixedEnter(api, host);
            case 'standard-mixed-card':     return caseStandardMixedCard(api, host);
            case 'standard-formation-stage': return caseStandardFormationStage(api, host);
            case 'no-merc-meta-dressup':    return caseNoMercMetaDressup(api, host);
            case 'no-merc-synthetic-dressup': return caseNoMercSyntheticDressup(api, host);
            case 'roll-again':              return caseRollAgain(api, host);
            case 'reroll-all':              return caseRerollAll(api, host);
            case 'preview-switch-race':     return casePreviewSwitchRace(api, host);
            case 'equip-tooltip':           return caseEquipTooltip(api, host);
            case 'grid-batch-preview':      return caseGridBatchPreview(api, host);
            case 'calibrated-roster-authority': return caseCalibratedRosterAuthority(api, host);
            case 'keyboard-commit':         return caseKeyboardCommit(api, host);
            case 'grid-cache-consistency':  return caseGridCacheConsistency(api, host);
            case 'grid-money-disable':      return caseGridMoneyDisable(api, host);
            case 'grid-single-fail-retry':  return caseGridSingleFailRetry(api, host);
            case 'custom-match-p1':         return caseCustomMatchP1(api, host);
            case 'custom-match-p2':         return caseCustomMatchP2(api, host);
            case 'custom-match-pve':        return caseCustomMatchPve(api, host);
            case 'custom-match-feedback':   return caseCustomMatchFeedback(api, host);
            case 'custom-secondary-page':   return caseCustomSecondaryPage(api, host);
            case 'fallen-mode-cards':       return caseFallenModeCards(api, host);
            case 'fallen-detail-commit':    return caseFallenDetailCommit(api, host);
            case 'fallen-partial-known':    return caseFallenPartialKnown(api, host);
            case 'escalation-mode-flow':    return caseEscalationModeFlow(api, host);
            case 'known-empty-standard-only': return caseKnownEmptyStandardOnly(api, host);
            case 'enter-fail-toast':        return caseEnterFailToast(api, host);
            case 'keyboard-baseline':       return caseKeyboardBaseline(api, host);
            case 'overflow-1024':           return caseOverflow1024(api, host);
            case 'long-text-clipping':      return caseLongTextClipping(api, host);
            default:                        return Promise.resolve({ pass: false, detail: 'unknown case' });
        }
    }

    // ── 公共辅助：等 batch preview 全部完成（snapshot 回包后立即并发当前卡片集 → 全部成功回包） ──
    // 等待条件：所有 grid 摘要 span 都已脱离 loading 态（即 _previewCache 各 cardIdx 都填了）。
    // 测试新流程下进 detail 的标准准备步骤：先等 batch 完成，确保 cache 命中跳过 detail 内的 preview 请求。
    function waitBatchPreviewReady(api) {
        return api.waitFor(function() {
            var cards = document.querySelectorAll('#arena-grid .arena-card');
            var loading = document.querySelectorAll('.arena-card-opponents-loading');
            return cards.length > 0 && loading.length === 0;
        }, 3000, 'batch preview 全部完成（grid 摘要无 loading）');
    }

    function portraitHasVisiblePixels(host) {
        var img = host && host.querySelector('img');
        if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) return false;
        try {
            var canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 32;
            var context = canvas.getContext('2d', { willReadFrequently: true });
            context.drawImage(img, 0, 0, 32, 32);
            var pixels = context.getImageData(0, 0, 32, 32).data;
            for (var i = 3; i < pixels.length; i += 4) if (pixels[i] > 4) return true;
        } catch (ignore) {}
        return false;
    }

    // ── P2 公共辅助：右栏决策面（CommitBar 唯一主 CTA + 状态文本）与选中语义 ──
    function commitPrimary() {
        return document.querySelector('.arena-decision .workbench-commit-primary');
    }
    function commitStatusText() {
        var el = document.querySelector('.arena-decision .workbench-commit-status');
        return el ? (el.textContent || '') : '';
    }
    function waitCommitEnabled(api) {
        return api.waitFor(function() {
            var btn = commitPrimary();
            return btn && !btn.disabled;
        }, 2000, 'CommitBar 主 CTA enabled');
    }
    function waitCommitDisabled(api, reason) {
        return api.waitFor(function() {
            var btn = commitPrimary();
            return btn && btn.disabled && (!reason || commitStatusText().indexOf(reason) >= 0);
        }, 2000, 'CommitBar 主 CTA disabled' + (reason ? '（' + reason + '）' : ''));
    }
    // 点卡 = 选中（右栏 preview 更新；cache 命中时不发新 preview）
    function clickCard(idx) {
        var el = document.querySelector('#arena-grid .arena-card[data-index="' + idx + '"]');
        if (el) el.click();
        return el;
    }

    function rosterSig(roster) {
        return (roster || []).map(function(r) {
            var params = r.parameters || r.Parameters || r['参数'];
            return String(r.id || r.type) + '@' + r.level + 'x' + r.count + (params ? '~' + JSON.stringify(params) : '');
        }).join(',');
    }

    function rosterTotal(roster) {
        var total = 0;
        roster = roster || [];
        for (var i = 0; i < roster.length; i++) total += Number(roster[i].count) || 0;
        return total;
    }

    function standardPreviewMessageCount(cards) {
        var count = 0;
        cards = cards || [];
        for (var i = 0; i < cards.length; i++) {
            if (!cards[i].isCustom) count++;
        }
        return count;
    }

    function standardRoleCounts(cards) {
        var counts = { merc: 0, monster: 0, mixed: 0 };
        cards = cards || [];
        for (var i = 0; i < cards.length; i++) {
            if (cards[i].mode !== 'standard') continue;
            var role = cards[i].standardRole || 'merc';
            counts[role] = (counts[role] || 0) + 1;
        }
        return counts;
    }

    function findPublicCardIndexByRole(cards, role, nth) {
        cards = cards || [];
        nth = nth || 1;
        var seen = 0;
        for (var i = 0; i < cards.length; i++) {
            if (cards[i].mode !== 'standard') continue;
            if ((cards[i].standardRole || 'merc') === role) {
                seen++;
                if (seen === nth) return i;
            }
        }
        return -1;
    }

    function assertMixedRoster(api, opponents, label) {
        var humanoid = false;
        var nonhuman = false;
        opponents = opponents || [];
        for (var i = 0; i < opponents.length; i++) {
            if (opponents[i].rosterKind === 'humanoid') humanoid = true;
            if (opponents[i].rosterKind === 'nonhuman') nonhuman = true;
        }
        api.assert(humanoid && nonhuman, label + ' 应同时包含佣兵模板与怪物组 roster 单位');
    }

    function assertMercenaryMixedSquad(api, squad, label) {
        api.assert(squad && squad.source === 'mercenary', label + ' 应优先使用 mercenaries.json 普通佣兵做人形侧');
        assertMixedRoster(api, squad.opponents, label);
        var counts = countMixedRosterKinds(squad.opponents);
        api.assert(counts.merc > 0, label + ' 的人形侧应携带 mercId');
        var mercs = window.ArenaHarnessPreviewFixtures.mixedGroups.opponents.filter(function(row) { return row.mercId != null; });
        for (var i = 0; i < squad.opponents.length; i++) {
            var opponent = squad.opponents[i];
            if (opponent.mercId == null) continue;
            var projected = null;
            for (var m = 0; m < mercs.length; m++) {
                if (String(mercs[m].mercId) === String(opponent.mercId)) { projected = mercs[m]; break; }
            }
            api.assert(!!projected, label + ' 的 mercId 必须命中公开佣兵投影');
            api.assert(projected.portrait && projected.portrait.kind === 'dressup', label + ' 的佣兵投影必须携带 dressup actor');
            assertDressupActorEqual(api, opponent, projected.portrait.actor,
                label + ' mercId=' + opponent.mercId + ' 的公开预览必须等于 AS2 按同 mercId 重建的外观 tuple',
                projected);
        }
    }

    function stableEquipment(equipment) {
        var sorted = {};
        equipment = equipment && typeof equipment === 'object' ? equipment : {};
        Object.keys(equipment).sort().forEach(function(slot) { sorted[slot] = String(equipment[slot]); });
        return JSON.stringify(sorted);
    }

    function assertDressupActorEqual(api, opponent, expectedActor, label, expectedSourceTuple) {
        api.assert(opponent && opponent.portraitKind === 'dressup', label + ' 应显式声明 portraitKind=dressup');
        api.assert(opponent.portrait && opponent.portrait.kind === 'dressup' && opponent.portrait.actor,
            label + ' 应携带 portrait.actor');
        var actual = opponent.portrait.actor;
        api.assertEqual(actual.gender, expectedActor.gender, label + ' gender');
        api.assertEqual(String(actual.face), String(expectedActor.face), label + ' face');
        api.assertEqual(String(actual.hair), String(expectedActor.hair), label + ' hair');
        api.assertEqual(stableEquipment(actual.equipment), stableEquipment(expectedActor.equipment), label + ' equipment');
        var sourceTuple = expectedSourceTuple || expectedActor;
        api.assertEqual(opponent.gender, sourceTuple.gender, label + ' 顶层 gender');
        api.assertEqual(String(opponent.face), String(sourceTuple.face), label + ' 顶层 face');
        api.assertEqual(String(opponent.hair), String(sourceTuple.hair), label + ' 顶层 hair');
        api.assertEqual(stableEquipment(opponent.equipment), stableEquipment(sourceTuple.equipment), label + ' 顶层 equipment');
    }

    function catalogActorForOpponent(opponent) {
        var units = window.ArenaUnitCatalog && window.ArenaUnitCatalog.units || [];
        for (var i = 0; i < units.length; i++) {
            if (String(units[i].type || '') !== String(opponent.type || '')) continue;
            var portrait = units[i].portrait;
            return portrait && portrait.kind === 'dressup' ? portrait.actor : null;
        }
        return null;
    }

    function assertCatalogHydratedHumanoids(api, squad, label) {
        api.assert(squad && squad.opponents && squad.opponents.length, label + ' 应产出 roster');
        var humanoids = 0;
        for (var i = 0; i < squad.opponents.length; i++) {
            var opponent = squad.opponents[i];
            if (opponent.rosterKind !== 'humanoid') continue;
            humanoids++;
            var expectedActor = catalogActorForOpponent(opponent);
            api.assert(!!expectedActor, label + ' 的主角模板必须命中 ArenaUnitCatalog portrait.actor');
            assertDressupActorEqual(api, opponent, expectedActor, label + ' type=' + opponent.type);
        }
        api.assert(humanoids > 0, label + ' 应至少包含一个主角模板');
    }

    function countMixedRosterKinds(opponents) {
        var counts = { humanoid: 0, nonhuman: 0, merc: 0 };
        opponents = opponents || [];
        for (var i = 0; i < opponents.length; i++) {
            if (opponents[i].rosterKind === 'humanoid') {
                counts.humanoid++;
                if (opponents[i].mercId != null) counts.merc++;
            }
            if (opponents[i].rosterKind === 'nonhuman') counts.nonhuman++;
        }
        return counts;
    }

    // Hidden composition legality is exercised by the real C# generator/validator.
    // The Web contract is deliberately stronger: no member or group detail arrives.
    function assertHiddenProjection(api, state, index, label) {
        var squad = squadForState(state, index);
        api.assert(squad && squad.calibratedRosterId, label + ' 应携带冻结计划身份');
        api.assertEqual(squad.opponents.length, 1, label + ' 应仅保留一个保密占位');
        api.assertEqual(JSON.stringify(squad.opponents[0]), '{"hidden":true}', label + ' 不得下发成员、数量、等级、参数或肖像');
        api.assert(!squad.faction && !squad.source, label + ' 不得泄露内部来源或势力');
    }

    function squadForState(state, index) {
        return Object.assign({}, state.previewPlans[index] || {}, { opponents: state.previewCache[index] || [] });
    }

    function assertMetaTeamSquad(api, squad, label) {
        api.assert(squad && squad.source === 'meta-team', label + ' 应优先使用关卡拆解 meta-team');
        api.assert(squad.opponents && squad.opponents.length >= (squad.equivalentCount || 1),
            label + ' 的真实组合人数不应小于佣兵等效人数');
    }

    function countMonsterGroups(opponents) {
        var seen = {};
        var groups = 0;
        var nonhuman = 0;
        opponents = opponents || [];
        for (var i = 0; i < opponents.length; i++) {
            if (opponents[i].rosterKind !== 'nonhuman') continue;
            nonhuman++;
            var gid = opponents[i].sourceGroupId || '';
            if (gid && !seen[gid]) {
                seen[gid] = true;
                groups++;
            }
        }
        return { groups: groups, nonhuman: nonhuman };
    }

    function assertStandardMonsterGroupSquad(api, squad, card, label) {
        assertMetaTeamSquad(api, squad, label);
        var expectedGroups = Math.max(1, Math.min(4, Math.round(Number(card.opponentCount) || 1)));
        var counts = countMonsterGroups(squad.opponents);
        api.assertEqual(squad.equivalentCount, expectedGroups,
            label + ' 的等效人数应等于卡片对手数');
        api.assert(counts.groups >= expectedGroups,
            label + ' 应按对手数展开为多个怪物组');
        api.assert(counts.nonhuman > expectedGroups,
            label + ' 应让怪物组展开为怪海实体');
    }

    // ── case: panel-open ──
    function casePanelOpen(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('normal');
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return api.waitFor(function() {
                    return document.querySelectorAll('#arena-grid .arena-card').length >= 10;
                }, 2000, '权威标准卡 snapshot 渲染');
            })
            .then(function() {
                // P2：浏览面 = 共享 DualPaneShell（catalog-decision 封闭 profile 投影）
                var shell = document.querySelector('.arena-panel .workbench-shell');
                api.assert(!!shell, 'workbench-shell 不存在');
                api.assertEqual(shell.getAttribute('data-profile'), 'catalog-decision', '壳 profile 应为 catalog-decision');
                var grid = document.querySelector('.arena-grid');
                api.assert(!!grid, 'arena-grid 不存在');
                var cards = grid.querySelectorAll('.arena-card');
                api.assert(cards.length >= 10, '卡片数量应至少包含 10 个公开档位');
                // 壳 header 承载：模式 tabs（第一个 action）/ 密度切换 / 帮助 / 关闭
                var header = shell.querySelector('.workbench-header');
                api.assert(!!header.querySelector('.arena-modes .arena-mode-tab'), '壳 header 应承载模式 tabs');
                api.assert(!!header.querySelector('.item-grid-mode-toggle'), '壳 header 应承载目录密度切换');
                api.assert(!!header.querySelector('.workbench-help-btn'), '壳 header 应承载帮助入口');
                api.assert(!!header.querySelector('.workbench-close-btn'), '壳 header 应承载关闭按钮');
                api.assert(!!window.MercPortraits && typeof window.MercPortraits.mount === 'function', '竞技场应加载共享佣兵纸娃娃头像组件');
                var fullButton = header.querySelector('.item-grid-mode-option[data-layout-mode="full"]');
                var compactButton = header.querySelector('.item-grid-mode-option[data-layout-mode="compact"]');
                api.assert(!!fullButton && !!compactButton, '完整/紧凑布局按钮应同时存在');
                fullButton.click();
                var fullColumns = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
                api.assertEqual(fullColumns, 2, '完整模式应为 2 列识别卡，不再塞 4 列');
                var firstPortrait = grid.querySelector('.arena-card-portrait');
                api.assert(!!firstPortrait && !!firstPortrait.closest('.arena-card-overview'), '完整卡应以头像为第一视觉锚点');
                compactButton.click();
                var compactColumns = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
                api.assertEqual(compactColumns, 3, '紧凑模式应为 3 列速览卡，不再塞 4 列');
                var compactPortrait = grid.querySelector('.arena-card-portrait');
                api.assert(!!compactPortrait && parseFloat(getComputedStyle(compactPortrait).width) <= 50, '紧凑头像应收至 48px CSS 档');
                api.assert(getComputedStyle(grid.querySelector('.arena-card-stats')).display !== 'none', '紧凑态仍应保留对手数/等级语义');
                fullButton.click();
                // 换一批（右栏决策头）/ 全部重抽（左栏控件条）+ 打开默认选中首张可用合约（消除空白右栏）
                api.assert(!!document.getElementById('arena-roll-one'), '右栏决策头应有「换一批」控件');
                api.assert(document.getElementById('arena-roll-one').closest('.arena-decision-head') != null,
                    '「换一批」应挂在右栏决策头');
                api.assert(!!document.getElementById('arena-reroll-all'), '左栏应有「全部重抽」控件');
                api.assertEqual(window.ArenaPanel.getState().selectedCardIdx, 0, '打开时应默认选中首张合约卡，消除空白右栏');
                var firstCard = grid.querySelector('.arena-card[data-index="0"]');
                api.assert(!!firstCard && firstCard.classList.contains('arena-card-selected'), '默认选中卡应高亮 arena-card-selected');
                var primary = commitPrimary();
                api.assert(!!primary, '右栏应有 CommitBar 主 CTA');
                return waitCommitEnabled(api);
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: snapshot-render ──
    function caseSnapshotRender(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('poor');
                host.open();
                return api.waitFor(function() {
                    return document.querySelector('.arena-money-value') != null;
                }, 2000, 'money element');
            })
            .then(function() {
                // 等待 snapshot 回包渲染
                return api.waitFor(function() {
                    var el = document.querySelector('.arena-money-value');
                    return el && el.textContent.indexOf('1,000') >= 0;
                }, 2000, 'money rendered');
            })
            .then(function() {
                // 金钱不足时，高押金卡片应被禁用
                var disabled = document.querySelectorAll('.arena-card-disabled');
                api.assert(disabled.length >= 6, '贫穷状态下至少 6 张卡片应被禁用（实际: ' + disabled.length + '）');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: enter-success ──
    // P2 流程：panel 开 → snapshot → batch preview 全卡 → 等目录摘要全到 →
    //         点卡选中（cache 命中，无新 preview）→ 右栏 CommitBar 主 CTA → enter 协议带 cardIndex
    function caseEnterSuccess(api, host) {
        var cardIdx = 0;
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.enterMessages = [];
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                return api.waitFor(function() {
                    return document.querySelector('#arena-grid .arena-card-portrait-item[data-portrait-ref]');
                }, 3000, '标准模式怪物卡面头像挂载');
            })
            .then(function() {
                // 选中前记录 preview 消息计数 — 验证 cache 命中确实跳过新请求
                var cards = window.ArenaPanel.getCards();
                cardIdx = findPublicCardIndexByRole(cards, 'merc', 1);
                api.assert(cardIdx >= 0, '应能找到佣兵公开卡');
                var beforeCount = host.previewMessages.length;
                clickCard(cardIdx);
                return waitCommitEnabled(api).then(function() {
                    api.assertEqual(host.previewMessages.length, beforeCount, '选中时 cache 命中，不应发新 preview');
                });
            })
            .then(function() {
                return api.waitFor(function() {
                    var portrait = document.querySelector('.arena-opp-row .arena-opp-portrait');
                    return portrait && portrait.getAttribute('data-merc-portrait-source') === 'dressup';
                }, 6000, '竞技场佣兵右栏纸娃娃头像');
            })
            .then(function() {
                var rows = document.querySelectorAll('.arena-opp-row');
                api.assert(rows.length >= 1, '右栏对手行应被渲染（来自 batch cache）');
                api.assert(rows[0].querySelector('.arena-opp-portrait').classList.contains('merc-dressup-ready'), '佣兵右栏不应继续使用硬编码剪影');
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.selectedCardIdx, cardIdx, '选中态应为被点卡片');
                commitPrimary().click();
                return api.waitFor(function() {
                    return host.enterMessages.length > 0;
                }, 2000, 'enter message sent');
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var msg = host.enterMessages[host.enterMessages.length - 1];
                api.assert(msg.cmd === 'enter', '提交消息应为 enter');
                api.assertEqual(msg.cardIndex, cardIdx, '入场应带所选 cardIndex');
                api.assert(typeof msg.cardId === 'string' && msg.cardId.indexOf('arena-') === 0, 'enter 应只携带权威 cardId');
                api.assert(msg.expr === undefined && msg.deposit === undefined && msg.reward === undefined,
                    'P5 Web enter 不得携带 expr/deposit/reward');
                api.assert(Array.isArray(msg.formation), '标准公开卡 enter 应携带敌方站位 formation');
                var expectedCount = Math.min(12, cards[cardIdx].opponentCount);
                api.assertEqual(msg.formation.length, expectedCount, 'standard enter formation 条数应匹配同台对手数');
                for (var fi = 0; fi < msg.formation.length; fi++) {
                    var fItem = msg.formation[fi];
                    api.assertEqual(fItem.oppIndex, fi, 'formation oppIndex 应按序覆盖 0..N-1');
                    api.assert(typeof fItem.nx === 'number' && isFinite(fItem.nx) && fItem.nx >= 0 && fItem.nx <= 1,
                        'formation nx 应在 [0,1]');
                    api.assert(typeof fItem.ny === 'number' && isFinite(fItem.ny) && fItem.ny >= 0 && fItem.ny <= 1,
                        'formation ny 应在 [0,1]');
                }
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: enter-fail-money ──
    // 破产时高押金卡：选中/查看不受阻（预览可读），CommitBar 禁用并给出金钱不足原因
    function caseEnterFailMoney(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('broke');
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return document.querySelector('.arena-card-disabled') != null;
                }, 2000, 'disabled cards rendered');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                clickCard(0);
                return waitCommitDisabled(api, '金钱不足');
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.selectedCardIdx, 0, '破产状态下卡片仍可选中查看（预览不受阻）');
                var primary = commitPrimary();
                api.assert(!!primary, '找不到 CommitBar 主 CTA');
                api.assertEqual(primary.disabled, true, '破产状态下主 CTA 应被禁用');
                api.assert(commitStatusText().indexOf('押金') >= 0, '阻断原因应含押金数额');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: close-btn ──
    function caseCloseBtn(api, host) {
        return Promise.resolve()
            .then(function() {
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                var closeBtn = document.querySelector('.workbench-close-btn');
                api.assert(!!closeBtn, '关闭按钮不存在');
                closeBtn.click();
                return api.waitFor(function() {
                    return !Panels.getActive || Panels.getActive() !== 'arena';
                }, 2000, 'panel closed');
            })
            .then(function() {
                var msgs = host.sentMessages.filter(function(m) {
                    return m.type === 'panel' && m.cmd === 'close' && m.panel === 'arena';
                });
                api.assert(msgs.length >= 1, '应发送至少一条 close 消息');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: close-btn-layered（§5.5：子层内 header × 不逐层剥，直接关闭整个面板）──
    function caseCloseBtnLayered(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.sentMessages = [];
                if (host.resetCustomState) host.resetCustomState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                document.querySelector('.arena-mode-tab[data-mode="custom"]').click();
                return api.waitFor(function() {
                    return document.querySelector('.arena-card-custom') != null;
                }, 2000, 'custom card rendered');
            })
            .then(function() {
                document.querySelector('.arena-card-custom .arena-custom-side-red .arena-custom-side-edit').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customEditorPage === 'side' && st.customEditorScopeActive === true;
                }, 2000, 'editor opened in sub-layer');
            })
            .then(function() {
                var closeBtn = document.querySelector('.workbench-close-btn');
                api.assert(!!closeBtn, '编辑器子层内壳 header 关闭按钮应存在');
                closeBtn.click();
                return api.waitFor(function() {
                    return !Panels.getActive || Panels.getActive() !== 'arena';
                }, 2000, 'panel closed directly from sub-layer');
            })
            .then(function() {
                var msgs = host.sentMessages.filter(function(m) {
                    return m.type === 'panel' && m.cmd === 'close' && m.panel === 'arena';
                });
                api.assert(msgs.length >= 1, '子层 × 应直接发送面板 close 消息（不逐层剥）');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: esc-close ──
    function caseEscClose(api, host) {
        return Promise.resolve()
            .then(function() {
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                // 模拟 C# 发送 panel_esc
                chrome.webview.__dispatch({ type: 'panel_esc' });
                return api.waitFor(function() {
                    return !Panels.getActive || Panels.getActive() !== 'arena';
                }, 2000, 'panel closed via esc');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: force-close ──
    function caseForceClose(api, host) {
        return Promise.resolve()
            .then(function() {
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                host.forceClose();
                return api.waitFor(function() {
                    return !Panels.getActive || Panels.getActive() !== 'arena';
                }, 2000, 'panel force-closed');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: roll-again ──
    // 等 batch → 选中佣兵卡（cache 命中无新 preview）→ 右栏「换一批」（额外 1 条 preview）→
    // 验右栏对手仍渲、CommitBar 恢复可用
    function caseRollAgain(api, host) {
        var cardIdx = 0;
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var previewCount = standardPreviewMessageCount(cards);
                api.assertEqual(host.previewMessages.length, previewCount, 'batch 应为全部自动卡发出 Host preview');
                cardIdx = findPublicCardIndexByRole(cards, 'merc', 1);
                api.assert(cardIdx >= 0, '应能找到佣兵公开卡');
                clickCard(cardIdx);
                return api.waitFor(function() {
                    var btn = document.getElementById('arena-roll-one');
                    return btn && !btn.disabled;
                }, 2000, '选中后右栏「换一批」可用');
            })
            .then(function() {
                var before = host.previewMessages.length;
                document.getElementById('arena-roll-one').click();
                return api.waitFor(function() {
                    return host.previewMessages.length > before;
                }, 2000, 'rollAgain 触发额外 preview');
            })
            .then(function() {
                // 裁决 3：单卡重抽后、新 preview 到达前，该卡 commit 禁用
                var primary = commitPrimary();
                api.assertEqual(primary.disabled, true, '换一批飞行中 CommitBar 应禁用');
                var cards = window.ArenaPanel.getCards();
                api.assert(host.previewMessages.length >= standardPreviewMessageCount(cards) + 1, '换一批后总 preview 数应 >= 自动卡数 + 1');
                return waitCommitEnabled(api);
            })
            .then(function() {
                var rows = document.querySelectorAll('.arena-opp-row');
                api.assert(rows.length >= 1, '换一批后右栏对手应重新渲染');
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.selectedCardIdx, cardIdx, '换一批后选中卡保持不变（保留位置）');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: preview-switch-race ──
    // 验三元组隔离：选中卡 0「换一批」飞行中改选卡 1，卡 0 的迟到回包只写 cache、
    // 不污染卡 1 的右栏 preview（_selectedCardIdx 守护 + pending 记录逐字段比对）。
    function casePreviewSwitchRace(api, host) {
        var card0Idx = 0, card1Idx = 1;
        var card0Count = 1, card1Count = 1;
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                card0Idx = findPublicCardIndexByRole(cards, 'merc', 1);
                card1Idx = findPublicCardIndexByRole(cards, 'merc', 2);
                api.assert(card0Idx >= 0 && card1Idx >= 0, '应能找到两张佣兵公开卡');
                card0Count = cards[card0Idx].opponentCount;
                card1Count = cards[card1Idx].opponentCount;
                // 选中第一张佣兵卡：cache 命中，右栏立即渲对应人数
                clickCard(card0Idx);
                return api.waitFor(function() {
                    var rows = document.querySelectorAll('.arena-opp-row');
                    var rollBtn = document.getElementById('arena-roll-one');
                    return rows.length === card0Count && rollBtn && !rollBtn.disabled;
                }, 2000, 'card-0 右栏 preview 就绪');
            })
            .then(function() {
                // 点「换一批」→ 发新 preview，但回包未到（80ms mock 延迟）
                document.getElementById('arena-roll-one').click();
                // 立刻改选第二张佣兵卡（cache 命中，应渲对应人数）
                clickCard(card1Idx);
                return api.waitFor(function() {
                    var rows = document.querySelectorAll('.arena-opp-row');
                    return rows.length === card1Count;
                }, 2000, 'card-1 右栏 preview 渲完');
            })
            .then(function() {
                // 等卡 0 的 rollAgain 回包到达（mock 80ms + buffer）
                return new Promise(function(resolve) { setTimeout(resolve, 250); });
            })
            .then(function() {
                var rows = document.querySelectorAll('.arena-opp-row');
                api.assertEqual(rows.length, card1Count, '卡 0 换一批迟到回包不应污染卡 1 的右栏 preview（三元组隔离）');
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.selectedCardIdx, card1Idx, '选中应停在卡 1');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: equip-tooltip ──
    // 等 batch → 进 detail（cache 命中渲对手 + 装备格） → hover 装备 → equip_tooltip 请求 + cache →
    // 再 hover 同格 → 命中 cache 不发新请求
    function caseEquipTooltip(api, host) {
        function fireMouse(el, type) {
            var evt = document.createEvent('MouseEvent');
            evt.initMouseEvent(type, true, true, window, 0, 0, 0, 0, 0, false, false, false, false, 0, null);
            el.dispatchEvent(evt);
        }
        function countTooltipReqs() {
            return host.sentMessages.filter(function(m) { return m.cmd === 'equip_tooltip'; }).length;
        }
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.sentMessages = [];
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var cardIdx = findPublicCardIndexByRole(cards, 'merc', 1);
                api.assert(cardIdx >= 0, '应能找到佣兵公开卡');
                clickCard(cardIdx);
                return api.waitFor(function() {
                    var cells = document.querySelectorAll('#arena-opponents .arena-equip-cell[data-eq-raw]');
                    return cells.length > 0;
                }, 2000, 'equip cells rendered（右栏 preview）');
            })
            .then(function() {
                var cell = document.querySelector('.arena-equip-cell[data-eq-raw]');
                api.assert(!!cell, '应有装备格');
                fireMouse(cell, 'mouseenter');
                return api.waitFor(function() {
                    return countTooltipReqs() >= 1;
                }, 2000, 'equip_tooltip 请求发出');
            })
            .then(function() {
                // 等回包到达 + 写入 cache（mock 是 50ms 延迟）
                return new Promise(function(resolve) { setTimeout(resolve, 100); });
            })
            .then(function() {
                var cell = document.querySelector('.arena-equip-cell[data-eq-raw]');
                fireMouse(cell, 'mouseleave');
                var before = countTooltipReqs();
                fireMouse(cell, 'mouseenter');
                return new Promise(function(resolve) { setTimeout(resolve, 80); }).then(function() {
                    var after = countTooltipReqs();
                    api.assertEqual(after, before, '同 (raw|level) 再次 hover 应命中 cache，不发新请求');
                });
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    function caseBloodProgression(api, host) {
        var thresholds = [
            { wins: 0, cards: 2, public: 2, separators: 1, fillPercent: 0, highestTier: 1 },
            { wins: 2, cards: 4, public: 4, separators: 2, fillPercent: 25, highestTier: 2 },
            { wins: 5, cards: 8, public: 6, separators: 4, fillPercent: 50, highestTier: 3 },
            { wins: 10, cards: 10, public: 8, separators: 5, fillPercent: 75, highestTier: 4 },
            { wins: 20, cards: 12, public: 10, separators: 6, fillPercent: 100, highestTier: 5 }
        ];
        var sequence = Promise.resolve();
        thresholds.forEach(function(expected) {
            sequence = sequence.then(function() {
                if (window.Panels && Panels.getActive && Panels.getActive()) Panels.close();
                host.setFixture('normal');
                host.setBloodWins(expected.wins);
                host.open();
                return api.waitFor(function() {
                    var state = window.ArenaPanel && window.ArenaPanel.getState();
                    return Panels.getActive && Panels.getActive() === 'arena'
                        && state.snapshot && state.snapshot.bloodWins === expected.wins
                        && window.ArenaPanel.getCards().length === expected.cards;
                }, 3000, expected.wins + ' 胜快照与 ' + expected.cards + ' 张已解锁卡');
            }).then(function() {
                return waitBatchPreviewReady(api);
            }).then(function() {
                var cards = window.ArenaPanel.getCards();
                var publicCount = cards.filter(function(card) { return card.mode === 'standard'; }).length;
                var hiddenCount = cards.filter(function(card) { return card.mode === 'hidden'; }).length;
                api.assertEqual(publicCount, expected.public, expected.wins + ' 胜公开卡数量');
                api.assertEqual(hiddenCount, expected.wins >= 5 ? 2 : 0, expected.wins + ' 胜隐藏档统一在第三档开放');
                var gauge = document.getElementById('arena-blood-progress');
                api.assert(gauge && !gauge.hidden && gauge.dataset.wins === String(expected.wins), '血槽应显示当前存档胜场');
                api.assert(gauge.getAttribute('aria-valuetext').indexOf(expected.wins + ' 胜') >= 0, '血槽应提供胜场无障碍文本');
                var rail = gauge.querySelector('.arena-blood-rail');
                api.assert(rail.clientHeight > rail.clientWidth * 2, '血槽应为纵向轨道');
                api.assert(gauge.title && gauge.title.indexOf(expected.wins + ' / 20 胜') >= 0,
                    '血槽应提供悬停详情 title（实际=' + gauge.title + '）');
                var ticks = gauge.querySelectorAll('.arena-blood-tick');
                api.assertEqual(ticks.length, 5, '血槽应展示 0/2/5/10/20 五档刻度节点');
                api.assert(!!gauge.querySelector('.arena-blood-tick[data-hidden-gate="1"]'),
                    '血槽应标注隐藏档解锁门槛刻度节点');
                var fill = gauge.querySelector('.arena-blood-fill');
                api.assert(!!fill && fill.style.height === expected.fillPercent + '%',
                    '血槽填充应按四段等距映射（期望=' + expected.fillPercent + '%，实际=' + (fill && fill.style.height) + '）');
                if (expected.fillPercent > 0) {
                    var fillRect = fill.getBoundingClientRect();
                    var railRect = rail.getBoundingClientRect();
                    api.assert(Math.abs(fillRect.top - railRect.top) <= 2,
                        '血槽填充应自上而下延伸（fill.top=' + fillRect.top + ', rail.top=' + railRect.top + '）');
                }
                var fontNodes = gauge.querySelectorAll('.arena-blood-heading b, .arena-blood-tier-badge, .arena-blood-tick em, .arena-blood-wins strong, .arena-blood-wins small');
                for (var f = 0; f < fontNodes.length; f++) {
                    var fontSize = parseFloat(getComputedStyle(fontNodes[f]).fontSize);
                    api.assert(fontSize >= 10, '血槽文本字号必须 >= 10px（WB124）：' + fontNodes[f].textContent + '=' + fontSize);
                }
                var grid = document.getElementById('arena-grid');
                var gridRect = grid.getBoundingClientRect();
                var bloodRect = gauge.getBoundingClientRect();
                api.assert(bloodRect.right <= gridRect.left + 0.02, '血槽必须位于左栏卡片网格的左侧（blood.right=' + bloodRect.right + ', grid.left=' + gridRect.left + '）');
                api.assert(parseFloat(getComputedStyle(gauge).flexBasis) <= 66,
                    '血槽只应占用左栏的窄竖向侧栏（flexBasis=' + getComputedStyle(gauge).flexBasis + '）');
                api.assert(bloodRect.height >= gridRect.height * 0.8,
                    '血槽应贯穿目录可用高度而非顶部横条');
                var separators = document.querySelectorAll('#arena-grid .arena-blood-tier-separator');
                api.assertEqual(separators.length, expected.separators, expected.wins + ' 胜档次分割线数量');
                var separatorTiers = [];
                var hiddenCards = cards.filter(function(card) { return card.mode === 'hidden'; });
                var hiddenAnyEligible = hiddenCards.some(function(card) { return card.grantsBloodWin; });
                for (var s = 0; s < separators.length; s++) {
                    var sepTierRaw = separators[s].dataset.tier;
                    separatorTiers.push(sepTierRaw);
                    if (sepTierRaw === 'hidden') {
                        api.assert(separators[s].textContent.indexOf('隐藏档') >= 0
                            && separators[s].textContent.indexOf('5 胜解锁') >= 0,
                            expected.wins + ' 胜独立隐藏档分割线应标示隐藏档与 5 胜解锁');
                        api.assert(separators[s].textContent.indexOf('段位') < 0,
                            '独立隐藏档分割线不应占用或泄露标准段位区间');
                        api.assertEqual(separators[s].dataset.bloodActive, hiddenAnyEligible ? '1' : '0',
                            expected.wins + ' 胜独立隐藏档分割线 bloodActive 标记');
                        continue;
                    }
                    var sepTier = Number(sepTierRaw);
                    var expectedActive = sepTier >= expected.highestTier ? '1' : '0';
                    api.assertEqual(separators[s].dataset.bloodActive, expectedActive,
                        expected.wins + ' 胜第 ' + sepTier + ' 档分割线 bloodActive 标记');
                    if (expectedActive === '1') {
                        api.assert(separators[s].textContent.indexOf('积血槽') >= 0,
                            expected.wins + ' 胜第 ' + sepTier + ' 档分割线应标示积血槽');
                    } else {
                        api.assert(separators[s].textContent.indexOf('不计血槽') >= 0,
                            expected.wins + ' 胜第 ' + sepTier + ' 档分割线应标示不计血槽');
                    }
                }
                var cardEls = document.querySelectorAll('#arena-grid .arena-card[data-index]');
                for (var ce = 0; ce < cardEls.length; ce++) {
                    var ceIdx = Number(cardEls[ce].dataset.index);
                    var ceCard = cards[ceIdx];
                    var expectedEligible = ceCard.progressTier >= expected.highestTier ? '1' : '0';
                    api.assertEqual(cardEls[ce].dataset.bloodEligible, expectedEligible,
                        expected.wins + ' 胜卡片 ' + ceIdx + ' data-blood-eligible');
                }
                var seenHidden = false;
                for (var i = 0; i < cards.length; i++) {
                    if (cards[i].mode === 'hidden') {
                        seenHidden = true;
                    } else {
                        api.assert(!seenHidden, '所有标准卡应严格排在独立隐藏档之前：' + cards[i].id);
                    }
                }
                api.assert(grid.scrollWidth <= grid.clientWidth + 1, '分档卡片与分割线不得造成横向溢出');
                if (expected.wins === 2) {
                    clickCard(0);
                    return api.waitFor(function() {
                        return window.ArenaPanel.getState().selectedCardIdx === 0;
                    }, 2000, '2 胜选中低档卡 0').then(function() {
                        var lowStatus = commitStatusText();
                        api.assert(lowStatus.indexOf('不计血槽') >= 0,
                            '2 胜选中低档卡 CommitBar 应提示不计血槽（实际=' + lowStatus + '）');
                        api.assertEqual(gauge.dataset.previewGain, '0',
                            '2 胜选中低档卡不应显示 +1 胜血槽预充段');
                        clickCard(2);
                        return api.waitFor(function() {
                            return window.ArenaPanel.getState().selectedCardIdx === 2;
                        }, 2000, '2 胜选中最高档卡 2');
                    }).then(function() {
                        var highStatus = commitStatusText();
                        api.assert(highStatus.indexOf('胜场+1血槽') >= 0,
                            '2 胜选中最高档卡 CommitBar 应提示胜场+1血槽（实际=' + highStatus + '）');
                        api.assertEqual(gauge.dataset.previewGain, '1',
                            '2 胜选中最高档卡应显示 +1 胜血槽预充段');
                        var previewEl = gauge.querySelector('.arena-blood-preview');
                        api.assert(!!previewEl && parseFloat(previewEl.style.height) > 0,
                            '2 胜选中最高档卡预充段高度应大于 0');
                        var tier2Tick = gauge.querySelector('.arena-blood-tick[data-tier="2"]');
                        var tier3Tick = gauge.querySelector('.arena-blood-tick[data-tier="3"]');
                        api.assert(!!tier2Tick && !tier2Tick.disabled, '已解锁第 2 档刻度应可点击定位');
                        api.assert(!!tier3Tick && tier3Tick.disabled, '未解锁第 3 档刻度应处于禁用态');
                        tier2Tick.click();
                        var sep2 = grid.querySelector('.arena-blood-tier-separator[data-tier="2"]');
                        api.assert(!!sep2 && sep2.classList.contains('arena-blood-tier-flash'),
                            '点击已解锁刻度应高亮定位对应档次分割线');
                    });
                }
                if (expected.wins === 5) {
                    api.assertEqual(separatorTiers.join(','), '1,2,3,hidden',
                        '5 胜分割线应精确为第 1/2/3 档与独立隐藏档（不得提前出现第 4/5 档）');
                    api.assertEqual(cards[5].index, 6, '5 胜应开放到公开段位 6');
                    api.assert(cards[6].isHiddenChallenge && cards[6].hiddenLabel === '死线警报 I',
                        '死线警报 I 应位于独立隐藏档首位');
                    api.assert(cards[7].isHiddenChallenge && cards[7].hiddenLabel === '死线警报 II',
                        '死线警报 II 应位于独立隐藏档次位');
                    clickCard(6);
                    return api.waitFor(function() {
                        return window.ArenaPanel.getState().selectedCardIdx === 6;
                    }, 2000, '选中独立隐藏档首张隐藏卡').then(function() {
                        var text = document.getElementById('arena-opponents').textContent || '';
                        api.assert(text.indexOf('配置保密') >= 0, '隐藏档只能显示配置保密');
                        assertHiddenProjection(api, window.ArenaPanel.getState(), 6, '独立隐藏档首张隐藏卡');
                        api.assertEqual(document.getElementById('arena-opp-summary-6').textContent,
                            '配置保密', '隐藏档摘要不保留冗余已抽取状态');
                        return waitCommitEnabled(api);
                    }).then(function() {
                        commitPrimary().click();
                        return api.waitFor(function() {
                            return host.enterMessages.length > 0;
                        }, 2000, '独立隐藏档隐藏卡入场');
                    }).then(function() {
                        var message = host.enterMessages[host.enterMessages.length - 1];
                        api.assertEqual(message.cardIndex, 10,
                            '界面第 7 张隐藏卡仍须提交原始权威 previewIndex');
                        var plan = window.ArenaPanel.getState().previewPlans[6];
                        api.assert(plan && message.calibratedRosterId === plan.calibratedRosterId
                            && message.generation === plan.generation,
                            '隐藏卡重排后仍须提交同一冻结计划');
                        api.assert(message.roster === undefined, '隐藏卡重排后不得携带真实 roster');
                    });
                }
                if (expected.wins === 20) {
                    api.assertEqual(separatorTiers.join(','), '1,2,3,4,5,hidden',
                        '20 胜分割线应精确为第 1–5 档与独立隐藏档');
                    api.assert(cards[10].isHiddenChallenge && cards[11].isHiddenChallenge,
                        '20 胜两张隐藏卡应统一位于第 5 档之后的独立隐藏档');
                    var tops = {};
                    var children = grid.children;
                    for (var c = 0; c < children.length; c++) tops[children[c].offsetTop] = true;
                    api.assert(Object.keys(tops).length > 2, '同档卡片应允许自然多行排列');
                    api.assert(grid.scrollHeight >= grid.clientHeight, '分档网格应保持纵向滚动容器');
                    var compactBtn = document.querySelector('.item-grid-mode-option[data-layout-mode="compact"]');
                    var fullBtn = document.querySelector('.item-grid-mode-option[data-layout-mode="full"]');
                    var wasCompact = compactBtn && compactBtn.getAttribute('aria-pressed') === 'true';
                    if (compactBtn && !wasCompact) {
                        compactBtn.click();
                        var compactGridRect = grid.getBoundingClientRect();
                        var compactBloodRect = gauge.getBoundingClientRect();
                        api.assert(compactBloodRect.right <= compactGridRect.left + 0.02,
                            '紧凑态下血槽仍应位于左栏卡片网格左侧');
                        api.assert(grid.scrollWidth <= grid.clientWidth + 1,
                            '紧凑态下分档契约卡片与章头不得造成横向溢出');
                        if (fullBtn) fullBtn.click();
                    }
                }
            });
        });
        return sequence.then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: card-count ──
    function caseCardCount(api, host) {
        return Promise.resolve()
            .then(function() {
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel ? window.ArenaPanel.getCards() : null;
                api.assert(!!cards, 'ArenaPanel.getCards 应返回数据');
                api.assertEqual(cards.length, 12, 'harness 标准模式应有 10 张公开卡 + 2 张隐藏警报卡');
                var hidden = cards.filter(function(c) { return !!c.isHiddenChallenge; });
                api.assertEqual(hidden.length, 2, '应有 2 张隐藏警报卡');
                var roleCounts = standardRoleCounts(cards);
                api.assertEqual(roleCounts.merc, 7, '公开标准卡应固定 7 张佣兵卡');
                api.assertEqual(roleCounts.monster, 2, '公开标准卡应固定 2 张怪物组卡');
                api.assertEqual(roleCounts.mixed, 1, '公开标准卡应固定 1 张 mixed 卡');
                for (var i = 0; i < cards.length; i++) {
                    if (cards[i].mode !== 'standard') continue;
                    api.assert(cards[i].countMin <= cards[i].opponentCount && cards[i].opponentCount <= cards[i].countMax,
                        '公开卡 ' + i + ' 的人数应在随机范围内');
                    api.assert(cards[i].opponentCount <= 4, '公开卡 ' + i + ' 的人数不应超过 4');
                }
                for (var h = 0; h < hidden.length; h++) {
                    api.assert(hidden[h].economyMultiplier > 1, '隐藏卡应有经济倍率补偿');
                    api.assert(hidden[h].opponentCount <= 4, '隐藏卡佣兵等效人数不应超过 4');
                }
                api.assert(hidden[0].opponentCount >= 2 && hidden[0].opponentCount <= 3,
                    '死线警报 I 为满足混编实际应限定在 2-3 人');
                api.assertEqual(hidden[0].hiddenLabel, '死线警报 I', '隐藏卡 I 标签应为死线警报');
                api.assertEqual(hidden[1].opponentCount, 4, '死线警报 II 应固定 4 人');
                api.assertEqual(hidden[1].hiddenLabel, '死线警报 II', '隐藏卡 II 标签应为死线警报');
                var state = window.ArenaPanel.getState();
                var hiddenIndices = [];
                for (var hi = 0; hi < cards.length; hi++) {
                    if (cards[hi].isHiddenChallenge) hiddenIndices.push(hi);
                }
                api.assertEqual(state.cardKind[hiddenIndices[0]], 'mixed', '死线警报 I 应绑定 Host 保密混编计划');
                api.assertEqual(state.cardKind[hiddenIndices[1]], 'mixed', '死线警报 II 应绑定 Host 保密混编计划');
                assertHiddenProjection(api, state, hiddenIndices[0], '死线警报 I');
                assertHiddenProjection(api, state, hiddenIndices[1], '死线警报 II');
                var totalDeposit = cards.reduce(function(s, c) { return s + c.deposit; }, 0);
                var totalReward = cards.reduce(function(s, c) { return s + c.reward; }, 0);
                api.assert(totalDeposit > 0, '押金总和应大于 0');
                api.assert(totalReward > 0, '奖金总和应大于 0');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: hidden-mixed-enter ──
    function caseHiddenMixedEnter(api, host) {
        var hiddenIdx = -1;
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.enterMessages = [];
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                for (var h = 0; h < cards.length; h++) {
                    if (cards[h].hiddenLabel === '死线警报 II') { hiddenIdx = h; break; }
                }
                var card = cards[hiddenIdx];
                api.assert(card && card.isHiddenChallenge, '应按身份找到死线警报 II');
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.cardKind[hiddenIdx], 'mixed', '隐藏卡应为 mixed roster');
                assertHiddenProjection(api, state, hiddenIdx, '隐藏警报卡');
                // P2：隐藏卡可选中，但右栏保持「配置保密」（不渲染对手行）——
                // 旧 detail 按钮禁用语义 = 选中可看经济面、不可看阵容
                clickCard(hiddenIdx);
                return waitCommitEnabled(api);
            })
            .then(function() {
                var rows = document.querySelectorAll('#arena-opponents .arena-opp-row');
                api.assertEqual(rows.length, 0, '隐藏卡右栏不应渲染对手配置行');
                api.assert(document.getElementById('arena-opponents').textContent.indexOf('保密') >= 0,
                    '隐藏卡右栏应提示配置保密');
                commitPrimary().click();
                return api.waitFor(function() {
                    return host.enterMessages.length > 0;
                }, 2000, 'hidden enter message sent');
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var msg = host.enterMessages[host.enterMessages.length - 1];
                api.assertEqual(msg.cmd, 'enter', '消息应为 enter');
                api.assertEqual(msg.cardIndex, cards[hiddenIdx].previewIndex, '隐藏卡入场应带权威 previewIndex');
                var plan = window.ArenaPanel.getState().previewPlans[hiddenIdx];
                api.assertEqual(msg.calibratedRosterId, plan.calibratedRosterId, '隐藏入场应回传同一冻结 ID');
                api.assertEqual(msg.generation, plan.generation, '隐藏入场应回传同一预览世代');
                api.assert(msg.roster === undefined, '隐藏入场不得由 Web 重建或携带真实 roster');
                api.assert(msg.formation === undefined, '机密隐藏卡 enter 不得携带 formation');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: standard-mixed-card ──
    function caseStandardMixedCard(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                // 全量已知仅选择 Host 响应 fixture；生成与解锁合法性在真实 C# oracle 覆盖。
                host.setKnownEnemies(window.ArenaQaKnownFixtures.all());
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                var cards = window.ArenaPanel.getCards();
                var roleCounts = standardRoleCounts(cards);
                api.assertEqual(roleCounts.mixed, 1, '公开标准卡应有且仅有 1 张 mixed 角色卡');
                api.assertEqual(roleCounts.monster, 2, '公开标准卡应有且仅有 2 张怪物组角色卡');
                var mixedIdx = -1;
                var monsterChecked = 0;
                for (var i = 0; i < cards.length; i++) {
                    if (cards[i].mode === 'standard' && state.cardKind[i] === 'mixed') { mixedIdx = i; break; }
                }
                for (var m = 0; m < cards.length; m++) {
                    if (cards[m].mode !== 'standard' || cards[m].standardRole !== 'monster') continue;
                    api.assertEqual(state.cardKind[m], 'monster', '公开标准怪物组卡应投影 Host monster 计划');
                    assertStandardMonsterGroupSquad(api, squadForState(state, m), cards[m], '公开标准怪物组卡 ' + m);
                    monsterChecked++;
                }
                api.assertEqual(monsterChecked, 2, '应检查 2 张公开标准怪物组卡');
                api.assert(mixedIdx >= 0, '公开标准卡应至少抽出一张 mixed');
                api.assertEqual(cards[mixedIdx].standardRole, 'mixed', '运行态 mixed 应来自卡片固定 mixed 角色');
                var squad = squadForState(state, mixedIdx);
                assertMercenaryMixedSquad(api, squad, '公开标准 mixed 卡');
                var mixedTotal = Math.max(2, Math.min(4, Math.round(Number(cards[mixedIdx].opponentCount) || 2)));
                var expectedMixedGroups = Math.max(1, mixedTotal - 1);
                var mixedGroupCounts = countMonsterGroups(squad.opponents);
                api.assert(mixedGroupCounts.groups >= expectedMixedGroups,
                    '公开 mixed 卡的怪物槽位应展开为多个怪物组');
                api.assert(mixedGroupCounts.nonhuman > expectedMixedGroups,
                    '公开 mixed 卡的怪物组应展开为怪海实体');
                var hasPlayerTemplate = false;
                for (var j = 0; j < squad.opponents.length; j++) {
                    if (squad.opponents[j].rosterKind === 'humanoid' &&
                        squad.opponents[j].mercId != null &&
                        /主角/.test(String(squad.opponents[j].spritename || ''))) {
                        hasPlayerTemplate = true;
                    }
                }
                api.assert(hasPlayerTemplate, '公开 mixed 卡的人形侧应为 mercenaries.json 佣兵单位');
                var detailTarget = clickCard(mixedIdx);
                api.assert(!!detailTarget, '公开 mixed 卡应可选中');
                return api.waitFor(function() {
                    var meta = document.getElementById('arena-detail-meta');
                    return meta && /实体/.test(meta.textContent || '') &&
                        document.querySelectorAll('#arena-opponents .arena-opp-row-monster').length > 0;
                }, 2000, 'mixed 右栏 preview 应显示等效/实体 roster 语义');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) {
                return { pass: false, detail: String(e.message || e) };
            });
    }

    // Fixed Host response fixtures exercise visual hydration only. Eligibility,
    // fallback selection and legacy missing-gender normalization live in C# tests.
    function caseNoMercDressup(api, host, source) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.setKnownEnemies(window.ArenaQaKnownFixtures.all());
                host.resetPreviewState();
                host._previewScenario = source;
                host.open();
                return waitPanelActive(api);
            })
            .then(function() { return waitBatchPreviewReady(api); })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var index = findPublicCardIndexByRole(cards, 'mixed', 1);
                var squad = squadForState(window.ArenaPanel.getState(), index);
                api.assertEqual(squad.source, source, '无佣兵分支应完整消费 Host ' + source + ' 响应');
                assertMixedRoster(api, squad.opponents, '无佣兵 ' + source + ' 展示');
                assertCatalogHydratedHumanoids(api, squad, '无佣兵 ' + source + ' 展示');
                clickCard(index);
                ArenaChallengeBrowser.renderOpponents(squad.opponents);
                return api.waitFor(function() {
                    return document.querySelector('.arena-opp-portrait.arena-portrait-merc.merc-dressup-ready[data-merc-portrait-source="dressup"]');
                }, 7000, source + ' humanoid mounts dressup portrait');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }
    function caseNoMercMetaDressup(api, host) { return caseNoMercDressup(api, host, 'meta-team'); }
    function caseNoMercSyntheticDressup(api, host) { return caseNoMercDressup(api, host, 'synthetic'); }

    // ── case: reroll-all ──
    function caseRerollAll(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.resetPreviewState();
                for (var fp = 0; fp < 10; fp++) host.failNextPreviewForCard(fp, 'stock_insufficient');
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                // 先选中一张卡，让决策面处于可提交前的真实状态
                var cards = window.ArenaPanel.getCards();
                clickCard(findPublicCardIndexByRole(cards, 'monster', 1) >= 0 ? findPublicCardIndexByRole(cards, 'monster', 1) : 0);
                return api.waitFor(function() {
                    return window.ArenaPanel.getState().selectedCardIdx >= 0;
                }, 2000, '卡片已选中');
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var expectedPreviewCount = standardPreviewMessageCount(cards);
                var before = host.previewMessages.length;
                var btn = document.getElementById('arena-reroll-all');
                api.assert(!!btn && !btn.disabled && !btn.hidden, '全部重抽按钮应可用');
                btn.click();
                // P0 裁决 3：全部重抽 → 整个决策面失效（清空 selection 与 commit 可用性）
                api.assertEqual(window.ArenaPanel.getState().selectedCardIdx, -1, '全部重抽应清空选中');
                var primary = commitPrimary();
                api.assert(!!primary && primary.disabled, '全部重抽后 CommitBar 应禁用');
                api.assert(commitStatusText().indexOf('选择左侧合约') >= 0, '全部重抽后决策面应归空态');
                return api.waitFor(function() {
                    return host.previewMessages.length >= before + expectedPreviewCount;
                }, 3000, '全部重抽应重发所有自动卡 Host preview');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ════════════════════════════════════════════════════════════════════════════
    // 新增 case：grid 增强相关（batch preview / 直入 / cache 一致性 / money disable / 失败重试）
    // ════════════════════════════════════════════════════════════════════════════

    // ── case: grid-batch-preview ──
    // panel open + snapshot 回包后，全部自动卡立即并发 Host preview；隐藏卡仅缓存保密占位。
    // 全部 card grid 摘要脱离 loading 态（成功 cache 或失败态均不再 loading）。
    function caseGridBatchPreview(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var previewCount = standardPreviewMessageCount(cards);
                api.assertEqual(host.previewMessages.length, previewCount, '全部自动卡应各发一次 Host preview');
                // 验 cardIndex 全覆盖 — 用 set 断言去重数量
                var seen = {};
                for (var i = 0; i < host.previewMessages.length; i++) {
                    var idx = host.previewMessages[i].cardIndex;
                    api.assert(typeof idx === 'number' && idx >= 0 && idx < 12, 'preview 应带合法权威 cardIndex（实际: ' + idx + '）');
                    var previewCard = cards.find(function(card) { return card.previewIndex === idx; });
                    api.assert(previewCard && !previewCard.isCustom, '每条 preview 应对应自动挑战卡');
                    seen[idx] = true;
                }
                api.assertEqual(Object.keys(seen).length, previewCount, 'cardIndex 应覆盖全部自动卡各一次');
                for (var p = 0; p < cards.length; p++) {
                    api.assert(seen[cards[p].previewIndex] === true, '自动卡 ' + p + ' 应发出 Host preview');
                }
            })
            .then(function() {
                // 验所有 grid 摘要都不为 loading 文本
                var cards = window.ArenaPanel.getCards();
                for (var i = 0; i < cards.length; i++) {
                    var sumEl = document.getElementById('arena-opp-summary-' + i);
                    api.assert(!!sumEl, '卡片 ' + i + ' 摘要 span 应存在');
                    api.assert(!sumEl.classList.contains('arena-card-opponents-loading'), '卡片 ' + i + ' 摘要应脱离 loading 态');
                    api.assert(sumEl.textContent.indexOf('抽取中') === -1, '卡片 ' + i + ' 摘要不应含"抽取中"');
                    api.assert(sumEl.textContent.length > 0, '卡片 ' + i + ' 摘要应有文本');
                }
                return api.waitFor(function() {
                    return document.querySelector('.arena-card-portrait-item[data-merc-portrait-source="dressup"]')
                        && document.querySelector('.arena-card-portrait-item[data-portrait-ref]');
                }, 6000, '标准卡佣兵/怪物代表头像均完成挂载');
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var hosts = document.querySelectorAll('#arena-grid .arena-card-portrait');
                api.assertEqual(hosts.length, cards.length, '每张标准/隐藏卡都应保留稳定头像槽');
                for (var i = 0; i < cards.length; i++) {
                    if (cards[i].mode === 'standard') {
                        api.assert(!hosts[i].classList.contains('arena-card-portrait-loading'), '公开卡 ' + i + ' 头像应脱离 loading');
                    }
                }
                var hiddenHosts = document.querySelectorAll('#arena-grid .arena-card-portrait-hidden');
                api.assertEqual(hiddenHosts.length, 2, '两张隐藏挑战应保留保密头像槽');
                for (var h = 0; h < hiddenHosts.length; h++) {
                    api.assert(!hiddenHosts[h].hasAttribute('data-portrait-ref')
                        && !hiddenHosts[h].hasAttribute('data-merc-portrait-source'), '保密卡不得提前泄露阵容头像');
                }
                var multiGroup = document.querySelector('#arena-grid .arena-card-portrait[data-arena-portrait-count="2"], '
                    + '#arena-grid .arena-card-portrait[data-arena-portrait-count="3"], '
                    + '#arena-grid .arena-card-portrait[data-arena-portrait-count="4"]');
                api.assert(!!multiGroup, '完整态样本应包含至少一张多单位头像组');
                var items = multiGroup.querySelectorAll('.arena-card-portrait-item');
                api.assert(items.length >= 2 && items.length <= 4, '头像组应保留 2—4 个实际单位小图标');
                var fullButton = document.querySelector('.item-grid-mode-option[data-layout-mode="full"]');
                var compactButton = document.querySelector('.item-grid-mode-option[data-layout-mode="compact"]');
                var beforeDensityMessages = host.previewMessages.length;
                fullButton.click();
                var fullVisible = 0;
                for (var f = 0; f < items.length; f++) {
                    if (getComputedStyle(items[f]).display !== 'none') fullVisible++;
                }
                api.assertEqual(fullVisible, items.length, '完整态应批量展示头像组内全部小图标');
                compactButton.click();
                var compactVisible = 0;
                for (var c = 0; c < items.length; c++) {
                    if (getComputedStyle(items[c]).display !== 'none') compactVisible++;
                }
                api.assertEqual(compactVisible, 1, '紧凑态应只显示头像组首项');
                api.assertEqual(multiGroup.querySelectorAll('.arena-card-portrait-item').length, items.length, '密度切换不得丢弃阵容头像数据');
                api.assertEqual(host.previewMessages.length, beforeDensityMessages, '密度切换不得重新请求或抽取对手');
                fullButton.click();
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: calibrated-roster-authority ──
    // 标定组合来自同一 session preview；Web 只展示 canonical roster，并在 commit 时回传
    // session-scoped id。阵容、参数与顺序由 Host 反查，不能再随 enter payload 回送。
    function caseCalibratedRosterAuthority(api, host) {
        var cardIdx = -1;
        var expectedRosterId = '';
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.setKnownEnemies(window.ArenaQaKnownFixtures.all());
                host.setCalibratedRosters(true);
                host.enterMessages = [];
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                cardIdx = findPublicCardIndexByRole(cards, 'monster', 1);
                api.assert(cardIdx >= 0, '应能找到怪物公开卡');
                var state = window.ArenaPanel.getState();
                var squad = squadForState(state, cardIdx);
                api.assert(squad && squad.source === 'calibrated-roster', '怪物公开卡应优先采用标定组合');
                api.assert(typeof squad.calibratedRosterId === 'string' && squad.calibratedRosterId.length > 0,
                    '标定组合应携 session-scoped id');
                expectedRosterId = squad.calibratedRosterId;
                api.assertEqual(squad.opponents.length, 2, 'fixture 标定组合应展开为两个单位');
                api.assertEqual(squad.opponents[0].parameters.fixtureOrder, 1, '标定组合应保留首成员顺序与参数');
                api.assertEqual(squad.opponents[1].parameters.fixtureOrder, 2, '标定组合应保留次成员顺序与参数');
                api.assertEqual(host.previewMessages.some(function(message) {
                    return message.cardIndex === cards[cardIdx].previewIndex;
                }), true, '标定怪物卡应通过统一 Host preview 获取冻结计划');
                clickCard(cardIdx);
                return api.waitFor(function() {
                    return window.ArenaPanel.getState().selectedCardIdx === cardIdx;
                }, 2000, '标定卡已选中');
            })
            .then(function() {
                return waitCommitEnabled(api);
            })
            .then(function() {
                commitPrimary().click();
                return api.waitFor(function() {
                    return host.enterMessages.length === 1;
                }, 2000, '标定卡应发出 enter');
            })
            .then(function() {
                var message = host.enterMessages[0];
                var cards = window.ArenaPanel.getCards();
                api.assertEqual(message.cardId, cards[cardIdx].id, 'enter 应绑定所选权威 cardId');
                api.assertEqual(message.cardIndex, cards[cardIdx].previewIndex, 'enter 应绑定权威 previewIndex');
                api.assertEqual(message.calibratedRosterId, expectedRosterId, 'enter 只回传 preview 中的冻结标定 id');
                api.assert(!Object.prototype.hasOwnProperty.call(message, 'roster'), '标定 enter 不得携带 Web 重建 roster');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: keyboard-commit（原 grid-direct-enter，按 P0 裁决 2 改写）──
    // 卡片不再承载独立直入按钮；选中卡 Enter/Space 与右栏 CommitBar 主 CTA 走
    // 同一个 commit handler（commitSelectedChallenge）——三条路径发出的 enter payload 必须全等。
    function caseKeyboardCommit(api, host) {
        var cardIdx = 0;
        var expectedPlans = [];
        function rememberPlan() {
            var plan = window.ArenaPanel.getState().previewPlans[cardIdx];
            api.assert(plan && plan.calibratedRosterId, '提交前必须有有效计划');
            expectedPlans.push(plan);
        }
        function refreshConsumed() {
            var count = host.enterMessages.length;
            api.assert(!window.ArenaPanel.getState().previewPlans[cardIdx], '已消费计划应立即失效');
            api.assert(commitPrimary().disabled, '失败后不得直接再次签约');
            fireKey(document.querySelector('#arena-grid .arena-card[data-index="' + cardIdx + '"]'), ' ');
            api.assertEqual(host.enterMessages.length, count, '键盘不能重发失效计划');
            document.getElementById('arena-roll-one').click();
            return waitCommitEnabled(api);
        }
        function lastEnterPayload() {
            var msg = host.enterMessages[host.enterMessages.length - 1];
            var expected = expectedPlans.pop();
            api.assertEqual(msg.calibratedRosterId, expected.calibratedRosterId, '必须提交可见的预览身份');
            api.assertEqual(msg.generation, expected.generation, '必须提交可见的预览世代');
            return msg ? JSON.stringify({
                cmd: msg.cmd, cardId: msg.cardId, cardIndex: msg.cardIndex, difficulty: msg.difficulty,
                mode: msg.mode || null
            }) : '';
        }
        function fireKey(el, key) {
            el.dispatchEvent(new KeyboardEvent('keydown', { key: key, bubbles: true, cancelable: true }));
        }
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.enterMessages = [];
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                // 挑战卡不再有任何独立直入按钮（旧 grid-direct-enter 合同退役）
                var grid = document.getElementById('arena-grid');
                api.assert(!grid.querySelector('.arena-card-btn-enter'), '目录卡不应再有 ⚔ 直入按钮');
                api.assert(!grid.querySelector('.arena-card-btn-detail'), '目录卡不应再有 🔍 次按钮');
                api.assert(!document.getElementById('arena-detail-view'), 'detail 整页视图应已退役');
                var prizeBlocks = grid.querySelectorAll('.arena-card-prize');
                api.assert(prizeBlocks.length >= 10, '标准目录应提供可量测的经济区');
                for (var prizeIdx = 0; prizeIdx < prizeBlocks.length; prizeIdx++) {
                    var prizeBlock = prizeBlocks[prizeIdx];
                    var prizeValue = prizeBlock.querySelector('.arena-prize-value');
                    var prizeDeposit = prizeBlock.querySelector('.arena-prize-deposit');
                    var blockRect = prizeBlock.getBoundingClientRect();
                    var valueRect = prizeValue.getBoundingClientRect();
                    var depositRect = prizeDeposit.getBoundingClientRect();
                    api.assert(valueRect.bottom <= depositRect.top + 0.5,
                        '卡片 ' + prizeIdx + ' 奖金与押金不得重叠');
                    api.assert(valueRect.left >= blockRect.left - 0.5
                        && valueRect.right <= blockRect.right + 0.5
                        && depositRect.left >= blockRect.left - 0.5
                        && depositRect.right <= blockRect.right + 0.5,
                        '卡片 ' + prizeIdx + ' 经济数值不得溢出容器');
                }
                api.assertEqual(window.ArenaPanel.getState().selectedCardIdx, 0, '打开时应默认选中首张卡 0');
                var cards = window.ArenaPanel.getCards();
                cardIdx = findPublicCardIndexByRole(cards, 'merc', 2);
                if (cardIdx < 0 || cardIdx === 0) {
                    cardIdx = 1;
                }
                api.assert(cardIdx > 0, '应能找到非默认选中的佣兵公开卡');
            })
            .then(function() {
                // 未选中卡上 Enter = 只选中固定预览（不发 enter）
                var cardEl = document.querySelector('#arena-grid .arena-card[data-index="' + cardIdx + '"]');
                fireKey(cardEl, 'Enter');
                return api.waitFor(function() {
                    return window.ArenaPanel.getState().selectedCardIdx === cardIdx;
                }, 2000, 'Enter 选中卡片').then(function() {
                    api.assertEqual(host.enterMessages.length, 0, '未选中卡首次 Enter 只选中，不应发 enter');
                    api.assert(cardEl.classList.contains('arena-card-selected'), '选中卡应有 arena-card-selected 类');
                    api.assertEqual(cardEl.getAttribute('aria-selected'), 'true', '选中卡 aria-selected=true');
                    return waitCommitEnabled(api);
                });
            })
            .then(function() {
                // 已选中卡 Enter → commit #1（注入失败让 panel 保持打开，可继续比较后续路径）
                host.nextEnterError = '模拟键盘提交失败 #1';
                rememberPlan();
                var cardEl = document.querySelector('#arena-grid .arena-card[data-index="' + cardIdx + '"]');
                fireKey(cardEl, 'Enter');
                return api.waitFor(function() {
                    return host.enterMessages.length === 1;
                }, 2000, '选中卡 Enter 应发出 enter');
            })
            .then(function() {
                // 等失败回包清 busy（共享 L1 浮条可见即回包已处理）
                return api.waitFor(function() {
                    var banner = document.getElementById('panel-feedback-banner');
                    var text = banner && banner.querySelector('.panel-feedback-text');
                    return banner && !banner.hidden && banner.classList.contains('is-visible')
                        && text && text.textContent.indexOf('#1') >= 0;
                }, 2000, 'commit #1 失败回包已处理');
            })
            .then(refreshConsumed)
            .then(function() {
                // 已选中卡 Space → commit #2（同一 handler 第二快捷键别名）
                host.nextEnterError = '模拟键盘提交失败 #2';
                rememberPlan();
                var cardEl = document.querySelector('#arena-grid .arena-card[data-index="' + cardIdx + '"]');
                fireKey(cardEl, ' ');
                return api.waitFor(function() {
                    return host.enterMessages.length === 2;
                }, 2000, '选中卡 Space 应发出 enter');
            })
            .then(function() {
                return api.waitFor(function() {
                    var banner = document.getElementById('panel-feedback-banner');
                    var text = banner && banner.querySelector('.panel-feedback-text');
                    return banner && !banner.hidden && banner.classList.contains('is-visible')
                        && text && text.textContent.indexOf('#2') >= 0;
                }, 2000, 'commit #2 失败回包已处理');
            })
            .then(refreshConsumed)
            .then(function() {
                // 含押金合约双击不自动入场（需明确提交），防止误触扣费
                var cardEl = document.querySelector('#arena-grid .arena-card[data-index="' + cardIdx + '"]');
                cardEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
                api.assertEqual(host.enterMessages.length, 2, '含押金合约双击不应绕过提交直接发 enter');
                // 右栏 CommitBar 主 CTA → commit #3（成功，panel 关闭）
                return waitCommitEnabled(api).then(function() {
                    rememberPlan();
                    commitPrimary().click();
                    return api.waitFor(function() {
                        return host.enterMessages.length === 3;
                    }, 2000, 'CommitBar 主 CTA 应发出 enter');
                });
            })
            .then(function() {
                for (var p = 1; p < 3; p++) {
                    api.assert(expectedPlans[p].generation > expectedPlans[p-1].generation
                        && expectedPlans[p].calibratedRosterId !== expectedPlans[p-1].calibratedRosterId,
                        '失败后应获取新一代计划');
                }
                var p0 = lastEnterPayload();
                host.enterMessages.pop();
                var p1 = lastEnterPayload();
                host.enterMessages.pop();
                var p2 = lastEnterPayload();
                api.assert(p0 && p1 && p2, '三次 commit 都应有 enter 消息');
                api.assertEqual(p0, p1, 'Space 与 CommitBar 主 CTA 的 enter payload 应全等（同一 handler）');
                api.assertEqual(p1, p2, 'Enter 与 Space 的 enter payload 应全等（同一 handler）');
                api.assert(JSON.parse(p2).cardIndex === cardIdx, 'keyboard-commit 应带所选 cardIndex');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: grid-cache-consistency ──
    // 选中卡「换一批」→ 目录摘要文本应同步为新对手数据（双区同步覆盖）
    function caseGridCacheConsistency(api, host) {
        var cardIdx = 0;
        var oldSummaryText;
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                cardIdx = findPublicCardIndexByRole(cards, 'merc', 1);
                api.assert(cardIdx >= 0, '应能找到佣兵公开卡');
                // 记录佣兵卡的初始摘要文本
                oldSummaryText = document.getElementById('arena-opp-summary-' + cardIdx).textContent;
                api.assert(oldSummaryText && oldSummaryText.length > 0, '佣兵卡应有初始摘要文本');
                clickCard(cardIdx);
                return api.waitFor(function() {
                    var btn = document.getElementById('arena-roll-one');
                    return btn && !btn.disabled;
                }, 2000, 'roll 按钮就绪');
            })
            .then(function() {
                var beforeCount = host.previewMessages.length;
                document.getElementById('arena-roll-one').click();
                return api.waitFor(function() {
                    return host.previewMessages.length > beforeCount;
                }, 2000, 'rollAgain preview 已发出');
            })
            .then(function() {
                // 等回包到达 + 写 cache + renderCardSummary 同步目录（80ms mock + buffer）
                return new Promise(function(resolve) { setTimeout(resolve, 200); });
            })
            .then(function() {
                var newSummary = document.getElementById('arena-opp-summary-' + cardIdx).textContent;
                // 摘要应仍有内容（不是 loading）
                api.assert(newSummary && newSummary.indexOf('抽取中') === -1, '摘要应是新数据，不应是 loading');
                // 注意：mock 生成的对手 name 包含 cardIndex 但每次内容相同，所以 "新摘要 != 旧摘要" 不可靠。
                // 改验：摘要文本与 cache 中对手 name+lvl 一致（间接验同步）。
                var cache = host.getPreviewCache();
                var opps = cache[cardIdx];
                api.assert(opps && opps.length > 0, 'host._previewCache[cardIdx] 应有对手数据');
                // 摘要应至少含第一个对手 name
                api.assert(newSummary.indexOf(opps[0].name) >= 0, '摘要 "' + newSummary + '" 应含对手 name "' + opps[0].name + '"');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: grid-money-disable ──
    // poor fixture：低押金卡选中 → CommitBar 可用；高押金卡选中 → CommitBar 禁用 + 金钱不足原因，
    // 卡本身仍可选中（阵容查看不受阻，对齐 EntityTile inspectable/actionable 分离）
    function caseGridMoneyDisable(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('poor'); // money: 1000
                host.resetPreviewState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                // 卡 0 押金 500 → 玩家 1000 够 → 选中后 CommitBar 可用
                clickCard(0);
                return waitCommitEnabled(api);
            })
            .then(function() {
                // 公开最高档押金显著高于 1000 → 可选中查看，CommitBar 禁用并给出原因
                var highIdx = 9;
                clickCard(highIdx);
                return waitCommitDisabled(api, '金钱不足');
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.selectedCardIdx, 9, '高押金卡仍应可选中（查看阵容不受阻）');
                var rows = document.querySelectorAll('#arena-opponents .arena-opp-row');
                api.assert(rows.length >= 1, '高押金卡右栏 preview 应正常渲染');
                var cardEl = document.querySelector('#arena-grid .arena-card[data-index="9"]');
                api.assert(cardEl.classList.contains('arena-card-disabled'), '高押金卡应保持视觉降权灰类');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: grid-single-fail-retry ──
    // 单卡 preview 失败 → 摘要显示"加载失败 ↻" + 选中该卡 CommitBar error 禁用
    // → 点击摘要 ↻ 触发重发 → 摘要回 loading 然后成功 → CommitBar 恢复可用
    function caseGridSingleFailRetry(api, host) {
        var failIdx = 0;
        var okIdx = 0;
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.resetPreviewState();
                // 自注入单卡 preview 失败（历史：并发时代靠 reroll-all 用例遗留的注入交叉感染，
                // 串行化后必须自己注入；断言未动）
                host.failNextPreviewForCard(0, 'stock_insufficient');
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                // 等至少一张佣兵卡摘要进入 error 态
                return api.waitFor(function() {
                    var cards = window.ArenaPanel.getCards();
                    if (!cards || cards.length < 10) return false;
                    for (var i = 0; i < cards.length; i++) {
                        if (cards[i].mode !== 'standard' || (cards[i].standardRole || 'merc') !== 'merc') continue;
                        var sum = document.getElementById('arena-opp-summary-' + i);
                        if (sum && sum.classList.contains('arena-card-opponents-error')) {
                            failIdx = i;
                            okIdx = findPublicCardIndexByRole(cards, 'monster', 1);
                            return true;
                        }
                    }
                    return false;
                }, 3000, '失败卡摘要进入 error 态');
            })
            .then(function() {
                var sum = document.getElementById('arena-opp-summary-' + failIdx);
                api.assert(sum.textContent.indexOf('↻') >= 0, '失败卡摘要应含 ↻ 重试图标');
                api.assert(sum.textContent.indexOf('可用对手不足') >= 0, '失败卡摘要应含玩家可读错误文案');
                api.assert(sum.textContent.indexOf('stock_insufficient') < 0, '失败卡摘要不得直出原始错误码');
                // 选中失败卡 → CommitBar error 禁用且给原因
                clickCard(failIdx);
                return waitCommitDisabled(api, '可用对手不足');
            })
            .then(function() {
                // 其他已完成计划卡选中 → CommitBar 正常可用（不受失败卡影响）
                clickCard(okIdx);
                return waitCommitEnabled(api);
            })
            .then(function() {
                // 点击 ↻ 重试（failNextPreviewForCard 已在第一次回包后清掉，这次会成功）
                var beforeCount = host.previewMessages.length;
                document.getElementById('arena-opp-summary-' + failIdx).click();
                return api.waitFor(function() {
                    return host.previewMessages.length > beforeCount;
                }, 2000, '点击 ↻ 触发重发 preview');
            })
            .then(function() {
                // 等摘要回成功态
                return api.waitFor(function() {
                    var sum = document.getElementById('arena-opp-summary-' + failIdx);
                    return sum && !sum.classList.contains('arena-card-opponents-error')
                                && !sum.classList.contains('arena-card-opponents-loading');
                }, 2000, '失败卡摘要恢复成功态');
            })
            .then(function() {
                clickCard(failIdx);
                return waitCommitEnabled(api);
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: custom-match-p1 ──
    // 定制赛 P1 仅验证赛程代码 + calibration case 摘要。
    function caseCustomMatchP1(api, host) {
        var savedRedId = '';
        var savedRedSig = '';
        var randomBlueSig = '';
        var redBeforeSwapSig = '';
        var blueBeforeSwapSig = '';
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.sentMessages = [];
                if (host.resetCustomState) host.resetCustomState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                var tab = document.querySelector('.arena-mode-tab[data-mode="custom"]');
                api.assert(!!tab, '应显示 定制赛 tab');
                tab.click();
                return api.waitFor(function() {
                    return document.querySelector('.arena-card-custom') != null;
                }, 2000, 'custom card rendered');
            })
            .then(function() {
                var cards = document.querySelectorAll('.arena-card');
                api.assertEqual(cards.length, 1, '定制赛 P1 应只渲染 1 张入口卡');
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.activeMode, 'custom', 'activeMode 应为 custom');
                api.assert(window.ArenaCustomPresetsMeta && window.ArenaCustomPresetsMeta.presetCount > 1000, '预设池应来自关卡拆解元战队，而不是少量手写样例');
                api.assert(window.ArenaCustomPresets && window.ArenaCustomPresets[0] && window.ArenaCustomPresets[0].source === 'meta-team', '第一条预设应保留 meta-team 溯源');
                api.assert(state.customMatch && state.customMatch.parsed, '赛程代码应解析成功');
                api.assertEqual(state.customMatch.parsed.calibrationCase.blueRoster.length, 4, '蓝方应为 thief-lv30x4 对照阵容');
                api.assert(state.customMatch.parsed.calibrationCase.redRoster.length > 0, '红方应为关卡拆解元战队');
                api.assert(document.getElementById('arena-custom-fee').textContent !== '--', '估算场地费应渲染');
                api.assert(/配置有效/.test(document.getElementById('arena-custom-code-status').textContent || ''), '赛程代码状态应显示配置有效');
                api.assertEqual(document.getElementById('arena-custom-editor-view').hidden, true, '入口卡内不应直接展开阵容编辑器');
                api.assert(!document.querySelector('.arena-card-custom #arena-custom-code-input'), '入口卡不应承载赛程代码输入');
                api.assert(!document.querySelector('.arena-card-custom #arena-custom-preset-select'), '入口卡不应承载预设下拉框');
                api.assert(window.ArenaUnitCatalog && window.ArenaUnitCatalog.unitCount > window.ArenaUnitCatalog.hostileCount, '单位目录应全量暴露 units.json，而不是只暴露 is_hostile');
                api.assert(window.ArenaUnitParameterPresetsMeta && window.ArenaUnitParameterPresetsMeta.presetCount > 200, '关卡参数预设表应从 Enemy.Parameters 派生');
                document.querySelector('.arena-custom-side-red .arena-custom-side-edit').click();
                return api.waitFor(function() {
                    var editor = document.getElementById('arena-custom-editor-view');
                    return editor && !editor.hidden && document.querySelectorAll('.arena-custom-unit-group').length > 0;
                }, 2000, 'custom editor rendered');
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.customSelectedSide, 'red', '调整红方应把编辑目标切到红方');
                api.assertEqual(state.customEditorPage, 'side', '调整红方应进入第三级单方阵容编辑页');
                api.assert(document.querySelector('[data-custom-editor-page="config"]').hidden, '进入单方编辑页后配置总览应隐藏');
                api.assert(!document.querySelector('[data-custom-editor-page="side"]').hidden, '单方编辑页应显示');
                api.assert(!!document.querySelector('[data-custom-side="red"].arena-custom-side-target-active'), '红方添加目标按钮应进入 active 状态');
                api.assert(!!document.querySelector('#arena-custom-editor-view #arena-custom-code-input'), '赛程代码输入应迁入二级编辑页');
                api.assert(document.querySelector('#arena-custom-editor-view #arena-custom-preset-select').options.length > 1000, '二级编辑页应暴露关卡拆解预设池');
                var presetStyle = getComputedStyle(document.querySelector('#arena-custom-editor-view #arena-custom-preset-select'));
                var searchStyle = getComputedStyle(document.getElementById('arena-custom-unit-search'));
                api.assert(/none/.test(String(presetStyle.appearance || presetStyle.webkitAppearance || '')), '测试场预设下拉框应关闭浏览器原生 appearance');
                api.assert(presetStyle.backgroundImage && presetStyle.backgroundImage !== 'none', '测试场预设下拉框应使用竞技场自绘箭头背景');
                var customSelectTrigger = document.querySelector('#arena-custom-preset-select').parentNode.querySelector('.arena-custom-select-trigger');
                api.assert(!!customSelectTrigger, '测试场预设下拉框应渲染自绘触发器');
                var triggerStyle = getComputedStyle(customSelectTrigger);
                api.assert(triggerStyle.backgroundImage && triggerStyle.backgroundImage !== 'none', '测试场自绘下拉触发器应使用竞技场箭头背景');
                customSelectTrigger.click();
                var customSelectMenu = document.querySelector('.arena-custom-select-menu:not([hidden])');
                api.assert(!!customSelectMenu, '测试场预设下拉框应打开自绘选项层');
                api.assert(customSelectMenu.querySelectorAll('.arena-custom-select-option').length > 1000, '测试场自绘选项层应承载完整预设池');
                var customSelectMenuStyle = getComputedStyle(customSelectMenu);
                api.assert(customSelectMenuStyle.backgroundImage && customSelectMenuStyle.backgroundImage !== 'none', '测试场自绘选项层应使用竞技场背景');
                var customSelectScrollbar = getComputedStyle(customSelectMenu, '::-webkit-scrollbar-thumb');
                api.assert(customSelectScrollbar && customSelectScrollbar.backgroundImage && customSelectScrollbar.backgroundImage !== 'none', '测试场自绘选项层滚动条应使用竞技场样式');
                customSelectTrigger.click();
                api.assert(/none/.test(String(searchStyle.appearance || searchStyle.webkitAppearance || '')), '测试场搜索框应关闭浏览器原生 appearance');
                var rosterList = document.getElementById('arena-custom-active-roster');
                api.assert(rosterList && rosterList.scrollWidth <= rosterList.clientWidth + 1, '阵容列表不应产生横向滚动条');
                var firstRosterRow = document.querySelector('.arena-custom-roster-row');
                api.assert(firstRosterRow && firstRosterRow.querySelector('.arena-custom-param-pill') && firstRosterRow.querySelector('.arena-custom-icon-btn'), '默认参数与移除按钮应同时保留在阵容行内');
                var unitScrollbar = getComputedStyle(document.getElementById('arena-custom-unit-list'), '::-webkit-scrollbar-thumb');
                api.assert(unitScrollbar && unitScrollbar.backgroundImage && unitScrollbar.backgroundImage !== 'none', '单位目录滚动条应使用竞技场自绘样式');
                var groups = document.querySelectorAll('.arena-custom-unit-group');
                api.assert(groups.length > 1, '单位浏览器应按势力分组渲染');
                api.assertEqual(document.querySelectorAll('.arena-custom-unit-row').length, 0, '单位浏览器默认应折叠势力分组');
                var unitList = document.getElementById('arena-custom-unit-list');
                unitList.scrollTop = Math.min(180, unitList.scrollHeight - unitList.clientHeight);
                var toggleGroup = groups[Math.min(6, groups.length - 1)];
                var toggleFactionKey = toggleGroup.getAttribute('data-custom-toggle-faction');
                var scrollBeforeExpand = unitList.scrollTop;
                api.assert(scrollBeforeExpand > 0, '分类滚动保持回归必须从非零目录位置开始');
                toggleGroup.click();
                api.assert(Math.abs(unitList.scrollTop - scrollBeforeExpand) <= 1,
                    '展开分类标签后应保留滚动位置（before=' + scrollBeforeExpand + ', after=' + unitList.scrollTop + '）');
                var expandedToggleGroup = document.querySelector('[data-custom-toggle-faction="' + toggleFactionKey + '"]');
                var scrollBeforeCollapse = unitList.scrollTop;
                expandedToggleGroup.click();
                api.assert(Math.abs(unitList.scrollTop - scrollBeforeCollapse) <= 1,
                    '收起分类标签后应保留滚动位置（before=' + scrollBeforeCollapse + ', after=' + unitList.scrollTop + '）');
                groups = document.querySelectorAll('.arena-custom-unit-group');
                var largeGroup = null;
                for (var g = 0; g < groups.length; g++) {
                    if (Number(groups[g].getAttribute('data-custom-faction-count')) > 80) {
                        largeGroup = groups[g];
                        break;
                    }
                }
                api.assert(!!largeGroup, '单位浏览器应保留大势力分组用于滚动加载');
                largeGroup.click();
                var firstBatchRows = document.querySelectorAll('.arena-custom-unit-row').length;
                api.assert(firstBatchRows > 0, '展开势力后应渲染首批单位行');
                api.assert(firstBatchRows < Number(largeGroup.getAttribute('data-custom-faction-count')), '首批单位行不应一次性渲染完整大分组');
                unitList.scrollTop = unitList.scrollHeight;
                unitList.dispatchEvent(new Event('scroll'));
                api.assert(document.querySelectorAll('.arena-custom-unit-row').length > firstBatchRows, '滚动到底应继续追加单位行');
                api.assert(document.querySelector('.arena-custom-unit-portrait'), '单位目录应渲染通用头像舞台');
                var scrollBeforeAdd = unitList.scrollTop;
                var rosterTotalBeforeAdd = rosterTotal((window.ArenaPanel.getState().customEditor || {}).red);
                api.assert(scrollBeforeAdd > 0, '滚动保持回归必须从非零目录位置开始');
                document.querySelector('.arena-custom-unit-row').click();
                var rosterTotalAfterAdd = rosterTotal((window.ArenaPanel.getState().customEditor || {}).red);
                api.assertEqual(rosterTotalAfterAdd, rosterTotalBeforeAdd + 1, '点击目录单位应加入当前红方');
                api.assert(Math.abs(unitList.scrollTop - scrollBeforeAdd) <= 1,
                    '点击目录单位后应保留滚动位置（before=' + scrollBeforeAdd + ', after=' + unitList.scrollTop + '）');
            })
            .then(function() {
                var search = document.getElementById('arena-custom-unit-search');
                search.value = '武装JK';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                return api.waitFor(function() {
                    var portrait = document.querySelector('[data-custom-add-unit="285"] .arena-custom-unit-portrait');
                    var source = portrait && portrait.getAttribute('data-portrait-source');
                    var coverage = document.getElementById('arena-custom-portrait-coverage');
                    var coverageState = coverage && coverage.getAttribute('data-coverage-state');
                    return portrait && (source === 'svg' || source === 'png')
                        && coverageState && coverageState !== 'loading';
                }, 5000, 'accepted JK portrait and catalog coverage reach arena unit catalog');
            })
            .then(function() {
                var portrait = document.querySelector('[data-custom-add-unit="285"] .arena-custom-unit-portrait');
                var coverage = document.getElementById('arena-custom-portrait-coverage');
                api.assert(window.EnemyPortraits && window.PortraitResolver === window.EnemyPortraits, 'Team 兼容别名与通用头像组件应指向同一实例');
                var jkOrange = EnemyPortraits.resolve({ portraitRef: '敌人-武装JK', portraitVariant: 'orange' });
                var jkWhite = EnemyPortraits.resolve({ portraitRef: '敌人-武装JK', portraitVariant: 'white' });
                var simonli = EnemyPortraits.resolve({ portraitRef: '敌人-锡蒙利' });
                var simonliGenerator = EnemyPortraits.resolve({ portraitRef: '敌人-锡蒙利范围光环发生器' });
                api.assert(portrait && portrait.classList.contains('entity-portrait-art'), '竞技场头像应消费通用 entity-portrait-art 样式契约');
                api.assertEqual(portrait.getAttribute('data-portrait-ref'), '敌人-武装JK', '单位 spritename 应作为稳定 portraitRef');
                api.assert(portrait.getAttribute('data-portrait-variant') === 'orange'
                    && jkOrange && jkWhite && jkOrange.svgUrl !== jkWhite.svgUrl,
                    '竞技场无发色状态时应使用 JK 默认橙发，同时共享清单必须保留橙发/白发两个独立头像');
                var catalogRefs = Array.from(new Set(ArenaUnitCatalog.units.map(function(unit) {
                    return String(unit.spritename || '').trim();
                }).filter(Boolean)));
                // 这些兵种已进入目录，仍可使用锁定图，直到各自的头像通过审定。
                // （051bf807d9 注册的 魔神.阿蒙.本体 / 敌人-阿蒙-一阶段 同样待头像审定）
                var pendingPortraitRefs = [
                    '敌人-CF6特种精英', '敌人-CF6持盾特种精英',
                    '敌人-CF6特种教官', '敌人-CF6持盾特种教官',
                    '敌人-闪2大机器人', '敌人-重装拾荒者',
                    '敌人-阿蒙-一阶段'
                ];
                var expectedMissing = pendingPortraitRefs.filter(function(ref) {
                    var descriptor = EnemyPortraits.resolve({ portraitRef: ref });
                    return catalogRefs.indexOf(ref) !== -1 && (!descriptor || descriptor.status !== 'human_accepted');
                }).length;
                var expectedReady = catalogRefs.length - expectedMissing;
                api.assertEqual(coverage.getAttribute('data-coverage-state'), expectedMissing ? 'partial' : 'complete',
                    '头像清单应可用，并根据待审定身份标记覆盖状态');
                api.assertEqual(Number(coverage.getAttribute('data-coverage-total')), catalogRefs.length, '全兵种目录应按唯一 spritename 统计');
                api.assertEqual(Number(coverage.getAttribute('data-coverage-ready')), expectedReady, '已审定的怪物头像与主角纸娃娃应全部计入覆盖');
                api.assertEqual(Number(coverage.getAttribute('data-coverage-missing')), expectedMissing, '锁定图回退应只出现在列出的待审定身份');
                api.assertEqual(Number(coverage.getAttribute('data-coverage-enemy-ready')), expectedReady - 3, '其余怪物身份应命中 manifest 或签名 alias');
                api.assertEqual(Number(coverage.getAttribute('data-coverage-dressup-ready')), 3, '三个主角模板身份都应进入纸娃娃头像路线');
                ['敌人-前治安官','敌人-Codex黑仔'].forEach(function(ref) {
                    var accepted = EnemyPortraits.resolve({portraitRef:ref});
                    api.assert(accepted && accepted.status === 'human_accepted' && accepted.pngUrl,
                        ref + ' 应命中维护者已认可的原生帧头像');
                });
                api.assert(simonli && simonliGenerator
                    && simonliGenerator.requestedPortraitRef === '敌人-锡蒙利范围光环发生器'
                    && simonliGenerator.portraitRef === '敌人-锡蒙利'
                    && simonliGenerator.svgUrl === simonli.svgUrl
                    && simonliGenerator.pngUrl === simonli.pngUrl,
                    '锡蒙利范围光环发生器应经签名 identity alias 复用锡蒙利主体，不复制新资产');
                var search = document.getElementById('arena-custom-unit-search');
                search.value = '霜精之王';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                return api.waitFor(function() {
                    var frost = document.querySelector('[data-custom-add-unit="411"] .arena-custom-unit-portrait');
                    return frost && frost.getAttribute('data-portrait-source') === 'svg' && portraitHasVisiblePixels(frost);
                }, 5000, 'Frost King accepted SVG paints visible pixels');
            })
            .then(function() {
                var frost = document.querySelector('[data-custom-add-unit="411"] .arena-custom-unit-portrait');
                api.assertEqual(frost.getAttribute('data-portrait-ref'), '敌人-霜精之王', '霜精之王应消费已人工通过的稳定身份，不得回退问号');
                var search = document.getElementById('arena-custom-unit-search');
                search.value = 'Pig';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                return api.waitFor(function() {
                    var hero = document.querySelector('[data-custom-add-unit="158"] .arena-custom-unit-portrait');
                    return hero && hero.getAttribute('data-arena-portrait-kind') === 'dressup'
                        && hero.getAttribute('data-merc-portrait-source') === 'dressup'
                        && portraitHasVisiblePixels(hero);
                }, 7000, 'protagonist template renders through dressup portrait route');
            })
            .then(function() {
                var hero = document.querySelector('[data-custom-add-unit="158"] .arena-custom-unit-portrait');
                api.assert(hero && hero.classList.contains('merc-dressup-ready'), '主角单位应渲染具体纸娃娃外观而不是通用锁定图');
                var heroImage = hero.querySelector('img');
                var heroImageStyle = getComputedStyle(heroImage);
                var heroRect = hero.getBoundingClientRect();
                var heroImageRect = heroImage.getBoundingClientRect();
                api.assertEqual(heroImageStyle.objectFit, 'cover', '竞技场纸娃娃应复用佣兵卡的 cover 裁剪规则');
                api.assert(heroImageRect.width <= heroRect.width + 0.5
                    && heroImageRect.height <= heroRect.height + 0.5
                    && Math.abs(heroImage.offsetWidth - hero.clientWidth) <= 1
                    && Math.abs(heroImage.offsetHeight - hero.clientHeight) <= 1,
                    '纸娃娃快照应铺满头像内容盒且不越过外框，不得以 112px 原图溢出后只露出武器局部');
                api.assert(!hero.hasAttribute('title') && !!hero.getAttribute('data-custom-tooltip')
                    && !!hero.__panelTooltipBinding,
                    '头像说明应接入 PanelTooltip，禁止回退浏览器原生 title 气泡');
                var queueState = MercPortraits.debugState();
                api.assertEqual(queueState.maxConcurrentRenders, 4, '纸娃娃快照队列默认并发上限应为 4');
                api.assert(queueState.activeRenderCount <= queueState.maxConcurrentRenders
                    && queueState.peakActiveRenderCount <= queueState.maxConcurrentRenders,
                    '纸娃娃快照活跃渲染数不得突破共享并发上限');
                var search = document.getElementById('arena-custom-unit-search');
                search.value = '远古流年';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                return api.waitFor(function() {
                    var ancient = document.querySelector('[data-custom-add-unit="235"] .arena-custom-unit-portrait');
                    return ancient && ancient.getAttribute('data-merc-portrait-state') === 'ready'
                        && ancient.getAttribute('data-merc-portrait-source') === 'dressup'
                        && ancient.classList.contains('merc-dressup-ready')
                        && !ancient.classList.contains('merc-portrait-fallback')
                        && portraitHasVisiblePixels(ancient);
                }, 10000, 'unit 235 exact ancient armor renders a ready 112px portrait');
            })
            .then(function() {
                var ancient = document.querySelector('[data-custom-add-unit="235"] .arena-custom-unit-portrait');
                api.assert(ancient && ancient.getAttribute('data-merc-portrait-state') === 'ready',
                    '远古流年首次渲染必须结束于 ready，不得残留 pending/fallback');
                var search = document.getElementById('arena-custom-unit-search');
                search.value = '主角-男';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                return api.waitFor(function() {
                    var portraits = document.querySelectorAll('[data-arena-portrait-kind="dressup"]');
                    var mounted = document.querySelectorAll('[data-arena-portrait-kind="dressup"][data-arena-portrait-mounted="1"]');
                    return portraits.length > 40 && mounted.length > 0 && mounted.length < portraits.length;
                }, 3000, 'dressup portraits mount only near the visible catalog window');
            })
            .then(function() {
                var portraits = document.querySelectorAll('[data-arena-portrait-kind="dressup"]');
                var mounted = document.querySelectorAll('[data-arena-portrait-kind="dressup"][data-arena-portrait-mounted="1"]');
                api.assert(mounted.length < portraits.length,
                    '长目录不得一次打开全部纸娃娃渲染（mounted=' + mounted.length + ', total=' + portraits.length + '）');
                var search = document.getElementById('arena-custom-unit-search');
                search.value = 'P90战术版';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                return api.waitFor(function() {
                    var row = document.querySelector('[data-custom-preset-id]');
                    return row && /P90战术版/.test(row.textContent || '');
                }, 2000, 'search reaches P90 parameter preset');
            })
            .then(function() {
                var row = document.querySelector('[data-custom-preset-id]');
                api.assert(!!row, 'P90 参数预设行应可点击');
                row.click();
                return api.waitFor(function() {
                    var state = window.ArenaPanel.getState();
                    var red = state.customEditor && state.customEditor.red || [];
                    for (var i = 0; i < red.length; i++) {
                        if (red[i].parameters && red[i].parameters['手枪'] === 'P90战术版') return true;
                    }
                    return false;
                }, 2000, 'P90 preset added to red roster');
            })
            .then(function() {
                function findP90ParamButton() {
                    var buttons = document.querySelectorAll('[data-custom-edit-params]');
                    for (var i = 0; i < buttons.length; i++) {
                        var row = buttons[i].parentNode;
                        if (row && /P90战术版/.test(row.textContent || '')) return buttons[i];
                    }
                    return null;
                }
                var buttons = document.querySelectorAll('[data-custom-edit-params]');
                var button = null;
                for (var i = 0; i < buttons.length; i++) {
                    var row = buttons[i].parentNode;
                    if (row && /P90战术版/.test(row.textContent || '')) {
                        button = buttons[i];
                        break;
                    }
                }
                api.assert(!!button, '参数预设加入后应显示参数编辑入口');
                var miniInput = document.querySelector('.arena-custom-mini-input[type="number"]');
                api.assert(!!miniInput, '阵容行应提供竞技场样式数字输入');
                var miniStyle = getComputedStyle(miniInput);
                api.assert(/none|textfield/.test(String(miniStyle.appearance || miniStyle.webkitAppearance || '')), '测试场数字输入应隐藏浏览器原生步进器外观');
                var p90Row = button.parentNode;
                var countInput = p90Row ? p90Row.querySelector('[data-custom-roster-input="count"]') : null;
                api.assert(!!countInput, 'P90 阵容行应有数量输入');
                var beforeTotal = rosterTotal((window.ArenaPanel.getState().customEditor || {}).red);
                var nextCount = Math.min(20, (Number(countInput.value) || 1) + 1);
                countInput.value = String(nextCount);
                countInput.dispatchEvent(new Event('change', { bubbles: true }));
                return api.waitFor(function() {
                    var red = (window.ArenaPanel.getState().customEditor || {}).red || [];
                    return rosterTotal(red) === beforeTotal + 1;
                }, 2000, 'roster count input updates editor state').then(function() {
                    document.querySelector('[data-custom-editor-action="done"]').click();
                    return api.waitFor(function() {
                        return document.getElementById('arena-grid-view') &&
                            !document.getElementById('arena-grid-view').hidden &&
                            document.querySelector('.arena-card-custom');
                    }, 2000, 'back to custom entry card after roster input change');
                }).then(function() {
                    var countText = document.querySelector('.arena-card-custom .arena-custom-side-red .arena-custom-side-count');
                    api.assert(countText && countText.textContent.indexOf(String(beforeTotal + 1) + ' 单位') >= 0,
                        '数量输入 change 后入口卡红方单位数应立即刷新');
                    document.querySelector('.arena-card-custom .arena-custom-side-red .arena-custom-side-edit').click();
                    return api.waitFor(function() {
                        var state = window.ArenaPanel.getState();
                        return state.customEditorPage === 'side' &&
                            state.customSelectedSide === 'red' &&
                            document.querySelectorAll('.arena-custom-unit-group').length > 0;
                    }, 2000, 'return to red side editor after entry summary refresh check');
                }).then(function() {
                    button = findP90ParamButton();
                    api.assert(!!button, '返回红方编辑页后仍应找到 P90 参数入口');
                    button.click();
                    return api.waitFor(function() {
                        var state = window.ArenaPanel.getState();
                        return state.customEditorPage === 'params' && !!document.querySelector('[data-custom-param-editor-input]');
                    }, 2000, 'parameter editor page opened');
                });
            })
            .then(function() {
                var editor = document.querySelector('[data-custom-param-editor-input]');
                api.assert(/P90战术版/.test(editor.value || ''), '参数编辑页应显示当前 JSON 参数');
                document.querySelector('[data-custom-param-mode="xml"]').click();
                return api.waitFor(function() {
                    var input = document.querySelector('[data-custom-param-editor-input]');
                    return input && /<手枪>P90战术版<\/手枪>/.test(input.value || '');
                }, 2000, 'parameter editor switches to XML');
            })
            .then(function() {
                var editor = document.querySelector('[data-custom-param-editor-input]');
                editor.value = '<Parameters>\n  <手枪>P90战术版</手枪>\n  <手枪2>P90战术版</手枪2>\n</Parameters>';
                editor.dispatchEvent(new Event('input', { bubbles: true }));
                api.assert(document.querySelector('.arena-custom-param-dirty'), '参数编辑页应提示草稿未应用');
                api.assert(/放弃返回/.test(document.querySelector('[data-custom-param-action="back"]').textContent || ''), '参数草稿脏时返回按钮应变为放弃返回');
                document.querySelector('[data-custom-param-action="save-back"]').click();
                return api.waitFor(function() {
                    var state = window.ArenaPanel.getState();
                    var red = state.customEditor && state.customEditor.red || [];
                    var expanded = state.customMatch && state.customMatch.parsed && state.customMatch.parsed.calibrationCase
                        ? state.customMatch.parsed.calibrationCase.redRoster : [];
                    var editorOk = false;
                    var expandedOk = false;
                    for (var i = 0; i < red.length; i++) {
                        if (red[i].parameters && red[i].parameters['手枪2'] === 'P90战术版') editorOk = true;
                    }
                    for (var j = 0; j < expanded.length; j++) {
                        if (expanded[j].parameters && expanded[j].parameters['手枪2'] === 'P90战术版') expandedOk = true;
                    }
                    return state.customEditorPage === 'side' && editorOk && expandedOk && state.customMatch.code.indexOf('~') > 0;
                }, 2000, 'editable parameters reflected in match code and calibration case');
            })
            .then(function() {
                var search = document.getElementById('arena-custom-unit-search');
                search.value = '';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                var state = window.ArenaPanel.getState();
                savedRedSig = rosterSig(state.customEditor.red);
                document.querySelector('[data-custom-side-action="save"][data-side="active"]').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customSavedRosters && st.customSavedRosters.length === 1;
                }, 2000, 'red side saved');
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                savedRedId = state.customSavedRosters[0].id;
                var oldBlueSig = rosterSig(state.customEditor.blue);
                document.querySelector('[data-custom-side="blue"]').click();
                return api.waitFor(function() {
                    return window.ArenaPanel.getState().customSelectedSide === 'blue';
                }, 2000, 'switch to blue side').then(function() {
                    document.querySelector('[data-custom-side-action="random"][data-side="active"]').click();
                    return api.waitFor(function() {
                        var st = window.ArenaPanel.getState();
                        randomBlueSig = rosterSig(st.customEditor.blue);
                        return randomBlueSig && randomBlueSig !== oldBlueSig;
                    }, 2000, 'blue side random roster applied');
                });
            })
            .then(function() {
                document.querySelector('[data-custom-side-action="save"][data-side="active"]').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customSavedRosters && st.customSavedRosters.length >= 2;
                }, 2000, 'blue side saved');
            })
            .then(function() {
                document.querySelector('[data-custom-editor-action="to-config"]').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customEditorPage === 'config' && !document.querySelector('[data-custom-editor-page="config"]').hidden;
                }, 2000, 'back to custom config overview');
            })
            .then(function() {
                var battleSummary = document.getElementById('arena-custom-battle-summary');
                var configPage = document.querySelector('[data-custom-editor-page="config"]');
                api.assert(!!battleSummary, '配置页应显示战场参数摘要');
                api.assert(!configPage.querySelector('#arena-custom-spawn-distance'), '配置总览不应直接渲染战场滑条');
                api.assert(/650/.test(document.getElementById('arena-custom-battle-summary-distance').textContent || ''), '战场摘要应显示默认开局距离');
                document.getElementById('arena-custom-battle-edit').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    var battlePage = document.querySelector('[data-custom-editor-page="battle"]');
                    return st.customEditorPage === 'battle' && battlePage && !battlePage.hidden;
                }, 2000, 'open custom battle params page');
            })
            .then(function() {
                var battlePanel = document.getElementById('arena-custom-battle-params');
                api.assert(!!battlePanel, '战场参数子页应显示完整参数区域');
                api.assert(!!document.getElementById('arena-custom-spawn-distance'), '战场参数应提供开局距离滑条');
                api.assert(!!document.getElementById('arena-custom-timeout'), '战场参数应提供战斗时长滑条');
                api.assert(!!document.querySelector('[data-custom-formation-side="blue"][data-custom-formation-value="wedge"]'), '蓝方应提供楔形阵型预设');
                api.assert(!!document.querySelector('[data-custom-formation-side="red"][data-custom-formation-value="shield"]'), '红方应提供前盾后排阵型预设');
                api.assert(!!document.querySelector('#arena-custom-blue-formation-legend i'), '蓝方阵型应显示填充顺序图例');
                var blueFirstX = parseFloat(document.querySelector('#arena-custom-blue-formation-legend i').style.left);
                var redFirstX = parseFloat(document.querySelector('#arena-custom-red-formation-legend i').style.left);
                api.assert(blueFirstX > redFirstX, '蓝方阵型图例应相对红方左右镜像');
                var blueLineNodes = document.querySelectorAll('#arena-custom-blue-formation-legend i');
                api.assert(Math.abs(parseFloat(blueLineNodes[0].style.left) - parseFloat(blueLineNodes[1].style.left)) > 1,
                    '横列图例应沿 X 横向铺开');
                api.assert(Math.abs(parseFloat(blueLineNodes[0].style.top) - parseFloat(blueLineNodes[1].style.top)) < 1,
                    '横列图例应保持同一 Y');
                document.querySelector('[data-custom-formation-side="red"][data-custom-formation-value="column"]').click();
                var redColumnNodes = document.querySelectorAll('#arena-custom-red-formation-legend i');
                api.assert(Math.abs(parseFloat(redColumnNodes[0].style.left) - parseFloat(redColumnNodes[1].style.left)) < 1,
                    '纵队图例应保持同一 X');
                api.assert(Math.abs(parseFloat(redColumnNodes[0].style.top) - parseFloat(redColumnNodes[1].style.top)) > 1,
                    '纵队图例应沿 Y 纵向铺开');

                var distance = document.getElementById('arena-custom-spawn-distance');
                distance.value = '820';
                distance.dispatchEvent(new Event('input', { bubbles: true }));

                var timeout = document.getElementById('arena-custom-timeout');
                timeout.value = '180';
                timeout.dispatchEvent(new Event('input', { bubbles: true }));

                document.querySelector('[data-custom-formation-side="blue"][data-custom-formation-value="wedge"]').click();
                document.querySelector('[data-custom-formation-side="red"][data-custom-formation-value="shield"]').click();

                return api.waitFor(function() {
                    var parsed = window.ArenaPanel.getState().customMatch.parsed;
                    return parsed &&
                        parsed.spawnDistance === 820 &&
                        parsed.timeoutFrames === 5400 &&
                        parsed.blueFormation === 'wedge' &&
                        parsed.redFormation === 'shield';
                }, 2000, 'custom battle params applied');
            })
            .then(function() {
                var parsed = window.ArenaPanel.getState().customMatch.parsed;
                api.assert(parsed.canonical.indexOf('timeout=5400') >= 0, '非默认战斗时长应写入 canonical 赛程码');
                api.assert(parsed.canonical.indexOf('spawnDistance=820') >= 0, '非默认开局距离应写入 canonical 赛程码');
                api.assert(parsed.canonical.indexOf('blueFormation=wedge') >= 0, '非默认蓝方阵型应写入 canonical 赛程码');
                api.assert(parsed.canonical.indexOf('redFormation=shield') >= 0, '非默认红方阵型应写入 canonical 赛程码');
                api.assert(/距离 820/.test(document.getElementById('arena-custom-code-status').textContent || ''), '状态栏应展示开局距离');
                document.querySelector('[data-custom-editor-page="battle"] [data-custom-editor-action="to-config"]').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customEditorPage === 'config' &&
                        /820/.test(document.getElementById('arena-custom-battle-summary-distance').textContent || '') &&
                        /楔形/.test(document.getElementById('arena-custom-battle-summary-formation').textContent || '');
                }, 2000, 'battle params summary updated after returning to config');
            })
            .then(function() {
                var editorRect = document.getElementById('arena-custom-editor-view').getBoundingClientRect();
                var buttons = document.querySelectorAll('.arena-custom-side-config-actions .arena-custom-btn, .arena-custom-side-config-load .arena-custom-btn');
                api.assert(buttons.length >= 8, '配置总览应保留双方底部操作按钮');
                for (var bi = 0; bi < buttons.length; bi++) {
                    var rect = buttons[bi].getBoundingClientRect();
                    api.assert(rect.height >= 24 && rect.bottom <= editorRect.bottom + 1, '配置总览底部按钮应在编辑视图内可见');
                }
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                blueBeforeSwapSig = rosterSig(state.customEditor.blue);
                redBeforeSwapSig = rosterSig(state.customEditor.red);
                document.querySelector('[data-custom-action="swap-sides"]').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return rosterSig(st.customEditor.blue) === redBeforeSwapSig &&
                        rosterSig(st.customEditor.red) === blueBeforeSwapSig;
                }, 2000, 'blue/red roster swapped');
            })
            .then(function() {
                document.getElementById('arena-custom-undo').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return rosterSig(st.customEditor.blue) === blueBeforeSwapSig &&
                        rosterSig(st.customEditor.red) === redBeforeSwapSig;
                }, 2000, 'undo restores roster after swap');
            })
            .then(function() {
                document.querySelector('[data-custom-action="swap-sides"]').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return rosterSig(st.customEditor.blue) === redBeforeSwapSig &&
                        rosterSig(st.customEditor.red) === blueBeforeSwapSig;
                }, 2000, 'blue/red roster swapped again after undo');
            })
            .then(function() {
                var redSelect = document.querySelector('[data-custom-saved-select="red"]');
                api.assert(!!redSelect, '红方配置卡应有读取配置下拉框');
                redSelect.value = savedRedId;
                document.querySelector('[data-custom-side-action="load"][data-side="red"]').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return rosterSig(st.customEditor.red) === savedRedSig;
                }, 2000, 'red side saved roster loaded');
            })
            .then(function() {
                document.querySelector('[data-custom-side-action="edit"][data-side="red"]').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customEditorPage === 'side' &&
                        st.customSelectedSide === 'red' &&
                        document.querySelectorAll('.arena-custom-unit-group').length > 0;
                }, 2000, 'return to red side editor after config actions');
            })
            .then(function() {
                document.querySelector('[data-custom-unit-filter="nonhostile"]').click();
                return api.waitFor(function() {
                    var active = document.querySelector('.arena-custom-unit-filter-active');
                    return active && active.getAttribute('data-custom-unit-filter') === 'nonhostile';
                }, 2000, 'non-hostile filter active');
            })
            .then(function() {
                api.assert(document.querySelector('.arena-custom-unit-filter-active').getAttribute('data-custom-unit-filter') === 'nonhostile', '非敌对过滤按钮应进入 active 状态');
                document.querySelector('[data-custom-unit-filter="all"]').click();
                return api.waitFor(function() {
                    var active = document.querySelector('.arena-custom-unit-filter-active');
                    return active && active.getAttribute('data-custom-unit-filter') === 'all';
                }, 2000, 'all filter restored');
            })
            .then(function() {
                var search = document.getElementById('arena-custom-unit-search');
                search.value = '旧型号机器人';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                return api.waitFor(function() {
                    var row = document.querySelector('[data-custom-add-unit="390"]');
                    return row && /旧型号机器人/.test(row.textContent || '');
                }, 2000, 'search reaches unit beyond initial browser batch');
            })
            .then(function() {
                document.querySelector('[data-custom-side="red"]').click();
                var search = document.getElementById('arena-custom-unit-search');
                search.value = '主角-男';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                return api.waitFor(function() {
                    var rows = document.querySelectorAll('.arena-custom-unit-row');
                    for (var i = 0; i < rows.length; i++) {
                        if (/非敌对/.test(rows[i].textContent || '')) return true;
                    }
                    return false;
                }, 2000, 'filtered non-hostile unit rows');
            })
            .then(function() {
                document.querySelector('.arena-custom-unit-row-nonhostile').click();
                return api.waitFor(function() {
                    var state = window.ArenaPanel.getState();
                    return state.customEditor &&
                        state.customEditor.red &&
                        state.customEditor.red.length >= 3 &&
                        state.customMatch.parsed.calibrationCase.redRoster.length >= 3;
                }, 2000, 'manual roster add reflected in match code');
            })
            .then(function() {
                var enterMessages = host.sentMessages.filter(function(m) { return m && m.cmd === 'enter'; });
                api.assertEqual(enterMessages.length, 0, 'P1 摘要不应发送正式 enter');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: custom-match-p2 ──
    // 定制赛 P2 点击开始委托后走 custom_start，关闭 webpanel；结算后由 Host 回开结果态，不走正式 arena enter。
    function caseCustomMatchP2(api, host) {
        var lastReplayMatchCode = '';
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.sentMessages = [];
                if (host.resetCustomState) host.resetCustomState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                var tab = document.querySelector('.arena-mode-tab[data-mode="custom"]');
                api.assert(!!tab, '应显示 定制赛 tab');
                tab.click();
                return api.waitFor(function() {
                    return document.querySelector('.arena-card-custom') != null;
                }, 2000, 'custom card rendered');
            })
            .then(function() {
                document.querySelector('.arena-custom-generate').click();
                return api.waitFor(function() {
                    var confirm = document.getElementById('arena-custom-confirm');
                    return confirm && !confirm.hidden;
                }, 2000, 'custom confirm rendered');
            })
            .then(function() {
                var earlyStart = host.sentMessages.filter(function(m) { return m && m.cmd === 'custom_start'; });
                api.assertEqual(earlyStart.length, 0, '确认前不应发送 custom_start');
                document.querySelector('[data-custom-confirm-action="start"]').click();
                return api.waitFor(function() {
                    for (var i = 0; i < host.sentMessages.length; i++) {
                        if (host.sentMessages[i] && host.sentMessages[i].cmd === 'custom_start') return true;
                    }
                    return false;
                }, 2000, 'custom_start sent');
            })
            .then(function() {
                var msg = null;
                for (var i = host.sentMessages.length - 1; i >= 0; i--) {
                    if (host.sentMessages[i] && host.sentMessages[i].cmd === 'custom_start') {
                        msg = host.sentMessages[i];
                        break;
                    }
                }
                api.assert(!!msg, '应找到 custom_start 消息');
                lastReplayMatchCode = msg.matchCode || '';
                api.assert(msg.matchCode && msg.matchCode.indexOf('CF7ARENA:v1;mode=mvm') === 0, '应携带 canonical 赛程代码');
                api.assert(msg.calibrationCase && msg.calibrationCase.blueRoster.length === 4, '应携带 thief-lv30x4 对照阵容');
                api.assertEqual(msg.calibrationCase.spawnDistance, 650, '后台定制赛默认开局距离应进入 calibrationCase');
                api.assertEqual(msg.calibrationCase.timeoutFrames, 3600, '后台定制赛默认战斗时长应进入 calibrationCase');
                api.assertEqual(msg.calibrationCase.blueFormation, 'line', '后台定制赛默认蓝方阵型应进入 calibrationCase');
                api.assertEqual(msg.calibrationCase.redFormation, 'line', '后台定制赛默认红方阵型应进入 calibrationCase');
                api.assertEqual(msg.calibrationCase.formationSpacing, 54, '后台定制赛默认阵型间距应进入 calibrationCase');
                return api.waitFor(function() {
                    for (var i = 0; i < host.sentMessages.length; i++) {
                        if (host.sentMessages[i] && host.sentMessages[i].cmd === 'close' && host.sentMessages[i].dismissReturnStack) return true;
                    }
                    return false;
                }, 2000, 'custom panel close sent');
            })
            .then(function() {
                return api.waitFor(function() {
                    var state = window.ArenaPanel.getState();
                    return state.activeMode === 'custom' &&
                        state.customResult &&
                        state.customRun &&
                        state.customRun.state === 'completed' &&
                        state.customRun.reopened === true;
                }, 3000, 'custom result reopened');
            })
            .then(function() {
                var resultView = document.getElementById('arena-custom-result-view');
                api.assert(!!resultView && !resultView.hidden, '回开后应显示独立结算页');
                api.assert(/蓝方胜|红方胜|平局|超时|委托/.test(resultView.textContent), '结算页应显示胜负结果');
                var backBtn = resultView.querySelector('[data-custom-result-action="back"]');
                api.assert(!!backBtn, '结算页应提供返回基地按钮');
                api.assert(!!resultView.querySelector('[data-custom-result-action="reopen"]'), '结算页应提供再赛一场入口');
                api.assert(/返回基地/.test(resultView.textContent), '结算页退出文案应指向返回基地');
                var returnBaseBefore = host.sentMessages.filter(function(m) {
                    return m && m.cmd === 'close' && m.dismissReturnStack && m.returnBase;
                }).length;
                var startBeforeReplay = host.sentMessages.filter(function(m) { return m && m.cmd === 'custom_start'; }).length;
                resultView.querySelector('[data-custom-result-action="reopen"]').click();
                return api.waitFor(function() {
                    var state = window.ArenaPanel.getState();
                    var view = document.getElementById('arena-custom-result-view');
                    return state.activeMode === 'custom' &&
                        !state.customResult &&
                        !state.customRun &&
                        view && view.hidden &&
                        document.querySelector('.arena-card-custom');
                }, 2000, 'custom result reopen to panel').then(function() {
                    var returnBaseAfter = host.sentMessages.filter(function(m) {
                        return m && m.cmd === 'close' && m.dismissReturnStack && m.returnBase;
                    }).length;
                    api.assertEqual(returnBaseAfter, returnBaseBefore, '再赛一场不应发送返回基地 close');
                    document.querySelector('.arena-custom-generate').click();
                    return api.waitFor(function() {
                        var confirm = document.getElementById('arena-custom-confirm');
                        return confirm && !confirm.hidden;
                    }, 2000, 'custom confirm rendered again');
                }).then(function() {
                    document.querySelector('[data-custom-confirm-action="start"]').click();
                    return api.waitFor(function() {
                        var starts = host.sentMessages.filter(function(m) { return m && m.cmd === 'custom_start'; });
                        return starts.length > startBeforeReplay;
                    }, 2000, 'second custom_start sent');
                }).then(function() {
                    return api.waitFor(function() {
                        var state = window.ArenaPanel.getState();
                        return state.activeMode === 'custom' &&
                            state.customResult &&
                            state.customRun &&
                            state.customRun.state === 'completed' &&
                            host._customResultOpens >= 2;
                    }, 3000, 'custom result reopened second time');
                }).then(function() {
                    var view = document.getElementById('arena-custom-result-view');
                    api.assert(!!view && !view.hidden, '第二次结算页应显示');
                    view.querySelector('[data-custom-result-action="reopen"]').click();
                    return api.waitFor(function() {
                        var state = window.ArenaPanel.getState();
                        var resultView = document.getElementById('arena-custom-result-view');
                        return state.activeMode === 'custom' &&
                            !state.customResult &&
                            !state.customRun &&
                            resultView && resultView.hidden &&
                            document.querySelector('.arena-card-custom');
                    }, 2000, 'custom result second reopen to panel');
                }).then(function() {
                    var closeBefore = host.sentMessages.filter(function(m) { return m && m.cmd === 'close'; }).length;
                    chrome.webview.__dispatch({ type: 'panel_esc' });
                    return api.waitFor(function() {
                        var closes = host.sentMessages.filter(function(m) { return m && m.cmd === 'close'; });
                        return closes.length > closeBefore;
                    }, 2000, 'reopened custom panel ESC sends close').then(function() {
                        var closes = host.sentMessages.filter(function(m) { return m && m.cmd === 'close'; });
                        var lastClose = closes[closes.length - 1] || {};
                        api.assert(!lastClose.returnBase, '再赛一场回到编辑面板后 ESC 不应发送 returnBase');
                        api.assert(!lastClose.dismissReturnStack, '再赛一场回到编辑面板后 ESC 应为普通关闭');
                        host.open({
                            mode: 'custom_result',
                            source: 'arena_custom_match_result_harness_reopen_close_check',
                            debug: true,
                            matchCode: lastReplayMatchCode,
                            state: 'completed',
                            batchId: 'custom-harness-reopen-close-check',
                            resultPath: 'logs/arena-custom/custom-harness-reopen-close-check-results.jsonl',
                            lastResult: {
                                schema: 'arena-calibration.result.v1',
                                batchId: 'custom-harness-reopen-close-check',
                                caseId: 'arena-custom-p3',
                                runId: 'arena-custom-p3-r001',
                                status: 'finished',
                                winner: 'blue',
                                frames: 96
                            }
                        });
                        return api.waitFor(function() {
                            var resultView = document.getElementById('arena-custom-result-view');
                            return resultView && !resultView.hidden;
                        }, 2000, 'synthetic custom result reopened for return-base close check');
                    });
                });
            })
            .then(function() {
                chrome.webview.__dispatch({ type: 'panel_esc' });
                return api.waitFor(function() {
                    for (var i = 0; i < host.sentMessages.length; i++) {
                        var msg = host.sentMessages[i];
                        if (msg && msg.cmd === 'close' && msg.dismissReturnStack && msg.returnBase) return true;
                    }
                    return false;
                }, 2000, 'custom result ESC/backdrop close returns base');
            })
            .then(function() {
                var startCloses = host.sentMessages.filter(function(m) {
                    return m && m.cmd === 'close' && m.dismissReturnStack && !m.returnBase;
                });
                api.assert(startCloses.length >= 2, '两次 custom_start 后的关闭都不应请求返回基地');
                var statusMessages = host.sentMessages.filter(function(m) { return m && m.cmd === 'custom_status'; });
                api.assertEqual(statusMessages.length, 0, 'closePanel 主路径不应继续轮询 custom_status');
                var enterMessages = host.sentMessages.filter(function(m) { return m && m.cmd === 'enter'; });
                api.assertEqual(enterMessages.length, 0, 'P2 定制赛不应发送正式 enter');
                api.assert(host._customResultOpens >= 2, 'Host 应可连续回开 custom_result');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    async function caseCustomMatchFeedback(api, host) {
        host.open();
        await api.waitFor(function() { return Panels.getActive() === 'arena'; }, 2000, 'panel active');
        document.querySelector('.arena-mode-tab[data-mode="custom"]').click();
        await api.waitFor(function() { return !!document.querySelector('.arena-custom-edit'); }, 2000, 'custom card rendered');
        document.querySelector('.arena-custom-edit').click();
        var editor = document.getElementById('arena-custom-editor-view');
        await api.waitFor(function() { return !editor.hidden; }, 2000, 'custom editor opened');
        editor.querySelector('.arena-custom-code-drawer summary').click();
        var input = editor.querySelector('#arena-custom-code-input');
        var validate = editor.querySelector('[data-custom-action="import"]');
        var status = editor.querySelector('#arena-custom-code-status');
        var validCode = input.value;
        function enterCode(code) {
            input.value = code;
            input.dispatchEvent(new Event('input', {bubbles:true}));
        }
        enterCode('');
        api.assertEqual(status.textContent, '请粘贴完整的赛程代码，或载入预设阵容。', '空输入应解释如何开始');
        enterCode('invalid-code');
        validate.click();
        await api.waitFor(function() {
            var banner = document.getElementById('panel-feedback-banner');
            return banner && banner.classList.contains('is-visible') && banner.getAttribute('data-severity') === 'warning';
        }, 2000, 'invalid-code feedback rendered');
        var banner = document.getElementById('panel-feedback-banner');
        api.assertEqual(banner.querySelector('.panel-feedback-text').textContent, '赛程代码无效', '浮条说明校验结果');
        api.assertEqual(status.textContent, '赛程代码无法读取。请重新复制完整代码，或载入预设阵容。', '就地提示包含下一步操作');
        api.assert(banner.parentNode === editor.querySelector('.arena-custom-editor-feedback'), '浮条使用编辑页顶栏内的承载位');
        var bannerRect = banner.getBoundingClientRect();
        var slotRect = banner.parentNode.getBoundingClientRect();
        var modesRect = editor.querySelector('.arena-custom-mode-switch').getBoundingClientRect();
        api.assert(bannerRect.width > 0 && bannerRect.left >= slotRect.left - 1 && bannerRect.right <= slotRect.right + 1
            && bannerRect.bottom <= modesRect.top, '浮条留在顶栏承载位内且不遮挡模式行');
        enterCode(validCode);
        validate.click();
        api.assertEqual(banner.getAttribute('data-severity'), 'success', '同一入口的校验成功立即替换旧提示');
        api.assert(status.classList.contains('arena-custom-code-status-ok'), '重新校验可恢复正常状态');
        api.assertEqual(banner.querySelector('.panel-feedback-text').textContent, '赛程代码已导入', '成功确认替换校验告警');
        return {pass:true};
    }

    // ── case: custom-match-pve ──
    // 玩家 vs 怪物复用标准竞技场 enter，不走后台 ArenaCalibrationTask/custom_start。
    function caseCustomMatchPve(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.sentMessages = [];
                if (host.resetCustomState) host.resetCustomState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                var tab = document.querySelector('.arena-mode-tab[data-mode="custom"]');
                api.assert(!!tab, '应显示 定制赛 tab');
                tab.click();
                return api.waitFor(function() {
                    return document.querySelector('.arena-card-custom') != null;
                }, 2000, 'custom card rendered');
            })
            .then(function() {
                document.querySelector('.arena-custom-edit').click();
                return api.waitFor(function() {
                    return !document.getElementById('arena-custom-editor-view').hidden;
                }, 2000, 'custom editor opened');
            })
            .then(function() {
                document.querySelector('[data-custom-mode="pve"]').click();
                return api.waitFor(function() {
                    var state = window.ArenaPanel.getState();
                    return state.customEditor &&
                        state.customEditor.mode === 'pve' &&
                        state.customMatch &&
                        state.customMatch.parsed &&
                        state.customMatch.parsed.mode === 'pve';
                }, 2000, 'pve mode parsed');
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.customSelectedSide, 'red', 'PVE 编辑目标应固定为怪物侧');
                var playerCard = document.getElementById('arena-custom-config-blue');
                api.assert(playerCard && !playerCard.hidden, 'PVE 配置页应显示玩家当前存档卡');
                api.assert(/当前存档/.test(playerCard.textContent || ''), 'PVE 玩家卡应标记当前存档');
                api.assert((playerCard.textContent || '').indexOf('兵种') < 0, 'PVE 玩家卡不应显示怪物组合');
                api.assertEqual(playerCard.querySelectorAll('[data-custom-side-action], [data-custom-saved-select]').length, 0, 'PVE 玩家卡不应提供阵容读写控件');
                api.assert(document.querySelector('[data-custom-action="swap-sides"]').hidden, 'PVE 不应显示交换红蓝');
                document.querySelector('[data-custom-editor-action="done"]').click();
                return api.waitFor(function() {
                    return document.getElementById('arena-grid-view') &&
                        !document.getElementById('arena-grid-view').hidden &&
                        document.querySelector('.arena-card-custom') != null;
                }, 2000, 'back to custom card');
            })
            .then(function() {
                var genBtn = document.querySelector('.arena-custom-generate');
                api.assert(genBtn && /开始挑战/.test(genBtn.textContent || ''), '免费 PVE 应直接显示「开始挑战」');
                genBtn.click();
                return api.waitFor(function() {
                    for (var i = 0; i < host.sentMessages.length; i++) {
                        if (host.sentMessages[i] && host.sentMessages[i].cmd === 'enter') return true;
                    }
                    return false;
                }, 2000, 'pve enter sent directly without secondary confirm');
            })
            .then(function() {
                var enterMsg = null;
                for (var i = host.sentMessages.length - 1; i >= 0; i--) {
                    if (host.sentMessages[i] && host.sentMessages[i].cmd === 'enter') {
                        enterMsg = host.sentMessages[i];
                        break;
                    }
                }
                api.assert(!!enterMsg, '应找到 PVE enter 消息');
                api.assertEqual(enterMsg.mode, 'custom_pve', 'PVE enter 应标记 custom_pve');
                api.assert(enterMsg.expr === undefined && enterMsg.deposit === undefined && enterMsg.reward === undefined,
                    'PVE Web enter 也不得携带经济字段；Host 固定重建零经济');
                api.assert(enterMsg.matchCode && enterMsg.matchCode.indexOf('CF7ARENA:v1;mode=pve') === 0, 'PVE enter 应携带 canonical 赛程代码');
                api.assert(enterMsg.roster && enterMsg.roster.length > 0, 'PVE enter 应携带展开后的怪物 roster');
                var customStarts = host.sentMessages.filter(function(m) { return m && m.cmd === 'custom_start'; });
                api.assertEqual(customStarts.length, 0, 'PVE 不应发送后台 custom_start');
                return api.waitFor(function() {
                    for (var j = 0; j < host.sentMessages.length; j++) {
                        if (host.sentMessages[j] && host.sentMessages[j].cmd === 'close' && host.sentMessages[j].dismissReturnStack) return true;
                    }
                    return false;
                }, 2000, 'pve panel close sent');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: custom-secondary-page ──
    // 定制赛 P3 选择性收敛（批次合同 §3 P3）：
    //   ① 深层参数页由共享 SecondaryPage 承载：active/aria-hidden 翻转、编辑器头部与其余
    //      页面 inert+aria-hidden（背景禁用）、焦点移入（initialFocus = 返回阵容）、Tab 环页内循环；
    //   ② Esc 逐层：DOM keydown（FocusScope）退参数页；宿主 panel_esc 通道同路径逐层
    //      （参数页 → 编辑器页级 → 总览），面板不被误关；
    //   ③ opener 焦点归还：离开参数页焦点回阵容行「参数」按钮，离开编辑器回总览入口按钮；
    //   ④ 确认条共享 CommitBar：ready/busy 投影（点击后同一 task 立即可见禁用 + aria-busy），
    //      panel_esc 先取消确认层（不关面板）；结算页焦点栈层激活 + 返回基地关闭不变。
    function caseCustomSecondaryPage(api, host) {
        var paramSide = '';
        var paramIndex = '';
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.sentMessages = [];
                if (host.resetCustomState) host.resetCustomState();
                host.open();
                return api.waitFor(function() {
                    return Panels.getActive && Panels.getActive() === 'arena';
                }, 2000, 'panel active');
            })
            .then(function() {
                document.querySelector('.arena-mode-tab[data-mode="custom"]').click();
                return api.waitFor(function() {
                    return document.querySelector('.arena-card-custom') != null;
                }, 2000, 'custom card rendered');
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.customEditorScopeActive, false, '总览层编辑器焦点栈不应激活');
                document.querySelector('.arena-card-custom .arena-custom-side-red .arena-custom-side-edit').click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customEditorPage === 'side' && st.customSelectedSide === 'red'
                        && st.customEditorScopeActive === true;
                }, 2000, 'editor opened with focus scope active');
            })
            .then(function() {
                // 焦点移入编辑器（壳外整页视图 = 一个焦点栈层）
                var editorView = document.getElementById('arena-custom-editor-view');
                api.assert(editorView.contains(document.activeElement), '进入编辑器后焦点应在编辑器内');
                var btn = document.querySelector('#arena-custom-active-roster [data-custom-edit-params]');
                api.assert(!!btn, '阵容行应有参数编辑入口');
                paramSide = btn.getAttribute('data-side');
                paramIndex = btn.getAttribute('data-index');
                btn.click();
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customEditorPage === 'params' && st.customParamPageActive === true;
                }, 2000, 'param page opened as SecondaryPage');
            })
            .then(function() {
                var page = document.querySelector('[data-custom-editor-page="params"]');
                api.assert(page.classList.contains('workbench-secondary-page'), '参数页应挂共享 SecondaryPage 类');
                api.assert(page.classList.contains('active'), '参数页应处于 active 态');
                api.assertEqual(page.getAttribute('aria-hidden'), 'false', '参数页打开时应 aria-hidden=false');
                // 背景 inert/aria-hidden（共享合同：二级页打开时底层禁用）
                var header = document.querySelector('.arena-custom-editor-header');
                api.assert(header.hasAttribute('inert'), '参数页打开时编辑器头部应 inert');
                api.assertEqual(header.getAttribute('aria-hidden'), 'true', '参数页打开时编辑器头部应 aria-hidden');
                var sidePage = document.querySelector('[data-custom-editor-page="side"]');
                api.assertEqual(sidePage.hidden, true, '参数页打开时单方编辑页应隐藏');
                // 焦点移入：initialFocus = 返回阵容按钮
                var backBtn = page.querySelector('[data-custom-param-action="back"]');
                api.assert(document.activeElement === backBtn, '参数页打开后焦点应在「返回阵容」（initialFocus）');
            })
            .then(function() {
                // Tab 环 trap：焦点在页内循环（textarea = 页内最后一个可聚焦元素）
                var page = document.querySelector('[data-custom-editor-page="params"]');
                var textarea = page.querySelector('[data-custom-param-editor-input]');
                var backBtn = page.querySelector('[data-custom-param-action="back"]');
                textarea.focus();
                api.assert(document.activeElement === textarea, '参数输入框应可聚焦');
                textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
                api.assert(document.activeElement === backBtn, '末位 Tab 应环回页内首个控件（trap 不外溢到头部）');
                backBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
                api.assert(document.activeElement === textarea, '首位 Shift+Tab 应环回页内末位控件');
            })
            .then(function() {
                // DOM Esc（FocusScope 层）：只退参数页，不关编辑器/面板
                var page = document.querySelector('[data-custom-editor-page="params"]');
                page.querySelector('[data-custom-param-editor-input]')
                    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customEditorPage === 'side' && st.customParamPageActive === false;
                }, 2000, 'DOM Escape closes param page only');
            })
            .then(function() {
                api.assert(Panels.getActive && Panels.getActive() === 'arena', 'DOM Esc 退参数页不应关闭面板');
                var page = document.querySelector('[data-custom-editor-page="params"]');
                api.assertEqual(page.getAttribute('aria-hidden'), 'true', '参数页关闭后应 aria-hidden=true');
                var header = document.querySelector('.arena-custom-editor-header');
                api.assert(!header.hasAttribute('inert'), '参数页关闭后编辑器头部应解除 inert');
                api.assert(header.getAttribute('aria-hidden') !== 'true', '参数页关闭后编辑器头部应解除 aria-hidden');
                api.assertEqual(document.querySelector('[data-custom-editor-page="side"]').hidden, false, '返回后单方编辑页应恢复显示');
                // opener 焦点归还：回到同一阵容行的「参数」按钮（列表重渲后按 side/index 找回）
                var opener = document.querySelector('#arena-custom-active-roster [data-custom-edit-params][data-side="'
                    + paramSide + '"][data-index="' + paramIndex + '"]');
                api.assert(!!opener && document.activeElement === opener, '离开参数页焦点应归还阵容行「参数」按钮');
            })
            .then(function() {
                // 宿主 panel_esc 通道同路径：先退参数页
                var btn = document.querySelector('#arena-custom-active-roster [data-custom-edit-params]');
                btn.click();
                return api.waitFor(function() {
                    return window.ArenaPanel.getState().customParamPageActive === true;
                }, 2000, 'param page reopened');
            })
            .then(function() {
                chrome.webview.__dispatch({ type: 'panel_esc' });
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    return st.customEditorPage === 'side' && st.customParamPageActive === false;
                }, 2000, 'panel_esc closes param page first');
            })
            .then(function() {
                api.assert(Panels.getActive && Panels.getActive() === 'arena', 'panel_esc 退参数页不应关闭面板');
                // 再退编辑器页级：side → config
                chrome.webview.__dispatch({ type: 'panel_esc' });
                return api.waitFor(function() {
                    return window.ArenaPanel.getState().customEditorPage === 'config';
                }, 2000, 'panel_esc steps editor back to config page');
            })
            .then(function() {
                api.assert(Panels.getActive && Panels.getActive() === 'arena', 'panel_esc 退编辑器页级不应关闭面板');
                // 再退编辑器整页 → 回总览，焦点归还入口按钮
                chrome.webview.__dispatch({ type: 'panel_esc' });
                return api.waitFor(function() {
                    var editor = document.getElementById('arena-custom-editor-view');
                    return editor.hidden && document.querySelector('.arena-card-custom');
                }, 2000, 'panel_esc exits editor to overview');
            })
            .then(function() {
                var opener = document.querySelector('.arena-card-custom .arena-custom-edit');
                api.assert(!!opener && document.activeElement === opener, '离开编辑器焦点应归还总览「编辑配置」按钮');
                // 确认条共享 CommitBar（ready 投影）
                document.querySelector('.arena-custom-generate').click();
                return api.waitFor(function() {
                    var confirm = document.getElementById('arena-custom-confirm');
                    return confirm && !confirm.hidden;
                }, 2000, 'custom confirm rendered');
            })
            .then(function() {
                var bar = document.querySelector('#arena-custom-confirm .workbench-commit-bar');
                api.assert(!!bar, '确认条应消费共享 CommitBar');
                var primary = bar.querySelector('.workbench-commit-primary');
                api.assertEqual(primary.getAttribute('data-custom-confirm-action'), 'start', 'CommitBar 主按钮应保留 start 动作锚点');
                api.assert(/确认委托/.test(primary.textContent || ''), 'MVM 确认条主按钮应为「确认委托」');
                var status = bar.querySelector('.workbench-commit-status');
                api.assert(/场地费/.test(status.textContent || ''), '确认条状态应呈现成本（场地费）');
                api.assertEqual(primary.disabled, false, '确认条主按钮 ready 态应可用');
                // panel_esc 先取消确认层，不关面板
                chrome.webview.__dispatch({ type: 'panel_esc' });
                return api.waitFor(function() {
                    return window.ArenaPanel.getState().customConfirmOpen === false
                        && document.getElementById('arena-custom-confirm').hidden;
                }, 2000, 'panel_esc cancels confirm layer');
            })
            .then(function() {
                api.assert(Panels.getActive && Panels.getActive() === 'arena', '取消确认层不应关闭面板');
                document.querySelector('.arena-custom-generate').click();
                return api.waitFor(function() {
                    var confirm = document.getElementById('arena-custom-confirm');
                    return confirm && !confirm.hidden;
                }, 2000, 'custom confirm rendered again');
            })
            .then(function() {
                // busy 投影：点击后同一 task 内立即可见禁用（原实现静默 no-op，P3 修正）
                // busy 投影：点击后同一 task 内立即可见禁用（原实现静默 no-op，P3 修正；
                // startCustomMatch 内的重解析不再关闭确认层，busy 窗口真实可见）
                var primary = document.querySelector('#arena-custom-confirm .workbench-commit-primary');
                primary.click();
                api.assertEqual(primary.disabled, true, '提交飞行中主按钮应立即禁用（不再静默 no-op）');
                api.assertEqual(primary.getAttribute('aria-busy'), 'true', '提交飞行中主按钮应 aria-busy');
                var busyStatus = document.querySelector('#arena-custom-confirm .workbench-commit-status');
                api.assert(/正在提交/.test(busyStatus.textContent || ''), '提交飞行中应显示 busy 状态文本');
                var status = document.querySelector('#arena-custom-confirm .workbench-commit-status');
                api.assert(/正在提交/.test(status.textContent || ''), '提交飞行中应显示 busy 状态文本');
                return api.waitFor(function() {
                    for (var i = 0; i < host.sentMessages.length; i++) {
                        if (host.sentMessages[i] && host.sentMessages[i].cmd === 'custom_start') return true;
                    }
                    return false;
                }, 2000, 'custom_start sent from CommitBar onCommit');
            })
            .then(function() {
                // 委托成功 → 关面板 → Host 回开结算页：结算页焦点栈层激活
                return api.waitFor(function() {
                    var st = window.ArenaPanel.getState();
                    var view = document.getElementById('arena-custom-result-view');
                    return st.customResult && st.customRun && st.customRun.state === 'completed'
                        && view && !view.hidden && st.customResultScopeActive === true;
                }, 3000, 'custom result reopened with focus scope active');
            })
            .then(function() {
                var view = document.getElementById('arena-custom-result-view');
                api.assert(view.contains(document.activeElement), '结算页打开后焦点应在结算页内');
                chrome.webview.__dispatch({ type: 'panel_esc' });
                return api.waitFor(function() {
                    for (var i = 0; i < host.sentMessages.length; i++) {
                        var msg = host.sentMessages[i];
                        if (msg && msg.cmd === 'close' && msg.dismissReturnStack && msg.returnBase) return true;
                    }
                    return false;
                }, 2000, 'result view panel_esc returns base');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ════════════════════════════════════════════════════════════════════════════
    // P1b：堕落/爬升模式 + 基线用例（characterization：只钉现行实现真实行为，不改面板）
    // knownEnemies fixture 来自 ./known-enemies-fixtures.js（window.ArenaQaKnownFixtures），
    // 经 harness host.setKnownEnemies → mock snapshot.knownEnemies 注入面板。
    // ════════════════════════════════════════════════════════════════════════════

    function knownFixtures(api) {
        var fx = window.ArenaQaKnownFixtures;
        api.assert(!!fx, 'known-enemies-fixtures.js 未加载（harness 应先于 qa-suite 引入）');
        return fx;
    }

    function waitPanelActive(api) {
        return api.waitFor(function() {
            return Panels.getActive && Panels.getActive() === 'arena';
        }, 2000, 'panel active');
    }

    function waitModeTab(api, mode) {
        return api.waitFor(function() {
            return document.querySelector('.arena-mode-tab[data-mode="' + mode + '"]');
        }, 2000, mode + ' tab rendered');
    }

    function switchToMode(api, mode) {
        document.querySelector('.arena-mode-tab[data-mode="' + mode + '"]').click();
        return api.waitFor(function() {
            return window.ArenaPanel.getState().activeMode === mode;
        }, 2000, 'activeMode=' + mode);
    }

    function findCardIndexByFaction(cards, faction) {
        for (var i = 0; i < cards.length; i++) {
            if (cards[i].faction === faction) return i;
        }
        return -1;
    }

    function assertNoHorizontalOverflow(api, selector, label) {
        var el = document.querySelector(selector);
        api.assert(!!el, label + '：' + selector + ' 应存在');
        api.assert(el.scrollWidth <= el.clientWidth + 1,
            label + '：不应出现横向溢出（scrollWidth=' + el.scrollWidth + ' clientWidth=' + el.clientWidth + '）');
    }

    // ── case: fallen-mode-cards ──
    // 全量已知 → 堕落 tab 渲染；14 张势力卡的精确集合/排序/字段派生钉死现行公式；
    // FALLEN_MIN_UNITS=3 滤掉单例势力；通缉犯/大学特殊单位单波唯一；预览全部通过 Host 冻结计划预览。
    function caseFallenModeCards(api, host) {
        // buildFallenCards 派生结果（clean rosters + FALLEN_BAND_WINDOW=15）：按 (levelMin,levelMax) 升序
        var EXPECTED = [
            ['大学', 16, 30], ['雪山', 25, 30],
            ['黑铁会', 35, 50], ['僵尸', 35, 50],
            ['摇滚公园', 40, 55],
            ['军阀势力', 45, 60], ['通缉犯', 45, 60], ['虫群', 45, 60], ['堕落城', 45, 60], ['方舟', 45, 60],
            ['狂野玫瑰', 45, 60], ['天网', 45, 60],
            ['异形', 75, 90],
            ['铁血', 85, 100]
        ];
        return Promise.resolve()
            .then(function() {
                var fx = knownFixtures(api);
                host.setFixture('rich');
                host.setKnownEnemies(fx.all());
                host.resetPreviewState();
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitModeTab(api, 'fallen');
            })
            .then(function() {
                api.assert(!!document.querySelector('.arena-mode-tab[data-mode="escalation"]'), '爬升 tab 应同时渲染（同源 requiresRosters 门槛）');
                api.assert(!!document.querySelector('.arena-mode-tab[data-mode="standard"]'), '标准 tab 应保留');
                api.assert(!!document.querySelector('.arena-mode-tab[data-mode="custom"]'), '定制赛 tab 应保留');
                api.assertEqual(document.querySelectorAll('.arena-mode-tab').length, 4, '全量已知时应渲染 4 个模式 tab');
                // 标准模式 batch 已完成；清零后验证每张堕落卡的 Host 请求
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                host.resetPreviewState();
                return switchToMode(api, 'fallen');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                return api.waitFor(function() {
                    return document.querySelector('#arena-grid .arena-card-portrait-item[data-portrait-ref]');
                }, 3000, '堕落模式卡面头像挂载');
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                api.assertEqual(cards.length, EXPECTED.length, '堕落模式应出 14 张势力卡');
                var removedFactions = ['忍者', '日本军', '波斯军', '亡灵/僵尸', '不死军团', '凤凰眷属', '魔神'];
                for (var rem = 0; rem < removedFactions.length; rem++) {
                    var remName = removedFactions[rem];
                    api.assert(findCardIndexByFaction(cards, remName) < 0, remName + ' 组应已移除');
                }
                var expectedByFaction = {};
                for (var e = 0; e < EXPECTED.length; e++) expectedByFaction[EXPECTED[e][0]] = EXPECTED[e];
                for (var i = 0; i < cards.length; i++) {
                    var expected = expectedByFaction[cards[i].faction];
                    api.assert(!!expected, '堕落卡应来自权威 14 势力集合：' + cards[i].faction);
                    api.assertEqual(cards[i].levelMin, expected[1], cards[i].faction + ' 挑战带下限');
                    api.assertEqual(cards[i].levelMax, expected[2], cards[i].faction + ' 挑战带上限');
                    api.assert(cards[i].isFallen === true, cards[i].faction + ' 应带 isFallen 标记');
                    api.assert(!cards[i].isEscalation, cards[i].faction + ' 堕落卡不应带 isEscalation');
                    if (i > 0) {
                        api.assert(cards[i - 1].levelMin <= cards[i].levelMin,
                            'Host 权威卡在 Web 只按挑战带升序投影');
                    }
                }
                // FALLEN_MIN_UNITS=3 过滤效果：联合大学/斯巴达各仅 1 单位，即使全量已知也不出卡
                api.assert(findCardIndexByFaction(cards, '联合大学') < 0, '联合大学（1 单位）应被 FALLEN_MIN_UNITS 过滤');
                api.assert(findCardIndexByFaction(cards, '斯巴达') < 0, '斯巴达（1 单位）应被 FALLEN_MIN_UNITS 过滤');

                // 通缉犯 & 大学特殊单位唯一约束检查
                var state = window.ArenaPanel.getState();
                var wantedIdx = findCardIndexByFaction(cards, '通缉犯');
                api.assert(wantedIdx >= 0, '应包含通缉犯卡');
                api.assertEqual(cards[wantedIdx].opponentCount, 3, '通缉犯对手数应受 3 名特殊单位上限钳制为 3');
                api.assertEqual(cards[wantedIdx].expr, '#0@45-60%3', '通缉犯合成 expr 应反映上限 3');
                var wantedOpps = squadForState(state, wantedIdx).opponents;
                api.assertEqual(wantedOpps.length, 3, '通缉犯预览小队应为 3 人');
                var wantedSprites = {};
                for (var wi = 0; wi < wantedOpps.length; wi++) {
                    api.assert(!wantedSprites[wantedOpps[wi].spritename], '通缉犯小队不得重复刷出同一特殊单位: ' + wantedOpps[wi].spritename);
                    wantedSprites[wantedOpps[wi].spritename] = true;
                }

                var uniIdx = findCardIndexByFaction(cards, '大学');
                api.assert(uniIdx >= 0, '应包含大学卡');
                api.assertEqual(cards[uniIdx].opponentCount, 4, '大学对手数应为 4');
                api.assertEqual(cards[uniIdx].expr, '#0@16-30%4', '大学合成 expr');
                var uniOpps = squadForState(state, uniIdx).opponents;
                api.assertEqual(uniOpps.length, 4, '大学预览小队应为 4 人');
                var uniSpCounts = {};
                for (var ui = 0; ui < uniOpps.length; ui++) {
                    var usp = uniOpps[ui].spritename;
                    uniSpCounts[usp] = (uniSpCounts[usp] || 0) + 1;
                    if (usp !== '敌人-旧型号机器人') {
                        api.assert(uniSpCounts[usp] <= 1, '大学特殊单位不得在同一波重复: ' + usp);
                    }
                }

                // 摇滚公园字段派生钉死：benchLevel 缺省回退 levelMax=55，
                // count=clamp(3+⌊55/25⌋,4,6)=5，奖金=55×5×800=220000，押金=roundTo(奖金×0.4)=88000
                var rockIdx = findCardIndexByFaction(cards, '摇滚公园');
                var c = cards[rockIdx];
                api.assertEqual(c.opponentCount, 5, '摇滚公园对手数派生');
                api.assertEqual(c.deposit, 88000, '摇滚公园押金派生');
                api.assertEqual(c.reward, 220000, '摇滚公园奖金派生');
                api.assertEqual(c.expr, '#0@40-55%5', '摇滚公园合成 expr（仅为过 AS2 非空校验）');
                api.assertEqual(c.unitCount, 18, '摇滚公园已知单位数');
                api.assertEqual(host.previewMessages.length, cards.length, '每张堕落卡应获取一份 Host 冻结计划');
                // 卡面 DOM：建卡即紫罗兰怪物卡 + 势力名 rank + 麾下阵容 cap + 押金/奖金渲染
                var el = document.querySelector('.arena-card[data-index="' + rockIdx + '"]');
                api.assert(el.classList.contains('arena-card-monster'), '堕落卡应建卡即上 arena-card-monster（紫罗兰）');
                var portrait = el.querySelector('.arena-card-portrait');
                var portraitItem = portrait.querySelector('.arena-card-portrait-item');
                api.assert(portraitItem && portraitItem.classList.contains('entity-portrait-art') && !portrait.classList.contains('arena-card-portrait-loading'), '堕落卡应接入怪物身份头像，而非剪影');
                api.assertEqual(el.querySelector('.arena-card-rank-faction').textContent, '摇滚公园', '堕落卡 rank 槽应为势力名');
                api.assertEqual(el.querySelector('.arena-card-opponents-cap').textContent, '麾下阵容', '堕落卡阵容 cap 应为「麾下阵容」');
                api.assert(el.querySelector('.arena-prize-value').textContent.indexOf('220,000') >= 0, '卡面应渲染奖金 220,000');
                api.assert(el.querySelector('.arena-prize-deposit').textContent.indexOf('88,000') >= 0, '卡面应渲染押金 88,000');
                var sum = document.getElementById('arena-opp-summary-' + rockIdx);
                api.assert(sum.textContent.indexOf('实体×5') >= 0, 'grid 摘要应为 roster 实体格式（实际: ' + sum.textContent + '）');
                // P2：Host 计划 cache 落盘后，选中该卡 → 右栏 CommitBar 可用
                clickCard(rockIdx);
                return waitCommitEnabled(api);
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: fallen-detail-commit ──
    // 选中摇滚公园卡 → 右栏 preview：标题/meta/怪物行渲染；换一批 = 获取新 generation 的 Host 计划；
    // commit 只回传冻结 ID 与 generation，不下发 roster。
    function caseFallenDetailCommit(api, host) {
        var cardIdx = -1;
        return Promise.resolve()
            .then(function() {
                var fx = knownFixtures(api);
                host.setFixture('rich');
                host.setKnownEnemies(fx.all());
                host.resetPreviewState();
                host.enterMessages = [];
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitModeTab(api, 'fallen');
            })
            .then(function() {
                return switchToMode(api, 'fallen');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                cardIdx = findCardIndexByFaction(cards, '摇滚公园');
                api.assert(cardIdx >= 0, '应找到摇滚公园势力卡');
                clickCard(cardIdx);
                return api.waitFor(function() {
                    var btn = commitPrimary();
                    return btn && !btn.disabled && document.querySelectorAll('.arena-opp-row-monster').length === 5;
                }, 2000, '摇滚公园右栏 preview 渲染完成（cache 命中）');
            })
            .then(function() {
                return api.waitFor(function() {
                    var rows = document.querySelectorAll('.arena-opp-row-monster');
                    if (rows.length !== 5) return false;
                    for (var i = 0; i < rows.length; i++) {
                        var portrait = rows[i].querySelector('.arena-opp-portrait');
                        if (!portrait || !portrait.classList.contains('entity-portrait-art')
                                || !portrait.hasAttribute('data-portrait-source')) return false;
                    }
                    return true;
                }, 5000, '摇滚公园右栏全部怪物身份头像');
            })
            .then(function() {
                api.assertEqual(document.getElementById('arena-detail-title').textContent, '摇滚公园 · 禁区噩梦 挑战', '堕落卡右栏标题（levelMax 55 → 禁区噩梦）');
                var meta = document.getElementById('arena-detail-meta').textContent;
                api.assert(meta.indexOf('等效 ×5') >= 0, 'meta 应含等效人数');
                api.assert(meta.indexOf('实体 ×5') >= 0, 'meta 应含实体人数');
                api.assert(meta.indexOf('等级 40—55') >= 0, 'meta 应含挑战带');
                // 经济上屏唯一归属 CommitBar 状态条（meta 芯片不再复述押金/奖金）
                api.assert(meta.indexOf('押金') < 0, 'meta 不再承载押金（唯一归属 CommitBar 状态条）');
                var commitText = commitStatusText();
                api.assert(commitText.indexOf('押金 88,000') >= 0, 'CommitBar 状态条应含押金');
                api.assert(commitText.indexOf('奖金 220,000') >= 0, 'CommitBar 状态条应含奖金');
                // 对手全部来自摇滚公园挑战带单位池
                var bandNames = { '摇滚学姐': true, '吉他': true, '键盘': true, '主唱': true, '精英战术少女': true, '贝斯': true };
                var rows = document.querySelectorAll('.arena-opp-row-monster');
                for (var i = 0; i < rows.length; i++) {
                    var name = rows[i].querySelector('.arena-opp-name').textContent;
                    api.assert(bandNames[name] === true, '右栏对手应来自摇滚公园挑战带单位池（实际: ' + name + '）');
                    var portrait = rows[i].querySelector('.arena-opp-portrait');
                    api.assert(portrait.classList.contains('entity-portrait-art') && portrait.hasAttribute('data-portrait-source'), '怪物右栏头像应接入共享身份组件并保留 fail-soft 来源');
                }
            })
            .then(function() {
                // 换一批（右栏决策头）：堕落卡请求新的冻结计划
                var beforePreviews = host.previewMessages.length;
                document.getElementById('arena-roll-one').click();
                return api.waitFor(function() {
                    var btn = commitPrimary();
                    return btn && !btn.disabled && document.querySelectorAll('.arena-opp-row-monster').length === 5;
                }, 2000, '换一批后右栏重渲').then(function() {
                    api.assertEqual(host.previewMessages.length, beforePreviews + 1, '堕落卡换一批应请求新的 Host 冻结计划');
                    api.assertEqual(window.ArenaPanel.getState().previewOpponents.length, 5, '换一批后 previewOpponents 应为新小队');
                });
            })
            .then(function() {
                commitPrimary().click();
                return api.waitFor(function() {
                    return host.enterMessages.length > 0;
                }, 2000, 'fallen enter message sent');
            })
            .then(function() {
                var msg = host.enterMessages[host.enterMessages.length - 1];
                api.assertEqual(msg.cmd, 'enter', '提交消息应为 enter');
                api.assertEqual(msg.cardIndex, cardIdx, '入场应带所选 cardIndex');
                api.assertEqual(msg.cardId, 'fallen-摇滚公园', 'enter 应只携带权威 cardId');
                api.assert(msg.expr === undefined && msg.deposit === undefined && msg.reward === undefined,
                    '堕落 Web enter 不得携带 expr/deposit/reward');
                api.assertEqual(msg.difficulty, '', 'harness 直开 difficulty 为空串');
                // 统一身份协议：堕落入场不注入 mode/faction/pool/roster
                api.assert(msg.mode === undefined, '堕落 enter 现行不携带 mode 字段');
                api.assert(msg.faction === undefined, '堕落 enter 现行不携带 faction 字段');
                api.assert(msg.pool === undefined, '堕落 enter 现行不携带 pool 字段');
                var plan = window.ArenaPanel.getState().previewPlans[cardIdx];
                api.assertEqual(msg.calibratedRosterId, plan.calibratedRosterId, '堕落 enter 应只携带同一冻结 ID');
                api.assertEqual(msg.generation, plan.generation, '堕落 enter 应绑定同一预览世代');
                api.assert(msg.roster === undefined, '堕落 enter 不得携带客户端 roster');
                api.assert(msg.formation === undefined, '堕落模式 enter 不得携带 formation');
                // 成功回包 closePanel:true → requestClose({dismissReturnStack:true})
                return api.waitFor(function() {
                    return !Panels.getActive || Panels.getActive() !== 'arena';
                }, 2000, 'enter 成功后 panel 关闭').then(function() {
                    var closes = host.sentMessages.filter(function(m) { return m && m.cmd === 'close'; });
                    api.assert(closes.length >= 1 && closes[closes.length - 1].dismissReturnStack === true,
                        'enter 成功关闭应带 dismissReturnStack（清返回链）');
                    api.assert(!closes[closes.length - 1].returnBase, '普通入场关闭不应请求返回基地');
                });
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: fallen-partial-known ──
    // 部分已知 fixture（仅摇滚公园 sprite）→ 仅点亮 摇滚公园 + 默认解锁 僵尸/堕落城 共 3 张卡。
    function caseFallenPartialKnown(api, host) {
        // [faction, levelMin, levelMax, unitCount(可用单位数)] — 按现行派生 + 稳定排序钉死
        var EXPECTED = [
            ['僵尸', 35, 50, 34],
            ['摇滚公园', 40, 55, 18],
            ['堕落城', 45, 60, 17]
        ];
        return Promise.resolve()
            .then(function() {
                var fx = knownFixtures(api);
                host.setFixture('rich');
                host.setKnownEnemies(fx.partial());
                host.resetPreviewState();
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitModeTab(api, 'fallen');
            })
            .then(function() {
                return switchToMode(api, 'fallen');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                api.assertEqual(cards.length, EXPECTED.length, '部分已知（摇滚公园）+ 默认解锁（僵尸/堕落城）应精确出 3 张卡（无跨势力污染）');
                var expectedByFaction = {};
                for (var e = 0; e < EXPECTED.length; e++) expectedByFaction[EXPECTED[e][0]] = EXPECTED[e];
                for (var i = 0; i < cards.length; i++) {
                    var expected = expectedByFaction[cards[i].faction];
                    api.assert(!!expected, '部分已知出卡应属于固定 3 势力集合：' + cards[i].faction);
                    api.assertEqual(cards[i].levelMin, expected[1], cards[i].faction + ' 挑战带下限（按可用单位派生）');
                    api.assertEqual(cards[i].levelMax, expected[2], cards[i].faction + ' 挑战带上限（按可用单位派生）');
                    api.assertEqual(cards[i].unitCount, expected[3], cards[i].faction + ' 可用单位数');
                }
                var blocked = ['通缉犯', '大学', '军阀势力', '狂野玫瑰', '黑铁会', '斯巴达', '联合大学'];
                for (var bi = 0; bi < blocked.length; bi++) {
                    api.assert(findCardIndexByFaction(cards, blocked[bi]) < 0, blocked[bi] + ' 未击杀解锁不应出卡');
                }
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: escalation-mode-flow ──
    // 爬升 tab 渲染；卡片与堕落同源 + isEscalation 标记 + 押注经济派生；
    // detail 标题/meta；commit payload 走 mode=escalation + 势力完整单位池（不下发 roster 快照）。
    function caseEscalationModeFlow(api, host) {
        var cardIdx = -1;
        return Promise.resolve()
            .then(function() {
                var fx = knownFixtures(api);
                host.setFixture('rich');
                host.setKnownEnemies(fx.all());
                host.resetPreviewState();
                host.enterMessages = [];
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitModeTab(api, 'escalation');
            })
            .then(function() {
                // 标准模式 batch 先清零，切爬升后验证统一 Host preview
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                host.resetPreviewState();
                return switchToMode(api, 'escalation');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                return api.waitFor(function() {
                    return document.querySelector('#arena-grid .arena-card-portrait') && window.ArenaPanel.getState().previewPendingCount === 0;
                }, 3000, '爬升规则计划就绪');
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                api.assertEqual(cards.length, 14, '爬升模式应与堕落同源出 14 张卡');
                for (var i = 0; i < cards.length; i++) {
                    api.assert(cards[i].isEscalation === true, cards[i].faction + ' 爬升卡应带 isEscalation 标记');
                    api.assert(cards[i].isFallen === true, cards[i].faction + ' 爬升卡应复用堕落卡视觉（isFallen=true）');
                }
                // 通缉犯：scale=small → maxWaves 5，3 个特殊单位去重上限 count=3；waveBase=60×3×500=90000
                var wanted = cards[findCardIndexByFaction(cards, '通缉犯')];
                api.assert(!!wanted, '合法池应包含通缉犯爬升卡');
                api.assertEqual(wanted.maxWaves, 5, '通缉犯（small）波数上限应为 5');
                api.assertEqual(wanted.opponentCount, 3, '通缉犯起始波人数应受特殊单位上限钳为 3');
                api.assertEqual(wanted.deposit, 90000, '通缉犯押注派生');
                api.assertEqual(wanted.reward, 90000, '通缉犯波奖励基准');
                api.assertEqual(wanted.expr, '#0@45-60%3', '通缉犯合成 expr');

                // 摇滚公园：scale=large → maxWaves 10；waveBase=roundTo(55×5×500,100)=137500，
                // deposit=roundTo(waveBase,1000)=138000，reward=waveBase=137500
                cardIdx = findCardIndexByFaction(cards, '摇滚公园');
                api.assert(cardIdx >= 0, '应找到摇滚公园爬升卡');
                var rock = cards[cardIdx];
                api.assertEqual(rock.levelMin, 40, '摇滚公园合法池挑战带下限');
                api.assertEqual(rock.levelMax, 55, '摇滚公园合法池挑战带上限');
                api.assertEqual(rock.maxWaves, 10, '摇滚公园（large）波数上限应为 10');
                api.assertEqual(rock.deposit, 138000, '摇滚公园按合法池推导押金');
                api.assertEqual(rock.reward, 137500, '摇滚公园按合法池推导基础波奖励');
                api.assertEqual(rock.opponentCount, 5, '摇滚公园起始波人数');
                api.assertEqual(rock.expr, '#0@40-55%5', '摇滚公园合成 expr');
                // 波数档：coalition=15（wavesForScale 按手标 scale）
                api.assertEqual(cards[findCardIndexByFaction(cards, '天网')].maxWaves, 15, '天网（coalition）波数上限应为 15');
                api.assertEqual(host.previewMessages.length, cards.length, '爬升卡各应申请同一协议的冻结入场计划');
                var plan = squadForState(window.ArenaPanel.getState(), cardIdx);
                api.assertEqual(JSON.stringify(plan.opponents), '[{"escalation":true}]', '爬升计划不得伪造未生成的首波成员');
                api.assert(document.querySelector('.arena-card[data-index="' + cardIdx + '"] .arena-card-portrait').textContent.indexOf('↗') >= 0,
                    '爬升卡应以逐波标识替代伪造的首波肖像');
                clickCard(cardIdx);
                return waitCommitEnabled(api);
            })
            .then(function() {
                api.assertEqual(document.querySelectorAll('.arena-opp-row-monster').length, 0, '爬升预览不应渲染未生成的成员行');
                api.assert(document.getElementById('arena-opponents').textContent.indexOf('逐波') >= 0,
                    '爬升右栏应解释逐波生成规则');
            })
            .then(function() {
                api.assertEqual(document.getElementById('arena-detail-title').textContent, '摇滚公园 · 爬升挑战（最高 10 波）', '爬升卡右栏标题');
                // 经济上屏唯一归属 CommitBar 状态条（meta 芯片不再复述押金/奖金）
                var commitText = commitStatusText();
                api.assert(commitText.indexOf('押金 138,000') >= 0, 'CommitBar 状态条应含押注');
                api.assert(commitText.indexOf('奖金 137,500') >= 0, 'CommitBar 状态条应含波奖励基准');
                commitPrimary().click();
                return api.waitFor(function() {
                    return host.enterMessages.length > 0;
                }, 2000, 'escalation enter message sent');
            })
            .then(function() {
                var msg = host.enterMessages[host.enterMessages.length - 1];
                api.assertEqual(msg.cmd, 'enter', '提交消息应为 enter');
                api.assertEqual(msg.cardIndex, cardIdx, '入场应带所选 cardIndex');
                api.assertEqual(msg.cardId, 'esc-摇滚公园', '爬升 enter 应只携带权威 cardId');
                api.assert(msg.mode === undefined && msg.faction === undefined && msg.pool === undefined
                    && msg.baseCount === undefined && msg.baseLevelMin === undefined && msg.baseLevelMax === undefined
                    && msg.maxWaves === undefined && msg.deposit === undefined && msg.reward === undefined,
                    '爬升 pool/波数/经济必须全部由 Host 注入，Web payload 不得出现');
                api.assert(msg.roster === undefined, '爬升 Web enter 不下发 roster 快照');
                var plan = window.ArenaPanel.getState().previewPlans[cardIdx];
                api.assertEqual(msg.calibratedRosterId, plan.calibratedRosterId, '爬升入场必须带同一冻结计划 ID');
                api.assertEqual(msg.generation, plan.generation, '爬升入场必须带同一预览世代');
                api.assert(msg.formation === undefined, '爬升模式 enter 不得携带 formation');
                return api.waitFor(function() {
                    return !Panels.getActive || Panels.getActive() !== 'arena';
                }, 2000, 'enter 成功后 panel 关闭').then(function() {
                    var closes = host.sentMessages.filter(function(m) { return m && m.cmd === 'close'; });
                    api.assert(closes.length >= 1 && closes[closes.length - 1].dismissReturnStack === true,
                        'enter 成功关闭应带 dismissReturnStack');
                });
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: known-empty-standard-only ──
    // 空态：knownEnemies 全未知 → _knownEnemyCount=0：
    // 标准模式公开卡回退全 merc 走 AS2 preview、隐藏警报卡因混编情报不足进失败态；
    // 堕落/爬升因「僵尸」「堕落城」默认解锁仍可见且精确仅出此 2 张卡（零新增 AS2 preview），其他 12 势力均不出卡。
    function caseKnownEmptyStandardOnly(api, host) {
        return Promise.resolve()
            .then(function() {
                var fx = knownFixtures(api);
                host.setFixture('rich');
                host.setKnownEnemies(fx.none());
                host.resetPreviewState();
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                // 以金钱渲染为 snapshot 已落地标记
                return api.waitFor(function() {
                    var el = document.querySelector('.arena-money-value');
                    return el && el.textContent.indexOf('10,000,000') >= 0;
                }, 2000, 'snapshot applied');
            })
            .then(function() {
                api.assertEqual(window.ArenaPanel.getState().knownEnemyCount, 0, '全未知 fixture 应让 knownEnemyCount=0');
                api.assertEqual(document.querySelectorAll('.arena-mode-tab').length, 4, '存在默认解锁势力时应保留 4 个 tab');
                api.assert(!!document.querySelector('.arena-mode-tab[data-mode="standard"]'), '标准 tab 应在');
                api.assert(!!document.querySelector('.arena-mode-tab[data-mode="fallen"]'), '堕落 tab 应在（默认解锁势力可见）');
                api.assert(!!document.querySelector('.arena-mode-tab[data-mode="escalation"]'), '爬升 tab 应在（默认解锁势力可见）');
                api.assert(!!document.querySelector('.arena-mode-tab[data-mode="custom"]'), '定制赛 tab 应在');
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var state = window.ArenaPanel.getState();
                api.assertEqual(cards.length, 12, '标准模式仍应出 10 公开 + 2 隐藏卡');
                var hiddenIndices = [];
                for (var i = 0; i < cards.length; i++) {
                    if (cards[i].isHiddenChallenge) { hiddenIndices.push(i); continue; }
                    api.assertEqual(state.cardKind[i], 'merc', '全未知时公开卡 ' + i + ' 应显示 Host native fallback');
                }
                api.assertEqual(host.previewMessages.length, 12, '全未知时全部 12 张卡仍通过 Host 申请计划');
                // 隐藏警报卡：Host 拒绝合法候选为空，Web 显示可操作诊断
                api.assertEqual(state.previewErrorCount, 2, '两张隐藏卡应进 preview 失败态');
                for (var h = 0; h < hiddenIndices.length; h++) {
                    var sum = document.getElementById('arena-opp-summary-' + hiddenIndices[h]);
                    api.assert(sum.textContent.indexOf('当前没有已解锁的可用阵容') >= 0, '隐藏卡 ' + hiddenIndices[h] + ' 应显示合法候选为空的可操作诊断');
                }
            })
            .then(function() {
                // 选中失败隐藏卡 → CommitBar 禁用并给出 error 原因
                var firstHidden = window.ArenaPanel.getCards().findIndex(function(card) { return card.isHiddenChallenge; });
                clickCard(firstHidden);
                return waitCommitDisabled(api, '当前没有已解锁的可用阵容');
            })
            .then(function() {
                // 标准公开卡在富裕状态下选中 → CommitBar 可用
                clickCard(0);
                return waitCommitEnabled(api);
            })
            .then(function() {
                return switchToMode(api, 'fallen');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var fallenCards = window.ArenaPanel.getCards();
                api.assertEqual(fallenCards.length, 2, '全未知时堕落模式仅应出默认解锁的僵尸与堕落城 2 张卡');
                api.assertEqual(
                    fallenCards.map(function(c) { return c.faction; }).sort().join(','),
                    '僵尸,堕落城',
                    '堕落模式默认解锁应精确为僵尸与堕落城'
                );
                api.assertEqual(host.previewMessages.length, 14, '默认解锁的两张堕落卡各应新增一次 Host preview');
                clickCard(0);
                return waitCommitEnabled(api);
            })
            .then(function() {
                return switchToMode(api, 'escalation');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var escCards = window.ArenaPanel.getCards();
                api.assertEqual(escCards.length, 2, '全未知时爬升模式同样仅应出僵尸与堕落城 2 张卡');
                api.assertEqual(
                    escCards.map(function(c) { return c.faction; }).sort().join(','),
                    '僵尸,堕落城',
                    '爬升模式默认解锁应精确为僵尸与堕落城'
                );
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: enter-fail-toast ──
    // 失败态：mock 桥注入 enter success:false → toast 展示错误文本、panel 保持打开、busy 解除 CommitBar 恢复。
    function caseEnterFailToast(api, host) {
        var errText = '余额校验失败（mock注入）';
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.resetPreviewState();
                host.enterMessages = [];
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                clickCard(0);
                return waitCommitEnabled(api);
            })
            .then(function() {
                host.nextEnterError = errText;
                commitPrimary().click();
                return api.waitFor(function() {
                    var banner = document.getElementById('panel-feedback-banner');
                    return banner && !banner.hidden && banner.classList.contains('is-visible');
                }, 2000, 'enter 失败后共享 L1 反馈浮条可见');
            })
            .then(function() {
                api.assert(!document.getElementById('arena-toast'), '旧平行 #arena-toast 节点应已移除');
                var banner = document.getElementById('panel-feedback-banner');
                var textEl = banner && banner.querySelector('.panel-feedback-text');
                api.assertEqual(textEl ? textEl.textContent : '', errText, '反馈浮条应展示 AS2 回包的 error 文本');
                api.assertEqual(banner.getAttribute('data-severity'), 'error', 'enter 失败浮条级别应为 error');
                api.assert(Panels.getActive && Panels.getActive() === 'arena', 'enter 失败不应关闭 panel');
                var closes = host.sentMessages.filter(function(m) { return m && m.cmd === 'close'; });
                api.assertEqual(closes.length, 0, 'enter 失败不应发送 close');
                api.assert(commitPrimary().disabled, '已失效计划不可再次提交');
                api.assert(!window.ArenaPanel.getState().previewPlans[0], '失败不得保留旧计划');
                api.assertEqual(host.enterMessages.length, 1, '失败不得自动重发');
                document.getElementById('arena-roll-one').click();
                return waitCommitEnabled(api);
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: keyboard-baseline ──
    // 键盘基线（P2 维度）：
    //   ① 可点控件全部是原生 <button type="button">（Enter/Space 激活由浏览器默认语义保证）；
    //   ② 无正 tabindex（不破坏自然 Tab 顺序）；关键控件 focus() 可达 = Tab 可停；
    //      目录卡 = div[role=option][tabindex=0]（列表语义，方向键移动选择，提交见 keyboard-commit）；
    //   ③ Web 层不消费 Escape：关闭语义归宿主 panel_esc 通道（已由 esc-close 用例覆盖）；
    //   ④ 合成 keydown 走面板自管 handler：未选中卡 Enter 只选中（本地意图零写入），
    //      已选中卡 Enter/Space 提交 = keyboard-commit 用例覆盖。
    function caseKeyboardBaseline(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                host.resetPreviewState();
                host.enterMessages = [];
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var panel = document.querySelector('.arena-panel');
                api.assert(!!panel, 'arena-panel 应存在');
                var selectors = ['.arena-mode-tab', '#arena-roll-one', '#arena-reroll-all',
                    '.workbench-close-btn', '.workbench-help-btn', '.arena-decision .workbench-commit-primary',
                    '.item-grid-mode-option'];
                for (var s = 0; s < selectors.length; s++) {
                    var nodes = panel.querySelectorAll(selectors[s]);
                    api.assert(nodes.length > 0, selectors[s] + ' 应存在');
                    for (var n = 0; n < nodes.length; n++) {
                        api.assertEqual(nodes[n].tagName, 'BUTTON', selectors[s] + ' 应为原生 button');
                        api.assertEqual(nodes[n].type, 'button', selectors[s] + ' 应为 type=button（Enter 不触发表单提交）');
                    }
                }
                var tabindexed = panel.querySelectorAll('[tabindex]');
                for (var t = 0; t < tabindexed.length; t++) {
                    api.assert(parseInt(tabindexed[t].getAttribute('tabindex'), 10) <= 0,
                        '不应使用正 tabindex 破坏自然 Tab 顺序（' + tabindexed[t].className + '）');
                }
                // 目录卡列表语义：role=option + tabindex=0 + aria-selected
                var card0 = document.querySelector('#arena-grid .arena-card[data-index="0"]');
                api.assertEqual(card0.getAttribute('role'), 'option', '目录卡应为 role=option');
                api.assertEqual(card0.getAttribute('tabindex'), '0', '目录卡应 tabindex=0（Tab 可停）');
                api.assertEqual(card0.getAttribute('aria-selected'), 'true', '首张合约应默认自动选中');
                var card1 = document.querySelector('#arena-grid .arena-card[data-index="1"]');
                api.assertEqual(card1.getAttribute('aria-selected'), 'false', '未选中卡 aria-selected=false');
                card0.focus();
                api.assert(document.activeElement === card0, '目录卡应可 focus（Tab 可停）');
                var firstTab = document.querySelector('.arena-mode-tab[data-mode="standard"]');
                firstTab.focus();
                api.assert(document.activeElement === firstTab, '模式 tab 应可 focus（Tab 可停）');
            })
            .then(function() {
                // Esc：Web 层无 keydown Escape 处理 → panel 保持打开（宿主下发 panel_esc 才关闭）
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                api.assert(Panels.getActive && Panels.getActive() === 'arena', 'Web 层 Escape keydown 不应关闭 panel（Esc 归宿主 panel_esc 通道）');
                // 未选中卡上的合成 Enter：只选中（本地意图），不发 enter
                var before = host.enterMessages.length;
                var card1 = document.querySelector('#arena-grid .arena-card[data-index="1"]');
                card1.focus();
                card1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
                api.assertEqual(host.enterMessages.length, before, '未选中卡 Enter 只选中、不应触发挑战');
                api.assertEqual(window.ArenaPanel.getState().selectedCardIdx, 1, '未选中卡 Enter 应完成选中');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: overflow-1024 ──
    // 1024×576 逻辑画布（QA 模式 viewport-shell=100vw×100vh，PanelScale 等比缩放不影响布局单位）：
    // 标准/堕落 grid、detail 均不应出现横向溢出。若现行实现存在溢出，按现状断言并注释登记为债。
    function caseOverflow1024(api, host) {
        return Promise.resolve()
            .then(function() {
                var fx = knownFixtures(api);
                host.setFixture('rich');
                host.setKnownEnemies(fx.all());
                host.resetPreviewState();
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                assertNoHorizontalOverflow(api, '.arena-panel', '标准模式面板画布');
                assertNoHorizontalOverflow(api, '.arena-panel .workbench-header', '壳 header（tabs/密度/帮助/关闭）');
                assertNoHorizontalOverflow(api, '#arena-grid-view', '标准模式浏览面');
                assertNoHorizontalOverflow(api, '#arena-grid', '标准模式卡片网格');

                var stdTabs = document.querySelectorAll('.arena-mode-tab');
                var stdLefts = [];
                for (var t = 0; t < stdTabs.length; t++) stdLefts.push(stdTabs[t].getBoundingClientRect().left);
                return switchToMode(api, 'custom').then(function() {
                    return api.waitFor(function() {
                        return !!document.querySelector('.arena-card-custom')
                            && !!document.querySelector('.arena-panel .item-grid-mode-toggle[data-arena-density-inactive="1"]');
                    }, 2000, '定制赛密度切换占位隐身');
                }).then(function() {
                    var toggle = document.querySelector('.arena-panel .item-grid-mode-toggle');
                    api.assert(!!toggle && !toggle.hidden, '定制赛密度切换应保留在流中占位而非 [hidden] 折叠');
                    api.assertEqual(toggle.getAttribute('aria-hidden'), 'true', '定制赛密度切换应对无障碍树隐藏');
                    api.assertEqual(getComputedStyle(toggle).visibility, 'hidden', '定制赛密度切换应视觉不可见');
                    var densityBtns = toggle.querySelectorAll('button');
                    for (var b = 0; b < densityBtns.length; b++) {
                        api.assert(densityBtns[b].disabled === true && densityBtns[b].tabIndex === -1,
                            '定制赛不可见密度按钮应禁用并移出 Tab 序');
                    }
                    var customTabs = document.querySelectorAll('.arena-mode-tab');
                    api.assertEqual(customTabs.length, stdLefts.length, '定制赛顶栏模式标签总数不变');
                    for (var t = 0; t < customTabs.length; t++) {
                        api.assert(Math.abs(customTabs[t].getBoundingClientRect().left - stdLefts[t]) <= 0.5,
                            '定制赛下标签 ' + t + ' 横向位置应与标准模式对齐（防右移误触）');
                    }
                    return switchToMode(api, 'fallen').then(function() {
                        var fallenToggle = document.querySelector('.arena-panel .item-grid-mode-toggle');
                        api.assertEqual(fallenToggle.getAttribute('data-arena-density-inactive'), '0', '切回堕落模式应恢复密度切换可用状态');
                        api.assertEqual(fallenToggle.getAttribute('aria-hidden'), 'false', '堕落模式密度切换应对无障碍树可见');
                        api.assertEqual(getComputedStyle(fallenToggle).visibility, 'visible', '堕落模式密度切换应恢复可见');
                        var fallenBtns = fallenToggle.querySelectorAll('button');
                        for (var b = 0; b < fallenBtns.length; b++) {
                            api.assert(fallenBtns[b].disabled === false && fallenBtns[b].tabIndex === 0,
                                '堕落模式密度按钮应恢复可点击与 Tab 序');
                        }
                        var fallenTabs = document.querySelectorAll('.arena-mode-tab');
                        for (var t = 0; t < fallenTabs.length; t++) {
                            api.assert(Math.abs(fallenTabs[t].getBoundingClientRect().left - stdLefts[t]) <= 0.5,
                                '堕落模式下标签 ' + t + ' 横向位置应保持对齐');
                        }
                    });
                });
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                // 14 张堕落卡 → arena-grid-scroll 纵向滚动布局
                api.assert(document.getElementById('arena-grid').classList.contains('arena-grid-scroll'), '14 张卡应切纵向滚动布局');
                assertNoHorizontalOverflow(api, '#arena-grid', '堕落模式卡片网格（14 卡滚动态）');
                var cards = window.ArenaPanel.getCards();
                var idx = findCardIndexByFaction(cards, '摇滚公园');
                clickCard(idx);
                return api.waitFor(function() {
                    return document.querySelectorAll('.arena-opp-row-monster').length === 5;
                }, 2000, '摇滚公园右栏 preview 渲染');
            })
            .then(function() {
                assertNoHorizontalOverflow(api, '.arena-decision', '右栏决策面');
                assertNoHorizontalOverflow(api, '#arena-opponents', '右栏对手列表');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: long-text-clipping ──
    // 长中文文案：按现行 CSS 契约（nowrap + ellipsis + hidden）裁剪，视觉不失控外溢。
    // 取现行实现里的最长文案组合：爬升 detail 标题（势力名 · 爬升挑战（无限波 · 奖池押注））、
    // meta 芯片行、势力 rank（.arena-card-rank-faction）、grid 摘要（实体×N · 长单位名）。
    function caseLongTextClipping(api, host) {
        return Promise.resolve()
            .then(function() {
                var fx = knownFixtures(api);
                host.setFixture('rich');
                host.setKnownEnemies(fx.all());
                host.resetPreviewState();
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitModeTab(api, 'escalation');
            })
            .then(function() {
                return switchToMode(api, 'escalation');
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var cards = window.ArenaPanel.getCards();
                var idx = findCardIndexByFaction(cards, '军阀势力');
                api.assert(idx >= 0, '应找到军阀势力爬升卡');
                clickCard(idx);
                return api.waitFor(function() {
                    var briefing = document.querySelector('#arena-opponents .arena-hidden-briefing');
                    return briefing && briefing.textContent.indexOf('逐波迎战') >= 0
                        && briefing.textContent.indexOf('×' + cards[idx].opponentCount) >= 0
                        && !document.querySelector('#arena-opponents .arena-opp-row-monster');
                }, 2000, '军阀势力右栏 preview 渲染');
            })
            .then(function() {
                var title = document.getElementById('arena-detail-title');
                api.assertEqual(title.textContent, '军阀势力 · 爬升挑战（最高 15 波）', '最长右栏标题文本');
                var ts = getComputedStyle(title);
                api.assertEqual(ts.whiteSpace, 'nowrap', '标题应按单行裁剪');
                api.assertEqual(ts.textOverflow, 'ellipsis', '标题应以省略号裁剪');
                api.assert(ts.overflow === 'hidden' || ts.overflowX === 'hidden', '标题应隐藏外溢内容');
                var titleBlock = document.querySelector('.arena-detail-title-block');
                api.assert(title.getBoundingClientRect().right <= titleBlock.getBoundingClientRect().right + 1,
                    '标题视觉边界不应越出标题块');
                var meta = document.getElementById('arena-detail-meta');
                api.assert(meta.scrollWidth <= meta.clientWidth + 1, 'meta 芯片行不应横向撑破');
                var chips = meta.querySelectorAll('.arena-meta-chip');
                for (var i = 0; i < chips.length; i++) {
                    api.assert(chips[i].getBoundingClientRect().right <= meta.getBoundingClientRect().right + 1,
                        'meta 芯片 ' + i + ' 不应越出 meta 行（' + chips[i].textContent + '）');
                }
                // P2：无「返回」——选中即预览；改选他卡验证右栏随之切换即可（目录始终可见）
                var nextIdx = findCardIndexByFaction(window.ArenaPanel.getCards(), '摇滚公园');
                clickCard(nextIdx);
                return api.waitFor(function() {
                    return document.getElementById('arena-detail-title').textContent.indexOf('摇滚公园') === 0;
                }, 2000, '改选后右栏标题切换');
            })
            .then(function() {
                var cardEls = document.querySelectorAll('#arena-grid .arena-card');
                api.assertEqual(cardEls.length, 14, '爬升 grid 应渲染 14 张卡');
                for (var i = 0; i < cardEls.length; i++) {
                    var cardRect = cardEls[i].getBoundingClientRect();
                    var rank = cardEls[i].querySelector('.arena-card-rank-faction');
                    api.assert(!!rank, '爬升卡 ' + i + ' 应有势力 rank');
                    api.assert(rank.getBoundingClientRect().right <= cardRect.right + 1,
                        '势力 rank 不应越出卡片（' + rank.textContent + '）');
                    var sum = document.getElementById('arena-opp-summary-' + i);
                    api.assert(!!sum, '爬升卡 ' + i + ' 应有摘要');
                    var ss = getComputedStyle(sum);
                    api.assertEqual(ss.textOverflow, 'ellipsis', '摘要应以省略号裁剪');
                    api.assert(sum.getBoundingClientRect().right <= cardRect.right + 1,
                        '摘要不应越出卡片（' + sum.textContent + '）');
                }
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    // ── case: standard-formation-stage ──
    function caseStandardFormationStage(api, host) {
        return Promise.resolve()
            .then(function() {
                host.setFixture('rich');
                if (host.setKnownEnemies && window.ArenaQaKnownFixtures) {
                    host.setKnownEnemies(window.ArenaQaKnownFixtures.all());
                }
                host.resetPreviewState();
                host.open();
                return waitPanelActive(api);
            })
            .then(function() {
                return waitBatchPreviewReady(api);
            })
            .then(function() {
                var state = window.ArenaPanel.getState();
                api.assertEqual(state.activeMode, 'standard', '初始应为标准模式');
                api.assertEqual(state.detailTab, 'formation', '标准模式右栏默认应为团队站位分页');
                var tabsEl = document.getElementById('arena-detail-tabs');
                var stageEl = document.getElementById('arena-formation-stage');
                var oppsEl = document.getElementById('arena-opponents');
                api.assert(tabsEl && !tabsEl.hidden, '标准模式下分页栏应可见');
                api.assert(stageEl && !stageEl.hidden, '默认团队站位舞台应可见');
                api.assert(oppsEl && oppsEl.hidden, '默认团队站位下阵容详情应隐藏');

                // 1. 佣兵公开卡：全身纸娃娃渲染 + 影子 + 点击跳详情高亮
                var cards = window.ArenaPanel.getCards();
                var mercIdx = findPublicCardIndexByRole(cards, 'merc', 1);
                api.assert(mercIdx >= 0, '应能找到佣兵公开卡');
                clickCard(mercIdx);
                return api.waitFor(function() {
                    var units = document.querySelectorAll('#arena-formation-stage .arena-stage-unit');
                    var ready = document.querySelector('#arena-formation-stage .arena-stage-figure[data-merc-portrait-source="dressup"]');
                    return units.length === cards[mercIdx].opponentCount && !!ready;
                }, 7000, '标准佣兵卡在灰色舞台完成全身纸娃娃渲染');
            })
            .then(function() {
                assertNoHorizontalOverflow(api, '#arena-formation-stage', '团队站位舞台（佣兵卡）');
                var units = document.querySelectorAll('#arena-formation-stage .arena-stage-unit');
                var maxUnitZ = -Infinity;
                for (var u = 0; u < units.length; u++) {
                    api.assert(!!units[u].querySelector('.arena-stage-shadow'), '每位舞台成员应带地面影子');
                    var unitZ = Number(getComputedStyle(units[u]).zIndex);
                    if (isFinite(unitZ) && unitZ > maxUnitZ) maxUnitZ = unitZ;
                }
                var nameplatesLayer = document.querySelector('#arena-formation-stage .arena-stage-nameplates');
                api.assert(!!nameplatesLayer, '应存在独立铭牌顶层容器 .arena-stage-nameplates');
                var layerStyle = getComputedStyle(nameplatesLayer);
                api.assertEqual(layerStyle.pointerEvents, 'none', '铭牌层应忽略指针事件以免遮挡单位点击');
                api.assert(Number(layerStyle.zIndex) > maxUnitZ,
                    '铭牌层 z-index (' + layerStyle.zIndex + ') 必须严格高于所有单位最大 z-index (' + maxUnitZ + ')');
                var plates = nameplatesLayer.querySelectorAll('.arena-stage-nameplate');
                api.assertEqual(plates.length, units.length, '铭牌数量应与舞台单位数量一致');
                api.assertEqual(document.querySelectorAll('#arena-formation-stage .arena-stage-unit .arena-stage-nameplate').length, 0,
                    '铭牌不得再嵌套于 .arena-stage-unit 内部');
                var firstIdx = units[0].getAttribute('data-opp-index');
                var firstPlate = nameplatesLayer.querySelector('.arena-stage-nameplate[data-opp-index="' + firstIdx + '"]');
                api.assert(!!firstPlate, '首个单位应有对应 data-opp-index 的铭牌');
                units[0].dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
                api.assert(firstPlate.classList.contains('is-active'), '单位 mouseenter 后对应铭牌应获得 is-active');
                return api.waitFor(function() {
                    var tooltip = document.querySelector('#panel-tooltip .arena-stage-tt');
                    return tooltip && getComputedStyle(document.getElementById('panel-tooltip')).display !== 'none';
                }, 2000, '标准单位提示已显示').then(function() {
                    var tooltip = document.getElementById('panel-tooltip');
                    var outerStyle = getComputedStyle(tooltip);
                    api.assertEqual(outerStyle.borderTopWidth, '0px', '单位提示外层不得再画第二道边框');
                    api.assertEqual(outerStyle.backgroundColor, 'rgba(0, 0, 0, 0)', '单位提示外层应透明');
                    api.assertEqual(outerStyle.paddingTop, '0px', '单位提示外层不得再留内边距');
                    var descStyle = getComputedStyle(tooltip.querySelector('.arena-stage-tt .kshop-tt-desc'));
                    api.assert(parseFloat(descStyle.borderTopWidth) > 0, '单位提示只保留内容面板这一道边框');
                    units[0].dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
                    api.assert(!firstPlate.classList.contains('is-active'), '单位 mouseleave 后对应铭牌应移除 is-active');
                    var readyImg = document.querySelector('#arena-formation-stage .arena-stage-figure[data-merc-portrait-source="dressup"] img');
                    api.assert(readyImg && readyImg.naturalHeight >= 350,
                        '佣兵全身静帧应使用高清超采样尺寸（naturalHeight >= 350，实际 ' + (readyImg && readyImg.naturalHeight) + '）');
                });
                // 点击第一个单位跳转详情并高亮对应行
                var targetIdx = Number(units[0].getAttribute('data-opp-index'));
                units[0].click();
                return api.waitFor(function() {
                    var s = window.ArenaPanel.getState();
                    var oppsEl = document.getElementById('arena-opponents');
                    var focusRow = oppsEl && oppsEl.querySelector('.arena-opp-row[data-opp-index="' + targetIdx + '"].arena-opp-row-focus');
                    return s.detailTab === 'details' && oppsEl && !oppsEl.hidden && !!focusRow;
                }, 2000, '点击舞台单位应切到阵容详情并高亮对应行');
            })
            .then(function() {
                // 切回团队站位并选中怪物组卡：挂载离线全身静帧（enemy-fullbody）
                var fmtTab = document.getElementById('arena-tab-formation');
                api.assert(!!fmtTab, '应存在团队站位页签按钮');
                fmtTab.click();
                var cards = window.ArenaPanel.getCards();
                var monsterIdx = findPublicCardIndexByRole(cards, 'monster', 1);
                api.assert(monsterIdx >= 0, '应能找到怪物组公开卡');
                clickCard(monsterIdx);
                return api.waitFor(function() {
                    return !!document.querySelector('#arena-formation-stage .arena-stage-figure[data-fullbody-source="enemy-fullbody"]');
                }, 5000, '怪物组卡舞台应复用离线全身静帧（enemy-fullbody）');
            })
            .then(function() {
                return window.EnemyFullBody.loadManifest();
            })
            .then(function() {
                var stage4Layout = window.ArenaFormationStage.computeFormationSlots([
                    { name: '兽化僵尸', level: 20, height: 175, isMonster: true, spritename: '敌人-兽化僵尸1' },
                    { name: '兽化僵尸', level: 20, height: 175, isMonster: true, spritename: '敌人-兽化僵尸1' },
                    { name: '巨型僵尸', level: 20, height: 185, isMonster: true, spritename: '敌人-boss大僵尸' }
                ]);
                api.assertEqual(stage4Layout.slots.length, 3, 'Stage 4 布局应有 3 个槽位');
                var beastSlots = stage4Layout.slots.filter(function(s) { return s.oppIndex !== 2; });
                var bossSlot = stage4Layout.slots.find(function(s) { return s.oppIndex === 2; });
                api.assert(beastSlots.length === 2 && !!bossSlot, 'Stage 4 应包含 2 只兽化僵尸与 1 只巨型僵尸');
                api.assert(bossSlot.targetHeight > beastSlots[0].targetHeight * 1.45,
                    '巨型僵尸渲染高度 (' + bossSlot.targetHeight + ') 必须显著高于前排兽化僵尸 (' + beastSlots[0].targetHeight + ')');
            })
            .then(function() {
                var syntheticOpps = [];
                for (var si = 0; si < 15; si++) {
                    syntheticOpps.push({ name: '测试兵种' + si, level: 20, isMonster: true, spritename: '僵尸' });
                }
                var cappedPayload = window.ArenaFormationStage.buildEnterFormationPayload(syntheticOpps);
                api.assert(Array.isArray(cappedPayload) && cappedPayload.length === 12,
                    'buildEnterFormationPayload 应对超过 12 名的编制截断为 12 个首发站位');
                for (var pi = 0; pi < cappedPayload.length; pi++) {
                    api.assertEqual(cappedPayload[pi].oppIndex, pi, 'buildEnterFormationPayload 应按 oppIndex 升序输出 0..11');
                    api.assert(typeof cappedPayload[pi].nx === 'number' && isFinite(cappedPayload[pi].nx)
                        && cappedPayload[pi].nx >= 0 && cappedPayload[pi].nx <= 1, 'capped nx 应在 [0,1]');
                    api.assert(typeof cappedPayload[pi].ny === 'number' && isFinite(cappedPayload[pi].ny)
                        && cappedPayload[pi].ny >= 0 && cappedPayload[pi].ny <= 1, 'capped ny 应在 [0,1]');
                }
            })
            .then(function() {
                // 选中隐藏警报卡：显示机密剪影与保密文案，不泄露具体敌人名
                var cards = window.ArenaPanel.getCards();
                var hiddenIdx = -1;
                for (var i = 0; i < cards.length; i++) {
                    if (cards[i].isHiddenChallenge) { hiddenIdx = i; break; }
                }
                api.assert(hiddenIdx >= 0, '应能找到隐藏警报卡');
                clickCard(hiddenIdx);
                return api.waitFor(function() {
                    var seal = document.querySelector('#arena-formation-stage .arena-stage-classified-seal');
                    return seal && document.querySelectorAll('#arena-formation-stage .arena-stage-classified-silhouette').length === 3;
                }, 2000, '隐藏警报卡团队站位应呈现机密剪影与保密印章');
            })
            .then(function() {
                var stageText = document.getElementById('arena-formation-stage').textContent || '';
                api.assert(stageText.indexOf('保密') >= 0, '机密舞台应明示配置保密');
                var hiddenState = window.ArenaPanel.getState();
                assertHiddenProjection(api, hiddenState, hiddenState.selectedCardIdx, '机密舞台');
                // 切到堕落模式与爬升模式：分页栏与舞台必须隐藏，直接显示详情列表
                return switchToMode(api, 'fallen');
            })
            .then(function() {
                var tabsEl = document.getElementById('arena-detail-tabs');
                var stageEl = document.getElementById('arena-formation-stage');
                var oppsEl = document.getElementById('arena-opponents');
                api.assert(tabsEl && tabsEl.hidden, '堕落模式下分页栏应隐藏');
                api.assert(stageEl && stageEl.hidden, '堕落模式下团队站位舞台应隐藏');
                api.assert(oppsEl && !oppsEl.hidden, '堕落模式下应直接展示阵容详情');
                return switchToMode(api, 'escalation');
            })
            .then(function() {
                var tabsEl = document.getElementById('arena-detail-tabs');
                var stageEl = document.getElementById('arena-formation-stage');
                var oppsEl = document.getElementById('arena-opponents');
                api.assert(tabsEl && tabsEl.hidden, '爬升模式下分页栏应隐藏');
                api.assert(stageEl && stageEl.hidden, '爬升模式下团队站位舞台应隐藏');
                api.assert(oppsEl && !oppsEl.hidden, '爬升模式下应直接展示阵容详情');
            })
            .then(function() { return { pass: true }; })
            .catch(function(e) { return { pass: false, detail: String(e.message || e) }; });
    }

    return {
        runSuite: runSuite
    };
})();
