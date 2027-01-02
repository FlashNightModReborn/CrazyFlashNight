using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save;

/// <summary>
/// Admit a role and its linked runs as a group. The Host resolves legacy
/// sources on first use and checks settlement or interrupted entry on later opens.
/// Never seed, mutate a SOL, or select one of two different games by timestamp.
/// </summary>
internal sealed class LegacySaveImporter
{
    private readonly SaveResolutionContext context;
    private readonly SolFileLocator fp, es;
    private readonly ISolParser parser;
    private readonly string saves, profile, swf, fpJournal;
    private static readonly UTF8Encoding Utf8 = new(false, true);

    internal LegacySaveImporter(SaveResolutionContext context, SolFileLocator fpLocator, ISolParser parser,
        SolFileLocator esLocator, string fpJournalDirectory = null)
    {
        this.context = context;
        this.parser = parser;
        fp = fpLocator;
        es = esLocator;
        saves = context.Archive.SavesDir;
        profile = Path.Combine(context.ProjectRoot, "tmp", "swf2es-dev", "profile");
        swf = Path.GetFullPath(context.SwfPath, context.ProjectRoot);
        fpJournal = fpJournalDirectory ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "CF7FlashNight", "SettingsWriteJournal", SettingsCanonical.Digest(Path.GetFullPath(context.ProjectRoot).ToUpperInvariant()));
    }

    private string Legacy => SaveResolutionContext.LegacyPath(context.ProjectRoot);
    private string OldJson(string slot) => Path.Combine(Legacy, slot + ".json");
    private string Peer => Path.Combine(profile, "saves");
    private string Handoff(string slot) => Path.Combine(Legacy, ".runtime-handoff", slot);
    private string Originals(string slot) => Path.Combine(saves, ".legacy-originals", slot);

    internal bool ProtectedFolder(string folder) =>
        string.Equals(folder, Legacy, StringComparison.OrdinalIgnoreCase)
        || string.Equals(folder, profile, StringComparison.OrdinalIgnoreCase)
        || string.Equals(folder, fpJournal, StringComparison.OrdinalIgnoreCase);

    internal void ImportDisplayNames(SaveSlotCatalog catalog)
    {
        string file = Path.Combine(Legacy, SaveSlotCatalog.FileName);
        if (CheckBackupPath(catalog.CatalogPath) || !CheckBackupPath(file)) return;
        var bytes = BackupBytes(file);
        if (bytes != null && bytes.Length != 0)
            DurableFileWriter.TryCreateNewBytes(catalog.CatalogPath, bytes);
    }

    internal IEnumerable<string> Discover()
    {
        foreach (var locator in new[] { fp, es })
            foreach (var slot in locator.DiscoverSlots(swf)) yield return slot;
        foreach (var directory in new[] { Legacy, Peer })
        {
            if (!CheckBackupPath(directory)) continue;
            foreach (var pattern in new[] { "*.json", "*.tombstone" })
                foreach (var path in Directory.EnumerateFiles(directory, pattern))
                {
                    string slot = Path.GetFileNameWithoutExtension(path);
                    if (SaveSlotKey.IsValidExisting(slot)) yield return slot;
                }
        }
    }

    internal bool HasStoreTombstone(string slot) => CheckBackupPath(Path.Combine(saves, slot + ".tombstone"));

    internal bool HasLegacyTombstone(string slot) =>
        CheckBackupPath(Path.Combine(Legacy, slot + ".tombstone"))
        || CheckBackupPath(Path.Combine(Peer, slot + ".tombstone"));

    internal bool HasTombstone(string slot) => HasStoreTombstone(slot) || HasLegacyTombstone(slot);

    internal static bool IsLegacyDeletedView(JsonRoleView view) =>
        view is { Current: null } && view.Data?.Count == 1 && view.Data["deleted"] is JValue { Value: true };

    internal bool ExistsOrReserved(string slot) =>
        HasTombstone(slot) || CheckBackupPath(Path.Combine(saves, slot + ".json"))
        || CheckBackupPath(OldJson(slot)) || CheckBackupPath(Path.Combine(Peer, slot + ".json"))
        || CheckBackupPath(Originals(slot))
        || CheckBackupPath(Path.Combine(Handoff(slot), "state.json"))
        || fp.CollectSolCandidates(slot, swf).Count > 0 || es.CollectSolCandidates(slot, swf).Count > 0;

    private static void Require(bool condition, string reason)
    {
        if (!condition) throw new InvalidDataException(reason);
    }

    private static string Hash(byte[] bytes) => bytes == null ? "-" : Convert.ToHexString(SHA256.HashData(bytes));

    private static bool Exists(string path)
    {
        if (path == null) return false;
        try
        {
            var attrs = File.GetAttributes(path);
            Require((attrs & FileAttributes.ReparsePoint) == 0, "linked_path");
            return true;
        }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
    }
    internal static bool CheckBackupPath(string path)
    {
        if (path == null) return false;
        for (string parent = Path.GetDirectoryName(path); parent != null; parent = Path.GetDirectoryName(parent))
            Exists(parent);
        return Exists(path);
    }

    internal static byte[] BackupBytes(string path)
    {
        if (!CheckBackupPath(path)) return null;
        using var source = File.OpenRead(path);
        Require(source.Length <= 16 * 1024 * 1024, "backup_oversize");
        var bytes = new byte[checked((int)source.Length)];
        source.ReadExactly(bytes);
        return bytes;
    }

    internal static string PreserveBytes(string directory, byte[] bytes, string extension)
    {
        if (bytes == null) return "-";
        string digest = Hash(bytes);
        string file = Path.Combine(directory, digest + extension);
        if (!CheckBackupPath(file)) DurableFileWriter.TryCreateNewBytes(file, bytes);
        Require(BackupBytes(file) is byte[] saved && saved.AsSpan().SequenceEqual(bytes), "original_copy_unconfirmed");
        return digest;
    }

    private sealed class Sources(bool digestsOnly)
    {
        internal readonly Dictionary<string, (string Path, byte[] Bytes)> Files = new();
        internal readonly JObject Images = new();
        internal readonly Dictionary<string, string> MapFiles = new();
        internal byte[] Receipt;
        internal JObject Manifest;
        internal string Stamp;

        internal void AddMaps(string side, string directory, string slot)
        {
            string folder = Path.Combine(directory, "book-checkpoints", slot);
            if (!CheckBackupPath(folder)) return;
            foreach (string path in Directory.EnumerateFileSystemEntries(folder, "*.ckpt").Order(StringComparer.Ordinal))
            {
                string map = Path.GetFileNameWithoutExtension(path);
                Require(Cf6CheckpointStore.IsMap(map) && Path.GetFileName(path) == map + ".ckpt", "unrecognized_checkpoint");
                string key = side + "." + map;
                MapFiles.Add(key, path);
                AddDigest(key, path, Manifest, false);
                Require((string)Manifest[key] != "-", "checkpoint_disappeared");
            }
        }

        private static void AddDigest(string key, string path, JObject index, bool allowEmpty)
        {
            index[key] = "-";
            if (!CheckBackupPath(path)) return;
            using var source = File.OpenRead(path);
            Require(source.Length <= 16 * 1024 * 1024, "backup_oversize");
            Require(allowEmpty || source.Length > 0, "empty_legacy_file");
            index[key] = Convert.ToHexString(SHA256.HashData(source));
        }

        internal void Add(string key, string path, bool allowEmpty = false, JObject index = null)
        {
            index ??= Images;
            if (digestsOnly)
            {
                AddDigest(key, path, index, allowEmpty);
                return;
            }
            byte[] bytes = BackupBytes(path);
            Require(allowEmpty || bytes == null || bytes.Length > 0, "empty_legacy_file");
            Files.Add(key, (path, bytes));
            index[key] = Hash(bytes);
        }
    }

    private string Sol(SolFileLocator locator, string slot)
    {
        var hits = locator.CollectSolCandidates(slot, swf);
        Require(hits.Count <= 1, "ambiguous_sol");
        return hits.SingleOrDefault();
    }

    private string IntentDirectory => Path.Combine(profile, "SharedObjects", "SWF2ES71", "localhost",
        swf[Path.GetPathRoot(swf).Length..]);

    [ThreadStatic]
    private static ListIndex activeListScope;

    internal IDisposable BeginListScope(ListIndex index)
    {
        if (index == null) return null;
        var previous = activeListScope;
        activeListScope = index;
        return new ListScope(previous);
    }

    private sealed class ListScope(ListIndex previous) : IDisposable
    {
        private bool disposed;
        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            activeListScope = previous;
        }
    }

    // Lifetime is one FIFO list operation. This is a directory snapshot for
    // projection only. No action, migration, or grant may consume the index.
    internal sealed class ListIndex
    {
        private readonly LegacySaveImporter owner;
        private readonly ILookup<string, string> fpSol, esSol;
        private readonly HashSet<string> entries = new(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> journals = new(StringComparer.OrdinalIgnoreCase);

        internal LegacySaveImporter Owner => owner;

        internal ListIndex(LegacySaveImporter owner)
        {
            this.owner = owner;
            fpSol = Index(owner.fp);
            esSol = Index(owner.es);
            ILookup<string, string> Index(SolFileLocator locator) => locator.IndexForList(owner.swf)
                .ToLookup(path => Path.GetFileNameWithoutExtension(path), StringComparer.OrdinalIgnoreCase);
            foreach (string directory in new[] { owner.Legacy, owner.Peer, owner.saves, owner.IntentDirectory,
                         Path.Combine(owner.saves, ".history"), Path.Combine(owner.Legacy, ".runtime-handoff") })
                if (CheckBackupPath(directory)) entries.UnionWith(Directory.EnumerateFileSystemEntries(directory));
            LegacySettingsJournal.IndexForList(owner.fpJournal, journals);
            LegacySettingsJournal.IndexForList(Path.Combine(owner.profile, "SettingsWriteJournal"), journals);
        }

        internal IEnumerable<string> DiscoverSlots()
        {
            foreach (var group in fpSol)
                if (SaveSlotKey.IsValidExisting(group.Key)) yield return group.Key;
            foreach (var group in esSol)
                if (SaveSlotKey.IsValidExisting(group.Key)) yield return group.Key;
            foreach (string path in entries)
            {
                string dir = Path.GetDirectoryName(path);
                if (!string.Equals(dir, owner.Legacy, StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(dir, owner.Peer, StringComparison.OrdinalIgnoreCase)) continue;
                string ext = Path.GetExtension(path);
                if (!string.Equals(ext, ".json", StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(ext, ".tombstone", StringComparison.OrdinalIgnoreCase)) continue;
                string slot = Path.GetFileNameWithoutExtension(path);
                if (SaveSlotKey.IsValidExisting(slot)) yield return slot;
            }
        }

        internal bool HasEntry(string path) => entries.Contains(path);
        internal bool HasStoreTombstone(string slot) => entries.Contains(Path.Combine(owner.saves, slot + ".tombstone"));
        internal bool HasLegacyTombstone(string slot) =>
            entries.Contains(Path.Combine(owner.Legacy, slot + ".tombstone"))
            || entries.Contains(Path.Combine(owner.Peer, slot + ".tombstone"));

        internal bool HasJournal(string slot)
        {
            var key = new SettingsSaveContext(owner.context.ProjectRoot, owner.swf, slot);
            return journals.Contains(SettingsCanonical.Digest(key.ContextId) + ".json");
        }

        internal string ResolveSol(SolFileLocator locator, string slot)
        {
            var lookup = ReferenceEquals(locator, owner.fp) ? fpSol : esSol;
            string found = null;
            foreach (string candidate in lookup[slot])
            {
                Require(found == null, "ambiguous_sol");
                found = candidate;
            }
            return found;
        }

        // Only ordinary, unmigrated roles use the fast path. Reopen and
        // validate every present source, including both SOL namespaces.
        internal bool CanPreview(string slot)
        {
            if (entries.Contains(Path.Combine(owner.saves, slot + ".json"))
                || entries.Contains(Path.Combine(owner.saves, ".history", slot))
                || entries.Contains(Path.Combine(owner.saves, slot + ".tombstone"))
                || entries.Contains(Path.Combine(owner.Legacy, slot + ".tombstone"))
                || entries.Contains(Path.Combine(owner.Peer, slot + ".tombstone"))
                || entries.Contains(Path.Combine(owner.IntentDirectory, slot + ".sol.intent"))
                || entries.Contains(owner.Handoff(slot))) return false;
            return !HasJournal(slot);
        }

        internal bool ParallelReads => owner.parser is NativeSolParser;

        // Fingerprint for read-only projection caching of quiescent legacy files.
        // Freshly written files (< 2s) bypass the cache so rapid edits/tests never see stale data.
        internal bool TryBuildLegacyFingerprint(string slot, out string fingerprint)
        {
            fingerprint = null;
            string Present(string path) => entries.Contains(path) ? path : null;
            string fpJson = Present(owner.OldJson(slot));
            string esJson = Present(Path.Combine(owner.Peer, slot + ".json"));
            string fpSolPath, esSolPath;
            try
            {
                fpSolPath = ResolveSol(owner.fp, slot);
                esSolPath = ResolveSol(owner.es, slot);
            }
            catch (InvalidDataException)
            {
                return false;
            }
            DateTime cutoff = DateTime.UtcNow.AddSeconds(-2);
            var sb = new StringBuilder(128);
            foreach (string path in new[] { fpJson, esJson, fpSolPath, esSolPath })
            {
                if (path == null) { sb.Append("-|"); continue; }
                try
                {
                    var info = new FileInfo(path);
                    if (!info.Exists || (info.Attributes & FileAttributes.ReparsePoint) != 0
                        || info.LastWriteTimeUtc > cutoff)
                        return false;
                    sb.Append(path).Append(':').Append(info.Length).Append(':').Append(info.LastWriteTimeUtc.Ticks).Append('|');
                }
                catch (IOException) { return false; }
                catch (UnauthorizedAccessException) { return false; }
            }
            fingerprint = sb.ToString();
            return true;
        }

        internal JsonRoleView Preview(string slot)
        {
            JsonSaveStore.ValidateSlot(slot);
            string Present(string path) => entries.Contains(path) ? path : null;
            var sources = new Sources(false);
            CaptureImages(sources, Present(owner.OldJson(slot)), Present(Path.Combine(owner.Peer, slot + ".json")),
                fpSol[slot].SingleOrDefault(), esSol[slot].SingleOrDefault(), false);
            Stamp(sources);
            return owner.PreviewLegacy(slot, sources);
        }
    }

    private static void CaptureImages(Sources sources, string fpJson, string esJson, string fpSol, string esSol, bool allowEmpty)
    {
        sources.Add("fpJson", fpJson, allowEmpty);
        sources.Add("esJson", esJson, allowEmpty);
        sources.Add("fpSol", fpSol, allowEmpty);
        sources.Add("esSol", esSol, allowEmpty);
        sources.Manifest = new JObject(sources.Images) { ["handoff"] = Hash(sources.Receipt) };
    }

    private static void Stamp(Sources sources) =>
        sources.Stamp = sources.Manifest.Properties().All(p => (string)p.Value == "-") ? ""
            : Hash(Utf8.GetBytes(sources.Manifest.ToString(Formatting.None)));

    private Sources Capture(string slot, bool digestsOnly = false, bool allowTombstone = false)
    {
        JsonSaveStore.ValidateSlot(slot);
        var scope = digestsOnly && activeListScope != null && ReferenceEquals(activeListScope.Owner, this)
            ? activeListScope : null;
        var intent = Path.Combine(IntentDirectory, slot + ".sol.intent");
        Require(!(scope != null ? scope.HasEntry(intent) : CheckBackupPath(intent)), "legacy_sol_pending");
        Require(!(scope != null ? scope.HasStoreTombstone(slot) : HasStoreTombstone(slot)), "legacy_deleted");
        bool deleted = scope != null ? scope.HasLegacyTombstone(slot) : HasLegacyTombstone(slot);
        Require(allowTombstone || !deleted, "legacy_deleted");
        if (scope == null || scope.HasJournal(slot))
        {
            var key = new SettingsSaveContext(context.ProjectRoot, swf, slot);
            LegacySettingsJournal.Check(fpJournal, key);
            LegacySettingsJournal.Check(Path.Combine(profile, "SettingsWriteJournal"), key);
        }
        byte[] receipt = scope != null && !scope.HasEntry(Handoff(slot))
            ? null : BackupBytes(Path.Combine(Handoff(slot), "state.json"));
        var sources = new Sources(digestsOnly) { Receipt = receipt };
        // A removed marker can leave an empty original behind. Digest checks
        // still compare it with the preserved manifest. Live imports reject it.
        bool allowEmpty = deleted || (digestsOnly && allowTombstone);
        string fpJson = scope != null ? (scope.HasEntry(OldJson(slot)) ? OldJson(slot) : null) : OldJson(slot);
        string esJsonPath = Path.Combine(Peer, slot + ".json");
        string esJson = scope != null ? (scope.HasEntry(esJsonPath) ? esJsonPath : null) : esJsonPath;
        string fpSol = scope != null ? scope.ResolveSol(fp, slot) : Sol(fp, slot);
        string esSol = scope != null ? scope.ResolveSol(es, slot) : Sol(es, slot);
        CaptureImages(sources, fpJson, esJson, fpSol, esSol, allowEmpty);
        // The old handoff certifies only the four role files. Bind each old
        // map to the imported child independently of its live checkpoint copy.
        if (deleted)
        {
            sources.Add("fpTombstone", Path.Combine(Legacy, slot + ".tombstone"), allowEmpty: true, index: sources.Manifest);
            sources.Add("esTombstone", Path.Combine(Peer, slot + ".tombstone"), allowEmpty: true, index: sources.Manifest);
            Require((string)sources.Manifest["fpTombstone"] != "-" || (string)sources.Manifest["esTombstone"] != "-",
                "source_changed");
        }
        if (SaveSlotKey.IsRunSlot(slot))
        {
            sources.AddMaps("fp", Legacy, slot);
            sources.AddMaps("es", Peer, slot);
        }
        Stamp(sources);
        return sources;
    }

    // A committed role can outlive a cache. A changed or additional legacy
    // source is never treated as a cache eviction. A pending first publication
    // requires every original to remain in place as well as its backup.
    internal bool Matches(string slot, string stamp, bool committed)
    {
        var live = Capture(slot, digestsOnly: true, allowTombstone: true);
        if (live.Stamp == stamp && (committed || stamp == "")) return true;
        if (!committed && live.Stamp != stamp) return false;
        static bool Digest(string value) => value is { Length: 64 } && value.All(char.IsAsciiHexDigitUpper);
        if (!Digest(stamp)) return false;
        string directory = Originals(slot);
        byte[] bytes = BackupBytes(Path.Combine(directory, stamp + ".json"));
        if (bytes == null || bytes.Length > 8192 || Hash(bytes) != stamp) return false;
        var manifest = JsonSaveSnapshot.ParseBusinessBytes(bytes);
        if (live.Manifest.Properties().Any(p => manifest.Property(p.Name) == null)) return false;
        bool allowEmpty = manifest.ContainsKey("fpTombstone") || manifest.ContainsKey("esTombstone");
        var verified = new HashSet<string>();
        foreach (var original in manifest.Properties())
        {
            if (original.Value.Type != JTokenType.String) return false;
            string digest = (string)original.Value;
            string current = (string)live.Manifest[original.Name];
            if (current != null && current != "-" && current != digest) return false;
            if (digest == "-" || !verified.Add(digest)) continue;
            if (!Digest(digest)) return false;
            string path = Path.Combine(directory, digest + ".bak");
            if (!CheckBackupPath(path)) return false;
            using var file = File.OpenRead(path);
            if ((!allowEmpty && file.Length == 0) || file.Length > 16 * 1024 * 1024
                || Convert.ToHexString(SHA256.HashData(file)) != digest)
                return false;
        }
        return true;
    }

    private SolParseResult ParseSol(string path, byte[] bytes)
    {
        Require(CheckBackupPath(path), "sol_changed");
        using var stream = File.OpenRead(path);
        Require(Convert.ToHexString(SHA256.HashData(stream)) == Hash(bytes), "sol_changed");
        return parser?.Parse(path);
    }

    private JObject ReadSol(string path, byte[] bytes)
    {
        var parsed = ParseSol(path, bytes);
        var so = parsed?.ReturnCode == SolParseResult.RC_OK ? parsed.Data : null;
        Require(so != null && (so["_deleted"] == null || so["_deleted"] is JValue { Value: false }), "invalid_or_deleted_sol");
        var data = so["test"] as JObject;
        Require(data != null && data.Property("_store") == null, "invalid_sol");
        NormalizeMaps(data, so);
        if (data["version"] is JValue { Value: "2.6" }) so["test"] = data = Legacy26.Upgrade(data);
        Require(SaveMigrator.TryNormalizeFlushed(so), "invalid_sol");
        return data;
    }

    // An empty AMF table can emerge as either container type. Only these
    // schema fields are maps. Preserve non-empty arrays for validation.
    internal static void NormalizeMaps(JObject data, JObject sol = null)
    {
        SaveMigrator.CleanLegacyContainers(data, sol);
        static void Map(JObject owner, string key)
        {
            if (owner?[key] is not JArray array) return;
            Require(array.Count == 0, "invalid_map");
            owner[key] = new JObject();
        }
        Map(data, "ext");
        foreach (var token in SaveMigrator.NamedMaps(data))
            if (token is JArray { Count: 0 }) token.Replace(new JObject());
        Map(data, "infrastructure");
        Map(data["inventory"] as JObject, "装备栏");
        Map(data["collection"] as JObject, "材料");
        Map(data["collection"] as JObject, "情报");
        // The established SOL migrator handles older indexed task formats.
        if (sol != null) return;
        Map(data["tasks"] as JObject, "tasks_finished");
        Map(data["tasks"] as JObject, "task_chains_progress");
        SaveMigrator.NormalizeKnownEmptyArrays(data);
    }

    // Old SaveManager stored a live reference to killStats in the SharedObject,
    // but serialized the JSON shadow immediately. Quitting in a CF6 map could
    // flush later kills without changing lastSaved or any other game state.
    // Accept only a complete, monotone counter update in that exact save.
    private static bool SameCf6FlushWithLaterKills(JObject shadow, JObject sol)
    {
        if (shadow["lastSaved"] is not JValue { Value: string clock }
            || !DateTime.TryParseExact(clock, "yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out _)
            || shadow["ext"]?["bookRun"] is not JObject run
            || !JToken.DeepEquals(run["outcome"], "active") || !JToken.DeepEquals(run["started"], true)
            || !SettingsCanonical.Integer(run["v"], 1, 1, true, out _)
            || !SettingsCanonical.Integer(run["clockVersion"], 1, 1, true, out _)
            || !SettingsCanonical.Integer(run["playTimeMs"], 0, SettingsCanonical.MaxSafeInteger, true, out _)
            || shadow["others"]?["击杀统计"] is not JObject before
            || sol["others"]?["击杀统计"] is not JObject after) return false;

        static bool Counters(JObject stats, out Dictionary<string, long> counts, out long total)
        {
            counts = new(StringComparer.Ordinal);
            if (!SettingsCanonical.Integer(stats["total"], 0, SettingsCanonical.MaxSafeInteger, true, out total)
                || stats["byType"] is not JObject byType) return false;
            long remaining = total;
            foreach (var entry in byType.Properties())
            {
                if (string.IsNullOrWhiteSpace(entry.Name)
                    || !SettingsCanonical.Integer(entry.Value, 1, remaining, true, out long n)) return false;
                counts.Add(entry.Name, n);
                remaining -= n;
            }
            return remaining == 0;
        }

        if (!Counters(before, out var old, out long previous) || !Counters(after, out var next, out long current)
            || current <= previous || old.Any(p => next.GetValueOrDefault(p.Key) < p.Value)) return false;
        var advanced = (JObject)shadow.DeepClone();
        advanced["others"]["击杀统计"]["total"] = after["total"].DeepClone();
        advanced["others"]["击杀统计"]["byType"] = after["byType"].DeepClone();
        // This keeps dropPRD, the save clock, child identity and every asset in the comparison.
        return JsonSaveSnapshot.SameValue(advanced, sol);
    }

    private JObject Select(string slot, Sources sources, bool permitRepair = false, JObject enrollment = null)
    {
        var copies = new Dictionary<string, JObject>();
        var damaged = new HashSet<string>();
        foreach (var (key, file) in sources.Files)
        {
            if (file.Bytes == null) continue;
            var data = key.EndsWith("Sol", StringComparison.Ordinal) ? ReadSol(file.Path, file.Bytes) : JsonSaveSnapshot.ParseBusinessBytes(file.Bytes);
            NormalizeMaps(data);
            Require(SettingsRecoveryGate.SupportsReceipt(data), SettingsRecoveryGate.UnsupportedReceipt);
            Require(SaveMigrator.ValidateResolvedSnapshot(data), "legacy_damaged");
            SaveMigrator.FillMissingMainProgress((JObject)data["tasks"]["task_chains_progress"], data["3"]);
            if (SaveCorruptionScanner.Scan(data).Total > 0) damaged.Add(key);
            copies.Add(key, data);
        }
        if (sources.Receipt != null)
        {
            var receipt = JsonSaveSnapshot.ParseBusinessBytes(sources.Receipt);
            string owner = (string)receipt["owner"];
            string side = owner == "fp20" ? "fpJson" : "esJson";
            Require(receipt.Count == 7 && receipt["schema"]?.Type == JTokenType.Integer && (long)receipt["schema"] == 1
                && (string)receipt["slot"] == slot && owner is "fp20" or "swf2es"
                && (string)receipt["phase"] is "commit" or "begin" && receipt["generation"]?.Type == JTokenType.Integer
                && (long)receipt["generation"] > 0 && JToken.DeepEquals(receipt["images"], sources.Images)
                && (string)receipt["sha256"] == (string)sources.Images[side] && copies.ContainsKey(side), "handoff_conflict");
            Require(permitRepair || !damaged.Contains(side), "legacy_damaged");
            return copies[side];
        }
        // Only the parent admission path supplies an enrollment. It still has
        // to verify the run and every checkpoint before publishing either head.
        if (copies.Count == 2 && damaged.Count == 0 && SaveSlotKey.IsRunSlot(slot)
            && JToken.DeepEquals(enrollment?["bookId"], "cf6-sting")
            && SettingsCanonical.Integer(enrollment["v"], 1, 1, true, out _))
        {
            string side = copies.ContainsKey("esJson") ? "es" : "fp";
            if (copies.TryGetValue(side + "Json", out var shadow) && copies.TryGetValue(side + "Sol", out var sol)
                && sources.MapFiles.Keys.Any(k => k.StartsWith(side + ".", StringComparison.Ordinal))
                && SameCf6FlushWithLaterKills(shadow, sol)) return sol;
        }
        static bool HasDamagedStamp(JToken token) =>
            token?.Type == JTokenType.String && ((string)token).Contains(SaveCorruptionScanner.FFFD);
        var chosen = copies.Values.FirstOrDefault();
        foreach (var candidate in copies.Values.Skip(1))
        {
            // Only the clock of the save operation may differ. Never
            // reconcile actual game progress by choosing a newer timestamp.
            Require(HasDamagedStamp(chosen["lastSaved"]) == HasDamagedStamp(candidate["lastSaved"]),
                "legacy_progress_conflict");
            candidate["lastSaved"] = chosen["lastSaved"].DeepClone();
            Require(JsonSaveSnapshot.SameValue(chosen, candidate), "legacy_progress_conflict");
        }
        Require(permitRepair || damaged.Count == 0, "legacy_damaged");
        return chosen;
    }

    private static string RawText(byte[] bytes)
    {
        try { return Utf8.GetString(bytes); }
        catch (DecoderFallbackException) { return null; }
    }

    private static JObject ExportJson(byte[] bytes)
    {
        var item = new JObject { ["sha256"] = Hash(bytes) };
        string text = RawText(bytes);
        if (text == null) item["base64"] = Convert.ToBase64String(bytes);
        else
        {
            try
            {
                using var document = System.Text.Json.JsonDocument.Parse(text.TrimStart('\uFEFF'),
                    new System.Text.Json.JsonDocumentOptions { AllowDuplicateProperties = false });
                // Preserve number spelling and date-like strings in the original JSON.
                item["data"] = new JRaw(document.RootElement.GetRawText());
            }
            catch (System.Text.Json.JsonException) { item["rawText"] = text; }
        }
        return item;
    }

    private JObject ExportSol(string path, byte[] bytes)
    {
        var item = new JObject { ["sha256"] = Hash(bytes) };
        SolParseResult parsed = null;
        try { parsed = ParseSol(path, bytes); }
        catch (Exception) { /* Retain the captured bytes even if the source or parser failed. */ }
        if (parsed is { ReturnCode: SolParseResult.RC_OK, Data: not null }) item["data"] = parsed.Data;
        else
        {
            if (parser != null) item["parseReturnCode"] = parsed?.ReturnCode ?? SolParseResult.RC_PARSE_ERROR;
            item["base64"] = Convert.ToBase64String(bytes);
        }
        return item;
    }

    // Export can inspect conflicting or unreadable sources without acquiring a
    // writer lease, creating a backup, or treating those sources as admissible.
    internal string ReadRawForExport(string slot)
    {
        JsonSaveStore.ValidateSlot(slot);
        Require(!HasTombstone(slot), "legacy_deleted");
        var inputs = new Sources(false) { Receipt = BackupBytes(Path.Combine(Handoff(slot), "state.json")) };
        inputs.Add("fpJson", OldJson(slot), allowEmpty: true);
        inputs.Add("esJson", Path.Combine(Peer, slot + ".json"), allowEmpty: true);
        var fpPaths = fp.CollectSolCandidates(slot, swf).Order(StringComparer.Ordinal).ToArray();
        var esPaths = es.CollectSolCandidates(slot, swf).Order(StringComparer.Ordinal).ToArray();
        int solCount = fpPaths.Length + esPaths.Length;
        var json = inputs.Files.Where(p => p.Value.Bytes != null).ToArray();
        if (json.Length == 0 && solCount == 0) return null;

        if (fpPaths.Length <= 1 && esPaths.Length <= 1)
        {
            inputs.Add("fpSol", fpPaths.SingleOrDefault(), allowEmpty: true);
            inputs.Add("esSol", esPaths.SingleOrDefault(), allowEmpty: true);
            if (json.Length == 1 && RawText(json[0].Value.Bytes) is { Length: > 0 } text)
            {
                if (solCount == 0) return text;
                try
                {
                    if (inputs.Files.Count(p => p.Value.Bytes != null) == solCount + 1
                        && Select(slot, inputs, permitRepair: true) != null) return text;
                }
                catch (Exception) { /* No agreement. Export every source below. */ }
            }
        }

        var sources = new JObject();
        foreach (var (key, file) in json) sources[key] = ExportJson(file.Bytes);
        void AddSols(string key, string[] paths)
        {
            if (paths.Length == 0) return;
            var items = new JArray();
            foreach (var path in paths)
            {
                var bytes = inputs.Files.TryGetValue(key, out var captured) ? captured.Bytes : BackupBytes(path);
                Require(bytes != null, "sol_changed");
                items.Add(ExportSol(path, bytes));
            }
            sources[key] = items.Count == 1 ? items[0] : items;
        }
        AddSols("fpSol", fpPaths);
        AddSols("esSol", esPaths);
        if (inputs.Receipt != null) sources["handoff"] = ExportJson(inputs.Receipt);
        return new JObject
        {
            ["_rawExport"] = new JObject { ["schema"] = 1, ["slot"] = slot, ["kind"] = "legacy_raw_export" },
            ["sources"] = sources
        }.ToString(Formatting.None);
    }

    // No shadow can replace a missing or invalid committed head.
    internal bool IsMigrated(JsonSaveStore store, string slot) => Migrated(store, slot);
    private bool Migrated(JsonSaveStore store, string slot, bool withdrawUnpublished = false) =>
        store.HasHistory(slot, withdrawUnpublished) || CheckBackupPath(Path.Combine(saves, slot + ".json"));

    private static string Token(string slot, Sources sources) => Hash(Utf8.GetBytes(slot + "|" + sources.Stamp));

    internal JsonRoleView Preview(JsonSaveStore store, string slot, bool includeDeleted = false)
    {
        JsonSaveStore.ValidateSlot(slot);
        if (Migrated(store, slot)) return JsonRoleView.From(store.Read(slot, includeDeleted: includeDeleted));
        if (includeDeleted && HasLegacyTombstone(slot) && !HasStoreTombstone(slot))
        {
            var deleted = Capture(slot, allowTombstone: true);
            Require(deleted.Manifest.ContainsKey("fpTombstone"), "source_changed");
            return new(slot, new JObject { ["deleted"] = true }, Token(slot, deleted), null);
        }
        return PreviewLegacy(slot, Capture(slot));
    }

    private JsonRoleView PreviewLegacy(string slot, Sources sources)
    {
        var data = Select(slot, sources, permitRepair: true);
        if (data == null) throw new FileNotFoundException("slot_absent");
        return new(slot, data, Token(slot, sources), null);
    }

    private sealed record Candidate(string Slot, JObject Data, Sources Inputs, JsonSaveSnapshot Current);

    internal JsonSaveSnapshot AdmitDeleted(JsonSaveStore store, string slot, string expected, Func<bool> authorized)
    {
        JsonSaveStore.ValidateSlot(slot);
        Require(!SaveSlotKey.IsRunSlot(slot), "invalid_permanent_slot");
        store.ResolvePendingPublication(slot);
        if (Migrated(store, slot, withdrawUnpublished: true))
        {
            var existing = store.Read(slot, reconcileHistory: true, includeDeleted: true);
            Require(existing.Deleted && existing.Digest == expected, "baseline_changed");
            return existing;
        }
        Require(HasLegacyTombstone(slot) && !HasStoreTombstone(slot), "legacy_deleted");
        var sources = Capture(slot, allowTombstone: true);
        Require(sources.Manifest.ContainsKey("fpTombstone") && expected != null && expected == Token(slot, sources),
            "baseline_changed");
        using var lease = Lease(slot);
        bool Unchanged() => Capture(slot, digestsOnly: true, allowTombstone: true).Stamp == sources.Stamp;
        Require(Unchanged(), "source_changed");
        Preserve(slot, sources);
        string id = JsonSaveStore.NewSaveId();
        var request = new JsonSaveRequest(slot, id, 0, "import." + id, "delete", "legacy." + id, 1,
            "", JsonSaveStore.DeletedData);
        var result = store.ImportDeleted(request, sources.Stamp, () => (authorized?.Invoke() ?? true) && Unchanged());
        Require(result.Status == "confirmed", "legacy_import_unconfirmed");
        return store.Read(slot, includeDeleted: true);
    }

    private Candidate Inspect(JsonSaveStore store, string slot, bool fresh = false, string expected = null,
        JObject repair = null, JObject enrollment = null)
    {
        JsonSaveStore.ValidateSlot(slot);
        store.ResolvePendingPublication(slot);
        if (Migrated(store, slot, withdrawUnpublished: true))
        {
            var snapshot = store.Read(slot, reconcileHistory: true);
            Require(!fresh, "slot_exists");
            Require(repair == null && (expected == null || expected == snapshot.Digest), "baseline_changed");
            return new(slot, snapshot.BusinessData(), null, snapshot);
        }
        var sources = Capture(slot);
        Require(expected == null || expected == Token(slot, sources), "baseline_changed");
        var candidate = Select(slot, sources, repair != null, enrollment);
        if (candidate == null)
        {
            Require(!CheckBackupPath(Originals(slot)) && !CheckBackupPath(Path.Combine(Handoff(slot), "originals"))
                && !CheckBackupPath(Path.Combine(Handoff(slot), "history")), "legacy_recovery_required");
            if (!fresh) throw new FileNotFoundException("slot_absent");
            return null;
        }
        Require(!fresh, "slot_exists");
        if (repair != null)
        {
            Require(expected != null && SaveCorruptionScanner.Scan(candidate).Total > 0
                && SaveMigrator.ValidateResolvedSnapshot(repair) && SaveCorruptionScanner.Scan(repair).Total == 0,
                "invalid_repair");
            candidate = repair;
        }
        return new(slot, candidate, sources, null);
    }

    private FileStream Lease(string slot)
    {
        string lockPath = Path.Combine(Handoff(slot), "writer.lock");
        CheckBackupPath(lockPath);
        Directory.CreateDirectory(Handoff(slot));
        return File.Open(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
    }

    private bool Unchanged(JsonSaveStore store, Candidate item)
    {
        if (item.Current != null) return store.Read(item.Slot) == item.Current;
        var observed = Capture(item.Slot, digestsOnly: true);
        return observed.Stamp == item.Inputs.Stamp;
    }

    private void Preserve(string slot, Sources sources)
    {
        string originals = Originals(slot);
        CheckBackupPath(originals);
        Directory.CreateDirectory(originals);
        foreach (var file in sources.Files.Values) PreserveBytes(originals, file.Bytes, ".bak");
        foreach (var (key, file) in sources.MapFiles)
            Require(PreserveBytes(originals, BackupBytes(file), ".bak") == (string)sources.Manifest[key],
                "legacy_checkpoint_changed");
        PreserveBytes(originals, sources.Receipt, ".bak");
        PreserveBytes(originals, Utf8.GetBytes(sources.Manifest.ToString(Formatting.None)), ".json");
    }

    private JsonSaveSnapshot Import(JsonSaveStore store, Candidate item, Func<bool> authorized = null)
    {
        if (item.Current != null) return item.Current;
        var (slot, candidate, sources, _) = item;
        string id = JsonSaveStore.NewSaveId();
        var request = new JsonSaveRequest(slot, id, 0, "import." + id, "import", "legacy." + id, 1,
            "", candidate.ToString(Formatting.None));
        var result = store.ImportVerified(request, sources.Stamp,
            () => (authorized?.Invoke() ?? true) && Unchanged(store, item));
        Require(result.Status == "confirmed", "legacy_import_unconfirmed");
        return store.Read(slot);
    }

    // Old profiles have separate checkpoint directories. Read and validate
    // their bytes under a reader lease; never choose between conflicting maps.
    private void Checkpoints(JObject active, bool importing, Dictionary<string, byte[]> copies)
    {
        string run = (string)active["slot"];
        string main = Path.Combine(saves, "book-checkpoints", run);
        foreach (string directory in new[] { saves, Legacy, Peer })
        {
            // On the second pass verify each imported map against the copy
            // that just landed. Subsequent sessions validate each live map on use.
            if (!importing && directory == saves) continue;
            string folder = Path.Combine(directory, "book-checkpoints", run);
            if (!CheckBackupPath(folder)) continue;
            var checkpoints = new Cf6CheckpointStore(directory);
            foreach (var path in Directory.EnumerateFileSystemEntries(folder, "*.ckpt"))
            {
                string map = Path.GetFileNameWithoutExtension(path);
                Require(Cf6CheckpointStore.IsMap(map) && CheckBackupPath(path), "unrecognized_checkpoint");
                using var file = File.OpenRead(path);
                checkpoints.Read(active, map);
                if (directory == saves) continue;
                string target = Path.Combine(main, map + ".ckpt");
                var peer = BackupBytes(path);
                var local = BackupBytes(target);
                if (local == null && importing) copies.TryGetValue(target, out local);
                if (local != null) Require(local.AsSpan().SequenceEqual(peer), "checkpoint_conflict");
                else
                {
                    Require(importing, "legacy_checkpoint_changed");
                    copies.Add(target, peer);
                }
            }
        }
    }

    // The only recoverable missing child is an interrupted first entry.
    // A prior publication, recovery evidence or an inaccessible source is not absence.
    internal void RequireUnusedRun(JsonSaveStore store, string run)
    {
        Require(!ExistsOrReserved(run) && Inspect(store, run, fresh: true) == null, "entry_child_reserved");
        foreach (var directory in new[] { saves, Legacy, Peer })
            Require(!CheckBackupPath(Path.Combine(directory, "book-checkpoints", run)), "entry_checkpoint_exists");
    }

    private static JsonSaveSnapshot PrepareRefund(JsonSaveStore store, Candidate parent, JObject active)
    {
        var current = parent.Current;
        var prior = store.ListHistory(current).FirstOrDefault();
        CheckEntry(prior, current.Request, parent.Data, active, refund: true);
        return prior;
    }

    // The same proof must pass before charging the parent and after a crash
    // between that publication and creation of the child.
    internal static void CheckEntry(JsonSaveSnapshot prior, JsonSaveRequest request,
        JObject data, JObject active, bool refund = false)
    {
        var operation = request.OperationId;
        string run = (string)active["slot"];
        string key = (string)active["bookId"] == "wasteland-recruit" ? "wastelandRecruit" : "bookshelf";
        Require(request.Kind == "transition" && request.Patch == ""
            && operation.StartsWith("entry.", StringComparison.Ordinal) && !string.IsNullOrWhiteSpace(operation[6..])
            && JToken.DeepEquals(active["entryOperation"], operation)
            && (active["reloaded"]?.Type is null or JTokenType.Null || JToken.DeepEquals(active["reloaded"], false)), "invalid_entry");
        long Integer(JToken token)
        {
            Require(SettingsCanonical.Integer(token, 0, SettingsCanonical.MaxSafeInteger, true, out var n),
                "invalid_entry_number");
            return n;
        }
        Require(prior != null && prior.SaveId == request.SaveId && prior.Rev == request.BaseRev,
            "entry_history_missing");
        var before = prior.BusinessData();
        var ext = (JObject)data["ext"];
        var state = (JObject)ext[key];
        var oldState = before["ext"]?[key] as JObject;
        Require(oldState?["active"]?.Type is null or JTokenType.Null
            && !JsonRole.Enrollments(request.Slot, before).Any(a => (string)a["slot"] == run),
            "entry_already_active");
        foreach (string name in new[] { "lastRun", "lastTrialRecord", "history", "routes" })
            Require(JsonSaveSnapshot.SameValue(state[name], oldState?[name]), "entry_settled");
        long cost = Integer(active["entryCost"]);
        long original = Integer(before["0"]?[2]);
        Require(original - Integer(data["0"]?[2]) == cost, "entry_cost_mismatch");
        var restored = (JArray)data["0"].DeepClone();
        restored[2] = original;
        Require(JsonSaveSnapshot.SameValue(before["0"], restored), "entry_assets_changed");
        foreach (string name in new[] { "1", "inventory", "collection" })
            Require(JsonSaveSnapshot.SameValue(before[name], data[name]), "entry_assets_changed");
        var inbox = ext["rewardInbox"] as JObject;
        var priorInbox = before["ext"]?["rewardInbox"] as JObject;
        var receipt = inbox?["lastCommit"] as JObject;
        long revision = Integer(inbox?["commitRevision"]);
        Require(Integer(inbox["v"]) == 2 && revision < SettingsCanonical.MaxSafeInteger
            && Integer(receipt?["afterRevision"]) == revision && Integer(receipt["beforeRevision"]) == revision - 1
            && JToken.DeepEquals(receipt["operationId"], operation)
            && JToken.DeepEquals(receipt["fingerprint"], "book.entry|" + run)
            && JToken.DeepEquals(receipt["result"], new JObject { ["success"] = true }), "entry_receipt_mismatch");
        if (JsonSaveSnapshot.SameValue(priorInbox?["v"], 2))
        {
            Require(Integer(priorInbox["commitRevision"]) == revision - 1, "entry_revision_mismatch");
            foreach (string name in new[] { "storeId", "sequence", "entries", "choiceOffers", "legacy" })
                Require(JsonSaveSnapshot.SameValue(priorInbox[name], inbox[name]), "entry_reward_changed");
        }
        else Require(revision == 1 && Integer(inbox["sequence"]) == 0
            && inbox["entries"] is JContainer { Count: 0 }, "entry_reward_changed");
        if (!refund) return;
        data["0"][2] = original;
        state.Remove("active");
        inbox["commitRevision"] = revision + 1;
        inbox["lastCommit"] = new JObject
        {
            ["operationId"] = "refund." + operation, ["fingerprint"] = "book.refund|" + run,
            ["beforeRevision"] = revision, ["afterRevision"] = revision + 1,
            ["result"] = new JObject { ["success"] = true, ["refunded"] = cost }
        };
    }

    internal JsonSaveSnapshot Admit(JsonSaveStore store, string slot, bool fresh, string expected = null,
        JObject repair = null, Func<bool> authorized = null, Func<bool> recoverEntry = null)
    {
        var parent = Inspect(store, slot, fresh, expected, repair);
        if (parent == null) return null;
        var children = new List<Candidate>();
        var copies = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        var enrollments = JsonRole.Enrollments(slot, parent.Data).ToArray();
        JsonSaveSnapshot refundPrior = null;
        string unusedRun = null;
        foreach (var active in enrollments)
        {
            Candidate child;
            try { child = Inspect(store, (string)active["slot"], enrollment: active); }
            catch (InvalidDataException e) when (e.Message == "legacy_progress_conflict"
                && JToken.DeepEquals(active["bookId"], "cf6-sting"))
            {
                throw new InvalidDataException("cf6_progress_conflict", e);
            }
            catch (FileNotFoundException e) when (e.Message == "slot_absent" && parent.Current != null
                && recoverEntry != null && refundPrior == null)
            {
                unusedRun = (string)active["slot"];
                RequireUnusedRun(store, unusedRun);
                refundPrior = PrepareRefund(store, parent, active);
                continue;
            }
            JsonRole.Verify(active, child.Data, legacyPair: parent.Inputs != null && child.Inputs != null);
            if (parent.Current == null || child.Current == null) Checkpoints(active, true, copies);
            children.Add(child);
        }
        var missing = new List<string>();
        foreach (var receipt in JsonRole.Settled(parent.Data))
        {
            string run = (string)receipt["runId"];
            if (HasTombstone(run)) continue;
            Candidate child;
            try { child = Inspect(store, run); }
            catch (FileNotFoundException e) when (e.Message == "slot_absent" && parent.Inputs != null)
            {
                // The old bookshelf could settle a missing child as abandoned.
                // Keep that record, without a refund, reward or invented run.
                RequireUnusedRun(store, run);
                JsonRole.ReleaseAbandonedCursor(parent.Data, receipt);
                missing.Add(run);
                continue;
            }
            JsonRole.VerifySettlement(slot, receipt, child.Data);
            children.Add(child);
        }
        var group = children.Append(parent).ToArray();
        if (refundPrior != null)
        {
            Require(group.All(i => i.Current != null) && copies.Count == 0, "entry_group_incomplete");
            using var lease = Lease(unusedRun);
            var current = parent.Current;
            bool Allowed()
            {
                RequireUnusedRun(store, unusedRun);
                return recoverEntry() && store.ListHistory(current).FirstOrDefault() == refundPrior
                    && children.All(item => Unchanged(store, item));
            }
            var request = new JsonSaveRequest(slot, current.SaveId, current.Rev, "refund." + current.Digest,
                "book", "refund." + current.Request.OperationId, 1, "", parent.Data.ToString(Formatting.None));
            var proof = store.Commit(request, Allowed, current.Digest);
            Require(proof.Status == "confirmed", "entry_refund_unconfirmed");
            return store.Read(slot);
        }
        if (group.All(i => i.Current != null)) return parent.Current;
        var leases = new List<FileStream>();
        try
        {
            foreach (string id in group.Select(i => i.Slot).Concat(missing).Order(StringComparer.Ordinal))
                leases.Add(Lease(id));
            foreach (var item in group)
            {
                Require(Unchanged(store, item), "source_changed");
                if (item.Inputs != null) Preserve(item.Slot, item.Inputs);
            }
            foreach (var (file, bytes) in copies)
            {
                CheckBackupPath(file);
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                DurableFileWriter.TryCreateNewBytes(file, bytes);
                Require(bytes.AsSpan().SequenceEqual(BackupBytes(file)), "checkpoint_copy_unconfirmed");
            }
            // A crash after a child publication is retryable. Only admission
            // through the parent is exposed, and every retry checks the group.
            var published = children.Select(i => Import(store, i)).ToArray();
            foreach (var active in enrollments) Checkpoints(active, false, copies);
            foreach (var image in published) Require(store.Read(image.Slot) == image, "child_changed");
            var result = Import(store, parent, () =>
            {
                foreach (string run in missing) RequireUnusedRun(store, run);
                return authorized?.Invoke() ?? true;
            });
            Require(store.Read(slot) == result, "parent_changed");
            return result;
        }
        finally { foreach (var lease in leases) lease.Dispose(); }
    }
}
