using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save;

internal readonly record struct BookFailureContext(
    string OriginSlot,
    string RunSlot,
    string BookId,
    string RouteId,
    string Lane,
    bool IsSettledCursor);

internal sealed record SaveFailureInfo(
    string Code,
    string Category,
    string BookId,
    string RunSlot,
    string RouteId,
    string Lane,
    bool IsSettledCursor,
    string SafeLogText)
{
    internal bool HasBookContext => !string.IsNullOrEmpty(RunSlot) || !string.IsNullOrEmpty(BookId);

    internal void WriteMetadataTo(JObject target, bool includeActions = false, bool hasRecoverableHistory = false,
        bool canAbandonBook = false)
    {
        if (target == null) return;
        target["detailCode"] = Code;
        target["errorCategory"] = Category;
        if (!string.IsNullOrEmpty(BookId)) target["bookId"] = BookId;
        if (!string.IsNullOrEmpty(RunSlot)) target["runSlot"] = RunSlot;
        if (!string.IsNullOrEmpty(RouteId)) target["routeId"] = RouteId;
        if (!string.IsNullOrEmpty(Lane)) target["bookLane"] = Lane;
        if (canAbandonBook) target["canAbandonBook"] = true;
        if (hasRecoverableHistory) target["jsonHistory"] = true;
        if (includeActions)
        {
            var actions = new JArray { "export_diagnostic" };
            if (canAbandonBook) actions.Add("abandon_bookrun");
            if (hasRecoverableHistory) actions.Add("history_restore");
            actions.Add("export_raw");
            target["actions"] = actions;
        }
    }
}

/// <summary>
/// Single-source failure taxonomy for storage, migration, maintenance, repair, import and launch admission.
/// Never leaks player file paths, save payloads, or write credentials into wire messages or logs.
/// </summary>
internal static class SaveFailureClassifier
{
    private const string BookOriginKey = "cf7.bookFailure.originSlot";
    private const string BookRunKey = "cf7.bookFailure.runSlot";
    private const string BookIdKey = "cf7.bookFailure.bookId";
    private const string BookRouteKey = "cf7.bookFailure.routeId";
    private const string BookLaneKey = "cf7.bookFailure.lane";
    private const string BookSettledKey = "cf7.bookFailure.settled";

    private static readonly Regex SafeCodeRegex = new(@"\A[a-z][a-z0-9_]{0,63}\z", RegexOptions.Compiled);

    internal static Exception AttachBookFailure(Exception ex, string originSlot, string runSlot, string bookId,
        string routeId = null, string lane = null, bool isSettledCursor = false)
    {
        if (ex == null) return null;
        if (ex.Data[BookRunKey] == null)
        {
            ex.Data[BookOriginKey] = originSlot ?? "";
            ex.Data[BookRunKey] = runSlot ?? "";
            ex.Data[BookIdKey] = bookId ?? "";
            ex.Data[BookRouteKey] = routeId ?? "";
            ex.Data[BookLaneKey] = lane ?? (bookId == SaveSnapshotContract.WastelandBookId ? "wastelandRecruit" : "bookshelf");
            ex.Data[BookSettledKey] = isSettledCursor;
        }
        return ex;
    }

    internal static bool TryGetBookFailure(Exception ex, out BookFailureContext context)
    {
        for (Exception cur = ex; cur != null; cur = cur.InnerException)
        {
            if (LegacySaveImporter.TryGetBookConflict(cur, out var conflict))
            {
                string lane = conflict.BookId == SaveSnapshotContract.WastelandBookId ? "wastelandRecruit" : "bookshelf";
                context = new BookFailureContext(conflict.OriginSlot, conflict.RunSlot, conflict.BookId, conflict.RouteId, lane, false);
                return true;
            }
            if (cur.Data[BookRunKey] is string run && run.Length > 0)
            {
                string bookId = cur.Data[BookIdKey] as string ?? "";
                string lane = cur.Data[BookLaneKey] as string
                    ?? (bookId == SaveSnapshotContract.WastelandBookId ? "wastelandRecruit" : "bookshelf");
                bool settled = cur.Data[BookSettledKey] is bool b && b;
                context = new BookFailureContext(
                    cur.Data[BookOriginKey] as string ?? "",
                    run,
                    bookId,
                    cur.Data[BookRouteKey] as string ?? "",
                    lane,
                    settled);
                return true;
            }
        }
        context = default;
        return false;
    }

