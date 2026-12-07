using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Tasks;
using CF7Launcher.Tests.Tasks;
using Xunit;

namespace Launcher.Tests.Tasks
{
    public sealed partial class CraftingTaskTests
    {
        internal static void AssertBalanceSummaryPreview(JObject summary)
            => RunBalanceSummaryTransaction(summary, false);

        [Theory]
        [MemberData(nameof(BalanceSummaryConsumerTests.ValidWeights), MemberType = typeof(BalanceSummaryConsumerTests))]
        public void BalanceSummaryPreviewAndCommitPreserveIntegerAndFloatTokens(string weight)
            => RunBalanceSummaryTransaction(BalanceSummaryConsumerTests.Summary(weight), true);

        private static void RunBalanceSummaryTransaction(JObject summary, bool commit)
        {
            var sent = new List<JObject>();
            JObject posted = null;
            using var task = new CraftingTask(() => true, value =>
            {
                sent.Add(JObject.Parse(value.TrimEnd('\0'))); return true;
            });
            task.SetPostToWeb(value => posted = JObject.Parse(value));
            JObject request = Request("preview", "craft.summary.preview");
            request["payload"]["craftCount"] = 1;
            task.HandleWebRequest("preview", request);
            JObject preview = CommittablePreviewResponse(sent[0].Value<int>("callId"));
            preview["acceptedPlan"]["outputPrototype"]["item"]["balanceSummary"] = summary.DeepClone();
            task.HandleFlashResponse(JsonRoundTrip(preview), null);
            Assert.True(posted.Value<bool>("success"), "CraftingTask preview: " + posted.ToString(Formatting.None));
            Assert.True(posted.Value<bool>("canCommit"));
            Assert.True(JToken.DeepEquals(preview["acceptedPlan"], posted["acceptedPlan"]));
            if (!commit) return;

            task.HandleWebRequest("commit", Request("commit", "craft.summary.commit"));
            Assert.Equal("write_pending", task.WriteState);
            JObject receipt = CommitResponseFromPreview(sent[1].Value<int>("callId"), preview);
            task.HandleFlashResponse(JsonRoundTrip(receipt), null);
            Assert.True(posted.Value<bool>("success"), "CraftingTask commit: " + posted.ToString(Formatting.None));
            Assert.True(JToken.DeepEquals(receipt["outputReceipt"], posted["outputReceipt"]));
            Assert.True(JToken.DeepEquals(summary, posted["outputReceipt"]["item"]["balanceSummary"]));
            Assert.Equal("idle", task.WriteState);
            int count = sent.Count;
            task.HandleWebRequest("commit", Request("commit", "craft.summary.replay"));
            Assert.Equal(count, sent.Count);
            Assert.Equal("stale_state", posted.Value<string>("error"));
        }

        [Fact]
        public void BalanceSummaryOnlyEntersTheCommittablePreviewCredential()
        {
            JObject sent = null, posted = null;
            using var task = new CraftingTask(() => true, value => { sent = JObject.Parse(value.TrimEnd('\0')); return true; });
            task.SetPostToWeb(value => posted = JObject.Parse(value));
            task.HandleWebRequest("snapshot", Request("snapshot", "craft.summary.snapshot"));
            task.HandleFlashResponse(JsonRoundTrip(SnapshotResponse(sent.Value<int>("callId"))), null);
            Assert.True(posted.Value<bool>("success"));
            Assert.Null(posted["acceptedPlan"]);
            task.HandleWebRequest("preview", Request("preview", "craft.summary.missing"));
            task.HandleFlashResponse(JsonRoundTrip(PreviewResponse(sent.Value<int>("callId"))), null);
            Assert.True(posted.Value<bool>("success"));
            Assert.False(posted.Value<bool>("canCommit"));
            Assert.Null(posted["acceptedPlan"]);
            Assert.Null(posted["craftToken"]);

            JObject request = Request("preview", "craft.summary.ready");
            request["payload"]["craftCount"] = 1;
            task.HandleWebRequest("preview", request);
            JObject ready = CommittablePreviewResponse(sent.Value<int>("callId"));
            ready["acceptedPlan"]["outputPrototype"]["item"]["balanceSummary"] = BalanceSummaryConsumerTests.Summary();
            task.HandleFlashResponse(JsonRoundTrip(ready), null);
            Assert.True(posted.Value<bool>("success"));
            Assert.True(posted.Value<bool>("canCommit"));
            Assert.Equal(1.5, posted["acceptedPlan"]["outputPrototype"]["item"]["balanceSummary"].Value<double>("weightLayers"));
        }

