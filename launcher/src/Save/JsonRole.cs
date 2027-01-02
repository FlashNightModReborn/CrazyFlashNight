using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Save;

internal sealed record JsonRoleView(string Slot, JObject Data, string Token, JsonSaveSnapshot Current)
{
    internal static JsonRoleView From(JsonSaveSnapshot image) =>
        new(image.Slot, image.BusinessData(), image.Digest, image);
    internal bool Damaged => Current?.Deleted != true && SaveCorruptionScanner.Scan(Data).Total > 0;
}

internal readonly record struct BookRunAbandonResult(
    string Lane,
    string BookId,
    string RouteId,
    bool ClearedActive,
    string Disposition,
    JObject Record);

// Parent enrollment is the authority for a temporary run. It cannot be
// inferred from the file name, a checkpoint, or the client's current room.
internal static class JsonRole
{
    private static void Require(bool value)
    {
        if (!value) throw new InvalidDataException("book_identity_conflict");
    }

    private static string Text(JObject data, string key) => data?[key]?.Type == JTokenType.String ? (string)data[key] : null;
    private static bool Present(JToken data) => data != null && data.Type != JTokenType.Null;

    private static JObject Optional(JObject parent, string key)
    {
        var token = parent?[key];
        Require(!Present(token) || token is JObject);
        return token as JObject;
    }

    private static readonly string[] BookSections = SaveSnapshotContract.BookSections;
    private static bool IsKnownBook(string book) => book != null && System.Array.IndexOf(SaveSnapshotContract.BookIds, book) >= 0;
    private static bool IsBookshelfBook(string book) => book != null && System.Array.IndexOf(SaveSnapshotContract.BookshelfBookIds, book) >= 0;
    private static bool IsCf6Route(string route) => route != null && System.Array.IndexOf(SaveSnapshotContract.Cf6RouteIds, route) >= 0;
    private static bool IsOutcome(string outcome) => outcome != null && System.Array.IndexOf(SaveSnapshotContract.BookRunOutcomes, outcome) >= 0;
    private static bool IsTerminalOutcome(string outcome) => IsOutcome(outcome) && outcome != "active";
    private static string SectionForBook(string book) => book == SaveSnapshotContract.WastelandBookId ? "wastelandRecruit" : "bookshelf";

    internal static bool SameBookState(JObject before, JObject after)
    {
        var left = Optional(before, "ext");
        var right = Optional(after, "ext");
        return BookSections.All(key => JsonSaveSnapshot.SameValue(left?[key], right?[key]));
    }

    // An edit may have been prepared before admission retired a legacy cursor.
    // Keep the admitted records and their original numbers, never the editor's copy.
    internal static void PreserveBookState(JObject current, JObject edit)
    {
        var source = Optional(current, "ext");
        var target = Optional(edit, "ext");
        if (target == null) return;
        foreach (string key in BookSections)
        {
            if (source?[key] is JToken value) target[key] = value.DeepClone();
            else target.Remove(key);
        }
    }

    private static JObject Receipt(JObject state)
    {
        string prior = Text(state, "lastRun");
        if (!Present(state?["lastRun"]) || prior == "") return null;
        Require(SaveSlotKey.IsRunSlot(prior));
        var receipts = new List<JObject>();
        if (Optional(state, "lastTrialRecord") is JObject trial) receipts.Add(trial);
        void Add(JToken rows)
        {
            if (rows is JArray array) receipts.AddRange(array.OfType<JObject>());
        }
        Add(state["history"]);
        if (Optional(state, "routes") is JObject routes)
            foreach (var route in routes.Properties().Select(p => p.Value).OfType<JObject>())
            {
                Add(route["history"]);
                Add(Optional(route, "reloaded")?["history"]);
            }
        var matching = receipts.Where(row => Text(row, "runId") == prior).ToArray();
        Require(matching.Length == 1 && IsTerminalOutcome(Text(matching[0], "outcome")));
        return matching[0];
    }

    internal static IEnumerable<JObject> Settled(JObject parent)
    {
        var ext = Optional(parent, "ext");
        foreach (string key in BookSections)
        {
            var state = Optional(ext, key);
            if (Optional(state, "active") == null && Receipt(state) is JObject receipt)
                yield return receipt;
        }
    }

