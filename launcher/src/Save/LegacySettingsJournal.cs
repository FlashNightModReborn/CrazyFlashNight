using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save
{
    // The legacy writer kept writer.lock open for its lifetime. Hold that
    // existing file exclusively while checking its index and the selected slot.
    internal static class LegacySettingsJournal
    {
        private static FileStream Lease(string directory)
        {
            string owner = Path.Combine(directory, "writer.lock");
            if (!LegacySaveImporter.CheckBackupPath(owner)) throw new InvalidDataException("legacy_journal_incomplete");
            return File.Open(owner, FileMode.Open, FileAccess.Read, FileShare.None);
        }

        private static HashSet<string> ReadIndex(string directory)
        {
            string index = Path.Combine(directory, "contexts.json");
            if (!LegacySaveImporter.CheckBackupPath(index)) throw new InvalidDataException("legacy_journal_incomplete");
            using var manifest = File.OpenRead(index);
            var value = ReadBounded(manifest, 64 * 1024);
            if (!SettingsCanonical.Integer(value["schema"], 1, 1, false, out _)
                || value.Count != 2 || value["contexts"] is not JArray entries)
                throw new InvalidDataException("legacy_journal_index");
            var contexts = new HashSet<string>(StringComparer.Ordinal);
            foreach (var entry in entries)
                if (entry.Type != JTokenType.String || !SettingsCanonical.IsOpaque((string)entry)
                    || !contexts.Add((string)entry)) throw new InvalidDataException("legacy_journal_context");

            return contexts;
        }

        // A list can skip contexts absent from BOTH sources. Missing or extra
        // records still go through Check. Admission always opens its own lease.
        internal static void IndexForList(string directory, HashSet<string> records)
        {
            if (!LegacySaveImporter.CheckBackupPath(directory)) return;
            using var lease = Lease(directory);
            foreach (string id in ReadIndex(directory)) records.Add(SettingsCanonical.Digest(id) + ".json");
            foreach (string path in Directory.EnumerateFileSystemEntries(directory, "*.json"))
                records.Add(Path.GetFileName(path));
        }

        // Installation-level probe (Codex N2): detects missing writer.lock, active legacy lock,
        // or corrupt contexts.json ONCE so listing can surface a single global settingsJournalError
        // instead of painting every healthy save slot red.
        internal static bool ProbeGlobal(string directory, out string error)
        {
            error = null;
            try
            {
                if (!LegacySaveImporter.CheckBackupPath(directory)) return true;
                using var lease = Lease(directory);
                _ = ReadIndex(directory);
                return true;
            }
            catch (IOException)
            {
                error = "legacy_journal_locked";
                return false;
            }
            catch (Exception ex)
            {
                error = SaveFailureClassifier.ExtractSafeCode(ex);
                return false;
            }
        }

        internal static void Check(string directory, SettingsSaveContext key)
        {
            if (!LegacySaveImporter.CheckBackupPath(directory)) return;
            using var lease = Lease(directory);
            bool registered = ReadIndex(directory).Contains(key.ContextId);
            string path = Path.Combine(directory, SettingsCanonical.Digest(key.ContextId) + ".json");
            if (registered != LegacySaveImporter.CheckBackupPath(path))
                throw new InvalidDataException("legacy_journal_inconsistent");
            if (!registered) return;
            using var source = File.OpenRead(path);
            var record = ReadBounded(source, 4096);
            Validate(record, key.ContextId);
            if ((string)record["slot"] != key.Slot || (string)record["originNamespaceDigest"] != key.OriginNamespaceDigest
                || (string)record["rootOperationState"] is not ("Confirmed" or "NotApplied" or "NotSent"))
                throw new InvalidDataException("legacy_settings_pending");
        }

        private static JObject ReadBounded(FileStream stream, int limit)
        {
            if (stream.Length > limit) throw new InvalidDataException("legacy_journal_oversize");
            var bytes = new byte[checked((int)stream.Length)];
            stream.ReadExactly(bytes);
            using var strict = System.Text.Json.JsonDocument.Parse(bytes,
                new System.Text.Json.JsonDocumentOptions { AllowDuplicateProperties = false, MaxDepth = 12 });
            return JsonSaveSnapshot.ParseBusinessData(new UTF8Encoding(false, true).GetString(bytes));
        }

        private static readonly string[] Fields={"schema","recordId","contextId","saveOwnerId","originNamespaceDigest","slot",
            "sourceAuthorityEpoch","operationToken","baseStateToken","baseRevision","targetStateToken","targetRevision","settingsDigest",
            "originMutationRequestDigest","digestSchema","rootOperationState","currentAttempt","sequence","createdUtc","lastObservation","confirmation"};
        private static void Validate(JObject value,string context)
        {
            if(value==null || value.Count!=Fields.Length || Fields.Any(f=>value[f]==null) || (string)value["contextId"]!=context
                || !SettingsCanonical.Integer(value["schema"],1,1,false,out _) || !SettingsCanonical.Integer(value["digestSchema"],1,1,false,out _)
                || !SettingsCanonical.Integer(value["sequence"],1,SettingsCanonical.MaxSafeInteger,false,out _)
                || !SettingsCanonical.Integer(value["baseRevision"],0,SettingsCanonical.MaxSafeInteger,false,out _))throw new InvalidDataException("Settings journal record shape invalid");
            foreach(var field in new[] {"recordId","contextId","saveOwnerId","sourceAuthorityEpoch","operationToken","baseStateToken","targetStateToken"})
                if(value[field].Type!=JTokenType.String || !SettingsCanonical.IsOpaque((string)value[field]))throw new InvalidDataException("Settings journal identity invalid");
            foreach(var field in new[] {"originNamespaceDigest","settingsDigest","originMutationRequestDigest"})
                if(value[field].Type!=JTokenType.String || !SettingsCanonical.IsDigest((string)value[field]))throw new InvalidDataException("Settings journal digest invalid");
            if(value["slot"].Type!=JTokenType.String || !SaveSlotKey.IsValidExisting((string)value["slot"])
                || ((string)value["slot"]).Any(char.IsControl))throw new InvalidDataException("Settings journal slot invalid");
            string mutation=SettingsCanonical.MutationDigest(context,(string)value["saveOwnerId"],(string)value["sourceAuthorityEpoch"],
                (string)value["operationToken"],(string)value["baseStateToken"],(long)value["baseRevision"],(string)value["settingsDigest"]);
            if(mutation!=(string)value["originMutationRequestDigest"])throw new InvalidDataException("Settings journal intent digest mismatch");
            if(value["targetRevision"].Type!=JTokenType.Null && !SettingsCanonical.Integer(value["targetRevision"],0,SettingsCanonical.MaxSafeInteger,false,out _))
                throw new InvalidDataException("Settings journal target revision invalid");
            if(!new[] {"Prepared","Unknown","AppliedUnconfirmed","Confirmed","NotApplied","NotSent"}.Contains((string)value["rootOperationState"]))
                throw new InvalidDataException("Settings journal root state invalid");
            if(value["createdUtc"].Type!=JTokenType.String || !DateTimeOffset.TryParse((string)value["createdUtc"],out _))throw new InvalidDataException("Settings journal creation timestamp invalid");
            if(value["lastObservation"].Type is not (JTokenType.Null or JTokenType.Object))throw new InvalidDataException("Settings journal observation invalid");
            if(!new[] {"none","flush_true","cold_read_exact"}.Contains((string)value["confirmation"]))throw new InvalidDataException("Settings journal confirmation invalid");
            if(value["currentAttempt"] is not JObject attempt || attempt.Count!=7
                || !new[] {"saveAttemptId","command","dispatchAuthorityEpoch","expectedStateToken","expectedRevision","dispatchPhase","attemptOutcome"}.All(f=>attempt[f]!=null)
                || !SettingsCanonical.IsOpaque((string)attempt["saveAttemptId"]) || !SettingsCanonical.IsOpaque((string)attempt["dispatchAuthorityEpoch"])
                || !SettingsCanonical.IsOpaque((string)attempt["expectedStateToken"])
                || !SettingsCanonical.Integer(attempt["expectedRevision"],0,SettingsCanonical.MaxSafeInteger,false,out _)
                || !new[] {"apply","save"}.Contains((string)attempt["command"])
                || !new[] {"Prepared","Dispatching","Returned"}.Contains((string)attempt["dispatchPhase"])
                || !new[] {"none","NotSent","Unknown","ReturnedUnconfirmed","Confirmed"}.Contains((string)attempt["attemptOutcome"]))
                throw new InvalidDataException("Settings journal attempt invalid");
            foreach(var field in new[] {"saveAttemptId","command","dispatchAuthorityEpoch","expectedStateToken","dispatchPhase","attemptOutcome"})
                if(attempt[field].Type!=JTokenType.String)throw new InvalidDataException("Settings journal attempt field type invalid");
            if((string)value["rootOperationState"]=="Confirmed" && (value["targetRevision"].Type==JTokenType.Null || (string)value["confirmation"]=="none"))
                throw new InvalidDataException("Settings journal confirmed target incomplete");
        }
    }
}
