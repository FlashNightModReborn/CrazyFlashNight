using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.ExceptionServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using static CF7Launcher.Save.SlotProfileReader;

namespace CF7Launcher.Tasks
{
    /// <summary>
    /// archive async handler：Flash 存盘后将 mydata JSON 副本推送到 Launcher 落盘。
    /// shadow 既是运行中冗余副本，也是启动期与 SOL 比时间戳的候选快照。
    ///
    /// 内置一致性校验：每次 shadow 与上一次做语义级 diff，检测异常变化。
    ///
    /// 顺序模型（R3a）：所有 archive 操作进入进程内单 FIFO executor（全局单消费者）。
    /// XmlSocket 单 read loop 按到达顺序调用 <see cref="HandleAsync"/>，executor 严格按
    /// 入队顺序逐条执行，shadow/load/delete/reset/list/load_raw 不会互相超车；
    /// 同步 seed、清理与原槽重建也经过同一顺序门。
    /// tombstone 检查、一致性基线比较、物理写入、accepted-state（_prevSnapshots）更新
    /// 在同一 _lock 临界区内完成；普通 shadow / seed / userEdit / repair 一律不清
    /// tombstone。清理副本保留墓碑；原槽重建按建角回执提交新副本后才能解除。
    ///
    /// 协议：
    ///   请求 payload: { op: "shadow", slot: "savePath", data: {mydata} }
    ///                 { op: "load",   slot: "savePath" }
    ///                 { op: "list" }
    ///   响应: { success: true, task: "archive", ... }
    ///      或 { success: false, task: "archive", error: "..." }
    /// </summary>
    public class ArchiveTask : CF7Launcher.Save.IArchiveStateProbe, CF7Launcher.Save.IArchiveShadowWriter
    {
        private readonly string _savesDir;
        private readonly object _lock = new object();
        private readonly SaveSlotCatalog _slotCatalog;
        private readonly ArchiveEditHistory _editorHistory;
        private readonly RebuildBackupStore _rebuildBackups;
        internal RuntimeHandoff Handoff;
        internal void DrainShadows() => RunOnFifo(() => true);
        internal SettingsShadowOrder SettingsShadows;
        internal bool TryDrainShadows(int timeoutMs)
        {
            var done = new System.Threading.Tasks.TaskCompletionSource<bool>(
                System.Threading.Tasks.TaskCreationOptions.RunContinuationsAsynchronously);
            _opQueue.Add(() => done.TrySetResult(true));
            return done.Task.Wait(timeoutMs);
        }
        internal Func<string,bool> SettingsWriteAdmission;
        internal bool CanMutateSlot(string slot)
        {
            try { return (Handoff?.Allowed(slot) ?? true) && (SettingsWriteAdmission?.Invoke(slot) ?? true); } catch { return false; }
        }

        // R3a 顺序门：全局单 FIFO 消费者。入队顺序 == HandleAsync 调用顺序 == 消息到达顺序。
        private readonly BlockingCollection<Action> _opQueue = new BlockingCollection<Action>();
        private readonly Thread _opThread;

        /// <summary>
        /// 测试钩子：shadow 通过校验、进入写入临界区之前触发（在 FIFO 线程上）。
        /// 用于强制"后到消息先完成"的乱序条件，验证顺序门。生产环境恒为 null。
        /// </summary>
        internal Action<string> ShadowWriteGateForTests;

        /// <summary>saves 目录路径（供 BootstrapMessageHandler 读取）。</summary>
        public string SavesDir { get { return _savesDir; } }
        public SaveSlotCatalog SlotCatalog { get { return _slotCatalog; } }
        public RebuildBackupStore RebuildBackups { get { return _rebuildBackups; } }

        /// <summary>
        /// 同步读 shadow JSON。SolResolver 专用。
        /// 与 HandleShadow 写操作共享 <c>_lock</c>，保证读到的要么是写前、要么是写后完整数据。
        /// 不触碰 <c>_prevSnapshots</c>（一致性基线只在写入成功后的 _lock 临界区内更新）。
        /// tombstone 判定独立，调用方应先调 <see cref="IsTombstoned"/>。
        /// </summary>
        public bool TryLoadShadowSync(string slot, out JObject data, out string error)
        {
            data = null;
            error = null;
            string exact;
            if (!SaveSlotKey.TryValidateExisting(slot, out exact))
            {
                error = "invalid_slot_key";
                return false;
            }
            string path = Path.Combine(_savesDir, exact + ".json");
            lock (_lock)
            {
                if (!File.Exists(path))
                {
                    error = "not_found";
                    return false;
                }
                try
                {
                    string content = File.ReadAllText(path, Encoding.UTF8);
                    data = JObject.Parse(content);
                    return true;
                }
                catch (Exception ex)
                {
                    error = ex.Message;
                    return false;
                }
            }
        }

        /// <summary>
        /// seed / repair 同步写 shadow。经 FIFO 顺序门排队（与 bus 消息同一顺序门），
        /// tombstone 检查、原子写入、一致性基线更新在同一 _lock 临界区完成。
        /// seed/repair 不清 tombstone：被删槽位只有显式 reset / recreate 才能复活。
        /// </summary>
        public bool TrySeedShadowSync(string slot, JObject data, out string targetPath, out string error)
        {
            if (Handoff?.Protected(slot) == true)
            {
                targetPath = null;
                error = "runtime_handoff_protected";
                return false;
            }
            return TryAdoptShadowSync(slot, data, null, out targetPath, out error);
        }

        internal bool TryAdoptShadowSync(string slot, JObject data, string expectedHash, out string targetPath, out string error)
        {
            targetPath = null;
            error = null;
            if (data == null)
            {
                error = "missing data";
                return false;
            }

            string safeName;
            if (!SaveSlotKey.TryValidateExisting(slot, out safeName))
            {
                error = "invalid_slot_key";
                return false;
            }
            JObject snapshot = data.DeepClone() as JObject;
            string json = snapshot.ToString(Formatting.None);
            string acceptedPath = null;
            string rejectedError = null;
            bool accepted = RunOnFifo(delegate
            {
                lock (_lock)
                {
                    string path;
                    string writeError;
                    if (expectedHash != null && RuntimeHandoff.Stamp(Path.Combine(_savesDir, safeName + ".json")) != expectedHash)
                    {
                        rejectedError = "handoff_target_changed";
                        return false;
                    }
                    if (!TryWriteShadowAtomicLocked(safeName, json, out path, out writeError))
                    {
                        rejectedError = writeError;
                        return false;
                    }
                    // 写入已被接受：同一临界区内更新 accepted-state 基线。
                    // 克隆快照：调用方仍持有 data 所有权，可能继续复用/修改。
                    _prevSnapshots[safeName] = snapshot;
                    _defeatedUnitCache.Remove(safeName);
                    acceptedPath = path;
                    return true;
                }
            });
            if (!accepted)
            {
                error = rejectedError;
                return false;
            }

            targetPath = acceptedPath;
            LogManager.Log("[ArchiveTask] seed shadow saved: slot=" + safeName + " path=" + targetPath);
            return true;
        }