        [Theory]
        [InlineData("1", "1.0", "receipt")]
        [InlineData("1.0", "1", "receipt")]
        [InlineData("1.5", "2.1", "receipt")]
        [InlineData("1.5", "2.1", "plan")]
        public void BalanceSummaryLegalDriftStillRequiresReconcile(string before, string after, string target)
        {
            var sent = new List<JObject>();
            JObject web = null;
            using var task = new CraftingTask(() => true, value => { sent.Add(JObject.Parse(value.TrimEnd('\0'))); return true; });
            task.SetPostToWeb(value => web = JObject.Parse(value));
            JObject request = Request("preview", "craft.summary.drift.preview");
            request["payload"]["craftCount"] = 1;
            task.HandleWebRequest("preview", request);
            JObject preview = CommittablePreviewResponse(sent[0].Value<int>("callId"));
            preview["acceptedPlan"]["outputPrototype"]["item"]["balanceSummary"] = BalanceSummaryConsumerTests.Summary(before);
            task.HandleFlashResponse(JsonRoundTrip(preview), null);
            Assert.True(web.Value<bool>("success"));
            task.HandleWebRequest("commit", Request("commit", "craft.summary.drift.commit"));
            JObject response = CommitResponseFromPreview(sent[1].Value<int>("callId"), preview);
            JToken changed = target == "receipt" ? response["outputReceipt"] : response["acceptedPlan"]["outputPrototype"];
            changed["item"]["balanceSummary"]["weightLayers"] = JToken.Parse(after);
            task.HandleFlashResponse(JsonRoundTrip(response), null);
            Assert.False(web.Value<bool>("success"));
            Assert.Equal("malformed_response", web.Value<string>("error"));
            Assert.True(web.Value<bool>("requiresReconcile"));
            Assert.Equal("needs_reconcile", task.WriteState);
            task.HandleWebRequest("commit", Request("commit", "craft.summary.drift.retry"));
            Assert.Equal(2, sent.Count);
            Assert.Equal("reconcile_required", web.Value<string>("error"));
        }

        [Theory]
        [InlineData("bag", false)]
        [InlineData("battlebox", true)]
        [InlineData("bag_and_battlebox", true)]
        public void FractionalSummaryKeepsEnhancementMaterialRouteAndReturnedMods(string storage, bool battleBox)
        {
            var sent = new List<JObject>();
            JObject web = null;
            using var task = new CraftingTask(() => true, value => { sent.Add(JObject.Parse(value.TrimEnd('\0'))); return true; });
            task.SetPostToWeb(value => web = JObject.Parse(value));
            JObject request = Request("preview", "craft.summary.storage.preview");
            request["payload"]["craftCount"] = 1;
            if (battleBox) request["payload"]["useBattleBox"] = true;
            task.HandleWebRequest("preview", request);
            JObject preview = RoutedPreviewResponse(sent[0].Value<int>("callId"), storage, "bag", "insert", 3, true);
            preview["output"]["enhancementLevel"] = 7;
            preview["output"]["value"] = 7;
            preview["acceptedPlan"] = AcceptedPlanFromPreview(preview);
            preview["acceptedPlan"]["outputPrototype"]["item"]["balanceSummary"] = BalanceSummaryConsumerTests.Summary("3.5");
            if (battleBox)
            {
                preview["useBattleBox"] = true;
                preview["acceptedPlan"]["useBattleBox"] = true;
            }
            preview["returnedMods"] = new JArray(ReturnedMod());
            task.HandleFlashResponse(JsonRoundTrip(preview), null);
            Assert.True(web.Value<bool>("success"));
            task.HandleWebRequest("commit", Request("commit", "craft.summary.storage.commit"));
            JObject response = CommitResponseFromPreview(sent[1].Value<int>("callId"), preview);
            response["returnedMods"] = preview["returnedMods"].DeepClone();
            task.HandleFlashResponse(JsonRoundTrip(response), null);
            Assert.True(web.Value<bool>("success"));
            Assert.Equal(7, web["outputReceipt"]["item"].Value<int>("enhancementLevel"));
            Assert.Equal(storage, (string)web["acceptedPlan"]["materials"][0]["storageKind"]);
            Assert.True(JToken.DeepEquals(preview["returnedMods"], web["returnedMods"]));
            Assert.Equal("idle", task.WriteState);
        }

        private static JObject JsonRoundTrip(JObject value)
            => JObject.Parse(value.ToString(Formatting.None));
    }
}
