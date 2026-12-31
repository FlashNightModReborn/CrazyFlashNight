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

internal sealed partial class JsonSaveStore
{
    private static void RequireRun(bool valid)
    {
        if (!valid) throw new InvalidDataException("book_retirement_conflict");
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
