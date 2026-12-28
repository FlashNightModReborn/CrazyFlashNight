using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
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
            public string Cmd, Token, Instance, Kind, Target, Destination;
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
                string origin = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
                if (!IsPermanentSlot(origin)) { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_owner"); return; }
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
                    || row["count"]?.Type != JTokenType.Integer || row.Value<int>("count") < 0 || row.Value<int>("count") > 5
                    || !seen.Add(Text(row["name"])))))
                { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_loadout"); return; }
                var skills = parsed["skills"] as JArray ?? new JArray();
                var allowedSkills = new HashSet<string>(new[] { "小跳", "兴奋剂", "铁布衫" }, StringComparer.Ordinal);
                var desiredLevels = new Dictionary<string, int>(StringComparer.Ordinal);
                if (!resume && (skills.Count != 3 || skills.Any(entry => entry is not JObject row
                    || row.Properties().Count() != 2 || Text(row["name"]) == null || !allowedSkills.Contains(Text(row["name"]))
                    || row["level"]?.Type != JTokenType.Integer || row.Value<int>("level") < 0 || row.Value<int>("level") > 10
                    || desiredLevels.ContainsKey(Text(row["name"])))))
                { RejectAndRemember(call, "wastelandRecruitStart", instance, "invalid_skills"); return; }
                if (!resume) foreach (JObject row in skills.Cast<JObject>()) desiredLevels.Add(Text(row["name"]), row.Value<int>("level"));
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
                string origin = CF7Launcher.RagTerminal.AgentSaveContext.CurrentSlotKey;
                if (!IsPermanentSlot(origin)) { RejectAndRemember(call, "wastelandRecruitDelete", instance, "invalid_owner"); return; }
                _activeSlot = origin;
                string target = Text(parsed?["runSlot"]);
                if (!SaveSlotKey.IsValidExisting(target) || !target.StartsWith("bookrun_", StringComparison.Ordinal))
                { RejectAndRemember(call, "wastelandRecruitDelete", instance, "invalid_target"); return; }
                try
                {
                    var enrollment = ResolveRole(origin);
                    var active = enrollment.Snapshot?["ext"]?["wastelandRecruit"]?["active"] as JObject;
                    if (enrollment.Kind != DecisionKind.Snapshot || active == null
                        || Text(active["originSlot"]) != origin || Text(active["slot"]) != target
                        || Text(active["bookId"]) != "wasteland-recruit" || Text(active["outcome"]) != "active")
                    { RejectAndRemember(call, "wastelandRecruitDelete", instance, "invalid_target"); return; }
                    var canonical = new JObject { ["type"] = "panel", ["panel"] = "bookshelf", ["domain"] = "bookshelf",
                        ["cmd"] = "commit", ["callId"] = call, ["panelInstanceId"] = instance,
                        ["payload"] = new JObject { ["v"] = 1, ["token"] = parsed["token"], ["kind"] = "settle", ["target"] = target } };
                    _recruitReplies.Add(call);
                    HandleWebRequest("commit", canonical);
                    if (!_pending.IsKnownWebCallId(call)) _recruitReplies.Remove(call);
                }
                catch (Exception error)
                {
                    LogManager.Log("[Bookshelf] recruit delete resolution failed: " + error.GetType().Name);
                    RejectAndRemember(call, "wastelandRecruitDelete", instance, "save_unavailable");
                }
            }
        }

        internal void HandleLeeWebRequest(string cmd, JObject parsed, Action<string> reply)
        {
            lock (_gate)
            {
                string call = Text(parsed?["callId"]);
                if (call == null || !Id.IsMatch(call) || _pending.IsKnownWebCallId(call)) return;
                _leeReplies[call] = reply;
                if (!IsLeeEnvelope(parsed) || cmd != Text(parsed["cmd"]))
                { RejectAndRemember(call, cmd, Text(parsed?["panelInstanceId"]), "invalid_payload"); return; }
                var canonical = (JObject)parsed.DeepClone(); canonical["panel"] = "bookshelf";
                HandleWebRequest(cmd, canonical);
                if (!_pending.IsKnownWebCallId(call)) _leeReplies.Remove(call);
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

        private JObject CheckpointEnrollment(string origin)
        {
            if (!IsPermanentSlot(origin) || _checkpoints == null || (_automationSlotAdmission != null && !_automationSlotAdmission(origin))) return null;
            var decision = ResolveRole(origin);
            var active = decision.Snapshot?["ext"]?["bookshelf"]?["active"] as JObject;
            return decision.Kind == DecisionKind.Snapshot && Text(active?["originSlot"]) == origin ? active : null;
        }

        internal void CaptureCheckpoint(JObject message, Action<string> respond)
        {
            var body = message?["payload"] as JObject;
            string map = Text(body?["entry"]?["mapId"]);
            var run = body?["snapshot"]?["ext"]?["bookRun"] as JObject;
            string slot = Text(run?["slot"]);
            bool ok = false;
            try
            {
                var active = CheckpointEnrollment(Text(run?["originSlot"]));
                if (active != null && Text(active["slot"]) == slot)
                {
                    bool created = _saves.Archive.StoreCf6Checkpoint(_checkpoints, active, body);
                    ok = true;
                    LogManager.Log("[CF6] checkpoint " + (created ? "stored" : "retained") + " slot=" + slot + " map=" + map);
                }
            }
            catch (Exception ex) { LogManager.Log("[CF6] checkpoint write failed: " + ex.Message); }
            respond?.Invoke(new JObject { ["task"]="cmd", ["action"]="cf6CheckpointReceipt", ["slot"]=slot,
                ["mapId"]=map, ["ok"]=ok }.ToString(Formatting.None));
        }
        private readonly Func<JArray> _catalogSource;
        private readonly Func<string, SolResolveResult> _resolveSource;
        private string _unresolved, _unresolvedKind, _unresolvedTarget, _unresolvedDestination;
        private SettingsRecoveryAdmission _unresolvedSettingsDestination,_unresolvedSettingsRollback;
        private bool _writePending, _disposed;
        private Request _contextObservation;
        private DateTime _contextObservationExpires;
        private bool _contextReadPending;

        // Play closes its Web view before arrival. Continue only the original
        // read-only query so the destination settings owner is actually bound.
        internal void ObservePendingContext()
        {
            lock (_gate)
            {
                var accepted = _contextObservation;
                if (_disposed || accepted == null) return;
                if (_unresolved != accepted.Token || DateTime.UtcNow >= _contextObservationExpires)
                { _contextObservation = null; return; }
                if (_contextReadPending || !_pending.IsReady()) return;
                var read = new Request { Cmd = "query", Token = accepted.Token, Instance = accepted.Instance,
                    Kind = accepted.Kind, Target = accepted.Target, Destination = accepted.Destination,
                    SettingsDestination = accepted.SettingsDestination, SettingsRollback = accepted.SettingsRollback,
                    IsContextObservation = true };
                if (!_pending.TryBegin("context." + Guid.NewGuid().ToString("N"), read, out int fid)) return;
                _contextReadPending = true;
                var payload = new JObject { ["v"] = 1, ["token"] = read.Token,
                    ["reconcileKind"] = read.Kind, ["reconcileTarget"] = read.Target };
                _pending.Send(fid, PanelBridge.BuildFlashCommand("bookshelfQuery", fid, payload).ToString(Formatting.None) + "\0");
            }
        }

        public BookshelfTask(XmlSocketServer socket) : this(() => socket != null && socket.IsClientReady,
            text => socket != null && socket.TrySend(text)) { }
        public BookshelfTask(Func<bool> ready, Func<string, bool> send, int timeoutMs = 15000,
            Func<JArray> catalog = null, Func<string, SolResolveResult> resolve = null)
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
            _checkpoints = string.IsNullOrEmpty(saves?.ProjectRoot) ? null : new Cf6CheckpointStore(saves.ProjectRoot);
        }
        internal void SetSettingsSourceApplied(Action<SettingsRecoveryAdmission> callback) { _settingsSourceApplied=callback; }
        public void SetPostToWeb(Action<string> post) { _post = post; }
        public void SetInvoker(Action<Action> invoke) { _invoke = invoke; }
        internal void SetReturnPresentation(Action<string, JObject> callback) { _returnPresentation = callback; }
        internal bool IsReturning { get { lock (_gate) return _unresolvedKind == "return"; } }
        internal void SetOriginalRevoked(Action callback) { _originalRevoked = callback; }
        private void RevokeOriginal() { _originalInstance = _originalToken = null; _originalRevoked?.Invoke(); }
        private bool IsSupersededViewSnapshot(Request request)
            => request.IsViewSnapshot && !ReferenceEquals(request, _latestViewSnapshot);
        internal bool CanOpenOriginal(string instance, string token)
        {
            lock (_gate) return !_disposed && !_writePending && _unresolved == null && _pending.IsReady()
                && _originalInstance == instance && _originalToken == token && instance != null && token != null;
        }
        public void ClearPending() { lock (_gate) { _latestViewSnapshot = null; RevokeOriginal(); _pending.Clear(); _leeReplies.Clear(); _recruitReplies.Clear(); } }
        public void Dispose() { lock (_gate) { _disposed = true; _latestViewSnapshot = null; RevokeOriginal(); _pending.Dispose(); _leeReplies.Clear(); _recruitReplies.Clear(); } }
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
        private SolResolveResult ResolveRole(string slot) => _resolveSource != null ? _resolveSource(slot)
            : _saves.Archive?.Handoff?.Begin(slot, inGame: true) ?? _saves.Resolver.Resolve(slot, _saves.SwfPath);

        private JArray Catalog()
        {
            if (_catalogSource != null) return _catalogSource();
            var result = new JArray();
            if (_saves == null) return result;
            var names = _saves.Archive.SlotCatalog.ReadAll();
            var slots = new HashSet<string>(names.Keys, StringComparer.Ordinal);
            if (Directory.Exists(_saves.Archive.SavesDir))
                foreach (var path in Directory.GetFiles(_saves.Archive.SavesDir, "*.json"))
                    slots.Add(Path.GetFileNameWithoutExtension(path));
            var handoff = _saves.Archive.Handoff;
            if (handoff != null) slots.UnionWith(handoff.PeerSlots());
            foreach (var slot in slots.Where(IsPermanentSlot).OrderBy(s => s, StringComparer.Ordinal))
            {
                if (_automationSlotAdmission != null && !_automationSlotAdmission(slot)) continue;
                if (_saves.Archive.IsTombstoned(slot) || handoff?.Allowed(slot) == false) continue;
                names.TryGetValue(slot, out var label);
                if (string.IsNullOrEmpty(label) && _saves.Archive.TryLoadShadowSync(slot, out JObject snapshot, out _))
                    label = Text((snapshot["0"] as JArray)?.First);
                result.Add(new JObject { ["slot"] = slot, ["name"] = string.IsNullOrEmpty(label) ? slot : label });
            }
            return result;
        }
        private JObject BuildSlotProfiles(JArray slots, ArchiveTask archive)
        {
            var profiles = new JObject();
            foreach (var row in slots.OfType<JObject>())
            {
                string slot = Text(row["slot"]);
                if (!IsPermanentSlot(slot) || _automationSlotAdmission != null && !_automationSlotAdmission(slot)
                    || archive.IsTombstoned(slot)) continue;

                string displayName = Text(row["name"]);
                string lastPlayedIso = null;
                try { lastPlayedIso = _lastPlayedLookup?.Invoke(slot); }
                catch (Exception) { /* Preference metadata is optional. */ }

                profiles[slot] = SlotProfileReader.ReadProfile(archive.SavesDir, slot,
                    string.IsNullOrEmpty(displayName) ? slot : displayName, lastPlayedIso, archive);
            }
            return profiles;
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
            var expectedFields = isWrite && Text(payload?["target"]) == "wasteland-recruit"
                ? new[] { "v", "token", "kind", "target", "route", "loadout", "skills", "quickSkills" }
                : isWrite ? new[] { "v", "token", "kind", "target" } : new[] { "v", "token" };
            if (!Exact(payload, expectedFields)
                || payload?["v"]?.Type != JTokenType.Integer || payload.Value<int>("v") != 1 || !Token(payload["token"]))
            { RejectAndRemember(callId, cmd, instance, "invalid_payload"); return; }
            var normalized = (JObject)payload.DeepClone();
            lock (_gate)
            {
                if (_writePending || (_unresolved != null && (cmd != "query" || Text(payload["token"]) != _unresolved)))
                { RejectAndRemember(callId, cmd, instance, "reconcile_required"); return; }
                if (!_pending.IsReady()) { RejectAndRemember(callId, cmd, instance, "disconnected"); return; }
                if (_saves == null && _resolveSource == null) { RejectAndRemember(callId, cmd, instance, "save_unavailable"); return; }
                try
                {
                    if (cmd == "snapshot") normalized["slots"] = Catalog();
                    if (cmd == "query" && _unresolved != null)
                    {
                        normalized["reconcileKind"] = _unresolvedKind;
                        normalized["reconcileTarget"] = _unresolvedTarget;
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
                            var active = enrollment.Snapshot?["ext"]?["wastelandRecruit"]?["active"] as JObject;
                            if (enrollment.Kind != DecisionKind.Snapshot || active == null || Text(active["originSlot"]) != _activeSlot
                                || Text(active["slot"]) != target || Text(active["bookId"]) != "wasteland-recruit"
                                || _saves?.SettingsRecovery != null && !_saves.CanMutate(target))
                            { RejectAndRemember(callId, cmd, instance, "checkpoint_unavailable"); return; }
                            var resolved = _resolveSource != null ? _resolveSource(target) : _saves.Resolver.Resolve(target, _saves.SwfPath);
                            if (resolved.Kind != DecisionKind.Snapshot)
                            { RejectAndRemember(callId, cmd, instance, "slot_" + resolved.WireDecision); return; }
                            normalized["snapshot"] = resolved.Snapshot.DeepClone();
                            normalized["runSlot"] = target;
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
                                RejectAndRemember(callId,cmd,instance,"settings_recovery_required");return;
                            }
                            if (_saves?.Archive?.Handoff?.Allowed(target) == false)
                            { RejectAndRemember(callId, cmd, instance, "trial_slot_only"); return; }
                            var resolved = ResolveRole(target);
                            if (kind == "settle" && _automationSlotAdmission != null
                                && !_automationSlotAdmission(Text(resolved.Snapshot?["ext"]?["bookRun"]?["originSlot"])))
                            { RejectAndRemember(callId, cmd, instance, "automation_slot_denied"); return; }
                            if (kind == "settle" && (resolved.Kind == DecisionKind.Empty || resolved.Kind == DecisionKind.Deleted))
                            {
                                normalized["missingRun"] = true;
                            }
                            else
                            {
                                if (resolved.Kind != DecisionKind.Snapshot)
                                { RejectAndRemember(callId, cmd, instance, "slot_" + resolved.WireDecision); return; }
                                normalized["snapshot"] = resolved.Snapshot.DeepClone();
                            }
                        }
                        else { RejectAndRemember(callId, cmd, instance, "invalid_payload"); return; }
                    }
                }
                catch (Exception error)
                {
                    LogManager.Log("[Bookshelf] canonical resolution failed: " + error.GetType().Name);
                    RejectAndRemember(callId, cmd, instance, "save_unavailable"); return;
                }
                var context = new Request { Cmd = cmd, Token = Text(payload["token"]), Instance = instance, IsWrite = isWrite,
                    IsViewSnapshot = cmd == "snapshot" && !_leeReplies.ContainsKey(callId) && !_recruitReplies.Contains(callId),
                    Kind = isWrite ? Text(payload["kind"]) : _unresolvedKind,
                    Target = isWrite ? Text(payload["target"]) : _unresolvedTarget,
                    Destination = isWrite ? Text(normalized["runSlot"]) ?? Text(payload["target"]) : _unresolvedDestination };
                if(!isWrite) { context.SettingsDestination=_unresolvedSettingsDestination;context.SettingsRollback=_unresolvedSettingsRollback; }
                if(isWrite && context.Kind!="settle" && _saves?.SettingsRecovery!=null) {
                    try {
                        context.SettingsDestination=_saves.SettingsRecovery.PrepareReplacement(context.Destination);
                        context.SettingsRollback=_saves.SettingsRecovery.PrepareReplacement(_activeSlot);
                        normalized["settingsAuthority"]=context.SettingsDestination.BootstrapMetadata();
                        normalized["settingsRollbackAuthority"]=context.SettingsRollback.BootstrapMetadata();
                    } catch { RejectAndRemember(callId,cmd,instance,"settings_recovery_required");return; }
                }
                if (!_pending.TryBegin(callId, context, out int fid)) return;
                if (context.IsViewSnapshot) _latestViewSnapshot = context;
                if (isWrite) { RevokeOriginal(); _writePending = true; _unresolved = context.Token; _unresolvedKind = context.Kind;
                    _unresolvedTarget = context.Target; _unresolvedDestination = context.Destination;
                    _unresolvedSettingsDestination=context.SettingsDestination;_unresolvedSettingsRollback=context.SettingsRollback; }
                _pending.Send(fid, PanelBridge.BuildFlashCommand(action, fid, normalized).ToString(Formatting.None) + "\0");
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
            lock (_gate)
            {
                int fid = message?["callId"]?.Type == JTokenType.Integer ? message.Value<int>("callId") : 0;
                if (!_pending.TryComplete(fid, out PanelPendingCall<Request> call)) { respond?.Invoke(null); return; }
                var request = call.Context;
                // Retired reads cannot adopt the active slot or change the original-player lease.
                if (IsSupersededViewSnapshot(request)) { respond?.Invoke(null); return; }
                if (request.IsContextObservation) _contextReadPending = false;
                if (request.IsWrite) _writePending = false;
                bool envelope = message?["v"]?.Type == JTokenType.Integer && message.Value<int>("v") == 1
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
                if (state && phase == "switching" && (request.Kind == "play" || request.Kind == "checkpoint") && _contextObservation == null)
                { _contextObservation = request; _contextObservationExpires = DateTime.UtcNow.AddMinutes(2); }
                if(state) {
                    _activeSlot=Text(message["activeSlot"]);
                    var admission=contextSettings(request,_activeSlot,Text(message["settingsAuthorityOwner"]));
                    if(admission!=null) {
                        Action bind=()=> {
                            _settingsSourceApplied?.Invoke(admission);
                            LogManager.Log("event=bookshelf_settings_bound phase="+phase+" background="+request.IsContextObservation);
                        };
                        if(_invoke==null)bind();else _invoke(bind);
                    }
                }
                bool rejected = envelope && message["success"]?.Type == JTokenType.Boolean && !message.Value<bool>("success")
                    && new[] { "invalid_payload", "stale_token", "context_changed", "busy", "locked", "invalid_target",
                        "save_failed", "transition_rejected", "token_conflict", "config_unavailable" }.Contains(Text(message["error"]));
                if (_unresolved == request.Token && ((state && (phase == "applied" || phase == "expired")) || (request.IsWrite && rejected)))
                { _unresolved = _unresolvedKind = _unresolvedTarget = _unresolvedDestination = null; }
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
                if (state && message.Value<bool>("success") && message.Value<bool>("canSwitch")
                    && !message.Value<bool>("inRun") && (phase == "editing" || phase == "applied")
                    && IsPermanentSlot(Text(message["activeSlot"]))
                    && (request.Kind == "settle" || string.IsNullOrEmpty(Text(message["pendingRun"])))
                    && message["outcomePending"]?.Type == JTokenType.Boolean && !message.Value<bool>("outcomePending"))
                    _saves?.Archive.QueueSettledBookRunCleanup(Text(message["activeSlot"]));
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
                if (state && !message.Value<bool>("inRun") && Text(message["pendingBookId"]) == "cf6-sting"
                    && message.Value<bool>("canSwitch") && (phase == "editing" || phase == "applied"))
                {
                    try
                    {
                        var active = CheckpointEnrollment(_activeSlot);
                        if (active != null && Text(active["slot"]) == Text(message["pendingRun"]))
                            result["checkpoints"] = _checkpoints.List(active);
                    }
                    catch (Exception ex) { LogManager.Log("[CF6] checkpoint list failed: " + ex.Message); }
                }
                result.Remove("slotProfiles");
                if (state && message.Value<bool>("success") && result["slots"] is JArray slotList
                    && _saves?.Archive is ArchiveTask archive && call.WebCallId is string webCallId
                    && !_leeReplies.ContainsKey(webCallId) && !_recruitReplies.Contains(webCallId))
                    result["slotProfiles"] = BuildSlotProfiles(slotList, archive);
                result.Remove("task"); Send(result, call.WebCallId, request.Cmd, request.Instance);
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
        private static SettingsRecoveryAdmission contextSettings(Request request,string slot,string owner)
        {
            foreach(var admission in new[] {request.SettingsDestination,request.SettingsRollback})
                if(admission!=null && admission.Context.Slot==slot && admission.Owner==owner)return admission;
            return null;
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
                    && (Text(result["reason"]) == "debug" || pending && Text(result["reason"]) == "pending"))
                && new[] { "victory", "failure", "defeat", "retreat", "abandoned" }.Contains(Text(result["outcome"]))
                && BoundedInteger(result["elapsedMs"], 86399999) && BoundedInteger(result["completedAt"], 9007199254740991)
                && BoundedInteger(result["sp"], 1000000) && result["debug"]?.Type == JTokenType.Boolean
                && (new[] { "first_clear", "personal_best", "clear", "debug", "incomplete", "recruit_graduated" }.Contains(Text(result["reason"]))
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
            result["requiresReconcile"] = _unresolved != null; result["recoveryToken"] = _unresolved;
            Action<string> sink = _post;
            if (_leeReplies.TryGetValue(call, out var leeSink))
            { _leeReplies.Remove(call); result["panel"] = "intelligence"; sink = leeSink; }
            if (_recruitReplies.Remove(call)) result["panel"] = result["domain"] = "tasks";
            string text = result.ToString(Formatting.None);
            Action send = () => { if (!_disposed) sink?.Invoke(text); };
            if (_invoke == null) send(); else _invoke(send);
        }
        private static string Text(JToken value) => value?.Type == JTokenType.String ? value.Value<string>() : null;
        private static bool Token(JToken value) => Text(value) is string token && token.StartsWith("bookshelf.", StringComparison.Ordinal) && Id.IsMatch(token);
        private static bool Exact(JObject value, params string[] keys) => value != null && value.Count == keys.Length && keys.All(k => value.Property(k) != null);
    }
}
