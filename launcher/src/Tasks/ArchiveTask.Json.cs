using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks;

public partial class ArchiveTask
{
    private readonly JsonSaveStore _jsonStore;
    private readonly object _jsonGate = new();
    private JsonBinding _jsonBinding;
    private int _lastDisconnected;
    private TaskCompletionSource<bool> _jsonClose;
    internal string TrialSlot { get => _jsonStore.TrialSlot; set => _jsonStore.TrialSlot = value; }
    private bool AllowedSlot(string slot) => _jsonStore.Allowed(slot);
    internal Func<int, bool> JsonGenerationReady;
    internal Func<JsonSaveRequest, bool> JsonWriteAdmission;
    internal Action<JsonSaveResult> JsonSettled;
    internal Func<JsonSaveRequest, bool> MayCreateCharacter;
    internal Action<JsonSaveRequest> CharacterPublished;
    internal Func<string, string, string, string, bool, Action> AuthorizeTransition { get; set; }

    internal bool IsCurrentExitCommit(int generation, string operationId, string commitId, string saveId, long rev)
        => CurrentJsonCommit(generation, operationId, commitId, saveId, rev)?.Request.Kind == "transition";

    internal bool IsCurrentManualCommit(int generation, string slot, string commitId, string saveId, long rev, string digest)
        => CurrentJsonCommit(generation, commitId, commitId, saveId, rev) is { Request.Kind: "manual" } proof
            && proof.Request.Slot == slot && proof.Digest == digest;

    internal JsonSaveResult CurrentJsonCommit(int generation, string operationId, string commitId, string saveId, long rev)
    {
        lock (_jsonGate)
        {
            var b = _jsonBinding;
            return _jsonClose == null && b != null && b.Generation == generation && Live(generation)
                && !b.Unknown && b.SaveId == saveId && b.Rev == rev
                && b.Last is { Status: "confirmed" } proof && proof.Rev == rev && proof.Digest == b.Digest
                && proof.Request.SaveId == saveId && proof.Request.Slot == b.Slot
                && proof.Request.OperationId == operationId && proof.Request.CommitId == commitId ? proof : null;
        }
    }

    private bool CurrentCharacter(JsonBinding b, int generation, string slot) =>
        _jsonClose == null && b != null && b.Parent == null && b.Grant != null && !b.Unknown
        && b.Generation == generation && Live(generation) && b.Slot == slot;

    internal bool IsUnpublishedCreate(int generation, string slot)
    {
        lock (_jsonGate)
            return CurrentCharacter(_jsonBinding, generation, slot) && _jsonBinding.Rev == 0
                && _jsonBinding.PendingCreates == 0;
    }

    internal LegacySaveImporter LegacyImporter
    {
        get;
        set
        {
            field = value;
            _jsonStore.LegacySourceMatches = value == null ? null : value.Matches;
            _jsonStore.LegacyRawExport = value == null ? null : value.ReadRawForExport;
            _jsonStore.LegacyLinkedRunRawInfo = value == null ? null : value.ReadLegacyLinkedRunRawInfo;
        }
    }

    // One active role per VM. Only the Host can enroll a different role or
    // reserve a new identity. The serialized data stays in the store.
    private sealed class JsonBinding
    {
        internal string Slot, SaveId, Digest, Grant, PriorGrant;
        // Keep just the first publication identity across open, never revive a safe-exit receipt.
        internal int Generation, PriorGeneration, PendingCreates;
        internal long Rev;
        internal JsonSaveResult Last;
        internal JsonSaveSnapshot Replacing, Parent;
        internal JsonTransition Transition;
        internal TransferKey Denied;
        internal bool Unknown;

        internal JObject Credentials() => new()
        {
            ["slot"] = Slot, ["saveId"] = SaveId, ["rev"] = Rev, ["grant"] = Grant
        };
    }

    private sealed record JsonTransition(string Kind, string Operation, string OriginalGrant,
        JsonSaveSnapshot Source, JsonSaveSnapshot Parent, string Target, JsonSaveSnapshot Destination,
        bool RolledBack = false);

    private sealed record TransferKey(string Kind, string Origin, string Target, string Operation, string Grant);

    private bool Live(int generation) => generation > _lastDisconnected && (JsonGenerationReady?.Invoke(generation) ?? true);

    private JsonSaveSnapshot InspectRole(string slot, bool fresh, bool cold = false)
    {
        if (!AllowedSlot(slot) || !BookshelfTask.IsPermanentSlot(slot))
            throw new InvalidOperationException("invalid_permanent_slot");
        if (LegacyImporter != null) return LegacyImporter.Admit(_jsonStore, slot, fresh,
            recoverEntry: cold && !fresh ? () => MaintenanceAllowed(slot, publishing: true) : null);
        JsonSaveSnapshot parent;
        _jsonStore.ResolvePendingPublication(slot);
        try { parent = _jsonStore.Read(slot, reconcileHistory: true); }
        catch (FileNotFoundException e) when (fresh && e.Message == "slot_absent") { return null; }
        if (fresh) throw new InvalidOperationException("slot_exists");
        foreach (var active in JsonRole.Enrollments(slot, parent.BusinessData()))
        {
            string child = (string)active["slot"];
            try
            {
                _jsonStore.ResolvePendingPublication(child);
                JsonRole.Verify(active, _jsonStore.Read(child, reconcileHistory: true).BusinessData());
            }
            catch (Exception ex)
            {
                SaveFailureClassifier.AttachBookFailure(ex, slot, child, Text(active, "bookId"), Text(active, "routeId"), isSettledCursor: false);
                throw;
            }
        }
        return parent;
    }

