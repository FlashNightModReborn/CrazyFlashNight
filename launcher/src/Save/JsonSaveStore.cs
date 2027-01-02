using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using CF7Launcher.Guardian;
using Newtonsoft.Json.Linq;
using Formatting = Newtonsoft.Json.Formatting;

namespace CF7Launcher.Save;

internal sealed record JsonSaveRequest(string Slot, string SaveId, long BaseRev, string CommitId,
    string Kind, string OperationId, long Attempt, string Patch, string Data)
{
    internal JObject Binding() => new()
    {
        ["slot"] = Slot, ["saveId"] = SaveId, ["baseRev"] = BaseRev, ["commitId"] = CommitId,
        ["kind"] = Kind, ["operationId"] = OperationId, ["attempt"] = Attempt
    };
}

internal sealed record JsonSaveResult(JsonSaveRequest Request, string Status, long Rev, string Error, string Digest)
{
    internal JObject ToJson()
    {
        var result = Request?.Binding() ?? new JObject();
        result["status"] = Status;
        result["rev"] = Rev;
        result["error"] = Error;
        result["digest"] = Digest;
        return result;
    }
}

internal sealed record JsonSaveSnapshot(JsonSaveRequest Request, long Rev, string Digest, string LegacyStamp = "",
    string Previous = "", string BaseDigest = "")
{
    internal string Slot => Request.Slot;
    internal string SaveId => Request.SaveId;
    internal string Data => Request.Data;
    internal bool Deleted => Request.Kind == "delete";
    internal JObject BusinessData() => ParseBusinessData(Data);
    internal bool Follows(JsonSaveSnapshot prior) => prior != null && Slot == prior.Slot
        && SaveId == prior.SaveId && Rev == prior.Rev + 1 && BaseDigest == prior.Digest;

    // AMF has one Number type. Compare its exact value, with no epsilon
    // or decimal rounding. Mixed inputs must agree as safe integers.
    internal static bool SameValue(JToken a, JToken b)
    {
        if (a is JObject obj && b is JObject other)
            return obj.Count == other.Count && obj.Properties().All(p => SameValue(p.Value, other[p.Name]));
        if (a is JArray arr && b is JArray right)
            return arr.Count == right.Count && arr.Zip(right, SameValue).All(x => x);
        if (a?.Type == JTokenType.Float && b?.Type == JTokenType.Float)
            return double.IsFinite((double)a) && (double)a == (double)b;
        if (a?.Type == JTokenType.Float || b?.Type == JTokenType.Float)
        {
            const long max = SettingsCanonical.MaxSafeInteger;
            return SettingsCanonical.Integer(a, -max, max, true, out long x)
                && SettingsCanonical.Integer(b, -max, max, true, out long y) && x == y;
        }
        return JToken.DeepEquals(a, b);
    }

    // Verify the original representation before creating tokens. An ISO-like
    // business string is data, never a request to convert to local time.
    internal static JObject ParseBusinessBytes(byte[] bytes)
    {
        var text = new UTF8Encoding(false, true).GetString(bytes).TrimStart('\uFEFF');
        using var strict = JsonDocument.Parse(text, new JsonDocumentOptions { AllowDuplicateProperties = false });
        return ParseBusinessData(text);
    }

    internal static JObject ParseBusinessData(string data)
    {
        using var reader = new Newtonsoft.Json.JsonTextReader(new StringReader(data))
            { DateParseHandling = Newtonsoft.Json.DateParseHandling.None };
        var result = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
        if (reader.Read() || result.Property("_store") != null) throw new InvalidDataException("invalid_business_data");
        return result;
    }
}

/// <summary>
/// Single writer for one resolved directory. ArchiveTask owns arrival order,
/// socket admission and the decision to fence a previous connection before query.
/// A read never repairs or creates a slot. The last proof lives in the same file
/// as the exact gameplay JSON. It does not attest to earlier business operations.
/// </summary>
internal sealed partial class JsonSaveStore : IDisposable
{
    private const long MaxSafe = 9007199254740991L;
    private const int MaxBytes = 16 * 1024 * 1024;
    private const int HistoryCount = 5;
    private const string Prefix = "{\"_store\":";
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static readonly JsonDocumentOptions Strict = new() { AllowDuplicateProperties = false };
    private readonly object gate = new();
    private readonly FileStream lease;
    private readonly Dictionary<string, JsonSaveRequest> pending = new(StringComparer.OrdinalIgnoreCase);
    private volatile bool stopping;
    internal string SavesDir { get; }
    internal Func<string, string, bool, bool> LegacySourceMatches;
    internal Func<string, string> LegacyRawExport;
#if CF7_TEST_SEAMS
    internal Action<string, string> ReplaceForTests;
    internal Action<string, string> RetireForTests;
    internal Action<string, string> MoveForTests;
#endif

