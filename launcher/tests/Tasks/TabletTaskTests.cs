using System;
using System.Collections.Generic;
using System.Threading;
using Newtonsoft.Json.Linq;
using Xunit;
using CF7Launcher.Tasks;

namespace Launcher.Tests.Tasks
{
    public sealed class TabletTaskTests
    {
        private static JObject TabletRequest(string cmd, string callId, JObject payload)
        {
            JObject body = payload != null ? (JObject)payload.DeepClone() : new JObject();
            if (body["v"] == null) body["v"] = 1;
            return new JObject
            {
                ["type"] = "panel",
                ["panel"] = "tablet",
                ["domain"] = "tablet",
                ["panelInstanceId"] = "tablet.instance.1",
                ["cmd"] = cmd,
                ["callId"] = callId,
                ["payload"] = body
            };
        }

        private static JObject SampleRemoteBuyPreviewFlash(int fid, long baseTotal, long errandFee,
            long balance, bool canCommit, string quoteToken)
        {
            return new JObject
            {
                ["task"] = "tablet_response",
                ["callId"] = fid,
                ["success"] = true,
                ["name"] = "工坊",
                ["level"] = 1,
                ["buyRatePermille"] = 1000,
                ["errandFeePercent"] = 30,
                ["balance"] = balance,
                ["baseTotal"] = baseTotal,
                ["errandFee"] = errandFee,
                ["totalCost"] = baseTotal + errandFee,
                ["canAfford"] = balance >= baseTotal + errandFee,
                ["canCommit"] = canCommit,
                ["quoteToken"] = quoteToken,
                ["purchasableItems"] = new JArray
                {
                    new JObject
                    {
                        ["name"] = "铁矿",
                        ["displayName"] = "铁矿",
                        ["icon"] = "铁矿",
                        ["itemKind"] = "stack",
                        ["shopId"] = "Shop Girl",
                        ["shopLabel"] = "补给商",
                        ["catalogIndex"] = 1,
                        ["quantity"] = 2,
                        ["basePrice"] = baseTotal,
                        ["unitPrice"] = baseTotal,
                        ["lineTotal"] = baseTotal
                    }
                },
                ["unpurchasableItems"] = new JArray()
            };
        }

        [Theory]
        [InlineData("remote_buy_preview", "inventory_full")]
        [InlineData("remote_buy_preview", "domain_cap")]
        [InlineData("remote_buy_commit", "quantity_overflow")]
        [InlineData("remote_buy_commit", "stale_state")]
        [InlineData("remote_buy_commit", "commit_failed")]
        public void RemoteBuy_FailureEnvelopeDoesNotIssueATokenOrReplayAWrite(string cmd, string error)
        {
            var sent = new List<JObject>();
            var posted = new List<JObject>();
            var task = new TabletTask(() => true, value =>
            {
                sent.Add(JObject.Parse(value.TrimEnd('\0')));
                return true;
            }, 200);
            task.SetPostToWeb(value => posted.Add(JObject.Parse(value)));
            task.SetActivePanelProvider(() => "tablet");
            var payload = new JObject { ["name"] = "工坊" };
            if (cmd == "remote_buy_commit") payload["expectedQuoteToken"] = "rpq_tablet_1";
            task.HandleWebRequest(TabletRequest(cmd, "tab.remote.capacity", payload));
            JObject outgoing = Assert.Single(sent);
            Assert.Equal(cmd == "remote_buy_preview" ? "tabletInfraRemoteBuyPreview" : "tabletInfraRemoteBuyCommit",
                (string)outgoing["action"]);
            task.HandleFlashResponse(new JObject {
                ["task"] = "tablet_response", ["callId"] = (int)outgoing["callId"], ["success"] = false,
                ["error"] = error, ["name"] = "工坊", ["level"] = 1
            }, null);
            JObject response = posted[posted.Count - 1];
            Assert.False((bool)response["success"]);
            Assert.Equal(error, (string)response["error"]);
            Assert.Null(response["quoteToken"]);
            Assert.Equal(error == "commit_failed", response.Value<bool?>("unknown") == true);
            Assert.Single(sent);
        }

        [Fact]
        public void RemoteBuyPreview_ValidatesPayloadAnd30PercentCeilingFee()
        {
            var sent = new List<JObject>();
            var posted = new List<JObject>();
            var task = new TabletTask(() => true, value =>
            {
                sent.Add(JObject.Parse(value.TrimEnd('\0')));
                return true;
            }, 200);
            task.SetPostToWeb(value => posted.Add(JObject.Parse(value)));
            task.SetActivePanelProvider(() => "tablet");

            // 1) Reject malformed name before reaching Flash
            task.HandleWebRequest(TabletRequest("remote_buy_preview", "tab.prev.bad",
                new JObject { ["name"] = "  工坊  " }));
            Assert.Empty(sent);
            Assert.False((bool)posted[posted.Count - 1]["success"]);
            Assert.Equal("invalid_payload", (string)posted[posted.Count - 1]["error"]);

            // 2) Valid request resolves action and forwards normalized name
            task.HandleWebRequest(TabletRequest("remote_buy_preview", "tab.prev.ok",
                new JObject { ["name"] = "工坊" }));
            Assert.Single(sent);
            Assert.Equal("tabletInfraRemoteBuyPreview", (string)sent[0]["action"]);
            Assert.Equal("工坊", (string)sent[0]["name"]);

            int fid = (int)sent[0]["callId"];
            task.HandleFlashResponse(
                SampleRemoteBuyPreviewFlash(fid, 101, 31, 500, true, "rpq_tablet_1"),
                null);
            JObject resp = posted[posted.Count - 1];
            Assert.True((bool)resp["success"]);
            Assert.Equal("remote_buy_preview", (string)resp["cmd"]);
            Assert.Equal(31L, (long)resp["errandFee"]);
            Assert.Equal(132L, (long)resp["totalCost"]);

            // 3) Reject tampered floor fee from Flash
            task.HandleWebRequest(TabletRequest("remote_buy_preview", "tab.prev.tamper",
                new JObject { ["name"] = "工坊" }));
            int fidBad = (int)sent[sent.Count - 1]["callId"];
            task.HandleFlashResponse(
                SampleRemoteBuyPreviewFlash(fidBad, 101, 30, 500, true, "rpq_tablet_2"),
                null);
            Assert.False((bool)posted[posted.Count - 1]["success"]);
            Assert.Equal("malformed_response", (string)posted[posted.Count - 1]["error"]);
        }