        /// <summary>
        /// 原子写 shadow（调用方必须已持有 _lock，且通常已在 FIFO 顺序门上）。
        /// tombstone 存在即拒绝（slot_tombstoned），任何非 recreate 路径都不得清除墓碑。
        /// </summary>
        private bool TryWriteShadowAtomicLocked(string safeName, string data, out string targetPath, out string error, bool editorWrite = false)
        {
            targetPath = Path.Combine(_savesDir, safeName + ".json");
            error = null;
            if(!CanMutateSlot(safeName)) { error="settings_recovery_required";return false; }
            string tombPath = Path.Combine(_savesDir, safeName + ".tombstone");

            if (File.Exists(tombPath))
            {
                error = "slot_tombstoned";
                return false;
            }

            try
            {
                string destination = targetPath;
                void Write() => DurableFileWriter.WriteAllText(destination, data, new UTF8Encoding(false));
                if (editorWrite) Write(); else _editorHistory.InvalidateDuring(safeName, Write);
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }

        /// <summary>
        /// 墓碑检查。SolResolver 专用，语义对齐 HandleLoad 的 tombstone 判定。
        /// </summary>
        public bool IsTombstoned(string slot)
        {
            string safe;
            if (!SaveSlotKey.TryValidateExisting(slot, out safe))
                return false;
            string tombPath = Path.Combine(_savesDir, safe + ".tombstone");
            lock (_lock)
            {
                return File.Exists(tombPath);
            }
        }

        public bool SlotExistsSync(string slot)
        {
            string exact;
            if (!SaveSlotKey.TryValidateExisting(slot, out exact))
                throw new ArgumentException("invalid slot key", "slot");
            if (Handoff?.Allowed(exact) == false) return false;
            bool physicalExists;
            lock (_lock)
            {
                physicalExists = File.Exists(Path.Combine(_savesDir, exact + ".json"))
                    || File.Exists(Path.Combine(_savesDir, exact + ".tombstone"));
            }
            if (physicalExists)
                return true;

            // AS2 remains the save authority, so a successful local flush may
            // outlive the best-effort shadow projection. Durable Host metadata
            // is therefore also a known slot identity for the next bootstrap.
            return _slotCatalog.ReadAll().ContainsKey(exact) || Handoff?.HasPeerSlot(exact) == true
                || Handoff?.HasRecoverySlot(exact) == true;
        }

        /// <summary>
        /// Physical cleanup never exposes the old Flash SOL, including on failure or restart.
        /// </summary>
        public void ResetSlotSync(string slot)
        {
            ClearShadowSync(slot, null, null);
        }

        internal void PrepareRebuildSync(string slot, string callId, string priorSolHash)
        {
            if (string.IsNullOrEmpty(callId)) throw new ArgumentException("missing rebuild call", nameof(callId));
            ClearShadowSync(slot, callId, priorSolHash);
        }

        private void ClearShadowSync(string slot, string rebuildCallId, string priorSolHash)
        {
            string key = SanitizeSlotName(slot);
            RunOnFifo(delegate
            {
                lock (_lock)
                {
                    if (!CanMutateSlot(key)) throw new InvalidOperationException("settings_recovery_required");
                    string marker = Path.Combine(_savesDir, key + ".tombstone");
                    string shadow = Path.Combine(_savesDir, key + ".json");
                    bool wasLive = rebuildCallId != null && !File.Exists(marker);
                    _editorHistory.InvalidateDuring(key, () =>
                    {
                        WriteDeletionMarkerLocked(key, rebuildCallId, priorSolHash);
                        try { File.Delete(shadow); }
                        catch (IOException ex) when (wasLive && IsSharingViolation(ex) && File.Exists(shadow))
                        {
                            if (ReadDeletionMarker(marker).Value<string>("rebuildCallId") == rebuildCallId)
                                File.Delete(marker);
                            throw;
                        }
                    }, () => !File.Exists(marker));
                    _prevSnapshots.Remove(key);
                    _defeatedUnitCache.Remove(key);
                    if (string.Equals(_lastActiveSlot, key, StringComparison.OrdinalIgnoreCase))
                        _lastActiveSlot = null;
                }
            });
        }

        private void WriteDeletionMarkerLocked(string key, string rebuildCallId, string priorSolHash = null)
        {
            var marker = new JObject { ["deletedAt"] = DateTime.UtcNow.ToString("o") };
            if (rebuildCallId != null) marker["rebuildCallId"] = rebuildCallId;
            if (priorSolHash != null) marker["priorSolHash"] = priorSolHash;
            DurableFileWriter.WriteAllText(Path.Combine(_savesDir, key + ".tombstone"),
                marker.ToString(Formatting.None), new UTF8Encoding(false));
        }

        private static bool IsSharingViolation(IOException error)
        {
            int code = error.HResult & 0xffff;
            return code == 32 || code == 33;
        }

        private static JObject ReadDeletionMarker(string path)
        {
            string text = File.ReadAllText(path, Encoding.UTF8);
            try { return JObject.Parse(text); }
            catch (JsonException) { return new JObject(); } // Older markers only recorded deletion by their presence.
        }

        internal void ConfirmRebuildSync(string slot, string callId, string characterName)
        {
            string key = SanitizeSlotName(slot);
            if (string.IsNullOrEmpty(callId) || string.IsNullOrEmpty(characterName))
                throw new InvalidDataException("rebuild_receipt_invalid");
            RunOnFifo(delegate
            {
                lock (_lock)
                {
                    if (!CanMutateSlot(key)) throw new InvalidOperationException("settings_recovery_required");
                    string marker = Path.Combine(_savesDir, key + ".tombstone");
                    var deletion = ReadDeletionMarker(marker);
                    if (!string.Equals(deletion.Value<string>("rebuildCallId"), callId, StringComparison.Ordinal))
                        throw new InvalidOperationException("rebuild_superseded");
                    deletion["confirmedCharacter"] = characterName;
                    DurableFileWriter.WriteAllText(marker, deletion.ToString(Formatting.None), new UTF8Encoding(false));
                }
            });
        }

        internal bool PublishConfirmedRebuild(string key, SolResolver resolver, string swfPath)
        {
            string marker = Path.Combine(_savesDir, SanitizeSlotName(key) + ".tombstone");
            return RunOnFifo(delegate
            {
                lock (_lock)
                {
                    if (!File.Exists(marker) || !CanMutateSlot(key)) return false;
                    var deletion = ReadDeletionMarker(marker);
                    string name = deletion.Value<string>("confirmedCharacter");
                    if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(deletion.Value<string>("rebuildCallId"))) return false;
                    JObject snapshot = resolver.ReadFlushedCharacter(key, swfPath, name, deletion.Value<string>("priorSolHash"));
                    if (snapshot == null) return false;
                    // Even an interrupted publication keeps the marker until the new JSON is durable.
                    DurableFileWriter.WriteAllText(Path.Combine(_savesDir, key + ".json"),
                        snapshot.ToString(Formatting.None), new UTF8Encoding(false));
                    File.Delete(marker);
                    _prevSnapshots[key] = snapshot;
                    _defeatedUnitCache.Remove(key);
                    return true;
                }
            });
        }

