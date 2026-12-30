using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Tasks;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public partial class NpcShopTaskTests
    {
        internal static void AssertBalanceSummaryCatalog(JObject summary)
        {
            JObject sent = null, web = null;
            using var task = new NpcShopTask(() => true, value => { sent = ParseSent(value); return true; });
            task.SetPostToWeb(value => web = JObject.Parse(value));
            task.HandleWebRequest("snapshot", Request("snapshot", "npc.summary.catalog"));
            JObject response = StateResponse(sent.Value<int>("callId"));
            response["catalog"][0]["balanceSummary"] = summary.DeepClone();
            task.HandleFlashResponse(response, null);
            Assert.True(web.Value<bool>("success"));
            // NPC deliberately transports a safe JSON tree; its presenter owns summary shape.
            Assert.True(JToken.DeepEquals(summary, web["catalog"][0]["balanceSummary"]));
        }
    }

    public partial class ShopTaskTests
    {
        internal static void AssertBalanceSummaryCatalog(JToken summary, bool accepted)
        {
            string sent = null;
            JObject web = null;
            using var task = new ShopTask(() => true, value => { sent = value; return true; });
            task.SetPostToWeb(value => web = JObject.Parse(value));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"shop.summary.catalog\"}"));
            JObject response = ResponseFor(sent, true);
            if (summary != null) response["catalog"][0]["balanceSummary"] = summary.DeepClone();
            task.HandleFlashResponse(response, _ => { });
            Assert.Equal(accepted, web.Value<bool>("success"));
            if (accepted)
                Assert.True(JToken.DeepEquals(summary, web["catalog"][0]["balanceSummary"]));
            else
            {
                Assert.Equal("invalid_response", (string)web["error"]);
                Assert.Null(web["catalog"]);
            }
        }

        [Theory]
        [InlineData("1")]
        [InlineData("1.0")]
        [InlineData("1.5")]
        public void BalanceSummaryCatalogPreservesTokenAcrossSerializer(string weight)
            => AssertBalanceSummaryCatalog(BalanceSummaryConsumerTests.Summary(weight), true);
    }

    public partial class MercTaskTests
    {
        internal static void AssertBalanceSummaryCandidate(JToken summary, bool accepted)
        {
            const string command = "loadout_candidates";
            JObject sent = null, web = null;
            using var task = Bind(new MercTask(() => true,
                (Action<string>)(value => sent = JObject.Parse(value.TrimEnd('\0')))));
            task.SetPostToWeb(value => web = JObject.Parse(value));
            JObject request = Request("{\"callId\":\"merc.summary\",\"mercIndex\":1,\"scope\":\"backpack\"}");
            task.HandleWebRequest(command, request);
            var response = new JObject
            {
                ["task"] = "merc_response", ["callId"] = sent["callId"].DeepClone(), ["success"] = true,
                ["candidates"] = new JArray(new JObject
                {
                    ["source"] = new JObject { ["containerId"] = "背包", ["slot"] = 7, ["expectedLease"] = "lease-7" },
                    ["item"] = BalanceSummaryConsumerTests.Item(summary), ["eligibleSlots"] = new JArray(12)
                })
            };
            task.HandleFlashResponse(response, null);
            Assert.Equal(accepted, web.Value<bool>("success"));
            if (accepted)
                Assert.True(JToken.DeepEquals(summary, web["candidates"][0]["item"]["balanceSummary"]));
            else
            {
                Assert.Equal("malformed_response", web.Value<string>("error"));
                Assert.Null(web["candidates"]);
            }
            // Neither a late response nor an identical command may replay the operation.
            task.HandleFlashResponse(new JObject { ["callId"] = sent["callId"].DeepClone() }, null);
            task.HandleWebRequest(command, request);
            Assert.Equal(0, task.PendingCountForTest);
        }

        [Theory]
        [InlineData("loadout_deliver", false)]
        [InlineData("loadout_replace", false)]
        [InlineData("loadout_withdraw", false)]
        [InlineData("loadout_suppress", false)]
        [InlineData("loadout_deliver", true)]
        [InlineData("loadout_replace", true)]
        [InlineData("loadout_withdraw", true)]
        [InlineData("loadout_suppress", true)]
        public void BalanceSummaryMercWriteReceiptRetainsInventoryAndUnknownResultProofs(string command, bool corruptIdentity)
        {
            JObject sent = null, web = null;
            using var task = Bind(new MercTask(() => true,
                (Action<string>)(value => sent = JObject.Parse(value.TrimEnd('\0')))));
            task.SetPostToWeb(value => web = JObject.Parse(value));
            task.HandleWebRequest(command, Request("{\"callId\":\"merc.summary.write\",\"mercIndex\":1}"));
            JObject snapshot = InventoryTaskTests.BalanceSummarySnapshot(BalanceSummaryConsumerTests.Summary());
            if (corruptIdentity) snapshot["slots"][0]["item"]["displayName"] = "";
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "merc_response", ["callId"] = sent["callId"].DeepClone(), ["success"] = true,
                ["loadout"] = EquipLoadout("12", EquipmentBrief(true), true),
                ["inventorySnapshot"] = snapshot
            }, null);
            Assert.Equal(!corruptIdentity, web.Value<bool>("success"));
            if (corruptIdentity) Assert.Equal("delivery_unknown", web.Value<string>("error"));
            else
            {
                Assert.Equal(1.5, web["inventorySnapshot"]["slots"][0]["item"]["balanceSummary"].Value<double>("weightLayers"));
                Assert.Null(web["inventorySnapshot"]["slots"][0]["item"]["displayIssue"]);
            }
        }
    }

    public partial class PetTaskTests
    {
        internal static void AssertBalanceSummaryCandidate(JToken summary, bool accepted,
            string command = "snapshot")
        {
            JObject sent = null, web = null;
            using var task = Bind(new PetTask(() => true,
                (Action<string>)(value => sent = JObject.Parse(value.TrimEnd('\0')))));
            task.SetPostToWeb(value => web = JObject.Parse(value));
            JObject request = Request("{\"callId\":\"pet.summary\",\"slotIndex\":4}");
            if (command == "equip_weapon") request["source"] = new JObject
                { ["containerId"] = "背包", ["slot"] = 7, ["expectedLease"] = "lease-7" };
            task.HandleWebRequest(command, request);
            JObject state = ManagedWeaponState();
            JObject item = BalanceSummaryConsumerTests.Item(summary);
            state["defaultWeaponView"] = item.DeepClone();
            JObject custody = (JObject)item.DeepClone();
            custody["frozenShot"] = 19;
            custody["frozenSubweaponShot"] = JValue.CreateNull();
            state["weapon"] = custody;
            state["candidates"] = new JArray(new JObject
            {
                ["source"] = new JObject { ["containerId"] = "背包", ["slot"] = 7, ["expectedLease"] = "lease-7" },
                ["item"] = item.DeepClone(), ["eligible"] = true, ["lockReason"] = "",
                ["requirementLevel"] = 8, ["levelLimit"] = 15
            });
            var response = new JObject
            {
                ["task"] = "pet_response", ["callId"] = sent["callId"].DeepClone(), ["success"] = true
            };
            if (command == "snapshot") response["snapshot"] = new JObject
            { ["pets"] = new JArray(new JObject { ["managedLongGun"] = state }) };
            else
            {
                if (command == "withdraw_weapon") state["weapon"] = JValue.CreateNull();
                response["managedLongGun"] = state;
                response["weapon"] = item.DeepClone();
                response["inventorySnapshot"] = InventoryTaskTests.BalanceSummarySnapshot(summary);
            }
            task.HandleFlashResponse(response, null);
            Assert.Equal(accepted, web.Value<bool>("success"));
            if (accepted)
            {
                JToken managed = command == "snapshot"
                    ? web["snapshot"]["pets"][0]["managedLongGun"] : web["managedLongGun"];
                Assert.True(JToken.DeepEquals(summary, managed["candidates"][0]["item"]["balanceSummary"]));
                if (command == "withdraw_weapon") Assert.Equal(JTokenType.Null, managed["weapon"].Type);
                else
                {
                    Assert.True(JToken.DeepEquals(summary, managed["weapon"]["balanceSummary"]));
                    Assert.Equal(19, managed["weapon"].Value<int>("frozenShot"));
                }
                if (command != "snapshot") Assert.True(JToken.DeepEquals(summary, web["weapon"]["balanceSummary"]));
            }
            else
            {
                Assert.Equal(command == "snapshot" ? "malformed_response" : "delivery_unknown", web.Value<string>("error"));
                if (command == "snapshot") Assert.Null(web["requiresReconcile"]);
                else Assert.True(web.Value<bool>("requiresReconcile"));
            }
            task.HandleWebRequest(command, request);
            Assert.Equal(0, task.PendingCountForTest);
        }

        [Theory]
        [InlineData("snapshot", "1.5", true)]
        [InlineData("equip_weapon", "0.5", true)]
        [InlineData("withdraw_weapon", "3.5", true)]
        [InlineData("equip_weapon", "\"1.5\"", false)]
        [InlineData("withdraw_weapon", "1000001", false)]
        public void BalanceSummaryCustodyAndWithdrawalPreserveProofAndUnknownResult(
            string command, string weight, bool accepted)
            => AssertBalanceSummaryCandidate(BalanceSummaryConsumerTests.Summary(weight), accepted, command);
    }

    public sealed partial class ItemUseTaskTests
    {
        internal static void AssertBalanceSummaryPage(JToken summary, bool accepted)
        {
            using var h = new Harness();
            h.Task.HandleWebRequest("stashPage", StashRequest("stashPage"));
            JObject response = SummaryStashPage(h.Flash[0].Value<int>("callId"), summary);
            h.Task.HandleFlashResponse(response, null);
            JObject web = Assert.Single(h.Web);
            Assert.Equal(accepted, web.Value<bool>("success"));
            if (accepted)
                Assert.True(JToken.DeepEquals(summary, web["data"]["entries"][0]["item"]["balanceSummary"]));
            else Assert.Equal("malformed_response", web.Value<string>("error"));
            Assert.Equal("idle", h.Task.WriteState);
            Assert.False(h.Task.TryArmRewardNavigation(Panel, Generation));
        }

        private static JObject SummaryStashPage(int fid, JToken summary)
        {
            JObject response = CommonResponse(fid, "stashPage", null, true);
            response["v"] = 2;
            response["data"] = new JObject
            {
                ["success"] = true, ["storeId"] = "stash.store.1", ["revision"] = 5,
                ["offset"] = 0, ["total"] = 1, ["migrationRequired"] = false, ["pendingOperationId"] = "",
                ["entries"] = new JArray(new JObject
                {
                    ["entryId"] = "stash.store.1.e1", ["revision"] = 2, ["quantity"] = 1,
                    ["item"] = BalanceSummaryConsumerTests.Item(summary)
                })
            };
            return response;
        }

        [Fact]
        public void BalanceSummaryReadCannotUnlockAnUnknownStashTake()
        {
            using var h = new Harness();
            h.SendSucceeds = false;
            h.Task.HandleWebRequest("stashTake", StashRequest("stashTake"));
            Assert.Equal("needs_reconcile", h.Task.WriteState);
            h.SendSucceeds = true;
            h.Task.HandleWebRequest("stashPage", StashRequest("stashPage"));
            h.Task.HandleFlashResponse(SummaryStashPage(h.Flash[1].Value<int>("callId"), BalanceSummaryConsumerTests.Summary()), null);
            Assert.Equal("needs_reconcile", h.Task.WriteState);
            h.Task.HandleWebRequest("stashTake", StashRequest("stashTake"));
            Assert.Equal(2, h.Flash.Count); // No blind write after a healthy read-only page.
            h.Task.HandleWebRequest("stashQuery", StashRequest("stashQuery"));
            JObject query = CommonResponse(h.Flash[2].Value<int>("callId"), "stashQuery", "stash.test.1", true);
            query["v"] = 2;
            query["data"] = new JObject { ["success"] = true, ["state"] = "committed", ["result"] = StashTakeResult() };
            h.Task.HandleFlashResponse(query, null);
            Assert.Equal("idle", h.Task.WriteState);
            Assert.Equal(3, h.Flash.Count);
        }
    }

    public partial class InventoryTaskTests
    {
        internal static JObject BalanceSummarySnapshot(JToken summary)
        {
            JObject snapshot = Snapshot("背包", 50, 0, 50, 201);
            snapshot["slots"][0]["item"]["balanceSummary"] = summary.DeepClone();
            return snapshot;
        }

        [Theory]
        [InlineData("discard")]
        [InlineData("move")]
        [InlineData("merge")]
        [InlineData("swap")]
        [InlineData("autoTransfer")]
        [InlineData("autoTransferBatch")]
        [InlineData("sortAndMerge")]
        public void FractionalSummaryIsPreservedOnEveryInventoryWriteResponse(string command)
        {
            JObject sent = null, web = null;
            using var task = new InventoryTask(() => true, value => { sent = ParseSent(value); return true; });
            task.SetPostToWeb(value => web = JObject.Parse(value));
            task.HandleWebRequest(command, StrictWriteRequest(command, "summary.write." + command));
            JObject response = StrictWriteSuccess(command, sent);
            foreach (JObject snapshot in (JArray)response["snapshots"])
                snapshot["slots"][0]["item"]["balanceSummary"] = BalanceSummaryConsumerTests.Summary();
            if (response["discarded"] is JObject discarded)
                discarded["balanceSummary"] = BalanceSummaryConsumerTests.Summary();
            task.HandleFlashResponse(JObject.Parse(response.ToString(Formatting.None)), _ => { });
            Assert.True(web.Value<bool>("success"));
            Assert.Equal("idle", task.WriteState);
            foreach (JObject snapshot in (JArray)web["snapshots"])
            {
                Assert.Equal(1.5, snapshot["slots"][0]["item"]["balanceSummary"].Value<double>("weightLayers"));
                Assert.Null(snapshot["slots"][0]["item"]["displayIssue"]);
            }
        }
    }
}
