using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;
using Xunit;

namespace CF7Launcher.Tests.Tasks
{
    public sealed class ArenaAuthorityCatalogTests
    {
        [Fact]
        public void XmlAuthority_MaterializesCanonicalStandardAndHiddenQuotes()
        {
            ArenaAuthoritySession session = ArenaAuthorityCatalog.Load(FindProjectRoot()).CreateSession(28,
                Array.Empty<string>(), (minimum, maximum) => maximum);
            Assert.Equal(16, session.Cards.Count);
            var defaults = session.Cards.Where(x => x.Mode == "fallen" || x.Mode == "escalation").ToArray();
            Assert.Equal(4, defaults.Length);
            Assert.All(defaults, x => Assert.True(x.DefaultUnlocked));
            Assert.Equal(new[] { "esc-僵尸", "esc-堕落城", "fallen-僵尸", "fallen-堕落城" },
                defaults.Select(x => x.Id).OrderBy(x => x, StringComparer.Ordinal).ToArray());
            ArenaAuthorityCard card = session.Cards.Single(x => x.Id == "arena-2");
            Assert.Equal(2, card.OpponentCount); Assert.Equal("#0@5-10%2", card.Expression);
            Assert.Equal(10000, card.Reward); Assert.Equal(5000, card.Deposit);
            ArenaAuthorityCard hidden = session.Cards.Single(x => x.Id == "arena-hidden-1");
            Assert.Equal(3, hidden.OpponentCount); Assert.Equal("#0@30-35%3", hidden.Expression);
            Assert.Equal(135000, hidden.Reward); Assert.Equal(67500, hidden.Deposit);
            Assert.Matches("^[0-9A-F]{64}$", session.SourceDigest);
            JObject snapshot = session.ToSnapshot();
            Assert.Equal(ArenaAuthorityCatalog.SourceDescription, snapshot.Value<string>("source"));
            Assert.Null(snapshot["calibratedRosters"]); // Source members are no longer a browser protocol.
            Assert.Equal(7, session.Cards.Count(x => x.StandardRole == "merc"));
            Assert.Equal(2, session.Cards.Count(x => x.StandardRole == "monster"));
            Assert.Single(session.Cards, x => x.StandardRole == "mixed");
            Assert.Equal(3, snapshot.Value<int>("bloodHiddenUnlockTier"));
            Assert.Equal(new[] { 0, 2, 5, 10, 20 },
                snapshot["bloodTiers"].Select(tier => tier.Value<int>("requiredWins")).ToArray());
            Assert.Equal(new[] { 1, 2, 3, 4, 5 },
                snapshot["bloodTiers"].Select(tier => tier.Value<int>("index")).ToArray());
        }

        [Fact]
        public void CalibratedRoster_IsKnownEnemyFilteredSessionScopedAndHostCanonical()
        {
            string root = CreateActiveCalibratedFixture(out string enemy, out JObject expected);
            try
            {
                var catalog = ArenaAuthorityCatalog.Load(root);
                var empty = catalog.CreateSession(10, Array.Empty<string>(), (a, b) => a);
                Assert.Empty(empty.CalibratedRosters);
                var session = catalog.CreateSession(10, new[] { enemy }, (a, b) => a);
                var card = session.Cards.Single(x => x.Id == "arena-1"); card.StandardRole = "monster";
                Assert.True(session.TryCreatePlan(card, 1, out var plan, out string error)); Assert.Null(error);
                Assert.Equal("calibrated-roster", plan.Selection.Source);
                Assert.Equal("roster-0123456789abcdef", plan.Selection.SourceId);
                Assert.True(JToken.DeepEquals(expected, Assert.Single(plan.Selection.Roster)));
                Assert.StartsWith(session.SessionId + ":calibrated:", plan.Id, StringComparison.Ordinal);
                Assert.True(session.TryResolvePlan(plan.Id, 1, card, out var resolved, out _)); Assert.Same(plan, resolved);
                Assert.False(session.TryResolvePlan(plan.Id, 1, session.Cards.Single(x => x.Id == "arena-2"), out _, out _));
                Assert.False(empty.TryResolvePlan(plan.Id, 1, empty.Cards.Single(x => x.Id == card.Id), out _, out _));
                var wire = plan.ToPreview(); ((JObject)((JArray)wire["opponents"])[0])["level"] = 999;
                Assert.True(JToken.DeepEquals(expected, plan.Selection.Roster[0]));
                Assert.True(session.TryCreatePlan(card, 2, out var newer, out _)); Assert.NotEqual(plan.Id, newer.Id);
                Assert.False(session.TryResolvePlan(plan.Id, 1, card, out _, out string stale)); Assert.Equal("stale_arena_plan", stale);
            }
            finally { Directory.Delete(root, true); }
        }