    internal JsonSaveSnapshot InspectJsonSlot(string slot) => RunOnFifo(() => InspectRole(slot, false));

    // Maintenance runs on the archive FIFO. Handshake runs under a connection
    // fence and must never wait for the FIFO. At publication the same lock as
    // BindJsonSlot revokes a pre-read, or refuses the change if the grant won.
    private bool MaintenanceAllowed(string slot, bool publishing = false)
    {
        if (SettingsWriteAdmission?.Invoke(slot) == false) return false;
        lock (_jsonGate)
        {
            var b = _jsonBinding;
            if (_jsonClose != null || b?.Unknown == true || b?.Grant != null && Live(b.Generation)) return false;
            if (publishing && b?.Slot == slot) _jsonBinding = null;
            return true;
        }
    }

    private static bool HasDamagedBookSection(JObject data)
    {
        if (data?["ext"] is not JObject ext) return false;
        foreach (string key in SaveSnapshotContract.BookSections)
        {
            if (ext[key] is JObject section && SaveCorruptionScanner.Scan(section).Total > 0)
                return true;
        }
        return false;
    }

    private static bool HasActiveEnrollmentsForRestore(string slot, JObject data, bool allowCorruptBookSection)
    {
        try
        {
            return JsonRole.Enrollments(slot, data).Any();
        }
        catch (InvalidDataException) when (allowCorruptBookSection && HasDamagedBookSection(data))
        {
            return false;
        }
    }

    private void RequireInactive(JsonSaveSnapshot expected, bool rebuilding = false, bool allowDamagedBookRestore = false)
    {
        if (expected == null || !BookshelfTask.IsPermanentSlot(expected.Slot)
            || !MaintenanceAllowed(expected.Slot))
            throw new InvalidOperationException("role_not_available");
        _jsonStore.ResolvePendingPublication(expected.Slot);
        var currentData = expected.BusinessData();
        bool currentDamaged = allowDamagedBookRestore && SaveCorruptionScanner.Scan(currentData).Total > 0;
        if (_jsonStore.Read(expected.Slot, reconcileHistory: true, includeDeleted: rebuilding) != expected
            || HasActiveEnrollmentsForRestore(expected.Slot, currentData, currentDamaged))
            throw new InvalidOperationException("role_not_available");
    }

    internal void AdmitJsonRebuild(JsonSaveSnapshot expected, int generation = 0) => RunOnFifo(() =>
    {
        RequireInactive(expected, rebuilding: true);
        lock (_jsonGate)
        {
            if (_jsonClose != null || generation < 0 || generation > 0 && !Live(generation))
                throw new InvalidOperationException("stale_generation");
            _jsonBinding = new JsonBinding { Slot = expected.Slot, SaveId = JsonSaveStore.NewSaveId(),
                Generation = generation, Replacing = expected };
        }
    });

    internal void DeleteJsonSlot(JsonSaveSnapshot expected) => RunOnFifo(() =>
    {
        RequireInactive(expected);
        _jsonStore.Delete(expected, () => MaintenanceAllowed(expected.Slot, publishing: true));
    });

    private static bool CanRestore(JsonSaveSnapshot expected, JsonSaveSnapshot backup)
    {
        var data = backup.BusinessData();
        if (SaveCorruptionScanner.Scan(data).Total != 0) return false;
        if (JsonRole.Enrollments(expected.Slot, data).Any()) return false;
        var current = expected.BusinessData();
        bool currentDamaged = SaveCorruptionScanner.Scan(current).Total > 0;
        if (HasActiveEnrollmentsForRestore(expected.Slot, current, currentDamaged))
            return false;
        // ListHistory and Restore both verify the exact immediate predecessor.
        // Replacing the whole character revokes any authority over prior runs;
        // a live U+FFFD-damaged book section may still restore a clean pre-corruption backup.
        if (expected.SaveId != backup.SaveId) return true;
        if (currentDamaged && HasDamagedBookSection(current)) return true;
        return JsonRole.SameBookState(current, data);
    }

    internal JsonSaveSnapshot[] ListJsonHistory(JsonSaveSnapshot expected) =>
        RunOnFifo(() => _jsonStore.ListHistory(expected, includePrevious: true)
            .Where(item => CanRestore(expected, item)).ToArray());

    internal JsonSaveSnapshot RestoreJsonSlot(JsonSaveSnapshot expected, JsonSaveSnapshot backup) => RunOnFifo(() =>
    {
        RequireInactive(expected, allowDamagedBookRestore: true);
        if (!CanRestore(expected, backup))
            throw new InvalidDataException("book_history_changed");
        return _jsonStore.Restore(expected, backup, () => MaintenanceAllowed(expected.Slot, publishing: true));
    });

    internal JsonSaveSnapshot InspectJsonRun(string origin, string runSlot) => RunOnFifo(() =>
    {
        var parent = _jsonStore.Read(origin);
        lock (_jsonGate)
        {
            var b = _jsonBinding;
            if (b == null || b.Unknown || !Matches(b, parent))
                throw new InvalidOperationException("parent_not_admitted");
        }
        var active = JsonRole.Enrollment(origin, parent.BusinessData(), runSlot);
        var run = _jsonStore.Read(runSlot);
        JsonRole.Verify(active, run.BusinessData());
        return run;
    });

