using System;
using System.IO;
using System.Linq;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks;

public partial class ArchiveTask
{
    // Bootstrap-only entry points. None of these commands are registered with
    // the game socket. Read-only views never migrate a role or grant a writer.
    private sealed record ImportOffer(string Id, long Issued, string Data);
    private ImportOffer _importOffer;
    private sealed record HistoryOffer(string Id, long Issued, string Slot, string CurrentToken,
        string PrimaryRawHash, string[] History, bool Decoupled);
    private HistoryOffer _historyOffer;

    private static long? SafeArrayLong(JObject data, string key, int index)
    {
        if (data?[key] is not JArray arr || index < 0 || index >= arr.Count) return null;
        return SettingsCanonical.Integer(arr[index], 0, SettingsCanonical.MaxSafeInteger, true, out long value)
            ? value : null;
    }

    private static long? SafeStoryLong(JObject data)
    {
        if (data?["3"] == null) return null;
        return SettingsCanonical.Integer(data["3"], 0, SettingsCanonical.MaxSafeInteger, true, out long value)
            ? value : null;
    }

    private static string DescribeBookRunState(string slot, JObject data)
    {
        try
        {
            var actives = JsonRole.Enrollments(slot, data).ToArray();
            if (actives.Length == 0) return "无进行中临时局";
            return string.Join(" / ", actives.Select(a =>
                JsonSaveStore.FormatBookLabel(Text(a, "bookId"))));
        }
        catch (Exception) { return "临时局状态异常"; }
    }

