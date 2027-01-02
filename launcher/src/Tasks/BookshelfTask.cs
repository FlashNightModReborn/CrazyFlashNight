using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using CF7Launcher.Bus;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks
{
    /// <summary>Bookshelf transport and canonical slot resolution. AS2 owns context admission.</summary>
    public sealed class BookshelfTask : IDisposable
    {
        private sealed class Request {
            public string Cmd, Token, Instance, Kind, Target, Destination, Origin;
            public bool IsWrite, IsContextObservation, IsViewSnapshot;
            internal SettingsRecoveryAdmission SettingsDestination,SettingsRollback;
        }
        private static readonly Regex Id = new Regex("^[A-Za-z0-9._~-]{1,128}$");
        private readonly string _runNamespace = Guid.NewGuid().ToString("N");
        private readonly object _gate = new object();
        private readonly PanelPendingCallTracker<Request> _pending;
        private Action<string> _post;
        // Only the exact intelligence endpoint may use this narrow play adapter.
        // Freeze its response lease at dispatch; a later reader cannot receive old writes.
        private readonly Dictionary<string, Action<string>> _leeReplies = new();
        private readonly HashSet<string> _recruitReplies = new(StringComparer.Ordinal);
        private readonly HashSet<string> _inFlightPrepareCalls = new(StringComparer.Ordinal);
        private Action<Action> _backgroundDispatch;
        private long _sessionEpoch;
        private static void DispatchBackground(Action work)
        {
            Task.Run(() =>
            {
                try { work(); }
                catch (Exception ex)
                {
                    LogManager.Log("[Bookshelf] background task faulted: " + SaveFailureClassifier.Classify(ex).SafeLogText);
                }
            });
        }
        internal bool UsesBackgroundDispatch { get { lock (_gate) return _backgroundDispatch != null; } }
        internal void SetBackgroundDispatch(Action<Action> dispatch) { lock (_gate) _backgroundDispatch = dispatch; }
        private string ResolveWastelandOriginSlot()
        {
            string liveSlot = _saves?.Archive?.LastActiveSlot;
            return !string.IsNullOrWhiteSpace(liveSlot)
                ? liveSlot
                : CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
        }
        internal void HandleWastelandRequest(JObject parsed)
        {
            lock (_gate)
            {
                string call = Text(parsed?["callId"]), instance = Text(parsed?["panelInstanceId"]);
                if (call == null || instance == null || !Id.IsMatch(call) || !Id.IsMatch(instance)
                    || _pending.IsKnownWebCallId(call)) return;
                if (Text(parsed?["type"]) != "panel" || Text(parsed?["panel"]) != "tasks"
                    || Text(parsed?["cmd"]) != "wastelandRecruitStart" || !Token(parsed?["token"]))
                { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_payload"); return; }
                string origin = ResolveWastelandOriginSlot();
                if (!IsPermanentSlot(origin))
                {
                    LogManager.Log("[Bookshelf] wastelandRecruitStart rejected: invalid_owner origin=" + (origin ?? "<null>"));
                    RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_owner");
                    return;
                }
                _activeSlot = origin;
                bool resume = parsed["resume"]?.Type == JTokenType.Boolean && parsed.Value<bool>("resume");
                var route = parsed["route"] as JArray;
                if (!resume && (route == null || route.Count != 6 || route.Any(v => Text(v) == null || Text(v).Length > 64)))
                { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_route"); return; }
                var loadout = parsed["loadout"] as JArray ?? new JArray();
                var allowed = new HashSet<string>(new[] { "普通hp药剂", "普通mp药剂", "抗生素", "肾上腺素", "净化药剂" }, StringComparer.Ordinal);
                var seen = new HashSet<string>(StringComparer.Ordinal);
                if (!resume && (loadout.Count > 5 || loadout.Any(entry => entry is not JObject row
                    || row.Properties().Count() != 2 || Text(row["name"]) == null || !allowed.Contains(Text(row["name"]))
                    || !BoundedInteger(row["count"], 5)
                    || !seen.Add(Text(row["name"])))))
                { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_loadout"); return; }
                var skills = parsed["skills"] as JArray ?? new JArray();
                var allowedSkills = new HashSet<string>(new[] { "小跳", "兴奋剂", "铁布衫" }, StringComparer.Ordinal);
                var desiredLevels = new Dictionary<string, int>(StringComparer.Ordinal);
                if (!resume && (skills.Count != 3 || skills.Any(entry => entry is not JObject row
                    || row.Properties().Count() != 2 || Text(row["name"]) == null || !allowedSkills.Contains(Text(row["name"]))
                    || !BoundedInteger(row["level"], 10)
                    || !desiredLevels.TryAdd(Text(row["name"]), row.Value<int>("level")))))
                { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_skills"); return; }
                var quickSkills = parsed["quickSkills"] as JArray ?? new JArray();
                var seenQuick = new HashSet<string>(StringComparer.Ordinal);
                if (!resume && (quickSkills.Count != 12 || quickSkills.Any(value => Text(value) == null
                    || Text(value).Length > 0 && (!desiredLevels.TryGetValue(Text(value), out int level) || level <= 0))
                    || quickSkills.Where(value => Text(value)?.Length > 0).Any(value => !seenQuick.Add(Text(value)))))
                { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_quick_skills"); return; }
                string target = resume ? Text(parsed["runSlot"]) : "wasteland-recruit";
                if (resume && (!SaveSlotKey.IsValidExisting(target) || !target.StartsWith("bookrun_", StringComparison.Ordinal)))
                { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_target"); return; }
                var payload = new JObject { ["v"] = 1, ["token"] = parsed["token"], ["kind"] = resume ? "checkpoint" : "play", ["target"] = target };
                if (!resume) payload["route"] = route.DeepClone();
                if (!resume) payload["loadout"] = loadout.DeepClone();
                if (!resume) payload["skills"] = skills.DeepClone();
                if (!resume) payload["quickSkills"] = quickSkills.DeepClone();
                var canonical = new JObject { ["type"] = "panel", ["panel"] = "bookshelf", ["domain"] = "bookshelf",
                    ["cmd"] = "commit", ["callId"] = call, ["panelInstanceId"] = instance, ["payload"] = payload };
                _recruitReplies.Add(call);
                HandleWebRequest("commit", canonical);
                if (!_pending.IsKnownWebCallId(call)) _recruitReplies.Remove(call);
            }
        }
        internal void HandleWastelandDelete(JObject parsed)
        {
            lock (_gate)
            {
                string call = Text(parsed?["callId"]), instance = Text(parsed?["panelInstanceId"]);
                if (call == null || instance == null || !Id.IsMatch(call) || !Id.IsMatch(instance)
                    || _pending.IsKnownWebCallId(call)) return;
                if (Text(parsed?["type"]) != "panel" || Text(parsed?["panel"]) != "tasks"
                    || Text(parsed?["cmd"]) != "wastelandRecruitDelete" || !Token(parsed?["token"]))
                { RejectAndRemember(call, "wastelandRecruitDelete", instance, "invalid_payload"); return; }
                string origin = ResolveWastelandOriginSlot();
                if (!IsPermanentSlot(origin))
                {
                    LogManager.Log("[Bookshelf] wastelandRecruitDelete rejected: invalid_owner origin=" + (origin ?? "<null>"));
                    RejectAndRemember(call, "wastelandRecruitDelete", instance, "invalid_owner");
                    return;
                }
                _activeSlot = origin;
                string target = Text(parsed?["runSlot"]);
                if (!SaveSlotKey.IsValidExisting(target) || !target.StartsWith("bookrun_", StringComparison.Ordinal))
                { RejectAndRemember(call, "wastelandRecruitDelete", instance, "invalid_target"); return; }
                try
                {
                    var enrollment = ResolveRole(origin);
                    var active = enrollment["ext"]?["wastelandRecruit"]?["active"] as JObject;
                    if (active == null
                        || Text(active["originSlot"]) != origin || Text(active["slot"]) != target
                        || Text(active["bookId"]) != "wasteland-recruit" || Text(active["outcome"]) != "active")
                    { RejectAndRemember(call, "wastelandRecruitDelete", instance, "invalid_target"); return; }
                    var canonical = new JObject { ["type"] = "panel", ["panel"] = "bookshelf", ["domain"] = "bookshelf",
                        ["cmd"] = "commit", ["callId"] = call, ["panelInstanceId"] = instance,
                        ["payload"] = new JObject { ["v"] = 1, ["token"] = parsed["token"], ["kind"] = "settle", ["target"] = target, ["allowAbandonOnGraduateReject"] = true } };
                    _recruitReplies.Add(call);
                    HandleWebRequest("commit", canonical);
                    if (!_pending.IsKnownWebCallId(call)) _recruitReplies.Remove(call);
                }
                catch (Exception error)
                {
                    LogManager.Log("[Bookshelf] recruit delete resolution failed: " + SaveFailureClassifier.Classify(error).SafeLogText);
                    RejectAndRemember(call, "wastelandRecruitDelete", instance, "save_unavailable");
                }
            }
        }

        internal void HandleLeeWebRequest(string cmd, JObject parsed, Action<string> reply)
        {
            lock (_gate)
            {
                string call = Text(parsed?["callId"]);
                if (call == null || !Id.IsMatch(call) || _pending.IsKnownWebCallId(call) || _inFlightPrepareCalls.Contains(call)) return;
                _leeReplies[call] = reply;
                if (!IsLeeEnvelope(parsed) || cmd != Text(parsed["cmd"]))
                { RejectAndRemember(call, cmd, Text(parsed?["panelInstanceId"]), "invalid_payload"); return; }
                var canonical = (JObject)parsed.DeepClone(); canonical["panel"] = "bookshelf";
                HandleWebRequest(cmd, canonical);
                if (!_pending.IsKnownWebCallId(call) && !_inFlightPrepareCalls.Contains(call)) _leeReplies.Remove(call);
            }
        }
        internal static bool IsLeeEnvelope(JObject p)
        {
            if (!Exact(p, "type", "panel", "domain", "cmd", "callId", "panelInstanceId", "payload")
                || Text(p["type"]) != "panel" || Text(p["panel"]) != "intelligence" || Text(p["domain"]) != "bookshelf"
                || Text(p["panelInstanceId"]) is not string instance || !Id.IsMatch(instance)
                || Text(p["callId"]) is not string call || !Id.IsMatch(call)) return false;
            string cmd = Text(p["cmd"]); var payload = p["payload"] as JObject;
            string kind = Text(payload?["kind"]), target = Text(payload?["target"]);
            return (cmd == "snapshot" || cmd == "query" || cmd == "commit")
                && Exact(payload, cmd == "commit" ? new[] {"v", "token", "kind", "target"} : new[] {"v", "token"})
                && payload["v"]?.Type == JTokenType.Integer && payload.Value<int>("v") == 1 && Token(payload["token"])
                && (cmd != "commit"
                    || (kind == "play" && (target == "lee-trial" || target == "cowboy-test"))
                    || (kind == "settle" && SaveSlotKey.IsValidExisting(target)
                        && target.StartsWith("bookrun_", StringComparison.Ordinal)));
        }
        private Action<Action> _invoke;
        private Action<string> _permanentSlotApplied;
        private Func<string, string> _lastPlayedLookup;
        private Action<string, JObject> _returnPresentation;
        private string _lastAppliedToken;
        private string _activeSlot;
        private Func<string, bool> _automationSlotAdmission;
        // Set only by verified isolated-regression composition, before startup.
        internal void SetAutomationSlotAdmission(Func<string, bool> admission)
        {
            lock (_gate)
            {
                if (_automationSlotAdmission != null) throw new InvalidOperationException("automation_scope_already_bound");
                _automationSlotAdmission = admission ?? throw new ArgumentNullException(nameof(admission));
            }
        }
        private Action<SettingsRecoveryAdmission> _settingsSourceApplied;
        private string _originalInstance, _originalToken;
        private Request _latestViewSnapshot;
        private Action _originalRevoked;
        private SaveResolutionContext _saves;
        private Cf6CheckpointStore _checkpoints;

        private static JObject ResolveCheckpointEnrollment(string origin, Cf6CheckpointStore checkpoints,
            Func<string, JObject> resolveSource, ArchiveTask archive, Func<string, bool> admission)
        {
            if (!IsPermanentSlot(origin) || checkpoints == null || (admission != null && !admission(origin))) return null;
            JObject decision = resolveSource != null
                ? resolveSource(origin) ?? throw new InvalidOperationException("save_unavailable")
                : archive != null ? archive.InspectJsonSlot(origin).BusinessData()
                : throw new InvalidOperationException("save_unavailable");
            var active = decision["ext"]?["bookshelf"]?["active"] as JObject;
            return Text(active?["originSlot"]) == origin ? active : null;
        }

        private JObject CheckpointEnrollment(string origin)
            => ResolveCheckpointEnrollment(origin, _checkpoints, _resolveSource, _saves?.Archive, _automationSlotAdmission);

        internal void CaptureCheckpoint(JObject message, Action<string> respond)
        {
            var body = message?["payload"]?.DeepClone() as JObject;
            string map = Text(body?["entry"]?["mapId"]);
            var run = body?["snapshot"]?["ext"]?["bookRun"] as JObject;
            string slot = Text(run?["slot"]);
            string originSlot = Text(run?["originSlot"]);
            Action<Action> dispatch;
            ArchiveTask archive;
            Cf6CheckpointStore checkpoints;
            Func<string, JObject> resolveSource;
            Func<string, bool> admission;
            lock (_gate)
            {
                if (_disposed)
                {
                    respond?.Invoke(new JObject { ["task"] = "cmd", ["action"] = "cf6CheckpointReceipt", ["slot"] = slot,
                        ["mapId"] = map, ["ok"] = false }.ToString(Formatting.None));
                    return;
                }
                dispatch = _backgroundDispatch;
                archive = _saves?.Archive;
                checkpoints = _checkpoints;
                resolveSource = _resolveSource;
                admission = _automationSlotAdmission;
            }
            void Execute()
            {
                bool ok = false;
                try
                {
                    var active = ResolveCheckpointEnrollment(originSlot, checkpoints, resolveSource, archive, admission);
                    if (active != null && Text(active["slot"]) == slot && archive != null)
                    {
                        bool created = archive.StoreCf6Checkpoint(checkpoints, active, body);
                        ok = true;
                        LogManager.Log("[CF6] checkpoint " + (created ? "stored" : "retained") + " slot=" + slot + " map=" + map);
                    }
                }
                catch (Exception ex) { LogManager.Log("[CF6] checkpoint write failed: " + ex.Message); }
                respond?.Invoke(new JObject { ["task"] = "cmd", ["action"] = "cf6CheckpointReceipt", ["slot"] = slot,
                    ["mapId"] = map, ["ok"] = ok }.ToString(Formatting.None));
            }
            if (dispatch == null) Execute(); else dispatch(Execute);
        }
        private readonly Func<JArray> _catalogSource;
        private readonly Func<string, JObject> _resolveSource;
        // The archive FIFO must never wait for the UI lock. Publish one frozen
        // invitation before dispatch and retain it across reconnects.
        private volatile Request _unresolved;

        private Action AuthorizeTransition(string kind, string origin, string target, string operation, bool rollback)
        {
            var request = _unresolved;
            if (request == null || request.Kind == "settle" || request.Kind != kind || request.Origin != origin
                || request.Destination != target || operation != "entry." + request.Token)
                return null;
            var admission = rollback ? request.SettingsRollback : request.SettingsDestination;
            var bind = _settingsSourceApplied;
            if (bind == null || admission?.Allowed != true || admission.Context.Slot != (rollback ? origin : target))
                return null;
            return () => bind(admission);
        }
        private bool _writePending, _disposed;
        private DateTime _contextObservationExpires;
        private bool _contextReadPending;

        // A view can close before the first response. Once dispatch ends, observe
        // the same intent across reconnects without ever issuing a second write.
        internal void ObservePendingContext()
        {
            lock (_gate)
            {
                var accepted = _unresolved;
                if (_disposed || accepted == null || _writePending || _contextReadPending
                    || DateTime.UtcNow >= _contextObservationExpires || !_pending.IsReady()) return;
                var read = new Request { Cmd = "query", Token = accepted.Token, Instance = accepted.Instance,
                    Kind = accepted.Kind, Target = accepted.Target, Destination = accepted.Destination,
                    IsContextObservation = true };
                if (!_pending.TryBegin("context." + Guid.NewGuid().ToString("N"), read, out int fid)) return;
                _contextReadPending = true;
                var payload = new JObject { ["v"] = 1, ["token"] = read.Token,
                    ["reconcileKind"] = read.Kind, ["reconcileTarget"] = read.Target };
                _pending.Send(fid, PanelBridge.BuildFlashCommand("bookshelfQuery", fid, payload).ToString(Formatting.None) + "\0");
            }
        }

        public BookshelfTask(XmlSocketServer socket) : this(() => socket != null && socket.IsClientReady,
            text => socket != null && socket.TrySend(text))
        {
            _backgroundDispatch = DispatchBackground;
        }
        public BookshelfTask(Func<bool> ready, Func<string, bool> send, int timeoutMs = 15000,
            Func<JArray> catalog = null, Func<string, JObject> resolve = null)
        {
            _catalogSource = catalog; _resolveSource = resolve;
            _pending = new PanelPendingCallTracker<Request>(ready, text => {
                try { return send != null && send(text); } catch { return false; }
            }, timeoutMs, Ended);
        }
        public void SetPermanentSlotApplied(Action<string> callback) { _permanentSlotApplied = callback; }
        public void SetLastPlayedLookup(Func<string, string> lookup) { _lastPlayedLookup = lookup; }
        public void SetSaveContext(SaveResolutionContext saves)
        {
            _saves = saves;
            if (saves?.Archive != null) saves.Archive.AuthorizeTransition = AuthorizeTransition;
            _checkpoints = saves?.Archive == null ? null : new Cf6CheckpointStore(saves.Archive.SavesDir);
        }
        internal void SetSettingsSourceApplied(Action<SettingsRecoveryAdmission> callback) { _settingsSourceApplied=callback; }
        public void SetPostToWeb(Action<string> post) { _post = post; }
        public void SetInvoker(Action<Action> invoke) { _invoke = invoke; }
        internal void SetReturnPresentation(Action<string, JObject> callback) { _returnPresentation = callback; }
        internal bool IsReturning { get { lock (_gate) return _unresolved?.Kind == "return"; } }
        internal void SetOriginalRevoked(Action callback) { _originalRevoked = callback; }
        private void RevokeOriginal() { _originalInstance = _originalToken = null; _originalRevoked?.Invoke(); }
        private bool IsSupersededViewSnapshot(Request request)
            => request.IsViewSnapshot && !ReferenceEquals(request, _latestViewSnapshot);
        internal bool CanOpenOriginal(string instance, string token)
        {
            lock (_gate) return !_disposed && !_writePending && _unresolved == null && _pending.IsReady()
                && _originalInstance == instance && _originalToken == token && instance != null && token != null;
        }
        public void ClearPending() { lock (_gate) { _sessionEpoch++; _latestViewSnapshot = null; _inFlightPrepareCalls.Clear(); RevokeOriginal(); _pending.Clear(); _leeReplies.Clear(); _recruitReplies.Clear(); } }
        public void Dispose() { lock (_gate) { _disposed = true; _sessionEpoch++; _unresolved = null; _latestViewSnapshot = null; _inFlightPrepareCalls.Clear(); RevokeOriginal(); _pending.Dispose(); _leeReplies.Clear(); _recruitReplies.Clear(); } }
        internal static JObject BuildOpenData(string source, string extras)
        {
            if (source != "world_bookshelf") return null;
            JObject data;
            try { data = JObject.Parse(extras ?? ""); } catch (JsonException) { return null; }
            bool lee = Exact(data, "token", "view") && Text(data["view"]) == "lee-result";
            if ((!Exact(data, "token") && !lee) || !Token(data["token"])) return null;
            var result = new JObject { ["source"] = source, ["token"] = data["token"] };
            if (lee) result["view"] = "lee-result";
            return result;
        }
        internal static bool IsPermanentSlot(string slot) => SaveSlotKey.IsValidExisting(slot)
            && !slot.StartsWith("bookrun_", StringComparison.OrdinalIgnoreCase);
        private JObject ResolveRole(string slot)
        {
            if (_resolveSource != null) return _resolveSource(slot) ?? throw new InvalidOperationException("save_unavailable");
            var snapshot = IsPermanentSlot(slot)
                ? _saves.Archive.InspectJsonSlot(slot)
                : _saves.Archive.InspectJsonRun(_activeSlot,slot);
            return snapshot.BusinessData();
        }

        private static JArray ReadCatalog(Func<JArray> catalogSource, ArchiveTask archive, Func<string, bool> admission)
        {
            if (catalogSource != null) return catalogSource();
            var rows = archive?.JsonCatalog() ?? new JArray();
            return admission == null ? rows
                : new JArray(rows.OfType<JObject>().Where(row => admission(Text(row["slot"]))));
        }
        private static JObject ReadSlotProfilesSnapshot(JArray slots, ArchiveTask archive,
            Func<string, bool> admission, Func<string, string> lastPlayedLookup)
        {
            var targets = new List<(string Slot, string DisplayName)>();
            foreach (var row in slots.OfType<JObject>())
            {
                string slot = Text(row["slot"]);
                if (!IsPermanentSlot(slot) || (admission != null && !admission(slot))) continue;
                string displayName = Text(row["name"]);
                targets.Add((slot, string.IsNullOrEmpty(displayName) ? slot : displayName));
            }
            return archive.ReadSlotProfiles(targets, lastPlayedLookup);
        }
        public void HandleWebRequest(string cmd, JObject parsed)
        {
            string callId = Text(parsed?["callId"]), instance = Text(parsed?["panelInstanceId"]);
            if (callId == null || !Id.IsMatch(callId) || _pending.IsKnownWebCallId(callId)) return;
            if (Text(parsed["panel"]) != "bookshelf"
                || instance == null || !Id.IsMatch(instance)) { RejectAndRemember(callId, cmd, instance, "invalid_owner"); return; }
            if (parsed["domain"]?.Type != JTokenType.String) { RejectAndRemember(callId, cmd, instance, "unsupported_domain"); return; }
            if (!string.Equals(parsed.Value<string>("domain"), "bookshelf", StringComparison.Ordinal)) { RejectAndRemember(callId, cmd, instance, "unsupported_domain"); return; }
            string action;
            bool isWrite;
            if (!TryResolveCommand(cmd, out action, out isWrite)) { RejectAndRemember(callId, cmd, instance, "unsupported_cmd"); return; }
            var payload = parsed["payload"] as JObject;
            bool allowAbandonOnGraduateReject = isWrite && Text(payload?["kind"]) == "settle"
                && payload["allowAbandonOnGraduateReject"]?.Type == JTokenType.Boolean
                && payload.Value<bool>("allowAbandonOnGraduateReject")
                && _recruitReplies.Contains(callId);
            var expectedFields = isWrite && Text(payload?["target"]) == "wasteland-recruit"
                ? new[] { "v", "token", "kind", "target", "route", "loadout", "skills", "quickSkills" }
                : allowAbandonOnGraduateReject ? new[] { "v", "token", "kind", "target", "allowAbandonOnGraduateReject" }
                : isWrite ? new[] { "v", "token", "kind", "target" } : new[] { "v", "token" };
            if (!Exact(payload, expectedFields)
                || !BoundedInteger(payload?["v"], 1) || payload.Value<int>("v") != 1 || !Token(payload["token"]))
            { RejectAndRemember(callId, cmd, instance, "invalid_payload"); return; }
            var normalized = (JObject)payload.DeepClone();
            void SendNormalizedFlashCommand(int fid)
            {
                _pending.Send(fid, PanelBridge.BuildFlashCommand(action, fid, normalized).ToString(Formatting.None) + "\0");
            }
            if (cmd == "snapshot")
            {
                Request snapshotContext;
                Action<Action> dispatch;
                Func<JArray> catalogSource;
                ArchiveTask archive;
                Func<string, bool> admission;
                long epoch;
                lock (_gate)
                {
                    if (_disposed || _pending.IsKnownWebCallId(callId) || !_inFlightPrepareCalls.Add(callId)) return;
                    if (_writePending || _unresolved != null)
                    {
                        _inFlightPrepareCalls.Remove(callId);
                        RejectAndRemember(callId, cmd, instance, "reconcile_required");
                        return;
                    }
                    if (!_pending.IsReady())
                    {
                        _inFlightPrepareCalls.Remove(callId);
                        RejectAndRemember(callId, cmd, instance, "disconnected");
                        return;
                    }
                    if (_saves == null && _resolveSource == null)
                    {
                        _inFlightPrepareCalls.Remove(callId);
                        RejectAndRemember(callId, cmd, instance, "save_unavailable");
                        return;
                    }
                    snapshotContext = new Request
                    {
                        Cmd = cmd,
                        Token = Text(payload["token"]),
                        Instance = instance,
                        IsWrite = false,
                        IsViewSnapshot = !_leeReplies.ContainsKey(callId) && !_recruitReplies.Contains(callId)
                    };
                    if (snapshotContext.IsViewSnapshot) _latestViewSnapshot = snapshotContext;
                    dispatch = _backgroundDispatch;
                    catalogSource = _catalogSource;
                    archive = _saves?.Archive;
                    admission = _automationSlotAdmission;
                    epoch = _sessionEpoch;
                }
                void CompleteSnapshotDispatch()
                {
                    JArray slots = null;
                    Exception catalogError = null;
                    try
                    {
                        slots = ReadCatalog(catalogSource, archive, admission);
                    }
                    catch (Exception error)
                    {
                        catalogError = error;
                    }
                    lock (_gate)
                    {
                        _inFlightPrepareCalls.Remove(callId);
                        if (_disposed || epoch != _sessionEpoch || IsSupersededViewSnapshot(snapshotContext))
                        {
                            _leeReplies.Remove(callId);
                            _recruitReplies.Remove(callId);
                            return;
                        }
                        if (catalogError != null)
                        {
                            LogManager.Log("[Bookshelf] canonical resolution failed: " + SaveFailureClassifier.Classify(catalogError).SafeLogText);
                            RejectAndRemember(callId, cmd, instance, "save_unavailable");
                            return;
                        }
                        if (_writePending || _unresolved != null)
                        {
                            RejectAndRemember(callId, cmd, instance, "reconcile_required");
                            return;
                        }
                        if (!_pending.IsReady())
                        {
                            RejectAndRemember(callId, cmd, instance, "disconnected");
                            return;
                        }
                        normalized["slots"] = slots;
                        snapshotContext.Origin = _activeSlot;
                        if (!_pending.TryBegin(callId, snapshotContext, out int fid)) return;
                        SendNormalizedFlashCommand(fid);
                    }
                }
                if (dispatch == null) CompleteSnapshotDispatch(); else dispatch(CompleteSnapshotDispatch);
                return;
            }
            lock (_gate)
            {
                if (_disposed || _pending.IsKnownWebCallId(callId) || _inFlightPrepareCalls.Contains(callId)) return;
                if (_writePending || (_unresolved != null && (cmd != "query" || Text(payload["token"]) != _unresolved.Token)))
                { RejectAndRemember(callId, cmd, instance, "reconcile_required"); return; }
                if (!_pending.IsReady()) { RejectAndRemember(callId, cmd, instance, "disconnected"); return; }
                if (_saves == null && _resolveSource == null) { RejectAndRemember(callId, cmd, instance, "save_unavailable"); return; }
                try
                {
                    if (cmd == "query" && _unresolved != null)
                    {
                        normalized["reconcileKind"] = _unresolved?.Kind;
                        normalized["reconcileTarget"] = _unresolved?.Target;
                    }
                    if (isWrite)
                    {
                        string kind = Text(payload["kind"]), target = Text(payload["target"]);
                        if (_automationSlotAdmission != null
                            && (((kind == "switch" || kind == "return") && !_automationSlotAdmission(target))
                                || ((kind == "play" || kind == "checkpoint") && !_automationSlotAdmission(_activeSlot))))
                        { RejectAndRemember(callId, cmd, instance, "automation_slot_denied"); return; }
                        if (kind == "play" && IsPlayableTarget(target))
                            normalized["runSlot"] = "bookrun_" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
                                _runNamespace + ":" + Text(payload["token"])))).Substring(0, 24).ToLowerInvariant();
                        else if (kind == "checkpoint" && SaveSlotKey.IsValidExisting(target)
                            && target.StartsWith("bookrun_", StringComparison.Ordinal))
                        {
                            var enrollment = ResolveRole(_activeSlot);
                            var active = enrollment["ext"]?["wastelandRecruit"]?["active"] as JObject;
                            if (active == null || Text(active["originSlot"]) != _activeSlot
                                || Text(active["slot"]) != target || Text(active["bookId"]) != "wasteland-recruit"
                                || _saves?.SettingsRecovery != null && !_saves.CanMutate(target))
                            { RejectAndRemember(callId, cmd, instance, "checkpoint_unavailable"); return; }
                            var child = ResolveRole(target);
                            var savedRun = child["ext"]?["bookRun"] as JObject;
                            if (Text(savedRun?["slot"]) != target || Text(savedRun["originSlot"]) != _activeSlot
                                || Text(savedRun["bookId"]) != "wasteland-recruit")
                            { RejectAndRemember(callId, cmd, instance, "checkpoint_unavailable"); return; }
                            normalized["snapshot"] = child.DeepClone();
                            // A completed child may outlive the parent reward after a crash.
                            // Resume must settle that exact child, never launch it again.
                            if (Text(savedRun["outcome"]) is "victory" or "failure" or "defeat" or "retreat" or "abandoned")
                                normalized["kind"] = "settle";
                            else if (Text(savedRun["outcome"]) == "active")
                                normalized["runSlot"] = target;
                            else { RejectAndRemember(callId, cmd, instance, "checkpoint_unavailable"); return; }
                        }
                        else if (kind == "checkpoint" && Cf6CheckpointStore.IsMap(target))
                        {
                            var active = CheckpointEnrollment(_activeSlot);
                            if (active == null) { RejectAndRemember(callId, cmd, instance, "checkpoint_unavailable"); return; }
                            JObject entry;
                            try { entry = _checkpoints.Read(active, target); }
                            catch (Exception) { RejectAndRemember(callId, cmd, instance, "checkpoint_unavailable"); return; }
                            normalized["snapshot"] = entry["snapshot"];
                            normalized["entry"] = entry["entry"];
                            normalized["runSlot"] = active["slot"];
                        }
                        else if ((kind == "switch" && IsPermanentSlot(target))
                            || (kind == "return" && IsPermanentSlot(target))
                            || (kind == "settle" && SaveSlotKey.IsValidExisting(target) && target.StartsWith("bookrun_", StringComparison.Ordinal)))
                        {
                            if(_saves?.SettingsRecovery!=null && !_saves.CanMutate(target)) {
                                LogManager.Log("[Bookshelf] commit rejected: settings_recovery_required kind=" + kind + " target=" + target);
                                RejectAndRemember(callId,cmd,instance,"settings_recovery_required");return;
                            }
                            var resolved = ResolveRole(target);
                            if (kind == "settle" && _automationSlotAdmission != null
                                && !_automationSlotAdmission(Text(resolved["ext"]?["bookRun"]?["originSlot"])))
                            { RejectAndRemember(callId, cmd, instance, "automation_slot_denied"); return; }
                            normalized["snapshot"] = resolved.DeepClone();
                        }
                        else { RejectAndRemember(callId, cmd, instance, "invalid_payload"); return; }
                    }
                }
                catch (Exception error)
                {
                    LogManager.Log("[Bookshelf] canonical resolution failed: " + SaveFailureClassifier.Classify(error).SafeLogText);
                    RejectAndRemember(callId, cmd, instance, "save_unavailable"); return;
                }
                var context = new Request { Cmd = cmd, Token = Text(payload["token"]), Instance = instance, IsWrite = isWrite,
                    IsViewSnapshot = cmd == "snapshot" && !_leeReplies.ContainsKey(callId) && !_recruitReplies.Contains(callId),
                    Kind = isWrite ? Text(normalized["kind"]) : _unresolved?.Kind,
                    Target = isWrite ? Text(payload["target"]) : _unresolved?.Target,
                    Destination = isWrite ? Text(normalized["runSlot"]) ?? Text(payload["target"]) : _unresolved?.Destination };
                context.Origin = _activeSlot;
                if(isWrite && context.Kind!="settle" && _saves?.SettingsRecovery!=null) {
                    try {
                        context.SettingsDestination=_saves.SettingsRecovery.PrepareReplacement(context.Destination);
                        context.SettingsRollback=_saves.SettingsRecovery.PrepareReplacement(_activeSlot);
                        normalized["settingsAuthority"]=context.SettingsDestination.BootstrapMetadata();
                        normalized["settingsRollbackAuthority"]=context.SettingsRollback.BootstrapMetadata();
                    } catch (Exception error) {
                        LogManager.Log("[Bookshelf] commit rejected: settings_recovery_required kind=" + context.Kind
                            + " origin=" + (_activeSlot ?? "<null>") + " dest=" + (context.Destination ?? "<null>")
                            + " detail=" + SaveFailureClassifier.Classify(error).SafeLogText);
                        RejectAndRemember(callId,cmd,instance,"settings_recovery_required");return;
                    }
                }
                if (!_pending.TryBegin(callId, context, out int fid)) return;
                if (context.IsViewSnapshot) _latestViewSnapshot = context;
                if (isWrite)
                {
                    RevokeOriginal();
                    _writePending = true;
                    _unresolved = context;
                    _contextObservationExpires = DateTime.UtcNow.AddMinutes(2);
                }
                SendNormalizedFlashCommand(fid);
            }
        }
        private static bool TryResolveCommand(string cmd, out string action, out bool isWrite)
        {
            action = null; isWrite = false;
            switch (cmd)
            {
                case "snapshot": action = "bookshelfSnapshot"; return true;
                case "commit": action = "bookshelfCommit"; isWrite = true; return true;
                case "query": action = "bookshelfQuery"; return true;
                default: return false;
            }
        }
        public void HandleFlashResponse(JObject message, Action<string> respond)
        {
            Action<Action> enrichmentDispatch = null;
            Action enrichmentWork = null;
            lock (_gate)
            {
                int fid = BoundedInteger(message?["callId"], int.MaxValue) ? message.Value<int>("callId") : 0;
                if (!_pending.TryComplete(fid, out PanelPendingCall<Request> call)) { goto Done; }
                var request = call.Context;
                // Retired reads cannot adopt the active slot or change the original-player lease.
                if (IsSupersededViewSnapshot(request)) { goto Done; }
                if (request.IsContextObservation)
                {
                    _contextReadPending = false;
                    if (_unresolved?.Token != request.Token) { goto Done; }
                }
                if (request.IsWrite) _writePending = false;
                bool envelope = BoundedInteger(message?["v"], 1) && message.Value<int>("v") == 1
                    && Text(message["operation"]) == request.Cmd && Text(message["token"]) == request.Token;
                string phase = Text(message?["phase"]);
                bool state = envelope && message["success"]?.Type == JTokenType.Boolean
                    && Text(message["activeSlot"]) != null && Text(message["role"]) != null
                    && message["inRun"]?.Type == JTokenType.Boolean && message["unlocked"]?.Type == JTokenType.Boolean
                    && message["canSwitch"]?.Type == JTokenType.Boolean
                    && new[] { "editing", "switching", "applied", "save_pending", "expired" }.Contains(phase);
                if (state && request.Kind != null)
                {
                    state = Text(message["kind"]) == request.Kind && Text(message["target"]) == request.Target
                        && phase != "editing";
                    if (phase == "applied" && request.Kind != "settle")
                        state = state && Text(message["activeSlot"]) == request.Destination;
                }
                if (state) state = message.Value<bool>("success") == (phase != "expired" && phase != "save_pending");
                if (state && message["nextToken"] != null && Text(message["nextToken"]) != "")
                    state = (phase == "applied" || phase == "expired") && Token(message["nextToken"])
                        && Text(message["nextToken"]) != request.Token;
                if (state && message["exitRequired"] != null)
                    state = message["exitRequired"].Type == JTokenType.Boolean;
                if (state && message["bookId"] != null)
                    state = message.Value<bool>("inRun") ? IsPlayableBook(Text(message["bookId"])) : Text(message["bookId"]) == "";
                if (state && message["pendingBookId"] != null)
                    state = string.IsNullOrEmpty(Text(message["pendingRun"])) ? Text(message["pendingBookId"]) == "" : IsPlayableBook(Text(message["pendingBookId"]));
                if (state && message["routeId"] != null)
                    state = Text(message["bookId"]) == "cf6-sting" ? IsCf6Route(Text(message["routeId"])) : Text(message["routeId"]) == "";
                if (state && message["pendingRouteId"] != null)
                    state = Text(message["pendingBookId"]) == "cf6-sting" ? IsCf6Route(Text(message["pendingRouteId"])) : Text(message["pendingRouteId"]) == "";
                if (state && message["returningRouteId"] != null)
                    state = Text((message["returningResult"] as JObject)?["bookId"]) == "cf6-sting" ? IsCf6Route(Text(message["returningRouteId"])) : Text(message["returningRouteId"]) == "";
                if (state && request.Kind == "play" && message.Value<bool>("inRun")
                    && (request.Target == "cf6-sting.type61" || message["bookId"] != null))
                    state = request.Target == "cf6-sting.type61"
                        ? Text(message["bookId"]) == "cf6-sting" && Text(message["routeId"]) == "type61"
                        : Text(message["bookId"]) == request.Target && (request.Target != "cf6-sting" || message["routeId"] == null || Text(message["routeId"]) == "historical");
                if (state && message["lastTrialRecord"]?.Type != JTokenType.Null && message["lastTrialRecord"] != null)
                    state = message["lastTrialRecord"] is JObject trialRecord
                        && (Text(trialRecord["bookId"]) == "lee-trial" || Text(trialRecord["bookId"]) == "cowboy-test") && ValidResult(trialRecord, false);
                if (state && message["records"] != null) state = ValidRecords(message["records"] as JObject);
                if (state && message["cf6Records"] != null) state = ValidCf6Records(message["cf6Records"] as JObject);
                if (state && message["cf6Type61Records"] != null) state = ValidCf6Records(message["cf6Type61Records"] as JObject);
                if (state && message["returningResult"]?.Type != JTokenType.Null && message["returningResult"] != null)
                    state = ValidResult(message["returningResult"] as JObject, true);
                if (state && message["cf6ReloadRecords"] != null) state = ValidCf6Records(message["cf6ReloadRecords"] as JObject);
                if (state && message["cf6Type61ReloadRecords"] != null) state = ValidCf6Records(message["cf6Type61ReloadRecords"] as JObject);
                if (state) _activeSlot = Text(message["activeSlot"]);
                bool rejected = envelope && message["phase"] == null && message["success"]?.Type == JTokenType.Boolean && !message.Value<bool>("success")
                    && new[] { "invalid_payload", "stale_token", "context_changed", "busy", "locked", "invalid_target",
                        "save_failed", "transition_rejected", "token_conflict", "config_unavailable",
                            "invalid_route", "invalid_loadout", "invalid_skills", "invalid_quick_skills",
                            "level_locked", "insufficient_gold", "settings_recovery_required" }.Contains(Text(message["error"]));
                if (_unresolved?.Token == request.Token && ((state && (phase == "applied" || phase == "expired")) || (request.IsWrite && rejected)))
                { _unresolved = null; }
                if (state && phase == "applied" && (request.Kind == "switch" || request.Kind == "return")
                    && IsPermanentSlot(Text(message["activeSlot"])) && _lastAppliedToken != request.Token)
                {
                    _lastAppliedToken = request.Token;
                    string appliedSlot = Text(message["activeSlot"]);
                    Action publish = () => {
                        try { _permanentSlotApplied?.Invoke(appliedSlot); }
                        catch (Exception error) { LogManager.Log("[Bookshelf] last-played projection failed: " + error.GetType().Name); }
                    };
                    if (_invoke == null) publish(); else _invoke(publish);
                }
                if (state && request.Kind == "return" && _returnPresentation != null)
                {
                    var receipt = (JObject)message.DeepClone();
                    Action presentReturn = () => _returnPresentation(request.Instance, receipt);
                    if (_invoke == null) presentReturn(); else _invoke(presentReturn);
                }
                JObject result = state || rejected ? (JObject)message.DeepClone()
                    : new JObject { ["success"] = false, ["error"] = "malformed_response" };
                if (state && message.Value<bool>("success") && phase == "editing" && request.Cmd == "snapshot"
                    && message.Value<bool>("canSwitch") && !message.Value<bool>("inRun") && _unresolved == null
                    && string.IsNullOrEmpty(Text(message["pendingRun"]))
                    && message["outcomePending"]?.Type == JTokenType.Boolean && !message.Value<bool>("outcomePending"))
                { _originalInstance = request.Instance; _originalToken = request.Token; }
                else RevokeOriginal();
                result.Remove("slotProfiles");
                result.Remove("task");
                bool needsCheckpoints = state && !message.Value<bool>("inRun") && Text(message["pendingBookId"]) == "cf6-sting"
                    && message.Value<bool>("canSwitch") && (phase == "editing" || phase == "applied") && _checkpoints != null;
                // A query can return to editing after reconciliation. Transition replies never need portraits.
                bool needsProfiles = state && phase == "editing" && result["slots"] is JArray
                    && _saves?.Archive != null && call.WebCallId is string webId
                    && !_leeReplies.ContainsKey(webId) && !_recruitReplies.Contains(webId);
                if (!needsCheckpoints && !needsProfiles)
                {
                    Send(result, call.WebCallId, request.Cmd, request.Instance);
                    goto Done;
                }
                enrichmentDispatch = _backgroundDispatch;
                long epoch = _sessionEpoch;
                string activeSlot = _activeSlot;
                string pendingRun = Text(message["pendingRun"]);
                JArray slotList = needsProfiles ? (JArray)result["slots"].DeepClone() : null;
                ArchiveTask archive = _saves?.Archive;
                Cf6CheckpointStore checkpoints = _checkpoints;
                Func<string, JObject> resolveSource = _resolveSource;
                Func<string, bool> admission = _automationSlotAdmission;
                Func<string, string> lastPlayedLookup = _lastPlayedLookup;
                string webCallId = call.WebCallId;
                enrichmentWork = () =>
                {
                    JToken checkpointList = null;
                    if (needsCheckpoints)
                    {
                        try
                        {
                            var active = ResolveCheckpointEnrollment(activeSlot, checkpoints, resolveSource, archive, admission);
                            if (active != null && Text(active["slot"]) == pendingRun)
                                checkpointList = checkpoints.List(active);
                        }
                        catch (Exception ex) { LogManager.Log("[CF6] checkpoint list failed: " + ex.Message); }
                    }
                    JObject profiles = null;
                    if (needsProfiles)
                    {
                        try
                        {
                            profiles = ReadSlotProfilesSnapshot(slotList, archive, admission, lastPlayedLookup);
                        }
                        catch (Exception ex)
                        {
                            if (!(ex is ObjectDisposedException))
                                LogManager.Log("[Bookshelf] slot profile build failed: " + SaveFailureClassifier.Classify(ex).SafeLogText);
                        }
                    }
                    lock (_gate)
                    {
                        if (_disposed || epoch != _sessionEpoch || IsSupersededViewSnapshot(request))
                        {
                            _leeReplies.Remove(webCallId);
                            _recruitReplies.Remove(webCallId);
                            return;
                        }
                        if (checkpointList != null) result["checkpoints"] = checkpointList;
                        if (profiles != null) result["slotProfiles"] = profiles;
                        Send(result, webCallId, request.Cmd, request.Instance);
                    }
                };
                Done:;
            }
            if (enrichmentWork != null)
            {
                if (enrichmentDispatch == null) enrichmentWork();
                else enrichmentDispatch(enrichmentWork);
            }
            respond?.Invoke(null);
        }
        private void Ended(PanelPendingCall<Request> call, PanelPendingCallEndReason reason)
        {
            lock (_gate)
            {
                if (IsSupersededViewSnapshot(call.Context)) return;
                if (call.Context.IsContextObservation) _contextReadPending = false;
                if (call.Context.IsWrite) _writePending = false;
                RevokeOriginal();
                if (reason != PanelPendingCallEndReason.Cleared)
                    Send(new JObject { ["success"] = false, ["error"] = reason == PanelPendingCallEndReason.Timeout ? "timeout" : "disconnected" },
                        call.WebCallId, call.Context.Cmd, call.Context.Instance);
            }
        }
        private static bool IsPlayableBook(string bookId) => bookId == "repair-campus" || bookId == "lee-trial" || bookId == "cowboy-test" || bookId == "cf6-sting" || bookId == "wasteland-recruit";
        private static bool IsPlayableTarget(string target) => IsPlayableBook(target) || target == "cf6-sting.type61";
        private static bool IsCf6Route(string route) => route == "historical" || route == "type61";
        private static bool BoundedInteger(JToken value, long maximum)
            => value?.Type == JTokenType.Integer && long.TryParse(value.ToString(), out long number) && number >= 0 && number <= maximum;
        private static bool ValidResult(JObject result, bool pending)
        {
            if (result == null || !Exact(result, "runId", "bookId", "outcome", "elapsedMs", "completedAt", "sp", "reason", "debug")) return false;
            return Text(result["runId"]) is string run && SaveSlotKey.IsValidExisting(run)
                && IsPlayableBook(Text(result["bookId"]))
                && (Text(result["bookId"]) != "cf6-sting" || BoundedInteger(result["sp"], 0))
                && ((Text(result["bookId"]) != "lee-trial" && Text(result["bookId"]) != "cowboy-test") || BoundedInteger(result["sp"], 0)
                    && result["debug"]?.Type == JTokenType.Boolean && result.Value<bool>("debug")
                    && (Text(result["reason"]) == "debug"
                        || (Text(result["reason"]) == "recovery_abandoned" && Text(result["outcome"]) == "abandoned")
                        || pending && Text(result["reason"]) == "pending"))
                && new[] { "victory", "failure", "defeat", "retreat", "abandoned" }.Contains(Text(result["outcome"]))
                && BoundedInteger(result["elapsedMs"], 86399999) && BoundedInteger(result["completedAt"], 9007199254740991)
                && BoundedInteger(result["sp"], 1000000) && result["debug"]?.Type == JTokenType.Boolean
                && (new[] { "first_clear", "personal_best", "clear", "debug", "incomplete", "recruit_graduated" }.Contains(Text(result["reason"]))
                    || (Text(result["reason"]) == "recovery_abandoned" && Text(result["outcome"]) == "abandoned" && result.Value<int>("sp") == 0)
                    || pending && Text(result["reason"]) == "pending" && result.Value<int>("sp") == 0);
        }
        private static bool ValidRecords(JObject records)
            => records != null && Exact(records, "bestMs", "clears", "history")
                && BoundedInteger(records["bestMs"], 86399999) && BoundedInteger(records["clears"], 9007199254740991)
                && records["history"] is JArray history && history.Count <= 20 && history.All(r => ValidResult(r as JObject, false))
                && history.Select(r => Text(r["runId"])).Distinct(StringComparer.Ordinal).Count() == history.Count;
        private static bool ValidCf6Records(JObject records)
            => ValidRecords(records) && ((JArray)records["history"]).All(r => Text(r["bookId"]) == "cf6-sting");
        private void RejectAndRemember(string call, string cmd, string instance, string error)
        { if (_pending.TryRememberRejected(call)) Send(new JObject { ["success"] = false, ["error"] = error }, call, cmd, instance); }
        private void Send(JObject result, string call, string cmd, string instance)
        {
            result["type"] = "panel_resp"; result["panel"] = result["domain"] = "bookshelf";
            result["callId"] = call; result["cmd"] = cmd; result["panelInstanceId"] = instance;
            result["requiresReconcile"] = _unresolved != null; result["recoveryToken"] = _unresolved?.Token;
            Action<string> sink = _post;
            if (_leeReplies.TryGetValue(call, out var leeSink))
            { _leeReplies.Remove(call); result["panel"] = "intelligence"; sink = leeSink; }
            if (_recruitReplies.Remove(call) || cmd is "wastelandRecruitStart" or "wastelandRecruitDelete") result["panel"] = result["domain"] = "tasks";
            string text = result.ToString(Formatting.None);
            Action send = () => { if (!_disposed) sink?.Invoke(text); };
            if (_invoke == null) send(); else _invoke(send);
        }
        private static string Text(JToken value) => value?.Type == JTokenType.String ? value.Value<string>() : null;
        private static bool Token(JToken value) => Text(value) is string token && token.StartsWith("bookshelf.", StringComparison.Ordinal) && Id.IsMatch(token);
        private static bool Exact(JObject value, params string[] keys) => value != null && value.Count == keys.Length && keys.All(k => value.Property(k) != null);
    }
}