    private static bool Matches(JsonBinding b, JsonSaveSnapshot current) =>
        b.Slot == current.Slot && b.SaveId == current.SaveId && b.Rev == current.Rev && b.Digest == current.Digest;

    private void RequireExact(JsonSaveSnapshot snapshot)
    {
        if (_jsonStore.Read(snapshot.Slot, reconcileHistory: true, includeDeleted: snapshot.Deleted) != snapshot
            || SettingsWriteAdmission?.Invoke(snapshot.Slot) == false)
            throw new InvalidOperationException("transition_baseline_changed");
    }

    private static void CheckChild(JsonSaveSnapshot parent, string slot, JObject data)
    {
        var active = JsonRole.Enrollment(parent.Slot, parent.BusinessData(), slot);
        JsonRole.Verify(active, data);
    }

    private JObject RequireActiveRun(string slot)
    {
        var b = _jsonBinding;
        lock (_jsonGate)
            if (b?.Parent == null || b.Unknown || b.Grant == null || !Live(b.Generation)
                || b.Slot != slot || b.Rev == 0)
                throw new InvalidOperationException("run_not_active");
        RequireExact(b.Parent);
        var active = JsonRole.Enrollment(b.Parent.Slot, b.Parent.BusinessData(), b.Slot);
        var run = _jsonStore.Read(b.Slot);
        if (!Matches(b, run)
            || Text(JsonRole.Verify(active, run.BusinessData()), "outcome") != "active")
            throw new InvalidOperationException("checkpoint_identity_changed");
        return active;
    }

    internal bool IsActiveBookRun(string origin, string slot)
    {
        try { return RunOnFifo(() => Text(RequireActiveRun(slot), "originSlot") == origin); }
        catch (Exception) { return false; }
    }

    private void RequireJsonCheckpoint(JObject enrollment, JObject body)
    {
        var active = RequireActiveRun(Text(enrollment, "slot"));
        if (!JsonSaveSnapshot.SameValue(enrollment, active))
            throw new InvalidOperationException("checkpoint_identity_changed");
        JsonRole.Verify(active, body["snapshot"] as JObject);
    }

    // The durable parent owns both lanes. A UI acknowledgement can be lost
    // after publication and one lane can still be active while the other ends.
    private void RetireSettledRuns(JsonSaveSnapshot parent, Func<bool> authorized)
    {
        if (parent == null || TrialSlot != null) return;
        foreach (var receipt in JsonRole.Settled(parent.BusinessData()))
        {
            string run = Text(receipt, "runId");
            try
            {
                if (HasTombstoneFile(run)) continue;
                _jsonStore.RetireBookRun(parent, receipt, () => authorized()
                    && SettingsWriteAdmission?.Invoke(run) != false && SettingsWriteAdmission?.Invoke(parent.Slot) != false);
            }
            catch (Exception e) { LogManager.Log("[Archive] run retirement deferred: " + e.GetType().Name); }
        }
    }

    private void RetireLiveRuns(JsonBinding binding, JsonSaveSnapshot parent)
    {
        bool LiveParent()
        {
            lock (_jsonGate)
                return _jsonClose == null && binding == _jsonBinding && binding.Parent == null
                    && !binding.Unknown && binding.Grant != null && Live(binding.Generation) && Matches(binding, parent);
        }
        if (LiveParent()) RetireSettledRuns(parent, LiveParent);
    }

    private void RequireNewRun(string target)
    {
        if (LegacyImporter != null) LegacyImporter.Admit(_jsonStore, target, true);
        else
        {
            _jsonStore.ResolvePendingPublication(target);
            try { _jsonStore.Read(target); }
            catch (FileNotFoundException e) when (e.Message == "slot_absent") { return; }
            throw new InvalidOperationException("run_exists");
        }
    }

    private void RequireUnusedRunForEntry(string run)
    {
        if (LegacyImporter != null)
        {
            LegacyImporter.RequireUnusedRun(_jsonStore, run);
            return;
        }
        RequireNewRun(run);
        if (HasTombstoneFile(run)
            || Directory.Exists(Path.Combine(_jsonStore.SavesDir, ".history", run))
            || Directory.Exists(Path.Combine(_jsonStore.SavesDir, "book-checkpoints", run)))
            throw new InvalidDataException("entry_child_reserved");
    }