        [Fact]
        public void CalibratedRoster_RejectsUnknownUnitEvenWithRecomputedCatalogHash()
        {
            string root = CreateActiveCalibratedFixture(out _, out _);
            try
            {
                string path = Path.Combine(root, "data", "arena", "arena_calibrated_rosters.json");
                JObject data = JObject.Parse(File.ReadAllText(path));
                data["rosters"][0]["members"][0]["type"] = "兵种999999";
                data["catalogHash"] = ArenaAuthorityCatalog.ComputeCatalogHash(data); File.WriteAllText(path, data.ToString());
                Assert.Contains("member is invalid", Assert.Throws<InvalidDataException>(() => ArenaAuthorityCatalog.Load(root)).Message, StringComparison.Ordinal);
            }
            finally { Directory.Delete(root, true); }
        }

        [Fact]
        public void Task_RejectsForgedClientEconomyAndBuildsFlashCommandFromFrozenCard()
        {
            var sent = new List<string>(); var posted = new List<JObject>();
            using var task = NewTask(sent, posted);
            EstablishSnapshot(task, sent, "snapshot", Array.Empty<string>());
            JObject authority = (JObject)posted[^1]["snapshot"]["arenaAuthority"];
            JObject card = authority["cards"].OfType<JObject>().Single(x => x.Value<int>("index") == 2);
            JObject preview = ReadyPreview(task, sent, posted, card, 1);
            int before = sent.Count;
            JObject forged = Enter(card, preview, "forged");
            forged["expr"] = "forged"; forged["deposit"] = 0; forged["reward"] = 999999999;
            task.HandleWebRequest("enter", forged);
            Assert.Equal(before, sent.Count); Assert.Equal("automatic_roster_override", posted[^1].Value<string>("error"));
            JObject valid = Enter(card, preview, "valid"); valid["difficulty"] = "冒险";
            task.HandleWebRequest("enter", valid); Assert.Equal(before + 1, sent.Count);
            JObject command = ParseWire(sent[^1]);
            Assert.Equal("arenaEnter", command.Value<string>("action"));
            Assert.Equal(card.Value<string>("expr"), command.Value<string>("expr"));
            Assert.Equal(card.Value<long>("deposit"), command.Value<long>("deposit"));
            Assert.Equal(card.Value<long>("reward"), command.Value<long>("reward"));
            Assert.Equal(authority.Value<string>("sourceDigest"), command.Value<string>("authoritySourceDigest"));
            Assert.Equal("arena.native.test", command.Value<string>("arenaSessionId"));
            Assert.Equal(preview.Value<string>("calibratedRosterId"), command.Value<string>("calibratedRosterId"));
            Assert.Equal("冒险", command.Value<string>("difficulty"));
            Assert.Null(command["roster"]); // Pure merc still uses native inventory/reuse, not commitRoster.
        }

        [Fact]
        public void Task_RejectsUnknownOrStaleCardBeforeFlashDispatch()
        {
            var sent = new List<string>(); var posted = new List<JObject>(); using var task = NewTask(sent, posted);
            task.HandleWebRequest("enter", new JObject { ["callId"] = "before", ["cardId"] = "arena-1" });
            Assert.Empty(sent); Assert.Equal("authority_snapshot_required", posted[^1].Value<string>("error"));
            EstablishSnapshot(task, sent, "first", Array.Empty<string>());
            JObject old = (JObject)posted[^1]["snapshot"]["arenaAuthority"]["cards"][0];
            EstablishSnapshot(task, sent, "second", Array.Empty<string>());
            JObject current = (JObject)posted[^1]["snapshot"]["arenaAuthority"]["cards"][0];
            Assert.NotEqual(old.Value<string>("id"), current.Value<string>("id")); int before = sent.Count;
            foreach (string id in new[] { "invented", old.Value<string>("id") })
            {
                task.HandleWebRequest("preview", new JObject { ["callId"] = "stale", ["cardId"] = id, ["cardIndex"] = 0, ["generation"] = 1 });
                Assert.Equal(before, sent.Count); Assert.Equal("stale_authority", posted[^1].Value<string>("error"));
            }
        }

