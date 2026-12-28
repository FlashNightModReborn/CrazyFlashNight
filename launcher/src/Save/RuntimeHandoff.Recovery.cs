using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using CF7Launcher.Guardian;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save
{
    internal sealed partial class RuntimeHandoff
    {
        // These objects never cross the WebView boundary. A version is re-read and
        // reclassified under the slot lease after the player has made a choice.
        internal sealed record VersionChoice(string Source, JObject Data, bool History)
        {
            internal string Digest => SettingsCanonical.Digest(Data.ToString(Formatting.None));
        }

        internal sealed class Recovery
        {
            internal string Slot, ReceiptHash, Reason;
            internal long Generation;
            internal JObject Images, Automatic;
            internal readonly List<VersionChoice> Choices = new();
        }

        string PeerJournalDirectory() => !es ? Path.Combine(profile, "SettingsWriteJournal") : Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CF7FlashNight", "SettingsWriteJournal",
            SettingsCanonical.Digest(Path.GetFullPath(ctx.ProjectRoot).ToUpperInvariant()));

        FileStream AcquireSlot(string directory)
        {
            foreach (string dir in new[] { Saves(false), Path.Combine(ctx.ProjectRoot, "tmp"),
                Path.Combine(ctx.ProjectRoot, "tmp", "swf2es-dev"), profile, Saves(true), store, directory })
                Exists(dir);
            string path = Path.Combine(directory, "writer.lock");
            Exists(path);
            Directory.CreateDirectory(directory);
            return File.Open(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        }

        // Never enumerate arbitrary directories as playable roles. Empty clean
        // cancellations have no durable character and need no recovery entry.
        internal bool HasRecoverySlot(string slot)
        {
            if (!Eligible(slot)) return false;
            string dir = Path.Combine(store, slot);
            return File.Exists(Path.Combine(dir, "state.json")) ||
                Directory.Exists(Path.Combine(dir, "originals")) ||
                Enumerable.Range(0, HistoryCount).Any(i => File.Exists(Path.Combine(dir, "history", i + ".json")));
        }

        internal bool NeedsRecovery(string slot) => trialSlot == null && Eligible(slot)
            && !Tomb(Saves(false), slot) && !Tomb(Saves(true), slot)
            && (HasRecoverySlot(slot) || HasPeerSlot(slot) || File.Exists(Json(es, slot)));

        internal IEnumerable<string> RecoverySlots()
        {
            if (!Directory.Exists(store)) yield break;
            foreach (string dir in Directory.EnumerateDirectories(store))
            {
                string slot = Path.GetFileName(dir);
                if (HasRecoverySlot(slot) && NeedsRecovery(slot)) yield return slot;
            }
        }

        void RetireEmptyCreation(Session s, JObject now)
        {
            if (!Exists(s.Receipt) || Present(now, false) || Present(now, true)) return;
            var prior = Read(s.Receipt);
            if ((int?)prior["schema"] != 1 || (string)prior["slot"] != s.Slot || (string)prior["phase"] != "create"
                || (string)prior["owner"] != Backend || !JToken.DeepEquals(now, prior["images"])) return;
            CheckAdmission(s.Slot);
            Require(JToken.DeepEquals(now, Images(s.Slot)), "changed_during_cancel");
            File.Move(s.Receipt, Path.Combine(s.Directory, "cancelled-" + Guid.NewGuid().ToString("N") + ".json"));
        }

        // Replay neither a settings operation nor a role-bound reward/book settlement.
        static bool Pending(JObject data)
        {
            var ext = data["ext"] as JObject;
            return (ext?["stageSettlement"] as JObject)?["pending"] is JObject
                || (ext?["bookshelf"] as JObject)?["active"] is JObject
                || ext?["stageAdmissionPending"] is JObject { Count: > 0 }
                || ext?["bookRun"] is JObject || (ext?["wastelandRecruit"] as JObject)?["active"] is JObject;
        }

        static bool Time(string value, out DateTime time) => DateTime.TryParseExact(value, "yyyy-MM-dd HH:mm:ss",
            CultureInfo.InvariantCulture, DateTimeStyles.None, out time);

        // Include every unknown field and every non-keyCode element of every key
        // row. The settings receipt does not authenticate the rest of the save.
        internal static bool SettingsOnly(JObject before, JObject after, out string canonical)
        {
            canonical = null;
            if (before["ext"] is not (null or JObject) || (after["ext"] as JObject)?["settingsReceipt"] is not JObject ||
                !SettingsCanonical.TryEncodeRawSave(before, out _) ||
                !SettingsCanonical.TryEncodeRawSave(after, out canonical)) return false;
            JObject prior = (JObject)before.DeepClone();
            prior["ext"] ??= new JObject();
            prior["lastSaved"] = after["lastSaved"].DeepClone();
            prior["ext"]["settingsReceipt"] = after["ext"]["settingsReceipt"].DeepClone();
            prior["others"]["设置"] = after["others"]["设置"].DeepClone();
            for (int i = 0; i < 36; ++i) prior["0"][10][i][2] = after["0"][10][i][2].DeepClone();
            return Equivalent(prior, after);
        }

        bool ConfirmedSettings(bool side, string slot, string digest, string canonical)
        {
            var locator = (side ? esLocator : fpLocator) as SolFileLocator;
            if (locator == null || locator.FindUnambiguousRawSol(slot, ctx.SwfPath) == null) return false;
            if (side == es) return ctx.SettingsRecovery?.ConfirmsSol(slot, digest, canonical) == true;
            string path = PeerJournalDirectory();
            if (!Exists(Path.Combine(path, "contexts.json"))) return false;
            using var journal = new SettingsWriteJournal(path);
            var context = new SettingsSaveContext(ctx.ProjectRoot, ctx.SwfPath, slot);
            var record = journal.Read(context.ContextId);
            if ((string)record?["rootOperationState"] != "Confirmed") return false;
            var raw = parser.Parse(locator.FindUnambiguousRawSol(slot, ctx.SwfPath));
            if (raw.ReturnCode != SolParseResult.RC_OK || raw.Data?["test"] is not JObject data
                || !SettingsCanonical.TryEncodeRawSave(data, out var actual) || actual != canonical) return false;
            if ((string)record["slot"] != slot || (string)record["originNamespaceDigest"] != context.OriginNamespaceDigest)
                return false;
            var observation = new SettingsRawSolObservation {
                Receipt = data["ext"]?["settingsReceipt"] as JObject, Canonical = actual, Digest = SettingsCanonical.Digest(actual)
            };
            return SettingsRawSolReader.MatchesReceipt(observation, record, journal);
        }

        static bool ValidForCopy(JObject data) => data != null && !Pending(data)
            && SaveMigrator.ValidateResolvedSnapshot(data) && SaveCorruptionScanner.Scan(data).Total == 0;

        void Classify(Recovery plan, JObject prior, IDictionary<string,JObject> copies)
        {
            if (prior == null || prior["schema"]?.Type != JTokenType.Integer || (int)prior["schema"] != 1 ||
                (string)prior["slot"] != plan.Slot || (string)prior["owner"] is not ("fp20" or "swf2es")
                || prior["generation"]?.Type != JTokenType.Integer || (long)prior["generation"] is < 1 or >= long.MaxValue
                || prior["images"] is not JObject baseline || baseline.Count != 4) return;
            plan.Generation = (long)prior["generation"];
            bool side = (string)prior["owner"] == "swf2es";
            if ((string)prior["phase"] is not ("begin" or "commit" or "create" or "prepare")
                || (string)prior["sha256"] != (string)baseline[Key(side)]) return;
            foreach (bool sol in new[] { false, true })
                if ((string)baseline[Key(!side, sol)] != (string)plan.Images[Key(!side, sol)]) return;
            if (!copies.TryGetValue(Key(side), out JObject json) || !copies.TryGetValue(Key(side,true), out JObject localSol)) return;
            // A torn first projection may have targeted a different previous owner.
            // In this case never prefer a pair over an independently present peer.
            if ((string)prior["phase"] is "prepare" or "create" && Present(plan.Images, !side)) return;
            if (Equivalent(json, localSol))
            {
                plan.Automatic = localSol;
                plan.Reason = "identical";
                return;
            }
            if (!Time((string)json["lastSaved"], out var jt) || !Time((string)localSol["lastSaved"], out var st)) return;
            var aligned = (JObject)json.DeepClone();
            aligned["lastSaved"] = localSol["lastSaved"].DeepClone();
            if (Equivalent(aligned, localSol))
            {
                plan.Automatic = st >= jt ? localSol : json;
                plan.Reason = "time_only";
            }
            else if (st >= jt && SettingsOnly(json, localSol, out var canonical) &&
                ConfirmedSettings(side, plan.Slot, (string)plan.Images[Key(side,true)], canonical))
            {
                plan.Automatic = localSol;
                plan.Reason = "settings_confirmed";
            }
        }

        // Check all inputs again under one source lease. A pending write, a tombstone,
        // an ambiguous SOL namespace or a live owner is never a recovery candidate.
        Recovery InspectLocked(string slot)
        {
            CheckAdmission(slot);
            foreach (var locator in new[] { fpLocator, esLocator }.OfType<SolFileLocator>())
            {
                var hits = locator.CollectSolCandidates(slot, Path.GetFullPath(ctx.SwfPath));
                string actual = locator.FindSolFile(slot, ctx.SwfPath);
                Require(actual == null ? hits.Count == 0 : hits.Count == 1 &&
                    string.Equals(Path.GetFullPath(hits.Single()), Path.GetFullPath(actual), StringComparison.OrdinalIgnoreCase),
                    "ambiguous_sol");
            }
            string file = Path.Combine(store, slot, "state.json");
            var plan = new Recovery { Slot = slot, Images = Images(slot), ReceiptHash = Stamp(file), Reason = "versions" };
            var copies = new Dictionary<string, JObject>();
            foreach (bool side in new[] { false, true })
            foreach (bool sol in new[] { false, true })
            {
                string key = Key(side, sol);
                if ((string)plan.Images[key] == "-") continue;
                JObject data;
                try
                {
                    var filter = (JObject)plan.Images.DeepClone();
                    if (sol) filter[Key(side)] = "-";
                    data = Snapshot(side, slot, filter, sol, out _);
                    if (!ValidForCopy(data))
                    {
                        if (Pending(data)) throw new InvalidOperationException("linked_role_or_settlement");
                        continue;
                    }
                }
                catch (InvalidOperationException ex) when (ex.Message is "invalid_json" or "invalid_sol" or "trailing_json") { continue; }
                catch (Exception ex) when (ex is JsonException or FormatException or InvalidCastException
                    or System.Text.DecoderFallbackException or ArgumentException or OverflowException) { continue; }
                copies.Add(key, data);
                var label = (side ? "175" : "FP20") + (sol ? " · SOL" : " · JSON");
                int match = plan.Choices.FindIndex(v => Equivalent(v.Data, data));
                if (match < 0) plan.Choices.Add(new VersionChoice(label, data, false));
                else plan.Choices[match] = plan.Choices[match] with { Source = plan.Choices[match].Source + " / " + label };
            }
            if (plan.ReceiptHash != "-")
            {
                try { Classify(plan, Read(file), copies); }
                catch (Exception ex) when (ex is JsonException or FormatException or InvalidCastException
                    or System.Text.DecoderFallbackException or ArgumentException or OverflowException
                    || ex is InvalidOperationException { Message: "trailing_json" }) { plan.Automatic = null; }
            }
            if (plan.Automatic == null)
                plan.Reason = plan.Choices.Count switch { 0 => "history_only", 1 => "one_copy", _ => "versions" };
            foreach (var item in BeforeRecovery(slot))
                if (!plan.Choices.Any(v => Equivalent(v.Data,item)))
                    plan.Choices.Add(new VersionChoice("恢复前原件", item, true));
            foreach (var item in ReadHistory(slot))
                if (ValidForCopy(item) && !plan.Choices.Any(v => Equivalent(v.Data,item)))
                    plan.Choices.Add(new VersionChoice("本机备份", item, true));
            foreach (bool side in new[] { false, true })
            {
                var rebuild = new RebuildBackupStore(Saves(side));
                string path = rebuild.GetBackupPath(slot);
                if (!File.Exists(path)) continue;
                try
                {
                    if (CheckBackupPath(path) && new FileInfo(path).Length <= BackupByteLimit &&
                        rebuild.TryReadLatest(slot, out var backup, out _) && backup["snapshot"] is JObject previous
                        && ValidForCopy(previous) && !plan.Choices.Any(v => Equivalent(v.Data,previous)))
                        plan.Choices.Add(new VersionChoice(side ? "175 · 重建前" : "FP20 · 重建前", previous, true));
                }
                catch (Exception error) { BackupWarning(slot, "rebuild_read", error); }
            }
            Require(plan.ReceiptHash == Stamp(file) && JToken.DeepEquals(plan.Images, Images(slot)), "recovery_changed");
            return plan;
        }

        FileStream AcquireRecovery(string slot)
        {
            Require(!closed && trialSlot == null && Eligible(slot) && !active.ContainsKey(slot), "recovery_unavailable");
            return AcquireSlot(Path.Combine(store, slot));
        }

        internal Recovery InspectRecovery(string slot)
        {
            lock (gate)
            {
                using var lease = AcquireRecovery(slot);
                return InspectLocked(slot);
            }
        }

        // Automatic recovery is a verified full projection onto the chosen backend.
        // Both raw namespaces remain intact. A crash between prepare and commit
        // routes back to version selection instead of publishing a partial target.
        internal string Recover(Recovery shown, int? selection)
        {
            lock (gate)
            {
                string slot = shown.Slot;
                using var lease = AcquireRecovery(slot);
                var fresh = InspectLocked(slot);
                Require(shown.ReceiptHash == fresh.ReceiptHash && JToken.DeepEquals(shown.Images, fresh.Images),
                    "recovery_changed");
                if (selection is int index)
                    Require(index >= 0 && index < fresh.Choices.Count && index < shown.Choices.Count
                        && shown.Choices[index].Source == fresh.Choices[index].Source
                        && shown.Choices[index].Digest == fresh.Choices[index].Digest, "recovery_changed");
                else Require(fresh.Automatic != null && shown.Automatic != null && SamePlan(fresh, shown), "no_automatic_recovery");

                PreserveImages(slot, fresh.Images);
                string dir = Path.Combine(store,slot);
                string receipt = Path.Combine(dir,"state.json");
                CheckAdmission(slot);
                Require(fresh.ReceiptHash == Stamp(receipt) && JToken.DeepEquals(fresh.Images, Images(slot)), "recovery_changed");
                if (selection.HasValue) return Fork(fresh.Choices[selection.Value].Data);

                var session = new Session { Slot = slot, Directory = dir, Receipt = receipt,
                    Generation = checked(fresh.Generation + 1) };
                if (fresh.Generation >= long.MaxValue - 2) throw new InvalidOperationException("generation_exhausted");
                Record(session, "prepare", fresh.Images, fresh.Reason);
                Adopt(session, fresh.Automatic, fresh.Images);
                CheckAdmission(slot);
                Require(JToken.DeepEquals(fresh.Images, Images(slot)) &&
                    Equivalent(fresh.Automatic, Snapshot(es,slot,fresh.Images,false,out _)), "recovery_readback_failed");
                Record(session, "commit", fresh.Images, fresh.Reason);
                RememberSnapshot(slot, fresh.Automatic);
                return slot;
            }
        }

        static bool SamePlan(Recovery a, Recovery b) =>
            a.Reason == b.Reason && Equivalent(a.Automatic,b.Automatic);

        string Fork(JObject snapshot)
        {
            string target = SaveSlotKey.CreateNew();
            Require(!ctx.Archive.SlotExistsSync(target), "slot_exists");
            var editor = new RuntimeHandoff(ctx, es, null, fpLocator, parser);
            var copy = (JObject)snapshot.DeepClone();
            // A receipt from the source slot cannot authorize any write on this new identity.
            (copy["ext"] as JObject)?.Remove("settingsReceipt");
            Require(ctx.Resolver.FromHandoff(target, copy).Kind == DecisionKind.Snapshot,"invalid_recovery_copy");
            try
            {
                editor.Begin(target, creating:true);
                Require(ctx.Archive.TryAdoptShadowSync(target,copy,"-",out _,out var error), error ?? "copy_failed");
                Require(Equivalent(Read(Json(es,target)),copy),"copy_readback_failed");
                Require(editor.Finish(true, editor:true), "copy_unconfirmed");
            }
            finally { editor.Finish(false, editor:true); }
            string label = "恢复副本 · " + DateTime.Now.ToString("MM-dd HH:mm:ss",CultureInfo.InvariantCulture);
            if (!ctx.Archive.SlotCatalog.TrySetDisplayName(target,label,out _,out _))
                LogManager.Log("[RuntimeHandoff] recovered copy has no alias: " + target);
            LogManager.Log($"event=runtime_handoff phase=recovered_copy slot={target} backend={Backend}");
            return target;
        }
    }
}