    private void CheckParentWrite(JsonBinding binding, JsonSaveRequest request, JObject data)
    {
        var enrollments = JsonRole.Enrollments(binding.Slot, data).ToArray();
        var settled = JsonRole.Settled(data).ToArray();
        var allReceipts = JsonRole.AllReceipts(data).ToArray();

        if (request.BaseRev == 0)
        {
            if (enrollments.Length > 0 || allReceipts.Length > 0)
                throw new InvalidDataException("invalid_entry");
            return;
        }

        // H09: Always load prior when BaseRev > 0 so silently omitted prior enrollments cannot orphan children.
        var prior = _jsonStore.Read(binding.Slot);
        if (!Matches(binding, prior)) throw new InvalidDataException("baseline_changed");
        var priorData = prior.BusinessData();
        var priorEnrollments = JsonRole.Enrollments(binding.Slot, priorData).ToArray();
        var priorReceipts = JsonRole.AllReceipts(priorData).ToArray();

        foreach (var active in enrollments)
        {
            string run = Text(active, "slot");
            var existing = priorEnrollments.SingleOrDefault(a => Text(a, "slot") == run);
            if (existing != null)
            {
                // A checkpoint or normal save can keep an existing enrollment,
                // never mutate its identity or diverge from the child on disk.
                JsonRole.VerifyEnrollmentIdentityPreserved(existing, active);
                var child = _jsonStore.Read(run);
                JsonRole.Verify(active, child.BusinessData());
                continue;
            }
            if (active["entryOperation"] != null)
            {
                LegacySaveImporter.CheckEntry(prior, request, data, active);
                RequireUnusedRunForEntry(run);
                // Retry outstanding cleanup while the previous receipt is still present.
                RetireLiveRuns(binding, prior);
                PinPreBookRunMilestone(prior, priorEnrollments, active);
            }
            else
            {
                // A brand-new enrollment without a recoverable entry receipt requires
                // an already-published, identity-verified child on disk.
                var child = _jsonStore.Read(run);
                JsonRole.Verify(active, child.BusinessData());
                PinPreBookRunMilestone(prior, priorEnrollments, active);
            }
        }

        // H10: Every newly introduced lastRun receipt must settle a previously active enrollment
        // and verify against either the child on disk or a cryptographically verified tombstone.
        var newlySettledRuns = new HashSet<string>(StringComparer.Ordinal);
        foreach (var receipt in allReceipts)
        {
            if (priorReceipts.Any(p => JsonSaveSnapshot.SameValue(p, receipt))) continue;
            if (!settled.Any(s => JsonSaveSnapshot.SameValue(s, receipt)))
                throw new InvalidDataException("book_identity_conflict");
            string run = Text(receipt, "runId");
            var settlingEnrollment = priorEnrollments.SingleOrDefault(a =>
                Text(a, "slot") == run
                && Text(a, "bookId") == Text(receipt, "bookId")
                && (Text(a, "bookId") != "cf6-sting" || Text(a, "routeId") == Text(receipt, "routeId")));
            if (settlingEnrollment == null)
                throw new InvalidDataException("book_identity_conflict");
            VerifyParentSettlement(binding.Slot, receipt);
            newlySettledRuns.Add(run);
        }

        // H09: Every removed prior enrollment must have either a verified settlement above
        // or an exact unused-entry refund.
        foreach (var priorActive in priorEnrollments)
        {
            string run = Text(priorActive, "slot");
            if (enrollments.Any(a => Text(a, "slot") == run)) continue;
            if (newlySettledRuns.Contains(run)) continue;
            VerifyRemovedEnrollmentRefund(binding.Slot, prior, priorData, request, data, priorActive);
        }
    }

    private void VerifyRemovedEnrollmentRefund(string originSlot, JsonSaveSnapshot prior, JObject priorData,
        JsonSaveRequest request, JObject data, JObject priorActive)
    {
        string run = Text(priorActive, "slot");
        string entryOp = Text(priorActive, "entryOperation");
        if (request.Kind != "reward" || request.Patch != ""
            || string.IsNullOrWhiteSpace(entryOp) || request.OperationId != "refund." + entryOp)
            throw new InvalidDataException("active_enrollment_removed");

        RequireUnusedRunForEntry(run);

        var beforeEntry = _jsonStore.ListHistory(prior).FirstOrDefault();
        var expectedRefund = (JObject)priorData.DeepClone();
        var priorActiveCopy = JsonRole.Enrollment(originSlot, expectedRefund, run);
        LegacySaveImporter.CheckEntry(beforeEntry, prior.Request, expectedRefund, priorActiveCopy, refund: true);

        string key = Text(priorActive, "bookId") == SaveSnapshotContract.WastelandBookId
            ? "wastelandRecruit" : "bookshelf";
        if (!JsonSaveSnapshot.SameValue(expectedRefund["0"], data["0"])
            || !JsonSaveSnapshot.SameValue(expectedRefund["1"], data["1"])
            || !JsonSaveSnapshot.SameValue(expectedRefund["inventory"], data["inventory"])
            || !JsonSaveSnapshot.SameValue(expectedRefund["collection"], data["collection"])
            || !JsonSaveSnapshot.SameValue(expectedRefund["ext"]?["rewardInbox"], data["ext"]?["rewardInbox"]))
            throw new InvalidDataException("active_enrollment_removed");

        var expectedSection = expectedRefund["ext"]?[key] as JObject;
        var actualSection = data["ext"]?[key] as JObject;
        if (actualSection != null)
        {
            actualSection = (JObject)actualSection.DeepClone();
            if (actualSection["active"]?.Type == JTokenType.Null) actualSection.Remove("active");
        }
        if (!JsonSaveSnapshot.SameValue(expectedSection, actualSection))
            throw new InvalidDataException("active_enrollment_removed");
    }

