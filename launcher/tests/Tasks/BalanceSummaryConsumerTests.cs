using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public sealed class BalanceSummaryConsumerTests
    {
        public static IEnumerable<object[]> ValidWeights()
        {
            foreach (string value in new[] { "-1", "0", "1", "2", "1.0", "0.5", "1.5",
                "3.5", "-0.5", "-0.25", "2.1", "2.3", "-1000000", "1000000",
                "-999999.75", "999999.75", "-0.0" }) yield return new object[] { value };
        }

        internal static JObject Summary(string weight = "1.5") => new JObject
        {
            ["state"] = "confirmed", ["weightLayers"] = JToken.Parse(weight),
            ["formula"] = 1, ["level"] = 30
        };

        internal static JObject Item(JToken summary)
        {
            JObject item = InventoryTaskTests.ItemProjection();
            if (summary != null) item["balanceSummary"] = summary.DeepClone();
            return item;
        }

        [Theory]
        [MemberData(nameof(ValidWeights))]
        public void FiniteWeightContractReachesStrictConsumersWithoutTokenCoercion(string value)
        {
            JObject summary = Summary(value);
            AssertInventoryAndCharacter(summary, true, value);
            ShopTaskTests.AssertBalanceSummaryCatalog(summary, true);
            NpcShopTaskTests.AssertBalanceSummaryCatalog(summary);
            MercTaskTests.AssertBalanceSummaryCandidate(summary, true);
            PetTaskTests.AssertBalanceSummaryCandidate(summary, true);
            ItemUseTaskTests.AssertBalanceSummaryPage(summary, true);
        }

        [Theory]
        [InlineData("1000000.000001")]
        [InlineData("-1000000.000001")]
        [InlineData("1e300")]
        [InlineData("1000000000000000000000000000000000000000000000000")]
        [InlineData("\"1.5\"")]
        [InlineData("true")]
        [InlineData("null")]
        [InlineData("{}")]
        [InlineData("[]")]
        [InlineData("NaN")]
        [InlineData("Infinity")]
        [InlineData("-Infinity")]
        public void InvalidWeightCannotAcquireConsumerAuthority(string value)
        {
            JObject summary = Summary(value);
            AssertInventoryAndCharacter(summary, false, value);
            ShopTaskTests.AssertBalanceSummaryCatalog(summary, false);
            MercTaskTests.AssertBalanceSummaryCandidate(summary, false);
            PetTaskTests.AssertBalanceSummaryCandidate(summary, false);
            ItemUseTaskTests.AssertBalanceSummaryPage(summary, false);
        }

        [Theory]
        [InlineData("missing-weight")]
        [InlineData("extra-key")]
        [InlineData("state")]
        [InlineData("state-number")]
        [InlineData("formula")]
        [InlineData("level-negative")]
        [InlineData("level-fractional")]
        [InlineData("level-overflow")]
        [InlineData("level-string")]
        [InlineData("null")]
        public void SummaryShapeAndNonWeightFieldsRemainStrict(string corruption)
        {
            JObject summary = Summary();
            if (corruption == "missing-weight") summary.Remove("weightLayers");
            else if (corruption == "extra-key") summary["auditRef"] = "private";
            else if (corruption == "state") summary["state"] = "unresolved";
            else if (corruption == "state-number") summary["state"] = 1;
            else if (corruption == "formula") summary["formula"] = 2;
            else if (corruption == "level-negative") summary["level"] = -1;
            else if (corruption == "level-fractional") summary["level"] = 1.5;
            else if (corruption == "level-overflow") summary["level"] = 2147483648L;
            else if (corruption == "level-string") summary["level"] = "30";
            JToken token = corruption == "null" ? JValue.CreateNull() : summary;
            AssertInventoryAndCharacter(token, false, corruption);
            ShopTaskTests.AssertBalanceSummaryCatalog(token, false);
            MercTaskTests.AssertBalanceSummaryCandidate(token, false);
            PetTaskTests.AssertBalanceSummaryCandidate(token, false);
            ItemUseTaskTests.AssertBalanceSummaryPage(token, false);
        }

        [Fact]
        public void ExistingIntegerFormulaAndLevelTokenRestrictionsAreNotWeakened()
        {
            foreach (string field in new[] { "formula", "level" })
            {
                JObject summary = Summary();
                summary[field] = new JValue(1.0);
                Assert.False(InventoryTask.TrySanitizeItem(Item(summary), out _));
                ShopTaskTests.AssertBalanceSummaryCatalog(summary, false);
                // Character Build historically accepts numeric integral Float tokens.
                // Keep that read-only compatibility while rejecting fractional levels.
                Assert.True(CharacterBuildProtocol.TryValidateItemProjection(
                    Item(summary), out _, out _, out _, out _));
            }
        }

        [Fact]
        public void DeepEqualsStillSeparatesIntegerAndFloatAfterJsonRoundTrip()
        {
            JObject integer = Item(Summary("1"));
            JObject floating = Item(Summary("1.0"));
            Assert.False(JToken.DeepEquals(integer, floating));
            Assert.True(InventoryTask.TrySanitizeItem(integer, out JObject cleanInteger));
            Assert.True(InventoryTask.TrySanitizeItem(floating, out JObject cleanFloat));
            Assert.False(JToken.DeepEquals(cleanInteger, cleanFloat));
            Assert.True(JToken.DeepEquals(integer, JObject.Parse(cleanInteger.ToString(Formatting.None))));
            Assert.True(JToken.DeepEquals(floating, JObject.Parse(cleanFloat.ToString(Formatting.None))));
            Assert.NotSame(integer["balanceSummary"]["weightLayers"], cleanInteger["balanceSummary"]["weightLayers"]);
            cleanFloat["balanceSummary"]["weightLayers"] = 2.3;
            Assert.Equal(1.0, floating["balanceSummary"].Value<double>("weightLayers"));
        }

        [Fact]
        public void MissingSummaryRemainsLegalAndCannotForgeInventoryDisplayIssue()
        {
            AssertInventoryAndCharacter(null, true, "absent");
            ShopTaskTests.AssertBalanceSummaryCatalog(null, true);
            JObject item = Item(Summary());
            item["displayIssue"] = "balance_summary_invalid";
            Assert.False(InventoryTask.TrySanitizeItem(item, out _));
        }

        [Fact]
        public void AllProjectedProfilesReachHostConsumers()
        {
            JObject corpus = ReadCorpus();
            Assert.Equal("cf7.weapon-summary-consumer-corpus.v1", (string)corpus["schema"]);
            var production = Assert.IsType<JArray>(corpus["production"]);
            Assert.NotEmpty(production); // No fixed profile count; follow the current ledger.
            var fractional = Assert.IsType<JArray>(corpus["fractionalContract"]);
            Assert.Equal(production.Count, corpus["counts"].Value<int>("production"));
            Assert.Equal(fractional.Count, corpus["counts"].Value<int>("fractionalContract"));
            Assert.Equal(0, corpus["parity"].Value<int>("projectionMismatchCount"));
            Assert.Equal(0, corpus["parity"].Value<int>("balanceCheckMismatchCount"));
            foreach (JArray group in new[] { production, fractional })
            foreach (JObject row in group)
            {
                JObject summary = Assert.IsType<JObject>(row["summary"]);
                string id = (string)row["id"];
                try
                {
                    AssertInventoryAndCharacter(summary, true, id);
                    ShopTaskTests.AssertBalanceSummaryCatalog(summary, true);
                    NpcShopTaskTests.AssertBalanceSummaryCatalog(summary);
                    MercTaskTests.AssertBalanceSummaryCandidate(summary, true);
                    PetTaskTests.AssertBalanceSummaryCandidate(summary, true);
                    ItemUseTaskTests.AssertBalanceSummaryPage(summary, true);
                    Launcher.Tests.Tasks.CraftingTaskTests.AssertBalanceSummaryPreview(summary);
                }
                catch (Exception ex)
                {
                    throw new InvalidOperationException("balanceSummary consumer rejected profile " + id
                        + ": " + summary.ToString(Formatting.None), ex);
                }
            }
        }

        private static void AssertInventoryAndCharacter(JToken summary, bool accepted, string id)
        {
            JObject input = Item(summary);
            Assert.True(accepted == InventoryTask.TrySanitizeItem(input, out JObject clean),
                "InventoryTask balanceSummary: " + id);
            Assert.True(accepted == CharacterBuildProtocol.TryValidateItemProjection(input,
                out _, out _, out _, out _), "CharacterBuildProtocol balanceSummary: " + id);
            if (!accepted) { Assert.Null(clean); return; }
            Assert.True(JToken.DeepEquals(input, clean), "Sanitizer changed numeric token: " + id);
            Assert.True(JToken.DeepEquals(input, JObject.Parse(clean.ToString(Formatting.None))),
                "Serializer changed numeric token: " + id);
        }

        private static JObject ReadCorpus()
        {
            string supplied = Environment.GetEnvironmentVariable("CFN428_SUMMARY_CORPUS");
            if (!string.IsNullOrEmpty(supplied)) return JObject.Parse(File.ReadAllText(supplied));
            DirectoryInfo current = new DirectoryInfo(AppContext.BaseDirectory);
            while (current != null && !Directory.Exists(Path.Combine(current.FullName, "tools", "cf7-balance-tool")))
                current = current.Parent;
            Assert.NotNull(current);
            string root = current.FullName;
            string tool = Path.Combine(root, "tools", "cf7-balance-tool");
            // Keep the generated corpus under this checkout: Windows TEMP may be
            // on a different drive, where path.relative is an absolute path.
            string output = Path.Combine(root, "tmp", "cfn428-corpus-" + Guid.NewGuid().ToString("N") + ".json");
            try
            {
                // Invoke the existing real producer/parity pipeline, never a C# copy of it.
                var start = new ProcessStartInfo("node") { WorkingDirectory = tool, UseShellExecute = false };
                start.ArgumentList.Add("--conditions=development");
                start.ArgumentList.Add("--import"); start.ArgumentList.Add("tsx");
                start.ArgumentList.Add(Path.Combine(tool, "packages", "cli", "src", "weapon-summary-consumers.ts"));
                start.ArgumentList.Add("--corpus-output"); start.ArgumentList.Add(output);
                using var process = Process.Start(start);
                if (!process.WaitForExit(120000))
                {
                    process.Kill(true);
                    throw new TimeoutException("weapon-summary-consumers corpus generation exceeded 120 seconds");
                }
                Assert.True(File.Exists(output), "Run npm ci in tools/cf7-balance-tool, or set CFN428_SUMMARY_CORPUS to the current generated corpus.");
                Assert.Equal(0, process.ExitCode);
                // Explicit baseline runs provide their corpus through the environment.
                return JObject.Parse(File.ReadAllText(output));
            }
            finally { if (File.Exists(output)) File.Delete(output); }
        }
    }
}
