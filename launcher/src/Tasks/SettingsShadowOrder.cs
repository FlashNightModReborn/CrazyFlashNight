using System;
using System.Threading.Tasks;
using CF7Launcher.Save;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks
{
    // A settings flush sends archive/shadow BEFORE settings_response on the same socket.
    // Keep that one message in its original Archive FIFO position while the separate
    // authority worker confirms the matching operation. A shadow never confirms a write.
    internal sealed class SettingsShadowOrder
    {
        private const int MaxWaitMs = 1500;
        private readonly object sync = new();
        private readonly SettingsWriteJournal journal;
        private readonly Func<int> generation;
        private string binding, slot, context, owner;
        private int boundGeneration;
        private long lastCall = -1;
        private bool closed;
        private Attempt latest;
#if CF7_TEST_SEAMS
        internal Action WaitingForTests { get; set; }
#endif

        internal sealed class Attempt
        {
            internal readonly JObject Root;
            internal readonly TaskCompletionSource<bool> Confirmed =
                new(TaskCreationOptions.RunContinuationsAsynchronously);
            internal Attempt(JObject root) { Root = (JObject)root.DeepClone(); }
            internal string Id => (string)Root["currentAttempt"]["saveAttemptId"];
        }

        internal sealed record Arrival(string Binding, int Generation, Attempt Write, bool Pending, bool Stale)
        {
            internal string Path, Original;
        }

        internal SettingsShadowOrder(SettingsWriteJournal journal, Func<int> generation)
        {
            this.journal = journal;
            this.generation = generation;
        }

        internal void Bind(string key, SettingsRecoveryAdmission admission)
        {
            lock (sync)
            {
                latest?.Confirmed.TrySetResult(false);
                latest = null;
                binding = key;
                context = admission.Context.ContextId;
                slot = admission.Context.Slot;
                owner = admission.Owner;
                int current = generation();
                if (boundGeneration != current) lastCall = -1;
                boundGeneration = current;
            }
        }

        internal bool Dispatch(string key, JObject root)
        {
            lock (sync)
            {
                if (closed || binding != key || generation() != boundGeneration
                    || (string)root["slot"] != slot || (string)root["contextId"] != context
                    || (string)root["saveOwnerId"] != owner
                    || (string)root["currentAttempt"]["dispatchPhase"] != "Dispatching") return false;
                latest?.Confirmed.TrySetResult(false);
                latest = new Attempt(root);
                return true;
            }
        }

        // Called only by the serial authority worker after validating the live reply and
        // writing the journal. Never wait for the overlay/UI thread to deliver a response.
        internal void Settle(string key, string attempt, JObject record)
        {
            lock (sync)
            {
                if (binding != key || latest == null || latest.Id != attempt) return;
                latest.Confirmed.TrySetResult(IsConfirmed(latest, record));
            }
        }

        internal void Close()
        {
            lock (sync)
            {
                closed = true;
                latest?.Confirmed.TrySetResult(false);
            }
        }

        // This runs inline on ingress. ServerManager.sendTaskWithCallback increments
        // callId per VM, independently of the host's settings-response correlation IDs.
        internal Arrival Capture(JObject message)
        {
            if (message?["payload"] is not JObject payload || payload["op"]?.Type != JTokenType.String || (string)payload["op"] != "shadow"
                || payload["userEdit"]?.Type == JTokenType.Boolean && (bool)payload["userEdit"]) return null;
            lock (sync)
            {
                int current = generation();
                bool stale = closed || binding != null && current != boundGeneration;
                var name = payload["slot"]?.Type == JTokenType.String ? (string)payload["slot"] : null;
                // A Windows filename alias must not enter through a second journal context.
                if (name != slot && string.Equals(name, slot, StringComparison.OrdinalIgnoreCase)) stale = true;
                var write = name == slot ? latest : null;
                bool pending = write != null && !write.Confirmed.Task.IsCompleted;
                if (message["callId"] != null || pending)
                {
                    if (!SettingsCanonical.Integer(message["callId"], 0, SettingsCanonical.MaxSafeInteger, false, out long id)
                        || id <= lastCall) stale = true;
                    if (!stale) lastCall = id;
                }
                return new Arrival(binding, current, write, pending, stale);
            }
        }

        private static bool Matches(JObject snapshot, Attempt write)
        {
            var root = write.Root;
            if (snapshot["ext"] is not JObject ext || ext["settingsReceipt"] is not JObject receipt
                || receipt.Count != 12
                || !SettingsCanonical.Integer(receipt["schema"], 1, 1, true, out _)
                || !SettingsCanonical.Integer(receipt["digestSchema"], 1, 1, true, out _)
                || !SettingsCanonical.Integer(receipt["revision"], 0, SettingsCanonical.MaxSafeInteger, true, out long revision)
                || revision != (long)root["baseRevision"] + 1
                || !JToken.DeepEquals(receipt["stateToken"], root["targetStateToken"])
                || !JToken.DeepEquals(receipt["saveAttemptId"], root["currentAttempt"]["saveAttemptId"])) return false;
            foreach (string field in new[] { "contextId", "saveOwnerId", "originNamespaceDigest", "sourceAuthorityEpoch",
                "operationToken", "originMutationRequestDigest", "settingsDigest" })
                if (!JToken.DeepEquals(receipt[field], root[field])) return false;
            return SettingsCanonical.TryEncodeRawSave(snapshot, out var canonical)
                && SettingsCanonical.Digest(canonical) == (string)root["settingsDigest"];
        }

        private static bool IsConfirmed(Attempt write, JObject record) =>
            record != null && (string)record["recordId"] == (string)write.Root["recordId"]
            && (string)record["operationToken"] == (string)write.Root["operationToken"]
            && (string)record["currentAttempt"]["saveAttemptId"] == write.Id
            && (string)record["rootOperationState"] == "Confirmed"
            && (string)record["currentAttempt"]["attemptOutcome"] == "Confirmed"
            && (string)record["currentAttempt"]["dispatchPhase"] == "Returned"
            && (long?)record["targetRevision"] == (long)write.Root["baseRevision"] + 1;

        internal bool AwaitConfirmation(Arrival arrival, string name, JObject data, string path, out string error)
        {
            error = "shadow_superseded";
            if (!Current(arrival, name)) return false;
            if (!arrival.Pending)
            {
                // Save-on-close and subsequent gameplay saves may legitimately reuse a
                // confirmed receipt with different progress. They cannot replay a prior
                // operation from this same VM epoch or change the receipt's projection.
                if (arrival.Write != null && arrival.Write.Confirmed.Task.IsCompletedSuccessfully
                    && arrival.Write.Confirmed.Task.Result && data["ext"] is JObject ext
                    && ext["settingsReceipt"] is JObject receipt
                    && (JToken.DeepEquals(receipt["sourceAuthorityEpoch"], arrival.Write.Root["sourceAuthorityEpoch"])
                        || JToken.DeepEquals(receipt["operationToken"], arrival.Write.Root["operationToken"])))
                    return Matches(data, arrival.Write);
                return true;
            }
            error = "settings_recovery_required";
            if (!Matches(data, arrival.Write)) return false;
            arrival.Path = path;
            arrival.Original = RuntimeHandoff.Stamp(path);
            var completion = arrival.Write.Confirmed.Task;
#if CF7_TEST_SEAMS
            WaitingForTests?.Invoke();
#endif
            // No locks held. A timeout fails this callback and leaves the journal and
            // prior file intact; a delayed confirmation cannot schedule a replay.
            return completion.Wait(MaxWaitMs) && completion.Result;
        }

        private bool Current(Arrival arrival, string name)
        {
            lock (sync)
                return !arrival.Stale && arrival.Generation == generation() && arrival.Binding == binding
                    && (name != slot || ReferenceEquals(arrival.Write, latest));
        }

        internal bool CanPublish(Arrival arrival, string name)
        {
            if (arrival.Pending && (RuntimeHandoff.Stamp(arrival.Path) != arrival.Original
                || !IsConfirmed(arrival.Write, journal.Read((string)arrival.Write.Root["contextId"])))) return false;
            return Current(arrival, name);
        }
    }
}