        internal void RecoverConfirmedRebuilds(SolResolver resolver, string swfPath)
        {
            foreach (string path in Directory.GetFiles(_savesDir, "*.tombstone"))
            {
                string key = Path.GetFileNameWithoutExtension(path);
                if (!SaveSlotKey.IsValidExisting(key)) continue;
                if (Handoff?.Allowed(key) == false || Handoff?.Protected(key) == true) continue;
                try { PublishConfirmedRebuild(key, resolver, swfPath); }
                catch (Exception ex) { LogManager.Log("[ArchiveTask] rebuild remains protected slot=" + key + " " + ex.Message); }
            }
        }

        /// <summary>Reclaim only the exact terminal run already receipted by its origin.
        /// A tombstone prevents a late shadow/SOL from resurrecting the temporary slot.</summary>
        public bool TryRetireSettledBookRun(string originSlot)
        {
            if (!SaveSlotKey.TryValidateExisting(originSlot, out string origin)
                || origin.StartsWith("bookrun_", StringComparison.OrdinalIgnoreCase)) return false;
            return RunOnFifo(() => {
                lock (_lock)
                {
                    if (IsTombstoned(origin) || !TryLoadShadowSync(origin, out JObject parent, out _)) return false;
                    if (!SaveMigrator.ValidateResolvedSnapshot(parent)
                        || parent["ext"]?["bookRun"] != null && parent["ext"]["bookRun"].Type != JTokenType.Null) return false;
                    var shelf = parent["ext"]?["bookshelf"] as JObject;
                    var recruit = parent["ext"]?["wastelandRecruit"] as JObject;
                    bool retired = false;
                    foreach (var source in new[] { shelf, recruit })
                    {
                        if (source == null || source["active"] != null && source["active"].Type != JTokenType.Null) continue;
                        string runSlot = source.Value<string>("lastRun");
                        if (runSlot == null || !Regex.IsMatch(runSlot, @"^bookrun_[a-f0-9]{24}$")) continue;
                        string runPath = Path.Combine(_savesDir, runSlot + ".json");
                        if (!IsTombstoned(runSlot))
                        {
                            if (!TryLoadShadowSync(runSlot, out JObject saved, out _)) continue;
                            var run = saved["ext"]?["bookRun"] as JObject;
                            if (!SaveMigrator.ValidateResolvedSnapshot(saved) || run?.Value<string>("slot") != runSlot || run.Value<string>("originSlot") != origin
                                || !(new[] { "victory", "failure", "defeat", "retreat", "abandoned" }.Contains(run.Value<string>("outcome"))
                                    || ExplicitCf6Settlement(shelf, run))) continue;
                            // Same atomic deletion authority used by the normal archive delete operation.
                            HandleDelete(new JObject { ["slot"] = runSlot });
                            // Settings recovery can refuse deletion without throwing. Keep the run retryable.
                            if (!IsTombstoned(runSlot)) continue;
                        }
                        // Reconcile leftovers only after the deletion authority has committed.
                        File.Delete(runPath);
                        foreach (string suffix in new[] { ".json.previous-", ".json.tmp-" })
                            foreach (string residue in Directory.GetFiles(_savesDir, runSlot + suffix + "*"))
                                if (Regex.IsMatch(Path.GetFileName(residue).Substring((runSlot + suffix).Length), @"^[a-fA-F0-9]{32}$"))
                                    File.Delete(residue);
                        Cf6CheckpointStore.Retire(_savesDir, runSlot);
                        _prevSnapshots.Remove(runSlot);
                        _defeatedUnitCache.Remove(runSlot);
                        retired = true;
                    }
                    return retired;
                }
            });
        }

        private static bool ExplicitCf6Settlement(JObject shelf, JObject run)
        {
            if ((string)run["bookId"] != "cf6-sting" || (string)run["outcome"] != "active") return false;
            string route = (string)run["routeId"];
            if (route != "historical" && route != "type61") return false;
            var records = shelf["routes"]?["cf6-sting." + route] as JObject;
            return new[] { records?["history"], records?["reloaded"]?["history"] }.OfType<JArray>()
                .Any(history => history.OfType<JObject>().Any(row => (string)row["runId"] == (string)run["slot"]
                    && (string)row["bookId"] == "cf6-sting" && (string)row["routeId"] == route));
        }

        internal bool StoreCf6Checkpoint(Cf6CheckpointStore checkpoints, JObject enrollment, JObject body)
        {
            // Serialize a late Flash retry with the same tombstone authority used for explicit settlement.
            return RunOnFifo(() => {
                lock (_lock)
                {
                    string slot = (string)enrollment["slot"];
                    if (IsTombstoned(slot)) throw new InvalidDataException("CF6 run already settled");
                    return checkpoints.Capture(enrollment, body);
                }
            });
        }

