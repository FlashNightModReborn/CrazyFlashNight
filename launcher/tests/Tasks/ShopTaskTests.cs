using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Threading;
using Newtonsoft.Json.Linq;
using Xunit;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using CF7Launcher.Tests.Contracts;

namespace CF7Launcher.Tests.Tasks
{
    public partial class ShopTaskTests
    {
        private const string OwnerA = "panel.kshop.owner-a";
        private const string OwnerB = "panel.kshop.owner-b";
        private const string FingerprintA = "kpr1.0123456789abcdef.0";
        private const string FingerprintB = "kpr1.2222222222222222.0";

        private static JObject Request(string json, string owner = OwnerA)
        {
            var request = JObject.Parse(json);
            request["panel"] = "kshop";
            request["panelInstanceId"] = owner;
            return request;
        }

        private static JObject Own(JObject request, string owner = OwnerA)
        {
            request["panel"] = "kshop";
            request["panelInstanceId"] = owner;
            return request;
        }

        private static void AssertOwner(JObject response, string cmd, string owner = OwnerA)
        {
            Assert.Equal("kshop", (string)response["panel"]);
            Assert.Equal(owner, (string)response["panelInstanceId"]);
            Assert.Equal(cmd, (string)response["cmd"]);
            Assert.Null(response["domain"]);
        }

        private static JObject ParseSent(string payload)
        {
            return JObject.Parse(payload.TrimEnd('\0'));
        }

        private static JObject CatalogItem()
        {
            return new JObject
            {
                ["idx"] = 0,
                ["id"] = "catalog.alpha",
                ["item"] = "rule.alpha",
                ["type"] = "测试专柜",
                ["price"] = 10,
                ["displayname"] = "展示 Beta",
                ["majorType"] = "消耗品",
                ["subType"] = "药剂",
                ["actionType"] = "",
                ["weaponType"] = "",
                ["setId"] = "",
                ["setName"] = "",
                ["setOrder"] = 0,
                ["level"] = 1,
                ["icon"] = "icon.gamma",
                ["maxQuantity"] = 999999
            };
        }