        [Fact]
        public void RemoteBuyCommit_ValidatesTokenWhitelistsResponseAndMarksTimeoutUnknown()
        {
            var sent = new List<JObject>();
            var posted = new List<JObject>();
            var task = new TabletTask(() => true, value =>
            {
                sent.Add(JObject.Parse(value.TrimEnd('\0')));
                return true;
            }, 40);
            task.SetPostToWeb(value => posted.Add(JObject.Parse(value)));
            task.SetActivePanelProvider(() => "tablet");

            // 1) Invalid token rejected before Flash
            task.HandleWebRequest(TabletRequest("remote_buy_commit", "tab.commit.badtok",
                new JObject { ["name"] = "工坊", ["expectedQuoteToken"] = "bad token!" }));
            Assert.Empty(sent);
            Assert.Equal("invalid_payload", (string)posted[posted.Count - 1]["error"]);

            // 2) Valid commit succeeds and sanitizes response
            task.HandleWebRequest(TabletRequest("remote_buy_commit", "tab.commit.ok",
                new JObject { ["name"] = "工坊", ["expectedQuoteToken"] = "rpq_tablet_1" }));
            Assert.Equal("tabletInfraRemoteBuyCommit", (string)sent[0]["action"]);
            int fid = (int)sent[0]["callId"];
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "tablet_response",
                ["callId"] = fid,
                ["success"] = true,
                ["name"] = "工坊",
                ["level"] = 1,
                ["purchasedItems"] = new JArray
                {
                    new JObject
                    {
                        ["name"] = "铁矿",
                        ["displayName"] = "铁矿",
                        ["icon"] = "铁矿",
                        ["itemKind"] = "stack",
                        ["shopId"] = "Shop Girl",
                        ["shopLabel"] = "补给商",
                        ["catalogIndex"] = 1,
                        ["quantity"] = 1,
                        ["basePrice"] = 101,
                        ["unitPrice"] = 101,
                        ["lineTotal"] = 101
                    }
                },
                ["baseTotal"] = 101,
                ["errandFee"] = 31,
                ["errandFeePercent"] = 30,
                ["totalCost"] = 132,
                ["balance"] = 368,
                ["infrastructure"] = new JObject { ["工坊"] = 1 },
                ["assets"] = new JObject
                {
                    ["money"] = 368,
                    ["materials"] = new JObject { ["铁矿"] = 5 },
                    ["skills"] = new JObject()
                }
            }, null);
            JObject okResp = posted[posted.Count - 1];
            Assert.True((bool)okResp["success"]);
            Assert.Equal(132L, (long)okResp["totalCost"]);
            Assert.Equal(368L, (long)okResp["balance"]);
            Assert.Null(okResp["unknown"]);

            // 3) Malformed commit response marked unknown=true
            task.HandleWebRequest(TabletRequest("remote_buy_commit", "tab.commit.malformed",
                new JObject { ["name"] = "工坊", ["expectedQuoteToken"] = "rpq_tablet_2" }));
            int fidMalformed = (int)sent[sent.Count - 1]["callId"];
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "tablet_response",
                ["callId"] = fidMalformed,
                ["success"] = true,
                ["name"] = "工坊",
                ["level"] = 1
            }, null);
            Assert.False((bool)posted[posted.Count - 1]["success"]);
            Assert.Equal("malformed_response", (string)posted[posted.Count - 1]["error"]);
            Assert.True((bool)posted[posted.Count - 1]["unknown"]);

            // 4) Timeout on write remote_buy_commit marks unknown=true
            int countBeforeTimeout = posted.Count;
            task.HandleWebRequest(TabletRequest("remote_buy_commit", "tab.commit.timeout",
                new JObject { ["name"] = "工坊", ["expectedQuoteToken"] = "rpq_tablet_3" }));
            Thread.Sleep(140);
            Assert.True(posted.Count > countBeforeTimeout);
            JObject timeoutResp = posted[posted.Count - 1];
            Assert.False((bool)timeoutResp["success"]);
            Assert.Equal("timeout", (string)timeoutResp["error"]);
            Assert.True((bool)timeoutResp["unknown"]);
        }
    }
}
