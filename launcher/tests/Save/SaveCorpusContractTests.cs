using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Save
{
    public sealed class SaveCorpusContractTests
    {
        private static readonly string[] ExpectedFixtureFiles =
        {
            "valid_v3_normal.json",
            "legacy_normal_kill_growth_pair.json",
            "legacy_wasteland_v2_kill_prd_pair.json",
            "legacy_wasteland_v1_terminal_drift_pair.json",
            "legacy_wasteland_empty_skills_amf0.json",
            "legacy_cf6_sting_kill_growth_pair.json",
            "corrupt_ext_fffd.json",
            "unrestorable_item_and_v2_inbox.json",
        };

        private static string RepoRoot([CallerFilePath] string callerFile = "")
        {
            var roots = new[]
            {
                AppContext.BaseDirectory,
                Directory.GetCurrentDirectory(),
                string.IsNullOrEmpty(callerFile) ? null : Path.GetDirectoryName(callerFile),
            };
            foreach (string start in roots)
            {
                if (string.IsNullOrEmpty(start)) continue;
                for (DirectoryInfo dir = new DirectoryInfo(start); dir != null; dir = dir.Parent)
                {
                    if (File.Exists(Path.Combine(dir.FullName, "launcher", "contracts", "save-snapshot.v3.json")))
                        return dir.FullName;
                }
            }
            throw new DirectoryNotFoundException("Could not locate repo root containing launcher/contracts/save-snapshot.v3.json from " + AppContext.BaseDirectory);
        }

        private static string CorpusDir() => Path.Combine(RepoRoot(), "launcher", "tests", "Fixtures", "SaveCorpus");

        private static JObject LoadCorpus(string fileName) =>
            JObject.Parse(File.ReadAllText(Path.Combine(CorpusDir(), fileName), Encoding.UTF8));

        [Fact]
        public void ContractFingerprint_MatchesSourceJsonAndGeneratedOutputs()
        {
            string root = RepoRoot();
            Assert.Matches("^[0-9a-f]{64}$", SaveSnapshotContract.ContractFingerprint);

            JObject contract = JObject.Parse(File.ReadAllText(
                Path.Combine(root, "launcher", "contracts", "save-snapshot.v3.json"), Encoding.UTF8));
            string[] semanticKeys =
            {
                "schema", "version", "maxSafeInteger", "arrayMinLengths", "growthBounds",
                "drugLoadoutMaxVersion", "bookSections", "bookIds", "bookshelfBookIds",
                "wastelandBookId", "cf6RouteIds", "bookRunOutcomes", "inventoryContainers",
                "equipmentSlots", "namedMaps", "knownEmptyArrays", "fieldLayering"
            };
            var canonical = new JObject();
            foreach (string key in semanticKeys) canonical[key] = contract[key];
            string computed = Convert.ToHexString(SHA256.HashData(
                Encoding.UTF8.GetBytes(canonical.ToString(Formatting.None)))).ToLowerInvariant();
            Assert.Equal(SaveSnapshotContract.ContractFingerprint, computed);

            string as2Path = Path.Combine(root, "scripts", "类定义", "org", "flashNight", "neur", "Server", "SaveSnapshotContract.as");
            byte[] as2Bytes = File.ReadAllBytes(as2Path);
            Assert.True(as2Bytes.Length >= 6);
            Assert.Equal(0xEF, as2Bytes[0]);
            Assert.Equal(0xBB, as2Bytes[1]);
            Assert.Equal(0xBF, as2Bytes[2]);
            Assert.False(as2Bytes[3] == 0xEF && as2Bytes[4] == 0xBB && as2Bytes[5] == 0xBF, "AS2 contract must not have double UTF-8 BOM");
            string as2Text = Encoding.UTF8.GetString(as2Bytes, 3, as2Bytes.Length - 3);
            Assert.Contains($"CONTRACT_FINGERPRINT:String = \"{SaveSnapshotContract.ContractFingerprint}\"", as2Text);

            string tsPath = Path.Combine(root, "tools", "cf7-save-repair", "src", "layering.generated.ts");
            string tsText = File.ReadAllText(tsPath, Encoding.UTF8);
            Assert.Contains($"CONTRACT_FINGERPRINT = \"{SaveSnapshotContract.ContractFingerprint}\"", tsText);
        }

        [Fact]
        public void ContractConstants_IncludeSchemaBoundsBookSetsAndCodexN6NamedMaps()
        {
            Assert.Equal("cf7.save-snapshot.v3", SaveSnapshotContract.SchemaId);
            Assert.Equal("3.0", SaveSnapshotContract.Version);
            Assert.Equal(9007199254740991L, SaveSnapshotContract.MaxSafeInteger);
            Assert.Equal(14, SaveSnapshotContract.A0MinLength);
            Assert.Equal(28, SaveSnapshotContract.A1MinLength);
            Assert.Equal(2, SaveSnapshotContract.A4MinLength);
            Assert.Equal(0, SaveSnapshotContract.A5MinLength);
            Assert.Equal(5, SaveSnapshotContract.A7MinLength);
            Assert.Equal(5, SaveSnapshotContract.PetsInfoMinLength);
            Assert.Equal(3, SaveSnapshotContract.DrugLoadoutMaxVersion);

            Assert.Equal(new[] { "bookshelf", "wastelandRecruit" }, SaveSnapshotContract.BookSections);
            Assert.Equal(
                new[] { "cf6-sting", "wasteland-recruit", "repair-campus", "lee-trial", "cowboy-test" },
                SaveSnapshotContract.BookIds);
            Assert.Equal(11, SaveSnapshotContract.EquipmentSlots.Length);

            Assert.Contains("ext.bookRun.actor.skills", SaveSnapshotContract.NamedMapPaths);
            Assert.Contains("ext.wastelandRecruit.active.actor.skills", SaveSnapshotContract.NamedMapPaths);
            Assert.Contains("ext.wastelandRecruit.graduates[*].skills", SaveSnapshotContract.NamedMapPaths);
            Assert.Contains("others.击杀统计.dropPRD", SaveSnapshotContract.NamedMapPaths);

            Assert.Contains("tasks.tasks_to_do", SaveSnapshotContract.KnownEmptyArrayPaths);
            Assert.Contains("pets.宠物信息", SaveSnapshotContract.KnownEmptyArrayPaths);
            Assert.Contains("ext.rewardInbox.entries", SaveSnapshotContract.KnownEmptyArrayPaths);
            Assert.Contains("ext.stageSettlement.pending.manifest", SaveSnapshotContract.KnownEmptyArrayPaths);
        }

        [Theory]
        [InlineData("ext")]
        [InlineData("ext.customTag")]
        [InlineData("ext.bookshelf.lastNote")]
        [InlineData("ext.rewardInbox.entries.0.item.name")]
        public void ContractFieldLayering_ClassifiesExtAsL0Manual(string dottedPath)
        {
            SaveFieldRule rule = SaveSnapshotContract.ClassifyFieldRule(dottedPath.Split('.'));
            Assert.Equal(SaveFieldLayer.L0, rule.Layer);
            Assert.Equal(SaveFieldKind.FreeText, rule.Kind);
            Assert.Equal(SaveFieldFallback.Manual, rule.Fallback);
            Assert.Equal(SaveFieldDropMode.Clear, rule.DropMode);
        }

        [Fact]
        public void ContractFieldLayering_CoversAllTiersConsistently()
        {
            var r0 = SaveSnapshotContract.ClassifyFieldRule(new[] { "0", "0" });
            Assert.Equal(SaveFieldLayer.L0, r0.Layer);
            Assert.Equal(SaveFieldFallback.Manual, r0.Fallback);

            var rSaved = SaveSnapshotContract.ClassifyFieldRule(new[] { "lastSaved" });
            Assert.Equal(SaveFieldLayer.L0, rSaved.Layer);

            var rItem = SaveSnapshotContract.ClassifyFieldRule(new[] { "inventory", "装备栏", "上装装备", "name" });
            Assert.Equal(SaveFieldLayer.L1, rItem.Layer);
            Assert.Equal(SaveFieldKind.Item, rItem.Kind);
            Assert.Equal(SaveFieldFallback.Preserve, rItem.Fallback);

            var rMod = SaveSnapshotContract.ClassifyFieldRule(new[] { "inventory", "背包", "0", "value", "mods", "0" });
            Assert.Equal(SaveFieldLayer.L1, rMod.Layer);
            Assert.Equal(SaveFieldKind.Mod, rMod.Kind);

            var rInject = SaveSnapshotContract.ClassifyFieldRule(new[] { "inventory", "装备栏", "上装装备", "value", "emergencyInjection", "itemKey" });
            Assert.Equal(SaveFieldLayer.L1, rInject.Layer);
            Assert.Equal(SaveFieldKind.Item, rInject.Kind);
            Assert.Equal(SaveFieldDropMode.Clear, rInject.DropMode);

            var rSlotKey = SaveSnapshotContract.ClassifyFieldRule(new[] { "inventory", "装备栏", "上装装备" });
            Assert.Equal(SaveFieldLayer.L1, rSlotKey.Layer);
            Assert.Equal(SaveFieldKind.EquipmentSlot, rSlotKey.Kind);
            Assert.Equal(SaveFieldFallback.Manual, rSlotKey.Fallback);

            var rSkill = SaveSnapshotContract.ClassifyFieldRule(new[] { "5", "0", "0" });
            Assert.Equal(SaveFieldLayer.L2, rSkill.Layer);
            Assert.Equal(SaveFieldKind.Skill, rSkill.Kind);
            Assert.Equal(SaveFieldDropMode.Clear, rSkill.DropMode);

            var rKeyLabel = SaveSnapshotContract.ClassifyFieldRule(new[] { "0", "10", "0", "0" });
            Assert.Equal(SaveFieldLayer.L3, rKeyLabel.Layer);
            Assert.Equal(SaveFieldDropMode.Clear, rKeyLabel.DropMode);

            var rSettings = SaveSnapshotContract.ClassifyFieldRule(new[] { "others", "设置", "setGlobalVolume" });
            Assert.Equal(SaveFieldLayer.L3, rSettings.Layer);
            Assert.Equal(SaveFieldDropMode.Key, rSettings.DropMode);

            var rUnknown = SaveSnapshotContract.ClassifyFieldRule(new[] { "未知字段" });
            Assert.Equal(SaveFieldLayer.L3, rUnknown.Layer);
            Assert.Equal(SaveFieldKind.Unknown, rUnknown.Kind);
        }

        [Fact]
        public void CorpusManifest_ListsAllEightFixturesAndAllParseWithoutStoreEnvelope()
        {
            JObject manifest = LoadCorpus("manifest.json");
            Assert.Equal("cf7.save-corpus.v1", (string)manifest["schema"]);
            Assert.Equal(SaveSnapshotContract.SchemaId, (string)manifest["contractSchema"]);
            Assert.Equal(SaveSnapshotContract.Version, (string)manifest["version"]);
            Assert.True((bool)manifest["anonymized"]);

            JArray entries = Assert.IsType<JArray>(manifest["fixtures"]);
            Assert.Equal(ExpectedFixtureFiles.Length, entries.Count);

            var files = entries.Select(e => (string)e["file"]).ToArray();
            Assert.Equal(ExpectedFixtureFiles, files);

            foreach (string file in files)
            {
                JObject doc = LoadCorpus(file);
                Assert.Null(doc.Property("_store"));
            }
        }

        [Fact]
        public void Corpus_ValidV3Normal_IsCleanAndPassesMigratorValidation()
        {
            JObject snapshot = LoadCorpus("valid_v3_normal.json");
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(snapshot));
            Assert.Equal(0, SaveCorruptionScanner.Scan(snapshot).Total);
        }

        [Fact]
        public void Corpus_LegacyNormalKillGrowthPair_HasSameClockAndMonotoneKills()
        {
            JObject pair = LoadCorpus("legacy_normal_kill_growth_pair.json");
            var shadow = Assert.IsType<JObject>(pair["shadow"]);
            var sol = Assert.IsType<JObject>(pair["sol"]?["test"]);

            Assert.True(SaveMigrator.ValidateResolvedSnapshot(shadow));
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(sol));
            Assert.Equal(0, SaveCorruptionScanner.Scan(shadow).Total);
            Assert.Equal(0, SaveCorruptionScanner.Scan(sol).Total);
            Assert.Equal((string)shadow["lastSaved"], (string)sol["lastSaved"]);

            long beforeTotal = (long)shadow["others"]["击杀统计"]["total"];
            long afterTotal = (long)sol["others"]["击杀统计"]["total"];
            Assert.True(afterTotal > beforeTotal);
            Assert.Equal(beforeTotal, ((JObject)shadow["others"]["击杀统计"]["byType"]).Properties().Sum(p => (long)p.Value));
            Assert.Equal(afterTotal, ((JObject)sol["others"]["击杀统计"]["byType"]).Properties().Sum(p => (long)p.Value));
        }

        [Fact]
        public void Corpus_LegacyWastelandV2KillPrdPair_MatchesEnrollmentAndShowsKillPrdGrowth()
        {
            JObject pair = LoadCorpus("legacy_wasteland_v2_kill_prd_pair.json");
            string slot = (string)pair["slot"];
            var parent = Assert.IsType<JObject>(pair["parent"]);
            var shadow = Assert.IsType<JObject>(pair["shadow"]);
            var sol = Assert.IsType<JObject>(pair["sol"]?["test"]);

            Assert.True(SaveMigrator.ValidateResolvedSnapshot(parent));
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(shadow));
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(sol));
            Assert.Equal(0, SaveCorruptionScanner.Scan(parent).Total);
            Assert.Equal(0, SaveCorruptionScanner.Scan(shadow).Total);
            Assert.Equal(0, SaveCorruptionScanner.Scan(sol).Total);

            JObject active = Assert.Single(JsonRole.Enrollments(slot, parent));
            Assert.Equal("wasteland-recruit", (string)active["bookId"]);
            Assert.Equal(2, (int)active["v"]);
            Assert.NotNull(JsonRole.Verify(active, shadow));
            Assert.NotNull(JsonRole.Verify(active, sol));

            Assert.Equal((string)shadow["lastSaved"], (string)sol["lastSaved"]);
            Assert.True((long)sol["others"]["击杀统计"]["total"] > (long)shadow["others"]["击杀统计"]["total"]);
            Assert.False(JToken.DeepEquals(shadow["others"]["击杀统计"]["dropPRD"], sol["others"]["击杀统计"]["dropPRD"]));
        }

        [Fact]
        public void Corpus_LegacyWastelandV1TerminalDriftPair_CapturesTerminalVictoryAndStartedAtDrift()
        {
            JObject pair = LoadCorpus("legacy_wasteland_v1_terminal_drift_pair.json");
            string slot = (string)pair["slot"];
            var parent = Assert.IsType<JObject>(pair["parent"]);
            var child = Assert.IsType<JObject>(pair["child"]);

            Assert.True(SaveMigrator.ValidateResolvedSnapshot(parent));
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(child));
            Assert.Equal(0, SaveCorruptionScanner.Scan(parent).Total);
            Assert.Equal(0, SaveCorruptionScanner.Scan(child).Total);

            JObject active = Assert.Single(JsonRole.Enrollments(slot, parent));
            var run = Assert.IsType<JObject>(child["ext"]["bookRun"]);
            Assert.Equal(1, (int)active["v"]);
            Assert.Equal(1, (int)run["v"]);
            Assert.Equal("victory", (string)run["outcome"]);
            Assert.True((bool)run["graduate"]);
            Assert.True((bool)run["started"]);
            Assert.Equal(1, (int)run["clockVersion"]);
            Assert.True((long)run["startedAt"] > (long)active["startedAt"]);
            Assert.Equal(20, (int)run["actor"]["level"]);
        }

        [Fact]
        public void Corpus_LegacyWastelandEmptySkillsAmf0_ReproducesCodexN6EmptyArraySkills()
        {
            JObject doc = LoadCorpus("legacy_wasteland_empty_skills_amf0.json");
            var parent = Assert.IsType<JObject>(doc["parent"]);
            var child = Assert.IsType<JObject>(doc["child"]);

            Assert.Equal(0, SaveCorruptionScanner.Scan(parent).Total);
            Assert.Equal(0, SaveCorruptionScanner.Scan(child).Total);

            JArray parentSkills = Assert.IsType<JArray>(parent["ext"]["wastelandRecruit"]["active"]["actor"]["skills"]);
            JArray childSkills = Assert.IsType<JArray>(child["ext"]["bookRun"]["actor"]["skills"]);
            Assert.Empty(parentSkills);
            Assert.Empty(childSkills);
        }

        [Fact]
        public void Corpus_LegacyCf6StingKillGrowthPair_MatchesEnrollmentAndCheckpoint()
        {
            JObject pair = LoadCorpus("legacy_cf6_sting_kill_growth_pair.json");
            string slot = (string)pair["slot"];
            var parent = Assert.IsType<JObject>(pair["parent"]);
            var shadow = Assert.IsType<JObject>(pair["shadow"]);
            var sol = Assert.IsType<JObject>(pair["sol"]?["test"]);
            var ckptSnapshot = Assert.IsType<JObject>(pair["checkpoint"]?["body"]?["snapshot"]);

            Assert.True(SaveMigrator.ValidateResolvedSnapshot(parent));
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(shadow));
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(sol));
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(ckptSnapshot));

            JObject active = Assert.Single(JsonRole.Enrollments(slot, parent));
            Assert.Equal("cf6-sting", (string)active["bookId"]);
            Assert.NotNull(JsonRole.Verify(active, shadow));
            Assert.NotNull(JsonRole.Verify(active, sol));
            Assert.Equal("A03", (string)pair["checkpoint"]["mapId"]);
            Assert.Equal(0L, (long)shadow["others"]["击杀统计"]["total"]);
            Assert.Equal(8L, (long)sol["others"]["击杀统计"]["total"]);
        }

        [Fact]
        public void Corpus_CorruptExtFffd_HitsOnlyUnderExtAndContractClassifiesAsL0Manual()
        {
            JObject snapshot = LoadCorpus("corrupt_ext_fffd.json");
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(snapshot));

            SaveCorruptionReport report = SaveCorruptionScanner.Scan(snapshot);
            Assert.Equal(2, report.Total);
            Assert.All(report.Items, item =>
            {
                Assert.Equal("ext", item.PathSegments[0]);
                SaveFieldRule contractRule = SaveSnapshotContract.ClassifyFieldRule(item.PathSegments);
                SaveFieldRule layeringRule = SaveFieldLayering.Classify(item.PathSegments);
                Assert.Equal(SaveFieldLayer.L0, contractRule.Layer);
                Assert.Equal(SaveFieldFallback.Manual, contractRule.Fallback);
                Assert.Equal(contractRule, layeringRule);
            });

            JToken extBefore = snapshot["ext"].DeepClone();
            RepairDictionary emptyDict = new RepairDictionary(new JObject
            {
                ["schemaVersion"] = 1,
                ["generated"] = new JObject(),
                ["items"] = new JArray(),
                ["mods"] = new JArray(),
                ["enemies"] = new JArray(),
                ["hairstyles"] = new JArray(),
                ["skills"] = new JArray(),
                ["taskChains"] = new JArray(),
                ["stages"] = new JArray(),
            });
            RepairPlan plan = RepairPolicy.BuildPlan(snapshot, emptyDict);
            Assert.Equal(2, plan.ManualRequired);
            RepairApplyResult applied = RepairPolicy.ApplyHighConfidenceOnly(
                snapshot, plan, new DateTime(2026, 4, 30, 12, 0, 0, DateTimeKind.Utc));
            Assert.Equal(0, applied.Applied);
            Assert.Equal(0, applied.Drops);
            Assert.Equal(2, applied.SkippedManual);
            Assert.True(JToken.DeepEquals(extBefore, snapshot["ext"]));
        }

        [Fact]
        public void Corpus_UnrestorableItemAndV2Inbox_PassesStructuralValidationWithV2InboxShapes()
        {
            JObject snapshot = LoadCorpus("unrestorable_item_and_v2_inbox.json");
            Assert.True(SaveMigrator.ValidateResolvedSnapshot(snapshot));
            Assert.Equal(0, SaveCorruptionScanner.Scan(snapshot).Total);

            Assert.Equal("已下线测试装备_UNRESTORABLE", (string)snapshot["inventory"]["背包"][0]["name"]);
            var inbox = Assert.IsType<JObject>(snapshot["ext"]["rewardInbox"]);
            Assert.Equal(2, (int)inbox["v"]);
            Assert.Single((JArray)inbox["entries"]);
            Assert.Equal(1, (int)inbox["choiceOffers"]["v"]);
            Assert.Equal(1, (int)snapshot["ext"]["mapStashSources"]["v"]);
        }
    }
}