    private void PinPreBookRunMilestone(JsonSaveSnapshot prior, JObject[] priorEnrollments, JObject enteringActive)
    {
        if (prior == null || prior.Deleted) return;
        var groupMeta = new JObject
        {
            ["enteringBookId"] = Text(enteringActive, "bookId") ?? "",
            ["enteringRunSlot"] = Text(enteringActive, "slot") ?? "",
            ["parentDigest"] = prior.Digest,
            ["parentRev"] = prior.Rev
        };
        if (priorEnrollments != null && priorEnrollments.Length > 0)
        {
            var otherLanes = new JArray();
            foreach (var other in priorEnrollments)
            {
                string otherSlot = Text(other, "slot");
                var laneMeta = new JObject
                {
                    ["bookId"] = Text(other, "bookId") ?? "",
                    ["runSlot"] = otherSlot ?? ""
                };
                try
                {
                    if (!string.IsNullOrEmpty(otherSlot))
                        laneMeta["digest"] = _jsonStore.Read(otherSlot).Digest;
                }
                catch (Exception) { }
                otherLanes.Add(laneMeta);
            }
            groupMeta["otherActiveLanes"] = otherLanes;
        }
        _jsonStore.PinMilestone(prior, "pre-bookrun", Text(enteringActive, "bookId"), groupMeta);
    }

    private void VerifyParentSettlement(string originSlot, JObject receipt)
    {
        string run = Text(receipt, "runId");
        string tombstonePath = Path.Combine(_jsonStore.SavesDir, run + ".tombstone");
        if (HasTombstoneFile(run))
        {
            if (!JsonSaveStore.VerifyTombstoneMatches(tombstonePath, originSlot, receipt, allowUnsignedLegacy: false))
                throw new InvalidDataException("book_identity_conflict");
            return;
        }
        var child = _jsonStore.Read(run);
        JsonRole.VerifySettlement(originSlot, receipt, child.BusinessData());
    }

    // Called by the Host only after checking the bookshelf command. The latest
    // source proof binds the operation and the grant proves its reply arrived.
    internal JObject PrepareJsonTransition(string kind, string origin, string target, int generation,
        string operationId, string originGrant) => RunOnFifo(() =>
    {
        var b = TransitionBinding(generation, operationId, originGrant);
        var prior = b.Transition;
        if (prior != null && prior.Operation == operationId)
        {
            if (prior.RolledBack || prior.OriginalGrant != originGrant || prior.Kind != kind
                || prior.Source.Slot != origin || prior.Target != target)
                throw new InvalidOperationException("transition_mismatch");
            return Activate(b, prior, generation);
        }
        if (b.Slot != origin || b.Grant != originGrant)
            throw new InvalidOperationException("invalid_transition_identity");
        var source = _jsonStore.Read(origin);
        if (!Matches(b, source) || source.Request.Kind != "transition" || source.Request.OperationId != operationId)
            throw new InvalidOperationException("transition_not_committed");
        JsonSaveSnapshot destination;
        if (b.Parent != null)
        {
            CheckChild(b.Parent, origin, source.BusinessData());
            if (target == origin && kind is "return" or "checkpoint") destination = source;
            else if (kind == "return" && b.Parent.Slot == target) destination = b.Parent;
            else throw new InvalidOperationException("invalid_return");
        }
        else if (kind == "switch" && origin != target)
        {
            foreach (var enrollment in JsonRole.Enrollments(origin, source.BusinessData()))
            {
                if (Text(enrollment, "bookId") != "wasteland-recruit")
                    throw new InvalidOperationException("active_book");
                JsonRole.Verify(enrollment, _jsonStore.Read(Text(enrollment, "slot")).BusinessData());
            }
            destination = InspectRole(target, false);
        }
        else if (kind is "play" or "checkpoint")
        {
            var active = JsonRole.Enrollment(origin, source.BusinessData(), target);
            destination = kind == "play" ? null : _jsonStore.Read(target);
            if (destination != null) JsonRole.Verify(active, destination.BusinessData());
        }
        else throw new InvalidOperationException("invalid_transition");
        return Activate(b, new(kind, operationId, originGrant, source, b.Parent, target, destination), generation);
    });

    internal JObject RollbackJsonTransition(string operationId, string originGrant, int generation) => RunOnFifo(() =>
    {
        var b = TransitionBinding(generation, operationId, originGrant);
        var ticket = b.Transition;
        if (ticket == null || ticket.Operation != operationId || ticket.OriginalGrant != originGrant)
            throw new InvalidOperationException("transition_mismatch");
        return Activate(b, ticket with { RolledBack = true }, generation);
    });

    private JsonBinding TransitionBinding(int generation, string operationId, string originGrant)
    {
        lock (_jsonGate)
        {
            var b = _jsonBinding;
            if (b?.Grant == null || b.Unknown || _jsonClose != null || !Live(generation)
                || generation != b.Generation && Live(b.Generation)
                || string.IsNullOrWhiteSpace(operationId) || string.IsNullOrWhiteSpace(originGrant))
                throw new InvalidOperationException("transition_not_ready");
            return b;
        }
    }