        [Fact]
        public void Escalation_InjectsCanonicalPoolAndRejectsClientAuthorityFields()
        {
            var sent = new List<string>(); var posted = new List<JObject>(); using var task = NewTask(sent, posted);
            EstablishSnapshot(task, sent, "snapshot", ReadAllKnownEnemies(FindProjectRoot()).Values<string>());
            JObject card = posted[^1]["snapshot"]["arenaAuthority"]["cards"].OfType<JObject>()
                .Single(x => x.Value<string>("mode") == "escalation" && x.Value<string>("faction") == "摇滚公园");
            JObject preview = ReadyPreview(task, sent, posted, card, 1); int before = sent.Count;
            JObject forged = Enter(card, preview, "forged");
            forged["faction"] = "伪造势力"; forged["pool"] = new JArray(new JObject { ["type"] = "兵种999999" });
            forged["baseCount"] = 999; forged["maxWaves"] = 999; forged["deposit"] = 1; forged["reward"] = 1;
            task.HandleWebRequest("enter", forged); Assert.Equal(before, sent.Count);
            Assert.Equal("automatic_roster_override", posted[^1].Value<string>("error"));
            task.HandleWebRequest("enter", Enter(card, preview, "valid")); JObject command = ParseWire(sent[^1]);
            Assert.Equal("escalation", command.Value<string>("mode")); Assert.Equal("摇滚公园", command.Value<string>("faction"));
            Assert.Null(command["allowUnknownUnits"]); Assert.Null(command["roster"]);
            Assert.Equal(card.Value<int>("opponentCount"), command.Value<int>("baseCount"));
            Assert.Equal(card.Value<int>("maxWaves"), command.Value<int>("maxWaves"));
            Assert.Equal(card.Value<long>("deposit"), command.Value<long>("deposit")); Assert.Equal(card.Value<long>("reward"), command.Value<long>("reward"));
            var pool = Assert.IsType<JArray>(command["pool"]); Assert.NotEmpty(pool);
            Assert.DoesNotContain(pool.OfType<JObject>(), x => x.Value<string>("type") == "兵种999999");
        }

        [Fact]
        public void RosterAuthority_RejectsAmbiguousMercenaryAndForgedUnitVariant()
        {
            var session = ArenaAuthorityCatalog.Load(FindProjectRoot()).CreateSession(60,
                ReadAllKnownEnemies(FindProjectRoot()).Values<string>(), (a, b) => b);
            var card = session.Cards.Single(x => x.Id == "arena-8"); card.StandardRole = "mixed";
            for (int generation = 0; generation < 30; generation++)
            {
                Assert.True(session.TryCreatePlan(card, generation, out var plan, out _));
                Assert.DoesNotContain(plan.Selection.Opponents.OfType<JObject>(), x => x["mercId"]?.ToString() == "5528");
            }
            var fallen = session.Cards.Single(x => x.Id == "fallen-黑铁会");
            Assert.True(session.TryCreatePlan(fallen, 1, out var frozen, out _));
            Assert.Equal(fallen.OpponentCount, frozen.Selection.Roster.Count);
            foreach (JArray raw in new[] {
                new JArray(new JObject { ["kind"] = "merc", ["mercId"] = 5528, ["level"] = 31 }),
                new JArray(new JObject { ["type"] = "兵种999999", ["level"] = 50 }),
                new JArray(new JObject { ["type"] = frozen.Selection.Roster[0]["type"].DeepClone(), ["level"] = 50, ["Parameters"] = new JObject { ["forged"] = true } }),
                new JArray(frozen.Selection.Roster.Take(fallen.OpponentCount - 1)) })
            {
                Assert.False(session.TrySanitizeRoster(raw, fallen, false, out _, out string error));
                Assert.Equal("automatic_roster_required", error);
            }
        }

        [Fact]
        public void DefaultUnlockedFactions_AvailableWhenKnownEmptyAndFlaggedForAs2()
        {
            var sent = new List<string>(); var posted = new List<JObject>(); using var task = NewTask(sent, posted);
            EstablishSnapshot(task, sent, "snapshot", Array.Empty<string>());
            var cards = posted[^1]["snapshot"]["arenaAuthority"]["cards"].OfType<JObject>()
                .Where(x => x.Value<string>("mode") == "fallen" || x.Value<string>("mode") == "escalation").ToArray();
            Assert.Equal(4, cards.Length); Assert.All(cards, x => Assert.True(x.Value<bool>("defaultUnlocked")));
            Assert.Equal(new[] { "僵尸", "堕落城" }, cards.Select(x => x.Value<string>("faction")).Distinct().OrderBy(x => x, StringComparer.Ordinal).ToArray());
            foreach (JObject card in cards)
            {
                JObject preview = ReadyPreview(task, sent, posted, card, 1);
                task.HandleWebRequest("enter", Enter(card, preview, "enter-" + card.Value<string>("id")));
                JObject command = ParseWire(sent[^1]); Assert.True(command.Value<bool>("allowUnknownUnits"));
                FinishEnter(task, command);
            }
        }