    internal static bool IsGlobalSettingsJournalError(Exception ex, out string code)
    {
        code = null;
        if (ex == null) return false;
        string raw = ExtractSafeCode(ex);
        if (raw is "legacy_journal_incomplete" or "legacy_journal_index" or "legacy_journal_context"
            or "legacy_journal_oversize" or "legacy_journal_locked" or "legacy_journal_inconsistent"
            or "legacy_journal_invalid")
        {
            code = raw;
            return true;
        }
        return false;
    }

    internal static string ExtractSafeCode(Exception ex)
    {
        if (ex == null) return "unknown_error";
        if (LegacySaveImporter.TryGetBookConflict(ex, out var conflict) && !string.IsNullOrEmpty(conflict.Code))
            return conflict.Code;

        string msg = ex.Message ?? "";
        if (SafeCodeRegex.IsMatch(msg)) return msg;

        // Normalize well-known non-snake_case storage messages so logs and UI never drop them.
        if (msg.StartsWith("CF6 checkpoint digest mismatch", StringComparison.OrdinalIgnoreCase))
            return "cf6_checkpoint_digest_mismatch";
        if (msg.StartsWith("CF6 checkpoint identity mismatch", StringComparison.OrdinalIgnoreCase))
            return "cf6_checkpoint_identity_mismatch";
        if (msg.StartsWith("Oversize CF6 checkpoint", StringComparison.OrdinalIgnoreCase))
            return "cf6_checkpoint_oversize";
        if (msg.StartsWith("Invalid CF6 checkpoint length", StringComparison.OrdinalIgnoreCase))
            return "cf6_checkpoint_invalid_length";
        if (msg.StartsWith("Invalid CF6 checkpoint identity", StringComparison.OrdinalIgnoreCase))
            return "cf6_checkpoint_identity_invalid";
        if (msg.StartsWith("Invalid CF6 checkpoint", StringComparison.OrdinalIgnoreCase))
            return "cf6_checkpoint_invalid";
        if (msg.StartsWith("Invalid checkpoint", StringComparison.OrdinalIgnoreCase)
            || msg.StartsWith("Unexpected checkpoint", StringComparison.OrdinalIgnoreCase))
            return "cf6_checkpoint_invalid";
        if (msg.StartsWith("Settings journal", StringComparison.OrdinalIgnoreCase))
            return "legacy_journal_invalid";

        if (ex is FileNotFoundException) return "slot_absent";
        if (ex is DirectoryNotFoundException) return "directory_not_found";
        if (ex is System.Text.DecoderFallbackException) return "invalid_utf8";
        if (ex is JsonException or System.Text.Json.JsonException) return "invalid_json";
        if (ex is UnauthorizedAccessException) return "access_denied";
        if (ex is IOException) return "io_error";
        if (ex is ObjectDisposedException) return "archive_closed";
        if (ex is ArgumentException) return "invalid_argument";
        return "unexpected_" + ToSnakeToken(ex.GetType().Name);
    }

    internal static SaveFailureInfo Classify(Exception ex)
    {
        string code = ExtractSafeCode(ex);
        bool hasBook = TryGetBookFailure(ex, out var book);
        string category = CategoryFor(code, hasBook);
        string safeLog = ex == null
            ? "null"
            : ex.GetType().Name + ":" + code;
        return new SaveFailureInfo(
            code,
            category,
            hasBook ? book.BookId : "",
            hasBook ? book.RunSlot : "",
            hasBook ? book.RouteId : "",
            hasBook ? book.Lane : "",
            hasBook && book.IsSettledCursor,
            safeLog);
    }