    private JObject Activate(JsonBinding previous, JsonTransition ticket, int generation)
    {
        if (ticket.Destination != null) _jsonStore.ResolvePendingPublication(ticket.Destination.Slot);
        RequireExact(ticket.Source);
        if (ticket.Parent != null && ticket.Parent != ticket.Source) RequireExact(ticket.Parent);
        if (ticket.Destination == null) RequireNewRun(ticket.Target);
        else if (ticket.Destination != ticket.Source && ticket.Destination != ticket.Parent)
            RequireExact(ticket.Destination);
        bool repeat = ticket == previous.Transition;
        string slot = ticket.RolledBack ? ticket.Source.Slot : ticket.Target;
        var image = ticket.RolledBack ? ticket.Source : ticket.Destination;
        var parent = ticket.RolledBack || ticket.Source.Slot == ticket.Target ? ticket.Parent
            : ticket.Kind is "play" or "checkpoint" ? ticket.Source : null;
        lock (_jsonGate)
        {
            if (_jsonClose != null || previous != _jsonBinding || !Live(generation))
                throw new InvalidOperationException("stale_generation");
            if (!repeat || generation != previous.Generation)
                _jsonBinding = new JsonBinding
                {
                    Slot = slot, SaveId = image?.SaveId ?? (repeat ? previous.SaveId : JsonSaveStore.NewSaveId()),
                    Rev = image?.Rev ?? 0, Digest = image?.Digest, Grant = Guid.NewGuid().ToString("N"),
                    Generation = generation, Parent = parent, Transition = ticket
                };
            var result = _jsonBinding.Credentials();
            if (image != null) result["data"] = image.Data;
            return result;
        }
    }

    // Pre-admission may precede a socket. Do not perform disk I/O under the
    // bootstrap handshake lock or grant the client permission to choose a slot.
    internal JsonSaveSnapshot AdmitJsonSlot(string slot, int generation, bool allowCreate = false)
    {
        if (generation < 0) throw new InvalidOperationException("json_unavailable");
        return RunOnFifo(() =>
        {
            lock (_jsonGate)
            {
                if (_jsonClose != null || _jsonBinding?.Unknown == true)
                    throw new InvalidOperationException("json_recovery_required");
            }
            var snapshot = InspectRole(slot, allowCreate, cold: true);
            RetireSettledRuns(snapshot, () => MaintenanceAllowed(slot) && (generation == 0 || Live(generation)));
            // Pin a session-start milestone on already-established saves (Rev > 1) so
            // rapid exits/saves never flush away the last clean session baseline, while
            // keeping freshly imported rev-1 .history/<slot> clean for cold-import invariants.
            if (snapshot != null && !snapshot.Deleted && snapshot.Rev > 1)
                _jsonStore.PinMilestone(snapshot, "session-start");
            lock (_jsonGate)
            {
                if (_jsonClose != null || (generation != 0 && !Live(generation)))
                    throw new InvalidOperationException("stale_generation");
                _jsonBinding = new JsonBinding
                {
                    Slot = slot, SaveId = snapshot?.SaveId ?? JsonSaveStore.NewSaveId(),
                    Rev = snapshot?.Rev ?? 0, Digest = snapshot?.Digest, Generation = generation
                };
            }
            return snapshot;
        });
    }

    internal JObject BindJsonSlot(string slot, int generation)
    {
        lock (_jsonGate)
        {
            var b = _jsonBinding;
            if (_jsonClose != null || b == null || b.Slot != slot || b.Unknown || !Live(generation)
                || (b.Generation != 0 && b.Generation != generation))
                throw new InvalidOperationException("json_slot_not_admitted");
            b.Generation = generation;
            b.Grant ??= Guid.NewGuid().ToString("N");
            return b.Credentials();
        }
    }

    // A disconnect never blocks a socket callback on disk or a UI lock. A
    // subsequent query uses the FIFO and cannot pass a publication in progress.
    internal void RevokeJsonGeneration(int generation)
    {
        lock (_jsonGate) _lastDisconnected = Math.Max(generation, _lastDisconnected);
    }

    internal bool CloseJsonStore(int timeoutMs)
    {
        lock (_jsonGate)
        {
            if (_jsonClose == null)
            {
                _jsonClose = new(TaskCreationOptions.RunContinuationsAsynchronously);
                _opQueue.Add(() =>
                {
                    try { _jsonStore.Dispose(); _opQueue.CompleteAdding(); _jsonClose.TrySetResult(true); }
                    catch (Exception error) { _jsonClose.TrySetException(error); }
                });
            }
        }
        return _jsonClose.Task.Wait(timeoutMs);
    }

    private static string RejectJson(string error) => new JObject
    {
        ["task"] = "archive", ["status"] = "unknown", ["success"] = false, ["error"] = error
    }.ToString(Formatting.None);

    private static string JsonReply(JsonSaveResult result, string grant = null)
    {
        var response = result.ToJson();
        response["task"] = "archive";
        response["success"] = result.Status == "confirmed";
        if (grant != null) response["grant"] = grant;
        return response.ToString(Formatting.None);
    }