    internal JsonSaveStore(string savesDir)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(savesDir);
        SavesDir = Path.GetFullPath(savesDir);
        EnsureDirectory(SavesDir);
        var path = Path.Combine(SavesDir, ".writer.lock");
        Exists(path);
        lease = File.Open(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
    }

    internal static string NewSaveId() => Guid.NewGuid().ToString("N");

    public void Dispose()
    {
        stopping = true;
        lock (gate) lease.Dispose();
    }

    private void CheckOpen() => ObjectDisposedException.ThrowIf(stopping, this);

    internal JsonSaveSnapshot Read(string slot, bool reconcileHistory = false, bool includeDeleted = false)
    {
        lock (gate)
        {
            CheckOpen();
            var image = Current(slot, out _) ?? throw new FileNotFoundException("slot_absent");
            if (LegacySourceMatches?.Invoke(slot, image.LegacyStamp, true) == false)
                throw new InvalidDataException("legacy_source_changed");
            if (image.Deleted && !includeDeleted) throw new InvalidDataException("slot_deleted");
            if (reconcileHistory) CompleteHistory(image, required: true);
            return image;
        }
    }

    // An unreadable proof is eligible only for manual export. This never
    // returns a write credential or interprets an old SOL as the current role.
    internal string ReadRawForExport(string slot)
    {
        lock (gate)
        {
            CheckOpen();
            CheckSlot(slot);
            string path = Path.Combine(SavesDir, slot + ".json");
            if (!Exists(path))
            {
                if (HasHistory(slot)) throw new FileNotFoundException("slot_absent");
                return LegacyRawExport?.Invoke(slot) ?? throw new FileNotFoundException("slot_absent");
            }
            var bytes = ReadBytes(path);
            JsonSaveSnapshot decoded = null;
            try { decoded = Decode(bytes, slot); }
            catch (Exception) { /* Raw export also preserves damaged input. */ }
            if (decoded?.Deleted == true) throw new InvalidDataException("slot_deleted");
            return MaybeWrapWithBrokenLinkedRuns(slot, bytes, decoded);
        }
    }

    // Display-only helper for Codex N2: read a migrated slot while ignoring ONLY a global
    // legacy settings-journal failure so healthy slots are not painted red during list scan.
    // Never grants admission, tokens, or writes.
    internal JsonSaveSnapshot ReadForListDisplayIgnoringGlobalJournal(string slot, bool includeDeleted = false)
    {
        lock (gate)
        {
            CheckOpen();
            var image = Current(slot, out _) ?? throw new FileNotFoundException("slot_absent");
            if (image.Deleted && !includeDeleted) throw new InvalidDataException("slot_deleted");
            return image;
        }
    }

    internal JsonSaveResult Create(JsonSaveRequest request, Func<bool> authorized, JsonSaveSnapshot replacing = null)
        => Publish(request, true, authorized, replacing: replacing);
    internal JsonSaveResult Commit(JsonSaveRequest request, Func<bool> authorized, string expectedDigest = null)
        => Publish(request, false, authorized, expectedDigest: expectedDigest);
    internal JsonSaveResult ImportVerified(JsonSaveRequest request, string legacyStamp, Func<bool> authorized)
    {
        if (request?.Kind != "import" || request.BaseRev != 0 || legacyStamp == null)
            return Refused(request, "invalid_import");
        return Publish(request, true, authorized, legacyStamp);
    }

    internal JsonSaveResult ImportDeleted(JsonSaveRequest request, string legacyStamp, Func<bool> authorized)
    {
        if (request?.Kind != "delete" || request.BaseRev != 0 || string.IsNullOrEmpty(legacyStamp))
            return Refused(request, "invalid_import");
        return Publish(request, create: true, authorized, legacyStamp: legacyStamp, deleting: true);
    }

