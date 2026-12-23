using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    /// <summary>Production source/selector/Host command contract. Platform replies below are labelled protocol fixtures, not FP20 execution.</summary>
    public sealed class ArenaAutomaticPlanTests
    {
        private static string Root()
        {
            for (var dir = new DirectoryInfo(Environment.CurrentDirectory); dir != null; dir = dir.Parent)
                if (File.Exists(Path.Combine(dir.FullName, "data/arena/meta_teams.json"))) return dir.FullName;
            throw new DirectoryNotFoundException();
        }
        private static JObject Meta() => JObject.Parse(File.ReadAllText(Path.Combine(Root(), "data/arena/meta_teams.json")));
        private static JArray Units() => JArray.Parse(File.ReadAllText(Path.Combine(Root(), "data/units/units.json")));
        private static string[] AllKnown() => Units().OfType<JObject>().Select(x => x.Value<string>("spritename")).Distinct(StringComparer.Ordinal).ToArray();
        private static HashSet<string> Known(IEnumerable<string> values) => new HashSet<string>(values, StringComparer.Ordinal);
        private static ArenaAuthorityCard Standard(int count = 4, string role = "monster", int low = 60, int high = 100)
        {
            var card = ArenaAuthorityCard.CreateStandard("arena-test", "standard", 1, 0, low, high, count, count, count, 1, "", false, 1);
            card.StandardRole = role; return card;
        }
        private static ArenaRosterSelection Select(JObject meta, ArenaAuthorityCard card, IEnumerable<string> known, int seed = 520)
        {
            var random = new Random(seed);
            return new ArenaAutomaticRosterPlanner(meta, Units()).Select(card,
                Array.Empty<ArenaAuthorityCatalog.CalibratedRosterDefinition>(), Known(known), (a, b) => random.Next(a, b + 1));
        }
        private static JObject WithTeams(params JObject[] teams)
        {
            JObject meta = Meta(); meta["teams"] = new JArray(teams.Select(x => x.DeepClone())); return meta;
        }

        [Fact]
        public void Eligibility_RealNpcIdentityCannotBeUnlockedBySharedSpriteOrForgedProjectionFlag()
        {
            JObject meta = Meta();
            var teams = ((JArray)meta["teams"]).OfType<JObject>().ToArray();
            JObject protectedTeam = teams.First(t => t.Value<int>("unitCount") >= 2 && t.Value<int>("unitCount") <= 8
                && ((JArray)t["members"]).OfType<JObject>().Any(x => new[] { "兵种218", "兵种219", "兵种220" }.Contains(x.Value<string>("type"))));
            JObject combatTeam = teams.First(t => t.Value<int>("unitCount") >= 2 && t.Value<int>("unitCount") <= 8
                && ((JArray)t["members"]).OfType<JObject>().All(x => new[] { "兵种50", "兵种51", "兵种52", "兵种93" }.Contains(x.Value<string>("type"))));
            JObject source = WithTeams(protectedTeam, combatTeam);
            foreach (JObject member in source["teams"][0]["members"].OfType<JObject>()) member.Remove("npc");
            var result = Select(source, Standard(low: 1, high: 100), AllKnown());
            Assert.Equal("meta-team", result.Source);
            Assert.All(result.Opponents.OfType<JObject>(), x => Assert.StartsWith(combatTeam.Value<string>("id") + "@", x.Value<string>("sourceGroupId"), StringComparison.Ordinal));
            Assert.DoesNotContain(result.Roster.OfType<JObject>(), x => new[] { "兵种218", "兵种219", "兵种220" }.Contains(x.Value<string>("type")));
        }

        [Fact]
        public void Eligibility_MixedAndSyntheticFallbackExcludeProtectedAndNpcHumanMembers()
        {
            var teams = Meta()["teams"].OfType<JObject>().Where(t => t.Value<int>("unitCount") >= 2 && t.Value<int>("unitCount") <= 8).ToArray();
            JObject mixed = teams.First(t => t["members"].OfType<JObject>().Any(Human) && t["members"].OfType<JObject>().Any(x => !Human(x))
                && t["members"].OfType<JObject>().All(x => x.Value<bool?>("npc") != true));
            JObject source = WithTeams(mixed); source["mercenaries"] = new JArray();
            var card = Standard(role: "mixed", low: mixed.Value<int>("levelMin"), high: mixed.Value<int>("levelMax"));
            var result = Select(source, card, AllKnown()); Assert.Equal("meta-team", result.Source);
            ExportSelection("no-merc-meta-team", card, result);
            Assert.Contains(result.Opponents.OfType<JObject>(), x => x.Value<string>("rosterKind") == "humanoid");
            Assert.Contains(result.Opponents.OfType<JObject>(), x => x.Value<string>("rosterKind") == "nonhuman");
            foreach (JObject member in source["teams"][0]["members"].OfType<JObject>().Where(Human)) member["npc"] = true;
            result = Select(source, card, AllKnown()); Assert.True(result == null || result.NeedsNativePreview);
        }
        private static bool Human(JObject x) => x.Value<bool?>("humanoid") == true || (x.Value<string>("spritename") ?? "").Contains("主角", StringComparison.Ordinal);

        [Fact]
        public void Eligibility_UnknownFactionAndExactParametersUseTeamProvenanceWithoutPollutingFactionPools()
        {
            JObject meta = Meta();
            JObject unknown = meta["teams"].OfType<JObject>().First(t => t.Value<string>("faction") == "unknown"
                && t.Value<int>("unitCount") >= 2 && t.Value<int>("unitCount") <= 8 && t["members"].OfType<JObject>().All(x => !Human(x) && x.Value<bool?>("npc") != true));
            JObject source = WithTeams(unknown); string before = source["rosters"].ToString(Formatting.None);
            var card = Standard(low: unknown.Value<int>("levelMin"), high: unknown.Value<int>("levelMax"));
            var result = Select(source, card, AllKnown()); Assert.Equal("meta-team", result.Source);
            Assert.Equal(4 * unknown.Value<int>("unitCount"), result.Roster.Count);
            Assert.Equal(before, source["rosters"].ToString(Formatting.None));
            foreach (JObject member in unknown["members"].OfType<JObject>())
            {
                var entry = result.Roster.OfType<JObject>().First(x => x.Value<string>("type") == member.Value<string>("type"));
                Assert.Equal(member.Value<int>("level"), entry.Value<int>("level"));
                Assert.True(JToken.DeepEquals(member["Parameters"] ?? member["parameters"], entry["Parameters"]));
            }
        }

        [Fact]
        public void SourceTeams_RealZeroCountStageMemberStaysDisabled()
        {
            JObject team = Meta()["teams"].OfType<JObject>().Single(t => t.Value<string>("id") == "副本任务/中秋国庆副本.xml#0.0");
            JObject disabled = team["members"].OfType<JObject>().Single(x => x.Value<int>("count") == 0);
            Assert.Equal("兵种65", disabled.Value<string>("type"));
            var result = Select(WithTeams(team), Standard(low: team.Value<int>("levelMin"), high: team.Value<int>("levelMax")), AllKnown());
            Assert.Equal(4 * team.Value<int>("unitCount"), result.Roster.Count);
            Assert.DoesNotContain(result.Roster.OfType<JObject>(), x => x.Value<string>("type") == disabled.Value<string>("type")
                && JToken.DeepEquals(x["Parameters"], disabled["parameters"]));
        }

        [Fact]
        public void Eligibility_ParameterNpcOverridesCannotEnterAutomaticPlans()
        {
            JObject team = Meta()["teams"].OfType<JObject>().First(t => t.Value<int>("unitCount") == 6
                && t["members"].OfType<JObject>().All(x => !Human(x) && x.Value<bool?>("npc") != true));
            JObject source = WithTeams(team);
            foreach (JObject member in source["teams"][0]["members"].OfType<JObject>())
            { member["parameters"] = new JObject { ["NPC"] = true }; member.Remove("npc"); }
            var result = Select(source, Standard(low: 1), AllKnown());
            Assert.NotEqual("meta-team", result.Source);
            Assert.DoesNotContain(result.Opponents?.OfType<JObject>() ?? Enumerable.Empty<JObject>(), x => x["parameters"]?["NPC"]?.Value<bool>() == true);
        }

        [Fact]
        public void Eligibility_NoMercSyntheticUsesOnlySmallTeamHumanTemplates()
        {
            JObject team = Meta()["teams"].OfType<JObject>().First(t => t.Value<int>("unitCount") >= 2 && t.Value<int>("unitCount") <= 8
                && t["members"].OfType<JObject>().All(x => Human(x) && x.Value<bool?>("npc") != true));
            JObject source = WithTeams(team); source["mercenaries"] = new JArray();
            var card = Standard(role: "mixed", low: team.Value<int>("levelMin"), high: team.Value<int>("levelMax"));
            var result = Select(source, card, AllKnown()); Assert.Equal("synthetic", result.Source);
            ExportSelection("no-merc-synthetic", card, result);
            Assert.Contains(result.Opponents.OfType<JObject>(), x => x.Value<string>("rosterKind") == "humanoid");
            Assert.Contains(result.Opponents.OfType<JObject>(), x => x.Value<string>("rosterKind") == "nonhuman");
            foreach (JObject member in source["teams"][0]["members"].OfType<JObject>()) member["npc"] = true;
            result = Select(source, card, AllKnown()); Assert.True(result == null || result.NeedsNativePreview);
        }

        [Theory]
        [InlineData(3, 12)]
        [InlineData(6, 24)]
        [InlineData(8, 32)]
        public void SourceGroups_PreserveAllEntitiesAndFirstTwelveFormationBoundary(int size, int total)
        {
            JObject team = Meta()["teams"].OfType<JObject>().First(t => t.Value<int>("unitCount") == size
                && t.Value<int>("levelMax") >= 60 && t.Value<int>("levelMin") <= 100
                && t["members"].OfType<JObject>().All(x => !Human(x) && x.Value<bool?>("npc") != true));
            var result = Select(WithTeams(team), Standard(), AllKnown());
            Assert.Equal(total, result.Roster.Count); Assert.Equal(total, result.Opponents.Count);
            Assert.Equal(4, result.Opponents.OfType<JObject>().Select(x => x.Value<string>("sourceGroupId")).Distinct().Count());
            Assert.All(result.Opponents.OfType<JObject>(), x => Assert.Equal(size, x.Value<int>("sourceGroupMemberTotal")));
            ExportSelection("source-groups-" + total, Standard(), result);
        }

        [Fact]
        public void SourceGroups_ThirteenEntitiesAreLegalAndCustomTwelveRemainsSeparate()
        {
            var teams = Meta()["teams"].OfType<JObject>().Where(t => t.Value<int>("levelMax") >= 1 && t.Value<int>("levelMin") <= 100
                && t["members"].OfType<JObject>().All(x => !Human(x) && x.Value<bool?>("npc") != true)).ToArray();
            JObject source = WithTeams(teams.First(t => t.Value<int>("unitCount") == 2), teams.First(t => t.Value<int>("unitCount") == 3),
                teams.Where(t => t.Value<int>("unitCount") == 4).First(), teams.Where(t => t.Value<int>("unitCount") == 4).Skip(1).First());
            var result = new ArenaAutomaticRosterPlanner(source, Units()).Select(Standard(low: 1),
                Array.Empty<ArenaAuthorityCatalog.CalibratedRosterDefinition>(), Known(AllKnown()), (a, b) => a);
            Assert.Equal(13, result.Roster.Count);
            var session = ArenaAuthorityCatalog.Load(Root()).CreateSession(60, AllKnown());
            JArray custom = new JArray(Enumerable.Range(0, 12).Select(_ => new JObject { ["type"] = "兵种3", ["level"] = 1 }));
            Assert.True(session.TrySanitizeRoster(custom, null, true, out var clean, out _)); Assert.Equal(12, clean.Count);
            custom.Add(new JObject { ["type"] = "兵种3", ["level"] = 1 });
            Assert.False(session.TrySanitizeRoster(custom, null, true, out _, out string error)); Assert.Equal("invalid_roster", error);
            Assert.False(session.TrySanitizeRoster(new JArray(new JObject { ["type"] = "兵种3", ["level"] = 1, ["parameters"] = "bad" }), null, true, out _, out error));
            Assert.Equal("invalid_roster_parameters", error);
        }

        [Fact]
        public void Eligibility_DefaultFactionsAndSpecialSpriteCapArePreservedAcrossSeeds()
        {
            var catalog = ArenaAuthorityCatalog.Load(Root());
            for (int seed = 0; seed < 24; seed++)
            {
                var random = new Random(52000 + seed); var session = catalog.CreateSession(60, AllKnown(), (a, b) => random.Next(a, b + 1));
                foreach (var card in session.Cards.Where(x => x.Mode == "fallen"))
                {
                    Assert.True(session.TryCreatePlan(card, 1, out var plan, out string error), error);
                    Assert.Equal(card.OpponentCount, plan.Selection.Roster.Count);
                    Assert.All(plan.Selection.Roster.OfType<JObject>(), x => Assert.Contains(x.Value<string>("type"), card.AllowedTypes));
                    foreach (var group in plan.Selection.Opponents.OfType<JObject>().GroupBy(x => x.Value<string>("spritename")))
                        if (card.MaxPerWaveBySprite.TryGetValue(group.Key, out int cap)) Assert.True(group.Count() <= cap);
                }
            }
            var empty = catalog.CreateSession(60, Array.Empty<string>());
            Assert.DoesNotContain(empty.Cards, x => x.Faction == "军阀");
            Assert.True(empty.TryCreatePlan(empty.Cards.Single(x => x.Id == "fallen-僵尸"), 1, out var zombie, out _));
            Assert.True(zombie.Selection.Roster.Count > 0);
        }

        [Fact]
        public void Eligibility_AmbiguousMercIdsExcludedAndLegacyFemaleProjectionPreservesEquipment()
        {
            JObject meta = Meta(); var merc = meta["mercenaries"].OfType<JObject>().First(x => x.Value<int>("level") >= 10 && x.Value<int>("level") <= 30);
            merc = (JObject)merc.DeepClone(); merc.Remove("gender"); merc.Remove("portrait");
            int level = merc.Value<int>("level");
            meta["mercenaries"] = new JArray(merc, new JObject { ["id"] = 5528, ["level"] = level }, new JObject { ["id"] = 5528, ["level"] = level });
            var result = Select(meta, Standard(role: "mixed", low: level, high: level), AllKnown());
            Assert.Equal("mercenary", result.Source);
            JObject human = result.Opponents.OfType<JObject>().Single(x => x["mercId"] != null);
            Assert.NotEqual("5528", human["mercId"].ToString()); Assert.Equal("女", human.Value<string>("gender"));
            Assert.Equal("主角-女", human.Value<string>("spritename"));
            Assert.True(JToken.DeepEquals(merc["equipment"], human["equipment"]));
            Assert.Equal("女", human["portrait"]["actor"].Value<string>("gender"));
        }

        [Fact]
        public void RealGenerator_ClosedPlansAcrossTenTiersHiddenUnlockSetsAndSeeds()
        {
            var catalog = ArenaAuthorityCatalog.Load(Root());
            string[][] contexts = { Array.Empty<string>(), new[] { "敌人-光头军人僵尸1" },
                AllKnown().Where((_, i) => i % 3 == 0).ToArray(), AllKnown() };
            var fixture = new JObject(); var totals = new JObject(); var rows = new JArray();
            int successes = 0, noCandidates = 0, nativePreviews = 0;
            var stopwatch = System.Diagnostics.Stopwatch.StartNew();
            for (int context = 0; context < contexts.Length; context++)
            for (int seed = 0; seed < 12; seed++)
            {
                int actualSeed = 520000 + context * 100 + seed;
                var sent = new List<JObject>(); var posted = new List<JObject>();
                using var task = Task(sent, posted, catalog, actualSeed);
                var cards = Snapshot(task, sent, posted, contexts[context]);
                Assert.Equal(7, cards.Count(x => x.Value<string>("standardRole") == "merc"));
                Assert.Equal(2, cards.Count(x => x.Value<string>("standardRole") == "monster"));
                Assert.Single(cards, x => x.Value<string>("standardRole") == "mixed");
                foreach (JObject card in cards)
                {
                    int beforePreview = sent.Count;
                    task.HandleWebRequest("preview", Preview(card, 1));
                    bool native = sent.Count > beforePreview;
                    if (native)
                    {
                        Assert.Equal("arenaRollPreview", sent[^1].Value<string>("action"));
                        nativePreviews++;
                        task.HandleFlashResponse(NativeReply(sent[^1], card), _ => { });
                    }
                    JObject projection = posted[^1];
                    bool created = projection.Value<bool>("success");
                    string mode = card.Value<string>("mode");
                    var row = new JObject { ["context"] = new[] { "empty", "sparse", "typical", "full" }[context],
                        ["seed"] = actualSeed, ["cardId"] = card.Value<string>("id").Split(':')[^1], ["mode"] = mode,
                        ["role"] = card.Value<string>("standardRole"), ["success"] = created, ["error"] = projection["error"]?.DeepClone(),
                        ["nativeProtocolFixture"] = native, ["source"] = projection["source"]?.DeepClone() };
                    rows.Add(row);
                    if (!created)
                    {
                        Assert.Equal("hidden", mode); Assert.Equal("no_roster_candidates", projection.Value<string>("error"));
                        Assert.Equal(beforePreview, sent.Count); noCandidates++; continue;
                    }
                    int beforeEnter = sent.Count;
                    task.HandleWebRequest("enter", Enter(card, projection));
                    Assert.Equal(beforeEnter + 1, sent.Count);
                    JObject wire = sent[^1]; Assert.Equal("arenaEnter", wire.Value<string>("action"));
                    Assert.Equal(projection.Value<string>("calibratedRosterId"), wire.Value<string>("calibratedRosterId"));
                    Assert.Equal(projection.Value<int>("generation"), wire.Value<int>("generation"));
                    Assert.Equal(card.Value<long>("deposit"), wire.Value<long>("deposit"));
                    Assert.Equal(card.Value<long>("reward"), wire.Value<long>("reward"));
                    row["enterDispatched"] = true;
                    if (!native) successes++;
                    if (mode == "hidden")
                    {
                        Assert.Single((JArray)projection["opponents"]); Assert.True(projection["opponents"][0].Value<bool>("hidden"));
                        Assert.Null(projection["source"]); Assert.Null(projection["faction"]); Assert.Null(projection["equivalentCount"]);
                        Assert.InRange(((JArray)wire["roster"]).Count, 2, 32);
                    }
                    else if (wire["roster"] is JArray roster)
                    {
                        JArray opponents = (JArray)projection["opponents"];
                        Assert.InRange(roster.Count, 1, projection.Value<string>("source") == "calibrated-roster" ? 12 : 32);
                        Assert.Equal(opponents.Count, roster.Count);
                        row["entities"] = roster.Count;
                        for (int i = 0; i < roster.Count; i++)
                        {
                            JObject entry = (JObject)roster[i], opponent = (JObject)opponents[i];
                            Assert.Equal(entry.Value<int>("level"), opponent.Value<int>("level"));
                            Assert.Equal(entry["type"]?.ToString() ?? entry["mercId"]?.ToString(), opponent["type"]?.ToString() ?? opponent["mercId"]?.ToString());
                            Assert.True(JToken.DeepEquals(entry["Parameters"], opponent["parameters"]));
                        }
                        string source = projection.Value<string>("source");
                        if (!fixture.ContainsKey(source)) fixture[source] = projection.DeepClone();
                        if (source == "meta-team" && roster.Count == 24) fixture["meta-team-24"] = projection.DeepClone();
                        if (source == "mercenary" && roster.Count > card.Value<int>("opponentCount")) fixture["mixed-groups"] = projection.DeepClone();
                        if (source == "calibrated-roster" && roster.Count >= 2) fixture["calibrated-ordered"] = projection.DeepClone();
                    }
                    else Assert.Null(wire["roster"]); // Native merc inventory or native escalation.
                    task.HandleFlashResponse(Success(wire), _ => { }); Assert.True(posted[^1].Value<bool>("success"));
                }
            }
            Assert.True(successes > 100); Assert.True(noCandidates > 0);
            totals["seedBase"] = 520000; totals["sessions"] = 48; totals["automaticSuccesses"] = successes; totals["legalHiddenNoCandidate"] = noCandidates;
            totals["nativePreviewRequests"] = nativePreviews; totals["plansAttempted"] = rows.Count;
            totals["enterDispatches"] = rows.Count(x => x.Value<bool?>("enterDispatched") == true);
            totals["elapsedMs"] = stopwatch.ElapsedMilliseconds; totals["rows"] = rows;
            string evidence = Environment.GetEnvironmentVariable("CFN520_TEST_EVIDENCE_DIR");
            if (!string.IsNullOrEmpty(evidence)) { Directory.CreateDirectory(evidence); File.WriteAllText(Path.Combine(evidence, "host-preview-fixtures.json"), fixture.ToString()); File.WriteAllText(Path.Combine(evidence, "host-matrix.json"), totals.ToString()); }
        }

        [Fact]
        public void Host_RealArena9NonNoahEntitiesReachCanonicalEnterWithoutTruncation()
        {
            var catalog = ArenaAuthorityCatalog.Load(Root());
            foreach (int seed in new[] { 127 })
            {
                var sent = new List<JObject>(); var posted = new List<JObject>(); using var task = Task(sent, posted, catalog, seed);
                var card = Snapshot(task, sent, posted, AllKnown()).Single(x => x.Value<string>("id").EndsWith(":arena-9", StringComparison.Ordinal));
                Assert.Equal("monster", card.Value<string>("standardRole"));
                JObject preview = Ready(task, sent, posted, card, 1);
                var opponents = (JArray)preview["opponents"];
                Assert.NotEmpty(opponents);
                Assert.DoesNotContain(opponents.OfType<JObject>(), unit => NoahTypes().Contains(unit.Value<string>("type")));
                Assert.Equal("meta-team", preview.Value<string>("source"));
                task.HandleWebRequest("enter", Enter(card, preview)); JObject wire = sent[^1];
                Assert.Equal("arenaEnter", wire.Value<string>("action")); Assert.Equal(opponents.Count, ((JArray)wire["roster"]).Count);
                Assert.Equal(4, wire.Value<int>("opponentCount"));
                for (int i = 0; i < opponents.Count; i++)
                {
                    Assert.Equal(preview["opponents"][i].Value<string>("type"), wire["roster"][i].Value<string>("type"));
                    Assert.Equal(preview["opponents"][i].Value<int>("level"), wire["roster"][i].Value<int>("level"));
                    Assert.True(JToken.DeepEquals(preview["opponents"][i]["parameters"], wire["roster"][i]["Parameters"]));
                }
                string evidence = Environment.GetEnvironmentVariable("CFN520_TEST_EVIDENCE_DIR");
                if (!string.IsNullOrEmpty(evidence))
                {
                    Directory.CreateDirectory(evidence);
                    File.WriteAllText(Path.Combine(evidence, "host-preview-24.json"), new JObject { ["seed"] = seed,
                        ["preview"] = preview.DeepClone(), ["enter"] = wire.DeepClone() }.ToString());
                }
                task.HandleFlashResponse(Success(wire), _ => { }); Assert.True(posted[^1].Value<bool>("success"));
                return;
            }
            Assert.Fail("Frozen corpus must exercise an actual non-Noah arena-9 automatic plan.");
        }

        [Fact]
        public void Host_StandardBatchBindsRankTenReservesToTheVisibleBeastGroup()
        {
            // Standard UI requests ten public and two hidden cards. A single card consumes different draws.
            var sent = new List<JObject>();
            var posted = new List<JObject>();
            const int seed = 110;
            using var task = Task(sent, posted, ArenaAuthorityCatalog.Load(Root()), seed);
            var known = AllKnown().Except(new[] { "敌人-拼命之王", "敌人-EXUSIAI指挥官" }, StringComparer.Ordinal);
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = "batch" });
            var snapshot = SnapshotReply(sent[^1], known);
            snapshot["snapshot"]["playerLevel"] = 99;
            task.HandleFlashResponse(snapshot, _ => { });
            var cards = posted[^1]["snapshot"]["arenaAuthority"]["cards"].OfType<JObject>()
                .Where(x => x.Value<string>("mode") is "standard" or "hidden").ToArray();
            Assert.Equal(12, cards.Length);
            var previews = cards.Select((card, i) => Ready(task, sent, posted, card, i + 2)).ToArray();
            var tier = cards[9];
            var preview = previews[9];
            Assert.EndsWith(":arena-10", tier.Value<string>("id"));
            Assert.Equal("meta-team", preview.Value<string>("source"));
            var opponents = (JArray)preview["opponents"];
            Assert.NotEmpty(opponents);
            Assert.DoesNotContain(opponents.OfType<JObject>(), unit => NoahTypes().Contains(unit.Value<string>("type")));
            Assert.DoesNotContain(opponents.OfType<JObject>(), unit => unit.Value<string>("type") == "兵种185");
            Assert.Equal(4, opponents.Select(x => x.Value<string>("sourceGroupId")).Distinct().Count());
            task.HandleWebRequest("enter", Enter(tier, preview));
            var wire = sent[^1];
            Assert.Equal("arenaEnter", wire.Value<string>("action"));
            Assert.Equal(150000, wire.Value<int>("deposit"));
            Assert.Equal(300000, wire.Value<int>("reward"));
            Assert.Equal(opponents.Count, ((JArray)wire["roster"]).Count);
            for (int i = 0; i < opponents.Count; ++i)
            {
                Assert.Equal(opponents[i].Value<string>("type"), wire["roster"][i].Value<string>("type"));
                Assert.Equal(opponents[i].Value<int>("level"), wire["roster"][i].Value<int>("level"));
                Assert.True(JToken.DeepEquals(opponents[i]["parameters"], wire["roster"][i]["Parameters"]));
            }
            var evidence = Environment.GetEnvironmentVariable("CFN520_TEST_EVIDENCE_DIR");
            if (!string.IsNullOrEmpty(evidence))
            {
                Directory.CreateDirectory(evidence);
                File.WriteAllText(Path.Combine(evidence, "host-preview-batch-24.json"),
                    new JObject { ["seed"] = seed, ["preview"] = preview.DeepClone(), ["enter"] = wire.DeepClone() }.ToString());
            }

            // Only the exact terminal failure settles the pending write. Never dispatch the old plan twice.
            task.HandleFlashResponse(new JObject { ["callId"] = wire["callId"].DeepClone(),
                ["success"] = false, ["error"] = "stage_load_failed" }, _ => { });
            Assert.Equal("stage_load_failed", posted[^1].Value<string>("error"));
            int before = sent.Count;
            task.HandleWebRequest("enter", Enter(tier, preview));
            Assert.Equal(before, sent.Count);
            Assert.Equal("stale_arena_plan", posted[^1].Value<string>("error"));
            var refreshed = Ready(task, sent, posted, tier, 14);
            Assert.NotEqual(preview.Value<string>("calibratedRosterId"), refreshed.Value<string>("calibratedRosterId"));
            task.HandleWebRequest("enter", Enter(tier, refreshed));
            Assert.Equal(before + 1, sent.Count);
        }

        [Theory]
        [InlineData(37, "敌人-方舟兽王", false)]
        [InlineData(750, "敌人-EXUSIAI指挥官", true)]
        public void Host_RealRank10NonNoahAndCalibratedPriorityUseNaturalUnlockGate(int seed, string secondLocked, bool requireBeast)
        {
            var catalog = ArenaAuthorityCatalog.Load(Root());
            var sent = new List<JObject>(); var posted = new List<JObject>(); using var task = Task(sent, posted, catalog, seed);
            var card = Snapshot(task, sent, posted, AllKnown().Except(new[] { "敌人-拼命之王", secondLocked }, StringComparer.Ordinal)).Single(x => x.Value<string>("id").EndsWith(":arena-10", StringComparison.Ordinal));
            Assert.Equal("monster", card.Value<string>("standardRole"));
            JObject preview = Ready(task, sent, posted, card, 1);
            var opponents = (JArray)preview["opponents"];
            Assert.NotEmpty(opponents);
            Assert.DoesNotContain(opponents.OfType<JObject>(), unit => NoahTypes().Contains(unit.Value<string>("type")));
            Assert.Equal("meta-team", preview.Value<string>("source"));
            if (requireBeast)
            {
                Assert.DoesNotContain(opponents.OfType<JObject>(), unit => unit.Value<string>("type") == "兵种185");
                Assert.Equal(4, opponents.Select(x => x.Value<string>("sourceGroupId")).Distinct().Count());
            }
            task.HandleWebRequest("enter", Enter(card, preview)); JObject wire = sent[^1];
            Assert.Equal("arenaEnter", wire.Value<string>("action")); Assert.Equal(opponents.Count, ((JArray)wire["roster"]).Count);
            Assert.Equal(4, wire.Value<int>("opponentCount"));
            Assert.Equal(150000, wire.Value<int>("deposit"));
            Assert.Equal(300000, wire.Value<int>("reward"));
            for (int i = 0; i < opponents.Count; i++)
            {
                Assert.Equal(preview["opponents"][i].Value<string>("type"), wire["roster"][i].Value<string>("type"));
                Assert.Equal(preview["opponents"][i].Value<int>("level"), wire["roster"][i].Value<int>("level"));
                Assert.True(JToken.DeepEquals(preview["opponents"][i]["parameters"], wire["roster"][i]["Parameters"]));
            }
            string evidence = Environment.GetEnvironmentVariable("CFN520_TEST_EVIDENCE_DIR");
            if (!string.IsNullOrEmpty(evidence))
            {
                Directory.CreateDirectory(evidence);
                File.WriteAllText(Path.Combine(evidence, requireBeast ? "host-preview-rank10-beast-24.json" : "host-preview-rank10-24.json"), new JObject { ["seed"] = seed, ["knownContext"] = "all except 敌人-拼命之王 / " + secondLocked,
                    ["preview"] = preview.DeepClone(), ["enter"] = wire.DeepClone() }.ToString());
            }
            task.HandleFlashResponse(Success(wire), _ => { }); Assert.True(posted[^1].Value<bool>("success"));
            var calibratedSent = new List<JObject>(); var calibratedPosted = new List<JObject>();
            using var calibratedTask = Task(calibratedSent, calibratedPosted, catalog, seed);
            JObject calibratedCard = Snapshot(calibratedTask, calibratedSent, calibratedPosted, AllKnown())
                .Single(x => x.Value<string>("id").EndsWith(":arena-10", StringComparison.Ordinal));
            JObject calibratedPreview = Ready(calibratedTask, calibratedSent, calibratedPosted, calibratedCard, 1);
            Assert.Equal("calibrated-roster", calibratedPreview.Value<string>("source"));
            calibratedTask.HandleWebRequest("enter", Enter(calibratedCard, calibratedPreview));
            Assert.Equal("arenaEnter", calibratedSent[^1].Value<string>("action"));
            Assert.InRange(((JArray)calibratedSent[^1]["roster"]).Count, 1, 12);
        }

        [Fact]
        public void Host_ExactNativePreviewAndLateGenerationGateProtectReadyPlan()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); using var task = Task(sent, posted);
            var cards = Snapshot(task, sent, posted, Array.Empty<string>());
            JObject card = cards.First(x => x.Value<string>("mode") == "standard" && x.Value<string>("standardRole") == "merc");
            task.HandleWebRequest("preview", Preview(card, 1)); JObject old = sent[^1];
            task.HandleWebRequest("preview", Preview(card, 2)); JObject fresh = sent[^1];
            task.HandleFlashResponse(NativeReply(old, card), _ => { }); Assert.Equal("stale_preview", posted[^1].Value<string>("error"));
            JObject bad = NativeReply(fresh, card); bad["calibratedRosterId"] = "wrong";
            task.HandleFlashResponse(bad, _ => { }); Assert.Equal("invalid_preview", posted[^1].Value<string>("error"));
            int before = sent.Count;
            task.HandleWebRequest("enter", Enter(card, fresh)); Assert.Equal(before, sent.Count); Assert.Equal("stale_arena_plan", posted[^1].Value<string>("error"));
            JObject ready = Ready(task, sent, posted, card, 3);
            task.HandleWebRequest("enter", Enter(card, ready)); JObject wire = sent[^1];
            Assert.Equal(ready.Value<string>("calibratedRosterId"), wire.Value<string>("calibratedRosterId")); Assert.Null(wire["roster"]);
        }

        [Fact]
        public void Host_GeneratorToRealEnterDispatchCanonicalPlanAndForbidAllOverrideFields()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); using var task = Task(sent, posted);
            var cards = Snapshot(task, sent, posted, AllKnown());
            foreach (JObject card in cards)
            {
                JObject preview = Ready(task, sent, posted, card, 1); int before = sent.Count;
                foreach (string field in new[] { "roster", "deposit", "reward", "expr", "pool", "Parameters", "opponentCount" })
                {
                    JObject bad = Enter(card, preview); bad[field] = field == "roster" ? new JArray(new JObject { ["type"] = "兵种999999", ["level"] = 999 }) : new JValue("forged");
                    task.HandleWebRequest("enter", bad); Assert.Equal(before, sent.Count); Assert.Equal("automatic_roster_override", posted[^1].Value<string>("error"));
                }
                task.HandleWebRequest("enter", Enter(card, preview)); Assert.Equal(before + 1, sent.Count);
                JObject wire = sent[^1]; Assert.Equal(card.Value<long>("deposit"), wire.Value<long>("deposit")); Assert.Equal(card.Value<long>("reward"), wire.Value<long>("reward"));
                Assert.Equal(preview.Value<string>("calibratedRosterId"), wire.Value<string>("calibratedRosterId"));
                if (card.Value<string>("mode") == "hidden") { Assert.True(((JArray)wire["roster"]).Count >= 2); Assert.Single((JArray)preview["opponents"]); }
                if (wire["roster"] is JArray roster && card.Value<string>("mode") != "hidden")
                    Assert.Equal(((JArray)preview["opponents"]).Count, roster.Count);
                task.HandleFlashResponse(Success(wire), _ => { }); Assert.True(posted[^1].Value<bool>("success"));
                before = sent.Count; task.HandleWebRequest("enter", Enter(card, preview)); Assert.Equal(before, sent.Count);
                Assert.Equal("stale_arena_plan", posted[^1].Value<string>("error"));
            }
        }

        [Fact]
        public void Host_UnknownEnterSurvivesTimeoutProjectionClearAndMalformedSuccessUntilExactTerminal()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); using var task = Task(sent, posted);
            var card = Snapshot(task, sent, posted, Array.Empty<string>()).First(x => x.Value<string>("mode") == "standard");
            JObject plan = Ready(task, sent, posted, card, 1); JObject request = Enter(card, plan);
            task.HandleWebRequest("enter", request); JObject wire = sent[^1]; int before = sent.Count;
            int postedBeforeDuplicate = posted.Count;
            task.HandleWebRequest("enter", request); Assert.Equal(before, sent.Count); Assert.Equal(postedBeforeDuplicate, posted.Count);
            JObject second = (JObject)request.DeepClone(); second["callId"] = "second-operation";
            task.HandleWebRequest("enter", second); Assert.Equal(before, sent.Count); Assert.Equal("arena_enter_pending", posted[^1].Value<string>("error"));
            task.HandleTimeout(wire.Value<int>("callId"));
            Assert.Equal("arena_enter_unknown", posted[^1].Value<string>("error"));
            task.HandleFlashResponse(new JObject { ["callId"] = wire["callId"].DeepClone(), ["success"] = true }, _ => { });
            Assert.Equal("arena_enter_unknown", posted[^1].Value<string>("error")); Assert.True(posted[^1].Value<bool>("requiresReconcile"));
            task.ClearPending();
            foreach (string cmd in new[] { "snapshot", "preview", "enter" })
            { task.HandleWebRequest(cmd, new JObject { ["callId"] = "blocked" }); Assert.Equal(before, sent.Count); Assert.Equal("arena_enter_unknown", posted[^1].Value<string>("error")); }
            task.HandleFlashResponse(Success(wire), _ => { }); Assert.Equal(request.Value<string>("callId"), posted[^1].Value<string>("callId")); Assert.True(posted[^1].Value<bool>("success"));
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = "fresh" }); Assert.Equal(before + 1, sent.Count);
        }

        [Fact]
        public void Host_LateSnapshotCannotSupersedeLatestSessionAndMissingNativeScopeFailsClosed()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); using var task = Task(sent, posted);
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = "first" }); JObject first = sent[^1];
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = "second" }); JObject second = sent[^1];
            task.HandleFlashResponse(SnapshotReply(second, AllKnown()), _ => { }); Assert.True(posted[^1].Value<bool>("success"));
            JObject latest = posted[^1]; int latestCount = posted.Count;
            task.HandleFlashResponse(SnapshotReply(first, Array.Empty<string>()), _ => { });
            Assert.Equal(latestCount, posted.Count); Assert.Same(latest, posted[^1]);
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = "no-scope" }); JObject reply = SnapshotReply(sent[^1], AllKnown()); ((JObject)reply["snapshot"]).Remove("arenaSessionId");
            task.HandleFlashResponse(reply, _ => { }); Assert.Equal("invalid_authority_snapshot", posted[^1].Value<string>("error"));
        }

        [Fact]
        public void Host_CustomPveRetainsTwelveEntryLimitAndCannotMintDepositOrReward()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); using var task = Task(sent, posted);
            Snapshot(task, sent, posted, Array.Empty<string>());
            var roster = new JArray(Enumerable.Range(0, 12).Select(_ => new JObject { ["type"] = "兵种3", ["level"] = 1 }));
            int before = sent.Count;
            var request = new JObject { ["callId"] = "custom-zero", ["mode"] = "custom_pve", ["roster"] = roster,
                ["expr"] = "forged", ["deposit"] = 999999, ["reward"] = 999999, ["arenaSessionId"] = "forged" };
            task.HandleWebRequest("enter", request); Assert.Equal(before + 1, sent.Count);
            JObject wire = sent[^1]; Assert.Equal("custom_pve", wire.Value<string>("mode"));
            Assert.Equal(0, wire.Value<long>("deposit")); Assert.Equal(0, wire.Value<long>("reward"));
            Assert.Equal("#0@1-1%1", wire.Value<string>("expr")); Assert.Equal("arena.native.test", wire.Value<string>("arenaSessionId"));
            Assert.Equal(12, ((JArray)wire["roster"]).Count); Assert.Null(wire["calibratedRosterId"]);
            task.HandleFlashResponse(Success(wire), _ => { }); Assert.True(posted[^1].Value<bool>("success"));
            roster.Add(new JObject { ["type"] = "兵种3", ["level"] = 1 }); request["roster"] = roster;
            request["callId"] = "custom-over"; before = sent.Count; task.HandleWebRequest("enter", request);
            Assert.Equal(before, sent.Count); Assert.Equal("invalid_roster", posted[^1].Value<string>("error"));
            request["roster"] = new JArray(new JObject { ["kind"] = "merc", ["mercId"] = 230, ["level"] = 1 });
            task.HandleWebRequest("enter", request); Assert.Equal(before, sent.Count); Assert.Equal("invalid_roster", posted[^1].Value<string>("error"));
        }

        [Fact]
        public void Host_ConcurrentDoubleSubmitDispatchesExactlyOnceAndRetainsOriginalReceipt()
        {
            var sent = new List<JObject>(); var posted = new List<JObject>(); using var task = Task(sent, posted);
            JObject card = Snapshot(task, sent, posted, Array.Empty<string>()).First(x => x.Value<string>("mode") == "standard");
            JObject plan = Ready(task, sent, posted, card, 1); JObject request = Enter(card, plan);
            int before = sent.Count;
            System.Threading.Tasks.Parallel.Invoke(
                () => task.HandleWebRequest("enter", (JObject)request.DeepClone()),
                () => task.HandleWebRequest("enter", (JObject)request.DeepClone()));
            Assert.Equal(before + 1, sent.Count); JObject wire = sent[^1];
            task.HandleFlashResponse(Success(wire), _ => { }); Assert.True(posted[^1].Value<bool>("success"));
            int terminalCount = posted.Count; task.HandleTimeout(wire.Value<int>("callId"));
            task.HandleFlashResponse(Success(wire), _ => { }); Assert.Equal(terminalCount, posted.Count);
        }

        [Fact]
        public void Host_DisconnectedDuplicateEnterRetainsOriginalCallbackUntilExactLateTerminal()
        {
            bool clientReady = true;
            var sent = new List<JObject>(); var posted = new List<JObject>(); var random = new Random(520);
            using var task = new ArenaTask(() => clientReady, value => sent.Add(JObject.Parse(value.TrimEnd('\0'))),
                ArenaAuthorityCatalog.Load(Root()), (a, b) => random.Next(a, b + 1));
            task.SetPostToWeb(value => posted.Add(JObject.Parse(value)));
            JObject card = Snapshot(task, sent, posted, Array.Empty<string>()).First(x => x.Value<string>("mode") == "standard");
            JObject request = Enter(card, Ready(task, sent, posted, card, 1));
            task.HandleWebRequest("enter", request); JObject wire = sent[^1];
            int dispatchCount = sent.Count; int responseCount = posted.Count;
            clientReady = false;
            task.HandleWebRequest("enter", (JObject)request.DeepClone());
            Assert.Equal(dispatchCount, sent.Count); Assert.Equal(responseCount, posted.Count);
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = "offline-read" });
            Assert.Equal("arena_enter_pending", posted[^1].Value<string>("error"));
            task.HandleTimeout(wire.Value<int>("callId"));
            Assert.Equal("arena_enter_unknown", posted[^1].Value<string>("error"));
            Assert.True(posted[^1].Value<bool>("requiresReconcile"));
            responseCount = posted.Count;
            task.HandleWebRequest("enter", (JObject)request.DeepClone());
            Assert.Equal(dispatchCount, sent.Count); Assert.Equal(responseCount, posted.Count);
            task.HandleFlashResponse(Success(wire), _ => { });
            Assert.Equal(request.Value<string>("callId"), posted[^1].Value<string>("callId"));
            Assert.True(posted[^1].Value<bool>("success")); Assert.Equal(responseCount + 1, posted.Count);
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = "offline-after-terminal" });
            Assert.Equal("disconnected", posted[^1].Value<string>("error")); Assert.Equal(dispatchCount, sent.Count);
            clientReady = true;
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = "reconnected" });
            Assert.Equal(dispatchCount + 1, sent.Count);
        }

        private static void ExportSelection(string name, ArenaAuthorityCard card, ArenaRosterSelection selection)
        {
            string evidence = Environment.GetEnvironmentVariable("CFN520_TEST_EVIDENCE_DIR");
            if (string.IsNullOrEmpty(evidence)) return;
            Directory.CreateDirectory(evidence);
            var plan = new ArenaFrozenPlan("source-isolation:calibrated:" + name, 1, card, selection);
            File.WriteAllText(Path.Combine(evidence, "host-preview-" + name + ".json"), plan.ToPreview().ToString());
        }

        [Fact]
        public void NoahUnits_AreExcludedFromAutomaticAndCustomArenaRosters()
        {
            var noahTypes = NoahTypes();
            Assert.NotEmpty(noahTypes);
            Assert.Contains("兵种72", noahTypes);

            ArenaAuthoritySession session = ArenaAuthorityCatalog.Load(Root()).CreateSession(
                60, AllKnown(), (minimum, maximum) => maximum, 20);
            foreach (ArenaAuthorityCard card in session.Cards)
            {
                Assert.DoesNotContain(card.Pool?.OfType<JObject>() ?? Enumerable.Empty<JObject>(),
                    unit => noahTypes.Contains(unit.Value<string>("type")));
                if (!session.TryCreatePlan(card, 1, out ArenaFrozenPlan plan, out string error))
                {
                    Assert.Equal("hidden", card.Mode);
                    continue;
                }
                Assert.DoesNotContain(plan.Selection.Opponents?.OfType<JObject>() ?? Enumerable.Empty<JObject>(),
                    unit => noahTypes.Contains(unit.Value<string>("type")));
                Assert.DoesNotContain(plan.Selection.Roster?.OfType<JObject>() ?? Enumerable.Empty<JObject>(),
                    unit => noahTypes.Contains(unit.Value<string>("type")));
            }

            Assert.False(session.TrySanitizeRoster(
                new JArray(new JObject { ["type"] = "兵种72", ["level"] = 9 }),
                null, true, out _, out string noahError));
            Assert.Equal("roster_unit_unavailable", noahError);
            Assert.True(session.TrySanitizeRoster(
                new JArray(new JObject { ["type"] = "兵种3", ["level"] = 9 }),
                null, true, out _, out string allowedError));
            Assert.Null(allowedError);
        }

        private static HashSet<string> NoahTypes()
        {
            return JArray.Parse(File.ReadAllText(Path.Combine(Root(), "data", "units", "units.json")))
                .OfType<JObject>()
                .Where(unit => (unit.Value<string>("key") ?? "").StartsWith("诺亚.", StringComparison.Ordinal)
                    || (unit.Value<string>("key") ?? "").StartsWith("大学.诺亚", StringComparison.Ordinal))
                .Select(unit => "兵种" + unit.Value<int>("id"))
                .ToHashSet(StringComparer.Ordinal);
        }

        private static ArenaTask Task(List<JObject> sent, List<JObject> posted, ArenaAuthorityCatalog catalog = null, int seed = 520)
        {
            var random = new Random(seed); var task = new ArenaTask(() => true, value => sent.Add(JObject.Parse(value.TrimEnd('\0'))), catalog ?? ArenaAuthorityCatalog.Load(Root()), (a, b) => random.Next(a, b + 1));
            task.SetPostToWeb(value => posted.Add(JObject.Parse(value))); return task;
        }
        private static JObject SnapshotReply(JObject wire, IEnumerable<string> known) => new JObject { ["callId"] = wire["callId"].DeepClone(), ["success"] = true,
            ["snapshot"] = new JObject { ["arenaSessionId"] = "arena.native.test", ["money"] = 1000000, ["playerLevel"] = 60, ["knownEnemies"] = new JArray(known), ["bloodWins"] = 20 } };
        private static JObject[] Snapshot(ArenaTask task, List<JObject> sent, List<JObject> posted, IEnumerable<string> known)
        { task.HandleWebRequest("snapshot", new JObject { ["callId"] = "snapshot" }); task.HandleFlashResponse(SnapshotReply(sent[^1], known), _ => { }); return posted[^1]["snapshot"]["arenaAuthority"]["cards"].OfType<JObject>().ToArray(); }
        private static JObject Preview(JObject card, int generation) => new JObject { ["callId"] = "preview-" + generation + "-" + card.Value<string>("id"), ["cardId"] = card["id"].DeepClone(), ["cardIndex"] = card.Value<int?>("previewIndex") ?? 0, ["generation"] = generation };
        private static JObject NativeReply(JObject wire, JObject card) => new JObject { ["callId"] = wire["callId"].DeepClone(), ["success"] = true,
            ["calibratedRosterId"] = wire["calibratedRosterId"].DeepClone(), ["generation"] = wire["generation"].DeepClone(), ["arenaSessionId"] = wire["arenaSessionId"].DeepClone(),
            ["opponents"] = new JArray(Enumerable.Range(0, card.Value<int>("opponentCount")).Select(i => new JObject { ["id"] = 100 + i, ["level"] = card.Value<int>("levelMin"), ["name"] = "native protocol fixture" })) };
        private static JObject Ready(ArenaTask task, List<JObject> sent, List<JObject> posted, JObject card, int generation)
        { int before = sent.Count; task.HandleWebRequest("preview", Preview(card, generation)); if (sent.Count > before) task.HandleFlashResponse(NativeReply(sent[^1], card), _ => { }); Assert.True(posted[^1].Value<bool>("success"), posted[^1].ToString()); return posted[^1]; }
        private static JObject Enter(JObject card, JObject plan) => new JObject { ["callId"] = "enter-" + card.Value<string>("id"), ["cardId"] = card["id"].DeepClone(), ["cardIndex"] = card.Value<int?>("previewIndex") ?? 0,
            ["calibratedRosterId"] = plan["calibratedRosterId"].DeepClone(), ["generation"] = plan["generation"].DeepClone() };
        private static JObject Success(JObject wire)
        { var response = new JObject { ["callId"] = wire["callId"].DeepClone(), ["success"] = true, ["closePanel"] = true }; foreach (string field in new[] { "expr", "deposit", "reward", "arenaSessionId", "calibratedRosterId", "generation" }) if (wire[field] != null) response[field] = wire[field].DeepClone(); return response; }
    }
}