    private string ComputePrimaryRawHash(string slot)
    {
        string path = Path.Combine(SavesDir, slot + ".json");
        if (!LegacySaveImporter.CheckBackupPath(path)) return "missing";
        byte[] bytes = LegacySaveImporter.BackupBytes(path);
        return bytes == null ? "missing" : Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes));
    }

    private JObject BuildHistoryVersionRow(string slot, JsonSaveSnapshot image, string kind, string milestoneTag,
        JsonSaveSnapshot current, JObject currentData, bool corruptPrimary)
    {
        var data = image.BusinessData();
        var actor = data["0"] as JArray;
        string name = actor != null && actor.Count > 0 ? actor[0]?.ToString() ?? "" : "";
        string levelStr = actor != null && actor.Count > 3 ? actor[3]?.ToString() ?? "" : "";
        long? level = SafeArrayLong(data, "0", 3);
        long? money = SafeArrayLong(data, "0", 2);
        long? kpoint = SafeArrayLong(data, "0", 9);
        long? story = SafeStoryLong(data);
        var backupMeta = new RecoverableBackup(image, kind, milestoneTag ?? "", "");
        var row = new JObject
        {
            ["source"] = JsonSaveStore.FormatMilestoneLabel(backupMeta, current),
            ["history"] = true,
            ["rev"] = image.Rev,
            ["kind"] = kind,
            ["name"] = name,
            ["level"] = levelStr,
            ["saved"] = data["lastSaved"]?.ToString(),
            ["story"] = data["3"]?.ToString(),
            ["bookRunState"] = DescribeBookRunState(slot, data)
        };
        if (!string.IsNullOrEmpty(milestoneTag)) row["milestoneTag"] = milestoneTag;
        if (money.HasValue) row["money"] = money.Value;
        if (kpoint.HasValue) row["kpoint"] = kpoint.Value;

        var diff = new JObject { ["corruptPrimary"] = corruptPrimary };
        if (!corruptPrimary && currentData != null)
        {
            long? curLevel = SafeArrayLong(currentData, "0", 3);
            long? curMoney = SafeArrayLong(currentData, "0", 2);
            long? curKpoint = SafeArrayLong(currentData, "0", 9);
            long? curStory = SafeStoryLong(currentData);
            if (level.HasValue && curLevel.HasValue) diff["levelDelta"] = level.Value - curLevel.Value;
            if (money.HasValue && curMoney.HasValue) diff["moneyDelta"] = money.Value - curMoney.Value;
            if (kpoint.HasValue && curKpoint.HasValue) diff["kpointDelta"] = kpoint.Value - curKpoint.Value;
            if (story.HasValue && curStory.HasValue) diff["storyDelta"] = story.Value - curStory.Value;
        }
        row["diff"] = diff;
        return row;
    }

    private static bool IsPerFileRollingHistoryCorruption(Exception ex)
    {
        if (ex == null) return false;
        string code = SaveFailureClassifier.ExtractSafeCode(ex);
        return code is "invalid_history" or "history_identity_mismatch" or "predecessor_changed"
            or "invalid_predecessor" or "invalid_header" or "invalid_proof" or "invalid_json"
            or "invalid_size" or "invalid_character" or "invalid_utf8" or "invalid_request";
    }

    private static bool CanRestoreMilestone(JsonSaveSnapshot current, JsonSaveSnapshot backup)
    {
        if (current == null || backup == null || current.Deleted || backup.Deleted) return false;
        if (!CanRestore(current, backup)) return false;
        if (current.SaveId != backup.SaveId)
            return JsonSaveStore.IsImmediatePredecessor(current, backup);
        var curData = current.BusinessData();
        var bakData = backup.BusinessData();
        if (!JsonSaveSnapshot.SameValue(curData["ext"]?["rewardInbox"], bakData["ext"]?["rewardInbox"]))
            return false;
        return true;
    }

    private Func<string, bool> LegacyTombstoneChecker =>
        LegacyImporter == null ? null : LegacyImporter.HasLegacyTombstone;

    internal JObject OfferJsonHistory(string slot) => RunOnFifo(() =>
    {
        _historyOffer = null;
        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot))
            throw new InvalidDataException("invalid_permanent_slot");
        JsonSaveStore.ValidateSlot(slot);

        // H05: Never offer history restore while an unresolved publication is pending.
        if (_jsonStore.HasPendingPublication(slot))
            throw new InvalidOperationException("json_recovery_required");
        // H03: Never offer decoupled history restore while global legacy settings journal is broken.
        if (LegacyImporter != null && !LegacyImporter.ProbeGlobalSettingsJournals(out string journalErr))
            throw new InvalidDataException(journalErr);
        // H04: Never offer history restore for tombstoned/deleted slots.
        if (HasTombstoneFile(slot))
            throw new InvalidDataException("slot_deleted");

        JsonRoleView view = null;
        Exception previewError = null;
        try { view = PreviewJsonSlot(slot, includeDeleted: true); }
        catch (Exception ex) { previewError = ex; }

        if (view != null)
        {
            if (view.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(view))
                throw new InvalidDataException("slot_deleted");
            if (view.Damaged && JsonRole.Enrollments(slot, view.Data).Any())
                throw new InvalidOperationException("role_changed_or_active");
        }
        else if (previewError != null && !JsonSaveStore.IsPrimaryStorageCorruption(previewError))
        {
            // H03: Do not treat non-storage failures (legacy_source_changed, legacy_journal_*,
            // unsafe_path, io_error, etc.) as corrupt primary eligible for decoupled restore.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(previewError).Throw();
        }

        bool healthyCurrent = view?.Current != null && !view.Current.Deleted && !view.Damaged;
        var recoverable = _jsonStore.ListRecoverableBackups(slot, LegacyTombstoneChecker);
        var recoverableByDigest = recoverable.ToDictionary(b => b.Snapshot.Digest, StringComparer.Ordinal);

        var ordered = new System.Collections.Generic.List<(JsonSaveSnapshot Image, string Kind, string Tag)>();
        var seen = new System.Collections.Generic.HashSet<string>(StringComparer.Ordinal);

        if (healthyCurrent)
        {
            // Keep contiguous ListJsonHistory order first (descending rev, then predecessor)
            // so existing undo/history ordering invariants stay deterministic.
            // M03: A single corrupt rolling history file must not hide valid independent pinned milestones.
            try
            {
                foreach (var image in ListJsonHistory(view.Current))
                {
                    if (!seen.Add(image.Digest)) continue;
                    if (recoverableByDigest.TryGetValue(image.Digest, out var meta))
                        ordered.Add((image, meta.Kind, meta.MilestoneTag));
                    else
                        ordered.Add((image, image.SaveId == view.Current.SaveId ? "history" : "predecessor", ""));
                }
            }
            catch (Exception ex) when (IsPerFileRollingHistoryCorruption(ex))
            {
                LogManager.Log("[Archive] rolling history damaged; continuing with independent milestones: "
                    + SaveFailureClassifier.ExtractSafeCode(ex));
            }
            // H06: Only offer pinned milestones / decoupled backups that pass CanRestoreMilestone
            // (no active enrollments, SameBookState + rewardInbox preserved on same SaveId).
            foreach (var meta in recoverable)
            {
                if (!CanRestoreMilestone(view.Current, meta.Snapshot)) continue;
                if (seen.Add(meta.Snapshot.Digest))
                    ordered.Add((meta.Snapshot, meta.Kind, meta.MilestoneTag));
            }
        }
        else if (view?.Current != null && view.Damaged)
        {
            // FFFD-damaged primary: already verified no active enrollments (H06).
            // Permit ONLY same-SaveId (matching book state & rewardInbox) or certified immediate predecessor.
            foreach (var meta in recoverable)
            {
                bool sameGen = view.Current.SaveId == meta.Snapshot.SaveId;
                bool certifiedPred = JsonSaveStore.IsImmediatePredecessor(view.Current, meta.Snapshot);
                if (!sameGen && !certifiedPred) continue;
                if (sameGen)
                {
                    var metaData = meta.Snapshot.BusinessData();
                    if (!JsonRole.SameBookState(view.Data, metaData)
                        || !JsonSaveSnapshot.SameValue(view.Data["ext"]?["rewardInbox"], metaData["ext"]?["rewardInbox"]))
                        continue;
                }
                if (seen.Add(meta.Snapshot.Digest))
                    ordered.Add((meta.Snapshot, meta.Kind, meta.MilestoneTag));
            }
            if (ordered.Count == 0) throw new InvalidOperationException("no_json_history");
        }
        else
        {
            // H06: If primary itself is valid & decodable (e.g. Preview failed only due to corrupt
            // rolling history), enforce full conservation guards against decodedPrimary before offering!
            var decodedPrimary = _jsonStore.TryDecodePrimarySnapshot(slot);
            if (decodedPrimary != null)
            {
                if (decodedPrimary.Deleted) throw new InvalidDataException("slot_deleted");
                if (JsonRole.Enrollments(slot, decodedPrimary.BusinessData()).Any())
                    throw new InvalidOperationException("role_changed_or_active");
            }
            if (recoverable.Length == 0)
            {
                if (previewError != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(previewError).Throw();
                throw new InvalidOperationException("no_json_history");
            }
            bool anyLegacyMismatch = false;
            foreach (var meta in recoverable)
            {
                // H03: Verify backup's LegacyStamp still matches legacy sources before offering.
                if (LegacyImporter != null && !LegacyImporter.Matches(slot, meta.Snapshot.LegacyStamp, committed: true))
                {
                    anyLegacyMismatch = true;
                    continue;
                }
                if (decodedPrimary != null && !CanRestoreMilestone(decodedPrimary, meta.Snapshot))
                    continue;
                if (seen.Add(meta.Snapshot.Digest))
                    ordered.Add((meta.Snapshot, meta.Kind, meta.MilestoneTag));
            }
            if (ordered.Count == 0)
            {
                if (anyLegacyMismatch) throw new InvalidDataException("legacy_source_changed");
                if (decodedPrimary != null) throw new InvalidOperationException("no_json_history");
                if (previewError != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(previewError).Throw();
                throw new InvalidOperationException("no_json_history");
            }
        }

        bool corruptPrimary = !healthyCurrent;
        var versions = new JArray();
        foreach (var (image, kind, tag) in ordered)
            versions.Add(BuildHistoryVersionRow(slot, image, kind, tag,
                healthyCurrent ? view.Current : null, healthyCurrent ? view.Data : null, corruptPrimary));

        bool decoupled = !healthyCurrent;
        string primaryHash = decoupled ? ComputePrimaryRawHash(slot) : null;
        _historyOffer = new(JsonSaveStore.NewSaveId(), Environment.TickCount64, slot,
            healthyCurrent ? view.Token : null, primaryHash,
            ordered.Select(i => i.Image.Digest).ToArray(), decoupled);
        return new JObject
        {
            ["slot"] = slot,
            ["ticket"] = _historyOffer.Id,
            ["decoupled"] = decoupled,
            ["versions"] = versions
        };
    });

    internal JsonSaveSnapshot AcceptJsonHistory(string slot, string ticket, long index) => RunOnFifo(() =>
    {
        var offer = _historyOffer;
        if (offer == null || ticket != offer.Id || slot != offer.Slot || index < 0
            || index >= offer.History.Length || Environment.TickCount64 - offer.Issued > 300000)
            throw new InvalidOperationException("history_expired");
        _historyOffer = null;
        string targetDigest = offer.History[index];

        // H05 + H03 + H04 guards before accepting any restore.
        if (_jsonStore.HasPendingPublication(slot))
            throw new InvalidOperationException("json_recovery_required");
        if (LegacyImporter != null && !LegacyImporter.ProbeGlobalSettingsJournals(out string journalErr))
            throw new InvalidDataException(journalErr);
        if (HasTombstoneFile(slot))
            throw new InvalidDataException("slot_deleted");

        if (!offer.Decoupled)
        {
            var current = Reviewed(slot, offer.CurrentToken).Current;
            JsonSaveSnapshot standard = null;
            try { standard = ListJsonHistory(current).FirstOrDefault(i => i.Digest == targetDigest); }
            catch (Exception ex) when (IsPerFileRollingHistoryCorruption(ex)) { standard = null; }
            if (standard != null) return RestoreJsonSlot(current, standard);

            var milestone = _jsonStore.ListRecoverableBackups(slot, LegacyTombstoneChecker)
                .Single(b => b.Snapshot.Digest == targetDigest);
            if (!CanRestoreMilestone(current, milestone.Snapshot))
                throw new InvalidDataException("book_history_changed");
            return _jsonStore.RestoreFromRecoverableBackup(slot, milestone,
                () => MaintenanceAllowed(slot, publishing: true), LegacyTombstoneChecker);
        }

        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot) || !MaintenanceAllowed(slot))
            throw new InvalidOperationException("maintenance_not_admitted");
        if (ComputePrimaryRawHash(slot) != offer.PrimaryRawHash)
            throw new InvalidOperationException("baseline_changed");
        var backup = _jsonStore.ListRecoverableBackups(slot, LegacyTombstoneChecker)
            .Single(b => b.Snapshot.Digest == targetDigest);
        return _jsonStore.RestoreFromRecoverableBackup(slot, backup,
            () => MaintenanceAllowed(slot, publishing: true), LegacyTombstoneChecker);
    });

    internal void ExportJsonCopy(string path, string data)
    {
        string file = Path.GetFullPath(path);
        if (!string.Equals(Path.GetExtension(file), ".json", StringComparison.OrdinalIgnoreCase)
            || file[Path.GetPathRoot(file).Length..].Contains(':')) throw new InvalidDataException("invalid_export_path");
        LegacySaveImporter.CheckBackupPath(file);
        for (string dir = Path.GetDirectoryName(file); dir != null; dir = Path.GetDirectoryName(dir))
            if (string.Equals(Path.GetFileName(dir), "saves", StringComparison.OrdinalIgnoreCase)
                || string.Equals(dir, SavesDir, StringComparison.OrdinalIgnoreCase)
                || LegacyImporter?.ProtectedFolder(dir) == true || File.Exists(Path.Combine(dir, ".writer.lock")))
                throw new InvalidOperationException("protected_export_path");
        DurableFileWriter.WriteAllText(file, data, new System.Text.UTF8Encoding(false, true));
    }

    internal JsonRoleView PreviewJsonSlot(string slot, bool includeDeleted = false) => RunOnFifo(() =>
    {
        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot))
            throw new InvalidDataException("invalid_permanent_slot");
        return LegacyImporter?.Preview(_jsonStore, slot, includeDeleted)
            ?? JsonRoleView.From(_jsonStore.Read(slot, includeDeleted: includeDeleted));
    });

    private JsonRoleView Reviewed(string slot, string token, bool rebuilding = false)
    {
        if (string.IsNullOrEmpty(token) || !MaintenanceAllowed(slot))
            throw new InvalidOperationException("maintenance_not_admitted");
        _jsonStore.ResolvePendingPublication(slot);
        var view = PreviewJsonSlot(slot, includeDeleted: rebuilding);
        if (token != view.Token || JsonRole.Enrollments(slot, view.Data).Any())
            throw new InvalidOperationException("role_changed_or_active");
        return view;
    }

    internal JsonSaveSnapshot InspectRebuild(string slot, string token) => RunOnFifo(() =>
    {
        var view = Reviewed(slot, token, rebuilding: true);
        if (view.Damaged) throw new InvalidOperationException("save_review_required");
        var expected = Materialize(view);
        RequireInactive(expected, rebuilding: true);
        return expected;
    });

    private JsonSaveSnapshot Materialize(JsonRoleView view, JObject repair = null)
    {
        if (view.Current != null) return view.Current;
        if (LegacySaveImporter.IsLegacyDeletedView(view))
        {
            if (repair != null) throw new InvalidDataException("legacy_deleted");
            return LegacyImporter.AdmitDeleted(_jsonStore, view.Slot, view.Token,
                () => MaintenanceAllowed(view.Slot, publishing: true));
        }
        return LegacyImporter.Admit(_jsonStore, view.Slot, false, view.Token, repair,
            () => MaintenanceAllowed(view.Slot, publishing: true));
    }

    private static JObject ParseExternal(string data, bool importing)
    {
        if (data == null) throw new InvalidDataException("invalid_data");
        if (data.Length > 16 * 1024 * 1024) throw new InvalidDataException("oversize");
        System.Text.Json.JsonDocument document;
        try
        {
            document = System.Text.Json.JsonDocument.Parse(data,
                new System.Text.Json.JsonDocumentOptions { AllowDuplicateProperties = false });
        }
        catch (System.Text.Json.JsonException ex)
        {
            if (ex.Message != null && ex.Message.IndexOf("duplicate", StringComparison.OrdinalIgnoreCase) >= 0)
                throw new InvalidDataException("duplicate_json_key", ex);
            throw new InvalidDataException("invalid_json", ex);
        }
        using (document)
        {
            if (document.RootElement.ValueKind != System.Text.Json.JsonValueKind.Object)
                throw new InvalidDataException("invalid_json");
            if (document.RootElement.TryGetProperty("_rawExport", out _))
                throw new InvalidDataException("has_raw_export");
            if (document.RootElement.TryGetProperty("_store", out _))
                throw new InvalidDataException("has_store_header");
        }
        var body = JsonSaveSnapshot.ParseBusinessData(data);
        if (importing) LegacySaveImporter.NormalizeMaps(body);
        if (!SettingsRecoveryGate.SupportsReceipt(body))
            throw new InvalidDataException(SettingsRecoveryGate.UnsupportedReceipt);
        if (SaveCorruptionScanner.Scan(body).Total != 0)
            throw new InvalidDataException("has_fffd");
        if (!SaveMigrator.ValidateResolvedSnapshot(body))
            throw new InvalidDataException("unsupported_schema");
        if (importing)
        {
            SaveMigrator.FillMissingMainProgress((JObject)body["tasks"]["task_chains_progress"], body["3"]);
            try { JsonRole.Detach(body); }
            catch (InvalidDataException ex) when (ex.Message == "linked_import")
            {
                throw new InvalidDataException("has_active_bookrun", ex);
            }
        }
        return body;
    }

    private bool IsSettlementVerified(string slot, JObject receipt)
    {
        string run = Text(receipt, "runId");
        if (string.IsNullOrEmpty(run)) return false;
        if (LegacyImporter != null) return LegacyImporter.IsSettlementVerified(_jsonStore, slot, receipt);
        // H10: In slots-v1, verify signed tombstone cryptographically (reject unsigned/foreign/tampered).
        string tombstonePath = Path.Combine(SavesDir, run + ".tombstone");
        if (JsonSaveStore.VerifyTombstoneMatches(tombstonePath, slot, receipt, allowUnsignedLegacy: false))
            return true;
        if (LegacySaveImporter.CheckBackupPath(tombstonePath)) return false;
        try
        {
            var child = _jsonStore.Read(run);
            JsonRole.VerifySettlement(slot, receipt, child.BusinessData());
            return true;
        }
        catch (Exception) { return false; }
    }

    private void InspectSlotGroupReadOnly(string slot)
    {
        if (LegacyImporter != null)
        {
            LegacyImporter.InspectSlotGroup(_jsonStore, slot);
            return;
        }
        if (_jsonStore.HasPendingPublication(slot))
            throw new InvalidOperationException("json_recovery_required");
        var parent = _jsonStore.Read(slot);
        var data = parent.BusinessData();
        foreach (var active in JsonRole.Enrollments(slot, data))
        {
            string child = Text(active, "slot");
            try
            {
                JsonRole.Verify(active, _jsonStore.Read(child).BusinessData());
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, child, Text(active, "bookId"), Text(active, "routeId"), isSettledCursor: false);
                throw;
            }
        }
        foreach (var receipt in JsonRole.Settled(data))
        {
            string run = Text(receipt, "runId");
            string tombstonePath = Path.Combine(SavesDir, run + ".tombstone");
            if (JsonSaveStore.VerifyTombstoneMatches(tombstonePath, slot, receipt, allowUnsignedLegacy: false))
                continue;
            try
            {
                if (LegacySaveImporter.CheckBackupPath(tombstonePath))
                    throw new InvalidDataException("book_retirement_conflict");
                JsonRole.VerifySettlement(slot, receipt, _jsonStore.Read(run).BusinessData());
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, run, Text(receipt, "bookId"), Text(receipt, "routeId"), isSettledCursor: true);
                throw;
            }
        }
    }

    /// <summary>
    /// H02: Verify ONLY the requested targetRunSlot independently (never inspects sibling lanes).
    /// </summary>
    private void InspectSingleRunReadOnly(string slot, JsonRoleView parentView, string targetRunSlot)
    {
        if (LegacyImporter != null)
        {
            LegacyImporter.InspectSingleLinkedRunReadOnly(_jsonStore, slot, parentView.Data,
                parentView.Current == null, targetRunSlot);
            return;
        }
        var active = JsonRole.Enrollments(slot, parentView.Data)
            .FirstOrDefault(a => Text(a, "slot") == targetRunSlot);
        if (active != null)
        {
            try { JsonRole.Verify(active, _jsonStore.Read(targetRunSlot).BusinessData()); return; }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, targetRunSlot, Text(active, "bookId"), Text(active, "routeId"), isSettledCursor: false);
                throw;
            }
        }
        var receipt = JsonRole.Settled(parentView.Data)
            .FirstOrDefault(r => Text(r, "runId") == targetRunSlot);
        if (receipt != null)
        {
            string tombstonePath = Path.Combine(SavesDir, targetRunSlot + ".tombstone");
            if (JsonSaveStore.VerifyTombstoneMatches(tombstonePath, slot, receipt, allowUnsignedLegacy: false))
                return;
            try
            {
                if (LegacySaveImporter.CheckBackupPath(tombstonePath))
                    throw new InvalidDataException("book_retirement_conflict");
                JsonRole.VerifySettlement(slot, receipt, _jsonStore.Read(targetRunSlot).BusinessData());
                return;
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, targetRunSlot, Text(receipt, "bookId"), Text(receipt, "routeId"), isSettledCursor: true);
                throw;
            }
        }
        var dangling = new InvalidDataException("book_identity_conflict");
        SaveFailureClassifier.AttachBookFailure(dangling, slot, targetRunSlot, "", "", isSettledCursor: true);
        throw dangling;
    }

    private int SafeRecoverableHistoryCount(string slot)
    {
        try { return _jsonStore.ListRecoverableBackups(slot, LegacyTombstoneChecker).Length; }
        catch (Exception) { return 0; }
    }

    /// <summary>
    /// N01: Explicit allowlist of definitive run-specific corruption/conflict/absence failures
    /// that may advertise or authorize destructive bookrun abandonment.
    /// Explicitly excludes settings/journal failures (legacy_settings_pending, legacy_journal_*,
    /// settings_*), pending publications (json_recovery_required, publication_in_progress),
    /// access errors (UnauthorizedAccessException), and transient IOException.
    /// </summary>
    internal static bool IsAbandonableBookFailure(Exception ex)
    {
        if (ex == null || ex is UnauthorizedAccessException) return false;
        if (ex is IOException && ex is not FileNotFoundException && ex is not InvalidDataException)
            return false;
        string code = SaveFailureClassifier.ExtractSafeCode(ex);
        if (string.IsNullOrEmpty(code)) return false;
        if (code.StartsWith("cf6_checkpoint_", StringComparison.Ordinal)) return true;
        return code is "slot_absent"
            or "book_identity_conflict"
            or "book_progress_conflict"
            or "cf6_progress_conflict"
            or "legacy_progress_conflict"
            or "checkpoint_conflict"
            or "unrecognized_checkpoint"
            or "legacy_checkpoint_changed"
            or "invalid_entry"
            or "invalid_character"
            or "invalid_header"
            or "invalid_proof"
            or "invalid_json"
            or "duplicate_json_key"
            or "invalid_utf8"
            or "invalid_size"
            or "oversize"
            or "invalid_business_data"
            or "invalid_sol"
            or "invalid_or_deleted_sol"
            or "legacy_damaged"
            or "empty_legacy_file"
            or "primary_missing"
            or "history_ahead_of_primary"
            or "history_identity_mismatch"
            or "invalid_history"
            or "book_retirement_conflict"
            or "unsupported_legacy_26"
            or "handoff_conflict"
            or "ambiguous_sol"
            or "legacy_sol_pending";
    }

    private bool CanAbandonBookFailure(string slot, SaveFailureInfo info, Exception rawException)
    {
        if (info == null || !info.HasBookContext || string.IsNullOrEmpty(info.RunSlot)) return false;
        if (!IsAbandonableBookFailure(rawException)) return false;
        if (_jsonStore.HasPendingPublication(slot) || _jsonStore.HasPendingPublication(info.RunSlot)) return false;
        try
        {
            var parentView = PreviewJsonSlot(slot);
            if (parentView == null || parentView.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(parentView))
                return false;
            if (parentView.Damaged) return false;
            return JsonRole.ExtractLinkedRunSlots(parentView.Data)
                .Contains(info.RunSlot, StringComparer.Ordinal);
        }
        catch (Exception) { return false; }
    }

    /// <summary>
    /// Strictly read-only single-slot full-group health probe (Codex N4: inspect_slot).
    /// Performs parent + linked child + checkpoint + settled checks without writing any files
    /// or scanning other slots.
    /// </summary>
    internal JObject InspectSlot(string slot) => RunOnFifo(() =>
    {
        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot))
            throw new InvalidDataException("invalid_slot");
        JsonSaveStore.ValidateSlot(slot);

        int historyCount = SafeRecoverableHistoryCount(slot);
        var reply = new JObject
        {
            ["slot"] = slot,
            ["recoverableHistoryCount"] = historyCount
        };
        if (historyCount > 0) reply["jsonHistory"] = true;

        try
        {
            InspectSlotGroupReadOnly(slot);
            var view = PreviewJsonSlot(slot, includeDeleted: true);
            if (view.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(view))
            {
                reply["status"] = "blocked";
                reply["tombstoned"] = true;
                SaveFailureClassifier.ClassifyCode("slot_deleted").WriteMetadataTo(reply,
                    includeActions: true, hasRecoverableHistory: historyCount > 0, canAbandonBook: false);
                return reply;
            }
            if (view.Damaged)
            {
                reply["status"] = "blocked";
                reply["repairable"] = true;
                reply["saveToken"] = view.Token;
                SaveFailureClassifier.ClassifyCode("has_fffd").WriteMetadataTo(reply,
                    includeActions: true, hasRecoverableHistory: historyCount > 0, canAbandonBook: false);
                return reply;
            }
            reply["status"] = "ready";
            reply["saveToken"] = view.Token;
            return reply;
        }
        catch (Exception ex)
        {
            var info = SaveFailureClassifier.Classify(ex);
            bool canAbandon = CanAbandonBookFailure(slot, info, ex);
            reply["status"] = "blocked";
            reply["errorCode"] = info.Code;
            info.WriteMetadataTo(reply, includeActions: true,
                hasRecoverableHistory: historyCount > 0, canAbandonBook: canAbandon);
            return reply;
        }
    });

    /// <summary>
    /// Controlled "Quarantine &amp; Abandon Broken BookRun &amp; Keep Parent" (P0-3).
    /// Strict conservation: archives raw parent + child + checkpoints to .quarantine/ before
    /// mutating; tombstones broken runSlot; records outcome="abandoned", reason="recovery_abandoned",
    /// sp=0; zero auto-refund unless CheckEntry proves exact unpublished first entry; zero loot or
    /// graduation; preserves any other healthy book lane intact; verifies cold admission succeeds.
    /// </summary>
    internal JObject AbandonBrokenBookRun(string slot, string requestedRunSlot = null) => RunOnFifo(() =>
    {
        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot))
            throw new InvalidDataException("invalid_slot");
        JsonSaveStore.ValidateSlot(slot);
        if (!MaintenanceAllowed(slot))
            throw new InvalidOperationException("maintenance_not_admitted");

        var view = PreviewJsonSlot(slot);
        if (view.Current?.Deleted == true || LegacySaveImporter.IsLegacyDeletedView(view))
            throw new InvalidOperationException("slot_deleted");
        if (view.Damaged)
            throw new InvalidDataException("repair_required");

        string targetRunSlot;
        SaveFailureInfo targetFailure = null;
        string pendingEntryRun = null;

        if (!string.IsNullOrEmpty(requestedRunSlot))
        {
            // H02: When a specific runSlot is requested, verify ONLY that runSlot independently!
            // Never let a broken sibling lane authorize destroying a healthy targetRunSlot.
            if (!SaveSlotKey.IsRunSlot(requestedRunSlot))
                throw new InvalidDataException("book_identity_conflict");
            if (!JsonRole.ExtractLinkedRunSlots(view.Data).Contains(requestedRunSlot, StringComparer.Ordinal))
                throw new InvalidDataException("book_identity_conflict");

            targetRunSlot = requestedRunSlot;
            Exception targetException = null;
            try { InspectSingleRunReadOnly(slot, view, targetRunSlot); }
            catch (Exception ex)
            {
                targetException = ex;
                targetFailure = SaveFailureClassifier.Classify(ex);
            }

            if (targetException == null)
                throw new InvalidOperationException("bookrun_not_broken");
            // N01: Refuse destructive abandonment on settings/pending/access/transient-IO errors.
            if (!IsAbandonableBookFailure(targetException))
                System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(targetException).Throw();
            if (targetFailure.Code == "slot_absent" && view.Current != null && LegacyImporter != null)
            {
                try
                {
                    LegacyImporter.RequireUnusedRun(_jsonStore, targetRunSlot, readOnly: true);
                    pendingEntryRun = targetRunSlot;
                }
                catch (Exception) { }
            }
        }
        else
        {
            Exception groupException = null;
            SaveFailureInfo groupFailure = null;
            try { InspectSlotGroupReadOnly(slot); }
            catch (Exception ex)
            {
                groupException = ex;
                groupFailure = SaveFailureClassifier.Classify(ex);
            }

            if (groupException != null && !IsAbandonableBookFailure(groupException))
                System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(groupException).Throw();

            if (groupFailure == null && view.Current != null && LegacyImporter != null)
            {
                foreach (var active in JsonRole.Enrollments(slot, view.Data))
                {
                    string run = Text(active, "slot");
                    try
                    {
                        LegacyImporter.RequireUnusedRun(_jsonStore, run, readOnly: true);
                        pendingEntryRun = run;
                        break;
                    }
                    catch (Exception) { }
                }
            }

            if (groupFailure == null && pendingEntryRun == null)
                throw new InvalidOperationException("bookrun_not_broken");

            targetRunSlot = groupFailure != null ? groupFailure.RunSlot : pendingEntryRun;
            if (!SaveSlotKey.IsRunSlot(targetRunSlot))
                throw new InvalidDataException("book_identity_conflict");
            if (!JsonRole.ExtractLinkedRunSlots(view.Data).Contains(targetRunSlot, StringComparer.Ordinal))
                throw new InvalidDataException("book_identity_conflict");
            targetFailure = groupFailure;
        }

        // N01: Recheck pending publications for both parent and child immediately before mutation.
        if (_jsonStore.HasPendingPublication(slot) || _jsonStore.HasPendingPublication(targetRunSlot))
            throw new InvalidOperationException("json_recovery_required");

        // Branch 1: unmigrated legacy parent.
        if (view.Current == null)
        {
            if (LegacyImporter == null) throw new InvalidOperationException("maintenance_not_admitted");
            var migrated = LegacyImporter.AdmitWithAbandonedBookRun(_jsonStore, slot, targetRunSlot,
                () => MaintenanceAllowed(slot, publishing: true),
                out string legacyQuarantine, out string legacyLane, out string legacyBookId,
                out string legacyDisposition, out bool legacyForeignUntouched);
            InspectRole(slot, fresh: false);
            return new JObject
            {
                ["slot"] = slot,
                ["saveToken"] = migrated.Digest,
                ["abandonedRunSlot"] = targetRunSlot,
                ["abandonedBookId"] = legacyBookId,
                ["abandonedLane"] = legacyLane,
                ["disposition"] = legacyDisposition,
                ["foreignChildUntouched"] = legacyForeignUntouched,
                ["quarantinePath"] = Path.GetRelativePath(SavesDir, legacyQuarantine).Replace('\\', '/'),
                ["refunded"] = false
            };
        }

        // Branch 2: migrated slots-v1 parent.
        var current = _jsonStore.Read(slot, reconcileHistory: true);
        if (current != view.Current) throw new InvalidOperationException("baseline_changed");
        var parentData = current.BusinessData();
        if (SaveCorruptionScanner.Scan(parentData).Total != 0)
            throw new InvalidDataException("repair_required");

        string primaryPath = Path.Combine(SavesDir, slot + ".json");
        byte[] parentRawBytes = LegacySaveImporter.BackupBytes(primaryPath);

        // H08: Exact unpublished first-entry exception — mirror LegacySaveImporter.Admit:1330-1340.
        // Archive parent bytes ONLY, commit refundReq FIRST with RequireUnusedRun inside authorized,
        // and NEVER write a child tombstone before the parent refund is confirmed!
        var matchingActive = JsonRole.Enrollments(slot, parentData)
            .FirstOrDefault(a => Text(a, "slot") == targetRunSlot);
        if (matchingActive != null && (pendingEntryRun == targetRunSlot || targetFailure?.Code == "slot_absent") && LegacyImporter != null)
        {
            var refundCopy = (JObject)parentData.DeepClone();
            var refundActive = JsonRole.Enrollments(slot, refundCopy)
                .FirstOrDefault(a => Text(a, "slot") == targetRunSlot);
            JsonSaveSnapshot prior = null;
            bool exactUnpublished = false;
            try
            {
                LegacyImporter.RequireUnusedRun(_jsonStore, targetRunSlot);
                prior = _jsonStore.ListHistory(current).FirstOrDefault();
                LegacySaveImporter.CheckEntry(prior, current.Request, refundCopy, refundActive, refund: true);
                exactUnpublished = true;
            }
            catch (Exception) { exactUnpublished = false; }

            if (exactUnpublished)
            {
                using var runLease = LegacyImporter.LeaseRun(targetRunSlot);
                var parentBackupFiles = parentRawBytes == null
                    ? new System.Collections.Generic.Dictionary<string, byte[]>()
                    : new System.Collections.Generic.Dictionary<string, byte[]> { ["parent.json"] = parentRawBytes };
                string refundQuarantine = _jsonStore.ArchiveToQuarantine(slot, targetRunSlot + "_entry_refund",
                    parentBackupFiles, new JObject
                    {
                        ["kind"] = "entry_refund_backup",
                        ["originSlot"] = slot,
                        ["runSlot"] = targetRunSlot,
                        ["bookId"] = Text(matchingActive, "bookId") ?? "",
                        ["routeId"] = Text(matchingActive, "routeId") ?? "",
                        ["reason"] = "entry_refund"
                    });
                var refundReq = new JsonSaveRequest(slot, current.SaveId, current.Rev, "refund." + current.Digest,
                    "book", "refund." + current.Request.OperationId, 1, "", refundCopy.ToString(Formatting.None));
                bool RefundAllowed()
                {
                    LegacyImporter.RequireUnusedRun(_jsonStore, targetRunSlot);
                    return MaintenanceAllowed(slot, publishing: true)
                        && _jsonStore.ListHistory(current).FirstOrDefault() == prior;
                }
                var refundRes = _jsonStore.Commit(refundReq, RefundAllowed, current.Digest);
                if (refundRes.Status != "confirmed") throw new IOException("abandon_" + refundRes.Status);
                var afterRefund = _jsonStore.Read(slot, reconcileHistory: true);
                InspectRole(slot, fresh: false);
                return new JObject
                {
                    ["slot"] = slot,
                    ["saveToken"] = afterRefund.Digest,
                    ["abandonedRunSlot"] = targetRunSlot,
                    ["abandonedBookId"] = Text(matchingActive, "bookId") ?? "",
                    ["abandonedLane"] = Text(matchingActive, "bookId") == SaveSnapshotContract.WastelandBookId
                        ? "wastelandRecruit" : "bookshelf",
                    ["disposition"] = "entry_refund",
                    ["foreignChildUntouched"] = false,
                    ["quarantinePath"] = Path.GetRelativePath(SavesDir, refundQuarantine).Replace('\\', '/'),
                    ["refunded"] = true
                };
            }
        }

        // H07 + M07: Mutate via 4-arg ApplyAbandonedBookRun (validates AllReceipts/Settled/Enrollments)
        // BEFORE quarantining, tombstoning, or committing.
        var mutated = (JObject)parentData.DeepClone();
        var abandonResult = JsonRole.ApplyAbandonedBookRun(mutated, slot, targetRunSlot,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        if (!SaveMigrator.ValidateResolvedSnapshot(mutated) || SaveCorruptionScanner.Scan(mutated).Total != 0)
            throw new InvalidDataException("invalid_character");
        _ = JsonRole.Enrollments(slot, mutated).ToArray();
        _ = JsonRole.Settled(mutated).ToArray();

        // H01: Verify child ownership before quarantining/tombstoning. If foreign, archive parent only!
        string foreignOrigin = _jsonStore.FindStoreForeignChildOrigin(slot, targetRunSlot)
            ?? LegacyImporter?.FindForeignChildOrigin(slot, targetRunSlot);
        bool isForeign = !string.IsNullOrEmpty(foreignOrigin);
        var extraFiles = isForeign ? null : LegacyImporter?.CollectLegacyFilesForQuarantine(targetRunSlot);
        string quarantineReason = abandonResult.Disposition == "settled_cursor_retired"
            ? "recovery_settled_cursor_retired" : "recovery_abandoned";
        string quarantineFolder = _jsonStore.QuarantineAndTombstoneBookRun(
            slot, targetRunSlot, abandonResult.BookId, abandonResult.RouteId, quarantineReason,
            parentRawBytes, extraFiles, () => MaintenanceAllowed(slot, publishing: true),
            out bool foreignChildUntouched,
            legacyForeignOriginProbe: LegacyImporter == null ? null : LegacyImporter.FindForeignChildOrigin,
            skipChildMutation: isForeign,
            disposition: abandonResult.Disposition);

        string opId = "abandon." + targetRunSlot;
        var commitReq = new JsonSaveRequest(slot, current.SaveId, current.Rev, "abandon." + JsonSaveStore.NewSaveId(),
            "repair", opId, 1, "", mutated.ToString(Formatting.None));
        var commitRes = _jsonStore.Commit(commitReq, () => MaintenanceAllowed(slot, publishing: true), current.Digest);
        if (commitRes.Status != "confirmed") throw new IOException("abandon_" + commitRes.Status);
        var updated = _jsonStore.Read(slot, reconcileHistory: true);
        InspectRole(slot, fresh: false);

        return new JObject
        {
            ["slot"] = slot,
            ["saveToken"] = updated.Digest,
            ["abandonedRunSlot"] = targetRunSlot,
            ["abandonedBookId"] = abandonResult.BookId,
            ["abandonedLane"] = abandonResult.Lane,
            ["disposition"] = abandonResult.Disposition,
            ["foreignChildUntouched"] = foreignChildUntouched,
            ["quarantinePath"] = Path.GetRelativePath(SavesDir, quarantineFolder).Replace('\\', '/'),
            ["refunded"] = false
        };
    });

    internal JsonSaveSnapshot ApplyJsonEdit(string slot, string token, string data, bool repair = false) => RunOnFifo(() =>
    {
        var view = Reviewed(slot, token);
        if (repair != view.Damaged) throw new InvalidDataException("repair_required");
        var changed = ParseExternal(data, false);
        if (JsonRole.Enrollments(slot, changed).Any() || !JsonRole.SameBookState(view.Data, changed))
            throw new InvalidDataException("book_history_changed");
        changed["lastSaved"] = DateTime.UtcNow.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture);
        if (repair && view.Current == null)
        {
            JsonRole.PreserveBookState(view.Data, changed);
            return Materialize(view, changed);
        }
        var current = Materialize(view);
        JsonRole.PreserveBookState(view.Current == null ? current.BusinessData() : view.Data, changed);
        string id = JsonSaveStore.NewSaveId();
        var request = new JsonSaveRequest(slot, current.SaveId, current.Rev, id, repair ? "repair" : "edit",
            id, 1, "", changed.ToString(Formatting.None));
        var result = _jsonStore.Commit(request, () => MaintenanceAllowed(slot, publishing: true), current.Digest);
        if (result.Status != "confirmed") throw new IOException("update_" + result.Status);
        return _jsonStore.Read(slot);
    });

    internal string PrepareJsonImport(string text) => RunOnFifo(() =>
    {
        _importOffer = null;
        var snapshot = ParseExternal(text, true);
        _importOffer = new(JsonSaveStore.NewSaveId(), Environment.TickCount64, snapshot.ToString(Formatting.None));
        return _importOffer.Id;
    });

    private JsonSaveSnapshot AcceptImport(string slot, string token, string ticket)
    {
        var offer = _importOffer;
        if (offer == null || offer.Id != ticket || Environment.TickCount64 - offer.Issued > 300000)
            throw new InvalidOperationException("import_expired");
        _importOffer = null;
        JsonSaveSnapshot replacing = null;
        if (token != null)
        {
            var view = Reviewed(slot, token);
            if (view.Damaged) throw new InvalidDataException("repair_required");
            replacing = Materialize(view);
            RequireInactive(replacing);
        }
        else
        {
            if (!SaveSlotKey.IsValid(slot) || SlotExistsSync(slot) || !MaintenanceAllowed(slot))
                throw new InvalidOperationException("slot_reserved");
            InspectRole(slot, true);
        }
        string id = JsonSaveStore.NewSaveId();
        var request = new JsonSaveRequest(slot, id, 0, offer.Id, "import", offer.Id, 1, "", offer.Data);
        var result = _jsonStore.Create(request, () => MaintenanceAllowed(slot, publishing: true), replacing);
        if (result.Status != "confirmed") throw new IOException("import_" + result.Status);
        return _jsonStore.Read(slot);
    }

    internal void DispatchJsonMaintenance(string command, JObject message, Action<JObject> respond)
    {
        var request = (JObject)message.DeepClone();
        string slot = Text(request, "slot");
        var reply = new JObject { ["slot"] = slot, ["success"] = false };
        lock (_jsonGate)
        {
            if (_jsonClose == null)
            {
                _opQueue.Add(() =>
                {
                    try
                    {
                        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot)) throw new InvalidDataException("invalid_slot");
                        JsonSaveStore.ValidateSlot(slot);
                        string token = Text(request, "saveToken");
                        switch (command)
                        {
                            case "load":
                                {
                                    var view = PreviewJsonSlot(slot);
                                    reply["data"] = view.Current?.Data ?? view.Data.ToString(Formatting.None);
                                    reply["saveToken"] = view.Token;
                                    reply["corrupt"] = view.Damaged;
                                }
                                break;
                            case "export":
                                {
                                    var view = PreviewJsonSlot(slot);
                                    reply["data"] = JsonRole.Detach(view.Data, receipt => IsSettlementVerified(slot, receipt))
                                        .ToString(Formatting.None);
                                }
                                break;
                            case "inspect_slot":
                                reply.Merge(InspectSlot(slot));
                                break;
                            case "recovery_abandon_bookrun":
                                reply.Merge(AbandonBrokenBookRun(slot, Text(request, "runSlot")));
                                break;
                            case "load_raw":
                                {
                                    reply["data"] = _jsonStore.ReadRawForExport(slot);
                                    reply["corrupt"] = true;
                                }
                                break;
                            case "history_list":
                                var offer = OfferJsonHistory(slot);
                                reply["ticket"] = offer["ticket"];
                                reply["versions"] = offer["versions"];
                                if (offer["decoupled"] != null) reply["decoupled"] = offer["decoupled"];
                                break;
                            case "history_restore":
                                if (!SettingsCanonical.Integer(request["version"], 0, int.MaxValue, false, out long index))
                                    throw new InvalidDataException("invalid_history_index");
                                reply["saveToken"] = AcceptJsonHistory(slot, Text(request, "ticket"), index).Digest;
                                break;
                            case "save":
                                reply["saveToken"] = ApplyJsonEdit(slot, token, Text(request, "data")).Digest;
                                break;
                            case "undo_edit":
                                var current = Reviewed(slot, Text(request, "undoToken")).Current;
                                if (current?.Request.Kind != "edit") throw new InvalidOperationException("undo_unavailable");
                                var previous = ListJsonHistory(current).Single(current.Follows);
                                reply["saveToken"] = RestoreJsonSlot(current, previous).Digest;
                                break;
                            case "delete":
                                var selected = Reviewed(slot, token);
                                if (selected.Damaged) throw new InvalidDataException("repair_required");
                                DeleteJsonSlot(Materialize(selected));
                                reply["tombstoned"] = true;
                                break;
                            case "import_commit":
                                reply["saveToken"] = AcceptImport(slot, token, Text(request, "importTicket")).Digest;
                                break;
                            default: throw new InvalidOperationException("unsupported_maintenance");
                        }
                        reply["success"] = true;
                    }
                    catch (Exception ex)
                    {
                        var info = SaveFailureClassifier.Classify(ex);
                        LogManager.Log("[Archive] maintenance blocked: cmd=" + command + " slot=" + slot
                            + " code=" + info.Code + " category=" + info.Category + " detail=" + info.SafeLogText);
                        reply["error"] = "save_review_required";
                        info.WriteMetadataTo(reply);
                    }
                    respond(reply);
                });
                return;
            }
        }
        reply["error"] = "archive_closed";
        respond(reply);
    }
}