    private static JsonSaveResult Unknown(JsonSaveRequest request, string error) => new(request, "unknown", 0, error, "");
    private static JsonSaveResult Refused(JsonSaveRequest request, string error) => new(request, "not_committed", 0, error, "");
    private static JsonSaveResult Confirmed(JsonSaveSnapshot image) => new(image.Request, "confirmed", image.Rev, "", image.Digest);

    // Maintenance and cold migration have no live Flash caller to resubmit a
    // lost receipt. Before a new admission, query the original request only.
    // A missing, conflicting, or still unretired head must not grant a writer.
    internal void ResolvePendingPublication(string slot)
    {
        JsonSaveRequest original;
        lock (gate)
        {
            CheckOpen();
            if (!pending.TryGetValue(slot, out original)) return;
        }
        if (Query(original).Status != "confirmed")
            throw new InvalidOperationException("json_recovery_required");
    }

    internal JsonSaveResult Query(JsonSaveRequest request, bool publicationFenced = false, JsonSaveSnapshot replacing = null,
        string expectedDigest = null)
    {
        if (System.Threading.Monitor.IsEntered(gate)) return Unknown(request, "publication_in_progress");
        lock (gate)
        {
            if (stopping) return Unknown(request, "closed");
            // A never-sent request can have invalid business data. A fenced
            // query checks its identity and disk evidence, never publishes it.
            try { ValidateIdentity(request); }
            catch (Exception) { return Unknown(request, "invalid_request"); }
            try
            {
                if (pending.TryGetValue(request.Slot, out var held) && held != request)
                    return Unknown(request, "not_original_request");
                var current = Current(request.Slot, out _);
                JsonSaveResult result;
                if (current?.Deleted == true && current != replacing && current.Request != request)
                    return Unknown(request, "slot_deleted");
                if (current?.Request == request)
                {
                    CompleteHistory(current, required: true);
                    result = Confirmed(current);
                }
                else if (current?.Request.CommitId == request.CommitId && current != replacing)
                    return Unknown(request, "commit_conflict");
                else if (publicationFenced && (replacing != null ? request.BaseRev == 0 && current == replacing
                    : current == null ? request.BaseRev == 0
                    : current.SaveId == request.SaveId && current.Rev == request.BaseRev
                      && (expectedDigest == null || current.Digest == expectedDigest)))
                    result = Refused(request, "unchanged");
                else return Unknown(request, "no_exact_proof");
                if (pending.TryGetValue(request.Slot, out var waiting) && waiting == request)
                    pending.Remove(request.Slot);
                return result;
            }
            catch (Exception) { return Unknown(request, "query_unconfirmed"); }
        }
    }

