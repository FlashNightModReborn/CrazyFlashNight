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
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(FindProjectRoot());
            ArenaAuthoritySession session = catalog.CreateSession(
                28,
                Array.Empty<string>(),
                delegate(int minimum, int maximum) { return maximum; });

            Assert.Equal(16, session.Cards.Count);
            ArenaAuthorityCard[] defaultUnlockedCards = session.Cards
                .Where(card => card.Mode == "fallen" || card.Mode == "escalation")
                .ToArray();
            Assert.Equal(4, defaultUnlockedCards.Length);
            Assert.All(defaultUnlockedCards, card => Assert.True(card.DefaultUnlocked));
            Assert.Equal(
                new[] { "esc-僵尸", "esc-堕落城", "fallen-僵尸", "fallen-堕落城" },
                defaultUnlockedCards.Select(card => card.Id).OrderBy(id => id, StringComparer.Ordinal).ToArray());
            ArenaAuthorityCard publicCard = Assert.Single(session.Cards, card => card.Id == "arena-2");
            Assert.Equal("standard", publicCard.Mode);
            Assert.Equal(2, publicCard.OpponentCount);
            Assert.Equal("#0@5-10%2", publicCard.Expression);
            Assert.Equal(10000, publicCard.Reward);
            Assert.Equal(5000, publicCard.Deposit);

            ArenaAuthorityCard hidden = Assert.Single(session.Cards, card => card.Id == "arena-hidden-1");
            Assert.Equal("hidden", hidden.Mode);
            Assert.Equal(3, hidden.OpponentCount);
            Assert.Equal("#0@30-35%3", hidden.Expression);
            Assert.Equal(135000, hidden.Reward);
            Assert.Equal(67500, hidden.Deposit);
            Assert.Matches("^[0-9A-F]{64}$", session.SourceDigest);
            JObject authority = session.ToSnapshot();
            Assert.Equal(ArenaAuthorityCatalog.SourceDescription, authority.Value<string>("source"));
            Assert.IsType<JArray>(authority["calibratedRosters"]);
        }

        [Fact]
        public void CalibratedRoster_IsKnownEnemyFilteredSessionScopedAndHostCanonical()
        {
            string fixtureRoot = CreateActiveCalibratedFixture(out string requiredEnemy, out JObject expectedRosterEntry);
            try
            {
                ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(fixtureRoot);
                ArenaAuthoritySession unknownSession = catalog.CreateSession(
                    10,
                    Array.Empty<string>(),
                    delegate(int minimum, int maximum) { return minimum; });
                Assert.Empty(unknownSession.CalibratedRosters);
                Assert.Empty(Assert.IsType<JArray>(unknownSession.ToSnapshot()["calibratedRosters"]));

                ArenaAuthoritySession knownSession = catalog.CreateSession(
                    10,
                    new[] { requiredEnemy },
                    delegate(int minimum, int maximum) { return minimum; });
                JObject knownSnapshot = knownSession.ToSnapshot();
                JObject calibrated = Assert.Single(Assert.IsType<JArray>(knownSnapshot["calibratedRosters"]).OfType<JObject>());
                Assert.EndsWith(":calibrated:roster-0123456789abcdef", calibrated.Value<string>("id"), StringComparison.Ordinal);
                Assert.EndsWith(":arena-1", calibrated.Value<string>("cardId"), StringComparison.Ordinal);
                ArenaAuthorityCard arena1 = knownSession.Cards.Single(card => card.Id == "arena-1");
                ArenaAuthorityCard arena2 = knownSession.Cards.Single(card => card.Id == "arena-2");
                Assert.True(knownSession.TryResolveCalibratedRoster(
                    calibrated.Value<string>("id"), arena1, out JArray directRoster, out string directError));
                Assert.Null(directError);
                Assert.True(JToken.DeepEquals(expectedRosterEntry, directRoster[0]));
                Assert.False(knownSession.TryResolveCalibratedRoster(
                    calibrated.Value<string>("id"), arena2, out _, out string wrongTierError));
                Assert.Equal("wrong_calibrated_roster_tier", wrongTierError);

                var sent = new List<string>();
                var posted = new List<JObject>();
                using var task = new ArenaTask(delegate { return true; }, payload => sent.Add(payload), catalog);
                task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
                EstablishSnapshot(task, sent, "arena.snapshot.calibrated", new[] { requiredEnemy });
                JObject authority = (JObject)posted[^1]["snapshot"]["arenaAuthority"];
                JObject card = authority["cards"].OfType<JObject>()
                    .Single(item => item.Value<string>("mode") == "standard" && item.Value<int>("index") == 1);
                JObject scopedRoster = Assert.Single(Assert.IsType<JArray>(authority["calibratedRosters"]).OfType<JObject>());

                int before = sent.Count;
                task.HandleWebRequest("enter", new JObject
                {
                    ["callId"] = "arena.enter.calibrated.forged-id",
                    ["cardId"] = card.Value<string>("id"),
                    ["cardIndex"] = card.Value<int>("previewIndex"),
                    ["calibratedRosterId"] = "forged"
                });
                Assert.Equal(before, sent.Count);
                Assert.Equal("stale_calibrated_roster", posted[^1].Value<string>("error"));

                task.HandleWebRequest("enter", new JObject
                {
                    ["callId"] = "arena.enter.calibrated.forged-roster",
                    ["cardId"] = card.Value<string>("id"),
                    ["cardIndex"] = card.Value<int>("previewIndex"),
                    ["calibratedRosterId"] = scopedRoster.Value<string>("id"),
                    ["roster"] = new JArray(new JObject { ["type"] = "兵种999999", ["level"] = 999 })
                });
                Assert.Equal(before, sent.Count);
                Assert.Equal("invalid_calibrated_roster_payload", posted[^1].Value<string>("error"));

                task.HandleWebRequest("enter", new JObject
                {
                    ["callId"] = "arena.enter.calibrated.valid",
                    ["cardId"] = card.Value<string>("id"),
                    ["cardIndex"] = card.Value<int>("previewIndex"),
                    ["calibratedRosterId"] = scopedRoster.Value<string>("id")
                });
                Assert.Equal(before + 1, sent.Count);
                JObject enter = ParseWire(sent[^1]);
                JArray canonicalRoster = Assert.IsType<JArray>(enter["roster"]);
                Assert.Single(canonicalRoster);
                Assert.True(JToken.DeepEquals(expectedRosterEntry, canonicalRoster[0]));
                Assert.Null(enter["calibratedRosterId"]);
            }
            finally
            {
                Directory.Delete(fixtureRoot, true);
            }
        }

        [Fact]
        public void CalibratedRoster_RejectsUnknownUnitEvenWithRecomputedCatalogHash()
        {
            string fixtureRoot = CreateActiveCalibratedFixture(out _, out _);
            try
            {
                string catalogPath = Path.Combine(fixtureRoot, "data", "arena", "arena_calibrated_rosters.json");
                JObject catalog = JObject.Parse(File.ReadAllText(catalogPath));
                JObject roster = Assert.Single(Assert.IsType<JArray>(catalog["rosters"]).OfType<JObject>());
                JObject member = Assert.Single(Assert.IsType<JArray>(roster["members"]).OfType<JObject>());
                member["type"] = "兵种999999";
                catalog["catalogHash"] = ArenaAuthorityCatalog.ComputeCatalogHash(catalog);
                File.WriteAllText(catalogPath, catalog.ToString());

                InvalidDataException error = Assert.Throws<InvalidDataException>(() => ArenaAuthorityCatalog.Load(fixtureRoot));
                Assert.Contains("member is invalid", error.Message, StringComparison.Ordinal);
            }
            finally
            {
                Directory.Delete(fixtureRoot, true);
            }
        }

        [Fact]
        public void Task_IgnoresForgedClientEconomyAndBuildsFlashCommandFromSnapshotCard()
        {
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(FindProjectRoot());
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ArenaTask(
                delegate { return true; },
                payload => sent.Add(payload),
                catalog);
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("snapshot", new JObject
            {
                ["callId"] = "arena.snapshot.1",
                ["expr"] = "client-must-not-pass"
            });
            JObject snapshotCommand = ParseWire(sent[0]);
            task.HandleFlashResponse(new JObject
            {
                ["task"] = "arena_response",
                ["callId"] = snapshotCommand.Value<int>("callId"),
                ["success"] = true,
                ["snapshot"] = new JObject
                {
                    ["money"] = 1000000,
                    ["playerLevel"] = 28,
                    ["knownEnemies"] = new JArray()
                }
            }, _ => { });

            JObject authority = (JObject)posted[0]["snapshot"]["arenaAuthority"];
            JObject card = authority["cards"].OfType<JObject>()
                .Single(item => item.Value<int>("index") == 2);
            string scopedCardId = card.Value<string>("id");
            Assert.EndsWith(":arena-2", scopedCardId, StringComparison.Ordinal);
            int beforePreview = sent.Count;
            task.HandleWebRequest("preview", new JObject
            {
                ["callId"] = "arena.preview.1",
                ["cardId"] = scopedCardId,
                ["cardIndex"] = card.Value<int>("previewIndex"),
                ["expr"] = "#0@999-999%999",
                ["deposit"] = 1,
                ["reward"] = 999999999
            });
            Assert.Equal(beforePreview + 1, sent.Count);
            JObject preview = ParseWire(sent[^1]);
            Assert.Equal("arenaRollPreview", preview.Value<string>("action"));
            Assert.Equal(card.Value<string>("expr"), preview.Value<string>("expr"));
            Assert.Equal(card.Value<long>("deposit"), preview.Value<long>("deposit"));
            Assert.Equal(card.Value<long>("reward"), preview.Value<long>("reward"));
            Assert.NotEqual("#0@999-999%999", preview.Value<string>("expr"));
            Assert.Equal(authority.Value<string>("sourceDigest"), preview.Value<string>("authoritySourceDigest"));

            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.1",
                ["cardId"] = scopedCardId,
                ["cardIndex"] = card.Value<int>("previewIndex"),
                ["expr"] = "forged",
                ["deposit"] = 0,
                ["reward"] = 0,
                ["difficulty"] = "冒险"
            });
            JObject enter = ParseWire(sent[^1]);
            Assert.Equal("arenaEnter", enter.Value<string>("action"));
            Assert.Equal(card.Value<string>("expr"), enter.Value<string>("expr"));
            Assert.Equal(card.Value<long>("deposit"), enter.Value<long>("deposit"));
            Assert.Equal(card.Value<long>("reward"), enter.Value<long>("reward"));
            Assert.Equal("冒险", enter.Value<string>("difficulty"));
        }

        [Fact]
        public void Task_RejectsUnknownOrStaleCardBeforeFlashDispatch()
        {
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(FindProjectRoot());
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ArenaTask(
                delegate { return true; },
                payload => sent.Add(payload),
                catalog);
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));

            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.before-snapshot",
                ["cardId"] = "arena-1",
                ["cardIndex"] = 0
            });
            Assert.Empty(sent);
            Assert.Equal("authority_snapshot_required", posted[0].Value<string>("error"));

            EstablishSnapshot(task, sent, "arena.snapshot.2", Array.Empty<string>());
            int before = sent.Count;
            task.HandleWebRequest("preview", new JObject
            {
                ["callId"] = "arena.preview.unknown",
                ["cardId"] = "arena-client-invented",
                ["cardIndex"] = 0
            });
            Assert.Equal(before, sent.Count);
            Assert.Equal("stale_authority", posted[^1].Value<string>("error"));

            JObject firstAuthority = (JObject)posted[^2]["snapshot"]["arenaAuthority"];
            JObject firstCard = firstAuthority["cards"].OfType<JObject>()
                .Single(item => item.Value<int>("index") == 1);
            string retiredCardId = firstCard.Value<string>("id");
            EstablishSnapshot(task, sent, "arena.snapshot.reopen", Array.Empty<string>());
            JObject reopenedAuthority = (JObject)posted[^1]["snapshot"]["arenaAuthority"];
            JObject reopenedCard = reopenedAuthority["cards"].OfType<JObject>()
                .Single(item => item.Value<int>("index") == 1);
            Assert.NotEqual(retiredCardId, reopenedCard.Value<string>("id"));

            before = sent.Count;
            task.HandleWebRequest("preview", new JObject
            {
                ["callId"] = "arena.preview.retired-session",
                ["cardId"] = retiredCardId,
                ["cardIndex"] = firstCard.Value<int>("previewIndex")
            });
            Assert.Equal(before, sent.Count);
            Assert.Equal("stale_authority", posted[^1].Value<string>("error"));
        }

        [Fact]
        public void Escalation_InjectsCanonicalPoolAndDropsAllClientAuthorityFields()
        {
            string root = FindProjectRoot();
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(root);
            JArray known = ReadAllKnownEnemies(root);
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ArenaTask(
                delegate { return true; },
                payload => sent.Add(payload),
                catalog);
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            EstablishSnapshot(task, sent, "arena.snapshot.3", known.Values<string>());

            JObject authority = (JObject)posted[^1]["snapshot"]["arenaAuthority"];
            JObject card = authority["cards"].OfType<JObject>()
                .Single(item => item.Value<string>("mode") == "escalation"
                    && item.Value<string>("faction") == "摇滚公园");
            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.escalation",
                ["cardId"] = card.Value<string>("id"),
                ["cardIndex"] = 0,
                ["mode"] = "client-mode",
                ["faction"] = "伪造势力",
                ["baseCount"] = 999,
                ["maxWaves"] = 999,
                ["deposit"] = 1,
                ["reward"] = 1,
                ["pool"] = new JArray(new JObject { ["type"] = "兵种999999" })
            });

            JObject enter = ParseWire(sent[^1]);
            Assert.Equal("escalation", enter.Value<string>("mode"));
            Assert.Equal("摇滚公园", enter.Value<string>("faction"));
            Assert.Null(enter["allowUnknownUnits"]);
            Assert.Equal(card.Value<int>("opponentCount"), enter.Value<int>("baseCount"));
            Assert.Equal(card.Value<int>("maxWaves"), enter.Value<int>("maxWaves"));
            Assert.Equal(card.Value<long>("deposit"), enter.Value<long>("deposit"));
            Assert.Equal(card.Value<long>("reward"), enter.Value<long>("reward"));
            JArray pool = Assert.IsType<JArray>(enter["pool"]);
            Assert.NotEmpty(pool);
            Assert.DoesNotContain(pool.OfType<JObject>(), item => item.Value<string>("type") == "兵种999999");
        }

        [Fact]
        public void RosterAuthority_RejectsAmbiguousMercenaryAndForgedUnitVariant()
        {
            string root = FindProjectRoot();
            ArenaAuthoritySession session = ArenaAuthorityCatalog.Load(root).CreateSession(
                60,
                ReadAllKnownEnemies(root).Values<string>(),
                delegate(int minimum, int maximum) { return maximum; });

            ArenaAuthorityCard standard = session.Cards.Single(card => card.Id == "arena-8");
            Assert.False(session.TrySanitizeRoster(
                new JArray(new JObject
                {
                    ["kind"] = "merc",
                    ["mercId"] = 5528,
                    ["level"] = 31
                }),
                standard,
                false,
                out _,
                out string ambiguousError));
            Assert.Equal("unknown_mercenary", ambiguousError);

            ArenaAuthorityCard fallen = session.Cards.Single(card => card.Id == "fallen-黑铁会");
            JObject poolUnit = fallen.Pool.OfType<JObject>().First(unit =>
                unit.Value<int>("minLevel") <= fallen.LevelMax
                && unit.Value<int>("maxLevel") >= fallen.LevelMin);
            int level = Math.Max(poolUnit.Value<int>("minLevel"), fallen.LevelMin);
            var canonicalRoster = new JArray();
            for (int index = 0; index < fallen.OpponentCount; index++)
            {
                var unit = new JObject
                {
                    ["type"] = poolUnit.Value<string>("type"),
                    ["level"] = level
                };
                if (poolUnit["Parameters"] != null)
                    unit["Parameters"] = poolUnit["Parameters"].DeepClone();
                canonicalRoster.Add(unit);
            }
            Assert.True(session.TrySanitizeRoster(
                canonicalRoster,
                fallen,
                false,
                out JArray sanitized,
                out string validError));
            Assert.Null(validError);
            Assert.Equal(fallen.OpponentCount, sanitized.Count);

            JArray forgedVariant = (JArray)canonicalRoster.DeepClone();
            ((JObject)forgedVariant[0])["Parameters"] = new JObject { ["forged"] = true };
            Assert.False(session.TrySanitizeRoster(
                forgedVariant,
                fallen,
                false,
                out _,
                out string forgedError));
            Assert.Equal("unknown_or_out_of_band_roster_unit", forgedError);

            JArray wrongCount = new JArray(canonicalRoster.Take(fallen.OpponentCount - 1));
            Assert.False(session.TrySanitizeRoster(
                wrongCount,
                fallen,
                false,
                out _,
                out string countError));
            Assert.Equal("invalid_roster_count", countError);
        }

        [Fact]
        public void DefaultUnlockedFactions_AvailableWhenKnownEmptyAndFlaggedForAs2()
        {
            string root = FindProjectRoot();
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(root);
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ArenaTask(
                delegate { return true; },
                payload => sent.Add(payload),
                catalog);
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            EstablishSnapshot(task, sent, "arena.snapshot.defaultUnlocked", Array.Empty<string>());

            JObject authority = (JObject)posted[^1]["snapshot"]["arenaAuthority"];
            JObject[] factionCards = authority["cards"].OfType<JObject>()
                .Where(item => item.Value<string>("mode") == "fallen" || item.Value<string>("mode") == "escalation")
                .ToArray();
            Assert.Equal(4, factionCards.Length);
            Assert.All(factionCards, item => Assert.True(item.Value<bool>("defaultUnlocked")));
            Assert.Equal(
                new[] { "僵尸", "堕落城" },
                factionCards.Select(item => item.Value<string>("faction")).Distinct(StringComparer.Ordinal).OrderBy(f => f, StringComparer.Ordinal).ToArray());

            JObject zombieFallen = factionCards.Single(item => item.Value<string>("mode") == "fallen" && item.Value<string>("faction") == "僵尸");
            ArenaAuthoritySession emptySession = catalog.CreateSession(60, Array.Empty<string>(), delegate(int min, int max) { return max; });
            ArenaAuthorityCard zombieCard = emptySession.Cards.Single(card => card.Id == "fallen-僵尸");
            JObject zombiePoolUnit = zombieCard.Pool.OfType<JObject>().First(unit =>
                unit.Value<int>("minLevel") <= zombieCard.LevelMax
                && unit.Value<int>("maxLevel") >= zombieCard.LevelMin);
            int zombieLevel = Math.Max(zombiePoolUnit.Value<int>("minLevel"), zombieCard.LevelMin);
            var zombieRoster = new JArray();
            for (int i = 0; i < zombieCard.OpponentCount; i++)
            {
                var entry = new JObject { ["type"] = zombiePoolUnit.Value<string>("type"), ["level"] = zombieLevel };
                if (zombiePoolUnit["Parameters"] != null) entry["Parameters"] = zombiePoolUnit["Parameters"].DeepClone();
                zombieRoster.Add(entry);
            }
            Assert.True(emptySession.TrySanitizeRoster(zombieRoster, zombieCard, false, out _, out string zombieErr));
            Assert.Null(zombieErr);

            int before = sent.Count;
            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.defaultUnlocked.fallen",
                ["cardId"] = zombieFallen.Value<string>("id"),
                ["cardIndex"] = 0,
                ["roster"] = zombieRoster
            });
            Assert.Equal(before + 1, sent.Count);
            JObject enterFallen = ParseWire(sent[^1]);
            Assert.True(enterFallen.Value<bool>("allowUnknownUnits"));

            JObject banditEsc = factionCards.Single(item => item.Value<string>("mode") == "escalation" && item.Value<string>("faction") == "堕落城");
            before = sent.Count;
            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.defaultUnlocked.esc",
                ["cardId"] = banditEsc.Value<string>("id"),
                ["cardIndex"] = 0
            });
            Assert.Equal(before + 1, sent.Count);
            JObject enterEsc = ParseWire(sent[^1]);
            Assert.True(enterEsc.Value<bool>("allowUnknownUnits"));
        }

        [Fact]
        public void SpecialUniqueUnits_ClampCapacityAndRejectDuplicateSpriteInRoster()
        {
            string root = FindProjectRoot();
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(root);
            ArenaAuthoritySession fullSession = catalog.CreateSession(
                60,
                ReadAllKnownEnemies(root).Values<string>(),
                delegate(int min, int max) { return max; });

            ArenaAuthorityCard wantedFallen = fullSession.Cards.Single(card => card.Id == "fallen-通缉犯");
            Assert.Equal(3, wantedFallen.OpponentCount);
            ArenaAuthorityCard wantedEsc = fullSession.Cards.Single(card => card.Id == "esc-通缉犯");
            Assert.Equal(5, wantedEsc.MaxWaves);
            Assert.All(wantedEsc.Pool.OfType<JObject>(), item => Assert.Equal(1, item.Value<int>("maxPerWave")));

            var duplicateWanted = new JArray(
                new JObject { ["type"] = "兵种58", ["level"] = 50 },
                new JObject { ["type"] = "兵种58", ["level"] = 50 },
                new JObject { ["type"] = "兵种60", ["level"] = 50 }
            );
            Assert.False(fullSession.TrySanitizeRoster(duplicateWanted, wantedFallen, false, out _, out string dupWantedErr));
            Assert.Equal("exceeds_unit_max_per_wave", dupWantedErr);

            var validWanted = new JArray(
                new JObject { ["type"] = "兵种58", ["level"] = 50 },
                new JObject { ["type"] = "兵种59", ["level"] = 50 },
                new JObject { ["type"] = "兵种60", ["level"] = 50 }
            );
            Assert.True(fullSession.TrySanitizeRoster(validWanted, wantedFallen, false, out _, out string validWantedErr));
            Assert.Null(validWantedErr);

            ArenaAuthoritySession partialWantedSession = catalog.CreateSession(
                60,
                new[] { "敌人-牛仔boss", "敌人-雪女" },
                delegate(int min, int max) { return max; });
            ArenaAuthorityCard partialWanted = partialWantedSession.Cards.Single(card => card.Id == "fallen-通缉犯");
            Assert.Equal(2, partialWanted.OpponentCount);

            ArenaAuthorityCard uniFallen = fullSession.Cards.Single(card => card.Id == "fallen-大学");
            Assert.Equal(4, uniFallen.OpponentCount);
            var duplicateUni = new JArray(
                new JObject { ["type"] = "兵种457", ["level"] = 25 },
                new JObject { ["type"] = "兵种457", ["level"] = 25 },
                new JObject { ["type"] = "兵种367", ["level"] = 25 },
                new JObject { ["type"] = "兵种367", ["level"] = 25 }
            );
            Assert.False(fullSession.TrySanitizeRoster(duplicateUni, uniFallen, false, out _, out string dupUniErr));
            Assert.Equal("exceeds_unit_max_per_wave", dupUniErr);

            var validUni = new JArray(
                new JObject { ["type"] = "兵种457", ["level"] = 25 },
                new JObject { ["type"] = "兵种367", ["level"] = 25 },
                new JObject { ["type"] = "兵种367", ["level"] = 25 },
                new JObject { ["type"] = "兵种367", ["level"] = 25 }
            );
            Assert.True(fullSession.TrySanitizeRoster(validUni, uniFallen, false, out _, out string validUniErr));
            Assert.Null(validUniErr);
        }

        [Fact]
        public void EnterFormation_ForwardsCleanStandardSlotsAndRejectsMalformedOrNonStandard()
        {
            string root = FindProjectRoot();
            ArenaAuthorityCatalog catalog = ArenaAuthorityCatalog.Load(root);
            JArray known = ReadAllKnownEnemies(root);
            var sent = new List<string>();
            var posted = new List<JObject>();
            using var task = new ArenaTask(
                delegate { return true; },
                payload => sent.Add(payload),
                catalog);
            task.SetPostToWeb(json => posted.Add(JObject.Parse(json)));
            EstablishSnapshot(task, sent, "arena.snapshot.formation", known.Values<string>());

            JObject authority = (JObject)posted[^1]["snapshot"]["arenaAuthority"];
            JObject standardCard = authority["cards"].OfType<JObject>()
                .Single(item => item.Value<string>("mode") == "standard" && item.Value<int>("index") == 2);
            string standardCardId = standardCard.Value<string>("id");
            int standardPreviewIndex = standardCard.Value<int>("previewIndex");

            var validFormation = new JArray(
                new JObject { ["oppIndex"] = 0, ["nx"] = 0.36, ["ny"] = 0.84 },
                new JObject { ["oppIndex"] = 1, ["nx"] = 0.65, ["ny"] = 0.69 }
            );
            int before = sent.Count;
            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.formation.valid",
                ["cardId"] = standardCardId,
                ["cardIndex"] = standardPreviewIndex,
                ["formation"] = validFormation.DeepClone()
            });
            Assert.Equal(before + 1, sent.Count);
            JObject validEnter = ParseWire(sent[^1]);
            JArray forwarded = Assert.IsType<JArray>(validEnter["formation"]);
            Assert.Equal(2, forwarded.Count);
            Assert.True(JToken.DeepEquals(validFormation, forwarded));

            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.formation.absent",
                ["cardId"] = standardCardId,
                ["cardIndex"] = standardPreviewIndex
            });
            Assert.Equal(before + 2, sent.Count);
            JObject absentEnter = ParseWire(sent[^1]);
            Assert.Null(absentEnter["formation"]);

            var oversized = new JArray();
            for (int i = 0; i < 13; i++)
            {
                oversized.Add(new JObject { ["oppIndex"] = i % 12, ["nx"] = 0.5, ["ny"] = 0.5 });
            }

            JToken[] invalidFormations =
            {
                new JArray(),
                new JObject { ["oppIndex"] = 0, ["nx"] = 0.5, ["ny"] = 0.5 },
                oversized,
                new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = "0.5", ["ny"] = 0.5 }),
                new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = 0.5, ["ny"] = 0.5, ["extra"] = 1 }),
                new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = 1.5, ["ny"] = 0.5 }),
                new JArray(new JObject { ["oppIndex"] = 0, ["nx"] = 0.5, ["ny"] = -0.1 }),
                new JArray(new JObject { ["oppIndex"] = 0.5, ["nx"] = 0.5, ["ny"] = 0.5 }),
                new JArray(new JObject { ["oppIndex"] = 12, ["nx"] = 0.5, ["ny"] = 0.5 }),
                new JArray(
                    new JObject { ["oppIndex"] = 0, ["nx"] = 0.36, ["ny"] = 0.84 },
                    new JObject { ["oppIndex"] = 0, ["nx"] = 0.65, ["ny"] = 0.69 })
            };

            int sentCountBeforeInvalid = sent.Count;
            for (int idx = 0; idx < invalidFormations.Length; idx++)
            {
                task.HandleWebRequest("enter", new JObject
                {
                    ["callId"] = "arena.enter.formation.bad." + idx,
                    ["cardId"] = standardCardId,
                    ["cardIndex"] = standardPreviewIndex,
                    ["formation"] = invalidFormations[idx]
                });
                Assert.Equal(sentCountBeforeInvalid, sent.Count);
                Assert.Equal("invalid_formation", posted[^1].Value<string>("error"));
            }

            JObject hiddenCard = authority["cards"].OfType<JObject>()
                .Single(item => item.Value<string>("id").EndsWith(":arena-hidden-1", StringComparison.Ordinal));
            JObject fallenCard = authority["cards"].OfType<JObject>()
                .Single(item => item.Value<string>("mode") == "fallen" && item.Value<string>("faction") == "僵尸");
            JObject escalationCard = authority["cards"].OfType<JObject>()
                .Single(item => item.Value<string>("mode") == "escalation" && item.Value<string>("faction") == "摇滚公园");

            ArenaAuthoritySession rosterHelperSession = catalog.CreateSession(
                60,
                known.Values<string>(),
                delegate(int min, int max) { return max; });
            ArenaAuthorityCard fallenMeta = rosterHelperSession.Cards.Single(item => item.Id == "fallen-僵尸");
            JObject zombiePoolUnit = fallenMeta.Pool.OfType<JObject>().First(u =>
                u.Value<int>("minLevel") <= fallenMeta.LevelMax
                && u.Value<int>("maxLevel") >= fallenMeta.LevelMin);
            int zombieLvl = Math.Max(zombiePoolUnit.Value<int>("minLevel"), fallenMeta.LevelMin);
            var fallenRoster = new JArray();
            for (int r = 0; r < fallenMeta.OpponentCount; r++)
            {
                var entry = new JObject { ["type"] = zombiePoolUnit.Value<string>("type"), ["level"] = zombieLvl };
                if (zombiePoolUnit["Parameters"] != null) entry["Parameters"] = zombiePoolUnit["Parameters"].DeepClone();
                fallenRoster.Add(entry);
            }

            JObject teamsJson = JObject.Parse(File.ReadAllText(Path.Combine(root, "data", "arena", "meta_teams.json")));
            JObject uniqueMerc = ((JArray)teamsJson["mercenaries"]).OfType<JObject>()
                .GroupBy(m => Convert.ToString(((JValue)m["id"]).Value), StringComparer.Ordinal)
                .Where(g => g.Count() == 1)
                .Select(g => g.First())
                .First();
            ArenaAuthorityCard hiddenMeta = rosterHelperSession.Cards.Single(item => item.Id == "arena-hidden-1");
            JObject hiddenNonHumanUnit = ((JObject)teamsJson["rosters"]).Properties()
                .SelectMany(p => ((JArray)p.Value["units"]).OfType<JObject>())
                .First(u => u.Value<int>("minLevel") <= hiddenMeta.LevelMax
                    && u.Value<int>("maxLevel") >= hiddenMeta.LevelMin
                    && (u["Parameters"] ?? u["parameters"] ?? u["参数"]) == null);
            int hiddenNonHumanLvl = Math.Max(hiddenMeta.LevelMin, hiddenNonHumanUnit.Value<int>("minLevel"));
            var hiddenRoster = new JArray
            {
                new JObject
                {
                    ["kind"] = "merc",
                    ["mercId"] = Convert.ToString(((JValue)uniqueMerc["id"]).Value),
                    ["level"] = uniqueMerc.Value<int>("level")
                }
            };
            while (hiddenRoster.Count < hiddenMeta.OpponentCount)
            {
                hiddenRoster.Add(new JObject
                {
                    ["type"] = hiddenNonHumanUnit.Value<string>("type"),
                    ["level"] = hiddenNonHumanLvl
                });
            }

            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.formation.hidden",
                ["cardId"] = hiddenCard.Value<string>("id"),
                ["cardIndex"] = hiddenCard.Value<int>("previewIndex"),
                ["roster"] = hiddenRoster.DeepClone(),
                ["formation"] = validFormation.DeepClone()
            });
            Assert.Equal(sentCountBeforeInvalid, sent.Count);
            Assert.Equal("invalid_formation", posted[^1].Value<string>("error"));

            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.formation.fallen",
                ["cardId"] = fallenCard.Value<string>("id"),
                ["cardIndex"] = 0,
                ["roster"] = fallenRoster.DeepClone(),
                ["formation"] = validFormation.DeepClone()
            });
            Assert.Equal(sentCountBeforeInvalid, sent.Count);
            Assert.Equal("invalid_formation", posted[^1].Value<string>("error"));

            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.formation.escalation",
                ["cardId"] = escalationCard.Value<string>("id"),
                ["cardIndex"] = 0,
                ["formation"] = validFormation.DeepClone()
            });
            Assert.Equal(sentCountBeforeInvalid, sent.Count);
            Assert.Equal("invalid_formation", posted[^1].Value<string>("error"));

            task.HandleWebRequest("enter", new JObject
            {
                ["callId"] = "arena.enter.formation.custompve",
                ["mode"] = "custom_pve",
                ["roster"] = new JArray(new JObject { ["type"] = zombiePoolUnit.Value<string>("type"), ["level"] = 1 }),
                ["formation"] = validFormation.DeepClone()
            });
            Assert.Equal(sentCountBeforeInvalid, sent.Count);
            Assert.Equal("invalid_formation", posted[^1].Value<string>("error"));
        }

        private static void EstablishSnapshot(
            ArenaTask task,
            List<string> sent,
            string webCallId,
            IEnumerable<string> knownEnemies)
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
                    ["money"] = 10000000,
                    ["playerLevel"] = 60,
                    ["knownEnemies"] = new JArray(knownEnemies)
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
                ((JObject)teams["rosters"]).Properties()
                    .SelectMany(property => ((JArray)property.Value["units"]).OfType<JObject>())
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