    internal static SaveFailureInfo ClassifyCode(string code, string bookId = "", string runSlot = "",
        string routeId = "", string lane = "", bool isSettledCursor = false)
    {
        string safe = !string.IsNullOrEmpty(code) && SafeCodeRegex.IsMatch(code) ? code : "unknown_error";
        bool hasBook = !string.IsNullOrEmpty(runSlot) || !string.IsNullOrEmpty(bookId);
        return new SaveFailureInfo(
            safe,
            CategoryFor(safe, hasBook),
            bookId ?? "",
            runSlot ?? "",
            routeId ?? "",
            lane ?? "",
            isSettledCursor,
            safe);
    }

    private static string CategoryFor(string code, bool hasBookContext)
    {
        if (code is "cf6_progress_conflict" or "book_progress_conflict") return "book_conflict";
        if (code.StartsWith("cf6_checkpoint_", StringComparison.Ordinal)
            || code is "checkpoint_conflict" or "unrecognized_checkpoint" or "legacy_checkpoint_changed"
                or "checkpoint_disappeared" or "checkpoint_copy_unconfirmed")
            return "book_checkpoint";
        if (code is "book_identity_conflict" or "book_retirement_conflict" or "linked_import"
            or "has_active_bookrun" or "book_history_changed"
            || code.StartsWith("entry_", StringComparison.Ordinal)
            || (hasBookContext && code is "slot_absent" or "legacy_damaged" or "invalid_header" or "invalid_proof"
                or "invalid_character" or "invalid_sol" or "invalid_or_deleted_sol" or "primary_missing"))
            return "book_corrupt";
        if (code is "legacy_progress_conflict" or "handoff_conflict" or "legacy_source_changed"
            or "ambiguous_sol" or "legacy_sol_pending" or "legacy_recovery_required" or "source_changed")
            return "legacy_conflict";
        if (code.StartsWith("legacy_journal_", StringComparison.Ordinal)
            || code is "legacy_settings_pending" or "settings_receipt_schema_unsupported"
                or "settings_recovery_required" or "settings_metadata_unavailable" or "settings_operation_unresolved")
            return "settings_journal";
        if (code is "has_store_header" or "has_raw_export" or "has_fffd" or "unsupported_schema"
            or "duplicate_json_key" or "invalid_utf8" or "invalid_json" or "invalid_import" or "invalid_business_data")
            return "import_format";
        if (code is "invalid_header" or "invalid_proof" or "invalid_character" or "invalid_size" or "oversize"
            or "primary_missing" or "legacy_damaged" or "invalid_sol" or "invalid_or_deleted_sol"
            or "unsupported_legacy_26" or "empty_legacy_file" or "invalid_snapshot" or "repair_required")
            return "storage_corrupt";
        if (code is "history_identity_mismatch" or "history_ahead_of_primary" or "invalid_history"
            or "backup_changed" or "retirement_unconfirmed" or "predecessor_changed" or "invalid_predecessor"
            or "backup_unavailable" or "no_json_history" or "history_expired")
            return "history";
        if (code is "baseline_changed" or "role_changed_or_active" or "stale_plan" or "import_expired"
            or "slot_reserved" or "slot_exists" or "slot_already_exists" or "slot_deleted" or "legacy_deleted"
            or "unavailable_slot" or "trial_slot_only" or "not_idle" or "maintenance_not_admitted")
            return "state_changed";
        if (code is "io_error" or "access_denied" or "unsafe_path" or "linked_path" or "linked_save_path"
            or "outside_shared_objects" or "archive_closed")
            return "environment";
        return "unknown";
    }

    private static string ToSnakeToken(string name)
    {
        if (string.IsNullOrEmpty(name)) return "error";
        var chars = new List<char>(name.Length + 4);
        for (int i = 0; i < name.Length && chars.Count < 48; i++)
        {
            char c = name[i];
            if (char.IsUpper(c))
            {
                if (chars.Count > 0 && chars[^1] != '_') chars.Add('_');
                chars.Add(char.ToLowerInvariant(c));
            }
            else if (char.IsLetterOrDigit(c))
            {
                chars.Add(char.ToLowerInvariant(c));
            }
        }
        return chars.Count == 0 ? "error" : new string(chars.ToArray());
    }
}