    private JsonSaveResult Publish(JsonSaveRequest request, bool create, Func<bool> authorized,
        string legacyStamp = null, JsonSaveSnapshot replacing = null,
        string expectedDigest = null, bool deleting = false)
    {
        if (System.Threading.Monitor.IsEntered(gate)) return Unknown(request, "publication_in_progress");
        lock (gate)
        {
            if (stopping) return Unknown(request, "closed");
            JsonSaveSnapshot next;
            byte[] bytes;
            try
            {
                Validate(request, legacyStamp);
                if (deleting != (request.Kind == "delete") || create != (request.BaseRev == 0)) return Refused(request, "wrong_write_mode");
                if (pending.ContainsKey(request.Slot)) return Unknown(request, "query_required");
            }
            catch (Exception) { return Refused(request, "invalid_request"); }

            JsonSaveSnapshot prior;
            byte[] baseline;
            try
            {
                prior = Current(request.Slot, out baseline);
                if (prior != null) CompleteHistory(prior, required: true);
            }
            catch (Exception) { return Unknown(request, "storage_unreadable"); }
            if (prior?.Request.CommitId == request.CommitId && prior != replacing)
                return prior.Request == request ? Confirmed(prior)
                    : prior.SaveId != request.SaveId || prior.Rev > request.BaseRev + 1
                        ? Unknown(request, "commit_conflict") : Refused(request, "commit_conflict");
            if (prior?.Deleted == true && (request.Kind != "create" || prior != replacing))
                return Refused(request, "slot_deleted");
            if (!create && prior == null) return Unknown(request, "slot_missing");
            if (replacing != null)
            {
                if (!create || request.Kind is not ("create" or "import" or "restore")
                    || request.SaveId == replacing.SaveId || prior != replacing)
                    return Unknown(request, "rebuild_baseline_changed");
            }
            else
            {
                if (prior != null && prior.SaveId != request.SaveId) return Unknown(request, "wrong_save");
                // The latest proof alone cannot disprove an earlier publication.
                if (prior != null && prior.Rev > request.BaseRev + 1) return Unknown(request, "no_exact_proof");
                if (create && prior != null) return Refused(request, "slot_exists");
                if (prior != null && prior.Rev != request.BaseRev) return Refused(request, "wrong_base");
                if (expectedDigest != null && prior?.Digest != expectedDigest) return Unknown(request, "baseline_changed");
            }
            try
            {
                if (authorized?.Invoke() != true) return Refused(request, "revoked");
                next = Encode(request, out bytes, prior?.LegacyStamp ?? legacyStamp ?? "",
                    replacing == null ? prior?.Previous ?? "" : PreviousKey(replacing), prior?.Digest ?? "");
            }
            catch (Exception) { return Refused(request, "invalid_request"); }

            string slot = request.Slot;
            string file = Path.Combine(SavesDir, slot + ".json");
            Func<string, string> reserve = create && replacing == null
                ? temp => ReserveFirst(temp, next) : null;
            void BeforePublish()
            {
                CheckOpen();
                if (legacyStamp == null && LegacySourceMatches?.Invoke(slot, next.LegacyStamp, prior != null) == false)
                    throw new IOException("legacy_source_changed");
                if (!authorized()) throw new IOException("revoked");
                CheckSlot(slot);
            }
            try
            {
                if (baseline == null)
                {
                    Action<string, string> move = null;
#if CF7_TEST_SEAMS
                    move = MoveForTests;
#endif
                    if (!DurableFileWriter.TryCreateNewBytes(file, bytes, BeforePublish, move, reserve))
                        return Unknown(request, "creation_race");
                }
                else
                {
                    string backup = BackupPath(prior, prior.Rev) + ".prepared";
                    EnsureDirectory(Path.GetDirectoryName(backup));
                    Exists(backup);
                    Action<string, string> replace = null;
#if CF7_TEST_SEAMS
                    replace = ReplaceForTests;
#endif
                    DurableFileWriter.WriteAllBytes(file, bytes, replace, baseline, backup, BeforePublish);
                    Retire(BackupPath(prior, prior.Rev), prior.Digest, slot, baseline);
                }
            }
            catch (Exception)
            {
                // A thrown call can still have replaced the target. Only a
                // verified unchanged prior file proves non-publication.
                try
                {
                    if (reserve != null) HasHistory(slot, withdrawUnpublished: true);
                    var observed = Current(slot, out _);
                    if (observed?.Request == request)
                    {
                        CompleteHistory(observed, required: prior != null);
                        return Confirmed(observed);
                    }
                    if (observed == prior) return Refused(request, "not_published");
                }
                catch (Exception) { }
                pending[slot] = request;
                return Unknown(request, "publish_unconfirmed");
            }
            if (prior != null && prior.Rev > HistoryCount) PruneHistory(prior);
            return Confirmed(next);
        }
    }

    // Retry all expired revisions in order. If the oldest is locked, retaining
    // its successors keeps the remaining digest chain walkable for retirement.
    private void PruneHistory(JsonSaveSnapshot prior)
    {
        try
        {
            string directory = History(prior.Slot);
            if (!Exists(directory, true)) return;
            string prefix = prior.SaveId + ".";
            var expired = new List<(long Rev, string Path)>();
            foreach (string path in Directory.EnumerateFiles(directory, "*.json"))
            {
                string name = Path.GetFileNameWithoutExtension(path);
                if (!name.StartsWith(prefix, StringComparison.Ordinal) || Path.GetExtension(path) != ".json") continue;
                string suffix = name[prefix.Length..];
                if (long.TryParse(suffix, NumberStyles.None, CultureInfo.InvariantCulture, out long rev)
                    && rev > 0 && rev <= prior.Rev - HistoryCount && rev.ToString(CultureInfo.InvariantCulture) == suffix)
                    expired.Add((rev, path));
            }
            foreach (var (rev, path) in expired.OrderBy(item => item.Rev))
            {
                if (!Exists(path)) continue;
                var old = Decode(ReadBytes(path), prior.Slot);
                if (old.SaveId != prior.SaveId || old.Rev != rev || old.LegacyStamp != prior.LegacyStamp
                    || old.Previous != prior.Previous) break;
                File.Delete(path);
            }
        }
        catch (Exception e) { LogManager.Log("[JsonSaveStore] history retained: " + e.GetType().Name); }
    }

