using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save;

internal readonly record struct BookConflictInfo(
    string Code,
    string OriginSlot,
    string RunSlot,
    string BookId,
    string RouteId);

/// <summary>
/// Admit a role and its linked runs as a group. The Host resolves legacy
/// sources on first use and checks settlement or interrupted entry on later opens.
/// Never seed, mutate a SOL, or select one of two different games by timestamp.
/// </summary>
internal sealed class LegacySaveImporter
{
    internal const string BookConflictCodeKey = "cf7.bookConflict.code";
    internal const string BookConflictOriginSlotKey = "cf7.bookConflict.originSlot";
    internal const string BookConflictRunSlotKey = "cf7.bookConflict.runSlot";
    internal const string BookConflictBookIdKey = "cf7.bookConflict.bookId";
    internal const string BookConflictRouteIdKey = "cf7.bookConflict.routeId";

    internal static InvalidDataException CreateBookProgressConflict(string code, string originSlot, string runSlot,
        string bookId, string routeId, Exception innerException = null)
    {
        var ex = new InvalidDataException(code, innerException);
        ex.Data[BookConflictCodeKey] = code ?? "";
        ex.Data[BookConflictOriginSlotKey] = originSlot ?? "";
        ex.Data[BookConflictRunSlotKey] = runSlot ?? "";
        ex.Data[BookConflictBookIdKey] = bookId ?? "";
        ex.Data[BookConflictRouteIdKey] = routeId ?? "";
        return ex;
    }

    internal static bool TryGetBookConflict(Exception ex, out BookConflictInfo info)
    {
        if (ex is InvalidDataException && ex.Data[BookConflictCodeKey] is string code && code.Length > 0)
        {
            info = new BookConflictInfo(
                code,
                ex.Data[BookConflictOriginSlotKey] as string ?? "",
                ex.Data[BookConflictRunSlotKey] as string ?? "",
                ex.Data[BookConflictBookIdKey] as string ?? "",
                ex.Data[BookConflictRouteIdKey] as string ?? "");
            return true;
        }
        info = default;
        return false;
    }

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
    private string EsJournal => Path.Combine(profile, "SettingsWriteJournal");

    internal bool ProbeGlobalSettingsJournals(out string error)
    {
        if (!LegacySettingsJournal.ProbeGlobal(fpJournal, out error)) return false;
        if (!LegacySettingsJournal.ProbeGlobal(EsJournal, out error)) return false;
        error = null;
        return true;
    }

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

    private static readonly HashSet<string> NonRoleConfigStems = new(StringComparer.OrdinalIgnoreCase)
    {
        "config", "settings", "prefs", "user_prefs", "user-prefs",
        "launcher_config", "launcher-config", "manifest", "contexts", "state",
        "package", "package-lock", "tsconfig",
        "repair_dictionary", "repair-dictionary", "material_dictionary", "material-dictionary",
        "slot_display_names", "slot-display-names", "display_names", "display-names"
    };

    private static readonly string[] SaveJsonMarkers =
    {
        "version", "0", "inventory", "tasks", "pets", "shop", "lastSaved", "_store", "deleted"
    };

