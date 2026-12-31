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
        private sealed record RoleList(string[] Keys, IDictionary<string, string> Names, LegacySaveImporter.ListIndex Index);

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
                                    respond(new JObject { ["success"] = true, ["partial"] = true, ["slots"] = new JArray(rows) });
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
                }
                catch (Exception) { result = new JObject { ["success"] = false, ["error"] = "archive_list_unavailable" }; }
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
                    LogManager.Log("[ArchiveTask] history discovery unavailable: " + e.GetType().Name);
                }
                if (LegacyImporter != null)
                {
                    try
                    {
                        slots.UnionWith(LegacyImporter.Discover());
                        index = new LegacySaveImporter.ListIndex(LegacyImporter);
                    }
                    catch (Exception e) { LogManager.Log("[ArchiveTask] legacy discovery unavailable: " + e.GetType().Name); }
                }
                // A display-name alias cannot change the physical spelling of a discovered slot.
                slots.UnionWith(names.Keys);
            }
            return new RoleList(slots.Where(slot => AllowedSlot(slot) && BookshelfTask.IsPermanentSlot(slot))
                .OrderBy(slot => slot, StringComparer.Ordinal).ToArray(), names, index);
        }

        private JObject[] ReadRows(RoleList plan, string[] keys, bool includeHistory)
        {
            // Only stateless native parses of independent old files may run in
            // parallel. History, journals and the current store stay on the FIFO.
            var rows = new JObject[keys.Length];
            void Preview(int i)
            {
                if (plan.Index.CanPreview(keys[i]))
                    rows[i] = BuildListEntry(keys[i], plan.Names, includeHistory, plan.Index);
            }
            if (plan.Index?.ParallelReads == true && keys.Length > 1)
                Parallel.For(0, keys.Length, new ParallelOptions { MaxDegreeOfParallelism = 4 }, Preview);
            else if (plan.Index != null)
                for (int i = 0; i < keys.Length; i++) Preview(i);
            for (int i = 0; i < keys.Length; i++)
                rows[i] ??= BuildListEntry(keys[i], plan.Names, includeHistory, null);
            return rows;
        }

        private JObject BuildListEntry(string slot, IDictionary<string, string> displayNames, bool includeHistory,
            LegacySaveImporter.ListIndex index)
        {
            string jsonPath = Path.Combine(_savesDir, slot + ".json");
            bool hasJson = File.Exists(jsonPath);
            var entry = new JObject { ["slotKey"] = slot, ["slot"] = slot,
                ["tombstoned"] = false, ["inconsistent"] = false };
            bool legacyTombstone = false;
            try
            {
                var preview = index?.Preview(slot);
                bool deleted = false;
                if (index == null)
                {
                    deleted = LegacySaveImporter.CheckBackupPath(Path.Combine(_savesDir, slot + ".tombstone"));
                    legacyTombstone = LegacyImporter?.HasLegacyTombstone(slot) == true;
                    entry["tombstoned"] = deleted || legacyTombstone;
                    entry["inconsistent"] = deleted && hasJson;
                    if (!deleted) preview = PreviewJsonSlot(slot, includeDeleted: true);
                }
                if (preview?.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(preview))
                {
                    deleted = true;
                    entry["tombstoned"] = true;
                    entry["inconsistent"] = false;
                    entry["saveToken"] = preview.Token;
                }
                else if (preview != null)
                {
                    entry["tombstoned"] = false;
                    entry["inconsistent"] = false;
                    entry["saveToken"] = preview.Token;
                    if (includeHistory && preview.Current is { } image && (image.Rev > 1 || image.Previous.Length > 0))
                    {
                        try
                        {
                            var history = ListJsonHistory(image);
                            if (history.Length > 0) entry["jsonHistory"] = true;
                            if (image.Request.Kind == "edit" && history.Any(image.Follows))
                                entry["editUndoToken"] = preview.Token;
                        }
                        catch (Exception) { entry["historyUnavailable"] = true; }
                    }
                    if (preview.Damaged) entry["repairable"] = true;
                }
                if (!deleted) entry.Merge(SlotProfileReader.ReadArchiveFields(jsonPath, slot, hasJson, preview.Data));
                if (entry.Value<bool?>("repairable") == true) entry["corrupt"] = true;
            }
            catch (Exception)
            {
                if (legacyTombstone && hasJson) entry["inconsistent"] = true;
                entry["corrupt"] = true;
            }
            entry["displayName"] = _slotCatalog.ResolveDisplayName(
                slot,
                entry.Value<string>("characterName"),
                displayNames);
            return entry;
        }

    }
}