    private void RequireCurrent(JsonSaveSnapshot expected)
    {
        if (expected == null || pending.ContainsKey(expected.Slot) || Read(expected.Slot) != expected)
            throw new InvalidOperationException("baseline_changed");
    }

    private static string PreviousKey(JsonSaveSnapshot image) => image.SaveId + "."
        + image.Rev.ToString(CultureInfo.InvariantCulture) + "." + image.Digest;

    private string PreviousPath(JsonSaveSnapshot current)
    {
        var key = current.Previous.Split('.');
        if (key.Length != 3 || !Guid.TryParseExact(key[0], "N", out var id)
            || !long.TryParse(key[1], NumberStyles.None, CultureInfo.InvariantCulture, out long rev))
            throw new InvalidDataException("invalid_predecessor");
        return Path.Combine(History(current.Slot), id.ToString("N") + "."
            + rev.ToString(CultureInfo.InvariantCulture) + ".json");
    }

    // Only a finalized backup proves retirement. An interruption before the
    // atomic Replace leaves an exact .prepared copy and the old head writable.
    // After Replace the new head itself binds the bytes eligible for promotion.
    private void CompleteHistory(JsonSaveSnapshot image, bool required = false)
    {
        if (image.BaseDigest.Length == 0) return;
        string path = image.Rev == 1 ? PreviousPath(image) : BackupPath(image, image.Rev - 1);
        if (required || Exists(path + ".prepared")) Retire(path, image.BaseDigest, image.Slot);
    }

    private void Retire(string path, string digest, string slot, byte[] baseline = null)
    {
        string staged = path + ".prepared";
        bool Matches(string file)
        {
            if (!Exists(file)) return false;
            var bytes = ReadBytes(file);
            // Current already validated this exact predecessor. Check both sides
            // of the rename byte for byte. Cold recovery has only its digest.
            return baseline != null ? bytes.AsSpan().SequenceEqual(baseline)
                : Decode(bytes, slot).Digest == digest;
        }
        if (Exists(staged))
        {
            if (!Matches(staged)) throw new InvalidDataException("backup_changed");
            if (!Exists(path))
            {
                Action<string, string> move = File.Move;
#if CF7_TEST_SEAMS
                move = RetireForTests ?? move;
#endif
                try { move(staged, path); }
                catch (IOException) when (Matches(path) && !Exists(staged)) { }
            }
        }
        if (!Matches(path)) throw new InvalidDataException("retirement_unconfirmed");
    }

    private static JsonSaveSnapshot ReadHistory(string path, string slot)
    {
        var bytes = ReadBytes(path);
        try { return Decode(bytes, slot); }
        catch (Exception e) when (e is not InvalidDataException)
        {
            throw new InvalidDataException("invalid_history", e);
        }
    }

    internal JsonSaveSnapshot[] ListHistory(JsonSaveSnapshot expected, bool includePrevious = false)
    {
        lock (gate)
        {
            RequireCurrent(expected);
            var list = new List<JsonSaveSnapshot>();
            if (!HasHistory(expected.Slot)) return list.ToArray();
            var descendant = expected;
            for (long rev = expected.Rev - 1; rev > 0 && rev >= expected.Rev - HistoryCount; rev--)
            {
                string path = BackupPath(expected, rev);
                if (!Exists(path))
                {
                    if (rev != expected.Rev - 1 || !Exists(path + ".prepared")) break;
                    path += ".prepared";
                }
                var image = ReadHistory(path, expected.Slot);
                if (!descendant.Follows(image) || image.LegacyStamp != expected.LegacyStamp)
                    throw new InvalidDataException("history_identity_mismatch");
                list.Add(image);
                descendant = image;
            }
            if (includePrevious && expected.Previous.Length != 0)
            {
                // A folder scan alone cannot establish which generation this
                // role replaced. Only the exact certified predecessor is offered.
                string path = PreviousPath(expected);
                bool prepared = !Exists(path) && expected.Rev == 1 && Exists(path + ".prepared");
                if (prepared) path += ".prepared";
                if (Exists(path))
                {
                    var image = ReadHistory(path, expected.Slot);
                    if (image.SaveId == expected.SaveId || PreviousKey(image) != expected.Previous
                        || image.LegacyStamp != expected.LegacyStamp || prepared && image.Digest != expected.BaseDigest)
                        throw new InvalidDataException("predecessor_changed");
                    if (!image.Deleted) list.Add(image);
                }
            }
            return list.ToArray();
        }
    }

