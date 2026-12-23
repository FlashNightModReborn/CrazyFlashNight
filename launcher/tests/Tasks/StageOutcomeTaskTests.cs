using System;
using System.Collections.Generic;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public sealed class StageOutcomeTaskTests
    {
        private sealed class FakePresenter : IStageOutcomePresenter, IStageOutcomeIntentFeedback
        {
            public event Action<string, string, int> IntentRequested;
            public int ReadyCalls;
            public int ResetCalls;
            public readonly List<StageOutcomeState> States =
                new List<StageOutcomeState>();
            public readonly List<(string Intent, string RunId, int Revision)> FailedSends =
                new List<(string, string, int)>();

            public void SetReady() { ReadyCalls++; }
            public void ApplyState(StageOutcomeState state) { States.Add(state); }
            public void ResetState() { ResetCalls++; }
            public void OnIntentSendFailed(string intent, string runId, int expectedRevision)
            {
                FailedSends.Add((intent, runId, expectedRevision));
            }

            public void Raise(string intent, string runId, int revision)
            {
                Action<string, string, int> handler = IntentRequested;
                if (handler != null) handler(intent, runId, revision);
            }

        }

        private static JObject Message(string outcome = "victory")
        {
            return new JObject
            {
                ["task"] = "stage_outcome",
                ["payload"] = new JObject
                {
                    ["v"] = 1,
                    ["runId"] = "run.task.1",
                    ["revision"] = 4,
                    ["stageName"] = "测试关卡",
                    ["difficulty"] = "挑战",
                    ["outcome"] = outcome,
                    ["life"] = "dead",
                    ["activeFrames"] = 3723,
                    ["reviveCoins"] = 2,
                    ["reviveAllowed"] = true,
                    ["reviveBlockedReason"] = "",
                    ["canReturnBase"] = true,
                    ["settlement"] = "none",
                    ["remainingRewards"] = 0
                }
            };
        }

        private static JObject WarlordStart(string runId, string callId)
        {
            return new JObject
            {
                ["task"] = "warlord_stage_start",
                ["payload"] = new JObject
                {
                    ["binding"] = new JObject
                    {
                        ["schema"] = WarlordStageTask.BindingSchema,
                        ["runId"] = runId,
                        ["subStageId"] = "sub.task.1",
                        ["scenarioRef"] = WarlordStageTask.AllowedScenarioRef,
                        ["callId"] = callId,
                        ["revision"] = 0
                    },
                    ["playerAvatarPortrait"] = new JObject
                    {
                        ["schema"] = WarlordStageTask.PlayerAvatarPortraitSchema,
                        ["gender"] = "男",
                        ["face"] = "",
                        ["hair"] = "",
                        ["equipment"] = new JObject
                        {
                            ["head"] = "",
                            ["body"] = "",
                            ["hand"] = "",
                            ["leg"] = "",
                            ["foot"] = "",
                            ["neck"] = ""
                        }
                    }
                }
            };
        }

        private static JObject OuterCancellation(JObject binding)
        {
            return new JObject
            {
                ["task"] = WarlordStageTask.OuterCancellationTaskName,
                ["payload"] = new JObject
                {
                    ["schema"] = WarlordStageTask.OuterCancellationSchema,
                    ["binding"] = binding.DeepClone(),
                    ["reasonCode"] = "stage.parent-return-base"
                }
            };
        }

        [Fact]
        public void ValidState_IsAppliedButNeverAcknowledgedAsNewAuthority()
        {
            var sent = new List<string>();
            var overlay = new FakePresenter();
            using (var task = new StageOutcomeTask(
                payload => { sent.Add(payload); return true; }, overlay))
            {
                Assert.Null(task.Handle(Message()));
                Assert.Single(overlay.States);
                Assert.Equal("victory", overlay.States[0].Outcome);
                Assert.Empty(sent);

                JObject malformed = Message();
                malformed["payload"]["rewardAuthority"] = true;
                Assert.Null(task.Handle(malformed));
                Assert.Single(overlay.States);
                Assert.Empty(sent);
            }
        }

        [Theory]
        [InlineData("victory")]
        [InlineData("failure")]
        [InlineData("retreat")]
        public void GenericTerminalDoesNotRetireWarlordOwner_OuterCancellationDoes(
            string outcome)
        {
            var overlay = new FakePresenter();
            var owner = new WarlordStageTask(delegate { return true; });
            int opens = 0;
            string firstPanel = null;
            owner.SetOpenHandler(delegate(
                JObject binding,
                JObject portrait,
                JObject resume,
                string panelInstanceId,
                Func<bool> executionGate,
                Action<PanelHostController.TrackedOpenOutcome> completed)
            {
                opens++;
                if (firstPanel == null) firstPanel = panelInstanceId;
                Assert.True(executionGate());
                completed(PanelHostController.TrackedOpenOutcome.OpenPosted);
                return true;
            });
            JObject start = WarlordStart("run.task.1", "call.task.1");
            owner.HandleStart(start);
            Assert.True(owner.IsPanelReadyForGameplay(firstPanel));

            using (var task = new StageOutcomeTask(payload => true, overlay))
            {
                task.Handle(Message(outcome));
            }

            Assert.True(owner.IsPanelReadyForGameplay(firstPanel));
            owner.HandleOuterCancellation(
                OuterCancellation((JObject)start["payload"]["binding"]));
            Assert.False(owner.IsPanelReadyForGameplay(firstPanel));
            Assert.Equal(1, opens);
        }

        [Fact]
        public void LateGenericTerminalAfterOuterCancellation_CannotRetireFreshRun()
        {
            var overlay = new FakePresenter();
            var owner = new WarlordStageTask(delegate { return true; });
            string panel = null;
            owner.SetOpenHandler(delegate(
                JObject binding,
                JObject portrait,
                JObject resume,
                string panelInstanceId,
                Func<bool> executionGate,
                Action<PanelHostController.TrackedOpenOutcome> completed)
            {
                panel = panelInstanceId;
                Assert.True(executionGate());
                completed(PanelHostController.TrackedOpenOutcome.OpenPosted);
                return true;
            });
            JObject oldStart = WarlordStart("run.task.1", "call.task.1");
            owner.HandleStart(oldStart);
            owner.HandleOuterCancellation(
                OuterCancellation((JObject)oldStart["payload"]["binding"]));

            owner.HandleStart(WarlordStart("run.task.fresh", "call.task.fresh"));
            string freshPanel = panel;
            Assert.True(owner.IsPanelReadyForGameplay(freshPanel));

            using (var task = new StageOutcomeTask(payload => true, overlay))
                task.Handle(Message("victory"));

            Assert.True(owner.IsPanelReadyForGameplay(freshPanel));
        }

        [Fact]
        public void ObservationCorrelatesIntentWithoutChangingSchemaOrReplayingFailedSend()
        {
            var rows = new List<string>();
            var sent = new List<JObject>();
            var presenter = new FakePresenter();
            CF7Launcher.Diagnostic.FocusTrace.Start(rows.Add, false);
            try
            {
                using (var task = new StageOutcomeTask(payload => {
                    sent.Add(JObject.Parse(payload.TrimEnd('\0')));
                    return false;
                }, presenter))
                {
                    task.SetReady();
                    using (CF7Launcher.Diagnostic.FocusTrace.UseGesture("hud.fixture"))
                        presenter.Raise("return_base", "run.fixture", 7);
                }
                CF7Launcher.Diagnostic.FocusTrace.Flush();
                Assert.Equal(3, sent.Count);
                Assert.Equal("stageOutcomeObserve", (string)sent[0]["action"]);
                Assert.Equal("stageOutcomeSync", (string)sent[1]["action"]);
                Assert.Equal(7, sent[2].Count);
                Assert.Null(sent[2]["gestureId"]);
                Assert.Null(sent[2]["session"]);
                string trace = string.Join("\n", rows);
                Assert.Contains((string)sent[2]["intentId"], trace);
                Assert.Contains("hud.fixture", trace);
                Assert.Contains("\"sent\":false", trace);
            }
            finally { CF7Launcher.Diagnostic.FocusTrace.Stop(); }
        }

        [Fact]
        public void RollingObservationUsesV2ControlWithoutChangingBusinessEnvelope()
        {
            var sent = new List<JObject>();
            var presenter = new FakePresenter();
            CF7Launcher.Diagnostic.FocusTrace.Start(_ => { }, false, true);
            try
            {
                using (var task = new StageOutcomeTask(payload => {
                    sent.Add(JObject.Parse(payload.TrimEnd('\0'))); return true;
                }, presenter))
                {
                    task.SetReady();
                    presenter.Raise("return_base", "run.fixture", 7);
                }
                Assert.Equal(2, (int)sent[0]["v"]);
                Assert.Equal("rolling", (string)sent[0]["mode"]);
                Assert.Equal(5, sent[0].Count);
                Assert.Equal(7, sent[2].Count);
                Assert.Null(sent[2]["mode"]);
            }
            finally { CF7Launcher.Diagnostic.FocusTrace.Stop(); }
        }

        [Fact]
        public void ReadyAndAllowedIntents_EmitExactNullTerminatedCommands()
        {
            var sent = new List<string>();
            var overlay = new FakePresenter();
            using (var task = new StageOutcomeTask(
                payload => { sent.Add(payload); return true; }, overlay))
            {
                task.SetReady();
                Assert.Equal(1, overlay.ReadyCalls);
                Assert.Single(sent);
                Assert.EndsWith("\0", sent[0]);
                Assert.Equal(new JObject
                {
                    ["task"] = "cmd",
                    ["action"] = "stageOutcomeSync",
                    ["v"] = 5
                }, JObject.Parse(sent[0].TrimEnd('\0')));
                overlay.Raise("revive", "run.task.1", 4);
                overlay.Raise("return_base", "run.task.1", 4);
                overlay.Raise("select_return", "run.task.1", 4);
                overlay.Raise("resume_rewards", "run.task.1", 4);
                Assert.Equal(5, sent.Count);
                var ids = new HashSet<string>(StringComparer.Ordinal);
                for (int i = 1; i < sent.Count; i++)
                {
                    Assert.EndsWith("\0", sent[i]);
                    JObject command = JObject.Parse(sent[i].TrimEnd('\0'));
                    Assert.Equal(7, command.Count);
                    Assert.Equal("cmd", command.Value<string>("task"));
                    Assert.Equal("stageOutcomeAction", command.Value<string>("action"));
                    Assert.Equal(2, command.Value<int>("v"));
                    Assert.Equal("run.task.1", command.Value<string>("runId"));
                    Assert.Equal(4, command.Value<int>("expectedRevision"));
                    Assert.True(ids.Add(command.Value<string>("intentId")));
                }
                Assert.Equal("revive", JObject.Parse(sent[1].TrimEnd('\0')).Value<string>("intent"));
                Assert.Equal("return_base", JObject.Parse(sent[2].TrimEnd('\0')).Value<string>("intent"));
                Assert.Equal("select_return", JObject.Parse(sent[3].TrimEnd('\0')).Value<string>("intent"));
                Assert.Equal("resume_rewards", JObject.Parse(sent[4].TrimEnd('\0')).Value<string>("intent"));
            }
        }

        [Fact]
        public void InvalidIntentAndDisposedTask_AreZeroSend()
        {
            var sent = new List<string>();
            var overlay = new FakePresenter();
            var task = new StageOutcomeTask(
                payload => { sent.Add(payload); return true; }, overlay);

            overlay.Raise("continue", "run.task.1", 4);
            overlay.Raise("revive", "", 4);
            overlay.Raise("revive", "run.task.1", 0);
            Assert.Empty(sent);

            task.Dispose();
            overlay.Raise("revive", "run.task.1", 4);
            task.SetReady();
            task.Handle(Message());
            Assert.Empty(sent);
            Assert.Empty(overlay.States);
        }

        [Fact]
        public void TransportDisconnect_ClearsStaleOverlayExactlyWhileAlive()
        {
            var overlay = new FakePresenter();
            var task = new StageOutcomeTask(payload => true, overlay);

            task.HandleTransportDisconnected();
            Assert.Equal(1, overlay.ResetCalls);

            task.Dispose();
            task.HandleTransportDisconnected();
            Assert.Equal(1, overlay.ResetCalls);
        }

        [Fact]
        public void ZeroRewardPendingReport_IsAppliedAndCanRequestResume()
        {
            var sent = new List<string>();
            var overlay = new FakePresenter();
            JObject message = Message();
            message["payload"]["outcome"] = "failure";
            message["payload"]["life"] = "alive";
            message["payload"]["reviveAllowed"] = false;
            message["payload"]["reviveCoins"] = 0;
            message["payload"]["settlement"] = "rewards_pending";
            message["payload"]["remainingRewards"] = 0;
            message["payload"]["canReturnBase"] = false;

            using (var task = new StageOutcomeTask(
                payload => { sent.Add(payload); return true; }, overlay))
            {
                task.Handle(message);
                Assert.Single(overlay.States);
                Assert.True(overlay.States[0].ShouldDisplay);
                Assert.Equal(0, overlay.States[0].RemainingRewards);

                overlay.Raise("resume_rewards", "run.task.1", 4);
                Assert.Single(sent);
                JObject command = JObject.Parse(sent[0].TrimEnd('\0'));
                Assert.Equal("stageOutcomeAction", command.Value<string>("action"));
                Assert.Equal("resume_rewards", command.Value<string>("intent"));
                Assert.Equal("run.task.1", command.Value<string>("runId"));
                Assert.Equal(4, command.Value<int>("expectedRevision"));
            }
        }

        [Theory]
        [InlineData(2, true)]
        [InlineData(3, true)]
        [InlineData(4, true)]
        [InlineData(5, true)]
        [InlineData(2, false)]
        [InlineData(3, false)]
        [InlineData(4, false)]
        [InlineData(5, false)]
        public void DurableStashThenFadeFailure_ReachesPresenterWithoutSendingAnotherTransaction(int version, bool canRetry)
        {
            var sent = new List<string>();
            var overlay = new FakePresenter();
            JObject message = Message();
            JObject payload = (JObject)message["payload"];
            payload["v"] = version;
            payload["life"] = "alive";
            payload["reviveAllowed"] = false;
            payload["returnFailure"] = "";
            if (version >= 3) payload["canSelectReturn"] = false;
            if (version >= 4) payload["returnOptions"] = new JObject {
                ["status"] = "none", ["token"] = "", ["choices"] = new JArray()
            };
            if (version >= 5) payload["enterHotkeyBlocked"] = false;
            using var task = new StageOutcomeTask(wire => { sent.Add(wire); return true; }, overlay);
            task.Handle(message);
            payload["revision"] = 5;
            payload["settlement"] = "stashed";
            payload["canReturnBase"] = false;
            task.Handle(message);
            payload["revision"] = 6;
            payload["returnFailure"] = "transition_failed";
            payload["canReturnBase"] = canRetry;
            task.Handle(message);

            Assert.Equal(3, overlay.States.Count);
            Assert.All(overlay.States, state => Assert.Equal("run.task.1", state.RunId));
            Assert.Equal(new[] { 4, 5, 6 }, overlay.States.ConvertAll(state => state.Revision));
            Assert.True(overlay.States[0].ShouldDisplay);
            Assert.False(overlay.States[1].ShouldDisplay);
            Assert.True(overlay.States[2].ShouldDisplay);
            Assert.Equal("stashed", overlay.States[2].Settlement);
            Assert.Equal(canRetry, overlay.States[2].CanReturnBase);
            Assert.Empty(sent);

            // 非法新版本不能替换最后接收的可恢复投影，更不能触发自动返回或奖励写。
            payload["revision"] = 7;
            payload["remainingRewards"] = 1;
            task.Handle(message);
            Assert.Equal(3, overlay.States.Count);
            Assert.Empty(sent);
            payload["remainingRewards"] = 0;
            payload["returnFailure"] = "";
            task.Handle(message);
            Assert.Equal(4, overlay.States.Count);
            Assert.False(overlay.States[3].ShouldDisplay);
            Assert.Empty(sent);
        }

        [Fact]
        public void ConnectionNegotiatesLegacyThenUpgradesAndReconcileIsReadOnly()
        {
            var sent = new List<JObject>();
            using var task = new StageOutcomeTask(wire => {
                sent.Add(JObject.Parse(wire.TrimEnd('\0'))); return true;
            }, new FakePresenter());
            task.OnClientReady();
            task.RequestAuthoritativeSync("sync.42");
            Assert.Equal(3, sent.Count);
            Assert.All(sent, cmd => Assert.Equal("stageOutcomeSync", (string)cmd["action"]));
            Assert.Equal(4, (int)sent[0]["v"]);
            Assert.Equal(5, (int)sent[1]["v"]);
            Assert.Null(sent[1]["syncId"]);
            Assert.Equal("sync.42", (string)sent[2]["syncId"]);
        }

        [Fact]
        public void SendFailureNotifiesIntentFeedbackAndSyncCanBeRequestedExplicitly()
        {
            var sent = new List<string>();
            var overlay = new FakePresenter();
            using (var task = new StageOutcomeTask(payload => { sent.Add(payload); return false; }, overlay))
            {
                overlay.Raise("revive", "run.task.1", 4);
                var failed = Assert.Single(overlay.FailedSends);
                Assert.Equal(("revive", "run.task.1", 4), failed);

                task.RequestAuthoritativeSync("sync.42");
                Assert.Equal("sync.42", JObject.Parse(sent[1].TrimEnd('\0')).Value<string>("syncId"));
                Assert.Equal(2, sent.Count);
                Assert.Equal(5, JObject.Parse(sent[1].TrimEnd('\0')).Value<int>("v"));
            }
        }
    }
}