        [Fact]
        public void SpecialUniqueUnits_ClampCapacityAndRejectDuplicateSpriteInRoster()
        {
            var catalog = ArenaAuthorityCatalog.Load(FindProjectRoot());
            var session = catalog.CreateSession(60, ReadAllKnownEnemies(FindProjectRoot()).Values<string>(), (a, b) => b);
            var wanted = session.Cards.Single(x => x.Id == "fallen-通缉犯"); Assert.Equal(3, wanted.OpponentCount);
            var escalation = session.Cards.Single(x => x.Id == "esc-通缉犯"); Assert.Equal(5, escalation.MaxWaves);
            Assert.All(escalation.Pool.OfType<JObject>(), x => Assert.Equal(1, x.Value<int>("maxPerWave")));
            Assert.True(session.TryCreatePlan(wanted, 1, out var plan, out _));
            Assert.Equal(3, plan.Selection.Roster.Count);
            Assert.All(plan.Selection.Opponents.OfType<JObject>().GroupBy(x => x.Value<string>("spritename")), g => Assert.Single(g));
            Assert.False(session.TrySanitizeRoster(new JArray(plan.Selection.Roster[0].DeepClone(), plan.Selection.Roster[0].DeepClone(), plan.Selection.Roster[2].DeepClone()),
                wanted, false, out _, out string error)); Assert.Equal("automatic_roster_required", error);
            var partial = catalog.CreateSession(60, new[] { "敌人-牛仔boss", "敌人-雪女" }, (a, b) => b);
            Assert.Equal(2, partial.Cards.Single(x => x.Id == wanted.Id).OpponentCount);
            var university = session.Cards.Single(x => x.Id == "fallen-大学"); Assert.Equal(4, university.OpponentCount);
            Assert.True(session.TryCreatePlan(university, 1, out var universityPlan, out _));
            Assert.Equal(4, universityPlan.Selection.Roster.Count);
            foreach (var group in universityPlan.Selection.Opponents.OfType<JObject>().GroupBy(x => x.Value<string>("spritename")))
                if (university.MaxPerWaveBySprite.TryGetValue(group.Key, out int cap)) Assert.True(group.Count() <= cap);
        }