    internal JsonSaveSnapshot Restore(JsonSaveSnapshot expected, JsonSaveSnapshot backup, Func<bool> authorized)
    {
        bool cross = backup != null && expected.SaveId != backup.SaveId;
        bool Available() => backup != null && !backup.Deleted && Array.Exists(ListHistory(expected, cross), item => item == backup);
        if (!Available()) throw new InvalidDataException("backup_unavailable");
        var request = new JsonSaveRequest(expected.Slot, cross ? NewSaveId() : expected.SaveId, cross ? 0 : expected.Rev,
            "restore." + NewSaveId(), "restore", "backup." + backup.Digest, 1, "",
            cross ? JsonRole.Detach(backup.BusinessData()).ToString(Formatting.None) : backup.Data);
        bool Allowed() => authorized?.Invoke() == true && Available();
        var result = cross ? Create(request, Allowed, expected) : Commit(request, Allowed, expected.Digest);
        if (result.Status != "confirmed") throw new IOException("restore_" + result.Status);
        return Read(expected.Slot);
    }

    // A deleted permanent slot is a revision, not a second writable authority.
    // Only explicit recreation can compare-and-replace this exact head.
    internal const string DeletedData = "{\"deleted\":true}";
    internal void Delete(JsonSaveSnapshot expected, Func<bool> authorized)
    {
        if (expected == null || expected.Deleted) throw new InvalidOperationException("baseline_changed");
        string id = "delete." + NewSaveId();
        var request = new JsonSaveRequest(expected.Slot, expected.SaveId, expected.Rev, id, "delete",
            id, 1, "", DeletedData);
        var result = Publish(request, false, authorized, expectedDigest: expected.Digest, deleting: true);
        if (result.Status != "confirmed") throw new IOException("delete_" + result.Status);
    }

    private string History(string slot) => Path.Combine(SavesDir, ".history", slot);

    // The first Move consumes the reserved file. Only publication can leave
    // the history directory empty, distinguishing a lost head from a new slot.
    private static string FirstName(string digest) => "first-" + digest + ".pending";

    private string ReserveFirst(string temp, JsonSaveSnapshot next)
    {
        string folder = History(next.Slot);
        if (HasHistory(next.Slot, withdrawUnpublished: true)) throw new IOException("slot_reserved");
        EnsureDirectory(Path.GetDirectoryName(folder));
        string stage = Path.Combine(SavesDir, ".first-" + NewSaveId());
        string name = FirstName(next.Digest);
        EnsureDirectory(stage);
        try
        {
            File.Move(temp, Path.Combine(stage, name));
            Directory.Move(stage, folder);
        }
        catch { RemoveStage(stage, name); throw; }
        return Path.Combine(folder, name);
    }

    private static void RemoveStage(string stage, string name)
    {
        try { File.Delete(Path.Combine(stage, name)); Directory.Delete(stage); }
        catch (Exception e) { LogManager.Log("[JsonSaveStore] staging retained: " + e.GetType().Name); }
    }

    private string UnpublishedFirst(string slot, string folder)
    {
        string file;
        using (var entries = Directory.EnumerateFileSystemEntries(folder).GetEnumerator())
        {
            if (!entries.MoveNext()) return null;
            file = entries.Current;
            if (!Path.GetFileName(file).StartsWith("first-", StringComparison.Ordinal) || entries.MoveNext()) return null;
        }
        CheckSlot(slot);
        if (!Exists(file)) return null;
        var next = Decode(ReadBytes(file), slot);
        if (next.Rev != 1 || next.BaseDigest != "" || next.Previous != "") return null;
        if (Exists(Path.Combine(SavesDir, slot + ".json"))) return null;
        string name = FirstName(next.Digest);
        if (Path.GetFileName(file) != name || !(LegacySourceMatches?.Invoke(slot, next.LegacyStamp, false)
            ?? next.LegacyStamp.Length == 0)) return null;
        return name;
    }