        public void QueueSettledBookRunCleanup(string originSlot)
        {
            _opQueue.Add(() => {
                try { TryRetireSettledBookRun(originSlot); }
                catch (Exception error) { LogManager.Log("[ArchiveTask] book cleanup pending: " + error.GetType().Name); }
            });
        }

        // 一致性校验基线（accepted-state）：每个 slot 上一份"已接受"的 shadow 快照。
        // R3a：只在写入成功且被接受后更新，且与 tombstone 检查 / 物理写入同一 _lock
        // 临界区；失败或被拒候选不得污染基线。所有访问都在 _lock 下进行。
        private readonly Dictionary<string, JObject> _prevSnapshots = new Dictionary<string, JObject>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, (DateTime LastWriteUtc, long Length, JObject Source, string[] Keys)> _defeatedUnitCache =
            new Dictionary<string, (DateTime LastWriteUtc, long Length, JObject Source, string[] Keys)>(StringComparer.OrdinalIgnoreCase);
        private string _lastActiveSlot;

        internal string LastActiveSlot
        {
            get { lock (_lock) return _lastActiveSlot; }
        }

        internal void ClearLastActiveSlot()
        {
            lock (_lock) _lastActiveSlot = null;
        }

        internal string[] GetDefeatedUnitKeys(string slot)
        {
            if (!SaveSlotKey.TryValidateExisting(slot ?? "", out string safeName))
                return Array.Empty<string>();
            string jsonPath = Path.Combine(_savesDir, safeName + ".json");
            string tombPath = Path.Combine(_savesDir, safeName + ".tombstone");
            lock (_lock)
            {
                if (File.Exists(tombPath)) return Array.Empty<string>();
                if (_prevSnapshots.TryGetValue(safeName, out JObject liveSnap) && liveSnap != null)
                {
                    if (_defeatedUnitCache.TryGetValue(safeName, out var memCached) && ReferenceEquals(memCached.Source, liveSnap))
                        return memCached.Keys;
                    string[] liveKeys = ExtractDefeatedUnitKeys(liveSnap);
                    _defeatedUnitCache[safeName] = (DateTime.MinValue, -1L, liveSnap, liveKeys);
                    return liveKeys;
                }
                if (!File.Exists(jsonPath)) return Array.Empty<string>();
                try
                {
                    var info = new FileInfo(jsonPath);
                    if (_defeatedUnitCache.TryGetValue(safeName, out var cached)
                        && cached.Source == null
                        && cached.LastWriteUtc == info.LastWriteTimeUtc
                        && cached.Length == info.Length)
                        return cached.Keys;
                    string content = File.ReadAllText(jsonPath, Encoding.UTF8);
                    JObject parsed = JObject.Parse(content);
                    string[] keys = ExtractDefeatedUnitKeys(parsed);
                    _defeatedUnitCache[safeName] = (info.LastWriteTimeUtc, info.Length, null, keys);
                    return keys;
                }
                catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is JsonException)
                {
                    return Array.Empty<string>();
                }
            }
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

        // INV-4: save discovery admits exact safe ASCII stems only and excludes
        // hidden metadata, backup, repair, and other internal JSON files.
        private static readonly Regex SlotJsonRegex =
            new Regex(@"^[^.][^.]*\.json$", RegexOptions.Compiled);
        private static readonly Regex SlotTombstoneRegex =
            new Regex(@"^[^.][^.]*\.tombstone$", RegexOptions.Compiled);

        public ArchiveTask(string projectRoot)
        {
            _savesDir = Path.Combine(projectRoot, "saves");
            _editorHistory = new ArchiveEditHistory(_savesDir);
            if (!Directory.Exists(_savesDir))
            {
                Directory.CreateDirectory(_savesDir);
                LogManager.Log("[ArchiveTask] Created saves directory: " + _savesDir);
            }
            _slotCatalog = new SaveSlotCatalog(_savesDir);
            _rebuildBackups = new RebuildBackupStore(_savesDir);

            // R3a 顺序门：全局单消费者 FIFO。archive 吞吐远不是瓶颈，优先正确性；
            // 以后确有 per-slot 并行需求再分片。
            _opThread = new Thread(OpLoop);
            _opThread.IsBackground = true;
            _opThread.Name = "ArchiveTask-FIFO";
            _opThread.Start();
        }

        /// <summary>FIFO 消费者主循环：严格按入队顺序逐条执行 archive 操作。</summary>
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

        /// <summary>
        /// 同步入口（seed/repair/reset）经同一 FIFO 顺序门执行并阻塞等待结果。
        /// 与 bus 消息保证同一到达顺序；FIFO 线程内可重入直连（防御性，当前无此路径）。
        /// </summary>
        private T RunOnFifo<T>(Func<T> op)
        {
            if (Thread.CurrentThread == _opThread)
                return op();

            using (ManualResetEventSlim done = new ManualResetEventSlim(false))
            {
                T result = default(T);
                Exception failure = null;
                _opQueue.Add(delegate
                {
                    try { result = op(); }
                    catch (Exception ex) { failure = ex; }
                    finally { done.Set(); }
                });
                done.Wait();
                if (failure != null)
                    ExceptionDispatchInfo.Capture(failure).Throw();
                return result;
            }
        }

        /// <summary>void 版 <see cref="RunOnFifo{T}"/>（reset 等无返回值同步入口）。</summary>
        private void RunOnFifo(Action op)
        {
            RunOnFifo(delegate
            {
                op();
                return true;
            });
        }

        /// <summary>
        /// bus 入口：消息按到达顺序入队，FIFO 消费者逐条处理。
        /// 替换原 ThreadPool.QueueUserWorkItem（完成顺序乱序，最后完成者覆写 slot）。
        /// </summary>
        public void HandleAsync(JObject message, Action<string> respond) => HandleAsync(message, respond, null);

        internal void HandleAsync(JObject message, Action<string> respond, SaveResolutionContext catalog)
        {
            // Capture the sending VM before the FIFO can be overtaken by a reconnect or slot change.
            var arrival = SettingsShadows?.Capture(message);
            _opQueue.Add(delegate
            {
                try
                {
                    string result = Process(message, catalog, arrival);
                    respond(result);
                }
                catch (Exception ex)
                {
                    LogManager.Log("[ArchiveTask] Exception: " + ex);
                    respond(BuildError("archive exception: " + ex.Message));
                }
            });
        }