    private void QueueJson(JObject message, int generation, Action<string> respond)
    {
        var payload = message?["payload"]?.DeepClone() as JObject;
        lock (_jsonGate)
        {
            var binding = _jsonBinding;
            if (_jsonClose == null && binding?.Grant != null && Live(generation) && payload != null)
            {
                bool creates = Text(payload, "kind") == "create";
                if (creates) binding.PendingCreates++;
                _opQueue.Add(() =>
                {
                    string result;
                    JsonSaveResult settled = null;
                    try { result = ProcessJson(payload, generation, binding, out settled); }
                    catch (Exception) { result = RejectJson("json_unconfirmed"); }
                    finally { if (creates) lock (_jsonGate) binding.PendingCreates--; }
                    // Run in the same FIFO outside the binding and disk locks. A failed
                    // observer can reconcile on an exact replay without changing proof.
                    if (settled != null)
                    {
                        if (settled.Status == "confirmed" && CurrentJsonCommit(generation, settled.Request.OperationId,
                            settled.Request.CommitId, settled.Request.SaveId, settled.Rev) != null)
                        {
                            // Diagnostics contain the accepted identity only. Never log the grant or role body.
                            try { LogManager.Log("[ArchiveTask] Current JSON " + settled.ToJson().ToString(Formatting.None)); }
                            catch (Exception) { /* A trace failure cannot alter the receipt. */ }
                            if (binding.Parent == null && settled.Request.Kind == "create" && settled.Rev == 1)
                            {
                                // Latch the current frontdoor submission before the VM can enter
                                // the tutorial or publish a newer revision. Queries may repeat.
                                try { CharacterPublished?.Invoke(settled.Request); }
                                catch (Exception ex) { LogManager.Log("[Archive] creation observer failed: " + ex.GetType().Name); }
                            }
                            if (binding.Parent == null && settled.Request.Kind == "reward")
                            {
                                try { RetireLiveRuns(binding, _jsonStore.Read(binding.Slot)); }
                                catch (Exception ex) { LogManager.Log("[Archive] cleanup after confirmation deferred: " + ex.GetType().Name); }
                            }
                        }
                        try { JsonSettled?.Invoke(settled); }
                        catch (Exception ex) { LogManager.Log("[archive] settlement observer failed: " + ex.GetType().Name); }
                    }
                    respond(result);
                });
                return;
            }
        }
        respond(RejectJson("json_not_bound"));
    }

    private static string Text(JObject payload, string key)
        => payload[key]?.Type == JTokenType.String ? (string)payload[key] : null;

    private static long Number(JObject payload, string key)
        => SettingsCanonical.Integer(payload[key], 0, SettingsCanonical.MaxSafeInteger, false, out long value) ? value : -1;

    private string ProcessTransfer(JObject payload, int generation)
    {
        string op = Text(payload, "op");
        bool rollback = op == "rollback";
        var key = new TransferKey(Text(payload, "kind"), Text(payload, "slot"), Text(payload, "target"),
            Text(payload, "operationId"), Text(payload, "grant"));
        string Reply(string status, JObject fields = null)
        {
            var reply = fields ?? new JObject();
            reply["task"] = "archive";
            reply["op"] = op;
            reply["operationId"] = key.Operation;
            reply["success"] = status == "ready";
            reply["status"] = status;
            return reply.ToString(Formatting.None);
        }
        if (payload.Count != 6 || key.Kind is not ("play" or "checkpoint" or "switch" or "return")
            || !AllowedSlot(key.Origin) || !AllowedSlot(key.Target)
            || !SaveSlotKey.IsValidExisting(key.Origin) || !SaveSlotKey.IsValidExisting(key.Target))
            return Reply("unknown");
        try
        {
            var current = TransitionBinding(generation, key.Operation, key.Grant);
            bool first = !rollback && current.Slot == key.Origin && current.Grant == key.Grant
                && current.Transition == null && current.Last is { Status: "confirmed" } proof
                && proof.Request.Kind == "transition" && proof.Request.OperationId == key.Operation;
            bool replay = current.Transition is { } prior && prior.OriginalGrant == key.Grant
                && prior.Kind == key.Kind && prior.Source.Slot == key.Origin && prior.Target == key.Target
                && prior.Operation == key.Operation && (rollback || !prior.RolledBack);

            // An exact negative proof consumes the old grant, including across
            // reconnect. Do not attempt the transition again if its reply was lost.
            string Denied()
            {
                var source = _jsonStore.Read(key.Origin);
                if (!Matches(current, source) || source.Request.Kind != "transition"
                    || source.Request.OperationId != key.Operation) return Reply("unknown");
                if (current.Parent != null) RequireExact(current.Parent);
                lock (_jsonGate)
                {
                    if (_jsonClose != null || current != _jsonBinding || !Live(generation)
                        || current.Unknown || current.Transition != null) return Reply("unknown");
                    if (current.Denied != key || current.Generation != generation)
                    {
                        current.Denied = key;
                        current.Generation = generation;
                        current.Grant = Guid.NewGuid().ToString("N");
                        current.PriorGrant = null;
                        current.Last = null;
                    }
                    return Reply("not_committed", current.Credentials());
                }
            }
            if (!rollback && current.Denied == key) return Denied();
            if (!first && !replay) return Reply("unknown");
            var activate = AuthorizeTransition?.Invoke(key.Kind, key.Origin, key.Target, key.Operation, rollback);
            if (activate == null) return first ? Denied() : Reply("unknown");
            JObject result;
            try
            {
                result = rollback ? RollbackJsonTransition(key.Operation, key.Grant, generation)
                    : PrepareJsonTransition(key.Kind, key.Origin, key.Target, generation, key.Operation, key.Grant);
            }
            catch (Exception) when (first) { return Denied(); }
            // Once activated, an observer failure cannot prove a rejection.
            // The original ticket remains available for an identical retry.
            activate();
            lock (_jsonGate)
                return Live(generation) && _jsonBinding?.Grant == Text(result, "grant")
                    ? Reply("ready", result) : Reply("unknown");
        }
        catch (Exception) { return Reply("unknown"); }
    }