        [Theory]
        [InlineData("bulkQuery", "{}")]
        [InlineData("saveCart", "{\"cart\":[]}")]
        public void NavigationLeaseRejectsBusinessUntilRelease(string command, string json)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(wire => posted.Add(JObject.Parse(wire)));
            task.BindMaterialShopNavigationOwner("kshop", OwnerA);
            Assert.True(task.TryAcquireMaterialShopNavigationLease("kshop", OwnerA, "lease.shop.1", out var witness));
            var request = Request(json);
            request["callId"] = "wb.lease.1";
            task.HandleWebRequest(command, request);
            task.HandleWebRequest(command, request);
            Assert.Empty(sent);
            Assert.Equal("busy", (string)Assert.Single(posted)["error"]);
            Assert.True(task.IsMaterialShopNavigationLeaseCurrent(witness));
            Assert.True(task.ReleaseMaterialShopNavigationLease(witness));
            task.HandleWebRequest(command, request);
            Assert.Empty(sent);
            request["callId"] = "wb.lease.2";
            task.HandleWebRequest(command, request);
            Assert.Single(sent);
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void NavigationWitnessCannotReleaseAReplacementLease(bool clearPending)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(wire => posted.Add(JObject.Parse(wire)));
            task.BindMaterialShopNavigationOwner("kshop", OwnerA);
            Assert.True(task.TryAcquireMaterialShopNavigationLease("kshop", OwnerA, "lease.a", out var old));
            if (clearPending) task.ClearPending();
            task.BindMaterialShopNavigationOwner("kshop", OwnerB);
            Assert.True(task.TryAcquireMaterialShopNavigationLease("kshop", OwnerB, "lease.b", out var current));
            Assert.False(task.IsMaterialShopNavigationLeaseCurrent(old));
            Assert.False(task.ReleaseMaterialShopNavigationLease(old));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"wb.lease.rebound\"}", OwnerB));
            Assert.Empty(sent);
            Assert.Equal("busy", (string)Assert.Single(posted)["error"]);
            Assert.True(task.IsMaterialShopNavigationLeaseCurrent(current));
        }

        [Fact]
        public void DispatchedCartReportingBusyRequiresFreshRead()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(wire => posted.Add(JObject.Parse(wire)));
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.busy.sent\",\"cart\":[]}"));
            task.HandleFlashResponse(ResponseFor(Assert.Single(sent), false, "busy"), _ => { });
            var result = Assert.Single(posted);
            Assert.Equal("reconcile_required", (string)result["error"]);
            Assert.Equal("busy", (string)result["cause"]);
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.busy.next\",\"cart\":[]}"));
            Assert.Single(sent);
            Assert.Equal("reconcile_required", (string)posted[^1]["error"]);
        }

        [Theory]
        [InlineData(40)]
        [InlineData(41)]
        [InlineData(233)]
        [InlineData(255)]
        [InlineData(256)]
        [InlineData(257)]
        public void HistoricalCartReadKeepsOrderAndPreservesWriteLimit(int count)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(wire => posted.Add(JObject.Parse(wire)));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"wb.large.read\"}"));
            var response = ResponseFor(Assert.Single(sent), true);
            var catalog = new JArray();
            var cart = new JArray();
            for (int index = 0; index < count; index++)
            {
                var item = CatalogItem();
                item["idx"] = index;
                item["id"] = "sku." + index;
                catalog.Add(item);
                cart.Add(new JObject { ["idx"] = count - index - 1, ["qty"] = 1 });
            }
            response["catalog"] = catalog;
            response["cart"] = cart;
            task.HandleFlashResponse(response, _ => { });
            var read = Assert.Single(posted);
            Assert.Equal(count <= 256, (bool)read["success"]);
            if (count <= 256) Assert.True(JToken.DeepEquals(cart, read["cart"]));
            task.HandleWebRequest("saveCart", Own(new JObject { ["callId"] = "wb.large.save", ["cart"] = cart }));
            Assert.Equal(count <= 40 ? 2 : 1, sent.Count);
            if (count > 40) Assert.Equal("invalid_payload", (string)posted[^1]["error"]);
        }

        private static JArray PurchasedLegacy()
        {
            return new JArray
            {
                new JArray(
                    "catalog.alpha", "rule.alpha", "测试专柜", 10, 2)
            };
        }

        private static JArray PurchasedView()
        {
            return new JArray(new JObject
            {
                ["purchasedIdx"] = 0,
                ["item"] = "rule.alpha",
                ["displayname"] = "展示 Beta",
                ["icon"] = "icon.gamma",
                ["quantity"] = 2,
                ["rowFingerprint"] = FingerprintA
            });
        }

        private static JArray PurchasedLegacyTwo()
        {
            return new JArray
            {
                new JArray("catalog.alpha", "rule.alpha", "测试专柜", 10, 2),
                new JArray("catalog.beta", "rule.beta", "测试专柜", 5, 1)
            };
        }

        private static JObject PurchasedViewBeta(int index)
        {
            return new JObject
            {
                ["purchasedIdx"] = index,
                ["item"] = "rule.beta",
                ["displayname"] = "展示 Gamma",
                ["icon"] = "icon.delta",
                ["quantity"] = 1,
                ["rowFingerprint"] = FingerprintB
            };
        }

        private static JArray PurchasedViewTwo()
        {
            return new JArray(
                new JObject
                {
                    ["purchasedIdx"] = 0,
                    ["item"] = "rule.alpha",
                    ["displayname"] = "展示 Beta",
                    ["icon"] = "icon.gamma",
                    ["quantity"] = 2,
                    ["rowFingerprint"] = FingerprintA
                },
                PurchasedViewBeta(1));
        }

        private static JObject CheckoutLine(int quantity = 1)
        {
            return new JObject
            {
                ["catalogIndex"] = 0,
                ["itemName"] = "rule.alpha",
                ["displayName"] = "展示 Beta",
                ["icon"] = "icon.gamma",
                ["quantity"] = quantity,
                ["unitPrice"] = 10,
                ["total"] = 10 * quantity,
                ["maxQuantity"] = 999999,
                ["maxAffordable"] = 10,
                ["maxByCapacity"] = 999999,
                ["maxPurchasable"] = 10,
                ["itemKind"] = "stack"
            };
        }


        private static JObject TestShopBinding()
        {
            return new JObject { ["slot"] = "test.shop", ["saveId"] = "0123456789abcdef0123456789abcdef" };
        }

        private static JObject ResolveShop(string payload, string status)
        {
            JObject result = ResponseFor(payload, true);
            var operation = (JObject)ParseSent(payload)["shopProbe"];
            Assert.NotNull(operation);
            result["shopResult"] = new JObject { ["operation"] = operation.DeepClone(), ["status"] = status };
            return result;
        }

        [Theory]
        [InlineData("checkoutCommit")]
        [InlineData("checkout")]
        [InlineData("claim")]
        [InlineData("claimBatch")]
        public void AssetDisconnect_RequiresTerminalResultForTheOriginalOperation(string cmd)
        {
            var sent = new List<string>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            JObject posted = null;
            task.SetPostToWeb(value => posted = JObject.Parse(value));
            if (cmd == "claimBatch")
            {
                SeedBulk(task, sent);
                task.HandleWebRequest(cmd, BatchRequest("target.write", "kcb.disconnect", "shop.test.1", FingerprintA));
            }
            else BeginWrite(task, sent, cmd);
            var original = (JObject)ParseSent(sent[^1])["shopOperation"];
            Assert.NotNull(original);
            int before = sent.Count;
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"premature\"}"));
            Assert.Equal("busy", (string)posted["error"]);
            Assert.Equal(before, sent.Count);
            task.ClearPending();

            foreach (var fault in new[] { "snapshot", "wrongId", "slot", "saveId", "unknown", "badRows" })
            {
                if (fault == "badRows" && cmd != "claimBatch") continue;
                task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"poll." + fault + "\"}", OwnerB));
                var query = ParseSent(sent[^1]);
                Assert.True(JToken.DeepEquals(original, query["shopProbe"]));
                Assert.Null(query["shopOperation"]);
                var response = ResolveShop(sent[^1], "confirmed");
                switch (fault)
                {
                    case "snapshot": response.Remove("shopResult"); break;
                    case "wrongId": response["shopResult"]["operation"]["id"] = "another"; break;
                    case "slot": response["shopBinding"]["slot"] = "other"; break;
                    case "saveId": response["shopBinding"]["saveId"] = "ffffffffffffffffffffffffffffffff"; break;
                    case "unknown": response["shopResult"]["status"] = "unknown"; break;
                    case "badRows": response["shopResult"]["operation"]["request"]["rows"][0] = FingerprintB; break;
                }
                task.HandleFlashResponse(response, _ => { });
                Assert.False((bool)posted["success"]);
                before = sent.Count;
                task.HandleWebRequest("claimBatch", BatchRequest("block." + fault, "kcb.other", "shop.test.1", FingerprintA));
                Assert.Equal(before, sent.Count);
                Assert.Equal("reconcile_required", (string)posted["error"]);
            }
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"poll.finished\"}", OwnerB));
            task.HandleFlashResponse(ResolveShop(sent[^1], "not_committed"), _ => { });
            Assert.True((bool)posted["success"]);
            Assert.Equal("not_committed", (string)posted["settlement"]["status"]);
            Assert.Equal("target.write", (string)posted["settlement"]["callId"]);
            Assert.Equal(cmd, (string)posted["settlement"]["cmd"]);
            Assert.Null(posted["shopOperation"]);
            Assert.Null(posted["shopBinding"]);
            Assert.Null(posted["shopResult"]);
            before = sent.Count;
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"after\",\"cart\":[]}", OwnerB));
            Assert.Equal(before + 1, sent.Count);
        }

        [Theory]
        [InlineData("checkoutCommit", "commit_pending", "not_committed")]
        [InlineData("claim", "commit_pending", "not_committed")]
        [InlineData("claimBatch", "commit_pending", "not_committed")]
        [InlineData("checkoutCommit", "reconcile_required", "confirmed")]
        [InlineData("claim", "reconcile_required", "confirmed")]
        [InlineData("claimBatch", "reconcile_required", "confirmed")]
        public void AmbiguousAdmission_OnlyTerminalProbeReopensWrites(string cmd, string error, string status)
        {
            var sent = new List<string>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            JObject posted = null;
            task.SetPostToWeb(value => posted = JObject.Parse(value));
            BeginWrite(task, sent, cmd);
            var operation = ParseSent(sent[^1])["shopOperation"];
            Assert.NotNull(operation);
            var refusal = ResponseFor(sent[^1], false, error);
            refusal.Remove("purchasedToken"); // admitShop rejects before reading the purchased list.
            task.HandleFlashResponse(refusal, _ => { });
            Assert.Equal("reconcile_required", (string)posted["error"]);
            Assert.Equal(error, (string)posted["cause"]);

            task.HandleWebRequest("bulkQuery", Own(new JObject { ["callId"] = "still.pending" }));
            Assert.True(JToken.DeepEquals(operation, ParseSent(sent[^1])["shopProbe"]));
            task.HandleFlashResponse(ResponseFor(sent[^1], false, "commit_pending"), _ => { });
            Assert.Equal("commit_pending", (string)posted["error"]);
            int before = sent.Count;
            task.HandleWebRequest("claimBatch", BatchRequest("blocked", "kcb.blocked", "shop.test.1", FingerprintA));
            Assert.Equal(before, sent.Count);
            Assert.Equal("reconcile_required", (string)posted["error"]);

            task.HandleWebRequest("bulkQuery", Own(new JObject { ["callId"] = "settle" }));
            Assert.True(JToken.DeepEquals(operation, ParseSent(sent[^1])["shopProbe"]));
            var terminal = ResolveShop(sent[^1], status);
            if (status == "confirmed" && cmd == "checkoutCommit") terminal["kpoints"] = 90;
            if (status == "confirmed" && cmd != "checkoutCommit")
            {
                terminal["purchased"] = new JArray();
                terminal["purchasedView"] = new JArray();
            }
            terminal["purchasedToken"] = "shop.test.3";
            task.HandleFlashResponse(terminal, _ => { });
            Assert.True((bool)posted["success"]);
            Assert.Equal("target.write", (string)posted["settlement"]["callId"]);
            Assert.Equal(cmd, (string)posted["settlement"]["cmd"]);
            Assert.Equal(status, (string)posted["settlement"]["status"]);
            before = sent.Count;
            task.HandleWebRequest("checkout", FreshCheckout("next.write"));
            Assert.Equal(before + 1, sent.Count);
            Assert.Equal("checkout", (string)ParseSent(sent[^1])["shopOperation"]["kind"]);
        }

        private static JObject FreshCheckout(string callId)
        {
            return Own(new JObject
            {
                ["callId"] = callId,
                ["cart"] = new JArray(new JObject { ["idx"] = 0, ["qty"] = 1 })
            });
        }

        [Theory]
        [InlineData("checkoutCommit")]
        [InlineData("claim")]
        [InlineData("claimBatch")]
        public void StaleBinding_RequiresFreshAuthorityWithoutProbingTheOldSave(string cmd)
        {
            var sent = new List<string>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            JObject posted = null;
            task.SetPostToWeb(value => posted = JObject.Parse(value));
            BeginWrite(task, sent, cmd);
            var stale = ResponseFor(sent[^1], false, "stale_binding");
            stale.Remove("purchasedToken");
            task.HandleFlashResponse(stale, _ => { });
            Assert.Equal("stale_binding", (string)posted["error"]);
            Assert.Null(posted["cause"]);
            int before = sent.Count;
            task.HandleWebRequest("checkout", FreshCheckout("no.binding"));
            Assert.Equal(before, sent.Count);
            Assert.Equal("stale_state", (string)posted["error"]);
            Assert.Equal("not_sent", (string)posted["cause"]);

            task.HandleWebRequest("bulkQuery", Own(new JObject { ["callId"] = "fresh.read" }));
            Assert.Null(ParseSent(sent[^1])["shopProbe"]);
            var refresh = ResponseFor(sent[^1], true);
            const string newSave = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
            refresh["shopBinding"]["saveId"] = newSave;
            task.HandleFlashResponse(refresh, _ => { });
            Assert.True((bool)posted["success"]);
            Assert.Null(posted["settlement"]);
            task.HandleWebRequest("checkout", FreshCheckout("fresh.write"));
            Assert.Equal(newSave, (string)ParseSent(sent[^1])["shopOperation"]["saveId"]);
            task.HandleFlashResponse(ResponseFor(sent[^1], true), _ => { });
            Assert.True((bool)posted["success"]);
            Assert.Equal("fresh.write", (string)posted["callId"]);
        }

        [Fact]
        public void SaveAuthoritySwitch_DropsForeignProbeButReplayKeepsCurrentTrade()
        {
            var sent = new List<string>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            JObject posted = null;
            task.SetPostToWeb(value => posted = JObject.Parse(value));
            const string saveA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
            const string saveB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
            void Refresh(string callId, string slot, string saveId)
            {
                int count = sent.Count;
                task.HandleWebRequest("bulkQuery", Own(new JObject { ["callId"] = callId }));
                Assert.Equal(count + 1, sent.Count);
                Assert.Null(ParseSent(sent[^1])["shopProbe"]);
                var response = ResponseFor(sent[^1], true);
                response["shopBinding"]["slot"] = slot;
                response["shopBinding"]["saveId"] = saveId;
                task.HandleFlashResponse(response, _ => { });
                Assert.Equal(callId, (string)posted["callId"]);
                Assert.Null(posted["settlement"]);
            }

            task.BindSaveAuthority("slot.a", "owner.a");
            Refresh("read.a", "slot.a", saveA);
            Assert.True((bool)posted["success"]);
            task.HandleWebRequest("checkout", FreshCheckout("write.a"));
            var oldWire = sent[^1];
            Assert.Equal(saveA, (string)ParseSent(oldWire)["shopOperation"]["saveId"]);
            task.ClearPending();
            task.HandleWebRequest("bulkQuery", Own(new JObject { ["callId"] = "probe.a" }));
            var oldProbe = sent[^1];
            Assert.True(JToken.DeepEquals(ParseSent(oldWire)["shopOperation"], ParseSent(oldProbe)["shopProbe"]));

            task.BindSaveAuthority("slot.b", "owner.b");
            posted = null;
            task.HandleFlashResponse(ResolveShop(oldProbe, "confirmed"), _ => { });
            task.HandleFlashResponse(ResponseFor(oldWire, true), _ => { });
            Assert.Null(posted);
            Refresh("stale.a", "slot.a", saveA);
            Assert.Equal("invalid_response", (string)posted["error"]);
            int before = sent.Count;
            task.HandleWebRequest("checkout", FreshCheckout("wrong.slot"));
            Assert.Equal(before, sent.Count);
            Assert.Equal("not_sent", (string)posted["cause"]);
            Refresh("read.b", "slot.b", saveB);
            Assert.True((bool)posted["success"]);
            task.HandleWebRequest("checkout", FreshCheckout("write.b"));
            var operationB = ParseSent(sent[^1])["shopOperation"];
            Assert.Equal("slot.b", (string)operationB["slot"]);
            Assert.Equal(saveB, (string)operationB["saveId"]);
            task.BindSaveAuthority("slot.b", "owner.b");
            task.HandleFlashResponse(ResponseFor(sent[^1], false, "commit_pending"), _ => { });
            Assert.Equal("reconcile_required", (string)posted["error"]);
            task.BindSaveAuthority("slot.b", "owner.b");
            task.HandleWebRequest("bulkQuery", Own(new JObject { ["callId"] = "probe.b" }));
            Assert.True(JToken.DeepEquals(operationB, ParseSent(sent[^1])["shopProbe"]));
            var terminal = ResolveShop(sent[^1], "not_committed");
            terminal["shopBinding"]["slot"] = "slot.b";
            terminal["shopBinding"]["saveId"] = saveB;
            task.HandleFlashResponse(terminal, _ => { });
            Assert.Equal("write.b", (string)posted["settlement"]["callId"]);
            task.HandleWebRequest("checkout", FreshCheckout("retry.b"));
            task.HandleFlashResponse(ResponseFor(sent[^1], true), _ => { });
            Assert.True((bool)posted["success"]);
            Assert.Equal("retry.b", (string)posted["callId"]);

            task.BindSaveAuthority("slot.a", "owner.a2");
            Refresh("return.a", "slot.a", saveA);
            Assert.True((bool)posted["success"]);
            task.HandleWebRequest("checkout", FreshCheckout("write.a2"));
            Assert.Equal(saveA, (string)ParseSent(sent[^1])["shopOperation"]["saveId"]);
            task.BindSaveAuthority("slot.a", "owner.a3");
            Refresh("replace.a", "slot.a", saveA);
            Assert.True((bool)posted["success"]);
        }

        [Fact]
        public void LostBatchResponse_OnlyExactConfirmationUnlocksAndLateRepliesCannotRepeat()
        {
            var sent = new List<string>();
            using var task = SeedTwoRowAuthority(sent, out var posted);
            task.HandleWebRequest("claimBatch", BatchRequest("lost.batch", "kcb.lost", "shop.test.1", FingerprintA));
            var original = sent[^1];
            var dropped = BatchResponseFor(original, false, new JArray(FingerprintA),
                new JArray(PurchasedLegacyTwo()[1]), new JArray(PurchasedViewBeta(0)), "shop.test.2", "shop.test.2");
            task.ClearPending();
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"probe.one\"}", OwnerB));
            var terminal = ResolveShop(sent[^1], "confirmed");
            terminal["purchased"] = dropped["purchased"].DeepClone();
            terminal["purchasedView"] = dropped["purchasedView"].DeepClone();
            terminal["purchasedToken"] = "shop.test.3";
            task.HandleFlashResponse(terminal, _ => { });
            var resolved = Assert.Single(posted);
            Assert.True((bool)resolved["success"]);
            Assert.Equal("confirmed", (string)resolved["settlement"]["status"]);
            Assert.Equal("lost.batch", (string)resolved["settlement"]["callId"]);
            Assert.Equal(FingerprintB, (string)resolved["purchased"][0]["rowFingerprint"]);
            task.HandleFlashResponse(dropped, _ => { });
            Assert.Single(posted);
            task.HandleWebRequest("claimBatch", BatchRequest("second", "kcb.new", "shop.test.1", FingerprintA));
            Assert.True((bool)ParseSent(sent[^1])["replayOnly"]);
        }

        [Fact]
        public void CrossBindingAndInjectedOperation_AreNotAcceptedAsResults()
        {
            var sent = new List<string>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            JObject posted = null;
            task.SetPostToWeb(value => posted = JObject.Parse(value));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"forged\",\"shopProbe\":{}}"));
            Assert.Empty(sent);
            Assert.Equal("invalid_payload", (string)posted["error"]);
            BeginWrite(task, sent, "claim");
            var wrong = ResponseFor(sent[^1], true);
            wrong["shopOperation"]["saveId"] = "ffffffffffffffffffffffffffffffff";
            task.HandleFlashResponse(wrong, _ => { });
            Assert.Equal("reconcile_required", (string)posted["error"]);
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"checked\"}"));
            var finished = ResolveShop(sent[^1], "confirmed");
            finished["purchased"] = new JArray();
            finished["purchasedView"] = new JArray();
            finished["purchasedToken"] = "shop.test.3";
            task.HandleFlashResponse(finished, _ => { });
            Assert.True((bool)posted["success"]);
            Assert.Equal("confirmed", (string)posted["settlement"]["status"]);
        }

        [Fact]
        public void AssetTimeout_NeitherAFreshListNorLateOriginalResponseIsProof()
        {
            var sent = new List<string>();
            using var timeout = new ManualResetEventSlim(false);
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; }, 250);
            JObject posted = null;
            task.SetPostToWeb(value => {
                posted = JObject.Parse(value);
                if ((string)posted["error"] == "timeout" && (string)posted["callId"] == "target.write")
                    timeout.Set();
            });
            BeginWrite(task, sent, "checkoutCommit");
            var original = sent[^1];
            Assert.True(timeout.Wait(TimeSpan.FromSeconds(3)));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"check.timeout\"}"));
            task.HandleFlashResponse(ResponseFor(sent[^1], true), _ => { });
            Assert.False((bool)posted["success"]);
            task.HandleFlashResponse(ResponseFor(original, true), _ => { });
            int before = sent.Count;
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"still.locked\",\"cart\":[]}"));
            Assert.Equal(before, sent.Count);
            Assert.Equal("reconcile_required", (string)posted["error"]);
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"resolve.timeout\"}"));
            task.HandleFlashResponse(ResolveShop(sent[^1], "not_committed"), _ => { });
            Assert.Equal("not_committed", (string)posted["settlement"]["status"]);
        }

        private static JObject ResponseFor(string payload, bool success, string error = null)
        {
            var sent = ParseSent(payload);
            var response = new JObject
            {
                ["task"] = "shop_response",
                ["callId"] = (int)sent["callId"],
                ["success"] = success
            };
            if (sent["shopOperation"] != null) response["shopOperation"] = sent["shopOperation"].DeepClone();
            if (error != null) response["error"] = error;
            if (!success && (string)sent["action"] == "shopClaim")
                response["purchasedToken"] = "shop.test.1";
            if (success && (string)sent["action"] == "shopSaveCart")
            {
                response["v"] = 1;
                response["cart"] = sent["cart"] != null
                    ? sent["cart"].DeepClone() : new JArray();
            }
            if (success && (string)sent["action"] == "shopBulkQuery")
            {
                response["shopBinding"] = TestShopBinding();
                response["catalog"] = new JArray(CatalogItem());
                response["cart"] = new JArray();
                response["cartAdjusted"] = false;
                response["purchased"] = PurchasedLegacy();
                response["purchasedView"] = PurchasedView();
                response["kpoints"] = 100;
                response["playerLevel"] = 20;
                response["reverseLevel"] = 0;
                response["purchasedToken"] = "shop.test.1";
            }
            if (success && (string)sent["action"] == "shopCheckout")
            {
                int quantity = sent["cart"] is JArray legacyCart && legacyCart.Count > 0
                    ? legacyCart[0].Value<int>("qty") : 1;
                response["v"] = 1;
                response["newBalance"] = 100 - 10 * quantity;
                response["delivered"] = new JArray(CheckoutLine(quantity));
                response["cart"] = new JArray();
                response["purchased"] = PurchasedLegacy();
                response["purchasedView"] = PurchasedView();
                response["catalog"] = new JArray(CatalogItem());
                response["purchasedToken"] = "shop.test.1";
            }
            if (success && (string)sent["action"] == "shopCheckoutPreview")
            {
                int quantity = sent["cart"] is JArray previewCart && previewCart.Count > 0
                    ? previewCart[0].Value<int>("qty") : 1;
                int total = 10 * quantity;
                response["v"] = 1;
                response["checkoutToken"] = "kcheckout.test.1";
                response["purchaseLines"] = new JArray(CheckoutLine(quantity));
                response["total"] = total;
                response["balance"] = 100;
                response["projectedBalance"] = 100 - total;
                response["canCommit"] = total <= 100;
                response["blockingError"] = total <= 100 ? "" : "insufficient_kpoints";
            }
            if (success && (string)sent["action"] == "shopCheckoutCommit")
            {
                response["v"] = 1;
                response["newBalance"] = 90;
                response["delivered"] = new JArray(CheckoutLine());
                response["cart"] = new JArray();
                response["purchased"] = PurchasedLegacy();
                response["purchasedView"] = PurchasedView();
                response["catalog"] = new JArray(CatalogItem());
                response["purchasedToken"] = "shop.test.1";
            }
            if (success && (string)sent["action"] == "shopClaim")
            {
                response["purchased"] = new JArray();
                response["purchasedView"] = new JArray();
                response["catalog"] = new JArray(CatalogItem());
                response["purchasedToken"] = "shop.test.2";
            }
            return response;
        }

        private static void SeedBulk(ShopTask task, List<string> sent,
            string callId = "seed.bulk")
        {
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"" + callId + "\"}"));
            string payload = sent[sent.Count - 1];
            task.HandleFlashResponse(ResponseFor(payload, true), _ => { });
        }

        private static string SeedPreview(ShopTask task, List<string> sent,
            string prefix = "seed.preview")
        {
            SeedBulk(task, sent, prefix + ".bulk");
            task.HandleWebRequest("checkoutPreview", Request(
                "{\"callId\":\"" + prefix + ".request\",\"v\":1,\"cart\":[{\"idx\":0,\"qty\":1}]}"));
            string payload = sent[sent.Count - 1];
            task.HandleFlashResponse(ResponseFor(payload, true), _ => { });
            return "kcheckout.test.1";
        }

        private static void BeginWrite(ShopTask task, List<string> sent,
            string cmd, string callId = "target.write")
        {
            if (cmd == "claimBatch")
            {
                SeedBulk(task, sent, callId + ".seed");
                task.HandleWebRequest(cmd, BatchRequest(callId, "kcb." + callId, "shop.test.1", FingerprintA));
                return;
            }
            if (cmd == "checkoutCommit")
            {
                string token = SeedPreview(task, sent, callId + ".seed");
                task.HandleWebRequest(cmd, Request(
                    "{\"callId\":\"" + callId + "\",\"v\":1,\"expectedCheckoutToken\":\"" + token + "\"}"));
                return;
            }
            if (cmd == "claim")
            {
                SeedBulk(task, sent, callId + ".seed");
                task.HandleWebRequest(cmd, Request(
                    "{\"callId\":\"" + callId + "\",\"v\":1,\"purchasedIdx\":0,"
                    + "\"expectedPurchasedToken\":\"shop.test.1\","
                    + "\"expectedRowFingerprint\":\"" + FingerprintA + "\"}"));
                return;
            }
            if (cmd == "checkout")
                SeedBulk(task, sent, callId + ".seed");
            task.HandleWebRequest(cmd, Request(
                "{\"callId\":\"" + callId + "\",\"cart\":[{\"idx\":0,\"qty\":1}]}"));
        }

        [Theory]
        [InlineData(40, true)]
        [InlineData(41, true)]
        [InlineData(256, true)]
        [InlineData(257, false)]
        public void BulkCartReadLimit_IsSeparateFromFortyLineWriteLimit(int count, bool accepted)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(() => true, message => { sent.Add(message); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"shop.read." + count + "\"}"));
            var response = ResponseFor(sent[0], true);
            var catalog = new JArray();
            var cart = new JArray();
            for (int i = 0; i < Math.Max(1, count); i++)
            {
                var item = CatalogItem();
                item["idx"] = i; item["id"] = "catalog." + i; item["item"] = "rule." + i;
                item["displayname"] = "展示 " + i; item["icon"] = "icon." + i;
                catalog.Add(item);
                if (i < count) cart.Add(new JObject { ["idx"] = i, ["qty"] = 1 });
            }
            response["catalog"] = catalog; response["cart"] = cart;
            task.HandleFlashResponse(response, _ => { });
            Assert.Single(posted);
            Assert.Equal(accepted, (bool)posted[0]["success"]);
            if (accepted) Assert.Equal(count, ((JArray)posted[0]["cart"]).Count);
        }

        [Fact]
        public void SaveCartWriteLimit_RemainsFortyBeforeFlashDispatch()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(() => true, message => { sent.Add(message); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            var cart = new JArray();
            for (int i = 0; i < 41; i++) cart.Add(new JObject { ["idx"] = i, ["qty"] = 1 });
            task.HandleWebRequest("saveCart", Own(new JObject { ["callId"] = "shop.write.41", ["cart"] = cart }));
            Assert.Empty(sent);
            Assert.Single(posted);
            Assert.False((bool)posted[0]["success"]);
            Assert.Equal("invalid_payload", (string)posted[0]["error"]);
        }

        [Fact]
        public void HandleWebRequest_Disconnected_ReturnsExactOwnerError()
        {
            string posted = null;
            var task = new ShopTask(() => false, _ => true);
            task.SetPostToWeb(json => posted = json);

            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"wb.s.1.1\"}"));

            var response = JObject.Parse(posted);
            Assert.Equal("panel_resp", (string)response["type"]);
            Assert.Equal("wb.s.1.1", (string)response["callId"]);
            Assert.Equal("disconnected", (string)response["error"]);
            AssertOwner(response, "bulkQuery");
        }

        [Theory]
        [InlineData("bulkQuery", "shopBulkQuery")]
        [InlineData("tooltip", "shopTooltip")]
        [InlineData("saveCart", "shopSaveCart")]
        [InlineData("checkoutPreview", "shopCheckoutPreview")]
        [InlineData("checkoutCommit", "shopCheckoutCommit")]
        [InlineData("checkout", "shopCheckout")]
        [InlineData("claim", "shopClaim")]
        [InlineData("claimBatch", "shopClaimBatch")]
        public void HandleWebRequest_KnownCommand_ForwardsTrustedAction(string cmd, string action)
        {
            var sent = new List<string>();
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            var request = Request("{\"callId\":\"wb.s.1.1\"}");
            if (cmd == "tooltip") request["idx"] = 0;
            if (cmd == "saveCart" || cmd == "checkout")
                request["cart"] = new JArray(
                    new JObject { ["idx"] = 0, ["qty"] = 2 });
            if (cmd == "checkoutPreview")
            {
                request["v"] = 1;
                request["cart"] = new JArray(
                    new JObject { ["idx"] = 0, ["qty"] = 2 });
            }
            if (cmd == "checkoutCommit")
            {
                request["v"] = 1;
                request["expectedCheckoutToken"] = SeedPreview(task, sent);
            }
            if (cmd == "claim")
            {
                SeedBulk(task, sent);
                request["v"] = 1;
                request["purchasedIdx"] = 0;
                request["expectedPurchasedToken"] = "shop.test.1";
                request["expectedRowFingerprint"] = FingerprintA;
            }
            if (cmd == "claimBatch")
            {
                SeedBulk(task, sent);
                request["v"] = 1;
                request["batchOperationId"] = "kcb.test.1";
                request["expectedPurchasedToken"] = "shop.test.1";
                request["rows"] = new JArray(FingerprintA);
            }
            if (cmd == "tooltip" || cmd == "saveCart"
                || cmd == "checkoutPreview" || cmd == "checkout")
                SeedBulk(task, sent, "known." + cmd + ".bulk");
            request["action"] = "evil";
            request["task"] = "evil";
            int before = sent.Count;

            task.HandleWebRequest(cmd, request);

            Assert.Equal(before + 1, sent.Count);
            var message = ParseSent(sent[sent.Count - 1]);
            Assert.Equal("cmd", (string)message["task"]);
            Assert.Equal(action, (string)message["action"]);
            if (cmd == "saveCart" || cmd == "checkout" || cmd == "checkoutPreview")
                Assert.Equal(2, (int)message["cart"][0]["qty"]);
            if (cmd == "claimBatch")
                Assert.False((bool)message["replayOnly"], "fresh bind injects replayOnly:false");
            Assert.Null(message["cmd"]);
            Assert.Null(message["panel"]);
            Assert.Null(message["panelInstanceId"]);
            Assert.Null(message["domain"]);
        }

        [Fact]
        public void KShopDomainMustBeCompletelyAbsentBeforeFlashDispatch()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            JToken[] invalidDomains =
            {
                JValue.CreateString(""),
                JValue.CreateNull(),
                new JObject(),
                JValue.CreateString("inventory")
            };
            for (int i = 0; i < invalidDomains.Length; i++)
            {
                JObject request = Request(
                    "{\"callId\":\"wb.domain." + i + "\"}");
                request["domain"] = invalidDomains[i];
                task.HandleWebRequest("bulkQuery", request);
            }

            Assert.Empty(sent);
            Assert.Equal(invalidDomains.Length, posted.Count);
            Assert.All(posted, response =>
            {
                Assert.Equal("invalid_domain", (string)response["error"]);
                AssertOwner(response, "bulkQuery");
            });

            task.HandleWebRequest(
                "bulkQuery",
                Request("{\"callId\":\"wb.domain.absent\"}"));
            JObject flash = ParseSent(Assert.Single(sent));
            Assert.Null(flash["domain"]);
        }

        [Theory]
        [MemberData(nameof(PanelContractVectors.KShopPurchaseQuantityAll), MemberType = typeof(PanelContractVectors))]
        public void CheckoutQuantity_IsPassedThroughForFlashAuthorityToJudge(int quantity)
        {
            var sent = new List<string>();
            using (var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; }))
            {
                SeedBulk(task, sent, "shop.quantity.seed." + quantity);
                var request = new JObject
                {
                    ["callId"] = "shop.quantity." + quantity,
                    ["v"] = 1,
                    ["cart"] = new JArray(new JObject { ["idx"] = 0, ["qty"] = quantity })
                };

                task.HandleWebRequest("checkoutPreview", Own(request));

                Assert.Equal(quantity,
                    (int)ParseSent(sent[sent.Count - 1])["cart"][0]["qty"]);
            }
        }

        [Fact]
        public void HandleWebRequest_UnsupportedAndInvalidCallId_DoNotReachFlash()
        {
            int sendCount = 0;
            var posted = new List<JObject>();
            var task = new ShopTask(() => true, _ => { sendCount++; return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("bogus", Request("{\"callId\":\"wb.s.1.1\"}"));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"bad call id\"}"));

            Assert.Equal(0, sendCount);
            Assert.Equal("unsupported_cmd", (string)posted[0]["error"]);
            Assert.Equal("invalid_call_id", (string)posted[1]["error"]);
            AssertOwner(posted[0], "bogus");
            AssertOwner(posted[1], "bulkQuery");
        }

        [Fact]
        public void WriteGate_RejectsSecondWriteBusy_ThenReleasesOnDefinitiveResponse()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.s.1.1\",\"cart\":[]}"));
            task.HandleWebRequest("checkout", Request("{\"callId\":\"wb.s.1.2\",\"cart\":[]}"));

            Assert.Single(sent);
            Assert.Equal("busy", (string)posted[0]["error"]);
            AssertOwner(posted[0], "checkout");

            task.HandleFlashResponse(ResponseFor(sent[0], true), _ => { });
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.s.1.3\",\"cart\":[]}"));
            Assert.Equal(2, sent.Count);
        }

        [Fact]
        public void Timeout_RequiresNewSuccessfulBulkQueryBeforeAnotherWrite()
        {
            var sent = new ConcurrentQueue<string>();
            var posted = new ConcurrentQueue<JObject>();
            using var timeoutPosted = new ManualResetEventSlim(false);
            var task = new ShopTask(
                () => true,
                payload => { sent.Enqueue(payload); return true; },
                25);
            task.SetPostToWeb(json =>
            {
                var message = JObject.Parse(json);
                posted.Enqueue(message);
                if ((string)message["error"] == "timeout") timeoutPosted.Set();
            });

            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.s.1.1\",\"cart\":[]}"));
            Assert.True(timeoutPosted.Wait(TimeSpan.FromSeconds(2)), "write timeout response was not posted");
            Assert.Contains(posted, item => (string)item["callId"] == "wb.s.1.1"
                && (string)item["panel"] == "kshop"
                && (string)item["panelInstanceId"] == OwnerA
                && (string)item["cmd"] == "saveCart"
                && item["domain"] == null);

            task.HandleWebRequest("claim", Request(
                "{\"callId\":\"wb.s.1.2\",\"v\":1,\"purchasedIdx\":0,\"expectedPurchasedToken\":\"shop.unknown.1\",\"expectedRowFingerprint\":\"" + FingerprintA + "\"}"));
            Assert.Contains(posted, item => (string)item["callId"] == "wb.s.1.2" && (string)item["error"] == "reconcile_required");

            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"wb.s.1.3\"}"));
            Assert.True(sent.TryPeek(out _));
            string[] sentArray = sent.ToArray();
            task.HandleFlashResponse(ResponseFor(sentArray[sentArray.Length - 1], true), _ => { });

            int before = sent.Count;
            task.HandleWebRequest("claim", Request(
                "{\"callId\":\"wb.s.1.4\",\"v\":1,\"purchasedIdx\":0,\"expectedPurchasedToken\":\"shop.test.1\",\"expectedRowFingerprint\":\"" + FingerprintA + "\"}"));
            Assert.Equal(before + 1, sent.Count);
        }

        [Fact]
        public void DisconnectWithWritePending_PreservesReconcileGate()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            BeginWrite(task, sent, "claim", "wb.s.1.1");
            posted.Clear();
            task.ClearPending();
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.s.2.1\",\"cart\":[]}", OwnerB));

            Assert.Equal("reconcile_required", (string)posted[0]["error"]);
            AssertOwner(posted[0], "saveCart", OwnerB);
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"wb.s.2.2\"}", OwnerB));
            task.HandleFlashResponse(ResponseFor(sent[sent.Count - 1], true), _ => { });
            Assert.Equal("invalid_response", (string)posted[^1]["error"]);
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"wb.s.2.2.verified\"}", OwnerB));
            task.HandleFlashResponse(ResolveShop(sent[^1], "not_committed"), _ => { });
            Assert.Equal("wb.s.1.1", (string)posted[^1]["settlement"]["callId"]);

            int before = sent.Count;
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.s.2.3\",\"cart\":[]}", OwnerB));
            Assert.Equal(before + 1, sent.Count);
        }

        [Theory]
        [InlineData("checkoutCommit")]
        [InlineData("checkout")]
        [InlineData("claim")]
        public void MalformedSuccessfulWriteResponse_IsRewrittenToReconcileRequired(string cmd)
        {
            var sent = new List<string>();
            string posted = null;
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted = json);

            BeginWrite(task, sent, cmd, "wb.s.1.1");
            string target = sent[sent.Count - 1];
            var malformed = new JObject
            {
                ["task"] = "shop_response",
                ["callId"] = (int)ParseSent(target)["callId"],
                ["success"] = true
            };
            task.HandleFlashResponse(malformed, _ => { });

            var response = JObject.Parse(posted);
            Assert.False((bool)response["success"]);
            Assert.Equal("reconcile_required", (string)response["error"]);
            Assert.Equal("invalid_response", (string)response["cause"]);
        }

        [Theory]
        [InlineData("checkoutCommit")]
        [InlineData("claim")]
        public void SuccessfulInventoryWriteWithoutRefreshedCatalog_RequiresReconcile(string cmd)
        {
            var sent = new List<string>();
            string posted = null;
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted = json);

            BeginWrite(task, sent, cmd, "wb.s.1.1");
            string target = sent[sent.Count - 1];
            var malformed = ResponseFor(target, true);
            malformed.Remove("catalog");
            task.HandleFlashResponse(malformed, _ => { });

            var response = JObject.Parse(posted);
            Assert.False((bool)response["success"]);
            Assert.Equal("reconcile_required", (string)response["error"]);
        }

        private static JObject BeginCatalogDeferredWrite(ShopTask task, List<string> sent,
            string cmd, bool replay = false)
        {
            JObject response;
            if (cmd == "claimBatch")
            {
                SeedBulk(task, sent);
                task.HandleWebRequest(cmd, BatchRequest("receipt.write", "kcb.receipt.1",
                    replay ? "shop.older" : "shop.test.1", FingerprintA));
                response = BatchResponseFor(sent[^1], replay, new JArray(FingerprintA),
                    replay ? PurchasedLegacy() : new JArray(), replay ? PurchasedView() : new JArray(),
                    "shop.test.2", replay ? "shop.test.1" : "shop.test.2");
            }
            else
            {
                BeginWrite(task, sent, cmd);
                response = ResponseFor(sent[^1], true);
            }
            response.Remove("catalog");
            response["refreshDeferred"] = true;
            return response;
        }

        [Theory]
        [InlineData("checkoutCommit", false)]
        [InlineData("checkout", false)]
        [InlineData("claim", false)]
        [InlineData("claimBatch", false)]
        [InlineData("claimBatch", true)]
        public void ConfirmedWriteWithoutCatalog_RequiresOnlyAFreshRead(string cmd, bool replay)
        {
            var sent = new List<string>();
            JObject posted = null;
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(json => posted = JObject.Parse(json));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"receipt.early\"}"));
            var early = ResponseFor(sent[^1], true);
            var write = BeginCatalogDeferredWrite(task, sent, cmd, replay);
            task.HandleFlashResponse(write, _ => { });

            AssertOwner(posted, cmd);
            Assert.True((bool)posted["success"]);
            Assert.True((bool)posted["refreshDeferred"]);
            Assert.Equal((string)write["purchasedToken"], (string)posted["purchasedToken"]);
            Assert.Null(posted["catalog"]);
            Assert.Null(posted["purchased"]);
            if (cmd.StartsWith("checkout")) Assert.Equal((double)write["newBalance"], (double)posted["newBalance"]);
            if (cmd == "claimBatch")
            {
                Assert.Equal("kcb.receipt.1", (string)posted["batchOperationId"]);
                Assert.Equal(replay, (bool)posted["replayed"]);
            }

            task.HandleFlashResponse(early, _ => { });
            Assert.False((bool)posted["success"]);
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"receipt.incomplete\"}"));
            var incomplete = ResponseFor(sent[^1], true);
            incomplete.Remove("catalog");
            task.HandleFlashResponse(incomplete, _ => { });
            task.ClearPending();
            int before = sent.Count;
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"receipt.blocked\",\"cart\":[]}", OwnerB));
            Assert.Equal("reconcile_required", (string)posted["error"]);
            Assert.Equal(before, sent.Count);
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"receipt.refresh\"}", OwnerB));
            task.HandleFlashResponse(ResponseFor(sent[^1], true), _ => { });
            Assert.True((bool)posted["success"]);
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"receipt.next\",\"cart\":[]}", OwnerB));
            Assert.Equal(before + 2, sent.Count);
        }

        [Theory]
        [InlineData("checkoutCommit", "newBalance")]
        [InlineData("checkout", "delivered")]
        [InlineData("claim", "purchasedView")]
        [InlineData("claim", "purchasedToken")]
        [InlineData("claimBatch", "purchased")]
        [InlineData("claimBatch", "resultRows")]
        [InlineData("claimBatch", "committedPurchasedToken")]
        [InlineData("claimBatch", "batchTokenType")]
        [InlineData("claim", "tokenType")]
        [InlineData("claim", "catalog")]
        [InlineData("claim", "flagType")]
        [InlineData("claim", "flagFalse")]
        [InlineData("checkoutCommit", "extra")]
        public void DeferredMarkerCannotReplaceWriteProof(string cmd, string invalidField)
        {
            var sent = new List<string>();
            JObject posted = null;
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(json => posted = JObject.Parse(json));
            var write = BeginCatalogDeferredWrite(task, sent, cmd);
            switch (invalidField)
            {
                case "catalog": write["catalog"] = new JArray(CatalogItem()); break;
                case "flagType": write["refreshDeferred"] = "true"; break;
                case "flagFalse": write["refreshDeferred"] = false; break;
                case "tokenType": write["purchasedToken"] = new JArray(); break;
                case "batchTokenType": write["committedPurchasedToken"] = new JObject(); break;
                case "extra": write["extra"] = 1; break;
                case "newBalance": write["newBalance"] = 100; break;
                case "purchasedToken": write["purchasedToken"] = "shop.test.1"; break;
                case "committedPurchasedToken": write["committedPurchasedToken"] = "shop.test.1"; break;
                default: write.Remove(invalidField); break;
            }
            task.HandleFlashResponse(write, _ => { });
            Assert.False((bool)posted["success"]);
            Assert.Equal("reconcile_required", (string)posted["error"]);
            Assert.Equal("invalid_response", (string)posted["cause"]);
        }

        [Fact]
        public void MalformedBulkQuery_DoesNotUnlockReconcileGate()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            SeedBulk(task, sent, "wb.s.reconcile.seed");
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("checkout", Request(
                "{\"callId\":\"wb.s.1.1\",\"cart\":[{\"idx\":0,\"qty\":1}]}"));
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "shop_response",
                ["callId"] = (int)ParseSent(sent[0])["callId"],
                ["success"] = true
            }, _ => { });

            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"wb.s.1.2\"}"));
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "shop_response",
                ["callId"] = (int)ParseSent(sent[sent.Count - 1])["callId"],
                ["success"] = true
            }, _ => { });
            task.HandleWebRequest("checkout", Request("{\"callId\":\"wb.s.1.3\",\"cart\":[]}"));

            Assert.Contains(posted, item => (string)item["callId"] == "wb.s.1.2" && (string)item["error"] == "invalid_response");
            Assert.Contains(posted, item => (string)item["callId"] == "wb.s.1.3" && (string)item["error"] == "reconcile_required");
            Assert.Equal(2, sent.Count);
        }

        [Theory]
        [InlineData("checkoutCommit", "insufficient_kpoints")]
        [InlineData("checkoutCommit", "inventory_full")]
        [InlineData("checkoutCommit", "stale_state")]
        [InlineData("checkout", "insufficient_kpoints")]
        [InlineData("claim", "item_not_found")]
        [InlineData("claim", "inventory_full")]
        [InlineData("claim", "acquire_failed")]
        [InlineData("claim", "stale_state")]
        public void KnownNoWriteFailure_ReleasesHostWriteGate(string cmd, string error)
        {
            var sent = new List<string>();
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });

            BeginWrite(task, sent, cmd, "wb.s.1.1");
            string target = sent[sent.Count - 1];
            task.HandleFlashResponse(ResponseFor(target, false, error), _ => { });

            int before = sent.Count;
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.s.1.2\",\"cart\":[]}"));
            Assert.Equal(before + 1, sent.Count);
        }

        [Fact]
        public void DuplicateActiveAndRecentCallId_AreNeverForwardedTwice()
        {
            var sent = new List<string>();
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            var request = Request("{\"callId\":\"wb.s.1.1\"}");

            task.HandleWebRequest("bulkQuery", request);
            task.HandleWebRequest("bulkQuery", request);
            Assert.Single(sent);

            task.HandleFlashResponse(ResponseFor(sent[0], true), _ => { });
            task.HandleWebRequest("bulkQuery", request);
            Assert.Single(sent);
        }

        [Theory]
        [InlineData("checkoutCommit", false)]
        [InlineData("checkout", false)]
        [InlineData("claim", false)]
        [InlineData("claimBatch", false)]
        [InlineData("checkoutCommit", true)]
        [InlineData("claim", true)]
        [InlineData("claimBatch", true)]
        public void TradeSendFailure_OnlyStartedWritesRequireAnExactProbe(string cmd, bool started)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            int generation = 7;
            JToken interrupted = null;
            bool Send(string wire, int expected, out bool writeStarted)
            {
                Assert.Equal(generation, expected);
                if (interrupted == null && ParseSent(wire)["shopOperation"] is JObject operation)
                {
                    interrupted = operation;
                    generation++;
                    writeStarted = started;
                    return false;
                }
                sent.Add(wire);
                writeStarted = true;
                return true;
            }
            using var task = new ShopTask(() => true, () => generation, Send, 10000);
            task.SetPostToWeb(text => posted.Add(JObject.Parse(text)));
            BeginWrite(task, sent, cmd);
            Assert.NotNull(interrupted);
            Assert.Equal(started ? "reconcile_required" : "not_sent", (string)posted[^1]["error"]);
            AssertOwner(posted[^1], cmd);
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"bulk.after\"}"));
            Assert.Equal(started, ParseSent(sent[^1])["shopProbe"] != null);
            if (started) Assert.True(JToken.DeepEquals(interrupted, ParseSent(sent[^1])["shopProbe"]));
            task.HandleFlashResponse(started ? ResolveShop(sent[^1], "not_committed") : ResponseFor(sent[^1], true), _ => { });
            Assert.Equal("target.write", (string)posted[^1]["settlement"]["callId"]);
            Assert.Equal("not_committed", (string)posted[^1]["settlement"]["status"]);
            int before = sent.Count;
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"fresh.cart\",\"cart\":[]}"));
            Assert.Equal(before + 1, sent.Count);
        }

        [Theory]
        [InlineData("checkoutCommit")]
        [InlineData("claim")]
        [InlineData("claimBatch")]
        public void PanelLostAuthority_OnlyLocalStaleRejectionProvesItWasNotSent(string cmd)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(text => posted.Add(JObject.Parse(text)));
            SeedBulk(task, sent);
            task.ClearPending();
            sent.Clear();
            posted.Clear();
            var payload = cmd == "claimBatch"
                ? BatchRequest("closed.batch", "kcb.before", "shop.test.1", FingerprintA)
                : cmd == "claim"
                    ? Request("{\"callId\":\"closed.claim\",\"v\":1,\"purchasedIdx\":0,"
                        + "\"expectedPurchasedToken\":\"shop.test.1\",\"expectedRowFingerprint\":\"" + FingerprintA + "\"}")
                    : Request("{\"callId\":\"closed.checkout\",\"v\":1,\"expectedCheckoutToken\":\"kcheckout.test.1\"}");
            task.HandleWebRequest(cmd, payload);
            Assert.Empty(sent);
            var rejection = Assert.Single(posted);
            AssertOwner(rejection, cmd);
            Assert.Equal("stale_state", (string)rejection["error"]);
            Assert.Equal("not_sent", (string)rejection["cause"]);
            SeedBulk(task, sent, "refreshed.read");
            Assert.Null(ParseSent(sent[^1])["shopProbe"]);
            Assert.Null(posted[^1]["settlement"]);
        }

        [Fact]
        public void NotReadyBeforeAdmission_RejectsWritesWithoutCreatingAnUnresolvableProbe()
        {
            var posted = new List<JObject>();
            var sent = new List<string>();
            bool ready = false;
            using var task = new ShopTask(() => ready, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(text => posted.Add(JObject.Parse(text)));
            task.HandleWebRequest("checkout", Request("{\"callId\":\"offline.checkout\",\"cart\":[{\"idx\":0,\"qty\":1}]}"));
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"offline.cart\",\"cart\":[]}"));
            Assert.Empty(sent);
            Assert.Equal(2, posted.Count);
            Assert.All(posted, response => Assert.Equal("not_sent", (string)response["error"]));
            ready = true;
            SeedBulk(task, sent);
            Assert.Null(ParseSent(sent[^1])["shopProbe"]);
            Assert.Null(posted[^1]["settlement"]);
            task.HandleWebRequest("saveCart", Request("{\"callId\":\"ready.cart\",\"cart\":[]}"));
            Assert.Equal(2, sent.Count);
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void ClearPendingDuringSend_OnlyUnsentTradeReleasesWithoutFlashProof(bool started)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            Action clear = null;
            bool Send(string wire, int generation, out bool writeStarted)
            {
                if (ParseSent(wire)["shopOperation"] != null)
                {
                    clear();
                    writeStarted = started;
                    return false;
                }
                sent.Add(wire);
                writeStarted = true;
                return true;
            }
            using var task = new ShopTask(() => true, () => 7, Send, 10000);
            clear = task.ClearPending;
            task.SetPostToWeb(text => posted.Add(JObject.Parse(text)));
            BeginWrite(task, sent, "claim");
            Assert.Single(posted); // only the seed read, no reply to a detached owner
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"new.panel.read\"}", OwnerB));
            Assert.Equal(started, ParseSent(sent[^1])["shopProbe"] != null);
            task.HandleFlashResponse(started ? ResolveShop(sent[^1], "confirmed") : ResponseFor(sent[^1], true), _ => { });
            AssertOwner(posted[^1], "bulkQuery", OwnerB);
            Assert.Equal("target.write", (string)posted[^1]["settlement"]["callId"]);
            Assert.Equal(started ? "confirmed" : "not_committed", (string)posted[^1]["settlement"]["status"]);
        }

        [Fact]
        public void SendFailureForWrite_EntersReconcileGate()
        {
            var posted = new List<JObject>();
            var task = new ShopTask(() => true, _ => false);
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("saveCart", Request("{\"callId\":\"wb.s.1.1\",\"cart\":[]}"));
            task.HandleWebRequest("checkout", Request("{\"callId\":\"wb.s.1.2\",\"cart\":[]}"));

            Assert.Equal("reconcile_required", (string)posted[0]["error"]);
            Assert.Equal("reconcile_required", (string)posted[1]["error"]);
            AssertOwner(posted[0], "saveCart");
            AssertOwner(posted[1], "checkout");
        }

        [Fact]
        public void FlashResponse_RestoresExactFrozenOwnerTuple()
        {
            string sent = null;
            string posted = null;
            var task = new ShopTask(() => true, payload => { sent = payload; return true; });
            task.SetPostToWeb(json => posted = json);

            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"wb.session.3.7\"}"));
            task.HandleFlashResponse(ResponseFor(sent, true), _ => { });

            var response = JObject.Parse(posted);
            Assert.Equal("wb.session.3.7", (string)response["callId"]);
            Assert.Null(response["task"]);
            AssertOwner(response, "bulkQuery");
        }

        [Fact]
        public void SameNameRebind_DropsLateAAndProjectsExactB()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("bulkQuery",
                Request("{\"callId\":\"wb.owner-a.1\"}", OwnerA));
            string oldRequest = sent[0];
            task.ClearPending();
            task.HandleWebRequest("bulkQuery",
                Request("{\"callId\":\"wb.owner-b.1\"}", OwnerB));
            string currentRequest = sent[1];

            task.HandleFlashResponse(ResponseFor(oldRequest, true), _ => { });
            Assert.Empty(posted);

            task.HandleFlashResponse(ResponseFor(currentRequest, true), _ => { });
            var response = Assert.Single(posted);
            Assert.Equal("wb.owner-b.1", (string)response["callId"]);
            AssertOwner(response, "bulkQuery", OwnerB);
        }

        [Fact]
        public void MissingOwnerTuple_IsRejectedBeforeFlash()
        {
            int sent = 0;
            int posted = 0;
            var task = new ShopTask(() => true, _ => { sent++; return true; });
            task.SetPostToWeb(_ => posted++);

            task.HandleWebRequest("bulkQuery", JObject.Parse("{\"callId\":\"wb.no-owner.1\"}"));

            Assert.Equal(0, sent);
            Assert.Equal(0, posted);
        }

        [Fact]
        public void CheckoutPreview_MalformedSuccess_CannotAuthorizeCommit()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(() => true, payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            SeedBulk(task, sent, "wb.s.preview.seed");
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("checkoutPreview", Request(
                "{\"callId\":\"wb.s.1.1\",\"v\":1,\"cart\":[{\"idx\":0,\"qty\":1}]}"));
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "shop_response",
                ["callId"] = (int)ParseSent(sent[0])["callId"],
                ["success"] = true
            }, _ => { });
            task.HandleWebRequest("checkoutCommit", Request(
                "{\"callId\":\"wb.s.1.2\",\"v\":1,\"expectedCheckoutToken\":\"x\"}"));

            Assert.Equal("invalid_response", (string)posted[0]["error"]);
            Assert.Single(sent);
            Assert.Equal("stale_state", (string)posted[1]["error"]);
        }

        [Fact]
        public void ExactRequestContract_RejectsExtraKeysAndWrongScalarTypesBeforeFlash()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("bulkQuery", Request(
                "{\"callId\":\"shop.bad.extra\",\"extra\":true}"));
            task.HandleWebRequest("checkoutCommit", Request(
                "{\"callId\":\"shop.bad.commit-token\",\"v\":1,\"expectedCheckoutToken\":7}"));
            task.HandleWebRequest("claim", Request(
                "{\"callId\":\"shop.bad.claim-token\",\"v\":1,\"purchasedIdx\":0,\"expectedPurchasedToken\":true,\"expectedRowFingerprint\":\"" + FingerprintA + "\"}"));
            task.HandleWebRequest("checkoutPreview", Request(
                "{\"callId\":\"shop.bad.quantity\",\"v\":1,\"cart\":[{\"idx\":0,\"qty\":\"1\"}]}"));

            Assert.Empty(sent);
            Assert.Equal(4, posted.Count);
            Assert.All(posted, response =>
                Assert.Equal("invalid_payload", (string)response["error"]));
        }

        [Fact]
        public void BulkIdentityTriple_IsProjectedWithoutInternalNameFallback()
        {
            var sent = new List<string>();
            string posted = null;
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted = json);

            task.HandleWebRequest("bulkQuery", Request(
                "{\"callId\":\"shop.triple.bulk\"}"));
            task.HandleFlashResponse(ResponseFor(sent[0], true), _ => { });

            JObject response = JObject.Parse(posted);
            JObject catalog = (JObject)response["catalog"][0];
            JObject purchased = (JObject)response["purchased"][0];
            Assert.Equal("rule.alpha", (string)catalog["item"]);
            Assert.Equal("展示 Beta", (string)catalog["displayname"]);
            Assert.Equal("icon.gamma", (string)catalog["icon"]);
            Assert.Equal("rule.alpha", (string)purchased["item"]);
            Assert.Equal("展示 Beta", (string)purchased["displayname"]);
            Assert.Equal("icon.gamma", (string)purchased["icon"]);
            Assert.NotEqual((string)purchased["item"], (string)purchased["displayname"]);
            Assert.NotEqual((string)purchased["item"], (string)purchased["icon"]);
            Assert.NotEqual((string)purchased["displayname"], (string)purchased["icon"]);
        }

        [Fact]
        public void BulkAuthority_RejectsUnnormalizedLegacyNumericStrings()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            task.HandleWebRequest("bulkQuery", Request(
                "{\"callId\":\"shop.legacy-string.bulk\"}"));
            JObject response = ResponseFor(sent[0], true);
            response["purchased"][0][3] = "10";
            response["purchased"][0][4] = "2";

            task.HandleFlashResponse(response, _ => { });

            Assert.Equal("invalid_response", (string)posted[0]["error"]);
            int before = sent.Count;
            task.HandleWebRequest("claim", Request(
                "{\"callId\":\"shop.legacy-string.claim\",\"v\":1,\"purchasedIdx\":0,"
                + "\"expectedPurchasedToken\":\"shop.test.1\",\"expectedRowFingerprint\":\""
                + FingerprintA + "\"}"));
            Assert.Equal(before, sent.Count);
            Assert.Equal("stale_state", (string)posted[1]["error"]);
        }

        [Fact]
        public void BulkAuthority_RejectsMalformedIdentityLeaves()
        {
            for (int variant = 0; variant < 6; variant++)
            {
                var sent = new List<string>();
                var posted = new List<JObject>();
                var task = new ShopTask(
                    () => true,
                    payload => { sent.Add(payload); return true; });
                task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
                task.HandleWebRequest("bulkQuery", Request(
                    "{\"callId\":\"shop.bad.bulk." + variant + "\"}"));
                JObject response = ResponseFor(sent[0], true);
                JObject item = (JObject)response["catalog"][0];
                if (variant == 0) item["unexpected"] = true;
                else if (variant == 1) item["displayname"] = 42;
                else if (variant == 2) item.Remove("displayname");
                else if (variant == 3) item.Remove("icon");
                else if (variant == 4) item["displayname"] = "   ";
                else item["icon"] = " Undefined ";

                task.HandleFlashResponse(response, _ => { });

                Assert.Equal("invalid_response", (string)posted[0]["error"]);
                int before = sent.Count;
                task.HandleWebRequest("tooltip", Request(
                    "{\"callId\":\"shop.bad.bulk.tooltip." + variant + "\",\"idx\":0}"));
                Assert.Equal(before, sent.Count);
                Assert.Equal("stale_state", (string)posted[1]["error"]);
            }
        }

        [Fact]
        public void SelectorAdmission_RequiresFreshAuthorityAndKnownIndices()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("checkoutPreview", Request(
                "{\"callId\":\"shop.no-seed.preview\",\"v\":1,\"cart\":[{\"idx\":0,\"qty\":1}]}"));
            Assert.Empty(sent);
            Assert.Equal("stale_state", (string)posted[0]["error"]);

            SeedBulk(task, sent, "shop.selector.seed");
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("checkoutPreview", Request(
                "{\"callId\":\"shop.unknown.preview\",\"v\":1,\"cart\":[{\"idx\":9,\"qty\":1}]}"));
            task.HandleWebRequest("checkout", Request(
                "{\"callId\":\"shop.unknown.checkout\",\"cart\":[{\"idx\":9,\"qty\":1}]}"));
            task.HandleWebRequest("tooltip", Request(
                "{\"callId\":\"shop.unknown.tooltip\",\"idx\":9}"));
            task.HandleWebRequest("claim", Request(
                "{\"callId\":\"shop.unknown.claim\",\"v\":1,\"purchasedIdx\":9,\"expectedPurchasedToken\":\"shop.test.1\",\"expectedRowFingerprint\":\"" + FingerprintA + "\"}"));

            Assert.Empty(sent);
            Assert.Equal(4, posted.Count);
            Assert.All(posted, response =>
                Assert.Equal("stale_state", (string)response["error"]));
        }

        [Theory]
        [InlineData("mixed", false, 100000, "inventory_full", false, true)]
        [InlineData("mixed", false, 100000, "destination_full", false, false)]
        [InlineData("mixed", false, 0, "insufficient_kpoints", false, true)]
        [InlineData("mixed", false, 0, "inventory_full", false, false)]
        [InlineData("mixed", true, 100000, "", true, true)]
        [InlineData("mixed", true, 100000, "inventory_full", false, false)]
        [InlineData("duplicate", false, 100000, "destination_full", false, true)]
        [InlineData("duplicate", false, 100000, "inventory_full", false, false)]
        [InlineData("duplicate", true, 100000, "", true, false)]
        [InlineData("clipped", false, 2000000, "destination_full", false, true)]
        [InlineData("clipped", false, 2000000, "inventory_full", false, true)]
        [InlineData("clipped", false, 2000000, "arbitrary_failure", false, false)]
        public void CheckoutCapacityCauseUsesWholeOrder(string mode, bool room, int balance,
            string blocking, bool canCommit, bool accepted)
        {
            bool duplicate = mode == "duplicate", clipped = mode == "clipped";
            int[] quantities = clipped ? new[]{1,600000,600000} : new[]{1,1};
            int[] prices = clipped ? new[]{1,1,1} : duplicate ? new[]{1100,1100} : new[]{2500,1100};
            var catalog = new JArray();
            var picks = new JArray();
            int total = 0;
            for (int i = 0; i < quantities.Length; i++)
            {
                string name = !duplicate && i == 0 ? "爱心勋章" : "A兵团制式套装改造图纸";
                var item = CatalogItem();
                item["idx"] = i; item["id"] = "reason." + i;
                item["item"] = name; item["displayname"] = name; item["icon"] = name;
                item["price"] = prices[i]; item["maxQuantity"] = clipped && i > 0 ? 999999 : 1;
                catalog.Add(item);
                picks.Add(new JObject {["idx"]=i, ["qty"]=quantities[i]});
                total += quantities[i] * prices[i];
            }
            var sent = new List<string>(); var posted = new List<JObject>();
            using var task = new ShopTask(() => true, wire => { sent.Add(wire); return true; });
            task.SetPostToWeb(wire => posted.Add(JObject.Parse(wire)));
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"shop.cause.bulk\"}"));
            var snapshot = ResponseFor(sent[0], true);
            snapshot["catalog"] = catalog; snapshot["kpoints"] = balance;
            task.HandleFlashResponse(snapshot,_=>{});
            Assert.True(posted[0].Value<bool>("success"));
            var saved = picks.DeepClone(); sent.Clear(); posted.Clear();
            task.HandleWebRequest("checkoutPreview", Own(new JObject {["callId"]="shop.cause.preview", ["v"]=1, ["cart"]=picks}));
            Assert.Single(sent);
            var response = ResponseFor(sent[0], true);
            var lines = new JArray();
            for (int i = 0; i < quantities.Length; i++)
            {
                var item=(JObject)catalog[i]; int quantity=quantities[i], price=prices[i], maximum=item.Value<int>("maxQuantity");
                int affordable=Math.Max(0, Math.Min(maximum, (int)Math.Floor((balance-total+quantity*price)/(double)price)));
                var line=CheckoutLine(quantity);
                line["catalogIndex"]=i; line["itemName"]=item.Value<string>("item");
                line["displayName"]=item.Value<string>("displayname"); line["icon"]=item.Value<string>("icon");
                line["unitPrice"]=price; line["total"]=quantity*price; line["maxQuantity"]=maximum;
                line["maxAffordable"]=affordable; line["maxByCapacity"]=room?maximum:0;
                line["maxPurchasable"]=room?affordable:0; line["itemKind"]=!duplicate&&i==0?"equipment":"information";
                lines.Add(line);
            }
            response["purchaseLines"]=lines; response["total"]=total; response["balance"]=balance;
            response["projectedBalance"]=balance-total; response["canCommit"]=canCommit; response["blockingError"]=blocking;
            task.HandleFlashResponse(response,_=>{});
            Assert.Equal(accepted,posted[0].Value<bool>("success"));
            if (!accepted) Assert.Equal("invalid_response",posted[0].Value<string>("error"));
            Assert.True(JToken.DeepEquals(saved,picks));
            Assert.Single(sent); // A preview never dispatches a write.
            if (!accepted)
            {
                task.HandleWebRequest("checkoutCommit", Request("{\"callId\":\"shop.cause.commit\",\"v\":1,\"expectedCheckoutToken\":\"kcheckout.test.1\"}"));
                Assert.Single(sent);
            }
        }


        [Fact]
        public void PreviewAuthority_RejectsNearMatchIdentityAndWrongSelectorEcho()
        {
            for (int variant = 0; variant < 2; variant++)
            {
                var sent = new List<string>();
                var posted = new List<JObject>();
                var task = new ShopTask(
                    () => true,
                    payload => { sent.Add(payload); return true; });
                task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
                SeedBulk(task, sent, "shop.preview.seed." + variant);
                sent.Clear();
                posted.Clear();
                task.HandleWebRequest("checkoutPreview", Request(
                    "{\"callId\":\"shop.preview.bad." + variant
                    + "\",\"v\":1,\"cart\":[{\"idx\":0,\"qty\":1}]}"));
                JObject response = ResponseFor(sent[0], true);
                JObject line = (JObject)response["purchaseLines"][0];
                if (variant == 0) line["displayName"] = "rule.alpha";
                else line["catalogIndex"] = 1;

                task.HandleFlashResponse(response, _ => { });
                Assert.Equal("invalid_response", (string)posted[0]["error"]);
                int before = sent.Count;
                task.HandleWebRequest("checkoutCommit", Request(
                    "{\"callId\":\"shop.preview.commit." + variant
                    + "\",\"v\":1,\"expectedCheckoutToken\":\"kcheckout.test.1\"}"));
                Assert.Equal(before, sent.Count);
                Assert.Equal("stale_state", (string)posted[1]["error"]);
            }
        }

        [Fact]
        public void SaveCart_AdoptsAuthoritativeClampAndReportsAdjustment()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            SeedBulk(task, sent, "shop.save.authority.seed");
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("saveCart", Request(
                "{\"callId\":\"shop.save.authority\",\"cart\":[{\"idx\":0,\"qty\":2}]}"));
            JObject response = ResponseFor(sent[0], true);
            response["cart"][0]["qty"] = 1;

            task.HandleFlashResponse(response, null);

            Assert.True((bool)posted[0]["success"]);
            Assert.True((bool)posted[0]["adjusted"]);
            Assert.Equal(1, (int)posted[0]["cart"][0]["qty"]);
        }

        [Theory]
        [InlineData("bare_success")]
        [InlineData("added_selector")]
        [InlineData("quantity_increase")]
        [InlineData("extra_leaf")]
        public void SaveCart_InvalidOrUnboundSuccessRequiresReconcile(string mutation)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            SeedBulk(task, sent, "shop.save.invalid.seed." + mutation);
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("saveCart", Request(
                "{\"callId\":\"shop.save.invalid." + mutation
                + "\",\"cart\":[{\"idx\":0,\"qty\":2}]}"));
            JObject response = ResponseFor(sent[0], true);
            if (mutation == "bare_success")
            {
                response.Remove("v");
                response.Remove("cart");
            }
            else if (mutation == "added_selector") response["cart"][0]["idx"] = 1;
            else if (mutation == "quantity_increase") response["cart"][0]["qty"] = 3;
            else response["cart"][0]["unexpected"] = true;

            task.HandleFlashResponse(response, null);

            Assert.Equal("reconcile_required", (string)posted[0]["error"]);
            Assert.Equal("invalid_response", (string)posted[0]["cause"]);
        }

        [Theory]
        [InlineData("item")]
        [InlineData("display")]
        [InlineData("icon")]
        [InlineData("price")]
        public void CheckoutCommit_RefreshedCatalogMustMatchDeliveredIdentityAndPrice(string mutation)
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            SeedPreview(task, sent, "shop.commit.catalog.seed." + mutation);
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("checkoutCommit", Request(
                "{\"callId\":\"shop.commit.catalog." + mutation
                + "\",\"v\":1,\"expectedCheckoutToken\":\"kcheckout.test.1\"}"));
            JObject response = ResponseFor(sent[0], true);
            JObject catalog = (JObject)response["catalog"][0];
            if (mutation == "item") catalog["item"] = "rule.near";
            else if (mutation == "display") catalog["displayname"] = "展示 Near";
            else if (mutation == "icon") catalog["icon"] = "icon.near";
            else catalog["price"] = 11;

            task.HandleFlashResponse(response, null);

            Assert.Equal("reconcile_required", (string)posted[0]["error"]);
            Assert.Equal("invalid_response", (string)posted[0]["cause"]);
        }

        [Fact]
        public void CommitPostconditionMismatch_EntersReconcileGate()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            SeedPreview(task, sent, "shop.commit.postcondition.seed");
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("checkoutCommit", Request(
                "{\"callId\":\"shop.commit.postcondition\",\"v\":1,\"expectedCheckoutToken\":\"kcheckout.test.1\"}"));
            JObject response = ResponseFor(sent[0], true);
            response["newBalance"] = 89;

            task.HandleFlashResponse(response, _ => { });

            Assert.Equal("reconcile_required", (string)posted[0]["error"]);
            Assert.Equal("invalid_response", (string)posted[0]["cause"]);
            int before = sent.Count;
            task.HandleWebRequest("saveCart", Request(
                "{\"callId\":\"shop.commit.postcondition.after\",\"cart\":[]}"));
            Assert.Equal(before, sent.Count);
            Assert.Equal("reconcile_required", (string)posted[1]["error"]);
        }

        [Fact]
        public void CheckoutToken_IsSingleUseAfterDefinitiveFailure()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            SeedPreview(task, sent, "shop.commit.single-use.seed");
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("checkoutCommit", Request(
                "{\"callId\":\"shop.commit.single-use.1\",\"v\":1,\"expectedCheckoutToken\":\"kcheckout.test.1\"}"));
            task.HandleFlashResponse(ResponseFor(sent[0], false, "stale_state"), _ => { });
            int before = sent.Count;

            task.HandleWebRequest("checkoutCommit", Request(
                "{\"callId\":\"shop.commit.single-use.2\",\"v\":1,\"expectedCheckoutToken\":\"kcheckout.test.1\"}"));

            Assert.Equal(before, sent.Count);
            Assert.Equal("stale_state", (string)posted[0]["error"]);
            Assert.Null(posted[0]["cause"]);
            Assert.Equal("stale_state", (string)posted[1]["error"]);
            Assert.Equal("not_sent", (string)posted[1]["cause"]);
        }

        [Fact]
        public void ClaimSuccess_MustMatchRemoveOnePostconditionAndRotateToken()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            SeedBulk(task, sent, "shop.claim.postcondition.seed");
            sent.Clear();
            posted.Clear();
            task.HandleWebRequest("claim", Request(
                "{\"callId\":\"shop.claim.postcondition\",\"v\":1,\"purchasedIdx\":0,\"expectedPurchasedToken\":\"shop.test.1\",\"expectedRowFingerprint\":\"" + FingerprintA + "\"}"));
            JObject response = ResponseFor(sent[0], true);
            response["purchased"] = PurchasedLegacy();
            response["purchasedView"] = PurchasedView();

            task.HandleFlashResponse(response, _ => { });

            Assert.Equal("reconcile_required", (string)posted[0]["error"]);
            Assert.Equal("invalid_response", (string)posted[0]["cause"]);
        }

        [Fact]
        public void CheckoutCommit_LogManagerCaptureNeverContainsRawAuthorityToken()
        {
            var sent = new List<string>();
            var logs = new List<string>();
            LogManager.SetSink(logs.Add);
            try
            {
                using (var task = new ShopTask(
                    () => true,
                    payload => { sent.Add(payload); return true; }))
                {
                    SeedPreview(task, sent, "shop.log-redaction.seed");
                    logs.Clear();
                    task.HandleWebRequest("checkoutCommit", Request(
                        "{\"callId\":\"shop.log-redaction.commit\",\"v\":1,"
                        + "\"expectedCheckoutToken\":\"kcheckout.test.1\"}"));
                }
            }
            finally
            {
                LogManager.ResetSink();
            }

            string flashLog = Assert.Single(logs,
                value => value.Contains("[ShopTask] -> Flash:"));
            JObject command = JObject.Parse(
                sent[sent.Count - 1].TrimEnd('\0'));
            string binding = Assert.Single(logs,
                value => value.StartsWith(
                    "event=authority_flash_call_bound ",
                    StringComparison.Ordinal));
            Assert.Equal(
                "event=authority_flash_call_bound domain=shop"
                + " webCallId=shop.log-redaction.commit"
                + " flashCallId=" + (int)command["callId"]
                + " panel=kshop panelInstanceId=" + OwnerA
                + " cmd=checkoutCommit action=shopCheckoutCommit",
                binding);
            Assert.Contains("cmd=shopCheckoutCommit", flashLog);
            Assert.Contains("expectedCheckoutTokenRef="
                + AuthorityLogFormatter.CreateReference("kcheckout.test.1"), flashLog);
            Assert.All(logs,
                value => Assert.DoesNotContain("kcheckout.test.1", value));
        }

        private static ShopTask SeedTwoRowAuthority(List<string> sent, out List<JObject> posted)
        {
            var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            var postedList = new List<JObject>();
            task.SetPostToWeb(json => postedList.Add(JObject.Parse(json)));
            posted = postedList;
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"shop.batch.seed\"}"));
            JObject bulk = ResponseFor(sent[0], true);
            bulk["purchased"] = PurchasedLegacyTwo();
            bulk["purchasedView"] = PurchasedViewTwo();
            task.HandleFlashResponse(bulk, _ => { });
            sent.Clear();
            posted.Clear();
            return task;
        }

        private static JObject BatchRequest(
            string callId, string operationId, string token, params string[] rows)
        {
            return Request(
                "{\"callId\":\"" + callId + "\",\"v\":1,"
                + "\"batchOperationId\":\"" + operationId + "\","
                + "\"expectedPurchasedToken\":\"" + token + "\","
                + "\"rows\":[\"" + string.Join("\",\"", rows) + "\"]}");
        }

        private static JObject BatchResponseFor(
            string payload, bool replayed, JArray resultFingerprints,
            JArray raw, JArray view, string committedToken, string currentToken)
        {
            var sent = ParseSent(payload);
            var resultRows = new JArray();
            foreach (JToken fingerprint in resultFingerprints)
            {
                resultRows.Add(new JObject
                {
                    ["rowFingerprint"] = fingerprint.Value<string>(),
                    ["status"] = "claimed"
                });
            }
            return new JObject
            {
                ["task"] = "shop_response",
                ["callId"] = (int)sent["callId"],
                ["success"] = true,
                ["v"] = 1,
                ["shopOperation"] = sent["shopOperation"].DeepClone(),
                ["batchOperationId"] = (string)sent["batchOperationId"],
                ["policy"] = "atomic",
                ["replayed"] = replayed,
                ["committedPurchasedToken"] = committedToken,
                ["resultRows"] = resultRows,
                ["purchased"] = raw,
                ["purchasedView"] = view,
                ["purchasedToken"] = currentToken,
                ["catalog"] = new JArray(CatalogItem())
            };
        }

        [Fact]
        public void ClaimBatch_FreshSuccess_ProvesExactPostconditionAndUpdatesAuthority()
        {
            var sent = new List<string>();
            List<JObject> posted;
            using var task = SeedTwoRowAuthority(sent, out posted);

            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.fresh", "kcb.test.fresh.1", "shop.test.1", FingerprintA));
            Assert.Single(sent);
            var command = ParseSent(sent[0]);
            Assert.Equal("shopClaimBatch", (string)command["action"]);
            Assert.False((bool)command["replayOnly"], "fresh bind injects replayOnly:false");
            task.HandleFlashResponse(BatchResponseFor(
                sent[0], false, new JArray(FingerprintA),
                new JArray(PurchasedLegacyTwo()[1]),
                new JArray(PurchasedViewBeta(0)),
                "shop.test.2", "shop.test.2"), _ => { });

            JObject response = Assert.Single(posted);
            Assert.True((bool)response["success"]);
            Assert.False((bool)response["replayed"]);
            Assert.Equal("shop.test.2", (string)response["purchasedToken"]);
            Assert.Equal("shop.test.2", (string)response["committedPurchasedToken"]);
            // Host→Web 只投影 view；raw 五元组绝不进入 Web。
            JObject soleRow = (JObject)Assert.Single((JArray)response["purchased"]);
            Assert.Equal("rule.beta", (string)soleRow["item"]);
            Assert.Equal(0, (int)soleRow["purchasedIdx"]);
            Assert.Equal(FingerprintB, (string)soleRow["rowFingerprint"]);
            Assert.Null(soleRow["purchased"]);

            // authority 已推进到新 token：旧 token 再发只能 replayOnly 只读下发。
            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.after", "kcb.test.fresh.2", "shop.test.1", FingerprintB));
            Assert.Equal(2, sent.Count);
            Assert.True((bool)ParseSent(sent[1])["replayOnly"],
                "stale token after fresh success must downgrade to replay-only dispatch");
        }

        [Fact]
        public void ClaimBatch_StaleRowsSameId_DispatchesReplayOnlyAndAcceptsExactReplay()
        {
            var sent = new List<string>();
            List<JObject> posted;
            using var task = SeedTwoRowAuthority(sent, out posted);

            // 请求行已不在当前 view（FingerprintA 在 epoch 内不存在）→ 只能 replayOnly。
            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.replay", "kcb.test.replay.1", "shop.old.epoch",
                "kpr1.9999999999999999.0"));
            Assert.Single(sent);
            Assert.True((bool)ParseSent(sent[0])["replayOnly"],
                "unbindable rows must force Host-injected replayOnly:true");
            task.HandleFlashResponse(BatchResponseFor(
                sent[0], true, new JArray("kpr1.9999999999999999.0"),
                PurchasedLegacyTwo(), PurchasedViewTwo(),
                "shop.older.epoch", "shop.test.1"), _ => { });

            JObject response = Assert.Single(posted);
            Assert.True((bool)response["success"]);
            Assert.True((bool)response["replayed"]);
            Assert.Equal("shop.older.epoch", (string)response["committedPurchasedToken"]);
            Assert.Equal("shop.test.1", (string)response["purchasedToken"]);

            // replay 后 authority 原样：同 token 的 fresh 行仍按 fresh 绑定。
            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.still.fresh", "kcb.test.replay.2", "shop.test.1", FingerprintA));
            Assert.Equal(2, sent.Count);
            Assert.False((bool)ParseSent(sent[1])["replayOnly"]);
        }

        [Fact]
        public void ClaimBatch_ReplayOnlyReturningFreshOrMutated_IsAmbiguousAndReconciles()
        {
            var sent = new List<string>();
            List<JObject> posted;
            using var task = SeedTwoRowAuthority(sent, out posted);

            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.mode-mismatch", "kcb.test.mode.1", "shop.old.epoch",
                "kpr1.9999999999999999.0"));
            Assert.True((bool)ParseSent(sent[0])["replayOnly"]);
            // replayOnly 下返回 replayed=false：畸形 write response，必须 reconcile。
            task.HandleFlashResponse(BatchResponseFor(
                sent[0], false, new JArray("kpr1.9999999999999999.0"),
                PurchasedLegacyTwo(), PurchasedViewTwo(),
                "shop.test.9", "shop.test.9"), _ => { });
            Assert.Equal("reconcile_required", (string)Assert.Single(posted)["error"]);

            // 只有同一笔操作的明确未提交结论才能允许下一次写入。
            task.HandleWebRequest("bulkQuery", Request("{\"callId\":\"shop.batch.reconcile\"}"));
            task.HandleFlashResponse(ResolveShop(sent[1], "not_committed"), _ => { });
            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.mode-mismatch.2", "kcb.test.mode.2", "shop.old.epoch",
                "kpr1.8888888888888888.0"));
            Assert.True((bool)ParseSent(sent[2])["replayOnly"]);
            task.HandleFlashResponse(BatchResponseFor(
                sent[2], true, new JArray("kpr1.8888888888888888.0"),
                new JArray(PurchasedLegacyTwo()[1]),
                new JArray(PurchasedViewBeta(0)),
                "shop.test.8", "shop.test.8"), _ => { });
            Assert.Equal("reconcile_required", (string)posted[2]["error"]);
        }

        [Fact]
        public void ClaimBatch_WebInjectedReplayOnlyOrBadEnvelope_NeverReachesFlash()
        {
            var sent = new List<string>();
            List<JObject> posted;
            using var task = SeedTwoRowAuthority(sent, out posted);

            JObject injected = BatchRequest(
                "shop.batch.injected", "kcb.test.inject.1", "shop.test.1", FingerprintA);
            injected["replayOnly"] = true;
            task.HandleWebRequest("claimBatch", injected);
            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.bad-rows", "kcb.test.inject.2", "shop.test.1"));
            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.dup-rows", "kcb.test.inject.3", "shop.test.1",
                FingerprintA, FingerprintA));
            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.bad-fp", "kcb.test.inject.4", "shop.test.1", "kpr1.ZZZZ.0"));

            Assert.Empty(sent);
            Assert.Equal(4, posted.Count);
            Assert.All(posted, response =>
                Assert.Equal("invalid_payload", (string)response["error"]));
        }

        [Fact]
        public void ClaimBatch_NoAuthority_NeverDispatches()
        {
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ShopTask(
                () => true,
                payload => { sent.Add(payload); return true; });
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.no-authority", "kcb.test.none.1", "shop.test.1", FingerprintA));

            Assert.Empty(sent);
            Assert.Equal("stale_state", (string)Assert.Single(posted)["error"]);
        }

        [Theory]
        [InlineData("batch_receipt_ledger_full")]
        [InlineData("batch_lane_quarantined")]
        [InlineData("operation_conflict")]
        [InlineData("inventory_full")]
        [InlineData("unknown_row")]
        public void ClaimBatch_DefinitiveZeroWriteFailure_ReleasesGate(string error)
        {
            var sent = new List<string>();
            List<JObject> posted;
            using var task = SeedTwoRowAuthority(sent, out posted);

            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.definitive", "kcb.test.fail.1", "shop.test.1", FingerprintA));
            var failure = new JObject
            {
                ["task"] = "shop_response",
                ["callId"] = (int)ParseSent(sent[0])["callId"],
                ["shopOperation"] = ParseSent(sent[0])["shopOperation"].DeepClone(),
                ["success"] = false,
                ["error"] = error,
                ["purchasedToken"] = "shop.test.1"
            };
            task.HandleFlashResponse(failure, _ => { });
            Assert.Equal(error, (string)Assert.Single(posted)["error"]);

            int before = sent.Count;
            task.HandleWebRequest("saveCart", Request(
                "{\"callId\":\"shop.batch.after-fail\",\"cart\":[]}"));
            Assert.Equal(before + 1, sent.Count);
        }

        [Fact]
        public void ClaimBatch_CommitPending_IsAmbiguousAndRequiresReconcile()
        {
            var sent = new List<string>();
            List<JObject> posted;
            using var task = SeedTwoRowAuthority(sent, out posted);

            task.HandleWebRequest("claimBatch", BatchRequest(
                "shop.batch.pending", "kcb.test.pending.1", "shop.test.1", FingerprintA));
            var pending = new JObject
            {
                ["task"] = "shop_response",
                ["callId"] = (int)ParseSent(sent[0])["callId"],
                ["shopOperation"] = ParseSent(sent[0])["shopOperation"].DeepClone(),
                ["success"] = false,
                ["error"] = "commit_pending",
                ["purchasedToken"] = "shop.test.1"
            };
            task.HandleFlashResponse(pending, _ => { });

            JObject response = Assert.Single(posted);
            Assert.Equal("reconcile_required", (string)response["error"]);
            Assert.Equal("commit_pending", (string)response["cause"]);
        }
    }
}