        [Fact]
        public void EnterFormation_ForwardsCleanStandardSlotsAndRejectsMalformedOrNonStandard()
        {
            var sent = new List<string>(); var posted = new List<JObject>(); using var task = NewTask(sent, posted);
            EstablishSnapshot(task, sent, "snapshot", ReadAllKnownEnemies(FindProjectRoot()).Values<string>());
            var cards = posted[^1]["snapshot"]["arenaAuthority"]["cards"].OfType<JObject>().ToArray();
            var card = cards.Single(x => x.Value<string>("mode") == "standard" && x.Value<int>("index") == 10);
            var valid = new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = .36, ["ny"] = .84 }, new JObject { ["oppIndex"] = 1, ["nx"] = .65, ["ny"] = .69 });
            JObject preview = ReadyPreview(task, sent, posted, card, 1);
            var payload = Enter(card, preview, "valid"); payload["formation"] = valid.DeepClone(); task.HandleWebRequest("enter", payload);
            JObject command = ParseWire(sent[^1]); Assert.True(JToken.DeepEquals(valid, command["formation"])); FinishEnter(task, command);
            preview = ReadyPreview(task, sent, posted, card, 2); task.HandleWebRequest("enter", Enter(card, preview, "absent"));
            command = ParseWire(sent[^1]); Assert.Null(command["formation"]); FinishEnter(task, command);
            preview = ReadyPreview(task, sent, posted, card, 3);
            var oversized = new JArray(Enumerable.Range(0, 13).Select(i => new JObject { ["oppIndex"] = i % 12, ["nx"] = .5, ["ny"] = .5 }));
            JToken[] invalid = { new JArray(), new JObject { ["oppIndex"] = 0 }, oversized,
                new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = "0.5", ["ny"] = .5 }),
                new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = .5, ["ny"] = .5, ["extra"] = 1 }),
                new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = 1.5, ["ny"] = .5 }),
                new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = .5, ["ny"] = -.1 }),
                new JArray(new JObject { ["oppIndex"] = .5, ["nx"] = .5, ["ny"] = .5 }),
                new JArray(new JObject { ["oppIndex"] = 12, ["nx"] = .5, ["ny"] = .5 }),
                new JArray(valid[0].DeepClone(), valid[0].DeepClone()) };
            int before = sent.Count;
            foreach (JToken formation in invalid)
            {
                payload = Enter(card, preview, "invalid"); payload["formation"] = formation.DeepClone(); task.HandleWebRequest("enter", payload);
                Assert.Equal(before, sent.Count); Assert.Equal("invalid_formation", posted[^1].Value<string>("error"));
            }
            foreach (string mode in new[] { "hidden", "fallen", "escalation" })
            {
                JObject other = cards.First(x => x.Value<string>("mode") == mode);
                JObject otherPreview = ReadyPreview(task, sent, posted, other, 1);
                payload = Enter(other, otherPreview, "wrongmode"); payload["formation"] = valid.DeepClone(); task.HandleWebRequest("enter", payload);
                Assert.Equal(before, sent.Count); Assert.Equal("invalid_formation", posted[^1].Value<string>("error"));
            }
            task.HandleWebRequest("enter", new JObject { ["callId"] = "custom", ["mode"] = "custom_pve",
                ["roster"] = new JArray(new JObject { ["type"] = "兵种3", ["level"] = 1 }), ["formation"] = valid });
            Assert.Equal(before, sent.Count); Assert.Equal("invalid_formation", posted[^1].Value<string>("error"));
        }

        [Fact]
        public void BloodProgression_GatesCanonicalCardsByCurrentSaveWins()
        {
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(FindProjectRoot());
            int[] thresholds = { 0, 2, 5, 10, 20 };
            int[] expectedCounts = { 2, 4, 8, 10, 12 };
            for (int index = 0; index < thresholds.Length; index++)
            {
                ArenaAuthoritySession session = catalog.CreateSession(
                    28, Array.Empty<string>(), (minimum, maximum) => maximum, thresholds[index]);
                Assert.Equal(expectedCounts[index], session.Cards.Count(card =>
                    (card.Mode == "standard" || card.Mode == "hidden")
                    && session.IsBloodCardUnlocked(card)));
            }

            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = NewTask(sent, posted);
            EstablishSnapshot(task, sent, "arena.snapshot.blood.locked", Array.Empty<string>(), 0);
            JObject authority = (JObject)posted[^1]["snapshot"]["arenaAuthority"];
            JObject lockedCard = authority["cards"].OfType<JObject>()
                .Single(item => item.Value<string>("mode") == "standard" && item.Value<int>("index") == 3);
            int before = sent.Count;
            task.HandleWebRequest("preview", new JObject
            {
                ["callId"] = "arena.preview.blood.locked",
                ["cardId"] = lockedCard.Value<string>("id"),
                ["cardIndex"] = lockedCard.Value<int>("previewIndex"),
                ["generation"] = 1
            });
            Assert.Equal(before, sent.Count);
            Assert.Equal("blood_tier_locked", posted[^1].Value<string>("error"));

            EstablishSnapshot(task, sent, "arena.snapshot.blood.unlocked", Array.Empty<string>(), 2);
            authority = (JObject)posted[^1]["snapshot"]["arenaAuthority"];
            lockedCard = authority["cards"].OfType<JObject>()
                .Single(item => item.Value<string>("mode") == "standard" && item.Value<int>("index") == 3);
            task.HandleWebRequest("preview", new JObject
            {
                ["callId"] = "arena.preview.blood.unlocked",
                ["cardId"] = lockedCard.Value<string>("id"),
                ["cardIndex"] = lockedCard.Value<int>("previewIndex"),
                ["generation"] = 1
            });
            Assert.Equal(before + 2, sent.Count);
        }

        [Fact]
        public void BloodProgression_OnlyHighestUnlockedTierGrantsBloodVictory()
        {
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(FindProjectRoot());
            int[] thresholds = { 0, 2, 5, 10, 20 };
            for (int index = 0; index < thresholds.Length; index++)
            {
                int expectedTier = index + 1;
                ArenaAuthoritySession session = catalog.CreateSession(
                    28, Array.Empty<string>(), (minimum, maximum) => maximum, thresholds[index]);
                Assert.Equal(expectedTier, session.HighestUnlockedBloodTier);
                JObject snapshot = session.ToSnapshot();
                Assert.Equal(expectedTier, snapshot.Value<int>("bloodHighestUnlockedTier"));

                foreach (ArenaAuthorityCard card in session.Cards.Where(c => c.Mode == "standard"))
                {
                    int cardTier = (card.Index + 1) / 2;
                    Assert.Equal(cardTier, card.ProgressTier);
                    bool expectedGrant = cardTier == expectedTier;
                    Assert.Equal(expectedGrant, session.GrantsBloodVictory(card));
                    JObject cardSnapshot = snapshot["cards"].OfType<JObject>()
                        .Single(item => item.Value<string>("id").EndsWith(":" + card.Id, StringComparison.Ordinal));
                    Assert.Equal(cardTier, cardSnapshot.Value<int>("progressTier"));
                    Assert.Equal(expectedGrant, cardSnapshot.Value<bool>("grantsBloodWin"));
                }

                foreach (ArenaAuthorityCard card in session.Cards.Where(c => c.Mode == "fallen" || c.Mode == "escalation"))
                {
                    Assert.False(session.GrantsBloodVictory(card));
                }
            }

            // 5 wins => highest unlocked tier is 3. Low-level player's hidden cards (< tier 3) do not grant blood wins;
            // mid-level player's hidden cards (>= tier 3) do grant blood wins.
            ArenaAuthoritySession lowLevelAtFive = catalog.CreateSession(
                1, Array.Empty<string>(), (minimum, maximum) => maximum, 5);
            Assert.Equal(3, lowLevelAtFive.HighestUnlockedBloodTier);
            Assert.All(lowLevelAtFive.Cards.Where(c => c.Mode == "hidden"), c =>
            {
                Assert.True(lowLevelAtFive.IsBloodCardUnlocked(c));
                Assert.True(c.ProgressTier < 3);
                Assert.False(lowLevelAtFive.GrantsBloodVictory(c));
            });

            ArenaAuthoritySession midLevelAtFive = catalog.CreateSession(
                28, Array.Empty<string>(), (minimum, maximum) => maximum, 5);
            Assert.Equal(3, midLevelAtFive.HighestUnlockedBloodTier);
            Assert.All(midLevelAtFive.Cards.Where(c => c.Mode == "hidden"), c =>
            {
                Assert.True(midLevelAtFive.IsBloodCardUnlocked(c));
                Assert.True(c.ProgressTier >= 3);
                Assert.True(midLevelAtFive.GrantsBloodVictory(c));
            });

            // Wire check: enter carries authoritative bloodEligible and rejects client forgery.
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = NewTask(sent, posted);
            EstablishSnapshot(task, sent, "blood.zero", Array.Empty<string>(), 0);
            var zeroCards = posted[^1]["snapshot"]["arenaAuthority"]["cards"].OfType<JObject>().ToArray();
            foreach (int rank in new[] { 1, 2 })
            {
                JObject card = zeroCards.Single(x => x.Value<string>("mode") == "standard" && x.Value<int>("index") == rank);
                JObject preview = ReadyPreview(task, sent, posted, card, 1);
                task.HandleWebRequest("enter", Enter(card, preview, "zero-enter-" + rank));
                JObject wire = ParseWire(sent[^1]);
                Assert.True(wire.Value<bool>("bloodEligible"));
                FinishEnter(task, wire);
            }

            EstablishSnapshot(task, sent, "blood.two", Array.Empty<string>(), 2);
            var twoCards = posted[^1]["snapshot"]["arenaAuthority"]["cards"].OfType<JObject>().ToArray();
            foreach (int rank in new[] { 1, 2 })
            {
                JObject card = twoCards.Single(x => x.Value<string>("mode") == "standard" && x.Value<int>("index") == rank);
                JObject preview = ReadyPreview(task, sent, posted, card, 1);
                int before = sent.Count;
                JObject forged = Enter(card, preview, "forged-blood-" + rank);
                forged["bloodEligible"] = true;
                task.HandleWebRequest("enter", forged);
                Assert.Equal(before, sent.Count);
                Assert.Equal("automatic_roster_override", posted[^1].Value<string>("error"));

                task.HandleWebRequest("enter", Enter(card, preview, "two-low-" + rank));
                JObject wire = ParseWire(sent[^1]);
                Assert.False(wire.Value<bool>("bloodEligible"));
                FinishEnter(task, wire);
            }
            foreach (int rank in new[] { 3, 4 })
            {
                JObject card = twoCards.Single(x => x.Value<string>("mode") == "standard" && x.Value<int>("index") == rank);
                JObject preview = ReadyPreview(task, sent, posted, card, 1);
                task.HandleWebRequest("enter", Enter(card, preview, "two-high-" + rank));
                JObject wire = ParseWire(sent[^1]);
                Assert.True(wire.Value<bool>("bloodEligible"));
                FinishEnter(task, wire);
            }

            EstablishSnapshot(task, sent, "blood.ten", Array.Empty<string>(), 10);
            var tenCards = posted[^1]["snapshot"]["arenaAuthority"]["cards"].OfType<JObject>().ToArray();
            JObject tenLow = tenCards.Single(x => x.Value<string>("mode") == "standard" && x.Value<int>("index") == 6);
            JObject tenLowPreview = ReadyPreview(task, sent, posted, tenLow, 1);
            task.HandleWebRequest("enter", Enter(tenLow, tenLowPreview, "ten-low-6"));
            JObject tenLowWire = ParseWire(sent[^1]);
            Assert.False(tenLowWire.Value<bool>("bloodEligible"));
            FinishEnter(task, tenLowWire);

            JObject tenHigh = tenCards.Single(x => x.Value<string>("mode") == "standard" && x.Value<int>("index") == 7);
            JObject tenHighPreview = ReadyPreview(task, sent, posted, tenHigh, 1);
            task.HandleWebRequest("enter", Enter(tenHigh, tenHighPreview, "ten-high-7"));
            JObject tenHighWire = ParseWire(sent[^1]);
            Assert.True(tenHighWire.Value<bool>("bloodEligible"));
            FinishEnter(task, tenHighWire);

            JObject fallen = tenCards.First(x => x.Value<string>("mode") == "fallen");
            JObject fallenPreview = ReadyPreview(task, sent, posted, fallen, 1);
            task.HandleWebRequest("enter", Enter(fallen, fallenPreview, "fallen-enter"));
            JObject fallenWire = ParseWire(sent[^1]);
            Assert.False(fallenWire.Value<bool>("bloodEligible"));
            FinishEnter(task, fallenWire);

            JObject escalation = tenCards.First(x => x.Value<string>("mode") == "escalation");
            JObject escPreview = ReadyPreview(task, sent, posted, escalation, 1);
            task.HandleWebRequest("enter", Enter(escalation, escPreview, "esc-enter"));
            JObject escWire = ParseWire(sent[^1]);
            Assert.False(escWire.Value<bool>("bloodEligible"));
            FinishEnter(task, escWire);

            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "custom-pve-blood",
                ["mode"] = "custom_pve",
                ["roster"] = new JArray(new JObject { ["type"] = "兵种3", ["level"] = 1 })
            });
            JObject customWire = ParseWire(sent[^1]);
            Assert.False(customWire.Value<bool>("bloodEligible"));
            FinishEnter(task, customWire);
        }

        private static ArenaTask NewTask(List<string> sent, List<JObject> posted)
        { var task = new ArenaTask(() => true, sent.Add, ArenaAuthorityCatalog.Load(FindProjectRoot())); task.SetPostToWeb(json => posted.Add(JObject.Parse(json))); return task; }
        private static JObject Enter(JObject card, JObject preview, string callId) => new JObject { ["callId"] = callId,
            ["cardId"] = card["id"].DeepClone(), ["cardIndex"] = card.Value<int?>("previewIndex") ?? 0,
            ["calibratedRosterId"] = preview["calibratedRosterId"].DeepClone(), ["generation"] = preview["generation"].DeepClone() };
        private static JObject ReadyPreview(ArenaTask task, List<string> sent, List<JObject> posted, JObject card, int generation)
        {
            int count = sent.Count;
            task.HandleWebRequest("preview", new JObject { ["callId"] = "preview-" + generation + "-" + card.Value<string>("id"),
                ["cardId"] = card["id"].DeepClone(), ["cardIndex"] = card.Value<int?>("previewIndex") ?? 0, ["generation"] = generation });
            if (sent.Count > count)
            {
                JObject wire = ParseWire(sent[^1]);
                task.HandleFlashResponse(new JObject { ["callId"] = wire["callId"].DeepClone(), ["success"] = true,
                    ["calibratedRosterId"] = wire["calibratedRosterId"].DeepClone(),
                    ["generation"] = wire["generation"].DeepClone(), ["arenaSessionId"] = wire["arenaSessionId"].DeepClone(),
                    ["opponents"] = new JArray(Enumerable.Range(0, card.Value<int>("opponentCount")).Select(i => new JObject { ["id"] = 100 + i, ["name"] = "native fixture", ["level"] = card.Value<int>("levelMin") })) }, _ => { });
            }
            Assert.True(posted[^1].Value<bool>("success"), posted[^1].ToString());
            return posted[^1];
        }
        private static void FinishEnter(ArenaTask task, JObject command) => task.HandleFlashResponse(new JObject {
            ["callId"] = command["callId"].DeepClone(), ["success"] = false, ["error"] = "known_test_failure" }, _ => { });
        private static void EstablishSnapshot(
            ArenaTask task,
            List<string> sent,
            string webCallId,
            IEnumerable<string> knownEnemies,
            int bloodWins = 20)
        {
            task.HandleWebRequest("snapshot", new JObject { ["callId"] = webCallId });
            JObject command = ParseWire(sent[^1]);
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "arena_response",
                ["callId"] = command.Value<int>("callId"),
                ["success"] = true,
                ["snapshot"] = new JObject
                {
                    ["arenaSessionId"] = "arena.native.test",
                    ["money"] = 10000000,
                    ["playerLevel"] = 60,
                    ["knownEnemies"] = new JArray(knownEnemies),
                    ["bloodWins"] = bloodWins
                }
            }, _ => { });
        }

        private static JObject ParseWire(string wire)
        {
            return JObject.Parse(wire.TrimEnd('\0'));
        }

        private static JArray ReadAllKnownEnemies(string root)
        {
            JObject teams = JObject.Parse(File.ReadAllText(
                Path.Combine(root, "data", "arena", "meta_teams.json")));
            return new JArray(
                ((JArray)teams["teams"]).OfType<JObject>()
                    .SelectMany(team => ((JArray)team["members"]).OfType<JObject>())
                    .Select(unit => unit.Value<string>("spritename"))
                    .Where(value => !string.IsNullOrWhiteSpace(value))
                    .Distinct(StringComparer.Ordinal));
        }

        private static string CreateActiveCalibratedFixture(
            out string requiredEnemy,
            out JObject expectedRosterEntry)
        {
            string sourceRoot = FindProjectRoot();
            string fixtureRoot = Path.Combine(Path.GetTempPath(), "cf7-arena-calibrated-" + Guid.NewGuid().ToString("N"));
            string arenaRoot = Path.Combine(fixtureRoot, "data", "arena");
            Directory.CreateDirectory(arenaRoot);
            foreach (string name in new[] { "arena_config.xml", "meta_teams.json", "arena_factions.json" })
            {
                File.Copy(
                    Path.Combine(sourceRoot, "data", "arena", name),
                    Path.Combine(arenaRoot, name));
            }
            string unitsRoot = Path.Combine(fixtureRoot, "data", "units");
            Directory.CreateDirectory(unitsRoot);
            File.Copy(
                Path.Combine(sourceRoot, "data", "units", "units.json"),
                Path.Combine(unitsRoot, "units.json"));

            JObject teams = JObject.Parse(File.ReadAllText(Path.Combine(arenaRoot, "meta_teams.json")));
            JObject unit = ((JObject)teams["rosters"]).Properties()
                .SelectMany(property => ((JArray)property.Value["units"]).OfType<JObject>())
                .First(item => item.Value<int>("minLevel") <= 5
                    && item.Value<int>("maxLevel") >= 1
                    && !item.Value<string>("spritename").Contains("主角", StringComparison.Ordinal));
            int level = Math.Max(1, unit.Value<int>("minLevel"));
            requiredEnemy = unit.Value<string>("spritename");
            var member = new JObject
            {
                ["type"] = unit.Value<string>("type"),
                ["level"] = level,
                ["count"] = 1,
                ["name"] = unit.Value<string>("name") ?? unit.Value<string>("type"),
                ["spritename"] = requiredEnemy,
                ["humanoid"] = false
            };
            JToken parameters = unit["Parameters"] ?? unit["parameters"] ?? unit["参数"];
            expectedRosterEntry = new JObject
            {
                ["type"] = unit.Value<string>("type"),
                ["level"] = level
            };
            if (parameters != null && parameters.Type != JTokenType.Null)
            {
                member["parameters"] = parameters.DeepClone();
                expectedRosterEntry["Parameters"] = parameters.DeepClone();
            }

            var catalog = new JObject
            {
                ["schemaVersion"] = 1,
                ["active"] = true,
                ["catalogId"] = "arena-calibrated-rosters-test-v1",
                ["campaignId"] = "test-campaign",
                ["cohortId"] = "test-cohort",
                ["source"] = new JObject(),
                ["model"] = new JObject(),
                ["rosters"] = new JArray(new JObject
                {
                    ["id"] = "roster-0123456789abcdef",
                    ["displayName"] = "标定 fixture",
                    ["equivalentLevel"] = level,
                    ["equivalentLevelMin"] = level,
                    ["equivalentLevelMax"] = level,
                    ["tierId"] = "arena-1",
                    ["assignmentBasis"] = "workbook_source_band",
                    ["sourceBands"] = new JArray("1-5级"),
                    ["sourceCells"] = new JArray("T1"),
                    ["candidateIds"] = new JArray("candidate-test"),
                    ["samples"] = 60,
                    ["sourceCandidateMinSamples"] = 60,
                    ["machineValidation"] = new JObject
                    {
                        ["component"] = 0,
                        ["withinComponentStrength"] = 0.0,
                        ["lower95"] = -0.1,
                        ["upper95"] = 0.1,
                        ["sourceCandidateTimeoutRateMax"] = 0.0,
                        ["sourceCandidateErrorCount"] = 0,
                        ["sideSwapReviewed"] = true
                    },
                    ["members"] = new JArray(member),
                    ["requiredKnownEnemies"] = new JArray(requiredEnemy)
                }),
                ["catalogHash"] = string.Empty
            };
            catalog["catalogHash"] = ArenaAuthorityCatalog.ComputeCatalogHash(catalog);
            File.WriteAllText(Path.Combine(arenaRoot, "arena_calibrated_rosters.json"), catalog.ToString());
            return fixtureRoot;
        }

        private static string FindProjectRoot()
        {
            foreach (string start in new[] { Environment.CurrentDirectory, AppContext.BaseDirectory })
            {
                DirectoryInfo directory = new DirectoryInfo(start);
                while (directory != null)
                {
                    if (File.Exists(Path.Combine(directory.FullName, "data", "arena", "arena_config.xml"))
                            && File.Exists(Path.Combine(directory.FullName, "launcher", "CRAZYFLASHER7MercenaryEmpire.csproj")))
                    {
                        return directory.FullName;
                    }
                    directory = directory.Parent;
                }
            }
            throw new DirectoryNotFoundException("Cannot locate CF7 project root for Arena authority tests.");
        }
    }
}
