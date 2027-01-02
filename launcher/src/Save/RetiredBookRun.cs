using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using CF7Launcher.Guardian;
using CF7Launcher.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save;

internal readonly record struct VerifiedBookTombstone(
    string Kind,
    string RunId,
    string OriginSlot,
    string BookId,
    string RouteId,
    string Outcome);

internal sealed partial class JsonSaveStore
{
    private const int MaxSignedTombstoneBytes = 16 * 1024;
    private static readonly Regex ParentKeyPattern = new(@"\A[0-9a-f]{32}\.[1-9][0-9]{0,15}\.[A-F0-9]{64}\z", RegexOptions.Compiled);

    private static void RequireRun(bool valid)
    {
        if (!valid) throw new InvalidDataException("book_retirement_conflict");
    }

    private static bool IsHex64Upper(string value) =>
        value is { Length: 64 } && value.All(char.IsAsciiHexDigitUpper);

    private static bool IsValidTerminalOutcome(string outcome) =>
        outcome != null && outcome != "active" && Array.IndexOf(SaveSnapshotContract.BookRunOutcomes, outcome) >= 0;

    /// <summary>
    /// Parse and cryptographically verify a signed retiredBookRun or quarantinedBookRun tombstone.
    /// Sets <paramref name="hasSignedMarker"/> to true whenever the file claims to be a signed
    /// book tombstone (including corrupted/tampered/renamed ones) so callers always fail closed.
    /// </summary>
    internal static bool TryParseSignedTombstone(string tombstonePath, out VerifiedBookTombstone info,
        out bool hasSignedMarker)
    {
        info = default;
        hasSignedMarker = false;
        if (string.IsNullOrEmpty(tombstonePath) || !Exists(tombstonePath)) return false;

        long length = new FileInfo(tombstonePath).Length;
        if (length is <= 0 or > MaxSignedTombstoneBytes) return false;

        byte[] bytes = ReadBytes(tombstonePath);
        string raw;
        try { raw = Utf8.GetString(bytes); }
        catch (Exception) { return false; }

        if (raw.Contains("\"retiredBookRun\"", StringComparison.Ordinal)
            || raw.Contains("\"quarantinedBookRun\"", StringComparison.Ordinal))
            hasSignedMarker = true;

        JObject obj;
        try { obj = JsonSaveSnapshot.ParseBusinessData(raw); }
        catch (Exception) { return false; }

        bool isRetired = obj.Property("retiredBookRun") != null;
        bool isQuarantined = obj.Property("quarantinedBookRun") != null;
        if (!isRetired && !isQuarantined) return false;
        hasSignedMarker = true;
        if (isRetired && isQuarantined) return false;

        string kind = isRetired ? "retiredBookRun" : "quarantinedBookRun";
        if (!SettingsCanonical.Integer(obj[kind], 1, 1, true, out _)) return false;

        string checksum = obj["checksum"]?.Type == JTokenType.String ? (string)obj["checksum"] : null;
        if (!IsHex64Upper(checksum)) return false;

        obj.Remove("checksum");
        string expectedChecksum = Convert.ToHexString(SHA256.HashData(Utf8.GetBytes(obj.ToString(Formatting.None))));
        if (!string.Equals(checksum, expectedChecksum, StringComparison.Ordinal)) return false;

        string runId = obj["runId"]?.Type == JTokenType.String ? (string)obj["runId"] : null;
        string originSlot = obj["originSlot"]?.Type == JTokenType.String ? (string)obj["originSlot"] : null;
        string bookId = obj["bookId"]?.Type == JTokenType.String ? (string)obj["bookId"] : null;
        string routeId = obj["routeId"]?.Type == JTokenType.String ? (string)obj["routeId"] : "";
        string outcome = obj["outcome"]?.Type == JTokenType.String ? (string)obj["outcome"] : null;

        if (!SaveSlotKey.IsRunSlot(runId)
            || !string.Equals(runId, Path.GetFileNameWithoutExtension(tombstonePath), StringComparison.Ordinal)
            || !BookshelfTask.IsPermanentSlot(originSlot)
            || bookId == null || Array.IndexOf(SaveSnapshotContract.BookIds, bookId) < 0
            || !IsValidTerminalOutcome(outcome))
            return false;

        if (bookId == "cf6-sting" && Array.IndexOf(SaveSnapshotContract.Cf6RouteIds, routeId) < 0)
            return false;

        if (isQuarantined)
        {
            if (outcome != "abandoned") return false;
        }
        else
        {
            string saveId = obj["saveId"]?.Type == JTokenType.String ? (string)obj["saveId"] : null;
            string digest = obj["digest"]?.Type == JTokenType.String ? (string)obj["digest"] : null;
            string parent = obj["parent"]?.Type == JTokenType.String ? (string)obj["parent"] : null;
            if (!Guid.TryParseExact(saveId, "N", out var parsedId) || parsedId == Guid.Empty
                || !string.Equals(parsedId.ToString("N"), saveId, StringComparison.Ordinal)
                || !SettingsCanonical.Integer(obj["rev"], 1, MaxSafe, true, out _)
                || !IsHex64Upper(digest)
                || !ParentKeyPattern.IsMatch(parent ?? ""))
                return false;
        }

        info = new VerifiedBookTombstone(kind, runId, originSlot, bookId, routeId, outcome);
        return true;
    }

