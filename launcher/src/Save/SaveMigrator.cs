// CF7:ME save-data migration + validation.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save
{
    /// <summary>
    /// Pure snapshot checks and the one-way conversion of historical Flash saves.
    /// Current JSON commits never merge fields from a SharedObject.
    /// </summary>
    public static class SaveMigrator
    {
        /// <summary>
        /// AMF0 undefined, AMF0 null, and JSON-missing should all be treated
        /// as "absent" by presence checks (matches AS2 `v == undefined`).
        /// </summary>
        public static bool IsAbsent(JToken token)
        {
            return token == null || token.Type == JTokenType.Null;
        }

        /// <summary>
        /// 2.7 -> 3.0 migration: lift mirrored SOL top-level keys into
        /// mydata.tasks / mydata.pets / mydata.shop.
        /// </summary>
        public static void Migrate_2_7_to_3_0(JObject mydata, JObject soData)
        {
            if (mydata == null) return;
            if (IsAbsent(mydata["3"]))
                mydata["3"] = 0;

            if (IsAbsent(mydata["tasks"]))
            {
                JObject tasks = new JObject();
                tasks["tasks_to_do"] = CloneToken(PreferTaskArray(soData["tasks_to_do"], null, new JArray()));
                tasks["tasks_finished"] = CloneToken(PreferTaskObject(soData["tasks_finished"], null, new JObject()));
                tasks["task_chains_progress"] = BuildTaskChainsProgress(
                    soData["task_chains_progress"],
                    null,
                    mydata["3"]);
                mydata["tasks"] = tasks;
            }
            if (IsAbsent(mydata["pets"]))
            {
                mydata["pets"] = BuildPetsBundle(
                    soData["战宠"],
                    soData["宠物领养限制"],
                    null);
            }
            if (IsAbsent(mydata["shop"]))
            {
                mydata["shop"] = BuildShopBundle(
                    soData["商城已购买物品"],
                    soData["商城购物车"],
                    null);
            }
            mydata["version"] = "3.0";
            NormalizeResolvedSnapshot(mydata);
        }

        /// <summary>
        /// Merge mirrored top-level SOL keys into normalized mydata.
        /// Prefer non-empty top-level layers; if top-level is present but empty
        /// while nested mydata still has data, keep nested to avoid data loss.
        /// Tasks also repair legacy mainline from mydata["3"].
        /// </summary>
        public static void MergeTopLevelKeys(JObject mydata, JObject soData)
        {
            if (mydata == null || soData == null) return;

            JObject prevTasks = mydata["tasks"] as JObject;
            JObject mergedTasks = new JObject();
            mergedTasks["tasks_to_do"] = CloneToken(PreferTaskArray(
                soData["tasks_to_do"],
                prevTasks != null ? prevTasks["tasks_to_do"] : null,
                new JArray()));
            mergedTasks["tasks_finished"] = CloneToken(PreferTaskObject(
                soData["tasks_finished"],
                prevTasks != null ? prevTasks["tasks_finished"] : null,
                new JObject()));
            mergedTasks["task_chains_progress"] = BuildTaskChainsProgress(
                soData["task_chains_progress"],
                prevTasks != null ? prevTasks["task_chains_progress"] : null,
                mydata["3"]);
            mydata["tasks"] = mergedTasks;

            mydata["pets"] = BuildPetsBundle(
                soData["战宠"],
                soData["宠物领养限制"],
                mydata["pets"] as JObject);

            mydata["shop"] = BuildShopBundle(
                soData["商城已购买物品"],
                soData["商城购物车"],
                mydata["shop"] as JObject);
            NormalizeResolvedSnapshot(mydata);
        }

        /// <summary>
        /// Repair legacy/edited snapshots in place without fabricating missing
        /// top-level sections. Only fields already present are normalized.
        /// </summary>
        public static void NormalizeResolvedSnapshot(JObject mydata)
        {
            if (mydata == null) return;

            JObject tasks = mydata["tasks"] as JObject;
            if (tasks != null)
            {
                if (!IsAbsent(tasks["tasks_to_do"]))
                    tasks["tasks_to_do"] = NormalizeTaskArray(tasks["tasks_to_do"]);
                if (!IsAbsent(tasks["tasks_finished"]))
                {
                    var finished = tasks["tasks_finished"];
                    var oldCount = finished is JObject obj ? obj["54"]
                        : finished is JArray list && list.Count > 54 ? list[54] : null;
                    // AMF0 stores all numbers as doubles, including legitimate integer counts.
                    // Keep uncertainty when the legacy conversion has coerced a value to a positive integer.
                    if (oldCount != null && TryGetIntegralValue(oldCount, out int normalized) && normalized > 0
                            && oldCount.Type != JTokenType.Integer
                            && (oldCount.Type != JTokenType.Float || oldCount.Value<double>() != normalized))
                    {
                        if (IsAbsent(mydata["ext"])) mydata["ext"] = new JObject();
                        if (mydata["ext"] is JObject ext) ext["stageAdmissionUnknownFinished54"] = true;
                    }
                    tasks["tasks_finished"] = NormalizeTaskFinishedObject(tasks["tasks_finished"]);
                }
                if (!IsAbsent(tasks["task_chains_progress"]))
                    tasks["task_chains_progress"] = NormalizeTaskChainsProgress(tasks["task_chains_progress"], mydata["3"]);
            }

            JObject pets = mydata["pets"] as JObject;
            if (pets != null)
            {
                if (!IsAbsent(pets["宠物信息"]))
                    pets["宠物信息"] = NormalizePetsInfo(pets["宠物信息"]);
            }

            JObject shop = mydata["shop"] as JObject;
            if (shop != null)
            {
                if (!IsAbsent(shop["商城已购买物品"]))
                    shop["商城已购买物品"] = NormalizeListArray(shop["商城已购买物品"]);
                if (!IsAbsent(shop["商城购物车"]))
                    shop["商城购物车"] = NormalizeListArray(shop["商城购物车"]);
            }

            NormalizeKnownEmptyArrays(mydata);
        }

        // These fields are indexed by name at runtime. An old empty ECMA array
        // can represent a dictionary, but we cannot infer keys from a list.
        // Keep the ownership and version rules identical on import and on write.
        internal static IEnumerable<JToken> NamedMaps(JObject data)
        {
            yield return data["others"];
            var other = data["others"] as JObject;
            yield return other?["击杀统计"];
            var stats = other?["击杀统计"] as JObject;
            yield return stats?["byType"];
            yield return stats?["dropPRD"];
            if (data["4"] is JArray { Count: > 0 } group && group[0] is JArray roster)
            {
                foreach (var merc in roster.OfType<JArray>())
                {
                    if (merc.Count <= 19) continue;
                    // Older hybrid records can carry [] here. Their library identity is unknown.
                    yield return merc[19];
                    if (merc[19] is JObject meta && meta["装备托管"] is JObject custody
                        && HasExactVersion(custody, 1, "version"))
                        yield return custody["slots"];
                }
            }
            if (data["ext"] is not JObject ext) yield break;
            yield return ext["stageAdmissionPending"];
            yield return ext["一次性领取"];
            yield return ext["宠物购买次数"];
            yield return ext["成就"];
            if (ext["成就"] is JObject awards && (IsAbsent(awards["v"]) || HasExactVersion(awards, 1)))
            {
                yield return awards["base"];
                yield return awards["cnt"];
                yield return awards["unl"];
                yield return awards["claimed"];
            }
            if (ext["stageHistory"] is JObject stages && HasExactVersion(stages, 1, "version"))
                yield return stages["stages"];
            if (ext["meridians"] is JObject meridians && HasExactVersion(meridians, 1))
                yield return meridians["nodes"];
        }

        internal static void NormalizeKnownEmptyArrays(JObject mydata)
        {
            NormalizeStageSettlementEmptyArrays(mydata);
            NormalizeRewardStashEmptyArrays(mydata);
        }

        private static void NormalizeRewardStashEmptyArrays(JObject mydata)
        {
            var ext = mydata["ext"] as JObject;
            var stash = ext?["rewardInbox"] as JObject;
            if (!HasExactVersion(stash, 2)) return;
            NormalizeKnownEmptyArrayField(stash, "entries");
            if (stash["entries"] is JArray entries)
                foreach (JObject entry in entries.OfType<JObject>())
                    if (entry["item"] is JObject item && item["value"] is JObject equipment)
                        NormalizeKnownEmptyArrayField(equipment, "mods");
            if (stash["lastCommit"] is JObject commit && commit["result"] is JObject result)
                foreach (string field in new[] { "accepted", "blocked", "packages" })
                    NormalizeKnownEmptyArrayField(result, field);
            if (stash["legacy"] is JObject legacy && HasExactVersion(legacy, 1))
                foreach (string field in new[] { "batches", "receipts", "migrations", "supplyKeys" })
                    NormalizeKnownEmptyArrayField(legacy, field);
            if (ext?["mapStashSources"] is JObject sources && HasExactVersion(sources, 1))
                NormalizeKnownEmptyArrayField(sources, "consumed");
        }

        /// <summary>
        /// AMF0 cannot distinguish an empty AS2 Array from an empty Object.
        /// Repair only the array-shaped fields in the known v1 settlement
        /// contract; unknown versions and non-empty objects remain untouched.
        /// </summary>
        private static void NormalizeStageSettlementEmptyArrays(JObject mydata)
        {
            JObject ext = mydata["ext"] as JObject;
            JObject store = ext != null ? ext["stageSettlement"] as JObject : null;
            if (!HasExactVersion(store, 1)) return;

            JObject pending = store["pending"] as JObject;
            if (!HasExactVersion(pending, 1)) return;

            NormalizeKnownEmptyArrayField(pending, "manifest");
            NormalizeKnownEmptyArrayField(pending, "remainingManifest");
            NormalizeKnownEmptyArrayField(pending, "receipts");

            JObject report = pending["report"] as JObject;
            if (!HasExactVersion(report, 1) && !HasExactVersion(report, 2)) return;

            NormalizeKnownEmptyArrayField(report, "kills");
            NormalizeKnownEmptyArrayField(report, "itemFlows");
            if (HasExactVersion(report, 2)) NormalizeKnownEmptyArrayField(report, "allies");
        }

        private static void NormalizeKnownEmptyArrayField(JObject owner, string fieldName)
        {
            JObject emptyObject = owner != null ? owner[fieldName] as JObject : null;
            if (emptyObject != null && !emptyObject.HasValues)
                owner[fieldName] = new JArray();
        }

        private static bool HasExactVersion(JObject value, int expected, string field = "v")
        {
            JToken version = value?[field];
            return version?.Type is JTokenType.Integer or JTokenType.Float && (double)version == expected;
        }

        // RewardInboxService.normalizeFeature accepts a legacy inbox, or a v2
        // stash with an empty, inactive compatibility lane. Do not downgrade
        // unknown versions or silently discard unclaimed v1 batches.
        private static bool SupportedInbox(JToken token)
        {
            if (IsAbsent(token)) return true;
            if (token is not JObject inbox) return false;
            bool stash = HasExactVersion(inbox, 2);
            static bool Whole(JToken n) => SettingsCanonical.Integer(n, 0, SettingsCanonical.MaxSafeInteger, true, out _);
            static bool List(JToken rows) => rows is JArray or JObject { Count: 0 };
            if (stash)
            {
                if (inbox["storeId"] is not JValue { Value: string { Length: > 0 } }
                    || !Whole(inbox["commitRevision"]) || !Whole(inbox["sequence"]) || !List(inbox["entries"]))
                    return false;
                if (inbox["choiceOffers"] != null
                    && (inbox["choiceOffers"] is not JObject offers || !HasExactVersion(offers, 1)
                        || !Whole(offers["sequence"]) || !List(offers["offers"]))) return false;
                inbox = inbox["legacy"] as JObject;
                if (!HasExactVersion(inbox, 1) || !IsAbsent(inbox["activeClaimRoot"])
                    || inbox["batches"] is JArray { Count: > 0 }) return false;
            }
            else if (!SavedInteger(inbox["v"], 1, 1)) return false;
            return new[] { "batches", "receipts", "migrations", "supplyKeys" }
                .All(key => IsAbsent(inbox[key]) || List(inbox[key]));
        }

        // SaveSnapshotSchema.savedGrowthNumber: AMF0 numbers are doubles. Legacy
        // numeric strings are accepted, but bool, blanks and grouped digits are not.
        // Worth can exceed the safe-integer bound after multiplication by base worth.
        private static bool SavedInteger(JToken value, int minimum, double maximum = 9007199254740991d)
        {
            double n;
            if (value?.Type == JTokenType.String)
            {
                string text = (string)value;
                if (text.Contains('\0') || !double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out n))
                    return false;
            }
            else if (value?.Type is JTokenType.Integer or JTokenType.Float) n = (double)value;
            else return false;
            return double.IsFinite(n) && n >= minimum && n <= maximum && n == Math.Truncate(n);
        }

        /// <summary>Validate a normalized 3.0 snapshot without mutating its data.</summary>
        public static bool ValidateResolvedSnapshot(JObject mydata)
        {
            if (mydata == null) return false;

            // version / lastSaved
            if (mydata["version"] is not JValue { Value: "3.0" }) return false;
            if (IsAbsent(mydata["lastSaved"]) || mydata["lastSaved"] is JContainer) return false;
            if (!IsAbsent(mydata["ext"]) && mydata["ext"] is not JObject) return false;
            if (NamedMaps(mydata).Any(value => !IsAbsent(value) && value is not JObject)) return false;
            // SaveManager rejects newer drug schemas before loading either
            // the role or the rest of its inventory. Preserve the source as-is.
            var drugVersion = ((mydata["ext"] as JObject)?["drugLoadout"] as JObject)?["version"];
            if (!IsAbsent(drugVersion) && !SavedInteger(drugVersion, 0, 3)) return false;
            if (!SupportedInbox((mydata["ext"] as JObject)?["rewardInbox"])) return false;

            // mydata[0..7] character arrays
            JArray a0 = mydata["0"] as JArray;
            if (a0 == null || a0.Count < 14) return false;
            if (a0[0] is not JValue name || string.IsNullOrEmpty(name.ToString())) return false;
            if (!SavedInteger(a0[2], 0) || !SavedInteger(a0[9], 0)
                || !SavedInteger(a0[3], 1) || !SavedInteger(a0[4], 0)
                || !SavedInteger(a0[6], 0) || !SavedInteger(a0[8], 0, double.MaxValue)) return false;
            JArray a1 = mydata["1"] as JArray;
            if (a1 == null || a1.Count < 28) return false;
            if (!SavedInteger(mydata["3"], 0)) return false;
            JArray a4 = mydata["4"] as JArray;
            if (a4 == null || a4.Count < 2) return false;
            if (!(mydata["5"] is JArray)) return false;
            JArray a7 = mydata["7"] as JArray;
            if (a7 == null || a7.Count < 5) return false;

            // inventory
            JObject inv = mydata["inventory"] as JObject;
            if (inv == null || inv["装备栏"] is not JObject) return false;
            string[] invKeys = new string[] { "背包", "药剂栏", "仓库", "战备箱" };
            for (int i = 0; i < invKeys.Length; i++)
            {
                // Modern ItemCollection.toObject emits key maps, old snapshots
                // also use arrays for indexed collections.
                if (inv[invKeys[i]] is not (JObject or JArray)) return false;
            }

            // collection / infrastructure
            JObject col = mydata["collection"] as JObject;
            if (col == null) return false;
            if (col["材料"] is not JObject || col["情报"] is not JObject) return false;
            if (mydata["infrastructure"] is not JObject) return false;

            // tasks
            JObject tasks = mydata["tasks"] as JObject;
            if (tasks == null) return false;
            if (!(tasks["tasks_to_do"] is JArray)) return false;
            if (!(tasks["tasks_finished"] is JObject)) return false;
            if (!(tasks["task_chains_progress"] is JObject)) return false;

            // pets
            JObject pets = mydata["pets"] as JObject;
            if (pets == null) return false;
            JArray petInfo = pets["宠物信息"] as JArray;
            if (petInfo == null || petInfo.Count < 5) return false;
            for (int i = 0; i < petInfo.Count; i++)
            {
                if (petInfo[i] is not JArray pet || pet.Count > 5 && pet[5] is JArray) return false;
            }
            if (!SavedInteger(pets["宠物领养限制"], 0)) return false;

            // shop
            JObject shop = mydata["shop"] as JObject;
            if (shop == null) return false;
            if (!(shop["商城已购买物品"] is JArray)) return false;
            if (!(shop["商城购物车"] is JArray)) return false;

            return true;
        }

        private static readonly (string Top, string Group, string Field)[] Mirrors =
        {
            ("tasks_to_do", "tasks", "tasks_to_do"),
            ("tasks_finished", "tasks", "tasks_finished"),
            ("task_chains_progress", "tasks", "task_chains_progress"),
            ("战宠", "pets", "宠物信息"),
            ("宠物领养限制", "pets", "宠物领养限制"),
            ("商城已购买物品", "shop", "商城已购买物品"),
            ("商城购物车", "shop", "商城购物车")
        };

        // Dictionary assigns negative numeric ids to containers. The Flash
        // serializer can expose them even when the JSON writer skips them.
        // Visit only known containers; item payloads and extensions are opaque.
        internal static void CleanLegacyContainers(JObject data, JObject so)
        {
            static void Strip(JToken token)
            {
                if (token is JObject map && map["__dictUID"] is JValue id
                    && id.Type is JTokenType.Integer or JTokenType.Float && SavedInteger(id, int.MinValue, -1))
                    map.Remove("__dictUID");
            }
            static void Prepare(string key, JToken value)
            {
                Strip(value);
                if (key == "tasks_finished" && value is JObject counts)
                {
                    // Corrected quests used undefined, encoded as null by the SOL reader.
                    foreach (var p in counts.Properties().Where(p => IsNonNegativeIntegerKey(p.Name) && IsAbsent(p.Value)).ToArray())
                        p.Remove();
                }
                if (key is not ("战宠" or "tasks_to_do")) return;
                void Entry(JToken item)
                {
                    if (key == "战宠")
                    {
                        Strip(item);
                        // Apply to both mirrors before comparing them. Numeric legacy
                        // XP in slot 5 is distinct from the modern attribute dictionary.
                        if (item is JArray { Count: > 5 } pet && pet[5] is JArray { Count: 0 })
                            pet[5] = new JObject();
                        else if (item is JObject indexed && indexed["5"] is JArray { Count: 0 })
                            indexed["5"] = new JObject();
                    }
                    else if (item is JObject task)
                    {
                        Strip(task["stages"]);
                        Strip((task["requirements"] as JObject)?["stages"]);
                    }
                }
                if (value is JArray list) foreach (var item in list) Entry(item);
                if (value is JObject map)
                {
                    if (key == "tasks_to_do" && map["id"] != null) Entry(map);
                    else foreach (var p in map.Properties()) Entry(p.Value);
                }
            }
            foreach (var (top, group, field) in Mirrors)
            {
                Prepare(top, (data[group] as JObject)?[field]);
                if (so != null) Prepare(top, so[top]);
            }
            if (data["inventory"] is JObject inventory)
                foreach (string field in new[] { "装备栏", "背包", "药剂栏", "仓库", "战备箱" }) Strip(inventory[field]);
            if (data["collection"] is JObject collection)
            {
                Strip(collection["材料"]);
                Strip(collection["情报"]);
            }
        }

        // AMF references used by the old writer must resolve to equal copies.
        public static bool ValidateDualWriteConsistency(JObject soData, out List<string> mismatches)
        {
            mismatches = new List<string>();
            if (soData?["test"] is not JObject test) return true;
            foreach (var (top, group, field) in Mirrors)
            {
                var nested = (test[group] as JObject)?[field];
                if (soData[top] != null && nested != null && !JsonSaveSnapshot.SameValue(soData[top], nested))
                    mismatches.Add($"顶层 {top} != test.{group}.{field}");
            }
            return mismatches.Count == 0;
        }

        // A 2.7 role can omit fields. Both writers must agree on fields they
        // did supply. Check shapes before normalization can discard data.
        internal static bool TryNormalizeFlushed(JObject so)
        {
            if (so?["test"] is not JObject data || data["version"] is not JValue { Value: "2.7" or "3.0" }
                || !ValidateDualWriteConsistency(so, out _)) return false;
            bool legacy = (string)data["version"] == "2.7";
            foreach (var (top, group, field) in Mirrors)
            {
                if (!IsAbsent(data[group]) && data[group] is not JObject) return false;
                var bundle = data[group] as JObject;
                var value = bundle?[field] ?? so[top];
                if (legacy && IsAbsent(value)) continue;
                if (!SupportedMirror(top, value)) return false;
                if (legacy) continue;
                if (bundle == null) data[group] = bundle = new JObject();
                if (bundle[field] == null) bundle[field] = value.DeepClone();
            }
            if (legacy)
            {
                var bundles = new[] { "tasks", "pets", "shop" }.ToDictionary(key => key, key => data[key] as JObject);
                Migrate_2_7_to_3_0(data, so);
                MergeTopLevelKeys(data, so);
                foreach (var (key, original) in bundles)
                    if (original != null && data[key] is JObject normalized)
                        foreach (var field in original.Properties())
                            if (normalized.Property(field.Name) == null) normalized[field.Name] = field.Value.DeepClone();
            }
            else NormalizeResolvedSnapshot(data);
            return ValidateResolvedSnapshot(data);
        }

        private static bool SupportedMirror(string top, JToken value)
        {
            // Indexed objects are another AMF representation of an array.
            // Reject holes and aliases instead of compacting a pet into a different slot.
            static bool ListShape(JToken v, Func<JToken, bool> accept = null)
            {
                if (v is JArray list) return accept == null || list.All(accept);
                if (v is not JObject map) return false;
                for (int i = 0; i < map.Count; i++)
                {
                    var item = map[i.ToString(CultureInfo.InvariantCulture)];
                    if (item == null || (accept != null && !accept(item))) return false;
                }
                return true;
            }
            static bool TaskEntry(JToken entry)
            {
                if (entry is not JObject task || IsAbsent(task["id"])) return false;
                var requirements = task["requirements"];
                if (!IsAbsent(requirements) && requirements is not JObject && requirements is not JArray { Count: 0 })
                    return false;
                var stages = (requirements as JObject)?["stages"];
                var flat = task["stages"];
                if (!IsAbsent(stages) && !IsAbsent(flat) && !JsonSaveSnapshot.SameValue(stages, flat)) return false;
                return (IsAbsent(stages) && IsAbsent(flat)) || ListShape(IsAbsent(stages) ? flat : stages);
            }
            static bool Counter(JToken v) => TryGetIntegralValue(v, out _)
                && (v.Type == JTokenType.Boolean || SavedInteger(v, int.MinValue, int.MaxValue));
            switch (top)
            {
                case "tasks_to_do": return TaskEntry(value) || ListShape(value, TaskEntry);
                case "tasks_finished":
                case "task_chains_progress":
                    if (value is JArray counts) return counts.All(v => IsAbsent(v) || Counter(v));
                    if (value is not JObject entries) return false;
                    return entries.Properties().All(p => top == "tasks_finished"
                        ? IsNonNegativeIntegerKey(p.Name) && Counter(p.Value)
                        : IsTaskProgressMetaKey(p.Name) ? IsAbsent(p.Value) || p.Value is JContainer { HasValues: false }
                        : Counter(p.Value));
                case "战宠": return ListShape(value, v => IsAbsent(v) || ListShape(v));
                case "宠物领养限制": return SavedInteger(value, 0);
                case "商城已购买物品":
                case "商城购物车": return ListShape(value);
                default: return false;
            }
        }

        // ────────────── Normalization helpers ──────────────
        private static JToken CloneToken(JToken token)
        {
            if (token == null) return null;
            return token.DeepClone();
        }

        private static JToken Coalesce(JToken a, JToken b, JToken fallback)
        {
            if (!IsAbsent(a)) return a;
            if (!IsAbsent(b)) return b;
            return fallback;
        }

        private static bool HasTaskEntries(JToken token)
        {
            if (IsAbsent(token)) return false;
            JArray arr = token as JArray;
            if (arr != null) return arr.Count > 0;
            JObject obj = token as JObject;
            if (obj == null || !obj.HasValues) return false;
            if (!IsAbsent(obj["id"])) return true;

            foreach (JProperty prop in obj.Properties())
            {
                int ignored;
                if (IsNonNegativeIntegerKey(prop.Name)) return true;
                if (string.Equals(prop.Name, "主线", StringComparison.Ordinal)) return true;
                if (!IsTaskProgressMetaKey(prop.Name) && TryGetIntegralValue(prop.Value, out ignored))
                    return true;
            }
            return false;
        }

        private static JToken PreferTaskArray(JToken primary, JToken fallback, JToken defaultValue)
        {
            if (!IsAbsent(primary))
            {
                if (HasTaskEntries(primary) || IsAbsent(fallback) || !HasTaskEntries(fallback))
                    return primary;
            }
            if (!IsAbsent(fallback)) return fallback;
            return defaultValue;
        }

        private static JToken PreferTaskObject(JToken primary, JToken fallback, JToken defaultValue)
        {
            if (!IsAbsent(primary))
            {
                if (HasTaskEntries(primary) || IsAbsent(fallback) || !HasTaskEntries(fallback))
                    return primary;
            }
            if (!IsAbsent(fallback)) return fallback;
            return defaultValue;
        }

        private static JObject BuildTaskChainsProgress(JToken primary, JToken fallback, JToken legacyMainToken)
        {
            JToken picked = PreferTaskObject(primary, fallback, new JObject());
            return NormalizeTaskChainsProgress(picked, legacyMainToken);
        }

        private static bool IsNonNegativeIntegerKey(string key)
        {
            if (string.IsNullOrEmpty(key)) return false;
            return long.TryParse(key, NumberStyles.None, CultureInfo.InvariantCulture, out var index)
                && index >= 0 && index <= 9007199254740991L;
        }

        private static bool TryGetIntegralValue(JToken token, out int value)
        {
            value = 0;
            if (IsAbsent(token)) return false;

            try
            {
                if (token.Type == JTokenType.Boolean)
                {
                    value = token.Value<bool>() ? 1 : 0;
                    return true;
                }

                if (token.Type == JTokenType.Integer)
                {
                    value = token.Value<int>();
                    return true;
                }

                if (token.Type == JTokenType.Float)
                {
                    double num = token.Value<double>();
                    if (double.IsNaN(num) || double.IsInfinity(num)) return false;
                    value = (int)Math.Floor(num);
                    return true;
                }

                if (token.Type == JTokenType.String)
                {
                    string text = token.Value<string>();
                    return int.TryParse(text, out value);
                }
            }
            catch
            {
                return false;
            }

            return false;
        }

        private static bool IsTaskProgressMetaKey(string key)
        {
            return string.Equals(key, "id", StringComparison.Ordinal)
                || string.Equals(key, "requirements", StringComparison.Ordinal)
                || string.Equals(key, "stages", StringComparison.Ordinal)
                || string.Equals(key, "challenge", StringComparison.Ordinal)
                || string.Equals(key, "challenges", StringComparison.Ordinal)
                || string.Equals(key, "finished", StringComparison.Ordinal);
        }

        private static JArray NormalizeTaskArray(JToken token)
        {
            JArray result = new JArray();
            if (IsAbsent(token)) return result;

            JArray arr = token as JArray;
            if (arr != null)
            {
                for (int i = 0; i < arr.Count; i++)
                {
                    JObject task = NormalizeTaskEntry(arr[i]);
                    if (task != null) result.Add(task);
                }
                return result;
            }

            JObject obj = token as JObject;
            if (obj == null) return result;

            JArray indexed;
            if (TryConvertIndexedObjectToArray(obj, out indexed))
                return NormalizeTaskArray(indexed);

            JObject single = NormalizeTaskEntry(obj);
            if (single != null) result.Add(single);
            return result;
        }

        private static JObject NormalizeTaskEntry(JToken token)
        {
            JObject obj = token as JObject;
            if (obj == null || IsAbsent(obj["id"])) return null;

            JObject result = obj.DeepClone() as JObject;
            if (result == null) return null;

            JObject requirements = result["requirements"] as JObject;
            if (requirements == null)
            {
                requirements = new JObject();
                result["requirements"] = requirements;
            }
            else
            {
                requirements = requirements.DeepClone() as JObject;
                result["requirements"] = requirements;
            }

            JToken stagesSource = requirements["stages"];
            if (IsAbsent(stagesSource) && !IsAbsent(result["stages"]))
                stagesSource = result["stages"];

            // Normalization maps many broken legacy shapes to the same [] as a completed
            // stage objective. Keep the original uncertainty across saves and reloads.
            // Native AMF0 numbers arrive as doubles even for integral task IDs.
            var id = obj["id"];
            bool bass = id.Type switch
            {
                JTokenType.Integer or JTokenType.String => id.ToString() == "54",
                JTokenType.Float => (double)id == 54d,
                _ => false
            };
            if (bass && !CredibleBassObjective(obj["requirements"], stagesSource))
                result["admissionStageObjectivesUnknown"] = true;
            requirements["stages"] = NormalizeListArray(stagesSource);
            result.Remove("stages");
            return result;
        }

        private static bool CredibleBassObjective(JToken requirements, JToken source)
        {
            if (!IsAbsent(requirements) && !(requirements is JObject)) return false;
            if (source is JObject indexed)
            {
                if (indexed.Count == 0) return true;
                if (indexed.Count != 1 || indexed.Property("0") == null) return false;
                source = new JArray(indexed["0"].DeepClone());
            }
            if (!(source is JArray list) || list.Count > 1) return false;
            if (list.Count == 0) return true;
            return list[0] is JObject item && item["name"]?.Type == JTokenType.String
                && (string)item["name"] == "压制摇滚公园" && item["difficulty"]?.Type == JTokenType.String
                && (string)item["difficulty"] == "简单";
        }

        private static JObject NormalizeTaskFinishedObject(JToken token)
        {
            JObject result = new JObject();
            if (IsAbsent(token)) return result;

            JArray arr = token as JArray;
            if (arr != null)
            {
                for (int i = 0; i < arr.Count; i++)
                {
                    int value;
                    if (TryGetIntegralValue(arr[i], out value))
                        result[i.ToString()] = value;
                }
                return result;
            }

            JObject obj = token as JObject;
            if (obj == null) return result;

            foreach (JProperty prop in obj.Properties())
            {
                int value;
                if (IsNonNegativeIntegerKey(prop.Name) && TryGetIntegralValue(prop.Value, out value))
                    result[prop.Name] = value;
            }
            return result;
        }

        private static JObject NormalizeTaskChainsProgress(JToken token, JToken legacyMainToken)
        {
            JObject result = new JObject();
            if (!IsAbsent(token))
            {
                JArray arr = token as JArray;
                if (arr != null)
                {
                    for (int i = 0; i < arr.Count; i++)
                    {
                        int value;
                        if (TryGetIntegralValue(arr[i], out value))
                            result[i.ToString()] = value;
                    }
                }
                else
                {
                    JObject obj = token as JObject;
                    if (obj != null)
                    {
                        foreach (JProperty prop in obj.Properties())
                        {
                            int value;
                            if (IsTaskProgressMetaKey(prop.Name)) continue;
                            if (TryGetIntegralValue(prop.Value, out value))
                                result[prop.Name] = value;
                        }
                    }
                }
            }

            FillMissingMainProgress(result, legacyMainToken);
            return result;
        }

        internal static void FillMissingMainProgress(JObject progress, JToken legacyMainToken)
        {
            if (progress.Property("主线") == null && TryGetLegacyMainProgress(legacyMainToken, out int legacyMain))
                progress["主线"] = legacyMain;
        }

        private static bool TryGetLegacyMainProgress(JToken token, out int progress)
        {
            progress = 0;
            if (IsAbsent(token)) return false;
            try
            {
                double value = token.Value<double>();
                if (double.IsNaN(value)) return false;
                progress = (int)Math.Floor(value);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static bool HasListEntries(JToken token)
        {
            if (IsAbsent(token)) return false;
            JArray arr = token as JArray;
            return arr != null && arr.Count > 0;
        }

        private static JToken PreferListArray(JToken primary, JToken fallback, JToken defaultValue)
        {
            if (!IsAbsent(primary))
            {
                if (HasListEntries(primary) || IsAbsent(fallback) || !HasListEntries(fallback))
                    return primary;
            }
            if (!IsAbsent(fallback)) return fallback;
            return defaultValue;
        }

        private static bool HasPetEntries(JToken token)
        {
            JArray arr = token as JArray;
            if (arr == null) return false;
            for (int i = 0; i < arr.Count; i++)
            {
                JArray petArr = arr[i] as JArray;
                if (petArr != null)
                {
                    if (petArr.Count > 0) return true;
                    continue;
                }

                JObject petObj = arr[i] as JObject;
                if (petObj != null)
                {
                    if (petObj.HasValues) return true;
                    continue;
                }

                if (!IsAbsent(arr[i])) return true;
            }
            return false;
        }

        private static JToken PreferPetsInfo(JToken primary, JToken fallback, JToken defaultValue)
        {
            if (!IsAbsent(primary))
            {
                if (HasPetEntries(primary) || IsAbsent(fallback) || !HasPetEntries(fallback))
                    return primary;
            }
            if (!IsAbsent(fallback)) return fallback;
            return defaultValue;
        }

        private static JObject BuildPetsBundle(JToken primaryInfo, JToken primaryLimit, JObject previousPets)
        {
            JToken fallbackInfo = previousPets != null ? previousPets["宠物信息"] : null;
            JToken fallbackLimit = previousPets != null ? previousPets["宠物领养限制"] : null;
            bool usePrimaryInfo = !IsAbsent(primaryInfo)
                && (HasPetEntries(primaryInfo) || IsAbsent(fallbackInfo) || !HasPetEntries(fallbackInfo));
            JToken chosenInfo = PreferPetsInfo(primaryInfo, fallbackInfo, DefaultPetsArray());

            JObject pets = new JObject();
            pets["宠物信息"] = CloneToken(chosenInfo);
            pets["宠物领养限制"] = CloneToken(usePrimaryInfo
                ? Coalesce(primaryLimit, fallbackLimit, new JValue(5))
                : Coalesce(fallbackLimit, primaryLimit, new JValue(5)));
            return pets;
        }

        private static JArray NormalizePetsInfo(JToken token)
        {
            JArray source = token as JArray;
            if (source == null)
            {
                JObject obj = token as JObject;
                JArray indexed;
                if (obj != null && TryConvertIndexedObjectToArray(obj, out indexed))
                    source = indexed;
            }

            JArray result = new JArray();
            if (source != null)
            {
                for (int i = 0; i < source.Count; i++)
                {
                    result.Add(NormalizePetSlot(source[i]));
                }
            }

            while (result.Count < 5)
                result.Add(new JArray());
            return result;
        }

        private static JArray NormalizePetSlot(JToken token)
        {
            if (IsAbsent(token)) return new JArray();

            JArray arr = token as JArray;
            if (arr != null) return arr.DeepClone() as JArray ?? new JArray();

            JObject obj = token as JObject;
            if (obj == null || !obj.HasValues) return new JArray();

            JArray indexed;
            if (TryConvertIndexedObjectToArray(obj, out indexed))
                return indexed;

            return new JArray();
        }

        private static JObject BuildShopBundle(JToken primaryPurchased, JToken primaryCart, JObject previousShop)
        {
            JToken fallbackPurchased = previousShop != null ? previousShop["商城已购买物品"] : null;
            JToken fallbackCart = previousShop != null ? previousShop["商城购物车"] : null;

            JObject shop = new JObject();
            shop["商城已购买物品"] = CloneToken(PreferListArray(primaryPurchased, fallbackPurchased, new JArray()));
            shop["商城购物车"] = CloneToken(PreferListArray(primaryCart, fallbackCart, new JArray()));
            return shop;
        }

        private static JArray NormalizeListArray(JToken token)
        {
            if (IsAbsent(token)) return new JArray();

            JArray arr = token as JArray;
            if (arr != null) return arr.DeepClone() as JArray ?? new JArray();

            JObject obj = token as JObject;
            if (obj == null) return new JArray();

            JArray indexed;
            if (TryConvertIndexedObjectToArray(obj, out indexed))
                return indexed;

            return new JArray();
        }

        private static bool TryConvertIndexedObjectToArray(JObject obj, out JArray array)
        {
            array = null;
            if (obj == null) return false;

            SortedDictionary<int, JToken> ordered = new SortedDictionary<int, JToken>();
            foreach (JProperty prop in obj.Properties())
            {
                int index;
                if (!int.TryParse(prop.Name, out index) || index < 0)
                    return false;
                if (!ordered.ContainsKey(index))
                    ordered[index] = CloneToken(prop.Value);
            }

            array = new JArray();
            foreach (KeyValuePair<int, JToken> entry in ordered)
            {
                array.Add(entry.Value);
            }
            return true;
        }

        private static JArray DefaultPetsArray()
        {
            JArray a = new JArray();
            for (int i = 0; i < 5; i++) a.Add(new JArray());
            return a;
        }
    }
}