    private string ProcessJson(JObject payload, int generation, JsonBinding b, out JsonSaveResult settled)
    {
        settled = null;
        string op = Text(payload, "op"), grant = Text(payload, "grant");
        if (op is "transfer" or "rollback") return ProcessTransfer(payload, generation);
        bool prior;
        lock (_jsonGate)
        {
            if (b != _jsonBinding || !Live(generation) || Text(payload, "slot") != b.Slot
                || Text(payload, "saveId") != b.SaveId || string.IsNullOrEmpty(grant))
                return RejectJson("identity_mismatch");
            prior = grant == b.PriorGrant;
            if (grant != b.Grant && !prior) return RejectJson("stale_grant");
            if (generation != b.Generation && Live(b.Generation)) return RejectJson("generation_still_live");
            if (op == "open")
            {
                if (payload.Count != 5 || Number(payload, "rev") != b.Rev || b.Unknown
                    || prior && b.Last != null || !prior && generation == b.Generation)
                    return RejectJson("query_required");
            }
        }
        if (op == "open")
        {
            if (b.Parent != null) RequireExact(b.Parent);
            if (b.Replacing != null) RequireExact(b.Replacing);
            else if (b.Rev == 0) RequireNewRun(b.Slot);
            else if (!Matches(b, _jsonStore.Read(b.Slot, reconcileHistory: true))) return RejectJson("baseline_changed");
            lock (_jsonGate)
            {
                if (b != _jsonBinding || !Live(generation)) return RejectJson("stale_generation");
                if (!prior || generation != b.Generation) Rotate(b, generation, grant, null);
                var ready = b.Credentials();
                ready["status"] = "ready";
                ready["task"] = "archive";
                ready["success"] = true;
                return ready.ToString(Formatting.None);
            }
        }
        if (op is not ("commit" or "query") || payload.Count != 11) return RejectJson("invalid_request");
        var request = new JsonSaveRequest(b.Slot, b.SaveId, Number(payload, "baseRev"), Text(payload, "commitId"),
            Text(payload, "kind"), Text(payload, "operationId"), Number(payload, "attempt"),
            Text(payload, "patch"), Text(payload, "data"));
        if (request.Kind is not ("manual" or "background" or "asset" or "reward" or "transition" or "settings" or "create")
            || (request.Kind == "create") != (request.BaseRev == 0) || request.BaseRev < 0
            || request.Patch == null || (request.Kind == "settings") != (request.Patch.Length > 0)
            || request.Attempt <= 0 || string.IsNullOrWhiteSpace(request.CommitId)
            || string.IsNullOrWhiteSpace(request.OperationId) || request.Data == null)
            return RejectJson("invalid_request");
        lock (_jsonGate)
        {
            if (prior)
            {
                // An acknowledged envelope consumes its grant. A lost reply can
                // be recovered with the identical request, never another write.
                if (b.Last?.Request != request || b.Unknown
                    || op == "commit" && (b.PriorGeneration != generation || b.Generation != generation))
                    return RejectJson("not_original_request");
                if (b.Generation != generation) Rotate(b, generation, grant, b.Last);
                settled = b.Last;
                return JsonReply(b.Last, b.Grant);
            }
            if (b.Unknown && (op != "query" || b.Last?.Request != request))
                return RejectJson("query_required");
            if (request.BaseRev != b.Rev)
                return JsonReply(new JsonSaveResult(request, "unknown", 0, "stale_base", ""));
        }
        JsonSaveResult result;
        if (op == "query")
        {
            // All earlier writes have completed in this FIFO. Rotate the
            // credential before the next queued operation can reach publication.
            result = _jsonStore.Query(request, publicationFenced: true, replacing: b.Replacing, expectedDigest: b.Digest);
            if (result.Status == "unknown") return JsonReply(result);
        }
        else
        {
            if (b.Generation != generation) return RejectJson("query_required");
            // Authorization runs before staging and immediately before publication.
            // Recheck live state both times, but parse this immutable candidate once.
            JObject data = null;
            bool Authorized()
            {
                data ??= JsonSaveSnapshot.ParseBusinessData(request.Data);
                if (b.Parent != null)
                {
                    RequireExact(b.Parent);
                    CheckChild(b.Parent, b.Slot, data);
                }
                else
                {
                    if (request.Kind == "create" && MayCreateCharacter?.Invoke(request) == false) return false;
                    CheckParentWrite(b, request, data);
                }
                bool admitted = JsonWriteAdmission?.Invoke(request)
                    ?? (request.Patch == "" && (SettingsWriteAdmission?.Invoke(b.Slot) ?? true));
                lock (_jsonGate)
                    return admitted && b == _jsonBinding && Live(generation) && b.Grant == grant;
            }
            result = request.BaseRev == 0 ? _jsonStore.Create(request, Authorized, b.Replacing)
                : _jsonStore.Commit(request, Authorized, b.Digest);
        }
        lock (_jsonGate)
        {
            if (result.Status == "unknown")
            {
                b.Last = result;
                b.Unknown = true;
                b.PriorGrant = null;
                return JsonReply(result);
            }
            if (result.Status == "confirmed")
            {
                b.Rev = result.Rev;
                b.Digest = result.Digest;
                b.Replacing = null;
                b.Transition = null;
            }
            Rotate(b, generation, grant, result);
            settled = result;
            return JsonReply(result, b.Grant);
        }
    }

    private static void Rotate(JsonBinding b, int generation, string grant, JsonSaveResult result)
    {
        b.Denied = null;
        if (grant != b.PriorGrant) b.PriorGeneration = b.Generation;
        b.PriorGrant = grant;
        b.Last = result;
        b.Unknown = false;
        b.Grant = Guid.NewGuid().ToString("N");
        b.Generation = generation;
    }
}
