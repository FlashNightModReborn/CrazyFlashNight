using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Threading;
using Newtonsoft.Json.Linq;
using CF7Launcher.Guardian;
using CF7Launcher.Save;

namespace CF7Launcher.Tasks
{
    /// <summary>One FIFO for game commits, role transitions, maintenance and shutdown.</summary>
    public partial class ArchiveTask
    {
        private readonly string _savesDir;
        private readonly SaveSlotCatalog _slotCatalog;
        internal Func<string,bool> SettingsWriteAdmission;
        private readonly BlockingCollection<Action> _opQueue = new BlockingCollection<Action>();
        private readonly Thread _opThread;

        public string SavesDir => _savesDir;
        public SaveSlotCatalog SlotCatalog => _slotCatalog;

        internal ArchiveTask(JsonSaveStore store)
        {
            _jsonStore = store ?? throw new ArgumentNullException(nameof(store));
            _savesDir = store.SavesDir;
            _slotCatalog = new SaveSlotCatalog(_savesDir);
            _opThread = new Thread(OpLoop) { IsBackground = true, Name = "ArchiveTask-FIFO" };
            _opThread.Start();
        }

        private void OpLoop()
        {
            foreach (Action op in _opQueue.GetConsumingEnumerable())
            {
                try
                {
                    op();
                }
                catch (Exception ex)
                {
                    // 兜底：单个 op 自身的 try/catch 正常已覆盖，绝不让消费者线程死亡。
                    LogManager.Log("[ArchiveTask] FIFO op exception: " + ex);
                }
            }
        }


        private T RunOnFifo<T>(Func<T> op)
        {
            if (Thread.CurrentThread == _opThread) return op();
            var result = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
            lock (_jsonGate)
            {
                if (_jsonClose != null) throw new ObjectDisposedException(nameof(ArchiveTask));
                _opQueue.Add(() =>
                {
                    try { result.SetResult(op()); }
                    catch (Exception ex) { result.SetException(ex); }
                });
            }
            return result.Task.GetAwaiter().GetResult();
        }

        private void RunOnFifo(Action op) => RunOnFifo(() => { op(); return true; });

        internal bool HasTombstoneFile(string slot)
        {
            if (LegacySaveImporter.CheckBackupPath(Path.Combine(_savesDir, slot + ".tombstone"))) return true;
            if (LegacyImporter?.HasLegacyTombstone(slot) != true) return false;
            try
            {
                if (_jsonStore.HasHistory(slot) || LegacySaveImporter.CheckBackupPath(Path.Combine(_savesDir, slot + ".json")))
                    return _jsonStore.Read(slot, includeDeleted: true).Deleted;
            }
            catch (Exception) { /* A changed or unverifiable legacy source still blocks play. */ }
            return true;
        }

        public bool SlotExistsSync(string slot)
        {
            if (!SaveSlotKey.IsValidExisting(slot)) throw new ArgumentException("invalid slot key", nameof(slot));
            return AllowedSlot(slot) && (_jsonStore.HasHistory(slot) || HasTombstoneFile(slot)
                || LegacySaveImporter.CheckBackupPath(Path.Combine(_savesDir, slot + ".json"))
                || LegacyImporter?.ExistsOrReserved(slot) == true || _slotCatalog.ReadAll().ContainsKey(slot));
        }

        // Only for discovery. Allocation and import must use the strict probe above.
        internal bool? DiscoverSlot(string slot)
        {
            try { return SlotExistsSync(slot); }
            catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException or ObjectDisposedException)
            {
                LogManager.Log("[ArchiveTask] discovery unavailable: " + e.GetType().Name);
                return null;
            }
        }

        internal bool StoreCf6Checkpoint(Cf6CheckpointStore checkpoints, JObject enrollment, JObject body)
            => RunOnFifo(() =>
            {
                RequireJsonCheckpoint(enrollment, body);
                return checkpoints.Capture(enrollment, body);
            });

