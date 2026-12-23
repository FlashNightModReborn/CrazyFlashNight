using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using CF7Launcher.Bus;
using CF7Launcher.Fonts;
using CF7Launcher.Guardian;
using CF7Launcher.Guardian.Hud;
using CF7Launcher.Guardian.Hud.Loot;
using CF7Launcher.Guardian.Hud.PlayerInfo;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class StageHubWidgetTests : IDisposable
    {
        public StageHubWidgetTests()
        {
            HudZoneLayout.ResetForTests();
            PlayerHudMotionSettings.Configure("full");
        }

        public void Dispose()
        {
            PlayerHudMotionSettings.Configure("full");
            HudZoneLayout.ResetForTests();
        }

        // ---- 1. W v1/v2 协议解析与按需显示模型 ----

        [Fact]
        public void WaveV2Parsing_DistinguishesDemandShortWaveAndNegativeFinishReq()
        {
            // 单波无计时普通关：HasCombatDisplayDemand == false（按需隐藏）
            Assert.True(StageWaveSnapshot.TryParseV2("2|1|1|0|0|0|12|12|single|0|0", out bool clear, out var single));
            Assert.False(clear);
            Assert.NotNull(single);
            Assert.False(single.HasCombatDisplayDemand);
            Assert.Equal(12, single.RemainingToKill);

            // 多波歼灭（2/4 波，要求剩余 <= 2 过波，初始 14 残敌 8）
            Assert.True(StageWaveSnapshot.TryParseV2("2|2|4|0|0|2|14|8|wave|2|3", out _, out var wave));
            Assert.True(wave.HasCombatDisplayDemand);
            Assert.True(wave.HasReliableRemainingToKill);
            Assert.Equal(6, wave.RemainingToKill); // 8 - 2
            Assert.Equal(2, wave.SubStageIndex);
            Assert.Equal(3, wave.SubStageCount);

            // 阿蒙 Lv16 6s 短波 + FinishRequirement=-1（纯坚持计时，不得算残敌差值，阈值收敛到 3s）
            Assert.True(StageWaveSnapshot.TryParseV2("2|2|5|6|4|-1|8|8|hold|0|0", out _, out var shortHold));
            Assert.True(shortHold.HasCombatDisplayDemand);
            Assert.True(shortHold.IsPureTimedOrEventWave);
            Assert.False(shortHold.HasReliableRemainingToKill);
            Assert.Equal(3, StageWaveSnapshot.AdvanceAmberThresholdSeconds(shortHold.DurationSeconds));

            // 长波 60s 阈值保持 10s
            Assert.True(StageWaveSnapshot.TryParseV2("2|1|3|60|12|0|20|9|timed|0|0", out _, out var longTimed));
            Assert.Equal(10, StageWaveSnapshot.AdvanceAmberThresholdSeconds(longTimed.DurationSeconds));

            // v1 兼容解析 + 隐藏
            Assert.True(StageWaveSnapshot.TryParseV1("隐藏", out bool v1Clear, out var v1Null));
            Assert.True(v1Clear);
            Assert.Null(v1Null);
            Assert.True(StageWaveSnapshot.TryParseV1("3|5|01:23|计时|7", out v1Clear, out var v1Timed));
            Assert.False(v1Clear);
            Assert.True(v1Timed.HasTimer);
            Assert.Equal(83, v1Timed.RemainingSeconds);
            Assert.Equal(7, v1Timed.EnemyCount);

            // 畸形报文拒绝
            Assert.False(StageWaveSnapshot.TryParseV2("2|0|5|10|5|0|1|1|timed|0|0", out _, out _));
            Assert.False(StageWaveSnapshot.TryParseV2("2|1|5|10|5|0|1|1|bogus|0|0", out _, out _));
        }

        [Fact]
        public void ObjectiveStore_SubRowAppearsOnDemandForTimersAndSecondaryObjectives()
        {
            var store = new StageObjectiveStore();
            Assert.False(store.ShouldShowCombatBar);

            Assert.True(StageWaveSnapshot.TryParseV2("2|1|1|0|0|0|5|5|single|0|0", out _, out var single));
            store.ApplyWave(single);
            Assert.False(store.ShouldShowCombatBar);
            Assert.False(store.HasSubRow);

            // 加入失败计时池 → 立刻产生展示需求与副行，并按剩余秒数升序排序
            store.UpsertTimerPool("b", 45, "撤离限制");
            store.UpsertTimerPool("a", 9, "核心熔毁");
            Assert.True(store.ShouldShowCombatBar);
            Assert.True(store.HasSubRow);
            Assert.True(store.HasCriticalFailTimer);
            var ordered = store.GetOrderedTimers();
            Assert.Equal("a", ordered[0].Id);
            Assert.Equal("b", ordered[1].Id);

            // 清空计时池后，如仅有次要目标（如占点/装置），仍保留展示需求与副行
            store.ClearAllTimerPools();
            Assert.False(store.ShouldShowCombatBar);
            store.UpsertSecondaryObjective("cap1", "占领信号塔", "65%", StageSecondaryObjectiveKind.Objective);
            Assert.True(store.ShouldShowCombatBar);
            Assert.True(store.HasSubRow);
        }

        // ---- 2. XmlSocketServer W/T 路由到 IStageObjectiveSink 且不污染 Notch ----

        [Fact]
        public void XmlSocketServer_RoutesWaveAndTimerPoolsToStageObjectiveSinkWithoutPollutingNotch()
        {
            var notch = new RecordingNotchSink();
            var objective = new RecordingObjectiveSink();
            var server = new XmlSocketServer(new MessageRouter());
            server.SetNotchHandler(notch);
            server.SetStageObjectiveHandler(objective);

            Assert.True(server.HandleStageWaveFastLane("1|3|00:15|计时|4"));
            Assert.True(server.HandleStageWaveFastLane("2|3|00:10|计时|7"));
            Assert.Equal(2, objective.LastWave.Wave);
            Assert.Equal(7, objective.LastWave.EnemyCount);
            Assert.False(objective.LastWave.IsV2);
            Assert.True(server.HandleStageWaveFastLane("2|3||波次"));
            Assert.True(server.HandleStageWaveFastLane("2|2|3|15|11|0|9|7|timed|0|0"));
            Assert.True(objective.LastWave.IsV2);
            Assert.Equal(11, objective.LastWave.RemainingSeconds);
            Assert.False(server.HandleStageWaveFastLane("2|4|3|15|11|0|9|7|timed|0|0"));
            Assert.False(server.HandleStageWaveFastLane("2|2|3|15|16|0|9|7|timed|0|0"));
            Assert.False(server.HandleStageWaveFastLane("2|2|3|15|11|0|9|7|wave|0|0"));
            Assert.False(server.HandleStageWaveFastLane("2|2|3|15|11|0|9|7|timed|3|1"));
            Assert.Equal(11, objective.LastWave.RemainingSeconds);
            Assert.True(server.HandleStageWaveFastLane("@|relay_guard"));
            Assert.Equal(StageSecondaryObjectiveKind.Protect, objective.Objective.Kind);
            Assert.False(server.HandleStageWaveFastLane("@|relay_guard|extra"));
            Assert.True(server.HandleStageWaveFastLane("@|none"));
            Assert.Null(objective.Objective);
            Assert.True(server.HandleStageWaveFastLane("隐藏"));
            Assert.Null(objective.LastWave);

            Assert.True(server.HandleStageTimerFastLane("T+|bomb|12|核心稳定"));
            Assert.Single(objective.Timers);
            Assert.Equal("bomb", objective.Timers[0].Id);
            Assert.Equal(12, objective.Timers[0].Remaining);
            Assert.Empty(notch.StatusCalls);

            Assert.True(server.HandleStageTimerFastLane("T-|bomb"));
            Assert.Empty(objective.Timers);

            Assert.True(server.HandleStageTimerFastLane("T+|a|30|找到A兵团士兵"));
            Assert.True(server.HandleStageTimerFastLane("T!"));
            Assert.Empty(objective.Timers);
            Assert.Empty(notch.StatusCalls);
        }

        // ---- 3. 关卡中枢正交状态机、按需隐藏与 R9 冻结 ----

        [Fact]
        public void StageHub_OnDemandVisibilityAndOrthogonalVictoryDeadReviveAndSettlementSuppression() => Sta(() =>
        {
            RuntimeFontCatalog.Configure(Root());
            using var form = new Form { ClientSize = new Size(1024, 576), AutoScaleMode = AutoScaleMode.None };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            form.Controls.Add(anchor); _ = anchor.Handle;

            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            Assert.False(hub.Visible);

            // 单波不计时普通关：保持隐藏零占位
            Assert.True(StageWaveSnapshot.TryParseV2("2|1|1|0|0|0|10|10|single|0|0", out _, out var single));
            hub.ApplyWaveUpdate(single);
            Assert.False(hub.Visible);
            Assert.Equal(0f, HudZoneLayout.StageHubBottom);

            // 多波关卡：22px 主条显示，全穿透
            Assert.True(StageWaveSnapshot.TryParseV2("2|2|4|0|0|0|15|9|wave|0|0", out _, out var wave2));
            hub.ApplyWaveUpdate(wave2);
            Assert.True(hub.Visible);
            Assert.Equal(StageHubWidget.CombatMainHeightBase, hub.ScreenBounds.Height);
            var pt = new Point(hub.ScreenBounds.Left + 10, hub.ScreenBounds.Top + 10);
            Assert.False(hub.TryHitTest(pt));

            // 增加计时池副行：扩展为 40px（22+18），依旧全穿透
            hub.UpsertTimerPool("meltdown", 18, "核心熔毁");
            Assert.Equal(StageHubWidget.CombatTotalWithSubBase, hub.ScreenBounds.Height);
            Assert.False(hub.TryHitTest(new Point(hub.ScreenBounds.Left + 10, hub.ScreenBounds.Bottom - 4)));

            // 胜利后阵亡（正交轴）：保留冻结的波次顶条 + 复活（主动作）+ 医务室（次动作）
            hub.ApplyState(ParseOutcome(outcome: "victory", life: "dead", reviveAllowed: true, reviveCoins: 3, revision: 2));
            Assert.True(hub.RequestsStageDecision);
            Assert.True(hub.IsCombatFrozen);
            Assert.True(hub.ShowsDecisionCombatHeader);
            Assert.Equal(new[] { "复活", "医务室" }, hub.StageActionLabelsForTest);

            // R9 冻结期间迟到 W2 报文必须被忽略
            Assert.True(StageWaveSnapshot.TryParseV2("2|3|4|0|0|0|10|10|wave|0|0", out _, out var lateWave));
            hub.ApplyWaveUpdate(lateWave);
            Assert.Equal(2, hub.ObjectiveForTest.Wave.Wave);

            // 复活成功回到 victory + alive：动作切换为返回原处（且允许绑 Enter）
            hub.ApplyState(ParseOutcome(outcome: "victory", life: "alive", reviveAllowed: false, reviveCoins: 2, revision: 3));
            Assert.True(hub.RequestsStageDecision);
            Assert.Equal(new[] { "返回原处" }, hub.StageActionLabelsForTest);
            hub.Tick(700);
            Assert.NotNull(hub.CaptureKeyboardAction(13));

            // 进入 settlement=prepared / web_active：决策隐藏，且作战条必须继续压制，不得回显旧波次条
            hub.ApplyState(ParseOutcome(outcome: "victory", life: "alive", settlement: "prepared", revision: 4));
            Assert.False(hub.RequestsStageDecision);
            Assert.True(hub.IsCombatSuppressedBySettlement);
            Assert.False(hub.Visible);

            // 结算退到 rewards_pending（零奖励待确认报告 vs 有待领奖励）
            hub.ApplyState(ParseOutcome(outcome: "victory", life: "alive", settlement: "rewards_pending", canReturnBase: false, remainingRewards: 0, revision: 5));
            Assert.True(hub.RequestsStageDecision);
            Assert.Equal(new[] { "查看报告" }, hub.StageActionLabelsForTest);

            hub.ApplyState(ParseOutcome(outcome: "victory", life: "alive", settlement: "rewards_pending", canReturnBase: false, remainingRewards: 3, revision: 6));
            Assert.Equal(new[] { "继续领取" }, hub.StageActionLabelsForTest);

            // 返回失败（save_failed）：只提供重试返回，绝不出现复活
            hub.ApplyState(ParseOutcome(outcome: "victory", life: "alive", settlement: "prepared", returnFailure: "save_failed", revision: 7));
            Assert.True(hub.RequestsStageDecision);
            Assert.Equal(new[] { "重试返回" }, hub.StageActionLabelsForTest);

            // 新 runId 到来：清空旧作战态势并解除冻结
            hub.ApplyState(ParseOutcome(runId: "run.next.2", outcome: "active", life: "alive", settlement: "none", revision: 1));
            Assert.False(hub.IsCombatFrozen);
            Assert.Null(hub.ObjectiveForTest.Wave);
            Assert.False(hub.Visible);
        });

        [Fact]
        public void StageHub_SceneReviveHasNoCombatHeaderAndOnlyReviveAction() => Sta(() =>
        {
            RuntimeFontCatalog.Configure(Root());
            using var form = new Form { ClientSize = new Size(1024, 576), AutoScaleMode = AutoScaleMode.None };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            form.Controls.Add(anchor); _ = anchor.Handle;

            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            hub.ApplyState(ParseOutcome(runId: "scene.1", outcome: "active", life: "dead", reviveAllowed: true, reviveCoins: 4, canReturnBase: false, revision: 1));
            Assert.True(hub.RequestsStageDecision);
            Assert.False(hub.ShowsDecisionCombatHeader);
            Assert.Equal(new[] { "复活" }, hub.StageActionLabelsForTest);
        });

        // ---- 4. 内嵌 3 行分页交付 + 指针快照防串单 ----

        [Fact]
        public void StageHub_InlineReturnPaginationAndEnterConfirmReturnAndPointerSnapshot() => Sta(() =>
        {
            RuntimeFontCatalog.Configure(Root());
            using var form = new Form { ClientSize = new Size(1024, 576), AutoScaleMode = AutoScaleMode.None };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            form.Controls.Add(anchor); _ = anchor.Handle;

            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var returns = new List<(string runId, int rev, string token, string choiceId)>();
            hub.ReturnRequested += (r, rev, tok, cid) => returns.Add((r, rev, tok, cid));

            var choices = new JArray();
            for (int i = 1; i <= 7; i++)
            {
                choices.Add(new JObject
                {
                    ["id"] = "task." + i,
                    ["locationName"] = "基地" + i + "区",
                    ["npcName"] = "NPC" + i,
                    ["taskName"] = "任务" + i
                });
            }
            var readyState = ParseOutcome(
                outcome: "victory", life: "alive", canReturnBase: true, canSelectReturn: true,
                returnOptions: new JObject { ["status"] = "ready", ["token"] = "tok.7", ["choices"] = choices },
                revision: 4);
            Assert.True(StageWaveSnapshot.TryParseV2("2|3|3|15|0|0|7|0|timed|0|0", out _, out var wave));
            hub.ApplyWaveUpdate(wave);
            hub.ApplyState(readyState);
            Assert.Equal(148, hub.ComputeHeightBase());

            Assert.Equal(3, hub.TotalReturnPagesForTest);
            Assert.Equal(0, hub.ReturnPageForTest);
            Assert.Equal("task.1", hub.SelectedReturnIdForTest);
            Assert.Equal(new[] { "完成结算", "返回原处" }, hub.StageActionLabelsForTest);

            // 翻到第 2 页并选中第 2 行（task.5）
            Rectangle footer = hub.InlineReturnFooterBoundsForTest();
            Point nextPt = new Point(footer.Right - 10, footer.Top + footer.Height / 2);
            hub.Tick(701);
            var firstPageEnter = hub.CaptureKeyboardAction(13);
            Assert.NotNull(firstPageEnter);
            ClickAt(hub, nextPt);
            Assert.Equal(1, hub.ReturnPageForTest);
            hub.Tick(701);
            Assert.Null(hub.SelectedReturnIdForTest);
            Assert.False(hub.StageActionEnabledForTest(0));
            Assert.Null(hub.CaptureKeyboardAction(13));
            firstPageEnter();
            var submit = hub.StageActionBoundsForTest(0);
            ClickAt(hub, new Point(submit.Left + 8, submit.Top + 8));
            Assert.Empty(returns);
            hub.ApplyState(readyState);
            Assert.Null(hub.SelectedReturnIdForTest);

            Rectangle row1 = hub.InlineReturnRowBoundsForTest(1);
            Point row1Pt = new Point(row1.Left + 10, row1.Top + 6);
            INativeHudPointerSnapshot ptrSnap = hub;
            object snapBefore = ptrSnap.CapturePointerTarget(row1Pt);
            Assert.NotNull(snapBefore);
            Assert.Equal(snapBefore, ptrSnap.CapturePointerTarget(row1Pt));
            ClickAt(hub, row1Pt);
            Assert.Equal("task.5", hub.SelectedReturnIdForTest);

            // 过 700ms 布防后按 Enter：精确发出 confirm_return (tok.7, task.5)
            hub.Tick(700);
            Action enter = hub.CaptureKeyboardAction(13);
            Assert.NotNull(enter);
            enter();
            var sent = Assert.Single(returns);
            Assert.Equal(("run.hub.1", 4, "tok.7", "task.5"), sent);

            // 共享在途锁：未收到新权威快照前，重复点击/重复回车均不再发包
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.ClickStageActionForTest(0);
            Assert.Single(returns);

            // 发送失败立即解开在途锁，允许立即重试
            hub.OnIntentSendFailed("confirm_return", "run.hub.1", 4);
            hub.Tick(700);
            Action retryEnter = hub.CaptureKeyboardAction(13);
            Assert.NotNull(retryEnter);
            retryEnter();
            Assert.Equal(2, returns.Count);

            // 确认请求未决期间不得改目标。收到明确未送出后才能继续翻页。
            ClickAt(hub, nextPt);
            Assert.Equal(1, hub.ReturnPageForTest);
            hub.OnIntentSendFailed("confirm_return", "run.hub.1", 4);
            Assert.NotNull(hub.SendFailureBannerForTest);
            ClickAt(hub, nextPt);
            Assert.Equal(2, hub.ReturnPageForTest);
            Assert.NotEqual(snapBefore, ptrSnap.CapturePointerTarget(row1Pt));
            Assert.Null(hub.SelectedReturnIdForTest);
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true, revision: 5,
                returnOptions: new JObject { ["status"]="ready", ["token"]="tok.changed", ["choices"]=choices }));
            Assert.Equal(0, hub.ReturnPageForTest);
            Assert.Null(hub.SelectedReturnIdForTest);
            Assert.False(hub.StageActionEnabledForTest(0));
        });

        // ---- 5. 统一回车规则：700ms 防误触、static 模式不缩短、遮挡门控、旧存档降级、医务室红线 ----

        [Fact]
        public void StageHub_EnterHotkeyRespectsArmingStaticModeOcclusionBlockedFlagAndMedicalRoomRedline() => Sta(() =>
        {
            RuntimeFontCatalog.Configure(Root());
            using var form = new Form { ClientSize = new Size(1024, 576), AutoScaleMode = AutoScaleMode.None };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            form.Controls.Add(anchor); _ = anchor.Handle;

            bool notchCovering = false;
            int syncCalls = 0;
            using var hub = new StageHubWidget(anchor);
            hub.SetOverlayOcclusionProbes(() => notchCovering, null, _ => syncCalls++);
            hub.SetReady();

            var intents = new List<string>();
            hub.IntentRequested += (intent, _, _) => intents.Add(intent);

            // 即使在 hudMotionMode == "static" 下，700ms 防误触武装期也绝不能被缩短
            PlayerHudMotionSettings.Configure("static");
            hub.ApplyState(ParseOutcome(outcome: "active", life: "dead", reviveAllowed: true, reviveCoins: 1, revision: 1));
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.Tick(699);
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.Tick(1);
            Assert.NotNull(hub.CaptureKeyboardAction(13));

            Action beforeCover = hub.CaptureKeyboardAction(13);
            // 刘海覆盖期间：CaptureKeyboardAction 立即返回 null；收起后重新进入 700ms 武装期
            notchCovering = true;
            hub.NotifyOcclusionChanged();
            Assert.Null(hub.CaptureKeyboardAction(13));

            notchCovering = false;
            hub.NotifyOcclusionChanged();
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.Tick(700);
            Assert.NotNull(hub.CaptureKeyboardAction(13));

            beforeCover();
            Assert.Empty(intents);
            // 面板挂起再恢复：重新 700ms 布防并触发权威同步（用于刷新设置改动后的 enterHotkeyBlocked）
            hub.SetHostSuppressed(true);
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.SetHostSuppressed(false);
            Assert.Equal(1, syncCalls);
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.Tick(700);
            Assert.NotNull(hub.CaptureKeyboardAction(13));

            // 旧存档绑定了 Enter（enterHotkeyBlocked=true）：优雅降级，不绑回车
            hub.ApplyState(ParseOutcome(outcome: "active", life: "dead", reviveAllowed: true, reviveCoins: 1, enterHotkeyBlocked: true, revision: 2));
            hub.Tick(700);
            Assert.Null(hub.CaptureKeyboardAction(13));

            // 红线：阵亡且不可复活（无币或禁复活）时，绝不把「医务室」绑给回车
            hub.ApplyState(ParseOutcome(outcome: "active", life: "dead", reviveAllowed: false, reviveCoins: 0, reviveBlockedReason: "no_revive_coin", revision: 3));
            hub.Tick(700);
            Assert.Equal(new[] { "复活", "医务室" }, hub.StageActionLabelsForTest);
            Assert.False(hub.StageActionEnabledForTest(0));
            Assert.Null(hub.CaptureKeyboardAction(13));

            // 客观失败（未阵亡，outcome=failure + life=alive）：返回原处允许绑回车
            hub.ApplyState(ParseOutcome(outcome: "failure", life: "alive", reviveAllowed: false, reviveCoins: 0, revision: 4));
            hub.Tick(700);
            Action failReturn = hub.CaptureKeyboardAction(13);
            Assert.NotNull(failReturn);
            failReturn();
            Assert.Equal(new[] { "返回原处" }, hub.StageActionLabelsForTest);
            Assert.Equal(new[] { "return_base" }, intents);
        });

        [Fact]
        public void StageCodeDrivesSubrowAndClearsOnHideOrDisconnect() => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024,576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            var server = new XmlSocketServer(new MessageRouter());
            server.SetStageObjectiveHandler(hub);
            Assert.True(server.HandleStageWaveFastLane("@|clinic"));
            Assert.Equal("到卫生所接应", Assert.Single(hub.ObjectiveForTest.Objectives).StatusText);
            Assert.Equal(40,hub.ComputeHeightBase());
            Assert.True(server.HandleStageWaveFastLane("@|rescue_hold"));
            Assert.Equal("掩护卫生所撤离", Assert.Single(hub.ObjectiveForTest.Objectives).Label);
            Assert.Equal("坚守中", Assert.Single(hub.ObjectiveForTest.Objectives).StatusText);
            server.HandleStageWaveFastLane("隐藏");
            Assert.False(hub.Visible);
            server.HandleStageWaveFastLane("@|relay_ready");
            server.HandleStageWaveFastLane("@|relay_guard");
            Assert.Equal("保护中", Assert.Single(hub.ObjectiveForTest.Objectives).StatusText);
            server.HandleStageWaveFastLane("@|roof_offline");
            Assert.Equal(StageSecondaryObjectiveKind.Warning, Assert.Single(hub.ObjectiveForTest.Objectives).Kind);
            server.HandleStageWaveFastLane("@|roof_restored");
            Assert.Equal(StageSecondaryObjectiveKind.Completed, Assert.Single(hub.ObjectiveForTest.Objectives).Kind);
            hub.ResetOnDisconnect();
            Assert.False(hub.Visible);
        });

        [Fact]
        public void EmptyDeliveryAndRetryArePrimaryButLoadingCannotReturnViaEnter() => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var intents = new List<string>();
            hub.IntentRequested += (intent, _, _) => intents.Add(intent);
            hub.ApplyState(ParseOutcome(outcome:"victory", canSelectReturn:true,
                returnOptions:new JObject { ["status"]="loading", ["token"]="", ["choices"]=new JArray() }));
            hub.Tick(700);
            Assert.Null(hub.CaptureKeyboardAction(13));
            var empty = ParseOutcome(outcome:"victory", canSelectReturn:true, revision:2,
                returnOptions:new JObject { ["status"]="ready", ["token"]="tok.0", ["choices"]=new JArray() });
            hub.ApplyState(empty);
            Assert.DoesNotContain("存在可交付", StageHubWidget.StageDecisionSubtitle(empty));
            hub.Tick(700);
            Assert.Equal("return", hub.PrimaryHotkeyActionIdForTest);
            hub.CaptureKeyboardAction(13)();
            hub.ApplyState(ParseOutcome(outcome:"retreat", life:"dead", returnFailure:"save_failed", revision:3));
            hub.Tick(700);
            Assert.Equal("retry_return", hub.PrimaryHotkeyActionIdForTest);
            hub.CaptureKeyboardAction(13)();
            Assert.Equal(new[] {"return_base","return_base"}, intents);
        });

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void LostResponseOrWriteExceptionOnlyResyncsAndNeverReplays(bool unknownWrite) => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            var wire = new List<JObject>();
            using var bridge = new StageOutcomeTask(raw => {
                var cmd = JObject.Parse(raw.TrimEnd('\0'));
                wire.Add(cmd);
                if (unknownWrite && (string)cmd["action"] == "stageOutcomeAction") throw new IOException();
                return true;
            }, hub);
            hub.SetOverlayOcclusionProbes(null, null, bridge.RequestAuthoritativeSync);
            hub.SetReady();
            var dead = ParseOutcome(life:"dead", reviveAllowed:true, revision:8);
            hub.ApplyState(dead);
            hub.Tick(700);
            var delayed = hub.CaptureKeyboardAction(13);
            hub.CaptureKeyboardAction(13)();
            Assert.True(hub.HasInflightIntentForTest);
            hub.ApplyState(dead);
            hub.ApplyState(ParseOutcome(life:"dead", reviveAllowed:true, revision:7));
            Assert.True(hub.HasInflightIntentForTest);
            hub.Tick(2499);
            Assert.Single(wire);
            hub.Tick(1);
            Assert.Equal("stageOutcomeSync", (string)wire[1]["action"]);
            string query = (string)wire[1]["syncId"];
            Assert.False(string.IsNullOrEmpty(query));
            hub.Tick(5000);
            Assert.Equal(3,wire.Count);
            Assert.Equal(query,(string)wire[2]["syncId"]);
            Assert.Equal("stageOutcomeSync",(string)wire[2]["action"]);
            hub.ApplyState(ParseOutcome(life:"dead", reviveAllowed:true, revision:8, syncId:"sync.stale"));
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.ApplyState(ParseOutcome(life:"dead", reviveAllowed:true, revision:8, syncId:query));
            Assert.False(hub.HasInflightIntentForTest);
            hub.Tick(699);
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.Tick(1);
            Assert.NotNull(hub.CaptureKeyboardAction(13));
            delayed();
            Assert.Equal(3,wire.Count);
            hub.CaptureKeyboardAction(13)();
            hub.ApplyState(ParseOutcome(life:"dead", reviveAllowed:true, revision:8, syncId:query));
            Assert.True(hub.HasInflightIntentForTest);
            hub.ApplyState(ParseOutcome(life:"alive", reviveAllowed:false, revision:9));
            Assert.False(hub.HasInflightIntentForTest);
        });

        // ---- 6. 跨区互斥（StageHub vs SafeExit / RightContext）+ 拆离 NotchInfoRows + 250ms 悬停延迟 ----

        [Fact]
        public void CrossZoneArbitration_StageDecisionSuppressesSafeExitAndDetachedNotchRespectsHoverDwell() => Sta(() =>
        {
            RuntimeFontCatalog.Configure(Root());
            using var form = new Form { ClientSize = new Size(1024, 576), AutoScaleMode = AutoScaleMode.None };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            form.Controls.Add(anchor); _ = anchor.Handle;

            var router = new LauncherCommandRouter(null, _ => { }, () => { }, () => { }, () => { }, _ => { });
            using var right = new RightContextWidget(anchor, router, MapHudDataCatalog.FromPayload(new MapHudPayload { ProtocolVersion = 1, Hotspots = new() }));
            right.ForceGameReady(true);
            var safeExit = new SafeExitPanelWidget(anchor, router);
            safeExit.ForceGameReady(true);
            safeExit.Arm();
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();

            // 无关卡决策时：SafeExit 正常持有 TransactionDecision
            var ownerBefore = NativeHudOverlay.ResolveAndProjectRightContextSlotOwner(right, safeExit, hub);
            Assert.Equal(RightContextSlotOwner.TransactionDecision, ownerBefore);
            Assert.True(safeExit.Visible);

            // 关卡中枢进入决策态：SafeExit 立即让位隐藏（跨区互斥）
            hub.ApplyState(ParseOutcome(outcome: "victory", life: "alive", revision: 1));
            var ownerDuring = NativeHudOverlay.ResolveAndProjectRightContextSlotOwner(right, safeExit, hub);
            Assert.Equal(RightContextSlotOwner.StageDecision, ownerDuring);
            Assert.False(safeExit.Visible);

            // 拆离 NotchInfoRowsWidget 挂载与中上区垂直栈：Notch -> StageHub -> NotchInfoRows -> Receipt -> Combo
            using var infoRows = new NotchInfoRowsWidget(anchor);
            using var notch = new NotchWidget(anchor, new FpsRingBuffer(300), Root(), () => { }, () => { }, () => { }, _ => { }, preparationNavigationV1: true);
            notch.AttachInfoRowsWidget(infoRows);
            notch.SetDecisionActiveProbe(() => hub.RequestsStageDecision);
            notch.ForceGameReadyForTest(true);
            notch.AddNotice("system", "测试通知", Color.White);

            Assert.True(infoRows.Visible);
            Assert.True(infoRows.ScreenBounds.Top >= hub.ScreenBounds.Bottom,
                $"infoRows {infoRows.ScreenBounds} must sit below stageHub {hub.ScreenBounds}");

            // 决策态下悬停刘海顶条不自动展开（防遮挡决策按钮）
            Point barCenter = new Point(notch.ScreenBounds.Left + notch.ScreenBounds.Width / 2, notch.ScreenBounds.Top + 10);
            notch.OnMouseEvent(new MouseEventArgs(MouseButtons.None, 0, barCenter.X, barCenter.Y, 0), MouseEventKind.Move);
            notch.Tick(400);
            Assert.False(notch.IsOverlayExpanded);

            // 退出决策态后：悬停需满 250ms 才展开
            hub.ResetState();
            notch.OnMouseEvent(new MouseEventArgs(MouseButtons.None, 0, barCenter.X, barCenter.Y, 0), MouseEventKind.Move);
            notch.Tick(200);
            Assert.False(notch.IsOverlayExpanded);
            notch.Tick(100);
            Assert.True(notch.IsOverlayExpanded);
        });

        [Fact]
        public void SettingsTask_RejectsNewEnterBindingsAndAllowsUnchangedLegacyEnter()
        {
            string[] keyIds = {
                "上键","下键","左键","右键","A键","B键","C键","键1","键2","键3","键4","键5",
                "药剂组切换键",
                "快捷物品栏键1","快捷物品栏键2","快捷物品栏键3","快捷物品栏键4",
                "快捷技能栏键1","快捷技能栏键2","快捷技能栏键3","快捷技能栏键4",
                "快捷技能栏键5","快捷技能栏键6","快捷技能栏键7","快捷技能栏键8",
                "快捷技能栏键9","快捷技能栏键10","快捷技能栏键11","快捷技能栏键12",
                "切换武器键","互动键","武器技能键","飞行键","武器变形键","奔跑键","组合键"
            };
            int[] codes = { 87,83,65,68,74,75,82,49,50,51,52,53,54,55,56,57,48,
                32,85,73,79,80,76,72,71,67,66,78,77,47,69,70,18,81,16,17 };

            JObject BuildSettings() => new JObject {
                ["setGlobalVolume"] = 80, ["setBGMVolume"] = 60, ["性能等级上限"] = 1,
                ["是否阴影"] = true, ["是否视觉元素"] = true, ["cameraZoomToggle"] = true,
                ["basicZoomScale"] = 1.0, ["开启昼夜系统"] = true, ["暂停昼夜系统"] = false,
                ["使用滤镜渲染"] = true, ["立绘类型"] = 1, ["jukeboxOverride"] = false,
                ["jukeboxTrueRandom"] = false, ["jukeboxPlayMode"] = "albumLoop"
            };

            JObject BuildApply(int firstKeyCode)
            {
                var keys = new JArray();
                for (int i = 0; i < keyIds.Length; i++)
                    keys.Add(new JObject { ["id"] = keyIds[i], ["keyCode"] = i == 0 ? firstKeyCode : codes[i] });
                return new JObject {
                    ["v"] = 1, ["keySchemaVersion"] = 2, ["expectedRevision"] = 0,
                    ["settings"] = BuildSettings(), ["keys"] = keys
                };
            }

            foreach (int enterCode in new[] { 13, 108 })
            {
                var flash = new List<string>();
                var web = new List<JObject>();
                string prefsDir = Path.Combine(Path.GetTempPath(), "cf7-enter-key-test-" + Guid.NewGuid().ToString("N"));
                try
                {
                    var prefs = new CF7Launcher.Config.UserPrefs(prefsDir, prefsDir);
                    using var task = new SettingsTask(() => true, wire => { flash.Add(wire); return true; },
                        prefs, () => true);
                    task.SetPostToWeb(json => web.Add(JObject.Parse(json)));
                    Assert.True(task.BindPanelInstance("settings.test.1"));

                    // 未在快照基线中的 Enter 新绑定被 SettingsTask 直接拒绝
                    var reqNew = new JObject {
                        ["domain"] = "settings", ["cmd"] = "apply", ["callId"] = "c.new." + enterCode,
                        ["panelInstanceId"] = "settings.test.1", ["payload"] = BuildApply(enterCode)
                    };
                    task.HandleWebRequest("apply", reqNew);
                    Assert.Empty(flash);
                    Assert.Equal("invalid_payload", Assert.Single(web).Value<string>("error"));
                    web.Clear();

                    // 先接收含历史 Enter 绑定的权威快照
                    var reqSnap = new JObject {
                        ["domain"] = "settings", ["cmd"] = "snapshot", ["callId"] = "c.snap." + enterCode,
                        ["panelInstanceId"] = "settings.test.1", ["payload"] = new JObject { ["v"] = 1 }
                    };
                    task.HandleWebRequest("snapshot", reqSnap);
                    int callId = JObject.Parse(Assert.Single(flash).TrimEnd('\0')).Value<int>("callId");
                    flash.Clear();

                    var projKeys = new JArray();
                    var defKeys = new JArray();
                    var allowed = new JArray();
                    for (int i = 0; i < keyIds.Length; i++)
                    {
                        int k = i == 0 ? enterCode : codes[i];
                        projKeys.Add(new JObject { ["index"] = i, ["label"] = keyIds[i], ["id"] = keyIds[i], ["keyCode"] = k, ["keyName"] = "K" + k });
                        defKeys.Add(new JObject { ["id"] = keyIds[i], ["keyCode"] = codes[i] });
                        allowed.Add(new JObject { ["code"] = codes[i], ["name"] = "K" + codes[i] });
                    }
                    var snapResp = new JObject {
                        ["task"] = "settings_response", ["callId"] = callId, ["v"] = 1, ["success"] = true,
                        ["operation"] = "snapshot", ["keySchemaVersion"] = 2, ["revision"] = 0,
                        ["settings"] = BuildSettings(), ["keys"] = projKeys, ["defaultKeys"] = defKeys,
                        ["allowedKeyCodes"] = allowed, ["challengeMode"] = false, ["modeLabel"] = "标准",
                        ["cheatHelp"] = new JArray(), ["forceControls"] = new JObject {
                            ["returnBaseAvailable"] = false, ["tryReviveAvailable"] = false, ["resurrectionRestricted"] = false
                        },
                        ["previewActive"] = false, ["migrationPending"] = false, ["keyMigrationNotice"] = ""
                    };
                    task.HandleFlashResponse(snapResp, delegate { });
                    web.Clear();

                    // 原样携带历史 Enter 绑定改其他设置：允许放行到 AS2
                    var reqLegacy = new JObject {
                        ["domain"] = "settings", ["cmd"] = "apply", ["callId"] = "c.legacy." + enterCode,
                        ["panelInstanceId"] = "settings.test.1", ["payload"] = BuildApply(enterCode)
                    };
                    task.HandleWebRequest("apply", reqLegacy);
                    Assert.Single(flash);
                    Assert.Empty(web);
                }
                finally
                {
                    if (Directory.Exists(prefsDir)) Directory.Delete(prefsDir, true);
                }
            }
        }

        // ---- 辅助方法 ----

        private static StageOutcomeState ParseOutcome(
            string runId = "run.hub.1",
            int revision = 1,
            string outcome = "active",
            string life = "alive",
            string settlement = "none",
            bool reviveAllowed = false,
            long reviveCoins = 2,
            string reviveBlockedReason = "",
            bool canReturnBase = true,
            bool canSelectReturn = false,
            JObject returnOptions = null,
            int remainingRewards = 0,
            string returnFailure = "",
            bool enterHotkeyBlocked = false, string syncId = null)
        {
            var opts = returnOptions ?? new JObject
            {
                ["status"] = "none",
                ["token"] = "",
                ["choices"] = new JArray()
            };
            var message = new JObject
            {
                ["task"] = "stage_outcome",
                ["payload"] = new JObject
                {
                    ["v"] = 5,
                    ["runId"] = runId,
                    ["revision"] = revision,
                    ["stageName"] = "废弃地铁",
                    ["difficulty"] = "挑战",
                    ["outcome"] = outcome,
                    ["life"] = life,
                    ["activeFrames"] = 3600,
                    ["reviveCoins"] = reviveCoins,
                    ["reviveAllowed"] = reviveAllowed,
                    ["reviveBlockedReason"] = reviveBlockedReason,
                    ["canReturnBase"] = canReturnBase,
                    ["settlement"] = settlement,
                    ["remainingRewards"] = remainingRewards,
                    ["returnFailure"] = returnFailure,
                    ["canSelectReturn"] = canSelectReturn,
                    ["returnOptions"] = opts,
                    ["enterHotkeyBlocked"] = enterHotkeyBlocked
                }
            };
            if (syncId != null) message["payload"]["syncId"] = syncId;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var state, out string error), error);
            return state;
        }

        private static void ClickAt(INativeHudWidget widget, Point pt)
        {
            var args = new MouseEventArgs(MouseButtons.Left, 1, pt.X, pt.Y, 0);
            widget.OnMouseEvent(args, MouseEventKind.Move);
            widget.OnMouseEvent(args, MouseEventKind.Down);
            widget.OnMouseEvent(args, MouseEventKind.Up);
            widget.OnMouseEvent(args, MouseEventKind.Click);
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void StashedTransitionFailureShowsOnlyTheAuthoritativeRetry(bool canRetry) => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var intents = new List<string>();
            hub.IntentRequested += (intent, _, _) => intents.Add(intent);
            hub.ApplyState(ParseOutcome(outcome: "victory", revision: 10));
            hub.Tick(700);
            Action stale = hub.CaptureKeyboardAction(13);
            hub.ApplyState(ParseOutcome(outcome: "victory", settlement: "stashed", canReturnBase: false, revision: 11));
            Assert.False(hub.Visible);
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.ApplyState(ParseOutcome(outcome: "victory", settlement: "stashed", canReturnBase: canRetry,
                returnFailure: "transition_failed", revision: 12));
            Assert.Equal(new[] { "重试返回" }, hub.StageActionLabelsForTest);
            Assert.Equal(canRetry, hub.StageActionEnabledForTest(0));
            hub.Tick(700);
            stale();
            Assert.Empty(intents);
            Action retry = hub.CaptureKeyboardAction(13);
            if (canRetry)
            {
                Assert.NotNull(retry);
                Assert.Equal("retry_return", hub.PrimaryHotkeyActionIdForTest);
                retry(); retry();
                Assert.Equal(new[] { "return_base" }, intents);
            }
            else
            {
                Assert.Null(retry);
                Rectangle bounds = hub.StageActionBoundsForTest(0);
                ClickAt(hub, new Point(bounds.Left + bounds.Width / 2, bounds.Top + bounds.Height / 2));
                Assert.Empty(intents);
            }
        });

        private sealed class RecordingNotchSink : INotchSink
        {
            public readonly List<string> StatusCalls = new List<string>();
            public void AddNotice(string category, string text, Color accentColor) { }
            public void SetStatusItem(string id, string label, string subLabel, Color accentColor) => StatusCalls.Add(id);
            public void ClearStatusItem(string id) => StatusCalls.Add("clear:" + id);
            public void SetReady() { }
        }

        private sealed class RecordingObjectiveSink : IStageObjectiveSink
        {
            public readonly List<(string Id, int Remaining, string Label)> Timers = new List<(string, int, string)>();
            public StageWaveSnapshot LastWave;
            public void ApplyWaveUpdate(StageWaveSnapshot wave) => LastWave = wave;
            public StageSecondaryObjective Objective;
            public void SetStageObjective(StageSecondaryObjective objective) => Objective = objective;
            public void ClearWave() { LastWave = null; Objective = null; }
            public void UpsertTimerPool(string id, int remainingSeconds, string label)
            {
                Timers.RemoveAll(t => t.Id == id);
                Timers.Add((id, remainingSeconds, label));
            }
            public void ClearTimerPool(string id) => Timers.RemoveAll(t => t.Id == id);
            public void ClearAllTimerPools() => Timers.Clear();
            public void ResetOnDisconnect() { LastWave = null; Timers.Clear(); }
        }

        private static string Root()
        {
            var current = new DirectoryInfo(AppContext.BaseDirectory);
            while (current != null && !Directory.Exists(Path.Combine(current.FullName, "data", "items"))) current = current.Parent;
            return current?.FullName ?? throw new DirectoryNotFoundException("Repository root");
        }

        private static void Sta(Action body)
        {
            Exception error = null;
            var thread = new Thread(() => { try { body(); } catch (Exception e) { error = e; } });
            thread.SetApartmentState(ApartmentState.STA); thread.Start(); Assert.True(thread.Join(30000));
            if (error != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(error).Throw();
        }
    }
}