    /// <summary>
    /// Verify that a tombstone at <paramref name="tombstonePath"/> authorizes the given
    /// <paramref name="settledReceipt"/> for <paramref name="expectedOriginSlot"/>.
    /// Signed tombstones (retiredBookRun / quarantinedBookRun) are always verified
    /// cryptographically and matched on originSlot, runId, bookId, routeId, and outcome.
    /// Unsigned tombstones are rejected unless <paramref name="allowUnsignedLegacy"/> is true
    /// (reserved exclusively for pre-slots-v1 legacy directories).
    /// </summary>
    internal static bool VerifyTombstoneMatches(string tombstonePath, string expectedOriginSlot,
        JObject settledReceipt, bool allowUnsignedLegacy = false)
    {
        if (string.IsNullOrEmpty(tombstonePath) || !BookshelfTask.IsPermanentSlot(expectedOriginSlot)
            || settledReceipt == null) return false;

        string runId = settledReceipt["runId"]?.Type == JTokenType.String ? (string)settledReceipt["runId"] : null;
        string bookId = settledReceipt["bookId"]?.Type == JTokenType.String ? (string)settledReceipt["bookId"] : null;
        string routeId = settledReceipt["routeId"]?.Type == JTokenType.String ? (string)settledReceipt["routeId"] : "";
        string outcome = settledReceipt["outcome"]?.Type == JTokenType.String ? (string)settledReceipt["outcome"] : null;

        if (!SaveSlotKey.IsRunSlot(runId)
            || !string.Equals(runId, Path.GetFileNameWithoutExtension(tombstonePath), StringComparison.Ordinal)
            || bookId == null || Array.IndexOf(SaveSnapshotContract.BookIds, bookId) < 0
            || !IsValidTerminalOutcome(outcome))
            return false;

        if (bookId == "cf6-sting" && Array.IndexOf(SaveSnapshotContract.Cf6RouteIds, routeId) < 0)
            return false;

        if (TryParseSignedTombstone(tombstonePath, out var info, out bool hasSignedMarker))
        {
            return string.Equals(info.RunId, runId, StringComparison.Ordinal)
                && string.Equals(info.OriginSlot, expectedOriginSlot, StringComparison.Ordinal)
                && string.Equals(info.BookId, bookId, StringComparison.Ordinal)
                && string.Equals(info.Outcome, outcome, StringComparison.Ordinal)
                && (bookId != "cf6-sting" || string.Equals(info.RouteId, routeId, StringComparison.Ordinal));
        }

        if (hasSignedMarker) return false;
        return allowUnsignedLegacy && Exists(tombstonePath);
    }

    // The terminal result and the exact parent and child heads are the whole
    // receipt. The parent is free to advance its lastRun after this publication.
    private byte[] RetirementProof(JsonSaveSnapshot child, string origin, string parent, string outcome)
    {
        RequireRun(BookshelfTask.IsPermanentSlot(origin) && Allowed(origin) && Allowed(child.Slot)
            && SaveSlotKey.IsRunSlot(child.Slot) && child.Previous.Length == 0
            && Regex.IsMatch(parent ?? "", @"\A[0-9a-f]{32}\.[1-9][0-9]{0,15}\.[A-F0-9]{64}\z")
            && outcome is "victory" or "defeat" or "failure" or "retreat" or "abandoned");
        var data = child.BusinessData();
        var run = data["ext"]?["bookRun"] as JObject;
        string book = (string)run?["bookId"];
        RequireRun(book is "cf6-sting" or "repair-campus" or "lee-trial" or "cowboy-test" or "wasteland-recruit");
        var proof = new JObject
        {
            ["retiredBookRun"] = 1, ["runId"] = child.Slot, ["saveId"] = child.SaveId,
            ["rev"] = child.Rev, ["digest"] = child.Digest, ["originSlot"] = origin, ["parent"] = parent,
            ["bookId"] = book, ["outcome"] = outcome
        };
        if (book == "cf6-sting") proof["routeId"] = run["routeId"];
        JsonRole.VerifySettlement(origin, proof, data);
        proof["checksum"] = Convert.ToHexString(SHA256.HashData(Utf8.GetBytes(proof.ToString(Formatting.None))));
        return Utf8.GetBytes(proof.ToString(Formatting.None));
    }