    /// <summary>
    /// Enumerates every valid <c>lastRun</c> receipt across all book sections, including sections
    /// that currently also hold an <c>active</c> enrollment (so refunding a new entry does not
    /// misclassify the pre-existing settled <c>lastRun</c> as newly introduced).
    /// </summary>
    internal static IEnumerable<JObject> AllReceipts(JObject parent)
    {
        var ext = Optional(parent, "ext");
        foreach (string key in BookSections)
        {
            var state = Optional(ext, key);
            if (Receipt(state) is JObject receipt)
                yield return receipt;
        }
    }

    // Called on a detached copy only. A different identity owns the character
    // and earned records, never the source slot's cleanup or settings receipt.
    // When settlementVerified is supplied (Codex N5 local export), never strip an
    // unverified/orphan lastRun whose child/tombstone fails VerifySettlement.
    internal static JObject Detach(JObject copy, System.Func<JObject, bool> settlementVerified = null)
    {
        var ext = Optional(copy, "ext");
        // Reject any active bookRun enrollment BEFORE slot-origin verification so
        // importing an active bookRun always reports linked_import (-> has_active_bookrun)
        // regardless of which originSlot it originally belonged to.
        foreach (string key in BookSections)
            if (Optional(Optional(ext, key), "active") != null)
                throw new InvalidDataException("linked_import");
        // Enrollment enumeration also verifies every lastRun against a unique
        // terminal record. Never "repair" a dangling pointer by removing it.
        if (Enrollments("import", copy).Any()) throw new InvalidDataException("linked_import");
        if (settlementVerified != null)
        {
            foreach (var receipt in Settled(copy))
                Require(settlementVerified(receipt));
        }
        foreach (string key in BookSections)
            Optional(ext, key)?.Remove("lastRun");
        ext?.Remove("settingsReceipt");
        return copy;
    }

    internal static string[] ExtractLinkedRunSlots(JObject data)
    {
        var runs = new List<string>();
        var seen = new HashSet<string>(System.StringComparer.OrdinalIgnoreCase);
        if (data?["ext"] is not JObject ext) return System.Array.Empty<string>();
        foreach (string key in BookSections)
        {
            if (ext[key] is not JObject state) continue;
            if (state["active"] is JObject active && Text(active, "slot") is string activeSlot
                && SaveSlotKey.IsRunSlot(activeSlot) && seen.Add(activeSlot))
                runs.Add(activeSlot);
            if (Text(state, "lastRun") is string prior && SaveSlotKey.IsRunSlot(prior) && seen.Add(prior))
                runs.Add(prior);
        }
        return runs.ToArray();
    }

    private static bool MatchesBook(string key, JObject role)
    {
        string book = Text(role, "bookId");
        return (key == "wastelandRecruit" ? book == SaveSnapshotContract.WastelandBookId
                : IsBookshelfBook(book))
            && (book != "cf6-sting" || IsCf6Route(Text(role, "routeId")));
    }

    internal static void ReleaseAbandonedCursor(JObject parent, JObject receipt)
    {
        string key = SectionForBook(Text(receipt, "bookId"));
        var state = Optional(Optional(parent, "ext"), key);
        Require(state != null && Optional(state, "active") == null && Receipt(state) == receipt
            && MatchesBook(key, receipt) && Text(receipt, "outcome") == "abandoned"
            && Text(receipt, "reason") is "incomplete" or "debug" or "recovery_abandoned"
            && SettingsCanonical.Integer(receipt["sp"], 0, 0, true, out _)
            && SettingsCanonical.Integer(receipt["completedAt"], 1, SaveSnapshotContract.MaxSafeInteger, true, out _)
            && SettingsCanonical.Integer(receipt["elapsedMs"], 0, SaveSnapshotContract.MaxSafeInteger, true, out _));
        state.Remove("lastRun");
    }

    internal static void VerifySettlement(string origin, JObject receipt, JObject child)
    {
        var run = Optional(Optional(child, "ext"), "bookRun");
        bool sameOutcome = Text(run, "outcome") == Text(receipt, "outcome");
        bool validAbandon = Text(receipt, "outcome") == "abandoned"
            && (Text(run, "outcome") == "active"
                || (Text(run, "bookId") == SaveSnapshotContract.WastelandBookId
                    && Text(run, "outcome") is "victory" or "failure" or "defeat" or "retreat"
                    && (receipt["sp"] == null || SettingsCanonical.Integer(receipt["sp"], 0, 0, true, out _))));
        Require(run != null && Text(run, "originSlot") == origin && Text(run, "slot") == Text(receipt, "runId")
            && IsKnownBook(Text(run, "bookId")) && Text(run, "bookId") == Text(receipt, "bookId")
            && (Text(run, "bookId") != "cf6-sting" || IsCf6Route(Text(run, "routeId"))
                && Text(run, "routeId") == Text(receipt, "routeId"))
            && (sameOutcome || validAbandon));
    }