    // Skip obvious non-role metadata/config JSONs sitting next to legacy saves,
    // without ever hiding truncated/corrupt role saves or any file carrying save markers.
    private static bool IsObviousNonRoleConfigJson(string path, string slot)
    {
        try
        {
            using var stream = File.OpenRead(path);
            if (stream.Length == 0 || stream.Length > 1024 * 1024) return false;
            using var doc = System.Text.Json.JsonDocument.Parse(stream);
            if (doc.RootElement.ValueKind != System.Text.Json.JsonValueKind.Object)
                return NonRoleConfigStems.Contains(slot);
            var root = doc.RootElement;
            foreach (string marker in SaveJsonMarkers)
                if (root.TryGetProperty(marker, out _)) return false;
            return NonRoleConfigStems.Contains(slot) || root.TryGetProperty("schema", out _);
        }
        catch { return false; }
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
                    if (!SaveSlotKey.IsValidExisting(slot)) continue;
                    if (pattern == "*.json" && IsObviousNonRoleConfigJson(path, slot)) continue;
                    yield return slot;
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
            LegacySettingsJournal.IndexForList(owner.EsJournal, journals);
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
                if (!SaveSlotKey.IsValidExisting(slot)) continue;
                if (string.Equals(ext, ".json", StringComparison.OrdinalIgnoreCase) && IsObviousNonRoleConfigJson(path, slot)) continue;
                yield return slot;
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

    private Sources Capture(string slot, bool digestsOnly = false, bool allowTombstone = false, bool skipGlobalJournal = false)
    {
        JsonSaveStore.ValidateSlot(slot);
        var scope = digestsOnly && activeListScope != null && ReferenceEquals(activeListScope.Owner, this)
            ? activeListScope : null;
        var intent = Path.Combine(IntentDirectory, slot + ".sol.intent");
        Require(!(scope != null ? scope.HasEntry(intent) : CheckBackupPath(intent)), "legacy_sol_pending");
        Require(!(scope != null ? scope.HasStoreTombstone(slot) : HasStoreTombstone(slot)), "legacy_deleted");
        bool deleted = scope != null ? scope.HasLegacyTombstone(slot) : HasLegacyTombstone(slot);
        Require(allowTombstone || !deleted, "legacy_deleted");
        if (!skipGlobalJournal && (scope == null || scope.HasJournal(slot)))
        {
            var key = new SettingsSaveContext(context.ProjectRoot, swf, slot);
            LegacySettingsJournal.Check(fpJournal, key);
            LegacySettingsJournal.Check(EsJournal, key);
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
    // but serialized the JSON shadow immediately. Quitting mid-session (in an active
    // BookRun or an ordinary permanent role) could flush later kills and non-economic
    // dropPRD counters into SOL without changing lastSaved or any other game state.
    // Accept only a complete, monotone counter update in that exact save.
    private static bool SameFlushWithLaterKills(JObject shadow, JObject sol, bool isBookRun)
    {
        if (shadow["lastSaved"] is not JValue { Value: string clock }
            || !DateTime.TryParseExact(clock, "yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out _)) return false;
        if (isBookRun)
        {
            if (shadow["ext"]?["bookRun"] is not JObject run
                || !JToken.DeepEquals(run["outcome"], "active")) return false;
            if (run["started"] != null && !JToken.DeepEquals(run["started"], true)) return false;
            if (run["v"] != null && !SettingsCanonical.Integer(run["v"], 1, SaveSnapshotContract.MaxSafeInteger, true, out _)) return false;
            if (run["clockVersion"] != null && !SettingsCanonical.Integer(run["clockVersion"], 1, 1, true, out _)) return false;
            if (run["playTimeMs"] != null && !SettingsCanonical.Integer(run["playTimeMs"], 0, SaveSnapshotContract.MaxSafeInteger, true, out _)) return false;
        }
        else if (shadow["ext"]?["bookRun"] != null || sol["ext"]?["bookRun"] != null)
        {
            return false;
        }
        if (shadow["others"]?["击杀统计"] is not JObject before
            || sol["others"]?["击杀统计"] is not JObject after) return false;

        static bool Counters(JObject stats, out Dictionary<string, long> counts, out long total)
        {
            counts = new(StringComparer.Ordinal);
            if (!SettingsCanonical.Integer(stats["total"], 0, SaveSnapshotContract.MaxSafeInteger, true, out total)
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

        static bool ValidDropPrd(JToken token)
        {
            if (token == null || token.Type == JTokenType.Null) return true;
            if (token is not JObject map) return false;
            foreach (var entry in map.Properties())
            {
                if (string.IsNullOrWhiteSpace(entry.Name)) return false;
                if (entry.Value?.Type is not (JTokenType.Integer or JTokenType.Float)) return false;
                double v = (double)entry.Value;
                if (!double.IsFinite(v) || v < 0) return false;
            }
            return true;
        }

        if (!Counters(before, out var old, out long previous) || !Counters(after, out var next, out long current)
            || current <= previous || old.Any(p => next.GetValueOrDefault(p.Key) < p.Value)) return false;
        if (!ValidDropPrd(before["dropPRD"]) || !ValidDropPrd(after["dropPRD"])) return false;
        // M01: Never allow wiping, deleting, or shrinking existing dropPRD keys.
        if (before["dropPRD"] is JObject beforePrd)
        {
            if (after["dropPRD"] is not JObject afterPrd || afterPrd.Count < beforePrd.Count)
                return false;
            foreach (var entry in beforePrd.Properties())
                if (afterPrd.Property(entry.Name) == null) return false;
        }
        var advanced = (JObject)shadow.DeepClone();
        var statsTarget = (JObject)advanced["others"]["击杀统计"];
        statsTarget["total"] = after["total"].DeepClone();
        statsTarget["byType"] = after["byType"].DeepClone();
        if (after.Property("dropPRD") != null)
            statsTarget["dropPRD"] = after["dropPRD"].DeepClone();
        else if (before.Property("dropPRD") != null)
            return false;
        // Keeps the save clock, child identity, XP/level/gold/K-points, inventory, tasks, pets and ext exact.
        return JsonSaveSnapshot.SameValue(advanced, sol);
    }

    private JObject Select(string slot, Sources sources, bool permitRepair = false, JObject enrollment = null)
        => Select(slot, sources, permitRepair, enrollment, out _);

    private JObject Select(string slot, Sources sources, bool permitRepair, JObject enrollment, out string selectedKey)
    {
        selectedKey = null;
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
            selectedKey = side;
            return copies[side];
        }
        // Valid .runtime-handoff/state.json (checked above) strictly supersedes kill-growth tolerance.
        // For run slots, only the parent admission path supplies a known enrollment.
        // For permanent slots, allow the same strictly kills-only (+ non-economic dropPRD) SOL growth.
        bool isRunSlot = SaveSlotKey.IsRunSlot(slot);
        bool enrolledRun = isRunSlot && enrollment?["bookId"]?.Type == JTokenType.String
            && Array.IndexOf(SaveSnapshotContract.BookIds, (string)enrollment["bookId"]) >= 0;
        if (copies.Count == 2 && damaged.Count == 0 && (!isRunSlot || enrolledRun))
        {
            string side = copies.ContainsKey("esJson") ? "es" : "fp";
            if (copies.TryGetValue(side + "Json", out var shadow) && copies.TryGetValue(side + "Sol", out var sol)
                && SameFlushWithLaterKills(shadow, sol, isRunSlot))
            {
                selectedKey = side + "Sol";
                return sol;
            }
        }
        static bool HasDamagedStamp(JToken token) =>
            token?.Type == JTokenType.String && ((string)token).Contains(SaveCorruptionScanner.FFFD);
        var first = copies.FirstOrDefault();
        selectedKey = first.Key;
        var chosen = first.Value;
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

    internal JObject ReadLegacyLinkedRunRawInfo(string runSlot)
    {
        if (!SaveSlotKey.IsRunSlot(runSlot)) return null;
        var info = new JObject();
        try
        {
            if (HasLegacyTombstone(runSlot)) info["legacyTombstone"] = true;
            var fpBytes = BackupBytes(OldJson(runSlot));
            if (fpBytes != null) info["fpJson"] = ExportJson(fpBytes);
            var esBytes = BackupBytes(Path.Combine(Peer, runSlot + ".json"));
            if (esBytes != null) info["esJson"] = ExportJson(esBytes);
            var handoff = BackupBytes(Path.Combine(Handoff(runSlot), "state.json"));
            if (handoff != null) info["handoff"] = ExportJson(handoff);
            var fpPaths = fp.CollectSolCandidates(runSlot, swf).Order(StringComparer.Ordinal).ToArray();
            if (fpPaths.Length > 0)
            {
                var arr = new JArray();
                foreach (var p in fpPaths)
                {
                    var b = BackupBytes(p);
                    if (b != null) arr.Add(ExportSol(p, b));
                }
                if (arr.Count > 0) info["fpSol"] = arr.Count == 1 ? arr[0] : arr;
            }
            var esPaths = es.CollectSolCandidates(runSlot, swf).Order(StringComparer.Ordinal).ToArray();
            if (esPaths.Length > 0)
            {
                var arr = new JArray();
                foreach (var p in esPaths)
                {
                    var b = BackupBytes(p);
                    if (b != null) arr.Add(ExportSol(p, b));
                }
                if (arr.Count > 0) info["esSol"] = arr.Count == 1 ? arr[0] : arr;
            }
            var ckpts = new JArray();
            foreach (var (side, dir) in new[] { ("fp", Legacy), ("es", Peer) })
            {
                string folder = Path.Combine(dir, "book-checkpoints", runSlot);
                if (!CheckBackupPath(folder)) continue;
                foreach (string f in Directory.EnumerateFiles(folder, "*.ckpt").Order(StringComparer.Ordinal))
                    ckpts.Add(side + ":" + Path.GetFileNameWithoutExtension(f));
            }
            if (ckpts.Count > 0) info["checkpoints"] = ckpts;
        }
        catch (Exception ex)
        {
            info["readError"] = SaveFailureClassifier.ExtractSafeCode(ex);
        }
        return info;
    }

    internal Dictionary<string, byte[]> CollectLegacyFilesForQuarantine(string runSlot)
    {
        var files = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        if (!SaveSlotKey.IsRunSlot(runSlot)) return files;
        void AddIfExists(string key, string path)
        {
            try
            {
                var bytes = BackupBytes(path);
                if (bytes != null) files[key] = bytes;
            }
            catch (Exception) { }
        }
        AddIfExists("legacy/fp/" + runSlot + ".json", OldJson(runSlot));
        AddIfExists("legacy/fp/" + runSlot + ".tombstone", Path.Combine(Legacy, runSlot + ".tombstone"));
        AddIfExists("legacy/fp/handoff.state.json", Path.Combine(Handoff(runSlot), "state.json"));
        AddIfExists("legacy/es/" + runSlot + ".json", Path.Combine(Peer, runSlot + ".json"));
        AddIfExists("legacy/es/" + runSlot + ".tombstone", Path.Combine(Peer, runSlot + ".tombstone"));
        try
        {
            int idx = 0;
            foreach (var p in fp.CollectSolCandidates(runSlot, swf).Order(StringComparer.Ordinal))
                AddIfExists("legacy/fp/sol-" + (idx++) + ".sol", p);
            idx = 0;
            foreach (var p in es.CollectSolCandidates(runSlot, swf).Order(StringComparer.Ordinal))
                AddIfExists("legacy/es/sol-" + (idx++) + ".sol", p);
        }
        catch (Exception) { }
        foreach (var (side, dir) in new[] { ("fp", Legacy), ("es", Peer) })
        {
            try
            {
                string folder = Path.Combine(dir, "book-checkpoints", runSlot);
                if (!CheckBackupPath(folder)) continue;
                foreach (string f in Directory.EnumerateFiles(folder, "*.ckpt").Order(StringComparer.Ordinal))
                    AddIfExists("book-checkpoints/" + side + "/" + Path.GetFileName(f), f);
            }
            catch (Exception) { }
        }
        return files;
    }

    /// <summary>
    /// H10: Strict tombstone verification for settled bookrun_* receipts.
    /// In slots-v1, signed tombstones are verified cryptographically (checksum, originSlot,
    /// runId, bookId, routeId, outcome) and unsigned tombstones are rejected.
    /// Only pre-slots-v1 legacy directories permit unsigned legacy tombstone markers.
    /// </summary>
    internal bool VerifySettledTombstone(string originSlot, JObject receipt)
    {
        string run = (string)receipt?["runId"];
        if (!SaveSlotKey.IsRunSlot(run)) return false;
        string storeMarker = Path.Combine(saves, run + ".tombstone");
        if (CheckBackupPath(storeMarker))
            return JsonSaveStore.VerifyTombstoneMatches(storeMarker, originSlot, receipt, allowUnsignedLegacy: false);
        string fpMarker = Path.Combine(Legacy, run + ".tombstone");
        if (CheckBackupPath(fpMarker))
            return JsonSaveStore.VerifyTombstoneMatches(fpMarker, originSlot, receipt, allowUnsignedLegacy: true);
        string esMarker = Path.Combine(Peer, run + ".tombstone");
        if (CheckBackupPath(esMarker))
            return JsonSaveStore.VerifyTombstoneMatches(esMarker, originSlot, receipt, allowUnsignedLegacy: true);
        return false;
    }

    /// <summary>
    /// H01: Inspect legacy JSON, SOL, tombstone, and checkpoint files for runSlot to detect
    /// whether the child authoritatively belongs to a different permanent character.
    /// </summary>
    internal string FindForeignChildOrigin(string expectedOriginSlot, string runSlot)
    {
        if (!Tasks.BookshelfTask.IsPermanentSlot(expectedOriginSlot) || !SaveSlotKey.IsRunSlot(runSlot))
            return null;
        string CheckOrigin(string observed) =>
            Tasks.BookshelfTask.IsPermanentSlot(observed)
            && !string.Equals(observed, expectedOriginSlot, StringComparison.Ordinal)
                ? observed : null;

        foreach (string path in new[] { OldJson(runSlot), Path.Combine(Peer, runSlot + ".json") })
        {
            var bytes = BackupBytes(path);
            if (bytes == null) continue;
            try
            {
                string origin = CheckOrigin(JsonSaveStore.TryExtractOriginSlotFromJsonBytes(bytes));
                if (origin != null) return origin;
            }
            catch (Exception ex) when (ex is not UnauthorizedAccessException && (ex is not IOException || ex is FileNotFoundException || ex is DirectoryNotFoundException)) { }
        }

        foreach (string path in new[] { Path.Combine(Legacy, runSlot + ".tombstone"), Path.Combine(Peer, runSlot + ".tombstone") })
        {
            if (!CheckBackupPath(path)) continue;
            try
            {
                if (JsonSaveStore.TryParseSignedTombstone(path, out var tomb, out _))
                {
                    string origin = CheckOrigin(tomb.OriginSlot);
                    if (origin != null) return origin;
                }
            }
            catch (Exception ex) when (ex is not UnauthorizedAccessException && (ex is not IOException || ex is FileNotFoundException || ex is DirectoryNotFoundException)) { }
        }

        foreach (var locator in new[] { fp, es })
        {
            var solPaths = locator.CollectSolCandidates(runSlot, swf).Order(StringComparer.Ordinal).ToArray();
            foreach (var solPath in solPaths)
            {
                var bytes = BackupBytes(solPath);
                if (bytes == null) continue;
                try
                {
                    var parsed = ParseSol(solPath, bytes);
                    if (parsed is { ReturnCode: SolParseResult.RC_OK, Data: JObject solData })
                    {
                        var solPayload = solData["test"] as JObject ?? solData;
                        string origin = CheckOrigin(solPayload["ext"]?["bookRun"]?["originSlot"]?.ToString());
                        if (origin != null) return origin;
                    }
                }
                catch (Exception ex) when (ex is not UnauthorizedAccessException && (ex is not IOException || ex is FileNotFoundException || ex is DirectoryNotFoundException)) { }
            }
        }

        foreach (string dir in new[] { Legacy, Peer })
        {
            string ckptDir = Path.Combine(dir, "book-checkpoints", runSlot);
            if (!CheckBackupPath(ckptDir)) continue;
            foreach (string f in Directory.EnumerateFiles(ckptDir, "*.ckpt"))
            {
                var bytes = BackupBytes(f);
                if (bytes == null) continue;
                try
                {
                    var obj = JObject.Parse(Utf8.GetString(bytes).TrimStart('\uFEFF'));
                    string origin = CheckOrigin(obj["snapshot"]?["ext"]?["bookRun"]?["originSlot"]?.ToString());
                    if (origin != null) return origin;
                }
                catch (Exception ex) when (ex is not UnauthorizedAccessException && (ex is not IOException || ex is FileNotFoundException || ex is DirectoryNotFoundException)) { }
            }
        }

        return null;
    }

    private JObject BuildLegacyLinkedRunsExport(string slot, IEnumerable<JObject> parentCandidates, out bool anyBroken)
    {
        anyBroken = false;
        if (parentCandidates == null || SaveSlotKey.IsRunSlot(slot)) return null;

        var runSlots = new List<string>();
        var seenRuns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var activeByRun = new Dictionary<string, JObject>(StringComparer.OrdinalIgnoreCase);
        var settledByRun = new Dictionary<string, JObject>(StringComparer.OrdinalIgnoreCase);

        foreach (var candidate in parentCandidates)
        {
            if (candidate == null) continue;
            foreach (string run in JsonRole.ExtractLinkedRunSlots(candidate))
                if (seenRuns.Add(run)) runSlots.Add(run);
            try
            {
                foreach (var active in JsonRole.Enrollments(slot, candidate))
                    activeByRun.TryAdd((string)active["slot"], active);
            }
            catch (Exception) { anyBroken = true; }
            try
            {
                foreach (var receipt in JsonRole.Settled(candidate))
                    settledByRun.TryAdd((string)receipt["runId"], receipt);
            }
            catch (Exception) { anyBroken = true; }
        }

        if (runSlots.Count == 0) return null;

        var linked = new JObject();
        foreach (string runSlot in runSlots)
        {
            var entry = ReadLegacyLinkedRunRawInfo(runSlot) ?? new JObject();
            bool isActive = activeByRun.TryGetValue(runSlot, out var activeObj);
            bool isSettled = settledByRun.TryGetValue(runSlot, out var receiptObj);
            entry["relation"] = isActive ? "active" : isSettled ? "lastRun" : "dangling";

            string storeChildPath = Path.Combine(saves, runSlot + ".json");
            if (CheckBackupPath(storeChildPath))
                entry["storePrimary"] = ExportJson(BackupBytes(storeChildPath));
            if (HasStoreTombstone(runSlot))
                entry["storeTombstone"] = true;

            if (isActive)
            {
                try
                {
                    var childSources = Capture(runSlot, skipGlobalJournal: true);
                    var childData = Select(runSlot, childSources, permitRepair: true, enrollment: activeObj);
                    if (childData == null) { entry["status"] = "missing"; anyBroken = true; }
                    else
                    {
                        JsonRole.Verify(activeObj, childData, legacyPair: true);
                        entry["status"] = "ok";
                    }
                }
                catch (Exception ex)
                {
                    entry["status"] = SaveFailureClassifier.ExtractSafeCode(ex);
                    anyBroken = true;
                }
            }
            else if (isSettled)
            {
                if (HasTombstone(runSlot))
                {
                    if (VerifySettledTombstone(slot, receiptObj)) entry["status"] = "tombstoned";
                    else { entry["status"] = "tombstone_mismatch"; anyBroken = true; }
                }
                else
                {
                    try
                    {
                        var childSources = Capture(runSlot, skipGlobalJournal: true);
                        var childData = Select(runSlot, childSources, permitRepair: true);
                        if (childData == null) { entry["status"] = "missing"; anyBroken = true; }
                        else
                        {
                            JsonRole.VerifySettlement(slot, receiptObj, childData);
                            entry["status"] = "ok";
                        }
                    }
                    catch (Exception ex)
                    {
                        entry["status"] = SaveFailureClassifier.ExtractSafeCode(ex);
                        anyBroken = true;
                    }
                }
            }
            else
            {
                entry["status"] = "dangling";
                anyBroken = true;
            }
            linked[runSlot] = entry;
        }
        return linked;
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

        JObject agreedCandidate = null;
        if (fpPaths.Length <= 1 && esPaths.Length <= 1)
        {
            inputs.Add("fpSol", fpPaths.SingleOrDefault(), allowEmpty: true);
            inputs.Add("esSol", esPaths.SingleOrDefault(), allowEmpty: true);
            if (json.Length == 1 && RawText(json[0].Value.Bytes) is { Length: > 0 } text)
            {
                if (solCount == 0)
                {
                    try { agreedCandidate = JsonSaveSnapshot.ParseBusinessBytes(json[0].Value.Bytes); }
                    catch (Exception) { return text; }
                    var linkedCheck = BuildLegacyLinkedRunsExport(slot, new[] { agreedCandidate }, out bool brokenSingle);
                    if (!brokenSingle) return text;
                    var singleSources = new JObject { [json[0].Key] = ExportJson(json[0].Value.Bytes) };
                    if (inputs.Receipt != null) singleSources["handoff"] = ExportJson(inputs.Receipt);
                    return new JObject
                    {
                        ["_rawExport"] = new JObject { ["schema"] = 1, ["slot"] = slot, ["kind"] = "legacy_raw_export" },
                        ["sources"] = singleSources,
                        ["linkedRuns"] = linkedCheck
                    }.ToString(Formatting.None);
                }
                try
                {
                    if (inputs.Files.Count(p => p.Value.Bytes != null) == solCount + 1)
                    {
                        agreedCandidate = Select(slot, inputs, permitRepair: true, enrollment: null, out string selectedKey);
                        // M08: Only return the plain JSON shortcut when Select actually chose the JSON
                        // file itself (never return stale shadow JSON when SOL won e.g. P_KILL).
                        if (agreedCandidate != null && selectedKey == json[0].Key)
                        {
                            var linkedCheck = BuildLegacyLinkedRunsExport(slot, new[] { agreedCandidate }, out bool brokenAgreed);
                            if (!brokenAgreed) return text;
                        }
                    }
                }
                catch (Exception) { /* No agreement. Export every source below. */ }
            }
        }

        var sources = new JObject();
        var parentCandidates = new List<JObject>();
        if (agreedCandidate != null) parentCandidates.Add(agreedCandidate);

        foreach (var (key, file) in json)
        {
            sources[key] = ExportJson(file.Bytes);
            try { parentCandidates.Add(JsonSaveSnapshot.ParseBusinessBytes(file.Bytes)); }
            catch (Exception) { }
        }
        void AddSols(string key, string[] paths)
        {
            if (paths.Length == 0) return;
            var items = new JArray();
            foreach (var path in paths)
            {
                var bytes = inputs.Files.TryGetValue(key, out var captured) ? captured.Bytes : BackupBytes(path);
                Require(bytes != null, "sol_changed");
                var exported = ExportSol(path, bytes);
                items.Add(exported);
                // M09: Collect linkedRuns from SOL parents too (covers SOL-only & conflicting pairs).
                if (exported["data"] is JObject solObj)
                    parentCandidates.Add(solObj["test"] as JObject ?? solObj);
            }
            sources[key] = items.Count == 1 ? items[0] : items;
        }
        AddSols("fpSol", fpPaths);
        AddSols("esSol", esPaths);
        if (inputs.Receipt != null) sources["handoff"] = ExportJson(inputs.Receipt);

        var linkedRuns = BuildLegacyLinkedRunsExport(slot, parentCandidates, out _);

        var envelope = new JObject
        {
            ["_rawExport"] = new JObject { ["schema"] = 1, ["slot"] = slot, ["kind"] = "legacy_raw_export" },
            ["sources"] = sources
        };
        if (linkedRuns != null && linkedRuns.HasValues) envelope["linkedRuns"] = linkedRuns;
        return envelope.ToString(Formatting.None);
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

    // Display-only preview when a global LegacySettingsJournal error (Codex N2) is already reported
    // at list level. Never used for admission, tokens, or writes.
    internal JsonRoleView PreviewIgnoringGlobalJournal(JsonSaveStore store, string slot, bool includeDeleted = false)
    {
        JsonSaveStore.ValidateSlot(slot);
        if (Migrated(store, slot))
            return JsonRoleView.From(store.ReadForListDisplayIgnoringGlobalJournal(slot, includeDeleted));
        if (includeDeleted && HasLegacyTombstone(slot) && !HasStoreTombstone(slot))
        {
            var deleted = Capture(slot, allowTombstone: true, skipGlobalJournal: true);
            Require(deleted.Manifest.ContainsKey("fpTombstone"), "source_changed");
            return new(slot, new JObject { ["deleted"] = true }, Token(slot, deleted), null);
        }
        return PreviewLegacy(slot, Capture(slot, skipGlobalJournal: true));
    }

    // Strictly read-only full-group check for a single slot (Codex N4: inspect_slot, M04).
    // Performs the same parent + child + checkpoint + settled checks as Admit() without
    // acquiring writer leases, writing .legacy-originals, promoting .prepared backups,
    // withdrawing first-*.pending reservations, or publishing to JsonSaveStore.
    internal void InspectSlotGroup(JsonSaveStore store, string slot)
    {
        var parent = Inspect(store, slot, fresh: false, readOnly: true);
        var copies = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        var enrollments = JsonRole.Enrollments(slot, parent.Data).ToArray();
        foreach (var active in enrollments)
        {
            string runSlot = (string)active["slot"];
            string bookId = (string)active["bookId"];
            string routeId = (string)active["routeId"];
            try
            {
                Candidate child;
                try { child = Inspect(store, runSlot, enrollment: active, readOnly: true); }
                catch (InvalidDataException e) when (e.Message == "legacy_progress_conflict")
                {
                    string code = bookId == "cf6-sting" ? "cf6_progress_conflict" : "book_progress_conflict";
                    throw CreateBookProgressConflict(code, slot, runSlot, bookId, routeId, e);
                }
                catch (FileNotFoundException e) when (e.Message == "slot_absent" && parent.Current != null)
                {
                    // Check if exact unpublished-entry refund would succeed on admission.
                    RequireUnusedRun(store, runSlot, readOnly: true);
                    var prior = store.ListHistory(parent.Current).FirstOrDefault();
                    CheckEntry(prior, parent.Current.Request, (JObject)parent.Data.DeepClone(), active, refund: false);
                    continue;
                }
                JsonRole.Verify(active, child.Data, legacyPair: parent.Inputs != null && child.Inputs != null);
                if (parent.Current == null || child.Current == null) Checkpoints(active, true, copies);
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, runSlot, bookId, routeId, isSettledCursor: false);
                throw;
            }
        }
        foreach (var receipt in JsonRole.Settled(parent.Data))
        {
            string run = (string)receipt["runId"];
            string bookId = (string)receipt["bookId"];
            string routeId = (string)receipt["routeId"];
            if (VerifySettledTombstone(slot, receipt)) continue;
            try
            {
                Candidate child;
                try { child = Inspect(store, run, readOnly: true); }
                catch (FileNotFoundException e) when (e.Message == "slot_absent" && parent.Inputs != null)
                {
                    RequireUnusedRun(store, run, readOnly: true);
                    JsonRole.ReleaseAbandonedCursor((JObject)parent.Data.DeepClone(), receipt);
                    continue;
                }
                JsonRole.VerifySettlement(slot, receipt, child.Data);
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, run, bookId, routeId, isSettledCursor: true);
                throw;
            }
        }
    }

    /// <summary>
    /// H02 + M04: Strictly read-only per-run verification for a single requested bookrun_* slot.
    /// Never inspects sibling enrollments or receipts, so a broken sibling lane can NEVER
    /// authorize destroying a healthy targetRunSlot.
    /// </summary>
    internal void InspectSingleLinkedRunReadOnly(JsonSaveStore store, string originSlot, JObject parentData,
        bool parentIsLegacy, string targetRunSlot)
    {
        var copies = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        JObject matchingActive = null;
        try
        {
            matchingActive = JsonRole.Enrollments(originSlot, parentData)
                .FirstOrDefault(a => (string)a["slot"] == targetRunSlot);
        }
        catch (Exception ex)
        {
            SaveFailureClassifier.AttachBookFailure(ex, originSlot, targetRunSlot, "", "", isSettledCursor: false);
            throw;
        }
        if (matchingActive != null)
        {
            string bookId = (string)matchingActive["bookId"];
            string routeId = (string)matchingActive["routeId"];
            try
            {
                Candidate child;
                try { child = Inspect(store, targetRunSlot, enrollment: matchingActive, readOnly: true); }
                catch (InvalidDataException e) when (e.Message == "legacy_progress_conflict")
                {
                    string code = bookId == "cf6-sting" ? "cf6_progress_conflict" : "book_progress_conflict";
                    throw CreateBookProgressConflict(code, originSlot, targetRunSlot, bookId, routeId, e);
                }
                JsonRole.Verify(matchingActive, child.Data, legacyPair: parentIsLegacy && child.Inputs != null);
                if (parentIsLegacy || child.Current == null) Checkpoints(matchingActive, true, copies);
                return;
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, originSlot, targetRunSlot, bookId, routeId, isSettledCursor: false);
                throw;
            }
        }

        JObject matchingReceipt = null;
        try
        {
            matchingReceipt = JsonRole.Settled(parentData)
                .FirstOrDefault(r => (string)r["runId"] == targetRunSlot);
        }
        catch (Exception ex)
        {
            SaveFailureClassifier.AttachBookFailure(ex, originSlot, targetRunSlot, "", "", isSettledCursor: true);
            throw;
        }
        if (matchingReceipt != null)
        {
            string bookId = (string)matchingReceipt["bookId"];
            string routeId = (string)matchingReceipt["routeId"];
            if (VerifySettledTombstone(originSlot, matchingReceipt)) return;
            try
            {
                Candidate child;
                try { child = Inspect(store, targetRunSlot, readOnly: true); }
                catch (FileNotFoundException e) when (e.Message == "slot_absent" && parentIsLegacy)
                {
                    RequireUnusedRun(store, targetRunSlot, readOnly: true);
                    JsonRole.ReleaseAbandonedCursor((JObject)parentData.DeepClone(), matchingReceipt);
                    return;
                }
                JsonRole.VerifySettlement(originSlot, matchingReceipt, child.Data);
                return;
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, originSlot, targetRunSlot, bookId, routeId, isSettledCursor: true);
                throw;
            }
        }

        var dangling = new InvalidDataException("book_identity_conflict");
        SaveFailureClassifier.AttachBookFailure(dangling, originSlot, targetRunSlot, "", "", isSettledCursor: true);
        throw dangling;
    }

    internal bool IsSettlementVerified(JsonSaveStore store, string originSlot, JObject receipt)
    {
        string run = (string)receipt["runId"];
        if (string.IsNullOrEmpty(run)) return false;
        if (VerifySettledTombstone(originSlot, receipt)) return true;
        try
        {
            var child = Inspect(store, run, readOnly: true);
            JsonRole.VerifySettlement(originSlot, receipt, child.Data);
            return true;
        }
        catch (Exception) { return false; }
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
        JObject repair = null, JObject enrollment = null, bool readOnly = false)
    {
        JsonSaveStore.ValidateSlot(slot);
        // M04: In strictly readOnly mode, never resolve pending publications, withdraw
        // first-*.pending reservations, or promote .prepared history backups.
        if (readOnly)
        {
            if (store.HasPendingPublication(slot)) throw new InvalidOperationException("json_recovery_required");
        }
        else
        {
            store.ResolvePendingPublication(slot);
        }
        if (Migrated(store, slot, withdrawUnpublished: !readOnly))
        {
            var snapshot = store.Read(slot, reconcileHistory: !readOnly);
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

    internal FileStream LeaseRun(string slot) => Lease(slot);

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
    internal void RequireUnusedRun(JsonSaveStore store, string run, bool readOnly = false)
    {
        Require(!ExistsOrReserved(run) && Inspect(store, run, fresh: true, readOnly: readOnly) == null, "entry_child_reserved");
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
        string key = (string)active["bookId"] == SaveSnapshotContract.WastelandBookId ? "wastelandRecruit" : "bookshelf";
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
            string runSlot = (string)active["slot"];
            string bookId = (string)active["bookId"];
            string routeId = (string)active["routeId"];
            Candidate child;
            try
            {
                try { child = Inspect(store, runSlot, enrollment: active); }
                catch (InvalidDataException e) when (e.Message == "legacy_progress_conflict")
                {
                    string code = bookId == "cf6-sting" ? "cf6_progress_conflict" : "book_progress_conflict";
                    throw CreateBookProgressConflict(code, slot, runSlot, bookId, routeId, e);
                }
                catch (FileNotFoundException e) when (e.Message == "slot_absent" && parent.Current != null
                    && recoverEntry != null && refundPrior == null)
                {
                    unusedRun = runSlot;
                    RequireUnusedRun(store, unusedRun);
                    refundPrior = PrepareRefund(store, parent, active);
                    continue;
                }
                JsonRole.Verify(active, child.Data, legacyPair: parent.Inputs != null && child.Inputs != null);
                if (parent.Current == null || child.Current == null) Checkpoints(active, true, copies);
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, runSlot, bookId, routeId, isSettledCursor: false);
                throw;
            }
            children.Add(child);
        }
        var missing = new List<string>();
        foreach (var receipt in JsonRole.Settled(parent.Data))
        {
            string run = (string)receipt["runId"];
            string bookId = (string)receipt["bookId"];
            string routeId = (string)receipt["routeId"];
            if (VerifySettledTombstone(slot, receipt)) continue;
            Candidate child;
            try
            {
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
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, run, bookId, routeId, isSettledCursor: true);
                throw;
            }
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

    /// <summary>
    /// Controlled Quarantine &amp; Abandon for an unmigrated legacy parent whose linked bookrun_*
    /// child is conflicting/missing/corrupt. Preserves parent originals in .legacy-originals/,
    /// archives raw parent + child into .quarantine/, tombstones the broken child, keeps any
    /// other healthy book lane intact, records abandoned/sp=0 with zero refund/loot, and imports
    /// the parent so cold AdmitJsonSlot succeeds immediately.
    /// </summary>
    internal JsonSaveSnapshot AdmitWithAbandonedBookRun(JsonSaveStore store, string slot, string targetRunSlot,
        Func<bool> authorized, out string quarantineFolder, out string abandonedLane, out string abandonedBookId,
        out string disposition, out bool foreignChildUntouched)
    {
        var parent = Inspect(store, slot, fresh: false);
        Require(parent != null && parent.Current == null && parent.Inputs != null, "baseline_changed");
        Require(SaveCorruptionScanner.Scan(parent.Data).Total == 0, "legacy_damaged");

        // Verify any OTHER active book lane is still healthy so lane isolation is preserved.
        var otherChildren = new List<Candidate>();
        var copies = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        var otherEnrollments = new List<JObject>();
        foreach (var active in JsonRole.Enrollments(slot, parent.Data).ToArray())
        {
            string run = (string)active["slot"];
            if (run == targetRunSlot) continue;
            var child = Inspect(store, run, enrollment: active);
            JsonRole.Verify(active, child.Data, legacyPair: child.Inputs != null);
            Checkpoints(active, true, copies);
            otherChildren.Add(child);
            otherEnrollments.Add(active);
        }
        var missingOther = new List<string>();
        foreach (var receipt in JsonRole.Settled(parent.Data).ToArray())
        {
            string run = (string)receipt["runId"];
            if (run == targetRunSlot || VerifySettledTombstone(slot, receipt)) continue;
            Candidate child;
            try { child = Inspect(store, run); }
            catch (FileNotFoundException e) when (e.Message == "slot_absent")
            {
                RequireUnusedRun(store, run);
                JsonRole.ReleaseAbandonedCursor(parent.Data, receipt);
                missingOther.Add(run);
                continue;
            }
            JsonRole.VerifySettlement(slot, receipt, child.Data);
            otherChildren.Add(child);
        }

        // H07 + M07: Mutate ONLY the target broken lane on parent data and validate structure BEFORE tombstoning.
        var mutated = (JObject)parent.Data.DeepClone();
        var abandonResult = JsonRole.ApplyAbandonedBookRun(mutated, slot, targetRunSlot,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        abandonedLane = abandonResult.Lane;
        abandonedBookId = abandonResult.BookId;
        string routeId = abandonResult.RouteId;
        disposition = abandonResult.Disposition;
        Require(SaveMigrator.ValidateResolvedSnapshot(mutated), "invalid_character");

        // H01: Verify child ownership before touching, leasing, quarantining, or tombstoning targetRunSlot.
        string foreignOrigin = store.FindStoreForeignChildOrigin(slot, targetRunSlot)
            ?? FindForeignChildOrigin(slot, targetRunSlot);
        bool isForeign = !string.IsNullOrEmpty(foreignOrigin);

        // Collect parent bytes (and broken child files ONLY when owned by slot).
        var extraFiles = isForeign ? new Dictionary<string, byte[]>(StringComparer.Ordinal)
            : CollectLegacyFilesForQuarantine(targetRunSlot);
        foreach (var (key, file) in parent.Inputs.Files)
            if (file.Bytes != null) extraFiles["parent-legacy/" + key + (key.EndsWith("Sol", StringComparison.Ordinal) ? ".sol" : ".json")] = file.Bytes;
        if (parent.Inputs.Receipt != null)
            extraFiles["parent-legacy/handoff.state.json"] = parent.Inputs.Receipt;

        var leases = new List<FileStream>();
        try
        {
            var leaseSlotsEnum = otherChildren.Select(c => c.Slot).Append(slot).Concat(missingOther);
            if (!isForeign) leaseSlotsEnum = leaseSlotsEnum.Append(targetRunSlot);
            var leaseSlots = leaseSlotsEnum.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal);
            foreach (string id in leaseSlots) leases.Add(Lease(id));

            Require(Unchanged(store, parent), "source_changed");
            foreach (var c in otherChildren) Require(Unchanged(store, c), "source_changed");

            // 1. Archive to .quarantine/ (and tombstone ONLY owned broken child) BEFORE mutating parent.
            string reason = disposition == "settled_cursor_retired" ? "recovery_settled_cursor_retired" : "recovery_abandoned";
            quarantineFolder = store.QuarantineAndTombstoneBookRun(slot, targetRunSlot, abandonedBookId, routeId,
                reason, null, extraFiles, authorized, out foreignChildUntouched,
                legacyForeignOriginProbe: FindForeignChildOrigin, skipChildMutation: isForeign, disposition: disposition);

            // 2. Preserve legacy originals & publish any other healthy book lane children.
            Preserve(slot, parent.Inputs);
            foreach (var c in otherChildren)
                if (c.Inputs != null) Preserve(c.Slot, c.Inputs);
            foreach (var (file, bytes) in copies)
            {
                CheckBackupPath(file);
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                DurableFileWriter.TryCreateNewBytes(file, bytes);
                Require(bytes.AsSpan().SequenceEqual(BackupBytes(file)), "checkpoint_copy_unconfirmed");
            }
            var published = otherChildren.Select(c => Import(store, c)).ToArray();
            foreach (var active in otherEnrollments) Checkpoints(active, false, copies);
            foreach (var image in published) Require(store.Read(image.Slot) == image, "child_changed");

            // 3. Publish cleaned parent into slots-v1 with its verified legacyStamp.
            string idNew = JsonSaveStore.NewSaveId();
            var request = new JsonSaveRequest(slot, idNew, 0, "import." + idNew, "import",
                "abandon." + targetRunSlot, 1, "", mutated.ToString(Formatting.None));
            var result = store.ImportVerified(request, parent.Inputs.Stamp, () =>
            {
                foreach (string run in missingOther) RequireUnusedRun(store, run);
                return (authorized?.Invoke() ?? true) && Unchanged(store, parent);
            });
            Require(result.Status == "confirmed", "legacy_import_unconfirmed");
            return store.Read(slot);
        }
        finally { foreach (var lease in leases) lease.Dispose(); }
    }
}