        internal string LastActiveSlot
        {
            get
            {
                lock (_jsonGate)
                    return _jsonBinding?.Grant != null && Live(_jsonBinding.Generation) ? _jsonBinding.Slot : null;
            }
        }

        internal string[] GetDefeatedUnitKeys(string slot)
        {
            if (!AllowedSlot(slot) || !SaveSlotKey.IsValidExisting(slot)) return Array.Empty<string>();
            try { return ExtractDefeatedUnitKeys(_jsonStore.Read(slot).BusinessData()); }
            catch (Exception) { return Array.Empty<string>(); }
        }

        private static string[] ExtractDefeatedUnitKeys(JObject snapshot)
        {
            JObject byType = snapshot?["others"]?["击杀统计"]?["byType"] as JObject;
            if (byType == null) return Array.Empty<string>();
            var keys = new List<string>();
            foreach (JProperty prop in byType.Properties())
            {
                JToken val = prop.Value;
                if (val == null || val.Type == JTokenType.Null) continue;
                double count;
                if (val.Type == JTokenType.Integer || val.Type == JTokenType.Float)
                    count = val.Value<double>();
                else if (!double.TryParse(val.ToString(), System.Globalization.NumberStyles.Float,
                        System.Globalization.CultureInfo.InvariantCulture, out count))
                    continue;
                if (count > 0 && !string.IsNullOrEmpty(prop.Name))
                    keys.Add(prop.Name);
            }
            keys.Sort(StringComparer.Ordinal);
            return keys.ToArray();
        }

        internal void HandleAsync(JObject message, int generation, Action<string> respond)
            => QueueJson(message, generation, respond);

        private int _pickerListVersion;
        private sealed record RoleList(string[] Keys, IDictionary<string, string> Names,
            LegacySaveImporter.ListIndex Index, string SettingsJournalError);
        private sealed record CachedLegacyProjection(string Fingerprint, string SaveToken, bool Deleted,
            bool Corrupt, JObject Fields, SaveFailureInfo ErrorInfo);
        private sealed record CachedMigratedProjection(string Digest, bool Corrupt, JObject Fields);
        private const int ProjectionCacheCapacity = 4096;
        private readonly ConcurrentDictionary<string, CachedLegacyProjection> _legacyProjectionCache = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, CachedMigratedProjection> _migratedProjectionCache = new(StringComparer.OrdinalIgnoreCase);

        private void CacheLegacyProjection(string slot, CachedLegacyProjection value)
        {
            if (_legacyProjectionCache.Count >= ProjectionCacheCapacity) _legacyProjectionCache.Clear();
            _legacyProjectionCache[slot] = value;
        }

        private void CacheMigratedProjection(string slot, CachedMigratedProjection value)
        {
            if (_migratedProjectionCache.Count >= ProjectionCacheCapacity) _migratedProjectionCache.Clear();
            _migratedProjectionCache[slot] = value;
        }

        private bool TryReadUnmigratedProjection(string slot, LegacySaveImporter.ListIndex index,
            out string saveToken, out bool deleted, out bool corrupt, out JObject fields, out SaveFailureInfo errorInfo)
        {
            saveToken = null;
            deleted = false;
            corrupt = false;
            fields = null;
            errorInfo = null;
            bool canCache = index.TryBuildLegacyFingerprint(slot, out string fingerprint);
            if (canCache && _legacyProjectionCache.TryGetValue(slot, out var cached) && cached.Fingerprint == fingerprint)
            {
                saveToken = cached.SaveToken;
                deleted = cached.Deleted;
                corrupt = cached.Corrupt;
                fields = cached.Fields;
                errorInfo = cached.ErrorInfo;
                return true;
            }
            try
            {
                var preview = index.Preview(slot);
                deleted = preview?.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(preview);
                saveToken = preview?.Token;
                if (!deleted && preview?.Data != null)
                    fields = SlotProfileReader.ExtractDataFields(preview.Data, out corrupt);
                if (canCache)
                    CacheLegacyProjection(slot, new CachedLegacyProjection(fingerprint, saveToken, deleted, corrupt, fields, null));
                return true;
            }
            catch (Exception ex) when (ex is InvalidDataException or Newtonsoft.Json.JsonException)
            {
                corrupt = true;
                errorInfo = SaveFailureClassifier.Classify(ex);
                LogManager.Log("[ArchiveTask] list slot blocked: slot=" + slot
                    + " code=" + errorInfo.Code + " category=" + errorInfo.Category + " detail=" + errorInfo.SafeLogText);
                if (canCache)
                    CacheLegacyProjection(slot, new CachedLegacyProjection(fingerprint, null, false, true, null, errorInfo));
                return true;
            }
        }

