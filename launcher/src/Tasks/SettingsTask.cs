using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using CF7Launcher.Bus;
using CF7Launcher.Config;
using CF7Launcher.Diagnostic;
using CF7Launcher.Guardian;
using CF7Launcher.Save;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace CF7Launcher.Tasks
{
    /// <summary>
    /// settings domain 的严格 WebView2↔Flash 桥。游戏设置与键位仍由 AS2 判定；
    /// Launcher 偏好由本任务本地落盘，并按精确 panel instance 回包。
    /// </summary>
    public sealed partial class SettingsTask : IDisposable
    {
        private sealed class PendingRequest
        {
            public string WebCmd;
            public string PanelInstanceId;
            public bool IsWrite;
            public int ReconcileEpoch;
            internal AuthorityCall Authority;
        }

        private const int DefaultTimeoutMs = 10000;
        private static readonly Regex ValidOpaque =
            new Regex("^[A-Za-z0-9._~-]{1,160}$", RegexOptions.Compiled);
        private static readonly string[] KeyIds = new[]
        {
            "上键", "下键", "左键", "右键", "A键", "B键", "C键",
            "键1", "键2", "键3", "键4", "键5",
            "药剂组切换键",
            "快捷物品栏键1", "快捷物品栏键2", "快捷物品栏键3", "快捷物品栏键4",
            "快捷技能栏键1", "快捷技能栏键2", "快捷技能栏键3", "快捷技能栏键4",
            "快捷技能栏键5", "快捷技能栏键6", "快捷技能栏键7", "快捷技能栏键8",
            "快捷技能栏键9", "快捷技能栏键10", "快捷技能栏键11", "快捷技能栏键12",
            "切换武器键", "互动键", "武器技能键", "飞行键", "武器变形键", "奔跑键", "组合键"
        };

        private readonly Func<string, bool> _trySend;
        internal delegate bool GenerationWriter(string wire, int generation, out bool writeStarted);
        private GenerationWriter _sendForGeneration;
#if CF7_TEST_SEAMS
        internal void SetGenerationWriterForTests(GenerationWriter writer) => _sendForGeneration = writer;
#endif
        private readonly UserPrefs _userPrefs;
        private readonly Func<bool> _savePrefs;
        private readonly PanelPendingCallTracker<PendingRequest> _pendingCalls;
        private readonly object _lock = new object();
        private Action<string> _postToWeb;
        private Action<Action> _invokeOnUI;
        private Action<string, JToken> _hostPreferenceApplied;
        private Func<int, int, JObject> _hitNumberLedgerProvider;
        private string _performanceReportRoot;
        private JObject _entryGraphics;
        private bool _exportingReport;
        private Action _panelLifecycleEnded;
        private string _panelInstanceId;
        private string _lastClosedPanelInstanceId;
        private bool _actionPending;
        private bool _actionNeedsSnapshot;
        private int _reconcileEpoch;
        private JArray _lastProjectedKeys;
        private bool _disposed;

        public SettingsTask(XmlSocketServer socket, UserPrefs userPrefs)
            : this(
                delegate { return socket != null && socket.IsClientReady; },
                delegate(string payload) { return socket != null && socket.TrySend(payload); },
                userPrefs,
                delegate { return userPrefs != null && userPrefs.Save(); })
        {
            _connectionGeneration = () => socket?.CurrentGeneration ?? 0;
            if (socket != null) _sendForGeneration = socket.TrySendIfGen;
        }

        public SettingsTask(
            Func<bool> isClientReady,
            Func<string, bool> trySend,
            UserPrefs userPrefs,
            Func<bool> savePrefs,
            int timeoutMs = DefaultTimeoutMs)
        {
            _trySend = trySend ?? delegate { return false; };
            _userPrefs = userPrefs;
            _savePrefs = savePrefs ?? delegate { return false; };
            _pendingCalls = new PanelPendingCallTracker<PendingRequest>(
                isClientReady,
                _trySend,
                timeoutMs,
                HandlePendingEnded);
        }

        public string PanelInstanceId
        {
            get { lock (_lock) return _panelInstanceId; }
        }

        public void SetPostToWeb(Action<string> post) { _postToWeb = post; }
        internal void SetPerformanceReportRoot(string projectRoot) => _performanceReportRoot = projectRoot;
        public void SetInvoker(Action<Action> invoker) { _invokeOnUI = invoker; }
        public void SetHostPreferenceApplied(Action<string, JToken> callback)
        {
            _hostPreferenceApplied = callback;
        }

        public void SetHitNumberLedgerProvider(Func<int, int, JObject> provider)
        {
            _hitNumberLedgerProvider = provider;
        }

        public void SetPanelLifecycleEnded(Action callback)
        {
            _panelLifecycleEnded = callback;
        }

        public bool BindPanelInstance(string panelInstanceId)
        {
            if (!IsOpaque(panelInstanceId)) return false;
            string previousInstance;
            lock (_lock)
            {
                if (string.Equals(_panelInstanceId, panelInstanceId, StringComparison.Ordinal))
                    return true;
                previousInstance = _panelInstanceId;
                _pendingCalls.Clear();
                _panelInstanceId = panelInstanceId;
                _entryGraphics = null;
                _lastClosedPanelInstanceId = null;
                _actionPending = false;
            }
            if (IsOpaque(previousInstance))
            {
                NotifyPanelLifecycleEnded();
                if (_pendingCalls.IsReady()) SendPanelClosedToFlash();
            }
            return true;
        }

        public bool HandleAuthoritativePanelClosed(string panelInstanceId)
        {
            bool shouldRestorePreview = false;
            lock (_lock)
            {
                if (IsOpaque(panelInstanceId)
                    && string.Equals(_lastClosedPanelInstanceId, panelInstanceId, StringComparison.Ordinal))
                    return true;
                if (!IsOpaque(panelInstanceId)
                    || !string.Equals(_panelInstanceId, panelInstanceId, StringComparison.Ordinal))
                    return false;
                _pendingCalls.Clear();
                _panelInstanceId = null;
                _lastClosedPanelInstanceId = panelInstanceId;
                _actionPending = false;
                shouldRestorePreview = true;
            }
            if (shouldRestorePreview)
            {
                NotifyPanelLifecycleEnded();
                if (_pendingCalls.IsReady()) SendPanelClosedToFlash();
            }
            return true;
        }

        private void NotifyPanelLifecycleEnded()
        {
            try { _panelLifecycleEnded?.Invoke(); }
            catch (Exception error)
            {
                LogManager.Log("[SettingsTask] panel lifecycle cleanup failed: " + error.Message);
            }
        }

        public void HandleWebRequest(string cmd, JObject parsed)
        {
            string callId = parsed != null ? parsed.Value<string>("callId") : null;
            string requestedInstance = parsed != null
                ? parsed.Value<string>("panelInstanceId") : null;
            if (!IsOpaque(callId)) return;
            if (!string.Equals(
                parsed.Value<string>("domain"), "settings", StringComparison.Ordinal))
            {
                RejectAndRemember(callId, cmd, requestedInstance, "unsupported_domain");
                return;
            }
            string bound;
            lock (_lock) bound = _panelInstanceId;
            if (!IsOpaque(bound)
                || !string.Equals(bound, requestedInstance, StringComparison.Ordinal))
            {
                RejectAndRemember(callId, cmd, requestedInstance, "panel_instance_expired");
                return;
            }
            JObject payload = parsed["payload"] as JObject;
            if (cmd == "export_performance")
            {
                if (!_pendingCalls.TryRememberRejected(callId)) return;
                ExportPerformance(callId, requestedInstance, payload);
                return;
            }
            if (string.Equals(cmd, "hit_number_ledger", StringComparison.Ordinal))
            {
                if (!_pendingCalls.TryRememberRejected(callId)) return;
                HandleHitNumberLedger(callId, requestedInstance, payload);
                return;
            }
            if (string.Equals(cmd, "host_set", StringComparison.Ordinal))
            {
                if (!_pendingCalls.TryRememberRejected(callId)) return;
                HandleHostSet(callId, requestedInstance, payload);
                return;
            }

            string action;
            bool isWrite;
            if (!TryResolveCommand(cmd, out action, out isWrite))
            {
                RejectAndRemember(callId, cmd, requestedInstance, "unsupported_cmd");
                return;
            }
            JArray baselineKeys;
            bool backendV2;
            lock (_lock)
            {
                baselineKeys = _lastProjectedKeys != null ? (JArray)_lastProjectedKeys.DeepClone() : null;
                backendV2 = _backendV2;
            }
            JObject normalized;
            if (!TryNormalizePayload(cmd, payload, baselineKeys, out normalized))
            {
                RejectAndRemember(callId, cmd, requestedInstance, "invalid_payload");
                return;
            }
            if (!_pendingCalls.IsReady())
            {
                RejectAndRemember(callId, cmd, requestedInstance, "disconnected");
                return;
            }
            // Freeze at the first read, before waiting for Flash. Reconcile and local
            // preference changes must not replace gameplay data with paused frames.
            if (cmd is "snapshot" or "reconcile")
            {
                lock (_lock)
                    if (!_disposed && _panelInstanceId == requestedInstance)
                        _entryGraphics ??= GraphicsLaunch.Snapshot();
            }
            // Web 的输入版本与 Flash 的写入协议分开。绑定前只允许兼容读、恢复试听及独立动作。
            if (RequiresAuthority(cmd) || (backendV2 && cmd is "snapshot" or "cancel"))
            {
                HandleAuthorityRequest(callId, cmd, requestedInstance, action, normalized);
                return;
            }

            int fid;
            lock (_lock)
            {
                if (_pendingCalls.IsKnownWebCallId(callId)) return;
                if (isWrite && (_actionNeedsSnapshot || HasUnresolvedAuthority))
                {
                    if (!_pendingCalls.TryRememberRejected(callId)) return;
                    JObject response = BuildError(callId, cmd, requestedInstance,
                        "reconcile_required");
                    response["requiresReconcile"] = true;
                    PostToWeb(response.ToString(Formatting.None));
                    return;
                }
                if (isWrite && (_actionPending || _authorityBusy))
                {
                    if (!_pendingCalls.TryRememberRejected(callId)) return;
                    RespondError(callId, cmd, requestedInstance, "busy");
                    return;
                }
                if (!_pendingCalls.TryBegin(
                    callId,
                    new PendingRequest
                    {
                        WebCmd = cmd,
                        PanelInstanceId = requestedInstance,
                        IsWrite = isWrite,
                        ReconcileEpoch = _reconcileEpoch
                    },
                    out fid)) return;
                if (isWrite)
                {
                    _actionPending = true;
                }
            }

            JObject flashMessage = PanelBridge.BuildFlashCommand(action, fid, normalized);
            string json = flashMessage.ToString(Formatting.None);
            LogManager.Log("[SettingsTask] -> Flash cmd=" + cmd + " fid=" + fid);
            _pendingCalls.Send(fid, json + "\0");
        }

        public void HandleFlashResponse(JObject msg, Action<string> respond)
        {
            int fid = ReadResponseCorrelationNoThrow(msg);
            if(HandleAuthorityResponse(fid,msg)) { respond?.Invoke(null);return; }
            PanelPendingCall<PendingRequest> pendingCall;
            PanelPendingCall<PendingRequest> observedCall;
            PendingRequest entry;
            bool malformed;
            bool snapshotStillRequiresReconcile;
            if (!_pendingCalls.TryPeek(fid, out observedCall) || observedCall.Context.Authority != null) {
                if (respond != null) respond(null);
                return;
            }
            var parsed = ParseFlashResponseNoThrow(msg, observedCall.Context.WebCmd);
            lock (_lock)
            {
                if (!_pendingCalls.TryCompleteExact(fid, observedCall, out pendingCall))
                {
                    if (respond != null) respond(null);
                    return;
                }
                entry = pendingCall.Context;
                if (entry.IsWrite) _actionPending = false;
                malformed = parsed.Malformed;
                if (entry.IsWrite && (malformed || parsed.RequiresReconcile))
                    RequireActionSnapshotLocked();
                else if (!malformed && entry.WebCmd == "snapshot"
                    && entry.ReconcileEpoch == _reconcileEpoch
                    && parsed.Success
                    && _actionNeedsSnapshot)
                    _actionNeedsSnapshot = false;
                snapshotStillRequiresReconcile = entry.WebCmd == "snapshot"
                    && _actionNeedsSnapshot;
            }

            JObject web;
            if (malformed)
            {
                web = BuildError(pendingCall.WebCallId, entry.WebCmd,
                    entry.PanelInstanceId, "malformed_response");
                if (entry.IsWrite)
                {
                    web["requiresReconcile"] = true;
                }
            }
            else
            {
                web = parsed.Response;
                web.Remove("task");
                web["type"] = "panel_resp";
                web["panel"] = "settings";
                web["domain"] = "settings";
                web["cmd"] = entry.WebCmd;
                web["callId"] = pendingCall.WebCallId;
                web["panelInstanceId"] = entry.PanelInstanceId;
                if (entry.WebCmd == "snapshot" && web.Value<bool?>("success") == true)
                {
                    web["hostPrefs"] = BuildHostPrefs();
                    web["writeAdmission"] = "blocked_by_context";
                }
            }
            // A snapshot issued before the current unknown-write epoch is useful only as
            // diagnostics.  Tell the current/replacement Web document that it must not
            // unlock or present the write controls until a later snapshot crosses the
            // Host epoch gate.
            if (snapshotStillRequiresReconcile)
                web["requiresReconcile"] = true;
            PostToWeb(web.ToString(Formatting.None));
            if (respond != null) respond(null);
        }

        public void ClearPending()
        {
            lock (_lock)
            {
                _pendingCalls.Clear();
                _panelInstanceId = null;
                _actionPending = false;
                _lastProjectedKeys = null;
            }
        }

        public void Dispose()
        {
            lock (_lock)
            {
                if (_disposed) return;
                _disposed = true;
                _pendingCalls.Dispose();
                _authorityCalls.Clear();
                ClearAuthorityControl();
                _panelInstanceId = null;
                _actionPending = false;
                _actionNeedsSnapshot = false;
                _reconcileEpoch = 0;
            }
        }

        private void HandleHostSet(string callId, string instanceId, JObject payload)
        {
            string key;
            JToken value;
            if (_userPrefs == null || payload == null
                || !HasExactProperties(payload, "v", "key", "value")
                || !IsVersionOne(payload["v"])
                || payload["key"].Type != JTokenType.String)
            {
                RespondError(callId, "host_set", instanceId,
                    _userPrefs == null ? "host_prefs_unavailable" : "invalid_payload");
                return;
            }
            key = payload.Value<string>("key");
            value = payload["value"];
            JToken normalized;
            lock (_lock) {
            // Snapshot readers must not observe half a performance/undo group,
            // including the interval while its local durable write can still fail.
            bool oldIntro = _userPrefs.IntroEnabled;
            bool oldSfx = _userPrefs.SfxEnabled;
            bool oldAmbient = _userPrefs.AmbientEnabled;
            bool oldTutorials = _userPrefs.TutorialsAutoOpen;
            bool oldReducedPresentation = _userPrefs.ReducedPresentation;
            bool oldCas = _userPrefs.CasEnabled;
            bool oldMotionFeedback = _userPrefs.MotionFeedbackEnabled;
            string oldGpu = _userPrefs.GpuPreference;
            bool oldMonitor = _userPrefs.DisplayMonitorEnabled;
            double oldScale = _userPrefs.UiFontScale;
            string oldMap = _userPrefs.MapDisplayPreference;
            string oldHudMotionMode = _userPrefs.HudMotionMode;
            string oldFire = _userPrefs.MouseFireMode, oldTurn = _userPrefs.MouseTurnMode;
            bool oldSwap = _userPrefs.MouseSwap;
            bool oldDisableHitTurn = _userPrefs.DisableHitTurn;
            string oldHitNumberMode = _userPrefs.HitNumberMode;
            int oldHitNumberWorldRowLimit = _userPrefs.HitNumberWorldRowLimit;
            var oldPerformance = _userPrefs.Performance;
            var oldPreviousPerformance = _userPrefs.PreviousPerformance;
            if (!TryApplyHostPreference(key, value, out normalized))
            {
                RespondError(callId, "host_set", instanceId, "bad_value");
                return;
            }
            bool saved = false;
            try { saved = _savePrefs(); } catch { saved = false; }
            if (!saved)
            {
                _userPrefs.IntroEnabled = oldIntro;
                _userPrefs.SfxEnabled = oldSfx;
                _userPrefs.AmbientEnabled = oldAmbient;
                _userPrefs.TutorialsAutoOpen = oldTutorials;
                _userPrefs.ReducedPresentation = oldReducedPresentation;
                _userPrefs.CasEnabled = oldCas;
                _userPrefs.MotionFeedbackEnabled = oldMotionFeedback;
                _userPrefs.GpuPreference = oldGpu;
                _userPrefs.DisplayMonitorEnabled = oldMonitor;
                _userPrefs.UiFontScale = oldScale;
                _userPrefs.MapDisplayPreference = oldMap;
                _userPrefs.HudMotionMode = oldHudMotionMode;
                _userPrefs.MouseFireMode = oldFire;
                _userPrefs.MouseTurnMode = oldTurn;
                _userPrefs.MouseSwap = oldSwap;
                _userPrefs.DisableHitTurn = oldDisableHitTurn;
                _userPrefs.HitNumberMode = oldHitNumberMode;
                _userPrefs.HitNumberWorldRowLimit = oldHitNumberWorldRowLimit;
                _userPrefs.Performance = oldPerformance;
                _userPrefs.PreviousPerformance = oldPreviousPerformance;
                RespondError(callId, "host_set", instanceId, "save_failed",
                    CurrentHostPreference(key));
                return;
            }

            }
            var response = new JObject
            {
                ["type"] = "panel_resp",
                ["panel"] = "settings",
                ["domain"] = "settings",
                ["cmd"] = "host_set",
                ["callId"] = callId,
                ["panelInstanceId"] = instanceId,
                ["success"] = true,
                ["v"] = 1,
                ["key"] = key,
                ["currentValue"] = normalized.DeepClone()
            };
            PostToWeb(response.ToString(Formatting.None));
            try
            {
                if (_hostPreferenceApplied != null)
                    _hostPreferenceApplied(key, normalized.DeepClone());
            }
            catch (Exception error)
            {
                LogManager.Log("[SettingsTask] host preference observer failed key="
                    + key + " error=" + error.Message);
            }
        }

        private void HandleHitNumberLedger(
            string callId,
            string instanceId,
            JObject payload)
        {
            long offset;
            long limit;
            if (_hitNumberLedgerProvider == null)
            {
                RespondError(callId, "hit_number_ledger", instanceId,
                    "hit_number_ledger_unavailable");
                return;
            }
            if (!HasExactProperties(payload, "v", "offset", "limit")
                || !IsVersionOne(payload["v"])
                || !TryInteger(payload["offset"], 0, int.MaxValue, out offset)
                || !TryInteger(payload["limit"], 1, 100, out limit))
            {
                RespondError(callId, "hit_number_ledger", instanceId, "invalid_payload");
                return;
            }

            try
            {
                JObject ledger = _hitNumberLedgerProvider((int)offset, (int)limit);
                if (ledger == null)
                {
                    RespondError(callId, "hit_number_ledger", instanceId,
                        "hit_number_ledger_unavailable");
                    return;
                }
                var response = new JObject
                {
                    ["type"] = "panel_resp",
                    ["panel"] = "settings",
                    ["domain"] = "settings",
                    ["cmd"] = "hit_number_ledger",
                    ["callId"] = callId,
                    ["panelInstanceId"] = instanceId,
                    ["success"] = true,
                    ["v"] = 1,
                    ["ledger"] = ledger.DeepClone()
                };
                PostToWeb(response.ToString(Formatting.None));
            }
            catch (Exception error)
            {
                LogManager.Log("[SettingsTask] hit-number ledger failed: " + error.Message);
                RespondError(callId, "hit_number_ledger", instanceId,
                    "hit_number_ledger_unavailable");
            }
        }

        private bool TryApplyHostPreference(string key, JToken value, out JToken normalized)
        {
            normalized = null;
            switch (key)
            {
                case "casEnabled":
                    if (value?.Type != JTokenType.Boolean) return false;
                    _userPrefs.CasEnabled = value.Value<bool>();
                    normalized = new JValue(_userPrefs.CasEnabled);
                    return true;
                case "gpuPreference":
                    if (value?.Type != JTokenType.String || !GraphicsLaunch.Valid(value.Value<string>())) return false;
                    _userPrefs.GpuPreference = value.Value<string>();
                    normalized = new JValue(_userPrefs.GpuPreference);
                    return true;
                case "displayMonitor":
                    if (value?.Type != JTokenType.Boolean) return false;
                    _userPrefs.DisplayMonitorEnabled = value.Value<bool>();
                    normalized = new JValue(_userPrefs.DisplayMonitorEnabled);
                    return true;
                case "motionFeedbackEnabled":
                    if (value?.Type != JTokenType.Boolean) return false;
                    _userPrefs.MotionFeedbackEnabled = value.Value<bool>();
                    normalized = new JValue(_userPrefs.MotionFeedbackEnabled);
                    return true;
                case "performance":
                    if (!PerformancePolicy.TryParse(value, out var policy)) return false;
                    if (policy != _userPrefs.Performance) {
                        _userPrefs.PreviousPerformance = _userPrefs.Performance;
                        _userPrefs.Performance = policy;
                    }
                    normalized = BuildPerformanceState();
                    return true;
                case "performanceUndo":
                    if (value?.Type != JTokenType.Boolean || !value.Value<bool>()
                        || _userPrefs.PreviousPerformance == null) return false;
                    _userPrefs.Performance = _userPrefs.PreviousPerformance;
                    _userPrefs.PreviousPerformance = null;
                    normalized = BuildPerformanceState();
                    return true;
                case "introEnabled":
                    if (value == null || value.Type != JTokenType.Boolean) return false;
                    _userPrefs.IntroEnabled = value.Value<bool>();
                    normalized = new JValue(_userPrefs.IntroEnabled);
                    return true;
                case "sfxEnabled":
                    if (value == null || value.Type != JTokenType.Boolean) return false;
                    _userPrefs.SfxEnabled = value.Value<bool>();
                    normalized = new JValue(_userPrefs.SfxEnabled);
                    return true;
                case "ambientEnabled":
                    if (value == null || value.Type != JTokenType.Boolean) return false;
                    _userPrefs.AmbientEnabled = value.Value<bool>();
                    normalized = new JValue(_userPrefs.AmbientEnabled);
                    return true;
                case "tutorialsAutoOpen":
                    if (value == null || value.Type != JTokenType.Boolean) return false;
                    _userPrefs.TutorialsAutoOpen = value.Value<bool>();
                    normalized = new JValue(_userPrefs.TutorialsAutoOpen);
                    return true;
                case "reducedPresentation":
                    if (value == null || value.Type != JTokenType.Boolean) return false;
                    _userPrefs.ReducedPresentation = value.Value<bool>();
                    normalized = new JValue(_userPrefs.ReducedPresentation);
                    return true;
                case "uiFontScale":
                    double scale;
                    if (!TryFiniteNumber(value, out scale)
                        || scale < UserPrefs.FontScaleMin || scale > UserPrefs.FontScaleMax)
                        return false;
                    _userPrefs.UiFontScale = Math.Round(scale, 2);
                    normalized = new JValue(_userPrefs.UiFontScale);
                    return true;
                case "mapDisplayPreference":
                    if (value == null || value.Type != JTokenType.String) return false;
                    string raw = value.Value<string>();
                    string map = UserPrefs.NormalizeMapDisplayPreference(raw);
                    if (!string.Equals(raw, map, StringComparison.Ordinal)) return false;
                    _userPrefs.MapDisplayPreference = map;
                    normalized = new JValue(map);
                    return true;
                case "mouseFireMode":
                    if (value?.Type != JTokenType.String) return false;
                    string fire = value.Value<string>();
                    if (fire != UserPrefs.NormalizeMouseFireMode(fire)) return false;
                    _userPrefs.MouseFireMode = fire;
                    normalized = new JValue(fire);
                    return true;
                case "mouseTurnMode":
                    if (value?.Type != JTokenType.String) return false;
                    string turn = value.Value<string>();
                    if (turn != UserPrefs.NormalizeMouseTurnMode(turn)) return false;
                    _userPrefs.MouseTurnMode = turn;
                    normalized = new JValue(turn);
                    return true;
                case "mouseSwap":
                    if (value?.Type != JTokenType.Boolean) return false;
                    _userPrefs.MouseSwap = value.Value<bool>();
                    normalized = new JValue(_userPrefs.MouseSwap);
                    return true;
                case "disableHitTurn":
                    if (value?.Type != JTokenType.Boolean) return false;
                    _userPrefs.DisableHitTurn = value.Value<bool>();
                    normalized = new JValue(_userPrefs.DisableHitTurn);
                    return true;
                case "hudMotionMode":
                    if (value?.Type != JTokenType.String) return false;
                    var hudMode = value.Value<string>();
                    if (hudMode != UserPrefs.NormalizeHudMotionMode(hudMode)) return false;
                    _userPrefs.HudMotionMode = hudMode;
                    normalized = new JValue(hudMode);
                    return true;
                case "hitNumberMode":
                    if (value == null || value.Type != JTokenType.String) return false;
                    string rawMode = value.Value<string>();
                    string hitNumberMode = UserPrefs.NormalizeHitNumberMode(rawMode);
                    if (!string.Equals(rawMode, hitNumberMode, StringComparison.Ordinal)) return false;
                    _userPrefs.HitNumberMode = hitNumberMode;
                    normalized = new JValue(hitNumberMode);
                    return true;
                case "hitNumberWorldRowLimit":
                    long hitNumberLimit;
                    if (!TryInteger(value, 0, UserPrefs.HitNumberWorldRowLimitMax,
                        out hitNumberLimit)) return false;
                    _userPrefs.HitNumberWorldRowLimit = (int)hitNumberLimit;
                    normalized = new JValue(_userPrefs.HitNumberWorldRowLimit);
                    return true;
                default:
                    return false;
            }
        }

        private JObject BuildPerformanceState()
        {
            lock (_lock) return new JObject {
                ["v"] = 1, ["current"] = _userPrefs.Performance.ToJson(),
                ["previous"] = _userPrefs.PreviousPerformance?.ToJson()
            };
        }

        private void ExportPerformance(string callId, string panel, JObject payload)
        {
            const string cmd = "export_performance";
            if (!HasExactProperties(payload, "v") || !JToken.DeepEquals(payload["v"], new JValue(1)))
            {
                RespondError(callId, cmd, panel, "invalid_payload");
                return;
            }
            string root = _performanceReportRoot;
            long generation = LogManager.CurrentPerfSessionGeneration;
            string session = LogManager.PerfSessionLogPath;
            bool expectProjector = DevSwfBackend.Enabled;
            JObject graphics;
            string error;
            lock (_lock)
            {
                if (_disposed || panel != _panelInstanceId) return;
                graphics = _entryGraphics;
                error = root == null || graphics == null || generation == 0 || session == null ||
                    generation != LogManager.CurrentPerfSessionGeneration ? "report_unavailable" :
                    _exportingReport ? "report_busy" : null;
                if (error == null) _exportingReport = true;
            }
            if (error != null)
            {
                RespondError(callId, cmd, panel, error);
                return;
            }

            _ = System.Threading.Tasks.Task.Run(() =>
            {
                JObject response;
                try
                {
                    var result = PerformanceReport.Export(root, session,
                        LogManager.ProfileRunId, graphics, expectProjector);
                    response = new JObject
                    {
                        ["type"] = "panel_resp", ["panel"] = "settings", ["domain"] = "settings",
                        ["cmd"] = cmd, ["callId"] = callId, ["panelInstanceId"] = panel,
                        ["success"] = true, ["path"] = result.RelativePath,
                        ["projectorMissing"] = result.ProjectorMissing, ["truncated"] = result.Truncated
                    };
                }
                catch (Exception ex)
                {
                    LogManager.Log("[SettingsTask] performance report failed: " + ex.GetType().Name);
                    response = BuildError(callId, cmd, panel, "report_failed");
                }
                finally
                {
                    lock (_lock) _exportingReport = false;
                }
                lock (_lock)
                    if (_disposed || _panelInstanceId != panel || _entryGraphics != graphics) return;
                PostToWeb(response.ToString(Formatting.None));
            });
        }

        private JObject BuildHostPrefs()
        {
            if (_userPrefs == null) return null;
            var entry = _entryGraphics;
            var graphics = entry != null ? (JObject)entry.DeepClone() : GraphicsLaunch.Snapshot();
            graphics["reportAvailable"] = _performanceReportRoot != null && entry != null;
            return new JObject
            {
                ["performance"] = BuildPerformanceState(),
                ["customPerformanceAvailable"] = true,
                ["introEnabled"] = _userPrefs.IntroEnabled,
                ["sfxEnabled"] = _userPrefs.SfxEnabled,
                ["ambientEnabled"] = _userPrefs.AmbientEnabled,
                ["tutorialsAutoOpen"] = _userPrefs.TutorialsAutoOpen,
                ["reducedPresentation"] = _userPrefs.ReducedPresentation,
                ["casEnabled"] = _userPrefs.CasEnabled,
                ["motionFeedbackEnabled"] = _userPrefs.MotionFeedbackEnabled,
                ["gpuPreference"] = _userPrefs.GpuPreference ?? GraphicsLaunch.ConfigDefault,
                ["displayMonitor"] = _userPrefs.DisplayMonitorEnabled,
                ["graphics"] = graphics,
                ["uiFontScale"] = _userPrefs.UiFontScale,
                ["mapDisplayPreference"] =
                    UserPrefs.NormalizeMapDisplayPreference(_userPrefs.MapDisplayPreference),
                ["hudMotionMode"] = UserPrefs.NormalizeHudMotionMode(_userPrefs.HudMotionMode),
                ["mouseFireMode"] = UserPrefs.NormalizeMouseFireMode(_userPrefs.MouseFireMode),
                ["mouseTurnMode"] = UserPrefs.NormalizeMouseTurnMode(_userPrefs.MouseTurnMode),
                ["mouseSwap"] = _userPrefs.MouseSwap,
                ["disableHitTurn"] = _userPrefs.DisableHitTurn,
                ["hitNumberMode"] =
                    UserPrefs.NormalizeHitNumberMode(_userPrefs.HitNumberMode),
                ["hitNumberWorldRowLimit"] =
                    UserPrefs.NormalizeHitNumberWorldRowLimit(
                        _userPrefs.HitNumberWorldRowLimit)
            };
        }

        private JToken CurrentHostPreference(string key)
        {
            if (_userPrefs != null && (key == "performance" || key == "performanceUndo"))
                return BuildPerformanceState();
            JObject prefs = BuildHostPrefs();
            return prefs != null && prefs[key] != null
                ? prefs[key].DeepClone() : JValue.CreateNull();
        }

        private static bool RequiresAuthority(string cmd)
            => cmd is "apply" or "save" or "preview" or "reconcile";

        private static bool TryResolveCommand(
            string cmd, out string action, out bool isWrite)
        {
            action = null;
            isWrite = false;
            switch (cmd)
            {
                case "snapshot":
                    action = "settingsSnapshot";
                    return true;
                case "reconcile":
                    action="settingsReconcile";
                    return true;
                case "preview":
                    action = "settingsPreviewAudio";
                    isWrite = true;
                    return true;
                case "apply":
                    action = "settingsApply";
                    isWrite = true;
                    return true;
                case "cancel":
                    action = "settingsCancel";
                    isWrite = true;
                    return true;
                case "save":
                    action = "settingsSave";
                    isWrite = true;
                    return true;
                case "cheat":
                    action = "settingsCheat";
                    isWrite = true;
                    return true;
                case "return_base":
                    action = "settingsReturnBase";
                    isWrite = true;
                    return true;
                case "try_revive":
                    action = "settingsTryRevive";
                    isWrite = true;
                    return true;
                default:
                    return false;
            }
        }

        private static bool TryNormalizePayload(
            string cmd, JObject payload, JArray baselineKeys, out JObject normalized)
        {
            normalized = null;
            if (payload == null || !IsVersionOne(payload["v"])) return false;
            switch (cmd)
            {
                case "snapshot":
                case "reconcile":
                case "cancel":
                case "save":
                    if (!HasExactProperties(payload, "v")) return false;
                    normalized = new JObject { ["v"] = 1 };
                    return true;
                case "preview": return NormalizePreview(payload, out normalized);
                case "apply": return NormalizeApply(payload, baselineKeys, out normalized);
                case "cheat": return NormalizeCheat(payload, out normalized);
                case "return_base":
                case "try_revive": return NormalizeForceControl(payload, out normalized);
                default: return false;
            }
        }

        private static bool NormalizePreview(JObject payload, out JObject normalized)
        {
            normalized = null;
            if (!HasExactProperties(payload, "v", "globalVolume", "bgmVolume", "sample"))
                return false;
            long global;
            long bgm;
            string sample = payload.Value<string>("sample");
            if (!TryInteger(payload["globalVolume"], 0, 100, out global)
                || !TryInteger(payload["bgmVolume"], 0, 100, out bgm)
                || (sample != "none" && sample != "sfx")) return false;
            normalized = new JObject
            {
                ["v"] = 1,
                ["globalVolume"] = global,
                ["bgmVolume"] = bgm,
                ["sample"] = sample
            };
            return true;
        }

        private static bool NormalizeApply(JObject payload, JArray baselineKeys, out JObject normalized)
        {
            normalized = null;
            if (!HasExactProperties(
                    payload,
                    "v",
                    "keySchemaVersion",
                    "expectedRevision",
                    "settings",
                    "keys"))
                return false;
            long revision;
            long keySchemaVersion;
            JObject settings = payload["settings"] as JObject;
            JArray keys = payload["keys"] as JArray;
            JObject normalizedSettings;
            JArray normalizedKeys;
            if (!TryInteger(
                    payload["keySchemaVersion"], 2, 2, out keySchemaVersion)
                || !TryInteger(payload["expectedRevision"], 0, int.MaxValue, out revision)
                || !NormalizeSettings(settings, out normalizedSettings)
                || !NormalizeKeys(keys, baselineKeys, out normalizedKeys)) return false;
            normalized = new JObject
            {
                ["v"] = 1,
                ["keySchemaVersion"] = 2,
                ["expectedRevision"] = revision,
                ["settings"] = normalizedSettings,
                ["keys"] = normalizedKeys
            };
            return true;
        }

        private static bool NormalizeSettings(JObject value, out JObject normalized)
        {
            normalized = null;
            string[] names = {
                "setGlobalVolume", "setBGMVolume", "性能等级上限", "是否阴影",
                "是否视觉元素", "cameraZoomToggle", "basicZoomScale",
                "开启昼夜系统", "暂停昼夜系统", "使用滤镜渲染", "立绘类型",
                "jukeboxOverride", "jukeboxTrueRandom", "jukeboxPlayMode"
            };
            bool hasGrowthPolicy = value?.Property("levelUpPolicy") != null;
            if (hasGrowthPolicy) names = names.Concat(new[] { "levelUpPolicy" }).ToArray();
            if (!HasExactProperties(value, names)) return false;
            if (hasGrowthPolicy && (value["levelUpPolicy"]?.Type != JTokenType.String
                || !SettingsCanonicalSchema.LevelUpPolicies.Contains((string)value["levelUpPolicy"]))) return false;
            long global, bgm, performance, portrait;
            double zoom;
            string mode = value.Value<string>("jukeboxPlayMode");
            if (!TryInteger(value["setGlobalVolume"], 0, 100, out global)
                || !TryInteger(value["setBGMVolume"], 0, 100, out bgm)
                || !TryInteger(value["性能等级上限"], 0, 1, out performance)
                || !TryInteger(value["立绘类型"], 1, 2, out portrait)
                || !TryFiniteNumber(value["basicZoomScale"], out zoom)
                || zoom < 0.5 || zoom > 3.0
                || !IsBoolean(value["是否阴影"])
                || !IsBoolean(value["是否视觉元素"])
                || !IsBoolean(value["cameraZoomToggle"])
                || !IsBoolean(value["开启昼夜系统"])
                || !IsBoolean(value["暂停昼夜系统"])
                || !IsBoolean(value["使用滤镜渲染"])
                || !IsBoolean(value["jukeboxOverride"])
                || !IsBoolean(value["jukeboxTrueRandom"])
                || (mode != "singleLoop" && mode != "albumLoop" && mode != "playOnce"))
                return false;
            normalized = (JObject)value.DeepClone();
            normalized["setGlobalVolume"] = global;
            normalized["setBGMVolume"] = bgm;
            normalized["性能等级上限"] = performance;
            normalized["立绘类型"] = portrait;
            normalized["basicZoomScale"] = Math.Floor(zoom * 10 + 0.5) / 10;
            return true;
        }

        private static bool IsReservedKeyCode(long code)
        {
            return code == 13 || code == 108 || code == 27 || (code >= 112 && code <= 123);
        }

        private static bool NormalizeKeys(JArray value, JArray baselineKeys, out JArray normalized)
        {
            normalized = null;
            if (value == null || value.Count != KeyIds.Length) return false;
            var seen = new HashSet<long>();
            var result = new JArray();
            for (int i = 0; i < KeyIds.Length; i++)
            {
                JObject row = value[i] as JObject;
                long code;
                if (!HasExactProperties(row, "id", "keyCode")
                    || row["id"].Type != JTokenType.String
                    || !string.Equals(row.Value<string>("id"), KeyIds[i], StringComparison.Ordinal)
                    || !TryInteger(row["keyCode"], 0, 255, out code)
                    || !seen.Add(code)) return false;
                if (IsReservedKeyCode(code))
                {
                    JObject baseRow = baselineKeys != null && i < baselineKeys.Count ? baselineKeys[i] as JObject : null;
                    long baseCode;
                    bool unchangedLegacy = baseRow != null
                        && string.Equals(baseRow.Value<string>("id"), KeyIds[i], StringComparison.Ordinal)
                        && TryInteger(baseRow["keyCode"], 0, 255, out baseCode)
                        && baseCode == code;
                    if (!unchangedLegacy) return false;
                }
                result.Add(new JObject { ["id"] = KeyIds[i], ["keyCode"] = code });
            }
            normalized = result;
            return true;
        }

        private static bool NormalizeCheat(JObject payload, out JObject normalized)
        {
            normalized = null;
            if (!HasExactProperties(payload, "v", "command", "confirmed")
                || payload["command"].Type != JTokenType.String
                || payload["confirmed"].Type != JTokenType.Boolean
                || payload.Value<bool>("confirmed") != true) return false;
            string command = payload.Value<string>("command");
            if (string.IsNullOrWhiteSpace(command) || command.Length > 240
                || ContainsControl(command)) return false;
            normalized = new JObject
            {
                ["v"] = 1,
                ["command"] = command.Trim(),
                ["confirmed"] = true
            };
            return true;
        }

        private static bool NormalizeForceControl(JObject payload, out JObject normalized)
        {
            normalized = null;
            if (!HasExactProperties(payload, "v")) return false;
            normalized = new JObject { ["v"] = 1 };
            return true;
        }

        private static bool IsMalformedFlashResponse(JObject msg, string cmd)
        {
            if (msg == null
                || !string.Equals(msg.Value<string>("task"), "settings_response", StringComparison.Ordinal)
                || !IsVersionOne(msg["v"])
                || msg["success"] == null || msg["success"].Type != JTokenType.Boolean)
                return true;
            bool success = msg.Value<bool>("success");
            if (!success)
            {
                return !IsCleanString(msg["error"], 80);
            }

            if (!string.Equals(msg.Value<string>("operation"), cmd, StringComparison.Ordinal))
                return true;
            switch (cmd)
            {
                case "snapshot":
                    return !IsValidAuthoritySnapshot(msg);
                case "cancel":
                    return !IsBoolean(msg["previewRestored"])
                        || msg.Value<bool?>("previewActive") != false;
                case "cheat":
                    return msg.Value<bool?>("accepted") != true
                        || !IsCleanString(msg["command"], 240)
                        || !IsEffectScope(msg.Value<string>("effectScope"))
                        || !IsBoolean(msg["dirty"])
                        || !IsBoolean(msg["challengeMode"])
                        || !IsCleanString(msg["modeLabel"], 24)
                        || !IsValidCheatHelp(msg["cheatHelp"] as JArray)
                        || !IsCleanString(msg["message"], 240);
                case "return_base":
                    return msg.Value<bool?>("closePanel") != true;
                case "try_revive":
                    long reviveCoins;
                    return msg.Value<bool?>("revived") != true
                        || !TryInteger(
                            msg["reviveCoins"],
                            0,
                            int.MaxValue,
                            out reviveCoins)
                        || msg.Value<bool?>("closePanel") != true;
                default:
                    return true;
            }
        }

        private static bool IsValidAuthoritySnapshot(JObject msg)
        {
            long revision;
            long keySchemaVersion;
            JObject normalizedSettings;
            return TryInteger(
                    msg["keySchemaVersion"], 2, 2, out keySchemaVersion)
                && TryInteger(msg["revision"], 0, int.MaxValue, out revision)
                && NormalizeSettings(msg["settings"] as JObject, out normalizedSettings)
                && IsValidProjectedKeys(msg["keys"] as JArray)
                && IsValidDefaultKeys(msg["defaultKeys"] as JArray)
                && IsValidAllowedKeyCodes(msg["allowedKeyCodes"] as JArray)
                && IsBoolean(msg["challengeMode"])
                && IsCleanString(msg["modeLabel"], 24)
                && IsValidCheatHelp(msg["cheatHelp"] as JArray)
                && IsValidForceControls(msg["forceControls"] as JObject)
                && IsValidOptionalCameraPreview(msg["cameraPreview"])
                && IsBoolean(msg["previewActive"])
                && IsBoolean(msg["migrationPending"])
                && IsBoundedString(
                    msg["keyMigrationNotice"], 160, true);
        }

        private static bool IsValidProjectedKeys(JArray rows)
        {
            if (rows == null || rows.Count != KeyIds.Length) return false;
            for (int i = 0; i < KeyIds.Length; i++)
            {
                JObject row = rows[i] as JObject;
                long index;
                long code;
                string label = row == null ? null : row.Value<string>("label");
                if (!HasExactProperties(row, "index", "label", "id", "keyCode", "keyName")
                    || !TryInteger(row["index"], i, i, out index)
                    || !string.Equals(row.Value<string>("id"), KeyIds[i], StringComparison.Ordinal)
                    || !IsCleanString(row["label"], 80)
                    || string.Equals(label, "undefined", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(label, "null", StringComparison.OrdinalIgnoreCase)
                    || !TryInteger(row["keyCode"], 0, 255, out code)
                    || !IsCleanString(row["keyName"], 40)) return false;
            }
            return true;
        }

        private static bool IsValidDefaultKeys(JArray rows)
        {
            if (rows == null || rows.Count != KeyIds.Length) return false;
            var seen = new HashSet<long>();
            for (int i = 0; i < KeyIds.Length; i++)
            {
                JObject row = rows[i] as JObject;
                long code;
                if (!HasExactProperties(row, "id", "keyCode")
                    || !string.Equals(row.Value<string>("id"), KeyIds[i], StringComparison.Ordinal)
                    || !TryInteger(row["keyCode"], 0, 255, out code)
                    || IsReservedKeyCode(code)
                    || !seen.Add(code)) return false;
            }
            return true;
        }

        private static bool IsValidAllowedKeyCodes(JArray rows)
        {
            if (rows == null || rows.Count == 0 || rows.Count > 256) return false;
            var seen = new HashSet<long>();
            foreach (JToken token in rows)
            {
                JObject row = token as JObject;
                long code;
                if (!HasExactProperties(row, "code", "name")
                    || !TryInteger(row["code"], 0, 255, out code)
                    || IsReservedKeyCode(code)
                    || !seen.Add(code)
                    || !IsCleanString(row["name"], 40)) return false;
            }
            return true;
        }

        private static bool IsValidCheatHelp(JArray rows)
        {
            if (rows == null || rows.Count > 32) return false;
            foreach (JToken token in rows)
            {
                JObject row = token as JObject;
                if (!HasExactProperties(row, "command", "description", "effectScope")
                    || !IsCleanString(row["command"], 160)
                    || !IsCleanString(row["description"], 240)
                    || !IsEffectScope(row.Value<string>("effectScope"))) return false;
            }
            return true;
        }

        private static bool IsValidForceControls(JObject value)
        {
            return HasExactProperties(value,
                    "returnBaseAvailable", "tryReviveAvailable", "resurrectionRestricted")
                && IsBoolean(value["returnBaseAvailable"])
                && IsBoolean(value["tryReviveAvailable"])
                && IsBoolean(value["resurrectionRestricted"]);
        }

        internal static bool IsValidOptionalCameraPreview(JToken token)
        {
            if (token == null || token.Type == JTokenType.Null) return true;
            JObject value = token as JObject;
            if (value == null || !IsBoolean(value["available"])) return false;
            double stageW, stageH;
            if (!TryFiniteNumber(value["stageWidth"], out stageW) || stageW < 64 || stageW > 8192
                || !TryFiniteNumber(value["stageHeight"], out stageH) || stageH < 64 || stageH > 8192)
                return false;
            if (!value.Value<bool>("available"))
                return HasExactProperties(value, "available", "stageWidth", "stageHeight");

            double viewW, viewH, bgW, bgH, entryX, entryY, entryScale, targetX, targetY, biasX, biasY, minZoom;
            if (!HasExactProperties(
                    value,
                    "available", "stageWidth", "stageHeight",
                    "viewWidth", "viewHeight", "bgWidth", "bgHeight",
                    "entryX", "entryY", "entryScale",
                    "targetX", "targetY", "facingRight",
                    "biasX", "biasY", "minZoom", "viewport")
                || !TryFiniteNumber(value["viewWidth"], out viewW) || viewW <= 0 || viewW > 8192
                || !TryFiniteNumber(value["viewHeight"], out viewH) || viewH <= 0 || viewH > 8192
                || !TryFiniteNumber(value["bgWidth"], out bgW) || bgW <= 0 || bgW > 1000000
                || !TryFiniteNumber(value["bgHeight"], out bgH) || bgH <= 0 || bgH > 1000000
                || !TryFiniteNumber(value["entryX"], out entryX) || Math.Abs(entryX) > 1000000
                || !TryFiniteNumber(value["entryY"], out entryY) || Math.Abs(entryY) > 1000000
                || !TryFiniteNumber(value["entryScale"], out entryScale) || entryScale < 0.05 || entryScale > 20
                || !TryFiniteNumber(value["targetX"], out targetX) || Math.Abs(targetX) > 1000000
                || !TryFiniteNumber(value["targetY"], out targetY) || Math.Abs(targetY) > 1000000
                || !IsBoolean(value["facingRight"])
                || !TryFiniteNumber(value["biasX"], out biasX) || Math.Abs(biasX) > 1000000
                || !TryFiniteNumber(value["biasY"], out biasY) || Math.Abs(biasY) > 1000000
                || !TryFiniteNumber(value["minZoom"], out minZoom) || minZoom < 0 || minZoom > 20)
                return false;

            JToken vpToken = value["viewport"];
            if (vpToken == null || vpToken.Type == JTokenType.Null) return true;
            JObject vp = vpToken as JObject;
            double vx, vy, vminX, vminY, vmaxX, vmaxY;
            return vp != null
                && HasExactProperties(vp, "x", "y", "minX", "minY", "maxX", "maxY")
                && TryFiniteNumber(vp["x"], out vx) && vx >= 0 && vx <= 1
                && TryFiniteNumber(vp["y"], out vy) && vy >= 0 && vy <= 1
                && TryFiniteNumber(vp["minX"], out vminX) && vminX >= -1000000 && vminX <= 0
                && TryFiniteNumber(vp["minY"], out vminY) && vminY >= -1000000 && vminY <= 0
                && TryFiniteNumber(vp["maxX"], out vmaxX) && vmaxX >= vminX && vmaxX <= 0
                && TryFiniteNumber(vp["maxY"], out vmaxY) && vmaxY >= vminY && vmaxY <= 0;
        }

        private static bool IsEffectScope(string value)
        {
            return value == "read" || value == "session" || value == "save"
                || value == "unknown";
        }

        private static bool IsCleanString(JToken token, int maximumLength)
        {
            if (token == null || token.Type != JTokenType.String) return false;
            string value = token.Value<string>();
            return !string.IsNullOrWhiteSpace(value)
                && value.Length <= maximumLength && !ContainsControl(value);
        }

        private static bool IsBoundedString(
            JToken token,
            int maximumLength,
            bool allowEmpty)
        {
            if (token == null || token.Type != JTokenType.String) return false;
            string value = token.Value<string>();
            return value != null
                && value.Length <= maximumLength
                && (allowEmpty || !string.IsNullOrWhiteSpace(value))
                && !ContainsControl(value);
        }

        private void HandlePendingEnded(
            PanelPendingCall<PendingRequest> pendingCall,
            PanelPendingCallEndReason reason)
        {
            PendingRequest entry = pendingCall.Context;
            if(entry.Authority!=null) { HandleAuthorityPendingEnded(entry.Authority,reason);return; }
            lock (_lock)
            {
                // A lost auxiliary action still needs a fresh snapshot after close or detach.
                if (entry.IsWrite)
                {
                    _actionPending = false;
                    RequireActionSnapshotLocked();
                }
            }
            if (reason == PanelPendingCallEndReason.Cleared || _disposed) return;

            JObject response = BuildError(
                pendingCall.WebCallId,
                entry.WebCmd,
                entry.PanelInstanceId,
                entry.WebCmd=="snapshot"
                    ? (reason==PanelPendingCallEndReason.Timeout ? "read_timeout" : "read_failed")
                    : reason == PanelPendingCallEndReason.Timeout ? "timeout" : "delivery_unknown");
            if ((reason == PanelPendingCallEndReason.Timeout
                    || reason == PanelPendingCallEndReason.DeliveryUnknown)
                && entry.IsWrite)
            {
                response["requiresReconcile"] = true;
            }
            PostToWeb(response.ToString(Formatting.None));
        }

        private void RequireActionSnapshotLocked()
        {
            _actionNeedsSnapshot = true;
            _reconcileEpoch++;
        }

        private void SendPanelClosedToFlash()
        {
            JObject flash = PanelBridge.BuildFlashCommand(
                "settingsPanelClosed", 0, new JObject { ["v"] = 1 });
            _trySend(flash.ToString(Formatting.None) + "\0");
        }

        private void RespondError(
            string callId, string cmd, string panelInstanceId, string error,
            JToken currentValue = null)
        {
            JObject response = BuildError(callId, cmd, panelInstanceId, error);
            if (currentValue != null) response["currentValue"] = currentValue;
            PostToWeb(response.ToString(Formatting.None));
        }

        private void RejectAndRemember(
            string callId, string cmd, string panelInstanceId, string error)
        {
            if (!_pendingCalls.TryRememberRejected(callId)) return;
            RespondError(callId, cmd, panelInstanceId, error);
        }

        private static JObject BuildError(
            string callId, string cmd, string panelInstanceId, string error)
        {
            return new JObject
            {
                ["type"] = "panel_resp",
                ["panel"] = "settings",
                ["domain"] = "settings",
                ["cmd"] = cmd ?? "",
                ["callId"] = callId ?? "",
                ["panelInstanceId"] = panelInstanceId ?? "",
                ["success"] = false,
                ["error"] = error
            };
        }

        private void PostToWeb(string json)
        {
            if (_invokeOnUI != null)
                _invokeOnUI(delegate { if (_postToWeb != null) _postToWeb(json); });
            else if (_postToWeb != null)
                _postToWeb(json);
        }

        private static bool HasExactProperties(JObject value, params string[] names)
        {
            if (value == null || value.Count != names.Length) return false;
            foreach (string name in names)
                if (value.Property(name) == null) return false;
            return true;
        }

        private static bool IsOpaque(string value)
        {
            return !string.IsNullOrEmpty(value) && ValidOpaque.IsMatch(value);
        }

        private static bool IsVersionOne(JToken token)
        {
            return token != null && token.Type == JTokenType.Integer
                && token.Value<long>() == 1;
        }

        private static bool IsBoolean(JToken token)
        {
            return token != null && token.Type == JTokenType.Boolean;
        }

        private static bool TryInteger(JToken token, long minimum, long maximum, out long value)
        {
            value = 0;
            if (token == null || token.Type != JTokenType.Integer) return false;
            value = token.Value<long>();
            return value >= minimum && value <= maximum;
        }

        private static bool TryFiniteNumber(JToken token, out double value)
        {
            value = 0;
            if (token == null
                || (token.Type != JTokenType.Integer && token.Type != JTokenType.Float)) return false;
            value = token.Value<double>();
            return !double.IsNaN(value) && !double.IsInfinity(value);
        }

        private static int ReadPositiveInt(JToken token)
        {
            long value;
            return TryInteger(token, 1, int.MaxValue, out value) ? (int)value : 0;
        }

        private static bool ContainsControl(string value)
        {
            if (value == null) return true;
            for (int i = 0; i < value.Length; i++)
                if (char.IsControl(value[i])) return true;
            return false;
        }
    }
}