    internal static void VerifyEnrollmentIdentityPreserved(JObject priorActive, JObject currentActive)
    {
        Require(priorActive != null && currentActive != null);
        foreach (var key in new[] { "originSlot", "slot", "bookId", "routeId", "seed", "startedAt", "v", "entryOperation", "entryCost" })
            Require(JsonSaveSnapshot.SameValue(priorActive[key], currentActive[key]));
        if (Text(currentActive, "bookId") == SaveSnapshotContract.WastelandBookId)
        {
            Require(priorActive["route"] is JArray && currentActive["route"] is JArray
                && JsonSaveSnapshot.SameValue(priorActive["route"], currentActive["route"])
                && priorActive["actor"] is JObject && currentActive["actor"] is JObject
                && JsonSaveSnapshot.SameValue(priorActive["actor"], currentActive["actor"]));
        }
    }

    internal static IEnumerable<JObject> Enrollments(string origin, JObject parent)
    {
        var ext = Optional(parent, "ext");
        Require(!origin.StartsWith("bookrun_", System.StringComparison.OrdinalIgnoreCase) && Optional(ext, "bookRun") == null);
        var used = new HashSet<string>();
        foreach (string key in BookSections)
        {
            var state = Optional(ext, key);
            if (state == null) continue;
            if (Receipt(state) is JObject prior) Require(used.Add(Text(prior, "runId")));
            var active = Optional(state, "active");
            if (active == null) continue;
            string slot = Text(active, "slot");
            Require(SaveSlotKey.IsRunSlot(slot) && used.Add(slot) && Text(active, "originSlot") == origin
                && Text(active, "outcome") == "active"
                && MatchesBook(key, active)
                && SettingsCanonical.Integer(active["seed"], 1, 2147483646, true, out _)
                && SettingsCanonical.Integer(active["startedAt"], 1, SettingsCanonical.MaxSafeInteger, true, out _));
            yield return active;
        }
    }

    internal static JObject Enrollment(string origin, JObject parent, string slot)
        => Enrollments(origin, parent).Single(a => Text(a, "slot") == slot);

    internal static JObject Verify(JObject active, JObject child, bool legacyPair = false)
    {
        var run = Optional(Optional(child, "ext"), "bookRun");
        Require(run != null && IsOutcome(Text(run, "outcome")));
        foreach (var key in new[] { "originSlot", "slot", "bookId", "routeId" })
            Require(JToken.DeepEquals(active[key], run[key]));
        if (Present(active["v"]) || Present(run["v"]))
            Require(SettingsCanonical.Integer(active["v"], 1, SaveSnapshotContract.MaxSafeInteger, true, out long activeVersion)
                && SettingsCanonical.Integer(run["v"], 1, SaveSnapshotContract.MaxSafeInteger, true, out long runVersion)
                && activeVersion == runVersion);
        Require(SettingsCanonical.Integer(run["seed"], 1, 2147483646, true, out long seed)
            && seed == (long)active["seed"]);
        Require(SettingsCanonical.Integer(run["startedAt"], 1, SaveSnapshotContract.MaxSafeInteger, true, out long started));
        bool drift = started != (long)active["startedAt"];
        if (drift)
        {
            // Old first entry rewrote the child's start time. Only reconcile an
            // unconverted v1 pair, never an already-published Host identity.
            Require(legacyPair && started > (long)active["startedAt"]
                && Text(run, "bookId") is "repair-campus" or "lee-trial" or "cowboy-test" or SaveSnapshotContract.WastelandBookId
                && SettingsCanonical.Integer(active["v"], 1, 1, true, out _)
                && SettingsCanonical.Integer(run["v"], 1, 1, true, out _)
                && JToken.DeepEquals(run["started"], true)
                && SettingsCanonical.Integer(run["clockVersion"], 1, 1, true, out _)
                && SettingsCanonical.Integer(run["playTimeMs"], 0, SaveSnapshotContract.MaxSafeInteger, true, out _));
            if (Text(run, "bookId") == SaveSnapshotContract.WastelandBookId)
            {
                Require(new[] { active, run }.All(data => JToken.DeepEquals(data["debug"], false))
                    && JToken.DeepEquals(active["graduate"], false));
                if (Text(run, "outcome") == "active")
                    Require(JToken.DeepEquals(run["graduate"], false));
                else
                    Require(run["graduate"]?.Type == JTokenType.Boolean
                        && (!(bool)run["graduate"] || Text(run, "outcome") == "victory"));
            }
        }
        if (Text(run, "bookId") == SaveSnapshotContract.WastelandBookId)
        {
            Require(active["actor"] is JObject && run["actor"] is JObject && active["route"] is JArray
                && JsonSaveSnapshot.SameValue(active["route"], run["route"]));
            var enrolled = (JObject)active["actor"].DeepClone();
            var actor = (JObject)run["actor"].DeepClone();
            if (Text(run, "outcome") != "active")
            {
                // WastelandRecruitService.captureOutcome persists final growth.
                foreach (var image in new[] { enrolled, actor })
                {
                    Require(SettingsCanonical.Integer(image["level"], 1, 20, true, out _)
                        && SettingsCanonical.Integer(image["experience"], 0, SaveSnapshotContract.MaxSafeInteger, true, out _));
                    image.Remove("level");
                    image.Remove("experience");
                }
                if (JToken.DeepEquals(run["graduate"], true))
                    Require(SettingsCanonical.Integer(run["actor"]["level"], 20, 20, true, out _));
            }
            Require(JsonSaveSnapshot.SameValue(enrolled, actor));
        }
        if (drift) run["startedAt"] = active["startedAt"];
        return run;
    }