        private void ReadMigratedProjection(string slot, out JsonSaveSnapshot current, out JObject fields, out bool corrupt)
        {
            current = _jsonStore.Read(slot, includeDeleted: true);
            fields = null;
            corrupt = false;
            if (current.Deleted) return;
            if (_migratedProjectionCache.TryGetValue(slot, out var cached) && cached.Digest == current.Digest)
            {
                corrupt = cached.Corrupt;
                fields = cached.Fields;
                return;
            }
            fields = SlotProfileReader.ExtractDataFields(current.BusinessData(), out corrupt);
            CacheMigratedProjection(slot, new CachedMigratedProjection(current.Digest, corrupt, fields));
        }

        // Batched read-only slot profile reader for Bookshelf snapshots.
        // Uses a single ListIndex and parallelizes unmigrated legacy reads while
        // still rechecking each migrated head on disk via JsonSaveStore.Read.
        internal JObject ReadSlotProfiles(IReadOnlyList<(string Slot, string DisplayName)> targets, Func<string, string> lastPlayedLookup)
            => RunOnFifo(() =>
            {
                var profiles = new JObject();
                if (targets == null || targets.Count == 0) return profiles;
                LegacySaveImporter.ListIndex index = null;
                string settingsJournalError = null;
                if (LegacyImporter != null)
                {
                    try
                    {
                        if (!LegacyImporter.ProbeGlobalSettingsJournals(out settingsJournalError))
                            LogManager.Log("[ArchiveTask] profile global settings journal blocked: " + settingsJournalError);
                        else
                            index = new LegacySaveImporter.ListIndex(LegacyImporter);
                    }
                    catch (Exception e)
                    {
                        var info = SaveFailureClassifier.Classify(e);
                        if (SaveFailureClassifier.IsGlobalSettingsJournalError(e, out string jCode))
                            settingsJournalError = jCode;
                        LogManager.Log("[ArchiveTask] profile index unavailable: " + info.SafeLogText);
                    }
                }

                var rows = new JObject[targets.Count];
                var parallelSlots = new List<int>();
                var sequentialSlots = new List<int>();
                for (int i = 0; i < targets.Count; i++)
                {
                    string slot = targets[i].Slot;
                    if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot)) continue;
                    if (index != null && index.CanPreview(slot)) parallelSlots.Add(i);
                    else sequentialSlots.Add(i);
                }

                void ReadParallel(int idxPos)
                {
                    int i = parallelSlots[idxPos];
                    var (slot, displayName) = targets[i];
                    string jsonPath = Path.Combine(_savesDir, slot + ".json");
                    bool hasJson = index.HasEntry(jsonPath);
                    try
                    {
                        TryReadUnmigratedProjection(slot, index, out _, out bool deleted, out bool corrupt, out var fields, out _);
                        if (!deleted)
                            rows[i] = SlotProfileReader.BuildProfile(jsonPath, slot, displayName, hasJson, fields, corrupt);
                    }
                    catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
                    {
                        rows[i] = SlotProfileReader.BuildProfile(jsonPath, slot, displayName, false, null, false);
                    }
                    catch (Exception)
                    {
                        rows[i] = SlotProfileReader.BuildProfile(jsonPath, slot, displayName, hasJson, null, true);
                    }
                }

