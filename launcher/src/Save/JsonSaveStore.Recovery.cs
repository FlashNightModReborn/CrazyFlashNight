using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save;

internal sealed record RecoverableBackup(
    JsonSaveSnapshot Snapshot,
    string Kind,
    string MilestoneTag,
    string SourcePath);

internal sealed partial class JsonSaveStore
{
    private const int MaxPreBookRunMilestones = 3;
    private const int MaxSessionStartMilestones = 2;

    internal string MilestonesDir(string slot) => Path.Combine(History(slot), "milestones");
    internal string QuarantineDir(string slot) => Path.Combine(SavesDir, ".quarantine", slot);

    internal static string FormatMilestoneLabel(RecoverableBackup backup, JsonSaveSnapshot current)
    {
        if (backup == null) return "本地备份";
        return backup.Kind switch
        {
            "milestone_pre_bookrun" => "入书前里程碑"
                + (string.IsNullOrEmpty(backup.MilestoneTag) ? "" : " · " + FormatBookLabel(backup.MilestoneTag))
                + " · 版本 " + backup.Snapshot.Rev,
            "milestone_session_start" => "会话起点里程碑 · 版本 " + backup.Snapshot.Rev,
            "predecessor" => "替换前的角色 · 版本 " + backup.Snapshot.Rev,
            _ => (current != null && backup.Snapshot.SaveId != current.SaveId ? "替换前的角色" : "本地备份")
                + " · 版本 " + backup.Snapshot.Rev
        };
    }

    internal static string FormatBookLabel(string bookId) => bookId switch
    {
        "cf6-sting" => "毒刺行动",
        "wasteland-recruit" => "废城肉鸽",
        "repair-campus" => "修理大学",
        "lee-trial" => "Lee 试炼",
        "cowboy-test" => "牛仔试炼",
        _ => bookId ?? ""
    };

    /// <summary>
    /// Pin an immutable, self-signed milestone snapshot under .history/&lt;slot&gt;/milestones/
    /// that is exempt from HistoryCount=5 rolling pruning.
    /// </summary>
    internal bool PinMilestone(JsonSaveSnapshot image, string kind, string tag = null, JObject groupMeta = null)
    {
        if (image == null || image.Deleted || !BookshelfTask.IsPermanentSlot(image.Slot)) return false;
        lock (gate)
        {
            if (stopping) return false;
            try
            {
                CheckSlot(image.Slot);
                string primaryPath = Path.Combine(SavesDir, image.Slot + ".json");
                byte[] bytes = null;
                if (Exists(primaryPath))
                {
                    var candidateBytes = ReadBytes(primaryPath);
                    try
                    {
                        if (Decode(candidateBytes, image.Slot) == image) bytes = candidateBytes;
                    }
                    catch (Exception) { }
                }
                if (bytes == null)
                {
                    string histPath = BackupPath(image, image.Rev);
                    if (Exists(histPath))
                    {
                        var candidateBytes = ReadBytes(histPath);
                        if (Decode(candidateBytes, image.Slot) == image) bytes = candidateBytes;
                    }
                }
                if (bytes == null)
                    Encode(image.Request, out bytes, image.LegacyStamp, image.Previous, image.BaseDigest);

                string dir = MilestonesDir(image.Slot);
                EnsureDirectory(dir);
                string safeKind = kind == "pre-bookrun" ? "pre-bookrun" : "session-start";
                string safeTag = string.IsNullOrWhiteSpace(tag) ? ""
                    : "." + System.Text.RegularExpressions.Regex.Replace(tag, @"[^a-zA-Z0-9_\-]", "_");
                string prefix = safeKind + ".";

                // Deduplicate: do not pin another identical milestone digest of the same kind.
                foreach (string existing in Directory.EnumerateFiles(dir, prefix + "*.json"))
                {
                    if (existing.EndsWith(".group.json", StringComparison.OrdinalIgnoreCase)) continue;
                    try
                    {
                        if (Decode(ReadBytes(existing), image.Slot).Digest == image.Digest) return false;
                    }
                    catch (Exception) { }
                }

                string stamp = DateTime.UtcNow.ToString("yyyyMMddTHHmmssfffZ", CultureInfo.InvariantCulture);
                string baseName = $"{safeKind}.{stamp}{safeTag}.{image.SaveId}.{image.Rev.ToString(CultureInfo.InvariantCulture)}";
                string target = Path.Combine(dir, baseName + ".json");
                DurableFileWriter.TryCreateNewBytes(target, bytes);
                if (!Exists(target) || Decode(ReadBytes(target), image.Slot).Digest != image.Digest)
                    return false;

                if (groupMeta != null)
                {
                    string metaPath = Path.Combine(dir, baseName + ".group.json");
                    DurableFileWriter.TryCreateNewBytes(metaPath, Utf8.GetBytes(groupMeta.ToString(Formatting.None)));
                }

                PruneMilestones(dir, safeKind, safeKind == "pre-bookrun" ? MaxPreBookRunMilestones : MaxSessionStartMilestones);
                return true;
            }
            catch (Exception ex)
            {
                LogManager.Log("[JsonSaveStore] milestone pin deferred: " + SaveFailureClassifier.ExtractSafeCode(ex));
                return false;
            }
        }
    }

