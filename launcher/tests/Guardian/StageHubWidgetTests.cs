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
            Assert.True(StageWaveSnapshot.TryParseV2("2|1|1|0|0|0|12|12|single|2|14", out _, out var avp));
            Assert.True(avp.HasCombatDisplayDemand);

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

        [Fact]
        public void LocationNegotiationIsOptionalAndNeverChangesAReconciliation() => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            var wire = new List<JObject>();
            using var task = new StageOutcomeTask(raw => { wire.Add(JObject.Parse(raw.TrimEnd('\0'))); return true; }, hub);
            task.OnClientReady();
            task.RequestAuthoritativeSync("sync.42");
            Assert.Equal(4, wire.Count);
            Assert.Equal(4, (int)wire[0]["v"]);
            Assert.Equal(5, (int)wire[1]["v"]);
            Assert.Null(wire[1]["stageLocation"]);
            Assert.True((bool)wire[2]["stageLocation"]);
            Assert.Equal("sync.42", (string)wire[3]["syncId"]);
            Assert.Null(wire[3]["stageLocation"]);
        });

        [Fact]
        public void LocationFramesAreScopedAndProgressDoesNotDisappearDuringAnnounce() => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var server = new XmlSocketServer(new MessageRouter());
            server.SetStageObjectiveHandler(hub);
            void Receive(string frame) => Assert.True(server.HandleStageWaveFastLane("#|run.hub.1|" + frame));
            Receive("3|9|enter");
            Assert.False(hub.Visible);
            hub.ApplyState(ParseOutcome());
            Receive("3|9|enter");
            Assert.True(hub.Visible);
            Assert.Equal("图3/9 · 待开波", hub.LocationProgress());
            Assert.Null(hub.ObjectiveForTest.Wave);
            Assert.False(server.HandleStageWaveFastLane("#|run.hub.1|3|9|2|1|3|0|0|0|5|5|wave|4|9"));
            Assert.False(server.HandleStageWaveFastLane("#|scene.1|3|9|enter"));
            Assert.False(server.HandleStageWaveFastLane("#|run.hub.1|0|0|cleared"));
            Assert.False(server.HandleStageWaveFastLane("#|run.hub.1|3|9|enter|extra"));
            Assert.False(server.HandleStageWaveFastLane("#|run.hub.1|3|9|unknown"));
            Receive("3|9|2|1|3|0|0|0|8|8|wave|3|9");
            Receive("3|9|2|2|3|0|0|3|8|8|wave|3|9");
            Assert.True(hub.ObjectiveForTest.HasActiveAnnounce);
            Assert.Equal("图3/9 · 波2/3", hub.LocationProgress());
            Assert.Equal(5, hub.ObjectiveForTest.Wave.RemainingToKill);
            Receive("3|9|2|1|3|0|0|0|8|8|wave|3|9");
            hub.Tick(1200);
            Assert.Equal("图3/9 · 波2/3", hub.LocationProgress());
            hub.UpsertTimerPool("escape", 11, "撤离");
            Assert.True(server.HandleStageWaveFastLane("@|relay_guard"));
            Receive("3|9|cleared");
            Assert.Equal("图3/9 · 已通过", hub.LocationProgress());
            Assert.Null(hub.ObjectiveForTest.Wave);
            Assert.False(hub.ObjectiveForTest.HasSubRow);
            Receive("3|9|2|3|3|0|0|0|8|8|wave|3|9");
            Assert.True(server.HandleStageWaveFastLane("隐藏"));
            Assert.True(server.HandleStageWaveFastLane("@|relay_guard"));
            hub.UpsertTimerPool("escape", 11, "撤离");
            Assert.False(hub.ObjectiveForTest.HasSubRow);
            Assert.Equal("图3/9 · 已通过", hub.LocationProgress());
            Receive("3|9|leave");
            Assert.False(hub.Visible);
            Receive("3|9|enter");
            Assert.False(hub.Visible);
            Receive("4|9|2|1|1|0|0|0|7|7|single|4|9");
            Receive("3|9|leave");
            Assert.Equal("图4/9 · 单波", hub.LocationProgress());
            Assert.False(hub.TryHitTest(hub.ScreenBounds.Location));
            hub.ApplyState(ParseOutcome(life:"dead", revision:2, reviveAllowed:true));
            Assert.True(hub.ShowsDecisionCombatHeader);
            Receive("4|9|2|1|1|0|0|0|7|3|single|4|9");
            Assert.Equal(3, hub.ObjectiveForTest.Wave.EnemyCount);
            hub.ApplyState(ParseOutcome(revision:3));
            Assert.True(hub.ShowsCombatBar);
            hub.ResetOnDisconnect();
            Assert.False(hub.Visible);
            Receive("4|9|cleared");
            Assert.Equal("图4/9 · 已通过", hub.LocationProgress());
            Receive("5|9|area");
            Assert.Equal("图5/9", hub.LocationProgress());
            hub.ApplyState(ParseOutcome(outcome:"victory", revision:4));
            Receive("6|9|enter");
            Assert.Equal("图5/9", hub.LocationProgress());
            hub.ApplyState(ParseOutcome(outcome:"victory", settlement:"prepared", revision:5));
            Assert.False(hub.Visible);
            hub.ApplyState(ParseOutcome(runId:"run.next"));
            Receive("6|9|enter");
            Assert.False(hub.Visible);
            Assert.True(server.HandleStageWaveFastLane("#|run.next|1|1|2|1|1|0|0|0|1|1|single|0|0"));
            Assert.Equal("单波", hub.LocationProgress());
            hub.ApplyState(ParseOutcome(runId:"run.next", outcome:"retreat", revision:2));
            Assert.False(hub.Visible);
        });

        [Theory]
        [InlineData(1024, 576)]
        [InlineData(1280, 720)]
        [InlineData(1920, 1080)]
        public void LocationRendersOnCompactAndTimedRows(int width, int height) => Sta(() =>
        {
            RuntimeFontCatalog.Configure(Root());
            using var anchor = new Panel { Size = new Size(width, height) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var server = new XmlSocketServer(new MessageRouter());
            server.SetStageObjectiveHandler(hub);
            using var bitmap = new Bitmap(width / 2, height * 2 / 3);
            using var g = Graphics.FromImage(bitmap);
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            g.Clear(Color.FromArgb(55, 51, 47));
            int row = 0;
            void Draw(string name, string frame, bool extra = false, bool decision = false)
            {
                string run = "run.preview." + row;
                hub.ApplyState(ParseOutcome(runId:run, stageName:name));
                Assert.True(server.HandleStageWaveFastLane("#|" + run + "|" + frame));
                if (extra) hub.UpsertTimerPool("escape", 45, "撤离时限");
                if (decision) hub.ApplyState(ParseOutcome(runId:run, revision:2, stageName:name, outcome:"victory"));
                var rect = hub.ScreenBounds;
                Assert.InRange(rect.Width, 1, bitmap.Width);
                Assert.Equal((int)Math.Round((decision ? 62 : extra ? 40 : 22) * height / 576f), rect.Height);
                hub.Paint(g, 1, new Point(rect.Left - (bitmap.Width - rect.Width) / 2, rect.Top - (10 + row * 42) * height / 576));
                row++;
            }
            Draw("制霸黑铁会", "3|9|enter");
            Draw("制霸黑铁会", "3|9|2|2|3|0|0|3|8|8|wave|3|9");
            Draw("制霸黑铁会", "4|9|2|1|1|0|0|0|7|7|single|4|9");
            Draw("制霸黑铁会", "4|9|cleared");
            Draw("挑战Andylaw", "1|1|2|1|1|0|0|0|1|1|single|0|0");
            Draw("新人救援", "4|8|2|2|2|75|53|-1|16|16|hold|4|8");
            Draw("被终结者占领的诺亚前线基地兵工厂", "10|10|2|10|12|75|53|0|100|100|timed|10|10", true);
            Draw("黑铁会黑龙堂外围", "5|5|2|3|3|0|0|0|8|0|wave|5|5", decision:true);
            string output = Environment.GetEnvironmentVariable("CF7_HUD_ANCHOR_REVIEW_DIR");
            if (!string.IsNullOrEmpty(output))
            {
                Directory.CreateDirectory(output);
                bitmap.Save(Path.Combine(output, $"stage-location-{width}.png"), System.Drawing.Imaging.ImageFormat.Png);
            }
        });

        [Fact]
        public void ChangingCounterAndClockGlyphsDoesNotMoveRoomOrName() => Sta(() =>
        {
            RuntimeFontCatalog.Configure(Root());
            using var anchor = new Panel { Size = new Size(1280, 720) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            hub.ApplyState(ParseOutcome(stageName:"被终结者占领的诺亚前线基地兵工厂"));
            var server = new XmlSocketServer(new MessageRouter());
            server.SetStageObjectiveHandler(hub);
            Bitmap Render(int value)
            {
                Assert.True(server.HandleStageWaveFastLane($"#|run.hub.1|10|10|2|10|12|90|{value}|0|100|{value}|timed|10|10"));
                var rect = hub.ScreenBounds;
                var image = new Bitmap(rect.Width, rect.Height);
                using var g = Graphics.FromImage(image);
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
                hub.Paint(g, 1, rect.Location);
                return image;
            }
            using var before = Render(22);
            using var after = Render(11);
            Assert.Equal(before.Size, after.Size);
            int changed = 0;
            // 前 55% 覆盖关名、难度及图号，跳过底部随进度变化的分段线。
            for (int y = 0; y < before.Height - 4; y++)
            for (int x = 0; x < before.Width; x++)
            {
                if (before.GetPixel(x, y) == after.GetPixel(x, y)) continue;
                Assert.True(x >= before.Width * 0.55, $"Unexpected layout change at {x}/{y}");
                changed++;
            }
            Assert.True(changed > 20);
        });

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

            // 旧版单图单波缺乏关卡身份，保持兼容。已协商的子图走 W#。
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

            // 复活成功回到 victory + alive：动作切换为普通结算返回（且允许绑 Enter）
            hub.ApplyState(ParseOutcome(outcome: "victory", life: "alive", reviveAllowed: false, reviveCoins: 2, revision: 3));
            Assert.True(hub.RequestsStageDecision);
            Assert.Equal(new[] { "结算并返回" }, hub.StageActionLabelsForTest);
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
        public void InlineDeliveryUsesTheClickedRowWhileEnterAlwaysReturnsNormally() => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var returns = new List<(string runId, int rev, string token, string choiceId)>();
            var intents = new List<string>();
            hub.ReturnRequested += (r, rev, tok, cid) => returns.Add((r, rev, tok, cid));
            hub.IntentRequested += (intent, _, _) => intents.Add(intent);
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true,
                returnOptions: HubReturnOptions(count: 7), revision: 4));
            Assert.Equal(new[] { "结算并返回" }, hub.StageActionLabelsForTest);
            Assert.Equal(3, hub.TotalReturnPagesForTest);
            Rectangle primary = hub.StageActionBoundsForTest(0);
            hub.Tick(700);
            Action oldEnter = hub.CaptureKeyboardAction(13);
            Assert.NotNull(oldEnter);

            Rectangle footer = hub.InlineReturnFooterBoundsForTest();
            Point next = new Point(footer.Right - footer.Width / 6, Center(footer).Y);
            ClickAt(hub, next);
            Assert.Equal(1, hub.ReturnPageForTest);
            Assert.Equal(primary, hub.StageActionBoundsForTest(0));
            oldEnter(); // 翻页必须废弃旧回调，不能重放普通返回。
            Assert.Empty(intents);
            Assert.Null(hub.CaptureKeyboardAction(13));

            Rectangle row = hub.InlineReturnRowBoundsForTest(1);
            Point body = new Point(row.Left + 4, Center(row).Y);
            Assert.True(hub.TryHitTest(body)); // 正文阻止穿透，但不选择或离场。
            ClickAt(hub, body);
            Assert.Empty(returns);
            Assert.Empty(intents);
            Point action = Center(hub.InlineReturnActionBoundsForTest(1));
            INativeHudPointerSnapshot pointer = hub;
            object captured = pointer.CapturePointerTarget(action);
            Assert.NotNull(captured);
            Assert.Equal(captured, pointer.CapturePointerTarget(action));

            ClickAt(hub, action); // 鼠标新点击无需等键盘的 700 ms。
            Assert.Equal(("run.hub.1", 4, "tok.options", "task.5"), Assert.Single(returns));
            Assert.Null(hub.CaptureKeyboardAction(13));
            ClickAt(hub, action);
            ClickAt(hub, Center(primary));
            Assert.Single(returns);
            Assert.Empty(intents);
            ClickAt(hub, next);
            Assert.Equal(1, hub.ReturnPageForTest); // 在途不允许换目标。

            hub.OnIntentSendFailed("confirm_return", "run.hub.1", 4);
            Assert.NotNull(hub.SendFailureBannerForTest);
            oldEnter();
            Assert.Empty(intents); // 失败不自动执行或重放普通返回。
            ClickAt(hub, action);
            Assert.Equal(2, returns.Count); // 明确未送出后，只接受玩家的新点击。
            hub.OnIntentSendFailed("confirm_return", "run.hub.1", 4);
            ClickAt(hub, next);
            Assert.Equal(2, hub.ReturnPageForTest);
            Assert.NotEqual(captured, pointer.CapturePointerTarget(action));
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true, revision: 5,
                returnOptions: HubReturnOptions(count: 7, token: "tok.updated")));
            Assert.Equal(0, hub.ReturnPageForTest);
            Assert.Equal(primary, hub.StageActionBoundsForTest(0));
            hub.Tick(700);
            hub.CaptureKeyboardAction(13)();
            Assert.Equal(new[] { "return_base" }, intents);
            Assert.Equal(2, returns.Count);
        });

        [Theory]
        [InlineData(0, "task.1")]
        [InlineData(1, "task.2")]
        [InlineData(2, "task.3")]
        public void EveryVisibleDeliveryButtonUsesExactTaskEvenAtTheSameDestination(int row, string choice) => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            var wire = new List<JObject>();
            using var bridge = new StageOutcomeTask(raw => { wire.Add(JObject.Parse(raw.TrimEnd('\0'))); return true; }, hub);
            hub.SetReady();
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true, revision: 6,
                returnOptions: HubReturnOptions(count: 3, sameDestination: true)));
            Assert.Null(hub.CaptureKeyboardAction(13));
            ClickAt(hub, Center(hub.InlineReturnActionBoundsForTest(row)));
            JObject sent = Assert.Single(wire);
            Assert.Equal("confirm_return", (string)sent["intent"]);
            Assert.Equal("run.hub.1", (string)sent["runId"]);
            Assert.Equal(6, (int)sent["expectedRevision"]);
            Assert.Equal("tok.options", (string)sent["choicesToken"]);
            Assert.Equal(choice, (string)sent["choiceId"]);
        });

        [Theory]
        [InlineData("run")]
        [InlineData("revision")]
        [InlineData("token")]
        [InlineData("choice")]
        [InlineData("page")]
        [InlineData("action")]
        public void DeliveryPressCannotCrossAnyAuthorityOrActionBoundary(string changed) => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            var wire = new List<JObject>();
            using var bridge = new StageOutcomeTask(raw => { wire.Add(JObject.Parse(raw.TrimEnd('\0'))); return true; }, hub);
            hub.SetReady();
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true,
                returnOptions: HubReturnOptions(count: 7)));
            Point point = Center(hub.InlineReturnActionBoundsForTest(1));
            var mouse = new MouseEventArgs(MouseButtons.Left, 1, point.X, point.Y, 0);
            INativeHudPointerSnapshot pointer = hub;
            object before = pointer.CapturePointerTarget(point);
            hub.OnMouseEvent(mouse, MouseEventKind.Down);
            if (changed == "page")
            {
                Rectangle footer = hub.InlineReturnFooterBoundsForTest();
                ClickAt(hub, new Point(footer.Right - footer.Width / 6, Center(footer).Y));
                Assert.Equal(1, hub.ReturnPageForTest);
            }
            else
            {
                JObject options = HubReturnOptions(count: 7, token: changed == "token" ? "new.token" : "tok.options");
                if (changed == "choice") options["choices"][1]["id"] = "replacement.task";
                hub.ApplyState(ParseOutcome(runId: changed == "run" ? "new.run" : "run.hub.1",
                    revision: changed == "revision" ? 2 : 1, outcome: changed == "action" ? "failure" : "victory",
                    canSelectReturn: changed != "action", returnOptions: changed == "action" ? null : options));
            }
            Assert.NotEqual(before, pointer.CapturePointerTarget(point));
            hub.OnMouseEvent(mouse, MouseEventKind.Up);
            hub.OnMouseEvent(mouse, MouseEventKind.Click);
            Assert.Empty(wire);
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

        [Theory]
        [InlineData("none", 0, 5)]
        [InlineData("loading", 0, 5)]
        [InlineData("error", 0, 5)]
        [InlineData("ready", 0, 5)]
        [InlineData("ready", 1, 5)]
        [InlineData("ready", 7, 5)]
        [InlineData("none", 0, 3)]
        public void OrdinaryVictoryEnterOnlyReturnsAcrossDeliveryStates(string status, int count, int protocol) => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            var wire = new List<JObject>();
            using var bridge = new StageOutcomeTask(raw => { wire.Add(JObject.Parse(raw.TrimEnd('\0'))); return true; }, hub);
            hub.SetReady();
            StageOutcomeState state = ParseOutcome(outcome: "victory", canSelectReturn: status != "none" || protocol < 4,
                returnOptions: HubReturnOptions(status, count), protocol: protocol);
            hub.ApplyState(state);
            Assert.Equal("关卡已突破", StageHubWidget.StageDecisionTitle(state));
            Assert.Equal(new[] { "结算并返回" }, hub.StageActionLabelsForTest);
            if (count > 0 || protocol == 3)
                Assert.Contains("前往交付也会结算", StageHubWidget.StageDecisionSubtitle(state));
            hub.Tick(699);
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.Tick(1);
            Assert.Equal("return", hub.PrimaryHotkeyActionIdForTest);
            Action enter = hub.CaptureKeyboardAction(13);
            Assert.NotNull(enter);
            enter(); enter();
            JObject sent = Assert.Single(wire);
            Assert.Equal("return_base", (string)sent["intent"]);
            Assert.Null(sent["choiceId"]);
            Assert.Null(hub.CaptureKeyboardAction(13));
        });

        [Theory]
        [InlineData(800, 450, false)]
        [InlineData(800, 450, true)]
        [InlineData(1024, 576, false)]
        [InlineData(1024, 576, true)]
        [InlineData(1600, 900, false)]
        [InlineData(1600, 900, true)]
        public void OrdinaryReturnBoundsStayFixedAcrossListsPagesKeycapsAndPickupUpdates(int width, int height, bool header) => Sta(() =>
        {
            RuntimeFontCatalog.Configure(Root());
            using var form = new Form { ClientSize = new Size(width, height), AutoScaleMode = AutoScaleMode.None };
            using var anchor = new Panel { Dock = DockStyle.Fill };
            form.Controls.Add(anchor); _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            if (header)
            {
                Assert.True(StageWaveSnapshot.TryParseV2("2|2|3|0|0|0|5|0|wave|0|0", out _, out var wave));
                hub.ApplyWaveUpdate(wave);
            }
            hub.ApplyState(ParseOutcome(outcome: "victory"));
            Rectangle expected = hub.StageActionBoundsForTest(0);
            var intents = new List<string>();
            hub.IntentRequested += (intent, _, _) => intents.Add(intent);
            int revision = 2;
            foreach (string status in new[] { "none", "loading", "error", "ready" })
            foreach (int count in status == "ready" ? new[] { 0, 1, 3, 7 } : new[] { 0 })
            foreach (bool blocked in new[] { false, true })
            {
                int previousPage = hub.ReturnPageForTest;
                var state = ParseOutcome(outcome: "victory", canSelectReturn: status != "none", revision: revision++,
                    enterHotkeyBlocked: blocked, returnOptions: HubReturnOptions(status, count,
                        token: $"layout.{status}.{count}", longText: true));
                hub.ApplyState(state);
                // 内容变化使用新 token；同一列表只切换键帽时保留用户所在页。
                Assert.Equal(blocked ? previousPage : 0, hub.ReturnPageForTest);
                Assert.Equal(expected, hub.StageActionBoundsForTest(0));
                Assert.True(hub.TryHitTest(Center(expected)));
                hub.Tick(700);
                Assert.Equal(expected, hub.StageActionBoundsForTest(0));
                if (count > 0)
                {
                    Rectangle row = hub.InlineReturnRowBoundsForTest(0);
                    Assert.True(row.Top > expected.Bottom);
                    Assert.True(row.Contains(hub.InlineReturnActionBoundsForTest(0)));
                }
                if (count > 3)
                {
                    Rectangle footer = hub.InlineReturnFooterBoundsForTest();
                    Point next = new Point(footer.Right - footer.Width / 6, Center(footer).Y);
                    var mouse = new MouseEventArgs(MouseButtons.Left, 1, next.X, next.Y, 0);
                    int pageBeforeClick = hub.ReturnPageForTest;
                    hub.OnMouseEvent(mouse, MouseEventKind.Move);
                    hub.OnMouseEvent(mouse, MouseEventKind.Down);
                    Assert.Equal(pageBeforeClick, hub.ReturnPageForTest);
                    hub.OnMouseEvent(mouse, MouseEventKind.Up);
                    Assert.Equal(pageBeforeClick, hub.ReturnPageForTest);
                    hub.OnMouseEvent(mouse, MouseEventKind.Click);
                    Assert.Equal(pageBeforeClick + 1, hub.ReturnPageForTest);
                    hub.OnMouseEvent(mouse, MouseEventKind.Click); // 无新 Down 的重复 Click 不得再翻页。
                    Assert.Equal(pageBeforeClick + 1, hub.ReturnPageForTest);
                    Assert.Equal(expected, hub.StageActionBoundsForTest(0));
                    Assert.True(hub.ScreenBounds.Contains(hub.InlineReturnFooterBoundsForTest()));
                    if (blocked)
                    {
                        Rectangle bounds = hub.ScreenBounds;
                        using var bitmap = new Bitmap(bounds.Width, bounds.Height);
                        using var graphics = Graphics.FromImage(bitmap);
                        hub.Paint(graphics, 1, bounds.Location); // 长文本与窄比例走实际绘制闭包。
                    }
                }
                int before = intents.Count;
                ClickAt(hub, Center(expected));
                Assert.Equal(before + 1, intents.Count);
                Assert.Equal("return_base", intents[intents.Count - 1]);
            }
        });

        [Theory]
        [InlineData(2)]
        [InlineData(3)]
        [InlineData(4)]
        [InlineData(5)]
        public void RevivingSuspendsRetryEvenIfTheNextProjectionIsLate(int protocol) => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var intents = new List<string>();
            hub.IntentRequested += (intent, _, rev) => intents.Add(intent + ":" + rev);
            StageOutcomeState Status(string life, int revision) => ParseOutcome(outcome: "victory",
                life: life, settlement: "stashed", returnFailure: "save_failed",
                canReturnBase: true, revision: revision, protocol: protocol);
            hub.ApplyState(Status("dead", 1));
            hub.Tick(700);
            var oldKey = hub.CaptureKeyboardAction(13);
            Assert.NotNull(oldKey);
            var point = Center(hub.StageActionBoundsForTest(0));
            var transient = Status("reviving", 2);
            hub.ApplyState(transient);
            hub.Tick(3000);
            oldKey();
            Assert.Equal("正在复活…", StageHubWidget.StageDecisionTitle(transient));
            Assert.Empty(hub.StageActionLabelsForTest);
            Assert.Null(hub.CaptureKeyboardAction(13));
            Assert.False(hub.TryClickVictoryReturnForAgent());
            Assert.False(hub.TryHitTest(point));
            ClickAt(hub, point);
            Assert.Empty(intents);
            hub.ApplyState(Status("alive", 3));
            hub.Tick(699);
            Assert.Null(hub.CaptureKeyboardAction(13));
            hub.Tick(1);
            hub.CaptureKeyboardAction(13)();
            Assert.Equal(new[] { "return_base:3" }, intents);
        });

        [Fact]
        public void EmptyChoicesUseCompactHeightUntilPickupAndNeverPromiseAnOrigin() => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var suppressed = ParseOutcome(outcome: "victory");
            hub.ApplyState(suppressed);
            Assert.DoesNotContain("原处", StageHubWidget.StageDecisionSubtitle(suppressed));
            int height = hub.ComputeHeightBase();
            var button = hub.StageActionBoundsForTest(0);
            int revision = 1;
            foreach (var (status, count) in new[] { ("loading", 0), ("ready", 0), ("ready", 1), ("ready", 0), ("error", 0) })
            {
                hub.ApplyState(ParseOutcome(outcome: "victory", revision: ++revision,
                    canSelectReturn: true, returnOptions: HubReturnOptions(status, count, token: "list." + revision)));
                Assert.Equal(button, hub.StageActionBoundsForTest(0));
                Assert.Equal(count > 0 || status == "error", hub.ComputeHeightBase() > height);
                if (count > 0) Assert.True(hub.TryHitTest(Center(hub.InlineReturnActionBoundsForTest(0))));
                if (status == "ready" && count == 0)
                    Assert.False(hub.TryHitTest(Center(hub.InlineReturnFooterBoundsForTest())));
            }
        });

        [Fact]
        public void ConfirmingAndExplicitRefreshKeepReturnMutuallyExclusive() => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var intents = new List<string>();
            hub.IntentRequested += (intent, _, _) => intents.Add(intent);
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true,
                returnOptions: HubReturnOptions("confirming", 1)));
            hub.Tick(700);
            Assert.False(hub.StageActionEnabledForTest(0));
            Assert.Null(hub.CaptureKeyboardAction(13));
            ClickAt(hub, Center(hub.StageActionBoundsForTest(0)));
            Assert.Empty(intents);
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true, revision: 2,
                returnOptions: HubReturnOptions("error", 0)));
            ClickAt(hub, Center(hub.InlineReturnFooterBoundsForTest()));
            Assert.Equal(new[] { "refresh_return" }, intents);
            Assert.Null(hub.CaptureKeyboardAction(13));
            ClickAt(hub, Center(hub.StageActionBoundsForTest(0)));
            Assert.Single(intents);
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true, revision: 3, protocol: 3));
            ClickAt(hub, Center(hub.InlineReturnFooterBoundsForTest()));
            Assert.Equal(new[] { "refresh_return", "select_return" }, intents);
        });

        [Fact]
        public void RealKeyboardEdgesKeepArmingPriorityAndHeldEnterFromReplayingReturn() => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            hub.SetReady();
            var intents = new List<string>();
            hub.IntentRequested += (intent, _, _) => intents.Add(intent);
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true,
                returnOptions: HubReturnOptions(count: 1)));
            var pending = new Queue<Action>();
            var authority = R1UiAdapterTests.StartGameAuthority();
            using var hook = new KeyboardHook();
            hook.BindPassiveInput(authority, () => true, action => pending.Enqueue(action));
            hook.LiveForegroundProbeForTests = () => true;
            var physical = new HashSet<int>();
            hook.ReadAsyncKeyState = key => physical.Contains(key) ? unchecked((short)0x8000) : (short)0;
            hook.SetStageHubKeyProbe(hub.CaptureKeyboardAction);
            void Drain() { while (pending.Count > 0) pending.Dequeue()(); }
            bool Edge(uint key, bool down)
            {
                bool result = KeyboardHookStateTests.Edge(hook, key, down);
                if (down) physical.Add((int)key); else physical.Remove((int)key);
                return result;
            }

            Assert.False(Edge(13, true)); // 未布防前已经按住的回车不能在 700ms 后自动接管。
            hub.Tick(700);
            Assert.False(Edge(13, true));
            Assert.False(Edge(13, false));
            Drain(); Assert.Empty(intents);
            Assert.False(Edge(87, true)); Assert.False(Edge(87, false)); // 移动键继续给游戏。
            Assert.True(Edge(13, true));
            Assert.NotEmpty(pending);
            hub.ApplyState(ParseOutcome(outcome: "victory", canSelectReturn: true, revision: 2,
                returnOptions: HubReturnOptions(count: 2, token: "pickup.update")));
            hub.Tick(700);
            Drain(); Assert.Empty(intents); // 已捕获但尚未执行的旧 revision 不可重放。
            Assert.True(Edge(13, false));
            Assert.True(Edge(13, true));
            Drain(); Assert.Equal(new[] { "return_base" }, intents);
            hub.OnIntentSendFailed("return_base", "run.hub.1", 2);
            hub.Tick(700);
            for (int i = 0; i < 3; i++) Assert.True(Edge(13, true));
            Drain(); Assert.Single(intents); // 即使锁已解除，长按也不重发。
            Assert.True(Edge(13, false));

            int dialogue = 0;
            hook.SetDialogueKeyProbe(key => key == 13 ? () => dialogue++ : null);
            Assert.True(Edge(13, true));
            Drain(); Assert.Equal(1, dialogue); Assert.Single(intents);
            Assert.True(Edge(13, false));
            hook.SetDialogueKeyProbe(null);
            Assert.True(Edge(13, true));
            Drain(); Assert.Equal(new[] { "return_base", "return_base" }, intents);
            Assert.True(Edge(13, false));
            hub.OnIntentSendFailed("return_base", "run.hub.1", 2);
            hub.Tick(700);
            Assert.NotNull(hub.CaptureKeyboardAction(13));
            const string endpoint = "stagehub.test.editor";
            Assert.NotNull(authority.AcquireText(endpoint, authority.NextInstanceGeneration(endpoint),
                new(authority.CurrentSessionId, (IntPtr)1, (IntPtr)2, 1, true)));
            Assert.True(hook.TextInputActive);
            Assert.False(Edge(13, true)); Assert.False(Edge(13, false));
            Drain(); Assert.Equal(2, intents.Count);
        });

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void UnknownDeliveryOnlyQueriesAndNeverFallsBackToOrdinaryReturn(bool throwOnWrite) => Sta(() =>
        {
            using var anchor = new Panel { Size = new Size(1024, 576) };
            _ = anchor.Handle;
            using var hub = new StageHubWidget(anchor);
            var wire = new List<JObject>();
            using var bridge = new StageOutcomeTask(raw => {
                var command = JObject.Parse(raw.TrimEnd('\0')); wire.Add(command);
                if (throwOnWrite && (string)command["intent"] == "confirm_return") throw new IOException();
                return true;
            }, hub);
            hub.SetOverlayOcclusionProbes(null, null, bridge.RequestAuthoritativeSync);
            hub.SetReady();
            var ready = ParseOutcome(outcome: "victory", canSelectReturn: true,
                returnOptions: HubReturnOptions(count: 2));
            hub.ApplyState(ready);
            hub.Tick(700);
            Action oldEnter = hub.CaptureKeyboardAction(13);
            ClickAt(hub, Center(hub.InlineReturnActionBoundsForTest(1)));
            Assert.Equal("confirm_return", (string)Assert.Single(wire)["intent"]);
            oldEnter();
            hub.ApplyState(ready); // 点击前已排队的同版广播不解除未知写锁。
            hub.Tick(2500); hub.Tick(5000);
            Assert.True(hub.HasInflightIntentForTest);
            Assert.Null(hub.CaptureKeyboardAction(13));
            ClickAt(hub, Center(hub.StageActionBoundsForTest(0)));
            Assert.Equal(3, wire.Count);
            Assert.Equal("stageOutcomeSync", (string)wire[1]["action"]);
            Assert.Equal("stageOutcomeSync", (string)wire[2]["action"]);
            Assert.Equal((string)wire[1]["syncId"], (string)wire[2]["syncId"]);
            Assert.DoesNotContain(wire, command => (string)command["intent"] == "return_base");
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
            bool enterHotkeyBlocked = false, string syncId = null, int protocol = 5, string stageName = "废弃地铁")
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
                    ["v"] = protocol,
                    ["runId"] = runId,
                    ["revision"] = revision,
                    ["stageName"] = stageName,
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
            if (protocol < 5) ((JObject)message["payload"]).Remove("enterHotkeyBlocked");
            if (protocol < 4) ((JObject)message["payload"]).Remove("returnOptions");
            if (protocol < 3) ((JObject)message["payload"]).Remove("canSelectReturn");
            if (syncId != null) message["payload"]["syncId"] = syncId;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var state, out string error), error);
            return state;
        }

        private static JObject HubReturnOptions(string status = "ready", int count = 0,
            string token = "tok.options", bool sameDestination = false, bool longText = false)
        {
            var choices = new JArray();
            for (int i = 1; i <= count; i++)
                choices.Add(new JObject {
                    ["id"] = "task." + i,
                    ["locationName"] = longText ? new string('地', 90) : sameDestination ? "同一基地" : "基地" + i,
                    ["npcName"] = longText ? new string('人', 90) : sameDestination ? "同一交付人" : "NPC" + i,
                    ["taskName"] = longText ? new string('任', 250) : "任务" + i
                });
            return new JObject { ["status"] = status, ["token"] = status == "none" ? "" : token, ["choices"] = choices };
        }

        private static Point Center(Rectangle rectangle) =>
            new Point(rectangle.Left + rectangle.Width / 2, rectangle.Top + rectangle.Height / 2);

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
            public StageLocationSnapshot Location;
            public void ApplyStageLocation(StageLocationSnapshot location) => Location = location;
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