        private string Process(JObject message, SaveResolutionContext catalog, SettingsShadowOrder.Arrival arrival)
        {
            JObject payload = message.Value<JObject>("payload");
            if (payload == null)
                return BuildError("missing payload");

            string op = payload.Value<string>("op");
            if (op == null)
                return BuildError("missing op");

            string slot = payload.Value<string>("slot");
            if (Handoff != null && SaveSlotKey.IsValidExisting(slot))
            {
                if (!Handoff.Allowed(slot)) return BuildError("trial_slot_only");
                if (Handoff.Protected(slot))
                {
                    if (op is "delete" or "reset") return BuildError("runtime_handoff_protected");
                    if (op == "undo_edit" || op == "shadow" && payload.Value<bool>("userEdit"))
                    {
                        try { return Handoff.Edit(slot, () => op == "shadow" ? HandleShadow(payload) : UndoEditorSave(payload)); }
                        catch (Exception ex)
                        {
                            LogManager.Log("[ArchiveTask] handoff edit blocked: " + ex.Message);
                            return BuildError("runtime_handoff_conflict");
                        }
                    }
                }
            }

            switch (op)
            {
                case "shadow":
                    return HandleShadow(payload, arrival);
                case "undo_edit":
                    return UndoEditorSave(payload);
                case "load":
                    return HandleLoad(payload);
                case "delete":
                    return catalog == null ? HandleDelete(payload) : DeleteCatalogSlot(payload, catalog, false);
                case "list":
                    return HandleList(catalog);
                case "reset":
                    if (catalog != null && payload["residueOnly"]?.Type == JTokenType.Boolean && (bool)payload["residueOnly"])
                        return DeleteCatalogSlot(payload, catalog, true);
                    return HandleReset(payload);
                case "load_raw":
                    return HandleLoadRaw(payload);
                default:
                    return BuildError("unknown op: " + op);
            }
        }

        // ==================== shadow ====================

        private string UndoEditorSave(JObject payload)
        {
            if (!SaveSlotKey.TryValidateExisting(payload.Value<string>("slot"), out string slot)) return BuildError("invalid_slot_key");
            lock (_lock)
            {
                if (!CanMutateSlot(slot)) return BuildError("settings_recovery_required");
                if (IsTombstoned(slot)) return BuildError("slot_tombstoned");
                if (!_editorHistory.TryRestore(slot, Path.Combine(_savesDir, slot + ".json"), payload.Value<string>("undoToken")))
                    return BuildError("editor_snapshot_changed");
                _prevSnapshots.Remove(slot);
                _defeatedUnitCache.Remove(slot);
            }
            return new JObject { ["success"] = true, ["slot"] = slot }.ToString(Formatting.None);
        }

        private string HandleShadow(JObject payload, SettingsShadowOrder.Arrival arrival = null)
        {
            string slot = payload.Value<string>("slot");
            if (string.IsNullOrEmpty(slot))
                return BuildError("missing slot");

            // data 可能是 JSON 对象或字符串
            JToken dataToken = payload["data"];
            if (dataToken == null)
                return BuildError("missing data");

            string data;
            JObject dataObj = null;
            if (dataToken.Type == JTokenType.String)
            {
                data = dataToken.Value<string>();
                try { dataObj = JObject.Parse(data); }
                catch { return BuildError("shadow_invalid_json"); }
            }
            else if (dataToken.Type == JTokenType.Object)
            {
                dataObj = (JObject)dataToken;
                data = dataObj.ToString(Formatting.None);
            }
            else
            {
                data = dataToken.ToString(Formatting.None);
            }

            if (string.IsNullOrEmpty(data))
                return BuildError("missing data");
            if (dataObj == null)
                return BuildError("shadow_invalid_json");

            string safeName;
            if (!SaveSlotKey.TryValidateExisting(slot, out safeName))
                return BuildError("invalid_slot_key");
            string tombPath = Path.Combine(_savesDir, safeName + ".tombstone");

            // Phase 2a userEdit 守卫：用户态编辑/导入（BootstrapMessageHandler 注入 userEdit:true）
            bool userEdit = payload["userEdit"] != null && (bool)payload["userEdit"];
            if (userEdit && dataObj != null)
            {
                // schema 结构校验
                string schemaErr;
                if (!ValidateSchemaStructure(dataObj, out schemaErr))
                    return BuildError(schemaErr);

                // 覆写 lastSaved 为本地时间（与 SaveManager.packTimestamp() 格式一致）
                dataObj["lastSaved"] = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
                data = dataObj.ToString(Formatting.None);

                LogManager.Log("[ArchiveTask] userEdit shadow: " + safeName);
            }

            SaveMigrator.NormalizeResolvedSnapshot(dataObj);
            if (!SaveMigrator.ValidateResolvedSnapshot(dataObj))
            {
                LogManager.Log("[ArchiveTask] rejected invalid shadow: " + safeName);
                return BuildError("shadow_snapshot_invalid");
            }
            data = dataObj.ToString(Formatting.None);

            // AS2 sends its full shadow before returning the settings result. Keep its original
            // FIFO position, without holding an archive, socket, UI or journal lock while waiting.
            if (!userEdit && arrival != null && !SettingsShadows.AwaitConfirmation(arrival, safeName, dataObj,
                    Path.Combine(_savesDir, safeName + ".json"), out var blocked))
            {
                LogManager.Log("[ArchiveTask] shadow refused: slot=" + safeName + " reason=" + blocked);
                return BuildError(blocked);
            }

            // 测试钩子：写入临界区前（FIFO 线程上），用于强制乱序完成条件。
            Action<string> gate = ShadowWriteGateForTests;
            if (gate != null) gate(safeName);

            // R3a 临界区：tombstone 检查、版本/一致性比较、物理写入、accepted-state
            // 更新在同一 _lock 内完成。普通 shadow 与 userEdit 一律不清 tombstone——
            // 只有显式 reset / recreate 能撤销墓碑；写失败或被拒不得污染基线。
            JArray warnings = null;
            string writeError = null;
            string writtenPath = null;
            bool accepted = false;
            lock (_lock)
            {
                if (File.Exists(tombPath))
                {
                    writeError = "slot_tombstoned";
                }
                else if (!userEdit && arrival != null && !SettingsShadows.CanPublish(arrival, safeName))
                {
                    writeError = "shadow_superseded";
                }
                else
                {
                    warnings = ComputeConsistencyWarnings(safeName, dataObj);
                    if (userEdit) _editorHistory.Prepare(safeName, Path.Combine(_savesDir, safeName + ".json"), data);
                    if (TryWriteShadowAtomicLocked(safeName, data, out writtenPath, out writeError, userEdit))
                    {
                        _prevSnapshots[safeName] = dataObj;
                        _defeatedUnitCache.Remove(safeName);
                        _lastActiveSlot = safeName;
                        accepted = true;
                    }
                }
            }
            if (!accepted)
                return BuildError(writeError ?? "shadow write failed");

            LogManager.Log("[ArchiveTask] Shadow saved: " + safeName + " (" + data.Length + " chars) path=" + writtenPath);

            JObject result = new JObject();
            result["success"] = true;
            result["task"] = "archive";
            result["slot"] = safeName;
            result["size"] = data.Length;
            if (warnings != null && warnings.Count > 0)
            {
                result["warnings"] = warnings;
                LogManager.Log("[ArchiveTask] Consistency warnings for " + safeName + ": " + warnings.ToString(Formatting.None));
            }
            return result.ToString(Formatting.None);
        }