                if (index?.ParallelReads == true && parallelSlots.Count > 1)
                    Parallel.For(0, parallelSlots.Count, new ParallelOptions { MaxDegreeOfParallelism = 4 }, ReadParallel);
                else
                    for (int k = 0; k < parallelSlots.Count; k++) ReadParallel(k);

                using (LegacyImporter?.BeginListScope(index))
                {
                    foreach (int i in sequentialSlots)
                    {
                        var (slot, displayName) = targets[i];
                        string jsonPath = Path.Combine(_savesDir, slot + ".json");
                        bool hasJson = index != null ? index.HasEntry(jsonPath) : File.Exists(jsonPath);
                        try
                        {
                            if (index != null ? index.HasStoreTombstone(slot) : HasTombstoneFile(slot)) continue;
                            if (index != null && index.HasLegacyTombstone(slot))
                            {
                                if (HasTombstoneFile(slot)) continue;
                            }
                            if (settingsJournalError != null && LegacyImporter != null)
                            {
                                // Codex N2: display-only profile preview when global legacy SettingsWriteJournal
                                // is broken; healthy slots remain readable in bookshelf without writes.
                                var view = LegacyImporter.PreviewIgnoringGlobalJournal(_jsonStore, slot, includeDeleted: true);
                                if (view.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(view)) continue;
                                var fields = SlotProfileReader.ExtractDataFields(view.Data, out bool corrupt);
                                rows[i] = SlotProfileReader.BuildProfile(jsonPath, slot, displayName, hasJson, fields, corrupt);
                            }
                            else if (LegacyImporter == null || LegacyImporter.IsMigrated(_jsonStore, slot))
                            {
                                if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot)) continue;
                                ReadMigratedProjection(slot, out var current, out var fields, out bool corrupt);
                                if (current.Deleted) continue;
                                rows[i] = SlotProfileReader.BuildProfile(jsonPath, slot, displayName, hasJson, fields, corrupt);
                            }
                            else
                            {
                                var view = PreviewJsonSlot(slot, includeDeleted: true);
                                if (view.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(view)) continue;
                                var fields = SlotProfileReader.ExtractDataFields(view.Data, out bool corrupt);
                                rows[i] = SlotProfileReader.BuildProfile(jsonPath, slot, displayName, hasJson, fields, corrupt);
                            }
                        }
                        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
                        {
                            rows[i] = SlotProfileReader.BuildProfile(jsonPath, slot, displayName, false, null, false);
                        }
                        catch (Exception)
                        {
                            rows[i] = SlotProfileReader.BuildProfile(jsonPath, slot, displayName, hasJson, null, true);
                        }
                    }
                }

                for (int i = 0; i < targets.Count; i++)
                {
                    var profile = rows[i];
                    if (profile == null) continue;
                    string slot = targets[i].Slot;
                    string lastPlayedIso = null;
                    try { lastPlayedIso = lastPlayedLookup?.Invoke(slot); }
                    catch (Exception) { /* Preference metadata is optional. */ }
                    profile["lastPlayed"] = lastPlayedIso;
                    profiles[slot] = profile;
                }
                return profiles;
            });

        // A welcome page can show recent roles while the rest of a large
        // library is scanned. Only its latest refresh may finish. Yield the
        // FIFO between batches so admission never queues behind the whole list.
        internal void ListJsonRoles(Action<JObject> respond, string[] recent = null)
        {
            int version = 0;
            RoleList plan = null;
            string[] remaining = null;
            var rows = new List<JObject>();
            int offset = 0;
            void Next()
            {
                if (recent != null && version != Volatile.Read(ref _pickerListVersion)) return;
                JObject result;
                try
                {
                    if (plan == null)
                    {
                        plan = PlanList();
                        remaining = plan.Keys;
                        if (recent != null && remaining.Length > 32)
                        {
                            var first = new HashSet<string>(recent, StringComparer.OrdinalIgnoreCase);
                            var priority = remaining.Where(first.Contains).Take(12).ToArray();
                            if (priority.Length == 0)
                                priority = remaining.OrderByDescending(key => key.StartsWith("crazyflasher7_saves",
                                    StringComparison.OrdinalIgnoreCase)).Take(12).ToArray();
                            if (priority.Length != 0)
                            {
                                rows.AddRange(ReadRows(plan, priority, true));
                                remaining = remaining.Except(priority, StringComparer.Ordinal).ToArray();
                                if (rows.Any(r => (bool?)r["tombstoned"] != true && (bool?)r["corrupt"] != true))
                                {
                                    var partial = new JObject { ["success"] = true, ["partial"] = true, ["slots"] = new JArray(rows) };
                                    if (plan.SettingsJournalError != null) partial["settingsJournalError"] = plan.SettingsJournalError;
                                    respond(partial);
                                }
                            }
                        }
                    }
                    int count = recent == null ? remaining.Length : Math.Min(8, remaining.Length - offset);
                    rows.AddRange(ReadRows(plan, remaining[offset..(offset + count)], true));
                    offset += count;
                    if (offset < remaining.Length)
                    {
                        lock (_jsonGate)
                        {
                            if (_jsonClose == null) _opQueue.Add(Next);
                            return;
                        }
                    }
                    result = new JObject { ["success"] = true, ["slots"] = new JArray(
                        rows.OrderBy(row => (string)row["slot"], StringComparer.Ordinal)) };
                    if (plan.SettingsJournalError != null) result["settingsJournalError"] = plan.SettingsJournalError;
                }
                catch (Exception ex)
                {
                    var info = SaveFailureClassifier.Classify(ex);
                    LogManager.Log("[ArchiveTask] list failed: " + info.SafeLogText);
                    result = new JObject { ["success"] = false, ["error"] = "archive_list_unavailable" };
                    info.WriteMetadataTo(result);
                }
                if (recent == null || version == Volatile.Read(ref _pickerListVersion)) respond(result);
            }
            lock (_jsonGate)
            {
                if (_jsonClose == null)
                {
                    if (recent != null) version = Interlocked.Increment(ref _pickerListVersion);
                    _opQueue.Add(Next);
                    return;
                }
            }
            respond(new JObject { ["success"] = false, ["error"] = "archive_closed" });
        }

        internal JArray JsonCatalog() => RunOnFifo(() =>
        {
            var plan = PlanList();
            return new JArray(ReadRows(plan, plan.Keys, false).Where(row => (bool?)row["tombstoned"] != true)
                .Select(row => new JObject { ["slot"] = row["slot"], ["name"] = row["displayName"] ?? row["slot"] }));
        });

        private RoleList PlanList()
        {
            var names = _slotCatalog.ReadAll();
            var slots = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            LegacySaveImporter.ListIndex index = null;
            string settingsJournalError = null;
            if (TrialSlot != null)
            {
                if (DiscoverSlot(TrialSlot) != false) slots.Add(TrialSlot);
            }
            else
            {
                foreach (var pattern in new[] { "*.json", "*.tombstone" })
                    foreach (var file in Directory.EnumerateFileSystemEntries(_savesDir, pattern))
                        slots.Add(Path.GetFileNameWithoutExtension(file));
                var history = Path.Combine(_savesDir, ".history");
                try
                {
                    if (LegacySaveImporter.CheckBackupPath(history))
                        foreach (var folder in Directory.EnumerateDirectories(history))
                        {
                            string slot = Path.GetFileName(folder);
                            if (AllowedSlot(slot) && BookshelfTask.IsPermanentSlot(slot) && !slots.Contains(slot)
                                && DiscoverSlot(slot) != false) slots.Add(slot);
                        }
                }
                catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException)
                {
                    LogManager.Log("[ArchiveTask] history discovery unavailable: " + SaveFailureClassifier.Classify(e).SafeLogText);
                }
                if (LegacyImporter != null)
                {
                    try
                    {
                        if (!LegacyImporter.ProbeGlobalSettingsJournals(out settingsJournalError))
                        {
                            LogManager.Log("[ArchiveTask] global settings journal blocked: " + settingsJournalError);
                            try { slots.UnionWith(LegacyImporter.Discover()); }
                            catch (Exception de) { LogManager.Log("[ArchiveTask] legacy discovery unavailable: " + SaveFailureClassifier.Classify(de).SafeLogText); }
                        }
                        else
                        {
                            index = new LegacySaveImporter.ListIndex(LegacyImporter);
                            slots.UnionWith(index.DiscoverSlots());
                        }
                    }
                    catch (Exception e)
                    {
                        var info = SaveFailureClassifier.Classify(e);
                        if (SaveFailureClassifier.IsGlobalSettingsJournalError(e, out string jCode))
                            settingsJournalError = jCode;
                        LogManager.Log("[ArchiveTask] legacy index unavailable: " + info.SafeLogText);
                        try { slots.UnionWith(LegacyImporter.Discover()); }
                        catch (Exception de) { LogManager.Log("[ArchiveTask] legacy discovery unavailable: " + SaveFailureClassifier.Classify(de).SafeLogText); }
                    }
                }
                // A display-name alias cannot change the physical spelling of a discovered slot.
                slots.UnionWith(names.Keys);
            }
            return new RoleList(slots.Where(slot => AllowedSlot(slot) && BookshelfTask.IsPermanentSlot(slot))
                .OrderBy(slot => slot, StringComparer.Ordinal).ToArray(), names, index, settingsJournalError);
        }

        private JObject[] ReadRows(RoleList plan, string[] keys, bool includeHistory)
        {
            // Only stateless native parses of independent old files may run in
            // parallel. History, journals and the current store stay on the FIFO.
            var rows = new JObject[keys.Length];
            void Preview(int i)
            {
                if (plan.Index.CanPreview(keys[i]))
                    rows[i] = BuildListEntry(keys[i], plan.Names, includeHistory, plan.Index, null, null);
            }
            if (plan.Index?.ParallelReads == true && keys.Length > 1)
                Parallel.For(0, keys.Length, new ParallelOptions { MaxDegreeOfParallelism = 4 }, Preview);
            else if (plan.Index != null)
                for (int i = 0; i < keys.Length; i++) Preview(i);
            using (LegacyImporter?.BeginListScope(plan.Index))
            {
                for (int i = 0; i < keys.Length; i++)
                    rows[i] ??= BuildListEntry(keys[i], plan.Names, includeHistory, null, plan.Index, plan.SettingsJournalError);
            }
            return rows;
        }

        private JObject BuildListEntry(string slot, IDictionary<string, string> displayNames, bool includeHistory,
            LegacySaveImporter.ListIndex index, LegacySaveImporter.ListIndex scopeIndex, string settingsJournalError = null)
        {
            string jsonPath = Path.Combine(_savesDir, slot + ".json");
            bool hasJson = index != null ? index.HasEntry(jsonPath)
                : scopeIndex != null ? scopeIndex.HasEntry(jsonPath)
                : File.Exists(jsonPath);
            var entry = new JObject { ["slotKey"] = slot, ["slot"] = slot,
                ["tombstoned"] = false, ["inconsistent"] = false };
            bool legacyTombstone = false;
            try
            {
                if (index != null)
                {
                    TryReadUnmigratedProjection(slot, index, out string saveToken, out bool deleted, out bool corrupt, out var fields, out var errorInfo);
                    if (deleted)
                    {
                        entry["tombstoned"] = true;
                        entry["inconsistent"] = false;
                        entry["saveToken"] = saveToken;
                    }
                    else if (corrupt && fields == null)
                    {
                        entry["corrupt"] = true;
                        if (errorInfo != null)
                        {
                            entry["errorCode"] = errorInfo.Code;
                            entry["errorCategory"] = errorInfo.Category;
                            if (!string.IsNullOrEmpty(errorInfo.BookId)) entry["bookId"] = errorInfo.BookId;
                            if (!string.IsNullOrEmpty(errorInfo.RunSlot)) entry["runSlot"] = errorInfo.RunSlot;
                            if (!string.IsNullOrEmpty(errorInfo.RouteId)) entry["routeId"] = errorInfo.RouteId;
                        }
                    }
                    else
                    {
                        entry["tombstoned"] = false;
                        entry["inconsistent"] = false;
                        entry["saveToken"] = saveToken;
                        if (corrupt)
                        {
                            entry["repairable"] = true;
                            entry["errorCode"] = "has_fffd";
                            entry["errorCategory"] = "storage_corrupt";
                        }
                        entry.Merge(SlotProfileReader.BuildArchiveFields(jsonPath, hasJson, fields, corrupt));
                        if (entry.Value<bool?>("repairable") == true) entry["corrupt"] = true;
                    }
                }
                else
                {
                    bool deleted = scopeIndex != null
                        ? scopeIndex.HasStoreTombstone(slot)
                        : LegacySaveImporter.CheckBackupPath(Path.Combine(_savesDir, slot + ".tombstone"));
                    legacyTombstone = scopeIndex != null
                        ? scopeIndex.HasLegacyTombstone(slot)
                        : LegacyImporter?.HasLegacyTombstone(slot) == true;
                    entry["tombstoned"] = deleted || legacyTombstone;
                    entry["inconsistent"] = deleted && hasJson;
                    if (!deleted)
                    {
                        bool globalJournalBlocked = settingsJournalError != null && LegacyImporter != null;
                        if (globalJournalBlocked)
                        {
                            // Codex N2: display-only preview when global legacy SettingsWriteJournal
                            // is broken; healthy slots stay readable without saveToken (no writes).
                            var preview = LegacyImporter.PreviewIgnoringGlobalJournal(_jsonStore, slot, includeDeleted: true);
                            if (preview?.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(preview))
                            {
                                entry["tombstoned"] = true;
                                entry["inconsistent"] = false;
                            }
                            else if (preview != null)
                            {
                                entry["tombstoned"] = false;
                                entry["inconsistent"] = false;
                                entry["settingsJournalBlocked"] = true;
                                entry["errorCode"] = settingsJournalError;
                                entry["errorCategory"] = "settings_journal";
                                if (includeHistory && preview.Current is { } image)
                                {
                                    bool hasAnyHistory = false;
                                    if (image.Rev > 1 || image.Previous.Length > 0)
                                    {
                                        try
                                        {
                                            var history = ListJsonHistory(image);
                                            if (history.Length > 0) hasAnyHistory = true;
                                        }
                                        catch (Exception) { entry["historyUnavailable"] = true; }
                                    }
                                    if (!hasAnyHistory)
                                    {
                                        try { if (_jsonStore.ListRecoverableBackups(slot).Length > 0) hasAnyHistory = true; }
                                        catch (Exception) { }
                                    }
                                    if (hasAnyHistory) entry["jsonHistory"] = true;
                                }
                                var fields = SlotProfileReader.ExtractDataFields(preview.Data, out bool corrupt);
                                if (corrupt)
                                {
                                    entry["repairable"] = true;
                                    entry["errorCode"] = "has_fffd";
                                    entry["errorCategory"] = "storage_corrupt";
                                }
                                entry.Merge(SlotProfileReader.BuildArchiveFields(jsonPath, hasJson, fields, corrupt));
                                if (entry.Value<bool?>("repairable") == true) entry["corrupt"] = true;
                            }
                        }
                        else if (LegacyImporter == null || LegacyImporter.IsMigrated(_jsonStore, slot))
                        {
                            if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot))
                                throw new InvalidDataException("invalid_permanent_slot");
                            ReadMigratedProjection(slot, out var image, out var fields, out bool corrupt);
                            if (image.Deleted)
                            {
                                entry["tombstoned"] = true;
                                entry["inconsistent"] = false;
                                entry["saveToken"] = image.Digest;
                            }
                            else
                            {
                                entry["tombstoned"] = false;
                                entry["inconsistent"] = false;
                                entry["saveToken"] = image.Digest;
                                if (includeHistory)
                                {
                                    bool hasAnyHistory = false;
                                    if (image.Rev > 1 || image.Previous.Length > 0)
                                    {
                                        try
                                        {
                                            var history = ListJsonHistory(image);
                                            if (history.Length > 0) hasAnyHistory = true;
                                            if (image.Request.Kind == "edit" && history.Any(image.Follows))
                                                entry["editUndoToken"] = image.Digest;
                                        }
                                        catch (Exception) { entry["historyUnavailable"] = true; }
                                    }
                                    if (!hasAnyHistory)
                                    {
                                        try { if (_jsonStore.ListRecoverableBackups(slot).Length > 0) hasAnyHistory = true; }
                                        catch (Exception) { }
                                    }
                                    if (hasAnyHistory) entry["jsonHistory"] = true;
                                }
                                if (corrupt)
                                {
                                    entry["repairable"] = true;
                                    entry["errorCode"] = "has_fffd";
                                    entry["errorCategory"] = "storage_corrupt";
                                }
                                entry.Merge(SlotProfileReader.BuildArchiveFields(jsonPath, hasJson, fields, corrupt));
                                if (entry.Value<bool?>("repairable") == true) entry["corrupt"] = true;
                            }
                        }
                        else
                        {
                            var preview = PreviewJsonSlot(slot, includeDeleted: true);
                            if (preview?.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(preview))
                            {
                                entry["tombstoned"] = true;
                                entry["inconsistent"] = false;
                                entry["saveToken"] = preview.Token;
                            }
                            else if (preview != null)
                            {
                                entry["tombstoned"] = false;
                                entry["inconsistent"] = false;
                                entry["saveToken"] = preview.Token;
                                var fields = SlotProfileReader.ExtractDataFields(preview.Data, out bool corrupt);
                                if (corrupt)
                                {
                                    entry["repairable"] = true;
                                    entry["errorCode"] = "has_fffd";
                                    entry["errorCategory"] = "storage_corrupt";
                                }
                                entry.Merge(SlotProfileReader.BuildArchiveFields(jsonPath, hasJson, fields, corrupt));
                                if (entry.Value<bool?>("repairable") == true) entry["corrupt"] = true;
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                var info = SaveFailureClassifier.Classify(ex);
                LogManager.Log("[ArchiveTask] list slot blocked: slot=" + slot
                    + " code=" + info.Code + " category=" + info.Category + " detail=" + info.SafeLogText);
                if (legacyTombstone && hasJson) entry["inconsistent"] = true;
                entry["corrupt"] = true;
                entry["errorCode"] = info.Code;
                entry["errorCategory"] = info.Category;
                if (!string.IsNullOrEmpty(info.BookId)) entry["bookId"] = info.BookId;
                if (!string.IsNullOrEmpty(info.RunSlot)) entry["runSlot"] = info.RunSlot;
                if (!string.IsNullOrEmpty(info.RouteId)) entry["routeId"] = info.RouteId;
                if (includeHistory)
                {
                    try
                    {
                        if (_jsonStore.ListRecoverableBackups(slot).Length > 0)
                            entry["jsonHistory"] = true;
                    }
                    catch (Exception) { }
                }
            }
            entry["displayName"] = _slotCatalog.ResolveDisplayName(
                slot,
                entry.Value<string>("characterName"),
                displayNames);
            return entry;
        }

    }
}
