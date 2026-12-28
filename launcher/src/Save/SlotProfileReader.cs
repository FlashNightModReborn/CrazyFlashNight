using System;
using System.IO;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save
{
    internal static class SlotProfileReader
    {
        private static readonly string[] DifficultyLabels = { "平衡模式", "逆天模式（简单）", "挑战模式（自限）" };

        // MercPortraits receives equipped item names.
        private static readonly (string Field, string Slot)[] PortraitEquipmentSlots =
        {
            ("head", "头部装备"), ("body", "上装装备"), ("hand", "手部装备"),
            ("leg", "下装装备"), ("foot", "脚部装备"), ("neck", "颈部装备"),
            ("primary", "长枪"), ("secondary1", "手枪"), ("secondary2", "手枪2"),
            ("melee", "刀"), ("grenade", "手雷")
        };

        internal static JObject ReadArchiveFields(string jsonPath, string slot, bool hasShadow, ArchiveTask archive)
            => ReadShadowFields(jsonPath, slot, archive, archiveListHasShadow: hasShadow);

        internal static JObject ReadProfile(
            string savesDir, string slot, string resolvedDisplayName, string lastPlayedIso, ArchiveTask archive)
        {
            string jsonPath = Path.Combine(savesDir, slot + ".json");
            var fields = ReadShadowFields(jsonPath, slot, archive);
            var appearance = fields.Value<bool>("corrupt") ? null : fields["appearance"] as JObject;
            if (appearance != null)
                appearance["equipment"] ??= new JObject();

            return new JObject
            {
                ["slot"] = slot,
                ["characterName"] = fields["characterName"],
                ["displayName"] = resolvedDisplayName,
                ["mainProgress"] = fields["mainProgress"],
                ["storyProgress"] = int.TryParse(fields["storyProgress"]?.ToString(), out int story) ? story : (int?)null,
                ["difficulty"] = fields["difficulty"],
                ["gender"] = fields["gender"],
                ["corrupt"] = fields["corrupt"],
                ["hasShadow"] = fields["hasShadow"],
                ["size"] = fields["size"],
                ["lastModified"] = fields["lastModified"],
                ["lastPlayed"] = lastPlayedIso,
                ["appearance"] = appearance
            };
        }

        private static JObject ReadShadowFields(string jsonPath, string slot, ArchiveTask archive, bool? archiveListHasShadow = null)
        {
            bool archiveList = archiveListHasShadow.HasValue;
            string peer = archive.Handoff?.Preview(slot);
            if (peer != null) jsonPath = peer;
            bool hasShadow = peer != null || (archiveListHasShadow ?? true);
            bool corrupt = false;
            string mainProgress = null, characterName = null, lastModified = null, readError = null;
            long size = 0;
            var fields = new JObject();

            if (hasShadow)
            {
                try
                {
                    var file = new FileInfo(jsonPath);
                    size = file.Length;
                    lastModified = file.LastWriteTimeUtc.ToString("o");
                    JObject data = peer == null ? null : JObject.Parse(File.ReadAllText(peer));
                    if (data != null || archive.TryLoadShadowSync(slot, out data, out readError))
                    {
                        SaveMigrator.NormalizeResolvedSnapshot(data);
                        corrupt = !SaveMigrator.ValidateResolvedSnapshot(data);
                        // The archive retains details from parseable snapshots for its repair UI.
                        if (!corrupt || archiveList)
                        {
                            characterName = DeriveCharacterName(data);
                            mainProgress = DeriveMainProgress(data);
                            AddAppearanceFields(fields, data);
                        }
                    }
                    else corrupt = true;
                }
                catch (Exception ex) when (!archiveList && (ex is FileNotFoundException || ex is DirectoryNotFoundException))
                {
                    hasShadow = false;
                }
                catch (Exception ex)
                {
                    corrupt = true;
                    readError = ex.Message;
                }
            }

            if (archiveList && readError != null)
                LogManager.Log("[ArchiveTask] List: " + slot + " JSON parse failed: " + readError);

            fields["corrupt"] = corrupt;
            fields["size"] = size;
            fields["lastModified"] = lastModified;
            fields["mainProgress"] = mainProgress;
            fields["characterName"] = characterName;
            if (!archiveList) fields["hasShadow"] = hasShadow;
            return fields;
        }

        private static void AddAppearanceFields(JObject fields, JObject data)
        {
            if (data["3"]?.Type == JTokenType.Integer) fields["storyProgress"] = data["3"].DeepClone();
            if (data["0"] is JArray actor)
            {
                if (actor.Count > 1 && actor[1].Type == JTokenType.String) fields["gender"] = actor[1].DeepClone();
                if (actor.Count > 11 && int.TryParse(actor[11]?.ToString(), out int difficulty)
                    && difficulty >= 0 && difficulty < DifficultyLabels.Length)
                    fields["difficulty"] = DifficultyLabels[difficulty];
            }

            if (data["1"] is not JArray gear || gear.Count < 2) return;
            var look = new JObject { ["face"] = SafeStr(gear, 0), ["hair"] = SafeStr(gear, 1) };
            if (data["inventory"] is JObject inventory && inventory["装备栏"] is JObject equipped)
            {
                var outfit = new JObject();
                foreach (var (field, key) in PortraitEquipmentSlots)
                    if (equipped[key] is JObject item && item["name"]?.Type == JTokenType.String)
                        outfit[field] = item["name"].DeepClone();
                look["equipment"] = outfit;
                // Keep compatibility fields for Web builds that predate the bust.
                if (outfit["body"] != null) look["upper"] = outfit["body"].DeepClone();
                if (outfit["leg"] != null) look["lower"] = outfit["leg"].DeepClone();
                if (outfit["foot"] != null) look["footwear"] = outfit["foot"].DeepClone();
            }
            fields["appearance"] = look;
        }

        private static string DeriveCharacterName(JObject data)
        {
            JArray player = data.Value<JArray>("0");
            if (player == null) return null;
            string name = SafeStr(player, 0);
            return string.IsNullOrWhiteSpace(name) ? null : name;
        }

        private static string DeriveMainProgress(JObject data)
        {
            JArray player = data.Value<JArray>("0");
            if (player == null || player.Count < 4) return null;
            string name = SafeStr(player, 0);
            double level = SafeNum(player, 3);
            if (name == null || double.IsNaN(level)) return null;
            return name + " Lv." + ((int)level);
        }

        internal static double SafeNum(JArray arr, int index)
        {
            if (arr == null || index >= arr.Count)
                return double.NaN;
            JToken t = arr[index];
            if (t == null || t.Type == JTokenType.Null)
                return double.NaN;
            try { return t.Value<double>(); }
            catch { return double.NaN; }
        }

        internal static string SafeStr(JArray arr, int index)
        {
            if (arr == null || index >= arr.Count)
                return null;
            JToken t = arr[index];
            if (t == null || t.Type == JTokenType.Null)
                return null;
            return t.ToString();
        }
    }
}