    internal bool HasHistory(string slot, bool withdrawUnpublished = false)
    {
        lock (gate)
        {
            CheckOpen();
            ValidateSlot(slot);
            if (!Allowed(slot)) throw new InvalidOperationException("trial_slot_only");
            string folder = History(slot);
            if (!Exists(Path.GetDirectoryName(folder), true) || !Exists(folder, true)) return false;
            string name;
            try { name = UnpublishedFirst(slot, folder); }
            catch (Exception) { return true; }
            if (name == null) return true;
            // Remove the entire unconsumed reservation in one rename. Deleting
            // the file first would reintroduce an ambiguous empty directory.
            if (withdrawUnpublished)
            {
                string stage = Path.Combine(SavesDir, ".first-" + NewSaveId());
                Directory.Move(folder, stage);
                RemoveStage(stage, name);
            }
            return false;
        }
    }
    private string BackupPath(JsonSaveSnapshot prior, long rev) =>
        Path.Combine(History(prior.Slot), prior.SaveId + "." + rev.ToString(CultureInfo.InvariantCulture) + ".json");

    private static bool Exists(string path, bool directory = false)
    {
        try
        {
            var attributes = File.GetAttributes(path);
            if ((attributes & FileAttributes.ReparsePoint) != 0
                    || ((attributes & FileAttributes.Directory) != 0) != directory)
                throw new InvalidDataException("unsafe_path");
            return true;
        }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
    }

    private static void EnsureDirectory(string path)
    {
        for (string folder = path; folder != null; folder = Path.GetDirectoryName(folder))
            Exists(folder, true);
        Directory.CreateDirectory(path);
    }

    internal string TrialSlot { get; set; }
    internal bool Allowed(string slot) => TrialSlot == null
        ? slot != null && !slot.StartsWith("cf7_agent_r4_", StringComparison.OrdinalIgnoreCase)
        : slot == TrialSlot;

    internal static void ValidateSlot(string slot)
    {
        if (!SaveSlotKey.IsValidExisting(slot))
            throw new InvalidDataException("invalid_slot");
        string name = slot.ToUpperInvariant();
        if (name is "CON" or "PRN" or "AUX" or "NUL"
            || name.Length == 4 && name[3] is >= '0' and <= '9' && name[..3] is "COM" or "LPT")
            throw new InvalidDataException("reserved_slot");
    }

    private void CheckSlot(string slot)
    {
        ValidateSlot(slot);
        if (!Allowed(slot)) throw new InvalidOperationException("trial_slot_only");
        if (!Exists(SavesDir, true) || Exists(Path.Combine(SavesDir, slot + ".tombstone")))
            throw new InvalidDataException("unavailable_slot");
    }

    private JsonSaveSnapshot Current(string slot, out byte[] bytes)
    {
        CheckSlot(slot);
        string file = Path.Combine(SavesDir, slot + ".json");
        bytes = null;
        if (Exists(file))
        {
            var current = Decode(bytes = ReadBytes(file), slot);
            if (HasHistory(slot))
                foreach (string path in Directory.EnumerateFileSystemEntries(History(slot), "*.json"))
                {
                    var name = Path.GetFileNameWithoutExtension(path);
                    if (!name.StartsWith(current.SaveId + ".", StringComparison.Ordinal))
                    {
                        // A replacement carries its predecessor through every
                        // revision. A foreign first head cannot explain this history.
                        if (current.Previous.Length == 0) throw new InvalidDataException("history_identity_mismatch");
                        continue;
                    }
                    if (!long.TryParse(name.AsSpan(current.SaveId.Length + 1), NumberStyles.None,
                            CultureInfo.InvariantCulture, out long rev) || rev >= current.Rev)
                        throw new InvalidDataException("history_ahead_of_primary");
                }
            return current;
        }
        if (HasHistory(slot)) throw new InvalidDataException("primary_missing");
        return null;
    }

    private static byte[] ReadBytes(string file)
    {
        using var stream = File.OpenRead(file);
        if (stream.Length is 0 or > MaxBytes) throw new InvalidDataException("invalid_size");
        var bytes = new byte[(int)stream.Length];
        stream.ReadExactly(bytes);
        return bytes;
    }

