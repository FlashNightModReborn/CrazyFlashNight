using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save
{
    // Each map owns its first durable entry. Replaying a map never replaces that entry.
    internal sealed class Cf6CheckpointStore
    {
        private static readonly string[] Maps = new[] { "TUTORIAL" }.Concat(Enumerable.Range(1, 20)
            .Select(i => "A" + i.ToString("00", CultureInfo.InvariantCulture))).ToArray();
        private static readonly UTF8Encoding Utf8 = new(false, true);
        private const int MaxBytes = 8 * 1024 * 1024;
        private readonly string _directory;

        internal Cf6CheckpointStore(string savesDir)
        {
            _directory = Path.Combine(savesDir, "book-checkpoints");
        }

        internal static bool IsMap(string id) => Array.IndexOf(Maps, id) >= 0;
        private static string Str(JToken t) => t?.Type == JTokenType.String ? (string)t : null;
        // AMF0 represents every Number as a double, JSON may encode the same number as an integer.
        private static bool Integer(JToken t, long min, long max)
        {
            if (t?.Type != JTokenType.Integer && t?.Type != JTokenType.Float) return false;
            double n = (double)t;
            return double.IsFinite(n) && n == Math.Truncate(n) && n >= min && n <= max;
        }
        private static bool Resource(JToken t, bool positive) =>
            (t?.Type == JTokenType.Integer || t?.Type == JTokenType.Float)
            && double.IsFinite((double)t) && (positive ? (double)t > 0 : (double)t >= 0);

        private static bool Enrollment(JObject active) => active != null && Str(active["bookId"]) == "cf6-sting"
            && (Str(active["routeId"]) == "historical" || Str(active["routeId"]) == "type61")
            && SaveSlotKey.IsRunSlot(Str(active["slot"])) && BookshelfTask.IsPermanentSlot(Str(active["originSlot"]))
            && Integer(active["seed"], 1, 2147483646) && Integer(active["startedAt"], 1, 9007199254740991L);

        private static bool Valid(JObject active, string map, JObject body)
        {
            var snapshot = body?["snapshot"] as JObject;
            var run = (snapshot?["ext"] as JObject)?["bookRun"] as JObject;
            var entry = body?["entry"] as JObject;
            if (!Enrollment(active) || !IsMap(map) || run == null || entry == null
                || !Integer(entry["v"], 1, 1) || Str(entry["mapId"]) != map
                // The shared validator converts both fields to strings and expects scalar tokens.
                || snapshot["version"] is JContainer || (snapshot["0"] as JArray)?.First is JContainer
                || !SaveMigrator.ValidateResolvedSnapshot(snapshot) || run["started"]?.Type != JTokenType.Boolean
                || !(bool)run["started"] || Str(run["outcome"]) != "active" || !Integer(run["clockVersion"], 1, 1)
                || !Integer(run["playTimeMs"], 0, 9007199254740991L)
                || (run["planSeed"] != null && !Integer(run["planSeed"], 1, 2147483646))
                || !Integer(run["seed"],1,2147483646) || !Integer(run["startedAt"],1,9007199254740991L)
                || (double)active["seed"] != (double)run["seed"] || (double)active["startedAt"] != (double)run["startedAt"]
                || !new[] {"slot","originSlot","bookId","routeId"}.All(k => JToken.DeepEquals(active[k], run[k])))
                return false;
            var stats = entry["resources"] as JObject;
            if (stats == null || !Resource(stats["hp"], true) || !Resource(stats["mp"], false)
                || !Resource(stats["hpMax"], true) || !Resource(stats["mpMax"], true)
                || entry["taurusActive"]?.Type != JTokenType.Boolean || entry["cooldowns"] is not JArray rows || rows.Count > 256)
                return false;
            var keys = new HashSet<string>(StringComparer.Ordinal);
            foreach (var token in rows)
            {
                if (token is not JObject row || Str(row["key"]) is not string key || !keys.Add(key)
                    || !Regex.IsMatch(key, @"\A(?:weapon:shared|drug:switch|quick:(?:[1-9]|1[0-2])|drug:[0-3]|skill:[^\p{C}]{1,120})\z")
                    || !Integer(row["totalSteps"], 1, int.MaxValue) || !Integer(row["remainingSteps"], 1, (long)row["totalSteps"])) return false;
            }
            var emergency = entry["emergency"];
            if (emergency?.Type != JTokenType.Null && (emergency is not JObject e || e["used"]?.Type != JTokenType.Boolean
                || !Resource(e["lastHp"], false))) return false;
            if (!(bool)entry["taurusActive"]) return true;
            var gear = (snapshot["inventory"] as JObject)?["装备栏"] as JObject;
            var blade = gear?["刀"] as JObject;
            return keys.Contains("weapon:shared") && Str(blade?["name"]) == "光斧金牛";
        }

        private string MapFile(JObject active, string map)
        {
            if (!Enrollment(active) || !IsMap(map)) throw new InvalidDataException("Invalid CF6 checkpoint identity");
            return Path.Combine(_directory, (string)active["slot"], map + ".ckpt");
        }

        internal bool Capture(JObject active, JObject body)
        {
            string map = Str(body?["entry"]?["mapId"]);
            if (!Valid(active, map, body)) throw new InvalidDataException("Invalid CF6 checkpoint");
            string path = MapFile(active, map);
            if (File.Exists(path)) { ReadPublished(active, map); return false; }
            byte[] payload = Utf8.GetBytes(body.ToString(Formatting.None));
            if (payload.Length > MaxBytes) throw new InvalidDataException("Oversize CF6 checkpoint");
            byte[] header = Encoding.ASCII.GetBytes(Convert.ToHexString(SHA256.HashData(payload)) + "\n");
            byte[] file = new byte[header.Length + payload.Length];
            Buffer.BlockCopy(header, 0, file, 0, header.Length);
            Buffer.BlockCopy(payload, 0, file, header.Length, payload.Length);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            if (DurableFileWriter.TryCreateNewBytes(path, file)) return true;
            // A conflicting file is only a candidate. Validate it before reporting retention.
            ReadPublished(active, map);
            return false;
        }

        // During publication the name can be visible before the rename handle closes.
        // Only the two first-write checks share delete access. Restore and list keep read sharing.
        private void ReadPublished(JObject active, string map) =>
            ReadImage(active, map, FileShare.Read | FileShare.Delete);

        internal JObject Read(JObject active, string map) => ReadImage(active, map, FileShare.Read);

        private JObject ReadImage(JObject active, string map, FileShare share)
        {
            using var stream = new FileStream(MapFile(active, map), FileMode.Open, FileAccess.Read, share);
            if (stream.Length < 67 || stream.Length > MaxBytes + 65) throw new InvalidDataException("Invalid CF6 checkpoint length");
            using var buffer = new MemoryStream();
            stream.CopyTo(buffer);
            byte[] bytes = buffer.ToArray();
            var payload = bytes.AsSpan(65);
            if (bytes[64] != 10 || Encoding.ASCII.GetString(bytes, 0, 64) != Convert.ToHexString(SHA256.HashData(payload)))
                throw new InvalidDataException("CF6 checkpoint digest mismatch");
            using var reader = new JsonTextReader(new StringReader(Utf8.GetString(payload))) { DateParseHandling = DateParseHandling.None };
            var body = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
            if (!Valid(active, map, body)) throw new InvalidDataException("CF6 checkpoint identity mismatch");
            return body;
        }

        internal JArray List(JObject active)
        {
            var result = new JArray();
            if (!Enrollment(active)) return result;
            foreach (string map in Maps)
            {
                if (!File.Exists(MapFile(active, map))) continue;
                try { Read(active, map); result.Add(map); }
                catch (Exception e) when (e is IOException || e is JsonException || e is InvalidDataException || e is DecoderFallbackException)
                { Guardian.LogManager.Log("[CF6] unreadable checkpoint " + map + ": " + e.GetType().Name); }
            }
            return result;
        }

        // Called only after the archive has verified the permanent settlement and tombstoned this run.
        internal static void Retire(string savesDirectory, JObject owner)
        {
            string slot = Str(owner?["slot"]);
            if (!SaveSlotKey.IsRunSlot(slot)) throw new InvalidDataException("Invalid checkpoint run");
            var store = new Cf6CheckpointStore(savesDirectory);
            string directory = Path.Combine(store._directory, slot);
            if (!LegacySaveImporter.CheckBackupPath(directory)) return;
            if (!Enrollment(owner)) throw new InvalidDataException("Unexpected checkpoint owner");
            foreach (string path in Directory.EnumerateFileSystemEntries(directory))
            {
                string map = Path.GetFileNameWithoutExtension(path);
                if (!IsMap(map) || path != store.MapFile(owner, map) || !LegacySaveImporter.CheckBackupPath(path))
                    throw new InvalidDataException("Unexpected checkpoint path");
                store.Read(owner, map);
                File.Delete(path);
            }
            Directory.Delete(directory);
        }
    }
}