        // ==================== 一致性校验 ====================

        /// <summary>
        /// 对比候选 shadow 与上一份已接受快照，检测异常变化。
        /// 返回 warning 列表（null = 首次无对比基准；空 = 正常）。
        /// R3a：只读基线、不更新——_prevSnapshots 只在写入成功且被接受后由调用方
        /// 在同一 _lock 临界区内更新。调用方必须已持有 _lock。
        /// </summary>
        private JArray ComputeConsistencyWarnings(string slot, JObject current)
        {
            JObject prev;
            _prevSnapshots.TryGetValue(slot, out prev);

            if (prev == null)
                return null; // 首次 shadow，无对比基准

            JArray warnings = new JArray();

            // 版本不应降级
            CheckStringNotRegressed(prev, current, "version", warnings);

            // 主角数据 mydata[0]
            JArray prevPlayer = prev.Value<JArray>("0");
            JArray curPlayer = current.Value<JArray>("0");

            if (prevPlayer != null && curPlayer != null)
            {
                // [0] 角色名不应变化（同一存档）
                string prevName = SafeStr(prevPlayer, 0);
                string curName = SafeStr(curPlayer, 0);
                if (prevName != null && curName != null && prevName != curName)
                {
                    warnings.Add("角色名变化: " + prevName + " -> " + curName);
                }

                // [3] 等级不应倒退
                CheckNumNotDecreased(prevPlayer, curPlayer, 3, "等级", warnings);

                // [2] 金钱不应变负
                double curMoney = SafeNum(curPlayer, 2);
                if (curMoney < 0)
                {
                    warnings.Add("金钱为负: " + curMoney);
                }
            }

            // 版本字段存在性
            if (current["version"] == null)
            {
                warnings.Add("缺少 version 字段");
            }

            return warnings;
        }

        private static void CheckStringNotRegressed(JObject prev, JObject current, string key, JArray warnings)
        {
            string pv = prev.Value<string>(key);
            string cv = current.Value<string>(key);
            if (pv != null && cv != null)
            {
                if (string.Compare(cv, pv, StringComparison.Ordinal) < 0)
                {
                    warnings.Add(key + " 降级: " + pv + " -> " + cv);
                }
            }
        }

        private static void CheckNumNotDecreased(JArray prev, JArray current, int index, string label, JArray warnings)
        {
            double pv = SafeNum(prev, index);
            double cv = SafeNum(current, index);
            if (!double.IsNaN(pv) && !double.IsNaN(cv) && cv < pv)
            {
                warnings.Add(label + " 倒退: " + pv + " -> " + cv);
            }
        }

        // ==================== load ====================

        private string HandleLoad(JObject payload)
        {
            string slot = payload.Value<string>("slot");
            if (string.IsNullOrEmpty(slot))
                return BuildError("missing slot");

            string safeName;
            if (!SaveSlotKey.TryValidateExisting(slot, out safeName))
                return BuildError("invalid_slot_key");
            string targetPath = Path.Combine(_savesDir, safeName + ".json");
            string tombPath = Path.Combine(_savesDir, safeName + ".tombstone");
            string data;
            targetPath = Handoff?.Preview(safeName) ?? targetPath;
            lock (_lock)
            {
                // tombstoned 优先判定：即便 .json 存在（inconsistent），也不加载，交给 Flash preload 走自清流程
                if (File.Exists(tombPath))
                    return BuildError("tombstoned: " + safeName);

                if (!File.Exists(targetPath))
                    return BuildError("slot not found: " + safeName);

                data = File.ReadAllText(targetPath, Encoding.UTF8);
                _lastActiveSlot = safeName;
            }

            JObject result = new JObject();
            result["success"] = true;
            result["task"] = "archive";
            result["slot"] = safeName;
            result["data"] = data;
            return result.ToString(Formatting.None);
        }

        // ==================== delete ====================

        private string HandleDelete(JObject payload)
        {
            string slot = payload.Value<string>("slot");
            if(!CanMutateSlot(slot))return BuildError("settings_recovery_required");
            if (string.IsNullOrEmpty(slot))
                return BuildError("missing slot");

            string safeName;
            if (!SaveSlotKey.TryValidateExisting(slot, out safeName))
                return BuildError("invalid_slot_key");
            string jsonPath = Path.Combine(_savesDir, safeName + ".json");
            // 原子写 .tombstone：先写 .tmp 再 rename；完成后删 .json（若存在）
            // 墓碑是删除权威；提交后的 JSON 清理失败只报告残件，不反转已提交事实。
            bool cleanupPending = false;
            lock (_lock)
            {
                _editorHistory.InvalidateDuring(safeName, () => WriteDeletionMarkerLocked(safeName, null));
                _prevSnapshots.Remove(safeName);
                _defeatedUnitCache.Remove(safeName);
                if (string.Equals(_lastActiveSlot, safeName, StringComparison.OrdinalIgnoreCase))
                    _lastActiveSlot = null;

                try { File.Delete(jsonPath); }
                catch (Exception ex)
                {
                    cleanupPending = true;
                    LogManager.Log("[ArchiveTask] deletion committed; shadow cleanup pending slot="
                        + safeName + " error=" + ex.Message);
                }

                LogManager.Log("[ArchiveTask] Tombstoned: " + safeName);
            }

            JObject result = new JObject();
            result["success"] = true;
            result["task"] = "archive";
            result["slot"] = safeName;
            result["tombstoned"] = true;
            if (cleanupPending) result["warning"] = "shadow_cleanup_pending";
            return result.ToString(Formatting.None);
        }