    private static void ValidateIdentity(JsonSaveRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        ValidateSlot(request.Slot);
        if (!Guid.TryParseExact(request.SaveId, "N", out var id) || id.ToString("N") != request.SaveId || id == Guid.Empty
            || request.BaseRev is < 0 or >= MaxSafe || request.Attempt is <= 0 or > MaxSafe
            || string.IsNullOrWhiteSpace(request.CommitId) || string.IsNullOrWhiteSpace(request.Kind)
            || string.IsNullOrWhiteSpace(request.OperationId) || request.Patch == null || request.Data == null)
            throw new InvalidDataException("invalid_request");
        if (request.Kind == "delete")
        {
            if (request.Patch != "" || request.Data != DeletedData
                || request.Slot.StartsWith("bookrun_", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("invalid_deletion");
        }
    }

    private static void Validate(JsonSaveRequest request, string legacyStamp, bool embedded = false)
    {
        ValidateIdentity(request);
        if (request.Kind == "delete")
        {
            if (request.BaseRev == 0 && string.IsNullOrEmpty(legacyStamp))
                throw new InvalidDataException("invalid_deletion");
            return;
        }
        if (request.Data.Length is < 2 or > MaxBytes || request.Data[0] != '{' || request.Data[^1] != '}')
            throw new InvalidDataException("invalid_request");
        if (request.Patch.Length > 0) JsonDocument.Parse(request.Patch, Strict).Dispose();
        // Decode already checked the whole flat document, including the payload.
        if (!embedded) JsonDocument.Parse(request.Data, Strict).Dispose();
        var data = JsonSaveSnapshot.ParseBusinessData(request.Data);
        if (!SettingsRecoveryGate.SupportsReceipt(data))
            throw new InvalidDataException(SettingsRecoveryGate.UnsupportedReceipt);
        if (!SaveMigrator.ValidateResolvedSnapshot(data, allowLegacyEmptyWastelandSkills: embedded))
            throw new InvalidDataException("invalid_character");
    }

    // Keep gameplay bytes intact, including key order, escapes, date strings
    // and numeric spelling. Metadata is serialized only by the Host.
    private static JsonSaveSnapshot Encode(JsonSaveRequest request, out byte[] bytes, string legacyStamp, string previous,
        string baseDigest)
    {
        var header = request.Binding();
        header["v"] = 1;
        header["rev"] = request.BaseRev + 1;
        header["patch"] = request.Patch;
        if (legacyStamp.Length != 0) header["legacyStamp"] = legacyStamp;
        if (previous.Length != 0) header["previous"] = previous;
        if (baseDigest.Length != 0) header["baseDigest"] = baseDigest;
        string digest = Convert.ToHexString(SHA256.HashData(Utf8.GetBytes(header.ToString(Formatting.None) + request.Data)));
        header["digest"] = digest;
        bytes = Utf8.GetBytes(Prefix + header.ToString(Formatting.None) + "," + request.Data[1..]);
        if (bytes.Length > MaxBytes) throw new InvalidDataException("oversize");
        return new JsonSaveSnapshot(request, request.BaseRev + 1, digest, legacyStamp, previous, baseDigest);
    }

    private static JsonSaveSnapshot Decode(byte[] bytes, string slot)
    {
        string text = Utf8.GetString(bytes);
        using var document = JsonDocument.Parse(text, Strict);
        if (!document.RootElement.TryGetProperty("_store", out var header))
            throw new InvalidDataException("invalid_header");
        string prefix = Prefix + header.GetRawText() + ",";
        if (!text.StartsWith(prefix, StringComparison.Ordinal)) throw new InvalidDataException("invalid_header");
        string Str(string field) => header.GetProperty(field).GetString();
        long Num(string field) => header.GetProperty(field).GetInt64();
        var request = new JsonSaveRequest(Str("slot"), Str("saveId"), Num("baseRev"), Str("commitId"),
            Str("kind"), Str("operationId"), Num("attempt"), Str("patch"), "{" + text[prefix.Length..]);
        string legacyStamp = header.TryGetProperty("legacyStamp", out var legacy) ? legacy.GetString() : "";
        Validate(request, legacyStamp, embedded: true);
        var snapshot = Encode(request, out byte[] expected, legacyStamp,
            header.TryGetProperty("previous", out var previous) ? previous.GetString() : "",
            header.TryGetProperty("baseDigest", out var baseline) ? baseline.GetString() : "");
        if (request.Slot != slot || !bytes.AsSpan().SequenceEqual(expected))
            throw new InvalidDataException("invalid_proof");
        return snapshot;
    }
}
