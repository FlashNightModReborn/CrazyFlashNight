using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks
{
    /// <summary>
    /// Automatic arena selection owns the three distinct source views: authentic stage teams,
    /// faction-pure pools and exact calibrated rosters. The browser never resubmits these decisions.
    /// </summary>
    internal sealed class ArenaAutomaticRosterPlanner
    {
        internal const int MaximumTeamEntries = 8;
        internal const int MaximumAutomaticEntries = 4 * MaximumTeamEntries;
        private readonly List<JObject> _teams;
        private readonly Dictionary<string, List<JObject>> _factions;
        private readonly List<JObject> _mercenaries;
        private readonly HashSet<string> _npcTypes;
        private readonly HashSet<string> _noahTypes;

        internal ArenaAutomaticRosterPlanner(JObject source, JArray units)
        {
            var identities = new Dictionary<string, string>(StringComparer.Ordinal);
            _npcTypes = new HashSet<string>(StringComparer.Ordinal);
            _noahTypes = new HashSet<string>(StringComparer.Ordinal);
            foreach (JObject unit in units.OfType<JObject>())
            {
                string type = "兵种" + unit.Value<int>("id");
                identities.Add(type, unit.Value<string>("spritename"));
                if (unit.Value<bool?>("NPC") == true) _npcTypes.Add(type);
                string key = unit.Value<string>("key") ?? "";
                if (key.StartsWith("诺亚.", StringComparison.Ordinal)
                        || key.StartsWith("大学.诺亚", StringComparison.Ordinal)) _noahTypes.Add(type);
            }
            _teams = (source["teams"] as JArray ?? throw new InvalidDataException("Arena teams are required."))
                .OfType<JObject>().Select(x => (JObject)x.DeepClone()).ToList();
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (JObject team in _teams)
            {
                if (string.IsNullOrEmpty(team.Value<string>("id")) || !ids.Add(team.Value<string>("id"))
                    || team["members"] is not JArray members || members.Count == 0)
                    throw new InvalidDataException("Invalid arena team provenance.");
                int total = 0;
                foreach (JObject member in members.OfType<JObject>())
                {
                    ValidateMember(member, identities);
                    int count = member.Value<int>("count");
                    if (count < 0 || member.Value<int>("level") < 1) throw new InvalidDataException("Invalid arena team member count/level.");
                    total = checked(total + count);
                }
                if (members.Count != members.OfType<JObject>().Count() || total != team.Value<int>("unitCount"))
                    throw new InvalidDataException("Arena team unitCount differs from its provenance.");
                // Zero-count source entries are disabled stage members, not one-member fallbacks.
                team["members"] = new JArray(members.OfType<JObject>().Where(x => x.Value<int>("count") > 0));
            }
            _factions = ((JObject)source["rosters"]).Properties().ToDictionary(
                x => x.Name, x => ((JArray)x.Value["units"]).OfType<JObject>().Select(v => (JObject)v.DeepClone()).ToList(),
                StringComparer.Ordinal);
            foreach (JObject member in _factions.Values.SelectMany(x => x)) ValidateMember(member, identities);
            // An ambiguous ID cannot be selected, even if one of its copies is in the current band.
            _mercenaries = ((JArray)source["mercenaries"]).OfType<JObject>()
                .GroupBy(x => x["id"].ToString(), StringComparer.Ordinal).Where(g => g.Count() == 1)
                .Select(g => (JObject)g.Single().DeepClone()).ToList();
        }

        private static void ValidateMember(JObject member, Dictionary<string, string> identities)
        {
            if (!identities.TryGetValue(member.Value<string>("type") ?? "", out string sprite)
                || sprite != member.Value<string>("spritename"))
                throw new InvalidDataException("Arena source member does not resolve to units.json.");
            JToken parameters = Parameters(member);
            if (parameters != null && parameters.Type != JTokenType.Object)
                throw new InvalidDataException("Arena source member parameters must be an object.");
        }

        internal void AssignRoles(IReadOnlyList<ArenaAuthorityCard> cards, Func<int, int, int> random)
        {
            var standards = cards.Where(x => x.Mode == "standard").ToList();
            foreach (var card in standards) card.StandardRole = "merc";
            var source = _teams.Where(t => t.Value<int>("unitCount") >= 2 && t.Value<int>("unitCount") <= MaximumTeamEntries).ToList();
            var mixed = standards.Where(card => source.Any(t => Overlaps(t, card)
                && ((JArray)t["members"]).OfType<JObject>().Any(Humanoid)
                && ((JArray)t["members"]).OfType<JObject>().Any(x => !Humanoid(x)))).ToList();
            if (mixed.Count == 0) mixed = standards.Skip(1).ToList();
            if (mixed.Count == 0) mixed = standards;
            if (mixed.Count > 0) mixed[random(0, mixed.Count - 1)].StandardRole = "mixed";
            var monsters = standards.Where(card => source.Any(t => Overlaps(t, card)
                && ((JArray)t["members"]).OfType<JObject>().All(x => !Humanoid(x)))).ToList();
            if (monsters.Count == 0) monsters = standards;
            for (int i = 0; i < 2; i++)
            {
                var available = monsters.Where(x => x.StandardRole == "merc").ToList();
                if (available.Count == 0) break;
                available[random(0, available.Count - 1)].StandardRole = "monster";
            }
        }

        internal ArenaRosterSelection Select(ArenaAuthorityCard card,
            IReadOnlyList<ArenaAuthorityCatalog.CalibratedRosterDefinition> calibrated,
            HashSet<string> known, Func<int, int, int> random)
        {
            if (card.Mode == "escalation")
                return new ArenaRosterSelection("monster", card.Faction, "escalation", new JArray(new JObject { ["escalation"] = true }), null);
            if (card.Mode == "fallen")
            {
                List<JObject> pool = Pool(card.Faction, card, known, card.DefaultUnlocked)
                    .Where(x => card.AllowedTypes.Contains(x.Value<string>("type"))).ToList();
                JArray opponents = SampleUnits(pool, card, card.OpponentCount, random);
                return opponents.Count == card.OpponentCount
                    ? Selection("monster", card.Faction, "faction-pool", opponents) : null;
            }
            if (card.Mode == "standard" && card.StandardRole == "merc") return NativeMerc("native-mercenary");
            if (card.Mode == "standard" && card.StandardRole == "monster")
            {
                var exact = calibrated.Where(x => x.TierId == card.Id
                    && x.Members.OfType<JObject>().All(member => EligibleMember(member, known, false))).ToList();
                if (exact.Count > 0)
                {
                    var selected = exact[random(0, exact.Count - 1)];
                    var team = new JObject { ["id"] = selected.Id, ["sourceName"] = selected.DisplayName,
                        ["members"] = selected.Members.DeepClone(), ["unitCount"] = selected.CanonicalRoster.Count };
                    return new ArenaRosterSelection("monster", "标定组合", "calibrated-roster",
                        Expand(team, 1, random, false), (JArray)selected.CanonicalRoster.DeepClone())
                    { SourceId = selected.Id, EquivalentLevel = selected.EquivalentLevel };
                }
            }
            if (card.Mode == "hidden" || card.StandardRole == "mixed")
            {
                ArenaRosterSelection mixed = SelectMixed(card, known, random);
                // Standard empty/sparse unlock sets retain the established merc fallback. Hidden never does.
                return mixed ?? (card.Mode == "standard" ? NativeMerc("native-fallback") : null);
            }
            JArray groups = SelectTeams(card, card.OpponentCount, known, random);
            if (groups != null) return Selection("monster", SummarizeFactions(groups), "meta-team", groups);
            var factionPools = _factions.Keys.Select(f => new { Faction = f, Pool = Pool(f, card, known, false) })
                .Where(x => x.Pool.Count > 0).ToList();
            if (factionPools.Count > 0)
            {
                var chosen = factionPools[random(0, factionPools.Count - 1)];
                JArray opponents = SampleUnits(chosen.Pool, card, card.OpponentCount, random);
                if (opponents.Count == card.OpponentCount) return Selection("monster", chosen.Faction, "unit-pool", opponents);
            }
            return NativeMerc("native-fallback");
        }

        private ArenaRosterSelection SelectMixed(ArenaAuthorityCard card, HashSet<string> known, Func<int, int, int> random)
        {
            if (known.Count == 0) return null;
            int total = Math.Clamp(card.OpponentCount, 2, 4);
            int humanCount = card.Mode == "hidden" ? (total + 1) / 2 : 1;
            int monsterCount = total - humanCount;
            List<JObject> nonHumanPool = _factions.Keys.SelectMany(f => Pool(f, card, known, false))
                .Where(x => !Humanoid(x)).ToList();
            List<JObject> mercs = _mercenaries.Where(x => x.Value<int>("level") >= card.LevelMin
                && x.Value<int>("level") <= card.LevelMax).ToList();
            if (mercs.Count > 0 && nonHumanPool.Count > 0)
            {
                JArray monsters = SelectTeams(card, monsterCount, known, random)
                    ?? SampleUnits(nonHumanPool, card, monsterCount, random);
                JArray humans = SampleMercenaries(mercs, humanCount, random);
                if (humans.Count > 0 && monsters.Count > 0)
                {
                    foreach (JToken monster in monsters) humans.Add(monster);
                    Shuffle(humans, random);
                    return Selection("mixed", "混编", "mercenary", humans);
                }
            }
            List<JObject> teams = EligibleTeams(card, known).Where(t =>
                ((JArray)t["members"]).OfType<JObject>().Any(Humanoid)
                && ((JArray)t["members"]).OfType<JObject>().Any(x => !Humanoid(x))).ToList();
            if (teams.Count > 0)
            {
                JObject team = Pick(teams, x => TeamWeight(x, card, true), random);
                return Selection("mixed", "混编", "meta-team", Expand(team, 1, random, true));
            }
            var templates = _teams.Where(t => t.Value<int>("unitCount") >= 2 && t.Value<int>("unitCount") <= MaximumTeamEntries && Overlaps(t, card)).SelectMany(t => ((JArray)t["members"]).OfType<JObject>())
                .Where(x => Humanoid(x) && EligibleMember(x, known, false)).Select(x =>
                {
                    var unit = (JObject)x.DeepClone();
                    unit["minLevel"] = unit["level"].DeepClone(); unit["maxLevel"] = unit["level"].DeepClone();
                    unit["weight"] = unit["count"].DeepClone(); return unit;
                }).ToList();
            if (templates.Count == 0 || nonHumanPool.Count == 0) return null;
            JArray humanoids = SampleUnits(templates, card, humanCount, random);
            JArray syntheticMonsters = SelectTeams(card, monsterCount, known, random)
                ?? SampleUnits(nonHumanPool, card, monsterCount, random);
            if (humanoids.Count == 0 || syntheticMonsters.Count == 0) return null;
            foreach (JToken monster in syntheticMonsters) humanoids.Add(monster);
            Shuffle(humanoids, random);
            return Selection("mixed", "混编", "synthetic", humanoids);
        }

        private List<JObject> EligibleTeams(ArenaAuthorityCard card, HashSet<string> known)
        {
            if (known.Count == 0) return new List<JObject>();
            return _teams.Where(t => t.Value<int>("unitCount") >= 2 && t.Value<int>("unitCount") <= MaximumTeamEntries
                && Overlaps(t, card) && ((JArray)t["members"]).OfType<JObject>().All(x => EligibleMember(x, known, false))).ToList();
        }

        private JArray SelectTeams(ArenaAuthorityCard card, int count, HashSet<string> known, Func<int, int, int> random)
        {
            List<JObject> candidates = EligibleTeams(card, known)
                .Where(t => ((JArray)t["members"]).OfType<JObject>().All(x => !Humanoid(x))).ToList();
            if (candidates.Count == 0) return null;
            var opponents = new JArray();
            var used = new HashSet<string>(StringComparer.Ordinal);
            for (int group = 0; group < count; group++)
            {
                var available = candidates.Where(x => !used.Contains(x.Value<string>("id"))).ToList();
                if (available.Count == 0) available = candidates;
                JObject team = Pick(available, x => TeamWeight(x, card, false), random);
                used.Add(team.Value<string>("id"));
                foreach (JToken opponent in Expand(team, group + 1, random, true)) opponents.Add(opponent);
            }
            return opponents;
        }

        private List<JObject> Pool(string faction, ArenaAuthorityCard card, HashSet<string> known, bool allowUnknown)
        {
            return _factions.TryGetValue(faction, out var units) ? units.Where(x => EligibleMember(x, known, allowUnknown)
                && x.Value<int>("minLevel") <= card.LevelMax && x.Value<int>("maxLevel") >= card.LevelMin).ToList()
                : new List<JObject>();
        }

        private bool EligibleMember(JObject unit, HashSet<string> known, bool allowUnknown)
        {
            JToken npc = Parameters(unit)?["NPC"];
            bool parameterNpc = npc != null && npc.Type != JTokenType.Null
                && (npc.Type == JTokenType.Boolean ? npc.Value<bool>()
                    : npc.Type == JTokenType.Integer ? npc.Value<long>() != 0
                    : npc.Type == JTokenType.String && new[] { "true", "1" }.Contains(npc.Value<string>()?.ToLowerInvariant()));
            return !parameterNpc && unit.Value<bool?>("npc") != true && !_npcTypes.Contains(unit.Value<string>("type") ?? "")
                && !_noahTypes.Contains(unit.Value<string>("type") ?? "")
                && (allowUnknown || Humanoid(unit) || known.Contains(unit.Value<string>("spritename")));
        }
        private static bool Humanoid(JObject x) => x.Value<bool?>("humanoid") == true
            || (x.Value<string>("spritename") ?? "").Contains("主角", StringComparison.Ordinal);
        private static bool Overlaps(JObject team, ArenaAuthorityCard card) => team.Value<int>("levelMax") >= card.LevelMin
            && team.Value<int>("levelMin") <= card.LevelMax;
        private static JToken Parameters(JObject unit)
        {
            JToken value = unit["Parameters"] ?? unit["parameters"] ?? unit["参数"];
            return value?.Type == JTokenType.Null ? null : value;
        }
        private static double TeamWeight(JObject team, ArenaAuthorityCard card, bool mixed)
        {
            double target = ((card.LevelMin + card.LevelMax) / 2d) * (mixed ? card.OpponentCount : 1);
            double power = team.Value<double?>("powerRating") ?? 0;
            if (power <= 0) power = ((JArray)team["members"]).OfType<JObject>().Sum(x => x.Value<int>("level") * x.Value<int>("count"));
            double closeness = Math.Max(.05, target / (target + Math.Abs(power - target)));
            bool larger = team.Value<int>("unitCount") > (mixed ? card.OpponentCount : 1);
            return closeness * (larger ? (mixed ? 1.2 : 1.15) : 1)
                * (!mixed && team.Value<string>("faction") != "unknown" ? 1.05 : 1);
        }
        private static JObject Pick(List<JObject> choices, Func<JObject, double> weight, Func<int, int, int> random)
        {
            double total = choices.Sum(weight);
            double value = random(0, 16777215) / 16777216d * total;
            foreach (JObject choice in choices) { value -= weight(choice); if (value <= 0) return choice; }
            return choices[^1];
        }
        private static double Weight(JObject value) => Math.Max(1, value.Value<double?>("weight") ?? 1);
        private static void Shuffle(JArray array, Func<int, int, int> random)
        {
            for (int i = array.Count - 1; i > 0; i--)
            {
                int j = random(0, i); JToken left = array[i].DeepClone();
                array[i] = array[j].DeepClone(); array[j] = left;
            }
        }
        private static JArray SampleUnits(List<JObject> source, ArenaAuthorityCard card, int count, Func<int, int, int> random)
        {
            var output = new JArray(); var spriteCounts = new Dictionary<string, int>(StringComparer.Ordinal);
            for (int i = 0; i < count; i++)
            {
                var available = source.Where(x => !x.Value<int?>("maxPerWave").HasValue
                    || !spriteCounts.TryGetValue(x.Value<string>("spritename"), out int used)
                    || used < x.Value<int>("maxPerWave")).ToList();
                if (available.Count == 0) break;
                JObject unit = Pick(available, Weight, random);
                string key = unit.Value<string>("spritename");
                spriteCounts[key] = spriteCounts.TryGetValue(key, out int existing) ? existing + 1 : 1;
                int low = Math.Max(unit.Value<int>("minLevel"), card.LevelMin);
                int high = Math.Max(low, Math.Min(unit.Value<int>("maxLevel"), card.LevelMax));
                output.Add(Opponent(unit, random(low, high)));
            }
            return output;
        }
        private static JArray Expand(JObject team, int group, Func<int, int, int> random, bool shuffle)
        {
            var output = new JArray();
            foreach (JObject member in ((JArray)team["members"]).OfType<JObject>())
                for (int n = 0; n < member.Value<int>("count"); n++)
                {
                    JObject opponent = Opponent(member, member.Value<int>("level"));
                    opponent["sourceGroupId"] = team.Value<string>("id") + "@" + group;
                    opponent["sourceGroupName"] = team.Value<string>("sourceName") ?? "关卡怪物组";
                    opponent["sourceGroupMemberIndex"] = output.Count + 1;
                    opponent["sourceGroupMemberTotal"] = team.Value<int>("unitCount");
                    opponent["sourceFaction"] = team.Value<string>("faction") ?? "标定组合";
                    output.Add(opponent);
                }
            if (shuffle) Shuffle(output, random);
            return output;
        }
        private static JObject Opponent(JObject unit, int level)
        {
            var opponent = new JObject { ["type"] = unit.Value<string>("type"), ["name"] = unit.Value<string>("name"),
                ["spritename"] = unit.Value<string>("spritename"), ["gender"] = unit.Value<string>("gender") ?? "",
                ["level"] = level, ["isMonster"] = true, ["rosterKind"] = Humanoid(unit) ? "humanoid" : "nonhuman" };
            if (Parameters(unit) is JToken parameters) opponent["parameters"] = parameters.DeepClone();
            return opponent;
        }
        private static JArray SampleMercenaries(List<JObject> source, int count, Func<int, int, int> random)
        {
            var available = new List<JObject>(source); var output = new JArray();
            while (available.Count > 0 && output.Count < count)
            {
                JObject merc = Pick(available, Weight, random); available.Remove(merc);
                JObject actor = merc["portrait"]?["actor"] as JObject;
                string gender = actor?.Value<string>("gender") ?? merc.Value<string>("gender");
                gender = gender == "男" || gender == "主角-男" || gender == "1" ? "男" : "女";
                var opponent = (JObject)merc.DeepClone();
                opponent["mercId"] = merc["id"].DeepClone(); opponent["gender"] = gender;
                opponent["spritename"] = gender == "女" ? "主角-女" : "主角-男";
                opponent["rosterKind"] = "humanoid"; opponent["humanoid"] = true;
                opponent["isMonster"] = true; opponent["source"] = "mercenary";
                if (actor == null)
                    opponent["portrait"] = new JObject { ["kind"] = "dressup", ["actor"] = new JObject {
                        ["gender"] = gender, ["face"] = merc.Value<string>("face") ?? (gender == "女" ? "女变装-基本脸型" : "男变装-基本脸型"),
                        ["hair"] = merc.Value<string>("hair") ?? "", ["equipment"] = merc["equipment"]?.DeepClone() ?? new JObject() } };
                opponent["portraitKind"] = "dressup"; opponent["equips"] = new JArray();
                output.Add(opponent);
            }
            return output;
        }
        private static string SummarizeFactions(JArray opponents)
        {
            var factions = opponents.OfType<JObject>().Select(x => x.Value<string>("sourceFaction")).Distinct().ToArray();
            return factions.Length == 1 ? factions[0] : "混合怪物组";
        }
        private static ArenaRosterSelection NativeMerc(string source) => new ArenaRosterSelection("merc", "", source, null, null);
        private static ArenaRosterSelection Selection(string kind, string faction, string source, JArray opponents)
        {
            var roster = new JArray();
            foreach (JObject opponent in opponents.OfType<JObject>())
            {
                JObject entry = opponent["mercId"] != null
                    ? new JObject { ["kind"] = "merc", ["mercId"] = opponent["mercId"].DeepClone(), ["level"] = opponent["level"].DeepClone() }
                    : new JObject { ["type"] = opponent["type"].DeepClone(), ["level"] = opponent["level"].DeepClone() };
                if (opponent["parameters"] != null) entry["Parameters"] = opponent["parameters"].DeepClone();
                roster.Add(entry);
            }
            if (roster.Count == 0 || roster.Count > MaximumAutomaticEntries) throw new InvalidDataException("Arena automatic roster budget exceeded.");
            return new ArenaRosterSelection(kind, faction, source, opponents, roster);
        }
    }

    internal sealed class ArenaRosterSelection
    {
        internal ArenaRosterSelection(string kind, string faction, string source, JArray opponents, JArray roster)
        { Kind = kind; Faction = faction; Source = source; Opponents = opponents; Roster = roster; }
        internal string Kind { get; }
        internal string Faction { get; }
        internal string Source { get; }
        internal string SourceId { get; set; }
        internal int? EquivalentLevel { get; set; }
        internal JArray Opponents { get; set; }
        internal JArray Roster { get; }
        internal bool NeedsNativePreview => Kind == "merc";
    }

    internal sealed class ArenaFrozenPlan
    {
        internal ArenaFrozenPlan(string id, int generation, ArenaAuthorityCard card, ArenaRosterSelection selection)
        { Id = id; Generation = generation; Card = card; Selection = selection; Ready = !selection.NeedsNativePreview; }
        internal string Id { get; }
        internal int Generation { get; }
        internal ArenaAuthorityCard Card { get; }
        internal ArenaRosterSelection Selection { get; }
        internal bool Ready { get; set; }
        internal bool Consumed { get; set; }
        internal JObject ToPreview()
        {
            var output = new JObject { ["success"] = true, ["calibratedRosterId"] = Id,
                ["generation"] = Generation, ["kind"] = Selection.Kind };
            if (Card.Mode == "hidden") { output["opponents"] = new JArray(new JObject { ["hidden"] = true }); return output; }
            output["opponents"] = Selection.Opponents?.DeepClone() ?? new JArray();
            output["faction"] = Selection.Faction; output["source"] = Selection.Source;
            output["equivalentCount"] = Card.OpponentCount;
            if (Selection.EquivalentLevel.HasValue) output["equivalentLevel"] = Selection.EquivalentLevel.Value;
            return output;
        }
    }
}
