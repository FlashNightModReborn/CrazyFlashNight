using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Guardian
{
    public sealed class StageOutcomeStateTests
    {
        [Fact]
        public void VersionFourRequiresConsistentBoundedNativeReturnChoices()
        {
            JObject message = Message("victory");
            message["payload"]["v"] = 4;
            message["payload"]["returnFailure"] = "";
            message["payload"]["canSelectReturn"] = true;
            message["payload"]["returnOptions"] = new JObject {
                ["status"] = "ready", ["token"] = "return.options.1",
                ["choices"] = new JArray(new JObject { ["id"] = "task.40002", ["locationName"] = "联合大学", ["npcName"] = "Bat", ["taskName"] = "边界冲突" })
            };
            Assert.True(StageOutcomeState.TryParseMessage(message, out var state, out var error), error);
            Assert.Single(state.ReturnOptions.Choices);
            var bad = (JObject)message.DeepClone();
            bad["payload"]["returnOptions"]["choices"][0]["frame"] = "基地1层";
            Assert.False(StageOutcomeState.TryParseMessage(bad, out _, out _));
            bad = (JObject)message.DeepClone();
            ((JArray)bad["payload"]["returnOptions"]["choices"]).Add(bad["payload"]["returnOptions"]["choices"][0].DeepClone());
            Assert.False(StageOutcomeState.TryParseMessage(bad, out _, out _));
            foreach (string field in new[] { "token", "status" })
            {
                bad = (JObject)message.DeepClone();
                bad["payload"]["returnOptions"][field] = new JObject();
                Assert.False(StageOutcomeState.TryParseMessage(bad, out _, out _));
            }
            bad = (JObject)message.DeepClone();
            bad["payload"]["canSelectReturn"] = false;
            Assert.False(StageOutcomeState.TryParseMessage(bad, out _, out _));
            bad = (JObject)message.DeepClone();
            bad["payload"]["returnOptions"]["status"] = "loading";
            Assert.False(StageOutcomeState.TryParseMessage(bad, out _, out _));
        }

        [Fact]
        public void VersionFiveParsesEnterHotkeyBlockedAndRejectsMissingOrNonBool()
        {
            JObject message = Message("active", "dead", reviveAllowed: true, canReturnBase: false);
            message["payload"]["v"] = 5;
            message["payload"]["returnFailure"] = "";
            message["payload"]["canSelectReturn"] = false;
            message["payload"]["returnOptions"] = new JObject {
                ["status"] = "none", ["token"] = "", ["choices"] = new JArray()
            };
            message["payload"]["enterHotkeyBlocked"] = true;

            Assert.True(StageOutcomeState.TryParseMessage(message, out var state, out var error), error);
            Assert.True(state.EnterHotkeyBlocked);
            Assert.True(state.ShouldDisplay);
            Assert.Empty(state.SyncId);
            var reply = (JObject)message.DeepClone();
            reply["payload"]["syncId"] = "sync.1";
            Assert.True(StageOutcomeState.TryParseMessage(reply, out var sync, out _));
            Assert.Equal("sync.1", sync.SyncId);
            reply["payload"]["syncId"] = "bad|id";
            Assert.False(StageOutcomeState.TryParseMessage(reply, out _, out _));
            reply["payload"]["syncId"] = 1;
            Assert.False(StageOutcomeState.TryParseMessage(reply, out _, out _));

            var bad = (JObject)message.DeepClone();
            bad["payload"]["enterHotkeyBlocked"] = 1;
            Assert.False(StageOutcomeState.TryParseMessage(bad, out _, out _));

            bad = (JObject)message.DeepClone();
            ((JObject)bad["payload"]).Remove("enterHotkeyBlocked");
            Assert.False(StageOutcomeState.TryParseMessage(bad, out _, out _));
        }

        private static JObject Message(
            string outcome = "active",
            string life = "alive",
            string settlement = "none",
            bool reviveAllowed = false,
            long reviveCoins = 2,
            string reviveBlockedReason = "",
            int remainingRewards = 0,
            bool canReturnBase = true)
        {
            return new JObject
            {
                ["task"] = "stage_outcome",
                ["payload"] = new JObject
                {
                    ["v"] = 1,
                    ["runId"] = "run.120.1",
                    ["revision"] = 7,
                    ["stageName"] = "废弃地铁",
                    ["difficulty"] = "冒险",
                    ["outcome"] = outcome,
                    ["life"] = life,
                    ["activeFrames"] = 5432,
                    ["reviveCoins"] = reviveCoins,
                    ["reviveAllowed"] = reviveAllowed,
                    ["reviveBlockedReason"] = reviveBlockedReason,
                    ["canReturnBase"] = canReturnBase,
                    ["settlement"] = settlement,
                    ["remainingRewards"] = remainingRewards
                }
            };
        }

        [Fact]
        public void StrictSnapshot_ParsesAuthorityFieldsAndFrameTime()
        {
            StageOutcomeState state;
            string error;

            Assert.True(StageOutcomeState.TryParseMessage(
                Message("victory"), out state, out error));

            Assert.Null(error);
            Assert.Equal("run.120.1", state.RunId);
            Assert.Equal(7, state.Revision);
            Assert.Equal(5432, state.ActiveFrames);
            Assert.True(state.ShouldDisplay);
            Assert.Equal("03:01.06", StageOutcomeState.FormatActiveTime(5432));
            Assert.Equal("01:01:01.00", StageOutcomeState.FormatActiveTime(109830));
        }

        [Theory]
        [InlineData(0L, "0")]
        [InlineData(9999L, "9999")]
        [InlineData(10000L, "1万")]
        [InlineData(20574L, "2.1万")]
        [InlineData(100000000L, "1亿")]
        [InlineData(1000000000000L, "1万亿")]
        public void ReviveCoinCount_UsesBoundedChineseUnits(long value, string expected)
        {
            Assert.Equal(expected, StageOutcomeState.FormatCompactCount(value));
        }

        [Fact]
        public void ActiveAliveSnapshot_IsNotAnOutcomeOverlay()
        {
            StageOutcomeState state;
            string error;

            Assert.True(StageOutcomeState.TryParseMessage(
                Message(), out state, out error));

            Assert.False(state.ShouldDisplay);
        }

        [Fact]
        public void DeathAndSuspendedRewards_AreIndependentDisplayAxes()
        {
            StageOutcomeState dead;
            StageOutcomeState rewards;
            string error;

            Assert.True(StageOutcomeState.TryParseMessage(
                Message(life: "dead", reviveAllowed: true), out dead, out error));
            Assert.True(dead.ShouldDisplay);
            Assert.True(dead.ReviveAllowed);

            Assert.True(StageOutcomeState.TryParseMessage(
                Message("victory", "alive", "rewards_pending",
                    remainingRewards: 3, canReturnBase: false),
                out rewards, out error));
            Assert.True(rewards.ShouldDisplay);
            Assert.Equal(3, rewards.RemainingRewards);
        }

        [Theory]
        [InlineData("failure")]
        [InlineData("retreat")]
        [InlineData("victory")]
        public void ZeroRewardPendingReport_IsValidAndVisible(string outcome)
        {
            StageOutcomeState state;
            string error;

            Assert.True(StageOutcomeState.TryParseMessage(
                Message(outcome, "alive", "rewards_pending",
                    remainingRewards: 0, canReturnBase: false),
                out state, out error));
            Assert.Null(error);
            Assert.Equal(0, state.RemainingRewards);
            Assert.Equal("rewards_pending", state.Settlement);
            Assert.True(state.ShouldDisplay);
        }

        [Fact]
        public void ReturnAndActiveWebSettlement_HideTheInStageDeathCard()
        {
            StageOutcomeState prepared;
            StageOutcomeState webActive;
            StageOutcomeState pending;
            string error;

            Assert.True(StageOutcomeState.TryParseMessage(
                Message("victory", "dead", "prepared"), out prepared, out error));
            Assert.False(prepared.ShouldDisplay);
            Assert.True(StageOutcomeState.TryParseMessage(
                Message("victory", "dead", "web_active"), out webActive, out error));
            Assert.False(webActive.ShouldDisplay);
            Assert.True(StageOutcomeState.TryParseMessage(
                Message("victory", "dead", "rewards_pending",
                    remainingRewards: 2, canReturnBase: false),
                out pending, out error));
            Assert.True(pending.ShouldDisplay);
        }

        [Fact]
        public void PendingRewards_RejectImpossibleActiveOrReturnableClaims()
        {
            StageOutcomeState state;
            string error;

            Assert.False(StageOutcomeState.TryParseMessage(
                Message("active", "alive", "rewards_pending",
                    remainingRewards: 0, canReturnBase: false),
                out state, out error));
            Assert.False(StageOutcomeState.TryParseMessage(
                Message("failure", "alive", "rewards_pending",
                    remainingRewards: 0, canReturnBase: true),
                out state, out error));
        }

        [Fact]
        public void ShapeDriftAndContradictoryReviveClaimsFailClosed()
        {
            StageOutcomeState state;
            string error;
            JObject extra = Message("victory");
            extra["payload"]["forgedReward"] = true;
            Assert.False(StageOutcomeState.TryParseMessage(extra, out state, out error));

            JObject contradiction = Message(
                life: "alive", reviveAllowed: true, reviveCoins: 2);
            Assert.False(StageOutcomeState.TryParseMessage(
                contradiction, out state, out error));

            JObject fractional = Message("victory");
            fractional["payload"]["activeFrames"] = 1.5;
            Assert.False(StageOutcomeState.TryParseMessage(
                fractional, out state, out error));
        }

        [Fact]
        public void TerminalSettlementCannotRetainRewards()
        {
            StageOutcomeState state;
            string error;

            Assert.False(StageOutcomeState.TryParseMessage(
                Message("victory", "alive", "claimed",
                    remainingRewards: 1), out state, out error));
            Assert.True(StageOutcomeState.TryParseMessage(
                Message("victory", "alive", "claimed"), out state, out error));
            Assert.False(state.ShouldDisplay);
        }

        [Theory]
        [InlineData("settlement_prepare_failed")]
        [InlineData("save_failed")]
        [InlineData("transition_failed")]
        [InlineData("return_base_failed")]
        public void V2FailedReturnRemainsVisibleWhilePrepared(string reason)
        {
            JObject message = Message("victory", "alive", "prepared", remainingRewards: 3);
            message["payload"]["v"] = 2;
            message["payload"]["returnFailure"] = reason;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var state, out var error), error);
            Assert.True(state.ShouldDisplay);
            Assert.True(state.CanReturnBase);
            Assert.Equal(reason, state.ReturnFailure);
            message["payload"]["returnFailure"] = "";
            Assert.True(StageOutcomeState.TryParseMessage(message, out state, out error), error);
            Assert.False(state.ShouldDisplay);
        }

        private static JObject VersionedMessage(int version, string settlement = "none", string failure = "")
        {
            JObject message = Message("victory", settlement: settlement, canReturnBase: settlement == "none");
            JObject payload = (JObject)message["payload"];
            payload["v"] = version;
            payload["returnFailure"] = failure;
            if (version >= 3) payload["canSelectReturn"] = false;
            if (version >= 4) payload["returnOptions"] = new JObject {
                ["status"] = "none", ["token"] = "", ["choices"] = new JArray()
            };
            if (version >= 5) payload["enterHotkeyBlocked"] = false;
            return message;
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
        public void DurableStashThenFadeFailure_StaysVisibleWithoutReopeningRewards(int version, bool canRetry)
        {
            JObject message = VersionedMessage(version);
            JObject payload = (JObject)message["payload"];
            payload["revision"] = 20;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var victory, out var error), error);
            Assert.True(victory.ShouldDisplay);

            // onReturnBaseStarted 已确认同一奖励暂存，但 fade 尚未完成。
            payload["revision"] = 21;
            payload["settlement"] = "stashed";
            payload["canReturnBase"] = false;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var stashed, out error), error);
            Assert.False(stashed.ShouldDisplay);

            payload["revision"] = 22;
            payload["returnFailure"] = "transition_failed";
            payload["canReturnBase"] = canRetry;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var failed, out error), error);
            Assert.Equal(victory.RunId, failed.RunId);
            Assert.True(victory.Revision < stashed.Revision && stashed.Revision < failed.Revision);
            Assert.Equal("stashed", failed.Settlement);
            Assert.Equal(0, failed.RemainingRewards);
            Assert.Equal("transition_failed", failed.ReturnFailure);
            Assert.Equal(canRetry, failed.CanReturnBase);
            Assert.True(failed.ShouldDisplay);
            Assert.False(failed.ReviveAllowed);
            Assert.False(failed.CanSelectReturn);
        }

        [Theory]
        [InlineData("victory", "alive")]
        [InlineData("victory", "dead")]
        [InlineData("failure", "alive")]
        [InlineData("failure", "dead")]
        [InlineData("retreat", "alive")]
        [InlineData("retreat", "dead")]
        public void StashedRecovery_AcceptsCompletedRunsAndKnownPostCommitFailures(string outcome, string life)
        {
            // 保存未知后显式 resolve 不清 save_failed；书架打开失败用 return_base_failed。
            foreach (string reason in new[] { "transition_failed", "save_failed", "return_base_failed" })
            {
                JObject message = VersionedMessage(5, "stashed", reason);
                message["payload"]["outcome"] = outcome;
                message["payload"]["life"] = life;
                message["payload"]["canReturnBase"] = true;
                if (life == "dead" && reason == "save_failed")
                {
                    // 显式 resolve 尚未推进 _returnRequested；无币分支仍无复活权限。
                    message["payload"]["reviveCoins"] = 0;
                    message["payload"]["reviveBlockedReason"] = "no_revive_coin";
                }
                Assert.True(StageOutcomeState.TryParseMessage(message, out var state, out var error),
                    outcome + "/" + life + "/" + reason + ": " + error);
                Assert.True(state.ShouldDisplay);
                Assert.Equal("stashed", state.Settlement);
            }
        }

        [Theory]
        [InlineData(2)]
        [InlineData(3)]
        [InlineData(4)]
        [InlineData(5)]
        public void ExplicitSaveResolve_PreservesFailureUntilTheReturnIsRetried(int version)
        {
            // RewardStashService.resume → stashResolved 仅确认暂存，不替玩家重发返回。
            JObject message = VersionedMessage(version, "prepared", "save_failed");
            message["payload"]["remainingRewards"] = 3;
            message["payload"]["canReturnBase"] = true;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var unknown, out var error), error);
            message["payload"]["revision"] = unknown.Revision + 1;
            message["payload"]["settlement"] = "stashed";
            message["payload"]["remainingRewards"] = 0;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var resolved, out error), error);
            Assert.Equal("stashed", resolved.Settlement);
            Assert.Equal("save_failed", resolved.ReturnFailure);
            Assert.True(resolved.ShouldDisplay);
            Assert.True(resolved.CanReturnBase);
            Assert.Equal(0, resolved.RemainingRewards);
        }

        [Theory]
        [InlineData(2)]
        [InlineData(3)]
        [InlineData(4)]
        [InlineData(5)]
        public void ResolvedSaveFailure_CanProjectRevivingWithoutGrantingRevivePermission(int version)
        {
            // 外部 resolve 清空 preparedInventory，但未推进 returnRequested；
            // requestReviveLocal 的同步 setReviveLife 会投影这一瞬时状态。
            JObject message = VersionedMessage(version, "stashed", "save_failed");
            message["payload"]["life"] = "reviving";
            message["payload"]["canReturnBase"] = true;
            Assert.True(StageOutcomeState.TryParseMessage(message, out var state, out var error), error);
            Assert.Equal("reviving", state.Life);
            Assert.True(state.ShouldDisplay);
            Assert.False(state.ReviveAllowed);
            message["payload"]["reviveAllowed"] = true;
            Assert.False(StageOutcomeState.TryParseMessage(message, out _, out _));
            message["payload"]["reviveAllowed"] = false;
            foreach (string reason in new[] { "transition_failed", "return_base_failed" })
            {
                message["payload"]["returnFailure"] = reason;
                Assert.False(StageOutcomeState.TryParseMessage(message, out _, out _));
            }
        }

        [Theory]
        [InlineData(2)]
        [InlineData(3)]
        [InlineData(4)]
        [InlineData(5)]
        public void StashedRecovery_RejectsContradictionsWithoutRelaxingOtherTerminals(int version)
        {
            JObject valid = VersionedMessage(version, "stashed", "transition_failed");
            valid["payload"]["canReturnBase"] = true;
            void Reject(string field, JToken value)
            {
                JObject bad = (JObject)valid.DeepClone();
                bad["payload"][field] = value;
                Assert.False(StageOutcomeState.TryParseMessage(bad, out _, out _),
                    "v" + version + " must reject " + field + "=" + value);
            }
            Reject("remainingRewards", 1);
            Reject("remainingRewards", -1);
            Reject("remainingRewards", "0");
            Reject("outcome", "active");
            Reject("life", "reviving");
            Reject("reviveAllowed", true);
            Reject("canReturnBase", 1);
            Reject("returnFailure", "settlement_prepare_failed");
            Reject("returnFailure", "invented");
            Reject("returnFailure", new JObject());
            Reject("settlement", "claimed");
            Reject("settlement", "abandoned");
            Reject("settlement", "error");
            Reject("settlement", "web_active");
            Reject("settlement", "rewards_pending");
            Reject("extraField", true);
            JObject missing = (JObject)valid.DeepClone();
            ((JObject)missing["payload"]).Remove("returnFailure");
            Assert.False(StageOutcomeState.TryParseMessage(missing, out _, out _));
            if (version >= 3) Reject("canSelectReturn", true);
            if (version >= 4) Reject("returnOptions", new JObject {
                ["status"] = "loading", ["token"] = "", ["choices"] = new JArray()
            });
            if (version >= 5) Reject("enterHotkeyBlocked", "false");

            // prepared 仍允许非零奖励及原有四种失败；本次不改变冻结/重试协议。
            foreach (string reason in new[] { "settlement_prepare_failed", "save_failed", "transition_failed", "return_base_failed" })
            {
                JObject prepared = VersionedMessage(version, "prepared", reason);
                prepared["payload"]["remainingRewards"] = 3;
                prepared["payload"]["canReturnBase"] = true;
                Assert.True(StageOutcomeState.TryParseMessage(prepared, out var state, out var error), error);
                Assert.True(state.ShouldDisplay);
                Assert.Equal(3, state.RemainingRewards);
            }
        }

        [Fact]
        public void FailureProjectionRejectsUnknownReasonsAndTerminalOrReviveContradictions()
        {
            JObject message = Message("victory", "alive", "prepared");
            message["payload"]["v"] = 2;
            Assert.False(StageOutcomeState.TryParseMessage(message, out _, out _));
            message["payload"]["returnFailure"] = "invented";
            Assert.False(StageOutcomeState.TryParseMessage(message, out _, out _));
            message["payload"]["returnFailure"] = "save_failed";
            message["payload"]["settlement"] = "claimed";
            Assert.False(StageOutcomeState.TryParseMessage(message, out _, out _));
            message["payload"]["settlement"] = "prepared";
            message["payload"]["life"] = "dead";
            message["payload"]["reviveAllowed"] = true;
            Assert.False(StageOutcomeState.TryParseMessage(message, out _, out _));
            message["payload"]["reviveAllowed"] = false;
            message["payload"]["v"] = 1;
            Assert.False(StageOutcomeState.TryParseMessage(message, out _, out _));
        }
    }
}
