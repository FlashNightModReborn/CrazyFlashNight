using System;
using System.Collections.Generic;
using System.Threading;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public sealed partial class ItemUseTaskTests
    {
        private const string Panel = "panel.workbench.item.use.1";
        private const long Generation = 17;

        private sealed class Harness : IDisposable
        {
            public readonly List<JObject> Flash = new List<JObject>();
            public readonly List<JObject> Web = new List<JObject>();
            public readonly ItemUseTask Task;
            public bool Ready = true;
            public bool SendSucceeds = true;
            public bool BindingCurrent = true;
            public long CurrentGeneration = Generation;

            public Harness(int timeoutMs = 1000)
            {
                Task = new ItemUseTask(
                    delegate { return Ready; },
                    delegate(string payload)
                    {
                        Flash.Add(JObject.Parse(payload.TrimEnd('\0')));
                        return SendSucceeds;
                    },
                    delegate(string panel, long generation)
                    {
                        return BindingCurrent
                            && panel == Panel
                            && generation == CurrentGeneration;
                    },
                    timeoutMs);
                Task.SetPostToWeb(
                    value => Web.Add(JObject.Parse(value)));
            }

            public void Dispose() { Task.Dispose(); }
        }

        [Theory]
        [InlineData("open", "itemUseOpen")]
        [InlineData("openMany", "itemUseOpenMany")]
        [InlineData("consume", "itemUseConsume")]
        [InlineData("inboxSnapshot", "itemUseInboxSnapshot")]
        [InlineData("cooldownSnapshot", "itemUseCooldownSnapshot")]
        public void ExactCommands_FlattenOnlyNormalizedPayload(
            string command,
            string action)
        {
            using (var harness = new Harness())
            {
                JObject request = Request(command, "item.use.exact." + command);

                harness.Task.HandleWebRequest(command, request);

                JObject sent = Assert.Single(harness.Flash);
                Assert.Equal("cmd", sent.Value<string>("task"));
                Assert.Equal(action, sent.Value<string>("action"));
                Assert.Equal(1, sent.Value<int>("v"));
                Assert.Equal(Panel, sent.Value<string>("panelInstanceId"));
                Assert.Equal(Generation, sent.Value<long>("sessionGeneration"));
                Assert.Null(sent["domain"]);
                Assert.Null(sent["panel"]);
                Assert.Null(sent["cmd"]);
                Assert.Null(sent["type"]);
                if (command == "open" || command == "openMany" || command == "consume")
                {
                    Assert.Equal(
                        "operation." + command,
                        sent.Value<string>("operationId"));
                    Assert.Equal(4, ((JObject)sent["source"]).Count);
                    if (command == "openMany")
                    {
                        Assert.Equal(3, sent.Value<int>("count"));
                    }
                    else
                    {
                        Assert.Null(sent["count"]);
                    }
                }
                else
                {
                    Assert.Null(sent["operationId"]);
                    Assert.Null(sent["source"]);
                }
            }
        }

        [Fact]
        public void InvalidShapeAndStaleBinding_FailClosedWithoutFlashSend()
        {
            using (var harness = new Harness())
            {
                JObject extra = Request("open", "item.use.invalid.extra");
                extra["extra"] = true;
                harness.Task.HandleWebRequest("open", extra);

                harness.BindingCurrent = false;
                harness.Task.HandleWebRequest(
                    "open",
                    Request("open", "item.use.stale.binding"));

                Assert.Empty(harness.Flash);
                Assert.Equal(2, harness.Web.Count);
                Assert.Equal("invalid_payload", harness.Web[0].Value<string>("error"));
                Assert.Equal(
                    "panel_instance_expired",
                    harness.Web[1].Value<string>("error"));
            }
        }

        [Fact]
        public void WritesAreSingleFlightAndNeverRouteIntoLoadout()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.busy.open"));
                harness.Task.HandleWebRequest(
                    "consume", Request("consume", "item.use.busy.consume"));

                JObject sent = Assert.Single(harness.Flash);
                Assert.Equal("itemUseOpen", sent.Value<string>("action"));
                Assert.DoesNotContain(
                    "characterBuild",
                    sent.Value<string>("action"),
                    StringComparison.Ordinal);
                JObject rejected = Assert.Single(harness.Web);
                Assert.Equal("busy", rejected.Value<string>("error"));
                Assert.Equal("write_pending", harness.Task.WriteState);
            }
        }

        [Fact]
        public void UnknownWriteAllowsOnlyExactQueryAndNeverReplaysWrite()
        {
            using (var harness = new Harness())
            {
                harness.SendSucceeds = false;
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.unknown.open"));
                Assert.Equal("needs_reconcile", harness.Task.WriteState);
                Assert.True(harness.Web[0].Value<bool>("requiresReconcile"));

                harness.SendSucceeds = true;
                harness.Task.HandleWebRequest(
                    "consume", Request("consume", "item.use.unknown.blocked"));
                Assert.Equal(
                    "reconcile_required",
                    harness.Web[1].Value<string>("error"));
                Assert.Equal(
                    "operation.open",
                    harness.Web[1].Value<string>("operationId"));

                JObject wrongQuery = Request(
                    "query", "item.use.query.wrong");
                wrongQuery["payload"]["operationId"] = "operation.foreign";
                harness.Task.HandleWebRequest("query", wrongQuery);
                Assert.Equal(
                    "operation_mismatch",
                    harness.Web[2].Value<string>("error"));

                harness.Task.HandleWebRequest(
                    "query", Request("query", "item.use.query.exact"));
                JObject query = harness.Flash[harness.Flash.Count - 1];
                Assert.Equal("itemUseQuery", query.Value<string>("action"));
                harness.Task.HandleFlashResponse(
                    QueryNotFoundResponse(query.Value<int>("callId")),
                    null);

                JObject reconciled = harness.Web[harness.Web.Count - 1];
                Assert.True(reconciled.Value<bool>("success"));
                Assert.Null(reconciled["reconciled"]);
                Assert.Null(reconciled["writeApplied"]);
                Assert.Equal("idle", harness.Task.WriteState);
                Assert.Equal(
                    new[] { "itemUseOpen", "itemUseQuery" },
                    harness.Flash.ConvertAll(
                        value => value.Value<string>("action")).ToArray());
            }
        }

        [Fact]
        public void ClosedWorkbenchClearsStrandedUnknownOperationForNextSession()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.close.inflight"));
                Assert.Equal("write_pending", harness.Task.WriteState);

                harness.Task.ClearPending();

                Assert.Equal("idle", harness.Task.WriteState);
                harness.Task.HandleWebRequest(
                    "consume", Request("consume", "item.use.next.session"));
                Assert.Equal(
                    "itemUseConsume",
                    harness.Flash[harness.Flash.Count - 1]
                        .Value<string>("action"));
            }
        }

        [Fact]
        public void DisconnectedWriteFreezesAndReconcilesWithoutReplay()
        {
            using (var harness = new Harness())
            {
                harness.Ready = false;
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.disconnected.open"));

                Assert.Empty(harness.Flash);
                Assert.Equal("needs_reconcile", harness.Task.WriteState);
                Assert.True(
                    Assert.Single(harness.Web)
                        .Value<bool>("requiresReconcile"));

                harness.Ready = true;
                harness.Task.HandleWebRequest(
                    "query", Request("query", "item.use.disconnected.query"));
                JObject query = Assert.Single(harness.Flash);
                Assert.Equal(
                    "itemUseQuery",
                    query.Value<string>("action"));
                harness.Task.HandleFlashResponse(
                    QueryNotFoundResponse(
                        query.Value<int>("callId")),
                    null);

                Assert.Equal("idle", harness.Task.WriteState);
                Assert.Equal(
                    new[] { "itemUseQuery" },
                    harness.Flash.ConvertAll(
                        value => value.Value<string>("action")).ToArray());
            }
        }

        [Fact]
        public void OpenSuccessCachesAuthorityButRequiresExplicitExactCloseHandoff()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.open.success"));
                JObject sent = Assert.Single(harness.Flash);
                harness.Task.HandleFlashResponse(
                    OpenSuccessResponse(sent.Value<int>("callId")),
                    null);

                JObject web = Assert.Single(harness.Web);
                Assert.True(web.Value<bool>("success"));
                Assert.Equal("reward.batch.1", web.Value<string>("rewardBatchId"));
                Assert.Equal("idle", harness.Task.WriteState);

                ItemUseTask.RewardHandoff handoff;
                Assert.False(harness.Task.TryTakeClosedRewardHandoff(out handoff));
                Assert.True(harness.Task.TryArmRewardNavigation(Panel, Generation));
                harness.Task.OnWorkbenchPanelClosed("panel.foreign");
                Assert.False(harness.Task.TryTakeClosedRewardHandoff(out handoff));
                harness.Task.OnWorkbenchPanelClosed(Panel);
                Assert.True(harness.Task.TryTakeClosedRewardHandoff(out handoff));
                Assert.Equal(Panel, handoff.PanelInstanceId);
                Assert.Equal(
                    "reward_inbox",
                    handoff.Authority.Value<string>("sourceKind"));
            }
        }

        [Fact]
        public void OrdinaryCloseRetiresUnarmedAuthorityFromExactPanelLifetime()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.open.ordinary.close"));
                JObject sent = Assert.Single(harness.Flash);
                harness.Task.HandleFlashResponse(
                    OpenSuccessResponse(sent.Value<int>("callId")),
                    null);

                harness.Task.OnWorkbenchPanelClosed(Panel);

                ItemUseTask.RewardHandoff handoff;
                Assert.False(harness.Task.TryArmRewardNavigation(
                    Panel, Generation));
                Assert.False(harness.Task.TryTakeClosedRewardHandoff(
                    out handoff));
            }
        }

        [Fact]
        public void ZeroHitOpenIsDefinitiveSuccessWithoutRewardHandoff()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.open.zero-hit"));
                JObject sent = Assert.Single(harness.Flash);
                JObject response = OpenSuccessResponse(
                    sent.Value<int>("callId"));
                response["rewardReady"] = false;
                response["inboxSummary"] = InboxSummary(0, 0, 3);
                response["rewardAuthority"] = JValue.CreateNull();

                harness.Task.HandleFlashResponse(response, null);

                JObject web = Assert.Single(harness.Web);
                Assert.True(web.Value<bool>("success"));
                Assert.False(web.Value<bool>("rewardReady"));
                Assert.Equal("idle", harness.Task.WriteState);
                Assert.False(harness.Task.TryArmRewardNavigation(
                    Panel, Generation));
            }
        }

        [Fact]
        public void CommittedOpenQueryNeedsExplicitInboxSnapshotBeforeNavigation()
        {
            using (var harness = new Harness())
            {
                harness.SendSucceeds = false;
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.query.committed.open"));
                Assert.Equal("needs_reconcile", harness.Task.WriteState);

                harness.SendSucceeds = true;
                harness.Task.HandleWebRequest(
                    "query", Request("query", "item.use.query.committed"));
                JObject query = harness.Flash[harness.Flash.Count - 1];
                harness.Task.HandleFlashResponse(
                    QueryCommittedOpenResponse(
                        query.Value<int>("callId")),
                    null);

                JObject reconciled = harness.Web[harness.Web.Count - 1];
                Assert.True(reconciled.Value<bool>("success"));
                Assert.True(reconciled.Value<bool>("found"));
                Assert.Null(reconciled["reconciled"]);
                Assert.Null(reconciled["writeApplied"]);
                Assert.Null(reconciled["rewardAuthority"]);
                Assert.False(harness.Task.TryArmRewardNavigation(
                    Panel, Generation));

                harness.Task.HandleWebRequest(
                    "inboxSnapshot",
                    Request(
                        "inboxSnapshot",
                        "item.use.snapshot.after.query"));
                JObject snapshot = harness.Flash[harness.Flash.Count - 1];
                harness.Task.HandleFlashResponse(
                    InboxSnapshotResponse(
                        snapshot.Value<int>("callId")),
                    null);

                Assert.True(harness.Task.TryArmRewardNavigation(
                    Panel, Generation));
            }
        }

        [Fact]
        public void CooldownSnapshotProjectsExactlyFourReadOnlyFrameLanes()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "cooldownSnapshot",
                    Request("cooldownSnapshot", "item.use.cooldown.valid"));
                JObject sent = Assert.Single(harness.Flash);
                Assert.Equal(
                    "itemUseCooldownSnapshot",
                    sent.Value<string>("action"));

                harness.Task.HandleFlashResponse(
                    CooldownSnapshotResponse(sent.Value<int>("callId")),
                    null);

                JObject web = Assert.Single(harness.Web);
                Assert.True(web.Value<bool>("success"));
                JArray lanes = Assert.IsType<JArray>(web["cooldownLanes"]);
                Assert.Equal(4, lanes.Count);
                Assert.Equal(2, lanes[2].Value<int>("lane"));
                Assert.False(lanes[2].Value<bool>("ready"));
                Assert.Equal(2300, lanes[2].Value<int>("remainingMs"));
                Assert.Equal("idle", harness.Task.WriteState);
                Assert.Null(web["requiresReconcile"]);

                harness.Task.HandleWebRequest(
                    "cooldownSnapshot",
                    Request("cooldownSnapshot", "item.use.cooldown.invalid"));
                sent = harness.Flash[harness.Flash.Count - 1];
                JObject malformed = CooldownSnapshotResponse(
                    sent.Value<int>("callId"));
                malformed["cooldownLanes"][1]["lane"] = 0;
                harness.Task.HandleFlashResponse(malformed, null);

                JObject rejected = harness.Web[harness.Web.Count - 1];
                Assert.Equal(
                    "malformed_response",
                    rejected.Value<string>("error"));
                Assert.Null(rejected["requiresReconcile"]);
                Assert.Equal("idle", harness.Task.WriteState);
            }
        }

        [Fact]
        public void MalformedOpenSuccessFreezesUntilQuery()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.open.malformed"));
                JObject sent = Assert.Single(harness.Flash);
                JObject response = OpenSuccessResponse(
                    sent.Value<int>("callId"));
                response["rewardAuthority"]["sourceKind"] = "map_chest";

                harness.Task.HandleFlashResponse(response, null);

                JObject web = Assert.Single(harness.Web);
                Assert.Equal("malformed_response", web.Value<string>("error"));
                Assert.True(web.Value<bool>("requiresReconcile"));
                Assert.Equal("needs_reconcile", harness.Task.WriteState);
            }
        }

        [Fact]
        public void DefinitiveFailureAndConsumeSuccessClearWriteGate()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "open", Request("open", "item.use.open.full"));
                int openCall = harness.Flash[0].Value<int>("callId");
                harness.Task.HandleFlashResponse(
                    FailureResponse(
                        openCall, "open", "operation.open", "reward_inbox_full"),
                    null);
                Assert.Equal("idle", harness.Task.WriteState);
                Assert.Null(harness.Web[0]["requiresReconcile"]);

                harness.Task.HandleWebRequest(
                    "consume", Request("consume", "item.use.consume.success"));
                int consumeCall = harness.Flash[1].Value<int>("callId");
                harness.Task.HandleFlashResponse(
                    ConsumeSuccessResponse(consumeCall), null);

                JObject web = harness.Web[1];
                Assert.True(web.Value<bool>("success"));
                Assert.Equal(2, web.Value<int>("selectedLane"));
                Assert.Equal(1, web.Value<int>("consumed"));
                Assert.Equal("idle", harness.Task.WriteState);
            }
        }

        [Fact]
        public void TimeoutAndDisposeDrainWithoutLateResponseRevival()
        {
            JObject timeout = null;
            using (var seen = new ManualResetEventSlim(false))
            using (var task = new ItemUseTask(
                () => true,
                _ => true,
                (panel, generation) => panel == Panel && generation == Generation,
                20))
            {
                task.SetPostToWeb(value =>
                {
                    timeout = JObject.Parse(value);
                    seen.Set();
                });
                task.HandleWebRequest(
                    "open", Request("open", "item.use.timeout"));
                Assert.True(seen.Wait(TimeSpan.FromSeconds(2)));
                Assert.Equal("timeout", timeout.Value<string>("error"));
                Assert.True(timeout.Value<bool>("requiresReconcile"));
                Assert.Equal("needs_reconcile", task.WriteState);
            }

            var harness = new Harness();
            try
            {
                harness.Task.HandleWebRequest(
                    "consume", Request("consume", "item.use.dispose"));
                int callId = harness.Flash[0].Value<int>("callId");
                harness.Task.Dispose();
                harness.Task.HandleFlashResponse(
                    ConsumeSuccessResponse(callId), null);
                Assert.Empty(harness.Web);
                Assert.Equal("needs_reconcile", harness.Task.WriteState);
            }
            finally
            {
                harness.Dispose();
            }
        }

        [Fact]
        public void OpenManySuccessProjectsExactPackagesAndStagesHandoff()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "openMany", Request("openMany", "item.use.openmany.success"));
                JObject sent = Assert.Single(harness.Flash);
                Assert.Equal("itemUseOpenMany", sent.Value<string>("action"));
                Assert.Equal(3, sent.Value<int>("count"));

                harness.Task.HandleFlashResponse(
                    OpenManySuccessResponse(sent.Value<int>("callId"), false),
                    null);

                JObject web = Assert.Single(harness.Web);
                Assert.True(web.Value<bool>("success"));
                Assert.False(web.Value<bool>("replayed"));
                Assert.Equal(3, web.Value<int>("requestedCount"));
                Assert.Equal(3, web.Value<int>("consumed"));
                Assert.Equal(12, web.Value<long>("remaining"));
                var packages = (JArray)web["packages"];
                Assert.Equal(3, packages.Count);
                Assert.Equal(0, packages[0].Value<int>("ordinal"));
                Assert.Equal("open.41", packages[0].Value<string>("batchId"));
                Assert.Equal(0, packages[1].Value<int>("entryCount"));
                Assert.Equal("idle", harness.Task.WriteState);
                Assert.True(harness.Task.TryArmRewardNavigation(Panel, Generation));
            }
        }

        [Fact]
        public void OpenManyReplayResponseIsDefinitiveAndProjectsSamePackages()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "openMany", Request("openMany", "item.use.openmany.replay"));
                JObject sent = Assert.Single(harness.Flash);

                harness.Task.HandleFlashResponse(
                    OpenManySuccessResponse(sent.Value<int>("callId"), true),
                    null);

                JObject web = Assert.Single(harness.Web);
                Assert.True(web.Value<bool>("success"));
                Assert.True(web.Value<bool>("replayed"));
                Assert.Equal(3, web.Value<int>("requestedCount"));
                Assert.Equal(3, ((JArray)web["packages"]).Count);
                Assert.Equal("idle", harness.Task.WriteState);
            }
        }

        [Fact]
        public void MalformedOpenManySuccessFreezesUntilCommittedQuery()
        {
            using (var harness = new Harness())
            {
                harness.Task.HandleWebRequest(
                    "openMany", Request("openMany", "item.use.openmany.malformed"));
                JObject sent = Assert.Single(harness.Flash);
                JObject response = OpenManySuccessResponse(
                    sent.Value<int>("callId"), false);
                response["packages"][1]["ordinal"] = 2;

                harness.Task.HandleFlashResponse(response, null);

                Assert.Equal("needs_reconcile", harness.Task.WriteState);
                JObject error = Assert.Single(harness.Web);
                Assert.Equal("malformed_response", error.Value<string>("error"));

                JObject queryRequest = Request("query", "item.use.openmany.query");
                queryRequest["payload"]["operationId"] = "operation.openMany";
                harness.Task.HandleWebRequest("query", queryRequest);
                JObject query = harness.Flash[harness.Flash.Count - 1];
                harness.Task.HandleFlashResponse(
                    QueryCommittedOpenManyResponse(query.Value<int>("callId")),
                    null);

                JObject reconciled = harness.Web[harness.Web.Count - 1];
                Assert.True(reconciled.Value<bool>("success"));
                Assert.True(reconciled.Value<bool>("found"));
                Assert.Equal("openMany", reconciled["receipt"].Value<string>("kind"));
                Assert.Equal(3, reconciled["receipt"].Value<int>("requestedCount"));
                Assert.Equal(3, reconciled["receipt"].Value<int>("consumed"));
                Assert.Equal(
                    3,
                    ((JArray)reconciled["receipt"]["packages"]).Count);
                Assert.Equal("idle", harness.Task.WriteState);
            }
        }

        [Fact]
        public void OpenManyCountOutsideTwoToSixtyFourFailsClosed()
        {
            using (var harness = new Harness())
            {
                foreach (int bad in new[] { 0, 1, 65 })
                {
                    JObject request = Request(
                        "openMany", "item.use.openmany.count." + bad);
                    request["payload"]["count"] = bad;
                    harness.Task.HandleWebRequest("openMany", request);
                }
                JObject missing = Request(
                    "openMany", "item.use.openmany.count.missing");
                ((JObject)missing["payload"]).Remove("count");
                harness.Task.HandleWebRequest("openMany", missing);

                Assert.Empty(harness.Flash);
                Assert.Equal(4, harness.Web.Count);
                foreach (JObject web in harness.Web)
                {
                    Assert.Equal("invalid_payload", web.Value<string>("error"));
                }
                Assert.Equal("idle", harness.Task.WriteState);
            }
        }

        [Theory]
        [InlineData("stashPage")]
        [InlineData("stashMigrate")]
        [InlineData("stashTake")]
        [InlineData("stashResume")]
        public void StashCommands_UseVersionTwoAndBoundedInputs(string command)
        {
            using var h = new Harness();
            h.Task.HandleWebRequest(command, StashRequest(command));
            var sent = Assert.Single(h.Flash);
            Assert.Equal(2, sent.Value<int>("v"));
            Assert.Equal("itemUse" + char.ToUpperInvariant(command[0]) + command.Substring(1), sent.Value<string>("action"));
        }

        [Fact]
        public void StashOpen_NoCompatibleType61ModHostIsDefinitiveAndDoesNotReplay()
        {
            using var h = new Harness();
            var request = StashRequest("stashOpen");
            request["payload"]["source"] = Request("open", "fixture")["payload"]["source"].DeepClone();
            h.Task.HandleWebRequest("stashOpen", request);
            var sent = Assert.Single(h.Flash);
            var response = FailureResponse(sent.Value<int>("callId"), "stashOpen", "stash.test.1", "no_eligible_choices");
            response["v"] = 2;
            h.Task.HandleFlashResponse(response, null);
            Assert.Equal("idle", h.Task.WriteState);
            Assert.Equal("no_eligible_choices", Assert.Single(h.Web).Value<string>("error"));
            Assert.Single(h.Flash);
        }

        [Fact]
        public void StashTake_RejectsDuplicateAndOversizeSelectionsBeforeSend()
        {
            using var h = new Harness();
            var request = StashRequest("stashTake");
            var rows = (JArray)request["payload"]["entries"];
            rows.Add(rows[0].DeepClone());
            h.Task.HandleWebRequest("stashTake", request);
            Assert.Empty(h.Flash);
            Assert.Equal("invalid_payload", Assert.Single(h.Web).Value<string>("error"));
        }

        [Fact]
        public void StashTake_UnknownResponseQueriesExactResultAndNeverResendsTake()
        {
            using var h = new Harness();
            h.SendSucceeds = false;
            h.Task.HandleWebRequest("stashTake", StashRequest("stashTake"));
            Assert.Equal("needs_reconcile", h.Task.WriteState);
            h.SendSucceeds = true;
            var query = StashRequest("stashQuery");
            h.Task.HandleWebRequest("stashQuery", query);
            var response = CommonResponse(h.Flash[1].Value<int>("callId"), "stashQuery", "stash.test.1", true);
            response["v"] = 2;
            response["data"] = new JObject { ["success"] = true, ["state"] = "committed", ["result"] = StashTakeResult() };
            h.Task.HandleFlashResponse(response, null);
            Assert.Equal("idle", h.Task.WriteState);
            Assert.True(h.Web[h.Web.Count - 1].Value<bool>("success"));
            Assert.Equal("itemUseStashQuery", h.Flash[1].Value<string>("action"));
            Assert.Equal(2, h.Flash.Count);
        }

        [Fact]
        public void StashTake_ForgedAcceptedCountKeepsRecoveryGate()
        {
            using var h = new Harness();
            h.Task.HandleWebRequest("stashTake", StashRequest("stashTake"));
            var response = CommonResponse(h.Flash[0].Value<int>("callId"), "stashTake", "stash.test.1", true);
            response["v"] = 2;
            var result = StashTakeResult(); result["accepted"][0]["quantity"] = 4;
            response["data"] = result;
            h.Task.HandleFlashResponse(response, null);
            Assert.Equal("needs_reconcile", h.Task.WriteState);
            Assert.Equal("malformed_response", Assert.Single(h.Web).Value<string>("error"));
        }

        [Fact]
        public void StashPage_EmptyReadDoesNotArmNavigationOrWriteGate()
        {
            using var h = new Harness();
            h.Task.HandleWebRequest("stashPage", StashRequest("stashPage"));
            var response = CommonResponse(h.Flash[0].Value<int>("callId"), "stashPage", null, true);
            response["v"] = 2;
            response["data"] = new JObject { ["success"] = true, ["storeId"] = "stash.store.1", ["revision"] = 5,
                ["offset"] = 0, ["total"] = 0, ["entries"] = new JArray(), ["migrationRequired"] = false, ["pendingOperationId"] = "" };
            h.Task.HandleFlashResponse(response, null);
            Assert.True(Assert.Single(h.Web).Value<bool>("success"));
            Assert.Equal("idle", h.Task.WriteState);
            Assert.False(h.Task.TryArmRewardNavigation(Panel, Generation));
        }

        [Theory]
        [InlineData(0)]
        [InlineData(1)]
        [InlineData(2)]
        [InlineData(3)]
        public void StashTooltip_RemainsReadOnlyAndChecksBoundedProjection(int documentCase)
        {
            using var h = new Harness();
            var request = Request("stashTooltip", "web.stashTooltip");
            var payload = (JObject)request["payload"];
            payload["v"] = 2; payload["storeId"] = "stash.store.1";
            payload["entryId"] = "stash.store.1.e1"; payload["revision"] = 2;
            h.Task.HandleWebRequest("stashTooltip", request);
            var sent = Assert.Single(h.Flash);
            Assert.Equal("idle", h.Task.WriteState);
            var response = CommonResponse(sent.Value<int>("callId"), "stashTooltip", null, true);
            response["v"] = 2;
            response["data"] = new JObject { ["success"] = true, ["tooltip"] = new JObject {
                ["itemName"] = "测试装备", ["displayname"] = "测试装备", ["iconName"] = "a",
                ["itemType"] = "武器", ["descHTML"] = "<b>完整实例</b>", ["introHTML"] = "测试" } };
            var info = (JObject)response["data"]["tooltip"];
            if (documentCase == 1 || documentCase == 2)
                info["document"] = new JObject { ["version"] = documentCase,
                    ["title"] = "<纯文本>&amp;", ["unexpected"] = "剥离" };
            if (documentCase == 3) info["unexpected"] = "拒绝";
            h.Task.HandleFlashResponse(response, null);
            var result = Assert.Single(h.Web);
            Assert.Equal(documentCase != 3, result.Value<bool>("success"));
            if (documentCase != 3)
            {
                var accepted = (JObject)result["data"]["tooltip"];
                Assert.Equal("<b>完整实例</b>", accepted.Value<string>("descHTML"));
                if (documentCase == 1)
                {
                    Assert.Equal("<纯文本>&amp;", accepted["document"].Value<string>("title"));
                    Assert.Null(accepted["document"]["unexpected"]);
                }
                else Assert.Null(accepted["document"]);
            }
            Assert.Equal("idle", h.Task.WriteState);
            Assert.False(h.Task.TryArmRewardNavigation(Panel, Generation));
        }

        private static JObject StashTakeResult() => new JObject { ["success"] = true,
            ["accepted"] = new JArray(new JObject { ["entryId"] = "stash.store.1.e1", ["quantity"] = 3 }), ["blocked"] = new JArray() };

        [Fact]
        public void StashClose_RebindsOnlyTheOriginalQueryAndRejectsLateWrite()
        {
            using var h = new Harness();
            h.Task.HandleWebRequest("stashTake", StashRequest("stashTake"));
            int oldId = h.Flash[0].Value<int>("callId");
            h.Task.OnWorkbenchPanelClosed(Panel);
            h.Task.ClearPending();
            Assert.Equal("needs_reconcile", h.Task.WriteState);
            h.CurrentGeneration++;
            var old = CommonResponse(oldId, "stashTake", "stash.test.1", true);
            old["v"] = 2;
            old["data"] = StashTakeResult();
            h.Task.HandleFlashResponse(old, null);
            Assert.Empty(h.Web);

            var refresh = Request("inboxSnapshot", "refresh.rebound");
            refresh["payload"]["sessionGeneration"] = h.CurrentGeneration;
            h.Task.HandleWebRequest("inboxSnapshot", refresh);
            var snapshot = InboxSnapshotResponse(h.Flash[1].Value<int>("callId"));
            snapshot["sessionGeneration"] = h.CurrentGeneration;
            h.Task.HandleFlashResponse(snapshot, null);
            var hint = Assert.IsType<JObject>(Assert.Single(h.Web)["recovery"]);
            Assert.Equal(4, hint.Count);
            Assert.Equal("stashTake", hint.Value<string>("command"));
            Assert.Equal("stash.test.1", hint.Value<string>("operationId"));
            Assert.Equal("stash.store.1", hint.Value<string>("storeId"));
            Assert.Equal(5, hint.Value<int>("expectedRevision"));
            Assert.Equal("needs_reconcile", h.Task.WriteState);

            var blocked = StashRequest("stashTake");
            blocked["callId"] = "blocked.new.panel";
            blocked["payload"]["sessionGeneration"] = h.CurrentGeneration;
            blocked["payload"]["operationId"] = "stash.other";
            h.Task.HandleWebRequest("stashTake", blocked);
            Assert.True(JToken.DeepEquals(hint, h.Web[1]["recovery"]));
            Assert.Equal(2, h.Flash.Count);
            var query = StashRequest("stashQuery");
            query["payload"]["sessionGeneration"] = h.CurrentGeneration;
            h.Task.HandleWebRequest("stashQuery", query);
            var answer = StashAnswer(h.Flash[2], "committed");
            answer["sessionGeneration"] = h.CurrentGeneration;
            h.Task.HandleFlashResponse(answer, null);
            Assert.Equal("idle", h.Task.WriteState);
            Assert.Equal("committed", h.Web[2]["data"].Value<string>("state"));
        }

        [Theory]
        [InlineData("query")]
        [InlineData("expectedRevision")]
        [InlineData("storeId")]
        [InlineData("operationId")]
        public void StashRejectsOtherRecoveryIdentitiesBeforeSend(string mismatch)
        {
            using var h = new Harness();
            h.Task.HandleWebRequest("stashTake", StashRequest("stashTake"));
            h.Task.ClearPending();
            string command = mismatch == "query" ? "query" : "stashQuery";
            var query = command == "query" ? Request("query","cross.version") : StashRequest(command);
            query["payload"]["operationId"] = "stash.test.1";
            if (mismatch == "expectedRevision") query["payload"]["expectedRevision"] = 4;
            if (mismatch == "storeId" || mismatch == "operationId") query["payload"][mismatch] = "other";
            h.Task.HandleWebRequest(command, query);
            Assert.Single(h.Flash);
            Assert.Equal("operation_mismatch", Assert.Single(h.Web).Value<string>("error"));
            Assert.Equal("needs_reconcile", h.Task.WriteState);
        }

        [Fact]
        public void StashLateQuery_CannotReleaseTheNextWrite()
        {
            using var h = new Harness();
            h.Task.HandleWebRequest("stashTake", StashRequest("stashTake"));
            var pending = CommonResponse(h.Flash[0].Value<int>("callId"), "stashTake", "stash.test.1", false);
            pending["v"] = 2;
            pending["error"] = "commit_pending";
            h.Task.HandleFlashResponse(pending, null);
            Assert.True(Assert.Single(h.Web).Value<bool>("requiresReconcile"));

            var query = StashRequest("stashQuery");
            h.Task.HandleWebRequest("stashQuery", query);
            h.Task.HandleFlashResponse(StashAnswer(h.Flash[1], "stale"), null);
            Assert.Equal("needs_reconcile", h.Task.WriteState);
            Assert.True(h.Web[1].Value<bool>("requiresReconcile"));
            query["callId"] = "proof.late";
            h.Task.HandleWebRequest("stashQuery", query);
            query["callId"] = "proof.exact";
            h.Task.HandleWebRequest("stashQuery", query);
            h.Task.HandleFlashResponse(StashAnswer(h.Flash[3], "not_committed"), null);
            Assert.Equal("idle", h.Task.WriteState);

            query["callId"] = "proof.web.loss";
            h.Task.HandleWebRequest("stashQuery", query);
            Assert.Equal(4, h.Flash.Count);
            Assert.Equal("not_committed", h.Web[3]["data"].Value<string>("state"));
            Assert.Equal("proof.web.loss", h.Web[3].Value<string>("callId"));

            var next = StashRequest("stashTake");
            next["callId"] = "new.write";
            next["payload"]["operationId"] = "stash.test.2";
            h.Task.HandleWebRequest("stashTake", next);
            h.Task.HandleFlashResponse(StashAnswer(h.Flash[2], "committed"), null);
            Assert.Equal("write_pending", h.Task.WriteState);
            Assert.Equal(4, h.Web.Count);
        }

        [Fact]
        public void StashOfflineBeforeSubmission_DoesNotCreateAWriteOrAReceipt()
        {
            using var h = new Harness { Ready = false };
            h.Task.HandleWebRequest("stashTake", StashRequest("stashTake"));
            Assert.Empty(h.Flash);
            Assert.Equal("not_submitted", Assert.Single(h.Web).Value<string>("error"));
            Assert.Equal("idle", h.Task.WriteState);
        }

        private static JObject StashAnswer(JObject query, string state)
        {
            var response = CommonResponse(query.Value<int>("callId"), "stashQuery", "stash.test.1", true);
            response["v"] = 2;
            var data = new JObject { ["success"] = true, ["state"] = state };
            if (state == "committed") data["result"] = StashTakeResult();
            response["data"] = data;
            return response;
        }

        private static JObject StashRequest(string command)
        {
            var envelope = Request(command, "web." + command);
            var payload = (JObject)envelope["payload"];
            payload["v"] = 2;
            if (command == "stashPage") payload["offset"] = 0;
            else
            {
                payload["operationId"] = "stash.test.1";
                if (command != "stashResume") { payload["storeId"] = "stash.store.1"; payload["expectedRevision"] = 5; }
                if (command == "stashTake") payload["entries"] = new JArray(new JObject {
                    ["entryId"] = "stash.store.1.e1", ["revision"] = 2, ["quantity"] = 3 });
            }
            return envelope;
        }

        private static JObject Request(string command, string callId)
        {
            var payload = new JObject
            {
                ["v"] = 1,
                ["panelInstanceId"] = Panel,
                ["sessionGeneration"] = Generation
            };
            if (command == "open" || command == "openMany" || command == "consume")
            {
                payload["operationId"] = "operation." + command;
                payload["source"] = new JObject
                {
                    ["physicalSlot"] = 7,
                    ["slotLease"] = "lease.item.use.7",
                    ["itemName"] = command == "consume" ? "普通hp药剂" : "材料盒子",
                    ["backpackVersion"] = 31
                };
                if (command == "openMany") payload["count"] = 3;
            }
            else if (command == "query")
            {
                payload["operationId"] = "operation.open";
            }
            return new JObject
            {
                ["type"] = "panel",
                ["panel"] = "workbench",
                ["domain"] = "item_use",
                ["cmd"] = command,
                ["callId"] = callId,
                ["panelInstanceId"] = Panel,
                ["payload"] = payload
            };
        }

        private static JObject CommonResponse(
            int callId,
            string command,
            string operationId,
            bool success)
        {
            var response = new JObject
            {
                ["task"] = "item_use_response",
                ["callId"] = callId,
                ["v"] = 1,
                ["success"] = success,
                ["command"] = command,
                ["panelInstanceId"] = Panel,
                ["sessionGeneration"] = Generation
            };
            if (operationId != null) response["operationId"] = operationId;
            return response;
        }

        private static JObject OpenSuccessResponse(int callId)
        {
            JObject response = CommonResponse(
                callId, "open", "operation.open", true);
            response["consumed"] = 1;
            response["remaining"] = 2;
            response["rewardReady"] = true;
            response["rewardBatchId"] = "reward.batch.1";
            response["inboxSummary"] = InboxSummary();
            response["rewardAuthority"] = RewardAuthority();
            return response;
        }

        private static JObject ConsumeSuccessResponse(int callId)
        {
            JObject response = CommonResponse(
                callId, "consume", "operation.consume", true);
            response["consumed"] = 1;
            response["remaining"] = 4;
            response["selectedLane"] = 2;
            return response;
        }

        private static JObject QueryNotFoundResponse(int callId)
        {
            JObject response = CommonResponse(
                callId, "query", "operation.open", true);
            response["found"] = false;
            response["inboxSummary"] = InboxSummary(0, 0, 3);
            return response;
        }

        private static JObject QueryCommittedOpenResponse(int callId)
        {
            JObject response = CommonResponse(
                callId, "query", "operation.open", true);
            response["found"] = true;
            response["receipt"] = new JObject
            {
                ["kind"] = "open",
                ["status"] = "committed",
                ["consumed"] = 1,
                ["remaining"] = 2,
                ["rewardBatchId"] = "reward.batch.1",
                ["rewardReady"] = true
            };
            response["inboxSummary"] = InboxSummary();
            return response;
        }

        private static JObject OpenManySuccessResponse(int callId, bool replayed)
        {
            JObject response = CommonResponse(
                callId, "openMany", "operation.openMany", true);
            response["replayed"] = replayed;
            response["requestedCount"] = 3;
            response["consumed"] = 3;
            response["remaining"] = 12;
            response["packages"] = new JArray
            {
                new JObject { ["ordinal"] = 0, ["batchId"] = "open.41", ["entryCount"] = 2 },
                new JObject { ["ordinal"] = 1, ["batchId"] = "open.42", ["entryCount"] = 0 },
                new JObject { ["ordinal"] = 2, ["batchId"] = "open.43", ["entryCount"] = 1 }
            };
            response["rewardReady"] = true;
            response["inboxSummary"] = InboxSummary();
            response["rewardAuthority"] = RewardAuthority();
            return response;
        }

        private static JObject QueryCommittedOpenManyResponse(int callId)
        {
            JObject response = CommonResponse(
                callId, "query", "operation.openMany", true);
            response["found"] = true;
            response["receipt"] = new JObject
            {
                ["kind"] = "openMany",
                ["status"] = "committed",
                ["consumed"] = 3,
                ["remaining"] = 12,
                ["requestedCount"] = 3,
                ["packages"] = new JArray
                {
                    new JObject { ["ordinal"] = 0, ["batchId"] = "open.41", ["entryCount"] = 2 },
                    new JObject { ["ordinal"] = 1, ["batchId"] = "open.42", ["entryCount"] = 0 },
                    new JObject { ["ordinal"] = 2, ["batchId"] = "open.43", ["entryCount"] = 1 }
                }
            };
            response["inboxSummary"] = InboxSummary();
            return response;
        }

        private static JObject InboxSnapshotResponse(int callId)
        {
            JObject response = CommonResponse(
                callId, "inboxSnapshot", null, true);
            response["inboxSummary"] = InboxSummary();
            response["rewardReady"] = true;
            response["rewardAuthority"] = RewardAuthority();
            return response;
        }

        private static JObject CooldownSnapshotResponse(int callId)
        {
            JObject response = CommonResponse(
                callId, "cooldownSnapshot", null, true);
            var lanes = new JArray();
            for (int lane = 0; lane < 4; lane++)
            {
                bool ready = lane != 2;
                lanes.Add(new JObject
                {
                    ["lane"] = lane,
                    ["ready"] = ready,
                    ["totalSteps"] = ready ? 0 : 90,
                    ["currentStep"] = ready ? 0 : 21,
                    ["progressPercent"] = ready ? 0 : 23,
                    ["animationFrame"] = ready ? 1 : 24,
                    ["remainingMs"] = ready ? 0 : 2300
                });
            }
            response["cooldownLanes"] = lanes;
            return response;
        }

        private static JObject FailureResponse(
            int callId,
            string command,
            string operationId,
            string error)
        {
            JObject response = CommonResponse(
                callId, command, operationId, false);
            response["error"] = error;
            return response;
        }

        private static JObject InboxSummary(
            int batchCount = 1,
            int remainingCount = 1,
            int authorityRevision = 2)
        {
            return new JObject
            {
                ["v"] = 1,
                ["batchCount"] = batchCount,
                ["remainingCount"] = remainingCount,
                ["capacity"] = 64,
                ["authorityRevision"] = authorityRevision,
                ["recoverableRootOperationId"] = "",
                ["recoverableRootStatus"] = "not_started",
                ["recoveryRequired"] = false
            };
        }

        private static JObject RewardAuthority()
        {
            return new JObject
            {
                ["sourceKind"] = "reward_inbox",
                ["chestSessionId"] = "reward.chest.1",
                ["lootContainerId"] = "reward.container.1",
                ["containerEpoch"] = 4,
                ["openAttemptSeq"] = 1,
                ["displayName"] = "待领取物品",
                ["authorityRevision"] = 1,
                ["state"] = "LOOT_ACTIVE",
                ["remainingCount"] = 1,
                ["capacity"] = 8,
                ["columns"] = 8,
                ["recoverableRootOperationId"] = "",
                ["recoverableRootStatus"] = "not_started",
                ["recoveryRequired"] = false,
                ["recoveryOnly"] = false
            };
        }
    }
}