    /// <summary>
    /// Controlled recovery mutation for a single broken book lane:
    /// clears ONLY the specified broken lane's active enrollment (appending a zero-reward
    /// terminal abandoned record with disposition <c>"abandoned"</c>) OR detaches a broken
    /// settled <c>lastRun</c> cursor while preserving existing receipts/assets (with disposition
    /// <c>"settled_cursor_retired"</c>). Preserves any other healthy book lane and guarantees
    /// the resulting parent remains cold-admissible (<see cref="Enrollments"/> / <see cref="Settled"/>).
    /// </summary>
    internal static BookRunAbandonResult ApplyAbandonedBookRun(
        JObject parentData, string originSlot, string targetRunSlot, long completedAtMs)
    {
        Require(parentData != null && SaveSlotKey.IsRunSlot(targetRunSlot));
        var ext = Optional(parentData, "ext");
        Require(ext != null);

        string lane = null;
        string bookId = null;
        string routeId = null;
        bool clearedActive = false;
        JObject targetState = null;
        JObject activeObj = null;
        JObject existingReceipt = null;

        foreach (string key in BookSections)
        {
            var state = Optional(ext, key);
            if (state == null) continue;
            var active = Optional(state, "active");
            if (active != null && Text(active, "slot") == targetRunSlot)
            {
                lane = key;
                targetState = state;
                activeObj = active;
                bookId = Text(active, "bookId");
                routeId = Text(active, "routeId");
                clearedActive = true;
                break;
            }
            if (Text(state, "lastRun") == targetRunSlot)
            {
                lane = key;
                targetState = state;
                existingReceipt = TryFindReceiptRecord(state, targetRunSlot);
                bookId = Text(existingReceipt, "bookId")
                    ?? (key == "wastelandRecruit" ? SaveSnapshotContract.WastelandBookId : "repair-campus");
                routeId = Text(existingReceipt, "routeId");
                break;
            }
        }

        Require(targetState != null && !string.IsNullOrEmpty(lane) && IsKnownBook(bookId));
        bool isTrial = bookId is "lee-trial" or "cowboy-test";
        if (completedAtMs <= 0) completedAtMs = System.DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        string priorLastRun = Text(targetState, "lastRun");
        bool priorLastRunHadReceipt = !string.IsNullOrEmpty(priorLastRun)
            && TryFindReceiptRecord(targetState, priorLastRun) != null;

        JObject resultRecord;
        string disposition;

        if (clearedActive)
        {
            disposition = "abandoned";
            JObject record = new JObject
            {
                ["runId"] = targetRunSlot,
                ["bookId"] = bookId,
                ["outcome"] = "abandoned",
                ["elapsedMs"] = 0,
                ["completedAt"] = completedAtMs,
                ["sp"] = 0,
                ["reason"] = "recovery_abandoned",
                ["debug"] = isTrial
            };
            if (bookId == "cf6-sting")
            {
                if (!IsCf6Route(routeId)) routeId = "historical";
                record["routeId"] = routeId;
            }

            targetState.Remove("active");
            if (isTrial)
            {
                // H07: Overwriting lastTrialRecord for trial B must not leave lastRun pointing
                // to a superseded trial A whose sole receipt was the replaced lastTrialRecord.
                var priorTrial = targetState["lastTrialRecord"] as JObject;
                if (priorTrial != null && !string.IsNullOrEmpty(priorLastRun)
                    && Text(priorTrial, "runId") == priorLastRun
                    && TryFindNonTrialReceipt(targetState, priorLastRun) == null)
                {
                    targetState.Remove("lastRun");
                }
                targetState["lastTrialRecord"] = record;
            }
            else
            {
                JObject recordTarget = targetState;
                if (bookId == "cf6-sting")
                {
                    if (targetState["routes"] is not JObject routes)
                        targetState["routes"] = routes = new JObject();
                    string routeKey = "cf6-sting." + routeId;
                    if (routes[routeKey] is not JObject routeObj)
                        routes[routeKey] = routeObj = new JObject();
                    recordTarget = routeObj;
                    if (JToken.DeepEquals(activeObj["reloaded"], true))
                    {
                        if (routeObj["reloaded"] is not JObject reloadedObj)
                            routeObj["reloaded"] = reloadedObj = new JObject();
                        recordTarget = reloadedObj;
                    }
                }
                var history = new JArray { record };
                if (recordTarget["history"] is JArray priorHistory)
                {
                    foreach (var row in priorHistory)
                    {
                        if (history.Count >= 20) break;
                        if (row is JObject obj && Text(obj, "runId") == targetRunSlot) continue;
                        history.Add(row.DeepClone());
                    }
                }
                recordTarget["history"] = history;
                // If history truncation at 20 evicted a previously resolvable lastRun receipt,
                // clear the evicted cursor so Receipt() remains valid.
                if (priorLastRunHadReceipt && Text(targetState, "lastRun") == priorLastRun
                    && TryFindReceiptRecord(targetState, priorLastRun) == null)
                {
                    targetState.Remove("lastRun");
                }
            }
            if (lane == "wastelandRecruit")
            {
                // Non-victory clears any in-progress career state (matches BookshelfPanelService.as:717);
                // never adds graduates, loot, or currency.
                targetState.Remove("career");
            }
            resultRecord = record;
        }
        else
        {
            // M07: Retiring a settled lastRun cursor preserves existing receipt records and earned assets
            // without fabricating a fake abandoned record or reporting the settled run as abandoned.
            disposition = "settled_cursor_retired";
            resultRecord = existingReceipt?.DeepClone() as JObject;
        }

        // Remove dangling lastRun pointing to targetRunSlot (the child is being quarantined & tombstoned).
        if (Text(targetState, "lastRun") == targetRunSlot)
            targetState.Remove("lastRun");

        // H07 invariant: verify the mutated parent passes full structural receipt/enrollment checks
        // before callers commit or tombstone anything.
        _ = AllReceipts(parentData).ToArray();
        _ = Settled(parentData).ToArray();
        if (!string.IsNullOrEmpty(originSlot))
            _ = Enrollments(originSlot, parentData).ToArray();

        return new BookRunAbandonResult(lane, bookId, routeId, clearedActive, disposition, resultRecord);
    }

