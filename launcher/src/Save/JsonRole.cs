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

    private static readonly string[] BookSections = { "bookshelf", "wastelandRecruit" };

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
        Require(matching.Length == 1 && Text(matching[0], "outcome") is "victory" or "failure" or "defeat" or "retreat" or "abandoned");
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

    // Called on a detached copy only. A different identity owns the character
    // and earned records, never the source slot's cleanup or settings receipt.
    internal static JObject Detach(JObject copy)
    {
        // Enrollment enumeration also verifies every lastRun against a unique
        // terminal record. Never "repair" a dangling pointer by removing it.
        if (Enrollments("import", copy).Any()) throw new InvalidDataException("linked_import");
        var ext = Optional(copy, "ext");
        foreach (string key in BookSections)
            Optional(ext, key)?.Remove("lastRun");
        ext?.Remove("settingsReceipt");
        return copy;
    }

    private static bool MatchesBook(string key, JObject role)
    {
        string book = Text(role, "bookId");
        return (key == "wastelandRecruit" ? book == "wasteland-recruit"
                : book is "repair-campus" or "lee-trial" or "cowboy-test" or "cf6-sting")
            && (book != "cf6-sting" || Text(role, "routeId") is "historical" or "type61");
    }

    internal static void ReleaseAbandonedCursor(JObject parent, JObject receipt)
    {
        string key = Text(receipt, "bookId") == "wasteland-recruit" ? "wastelandRecruit" : "bookshelf";
        var state = Optional(Optional(parent, "ext"), key);
        Require(state != null && Optional(state, "active") == null && Receipt(state) == receipt
            && MatchesBook(key, receipt) && Text(receipt, "outcome") == "abandoned"
            && Text(receipt, "reason") is "incomplete" or "debug"
            && SettingsCanonical.Integer(receipt["sp"], 0, 0, true, out _)
            && SettingsCanonical.Integer(receipt["completedAt"], 1, SettingsCanonical.MaxSafeInteger, true, out _)
            && SettingsCanonical.Integer(receipt["elapsedMs"], 0, SettingsCanonical.MaxSafeInteger, true, out _));
        state.Remove("lastRun");
    }

    internal static void VerifySettlement(string origin, JObject receipt, JObject child)
    {
        var run = Optional(Optional(child, "ext"), "bookRun");
        Require(run != null && Text(run, "originSlot") == origin && Text(run, "slot") == Text(receipt, "runId")
            && Text(run, "bookId") != null && Text(run, "bookId") == Text(receipt, "bookId")
            && (Text(run, "bookId") != "cf6-sting" || Text(run, "routeId") is "historical" or "type61"
                && Text(run, "routeId") == Text(receipt, "routeId"))
            && (Text(run, "outcome") == Text(receipt, "outcome")
                || Text(run, "outcome") == "active" && Text(receipt, "outcome") == "abandoned"));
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
        Require(run != null && Text(run, "outcome") is "active" or "victory" or "failure" or "defeat" or "retreat" or "abandoned");
        foreach (var key in new[] { "originSlot", "slot", "bookId", "routeId" })
            Require(JToken.DeepEquals(active[key], run[key]));
        Require(SettingsCanonical.Integer(run["seed"], 1, 2147483646, true, out long seed)
            && seed == (long)active["seed"]);
        Require(SettingsCanonical.Integer(run["startedAt"], 1, SettingsCanonical.MaxSafeInteger, true, out long started));
        bool drift = started != (long)active["startedAt"];
        if (drift)
        {
            // Old first entry rewrote the child's start time. Only reconcile an
            // unconverted v1 pair, never an already-published Host identity.
            Require(legacyPair && started > (long)active["startedAt"]
                && Text(run, "bookId") is "repair-campus" or "lee-trial" or "cowboy-test" or "wasteland-recruit"
                && SettingsCanonical.Integer(active["v"], 1, 1, true, out _)
                && SettingsCanonical.Integer(run["v"], 1, 1, true, out _)
                && JToken.DeepEquals(run["started"], true)
                && SettingsCanonical.Integer(run["clockVersion"], 1, 1, true, out _)
                && SettingsCanonical.Integer(run["playTimeMs"], 0, SettingsCanonical.MaxSafeInteger, true, out _));
            if (Text(run, "bookId") == "wasteland-recruit")
                Require(Text(run, "outcome") == "active"
                    && new[] { active, run }.All(data => JToken.DeepEquals(data["graduate"], false)
                        && JToken.DeepEquals(data["debug"], false)));
        }
        if (Text(run, "bookId") == "wasteland-recruit")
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
                        && SettingsCanonical.Integer(image["experience"], 0, SettingsCanonical.MaxSafeInteger, true, out _));
                    image.Remove("level");
                    image.Remove("experience");
                }
            }
            Require(JsonSaveSnapshot.SameValue(enrolled, actor));
        }
        if (drift) run["startedAt"] = active["startedAt"];
        return run;
    }
}