    internal bool RetireBookRun(JsonSaveSnapshot parent, JObject receipt, Func<bool> authorized)
    {
        lock (gate)
        {
            CheckOpen();
            if (TrialSlot != null || parent == null || !BookshelfTask.IsPermanentSlot(parent.Slot)) return false;
            RequireCurrent(parent);
            var data = parent.BusinessData();
            _ = JsonRole.Enrollments(parent.Slot, data).ToArray();
            var settled = JsonRole.Settled(data).Single(item => JsonSaveSnapshot.SameValue(item, receipt));
            string slot = (string)settled["runId"];
            string key = (string)settled["bookId"] == "wasteland-recruit" ? "wastelandRecruit" : "bookshelf";
            RequireRun(SaveSlotKey.IsRunSlot(slot) && Allowed(slot) && (string)data["ext"]?[key]?["lastRun"] == slot);
            string marker = Path.Combine(SavesDir, slot + ".tombstone");
            if (Exists(marker)) return false;

            var child = Read(slot);
            RequireRun(LegacySourceMatches != null || child.LegacyStamp == "" && parent.LegacyStamp == "");
            JsonRole.VerifySettlement(parent.Slot, settled, child.BusinessData());
            byte[] proof = RetirementProof(child, parent.Slot, PreviousKey(parent), (string)settled["outcome"]);
            void BeforePublish()
            {
                RequireRun(authorized?.Invoke() == true);
                RequireCurrent(parent);
                RequireCurrent(child);
            }
            if (!DurableFileWriter.TryCreateNewBytes(marker, proof, BeforePublish)) return false;
            TryFinishRetirement(slot);
            return true;
        }
    }

    // The remaining child file is the retry list. Old full-snapshot tombstones
    // and tombstones without a remaining head never initiate any cleanup.
    internal void ResumeRetiredBookRuns()
    {
        lock (gate)
        {
            if (stopping || TrialSlot != null) return;
            try
            {
                if (!Exists(SavesDir, true)) return;
                foreach (string path in Directory.EnumerateFiles(SavesDir, "bookrun_*.json"))
                {
                    string slot = Path.GetFileNameWithoutExtension(path);
                    if (SaveSlotKey.IsRunSlot(slot) && Allowed(slot)) TryFinishRetirement(slot);
                }
            }
            catch (Exception e) { LogManager.Log("[Archive] retirement scan deferred: " + e.GetType().Name); }
        }
    }

    private void TryFinishRetirement(string slot)
    {
        try
        {
            string marker = Path.Combine(SavesDir, slot + ".tombstone");
            string path = Path.Combine(SavesDir, slot + ".json");
            if (!Exists(marker) || new FileInfo(marker).Length > 1024 || !Exists(path)) return;
            byte[] bytes = ReadBytes(marker);
            var proof = JsonSaveSnapshot.ParseBusinessData(Utf8.GetString(bytes));
            var child = Decode(ReadBytes(path), slot);
            RequireRun(bytes.AsSpan().SequenceEqual(RetirementProof(child, (string)proof["originSlot"],
                (string)proof["parent"], (string)proof["outcome"])));

            Cf6CheckpointStore.Retire(SavesDir, (JObject)child.BusinessData()["ext"]["bookRun"]);
            RemoveRunHistory(child);
            RequireRun(Exists(marker) && ReadBytes(marker).AsSpan().SequenceEqual(bytes)
                && Exists(path) && Decode(ReadBytes(path), slot) == child);
            File.Delete(path);
        }
        catch (Exception e) { LogManager.Log("[Archive] retired run retained: " + e.GetType().Name); }
    }

    private void RemoveRunHistory(JsonSaveSnapshot child)
    {
        string directory = History(child.Slot);
        if (!Exists(Path.GetDirectoryName(directory), true) || !Exists(directory, true)) return;

        // Walk the digest chain backwards, then remove from oldest to newest.
        // A restart after any delete can still prove every remaining version.
        var files = new List<(string Path, string Digest)>();
        var head = child;
        while (true)
        {
            string prepared = BackupPath(child, head.Rev) + ".prepared";
            if (Exists(prepared)) files.Add((prepared, head.Digest));
            if (head.Rev == 1) break;
            string path = BackupPath(child, head.Rev - 1);
            if (!Exists(path))
            {
                if (!Exists(path + ".prepared")) break;
                path += ".prepared";
            }
            var prior = Decode(ReadBytes(path), child.Slot);
            RequireRun(head.Follows(prior) && prior.LegacyStamp == child.LegacyStamp && prior.Previous == child.Previous);
            if (!path.EndsWith(".prepared", StringComparison.Ordinal)) files.Add((path, prior.Digest));
            head = prior;
        }
        RequireRun(Directory.EnumerateFileSystemEntries(directory).Count() == files.Count);
        for (int i = files.Count - 1; i >= 0; i--)
        {
            var (path, digest) = files[i];
            RequireRun(Exists(path) && Decode(ReadBytes(path), child.Slot).Digest == digest);
            File.Delete(path);
        }
        Directory.Delete(directory);
    }
}