    private static void PruneMilestones(string dir, string kind, int maxKeep)
    {
        try
        {
            string prefix = kind + ".";
            var files = Directory.EnumerateFiles(dir, prefix + "*.json")
                .Where(f => !f.EndsWith(".group.json", StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(f => Path.GetFileName(f), StringComparer.Ordinal)
                .ToList();
            for (int i = maxKeep; i < files.Count; i++)
            {
                string path = files[i];
                try { File.Delete(path); } catch (Exception) { }
                string sidecar = Path.ChangeExtension(path, ".group.json");
                try { if (File.Exists(sidecar)) File.Delete(sidecar); } catch (Exception) { }
            }
        }
        catch (Exception) { }
    }

    internal bool HasPendingPublication(string slot)
    {
        lock (gate) return pending.ContainsKey(slot);
    }

    /// <summary>
    /// H06: Returns true ONLY when <paramref name="backup"/> is the exact certified immediate
    /// predecessor recorded in <paramref name="current"/>.Previous (matching ListHistory / JsonSaveStore.cs:507).
    /// </summary>
    internal static bool IsImmediatePredecessor(JsonSaveSnapshot current, JsonSaveSnapshot backup) =>
        current != null && backup != null
        && current.SaveId != backup.SaveId
        && current.Previous.Length != 0
        && PreviousKey(backup) == current.Previous
        && backup.LegacyStamp == current.LegacyStamp;

    /// <summary>
    /// H03: Explicit allowlist of primary-storage corruption/absence codes eligible for
    /// decoupled primary replacement. Global/legacy/deleted/pending/environment failures
    /// (e.g. legacy_journal_incomplete, legacy_source_changed, slot_deleted, unsafe_path)
    /// MUST return false and fail closed before touching disk.
    /// </summary>
    internal static bool IsPrimaryStorageCorruption(Exception ex)
    {
        if (ex == null) return false;
        string code = SaveFailureClassifier.ExtractSafeCode(ex);
        return code is "invalid_json" or "duplicate_json_key" or "invalid_utf8"
            or "invalid_header" or "invalid_proof" or "invalid_character"
            or "invalid_size" or "oversize" or "invalid_business_data"
            or "invalid_request"
            or "primary_missing" or "history_ahead_of_primary"
            or "history_identity_mismatch" or "invalid_history"
            or "predecessor_changed" or "invalid_predecessor"
            or "slot_absent";
    }

    internal JsonSaveSnapshot TryDecodePrimarySnapshot(string slot)
    {
        lock (gate)
        {
            CheckOpen();
            CheckSlot(slot);
            string file = Path.Combine(SavesDir, slot + ".json");
            if (!Exists(file)) return null;
            try { return Decode(ReadBytesAllowEmpty(file), slot); }
            catch (Exception) { return null; }
        }
    }

    /// <summary>
    /// Decoupled backup discovery: verifies every .history/&lt;slot&gt;/*.json (including .prepared)
    /// and .history/&lt;slot&gt;/milestones/*.json by its own _store SHA-256 proof without requiring
    /// a healthy primary file. Refuses deleted/tombstoned slots (H04).
    /// </summary>
    internal RecoverableBackup[] ListRecoverableBackups(string slot, Func<string, bool> hasLegacyTombstone = null)
    {
        lock (gate)
        {
            CheckOpen();
            CheckSlot(slot);
            if (!BookshelfTask.IsPermanentSlot(slot)) return Array.Empty<RecoverableBackup>();
            if (Exists(Path.Combine(SavesDir, slot + ".tombstone")) || hasLegacyTombstone?.Invoke(slot) == true)
                return Array.Empty<RecoverableBackup>();
            string historyDir = History(slot);
            if (!Exists(Path.GetDirectoryName(historyDir), true) || !Exists(historyDir, true))
                return Array.Empty<RecoverableBackup>();

            JsonSaveSnapshot current = null;
            try { current = Current(slot, out _); }
            catch (Exception) { current = null; }
            if (current?.Deleted == true) return Array.Empty<RecoverableBackup>();
            if (current == null)
            {
                string primaryPath = Path.Combine(SavesDir, slot + ".json");
                if (Exists(primaryPath))
                {
                    try
                    {
                        if (Decode(ReadBytesAllowEmpty(primaryPath), slot).Deleted)
                            return Array.Empty<RecoverableBackup>();
                    }
                    catch (Exception) { }
                }
            }

            var byDigest = new Dictionary<string, RecoverableBackup>(StringComparer.Ordinal);
            void Consider(string file, string kind, string tag)
            {
                if (!Exists(file)) return;
                try
                {
                    var image = Decode(ReadBytes(file), slot);
                    if (image.Deleted) return;
                    if (current != null && image.Digest == current.Digest && !current.Deleted) return;
                    var data = image.BusinessData();
                    if (SaveCorruptionScanner.Scan(data).Total != 0) return;
                    if (JsonRole.Enrollments(slot, data).Any()) return;
                    if (byDigest.TryGetValue(image.Digest, out var existing))
                    {
                        // Prefer milestone label when same digest exists in both rolling history and milestones.
                        if (existing.Kind is "history" or "predecessor" && kind.StartsWith("milestone_", StringComparison.Ordinal))
                            byDigest[image.Digest] = new RecoverableBackup(image, kind, tag, file);
                        return;
                    }
                    byDigest[image.Digest] = new RecoverableBackup(image, kind, tag, file);
                }
                catch (Exception) { /* Corrupt individual backup is skipped, never poisons healthy ones. */ }
            }

            // 1. Pinned milestones (exempt from 5-rev pruning)
            string milestones = MilestonesDir(slot);
            if (Exists(milestones, true))
            {
                foreach (string file in Directory.EnumerateFiles(milestones, "*.json")
                    .Where(f => !f.EndsWith(".group.json", StringComparison.OrdinalIgnoreCase))
                    .OrderByDescending(f => Path.GetFileName(f), StringComparer.Ordinal))
                {
                    string name = Path.GetFileNameWithoutExtension(file);
                    string kind = name.StartsWith("pre-bookrun.", StringComparison.Ordinal) ? "milestone_pre_bookrun"
                        : name.StartsWith("session-start.", StringComparison.Ordinal) ? "milestone_session_start"
                        : "history";
                    string tag = ExtractMilestoneTag(name, kind);
                    Consider(file, kind, tag);
                }
            }

            // 2. Rolling .history/<slot>/*.json and *.json.prepared
            foreach (string file in Directory.EnumerateFiles(historyDir, "*.json")
                .Concat(Directory.EnumerateFiles(historyDir, "*.json.prepared")))
            {
                string fileName = Path.GetFileName(file);
                if (fileName.StartsWith("first-", StringComparison.Ordinal)) continue;
                string kind = "history";
                if (current != null)
                {
                    if (!fileName.StartsWith(current.SaveId + ".", StringComparison.Ordinal))
                        kind = "predecessor";
                }
                Consider(file, kind, "");
            }

            return byDigest.Values
                .OrderByDescending(b => ParseSavedTicks(b.Snapshot))
                .ThenByDescending(b => b.Snapshot.Rev)
                .ThenBy(b => b.Kind.StartsWith("milestone_", StringComparison.Ordinal) ? 0 : 1)
                .ToArray();
        }
    }

    private static string ExtractMilestoneTag(string stem, string kind)
    {
        if (kind != "milestone_pre_bookrun") return "";
        // Format: pre-bookrun.<stamp>.<tag>.<saveId>.<rev>
        var parts = stem.Split('.');
        return parts.Length >= 5 ? parts[2] : "";
    }

    private static long ParseSavedTicks(JsonSaveSnapshot image)
    {
        try
        {
            var data = image.BusinessData();
            string saved = data["lastSaved"]?.Type == JTokenType.String ? (string)data["lastSaved"] : null;
            if (!string.IsNullOrEmpty(saved) && DateTime.TryParseExact(saved, "yyyy-MM-dd HH:mm:ss",
                    CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var dt))
                return dt.Ticks;
        }
        catch (Exception) { }
        return 0;
    }

    /// <summary>
    /// Archive raw bytes verbatim under saves/slots-v1/.quarantine/&lt;slot&gt;/&lt;stamp&gt;_&lt;tag&gt;/
    /// with a SHA-256 manifest, verifying readback of every archived file before returning.
    /// </summary>
    internal string ArchiveToQuarantine(string slot, string tag, IDictionary<string, byte[]> files, JObject metadata)
    {
        lock (gate)
        {
            CheckOpen();
            ValidateSlot(slot);
            string safeTag = System.Text.RegularExpressions.Regex.Replace(tag ?? "backup", @"[^a-zA-Z0-9_\-]", "_");
            string stamp = DateTime.UtcNow.ToString("yyyyMMddTHHmmssfffZ", CultureInfo.InvariantCulture);
            string rootDir = QuarantineDir(slot);
            string folder = Path.Combine(rootDir, stamp + "_" + safeTag);
            for (int suffix = 1; Exists(folder, true); suffix++)
                folder = Path.Combine(rootDir, stamp + "_" + safeTag + "_" + suffix);
            EnsureDirectory(folder);

            var manifestFiles = new JObject();
            if (files != null)
            {
                foreach (var (relName, bytes) in files)
                {
                    if (string.IsNullOrWhiteSpace(relName) || bytes == null) continue;
                    string safeRel = relName.Replace('\\', '/').TrimStart('/');
                    if (safeRel.Contains("..", StringComparison.Ordinal))
                        throw new InvalidDataException("unsafe_path");
                    string dest = Path.Combine(folder, safeRel.Replace('/', Path.DirectorySeparatorChar));
                    EnsureDirectory(Path.GetDirectoryName(dest));
                    DurableFileWriter.TryCreateNewBytes(dest, bytes);
                    byte[] readback = ReadBytesAllowEmpty(dest);
                    if (readback == null || !readback.AsSpan().SequenceEqual(bytes))
                        throw new IOException("quarantine_copy_unconfirmed");
                    manifestFiles[safeRel] = new JObject
                    {
                        ["size"] = bytes.Length,
                        ["sha256"] = Convert.ToHexString(SHA256.HashData(bytes))
                    };
                }
            }

            var manifest = metadata != null ? (JObject)metadata.DeepClone() : new JObject();
            manifest["slot"] = slot;
            manifest["archivedAtUtc"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
            manifest["files"] = manifestFiles;
            byte[] manifestBytes = Utf8.GetBytes(manifest.ToString(Formatting.Indented));
            string manifestPath = Path.Combine(folder, "manifest.json");
            DurableFileWriter.TryCreateNewBytes(manifestPath, manifestBytes);
            byte[] manifestBack = ReadBytesAllowEmpty(manifestPath);
            if (manifestBack == null || !manifestBack.AsSpan().SequenceEqual(manifestBytes))
                throw new IOException("quarantine_copy_unconfirmed");
            return folder;
        }
    }

    private static byte[] ReadBytesAllowEmpty(string file)
    {
        if (!Exists(file)) return null;
        using var stream = File.OpenRead(file);
        if (stream.Length > MaxBytes) throw new InvalidDataException("invalid_size");
        var bytes = new byte[checked((int)stream.Length)];
        stream.ReadExactly(bytes);
        return bytes;
    }

    internal static string TryExtractOriginSlotFromJsonBytes(byte[] bytes)
    {
        if (bytes == null || bytes.Length == 0 || bytes.Length > MaxBytes) return null;
        try
        {
            string text = Utf8.GetString(bytes).TrimStart('\uFEFF');
            var obj = JObject.Parse(text);
            string origin = obj["ext"]?["bookRun"]?["originSlot"]?.Type == JTokenType.String
                ? (string)obj["ext"]["bookRun"]["originSlot"] : null;
            return BookshelfTask.IsPermanentSlot(origin) ? origin : null;
        }
        catch (Exception) { return null; }
    }

    private static bool TryExtractActiveEnrollmentsFromRawPrimary(byte[] bytes)
    {
        if (bytes == null || bytes.Length == 0 || bytes.Length > MaxBytes) return false;
        try
        {
            string text = Utf8.GetString(bytes).TrimStart('\uFEFF');
            var obj = JObject.Parse(text);
            if (obj["ext"] is not JObject ext) return false;
            foreach (string key in SaveSnapshotContract.BookSections)
                if (ext[key] is JObject state && state["active"] is JObject)
                    return true;
            return false;
        }
        catch (Exception) { return false; }
    }

    /// <summary>
    /// H01: Inspect slots-v1 child, tombstone, history, and checkpoints for authoritative
    /// ext.bookRun.originSlot ownership. Returns the foreign originSlot if runSlot belongs
    /// to a different permanent character than expectedOriginSlot; otherwise null.
    /// </summary>
    internal string FindStoreForeignChildOrigin(string expectedOriginSlot, string runSlot)
    {
        if (!BookshelfTask.IsPermanentSlot(expectedOriginSlot) || !SaveSlotKey.IsRunSlot(runSlot))
            return null;
        string CheckOrigin(string observed) =>
            BookshelfTask.IsPermanentSlot(observed)
            && !string.Equals(observed, expectedOriginSlot, StringComparison.Ordinal)
                ? observed : null;

        string childPath = Path.Combine(SavesDir, runSlot + ".json");
        if (Exists(childPath))
        {
            var bytes = ReadBytesAllowEmpty(childPath);
            string rawOrigin = CheckOrigin(TryExtractOriginSlotFromJsonBytes(bytes));
            if (rawOrigin != null) return rawOrigin;
            try
            {
                var snap = Decode(bytes, runSlot);
                string decodedOrigin = CheckOrigin(snap.BusinessData()["ext"]?["bookRun"]?["originSlot"]?.ToString());
                if (decodedOrigin != null) return decodedOrigin;
            }
            catch (Exception ex) when (ex is not UnauthorizedAccessException && (ex is not IOException || ex is FileNotFoundException || ex is DirectoryNotFoundException)) { }
        }

        string tombstonePath = Path.Combine(SavesDir, runSlot + ".tombstone");
        if (TryParseSignedTombstone(tombstonePath, out var tomb, out _))
        {
            string tombOrigin = CheckOrigin(tomb.OriginSlot);
            if (tombOrigin != null) return tombOrigin;
        }

        string histDir = History(runSlot);
        if (Exists(Path.GetDirectoryName(histDir), true) && Exists(histDir, true))
        {
            foreach (string file in Directory.EnumerateFiles(histDir, "*.json")
                .Concat(Directory.EnumerateFiles(histDir, "*.json.prepared")))
            {
                var bytes = ReadBytesAllowEmpty(file);
                try
                {
                    string hOrigin = CheckOrigin(TryExtractOriginSlotFromJsonBytes(bytes));
                    if (hOrigin != null) return hOrigin;
                }
                catch (Exception ex) when (ex is not UnauthorizedAccessException && (ex is not IOException || ex is FileNotFoundException || ex is DirectoryNotFoundException)) { }
            }
        }

        string ckptDir = Path.Combine(SavesDir, "book-checkpoints", runSlot);
        if (Exists(Path.GetDirectoryName(ckptDir), true) && Exists(ckptDir, true))
        {
            foreach (string file in Directory.EnumerateFiles(ckptDir, "*.ckpt"))
            {
                var bytes = ReadBytesAllowEmpty(file);
                if (bytes == null) continue;
                try
                {
                    var obj = JObject.Parse(Utf8.GetString(bytes).TrimStart('\uFEFF'));
                    string cOrigin = CheckOrigin(obj["snapshot"]?["ext"]?["bookRun"]?["originSlot"]?.ToString());
                    if (cOrigin != null) return cOrigin;
                }
                catch (Exception ex) when (ex is not UnauthorizedAccessException && (ex is not IOException || ex is FileNotFoundException || ex is DirectoryNotFoundException)) { }
            }
        }

        return null;
    }

    /// <summary>
    /// Restore a self-verified backup (from rolling .history/ or pinned milestones) with strict
    /// conservation guards:
    /// - H03: decoupled primary replacement runs ONLY on explicitly classified primary-storage corruption
    ///        and re-verifies LegacySourceMatches (+ LegacySettingsJournal) BEFORE writing disk.
    /// - H04: refuses deleted/tombstoned characters (slot_deleted).
    /// - H05: refuses active pending publications (json_recovery_required); never blindly deletes first-*.pending.
    /// - H06: enforces no-active-enrollment and SameBookState/rewardInbox preservation on readable primaries.
    /// </summary>
    internal JsonSaveSnapshot RestoreFromRecoverableBackup(string slot, RecoverableBackup backup,
        Func<bool> authorized, Func<string, bool> hasLegacyTombstone = null)
    {
        if (backup?.Snapshot == null || backup.Snapshot.Deleted)
            throw new InvalidDataException("backup_unavailable");
        var backupData = backup.Snapshot.BusinessData();
        if (SaveCorruptionScanner.Scan(backupData).Total != 0 || JsonRole.Enrollments(slot, backupData).Any())
            throw new InvalidDataException("backup_unavailable");

        CheckOpen();
        CheckSlot(slot);
        if (!BookshelfTask.IsPermanentSlot(slot)) throw new InvalidOperationException("invalid_permanent_slot");
        if (HasPendingPublication(slot)) throw new InvalidOperationException("json_recovery_required");
        if (Exists(Path.Combine(SavesDir, slot + ".tombstone")) || hasLegacyTombstone?.Invoke(slot) == true)
            throw new InvalidDataException("slot_deleted");
        if (authorized?.Invoke() != true) throw new InvalidOperationException("revoked");

        // Fast path (OUTSIDE lock(gate) because Restore()/Create() call Publish() which rejects re-entrant gate):
        // readable primary (including deleted check for H04).
        JsonSaveSnapshot current = null;
        Exception readError = null;
        try { current = Read(slot, reconcileHistory: true, includeDeleted: true); }
        catch (Exception ex) { readError = ex; }

        if (current != null)
        {
            if (current.Deleted) throw new InvalidDataException("slot_deleted");
            var currentData = current.BusinessData();
            if (JsonRole.Enrollments(slot, currentData).Any())
                throw new InvalidOperationException("role_changed_or_active");

            bool currentDamaged = SaveCorruptionScanner.Scan(currentData).Total != 0;
            bool sameGen = current.SaveId == backup.Snapshot.SaveId;
            bool certifiedPredecessor = IsImmediatePredecessor(current, backup.Snapshot);
            // H06: On any readable primary (healthy OR FFFD-damaged), cross-generation restore is
            // permitted ONLY for the exact certified immediate predecessor (matching ListHistory / JsonSaveStore.cs:507).
            if (!sameGen && !certifiedPredecessor)
                throw new InvalidDataException("backup_unavailable");
            if (sameGen && !JsonRole.SameBookState(currentData, backupData))
                throw new InvalidDataException("book_history_changed");

            if (!currentDamaged)
            {
                // If backup is in standard contiguous history AND primary is undamaged, use standard Restore().
                try
                {
                    var normalHistory = ListHistory(current, includePrevious: true);
                    if (Array.Exists(normalHistory, item => item == backup.Snapshot)
                        && (!sameGen || JsonRole.SameBookState(currentData, backupData)))
                    {
                        return Restore(current, backup.Snapshot, authorized);
                    }
                }
                catch (Exception) { /* Fall through to milestone/cross-generation restore below (M03). */ }
            }

            // H06: Pruned milestone / non-contiguous restore onto a readable primary must preserve
            // book state AND rewardInbox (cannot silently revert settled book history or reward receipts).
            if (sameGen)
            {
                if (!JsonRole.SameBookState(currentData, backupData)
                    || !JsonSaveSnapshot.SameValue(currentData["ext"]?["rewardInbox"], backupData["ext"]?["rewardInbox"]))
                    throw new InvalidDataException("book_history_changed");
            }

            string primaryPath = Path.Combine(SavesDir, slot + ".json");
            if (Exists(primaryPath))
            {
                ArchiveToQuarantine(slot, "pre_milestone_restore",
                    new Dictionary<string, byte[]> { ["primary.json"] = ReadBytesAllowEmpty(primaryPath) },
                    new JObject
                    {
                        ["reason"] = "milestone_restore",
                        ["targetDigest"] = backup.Snapshot.Digest,
                        ["targetKind"] = backup.Kind
                    });
            }
            string detachedData = JsonRole.Detach((JObject)backupData.DeepClone()).ToString(Formatting.None);
            var req = new JsonSaveRequest(slot, NewSaveId(), 0, "restore." + NewSaveId(), "restore",
                "milestone." + backup.Snapshot.Digest, 1, "", detachedData);
            var res = Create(req, authorized, replacing: current);
            if (res.Status != "confirmed") throw new IOException("restore_" + res.Status);
            return Read(slot, reconcileHistory: true);
        }

        // H03: Never enter decoupled primary replacement on non-storage errors (e.g. legacy_journal_incomplete,
        // legacy_source_changed, slot_deleted, unsafe_path, io_error).
        if (readError != null && !IsPrimaryStorageCorruption(readError))
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(readError).Throw();
        if (readError is FileNotFoundException && !HasHistory(slot))
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(readError).Throw();

        lock (gate)
        {
            CheckOpen();
            CheckSlot(slot);
            if (!BookshelfTask.IsPermanentSlot(slot)) throw new InvalidOperationException("invalid_permanent_slot");
            if (pending.ContainsKey(slot)) throw new InvalidOperationException("json_recovery_required");
            if (Exists(Path.Combine(SavesDir, slot + ".tombstone")) || hasLegacyTombstone?.Invoke(slot) == true)
                throw new InvalidDataException("slot_deleted");
            if (authorized?.Invoke() != true) throw new InvalidOperationException("revoked");

            // H03: Verify legacy source AND LegacySettingsJournal BEFORE touching disk.
            if (LegacySourceMatches?.Invoke(slot, backup.Snapshot.LegacyStamp, true) == false)
                throw new InvalidDataException("legacy_source_changed");

            // Decoupled recovery path: primary is corrupt, missing, tampered, or failed history check.
            string file = Path.Combine(SavesDir, slot + ".json");
            byte[] corruptPrimary = Exists(file) ? ReadBytesAllowEmpty(file) : null;
            if (corruptPrimary != null)
            {
                JsonSaveSnapshot decodedPrimary = null;
                try { decodedPrimary = Decode(corruptPrimary, slot); }
                catch (Exception) { }
                if (decodedPrimary != null)
                {
                    // H04 + H06: When slot.json itself is valid & decodable (e.g. Read failed only
                    // due to corrupt rolling history), enforce full conservation guards against it.
                    if (decodedPrimary.Deleted) throw new InvalidDataException("slot_deleted");
                    var decodedData = decodedPrimary.BusinessData();
                    if (JsonRole.Enrollments(slot, decodedData).Any())
                        throw new InvalidOperationException("role_changed_or_active");
                    bool sameGenDecoded = decodedPrimary.SaveId == backup.Snapshot.SaveId;
                    bool certifiedPredDecoded = IsImmediatePredecessor(decodedPrimary, backup.Snapshot);
                    if (!sameGenDecoded && !certifiedPredDecoded)
                        throw new InvalidDataException("backup_unavailable");
                    if (sameGenDecoded
                        && (!JsonRole.SameBookState(decodedData, backupData)
                            || !JsonSaveSnapshot.SameValue(decodedData["ext"]?["rewardInbox"], backupData["ext"]?["rewardInbox"])))
                        throw new InvalidDataException("book_history_changed");
                }
                else if (TryExtractActiveEnrollmentsFromRawPrimary(corruptPrimary))
                {
                    // H06: If corrupt/tampered primary still has readable active book enrollments,
                    // refuse silent history replacement so live bookrun_* children are never orphaned.
                    throw new InvalidOperationException("role_changed_or_active");
                }
            }

            // H05: Never blindly delete first-*.pending reservations. Only an exact verified
            // UnpublishedFirst reservation may be withdrawn; any mixed/ambiguous pending marker fails closed.
            string histDir = History(slot);
            if (Exists(histDir, true))
            {
                var pendingFirsts = Directory.EnumerateFiles(histDir, "first-*.pending").ToArray();
                if (pendingFirsts.Length > 0)
                {
                    if (UnpublishedFirst(slot, histDir) == null)
                        throw new InvalidOperationException("json_recovery_required");
                    HasHistory(slot, withdrawUnpublished: true);
                }
            }

            var quarantineFiles = new Dictionary<string, byte[]>();
            if (corruptPrimary != null) quarantineFiles["primary.json"] = corruptPrimary;
            ArchiveToQuarantine(slot, "corrupt_primary_restore", quarantineFiles, new JObject
            {
                ["reason"] = corruptPrimary == null ? "primary_missing_restore" : "corrupt_primary_restore",
                ["targetDigest"] = backup.Snapshot.Digest,
                ["targetKind"] = backup.Kind,
                ["targetSaveId"] = backup.Snapshot.SaveId,
                ["targetRev"] = backup.Snapshot.Rev
            });

            // Ensure the exact verified backup image is materialized in .history/<slot>/<saveId>.<rev>.json
            // so the new head's Previous / BaseDigest chain is 100% verifiable by Current() & CompleteHistory().
            byte[] backupBytes = ReadBytes(backup.SourcePath);
            if (Decode(backupBytes, slot) != backup.Snapshot)
                throw new InvalidDataException("backup_changed");
            string canonicalHistoryPath = BackupPath(backup.Snapshot, backup.Snapshot.Rev);
            EnsureDirectory(Path.GetDirectoryName(canonicalHistoryPath));
            if (!Exists(canonicalHistoryPath))
                DurableFileWriter.TryCreateNewBytes(canonicalHistoryPath, backupBytes);
            if (Decode(ReadBytes(canonicalHistoryPath), slot) != backup.Snapshot)
                throw new InvalidDataException("backup_changed");

            string recoveredData = JsonRole.Detach((JObject)backupData.DeepClone()).ToString(Formatting.None);
            var request = new JsonSaveRequest(slot, NewSaveId(), 0, "restore." + NewSaveId(), "restore",
                "recover." + backup.Snapshot.Digest, 1, "", recoveredData);
            var next = Encode(request, out byte[] nextBytes, backup.Snapshot.LegacyStamp,
                PreviousKey(backup.Snapshot), backup.Snapshot.Digest);

            if (authorized?.Invoke() != true) throw new InvalidOperationException("revoked");
            if (corruptPrimary != null)
            {
                string tmpBackup = Path.Combine(History(slot), ".corrupt-replaced-" + NewSaveId() + ".tmp");
                try
                {
                    DurableFileWriter.WriteAllBytes(file, nextBytes, null, corruptPrimary, tmpBackup, () =>
                    {
                        CheckOpen();
                        if (authorized?.Invoke() != true) throw new IOException("revoked");
                    });
                }
                finally
                {
                    try { if (File.Exists(tmpBackup)) File.Delete(tmpBackup); } catch (Exception) { }
                }
            }
            else
            {
                if (!DurableFileWriter.TryCreateNewBytes(file, nextBytes, () =>
                {
                    CheckOpen();
                    if (authorized?.Invoke() != true) throw new IOException("revoked");
                }))
                    throw new IOException("restore_creation_race");
            }
            var verified = Read(slot, reconcileHistory: true);
            if (verified != next) throw new IOException("restore_readback_mismatch");
            return verified;
        }
    }

    /// <summary>
    /// Quarantine all on-disk files of a broken bookrun_* child slot, write a signed tombstone
    /// preventing replay, and remove live child files only after quarantine + tombstone are confirmed.
    /// H01: Independently verifies child ext.bookRun.originSlot across store and legacy sources;
    /// if the child belongs to a DIFFERENT character, NEVER touches, tombstones, or deletes the
    /// foreign child or its checkpoints, archiving only the calling parent slot's bytes.
    /// </summary>
    internal string QuarantineAndTombstoneBookRun(
        string originSlot,
        string runSlot,
        string bookId,
        string routeId,
        string reason,
        byte[] parentRawBytes,
        IDictionary<string, byte[]> extraFiles,
        Func<bool> authorized,
        Func<string, string, string> legacyForeignOriginProbe = null,
        bool skipChildMutation = false,
        string disposition = null)
        => QuarantineAndTombstoneBookRun(originSlot, runSlot, bookId, routeId, reason,
            parentRawBytes, extraFiles, authorized, out _, legacyForeignOriginProbe, skipChildMutation, disposition);

    internal string QuarantineAndTombstoneBookRun(
        string originSlot,
        string runSlot,
        string bookId,
        string routeId,
        string reason,
        byte[] parentRawBytes,
        IDictionary<string, byte[]> extraFiles,
        Func<bool> authorized,
        out bool foreignChildUntouched,
        Func<string, string, string> legacyForeignOriginProbe = null,
        bool skipChildMutation = false,
        string disposition = null)
    {
        if (!BookshelfTask.IsPermanentSlot(originSlot) || !SaveSlotKey.IsRunSlot(runSlot))
            throw new InvalidDataException("book_identity_conflict");

        lock (gate)
        {
            CheckOpen();
            ValidateSlot(originSlot);
            ValidateSlot(runSlot);
            if (!Allowed(originSlot) || !Allowed(runSlot)) throw new InvalidOperationException("trial_slot_only");
            // N01 defense-in-depth: never quarantine/tombstone while parent or child has an unresolved pending publication.
            if (pending.ContainsKey(originSlot) || pending.ContainsKey(runSlot))
                throw new InvalidOperationException("json_recovery_required");
            if (authorized?.Invoke() != true) throw new InvalidOperationException("revoked");

            // H01 defense-in-depth: inspect child ownership before touching any child file or tombstone.
            string foreignOrigin = FindStoreForeignChildOrigin(originSlot, runSlot)
                ?? legacyForeignOriginProbe?.Invoke(originSlot, runSlot);
            if (skipChildMutation || !string.IsNullOrEmpty(foreignOrigin))
            {
                foreignChildUntouched = true;
                var parentOnly = new Dictionary<string, byte[]>(StringComparer.Ordinal);
                if (parentRawBytes != null) parentOnly["parent.json"] = parentRawBytes;
                if (extraFiles != null)
                {
                    foreach (var kv in extraFiles)
                    {
                        if (kv.Value != null && kv.Key.StartsWith("parent-legacy/", StringComparison.Ordinal))
                            parentOnly[kv.Key] = kv.Value;
                    }
                }
                return ArchiveToQuarantine(originSlot, runSlot, parentOnly, new JObject
                {
                    ["kind"] = "detached_foreign_bookrun_ref",
                    ["disposition"] = "detached_foreign_bookrun_ref",
                    ["originSlot"] = originSlot,
                    ["runSlot"] = runSlot,
                    ["foreignOriginSlot"] = foreignOrigin ?? "",
                    ["childUntouched"] = true,
                    ["bookId"] = bookId ?? "",
                    ["routeId"] = routeId ?? "",
                    ["outcome"] = "abandoned",
                    ["reason"] = reason ?? "recovery_abandoned"
                });
            }

            foreignChildUntouched = false;
            var bundle = new Dictionary<string, byte[]>(StringComparer.Ordinal);
            if (parentRawBytes != null) bundle["parent.json"] = parentRawBytes;

            string childPath = Path.Combine(SavesDir, runSlot + ".json");
            if (Exists(childPath)) bundle["child.json"] = ReadBytesAllowEmpty(childPath);

            string childTombstone = Path.Combine(SavesDir, runSlot + ".tombstone");
            if (Exists(childTombstone)) bundle["child.existing.tombstone"] = ReadBytesAllowEmpty(childTombstone);

            string childHistory = History(runSlot);
            if (Exists(childHistory, true))
            {
                foreach (string f in Directory.EnumerateFiles(childHistory, "*", SearchOption.AllDirectories))
                {
                    string rel = Path.GetRelativePath(childHistory, f).Replace('\\', '/');
                    bundle["child-history/" + rel] = ReadBytesAllowEmpty(f);
                }
            }

            string ckptDir = Path.Combine(SavesDir, "book-checkpoints", runSlot);
            if (Exists(ckptDir, true))
            {
                foreach (string f in Directory.EnumerateFiles(ckptDir, "*.ckpt"))
                    bundle["book-checkpoints/slots-v1/" + Path.GetFileName(f)] = ReadBytesAllowEmpty(f);
            }

            if (extraFiles != null)
            {
                foreach (var kv in extraFiles)
                    if (!bundle.ContainsKey(kv.Key) && kv.Value != null)
                        bundle[kv.Key] = kv.Value;
            }

            string effectiveDisposition = string.IsNullOrEmpty(disposition) ? "abandoned" : disposition;
            string quarantineFolder = ArchiveToQuarantine(originSlot, runSlot, bundle, new JObject
            {
                ["kind"] = effectiveDisposition == "settled_cursor_retired" ? "retired_settled_cursor" : "quarantined_bookrun",
                ["disposition"] = effectiveDisposition,
                ["originSlot"] = originSlot,
                ["runSlot"] = runSlot,
                ["bookId"] = bookId ?? "",
                ["routeId"] = routeId ?? "",
                ["outcome"] = effectiveDisposition == "settled_cursor_retired" ? "settled_cursor_retired" : "abandoned",
                ["reason"] = reason ?? "recovery_abandoned"
            });

            // Write quarantine tombstone marker so runSlot can never be re-admitted or replayed.
            if (!Exists(childTombstone))
            {
                var markerObj = new JObject
                {
                    ["quarantinedBookRun"] = 1,
                    ["runId"] = runSlot,
                    ["originSlot"] = originSlot,
                    ["bookId"] = bookId ?? "",
                    ["outcome"] = "abandoned",
                    ["reason"] = reason ?? "recovery_abandoned",
                    ["quarantinedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                };
                if (bookId == "cf6-sting")
                    markerObj["routeId"] = Array.IndexOf(SaveSnapshotContract.Cf6RouteIds, routeId) >= 0 ? routeId : "historical";
                else if (!string.IsNullOrEmpty(routeId))
                    markerObj["routeId"] = routeId;
                markerObj["checksum"] = Convert.ToHexString(SHA256.HashData(Utf8.GetBytes(markerObj.ToString(Formatting.None))));
                byte[] markerBytes = Utf8.GetBytes(markerObj.ToString(Formatting.None));
                DurableFileWriter.TryCreateNewBytes(childTombstone, markerBytes, () =>
                {
                    CheckOpen();
                    if (authorized?.Invoke() != true) throw new IOException("revoked");
                });
                byte[] back = ReadBytesAllowEmpty(childTombstone);
                if (back == null || !back.AsSpan().SequenceEqual(markerBytes))
                    throw new IOException("tombstone_unconfirmed");
            }

            // Clean up live child files now that quarantine + tombstone are both durably confirmed.
            try { if (Exists(childPath)) File.Delete(childPath); }
            catch (Exception e) { LogManager.Log("[Archive] quarantined child delete deferred: " + SaveFailureClassifier.ExtractSafeCode(e)); }
            try
            {
                if (Exists(ckptDir, true))
                {
                    foreach (string f in Directory.EnumerateFiles(ckptDir)) File.Delete(f);
                    Directory.Delete(ckptDir, false);
                }
            }
            catch (Exception e) { LogManager.Log("[Archive] quarantined checkpoint cleanup deferred: " + SaveFailureClassifier.ExtractSafeCode(e)); }
            try
            {
                if (Exists(childHistory, true))
                {
                    foreach (string f in Directory.EnumerateFiles(childHistory, "*", SearchOption.AllDirectories)) File.Delete(f);
                    Directory.Delete(childHistory, true);
                }
            }
            catch (Exception e) { LogManager.Log("[Archive] quarantined child history cleanup deferred: " + SaveFailureClassifier.ExtractSafeCode(e)); }

            return quarantineFolder;
        }
    }

    internal Func<string, JObject> LegacyLinkedRunRawInfo;

    /// <summary>
    /// Codex N5: When exporting raw bytes of a migrated parent whose linked bookrun_* child is
    /// missing, broken, or conflicting (including W_SETTLED_MISSING), bundle parent + linked run
    /// artifacts into a lossless _rawExport envelope so diagnosis/repair has the whole group.
    /// Ordinary single-slot saves (and healthy groups) keep returning exact primary bytes.
    /// </summary>
    private string MaybeWrapWithBrokenLinkedRuns(string slot, byte[] primaryBytes, JsonSaveSnapshot decoded)
    {
        string raw = Utf8.GetString(primaryBytes);
        if (decoded == null || !BookshelfTask.IsPermanentSlot(slot)) return raw;
        JObject data;
        try { data = decoded.BusinessData(); }
        catch (Exception) { return raw; }

        string[] linkedRuns = JsonRole.ExtractLinkedRunSlots(data);
        if (linkedRuns.Length == 0) return raw;

        bool anyBroken = false;
        var linkedMap = new JObject();

        // Check active enrollments
        var activeByRun = new Dictionary<string, JObject>(StringComparer.OrdinalIgnoreCase);
        try
        {
            foreach (var active in JsonRole.Enrollments(slot, data))
                activeByRun[(string)active["slot"]] = active;
        }
        catch (Exception) { anyBroken = true; }

        // Check settled receipts
        var settledByRun = new Dictionary<string, JObject>(StringComparer.OrdinalIgnoreCase);
        try
        {
            foreach (var receipt in JsonRole.Settled(data))
                settledByRun[(string)receipt["runId"]] = receipt;
        }
        catch (Exception) { anyBroken = true; }

        foreach (string runSlot in linkedRuns)
        {
            var entry = new JObject();
            bool isActive = activeByRun.TryGetValue(runSlot, out var activeObj);
            bool isSettled = settledByRun.TryGetValue(runSlot, out var receiptObj);
            entry["relation"] = isActive ? "active" : isSettled ? "lastRun" : "dangling";

            string childPath = Path.Combine(SavesDir, runSlot + ".json");
            string childTombstone = Path.Combine(SavesDir, runSlot + ".tombstone");
            bool hasTombstone = Exists(childTombstone);
            bool hasChild = Exists(childPath);

            if (hasTombstone)
                entry["tombstone"] = RawExportItem(ReadBytesAllowEmpty(childTombstone));
            if (hasChild)
                entry["primary"] = RawExportItem(ReadBytesAllowEmpty(childPath));

            var legacyInfo = LegacyLinkedRunRawInfo?.Invoke(runSlot);
            if (legacyInfo != null && legacyInfo.HasValues)
                entry["legacy"] = legacyInfo;

            string ckptDir = Path.Combine(SavesDir, "book-checkpoints", runSlot);
            if (Exists(ckptDir, true))
            {
                var ckpts = new JArray();
                foreach (string f in Directory.EnumerateFiles(ckptDir, "*.ckpt").Order(StringComparer.Ordinal))
                    ckpts.Add(Path.GetFileNameWithoutExtension(f));
                if (ckpts.Count > 0) entry["checkpoints"] = ckpts;
            }

            if (isActive)
            {
                if (!hasChild) { entry["status"] = "missing"; anyBroken = true; }
                else
                {
                    try
                    {
                        var childSnap = Decode(ReadBytes(childPath), runSlot);
                        JsonRole.Verify(activeObj, childSnap.BusinessData());
                        entry["status"] = "ok";
                    }
                    catch (Exception ex)
                    {
                        entry["status"] = SaveFailureClassifier.ExtractSafeCode(ex);
                        anyBroken = true;
                    }
                }
            }
            else if (isSettled)
            {
                if (hasTombstone)
                {
                    if (VerifyTombstoneMatches(childTombstone, slot, receiptObj, allowUnsignedLegacy: false))
                        entry["status"] = "tombstoned";
                    else
                    {
                        entry["status"] = "tombstone_mismatch";
                        anyBroken = true;
                    }
                }
                else if (!hasChild) { entry["status"] = "missing"; anyBroken = true; }
                else
                {
                    try
                    {
                        var childSnap = Decode(ReadBytes(childPath), runSlot);
                        JsonRole.VerifySettlement(slot, receiptObj, childSnap.BusinessData());
                        entry["status"] = "ok";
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

            linkedMap[runSlot] = entry;
        }

        if (!anyBroken) return raw;

        return new JObject
        {
            ["_rawExport"] = new JObject
            {
                ["schema"] = 1,
                ["slot"] = slot,
                ["kind"] = "raw_export_with_linked_runs"
            },
            ["primary"] = RawExportItem(primaryBytes),
            ["linkedRuns"] = linkedMap
        }.ToString(Formatting.None);
    }

    private static JObject RawExportItem(byte[] bytes)
    {
        if (bytes == null) return null;
        var item = new JObject { ["sha256"] = Convert.ToHexString(SHA256.HashData(bytes)) };
        string text;
        try { text = Utf8.GetString(bytes); }
        catch (System.Text.DecoderFallbackException) { item["base64"] = Convert.ToBase64String(bytes); return item; }
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(text.TrimStart('\uFEFF'),
                new System.Text.Json.JsonDocumentOptions { AllowDuplicateProperties = false });
            item["data"] = new JRaw(doc.RootElement.GetRawText());
        }
        catch (System.Text.Json.JsonException)
        {
            item["rawText"] = text;
        }
        return item;
    }
}