    internal static JObject ApplyAbandonedBookRun(JObject parentData, string targetRunSlot, long completedAtMs,
        out string lane, out string bookId, out string routeId, out bool clearedActive)
    {
        var result = ApplyAbandonedBookRun(parentData, null, targetRunSlot, completedAtMs);
        lane = result.Lane;
        bookId = result.BookId;
        routeId = result.RouteId;
        clearedActive = result.ClearedActive;
        return result.Record;
    }

    private static JObject TryFindReceiptRecord(JObject state, string runId)
    {
        if (state == null || string.IsNullOrEmpty(runId)) return null;
        if (state["lastTrialRecord"] is JObject trial && Text(trial, "runId") == runId) return trial;
        return TryFindNonTrialReceipt(state, runId);
    }

    private static JObject TryFindNonTrialReceipt(JObject state, string runId)
    {
        if (state == null || string.IsNullOrEmpty(runId)) return null;
        if (state["history"] is JArray hist)
            foreach (var row in hist.OfType<JObject>())
                if (Text(row, "runId") == runId) return row;
        if (state["routes"] is JObject routes)
            foreach (var route in routes.Properties().Select(p => p.Value).OfType<JObject>())
            {
                if (route["history"] is JArray rh)
                    foreach (var row in rh.OfType<JObject>())
                        if (Text(row, "runId") == runId) return row;
                if (route["reloaded"] is JObject rel && rel["history"] is JArray relh)
                    foreach (var row in relh.OfType<JObject>())
                        if (Text(row, "runId") == runId) return row;
            }
        return null;
    }
}