        // Player-facing deletion runs after Flash releases the slot. The bus notification and
        // rebuild paths retain their own order and never unlink a live SharedObject.
        private string DeleteCatalogSlot(JObject payload, SaveResolutionContext catalog, bool residueOnly)
        {
            if (!SaveSlotKey.TryValidateExisting(payload.Value<string>("slot"), out string key))
                return BuildError("invalid_slot_key");
            if (catalog.Archive != this || catalog.Locator == null || !Path.IsPathFullyQualified(catalog.SwfPath ?? ""))
                return BuildError("save_storage_unavailable");
            lock (_lock)
            {
                if (!CanMutateSlot(key)) return BuildError("settings_recovery_required");
                string path = Path.Combine(_savesDir, key + ".tombstone");
                bool deleted = File.Exists(path);
                if (residueOnly && !deleted) return BuildError("slot_not_deleted");
                if (!deleted && !SlotExistsSync(key)) return BuildError("slot_not_found");
                var marker = deleted ? ReadDeletionMarker(path) : new JObject();
                if (marker["rebuildCallId"] != null || marker["confirmedCharacter"] != null)
                    return BuildError("rebuild_pending");
                if (!_slotCatalog.CanRemoveDisplayName(out string error)) return BuildError("slot_catalog_unavailable");
                if (marker["deletedAt"] == null) marker["deletedAt"] = DateTime.UtcNow.ToString("o");
                marker["catalogCleanupPending"] = true;
                _editorHistory.InvalidateDuring(key, () => DurableFileWriter.WriteAllText(path,
                    marker.ToString(Formatting.None), new UTF8Encoding(false)));
                _prevSnapshots.Remove(key);
                _defeatedUnitCache.Remove(key);
                if (string.Equals(_lastActiveSlot, key, StringComparison.OrdinalIgnoreCase))
                    _lastActiveSlot = null;
                var result = new JObject { ["success"] = true, ["slot"] = key, ["task"] = "archive", ["tombstoned"] = true };
                if (residueOnly) result["reset"] = true;
                try
                {
                    File.Delete(Path.Combine(_savesDir, key + ".json"));
                    catalog.Locator.DeleteAllSolFiles(key, catalog.SwfPath);
                    if (!_slotCatalog.TryRemoveDisplayName(key, out error)) throw new IOException(error);
                    marker["catalogCleanupPending"] = false;
                    DurableFileWriter.WriteAllText(path, marker.ToString(Formatting.None), new UTF8Encoding(false));
                }
                catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
                {
                    LogManager.Log("[ArchiveTask] deleted slot has cleanup pending: " + key + " " + ex.Message);
                    result["warning"] = "slot_cleanup_pending";
                }
                return result.ToString(Formatting.None);
            }
        }

        // ==================== list ====================

        private string HandleList(SaveResolutionContext catalog)
        {
            JArray slots = new JArray();
            IDictionary<string, string> displayNames = _slotCatalog.ReadAll();
            // Windows identifies a single file across different casings. Keep its physical spelling for Flash.
            var slotNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (Directory.Exists(_savesDir))
            {
                // Merge physical shadows, tombstones, and durable Host catalog
                // identities. The resolver remains responsible for deciding
                // whether the matching AS2 SOL is snapshot/empty/corrupt.
                foreach (string f in Directory.GetFiles(_savesDir, "*.json"))
                {
                    string name = Path.GetFileName(f);
                    if (!SlotJsonRegex.IsMatch(name)) continue;
                    string slot = Path.GetFileNameWithoutExtension(f);
                    if (SaveSlotKey.IsValidExisting(slot)) slotNames.Add(slot);
                }
                foreach (string f in Directory.GetFiles(_savesDir, "*.tombstone"))
                {
                    string name = Path.GetFileName(f);
                    if (!SlotTombstoneRegex.IsMatch(name)) continue;
                    string slot = Path.GetFileNameWithoutExtension(f);
                    if (SaveSlotKey.IsValidExisting(slot)) slotNames.Add(slot);
                }
            }

            slotNames.UnionWith(displayNames.Keys);
            if (Handoff != null) slotNames.UnionWith(Handoff.PeerSlots());
            if (Handoff != null) slotNames.UnionWith(Handoff.RecoverySlots());
            foreach (string slot in slotNames)
            {
                // 内部临时角色只承载局内事务/结果，不是可续玩的常驻档案。
                if (slot.StartsWith("bookrun_", StringComparison.OrdinalIgnoreCase)) continue;
                if (Handoff?.Allowed(slot) == false) continue;
                slots.Add(BuildListEntry(slot, displayNames, catalog));
            }

            JObject result = new JObject();
            result["success"] = true;
            result["task"] = "archive";
            result["slots"] = slots;
            return result.ToString(Formatting.None);
        }

        private JObject BuildListEntry(
            string slot,
            IDictionary<string, string> displayNames, SaveResolutionContext catalog)
        {
            string jsonPath = Path.Combine(_savesDir, slot + ".json");
            string tombPath = Path.Combine(_savesDir, slot + ".tombstone");
            bool hasJson = File.Exists(jsonPath);
            bool hasTomb = File.Exists(tombPath);

            JObject entry = new JObject();
            entry["slotKey"] = slot;
            if (Handoff?.Protected(slot) == true) entry["runtimeHandoffProtected"] = true;
            if (Handoff?.NeedsRecovery(slot) == true) entry["runtimeRecovery"] = true;
            entry["slot"] = slot;
            // 不变式 4：.json 与 .tombstone 并存 == tombstoned（语义同 inconsistent，用单独字段区分 UX 表现）
            entry["tombstoned"] = hasTomb;
            entry["inconsistent"] = hasJson && hasTomb;
            if (hasTomb)
            {
                try
                {
                    var marker = ReadDeletionMarker(tombPath);
                    entry["rebuildPending"] = marker["confirmedCharacter"] != null;
                    entry["rebuildInProgress"] = marker["rebuildCallId"] != null;
                    if (catalog?.Locator != null && marker["rebuildCallId"] == null)
                    {
                        // Old markers may still have a Flash copy. Inspect without changing player files.
                        var recorded = marker["catalogCleanupPending"];
                        entry["cleanupPending"] = hasJson || (recorded?.Type == JTokenType.Boolean
                            ? (bool)recorded : catalog.Locator.CollectSolCandidates(slot, catalog.SwfPath).Count != 0);
                    }
                }
                catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
                {
                    entry["cleanupPending"] = true;
                }
            }

            entry.Merge(SlotProfileReader.ReadArchiveFields(jsonPath, slot, hasJson, this));

            if (hasJson && !hasTomb && Handoff?.Preview(slot) == null)
            {
                try
                {
                    string token = _editorHistory.Token(slot, jsonPath);
                    if (token != null) entry.Property("corrupt").AddBeforeSelf(new JProperty("editUndoToken", token));
                }
                catch (Exception ex) when (ex is IOException || ex is JsonException || ex is UnauthorizedAccessException)
                { LogManager.Log("[ArchiveTask] edit history unavailable: " + ex.Message); }
            }
            entry["displayName"] = _slotCatalog.ResolveDisplayName(
                slot,
                entry.Value<string>("characterName"),
                displayNames);
            return entry;
        }

