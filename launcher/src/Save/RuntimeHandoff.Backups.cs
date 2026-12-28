using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using CF7Launcher.Guardian;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save
{
    internal sealed partial class RuntimeHandoff
    {
        // Recovery originals are immutable evidence. Only the five optional,
        // independently verifiable snapshots below participate in rotation.
        const int HistoryCount = 5;
        const int BackupByteLimit = 16 * 1024 * 1024;
        static readonly UTF8Encoding BackupEncoding = new(false, true);
        volatile string lastPlayed;

        internal void MarkPlayed(string slot)
        {
            // A successful entry/switch may revisit an already enrolled slot.
            if (trialSlot == null && Eligible(slot)) lastPlayed = slot;
        }

        // Called only after this slot committed, while its writer lease is still held.
        internal void PublishLast(string slot)
        {
            if (trialSlot != null || slot != lastPlayed || !Eligible(slot)) return;
            try
            {
                string file = Path.Combine(store, "last");
                CheckBackupPath(file);
                DurableFileWriter.WriteAllText(file, slot, BackupEncoding);
            }
            catch (Exception error) { BackupWarning(slot, "last", error); }
        }

        static void BackupWarning(string slot, string operation, Exception error) =>
            LogManager.Log($"event=runtime_handoff phase=backup_warning slot={slot} operation={operation} reason={error.GetType().Name}");

        // Check all existing ancestors as well as the leaf. Never follow a
        // redirected history/originals directory, including on first creation.
        static bool CheckBackupPath(string path)
        {
            if (path == null) return false;
            for (string parent = Path.GetDirectoryName(path); parent != null; parent = Path.GetDirectoryName(parent))
                Exists(parent);
            return Exists(path);
        }

        static byte[] BackupBytes(string path)
        {
            if (!CheckBackupPath(path)) return null;
            using var source = File.OpenRead(path);
            Require(source.Length <= BackupByteLimit, "backup_oversize");
            var bytes = new byte[checked((int)source.Length)];
            source.ReadExactly(bytes);
            return bytes;
        }

        static JObject ParseBackup(byte[] bytes)
        {
            var text = BackupEncoding.GetString(bytes);
            using var reader = new JsonTextReader(new StringReader(text.TrimStart('\uFEFF')))
                { DateParseHandling = DateParseHandling.None };
            var obj = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
            Require(!reader.Read(), "backup_trailing_json");
            return obj;
        }

        static byte[] EncodeBackup(JObject obj) => BackupEncoding.GetBytes(obj.ToString(Formatting.None));

        static string PreserveBytes(string directory, byte[] bytes, string extension)
        {
            if (bytes == null) return "-";
            string digest = Hash(bytes);
            string file = Path.Combine(directory, digest + extension);
            if (!CheckBackupPath(file)) DurableFileWriter.TryCreateNewBytes(file, bytes);
            Require(BackupBytes(file) is byte[] saved && saved.AsSpan().SequenceEqual(bytes), "original_copy_unconfirmed");
            return digest;
        }

        // The caller owns the per-slot writer lease. Do not decode damaged
        // evidence, replace a conflicting copy, or treat a partial set as complete.
        internal void PreserveImages(string slot, JObject images)
        {
            Require(Eligible(slot) && images?.Count == 4, "invalid_backup_context");
            string directory = Path.Combine(store, slot, "originals");
            CheckBackupPath(directory);
            Directory.CreateDirectory(directory);
            var saved = new JObject();
            foreach (bool side in new[] { false, true })
            {
                saved[Key(side)] = PreserveBytes(directory, BackupBytes(Json(side, slot)), ".bak");
                saved[Key(side, true)] = PreserveBytes(directory, BackupBytes(Sol(side, slot)), ".bak");
            }
            string receipt = Path.Combine(store, slot, "state.json");
            string original = PreserveBytes(directory, BackupBytes(receipt), ".bak");
            Require(JToken.DeepEquals(saved, images) && JToken.DeepEquals(images, Images(slot))
                && Stamp(receipt) == original, "changed_during_backup");
            var manifest = new JObject {
                ["schema"] = 1, ["slot"] = slot, ["images"] = saved, ["state"] = original
            };
            PreserveBytes(directory, EncodeBackup(manifest), ".json");
        }

        // Each position has its own integrity check covering slot, sequence and
        // data. A bad position must not hide the other recoverable snapshots.
        static List<(int Index, long Sequence, JObject Data)> HistoryRows(string directory, string slot)
        {
            var rows = new List<(int Index, long Sequence, JObject Data)>();
            for (int i = 0; i < HistoryCount; ++i)
            {
                try
                {
                    byte[] bytes = BackupBytes(Path.Combine(directory, i + ".json"));
                    if (bytes == null) continue;
                    JObject doc = ParseBackup(bytes);
                    string digest = (string)doc["sha256"];
                    doc.Remove("sha256");
                    Require(doc.Count == 4 && doc["schema"]?.Type == JTokenType.Integer
                        && (int)doc["schema"] == 1 && (string)doc["slot"] == slot
                        && doc["sequence"]?.Type == JTokenType.Integer && (long)doc["sequence"] > 0
                        && Hash(EncodeBackup(doc)) == digest && ValidForCopy(doc["data"] as JObject),
                        "invalid_history");
                    rows.Add((i, (long)doc["sequence"], (JObject)doc["data"]));
                }
                catch (Exception error) { BackupWarning(slot, "history_read", error); }
            }
            rows.Sort((a, b) => b.Sequence.CompareTo(a.Sequence));
            return rows;
        }

        // Optional, after Record(commit) only. A history failure cannot undo
        // the published commit. Never overwrite an unrecognised or linked file.
        internal void RememberSnapshot(string slot, JObject data)
        {
            if (!Eligible(slot)) return;
            try
            {
                // Pending settlements and temporary role bindings must never
                // replace useful history, even after a successful game commit.
                if (!ValidForCopy(data)) return;
                string folder = Path.Combine(store, slot);
                var state = ParseBackup(BackupBytes(Path.Combine(folder, "state.json")));
                byte[] bytes = BackupBytes(Json(es, slot));
                Require(bytes != null && (int?)state["schema"] == 1 && (long?)state["generation"] > 0
                    && (string)state["phase"] == "commit" && (string)state["slot"] == slot
                    && (string)state["owner"] == Backend && (string)state["sha256"] == Hash(bytes)
                    && (string)state["images"]?[Key(es)] == (string)state["sha256"]
                    && JToken.DeepEquals(ParseBackup(bytes), data), "unverified_history_source");
                string directory = Path.Combine(folder, "history");
                CheckBackupPath(directory);
                Directory.CreateDirectory(directory);
                var rows = HistoryRows(directory, slot);
                if (rows.Count > 0 && JToken.DeepEquals(rows[0].Data, data)) return;
                int index = rows.FindIndex(row => JToken.DeepEquals(row.Data, data));
                if (index >= 0) index = rows[index].Index;
                else
                {
                    index = Enumerable.Range(0, HistoryCount).FirstOrDefault(
                        i => !CheckBackupPath(Path.Combine(directory, i + ".json")), -1);
                    if (index < 0 && rows.Count > 0) index = rows[^1].Index;
                }
                Require(index >= 0, "history_full");
                long sequence = rows.Count == 0 ? 1 : checked(rows[0].Sequence + 1);
                var doc = new JObject {
                    ["schema"] = 1, ["slot"] = slot, ["sequence"] = sequence, ["data"] = data.DeepClone()
                };
                doc["sha256"] = Hash(EncodeBackup(doc));
                byte[] encoded = EncodeBackup(doc);
                Require(encoded.Length <= BackupByteLimit, "history_oversize");
                string path = Path.Combine(directory, index + ".json");
                CheckBackupPath(path);
                DurableFileWriter.WriteAllBytes(path, encoded);
            }
            catch (Exception error) { BackupWarning(slot, "history_write", error); }
        }

        // Make pre-repair JSON available independently of rotating history.
        internal IEnumerable<JObject> BeforeRecovery(string slot)
        {
            var result = new List<JObject>();
            if (!Eligible(slot)) return result;
            try
            {
                string dir = Path.Combine(store, slot, "originals");
                if (!CheckBackupPath(dir)) return result;
                foreach (string file in Directory.EnumerateFiles(dir, "*.json")
                    .OrderByDescending(File.GetLastWriteTimeUtc).Take(HistoryCount))
                {
                    try
                    {
                        byte[] bytes = BackupBytes(file);
                        if (bytes == null || Hash(bytes) != Path.GetFileNameWithoutExtension(file)) continue;
                        var entry = ParseBackup(bytes);
                        if ((int?)entry["schema"] != 1 || (string)entry["slot"] != slot || entry["images"] is not JObject images) continue;
                        foreach (bool side in new[] { false, true })
                        {
                            string digest = (string)images[Key(side)];
                            if (digest == null || digest.Length != 64 || !digest.All(Uri.IsHexDigit)) continue;
                            byte[] raw = BackupBytes(Path.Combine(dir, digest + ".bak"));
                            if (raw == null || Hash(raw) != digest) continue;
                            JObject data;
                            try { data = ParseBackup(raw); } catch (Exception) { continue; }
                            SaveMigrator.NormalizeResolvedSnapshot(data);
                            if (ValidForCopy(data) && !result.Any(existing => Equivalent(existing, data))) result.Add(data);
                        }
                    }
                    catch (Exception error) { BackupWarning(slot, "original_read", error); }
                }
            }
            catch (Exception error) { BackupWarning(slot, "original_list", error); }
            return result;
        }

        // A bare old .bak contains no slot field. Its filename checksums
        // the bytes only; also require the exact save namespace from the payload.
        internal IEnumerable<JObject> ReadHistory(string slot)
        {
            var result = new List<JObject>();
            if (!Eligible(slot)) return result;
            try
            {
                string folder = Path.Combine(store, slot);
                if (!CheckBackupPath(folder)) return result;
                result.AddRange(HistoryRows(Path.Combine(folder, "history"), slot).Select(row => row.Data));
                if (result.Count >= HistoryCount) return result;
                var expected = new SettingsSaveContext(ctx.ProjectRoot, ctx.SwfPath, slot);
                foreach (string file in Directory.EnumerateFiles(folder, "*.bak").Take(16))
                {
                    try
                    {
                        string digest = Path.GetFileNameWithoutExtension(file);
                        if (digest.Length != 64) continue;
                        byte[] bytes = BackupBytes(file);
                        if (bytes == null || Hash(bytes) != digest) continue;
                        JObject data = ParseBackup(bytes);
                        var identity = data["ext"]?["settingsReceipt"] as JObject;
                        if ((string)identity?["contextId"] != expected.ContextId
                            || (string)identity?["originNamespaceDigest"] != expected.OriginNamespaceDigest
                            || !ValidForCopy(data) || result.Any(item => JToken.DeepEquals(item, data))) continue;
                        result.Add(data);
                        if (result.Count >= HistoryCount) break;
                    }
                    catch (Exception error) { BackupWarning(slot, "legacy_read", error); }
                }
            }
            catch (Exception error) { BackupWarning(slot, "history_list", error); }
            return result;
        }
    }
}