        // ==================== 工具方法 ====================

        public static string SanitizeSlotName(string slot)
        {
            string exact;
            if (!SaveSlotKey.TryValidateExisting(slot, out exact))
                throw new ArgumentException("invalid slot key", "slot");
            return exact;
        }

        // ==================== reset (Phase 2a) ====================

        // Ordinary cleanup can discard a shadow/name, never the guard against the old SOL.
        private string HandleReset(JObject payload)
        {
            string slot = payload.Value<string>("slot");
            if (!SaveSlotKey.TryValidateExisting(slot, out string key))
                return BuildError(string.IsNullOrEmpty(slot) ? "missing slot" : "invalid_slot_key");
            if (!CanMutateSlot(key)) return BuildError("settings_recovery_required");
            if (payload["residueOnly"]?.Type == JTokenType.Boolean && (bool)payload["residueOnly"])
            {
                // This action was offered for a deleted row. Recheck on the FIFO, in case the slot was rebuilt meanwhile.
                lock (_lock)
                {
                    string marker = Path.Combine(_savesDir, key + ".tombstone");
                    if (!File.Exists(marker)) return BuildError("slot_not_deleted");
                    if (ReadDeletionMarker(marker)["confirmedCharacter"] != null)
                        return BuildError("rebuild_pending");
                    try { File.Delete(Path.Combine(_savesDir, key + ".json")); }
                    catch (IOException ex) when (IsSharingViolation(ex)) { return BuildError("shadow_in_use"); }
                }
                return new JObject { ["success"] = true, ["task"] = "archive", ["slot"] = key,
                    ["reset"] = true, ["tombstoned"] = true }.ToString(Formatting.None);
            }
            if (!_slotCatalog.CanRemoveDisplayName(out string catalogError))
                return BuildError("slot_catalog_reset_failed:" + catalogError);

            try { ResetSlotSync(key); }
            catch (Exception ex)
            {
                LogManager.Log("[ArchiveTask] cleanup failed slot=" + key + " error=" + ex.Message);
                return BuildError("slot_reset_delete_failed:" + ex.GetType().Name);
            }
            if (!_slotCatalog.TryRemoveDisplayName(key, out catalogError))
                return BuildError("slot_catalog_reset_failed:" + catalogError);
            return new JObject
            {
                ["success"] = true, ["task"] = "archive", ["slot"] = key,
                ["reset"] = true, ["tombstoned"] = true
            }.ToString(Formatting.None);
        }

        // ==================== load_raw (Phase 2a) ====================

        /// <summary>
        /// 绕过 tombstone 检查直接读取 .json 原始内容（供 editor 查看 inconsistent/corrupt slot）。
        /// </summary>
        private string HandleLoadRaw(JObject payload)
        {
            string slot = payload.Value<string>("slot");
            if (string.IsNullOrEmpty(slot))
                return BuildError("missing slot");

            string safeName;
            if (!SaveSlotKey.TryValidateExisting(slot, out safeName))
                return BuildError("invalid_slot_key");
            string jsonPath = Path.Combine(_savesDir, safeName + ".json");
            string tombPath = Path.Combine(_savesDir, safeName + ".tombstone");

            jsonPath = Handoff?.Preview(safeName) ?? jsonPath;
            string rawData;
            bool tombstoned;
            lock (_lock)
            {
                if (!File.Exists(jsonPath))
                    return BuildError("slot not found: " + safeName);

                rawData = File.ReadAllText(jsonPath, Encoding.UTF8);
                tombstoned = File.Exists(tombPath);
            }
            bool corrupt = false;
            try { JObject.Parse(rawData); }
            catch { corrupt = true; }

            JObject result = new JObject();
            result["success"] = true;
            result["task"] = "archive";
            result["slot"] = safeName;
            result["data"] = rawData;
            result["tombstoned"] = tombstoned;
            result["corrupt"] = corrupt;
            return result.ToString(Formatting.None);
        }

        // ==================== schema 结构校验 (Phase 2a) ====================

        /// <summary>
        /// 结构校验：保留基础 schema 早检，并对 tasks/pets/shop 做类型归一化。
        /// 不做数值范围校验（那是前端白名单的职责）。
        /// </summary>
        public static bool ValidateSchemaStructure(JObject data, out string error)
        {
            error = null;
            if (data == null) { error = "missing_data"; return false; }
            string ver = data.Value<string>("version");
            if (ver != "3.0") { error = "schema_version_mismatch"; return false; }
            JArray arr0 = data.Value<JArray>("0");
            if (arr0 == null || arr0.Count < 14) { error = "schema_player_array_invalid"; return false; }
            JArray arr1 = data.Value<JArray>("1");
            if (arr1 == null || arr1.Count < 28) { error = "schema_equip_array_invalid"; return false; }
            if (data["lastSaved"] == null) { error = "schema_missing_lastSaved"; return false; }
            SaveMigrator.NormalizeResolvedSnapshot(data);
            if (!SaveMigrator.ValidateResolvedSnapshot(data))
            {
                error = "schema_structure_invalid";
                return false;
            }
            return true;
        }

        // ==================== 工具方法 ====================

        private static string BuildError(string error)
        {
            JObject obj = new JObject();
            obj["success"] = false;
            obj["task"] = "archive";
            obj["error"] = error;
            return obj.ToString(Formatting.None);
        }
    }
}
